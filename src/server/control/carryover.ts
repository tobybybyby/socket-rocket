/** The Phase 4 carry-overs: authorised substitution, coil refill inside the cage, dispatch photographs. */
import { STAFFING, type StaffProfile } from "../../domain/control";
import { openStock, reallocateLine } from "../outbound/orders";
import { refreshOrder } from "../outbound/core";
import { evaluateWithin } from "../outbound/replenishment";
import { actor, audit, code, fail, inTx, locationByCode, move, needReason, newLpn, type Ctx, type Db } from "./core";
import { applyStaffing } from "./setup";

// ───────────── Substitution ─────────────

/** Lines still short that have a configured substitute. Nothing is matched by name or category. */
export async function substitutable(db: Db) {
  const [maps, lines] = await Promise.all([
    db.skuSubstitute.findMany({ where: { active: true } }),
    db.outboundLine.findMany({
      where: { shortQty: { gt: 0 }, outboundOrder: { dispatchedAt: null, stage: { not: "CANCELLED" } } },
      include: { sku: true, outboundOrder: { include: { customer: true } } },
    }),
  ]);
  const skus = await db.sku.findMany({ where: { id: { in: maps.map((m) => m.substituteId) } } });
  return lines.flatMap((line) =>
    maps.filter((m) => m.skuId === line.skuId).map((map) => ({ line, map, substitute: skus.find((s) => s.id === map.substituteId)! })),
  );
}

export async function substitute(ctx: Ctx, input: { lineId: number; substituteId: number; quantity: number; reason: string; customerApprovalRef?: string }) {
  const user = await actor(ctx, "substitute.authorise");
  const reason = needReason(input.reason);
  return inTx(ctx, async (tx) => {
    const line = await tx.outboundLine.findUniqueOrThrow({ where: { id: input.lineId }, include: { sku: true, outboundOrder: true } });
    const order = line.outboundOrder;
    if (order.dispatchedAt || order.stage === "CANCELLED") fail("STATE", "The order has left or is cancelled.");
    const map = (await tx.skuSubstitute.findFirst({ where: { skuId: line.skuId, substituteId: input.substituteId, active: true } }))
      ?? fail("NOT_COMPATIBLE", "No compatibility mapping is configured between these two products.");
    const open = line.orderedQty - line.allocatedQty;
    if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > open) fail("QUANTITY", `Only the unreserved ${open} ${line.sku.baseUom} can be substituted.`);
    if ((input.quantity * map.numerator) % map.denominator) fail("CONVERSION", `The conversion ${map.numerator}:${map.denominator} does not give whole units.`);
    const substituteQty = (input.quantity * map.numerator) / map.denominator;
    if (map.customerApproval && !input.customerApprovalRef?.trim()) fail("CUSTOMER_APPROVAL", "This substitution needs the store's approval reference.");
    const other = await tx.sku.findUniqueOrThrow({ where: { id: map.substituteId } });
    const free = (await openStock(tx, [other.id])).get(other.id)?.reduce((n, s) => n + s.atp, 0) ?? 0;
    if (free < substituteQty) fail("SHORT", `Only ${free} ${other.baseUom} of ${other.code} are free.`);

    const ordered = line.orderedQty - input.quantity;
    const short = Math.max(0, ordered - line.allocatedQty);
    await tx.outboundLine.update({ where: { id: line.id }, data: { orderedQty: ordered, shortQty: short, ...(short ? {} : { shortReason: null }) } });
    const existing = await tx.outboundLine.findFirst({ where: { outboundOrderId: order.id, skuId: other.id } });
    const added = existing
      ? await tx.outboundLine.update({ where: { id: existing.id }, data: { orderedQty: { increment: substituteQty } } })
      : await tx.outboundLine.create({ data: { outboundOrderId: order.id, skuId: other.id, orderedQty: substituteQty } });
    await reallocateLine(tx, ctx, added.id);
    await tx.orderSubstitution.create({
      data: {
        orderNo: order.orderNo, originalLineId: line.id, substituteLineId: added.id, originalSkuId: line.skuId, substituteSkuId: other.id,
        originalQty: input.quantity, substituteQty, reason, customerApprovalRef: input.customerApprovalRef?.trim() || null, authorisedById: user.id, at: ctx.at,
      },
    });
    if (order.releasedAt) await evaluateWithin(tx, ctx, { skuIds: [other.id] });
    await refreshOrder(tx, order.id, ctx.at);
    await audit(tx, user, ctx.at, {
      action: "SUBSTITUTE", entityType: "Order", entityId: order.orderNo, fromState: `${input.quantity} × ${line.sku.code}`, toState: `${substituteQty} × ${other.code}`,
      quantity: substituteQty, reason, detail: input.customerApprovalRef ? `Store approval ${input.customerApprovalRef}` : "No store approval required",
    });
    return order.orderNo;
  });
}

// ───────────── Coil refill inside the wire cage ─────────────

export const CAGE_TASK = "CAGE";

/** Wire products whose level-1 positions hold fewer coils than the minimum, with a source pallet above. */
export async function cageNeeds(db: Db, minimum = 20) {
  const [skus, balances, open] = await Promise.all([
    db.sku.findMany({ where: { pickType: "WIRE_CAGE", active: true }, orderBy: { code: "asc" } }),
    db.inventoryBalance.findMany({
      where: { status: "AVAILABLE", sku: { pickType: "WIRE_CAGE" }, location: { type: "RESERVE", blocked: false } },
      include: { location: true, lpn: true, lot: true },
      orderBy: [{ lot: { receivedAt: "asc" } }, { id: "asc" }],
    }),
    db.task.findMany({ where: { type: "MOVE", subtype: CAGE_TASK, status: { notIn: ["DONE", "CANCELLED"] } } }),
  ]);
  return skus.flatMap((sku) => {
    const own = balances.filter((b) => b.skuId === sku.id);
    const low = own.filter((b) => b.location.securedPick).reduce((n, b) => n + b.quantity, 0);
    const source = own.find((b) => !b.location.securedPick && b.lpnId);
    return low < minimum && source ? [{ sku, onLevel1: low, minimum, source, task: open.find((t) => t.skuCode === sku.code) ?? null }] : [];
  });
}

export async function createCageTask(ctx: Ctx, input: { skuCode: string; quantity: number; assigneeId: number; destination?: string }) {
  const user = await actor(ctx, "inventory.replenish", "outbound.supervise");
  return inTx(ctx, async (tx) => {
    const need = (await cageNeeds(tx, Number.MAX_SAFE_INTEGER)).find((n) => n.sku.code === input.skuCode) ?? fail("NO_SOURCE", "No upper cage position holds this product.");
    if (need.task) fail("DUPLICATE", "A refill task for this product is already open.");
    const source = need.source;
    if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > source.quantity) fail("QUANTITY", `Move 1 to ${source.quantity} coils.`);
    const taken = await tx.task.findMany({ where: { type: "MOVE", subtype: CAGE_TASK, status: { notIn: ["DONE", "CANCELLED"] } } });
    const destination = input.destination
      ? await locationByCode(tx, input.destination.trim().toUpperCase())
      : (await tx.location.findFirst({ where: { securedPick: true, blocked: false, balances: { some: { skuId: need.sku.id } }, code: { notIn: taken.map((t) => t.toCode!) } }, orderBy: { code: "asc" } }))
        ?? (await tx.location.findFirst({ where: { securedPick: true, blocked: false, balances: { none: {} }, code: { notIn: taken.map((t) => t.toCode!) } }, orderBy: { code: "asc" } }))
        ?? fail("NO_POSITION", "No level-1 cage position is free.");
    if (!destination.securedPick) fail("NOT_SECURED", `${destination.code} is not a level-1 position inside the wire cage.`);
    const other = await tx.inventoryBalance.findFirst({ where: { locationId: destination.id, skuId: { not: need.sku.id } } });
    if (other) fail("OCCUPIED", `${destination.code} holds another product.`);
    const person = (await tx.user.findUnique({ where: { id: input.assigneeId } })) ?? fail("NOT_FOUND", "Choose an operator.");
    if (!person.onShift || !person.active) fail("RESOURCE", `${person.name} is not on shift.`);
    const task = await tx.task.create({
      data: {
        type: "MOVE", subtype: CAGE_TASK, status: "ASSIGNED", priority: 70, assigneeId: person.id, skuCode: need.sku.code, quantity: input.quantity,
        fromCode: source.location.code, toCode: destination.code, lpnCode: source.lpn!.code, referenceType: "CAGE", referenceId: code("CG", (await tx.task.count({ where: { subtype: CAGE_TASK } })) + 1), createdAt: ctx.at,
      },
    });
    await audit(tx, user, ctx.at, { action: "CAGE_REFILL_PLAN", entityType: "Task", entityId: String(task.id), toState: "Assigned", quantity: input.quantity, detail: `${need.sku.code} ${source.location.code} to ${destination.code}` });
    return task.id;
  });
}

export async function confirmCageTask(ctx: Ctx, taskId: number, input: { scan: string; destination: string; quantity: number }) {
  const user = await actor(ctx, "inventory.replenish");
  return inTx(ctx, async (tx) => {
    const task = await tx.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.type !== "MOVE" || task.subtype !== CAGE_TASK || task.status === "DONE" || task.status === "CANCELLED") fail("STATE", "This task is already closed.");
    if (input.scan.trim().toUpperCase() !== task.lpnCode) fail("WRONG_SCAN", `Scan source pallet ${task.lpnCode}.`);
    if (input.destination.trim().toUpperCase() !== task.toCode) fail("WRONG_LOCATION", `The destination is ${task.toCode}.`);
    if (input.quantity !== task.quantity) fail("QUANTITY_MISMATCH", `The task is for ${task.quantity} coils.`);
    const sku = await tx.sku.findUniqueOrThrow({ where: { code: task.skuCode! } });
    const source = await locationByCode(tx, task.fromCode!);
    const destination = await locationByCode(tx, task.toCode!);
    const lpn = await tx.lpn.findUniqueOrThrow({ where: { code: task.lpnCode! } });
    const balance = (await tx.inventoryBalance.findFirst({ where: { locationId: source.id, lpnId: lpn.id, skuId: sku.id, status: "AVAILABLE" } }))
      ?? fail("NOT_THERE", `${lpn.code} is no longer at ${source.code}.`);
    const reserved = (await tx.allocation.aggregate({ where: { status: "OPEN", locationId: source.id, lpnId: lpn.id, skuId: sku.id }, _sum: { quantity: true } }))._sum.quantity ?? 0;
    const whole = task.quantity === balance.quantity;
    if (!whole && task.quantity! > balance.quantity - reserved) fail("RESERVED", `${reserved} coils on ${lpn.code} are reserved; move at most ${balance.quantity - reserved}, or the whole pallet.`);
    const held = await tx.inventoryBalance.findFirst({ where: { locationId: destination.id, lpnId: { not: null } } });
    const toLpnId = held?.lpnId ?? (whole ? lpn.id : (await newLpn(tx, ctx, "CGE", "PALLET")).id);
    // A whole pallet takes its reservations along.
    if (whole) await tx.allocation.updateMany({ where: { status: "OPEN", locationId: source.id, lpnId: lpn.id, skuId: sku.id }, data: { locationId: destination.id, lpnId: toLpnId } });
    await move(tx, ctx, {
      type: "REPLENISHMENT", skuId: sku.id, lotId: balance.lotId, quantity: task.quantity!, fromId: source.id, toId: destination.id,
      fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: lpn.id, toLpnId, refType: "CAGE", refId: task.referenceId!, key: `cage-${task.id}`,
    });
    await tx.task.update({ where: { id: task.id }, data: { status: "DONE", startedAt: task.startedAt ?? ctx.at, completedAt: ctx.at, assigneeId: task.assigneeId ?? user.id } });
    await audit(tx, user, ctx.at, { action: "CAGE_REFILL", entityType: "Task", entityId: String(task.id), fromState: "Assigned", toState: "Done", quantity: task.quantity!, detail: `${sku.code} ${source.code} to ${destination.code}` });
    return `${task.quantity} coils are now at ${destination.code}.`;
  });
}

// ───────────── Dispatch photographs ─────────────

export const PHOTO_KINDS = { LOADING: "Vehicle loading", SEALED: "Sealed cargo" } as const;

export async function addDispatchPhoto(ctx: Ctx, shipmentNo: string, kind: keyof typeof PHOTO_KINDS, file: { name: string; mime: string; data: Uint8Array<ArrayBuffer> }) {
  const user = await actor(ctx, "inventory.ship");
  const shipment = (await ctx.db.shipment.findUnique({ where: { shipmentNo } })) ?? fail("NOT_FOUND", `There is no shipment ${shipmentNo}.`);
  if (!(kind in PHOTO_KINDS)) fail("KIND", "Choose what the photograph shows.");
  if (kind === "SEALED" && !shipment.sealNo) fail("SEAL", "Seal the load before photographing the sealed cargo.");
  if (!/^image\/(jpeg|png|webp)$/.test(file.mime) || !file.data.length || file.data.length > 5_000_000) fail("FILE", "Attach a JPEG, PNG or WebP image of at most 5 MB.");
  await ctx.db.attachment.create({
    data: { entityType: "Shipment", entityId: shipmentNo, label: `${PHOTO_KINDS[kind]}${shipment.sealNo ? ` · seal ${shipment.sealNo}` : ""}`, name: file.name, mime: file.mime, data: file.data, createdAt: ctx.at, userId: user.id },
  });
  await audit(ctx.db, user, ctx.at, { action: "DISPATCH_PHOTO", entityType: "Shipment", entityId: shipmentNo, detail: PHOTO_KINDS[kind] });
}

// ───────────── Workforce ─────────────

export async function setStaffing(ctx: Ctx, profile: StaffProfile) {
  const user = await actor(ctx, "outbound.supervise", "inbound.supervise");
  if (!(profile in STAFFING)) fail("PROFILE", "Choose a staffing profile.");
  await applyStaffing(ctx.db, profile);
  await audit(ctx.db, user, ctx.at, { action: "STAFFING", entityType: "Settings", entityId: "staffProfile", toState: profile, quantity: STAFFING[profile] });
}
