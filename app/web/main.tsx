import { useWorkout } from "./workout";
import { render } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import "./style.css";
import { api, ApiError, positions, savedWorkout, SavedWorkout, transient, screens } from "./api";
import { errorText, Icon, Loading, Nav, NavItem, Toaster } from "./ui";
import { TrainingAlerts, Inbox, refreshPush, registerServiceWorker } from "./notify";
import { LevelUp, PerformerHome, PerformerProgress, PerformerSession } from "./performer";
import { EditSession, INSTRUCTOR_INVITE_ROLES, InviteScreen, Message, Overview, PerformerDetail } from "./instructor";
import { ADMIN_INVITE_ROLES, AdminUsers } from "./admin";

function SignIn({ code, onDone }: {code?: string; onDone: () => void}) {
  const [screen, setScreen] = useState<typeof import("./onboarding")>();
  const [failed, setFailed] = useState(false);
  useEffect(() => { import("./onboarding").then(setScreen, () => setFailed(true)); }, []);
  if (failed) return <button class="btn" onClick={() => location.reload()}>Prøv igjen</button>;
  if (!screen) return <Loading />;
  return code ? <screen.InviteRedeem code={code} /> : <screen.Login onDone={onDone} />;
}

interface Me {
  status: "ok" | "login";
  user?: { id: number; name: string; roles: string[] };
  build?: string;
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
  const [offline, setOffline] = useState<SavedWorkout | null>(null);
  const hash = useHash();
  const overviewScroll = useRef(0);
  const [filter, setFilter] = useState("all");
  const workout = useWorkout(me?.user?.roles.includes("performer") ? me.user.id : offline?.userId);

  const load = useCallback(async (event?: Event) => {
    try {
      const m = await api.get<Me>("/me");
      // Ignore the initial version check to prevent reload loops on stale networks.
      if (!event) delete m.build;
      setOffline(null);
      setMe(m);
      setError(null);
      refreshPush(m.vapidKey ?? null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setOffline(null);
        setMe({ status: "login" });
      } else {
        if (transient(e)) setOffline(savedWorkout());
        setError(errorText(e));
      }
    }
  }, []);

  useEffect(() => {
    load();
    registerServiceWorker();
    const onVisible = (event: Event) => navigator.onLine && !document.hidden && load(event);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [load]);

  // Only reload on a safe landing screen. Recheck after navigation and sync,
  // including the undo window after finishing a workout.
  useEffect(() => {
    if (!me?.build || me.build === "__BUILD__" || document.hidden || !navigator.onLine) return;
    if (workout.changes || location.pathname !== "/" || !/^#\/[pia]?$/.test(location.hash || "#/")) return;
    const plan = savedWorkout();
    if (plan && [plan.session, ...plan.others].some(s => !s.completedAt &&
      (positions(plan.userId, plan.week).rows[s.id] || s.exercises.some(e => e.done)))) return;
    location.reload();
  }, [me, hash, workout.changes]);

  const updateUnread = useCallback((unread: number) => {
    setMe((current) => current && current.unread !== unread ? { ...current, unread } : current);
  }, []);

  useEffect(() => {
    const onPush = (event: MessageEvent) => {
      if (event.data?.type === "unread") {
        screens.delete("/performer/home");
        updateUnread(event.data.count);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onPush);
    return () => navigator.serviceWorker?.removeEventListener("message", onPush);
  }, [updateUnread]);

  useEffect(() => {
    if (!me && offline) {
      if (!location.hash.startsWith("#/p/session") && location.hash !== "#/p/level") location.hash = "#/p/session";
      window.addEventListener("workout-saved", load);
      // Only poll for a service outage. A disconnected phone wakes via "online".
      const retry = navigator.onLine ? window.setTimeout(load, 15000) : undefined;
      const pause = () => clearTimeout(retry);
      window.addEventListener("offline", pause);
      return () => {
        pause();
        window.removeEventListener("offline", pause);
        window.removeEventListener("workout-saved", load);
      };
    }
  }, [me, offline, load]);

  const invite = location.pathname.match(/^\/invite\/([A-Za-z0-9-]+)$/);
  if (invite) return <SignIn code={invite[1]} onDone={load} />;
  if (!me && offline) {
    return <div class="app">
      <PerformerSession key={hash} selected={Number(new URLSearchParams(hash.split("?")[1]).get("session"))} userId={offline.userId} workout={workout} offline={offline} />
      <Toaster />
    </div>;
  }
  if (error && !me)
    return (
      <div class="screen">
        <div class="error">{error}</div>
        <button class="btn" onClick={() => location.reload()}>Last inn på nytt</button>
      </div>
    );
  if (!me) return <Loading />;
  if (me.status === "login") return <SignIn onDone={load} />;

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
    if (path === "/p/session") (screen = <PerformerSession key={hash} selected={Number(query.get("session"))} userId={user.id} workout={workout} />), (nav = []);
    else if (path === "/p/level") return <LevelUp />;
    else if (path === "/p/progress") screen = <PerformerProgress />;
    else if (path === "/p/inbox") screen = <Inbox role="performer" vapidKey={vapid} onRead={() => updateUnread(0)} name={user.name} />;
    else screen = <PerformerHome workout={workout} userId={user.id} vapidKey={vapid} onUnread={updateUnread} />;
  } else if (area === "a" && isAdmin) {
    nav = [
      ...(isInstructor ? [{ href: "#/i", label: "Deltakere", icon: Icon.people }] : []),
      { href: "#/a", label: "Brukere", icon: Icon.shield },
      { href: "#/i/inbox", label: "Varsler", icon: Icon.bell, badge: unread },
    ];
    if (path === "/a/invite") (screen = <InviteScreen roles={ADMIN_INVITE_ROLES} back="#/a" />), (nav = []);
    else if (path === "/a/alerts") screen = <TrainingAlerts role="admin" />;
    else screen = <AdminUsers meId={user.id} />;
  } else if (isInstructor) {
    nav = [
      { href: "#/i", label: "Deltakere", icon: Icon.people },
      ...(isAdmin ? [{ href: "#/a", label: "Brukere", icon: Icon.shield }] : []),
      { href: "#/i/inbox", label: "Varsler", icon: Icon.bell, badge: unread },
    ];
    if ((m = path.match(/^\/i\/p\/(\d+)\/edit$/))) (screen = <EditSession week={query.get("week")} key={hash} target={query.get("session")}  id={m[1]} owner={user.id} />), (nav = []);
    else if ((m = path.match(/^\/i\/p\/(\d+)$/))) (screen = <PerformerDetail id={m[1]} meId={user.id} />), (nav = []);
    else if (path === "/i/message") (screen = <Message query={query} />), (nav = []);
    else if (path === "/i/invite") (screen = <InviteScreen roles={INSTRUCTOR_INVITE_ROLES} back="#/i" />), (nav = []);
    else if (path === "/i/inbox") screen = <Inbox role="instructor" vapidKey={vapid} onRead={() => updateUnread(0)} name={user.name} />;
    else screen = <Overview key={user.id} vapidKey={vapid} scroll={overviewScroll} filter={filter} setFilter={setFilter} />;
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
        <a href={switchTo.href} class="btn ghost" style={{ alignSelf: "flex-end", margin: "8px 12px -16px 0", fontSize: "0.875rem" }}>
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
