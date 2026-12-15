/**
 * Pick confirmation. A pick needs the right location, the right product and no more than the
 * task asks; the stock then travels in a handling unit of one customer order.
 */
import { CARTON } from "../../domain/outbound";
import { actor, audit, awaitingRefill, fail, inTx, locationByCode, MOBILE, move, raise, refreshOrder, type Ctx, type Tx } from "./core";
import { reallocateLine } from "./orders";
import { evaluateWithin } from "./replenishment";

export interface PickInput {
  scanLocation: string;
  /** Product code or barcode; the pallet label for a full pallet. */
  scanSku: string;
  quantity: number;
}

async function unitCode(tx: Tx, prefix: string) {
  const n = await tx.lpn.count({ where: { code: { startsWith: `${prefix}-` } } });
  return `${prefix}-${String(n + 1).padStart(6, "0")}`;
}

async function newUnit(tx: Tx, ctx: Ctx, kind: string, orderId: number, code?: string) {
  const huCode = code ?? (await unitCode(tx, "CTN"));
  const lpn = (await tx.lpn.findUnique({ where: { code: huCode } })) ?? (await tx.lpn.create({ data: { code: huCode, type: kind === "PALLET" ? "PALLET" : "CARTON", createdAt: ctx.at } }));
  const taken = await tx.handlingUnit.count({ where: { code: { startsWith: huCode } } });
  const unit = await tx.handlingUnit.create({
    data: { code: taken ? `${huCode}.${taken + 1}` : huCode, kind, orderId, createdAt: ctx.at, tareKg: kind === "CARTON" || kind === "FULL_CARTON" ? CARTON.tareKg : 0 },
  });
  return { unit, lpn };
}

export async function confirmPick(ctx: Ctx, allocationId: number, input: PickInput) {
  const user = await actor(ctx, "inventory.pick", "inventory.pack");
  return inTx(ctx, async (tx) => {
    const a = await tx.allocation.findUnique({
      where: { id: allocationId },
      include: { sku: true, location: true, lot: true, lpn: true, line: { include: { outboundOrder: { include: { wave: true } } } } },
    });
    if (!a) fail("NOT_FOUND", "There is no such pick task.");
    if (a.status !== "OPEN") fail("DUPLICATE_PICK", "This pick is already confirmed. Nothing was picked twice.");
    const order = a.line?.outboundOrder;
    if (!order) fail("STATE", "Kit components are picked from the kit work order.");
    if (!order.releasedAt) fail("NOT_RELEASED", `${order.orderNo} is not released to a wave yet.`);
    if (order.holdReason) fail("ON_HOLD", `${order.orderNo} is on hold: ${order.holdReason}`);
    if (order.wave?.stage === "PAUSED") fail("PAUSED", `${order.wave.code} is paused.`);
    if (a.paused) fail("PAUSED", "This task is paused. Resume it first.");
    if (awaitingRefill(a)) fail("AWAITING_REPLENISHMENT", `${a.sku.code} has not been brought to the pick location yet.`);

    const scanned = input.scanLocation.trim().toUpperCase();
    if (scanned !== a.location.code) fail("WRONG_LOCATION", `Go to ${a.location.code}; ${scanned || "nothing"} was scanned.`);
    const code = input.scanSku.trim().toUpperCase();
    const expected = a.method === "PALLET" ? [a.lpn?.code] : [a.sku.code, a.sku.barcode];
    if (!expected.includes(code)) {
      fail("WRONG_SKU", a.method === "PALLET" ? `Scan pallet ${a.lpn?.code}.` : `Wrong product: ${code || "nothing"} scanned, ${a.sku.code} expected.`);
    }
    const q = input.quantity;
    if (!Number.isInteger(q) || q <= 0) fail("QUANTITY", "Enter the quantity picked.");
    if (q > a.quantity) fail("OVER_PICK", `The task asks for ${a.quantity}; ${q} is too many.`);
    if ((a.method === "PALLET" && q !== a.quantity) || (a.method === "CARTON" && q % a.sku.unitsPerCarton !== 0)) {
      fail("PACKAGING", a.method === "PALLET" ? "A full pallet is taken whole." : `Full cartons of ${a.sku.unitsPerCarton} only.`);
    }

    // The handling unit: loose units share the order's open carton until it is full.
    let found: Awaited<ReturnType<typeof newUnit>> | null = null;
    const addKg = q * a.sku.unitWeightKg;
    if (a.method === "UNIT") {
      const open = await tx.handlingUnit.findFirst({ where: { orderId: order.id, kind: "CARTON", status: "PICKING" }, include: { items: true }, orderBy: { id: "desc" } });
      if (open) {
        const skus = new Map((await tx.sku.findMany({ where: { id: { in: open.items.map((i) => i.skuId) } } })).map((s) => [s.id, s]));
        const kg = open.items.reduce((n, i) => n + i.quantity * skus.get(i.skuId)!.unitWeightKg, 0);
        if (kg + addKg <= CARTON.maxKg) found = { unit: open, lpn: await tx.lpn.findUniqueOrThrow({ where: { code: open.code } }) };
        else await tx.handlingUnit.update({ where: { id: open.id }, data: { status: "PICKED", pickedAt: ctx.at } });
      }
    } else if (a.method === "COIL") {
      const open = await tx.handlingUnit.findFirst({ where: { orderId: order.id, kind: "COIL", status: "PICKING" } });
      if (open) found = { unit: open, lpn: await tx.lpn.findUniqueOrThrow({ where: { code: open.code } }) };
    }
    const kind = a.method === "UNIT" ? "CARTON" : a.method === "CARTON" ? "FULL_CARTON" : a.method;
    const { unit, lpn } = found ?? (await newUnit(tx, ctx, kind, order.id, a.method === "PALLET" ? a.lpn!.code : undefined));

    const previous = await tx.allocation.findFirst({
      where: { assigneeId: user.id, status: "PICKED", completedAt: { gte: new Date(ctx.at.getTime() - 10 * 60_000), lte: ctx.at } },
      orderBy: { completedAt: "desc" },
    });
    const left = a.quantity - q;
    // Reduce the reservation first; the ledger refuses a movement that would take reserved stock.
    await tx.allocation.update({
      where: { id: a.id },
      data: {
        quantity: left, pickedQty: a.pickedQty + q, status: left ? "OPEN" : "PICKED", assigneeId: a.assigneeId ?? user.id,
        huCode: unit.code, startedAt: a.startedAt ?? previous?.completedAt ?? ctx.at, completedAt: left ? null : ctx.at,
      },
    });
    const target = await locationByCode(tx, a.method === "UNIT" ? MOBILE.conveyor : MOBILE.run);
    await move(tx, ctx, {
      type: "PICK", skuId: a.skuId, lotId: a.lotId, quantity: q, fromId: a.locationId, toId: target.id,
      fromStatus: "AVAILABLE", toStatus: "PICKED", lpnId: a.lpnId, toLpnId: lpn.id, refType: "SO", refId: order.orderNo,
    });
    await tx.handlingUnitItem.create({ data: { unitId: unit.id, lineId: a.lineId, skuId: a.skuId, lotId: a.lotId, quantity: q } });
    await tx.outboundLine.update({ where: { id: a.lineId! }, data: { pickedQty: { increment: q } } });
    if (!order.pickStartedAt) await tx.outboundOrder.update({ where: { id: order.id }, data: { pickStartedAt: ctx.at } });

    // Close the units that can receive nothing more.
    const remaining = await tx.allocation.findMany({ where: { status: "OPEN", line: { outboundOrderId: order.id } }, select: { method: true } });
    const stillOpen = (m: string) => remaining.some((r) => r.method === m);
    const close: string[] = [];
    if (unit.kind === "CARTON") {
      if (!stillOpen("UNIT")) close.push(unit.code);
    } else if (unit.kind === "COIL") {
      if (!stillOpen("COIL")) close.push(unit.code);
    } else close.push(unit.code);
    if (close.length) await tx.handlingUnit.updateMany({ where: { code: { in: close } }, data: { status: "PICKED", pickedAt: ctx.at } });

    await refreshOrder(tx, order.id, ctx.at);
    return { huCode: unit.code, left, message: `${q} ${a.sku.baseUom} of ${a.sku.code} into ${unit.code}.` };
  });
}

async function task(tx: Tx, id: number) {
  return (
    (await tx.allocation.findUnique({ where: { id }, include: { sku: true, location: true, lpn: true, line: { include: { outboundOrder: true } } } })) ??
    fail("NOT_FOUND", "There is no such pick task.")
  );
}

export async function pauseTask(ctx: Ctx, id: number, paused: boolean) {
  const user = await actor(ctx, "inventory.pick", "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const a = await task(tx, id);
    if (a.status !== "OPEN") fail("STATE", "The task is already finished.");
    await tx.allocation.update({ where: { id }, data: { paused } });
    await audit(tx, user, ctx.at, { action: paused ? "PICK_PAUSE" : "PICK_RESUME", entityType: "Task", entityId: `PT-${id}` });
  });
}

/** Records the problem and asks for stock. Nothing is adjusted until somebody has counted. */
export async function reportShortage(ctx: Ctx, id: number, found: number) {
  const user = await actor(ctx, "inventory.pick");
  return inTx(ctx, async (tx) => {
    const a = await task(tx, id);
    await raise({ ...ctx, db: tx as Ctx["db"] }, {
      kind: "PICK_SHORTAGE", severity: "high", entity: a.location.code, href: "/picking/exceptions",
      skuCode: a.sku.code, locationCode: a.location.code,
      detail: `${a.sku.code}: ${found} found, ${a.quantity} needed for ${a.line?.outboundOrder.orderNo}. Count the location.`,
    });
    const made = await evaluateWithin(tx, ctx, { skuIds: [a.skuId], emergency: true });
    await audit(tx, user, ctx.at, { action: "PICK_SHORTAGE", entityType: "Task", entityId: `PT-${id}`, quantity: found, detail: `${made} refill task` });
    return made ? "Shortage recorded and an emergency refill raised." : "Shortage recorded. No reserve pallet is free to refill from.";
  });
}

export async function reportProblem(ctx: Ctx, id: number, kind: "PICK_DAMAGE" | "SUPERVISOR_REQUEST", note: string) {
  const user = await actor(ctx, "inventory.pick");
  return inTx(ctx, async (tx) => {
    const a = await task(tx, id);
    if (kind === "PICK_DAMAGE") await tx.allocation.update({ where: { id }, data: { paused: true } });
    await raise({ ...ctx, db: tx as Ctx["db"] }, {
      kind, severity: "high", entity: `PT-${id}`, href: "/picking/exceptions",
      detail: `${a.sku.code} at ${a.location.code}: ${note || (kind === "PICK_DAMAGE" ? "damaged at the pick face" : "picker asks for help")}`,
    });
    await audit(tx, user, ctx.at, { action: kind, entityType: "Task", entityId: `PT-${id}`, reason: note });
  });
}

/**
 * A supervisor or inspector confirms damaged stock at the pick location: it goes to quarantine,
 * the reservation is released and replacement stock is reserved.
 */
export async function quarantineAtPick(ctx: Ctx, id: number, quantity: number, origin: string) {
  const user = await actor(ctx, "inventory.hold");
  const orderNo = await inTx(ctx, async (tx) => {
    const a = await task(tx, id);
    if (a.status !== "OPEN") fail("STATE", "The task is already finished.");
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > a.quantity) fail("QUANTITY", `Enter 1 to ${a.quantity}.`);
    const quarantine = await locationByCode(tx, "QUAR-01");
    const balance = await tx.inventoryBalance.findFirst({ where: { locationId: a.locationId, skuId: a.skuId, lotId: a.lotId, lpnId: a.lpnId, status: "AVAILABLE" } });
    if (!balance) fail("NOT_THERE", `No ${a.sku.code} is recorded at ${a.location.code}.`);
    const n = await tx.lpn.count({ where: { code: { startsWith: "QH-" } } });
    const lpn = await tx.lpn.create({ data: { code: `QH-${String(n + 1).padStart(6, "0")}`, type: "CARTON", createdAt: ctx.at } });
    // Release this task's claim for the damaged part so that the ledger takes it from this order.
    await tx.allocation.update({
      where: { id },
      data: a.quantity === quantity ? { quantity: 0, status: a.pickedQty ? "PICKED" : "RELEASED", paused: false } : { quantity: a.quantity - quantity, paused: false },
    });
    await tx.outboundLine.update({ where: { id: a.lineId! }, data: { allocatedQty: { decrement: quantity } } });
    const reason = `Damaged at the pick location (${origin})`;
    await move(tx, ctx, {
      type: "STATUS_CHANGE", skuId: a.skuId, lotId: a.lotId, quantity, fromId: a.locationId, toId: quarantine.id,
      fromStatus: "AVAILABLE", toStatus: "HOLD", lpnId: a.lpnId, toLpnId: lpn.id, refType: "SO", refId: a.line!.outboundOrder.orderNo, reason,
    });
    await tx.qualityHold.create({
      data: { lpnCode: lpn.code, skuCode: a.sku.code, quantity, reason, condition: "DAMAGED", openedAt: ctx.at, defectCategory: origin, origin: "PICKING", defectSource: "UNKNOWN", skuId: a.skuId, lotId: a.lotId },
    });
    await tx.opsException.updateMany({ where: { kind: "PICK_DAMAGE", entity: `PT-${id}`, resolvedAt: null }, data: { resolvedAt: ctx.at, resolution: "Moved to quarantine" } });
    await audit(tx, user, ctx.at, { action: "PICK_QUARANTINE", entityType: "Task", entityId: `PT-${id}`, quantity, reason });
    const replaced = await reallocateLine(tx, ctx, a.lineId!);
    if (replaced) await evaluateWithin(tx, ctx, { skuIds: [a.skuId] });
    await refreshOrder(tx, a.line!.outboundOrderId, ctx.at);
    return a.line!.outboundOrder.orderNo;
  });
  return orderNo;
}
