import { DataGrid, type GridColumn, type GridRow } from "@/components/data-grid";
import { PageHeader, Section } from "@/components/page-parts";
import { formatDateTime } from "@/domain/format";
import { words } from "@/domain/labels";
import { occupancyOf, statusOf } from "@/domain/location-status";
import { getDb } from "@/server/db";
import { lastMovements, locationRows } from "@/server/queries";
import { requireUser } from "@/server/session";

const COLUMNS: GridColumn[] = [
  { key: "code", label: "Location", type: "link" },
  { key: "zone", label: "Zone", filter: true },
  { key: "type", label: "Storage type", filter: true },
  { key: "status", label: "Status", type: "badge", filter: true },
  { key: "capacity", label: "Capacity" },
  { key: "used", label: "Occupied", type: "number" },
  { key: "remaining", label: "Remaining", type: "number" },
  { key: "maxKg", label: "Max weight (kg)", type: "number" },
  { key: "loadKg", label: "Current load (kg)", type: "number" },
  { key: "products", label: "Stored products" },
  { key: "lpns", label: "LPNs" },
  { key: "tasks", label: "Current tasks", hidden: true },
  { key: "moved", label: "Last movement" },
];

export default async function LocationsPage() {
  await requireUser();
  const db = await getDb();
  const [locations, moved, reservations, tasks] = await Promise.all([
    locationRows(db),
    lastMovements(db),
    db.locationReservation.findMany(),
    db.task.findMany({ where: { type: "PUTAWAY", status: { notIn: ["DONE", "CANCELLED"] } } }),
  ]);
  const rows: GridRow[] = locations.map((l) => {
    const o = occupancyOf(l, l.balances);
    const skus = [...new Set(l.balances.map((b) => b.sku.code))];
    return {
      id: l.code,
      href: `/locations/${l.code}`,
      code: l.code,
      zone: l.zone?.name ?? "",
      type: words(l.type),
      status: statusOf(l, l.balances, reservations.some((r) => r.locationCode === l.code)),
      capacity: o.capacity ? `${o.capacity.amount} ${o.capacity.unit}` : "Not defined",
      used: o.used,
      remaining: o.remaining,
      maxKg: l.maxWeightKg,
      loadKg: l.balances.length ? Math.round(o.loadKg * 10) / 10 : null,
      products: skus.join(", ") || (l.assignedSku ? `Assigned: ${l.assignedSku.code}` : ""),
      lpns: l.balances.flatMap((b) => (b.lpn ? [b.lpn.code] : [])).join(", "),
      tasks: tasks.filter((t) => t.fromCode === l.code || t.toCode === l.code).map((t) => `PT-${String(t.id).padStart(4, "0")}`).join(", "),
      moved: moved.has(l.id) ? formatDateTime(moved.get(l.id)!) : "",
    };
  });

  return (
    <>
      <PageHeader
        title="Storage locations"
        description={`${rows.length.toLocaleString("en-US")} physical locations. “Reserved” means a put-away task is on its way.`}
      />
      <Section title="Location master">
        <DataGrid name="locations" rows={rows} columns={COLUMNS} searchLabel="Search location, SKU or LPN" />
      </Section>
    </>
  );
}
