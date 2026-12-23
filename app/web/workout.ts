import { useEffect, useState } from "preact/hooks";
import { api, ApiError, checked, transient } from "./api";
import { errorText, toast } from "./ui";

interface Finish {
  sessionId: number;
  photoId: number | null;
  deadline: number;
}
interface Changes {
  week: string;
  checks: Record<number, boolean>;
  finishes: Finish[];
}

// A failed write must not roll back more recent taps to the last disk snapshot.
const memory = new Map<string, string>();

export function useWorkout(userId?: number) {
  const key = `styrk-workout-${userId}`;
  const [changes, setChanges] = useState<Changes>();
  const [waiting, setWaiting] = useState(false);
  const [now, tick] = useState(Date.now);
  const [volatile, warn] = useState(false);

  function read(): Changes | undefined {
    try {
      const saved = JSON.parse(memory.get(key) ?? localStorage.getItem(key) ?? "null");
      if (saved) return {week: saved.week, checks: saved.checks, finishes: saved.finishes ?? (saved.finish ? [saved.finish] : [])};
    } catch {}
  }

  function update(next?: Changes) {
    const json = JSON.stringify(next ?? null);
    try {
      if (next) localStorage.setItem(key, json);
      else localStorage.removeItem(key);
      memory.delete(key);
    } catch {
      memory.set(key, json);
    }
    warn(!!next && memory.has(key));
    setChanges(next);
    tick(Date.now());
  }

  const deadline = changes?.finishes.find(f => f.deadline > now)?.deadline;
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setTimeout(() => tick(Date.now()), Math.max(1, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline, now]);

  useEffect(() => {
    if (!userId) return;
    let stopped = false;
    let sending = false;
    let timer: number;
    let retryDelay = 2000;
    async function flush() {
      if (stopped || sending) return;
      clearTimeout(timer);
      const current = read();
      update(current ?? undefined);
      if (!current) {
        setWaiting(false);
        return;
      }
      const [entry] = Object.entries(current.checks);
      const finish = current.finishes[0];
      if (!entry && !finish) {
        setWaiting(false);
        return update();
      }
      if (finish && finish.deadline > Date.now() && (!entry || !navigator.onLine)) {
        setWaiting(!navigator.onLine);
        timer = window.setTimeout(flush, finish.deadline - Date.now());
        return;
      }
      if (!navigator.onLine) {
        setWaiting(true);
        return;
      }
      function removeFinish() {
        const latest = read();
        if (latest && latest.week === scope.week && latest.finishes[0]?.sessionId === finish.sessionId) {
          latest.finishes.shift();
          update(latest);
        }
      }
      sending = true;
      const scope = { week: current.week, userId };
      try {
        if (entry) {
          const [id, done] = entry;
          let removed = false;
          try {
            await api.post("/checkoffs", { ...scope, exerciseId: Number(id), done });
          } catch (error) {
            // An instructor may have removed just this exercise while the phone was offline.
            if (!(error instanceof ApiError && error.status === 404)) throw error;
            removed = true;
            window.dispatchEvent(new Event("workout-saved"));
            toast("En øvelse er fjernet fra økta.");
          }
          const latest = read();
          if (latest?.week === current.week && latest.checks[+id] === done) {
            if (!removed) checked(userId!, current.week, +id, done);
            delete latest.checks[+id];
            update(latest);
          }
        } else if (finish) {
          const result = await api.post<{ leveledUp: unknown }>("/completions", { ...scope, ...finish });
          removeFinish();
          const [path, query] = location.hash.split("?");
          const selected = new URLSearchParams(query).get("session");
          if (!stopped && path === "#/p/session" && (!selected || Number(selected) === finish.sessionId)) {
            if (result.leveledUp) sessionStorage.setItem("styrk-level", JSON.stringify(result.leveledUp));
            location.hash = result.leveledUp ? "#/p/level" : "#/p";
          } else if (!stopped) window.dispatchEvent(new Event("workout-saved"));
        }
        if (retryDelay > 2000 && entry && !Object.keys(read()?.checks ?? {}).length) toast("Endringene er lagret");
        retryDelay = 2000;
        setWaiting(false);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return;
        if (error instanceof ApiError && !transient(error)) {
          const latest = read();
          if (entry && latest?.week === current.week && latest.checks[+entry[0]] === entry[1]) {
            delete latest.checks[+entry[0]];
            update(latest);
          } else if (!entry && finish) removeFinish();
          setWaiting(false);
          toast(errorText(error));
          window.dispatchEvent(new Event("workout-saved"));
          timer = window.setTimeout(flush, 0);
          return;
        }
        setWaiting(true);
        if (error instanceof ApiError && error.status === 429) retryDelay = 30000;
        if (!stopped && navigator.onLine) timer = window.setTimeout(flush, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30000);
        return;
      } finally {
        sending = false;
      }
      void flush();
    }

    const wake = () => { void flush(); };
    window.addEventListener("offline", wake);
    window.addEventListener("online", wake);
    window.addEventListener("workout-change", wake);
    document.addEventListener("visibilitychange", wake);
    void flush();
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener("offline", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("workout-change", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [userId]);

  function change(week: string, apply: (value: Changes) => void) {
    const saved = read();
    const next: Changes = saved?.week === week ? saved : { week, checks: {}, finishes: [] };
    apply(next);
    update(next);
    window.dispatchEvent(new Event("workout-change"));
  }
  function undo(week: string, id: number) {
    change(week, draft => {
      draft.finishes = draft.finishes.filter(f => f.sessionId !== id || f.deadline <= Date.now());
    });
  }
  return { changes, waiting, now, volatile, undo, change };
}
