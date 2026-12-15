/** Shared by the inbound services: who is acting and when, permissions, audit and exceptions. */
import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import type { DataOrigin } from "../../generated/prisma/enums";
import { RuleViolation } from "../../domain/errors";
import { can, ROLES, type Permission } from "../../domain/rbac";
import { INBOUND } from "../../domain/inbound";

export type Db = PrismaClient | Prisma.TransactionClient;

export interface Ctx {
  db: PrismaClient;
  userId: number;
  /** Server time for user actions; the simulated clock in the demonstration and seed. */
  at: Date;
  origin: DataOrigin;
}

export function fail(code: string, message: string): never {
  throw new RuleViolation(code, message);
}

export async function actor(ctx: Ctx, ...anyOf: Permission[]) {
  const user = await ctx.db.user.findUnique({ where: { id: ctx.userId } });
  if (!user?.active) fail("OPERATOR", "Unknown or inactive user.");
  if (!anyOf.some((p) => can(user.role, p))) fail("FORBIDDEN", `The ${ROLES[user.role]} role may not do this.`);
  return user;
}

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId: string;
  detail?: string;
  fromState?: string | null;
  toState?: string | null;
  quantity?: number;
  reason?: string;
  transactionId?: number;
}

export function audit(db: Db, user: { id: number; role: keyof typeof ROLES }, at: Date, entry: AuditEntry) {
  return db.auditLog.create({ data: { ...entry, userId: user.id, role: ROLES[user.role], occurredAt: at } });
}

/** One open exception per kind and record; repeating the mistake does not pile up rows. */
export async function raise(ctx: Ctx, e: { kind: string; severity?: "critical" | "high" | "warning"; entity: string; href: string; detail: string; skuCode?: string; locationCode?: string }) {
  const open = await ctx.db.opsException.findFirst({ where: { kind: e.kind, entity: e.entity, resolvedAt: null } });
  if (open) await ctx.db.opsException.update({ where: { id: open.id }, data: { occurrences: { increment: 1 } } });
  else await ctx.db.opsException.create({ data: { severity: "warning", ...e, openedAt: ctx.at, userId: ctx.userId } });
}

export async function resolveException(ctx: Ctx, id: number, resolution: string) {
  const user = await actor(ctx, "inbound.supervise");
  if (resolution.trim().length < 5) fail("REASON_REQUIRED", "Say how it was resolved (at least 5 characters).");
  const e = await ctx.db.opsException.update({ where: { id }, data: { resolvedAt: ctx.at, resolution, status: "RESOLVED" } });
  await audit(ctx.db, user, ctx.at, { action: "EXCEPTION_RESOLVE", entityType: "Exception", entityId: e.entity, reason: resolution });
}

export function needReason(reason: string | undefined | null): string {
  if (!reason || reason.trim().length < 5) fail("REASON_REQUIRED", "Give a reason of at least 5 characters.");
  return reason.trim();
}

export async function locationByCode(db: Db, code: string) {
  return (await db.location.findUnique({ where: { code } })) ?? fail("NOT_FOUND", `There is no location ${code}.`);
}

/** Staging spots with no stock, no unreceived pallet standing on them and no block. */
export async function freeStaging(db: Db) {
  const [spots, waiting] = await Promise.all([
    db.location.findMany({ where: { type: "INBOUND_STAGING" }, include: { balances: true }, orderBy: { code: "asc" } }),
    db.inboundPallet.findMany({ where: { receivedAt: null, stagingCode: { not: null } }, select: { stagingCode: true } }),
  ]);
  const taken = new Set(waiting.map((p) => p.stagingCode));
  return spots.filter((s) => !s.blocked && s.balances.length === 0 && !taken.has(s.code));
}

export async function nextLpnCode(db: Db) {
  const last = await db.lpn.findFirst({ where: { code: { startsWith: "LPN-" } }, orderBy: { code: "desc" } });
  return `LPN-${String((last ? Number(last.code.slice(4)) : 0) + 1).padStart(6, "0")}`;
}

export const QUARANTINE_PLAN = INBOUND.quarantinePositions;
