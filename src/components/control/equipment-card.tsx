import { ArrowRightLeft, Forklift, Lightbulb, Printer, Scale, ScanBarcode, Wrench, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { createElement } from "react";
import { hours, num, Tag } from "@/components/control/parts";
import { when } from "@/components/inbound/parts";
import type { equipmentView } from "@/server/control/views";

export type EquipmentRow = Awaited<ReturnType<typeof equipmentView>>["rows"][number];

function icon(type: string): LucideIcon {
  const t = type.toLowerCase();
  if (t.includes("truck") || t.includes("jack") || t.includes("picker")) return Forklift;
  if (t.includes("conveyor")) return ArrowRightLeft;
  if (t.includes("light")) return Lightbulb;
  if (t.includes("scale")) return Scale;
  if (t.includes("scanner")) return ScanBarcode;
  if (t.includes("printer")) return Printer;
  return Wrench;
}

export function EquipmentCard({ r, selected }: { r: EquipmentRow; selected?: boolean }) {
  const Icon = icon(r.e.type);
  return (
    <Link href={`/equipment?device=${r.e.code}`} className={`panel flex flex-col gap-1 p-3 text-xs hover:bg-muted/50 ${selected ? "ring-2 ring-primary" : ""} ${r.unavailable ? "border-tone-danger-fg" : ""}`}>
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold">{createElement(Icon, { className: "size-5", "aria-hidden": true })} {r.e.code}</span>
        <Tag>{r.e.status}</Tag>
      </span>
      <span>{r.e.name ?? r.e.type}{r.e.demoOnly ? " · demonstration unit" : ""}</span>
      <span className="text-muted-foreground">{r.e.zone ?? "Zone not set"} · {r.user?.name ?? "No operator"}</span>
      <span>{r.active ? `${r.active.type.toLowerCase()} TSK-${r.active.id} ${r.active.status.toLowerCase()}` : "No task"}</span>
      <span className="text-muted-foreground">
        {r.e.batteryPct !== null ? `Battery ${num(r.e.batteryPct)}% (simulated) · ` : ""}{r.e.statusSince ? `updated ${when(r.e.statusSince)}` : "no update yet"}
      </span>
      <span className="text-muted-foreground">Down {hours(r.metrics.downtimeHours)} this week · service {r.e.nextMaintenanceAt ? when(r.e.nextMaintenanceAt) : "not scheduled"}</span>
      {r.exceptions.length > 0 && <span className="font-medium text-tone-danger-fg">{r.exceptions.length} open exception(s)</span>}
    </Link>
  );
}
