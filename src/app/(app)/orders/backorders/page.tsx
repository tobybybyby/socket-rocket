import { ActionForm } from "@/components/inbound/forms";
import { Grid } from "@/components/inbound/parts";
import { Badge, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";

export const metadata = { title: "Backorders" };

const ADVICE: Record<string, string> = {
  STOCKOUT: "No stock in the building. Ask Purchasing or ship short.",
  BLOCKED_BY_QC: "Stock is held or not yet inspected or put away. Ask Quality or Inbound.",
  COMMITTED: "All stock is reserved for other orders. Release a reservation or ship short.",
  QUALITY_HOLD: "Reserved stock was put on hold. Allocate again.",
};

export default async function Backorders() {
  const db = await getDb();
  const lines = await db.outboundLine.findMany({
    where: { shortQty: { gt: 0 }, outboundOrder: { dispatchedAt: null, stage: { not: "CANCELLED" } } },
    include: { sku: true, outboundOrder: { include: { customer: true } } },
    orderBy: { id: "asc" },
    take: 300,
  });
  return (
    <>
      <ModuleHeader module="orders" current="/orders/backorders" title="Backorders" description="Lines that could not be reserved in full, with the reason. Stock is never created to close a gap." />
      <Section title={`Short lines (${lines.length})`}>
        <Grid
          head={["Order", "Customer", "SKU", "Ordered", "Short", "Reason", "What to do", ""]}
          empty="No line is short."
          rows={lines.map((l) => [
            <CodeLink key="o" href={`/orders/${l.outboundOrder.orderNo}`}>{l.outboundOrder.orderNo}</CodeLink>,
            l.outboundOrder.customer.name,
            <CodeLink key="s" href={`/products/${l.sku.code}`}>{l.sku.code}</CodeLink>,
            l.orderedQty,
            l.shortQty,
            <Badge key="r" tone={l.shortReason === "STOCKOUT" ? "danger" : "warning"}>{words(l.shortReason ?? "SHORT")}</Badge>,
            <span key="a" className="text-xs">{l.sku.pickType === "KIT" ? "A kit work order builds the shortfall when the wave is released." : (ADVICE[l.shortReason ?? ""] ?? "Allocate again.")}</span>,
            <ActionForm key="x" op="o.allocate" data={{ orderNo: l.outboundOrder.orderNo }} label="Allocate again" variant="outline" />,
          ])}
        />
      </Section>
    </>
  );
}
