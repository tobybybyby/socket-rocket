import { DEMO_PROFILES } from "@/domain/control";
import Link from "next/link";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Stat, Stats } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { appNow, getDb } from "@/server/db";
import { dayKey } from "@/server/outbound/core";
import { CSV_HEADER } from "@/server/outbound/orders";
import { isDelayed, PIPELINE } from "@/server/outbound/views";
import { prepareDemoDay } from "@/server/sim-actions";

export const metadata = { title: "Order overview" };

export default async function OrderOverview() {
  const db = await getDb();
  const now = await appNow();
  const day = dayKey(now);
  const orders = await db.outboundOrder.findMany({ select: { stage: true, orderedAt: true, dueAt: true, dispatchedAt: true, lines: { select: { shortQty: true } } } });
  const count = (stages: string[]) => orders.filter((o) => stages.includes(o.stage)).length;
  const received = orders.filter((o) => dayKey(o.dueAt) === day).length;
  const delayed = orders.filter((o) => isDelayed(o, now)).length;
  const short = orders.filter((o) => o.stage !== "CANCELLED" && !o.dispatchedAt && o.lines.some((l) => l.shortQty > 0)).length;

  return (
    <>
      <ModuleHeader module="orders" current="/orders" description="Store orders from entry to proof of delivery. Customers and orders in this system are synthetic demonstration data.">
        <Button asChild size="lg">
          <Link href="/orders/new">New order</Link>
        </Button>
        <ActionDialog op="o.generate" label="Generate demo orders" description="Creates simulated confirmed orders at the planning mix. They are marked as simulated data.">
          <Field label="Delivery day">
            <input type="date" name="day" defaultValue={day} required className="field" />
          </Field>
          <Field label="Number of orders (1–300)">
            <input type="number" name="orders" defaultValue={20} min={1} max={300} required className="field" />
          </Field>
        </ActionDialog>
        <ActionDialog op="o.importCsv" label="Import CSV" description={`Columns: ${CSV_HEADER}. Every row is checked before anything is created.`} submit="Validate and import">
          <Field label="CSV file">
            <input type="file" name="file" accept=".csv,text/csv" required className="field h-auto py-1.5" />
          </Field>
        </ActionDialog>
      </ModuleHeader>

      <Stats>
        <Stat label="Orders due today" value={received} href="/orders/list?view=today" />
        {PIPELINE.map(([key, label, stages]) => (
          <Stat key={key} label={label} value={count(stages)} href={`/orders/list?view=${key}`} tone={key === "vas" && count(stages) ? "warning" : "neutral"} />
        ))}
        <Stat label="Delayed" value={delayed} href="/orders/list?view=delayed" tone={delayed ? "danger" : "neutral"} />
        <Stat label="With shortages" value={short} href="/orders/backorders" tone={short ? "warning" : "neutral"} />
      </Stats>

      <Section title="Order pipeline" description="Open a stage to see its orders.">
        <ol className="flex gap-1 overflow-x-auto">
          {PIPELINE.map(([key, label, stages]) => (
            <li key={key} className="min-w-28 flex-1">
              <Link href={`/orders/list?view=${key}`} className="block rounded-md border p-3 text-center hover:bg-muted/60">
                <span className="block text-2xl font-semibold tabular-nums">{count(stages)}</span>
                <span className="block text-xs text-muted-foreground">{label}</span>
              </Link>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Start a demonstration day" description="A separate copy of the data with today's orders, waves and work in progress. Recorded data is not touched.">
        <div className="flex flex-wrap items-end gap-3">
          <form action={prepareDemoDay} className="flex flex-wrap items-end gap-2">
            <Field label="Demo day size">
              <select name="profile" className="field" defaultValue="QUICK">
                {Object.entries(DEMO_PROFILES).map(([key, p]) => (
                  <option key={key} value={key}>{`${p.label}: ${p.orders} orders, ${p.lines.toLocaleString("en-US")} lines${p.inferred ? " (order count estimated)" : ""}`}</option>
                ))}
              </select>
            </Field>
            <Button type="submit" size="lg">
              Prepare Demo Day
            </Button>
          </form>
          <ActionForm op="o.allocate" label="Allocate all waiting orders" variant="outline" size="lg" />
        </div>
      </Section>
    </>
  );
}
