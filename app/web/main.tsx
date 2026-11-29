import { render } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import "./style.css";
import { api } from "./api";
import { ApiError } from "./api";
import { errorText, Icon, Loading, Nav, NavItem, Toaster } from "./ui";
import { Inbox, refreshPush, registerServiceWorker } from "./notify";
import { LevelUp, PerformerHome, PerformerProgress, PerformerSession } from "./performer";
import { EditSession, INSTRUCTOR_INVITE_ROLES, InviteScreen, Message, Overview, PerformerDetail } from "./instructor";
import { ADMIN_INVITE_ROLES, AdminUsers } from "./admin";
import { InviteRedeem, Login } from "./onboarding";

interface Me {
  status: "ok" | "login";
  user?: { id: number; name: string; roles: string[] };
  unread?: number;
  vapidKey?: string | null;
}

function useHash() {
  const [hash, setHash] = useState(location.hash || "#/");
  useEffect(() => {
    const on = () => {
      setHash(location.hash || "#/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    setHash(location.hash || "#/"); // in case it changed before the listener was attached
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hash = useHash();

  const load = useCallback(async () => {
    try {
      const m = await api.get<Me>("/me");
      setMe(m);
      setError(null);
      refreshPush(m.vapidKey ?? null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe({ status: "login" });
      else setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    load();
    registerServiceWorker();
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // Refresh the unread badge whenever the screen changes.
  useEffect(() => {
    if (me?.status === "ok") load();
  }, [hash]);

  const invite = location.pathname.match(/^\/invite\/([A-Za-z0-9-]+)$/);
  if (invite) return <InviteRedeem code={invite[1]} />;
  if (error)
    return (
      <div class="screen">
        <div class="error">{error}</div>
        <button class="btn" onClick={() => location.reload()}>Last inn på nytt</button>
      </div>
    );
  if (!me) return <Loading />;
  if (me.status === "login") return <Login onDone={load} />;

  const user = me.user!;
  const roles = user.roles;
  const isPerformer = roles.includes("performer");
  const isInstructor = roles.includes("instructor");
  const isAdmin = roles.includes("admin");
  const unread = me.unread ?? 0;
  const vapid = me.vapidKey ?? null;

  const [path, queryString] = hash.slice(1).split("?");
  const query = new URLSearchParams(queryString || "");
  const area = path.split("/")[1] || (isInstructor ? "i" : isPerformer ? "p" : isAdmin ? "a" : "p");

  let screen: preact.JSX.Element | null = null;
  let nav: NavItem[] = [];
  let m: RegExpMatchArray | null;

  if (area === "p" && isPerformer) {
    nav = [
      { href: "#/p", label: "Hjem", icon: Icon.home },
      { href: "#/p/progress", label: "Fremgang", icon: Icon.chart },
      { href: "#/p/inbox", label: "Varsler", icon: Icon.bell, badge: unread },
    ];
    if (path === "/p/session") (screen = <PerformerSession />), (nav = []);
    else if (path === "/p/level") return <LevelUp />;
    else if (path === "/p/progress") screen = <PerformerProgress />;
    else if (path === "/p/inbox") screen = <Inbox vapidKey={vapid} onRead={load} name={user.name} />;
    else screen = <PerformerHome vapidKey={vapid} />;
  } else if (area === "a" && isAdmin) {
    nav = [
      ...(isInstructor ? [{ href: "#/i", label: "Deltakere", icon: Icon.people }] : []),
      { href: "#/a", label: "Brukere", icon: Icon.shield },
      { href: "#/i/inbox", label: "Varsler", icon: Icon.bell, badge: unread },
    ];
    if (path === "/a/invite") (screen = <InviteScreen roles={ADMIN_INVITE_ROLES} back="#/a" />), (nav = []);
    else screen = <AdminUsers meId={user.id} />;
  } else if (isInstructor) {
    nav = [
      { href: "#/i", label: "Deltakere", icon: Icon.people },
      ...(isAdmin ? [{ href: "#/a", label: "Brukere", icon: Icon.shield }] : []),
      { href: "#/i/inbox", label: "Varsler", icon: Icon.bell, badge: unread },
    ];
    if ((m = path.match(/^\/i\/p\/(\d+)\/edit$/))) (screen = <EditSession id={m[1]} />), (nav = []);
    else if ((m = path.match(/^\/i\/p\/(\d+)$/))) (screen = <PerformerDetail id={m[1]} meId={user.id} />), (nav = []);
    else if (path === "/i/message") (screen = <Message query={query} />), (nav = []);
    else if (path === "/i/invite") (screen = <InviteScreen roles={INSTRUCTOR_INVITE_ROLES} back="#/i" />), (nav = []);
    else if (path === "/i/inbox") screen = <Inbox vapidKey={vapid} onRead={load} name={user.name} />;
    else screen = <Overview vapidKey={vapid} />;
  } else if (isPerformer) {
    location.hash = "#/p";
    return <Loading />;
  } else {
    screen = (
      <div class="screen">
        <p style={{ fontWeight: 600 }}>Du har ingen rolle i Styrk ennå. Be en admin om hjelp.</p>
      </div>
    );
  }

  const current = nav.find((n) => n.href === `#${path}`)?.href ?? nav[0]?.href ?? "";
  const switchTo = isPerformer && isInstructor ? (area === "p" ? { href: "#/i", label: "Til instruktør" } : { href: "#/p", label: "Til min trening" }) : null;

  return (
    <div class={`app ${nav.length ? "with-nav" : ""}`}>
      {switchTo && nav.length > 0 && (
        <a href={switchTo.href} class="btn ghost" style={{ alignSelf: "flex-end", margin: "8px 12px -16px 0", fontSize: "14px" }}>
          {switchTo.label}
        </a>
      )}
      {screen}
      {nav.length > 0 && <Nav items={nav} current={current} />}
      <Toaster />
    </div>
  );
}

render(<App />, document.getElementById("root")!);
