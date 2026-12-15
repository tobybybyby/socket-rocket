/** The Control Tower's short management view. Each figure opens the screen it comes from. */
import Link from "next/link";
import { Stat, Stats } from "@/components/inbound/parts";
import { bottlenecks, recommendations } from "@/domain/analytics/insights";
import { dueOrders } from "@/domain/analytics/metrics";
import { BASELINE, calculate } from "@/domain/analytics/planning";
import { DAY_MS } from "@/domain/period";
import { recordedFacts } from "@/server/analytics/facts";
import { recommendationExtra } from "@/server/analytics/reports";
import { liveBoard } from "@/server/analytics/workforce";
import type { PrismaClient } from "@/generated/prisma/client";

export async function TowerWorkforce({ db, now }: { db: PrismaClient; now: Date }) {
  const facts = await recordedFacts(db, now);
  const filter = { start: now.getTime() - 30 * DAY_MS, end: now.getTime() + 1 };
  const [board, extra] = await Promise.all([liveBoard(db, facts, now), recommendationExtra(db, "recorded")]);
  const top = bottlenecks(facts, filter)[0];
  const atRisk = dueOrders({ ...facts, now: now.getTime() + DAY_MS }, { start: filter.start, end: now.getTime() + DAY_MS }).filter((o) => !o.dispatchedAt && o.dueAt <= now.getTime() + 2 * 3_600_000).length;
  const need = calculate(BASELINE).hours.total;
  const present = board.members.filter((m) => m.rostered && m.status !== "Offline").length;
  return (
    <section aria-label="Workforce and decisions" className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Workforce and decisions</h2>
        <Link href="/performance" className="text-xs font-medium text-primary hover:underline">Performance analytics</Link>
      </div>
      <Stats>
        <Stat label="Available now" value={board.kpis.available} unit={`of ${board.kpis.scheduled} rostered`} href="/workforce" />
        <Stat label="Utilisation today" value={board.kpis.utilisation === null ? "–" : `${Math.round(board.kpis.utilisation)}%`} href="/workforce/history?data=recorded&range=today" />
        <Stat label="Main bottleneck" value={top ? top.label : "None"} href="/decisions?data=recorded" />
        <Stat label="Orders at risk" value={atRisk} unit="due within 2 h" href="/outbound" tone={atRisk ? "warning" : "neutral"} />
        <Stat label="Labour, design day" value={`${Math.round(need)} of ${Math.round(present * (BASELINE.shiftHours - BASELINE.breakHours))} h`} unit="needed / available" href="/workforce/requirements" />
        <Stat label="Recommendations" value={recommendations(facts, filter, extra).length} unit="from records" href="/decisions/recommendations?data=recorded" />
      </Stats>
    </section>
  );
}
