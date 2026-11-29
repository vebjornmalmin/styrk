import type { Env } from "./env";
import { handleApi, json, sendReminders } from "./api";
import { cleanUp, createSession, readSession, sessionCookie } from "./auth";
import { STATIC } from "./static";

// Who is this? Only a passkey login (the session cookie) can answer. The dev
// shortcuts below exist solely when DEV_AUTH is "1", which is set in
// .dev.vars for local work and tests and never in the deployed Worker.

function clientIp(req: Request, env: Env): string {
  const test = env.DEV_AUTH === "1" ? req.headers.get("X-Test-IP") : null;
  return test || req.headers.get("CF-Connecting-IP") || "unknown";
}

function testNow(req: Request, env: Env): Date {
  const override = env.DEV_AUTH === "1" ? req.headers.get("X-Test-Now") : null;
  return override ? new Date(override) : new Date();
}

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), geolocation=(), microphone=()",
  "Strict-Transport-Security": "max-age=31536000",
};

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(req: Request, env: Env, exec: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (env.DEV_AUTH === "1" && url.pathname === "/dev/login") {
      // Local only: become someone by name without a passkey, for trying the roles.
      const u = await env.DB.prepare("SELECT id FROM users WHERE name = ? ORDER BY id LIMIT 1")
        .bind(url.searchParams.get("name") || "")
        .first<{ id: number }>();
      if (!u) return new Response("No such user", { status: 404 });
      const token = await createSession(env, u.id, new Date());
      return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": sessionCookie(token, false) } });
    }

    if (url.pathname.startsWith("/api/")) {
      const now = testNow(req, env);
      const session = await readSession(req, env, now);
      const res = withHeaders(await handleApi(req, env, exec, session, now, clientIp(req, env)));
      if (session?.refresh && !res.headers.has("Set-Cookie")) res.headers.append("Set-Cookie", session.refresh);
      return res;
    }

    if (env.DEV_AUTH === "1" && url.pathname === "/dev/reminders" && req.method === "POST") {
      return json({ sent: await sendReminders(env, testNow(req, env)) });
    }

    const asset = STATIC[url.pathname] ?? STATIC["/index.html"];
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    return withHeaders(
      new Response(asset.body as BodyInit, {
        headers: { "Content-Type": asset.type, "Cache-Control": asset.cache ?? "no-cache" },
      }),
    );
  },

  async scheduled(_event: ScheduledController, env: Env, exec: ExecutionContext) {
    exec.waitUntil(Promise.all([sendReminders(env, new Date()), cleanUp(env, new Date())]));
  },
};
