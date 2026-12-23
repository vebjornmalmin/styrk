import { api } from "./api";
import { errorText, Failed, Loading, toast, useData, when } from "./ui";
import { NewPhoneLink } from "./instructor";

const ROLE: Record<string, string> = { admin: "admin", instructor: "instruktør", performer: "deltaker" };

export function AdminUsers({ meId }: { meId: number }) {
  const { data, error, reload } = useData<{ id: number; name: string; created_at: string; roles: string[]; passkeys: number; last_seen: string | null }[]>(
    "/admin/users",
  );
  if (error) return <Failed error={error} retry={reload} />;
  if (!data) return <Loading />;
  const remove = async (id: number, name: string) => {
    if (!confirm(`Fjerne ${name} fra Styrk? All historikk for ${name} slettes, og det kan ikke angres.`)) return;
    try {
      await api.del(`/admin/users/${id}`);
      toast(`${name} er fjernet`);
      reload();
    } catch (e) {
      toast(errorText(e));
    }
  };
  return (
    <div class="screen">
      <h1 class="title">Brukere</h1>
      <a class="btn primary block" href="#/a/invite">Inviter instruktør eller admin</a>
      <a class="btn ghost block" href="#/a/alerts">Treningsvarsler for hele appen</a>
      {data.map((u) => (
        <div class="card flat stack" style={{ gap: "6px" }}>
          <div class="row" style={{ alignItems: "flex-start" }}>
            <div class="grow">
              <p style={{ fontWeight: 700 }}>{u.name}</p>
              <p class="small" style={{ marginTop: "2px" }}>{u.roles.map((r) => ROLE[r] ?? r).join(", ")} · med siden {when(u.created_at)}</p>
              <p class="muted small">
                {u.passkeys === 1 ? "1 telefon" : `${u.passkeys} telefoner`}
                {u.last_seen ? ` · sist innom ${when(u.last_seen)}` : ""}
              </p>
            </div>
            {u.id !== meId && <button class="btn ghost" onClick={() => remove(u.id, u.name)}>Fjern</button>}
          </div>
          <NewPhoneLink userId={u.id} name={u.name} />
        </div>
      ))}
    </div>
  );
}

export const ADMIN_INVITE_ROLES = [
  { id: "instructor", label: "Instruktør", help: "En instruktør får sin egen gruppe og kan invitere deltakere og koinstruktører." },
  { id: "admin", label: "Admin", help: "En admin kan i tillegg invitere instruktører og fjerne brukere." },
];
