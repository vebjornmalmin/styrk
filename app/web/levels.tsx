import { useState } from "preact/hooks";
import { api } from "./api";
import { errorText, toast } from "./ui";

export type Step = { sessions:number; name:string; description:string };

export function levelGoal(plan: Step[], level: number) {
  return plan[Math.min(level, plan.length) - 1]?.sessions;
}

export function LevelEditor({ id, plan, revision, reload }: {
  id:string; plan:Step[]; revision:number; reload:()=>Promise<unknown>
}) {
  const [steps, setSteps] = useState(plan);
  const [busy, setBusy] = useState(false);
  const add = () => setSteps([...steps, {sessions:1, name:"", description:""}]);
  return <details class="card">
    <summary>Nivåplan · {plan.length ? "Økter" : "Uker"}</summary>
    <form class="stack" onSubmit={async e => {
      e.preventDefault();
      setBusy(true);
      try {
        await api.put(`/programs/${id}/levels`, {revision, levels:steps});
        await reload();
        toast("Nivåplan lagret");
      } catch (err) { toast(errorText(err)); }
      finally { setBusy(false); }
    }}>
      <p class="small">Oppnådde nivåer beholdes.</p>
      {steps.length ? <>
        <p class="small">Planøkter siden siste opprykk teller. Lavere mål kan gi opprykk straks.</p>
        {steps.map((step,i) => {
          const edit = (patch:Partial<Step>) => setSteps(steps.map((s,j) => i === j ? {...s,...patch} : s));
          return <fieldset class="card flat stack" style={{minWidth:0}}>
            <legend>Nivå {i+1}</legend>
            <label>Navn<input class="input" maxLength={40} value={step.name} onInput={e => edit({name:e.currentTarget.value})} /></label>
            <label>Beskrivelse<textarea class="input" maxLength={300} rows={2} value={step.description} onInput={e => edit({description:e.currentTarget.value})} /></label>
            <label>Økter til nivå {i+2}<input class="input" type="number" inputMode="numeric" min={1} max={365} required value={step.sessions || ""} onInput={e => edit({sessions:Number(e.currentTarget.value)})} /></label>
            <button type="button" class="btn" onClick={() => setSteps(steps.filter((_,j) => j !== i))}>Fjern nivå {i+1}</button>
          </fieldset>;
        })}
        <small>Siste mål gjentas. Fjern alle nivåer for å telle uker.</small>
      </> : <p>Legg til nivåer for å telle økter.</p>}
      {steps.length < 100 && <button type="button" class="btn dashed" onClick={add}>Legg til nivå {steps.length+1}</button>}
      <button class="btn primary" disabled={busy || steps === plan}>Lagre nivåplan</button>
    </form>
  </details>;
}
