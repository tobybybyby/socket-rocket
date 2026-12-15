"use client";

/** Baseline against proposed, calculated in the browser. It reads no stock and writes none. */
import { useState, useTransition } from "react";
import { Toast } from "@/components/forms";
import { BASELINE, calculate, INPUT_LABELS, PRESETS, reallocation, type Inputs, type Result } from "@/domain/analytics/planning";
import { costs, type Rates } from "@/domain/analytics/cost";
import type { ActionState } from "@/server/actions";
import { deleteScenario, saveScenario } from "@/server/analytics/actions";
import { Chart } from "./chart";

export interface Saved { id: number; name: string; inputs: Inputs }

const n1 = (v: number | null) => (v === null || !Number.isFinite(v) ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: 1 }));
const n2 = (v: number) => v.toFixed(2);

/** Planned picking, packing and replenishment labour priced at entered rates; other costs are not projected. */
function projectedCost(r: Result, rates: Rates | null) {
  if (!rates) return null;
  const parts: [number, keyof Rates][] = [[r.hours.picking, "labourPicker"], [r.hours.packing, "labourPacker"], [r.hours.replenishment + r.hours.putaway, "labourDriver"], [r.hours.loading, "labourDispatch"], [r.hours.qc, "labourOther"]];
  if (parts.some(([, k]) => rates[k] === undefined)) return null;
  return parts.reduce((n, [h, k]) => n + h * rates[k]!.value, 0);
}
export type { costs };

const CALCULATOR_KEYS: (keyof Inputs)[] = ["orders", "linesPerOrder", "multiplier", "mixCarton", "mixFlow", "mixWire", "wave1Share", "rateCarton", "rateFlow", "rateWire", "pickers", "workforce", "shiftHours", "breakHours", "absenceRate", "wave1Hours", "wave2Hours", "reachTrucks", "palletTrucks"];

export function Simulator({ mode, saved, canSave, rates }: { mode: "requirements" | "scenarios"; saved: Saved[]; canSave: boolean; rates: Rates | null }) {
  const [baseKey, setBaseKey] = useState("A");
  const [proposed, setProposed] = useState<Inputs>(mode === "requirements" ? PRESETS.A.inputs : PRESETS.B.inputs);
  const [current, setCurrent] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [state, setState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const bases: Record<string, { label: string; inputs: Inputs }> = { ...PRESETS, ...Object.fromEntries(saved.map((s) => [`s${s.id}`, { label: `Saved: ${s.name}`, inputs: s.inputs }])) };
  const baseline = bases[baseKey]?.inputs ?? BASELINE;
  const a = calculate(baseline);
  const b = calculate(proposed);
  const keys = mode === "requirements" ? CALCULATOR_KEYS : (Object.keys(INPUT_LABELS) as (keyof Inputs)[]);
  const groups = [...new Set(keys.map((k) => INPUT_LABELS[k][0]))];

  const load = (key: string) => {
    setProposed(bases[key].inputs);
    const match = saved.find((s) => `s${s.id}` === key);
    setCurrent(match?.id ?? null);
    setName(match?.name ?? "");
  };
  const save = (id: number | undefined, as: string) => start(async () => setState(await saveScenario({ id, name: as, inputs: proposed as unknown as Record<string, number> })));

  const rows: [string, string, string, boolean?][] = [
    ["Order lines", n1(a.lines), n1(b.lines)],
    ["Picking labour, h", n2(a.hours.picking), n2(b.hours.picking)],
    ...(["carton", "flow", "wire"] as const).map((k): [string, string, string] => [`· ${k === "carton" ? "Full-carton" : k === "flow" ? "Carton-flow" : "Wire"}, h`, n2(a.hours[k]), n2(b.hours[k])]),
    ["QC, h", n1(a.hours.qc), n1(b.hours.qc)], ["Put-away, h", n1(a.hours.putaway), n1(b.hours.putaway)], ["Replenishment, h", n1(a.hours.replenishment), n1(b.hours.replenishment)], ["Packing, h", n1(a.hours.packing), n1(b.hours.packing)], ["Loading, h", n1(a.hours.loading), n1(b.hours.loading)],
    ["All labour, h", n1(a.hours.total), n1(b.hours.total), true],
    ["Available labour, h", n1(a.availableHours), n1(b.availableHours)],
    ["Surplus (+) or shortage (−), h", n1(a.surplusHours), n1(b.surplusHours), true],
    ["Overtime needed, h", n1(a.overtimeHours), n1(b.overtimeHours)],
    ...a.waves.flatMap((w, i): [string, string, string][] => [
      [`${w.name}: concurrent pickers (fraction)`, n2(w.concurrent), n2(b.waves[i].concurrent)],
      [`${w.name}: whole people, pooled / by zone`, `${w.pooled} / ${w.byZone}`, `${b.waves[i].pooled} / ${b.waves[i].byZone}`],
      [`${w.name}: picking finishes after, h`, `${n2(w.finishes ?? NaN)} of ${w.window}`, `${n2(b.waves[i].finishes ?? NaN)} of ${b.waves[i].window}`],
    ]),
    ["Backlog lines", n1(a.backlogLines), n1(b.backlogLines)],
    ["Reserve occupancy, %", n1(a.reservePct), n1(b.reservePct)], ["Outbound staging need, %", n1(a.stagingPct), n1(b.stagingPct)], ["Vendor-return area, %", n1(a.rtvPct), n1(b.rtvPct)], ["Reach-truck travel load, %", n1(a.truckPct), n1(b.truckPct)],
    ["Projected labour cost, ₫", n1(projectedCost(a, rates)), n1(projectedCost(b, rates))],
    ["Main constraint", a.constraint, b.constraint],
    ["Dispatch risk", a.risk, b.risk, true],
  ];
  const chart = (["picking", "qc", "putaway", "replenishment", "packing", "loading"] as const).map((k) => ({ label: k[0].toUpperCase() + k.slice(1), baseline: +a.hours[k].toFixed(1), proposed: +b.hours[k].toFixed(1) }));
  const move = reallocation(proposed);

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-3 p-3 print:hidden">
        <label className="grid gap-1 text-xs text-muted-foreground">Baseline
          <select className="field text-foreground" value={baseKey} onChange={(e) => setBaseKey(e.target.value)}>
            {Object.entries(bases).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">Load into proposed
          <select className="field text-foreground" value="" onChange={(e) => e.target.value && load(e.target.value)}>
            <option value="">Choose a preset or saved scenario</option>
            {Object.entries(bases).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        {canSave && mode === "scenarios" && (
          <>
            <label className="grid gap-1 text-xs text-muted-foreground">Scenario name<input className="field text-foreground" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
            {current !== null && <button type="button" disabled={pending} className="rounded-md border px-3 py-1.5 text-sm" onClick={() => save(current, name)}>Save or rename</button>}
            <button type="button" disabled={pending} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground" onClick={() => { setCurrent(null); save(undefined, name); }}>{current === null ? "Save as new" : "Duplicate"}</button>
            {current !== null && <button type="button" disabled={pending} className="rounded-md border px-3 py-1.5 text-sm" onClick={() => start(async () => { setState(await deleteScenario(current)); setCurrent(null); })}>Delete</button>}
          </>
        )}
        <Toast state={state} />
      </div>
      {PRESETS[baseKey] && <p className="text-xs text-muted-foreground">Baseline: {PRESETS[baseKey].about}</p>}
      <div className="grid gap-4 xl:grid-cols-[22rem_1fr]">
        <form className="panel space-y-3 p-3" aria-label="Proposed conditions" onSubmit={(e) => e.preventDefault()}>
          <h2 className="text-sm font-semibold">Proposed conditions</h2>
          {groups.map((g) => (
            <details key={g} open={g === "Demand" || g === "Workforce"}>
              <summary className="cursor-pointer text-sm font-medium">{g}</summary>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {keys.filter((k) => INPUT_LABELS[k][0] === g).map((k) => (
                  <label key={k} className="grid content-end gap-1 text-xs text-muted-foreground">
                    {INPUT_LABELS[k][1]}
                    <input type="number" min={0} step="any" className={`field w-full text-foreground ${proposed[k] !== baseline[k] ? "border-primary ring-1 ring-primary/40" : ""}`} value={Number.isNaN(proposed[k]) ? "" : proposed[k]} onChange={(e) => setProposed({ ...proposed, [k]: e.target.value === "" ? NaN : Number(e.target.value) })} />
                  </label>
                ))}
              </div>
            </details>
          ))}
        </form>
        <div className="min-w-0 space-y-4">
          {b.errors.length > 0 ? (
            <div role="alert" className="rounded-md bg-tone-danger p-3 text-sm text-tone-danger-fg">{b.errors.map((e) => <p key={e}>{e}</p>)}</div>
          ) : (
            <>
              <section className="panel overflow-x-auto p-3" aria-label="Comparison">
                <table className="w-full text-sm" data-testid="scenario-table">
                  <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5">Measure</th><th className="text-right">Baseline</th><th className="pl-4 text-right">Proposed</th></tr></thead>
                  <tbody>{rows.map(([label, x, y, strong]) => <tr key={label} className={`border-b last:border-0 ${strong ? "font-semibold" : ""}`}><td className="py-1">{label}</td><td className="text-right tabular-nums">{x}</td><td className={`pl-4 text-right tabular-nums ${x !== y ? "text-primary" : ""}`}>{y}</td></tr>)}</tbody>
                </table>
              </section>
              <section className="panel p-3">
                <h2 className="mb-2 text-sm font-semibold">Labour hours by department</h2>
                <Chart kind="bar" data={chart} unit="h" summary="Labour hours, baseline against proposed" series={[{ key: "baseline", label: "Baseline", colour: "#94a3b8" }, { key: "proposed", label: "Proposed", colour: "#2563eb" }]} />
              </section>
              <section className="panel space-y-1 p-3 text-sm">
                <h2 className="font-semibold">What this suggests</h2>
                {b.improvements.length ? <ul className="list-disc pl-5">{b.improvements.map((i) => <li key={i}>{i}</li>)}</ul> : <p>No constraint above capacity in this comparison.</p>}
                {move.eligible && move.after.picking !== null && move.before.picking !== null && (
                  <p>Moving one cross-trained packer to picking: peak picking load {n1(move.before.picking * 100)}% → {n1(move.after.picking * 100)}%, packing load {n1((move.before.packing ?? 0) * 100)}% → {move.after.packing === null ? "nobody left" : `${n1(move.after.packing * 100)}%`}.</p>
                )}
                <p className="text-xs text-muted-foreground">These requirements are theoretical. They are not a feasible staffing schedule: qualifications, overlapping work, breaks, equipment and non-picking jobs still have to be planned on the Shift planning screen.</p>
              </section>
              <details className="panel p-3 text-xs text-muted-foreground">
                <summary className="cursor-pointer text-sm font-medium text-foreground">Formulas and assumptions</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>Lines = orders × lines per order × demand multiplier. Zone hours = lines × share ÷ rate.</li>
                  <li>Concurrent pickers = zone hours in the wave ÷ wave duration. Pooled rounds the sum up; by zone rounds each zone up.</li>
                  <li>Available hours = (workforce − absences) × (shift − breaks + overtime).</li>
                  <li>Conveyor outage slows the carton-flow and packing share of the picking window to the fallback rate.</li>
                  <li>Reach-truck load counts put-away and replenishment minutes only; lifting is not modelled.</li>
                  <li>Aggregate capacity model, not a discrete-event simulation: no queue length, completion clock time or OTIF is predicted.</li>
                  <li>Projected cost covers labour hours at entered rates only, and is blank while a rate is missing.</li>
                </ul>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
