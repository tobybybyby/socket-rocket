import { Simulator, type Saved } from "@/components/analytics/simulator";
import { DataNote, Denied, Screen } from "@/components/analytics/ui";
import type { Inputs } from "@/domain/analytics/planning";
import { can } from "@/domain/rbac";
import { analyticsContext } from "@/server/analytics/context";
import { loadRates } from "@/server/analytics/service";

export const metadata = { title: "What-if simulator" };

export default async function SimulatorPage({ searchParams }: PageProps<"/decisions/simulator">) {
  const { allowed, db, user } = await analyticsContext(await searchParams, "analytics.view", "recorded");
  if (!allowed) return <Denied module="decisions" current="/decisions/simulator" />;
  const saved: Saved[] = (await db.savedScenario.findMany({ orderBy: { name: "asc" } })).map((s) => ({ id: s.id, name: s.name, inputs: JSON.parse(s.inputs) as Inputs }));
  return (
    <Screen module="decisions" current="/decisions/simulator" title="What-if simulator" description="Change demand, people, rates, equipment or space and compare with a baseline.">
      <DataNote source="recorded" kinds={["scenario", "benchmark", "assumption", "calculated"]} extra="A scenario is arithmetic on the inputs shown. It reads no live stock and never changes inventory, tasks or assignments." />
      <Simulator mode="scenarios" saved={saved} canSave={can(user.role, "scenario.manage")} rates={can(user.role, "cost.view") ? await loadRates(db) : null} />
    </Screen>
  );
}
