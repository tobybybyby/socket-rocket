/**
 * Inventory snapshot and comparison: node scripts/reconcile.mjs <db> [out.json] [--compare before.json]
 * Rows are SKU, lot, location, licence plate, condition and base unit. Units are never added together.
 */
import fs from "node:fs";
import Database from "better-sqlite3";

const [file, out] = process.argv.slice(2).filter((a, i, all) => a !== "--compare" && all[i - 1] !== "--compare");
const compare = process.argv.includes("--compare") ? process.argv[process.argv.indexOf("--compare") + 1] : null;
const db = new Database(file, { readonly: true });
const rows = db.prepare(`
  SELECT s.code sku, l.lotNo lot, loc.code location, COALESCE(p.code, '') lpn, b.status condition, s.baseUom unit, SUM(b.quantity) quantity
  FROM InventoryBalance b JOIN Sku s ON s.id = b.skuId JOIN Lot l ON l.id = b.lotId
  JOIN Location loc ON loc.id = b.locationId LEFT JOIN Lpn p ON p.id = b.lpnId
  WHERE b.quantity <> 0 AND loc.type <> 'VIRTUAL'
  GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 1, 2, 3, 4, 5`).all();
const byUnit = {};
for (const r of rows) byUnit[`${r.unit} ${r.condition}`] = (byUnit[`${r.unit} ${r.condition}`] ?? 0) + r.quantity;
const count = (t) => db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
const counts = Object.fromEntries(["InventoryTransaction", "InventoryBalance", "AuditLog", "InboundOrder", "InboundPallet", "Task", "OutboundOrder", "Customer", "QualityHold", "ReturnOrder"].map((t) => [t, count(t)]));
const triggers = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'trigger'").get().n;
const snapshot = { integrity: db.pragma("integrity_check", { simple: true }), triggers, counts, byUnit, rows };
if (out) fs.writeFileSync(out, JSON.stringify(snapshot));
const summary = { ...snapshot, rows: undefined };
console.log(JSON.stringify({ ...summary, rows: rows.length }, null, 1));
if (compare) {
  const key = (r) => [r.sku, r.lot, r.location, r.lpn, r.condition, r.unit].join("|");
  const before = new Map(JSON.parse(fs.readFileSync(compare, "utf8")).rows.map((r) => [key(r), r.quantity]));
  const now = new Map(rows.map((r) => [key(r), r.quantity]));
  const diff = [...new Set([...before.keys(), ...now.keys()])].filter((k) => before.get(k) !== now.get(k));
  console.log(diff.length ? `${diff.length} rows differ: ${diff.slice(0, 20).join("; ")}` : "Every SKU, lot, location, licence plate, condition and unit row matches.");
}
