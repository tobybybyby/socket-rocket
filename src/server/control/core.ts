/** Shared by the control services: codes, settings and the few movements they need. */
import type { StockStatus } from "../../generated/prisma/enums";
import { actor, audit, fail, locationByCode, needReason, raise, type Ctx, type Db } from "../inbound/core";
import { inTx, move, type Tx } from "../outbound/core";

export { actor, audit, fail, inTx, locationByCode, move, needReason, raise, type Ctx, type Db, type Tx };

export const code = (prefix: string, n: number, width = 4) => `${prefix}-${String(n).padStart(width, "0")}`;
export const dateCode = (at: Date) => new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10).replaceAll("-", "");

export async function parameter(db: Db, key: string, fallback: number) {
  const row = await db.designParameter.findUnique({ where: { key } });
  const value = row ? Number(row.value) : NaN;
  return Number.isFinite(value) ? value : fallback;
}

/** A new licence plate with its own prefix, so that the source of a pallet or tote is readable. */
export async function newLpn(tx: Tx, ctx: Ctx, prefix: string, type: "PALLET" | "CARTON" = "CARTON") {
  const n = await tx.lpn.count({ where: { code: { startsWith: `${prefix}-` } } });
  return tx.lpn.create({ data: { code: code(prefix, n + 1, 6), type, createdAt: ctx.at } });
}

export async function lastTransactionId(db: Db) {
  return (await db.inventoryTransaction.aggregate({ _max: { id: true } }))._max.id ?? 0;
}

/** The stock of one licence plate and product in one status, wherever it stands. */
export async function stockOf(db: Db, lpnCode: string, skuId: number, status: StockStatus) {
  return db.inventoryBalance.findFirst({ where: { lpn: { code: lpnCode }, skuId, status }, include: { location: true, lpn: true } });
}

/** Closes active exceptions about one record once its cause is gone. */
export async function clearExceptions(db: Db, at: Date, kind: string, entity: string, resolution: string) {
  await db.opsException.updateMany({ where: { kind, entity, resolvedAt: null }, data: { resolvedAt: at, status: "RESOLVED", resolution } });
}
