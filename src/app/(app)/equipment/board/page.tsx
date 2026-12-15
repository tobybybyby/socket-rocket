import type { Metadata } from "next";
import { EquipmentCard } from "@/components/control/equipment-card";
import { ModuleHeader } from "@/components/outbound/parts";
import { WCS_LABEL } from "@/domain/control";
import { appNow, getDb } from "@/server/db";
import { equipmentView } from "@/server/control/views";

export const metadata: Metadata = { title: "Live Equipment Board" };

const COLUMNS: [string, string[], string][] = [
  ["Ready", ["Available", "Idle"], "border-t-tone-success-fg"],
  ["Working", ["Assigned", "Operating"], "border-t-primary"],
  ["Held", ["Paused", "Charging"], "border-t-tone-warning-fg"],
  ["Out of service", ["Fault", "Maintenance", "Offline"], "border-t-tone-danger-fg"],
];

export default async function Board() {
  const v = await equipmentView(await getDb(), await appNow());
  return (
    <div className="space-y-4">
      <ModuleHeader module="equipment" current="/equipment/board" title="Live Equipment Board" description={`${WCS_LABEL}. Cards show the last recorded state; reload for changes.`} />
      <div className="grid gap-3 lg:grid-cols-4">
        {COLUMNS.map(([title, states, accent]) => {
          const list = v.rows.filter((r) => states.includes(r.e.status));
          return (
            <section key={title} className={`panel border-t-4 p-2 ${accent}`}>
              <h2 className="mb-2 text-sm font-semibold">{title} ({list.length})</h2>
              <div className="grid gap-2">{list.map((r) => <EquipmentCard key={r.e.id} r={r} />)}</div>
              {!list.length && <p className="text-xs text-muted-foreground">None.</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
