import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm, PhotoField, ScanField } from "@/components/inbound/forms";
import { Grid, hhmm, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { skuMap, stageName } from "@/server/control/views";

export const metadata: Metadata = { title: "Returns Receiving" };

export default async function Receiving({ searchParams }: PageProps<"/returns/receiving">) {
  const ref = String((await searchParams).ref ?? "").trim().toUpperCase();
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [returns, visits, appointments, skus] = await Promise.all([
    db.returnOrder.findMany({ where: { approvedAt: { not: null }, stage: { notIn: ["CLOSED", "REJECTED", "CANCELLED"] } }, include: { customer: true, lines: true }, orderBy: { expectedAt: "asc" } }),
    db.vehicleVisit.findMany({ where: { returnId: { not: null }, departedAt: null }, orderBy: { gateInAt: "asc" } }),
    db.dockAppointment.findMany({ where: { dockCode: "DOCK-I3", status: "BOOKED" }, orderBy: { startsAt: "asc" } }),
    skuMap(db),
  ]);
  const found = ref ? (returns.find((r) => r.rmaNo === ref || r.orderNo === ref) ?? null) : null;
  const visit = found ? visits.find((v) => v.returnId === found.id) : null;
  const byId = (id: number | null) => returns.find((r) => r.id === id);
  const atDock = visits.find((v) => v.dockCode === "DOCK-I3");
  const receive = can(user.role, "inventory.return");
  const gate = can(user.role, "yard.manage");

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/receiving" title="Returns Receiving" description="Dock I3 is the returns dock. Counted goods go to quarantine, never straight to available stock.">
        <Tag tone={atDock ? "info" : "success"}>{atDock ? `I3 occupied: ${atDock.plateNo}` : "I3 free"}</Tag>
      </ModuleHeader>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="I3 appointments">
          <Grid head={["Slot", "Return", "Store"]} empty="No bookings." rows={appointments.map((a) => [`${when(a.startsAt)}–${hhmm(a.endsAt)}`, byId(a.returnId)?.rmaNo ?? a.note ?? "–", byId(a.returnId)?.customer?.name ?? "–"])} />
        </Section>
        <Section title="Return vehicles on site">
          <Grid
            head={["Plate", "Return", "Gate in", "Position", ""]}
            empty="No return vehicle is on site."
            rows={visits.map((v) => [
              v.plateNo, byId(v.returnId)?.rmaNo ?? "–", when(v.gateInAt), v.dockCode ? "Docked at I3" : "Waiting",
              gate && byId(v.returnId) ? (
                <span key="a" className="flex gap-1">
                  {!v.dockCode && <ActionForm op="c.gateInReturn" data={{ returnNo: byId(v.returnId)!.rmaNo, plate: v.plateNo }} label="Dock at I3" variant="outline" />}
                  <ActionForm op="c.gateOutReturn" data={{ returnNo: byId(v.returnId)!.rmaNo }} label="Gate out" variant="outline" />
                </span>
              ) : "",
            ])}
          />
        </Section>
      </div>

      <Section title="Receiving workstation" description="Scan or type the return or order reference.">
        <form className="flex flex-wrap items-end gap-2">
          <Field label="Return or order reference"><input name="ref" defaultValue={ref} list="refs" autoComplete="off" className="field h-11 w-64 font-mono text-base" /></Field>
          <datalist id="refs"><Options rows={returns.map((r) => [r.rmaNo, r.customer?.name ?? r.rmaNo])} /></datalist>
          <button className="h-11 rounded-md border px-4 text-sm font-medium">Find</button>
        </form>
        {ref && !found && <p role="alert" className="mt-3 text-sm text-tone-danger-fg">No approved, open return matches “{ref}”. Do not book the goods in; hold them at I3 and ask a supervisor.</p>}
        {found && (
          <div className="mt-4 space-y-4">
            <Facts items={[["Return", <CodeLink key="r" href={`/returns/case/${found.rmaNo}`}>{found.rmaNo}</CodeLink>], ["Store", found.customer?.name], ["Order", found.orderNo ?? "–"], ["Shipment", found.shipmentNo ?? "–"], ["Status", stageName(found.stage)], ["Vehicle", visit ? `${visit.plateNo}${visit.dockCode ? " at I3" : " waiting"}` : "Not checked in"]]} />
            <Grid head={["Product", "Barcode", "Approved", "Received", "Still expected"]} empty="No lines." rows={found.lines.map((l) => [skus.get(l.skuId)?.code, skus.get(l.skuId)?.barcode ?? "–", l.approvedQty, l.receivedQty, l.approvedQty - l.receivedQty])} />
            {!visit && gate && (
              <ActionForm op="c.gateInReturn" data={{ returnNo: found.rmaNo }} label="Check in at Gate 2" size="lg">
                <Field label="Vehicle plate"><input name="plate" required className="field h-11" defaultValue="51C-RET-01" /></Field>
              </ActionForm>
            )}
            {receive && visit?.dockCode && (
              <ActionForm op="c.receiveReturn" data={{ returnNo: found.rmaNo }} label="Confirm receipt" size="lg" className="grid max-w-md gap-3">
                <ScanField label="Scan the product" expected={skus.get((found.lines.find((l) => l.receivedQty < l.approvedQty) ?? found.lines[0])?.skuId)?.code} />
                <Field label="Quantity counted"><input name="quantity" type="number" min={1} required className="field h-11 text-base" /></Field>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="damaged" /> Packaging damaged in transit</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="lotUnknown" /> Lot cannot be identified</label>
                <Field label="Note (missing documents, damaged label, other)"><input name="note" className="field" /></Field>
                <PhotoField />
              </ActionForm>
            )}
            {receive && !visit?.dockCode && <p className="text-sm text-muted-foreground">The vehicle must be docked at I3 before goods can be counted in.</p>}
            {!receive && <ActionDialog op="c.returnPhoto" data={{ returnNo: found.rmaNo }} label="Add photograph" submit="Attach"><PhotoField /></ActionDialog>}
          </div>
        )}
      </Section>
      <Section title="Expected returns">
        <Grid head={["Return", "Store", "Status", "Expected", "Goods"]} empty="No approved returns are waiting." rows={returns.filter((r) => !r.receivedAt).map((r) => [<CodeLink key="n" href={`/returns/receiving?ref=${r.rmaNo}`}>{r.rmaNo}</CodeLink>, r.customer?.name, stageName(r.stage), r.expectedAt && r.expectedAt < now ? <span key="e" className="font-medium text-tone-danger-fg">Overdue {when(r.expectedAt)}</span> : when(r.expectedAt), r.detail ?? "–"])} />
      </Section>
    </div>
  );
}
