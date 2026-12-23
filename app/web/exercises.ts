const normalize = (s: string) => s.toLowerCase().replace(/ø/g,"o").replace(/å/g,"a").replace(/æ/g,"ae")
  .replace(/[^a-z0-9]+/g, " ").trim();
const compact = (s: string) => s.replaceAll(" ", "");

export interface Entry {
  name: string; alias: string; muscle: string; tags: string;
  gear: string; dose: string; howTo: string;
}

export function indexExercises(rows: Entry[]) {
  const counts = new Map<string, number>();
  return rows.map(item => {
    const {name, muscle, tags, alias, gear} = item;
    const index = counts.get(muscle) ?? 0;
    counts.set(muscle, index + 1);
    const title = normalize(name);
    const terms = normalize([name, alias, muscle, tags, gear].join(" "));
    const targets = normalize(muscle + " " + tags).split(" ");
    return { ...item, title, targets, index, words: [...new Set([...terms.split(" "), compact(title), compact(normalize(alias))])] };
  });
}

export type Library = ReturnType<typeof indexExercises>;

// Bounded edit distance with adjacent transpositions, used only after literal matches.
function close(a: string, b: string) {
  const limit = a.length >= 7 ? 2 : 1;
  if (a.length < 3 || Math.abs(a.length - b.length) > limit) return false;
  let prev = Array.from({length: b.length + 1}, (_, j) => j);
  let older = prev;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j-1] + 1, prev[j-1] + Number(a[i-1] !== b[j-1]));
      if (i > 1 && j > 1 && a[i-1] === b[j-2] && a[i-2] === b[j-1]) row[j] = Math.min(row[j], older[j-2] + 1);
    }
    older = prev;
    prev = row;
  }
  return prev[b.length] <= limit;
}

export function search(library: Library, query: string) {
  const q = normalize(query);
  if (!q) return library;
  const parts = q.split(" ").filter(t => t !== "med" || q === "med");
  const key = compact(q);
  return library.map(item => {
    const name = compact(item.title);
    let score = 0;
    if (name === key) score = 100;
    else if (item.targets.includes(q)) score = (normalize(item.muscle) === q ? 98 : 95) - item.index / 10;
    else if (name.startsWith(key)) score = 90;
    else if (name.includes(key)) score = 80;
    else for (const t of parts) {
      if (item.words.includes(t)) score += 3;
      else if (item.words.some(w => w.startsWith(t))) score += 2;
      else if (item.words.some(w => close(t,w))) score++;
      else return null;
    }
    return { item, score };
  }).filter(x => x !== null).sort((a,b) => b.score - a.score).map(x => x.item);
}
