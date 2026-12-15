import type { Metadata } from "next";
import { Grid, SubNav, when } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, minutesBetween } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { inboundPallets, visits } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Inbound history" };

export default async function InboundHistory() {
  await requireUser();
  const db = await getDb();
  const [all, pallets, audit, resolved] = await Promise.all([
    visits(db),
    inboundPallets(db),
    db.auditLog.findMany({ where: { entityType: { in: ["ASN", "Appointment", "Vehicle", "Pallet", "Hold", "Task", "Exception"] } }, include: { user: true }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }], take: 150 }),
    db.opsException.findMany({ where: { resolvedAt: { not: null } }, orderBy: { resolvedAt: "desc" }, take: 30 }),
  ]);
  const shipments = all.filter((v) => v.status !== "REJECTED" && v.pallets.length);

  return (
    <div className="space-y-4">
      <PageHeader title="Inbound history" description="Shipments with their dock-to-stock time, closed exceptions and the audit trail." />
      <SubNav module="inbound" current="/inbound/history" />

      <Section title="Shipments" description="Shipment dock-to-stock runs from docking to the last accepted pallet becoming available. It is not the same as handling time per pallet.">
        <Grid
          head={["ASN", "Supplier", "Vehicle", "Docked", "Pallets", "Available", "Held", "Shipment dock-to-stock"]}
          empty="No shipment has been unloaded."
          rows={shipments.map((v) => {
            const accepted = v.pallets.filter((p) => p.acceptedQty > 0);
            const complete = accepted.length > 0 && accepted.every((p) => p.availableAt) && v.pallets.every((p) => p.qcCompletedAt);
            return [
              v.inboundOrder ? <CodeLink key="a" href={`/inbound/asn/${v.inboundOrder.asnNo}`}>{v.inboundOrder.asnNo}</CodeLink> : "–",
              v.inboundOrder?.supplier.code ?? "–",
              <CodeLink key="v" href={`/yard/visit/${v.id}`}>{v.plateNo}</CodeLink>,
              when(v.dockedAt),
              v.pallets.length,
              accepted.filter((p) => p.availableAt).length,
              v.pallets.filter((p) => p.heldQty > 0).length,
              complete ? duration(minutesBetween(v.dockedAt, new Date(Math.max(...accepted.map((p) => p.availableAt!.getTime()))))) : "In progress",
            ];
          })}
        />
      </Section>

      <Section title="Pallets made available">
        <Grid
          head={["Receiving ID", "Licence plate", "SKU", "Quantity", "Available since", "Pallet dock-to-stock"]}
          empty="No pallet has completed put-away."
          rows={pallets
            .filter((p) => p.availableAt)
            .slice(0, 40)
            .map((p) => [<CodeLink key="p" href={`/inbound/pallet/${p.code}`}>{p.code}</CodeLink>, p.lpnCode, p.line.sku.code, p.acceptedQty, when(p.availableAt), duration(minutesBetween(p.visit?.dockedAt, p.availableAt))])}
        />
      </Section>

      <Section title="Closed exceptions">
        <Grid head={["Closed", "Kind", "Record", "What happened", "Resolution"]} empty="No closed exception." rows={resolved.map((e) => [when(e.resolvedAt), words(e.kind), e.entity, e.detail, e.resolution ?? "–"])} />
      </Section>

      <Section title="Audit trail" description="Latest 150 inbound actions.">
        <Grid
          head={["When", "User", "Role", "Action", "Record", "From", "To", "Qty", "Reason or detail", "Transaction"]}
          empty="No action recorded."
          rows={audit.map((e) => [
            when(e.occurredAt),
            e.user.name,
            e.role ?? "–",
            words(e.action),
            `${e.entityType} ${e.entityId}`,
            e.fromState ? words(e.fromState) : "–",
            e.toState ? words(e.toState) : "–",
            e.quantity ?? "–",
            e.reason ?? e.detail ?? "–",
            e.transactionId ? <CodeLink key="t" href={`/transactions/${e.transactionId}`}>{`TX-${String(e.transactionId).padStart(6, "0")}`}</CodeLink> : "–",
          ])}
        />
      </Section>
    </div>
  );
}
