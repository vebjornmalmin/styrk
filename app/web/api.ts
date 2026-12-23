import type { Home } from "./performer";
import { osloToday, weekStart } from "../worker/week";

export class ApiError extends Error {
  declare status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const screens = new Map<string, unknown>();
let account: number | undefined;
let workoutRevision = 0;
let homeFetchedAt = 0;

export function freshHome() {
  const home = screens.get("/performer/home") as Home | undefined;
  return home && Date.now() - homeFetchedAt < 30000 && home.today === osloToday(new Date()).ymd;
}

export function transient(error: unknown) {
  return error instanceof ApiError && (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500);
}

const workoutKey = "styrk-current-session";
export interface SavedWorkout {
  userId: number;
  week: string;
  session: NonNullable<Home["session"]>;
  others: SavedWorkout["session"][];
}

interface Position { open: number; y: number }
export function positions(userId: number, week: string) {
  const scope = userId + ":" + week + ":";
  const rows: Record<number, Position> = {};
  try {
    const saved = JSON.parse(localStorage.getItem("styrk-position") || "null");
    if (saved?.scope === scope && saved.rows) return saved as { scope: string; rows: typeof rows };
    // Keep the previous single-workout bookmark on upgrade.
    if (saved?.key?.startsWith(scope)) rows[Number(saved.key.slice(scope.length))] = saved;
  } catch {}
  return { scope, rows };
}

export function savePosition(userId: number, week: string, id: number, value?: Position) {
  try {
    const saved = positions(userId, week);
    if (value) saved.rows[id] = value;
    else delete saved.rows[id];
    localStorage.setItem("styrk-position", JSON.stringify(saved));
  } catch {}
}

export function savedWorkout(): SavedWorkout | null {
  try {
    const saved = JSON.parse(localStorage.getItem(workoutKey) || "null");
    if (saved?.week === weekStart(new Date()) && saved.session) return {others: [], ...saved};
  } catch {}
  return null;
}

export let planStorageFailed = false;
function cachePlan(saved?: SavedWorkout) {
  planStorageFailed = false;
  try {
    if (saved) localStorage.setItem(workoutKey, JSON.stringify(saved));
    else localStorage.removeItem(workoutKey);
  } catch {
    planStorageFailed = true;
    // Never offer an outdated plan if the replacement did not fit.
    try { localStorage.removeItem(workoutKey); } catch {}
  }
}

export function checked(userId: number, week: string, id: number, done: boolean) {
  workoutRevision++;
  const saved = savedWorkout();
  if (saved?.userId === userId && saved.week === week) {
    const exercise = [saved.session, ...saved.others].flatMap(s => s.exercises).find(e => e.id === id);
    if (exercise) {
      exercise.done = done;
      cachePlan(saved);
    }
  }
  const home = screens.get("/performer/home") as Home | undefined;
  if (account !== userId || home?.stats.current !== week || !home.session) return;
  const mark = (session: NonNullable<Home["session"]>) => ({
    ...session, exercises: session.exercises.map((e) => e.id === id ? { ...e, done } : e),
  });
  screens.set("/performer/home", { ...home, session: mark(home.session), others: home.others.map(mark) });
  window.dispatchEvent(new Event("check-saved"));
}

async function call<T>(method: string, path: string, data?: unknown, raw?: Blob, signal?: AbortSignal): Promise<T> {
  const owner = account;
  const revision = workoutRevision;
  const timeout = raw ? undefined : AbortSignal.timeout(12000);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal: signal && timeout && AbortSignal.any ? AbortSignal.any([signal, timeout]) : signal ?? timeout,
      credentials: "same-origin",
      headers: {
        "X-Styrk": "1",
        ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(raw ? { "Content-Type": raw.type } : {}),
      },
      body: raw ?? (data !== undefined ? JSON.stringify(data) : undefined),
    });
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(0, "Fikk ikke kontakt. Sjekk nettet og prøv igjen.");
  }
  if (res.status === 401 || path === "/auth/logout") {
    account = undefined;
    screens.clear();
    localStorage.removeItem(workoutKey);
    localStorage.removeItem("styrk-position");
  }
  // Logged out somewhere else, or the person was removed: back to the login screen.
  if (res.status === 401 && path !== "/me") {
    location.reload();
    throw new ApiError(401, "Du må logge inn på nytt.");
  }
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    throw new ApiError(res.status, "Tjenesten svarer ikke akkurat nå. Prøv igjen om litt.");
  }
  if (res.redirected || !(res.headers.get("Content-Type") || "").includes("json")) {
    if (res.ok && res.headers.get("Content-Type")?.startsWith("image/")) return res as unknown as T;
    throw new ApiError(401, "Du må logge inn på nytt.");
  }
  const body = (await res.json()) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error || "Noe gikk galt");
  if (path === "/me") {
    const id = (body as { user?: { id: number } }).user?.id;
    if (account !== id) screens.clear();
    account = id;
    if (savedWorkout()?.userId !== id || !(body as { user?: { roles: string[] } }).user?.roles.includes("performer")) {
      localStorage.removeItem(workoutKey);
    }
  } else if (path === "/performer/home" && owner === account && revision === workoutRevision) {
    homeFetchedAt = Date.now();
    const home = body as Home;
    cachePlan(account && home.session ? { userId: account, week: home.stats.current, session: home.session, others: home.others } : undefined);
  } else if (method !== "GET" && !path.startsWith("/push") && path !== "/checkoffs" && path !== "/photos") {
    if (path === "/completions") {
      workoutRevision++;
      const finished = data as { userId: number; week: string; sessionId: number };
      const saved = savedWorkout();
      if (saved?.userId === finished.userId && saved.week === finished.week) {
        const session = [saved.session, ...saved.others].find(s => s.id === finished.sessionId);
        if (session) session.completedAt = new Date().toISOString();
        cachePlan(saved);
      }
      savePosition(finished.userId, finished.week, finished.sessionId);
    }
    screens.clear();
  }
  return body as T;
}

export const api = {
  async get<T>(path: string, signal?: AbortSignal) {
    try {
      return await call<T>("GET", path, undefined, undefined, signal);
    } catch (error) {
      if (!navigator.onLine || !transient(error) || (error instanceof ApiError && error.status === 429)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 650));
      signal?.throwIfAborted();
      if (!navigator.onLine) throw error;
      return call<T>("GET", path, undefined, undefined, signal);
    }
  },
  post: <T>(p: string, d: unknown = {}) => call<T>("POST", p, d),
  put: <T>(p: string, d: unknown) => call<T>("PUT", p, d),
  del: <T>(p: string) => call<T>("DELETE", p),
  upload: (blob: Blob, signal: AbortSignal) => call<{ id: number }>("POST", "/photos", undefined, blob, signal),
};

/** Shrinks a photo on the phone before upload. Re-encoding through a canvas also drops EXIF, GPS included. */
export async function preparePhoto(file: File, signal: AbortSignal): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  if (signal.aborted) bitmap.close();
  signal.throwIfAborted();
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.8, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    signal.throwIfAborted();
    if (blob && blob.size < 1_400_000) return blob;
  }
  throw new Error("Bildet er for stort");
}

export async function uploadPhoto(file: File, signal: AbortSignal): Promise<number> {
  return (await api.upload(await preparePhoto(file, signal), signal)).id;
}

export const photoUrl = (id: number) => `/api/photos/${id}`;
