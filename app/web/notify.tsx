import { useEffect, useState } from "preact/hooks";
import { api } from "./api";
import { errorText, Icon, toast, useData, when, Header, Loading, Failed } from "./ui";

// ---------------------------------------------------------------- push

function b64ToBytes(b64: string): ArrayBuffer {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0)).buffer as ArrayBuffer;
}

const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
    } catch (e) {
      console.warn("service worker", e);
    }
  }
}

async function subscribe(vapidKey: string) {
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey) }));
  await api.post("/push/subscribe", { endpoint: sub.endpoint });
}

/** Keeps an existing subscription registered (it can change between visits). */
export async function refreshPush(vapidKey: string | null) {
  if (!vapidKey || !pushSupported() || Notification.permission !== "granted") return;
  try {
    await subscribe(vapidKey);
  } catch (e) {
    console.warn("push refresh", e);
  }
}

export function PushCard({ vapidKey, text, inbox = false }: { inbox?: boolean; vapidKey: string | null; text: string }) {
  const [state, setState] = useState<NotificationPermission | "unsupported">(
    pushSupported() ? Notification.permission : "unsupported",
  );
  const [dismissed, setDismissed] = useState(() => localStorage.getItem("styrk-hide-push") === "1");
  if ((!inbox && dismissed) || !vapidKey || state !== "default") return null;
  const enable = async () => {
    try {
      const p = await Notification.requestPermission();
      setState(p);
      if (p === "granted") {
        await subscribe(vapidKey);
        toast("Varsler er slått på");
      }
    } catch (e) {
      toast(errorText(e));
    }
  };
  return (
    <section class="card dashed stack">
      <div class="row">
        <Icon.bell />
        <p class="grow" style={{ fontWeight: 600 }}>{text}</p>
      </div>
      <button class="btn yellow" onClick={enable}>Slå på varsler</button>
      {!inbox && <button class="btn ghost" onClick={() => {
        localStorage.setItem("styrk-hide-push", "1");
        setDismissed(true);
      }}>Ikke nå</button>}
    </section>
  );
}

// ---------------------------------------------------------------- install

let deferredPrompt: any = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  window.dispatchEvent(new Event("styrk-installable"));
});

export function InstallCard() {
  const [can, setCan] = useState(!!deferredPrompt);
  useEffect(() => {
    const on = () => setCan(true);
    window.addEventListener("styrk-installable", on);
    return () => window.removeEventListener("styrk-installable", on);
  }, []);
  if (!can) return null;
  return (
    <section class="card dashed stack">
      <p style={{ fontWeight: 600 }}>Legg Styrk på hjemskjermen, så finner du den som en vanlig app.</p>
      <button
        class="btn yellow"
        onClick={async () => {
          deferredPrompt?.prompt();
          await deferredPrompt?.userChoice;
          deferredPrompt = null;
          setCan(false);
        }}
      >
        Legg til på hjemskjermen
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- inbox

interface Note {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  photoId: number | null;
  createdAt: string;
  readAt: string | null;
}

const KIND_ICON: Record<string, () => preact.JSX.Element> = {
  message: () => <Icon.chat />,
  reaction: () => <Icon.heart />,
  completion: () => <Icon.check size={18} />,
  level: () => <Icon.flame />,
  reminder: () => <Icon.bell />,
  invite: () => <Icon.plus />,
  session: () => <Icon.play />,
};

async function logout() {
  try {
    await api.post("/auth/logout");
  } catch {}
  location.replace("/");
}

type AlertRole = "performer" | "instructor";
type AlertChoices = { missedDay: boolean; emptyWeek: boolean };

export function TrainingAlerts({ role }: { role: AlertRole | "admin" }) {
  const path = `/${role}/training-alerts`;
  const { data, error, reload, setData } = useData<AlertChoices>(path);
  const [saving, setSaving] = useState(false);
  const who = role === "performer" ? "jeg" : "en deltaker";
  async function toggle(key: keyof AlertChoices) {
    if (!data || saving) return;
    setSaving(true);
    try {
      setData(await api.put<AlertChoices>(path, { ...data, [key]: !data[key] }));
    } catch (e) {
      toast(errorText(e));
    } finally {
      setSaving(false);
    }
  }
  const choice = (key: keyof AlertChoices, label: string) => (
    <label class="row">
      <input type="checkbox"
        checked={!!data?.[key]} disabled={saving} onChange={() => toggle(key)} />
      {label}
    </label>
  );
  const admin = role === "admin";
  const options = error ? <Failed error={error} retry={reload} /> : !data ? <Loading /> : <>
    {choice("missedDay", admin ? "Dagen etter en ufullført økt" :
      `Varsle meg dagen etter foreslått treningsdag hvis ${who} ikke har fullført økta.`)}
    {choice("emptyWeek", admin ? "Mandag etter en uke uten registrert trening" :
      `Varsle meg på mandag hvis ${who} ikke registrerte trening i forrige uke.`)}
    <p class="muted small">Avkryssede øvelser og ekstraøkter teller også.</p>
  </>;
  return admin ? (
    <div class="screen">
      <Header title="Treningsvarsler" back="#/a" />
      <p>Gjelder hele appen. Bare de som selv har valgt varselet, får det. Du kan sette varsler på pause uten å endre valgene deres.</p>
      <div class="card flat alerts">{options}</div>
    </div>
  ) : (
    <details class="card flat alerts">
      <summary>Varsler om manglende trening</summary>
      {options}
    </details>
  );
}

export function Inbox({ role, onRead, vapidKey, name }: { role: AlertRole; onRead: () => void; vapidKey: string | null; name: string }) {
  const { data, error, reload } = useData<Note[]>("/notifications");
  useEffect(() => {
    if (data && data.some((n) => !n.readAt)) {
      api.post("/notifications/read").then(onRead).catch(() => {});
      if ("clearAppBadge" in navigator) (navigator as any).clearAppBadge().catch(() => {});
    }
  }, [data]);
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const fresh = data.filter((n) => !n.readAt);
  const old = data.filter((n) => n.readAt);
  const item = (n: Note, isNew: boolean) => {
    const Ic = KIND_ICON[n.kind] ?? KIND_ICON.reminder;
    return (
      <a href={n.link || "#/"} class={`card ${isNew ? "bubble" : "flat"}`} style={{ textDecoration: "none", color: "inherit", display: "flex", gap: "12px", alignItems: "flex-start", ...(isNew ? {} : { borderColor: "var(--line)", background: "var(--paper)" }) }}>
        <span class={`avatar sm ${isNew ? "tomato" : ""}`} style={isNew ? {} : { background: "var(--card)" }}>
          <Ic />
        </span>
        <span class="grow">
          <span class="muted small" style={{ display: "block" }}>{when(n.createdAt)}</span>
          <span style={{ display: "block", fontWeight: 700, marginTop: "2px" }}>{n.title}</span>
          {n.body && <span style={{ display: "block", marginTop: "2px", lineHeight: 1.35 }}>{n.body}</span>}
        </span>
        {n.photoId && <img class="photo-thumb" src={`/api/photos/${n.photoId}`} alt="Bilde" />}
      </a>
    );
  };
  return (
    <div class="screen">
      <h1 class="title">Varsler</h1>
      <PushCard inbox vapidKey={vapidKey} text="Få beskjed på telefonen når noe nytt skjer." />
      <TrainingAlerts key={role} role={role} />
      {!data.length && <p class="muted">Ingen varsler ennå.</p>}
      {!!fresh.length && <p class="label muted">Nye</p>}
      {fresh.map((n) => item(n, true))}
      {!!old.length && <p class="label muted" style={{ marginTop: "8px" }}>Tidligere</p>}
      {old.map((n) => item(n, false))}
      <p class="muted small" style={{ marginTop: "auto", paddingTop: "24px", textAlign: "center" }}>
        Logget inn som {name}.{" "}
        <button class="link" onClick={() => confirm("Logge ut av Styrk på denne telefonen?") && logout()}>Logg ut</button>
      </p>
    </div>
  );
}
