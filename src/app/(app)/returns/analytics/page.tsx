import type { Metadata } from "next";
import Link from "next/link";
import { CapacityTool } from "@/components/control/capacity-tool";
import { num } from "@/components/control/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { appNow, getDb } from "@/server/db";
import { analytics } from "@/server/control/views";

export const metadata: Metadata = { title: "Quality Analytics" };

export default async function Analytics({ searchParams }: PageProps<"/returns/analytics">) {
  const params = await searchParams;
  const [db, now] = [await getDb(), await appNow()];
  const day = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const from = new Date(`${params.from ?? day(new Date(now.getTime() - 29 * 86_400_000))}T00:00:00+07:00`);
  const to = new Date(`${params.to ?? day(now)}T23:59:59+07:00`);
  const valid = from <= to;
  const span = to.getTime() - from.getTime();
  const [current, previous] = valid ? await Promise.all([analytics(db, from, to), analytics(db, new Date(from.getTime() - span), from)]) : [[], []];
  const capacity = params.view === "capacity";

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/analytics" title="Quality Analytics" description="Each figure shows its sample, source and method. A figure without data says so instead of showing zero." />
      <nav className="flex gap-3 text-sm" aria-label="Analytics view">
        <Link href="/returns/analytics" className={capacity ? "text-primary underline" : "font-semibold"}>Measured indicators</Link>
        <Link href="/returns/analytics?view=capacity" className={capacity ? "font-semibold" : "text-primary underline"}>Vendor-return capacity planner</Link>
      </nav>
      {capacity ? (
        <Section title="Vendor-return capacity planner"><CapacityTool /></Section>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-2">
            <Field label="From"><input type="date" name="from" defaultValue={day(from)} className="field" /></Field>
            <Field label="To"><input type="date" name="to" defaultValue={day(to)} className="field" /></Field>
            <button className="h-8 rounded-md border px-3 text-sm">Apply</button>
            {!valid && <span role="alert" className="text-sm text-tone-danger-fg">The start date is after the end date.</span>}
          </form>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {current.map((k, i) => {
              const before = previous[i]?.value ?? null;
              const snapshot = ["rtv", "ira", "variance"].includes(k.key);
              return (
                <section key={k.key} className="panel p-3 text-sm">
                  <h2 className="font-semibold">{k.label}</h2>
                  <p className="text-2xl font-semibold tabular-nums">{k.value === null ? <span className="text-base font-normal text-muted-foreground">Insufficient data</span> : <>{num(k.value, 1)} <span className="text-xs font-normal text-muted-foreground">{k.unit}</span></>}</p>
                  <p className="text-xs text-muted-foreground">{k.sample}</p>
                  {!snapshot && k.value !== null && <p className="text-xs">{before === null ? "No comparable earlier period." : `Previous period ${num(before, 1)} ${k.unit} (${k.value === before ? "no change" : k.value > before ? "up" : "down"}).`}</p>}
                  <details className="mt-2 text-xs"><summary className="cursor-pointer text-primary">Method and source</summary><p className="mt-1">{k.method}</p><p className="text-muted-foreground">Source: {k.source}</p></details>
                  <Link href={k.href} className="mt-1 inline-block text-xs text-primary underline">Open the records</Link>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
