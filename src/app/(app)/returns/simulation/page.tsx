import type { Metadata } from "next";
import Link from "next/link";
import { num } from "@/components/control/parts";
import { SimPlayer } from "@/components/control/sim-player";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { inSimulation } from "@/server/db";
import { CONTROL_SCENARIOS, CONTROL_SCENARIO_KEYS, loadControlSim, type Figures } from "@/server/control/simulation";

export const metadata: Metadata = { title: "Inventory & Exception Simulation" };

const LABELS: [keyof Figures, string][] = [
  ["physical", "Physical stock, all units"], ["available", "Available"], ["held", "On hold"], ["vendorReturn", "Awaiting vendor return"], ["openExceptions", "Open exceptions"], ["equipmentDown", "Equipment unavailable"],
];

export default async function Simulation() {
  const active = await inSimulation();
  const state = active ? await loadControlSim() : null;
  const scenario = state ? CONTROL_SCENARIOS[state.scenario] : null;
  const next = state && scenario ? scenario.steps[state.index] : null;
  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/simulation" title="Run Inventory and Exception Simulation" description="Runs on a separate copy of the data. Recorded stock, orders and history are never touched." />
      <Section title="Scenarios">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {CONTROL_SCENARIO_KEYS.map((key) => (
            <div key={key} className={`panel flex flex-col gap-2 p-3 text-sm ${state?.scenario === key ? "ring-2 ring-primary" : ""}`}>
              <p className="font-semibold">{key}. {CONTROL_SCENARIOS[key].title}</p>
              <p className="flex-1 text-xs text-muted-foreground">{CONTROL_SCENARIOS[key].about}</p>
              <ActionForm op="c.simStart" data={{ scenario: key }} label={state?.scenario === key ? "Start again" : "Start"} variant="outline" />
            </div>
          ))}
        </div>
      </Section>
      {state && scenario && (
        <>
          <Section title={`${state.scenario}. ${scenario.title}`} description={`Step ${state.index} of ${scenario.steps.length}. Simulated time ${when(new Date(state.clock))}.`}>
            <ol className="mb-3 flex gap-1 overflow-x-auto pb-1">
              {scenario.steps.map((s, i) => (
                <li key={s.title} aria-current={i === state.index ? "step" : undefined} className={`min-w-32 flex-1 rounded-md border px-2 py-1.5 text-xs ${i < state.index ? "border-tone-success-fg bg-tone-success text-tone-success-fg" : i === state.index ? "border-primary font-semibold ring-2 ring-primary/40" : "text-muted-foreground"}`}>
                  <span className="block">{i < state.index ? "✓ " : ""}{s.stage}</span><span className="block">{s.title}</span>
                </li>
              ))}
            </ol>
            <SimPlayer finished={!next} />
          </Section>
          <div className="grid gap-4 xl:grid-cols-2">
            <Section title="What happened">
              {state.log.length ? (
                <ol className="space-y-2 text-sm">
                  {state.log.map((e, i) => (
                    <li key={i}><span className="text-xs text-muted-foreground">{when(new Date(e.at))} · {e.stage}</span><br />{e.text} {e.href && <Link href={e.href} className="text-primary underline">Open</Link>}</li>
                  ))}
                </ol>
              ) : <p className="text-sm text-muted-foreground">Press Next step to begin.</p>}
            </Section>
            <Section title="Before and now">
              <Grid head={["Figure", "Before", "Now", "Change"]} empty="" rows={LABELS.map(([key, label]) => [label, num(state.before[key]), num(state.now[key]), `${state.now[key] >= state.before[key] ? "+" : ""}${num(state.now[key] - state.before[key])}`])} />
              <p className="mt-2 text-xs text-muted-foreground">Unit totals add pieces and coils only to show direction of change; ledger records keep them apart.</p>
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
