/** Zone overlays of the twin. Zone totals only: no person appears in them. */
import { analyticsContext } from "@/server/analytics/context";
import { zoneMetrics } from "@/server/analytics/zones";

export async function GET(request: Request) {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const { facts, filter, window } = await analyticsContext(q, null);
  return Response.json(zoneMetrics(facts!, filter, window.key), { headers: { "Cache-Control": "no-store" } });
}
