import type { Metadata } from "next";
import { hours, num } from "@/components/control/parts";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { WCS_LABEL } from "@/domain/control";
import { appNow, getDb } from "@/server/db";
import { equipmentView } from "@/server/control/views";

export const metadata: Metadata = { title: "Downtime History" };

const COLOUR: Record<string, string> = { FAILURE: "bg-tone-danger-fg", PLANNED: "bg-tone-special-fg", CHARGING: "bg-tone-warning-fg" };

export default async function Downtime() {
  const [db, now] = [await getDb(), await appNow()];
  const v = await equipmentView(db, now);
  const [waiting, open] = await Promise.all([
    db.task.groupBy({ by: ["type"], where: { status: { notIn: ["DONE", "CANCELLED"] } }, _count: true }),
    db.shipment.findMany({ where: { departedAt: null }, orderBy: { plannedDepartureAt: "asc" }, take: 5 }),
  ]);
  const span = now.getTime() - v.from.getTime();
  const rows = v.rows.filter((r) => r.spans.some((d) => (d.endedAt ?? now) > v.from));
  const anyDown = v.rows.some((r) => r.unavailable);

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/downtime" title="Downtime History" description={`${WCS_LABEL}. The last seven days; availability is against 8 scheduled hours a day.`} />
      <Section title="Timeline" description="Red failure, purple planned work, amber charging.">
        {rows.length ? (
          <div className="space-y-2 text-xs">
            {rows.map((r) => (
              <div key={r.e.id} className="flex items-center gap-2">
                <CodeLink href={`/equipment?device=${r.e.code}`}>{r.e.code}</CodeLink>
                <div className="relative h-5 flex-1 rounded bg-muted" role="img" aria-label={`${r.e.code} down ${num(r.metrics.downtimeHours, 1)} hours`}>
                  {r.spans.filter((d) => (d.endedAt ?? now) > v.from).map((d) => {
                    const start = Math.max(d.startedAt.getTime(), v.from.getTime());
                    const width = Math.max(0.4, (((d.endedAt ?? now).getTime() - start) / span) * 100);
                    return <span key={d.id} title={`${d.category.toLowerCase()}: ${d.reason}`} className={`absolute inset-y-0 rounded-sm ${COLOUR[d.category] ?? "bg-muted-foreground"}`} style={{ left: `${Math.min(99.6, ((start - v.from.getTime()) / span) * 100)}%`, width: `${width}%` }} />;
                  })}
                </div>
                <span className="w-24 text-right tabular-nums">{hours(r.metrics.downtimeHours)}</span>
              </div>
            ))}
            <div className="flex justify-between text-muted-foreground"><span>{when(v.from)}</span><span>{when(now)}</span></div>
          </div>
        ) : <p className="text-sm text-muted-foreground">No downtime in this period.</p>}
      </Section>
      <Section title="Work that downtime can delay" description={anyDown ? "Some equipment is out of service now." : "All equipment is in service now."}>
        <div className="grid gap-4 xl:grid-cols-2">
          <Grid head={["Open tasks", "Count"]} empty="No open tasks." rows={waiting.map((w) => [w.type.replaceAll("_", " ").toLowerCase(), w._count])} />
          <Grid head={["Shipment", "Planned departure"]} empty="No shipment is waiting." rows={open.map((s) => [<CodeLink key="s" href={`/shipments/${s.shipmentNo}`}>{s.shipmentNo}</CodeLink>, when(s.plannedDepartureAt)])} />
        </div>
      </Section>
      <Section title="Downtime records">
        <Grid
          head={["Equipment", "Kind", "From", "To", "Duration", "Reason"]}
          empty="No downtime recorded."
          rows={v.downtime.slice(0, 100).map((d) => {
            const e = v.rows.find((r) => r.e.id === d.equipmentId)?.e;
            return [e?.code ?? "–", d.category.toLowerCase(), when(d.startedAt), d.endedAt ? when(d.endedAt) : "Still down", hours(((d.endedAt ?? now).getTime() - d.startedAt.getTime()) / 3_600_000), d.reason];
          })}
        />
      </Section>
    </div>
  );
}
