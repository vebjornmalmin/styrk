// Generates a VAPID key pair for Web Push.
// Prints the public key (goes in wrangler.jsonc vars) and the private JWK
// (goes in a secret: `wrangler secret put VAPID_PRIVATE_JWK`). Nothing is written to disk.

const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const raw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
const b64url = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwk = await crypto.subtle.exportKey("jwk", privateKey);
console.log(JSON.stringify({ publicKey: b64url(raw), privateJwk: JSON.stringify(jwk) }));
