import { useState } from "preact/hooks";
import { api } from "./api";
import { errorText, Failed, Header, Icon, Loading, okter, PhotoButton, toast, uker, useData, when, WEEKDAYS, WEEKDAYS_SHORT } from "./ui";
import { InstallCard, PushCard } from "./notify";

interface Stats {
  doneThisWeek: boolean;
  streak: number;
  level: number;
  progress: number;
  weeksPerLevel: number;
  totalSessions: number;
  weeks: { weekStart: string; weekNumber: number; done: boolean; current: boolean }[];
}

interface Home {
  name: string;
  today: string;
  todayWeekday: number;
  weekNumber: number;
  daysLeft: number;
  session: {
    id: number;
    name: string;
    suggestedWeekday: number;
    exercises: { id: number; name: string; dose: string; weight: string; howTo: string; done: boolean }[];
  } | null;
  completedAt: string | null;
  stats: Stats;
  latestMessage: { text: string; photoId: number | null; createdAt: string; from: string } | null;
  unread: number;
}

const longDate = (ymd: string) =>
  new Date(ymd + "T12:00:00Z").toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "long" });

function dayHint(h: Home): string {
  const s = h.session!;
  if (s.suggestedWeekday === h.todayWeekday) return "Foreslått i dag, men du har hele uka, til søndag.";
  if (h.daysLeft === 0) return "Siste dag for ukens økt. Du rekker det!";
  return `Foreslått ${WEEKDAYS[s.suggestedWeekday].toLowerCase()}, men gjør den når det passer før søndag.`;
}

export function PerformerHome({ vapidKey }: { vapidKey: string | null }) {
  const { data: h, error, reload } = useData<Home>("/performer/home");
  if (error) return <Failed error={error} retry={reload} />;
  if (!h) return <Loading />;
  const s = h.stats;
  const left = s.weeksPerLevel - s.progress;
  const date = longDate(h.today);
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

      <section class="card teal stack" style={{ gap: "8px" }}>
        <div class="stripe"><span /><span /><span /></div>
        {!h.session ? (
          <>
            <p class="label">Ukens økt</p>
            <h2 style={{ fontSize: "28px" }}>Snart klar</h2>
            <p class="muted">Instruktøren din setter opp økta di. Du får et varsel når den er klar.</p>
          </>
        ) : h.completedAt ? (
          <>
            <p class="label">Uke {h.weekNumber}</p>
            <h2 style={{ fontSize: "30px" }}>Ukens økt er gjort!</h2>
            <p class="muted">Gjennomført {when(h.completedAt)}. Neste økt kommer på mandag.</p>
            <a class="btn on-teal" href="#/p/session">Se økta</a>
          </>
        ) : (
          <>
            <p class="label">Ukens økt</p>
            <h2 style={{ fontSize: "34px" }}>{h.session.name}</h2>
            <p class="muted">{h.session.exercises.length} øvelser</p>
            <div class="days" aria-label={`Foreslått dag: ${WEEKDAYS[h.session.suggestedWeekday]}`}>
              {WEEKDAYS_SHORT.map((d, i) => (
                <div class={`${i === h.session!.suggestedWeekday ? "suggested" : ""} ${i === h.todayWeekday ? "today" : ""}`}>{d}</div>
              ))}
            </div>
            <p>{dayHint(h)}</p>
            <a class="btn yellow big" href="#/p/session" style={{ marginTop: "6px" }}>
              <Icon.play /> Start økta
            </a>
          </>
        )}
      </section>

      {h.latestMessage && (
        <section class="card bubble row" style={{ alignItems: "flex-start" }}>
          <span class="avatar sm tomato"><Icon.chat /></span>
          <div class="grow">
            <p class="muted small">Fra {h.latestMessage.from} · {when(h.latestMessage.createdAt)}</p>
            <p style={{ fontWeight: 600, marginTop: "4px", lineHeight: 1.35 }}>«{h.latestMessage.text}»</p>
            {h.latestMessage.photoId && (
              <img class="photo-big" style={{ marginTop: "8px" }} src={`/api/photos/${h.latestMessage.photoId}`} alt="Bilde fra instruktøren" />
            )}
          </div>
        </section>
      )}

      {h.session && (
        <section class="card stack">
          <div class="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <h2 style={{ fontSize: "18px" }}>
              {left === s.weeksPerLevel && s.streak > 0 ? `Du er på nivå ${s.level}!` : `Nivå ${s.level + 1} om ${uker(left)}`}
            </h2>
            <span class="muted small">{s.progress} av {uker(s.weeksPerLevel)}</span>
          </div>
          <div class="segments" style={{ gridTemplateColumns: `repeat(${s.weeksPerLevel}, minmax(0, 1fr))` }} role="img" aria-label={`${s.progress} av ${s.weeksPerLevel} uker på rad`}>
            {Array.from({ length: s.weeksPerLevel }, (_, i) => (
              <div class={i < s.progress ? "on" : i === s.progress ? "next" : ""} />
            ))}
          </div>
          <p class="muted small">{h.completedAt ? "Uka er i boks. Bra jobba!" : "Gjør ukens økt, så teller uka."}</p>
        </section>
      )}

      <PushCard vapidKey={vapidKey} text="Få en påminnelse når uka nærmer seg slutten, og beskjed når instruktøren skriver til deg." />
      <InstallCard />
    </div>
  );
}

export function PerformerSession() {
  const { data: h, error, reload, setData } = useData<Home>("/performer/home");
  const [open, setOpen] = useState<number | null>(null);
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Failed error={error} retry={reload} />;
  if (!h) return <Loading />;
  if (!h.session) {
    location.hash = "#/p";
    return null;
  }
  const exercises = h.session.exercises;
  const doneCount = exercises.filter((e) => e.done).length;
  const openId = open ?? exercises.find((e) => !e.done)?.id ?? null;

  const toggle = async (id: number, done: boolean) => {
    setData({ ...h, session: { ...h.session!, exercises: exercises.map((e) => (e.id === id ? { ...e, done } : e)) } });
    try {
      await api.post("/checkoffs", { exerciseId: id, done });
      if (done) setOpen(exercises.find((e) => !e.done && e.id !== id)?.id ?? null);
    } catch (e) {
      toast(errorText(e));
      reload();
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ leveledUp: { level: number; streak: number } | null }>("/completions", {
        sessionId: h.session!.id,
        photoId,
      });
      if (r.leveledUp) {
        sessionStorage.setItem("styrk-level", JSON.stringify(r.leveledUp));
        location.hash = "#/p/level";
      } else {
        toast("Bra jobba! Uka er i boks.");
        location.hash = "#/p";
      }
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen" style={{ gap: "10px" }}>
      <Header title={h.session.name} back="#/p" sub={`${doneCount} av ${exercises.length} huket av`} />
      {!h.completedAt && <p class="muted">Huk av underveis hvis du vil, eller trykk «Økt gjennomført» når du er ferdig.</p>}
      {exercises.map((e) => {
        const isOpen = e.id === openId && !h.completedAt;
        return (
          <div class={`ex ${isOpen ? "open" : ""}`}>
            <button class="check" aria-pressed={e.done} aria-label={e.done ? `${e.name} gjort` : `Merk ${e.name} som gjort`} disabled={!!h.completedAt} onClick={() => toggle(e.id, !e.done)}>
              {e.done && <Icon.check />}
            </button>
            <button class="grow" style={{ background: "none", border: 0, textAlign: "left", padding: "6px 0", cursor: "pointer" }} onClick={() => setOpen(isOpen ? -1 : e.id)} aria-expanded={isOpen}>
              <span style={{ display: "block", fontWeight: 700, fontSize: isOpen ? "22px" : "17px", fontFamily: isOpen ? "var(--slab)" : undefined }}>{e.name}</span>
              <span class="muted small">{[e.dose, e.weight].filter(Boolean).join(" · ")}</span>
            </button>
            {isOpen && e.howTo && <p class="how">{e.howTo}</p>}
          </div>
        );
      })}
      {h.completedAt ? (
        <div class="card teal center" style={{ marginTop: "auto" }}>
          <p style={{ fontWeight: 700 }}>Gjennomført {when(h.completedAt)}. Bra jobba!</p>
        </div>
      ) : (
        <div class="stack" style={{ marginTop: "auto" }}>
          <PhotoButton photoId={photoId} onChange={setPhotoId} label="Legg til et bilde fra økta" />
          <button class="btn primary big block" onClick={finish} disabled={busy}>
            <Icon.check /> {busy ? "Lagrer …" : "Økt gjennomført"}
          </button>
        </div>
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
      <div class="medal" role="img" aria-label={`Nivå ${lvl.level}, ${uker(lvl.streak)} på rad`}>
        <span class="label" style={{ color: "var(--ink)" }}>Nivå</span>
        <span class="big">{lvl.level}</span>
        <span style={{ fontWeight: 700 }}>{uker(lvl.streak)} på rad</span>
      </div>
      <div class="center stack" style={{ gap: "6px" }}>
        <h1 style={{ fontSize: "34px", marginTop: "6px" }}>Du er på nivå {lvl.level}!</h1>
        <p style={{ fontSize: "17px", lineHeight: 1.4 }}>Du har trent hver uke i {uker(lvl.streak)}. Det er sånn man blir sterk.</p>
      </div>
      <section class="card teal stack" style={{ alignSelf: "stretch", gap: "6px" }}>
        <p class="label">Dette har du fått til</p>
        <ul style={{ margin: 0, paddingLeft: "20px", lineHeight: 1.6 }}>
          <li>{okter(lvl.streak)} på {uker(lvl.streak)}</li>
          <li>Ikke én uke hoppet over</li>
        </ul>
      </section>
      <p class="center" style={{ color: "#fce3d6" }}>Ukens økt fortsetter som før. Bare fortsett sånn.</p>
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
  const { data, error, reload } = useData<{ stats: Stats; levels: { level: number }[] }>("/performer/progress");
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const s = data.stats;
  const shown = [s.level, s.level + 1, s.level + 2].map((l, i) => ({ l, got: i === 0 }));
  const left = s.weeksPerLevel - s.progress;
  const doneWeeks = s.weeks.filter((w) => w.done).length;
  return (
    <div class="screen">
      <h1 class="title">Fremgangen din</h1>
      <section class="card teal row" style={{ gap: "16px" }}>
        <span style={{ fontFamily: "var(--slab)", fontSize: "56px", lineHeight: 1, color: "var(--mustard)" }}>{s.streak}</span>
        <div>
          <p style={{ fontFamily: "var(--slab)", fontSize: "20px" }}>{s.streak === 1 ? "uke" : "uker"} på rad</p>
          <p class="muted" style={{ marginTop: "2px" }}>
            {s.streak ? "Du har ikke hoppet over én eneste uke." : "Gjør ukens økt, så starter rekka."}
          </p>
        </div>
      </section>
      <section class="card stack">
        <div class="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
          <h2 style={{ fontSize: "18px" }}>Siste 8 uker</h2>
          <span class="muted small">{doneWeeks} av 8</span>
        </div>
        <div class="weeks">
          {s.weeks.map((w) => (
            <div>
              <div class={`box ${w.done ? "done" : w.current ? "current" : ""}`} role="img" aria-label={`Uke ${w.weekNumber}: ${w.done ? "trent" : w.current ? "denne uka, ikke gjort ennå" : "ikke trent"}`} style={{ marginBottom: "4px" }}>
                {w.done && <Icon.check size={14} />}
              </div>
              <span style={w.current ? { color: "var(--ink)", fontWeight: 700 } : {}}>{w.weekNumber}</span>
            </div>
          ))}
        </div>
      </section>
      <section class="card stack">
        <h2 style={{ fontSize: "18px" }}>Nivåene dine</h2>
        <div class="levels">
          {shown.map(({ l, got }, i) => (
            <div>
              <div class={`lvl ${got ? "got" : ""}`} role="img" aria-label={`Nivå ${l}${got ? ", oppnådd" : ""}`}>{l}</div>
              <span class="small" style={{ fontWeight: 700 }}>
                {got ? "Oppnådd" : i === 1 ? `${uker(left)} igjen` : `om ${uker(left + s.weeksPerLevel)}`}
              </span>
            </div>
          ))}
        </div>
        <p class="muted small">Et nytt nivå er et bevis på at du holder det gående. Øktene blir ikke tyngre av det.</p>
      </section>
      <p class="muted small center">{okter(s.totalSessions)} totalt</p>
    </div>
  );
}
