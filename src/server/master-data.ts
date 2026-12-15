/** Changes to master data. Every change is permission-checked and written to the audit log. */
import { z } from "zod";
import { RuleViolation } from "../domain/errors";
import { can, type Permission } from "../domain/rbac";
import type { Prisma, PrismaClient } from "../generated/prisma/client";

const abc = z.enum(["A", "B", "C"]);
/** A blank field means "not set"; an absent field means "leave as it is". */
const optionalInt = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0)]).optional();
const optionalText = z.string().trim().max(200).optional();

const fields = {
  name: z.string().trim().min(3, "Name is too short.").max(200).optional(),
  description: z.string().trim().min(3, "Description is too short.").max(400),
  brand: optionalText,
  subcategory: optionalText,
  barcode: z.string().trim().regex(/^(\d{8,14})?$/, "A barcode has 8 to 14 digits.").transform((v) => v || null).optional(),
  unitWeightKg: z.coerce.number().positive("Unit weight must be above zero.").max(1000),
  unitsPerCarton: z.coerce.number().int().min(1),
  unitsPerPallet: z.coerce.number().int().min(1),
  lengthMm: optionalInt,
  widthMm: optionalInt,
  heightMm: optionalInt,
  minQty: optionalInt,
  maxQty: optionalInt,
  safetyStockQty: optionalInt,
  reorderPointQty: optionalInt,
  preferredZone: optionalText,
  valueClass: abc,
  velocityClass: abc,
  unitCostVnd: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0)]),
  sellingPriceVnd: optionalInt,
  supplierId: optionalInt,
  fragile: z.boolean().optional(),
  active: z.boolean().optional(),
  verified: z.boolean(),
};

const consistent = (s: { unitsPerPallet: number; unitsPerCarton: number; minQty?: number | null; maxQty?: number | null }, ctx: z.RefinementCtx) => {
  if (s.unitsPerPallet < s.unitsPerCarton) ctx.addIssue({ code: "custom", message: "A pallet cannot hold fewer units than a carton." });
  if (s.minQty != null && s.maxQty != null && s.minQty > s.maxQty) {
    ctx.addIssue({ code: "custom", message: "Minimum inventory cannot exceed maximum inventory." });
  }
};

export const skuChangeSchema = z.object(fields).superRefine(consistent);
export type SkuChange = z.infer<typeof skuChangeSchema>;

export const skuCreateSchema = z
  .object({
    ...fields,
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,29}$/, "Code: 3 to 30 letters, digits or hyphens."),
    name: z.string().trim().min(3, "Name is too short.").max(200),
    family: z.enum(["WIRE", "WIRING_DEVICE", "PROTECTION"]),
    baseUom: z.enum(["pc", "coil"]),
    pickType: z.enum(["PALLET_FACE", "CARTON_FLOW", "WIRE_CAGE"]),
  })
  .superRefine(consistent)
  .superRefine((s, ctx) => {
    if ((s.family === "WIRE") !== (s.pickType === "WIRE_CAGE")) {
      ctx.addIssue({ code: "custom", message: "Building wire, and only wire, is picked from the wire cage." });
    }
  });
export type SkuCreate = z.infer<typeof skuCreateSchema>;

export const SKU_FIELD_LABEL: Record<keyof SkuChange, string> = {
  name: "name", description: "description", brand: "brand", subcategory: "subcategory", barcode: "barcode",
  unitWeightKg: "unit weight (kg)", unitsPerCarton: "units per carton", unitsPerPallet: "units per pallet",
  lengthMm: "length (mm)", widthMm: "width (mm)", heightMm: "height (mm)", minQty: "minimum inventory",
  maxQty: "maximum inventory", safetyStockQty: "safety stock", reorderPointQty: "reorder point",
  preferredZone: "preferred zone", valueClass: "financial ABC class", velocityClass: "operational ABC class",
  unitCostVnd: "unit cost (VND)", sellingPriceVnd: "selling price (VND)", supplierId: "supplier", fragile: "fragile",
  active: "active", verified: "verified",
};

async function authorise(tx: Prisma.TransactionClient, userId: number, permission: Permission) {
  const user = await tx.user.findUnique({ where: { id: userId } });
  if (!user?.active || !can(user.role, permission)) {
    throw new RuleViolation("FORBIDDEN", "Your role may not make this change.");
  }
  return user;
}

async function assertBarcodeFree(tx: Prisma.TransactionClient, barcode: string | null | undefined, code: string) {
  if (!barcode) return;
  const other = await tx.sku.findUnique({ where: { barcode } });
  if (other && other.code !== code) throw new RuleViolation("DUPLICATE", `Barcode ${barcode} already belongs to ${other.code}.`);
}

export function createSku(db: PrismaClient, userId: number, input: SkuCreate) {
  return db.$transaction(async (tx) => {
    await authorise(tx, userId, "master.manage");
    if (await tx.sku.findUnique({ where: { code: input.code } })) throw new RuleViolation("DUPLICATE", `${input.code} already exists.`);
    await assertBarcodeFree(tx, input.barcode, input.code);
    // Entered by a person, so not generated data.
    await tx.sku.create({ data: { ...input, synthetic: false } });
    await tx.auditLog.create({ data: { userId, action: "SKU_CREATE", entityType: "Sku", entityId: input.code, detail: input.name } });
    return input.code;
  });
}

export function updateSku(db: PrismaClient, userId: number, code: string, change: SkuChange) {
  return db.$transaction(async (tx) => {
    await authorise(tx, userId, "master.manage");
    const before = await tx.sku.findUnique({ where: { code } });
    if (!before) throw new RuleViolation("NOT_FOUND", "Unknown SKU.");
    const changed = (Object.keys(change) as (keyof SkuChange)[]).filter((key) => change[key] !== undefined && before[key] !== change[key]);
    if (changed.length === 0) return changed;
    await assertBarcodeFree(tx, change.barcode, code);
    // Checking the data against the goods is what stops it being demonstration data.
    await tx.sku.update({ where: { code }, data: { ...change, ...(change.verified ? { synthetic: false } : {}) } });
    const detail = changed.map((key) => `${SKU_FIELD_LABEL[key]}: ${before[key] ?? "–"} → ${change[key] ?? "–"}`).join("; ");
    await tx.auditLog.create({ data: { userId, action: "SKU_UPDATE", entityType: "Sku", entityId: code, detail } });
    return changed;
  });
}

export function setLocationBlock(db: PrismaClient, userId: number, code: string, blocked: boolean, reason: string, maintenance = false) {
  return db.$transaction(async (tx) => {
    await authorise(tx, userId, "location.block");
    const location = await tx.location.findUnique({ where: { code } });
    if (!location || location.type === "VIRTUAL") throw new RuleViolation("NOT_FOUND", "Unknown location.");
    if (location.blocked === blocked) {
      throw new RuleViolation("NO_CHANGE", `${code} is already ${blocked ? "blocked" : "open"}.`);
    }
    if (reason.trim().length < 5) throw new RuleViolation("REASON_REQUIRED", "Give a reason of at least 5 characters.");
    await tx.location.update({ where: { code }, data: { blocked, blockReason: blocked ? reason.trim() : null, maintenance: blocked && maintenance } });
    await tx.auditLog.create({
      data: {
        userId,
        action: blocked ? "LOCATION_BLOCK" : "LOCATION_UNBLOCK",
        entityType: "Location",
        entityId: code,
        detail: reason.trim(),
      },
    });
  });
}
