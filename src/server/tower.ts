/** Control Tower read model. Every figure is computed from the ledger, balances or a stored design value. */
import { LEGACY_RECEIPT } from "../domain/movements";
import type { PrismaClient } from "../generated/prisma/client";
import { DAY_MS, dayStart, hourOf, isoDay, type Period } from "../domain/period";
import { ROLES } from "../domain/rbac";

export interface TowerFilter {
  family?: "WIRE" | "WIRING_DEVICE" | "PROTECTION";
  zone?: string;
}

async function loadLedger(db: PrismaClient) {
  const [txs, locations] = await Promise.all([
    db.inventoryTransaction.findMany({
      orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
      select: {
        id: true, type: true, occurredAt: true, quantity: true, skuId: true, lpnId: true, toLpnId: true,
        fromLocationId: true, toLocationId: true, fromStatus: true, toStatus: true, referenceId: true, referenceType: true,
        reversesId: true, reversedBy: { select: { id: true } },
        sku: { select: { family: true } }, operator: { select: { role: true } },
      },
    }),
    db.location.findMany({ select: { id: true, type: true, zone: { select: { code: true } } } }),
  ]);
  return { txs, locations: new Map(locations.map((l) => [l.id, l])) };
}

type Ledger = Awaited<ReturnType<typeof loadLedger>>;

/** Occupied reserve positions at each requested instant, by replaying the ledger once. */
function occupancyAt({ txs, locations }: Ledger, instants: number[], family?: string) {
  const held = new Map<number, number>();
  let occupied = 0;
  const move = (locationId: number, delta: number) => {
    if (locations.get(locationId)?.type !== "RESERVE") return;
    const before = held.get(locationId) ?? 0;
    held.set(locationId, before + delta);
    if (before === 0 && delta > 0) occupied++;
    else if (before > 0 && before + delta === 0) occupied--;
  };
  let i = 0;
  return instants.map((instant) => {
    for (; i < txs.length && txs[i].occurredAt.getTime() <= instant; i++) {
      const t = txs[i];
      if (family && t.sku.family !== family) continue;
      move(t.fromLocationId, -t.quantity);
      move(t.toLocationId, t.quantity);
    }
    return occupied;
  });
}

const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

export async function towerData(db: PrismaClient, period: Period, filter: TowerFilter, now: number) {
  const ledger = await loadLedger(db);
  const { txs, locations } = ledger;
  const zoneOf = (id: number) => locations.get(id)?.zone?.code;
  const matches = (t: Ledger["txs"][number]) =>
    (!filter.family || t.sku.family === filter.family) &&
    (!filter.zone || zoneOf(t.fromLocationId) === filter.zone || zoneOf(t.toLocationId) === filter.zone);
  // Undone movements and the corrections that undid them are not work completed.
  const effective = txs.filter((t) => matches(t) && t.type !== "REVERSAL" && !t.reversedBy);
  const within = (from: number, to: number) => effective.filter((t) => t.occurredAt.getTime() >= from && t.occurredAt.getTime() < to);
  const current = within(period.start, period.end + 1);
  const previous = within(period.previous.start, period.previous.end + 1);

  // Receipt time per pallet, for dock-to-stock and put-away waiting.
  const receivedAt = new Map(effective.filter((t) => t.type === "RECEIPT").map((t) => [t.toLpnId, t.occurredAt.getTime()]));
  const gap = (rows: typeof effective, type: string, since: Map<number | null, number>) =>
    rows.flatMap((t) => (t.type === type && since.has(t.lpnId) ? [(t.occurredAt.getTime() - since.get(t.lpnId)!) / 60_000] : []));
  const stagedAt = new Map(effective.filter((t) => t.type === "STAGE").map((t) => [t.toLpnId, t.occurredAt.getTime()]));
  const loadedAt = new Map(effective.filter((t) => t.type === "LOAD").map((t) => [t.toLpnId, t.occurredAt.getTime()]));

  const reservePositions = [...locations.values()].filter((l) => l.type === "RESERVE").length;
  const days = Array.from({ length: 14 }, (_, i) => dayStart(now) - (13 - i) * DAY_MS);
  const trendInstants = days.map((d) => Math.min(now, d + DAY_MS - 1));
  const occupancyTrend = occupancyAt(ledger, trendInstants, filter.family).map((n, i) => ({
    day: isoDay(days[i]).slice(5),
    positions: n,
    pct: Math.round((n / reservePositions) * 1000) / 10,
  }));
  const [before, atEnd] = occupancyAt(ledger, [period.start, period.end], filter.family);

  // Dock-to-stock runs from vehicle docking to availability, so it comes from the inbound records.
  const docked = await db.inboundPallet.findMany({
    where: { availableAt: { not: null }, ...(filter.family ? { line: { sku: { family: filter.family } } } : {}) },
    select: { availableAt: true, visit: { select: { dockedAt: true } } },
  });
  const spans = (from: number, to: number) =>
    docked.flatMap((p) => (p.visit?.dockedAt && p.availableAt!.getTime() >= from && p.availableAt!.getTime() < to ? [(p.availableAt!.getTime() - p.visit.dockedAt.getTime()) / 60_000] : []));
  const dockSpans = spans(period.start, period.end + 1);
  const dockToStock = {
    value: average(dockSpans),
    previous: average(spans(period.previous.start, period.previous.end + 1)),
    trend: days.map((d) => average(spans(d, d + DAY_MS))).filter((v): v is number => v !== null),
    count: dockSpans.length,
  };

  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour: `${String(hour).padStart(2, "0")}:00`, inbound: 0, outbound: 0 }));
  for (const t of current) {
    if (t.type === "RECEIPT") hourly[hourOf(t.occurredAt.getTime())].inbound++;
    if (t.type === "SHIP") hourly[hourOf(t.occurredAt.getTime())].outbound++;
  }
  const busy = hourly.map((h, i) => (h.inbound || h.outbound ? i : -1)).filter((i) => i >= 0);

  const byRole = new Map<string, number>();
  for (const t of current) byRole.set(ROLES[t.operator.role], (byRole.get(ROLES[t.operator.role]) ?? 0) + 1);

  const balances = await db.inventoryBalance.findMany({
    where: { ...(filter.family ? { sku: { family: filter.family } } : {}), ...(filter.zone ? { location: { zone: { code: filter.zone } } } : {}) },
    select: { quantity: true, status: true, lpnId: true, locationId: true },
  });
  const wip = (pick: (status: string, type: string) => boolean) => {
    const rows = balances.filter((b) => pick(b.status, locations.get(b.locationId)!.type));
    return new Set(rows.map((b) => b.lpnId ?? `loose-${b.locationId}`)).size;
  };
  const done = (type: string) => current.filter((t) => t.type === type).length;
  const hours = Math.max(1, (period.end - period.start) / 3_600_000);

  const oldestWaiting = balances
    .filter((b) => b.status === "AWAITING_PUTAWAY")
    .reduce((max, b) => Math.max(max, receivedAt.has(b.lpnId) ? (now - receivedAt.get(b.lpnId)!) / 60_000 : 0), 0);

  // wip: pallets or positions now · completed: movements in the period · minutes: average time, where two scans exist.
  const flow = [
    { key: "receiving", label: "Receiving", wip: wip((s, t) => s === "AWAITING_PUTAWAY" && t === "INBOUND_STAGING"), completed: done("RECEIPT") },
    { key: "qc", label: "Quality control", wip: wip((s) => s === "HOLD" || s === "AWAITING_INSPECTION"), completed: current.filter((t) => t.fromStatus === "AWAITING_INSPECTION" && t.type === "STATUS_CHANGE").length },
    { key: "putaway", label: "Put-away", wip: wip((s) => s === "AWAITING_PUTAWAY"), completed: done("PUTAWAY"), waiting: average(gap(current, "PUTAWAY", receivedAt)), bottleneck: oldestWaiting > 60 },
    { key: "reserve", label: "Reserve storage", wip: wip((_, t) => t === "RESERVE"), completed: done("PUTAWAY") },
    { key: "replenishment", label: "Replenishment", wip: wip((_, t) => t === "PICK_FACE" || t === "CARTON_LANE"), completed: done("REPLENISHMENT") },
    { key: "picking", label: "Picking", wip: wip((s) => s === "PICKED"), completed: done("PICK") },
    { key: "packing", label: "Packing and VAS", wip: wip((s) => s === "AWAITING_STAGING"), completed: done("PACK") },
    { key: "staging", label: "Staging", wip: wip((s) => s === "STAGED"), completed: done("STAGE"), processing: average(gap(current, "LOAD", stagedAt)) },
    { key: "dispatch", label: "Dispatch", wip: wip((s) => s === "LOADED"), completed: done("SHIP"), processing: average(gap(current, "SHIP", loadedAt)) },
  ].map((s) => ({ ...s, throughput: s.completed === null ? null : s.completed / hours }));

  return {
    reservePositions,
    occupancy: { positions: atEnd, pct: (atEnd / reservePositions) * 100, changePts: ((atEnd - before) / reservePositions) * 100 },
    occupancyTrend,
    dockToStock,
    shipped: { current: done("SHIP"), previous: previous.filter((t) => t.type === "SHIP").length },
    received: done("RECEIPT"),
    legacyReceived: current.filter((t) => t.type === "RECEIPT" && t.referenceType === LEGACY_RECEIPT).length,
    hourly: busy.length ? hourly.slice(busy[0], busy.at(-1)! + 1) : [],
    byRole: [...byRole].map(([role, movements]) => ({ role, movements })).sort((a, b) => b.movements - a.movements),
    flow,
    recentIds: current.slice(-8).reverse().map((t) => t.id),
  };
}

export type TowerData = Awaited<ReturnType<typeof towerData>>;
