// Login sessions. A passkey login gives the phone a random token in an
// HttpOnly cookie; D1 stores only its SHA-256 hash. Sessions last 180 days
// and are extended while the app is in use, so Mom and Dad rarely log in.

import type { Env } from "./env";

export const COOKIE = "styrk_session";
const SESSION_DAYS = 180;
const REFRESH_AFTER_MS = 12 * 3600_000;

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

export const randomId = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function sessionCookie(token: string, secure: boolean, maxAge = SESSION_DAYS * 86400): string {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function readToken(req: Request): string | null {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,100})`).exec(req.headers.get("Cookie") || "");
  return m ? m[1] : null;
}

export async function createSession(env: Env, userId: number, now: Date): Promise<string> {
  const token = randomId();
  const at = now.toISOString();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString();
  await env.DB.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(await sha256hex(token), userId, at, at, expires)
    .run();
  return token;
}

/** The logged-in user, if any, and a fresh cookie when the session was extended. */
export async function readSession(
  req: Request,
  env: Env,
  now: Date,
): Promise<{ userId: number; token: string; refresh: string | null } | null> {
  const token = readToken(req);
  if (!token) return null;
  const hash = await sha256hex(token);
  const s = await env.DB.prepare("SELECT user_id, last_seen_at FROM auth_sessions WHERE token_hash = ? AND expires_at > ?")
    .bind(hash, now.toISOString())
    .first<{ user_id: number; last_seen_at: string }>();
  if (!s) return null;
  let refresh: string | null = null;
  if (now.getTime() - Date.parse(s.last_seen_at) > REFRESH_AFTER_MS) {
    const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000).toISOString();
    await env.DB.prepare("UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?")
      .bind(now.toISOString(), expires, hash)
      .run();
    refresh = sessionCookie(token, new URL(req.url).protocol === "https:");
  }
  return { userId: s.user_id, token, refresh };
}

export async function endSession(env: Env, token: string) {
  await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await sha256hex(token)).run();
}

/** Housekeeping for the daily cron. */
export async function cleanUp(env: Env, now: Date) {
  const iso = now.toISOString();
  const dayAgo = new Date(now.getTime() - 86400_000).toISOString().replace("T", " ").slice(0, 19);
  await env.DB.batch([
    // Leave a full week for queued workouts to sync. Keep every shared attachment.
    env.DB.prepare(`DELETE FROM photos WHERE created_at < datetime(?, '-8 days')
      AND id NOT IN (
        SELECT photo_id FROM completions WHERE photo_id IS NOT NULL
        UNION ALL SELECT photo_id FROM reactions WHERE photo_id IS NOT NULL
        UNION ALL SELECT photo_id FROM messages WHERE photo_id IS NOT NULL
        UNION ALL SELECT photo_id FROM notifications WHERE photo_id IS NOT NULL
      )`).bind(iso),
    env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at < ?").bind(iso),
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(iso),
    env.DB.prepare("DELETE FROM invite_attempts WHERE at < ?").bind(dayAgo),
  ]);
}
