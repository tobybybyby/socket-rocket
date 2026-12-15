import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, localValue, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { COUNT_STAGES, COUNT_TYPES } from "@/domain/control";
import { can, ROLE_PERMISSIONS } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { countRows } from "@/server/control/views";

export const metadata: Metadata = { title: "Cycle Count Planning" };

export default async function Planning() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [rows, users, zones] = await Promise.all([countRows(db), db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } }), db.zone.findMany({ orderBy: { code: "asc" } })]);
  const counters = users.filter((u) => ROLE_PERMISSIONS[u.role].includes("count.perform") && u.onShift);
  const manage = can(user.role, "count.manage");
  const planned = rows.filter((r) => r.count.stage === "PLANNED");

  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/planning" title="Cycle Count Planning" description="A location and product can be in only one open count." />
      {manage && (
        <Section title="Plan a count">
          <ActionForm op="c.planCount" label="Create count" size="lg" className="flex flex-wrap items-end gap-3">
            <Field label="Type"><select name="type" defaultValue="LOCATION" className="field"><Options rows={Object.entries(COUNT_TYPES)} /></select></Field>
            <Field label="Locations (space separated)"><input name="locations" className="field w-56 font-mono" /></Field>
            <Field label="Products (space separated)"><input name="skus" className="field w-44 font-mono" /></Field>
            <Field label="Licence plate"><input name="lpn" className="field w-32 font-mono" /></Field>
            <Field label="Zone"><select name="zone" className="field"><Options placeholder="Any" rows={zones.map((z) => [z.code, z.name])} /></select></Field>
            <Field label="Value class"><select name="abcClass" className="field"><Options placeholder="Any" rows={[["A", "A"], ["B", "B"], ["C", "C"]]} /></select></Field>
            <Field label="Locations at most"><input name="limit" type="number" min={1} max={100} className="field w-24" /></Field>
            <Field label="Counter"><select name="assigneeId" className="field"><Options placeholder="Choose at release" rows={counters.map((u) => [u.id, u.name])} /></select></Field>
            <Field label="Priority"><input name="priority" type="number" defaultValue={50} className="field w-20" /></Field>
            <Field label="Recount above, %"><input name="recountPct" type="number" defaultValue={2} className="field w-24" /></Field>
            <Field label="Count on"><input name="plannedFor" type="datetime-local" defaultValue={localValue(now)} className="field" /></Field>
          </ActionForm>
        </Section>
      )}
      <Section title={`Waiting for release (${planned.length})`}>
        <Grid
          head={["Count", "Type", "Locations", "Count on", "Priority", "Status", "Release"]}
          empty="Nothing is waiting."
          rows={planned.map((r) => [
            <CodeLink key="c" href={`/control/counts/${r.count.countNo}`}>{r.count.countNo}</CodeLink>, COUNT_TYPES[r.count.type as keyof typeof COUNT_TYPES],
            r.count.lines.map((l) => l.locationCode).slice(0, 4).join(", ") + (r.count.lines.length > 4 ? ` +${r.count.lines.length - 4}` : ""),
            when(r.count.plannedFor), r.count.priority, <Tag key="s">{COUNT_STAGES[r.count.stage as keyof typeof COUNT_STAGES]}</Tag>,
            manage ? (
              <ActionForm key="r" op="c.releaseCount" data={{ countNo: r.count.countNo }} label="Release">
                <select name="assigneeId" defaultValue={r.count.assigneeId ?? ""} aria-label="Counter" className="field"><Options placeholder="Any counter" rows={counters.map((u) => [u.id, u.name])} /></select>
              </ActionForm>
            ) : "–",
          ])}
        />
      </Section>
    </div>
  );
}
