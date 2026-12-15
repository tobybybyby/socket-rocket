import type { Metadata } from "next";
import { EquipmentCard } from "@/components/control/equipment-card";
import { hours, num, Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section, Sparkline } from "@/components/page-parts";
import { EQUIPMENT_STATUS, WCS_LABEL } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { equipmentTotals, equipmentView } from "@/server/control/views";

export const metadata: Metadata = { title: "Equipment Overview" };

export default async function Equipment({ searchParams }: PageProps<"/equipment">) {
  const device = String((await searchParams).device ?? "");
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const v = await equipmentView(db, now);
  const t = equipmentTotals(v.rows);
  const count = (...states: string[]) => v.rows.filter((r) => states.includes(r.e.status)).length;
  const types = [...new Set(v.rows.map((r) => r.e.type))];
  const due = v.rows.filter((r) => r.e.nextMaintenanceAt && r.e.nextMaintenanceAt.getTime() - now.getTime() < 14 * 86_400_000);
  const s = v.rows.find((r) => r.e.code === device);
  const events = s ? await db.deviceEvent.findMany({ where: { equipmentId: s.e.id }, orderBy: { id: "desc" }, take: 20 }) : [];
  const daily = s
    ? Array.from({ length: 7 }, (_, i) => {
        const from = now.getTime() - (7 - i) * 86_400_000;
        return s.history
          .filter((h) => h.startedAt && h.completedAt && h.completedAt.getTime() > from && h.completedAt.getTime() <= from + 86_400_000)
          .reduce((n, h) => n + (h.completedAt!.getTime() - h.startedAt!.getTime()) / 60_000, 0);
      })
    : [];
  const pct = (x: number | null) => (x === null ? "Insufficient data" : `${num(x, 1)}%`);
  const span = (x: number | null) => (x === null ? "Insufficient data" : hours(x));

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment" title="Equipment Overview" description={`${WCS_LABEL}. Zones are where a unit works, not tracked movement.`} />
      <Stats>
        <Stat label="Registered" value={v.rows.length} />
        <Stat label="Available" value={count("Available")} tone="success" />
        <Stat label="Active" value={count("Operating", "Assigned")} />
        <Stat label="Idle, paused or charging" value={count("Idle", "Charging", "Paused")} />
        <Stat label="Unavailable" value={v.rows.filter((r) => r.unavailable).length} tone={v.rows.some((r) => r.unavailable) ? "danger" : "success"} />
        <Stat label="Faults" value={count("Fault")} tone={count("Fault") ? "danger" : "success"} />
        <Stat label="Utilisation, 7 days" value={t.utilisationPct === null ? "–" : `${num(t.utilisationPct, 1)}%`} note={t.utilisationPct === null ? "Insufficient data" : "Units with task times"} />
        <Stat label="Downtime, 7 days" value={hours(t.downtimeHours)} href="/equipment/downtime" />
        <Stat label="Service due in 14 days" value={due.length} tone={due.length ? "warning" : "neutral"} href="/equipment/maintenance" />
      </Stats>

      {s && (
        <Section title={`${s.e.code} · ${s.e.name ?? s.e.type}`} description={s.e.spec ?? "No specification recorded."} actions={<Tag>{s.e.status}</Tag>}>
          <Facts
            items={[
              ["Type", s.e.type], ["Zone", s.e.zone ?? "–"], ["Assigned to", s.user?.name ?? "Nobody"], ["Current task", s.active ? `TSK-${s.active.id} ${s.active.type.toLowerCase()}` : "–"],
              ["Availability, 7 days", pct(s.metrics.availabilityPct)], ["Utilisation, 7 days", pct(s.metrics.utilisationPct)], ["Mean time between failures", span(s.metrics.mtbfHours)], ["Mean time to repair", span(s.metrics.mttrHours)],
              ["Failure downtime", hours(s.metrics.failureHours)], ["Planned downtime", hours(s.metrics.plannedHours)], ["Charging", hours(s.metrics.chargingHours)], ["Next maintenance", when(s.e.nextMaintenanceAt)],
            ]}
          />
          <div className="mt-3 flex flex-wrap items-end gap-2">
            {can(user.role, "equipment.report") && s.e.status !== "Fault" && (
              <ActionDialog op="c.equipmentFault" data={{ device: s.e.code }} label="Report fault" variant="default" submit="Report"><Field label="What is wrong"><input name="note" required minLength={5} className="field" /></Field></ActionDialog>
            )}
            {can(user.role, "equipment.report") && !["Fault", "Maintenance"].includes(s.e.status) && (
              <ActionForm op="c.equipmentStatus" data={{ device: s.e.code }} label="Set status">
                <select name="status" aria-label="New status" defaultValue={s.e.status} className="field"><Options rows={EQUIPMENT_STATUS.filter((x) => x !== "Fault").map((x) => [x, x])} /></select>
              </ActionForm>
            )}
            {(can(user.role, "equipment.manage") || can(user.role, "outbound.supervise")) && !s.unavailable && (
              <ActionForm op="c.assignEquipment" data={{ device: s.e.code }} label="Assign">
                <select name="userId" aria-label="Operator" defaultValue={s.e.assignedUserId ?? ""} className="field"><Options placeholder="Release" rows={v.users.filter((u) => u.active && u.onShift).map((u) => [u.id, u.name])} /></select>
              </ActionForm>
            )}
            <CodeLink href="/equipment/maintenance">Maintenance work orders</CodeLink>
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <div>
              <h3 className="mb-2 text-sm font-semibold">Timeline</h3>
              <Grid head={["When", "Status"]} empty="No status change recorded." rows={events.map((e) => [when(e.occurredAt), e.payload])} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Minutes on tasks, last 7 days</h3>
              <Sparkline points={daily} label={`Task minutes per day: ${daily.map((d) => Math.round(d)).join(", ")}`} />
              <h3 className="mt-3 mb-2 text-sm font-semibold">Task history</h3>
              <Grid head={["Task", "Type", "Status", "Done"]} empty="No task has used this equipment." rows={s.history.slice(0, 8).map((h) => [<CodeLink key="t" href={`/inbound/task/${h.id}`}>{`TSK-${h.id}`}</CodeLink>, h.type.toLowerCase(), h.status.toLowerCase(), when(h.completedAt)])} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Downtime</h3>
              <Grid head={["Kind", "From", "To", "Reason"]} empty="No downtime recorded." rows={s.spans.slice(0, 8).map((d) => [d.category.toLowerCase(), when(d.startedAt), d.endedAt ? when(d.endedAt) : "Still down", d.reason])} />
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Maintenance and exceptions</h3>
              <Grid
                head={["Record", "Detail", "State"]}
                empty="Nothing recorded."
                rows={[
                  ...s.orders.map((o) => [o.code, o.condition, o.status.replaceAll("_", " ").toLowerCase()]),
                  ...s.exceptions.map((x) => [<CodeLink key="x" href={`/exceptions?id=${x.id}`}>{`EX-${x.id}`}</CodeLink>, x.detail, x.severity]),
                ]}
              />
            </div>
          </div>
        </Section>
      )}

      {types.map((type) => (
        <Section key={type} title={`${type} (${v.rows.filter((r) => r.e.type === type).length})`}>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {v.rows.filter((r) => r.e.type === type).map((r) => <EquipmentCard key={r.e.id} r={r} selected={r.e.code === device} />)}
          </div>
        </Section>
      ))}
    </div>
  );
}
