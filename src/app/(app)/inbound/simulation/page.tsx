import type { Metadata } from "next";
import { Grid, hhmm, SubNav } from "@/components/inbound/parts";
import { Facts, PageHeader, Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { duration } from "@/domain/inbound";
import { getDb, inSimulation } from "@/server/db";
import { loadSim, metrics, SCENARIOS, simSummary, type SimMetrics } from "@/server/sim";
import { startSimulation } from "@/server/sim-actions";
import { isDemoMode, requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Inbound simulation" };

const show = (m: SimMetrics): Record<string, string> => ({
  "Physical stock of the three products (pieces)": m.physical.toLocaleString("en-US"),
  "Available stock of the three products (pieces)": m.available.toLocaleString("en-US"),
  "Reserve positions occupied": `${m.reserveUsed} of ${m.reserveTotal} (${((m.reserveUsed / m.reserveTotal) * 100).toFixed(1)}%)`,
  "Holding units in quarantine": String(m.quarantine),
  "Staging positions occupied": `${m.staging} of 21`,
  "QC pass rate of this shipment": m.passRate === null ? "–" : `${m.passRate}%`,
  "Shipment dock-to-stock": duration(m.dockToStock),
  "Open exceptions": String(m.exceptions),
});

export default async function Simulation() {
  await requireUser();
  const running = await inSimulation();
  const state = running ? await loadSim() : null;
  const db = await getDb();
  const after = state ? await metrics(db, state.flow.asnNo) : null;
  const summary = state ? await simSummary(db, state.flow.asnNo) : null;

  return (
    <div className="space-y-4">
      <PageHeader title="Run inbound simulation" description="One container of 21 pallets, from the ASN to reserve racking, through the same rules and ledger as real work." />
      <SubNav module="inbound" current="/inbound/simulation" />
      {!isDemoMode() && <p className="text-sm">The simulation is available in Demo Mode only.</p>}

      {isDemoMode() && (
        <Section title={state ? "Start another scenario" : "Choose a scenario"} description="Each run works on a fresh copy of the data. Your recorded transactions are not changed, and leaving the simulation brings you back to them.">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {Object.entries(SCENARIOS).map(([key, s]) => (
              <form key={key} action={startSimulation} className={`flex flex-col gap-2 rounded-lg border p-3 ${state?.scenario === key ? "border-primary bg-tone-info" : ""}`}>
                <input type="hidden" name="scenario" value={key} />
                <p className="text-sm font-semibold">
                  {key}. {s.title}
                </p>
                <p className="flex-1 text-xs text-muted-foreground">{s.about}</p>
                <Button type="submit" size="lg">
                  Run scenario {key}
                </Button>
              </form>
            ))}
          </div>
        </Section>
      )}

      {state && after && (
        <>
          <Section title="Before and after" description="Before: when the scenario was loaded. Now: the current simulated state.">
            <Grid
              head={["Measure", "Before", "Now"]}
              empty=""
              rows={Object.entries(show(state.before)).map(([label, value]) => [label, value, <b key="n">{show(after)[label]}</b>])}
            />
          </Section>

          {state.flow.events.length === 0 && summary && (
            <Section title="Performance summary" description={`Scenario ${state.scenario} finished.`}>
              <Facts
                items={[
                  ["Pallets handled", `${summary.pallets}: ${summary.stored} stored, ${summary.held} held`],
                  ["Arrival", summary.lateMinutes === null ? "–" : summary.lateMinutes > 0 ? `${duration(summary.lateMinutes)} after the slot` : `${duration(-summary.lateMinutes)} early`],
                  ["Waiting for a dock", duration(summary.waiting)],
                  ["Unloading time", `${duration(summary.unloading)} (planning value 70 min)`],
                  ["Dock occupancy", duration(summary.dockOccupancy)],
                  ["Vehicle turnaround", duration(summary.turnaround)],
                  ["Shipment dock-to-stock", `${duration(summary.dockToStock)} (objective under 2 h)`],
                  ["Simulated duration", duration(Math.round((state.flow.clock - state.startedAt) / 60_000))],
                ]}
              />
            </Section>
          )}

          <Section title="What has happened" description="Newest first, in simulated time.">
            <Grid
              head={["Time", "Event"]}
              empty="Press Play or Next step in the bar above."
              rows={[...state.flow.log]
                .reverse()
                .slice(0, 60)
                .map((e) => [
                  hhmm(new Date(e.at)),
                  <span key="t" className={e.tone === "danger" ? "font-medium text-tone-danger-fg" : e.tone === "warning" ? "text-tone-warning-fg" : ""}>
                    {e.text}
                  </span>,
                ])}
            />
          </Section>
        </>
      )}
    </div>
  );
}
