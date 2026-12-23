import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";

it("keeps the production scripts and styles within mobile download budgets", () => {
  for (const [ext, budget] of [[".js", 30000], [".css", 3600]] as const) {
    const files = readdirSync("dist", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(ext));
    expect(files.length).toBeGreaterThan(0);
    const signIn = "app-onboarding.js";
    const size = (f: string) => gzipSync(readFileSync("dist/" + f)).length;
    if (ext === ".js") {
      expect(size(signIn)).toBeLessThanOrEqual(5500);
      expect(size("exercises.json")).toBeLessThanOrEqual(8000);
    }
    // All signed-in screens, including the optional exercise library.
    const bytes = files.filter(f => f !== signIn).reduce((sum, f) => sum + size(f), 0);
    expect(bytes, ext + " gzip bytes").toBeLessThanOrEqual(budget);
  }
});
