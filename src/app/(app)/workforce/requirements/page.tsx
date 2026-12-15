import { Simulator } from "@/components/analytics/simulator";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Denied, Screen } from "@/components/analytics/ui";
import { Section } from "@/components/page-parts";
import { calculate, PRESETS } from "@/domain/analytics/planning";
import { analyticsContext } from "@/server/analytics/context";

export const metadata = { title: "Labour requirements" };

export default async function Requirements({ searchParams }: PageProps<"/workforce/requirements">) {
  const { allowed } = await analyticsContext(await searchParams, "workforce.view", "recorded");
  if (!allowed) return <Denied module="workforce" current="/workforce/requirements" />;
  const std = calculate(PRESETS.A.inputs);
  const q4 = calculate(PRESETS.B.inputs);
  return (
    <Screen module="workforce" current="/workforce/requirements" title="Labour requirements" description="Picking labour from demand, zone mix and documented rates, with the two dispatch waves.">
      <DataNote source="recorded" kinds={["benchmark", "assumption", "calculated", "scenario"]} extra="Calculator only: it reads no orders or stock." />
      <Section title="Documented design day" description="Theoretical picking labour, not a staffing schedule">
        <DataTable search={false} head={["Measure", "Standard day", "Q4 (×1.3)"]} rows={[
          ["Full-carton lines at 60 per hour, h", +std.hours.carton.toFixed(2), +q4.hours.carton.toFixed(2)],
          ["Carton-flow lines at 99 per hour, h", +std.hours.flow.toFixed(2), +q4.hours.flow.toFixed(2)],
          ["Wire lines at 65 per hour, h", +std.hours.wire.toFixed(2), +q4.hours.wire.toFixed(2)],
          ["Picking labour, h", std.hours.picking.toFixed(2), q4.hours.picking.toFixed(2)],
          ["Wave 1: 30% in 2 h, concurrent pickers", std.waves[0].concurrent.toFixed(2), q4.waves[0].concurrent.toFixed(2)],
          ["Wave 2: 70% in 3.5 h, concurrent pickers", std.waves[1].concurrent.toFixed(2), q4.waves[1].concurrent.toFixed(2)],
          ["Wave 2 whole people, pooled / by zone", `${std.waves[1].pooled} / ${std.waves[1].byZone}`, `${q4.waves[1].pooled} / ${q4.waves[1].byZone}`],
        ] satisfies Cell[][]} />
      </Section>
      <Simulator mode="requirements" saved={[]} canSave={false} rates={null} />
    </Screen>
  );
}
