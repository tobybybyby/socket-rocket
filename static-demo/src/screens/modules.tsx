/**
 * Operational screens of the Pages demo. Each address of the menu maps to a view of the synthetic
 * dataset: a few figures and one or more searchable, sortable, exportable tables. They are read-only:
 * the full application posts to the ledger; this build has no server.
 */
import { useMemo } from "react";
import { DataGrid, type GridColumn } from "@/components/data-grid";
import { ModuleHeader } from "@/components/outbound/parts";
import { PageHeader, Section } from "@/components/page-parts";
import { Stat, Stats } from "@/components/inbound/parts";
import { MODULES } from "@/config/navigation";
import { useSearchParams } from "next/navigation";
import { gridRows, useTables, type Row, type Tables } from "../data";
import { readLocal, writeLocal } from "../local";
import { ErrorNote, Loading, Restricted } from "./common";
import { useState } from "react";

const col = (key: string, label: string, type?: GridColumn["type"], filter = false): GridColumn => ({ key, label, type, filter });
const badge = (key: string, label: string) => col(key, label, "badge", true);

interface Spec { rows: Row[]; columns: GridColumn[]; name: string; title: string; empty?: string; idKey?: string }
interface View { title: string; description?: string; stats?: [string, string | number, string?][]; tables: Spec[]; note?: string }

const sum = (rows: Row[], key: string) => rows.reduce((n, r) => n + Number(r[key] ?? 0), 0);

function orderRows(t: Tables): Row[] {
  return t.orders.map((o) => {
    const lines = (o.lines as Row[]) ?? [];
    return { ...o, lineCount: lines.length, ordered: sum(lines, "ordered"), allocated: sum(lines, "allocated"), picked: sum(lines, "picked"), short: sum(lines, "short") };
  });
}
const ORDER_COLS = [col("orderNo", "Order"), col("customer", "Customer"), badge("stage", "Stage"), badge("priority", "Priority"), col("route", "Route", undefined, true), col("wave", "Wave", undefined, true), col("shipment", "Shipment"), col("lineCount", "Lines", "number"), col("ordered", "Ordered", "number"), col("picked", "Picked", "number"), col("short", "Short", "number"), col("dueAt", "Due"), col("dispatchedAt", "Dispatched")];
const SHIPMENT_COLS = [col("shipmentNo", "Shipment"), badge("stage", "Stage"), col("carrier", "Carrier", undefined, true), col("wave", "Wave", undefined, true), col("route", "Route"), col("plate", "Vehicle"), col("dock", "Dock", undefined, true), col("orders", "Orders", "number"), col("loadWeightKg", "Load kg", "number"), col("plannedDepartureAt", "Planned departure"), col("departedAt", "Departed")];
const VISIT_COLS = [col("plate", "Vehicle"), col("carrier", "Carrier", undefined, true), badge("status", "Status"), col("dock", "Dock", undefined, true), col("asn", "ASN"), col("crew", "Crew"), col("gateInAt", "Gate in"), col("dockedAt", "Docked"), col("unloadEndedAt", "Unload ended"), col("departedAt", "Departed"), col("delayReason", "Delay reason", undefined, true)];
const TASK_COLS = [col("id", "Task"), badge("type", "Type"), badge("status", "Status"), col("priority", "Priority", undefined, true), col("assignee", "Assigned to", undefined, true), col("sku", "SKU"), col("quantity", "Qty", "number"), col("from", "From"), col("to", "To"), col("createdAt", "Created"), col("completedAt", "Completed")];
const PALLET_COLS = [col("code", "Pallet"), col("staging", "Staging"), col("planned", "Planned", "number"), col("received", "Received", "number"), col("accepted", "Accepted", "number"), col("held", "Held", "number"), badge("qc", "QC"), col("defect", "Defect", undefined, true), col("receivedAt", "Received"), col("availableAt", "Available")];
const INBOUND_COLS = [col("asn", "ASN"), col("po", "PO"), col("supplier", "Supplier", undefined, true), badge("status", "Status"), col("plate", "Vehicle"), col("lines", "Lines", "number"), col("expectedAt", "Expected")];
const HOLD_COLS = [col("lpn", "LPN"), col("sku", "SKU"), col("quantity", "Qty", "number"), col("reason", "Reason", undefined, true), badge("status", "Status"), col("disposition", "Disposition", undefined, true), col("openedAt", "Opened"), col("closedAt", "Closed")];
const RETURN_COLS = [col("rma", "RMA"), col("customer", "Customer"), badge("type", "Type"), badge("stage", "Stage"), badge("status", "Status"), col("reason", "Reason", undefined, true), col("createdAt", "Created"), col("resolution", "Resolution", undefined, true)];
const EQUIP_COLS = [col("code", "Code"), col("name", "Name"), col("type", "Type", undefined, true), badge("status", "Status"), col("zone", "Zone", undefined, true), col("batteryPct", "Battery %", "number"), col("nextMaintenanceAt", "Next maintenance"), col("simulated", "Simulated", undefined, true)];
const LOC_COLS = [col("code", "Location"), col("type", "Type", undefined, true), col("zoneName", "Zone", undefined, true), col("row", "Row"), col("bay", "Bay", "number"), col("level", "Level", "number"), col("blocked", "Blocked", undefined, true), col("blockReason", "Reason"), col("maxWeightKg", "Max kg", "number")];
const BAL_COLS = [col("sku", "SKU"), col("name", "Product"), col("family", "Family", undefined, true), col("location", "Location"), col("locationType", "Location type", undefined, true), col("lpn", "LPN"), col("lot", "Lot"), badge("status", "Status"), col("quantity", "Quantity", "number")];
const SKU_COLS = [col("code", "SKU"), col("name", "Product"), col("brand", "Brand", undefined, true), col("family", "Family", undefined, true), col("subcategory", "Subcategory", undefined, true), col("uom", "UoM"), col("perCarton", "Per carton", "number"), col("perPallet", "Per pallet", "number"), col("weightKg", "Unit kg", "number"), col("valueClass", "Value class", undefined, true), col("velocityClass", "Velocity", undefined, true), col("supplier", "Supplier", undefined, true)];
const TX_COLS = [col("id", "Posting"), col("at", "Time"), badge("type", "Type"), col("sku", "SKU"), col("from", "From"), col("to", "To"), col("lpn", "LPN"), col("quantity", "Qty", "number"), col("uom", "UoM")];
const CUSTOMER_COLS = [col("code", "Code"), col("name", "Customer"), col("route", "Route", undefined, true), col("area", "Area", undefined, true), badge("priority", "Priority")];
const WAVE_COLS = [col("code", "Wave"), badge("stage", "Stage"), badge("status", "Status"), col("releasedAt", "Released"), col("pickStartAt", "Pick start"), col("loadStartAt", "Load start"), col("departBy", "Depart by")];
const EXC_COLS = [col("id", "Exception"), badge("severity", "Severity"), badge("status", "Status"), col("kind", "Kind", undefined, true), col("module", "Source", undefined, true), col("department", "Department", undefined, true), col("detail", "Detail"), col("sku", "SKU"), col("location", "Location"), col("openedAt", "Opened")];

const spec = (title: string, name: string, rows: Row[], columns: GridColumn[], empty?: string): Spec => ({ title, name, rows, columns, empty });
const count = (rows: Row[], key: string, value: string) => rows.filter((r) => r[key] === value).length;
const unavailable = "This sub-screen works on records that are not in the browser dataset (they live in the full application's ledger).";

type Builder = (t: Tables) => View;

const VIEWS: Record<string, Builder> = {
  "/yard": (t) => ({ title: "Yard overview", stats: [["Vehicle visits", t.visits.length], ["Docked now", count(t.visits, "status", "DOCKED")], ["Waiting", count(t.visits, "status", "WAITING")], ["Left site", count(t.visits, "status", "GATE_OUT")], ["Appointments", t.appointments.length]], tables: [spec("Vehicle visits", "yard-visits", t.visits, VISIT_COLS)] }),
  "/yard/calendar": (t) => ({ title: "Appointment calendar", tables: [spec("Dock appointments", "appointments", t.appointments, [col("dock", "Dock", undefined, true), col("startsAt", "Starts"), col("endsAt", "Ends"), badge("status", "Status"), col("pallets", "Pallets", "number")])] }),
  "/yard/vehicles": (t) => ({ title: "Vehicle register", tables: [spec("Vehicles", "vehicles", t.visits, VISIT_COLS)] }),
  "/yard/board": (t) => ({ title: "Live dock board", tables: [spec("Vehicles on site", "dock-board", t.visits.filter((v) => v.status !== "GATE_OUT"), VISIT_COLS, "No vehicle is on site in this snapshot.")] }),
  "/yard/history": (t) => ({ title: "Vehicle history", tables: [spec("Vehicles that left", "vehicle-history", t.visits.filter((v) => v.status === "GATE_OUT"), VISIT_COLS)] }),

  "/inbound": (t) => ({ title: "Inbound overview", stats: [["ASNs", t.inbound.length], ["Pallets", t.pallets.length], ["Quarantine holds", t.holds.length], ["Put-away tasks", t.tasks.filter((x) => x.type === "PUTAWAY").length]], tables: [spec("Advance shipping notices", "asn", t.inbound, INBOUND_COLS)] }),
  "/inbound/asn": (t) => ({ title: "ASN management", tables: [spec("Advance shipping notices", "asn", t.inbound, INBOUND_COLS)] }),
  "/inbound/receiving": (t) => ({ title: "Receiving", tables: [spec("Pallets received", "pallets", t.pallets, PALLET_COLS)] }),
  "/inbound/quality": (t) => ({ title: "Quality inspection", tables: [spec("Pallets by QC result", "qc", t.pallets.filter((p) => p.qc), PALLET_COLS)] }),
  "/inbound/quarantine": (t) => ({ title: "Quarantine", tables: [spec("Quality holds", "holds", t.holds, HOLD_COLS)] }),
  "/inbound/putaway": (t) => ({ title: "Put-away tasks", tables: [spec("Put-away tasks", "putaway", t.tasks.filter((x) => x.type === "PUTAWAY"), TASK_COLS)] }),
  "/inbound/history": (t) => ({ title: "Inbound history", tables: [spec("Advance shipping notices", "inbound-history", t.inbound, INBOUND_COLS)] }),

  "/inventory": (t) => ({ title: "Inventory", stats: [["Stock lines", t.balances.length], ["SKUs", t.skus.length], ["Units", sum(t.balances, "quantity")], ["Locations", t.locations.length]], tables: [spec("Stock by location", "inventory", t.balances, BAL_COLS), spec("Products", "products", t.skus, SKU_COLS)] }),
  "/locations": (t) => ({ title: "Storage locations", tables: [spec("Locations", "locations", t.locations, LOC_COLS)] }),
  "/transactions": (t) => ({ title: "Movement ledger", description: "The most recent 3,000 postings of the synthetic ledger. Postings are append-only; this copy cannot be changed.", tables: [spec("Ledger postings", "ledger", t.transactions, TX_COLS)] }),
  "/products": (t) => ({ title: "SKU Intelligence", tables: [spec("Products", "products", t.skus, SKU_COLS)] }),
  "/exceptions": (t) => ({ title: "Exception Centre", tables: [spec("Exceptions", "exceptions", t.exceptions, EXC_COLS)] }),
  "/resources": (t) => ({ title: "Resource Board", tables: [spec("Employees", "employees", t.employees, [col("code", "Code"), col("name", "Name"), col("role", "Role", undefined, true)])] }),

  "/orders": (t) => { const o = orderRows(t); return { title: "Order overview", stats: [["Orders", o.length], ["Lines", sum(o, "lineCount")], ["Units ordered", sum(o, "ordered")], ["Units short", sum(o, "short")], ["Customers", t.customers.length]], tables: [spec("Sales orders", "orders", o, ORDER_COLS)] }; },
  "/orders/list": (t) => ({ title: "Sales orders", tables: [spec("Sales orders", "orders", orderRows(t), ORDER_COLS)] }),
  "/orders/allocation": (t) => ({ title: "Allocation", tables: [spec("Allocated against ordered", "allocation", orderRows(t), [col("orderNo", "Order"), col("customer", "Customer"), badge("stage", "Stage"), col("ordered", "Ordered", "number"), col("allocated", "Allocated", "number"), col("picked", "Picked", "number"), col("short", "Short", "number")])] }),
  "/orders/backorders": (t) => ({ title: "Backorders", tables: [spec("Orders with short lines", "backorders", orderRows(t).filter((o) => Number(o.short) > 0), [col("orderNo", "Order"), col("customer", "Customer"), badge("stage", "Stage"), col("ordered", "Ordered", "number"), col("short", "Short", "number")], "No order has a short line in this snapshot.")] }),
  "/orders/customers": (t) => ({ title: "Customers and routes", tables: [spec("Customers", "customers", t.customers, CUSTOMER_COLS)] }),

  "/replenishment": (t) => ({ title: "Replenishment", stats: [["Replenishment tasks", t.tasks.filter((x) => x.type === "REPLENISHMENT").length]], tables: [spec("Replenishment tasks", "replenishment", t.tasks.filter((x) => x.type === "REPLENISHMENT"), TASK_COLS)] }),
  "/replenishment/locations": (t) => ({ title: "Forward pick locations", tables: [spec("Pick faces and carton lanes", "pick-locations", t.locations.filter((l) => l.type === "PICK_FACE" || l.type === "CARTON_LANE"), LOC_COLS)] }),
  "/replenishment/tasks": (t) => ({ title: "Replenishment tasks", tables: [spec("Tasks", "replenishment-tasks", t.tasks.filter((x) => x.type === "REPLENISHMENT"), TASK_COLS)] }),
  "/picking": (t) => ({ title: "Wave planning", stats: [["Waves", t.waves.length], ["Orders", t.orders.length]], tables: [spec("Waves", "waves", t.waves, WAVE_COLS), spec("Orders by wave", "wave-orders", orderRows(t), ORDER_COLS)] }),
  "/picking/live": (t) => ({ title: "Live picking board", tables: [spec("Orders being picked", "live-picking", orderRows(t).filter((o) => ["RELEASED", "PARTIALLY_PICKED"].includes(String(o.stage))), ORDER_COLS, "No order is being picked in this snapshot.")] }),
  "/picking/exceptions": (t) => ({ title: "Picking exceptions", tables: [spec("Orders with short lines", "pick-short", orderRows(t).filter((o) => Number(o.short) > 0), ORDER_COLS, "No short pick in this snapshot.")] }),
  "/packing": (t) => ({ title: "Packing overview", tables: [spec("Orders in packing", "packing", orderRows(t).filter((o) => ["PACKING", "READY_FOR_STAGING"].includes(String(o.stage))), ORDER_COLS, "No order is in packing in this snapshot.")] }),
  "/packing/station": (t) => ({ title: "Packing workstations", tables: [spec("Orders in packing", "packing", orderRows(t).filter((o) => ["PACKING", "READY_FOR_STAGING"].includes(String(o.stage))), ORDER_COLS, "No order is in packing in this snapshot.")] }),
  "/packing/qc": (t) => ({ title: "Final QC", tables: [spec("Orders ready for staging", "final-qc", orderRows(t).filter((o) => o.stage === "READY_FOR_STAGING"), ORDER_COLS, "No order is waiting for final QC in this snapshot.")] }),
  "/outbound": (t) => ({ title: "Outbound overview", stats: [["Shipments", t.shipments.length], ["In transit", count(t.shipments, "stage", "IN_TRANSIT")], ["Delivered", count(t.shipments, "stage", "DELIVERED")], ["Loading", count(t.shipments, "stage", "LOADING")]], tables: [spec("Shipments", "shipments", t.shipments, SHIPMENT_COLS)] }),
  "/outbound/staging": (t) => ({ title: "Staging board", tables: [spec("Orders staged", "staging", orderRows(t).filter((o) => o.stage === "STAGED"), ORDER_COLS, "No order is staged in this snapshot.")] }),
  "/outbound/loading": (t) => ({ title: "Loading", tables: [spec("Shipments", "loading", t.shipments.filter((s) => s.stage === "LOADING"), SHIPMENT_COLS, "No shipment is loading in this snapshot.")] }),
  "/outbound/dispatch": (t) => ({ title: "Dispatch schedule", tables: [spec("Shipments", "dispatch", t.shipments, SHIPMENT_COLS)] }),
  "/returns": (t) => ({ title: "Reverse Logistics Overview", stats: [["Returns", t.returns.length], ["Open holds", t.holds.filter((h) => h.status !== "CLOSED").length]], tables: [spec("Customer returns", "returns", t.returns, RETURN_COLS, "No customer return is recorded in this dataset.")] }),
  "/returns/list": (t) => ({ title: "Customer Returns", tables: [spec("Customer returns", "returns", t.returns, RETURN_COLS, "No customer return is recorded in this dataset.")] }),
  "/returns/quarantine": (t) => ({ title: "Quarantine", tables: [spec("Quality holds", "holds", t.holds, HOLD_COLS)] }),
  "/returns/rtv": (t) => ({ title: "Return to Vendor", tables: [spec("Holds awaiting vendor disposition", "rtv", t.holds.filter((h) => h.status !== "CLOSED"), HOLD_COLS, "No hold is waiting for a vendor decision.")] }),
  "/equipment": (t) => ({ title: "Equipment Overview", stats: [["Equipment", t.equipment.length], ["Assigned", count(t.equipment, "status", "Assigned")]], tables: [spec("Equipment", "equipment", t.equipment, EQUIP_COLS)] }),
  "/equipment/board": (t) => ({ title: "Live Equipment Board", tables: [spec("Equipment", "equipment-board", t.equipment, EQUIP_COLS)] }),
};

/** Sub-screens that show the module's main table and say what the full application adds. */
function fallback(path: string, t: Tables): View | null {
  const owner = Object.entries(MODULES).find(([, m]) => m.tabs.some(([href]) => href.split("?")[0] === path));
  if (!owner) return null;
  const m = owner[1];
  const main = VIEWS[m.tabs[0][0].split("?")[0]];
  const label = m.tabs.find(([href]) => href.split("?")[0] === path)?.[1] ?? m.title;
  return { ...(main ? main(t) : { title: m.title, tables: [] }), title: label, note: `${label}: ${unavailable} The module's main table of the synthetic dataset is shown instead.`, stats: undefined, description: undefined };
}

export function resolveView(path: string, t: Tables): { view: View; module?: keyof typeof MODULES } | null {
  const owner = (Object.entries(MODULES).find(([, m]) => m.tabs.some(([href]) => href.split("?")[0] === path))?.[0] ?? undefined) as keyof typeof MODULES | undefined;
  const build = VIEWS[path];
  const view = build ? build(t) : fallback(path, t);
  return view ? { view, module: owner } : null;
}

export function OperationsScreen({ path }: { path: string }) {
  const { data, error } = useTables();
  const query = useSearchParams();
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const found = resolveView(path, data);
  if (!found) return <Restricted title="Screen not found">No screen is configured at {path}. Use the menu to continue.</Restricted>;
  return <ViewBody path={path} found={found} initial={query.get("q") ?? undefined} />;
}

function ViewBody({ path, found, initial }: { path: string; found: NonNullable<ReturnType<typeof resolveView>>; initial?: string }) {
  const { view, module } = found;
  return (
    <>
      {module ? <ModuleHeader module={module} current={path} title={MODULES[module].title} description={view.description ?? `${view.title}. Read-only view of the synthetic demonstration dataset.`} /> : <PageHeader title={view.title} description={view.description ?? "Read-only view of the synthetic demonstration dataset."} />}
      {view.note && <Restricted title="Shown from the browser dataset">{view.note}</Restricted>}
      {view.stats && <Stats>{view.stats.map(([label, value, note]) => <Stat key={label} label={label} value={typeof value === "number" ? value.toLocaleString("en-US") : value} note={note} />)}</Stats>}
      {view.tables.map((s) => (
        <Section key={s.name} title={s.title} description="Search, sort, filter and export are available; rows open a detail drawer.">
          <div className="p-3"><Grid spec={s} initial={initial} /></div>
        </Section>
      ))}
      {path === "/exceptions" && <Acknowledgements />}
    </>
  );
}

function Grid({ spec: s, initial }: { spec: Spec; initial?: string }) {
  const rows = useMemo(() => gridRows(s.rows, s.idKey), [s.rows, s.idKey]);
  return <DataGrid key={s.name} rows={rows} columns={s.columns} name={s.name} empty={s.empty} searchLabel={initial ? `Search (opened from “${initial}”)` : "Search"} />;
}

/** A per-visitor note on the exception list: it is kept in this browser and removed by Reset demo. */
function Acknowledgements() {
  const [note, setNote] = useState(() => readLocal<string>("exception-note", ""));
  return (
    <Section title="Your notes (this browser only)" description="The full application assigns owners and records resolutions in the ledger's audit log. Here a note is kept locally.">
      <div className="space-y-2 p-3">
        <label className="grid gap-1 text-sm">Note<textarea value={note} onChange={(e) => { setNote(e.target.value); writeLocal("exception-note", e.target.value); }} rows={3} className="field w-full" placeholder="For example: pallet LP-… waiting for put-away, ask the forklift lead." /></label>
        <p className="text-xs text-muted-foreground">Stored in localStorage under socket-rocket-demo:. Use Reset demo to remove it.</p>
      </div>
    </Section>
  );
}
