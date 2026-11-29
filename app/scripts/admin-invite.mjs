// Makes a one-time link that sets someone up as admin. This is how the first
// admin gets in: only someone who can reach the Cloudflare account can run it.
//
//   npm run admin-invite -- "Navn"                 live database
//   npm run admin-invite -- "Navn" --local         local dev database
//   options: --persist-to DIR, --url BASE, --json

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const name = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--persist") && !args[i - 1]?.startsWith("--url"));
if (!name || name.length > 60) {
  console.error('Usage: npm run admin-invite -- "Navn" [--local] [--persist-to DIR] [--url BASE] [--json]');
  process.exit(1);
}

// Same format and hash as the Worker (worker/api.ts newCode/hashCode).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = [...randomBytes(26)].map((b) => ALPHABET[b % 32]).join("").match(/.{1,4}/g).join("-");
const hash = createHash("sha256").update(code.replace(/-/g, "")).digest("hex");
const expires = new Date(Date.now() + 48 * 3600_000).toISOString();
const sql = `INSERT INTO invitations (code_hash, role, name, expires_at) VALUES ('${hash}', 'admin', '${name.replace(/'/g, "''")}', '${expires}')`;

const local = flag("--local");
const where = local ? ["--local", ...(value("--persist-to") ? ["--persist-to", value("--persist-to")] : [])] : ["--remote"];
execFileSync("npx", ["wrangler", "d1", "execute", "styrk", ...where, "--command", sql], { stdio: "ignore" });

const base = value("--url") ?? (local ? "http://localhost:8787" : "https://styrk.atlas-memory.workers.dev");
const url = `${base}/invite/${code}`;
if (flag("--json")) console.log(JSON.stringify({ code, url, expires }));
else console.log(`Admin link for ${name}, valid for 48 hours, works once:\n\n  ${url}\n`);
