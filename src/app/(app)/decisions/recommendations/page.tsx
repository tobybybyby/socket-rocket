import Link from "next/link";
import { AnalyticsForm } from "@/components/analytics/action-form";
import { DataNote, Denied, Filters, Screen } from "@/components/analytics/ui";
import { Empty, Section } from "@/components/page-parts";
import { recommendations } from "@/domain/analytics/insights";
import { can } from "@/domain/rbac";
import { analyticsContext, one, seesPeople } from "@/server/analytics/context";
import { recommendationExtra } from "@/server/analytics/reports";

export const metadata = { title: "Management recommendations" };

const TONE = { Critical: "bg-tone-danger text-tone-danger-fg", High: "bg-tone-warning text-tone-warning-fg", Medium: "bg-tone-info text-tone-info-fg", Low: "bg-muted" };

export default async function Recommendations({ searchParams }: PageProps<"/decisions/recommendations">) {
  const q = await searchParams;
  const { allowed, facts, filter, window, source, db, user } = await analyticsContext(q, "analytics.view");
  if (!allowed || !facts) return <Denied module="decisions" current="/decisions/recommendations" />;
  const [states, extra] = await Promise.all([db.recommendationState.findMany(), recommendationExtra(db, source)]);
  const state = new Map(states.map((s) => [s.key, s]));
  const all = recommendations(facts, filter, extra);
  const showDismissed = one(q, "dismissed") === "1";
  const list = all.filter((r) => showDismissed || state.get(r.key)?.status !== "DISMISSED");
  const hidden = all.length - list.length;
  const canReview = can(user.role, "recommendation.review");
  const people = canReview && seesPeople(user.role) ? await db.user.findMany({ where: { active: true, role: { in: ["SHIFT_SUPERVISOR", "WAREHOUSE_MANAGER", "INVENTORY_CONTROLLER", "MAINTENANCE_TECHNICIAN", "QC_INSPECTOR"] } }, orderBy: { name: "asc" } }) : [];
  return (
    <Screen module="decisions" current="/decisions/recommendations" title="Management recommendations" description="Produced by fixed rules from the evidence shown. Nothing is carried out automatically.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "assumption"]} />
      <Filters source={source} window={window} departments={false} />
      <Section title={`Recommendations (${list.length})`} actions={hidden || showDismissed ? <Link href={`/decisions/recommendations?data=${source}&range=${window.key}${showDismissed ? "" : "&dismissed=1"}`} className="text-xs text-primary hover:underline">{showDismissed ? "Hide dismissed" : `Show ${hidden} dismissed`}</Link> : undefined}>
        {!list.length ? <Empty>No rule is triggered in this period.</Empty> : (
          <ul className="space-y-3">
            {list.map((r) => {
              const s = state.get(r.key);
              return (
                <li key={r.key} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded px-1.5 text-xs font-semibold ${TONE[r.priority]}`}>{r.priority}</span>
                    <b>{r.issue}</b>
                    <span className="text-xs text-muted-foreground">{r.stage}</span>
                    {s && <span className="ml-auto rounded border px-1.5 text-xs">{s.status === "REVIEWED" ? "Reviewed" : s.status === "ASSIGNED" ? `Investigation: ${s.assigneeCode}` : `Dismissed: ${s.reason}`}</span>}
                  </div>
                  <dl className="mt-1 grid gap-x-3 gap-y-0.5 sm:grid-cols-[10rem_1fr]">
                    {([["Evidence", r.evidence.join(" · ")], ["Impact", r.impact], ["Suggested action", r.action], ["Estimated improvement", r.improvement ?? "Not calculable from the data"], ["Resources", r.resources], ["Data quality", r.dataQuality], ["Assumptions", r.assumptions]] as const).map(([a, v]) => <div key={a} className="contents"><dt className="text-xs text-muted-foreground">{a}</dt><dd>{v}</dd></div>)}
                  </dl>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    <Link href={r.href} className="font-medium text-primary hover:underline">View evidence and records</Link>
                    <Link href={`/map?zone=${r.zone}&layer=bottlenecks`} className="text-primary hover:underline">View zone in twin</Link>
                    {r.scenario && <Link href="/decisions/simulator" className="text-primary hover:underline">Compare a scenario (preset {r.scenario})</Link>}
                  </div>
                  {canReview && (
                    <AnalyticsForm action="review" className="mt-2 flex flex-wrap items-end gap-2 border-t pt-2">
                      <input type="hidden" name="key" value={r.key} />
                      <select name="assignee" defaultValue="" aria-label="Investigator" className="field text-xs"><option value="">Investigator</option>{people.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
                      <button name="status" value="ASSIGNED" className="rounded-md border px-2 py-1 text-xs">Assign investigation</button>
                      <button name="status" value="REVIEWED" className="rounded-md border px-2 py-1 text-xs">Mark reviewed</button>
                      <input name="reason" placeholder="Reason to dismiss" aria-label="Reason to dismiss" className="field text-xs" />
                      <button name="status" value="DISMISSED" className="rounded-md border px-2 py-1 text-xs">Dismiss</button>
                    </AnalyticsForm>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </Screen>
  );
}
