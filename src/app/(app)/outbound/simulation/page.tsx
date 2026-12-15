import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { getDb, inSimulation } from "@/server/db";
import { metrics, SCENARIOS, type Metrics, type ScenarioKey } from "@/server/outbound/scenarios";
import { prepareDemoDay, startFulfilment } from "@/server/sim-actions";
import { loadOutbound } from "@/server/sim";

export const metadata = { title: "Run Fulfilment Simulation" };

const ROWS: [keyof Metrics, string, string][] = [
  ["physical", "Physical stock in the building", "units"],
  ["available", "Available to promise", "units"],
  ["reserved", "Reserved", "units"],
  ["forward", "In forward pick locations", "units"],
  ["reserveUsed", "Reserve positions occupied", "positions"],
  ["completed", "Orders dispatched", "orders"],
  ["linesPicked", "Lines picked", "lines"],
  ["processingMinutes", "Average confirm to dispatch", "min"],
  ["onTimeDispatch", "Dispatched by the due time", "%"],
  ["exceptions", "Open exceptions", "exceptions"],
];

export default async function FulfilmentSimulation() {
  const state = (await inSimulation()) ? await loadOutbound() : null;
  const now = state ? await metrics(await getDb()) : null;
  return (
    <>
      <ModuleHeader module="outbound" current="/outbound/simulation" title="Run Fulfilment Simulation" description="Scenarios run on a separate copy of the data through the same services and ledger as the screens. Recorded work is never touched. All timings and equipment are simulated." />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(SCENARIOS) as ScenarioKey[]).map((key) => (
          <form key={key} action={startFulfilment} className={`panel flex flex-col gap-2 p-4 ${state?.scenario === key ? "border-primary" : ""}`}>
            <h2 className="text-sm font-semibold">{key}. {SCENARIOS[key].title}</h2>
            <p className="flex-1 text-xs text-muted-foreground">{SCENARIOS[key].about}</p>
            <input type="hidden" name="scenario" value={key} />
            <Button type="submit" variant={state?.scenario === key ? "default" : "outline"}>
              {state?.scenario === key ? "Restart" : "Start"} scenario {key}
            </Button>
          </form>
        ))}
        <form action={prepareDemoDay} className="panel flex flex-col gap-2 p-4">
          <h2 className="text-sm font-semibold">Demonstration day</h2>
          <p className="flex-1 text-xs text-muted-foreground">Today with 40 simulated orders in progress, to operate by hand on every screen.</p>
          <input type="hidden" name="profile" value="QUICK" />
          <Button type="submit" variant="outline">Prepare Demo Day</Button>
        </form>
      </div>

      {state && now && (
        <>
          <Section title={`Scenario ${state.scenario}: progress`} description="Use the bar at the top to play, pause or step.">
            <ol className="flex flex-wrap gap-1">
              {SCENARIOS[state.scenario].steps.map((s, i) => (
                <li key={i} aria-current={i === state.index ? "step" : undefined} className={`rounded px-2 py-1 text-xs ${i < state.index ? "bg-tone-success text-tone-success-fg" : i === state.index ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                  {s.title}
                </li>
              ))}
            </ol>
            {state.orderNos.length > 0 && (
              <p className="mt-3 text-sm">
                Records: {state.orderNos.map((o) => <span key={o} className="mr-2"><CodeLink href={`/orders/${o}`}>{o}</CodeLink></span>)}
                {state.shipmentNos.map((o) => <span key={o} className="mr-2"><CodeLink href={`/outbound/loading?shipment=${o}`}>{o}</CodeLink></span>)}
                <CodeLink href={`/journey?q=${state.scenario === "G" ? "CB-ENC-36" : state.orderNos[0]}`}>Product Journey</CodeLink>
              </p>
            )}
          </Section>
          <Section title="Before and after">
            <Grid
              head={["Measure", "Before", "Now", "Change"]}
              empty=""
              rows={ROWS.map(([key, label, unit]) => {
                const a = state.before[key];
                const b = now[key];
                return [label, a === null ? "–" : `${a} ${unit}`, b === null ? "–" : `${b} ${unit}`, a === null || b === null ? "–" : `${b - a > 0 ? "+" : ""}${b - a}`];
              })}
            />
          </Section>
          <Section title="Event log">
            <Grid head={["Simulated time", "Stage", "What happened"]} empty="Press Play or Next event." rows={[...state.log].reverse().map((e) => [when(new Date(e.at)), e.stage, e.text])} />
          </Section>
        </>
      )}
    </>
  );
}
