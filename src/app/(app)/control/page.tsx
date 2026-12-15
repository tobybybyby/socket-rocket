import type { Metadata } from "next";
import { dong, Meter, num } from "@/components/control/parts";
import { Grid, Stat, Stats } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { COUNT_DAYS, COUNT_OPEN } from "@/domain/control";
import { appNow, getDb } from "@/server/db";
import { accuracy } from "@/server/control/counting";
import { countRows } from "@/server/control/views";

export const metadata: Metadata = { title: "Inventory Accuracy" };

export default async function Accuracy() {
  const [db, now] = [await getDb(), await appNow()];
  const [rows, ira, pending, skus] = await Promise.all([
    countRows(db),
    accuracy(db),
    db.inventoryAdjustment.count({ where: { status: "PENDING_APPROVAL" } }),
    db.sku.findMany({ where: { active: true }, select: { valueClass: true } }),
  ]);
  const day = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const open = rows.filter((r) => COUNT_OPEN.includes(r.count.stage));
  const scheduled = open.filter((r) => ["PLANNED", "RELEASED"].includes(r.count.stage));
  const dueToday = scheduled.filter((r) => r.count.plannedFor && day(r.count.plannedFor) === day(now));
  const overdue = scheduled.filter((r) => r.count.plannedFor && day(r.count.plannedFor) < day(now));
  const completed = rows.filter((r) => r.count.stage === "CLOSED");
  const variances = rows.filter((r) => r.count.stage === "SUBMITTED");

  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control" title="Inventory Accuracy" description="Blind cycle counts. A submitted count never changes stock; only an approved adjustment does." />
      <Stats>
        <Stat label="Scheduled" value={scheduled.length} href="/control/planning" />
        <Stat label="Due today" value={dueToday.length} href="/control/counts" />
        <Stat label="Overdue" value={overdue.length} tone={overdue.length ? "danger" : "success"} href="/control/counts" />
        <Stat label="Being counted" value={rows.filter((r) => r.count.stage === "COUNTING").length} href="/control/counts" />
        <Stat label="Completed" value={completed.length} />
        <Stat label="Variances open" value={variances.length} tone={variances.length ? "warning" : "success"} href="/control/variance" />
        <Stat label="Pending approvals" value={pending} tone={pending ? "warning" : "neutral"} href="/control/approval" />
        <Stat label="Record accuracy" value={ira.pct === null ? "–" : `${num(ira.pct, 1)}%`} note={ira.lines ? `${ira.matched} of ${ira.lines} lines; target 99.5%` : "No counted lines yet"} />
        <Stat label="Discrepancy value" value={ira.lines ? num(ira.grossValueVnd / 1_000_000, 2) : "–"} unit="M ₫" note={ira.lines ? `Net ${dong(ira.netValueVnd)}` : undefined} />
      </Stats>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Count progress">
          {open.length ? (
            <div className="space-y-2">{open.slice(0, 12).map((r) => <Meter key={r.count.id} label={`${r.count.countNo} · ${r.assignee?.name ?? "Unassigned"}`} value={r.counted} max={r.count.lines.length} text={`${r.counted} of ${r.count.lines.length} lines`} tone={r.off ? "warning" : "info"} />)}</div>
          ) : <p className="text-sm text-muted-foreground">No count is open.</p>}
        </Section>
        <Section title="Proposed count frequency" description="A demonstration policy, not confirmed by the warehouse.">
          <Grid head={["Value class", "Products", "Count every"]} empty="" rows={(["A", "B", "C"] as const).map((c) => [c, skus.filter((s) => s.valueClass === c).length, `${COUNT_DAYS[c]} days`])} />
        </Section>
      </div>
      <Section title="Latest completed">
        <Grid head={["Count", "Lines", "Differences", "Value"]} empty="No count has been completed." rows={completed.slice(0, 10).map((r) => [<CodeLink key="c" href={`/control/counts/${r.count.countNo}`}>{r.count.countNo}</CodeLink>, r.count.lines.length, r.off, dong(r.valueVnd)])} />
      </Section>
    </div>
  );
}
