/**
 * Vehicle trips, staging, loading, dispatch and delivery. Stock leaves the books exactly once,
 * when a verified, sealed and documented vehicle passes the gate. Delivery only records.
 */
import { RTV } from "../../domain/control";
import { CARTON, STAGING, VEHICLE } from "../../domain/outbound";
import { VIRTUAL } from "../../domain/movements";
import { actor, atHour, audit, dayKey, fail, inTx, locationByCode, move, raise, refreshOrder, settle, type Ctx, type Tx } from "./core";

export const LOAD_PALLET = { maxKg: 900, maxVolumeM3: CARTON.palletVolumeM3 + 0.1, planVolumeM3: 1.0 };
const AT_WAREHOUSE = ["SCHEDULED", "GATE_IN", "WAITING", "DOCK_ASSIGNED", "DOCKED", "LOADING", "VERIFIED", "SEALED", "DOCUMENTED"];
const AT_DOCK = ["DOCK_ASSIGNED", "DOCKED", "LOADING", "VERIFIED", "SEALED", "DOCUMENTED"];

interface SkuSize {
  unitsPerCarton: number;
  unitWeightKg: number;
  pickType: string;
}

/** Approximate space of goods on a pallet (assumption A-31: 0.06 m³ a carton, 0.02 m³ a coil or kit). */
export function volumeOf(kind: string, items: { quantity: number; sku: SkuSize }[]) {
  if (kind === "CARTON") return CARTON.volumeM3;
  if (kind === "COIL" || kind === "KIT") return items.reduce((n, i) => n + i.quantity * 0.02, 0);
  return items.reduce((n, i) => n + Math.ceil(i.quantity / i.sku.unitsPerCarton) * CARTON.volumeM3, 0);
}

function estimate(lines: { orderedQty: number; sku: SkuSize & { unitsPerPallet: number } }[]) {
  let pallets = 0;
  let looseKg = 0;
  let volume = 0;
  let weight = 0;
  for (const l of lines) {
    weight += l.orderedQty * l.sku.unitWeightKg;
    let rest = l.orderedQty;
    if (l.sku.pickType === "PALLET_FACE" || l.sku.pickType === "CARTON_FLOW") {
      pallets += Math.floor(rest / l.sku.unitsPerPallet);
      rest %= l.sku.unitsPerPallet;
    }
    if (l.sku.pickType === "WIRE_CAGE" || l.sku.pickType === "KIT") volume += rest * 0.02;
    else if (l.sku.pickType === "PALLET_FACE" && rest >= l.sku.unitsPerCarton) volume += Math.ceil(rest / l.sku.unitsPerCarton) * CARTON.volumeM3;
    else looseKg += rest * l.sku.unitWeightKg;
  }
  volume += Math.ceil(looseKg / (CARTON.maxKg * 0.8)) * CARTON.volumeM3;
  return { pallets, volume, weight };
}

export async function freeLane(tx: Tx) {
  const used = new Set((await tx.shipment.findMany({ where: { stage: { in: AT_WAREHOUSE }, lane: { not: null } }, select: { lane: true } })).map((s) => s.lane));
  // A vendor-return collection standing on L1 keeps outbound loads off that lane.
  if (await tx.rtvItem.count({ where: { status: "STAGED" } })) used.add(RTV.lane);
  return Array.from({ length: STAGING.lanes }, (_, i) => i + 1).find((n) => !used.has(n)) ?? null;
}

/** Builds vehicle trips for a wave: one route group per vehicle, within pallets, weight and volume. */
export async function planTrips(ctx: Ctx, waveCode: string) {
  const user = await actor(ctx, "outbound.supervise", "inventory.ship");
  return inTx(ctx, async (tx) => {
    const wave = (await tx.wave.findUnique({ where: { code: waveCode } })) ?? fail("NOT_FOUND", `There is no wave ${waveCode}.`);
    const orders = await tx.outboundOrder.findMany({
      where: { waveId: wave.id, releasedAt: { not: null }, shipmentId: null, dispatchedAt: null, stage: { not: "CANCELLED" } },
      include: { customer: true, lines: { include: { sku: true } } },
    });
    orders.sort((a, b) => (a.routeCode ?? "").localeCompare(b.routeCode ?? "") || (a.customer.dropSequence ?? 0) - (b.customer.dropSequence ?? 0) || a.orderNo.localeCompare(b.orderNo));
    const day = wave.day.replaceAll("-", "");
    let n = await tx.shipment.count({ where: { shipmentNo: { startsWith: `SHP-${day}` } } });
    let trip: { id: number; route: string | null; pallets: number; volume: number; weight: number } | null = null;
    let trips = 0;
    const carrier = await tx.carrier.upsert({ where: { code: "CAR-DEMO" }, update: {}, create: { code: "CAR-DEMO", name: "Demo Carrier (simulated)" } });
    const positions = (t: { pallets: number; volume: number }) => t.pallets + Math.ceil(t.volume / LOAD_PALLET.planVolumeM3);
    for (const order of orders) {
      const size = estimate(order.lines);
      if (positions(size) > VEHICLE.maxPallets || size.weight > VEHICLE.maxWeightKg) {
        await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "OVERSIZE_ORDER", entity: order.orderNo, href: `/orders/${order.orderNo}`, detail: "The order is larger than one vehicle. Split it before planning." });
        continue;
      }
      const fits: boolean =
        trip !== null && trip.route === order.routeCode &&
        positions({ pallets: trip.pallets + size.pallets, volume: trip.volume + size.volume }) <= VEHICLE.maxPallets &&
        trip.weight + size.weight <= VEHICLE.maxWeightKg;
      if (!fits) {
        n++;
        trips++;
        const created: { id: number } = await tx.shipment.create({
          data: {
            shipmentNo: `SHP-${day}-${String(n).padStart(2, "0")}`, carrierId: carrier.id, status: "DRAFT", stage: "SCHEDULED", waveCode,
            routeCode: order.routeCode, plateNo: `51C-SIM-${String(n).padStart(2, "0")}`, lane: await freeLane(tx),
            plannedDepartureAt: wave.departBy ?? atHour(dayKey(ctx.at), 16),
          },
        });
        trip = { id: created.id, route: order.routeCode, pallets: 0, volume: 0, weight: 0 };
      }
      trip!.pallets += size.pallets;
      trip!.volume += size.volume;
      trip!.weight += size.weight;
      await tx.outboundOrder.update({ where: { id: order.id }, data: { shipmentId: trip!.id } });
    }
    await audit(tx, user, ctx.at, { action: "TRIP_PLAN", entityType: "Wave", entityId: waveCode, detail: `${trips} trips for ${orders.length} orders` });
    return trips;
  });
}

async function shipmentByNo(tx: Tx, shipmentNo: string) {
  return (
    (await tx.shipment.findUnique({ where: { shipmentNo }, include: { orders: { include: { customer: true, lines: true } }, units: { include: { items: true, children: { include: { items: true } } } } } })) ??
    fail("NOT_FOUND", `There is no shipment ${shipmentNo}.`)
  );
}

/** Delivery order of a shipment: stop 1 is delivered first and therefore loaded last. */
export function stopsOf<T extends { customer: { code: string; dropSequence: number | null }; orderNo: string }>(orders: T[]) {
  return [...orders].sort((a, b) => (a.customer.dropSequence ?? 0) - (b.customer.dropSequence ?? 0) || a.customer.code.localeCompare(b.customer.code) || a.orderNo.localeCompare(b.orderNo));
}

async function unitStock(tx: Tx, code: string, statuses: ("PICKED" | "AWAITING_STAGING" | "STAGED" | "LOADED")[]) {
  const lpn = await tx.lpn.findUniqueOrThrow({ where: { code: code.split(".")[0] } });
  return { lpn, balances: await tx.inventoryBalance.findMany({ where: { lpnId: lpn.id, status: { in: statuses } }, include: { sku: true } }) };
}

async function weightAndVolume(tx: Tx, unit: { kind: string; tareKg: number; items: { skuId: number; quantity: number }[] }) {
  const skus = new Map((await tx.sku.findMany({ where: { id: { in: unit.items.map((i) => i.skuId) } } })).map((s) => [s.id, s]));
  const items = unit.items.map((i) => ({ quantity: i.quantity, sku: skus.get(i.skuId)! }));
  return { kg: unit.tareKg + items.reduce((n, i) => n + i.quantity * i.sku.unitWeightKg, 0), m3: volumeOf(unit.kind, items) };
}

// The tolerance keeps the suggestion and the scan check agreeing when a pallet is exactly full,
// because the two add the same cartons in a different order.
const fitsPallet = (kg: number, m3: number) => kg <= LOAD_PALLET.maxKg + 1e-9 && m3 <= LOAD_PALLET.maxVolumeM3 + 1e-9;

/** Where a checked unit should go: a position with room on the shipment's lane. */
export async function suggestPosition(tx: Tx | Ctx["db"], unitCode: string) {
  const unit = await tx.handlingUnit.findUnique({ where: { code: unitCode }, include: { items: true, order: { include: { shipment: true } } } });
  const shipment = unit?.order?.shipment;
  if (!unit || !shipment?.lane) return null;
  const size = await weightAndVolume(tx as Tx, unit);
  for (let p = 1; p <= STAGING.positionsPerLane; p++) {
    const code = `OUT-S${shipment.lane}-${p}`;
    const there = await tx.handlingUnit.findFirst({
      where: { positionCode: code, parentId: null, status: { in: ["STAGED", "LOADED"] } },
      include: { items: true, children: { include: { items: true } } },
    });
    if (!there) return code;
    if (unit.kind === "PALLET" || there.kind !== "LOAD" || there.shipmentId !== shipment.id || there.status !== "STAGED") continue;
    let kg = 0;
    let m3 = 0;
    for (const child of there.children) {
      const s = await weightAndVolume(tx as Tx, child);
      kg += s.kg;
      m3 += s.m3;
    }
    if (fitsPallet(kg + size.kg, m3 + size.m3)) return code;
  }
  return null;
}

export async function stageUnit(ctx: Ctx, unitCode: string, position: string) {
  const user = await actor(ctx, "inventory.stage");
  const code = position.trim().toUpperCase();
  const wrong = async (message: string): Promise<never> => {
    await raise(ctx, { kind: "WRONG_STAGING_SCAN", entity: unitCode, href: "/outbound/staging", detail: message });
    fail("WRONG_STAGING", message);
  };
  const unit = (await ctx.db.handlingUnit.findUnique({ where: { code: unitCode }, include: { order: { include: { shipment: true } } } })) ?? fail("NOT_FOUND", `There is no handling unit ${unitCode}.`);
  if (unit.status !== "CHECKED") fail("QC_REQUIRED", unit.status === "STAGED" ? `${unitCode} is already staged.` : `${unitCode} has not passed the final check.`);
  const shipment = unit.order?.shipment ?? fail("NO_TRIP", "Plan the vehicle trips of the wave first.");
  const spot = /^OUT-S(\d)-(\d)$/.exec(code) ?? (await wrong(`${code || "Nothing"} is not a staging position.`));
  if (shipment.lane === null) {
    const lane = (await inTx(ctx, freeLane)) ?? fail("STAGING_FULL", "All 8 staging lanes are taken. Dispatch a vehicle first.");
    await ctx.db.shipment.update({ where: { id: shipment.id }, data: { lane } });
    shipment.lane = lane;
  }
  if (Number(spot![1]) !== shipment.lane) await wrong(`${unitCode} belongs on lane L${shipment.lane} for ${shipment.shipmentNo}, not ${code}.`);
  const suggested = await inTx(ctx, async (tx) => {
    const there = await tx.handlingUnit.findFirst({ where: { positionCode: code, parentId: null, status: { in: ["STAGED", "LOADED"] } }, include: { children: { include: { items: true } } } });
    if (there && (unit.kind === "PALLET" || there.kind !== "LOAD" || there.shipmentId !== shipment.id)) return { error: `${code} is occupied.` };
    const items = await tx.handlingUnitItem.findMany({ where: { unitId: unit.id } });
    if (there) {
      const size = await weightAndVolume(tx, { ...unit, items });
      let kg = size.kg;
      let m3 = size.m3;
      for (const child of there.children) {
        const s = await weightAndVolume(tx, child);
        kg += s.kg;
        m3 += s.m3;
      }
      if (!fitsPallet(kg, m3)) return { error: `The pallet on ${code} is full. Use another position.` };
    }
    const target = await locationByCode(tx, code);
    const { lpn, balances } = await unitStock(tx, unit.code, ["PICKED", "AWAITING_STAGING"]);
    let parent: { id: number; code: string } | null = there;
    let holder = lpn;
    if (unit.kind !== "PALLET") {
      if (!parent) {
        const n = await tx.lpn.count({ where: { code: { startsWith: "PLT-" } } });
        const plt = `PLT-${String(n + 1).padStart(6, "0")}`;
        await tx.lpn.create({ data: { code: plt, type: "PALLET", createdAt: ctx.at } });
        parent = await tx.handlingUnit.create({
          data: { code: plt, kind: "LOAD", shipmentId: shipment.id, positionCode: code, status: "STAGED", tareKg: 25, createdAt: ctx.at, stagedAt: ctx.at },
        });
      }
      holder = await tx.lpn.findUniqueOrThrow({ where: { code: parent!.code } });
    }
    for (const b of balances) {
      await move(tx, ctx, {
        type: "STAGE", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: target.id,
        fromStatus: b.status, toStatus: "STAGED", lpnId: lpn.id, toLpnId: holder.id, refType: "SHIPMENT", refId: shipment.shipmentNo,
      });
    }
    await tx.handlingUnit.update({
      where: { id: unit.id },
      data: { status: "STAGED", stagedAt: ctx.at, shipmentId: shipment.id, parentId: unit.kind === "PALLET" ? null : parent!.id, positionCode: code },
    });
    await audit(tx, user, ctx.at, { action: "STAGE", entityType: "Carton", entityId: unit.code, toState: code, detail: shipment.shipmentNo });
    await refreshOrder(tx, unit.orderId!, ctx.at);
    return { error: null };
  });
  if (suggested.error) await wrong(suggested.error);
  await settle(ctx.db, ctx.at, "WRONG_STAGING_SCAN", unitCode, "Staged on the correct position");
}

// ───────────── Vehicle ─────────────

export async function gateIn(ctx: Ctx, shipmentNo: string, driverRef = "DRV-SIM") {
  const user = await actor(ctx, "yard.manage");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "SCHEDULED") fail("STATE", "The vehicle is already checked in.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "WAITING", status: "IN_PROGRESS", gateInAt: ctx.at, driverRef } });
    await audit(tx, user, ctx.at, { action: "GATE_IN", entityType: "Shipment", entityId: shipmentNo, detail: `${s.plateNo} at Gate 3` });
  });
}

export async function assignOutboundDock(ctx: Ctx, shipmentNo: string, dockCode: string) {
  const user = await actor(ctx, "yard.manage");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "WAITING") fail("STATE", "Check the vehicle in first.");
    if (!["O1", "O2", "O3"].includes(dockCode)) fail("DOCK", "Outbound vehicles use docks O1 to O3.");
    const taken = await tx.shipment.findFirst({ where: { dockCode, stage: { in: AT_DOCK }, id: { not: s.id } } });
    if (taken) fail("DOCK_BUSY", `Dock ${dockCode} has ${taken.shipmentNo}.`);
    if (`DOCK-${dockCode}` === RTV.dock && (await tx.rtvCollection.count({ where: { status: "DOCUMENTED" } }))) fail("DOCK_BUSY", "A vendor-return collection is being handled at O1.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "DOCK_ASSIGNED", dockCode } });
    await audit(tx, user, ctx.at, { action: "DOCK_ASSIGN", entityType: "Shipment", entityId: shipmentNo, toState: dockCode });
  });
}

export async function dockVehicle(ctx: Ctx, shipmentNo: string) {
  const user = await actor(ctx, "yard.manage", "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "DOCK_ASSIGNED") fail("STATE", "Assign a dock first.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "DOCKED", dockedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "DOCKED", entityType: "Shipment", entityId: shipmentNo });
  });
}

/** Stop numbers carried by each pallet of a shipment. */
export function palletStops(
  orders: { id: number; orderNo: string; customer: { code: string; dropSequence: number | null } }[],
  pallets: { id: number; orderId: number | null; children: { orderId: number | null }[] }[],
) {
  const stop = new Map(stopsOf(orders).map((o, i) => [o.id, i + 1]));
  return new Map(
    pallets.map((p) => {
      const numbers = [p.orderId, ...p.children.map((c) => c.orderId)].flatMap((id) => (id ? [stop.get(id) ?? 0] : []));
      return [p.id, { first: Math.min(...numbers), last: Math.max(...numbers), stops: [...new Set(numbers)].sort((a, b) => a - b) }];
    }),
  );
}

export async function loadPallet(ctx: Ctx, shipmentNo: string, unitCode: string, position: number, overrideReason?: string) {
  const user = await actor(ctx, "inventory.ship");
  const code = unitCode.trim().toUpperCase();
  const refuse = async (message: string): Promise<never> => {
    await raise(ctx, { kind: "INCORRECT_LOADING", severity: "high", entity: shipmentNo, href: `/outbound/loading?shipment=${shipmentNo}`, detail: message });
    fail("WRONG_LOAD", message);
  };
  const scanned = await ctx.db.handlingUnit.findUnique({ where: { code }, include: { shipment: true } });
  if (!scanned) await refuse(`${code || "Nothing"} is not a staged pallet.`);
  if (scanned!.shipment?.shipmentNo !== shipmentNo) await refuse(`${code} belongs to ${scanned!.shipment?.shipmentNo ?? "no vehicle"}, not ${shipmentNo}.`);
  if (scanned!.parentId) await refuse(`${code} is on a pallet. Scan the pallet label.`);
  await inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (!["DOCKED", "LOADING"].includes(s.stage)) fail("STATE", "The vehicle must be at the dock and not yet verified.");
    const unit = s.units.find((u) => u.code === code)!;
    if (unit.status !== "STAGED") fail("DUPLICATE", `${code} is already loaded.`);
    const top = s.units.filter((u) => !u.parentId && u.status !== "HELD");
    const loaded = top.filter((u) => u.status === "LOADED");
    if (!Number.isInteger(position) || position < 1 || position > s.maxPallets) fail("POSITION", `The vehicle has positions 1 to ${s.maxPallets}.`);
    if (loaded.some((u) => u.loadPosition === position)) fail("POSITION", `Position ${position} is taken.`);
    let kg = 0;
    for (const u of [...loaded, unit]) {
      kg += u.tareKg;
      for (const part of u.children.length ? u.children : [u]) kg += (await weightAndVolume(tx, part)).kg - (u.children.length ? 0 : u.tareKg);
    }
    if (kg > s.maxWeightKg) fail("PAYLOAD", `Loading ${code} would make ${Math.round(kg)} kg on a ${s.maxWeightKg} kg vehicle.`);
    const sequence = palletStops(s.orders, top);
    const later = top.filter((u) => u.status === "STAGED" && u.id !== unit.id && sequence.get(u.id)!.last > sequence.get(unit.id)!.last);
    if (later.length && (overrideReason?.trim().length ?? 0) < 5) {
      fail("SEQUENCE", `Load ${later[0].code} first (stop ${sequence.get(later[0].id)!.last}); ${code} is delivered earlier. Give a reason to override.`);
    }
    const dock = await locationByCode(tx, `DOCK-${s.dockCode}`);
    const { lpn, balances } = await unitStock(tx, code, ["STAGED"]);
    for (const b of balances) {
      await move(tx, ctx, {
        type: "LOAD", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: dock.id,
        fromStatus: "STAGED", toStatus: "LOADED", lpnId: lpn.id, toLpnId: lpn.id, refType: "SHIPMENT", refId: shipmentNo,
      });
    }
    await tx.handlingUnit.updateMany({ where: { OR: [{ id: unit.id }, { parentId: unit.id }] }, data: { status: "LOADED", loadedAt: ctx.at } });
    await tx.handlingUnit.update({ where: { id: unit.id }, data: { loadPosition: position } });
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "LOADING", loadStartedAt: s.loadStartedAt ?? ctx.at, loadWeightKg: kg } });
    for (const order of s.orders) await refreshOrder(tx, order.id, ctx.at);
    await audit(tx, user, ctx.at, { action: "LOAD", entityType: "Shipment", entityId: shipmentNo, detail: `${code} to position ${position}`, reason: later.length ? overrideReason : undefined });
  });
}

/** Planned against loaded. Anything missing needs a supervisor's reason. */
export async function verifyLoad(ctx: Ctx, shipmentNo: string, shortReason?: string) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "LOADING") fail("STATE", "Load the vehicle first.");
    const units = await tx.handlingUnit.findMany({ where: { orderId: { in: s.orders.map((o) => o.id) }, status: { not: "HELD" } } });
    const missing = units.filter((u) => u.status !== "LOADED");
    if (missing.length) fail("NOT_LOADED", `${missing.length} handling units of these orders are not on the vehicle, first ${missing[0].code}.`);
    const incomplete = s.orders.filter((o) => o.lines.some((l) => l.pickedQty < l.orderedQty));
    if (incomplete.length) {
      if ((shortReason?.trim().length ?? 0) < 5) fail("INCOMPLETE", `${incomplete.map((o) => o.orderNo).join(", ")} are not complete. A supervisor must give a reason to ship them short.`);
      await actor(ctx, "outbound.supervise");
    }
    if ((s.loadWeightKg ?? 0) > s.maxWeightKg) fail("PAYLOAD", "The load is heavier than the vehicle may carry.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "VERIFIED", verifiedAt: ctx.at, loadedAt: ctx.at } });
    await settle(tx, ctx.at, "INCORRECT_LOADING", shipmentNo, "Load verified");
    await audit(tx, user, ctx.at, { action: "LOAD_VERIFY", entityType: "Shipment", entityId: shipmentNo, reason: incomplete.length ? shortReason : undefined });
  });
}

export async function sealVehicle(ctx: Ctx, shipmentNo: string, sealNo: string) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "VERIFIED") fail("STATE", "Verify the load before sealing.");
    if (!sealNo.trim()) fail("SEAL", "Enter the seal number.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "SEALED", sealNo: sealNo.trim() } });
    await audit(tx, user, ctx.at, { action: "SEAL", entityType: "Shipment", entityId: shipmentNo, detail: sealNo.trim() });
  });
}

export async function documentShipment(ctx: Ctx, shipmentNo: string) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "SEALED") fail("STATE", "Seal the vehicle first.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "DOCUMENTED", documentedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "DOCUMENTS", entityType: "Shipment", entityId: shipmentNo });
  });
}

/** Gate 3 out. The only place where outbound stock leaves the books. */
export async function dispatchShipment(ctx: Ctx, shipmentNo: string) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.departedAt) fail("DUPLICATE_DISPATCH", `${shipmentNo} has already left. No stock was removed again.`);
    if (s.stage !== "DOCUMENTED") fail("STATE", "Verify, seal and document the load first.");
    const customer = await locationByCode(tx, VIRTUAL.CUSTOMER);
    for (const unit of s.units.filter((u) => !u.parentId && u.status === "LOADED")) {
      const { lpn, balances } = await unitStock(tx, unit.code, ["LOADED"]);
      for (const b of balances) {
        await move(tx, ctx, {
          type: "SHIP", skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromId: b.locationId, toId: customer.id,
          fromStatus: "LOADED", toStatus: null, lpnId: lpn.id, refType: "SHIPMENT", refId: shipmentNo,
          key: `ship-${shipmentNo}-${lpn.id}-${b.skuId}-${b.lotId}`,
        });
      }
    }
    await tx.handlingUnit.updateMany({ where: { shipmentId: s.id, status: "LOADED" }, data: { status: "SHIPPED" } });
    for (const order of s.orders) {
      for (const line of order.lines) await tx.outboundLine.update({ where: { id: line.id }, data: { shippedQty: line.pickedQty } });
      await tx.outboundOrder.update({ where: { id: order.id }, data: { dispatchedAt: ctx.at, status: "IN_PROGRESS" } });
      await refreshOrder(tx, order.id, ctx.at);
    }
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "IN_TRANSIT", departedAt: ctx.at, lane: s.lane } });
    await audit(tx, user, ctx.at, { action: "DISPATCH", entityType: "Shipment", entityId: shipmentNo, detail: `${s.orders.length} orders, seal ${s.sealNo}` });
  });
}

export async function arrive(ctx: Ctx, shipmentNo: string) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const s = await shipmentByNo(tx, shipmentNo);
    if (s.stage !== "IN_TRANSIT") fail("STATE", "The vehicle is not in transit.");
    await tx.shipment.update({ where: { id: s.id }, data: { stage: "ARRIVED", arrivedAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "ARRIVED", entityType: "Shipment", entityId: shipmentNo, detail: "Simulated position update" });
  });
}

export async function deliveryFailed(ctx: Ctx, orderNo: string, reason: string) {
  await actor(ctx, "inventory.ship");
  if (reason.trim().length < 5) fail("REASON_REQUIRED", "Say why the delivery failed.");
  await raise(ctx, { kind: "FAILED_DELIVERY", severity: "high", entity: orderNo, href: `/orders/${orderNo}`, detail: reason });
}

export async function confirmDelivery(
  ctx: Ctx,
  orderNo: string,
  input: { recipientRef: string; signature: string; remarks?: string; rejected?: { lineId: number; quantity: number }[] },
) {
  const user = await actor(ctx, "inventory.ship");
  return inTx(ctx, async (tx) => {
    const order = await tx.outboundOrder.findUnique({ where: { orderNo }, include: { lines: { include: { sku: true } }, shipment: true } });
    if (!order?.shipment || !order.dispatchedAt) fail("STATE", "The order has not been dispatched.");
    if (await tx.proofOfDelivery.findUnique({ where: { orderNo } })) fail("DUPLICATE_POD", "Delivery of this order is already confirmed.");
    if (!input.recipientRef.trim() || !input.signature.trim()) fail("POD", "Record who received the goods and their confirmation.");
    const rejected = new Map((input.rejected ?? []).filter((r) => r.quantity > 0).map((r) => [r.lineId, r.quantity]));
    let delivered = 0;
    let refused = 0;
    for (const line of order.lines) {
      const no = rejected.get(line.id) ?? 0;
      if (!Number.isInteger(no) || no < 0 || no > line.shippedQty) fail("QUANTITY", `${line.sku.code}: at most ${line.shippedQty} can be rejected.`);
      delivered += line.shippedQty;
      refused += no;
      await tx.outboundLine.update({ where: { id: line.id }, data: { deliveredQty: line.shippedQty - no, rejectedQty: no } });
    }
    await tx.proofOfDelivery.create({
      data: {
        orderNo, shipmentNo: order.shipment.shipmentNo, confirmedAt: ctx.at, deliveredQty: delivered, acceptedQty: delivered - refused, rejectedQty: refused,
        recipientRef: input.recipientRef.trim(), signature: input.signature.trim(), remarks: input.remarks || null, userId: user.id,
      },
    });
    const complete = refused === 0 && order.lines.every((l) => l.shippedQty >= l.orderedQty);
    await tx.outboundOrder.update({
      where: { id: order.id },
      data: { deliveredAt: ctx.at, closedAt: complete ? ctx.at : null, stage: complete ? "CLOSED" : refused === delivered ? "DELIVERED" : "PARTIALLY_DELIVERED", status: complete ? "COMPLETED" : "IN_PROGRESS" },
    });
    let rma: string | null = null;
    if (refused) {
      // A return is opened; stock comes back only when it is received (Phase 5).
      rma = `RMA-${String((await tx.returnOrder.count()) + 1).padStart(4, "0")}`;
      await tx.returnOrder.create({
        data: {
          rmaNo: rma, customerId: order.customerId, status: "EXPECTED", stage: "PENDING_APPROVAL", returnType: refused === delivered ? "REJECTION" : "PARTIAL_REJECTION",
          lines: { create: order.lines.flatMap((l) => (rejected.get(l.id) ? [{ orderLineId: l.id, skuId: l.skuId, rejected: true, requestedQty: rejected.get(l.id)! }] : [])) }, reason: input.remarks || "Rejected at delivery", createdAt: ctx.at, origin: ctx.origin,
          orderNo, shipmentNo: order.shipment.shipmentNo,
          detail: order.lines.flatMap((l) => (rejected.get(l.id) ? [`${l.sku.code} × ${rejected.get(l.id)}`] : [])).join(", "),
        },
      });
      await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "CUSTOMER_REJECTED", severity: "high", entity: orderNo, href: `/orders/${orderNo}`, detail: `${refused} units rejected at delivery. ${rma} is waiting to be received.` });
    }
    await settle(tx, ctx.at, "FAILED_DELIVERY", orderNo, "Delivered");
    const open = await tx.outboundOrder.count({ where: { shipmentId: order.shipment.id, deliveredAt: null, stage: { not: "CANCELLED" } } });
    if (!open) await tx.shipment.update({ where: { id: order.shipment.id }, data: { stage: "DELIVERED", status: "COMPLETED", deliveredAt: ctx.at } });
    await tx.handlingUnit.updateMany({ where: { orderId: order.id, status: "SHIPPED" }, data: { status: complete ? "DELIVERED" : "REJECTED" } });
    await audit(tx, user, ctx.at, { action: "POD", entityType: "Order", entityId: orderNo, quantity: delivered - refused, detail: rma ?? "Accepted in full" });
    return { rma };
  });
}
