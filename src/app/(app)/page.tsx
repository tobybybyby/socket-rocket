import { TowerWorkforce } from "@/components/analytics/tower-summary";
import { can } from "@/domain/rbac";
import Link from "next/link";
import { Suspense } from "react";
import { RoleChart, ThroughputChart, UtilisationChart } from "@/components/charts";
import { TowerSummaries } from "@/components/control/summaries";
import { DataBadge } from "@/components/data-badge";
import { hhmm, Stat, Stats } from "@/components/inbound/parts";
import { AlertList, KpiCard, PageHeader, ProgressBar, Section, Unavailable } from "@/components/page-parts";
import { FilterBar, MaterialFlow } from "@/components/tower-parts";
import { TransactionTable } from "@/components/transaction-table";
import { WarehouseMap } from "@/components/warehouse-map";
import { formatDateTime, formatNumber } from "@/domain/format";
import { isoDay, RANGES, resolvePeriod } from "@/domain/period";
import { shiftHours } from "@/domain/shift";
import { appNow, getDb } from "@/server/db";
import { openExceptions } from "@/server/exceptions";
import { inboundMeasures } from "@/server/inbound/views";
import { verifyLedger } from "@/server/ledger";
import { kpis, waveBoard } from "@/server/outbound/views";
import { mapStats } from "@/server/map-stats";
import { TRANSACTION_INCLUDE } from "@/server/queries";
import { requireUser } from "@/server/session";
import { towerData } from "@/server/tower";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const FAMILIES = ["WIRE", "WIRING_DEVICE", "PROTECTION"] as const;

/** Counts of the outbound work in hand. */
async function outboundNow(db: Awaited<ReturnType<typeof getDb>>, now: Date) {
  const [activeWaves, orders, pickers, refills, cartons, kits, staged, loading, next] = await Promise.all([
    db.wave.count({ where: { stage: { in: ["RELEASED", "PAUSED"] } } }),
    db.outboundOrder.findMany({ where: { confirmedAt: { not: null }, dispatchedAt: null, stage: { not: "CANCELLED" } }, select: { dueAt: true, wave: { select: { departBy: true } } } }),
    db.allocation.findMany({ where: { status: "OPEN", assigneeId: { not: null }, line: { outboundOrder: { releasedAt: { not: null } } } }, distinct: ["assigneeId"], select: { assigneeId: true } }),
    db.task.count({ where: { type: "REPLENISHMENT", status: { notIn: ["DONE", "CANCELLED"] } } }),
    db.handlingUnit.count({ where: { kind: "CARTON", status: "PICKED" } }),
    db.kitWorkOrder.count({ where: { status: { in: ["OPEN", "RELEASED", "PICKED", "VERIFIED"] } } }),
    db.location.count({ where: { type: "OUTBOUND_STAGING", balances: { some: {} } } }),
    db.shipment.count({ where: { stage: "LOADING" } }),
    db.shipment.findFirst({ where: { departedAt: null, waveCode: { not: null }, plannedDepartureAt: { gte: now } }, orderBy: { plannedDepartureAt: "asc" } }),
  ]);
  // At risk: the deadline is under two hours away or gone, and the order has not left.
  const atRisk = orders.filter((o) => (o.wave?.departBy ?? o.dueAt).getTime() - now.getTime() < 2 * 3_600_000).length;
  return { activeWaves, atRisk, pickers: pickers.length, refills, cartons, kits, staged, loading, next };
}

export default async function ControlTowerPage({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const params = await searchParams;
  const db = await getDb();
  const now = await appNow();
  const [blocks, zones] = await Promise.all([db.scheduleBlock.findMany(), db.zone.findMany({ orderBy: { name: "asc" } })]);
  const period = resolvePeriod(one(params.range), now.getTime(), shiftHours(blocks), one(params.from), one(params.to));
  const filter = {
    family: FAMILIES.find((f) => f === one(params.family)),
    zone: zones.find((z) => z.code === one(params.zone))?.code,
  };
  const data = await towerData(db, period, filter, now.getTime());
  const [alerts, stats, recent, ledger, inbound, measures, waves, out] = await Promise.all([
    openExceptions(db, now),
    mapStats(db),
    db.inventoryTransaction.findMany({ where: { id: { in: data.recentIds } }, include: TRANSACTION_INCLUDE, orderBy: [{ occurredAt: "desc" }, { id: "desc" }] }),
    verifyLedger(db),
    inboundMeasures(db, now),
    kpis(db, now),
    waveBoard(db, now),
    outboundNow(db, now),
  ]);
  const measure = (key: string) => measures.find((m) => m.key === key)!;
  const waveStats = waves.filter((w) => w.orders.length);

  const critical = alerts.filter((a) => a.severity === "critical").length;
  const d = data.dockToStock;
  const dockChange = d.value !== null && d.previous !== null ? d.value - d.previous : null;
  const occ = data.occupancy.changePts;
  const before = `vs previous period`;

  return (
    <>
      <PageHeader
        title="Control Tower"
        description={`${RANGES[period.key]}: ${formatDateTime(new Date(period.start))} to ${formatDateTime(new Date(period.end))} (Vietnam time)`}
      >
        <DataBadge kind="calculated" />
        <DataBadge kind="simulated" />
      </PageHeader>
      <Suspense>
        <FilterBar range={period.key} from={isoDay(period.start)} to={isoDay(Math.max(period.start, period.end - 1))} zones={zones.map((z) => ({ code: z.code, name: z.name }))} />
      </Suspense>

      {critical > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-tone-danger-fg bg-tone-danger px-3 py-2 text-sm text-tone-danger-fg">
          <b>
            {critical} critical exception{critical > 1 ? "s" : ""}
          </b>
          {alerts.filter((a) => a.severity === "critical").slice(0, 3).map((a) => (
            <Link key={a.id} href={a.href} className="underline">
              {a.title} · {a.entity}
            </Link>
          ))}
          <a href="#exceptions" className="ml-auto font-medium underline">
            See all
          </a>
        </div>
      )}

      <section aria-label="Key figures" className="grid gap-3 md:grid-cols-3">
        <KpiCard
          label="Critical exceptions"
          definition="Open exceptions of critical severity now. Exception history is not kept as a series, so there is no comparison."
          href="#exceptions"
          value={String(critical)}
          tone={critical ? "danger" : undefined}
          note="Open now, not period-based"
          target={`${alerts.length} open exceptions in total`}
        />
        <KpiCard
          label="Reserve utilisation"
          definition="Occupied reserve positions divided by all 1,440 positions, at the end of the period. Category filter applies; zone does not."
          href="/map"
          value={data.occupancy.pct.toFixed(1)}
          unit="%"
          tone={data.occupancy.pct > 85 ? "danger" : data.occupancy.pct > 75 ? "warning" : undefined}
          target={`${formatNumber(data.occupancy.positions)} positions · limit 85%`}
          change={{ text: `${occ >= 0 ? "+" : ""}${occ.toFixed(1)} pts in period`, direction: occ > 0.05 ? "up" : occ < -0.05 ? "down" : "flat", good: null }}
          trend={data.occupancyTrend.map((p) => p.pct)}
        />
        <KpiCard
          label="Dock-to-stock time"
          definition="Average minutes from vehicle docking to the pallet becoming available, for pallets made available in the period."
          href="/inbound/history"
          value={d.value === null ? null : String(Math.round(d.value))}
          unit="min"
          target={`${d.count} pallets · shipment objective under 2 h`}
          note={d.value === null ? "No pallet became available in this period" : "No earlier figures to compare"}
          change={
            dockChange === null
              ? undefined
              : {
                  text: `${dockChange >= 0 ? "+" : ""}${Math.round(dockChange)} min ${before}`,
                  direction: Math.round(dockChange) > 0 ? "up" : Math.round(dockChange) < 0 ? "down" : "flat",
                  good: Math.round(dockChange) === 0 ? null : dockChange < 0,
                }
          }
          trend={d.trend}
        />
      </section>

      <section aria-label="Inbound now" className="space-y-1">
        <h2 className="text-xs font-semibold text-muted-foreground">Inbound now</h2>
        <Stats>
          <Stat label="Active inbound docks" value={`${inbound.activeDocks} of 2`} href="/yard/board" tone="info" />
          <Stat label="Vehicles waiting" value={inbound.vehiclesWaiting} href="/yard/board" tone={inbound.vehiclesWaiting > 2 ? "warning" : "neutral"} />
          <Stat label="Awaiting QC" value={inbound.awaitingQc} unit="pallets" href="/inbound/quality" tone={inbound.awaitingQc > 5 ? "warning" : "neutral"} />
          <Stat label="Awaiting put-away" value={inbound.awaitingPutaway} unit="pallets" href="/inbound/putaway" tone={inbound.awaitingPutaway > 10 ? "warning" : "neutral"} />
          <Stat label="Staging occupancy" value={`${inbound.staging.occupied} of ${inbound.staging.total}`} href="/inbound/receiving" tone={inbound.staging.occupied > 17 ? "danger" : "neutral"} />
        </Stats>
      </section>

      <section aria-label="Outbound now" className="space-y-1">
        <h2 className="text-xs font-semibold text-muted-foreground">
          Outbound now{out.next ? ` · next departure ${hhmm(out.next.plannedDepartureAt)} (${out.next.shipmentNo})` : ""}
        </h2>
        <Stats>
          <Stat label="Orders dispatched today" value={measure("dispatched").value ?? 0} href="/orders/list?view=dispatched" definition={measure("dispatched").definition} />
          <Stat label="Order fill rate" value={measure("fill").value ?? "–"} unit="%" href="/outbound/analytics" definition={measure("fill").definition} />
          <Stat label="Picking productivity" value={measure("productivity").value ?? "–"} unit="lines/h" href="/outbound/analytics" definition={measure("productivity").definition} />
          <Stat label="On-time dispatch" value={measure("onTimeDispatch").value ?? "–"} unit="%" href="/outbound/analytics" definition={measure("onTimeDispatch").definition} />
          <Stat label="Orders at risk" value={out.atRisk} href="/orders/list?view=delayed" tone={out.atRisk ? "danger" : "neutral"} definition="Not dispatched and under two hours from the departure deadline, or past it." />
          <Stat label="Active waves" value={out.activeWaves} href="/picking" />
          <Stat label="Pickers with work" value={out.pickers} href="/picking/live" />
          <Stat label="Replenishment backlog" value={out.refills} href="/replenishment/tasks" tone={out.refills > 10 ? "warning" : "neutral"} />
          <Stat label="Packing backlog" value={out.cartons} unit="cartons" href="/packing" />
          <Stat label="Kits awaiting assembly" value={out.kits} href="/packing/kitting" />
          <Stat label="Staging utilisation" value={`${out.staged} of 32`} href="/outbound/staging" tone={out.staged >= 28 ? "danger" : "neutral"} />
          <Stat label="Vehicles loading" value={out.loading} href="/outbound" />
        </Stats>
      </section>

      <div className="grid gap-3 xl:grid-cols-12">
        <Section
          title="Warehouse overview"
          description="Stock now. The period filter does not apply."
          actions={<Link href="/map" className="text-xs font-medium text-primary hover:underline">Open map</Link>}
          className="xl:col-span-8"
        >
          <WarehouseMap stats={stats} />
        </Section>
        <div id="exceptions" className="relative min-h-80 scroll-mt-16 xl:col-span-4">
          <Section title="Operational exceptions" description="Open now, most severe first" className="max-h-[34rem] xl:absolute xl:inset-0 xl:max-h-none">
            <div className="max-h-full overflow-y-auto">
              <AlertList alerts={alerts} />
            </div>
          </Section>
        </div>
      </div>

      <TowerSummaries db={db} now={now} />

      {can(user.role, "workforce.view") && <TowerWorkforce db={db} now={now} />}

      <Section title="Material flow" description={`Pallets or positions in each stage now; movements completed in: ${RANGES[period.key].toLowerCase()}${data.legacyReceived ? `. ${data.legacyReceived} of the receipts are legacy demo history with no inbound record` : ""}`}>
        <MaterialFlow stages={data.flow} />
      </Section>

      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Section title="Inbound and outbound by hour" description="Pallets, by hour of day">
          <ThroughputChart data={data.hourly} />
        </Section>
        <Section title="Wave progress" description="Lines picked against lines in the wave">
          {waveStats.length ? (
            <ul className="space-y-3">
              {waveStats.map((w) => (
                <li key={w.plan.seq}>
                  <p className="mb-1 flex justify-between text-sm">
                    <Link href="/picking" className="font-medium text-primary hover:underline">{w.plan.name}</Link>
                    <span className="tabular-nums">{w.completion}% of {w.lines} lines · departs {hhmm(w.departBy)}</span>
                  </p>
                  <ProgressBar value={w.completion} max={100} label={w.plan.name} />
                </li>
              ))}
            </ul>
          ) : (
            <Unavailable title="No wave today">Planned volume by design: 200 store orders and 4,000 lines a day.</Unavailable>
          )}
        </Section>
        <Section title="Reserve utilisation trend" description="End of each day, last 14 days">
          <UtilisationChart data={data.occupancyTrend} />
        </Section>
        <Section title="Activity by role" description="Stock movements in the period">
          <RoleChart data={data.byRole} />
        </Section>
        <Section title="Ledger integrity" description="Balances recomputed from every transaction">
          <p className="text-2xl font-semibold tabular-nums">{ledger.mismatches.length === 0 ? "Consistent" : `${ledger.mismatches.length} differences`}</p>
          <p className="text-sm text-muted-foreground">
            {formatNumber(ledger.transactions)} transactions reconcile to {formatNumber(ledger.balances)} stock balances.
          </p>
        </Section>
      </div>

      <Section
        title="Recent transactions"
        description="Latest movements in the period"
        actions={<Link href="/transactions" className="text-xs font-medium text-primary hover:underline">Open ledger</Link>}
      >
        <TransactionTable rows={recent} />
      </Section>
    </>
  );
}
