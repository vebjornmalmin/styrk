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
  back: () => <Svg stroke={2.4}><use href="#icon-back" /></Svg>,
  next: () => <Svg stroke={2.4}><use href="#icon-next" /></Svg>,
  home: () => <Svg><use href="#icon-home" /></Svg>,
  chart: () => <Svg><use href="#icon-chart" /></Svg>,
  bell: () => <Svg><use href="#icon-bell" /></Svg>,
  people: () => <Svg><use href="#icon-people" /></Svg>,
  shield: () => <Svg><use href="#icon-shield" /></Svg>,
  check: ({ size = 20 }: { size?: number }) => <Svg size={size} stroke={3}><use href="#icon-check" /></Svg>,
  play: () => <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>,
  flame: () => <Svg size={18}><use href="#icon-flame" /></Svg>,
  chat: ({ size = 18 }: { size?: number }) => <Svg size={size}><use href="#icon-chat" /></Svg>,
  heart: () => <Svg size={18}><use href="#icon-heart" /></Svg>,
  camera: () => <Svg size={20}><use href="#icon-camera" /></Svg>,
  copy: () => <Svg size={19}><use href="#icon-copy" /></Svg>,
  pencil: () => <Svg size={18}><use href="#icon-pencil" /></Svg>,
  plus: () => <Svg size={20} stroke={2.4}><use href="#icon-plus" /></Svg>,
  close: () => <Svg size={18} stroke={2.4}><use href="#icon-close" /></Svg>,
  send: () => <Svg size={20}><use href="#icon-send" /></Svg>,
  share: () => <Svg size={18}><use href="#icon-share" /></Svg>,
  trash: () => <Svg size={18}><use href="#icon-trash" /></Svg>,
  up: () => <Svg size={18} stroke={2.4}><use href="#icon-up" /></Svg>,
  down: () => <Svg size={18} stroke={2.4}><use href="#icon-down" /></Svg>,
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
