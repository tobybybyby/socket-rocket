import Link from "next/link";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader, StageBadge } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { appNow, getDb } from "@/server/db";
import { dayKey } from "@/server/outbound/core";
import { isDelayed, orders, PIPELINE, sum } from "@/server/outbound/views";

export const metadata = { title: "Sales orders" };

export default async function SalesOrders(props: PageProps<"/orders/list">) {
  const { view, q } = (await props.searchParams) as { view?: string; q?: string };
  const db = await getDb();
  const now = await appNow();
  const term = q?.trim().toUpperCase() ?? "";
  const all = await orders(db, term ? { OR: [{ orderNo: { contains: term } }, { customer: { code: { contains: term } } }] } : {});
  const stage = PIPELINE.find(([key]) => key === view);
  const rows = all.filter((o) =>
    stage ? stage[2].includes(o.stage) : view === "delayed" ? isDelayed(o, now) : view === "today" ? dayKey(o.dueAt) === dayKey(now) : true,
  );
  const title = stage?.[1] ?? (view === "delayed" ? "Delayed orders" : view === "today" ? "Due today" : "All orders");

  return (
    <>
      <ModuleHeader module="orders" current="/orders/list" title="Sales orders" />
      <Section
        title={`${title} (${rows.length})`}
        actions={
          <form className="flex gap-2">
            <input name="q" defaultValue={term} placeholder="Order or customer" className="field" aria-label="Search orders" />
            {view && <Link href="/orders/list" className="self-center text-xs text-primary underline">Show all</Link>}
          </form>
        }
      >
        <Grid
          head={["Order", "Customer", "Stage", "Due", "Priority", "Route", "Lines", "Allocated", "Picked", "Wave", "Vehicle"]}
          empty="No orders here. Create one, import a CSV file or prepare a demo day from the order overview."
          rows={rows.slice(0, 250).map((o) => {
            const ordered = sum(o.lines, (l) => l.orderedQty);
            const pct = (n: number) => `${ordered ? Math.round((n / ordered) * 100) : 0}%`;
            return [
              <CodeLink key="o" href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>,
              o.customer.name,
              <span key="s" className="flex flex-wrap gap-1">
                <StageBadge stage={o.stage} />
                {isDelayed(o, now) && <span className="text-xs font-semibold text-tone-danger-fg">Delayed</span>}
              </span>,
              when(o.dueAt),
              o.priority,
              o.routeCode,
              o.lines.length,
              pct(sum(o.lines, (l) => l.allocatedQty)),
              pct(sum(o.lines, (l) => l.pickedQty)),
              o.wave?.code ?? "–",
              o.shipment?.shipmentNo ?? "–",
            ];
          })}
        />
        {rows.length > 250 && <p className="mt-2 text-xs text-muted-foreground">Showing 250 of {rows.length}. Search to narrow the list.</p>}
      </Section>
    </>
  );
}
