import { describe, expect, inject, it } from "vitest";
import { SoftPasskey } from "./authenticator";

const BASE = "http://127.0.0.1:8799";

// Two weeks in Oslo: Tuesday 24 Nov and Tuesday 1 Dec 2026.
const WEEK1 = "2026-11-24T10:00:00Z";
const WEEK2 = "2026-12-01T10:00:00Z";
const WEEK4 = "2026-12-15T10:00:00Z";

interface Opts { now?: string; raw?: Blob; noHeader?: boolean; cookie?: string }

let ipCounter = 1;

/** One person with their own phone: a passkey, a session cookie and an IP address. */
class Person {
  passkey = new SoftPasskey(BASE);
  cookie = "";
  ip = `10.0.0.${ipCounter++}`;
  id = 0;

  async req(method: string, path: string, body?: unknown, opts: Opts = {}) {
    const headers: Record<string, string> = { "X-Test-IP": this.ip };
    const cookie = opts.cookie ?? this.cookie;
    if (cookie) headers.Cookie = cookie;
    if (!opts.noHeader) headers["X-Styrk"] = "1";
    if (opts.now) headers["X-Test-Now"] = opts.now;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.raw) headers["Content-Type"] = opts.raw.type;
    const res = await fetch(BASE + "/api" + path, {
      method,
      headers,
      body: opts.raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const set = res.headers.get("Set-Cookie");
    if (set) this.cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
    const type = res.headers.get("Content-Type") || "";
    const data = type.includes("json") ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data: data as any, setCookie: set };
  }
  get = (p: string, now?: string) => this.req("GET", p, undefined, { now });
  post = (p: string, b: unknown = {}, now?: string) => this.req("POST", p, b, { now });
  put = (p: string, b: unknown) => this.req("PUT", p, b);
  del = (p: string) => this.req("DELETE", p);

  /** Opens an invitation link and creates a passkey, like tapping "Bli med". */
  async join(code: string, name: string, now?: string) {
    const o = await this.post("/auth/register/options", { code }, now);
    if (o.status !== 200) return o;
    const response = await this.passkey.create(o.data.options);
    const v = await this.post("/auth/register/verify", { challengeId: o.data.challengeId, response, name }, now);
    if (v.status === 200) this.id = (await this.get("/me")).data.user.id;
    return v;
  }

  async login(tamper: { origin?: string } = {}) {
    const o = await this.post("/auth/login/options");
    const response = await this.passkey.get(o.data.options, tamper);
    return this.post("/auth/login/verify", { challengeId: o.data.challengeId, response });
  }
}

const admin = new Person();
const mamma = new Person();
const pappa = new Person();
const kari = new Person();
const other = new Person();
const stranger = new Person();

const ids: Record<string, number> = {};
const codeOf = (url: string) => url.split("/invite/")[1];

describe("access control at the door", () => {
  it("refuses requests without a login", async () => {
    expect((await stranger.get("/me")).status).toBe(401);
    expect((await stranger.get("/performer/home")).status).toBe(401);
    expect((await stranger.get("/instructor/overview")).status).toBe(401);
    expect((await stranger.get("/admin/users")).status).toBe(401);
  });

  it("refuses a made-up session cookie", async () => {
    expect((await stranger.req("GET", "/me", undefined, { cookie: "styrk_session=" + "A".repeat(43) })).status).toBe(401);
  });

  it("refuses writes without the app header (CSRF guard)", async () => {
    expect((await stranger.req("POST", "/auth/login/options", {}, { noHeader: true })).status).toBe(403);
  });

  it("accepts a report of a failed passkey prompt, without a login", async () => {
    const r = await stranger.post("/auth/client-error", { place: "join-performer", name: "NotAllowedError", message: "x".repeat(1000), ms: 812 });
    expect(r.status).toBe(200);
  });
});

describe("the first admin and invitations", () => {
  it("lets the first admin join with the link from the setup script", async () => {
    const r = await admin.join(inject("adminCode"), "Vebjørn");
    expect(r.status).toBe(200);
    expect(r.setCookie).toMatch(/styrk_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=15552000/);
    const me = (await admin.get("/me")).data;
    expect(me.user.name).toBe("Vebjørn");
    expect(me.user.roles.sort()).toEqual(["admin", "instructor"]);
    ids.admin = me.user.id;
  });

  it("limits who can invite to which role", async () => {
    expect((await admin.post("/invites", { role: "instructor", name: "Other" })).status).toBe(200);
    expect((await admin.post("/invites", { role: "superuser", name: "X" })).status).toBe(403);
  });

  it("invites and onboards performers and a co-instructor", async () => {
    for (const [role, name, who] of [
      ["performer", "Mamma", mamma],
      ["performer", "Pappa", pappa],
      ["coinstructor", "Kari", kari],
    ] as const) {
      const inv = await admin.post("/invites", { role, name });
      expect(inv.status).toBe(200);
      expect(inv.data.url).toMatch(/\/invite\/[A-Z0-9-]{20,}$/);
      const check = await who.get(`/invites/check/${codeOf(inv.data.url)}`);
      expect(check.data).toMatchObject({ name, inviter: "Vebjørn" });
      expect((await who.join(codeOf(inv.data.url), name)).status).toBe(200);
      ids[name] = who.id;
    }
    expect((await mamma.get("/me")).data.user.roles).toEqual(["performer"]);
    expect((await kari.get("/me")).data.user.roles).toEqual(["instructor"]);
  });

  it("refuses a used, revoked or expired code", async () => {
    const inv = await admin.post("/invites", { role: "performer", name: "Once" });
    const code = codeOf(inv.data.url);
    expect((await new Person().join(code, "Once")).status).toBe(200);
    expect((await new Person().join(code, "Twice")).status).toBe(410);

    const inv2 = await admin.post("/invites", { role: "performer", name: "Revoked" });
    expect((await admin.del(`/invites/${inv2.data.id}`)).status).toBe(200);
    expect((await new Person().join(codeOf(inv2.data.url), "R")).status).toBe(410);

    const inv3 = await admin.post("/invites", { role: "performer", name: "Late" });
    expect((await new Person().join(codeOf(inv3.data.url), "Late", "2030-01-01T00:00:00Z")).status).toBe(410);
  });

  it("does not let two phones use one link at the same time", async () => {
    const inv = await admin.post("/invites", { role: "performer", name: "Race" });
    const code = codeOf(inv.data.url);
    const [a, b] = [new Person(), new Person()];
    const oa = await a.post("/auth/register/options", { code });
    const ob = await b.post("/auth/register/options", { code });
    const ra = await a.post("/auth/register/verify", { challengeId: oa.data.challengeId, response: await a.passkey.create(oa.data.options) });
    const rb = await b.post("/auth/register/verify", { challengeId: ob.data.challengeId, response: await b.passkey.create(ob.data.options) });
    expect([ra.status, rb.status]).toEqual([200, 410]);
  });

  it("rate limits guessing", async () => {
    const guesser = new Person();
    for (let i = 0; i < 10; i++) expect((await guesser.get(`/invites/check/AAAA-BBBB-${i}`)).status).toBe(410);
    expect((await guesser.get("/invites/check/AAAA-BBBB-X")).status).toBe(429);
  });

  it("shows the inviter their invitations with status", async () => {
    const list = (await admin.get("/invites")).data;
    const statuses = new Set(list.map((i: any) => i.status));
    expect(statuses.has("accepted")).toBe(true);
    expect(statuses.has("revoked")).toBe(true);
  });

  it("keeps a separate instructor's group apart", async () => {
    const inv = await admin.post("/invites", { role: "instructor", name: "Other" });
    expect((await other.join(codeOf(inv.data.url), "Other")).status).toBe(200);
    expect((await other.get("/instructor/overview")).data.performers).toEqual([]);
    expect((await other.get(`/instructor/performers/${ids.Mamma}`)).status).toBe(403);
    expect((await other.put(`/programs/${ids.Mamma}`, {})).status).toBe(403);
    expect((await other.post("/messages", { to: [ids.Mamma], text: "hei" })).status).toBe(403);
  });
});

describe("passkey login", () => {
  it("logs out and back in with the passkey", async () => {
    const before = mamma.cookie;
    expect((await mamma.post("/auth/logout")).status).toBe(200);
    expect(mamma.cookie).toBe("");
    expect((await mamma.req("GET", "/me", undefined, { cookie: before })).status).toBe(401);
    expect((await mamma.login()).status).toBe(200);
    expect((await mamma.get("/me")).data.user.id).toBe(ids.Mamma);
  });

  it("refuses a passkey answer made for another site", async () => {
    const p = new Person();
    Object.assign(p, { passkey: mamma.passkey });
    expect((await p.login({ origin: "https://evil.example" })).status).toBe(400);
    expect(p.cookie).toBe("");
  });

  it("refuses a replayed challenge and an unknown passkey", async () => {
    const o = await pappa.post("/auth/login/options");
    const response = await pappa.passkey.get(o.data.options);
    expect((await pappa.post("/auth/login/verify", { challengeId: o.data.challengeId, response })).status).toBe(200);
    expect((await pappa.post("/auth/login/verify", { challengeId: o.data.challengeId, response })).status).toBe(400);

    const nobody = new Person();
    await nobody.passkey.create({ rp: { id: "127.0.0.1" }, user: { id: "x" }, challenge: "x" });
    const o2 = await nobody.post("/auth/login/options");
    expect((await nobody.post("/auth/login/verify", { challengeId: o2.data.challengeId, response: await nobody.passkey.get(o2.data.options) })).status).toBe(400);
  });

  it("gives a new phone through a login link, only from the right people", async () => {
    expect((await other.post(`/users/${ids.Mamma}/login-link`)).status).toBe(403);
    expect((await mamma.post(`/users/${ids.Pappa}/login-link`)).status).toBe(403);
    const link = await kari.post(`/users/${ids.Mamma}/login-link`);
    expect(link.status).toBe(200);
    const check = await new Person().get(`/invites/check/${codeOf(link.data.url)}`);
    expect(check.data).toMatchObject({ role: "login", name: "Mamma" });

    const newPhone = new Person();
    expect((await newPhone.join(codeOf(link.data.url), "ignored")).status).toBe(200);
    expect(newPhone.id).toBe(ids.Mamma);
    expect((await newPhone.join(codeOf(link.data.url), "again")).status).toBe(410);
    expect((await newPhone.get("/me")).data.user.name).toBe("Mamma");
    // The old phone still works too.
    expect((await mamma.login()).status).toBe(200);
  });
});

describe("the weekly session", () => {
  const exercises = [
    { name: "Knebøy", dose: "3 × 10", weight: "10 kg", howTo: "Rolig ned, kraft opp." },
    { name: "Roing med strikk", dose: "3 × 12", weight: "", howTo: "" },
  ];

  it("shows a waiting screen before the session is set up", async () => {
    expect((await mamma.get("/performer/home")).data.session).toBe(null);
    expect((await mamma.get("/performer/progress")).data.ready).toBe(false);
  });

  it("validates and saves the session", async () => {
    expect((await admin.put(`/programs/${ids.Mamma}`, { sessionName: "", suggestedWeekday: 1, weeksPerLevel: 2, exercises })).status).toBe(400);
    expect((await admin.put(`/programs/${ids.Mamma}`, { sessionName: "Styrkeøkta", suggestedWeekday: 9, weeksPerLevel: 2, exercises })).status).toBe(400);
    expect((await admin.put(`/programs/${ids.Mamma}`, { sessionName: "Styrkeøkta", suggestedWeekday: 1, weeksPerLevel: 2, exercises })).status).toBe(200);
    expect((await kari.put(`/programs/${ids.Pappa}`, { sessionName: "Ukens økt", suggestedWeekday: 3, weeksPerLevel: 8, exercises: [exercises[0]] })).status).toBe(200);
    expect((await mamma.get("/notifications")).data.some((n: any) => n.kind === "session" && n.title === "Ukens økt er klar!")).toBe(true);
    const p = (await kari.get(`/programs/${ids.Mamma}`)).data;
    expect(p.session.exercises.map((e: any) => e.name)).toEqual(["Knebøy", "Roing med strikk"]);
    expect(p.weeksPerLevel).toBe(2);
  });

  it("keeps performers out of instructor endpoints and each other's things", async () => {
    expect((await mamma.get("/instructor/overview")).status).toBe(403);
    expect((await mamma.put(`/programs/${ids.Pappa}`, {})).status).toBe(403);
    const pappaHome = (await pappa.get("/performer/home")).data;
    const pappaEx = pappaHome.session.exercises[0].id;
    expect((await mamma.post("/checkoffs", { exerciseId: pappaEx, done: true })).status).toBe(404);
    expect((await mamma.post("/completions", { sessionId: pappaHome.session.id })).status).toBe(404);
  });

  it("commits exactly one of two simultaneous instructor edits", async () => {
    const path = `/programs/${ids.Pappa}`;
    const { revision, session, weeksPerLevel } = (await admin.get(path)).data;
    const edit = (name: string) => ({
      revision, sessionName: name, weeksPerLevel, suggestedWeekday: session.suggestedWeekday,
      exercises: [{ ...session.exercises[0], name }],
    });
    const results = await Promise.all([admin.put(path, edit("A")), kari.put(path, edit("B"))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const saved = (await admin.get(path)).data;
    expect(saved.revision).toBe(revision + 1);
    expect(saved.session.exercises[0].name).toBe(saved.session.name);
    expect((await admin.put(path, edit("C"))).status).toBe(409);
    expect((await admin.put(path, { ...edit(session.name), revision: saved.revision, exercises: session.exercises })).status).toBe(200);
  });

  it("rejects queued changes for a different account or training week", async () => {
    const { session } = (await mamma.get("/performer/home", WEEK1)).data;
    const check = { exerciseId: session.exercises[0].id, done: true };
    expect((await mamma.post("/checkoffs", { ...check, userId: ids.Pappa }, WEEK1)).status).toBe(403);
    expect((await mamma.post("/checkoffs", { ...check, week: "2026-11-16" }, WEEK1)).status).toBe(409);
    expect((await mamma.post("/completions", { sessionId: session.id, week: "2026-11-16" }, WEEK1)).status).toBe(409);
  });

  it("lets the performer tick exercises and finish the week", async () => {
    expect((await mamma.get("/performer/progress", WEEK1)).data.ready).toBe(true);
    const home = (await mamma.get("/performer/home", WEEK1)).data;
    expect(home.session.name).toBe("Styrkeøkta");
    expect(home.stats.doneThisWeek).toBe(false);
    expect((await mamma.req("POST", "/checkoffs", { exerciseId: home.session.exercises[0].id, done: true }, { now: WEEK1 })).status).toBe(200);
    const after = (await mamma.get("/performer/home", WEEK1)).data;
    expect(after.session.exercises[0].done).toBe(true);
    expect(after.session.exercises[1].done).toBe(false);

    const done = await mamma.post("/completions", { sessionId: home.session.id }, WEEK1);
    expect(done.status).toBe(200);
    expect(done.data.leveledUp).toBe(null);
    expect(done.data.stats.streak).toBe(1);
    const completed = (await mamma.get("/performer/home", WEEK1)).data.session;
    expect(completed.completedAt).toBeTruthy();
    expect(completed.exercises.map((e:any) => e.done)).toEqual(after.session.exercises.map((e:any) => e.done));
    // Twice in the same week counts once.
    expect((await mamma.post("/completions", { sessionId: home.session.id }, WEEK1)).data.stats.streak).toBe(1);
  });

  it("notifies every instructor in the group, co-instructor included", async () => {
    for (const who of [admin, kari]) {
      const n = (await who.get("/notifications")).data;
      expect(n.some((x: any) => x.kind === "completion" && x.title.includes("Mamma"))).toBe(true);
    }
    expect((await other.get("/notifications")).data.some((x: any) => x.title.includes("Mamma"))).toBe(false);
  });

  it("levels up after the set number of weeks in a row, once", async () => {
    const home = (await mamma.get("/performer/home", WEEK2)).data;
    expect(home.stats.doneThisWeek).toBe(false);
    expect(home.stats.streak).toBe(1);
    const r = await mamma.post("/completions", { sessionId: home.session.id }, WEEK2);
    expect(r.data.leveledUp).toEqual({ level: 2, streak: 2 });
    expect(r.data.stats.level).toBe(2);
    expect((await mamma.post("/completions", { sessionId: home.session.id }, WEEK2)).data.leveledUp).toBe(null);
  });

  it("scopes the lightweight roster and matches individual progress in the dashboard", async () => {
    expect((await other.get("/instructor/people")).data.performers).toEqual([]);
    expect((await mamma.get("/instructor/people")).status).toBe(403);
    const people = (await admin.get("/instructor/people")).data.performers;
    expect(people).toContainEqual({ id: ids.Mamma, name: "Mamma", ready: 1 });
    for (const date of [WEEK1, WEEK2, WEEK4]) {
      const { performers } = (await kari.get("/instructor/overview", date)).data;
      const { streak, level, doneThisWeek } = (await mamma.get("/performer/progress", date)).data.stats;
      const person = performers.find((p: any) => p.id === ids.Mamma);
      expect(person).toMatchObject({ streak, level, doneThisWeek, needsSetup: false });
      expect(!!person.completion).toBe(doneThisWeek);
    }
  });

  it("breaks the streak after a missed week but keeps the level", async () => {
    const stats = (await mamma.get("/performer/progress", WEEK4)).data.stats;
    expect(stats.streak).toBe(0);
    expect(stats.level).toBe(2);
    expect(stats.totalSessions).toBe(2);
    expect(stats.firstWeek).toBe("2026-11-23");
    expect(stats.weeks.filter((w: any) => w.done).length).toBe(2);
  });
});

describe("reactions, messages and photos", () => {
  let completionId = 0;
  let photoId = 0;

  it("lets an instructor react to this week's session", async () => {
    const detail = (await kari.get(`/instructor/performers/${ids.Mamma}`)).data;
    completionId = detail.completions[0].id;
    expect(detail.instructors.map((i: any) => i.name).sort()).toEqual(["Kari", "Vebjørn"]);
    expect((await kari.post("/reactions", { completionId, kind: "Sterkt!", comment: "Så bra!" })).status).toBe(200);
    expect((await other.post("/reactions", { completionId, kind: "Hei" })).status).toBe(403);
    const n = (await mamma.get("/notifications")).data;
    expect(n.some((x: any) => x.kind === "reaction" && x.body.includes("Så bra!"))).toBe(true);
  });

  it("sends one message to several performers", async () => {
    const r = await admin.post("/messages", { to: [ids.Mamma, ids.Pappa], text: "Husk hvorfor dere gjør dette!" });
    expect(r.data.sent).toBe(2);
    for (const who of [mamma, pappa]) {
      expect((await who.get("/performer/home")).data.latestMessage).toMatchObject({ text: "Husk hvorfor dere gjør dette!", read: false });
    }
    expect((await admin.post("/messages", { to: [], text: "x" })).status).toBe(400);
    expect((await admin.post("/messages", { to: [ids.Mamma], text: "" })).status).toBe(400);
  });

  it("stores photos privately and shows them only to the right people", async () => {
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])], { type: "image/jpeg" });
    const up = await pappa.req("POST", "/photos", undefined, { raw: jpeg });
    expect(up.status).toBe(200);
    photoId = up.data.id;

    // Not attached yet: only the owner can see it.
    expect((await pappa.get(`/photos/${photoId}`)).status).toBe(200);
    expect((await admin.get(`/photos/${photoId}`)).status).toBe(404);

    // Someone else's photo cannot be attached.
    const pappaSession = (await pappa.get("/performer/home")).data.session.id;
    expect((await mamma.post("/completions", { sessionId: (await mamma.get("/performer/home")).data.session.id, photoId })).status).toBe(400);

    expect((await pappa.post("/completions", { sessionId: pappaSession, photoId }, WEEK2)).status).toBe(200);
    expect((await admin.get(`/photos/${photoId}`)).status).toBe(200);
    expect((await kari.get(`/photos/${photoId}`)).status).toBe(200);
    expect((await mamma.get(`/photos/${photoId}`)).status).toBe(404);
    expect((await other.get(`/photos/${photoId}`)).status).toBe(404);
  });

  it("refuses non-images and oversized uploads", async () => {
    const html = new Blob(["<script>alert(1)</script>"], { type: "text/html" });
    expect((await pappa.req("POST", "/photos", undefined, { raw: html })).status).toBe(415);
    const big = new Blob([new Uint8Array(1_600_000)], { type: "image/jpeg" });
    expect((await pappa.req("POST", "/photos", undefined, { raw: big })).status).toBe(413);
  });
});

describe("reminders, inbox and push", () => {
  async function reminders(date: string) {
    const response = await fetch(BASE + "/dev/reminders", {
      method: "POST", headers: { "X-Test-Now": date + "T07:00:00Z" },
    });
    return (await response.json()).sent;
  }

  it("uses each suggested day, skips completed workouts and retries safely", async () => {
    expect(await reminders("2026-11-24")).toBe(0); // Mamma already completed week one.
    expect(await reminders("2026-12-14")).toBe(0);
    expect(await reminders("2026-12-15")).toBe(1);
    expect(await reminders("2026-12-15")).toBe(0);
    expect(await reminders("2026-12-17")).toBe(1);
    expect(await reminders("2026-12-20")).toBe(2);
    expect(await reminders("2026-12-20")).toBe(0);
  });

  it("skips the Sunday fallback after a Saturday reminder", async () => {
    const path = `/programs/${ids.Pappa}`;
    const { session, weeksPerLevel, revision } = (await kari.get(path)).data;
    const setDay = (suggestedWeekday: number, version: number) => kari.put(path, {
      revision: version,
      sessionName: session.name, exercises: session.exercises, weeksPerLevel, suggestedWeekday,
    });
    expect((await setDay(5, revision)).status).toBe(200);
    try {
      expect(await reminders("2026-12-26")).toBe(1);
      expect(await reminders("2026-12-27")).toBe(1); // Only Mamma.
      const notifications = (await pappa.get("/notifications")).data;
      const latest = notifications.find((n: { kind: string }) => n.kind === "reminder");
      expect(latest.createdAt).toBe("2026-12-26 07:00:00");
    } finally {
      await setDay(session.suggestedWeekday, revision + 1);
    }
  });

  it("sends only opted-in follow-ups to the participant and their own instructors", async () => {
    const personal = "/performer/training-alerts";
    const trainer = "/instructor/training-alerts";
    const off = { missedDay: false, emptyWeek: false };
    expect((await mamma.get(personal)).data).toEqual(off);
    expect((await mamma.put(trainer, off)).status).toBe(403);
    expect((await mamma.put(personal, { missedDay: 1 })).status).toBe(400);
    const day = { ...off, missedDay: true };
    const week = { ...off, emptyWeek: true };
    await mamma.put(personal, day);
    await kari.put(trainer, week);
    await other.put(trainer, day);
    expect((await mamma.get(personal)).data).toEqual(day);
    expect(await reminders("2026-11-25")).toBe(0);
    expect(await reminders("2026-12-16")).toBe(1);
    expect(await reminders("2026-12-16")).toBe(0);
    expect((await mamma.get("/notifications")).data).toContainEqual(expect.objectContaining({
      kind: "missed_day", link: "#/p"
    }));
    expect(await reminders("2026-12-21")).toBe(2);
    expect(await reminders("2026-12-21")).toBe(0);
    expect((await kari.get("/notifications")).data).toContainEqual(expect.objectContaining({
      kind: "empty_week", link: `#/i/p/${mamma.id}`
    }));
    await mamma.put(personal, off);
    await kari.put(trainer, off);
    await other.put(trainer, off);
    expect(await reminders("2026-12-23")).toBe(0);
  });

  it("counts partial progress and late Sunday extra workouts as weekly input", async () => {
    const personal = "/performer/training-alerts";
    const trainer = "/instructor/training-alerts";
    const off = { missedDay: false, emptyWeek: false };
    const both = { missedDay: true, emptyWeek: true };
    await mamma.put(personal, both);
    await kari.put(trainer, both);
    const now = "2026-12-08T12:00:00Z";
    const exerciseId = (await mamma.get("/performer/home", now)).data.session.exercises[0].id;
    expect((await mamma.post("/checkoffs", { exerciseId, done: true }, now)).status).toBe(200);
    // Partial progress still leaves the planned session unfinished.
    expect(await reminders("2026-12-09")).toBe(2);
    expect((await kari.get("/notifications")).data).toContainEqual(expect.objectContaining({
      kind: "missed_day", link: `#/i/p/${mamma.id}`
    }));
    expect((await pappa.post("/performer/extra", { activity: "Tur" }, "2026-12-13T22:59:00Z")).status).toBe(200);
    expect(await reminders("2026-12-14")).toBe(0);
    await kari.put(trainer, off);
    expect(await reminders("2026-12-28")).toBe(1);
    expect((await mamma.get("/notifications")).data).toContainEqual(expect.objectContaining({
      kind: "empty_week", link: "#/p"
    }));
    await mamma.put(personal, off);
  });

  it("lets only admins pause each alert across the app without resetting opt-ins", async () => {
    const global = "/admin/training-alerts";
    const personal = "/performer/training-alerts";
    const trainer = "/instructor/training-alerts";
    const both = { missedDay: true, emptyWeek: true };
    const off = { missedDay: false, emptyWeek: false };
    expect((await admin.get(global)).data).toEqual(both);
    expect((await mamma.get(global)).status).toBe(403);
    expect((await kari.put(global, off)).status).toBe(403);
    await mamma.put(personal, both);
    await kari.put(trainer, both);
    try {
      await admin.put(global, { ...both, missedDay: false });
      expect(await reminders("2027-01-06")).toBe(0);
      await admin.put(global, { ...both, emptyWeek: false });
      expect(await reminders("2027-01-11")).toBe(0);
      expect(await reminders("2027-01-06")).toBe(2);
      expect((await mamma.get(personal)).data).toEqual(both);
      await admin.put(global, both);
      expect(await reminders("2027-01-11")).toBe(3);
    } finally {
      await admin.put(global, both);
      await mamma.put(personal, off);
      await kari.put(trainer, off);
    }
  });

  it("marks the inbox read", async () => {
    expect((await mamma.get("/notifications/latest")).data.unread).toBeGreaterThan(0);
    await mamma.post("/notifications/read");
    expect((await mamma.get("/notifications/latest")).data.unread).toBe(0);
    expect((await mamma.get("/performer/home")).data.latestMessage.read).toBe(true);
    expect((await pappa.get("/performer/home")).data.latestMessage.read).toBe(false);
  });

  it("only accepts real push services", async () => {
    expect((await mamma.post("/push/subscribe", { endpoint: "https://evil.example.com/x" })).status).toBe(400);
    expect((await mamma.post("/push/subscribe", { endpoint: "http://fcm.googleapis.com/fcm/send/abc" })).status).toBe(400);
    expect((await mamma.post("/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/abc" })).status).toBe(200);
  });
});

describe("optional workouts", () => {
  it("keeps extra logs private unless shared with a specific trainer", async () => {
    const path = "/performer/extra";
    expect((await mamma.post(path, { activity: "Tur", trainer: other.id })).status).toBe(403);
    expect((await mamma.post(path, { activity: "Tur" })).status).toBe(200);
    expect((await mamma.post(path, { activity: "Yoga", note: "20 min", trainer: kari.id })).status).toBe(200);
    const detail = "/instructor/performers/" + ids.Mamma;
    expect((await admin.get(detail)).data.extras).toEqual([]);
    expect((await kari.get(detail)).data.extras).toMatchObject([{ activity: "Yoga", note: "20 min" }]);
    expect((await kari.get("/notifications")).data.some((n: any) => n.body === "Yoga")).toBe(true);
    expect((await admin.get("/notifications")).data.some((n: any) => n.body === "Yoga")).toBe(false);
    const progress = (await mamma.get("/performer/progress", WEEK4)).data;
    expect(progress.extras).toHaveLength(2);
    expect(progress.extraCount).toBe(2);
    expect(progress.stats.doneThisWeek).toBe(false);
  });

  it("requires each planned session and preserves earlier weeks after schedule changes", async () => {
    const path = "/programs/" + ids.Mamma;
    const {revision, session} = (await admin.get(path)).data;
    const add = {revision, sessionId: "new", sessionName: "Ekstra styrke", suggestedWeekday: 4,
      weeksPerLevel: 2, exercises: [{name:"Utfall"}]};
    expect((await admin.req("PUT", path, add, {now: WEEK4})).status).toBe(200);
    expect((await admin.req("PUT", path, add, {now: WEEK4})).status).toBe(409);
    const home = () => mamma.get("/performer/home", WEEK4).then(r => r.data);
    const second = (await home()).others[0];
    expect(second.name).toBe(add.sessionName);
    expect((await mamma.post("/checkoffs", {exerciseId:second.exercises[0].id, done:true}, WEEK4)).status).toBe(200);
    const detail = (await admin.get("/instructor/performers/" + ids.Mamma, WEEK4)).data;
    expect(detail.sessions.find((s:any) => s.id === second.id)).toMatchObject({checked:1, total:1});
    expect(detail.sessions.find((s:any) => s.id === session.id).checked).toBe(0);
    expect((await mamma.post("/completions", {sessionId: second.id}, WEEK4)).data.stats.doneThisWeek).toBe(false);
    expect((await home()).session.id).toBe(session.id);
    const status = async () => (await admin.get("/instructor/overview", WEEK4)).data.performers.find((x: any) => x.id === ids.Mamma);
    expect(await status()).toMatchObject({planned: 2, finished: 1, doneThisWeek: false});
    expect((await mamma.post("/completions", {sessionId: session.id}, WEEK4)).data.stats.doneThisWeek).toBe(true);
    expect(await status()).toMatchObject({doneThisWeek:true, unanswered:2});
    const latest = (await status()).completion.id;
    expect((await admin.post("/reactions", {completionId:latest, kind:"Sterkt!"}, WEEK4)).status).toBe(200);
    expect(await status()).toMatchObject({unanswered:1, completion:{reactions:1}});
    expect((await home()).stats.weeks.filter((w: any) => w.done)).toHaveLength(3);
    const remove = path + "/sessions/" + second.id + "?revision=" + (revision+1);
    expect((await admin.req("DELETE", remove, undefined, {now: WEEK4})).status).toBe(200);
    expect((await home()).others).toEqual([]);
    expect((await mamma.post("/completions", {sessionId: second.id}, WEEK4)).status).toBe(404);
    expect((await home()).stats.weeks.filter((w: any) => w.done)).toHaveLength(3);
  });
});

it("switches plans on Oslo Monday without changing history or accepting future checkoffs", async () => {
  const path = "/programs/" + ids.Mamma;
  const detail = "/instructor/performers/" + ids.Mamma;
  const sunday = "2026-12-20T22:59:00Z";
  const monday = "2026-12-20T23:00:00Z";
  const {revision, session, weeksPerLevel} = (await admin.get(path, sunday)).data;
  const plan = path + "?week=2026-12-21";
  const edit = {revision, sessionId:session.id, sessionName:"Ny styrke", suggestedWeekday:4,
    weeksPerLevel, exercises:session.exercises.map((e: any) => ({...e, weight:"15 kg"}))};
  expect((await other.req("PUT", plan, edit, {now:sunday})).status).toBe(403);
  expect((await admin.req("PUT", plan, edit, {now:sunday})).status).toBe(200);
  expect((await kari.req("PUT", plan, edit, {now:sunday})).status).toBe(409);
  const next = (await admin.get(plan, sunday)).data.session;
  expect(next.id).not.toBe(session.id);
  const before = (await admin.get(detail, sunday)).data;
  expect(before.history.map((r:any) => r.finished)).toEqual([1,1,0]);
  expect(before.upcoming).toMatchObject([{name:"Ny styrke", changed:1}]);
  expect((await mamma.get("/performer/home", sunday)).data.session.id).toBe(session.id);
  expect((await mamma.post("/checkoffs", {exerciseId:next.exercises[0].id, done:true}, sunday)).status).toBe(404);
  expect((await mamma.post("/completions", {sessionId:next.id}, sunday)).status).toBe(404);
  expect((await admin.req("PUT", plan, edit, {now:monday})).status).toBe(400);
  const after = (await mamma.get("/performer/home", monday)).data;
  expect(after.session.id).toBe(next.id);
  expect(after.session.exercises[0]).toMatchObject({weight:"15 kg",done:false});
  expect(after.others).toEqual([]);
  expect((await admin.get(detail,monday)).data.history.at(-1)).toMatchObject({planned:1,finished:1});
  expect((await mamma.post("/completions", {sessionId:session.id}, monday)).status).toBe(404);
});

it("counts a choice of sessions, keeps prior goals and awards levels across a break only in cumulative mode", async () => {
  const pid = ids.Mamma;
  const path = "/programs/" + pid;
  const sunday = "2026-12-27T09:00:00Z";
  const week = "2026-12-28";
  const now = week + "T12:00:00Z";
  const program = (await admin.get(path, sunday)).data;
  const put = (url:string, data:unknown) => admin.req("PUT", url, data, {now:sunday});
  const goal = {revision:program.revision+1, target:1, weeks:3, cumulative:true};
  const url = path + "/goal?week=" + week;
  expect((await put(path+"?week="+week, {sessionId:"new",revision:program.revision, sessionName:"Valgfri dag",
    weeksPerLevel:2, suggestedWeekday:3, exercises:[{name:"Knebøy"}]})).status).toBe(200);
  expect((await put(url, {...goal,target:3})).status).toBe(400);
  expect((await put(url, {...goal,weeks:0})).status).toBe(400);
  expect((await other.req("PUT",url,goal,{now:sunday})).status).toBe(403);
  expect((await put(url,goal)).status).toBe(200);
  expect((await put(url,goal)).status).toBe(409);
  const preview = (await mamma.get("/performer/home",sunday)).data;
  expect(preview.next.map((s:any)=>s.name)).toContain("Valgfri dag");
  expect(preview.nextTarget).toBe(1);
  expect(preview.stats).toMatchObject({sessionCount:1,weeksPerLevel:2,cumulative:false});
  const home = (await mamma.get("/performer/home",now)).data;
  expect(home.stats).toMatchObject({sessionCount:2,target:1,weeksPerLevel:3,cumulative:true});
  const finish = (sessionId:number, date:string) => mamma.post("/completions",{sessionId},date);
  const first = (await finish(home.others[0].id,now)).data;
  expect(first.stats).toMatchObject({doneThisWeek:true,streak:1});
  const summary = (await admin.get("/instructor/overview",now)).data.performers.find((p:any)=>p.id===pid);
  expect(summary).toMatchObject({doneThisWeek:true,planned:2,finished:1});
  const second = (await finish(home.session.id,now)).data;
  expect(second.stats.progress).toBe(first.stats.progress);
  expect(second.leveledUp).toBeNull();
  const later = (await finish(home.session.id,"2027-01-11T12:00:00Z")).data;
  expect(later.stats.streak).toBe(1);
  expect(later.leveledUp.level).toBe(3);
  expect(later.stats.progress).toBe(0);
  expect((await finish(home.others[0].id,"2027-01-11T13:00:00Z")).data.leveledUp).toBeNull();
});

it("prepares sessions without a link and claims the same plan at registration", async () => {
  const before = (await admin.get("/invites")).data;
  const {id} = (await admin.post("/instructor/plans", {name:"Mia"})).data;
  expect(id).toBeTruthy();
  const link = "/users/" + id + "/login-link";
  expect((await other.post(link+"?plan")).status).toBe(403);
  expect((await admin.post(link)).status).toBe(409);
  for (const revision of [0,1]) {
    expect((await admin.put("/programs/"+id, {revision, sessionId:revision ? "new" : undefined,
      sessionName:"Styrke "+revision, suggestedWeekday:revision, weeksPerLevel:4,
      exercises:[{name:"Roing",weight:"8 kg"}]})).status).toBe(200);
  }
  expect((await admin.get("/invites")).data).toEqual(before);
  const detail = async () => (await admin.get("/instructor/performers/"+id)).data;
  expect((await detail()).planning).toBe(true);
  expect((await admin.post("/messages", {to:[id], text:"Hei"})).status).toBe(400);
  expect((await admin.get("/instructor/people")).data.performers.some((p:any) => p.id === id)).toBe(false);
  const old = (await admin.post(link+"?plan")).data;
  const fresh = (await admin.post(link+"?plan")).data;
  const person = new Person();
  expect((await person.join(old.code,"Mia")).status).toBe(410);
  expect((await person.join(fresh.code,"Mie")).status).toBe(200);
  expect(person.id).toBe(id);
  expect(await detail()).toMatchObject({planning:false,name:"Mie"});
  expect((await person.get("/performer/home")).data.next).toHaveLength(2);
  expect((await admin.post(link+"?plan")).status).toBe(409);
});

it("counts sessions independently of weekly goals and preserves earned levels after edits", async () => {
  const {id} = (await admin.post("/instructor/plans", {name:"Liv"})).data;
  const path = "/programs/" + id;
  const levels = [{sessions:1, name:"Start", description:"Prøv økta"}, {sessions:3, name:"Videre", description:""}];
  const save = (revision:number) => admin.put(path+"/levels", {revision, levels});
  expect((await other.put(path+"/levels", {revision:0,levels})).status).toBe(403);
  expect((await admin.put(path+"/levels", {revision:0,levels:[{sessions:0}]})).status).toBe(400);
  expect((await save(0)).status).toBe(200);
  expect((await save(0)).status).toBe(409);
  for (const revision of [1,2,3]) {
    expect((await admin.put(path, {revision, sessionId:revision>1 ? "new" : undefined,
      sessionName:"Økt "+revision, suggestedWeekday:revision, weeksPerLevel:4,
      exercises:[{name:"Roing"}]})).status).toBe(200);
  }
  const link = (await admin.post("/users/"+id+"/login-link?plan")).data;
  const person = new Person();
  expect((await person.join(link.code,"Liv")).status).toBe(200);
  const home = async () => (await person.get("/performer/home")).data;
  const h = await home();
  expect(h.stats.levelPlan).toEqual(levels);
  const finish = async (sessionId:number) => (await person.post("/completions",{sessionId})).data;
  expect((await finish(h.session.id)).stats).toMatchObject({level:2,progress:0,doneThisWeek:false});
  expect((await finish(h.session.id)).leveledUp).toBeNull();
  expect((await finish(h.others[0].id)).stats).toMatchObject({level:2,progress:1});
  levels[0].sessions = 5;
  levels[1].sessions = 1;
  expect((await save(4)).status).toBe(200);
  expect((await home()).stats).toMatchObject({level:3,progress:0,totalSessions:2});
  expect((await finish(h.others[1].id)).leveledUp.level).toBe(4);
  expect((await admin.put(path+"/levels",{revision:5,levels:[]})).status).toBe(200);
  expect((await home()).stats).toMatchObject({level:4,levelPlan:[],progress:0});
});

describe("admin", () => {
  it("lists users for admins only and cannot remove itself", async () => {
    expect((await kari.get("/admin/users")).status).toBe(403);
    const users = (await admin.get("/admin/users")).data;
    expect(users.length).toBeGreaterThanOrEqual(5);
    expect(users.find((u: any) => u.id === ids.Mamma).passkeys).toBe(2);
    expect((await admin.del(`/admin/users/${ids.admin}`)).status).toBe(400);
  });

  it("logs a removed person out everywhere", async () => {
    expect((await other.get("/me")).status).toBe(200);
    expect((await admin.del(`/admin/users/${other.id}`)).status).toBe(200);
    expect((await other.get("/me")).status).toBe(401);
    expect((await other.login()).status).toBe(400);
  });
});

describe("the page itself", () => {

  it("declares standalone display with both icon sizes", async () => {
    const manifest = await (await fetch(BASE + "/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({ display: "standalone", start_url: "/", scope: "/" });
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(["192x192", "512x512"]);
  });

  it("serves both local fonts and includes them in the offline cache", async () => {
    const worker = await (await fetch(BASE + "/sw.js")).text();
    const css = await (await fetch(BASE + "/app.css")).text();
    for (const path of ["/work-sans.woff2", "/alfa-slab-one.woff2"]) {
      const response = await fetch(BASE + path);
      expect(response.headers.get("content-type")).toBe("font/woff2");
      expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, 4))).toBe("wOF2");
      expect(worker).toContain(path);
      expect(css).toContain(path);
    }
  });

  it("serves the app with strict security headers", async () => {
    const r = await fetch(BASE + "/");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<div id="root">');
    expect(r.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    for (const p of ["/app.js", "/app.css", "/sw.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"]) {
      expect((await fetch(BASE + p)).status, p).toBe(200);
    }
  });
});

declare module "vitest" {
  export interface ProvidedContext {
    adminCode: string;
  }
}

describe("existing trainer accounts", () => {
  async function trainer(name: string) {
    const user = new Person();
    const invite = await admin.post("/invites", {role:"instructor", name});
    expect((await user.join(invite.data.code, name)).status).toBe(200);
    return user;
  }

  it("previews a trainer by secret code and grants one-way access only on confirmation", async () => {
    const guest = await trainer("Mona");
    expect((await mamma.post("/instructor/code")).status).toBe(403);
    const expired = (await guest.post("/instructor/code", {}, WEEK1)).data;
    expect((await admin.post("/instructor/team", expired, WEEK2)).status).toBe(410);
    const old = (await guest.post("/instructor/code")).data;
    const {code} = (await guest.post("/instructor/code")).data;
    expect((await admin.post("/instructor/team", old)).status).toBe(410);
    expect((await guest.post("/instructor/team", {code})).status).toBe(400);
    expect((await admin.post("/instructor/team", {code:code.toLowerCase().replaceAll("-", "")})).data.name).toBe("Mona");
    const path = "/instructor/performers/" + mamma.id;
    expect((await guest.get(path)).status).toBe(403);
    expect((await admin.post("/instructor/team", {code, confirm:true})).status).toBe(200);
    expect((await guest.get(path)).status).toBe(200);
    expect((await admin.get("/instructor/team")).data).toContainEqual({name:"Mona"});
    expect((await admin.post("/instructor/team", {code, confirm:true})).status).toBe(410);
    const privateInvite = await guest.post("/invites", {role:"performer", name:"Ola"});
    const ola = new Person();
    await ola.join(privateInvite.data.code, "Ola");
    expect((await admin.get("/instructor/performers/" + ola.id)).status).toBe(403);
  });

  it("accepts a co-instructor invitation once using the original account and passkey", async () => {
    const guest = await trainer("Per");
    const {code} = (await admin.post("/invites", {role:"coinstructor", name:"P"})).data;
    expect((await stranger.post("/invites/accept", {code})).status).toBe(401);
    expect((await admin.post("/invites/accept", {code})).status).toBe(403);
    expect((await guest.get("/invites/check/" + code)).data.account).toBe("Per");
    expect((await guest.post("/invites/accept", {code})).status).toBe(200);
    expect((await guest.post("/invites/accept", {code})).status).toBe(410);
    expect((await guest.login()).status).toBe(200);
    expect((await guest.get("/me")).data.user.id).toBe(guest.id);
    expect((await guest.get("/instructor/performers/" + mamma.id)).status).toBe(200);
    const wrong = await admin.post("/invites", {role:"admin", name:"P"});
    expect((await guest.post("/invites/accept", wrong.data)).status).toBe(403);
  });
});
