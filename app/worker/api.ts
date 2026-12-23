import { BUILD } from "./generated/assets";
import type { Env, User } from "./env";
import { addDays, osloToday, weekNumber, weekStart } from "./week";
import { isAllowedPushEndpoint, sendPush } from "./push";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { createSession, endSession, fromB64url, randomId, sessionCookie, COOKIE } from "./auth";

// ---------------------------------------------------------------- plumbing

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Ctx {
  req: Request;
  env: Env;
  exec: ExecutionContext;
  url: URL;
  now: Date;
  /** Client IP, for rate limiting. */
  ip: string;
  /** The session token, when logged in. */
  token: string | null;
  user: User | null;
  params: string[];
}

type Handler = (c: Ctx) => Promise<unknown>;
type Need = "public" | "user" | "instructor" | "performer" | "admin";

const routes: { method: string; re: RegExp; need: Need; fn: Handler }[] = [];
function route(method: string, path: string, need: Need, fn: Handler) {
  routes.push({ method, re: new RegExp("^" + path.replace(/:\w+/g, "([^/]+)") + "$"), need, fn });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function body<T>(c: Ctx): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    throw new HttpError(400, "Ugyldig forespørsel");
  }
}

function text(value: unknown, max: number, field: string, required = true): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (required && !s) throw new HttpError(400, `${field} mangler`);
  if (s.length > max) throw new HttpError(400, `${field} er for lang (maks ${max} tegn)`);
  return s;
}

function int(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${field} er ugyldig`);
  return n;
}

const weeks = (n: number) => `${n} ${n === 1 ? "uke" : "uker"}`;

const first = <T>(c: Ctx, sql: string, ...args: unknown[]) => c.env.DB.prepare(sql).bind(...args).first<T>();
const all = async <T>(c: Ctx, sql: string, ...args: unknown[]) =>
  (await c.env.DB.prepare(sql).bind(...args).all<T>()).results;
const run = (c: Ctx, sql: string, ...args: unknown[]) => c.env.DB.prepare(sql).bind(...args).run();

// ---------------------------------------------------------------- entry

export async function handleApi(
  req: Request,
  env: Env,
  exec: ExecutionContext,
  session: { userId: number; token: string } | null,
  now: Date,
  ip: string,
): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.slice("/api".length);

  // Writes must come from the app itself: a custom header forces a CORS
  // preflight, which this Worker never answers, so other sites cannot post.
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("Origin");
    if (req.headers.get("X-Styrk") !== "1" || (origin && origin !== url.origin)) {
      return json({ error: "Avvist" }, 403);
    }
  }

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = path.match(r.re);
    if (!m) continue;
    const user = session ? await loadUser(env, session.userId) : null;
    const c: Ctx = { req, env, exec, url, now, ip, token: session?.token ?? null, user, params: m.slice(1) };
    try {
      if (r.need !== "public") {
        if (!user) throw new HttpError(401, "Ikke innlogget");
        if (r.need !== "user" && !user.roles.includes(r.need)) throw new HttpError(403, "Ikke tilgang");
      }
      const result = await r.fn(c);
      return result instanceof Response ? result : json(result ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Noe gikk galt" }, 500);
    }
  }
  return json({ error: "Finnes ikke" }, 404);
}

async function loadUser(env: Env, id: number): Promise<User | null> {
  const u = await env.DB.prepare("SELECT id, name FROM users WHERE id = ?").bind(id).first<User>();
  if (!u) return null;
  const roles = await env.DB.prepare("SELECT role FROM user_roles WHERE user_id = ?").bind(u.id).all<{ role: string }>();
  return { ...u, roles: roles.results.map((r) => r.role) };
}

function withCookie(res: Response, cookie: string): Response {
  res.headers.append("Set-Cookie", cookie);
  return res;
}

// ---------------------------------------------------------------- access helpers

/** Does this instructor share a group with this performer? */
async function manages(c: Ctx, performerId: number): Promise<boolean> {
  const row = await first(
    c,
    `SELECT 1 FROM group_members gi JOIN group_members gp ON gp.group_id = gi.group_id
     WHERE gi.user_id = ? AND gi.kind = 'instructor' AND gp.user_id = ? AND gp.kind = 'performer'`,
    c.user!.id,
    performerId,
  );
  return !!row;
}

async function requireManages(c: Ctx, performerId: number) {
  if (!c.user!.roles.includes("instructor") || !(await manages(c, performerId))) {
    throw new HttpError(403, "Ikke din deltaker");
  }
}

async function instructorsOf(c: Ctx, performerId: number): Promise<{ id: number; name: string }[]> {
  return all(
    c,
    `SELECT DISTINCT u.id, u.name FROM group_members gp
     JOIN group_members gi ON gi.group_id = gp.group_id AND gi.kind = 'instructor'
     JOIN users u ON u.id = gi.user_id
     WHERE gp.user_id = ? AND gp.kind = 'performer' ORDER BY u.name`,
    performerId,
  );
}

async function myGroupId(c: Ctx): Promise<number> {
  const g = await first<{ group_id: number }>(
    c,
    `SELECT group_id FROM group_members m WHERE user_id = ? AND kind = 'instructor'
     AND NOT EXISTS (SELECT 1 FROM secondary_groups s WHERE s.group_id=m.group_id AND s.user_id=m.user_id)
     ORDER BY group_id LIMIT 1`,
    c.user!.id,
  );
  if (g) return g.group_id;
  const created = await first<{ id: number }>(c, "INSERT INTO groups DEFAULT VALUES RETURNING id");
  await run(c, "INSERT INTO group_members (group_id, user_id, kind) VALUES (?, ?, 'instructor')", created!.id, c.user!.id);
  return created!.id;
}

async function ownPhoto(c: Ctx, photoId: unknown): Promise<number | null> {
  if (photoId === undefined || photoId === null) return null;
  const id = int(photoId, "Bilde");
  const p = await first(c, "SELECT 1 FROM photos WHERE id = ? AND owner_id = ?", id, c.user!.id);
  if (!p) throw new HttpError(400, "Ukjent bilde");
  return id;
}

// ---------------------------------------------------------------- notifications

export async function notify(
  env: Env,
  exec: ExecutionContext | null,
  userIds: number[],
  n: { kind: string; title: string; body?: string; link?: string; photoId?: number | null; at?: Date },
) {
  if (!userIds.length) return;
  const at = (n.at ?? new Date()).toISOString().replace("T", " ").slice(0, 19);
  await env.DB.batch(
    userIds.map((id) =>
      env.DB.prepare(
        "INSERT INTO notifications (user_id, kind, title, body, link, photo_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, n.kind, n.title, n.body ?? "", n.link ?? "", n.photoId ?? null, at),
    ),
  );
  await pushInbox(env, exec, userIds);
}

async function pushInbox(env: Env, exec: ExecutionContext | null, userIds: number[]) {
  const placeholders = userIds.map(() => "?").join(",");
  const subs = await env.DB.prepare(`SELECT id, endpoint FROM push_subs WHERE user_id IN (${placeholders})`)
    .bind(...userIds)
    .all<{ id: number; endpoint: string }>();
  const work = Promise.all(
    subs.results.map(async (s) => {
      try {
        if (!(await sendPush(env, s.endpoint))) {
          await env.DB.prepare("DELETE FROM push_subs WHERE id = ?").bind(s.id).run();
        }
      } catch (e) {
        console.error("push failed", e);
      }
    }),
  );
  if (exec) exec.waitUntil(work);
  else await work;
}

// ---------------------------------------------------------------- stats

interface LevelStep { name: string; description: string; sessions: number }

interface Stats {
  levelPlan: LevelStep[];
  programId: number | null;
  weeksPerLevel: number;
  sessionCount: number;
  target: number;
  cumulative: boolean;
  firstWeek: string;
  current: string;
  doneThisWeek: boolean;
  streak: number;
  level: number;
  progress: number;
  totalSessions: number;
  weeks: { weekStart: string; weekNumber: number; done: boolean; current: boolean }[];
}

function weeklyProgress(current: string, complete: (week: string) => boolean) {
  const doneThisWeek = complete(current);
  let streak = 0;
  for (let w = doneThisWeek ? current : addDays(current, -7); complete(w); w = addDays(w, -7)) streak++;

  return { doneThisWeek, streak };
}

async function goalFor(c: Ctx, pid: number, week: string) {
  return first<{revision:number; target:number|null; weeks:number; cumulative:number}>(c,
    `SELECT p.revision, g.target, COALESCE(g.weeks,p.weeks_per_level) AS weeks, COALESCE(g.cumulative,0) AS cumulative
     FROM programs p LEFT JOIN training_goals g ON g.program_id=p.id AND g.first_week=(
       SELECT MAX(first_week) FROM training_goals WHERE program_id=p.id AND first_week<=?)
     WHERE p.performer_id=?`, week, pid);
}

// Only server-derived Oslo Mondays enter this SQL fragment.
function active(week: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) throw new Error("Invalid week");
  return `s.first_week <= '${week}' AND (s.end_week IS NULL OR s.end_week > '${week}')`;
}

async function statsFor(c: Ctx, performerId: number): Promise<Stats> {
  const current = weekStart(c.now);
  const program = await first<{ id: number; level_plan: string }>(
    c,
    "SELECT id, level_plan FROM programs WHERE performer_id = ?",
    performerId,
  );
  const sessionCount = program
    ? (await first<{ n: number }>(c, `SELECT COUNT(*) AS n FROM sessions s WHERE program_id = ? AND ${active(current)}`, program.id))!.n
    : 0;
  const reached = await all<{week_start:string}>(c,
    "SELECT week_start FROM reached_weeks WHERE performer_id=? AND week_start<=?", performerId, current);
  const counts = new Set(reached.map(r => r.week_start));
  const { doneThisWeek, streak } = weeklyProgress(current, w => counts.has(w));
  const levelPlan: LevelStep[] = JSON.parse(program?.level_plan ?? "[]");
  const last = await first<{level:number; week_start:string; sessions_used:number|null}>(c,
    "SELECT level, week_start, sessions_used FROM level_ups WHERE performer_id=? ORDER BY level DESC LIMIT 1", performerId);
  const goal = await goalFor(c, performerId, current);
  const weeksPerLevel = goal?.weeks ?? 8;
  const earned = reached.filter(r => r.week_start > (last?.week_start ?? "")).length;
  const progress = goal?.cumulative ? earned : Math.min(earned, streak);
  const total = (await first<{ n: number; first:string|null; sinceWeek:number }>(c,
    "SELECT COUNT(*) AS n, MIN(week_start) AS first, COUNT(*) FILTER (WHERE week_start > ?) AS sinceWeek FROM completions WHERE performer_id = ?",
    last?.week_start ?? "", performerId))!;

  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const w = addDays(current, -7 * i);
    weeks.push({ weekStart: w, weekNumber: weekNumber(w), done: counts.has(w), current: i === 0 });
  }

  return {
    programId: program?.id ?? null,
    weeksPerLevel,
    sessionCount,
    target: Math.min(sessionCount, goal?.target ?? sessionCount),
    cumulative: !!goal?.cumulative,
    firstWeek: total.first ?? current,
    current,
    doneThisWeek,
    streak,
    level: last?.level ?? 1,
    levelPlan,
    progress: levelPlan.length
      ? (last?.sessions_used == null ? total.sinceWeek : total.n - last.sessions_used)
      : Math.min(progress, weeksPerLevel - (doneThisWeek ? 0 : 1)),
    totalSessions: total.n,
    weeks,
  };
}

// ---------------------------------------------------------------- me & onboarding

route("GET", "/me", "user", async (c) => {
  const unread = (await first<{ n: number }>(
    c,
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
    c.user!.id,
  ))!.n;
  return { status: "ok", build: BUILD, user: c.user, unread, vapidKey: c.env.VAPID_PUBLIC_KEY || null };
});

route("POST", "/me/name", "user", async (c) => {
  const { name } = await body<{ name: string }>(c);
  await run(c, "UPDATE users SET name = ? WHERE id = ?", text(name, 60, "Navn"), c.user!.id);
  return { ok: true };
});

// ---------------------------------------------------------------- invitations

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(26)); // 26 × 5 bits = 130 bits
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % 32]).join("");
  return chars.match(/.{1,4}/g)!.join("-");
}

async function hashCode(code: string): Promise<string> {
  const normal = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normal));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ROLE_WORD: Record<string, string> = {
  admin: "admin",
  instructor: "instruktør",
  coinstructor: "koinstruktør",
  performer: "deltaker",
  login: "ny innlogging",
};

route("POST", "/instructor/plans", "instructor", async c => {
  const name = text((await body<{name:string}>(c)).name, 60, "Navn");
  const group = await myGroupId(c);
  const handle = randomId(32);
  const db = c.env.DB;
  const [user] = await db.batch<{id:number}>([
    db.prepare("INSERT INTO users(name,webauthn_id,planning) VALUES (?,?,1) RETURNING id").bind(name, handle),
    db.prepare("INSERT INTO user_roles SELECT id,'performer' FROM users WHERE webauthn_id=?").bind(handle),
    db.prepare("INSERT INTO group_members SELECT ?,id,'performer' FROM users WHERE webauthn_id=?").bind(group,handle),
    db.prepare("INSERT INTO programs(group_id,performer_id) SELECT ?,id FROM users WHERE webauthn_id=?").bind(group,handle),
    db.prepare(`INSERT INTO sessions(program_id,name,suggested_weekday)
      SELECT p.id,'Ukens økt',1 FROM programs p JOIN users u ON u.id=p.performer_id WHERE u.webauthn_id=?`).bind(handle),
  ]);
  return {id:user.results[0].id};
});

route("POST", "/invites", "user", async (c) => {
  const { role, name } = await body<{ role: string; name: string }>(c);
  const roles = c.user!.roles;
  const allowed =
    (roles.includes("admin") && ["admin", "instructor"].includes(role)) ||
    (roles.includes("instructor") && ["performer", "coinstructor"].includes(role));
  if (!allowed) throw new HttpError(403, "Du kan ikke invitere til den rollen");
  const n = text(name, 60, "Navn");
  const groupId = role === "performer" || role === "coinstructor" ? await myGroupId(c) : null;
  const code = newCode();
  const hours = Number(c.env.INVITE_TTL_HOURS || 48);
  const expires = new Date(c.now.getTime() + hours * 3600_000).toISOString();
  const row = await first<{ id: number }>(
    c,
    `INSERT INTO invitations (code_hash, role, name, group_id, invited_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    await hashCode(code),
    role,
    n,
    groupId,
    c.user!.id,
    expires,
  );
  return { id: row!.id, code, url: `${c.url.origin}/invite/${code}`, expiresAt: expires, hours };
});

route("GET", "/invites", "user", async (c) => {
  const rows = await all<any>(
    c,
    `SELECT i.id, i.role, i.name, i.expires_at, i.used_at, i.revoked_at, u.name AS used_by_name
     FROM invitations i LEFT JOIN users u ON u.id = i.used_by
     WHERE i.invited_by = ? ORDER BY i.created_at DESC LIMIT 30`,
    c.user!.id,
  );
  const nowIso = c.now.toISOString();
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    name: r.name,
    usedByName: r.used_by_name,
    usedAt: r.used_at,
    expiresAt: r.expires_at,
    status: r.used_at ? "accepted" : r.revoked_at ? "revoked" : r.expires_at < nowIso ? "expired" : "pending",
  }));
});

route("DELETE", "/invites/:id", "user", async (c) => {
  const res = await run(
    c,
    "UPDATE invitations SET revoked_at = ? WHERE id = ? AND invited_by = ? AND used_at IS NULL",
    c.now.toISOString(),
    int(c.params[0], "Invitasjon"),
    c.user!.id,
  );
  if (!res.meta.changes) throw new HttpError(404, "Fant ikke invitasjonen");
  return { ok: true };
});

function inviteProblem(inv: any, now: Date): string | null {
  return !inv
    ? "Lenken er ugyldig."
    : inv.used_at
      ? "Lenken er allerede brukt."
      : inv.revoked_at
        ? "Invitasjonen er trukket tilbake."
        : inv.expires_at < now.toISOString()
          ? "Lenken har gått ut."
          : null;
}

const INVITE_SQL = `SELECT i.*, u.name AS inviter FROM invitations i LEFT JOIN users u ON u.id = i.invited_by`;

async function checkAttempts(c: Ctx) {
  const hourAgo = new Date(c.now.getTime() - 3600_000).toISOString().replace("T", " ").slice(0, 19);
  const tries = (await first<{ n: number }>(
    c,
    "SELECT COUNT(*) AS n FROM invite_attempts WHERE ip = ? AND at > ?",
    c.ip,
    hourAgo,
  ))!.n;
  if (tries >= 10) throw new HttpError(429, "For mange forsøk. Prøv igjen om en time.");
}

async function findInvite(c: Ctx, code: string) {
  await checkAttempts(c);
  const inv = await first<any>(c, `${INVITE_SQL} WHERE code_hash = ?`, await hashCode(code));
  const reason = inviteProblem(inv, c.now);
  if (reason) {
    await run(c, "INSERT INTO invite_attempts (ip) VALUES (?)", c.ip);
    throw new HttpError(410, `${reason} Be om en ny lenke.`);
  }
  return inv;
}

route("POST", "/instructor/code", "instructor", async c => {
  const code = newCode().slice(0, 14);
  await run(c, `INSERT INTO trainer_codes VALUES (?,?,?) ON CONFLICT(user_id)
    DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at`,
    c.user!.id, await hashCode(code), new Date(c.now.getTime() + 86400000).toISOString());
  return { code };
});

route("GET", "/instructor/team", "instructor", async c => {
  return all(c, `SELECT u.name FROM group_members m JOIN users u ON u.id=m.user_id
    WHERE m.group_id=? AND m.kind='instructor' AND m.user_id<>? ORDER BY u.name`,
    await myGroupId(c), c.user!.id);
});

// Consume the credential and grant access in one transaction. Only the
// successful claim can insert a membership, even for simultaneous requests.
async function connectTrainer(c: Ctx, group: number, user: number, claim: D1PreparedStatement) {
  const db = c.env.DB;
  if (await first(c, "SELECT 1 FROM group_members WHERE group_id=? AND user_id=?", group, user))
    throw new HttpError(409, "Denne brukeren er allerede i gruppen.");
  const [result] = await db.batch([
    claim,
    db.prepare("INSERT INTO group_members SELECT ?,?,'instructor' WHERE changes()=1").bind(group, user),
    db.prepare("INSERT INTO secondary_groups SELECT ?,? WHERE changes()=1").bind(group, user),
    db.prepare("INSERT OR IGNORE INTO user_roles SELECT ?,'instructor' WHERE changes()=1").bind(user),
  ]);
  if (!result.meta.changes) throw new HttpError(410, "Koden er ikke lenger gyldig.");
}

route("POST", "/instructor/team", "instructor", async c => {
  const { code, confirm } = await body<{code:string; confirm?:boolean}>(c);
  await checkAttempts(c);
  const hash = await hashCode(text(code, 24, "Kode"));
  const now = c.now.toISOString();
  const trainer = await first<{id:number; name:string}>(c, `SELECT u.id,u.name FROM trainer_codes t
    JOIN users u ON u.id=t.user_id JOIN user_roles r ON r.user_id=u.id AND r.role='instructor'
    WHERE t.code_hash=? AND t.expires_at>?`, hash, now);
  if (!trainer) {
    await run(c, "INSERT INTO invite_attempts (ip) VALUES (?)", c.ip);
    throw new HttpError(410, "Trenerkoden er ugyldig eller utløpt.");
  }
  if (trainer.id === c.user!.id) throw new HttpError(400, "Du kan ikke legge til deg selv.");
  if (confirm === true) {
    await connectTrainer(c, await myGroupId(c), trainer.id,
      c.env.DB.prepare("DELETE FROM trainer_codes WHERE user_id=? AND code_hash=? AND expires_at>?")
        .bind(trainer.id, hash, now));
    await notify(c.env, c.exec, [trainer.id], {kind:"invite", title:"Ny gruppe",
      body:`${c.user!.name} har lagt deg til som koinstruktør.`, link:"#/i"});
  }
  return {name:trainer.name};
});

route("POST", "/invites/accept", "user", async c => {
  const { code } = await body<{code:string}>(c);
  const inv = await findInvite(c, text(code, 64, "Kode"));
  if (inv.for_user || inv.role !== "coinstructor" || !inv.group_id || inv.invited_by === c.user!.id)
    throw new HttpError(403, "Du kan ikke bruke denne invitasjonen.");
  const now = c.now.toISOString();
  await connectTrainer(c, inv.group_id, c.user!.id,
    c.env.DB.prepare(`UPDATE invitations SET used_at=?,used_by=? WHERE id=? AND used_at IS NULL
      AND revoked_at IS NULL AND expires_at>?`).bind(now, c.user!.id, inv.id, now));
  await notifyJoined(c, inv, c.user!.id, c.user!.name);
  return {ok:true};
});

route("GET", "/invites/check/:code", "public", async (c) => {
  const inv = await findInvite(c, decodeURIComponent(c.params[0]));
  return { role: inv.role, roleWord: ROLE_WORD[inv.role], account: c.user?.name, name: inv.name, inviter: inv.inviter ?? null };
});

// A new-phone link for someone already in the app. Admins can make one for
// anybody; instructors for the performers they follow.
route("POST", "/users/:id/login-link", "user", async (c) => {
  const id = int(c.params[0], "Bruker");
  const plan = c.url.searchParams.has("plan");
  if (plan || !c.user!.roles.includes("admin")) await requireManages(c, id);
  const target = await first<{ name: string }>(c, "SELECT name FROM users WHERE id = ?", id);
  if (!target) throw new HttpError(404, "Fant ikke brukeren");
  const code = newCode();
  const hours = Number(c.env.INVITE_TTL_HOURS || 48);
  const expires = new Date(c.now.getTime() + hours * 3600_000).toISOString();
  const row = await first<{ id: number }>(
    c,
    `INSERT INTO invitations (code_hash, role, name, for_user, invited_by, expires_at)
     SELECT ?, ?, name, id, ?, ? FROM users WHERE id=? AND planning=? RETURNING id`,
    await hashCode(code),
    plan ? "performer" : "login",
    c.user!.id,
    expires,
    id,
    Number(plan),
  );
  if (!row) throw new HttpError(409, "Hent deltakerlisten på nytt");
  return { id: row!.id, code, url: `${c.url.origin}/invite/${code}`, expiresAt: expires, hours };
});

// ---------------------------------------------------------------- passkeys

const RP_NAME = "Styrk";
const MAX_OPEN_CHALLENGES = 500;

async function saveChallenge(
  c: Ctx,
  ch: { challenge: string; kind: "register" | "login"; invitationId?: number; webauthnId?: string },
): Promise<string> {
  const nowIso = c.now.toISOString();
  await run(c, "DELETE FROM auth_challenges WHERE expires_at < ?", nowIso);
  const open = (await first<{ n: number }>(c, "SELECT COUNT(*) AS n FROM auth_challenges"))!.n;
  if (open >= MAX_OPEN_CHALLENGES) throw new HttpError(429, "Mange prøver å logge inn akkurat nå. Prøv igjen om litt.");
  const id = randomId(18);
  await run(
    c,
    `INSERT INTO auth_challenges (id, challenge, kind, invitation_id, webauthn_id, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    ch.challenge,
    ch.kind,
    ch.invitationId ?? null,
    ch.webauthnId ?? null,
    new Date(c.now.getTime() + 5 * 60_000).toISOString(),
  );
  return id;
}

/** Single use: the challenge is deleted as it is read. */
async function takeChallenge(c: Ctx, id: unknown, kind: string) {
  const ch = await first<any>(
    c,
    "DELETE FROM auth_challenges WHERE id = ? AND kind = ? AND expires_at > ? RETURNING *",
    typeof id === "string" ? id : "",
    kind,
    c.now.toISOString(),
  );
  if (!ch) throw new HttpError(400, "Det tok for lang tid. Prøv igjen.");
  return ch;
}

async function loginResponse(c: Ctx, userId: number, data: Record<string, unknown>): Promise<Response> {
  const token = await createSession(c.env, userId, c.now);
  return withCookie(json({ ok: true, ...data }), sessionCookie(token, c.url.protocol === "https:"));
}

// Step 1 of joining: the invitation code gives the phone what it needs to
// create a passkey. The app fetches this as soon as the link opens, because
// iPhones only show the passkey prompt straight from a tap.
route("POST", "/auth/register/options", "public", async (c) => {
  const { code } = await body<{ code: string }>(c);
  const inv = await findInvite(c, text(code, 64, "Kode"));
  const existing = inv.for_user
    ? await first<{ id: number; name: string; webauthn_id: string }>(c, "SELECT id, name, webauthn_id FROM users WHERE id = ?", inv.for_user)
    : null;
  const n: string = existing ? existing.name : inv.name;
  const webauthnId = existing?.webauthn_id ?? randomId(32);
  const known = existing
    ? await all<{ id: string; transports: string }>(c, "SELECT id, transports FROM credentials WHERE user_id = ?", existing.id)
    : [];
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: c.url.hostname,
    userName: n,
    userDisplayName: n,
    userID: fromB64url(webauthnId),
    attestationType: "none",
    excludeCredentials: known.map((k) => ({ id: k.id, transports: (k.transports ? k.transports.split(",") : undefined) as any })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    supportedAlgorithmIDs: [-7, -257],
    timeout: 120_000,
  });
  const challengeId = await saveChallenge(c, {
    challenge: options.challenge,
    kind: "register",
    invitationId: inv.id,
    webauthnId,
  });
  return { challengeId, options };
});

// Step 2: check the new passkey, use up the invitation, create the person
// (or add the passkey to them) and log them in.
route("POST", "/auth/register/verify", "public", async (c) => {
  const { challengeId, response, name } = await body<{ challengeId: string; response: any; name?: string }>(c);
  const ch = await takeChallenge(c, challengeId, "register");
  let info;
  try {
    const v = await verifyRegistrationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: c.url.origin,
      expectedRPID: c.url.hostname,
      requireUserVerification: false,
    });
    if (!v.verified) throw new Error("not verified");
    info = v.registrationInfo;
  } catch (e) {
    console.warn("register verify", e);
    throw new HttpError(400, "Passnøkkelen kunne ikke godkjennes. Prøv igjen.");
  }

  const inv = await first<any>(c, `${INVITE_SQL} WHERE i.id = ?`, ch.invitation_id);
  const reason = inviteProblem(inv, c.now);
  if (reason) throw new HttpError(410, `${reason} Be om en ny lenke.`);
  const plan = inv.for_user && inv.role === "performer";
  const n = inv.for_user && !plan ? "" : text(name ?? inv.name, 60, "Navn");
  if (plan) {
    // Claim the link and activate the prepared profile in one transaction.
    const db = c.env.DB;
    const [claim] = await db.batch([
      db.prepare(`UPDATE invitations SET used_at=?,used_by=for_user WHERE id=? AND used_at IS NULL
        AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM users WHERE id=for_user AND planning=1)`)
        .bind(c.now.toISOString(), inv.id),
      db.prepare(`INSERT INTO credentials(id,user_id,public_key,counter,transports)
        SELECT ?,?,?,?,? WHERE changes()=1`).bind(info.credential.id, inv.for_user, info.credential.publicKey,
          info.credential.counter, (info.credential.transports ?? []).join(",")),
      db.prepare("UPDATE users SET name=?,planning=0 WHERE id=? AND changes()=1").bind(n, inv.for_user),
    ]);
    if (!claim.meta.changes) throw new HttpError(410, "Lenken er ikke lenger gyldig.");
    await notifyJoined(c, inv, inv.for_user, n);
    return loginResponse(c, inv.for_user, {role:inv.role});
  }
  const claimed = await run(
    c,
    "UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL",
    c.now.toISOString(),
    inv.id,
  );
  if (!claimed.meta.changes) throw new HttpError(410, "Lenken er allerede brukt. Be om en ny lenke.");

  const userId: number =
    inv.for_user ??
    (await first<{ id: number }>(c, "INSERT INTO users (name, webauthn_id) VALUES (?, ?) RETURNING id", n, ch.webauthn_id))!.id;
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE invitations SET used_by = ? WHERE id = ?").bind(userId, inv.id),
    c.env.DB.prepare("INSERT INTO credentials (id, user_id, public_key, counter, transports) VALUES (?, ?, ?, ?, ?)").bind(
      info.credential.id,
      userId,
      info.credential.publicKey,
      info.credential.counter,
      (info.credential.transports ?? []).join(","),
    ),
  ]);
  if (!inv.for_user) await joinFromInvite(c, inv, userId, n);
  return loginResponse(c, userId, { role: inv.role });
});

route("POST", "/auth/login/options", "public", async (c) => {
  const options = await generateAuthenticationOptions({
    rpID: c.url.hostname,
    userVerification: "preferred",
    timeout: 120_000,
  });
  const challengeId = await saveChallenge(c, { challenge: options.challenge, kind: "login" });
  return { challengeId, options };
});

// The phone reports a failed passkey prompt here, so we can see which
// browser it happened in. Keeps only the newest 200.
route("POST", "/auth/client-error", "public", async (c) => {
  const e = await body<{ place?: string; name?: string; message?: string; ms?: number }>(c);
  const cut = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : null);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO client_errors (place, name, message, ua, ms) VALUES (?, ?, ?, ?, ?)").bind(
      cut(e.place, 20) ?? "?",
      cut(e.name, 60),
      cut(e.message, 300),
      cut(c.req.headers.get("User-Agent"), 300),
      typeof e.ms === "number" ? Math.round(e.ms) : null,
    ),
    c.env.DB.prepare("DELETE FROM client_errors WHERE id <= (SELECT id FROM client_errors ORDER BY id DESC LIMIT 1 OFFSET 200)"),
  ]);
  return { ok: true };
});

route("POST", "/auth/login/verify", "public", async (c) => {
  const { challengeId, response } = await body<{ challengeId: string; response: any }>(c);
  const ch = await takeChallenge(c, challengeId, "login");
  const cred = await first<{ id: string; user_id: number; public_key: ArrayBuffer; counter: number; transports: string; webauthn_id: string }>(
    c,
    `SELECT k.id, k.user_id, k.public_key, k.counter, k.transports, u.webauthn_id
     FROM credentials k JOIN users u ON u.id = k.user_id WHERE k.id = ?`,
    typeof response?.id === "string" ? response.id : "",
  );
  if (!cred) throw new HttpError(400, "Denne passnøkkelen kjenner vi ikke. Be om en ny innloggingslenke.");
  const handle = response?.response?.userHandle;
  if (handle && handle !== cred.webauthn_id) throw new HttpError(400, "Passnøkkelen hører til en annen bruker.");
  let newCounter;
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: c.url.origin,
      expectedRPID: c.url.hostname,
      credential: {
        id: cred.id,
        publicKey: new Uint8Array(cred.public_key),
        counter: cred.counter,
        transports: (cred.transports ? cred.transports.split(",") : undefined) as any,
      },
      requireUserVerification: false,
    });
    if (!v.verified) throw new Error("not verified");
    newCounter = v.authenticationInfo.newCounter;
  } catch (e) {
    console.warn("login verify", e);
    throw new HttpError(400, "Innloggingen kunne ikke godkjennes. Prøv igjen.");
  }
  await run(c, "UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?", newCounter, c.now.toISOString(), cred.id);
  return loginResponse(c, cred.user_id, {});
});

route("POST", "/auth/logout", "user", async (c) => {
  if (c.token) await endSession(c.env, c.token);
  return withCookie(json({ ok: true }), `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
});

/** What an invitation gives: roles, a group and, for a performer, a program. */
async function joinFromInvite(c: Ctx, inv: any, userId: number, name: string) {
  const DB = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  const role = inv.role as string;
  if (role === "performer") {
    stmts.push(
      DB.prepare("INSERT OR IGNORE INTO user_roles VALUES (?, 'performer')").bind(userId),
      DB.prepare("INSERT OR IGNORE INTO group_members VALUES (?, ?, 'performer')").bind(inv.group_id, userId),
    );
  } else if (role === "coinstructor") {
    stmts.push(
      DB.prepare("INSERT OR IGNORE INTO user_roles VALUES (?, 'instructor')").bind(userId),
      DB.prepare("INSERT OR IGNORE INTO group_members VALUES (?, ?, 'instructor')").bind(inv.group_id, userId),
    );
  } else {
    stmts.push(DB.prepare("INSERT OR IGNORE INTO user_roles VALUES (?, 'instructor')").bind(userId));
    if (role === "admin") stmts.push(DB.prepare("INSERT OR IGNORE INTO user_roles VALUES (?, 'admin')").bind(userId));
  }
  await DB.batch(stmts);

  if (role === "performer") {
    const p = await first<{ id: number }>(
      c,
      "INSERT INTO programs (group_id, performer_id) VALUES (?, ?) RETURNING id",
      inv.group_id,
      userId,
    );
    await run(c, "INSERT INTO sessions (program_id, name, suggested_weekday) VALUES (?, 'Ukens økt', 1)", p!.id);
  }

  await notifyJoined(c, inv, userId, name);
}

async function notifyJoined(c: Ctx, inv: {invited_by:number|null; role:string}, userId:number, name:string) {
  const role = inv.role;
  if (inv.invited_by) {
    await notify(c.env, c.exec, [inv.invited_by], {
      kind: "invite",
      title: `${name} takket ja`,
      body: `${name} er nå med som ${ROLE_WORD[role]}.`,
      link: role === "performer" ? `#/i/p/${userId}` : "#/i",
    });
  }
}

// ---------------------------------------------------------------- performer

async function programSessions(c: Ctx, performerId: number, week = weekStart(c.now)) {
  const sessions = await all<{ id: number; name: string; suggested_weekday: number; first_week: string; end_week: string | null; position: number; completed_at: string | null }>(
    c, `SELECT s.id, s.name, s.suggested_weekday, s.first_week, s.end_week, s.position, done.completed_at FROM sessions s
    JOIN programs p ON p.id = s.program_id
    LEFT JOIN completions done ON done.session_id = s.id AND done.performer_id = p.performer_id AND done.week_start = ?
    WHERE p.performer_id = ? AND ${active(week)} ORDER BY s.position, s.id`, week, performerId);
  const exercises = await all<any>(c, `SELECT e.* FROM exercises e JOIN sessions s ON s.id = e.session_id
    JOIN programs p ON p.id = s.program_id WHERE p.performer_id = ? AND ${active(week)} ORDER BY e.position, e.id`, performerId);
  return sessions.map((s) => ({ ...s, exercises: exercises.filter((e) => e.session_id === s.id) }));
}

route("GET", "/performer/home", "performer", async (c) => {
  const me = c.user!.id;
  const stats = await statsFor(c, me);
  const done = new Set((await all<{ exercise_id: number }>(c,
    "SELECT exercise_id FROM checkoffs WHERE performer_id = ? AND week_start = ?", me, stats.current)).map((r) => r.exercise_id));
  const workouts = (await programSessions(c, me)).filter((s) => s.exercises.length)
    .sort((a, b) => a.suggested_weekday - b.suggested_weekday)
    .map((s) => ({
      id: s.id, name: s.name, suggestedWeekday: s.suggested_weekday, completedAt: s.completed_at,
      exercises: s.exercises.map((e) => ({ id: e.id, name: e.name, dose: e.dose, weight: e.weight,
        howTo: e.how_to, done: done.has(e.id) })),
    }));
  const session = workouts.find((s) => !s.completedAt && s.exercises.some((e) => e.done))
    ?? workouts.find((s) => !s.completedAt) ?? workouts[0] ?? null;
  const msg = await first<any>(
    c,
    `SELECT m.id, m.text, m.photo_id, m.created_at, u.name AS from_name,
       EXISTS(SELECT 1 FROM notifications n WHERE n.user_id = r.to_id AND n.kind = 'message' AND n.read_at IS NULL) AS unread
     FROM message_recipients r
     JOIN messages m ON m.id = r.message_id JOIN users u ON u.id = m.from_id
     WHERE r.to_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 1`,
    me,
  );
  const unread = (await first<{ n: number }>(
    c,
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
    me,
  ))!.n;
  const today = osloToday(c.now);
  const nextWeek = addDays(stats.current, 7);
  const next = (await programSessions(c, me, nextWeek)).filter(s => s.exercises.length)
    .sort((a,b) => a.suggested_weekday - b.suggested_weekday)
    .map(s => ({ day: s.suggested_weekday, name:s.name,
      exercises: s.exercises.map(e => [e.name, e.dose, e.weight].filter(Boolean).join(" · ")) }));
  const goal = await goalFor(c, me, nextWeek);
  return {
    nextWeek, next, nextTarget: Math.min(goal?.target ?? next.length, next.length),
    name: c.user!.name,
    today: today.ymd,
    todayWeekday: today.weekday,
    weekNumber: weekNumber(stats.current),
    daysLeft: 6 - today.weekday,
    session,
    trainers: await instructorsOf(c, me),
    others: workouts.filter((s) => s !== session),
    completedAt: session?.completedAt ?? null,
    stats,
    latestMessage: msg
      ? { id: msg.id, read: !msg.unread, text: msg.text, photoId: msg.photo_id, createdAt: msg.created_at, from: msg.from_name }
      : null,
    unread,
  };
});

function checkWorkoutScope(c: Ctx, scope: { userId?: number; week?: string }) {
  if (scope.userId !== undefined && scope.userId !== c.user!.id) throw new HttpError(403, "Bytt til riktig bruker");
  if (scope.week !== undefined && scope.week !== weekStart(c.now)) throw new HttpError(409, "Uka er over. Åpne ukens økt på nytt.");
}

route("POST", "/checkoffs", "performer", async (c) => {
  const workout = await body<{ userId?: number; week?: string; exerciseId: number; done: boolean }>(c);
  checkWorkoutScope(c, workout);
  const { exerciseId, done } = workout;
  const id = int(exerciseId, "Øvelse");
  const owns = await first(
    c,
    `SELECT 1 FROM exercises e JOIN sessions s ON s.id = e.session_id JOIN programs p ON p.id = s.program_id
     WHERE e.id = ? AND p.performer_id = ? AND ${active(weekStart(c.now))}`,
    id,
    c.user!.id,
  );
  if (!owns) throw new HttpError(404, "Fant ikke øvelsen");
  const w = weekStart(c.now);
  if (done) await run(c, "INSERT OR IGNORE INTO checkoffs (exercise_id, performer_id, week_start) VALUES (?, ?, ?)", id, c.user!.id, w);
  else await run(c, "DELETE FROM checkoffs WHERE exercise_id = ? AND performer_id = ? AND week_start = ?", id, c.user!.id, w);
  return { ok: true };
});

// Re-evaluate against the latest stored plan in one statement. Lowering a
// target can unlock several levels. Carry surplus sessions into the next one.
function awardSessionLevels(c: Ctx, pid: number, streak: number) {
  return c.env.DB.prepare(`
    WITH RECURSIVE
    previous AS (SELECT * FROM level_ups WHERE performer_id=?1 ORDER BY level DESC LIMIT 1),
    plan AS (
      SELECT level_plan AS steps, (SELECT COUNT(*) FROM completions WHERE performer_id=?1) AS total
      FROM programs WHERE performer_id=?1 AND level_plan!='[]'
    ),
    earned(level, used) AS (
      SELECT COALESCE((SELECT level FROM previous),1),
        COALESCE((SELECT sessions_used FROM previous),
          (SELECT COUNT(*) FROM completions WHERE performer_id=?1 AND week_start <= (SELECT week_start FROM previous)))
      FROM plan
      UNION ALL
      SELECT level+1, used + json_extract(steps,'$[' || (min(level,json_array_length(steps))-1) || '].sessions')
      FROM earned, plan WHERE used < total
    )
    INSERT OR IGNORE INTO level_ups(performer_id,level,week_start,streak,sessions_used)
    SELECT ?1,level,?2,?3,used FROM earned, plan WHERE used <= total AND level > COALESCE((SELECT level FROM previous),1)
    RETURNING level
  `).bind(pid, weekStart(c.now), streak);
}

route("POST", "/completions", "performer", async (c) => {
  const workout = await body<{ userId?: number; week?: string; sessionId: number; photoId?: number }>(c);
  checkWorkoutScope(c, workout);
  const { sessionId, photoId } = workout;
  const me = c.user!.id;
  const sid = int(sessionId, "Økt");
  const owns = await first(
    c,
    `SELECT 1 FROM sessions s JOIN programs p ON p.id = s.program_id WHERE s.id = ? AND p.performer_id = ? AND ${active(weekStart(c.now))}`,
    sid,
    me,
  );
  if (!owns) throw new HttpError(404, "Fant ikke økta");
  const photo = await ownPhoto(c, photoId);
  const w = weekStart(c.now);
  const inserted = await run(
    c,
    "INSERT OR IGNORE INTO completions (session_id, performer_id, week_start, photo_id) VALUES (?, ?, ?, ?)",
    sid,
    me,
    w,
    photo,
  );
  if (!inserted.meta.changes && photo) {
    await run(c, "UPDATE completions SET photo_id = ? WHERE session_id = ? AND performer_id = ? AND week_start = ?", photo, sid, me, w);
  }

  const stats = await statsFor(c, me);
  let leveledUp: { level: number; streak: number } | null = null;
  if (inserted.meta.changes && stats.levelPlan.length) {
    const result = await awardSessionLevels(c, me, stats.streak).all<{level:number}>();
    if (result.results.length) leveledUp = {level: Math.max(...result.results.map(r => r.level)), streak: stats.streak};
  } else if (inserted.meta.changes && stats.doneThisWeek && stats.progress >= stats.weeksPerLevel) {
    const level = stats.level + 1;
    const res = await run(
      c,
      "INSERT OR IGNORE INTO level_ups (performer_id, level, week_start, streak) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM level_ups WHERE performer_id = ? AND week_start = ?) AND EXISTS (SELECT 1 FROM programs WHERE performer_id=? AND level_plan='[]')",
      me,
      level,
      w,
      stats.streak, me, w, me,
    );
    if (res.meta.changes) leveledUp = { level, streak: stats.streak };
  }

  if (inserted.meta.changes) {
    const instructors = (await instructorsOf(c, me)).map((i) => i.id);
    await notify(c.env, c.exec, instructors, {
      kind: "completion",
      title: leveledUp
        ? `${c.user!.name} nådde nivå ${leveledUp.level}!`
        : stats.sessionCount > 1 ? `${c.user!.name} har gjennomført en økt` : `${c.user!.name} har gjennomført ukens økt`,
      body: leveledUp ? "Nivåmålet er nådd. Gi en reaksjon!" : "Gi en reaksjon?",
      link: `#/i/p/${me}`,
      photoId: photo,
    });
    if (leveledUp) {
      await notify(c.env, c.exec, [me], {
        kind: "level",
        title: `Nivå ${leveledUp.level}!`,
        body: "Du nådde nivåmålet. Bare fortsett sånn!",
        link: "#/p/progress",
      });
    }
  }
  return { ok: true, leveledUp, stats: await statsFor(c, me) };
});

route("POST", "/performer/extra", "performer", async (c) => {
  const b = await body<{activity: string; note?: string; trainer?: string}>(c);
  const me = c.user!.id;
  const activity = text(b.activity, 80, "Aktivitet");
  const note = text(b.note, 240, "Notat", false);
  const trainer = b.trainer ? int(b.trainer, "Trener") : null;
  if (trainer && !(await instructorsOf(c, me)).some((t) => t.id === trainer)) throw new HttpError(403, "Ukjent trener");
  const writes = [c.env.DB.prepare("INSERT INTO extra_workouts (performer_id, trainer_id, activity, note, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(me, trainer, activity, note, c.now.toISOString().replace("T", " ").slice(0, 19))];
  if (trainer) writes.push(c.env.DB.prepare(
    "INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'completion', ?, ?, ?)"
  ).bind(trainer, `${c.user!.name} har logget en ekstraøkt`, activity, `#/i/p/${me}`));
  await c.env.DB.batch(writes);
  if (trainer) c.exec.waitUntil(pushInbox(c.env, null, [trainer]));
  return { ok: true };
});

function extras(c: Ctx, pid: number, trainer: number | null = null) {
  return all(c, `SELECT e.activity, e.note, e.created_at AS at, u.name AS trainer
    FROM extra_workouts e LEFT JOIN users u ON u.id = e.trainer_id
    WHERE e.performer_id = ?1 AND (?2 IS NULL OR e.trainer_id = ?2) ORDER BY e.id DESC LIMIT 12`, pid, trainer);
}

route("GET", "/performer/progress", "performer", async (c) => {
  const stats = await statsFor(c, c.user!.id);
  const levels = await all<any>(
    c,
    "SELECT level, week_start, streak FROM level_ups WHERE performer_id = ? ORDER BY level",
    c.user!.id,
  );
  const plan = await all<{id:number; name:string; done:number}>(c,
    `SELECT s.id, s.name, done.id IS NOT NULL AS done
     FROM programs p JOIN sessions s ON s.program_id=p.id
     LEFT JOIN completions done ON done.session_id=s.id AND done.performer_id=p.performer_id AND done.week_start=?
     WHERE p.performer_id=? AND ${active(stats.current)} AND EXISTS (SELECT 1 FROM exercises e WHERE e.session_id=s.id)
     ORDER BY s.suggested_weekday, s.position, s.id`, stats.current, c.user!.id);
  const ready = plan.length > 0;
  const count = await first<{ n: number }>(c, "SELECT COUNT(*) AS n FROM extra_workouts WHERE performer_id = ?", c.user!.id);
  return { stats, levels, ready, plan, extraCount: count!.n, extras: await extras(c, c.user!.id) };
});

// ---------------------------------------------------------------- instructor

const roster = `SELECT DISTINCT u.id, u.name, u.planning FROM group_members gi
  JOIN group_members gp ON gp.group_id = gi.group_id AND gp.kind = 'performer'
  JOIN users u ON u.id = gp.user_id
  WHERE gi.user_id = ?1 AND gi.kind = 'instructor'`;
const hasExercises = (week: string) => `EXISTS (SELECT 1 FROM exercises e JOIN sessions s ON s.id = e.session_id
  JOIN programs pr ON pr.id = s.program_id WHERE pr.performer_id = p.id AND ${active(week)})`;

route("GET", "/instructor/people", "instructor", async (c) => ({
  performers: await all(c, `SELECT p.id,p.name, ${hasExercises(weekStart(c.now))} AS ready FROM (${roster}) p WHERE p.planning=0 ORDER BY p.name`, c.user!.id),
}));

route("GET", "/instructor/overview", "instructor", async (c) => {
  const w = weekStart(c.now);
  const instructor = c.user!.id;
  type PersonRow = {
    planning:number;
    id: number; name: string; ready: number; level: number; completionId: number | null;
    completed_at: string; photo_id: number | null; reactions: number; unanswered: number; planned: number; finished: number;
  };
  type WeekRow = { performer_id: number; week_start: string };
  const [people, weeks] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT p.*, ${hasExercises(weekStart(c.now))} AS ready,
      (SELECT COUNT(*) FROM sessions s JOIN programs pr ON pr.id=s.program_id WHERE pr.performer_id=p.id AND ${active(w)}) AS planned,
      (SELECT COUNT(*) FROM completions co JOIN sessions s ON s.id=co.session_id WHERE co.performer_id=p.id AND co.week_start=?2 AND ${active(w)}) AS finished,
      (SELECT COUNT(*) FROM completions co JOIN sessions s ON s.id=co.session_id
        WHERE co.performer_id=p.id AND co.week_start=?2 AND ${active(w)}
        AND NOT EXISTS (SELECT 1 FROM reactions r WHERE r.completion_id=co.id)) AS unanswered,
      1 + (SELECT COUNT(*) FROM level_ups WHERE performer_id = p.id) AS level,
      c.id AS completionId, c.completed_at, c.photo_id,
      (SELECT COUNT(*) FROM reactions WHERE completion_id = c.id) AS reactions
      FROM (${roster}) p LEFT JOIN completions c ON c.id = (
        SELECT id FROM completions WHERE performer_id = p.id AND week_start = ?2 AND session_id IN (SELECT id FROM sessions s WHERE ${active(w)})
        ORDER BY completed_at DESC, id DESC LIMIT 1)
      ORDER BY p.name`).bind(instructor, w),
    c.env.DB.prepare(`SELECT c.performer_id, c.week_start FROM (${roster}) p
      JOIN reached_weeks c ON c.performer_id=p.id`).bind(instructor),
  ]) as [D1Result<PersonRow>, D1Result<WeekRow>];
  const completed = new Set(weeks.results.map((r) => r.performer_id + "/" + r.week_start));
  const out = people.results.map((p) => {
    return {
      planning:!!p.planning, id: p.id, name: p.name, level: p.level, planned: p.planned, finished: p.finished, unanswered: p.unanswered, needsSetup: !p.ready,
      ...weeklyProgress(w, (week) => completed.has(p.id + "/" + week)),
      completion: p.completionId ? { id: p.completionId, at: p.completed_at, photoId: p.photo_id, reactions: p.reactions } : null,
    };
  });
  return { weekNumber: weekNumber(w), performers: out };
});

route("GET", "/instructor/performers/:id", "instructor", async (c) => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const u = await first<{ id: number; name: string; planning:number }>(c, "SELECT id, name, planning FROM users WHERE id = ?", pid);
  const stats = await statsFor(c, pid);
  const comps = await all<any>(
    c,
    `SELECT c.id, c.session_id, c.week_start, c.completed_at, c.photo_id FROM completions c
     WHERE c.performer_id = ? ORDER BY c.completed_at DESC, c.id DESC LIMIT 8`,
    pid,
  );
  const reactions = comps.length
    ? await all<any>(
        c,
        `SELECT r.completion_id, r.kind, r.comment, r.photo_id, r.created_at, u.name AS from_name FROM reactions r
         JOIN users u ON u.id = r.instructor_id
         WHERE r.completion_id IN (${comps.map(() => "?").join(",")}) ORDER BY r.created_at`,
        ...comps.map((x) => x.id),
      )
    : [];
  const checked = new Set((await all<{exercise_id: number}>(c,
    "SELECT exercise_id FROM checkoffs WHERE performer_id = ? AND week_start = ?", pid, stats.current,
  )).map(row => row.exercise_id));
  const nextWeek = addDays(stats.current, 7);
  const upcoming = await all(c, `SELECT s.id, s.name, s.suggested_weekday AS day, s.first_week = ? AS changed
    FROM sessions s WHERE s.program_id = ? AND ${active(nextWeek)}
    ORDER BY s.suggested_weekday, s.id`, nextWeek, stats.programId);
  // The original plan has no start date. Do not count time before the first recorded workout as missed.
  const history = await all(c, `WITH RECURSIVE dates(w) AS (
    SELECT date(?1, '-56 days') UNION ALL SELECT date(w, '+7 days') FROM dates WHERE date(w, '+7 days') < ?1
  ) SELECT w, COUNT(s.id) AS planned, COUNT(done.id) AS finished
    FROM dates JOIN sessions s ON s.program_id=?2 AND s.first_week <= w AND (s.end_week IS NULL OR s.end_week > w)
    LEFT JOIN completions done ON done.session_id=s.id AND done.week_start=w AND done.performer_id=?3
    WHERE w >= ?4 GROUP BY w ORDER BY w`, stats.current, stats.programId, pid, stats.firstWeek);
  const sessions = (await programSessions(c, pid))
    .sort((a, b) => a.suggested_weekday - b.suggested_weekday)
    .map(s => ({
      id: s.id, name: s.name, day: s.suggested_weekday, done: !!s.completed_at,
      total: s.exercises.length, checked: s.exercises.filter(e => checked.has(e.id)).length,
    }));
  return {
    id: u!.id,
    name: u!.name,
    planning: !!u!.planning,
    stats,
    history, nextWeek, upcoming, goal: await goalFor(c, pid, nextWeek),
    instructors: await instructorsOf(c, pid),
    extras: await extras(c, pid, c.user!.id),
    sessions,
    exerciseCount: sessions.reduce((n, s) => n + s.total, 0),
    checkedThisWeek: sessions.reduce((n, s) => n + s.checked, 0),
    completions: comps.map((x) => ({
      id: x.id,
      sessionId: x.session_id,
      weekStart: x.week_start,
      weekNumber: weekNumber(x.week_start),
      at: x.completed_at,
      photoId: x.photo_id,
      reactions: reactions
        .filter((r) => r.completion_id === x.id)
        .map((r) => ({ kind: r.kind, comment: r.comment, photoId: r.photo_id, from: r.from_name, at: r.created_at })),
    })),
  };
});

route("POST", "/reactions", "instructor", async (c) => {
  const { completionId, kind, comment, photoId } = await body<any>(c);
  const comp = await first<{ performer_id: number }>(
    c,
    "SELECT performer_id FROM completions WHERE id = ?",
    int(completionId, "Økt"),
  );
  if (!comp) throw new HttpError(404, "Fant ikke økta");
  await requireManages(c, comp.performer_id);
  const k = text(kind, 40, "Reaksjon");
  const cm = text(comment, 500, "Kommentar", false);
  const photo = await ownPhoto(c, photoId);
  await run(
    c,
    "INSERT INTO reactions (completion_id, instructor_id, kind, comment, photo_id) VALUES (?, ?, ?, ?, ?)",
    completionId,
    c.user!.id,
    k,
    cm,
    photo,
  );
  await notify(c.env, c.exec, [comp.performer_id], {
    kind: "reaction",
    title: `${c.user!.name} reagerte på økta di`,
    body: cm ? `${k} ${cm}` : k,
    link: "#/p/inbox",
    photoId: photo,
  });
  return { ok: true };
});

function editWeek(c: Ctx) {
  const current = weekStart(c.now);
  const week = c.url.searchParams.get("week");
  if (week === null) return current;
  if (week !== addDays(current, 7)) throw new HttpError(400, "Uka har skiftet. Åpne planen på nytt.");
  return week;
}

route("PUT", "/programs/:id/levels", "instructor", async c => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const {revision, levels} = await body<{revision:number; levels:LevelStep[]}>(c);
  if (!Number.isSafeInteger(revision) || !Array.isArray(levels) || levels.length > 100)
    throw new HttpError(400, "Sjekk nivåplanen (maks 100 nivåer)");
  const plan = levels.map(step => {
    if (!Number.isInteger(step?.sessions) || step.sessions < 1 || step.sessions > 365)
      throw new HttpError(400, "Velg 1–365 økter per nivå");
    return {name:text(step.name, 40, "Navn", false), description:text(step.description, 300, "Beskrivelse", false), sessions:step.sessions};
  });
  const stats = await statsFor(c, pid);
  if (!stats.programId) throw new HttpError(404, "Fant ikke planen");
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare("UPDATE programs SET level_plan=?, revision=? WHERE id=?").bind(JSON.stringify(plan), revision+1, stats.programId),
      awardSessionLevels(c, pid, stats.streak),
    ]);
  } catch (e) {
    if (String(e).includes("stale_program_revision")) throw new HttpError(409, "Planen er endret. Hent på nytt.");
    throw e;
  }
  return {ok:true};
});

route("PUT", "/programs/:id/goal", "instructor", async c => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const week = editWeek(c);
  const b = await body<{target:number; weeks:number; cumulative:boolean; revision:number}>(c);
  const program = await first<{id:number; revision:number}>(c, "SELECT id, revision FROM programs WHERE performer_id=?", pid);
  if (!program || program.revision !== b.revision) throw new HttpError(409, "Planen er endret. Hent på nytt.");
  const count = (await programSessions(c, pid, week)).length;
  if (week === weekStart(c.now) || !count || !Number.isInteger(b.target) || b.target < 0 || b.target > count ||
      !Number.isInteger(b.weeks) || b.weeks < 1 || b.weeks > 52 || typeof b.cumulative !== "boolean")
    throw new HttpError(400, "Sjekk antall økter og uker");
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare("UPDATE programs SET revision=? WHERE id=?").bind(b.revision+1, program.id),
      db.prepare("INSERT OR REPLACE INTO training_goals (program_id,first_week,target,weeks,cumulative) VALUES (?,?,?,?,?)")
        .bind(program.id, week, b.target || null, b.weeks, Number(b.cumulative)),
    ]);
  } catch (e) {
    if (String(e).includes("stale_program_revision")) throw new HttpError(409, "Planen er endret. Hent på nytt.");
    throw e;
  }
  return {ok:true};
});

route("GET", "/programs/:id", "instructor", async (c) => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const week = editWeek(c);
  const p = await first<{ weeks_per_level: number; revision: number }>(c, "SELECT weeks_per_level, revision FROM programs WHERE performer_id = ?", pid);
  const sessions = await programSessions(c, pid, week);
  const target = c.url.searchParams.get("session");
  const session = target ? sessions.find((s) => s.id === Number(target)) : sessions[0];
  if (target && target !== "new" && !session) throw new HttpError(404, "Fant ikke økta");
  const name = (await first<{ name: string }>(c, "SELECT name FROM users WHERE id = ?", pid))!.name;
  return {
    performerName: name,
    choices: sessions.filter(s => s.id !== session?.id).map(s => ({id:`${pid}?${c.url.searchParams.has("week") ? "week=" + week + "&" : ""}session=${s.id}`, name:s.name})),
    days: sessions.map((s) => s.suggested_weekday),
    revision: p?.revision ?? 0,
    weeksPerLevel: p?.weeks_per_level ?? 8,
    session: session
      ? {
          id: session.id,
          name: session.name,
          suggestedWeekday: session.suggested_weekday,
          exercises: session.exercises.map((e: any) => ({ id: e.id, name: e.name, dose: e.dose, weight: e.weight, howTo: e.how_to })),
        }
      : null,
  };
});

route("PUT", "/programs/:id", "instructor", async (c) => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const week = editWeek(c);
  const future = week !== weekStart(c.now);
  const b = await body<any>(c);
  const weeks = Number(b.weeksPerLevel);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) throw new HttpError(400, "Uker per nivå må være 1–52");
  const day = Number(b.suggestedWeekday);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new HttpError(400, "Ugyldig dag");
  const sessionName = text(b.sessionName, 40, "Navn på økta");
  if (!Array.isArray(b.exercises) || b.exercises.length > 20) throw new HttpError(400, "Maks 20 øvelser");
  const exercises = b.exercises.map((e: any) => ({
    id: e.id ? int(e.id, "Øvelse") : null,
    name: text(e.name, 60, "Navn på øvelse"),
    dose: text(e.dose, 40, "Sett og reps", false),
    weight: text(e.weight, 30, "Vekt", false),
    howTo: text(e.howTo, 300, "Forklaring", false),
  }));

  const DB = c.env.DB;
  const conflict = new HttpError(409, "Økta er endret av en annen instruktør.");
  const revision = b.revision ?? 0;
  let program = await first<{ id: number; revision: number }>(c, "SELECT id, revision FROM programs WHERE performer_id = ?", pid);
  if (revision !== (program?.revision ?? 0)) throw conflict;
  if (!program) {
    await run(c, "INSERT OR IGNORE INTO programs (group_id, performer_id) VALUES (?, ?)", await myGroupId(c), pid);
    program = await first(c, "SELECT id, revision FROM programs WHERE performer_id = ?", pid);
  }
  const sessions = await programSessions(c, pid, week);
  const adding = b.sessionId === "new";
  if (adding && !future && (await programSessions(c, pid, addDays(week, 7))).length >= 7) throw new HttpError(400, "Neste uke har allerede sju økter");
  if (adding && (!sessions[0]?.exercises.length || sessions.length >= 7)) throw new HttpError(400, "Velg mellom én og sju økter");
  const existing = b.sessionId == null ? sessions[0] : sessions.find((s) => s.id === b.sessionId);
  if (!existing && !adding && b.sessionId != null) throw new HttpError(404, "Fant ikke økta");
  if (!exercises.length) throw new HttpError(400, "Legg til minst én øvelse");
  const replace = future && existing && existing.first_week !== week;
  const session = (!replace && existing) || { id: 1 + Math.floor(Math.random() * 2 ** 50), exercises: [] };
  if (replace) for (const e of exercises) e.id = null;
  const keep = new Set(exercises.filter((e: any) => e.id).map((e: any) => e.id));
  const existingIds = new Set(session.exercises.map((e: any) => e.id));
  for (const id of keep) if (!existingIds.has(id)) throw new HttpError(400, "Ukjent øvelse");

  const stmts: D1PreparedStatement[] = [
    DB.prepare("UPDATE programs SET weeks_per_level = COALESCE(?, weeks_per_level), revision = ? WHERE id = ?").bind(future ? null : weeks, revision + 1, program!.id),
    ...(replace ? [DB.prepare("UPDATE sessions SET end_week = ? WHERE id = ?").bind(week, existing.id)] : []),
    !existing || replace ? DB.prepare("INSERT INTO sessions (id, program_id, position, name, suggested_weekday, first_week) VALUES (?, ?, ?, ?, ?, ?)").bind(
      session.id, program!.id, existing?.position ?? sessions.length, sessionName, day, adding || future ? week : "")
    : DB.prepare("UPDATE sessions SET name = ?, suggested_weekday = ? WHERE id = ?").bind(sessionName, day, session.id),
  ];
  for (const old of session.exercises) {
    if (!keep.has(old.id)) stmts.push(DB.prepare("DELETE FROM exercises WHERE id = ?").bind(old.id));
  }
  exercises.forEach((e: any, i: number) => {
    stmts.push(
      e.id
        ? DB.prepare("UPDATE exercises SET name = ?, dose = ?, weight = ?, how_to = ?, position = ? WHERE id = ?").bind(
            e.name, e.dose, e.weight, e.howTo, i, e.id,
          )
        : DB.prepare("INSERT INTO exercises (session_id, name, dose, weight, how_to, position) VALUES (?, ?, ?, ?, ?, ?)").bind(
            session!.id, e.name, e.dose, e.weight, e.howTo, i,
          ),
    );
  });
  try {
    await DB.batch(stmts);
  } catch (error) {
    if (String(error).includes("stale_program_revision")) throw conflict;
    throw error;
  }

  if (future || await first(c, "SELECT 1 FROM users WHERE id=? AND planning=1", pid)) return { ok: true };
  // The waiting screen promises a notification when the session is ready.
  const firstTime = session.exercises.length === 0;
  await notify(c.env, c.exec, [pid], {
    kind: "session",
    title: firstTime ? "Ukens økt er klar!" : "Økta di er oppdatert",
    body: firstTime ? `${sessionName}: ${exercises.length} øvelser. Gjør den når det passer denne uka.` : `${c.user!.name} har gjort endringer i ${sessionName}.`,
    link: "#/p",
  });
  return { ok: true };
});

route("DELETE", "/programs/:id/sessions/:sid", "instructor", async (c) => {
  const pid = int(c.params[0], "Deltaker");
  await requireManages(c, pid);
  const week = editWeek(c);
  const future = week !== weekStart(c.now);
  const sid = int(c.params[1], "Økt");
  const sessions = await programSessions(c, pid, week);
  const target = sessions.find(s => s.id === sid);
  if (target?.end_week) throw new HttpError(400, "Økta er allerede endret fra neste uke");
  if (!target || sessions.length < 2 || (!future && (await programSessions(c, pid, addDays(week, 7))).length < 2)) throw new HttpError(400, "Behold minst én økt");
  const revision = int(c.url.searchParams.get("revision"), "Versjon");
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare("UPDATE programs SET revision = ? WHERE performer_id = ?").bind(revision + 1, pid),
      db.prepare("UPDATE sessions SET end_week = ? WHERE id = ?").bind(week, sid),
    ]);
  } catch (error) {
    if (String(error).includes("stale_program_revision")) throw new HttpError(409, "Hent øktene på nytt");
    throw error;
  }
  return { ok: true };
});

route("POST", "/messages", "instructor", async (c) => {
  const b = await body<any>(c);
  if (!Array.isArray(b.to) || !b.to.length || b.to.length > 50) throw new HttpError(400, "Velg minst én mottaker");
  const to = [...new Set(b.to.map((x: unknown) => int(x, "Mottaker")))] as number[];
  for (const id of to) await requireManages(c, id);
  if (await first(c, "SELECT 1 FROM users WHERE planning=1 AND id IN (SELECT value FROM json_each(?))", JSON.stringify(to)))
    throw new HttpError(400, "Deltakeren har ikke blitt med ennå");
  const t = text(b.text, 1000, "Meldingen");
  const photo = await ownPhoto(c, b.photoId);
  const m = await first<{ id: number }>(
    c,
    "INSERT INTO messages (from_id, text, photo_id) VALUES (?, ?, ?) RETURNING id",
    c.user!.id,
    t,
    photo,
  );
  await c.env.DB.batch(
    to.map((id) => c.env.DB.prepare("INSERT INTO message_recipients VALUES (?, ?)").bind(m!.id, id)),
  );
  await notify(c.env, c.exec, to, {
    kind: "message",
    title: `Melding fra ${c.user!.name}`,
    body: t,
    link: "#/p",
    photoId: photo,
  });
  return { ok: true, sent: to.length };
});

// ---------------------------------------------------------------- admin

route("GET", "/admin/users", "admin", async (c) => {
  const users = await all<any>(
    c,
    `SELECT u.id, u.name, u.created_at, GROUP_CONCAT(r.role) AS roles,
       (SELECT COUNT(*) FROM credentials k WHERE k.user_id = u.id) AS passkeys,
       (SELECT MAX(last_seen_at) FROM auth_sessions a WHERE a.user_id = u.id) AS last_seen
     FROM users u LEFT JOIN user_roles r ON r.user_id = u.id WHERE u.planning=0 GROUP BY u.id ORDER BY u.name`,
  );
  return users.map((u) => ({ ...u, roles: u.roles ? String(u.roles).split(",") : [] }));
});

route("DELETE", "/admin/users/:id", "admin", async (c) => {
  const id = int(c.params[0], "Bruker");
  if (id === c.user!.id) throw new HttpError(400, "Du kan ikke fjerne deg selv");
  await run(c, "DELETE FROM users WHERE id = ?", id);
  return { ok: true };
});

// ---------------------------------------------------------------- notifications & push

for (const role of ["performer", "instructor", "admin"] as const) {
  const path = `/${role}/training-alerts`;
  route("GET", path, role, async (c) => {
    type Settings = { missed_day: number; empty_week: number };
    const row = role === "admin"
      ? await first<Settings>(c, "SELECT missed_day, empty_week FROM training_alert_settings WHERE id=1")
      : await first<Settings>(c,
      "SELECT missed_day, empty_week FROM training_alerts WHERE user_id=? AND role=?", c.user!.id, role);
    return { missedDay: !!row?.missed_day, emptyWeek: !!row?.empty_week };
  });

  route("PUT", path, role, async (c) => {
    const prefs = await body<{ missedDay: boolean; emptyWeek: boolean }>(c);
    if (typeof prefs?.missedDay !== "boolean" || typeof prefs.emptyWeek !== "boolean") {
      throw new HttpError(400, "Ugyldige varselvalg");
    }
    const { missedDay, emptyWeek } = prefs;
    if (role === "admin") {
      await run(c, "UPDATE training_alert_settings SET missed_day=?, empty_week=? WHERE id=1",
        Number(missedDay), Number(emptyWeek));
    } else await run(c, `INSERT INTO training_alerts(user_id, role, missed_day, empty_week) VALUES (?,?,?,?)
      ON CONFLICT(user_id, role) DO UPDATE SET missed_day=excluded.missed_day, empty_week=excluded.empty_week`,
      c.user!.id, role, Number(missedDay), Number(emptyWeek));
    return { missedDay, emptyWeek };
  });
}

route("GET", "/notifications", "user", async (c) => {
  return all<any>(
    c,
    `SELECT id, kind, title, body, link, photo_id AS photoId, created_at AS createdAt, read_at AS readAt
     FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`,
    c.user!.id,
  );
});

route("GET", "/notifications/latest", "user", async (c) => {
  const n = await first<any>(
    c,
    `SELECT title, body, link FROM notifications WHERE user_id = ? AND read_at IS NULL
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    c.user!.id,
  );
  const unread = (await first<{ n: number }>(
    c,
    "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
    c.user!.id,
  ))!.n;
  return { latest: n, unread };
});

route("POST", "/notifications/read", "user", async (c) => {
  await run(c, "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", c.now.toISOString(), c.user!.id);
  return { ok: true };
});

route("POST", "/push/subscribe", "user", async (c) => {
  const { endpoint } = await body<{ endpoint: string }>(c);
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !isAllowedPushEndpoint(endpoint)) {
    throw new HttpError(400, "Ukjent varseltjeneste");
  }
  await run(
    c,
    "INSERT INTO push_subs (user_id, endpoint) VALUES (?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id",
    c.user!.id,
    endpoint,
  );
  return { ok: true };
});

route("POST", "/push/unsubscribe", "user", async (c) => {
  const { endpoint } = await body<{ endpoint: string }>(c);
  await run(c, "DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?", String(endpoint), c.user!.id);
  return { ok: true };
});

// ---------------------------------------------------------------- photos

const MAX_PHOTO = 1_500_000;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

route("POST", "/photos", "user", async (c) => {
  const type = (c.req.headers.get("Content-Type") || "").split(";")[0].trim();
  if (!PHOTO_TYPES.includes(type)) throw new HttpError(415, "Bare bilder (JPEG, PNG, WebP)");
  if (Number(c.req.headers.get("Content-Length") || 0) > MAX_PHOTO) throw new HttpError(413, "Bildet er for stort");
  const data = await c.req.arrayBuffer();
  if (!data.byteLength || data.byteLength > MAX_PHOTO) throw new HttpError(413, "Bildet er for stort");
  const row = await first<{ id: number }>(
    c,
    "INSERT INTO photos (id, owner_id, mime, data) VALUES (1 + (random() & 4503599627370495), ?, ?, ?) RETURNING id",
    c.user!.id,
    type,
    data,
  );
  return { id: row!.id };
});

route("GET", "/photos/:id", "user", async (c) => {
  const id = int(c.params[0], "Bilde");
  const me = c.user!.id;
  const manage = (col: string) => `EXISTS (SELECT 1 FROM group_members gi JOIN group_members gp ON gp.group_id = gi.group_id
      WHERE gi.user_id = ?2 AND gi.kind = 'instructor' AND gp.user_id = ${col} AND gp.kind = 'performer')`;
  const row = await c.env.DB.prepare(
    `SELECT p.mime, p.data FROM photos p WHERE p.id = ?1 AND (
       p.owner_id = ?2
       OR EXISTS (SELECT 1 FROM completions c WHERE c.photo_id = p.id AND (c.performer_id = ?2 OR ${manage("c.performer_id")}))
       OR EXISTS (SELECT 1 FROM messages m JOIN message_recipients r ON r.message_id = m.id
                  WHERE m.photo_id = p.id AND (r.to_id = ?2 OR m.from_id = ?2))
       OR EXISTS (SELECT 1 FROM reactions x JOIN completions c ON c.id = x.completion_id
                  WHERE x.photo_id = p.id AND (c.performer_id = ?2 OR ${manage("c.performer_id")}))
       OR EXISTS (SELECT 1 FROM notifications n WHERE n.photo_id = p.id AND n.user_id = ?2)
     )`,
  )
    .bind(id, me)
    .first<{ mime: string; data: ArrayBuffer | number[] }>();
  if (!row) throw new HttpError(404, "Fant ikke bildet");
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
  return new Response(bytes, {
    headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
});

// ---------------------------------------------------------------- reminders (cron)

// Oslo midnight is 22:00 or 23:00 UTC the previous day, including DST weeks.
function osloMidnight(date: string) {
  const previous = addDays(date, -1);
  const summer = osloToday(new Date(previous + "T22:00:00Z")).ymd === date;
  return previous + (summer ? " 22:00:00" : " 23:00:00");
}

async function sendTrainingAlerts(env: Env, now: Date) {
  const { ymd, weekday } = osloToday(now);
  const yesterday = addDays(ymd, -1);
  const day = (weekday + 6) % 7;
  const week = addDays(yesterday, -day);
  // On Monday a weekly alert takes precedence over a missed Sunday session.
  // Check preferences and record delivery together so retries only push new rows.
  const inserted = await env.DB.prepare(`
    WITH pending AS (
      SELECT p.performer_id AS pid, u.name,
        MAX(s.suggested_weekday = ?1) AS missed,
        (?1 = 6
          AND NOT EXISTS (SELECT 1 FROM completions WHERE performer_id=u.id AND week_start=?2)
          AND NOT EXISTS (SELECT 1 FROM checkoffs WHERE performer_id=u.id AND week_start=?2)
          AND NOT EXISTS (SELECT 1 FROM extra_workouts WHERE performer_id=u.id
                          AND created_at >= ?3 AND created_at < ?4)) AS empty
      FROM programs p JOIN users u ON u.id=p.performer_id
      JOIN sessions s ON s.program_id=p.id
      WHERE u.planning=0 AND ${active(week)}
        AND EXISTS (SELECT 1 FROM exercises WHERE session_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM reached_weeks WHERE performer_id=u.id AND week_start=?2)
        AND NOT EXISTS (SELECT 1 FROM completions WHERE performer_id=u.id AND session_id=s.id AND week_start=?2)
      GROUP BY p.performer_id
    ), recipients AS (
      SELECT pid, pid AS recipient, 'performer' AS role FROM pending
      UNION
      SELECT p.pid, gi.user_id, 'instructor' FROM pending p
      JOIN group_members gp ON gp.user_id=p.pid AND gp.kind='performer'
      JOIN group_members gi ON gi.group_id=gp.group_id AND gi.kind='instructor'
    ), due AS (
      SELECT recipient, p.pid, p.name, a.role='performer' AS own, p.empty AND a.empty_week AND settings.empty_week AS weekly
      FROM recipients r JOIN pending p ON p.pid=r.pid
      JOIN training_alerts a ON a.user_id=r.recipient AND a.role=r.role
      JOIN training_alert_settings settings ON settings.id=1
      WHERE (p.missed AND a.missed_day AND settings.missed_day)
         OR (p.empty AND a.empty_week AND settings.empty_week)
    )
    INSERT INTO notifications(user_id, kind, title, body, link, created_at, training_event)
    SELECT recipient, CASE WHEN weekly THEN 'empty_week' ELSE 'missed_day' END,
      CASE WHEN weekly THEN 'Ingen trening registrert i forrige uke'
           ELSE 'Foreslått treningsdag er passert' END,
      CASE WHEN weekly THEN (CASE WHEN own THEN 'Du' ELSE name END) || ' har ikke registrert trening i uke ' || ?5 || '.'
           ELSE (CASE WHEN own THEN 'Du' ELSE name END) || ' har ikke fullført gårsdagens økt.' END,
      CASE WHEN own THEN '#/p' ELSE '#/i/p/' || pid END, ?6, pid || '/' || ?7
    FROM due WHERE true ON CONFLICT DO NOTHING RETURNING user_id
  `).bind(day, week, osloMidnight(week), osloMidnight(addDays(week, 7)), weekNumber(week),
    now.toISOString().replace("T", " ").slice(0, 19), yesterday).all<{ user_id: number }>();
  const ids = [...new Set(inserted.results.map(row => row.user_id))];
  // Stay within D1’s bound parameter limit for larger groups.
  for (let i = 0; i < ids.length; i += 100) await pushInbox(env, null, ids.slice(i, i + 100));
  return inserted.results.length;
}

export async function sendReminders(env: Env, now: Date) {
  const w = weekStart(now);
  const { weekday } = osloToday(now);
  const sunday = weekday === 6;
  // Skip the Sunday fallback for anyone just reminded on Saturday.
  const cooldown = sunday ? 36 : 20;
  const since = new Date(now.getTime() - cooldown * 3600_000).toISOString().replace("T", " ").slice(0, 19);
  const performers = await env.DB.prepare(
    `SELECT DISTINCT p.performer_id AS id
     FROM programs p JOIN sessions s ON s.program_id = p.id
     WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=p.performer_id AND planning=1) AND ${active(w)} AND (s.suggested_weekday = ? OR ? = 6)
       AND NOT EXISTS (SELECT 1 FROM reached_weeks r WHERE r.performer_id=p.performer_id AND r.week_start=?)
       AND EXISTS (SELECT 1 FROM exercises e WHERE e.session_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM completions c WHERE c.session_id = s.id
                       AND c.performer_id = p.performer_id AND c.week_start = ?)
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = p.performer_id
                       AND n.kind = 'reminder' AND n.created_at > ?)`,
  ).bind(weekday, weekday, w, w, since).all<{ id: number }>();
  const due = performers.results.map((p) => p.id);
  await notify(env, null, due, {
    kind: "reminder",
    title: sunday ? "Siste dag for ukens økt" : "Ukens økt venter på deg",
    body: sunday ? "Du rekker det i dag. Du klarer det!" : "I dag er foreslått treningsdag. Du har til søndag.",
    link: "#/p",
    at: now,
  });
  return due.length + await sendTrainingAlerts(env, now);
}
