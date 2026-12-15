import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, hhmm, when } from "@/components/inbound/parts";
import { Badge, Field, Hidden, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty, Section } from "@/components/page-parts";
import { shipmentLabel } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { loadState, shipments, stopsOf } from "@/server/outbound/views";

export const metadata = { title: "Dispatch and delivery" };

export default async function Dispatch(props: PageProps<"/outbound/dispatch">) {
  const { view } = (await props.searchParams) as { view?: string };
  const db = await getDb();
  const now = await appNow();
  const all = await shipments(db);
  const routes = new Map((await db.deliveryRoute.findMany()).map((r) => [r.code, r]));
  const pods = new Map((await db.proofOfDelivery.findMany()).map((p) => [p.orderNo, p]));

  if (view === "tracking") {
    const out = all.filter((s) => s.departedAt);
    return (
      <>
        <ModuleHeader module="outbound" current="/outbound/dispatch?view=tracking" title="Delivery tracking" description="Vehicle positions are simulated from drive times; there is no GPS link." />
        {!out.length && <Empty>No vehicle has left yet.</Empty>}
        {out.slice(0, 20).map((s) => {
          const route = routes.get(s.routeCode ?? "");
          const stops = stopsOf(s.orders);
          const elapsed = (now.getTime() - s.departedAt!.getTime()) / 60_000;
          const eta = new Date(s.departedAt!.getTime() + (route?.driveMinutes ?? 45) * 60_000);
          const position = s.stage === "DELIVERED" || s.stage === "ARRIVED" ? 100 : Math.min(95, (elapsed / (route?.driveMinutes ?? 45)) * 100);
          return (
            <Section key={s.id} title={`${s.shipmentNo} · ${s.plateNo}`} description={`${s.carrier?.name} · ${route?.name ?? s.routeCode} · left ${when(s.departedAt)} (planned ${hhmm(s.plannedDepartureAt)}) · expected ${hhmm(eta)}`} actions={<Badge tone={s.stage === "DELIVERED" ? "success" : "info"}>{shipmentLabel(s.stage)}</Badge>}>
              <div className="space-y-3">
                <div className="relative h-8" role="img" aria-label={`About ${Math.round(position)}% of the way, simulated`}>
                  <span className="absolute inset-x-0 top-3.5 h-1 rounded bg-muted" />
                  <span className="absolute top-3.5 h-1 rounded bg-primary" style={{ width: `${position}%` }} />
                  <span className="absolute top-1 -translate-x-1/2 text-lg" style={{ left: `${position}%` }} aria-hidden>🚚</span>
                  <span className="absolute left-0 top-5 text-[10px]">Warehouse</span>
                  <span className="absolute right-0 top-5 text-[10px]">{route?.area}</span>
                </div>
                <ol className="flex gap-2 overflow-x-auto">
                  {stops.map((o, i) => (
                    <li key={o.id} className={`min-w-44 flex-1 rounded-md border p-2 text-xs ${pods.has(o.orderNo) ? "bg-tone-success text-tone-success-fg" : ""}`}>
                      <p className="font-semibold">Stop {i + 1}: {o.customer.name}</p>
                      <CodeLink href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>
                      <p>{pods.has(o.orderNo) ? `POD ${hhmm(pods.get(o.orderNo)!.confirmedAt)}, ${pods.get(o.orderNo)!.rejectedQty} rejected` : "POD pending"}</p>
                    </li>
                  ))}
                </ol>
                {s.stage === "IN_TRANSIT" && <ActionForm op="o.arrive" data={{ shipment: s.shipmentNo }} label="Record arrival" size="lg" />}
              </div>
            </Section>
          );
        })}
      </>
    );
  }

  if (view === "pod") {
    const orders = all.filter((s) => s.departedAt).flatMap((s) => stopsOf(s.orders).map((o) => ({ s, o })));
    const waiting = orders.filter(({ o }) => !pods.has(o.orderNo));
    const skus = new Map((await db.sku.findMany()).map((x) => [x.id, x.code]));
    return (
      <>
        <ModuleHeader module="outbound" current="/outbound/dispatch?view=pod" title="Proof of delivery" description="Recording delivery never moves stock: it left the books at dispatch. Rejected goods open a return and come back only when received." />
        <Section title={`Waiting for confirmation (${waiting.length})`}>
          <Grid
            head={["Order", "Customer", "Vehicle", "Units", ""]}
            empty="No delivery is waiting."
            rows={waiting.slice(0, 60).map(({ s, o }) => [
              <CodeLink key="o" href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>,
              o.customer.name,
              s.shipmentNo,
              o.lines.reduce((n, l) => n + l.shippedQty, 0),
              <span key="a" className="flex gap-1">
                <ActionDialog op="o.pod" data={{ orderNo: o.orderNo }} label="Confirm delivery" variant="default" submit="Save proof of delivery">
                  <Field label="Recipient reference"><input name="recipient" required defaultValue={o.customer.contactRef ?? ""} className="field" /></Field>
                  <Field label="Signature or demo confirmation"><input name="signature" required defaultValue="Demo confirmation" className="field" /></Field>
                  <Field label="Remarks"><input name="remarks" className="field" /></Field>
                  <div className="max-h-48 space-y-1 overflow-y-auto">
                    <p className="text-xs text-muted-foreground">Rejected quantity per line (0 if accepted)</p>
                    {o.lines.map((l) => (
                      <Field key={l.id} label={`${skus.get(l.skuId)}, ${l.shippedQty} sent`}>
                        <Hidden name="lineId" value={l.id} />
                        <input type="number" name="rejected" min={0} max={l.shippedQty} defaultValue={0} className="field" />
                      </Field>
                    ))}
                  </div>
                </ActionDialog>
                <ActionDialog op="o.failed" data={{ orderNo: o.orderNo }} label="Delivery failed">
                  <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
                </ActionDialog>
              </span>,
            ])}
          />
        </Section>
        <Section title="Confirmed">
          <Grid
            head={["Order", "Shipment", "When", "Delivered", "Accepted", "Rejected", "Recipient"]}
            empty="No proof of delivery yet."
            rows={[...pods.values()].reverse().slice(0, 40).map((p) => [<CodeLink key="o" href={`/orders/${p.orderNo}`}>{p.orderNo}</CodeLink>, p.shipmentNo, when(p.confirmedAt), p.deliveredQty, p.acceptedQty, p.rejectedQty, p.recipientRef])}
          />
        </Section>
      </>
    );
  }

  return (
    <>
      <ModuleHeader module="outbound" current="/outbound/dispatch" title="Dispatch schedule" description="Wave 1 leaves by 11:30 and wave 2 by 16:00." />
      <Section title={`Vehicle trips (${all.length})`}>
        <Grid
          head={["Shipment", "Wave", "Route", "Vehicle", "Orders", "Pallets loaded", "Weight", "Dock", "Lane", "Planned", "Actual", "Stage", "Risk"]}
          empty="No trip is planned."
          rows={all.map((s) => {
            const state = loadState(s, now);
            return [
              <CodeLink key="s" href={`/outbound/loading?shipment=${s.shipmentNo}`}>{s.shipmentNo}</CodeLink>,
              s.waveCode,
              s.routeCode,
              s.plateNo,
              s.orders.length,
              `${state.loaded}/${state.pallets}`,
              `${Math.round(s.loadWeightKg ?? 0)} kg`,
              s.dockCode ?? "–",
              s.lane ? `L${s.lane}` : "–",
              hhmm(s.plannedDepartureAt),
              hhmm(s.departedAt),
              shipmentLabel(s.stage),
              <Badge key="r" tone={state.risk.startsWith("On") || state.risk === "Left on time" ? "success" : "danger"}>{state.risk}</Badge>,
            ];
          })}
        />
      </Section>
    </>
  );
}
