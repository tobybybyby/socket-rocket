import { notFound } from "next/navigation";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { substitutable } from "@/server/control/carryover";
import { Grid, when } from "@/components/inbound/parts";
import { Badge, Field, Hidden, ModuleHeader, OrderJourney, StageBadge } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { EDITABLE, METHODS, shipmentLabel, type Method } from "@/domain/outbound";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { orderInclude } from "@/server/outbound/core";

export default async function OrderDetail(props: PageProps<"/orders/[orderNo]">) {
  const { orderNo } = await props.params;
  const db = await getDb();
  const order = await db.outboundOrder.findUnique({ where: { orderNo: decodeURIComponent(orderNo) }, include: orderInclude });
  if (!order) notFound();
  const [audits, exceptions, pod, returns, workOrders, waves, users, moves] = await Promise.all([
    db.auditLog.findMany({ where: { OR: [{ entityId: order.orderNo }, { entityId: { in: order.units.map((u) => u.code) } }] }, include: { user: true }, orderBy: { id: "desc" }, take: 60 }),
    db.opsException.findMany({ where: { entity: { in: [order.orderNo, ...order.units.map((u) => u.code)] } }, orderBy: { id: "desc" } }),
    db.proofOfDelivery.findUnique({ where: { orderNo: order.orderNo } }),
    db.returnOrder.findMany({ where: { orderNo: order.orderNo } }),
    db.kitWorkOrder.findMany({ where: { orderNo: order.orderNo } }),
    db.wave.findMany({ where: { stage: { not: "CLOSED" } }, orderBy: { code: "asc" } }),
    db.user.findMany(),
    db.inventoryTransaction.findMany({ where: { referenceType: "SO", referenceId: order.orderNo }, include: { fromLocation: true, toLocation: true, sku: true }, orderBy: { id: "asc" }, take: 100 }),
  ]);
  const [swaps, done, skuRows] = await Promise.all([substitutable(db), db.orderSubstitution.findMany({ where: { orderNo: order.orderNo } }), db.sku.findMany({ select: { id: true, code: true } })]);
  const options = swaps.filter((x) => x.line.outboundOrderId === order.id);
  const skuCode = new Map(skuRows.map((k) => [k.id, k.code]));
  const person = new Map(users.map((u) => [u.id, u.name.replace(/^Demo /, "")]));
  const tasks = order.lines.flatMap((l) => l.allocations.map((a) => ({ ...a, sku: l.sku }))).filter((a) => a.status !== "RELEASED");

  return (
    <>
      <ModuleHeader module="orders" current="/orders/list" title={order.orderNo} description={`${order.customer.name} · ${order.customer.deliveryArea ?? ""} · due ${when(order.dueAt)}`}>
        <StageBadge stage={order.stage} />
        {order.stage === "DRAFT" && <ActionForm op="o.confirmOrder" data={{ orderNo: order.orderNo }} label="Confirm order" size="lg" />}
        {["CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED", "RELEASED", "PICKING", "PARTIALLY_PICKED"].includes(order.stage) && (
          <ActionForm op="o.allocate" data={{ orderNo: order.orderNo }} label="Allocate stock" size="lg" />
        )}
        {!order.releasedAt && order.allocatedAt && <ActionForm op="o.deallocate" data={{ orderNo: order.orderNo }} label="Release reservations" variant="outline" size="lg" />}
        {!order.releasedAt && order.confirmedAt && order.stage !== "CANCELLED" && (
          <ActionDialog op="o.moveOrder" data={{ orderNo: order.orderNo }} label="Wave" title="Assign to a wave" submit="Save">
            <Field label="Wave">
              <select name="wave" defaultValue={order.wave?.code ?? ""} className="field">
                <option value="">No wave</option>
                {waves.map((w) => (
                  <option key={w.code}>{w.code}</option>
                ))}
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="urgent" /> Urgent: give priority 1
            </label>
          </ActionDialog>
        )}
        {EDITABLE.includes(order.stage) && !order.releasedAt && (
          <ActionDialog op="o.editOrder" data={{ orderNo: order.orderNo }} label="Edit lines" title="Change quantities" description="A quantity of 0 removes the line." submit="Save changes">
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {order.lines.map((l) => (
                <Field key={l.id} label={`${l.sku.code} (${l.sku.baseUom})`}>
                  <Hidden name="skuId" value={l.skuId} />
                  <input type="number" name="qty" min={0} defaultValue={l.orderedQty} required className="field" />
                </Field>
              ))}
            </div>
          </ActionDialog>
        )}
        {!order.dispatchedAt && order.stage !== "CANCELLED" && (
          <>
            {order.holdReason ? (
              <ActionForm op="o.holdOrder" data={{ orderNo: order.orderNo, resume: "1" }} label="Resume order" variant="outline" size="lg" />
            ) : (
              <ActionDialog op="o.holdOrder" data={{ orderNo: order.orderNo }} label="Hold">
                <Field label="Reason">
                  <input name="reason" required minLength={5} className="field" />
                </Field>
              </ActionDialog>
            )}
            <ActionDialog op="o.cancelOrder" data={{ orderNo: order.orderNo }} label="Cancel order" variant="destructive" description="Reservations are released and picked stock is returned with its own movements.">
              <Field label="Reason">
                <input name="reason" required minLength={5} className="field" />
              </Field>
            </ActionDialog>
          </>
        )}
      </ModuleHeader>

      <OrderJourney order={order} />

      <Section title="Summary">
        <Facts
          items={[
            ["Customer", `${order.customer.code} ${order.customer.name}`],
            ["Address", order.customer.address ?? "–"],
            ["Route and window", `${order.routeCode ?? "–"} · ${order.timeWindow ?? "–"}`],
            ["Priority", String(order.priority)],
            ["Special handling", order.specialHandling ?? "None"],
            ["Wave", order.wave ? <CodeLink key="w" href="/picking">{order.wave.code}</CodeLink> : "Not planned"],
            ["Shipment", order.shipment ? <CodeLink key="s" href={`/outbound/loading?shipment=${order.shipment.shipmentNo}`}>{`${order.shipment.shipmentNo} · ${shipmentLabel(order.shipment.stage)}`}</CodeLink> : "Not planned"],
            ["Data", order.origin === "RECORDED" ? "Entered by a user" : "Simulated"],
            ["On hold", order.holdReason ?? "No"],
          ]}
        />
      </Section>

      {(options.length > 0 || done.length > 0) && (
        <Section title="Substitution" description="Only a configured compatibility mapping can replace a product. A supervisor or manager authorises it.">
          {options.map((x) => (
            <ActionForm key={`${x.line.id}-${x.substitute.id}`} op="c.substitute" data={{ lineId: x.line.id, substituteId: x.substitute.id }} label="Authorise substitution" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
              <span>{x.line.sku.code} is short {x.line.shortQty}. Configured substitute: <b>{x.substitute.code}</b> ({x.map.numerator}:{x.map.denominator}{x.map.customerApproval ? ", store approval required" : ""}).</span>
              <Field label="Quantity of the original"><input name="quantity" type="number" min={1} max={x.line.shortQty} defaultValue={x.line.shortQty} className="field w-24" /></Field>
              <Field label="Reason"><input name="reason" required minLength={5} className="field w-56" /></Field>
              {x.map.customerApproval && <Field label="Store approval reference"><input name="approvalRef" required className="field w-40" /></Field>}
            </ActionForm>
          ))}
          <Grid head={["Original", "Substitute", "Reason", "Store approval", "Authorised by", "When"]} empty="No substitution recorded." rows={done.map((d) => [`${d.originalQty} × ${skuCode.get(d.originalSkuId)}`, `${d.substituteQty} × ${skuCode.get(d.substituteSkuId)}`, d.reason, d.customerApprovalRef ?? "Not required", person.get(d.authorisedById), when(d.at)])} />
        </Section>
      )}

      <Section title="Order lines">
        <Grid
          head={["SKU", "Description", "Ordered", "UoM", "Available", "Reserved", "Picked", "Packed", "Dispatched", "Delivered", "Outstanding", "Method and source", "VAS", "Shortage"]}
          empty="No lines."
          rows={order.lines.map((l) => {
            const open = l.allocations.filter((a) => a.status !== "RELEASED");
            return [
              <CodeLink key="s" href={`/products/${l.sku.code}`}>{l.sku.code}</CodeLink>,
              l.sku.name,
              l.orderedQty,
              l.sku.baseUom,
              l.orderedQty - l.shortQty,
              l.allocatedQty,
              l.pickedQty,
              l.packedQty,
              l.shippedQty,
              l.deliveredQty,
              l.orderedQty - l.deliveredQty,
              <span key="m" className="text-xs">
                {[...new Set(open.map((a) => `${METHODS[a.method as Method]} · ${a.location.code}`))].join("; ") || "–"}
              </span>,
              l.sku.pickType === "KIT" ? (workOrders.find((w) => w.kitSkuId === l.skuId)?.status ? words(workOrders.find((w) => w.kitSkuId === l.skuId)!.status) : "From kit buffer") : "No",
              l.shortQty ? <Badge key="x" tone="warning">{`${l.shortQty} ${words(l.shortReason ?? "")}`}</Badge> : "–",
            ];
          })}
        />
      </Section>

      <Section title={`Pick tasks (${tasks.length})`}>
        <Grid
          head={["Task", "SKU", "From", "Quantity", "Picker", "State", "Handling unit", "Confirmed"]}
          empty="No stock is reserved yet."
          rows={tasks.map((a) => [
            order.releasedAt && a.status === "OPEN" ? <CodeLink key="t" href={`/picking/workstation?task=${a.id}`}>{`PT-${a.id}`}</CodeLink> : `PT-${a.id}`,
            a.sku.code,
            a.location.code,
            a.status === "PICKED" ? a.pickedQty : a.quantity,
            a.assigneeId ? person.get(a.assigneeId) : "–",
            a.status === "PICKED" ? "Picked" : a.paused ? "Paused" : "Open",
            a.huCode ?? "–",
            when(a.completedAt),
          ])}
        />
      </Section>

      <Section title={`Handling units and packing (${order.units.length})`}>
        <Grid
          head={["Unit", "Type", "State", "Expected kg", "Measured kg", "Seal", "Carton", "Final QC", "Position"]}
          empty="Nothing has been picked yet."
          rows={order.units.map((u) => [
            <CodeLink key="u" href={u.kind === "CARTON" ? `/packing/station?unit=${u.code}` : "/packing/qc"}>{u.code}</CodeLink>,
            words(u.kind),
            words(u.status),
            u.expectedKg?.toFixed(2) ?? "–",
            u.measuredKg?.toFixed(2) ?? "–",
            u.sealNo ?? "–",
            u.cartonNo ? `${u.cartonNo} of ${u.cartonCount}` : "–",
            u.qcOutcome ? words(u.qcOutcome) : "–",
            u.positionCode ?? "–",
          ])}
        />
      </Section>

      <Section title="Delivery">
        {pod ? (
          <Facts
            items={[
              ["Confirmed", when(pod.confirmedAt)],
              ["Delivered / accepted / rejected", `${pod.deliveredQty} / ${pod.acceptedQty} / ${pod.rejectedQty}`],
              ["Recipient", pod.recipientRef],
              ["Signature", pod.signature],
              ["Remarks", pod.remarks ?? "–"],
              ["Return", returns.length ? returns.map((r) => `${r.rmaNo}: ${r.detail}, waiting to be received (Phase 5)`).join("; ") : "None"],
            ]}
          />
        ) : (
          <p className="text-sm text-muted-foreground">No proof of delivery yet.</p>
        )}
      </Section>

      <Section title="Stock movements">
        <Grid
          head={["Time", "Movement", "SKU", "Quantity", "From", "To"]}
          empty="No stock has moved for this order. Reservations do not move stock."
          rows={moves.map((t) => [when(t.occurredAt), words(t.type), t.sku.code, t.quantity, t.fromLocation.code, t.toLocation.code])}
        />
      </Section>

      <Section title="Exceptions">
        <Grid head={["Opened", "Kind", "Detail", "Resolution"]} empty="No exceptions." rows={exceptions.map((e) => [when(e.openedAt), words(e.kind), e.detail, e.resolvedAt ? e.resolution : "Open"])} />
      </Section>

      <Section title="Timeline and audit">
        <Grid
          head={["Time", "User", "Action", "Record", "Detail"]}
          empty="No entries."
          rows={audits.map((a) => [when(a.occurredAt), a.user.name, words(a.action), a.entityId, [a.toState, a.detail, a.reason].filter(Boolean).join(" · ")])}
        />
      </Section>
    </>
  );
}
