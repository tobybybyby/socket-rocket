"use server";

/** One entry point for every Phase 5 form. The operator and the time never come from the form. */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Disposition, EquipmentStatus, CountType, AdjustmentType, StaffProfile } from "../../domain/control";
import { DISPOSITIONS } from "../../domain/control";
import { RuleViolation } from "../../domain/errors";
import type { ActionState } from "../actions";
import { appNow, getDb, inSimulation } from "../db";
import type { Ctx } from "../inbound/core";
import { requireUser } from "../session";
import * as adjustments from "./adjustments";
import * as carry from "./carryover";
import * as claims from "./claims";
import * as counting from "./counting";
import * as equipment from "./equipment";
import * as exceptions from "./exception-centre";
import * as quarantine from "./quarantine";
import * as returns from "./returns";
import * as rtv from "./rtv";
import * as sim from "./simulation";

async function photo(ctx: Ctx, formData: FormData, entityType: string, entityId: string) {
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new RuleViolation("PHOTO", "Attach a JPEG, PNG or WebP image.");
  if (file.size > 4 * 1024 * 1024) throw new RuleViolation("PHOTO", "The photo is larger than 4 MB.");
  await ctx.db.attachment.create({
    data: { entityType, entityId, name: file.name.slice(0, 120), mime: file.type, data: Buffer.from(await file.arrayBuffer()), createdAt: ctx.at, userId: ctx.userId },
  });
}

async function run(ctx: Ctx, formData: FormData): Promise<string | { to: string }> {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const list = (name: string) => formData.getAll(name).map(String);
  const num = (name: string) => {
    const value = Number(text(name));
    if (text(name) === "" || !Number.isFinite(value)) throw new RuleViolation("NUMBER", "Enter every number that is asked for.");
    return value;
  };
  const optional = (name: string) => (text(name) ? num(name) : undefined);
  const time = (name: string) => {
    const at = new Date(`${text(name)}:00+07:00`);
    if (Number.isNaN(at.getTime())) throw new RuleViolation("TIME", "Enter a date and time.");
    return at;
  };
  /** Fields named prefix_<id>. */
  const byId = (prefix: string) =>
    Object.fromEntries([...formData.keys()].filter((k) => k.startsWith(`${prefix}_`)).map((k) => [Number(k.slice(prefix.length + 1)), num(k)]));

  switch (text("op").slice(2)) {
    // ── Customer returns ──
    case "createReturn": {
      const no = await returns.createReturn(ctx, {
        orderNo: text("orderNo"), returnType: text("returnType"), reason: text("reason"), carrierName: text("carrier"),
        expectedAt: text("expectedAt") ? time("expectedAt") : null,
        lines: list("lineId").map((id, i) => ({ orderLineId: Number(id), quantity: Number(formData.getAll("qty")[i]) || 0 })),
      });
      await photo(ctx, formData, "Return", no);
      return { to: `/returns/case/${no}` };
    }
    case "approveReturn":
      await returns.approveReturn(ctx, text("returnNo"), byId("approve"));
      return "Return approved. No stock changes until the goods arrive.";
    case "refuseReturn":
      await returns.refuseReturn(ctx, text("returnNo"), text("reason"), text("cancel") === "1");
      return text("cancel") === "1" ? "Return cancelled." : "Return refused.";
    case "arrangeCollection":
      await returns.arrangeCollection(ctx, text("returnNo"), time("at"), text("carrier"));
      return "Collection booked and I3 reserved.";
    case "markInTransit":
      await returns.markInTransit(ctx, text("returnNo"));
      return "Goods are on the way back.";
    case "gateInReturn":
      return returns.gateInReturn(ctx, text("returnNo"), text("plate"));
    case "gateOutReturn":
      await returns.gateOutReturn(ctx, text("returnNo"));
      return "Vehicle has left.";
    case "receiveReturn": {
      const result = await returns.receiveReturn(ctx, {
        returnNo: text("returnNo"), scan: text("scan"), quantity: num("quantity"), packagingOk: text("damaged") !== "on",
        lotUnknown: text("lotUnknown") === "on", note: text("note"),
      });
      await photo(ctx, formData, "Return", text("returnNo"));
      return result.message;
    }
    case "returnPhoto":
      await photo(ctx, formData, "Return", text("returnNo"));
      return "Photo attached.";
    case "resolution":
      await returns.recordResolution(ctx, text("returnNo"), text("resolution"), text("note"));
      return "Resolution recorded.";

    // ── Quarantine ──
    case "placeHold":
      await quarantine.placeHold(ctx, {
        locationCode: text("location"), skuCode: text("sku"), quantity: num("quantity"), reason: text("reason"), origin: text("origin"), defectSource: text("defectSource") || undefined,
      });
      return "Stock is on hold in quarantine.";
    case "beginInspection":
      await quarantine.beginInspection(ctx, num("holdId"));
      return "Inspection started.";
    case "decide": {
      const holdId = num("holdId");
      const made = await quarantine.decide(ctx, holdId, {
        splits: (Object.keys(DISPOSITIONS) as Disposition[]).map((d) => ({ disposition: d, quantity: Number(text(`qty_${d}`)) || 0 })),
        checks: list("check"), note: text("note"), defectSource: text("defectSource") || undefined, evidence: text("evidence"),
      });
      await photo(ctx, formData, "Hold", quarantine.holdNo(holdId));
      return made ? "Disposition recorded. Released goods are available only after put-away is confirmed." : "Disposition recorded.";
    }
    case "completeRepack":
      await quarantine.completeRepack(ctx, num("holdId"), text("materials"));
      return "Repacking recorded. Inspect again before release.";
    case "approveDisposal":
      await quarantine.approveDisposal(ctx, num("holdId"));
      return "Disposal approved. Confirm it when the goods are destroyed.";
    case "confirmDisposal":
      await quarantine.confirmDisposal(ctx, num("holdId"), text("evidence"));
      return "Disposal confirmed; stock removed.";
    case "endOfDay": {
      const r = await quarantine.endOfDayTransfers(ctx);
      return `${r.made} vendor-return transfer task${r.made === 1 ? "" : "s"} created.${r.skipped ? ` ${r.skipped} hold(s) have no supplier.` : ""}`;
    }

    // ── Return to vendor and claims ──
    case "rtvTransfer":
      await rtv.transferToRtv(ctx, num("itemId"), { scan: text("scan"), destination: text("destination") });
      return "Goods are in the vendor-return area.";
    case "consolidate": {
      const r = await rtv.consolidate(ctx, num("supplierId"));
      return `${r.items} item(s) consolidated on ${r.pallet}.`;
    }
    case "requestCollections": {
      const made = await rtv.requestCollections(ctx, optional("supplierId"));
      return made.length ? `Requested ${made.join(", ")}.` : "No collection is due.";
    }
    case "confirmCollection":
      await rtv.confirmCollection(ctx, text("collection"), text("plate"));
      return "Supplier confirmation recorded.";
    case "stageCollection":
      return rtv.stageCollection(ctx, text("collection"), text("scan"));
    case "loadCollection":
      await rtv.loadCollection(ctx, text("collection"), num("counted"), text("documentRef"));
      await photo(ctx, formData, "Collection", text("collection"));
      return "Loaded and documented.";
    case "dispatchCollection":
      await rtv.dispatchCollection(ctx, text("collection"), text("sealNo"));
      return "Vehicle dispatched; stock left the warehouse.";
    case "cancelCollection":
      await rtv.cancelCollection(ctx, text("collection"), text("reason"));
      return "Collection cancelled.";
    case "submitClaim":
      await claims.submitClaim(ctx, num("claimId"), text("supplierRef"));
      return "Claim recorded as submitted.";
    case "claimResponse":
      await claims.recordResponse(ctx, num("claimId"), { response: text("response"), supplierRef: text("supplierRef"), approved: byId("approve") });
      return "Supplier response recorded.";
    case "settleClaim": {
      const r = await claims.settleClaim(ctx, num("claimId"), {
        type: text("type") === "REPLACEMENT" ? "REPLACEMENT" : "CREDIT", reference: text("reference"), amountVnd: optional("amount"), quantity: optional("quantity"), lineId: optional("lineId"),
      });
      return r.asnNo ? `Replacement expected on ${r.asnNo}. It becomes stock only when received.` : "Credit note recorded. No stock changed.";
    }
    case "closeClaim":
      await claims.closeClaim(ctx, num("claimId"));
      return "Claim closed.";

    // ── Counting and adjustments ──
    case "planCount": {
      const no = await counting.planCount(ctx, {
        type: text("type") as CountType, locationCodes: text("locations") ? text("locations").toUpperCase().split(/[\s,;]+/) : undefined,
        skuCodes: text("skus") ? text("skus").toUpperCase().split(/[\s,;]+/) : undefined, abcClass: (text("abcClass") || undefined) as "A" | undefined,
        lpnCode: text("lpn").toUpperCase() || undefined, zone: text("zone") || undefined, limit: optional("limit"), priority: optional("priority"),
        assigneeId: optional("assigneeId"), recountPct: optional("recountPct"), plannedFor: text("plannedFor") ? time("plannedFor") : undefined,
      });
      return { to: `/control/counts/${no}` };
    }
    case "releaseCount":
      await counting.releaseCount(ctx, text("countNo"), optional("assigneeId"));
      return "Count released to the handheld.";
    case "startCount":
      await counting.startCount(ctx, text("countNo"));
      return "Count started. Scan each location and product.";
    case "submitCount": {
      const scans = list("lineScan");
      const counted = list("lineCounted");
      const notes = list("lineNote");
      const message = await counting.submitCount(
        ctx, text("countNo"),
        list("lineId").map((id, i) => {
          if (counted[i].trim() === "") throw new RuleViolation("INCOMPLETE", "Enter every quantity, with 0 where nothing is there.");
          return { lineId: Number(id), scan: scans[i], counted: Number(counted[i]), note: notes[i] };
        }),
        text("extraScan") ? [{ locationCode: text("extraLocation").toUpperCase(), scan: text("extraScan"), counted: num("extraCounted") }] : [],
      );
      await photo(ctx, formData, "Count", text("countNo"));
      return message;
    }
    case "recount": {
      const no = await counting.requestRecount(ctx, text("countNo"), num("assigneeId"));
      return `${no} released for an independent recount.`;
    }
    case "investigate":
      await counting.recordInvestigation(ctx, text("countNo"), text("conclusion"), text("note"));
      return "Investigation recorded. Stock is unchanged.";
    case "closeCount":
      await counting.closeWithoutAdjustment(ctx, text("countNo"), text("reason"));
      return "Count closed without adjustment.";
    case "adjustFromCount": {
      const made = await adjustments.adjustFromCount(ctx, text("countNo"), text("reason"), text("evidence"));
      return `${made.join(", ")} waiting for approval. Stock is unchanged.`;
    }
    case "requestAdjustment": {
      const code = await adjustments.requestAdjustment(ctx, {
        type: text("type") as AdjustmentType, reference: text("reference"), skuCode: text("sku"), locationCode: text("location"), lpnCode: text("lpn") || undefined,
        newQty: num("newQty"), toLocationCode: text("toLocation") || undefined, reason: text("reason"), evidence: text("evidence"),
      });
      return `${code} waiting for approval.`;
    }
    case "approveAdjustment":
      return (await adjustments.approveAdjustment(ctx, text("code"))).message;
    case "rejectAdjustment":
      await adjustments.rejectAdjustment(ctx, text("code"), text("reason"));
      return "Adjustment rejected.";
    case "reverseAdjustment":
      await adjustments.reverseAdjustment(ctx, text("code"), text("reason"));
      return "Reversal posted. The original entry is kept.";
    case "countFromException":
      return { to: `/control/counts/${await counting.countFromException(ctx, num("id"), optional("assigneeId"))}` };

    // ── Exceptions ──
    case "assignException":
      await exceptions.assignException(ctx, num("id"), num("ownerId"));
      return "Assigned.";
    case "updateException":
      await exceptions.updateException(ctx, num("id"), { status: text("status") as "INVESTIGATING", note: text("note"), rootCause: text("rootCause") });
      return "Updated.";
    case "resolveException":
      await exceptions.resolveOps(ctx, num("id"), { resolution: text("resolution"), rootCause: text("rootCause"), authorised: text("authorised") === "on" });
      return "Resolved.";
    case "advanceException":
      await exceptions.advanceException(ctx, num("id"), text("to") as "CLOSED", text("note"));
      return "Updated.";

    // ── Equipment and simulated devices ──
    case "equipmentStatus":
      await equipment.changeStatus(ctx, text("device"), text("status") as EquipmentStatus, text("note"));
      return "Status recorded.";
    case "equipmentFault":
      await equipment.reportFault(ctx, text("device"), text("note"));
      return "Fault reported and an exception raised.";
    case "assignEquipment":
      await equipment.assignEquipment(ctx, text("device"), text("userId") ? num("userId") : null);
      return text("userId") ? "Assigned." : "Released.";
    case "workOrder": {
      const no = await equipment.createWorkOrder(ctx, {
        deviceCode: text("device"), category: text("category") as "CORRECTIVE", condition: text("condition"), priority: text("priority"),
        technician: text("technician"), plannedStart: text("plannedStart") ? time("plannedStart") : undefined, estCostVnd: optional("cost"),
      });
      return `${no} planned.`;
    }
    case "startWork":
      await equipment.startWork(ctx, text("wo"));
      return "Work started.";
    case "completeWork":
      await equipment.completeWork(ctx, text("wo"), text("resolution"));
      return "Work recorded. A second person confirms return to service.";
    case "returnToService":
      await equipment.approveReturnToService(ctx, text("wo"));
      return "Equipment is back in service.";
    case "conveyor":
      await equipment.setConveyor(ctx, text("state") as equipment.ConveyorState);
      return "Conveyor state changed (simulated).";
    case "wcsSend": {
      const c = await equipment.sendCommand(ctx, { deviceCode: text("device"), command: text("command"), taskRef: text("taskRef") || undefined, correlationId: text("correlationId") || `${text("device")}-${text("command")}-${ctx.at.getTime()}` });
      return c.status === "FAILED" ? `${c.code} failed: ${c.error}.` : `${c.code} sent to the simulated device.`;
    }
    case "wcsReply": {
      const c = await equipment.deviceReply(ctx, text("command"), text("status") as "ACKNOWLEDGED", text("error") || undefined);
      return `${c.code} is ${c.status.toLowerCase().replace("_", " ")}.`;
    }
    case "wcsRetry":
      await equipment.retryCommand(ctx, text("command"));
      return "Sent again.";
    case "scaleReading":
      return (await equipment.simulateReading(ctx, text("device"), text("condition") as equipment.ScaleCondition, num("expected"))).text;
    case "lightLane":
      await equipment.lightLane(ctx, num("allocationId"), text("fault") === "1");
      return text("fault") === "1" ? "Light fault recorded. Confirm the pick by manual scan." : "Lane lit (simulated).";
    case "altWeigh": {
      const { weigh } = await import("../outbound/packing");
      const r = await weigh(ctx, text("unit"), { measuredKg: num("kg"), manualReason: text("manualReason") });
      return r.result === "PASS" ? "Verified and recorded." : "Outside tolerance.";
    }

    // ── Phase 4 carry-overs ──
    case "substitute":
      await carry.substitute(ctx, { lineId: num("lineId"), substituteId: num("substituteId"), quantity: num("quantity"), reason: text("reason"), customerApprovalRef: text("approvalRef") });
      return "Substitution recorded on the order.";
    case "cageTask":
      await carry.createCageTask(ctx, { skuCode: text("sku"), quantity: num("quantity"), assigneeId: num("assigneeId"), destination: text("destination") || undefined });
      return "Refill task assigned.";
    case "cageConfirm":
      return carry.confirmCageTask(ctx, num("taskId"), { scan: text("scan"), destination: text("destination"), quantity: num("quantity") });
    case "dispatchPhoto": {
      const file = formData.get("photo");
      if (!(file instanceof File) || !file.size) throw new RuleViolation("PHOTO", "Choose a photograph.");
      await carry.addDispatchPhoto(ctx, text("shipmentNo"), text("kind") as "LOADING", { name: file.name.slice(0, 120), mime: file.type, data: new Uint8Array(await file.arrayBuffer()) });
      return "Photograph attached to the shipment.";
    }
    case "staffing":
      await carry.setStaffing(ctx, text("profile") as StaffProfile);
      return "Shift roster updated.";

    // ── Demonstrations ──
    case "simStart":
      await sim.startControlSim(z.enum(sim.CONTROL_SCENARIO_KEYS).parse(text("scenario")));
      return { to: "/returns/simulation" };
    case "simStep":
      return sim.stepControlSim((text("mode") || "next") as "next" | "stage" | "all");
    case "simReset":
      await sim.resetControlSim();
      return "Demonstration reset to its starting state.";
    case "simExit":
      await sim.exitControlSim();
      return { to: "/returns/simulation" };
    default:
      throw new RuleViolation("UNKNOWN", "Unknown operation.");
  }
}

export async function controlAction(_previous: ActionState, formData: FormData): Promise<ActionState> {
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
