import { ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader, StageBadge } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { METHODS, type Method } from "@/domain/outbound";
import { getDb } from "@/server/db";
import { awaitingRefill } from "@/server/outbound/core";
import { orders, sum } from "@/server/outbound/views";

export const metadata = { title: "Allocation" };

export default async function Allocation() {
  const db = await getDb();
  const waiting = await orders(db, { stage: { in: ["CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED"] } });
  const open = await db.allocation.findMany({ where: { status: "OPEN" }, include: { location: true } });
  const methods = Object.keys(METHODS) as Method[];

  return (
    <>
      <ModuleHeader module="orders" current="/orders/allocation" title="Allocation" description="Reserves the oldest eligible stock first. Stock on hold, in inspection or waiting for put-away is never reserved.">
        <ActionForm op="o.allocate" label="Allocate all waiting orders" size="lg" />
      </ModuleHeader>
      <Section title="Current reservations by picking method">
        <Grid
          head={["Method", "Open tasks", "Units reserved", "Waiting for a refill"]}
          empty="Nothing is reserved."
          rows={methods
            .filter((m) => open.some((a) => a.method === m))
            .map((m) => {
              const rows = open.filter((a) => a.method === m);
              return [METHODS[m], rows.length, sum(rows, (a) => a.quantity), rows.filter(awaitingRefill).length];
            })}
        />
      </Section>
      <Section title={`Orders waiting for allocation (${waiting.length})`}>
        <Grid
          head={["Order", "Customer", "Stage", "Due", "Priority", "Lines", "Short lines", ""]}
          empty="Every confirmed order is allocated."
          rows={waiting.slice(0, 200).map((o) => [
            <CodeLink key="o" href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>,
            o.customer.name,
            <StageBadge key="s" stage={o.stage} />,
            when(o.dueAt),
            o.priority,
            o.lines.length,
            o.lines.filter((l) => l.shortQty > 0).length,
            <ActionForm key="a" op="o.allocate" data={{ orderNo: o.orderNo }} label="Allocate" variant="outline" />,
          ])}
        />
      </Section>
    </>
  );
}
