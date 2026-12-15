/** Reads the choices on an analytics screen from its address and checks what the viewer may see. */
import { DEPARTMENTS, SOURCES, type Source } from "../../domain/analytics/core";
import { analyticsWindow } from "../../domain/analytics/period";
import type { Filter } from "../../domain/analytics/metrics";
import { can, type Permission, type RoleCode } from "../../domain/rbac";
import { appNow, getDb } from "../db";
import { requireUser } from "../session";
import { factsFor } from "./facts";

export type Query = Record<string, string | string[] | undefined>;
export const one = (q: Query, key: string) => (Array.isArray(q[key]) ? q[key][0] : q[key]);

export async function analyticsContext(query: Query, permission: Permission | null, defaultSource: Source = "history") {
  const user = await requireUser();
  const allowed = permission === null || can(user.role, permission);
  const db = await getDb();
  const now = await appNow();
  const wanted = one(query, "data");
  const source: Source = wanted && wanted in SOURCES ? (wanted as Source) : defaultSource;
  const window = analyticsWindow(one(query, "range"), now.getTime(), one(query, "from"), one(query, "to"));
  const department = one(query, "dept");
  const filter: Filter = { start: window.start, end: window.end, department: department && department in DEPARTMENTS ? department : undefined };
  const facts = allowed ? await factsFor(source, db, now) : null;
  return { user, allowed, db, now, source, window, filter, previous: { ...filter, ...window.previous }, facts };
}

/** Names of colleagues are for supervisors and managers; others see roles and codes. */
export const seesPeople = (role: RoleCode) => can(role, "employee.view");
