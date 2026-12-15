import type { Metadata } from "next";
import { Meter, Tag } from "@/components/control/parts";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { COUNT_STAGES, COUNT_TYPES } from "@/domain/control";
import { getDb } from "@/server/db";
import { countRows } from "@/server/control/views";

export const metadata: Metadata = { title: "Active Counts" };

export default async function Counts() {
  const rows = await countRows(await getDb());
  const active = rows.filter((r) => ["RELEASED", "COUNTING", "SUBMITTED", "RECOUNT"].includes(r.count.stage));
  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/counts" title="Active Counts" description="Open a released count on the handheld to count it." />
      <Section title={`Active (${active.length})`}>
        <Grid
          head={["Count", "Type", "Counter", "Progress", "Released", "Status"]}
          empty="No count is released. Plan and release one first."
          rows={active.map((r) => [
            <CodeLink key="c" href={`/control/counts/${r.count.countNo}`}>{r.count.countNo}</CodeLink>, COUNT_TYPES[r.count.type as keyof typeof COUNT_TYPES], r.assignee?.name ?? "Any",
            <div key="m" className="w-48"><Meter label="Lines" value={r.counted} max={r.count.lines.length} text={`${r.counted}/${r.count.lines.length}`} /></div>,
            when(r.count.releasedAt), <Tag key="s">{COUNT_STAGES[r.count.stage as keyof typeof COUNT_STAGES]}</Tag>,
          ])}
        />
      </Section>
    </div>
  );
}
