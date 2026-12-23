import { useEffect, useRef, useState } from "preact/hooks";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api } from "./api";
import { errorText, Loading } from "./ui";

function Shell({ children }: { children: preact.ComponentChildren }) {
  return (
    <div class="screen" style={{ justifyContent: "center" }}>
      <h1 style={{ fontSize: "2.75rem", textAlign: "center", color: "var(--tomato)" }}>Styrk</h1>
      <section class="card stack">{children}</section>
    </div>
  );
}

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const standalone = (navigator as any).standalone === true || matchMedia("(display-mode: standalone)").matches;

/**
 * Browsers built into other apps (Messenger, Snapchat, Instagram, Gmail ...)
 * can't make passkeys. On iPhone they also lack the "Safari/" token that
 * Safari, Chrome and Firefox all send. The home-screen app lacks it too, so
 * that one is let through.
 */
export const inAppBrowser =
  /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Messenger|Snapchat|MicroMessenger|Line\/|LinkedInApp|TikTok|musical_ly|BytedanceWebview|GSA\/|Twitter|Pinterest|; wv\)/.test(ua) ||
  (isIOS && !standalone && !/Safari\//.test(ua));

/** Tells the server what went wrong, so we can see which phone and browser it was. */
function report(place: string, e: unknown, ms: number) {
  const err = e as { name?: string; message?: string };
  api.post("/auth/client-error", { place, name: err?.name, message: err?.message, ms }).catch(() => {});
}

function passkeyError(e: unknown, ms: number): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError")
    return ms < 3000
      ? "Telefonen åpnet ikke innloggingen. Se tipsene under."
      : "Avbrutt, eller det tok for lang tid. Prøv igjen.";
  if (name === "InvalidStateError") return "Denne telefonen har allerede innlogging for deg. Gå til forsiden og trykk «Logg inn».";
  return errorText(e);
}

function CopyLink() {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setDone(true);
    } catch {
      prompt("Kopier lenken:", location.href);
    }
  };
  return (
    <button class="btn block" onClick={copy}>
      {done ? "Kopiert! Lim inn i Safari eller Chrome" : "Kopier lenken"}
    </button>
  );
}

/** Shown when the link opened inside another app's browser. */
function OpenInBrowser({ onTry }: { onTry?: () => void }) {
  return (
    <>
      <h2 style={{ fontSize: "1.5rem" }}>Åpne lenken i {isIOS ? "Safari" : "Chrome"}</h2>
      <p>Lenken åpnet seg inne i en annen app. Der virker ikke innloggingen med fingeravtrykk eller ansikt.</p>
      <ol class="stack" style={{ paddingLeft: "20px", margin: 0 }}>
        {isIOS ? (
          <li>Trykk på <b>•••</b> eller kompasset nederst eller øverst, og velg <b>«Åpne i Safari»</b> eller <b>«Åpne i nettleser»</b>.</li>
        ) : (
          <li>Trykk på <b>⋮</b> øverst til høyre, og velg <b>«Åpne i Chrome»</b> eller <b>«Åpne i nettleser»</b>.</li>
        )}
        <li>Finner du det ikke: kopier lenken og lim den inn i {isIOS ? "Safari" : "Chrome"}.</li>
      </ol>
      <CopyLink />
      {onTry && <button class="btn ghost block" onClick={onTry}>Prøv likevel her</button>}
    </>
  );
}

/** Help after the phone refused to open the passkey prompt. */
function PasskeyTips() {
  return (
    <div class="stack small">
      <p style={{ margin: 0 }}><b>Dette hjelper som regel:</b></p>
      <ul style={{ paddingLeft: "20px", margin: 0 }}>
        <li>Åpne lenken i {isIOS ? "Safari" : "Chrome"}, ikke inne i Messenger, Snapchat eller en e-post-app.</li>
        {isIOS ? (
          <li>Slå på nøkkelring: Innstillinger → navnet ditt → iCloud → Passord (og nøkkelring) → på.</li>
        ) : (
          <li>Telefonen må ha skjermlås (PIN, mønster eller fingeravtrykk), og Google Passordbehandling må være på.</li>
        )}
      </ul>
      <CopyLink />
    </div>
  );
}

interface Prepared {
  challengeId: string;
  options: any;
  at: number;
}

/**
 * Fetches WebAuthn options ahead of the tap. iPhones only show the passkey
 * prompt when it is started directly by a tap, so there is no time to ask
 * the server first. The server keeps a challenge for 5 minutes; refresh at 4.
 */
function usePrepared(fetcher: () => Promise<Omit<Prepared, "at">>, enabled = true) {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const refresh = async () => {
    try {
      setPrepared({ ...(await fetchRef.current()), at: Date.now() });
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    if (!enabled) return;
    refresh();
    const t = setInterval(refresh, 4 * 60_000);
    return () => clearInterval(t);
  }, [enabled]);
  return { prepared, error, refresh };
}

const NoPasskeys = () => (
  <p style={{ fontWeight: 600 }}>
    Denne nettleseren kan ikke logge inn med passnøkkel. Åpne lenken i Chrome på Android eller Safari på iPhone.
  </p>
);

export function InviteRedeem({ code }: { code: string }) {
  const [info, setInfo] = useState<{ role: string; roleWord: string; account?: string; name: string; inviter: string | null } | null>(null);
  const [mode, setMode] = useState<"login" | "new" | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [tips, setTips] = useState(false);
  const [tryHere, setTryHere] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api.get<any>(`/invites/check/${encodeURIComponent(code)}`, controller.signal).then(
      (i) => {
        setInfo(i);
        setName(i.name);
      },
      (e) => { if (!controller.signal.aborted) setFatal(errorText(e)); },
    );
    return () => controller.abort();
  }, [code]);
  const { prepared, error, refresh } = usePrepared(() => api.post("/auth/register/options", { code }), !!info && (info.role !== "coinstructor" || mode === "new"));

  if (fatal) return <Shell><p style={{ fontWeight: 600 }}>{fatal}</p></Shell>;
  if (!info) return <Loading />;
  if (!browserSupportsWebAuthn()) return <Shell>{inAppBrowser ? <OpenInBrowser /> : <NoPasskeys />}</Shell>;
  const newPhone = info.role === "login";

  const go = async () => {
    if (!prepared || (!newPhone && !name.trim())) return;
    setBusy(true);
    setProblem(null);
    const started = Date.now();
    try {
      const response = await startRegistration({ optionsJSON: prepared.options });
      await api.post("/auth/register/verify", { challengeId: prepared.challengeId, response, name: name.trim() });
      location.replace("/");
    } catch (e) {
      const ms = Date.now() - started;
      report(`join-${info.role}`, e, ms);
      setProblem(passkeyError(e, ms));
      setTips((e as { name?: string })?.name === "NotAllowedError");
      refresh();
      setBusy(false);
    }
  };

  if (inAppBrowser && !tryHere) {
    return (
      <Shell>
        <OpenInBrowser onTry={() => setTryHere(true)} />
      </Shell>
    );
  }

  if (info.role === "coinstructor" && mode !== "new") {
    if (mode === "login") return <Login onDone={() => location.reload()} />;
    const accept = async () => {
      if (!info.account) return setMode("login");
      setBusy(true);
      try {
        await api.post("/invites/accept", {code});
        location.replace("/#/i");
      } catch (e) {
        setProblem(errorText(e));
        setBusy(false);
      }
    };
    return <Shell>
      <h2>Invitasjon fra {info.inviter}</h2>
      <p>Som koinstruktør kan du se og endre planene i gruppen til {info.inviter}.</p>
      {problem && <div class="error">{problem}</div>}
      <button class="btn primary" disabled={busy} onClick={accept}>
        {info.account ? "Bli med som " + info.account : "Logg inn med eksisterende konto"}
      </button>
      <button class="btn" disabled={busy} onClick={() => setMode(info.account ? "login" : "new")}>
        {info.account ? "Bytt konto" : "Opprett ny konto"}
      </button>
      <a href="/">Til forsiden</a>
    </Shell>;
  }

  return (
    <Shell>
      {newPhone ? (
        <>
          <h2 style={{ fontSize: "1.5rem" }}>Ny innlogging for {info.name}</h2>
          <p>Lag innlogging på denne telefonen, så kommer du rett inn igjen. Det du har gjort i appen er der fortsatt.</p>
        </>
      ) : (
        <>
          <h2 style={{ fontSize: "1.5rem" }}>Velkommen, {info.name}!</h2>
          <p>{info.inviter ?? "Du"} har invitert deg til Styrk som {info.roleWord}.</p>
          <div class="field">
            <label for="navn">Hva vil du kalles i appen?</label>
            <input id="navn" class="input" maxLength={60} autoComplete="given-name" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} placeholder="F.eks. Mamma" />
          </div>
        </>
      )}
      <p class="muted small">
        Telefonen spør om fingeravtrykk, ansikt eller PIN-koden din. Det er innloggingen din, uten passord eller e-post.
      </p>
      {(problem || error) && <div class="error">{problem || error}</div>}
      <button class="btn primary big block" onClick={go} disabled={busy || !prepared || (!newPhone && !name.trim())}>
        {newPhone ? "Lag innlogging" : "Bli med"}
      </button>
      {tips && <PasskeyTips />}
    </Shell>
  );
}

export function Login({ onDone }: { onDone: () => void }) {
  const supported = browserSupportsWebAuthn();
  const { prepared, error, refresh } = usePrepared(() => api.post("/auth/login/options"), supported);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tips, setTips] = useState(false);
  if (!supported) return <Shell><NoPasskeys /></Shell>;

  const go = async () => {
    if (!prepared) return;
    setBusy(true);
    setProblem(null);
    const started = Date.now();
    try {
      const response = await startAuthentication({ optionsJSON: prepared.options });
      await api.post("/auth/login/verify", { challengeId: prepared.challengeId, response });
      onDone();
    } catch (e) {
      const ms = Date.now() - started;
      report("login", e, ms);
      setProblem(passkeyError(e, ms));
      setTips((e as { name?: string })?.name === "NotAllowedError");
      refresh();
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h2 style={{ fontSize: "1.5rem" }}>Logg inn</h2>
      <p>Bruk fingeravtrykk, ansikt eller PIN-koden på telefonen.</p>
      {(problem || error) && <div class="error">{problem || error}</div>}
      <button class="btn primary big block" onClick={go} disabled={busy || !prepared}>Logg inn</button>
      {tips && <PasskeyTips />}
      <p class="muted small">
        Første gang? Åpne invitasjonslenken du fikk fra instruktøren din. Ny telefon? Be instruktøren om en ny innloggingslenke.
      </p>
    </Shell>
  );
}
