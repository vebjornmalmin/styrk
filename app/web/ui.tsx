import { ComponentChildren } from "preact";
import { useCallback, useEffect, useState, useRef } from "preact/hooks";
import { api, ApiError, uploadPhoto, screens, freshHome, transient } from "./api";

// ---------------------------------------------------------------- icons

const Svg = ({ children, size = 22, stroke = 2.2 }: { children: ComponentChildren; size?: number; stroke?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Icon = {
  back: () => <Svg stroke={2.4}><path d="M15 18l-6-6 6-6" /></Svg>,
  next: () => <Svg stroke={2.4}><path d="M9 18l6-6-6-6" /></Svg>,
  home: () => <Svg><path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" /></Svg>,
  chart: () => <Svg><path d="M4 20V11M10 20V5M16 20v-6M2 20h20" /></Svg>,
  bell: () => <Svg><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></Svg>,
  people: () => <Svg><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c2 .7 3.5 2.4 3.5 5.2" /></Svg>,
  shield: () => <Svg><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" /></Svg>,
  check: ({ size = 20 }: { size?: number }) => <Svg size={size} stroke={3}><path d="M5 12l5 5 9-10" /></Svg>,
  play: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>,
  flame: () => <Svg size={18}><path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z" /></Svg>,
  chat: ({ size = 18 }: { size?: number }) => <Svg size={size}><path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" /></Svg>,
  heart: () => <Svg size={18}><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" /></Svg>,
  camera: () => <Svg size={20}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></Svg>,
  copy: () => <Svg size={19}><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1" /></Svg>,
  pencil: () => <Svg size={18}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Svg>,
  plus: () => <Svg size={20} stroke={2.4}><path d="M12 5v14M5 12h14" /></Svg>,
  close: () => <Svg size={18} stroke={2.4}><path d="M18 6L6 18M6 6l12 12" /></Svg>,
  send: () => <Svg size={20}><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4z" /></Svg>,
  share: () => <Svg size={18}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></Svg>,
  trash: () => <Svg size={18}><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></Svg>,
  up: () => <Svg size={18} stroke={2.4}><path d="M18 15l-6-6-6 6" /></Svg>,
  down: () => <Svg size={18} stroke={2.4}><path d="M6 9l6 6 6-6" /></Svg>,
};

// ---------------------------------------------------------------- data hook

export function useData<T>(path: string | null) {
  const cacheable = path && ["/performer/home", "/performer/progress", "/instructor/overview"].includes(path);
  const [data, setData] = useState<T | null>(() => cacheable ? (screens.get(path) as T ?? null) : null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    request.current?.abort();
    const { signal } = request.current = new AbortController();
    try {
      const result = await api.get<T>(path, signal);
      if (signal.aborted) return;
      if (cacheable) screens.set(path, result);
      setData(result);
      setError(null);
    } catch (e) {
      if (signal.aborted) return;
      if (cacheable && screens.has(path) && transient(e)) return;
      setError(e instanceof ApiError ? e.message : "Noe gikk galt");
    }
  }, [path]);
  useEffect(() => {
    const refreshHome = () => {
      if (navigator.onLine && !document.hidden && !freshHome()) void load();
    };
    if (path === "/performer/home") {
      // A previous screen can finish refreshing between render and this effect.
      if (freshHome()) setData(screens.get(path) as T);
      else void load();
      document.addEventListener("visibilitychange", refreshHome);
      window.addEventListener("online", refreshHome);
    } else void load();
    const refreshCheck = () => {
      request.current?.abort();
      setData(screens.get("/performer/home") as T);
    };
    if (path === "/performer/home") window.addEventListener("check-saved", refreshCheck);
    if (cacheable) window.addEventListener("workout-saved", load);
    return () => {
      request.current?.abort();
      window.removeEventListener("workout-saved", load);
      window.removeEventListener("check-saved", refreshCheck);
      document.removeEventListener("visibilitychange", refreshHome);
      window.removeEventListener("online", refreshHome);
    };
  }, [load]);
  return { data, error, reload: load, setData };
}

// ---------------------------------------------------------------- toast

let showToast: (msg: string) => void = () => {};
export const toast = (msg: string) => showToast(msg);

export function Toaster() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: number | undefined;
    showToast = (m) => {
      setMsg(m);
      clearTimeout(t);
      t = setTimeout(() => setMsg(null), 3000) as unknown as number;
    };
  }, []);
  return msg ? <div class="toast" role="status">{msg}</div> : null;
}

export function errorText(e: unknown) {
  return e instanceof ApiError || e instanceof Error ? e.message : "Noe gikk galt";
}

// ---------------------------------------------------------------- layout

export function Loading() {
  return <div class="spinner" role="status" aria-label="Laster" />;
}

export function Failed({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div class="screen">
      <div class="error">{error}</div>
      {retry && <button class="btn" onClick={retry}>Prøv igjen</button>}
    </div>
  );
}

export function Header({ title, sub, back }: { title: string; sub?: string; back?: string }) {
  return (
    <header class="header">
      {back && (
        <a class="icon-btn" href={back} aria-label="Tilbake">
          <Icon.back />
        </a>
      )}
      <div class="grow">
        <h1>{title}</h1>
        {sub && <p class="muted small" style={{ marginTop: "2px" }}>{sub}</p>}
      </div>
    </header>
  );
}

export interface NavItem {
  href: string;
  label: string;
  icon: () => preact.JSX.Element;
  badge?: number;
}

export function Nav({ items, current }: { items: NavItem[]; current: string }) {
  return (
    <nav class="nav" aria-label="Hovedmeny">
      {items.map((i) => (
        <a href={i.href} aria-current={current === i.href ? "page" : undefined}>
          <span class="ic">
            <i.icon />
            {!!i.badge && <span class="badge" aria-label={`${i.badge} nye`}>{i.badge}</span>}
          </span>
          {i.label}
        </a>
      ))}
    </nav>
  );
}

export const initial = (name: string) => (name.trim()[0] || "?").toUpperCase();
export const uker = (n: number) => `${n} ${n === 1 ? "uke" : "uker"}`;
export const okter = (n: number) => `${n} ${n === 1 ? "økt" : "økter"}`;

export const WEEKDAYS = ["Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag", "Søndag"];
export const WEEKDAYS_SHORT = ["M", "Ti", "O", "To", "F", "L", "S"];

export function when(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  const time = d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
  if (days < 1 && new Date().getDate() === d.getDate()) return `i dag kl. ${time}`;
  if (days < 2) return "i går";
  if (days < 7) return d.toLocaleDateString("nb-NO", { weekday: "long" });
  return d.toLocaleDateString("nb-NO", { day: "numeric", month: "long" });
}

// ---------------------------------------------------------------- photo picker

export function PhotoButton({
  photoId,
  onChange,
  onBusy,
  label = "Legg ved et bilde",
}: {
  photoId: number | null;
  onChange: (id: number | null) => void;
  onBusy: (busy: boolean) => void;
  label?: string;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const remove = () => {
    pending.current?.abort();
    pending.current = null;
    setPreview(null);
    onChange(null);
    onBusy(false);
  };

  const pick = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const controller = new AbortController();
    pending.current = controller;
    setPreview(URL.createObjectURL(file));
    onBusy(true);
    try {
      const id = await uploadPhoto(file, controller.signal);
      if (!controller.signal.aborted) onChange(id);
    } catch (err) {
      if (!controller.signal.aborted) toast(errorText(err));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setPreview(null);
        onBusy(false);
      }
    }
  };
  if (preview || photoId) {
    return (
      <div class="card flat row" style={{ padding: "4px" }}>
        <img class="photo-thumb" style={{ width: "54px", height: "54px" }} src={preview ?? `/api/photos/${photoId}`} alt="Vedlagt bilde" />
        <span class="grow" role="status">{preview ? "Laster opp …" : "Bilde lagt ved"}</span>
        <button class="btn ghost" onClick={remove}>Fjern</button>
      </div>
    );
  }
  return (
    <label class="btn dashed block">
      <Icon.camera />
      {label}
      <input type="file" accept="image/*" class="sr" onChange={pick} />
    </label>
  );
}

export interface Extra { activity: string; note: string; at: string; trainer: string | null }

export function ExtraHistory({ rows, mine }: { rows: Extra[]; mine?: boolean }) {
  return rows.length ? <details class="card">
    <summary>Siste ekstraøkter</summary>
    {rows.map(x => <p style={{marginTop: "12px"}}>
      <strong>{x.activity}</strong> · {when(x.at)}
      {x.note && <span style={{display:"block"}}>{x.note}</span>}
      {mine && <small class="muted" style={{display:"block"}}>{x.trainer ? "Delt med " + x.trainer : "Bare meg"}</small>}
    </p>)}
  </details> : null;
}

import type { Library } from "./exercises";

export function ExerciseField({ value, change, owner, ...props }: {
  owner: number; value: string; change: (name: string, item?: Library[number], old?: Library[number]) => void; id?: string; name?: string; required?: boolean;
  maxLength: number; inputRef?: import("preact").Ref<HTMLInputElement>;
}) {
  const [panel, show] = useState<{Panel: typeof import("./suggestions").Suggestions; library: Library; old?: Library[number]} | null>(null);
  const Panel = panel?.Panel;
  const { inputRef, ...attrs } = props;
  const close = () => show(null);
  return <div>
    <input {...attrs} class="input" ref={inputRef} value={value} autoComplete="off"
      placeholder="Navn eller muskel" aria-expanded={!!Panel}
      onFocus={async e => {
        const input = e.currentTarget;
        try {
          const { Suggestions, loadLibrary } = await import("./suggestions");
          const library = await loadLibrary();
          if (document.activeElement === input) show({ Panel: Suggestions, library, old: library.find(x => x.name === value) });
        } catch { /* Free entry still works without the library. */ }
      }}
      onKeyDown={e => { if (e.key === "Escape") close(); }}
      onInput={e => change(e.currentTarget.value)} />
    {Panel && <Panel owner={owner} library={panel.library} query={value} close={close} choose={item => { change(item.name, item, panel.old); close(); }} />}
  </div>;
}
