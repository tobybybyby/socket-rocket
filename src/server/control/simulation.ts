/**
 * The guided inventory and exception demonstration. It works on a copy of the data (prisma/sim.db)
 * and every step goes through the same services, permissions and checks as a person at a screen.
 */
import { cookies } from "next/headers";
import { rtvCapacity, RTV_PLAN } from "../../domain/control";
import type { PrismaClient } from "../../generated/prisma/client";
import { SIM_COOKIE } from "../db";
import { flowFinished, newFlow, stepFlow, type FlowState } from "../inbound/flow";
import * as putaway from "../inbound/putaway";
import * as demo from "../outbound/demo";
import * as flows from "../outbound/scenarios";
import { loadControl, startControlData, withControlData } from "../sim";
import * as adjustments from "./adjustments";
import * as claims from "./claims";
import { audit, raise, type Ctx } from "./core";
import * as counting from "./counting";
import * as equipment from "./equipment";
import * as quarantine from "./quarantine";
import * as returns from "./returns";
import * as rtv from "./rtv";

export const CONTROL_SCENARIO_KEYS = ["A", "B", "C", "D", "E", "F", "G"] as const;
export type ControlKey = (typeof CONTROL_SCENARIO_KEYS)[number];

export interface Figures {
  physical: number;
  available: number;
  held: number;
  vendorReturn: number;
  openExceptions: number;
  equipmentDown: number;
}

export interface ControlState {
  scenario: ControlKey;
  index: number;
  clock: number;
  log: { at: number; stage: string; text: string; href?: string }[];
  refs: Record<string, string>;
  before: Figures;
  now: Figures;
}

export async function figures(db: PrismaClient): Promise<Figures> {
  const [rows, openExceptions, equipmentDown] = await Promise.all([
    db.inventoryBalance.groupBy({ by: ["status"], where: { location: { type: { not: "VIRTUAL" } } }, _sum: { quantity: true } }),
    db.opsException.count({ where: { resolvedAt: null } }),
    db.equipment.count({ where: { status: { in: ["Fault", "Maintenance", "Offline"] } } }),
  ]);
  const of = (status?: string) => rows.filter((r) => !status || r.status === status).reduce((n, r) => n + (r._sum.quantity ?? 0), 0);
  return { physical: of(), available: of("AVAILABLE"), held: of("HOLD"), vendorReturn: of("RTV"), openExceptions, equipmentDown };
}

interface People {
  manager: number;
  supervisor: number;
  controller: number;
  quality: number;
  receiving: number;
  forklift: number;
  forklift2: number;
  picker: number;
  picker2: number;
  packer: number;
  gate: number;
  technician: number;
}

interface Run {
  db: PrismaClient;
  state: ControlState;
  people: People;
  /** The context of one person, a little later each time. */
  by: (who: keyof People, seconds?: number) => Ctx;
}

interface Step {
  stage: string;
  title: string;
  minutes: number;
  run: (r: Run) => Promise<string | { text: string; href: string }>;
}

const step = (stage: string, title: string, minutes: number, run: Step["run"]): Step => ({ stage, title, minutes, run });

async function peopleOf(db: PrismaClient): Promise<People> {
  const users = await db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } });
  const of = (role: string, n = 0) => users.filter((u) => u.role === role)[n].id;
  return {
    manager: of("WAREHOUSE_MANAGER"), supervisor: of("SHIFT_SUPERVISOR"), controller: of("INVENTORY_CONTROLLER"), quality: of("QC_INSPECTOR"),
    receiving: of("RECEIVING_OPERATOR"), forklift: of("FORKLIFT_OPERATOR"), forklift2: of("FORKLIFT_OPERATOR", 1), picker: of("PICKER"), picker2: of("PICKER", 1),
    packer: of("PACKING_VAS_OPERATOR"), gate: of("GATE_OFFICER"), technician: of("MAINTENANCE_TECHNICIAN"),
  };
}

const skuOf = (db: PrismaClient, code: string) => db.sku.findUniqueOrThrow({ where: { code } });

async function putAway(r: Run, lpnCode: string) {
  const task = await r.db.task.findFirstOrThrow({ where: { type: "PUTAWAY", lpnCode, status: { notIn: ["DONE", "CANCELLED"] } } });
  const operator = await r.db.user.findUniqueOrThrow({ where: { id: r.people.forklift } });
  await putaway.assignTask(r.by("supervisor"), task.id, { assigneeCode: operator.code });
  await putaway.acceptTask(r.by("forklift"), task.id);
  await putaway.scanSource(r.by("forklift"), task.id, lpnCode);
  await putaway.pickUp(r.by("forklift", 90), task.id, task.fromCode!);
  await putaway.scanDestination(r.by("forklift", 120), task.id, task.toCode!);
  await putaway.confirmPlacement(r.by("forklift"), task.id);
  return task.toCode!;
}

const openHolds = (r: Run, returnNo: string) =>
  r.db.returnLine.findMany({ where: { returnOrder: { rmaNo: returnNo } } }).then((lines) => r.db.qualityHold.findMany({ where: { closedAt: null, returnLineId: { in: lines.map((l) => l.id) } }, orderBy: { id: "asc" } }));

// ───────────── Vendor side, shared by B and G ─────────────

const VENDOR_STEPS: Step[] = [
  step("Quarantine", "Confirm the supplier defect", 30, async (r) => {
    const holdId = Number(r.state.refs.hold);
    const hold = await r.db.qualityHold.findUniqueOrThrow({ where: { id: holdId } });
    await quarantine.beginInspection(r.by("quality"), holdId);
    await quarantine.decide(r.by("quality", 600), holdId, {
      splits: [{ disposition: "SUPPLIER_DEFECT", quantity: hold.quantity }], checks: [], note: "Defect confirmed on reinspection",
      defectSource: "SUPPLIER_INBOUND", evidence: "Inspection record and photographs of the supplier packaging",
    });
    const item = await r.db.rtvItem.findUniqueOrThrow({ where: { holdId } });
    r.state.refs.item = String(item.id);
    r.state.refs.claim = String(item.claimId);
    const claim = await r.db.supplierClaim.findUniqueOrThrow({ where: { id: item.claimId! } });
    return { text: `${item.quantity} units attributed to the supplier; ${item.code} on claim ${claim.code}.`, href: `/returns/rma/${claim.code}` };
  }),
  step("Transfer", "Move to the vendor-return area", 20, async (r) => {
    const item = await r.db.rtvItem.findUniqueOrThrow({ where: { id: Number(r.state.refs.item) } });
    await rtv.transferToRtv(r.by("supervisor"), item.id, { scan: item.lpnCode, destination: "RTV-01" });
    const c = await rtv.consolidate(r.by("supervisor", 300), item.supplierId);
    return { text: `Scanned into the RTV cell and consolidated on ${c.pallet}. Still warehouse stock, not available.`, href: "/returns/rtv" };
  }),
  step("Claim", "Submit the claim and record the approval", 60, async (r) => {
    const id = Number(r.state.refs.claim);
    await claims.submitClaim(r.by("manager"), id, "");
    await claims.recordResponse(r.by("manager", 1800), id, { response: "Supplier authorised the return (simulated)", supplierRef: "SUP-RA-1001" });
    return "Claim submitted and approved. Nothing was sent outside this system.";
  }),
  step("Collection", "Book and confirm the collection", 30, async (r) => {
    const item = await r.db.rtvItem.findUniqueOrThrow({ where: { id: Number(r.state.refs.item) } });
    await rtv.requestCollections(r.by("supervisor"), item.supplierId);
    const current = await r.db.rtvItem.findUniqueOrThrow({ where: { id: item.id } });
    const collection = await r.db.rtvCollection.findUniqueOrThrow({ where: { id: current.collectionId! } });
    r.state.refs.collection = collection.code;
    await rtv.confirmCollection(r.by("manager"), collection.code, "51D-SIM-RTV");
    return { text: `${collection.code} confirmed for after 16:00, outside both loading waves.`, href: "/returns/rtv" };
  }),
  step("Dispatch", "Stage at L1, load at O1 and dispatch", 60, async (r) => {
    const number = r.state.refs.collection;
    const collection = await r.db.rtvCollection.findUniqueOrThrow({ where: { code: number } });
    const items = await r.db.rtvItem.findMany({ where: { collectionId: collection.id } });
    for (const pallet of new Set(items.map((i) => i.lpnCode))) await rtv.stageCollection(r.by("supervisor", 300), number, pallet);
    await rtv.loadCollection(r.by("supervisor", 900), number, items.reduce((n, i) => n + i.quantity, 0), "CN-SIM-0001");
    await rtv.dispatchCollection(r.by("supervisor", 300), number, "SEAL-RTV-01");
    return "Scanned, counted, documented and dispatched. The stock left the books once; it is not a sale.";
  }),
  step("Settlement", "Record the credit note and close", 60, async (r) => {
    const id = Number(r.state.refs.claim);
    const claim = await r.db.supplierClaim.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    await claims.settleClaim(r.by("manager"), id, { type: "CREDIT", reference: "CN-SUP-0001", amountVnd: claims.claimValue(claim.lines).approved });
    await claims.closeClaim(r.by("manager"), id);
    return { text: `Credit note recorded and ${claim.code} closed. A credit note creates no stock.`, href: `/returns/rma/${claim.code}` };
  }),
];

// ───────────── Scenarios ─────────────

/** A store order of one product, taken through the normal outbound flow to delivery. */
async function deliveredOrder(r: Run, sku: string, quantity: number) {
  const day = demo.today(new Date(r.state.clock));
  const s = { day, orderNos: [] as string[], shipmentNos: [] as string[] } as unknown as Parameters<typeof flows.makeOrder>[1];
  const ctx = r.by("supervisor");
  const customer = await r.db.customer.findFirstOrThrow({ where: { code: { startsWith: "ST-" }, active: true }, orderBy: { code: "asc" } });
  await flows.makeOrder(ctx, s, customer.code, [[sku, quantity]]);
  await flows.reserve(ctx, s);
  await flows.release(ctx, s);
  await flows.refill(ctx);
  await flows.pick(["UNIT", "CARTON"], "units")(ctx, s);
  await flows.pack(ctx, s);
  await flows.check(ctx, s);
  await flows.trips(ctx, s);
  await flows.load(ctx, s);
  await flows.close(ctx, s);
  await flows.deliver(ctx, s);
  return s.orderNos[0];
}

async function inboundFailure(r: Run) {
  const sku = "CB-MCB-1P16";
  const open = await r.db.vehicleVisit.findMany({ where: { status: { notIn: ["GATE_OUT", "REJECTED"] }, pallets: { none: {} } } });
  for (const v of open) await r.db.vehicleVisit.update({ where: { id: v.id }, data: { status: "GATE_OUT", departedAt: new Date(r.state.clock), dockReleasedAt: new Date(r.state.clock) } });
  await r.db.dockAppointment.updateMany({ where: { status: "BOOKED" }, data: { status: "COMPLETED" } });
  const start = new Date(r.state.clock);
  const flow: FlowState = newFlow({ supplierCode: "SUP-IMPORT", lines: [{ sku, pallets: 3 }], dockPreference: "I1", arrivalOffset: -5, plate: "51C-555.05", failPallet: 2 }, `ASN-CTRL-${r.state.scenario}`, start, new Date(r.state.clock + 30 * 60_000));
  while (!flowFinished(flow)) await stepFlow(r.db, flow, "SIMULATOR");
  r.state.clock = Math.max(r.state.clock, flow.clock);
  const hold = await r.db.qualityHold.findFirstOrThrow({ where: { closedAt: null, origin: "INBOUND_QC", skuCode: sku }, orderBy: { id: "desc" } });
  r.state.refs.hold = String(hold.id);
  return { text: `3 pallets received; 2 stored, 1 failed inspection and is locked as ${quarantine.holdNo(hold.id)}.`, href: `/returns/quarantine?hold=${hold.id}` };
}

export const CONTROL_SCENARIOS: Record<ControlKey, { title: string; about: string; steps: Step[] }> = {
  A: {
    title: "Customer return",
    about: "A store returns 10 units: 6 are resellable, 2 repacked and 2 found to be the supplier's defect.",
    steps: [
      step("Delivery", "Deliver a store order", 240, async (r) => {
        r.state.refs.order = await deliveredOrder(r, "WD-SK3-WH", 10);
        return { text: `${r.state.refs.order}: 10 sockets picked, packed, dispatched and accepted.`, href: `/orders/${r.state.refs.order}` };
      }),
      step("Request", "Request and approve the return", 30, async (r) => {
        const order = await r.db.outboundOrder.findUniqueOrThrow({ where: { orderNo: r.state.refs.order }, include: { lines: true } });
        const no = await returns.createReturn(r.by("manager"), { orderNo: order.orderNo, returnType: "AFTER_DELIVERY", reason: "Store reports faulty and crushed units", lines: [{ orderLineId: order.lines[0].id, quantity: 10 }] });
        await returns.approveReturn(r.by("manager", 900), no);
        r.state.refs.return = no;
        return { text: `${no} approved for 10 units. No stock has moved.`, href: `/returns/case/${no}` };
      }),
      step("Return receiving", "Collect and receive at dock I3", 180, async (r) => {
        const no = r.state.refs.return;
        await returns.arrangeCollection(r.by("manager"), no, new Date(r.state.clock + 90 * 60_000), "Demo Carrier");
        await returns.markInTransit(r.by("manager", 3600), no);
        await returns.gateInReturn(r.by("gate", 1800), no, "51C-RET-01");
        const sku = await skuOf(r.db, "WD-SK3-WH");
        await returns.receiveReturn(r.by("receiving", 600), { returnNo: no, scan: sku.code, quantity: 10 });
        await returns.gateOutReturn(r.by("gate", 300), no);
        return { text: "10 units counted in at I3 and placed on hold. Physical stock rose; available stock did not.", href: "/returns/receiving" };
      }),
      step("Inspection", "Inspect and split: 6, 2, 2", 45, async (r) => {
        const [hold] = await openHolds(r, r.state.refs.return);
        await quarantine.beginInspection(r.by("quality"), hold.id);
        await quarantine.decide(r.by("quality", 900), hold.id, {
          splits: [{ disposition: "RESELLABLE", quantity: 6 }, { disposition: "REPACK", quantity: 2 }, { disposition: "SUPPLIER_DEFECT", quantity: 2 }],
          checks: ["product", "quantity", "identification", "packaging", "damage", "components", "condition", "assessment", "evidence"],
          note: "Six as new, two with torn cartons, two with a moulding fault", defectSource: "SUPPLIER_INBOUND", evidence: "Moulding fault photographed on both units",
        });
        return { text: "6 awaiting put-away, 2 to repacking, 2 attributed to the supplier.", href: `/returns/case/${r.state.refs.return}` };
      }),
      step("Restock", "Put away the six resellable units", 20, async (r) => {
        const line = await r.db.returnLine.findFirstOrThrow({ where: { returnOrder: { rmaNo: r.state.refs.return } } });
        const released = await r.db.qualityHold.findFirstOrThrow({ where: { returnLineId: line.id, status: "RELEASED" } });
        const at = await putAway(r, released.lpnCode!);
        return `6 units confirmed at ${at}. Only now are they available.`;
      }),
      step("Rework", "Repack, reinspect and put away two", 40, async (r) => {
        const hold = (await openHolds(r, r.state.refs.return)).find((h) => h.status === "REPACK")!;
        await quarantine.completeRepack(r.by("packer"), hold.id, "Two new cartons and labels");
        await quarantine.beginInspection(r.by("quality"), hold.id);
        await quarantine.decide(r.by("quality", 300), hold.id, {
          splits: [{ disposition: "RESELLABLE", quantity: hold.quantity }],
          checks: ["product", "quantity", "identification", "packaging", "damage", "components", "condition", "assessment", "evidence"],
          note: "Repacked units pass the second inspection",
        });
        const at = await putAway(r, hold.lpnCode!);
        return `Repacked units passed reinspection and are available at ${at}.`;
      }),
      step("Vendor return", "Move the two defective units to RTV", 20, async (r) => {
        const item = await r.db.rtvItem.findFirstOrThrow({ where: { status: "AWAITING_TRANSFER" }, orderBy: { id: "desc" } });
        await rtv.transferToRtv(r.by("supervisor"), item.id, { scan: item.lpnCode, destination: "RTV-01" });
        return { text: `${item.quantity} units in the vendor-return area on claim; the return case is complete.`, href: "/returns/rtv" };
      }),
    ],
  },
  B: {
    title: "Supplier return",
    about: "An inbound pallet fails inspection and travels through quarantine, claim, collection and credit.",
    steps: [step("Receiving", "Receive a delivery with one bad pallet", 180, inboundFailure), ...VENDOR_STEPS],
  },
  C: {
    title: "Vendor-return capacity",
    about: "What a rise in the defect rate from 3% to 5% does to the annex. A planning calculation; no stock moves.",
    steps: [
      step("Baseline", "Current design assumption", 5, async () => {
        const a = rtvCapacity(RTV_PLAN);
        return { text: `3% defects, 30 days: ${a.requiredM2.toFixed(1)} m² of 90 m², ${a.utilisationPct.toFixed(2)}% used.`, href: "/returns/analytics?view=capacity" };
      }),
      step("Disturbance", "Defect rate rises to 5%", 5, async (r) => {
        const b = rtvCapacity({ ...RTV_PLAN, defectPct: 5 });
        await raise(r.by("supervisor"), { kind: "RTV_CAPACITY", severity: "high", entity: "Planning 5%", href: "/returns/analytics?view=capacity", detail: `Planning calculation: ${b.utilisationPct.toFixed(1)}% of the annex would be needed (${b.shortageM2.toFixed(1)} m² short).` });
        return `${b.requiredM2.toFixed(1)} m² needed: ${b.utilisationPct.toFixed(1)}%, ${b.shortageM2.toFixed(1)} m² short. Warning raised.`;
      }),
      step("Response", "Shorten the collection interval to 15 days", 5, async (r) => {
        const d = rtvCapacity({ ...RTV_PLAN, defectPct: 5, days: 15 });
        await r.db.opsException.updateMany({ where: { kind: "RTV_CAPACITY", resolvedAt: null }, data: { resolvedAt: new Date(r.state.clock), status: "RESOLVED", resolution: "15-day collection in the planning scenario" } });
        return `${d.requiredM2.toFixed(2)} m² needed: ${d.utilisationPct.toFixed(1)}%, back inside the annex. Not a measured result.`;
      }),
    ],
  },
  D: {
    title: "Inventory discrepancy",
    about: "Four units are missing from a location: shortage report, blind count, recount, approval and adjustment.",
    steps: [
      step("Report", "A picker reports a shortage", 10, async (r) => {
        const b = await r.db.inventoryBalance.findFirstOrThrow({ where: { status: "AVAILABLE", quantity: { gte: 100 }, location: { type: { in: ["CARTON_LANE", "RESERVE"] } } }, include: { location: true, sku: true }, orderBy: [{ quantity: "asc" }, { id: "asc" }] });
        r.state.refs.location = b.location.code;
        r.state.refs.sku = b.sku.code;
        r.state.refs.system = String((await r.db.inventoryBalance.aggregate({ where: { locationId: b.locationId, skuId: b.skuId }, _sum: { quantity: true } }))._sum.quantity);
        await raise({ ...r.by("picker"), db: r.db }, { kind: "PICK_SHORTAGE", severity: "high", entity: b.location.code, skuCode: b.sku.code, locationCode: b.location.code, href: "/picking/exceptions", detail: `${b.sku.code}: fewer units than recorded. Count the location.` });
        const e = await r.db.opsException.findFirstOrThrow({ where: { kind: "PICK_SHORTAGE", entity: b.location.code, resolvedAt: null } });
        r.state.refs.exception = String(e.id);
        return { text: `${b.sku.code} at ${b.location.code}: the record says ${r.state.refs.system}. Nothing is changed by a report.`, href: `/exceptions?id=${e.id}` };
      }),
      step("Count request", "Raise a blind count from the exception", 10, async (r) => {
        r.state.refs.count = await counting.countFromException(r.by("controller"), Number(r.state.refs.exception), r.people.picker2);
        return { text: `${r.state.refs.count} released to a counter who is not shown the expected quantity.`, href: `/control/counts/${r.state.refs.count}` };
      }),
      step("First count", "Count four short", 15, async (r) => {
        await countShort(r, r.state.refs.count, "picker2");
        return "The counter enters what is there. The record is unchanged.";
      }),
      step("Recount", "A second person confirms", 20, async (r) => {
        const next = await counting.requestRecount(r.by("controller"), r.state.refs.count, r.people.forklift2);
        r.state.refs.recount = next;
        await countShort(r, next, "forklift2");
        return { text: `${next} finds the same difference.`, href: `/control/counts/${next}` };
      }),
      step("Investigation", "Investigate and request the adjustment", 30, async (r) => {
        await counting.recordInvestigation(r.by("controller"), r.state.refs.recount, "Stock loss", "No movement or damage report explains the difference");
        const [code] = await adjustments.adjustFromCount(r.by("controller", 600), r.state.refs.recount, "Confirmed shortage after two counts", "Two blind counts and the movement history");
        r.state.refs.adjustment = code;
        return { text: `${code} waits for approval. Stock is still ${r.state.refs.system}.`, href: "/control/approval" };
      }),
      step("Approval", "Approve, post and close the exception", 15, async (r) => {
        await adjustments.approveAdjustment(r.by("supervisor"), r.state.refs.adjustment);
        return { text: `${r.state.refs.adjustment} posted once by a different person; the shortage exception is closed.`, href: "/control/history" };
      }),
    ],
  },
  E: {
    title: "Conveyor breakdown",
    about: "The picking conveyor stops; work continues by cart while it is repaired.",
    steps: [
      step("Normal", "Release loose-item orders", 30, async (r) => {
        const day = demo.today(new Date(r.state.clock));
        const s = { day, orderNos: [] as string[] } as unknown as Parameters<typeof flows.makeOrder>[1];
        const customers = await r.db.customer.findMany({ where: { code: { startsWith: "ST-" }, active: true }, orderBy: { code: "asc" }, take: 6 });
        for (const c of customers) await flows.makeOrder(r.by("supervisor"), s, c.code, [["CB-MCB-1P16", 4], ["WD-SK3-WH", 3], ["CB-MCB-2P40", 2]]);
        await flows.reserve(r.by("supervisor"), s);
        await flows.release(r.by("supervisor"), s);
        await flows.refill(r.by("supervisor"));
        r.state.refs.orders = s.orderNos.join(",");
        await demo.runPicking(r.by("picker"), { orderNos: s.orderNos, share: 0.3 });
        await equipment.sendCommand(r.by("supervisor"), { deviceCode: "CONV-01", command: "MOVE_CARTONS", correlationId: `sim-e-${r.state.clock}` });
        return { text: `${s.orderNos.length} orders on the line, about a third of the lines picked.`, href: "/equipment/conveyor" };
      }),
      step("Breakdown", "The conveyor fails", 10, async (r) => {
        await equipment.setConveyor(r.by("supervisor"), "FAULT");
        const open = await r.db.allocation.count({ where: { status: "OPEN", line: { outboundOrder: { orderNo: { in: r.state.refs.orders.split(",") } } } } });
        return { text: `Movement paused, cartons kept where they are, exception and downtime recorded. ${open} pick lines affected.`, href: "/equipment/conveyor" };
      }),
      step("Manual fallback", "Pick by cart with scans", 40, async (r) => {
        await equipment.setConveyor(r.by("supervisor"), "MANUAL");
        const n = await demo.runPicking(r.by("picker"), { orderNos: r.state.refs.orders.split(","), share: 0.6 });
        return `${n} more lines confirmed by manual location and product scans.`;
      }),
      step("Repair", "Work order and return to service", 90, async (r) => {
        const wo = await equipment.createWorkOrder(r.by("technician"), { deviceCode: "CONV-01", category: "CORRECTIVE", condition: "Drive belt stopped", priority: "High" });
        await equipment.startWork(r.by("technician", 600), wo);
        await equipment.completeWork(r.by("technician", 3600), wo, "Belt tension reset and test run");
        await equipment.approveReturnToService(r.by("supervisor", 600), wo);
        return { text: `${wo}: completed by the technician, released by the supervisor.`, href: "/equipment/maintenance" };
      }),
      step("Recovery", "Restart and reconcile", 30, async (r) => {
        await equipment.setConveyor(r.by("supervisor"), "RUNNING");
        await demo.runPicking(r.by("picker"), { orderNos: r.state.refs.orders.split(",") });
        const left = await r.db.allocation.count({ where: { status: "OPEN", line: { outboundOrder: { orderNo: { in: r.state.refs.orders.split(",") } } } } });
        return { text: `Conveyor running; remaining lines picked, ${left} open, none picked twice.`, href: "/equipment/downtime" };
      }),
    ],
  },
  F: {
    title: "Reach truck unavailable",
    about: "Two reach trucks work and one is spare. One fails and the spare takes over.",
    steps: [
      step("Normal", "Two trucks in use, one spare", 10, async (r) => {
        // The relief driver is a cross-trained member of the direct headcount: one picker moves to the truck.
        const picker = await r.db.user.findFirst({ where: { role: "PICKER", onShift: true, id: { notIn: [r.people.picker, r.people.picker2] } }, orderBy: { code: "desc" } });
        if (picker) await r.db.user.update({ where: { id: picker.id }, data: { onShift: false } });
        await r.db.user.update({ where: { id: r.people.forklift2 }, data: { onShift: true } });
        await equipment.assignEquipment(r.by("supervisor"), "RT-1", r.people.forklift);
        await equipment.assignEquipment(r.by("supervisor"), "RT-2", r.people.forklift2);
        return { text: "A cross-trained colleague covers as relief driver, within the same headcount. RT-1 and RT-2 are assigned; RT-3 is the spare.", href: "/equipment" };
      }),
      step("Fault", "RT-1 reports a fault", 10, async (r) => {
        await equipment.reportFault(r.by("forklift"), "RT-1", "Mast hydraulics leaking");
        return { text: "RT-1 is unavailable, downtime has started and an exception is open. It cannot be assigned.", href: "/exceptions" };
      }),
      step("Response", "Assign the spare", 10, async (r) => {
        await equipment.assignEquipment(r.by("supervisor"), "RT-1", null).catch(() => undefined);
        await equipment.changeStatus(r.by("supervisor"), "RT-3", "Available");
        await equipment.assignEquipment(r.by("supervisor"), "RT-3", r.people.forklift);
        return { text: "The operator moves to RT-3; put-away and replenishment continue with two trucks.", href: "/equipment" };
      }),
      step("Repair", "Repair and approve RT-1", 180, async (r) => {
        const wo = await equipment.createWorkOrder(r.by("technician"), { deviceCode: "RT-1", category: "CORRECTIVE", condition: "Hydraulic seal replacement", priority: "High" });
        await equipment.startWork(r.by("technician", 900), wo);
        await equipment.completeWork(r.by("technician", 7200), wo, "Seal replaced and mast tested");
        await equipment.approveReturnToService(r.by("supervisor", 600), wo);
        return { text: `${wo} closed. RT-1 is the spare until it is assigned again.`, href: "/equipment/downtime" };
      }),
    ],
  },
  G: {
    title: "Closed-loop journey",
    about: "Supplier to warehouse, failed inspection, claim, collection and resolution, traceable end to end.",
    steps: [
      step("Receiving", "Supplier delivery and inspection", 180, inboundFailure),
      ...VENDOR_STEPS,
      step("Trace", "Open the product journey", 5, async (r) => {
        const item = await r.db.rtvItem.findUniqueOrThrow({ where: { id: Number(r.state.refs.item) } });
        const sku = await r.db.sku.findUniqueOrThrow({ where: { id: item.skuId } });
        return { text: "Every movement from receipt to vendor dispatch is in the ledger.", href: `/journey?q=${sku.code}` };
      }),
    ],
  },
};

async function countShort(r: Run, countNo: string, who: "picker2" | "forklift2") {
  await counting.startCount(r.by(who), countNo);
  const lines = await r.db.cycleCountLine.findMany({ where: { cycleCount: { countNo } }, include: { sku: true } });
  await counting.submitCount(
    r.by(who, 180), countNo,
    lines.map((l) => ({ lineId: l.id, scan: l.sku.code, counted: l.sku.code === r.state.refs.sku ? l.systemQty - 4 : l.systemQty })),
  );
}

export const loadControlSim = () => loadControl<ControlState>();

const save = (db: PrismaClient, state: ControlState) =>
  db.$transaction([
    ...[["ctrlsim", JSON.stringify(state)], ["simClock", new Date(state.clock).toISOString()]].map(([key, value]) =>
      db.systemMeta.upsert({ where: { key }, create: { key, value }, update: { value } }),
    ),
  ]);

/** Sets the demonstration up without touching the browser; used by the screen and by tests. */
export async function prepareControlSim(db: PrismaClient, scenario: ControlKey) {
  const now = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const state: ControlState = { scenario, index: 0, clock: new Date(`${now}T08:00:00+07:00`).getTime() + 86_400_000, log: [], refs: {}, before: await figures(db), now: await figures(db) };
  await save(db, state);
  return state;
}

export async function runControlStep(db: PrismaClient, state: ControlState) {
  const current = CONTROL_SCENARIOS[state.scenario].steps[state.index];
  if (!current) return false;
  const people = await peopleOf(db);
  let at = state.clock;
  const run: Run = { db, state, people, by: (who, seconds = 30) => ({ db, userId: people[who], at: new Date((at += seconds * 1000)), origin: "SIMULATOR" }) };
  const result = await current.run(run);
  const { text, href } = typeof result === "string" ? { text: result, href: undefined } : result;
  state.log.push({ at: state.clock, stage: current.stage, text: `${current.title}. ${text}`, href });
  state.clock = Math.max(state.clock, at) + current.minutes * 60_000;
  state.index++;
  state.now = await figures(db);
  await audit(db, { id: people.supervisor, role: "SHIFT_SUPERVISOR" }, new Date(state.clock), { action: "DEMO_STEP", entityType: "Simulation", entityId: state.scenario, detail: current.title });
  await save(db, state);
  return true;
}

export async function startControlSim(scenario: ControlKey) {
  await startControlData(async (db) => {
    await prepareControlSim(db, scenario);
  });
  (await cookies()).set(SIM_COOKIE, "1", { httpOnly: true, sameSite: "lax", path: "/" });
}

export async function stepControlSim(mode: "next" | "stage" | "all") {
  const state = await loadControlSim();
  if (!state) return "Start a scenario first.";
  return withControlData(async (db) => {
    const steps = CONTROL_SCENARIOS[state.scenario].steps;
    const stage = steps[state.index]?.stage;
    while (await runControlStep(db, state)) {
      if (mode === "next" || (mode === "stage" && steps[state.index]?.stage !== stage)) break;
    }
    return state.log.at(-1)?.text ?? "The demonstration is complete.";
  });
}

export async function resetControlSim() {
  const state = await loadControlSim();
  if (state) await startControlData(async (db) => void (await prepareControlSim(db, state.scenario)));
}

export async function exitControlSim() {
  (await cookies()).delete(SIM_COOKIE);
}
