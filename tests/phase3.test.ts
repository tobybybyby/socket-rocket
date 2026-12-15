/** Phase 3 acceptance scenarios, run through the same services the screens use. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo } from "../src/server/demo-seed";
import { receivePallet, repalletise } from "../src/server/inbound/receiving";
import { completeInspection, resolveHold, startInspection } from "../src/server/inbound/quality";
import * as putaway from "../src/server/inbound/putaway";
import * as yard from "../src/server/inbound/yard";
import type { Ctx } from "../src/server/inbound/core";
import { newFlow, runFlow, stepFlow } from "../src/server/inbound/flow";
import { ensureInbound } from "../src/server/inbound/seed";
import { inboundMeasures } from "../src/server/inbound/views";
import { postMovement, verifyLedger } from "../src/server/ledger";
import { advanceSim, metrics, SCENARIOS, startSim } from "../src/server/sim";
import { clientFor, releaseClient } from "../src/server/db";
import { QC_CHECKS, type QcCheck } from "../src/domain/inbound";
import { createTempDb } from "./temp-db";

const NOW = new Date("2026-12-13T02:00:00Z"); // 09:00 in Vietnam
const HOUR = 3_600_000;
const main = createTempDb();
const { db } = main;
const simUrl = `${main.url}.sim`;
const users: Record<string, number> = {};
const ctx = (role: string, at = NOW): Ctx => ({ db, userId: users[role], at, origin: "RECORDED" });
const ALL_CHECKS = Object.keys(QC_CHECKS) as QcCheck[];
let shipment = 0;

beforeAll(async () => {
  await seedDemo(db, NOW);
  await ensureInbound(db, NOW);
  for (const u of await db.user.findMany({ orderBy: { code: "desc" } })) users[u.role] = u.id;
  process.env.DATABASE_URL = main.url;
  process.env.SIM_DATABASE_URL = simUrl;
}, 300_000);

afterAll(async () => {
  await releaseClient(simUrl);
  await main.dispose();
});

const available = async (sku: string) =>
  (await db.inventoryBalance.aggregate({ where: { sku: { code: sku }, status: "AVAILABLE" }, _sum: { quantity: true } }))._sum.quantity ?? 0;

/** A vehicle taken from ASN to "unloading" on a free dock. */
async function arriveAndDock(sku: string, pallets: number) {
  const n = ++shipment;
  const product = await db.sku.findUniqueOrThrow({ where: { code: sku } });
  const asnNo = `ASN-T${n}`;
  const slot = new Date(NOW.getTime() + (100 + n) * 24 * HOUR);
  await yard.createAsn(ctx("GATE_OFFICER"), { asnNo, poNo: `PO-T${n}`, supplierId: product.supplierId!, expectedAt: slot, lines: [{ skuId: product.id, lotNo: `LT${n}`, quantity: product.unitsPerPallet * pallets }] });
  await yard.saveAppointment(ctx("SHIFT_SUPERVISOR"), { dockCode: "I1", startsAt: slot, asnNo });
  const v = await yard.recordArrival(ctx("GATE_OFFICER", slot), { plateNo: `T-${n}`, asnNo });
  await yard.confirmCheckIn(ctx("GATE_OFFICER", slot), v.id, { sealNo: "S", supplierVerified: true });
  await yard.assignDock(ctx("SHIFT_SUPERVISOR", slot), v.id, "I1");
  await yard.confirmDocking(ctx("RECEIVING_OPERATOR", slot), v.id);
  await yard.startUnloading(ctx("RECEIVING_OPERATOR", slot), v.id);
  return { id: v.id, asnNo, product, at: slot };
}

/** Frees the dock and crew so the next test can use them. */
async function leave(id: number) {
  const v = await db.vehicleVisit.findUniqueOrThrow({ where: { id }, include: { pallets: true } });
  if (v.status === "UNLOADING") await yard.completeUnloading(ctx("RECEIVING_OPERATOR"), id, "Test ends here");
  await db.vehicleVisit.update({ where: { id }, data: { status: "GATE_OUT", departedAt: NOW, dockReleasedAt: NOW } });
}

async function unloadAndReceive(visit: Awaited<ReturnType<typeof arriveAndDock>>) {
  const pallet = await yard.unloadPallet(ctx("RECEIVING_OPERATOR", visit.at), visit.id);
  return receivePallet(ctx("RECEIVING_OPERATOR", visit.at), pallet.id, {
    sku: visit.product.code, lotNo: `LT${shipment}`, quantity: pallet.plannedQty, packagingOk: true,
  });
}

async function inspect(palletId: number, heldQty = 0, outcome: "PASSED" | "PARTIAL" | "FAILED" = heldQty ? "PARTIAL" : "PASSED") {
  await startInspection(ctx("QC_INSPECTOR"), palletId);
  return completeInspection(ctx("QC_INSPECTOR"), palletId, {
    outcome, checks: ALL_CHECKS, heldQty, sampled: true,
    ...(outcome !== "PASSED" && { defectCategory: "Crushed packaging", comments: "Cartons crushed on one side" }),
  });
}

const openTask = (lpnCode: string) => db.task.findFirstOrThrow({ where: { type: "PUTAWAY", lpnCode, status: { notIn: ["DONE", "CANCELLED"] } } });

async function driveToDestination(id: number) {
  const forklift = ctx("FORKLIFT_OPERATOR");
  await putaway.assignTask(forklift, id);
  await putaway.acceptTask(forklift, id);
  const task = await db.task.findUniqueOrThrow({ where: { id } });
  await putaway.scanSource(forklift, id, task.lpnCode!);
  await putaway.pickUp(forklift, id, task.fromCode!);
  return { forklift, task };
}

const flowSpec = (key: keyof typeof SCENARIOS, plate: string) => ({ ...SCENARIOS[key].spec, plate });

async function runContainer(key: "A" | "B", day: number) {
  const slot = new Date(NOW.getTime() + day * 24 * HOUR);
  const state = newFlow(flowSpec(key, `FLOW-${key}`), `ASN-F${key}`, new Date(slot.getTime() - HOUR), slot);
  await runFlow(db, state, "SIMULATOR");
  const pallets = await db.inboundPallet.findMany({ where: { id: { in: state.palletIds } }, include: { line: { include: { sku: true } } } });
  return { state, pallets };
}

describe("normal and damaged containers", () => {
  it("T1 receives, inspects and puts away 21 pallets", async () => {
    const skus = SCENARIOS.A.spec.lines.map((l) => l.sku);
    const before = await Promise.all(skus.map(available));
    const reserveBefore = await db.location.count({ where: { type: "RESERVE", balances: { some: {} } } });
    const { state, pallets } = await runContainer("A", 40);

    expect(pallets).toHaveLength(21);
    expect(pallets.every((p) => p.availableAt && p.acceptedQty === p.receivedQty)).toBe(true);
    const after = await Promise.all(skus.map(available));
    expect(after.map((q, i) => q - before[i])).toEqual(skus.map((s) => pallets.filter((p) => p.line.sku.code === s).reduce((n, p) => n + p.acceptedQty, 0)));
    expect(await db.location.count({ where: { type: "RESERVE", balances: { some: {} } } })).toBe(reserveBefore + 21);
    // Nothing of this shipment is left in staging or on a truck.
    const lpns = pallets.map((p) => p.lpnCode!);
    expect(await db.inventoryBalance.count({ where: { lpn: { code: { in: lpns } }, location: { type: { not: "RESERVE" } } } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityType: "Task", action: "TASK_COMPLETE" } })).toBeGreaterThanOrEqual(21);
    expect((await db.vehicleVisit.findUniqueOrThrow({ where: { id: state.visitId! } })).status).toBe("GATE_OUT");
  }, 200_000);

  it("T2 keeps one failed pallet in quarantine and stores the other 20", async () => {
    const { pallets } = await runContainer("B", 41);
    expect(pallets).toHaveLength(21);
    expect(pallets.filter((p) => p.availableAt)).toHaveLength(20);
    const failed = pallets.filter((p) => p.heldQty > 0);
    expect(failed).toHaveLength(1);
    const held = await db.inventoryBalance.findMany({ where: { lpn: { code: failed[0].lpnCode! } }, include: { location: true } });
    expect(held.map((b) => [b.location.code, b.status, b.quantity])).toEqual([["QUAR-01", "HOLD", failed[0].receivedQty]]);
    expect(new Set(pallets.map((p) => p.lpnCode)).size).toBe(21);
  }, 200_000);
});

describe("quality control", () => {
  it("T3 splits 36 cartons into 33 passed and 3 held", async () => {
    const visit = await arriveAndDock("CB-MCB-1P16", 1);
    const pallet = await unloadAndReceive(visit);
    const carton = visit.product.unitsPerCarton;
    expect(pallet.cartons).toBe(36);
    const before = await available("CB-MCB-1P16");
    const result = await inspect(pallet.id, 3 * carton);

    const quantity = async (code: string) => (await db.inventoryBalance.findFirstOrThrow({ where: { lpn: { code } } })).quantity;
    expect(await quantity(result.lpnCode!)).toBe(33 * carton);
    expect(await quantity(result.heldLpn!)).toBe(3 * carton);
    // Passed stock is still not available before put-away.
    expect(await available("CB-MCB-1P16")).toBe(before);
    const trace = await db.inventoryTransaction.findMany({ where: { lpn: { code: pallet.code } } });
    expect(trace.filter((t) => t.type === "STATUS_CHANGE")).toHaveLength(2);
    await leave(visit.id);
  });

  it("refuses to put away stock that has not passed inspection", async () => {
    const visit = await arriveAndDock("CB-MCB-1P20", 1);
    const pallet = await unloadAndReceive(visit);
    const b = await db.inventoryBalance.findFirstOrThrow({ where: { lpn: { code: pallet.code } } });
    const spot = await db.location.findFirstOrThrow({ where: { type: "RESERVE", balances: { none: {} }, caged: false, level: 2 } });
    await expect(
      postMovement(db, { type: "PUTAWAY", operatorId: users.FORKLIFT_OPERATOR, skuId: b.skuId, lotId: b.lotId, quantity: b.quantity, fromLocationId: b.locationId, toLocationId: spot.id, fromStatus: "AWAITING_INSPECTION", toStatus: "AVAILABLE", lpnId: b.lpnId, toLpnId: b.lpnId, origin: "RECORDED" }),
    ).rejects.toThrow(/inspection/);
    await inspect(pallet.id, pallet.receivedQty!, "FAILED");
    const hold = await db.qualityHold.findFirstOrThrow({ where: { palletCode: pallet.code } });
    await expect(resolveHold(ctx("PICKER"), hold.id, "RELEASE", "Looks fine to me")).rejects.toThrow(/may not/);
    await resolveHold(ctx("QC_INSPECTOR"), hold.id, "RELEASE", "Reinspected and found sound");
    expect((await db.qualityHold.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe("RELEASED");
    await leave(visit.id);
  });

  it("splits a pallet without creating or losing stock", async () => {
    const visit = await arriveAndDock("CB-MCB-1P25", 1);
    const pallet = await unloadAndReceive(visit);
    const child = await repalletise(ctx("RECEIVING_OPERATOR"), pallet.id, visit.product.unitsPerCarton * 4, "Unstable stack");
    const source = await db.inboundPallet.findUniqueOrThrow({ where: { id: pallet.id } });
    expect(child.parentId).toBe(pallet.id);
    expect(source.receivedQty! + child.receivedQty!).toBe(pallet.receivedQty);
    expect((await verifyLedger(db)).mismatches).toEqual([]);
    await leave(visit.id);
  });
});

describe("rules that must not be bypassed", () => {
  it("T4 stops unloading when all 21 staging positions are full", async () => {
    const visit = await arriveAndDock("CB-MCB-1P32", 25);
    let unloaded = 0;
    let error = "";
    while (unloaded < 25 && !error) {
      await yard.unloadPallet(ctx("RECEIVING_OPERATOR", visit.at), visit.id).then(() => unloaded++, (e: Error) => (error = e.message));
    }
    expect(error).toMatch(/staging positions are occupied/);
    const spots = await db.location.findMany({ where: { type: "INBOUND_STAGING" }, include: { balances: true } });
    const planned = await db.inboundPallet.findMany({ where: { receivedAt: null, stagingCode: { not: null } } });
    expect(new Set(planned.map((p) => p.stagingCode)).size).toBe(planned.length);
    expect(planned.length + spots.filter((s) => s.balances.length).length).toBeLessThanOrEqual(21);
    expect(await db.opsException.count({ where: { kind: "STAGING_FULL", resolvedAt: null } })).toBe(1);
    await db.inboundPallet.deleteMany({ where: { visitId: visit.id, receivedAt: null } });
    await db.opsException.updateMany({ where: { kind: "STAGING_FULL" }, data: { resolvedAt: NOW } });
    await leave(visit.id);
  });

  it("T5 rejects a 950 kg pallet on level 4", async () => {
    const reel = await db.task.findFirstOrThrow({ where: { type: "PUTAWAY", status: "OPEN", skuCode: { startsWith: "WR-" } } });
    const profile = await putaway.palletProfile(db, reel.lpnCode!);
    const unit = profile!.sku.unitWeightKg;
    await db.sku.update({ where: { id: profile!.sku.id }, data: { unitWeightKg: 950 / profile!.quantity } });
    const high = (await putaway.loadPositions(db)).find((p) => p.caged && p.level === 4 && !p.occupied && !p.reserved)!;
    await expect(putaway.overrideDestination(ctx("SHIFT_SUPERVISOR"), reel.id, high.code, "Shorter travel")).rejects.toThrow(/up to level 2/);
    const { candidates } = await putaway.recommendationsFor(db, reel.lpnCode!);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.level <= 2 && c.caged)).toBe(true);
    await db.sku.update({ where: { id: profile!.sku.id }, data: { unitWeightKg: unit } });
  });

  it("T6 and T7: a wrong scan posts nothing, and repeats post nothing twice", async () => {
    const visit = await arriveAndDock("CB-RCCB-2P40", 1);
    const pallet = await unloadAndReceive(visit);
    const receipts = () => db.inventoryTransaction.count({ where: { idempotencyKey: `receipt-${pallet.code}` } });
    await receivePallet(ctx("RECEIVING_OPERATOR"), pallet.id, { sku: visit.product.code, lotNo: "X", quantity: 1, packagingOk: true });
    expect(await receipts()).toBe(1);

    const { lpnCode } = await inspect(pallet.id);
    const { forklift, task } = await driveToDestination((await openTask(lpnCode!)).id);
    const wrong = task.toCode!.endsWith("P01") ? task.toCode!.slice(0, -1) + "2" : task.toCode!.slice(0, -1) + "1";
    const count = await db.inventoryTransaction.count();
    await expect(putaway.scanDestination(forklift, task.id, wrong)).rejects.toThrow(/Wrong location/);
    await expect(putaway.confirmPlacement(forklift, task.id)).rejects.toThrow(/Not possible/);
    expect(await db.inventoryTransaction.count()).toBe(count);
    expect(await db.opsException.count({ where: { kind: "WRONG_LOCATION", resolvedAt: null } })).toBe(1);

    await putaway.scanDestination(forklift, task.id, task.toCode!);
    await putaway.confirmPlacement(forklift, task.id);
    await putaway.confirmPlacement(forklift, task.id);
    expect(await db.inventoryTransaction.count()).toBe(count + 1);
    expect(await db.locationReservation.count({ where: { taskId: task.id } })).toBe(0);
    await leave(visit.id);
  });

  it("T8 keeps a picker out of every inbound step", async () => {
    const picker = ctx("PICKER");
    const task = await db.task.findFirstOrThrow({ where: { type: "PUTAWAY", status: "OPEN" } });
    const pallet = await db.inboundPallet.findFirstOrThrow();
    for (const attempt of [
      () => yard.recordArrival(picker, { plateNo: "X-1" }),
      () => yard.saveAppointment(picker, { dockCode: "I1", startsAt: NOW }),
      () => receivePallet(picker, pallet.id, { sku: "X", lotNo: "X", quantity: 1, packagingOk: true }),
      () => startInspection(picker, pallet.id),
      () => putaway.assignTask(picker, task.id),
      () => yard.unloadPallet(picker, 1),
    ]) {
      await expect(attempt()).rejects.toThrow(/may not/);
    }
  });

  it("T9 lets only one of two tasks reserve the same position", async () => {
    const tasks = await db.task.findMany({ where: { type: "PUTAWAY", status: "OPEN", skuCode: { startsWith: "CB-" } }, take: 2 });
    expect(tasks.length).toBe(2);
    const free = (await putaway.loadPositions(db)).find((p) => !p.caged && p.level === 2 && !p.occupied && !p.reserved && !p.blocked)!;
    const results = await Promise.allSettled(tasks.map((t) => putaway.overrideDestination(ctx("SHIFT_SUPERVISOR"), t.id, free.code, "Testing one spot")));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.locationReservation.count({ where: { locationCode: free.code } })).toBe(1);
  });

  it("refuses overlapping bookings and holds an unverified vehicle at the gate", async () => {
    const slot = new Date(NOW.getTime() + 60 * 24 * HOUR);
    await yard.saveAppointment(ctx("SHIFT_SUPERVISOR"), { dockCode: "I2", startsAt: slot });
    await expect(yard.saveAppointment(ctx("SHIFT_SUPERVISOR"), { dockCode: "I2", startsAt: new Date(slot.getTime() + HOUR) })).rejects.toThrow(/already booked/);
    const v = await yard.recordArrival(ctx("GATE_OFFICER"), { plateNo: "NOASN-1" });
    expect(v.status).toBe("UNVERIFIED");
    await expect(yard.confirmCheckIn(ctx("GATE_OFFICER"), v.id, { sealNo: "S", supplierVerified: true })).rejects.toThrow(/Not possible/);
    await expect(yard.authoriseVehicle(ctx("GATE_OFFICER"), v.id, "ASN-924", "Please let it in")).rejects.toThrow(/may not/);
  });
});

describe("demonstration and reconciliation", () => {
  it("T10 runs and resets the simulation without touching recorded data", async () => {
    const recorded = await db.inventoryTransaction.count();
    const first = await startSim("B");
    let state = first;
    for (let i = 0; i < 100 && state.flow.events.length; i++) state = (await advanceSim({ seconds: 600 }))!;
    expect(state.flow.events).toHaveLength(0);
    const sim = clientFor(simUrl);
    const after = await metrics(sim, "ASN-SIM-B");
    expect(after.quarantine).toBe(first.before.quarantine + 1);
    expect(after.reserveUsed).toBe(first.before.reserveUsed + 20);
    expect((await verifyLedger(sim)).mismatches).toEqual([]);

    const reset = await startSim("B");
    expect(reset.before).toEqual(first.before);
    expect(await db.inventoryTransaction.count()).toBe(recorded);
    expect(await db.inboundOrder.count({ where: { asnNo: "ASN-SIM-B" } })).toBe(0);
  }, 300_000);

  it("can be played one event at a time and hits staging congestion", async () => {
    const slot = new Date(NOW.getTime() + 70 * 24 * HOUR);
    const state = newFlow(flowSpec("D", "FLOW-D"), "ASN-FD", new Date(slot.getTime() - HOUR), slot);
    for (let i = 0; i < 2000 && (await stepFlow(db, state, "SIMULATOR")); i++);
    expect(state.log.some((l) => /staging positions are occupied/.test(l.text))).toBe(true);
    expect(await db.inboundPallet.count({ where: { id: { in: state.palletIds }, availableAt: { not: null } } })).toBe(21);
  }, 200_000);

  it("records a late arrival (scenario C) and a wrong put-away scan (scenario E)", async () => {
    for (const [key, kind, day] of [["C", "LATE_ARRIVAL", 74], ["E", "WRONG_LOCATION", 75]] as const) {
      const slot = new Date(NOW.getTime() + day * 24 * HOUR);
      const state = newFlow(flowSpec(key, `FLOW-${key}`), `ASN-F${key}`, new Date(slot.getTime() - HOUR), slot);
      const before = await db.opsException.count({ where: { kind } });
      await runFlow(db, state, "SIMULATOR");
      expect(await db.opsException.count({ where: { kind } })).toBe(before + 1);
      expect(await db.inboundPallet.count({ where: { id: { in: state.palletIds }, availableAt: { not: null } } })).toBe(21);
    }
  }, 300_000);

  it("T11 agrees between the ledger, the inbound records and the screens", async () => {
    expect((await verifyLedger(db)).mismatches).toEqual([]);
    const m = await inboundMeasures(db, new Date(NOW.getTime() + 80 * 24 * HOUR));
    const staged = await db.location.count({ where: { type: "INBOUND_STAGING", balances: { some: {} } } });
    expect(m.staging.occupied).toBe(staged);
    expect(m.awaitingPutaway).toBe(await db.task.count({ where: { type: "PUTAWAY", status: { notIn: ["DONE", "CANCELLED"] } } }));
    // Every received pallet that was accepted and marked available holds available stock or has moved on.
    const stored = await db.inboundPallet.findMany({ where: { availableAt: { not: null }, heldQty: 0 } });
    for (const p of stored.slice(0, 10)) {
      const rows = await db.inventoryBalance.findMany({ where: { lpn: { code: p.lpnCode! } } });
      expect(rows.every((b) => b.status === "AVAILABLE")).toBe(true);
    }
  });
});
