/** Capacity, inventory, quality, equipment and cost. */
import Link from "next/link";
import { AnalyticsForm } from "@/components/analytics/action-form";
import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { fmt, Heatmap, InfoLink, Pair, vnd } from "@/components/analytics/ui";
import { Empty, ProgressBar, Section } from "@/components/page-parts";
import { AREAS, CARTON_FLOW_ALLOCATED, CARTON_FLOW_LANES, expansion, PLANNING_PALLETS } from "@/domain/analytics/capacity";
import { HOUR } from "@/domain/analytics/core";
import { COST_PARAMETERS, COST_STATUS, costs, turnover, type CostKey } from "@/domain/analytics/cost";
import { buckets, capacityHistory, equipmentStats, filterActivities, series } from "@/domain/analytics/metrics";
import { hourOf, isoDay } from "@/domain/period";
import { can } from "@/domain/rbac";
import { inventoryAnalytics, AGE_BANDS } from "@/server/analytics/inventory";
import { faceLimits, laneLimits } from "@/server/outbound/replenishment";
import { loadRates } from "@/server/analytics/service";
import type { SectionProps } from "./operations";

const r1 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const Tile = ({ label, value, note }: { label: string; value: string; note: string }) => (
  <div className="panel min-w-0 border-l-4 border-l-primary px-3 py-2"><span className="block text-xs font-medium text-muted-foreground">{label}</span><b className="block text-2xl tabular-nums">{value}</b><span className="text-xs text-muted-foreground">{note}</span></div>
);
const Tiles = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;

export async function Capacity({ ctx, pallets }: SectionProps & { pallets?: string }) {
  const { facts, filter, db, window } = ctx;
  const history = capacityHistory(facts, filter);
  const [locations, balances] = await Promise.all([
    db.location.findMany({ where: { OR: [{ blocked: true }, { type: { in: ["CARTON_LANE", "PICK_FACE"] } }] }, include: { assignedSku: true } }),
    db.inventoryBalance.findMany({ where: { quantity: { gt: 0 }, location: { type: { in: ["CARTON_LANE", "PICK_FACE"] } } }, select: { locationId: true, skuId: true, quantity: true, status: true } }),
  ]);
  const forward = locations.filter((l) => l.assignedSku);
  // Capacity in units: the configured (or default) carton limit of the face or lane.
  const capacity = forward.reduce((n, l) => n + (l.type === "CARTON_LANE" ? laneLimits(l, l.assignedSku!.code) : faceLimits(l, l.assignedSku!)).max * l.assignedSku!.unitsPerCarton, 0);
  const lanes = new Map(forward.map((l) => [l.id, l.assignedSkuId]));
  // Only stock of the face's own product counts.
  const stocked = balances.filter((b) => b.status === "AVAILABLE" && lanes.get(b.locationId) === b.skuId).reduce((n, b) => n + b.quantity, 0);
  const blocked = locations.filter((l) => l.blocked);
  const given = Number(pallets);
  const volume = Number.isFinite(given) && given > 0 ? given : PLANNING_PALLETS.peak;
  const data = series(facts, filter);
  return (
    <>
      <Tiles>
        <Tile label="Reserve occupancy" value={history[0].latest === null ? "–" : `${fmt((history[0].latest / history[0].capacity) * 100)}%`} note={`${fmt(history[0].latest, 0)} of 1,440 pallet positions, latest day`} />
        <Tile label="Carton-flow lanes allocated" value={`${fmt((CARTON_FLOW_ALLOCATED / CARTON_FLOW_LANES) * 100)}%`} note={`${CARTON_FLOW_ALLOCATED} of ${CARTON_FLOW_LANES} lanes · allocation, not stock`} />
        <Tile label="Forward pick stock" value={capacity ? `${fmt((stocked / capacity) * 100)}%` : "–"} note={`${fmt(stocked, 0)} of ${fmt(capacity, 0)} units in ${forward.length} assigned faces, now`} />
        <Tile label="Blocked locations" value={fmt(blocked.length, 0)} note="current" />
      </Tiles>
      <Section title="Capacity by area" description="Each area keeps its own unit; there is deliberately no averaged warehouse figure." actions={<InfoLink kpi="reserve" />}>
        <DataTable search={false} head={["Area", "Capacity", "Unit", "Current", "Average daily", "Peak", "Headroom at peak", "Days above 85%", "Days with data"]}
          rows={history.map((h): Cell[] => [h.label, h.capacity, h.unit, r1(h.latest), r1(h.average), r1(h.peak), h.peak === null ? null : r1(h.capacity - h.peak), h.above85, h.days])} />
        <p className="text-xs text-muted-foreground">Reserve average is time-weighted from the ledger (records) or a daily synthetic aggregate (history). Staging peaks and return area are not recorded by the application, so they are blank there; the return area is estimated from pallet footprints.</p>
      </Section>
      <Pair>
        <Section title="Reserve occupancy trend" description="% of positions"><Chart kind="area" unit="%" summary="Reserve occupancy" data={data} series={[{ key: "reserve", label: "Occupancy" }]} /></Section>
        <Section title="Blocked locations now">
          <DataTable head={["Location", "Reason"]} empty="No location is blocked." rows={blocked.map((l): Cell[] => [{ text: l.code, href: `/locations/${l.code}` }, l.blockReason ?? "No reason recorded"])} />
        </Section>
      </Pair>
      <Section title="Expansion scenarios" description="Phases 2 and 3 are options that have not been built.">
        <form className="mb-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="data" value={ctx.source} /><input type="hidden" name="range" value={window.key} />
          <label className="grid gap-1 text-xs text-muted-foreground">Inventory to hold, pallets<input type="number" min={1} name="pallets" defaultValue={volume} className="field text-foreground" /></label>
          <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Calculate</button>
          <span className="text-xs text-muted-foreground">Documented planning volumes: {PLANNING_PALLETS.average} average, {PLANNING_PALLETS.peak} peak.</span>
        </form>
        <div className="space-y-2">
          {expansion(volume).map((e) => (
            <div key={e.positions} className="grid items-center gap-2 text-sm sm:grid-cols-[18rem_1fr_12rem]">
              <span>{e.phase} · {e.positions.toLocaleString("en-US")} positions</span>
              <ProgressBar value={volume} max={e.positions} label={`${e.phase} occupancy`} limit={e.positions * 0.85} />
              <span className="tabular-nums">{fmt(e.utilisation)}% · {e.headroom < 0 ? `${fmt(-e.headroom, 0)} short` : `${fmt(e.headroom, 0)} free`}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Documented areas"><DataTable search={false} head={["Area", "Size"]} rows={AREAS.map(([name, m2]): Cell[] => [name, `${m2.toLocaleString("en-US")} m²`])} /></Section>
    </>
  );
}

export async function Inventory({ ctx }: SectionProps) {
  const { db, now, user, facts, filter } = ctx;
  const inv = await inventoryAnalytics(db, now.getTime());
  const counts = facts.quality.filter((q) => q.kind === "count" && q.at >= filter.start && q.at < filter.end);
  const counted = counts.reduce((n, q) => n + q.quantity, 0);
  const variances = counts.reduce((n, q) => n + q.bad, 0);
  const rates = can(user.role, "cost.view") ? await loadRates(db) : {};
  const reserveDays = facts.days.filter((d) => d.at >= filter.start && d.at < filter.end && d.reserveAvg !== null);
  const turn = turnover(rates, reserveDays.length ? reserveDays.reduce((n, d) => n + d.reserveAvg!, 0) / reserveDays.length : null);
  const holds = await db.qualityHold.findMany({ where: { closedAt: null } });
  return (
    <>
      <p className="rounded-md border bg-tone-info px-3 py-1.5 text-xs text-tone-info-fg">Stock figures always come from the application’s ledger and balances, whichever data source is selected: the synthetic history holds no stock. Ledger history available: {fmt(inv.historyDays, 0)} days.</p>
      <Tiles>
        <Tile label="SKUs available" value={inv.availability === null ? "–" : `${fmt(inv.availability)}%`} note={`${inv.stockedOut} SKUs without available stock now`} />
        <Tile label="Inventory accuracy" value={counted ? `${fmt(((counted - variances) / counted) * 100)}%` : "–"} note={`${variances} variances in ${counted} counts · target 99.5%`} />
        <Tile label="Stock value at unit cost" value={inv.value === null ? "–" : vnd(inv.value)} note={`${inv.valuedSkus} of ${inv.rows.length} stocked SKUs have a cost · master data, not verified`} />
        <Tile label="Turnover / days of inventory" value={turn.turnover === null ? "–" : `${fmt(turn.turnover)} / ${fmt(turn.days, 0)}`} note={turn.turnover === null ? "Needs cost of goods sold and pallet value: missing" : "From entered annual COGS"} />
      </Tiles>
      <Pair>
        <Section title="Stock age" description={`Units by days since the lot was received; bands ${AGE_BANDS.join(" / ")} days`}><Chart kind="bar" unit="units" summary="Stock ageing" data={inv.ageing} series={[{ key: "quantity", label: "Units" }]} /></Section>
        <Section title="Stock condition" description="Units by status"><Chart kind="hbar" unit="units" summary="Stock by condition" x="status" data={inv.conditions} series={[{ key: "quantity", label: "Units" }]} /></Section>
      </Pair>
      <Section title={`Open quality holds (${holds.length})`}>
        <DataTable head={["SKU", "Units", "Condition", "Status", "Defect source"]} empty="No open hold." rows={holds.map((h): Cell[] => [{ text: h.skuCode, href: `/products/${h.skuCode}` }, h.quantity, h.condition.toLowerCase(), h.status.toLowerCase(), h.defectSource.toLowerCase()])} />
      </Section>
      <Section title="By SKU" description="Days of supply = available units ÷ average daily picked units (operational, not financial days of inventory). Slow: 90 days without outbound; dead: 180. Not judged before enough ledger history exists.">
        <DataTable head={["SKU", "Category", "Units", "Available", "Locations", "Value ₫", "Oldest lot days", "Pick movements", "Days since outbound", "Days of supply", "Movement"]} rows={inv.rows.map((r): Cell[] => [{ text: r.code, href: `/products/${r.code}` }, r.category, r.qty, r.available, r.locations, r.value, r.oldestDays, r.moves, r.sinceOut, r1(r.daysOfSupply), r.movement])} />
      </Section>
    </>
  );
}

export async function Quality({ ctx }: SectionProps) {
  const { facts, filter, db, source } = ctx;
  const q = facts.quality.filter((x) => x.at >= filter.start && x.at < filter.end);
  const total = (kind: string, pick: "quantity" | "bad" = "quantity") => q.filter((x) => x.kind === kind).reduce((n, x) => n + x[pick], 0);
  const inspected = total("inspection");
  const returns = source === "recorded" ? await db.returnOrder.findMany({ where: { createdAt: { gte: new Date(filter.start), lt: new Date(filter.end) } } }) : [];
  const resolved = returns.filter((r) => r.resolvedAt);
  const by = ["supplier", "warehouse", "customer", null].map((a) => ({ label: a ?? "not established", units: q.filter((x) => x.kind === "defect" && x.attributable === a).reduce((n, x) => n + x.quantity, 0) }));
  return (
    <>
      <Tiles>
        <Tile label="Inspections with a defect" value={inspected ? `${fmt((total("inspection", "bad") / inspected) * 100)}%` : "–"} note={`${total("inspection", "bad")} of ${inspected} pallets inspected`} />
        <Tile label="Defective units" value={fmt(total("defect"), 0)} note="found in the period" />
        <Tile label="Returned lines" value={fmt(total("return"), 0)} note={`${total("return", "bad")} not fit for resale`} />
        <Tile label="RMA resolution" value={resolved.length ? `${fmt(resolved.reduce((n, r) => n + (+r.resolvedAt! - +r.createdAt), 0) / resolved.length / 86_400_000)} days` : "–"} note={source === "recorded" ? `${resolved.length} of ${returns.length} returns resolved` : "not in the synthetic history"} />
      </Tiles>
      <Pair>
        <Section title="Quality and return trend"><Chart kind="bar" summary="Defective units and returned lines" data={series(facts, filter)} series={[{ key: "defects", label: "Defective units", colour: "#b45309" }, { key: "returns", label: "Returned lines", colour: "#7c3aed" }]} /></Section>
        <Section title="Defects by cause" description="Supplier, warehouse or customer, only where established"><Chart kind="hbar" unit="units" summary="Defects by attributed cause" data={by} series={[{ key: "units", label: "Units" }]} /></Section>
      </Pair>
      <Section title="Quality events">
        <DataTable head={["Date", "Kind", "Reference", "SKU", "Checked or found", "Bad", "Cause"]} empty="No quality event in this period." rows={[...q].sort((a, b) => b.at - a.at).filter((x) => x.kind !== "count" || x.bad).map((x): Cell[] => [x.day, x.kind, x.ref, x.sku ?? null, x.quantity, x.bad, x.attributable])} />
        <p className="text-xs text-muted-foreground"><Link href="/returns" className="text-primary hover:underline">Returns</Link> · <Link href="/returns/quarantine" className="text-primary hover:underline">Quarantine</Link> · <Link href="/returns/rtv" className="text-primary hover:underline">Return to vendor</Link></p>
      </Section>
    </>
  );
}

export function Equipment({ ctx }: SectionProps) {
  const { facts, filter } = ctx;
  const stats = equipmentStats(facts, filter);
  const production = stats.filter((s) => !s.spare);
  const spare = stats.filter((s) => s.spare);
  const failures = facts.downtime.filter((d) => d.start >= filter.start && d.start < filter.end);
  const byReason = new Map<string, number>();
  for (const d of failures.filter((x) => x.category === "FAILURE")) byReason.set(d.reason, (byReason.get(d.reason) ?? 0) + ((d.end ?? facts.now) - d.start) / HOUR);
  const pareto = [...byReason].sort((a, b) => b[1] - a[1]);
  const all = pareto.reduce((n, [, h]) => n + h, 0);
  const used = [...new Set(filterActivities(facts, filter).flatMap((a) => (a.equipment ? [a.equipment] : [])))].sort();
  const heat = used.map((code) => {
    const cells = new Array<number>(12).fill(0);
    for (const a of filterActivities(facts, filter)) {
      if (a.equipment !== code || a.end === null) continue;
      const i = hourOf(a.start) - 6;
      if (i >= 0 && i < 12) cells[i] += (a.end - a.start) / 60_000;
    }
    return { label: code, cells };
  });
  const table = (list: typeof stats) => (
    <DataTable search={false} head={["Unit", "Type", "Scheduled h", "Available h", "Active h", "Idle h", "Charging h", "Planned maint. h", "Unplanned h", "Failures", "MTBF h", "MTTR h", "Availability %", "Utilisation %", "Tasks affected", "Orders affected"]}
      rows={list.map((s): Cell[] => [s.code, s.type, r1(s.scheduled), r1(s.available), /truck/i.test(s.type) ? r1(s.active) : null, /truck/i.test(s.type) ? r1(s.idle) : null, r1(s.charging), r1(s.planned), r1(s.unplanned), s.failures, r1(s.mtbf), r1(s.mttr), r1(s.availability), r1(s.utilisation), s.tasks, s.orders])} empty="No equipment in this group." />
  );
  return (
    <>
      <Section title="Production equipment" description="Scheduled = 10 operating hours a day. Idle time is available but unused; waiting for equipment is labour time, shown under Workforce history, and is not downtime." actions={<InfoLink kpi="availability" />}>{table(production)}</Section>
      <Section title="Spare equipment" description="The third reach truck is a spare: it is not in availability or utilisation totals.">{table(spare)}</Section>
      <Pair>
        <Section title="Utilisation by truck" description="Active ÷ available hours"><Chart kind="hbar" unit="%" summary="Truck utilisation" data={production.filter((s) => s.utilisation !== null).map((s) => ({ label: s.code, utilisation: r1(s.utilisation) }))} series={[{ key: "utilisation", label: "Utilisation" }]} /></Section>
        <Section title="Availability trend"><Chart kind="line" unit="%" summary="Equipment availability" data={series(facts, filter)} series={[{ key: "availability", label: "Availability" }]} /></Section>
        <Section title="Failure reasons" description="Downtime hours, largest first"><DataTable search={false} head={["Reason", "Hours", "Cumulative %"]} empty="No failure in this period." rows={pareto.reduce<Cell[][]>((rows, [reason, h]) => { const run = rows.reduce((n, r) => n + (r[1] as number), 0) + h; rows.push([reason, Math.round(h * 10) / 10, all ? Math.round((run / all) * 100) : 0]); return rows; }, [])} /></Section>
        <Section title="Workload by hour" description="Minutes of recorded work, by the hour it started">{heat.length ? <Heatmap columns={Array.from({ length: 12 }, (_, i) => `${String(i + 6).padStart(2, "0")}h`)} rows={heat} unit="Minutes" /> : <Empty>No task in this period names a unit of equipment.</Empty>}</Section>
      </Pair>
      <Section title="Downtime timeline">
        <DataTable head={["Started", "Unit", "Kind", "Hours", "Reason", "Tasks affected", "Orders affected"]} empty="No downtime recorded." rows={[...failures].sort((a, b) => b.start - a.start).map((d): Cell[] => [isoDay(d.start), d.equipment, d.category.toLowerCase(), r1(((d.end ?? facts.now) - d.start) / HOUR), d.reason, d.tasks, d.orders])} />
      </Section>
    </>
  );
}

export async function Cost({ ctx }: SectionProps) {
  const { facts, filter, previous, db, user } = ctx;
  if (!can(user.role, "cost.view")) return <p className="panel p-4 text-sm">Cost figures and labour rates are restricted to the warehouse manager.</p>;
  const rates = await loadRates(db);
  const c = costs(facts, filter, rates);
  const before = costs(facts, previous, rates);
  const group = (key: (l: (typeof c.lines)[number]) => string) => {
    const m = new Map<string, number>();
    for (const l of c.lines) m.set(key(l), (m.get(key(l)) ?? 0) + l.amount);
    return [...m].sort((a, b) => b[1] - a[1]).map(([label, amount]) => ({ label, amount: Math.round(amount) }));
  };
  const trend = buckets(filter).map((b) => {
    const x = costs(facts, { ...filter, ...b }, rates);
    return { label: b.label, labour: Math.round(x.labour), equipment: Math.round(x.equipment), other: Math.round(x.operating - x.labour - x.equipment) };
  });
  const canEdit = can(user.role, "cost.manage");
  const missing = (Object.keys(COST_PARAMETERS) as CostKey[]).filter((k) => !rates[k]);
  return (
    <>
      {c.partial && <p role="alert" className="rounded-md border border-tone-warning-fg bg-tone-warning px-3 py-1.5 text-sm text-tone-warning-fg">Partial calculation. No rate for: {c.missing.join(", ")}. Those costs are left out, not counted as zero.</p>}
      <Tiles>
        <Tile label="Operating cost" value={c.lines.length ? vnd(c.operating) : "–"} note={before.operating ? `${fmt((c.operating / before.operating - 1) * 100)}% against the period before` : "no earlier figure"} />
        <Tile label="Cost per order" value={vnd(c.perOrder)} note={`${c.orders} orders dispatched`} />
        <Tile label="Cost per picked line" value={vnd(c.perLine)} note="picking labour only" />
        <Tile label="Cost per pallet moved" value={vnd(c.perPallet)} note="inbound, storage and loading work" />
      </Tiles>
      <Tiles>
        <Tile label="Labour" value={vnd(c.labour || null)} note="direct, supporting and waiting time" />
        <Tile label="Equipment operation" value={vnd(c.equipment || null)} note="active truck hours × rate" />
        <Tile label="Cost of delays" value={vnd(c.labour ? c.delay : null)} note="labour waiting or supporting" />
        <Tile label="Inventory holding" value={vnd(c.lines.filter((l) => l.group === "inventory").reduce((n, l) => n + l.amount, 0) || null)} note="average value × rate × days ÷ 365; outside operating cost" />
      </Tiles>
      <Pair>
        <Section title="By department or activity" actions={<InfoLink kpi="costPerOrder" />}><Chart kind="hbar" height={320} unit="₫" summary="Cost by activity" data={group((l) => l.group)} series={[{ key: "amount", label: "Cost" }]} /></Section>
        <Section title="By component"><Chart kind="hbar" height={320} unit="₫" summary="Cost by component" data={group((l) => l.component)} series={[{ key: "amount", label: "Cost" }]} /></Section>
      </Pair>
      <Section title="Operating cost trend" description="Holding cost excluded"><Chart kind="stacked" unit="₫" summary="Operating cost by component over time" data={c.lines.length ? trend : []} series={[{ key: "labour", label: "Labour" }, { key: "equipment", label: "Equipment" }, { key: "other", label: "Packaging, repair, returns, damage" }]} /></Section>
      <Section title="Calculation lines"><DataTable head={["Component", "Activity", "Basis", "Amount ₫", "Rate status"]} empty="No cost can be calculated." rows={c.lines.map((l): Cell[] => [l.component, l.group, l.basis, Math.round(l.amount), COST_STATUS[l.status]])} /></Section>
      <Section title="Cost inputs and assumptions" description="VND. Leave a field blank to mark the cost as missing. Capital expenditure is not part of operating cost and is not entered here." actions={canEdit && missing.some((k) => COST_PARAMETERS[k][2] !== null) ? <AnalyticsForm action="loadDemoCosts"><button className="rounded-md border px-2 py-1 text-xs">Fill missing rates with synthetic demonstration values</button></AnalyticsForm> : undefined}>
        {!canEdit ? <Empty>Your role can read costs but not change the inputs.</Empty> : (
          <AnalyticsForm action="saveCosts" className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {(Object.keys(COST_PARAMETERS) as CostKey[]).map((k) => (
                <label key={k} className="grid content-start gap-1 text-xs text-muted-foreground">
                  {COST_PARAMETERS[k][0]} ({COST_PARAMETERS[k][1]})
                  <input name={k} type="number" min={0} step="any" defaultValue={rates[k]?.value ?? ""} className="field text-foreground" />
                  <span>{rates[k] ? COST_STATUS[rates[k]!.status] : COST_STATUS.MISSING}</span>
                </label>
              ))}
            </div>
            <label className="grid max-w-xs gap-1 text-xs text-muted-foreground">Status of the values you change
              <select name="status" defaultValue="ASSUMED" className="field text-foreground"><option value="VERIFIED">Verified cost</option><option value="ASSUMED">Assumed cost</option><option value="SYNTHETIC">Synthetic demonstration cost</option></select>
            </label>
            <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Save cost inputs</button>
          </AnalyticsForm>
        )}
      </Section>
    </>
  );
}
