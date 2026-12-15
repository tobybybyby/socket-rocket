/** Phase 4: allocation, waves, replenishment, picking, packing, kitting, staging, dispatch and delivery. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { forecast, labourHours, noLines, planningHours, weightCheck } from "../src/domain/outbound";
import { seedDemo } from "../src/server/demo-seed";
import { ensureInbound } from "../src/server/inbound/seed";
import type { Ctx } from "../src/server/inbound/core";
import { postMovement, verifyLedger } from "../src/server/ledger";
import * as demo from "../src/server/outbound/demo";
import * as dispatch from "../src/server/outbound/dispatch";
import * as kitting from "../src/server/outbound/kitting";
import * as orders from "../src/server/outbound/orders";
import * as packing from "../src/server/outbound/packing";
import * as picking from "../src/server/outbound/picking";
import * as replen from "../src/server/outbound/replenishment";
import { ensureOutbound } from "../src/server/outbound/seed";
import * as waves from "../src/server/outbound/waves";
import { createTempDb } from "./temp-db";

const DAY = "2026-12-14";
const START = new Date("2026-12-14T06:30:00+07:00");

let temp: ReturnType<typeof createTempDb>;
let manager: number, picker: number, packer: number, forklift: number, officer: number, gate: number;
let clock = START.getTime();

const ctx = (userId = manager): Ctx => ({ db: temp.db, userId, at: new Date((clock += 1000)), origin: "RECORDED" });
const sku = (code: string) => temp.db.sku.findUniqueOrThrow({ where: { code } });
const customer = (code: string) => temp.db.customer.findUniqueOrThrow({ where: { code } });
const physical = async (skuId: number) => (await temp.db.inventoryBalance.aggregate({ where: { skuId }, _sum: { quantity: true } }))._sum.quantity ?? 0;
const reserved = async (skuId: number) => (await temp.db.allocation.aggregate({ where: { skuId, status: "OPEN" }, _sum: { quantity: true } }))._sum.quantity ?? 0;

async function makeOrder(lines: [string, number][], code = "ST-001") {
  const order = await orders.createOrder(
    ctx(),
    { customerId: (await customer(code)).id, day: DAY, lines: await Promise.all(lines.map(async ([c, quantity]) => ({ skuId: (await sku(c)).id, quantity }))) },
    { confirm: true },
  );
  return order.orderNo;
}
const get = (orderNo: string) => temp.db.outboundOrder.findUniqueOrThrow({ where: { orderNo }, include: { lines: { include: { sku: true, allocations: { include: { location: true, lpn: true } } } }, units: { include: { items: true } }, shipment: true } });

async function release(orderNos: string[]) {
  await waves.planWaves(ctx(), DAY).catch(() => 0);
  const wave = await temp.db.wave.findFirstOrThrow({ where: { day: DAY, seq: 2 } });
  for (const orderNo of orderNos) await waves.moveOrderToWave(ctx(), orderNo, wave.code);
  await waves.releaseWave(ctx(), wave.code, { allowShort: false });
  return wave.code;
}

beforeAll(async () => {
  temp = createTempDb();
  await seedDemo(temp.db, START);
  await ensureInbound(temp.db, START);
  await ensureOutbound(temp.db);
  const user = async (role: string) => (await temp.db.user.findFirstOrThrow({ where: { role: role as never }, orderBy: { code: "asc" } })).id;
  [manager, picker, packer, forklift, officer, gate] = await Promise.all(
    ["WAREHOUSE_MANAGER", "PICKER", "PACKING_VAS_OPERATOR", "FORKLIFT_OPERATOR", "DISPATCH_OFFICER", "GATE_OFFICER"].map(user),
  );
});
afterAll(() => temp.dispose());

describe("planning calculations", () => {
  it("derives picking labour from lines", () => {
    expect(planningHours(4000)).toBeCloseTo(600 / 60 + 2400 / 99 + 1000 / 65, 5);
    expect(planningHours(4000)).toBeCloseTo(49.6, 1);
    expect(labourHours({ ...noLines(), CARTON: 60 })).toBe(1);
    expect(forecast({ remainingHours: 10, workers: 5, now: 0, earliestStart: 0, deadline: 3_600_000 }).lateMinutes).toBe(60);
    expect(forecast({ remainingHours: 1, workers: 0, now: 0, earliestStart: 0, deadline: 1 }).lateMinutes).toBe(Infinity);
  });
  it("checks carton weight and never passes a missing weight", () => {
    const items = [{ quantity: 10, unitWeightKg: 0.5 }];
    expect(weightCheck(items, 0.4, 5.45).result).toBe("PASS");
    expect(weightCheck(items, 0.4, 4.9).result).toBe("FAIL");
    expect(weightCheck([{ quantity: 1, unitWeightKg: 0 }], 0.4, 0.4).result).toBe("MANUAL");
  });
});

describe("allocation", () => {
  it("reserves without moving stock and releases on cancellation", async () => {
    const mcb = await sku("CB-MCB-1P06");
    const before = await physical(mcb.id);
    const orderNo = await makeOrder([["CB-MCB-1P06", 5]]);
    await orders.allocate(ctx(), [orderNo]);
    expect((await get(orderNo)).stage).toBe("ALLOCATED");
    expect(await reserved(mcb.id)).toBe(5);
    expect(await physical(mcb.id)).toBe(before);
    await orders.cancelOrder(ctx(), orderNo, "Customer cancelled");
    expect(await reserved(mcb.id)).toBe(0);
    expect((await get(orderNo)).stage).toBe("CANCELLED");
  });

  it("splits a demand into full pallet, full cartons and loose units", async () => {
    const sw = await sku("WD-SW1-WH");
    const orderNo = await makeOrder([["WD-SW1-WH", sw.unitsPerPallet + sw.unitsPerCarton + 3]]);
    await orders.allocate(ctx(), [orderNo]);
    const byMethod = (await get(orderNo)).lines[0].allocations.reduce<Record<string, number>>((m, a) => ({ ...m, [a.method]: (m[a.method] ?? 0) + a.quantity }), {});
    expect(byMethod).toEqual({ PALLET: sw.unitsPerPallet, CARTON: sw.unitsPerCarton, UNIT: 3 });
    await orders.deallocate(ctx(), orderNo);
    await orders.cancelOrder(ctx(), orderNo, "Test finished");
  });

  it("allocates partially and names the reason", async () => {
    const coil = await sku("WR-CV15-GY");
    const stock = await physical(coil.id);
    const orderNo = await makeOrder([["WR-CV15-GY", stock + 50]]);
    await orders.allocate(ctx(), [orderNo]);
    const line = (await get(orderNo)).lines[0];
    expect(line.allocatedQty).toBeLessThanOrEqual(stock);
    expect(line.shortQty).toBe(stock + 50 - line.allocatedQty);
    expect((await get(orderNo)).stage).toBe(line.allocatedQty ? "PARTIALLY_ALLOCATED" : "PENDING_ALLOCATION");
    await orders.cancelOrder(ctx(), orderNo, "Test finished");
  });

  it("never reserves the same stock twice, even when asked at the same time", async () => {
    const coil = await sku("WR-CV15-BU");
    const stock = await physical(coil.id);
    const each = Math.ceil(stock * 0.7);
    const [a, b] = [await makeOrder([["WR-CV15-BU", each]]), await makeOrder([["WR-CV15-BU", each]], "ST-002")];
    await Promise.all([orders.allocate(ctx(), [a]), orders.allocate(ctx(), [b])]);
    expect(await reserved(coil.id)).toBeLessThanOrEqual(stock);
    await orders.cancelOrder(ctx(), a, "Test finished");
    await orders.cancelOrder(ctx(), b, "Test finished");
  });

  it("keeps reserved stock from being moved away by hand", async () => {
    const orderNo = await makeOrder([["WR-CV25-RD", 3]]);
    await orders.allocate(ctx(), [orderNo]);
    const a = (await get(orderNo)).lines[0].allocations[0];
    const balance = await temp.db.inventoryBalance.findFirstOrThrow({ where: { locationId: a.locationId, lpnId: a.lpnId, skuId: a.skuId, status: "AVAILABLE" } });
    const wing = await temp.db.location.findUniqueOrThrow({ where: { code: "WING-RESERVE" } });
    await expect(
      postMovement(temp.db, {
        type: "TRANSFER", operatorId: manager, skuId: a.skuId, lotId: a.lotId, quantity: balance.quantity, fromLocationId: a.locationId,
        toLocationId: wing.id, fromStatus: "AVAILABLE", toStatus: "AVAILABLE", lpnId: a.lpnId, toLpnId: a.lpnId, origin: "RECORDED",
      }),
    ).rejects.toThrow(/reserved/);
    await orders.cancelOrder(ctx(), orderNo, "Test finished");
  });

  it("refuses order entry to a role without the permission and bad CSV rows", async () => {
    await expect(makeOrder([["WR-CV25-RD", 1]]).then((n) => orders.allocate(ctx(picker), [n]))).rejects.toThrow(/may not/);
    await expect(orders.importOrders(ctx(), `${orders.CSV_HEADER}\nA,ST-001,CB-MCB-1P06,2,${DAY},3\nB,ST-999,NOPE,0,${DAY},3`)).rejects.toThrow(/Nothing was imported/);
    const created = await orders.importOrders(ctx(), `${orders.CSV_HEADER}\nC,ST-003,CB-MCB-1P06,2,${DAY},3\nC,ST-003,WR-CV25-RD,1,${DAY},3`);
    expect(created).toHaveLength(1);
    await orders.cancelOrder(ctx(), created[0], "Test finished");
  });
});

describe("mixed order from release to proof of delivery", () => {
  let orderNo: string;
  let waveCode: string;
  let shipmentNo: string;
  let before: Record<string, number>;
  const codes = ["WD-SW1-WH", "CB-MCB-1P16", "WR-CV25-RD"];

  it("releases, raises refills and keeps reservations through them", async () => {
    const sw = await sku("WD-SW1-WH");
    before = Object.fromEntries(await Promise.all(codes.map(async (c) => [c, await physical((await sku(c)).id)])));
    // More loose breakers than the lanes hold, so that a refill is needed.
    const mcb = await sku("CB-MCB-1P16");
    const lanes = (await temp.db.inventoryBalance.aggregate({ where: { skuId: mcb.id, location: { type: "CARTON_LANE" } }, _sum: { quantity: true } }))._sum.quantity ?? 0;
    orderNo = await makeOrder([["WD-SW1-WH", sw.unitsPerCarton], ["CB-MCB-1P16", lanes + 20], ["WR-CV25-RD", 4], ["KIT-BSS", 2]], "ST-010");
    await orders.allocate(ctx(), [orderNo]);
    waveCode = await release([orderNo]);
    const wo = await temp.db.kitWorkOrder.findFirstOrThrow({ where: { orderNo } });
    expect(wo.quantity).toBe(2);
    const tasks = await temp.db.task.findMany({ where: { type: "REPLENISHMENT", skuCode: "CB-MCB-1P16" } });
    expect(tasks).toHaveLength(1);
    expect(await replen.evaluate(ctx(), { skuIds: [mcb.id] })).toBe(0); // no duplicate request
  });

  it("refuses the wrong location, wrong product, too many and a second confirmation", async () => {
    const line = (await get(orderNo)).lines.find((l) => l.sku.code === "WR-CV25-RD")!;
    const a = line.allocations[0];
    const good = { scanLocation: a.location.code, scanSku: "WR-CV25-RD", quantity: a.quantity };
    await expect(picking.confirmPick(ctx(picker), a.id, { ...good, scanLocation: "PF-01" })).rejects.toThrow(/Go to/);
    await expect(picking.confirmPick(ctx(picker), a.id, { ...good, scanSku: "WD-SW1-WH" })).rejects.toThrow(/Wrong product/);
    await expect(picking.confirmPick(ctx(picker), a.id, { ...good, quantity: a.quantity + 1 })).rejects.toThrow(/too many/);
    await expect(picking.confirmPick(ctx(officer), a.id, good)).rejects.toThrow(/may not/);
    await picking.confirmPick(ctx(picker), a.id, good);
    await expect(picking.confirmPick(ctx(picker), a.id, good)).rejects.toThrow(/already confirmed/);
  });

  it("assembles the kit once, consuming its components", async () => {
    const plate = await sku("WD-PL1-WH");
    const kit = await sku("KIT-BSS");
    const beforePlates = await physical(plate.id);
    const wo = await temp.db.kitWorkOrder.findFirstOrThrow({ where: { orderNo } });
    await kitting.releaseWorkOrder(ctx(packer), wo.code);
    await kitting.pickComponents(ctx(packer), wo.code);
    await expect(kitting.scanComponent(ctx(packer), wo.code, "CB-MCB-1P06")).rejects.toThrow(/not a component/);
    await expect(kitting.assemble(ctx(packer), wo.code, 1)).rejects.toThrow(/Scan every component/);
    for (const part of await kitting.bom(temp.db, wo.kitSkuId)) await kitting.scanComponent(ctx(packer), wo.code, part.component.code);
    expect((await kitting.assemble(ctx(packer), wo.code, 0.01)).ok).toBe(false);
    const spec = await temp.db.kitSpec.findUniqueOrThrow({ where: { skuId: kit.id } });
    expect((await kitting.assemble(ctx(packer), wo.code, spec.expectedWeightKg * 2)).ok).toBe(true);
    await expect(kitting.assemble(ctx(packer), wo.code, spec.expectedWeightKg * 2)).rejects.toThrow(/already assembled/);
    expect(await physical(plate.id)).toBe(beforePlates - 16);
    expect(await physical(kit.id)).toBe(2);
    expect(await reserved(kit.id)).toBe(2);
  });

  it("refills from reserve, returns the rest of the pallet and picks everything", async () => {
    const mcb = await sku("CB-MCB-1P16");
    const stock = await physical(mcb.id);
    const task = await temp.db.task.findFirstOrThrow({ where: { type: "REPLENISHMENT", skuCode: "CB-MCB-1P16" } });
    await replen.advanceReplenishment(ctx(forklift), task.id);
    await expect(replen.advanceReplenishment(ctx(forklift), task.id, { scan: "LPN-999999" })).rejects.toThrow(/Scan pallet/);
    await replen.advanceReplenishment(ctx(forklift), task.id, { scan: task.lpnCode! });
    expect(await physical(mcb.id)).toBe(stock); // moving does not create or destroy
    await demo.pickAndRefill(ctx(), [orderNo]);
    const order = await get(orderNo);
    expect(order.lines.every((l) => l.pickedQty === l.orderedQty)).toBe(true);
    const lanes = await temp.db.inventoryBalance.findMany({ where: { skuId: mcb.id, location: { type: "CARTON_LANE" } }, include: { location: true } });
    for (const code of new Set(lanes.map((l) => l.location.code))) {
      const held = lanes.filter((l) => l.location.code === code).reduce((n, l) => n + l.quantity, 0);
      expect(held).toBeLessThanOrEqual(3 * mcb.unitsPerCarton);
    }
    expect((await verifyLedger(temp.db)).mismatches).toHaveLength(0);
  });

  it("stops a carton with a missing item until it is corrected", async () => {
    const unit = (await get(orderNo)).units.find((u) => u.kind === "CARTON" && u.status === "PICKED")!;
    const item = unit.items[0];
    const full = await demo.expectedKg(ctx(), unit.id);
    const one = (await temp.db.sku.findUniqueOrThrow({ where: { id: item.skuId } })).unitWeightKg;
    await packing.setItemCount(ctx(packer), unit.code, item.id, item.quantity - 1);
    expect((await packing.weigh(ctx(packer), unit.code, { measuredKg: full - one * Math.max(1, item.quantity / 2) })).result).toBe("FAIL");
    await expect(packing.completePacking(ctx(packer), unit.code, { sealNo: "S1" })).rejects.toThrow(/outside tolerance/);
    await packing.setItemCount(ctx(packer), unit.code, item.id, item.quantity);
    expect((await packing.weigh(ctx(packer), unit.code, { measuredKg: full })).result).toBe("PASS");
    await packing.completePacking(ctx(packer), unit.code, { sealNo: "S1" });
    expect((await temp.db.handlingUnit.findUniqueOrThrow({ where: { id: unit.id } })).firstPass).toBe(false);
  });

  it("replaces a carton that fails the final check as damaged", async () => {
    await demo.runPacking(ctx(), { orderNos: [orderNo], qcLimit: 0 });
    const coilUnit = (await get(orderNo)).units.find((u) => u.kind === "COIL")!;
    await packing.finalQc(ctx(), coilUnit.code, "DAMAGED", { note: "Coil jacket cut", origin: "Picking" });
    const line = (await get(orderNo)).lines.find((l) => l.sku.code === "WR-CV25-RD")!;
    expect(line.pickedQty).toBe(0);
    expect(line.allocatedQty).toBe(4);
    expect(await temp.db.qualityHold.count({ where: { defectCategory: "Picking", closedAt: null } })).toBeGreaterThan(0);
    await demo.pickAndRefill(ctx(), [orderNo]);
    await demo.runPacking(ctx(), { orderNos: [orderNo] });
    expect((await get(orderNo)).stage).toBe("READY_FOR_STAGING");
  });

  it("stages on the assigned lane only", async () => {
    await dispatch.planTrips(ctx(), waveCode);
    const order = await get(orderNo);
    shipmentNo = order.shipment!.shipmentNo;
    const unit = order.units.find((u) => u.status === "CHECKED")!;
    const wrongLane = order.shipment!.lane === 8 ? 7 : 8;
    await expect(dispatch.stageUnit(ctx(officer), unit.code, `OUT-S${wrongLane}-1`)).rejects.toThrow(/belongs on lane/);
    expect(await temp.db.opsException.count({ where: { kind: "WRONG_STAGING_SCAN", resolvedAt: null } })).toBe(1);
    await demo.runStaging(ctx(), shipmentNo);
    expect((await get(orderNo)).stage).toBe("STAGED");
  });

  it("refuses a wrong pallet and an overload, then dispatches exactly once", async () => {
    await dispatch.gateIn(ctx(gate), shipmentNo);
    await dispatch.assignOutboundDock(ctx(officer), shipmentNo, "O1");
    await dispatch.dockVehicle(ctx(officer), shipmentNo);
    const top = await temp.db.handlingUnit.findMany({ where: { shipment: { shipmentNo }, parentId: null, status: "STAGED" } });
    await expect(dispatch.loadPallet(ctx(officer), shipmentNo, "LPN-000001", 1)).rejects.toThrow();
    await temp.db.shipment.update({ where: { shipmentNo }, data: { maxWeightKg: 1 } });
    await expect(dispatch.loadPallet(ctx(officer), shipmentNo, top[0].code, 1)).rejects.toThrow(/kg/);
    await temp.db.shipment.update({ where: { shipmentNo }, data: { maxWeightKg: 2500 } });
    await expect(dispatch.dispatchShipment(ctx(officer), shipmentNo)).rejects.toThrow(/document/);
    const loaded = await temp.db.shipment.findUniqueOrThrow({ where: { shipmentNo }, include: { orders: { include: { customer: true } }, units: { include: { children: true } } } });
    const stops = dispatch.palletStops(loaded.orders, loaded.units.filter((u) => !u.parentId));
    let slot = 0;
    for (const unit of [...top].sort((a, b) => stops.get(b.id)!.last - stops.get(a.id)!.last)) await dispatch.loadPallet(ctx(officer), shipmentNo, unit.code, ++slot);
    await dispatch.verifyLoad(ctx(officer), shipmentNo);
    await dispatch.sealVehicle(ctx(officer), shipmentNo, "SEAL-1");
    await dispatch.documentShipment(ctx(officer), shipmentNo);
    await dispatch.dispatchShipment(ctx(officer), shipmentNo);
    await expect(dispatch.dispatchShipment(ctx(officer), shipmentNo)).rejects.toThrow(/already left/);
    for (const code of codes) expect(await physical((await sku(code)).id)).toBeLessThan(before[code]);
    expect((await verifyLedger(temp.db)).mismatches).toHaveLength(0);
  });

  it("records delivery and a rejection without deducting stock again", async () => {
    const shipped = await temp.db.inventoryTransaction.count({ where: { type: "SHIP" } });
    const coil = await sku("WR-CV25-RD");
    const stock = await physical(coil.id);
    await dispatch.arrive(ctx(officer), shipmentNo);
    const line = (await get(orderNo)).lines.find((l) => l.sku.code === "WR-CV25-RD")!;
    const result = await dispatch.confirmDelivery(ctx(officer), orderNo, { recipientRef: "Store keeper", signature: "Demo", rejected: [{ lineId: line.id, quantity: 1 }], remarks: "One coil refused" });
    expect(result.rma).toMatch(/^RMA-/);
    await expect(dispatch.confirmDelivery(ctx(officer), orderNo, { recipientRef: "x", signature: "y" })).rejects.toThrow(/already confirmed/);
    expect(await temp.db.inventoryTransaction.count({ where: { type: "SHIP" } })).toBe(shipped);
    expect(await physical(coil.id)).toBe(stock);
    expect((await get(orderNo)).stage).toBe("PARTIALLY_DELIVERED");
    const trail = await temp.db.inventoryTransaction.findMany({ where: { OR: [{ referenceId: orderNo }, { referenceId: shipmentNo }] }, select: { type: true } });
    expect(new Set(trail.map((t) => t.type))).toEqual(new Set(["PICK", "PACK", "STATUS_CHANGE", "STAGE", "LOAD", "SHIP"]));
  });

  it("disassembles a finished kit and records what was lost", async () => {
    const id = await kitting.createWorkOrder(ctx(), { kitSkuId: (await sku("KIT-BSS")).id, quantity: 1 });
    await demo.runKitting(ctx());
    const plate = await sku("WD-PL1-WH");
    const stock = await physical(plate.id);
    await kitting.disassemble(ctx(), id, { quantity: 1, lost: [{ skuId: plate.id, quantity: 2 }], reason: "Order withdrawn" });
    expect(await physical(plate.id)).toBe(stock + 6);
    expect((await verifyLedger(temp.db)).mismatches).toHaveLength(0);
  });
});

describe("a generated wave", () => {
  it("runs a day of orders through picking to delivery and stays reconciled", async () => {
    const day = "2026-12-15";
    await demo.generateOrders(ctx(), { day, orders: 8, lines: 8, seed: 7 });
    const list = (await temp.db.outboundOrder.findMany({ where: { orderNo: { startsWith: "SO-20261215" } } })).map((o) => o.orderNo);
    await orders.allocate(ctx(), list);
    expect(await waves.planWaves(ctx(), day)).toBe(8);
    const first = await temp.db.wave.findFirstOrThrow({ where: { day, seq: 2 } });
    const result = await waves.releaseWave(ctx(), first.code, { allowShort: true });
    expect(result.released).toBeGreaterThan(0);
    const inWave = (await temp.db.outboundOrder.findMany({ where: { waveId: first.id, releasedAt: { not: null } } })).map((o) => o.orderNo);
    await demo.runKitting(ctx());
    await demo.pickAndRefill(ctx(), inWave);
    await demo.runPacking(ctx(), { orderNos: inWave });
    await dispatch.planTrips(ctx(), first.code);
    await demo.runStaging(ctx());
    const trip = await temp.db.shipment.findFirstOrThrow({ where: { waveCode: first.code, stage: "SCHEDULED", units: { some: {} } } });
    await demo.runLoading(ctx(), trip.shipmentNo, "O2", "DELIVERED");
    expect((await temp.db.shipment.findUniqueOrThrow({ where: { id: trip.id } })).stage).toBe("DELIVERED");
    expect((await verifyLedger(temp.db)).mismatches).toHaveLength(0);
  });
});
