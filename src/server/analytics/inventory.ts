/** Stock analytics from the recorded ledger and balances. History has no stock of its own. */
import { DAY_MS } from "../../domain/period";
import type { PrismaClient } from "../../generated/prisma/client";

export const AGE_BANDS = [30, 90, 180];
export const bandLabel = (days: number, bands: number[]) => {
  const i = bands.findIndex((b) => days <= b);
  if (i === 0) return `0–${bands[0]} days`;
  return i === -1 ? `over ${bands.at(-1)} days` : `${bands[i - 1] + 1}–${bands[i]} days`;
};
/** No outbound movement for this long while in stock. */
export const SLOW_DAYS = 90;
export const DEAD_DAYS = 180;

export async function inventoryAnalytics(db: PrismaClient, now: number, bands = AGE_BANDS) {
  const [balances, outbound] = await Promise.all([
    db.inventoryBalance.findMany({ where: { quantity: { gt: 0 } }, include: { sku: true, lot: true, location: true } }),
    db.inventoryTransaction.findMany({ where: { type: { in: ["PICK", "SHIP"] }, reversedBy: null }, select: { skuId: true, occurredAt: true, quantity: true, type: true } }),
  ]);
  const firstMove = await db.inventoryTransaction.findFirst({ orderBy: { occurredAt: "asc" }, select: { occurredAt: true } });
  const historyDays = firstMove ? (now - firstMove.occurredAt.getTime()) / DAY_MS : 0;
  const lastOut = new Map<number, number>();
  const picked90 = new Map<number, number>();
  const moves = new Map<number, number>();
  for (const t of outbound) {
    const at = t.occurredAt.getTime();
    lastOut.set(t.skuId, Math.max(lastOut.get(t.skuId) ?? 0, at));
    if (t.type === "PICK") {
      moves.set(t.skuId, (moves.get(t.skuId) ?? 0) + 1);
      if (at >= now - 90 * DAY_MS) picked90.set(t.skuId, (picked90.get(t.skuId) ?? 0) + t.quantity);
    }
  }
  const ages = new Map<string, number>();
  const conditions = new Map<string, number>();
  const bySku = new Map<number, { code: string; category: string; qty: number; available: number; value: number | null; oldestDays: number; locations: Set<string> }>();
  for (const b of balances) {
    const days = Math.floor((now - b.lot.receivedAt.getTime()) / DAY_MS);
    ages.set(bandLabel(days, bands), (ages.get(bandLabel(days, bands)) ?? 0) + b.quantity);
    conditions.set(b.status, (conditions.get(b.status) ?? 0) + b.quantity);
    const row = bySku.get(b.skuId) ?? { code: b.sku.code, category: b.sku.family.replace(/_/g, " ").toLowerCase(), qty: 0, available: 0, value: b.sku.unitCostVnd === null ? null : 0, oldestDays: 0, locations: new Set<string>() };
    row.qty += b.quantity;
    if (b.status === "AVAILABLE") row.available += b.quantity;
    if (row.value !== null) row.value += b.quantity * b.sku.unitCostVnd!;
    row.oldestDays = Math.max(row.oldestDays, days);
    row.locations.add(b.location.code);
    bySku.set(b.skuId, row);
  }
  const rows = [...bySku].map(([id, r]) => {
    const sinceOut = lastOut.has(id) ? Math.floor((now - lastOut.get(id)!) / DAY_MS) : null;
    const dailyDemand = (picked90.get(id) ?? 0) / Math.max(1, Math.min(90, historyDays));
    // Without enough ledger history a SKU is not called slow or dead.
    const quiet = sinceOut ?? historyDays;
    return {
      ...r, locations: r.locations.size, moves: moves.get(id) ?? 0, sinceOut,
      daysOfSupply: dailyDemand > 0 ? r.available / dailyDemand : null,
      movement: quiet >= DEAD_DAYS ? "Dead stock" : quiet >= SLOW_DAYS ? "Slow-moving" : sinceOut === null ? "No outbound yet" : "Moving",
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
  const skuCount = await db.sku.count();
  const valued = rows.filter((r) => r.value !== null);
  return {
    rows,
    historyDays,
    ageing: [...bands.map((b) => bandLabel(b, bands)), bandLabel(bands.at(-1)! + 1, bands)].map((label) => ({ label, quantity: ages.get(label) ?? 0 })),
    conditions: [...conditions].map(([status, quantity]) => ({ status: status.replace(/_/g, " ").toLowerCase(), quantity })),
    availability: skuCount ? (rows.filter((r) => r.available > 0).length / skuCount) * 100 : null,
    stockedOut: skuCount - rows.filter((r) => r.available > 0).length,
    value: valued.length ? valued.reduce((n, r) => n + r.value!, 0) : null,
    valuedSkus: valued.length,
  };
}
