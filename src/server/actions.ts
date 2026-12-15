"use server";

/** Form handlers. The operator always comes from the session, never from the form. */
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { RuleViolation } from "../domain/errors";
import { formatTxId } from "../domain/format";
import { getDb } from "./db";
import { reverseTransaction } from "./ledger";
import { createSku, setLocationBlock, SKU_FIELD_LABEL, skuChangeSchema, skuCreateSchema, updateSku } from "./master-data";
import { isDemoMode, PERSONA_COOKIE, requireUser } from "./session";

export type ActionState = { ok: boolean; message: string } | null;

async function run(work: () => Promise<string>): Promise<ActionState> {
  try {
    const message = await work();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    if (error instanceof RuleViolation) return { ok: false, message: error.message };
    if (error instanceof z.ZodError) return { ok: false, message: error.issues[0].message };
    throw error;
  }
}

export async function switchPersona(formData: FormData) {
  if (!isDemoMode()) return;
  const code = z.string().min(1).max(10).safeParse(formData.get("persona"));
  if (!code.success) return;
  const user = await (await getDb()).user.findFirst({ where: { code: code.data, active: true } });
  if (!user) return;
  (await cookies()).set(PERSONA_COOKIE, user.code, { httpOnly: true, sameSite: "lax", path: "/" });
  revalidatePath("/", "layout");
}

export async function reverseAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    const input = z
      .object({
        transactionId: z.coerce.number().int().positive(),
        reason: z.string().trim().min(5, "Give a reason of at least 5 characters.").max(200),
        confirm: z.literal("on", { error: "Tick the confirmation box first." }),
      })
      .parse(Object.fromEntries(formData));
    const reversal = await reverseTransaction((await getDb()), {
      transactionId: input.transactionId,
      operatorId: user.id,
      reason: input.reason,
    });
    return `Reversal ${formatTxId(reversal.id)} posted.`;
  });
}

/** Checkboxes are absent from the form data when unticked. */
const skuForm = (formData: FormData) => ({
  ...Object.fromEntries(formData),
  verified: formData.get("verified") === "on",
  fragile: formData.get("fragile") === "on",
  active: formData.get("active") === "on",
});

export async function updateSkuAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    const code = z.string().parse(formData.get("code"));
    const change = skuChangeSchema.parse(skuForm(formData));
    const changed = await updateSku((await getDb()), user.id, code, change);
    return changed.length ? `Saved: ${changed.map((key) => SKU_FIELD_LABEL[key]).join(", ")}.` : "Nothing to change.";
  });
}

export async function createSkuAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    const code = await createSku((await getDb()), user.id, skuCreateSchema.parse(skuForm(formData)));
    return `Created ${code}.`;
  });
}

export async function blockLocationAction(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(async () => {
    const input = z
      .object({ code: z.string(), blocked: z.enum(["true", "false"]), reason: z.string().max(200) })
      .parse(Object.fromEntries(formData));
    await setLocationBlock((await getDb()), user.id, input.code, input.blocked === "true", input.reason, formData.get("kind") === "maintenance");
    return input.blocked === "true" ? `${input.code} is blocked.` : `${input.code} is open again.`;
  });
}
