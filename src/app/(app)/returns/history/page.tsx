import type { Metadata } from "next";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { DEFECT_SOURCES, HOLD_ORIGINS } from "@/domain/control";
import { getDb } from "@/server/db";
import { holdNo } from "@/server/control/quarantine";
import { stageName } from "@/server/control/views";

export const metadata: Metadata = { title: "Returns History" };

export default async function History() {
  const db = await getDb();
  const [returns, holds, collections, suppliers] = await Promise.all([
    db.returnOrder.findMany({ where: { stage: { in: ["CLOSED", "REJECTED", "CANCELLED"] } }, include: { customer: true }, orderBy: { closedAt: "desc" }, take: 200 }),
    db.qualityHold.findMany({ where: { closedAt: { not: null } }, orderBy: { closedAt: "desc" }, take: 200 }),
    db.rtvCollection.findMany({ where: { status: "DISPATCHED" }, orderBy: { dispatchedAt: "desc" } }),
    db.supplier.findMany(),
  ]);
  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/history" title="Returns History" description="Closed returns, decided holds and dispatched vendor collections." />
      <Section title={`Closed returns (${returns.length})`}>
        <Grid head={["Return", "Store", "Order", "Outcome", "Resolution", "Closed"]} empty="No return has been closed." rows={returns.map((r) => [<CodeLink key="n" href={`/returns/case/${r.rmaNo}`}>{r.rmaNo}</CodeLink>, r.customer?.name, r.orderNo ?? "–", stageName(r.stage), r.resolution ?? r.rejectedReason ?? "–", when(r.closedAt)])} />
      </Section>
      <Section title={`Decided holds (${holds.length})`}>
        <Grid head={["Hold", "Product", "Quantity", "Origin", "Defect arose", "Outcome", "Decision", "Closed"]} empty="No hold has been closed." rows={holds.map((h) => [holdNo(h.id), h.skuCode, h.quantity, HOLD_ORIGINS[h.origin as keyof typeof HOLD_ORIGINS], DEFECT_SOURCES[h.defectSource as keyof typeof DEFECT_SOURCES], h.status.replaceAll("_", " ").toLowerCase(), h.disposition ?? "–", when(h.closedAt)])} />
      </Section>
      <Section title={`Vendor collections dispatched (${collections.length})`}>
        <Grid head={["Collection", "Supplier", "Vehicle", "Document", "Seal", "Dispatched"]} empty="No collection has left." rows={collections.map((c) => [c.code, suppliers.find((s) => s.id === c.supplierId)?.name, c.vehiclePlate, c.documentRef, c.sealNo, when(c.dispatchedAt)])} />
      </Section>
    </div>
  );
}
