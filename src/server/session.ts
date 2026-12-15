/**
 * Demo Mode sign-in: the visitor picks a persona. This is not authentication and is only
 * available when DEMO_MODE is "true". Real sign-in is a later phase (IMPLEMENTATION_STATUS.md).
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db";

export const PERSONA_COOKIE = "voltflow_persona";
export const isDemoMode = () => process.env.DEMO_MODE === "true";

export async function currentUser() {
  if (!isDemoMode()) return null;
  const code = (await cookies()).get(PERSONA_COOKIE)?.value;
  const db = await getDb();
  const user = code ? await db.user.findFirst({ where: { code, active: true } }) : null;
  return user ?? db.user.findFirst({ where: { role: "WAREHOUSE_MANAGER", active: true } });
}

/** For every screen and action that shows or changes data. */
export async function requireUser() {
  return (await currentUser()) ?? redirect("/unavailable");
}
