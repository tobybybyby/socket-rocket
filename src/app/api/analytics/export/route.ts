/** Downloads a report as CSV or as a spreadsheet. The same permission as the screen applies. */
import { analyticsContext } from "@/server/analytics/context";
import { buildReport, REPORTS, toCsv, toExcel, type ReportKey } from "@/server/analytics/reports";

export async function GET(request: Request) {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const key = q.report in REPORTS ? (q.report as ReportKey) : "daily";
  const { allowed, facts, filter, previous, db, user } = await analyticsContext({ ...q, range: q.range ?? REPORTS[key].range }, "analytics.view");
  if (!allowed || !facts) return new Response("Your role may not export analytics.", { status: 403 });
  const report = await buildReport(db, facts, key, filter, previous, user.role);
  const excel = q.format === "xls";
  return new Response(excel ? toExcel(report) : toCsv(report), {
    headers: {
      "Content-Type": excel ? "application/vnd.ms-excel; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="socket-rocket-${key}-${facts.source}.${excel ? "xls" : "csv"}"`,
      "Cache-Control": "no-store",
    },
  });
}
