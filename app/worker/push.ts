// Web Push without a payload. The push only wakes the service worker, which
// then reads the newest notification from the API. That avoids payload
// encryption entirely: all we sign is the VAPID token.

import type { Env } from "./env";

// Push services the browsers actually use. Anything else is refused, so a
// subscription cannot make the Worker send requests to arbitrary hosts.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let cachedKey: CryptoKey | null = null;

async function vapidToken(env: Env, audience: string): Promise<string> {
  if (!cachedKey) {
    const jwk = JSON.parse(env.VAPID_PRIVATE_JWK!);
    cachedKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  }
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64url(
    JSON.stringify({
      aud: audience,
      exp: Math.floor(Date.now() / 1000) + 12 * 3600,
      sub: env.VAPID_SUBJECT || "https://styrk.invalid",
    }),
  );
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    cachedKey,
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return `${header}.${claims}.${b64url(signature)}`;
}

/** Sends one empty push. Returns false when the subscription is gone for good. */
export async function sendPush(env: Env, endpoint: string): Promise<boolean> {
  if (!env.VAPID_PRIVATE_JWK || !env.VAPID_PUBLIC_KEY || !isAllowedPushEndpoint(endpoint)) return true;
  const token = await vapidToken(env, new URL(endpoint).origin);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      TTL: String(24 * 3600),
      Urgency: "normal",
      Authorization: `vapid t=${token}, k=${env.VAPID_PUBLIC_KEY}`,
      "Content-Length": "0",
    },
  });
  return !(res.status === 404 || res.status === 410);
}
