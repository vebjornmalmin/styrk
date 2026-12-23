import { levelGoal, type Step } from "./levels";
import type { useWorkout } from "./workout";
import { api, positions, savePosition, planStorageFailed, type SavedWorkout } from "./api";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ExerciseField, ExtraHistory, type Extra, toast, errorText, Failed, Header, Icon, Loading, okter, PhotoButton, uker, useData, when, WEEKDAYS, WEEKDAYS_SHORT } from "./ui";
import { InstallCard, PushCard } from "./notify";

function levelInfo(s: Stats) {
  const goal = levelGoal(s.levelPlan, s.level);
  const step = s.levelPlan[s.level-1];
  const left = (goal || s.weeksPerLevel) - s.progress;
  const title = <>
    <strong>Nivå {s.level}{step?.name && " · " + step.name}</strong>
    {step?.description && <p>{step.description}</p>}
  </>;
  return {goal, left, title};
}

interface Stats {
  levelPlan: Step[];
  target: number;
  cumulative: boolean;
  current: string;
  doneThisWeek: boolean;
  streak: number;
  level: number;
  progress: number;
  weeksPerLevel: number;
  totalSessions: number;
  firstWeek: string;
  weeks: { weekStart: string; weekNumber: number; done: boolean; current: boolean }[];
}

function encouragement(s: Stats) {
  if (!s.doneThisWeek) return s.streak ? "Nå ukemålet for å fortsette rekka." : "Hver økt teller.";
  if (s.totalSessions === 1) return "Første økt i boks!";
  if (s.streak === 1) return "Ukemålet er nådd!";
  if (s.totalSessions % 10 === 0) return `${s.totalSessions} økter gjennomført!`;
  return `${uker(s.streak)} på rad. Bra jobba!`;
}

export interface Home {
  nextWeek: string;
  nextTarget: number;
  next: {name:string; day:number; exercises:string[]}[];
  name: string;
  today: string;
  todayWeekday: number;
  weekNumber: number;
  daysLeft: number;
  trainers: {id: number; name: string}[];
  others: NonNullable<Home["session"]>[];
  session: {
    completedAt: string | null;
    id: number;
    name: string;
    suggestedWeekday: number;
    exercises: { id: number; name: string; dose: string; weight: string; howTo: string; done: boolean }[];
  } | null;
  completedAt: string | null;
  stats: Stats;
  latestMessage: { id: number; read: boolean; text: string; photoId: number | null; createdAt: string; from: string } | null;
  unread: number;
}

const longDate = (ymd: string) =>
  new Date(ymd + "T12:00:00Z").toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });

function dayHint(h: Home): string {
  const s = h.session!;
  if (h.daysLeft === 0) return "Siste dag for ukens økt. Du rekker det!";
  const day = s.suggestedWeekday === h.todayWeekday ? "i dag" : WEEKDAYS[s.suggestedWeekday].toLowerCase();
  return `Foreslått ${day}. Du har til og med søndag.`;
}

function readPosition(userId: number, week: string, session: NonNullable<Home["session"]>) {
  const saved = positions(userId, week).rows[session.id];
  if (!saved || !Number.isFinite(saved.y)) return null;
  if (saved.open !== -1 && !session.exercises.some(e => e.id === saved.open)) return null;
  return saved;
}

export function PerformerHome({ workout, userId, vapidKey, onUnread }: {
  workout: ReturnType<typeof useWorkout>;
  userId: number;
  vapidKey: string | null;
  onUnread: (count: number) => void;
}) {
  const { data: h, error, reload } = useData<Home>("/performer/home");
  useEffect(() => {
    if (h) onUnread(h.unread);
  }, [h?.unread, onUnread]);
  if (error) return <Failed error={error} retry={reload} />;
  if (!h) return <Loading />;
  const s = h.stats;
  const multi = h.others.length > 0;
  const link = multi ? "#/p/session?session=" + h.session?.id : "#/p/session";
  const { goal, left, title } = levelInfo(s);
  const date = longDate(h.today);
  const pending = workout.changes?.week === s.current ? workout.changes : undefined;
  const count = (x: NonNullable<Home["session"]>) => x.exercises.filter(e => pending?.checks[e.id] ?? e.done).length;
  const checked = h.session && count(h.session);
  const started = h.session && (checked || readPosition(userId, s.current, h.session));
  const finishing = pending?.finishes ?? [];
  return (
    <div class="screen">
      <div class="row" style={{ alignItems: "flex-start" }}>
        <div class="grow">
          <p class="date">{date[0].toUpperCase() + date.slice(1)}</p>
          <h1 class="title" style={{ marginTop: "4px" }}>Hei, {h.name}!</h1>
        </div>
        {s.streak > 0 && (
          <span class="pill" style={{ marginTop: "4px" }}>
            <Icon.flame /> {uker(s.streak)}
          </span>
        )}
      </div>

      {h.session && planStorageFailed && <p role="alert">Ukeplanen kunne ikke lagres for bruk uten nett. Sjekk ledig plass.</p>}
      {workout.volatile && <p role="alert">Ikke lagret på telefonen. Hold appen åpen til endringene er sendt.</p>}
      {finishing.map(f => <section key={f.sessionId} class="card stack" role="status">
        <p>{[h.session, ...h.others].find(x => x?.id === f.sessionId)?.name} · {workout.waiting ? "Venter på nett" : "Fullfører …"}</p>
        {f.deadline > workout.now && <button class="btn" onClick={() => workout.undo(s.current, f.sessionId)}>Angre fullføring</button>}
      </section>)}
      <section class="card teal stack" style={{ gap: "8px" }}>
        <div class="stripe"><span /><span /><span /></div>
        {!h.session ? (
          <>
            <p class="label">Ukens økt</p>
            <h2 style={{ fontSize: "1.75rem" }}>Snart klar</h2>
            <p class="muted">Instruktøren din setter opp økta di. Du får et varsel når den er klar.</p>
          </>
        ) : h.completedAt ? (
          <>
            <p class="label">Uke {h.weekNumber}</p>
            <h2 style={{ fontSize: "1.875rem" }}>{encouragement(s)}</h2>
            <p class="muted">{multi ? "Alle øktene er gjort" : "Gjennomført " + when(h.completedAt)}. Neste økt kommer på mandag.</p>
            <a class="btn on-teal" href={multi ? "#/p/progress" : link}>{multi ? "Se fremgangen din" : "Se økta"}</a>
          </>
        ) : (
          <>
            <p class="label">{s.doneThisWeek ? "Ukemål nådd · Valgfri økt" : multi ? `${h.others.filter(x => x.completedAt).length} av ${h.others.length + 1} økter gjort` : `Uke ${h.weekNumber}`}</p>
            <h2 style={{ fontSize: "2.125rem" }}>{h.session.name}</h2>
            <p class="muted">{checked ? checked + " av " : ""}{h.session.exercises.length} {h.session.exercises.length === 1 ? "øvelse" : "øvelser"}{checked ? " gjort" : ""}</p>
            <div class="days" aria-label={`Foreslått dag: ${WEEKDAYS[h.session.suggestedWeekday]}`}>
              {WEEKDAYS_SHORT.map((d, i) => (
                <div class={`${i === h.session!.suggestedWeekday ? "suggested" : ""} ${i === h.todayWeekday ? "today" : ""}`}>{d}</div>
              ))}
            </div>
            {!s.doneThisWeek && <p>{dayHint(h)}</p>}
            <a class="btn yellow big" href={link} style={{ marginTop: "6px" }}>
              <Icon.play /> {finishing.some(f => f.sessionId === h.session?.id) ? "Se økta" : started ? "Fortsett økta" : "Start økta"}
            </a>
          </>
        )}
      </section>

      {multi && <section class="stack">
        <p class="label">Ukeplan</p>
        {[h.session!, ...h.others].sort((a,b) => a.suggestedWeekday - b.suggestedWeekday).map(x =>
          <a class="btn" href={"#/p/session?session=" + x.id}>
            {x.completedAt && <Icon.check />}
            <span>{WEEKDAYS[x.suggestedWeekday]} · {x.name}
              <span class="small" style={{display:"block", fontWeight:500}}>{x.completedAt ? "Gjennomført" : finishing.some(f => f.sessionId === x.id) ? "Fullfører …" : `${count(x)} av ${x.exercises.length} huket av`}</span>
            </span>
          </a>)}
      </section>}
      {!!h.next.length && <details class="card">
        <summary>Neste uke · {longDate(h.nextWeek)}</summary>
        <p class="small">Ukemål: {okter(h.nextTarget)}. Åpner mandag.</p>
        {h.next.map(x => <details>
          <summary>{WEEKDAYS[x.day]} · {x.name}</summary>
          {x.exercises.map(e => <p class="small">{e}</p>)}
        </details>)}
      </details>}
      {h.latestMessage && (
        <details class="card bubble message" key={h.latestMessage.id} open={!h.latestMessage.read}>
          <summary>Fra {h.latestMessage.from} · {when(h.latestMessage.createdAt)}</summary>
          <p>«{h.latestMessage.text}»</p>
          {h.latestMessage.photoId && (
            <img class="photo-big" loading="lazy" src={`/api/photos/${h.latestMessage.photoId}`} alt="Bilde fra instruktøren" />
          )}
        </details>
      )}

      {h.session && (
        <section class="card stack">
          <div class="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h2 style={{ fontSize: "1.125rem" }}>
              {`Mot nivå ${s.level + 1}`}
            </h2>
            <span class="muted small">{goal ? okter(left) : uker(left)} igjen</span>
          </div>
          {goal ? <>
            {title}
            <progress aria-label="Fullførte økter på nivået" style={{width:"100%"}} value={s.progress} max={goal} />
          </> : <div class="segments" style={{ gridTemplateColumns: `repeat(${s.weeksPerLevel}, minmax(0, 1fr))` }} role="img" aria-label={`${s.progress} av ${s.weeksPerLevel} uker`}>
            {Array.from({ length: s.weeksPerLevel }, (_, i) => (
              <div class={i < s.progress ? "on" : i === s.progress ? "next" : ""} />
            ))}
          </div>}
          {!h.completedAt && <p class="muted small">{s.doneThisWeek ? "Ukemålet er nådd!" : "Ukemål: " + okter(s.target)}</p>}
        </section>
      )}

      <ExtraLog owner={userId} trainers={h.trainers} />
      <PushCard vapidKey={vapidKey} text="Få en påminnelse på foreslått treningsdag og beskjed når instruktøren skriver til deg." />
      <InstallCard />
    </div>
  );
}

function ExtraLog({ owner, trainers }: { owner: number; trainers: Home["trainers"] }) {
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState("");
  return <details class="card">
    <summary>Logg ekstraøkt</summary>
    <form class="stack" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      try {
        await api.post("/performer/extra", Object.fromEntries(new FormData(event.currentTarget)));
        toast("Ekstraøkt lagret");
        location.hash = "#/p/progress";
      } catch (e) { toast(errorText(e)); }
      finally { setBusy(false); }
    }}>
      <div><label for="activity">Hva gjorde du?</label>
        <ExerciseField owner={owner} id="activity" name="activity" required maxLength={80} value={activity} change={setActivity} />
      </div>
      <label>Notat (valgfritt)<textarea class="input" name="note" rows={2} maxLength={240} /></label>
      <label>Del økt og notat<select name="trainer" class="input">
        <option value="">Bare meg</option>
        {trainers.map(t => <option value={t.id}>Varsle {t.name}</option>)}
      </select></label>
      <p class="small">Vises i fremgangen din. Endrer ikke ukemålet.</p>
      <button class="btn primary" disabled={busy}>Lagre ekstraøkt</button>
    </form>
  </details>;
}

// Only illustrate exact matches so a variation never gets the wrong movement.
const movements = new Map([
  ["knebøy", { head: [100, 23], pose: "M100 34L88 56 116 56 110 82H124M100 37H134" }],
  ["utfall", { head: [102, 21], pose: "M102 32V55H130V82H142M102 55L92 78 66 78 66 83M102 36L115 49 102 54" }],
  ["tåhev", { head: [110, 10], pose: "M110 21V48L110 75 123 82M110 25L117 49" }],
]);

function Movement({ name }: { name: string }) {
  const movement = movements.get(name.trim().toLowerCase());
  if (!movement) return null;
  return (
    <div class="movement">
      <svg width="144" viewBox="0 0 160 90" role="img" aria-label={`${name}, start og sluttstilling`}>
        <g stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <path d="M23 27V53L23 82H36M23 31L30 55" />
          <path d="M43 44H59M53 38L59 44 53 50" stroke-width="3" />
          <path d={movement.pose} />
        </g>
        <circle cx="23" cy="16" r="8" fill="var(--tomato)" />
        <circle cx={movement.head[0]} cy={movement.head[1]} r="8" fill="var(--tomato)" />
      </svg>
    </div>
  );
}

function useScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || !navigator.wakeLock) return;
    let stopped = false;
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.hidden || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped || document.hidden) await next.release();
        else lock = next;
      } catch {
        // Power saving mode can prevent wake locks.
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}

export function PerformerSession({ workout, offline, userId, selected }: { selected?: number; userId: number; workout: ReturnType<typeof useWorkout>; offline?: SavedWorkout }) {
  const { data, error, reload } = useData<Home>(offline ? null : "/performer/home");
  const [open, setOpen] = useState<number | null>(null);
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const plan = offline ?? data;
  const chosen = selected && plan ? [plan.session, ...plan.others].find(x => x?.id === selected) : plan?.session;
  const h = plan && { session: chosen, stats: offline ? { current: offline.week } : data!.stats, completedAt: chosen?.completedAt };
  useScreenAwake(!!h?.session && !h.completedAt);
  const session = h?.session;
  const positionKey = session && h && !h.completedAt ? h.stats.current + ":" + session.id : null;
  useLayoutEffect(() => {
    if (!positionKey || !session) return;
    const saved = readPosition(userId, h!.stats.current, session);
    if (!saved) return;
    setOpen(saved.open);
    const frame = requestAnimationFrame(() => window.scrollTo(0, saved.y));
    return () => cancelAnimationFrame(frame);
  }, [positionKey]);
  const week = h?.stats.current;
  const changes = workout.changes?.week === week ? workout.changes : undefined;
  const exercises = session?.exercises.map((e) => ({ ...e, done: changes?.checks[e.id] ?? e.done })) ?? [];
  const openId = open ?? (h?.completedAt ? null : exercises.find((e) => !e.done)?.id ?? null);

  useEffect(() => {
    if (!positionKey) return;
    let width = window.innerWidth;
    let anchor: Element | undefined;
    let offset = 0;
    let y = window.scrollY;
    let timer: number;
    const save = () => {
      // Measure only after scrolling settles, keeping the same row through reflow.
      const rows = Array.from(list.current?.querySelectorAll(".ex") ?? []);
      anchor = y > 0 ? rows.find((row) => row.getBoundingClientRect().bottom > 0) : undefined;
      offset = anchor?.getBoundingClientRect().top ?? 0;
      savePosition(userId, week!, session!.id, { open: openId ?? -1, y });
    };
    const track = () => {
      y = window.scrollY;
      clearTimeout(timer);
      timer = window.setTimeout(save, 150);
    };
    const resize = () => {
      if (width === window.innerWidth) return;
      width = window.innerWidth;
      if (anchor?.isConnected) window.scrollBy(0, anchor.getBoundingClientRect().top - offset);
      track();
    };
    save();
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", track);
    window.addEventListener("pagehide", save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", track);
      window.removeEventListener("pagehide", save);
    };
  }, [positionKey, openId]);

  if (error) return <Failed error={error} retry={reload} />;
  if (!h || !week) return <Loading />;
  if (!h.session) {
    location.hash = "#/p";
    return null;
  }
  const queued = changes?.finishes.find(f => f.sessionId === session?.id);
  const busy = !!queued;
  const doneCount = exercises.filter((e) => e.done).length;

  const toggle = (id: number, done: boolean) => {
    workout.change(week, (draft) => { draft.checks[id] = done; });

    if (done && openId === id) {
      const index = exercises.findIndex((e) => e.id === id);
      const next = exercises.slice(index + 1).find((e) => !e.done) ?? exercises.slice(0, index).find((e) => !e.done);
      setOpen(next?.id ?? null);
      requestAnimationFrame(() => {
        const target = list.current?.querySelector(next ? ".ex.open" : ".finish");
        target?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      });
    }
  };

  const finish = () => workout.change(week, (draft) => {
    if (!draft.finishes.some(f => f.sessionId === session!.id)) draft.finishes.push({ sessionId: session!.id, photoId, deadline: Date.now() + 5000 });
  });

  return (
    <div ref={list} class="screen workout" style={{ gap: "10px" }}>
      {offline && <p role="status">Uten nett · Viser lagret ukeplan.</p>}
      {offline && offline.others.length > 0 && <label>Ukeplan
        <select class="input" value={session!.id} onChange={e => location.hash = "#/p/session?session=" + e.currentTarget.value}>
          {[offline.session, ...offline.others].map(x => <option value={x.id}>{x.name}{x.completedAt ? " · Gjort" : changes?.finishes.some(f => f.sessionId === x.id) ? " · Venter på nett" : ""}</option>)}
        </select>
      </label>}
      <Header title={h.session.name} back={offline ? undefined : "#/p"} sub={`${doneCount} av ${exercises.length} huket av`} />
      {!h.completedAt && <p class="muted">Huk av underveis hvis du vil.</p>}
      {exercises.map((e) => {
        const isOpen = e.id === openId;
        return (
          <div class={`ex ${isOpen ? "open" : ""}`}>
            <button class="check" aria-pressed={e.done} aria-label={e.done ? `${e.name} gjort` : `Merk ${e.name} som gjort`} disabled={!!h.completedAt || busy} onClick={() => toggle(e.id, !e.done)}>
              {e.done && <Icon.check />}
            </button>
            <button class="grow" style={{ display: "flex", alignItems: "center", gap: "6px", background: "none", border: 0, textAlign: "left", padding: "6px 0", cursor: "pointer" }} onClick={() => setOpen(isOpen ? -1 : e.id)} aria-expanded={isOpen}>
              <span class="grow">
                <span style={{ display: "block", fontWeight: isOpen ? 400 : 700, fontSize: isOpen ? "1.375rem" : "1.0625rem", fontFamily: isOpen ? "var(--slab)" : undefined }}>{e.name}</span>
                <span class="muted small">{[e.dose, e.weight].filter(Boolean).join(" · ")}</span>
              </span>
              {(e.howTo || movements.has(e.name.trim().toLowerCase())) && <Icon.down />}
            </button>
            {isOpen && <Movement name={e.name} />}
            {isOpen && e.howTo && <p class="how">{e.howTo}</p>}
          </div>
        );
      })}
      {h.completedAt ? (
        <div class="card teal center" style={{ marginTop: "auto" }}>
          <p style={{ fontWeight: 700 }}>Gjennomført {when(h.completedAt)}.</p>
        </div>
      ) : (
        <>
          <div class="stack" style={{ marginTop: "auto" }}>
            {!busy && !offline && <PhotoButton onBusy={setUploading} photoId={photoId} onChange={setPhotoId} label="Legg til et bilde fra økta" />}
          </div>
          <div class="finish-bar">
            <div class="meter" role="status">
              <progress aria-label="Øvelser huket av" max={exercises.length || 1} value={doneCount} />
              {doneCount} av {exercises.length}
            </div>
            {workout.volatile ? <p role="alert">Ikke lagret på telefonen. Hold appen åpen til endringene er sendt.</p> : workout.waiting && <p role="status">Lagret på telefonen. {navigator.onLine ? "Prøver å synkronisere igjen …" : "Venter på nett."}</p>}
            {queued && queued.deadline > workout.now ? (
              <button class="btn big block" onClick={() => workout.undo(week, session!.id)}>
                Angre fullføring
              </button>
            ) : (
              <button class="btn primary big block finish" onClick={finish} disabled={busy || uploading}>
                <Icon.check /> {busy ? (workout.waiting ? "Venter på nett" : "Lagrer …") : "Fullfør økt"}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function LevelUp() {
  const raw = sessionStorage.getItem("styrk-level");
  const lvl = raw ? (JSON.parse(raw) as { level: number; streak: number }) : null;
  if (!lvl) {
    location.hash = "#/p";
    return null;
  }
  return (
    <div class="celebrate">
      <div class="medal" role="img" aria-label={`Nivå ${lvl.level}`}>
        <span class="label" style={{ color: "var(--ink)" }}>Nivå</span>
        <span class="big">{lvl.level}</span>

      </div>
      <div class="center stack" style={{ gap: "6px" }}>
        <h1 style={{ fontSize: "2.125rem", marginTop: "6px" }}>Du er på nivå {lvl.level}!</h1>
        <p style={{ fontSize: "1.0625rem", lineHeight: 1.4 }}>Du nådde målet for neste nivå. Bra jobbet!</p>
      </div>
      <a
        class="btn yellow big block"
        style={{ marginTop: "auto", boxShadow: "5px 5px 0 var(--ink)" }}
        href="#/p"
        onClick={() => sessionStorage.removeItem("styrk-level")}
      >
        Tilbake til start
      </a>
    </div>
  );
}

export function PerformerProgress() {
  const { data, error, reload } = useData<{ extraCount: number; extras: Extra[]; stats: Stats; ready: boolean; plan: {id:number; name:string; done:number}[] }>("/performer/progress");
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const s = data.stats;
  if (!s.totalSessions && !data.extraCount) return (
    <div class="screen">
      <h1 class="title">Fremgangen din</h1>
      <ExtraHistory rows={data.extras} mine />
      <section class="card teal stack">
        <h2>Første planlagte økt</h2>
        <p>{data.ready ? "Etter første økt kan du følge fremgangen din her." : "Instruktøren din lager økta. Du får beskjed når den er klar."}</p>
        <a class="btn on-teal" href={data.ready ? "#/p/session" : "#/p"}>{data.ready ? "Se økta" : "Til forsiden"}</a>
      </section>
    </div>
  );
  const shown = [s.level, s.level + 1, s.level + 2].map((l, i) => ({ l, got: i === 0 }));
  const { goal, left, title } = levelInfo(s);
  const weeks = s.weeks.filter((w) => w.weekStart >= s.firstWeek);
  const doneWeeks = weeks.filter((w) => w.done).length;
  const next = data.plan.find(x => !x.done);
  const finished = data.plan.filter(x => x.done).length;
  return (
    <div class="screen">
      <h1 class="title">Fremgangen din</h1>
      <section class="card teal row" style={{ gap: "16px", flexWrap: "wrap" }}>
        <span style={{ fontFamily: "var(--slab)", fontSize: "3.5rem", lineHeight: 1, color: "var(--mustard)" }}>{s.streak}</span>
        <div style={{flex: "1 1 8rem"}}>
          <p style={{ fontFamily: "var(--slab)", fontSize: "1.25rem" }}>{s.streak === 1 ? "uke" : "uker"} på rad</p>
          <p class="muted" style={{ marginTop: "2px" }}>
            {encouragement(s)}
          </p>
          <p class="small" style={{marginTop:"6px"}}>{okter(s.totalSessions + data.extraCount)} totalt</p>
        </div>
      </section>
      {data.ready && <section class="card stack">
        <div class="row" style={{justifyContent:"space-between", flexWrap:"wrap"}}>
          <h2 style={{fontSize:"1.125rem"}}>Uke {weeks.at(-1)?.weekNumber}</h2>
          <span>{finished} av {okter(data.plan.length)} gjort</span>
        </div>
        <div class="segments" style={{gridTemplateColumns:`repeat(${data.plan.length}, 1fr)`}} aria-hidden="true">
          {data.plan.map((_, i) => <div class={i < finished ? "on" : ""} />)}
        </div>
        <p>{s.doneThisWeek ? "Ukemålet er nådd!" : "Ukemål: " + okter(s.target)}</p>
        {next && <a class="btn" href={"#/p/session?session=" + next.id}><Icon.play />Neste økt · {next.name}</a>}
      </section>}
      {data.extraCount > 0 && <div class="stack">
        <p class="small center">{s.totalSessions} fra planen · {data.extraCount} utenom planen</p>
        <ExtraHistory rows={data.extras} mine />
      </div>}
      {weeks.length > 1 && <section class="card stack">
        <div class="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
          <h2 style={{ fontSize: "1.125rem" }}>Siste {uker(weeks.length)}</h2>
          <span class="muted small">Ukemål nådd {doneWeeks} av {weeks.length}</span>
        </div>
        <div class="weeks">
          {weeks.map((w) => (
            <div>
              <div class={`box ${w.done ? "done" : w.current ? "current" : ""}`} role="img" aria-label={`Uke ${w.weekNumber}: ${w.done ? "ukemål nådd" : w.current ? "denne uka, mål ikke nådd ennå" : "ukemål ikke nådd"}`} style={{ marginBottom: "4px" }}>
                {w.done && <Icon.check size={14} />}
              </div>
              <span style={w.current ? { color: "var(--ink)", fontWeight: 700 } : {}}>{w.weekNumber}</span>
            </div>
          ))}
        </div>
      </section>}
      <section class="card stack">
        <h2 style={{ fontSize: "1.125rem" }}>Nivåene dine</h2>
        <div class="levels">
          {shown.map(({ l, got }, i) => (
            <div>
              <div class={`lvl ${got ? "got" : ""}`} role="img" aria-label={`Nivå ${l}${got ? ", oppnådd" : ""}`}>{l}</div>
              <span class="small" style={{ fontWeight: 700 }}>
                {got ? "Oppnådd" : i === 1 ? `${goal ? okter(left) : uker(left)} igjen` : `om ${goal ? okter(left + levelGoal(s.levelPlan, s.level+1)) : uker(left + s.weeksPerLevel)}`}
              </span>
            </div>
          ))}
        </div>
        {goal ? <>
          {title}
          <p>{s.progress} av {okter(goal)} fullført</p>
          {s.levelPlan.slice(s.level).map((next, i) => <p class="small">
            <strong>Nivå {s.level+i+1}{next.name && " · " + next.name}</strong> · {okter(next.sessions)}
            {next.description && <><br />{next.description}</>}
          </p>)}
        </> : <p class="muted small">Nå ukemålet {uker(s.weeksPerLevel)} {s.cumulative ? "til sammen" : "på rad"} for å gå opp ett nivå.</p>}
      </section>
    </div>
  );
}
