import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, webkit, type Browser, type Page } from "playwright-core";

const base = `http://127.0.0.1:${process.env.STYRK_MOBILE_PORT ?? 8797}`;
const sizes = [{ width: 320, height: 568 }, { width: 360, height: 740 }, { width: 390, height: 844 }, { width: 568, height: 320 }, { width: 844, height: 390 }];

async function fits(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const engine of [chromium, webkit]) {
  describe(engine.name(), () => {
    let browser: Browser;
    const participant = engine === chromium ? "Ada" : "Eli";
    const beginner = engine === chromium ? "Ida" : "Tom";

    beforeAll(async () => { browser = await engine.launch(); });
    afterAll(async () => { await browser?.close(); });

    async function phone(name: string, serviceWorkers: "allow" | "block" = "allow") {
      const page = await browser.newPage({ viewport: sizes[0], serviceWorkers, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
      page.setDefaultTimeout(5000);
      await page.goto(base + "/dev/login?name=" + name);
      return page;
    }

    it("loads sign-in separately without requesting the exercise library", async () => {
      const page = await browser.newPage({ viewport: sizes[0], isMobile: true, hasTouch: true });
      await page.goto(base);
      await page.getByRole("heading", {name: "Logg inn"}).waitFor({timeout: 5000});
      await fits(page);
      expect(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("suggestions")))).toBe(false);
      await page.close();
    });

    it("defers a new build on resume until the workout is saved", async () => {
      const page = await phone(participant, "block");
      const start = page.getByRole("link", { name: /Start økta|Fortsett økta/ });
      await start.waitFor();
      const resume = async () => {
        const response = page.waitForResponse("**/api/me");
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await (await response).finished();
      };
      await page.evaluate(() => performance.mark("original"));
      await resume();
      await start.tap();
      await page.getByRole("button", { name: "Fullfør økt" }).waitFor();
      await page.route("**/api/me", async route => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...await response.json(), build: "next" } });
      });
      await resume();
      await page.waitForTimeout(250);
      expect(await page.evaluate(() => performance.getEntriesByName("original").length)).toBe(1);
      await page.getByLabel("Tilbake").tap();
      await start.waitFor();
      await resume();
      await page.waitForTimeout(250);
      expect(await page.evaluate(() => performance.getEntriesByName("original").length)).toBe(1);
      await start.tap();
      await page.route("**/api/completions", route => route.fulfill({ json: { leveledUp: false } }));
      await page.getByRole("button", { name: "Fullfør økt" }).tap();
      await page.getByText("Angre fullføring").waitFor();
      await page.waitForEvent("load", { timeout: 10000 });
      await start.waitFor();
      expect(await page.evaluate(() => performance.getEntriesByName("original").length)).toBe(0);
      await page.close();
    });

    it("filters the roster without changing the weekly total", async () => {
      const page = await phone("Liv");
      const filter = page.getByLabel("Vis deltakere");
      const total = await page.locator("section.teal span").first().innerText();
      const initialCount = await page.locator("a.card").count();
      await filter.selectOption("setup");
      const cards = page.locator("a.card");
      expect(await cards.count()).toBeGreaterThan(0);
      expect(await cards.allInnerTexts()).toEqual(expect.arrayContaining([expect.stringContaining("for " + beginner)]));
      expect(await page.locator("section.teal span").first().innerText()).toBe(total);
      await filter.selectOption("pending");
      await page.getByRole("link", {name: new RegExp(participant)}).tap();
      await page.getByText("Legg til økt", {exact:true}).waitFor();
      await page.goBack();
      await filter.waitFor();
      expect(await filter.inputValue()).toBe("pending");
      await filter.selectOption("all");
      expect(await cards.count()).toBe(initialCount);
      await fits(page);
      await page.close();
    });

    it("suggests exercises by muscle or typo and preserves custom entries", async () => {
      const page = await phone("Liv");
      const link = page.getByRole("link", {name: new RegExp("for " + beginner)});
      await link.waitFor();
      expect(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("suggestions")))).toBe(false);
      await link.tap();
      const input = page.getByLabel("Øvelse", { exact: true });
      await input.fill("armer");
      const first = page.locator(".matches button").first();
      await first.waitFor();
      expect(await first.innerText()).toContain("Bicepscurl");
      await page.setViewportSize({ width: 320, height: 300 });
      await input.fill("bicepcurl");
      await first.tap();
      expect(await input.inputValue()).toBe("Bicepscurl");
      await fits(page);
      await input.fill("Min egen øvelse");
      await page.getByText(/Bruk ditt eget navn/).waitFor();
      await page.getByText("Ferdig", {exact:true}).tap();
      await page.getByLabel("Endre Min egen øvelse").waitFor();
      await page.close();
    });

    it("filters equipment, remembers choices and adapts suggestions without overwriting edits", async () => {
      const page = await phone("Liv");
      await page.getByRole("link", {name: new RegExp("for " + beginner)}).tap();
      const input = page.getByLabel("Øvelse", {exact: true});
      const dose = page.getByLabel("Sett × reps");
      const how = page.getByLabel("Kort forklaring");
      const first = page.locator(".matches button").first();
      await input.fill("biceps");
      await page.getByLabel("Utstyr", {exact: true}).selectOption("Strikk");
      await page.getByLabel("Favoritt Bicepscurl med strikk").tap();
      await page.getByLabel("Kun favoritter").tap();
      expect(await page.locator(".matches strong").allTextContents()).toEqual(["Bicepscurl med strikk"]);
      await fits(page);
      await first.tap();
      expect(await how.inputValue()).toContain("albuene");
      await input.fill("Planke");
      await first.tap();
      expect(await dose.inputValue()).toBe("2 × 20 sek");
      expect(await how.inputValue()).toContain("pust");
      await input.tap();
      await page.getByText(/Samme muskelgruppe/).waitFor();
      await page.getByText("Planke på knær", {exact: true}).tap();
      expect(await input.inputValue()).toBe("Planke på knær");
      await dose.fill("4 × 7");
      await how.fill("Min forklaring");
      await input.fill("Knebøy");
      await first.tap();
      expect(await dose.inputValue()).toBe("4 × 7");
      expect(await how.inputValue()).toBe("Min forklaring");
      await page.reload();
      await page.getByText("Endre Knebøy").or(page.getByLabel("Endre Knebøy")).first().tap();
      await input.fill("");
      await page.getByText(/Nylig/).first().waitFor();
      await page.getByLabel("Kun favoritter").tap();
      expect(await page.locator(".matches strong").allTextContents()).toEqual(["Bicepscurl med strikk"]);
      await page.close();
    });

    it("batches typing and flushes the last edit before leaving", async () => {
      const page = await phone("Liv");
      await page.getByRole("link", { name: new RegExp("for " + beginner) }).tap();
      const name = page.getByLabel("Navn på økta");
      await name.waitFor();
      await page.evaluate(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith("styrk-edit-")) performance.mark("draft-write");
          return write.call(this, key, value);
        };
      });
      await name.fill("");
      await name.pressSequentially("Testprogram");
      const writes = () => page.evaluate(() => performance.getEntriesByName("draft-write").length);
      await expect.poll(writes).toBe(1);
      await name.fill("Siste endring");
      await page.reload();
      await page.getByText("Utkast hentet").waitFor();
      expect(await name.inputValue()).toBe("Siste endring");
      await page.close();
    });

    it("copies without a dashboard reload and protects an unfinished row at keyboard height", async () => {
      const page = await phone("Liv");
      const link = page.getByRole("link", { name: new RegExp("for " + beginner) });
      await link.waitFor();
      const requests: string[] = [];
      page.on("request", (r) => requests.push(new URL(r.url()).pathname));
      await link.tap();
      await page.getByLabel("Kopier økt fra").selectOption({ label: participant });
      await page.getByLabel("Endre Øvelse 12").waitFor();
      expect(requests).toContain("/api/instructor/people");
      expect(requests).not.toContain("/api/instructor/overview");
      await page.getByRole("button", { name: "Legg til øvelse" }).tap();
      await page.setViewportSize({ width: 320, height: 280 });
      const weight = page.getByLabel("Vekt", { exact: true });
      await weight.fill("14 kg");
      await fits(page);
      await page.getByRole("button", { name: "Ferdig" }).tap();
      await page.getByText("Lagre", { exact: true }).tap();
      await page.getByText(/Gi øvelsen et navn/).waitFor();
      const name = page.getByLabel("Øvelse", { exact: true });
      await expect.poll(() => name.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return document.activeElement === el && box.top >= 0 && box.bottom <= innerHeight;
      })).toBe(true);
      expect(await weight.inputValue()).toBe("14 kg");
      await name.fill("Roing");
      await page.setViewportSize({ width: 568, height: 320 });
      await fits(page);
      await page.getByRole("button", { name: "Ferdig" }).tap();
      await page.getByLabel("Endre Roing").waitFor();
      await page.close();
    });

    it("opens a blank exercise, supports inline undo and preserves a competing draft", async () => {
      const first = await phone("Liv");
      const second = await phone("Per");
      for (const page of [first, second]) {
        await page.getByRole("link", { name: new RegExp("for " + beginner) }).tap();
        await page.getByLabel("Øvelse", { exact: true }).fill("Utfall");
        await page.getByRole("button", { name: "Ferdig" }).tap();
        await fits(page);
      }
      await first.getByLabel("Kopier Utfall").tap();
      const undo = first.getByText("Angre kopiering");
      expect(await undo.evaluate((el) => getComputedStyle(el).position)).toBe("static");
      await undo.tap();
      expect(await first.getByLabel("Endre Utfall").count()).toBe(1);
      await second.getByLabel("Endre Utfall").tap();
      await second.getByLabel("Vekt", { exact: true }).fill("10 kg");
      await second.getByLabel("Navn på økta").fill("Mitt utkast");
      await first.getByText("Lagre", { exact: true }).tap();
      await first.getByRole("heading", { name: "Deltakerne dine" }).waitFor();
      await second.getByText("Lagre", { exact: true }).tap();
      await second.getByText(/Økta er endret/).waitFor();
      await second.reload();
      await second.locator("mark", { hasText: "Mitt utkast" }).waitFor();
      expect(await second.locator("details mark").allTextContents()).toEqual(["Mitt utkast", "10 kg"]);
      expect(await second.getByLabel("Navn på økta").inputValue()).toBe("Ukens økt");
      await fits(second);
      await first.close();
      await second.close();
    });

    it("reuses the workout, retries a failed save and restores the long session", async () => {
      // Network interception must see requests before a service worker handles them.
      const page = await phone(participant, "block");
      const start = page.getByRole("link", { name: /Start økta|Fortsett økta/ });
      await start.waitFor();
      let downloads = 0;
      let attempts = 0;
      page.on("request", (request) => {
        if (request.url().endsWith("/api/performer/home")) downloads++;
      });
      await page.route("**/api/checkoffs", (route) => {
        if (++attempts === 1) return route.fulfill({ status: 503, body: "Unavailable" });
        return route.continue();
      });
      const finish = page.getByRole("button", { name: "Fullfør økt" });
      for (const viewport of sizes) {
        await page.setViewportSize(viewport);
        await start.evaluate((el) => el.addEventListener("click", () => performance.mark("open"), { once: true }));
        await start.tap();
        await finish.waitFor();
        const elapsed = await page.evaluate(() => performance.measure("cached workout", "open").duration);
        expect(elapsed).toBeLessThan(500);
        await fits(page);
        const box = await finish.boundingBox();
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
        await page.getByLabel("Tilbake").tap();
      }
      await start.tap();
      const saved = page.waitForResponse((r) => r.url().endsWith("/api/checkoffs") && r.ok());
      await page.getByLabel("Merk Øvelse 1 som gjort", { exact: true }).tap();
      await expect.poll(() => attempts).toBeGreaterThan(0);
      await page.getByText(/Prøver å synkronisere/).waitFor();
      await saved;
      expect(attempts).toBe(2);
      expect(await page.getByRole("progressbar").getAttribute("value")).toBe("1");
      expect(downloads).toBe(0);
      await page.addStyleTag({ content: "html {font-size:200%}" });
      await page.getByRole("button", { name: /^Øvelse 9 / }).tap();
      await fits(page);
      await finish.tap();
      await page.getByText("Angre fullføring").tap();
      await page.reload();
      await page.getByLabel("Øvelse 1 gjort", { exact: true }).waitFor();
      await page.locator('[aria-expanded=true]').filter({ hasText: "Øvelse 9" }).waitFor();
      await page.close();
    });

    it("cancels a pending progress request on navigation", async () => {
      const page = await phone(participant, "block");
      await page.getByRole("link", { name: /Start økta|Fortsett økta/ }).waitFor();
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = (url, options) => {
          if (url !== "/api/performer/progress") return original(url, options);
          performance.mark("requested");
          return new Promise((_, reject) => options?.signal?.addEventListener("abort", () => {
            performance.mark("aborted");
            reject(options.signal!.reason);
          }));
        };
      });
      const marks = (key: string) => page.evaluate((name) => performance.getEntriesByName(name).length, key);
      await page.getByRole("link", { name: "Fremgang" }).tap();
      await expect.poll(() => marks("requested")).toBe(1);
      await page.getByRole("link", { name: "Hjem" }).tap();
      await expect.poll(() => marks("aborted")).toBe(1);
      await page.close();
    });

    it("keeps the visible row through rotation and resumes offline edits once", async () => {
      const page = await phone(participant, "block");
      await page.getByRole("link", { name: /Start økta|Fortsett økta/ }).tap();
      await page.addStyleTag({ content: "html {font-size:170%}" });
      const row = page.locator(".workout .ex").nth(5);
      await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await expect.poll(() => page.evaluate(() => Object.values<{y:number}>(JSON.parse(localStorage.getItem("styrk-position") || "{}").rows ?? {})[0]?.y)).toBeGreaterThan(200);
      for (const viewport of [sizes[3], sizes[0]]) {
        await page.setViewportSize(viewport);
        await expect.poll(async () => Math.abs((await row.boundingBox())!.y)).toBeLessThan(3);
      }
      await page.context().setOffline(true);
      await page.waitForFunction(() => !navigator.onLine);
      let attempts = 0;
      page.on("request", (r) => { if (r.url().endsWith("/api/checkoffs")) attempts++; });
      await page.getByRole("button", { name: "Fullfør økt" }).tap();
      await page.getByText("Angre fullføring").tap();
      await page.getByText(/Lagret på telefonen/).waitFor({ state: "hidden" });
      await page.getByLabel("Merk Øvelse 6 som gjort", { exact: true }).tap();
      await page.getByText(/Lagret på telefonen/).waitFor();
      expect(attempts).toBe(0);
      const synced = page.waitForResponse((r) => r.url().endsWith("/api/checkoffs") && r.ok());
      await page.context().setOffline(false);
      await synced;
      await page.getByText(/Lagret på telefonen/).waitFor({ state: "hidden" });
      expect(attempts).toBe(1);
      await page.close();
    });

    it("stops cancelled photo work before another compression pass or upload", async () => {
      const page = await phone(participant, "block");
      await page.getByRole("link", { name: /Start økta|Fortsett økta/ }).tap();
      const file = page.locator('input[type=file]');
      await file.waitFor({ state: "attached" });
      const image = await page.evaluate(() => {
        const data = document.createElement("canvas").toDataURL();
        HTMLCanvasElement.prototype.toBlob = (callback) => {
          performance.mark("encode");
          window.addEventListener("finish-encode", () => callback(null), { once: true });
        };
        return data.split(",")[1];
      });
      let uploads = 0;
      page.on("request", (r) => { if (r.url().endsWith("/api/photos")) uploads++; });
      await file.setInputFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from(image, "base64") });
      const passes = () => page.evaluate(() => performance.getEntriesByName("encode").length);
      await expect.poll(passes).toBe(1);
      await page.getByText("Fjern", { exact: true }).tap();
      await page.evaluate(() => window.dispatchEvent(new Event("finish-encode")));
      expect(await passes()).toBe(1);
      expect(uploads).toBe(0);
      expect(await page.getByRole("button", { name: "Fullfør økt" }).isEnabled()).toBe(true);
      await page.close();
    });

    it("reopens the current workout offline with its cached fonts", async () => {
      const page = await phone(participant);
      await page.getByRole("link", { name: /Start økta|Fortsett økta/ }).tap();
      await page.getByRole("button", { name: "Fullfør økt" }).waitFor();
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
        }
      });
      await page.addInitScript(() => {
        for (const key of ["setInterval", "setTimeout"] as const) {
          const start = window[key];
          window[key] = ((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
            if (delay === 15000) performance.mark("offline-poll");
            return start(fn, delay, ...args);
          }) as typeof start;
        }
      });
      await page.context().setOffline(true);
      await page.reload();
      await page.getByText(/Uten nett/).waitFor();
      await fits(page);
      expect(await page.evaluate(() => performance.getEntriesByName("offline-poll").length)).toBe(0);
      expect(await page.evaluate(() => document.fonts.check('16px "Work Sans"'))).toBe(true);
      await page.close();
    });

    it("adds a second workout, opens either one and returns to a single workout", async () => {
      const coach = await phone("Liv");
      await coach.getByRole("link", {name: new RegExp(participant)}).tap();
      await coach.getByText("Legg til økt", {exact:true}).tap();
      await coach.getByLabel("Navn på økta").fill("Bein");
      await coach.getByLabel("Øvelse", {exact:true}).fill("Knebøy");
      await coach.getByText("Lagre", {exact:true}).tap();
      const edit = coach.getByRole("link", {name:/Bein/});
      await edit.waitFor();
      const page = await phone(participant);
      await page.getByText("Ukeplan").waitFor();
      await fits(page);
      const firstWorkout = page.getByRole("link", {name:/Ukens økt/});
      await firstWorkout.tap();
      await page.getByRole("button", { name: /^Øvelse 9 / }).tap();
      await page.getByLabel("Tilbake").tap();
      await page.getByRole("link", {name:/Bein/}).tap();
      await page.getByLabel("Merk Knebøy som gjort").tap();
      await page.getByRole("button", { name: "Fullfør økt" }).tap();
      await page.getByLabel("Tilbake").tap();
      await page.getByText("Angre fullføring").tap();
      await page.getByRole("link", {name:/Bein.*1 av 1/}).tap();
      const saved = page.waitForResponse(r => r.url().endsWith("/api/completions") && r.ok(), {timeout: 10000});
      await page.getByRole("button", { name: "Fullfør økt" }).tap();
      await page.getByLabel("Tilbake").tap();
      await firstWorkout.tap();
      const resumed = page.locator('[aria-expanded=true]').filter({hasText: "Øvelse 9"});
      await resumed.waitFor();
      await saved;
      await page.getByRole("button", { name: "Fullfør økt" }).waitFor();
      await resumed.waitFor();
      await page.getByLabel("Tilbake").tap();
      await page.getByText(/1 av 2 økter gjort/i).waitFor();
      await page.getByRole("link", {name:"Fremgang"}).tap();
      await page.getByText(/1 av 2 økter gjort/i).waitFor();
      await page.getByRole("link", {name:/Neste økt · Ukens økt/}).tap();
      await page.getByRole("heading", {name:"Ukens økt"}).waitFor();
      await page.close();
      await edit.tap();
      coach.once("dialog", d => d.accept());
      await coach.getByText("Fjern fra ukeplanen").tap();
      await coach.getByText("Endre økta").waitFor();
      await coach.close();
    });

    it("warns if the weekly plan cannot be cached", async () => {
      const page = await phone(participant);
      await page.addInitScript(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key === "styrk-current-session") throw new DOMException("Full", "QuotaExceededError");
          write.call(this, key, value);
        };
      });
      await page.reload();
      await page.getByText(/Ukeplanen kunne ikke lagres/).waitFor();
      await page.getByRole("link", {name:/Start økta|Fortsett økta/}).tap();
      await page.locator(".check").first().waitFor();
      await page.close();
    });

    it("retains offline changes in memory and warns when storage is full", async () => {
      const page = await phone(participant, "block");
      await page.getByRole("link", {name:/Start økta|Fortsett økta/}).tap();
      await page.locator(".check").first().waitFor();
      await page.evaluate(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key.startsWith("styrk-workout-")) throw new DOMException("Full", "QuotaExceededError");
          write.call(this, key, value);
        };
      });
      await page.context().setOffline(true);
      await page.waitForFunction(() => !navigator.onLine);
      await page.locator(".check").nth(7).tap();
      await page.locator(".check").nth(8).tap();
      await page.getByRole("alert").filter({hasText:/Ikke lagret/}).waitFor();
      expect(await page.getByText(/Lagret på telefonen\./).count()).toBe(0);
      const sent: number[] = [];
      page.on("request", r => { if (r.url().endsWith("/api/checkoffs")) sent.push(r.postDataJSON().exerciseId); });
      await page.context().setOffline(false);
      await expect.poll(() => new Set(sent).size).toBe(2);
      await page.getByText(/Ikke lagret/).waitFor({state:"hidden"});
      await page.close();
    });

    it("keeps separate offline completions across reload, undo and reconnect", async () => {
      const coach = await phone("Liv");
      await coach.getByRole("link", {name: new RegExp(participant)}).tap();
      await coach.getByText("Legg til økt", {exact:true}).tap();
      await coach.getByLabel("Navn på økta").fill("Armer");
      await coach.getByLabel("Øvelse", {exact:true}).fill("Bicepscurl");
      await coach.getByText("Lagre", {exact:true}).tap();
      await coach.getByRole("link", {name:/Armer/}).waitFor();
      await coach.close();
      const page = await phone(participant);
      await page.getByRole("link", {name:/Armer/}).tap();
      await page.getByText("Bicepscurl", {exact:true}).waitFor();
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) await new Promise(resolve =>
          navigator.serviceWorker.addEventListener("controllerchange", resolve, {once:true}));
      });
      await page.context().setOffline(true);
      await page.reload();
      const plan = page.getByLabel("Ukeplan");
      await plan.waitFor();
      await page.getByRole("heading", {name:"Armer"}).waitFor();
      const finish = page.getByRole("button", {name:"Fullfør økt"});
      await finish.tap();
      await plan.selectOption({label:"Ukens økt"});
      await finish.tap();
      await page.getByText("Angre fullføring").tap();
      await finish.tap();
      await page.reload();
      await plan.waitFor();
      await fits(page);
      expect(await plan.locator("option").allTextContents()).toEqual(expect.arrayContaining(["Armer · Venter på nett","Ukens økt · Venter på nett"]));
      const sent: number[] = [];
      page.on("request", r => { if (r.url().endsWith("/api/completions")) sent.push(r.postDataJSON().sessionId); });
      await page.context().setOffline(false);
      await page.getByText(/Alle øktene er gjort/).waitFor({timeout:12000});
      expect(sent.length).toBe(2);
      expect(new Set(sent).size).toBe(2);
      await page.getByRole("link", {name:"Se fremgangen din"}).tap();
      await page.getByRole("heading", {name:"Fremgangen din"}).waitFor();
      await page.close();
    });

    it("lets a coach review and react to an earlier workout separately", async () => {
      const page = await phone("Liv");
      await page.getByRole("link", {name: new RegExp(participant)}).tap();
      const select = page.getByLabel("Vis og reager på");
      await select.selectOption({label:"Armer"});
      await page.getByText("Huket av 0 av 1 øvelser", {exact:true}).waitFor();
      await page.getByRole("heading", {name:"Gi en reaksjon · Armer"}).waitFor();
      await fits(page);
      const target = Number(await select.inputValue());
      const sent = page.waitForRequest(r => r.url().endsWith("/api/reactions"));
      await page.getByRole("button", {name:"Send til " + participant}).tap();
      expect((await sent).postDataJSON().completionId).toBe(target);
      await page.getByText(/Sendt til/).waitFor();
      await select.selectOption({label:"Ukens økt"});
      await page.getByText(/Huket av .* av 12 øvelser/).waitFor();
      await page.close();
    });

    it("logs an extra activity with opt-in sharing", async () => {
      const page = await phone(participant);
      await page.getByText("Logg ekstraøkt").tap();
      const activity = page.getByLabel("Hva gjorde du?");
      await activity.fill("biceps strikk");
      await page.locator(".matches button").first().tap();
      expect(await activity.inputValue()).toBe("Bicepscurl med strikk");
      await activity.fill("Tur i skogen");
      const trainer = page.getByLabel("Del økt og notat");
      expect(await trainer.inputValue()).toBe("");
      await trainer.selectOption({label:"Varsle Liv"});
      await fits(page);
      await page.getByText("Lagre ekstraøkt").tap();
      // The earlier completed workout still counts after removal from the active plan.
      await page.getByText("3 fra planen · 1 utenom planen").waitFor();
      await page.getByText("4 økter totalt").waitFor();
      await fits(page);
      await page.getByText("Siste ekstraøkter").tap();
      await page.getByText("Tur i skogen").waitFor();
      await page.getByText("Delt med Liv").waitFor();
      await page.close();
    });

    it("plans a change for next week without changing the participant's current workout", async () => {
      const coach = await phone("Liv");
      await coach.getByRole("link", {name: new RegExp(participant)}).tap();
      await coach.getByText(/^Neste uke ·/).tap();
      const upcoming = coach.locator("details").filter({hasText:"Neste uke ·"});
      await coach.getByRole("combobox", {name:"Ukemål"}).selectOption("1");
      await coach.getByLabel("Uker per nivå").fill("3");
      await coach.getByLabel(/Tell uker totalt/).check();
      await coach.getByText("Lagre mål fra mandag").tap();
      await coach.getByText("Mål lagret fra mandag").waitFor();
      await upcoming.getByRole("link", {name:/Ukens økt/}).tap();
      await coach.getByLabel("Navn på økta").fill("Neste styrkeøkt");
      const copy = coach.getByLabel("Kopier økt fra");
      if (await copy.count()) {
        await copy.selectOption({label:"Armer"});
        await coach.getByText("Angre bytte").tap();
      }
      await coach.getByText("Lagre fra neste uke").tap();
      await upcoming.getByRole("link", {name:/Neste styrkeøkt · Endret/}).waitFor();
      expect(await coach.getByLabel("Uker per nivå").inputValue()).toBe("3");
      expect(await coach.getByLabel(/Tell uker totalt/).isChecked()).toBe(true);
      await fits(coach);
      const page = await phone(participant);
      await page.getByRole("heading", {name: new RegExp("Hei, " + participant)}).waitFor();
      await page.getByText(/^Neste uke ·/).tap();
      await page.locator("summary").filter({hasText:"Neste styrkeøkt"}).tap();
      await page.getByText(/Øvelse 1 ·/).first().waitFor();
      expect(await page.getByRole("link",{name:/Neste styrkeøkt/}).count()).toBe(0);
      await fits(page);
      await page.close();
      await coach.close();
    });

    it("updates one upcoming session twice without changing the others", async () => {
      const coach = await phone("Liv");
      await coach.getByRole("link", {name: new RegExp(participant)}).tap();
      const panel = coach.locator("details").filter({hasText:"Neste uke ·"});
      await panel.waitFor();
      if (!await panel.evaluate(el => el.hasAttribute("open"))) await panel.locator("summary").tap();
      const others = panel.getByRole("link").filter({hasNotText:/Legg til|Rygg/});
      const before = await others.allTextContents();
      expect(before.length).toBeGreaterThan(0);
      await panel.getByText("Legg til fra neste uke").tap();
      await coach.getByLabel("Navn på økta").fill("Rygg");
      await coach.getByLabel("Øvelse", {exact:true}).fill("Roing");
      const save = coach.getByText("Lagre fra neste uke");
      await save.tap();
      for (const kg of [12, 16]) {
        await panel.getByRole("link", {name:/Rygg/}).tap();
        await coach.getByLabel("Endre Roing").tap();
        const weight = coach.getByLabel("Vekt", {exact:true});
        if (kg === 16) expect(await weight.inputValue()).toBe("12 kg");
        await weight.fill(kg + " kg");
        await coach.getByLabel("Sett × reps").fill("4 × 8");
        await save.tap();
        await panel.waitFor();
        expect(await others.allTextContents()).toEqual(before);
      }
      const page = await phone(participant);
      await page.getByText(/^Neste uke ·/).tap();
      await page.locator("summary").filter({hasText:"Rygg"}).tap();
      await page.getByText("Roing · 4 × 8 · 16 kg").waitFor();
      await fits(page);
      await page.close();
      await coach.close();
    });

    it("saves a plan before creating any invitation", async () => {
      const coach = await phone("Liv");
      const name = "Nora " + engine.name();
      const links: string[] = [];
      coach.on("request", req => {
        if (req.method() === "POST" && /invites|login-link/.test(req.url())) links.push(req.url());
      });
      await coach.getByRole("link", {name:"Legg til",exact:true}).tap();
      await coach.getByLabel("Hva heter personen?").fill(name);
      await coach.getByText("Planlegg uten å invitere").tap();
      await coach.getByLabel("Øvelse", {exact:true}).fill("Utfall");
      await coach.getByText("Lagre", {exact:true}).tap();
      await coach.getByRole("link", {name:new RegExp(name + ".*Under planlegging")}).tap();
      await coach.getByText("Legg til økt", {exact:true}).waitFor();
      await coach.reload();
      const invite = coach.getByText("Lag invitasjonslenke", {exact:true});
      await invite.waitFor();
      expect(links).toHaveLength(0);
      await invite.tap();
      await coach.getByText("Lenken er klar").waitFor();
      expect(links).toHaveLength(1);
      await fits(coach);
      await coach.close();
    });
  });
}
