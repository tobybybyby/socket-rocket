import type { Metadata } from "next";
import { hours, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, Stat, Stats } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { WCS_LABEL } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Pick-to-Light Monitoring" };

export default async function Ptl() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [open, commands, device] = await Promise.all([
    db.allocation.findMany({
      where: { status: "OPEN", method: { not: "PALLET" }, location: { type: "CARTON_LANE" }, line: { outboundOrder: { releasedAt: { not: null } } } },
      include: { sku: true, location: true, line: { include: { outboundOrder: { include: { wave: true } } } } },
      orderBy: { id: "asc" },
      take: 120,
    }),
    db.wcsCommand.findMany({ where: { deviceCode: "PTL-01" }, orderBy: { id: "desc" } }),
    db.equipment.findUnique({ where: { code: "PTL-01" } }),
  ]);
  const offline = ["Fault", "Offline", "Maintenance"].includes(device?.status ?? "");
  const rows = open.map((a) => {
    const c = commands.find((x) => x.correlationId === `PTL-${a.id}`);
    const state = offline ? "Offline" : !c ? "Idle" : c.status === "SUBMITTED" ? "Activated" : c.status === "ACKNOWLEDGED" ? "Awaiting confirmation" : c.status === "COMPLETED" ? "Confirmed" : "Fault";
    return { a, c, state };
  });
  const tally = (s: string) => rows.filter((r) => r.state === s).length;
  const control = can(user.role, "inventory.pick") || can(user.role, "equipment.manage");

  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/ptl" title="Pick-to-Light Monitoring" description={`${WCS_LABEL}. A light never confirms a pick by itself: the location and product scans still apply.`}>
        <Tag>{device?.status === "Simulated" ? "Available" : (device?.status ?? "Not registered")}</Tag>
      </ModuleHeader>
      <Stats>
        <Stat label="Open lane picks" value={rows.length} />
        <Stat label="Lit" value={tally("Activated") + tally("Awaiting confirmation")} />
        <Stat label="Idle" value={tally("Idle")} />
        <Stat label="Faults" value={tally("Fault")} tone={tally("Fault") ? "danger" : "success"} />
      </Stats>
      <Section title="Lanes with open picks" description="If a light fails, confirm on the workstation by manual scan.">
        <Grid
          head={["Device", "Rack", "Lane", "Product", "Quantity", "Light", "Task", "Wave", "Waiting", "Response", "Fault", ""]}
          empty="No lane pick is open. Release a wave first."
          rows={rows.map(({ a, c, state }) => [
            "PTL-01", a.location.code.slice(0, 4), a.location.code, a.sku.code, a.quantity,
            <Tag key="s" tone={state === "Fault" || state === "Offline" ? "danger" : state === "Idle" ? "neutral" : "info"}>{state}</Tag>,
            <CodeLink key="t" href={`/picking/workstation?task=${a.id}`}>{`PT-${a.id}`}</CodeLink>, a.line?.outboundOrder.wave?.code ?? "–",
            c && !c.completedAt ? hours((now.getTime() - c.createdAt.getTime()) / 3_600_000) : "–", c?.responseMs != null ? `${c.responseMs} ms` : "–", c?.error ?? "–",
            control ? (
              <span key="a" className="flex gap-1">
                {state === "Idle" && <ActionForm op="c.lightLane" data={{ allocationId: a.id }} label="Light" variant="outline" />}
                {["Activated", "Awaiting confirmation"].includes(state) && <ActionForm op="c.lightLane" data={{ allocationId: a.id, fault: 1 }} label="Simulate fault" variant="outline" />}
                <CodeLink href={`/picking/workstation?task=${a.id}`}>Manual scan</CodeLink>
              </span>
            ) : "",
          ])}
        />
      </Section>
    </div>
  );
}
