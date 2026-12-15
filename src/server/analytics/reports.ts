/**
 * Management reports. Each is built from the same functions as the dashboards, so the figures on
 * screen, in print and in the export are the same figures.
 */
import { BRAND } from "@/config/brand";
import { COST_STATUS, costs } from "../../domain/analytics/cost";
import { PROVENANCE, SOURCES, STAGES, type Facts, type Source } from "../../domain/analytics/core";
import { definition } from "../../domain/analytics/dictionary";
import { bottlenecks } from "../../domain/analytics/insights";
import { capacityHistory, delayReasons, departmentProductivity, equipmentStats, kpiValues, processStages, series, timeFor, type Filter, type KpiKey } from "../../domain/analytics/metrics";
import { isoDay } from "../../domain/period";
import { can, type RoleCode } from "../../domain/rbac";
import type { PrismaClient } from "../../generated/prisma/client";
import { loadRates } from "./service";

export async function recommendationExtra(db: PrismaClient, source: Source) {
  // Current open work belongs to the application records, not to the synthetic history.
  if (source === "history") return { openReplenishment: 0, openExceptions: 0 };
  const [openReplenishment, openExceptions] = await Promise.all([
    db.task.count({ where: { type: "REPLENISHMENT", completedAt: null, status: { not: "CANCELLED" } } }),
    db.opsException.count({ where: { resolvedAt: null, closedAt: null } }),
  ]);
  return { openReplenishment, openExceptions };
}

export const REPORTS = {
  daily: { title: "Daily operations report", range: "yesterday", sections: ["kpis", "stages", "constraints", "delays"] },
  weekly: { title: "Weekly performance report", range: "7d", sections: ["kpis", "trend", "constraints", "productivity"] },
  monthly: { title: "Monthly management report", range: "30d", sections: ["kpis", "trend", "capacity", "constraints", "equipment", "cost"] },
  quarterly: { title: "Quarterly capacity report", range: "quarter", sections: ["capacity", "trend"] },
  workforce: { title: "Workforce productivity report", range: "30d", sections: ["labour", "productivity", "delays"] },
  accuracy: { title: "Inventory accuracy report", range: "30d", sections: ["counts"] },
  downtime: { title: "Equipment downtime report", range: "30d", sections: ["equipment", "failures"] },
  cost: { title: "Warehouse cost report", range: "30d", sections: ["cost"] },
  quality: { title: "Quality and returns report", range: "30d", sections: ["quality", "trend"] },
} as const;
export type ReportKey = keyof typeof REPORTS;

export interface ReportTable { name: string; head: string[]; rows: (string | number)[][] }

const r = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "Insufficient data" : Math.round(v * 100) / 100);
const HEADLINE: KpiKey[] = ["fill", "otif", "accuracy", "reserve", "productivity", "utilisation", "cycle", "throughput", "availability"];

export async function buildReport(db: PrismaClient, facts: Facts, key: ReportKey, filter: Filter, previous: Filter, role: RoleCode) {
  const report = REPORTS[key];
  const tables: ReportTable[] = [];
  const now = kpiValues(facts, filter);
  const before = kpiValues(facts, previous);
  const q = facts.quality.filter((x) => x.at >= filter.start && x.at < filter.end);
  for (const section of report.sections as readonly string[]) {
    if (section === "kpis")
      tables.push({ name: "Key indicators", head: ["Indicator", "Current", "Previous period", "Unit", "Sample"], rows: HEADLINE.map((k) => [definition(k)!.name, r(now[k].value), r(before[k].value), now[k].unit, now[k].sample]) });
    if (section === "trend")
      tables.push({ name: "Trend", head: ["Period from", "Inbound pallets", "Outbound pallets", "Orders due", "Orders dispatched", "Reserve %", "Utilisation %", "Efficiency %", "Defective units", "Returned lines"], rows: series(facts, filter).map((s) => [s.label, s.inbound, s.outbound, s.planned, s.completed, r(s.reserve), r(s.utilisation), r(s.productivity), s.defects, s.returns]) });
    if (section === "stages")
      tables.push({ name: "Process stages", head: ["Stage", "Completed", "Open", "Average min", "P90 min", "Average wait min"], rows: processStages(facts, filter).map((s) => [s.label, s.tasks, s.wip, r(s.avg), r(s.p90), r(s.wait)]) });
    if (section === "constraints")
      tables.push({ name: "Constraints", head: ["Stage", "Score", "Average wait min", "Blocked h", "Recorded reasons", "Action"], rows: bottlenecks(facts, filter).slice(0, 8).map((b) => [b.label, b.score, r(b.waitMin), r(b.blockedHours), b.confirmed.join("; ") || "none recorded", b.action]) });
    if (section === "delays")
      tables.push({ name: "Delay reasons", head: ["Reason", "Hours", "Cumulative %"], rows: delayReasons(facts, filter).map((d) => [d.reason, d.hours, d.cumulative]) });
    if (section === "productivity")
      tables.push({ name: "Output by activity", head: ["Activity", "Per labour hour", "Unit", "Labour hours", "Tasks", "Against standard %"], rows: departmentProductivity(facts, filter).map((p) => [STAGES[p.stage], r(p.perHour), p.unit, r(p.hours), p.samples, r(p.efficiency)]) });
    if (section === "labour") {
      const t = timeFor(facts, filter);
      tables.push({ name: "Labour time", head: ["Measure", "Value"], rows: [["Scheduled h", r(t.scheduled / 3_600_000)], ["Net eligible h", r(t.net / 3_600_000)], ["Direct utilisation %", r(t.direct)], ["Operational utilisation %", r(t.operational)], ["Waiting ratio %", r(t.waiting)], ["Travel ratio %", r(t.travel)], ["Classification coverage %", r(t.coverage)], ["People with scheduled time", t.byUser.size]] });
    }
    if (section === "capacity")
      tables.push({ name: "Capacity", head: ["Area", "Capacity", "Unit", "Average daily", "Peak", "Days above 85%", "Days with data"], rows: capacityHistory(facts, filter).map((c) => [c.label, c.capacity, c.unit, r(c.average), r(c.peak), c.above85, c.days]) });
    if (section === "equipment")
      tables.push({ name: "Equipment", head: ["Unit", "Type", "Spare", "Scheduled h", "Unplanned h", "Planned h", "Failures", "Availability %", "MTTR h"], rows: equipmentStats(facts, filter).map((e) => [e.code, e.type, e.spare ? "yes" : "no", r(e.scheduled), r(e.unplanned), r(e.planned), e.failures, r(e.availability), r(e.mttr)]) });
    if (section === "failures")
      tables.push({ name: "Downtime events", head: ["Date", "Unit", "Kind", "Hours", "Reason"], rows: facts.downtime.filter((d) => d.start >= filter.start && d.start < filter.end).map((d) => [isoDay(d.start), d.equipment, d.category.toLowerCase(), r(((d.end ?? facts.now) - d.start) / 3_600_000), d.reason]) });
    if (section === "counts")
      tables.push({ name: "Cycle counts", head: ["Date", "Reference", "SKU", "Locations counted", "With variance"], rows: q.filter((x) => x.kind === "count").map((x) => [x.day, x.ref, x.sku ?? "–", x.quantity, x.bad]) });
    if (section === "quality")
      tables.push({ name: "Quality events", head: ["Date", "Kind", "Reference", "Quantity", "Bad", "Cause"], rows: q.filter((x) => x.kind !== "count").map((x) => [x.day, x.kind, x.ref, x.quantity, x.bad, x.attributable ?? "not established"]) });
    if (section === "cost" && can(role, "cost.view")) {
      const c = costs(facts, filter, await loadRates(db));
      tables.push({ name: "Cost summary", head: ["Measure", "VND"], rows: [["Operating cost", r(c.operating)], ["Cost per order", r(c.perOrder)], ["Cost per picked line", r(c.perLine)], ["Cost per pallet moved", r(c.perPallet)], ["Partial: missing rates", c.missing.join("; ") || "none"]] });
      tables.push({ name: "Cost lines", head: ["Component", "Activity", "Basis", "VND", "Rate status"], rows: c.lines.map((l) => [l.component, l.group, l.basis, Math.round(l.amount), COST_STATUS[l.status]]) });
    }
  }
  const kpiNames = HEADLINE.map((k) => definition(k)!);
  const meta: [string, string][] = [
    ["Report", report.title],
    ["Prepared with", `${BRAND.fullName} – ${BRAND.tagline}`],
    ["Warehouse", "SOCKET-ROCKET electrical-supplies warehouse (design model)"],
    ["Period", `${isoDay(filter.start)} to ${isoDay(Math.max(filter.start, filter.end - 1))}`],
    ["Compared with", `${isoDay(previous.start)} to ${isoDay(Math.max(previous.start, previous.end - 1))}`],
    ["Filters", filter.department ? `Department: ${filter.department}` : "None"],
    ["Data source", `${SOURCES[facts.source].label}. ${SOURCES[facts.source].note}`],
    ["Figure types", [PROVENANCE[facts.source === "history" ? "synthetic" : "recorded"], PROVENANCE.calculated, PROVENANCE.benchmark, PROVENANCE.assumption].join("; ")],
    ["Generated", new Date(facts.now).toLocaleString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" })],
    ["Assumptions", "07:00–16:00 day shift; scheduled time comes from the roster, not attendance; on time means delivered within 2 hours of the due time."],
    ["Detail available", facts.source === "history" ? "Activity and order level in memory; occupancy figures are daily synthetic aggregates with no source transactions." : "Source records in the application database."],
  ];
  return { title: report.title, meta, tables, definitions: kpiNames.map((d) => [d.name, d.formula] as [string, string]) };
}
export type Report = Awaited<ReturnType<typeof buildReport>>;

const cell = (v: string | number) => {
  // A leading =, +, - or @ would be run as a formula by a spreadsheet.
  const s = typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (report: Report) =>
  "﻿" +
  [...report.meta.map((m) => m.map(cell).join(",")), ...report.tables.flatMap((t) => ["", cell(t.name), t.head.map(cell).join(","), ...t.rows.map((row) => row.map(cell).join(","))]), "", "KPI definitions", ...report.definitions.map((d) => d.map(cell).join(","))].join("\r\n");

const xml = (v: unknown) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sheet = (name: string, rows: (string | number)[][]) =>
  `<Worksheet ss:Name="${xml(name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}"><Table>${rows.map((row) => `<Row>${row.map((v) => `<Cell><Data ss:Type="${typeof v === "number" ? "Number" : "String"}">${xml(v)}</Data></Cell>`).join("")}</Row>`).join("")}</Table></Worksheet>`;
/** SpreadsheetML, which Excel opens directly: one sheet per table. */
export const toExcel = (report: Report) =>
  `<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${[sheet("About", [...report.meta, ["", ""], ["KPI", "Formula"], ...report.definitions]), ...report.tables.map((t) => sheet(t.name, [t.head, ...t.rows]))].join("")}</Workbook>`;
