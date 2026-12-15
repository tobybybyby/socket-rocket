/**
 * The guided fulfilment scenarios and the demonstration day. Each step calls the same services as
 * the screens, so every quantity comes from the one ledger. They run on the demonstration copy.
 */
import type { PrismaClient } from "../../generated/prisma/client";
import { newFlow, flowFinished, stepFlow, type FlowState } from "../inbound/flow";
import { atHour, dayKey, inTx, putSetting, raise, refreshOrder, settle, type Ctx } from "./core";
import * as demo from "./demo";
import * as dispatch from "./dispatch";
import * as orders from "./orders";
import { completePacking, setItemCount, weigh } from "./packing";
import { confirmPick } from "./picking";
import { evaluate } from "./replenishment";
import { moveOrderToWave, planWaves, releaseWave } from "./waves";
import { dayScenario, sum } from "./views";

export interface Metrics {
  physical: number;
  available: number;
  reserved: number;
  forward: number;
  reserveUsed: number;
  completed: number;
  linesPicked: number;
  processingMinutes: number | null;
  onTimeDispatch: number | null;
  exceptions: number;
}

export async function metrics(db: PrismaClient): Promise<Metrics> {
  const [balances, open, reserveUsed, sent, picked, exceptions] = await Promise.all([
    db.inventoryBalance.findMany({ where: { location: { type: { not: "VIRTUAL" } } }, include: { location: { select: { type: true } } } }),
    db.allocation.aggregate({ where: { status: "OPEN" }, _sum: { quantity: true } }),
    db.location.count({ where: { type: "RESERVE", balances: { some: {} } } }),
    db.outboundOrder.findMany({ where: { dispatchedAt: { not: null } }, select: { confirmedAt: true, dispatchedAt: true, dueAt: true } }),
    db.allocation.count({ where: { status: "PICKED", lineId: { not: null } } }),
    db.opsException.count({ where: { resolvedAt: null } }),
  ]);
  const reserved = open._sum.quantity ?? 0;
  const done = sent.filter((o) => o.confirmedAt);
  return {
    physical: sum(balances, (b) => b.quantity),
    available: sum(balances.filter((b) => b.status === "AVAILABLE"), (b) => b.quantity) - reserved,
    reserved,
    forward: sum(balances.filter((b) => b.location.type === "PICK_FACE" || b.location.type === "CARTON_LANE"), (b) => b.quantity),
    reserveUsed,
    completed: sent.length,
    linesPicked: picked,
    processingMinutes: done.length ? Math.round(sum(done, (o) => (o.dispatchedAt!.getTime() - o.confirmedAt!.getTime()) / 60_000) / done.length) : null,
    onTimeDispatch: sent.length ? Math.round((sent.filter((o) => o.dispatchedAt! <= o.dueAt).length / sent.length) * 100) : null,
    exceptions,
  };
}

export interface ScenarioState {
  scenario: ScenarioKey;
  index: number;
  clock: number;
  day: string;
  orderNos: string[];
  shipmentNos: string[];
  log: { at: number; stage: string; text: string }[];
  before: Metrics;
  flow?: FlowState;
  note?: Record<string, number>;
}

interface Step {
  stage: string;
  title: string;
  /** Simulated minutes the step takes. */
  minutes: number;
  run: (ctx: Ctx, s: ScenarioState) => Promise<string>;
}

const skuId = async (ctx: Ctx, code: string) => (await ctx.db.sku.findUniqueOrThrow({ where: { code } })).id;

export async function makeOrder(ctx: Ctx, s: ScenarioState, customerCode: string, lines: [string, number][]) {
  const customer = await ctx.db.customer.findUniqueOrThrow({ where: { code: customerCode } });
  const order = await orders.createOrder(
    ctx,
    { customerId: customer.id, day: s.day, lines: await Promise.all(lines.map(async ([code, quantity]) => ({ skuId: await skuId(ctx, code), quantity }))) },
    { confirm: true },
  );
  s.orderNos.push(order.orderNo);
  return `${order.orderNo} for ${customer.name}: ${lines.length} lines.`;
}

export async function reserve(ctx: Ctx, s: ScenarioState) {
  const r = await orders.allocate(ctx, s.orderNos);
  return `${r.lines - r.shortLines} of ${r.lines} lines reserved from the oldest eligible stock. Physical stock is unchanged.`;
}

export async function release(ctx: Ctx, s: ScenarioState) {
  await planWaves(ctx, s.day);
  const wave = `W1-${s.day.replaceAll("-", "")}`;
  for (const orderNo of s.orderNos) await moveOrderToWave(ctx, orderNo, wave);
  const r = await releaseWave(ctx, wave, { allowShort: true });
  return `${wave} released: ${r.released} orders, ${r.tasks} refill tasks.`;
}

export const refill = async (ctx: Ctx) => {
  await evaluate(ctx);
  const n = await demo.runReplenishment(ctx);
  return n ? `${n} refill tasks done: reserve pallet to pick location, remainder returned.` : "Pick locations already cover the demand.";
};

export const pick =
  (methods: string[], label: string) =>
  async (ctx: Ctx, s: ScenarioState) =>
    `${await demo.pickAndRefill(ctx, s.orderNos, methods)} ${label} confirmed by location and product scan.`;

export const pack = async (ctx: Ctx, s: ScenarioState) => {
  const r = await demo.runPacking(ctx, { orderNos: s.orderNos, qcLimit: 0 });
  return `${r.packed} cartons weighed within tolerance, sealed and labelled.`;
};
export const check = async (ctx: Ctx, s: ScenarioState) => `${(await demo.runPacking(ctx, { orderNos: s.orderNos })).checked} handling units passed final QC.`;

export async function trips(ctx: Ctx, s: ScenarioState) {
  await dispatch.planTrips(ctx, `W1-${s.day.replaceAll("-", "")}`);
  const made = await ctx.db.outboundOrder.findMany({ where: { orderNo: { in: s.orderNos } }, include: { shipment: true } });
  s.shipmentNos = [...new Set(made.flatMap((o) => (o.shipment ? [o.shipment.shipmentNo] : [])))];
  const n = await demo.runStaging(ctx);
  return `${s.shipmentNos.length} vehicle trips planned; ${n} units scanned onto their staging lanes.`;
}

export async function load(ctx: Ctx, s: ScenarioState) {
  for (const [i, shipmentNo] of s.shipmentNos.entries()) await demo.runLoading(ctx, shipmentNo, `O${(i % 3) + 1}`, "LOADING");
  return "Vehicle checked in at Gate 3, docked and loaded, last stop first.";
}

export async function close(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const step = demo.ticking(ctx);
  for (const shipmentNo of s.shipmentNos) {
    const short = await ctx.db.outboundLine.count({ where: { outboundOrder: { shipment: { shipmentNo } }, shortQty: { gt: 0 } } });
    await dispatch.verifyLoad(step(short ? crew.supervisor : crew.dispatch), shipmentNo, short ? "Demo: shortage accepted by the supervisor" : undefined);
    await dispatch.sealVehicle(step(crew.dispatch), shipmentNo, `SEAL-${shipmentNo.slice(-6)}`);
    await dispatch.documentShipment(step(crew.dispatch, 120), shipmentNo);
    await dispatch.dispatchShipment(step(crew.dispatch), shipmentNo);
  }
  return `${s.shipmentNos.join(", ")} sealed, documented and out of Gate 3. Stock left the books once.`;
}

export async function deliver(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const step = demo.ticking(ctx);
  for (const shipmentNo of s.shipmentNos) await dispatch.arrive(step(crew.dispatch), shipmentNo);
  const list = await ctx.db.outboundOrder.findMany({ where: { orderNo: { in: s.orderNos } }, include: { customer: true } });
  for (const o of dispatch.stopsOf(list)) {
    await dispatch.confirmDelivery(step(crew.dispatch, 600), o.orderNo, { recipientRef: `${o.customer.code} receiving desk`, signature: "Demo confirmation" });
  }
  return `Arrived (simulated). Proof of delivery recorded for ${list.length} orders; no second stock deduction.`;
}

const step = (stage: string, title: string, minutes: number, run: Step["run"]): Step => ({ stage, title, minutes, run });

const FINISH: Step[] = [
  step("Staging", "Plan trips and stage", 15, trips),
  step("Loading", "Load the vehicle", 45, load),
  step("Dispatch", "Verify, seal and dispatch", 10, close),
  step("Delivery", "Deliver and confirm", 60, deliver),
];

const MIXED: [string, number][] = [
  ["WD-SW1-WH", 240], ["CB-MCB-1P16", 6], ["WD-SK3-WH", 5], ["CB-RCCB-2P40", 2], ["WR-CV15-BK", 2], ["WR-CV25-RD", 1], ["KIT-BSS", 1],
];

const SMALL: [string, number][] = [["CB-MCB-1P16", 4], ["WD-SK3-WH", 3], ["CB-MCB-2P40", 2]];

/** Picks what already stands in the lanes; the rest of each line waits for the refill. */
async function pickReady(ctx: Ctx, s: ScenarioState) {
  return `${await demo.runPicking(ctx, { orderNos: s.orderNos })} picks confirmed. Lines whose stock is still in reserve are waiting.`;
}

async function failWeight(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const unit = await ctx.db.handlingUnit.findFirstOrThrow({ where: { kind: "CARTON", status: "PICKED", order: { orderNo: { in: s.orderNos } } }, include: { items: true } });
  const item = unit.items[0];
  const sku = await ctx.db.sku.findUniqueOrThrow({ where: { id: item.skuId } });
  const packer: Ctx = { ...ctx, userId: crew.packers[0] };
  await setItemCount(packer, unit.code, item.id, item.quantity - 1);
  const r = await weigh(packer, unit.code, { measuredKg: Math.round(((await demo.expectedKg(ctx, unit.id)) - sku.unitWeightKg) * 1000) / 1000 });
  return `${unit.code}: one ${sku.code} is missing, the weight is ${r.result === "PASS" ? "within" : "outside"} tolerance and the carton cannot be sealed.`;
}

async function correct(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const unit = await ctx.db.handlingUnit.findFirstOrThrow({ where: { kind: "CARTON", status: "PICKED", order: { orderNo: { in: s.orderNos } } }, include: { items: true } });
  const packer: Ctx = { ...ctx, userId: crew.packers[0] };
  for (const item of unit.items) await setItemCount(packer, unit.code, item.id, item.quantity);
  const r = await weigh(packer, unit.code, { measuredKg: Math.round((await demo.expectedKg(ctx, unit.id)) * 1.003 * 1000) / 1000 });
  if (r.result === "PASS") await completePacking(packer, unit.code, { sealNo: `S-${unit.code.slice(-6)}`, station: "PACK-1" });
  return `Recounted, corrective pick added and reweighed: ${r.result === "PASS" ? "passed and sealed" : r.result.toLowerCase()}.`;
}

/** The next pick of each order's carton, in the order the belt meets the racks. */
async function nextPicks(ctx: Ctx, s: ScenarioState) {
  const open = await ctx.db.allocation.findMany({
    where: { status: "OPEN", method: "UNIT", line: { outboundOrder: { orderNo: { in: s.orderNos } } }, location: { type: "CARTON_LANE" } },
    include: { location: true, sku: true, line: { include: { outboundOrder: true } } },
    orderBy: { location: { code: "asc" } },
  });
  return s.orderNos.flatMap((no) => open.find((a) => a.line?.outboundOrder.orderNo === no) ?? []);
}

/** One light, one confirmation: the carton at the front moves on to its next station. */
async function station(ctx: Ctx, s: ScenarioState, which: number) {
  const next = await nextPicks(ctx, s);
  const a = next[which % Math.max(1, next.length)];
  if (!a) return "Every line has been confirmed.";
  const crew = await demo.crew(ctx);
  await confirmPick({ ...ctx, userId: crew.pickers[which % crew.pickers.length] }, a.id, { scanLocation: a.location.code, scanSku: a.sku.code, quantity: a.quantity });
  return `${a.line!.outboundOrder.orderNo}: ${a.quantity} × ${a.sku.code} confirmed at ${a.location.code}. The carton continues to its next rack with a pick.`;
}

async function wrongScan(ctx: Ctx, s: ScenarioState) {
  const [a] = await nextPicks(ctx, s);
  if (!a) return "Nothing left to scan.";
  const crew = await demo.crew(ctx);
  try {
    await confirmPick({ ...ctx, userId: crew.pickers[0] }, a.id, { scanLocation: a.location.code, scanSku: "WRONG-ITEM", quantity: a.quantity });
  } catch (e) {
    return `Refused at ${a.location.code}: ${(e as Error).message} The light stays on and the carton waits.`;
  }
  throw new Error("A wrong scan was accepted.");
}

async function cartPick(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const open = await ctx.db.allocation.findMany({
    where: { status: "OPEN", line: { outboundOrder: { orderNo: { in: s.orderNos } } }, location: { type: { in: ["CARTON_LANE", "PICK_FACE"] } } },
    include: { sku: true, location: true },
    orderBy: { id: "asc" },
  });
  const half = open.slice(0, Math.ceil(open.length / 2));
  for (const [i, a] of half.entries()) {
    await confirmPick({ ...ctx, userId: crew.pickers[i % crew.pickers.length], at: new Date(ctx.at.getTime() + i * 60_000) }, a.id, { scanLocation: a.location.code, scanSku: a.sku.code, quantity: a.quantity });
  }
  s.note = { ...s.note, cartLines: half.length };
  return `${half.length} lines picked by cart with manual scans, one customer per carton.`;
}

async function wrongVehicle(ctx: Ctx, s: ScenarioState) {
  const [first, second] = s.shipmentNos;
  const crew = await demo.crew(ctx);
  const officer: Ctx = { ...ctx, userId: crew.dispatch };
  for (const [i, shipmentNo] of [first, second].entries()) {
    await dispatch.gateIn(officer, shipmentNo);
    await dispatch.assignOutboundDock(officer, shipmentNo, `O${i + 1}`);
    await dispatch.dockVehicle(officer, shipmentNo);
  }
  const other = await ctx.db.handlingUnit.findFirstOrThrow({ where: { parentId: null, status: "STAGED", shipment: { shipmentNo: second } } });
  try {
    await dispatch.loadPallet(officer, first, other.code, 1);
    return "The wrong pallet was accepted.";
  } catch (error) {
    return `Scan refused: ${(error as Error).message}`;
  }
}

async function loadRight(ctx: Ctx, s: ScenarioState) {
  const crew = await demo.crew(ctx);
  const officer: Ctx = { ...ctx, userId: crew.dispatch };
  for (const shipmentNo of s.shipmentNos) {
    const shipment = await ctx.db.shipment.findUniqueOrThrow({ where: { shipmentNo }, include: { orders: { include: { customer: true } }, units: { include: { children: true } } } });
    const top = shipment.units.filter((u) => !u.parentId && u.status === "STAGED");
    const stops = dispatch.palletStops(shipment.orders, top);
    top.sort((a, b) => stops.get(b.id)!.last - stops.get(a.id)!.last);
    for (const [i, unit] of top.entries()) await dispatch.loadPallet(officer, shipmentNo, unit.code, i + 1);
    await settle(ctx.db, ctx.at, "INCORRECT_LOADING", shipmentNo, "Correct pallet loaded");
  }
  return "Each pallet loaded onto its own vehicle in stop order.";
}

async function inbound(ctx: Ctx, s: ScenarioState, until: (flow: FlowState) => boolean) {
  const flow = s.flow!;
  flow.clock = Math.max(flow.clock, ctx.at.getTime());
  const from = flow.log.length;
  while (!flowFinished(flow) && !until(flow)) await stepFlow(ctx.db, flow, "SIMULATOR");
  s.clock = Math.max(s.clock, flow.clock);
  return flow.log.slice(from).map((e) => e.text).slice(-3).join(" ") || "Nothing further to do.";
}
const said = (flow: FlowState, text: RegExp) => flow.log.some((e) => text.test(e.text));

const planning = (title: string, input: Parameters<typeof dayScenario>[0]) =>
  step("Planning", title, 60, async () => {
    const r = dayScenario(input);
    return `${input.lines} lines, ${input.staff} direct staff: picking ${r.pickHours.toFixed(1)} h needed against ${r.pickCapacity.toFixed(1)} h, packing ${r.packHours.toFixed(1)} against ${r.packCapacity.toFixed(1)} h, ${r.refills} refill pallets, ${r.trips} of ${r.tripCapacity} vehicle trips, staging ${r.stagingPeak}%, backlog ${r.backlogLines} lines. ${r.onTime ? "Departures met at planning rates." : "Departures at risk."}`;
  });

export const SCENARIOS = {
  A: {
    title: "Normal mixed order",
    about: "Full cartons, loose accessories, coils and one kit, from order to proof of delivery.",
    steps: [
      step("Order", "Store order received", 5, (ctx, s) => makeOrder(ctx, s, "ST-001", MIXED)),
      step("Allocation", "Reserve stock", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Replenishment", "Refill pick locations", 20, refill),
      step("Kitting", "Assemble the kit", 20, async (ctx) => `${await demo.runKitting(ctx)} kit work order verified against its bill of materials and placed in the kit buffer.`),
      step("Picking", "Full cartons to staging route", 10, pick(["CARTON", "PALLET"], "full-carton picks")),
      step("Picking", "Loose items through pick-to-light", 15, pick(["UNIT", "KIT"], "loose-item and kit picks")),
      step("Picking", "Coils from the wire cage", 10, pick(["COIL"], "coil picks")),
      step("Packing", "Pack and weigh", 10, pack),
      step("Quality", "Final QC, routes converge", 10, check),
      ...FINISH,
    ],
  },
  B: {
    title: "Emergency replenishment",
    about: "The lanes hold less than the order; picking waits while a reserve pallet is brought forward.",
    steps: [
      step("Order", "Large loose-item order", 5, (ctx, s) => makeOrder(ctx, s, "ST-002", [["CB-MCB-2P40", 300], ["CB-MCB-1P16", 6]])),
      step("Allocation", "Reserve stock", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Picking", "Pick what the lanes hold", 10, pickReady),
      step("Replenishment", "Emergency refill", 15, refill),
      step("Picking", "Finish the picks", 10, pick(["UNIT", "CARTON"], "remaining picks")),
      step("Packing", "Pack and check", 15, async (ctx, s) => `${await pack(ctx, s)} ${await check(ctx, s)}`),
      ...FINISH,
    ],
  },
  C: {
    title: "Weight discrepancy",
    about: "A component is missing at packing: the weight check fails, a recount and corrective pick follow.",
    steps: [
      step("Order", "Loose-item order", 5, (ctx, s) => makeOrder(ctx, s, "ST-003", SMALL)),
      step("Allocation", "Reserve stock", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Picking", "Refill and pick", 20, async (ctx, s) => `${await refill(ctx)} ${await pick(["UNIT"], "picks")(ctx, s)}`),
      step("Packing", "Weight check fails", 5, failWeight),
      step("Packing", "Recount, correct and reweigh", 10, correct),
      step("Quality", "Final QC", 5, check),
      ...FINISH,
    ],
  },
  H: {
    title: "Pick-and-pass, station by station",
    about: "Cartons stop at each rack with a pick, wait for a valid confirmation and skip the rest.",
    steps: [
      step("Order", "Three store orders", 5, async (ctx, s) => {
        for (const code of ["ST-001", "ST-002", "ST-003"]) await makeOrder(ctx, s, code, [...SMALL, ["WD-SW2-WH", 8], ["CB-MCB-1P20", 5]]);
        return `Three orders, ${(SMALL.length + 2) * 3} lines.`;
      }),
      step("Allocation", "Reserve stock", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Replenishment", "Refill pick locations", 20, refill),
      step("Picking", "First carton starts", 2, (ctx, s) => station(ctx, s, 0)),
      step("Picking", "Second carton starts", 2, (ctx, s) => station(ctx, s, 1)),
      step("Picking", "Third carton starts", 2, (ctx, s) => station(ctx, s, 2)),
      step("Picking", "A wrong scan is refused", 1, wrongScan),
      step("Picking", "Confirm at the station", 2, (ctx, s) => station(ctx, s, 0)),
      step("Picking", "Confirm at the next station", 2, (ctx, s) => station(ctx, s, 1)),
      step("Breakdown", "Conveyor stops", 2, async (ctx) => {
        await putSetting(ctx.db, "conveyorState", "FAULT");
        await raise(ctx, { kind: "CONVEYOR_FAULT", severity: "critical", entity: "CONV-01", href: "/picking/workstation", detail: "Conveyor stopped (simulated). Carry cartons by hand and scan each pick." });
        return "Conveyor fault: lights go out and cartons stay where they are.";
      }),
      step("Breakdown", "Manual pick by hand", 8, (ctx, s) => station(ctx, s, 2)),
      step("Recovery", "Conveyor restarts", 2, async (ctx) => {
        await putSetting(ctx.db, "conveyorState", "RUNNING");
        await settle(ctx.db, ctx.at, "CONVEYOR_FAULT", "CONV-01", "Conveyor restarted");
        return "Conveyor running again; cartons continue from where they stopped.";
      }),
      step("Picking", "Finish the lines", 10, async (ctx, s) => `${await demo.pickAndRefill(ctx, s.orderNos)} remaining lines confirmed.`),
      step("Packing", "Pack and check", 15, async (ctx, s) => `${await pack(ctx, s)} ${await check(ctx, s)}`),
      ...FINISH,
    ],
  },
  D: {
    title: "Conveyor breakdown",
    about: "The conveyor stops during picking; cartons queue, pickers change to carts, then the line restarts.",
    steps: [
      step("Order", "Three store orders", 5, async (ctx, s) => {
        for (const code of ["ST-004", "ST-005", "ST-006"]) await makeOrder(ctx, s, code, [...SMALL, ["WD-SW2-WH", 8], ["CB-MCB-1P20", 5]]);
        return `Three orders, ${(SMALL.length + 2) * 3} lines.`;
      }),
      step("Allocation", "Reserve stock", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Replenishment", "Refill pick locations", 20, refill),
      step("Breakdown", "Conveyor stops", 5, async (ctx) => {
        await putSetting(ctx.db, "conveyorState", "FAULT");
        await raise(ctx, { kind: "CONVEYOR_FAULT", severity: "critical", entity: "CONV-01", href: "/picking/workstation", detail: "Conveyor stopped (simulated). Pick by cart: 6 to 8 cartons, one customer each, manual scans." });
        return "Conveyor fault. Cartons queue; pickers and the supervisor are told. At the assumed cart rate the departure needs one more picker.";
      }),
      step("Breakdown", "Cart picking", 30, cartPick),
      step("Recovery", "Conveyor restarts", 5, async (ctx) => {
        await putSetting(ctx.db, "conveyorState", "RUNNING");
        await settle(ctx.db, ctx.at, "CONVEYOR_FAULT", "CONV-01", "Conveyor restarted");
        return "Conveyor running again after 35 minutes.";
      }),
      step("Picking", "Finish on pick-to-light", 10, async (ctx, s) => {
        const before = s.note?.cartLines ?? 0;
        const n = await demo.pickAndRefill(ctx, s.orderNos);
        return `${n} lines in 10 minutes on the conveyor, against ${before} lines in 30 minutes by cart (scenario timings, not measurements).`;
      }),
      step("Packing", "Pack and check", 15, async (ctx, s) => `${await pack(ctx, s)} ${await check(ctx, s)}`),
      ...FINISH,
    ],
  },
  E: {
    title: "Q4 peak day",
    about: "Full-day aggregate comparison of 4,000 lines with 14 staff against 5,200 lines with 14 and 18.",
    steps: [
      planning("Standard day", { lines: 4000, orders: 200, staff: 14, pickers: 10, packers: 2 }),
      planning("Q4 peak with standard staff", { lines: 5200, orders: 260, staff: 14, pickers: 10, packers: 2 }),
      planning("Q4 peak with 18 staff", { lines: 5200, orders: 260, staff: 18, pickers: 13, packers: 3 }),
    ],
  },
  F: {
    title: "Incorrect loading",
    about: "A pallet for another vehicle is scanned at the dock; it is refused and recorded.",
    steps: [
      step("Order", "Orders for two routes", 5, async (ctx, s) => {
        await makeOrder(ctx, s, "ST-001", SMALL);
        const other = await ctx.db.customer.findFirstOrThrow({ where: { active: true, route: "R2" }, orderBy: { code: "asc" } });
        await makeOrder(ctx, s, other.code, SMALL);
        return "Two orders on different routes.";
      }),
      step("Allocation", "Reserve and release", 10, async (ctx, s) => `${await reserve(ctx, s)} ${await release(ctx, s)}`),
      step("Picking", "Refill and pick", 20, async (ctx, s) => `${await refill(ctx)} ${await pick(["UNIT"], "picks")(ctx, s)}`),
      step("Packing", "Pack and check", 15, async (ctx, s) => `${await pack(ctx, s)} ${await check(ctx, s)}`),
      FINISH[0],
      step("Loading", "Wrong pallet scanned", 10, wrongVehicle),
      step("Loading", "Corrective loading", 30, loadRight),
      FINISH[2],
      FINISH[3],
    ],
  },
  G: {
    title: "Inbound to outbound",
    about: "Two pallets arrive at Gate 2, are stored, and part of them leaves through Gate 3 to a store.",
    steps: [
      step("Inbound", "ASN and Gate 2 arrival", 20, async (ctx, s) => {
        // In the demonstration copy only: free the docks of bookings that would block the arrival.
        await ctx.db.vehicleVisit.updateMany({ where: { status: { notIn: ["GATE_OUT", "REJECTED"] }, pallets: { none: {} } }, data: { status: "GATE_OUT", departedAt: ctx.at, dockReleasedAt: ctx.at } });
        await ctx.db.dockAppointment.updateMany({ where: { status: "BOOKED", startsAt: { lt: new Date(ctx.at.getTime() + 24 * 3_600_000) } }, data: { status: "COMPLETED" } });
        s.flow = newFlow({ supplierCode: "SUP-IMPORT", lines: [{ sku: "CB-ENC-36", pallets: 2 }], dockPreference: "I1", arrivalOffset: -5, plate: "51C-777.21" }, `ASN-SIM-G-${s.day.replaceAll("-", "")}`, ctx.at, new Date(ctx.at.getTime() + 20 * 60_000));
        return inbound(ctx, s, (f) => said(f, /docked|assigned/i));
      }),
      step("Inbound", "Dock and unload", 25, (ctx, s) => inbound(ctx, s, (f) => f.unloaded >= 2)),
      step("Inbound", "Inspect, label and put away", 40, (ctx, s) => inbound(ctx, s, () => false)),
      step("Order", "Store order for the new product", 5, (ctx, s) => makeOrder(ctx, s, "ST-007", [["CB-ENC-36", 120]])),
      step("Allocation", "Reserve, oldest first", 5, reserve),
      step("Waves", "Release the wave", 10, release),
      step("Replenishment", "Refill and pick", 25, async (ctx, s) => `${await refill(ctx)} ${await pick(["UNIT", "PALLET", "CARTON"], "picks")(ctx, s)}`),
      step("Packing", "Pack and check", 20, async (ctx, s) => `${await pack(ctx, s)} ${await check(ctx, s)}`),
      ...FINISH,
    ],
  },
} satisfies Record<string, { title: string; about: string; steps: Step[] }>;

export type ScenarioKey = keyof typeof SCENARIOS;

/** A scenario starts at 07:00 of the demonstration day. */
export async function newScenario(db: PrismaClient, key: ScenarioKey, at: Date): Promise<ScenarioState> {
  const day = dayKey(at);
  return { scenario: key, index: 0, clock: atHour(day, 7).getTime(), day, orderNos: [], shipmentNos: [], log: [], before: await metrics(db) };
}

export const scenarioSteps = (key: ScenarioKey): Step[] => SCENARIOS[key].steps;

/** Runs the next step and moves the simulated clock by its duration. */
export async function runStep(db: PrismaClient, s: ScenarioState) {
  const current = scenarioSteps(s.scenario)[s.index];
  if (!current) return false;
  const crew = await demo.crew({ db, userId: 0, at: new Date(s.clock), origin: "SIMULATOR" });
  const at = new Date(s.clock);
  const ctx: Ctx = { db, userId: crew.supervisor, at, origin: "SIMULATOR" };
  const text = await current.run(ctx, s);
  for (const orderNo of s.orderNos) {
    const o = await db.outboundOrder.findUnique({ where: { orderNo }, select: { id: true, closedAt: true } });
    if (o && !o.closedAt) await inTx(ctx, (tx) => refreshOrder(tx, o.id, at));
  }
  s.log.push({ at: s.clock, stage: current.stage, text: `${current.title}. ${text}` });
  s.clock = Math.max(s.clock, at.getTime() + current.minutes * 60_000);
  s.index++;
  return true;
}

/**
 * A working day in progress at 10:30: wave 1 picked and being staged and loaded, wave 2 released
 * and partly picked. It leaves open work on every screen for a person to continue by hand.
 */
export async function prepareDay(db: PrismaClient, now: Date, count: number, totalLines?: number) {
  const day = dayKey(now);
  const people = await demo.crew({ db, userId: 0, at: now, origin: "SIMULATOR" });
  const as = (hour: number, userId = people.supervisor): Ctx => ({ db, userId, at: atHour(day, hour), origin: "SIMULATOR" });
  const made = await demo.generateOrders(as(5), { day, orders: count, totalLines, seed: Number(day.replaceAll("-", "")) });
  const list = (await db.outboundOrder.findMany({ where: { orderNo: { startsWith: `SO-${day.replaceAll("-", "")}` } }, select: { orderNo: true } })).map((o) => o.orderNo);
  await orders.allocate(as(5.2), list);
  await planWaves(as(5.5), day);
  const [w1, w2] = [`W1-${day.replaceAll("-", "")}`, `W2-${day.replaceAll("-", "")}`];
  await releaseWave(as(6.5), w1, { allowShort: true });
  await demo.runReplenishment(as(6.6));
  await demo.runKitting(as(6.8));
  const inWave = async (code: string) => (await db.outboundOrder.findMany({ where: { wave: { code }, releasedAt: { not: null } }, select: { orderNo: true }, orderBy: { orderNo: "asc" } })).map((o) => o.orderNo);
  const first = await inWave(w1);
  await demo.pickAndRefill(as(7), first);
  await demo.runPacking(as(8.5), { orderNos: first });
  await dispatch.planTrips(as(8.8), w1);
  await demo.runStaging(as(9));
  const shipments = await db.shipment.findMany({ where: { waveCode: w1, units: { some: {} } }, orderBy: { shipmentNo: "asc" } });
  const stops = ["DELIVERED", "IN_TRANSIT", "LOADING"] as const;
  for (const [i, shipment] of shipments.slice(0, stops.length).entries()) await demo.runLoading(as(9.2 + i * 0.3), shipment.shipmentNo, `O${i + 1}`, stops[i]);
  {
    await releaseWave(as(9.5), w2, { allowShort: true }).catch(() => undefined);
    await evaluate(as(9.6));
    await demo.runReplenishment(as(9.6), Math.ceil(count / 20));
    await demo.runKitting(as(9.7));
    const second = await inWave(w2);
    await demo.runPicking(as(9.8), { orderNos: second, share: 0.4 });
    await demo.runPacking(as(10.2), { orderNos: second, limit: Math.ceil(second.length / 4), qcLimit: 6 });
    await evaluate(as(10.4));
  }
  for (const o of await db.outboundOrder.findMany({ where: { closedAt: null }, select: { id: true } })) await refreshOrder(db, o.id, atHour(day, 10.4));
  await db.auditLog.create({ data: { action: "DEMO_DAY", entityType: "Demo", entityId: day, detail: `${made.orders} simulated orders, ${made.lines} lines`, userId: people.supervisor, role: "SHIFT_SUPERVISOR", occurredAt: atHour(day, 10.5) } });
  return { day, ...made, clock: atHour(day, 10.5) };
}
