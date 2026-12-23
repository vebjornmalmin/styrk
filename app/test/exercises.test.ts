import { expect, it } from "vitest";
import rows from "../web/public/exercises.json";
import { indexExercises, search as find } from "../web/exercises";

const library = indexExercises(rows);
const search = (q: string) => find(library, q);

it("keeps every exercise unique, selectable and within the editor's limit", () => {
  expect(library.length).toBeGreaterThan(250);
  expect(new Set(library.map(x => x.name)).size).toBe(library.length);
  for (const x of library) {
    expect(x.dose.length).toBeLessThanOrEqual(40);
    expect(x.howTo.length).toBeLessThanOrEqual(300);
    expect(x.howTo.length).toBeGreaterThan(15);
    expect(x.gear).toBeTruthy();
    expect(x.name.length).toBeLessThanOrEqual(60);
    expect(search(x.name)[0]?.name).toBe(x.name);
  }
});

it.each([
  ["armer", "Bicepscurl"], ["BICEPS", "Bicepscurl"], ["bicepcurl", "Bicepscurl"],
  ["biceps curl", "Bicepscurl"], ["bicpes", "Bicepscurl"], ["biseps", "Bicepscurl"],
  ["biceps strikk", "Bicepscurl med strikk"], ["kneboy", "Knebøy"],
  ["kneøby", "Knebøy"], ["bryst manualer", "Benkpress med manualer"],
  ["hamstrings", "Rumensk markløft"], ["triceps", "Tricepspress i kabel"],
])("%s finds %s", (q, name) => {
  expect(search(q)[0]?.name).toBe(name);
});
