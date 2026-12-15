import type { Metadata } from "next";
import Link from "next/link";
import { Bars } from "@/components/charts";
import { ActionDialog } from "@/components/inbound/forms";
import { Grid, Stat, Stats, SubNav, when } from "@/components/inbound/parts";
import { Reason } from "@/components/inbound/visit";
import { PageHeader, Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { duration, INBOUND, QC_OUTCOMES, type QcOutcome } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { inboundMeasures } from "@/server/inbound/views";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Inbound overview" };

export default async function InboundOverview() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const m = await inboundMeasures(db, now);
  const supervise = can(user.role, "inbound.supervise");
  const minutes = (v: number | null) => (v === null ? "–" : duration(Math.round(v)));
  const staging = Math.round((m.staging.occupied / m.staging.total) * 100);
  const critical = m.exceptions.filter((e) => e.severity === "critical").length;

  return (
    <div className="space-y-4">
      <PageHeader title="Inbound overview" description="From the appointment to available stock. Every figure comes from recorded timestamps. Receipts in the older demo history have no ASN or pallet record: they are legacy movements, visible in the movement ledger and left out of these figures.">
        <Button asChild size="lg">
          <Link href="/inbound/simulation">Run inbound simulation</Link>
        </Button>
      </PageHeader>
      <SubNav module="inbound" current="/inbound" />

      <Stats>
        <Stat label="Expected today" value={m.expectedPallets} unit="pallets" note="On today's appointments" href="/yard/calendar" />
        <Stat label="Received today" value={m.receivedToday} unit="pallets" href="/inbound/receiving" />
        <Stat label="Awaiting QC" value={m.awaitingQc} unit="pallets" href="/inbound/quality" tone={m.awaitingQc > 5 ? "warning" : "neutral"} />
        <Stat label="Awaiting put-away" value={m.awaitingPutaway} unit="pallets" href="/inbound/putaway" tone={m.awaitingPutaway > 10 ? "warning" : "neutral"} />
        <Stat label="QC pass rate" value={m.passRate.value === null ? "–" : `${m.passRate.value}%`} note={`Carton equivalents · ${m.passRate.n} pallets`} href="/inbound/quality" />
        <Stat label="Pallet dock-to-stock" value={minutes(m.palletDockToStock.value)} note={`Docking to available · ${m.palletDockToStock.n} pallets`} href="/inbound/history" />
        <Stat label="Staging utilisation" value={`${staging}%`} note={`${m.staging.occupied} of ${m.staging.total} positions`} href="/inbound/receiving" tone={staging > 85 ? "danger" : staging > 70 ? "warning" : "neutral"} />
        <Stat label="Active exceptions" value={m.exceptions.length} note={critical ? `${critical} critical` : "None critical"} href="#exceptions" tone={critical ? "danger" : m.exceptions.length ? "warning" : "success"} />
      </Stats>

      <Section title="Live pipeline" description="Work in progress now, completed today, and average time from all recorded work. Vehicles and pallets are counted separately. Select a stage to see the records.">
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
          {m.stages.map((s, i) => (
            <li key={s.key} className="min-w-0">
              <Link href={s.href} className={`block h-full rounded-md border p-2 text-xs hover:bg-muted/50 ${s.key === m.bottleneck ? "border-tone-warning-fg bg-tone-warning" : ""}`}>
                <span className="block truncate font-semibold">
                  {i + 1}. {s.label}
                </span>
                <span className="block text-xl font-semibold tabular-nums">
                  {s.key === "available" ? s.doneToday : s.wip}
                  <span className="ml-1 text-[11px] font-normal text-muted-foreground">{s.unit}</span>
                </span>
                <span className="block text-muted-foreground">{s.key === "available" ? "made available today" : `in progress · ${s.doneToday} done today`}</span>
                {s.waiting.n > 0 && <span className="block">Wait {minutes(s.waiting.value)}</span>}
                {s.processing.n > 0 && <span className="block">Work {minutes(s.processing.value)}</span>}
                {s.key === m.bottleneck && <span className="block font-semibold">Bottleneck now</span>}
              </Link>
            </li>
          ))}
        </ol>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <Section title="Receiving throughput today" description="Pallets received, by hour.">
          <Bars data={m.receivingByHour} x="hour" series={[{ key: "pallets", name: "Pallets" }]} label="Pallets received by hour today" empty="No pallet received today." />
        </Section>
        <Section title="Planned and actual inbound" description="Pallets per day, last 10 days.">
          <Bars data={m.planned} x="day" series={[{ key: "planned", name: "Booked" }, { key: "actual", name: "Unloaded" }]} label="Booked and unloaded pallets per day" empty="No data." />
        </Section>
        <Section title="Waiting and work by stage" description="Average minutes per vehicle or pallet.">
          <Bars
            data={m.stages.filter((s) => s.waiting.n || s.processing.n).map((s) => ({ stage: s.label, waiting: s.waiting.value ?? 0, work: s.processing.value ?? 0 }))}
            x="stage"
            stacked
            horizontal
            series={[{ key: "waiting", name: "Waiting" }, { key: "work", name: "Active work" }]}
            label="Average waiting and working minutes by stage"
            empty="Nothing measured yet."
          />
        </Section>
        <Section title="Staging occupancy today" description={`Pallets in the dock area at each hour; capacity ${INBOUND.stagingPositions}.`}>
          <Bars data={m.occupancyTrend} x="hour" series={[{ key: "pallets", name: "Pallets in staging" }]} label="Staging occupancy by hour" empty="No data." />
        </Section>
        <Section title="Inspection outcomes" description="Pallets, all recorded inspections.">
          <Bars data={m.outcomes.map((o) => ({ outcome: QC_OUTCOMES[o.name as QcOutcome], pallets: o.value }))} x="outcome" horizontal series={[{ key: "pallets", name: "Pallets" }]} label="Inspection outcomes" empty="No inspection yet." />
        </Section>
        <Section title="Defect reasons" description="Pallets with a held quantity.">
          <Bars data={m.defects.map((d) => ({ reason: d.name, pallets: d.value }))} x="reason" horizontal series={[{ key: "pallets", name: "Pallets" }]} label="Defect reasons" empty="No defect recorded." />
        </Section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Supplier punctuality" description={`On time means arriving no more than ${INBOUND.lateMinutes} minutes after the slot starts.`}>
          <Grid
            head={["Supplier", "On time", "Scheduled", "Rate"]}
            empty="No scheduled arrival yet."
            rows={m.punctuality.map((p) => [p.supplier, p.onTime, p.scheduled, `${Math.round((p.onTime / p.scheduled) * 100)}%`])}
          />
        </Section>
        <Section title="Handling measures" description="Active handling per pallet is about 8 minutes of work and excludes queues; the under-2-hour goal applies to a whole 21-pallet shipment.">
          <Grid
            head={["Measure", "Actual", "Sample", "Planning value"]}
            empty=""
            rows={[
              ["Unloading, pallets per active hour", m.productivity.value ?? "–", `${m.productivity.n} vehicles`, `${INBOUND.unloadPalletsPerHour} per dock`],
              ["Inspection per pallet", minutes(m.qcMinutes.value), `${m.qcMinutes.n} pallets`, `${INBOUND.inspectMinutes} min`],
              ["Put-away cycle (start to placed)", minutes(m.putawayCycle.value), `${m.putawayCycle.n} tasks`, `${INBOUND.putawayMinutes} min`],
              ["Shipment dock-to-stock", minutes(m.shipmentDockToStock.value), `${m.shipmentDockToStock.n} shipments`, "Under 2 h"],
            ]}
          />
        </Section>
      </div>

      <div id="exceptions">
        <Section title={`Open inbound exceptions (${m.exceptions.length})`}>
          <Grid
            head={["Opened", "Severity", "Kind", "Record", "What happened", ""]}
            empty="No open exception."
            rows={m.exceptions.map((e) => [
              when(e.openedAt),
              <span key="s" className={e.severity === "critical" ? "font-semibold text-tone-danger-fg" : e.severity === "high" ? "text-tone-warning-fg" : ""}>{words(e.severity.toUpperCase())}</span>,
              words(e.kind),
              <Link key="l" href={e.href} className="font-medium text-primary hover:underline">{e.entity}</Link>,
              e.detail,
              supervise ? (
                <ActionDialog key="c" op="resolveException" data={{ id: e.id }} label="Close" title={`Close exception on ${e.entity}`} submit="Close exception">
                  <Reason label="How it was resolved" />
                </ActionDialog>
              ) : (
                ""
              ),
            ])}
          />
        </Section>
      </div>

      <details className="panel p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Definitions</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Vehicle waiting = docking time − completed check-in. Turnaround = gate out − gate in.</li>
          <li>Unloading productivity = pallets unloaded ÷ hours of unloading, pauses removed.</li>
          <li>QC pass rate = accepted quantity ÷ inspected quantity, in carton equivalents.</li>
          <li>Put-away cycle = completion − start. Pallet dock-to-stock = availability − vehicle docking.</li>
          <li>Shipment dock-to-stock = last accepted pallet available − docking, for fully processed shipments.</li>
          <li>Staging utilisation = occupied positions ÷ {INBOUND.stagingPositions}. Supplier on time = on-time arrivals ÷ scheduled arrivals that are due.</li>
        </ul>
      </details>
    </div>
  );
}
