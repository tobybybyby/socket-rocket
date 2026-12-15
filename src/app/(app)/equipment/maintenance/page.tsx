import { inFleet } from "@/config/fleet";
import type { Metadata } from "next";
import { dong, Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, localValue, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { MAINTENANCE_DAYS, WCS_LABEL } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Equipment Maintenance" };

export default async function Maintenance() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [orders, equipment] = await Promise.all([db.maintenanceOrder.findMany({ orderBy: { id: "desc" }, take: 200 }), db.equipment.findMany({ where: inFleet, orderBy: { code: "asc" } })]);
  const name = (id: number) => equipment.find((e) => e.id === id)?.code ?? "–";
  const manage = can(user.role, "maintenance.manage");
  const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const calendar = Array.from({ length: 28 }, (_, i) => new Date(now.getTime() + i * 86_400_000));

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/maintenance" title="Equipment Maintenance" description={`${WCS_LABEL}. Service intervals are configurable demonstration values, not manufacturer figures.`} />
      <Section title="Next four weeks" description="Planned work orders and service due dates.">
        <ol className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-7">
          {calendar.map((d) => {
            const due = equipment.filter((e) => e.nextMaintenanceAt && dayKey(e.nextMaintenanceAt) === dayKey(d));
            const planned = orders.filter((o) => dayKey(o.plannedStart) === dayKey(d) && o.status !== "CANCELLED");
            return (
              <li key={dayKey(d)} className={`min-h-16 rounded-md border p-1.5 text-xs ${dayKey(d) === dayKey(now) ? "border-primary" : ""}`}>
                <span className="block text-muted-foreground">{dayKey(d).slice(5)}</span>
                {planned.map((o) => <span key={o.id} className="block truncate rounded bg-tone-special px-1 text-tone-special-fg">{o.code} {name(o.equipmentId)}</span>)}
                {due.map((e) => <a key={e.id} href={`/equipment?device=${e.code}`} className="block truncate rounded bg-tone-warning px-1 text-tone-warning-fg">Due {e.code}</a>)}
              </li>
            );
          })}
        </ol>
      </Section>

      {manage && (
        <Section title="Plan work">
          <ActionForm op="c.workOrder" label="Create work order" size="lg" className="flex flex-wrap items-end gap-3">
            <Field label="Equipment"><select name="device" className="field"><Options rows={equipment.map((e) => [e.code, `${e.code} ${e.type}`])} /></select></Field>
            <Field label="Category"><select name="category" className="field"><Options rows={[["PREVENTIVE", "Preventive"], ["CORRECTIVE", "Corrective"], ["INSPECTION", "Inspection"]]} /></select></Field>
            <Field label="Condition or work"><input name="condition" required minLength={5} className="field w-64" /></Field>
            <Field label="Priority"><select name="priority" defaultValue="Normal" className="field"><Options rows={[["Low", "Low"], ["Normal", "Normal"], ["High", "High"]]} /></select></Field>
            <Field label="Technician"><input name="technician" className="field w-40" /></Field>
            <Field label="Planned start"><input name="plannedStart" type="datetime-local" defaultValue={localValue(now)} className="field" /></Field>
            <Field label="Estimated cost, ₫"><input name="cost" type="number" min={0} className="field w-32" /></Field>
          </ActionForm>
        </Section>
      )}

      <Section title={`Work orders (${orders.length})`}>
        <Grid
          head={["Work order", "Equipment", "Category", "Condition", "Priority", "Technician", "Planned", "Started", "Completed", "Cost", "Resolution", "Status", ""]}
          empty="No work order yet."
          rows={orders.map((o) => [
            o.code, <CodeLink key="e" href={`/equipment?device=${name(o.equipmentId)}`}>{name(o.equipmentId)}</CodeLink>, o.category.toLowerCase(), o.condition, o.priority.toLowerCase(), o.technician ?? "–",
            when(o.plannedStart), when(o.actualStart), when(o.completedAt), o.estCostVnd == null ? "–" : dong(o.estCostVnd), o.resolution ?? "–",
            <Tag key="s" tone={o.status === "CLOSED" ? "success" : o.status === "AWAITING_APPROVAL" ? "warning" : "info"}>{o.status.replaceAll("_", " ").toLowerCase()}</Tag>,
            manage ? (
              <span key="a" className="flex gap-1">
                {o.status === "PLANNED" && <ActionForm op="c.startWork" data={{ wo: o.code }} label="Start" variant="outline" />}
                {o.status === "IN_PROGRESS" && <ActionDialog op="c.completeWork" data={{ wo: o.code }} label="Complete" submit="Record"><Field label="What was done"><input name="resolution" required minLength={5} className="field" /></Field></ActionDialog>}
                {o.status === "AWAITING_APPROVAL" && <ActionForm op="c.returnToService" data={{ wo: o.code }} label="Return to service" />}
              </span>
            ) : "",
          ])}
        />
      </Section>
      <Section title="Proposed service intervals">
        <Grid head={["Equipment type", "Every"]} empty="" rows={Object.entries(MAINTENANCE_DAYS).map(([type, days]) => [type, `${days} days`])} />
      </Section>
    </div>
  );
}
