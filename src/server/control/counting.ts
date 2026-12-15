/**
 * Blind cycle counting. Consistency approach: movements are not frozen. The book quantity is taken
 * when counting starts, and at submission the counted quantity is compared with the book balance of
 * that moment (start quantity plus every movement posted in between). Both are kept, and the
 * movement is shown, so a legitimate move is never recorded as a loss.
 */
import { COUNT_DAYS, COUNT_OPEN, COUNT_TYPES, variance, type CountType } from "../../domain/control";
import { actor, audit, clearExceptions, code, fail, inTx, lastTransactionId, needReason, parameter, raise, type Ctx, type Db, type Tx } from "./core";

export interface PlanInput {
  type: CountType;
  locationCodes?: string[];
  skuCodes?: string[];
  abcClass?: "A" | "B" | "C";
  lpnCode?: string;
  zone?: string;
  /** Number of locations to pick at random, or the most locations to take for other types. */
  limit?: number;
  priority?: number;
  plannedFor?: Date;
  assigneeId?: number;
  recountPct?: number;
  reference?: string;
}

const bookQty = async (db: Db, locationCode: string, skuId: number) =>
  (await db.inventoryBalance.aggregate({ where: { location: { code: locationCode }, skuId }, _sum: { quantity: true } }))._sum.quantity ?? 0;

/** Locations (with the products on their books) that fall in the requested scope. */
async function scope(tx: Tx, input: PlanInput, at: Date) {
  const balances = await tx.inventoryBalance.findMany({
    where: {
      location: {
        type: { notIn: ["VIRTUAL", "MOBILE", "DOCK"] },
        ...(input.locationCodes?.length ? { code: { in: input.locationCodes } } : {}),
        ...(input.zone ? { zone: { code: input.zone } } : {}),
      },
      ...(input.skuCodes?.length ? { sku: { code: { in: input.skuCodes } } } : {}),
      ...(input.abcClass ? { sku: { valueClass: input.abcClass } } : {}),
      ...(input.lpnCode ? { lpn: { code: input.lpnCode } } : {}),
    },
    include: { location: true, sku: true },
  });
  const pairs = new Map(balances.map((b) => [`${b.location.code}|${b.skuId}`, { locationCode: b.location.code, skuId: b.skuId }]));
  // A named location with nothing on its books is still counted, to find what should not be there.
  for (const c of input.locationCodes ?? []) {
    if (![...pairs.values()].some((p) => p.locationCode === c)) {
      const location = (await tx.location.findUnique({ where: { code: c }, include: { assignedSku: true } })) ?? fail("NOT_FOUND", `There is no location ${c}.`);
      const skuId = location.assignedSkuId ?? (input.skuCodes?.length ? (await tx.sku.findUniqueOrThrow({ where: { code: input.skuCodes[0] } })).id : null);
      if (skuId) pairs.set(`${c}|${skuId}`, { locationCode: c, skuId });
    }
  }
  let rows = [...pairs.values()].sort((a, b) => a.locationCode.localeCompare(b.locationCode));
  if (input.type === "ABC") {
    const cls = input.abcClass ?? "A";
    const days = await parameter(tx, `countDays${cls}`, COUNT_DAYS[cls]);
    const recent = await tx.cycleCountLine.findMany({ where: { cycleCount: { closedAt: { gt: new Date(at.getTime() - days * 86_400_000) } } } });
    const counted = new Set(recent.map((l) => `${l.locationCode}|${l.skuId}`));
    rows = rows.filter((r) => !counted.has(`${r.locationCode}|${r.skuId}`));
  }
  if (input.type === "RANDOM") {
    // Repeatable within a day, different between days.
    let seed = Math.floor(at.getTime() / 86_400_000);
    rows = rows.map((r) => ({ r, k: (seed = (seed * 48_271) % 2_147_483_647) })).sort((a, b) => a.k - b.k).map((x) => x.r);
  }
  return rows.slice(0, input.limit ?? (input.type === "RANDOM" ? 5 : 20));
}

async function createCount(tx: Tx, ctx: Ctx, input: PlanInput, rows: { locationCode: string; skuId: number }[], recountOfId?: number) {
  const countNo = code("CC", (await tx.cycleCount.count()) + 1);
  return tx.cycleCount.create({
    data: {
      countNo, status: "DRAFT", type: input.type, stage: "PLANNED", priority: input.priority ?? 50, plannedFor: input.plannedFor ?? ctx.at,
      assigneeId: input.assigneeId, recountPct: input.recountPct ?? 2, reference: input.reference, recountOfId, createdAt: ctx.at,
      lines: { create: rows.map((r) => ({ skuId: r.skuId, locationCode: r.locationCode, systemQty: 0 })) },
    },
  });
}

export async function planCount(ctx: Ctx, input: PlanInput) {
  const user = await actor(ctx, "count.manage");
  if (!(input.type in COUNT_TYPES)) fail("TYPE", "Choose a count type.");
  return inTx(ctx, async (tx) => {
    const wanted = await scope(tx, input, ctx.at);
    const open = await tx.cycleCountLine.findMany({ where: { cycleCount: { stage: { in: COUNT_OPEN } } } });
    const busy = new Set(open.map((l) => `${l.locationCode}|${l.skuId}`));
    const rows = wanted.filter((r) => !busy.has(`${r.locationCode}|${r.skuId}`));
    if (!rows.length) fail("NOTHING", wanted.length ? "Every location in this scope already has an open count." : "Nothing is due in this scope.");
    const count = await createCount(tx, ctx, input, rows);
    await audit(tx, user, ctx.at, { action: "COUNT_PLAN", entityType: "Count", entityId: count.countNo, toState: "Planned", quantity: rows.length, detail: COUNT_TYPES[input.type] });
    return count.countNo;
  });
}

const countByNo = async (db: Db | Tx, countNo: string) =>
  (await db.cycleCount.findUnique({ where: { countNo }, include: { lines: { include: { sku: true } } } })) ?? fail("NOT_FOUND", `There is no count ${countNo}.`);

export async function releaseCount(ctx: Ctx, countNo: string, assigneeId?: number) {
  const user = await actor(ctx, "count.manage");
  return inTx(ctx, async (tx) => {
    const c = await countByNo(tx, countNo);
    if (c.stage !== "PLANNED") fail("STATE", `${countNo} is already released.`);
    const assignee = assigneeId ?? c.assigneeId;
    await tx.cycleCount.update({ where: { id: c.id }, data: { stage: "RELEASED", status: "RELEASED", releasedAt: ctx.at, assigneeId: assignee } });
    await tx.task.create({
      data: { type: "CYCLE_COUNT", status: assignee ? "ASSIGNED" : "OPEN", priority: c.priority, assigneeId: assignee, referenceType: "COUNT", referenceId: countNo, fromCode: c.lines[0]?.locationCode, createdAt: ctx.at },
    });
    await audit(tx, user, ctx.at, { action: "COUNT_RELEASE", entityType: "Count", entityId: countNo, fromState: "Planned", toState: "Released" });
  });
}

/** Accepting the task takes the snapshot. The counter is never shown it. */
export async function startCount(ctx: Ctx, countNo: string) {
  const user = await actor(ctx, "count.perform");
  return inTx(ctx, async (tx) => {
    const c = await countByNo(tx, countNo);
    if (c.stage !== "RELEASED") fail("STATE", `${countNo} is not waiting to be counted.`);
    if (c.assigneeId && c.assigneeId !== user.id && user.role !== "WAREHOUSE_MANAGER") fail("NOT_ASSIGNED", "This count is assigned to another person.");
    if (c.recountOfId) {
      const first = await tx.cycleCount.findUniqueOrThrow({ where: { id: c.recountOfId } });
      if (first.assigneeId === user.id) fail("INDEPENDENT", "A recount needs a different person from the first count.");
    }
    for (const line of c.lines) await tx.cycleCountLine.update({ where: { id: line.id }, data: { systemQty: await bookQty(tx, line.locationCode, line.skuId) } });
    await tx.cycleCount.update({ where: { id: c.id }, data: { stage: "COUNTING", status: "IN_PROGRESS", startedAt: ctx.at, assigneeId: user.id, snapshotTxId: await lastTransactionId(tx) } });
    await tx.task.updateMany({ where: { referenceType: "COUNT", referenceId: countNo }, data: { status: "IN_PROGRESS", startedAt: ctx.at, assigneeId: user.id } });
    await audit(tx, user, ctx.at, { action: "COUNT_START", entityType: "Count", entityId: countNo, fromState: "Released", toState: "Counting" });
  });
}

export interface CountEntry {
  lineId: number;
  /** The product code or barcode the counter scanned. */
  scan: string;
  counted: number;
  note?: string;
}

export async function submitCount(ctx: Ctx, countNo: string, entries: CountEntry[], extras: { locationCode: string; scan: string; counted: number }[] = []) {
  const user = await actor(ctx, "count.perform");
  return inTx(ctx, async (tx) => {
    const c = await countByNo(tx, countNo);
    if (c.stage !== "COUNTING") fail("STATE", `${countNo} is not being counted.`);
    if (c.assigneeId !== user.id) fail("NOT_ASSIGNED", "Only the person who started the count submits it.");
    const matches = (sku: { code: string; barcode: string | null }, scan: string) => [sku.code, sku.barcode].includes(scan.trim().toUpperCase()) || sku.barcode === scan.trim();
    let off = 0;
    for (const line of c.lines) {
      const entry = entries.find((e) => e.lineId === line.id) ?? fail("INCOMPLETE", "Enter every line, with 0 where nothing is there.");
      if (!matches(line.sku, entry.scan)) fail("WRONG_SKU", `The product scanned at ${line.locationCode} is not the one for this line.`);
      if (!Number.isInteger(entry.counted) || entry.counted < 0) fail("QUANTITY", `Count whole ${line.sku.baseUom}.`);
      const book = await bookQty(tx, line.locationCode, line.skuId);
      const result = entry.counted === book ? "MATCH" : entry.counted > book ? "EXCESS" : "SHORTAGE";
      if (result !== "MATCH") off++;
      await tx.cycleCountLine.update({ where: { id: line.id }, data: { countedQty: entry.counted, movedQty: book - line.systemQty, result, note: entry.note || null } });
    }
    for (const extra of extras) {
      const scan = extra.scan.trim().toUpperCase();
      const sku = await tx.sku.findFirst({ where: { OR: [{ code: scan }, { barcode: extra.scan.trim() }] } });
      if (!sku) {
        await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "UNIDENTIFIED_PRODUCT", severity: "high", entity: extra.locationCode, href: `/control/counts/${countNo}`, detail: `Unknown code “${scan}” found while counting.` });
        continue;
      }
      if (!Number.isInteger(extra.counted) || extra.counted <= 0) fail("QUANTITY", "Enter the quantity of the unexpected product.");
      await tx.cycleCountLine.create({ data: { cycleCountId: c.id, skuId: sku.id, locationCode: extra.locationCode, systemQty: 0, countedQty: extra.counted, unexpected: true, result: "UNEXPECTED" } });
      off++;
    }
    const stage = off ? "SUBMITTED" : "CLOSED";
    await tx.cycleCount.update({ where: { id: c.id }, data: { stage, status: off ? "IN_PROGRESS" : "COMPLETED", submittedAt: ctx.at, closedAt: off ? null : ctx.at } });
    await tx.task.updateMany({ where: { referenceType: "COUNT", referenceId: countNo }, data: { status: "DONE", completedAt: ctx.at } });
    if (c.recountOfId) await tx.cycleCount.update({ where: { id: c.recountOfId }, data: { stage: "CLOSED", status: "COMPLETED", closedAt: ctx.at, note: `Recounted as ${countNo}` } });
    if (off) {
      await raise({ ...ctx, db: tx as Ctx["db"] }, { kind: "COUNT_VARIANCE", severity: "high", entity: countNo, href: `/control/counts/${countNo}`, detail: `${off} of ${c.lines.length} lines differ from the record.` });
    }
    await audit(tx, user, ctx.at, { action: "COUNT_SUBMIT", entityType: "Count", entityId: countNo, fromState: "Counting", toState: off ? "Variance" : "Matched", quantity: off });
    // Deliberately says nothing about the expected quantities.
    return off ? "Count submitted. A supervisor will look at it." : "Count submitted and confirmed.";
  });
}

export async function requestRecount(ctx: Ctx, countNo: string, assigneeId: number) {
  const user = await actor(ctx, "count.manage");
  return inTx(ctx, async (tx) => {
    const c = await countByNo(tx, countNo);
    if (c.stage !== "SUBMITTED") fail("STATE", "Only a count with a variance is recounted.");
    if (assigneeId === c.assigneeId) fail("INDEPENDENT", "Choose a different person for the recount.");
    if (await tx.inventoryAdjustment.count({ where: { countLineId: { in: c.lines.map((l) => l.id) }, status: "POSTED" } })) fail("STATE", "An adjustment from this count is already posted.");
    await tx.inventoryAdjustment.updateMany({ where: { countLineId: { in: c.lines.map((l) => l.id) }, status: { in: ["PENDING_APPROVAL", "PENDING_INVESTIGATION", "PENDING_RECOUNT"] } }, data: { status: "REJECTED", rejectedReason: "Superseded by a recount" } });
    await tx.cycleCount.update({ where: { id: c.id }, data: { stage: "RECOUNT" } });
    const bad = c.lines.filter((l) => l.result !== "MATCH").map((l) => ({ locationCode: l.locationCode, skuId: l.skuId }));
    const next = await createCount(tx, ctx, { type: c.type as CountType, assigneeId, priority: Math.max(c.priority, 70), recountPct: c.recountPct, reference: countNo }, bad, c.id);
    await tx.cycleCount.update({ where: { id: next.id }, data: { stage: "RELEASED", status: "RELEASED", releasedAt: ctx.at } });
    await tx.task.create({ data: { type: "CYCLE_COUNT", status: "ASSIGNED", priority: 70, assigneeId, referenceType: "COUNT", referenceId: next.countNo, fromCode: bad[0]?.locationCode, createdAt: ctx.at } });
    await audit(tx, user, ctx.at, { action: "COUNT_RECOUNT", entityType: "Count", entityId: countNo, toState: "Recount requested", detail: next.countNo });
    return next.countNo;
  });
}

export const CONCLUSIONS = ["Data-entry error", "Unrecorded movement", "Confirmed damage", "Stock loss", "Stock gain", "Escalated for investigation"] as const;

/** Records what the supervisor found. It does not change stock and never presumes theft. */
export async function recordInvestigation(ctx: Ctx, countNo: string, conclusion: string, note: string) {
  const user = await actor(ctx, "count.manage");
  needReason(note);
  if (!(CONCLUSIONS as readonly string[]).includes(conclusion)) fail("CONCLUSION", "Choose a conclusion.");
  const c = await countByNo(ctx.db, countNo);
  await audit(ctx.db, user, ctx.at, { action: "COUNT_INVESTIGATE", entityType: "Count", entityId: countNo, toState: conclusion, reason: note });
  await ctx.db.cycleCount.update({ where: { id: c.id }, data: { note: `${conclusion}: ${note}` } });
}

/** Closes a variance that needs no stock change, for example after an entry error. */
export async function closeWithoutAdjustment(ctx: Ctx, countNo: string, reason: string) {
  const user = await actor(ctx, "count.approve");
  needReason(reason);
  return inTx(ctx, async (tx) => {
    const c = await countByNo(tx, countNo);
    if (c.stage !== "SUBMITTED") fail("STATE", "The count has no open variance.");
    if (c.assigneeId === user.id) fail("SELF_APPROVAL", "A counter does not close their own variance.");
    await tx.cycleCount.update({ where: { id: c.id }, data: { stage: "CLOSED", status: "COMPLETED", closedAt: ctx.at, note: reason } });
    await clearExceptions(tx, ctx.at, "COUNT_VARIANCE", countNo, reason);
    await audit(tx, user, ctx.at, { action: "COUNT_CLOSE", entityType: "Count", entityId: countNo, toState: "Completed without adjustment", reason });
  });
}

/** A picking shortage or another discrepancy asks for a count of that place. */
export async function countFromException(ctx: Ctx, exceptionId: number, assigneeId?: number) {
  const e = await ctx.db.opsException.findUniqueOrThrow({ where: { id: exceptionId } });
  const location = await ctx.db.location.findFirst({ where: { code: { in: [e.entity, e.locationCode ?? ""] } } });
  if (!location) fail("NO_LOCATION", "This exception does not name a location to count.");
  const sku = e.skuCode ?? /^([A-Z0-9-]+):/.exec(e.detail)?.[1];
  const known = sku ? await ctx.db.sku.findUnique({ where: { code: sku } }) : null;
  const countNo = await planCount(ctx, { type: "EXCEPTION", locationCodes: [location.code], skuCodes: known ? [known.code] : undefined, priority: 80, assigneeId, reference: `EX-${e.id}` });
  await releaseCount(ctx, countNo, assigneeId);
  await ctx.db.opsException.update({ where: { id: e.id }, data: { status: "AWAITING_ACTION", reference: countNo } });
  return countNo;
}

/** Record accuracy: counted lines that matched, of all lines counted to completion. */
export async function accuracy(db: Db) {
  const lines = await db.cycleCountLine.findMany({ where: { countedQty: { not: null }, cycleCount: { submittedAt: { not: null }, recountOfId: null } }, include: { sku: true } });
  const matched = lines.filter((l) => l.result === "MATCH").length;
  const value = lines.reduce((n, l) => n + (variance(l.systemQty + l.movedQty, l.countedQty!, l.sku.unitCostVnd).valueVnd ?? 0), 0);
  const absolute = lines.reduce((n, l) => n + Math.abs(variance(l.systemQty + l.movedQty, l.countedQty!, l.sku.unitCostVnd).valueVnd ?? 0), 0);
  return { lines: lines.length, matched, pct: lines.length ? (matched / lines.length) * 100 : null, netValueVnd: value, grossValueVnd: absolute };
}
