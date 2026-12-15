import Link from "next/link";
import { redirect } from "next/navigation";
import { Photos } from "@/components/control/parts";
import { ActionForm, ScanField } from "@/components/inbound/forms";
import { PHOTO_KINDS } from "@/server/control/carryover";
import { Grid, hhmm } from "@/components/inbound/parts";
import { ExceptionList } from "@/components/outbound/exception-list";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty, Section } from "@/components/page-parts";
import { SHIPMENT_STAGES, shipmentLabel, type ShipmentStage } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { palletStops } from "@/server/outbound/dispatch";
import { loadState, shipments, stopsOf } from "@/server/outbound/views";

export const metadata = { title: "Loading" };

export default async function Loading(props: PageProps<"/outbound/loading">) {
  const { shipment } = (await props.searchParams) as { shipment?: string };
  const db = await getDb();
  const now = await appNow();
  const all = await shipments(db);
  const active = all.filter((s) => !["IN_TRANSIT", "ARRIVED", "DELIVERED"].includes(s.stage));
  const s = all.find((x) => x.shipmentNo === shipment) ?? null;
  // The address names the trip, so it stays on screen while the vehicle moves through its steps.
  const first = active.find((x) => x.dockCode) ?? active.find((x) => x.units.length) ?? active[0];
  if (!s && first) redirect(`/outbound/loading?shipment=${first.shipmentNo}`);
  const exceptions = await db.opsException.findMany({ where: { kind: "INCORRECT_LOADING" }, orderBy: [{ resolvedAt: "asc" }, { id: "desc" }], take: 10 });

  const photos = s ? await db.attachment.findMany({ where: { entityType: "Shipment", entityId: s.shipmentNo }, select: { id: true, name: true, label: true } }) : [];
  const header = <ModuleHeader module="outbound" current="/outbound/loading" title="Loading management" description="Pallets for the last stop go in first. Payload and pallet positions are separate limits." />;
  if (!s) return (<>{header}<Empty>No vehicle trip is planned.</Empty></>);

  const state = loadState(s, now);
  const top = s.units.filter((u) => !u.parentId && u.status !== "HELD");
  const stops = palletStops(s.orders, top);
  const sequence = [...top].sort((a, b) => stops.get(b.id)!.last - stops.get(a.id)!.last || a.id - b.id);
  const ordered = stopsOf(s.orders);
  const nextPallet = sequence.find((u) => u.status === "STAGED");
  const free = Array.from({ length: s.maxPallets }, (_, i) => i + 1).find((p) => !top.some((u) => u.loadPosition === p));
  const stages = Object.keys(SHIPMENT_STAGES) as ShipmentStage[];
  const at = stages.indexOf(s.stage as ShipmentStage);
  const freeDocks = ["O1", "O2", "O3"].filter((d) => !active.some((x) => x.dockCode === d && x.id !== s.id));
  const data = { shipment: s.shipmentNo };

  return (
    <>
      {header}
      <div className="flex gap-1.5 overflow-x-auto">
        {active.map((x) => (
          <Link key={x.id} href={`/outbound/loading?shipment=${x.shipmentNo}`} className={`shrink-0 rounded-md border px-2 py-1 text-xs ${x.id === s.id ? "border-primary bg-primary/10 font-semibold" : ""}`}>
            {x.shipmentNo.slice(-2)} · {x.routeCode} · {x.dockCode ?? "no dock"}
          </Link>
        ))}
      </div>

      <Section
        title={`${s.shipmentNo} · ${s.plateNo} · route ${s.routeCode}`}
        description={`${s.carrier?.name} · driver ${s.driverRef ?? "not yet"} · lane ${s.lane ? `L${s.lane}` : "–"} · depart by ${hhmm(s.plannedDepartureAt)} · seal ${s.sealNo ?? "–"}`}
        actions={<Badge tone={state.risk === "On time" || state.risk === "Left on time" ? "success" : "danger"}>{state.risk}</Badge>}
      >
        <div className="space-y-4">
          <ol className="flex gap-1 overflow-x-auto" aria-label="Vehicle progress">
            {stages.map((stage, i) => (
              <li key={stage} aria-current={i === at ? "step" : undefined} className={`min-w-20 flex-1 rounded px-1 py-1 text-center text-[11px] ${i < at ? "bg-tone-success text-tone-success-fg" : i === at ? "bg-primary font-semibold text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                {SHIPMENT_STAGES[stage]}
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-end gap-3">
            {s.stage === "SCHEDULED" && <ActionForm op="o.gateIn" data={data} label="Gate 3 check-in" size="lg" />}
            {s.stage === "WAITING" && (freeDocks.length ? freeDocks.map((d) => <ActionForm key={d} op="o.assignDock" data={{ ...data, dock: d }} label={`Assign dock ${d}`} size="lg" />) : <p className="text-sm">All three docks are busy.</p>)}
            {s.stage === "DOCK_ASSIGNED" && <ActionForm op="o.dock" data={data} label="Confirm docked" size="lg" />}
            {["DOCKED", "LOADING"].includes(s.stage) && nextPallet && free && (
              <ActionForm key={nextPallet.code} op="o.load" data={data} label="Load pallet" size="lg" className="grid w-full gap-3 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
                <ScanField label="Scan pallet" expected={nextPallet.code} />
                <Field label="Vehicle position"><input type="number" name="position" min={1} max={s.maxPallets} defaultValue={free} required className="field h-11" /></Field>
                <Field label="Reason, to change the sequence"><input name="reason" className="field h-11" /></Field>
              </ActionForm>
            )}
            {s.stage === "LOADING" && !nextPallet && (
              <ActionForm op="o.verify" data={data} label="Verify load" size="lg">
                <Field label="Reason, if anything ships short"><input name="reason" className="field h-10" /></Field>
              </ActionForm>
            )}
            {s.stage === "VERIFIED" && (
              <ActionForm op="o.seal" data={data} label="Seal vehicle" size="lg">
                <Field label="Seal number"><input name="sealNo" required defaultValue={`SEAL-${s.shipmentNo.slice(-6)}`} className="field h-10" /></Field>
              </ActionForm>
            )}
            {s.stage === "SEALED" && <ActionForm op="o.documents" data={data} label="Complete delivery documents" size="lg" />}
            {s.stage === "DOCUMENTED" && <ActionForm op="o.dispatch" data={data} label="Gate 3 out: dispatch" size="lg" />}
            {s.departedAt && <p className="text-sm">Departed {hhmm(s.departedAt)}. <CodeLink href="/outbound/dispatch?view=tracking">Track delivery</CodeLink></p>}
          </div>

          <div className="rounded-md border p-3">
            <h3 className="mb-2 text-sm font-semibold">Dispatch photographs</h3>
            <ActionForm op="c.dispatchPhoto" data={{ shipmentNo: s.shipmentNo }} label="Attach photograph" className="mb-3 flex flex-wrap items-end gap-2">
              <Field label="Shows">
                <select name="kind" className="field">{Object.entries(PHOTO_KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>
              </Field>
              <Field label="Photograph (JPEG, PNG or WebP)"><input type="file" name="photo" accept="image/*" required className="field h-auto py-1" /></Field>
            </ActionForm>
            <Photos files={photos} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-1 text-sm font-semibold">Loading diagram (position 1 is next to the cab)</h3>
              <div className="flex gap-1.5 rounded-lg border-2 border-foreground/40 p-2">
                <span className="flex w-10 items-center justify-center rounded bg-muted text-[10px]">Cab</span>
                {Array.from({ length: s.maxPallets }, (_, i) => i + 1).map((slot) => {
                  const unit = top.find((u) => u.loadPosition === slot);
                  return (
                    <div key={slot} className={`flex h-24 flex-1 flex-col items-center justify-center rounded border text-center text-[11px] ${unit ? "bg-tone-success text-tone-success-fg" : "border-dashed"}`}>
                      <span className="font-semibold">Position {slot}</span>
                      {unit ? <><span className="font-mono">{unit.code}</span><span>stop {stops.get(unit.id)!.stops.join(", ")}</span></> : <span>empty</span>}
                    </div>
                  );
                })}
                <span className="flex w-10 items-center justify-center rounded bg-muted text-[10px]">Door</span>
              </div>
              <p className="mt-2 text-xs">Weight {Math.round(s.loadWeightKg ?? 0)} of {s.maxWeightKg} kg ({state.weightPct}%) · positions {state.loaded} of {s.maxPallets} ({state.positionPct}%)</p>
              {state.unfinished > 0 && <p className="mt-1 text-xs font-semibold text-tone-warning-fg">{state.unfinished} handling units of these orders are not staged yet.</p>}
              {state.notPicked > 0 && <p className="text-xs font-semibold text-tone-warning-fg">{state.notPicked} orders are not fully picked.</p>}
            </div>
            <div>
              <h3 className="mb-1 text-sm font-semibold">Planned loading sequence</h3>
              <Grid
                head={["#", "Pallet", "Stops", "Staged at", "State"]}
                empty="No pallet is staged yet."
                rows={sequence.map((u, i) => [i + 1, u.code, stops.get(u.id)!.stops.join(", "), u.positionCode, u.status === "STAGED" ? (u === nextPallet ? "Load next" : "Waiting") : u.status.toLowerCase()])}
              />
            </div>
          </div>

          <div>
            <h3 className="mb-1 text-sm font-semibold">Stops</h3>
            <Grid head={["Stop", "Order", "Customer", "Window", "State"]} empty="No orders." rows={ordered.map((o, i) => [i + 1, <CodeLink key="o" href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>, o.customer.name, o.timeWindow, shipmentLabel(o.stage)])} />
          </div>
        </div>
      </Section>

      <Section title="Loading exceptions">
        <ExceptionList rows={exceptions} />
      </Section>
    </>
  );
}
