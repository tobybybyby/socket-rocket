import Link from "next/link";
import { hhmm, Stat, Stats } from "@/components/inbound/parts";
import { Badge, ModuleHeader } from "@/components/outbound/parts";
import { Empty, ProgressBar, Section } from "@/components/page-parts";
import { shipmentLabel } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { loadState, resources, shipments, stopsOf } from "@/server/outbound/views";

export const metadata = { title: "Outbound overview" };

export default async function OutboundOverview() {
  const db = await getDb();
  const now = await appNow();
  const all = await shipments(db);
  const people = await resources(db);
  const active = all.filter((s) => !["IN_TRANSIT", "ARRIVED", "DELIVERED"].includes(s.stage));
  const risk = active.filter((s) => ["At risk", "Overdue"].includes(loadState(s, now).risk));
  const loaders = people.filter((p) => p.group === "Loading");

  return (
    <>
      <ModuleHeader module="outbound" current="/outbound" description="Vehicles enter at Gate 3 and load at docks O1 to O3. A vehicle takes 4 pallets and 2.5 t; loading takes about 45 minutes; capacity 9 vehicles a wave, 72 pallets a day." />
      <Stats>
        <Stat label="Trips to load" value={active.length} href="/outbound/dispatch" />
        <Stat label="At a dock" value={active.filter((s) => s.dockCode && !s.departedAt).length} unit="of 3" />
        <Stat label="At risk or overdue" value={risk.length} tone={risk.length ? "danger" : "neutral"} />
        <Stat label="In transit" value={all.filter((s) => s.stage === "IN_TRANSIT").length} href="/outbound/dispatch?view=tracking" />
        <Stat label="Loaders" value={loaders.length} />
      </Stats>

      <div className="grid gap-4 lg:grid-cols-3">
        {["O1", "O2", "O3"].map((dock) => {
          const s = active.find((x) => x.dockCode === dock);
          const state = s ? loadState(s, now) : null;
          return (
            <Section key={dock} title={`Dock ${dock}`} actions={<Badge tone={!s ? "neutral" : state!.risk === "On time" ? "success" : "danger"}>{s ? state!.risk : "Free"}</Badge>}>
              {!s || !state ? (
                <Empty>No vehicle.</Empty>
              ) : (
                <div className="space-y-2 text-sm">
                  <p className="font-semibold">
                    <Link href={`/outbound/loading?shipment=${s.shipmentNo}`} className="text-primary underline">{s.shipmentNo}</Link> · {s.plateNo} · route {s.routeCode}
                  </p>
                  <p>{shipmentLabel(s.stage)} · {s.orders.length} orders · {stopsOf(s.orders).length} stops · lane L{s.lane}</p>
                  <p>{state.loaded} of {state.pallets} pallets loaded</p>
                  <ProgressBar value={state.loaded} max={state.pallets} label="Loading progress" />
                  <p className="text-xs">Weight {Math.round(s.loadWeightKg ?? 0)} of {s.maxWeightKg} kg ({state.weightPct}%) · positions {state.loaded} of {s.maxPallets} ({state.positionPct}%)</p>
                  <ProgressBar value={state.weightPct} max={100} label="Payload used" />
                  <p className="text-xs">Ready about {hhmm(state.eta)} · deadline {hhmm(s.plannedDepartureAt)} ({state.toDeadline < 0 ? `${-state.toDeadline} min past` : `${state.toDeadline} min left`})</p>
                </div>
              )}
            </Section>
          );
        })}
      </div>

      <Section title="Waiting and approaching vehicles">
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {active.filter((s) => !s.dockCode).map((s) => {
            const state = loadState(s, now);
            return (
              <li key={s.id} className="rounded-md border p-3 text-sm">
                <p className="flex justify-between gap-2 font-semibold">
                  <Link href={`/outbound/loading?shipment=${s.shipmentNo}`} className="text-primary underline">{s.shipmentNo}</Link>
                  <Badge tone={state.risk === "On time" ? "success" : "danger"}>{state.risk}</Badge>
                </p>
                <p>{shipmentLabel(s.stage)} · {s.plateNo} · route {s.routeCode} · lane {s.lane ? `L${s.lane}` : "waiting"}</p>
                <p className="text-xs text-muted-foreground">{s.orders.length} orders · {state.pallets} pallets staged · {state.unfinished} units not ready · depart by {hhmm(s.plannedDepartureAt)}</p>
              </li>
            );
          })}
        </ul>
        {!active.some((s) => !s.dockCode) && <Empty>No vehicle is waiting. Plan vehicle trips from wave planning.</Empty>}
      </Section>
    </>
  );
}
