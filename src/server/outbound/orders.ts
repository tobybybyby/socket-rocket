/** Store orders and the allocation engine. Allocation reserves stock; it never changes a balance. */
import { EDITABLE, type Method } from "../../domain/outbound";
import { actor, atHour, audit, dayKey, fail, inTx, locationByCode, move, nextCode, orderInclude, refreshOrder, type Ctx, type Tx } from "./core";

export interface OrderInput {
  customerId: number;
  /** Delivery day, "2026-12-14". */
  day: string;
  priority?: number;
  timeWindow?: string;
  specialHandling?: string;
  lines: { skuId: number; quantity: number }[];
}

async function checkLines(tx: Tx, lines: OrderInput["lines"]) {
  if (!lines.length) fail("LINES", "An order needs at least one line.");
  const skus = new Map((await tx.sku.findMany({ where: { id: { in: lines.map((l) => l.skuId) } } })).map((s) => [s.id, s]));
  const merged = new Map<number, number>();
  for (const l of lines) {
    const sku = skus.get(l.skuId) ?? fail("NOT_FOUND", "Unknown product on an order line.");
    if (!sku.active) fail("INACTIVE", `${sku.code} is discontinued.`);
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) fail("QUANTITY", `${sku.code}: the quantity must be a whole number of ${sku.baseUom}.`);
    merged.set(l.skuId, (merged.get(l.skuId) ?? 0) + l.quantity);
  }
  return [...merged].map(([skuId, orderedQty]) => ({ skuId, orderedQty }));
}

export async function createOrder(ctx: Ctx, input: OrderInput, options: { confirm?: boolean } = {}) {
  const user = await actor(ctx, "outbound.manage");
  return inTx(ctx, async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer?.active) fail("NOT_FOUND", "Choose an active customer.");
    const lines = await checkLines(tx, input.lines);
    const day = input.day.replaceAll("-", "");
    const orderNo = await nextCode(tx.outboundOrder.count({ where: { orderNo: { startsWith: `SO-${day}` } } }), `SO-${day}`);
    const order = await tx.outboundOrder.create({
      data: {
        orderNo,
        customerId: customer.id,
        status: "DRAFT",
        stage: options.confirm ? "CONFIRMED" : "DRAFT",
        orderedAt: ctx.at,
        confirmedAt: options.confirm ? ctx.at : null,
        dueAt: atHour(input.day, 16),
        priority: input.priority ?? customer.priority,
        routeCode: customer.route,
        timeWindow: input.timeWindow || customer.timeWindow,
        specialHandling: input.specialHandling || null,
        origin: ctx.origin,
        lines: { create: lines },
      },
    });
    await audit(tx, user, ctx.at, { action: "ORDER_CREATE", entityType: "Order", entityId: orderNo, detail: `${lines.length} lines for ${customer.code}` });
    return order;
  });
}

export async function loadOrder(tx: Tx, orderNo: string) {
  return (await tx.outboundOrder.findUnique({ where: { orderNo }, include: orderInclude })) ?? fail("NOT_FOUND", `There is no order ${orderNo}.`);
}

export async function confirmOrder(ctx: Ctx, orderNo: string) {
  const user = await actor(ctx, "outbound.manage");
  return inTx(ctx, async (tx) => {
    const order = await loadOrder(tx, orderNo);
    if (order.stage !== "DRAFT") fail("STATE", "Only a draft order can be confirmed.");
    await tx.outboundOrder.update({ where: { id: order.id }, data: { confirmedAt: ctx.at, stage: "CONFIRMED" } });
    await audit(tx, user, ctx.at, { action: "ORDER_CONFIRM", entityType: "Order", entityId: orderNo, fromState: "Draft", toState: "Confirmed" });
  });
}

async function releaseReservations(tx: Tx, orderId: number) {
  await tx.allocation.updateMany({ where: { line: { outboundOrderId: orderId }, status: "OPEN" }, data: { status: "RELEASED", quantity: 0 } });
  for (const line of await tx.outboundLine.findMany({ where: { outboundOrderId: orderId } })) {
    await tx.outboundLine.update({ where: { id: line.id }, data: { allocatedQty: line.pickedQty, shortQty: 0, shortReason: null } });
  }
}

/** Frees the reservations of an order that has not been released, so they can be given to another. */
export async function deallocate(ctx: Ctx, orderNo: string) {
  const user = await actor(ctx, "outbound.manage");
  return inTx(ctx, async (tx) => {
    const order = await loadOrder(tx, orderNo);
    if (order.releasedAt) fail("STATE", "The order is already released to a wave.");
    await releaseReservations(tx, order.id);
    await tx.outboundOrder.update({ where: { id: order.id }, data: { allocatedAt: null } });
    await audit(tx, user, ctx.at, { action: "ALLOCATION_RELEASE", entityType: "Order", entityId: orderNo });
    return refreshOrder(tx, order.id, ctx.at);
  });
}

export async function editOrder(ctx: Ctx, orderNo: string, lines: OrderInput["lines"]) {
  const user = await actor(ctx, "outbound.manage");
  return inTx(ctx, async (tx) => {
    const order = await loadOrder(tx, orderNo);
    if (order.releasedAt || !EDITABLE.includes(order.stage)) fail("STATE", "An order can be changed only before it is released.");
    const next = await checkLines(tx, lines);
    await releaseReservations(tx, order.id);
    await tx.allocation.deleteMany({ where: { line: { outboundOrderId: order.id } } });
    await tx.outboundLine.deleteMany({ where: { outboundOrderId: order.id } });
    await tx.outboundOrder.update({ where: { id: order.id }, data: { allocatedAt: null, lines: { create: next } } });
    await audit(tx, user, ctx.at, { action: "ORDER_EDIT", entityType: "Order", entityId: orderNo, detail: `${next.length} lines` });
    return refreshOrder(tx, order.id, ctx.at);
  });
}

/**
 * Cancels before loading. Reservations are released; stock already picked goes back with a
 * movement of its own (to the lane it came from, otherwise to flexible storage).
 */
export async function cancelOrder(ctx: Ctx, orderNo: string, reason: string) {
  const user = await actor(ctx, "outbound.supervise");
  if (reason.trim().length < 5) fail("REASON_REQUIRED", "Say why the order is cancelled (at least 5 characters).");
  return inTx(ctx, async (tx) => {
    const order = await loadOrder(tx, orderNo);
    if (order.dispatchedAt || order.units.some((u) => u.status === "LOADED")) fail("STATE", "The order is loaded or has left. Handle it as a return.");
    if (order.stage === "CANCELLED") fail("STATE", "The order is already cancelled.");
    await releaseReservations(tx, order.id);
    const returns = await tx.inventoryTransaction.findMany({ where: { type: "PICK", referenceType: "SO", referenceId: orderNo } });
    const wing = await locationByCode(tx, "WING-RESERVE");
    for (const unit of order.units) {
      const lpn = await tx.lpn.findUnique({ where: { code: unit.code } });
      const items = await tx.handlingUnitItem.findMany({ where: { unitId: unit.id } });
      const loadId = unit.parentId ? (await tx.lpn.findUnique({ where: { code: (await tx.handlingUnit.findUniqueOrThrow({ where: { id: unit.parentId } })).code } }))!.id : null;
      for (const item of items) {
        const holder = loadId ?? lpn!.id;
        const held = await tx.inventoryBalance.findFirst({
          where: { skuId: item.skuId, lotId: item.lotId, lpnId: holder, status: { in: ["PICKED", "AWAITING_STAGING", "STAGED"] } },
        });
        if (!held) continue;
        const source = returns.find((r) => r.skuId === item.skuId && r.lotId === item.lotId);
        const home = source ? await tx.location.findUnique({ where: { id: source.fromLocationId } }) : null;
        const to = home?.type === "CARTON_LANE" ? home : wing;
        await move(tx, ctx, {
          type: "TRANSFER", skuId: item.skuId, lotId: item.lotId, quantity: Math.min(item.quantity, held.quantity),
          fromId: held.locationId, toId: to.id, fromStatus: held.status, toStatus: "AVAILABLE",
          lpnId: holder, toLpnId: to.type === "CARTON_LANE" ? null : lpn!.id,
          refType: "SO_CANCEL", refId: orderNo, reason,
        });
      }
      await tx.handlingUnit.update({ where: { id: unit.id }, data: { status: "HELD", positionCode: null, shipmentId: null, parentId: null } });
    }
    for (const line of order.lines) await tx.outboundLine.update({ where: { id: line.id }, data: { allocatedQty: 0, pickedQty: 0, packedQty: 0 } });
    await tx.outboundOrder.update({ where: { id: order.id }, data: { stage: "CANCELLED", status: "CANCELLED", waveId: null, shipmentId: null, holdReason: null } });
    await audit(tx, user, ctx.at, { action: "ORDER_CANCEL", entityType: "Order", entityId: orderNo, fromState: order.stage, toState: "CANCELLED", reason });
  });
}

export async function holdOrder(ctx: Ctx, orderNo: string, reason: string | null) {
  const user = await actor(ctx, "outbound.supervise");
  if (reason !== null && reason.trim().length < 5) fail("REASON_REQUIRED", "Say why the order is held (at least 5 characters).");
  return inTx(ctx, async (tx) => {
    const order = await loadOrder(tx, orderNo);
    if (order.dispatchedAt || order.stage === "CANCELLED") fail("STATE", "This order can no longer be held.");
    await tx.outboundOrder.update({ where: { id: order.id }, data: { holdReason: reason } });
    await audit(tx, user, ctx.at, { action: reason ? "ORDER_HOLD" : "ORDER_RESUME", entityType: "Order", entityId: orderNo, reason: reason ?? undefined });
    return refreshOrder(tx, order.id, ctx.at);
  });
}

// ───────────── Allocation ─────────────

interface Stock {
  skuId: number;
  lotId: number;
  locationId: number;
  lpnId: number | null;
  qty: number;
  /** Available to promise: physical less open reservations. */
  atp: number;
  place: "LANE" | "FACE" | "KIT" | "RESERVE";
  age: number;
}

const placeOf = (type: string) => (type === "CARTON_LANE" ? "LANE" : type === "PICK_FACE" ? "FACE" : type === "KIT_BUFFER" ? "KIT" : "RESERVE");
const stockKey = (s: { skuId: number; lotId: number; locationId: number; lpnId: number | null }) => `${s.skuId}|${s.lotId}|${s.locationId}|${s.lpnId ?? "-"}`;

/** Available, unreserved stock of the given products, oldest receipt first (FIFO). */
export async function openStock(tx: Tx, skuIds: number[]) {
  const [balances, reserved] = await Promise.all([
    tx.inventoryBalance.findMany({
      where: { skuId: { in: skuIds }, status: "AVAILABLE", location: { blocked: false, type: { notIn: ["QUARANTINE", "RTV", "VIRTUAL"] } } },
      include: { lot: true, location: true },
    }),
    tx.allocation.findMany({ where: { status: "OPEN", skuId: { in: skuIds } } }),
  ]);
  const held = new Map<string, number>();
  for (const a of reserved) held.set(stockKey(a), (held.get(stockKey(a)) ?? 0) + a.quantity);
  const bySku = new Map<number, Stock[]>();
  for (const b of balances.sort((a, b) => a.lot.receivedAt.getTime() - b.lot.receivedAt.getTime() || a.locationId - b.locationId)) {
    const row: Stock = {
      skuId: b.skuId, lotId: b.lotId, locationId: b.locationId, lpnId: b.lpnId, qty: b.quantity,
      atp: Math.max(0, b.quantity - (held.get(stockKey(b)) ?? 0)), place: placeOf(b.location.type), age: b.lot.receivedAt.getTime(),
    };
    bySku.set(b.skuId, [...(bySku.get(b.skuId) ?? []), row]);
  }
  return bySku;
}

export interface Take {
  stock: Stock;
  quantity: number;
  method: Method;
}

/** Which stock serves a demand, keeping packaging units apart. Returns what cannot be covered. */
export function plan(sku: { pickType: string; unitsPerCarton: number; unitsPerPallet: number }, stock: Stock[], demand: number, component = false) {
  const takes: Take[] = [];
  let need = demand;
  const take = (rows: Stock[], method: Method, unit = 1) => {
    for (const row of rows) {
      const quantity = Math.floor(Math.min(row.atp, need) / unit) * unit;
      if (quantity <= 0) continue;
      takes.push({ stock: row, quantity, method });
      row.atp -= quantity;
      need -= quantity;
      if (need <= 0) return;
    }
  };
  const at = (...places: Stock["place"][]) => places.flatMap((p) => stock.filter((s) => s.place === p));
  if (sku.pickType === "KIT") take(at("KIT"), "KIT");
  else if (sku.pickType === "WIRE_CAGE") take(at("RESERVE"), component ? "COMPONENT" : "COIL");
  else {
    if (!component) {
      // A whole reserve pallet goes out on its own direct route.
      for (const row of at("RESERVE")) {
        if (need < sku.unitsPerPallet) break;
        if (row.atp < sku.unitsPerPallet || row.atp !== row.qty || row.lpnId === null) continue;
        takes.push({ stock: row, quantity: sku.unitsPerPallet, method: "PALLET" });
        row.atp -= sku.unitsPerPallet;
        need -= sku.unitsPerPallet;
      }
      if (sku.pickType === "PALLET_FACE" && need >= sku.unitsPerCarton) {
        const loose = need % sku.unitsPerCarton;
        need -= loose;
        take(at("FACE", "RESERVE"), "CARTON", sku.unitsPerCarton);
        need += loose;
      }
    }
    if (need > 0) take(at("LANE", "RESERVE"), component ? "COMPONENT" : "UNIT");
    if (need > 0) take(at("FACE"), component ? "COMPONENT" : "UNIT");
  }
  return { takes, short: need };
}

export async function shortReason(tx: Tx, skuId: number) {
  const rows = await tx.inventoryBalance.findMany({ where: { skuId } });
  if (rows.some((b) => b.status === "AVAILABLE")) return "COMMITTED";
  if (rows.some((b) => ["HOLD", "AWAITING_INSPECTION", "AWAITING_PUTAWAY", "RTV"].includes(b.status))) return "BLOCKED_BY_QC";
  return "STOCKOUT";
}

/** Reserves stock for confirmed orders, most urgent first, in one transaction. */
export async function allocate(ctx: Ctx, orderNos: string[]) {
  const user = await actor(ctx, "outbound.manage");
  return inTx(ctx, async (tx) => {
    const orders = await tx.outboundOrder.findMany({
      where: { orderNo: { in: orderNos }, confirmedAt: { not: null }, dispatchedAt: null, holdReason: null, stage: { not: "CANCELLED" } },
      include: { lines: { include: { sku: true } } },
      orderBy: [{ priority: "asc" }, { dueAt: "asc" }, { orderNo: "asc" }],
    });
    const stock = await openStock(tx, [...new Set(orders.flatMap((o) => o.lines.map((l) => l.skuId)))]);
    let shortLines = 0;
    let lines = 0;
    for (const order of orders) {
      const rows: { lineId: number; skuId: number; lotId: number; locationId: number; lpnId: number | null; quantity: number; method: string; createdAt: Date }[] = [];
      for (const line of order.lines) {
        const need = line.orderedQty - line.allocatedQty;
        if (need <= 0) continue;
        lines++;
        const { takes, short } = plan(line.sku, stock.get(line.skuId) ?? [], need);
        rows.push(...takes.map((t) => ({
          lineId: line.id, skuId: line.skuId, lotId: t.stock.lotId, locationId: t.stock.locationId, lpnId: t.stock.lpnId,
          quantity: t.quantity, method: t.method, createdAt: ctx.at,
        })));
        if (short > 0) shortLines++;
        await tx.outboundLine.update({
          where: { id: line.id },
          data: { allocatedQty: { increment: need - short }, shortQty: short, shortReason: short > 0 ? await shortReason(tx, line.skuId) : null },
        });
      }
      if (rows.length) await tx.allocation.createMany({ data: rows });
      await tx.outboundOrder.update({ where: { id: order.id }, data: { allocatedAt: order.allocatedAt ?? ctx.at } });
      await refreshOrder(tx, order.id, ctx.at);
    }
    if (orders.length) {
      await audit(tx, user, ctx.at, {
        action: "ALLOCATE", entityType: "Order", entityId: orders.length === 1 ? orders[0].orderNo : `${orders.length} orders`,
        detail: `${lines} lines, ${shortLines} short`,
      });
    }
    return { orders: orders.length, lines, shortLines };
  });
}

// ───────────── CSV import ─────────────

export const CSV_HEADER = "order_ref,customer_code,sku_code,quantity,delivery_date,priority";

/** All rows are checked before anything is created; one bad row rejects the file. */
export async function importOrders(ctx: Ctx, csv: string) {
  await actor(ctx, "outbound.manage");
  const rows = csv.replace(/^﻿/, "").split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  if (rows[0]?.toLowerCase().replace(/\s/g, "") !== CSV_HEADER) fail("CSV", `The first row must be: ${CSV_HEADER}`);
  if (rows.length < 2) fail("CSV", "The file has no order rows.");
  if (rows.length > 5001) fail("CSV", "Import at most 5,000 rows at a time.");
  const customers = new Map((await ctx.db.customer.findMany({ where: { active: true } })).map((c) => [c.code, c]));
  const skus = new Map((await ctx.db.sku.findMany({ where: { active: true } })).map((s) => [s.code, s]));
  const errors: string[] = [];
  const orders = new Map<string, OrderInput>();
  rows.slice(1).forEach((row, i) => {
    const [ref, customerCode, skuCode, quantity, day, priority] = row.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const where = `Row ${i + 2}`;
    const customer = customers.get(customerCode?.toUpperCase());
    const sku = skus.get(skuCode?.toUpperCase());
    const qty = Number(quantity);
    const date = day || dayKey(ctx.at);
    if (!ref) errors.push(`${where}: order_ref is empty.`);
    if (!customer) errors.push(`${where}: unknown customer "${customerCode ?? ""}".`);
    if (!sku) errors.push(`${where}: unknown product "${skuCode ?? ""}".`);
    if (!Number.isInteger(qty) || qty <= 0) errors.push(`${where}: quantity must be a whole number above zero.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) errors.push(`${where}: delivery_date must be YYYY-MM-DD.`);
    if (!ref || !customer || !sku || !(qty > 0)) return;
    const order = orders.get(ref) ?? { customerId: customer.id, day: date, priority: Number(priority) || undefined, lines: [] };
    if (order.customerId !== customer.id) errors.push(`${where}: order_ref "${ref}" is used for two customers.`);
    order.lines.push({ skuId: sku.id, quantity: qty });
    orders.set(ref, order);
  });
  if (errors.length) fail("CSV", `Nothing was imported. ${errors.slice(0, 5).join(" ")}${errors.length > 5 ? ` …and ${errors.length - 5} more.` : ""}`);
  const created: string[] = [];
  for (const order of orders.values()) created.push((await createOrder(ctx, order, { confirm: true })).orderNo);
  return created;
}

/** Reserves replacement stock for what a line is missing, for example after damage. */
export async function reallocateLine(tx: Tx, ctx: Ctx, lineId: number) {
  const line = await tx.outboundLine.findUniqueOrThrow({ where: { id: lineId }, include: { sku: true } });
  const need = line.orderedQty - line.allocatedQty;
  if (need <= 0) return 0;
  const stock = await openStock(tx, [line.skuId]);
  const { takes, short } = plan(line.sku, stock.get(line.skuId) ?? [], need);
  for (const t of takes) {
    await tx.allocation.create({
      data: { lineId, skuId: line.skuId, lotId: t.stock.lotId, locationId: t.stock.locationId, lpnId: t.stock.lpnId, quantity: t.quantity, method: t.method, createdAt: ctx.at },
    });
  }
  await tx.outboundLine.update({
    where: { id: lineId },
    data: { allocatedQty: { increment: need - short }, shortQty: short, shortReason: short > 0 ? await shortReason(tx, line.skuId) : null },
  });
  return need - short;
}
