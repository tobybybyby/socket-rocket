/** Phase 5: returns, quarantine, vendor returns, counting, adjustments, exceptions and equipment. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rtvCapacity, RTV_PLAN, variance } from "../src/domain/control";
import * as adjustments from "../src/server/control/adjustments";
import { addDispatchPhoto, cageNeeds, confirmCageTask, createCageTask, substitute, substitutable } from "../src/server/control/carryover";
import * as claims from "../src/server/control/claims";
import * as counting from "../src/server/control/counting";
import * as equipment from "../src/server/control/equipment";
import * as centre from "../src/server/control/exception-centre";
import * as quarantine from "../src/server/control/quarantine";
import * as returns from "../src/server/control/returns";
import * as rtv from "../src/server/control/rtv";
import { ensureControl } from "../src/server/control/setup";
import { CONTROL_SCENARIOS, CONTROL_SCENARIO_KEYS, prepareControlSim, runControlStep } from "../src/server/control/simulation";
import { seedDemo } from "../src/server/demo-seed";
import type { Ctx } from "../src/server/inbound/core";
import * as putaway from "../src/server/inbound/putaway";
import { ensureInbound } from "../src/server/inbound/seed";
import { openExceptions } from "../src/server/exceptions";
import { verifyLedger } from "../src/server/ledger";
import * as dispatch from "../src/server/outbound/dispatch";
import * as flows from "../src/server/outbound/scenarios";
import { ensureOutbound } from "../src/server/outbound/seed";
import { createTempDb } from "./temp-db";

const DAY = "2026-12-14";
const START = new Date("2026-12-13T07:00:00+07:00");
const CHECKS = ["product", "quantity", "identification", "packaging", "damage", "components", "condition", "assessment", "evidence"];
const SKU = "WD-SK3-WH";

type Temp = ReturnType<typeof createTempDb>;
type Who = "manager" | "supervisor" | "controller" | "quality" | "receiving" | "forklift" | "forklift2" | "picker" | "picker2" | "packer" | "gate" | "technician" | "analyst";

let base: Temp;
let temp: Temp;
const copies: Temp[] = [];
const id = {} as Record<Who, number>;
let clock = new Date("2026-12-14T09:00:00+07:00").getTime();

const ctx = (who: Who = "manager", seconds = 30): Ctx => ({ db: temp.db, userId: id[who], at: new Date((clock += seconds * 1000)), origin: "RECORDED" });
const sku = (code: string) => temp.db.sku.findUniqueOrThrow({ where: { code } });
const sum = async (where: object) => (await temp.db.inventoryBalance.aggregate({ where: { location: { type: { not: "VIRTUAL" } }, ...where }, _sum: { quantity: true } }))._sum.quantity ?? 0;
const physical = async (code: string) => sum({ skuId: (await sku(code)).id });
const available = async (code: string) => sum({ skuId: (await sku(code)).id, status: "AVAILABLE" });
const transactions = () => temp.db.inventoryTransaction.count();

async function putAway(lpnCode: string) {
  const task = await temp.db.task.findFirstOrThrow({ where: { type: "PUTAWAY", lpnCode, status: { notIn: ["DONE", "CANCELLED"] } } });
  const operator = await temp.db.user.findUniqueOrThrow({ where: { id: id.forklift } });
  await putaway.assignTask(ctx("supervisor"), task.id, { assigneeCode: operator.code });
  await putaway.acceptTask(ctx("forklift"), task.id);
  await putaway.scanSource(ctx("forklift"), task.id, lpnCode);
  await putaway.pickUp(ctx("forklift", 90), task.id, task.fromCode!);
  await putaway.scanDestination(ctx("forklift", 120), task.id, task.toCode!);
  await putaway.confirmPlacement(ctx("forklift"), task.id);
}

/** A store order taken through the normal flow to the dispatched state. */
async function shipped(code: string, quantity: number, customer: string) {
  const s = { day: DAY, orderNos: [] as string[], shipmentNos: [] as string[] } as unknown as Parameters<typeof flows.makeOrder>[1];
  const c = ctx("supervisor");
  await flows.makeOrder(c, s, customer, [[code, quantity]]);
  await flows.reserve(c, s);
  await flows.release(c, s);
  await flows.refill(c);
  await flows.pick(["UNIT", "CARTON"], "units")(c, s);
  await flows.pack(c, s);
  await flows.check(c, s);
  await flows.trips(c, s);
  await flows.load(c, s);
  await flows.close(c, s);
  for (const n of s.shipmentNos) await dispatch.arrive(ctx("supervisor", 600), n);
  clock = Math.max(clock, c.at.getTime() + 3 * 3_600_000);
  return temp.db.outboundOrder.findUniqueOrThrow({ where: { orderNo: s.orderNos[0] }, include: { lines: true } });
}

const pod = (orderNo: string, rejected?: { lineId: number; quantity: number }[]) =>
  dispatch.confirmDelivery(ctx("supervisor"), orderNo, { recipientRef: "Store desk", signature: "Signed", rejected });

async function copy() {
  const t = createTempDb(base.url);
  copies.push(t);
  return t;
}

beforeAll(async () => {
  base = createTempDb();
  await seedDemo(base.db, START);
  await ensureInbound(base.db, START);
  await ensureOutbound(base.db);
  await ensureControl(base.db);
  await base.db.$disconnect();
  temp = await copy();
  const users = await temp.db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const of = (role: string, n = 0) => { const u = users.filter((x) => x.role === role)[n]; if (!u) throw new Error(`no user ${role} #${n} in ${users.map((x) => x.role).join()}`); return u.id; };
  Object.assign(id, {
    manager: of("WAREHOUSE_MANAGER"), supervisor: of("SHIFT_SUPERVISOR"), controller: of("INVENTORY_CONTROLLER"), quality: of("QC_INSPECTOR"), receiving: of("RECEIVING_OPERATOR"),
    forklift: of("FORKLIFT_OPERATOR"), forklift2: of("FORKLIFT_OPERATOR", 1), picker: of("PICKER"), picker2: of("PICKER", 1), packer: of("PACKING_VAS_OPERATOR"),
    gate: of("GATE_OFFICER"), technician: of("MAINTENANCE_TECHNICIAN"), analyst: of("BUSINESS_ANALYST"),
  });
});
afterAll(async () => {
  for (const t of [...copies, base]) await t.dispose();
});

describe("planning calculations", () => {
  it("reproduces the four vendor-return capacity scenarios", () => {
    const at = (defectPct: number, days: number) => rtvCapacity({ ...RTV_PLAN, defectPct, days });
    expect(at(3, 30).perDay).toBeCloseTo(1.008, 3);
    expect(at(3, 30).pallets).toBeCloseTo(30.24, 2);
    expect(at(3, 30).requiredM2).toBeCloseTo(72.576, 3);
    expect(at(3, 30).utilisationPct).toBeCloseTo(80.64, 2);
    expect(at(5, 30).utilisationPct).toBeCloseTo(134.4, 2);
    expect(at(5, 30).shortageM2).toBeCloseTo(30.96, 2);
    expect(at(3, 15).utilisationPct).toBeCloseTo(40.32, 2);
    expect(at(5, 15).requiredM2).toBeCloseTo(60.48, 2);
    expect(at(5, 15).utilisationPct).toBeCloseTo(67.2, 2);
  });

  it("handles variance against a zero record without dividing by zero", () => {
    expect(variance(0, 3, 1000)).toMatchObject({ quantity: 3, pct: null, valueVnd: 3000 });
    expect(variance(100, 96, 1000)).toMatchObject({ quantity: -4, pct: 4, valueVnd: -4000 });
  });
});

describe("customer returns, quarantine and vendor recovery", () => {
  let returnNo = "";
  let holdId = 0;
  let itemId = 0;
  let claimId = 0;
  let collection = "";
  let orderId = 0;
  let lineId = 0;
  let before = 0;

  it("creates a return record from a refusal at delivery", async () => {
    const order = await shipped(SKU, 10, "ST-010");
    await pod(order.orderNo, [{ lineId: order.lines[0].id, quantity: 2 }]);
    const made = await temp.db.returnOrder.findFirstOrThrow({ where: { orderNo: order.orderNo }, include: { lines: true } });
    expect(made.returnType).toBe("PARTIAL_REJECTION");
    expect(made.lines[0]).toMatchObject({ rejected: true, requestedQty: 2 });
  });

  it("changes no stock when a return is requested or approved", async () => {
    const order = await shipped(SKU, 10, "ST-011");
    await pod(order.orderNo);
    orderId = order.id;
    lineId = order.lines[0].id;
    before = await transactions();
    const stock = await physical(SKU);
    returnNo = await returns.createReturn(ctx(), { orderNo: order.orderNo, returnType: "AFTER_DELIVERY", reason: "Faulty and crushed units", lines: [{ orderLineId: lineId, quantity: 10 }] });
    await returns.approveReturn(ctx(), returnNo);
    expect(await transactions()).toBe(before);
    expect(await physical(SKU)).toBe(stock);
  });

  it("refuses to return the same units twice", async () => {
    const order = await temp.db.outboundOrder.findUniqueOrThrow({ where: { id: orderId } });
    await expect(returns.createReturn(ctx(), { orderNo: order.orderNo, returnType: "AFTER_DELIVERY", reason: "Again please", lines: [{ orderLineId: lineId, quantity: 1 }] })).rejects.toThrow(/at most 0/);
  });

  it("requires the vehicle at dock I3", async () => {
    await expect(returns.receiveReturn(ctx("receiving"), { returnNo, scan: SKU, quantity: 10 })).rejects.toThrow(/I3/);
  });

  it("receives in parts, holds the goods and keeps them unavailable", async () => {
    const stock = await physical(SKU);
    const free = await available(SKU);
    await returns.gateInReturn(ctx("gate"), returnNo, "51C-RET-01");
    await returns.receiveReturn(ctx("receiving"), { returnNo, scan: SKU, quantity: 7 });
    expect((await temp.db.returnOrder.findUniqueOrThrow({ where: { rmaNo: returnNo }, include: { lines: true } })).lines[0].receivedQty).toBe(7);
    await returns.receiveReturn(ctx("receiving"), { returnNo, scan: SKU, quantity: 3 });
    expect(await physical(SKU)).toBe(stock + 10);
    expect(await available(SKU)).toBe(free);
  });

  it("holds excess and unexpected goods for investigation and records nothing for an unreadable code", async () => {
    const extra = await returns.receiveReturn(ctx("receiving"), { returnNo, scan: SKU, quantity: 1 });
    expect(extra).toMatchObject({ received: 0, held: 1 });
    expect(await temp.db.qualityHold.count({ where: { status: "INVESTIGATING", skuCode: SKU } })).toBe(1);
    const count = await transactions();
    await returns.receiveReturn(ctx("receiving"), { returnNo, scan: "???", quantity: 1 });
    expect(await transactions()).toBe(count);
    await returns.gateOutReturn(ctx("gate"), returnNo);
  });

  it("does not release goods without the whole checklist, or charge a supplier without evidence", async () => {
    const lines = await temp.db.returnLine.findMany({ where: { returnOrder: { rmaNo: returnNo } } });
    // Two receipts made two holding units; inspect the one of seven.
    const hold = await temp.db.qualityHold.findFirstOrThrow({ where: { returnLineId: lines[0].id, quantity: 7 } });
    holdId = hold.id;
    await quarantine.beginInspection(ctx("quality"), holdId);
    await expect(quarantine.decide(ctx("quality"), holdId, { splits: [{ disposition: "RESELLABLE", quantity: 7 }], checks: ["product"], note: "Looks fine" })).rejects.toThrow(/every check/);
    await expect(quarantine.decide(ctx("quality"), holdId, { splits: [{ disposition: "SUPPLIER_DEFECT", quantity: 2 }], checks: [], note: "Fault", defectSource: "TRANSPORT" })).rejects.toThrow(/Supplier-related/);
    await expect(quarantine.decide(ctx("picker"), holdId, { splits: [{ disposition: "RESELLABLE", quantity: 7 }], checks: CHECKS, note: "I decide" })).rejects.toThrow(/may not/);
  });

  it("splits one hold into several dispositions that account for every unit", async () => {
    const stock = await physical(SKU);
    const free = await available(SKU);
    await quarantine.decide(ctx("quality"), holdId, {
      splits: [{ disposition: "RESELLABLE", quantity: 3 }, { disposition: "REPACK", quantity: 2 }, { disposition: "SUPPLIER_DEFECT", quantity: 2 }],
      checks: CHECKS, note: "Mixed result", defectSource: "SUPPLIER_INBOUND", evidence: "Photographs of the fault",
    });
    expect(await physical(SKU)).toBe(stock);
    expect(await available(SKU)).toBe(free);
    const lines = await temp.db.returnLine.findMany({ where: { returnOrder: { rmaNo: returnNo } } });
    const all = await temp.db.qualityHold.findMany({ where: { returnLineId: lines[0].id } });
    expect(all.reduce((n, h) => n + h.quantity, 0)).toBe(10);
  });

  it("makes resellable goods available only when put-away is confirmed", async () => {
    const free = await available(SKU);
    const released = await temp.db.qualityHold.findFirstOrThrow({ where: { status: "RELEASED", quantity: 3, skuCode: SKU } });
    await putAway(released.lpnCode!);
    expect(await available(SKU)).toBe(free + 3);
  });

  it("repacks, reinspects and only then releases", async () => {
    const hold = await temp.db.qualityHold.findFirstOrThrow({ where: { status: "REPACK", skuCode: SKU, closedAt: null } });
    await quarantine.completeRepack(ctx("packer"), hold.id, "New cartons and labels");
    expect((await temp.db.qualityHold.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe("OPEN");
    await quarantine.beginInspection(ctx("quality"), hold.id);
    await quarantine.decide(ctx("quality"), hold.id, { splits: [{ disposition: "RESELLABLE", quantity: 2 }], checks: CHECKS, note: "Second inspection passed" });
    await putAway(hold.lpnCode!);
  });

  it("escalates a hold past 24 hours without releasing it", async () => {
    const later = new Date(clock + 30 * 3_600_000);
    await centre.syncExceptions(temp.db, later);
    await centre.syncExceptions(temp.db, later);
    const hold = await temp.db.qualityHold.findFirstOrThrow({ where: { closedAt: null, skuCode: SKU } });
    const raised = await temp.db.opsException.findMany({ where: { kind: "QUARANTINE_OVERDUE", entity: quarantine.holdNo(hold.id), resolvedAt: null } });
    expect(raised).toHaveLength(1);
    expect(raised[0].severity).toBe("critical");
    expect((await temp.db.qualityHold.findUniqueOrThrow({ where: { id: hold.id } })).closedAt).toBeNull();
  });

  it("keeps suppliers apart and keeps physical stock through the move to the vendor area", async () => {
    const item = await temp.db.rtvItem.findFirstOrThrow({ where: { status: "AWAITING_TRANSFER", quantity: 2 } });
    itemId = item.id;
    claimId = item.claimId!;
    const claim = await temp.db.supplierClaim.findUniqueOrThrow({ where: { id: claimId }, include: { lines: true } });
    expect(claim.supplierId).toBe(item.supplierId);
    for (const line of claim.lines) expect((await temp.db.rtvItem.findUniqueOrThrow({ where: { id: line.rtvItemId } })).supplierId).toBe(item.supplierId);
    const stock = await physical(SKU);
    await expect(rtv.transferToRtv(ctx("supervisor"), itemId, { scan: "WRONG", destination: "RTV-01" })).rejects.toThrow(/Scan/);
    await rtv.transferToRtv(ctx("supervisor"), itemId, { scan: item.lpnCode, destination: "RTV-01" });
    await rtv.consolidate(ctx("supervisor"), item.supplierId);
    expect(await physical(SKU)).toBe(stock);
    expect(await sum({ skuId: item.skuId, status: "RTV" })).toBe(2);
  });

  it("deducts stock once, on dispatch of the supplier's collection", async () => {
    await claims.submitClaim(ctx(), claimId, "");
    await claims.recordResponse(ctx(), claimId, { response: "Return authorised" });
    const item = await temp.db.rtvItem.findUniqueOrThrow({ where: { id: itemId } });
    await rtv.requestCollections(ctx("supervisor"), item.supplierId);
    expect(await rtv.requestCollections(ctx("supervisor"), item.supplierId)).toHaveLength(0);
    collection = (await temp.db.rtvCollection.findFirstOrThrow({ where: { supplierId: item.supplierId, status: "REQUESTED" } })).code;
    await rtv.confirmCollection(ctx(), collection, "51D-RTV-01");
    const current = await temp.db.rtvItem.findUniqueOrThrow({ where: { id: itemId } });
    const stock = await physical(SKU);
    await rtv.stageCollection(ctx("supervisor"), collection, current.lpnCode);
    await expect(rtv.loadCollection(ctx("supervisor"), collection, 1, "CN-1")).rejects.toThrow(/counted/);
    await rtv.loadCollection(ctx("supervisor"), collection, 2, "CN-0001");
    expect(await physical(SKU)).toBe(stock);
    await rtv.dispatchCollection(ctx("supervisor"), collection, "SEAL-1");
    expect(await physical(SKU)).toBe(stock - 2);
    await expect(rtv.dispatchCollection(ctx("supervisor"), collection, "SEAL-1")).rejects.toThrow(/already left/);
    expect(await physical(SKU)).toBe(stock - 2);
  });

  it("records partial credit, refuses duplicates and over-settlement, and creates no stock", async () => {
    const claim = await temp.db.supplierClaim.findUniqueOrThrow({ where: { id: claimId }, include: { lines: true } });
    const approved = claims.claimValue(claim.lines).approved;
    const count = await transactions();
    const half = Math.floor(approved / 2);
    expect((await claims.settleClaim(ctx(), claimId, { type: "CREDIT", reference: "CN-SUP-1", amountVnd: half })).status).toBe("PARTIALLY_RESOLVED");
    await expect(claims.settleClaim(ctx(), claimId, { type: "CREDIT", reference: "cn-sup-1", amountVnd: 1 })).rejects.toThrow(/already recorded/);
    await expect(claims.settleClaim(ctx(), claimId, { type: "CREDIT", reference: "CN-SUP-2", amountVnd: approved })).rejects.toThrow(/outstanding/);
    await expect(claims.closeClaim(ctx(), claimId)).rejects.toThrow(/not fully resolved/);
    expect(await transactions()).toBe(count);
  });

  it("treats a promised replacement as an expected delivery, not as stock", async () => {
    const claim = await temp.db.supplierClaim.findUniqueOrThrow({ where: { id: claimId }, include: { lines: true, settlements: true } });
    const stock = await physical(SKU);
    const outstanding = claims.claimValue(claim.lines).approved - claim.settlements[0].amountVnd;
    const quantity = Math.floor(outstanding / claim.lines[0].unitCostVnd);
    const r = await claims.settleClaim(ctx(), claimId, { type: "REPLACEMENT", reference: "RPL-1", quantity, lineId: claim.lines[0].id });
    const asn = await temp.db.inboundOrder.findUniqueOrThrow({ where: { asnNo: r.asnNo! } });
    expect(asn.status).toBe("EXPECTED");
    expect(await physical(SKU)).toBe(stock);
  });

  it("traces the return and the claim back to the order and the movements", async () => {
    const r = await temp.db.returnOrder.findUniqueOrThrow({ where: { rmaNo: returnNo }, include: { lines: true } });
    expect(r.orderNo).toBeTruthy();
    expect(r.lines[0].lotId).toBeTruthy();
    const moves = await temp.db.inventoryTransaction.findMany({ where: { referenceType: "RETURN", referenceId: returnNo } });
    expect(moves.length).toBeGreaterThanOrEqual(3);
    const item = await temp.db.rtvItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(item.claimId).toBe(claimId);
    expect(await temp.db.inventoryTransaction.count({ where: { referenceType: "COLLECTION", referenceId: collection, type: "SUPPLIER_RETURN" } })).toBe(1);
  });
});

describe("counting and adjustments", () => {
  let location = "";
  let product = "";
  let countNo = "";
  let system = 0;
  let adjustment = "";

  const count = async (no: string, who: Who, difference: number) => {
    await counting.startCount(ctx(who), no);
    const lines = await temp.db.cycleCountLine.findMany({ where: { cycleCount: { countNo: no } }, include: { sku: true } });
    return counting.submitCount(ctx(who), no, lines.map((l) => ({ lineId: l.id, scan: l.sku.code, counted: l.systemQty + (l.sku.code === product ? difference : 0) })));
  };

  it("raises a count from a shortage report without changing stock", async () => {
    const b = await temp.db.inventoryBalance.findFirstOrThrow({ where: { status: "AVAILABLE", quantity: { gte: 100 }, location: { type: "RESERVE" } }, include: { location: true, sku: true }, orderBy: { id: "asc" } });
    location = b.location.code;
    product = b.sku.code;
    system = await sum({ locationId: b.locationId, skuId: b.skuId });
    const before = await transactions();
    const e = await temp.db.opsException.create({ data: { kind: "PICK_SHORTAGE", severity: "high", entity: location, locationCode: location, skuCode: product, href: "/x", detail: "Fewer than recorded", openedAt: new Date(clock) } });
    countNo = await counting.countFromException(ctx("controller"), e.id, id.picker2);
    expect(countNo).toMatch(/^CC-/);
    expect(await transactions()).toBe(before);
  });

  it("does not open a second count for the same scope", async () => {
    await expect(counting.planCount(ctx("controller"), { type: "LOCATION", locationCodes: [location], skuCodes: [product] })).rejects.toThrow(/already has an open count/);
  });

  it("returns nothing about the expected quantity to the counter", async () => {
    const message = await count(countNo, "picker2", -4);
    expect(message).not.toContain(String(system));
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(system);
  });

  it("needs a different person for a recount", async () => {
    await expect(counting.requestRecount(ctx("controller"), countNo, id.picker2)).rejects.toThrow(/different person/);
    countNo = await counting.requestRecount(ctx("controller"), countNo, id.forklift2);
    await count(countNo, "forklift2", -4);
  });

  it("keeps the requester and the counter from approving, and needs authority", async () => {
    [adjustment] = await adjustments.adjustFromCount(ctx("supervisor"), countNo, "Confirmed shortage", "Two blind counts");
    await expect(adjustments.approveAdjustment(ctx("supervisor"), adjustment)).rejects.toThrow(/cannot approve/);
    await expect(adjustments.approveAdjustment(ctx("forklift2"), adjustment)).rejects.toThrow(/may not/);
    await expect(adjustments.approveAdjustment(ctx("controller"), adjustment)).rejects.toThrow(/may not/);
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(system);
  });

  it("posts a loss exactly once and closes the shortage exception", async () => {
    expect((await adjustments.approveAdjustment(ctx("manager"), adjustment)).posted).toBe(true);
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(system - 4);
    await expect(adjustments.approveAdjustment(ctx("manager"), adjustment)).rejects.toThrow(/not posted again/);
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(system - 4);
    expect(await temp.db.opsException.count({ where: { kind: "PICK_SHORTAGE", entity: location, resolvedAt: null } })).toBe(0);
  });

  it("reverses with a new entry and only once", async () => {
    const before = await transactions();
    await adjustments.reverseAdjustment(ctx("manager"), adjustment, "Stock found behind the pallet");
    expect(await transactions()).toBe(before + 1);
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(system);
    await expect(adjustments.reverseAdjustment(ctx("manager"), adjustment, "Once more please")).rejects.toThrow(/once/);
  });

  it("sends an adjustment back when the stock has moved, and posts a gain when it has not", async () => {
    let no = await counting.planCount(ctx("controller"), { type: "LOCATION", locationCodes: [location], skuCodes: [product] });
    await counting.releaseCount(ctx("controller"), no, id.picker2);
    await count(no, "picker2", 5);
    const [first] = await adjustments.adjustFromCount(ctx("controller"), no, "Surplus counted", "Blind count");
    await quarantine.placeHold(ctx("quality"), { locationCode: location, skuCode: product, quantity: 1, reason: "Damaged carton seen", origin: "STORAGE" });
    expect((await adjustments.approveAdjustment(ctx("manager"), first)).posted).toBe(false);
    expect((await temp.db.inventoryAdjustment.findUniqueOrThrow({ where: { code: first } })).status).toBe("PENDING_RECOUNT");
    await adjustments.rejectAdjustment(ctx("manager"), first, "Stock moved; count again");

    no = await counting.planCount(ctx("controller"), { type: "LOCATION", locationCodes: [location], skuCodes: [product] });
    await counting.releaseCount(ctx("controller"), no, id.picker2);
    const before = await sum({ location: { code: location }, sku: { code: product } });
    await count(no, "picker2", 5);
    const [second] = await adjustments.adjustFromCount(ctx("controller"), no, "Surplus counted", "Blind count");
    await adjustments.approveAdjustment(ctx("manager"), second);
    expect(await sum({ location: { code: location }, sku: { code: product } })).toBe(before + 5);
  });

  it("measures accuracy from counted lines", async () => {
    const a = await counting.accuracy(temp.db);
    expect(a.lines).toBeGreaterThan(0);
    expect(a.pct).toBeGreaterThanOrEqual(0);
    expect(a.pct).toBeLessThanOrEqual(100);
  });
});

describe("equipment, simulated WCS and exceptions", () => {
  it("refuses to assign unavailable or already assigned equipment", async () => {
    await equipment.assignEquipment(ctx("supervisor"), "RT-1", id.forklift);
    await expect(equipment.assignEquipment(ctx("supervisor"), "RT-1", id.forklift2)).rejects.toThrow(/already assigned/);
    await expect(equipment.assignEquipment(ctx("supervisor"), "RT-2", id.forklift)).rejects.toThrow(/already has/);
    await equipment.reportFault(ctx("forklift"), "RT-2", "Mast leaking oil");
    await equipment.assignEquipment(ctx("supervisor"), "RT-2", null);
    expect((await temp.db.equipment.findUniqueOrThrow({ where: { code: "RT-2" } })).status).toBe("Fault");
    await expect(equipment.assignEquipment(ctx("supervisor"), "RT-2", id.forklift2)).rejects.toThrow(/cannot be assigned/);
    await expect(equipment.changeStatus(ctx("forklift"), "RT-2", "Available")).rejects.toThrow(/work order/);
    await expect(equipment.reportFault(ctx("forklift"), "RT-2", "Reported again")).rejects.toThrow(/already/);
  });

  it("returns to service only after maintenance is approved by somebody else", async () => {
    const wo = await equipment.createWorkOrder(ctx("technician"), { deviceCode: "RT-2", category: "CORRECTIVE", condition: "Seal replacement" });
    await equipment.startWork(ctx("technician"), wo);
    await equipment.completeWork(ctx("technician", 3600), wo, "Seal replaced");
    await expect(equipment.approveReturnToService(ctx("technician"), wo)).rejects.toThrow(/own return/);
    expect((await temp.db.equipment.findUniqueOrThrow({ where: { code: "RT-2" } })).status).toBe("Maintenance");
    await equipment.approveReturnToService(ctx("supervisor"), wo);
    expect((await temp.db.equipment.findUniqueOrThrow({ where: { code: "RT-2" } })).status).toBe("Available");
    expect(await temp.db.equipmentDowntime.count({ where: { endedAt: null } })).toBe(0);
    expect(await temp.db.opsException.count({ where: { kind: "EQUIPMENT_DOWN", entity: "RT-2", resolvedAt: null } })).toBe(0);
  });

  it("ignores duplicate commands and duplicate or late answers", async () => {
    const a = await equipment.sendCommand(ctx("supervisor"), { deviceCode: "CONV-01", command: "DIVERT", correlationId: "T-1" });
    const b = await equipment.sendCommand(ctx("supervisor"), { deviceCode: "CONV-01", command: "DIVERT", correlationId: "T-1" });
    expect(b.code).toBe(a.code);
    const before = await transactions();
    await equipment.deviceReply(ctx("supervisor"), a.code, "ACKNOWLEDGED");
    await equipment.deviceReply(ctx("supervisor"), a.code, "ACKNOWLEDGED");
    await equipment.deviceReply(ctx("supervisor"), a.code, "COMPLETED");
    expect((await equipment.deviceReply(ctx("supervisor"), a.code, "FAILED", "late")).status).toBe("COMPLETED");
    expect(await transactions()).toBe(before);
  });

  it("stops the conveyor without touching stock, then recovers", async () => {
    const before = await transactions();
    await equipment.setConveyor(ctx("supervisor"), "FAULT");
    await equipment.setConveyor(ctx("supervisor"), "FAULT");
    expect(await temp.db.opsException.count({ where: { kind: "CONVEYOR_FAULT", resolvedAt: null } })).toBe(1);
    const failed = await equipment.sendCommand(ctx("supervisor"), { deviceCode: "CONV-01", command: "DIVERT", correlationId: "T-2" });
    expect(failed.status).toBe("FAILED");
    await equipment.setConveyor(ctx("supervisor"), "MANUAL");
    await equipment.setConveyor(ctx("supervisor"), "RUNNING");
    expect(await temp.db.opsException.count({ where: { kind: "CONVEYOR_FAULT", resolvedAt: null } })).toBe(0);
    expect(await transactions()).toBe(before);
  });

  it("never reports success from an invalid, missing or unavailable scale", async () => {
    for (const condition of ["INVALID", "MISSING", "UNDER", "OVER"] as const) {
      expect((await equipment.simulateReading(ctx("supervisor"), "SCALE-01", condition, 8)).ok).toBe(false);
    }
    expect((await equipment.simulateReading(ctx("supervisor"), "SCALE-01", "NORMAL", 8)).ok).toBe(true);
    expect((await equipment.simulateReading(ctx("supervisor"), "SCALE-01", "UNAVAILABLE", 8)).ok).toBe(false);
  });

  it("records a pick-to-light fault without confirming a pick", async () => {
    const a = await temp.db.allocation.findFirst({ where: { status: "PICKED" }, orderBy: { id: "desc" } });
    const count = await transactions();
    const reply = await equipment.lightLane(ctx("supervisor"), a!.id, true);
    expect(reply.status).toBe("FAILED");
    expect(await transactions()).toBe(count);
  });

  it("runs an exception through assignment, resolution, verification and closure", async () => {
    await equipment.reportFault(ctx("forklift"), "RT-3", "Battery connector broken");
    const e = await temp.db.opsException.findFirstOrThrow({ where: { kind: "EQUIPMENT_DOWN", entity: "RT-3", resolvedAt: null } });
    await centre.syncExceptions(temp.db, new Date(clock));
    await centre.assignException(ctx("supervisor"), e.id, id.technician);
    await centre.updateException(ctx("supervisor"), e.id, { status: "INVESTIGATING", note: "Ordered a part" });
    await expect(centre.resolveOps(ctx("supervisor"), e.id, { resolution: "Fine now" })).rejects.toThrow(/still there/);
    await expect(centre.resolveOps(ctx("forklift"), e.id, { resolution: "Close it" })).rejects.toThrow(/may not/);
    await centre.resolveOps(ctx("manager"), e.id, { resolution: "Accepted as out of service", authorised: true });
    await centre.advanceException(ctx("manager"), e.id, "VERIFIED");
    await centre.advanceException(ctx("manager"), e.id, "CLOSED");
    expect((await temp.db.opsException.findUniqueOrThrow({ where: { id: e.id } })).status).toBe("CLOSED");
  });

  it("holds every Control Tower alert in the register, once", async () => {
    const now = new Date(clock);
    await centre.syncExceptions(temp.db, now);
    await centre.syncExceptions(temp.db, now);
    const active = await temp.db.opsException.findMany({ where: { resolvedAt: null } });
    expect(new Set(active.map((e) => `${e.kind}|${e.entity}`)).size).toBe(active.length);
    for (const alert of await openExceptions(temp.db, now)) {
      expect(active.some((e) => e.entity === alert.entity || alert.href.includes(e.entity) || e.href === alert.href), JSON.stringify(alert)).toBe(true);
    }
  });

  it("limits what a read-only analyst and an operator may do", async () => {
    await expect(counting.planCount(ctx("analyst"), { type: "RANDOM" })).rejects.toThrow(/may not/);
    await expect(equipment.reportFault(ctx("analyst"), "LL-1", "Not mine to report")).rejects.toThrow(/may not/);
    await expect(returns.approveReturn(ctx("receiving"), "RMA-0001")).rejects.toThrow(/may not/);
    await expect(claims.submitClaim(ctx("picker"), 1, "")).rejects.toThrow(/may not/);
  });
});

describe("Phase 4 carry-overs", () => {
  it("substitutes only a configured mapping, with authority", async () => {
    const free = await available("WD-SW1-WH");
    const s = { day: DAY, orderNos: [] as string[] } as unknown as Parameters<typeof flows.makeOrder>[1];
    await flows.makeOrder(ctx("supervisor"), s, "ST-012", [["WD-SW1-WH", free + 5]]);
    await flows.reserve(ctx("supervisor"), s);
    const option = (await substitutable(temp.db)).find((o) => o.line.outboundOrder.orderNo === s.orderNos[0])!;
    expect(option).toBeTruthy();
    const input = { lineId: option.line.id, substituteId: option.substitute.id, quantity: option.line.shortQty, reason: "Out of stock", customerApprovalRef: "ST-012 by phone" };
    await expect(substitute(ctx("picker"), input)).rejects.toThrow(/may not/);
    await expect(substitute(ctx("supervisor"), { ...input, substituteId: (await sku("CB-MCB-1P16")).id })).rejects.toThrow(/No compatibility/);
    await substitute(ctx("supervisor"), input);
    expect(await temp.db.orderSubstitution.count({ where: { orderNo: s.orderNos[0] } })).toBe(1);
  });

  it("refills a secured cage position by a confirmed transfer of coils", async () => {
    const need = (await cageNeeds(temp.db, Number.MAX_SAFE_INTEGER))[0];
    const stock = await physical(need.sku.code);
    const before = await transactions();
    const taskId = await createCageTask(ctx("supervisor"), { skuCode: need.sku.code, quantity: 2, assigneeId: id.forklift });
    expect(await transactions()).toBe(before);
    const task = await temp.db.task.findUniqueOrThrow({ where: { id: taskId } });
    await expect(confirmCageTask(ctx("forklift"), taskId, { scan: "WRONG", destination: task.toCode!, quantity: 2 })).rejects.toThrow(/Scan source/);
    await confirmCageTask(ctx("forklift"), taskId, { scan: task.lpnCode!, destination: task.toCode!, quantity: 2 });
    expect((await temp.db.location.findUniqueOrThrow({ where: { code: task.toCode! } })).securedPick).toBe(true);
    expect(await physical(need.sku.code)).toBe(stock);
    await expect(confirmCageTask(ctx("forklift"), taskId, { scan: task.lpnCode!, destination: task.toCode!, quantity: 2 })).rejects.toThrow(/closed/);
  });

  it("keeps dispatch photographs against the shipment", async () => {
    const shipment = await temp.db.shipment.findFirstOrThrow({ where: { sealNo: { not: null } } });
    const file = { name: "load.png", mime: "image/png", data: new Uint8Array([137, 80, 78, 71]) };
    await expect(addDispatchPhoto(ctx("picker"), shipment.shipmentNo, "SEALED", file)).rejects.toThrow(/may not/);
    await addDispatchPhoto(ctx("supervisor"), shipment.shipmentNo, "SEALED", file);
    const saved = await temp.db.attachment.findFirstOrThrow({ where: { entityType: "Shipment", entityId: shipment.shipmentNo } });
    expect(saved.label).toContain(shipment.sealNo!);
  });
});

describe("demonstration volume", () => {
  it("prepares 200 orders and about 4,000 lines consistently", async () => {
    const t = await copy();
    const started = Date.now();
    await flows.prepareDay(t.db, new Date("2026-12-14T09:00:00+07:00"), 200, 4000);
    const orders = await t.db.outboundOrder.count({ where: { orderNo: { startsWith: "SO-20261214" } } });
    const lines = await t.db.outboundLine.count({ where: { outboundOrder: { orderNo: { startsWith: "SO-20261214" } } } });
    expect(orders).toBe(200);
    expect(lines).toBeGreaterThan(3600);
    expect(lines).toBeLessThan(4400);
    expect((await verifyLedger(t.db)).mismatches).toHaveLength(0);
    console.log(`200-order day: ${lines} lines prepared in ${Math.round((Date.now() - started) / 1000)} s`);
  }, 600_000);
});

describe("integrity", () => {
  it("keeps balances equal to the ledger after every flow", async () => {
    expect((await verifyLedger(temp.db)).mismatches).toHaveLength(0);
  });
});

describe("guided demonstrations", () => {
  for (const key of CONTROL_SCENARIO_KEYS) {
    it(`runs scenario ${key} to the end on its own copy, without touching the recorded data`, async () => {
      const recorded = await base.db.inventoryTransaction.count();
      const t = await copy();
      const state = await prepareControlSim(t.db, key);
      while (await runControlStep(t.db, state));
      expect(state.index).toBe(CONTROL_SCENARIOS[key].steps.length);
      expect((await verifyLedger(t.db)).mismatches).toHaveLength(0);
      expect(await base.db.inventoryTransaction.count()).toBe(recorded);
      // Starting again from a fresh copy gives the starting figures back.
      const again = await copy();
      expect((await prepareControlSim(again.db, key)).before).toEqual(state.before);
    });
  }
});
