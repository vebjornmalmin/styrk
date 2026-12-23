// Starts the real Worker with `wrangler dev` against a throwaway local D1,
// so the tests exercise the same code, SQL and HTTP surface that ships.

import { spawn, execSync, type ChildProcess } from "node:child_process";
import type { TestProject } from "vitest/node";
import { rmSync } from "node:fs";

const mobile = process.env.STYRK_MOBILE === "1";
const PORT = mobile ? Number(process.env.STYRK_MOBILE_PORT || 8797) : 8799;
const STATE = mobile ? `.wrangler/mobile-state-${PORT}` : ".wrangler/test-state";
let proc: ChildProcess | null = null;

export async function setup(project: TestProject) {
  rmSync(STATE, { recursive: true, force: true });
  execSync(`npx wrangler d1 migrations apply styrk --local --persist-to ${STATE}`, { stdio: "ignore" });
  if (mobile) {
    execSync(`npx wrangler d1 execute styrk --local --persist-to ${STATE} --file test/mobile.sql`, { stdio: "ignore" });
  } else {
    // The first admin gets in the same way as in production: a link from the setup script.
    const out = execSync(`node scripts/admin-invite.mjs Vebjørn --local --persist-to ${STATE} --json`).toString();
    project.provide("adminCode", JSON.parse(out).code);
  }
  proc = spawn(
    "npx",
    [
      "wrangler", "dev",
      "--port", String(PORT),
      "--persist-to", STATE,
      "--var", "DEV_AUTH:1",
      "--test-scheduled",
    ],
    { stdio: "pipe", env: { ...process.env, NO_COLOR: "1" } },
  );
  let log = "";
  proc.stdout?.on("data", (d) => (log += d));
  proc.stderr?.on("data", (d) => (log += d));
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/me`);
      if (r.status === 401) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("wrangler dev did not start:\n" + log);
}

export async function teardown() {
  proc?.kill("SIGTERM");
}
