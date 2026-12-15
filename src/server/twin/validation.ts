import type { PrismaClient } from "../../generated/prisma/client";
import { validateSpatial, type MappingStatus } from "../../domain/validation";

/** Every location record, stocked or not, checked against the spatial model. Read-only. */
export async function spatialValidation(db: PrismaClient) {
  const [locations, balances] = await Promise.all([
    db.location.findMany({ where: { type: { not: "VIRTUAL" } }, select: { code: true, type: true }, orderBy: { code: "asc" } }),
    db.inventoryBalance.findMany({ where: { quantity: { gt: 0 }, lpnId: { not: null } }, select: { location: { select: { code: true } }, lpn: { select: { code: true } } } }),
  ]);
  const lpns = new Map<string, Set<string>>();
  for (const b of balances) (lpns.get(b.location.code) ?? lpns.set(b.location.code, new Set()).get(b.location.code)!).add(b.lpn!.code);
  const v = validateSpatial(locations.map((l) => ({ ...l, lpns: [...(lpns.get(l.code) ?? [])] })));
  return {
    checks: v.checks,
    counts: v.counts,
    total: locations.length,
    status: Object.fromEntries(v.status) as Record<string, MappingStatus>,
    issues: Object.fromEntries(v.issues),
    routes: v.routes.filter((r) => r.crosses.length),
  };
}
export type ValidationReport = Awaited<ReturnType<typeof spatialValidation>>;
