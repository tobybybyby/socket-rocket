import { ActionForm, ScanField } from "@/components/inbound/forms";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty } from "@/components/page-parts";
import { getDb } from "@/server/db";

export const metadata = { title: "Wire picking" };

export default async function WirePicking() {
  const db = await getDb();
  const tasks = await db.allocation.findMany({
    where: { status: "OPEN", method: "COIL", line: { outboundOrder: { releasedAt: { not: null } } } },
    include: { sku: true, location: true, lot: true, lpn: true, line: { include: { outboundOrder: { include: { customer: true } } } } },
    orderBy: [{ location: { code: "asc" } }, { id: "asc" }],
    take: 12,
  });
  const total = await db.allocation.aggregate({ where: { status: "OPEN", method: "COIL", line: { outboundOrder: { releasedAt: { not: null } } } }, _sum: { quantity: true }, _count: true });

  return (
    <>
      <ModuleHeader module="picking" current="/picking/wire" title="Wire picking" description={`Wire cage, rack rows R01 to R06, authorised pickers only. The coil is the unit: count every one. ${total._count} tasks, ${total._sum.quantity ?? 0} coils open.`} />
      {!tasks.length && <Empty>No coils to pick.</Empty>}
      <ul className="grid gap-3 xl:grid-cols-2">
        {tasks.map((a) => (
          <li key={a.id} className="panel space-y-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-2xl font-semibold">{a.location.code}</p>
              <p className="text-3xl font-semibold tabular-nums">{a.quantity} <span className="text-sm font-normal">coils</span></p>
            </div>
            <p className="text-sm">
              <CodeLink href={`/products/${a.sku.code}`}>{a.sku.code}</CodeLink> {a.sku.name} · lot {a.lot.lotNo} · pallet {a.lpn?.code}
            </p>
            <p className="text-sm">
              <CodeLink href={`/orders/${a.line!.outboundOrder.orderNo}`}>{a.line!.outboundOrder.orderNo}</CodeLink> {a.line!.outboundOrder.customer.name} <Badge tone="special">Secured zone</Badge>
            </p>
            <ActionForm key={a.quantity} op="o.pick" data={{ id: a.id }} label="Confirm coils" size="lg" className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_auto] sm:items-end">
              <ScanField name="scanLocation" label="Scan position" expected={a.location.code} />
              <ScanField name="scanSku" label="Scan coil" expected={a.sku.code} />
              <Field label="Coils"><input type="number" name="quantity" min={1} max={a.quantity} defaultValue={a.quantity} required className="field h-11" /></Field>
            </ActionForm>
          </li>
        ))}
      </ul>
    </>
  );
}
