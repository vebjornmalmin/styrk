import { useEffect, useRef, useState } from "preact/hooks";
import { indexExercises, search, type Library, type Entry } from "./exercises";

let request: Promise<Library> | undefined;
export function loadLibrary() {
  return request ??= fetch("/exercises.json").then(r => r.json() as Promise<Entry[]>).then(indexExercises)
    .catch(error => { request = undefined; throw error; });
}

function read(key: string): string[] {
  try {
    const items = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(items)) return items;
  } catch {}
  return [];
}

export function Suggestions({ query, choose, close, owner, library }: {
  query: string;
  choose: (item: Library[number]) => void;
  close: () => void;
  owner: number;
  library: Library;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(8);
  const [gear, filter] = useState("");
  const [favoritesOnly, toggle] = useState(false);
  const key = "styrk-exercises-" + owner;
  const [stars, star] = useState(() => read(key));
  const [recent] = useState(() => read(key + "-recent"));
  useEffect(() => {
    const outside = (event: Event) => {
      if (!panel.current?.parentElement?.contains(event.target as Node)) close();
    };
    document.addEventListener("click", outside);
    return () => document.removeEventListener("click", outside);
  }, []);
  useEffect(() => setLimit(8), [query, gear, favoritesOnly]);
  const current = library.find(x => x.name === query.trim());
  const hits = (current ? [current, ...library.filter(x => x !== current && x.muscle === current.muscle)] : search(library, query))
    .filter(x => (!gear || x.gear === gear) && (!favoritesOnly || stars.includes(x.name)));
  if (!query) {
    const rank = (name: string) => stars.includes(name) ? -1 : recent.includes(name) ? recent.indexOf(name) : 20;
    hits.sort((a,b) => rank(a.name) - rank(b.name));
  }
  return <div ref={panel} onKeyDown={e => { if (e.key === "Escape") close(); }}>
    <div class="row" style={{gap:"4px", flexWrap:"wrap"}}>
      <select class="input grow" aria-label="Utstyr" style={{width:"6rem", padding:"4px"}} value={gear} onChange={e => filter(e.currentTarget.value)}>
        <option value="">Alt utstyr</option>
        {[...new Set(library.map(x => x.gear))].sort().map(g => <option>{g}</option>)}
      </select>
      <button type="button" class="chip" aria-label="Kun favoritter" aria-pressed={favoritesOnly} onClick={() => toggle(!favoritesOnly)}>★</button>
      <button type="button" class="btn ghost" onClick={close}>Lukk</button>
    </div>
    <small role="status">{current ? "Samme muskelgruppe · " + current.muscle : hits.length + " treff"}</small>
    <div key={query + gear + favoritesOnly} class="matches">
      {!hits.length && <p class="small">{gear || favoritesOnly ? "Ingen treff med valgte filtre." : "Bruk ditt eget navn eller søk på muskel, f.eks. armer."}</p>}
      {hits.slice(0, limit).map(x => {
        const saved = stars.includes(x.name);
        return <div class="row" key={x.name}>
          <button type="button" class="grow" onClick={() => {
            try { localStorage.setItem(key + "-recent", JSON.stringify([x.name, ...recent.filter(n => n !== x.name)].slice(0, 6))); } catch {}
            choose(x);
          }}>
            <strong>{x.name}</strong><small class="muted">{x.muscle} · {x.gear}{!query && recent.includes(x.name) && " · Nylig"}</small>
          </button>
          <button type="button" aria-label={"Favoritt " + x.name} aria-pressed={saved} onClick={() => {
            const next = saved ? stars.filter(n => n !== x.name) : [x.name, ...stars];
            star(next);
            try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
          }}>{saved ? "★" : "☆"}</button>
        </div>;
      })}
      {hits.length > limit && <button type="button" onClick={() => setLimit(limit + 16)}>Vis flere</button>}
    </div>
  </div>;
}
