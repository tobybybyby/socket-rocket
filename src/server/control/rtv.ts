/**
 * Return to vendor: transfer into the annex cell, one consolidation pallet per supplier, and a
 * collection through lane L1 and dock O1. The goods stay unavailable stock of the warehouse until
 * the vendor's truck is dispatched. A vendor return is never a customer sale.
 */
import { RTV, rtvCapacity, RTV_PLAN } from "../../domain/control";
import { VIRTUAL } from "../../domain/movements";
import { actor, audit, clearExceptions, code, dateCode, fail, inTx, locationByCode, move, needReason, parameter, type Ctx, type Db, type Tx } from "./core";

export const RTV_HERE = ["IN_RTV", "CONSOLIDATED", "STAGED", "LOADING"];
const AT_WAREHOUSE = ["SCHEDULED", "GATE_IN", "WAITING", "DOCK_ASSIGNED", "DOCKED", "LOADING", "VERIFIED", "SEALED", "DOCUMENTED"];

/** Registers a held quantity for the vendor and puts it on the supplier's draft claim. */
export async function addRtvItem(tx: Tx, ctx: Ctx, holdId: number) {
  if (await tx.rtvItem.findUnique({ where: { holdId } })) return false;
  const hold = await tx.qualityHold.findUniqueOrThrow({ where: { id: holdId } });
  const sku = await tx.sku.findUniqueOrThrow({ where: { code: hold.skuCode } });
  const supplierId = hold.supplierId ?? sku.supplierId ?? fail("SUPPLIER", `${sku.code} has no supplier on record.`);
  const lotId = hold.lotId ?? (await tx.inventoryBalance.findFirstOrThrow({ where: { lpn: { code: hold.lpnCode! }, skuId: sku.id } })).lotId;
  const item = await tx.rtvItem.create({
    data: {
      code: code("RTV", (await tx.rtvItem.count()) + 1), holdId, supplierId, skuId: sku.id, lotId, quantity: hold.quantity, lpnCode: hold.lpnCode!,
      reason: hold.reason, defectSource: hold.defectSource, sourceRef: hold.palletCode ?? (hold.returnLineId ? `Return line ${hold.returnLineId}` : hold.lpnCode),
      unitCostVnd: sku.unitCostVnd ?? 0, createdAt: ctx.at,
    },
  });
  const claim =
    (await tx.supplierClaim.findFirst({ where: { supplierId, status: "DRAFT" } })) ??
    (await tx.supplierClaim.create({ data: { code: code("SRMA", (await tx.supplierClaim.count()) + 1), supplierId, createdAt: ctx.at } }));
  await tx.supplierClaimLine.create({ data: { claimId: claim.id, rtvItemId: item.id, skuId: sku.id, lotId, quantity: hold.quantity, unitCostVnd: sku.unitCostVnd ?? 0 } });
  await tx.rtvItem.update({ where: { id: item.id }, data: { claimId: claim.id } });
  await tx.task.create({
    data: {
      type: "MOVE", subtype: "RTV", status: "OPEN", priority: 60, skuCode: sku.code, quantity: hold.quantity, lpnCode: hold.lpnCode, toCode: "RTV-01",
      referenceType: "RTV", referenceId: item.code, createdAt: ctx.at,
    },
  });
  return true;
}

/** Scan the source unit, confirm the destination, and the goods are in the RTV cell. */
export async function transferToRtv(ctx: Ctx, itemId: number, input: { scan: string; destination: string }) {
  const user = await actor(ctx, "rtv.manage", "quarantine.decide");
  return inTx(ctx, async (tx) => {
    const item = await tx.rtvItem.findUniqueOrThrow({ where: { id: itemId } });
    if (item.status !== "AWAITING_TRANSFER") fail("STATE", `${item.code} has already been moved.`);
    if (input.scan.trim().toUpperCase() !== item.lpnCode) fail("WRONG_SCAN", `Scan handling unit ${item.lpnCode}.`);
    if (input.destination.trim().toUpperCase() !== "RTV-01") fail("WRONG_LOCATION", "Vendor returns go to RTV-01.");
    const cell = await locationByCode(tx, "RTV-01");
    // The inbound quarantine screen can already have moved the goods; then only the record follows.
    const balance = await tx.inventoryBalance.findFirst({ where: { lpn: { code: item.lpnCode }, skuId: item.skuId, status: { in: ["HOLD", "RTV"] } } });
    if (!balance || balance.quantity < item.quantity) fail("NOT_THERE", `${item.lpnCode} does not hold ${item.quantity}.`);
    if (balance.status === "HOLD") {
      await move(tx, ctx, {
        type: "STATUS_CHANGE", skuId: item.skuId, lotId: balance.lotId, quantity: item.quantity, fromId: balance.locationId, toId: cell.id,
        fromStatus: "HOLD", toStatus: "RTV", lpnId: balance.lpnId, toLpnId: balance.lpnId, refType: "RTV", refId: item.code, reason: item.reason, key: `rtv-${item.code}`,
      });
    }
    await tx.rtvItem.update({ where: { id: itemId }, data: { status: "IN_RTV", transferredAt: ctx.at } });
    if (item.holdId) {
      const hold = await tx.qualityHold.update({ where: { id: item.holdId }, data: { status: "RTV_PENDING", closedAt: ctx.at } });
      const { refreshReturn } = await import("./returns");
      await refreshReturn(tx, hold.returnLineId, ctx.at);
    }
    await tx.task.updateMany({ where: { referenceType: "RTV", referenceId: item.code }, data: { status: "DONE", completedAt: ctx.at, assigneeId: user.id } });
    await clearExceptions(tx, ctx.at, "QC_FAIL", item.lpnCode, "Transferred to the vendor-return area");
    await audit(tx, user, ctx.at, { action: "RTV_TRANSFER", entityType: "RTV", entityId: item.code, fromState: "Quarantine", toState: "RTV area", quantity: item.quantity });
  });
}

/** Puts every loose item of a supplier onto that supplier's open RTV pallet. */
export async function consolidate(ctx: Ctx, supplierId: number) {
  const user = await actor(ctx, "rtv.manage", "quarantine.decide");
  return inTx(ctx, async (tx) => {
    const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: supplierId } });
    const items = await tx.rtvItem.findMany({ where: { supplierId, status: "IN_RTV" } });
    if (!items.length) fail("NOTHING", `Nothing of ${supplier.code} is waiting to be consolidated.`);
    const open = await tx.rtvItem.findFirst({ where: { supplierId, status: "CONSOLIDATED", collectionId: null } });
    const prefix = `RTVP-${supplier.code}`;
    const palletCode = open?.lpnCode ?? code(prefix, (await tx.lpn.count({ where: { code: { startsWith: `${prefix}-` } } })) + 1, 3);
    const pallet = await tx.lpn.upsert({ where: { code: palletCode }, create: { code: palletCode, type: "PALLET", createdAt: ctx.at }, update: {} });
    const cell = await locationByCode(tx, "RTV-01");
    for (const item of items) {
      const balance = await tx.inventoryBalance.findFirst({ where: { lpn: { code: item.lpnCode }, skuId: item.skuId, lotId: item.lotId, status: "RTV" } });
      if (!balance) fail("NOT_THERE", `${item.lpnCode} is not in the RTV area.`);
      await move(tx, ctx, {
        type: "TRANSFER", skuId: item.skuId, lotId: item.lotId, quantity: item.quantity, fromId: balance.locationId, toId: cell.id,
        fromStatus: "RTV", toStatus: "RTV", lpnId: balance.lpnId, toLpnId: pallet.id, refType: "RTV", refId: item.code,
      });
      await tx.rtvItem.update({ where: { id: item.id }, data: { status: "CONSOLIDATED", lpnCode: palletCode } });
    }
    await audit(tx, user, ctx.at, { action: "RTV_CONSOLIDATE", entityType: "RTV", entityId: palletCode, quantity: items.length, detail: supplier.name });
    return { pallet: palletCode, items: items.length };
  });
}

/** Contents of the RTV cell by supplier. Areas are planning estimates, not measured slots. */
export async function rtvArea(db: Db, now: Date) {
  const [items, suppliers, skus, area, m2, collections, claims] = await Promise.all([
    db.rtvItem.findMany({ where: { status: { in: RTV_HERE } } }),
    db.supplier.findMany({ orderBy: { code: "asc" } }),
    db.sku.findMany(),
    parameter(db, "rtvAreaM2", RTV.areaM2),
    parameter(db, "rtvM2PerPallet", RTV.m2PerPallet),
    db.rtvCollection.findMany({ where: { status: { notIn: ["DISPATCHED", "CANCELLED"] } } }),
    db.supplierClaim.findMany({ where: { status: { notIn: ["CLOSED", "RESOLVED"] } } }),
  ]);
  const sku = new Map(skus.map((s) => [s.id, s]));
  const groups = suppliers.map((supplier) => {
    const own = items.filter((i) => i.supplierId === supplier.id);
    const equivalents = own.reduce((n, i) => n + i.quantity / sku.get(i.skuId)!.unitsPerPallet, 0);
    const oldest = own.map((i) => i.transferredAt!.getTime()).sort()[0];
    const collection = collections.find((c) => c.supplierId === supplier.id) ?? null;
    return {
      supplier, items: own, equivalents,
      fullPallets: Math.floor(equivalents), partialPct: (equivalents % 1) * 100,
      pallets: new Set(own.map((i) => i.lpnCode)).size,
      occupiedM2: equivalents * m2,
      valueVnd: own.reduce((n, i) => n + i.quantity * i.unitCostVnd, 0),
      oldestDays: oldest ? Math.floor((now.getTime() - oldest) / 86_400_000) : null,
      dueDate: oldest ? new Date(oldest + RTV.collectionDays * 86_400_000) : null,
      collection,
      pendingClaims: claims.filter((c) => c.supplierId === supplier.id).length,
      ready: own.length > 0 && own.every((i) => i.status === "CONSOLIDATED"),
    };
  });
  const used = groups.reduce((n, g) => n + g.occupiedM2, 0);
  return { areaM2: area, usedM2: used, freeM2: Math.max(0, area - used), utilisationPct: (used / area) * 100, warnPct: RTV.warnPct, plan: rtvCapacity(RTV_PLAN), groups };
}

/** Requests the collections that are due. There is never a second open request for one supplier. */
export async function requestCollections(ctx: Ctx, supervisorFor?: number) {
  const user = await actor(ctx, "rtv.manage", "quarantine.decide");
  return inTx(ctx, async (tx) => {
    const view = await rtvArea(tx, ctx.at);
    const made: string[] = [];
    for (const group of view.groups) {
      if (group.collection || !group.items.length) continue;
      const trigger =
        supervisorFor === group.supplier.id ? "SUPERVISOR"
        : (group.oldestDays ?? 0) >= RTV.collectionDays ? "DUE"
        : group.equivalents >= 1 ? "FULL_PALLET"
        : view.utilisationPct >= RTV.warnPct ? "CAPACITY"
        : null;
      if (!trigger) continue;
      const number = code("RTC", (await tx.rtvCollection.count()) + 1);
      // Outside the loading waves: today after 16:00, otherwise the next day after 16:00.
      const four = new Date(`${dateCode(ctx.at).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3")}T16:00:00+07:00`);
      const plannedAt = ctx.at < four ? four : new Date(four.getTime() + 86_400_000);
      const collection = await tx.rtvCollection.create({ data: { code: number, supplierId: group.supplier.id, trigger, plannedAt, createdAt: ctx.at } });
      await tx.rtvItem.updateMany({ where: { id: { in: group.items.map((i) => i.id) } }, data: { collectionId: collection.id } });
      await audit(tx, user, ctx.at, { action: "RTV_COLLECTION_REQUEST", entityType: "Collection", entityId: number, toState: "Requested", detail: `${group.supplier.name}: ${trigger}` });
      made.push(number);
    }
    return made;
  });
}

const collectionByCode = async (tx: Tx, number: string) =>
  (await tx.rtvCollection.findUnique({ where: { code: number } })) ?? fail("NOT_FOUND", `There is no collection ${number}.`);

/** The supplier confirms a date. Only goods on an approved claim leave with the truck. */
export async function confirmCollection(ctx: Ctx, number: string, plate: string) {
  const user = await actor(ctx, "rtv.manage");
  return inTx(ctx, async (tx) => {
    const c = await collectionByCode(tx, number);
    if (c.status !== "REQUESTED") fail("STATE", `${number} is not waiting for confirmation.`);
    if (!plate.trim()) fail("PLATE", "Enter the supplier's vehicle plate.");
    const items = await tx.rtvItem.findMany({ where: { collectionId: c.id } });
    const lines = await tx.supplierClaimLine.findMany({ where: { rtvItemId: { in: items.map((i) => i.id) } }, include: { claim: true } });
    const approved = new Set(lines.filter((l) => l.approvedQty > 0 && ["APPROVED", "PARTIALLY_APPROVED", "AWAITING_COLLECTION"].includes(l.claim.status)).map((l) => l.rtvItemId));
    if (!approved.size) fail("NO_APPROVAL", "No goods on this collection are on a claim the supplier has approved.");
    await tx.rtvItem.updateMany({ where: { collectionId: c.id, id: { notIn: [...approved] } }, data: { collectionId: null } });
    await tx.supplierClaim.updateMany({ where: { id: { in: lines.filter((l) => approved.has(l.rtvItemId)).map((l) => l.claimId) } }, data: { status: "AWAITING_COLLECTION" } });
    await tx.rtvCollection.update({ where: { id: c.id }, data: { status: "CONFIRMED", confirmedAt: ctx.at, vehiclePlate: plate.trim().toUpperCase() } });
    await audit(tx, user, ctx.at, { action: "RTV_COLLECTION_CONFIRM", entityType: "Collection", entityId: number, fromState: "Requested", toState: "Confirmed", detail: plate });
  });
}

/** Moves the supplier's pallets to outbound lane L1. Every pallet must be scanned. */
export async function stageCollection(ctx: Ctx, number: string, scan: string) {
  const user = await actor(ctx, "rtv.manage");
  return inTx(ctx, async (tx) => {
    const c = await collectionByCode(tx, number);
    if (c.status !== "CONFIRMED") fail("STATE", "The supplier has not confirmed this collection.");
    const items = await tx.rtvItem.findMany({ where: { collectionId: c.id } });
    if (items.some((i) => i.status !== "CONSOLIDATED")) fail("NOT_CONSOLIDATED", "Consolidate this supplier's goods first.");
    const pallets = [...new Set(items.map((i) => i.lpnCode))];
    const label = scan.trim().toUpperCase();
    if (!pallets.includes(label)) fail("WRONG_SCAN", `Scan one of: ${pallets.join(", ")}.`);
    if (await tx.shipment.findFirst({ where: { lane: RTV.lane, stage: { in: AT_WAREHOUSE } } })) {
      fail("LANE_BUSY", "Lane L1 holds an outbound vehicle's load. Stage the collection when it has left.");
    }
    const spots = await tx.location.findMany({ where: { type: "OUTBOUND_STAGING", code: { startsWith: `OUT-S${RTV.lane}-` }, balances: { none: {} } }, orderBy: { code: "asc" } });
    const spot = spots[0] ?? fail("STAGING_FULL", "Lane L1 has no free position.");
    const stock = await tx.inventoryBalance.findMany({ where: { lpn: { code: label }, status: "RTV" } });
    for (const b of stock) {
      await move(tx, ctx, {
        type: "TRANSFER", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: spot.id,
        fromStatus: "RTV", toStatus: "RTV", lpnId: b.lpnId, toLpnId: b.lpnId, refType: "COLLECTION", refId: number,
      });
    }
    await tx.rtvItem.updateMany({ where: { collectionId: c.id, lpnCode: label }, data: { status: "STAGED" } });
    const waiting = await tx.rtvItem.count({ where: { collectionId: c.id, status: "CONSOLIDATED" } });
    if (!waiting) await tx.rtvCollection.update({ where: { id: c.id }, data: { status: "STAGED", stagedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "RTV_STAGE", entityType: "Collection", entityId: number, detail: `${label} at ${spot.code}` });
    return waiting ? `${label} staged at ${spot.code}. More pallets to stage.` : `${label} staged at ${spot.code}.`;
  });
}

/** Loads at dock O1 with a counted quantity that must equal the record. */
export async function loadCollection(ctx: Ctx, number: string, counted: number, documentRef: string) {
  const user = await actor(ctx, "rtv.manage");
  return inTx(ctx, async (tx) => {
    const c = await collectionByCode(tx, number);
    if (c.status !== "STAGED") fail("STATE", "Stage every pallet first.");
    if (await tx.shipment.findFirst({ where: { dockCode: RTV.dock, stage: { in: AT_WAREHOUSE } } })) fail("DOCK_BUSY", "Dock O1 has an outbound vehicle.");
    const items = await tx.rtvItem.findMany({ where: { collectionId: c.id } });
    const expected = items.reduce((n, i) => n + i.quantity, 0);
    if (counted !== expected) fail("QUANTITY_MISMATCH", `The record says ${expected}; ${counted} were counted. Recount before loading.`);
    if (documentRef.trim().length < 3) fail("DOCUMENT", "Enter the collection note reference.");
    const dock = await locationByCode(tx, RTV.dock);
    for (const lpnCode of new Set(items.map((i) => i.lpnCode))) {
      for (const b of await tx.inventoryBalance.findMany({ where: { lpn: { code: lpnCode }, status: "RTV" } })) {
        await move(tx, ctx, {
          type: "TRANSFER", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: dock.id,
          fromStatus: "RTV", toStatus: "RTV", lpnId: b.lpnId, toLpnId: b.lpnId, refType: "COLLECTION", refId: number,
        });
      }
    }
    await tx.rtvItem.updateMany({ where: { collectionId: c.id }, data: { status: "LOADING" } });
    await tx.rtvCollection.update({ where: { id: c.id }, data: { status: "DOCUMENTED", loadedAt: ctx.at, documentRef: documentRef.trim() } });
    await audit(tx, user, ctx.at, { action: "RTV_LOAD", entityType: "Collection", entityId: number, quantity: counted, detail: documentRef });
  });
}

/** The only point where vendor-return stock leaves the books. */
export async function dispatchCollection(ctx: Ctx, number: string, sealNo: string) {
  const user = await actor(ctx, "inventory.return");
  if (sealNo.trim().length < 3) fail("SEAL", "Enter the seal or signature reference.");
  return inTx(ctx, async (tx) => {
    const c = await collectionByCode(tx, number);
    if (c.status === "DISPATCHED") fail("DUPLICATE_DISPATCH", `${number} has already left. No stock was removed again.`);
    if (c.status !== "DOCUMENTED") fail("STATE", "Load and document the collection first.");
    const items = await tx.rtvItem.findMany({ where: { collectionId: c.id } });
    const vendor = await locationByCode(tx, VIRTUAL.SUPPLIER);
    for (const item of items) {
      const b = await tx.inventoryBalance.findFirstOrThrow({ where: { lpn: { code: item.lpnCode }, skuId: item.skuId, lotId: item.lotId, status: "RTV" } });
      await move(tx, ctx, {
        type: "SUPPLIER_RETURN", skuId: item.skuId, lotId: item.lotId, quantity: item.quantity, fromId: b.locationId, toId: vendor.id,
        fromStatus: "RTV", toStatus: null, lpnId: b.lpnId, refType: "COLLECTION", refId: number, reason: item.reason, key: `vendor-${item.code}`,
      });
    }
    await tx.rtvItem.updateMany({ where: { collectionId: c.id }, data: { status: "SHIPPED", shippedAt: ctx.at } });
    await tx.supplierClaim.updateMany({ where: { id: { in: items.flatMap((i) => (i.claimId ? [i.claimId] : [])) } }, data: { status: "AWAITING_CREDIT", collectedAt: ctx.at } });
    await tx.rtvCollection.update({ where: { id: c.id }, data: { status: "DISPATCHED", dispatchedAt: ctx.at, sealNo: sealNo.trim() } });
    await audit(tx, user, ctx.at, { action: "RTV_DISPATCH", entityType: "Collection", entityId: number, quantity: items.reduce((n, i) => n + i.quantity, 0), detail: `Seal ${sealNo}` });
  });
}

export async function cancelCollection(ctx: Ctx, number: string, reason: string) {
  const user = await actor(ctx, "rtv.manage");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const c = await collectionByCode(tx, number);
    if (!["REQUESTED", "CONFIRMED"].includes(c.status)) fail("STATE", "Goods have already been moved for this collection.");
    await tx.rtvItem.updateMany({ where: { collectionId: c.id }, data: { collectionId: null } });
    await tx.rtvCollection.update({ where: { id: c.id }, data: { status: "CANCELLED" } });
    await audit(tx, user, ctx.at, { action: "RTV_COLLECTION_CANCEL", entityType: "Collection", entityId: number, fromState: c.status, toState: "Cancelled", reason });
  });
}
