/** Inventory read models: the same balances seen by SKU, location, licence plate and lot. */
import type { PrismaClient } from "../generated/prisma/client";
import { bucketOf, fifoOrder, stockStatus, type Bucket } from "../domain/inventory";
import { DAY_MS } from "../domain/period";

/** Days of shipment history used for sales velocity. */
export const VELOCITY_DAYS = 30;

export async function inventorySnapshot(db: PrismaClient, now = Date.now()) {
  const [skus, balances, holds, shipments, reservations] = await Promise.all([

    db.sku.findMany({ include: { supplier: true, homeLocations: true }, orderBy: { code: "asc" } }),
    db.inventoryBalance.findMany({ include: { lot: true, lpn: true, location: { include: { zone: true } } } }),
    db.qualityHold.findMany({ where: { closedAt: null } }),
    db.inventoryTransaction.findMany({
      where: { type: "SHIP", occurredAt: { gte: new Date(now - VELOCITY_DAYS * DAY_MS) }, reversedBy: null },
      select: { skuId: true, quantity: true },
    }),
    // Reservations do not move stock, but reserved stock is no longer free to promise.
    db.allocation.groupBy({ by: ["skuId"], where: { status: "OPEN" }, _sum: { quantity: true } }),
  ]);
  const holdByLpn = new Map(holds.map((h) => [h.lpnCode, h.condition]));
  const skuById = new Map(skus.map((s) => [s.id, s]));
  const positions = balances.map((b) => ({
    ...b,
    sku: skuById.get(b.skuId)!,
    bucket: bucketOf(b.status, holdByLpn.get(b.lpn?.code ?? null)),
    forward: b.location.type === "PICK_FACE" || b.location.type === "CARTON_LANE",
    ageDays: Math.max(0, Math.floor((now - b.lot.receivedAt.getTime()) / DAY_MS)),
  }));

  const summaries = skus.map((sku) => {
    const own = positions.filter((p) => p.skuId === sku.id);
    const sum = (rows: typeof own) => rows.reduce((total, p) => total + p.quantity, 0);
    const bucket = (b: Bucket) => sum(own.filter((p) => p.bucket === b));
    const onHand = sum(own);
    const reserved = reservations.find((r) => r.skuId === sku.id)?._sum.quantity ?? 0;
    const available = bucket("Available") - reserved;
    const shipped = shipments.filter((s) => s.skuId === sku.id).reduce((total, s) => total + s.quantity, 0);
    const perDay = shipped / VELOCITY_DAYS;
    // The place holding most of the SKU.
    const byLocation = new Map<string, number>();
    for (const p of own) byLocation.set(p.location.code, (byLocation.get(p.location.code) ?? 0) + p.quantity);
    const primary = [...byLocation].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    return {
      sku,
      onHand,
      available,
      allocated: bucket("Allocated") + reserved,
      pending: bucket("Pending put-away"),
      held: bucket("Quarantined") + bucket("Damaged"),
      forward: sum(own.filter((p) => p.forward)),
      locations: byLocation.size,
      primary,
      primaryZone: own.find((p) => p.location.code === primary)?.location.zone?.name ?? null,
      perDay,
      daysOfInventory: perDay > 0 ? available / perDay : null,
      value: sku.unitCostVnd === null ? null : onHand * sku.unitCostVnd,
      annualValue: sku.unitCostVnd === null ? null : Math.round(perDay * 365 * sku.unitCostVnd),
      status: stockStatus(onHand, available, sku.reorderPointQty, sku.maxQty),
    };
  });

  return { positions, summaries };
}

export type Snapshot = Awaited<ReturnType<typeof inventorySnapshot>>;

/** Lots with stock, oldest first, numbered in the order FIFO would use them within each SKU. */
export function lotRows(snapshot: Snapshot) {
  const lots = new Map<number, { id: number; lotNo: string; receivedAt: Date; skuId: number; rows: Snapshot["positions"] }>();
  for (const p of snapshot.positions) {
    const lot = lots.get(p.lotId) ?? { id: p.lotId, lotNo: p.lot.lotNo, receivedAt: p.lot.receivedAt, skuId: p.skuId, rows: [] };
    lot.rows.push(p);
    lots.set(p.lotId, lot);
  }
  const rank = new Map<number, number>();
  return fifoOrder([...lots.values()]).map((lot) => {
    const fifo = (rank.get(lot.skuId) ?? 0) + 1;
    rank.set(lot.skuId, fifo);
    return { ...lot, fifo };
  });
}
