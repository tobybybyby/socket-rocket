"use server";

/** One entry point for every inbound form. The operator and the time never come from the form. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { RuleViolation } from "../../domain/errors";
import { QC_CHECKS, type QcCheck, type QcOutcome } from "../../domain/inbound";
import { appNow, getDb, inSimulation } from "../db";
import { requireUser } from "../session";
import type { ActionState } from "../actions";
import { resolveException, type Ctx } from "./core";
import * as yard from "./yard";
import { receivePallet, repalletise } from "./receiving";
import { completeInspection, resolveHold, startInspection, type Resolution } from "./quality";
import * as putaway from "./putaway";

const MAX_PHOTO = 4 * 1024 * 1024;

/** A datetime-local value, read as Vietnam time. */
const localTime = (value: string) => {
  const at = new Date(`${value}:00+07:00`);
  if (Number.isNaN(at.getTime())) throw new RuleViolation("TIME", "Enter a date and time.");
  return at;
};

async function photo(ctx: Ctx, formData: FormData, palletCode: string) {
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new RuleViolation("PHOTO", "Attach a JPEG, PNG or WebP image.");
  if (file.size > MAX_PHOTO) throw new RuleViolation("PHOTO", "The photo is larger than 4 MB.");
  await ctx.db.attachment.create({
    data: { entityType: "Pallet", entityId: palletCode, name: file.name.slice(0, 120), mime: file.type, data: Buffer.from(await file.arrayBuffer()), createdAt: ctx.at, userId: ctx.userId },
  });
}

async function dispatch(ctx: Ctx, formData: FormData): Promise<string> {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  const num = (name: string) => z.coerce.number({ error: `Enter a number for ${name}.` }).int().parse(formData.get(name));
  const id = () => num("id");

  switch (text("op")) {
    case "createAsn": {
      const lines = [1, 2, 3]
        .filter((n) => text(`sku${n}`))
        .map((n) => ({ skuId: num(`sku${n}`), lotNo: text(`lot${n}`), quantity: num(`qty${n}`) }));
      const supplierId = num("supplierId");
      const order = await yard.createAsn(ctx, {
        asnNo: text("asnNo"), poNo: text("poNo"), supplierId, expectedAt: localTime(text("expectedAt")), vehiclePlate: text("plate"),
        unloadMethod: text("method") === "FLOOR_LOADED" ? "FLOOR_LOADED" : "PALLETISED", lines,
      });
      return `${order.asnNo} created.`;
    }
    case "saveAppointment": {
      const saved = await yard.saveAppointment(ctx, {
        id: text("id") ? id() : undefined, dockCode: text("dockCode"), startsAt: localTime(text("startsAt")), minutes: num("minutes"),
        asnNo: text("asnNo") || undefined, overrideReason: text("overrideReason") || undefined,
      });
      return `Appointment APT-${String(saved.id).padStart(4, "0")} saved.`;
    }
    case "cancelAppointment":
      await yard.cancelAppointment(ctx, id(), text("reason"));
      return "Appointment cancelled.";
    case "arrival": {
      const v = await yard.recordArrival(ctx, { plateNo: text("plate"), asnNo: text("asnNo") || undefined, driverRef: text("driverRef"), notes: text("notes") });
      return v.status === "UNVERIFIED" ? `${v.plateNo} recorded as unverified. A supervisor must authorise it.` : `${v.plateNo} arrived. Confirm the check-in.`;
    }
    case "checkIn":
      await yard.confirmCheckIn(ctx, id(), { sealNo: text("sealNo"), driverRef: text("driverRef"), notes: text("notes"), supplierVerified: formData.get("supplierVerified") === "on" });
      return "Checked in and added to the waiting queue.";
    case "authorise":
      await yard.authoriseVehicle(ctx, id(), text("asnNo"), text("reason"));
      return "Vehicle authorised. Complete the check-in.";
    case "reject":
      await yard.rejectVehicle(ctx, id(), text("reason"));
      return "Vehicle turned away.";
    case "priority":
      await yard.setPriority(ctx, id(), num("priority"), text("reason"));
      return "Queue priority changed.";
    case "assignDock":
      await yard.assignDock(ctx, id(), text("dockCode"));
      return `Dock ${text("dockCode")} assigned.`;
    case "confirmDocking":
      await yard.confirmDocking(ctx, id());
      return "Docking confirmed.";
    case "startUnload":
      await yard.startUnloading(ctx, id());
      return "Unloading started.";
    case "pauseUnload":
      await yard.pauseUnloading(ctx, id(), text("reason"));
      return "Operation updated.";
    case "unloadPallet": {
      const p = await yard.unloadPallet(ctx, id(), formData.get("extra") === "on");
      return `${p.code} unloaded to ${p.stagingCode}.`;
    }
    case "completeUnload":
      await yard.completeUnloading(ctx, id(), text("reason") || undefined);
      return "Unloading completed.";
    case "documents":
      await yard.completeDocumentation(ctx, id());
      return "Receiving documentation completed.";
    case "releaseDock":
      await yard.releaseDock(ctx, id());
      return "Dock released.";
    case "gateOut":
      await yard.gateOut(ctx, id());
      return "Vehicle gated out.";
    case "report":
      await yard.reportException(ctx, id(), text("reason"));
      return "Exception recorded.";
    case "resolveException":
      await resolveException(ctx, id(), text("reason"));
      return "Exception closed.";

    case "receive": {
      const p = await receivePallet(ctx, id(), {
        sku: text("sku"), lotNo: text("lotNo"), quantity: num("quantity"), stagingCode: text("stagingCode") || undefined, packagingOk: formData.get("packagingOk") === "on",
      });
      return `${p.code} received and waiting for inspection.`;
    }
    case "repalletise": {
      const child = await repalletise(ctx, id(), num("quantity"), text("reason"));
      return `Split onto ${child.code}.`;
    }
    case "qcStart":
      await startInspection(ctx, id());
      return "Inspection started.";
    case "qcComplete": {
      const pallet = await ctx.db.inboundPallet.findUniqueOrThrow({ where: { id: id() } });
      await photo(ctx, formData, pallet.code);
      const result = await completeInspection(ctx, pallet.id, {
        outcome: text("outcome") as QcOutcome,
        checks: formData.getAll("check").map(String).filter((c): c is QcCheck => c in QC_CHECKS),
        heldQty: Number(text("heldQty") || 0),
        sampled: formData.get("sampled") === "on",
        defectCategory: text("defectCategory") || undefined,
        comments: text("comments") || undefined,
      });
      return [result.lpnCode && `Accepted stock is on ${result.lpnCode}`, result.heldLpn && `held stock is on ${result.heldLpn} in quarantine`].filter(Boolean).join("; ") + ".";
    }
    case "resolveHold":
      await resolveHold(ctx, id(), text("action") as Resolution, text("reason"), text("quantity") ? num("quantity") : undefined);
      return "Quarantine record updated.";

    case "assignTask":
      await putaway.assignTask(ctx, id(), { assigneeCode: text("assignee") || undefined, equipmentCode: text("equipment") || undefined });
      return "Task assigned.";
    case "acceptTask":
      await putaway.acceptTask(ctx, id());
      return "Task accepted.";
    case "scanSource":
      await putaway.scanSource(ctx, id(), text("scan"));
      return "Pallet confirmed. Scan the source location to pick it up.";
    case "pickUp":
      await putaway.pickUp(ctx, id(), text("scan"));
      return "Picked up: the pallet is in transit.";
    case "scanDestination":
      await putaway.scanDestination(ctx, id(), text("scan"));
      return "Location confirmed. Confirm placement.";
    case "confirmPlacement":
      await putaway.confirmPlacement(ctx, id());
      return "Placed. The stock is now available.";
    case "pauseTask":
      await putaway.pauseTask(ctx, id());
      return "Task updated.";
    case "cancelTask":
      await putaway.cancelTask(ctx, id(), text("reason"));
      return "Task cancelled.";
    case "override":
      await putaway.overrideDestination(ctx, id(), text("location"), text("reason"));
      return "Destination changed.";
    case "createTask": {
      const task = await putaway.createPutawayTask(ctx, text("lpn"));
      return `Put-away task PT-${String(task.id).padStart(4, "0")} ready.`;
    }
    default:
      throw new RuleViolation("UNKNOWN", "Unknown action.");
  }
}

export async function inboundAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  const ctx: Ctx = { db: await getDb(), userId: user.id, at: await appNow(), origin: (await inSimulation()) ? "SIMULATOR" : "RECORDED" };
  try {
    const message = await dispatch(ctx, formData);
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    // A rejected scan records an exception, so screens still refresh.
    revalidatePath("/", "layout");
    if (error instanceof RuleViolation) return { ok: false, message: error.message };
    if (error instanceof z.ZodError) return { ok: false, message: error.issues[0].message };
    throw error;
  }
}
