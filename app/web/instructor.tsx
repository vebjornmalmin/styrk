import { LevelEditor, levelGoal, type Step } from "./levels";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api, ApiError } from "./api";
import { ExerciseField, ExtraHistory, type Extra, errorText, Failed, Header, Icon, initial, Loading, PhotoButton, toast, okter, uker, useData, when, WEEKDAYS, WEEKDAYS_SHORT } from "./ui";
import { InstallCard, PushCard } from "./notify";

interface OverviewPerformer {
  planning:boolean;
  unanswered: number;
  planned: number;
  finished: number;
  id: number;
  name: string;
  streak: number;
  level: number;
  doneThisWeek: boolean;
  completion: { id: number; at: string; photoId: number | null; reactions: number } | null;
  needsSetup: boolean;
}

export function Overview({ vapidKey, scroll, filter, setFilter }: { filter: string; setFilter: (value: string) => void; vapidKey: string | null; scroll: { current: number } }) {
  const { data, error, reload } = useData<{ weekNumber: number; performers: OverviewPerformer[] }>("/instructor/overview");
  useLayoutEffect(() => {
    if (!data) return;
    window.scrollTo(0, scroll.current);
    const remember = () => { scroll.current = window.scrollY; };
    window.addEventListener("scroll", remember);
    return () => window.removeEventListener("scroll", remember);
  }, [!!data, scroll]);
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const active = data.performers.filter((p) => !p.needsSetup && !p.planning);
  const done = active.filter((p) => p.doneThisWeek).length;
  const total = active.length;
  const groups: Record<string, [string, OverviewPerformer[]]> = {
    all: ["Alle deltakere", data.performers],
    setup: ["Mangler plan", data.performers.filter(p => p.needsSetup)],
    pending: ["Ikke i mål", active.filter(p => !p.doneThisWeek)],
    react: ["Uten reaksjon", active.filter(p => p.unanswered > 0)],
    done: ["I mål", active.filter(p => p.doneThisWeek)],
  };
  const visible = groups[filter][1];
  return (
    <div class="screen">
      <div>
        <p class="date">Uke {data.weekNumber}</p>
        <h1 class="title" style={{ marginTop: "4px" }}>Deltakerne dine</h1>
      </div>

      {total > 0 ? (
        <section class="card teal row" style={{ gap: "14px", flexWrap: "wrap" }}>
          <span style={{ whiteSpace: "nowrap", fontFamily: "var(--slab)", fontSize: "2.75rem", lineHeight: 1, color: "var(--mustard)" }}>{done}/{total}</span>
          <p style={{ flex: "1 1 9rem", fontSize: "1.0625rem", lineHeight: 1.35 }}>med treningsplan har nådd ukemålet.</p>
        </section>
      ) : data.performers.length ? (
        <section class="card teal stack">
          <h2>Første økt</h2>
          <p>Velg en deltaker for å sette opp den første økta.</p>
        </section>
      ) : (
        <section class="card teal stack">
          <h2 style={{ fontSize: "1.375rem" }}>Velkommen!</h2>
          <p>Lag en plan nå og inviter når du er klar.</p>
        </section>
      )}

      {data.performers.length > 1 && <select class="input" aria-label="Vis deltakere" value={filter} onChange={e => setFilter(e.currentTarget.value)}>
        {Object.entries(groups).map(([id, [label, people]]) =>
          <option value={id}>{label} ({people.length})</option>)}
      </select>}
      {!visible.length && data.performers.length > 0 && <button class="btn" onClick={() => setFilter("all")}>Ingen treff · Vis alle</button>}
      {visible.map((p) => (
        <a key={p.id} class="card stack" href={p.needsSetup ? `#/i/p/${p.id}/edit` : `#/i/p/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}>
          <div class="row">
            <span class="avatar" style={p.doneThisWeek ? {} : { background: "var(--paper)" }}>{initial(p.name)}</span>
            <div class="grow">
              <p style={{ fontFamily: "var(--slab)", fontSize: "1.25rem" }}>{p.name}</p>
              {!p.planning && !p.needsSetup && <p class="muted small">{p.planned > 1 && `${p.finished}/${p.planned} økter · `}{uker(p.streak)} på rad · nivå {p.level}</p>}
            </div>
            <Icon.next />
          </div>
          {p.needsSetup ? (
            <div class="card flat dashed small" style={{ padding: "8px 12px", fontWeight: 600 }}>Sett opp ukens økt for {p.name}</div>
          ) : p.planning ? <strong>Under planlegging</strong> : p.completion ? (
            <div class="row" style={{ background: p.unanswered ? "var(--tomato)" : "var(--teal)", color: "var(--card)", border: "2px solid var(--ink)", borderRadius: "10px", padding: "8px 12px", fontWeight: 600 }}>
              <Icon.check size={18} />
              <span class="grow">{p.unanswered ? `${p.unanswered} ${p.unanswered === 1 ? "økt" : "økter"} uten reaksjon` : "Gjort " + when(p.completion.at)}</span>
            </div>
          ) : (
            <div class="card flat dashed small muted" style={{ padding: "8px 12px", borderColor: "var(--line)" }}>Ikke gjort ennå denne uka</div>
          )}
        </a>
      ))}

      <div class="grid2">
        <a class="btn dashed" href="#/i/message" style={{ fontSize: "1rem" }}><Icon.chat /> Melding</a>
        <a class="btn dashed" href="#/i/invite" style={{ fontSize: "1rem" }}><Icon.plus /> Legg til</a>
      </div>
      <PushCard vapidKey={vapidKey} text="Få beskjed når noen har trent." />
      <InstallCard />
    </div>
  );
}

interface Detail {
  planning:boolean;
  goal: {revision:number; target:number|null; weeks:number; cumulative:number};
  nextWeek: string;
  upcoming: {id: number; name: string; day: number; changed: number}[];
  history: {w: string; planned: number; finished: number}[];
  extras: Extra[];
  id: number;
  name: string;
  sessions: {id: number; name: string; day: number; done: boolean; checked: number; total: number}[];
  stats: { levelPlan:Step[]; target:number; current: string; streak: number; level: number; doneThisWeek: boolean; progress: number; weeksPerLevel: number };
  instructors: { id: number; name: string }[];
  exerciseCount: number;
  completions: {
    id: number;
    weekStart: string;
    sessionId: number;
    weekNumber: number;
    at: string;
    photoId: number | null;
    reactions: { kind: string; comment: string; photoId: number | null; from: string; at: string }[];
  }[];
}

const REACTIONS = ["Sterkt!", "Bra jobba!", "Stolt av deg!"];

export function PerformerDetail({ id, meId }: { id: string; meId: number }) {
  const { data: d, error, reload } = useData<Detail>(`/instructor/performers/${id}`);
  const [selected, select] = useState<number>();
  const [kind, setKind] = useState(REACTIONS[0]);
  const [comment, setComment] = useState("");
  const [uploading, setUploading] = useState(false);
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Failed error={error} retry={reload} />;
  if (!d) return <Loading />;
  const goal = levelGoal(d.stats.levelPlan, d.stats.level);
  const completed = d.completions.filter((x) => x.weekStart === d.stats.current && d.sessions.some(s => s.id === x.sessionId));
  const thisWeek = completed.find(x => x.id === selected) ?? completed.find(x => !x.reactions.length) ?? completed[0];
  const target = d.sessions.find(s => s.id === thisWeek?.sessionId);
  const multi = d.sessions.length > 1;
  const plan = `#/i/p/${id}/edit?week=${d.nextWeek}&session=`;
  const total = d.history.reduce((n, x) => n + x.planned, 0);
  const finished = d.history.reduce((n, x) => n + x.finished, 0);
  const others = d.instructors.filter((i) => i.id !== meId);

  const send = async () => {
    if (!thisWeek) return;
    setBusy(true);
    try {
      await api.post("/reactions", { completionId: thisWeek.id, kind, comment, photoId });
      select(thisWeek.id);
      toast(`Sendt til ${d.name}`);
      setComment("");
      setPhotoId(null);
      reload();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen">
      <Header title={d.name} back="#/i" sub={d.planning ? "Under planlegging" : `Nivå ${d.stats.level} · ${uker(d.stats.streak)} på rad`} />

      {d.planning ? <NewPhoneLink userId={d.id} name={d.name} plan /> : <div class="card flat row" style={{ padding: "8px 12px" }}>
        <div class="row" style={{ gap: 0 }} aria-hidden="true">
          <span class="avatar sm" style={{ fontFamily: "var(--sans)", fontSize: "0.75rem", fontWeight: 700 }}>Du</span>
          {others.map((o) => <span class="avatar sm teal" style={{ marginLeft: "-8px" }}>{initial(o.name)}</span>)}
        </div>
        <p class="small">
          Følges opp av deg{others.length ? <> og <strong>{others.map((o) => o.name).join(", ")}</strong></> : ""}
        </p>
      </div>}

      <section class="card teal stack" style={{ gap: "6px" }}>
        <p class="label">Denne uka</p>
        <strong>{completed.length} av {d.sessions.length} økter fullført · Mål {d.stats.target}</strong>
        <p>{d.stats.progress} av {goal ? okter(goal) : uker(d.stats.weeksPerLevel)} mot neste nivå</p>
        {d.sessions.filter(s => !s.done && s.checked).map(s => <p>{s.name} · {s.checked}/{s.total} huket av</p>)}
        {multi && d.sessions.map(s => <a class="btn on-teal" href={`#/i/p/${id}/edit?session=${s.id}`}>
          {s.done && <Icon.check />}{WEEKDAYS_SHORT[s.day]} · {s.name} <Icon.pencil />
        </a>)}
        {completed.length > 1 && <label>Vis og reager på
          <select class="input" value={thisWeek.id} disabled={busy || uploading || !!comment || !!photoId} onChange={e => select(Number(e.currentTarget.value))}>
            {completed.map(c => <option value={c.id}>{d.sessions.find(s => s.id === c.sessionId)?.name}</option>)}
          </select>
        </label>}
        {thisWeek ? (
          <>
            <p style={{fontWeight: 600}}>Gjennomført {when(thisWeek.at)}</p>
            <p class="muted">Huket av {target?.checked} av {target?.total} øvelser</p>
            {thisWeek.photoId && <img class="photo-big" style={{ marginTop: "6px" }} src={`/api/photos/${thisWeek.photoId}`} alt={`Bilde ${d.name} la ved økta`} />}
            {thisWeek.reactions.map((r) => (
              <p class="small" style={{ marginTop: "4px" }}>
                <strong>{r.from}:</strong> {r.kind} {r.comment}
              </p>
            ))}
          </>
        ) : (
          <p>{d.completions.length ? "Siste økt " + when(d.completions[0].at) : "Ingen økter registrert ennå."}</p>
        )}
      </section>

      {thisWeek && (
        <section class="card stack">
          <h2 style={{ fontSize: "1.1875rem" }}>Gi en reaksjon{multi && " · " + target?.name}</h2>
          <div class="wrap" role="group" aria-label="Reaksjon">
            {REACTIONS.map((r) => (
              <button class="chip" aria-pressed={kind === r} onClick={() => setKind(r)}>{r}</button>
            ))}
          </div>
          <div class="field">
            <label for="kommentar">Kommentar (valgfritt)</label>
            <input id="kommentar" class="input" maxLength={500} placeholder="F.eks. «Så stolt av deg!»" value={comment} onInput={(e) => setComment((e.target as HTMLInputElement).value)} />
          </div>
          <PhotoButton onBusy={setUploading} photoId={photoId} onChange={setPhotoId} />
          <button class="btn primary block" onClick={send} disabled={busy || uploading}>Send til {d.name}</button>
        </section>
      )}

      {d.goal && <LevelEditor key={id + ":" + d.goal.revision} id={id} plan={d.stats.levelPlan} revision={d.goal.revision} reload={reload} />}
      {total > 0 && <section class="card stack">
        <h2>{d.history.length === 1 ? "Forrige uke" : "Siste " + uker(d.history.length)}</h2>
        <strong>{finished} av {total} planlagte økter · {Math.round(100 * finished / total)} %</strong>
        <div class="wrap">
          {d.history.map(x => <div class="center small">
            <div>{x.w.slice(8)}.{x.w.slice(5,7)}</div>
            <span class={x.finished === x.planned ? "pill" : "pill flat"} style={x.finished < x.planned ? {background:"var(--paper)"} : {}}>{x.finished}/{x.planned}</span>
          </div>)}
        </div>
        <small>Avsluttede uker fra første registrerte økt. Datoene viser mandager.</small>
      </section>}
      {d.exerciseCount > 0 && <details class="card" open={d.upcoming.some(x => x.changed)}>
        <summary>Neste uke · {d.nextWeek.slice(8)}.{d.nextWeek.slice(5,7)}</summary>
        <div class="stack">
        <form key={d.goal.revision} class="stack" onSubmit={async e => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          setBusy(true);
          try {
            await api.put(`/programs/${id}/goal?week=${d.nextWeek}`, {
              revision:d.goal.revision, target:Number(values.get("target")), weeks:Number(values.get("weeks")), cumulative:values.has("sum")
            });
            toast("Mål lagret fra mandag");
            await reload();
          } catch (err) { toast(errorText(err)); }
          finally { setBusy(false); }
        }}>
          <label>Ukemål<select class="input" name="target" value={Math.min(d.goal.target ?? 0,d.upcoming.length)}>
            <option value="0">Alle planlagte økter</option>
            {d.upcoming.map((_,i) => <option value={i+1}>{i+1} av {d.upcoming.length}</option>)}
          </select></label>
          <div hidden={!!goal}>
          <label>Uker per nivå<input class="input" type="number" inputMode="numeric" name="weeks" min="1" max="52" required defaultValue={d.goal.weeks} /></label>
          <label class="row"><input type="checkbox" name="sum" defaultChecked={!!d.goal.cumulative} /> Tell uker totalt i stedet for på rad</label>
          </div>
          <button class="btn" disabled={busy}>Lagre mål fra mandag</button>
        </form>
        <p class="small">Trykk for å endre fra mandag. Denne uka beholdes.</p>
        {d.upcoming.map(x => <a class="btn" href={plan + x.id}>
          {WEEKDAYS_SHORT[x.day]} · {x.name}{!!x.changed && " · Endret"} <Icon.pencil />
        </a>)}
        {d.upcoming.length < 7 && <a class="btn dashed" href={plan + "new"}>Legg til fra neste uke</a>}
        </div>
      </details>}
      <ExtraHistory rows={d.extras} />
      {d.sessions.length < 7 && d.exerciseCount > 0 && <a class="btn dashed" href={`#/i/p/${id}/edit?session=new`}><Icon.plus /> Legg til økt</a>}
      <div class={multi ? "stack" : "grid2"} style={{ marginTop: "auto" }}>
        {!d.planning && <a class="btn yellow" href={`#/i/message?to=${d.id}`} style={{ fontSize: "1rem" }}><Icon.chat /> Send melding</a>}
        {!multi && <a class="btn" href={`#/i/p/${d.id}/edit`} style={{ fontSize: "1rem" }}><Icon.pencil /> Endre økta</a>}
      </div>
      {!d.planning && <NewPhoneLink userId={d.id} name={d.name} />}
    </div>
  );
}

interface Exercise {
  id?: number;
  name: string;
  dose: string;
  weight: string;
  howTo: string;
}

interface Program {
  choices: {id:string; name:string}[];
  revision: number;
  days: number[];
  performerName: string;
  weeksPerLevel: number;
  session: { id: number; name: string; suggestedWeekday: number; exercises: Exercise[] } | null;
}

interface People {
  performers: { id: number; name: string; ready: number }[];
}

function CopyWorkout({ id, empty, choices, onCopy }: {
  id: string; empty: boolean; choices: {id:string; name:string}[];
  onCopy: (session: NonNullable<Program["session"]>, samePlan: boolean) => void;
}) {
  const { data } = useData<People>(empty ? "/instructor/people" : null);
  const sources = [...choices, ...(empty ? data?.performers.filter(p => p.ready && String(p.id) !== id) ?? [] : [])];
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (!sources?.length) return null;

  const copy = async (source: string) => {
    if (!source) return;
    setLoading(true);
    const { signal } = pending.current = new AbortController();
    try {
      const { session } = await api.get<Program>(`/programs/${source}`, signal);
      if (signal.aborted) return;
      if (session?.exercises.length) onCopy(session, source.includes("?"));
      else toast("Økta er tom");
    } catch (e) {
      if (!signal.aborted) toast(errorText(e));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  return (
    <select class="input" aria-label="Kopier økt fra" disabled={loading} value=""
      onChange={e => { copy(e.currentTarget.value); e.currentTarget.value = ""; }}>
      <option value="">{loading ? "Henter økt …" : "Kopier økt fra …"}</option>
      {sources.map((p) => <option value={p.id}>{p.name}</option>)}
    </select>
  );
}

interface WorkoutForm {
  name: string;
  day: number;
  exercises: Exercise[];
}

const blankExercise = (): Exercise => ({ name: "", dose: "3 × 10", weight: "", howTo: "" });

function untouched(e: Exercise) {
  return !e.id && !e.name.trim() && !e.weight.trim() && !e.howTo.trim() && e.dose === blankExercise().dose;
}

const missingName = (e: Exercise) => !e.name.trim() && !untouched(e);

function DraftChanges({ draft, saved }: { draft: WorkoutForm; saved: WorkoutForm }) {
  const changes: import("preact").VNode[] = [];
  function compare(label: string, mine?: string, latest?: string) {
    if (mine !== latest) changes.push(<li>{label} · <mark>{mine || "–"}</mark> → {latest || "–"}</li>);
  }
  compare("Navn", draft.name, saved.name);
  compare("Dag", WEEKDAYS[draft.day], WEEKDAYS[saved.day]);
  for (let i = 0; i < Math.max(draft.exercises.length, saved.exercises.length); i++) {
    const a = draft.exercises[i], b = saved.exercises[i];
    const row = `Øvelse ${i + 1}`;
    compare(row, a?.name, b?.name);
    compare(row + " · Sett × reps", a?.dose, b?.dose);
    compare(row + " · Vekt", a?.weight, b?.weight);
    compare(row + " · Forklaring", a?.howTo, b?.howTo);
  }
  return changes.length ? <>
    <p>Utkastet ditt er markert. Pilen viser hva som er lagret. Overfør det du vil beholde.</p>
    <ul style={{ overflowWrap: "anywhere" }}>{changes}</ul>
  </> : <p>Utkastet og den lagrede økta er like.</p>;
}

export function EditSession({ id, owner, target, week }: { week: string | null; id: string; owner: number; target: string | null }) {
  const adding = target === "new";
  const path = `/programs/${id}`;
  const start = week ? "?week=" + encodeURIComponent(week) : "";
  const { data, error, reload } = useData<Program>(path + start + (target ? (week ? "&" : "?") + "session=" + encodeURIComponent(target) : ""));
  const [form, setForm] = useState<WorkoutForm | null>(null);
  const [conflict, setConflict] = useState<WorkoutForm | null>(null);
  const conflictPanel = useRef<HTMLDetailsElement>(null);
  const focusNew = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const [undo, setUndo] = useState<{ before: typeof form; after: typeof form; label: string; index: number } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const draftKey = `styrk-edit-${owner}-${id}` + start + (target ? "-" + target : "");
  const [original, setOriginal] = useState<typeof form>(null);
  useEffect(() => {
    if (!data) return;
    const initial = {
      name: data.session?.name ?? (adding ? `Økt ${data.days.length + 1}` : "Ukens økt"),
      day: data.session?.suggestedWeekday ?? (adding ? WEEKDAYS.findIndex((_, i) => !data.days.includes(i)) : 1),
      exercises: data.session?.exercises.length ? data.session.exercises : [blankExercise()],
    };
    setOriginal(initial);
    const saved = sessionStorage.getItem(draftKey);
    const draft = saved ? JSON.parse(saved) : null;
    const matches = draft && draft.base === JSON.stringify(initial) && (draft.revision ?? data.revision) === data.revision;
    const next = matches ? draft.form : initial;
    setConflict(matches ? draft.conflict : draft?.form);
    setForm(next);
    setUndo(null);
    setEditing(next.exercises.findIndex((e: Exercise) => !e.name.trim()));
    if (matches && !draft.conflict) toast("Utkast hentet");
  }, [data, draftKey]);

  useEffect(() => {
    if (conflict) conflictPanel.current?.scrollIntoView({ block: "start" });
  }, [conflict]);

  useLayoutEffect(() => {
    if (focusNew.current && nameInput.current) {
      focusNew.current = false;
      nameInput.current.focus();
    }
  }, [editing, form?.exercises.length]);

  const dirty = form && original && JSON.stringify(form) !== JSON.stringify(original);
  const pendingDraft = useRef<(() => void) | null>(null);
  const flushDraft = () => {
    pendingDraft.current?.();
    pendingDraft.current = null;
  };
  useLayoutEffect(() => {
    if (!form || !original || !data) return;
    pendingDraft.current = () => {
      if (dirty || conflict) sessionStorage.setItem(draftKey, JSON.stringify({
        base: JSON.stringify(original), revision: data.revision, form, conflict,
      }));
      else sessionStorage.removeItem(draftKey);
    };
    const timer = window.setTimeout(flushDraft, 250);
    return () => clearTimeout(timer);
  }, [form, original, draftKey, conflict]);
  useLayoutEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    document.addEventListener("visibilitychange", flushDraft);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      document.removeEventListener("visibilitychange", flushDraft);
      flushDraft();
    };
  }, [draftKey]);

  if (error) return <Failed error={error} retry={reload} />;
  if (!data || !form) return <Loading />;

  const empty = !form.exercises.length || (form.exercises.length === 1 && untouched(form.exercises[0]));
  const setEx = (i: number, patch: Partial<Exercise>) =>
    setForm({ ...form, exercises: form.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
  const move = (i: number, dir: number) => {
    const list = [...form.exercises];
    const [item] = list.splice(i, 1);
    list.splice(i + dir, 0, item);
    setForm({ ...form, exercises: list });
  };
  const reversible = (after: typeof form, label: string, index = -1) => {
    setUndo({ before: form, after, label, index });
    setForm(after);
    setEditing(null);
  };
  const renderUndo = (index: number) => {
    if (undo?.after !== form || undo.index !== index) return null;
    return (
      <button class="btn undo-edit" onClick={() => {
        setForm(undo.before);
        setUndo(null);
      }}>{undo.label}</button>
    );
  };
  const duplicate = (index: number) => {
    const { name, dose, weight, howTo } = form.exercises[index];
    const exercises = [...form.exercises];
    exercises.splice(index + 1, 0, { name, dose, weight, howTo });
    reversible({ ...form, exercises }, "Angre kopiering", index + 2);
  };
  const add = () => {
    focusNew.current = true;
    setForm({ ...form, exercises: [...form.exercises, blankExercise()] });
    setEditing(form.exercises.length);
  };

  const save = async () => {
    const missing = form.exercises.findIndex(missingName);
    if (missing >= 0) {
      if (editing === missing) nameInput.current?.focus();
      else {
        focusNew.current = true;
        setEditing(missing);
      }
      return;
    }
    const exercises = form.exercises.filter((e) => e.name.trim());
    if (!exercises.length) return toast("Legg til minst én øvelse");
    flushDraft();
    setBusy(true);
    try {
      await api.put(path + start, {
        revision: data.revision,
        sessionId: adding ? "new" : data.session?.id,
        sessionName: form.name,
        suggestedWeekday: form.day,
        weeksPerLevel: data.weeksPerLevel,
        exercises,
      });
      pendingDraft.current = null;
      sessionStorage.removeItem(draftKey);
      toast(week ? "Lagret fra neste uke" : "Lagret. Gjelder fra nå.");
      history.back();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await reload();
      else toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen">
      <Header title={week ? "Neste uke" : adding ? "Ny økt" : "Ukens økt"} back={`#/i/p/${id}`} sub={`for ${data.performerName}`} />

      {empty && !dirty && <a class="btn" href={`#/i/p/${id}`}>Sett opp nivåplan</a>}
      {conflict && (
        <details ref={conflictPanel} class="card" open>
          <summary>Økta er endret. Se utkastet ditt</summary>
          <DraftChanges draft={conflict} saved={original!} />
        </details>
      )}
      {dirty && <button class="btn ghost" onClick={() => {
        reversible(original, "Angre forkasting");
        if (!data.session?.exercises.length) setEditing(0);
      }}>Forkast utkast</button>}
      {renderUndo(-1)}
      <CopyWorkout id={id} empty={empty} choices={data.choices} onCopy={(session, samePlan) => reversible({
        ...form, name: samePlan && !empty ? form.name : session.name,
        day: adding || samePlan ? form.day : session.suggestedWeekday,
        exercises: session.exercises.map(({ id, ...exercise }) => exercise),
      }, "Angre bytte")} />
      <div class="field">
        <label for="oktnavn">Navn på økta</label>
        <input id="oktnavn" class="input" maxLength={40} value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
      </div>

      <section class="card stack" style={{ boxShadow: "4px 4px 0 var(--ink)" }}>
        <p style={{ fontWeight: 700 }}>Foreslått dag</p>
        <div role="group" aria-label="Foreslått dag" class="weekday-picker">
          {WEEKDAYS_SHORT.map((d, i) => (
            <button class="chip" aria-label={WEEKDAYS[i]} style={{ padding: 0, justifyContent: "center", borderRadius: "8px" }} aria-pressed={form.day === i} onClick={() => setForm({ ...form, day: i })}>{d}</button>
          ))}
        </div>
        <p class="muted small">Bare et forslag. Økta kan gjøres når som helst i uka.</p>
      </section>

      <p style={{ fontWeight: 700, marginTop: "4px" }}>Øvelser</p>
      {form.exercises.map((e, i) => (
        <>
          {renderUndo(i)}
          {editing === i ? (
            <section class="card stack" style={{ boxShadow: "4px 4px 0 var(--ink)" }}>
              <div class="field">
                <label for={`n${i}`}>Øvelse</label>
                {missingName(e) && <span class="small" id="missing-name">Gi øvelsen et navn før du lagrer</span>}
                <ExerciseField aria-describedby={missingName(e) ? "missing-name" : undefined} inputRef={nameInput} id={`n${i}`} maxLength={60} value={e.name} owner={owner} change={(name, item, old) => setEx(i, {
                  name,
                  dose: item && (!e.dose || e.dose === (old?.dose ?? blankExercise().dose)) ? item.dose : e.dose,
                  howTo: item && (!e.howTo || e.howTo === old?.howTo) ? item.howTo : e.howTo,
                })} />
              </div>
              <div class="grid2">
                <div class="field">
                  <label for={`d${i}`}>Sett × reps</label>
                  <input id={`d${i}`} class="input" maxLength={40} placeholder="3 × 10" value={e.dose} onInput={(ev) => setEx(i, { dose: (ev.target as HTMLInputElement).value })} />
                </div>
                <div class="field">
                  <label for={`w${i}`}>Vekt</label>
                  <input id={`w${i}`} class="input" maxLength={30} placeholder="10 kg" value={e.weight} onInput={(ev) => setEx(i, { weight: (ev.target as HTMLInputElement).value })} />
                </div>
              </div>
              <div class="field">
                <label for={`h${i}`}>Kort forklaring</label>
                <textarea id={`h${i}`} class="input" rows={2} maxLength={300} value={e.howTo} onInput={(ev) => setEx(i, { howTo: (ev.target as HTMLTextAreaElement).value })} />
              </div>
              <div class="row exercise-tools">
                <button class="btn" onClick={() => setEditing(null)}>Ferdig</button>
                <button class="icon-btn square" aria-label="Flytt opp" disabled={i === 0} onClick={() => { move(i, -1); setEditing(i - 1); }}><Icon.up /></button>
                <button class="icon-btn square" aria-label="Flytt ned" disabled={i === form.exercises.length - 1} onClick={() => { move(i, 1); setEditing(i + 1); }}><Icon.down /></button>
                <button class="icon-btn square" aria-label="Slett øvelsen" onClick={() => reversible({ ...form, exercises: form.exercises.filter((_, j) => j !== i) }, "Angre sletting", i)}><Icon.trash /></button>
              </div>
            </section>
          ) : (
            <div class="ex exercise-row">
              <div class="grow">
                <p style={{ fontWeight: 700 }}>{e.name || "Uten navn"}</p>
                <p class="muted small">{[e.dose, e.weight].filter(Boolean).join(" · ")}</p>
              </div>
              <button class="icon-btn" aria-label={`Kopier ${e.name}`} disabled={form.exercises.length >= 20} onClick={() => duplicate(i)}><Icon.copy /></button>
              <button class="icon-btn" aria-label={`Endre ${e.name}`} onClick={() => setEditing(i)}><Icon.pencil /></button>
            </div>
          )}
        </>
      ))}
      {renderUndo(form.exercises.length)}
      <button class="btn dashed" disabled={form.exercises.length >= 20} onClick={add}><Icon.plus /> Legg til øvelse</button>

      {week && <p>Gjelder fra mandag {week.slice(8)}.{week.slice(5,7)} og gjentas ukentlig.</p>}
      {!week && adding && <p class="muted">Økta gjentas hver uke fra nå.</p>}
      <button class="btn primary big block" onClick={save} disabled={busy}>{busy ? "Lagrer …" : week ? "Lagre fra neste uke" : "Lagre"}</button>
      {data.session && data.days.length > 1 && <button class="btn ghost" disabled={busy} onClick={async () => {
        if (!confirm(week ? "Fjerne økta fra neste uke?" : "Fjerne denne økta fra ukeplanen? Tidligere uker beholdes.")) return;
        setBusy(true);
        try {
          await api.del(`/programs/${id}/sessions/${data.session!.id}?revision=${data.revision}${start.replace("?", "&")}`);
          pendingDraft.current = null;
          sessionStorage.removeItem(draftKey);
          history.back();
        } catch (e) { toast(errorText(e)); setBusy(false); }
      }}>{week ? "Fjern fra neste uke" : "Fjern fra ukeplanen"}</button>}
    </div>
  );
}

export function Message({ query }: { query: URLSearchParams }) {
  const { data, error, reload } = useData<People>("/instructor/people");
  const [to, setTo] = useState<number[]>(() => (query.get("to") || "").split(",").map(Number).filter(Boolean));
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const people = data.performers;
  const names = people.filter((p) => to.includes(p.id)).map((p) => p.name);
  const toLabel = names.length ? names.join(" og ") : "…";
  const ideas = [
    { label: "Husk hvorfor", text: "Husk hvorfor du gjør dette: " },
    { label: "Ukens økt venter", text: "Ukens økt venter på deg. Du har til søndag, og jeg heier på deg!" },
    { label: "Godt jobba", text: "Godt jobba i det siste. Du er seig!" },
  ];
  const send = async () => {
    if (!to.length) return toast("Velg minst én mottaker");
    if (!text.trim()) return toast("Skriv en melding");
    setBusy(true);
    try {
      await api.post("/messages", { to, text, photoId });
      toast(`Sendt til ${toLabel}`);
      location.hash = "#/i";
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="screen">
      <Header title="Send en melding" back="#/i" />
      {!people.length && <p class="muted">Du har ingen deltakere ennå.</p>}
      <div class="wrap" role="group" aria-label="Mottakere" style={{ alignItems: "center" }}>
        <span style={{ fontWeight: 700, marginRight: "4px" }}>Til</span>
        {people.map((p) => (
          <button class="chip" aria-pressed={to.includes(p.id)} onClick={() => setTo(to.includes(p.id) ? to.filter((x) => x !== p.id) : [...to, p.id])}>
            {to.includes(p.id) && <Icon.check size={16} />} {p.name}
          </button>
        ))}
        {people.length > 1 && <button class="btn ghost" onClick={() => setTo(people.map((p) => p.id))}>Alle</button>}
      </div>
      <div class="wrap">
        {ideas.map((i) => (
          <button class="chip idea" onClick={() => setText(i.text)}>{i.label}</button>
        ))}
      </div>
      <div class="field">
        <label for="melding">Meldingen din</label>
        <textarea id="melding" class="input" rows={4} maxLength={1000} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
      </div>
      <PhotoButton onBusy={setUploading} photoId={photoId} onChange={setPhotoId} />
      <p class="muted small">Hver mottaker får sitt eget varsel. Ingen ser hvem andre som fikk meldingen.</p>
      <button class="btn primary big block" style={{ marginTop: "auto" }} onClick={send} disabled={busy || uploading}>
        <Icon.send /> Send til {toLabel}
      </button>
    </div>
  );
}

interface Invite {
  id: number;
  role: string;
  name: string;
  usedByName: string | null;
  usedAt: string | null;
  expiresAt: string;
  status: "pending" | "accepted" | "revoked" | "expired";
}

const STATUS: Record<string, string> = {
  pending: "Venter",
  accepted: "Akseptert",
  revoked: "Trukket tilbake",
  expired: "Gått ut",
};

const ROLE_LABEL: Record<string, string> = {
  performer: "deltaker",
  coinstructor: "koinstruktør",
  instructor: "instruktør",
  admin: "admin",
  login: "ny innlogging",
};

export function ShareLink({ title, url, hours, message }: { title: string; url: string; hours: number; message: string }) {
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Styrk", text: message });
      } catch {}
    } else {
      location.href = `sms:?&body=${encodeURIComponent(message)}`;
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Lenken er kopiert");
    } catch {
      toast("Kunne ikke kopiere");
    }
  };
  return (
    <section class="card teal stack">
      <p class="label">Lenken er klar</p>
      <p style={{ fontFamily: "var(--slab)", fontSize: "1.1875rem" }}>{title}</p>
      <p class="small" style={{ wordBreak: "break-all" }}>{url}</p>
      <p class="muted">Gjelder i {hours} timer og kan bare brukes én gang.</p>
      <div class="row">
        <button class="btn yellow" onClick={share}><Icon.share /> Del lenken</button>
        <button class="btn on-teal" onClick={copy}>Kopier</button>
      </div>
    </section>
  );
}

/** For a new phone or a lost passkey: a one-time link that adds a login to an existing person. */
export function NewPhoneLink({ userId, name, plan }: { userId: number; name: string; plan?:boolean }) {
  const [link, setLink] = useState<{ url: string; hours: number } | null>(null);
  const [busy, setBusy] = useState(false);
  if (link)
    return (
      <ShareLink
        title={name}
        url={link.url}
        hours={link.hours}
        message={`Hei ${name}! Åpne Styrk på telefonen din: ${link.url}`}
      />
    );
  const make = async () => {
    setBusy(true);
    try {
      setLink(await api.post<{ url: string; hours: number }>(`/users/${userId}/login-link${plan ? "?plan" : ""}`));
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button class="btn ghost" style={{ fontSize: "0.9375rem" }} onClick={make} disabled={busy}>
      {plan ? "Lag invitasjonslenke" : "Ny telefon? Lag innloggingslenke"}
    </button>
  );
}

function TrainerCodes() {
  const {data, reload} = useData<{name:string}[]>("/instructor/team");
  const [mine, setMine] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(generate = false) {
    setBusy(true);
    try {
      if (generate) {
        setMine((await api.post<{code:string}>("/instructor/code")).code);
        return;
      }
      const code = prompt("Trenerkode")?.trim();
      if (!code) return;
      const path = "/instructor/team";
      const {name} = await api.post<{name:string}>(path, {code});
      if (!confirm(`Legg til ${name} som koinstruktør?`)) return;
      await api.post(path, {code, confirm:true});
      reload();
      toast(name + " er lagt til");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return <section class="card stack">
    {!!data?.length && <p>Koinstruktører: {data.map(t => t.name).join(", ")}</p>}
    <button class="btn primary" disabled={busy} onClick={() => submit()}>Finn trener med kode</button>
    {mine && <p><b>{mine}</b><br/>Del én gang innen 24 timer.</p>}
    <button class="btn" disabled={busy} onClick={() => submit(true)}>{mine ? "Lag ny kode" : "Lag min trenerkode"}</button>
  </section>;
}

export function InviteScreen({ roles, back }: { roles: { id: string; label: string; help: string }[]; back: string }) {
  const { data: list, reload } = useData<Invite[]>("/invites");
  const [role, setRole] = useState(roles[0].id);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ url: string; name: string; role: string; hours: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = roles.find((r) => r.id === role)!;

  const create = async (plan = false) => {
    if (!name.trim()) return toast("Skriv inn navnet");
    setBusy(true);
    try {
      if (plan) {
        const p = await api.post<{id:number}>("/instructor/plans", {name});
        location.replace("#/i/p/" + p.id + "/edit");
        return;
      }
      const r = await api.post<{ url: string; hours: number }>("/invites", { role, name });
      setCreated({ url: r.url, name, role, hours: r.hours });
      setName("");
      reload();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (id: number) => {
    try {
      await api.del(`/invites/${id}`);
      reload();
    } catch (e) {
      toast(errorText(e));
    }
  };

  return (
    <div class="screen">
      <Header title="Inviter" back={back} />
      {roles.length > 1 && (
        <div class="stack" role="group" aria-label="Hvem inviterer du">
          <p style={{ fontWeight: 700 }}>Hvem inviterer du?</p>
          <div class="grid2">
            {roles.map((r) => (
              <button class="chip" style={{ justifyContent: "center", borderRadius: "10px", minHeight: "50px" }} aria-pressed={role === r.id} onClick={() => setRole(r.id)}>{r.label}</button>
            ))}
          </div>
        </div>
      )}
      <p class="muted small">{current.help}</p>
      {role === "coinstructor" && <TrainerCodes />}
      <div class="field">
        <label for="navn">Hva heter personen?</label>
        <input id="navn" class="input" maxLength={60} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </div>
      {role === "performer" && <button class="btn" onClick={() => create(true)} disabled={busy}>Planlegg uten å invitere</button>}
      <button class="btn primary block" onClick={() => create()} disabled={busy}>Lag invitasjonslenke</button>

      {created && (
        <ShareLink
          title={`${created.name} som ${ROLE_LABEL[created.role]}`}
          url={created.url}
          hours={created.hours}
          message={`Hei ${created.name}! Her er invitasjonen din til Styrk: ${created.url}`}
        />
      )}

      {!!list?.length && (
        <section class="stack" style={{ gap: "8px" }}>
          <h2 style={{ fontSize: "1.0625rem", fontFamily: "var(--sans)", fontWeight: 700 }}>Invitasjoner</h2>
          {list.map((i) => (
            <div class={`card flat row ${i.status === "pending" ? "dashed" : ""}`} style={{ padding: "8px 8px 8px 14px" }}>
              <div class="grow">
                <p style={{ fontWeight: 700 }}>{i.usedByName || i.name}</p>
                <p class="muted small">
                  {ROLE_LABEL[i.role]} · {STATUS[i.status]}
                  {i.status === "accepted" && i.usedAt ? ` ${when(i.usedAt)}` : ""}
                </p>
              </div>
              {i.status === "pending" && <button class="btn ghost" onClick={() => revoke(i.id)}>Trekk tilbake</button>}
              {i.status === "accepted" && <span style={{ color: "var(--teal)" }}><Icon.check /></span>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

export const INSTRUCTOR_INVITE_ROLES = [
  { id: "performer", label: "Deltaker", help: "Lag planen først, eller inviter nå." },
  { id: "coinstructor", label: "Koinstruktør", help: "Kan se og endre planene til deltakerne dine." },
];
