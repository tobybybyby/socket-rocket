"use server";

/** One entry point for every outbound form. The operator and the time never come from the form. */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { RuleViolation } from "../../domain/errors";
import { QC_RESULTS, type QcResult } from "../../domain/outbound";
import { appNow, getDb, inSimulation } from "../db";
import { requireUser } from "../session";
import type { ActionState } from "../actions";
import type { Ctx } from "./core";
import { actor, dayKey, putSetting, raise, settle } from "./core";
import * as demo from "./demo";
import * as dispatch from "./dispatch";
import * as kitting from "./kitting";
import * as orders from "./orders";
import * as packing from "./packing";
import * as picking from "./picking";
import * as replen from "./replenishment";
import * as waves from "./waves";

async function run(ctx: Ctx, formData: FormData): Promise<string | { to: string }> {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const num = (name: string) => {
    const value = Number(text(name));
    if (text(name) === "" || !Number.isFinite(value)) throw new RuleViolation("NUMBER", `Enter a number for ${name}.`);
    return value;
  };
  const list = (name: string) => formData.getAll(name).map(String).filter(Boolean);

  switch (text("op").slice(2)) {
    case "createOrder": {
      const lines = list("sku").map((code, i) => ({ code, quantity: Number(formData.getAll("qty")[i]) }));
      const skus = await ctx.db.sku.findMany({ where: { code: { in: lines.map((l) => l.code.toUpperCase()) } } });
      const order = await orders.createOrder(ctx, {
        customerId: num("customerId"), day: text("day"), priority: num("priority"), timeWindow: text("window"), specialHandling: text("handling"),
        lines: lines.map((l) => ({
          skuId: skus.find((s) => s.code === l.code.toUpperCase())?.id ?? raiseUnknown(l.code),
          quantity: l.quantity,
        })),
      });
      return { to: `/orders/${order.orderNo}` };
    }
    case "editOrder": {
      const ids = list("skuId").map(Number);
      const quantities = formData.getAll("qty").map(Number);
      await orders.editOrder(ctx, text("orderNo"), ids.map((skuId, i) => ({ skuId, quantity: quantities[i] })).filter((l) => l.quantity > 0));
      return "Order changed. Allocate it again.";
    }
    case "confirmOrder":
      await orders.confirmOrder(ctx, text("orderNo"));
      return "Order confirmed.";
    case "cancelOrder":
      await orders.cancelOrder(ctx, text("orderNo"), text("reason"));
      return "Order cancelled; reserved and picked stock was returned.";
    case "holdOrder":
      await orders.holdOrder(ctx, text("orderNo"), text("resume") ? null : text("reason"));
      return text("resume") ? "Order resumed." : "Order on hold.";
    case "allocate": {
      let which = list("orderNo");
      if (!which.length) {
        which = (await ctx.db.outboundOrder.findMany({ where: { confirmedAt: { not: null }, dispatchedAt: null, stage: { in: ["CONFIRMED", "PENDING_ALLOCATION", "PARTIALLY_ALLOCATED"] } }, select: { orderNo: true } })).map((o) => o.orderNo);
      }
      if (!which.length) return "Nothing is waiting for allocation.";
      const r = await orders.allocate(ctx, which);
      return `${r.orders} orders allocated; ${r.shortLines} of ${r.lines} lines short.`;
    }
    case "deallocate":
      await orders.deallocate(ctx, text("orderNo"));
      return "Reservations released.";
    case "importCsv": {
      const file = formData.get("file");
      if (!(file instanceof File) || !file.size) throw new RuleViolation("CSV", "Choose a CSV file.");
      if (file.size > 1_000_000) throw new RuleViolation("CSV", "The file is larger than 1 MB.");
      const created = await orders.importOrders(ctx, await file.text());
      return `${created.length} orders imported.`;
    }
    case "generate": {
      const count = num("orders");
      if (count < 1 || count > 300) throw new RuleViolation("QUANTITY", "Generate 1 to 300 orders at a time.");
      const r = await demo.generateOrders(ctx, { day: text("day") || dayKey(ctx.at), orders: count, seed: Math.floor(ctx.at.getTime() / 1000) });
      return `${r.orders} simulated orders with ${r.lines} lines created.`;
    }

    case "planWaves":
      return `${await waves.planWaves(ctx, text("day"))} orders planned into waves.`;
    case "moveOrder":
      await waves.moveOrderToWave(ctx, text("orderNo"), text("wave") || null, text("urgent") === "on");
      return text("wave") ? `Order moved to ${text("wave")}.` : "Order removed from the wave.";
    case "release": {
      const r = await waves.releaseWave(ctx, text("wave"), { allowShort: text("allowShort") === "on" });
      return `${r.released} orders released, ${r.held} held back, ${r.tasks} refill tasks.`;
    }
    case "waveState":
      await waves.setWaveState(ctx, text("wave"), text("action") as "pause" | "resume" | "close");
      return `Wave ${text("action")}d.`;
    case "assignWorkers":
      return `${await waves.assignWorkers(ctx, text("wave"), list("userId").map(Number))} pick tasks shared.`;
    case "planTrips":
      return `${await dispatch.planTrips(ctx, text("wave"))} vehicle trips planned.`;

    case "evaluate":
      return `${await replen.evaluate(ctx)} refill tasks created.`;
    case "emergency": {
      const made = await replen.evaluate(ctx, { skuIds: [num("skuId")], emergency: true });
      return made ? "Emergency refill raised." : "No refill possible: a task is open, the location is full or reserve has no free pallet.";
    }
    case "replenStep":
      return replen.advanceReplenishment(ctx, num("id"), { scan: text("scan"), equipmentCode: text("equipment") || undefined, assigneeId: Number(text("assigneeId")) || undefined });
    case "replenCancel":
      await replen.cancelReplenishment(ctx, num("id"), text("reason") || "Cancelled by the supervisor");
      return "Task cancelled.";
    case "laneLimits": {
      const user = await actor(ctx, "outbound.supervise");
      const min = num("min");
      const max = num("max");
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || min >= max || max > 500) throw new RuleViolation("LIMITS", "The minimum must be below the maximum.");
      const location = await ctx.db.location.update({ where: { code: text("code") }, data: { minCartons: min, maxCartons: max } });
      await ctx.db.auditLog.create({ data: { action: "PICK_LIMITS", entityType: "Location", entityId: location.code, detail: `min ${min}, max ${max} cartons`, userId: user.id, role: user.role, occurredAt: ctx.at } });
      return `${location.code} refills at ${min} and holds ${max} cartons.`;
    }

    case "pick": {
      const r = await picking.confirmPick(ctx, num("id"), { scanLocation: text("scanLocation"), scanSku: text("scanSku"), quantity: num("quantity") });
      return r.message;
    }
    case "pausePick":
      await picking.pauseTask(ctx, num("id"), text("paused") === "1");
      return text("paused") === "1" ? "Task paused." : "Task resumed.";
    case "shortage":
      return picking.reportShortage(ctx, num("id"), num("found"));
    case "damage":
      await picking.reportProblem(ctx, num("id"), "PICK_DAMAGE", text("note"));
      return "Damage reported. The task waits for a supervisor or inspector.";
    case "supervisor":
      await picking.reportProblem(ctx, num("id"), "SUPERVISOR_REQUEST", text("note"));
      return "Supervisor requested.";
    case "quarantinePick":
      await picking.quarantineAtPick(ctx, num("id"), num("quantity"), text("origin"));
      return "Moved to quarantine; replacement stock reserved.";
    case "resolve": {
      const user = await actor(ctx, "outbound.supervise");
      if (text("note").length < 5) throw new RuleViolation("REASON_REQUIRED", "Say how it was resolved (at least 5 characters).");
      const e = await ctx.db.opsException.update({ where: { id: num("id") }, data: { resolvedAt: ctx.at, resolution: text("note"), status: "RESOLVED" } });
      await ctx.db.auditLog.create({ data: { action: "EXCEPTION_RESOLVE", entityType: "Exception", entityId: e.entity, reason: text("note"), userId: user.id, role: user.role, occurredAt: ctx.at } });
      return "Exception closed.";
    }
    case "conveyor": {
      await actor(ctx, "outbound.supervise", "inventory.pick");
      const fault = text("state") === "FAULT";
      await putSetting(ctx.db, "conveyorState", fault ? "FAULT" : "RUNNING");
      if (fault) {
        await raise(ctx, { kind: "CONVEYOR_FAULT", severity: "critical", entity: "CONV-01", href: "/picking/workstation", detail: "Conveyor stopped (simulated). Pick by cart: 6 to 8 cartons, one customer each, manual scans." });
      } else await settle(ctx.db, ctx.at, "CONVEYOR_FAULT", "CONV-01", "Conveyor restarted");
      return fault ? "Conveyor fault recorded. Cart picking is active." : "Conveyor restarted.";
    }

    case "count": {
      await packing.setItemCount(ctx, text("unit"), num("itemId"), num("count"));
      return "Count recorded.";
    }
    case "weigh": {
      const r = await packing.weigh(ctx, text("unit"), { measuredKg: num("kg"), manualReason: text("manualReason") });
      if (r.result === "MANUAL") return "A product weight is missing: give a manual verification reason and weigh again.";
      return r.result === "PASS" ? "Weight within tolerance." : "Weight outside tolerance. Recount the carton.";
    }
    case "pack":
      await packing.completePacking(ctx, text("unit"), { sealNo: text("sealNo"), station: text("station") });
      return "Carton sealed and labelled.";
    case "qc": {
      const result = text("result") as QcResult;
      if (!(result in QC_RESULTS)) throw new RuleViolation("QC", "Choose an outcome.");
      await packing.finalQc(ctx, text("unit"), result, { note: text("note"), origin: text("origin") });
      return `${text("unit")}: ${QC_RESULTS[result]}.`;
    }
    case "qcWhole":
      return `${await packing.passWholeUnits(ctx, text("orderNo"))} units passed.`;

    case "kitCreate":
      return `${await kitting.createWorkOrder(ctx, { kitSkuId: num("kitSkuId"), quantity: num("quantity"), orderNo: text("orderNo") || undefined })} created.`;
    case "kitRelease":
      await kitting.releaseWorkOrder(ctx, text("code"), text("station") || "KIT-1");
      return "Components reserved.";
    case "kitPick":
      await kitting.pickComponents(ctx, text("code"));
      return "Components at the bench.";
    case "kitScan":
      return (await kitting.scanComponent(ctx, text("code"), text("scan"))) ? "All components verified." : "Component verified.";
    case "kitAssemble": {
      const r = await kitting.assemble(ctx, text("code"), num("kg"));
      return r.ok ? "Kit assembled and placed in the kit buffer." : `Weight does not match ${r.expected.toFixed(2)} kg. Check the contents.`;
    }
    case "kitDisassemble": {
      const lost = list("lostSku").map((id, i) => ({ skuId: Number(id), quantity: Number(formData.getAll("lostQty")[i]) || 0 }));
      await kitting.disassemble(ctx, text("code"), { quantity: num("quantity"), lost, reason: text("reason") });
      return "Kit taken apart; recovered components are back in stock.";
    }
    case "bom": {
      const user = await actor(ctx, "master.manage");
      const id = num("id");
      const quantity = num("quantity");
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new RuleViolation("QUANTITY", "A component quantity is 1 to 100.");
      const part = await ctx.db.kitComponent.update({ where: { id }, data: { quantity }, include: { kit: true, component: true } });
      const parts = await kitting.bom(ctx.db, part.kitSkuId);
      const weight = Math.round((parts.reduce((n, p) => n + p.component.unitWeightKg * p.quantity, 0) + 0.12) * 1000) / 1000;
      await ctx.db.kitSpec.update({ where: { skuId: part.kitSkuId }, data: { expectedWeightKg: weight, version: { increment: 1 } } });
      await ctx.db.sku.update({ where: { id: part.kitSkuId }, data: { unitWeightKg: weight } });
      await ctx.db.auditLog.create({ data: { action: "BOM_CHANGE", entityType: "Kit", entityId: part.kit.code, quantity, detail: part.component.code, userId: user.id, role: user.role, occurredAt: ctx.at } });
      return "Bill of materials changed; a new version is active.";
    }

    case "stage":
      await dispatch.stageUnit(ctx, text("unit"), text("position"));
      return `${text("unit")} staged on ${text("position").toUpperCase()}.`;
    case "gateIn":
      await dispatch.gateIn(ctx, text("shipment"), text("driver") || undefined);
      return "Vehicle checked in at Gate 3.";
    case "assignDock":
      await dispatch.assignOutboundDock(ctx, text("shipment"), text("dock"));
      return `Dock ${text("dock")} assigned.`;
    case "dock":
      await dispatch.dockVehicle(ctx, text("shipment"));
      return "Vehicle docked.";
    case "load":
      await dispatch.loadPallet(ctx, text("shipment"), text("scan"), num("position"), text("reason"));
      return "Pallet loaded.";
    case "verify":
      await dispatch.verifyLoad(ctx, text("shipment"), text("reason"));
      return "Load verified.";
    case "seal":
      await dispatch.sealVehicle(ctx, text("shipment"), text("sealNo"));
      return "Vehicle sealed.";
    case "documents":
      await dispatch.documentShipment(ctx, text("shipment"));
      return "Documents completed.";
    case "dispatch":
      await dispatch.dispatchShipment(ctx, text("shipment"));
      return "Vehicle dispatched. Stock removed once.";
    case "arrive":
      await dispatch.arrive(ctx, text("shipment"));
      return "Arrival recorded (simulated).";
    case "failed":
      await dispatch.deliveryFailed(ctx, text("orderNo"), text("reason"));
      return "Failed delivery recorded.";
    case "pod": {
      const rejected = list("lineId").map((id, i) => ({ lineId: Number(id), quantity: Number(formData.getAll("rejected")[i]) || 0 }));
      const r = await dispatch.confirmDelivery(ctx, text("orderNo"), { recipientRef: text("recipient"), signature: text("signature"), remarks: text("remarks"), rejected });
      return r.rma ? `Delivery recorded. ${r.rma} waits for the rejected goods.` : "Delivery confirmed; order closed.";
    }
    default:
      throw new RuleViolation("UNKNOWN", "Unknown operation.");
  }
}

function raiseUnknown(code: string): never {
  throw new RuleViolation("NOT_FOUND", `There is no product ${code}.`);
}

export async function outboundAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  let result: string | { to: string };
  try {
    const ctx: Ctx = { db: await getDb(), userId: user.id, at: await appNow(), origin: (await inSimulation()) ? "SIMULATOR" : "RECORDED" };
    result = await run(ctx, formData);
  } catch (error) {
    if (error instanceof RuleViolation) return { ok: false, message: error.message };
    console.error(error);
    return { ok: false, message: "That did not work. Nothing was changed by this step." };
  }
  revalidatePath("/", "layout");
  if (typeof result !== "string") redirect(result.to);
  return { ok: true, message: result };
}
