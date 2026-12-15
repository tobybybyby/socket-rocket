/** Shared by the outbound services: codes, locations, movements and the derived order stage. */
import type { Prisma } from "../../generated/prisma/client";
import type { StockStatus } from "../../generated/prisma/enums";
import type { MovementKind } from "../../domain/movements";
import { dayStart } from "../../domain/period";
import { PACK_TOLERANCE_PCT } from "../../domain/outbound";
import { actor, audit, fail, locationByCode, raise, type Ctx, type Db } from "../inbound/core";
import { postWithin } from "../ledger";

export { actor, audit, fail, locationByCode, raise, type Ctx, type Db };
export type Tx = Prisma.TransactionClient;

export const HOUR = 3_600_000;
/** Vietnam calendar day, "2026-12-13". */
export const dayKey = (at: Date | number) => new Date(Number(at) + 7 * HOUR).toISOString().slice(0, 10);
/** An hour of a Vietnam day, 9.5 being 09:30. */
export const atHour = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00+07:00`) + hour * HOUR);
export const todayStart = (at: Date) => new Date(dayStart(at.getTime()));

/** Stock that has been picked but stands on no fixed position. */
export const MOBILE = { conveyor: "PL-CONV", run: "PICK-RUN" } as const;

export const inTx = <T>(ctx: Ctx, work: (tx: Tx) => Promise<T>) => ctx.db.$transaction(work, { timeout: 180_000, maxWait: 60_000 });

export async function tolerance(db: Db) {
  const p = await db.designParameter.findUnique({ where: { key: "packTolerancePct" } });
  return p ? Number(p.value) : PACK_TOLERANCE_PCT;
}

export async function setting(db: Db, key: string) {
  return (await db.systemMeta.findUnique({ where: { key } }))?.value ?? null;
}
export async function putSetting(db: Db, key: string, value: string) {
  await db.systemMeta.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function nextCode(rows: Promise<number>, prefix: string, width = 4) {
  return `${prefix}-${String((await rows) + 1).padStart(width, "0")}`;
}

export interface Move {
  type: MovementKind;
  skuId: number;
  lotId: number;
  quantity: number;
  fromId: number;
  toId: number;
  fromStatus: StockStatus | null;
  toStatus: StockStatus | null;
  lpnId?: number | null;
  toLpnId?: number | null;
  refType: string;
  refId: string;
  reason?: string;
  key?: string;
}

export function move(tx: Tx, ctx: Ctx, m: Move) {
  return postWithin(tx, {
    type: m.type,
    operatorId: ctx.userId,
    skuId: m.skuId,
    lotId: m.lotId,
    quantity: m.quantity,
    fromLocationId: m.fromId,
    toLocationId: m.toId,
    fromStatus: m.fromStatus,
    toStatus: m.toStatus,
    lpnId: m.lpnId ?? null,
    toLpnId: m.toLpnId ?? null,
    referenceType: m.refType,
    referenceId: m.refId,
    reason: m.reason,
    idempotencyKey: m.key,
    origin: ctx.origin,
    occurredAt: ctx.at,
  });
}

/** Close the open exceptions of one kind on one record, once the cause is gone. */
export async function settle(db: Db, at: Date, kind: string, entity: string, resolution: string) {
  await db.opsException.updateMany({ where: { kind, entity, resolvedAt: null }, data: { resolvedAt: at, resolution, status: "RESOLVED" } });
}

export const orderInclude = {
  customer: true,
  wave: true,
  shipment: true,
  lines: { include: { sku: true, allocations: { include: { location: true } } } },
  units: true,
} satisfies Prisma.OutboundOrderInclude;

export type OrderRow = Prisma.OutboundOrderGetPayload<{ include: typeof orderInclude }>;

/** Reserve stock that a pick-location method is waiting for. */
export const awaitingRefill = (a: { method: string; status: string; location: { type: string } }) =>
  a.status === "OPEN" && (a.method === "UNIT" || a.method === "CARTON") && a.location.type !== "CARTON_LANE" && a.location.type !== "PICK_FACE";

/** The order's stage follows from its lines, handling units and shipment. It is never set by hand. */
export function stageOf(order: OrderRow) {
  if (["CANCELLED", "CLOSED", "PARTIALLY_DELIVERED", "DELIVERED"].includes(order.stage) && order.deliveredAt) return order.stage;
  if (order.stage === "CANCELLED") return "CANCELLED";
  if (order.holdReason) return "ON_HOLD";
  if (!order.confirmedAt) return "DRAFT";
  if (order.dispatchedAt) return "DISPATCHED";

  const ordered = order.lines.reduce((n, l) => n + l.orderedQty, 0);
  const reserved = order.lines.reduce((n, l) => n + l.allocatedQty, 0);
  if (!order.releasedAt) {
    if (!order.allocatedAt) return "CONFIRMED";
    if (reserved === 0) return "PENDING_ALLOCATION";
    return reserved < ordered ? "PARTIALLY_ALLOCATED" : "ALLOCATED";
  }

  const open = order.lines.flatMap((l) => l.allocations).filter((a) => a.status === "OPEN");
  const picked = order.lines.reduce((n, l) => n + l.pickedQty, 0);
  const units = order.units.filter((u) => u.status !== "HELD");
  if (open.length) {
    if (open.every(awaitingRefill)) return "AWAITING_REPLENISHMENT";
    if (picked > 0) return "PARTIALLY_PICKED";
    return order.pickStartedAt ? "PICKING" : "RELEASED";
  }
  if (order.lines.some((l) => l.sku.pickType === "KIT" && l.shortQty > 0)) return "VAS";
  if (!units.length) return "PENDING_ALLOCATION";
  if (units.every((u) => u.status === "LOADED")) return "LOADING";
  if (units.every((u) => u.status === "STAGED" || u.status === "LOADED")) return units.some((u) => u.status === "LOADED") ? "LOADING" : "STAGED";
  if (units.every((u) => ["CHECKED", "STAGED", "LOADED"].includes(u.status))) return "READY_FOR_STAGING";
  return "PACKING";
}

/** Recomputes the stage and stamps the first time each milestone is reached. */
export async function refreshOrder(db: Db, orderId: number, at: Date) {
  const order = await db.outboundOrder.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude });
  const stage = stageOf(order);
  const units = order.units.filter((u) => u.status !== "HELD");
  const done = (statuses: string[]) => units.length > 0 && units.every((u) => statuses.includes(u.status));
  const complete = order.releasedAt && !order.lines.some((l) => l.allocations.some((a) => a.status === "OPEN"));
  await db.outboundOrder.update({
    where: { id: orderId },
    data: {
      stage,
      pickedAt: order.pickedAt ?? (complete && units.length ? at : null),
      packedAt: order.packedAt ?? (complete && done(["PACKED", "CHECKED", "STAGED", "LOADED"]) ? at : null),
      stagedAt: order.stagedAt ?? (complete && done(["STAGED", "LOADED"]) ? at : null),
      loadedAt: order.loadedAt ?? (complete && done(["LOADED"]) ? at : null),
    },
  });
  return stage;
}
