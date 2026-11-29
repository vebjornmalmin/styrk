import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { errorText, Failed, Header, Icon, initial, Loading, PhotoButton, toast, uker, useData, when, WEEKDAYS_SHORT } from "./ui";
import { InstallCard, PushCard } from "./notify";

interface OverviewPerformer {
  id: number;
  name: string;
  streak: number;
  level: number;
  doneThisWeek: boolean;
  completion: { id: number; at: string; photoId: number | null; reactions: number } | null;
  needsSetup: boolean;
}

export function Overview({ vapidKey }: { vapidKey: string | null }) {
  const { data, error, reload } = useData<{ weekNumber: number; performers: OverviewPerformer[] }>("/instructor/overview");
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const done = data.performers.filter((p) => p.doneThisWeek).length;
  const total = data.performers.length;
  return (
    <div class="screen">
      <div>
        <p class="date">Uke {data.weekNumber}</p>
        <h1 class="title" style={{ marginTop: "4px" }}>Deltakerne dine</h1>
      </div>

      {total > 0 ? (
        <section class="card teal row" style={{ gap: "14px" }}>
          <span style={{ fontFamily: "var(--slab)", fontSize: "44px", lineHeight: 1, color: "var(--mustard)" }}>{done}/{total}</span>
          <p style={{ fontSize: "17px", lineHeight: 1.35 }}>har gjort ukens økt. Uka varer til søndag.</p>
        </section>
      ) : (
        <section class="card teal stack">
          <h2 style={{ fontSize: "22px" }}>Velkommen!</h2>
          <p>Start med å invitere den første deltakeren. Du får en lenke du kan sende på SMS.</p>
        </section>
      )}

      {data.performers.map((p) => (
        <a class="card stack" href={p.needsSetup ? `#/i/p/${p.id}/edit` : `#/i/p/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}>
          <div class="row">
            <span class={`avatar ${p.doneThisWeek ? "" : ""}`} style={p.doneThisWeek ? {} : { background: "var(--paper)" }}>{initial(p.name)}</span>
            <div class="grow">
              <p style={{ fontFamily: "var(--slab)", fontSize: "20px" }}>{p.name}</p>
              <p class="muted small">{uker(p.streak)} på rad · nivå {p.level}</p>
            </div>
            <Icon.next />
          </div>
          {p.needsSetup ? (
            <div class="card flat dashed small" style={{ padding: "8px 12px", fontWeight: 600 }}>Sett opp ukens økt for {p.name}</div>
          ) : p.completion ? (
            <div class="row" style={{ background: p.completion.reactions ? "var(--teal)" : "var(--tomato)", color: "var(--card)", border: "2px solid var(--ink)", borderRadius: "10px", padding: "8px 12px", fontWeight: 600 }}>
              <Icon.check size={18} />
              <span class="grow">Gjort {when(p.completion.at)}{p.completion.reactions ? "" : ". Gi en reaksjon!"}</span>
            </div>
          ) : (
            <div class="card flat dashed small muted" style={{ padding: "8px 12px", borderColor: "var(--line)" }}>Ikke gjort ennå denne uka</div>
          )}
        </a>
      ))}

      <div class="grid2">
        <a class="btn dashed" href="#/i/message" style={{ fontSize: "16px" }}><Icon.chat /> Melding</a>
        <a class="btn dashed" href="#/i/invite" style={{ fontSize: "16px" }}><Icon.plus /> Inviter</a>
      </div>
      <PushCard vapidKey={vapidKey} text="Få beskjed når noen har trent." />
      <InstallCard />
    </div>
  );
}

interface Detail {
  id: number;
  name: string;
  stats: { streak: number; level: number; doneThisWeek: boolean; progress: number; weeksPerLevel: number };
  instructors: { id: number; name: string }[];
  exerciseCount: number;
  checkedThisWeek: number;
  completions: {
    id: number;
    weekNumber: number;
    at: string;
    photoId: number | null;
    reactions: { kind: string; comment: string; photoId: number | null; from: string; at: string }[];
  }[];
}

const REACTIONS = ["Sterkt!", "Bra jobba!", "Stolt av deg!"];

export function PerformerDetail({ id, meId }: { id: string; meId: number }) {
  const { data: d, error, reload } = useData<Detail>(`/instructor/performers/${id}`);
  const [kind, setKind] = useState(REACTIONS[0]);
  const [comment, setComment] = useState("");
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (error) return <Failed error={error} retry={reload} />;
  if (!d) return <Loading />;
  const latest = d.completions[0];
  const thisWeek = d.stats.doneThisWeek ? latest : null;
  const others = d.instructors.filter((i) => i.id !== meId);

  const send = async () => {
    if (!thisWeek) return;
    setBusy(true);
    try {
      await api.post("/reactions", { completionId: thisWeek.id, kind, comment, photoId });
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
      <Header title={d.name} back="#/i" sub={`Nivå ${d.stats.level} · ${uker(d.stats.streak)} på rad`} />

      <div class="card flat row" style={{ padding: "8px 12px" }}>
        <div class="row" style={{ gap: 0 }} aria-hidden="true">
          <span class="avatar sm" style={{ fontFamily: "var(--sans)", fontSize: "12px", fontWeight: 700 }}>Du</span>
          {others.map((o) => <span class="avatar sm teal" style={{ marginLeft: "-8px" }}>{initial(o.name)}</span>)}
        </div>
        <p class="small">
          Følges opp av deg{others.length ? <> og <strong>{others.map((o) => o.name).join(", ")}</strong></> : ""}
        </p>
      </div>

      <section class="card teal stack" style={{ gap: "6px" }}>
        <p class="label">Denne uka</p>
        {thisWeek ? (
          <>
            <p style={{ fontFamily: "var(--slab)", fontSize: "20px" }}>Gjennomført {when(thisWeek.at)}</p>
            <p class="muted">Huket av {d.checkedThisWeek} av {d.exerciseCount} øvelser</p>
            {thisWeek.photoId && <img class="photo-big" style={{ marginTop: "6px" }} src={`/api/photos/${thisWeek.photoId}`} alt={`Bilde ${d.name} la ved økta`} />}
            {thisWeek.reactions.map((r) => (
              <p class="small" style={{ marginTop: "4px" }}>
                <strong>{r.from}:</strong> {r.kind} {r.comment}
              </p>
            ))}
          </>
        ) : (
          <p>Ikke gjort ennå. Uka varer til søndag.</p>
        )}
      </section>

      {thisWeek && (
        <section class="card stack">
          <h2 style={{ fontSize: "19px" }}>Gi en reaksjon</h2>
          <div class="wrap" role="group" aria-label="Reaksjon">
            {REACTIONS.map((r) => (
              <button class="chip" aria-pressed={kind === r} onClick={() => setKind(r)}>{r}</button>
            ))}
          </div>
          <div class="field">
            <label for="kommentar">Kommentar (valgfritt)</label>
            <input id="kommentar" class="input" maxLength={500} placeholder="F.eks. «Så stolt av deg!»" value={comment} onInput={(e) => setComment((e.target as HTMLInputElement).value)} />
          </div>
          <PhotoButton photoId={photoId} onChange={setPhotoId} />
          <button class="btn primary block" onClick={send} disabled={busy}>Send til {d.name}</button>
        </section>
      )}

      <div class="grid2" style={{ marginTop: "auto" }}>
        <a class="btn yellow" href={`#/i/message?to=${d.id}`} style={{ fontSize: "16px" }}><Icon.chat /> Send melding</a>
        <a class="btn" href={`#/i/p/${d.id}/edit`} style={{ fontSize: "16px" }}><Icon.pencil /> Endre økta</a>
      </div>
      <NewPhoneLink userId={d.id} name={d.name} />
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

export function EditSession({ id }: { id: string }) {
  const { data, error, reload } = useData<{
    performerName: string;
    weeksPerLevel: number;
    session: { name: string; suggestedWeekday: number; exercises: Exercise[] } | null;
  }>(`/programs/${id}`);
  const [form, setForm] = useState<{ name: string; day: number; weeks: number; exercises: Exercise[] } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data && !form) {
      setForm({
        name: data.session?.name ?? "Ukens økt",
        day: data.session?.suggestedWeekday ?? 1,
        weeks: data.weeksPerLevel,
        exercises: data.session?.exercises ?? [],
      });
      if (!data.session?.exercises.length) setEditing(-1);
    }
  }, [data]);

  if (error) return <Failed error={error} retry={reload} />;
  if (!data || !form) return <Loading />;

  const setEx = (i: number, patch: Partial<Exercise>) =>
    setForm({ ...form, exercises: form.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
  const move = (i: number, dir: number) => {
    const list = [...form.exercises];
    const [item] = list.splice(i, 1);
    list.splice(i + dir, 0, item);
    setForm({ ...form, exercises: list });
  };
  const add = () => {
    setForm({ ...form, exercises: [...form.exercises, { name: "", dose: "3 × 10", weight: "", howTo: "" }] });
    setEditing(form.exercises.length);
  };

  const save = async () => {
    const exercises = form.exercises.filter((e) => e.name.trim());
    if (!exercises.length) return toast("Legg til minst én øvelse");
    setBusy(true);
    try {
      await api.put(`/programs/${id}`, {
        sessionName: form.name,
        suggestedWeekday: form.day,
        weeksPerLevel: form.weeks,
        exercises,
      });
      toast("Lagret. Gjelder fra nå.");
      history.back();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="screen">
      <Header title="Ukens økt" back={`#/i/p/${id}`} sub={`for ${data.performerName}`} />

      <div class="field">
        <label for="oktnavn">Navn på økta</label>
        <input id="oktnavn" class="input" maxLength={40} value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
      </div>

      <section class="card stack" style={{ boxShadow: "4px 4px 0 var(--ink)" }}>
        <p style={{ fontWeight: 700 }}>Foreslått dag</p>
        <div role="group" aria-label="Foreslått dag" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "5px" }}>
          {WEEKDAYS_SHORT.map((d, i) => (
            <button class="chip" style={{ padding: 0, justifyContent: "center", borderRadius: "8px" }} aria-pressed={form.day === i} onClick={() => setForm({ ...form, day: i })}>{d}</button>
          ))}
        </div>
        <p class="muted small">Bare et forslag. Økta kan gjøres når som helst i uka.</p>
      </section>

      <p style={{ fontWeight: 700, marginTop: "4px" }}>Øvelser</p>
      {form.exercises.map((e, i) =>
        editing === i ? (
          <section class="card stack" style={{ boxShadow: "4px 4px 0 var(--ink)" }}>
            <div class="field">
              <label for={`n${i}`}>Øvelse</label>
              <input id={`n${i}`} class="input" maxLength={60} placeholder="F.eks. Knebøy" value={e.name} onInput={(ev) => setEx(i, { name: (ev.target as HTMLInputElement).value })} />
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
            <div class="row">
              <button class="btn" onClick={() => setEditing(null)}>Ferdig</button>
              <span class="grow" />
              <button class="icon-btn square" aria-label="Flytt opp" disabled={i === 0} onClick={() => { move(i, -1); setEditing(i - 1); }}><Icon.up /></button>
              <button class="icon-btn square" aria-label="Flytt ned" disabled={i === form.exercises.length - 1} onClick={() => { move(i, 1); setEditing(i + 1); }}><Icon.down /></button>
              <button class="icon-btn square" aria-label="Slett øvelsen" onClick={() => { setForm({ ...form, exercises: form.exercises.filter((_, j) => j !== i) }); setEditing(null); }}><Icon.trash /></button>
            </div>
          </section>
        ) : (
          <div class="ex" style={{ minHeight: "52px", padding: "0 4px 0 12px" }}>
            <p class="grow" style={{ fontWeight: 700 }}>{e.name || "Uten navn"}</p>
            <p class="muted small">{[e.dose, e.weight].filter(Boolean).join(" · ")}</p>
            <button class="icon-btn" style={{ border: 0, background: "transparent" }} aria-label={`Endre ${e.name}`} onClick={() => setEditing(i)}><Icon.pencil /></button>
          </div>
        ),
      )}
      <button class="btn dashed" onClick={add}><Icon.plus /> Legg til øvelse</button>

      <section class="card flat row">
        <div class="grow">
          <p style={{ fontWeight: 700 }}>Uker per nivå</p>
          <p class="muted small">Uker på rad før neste nivå</p>
        </div>
        <button class="icon-btn square" aria-label="Færre uker" onClick={() => setForm({ ...form, weeks: Math.max(1, form.weeks - 1) })}>−</button>
        <span aria-live="polite" style={{ minWidth: "32px", textAlign: "center", fontFamily: "var(--slab)", fontSize: "22px" }}>{form.weeks}</span>
        <button class="icon-btn square" aria-label="Flere uker" onClick={() => setForm({ ...form, weeks: Math.min(52, form.weeks + 1) })}>+</button>
      </section>

      <button class="btn primary big block" onClick={save} disabled={busy}>{busy ? "Lagrer …" : "Lagre"}</button>
    </div>
  );
}

export function Message({ query }: { query: URLSearchParams }) {
  const { data, error, reload } = useData<{ performers: { id: number; name: string }[] }>("/instructor/overview");
  const [to, setTo] = useState<number[]>(() => (query.get("to") || "").split(",").map(Number).filter(Boolean));
  const [text, setText] = useState("");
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
      <PhotoButton photoId={photoId} onChange={setPhotoId} />
      <p class="muted small">Hver mottaker får sitt eget varsel. Ingen ser hvem andre som fikk meldingen.</p>
      <button class="btn primary big block" style={{ marginTop: "auto" }} onClick={send} disabled={busy}>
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
      <p style={{ fontFamily: "var(--slab)", fontSize: "19px" }}>{title}</p>
      <p style={{ padding: "10px 12px", borderRadius: "8px", background: "var(--teal-dark)", fontFamily: "ui-monospace, Menlo, monospace", fontSize: "14px", wordBreak: "break-all" }}>{url}</p>
      <p class="muted">Gjelder i {hours} timer og kan bare brukes én gang.</p>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "8px" }}>
        <button class="btn yellow" onClick={share}><Icon.share /> Del lenken</button>
        <button class="btn on-teal" onClick={copy}>Kopier</button>
      </div>
    </section>
  );
}

/** For a new phone or a lost passkey: a one-time link that adds a login to an existing person. */
export function NewPhoneLink({ userId, name }: { userId: number; name: string }) {
  const [link, setLink] = useState<{ url: string; hours: number } | null>(null);
  const [busy, setBusy] = useState(false);
  if (link)
    return (
      <ShareLink
        title={`Ny innlogging for ${name}`}
        url={link.url}
        hours={link.hours}
        message={`Hei ${name}! Åpne denne lenken på telefonen din for å logge inn i Styrk igjen: ${link.url}`}
      />
    );
  const make = async () => {
    setBusy(true);
    try {
      setLink(await api.post<{ url: string; hours: number }>(`/users/${userId}/login-link`));
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button class="btn ghost" style={{ fontSize: "15px" }} onClick={make} disabled={busy}>
      Ny telefon? Lag innloggingslenke
    </button>
  );
}

export function InviteScreen({ roles, back }: { roles: { id: string; label: string; help: string }[]; back: string }) {
  const { data: list, reload } = useData<Invite[]>("/invites");
  const [role, setRole] = useState(roles[0].id);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<{ url: string; name: string; role: string; hours: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = roles.find((r) => r.id === role)!;

  const create = async () => {
    if (!name.trim()) return toast("Skriv inn navnet");
    setBusy(true);
    try {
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
      <div class="field">
        <label for="navn">Hva heter personen?</label>
        <input id="navn" class="input" maxLength={60} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </div>
      <button class="btn primary block" onClick={create} disabled={busy}>Lag invitasjonslenke</button>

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
          <h2 style={{ fontSize: "17px", fontFamily: "var(--sans)", fontWeight: 700 }}>Invitasjoner</h2>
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
  { id: "performer", label: "Deltaker", help: "En deltaker får ukens økt, påminnelser og meldingene dine. De lager innloggingen selv når de åpner lenken på telefonen, uten e-post eller passord." },
  { id: "coinstructor", label: "Koinstruktør", help: "En koinstruktør følger opp de samme deltakerne som deg: ser oversikten, får varsler, reagerer, sender meldinger og kan endre økta." },
];
