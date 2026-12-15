import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { WCS_LABEL } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { SCALE_CONDITIONS } from "@/server/control/equipment";

export const metadata: Metadata = { title: "Scale Monitoring" };

export default async function Scales() {
  const user = await requireUser();
  const db = await getDb();
  const [scales, cartons, commands, orders] = await Promise.all([
    db.equipment.findMany({ where: { type: { contains: "scale" } }, orderBy: { code: "asc" } }),
    db.handlingUnit.findMany({ where: { measuredKg: { not: null } }, orderBy: { id: "desc" }, take: 40 }),
    db.wcsCommand.findMany({ where: { command: "WEIGH" }, orderBy: { id: "desc" }, take: 20 }),
    db.maintenanceOrder.findMany({ where: { status: "CLOSED" }, orderBy: { id: "desc" } }),
  ]);
  const down = (s: string) => ["Fault", "Offline", "Maintenance"].includes(s);
  const control = can(user.role, "equipment.manage") || can(user.role, "inventory.pack");

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/scales" title="Scale Monitoring" description={`${WCS_LABEL}. Tolerance ±2%. An unavailable scale never reports success.`} />
      <Section title="Scales">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {scales.map((s) => {
            const last = orders.find((o) => o.equipmentId === s.id);
            return (
              <div key={s.id} className="panel space-y-2 p-3 text-sm">
                <p className="flex justify-between gap-2"><span className="font-semibold">{s.code}</span><Tag>{s.status === "Simulated" ? "Available" : s.status}</Tag></p>
                <p className="text-xs text-muted-foreground">{s.name ?? s.type} · {s.zone ?? "station not set"} · connection {down(s.status) ? "lost (simulated)" : "up (simulated)"} · last simulated calibration {last?.completedAt ? when(last.completedAt) : "not recorded"}</p>
                {control && (
                  <ActionForm op="c.scaleReading" data={{ device: s.code }} label="Run test reading">
                    <Field label="Condition"><select name="condition" className="field"><Options rows={Object.entries(SCALE_CONDITIONS)} /></select></Field>
                    <Field label="Expected kg"><input name="expected" type="number" step="0.01" min={0.01} defaultValue={8} className="field w-24" /></Field>
                  </ActionForm>
                )}
                {s.status === "Offline" && can(user.role, "equipment.report") && <ActionForm op="c.equipmentStatus" data={{ device: s.code, status: "Available" }} label="Reconnect" variant="outline" />}
              </div>
            );
          })}
        </div>
      </Section>
      <Section title="Test readings" description="Device events only. They verify no carton and change no stock.">
        <Grid head={["Command", "Scale", "Sent", "Expected", "Result", "Status"]} empty="No test reading yet." rows={commands.map((c) => [c.code, c.deviceCode, when(c.createdAt), c.taskRef, c.resolution ?? c.error ?? "–", c.status.replace("_", " ").toLowerCase()])} />
      </Section>
      <Section title="Carton weight checks">
        <Grid
          head={["Carton", "Expected kg", "Measured kg", "Tare kg", "Difference kg", "Difference %", "Tolerance", "Outcome"]}
          empty="No carton has been weighed."
          rows={cartons.map((u) => {
            const diff = u.expectedKg ? u.measuredKg! - u.expectedKg : null;
            return [
              <CodeLink key="c" href={`/packing?carton=${u.code}`}>{u.code}</CodeLink>, u.expectedKg?.toFixed(2) ?? "–", u.measuredKg!.toFixed(2), u.tareKg.toFixed(2),
              diff === null ? "–" : diff.toFixed(2), diff === null || !u.expectedKg ? "–" : `${((diff / u.expectedKg) * 100).toFixed(1)}%`, "±2%",
              <Tag key="o" tone={Math.abs(u.deviationPct ?? 99) <= 2 ? "success" : "warning"}>{u.deviationPct == null ? "not decided" : Math.abs(u.deviationPct) <= 2 ? "Within tolerance" : "Outside tolerance"}</Tag>,
            ];
          })}
        />
      </Section>
      <p className="text-xs text-muted-foreground">With every packing scale out of service, a supervisor can record an alternative verification on the packing screen, with a reason that is kept in the audit trail.</p>
    </div>
  );
}
