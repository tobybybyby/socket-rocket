import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Photos, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm, PhotoField } from "@/components/inbound/forms";
import { Grid, localValue, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { RETURN_DONE, RETURN_TYPES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { holdNo } from "@/server/control/quarantine";
import { skuMap, stageName } from "@/server/control/views";

export const metadata: Metadata = { title: "Return" };

export default async function ReturnCase({ params }: PageProps<"/returns/case/[returnNo]">) {
  const returnNo = decodeURIComponent((await params).returnNo);
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const r = await db.returnOrder.findUnique({ where: { rmaNo: returnNo }, include: { lines: true, customer: true } });
  if (!r) notFound();
  const [skus, holds, audits, users, visits, photos, pod] = await Promise.all([
    skuMap(db),
    db.qualityHold.findMany({ where: { returnLineId: { in: r.lines.map((l) => l.id) } }, orderBy: { id: "asc" } }),
    db.auditLog.findMany({ where: { OR: [{ entityType: "Return", entityId: returnNo }] }, include: { user: true }, orderBy: { id: "asc" } }),
    db.user.findMany(),
    db.vehicleVisit.findMany({ where: { returnId: r.id } }),
    db.attachment.findMany({ where: { entityType: "Return", entityId: returnNo }, select: { id: true, name: true } }),
    r.orderNo ? db.proofOfDelivery.findUnique({ where: { orderNo: r.orderNo } }) : null,
  ]);
  const holdAudits = await db.auditLog.findMany({ where: { entityType: "Hold", entityId: { in: holds.map((h) => holdNo(h.id)) } }, include: { user: true } });
  const journey = [...audits, ...holdAudits].sort((a, b) => a.id - b.id);
  const approve = can(user.role, "returns.approve");
  const manage = can(user.role, "returns.manage") || approve;
  const open = !RETURN_DONE.includes(r.stage);
  const received = r.lines.some((l) => l.receivedQty > 0);

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/list" title={`Return ${r.rmaNo}`} description={r.reason}>
        <Tag>{stageName(r.stage)}</Tag>
      </ModuleHeader>
      <Section title="Case">
        <Facts
          items={[
            ["Kind", RETURN_TYPES[r.returnType as keyof typeof RETURN_TYPES] ?? r.returnType],
            ["Customer", r.customer?.name],
            ["Sales order", r.orderNo ? <CodeLink key="o" href={`/orders/${r.orderNo}`}>{r.orderNo}</CodeLink> : "–"],
            ["Shipment", r.shipmentNo ?? "–"],
            ["Delivery record", pod ? `${when(pod.confirmedAt)} · ${pod.recipientRef}` : "–"],
            ["Carrier", r.carrierName ?? "–"],
            ["Requested by", users.find((u) => u.id === r.requestedById)?.name ?? "Recorded at delivery"],
            ["Approved", r.approvedAt ? `${when(r.approvedAt)} · ${users.find((u) => u.id === r.approvedById)?.name}` : "–"],
            ["Expected", when(r.expectedAt)],
            ["Received", when(r.receivedAt)],
            ["Resolution for the store", r.resolutionNote ? `${r.resolution}: ${r.resolutionNote}` : "Not decided"],
            ["Refusal reason", r.rejectedReason ?? "–"],
          ]}
        />
      </Section>

      <Section title="Lines">
        <Grid
          head={["Product", "Refused at delivery", "Lot", "Dispatched in", "Requested", "Approved", "Received", "Outstanding"]}
          empty="No lines."
          rows={r.lines.map((l) => [
            skus.get(l.skuId)?.code, l.rejected ? "Yes" : "No", l.lotId ? `Lot ${l.lotId}` : "Unknown", l.unitCode ?? "–",
            l.requestedQty, l.approvedQty, l.receivedQty, open ? Math.max(0, (l.approvedQty || l.requestedQty) - l.receivedQty) : 0,
          ])}
        />
      </Section>

      {open && manage && (
        <Section title="Next steps">
          <div className="flex flex-wrap items-center gap-2">
            {approve && !r.approvedAt && (
              <ActionDialog op="c.approveReturn" data={{ returnNo }} label="Approve" variant="default" submit="Approve return">
                {r.lines.map((l) => (
                  <Field key={l.id} label={`${skus.get(l.skuId)?.code}: approve (requested ${l.requestedQty})`}>
                    <input name={`approve_${l.id}`} type="number" min={0} max={l.requestedQty} defaultValue={l.requestedQty} className="field" />
                  </Field>
                ))}
              </ActionDialog>
            )}
            {approve && !received && (
              <ActionDialog op="c.refuseReturn" data={{ returnNo }} label="Refuse" submit="Refuse return">
                <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
              </ActionDialog>
            )}
            {!received && (
              <ActionDialog op="c.refuseReturn" data={{ returnNo, cancel: 1 }} label="Cancel return" submit="Cancel return">
                <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
              </ActionDialog>
            )}
            {["APPROVED", "AWAITING_COLLECTION"].includes(r.stage) && (
              <>
                <ActionDialog op="c.arrangeCollection" data={{ returnNo }} label="Book collection" submit="Reserve I3">
                  <Field label="Arrival at I3"><input name="at" type="datetime-local" required defaultValue={localValue(new Date(now.getTime() + 2 * 3_600_000))} className="field" /></Field>
                  <Field label="Carrier"><input name="carrier" defaultValue={r.carrierName ?? "Demo Carrier"} className="field" /></Field>
                </ActionDialog>
                <ActionForm op="c.markInTransit" data={{ returnNo }} label="Collected from store" variant="outline" />
              </>
            )}
            {r.approvedAt && <CodeLink href={`/returns/receiving?ref=${returnNo}`}>Receive at I3</CodeLink>}
            {approve && !r.resolutionNote && (
              <ActionDialog op="c.resolution" data={{ returnNo }} label="Record resolution" submit="Record">
                <Field label="Resolution"><select name="resolution" className="field"><option>Credit to the store</option><option>Replacement order</option><option>No compensation</option></select></Field>
                <Field label="Note"><input name="note" required minLength={5} className="field" /></Field>
              </ActionDialog>
            )}
            <ActionDialog op="c.returnPhoto" data={{ returnNo }} label="Add photograph" submit="Attach"><PhotoField /></ActionDialog>
          </div>
        </Section>
      )}

      <Section title="Held goods from this return">
        <Grid
          head={["Hold", "Unit", "Product", "Quantity", "Status", "Decision"]}
          empty="Nothing has been received yet."
          rows={holds.map((h) => [
            <CodeLink key="h" href={h.closedAt ? "/returns/history" : `/returns/inspection?hold=${h.id}`}>{holdNo(h.id)}</CodeLink>,
            <CodeLink key="l" href={`/lpns/${h.lpnCode}`}>{h.lpnCode!}</CodeLink>, h.skuCode, h.quantity, h.status.replaceAll("_", " ").toLowerCase(), h.expectedDisposition ?? h.disposition ?? "–",
          ])}
        />
      </Section>
      <Section title="Vehicle">
        <Grid head={["Plate", "Gate in", "Dock", "Left"]} empty="No vehicle recorded." rows={visits.map((v) => [v.plateNo, when(v.gateInAt), v.dockCode ?? "Waiting", when(v.departedAt)])} />
      </Section>
      <Section title="Photographs"><Photos files={photos} /></Section>
      <Section title="Journey" description="Every recorded step, oldest first.">
        <ol className="space-y-2 border-l pl-4 text-sm">
          {journey.map((a) => (
            <li key={a.id}>
              <span className="font-medium">{a.action.replaceAll("_", " ").toLowerCase()}</span> {a.entityType === "Hold" ? a.entityId : ""}
              <span className="text-muted-foreground"> · {when(a.occurredAt)} · {a.user.name}{a.toState ? ` · ${a.toState}` : ""}{a.quantity ? ` · ${a.quantity}` : ""}{a.reason ? ` · ${a.reason}` : ""}</span>
            </li>
          ))}
          {!journey.length && <li className="text-muted-foreground">Created at delivery confirmation.</li>}
        </ol>
      </Section>
    </div>
  );
}
