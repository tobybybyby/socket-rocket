/**
 * What each layer can be narrowed by, and the records behind what it shows. Every number on a
 * layer can be traced to an entry here; nothing is coloured for decoration.
 */
import { anchorOf, ZONES, zoneByCode } from "./spatial";
import { occupied, paintOf, type LayerKey, type LocationState, type TwinSnapshot, isAnalytic } from "./twin";

export type FilterKey = "zone" | "face" | "category" | "sku" | "abc" | "condition" | "age" | "employee" | "equipment" | "wave" | "supplier" | "severity" | "period" | "count";
export type Filters = Partial<Record<FilterKey, string>>;

export const FILTER_LABEL: Record<FilterKey, string> = {
  zone: "Zone", face: "Rack face", category: "Category", sku: "Product", abc: "ABC class", condition: "Condition", age: "Stock age",
  employee: "Employee", equipment: "Equipment", wave: "Wave", supplier: "Supplier or customer", severity: "Severity", period: "Period", count: "Count state",
};

export const LAYER_FILTERS: Record<LayerKey, FilterKey[]> = {
  live: ["zone", "category", "sku"],
  occupancy: ["zone", "face"],
  condition: ["condition", "zone", "category", "sku"],
  abc: ["abc", "zone", "category"],
  ageing: ["age", "zone", "category", "sku"],
  picking: ["period", "zone", "face", "abc", "category"],
  replenishment: ["zone", "sku"],
  workforce: ["employee", "zone"],
  equipment: ["equipment", "zone"],
  flow: ["wave", "zone"],
  bottlenecks: ["zone"],
  exceptions: ["severity", "zone"],
  counting: ["count", "face"],
  reverse: ["supplier", "condition", "age"],
  processing: ["zone"],
  waiting: ["zone"],
  utilisation: ["zone"],
  capacity: ["zone"],
};

export const PERIODS = [["1", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"]] as const;

export interface SourceRecord {
  key: string;
  title: string;
  detail: string;
  /** What to select in the model, when the record has a place there. */
  select: { kind: "location" | "worker" | "equipment" | "exception" | "zone" | "vehicle"; id: string } | null;
  href: string | null;
}

export interface LayerView {
  /** Locations that pass the filters; null when the layer has no location filter in force. */
  match: Set<string> | null;
  snapshot: TwinSnapshot;
  records: SourceRecord[];
  total: number;
  unit: string;
  empty: string | null;
  /** Choices offered for each filter of the layer, taken from what is recorded. */
  options: Partial<Record<FilterKey, [string, string][]>>;
}

const CONDITIONS: [string, string][] = [["damaged", "Damaged"], ["held", "Quarantined or held"], ["returned", "Returned"], ["pending", "Awaiting put-away"], ["available", "Available"]];
const inCondition = (l: LocationState, c: string) =>
  c === "damaged" ? l.damaged : c === "held" ? l.held : c === "returned" ? l.returned
    : c === "pending" ? l.statuses.includes("AWAITING_PUTAWAY") || l.statuses.includes("AWAITING_INSPECTION") : l.statuses.includes("AVAILABLE") && !l.held;

const nice = (s: string) => s.toLowerCase().replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const unique = (values: (string | null | undefined)[]): [string, string][] => [...new Set(values.filter((v): v is string => !!v))].sort().map((v) => [v, v]);

function options(layer: LayerKey, s: TwinSnapshot): LayerView["options"] {
  const out: LayerView["options"] = {};
  for (const key of LAYER_FILTERS[layer]) {
    out[key] =
      key === "zone" ? ZONES.filter((z) => !z.code.startsWith("GATE")).map((z) => [z.code, z.name] as [string, string])
      : key === "face" ? unique(s.locations.map((l) => /^R\d\d/.exec(l.code)?.[0]))
      : key === "category" ? unique(Object.values(s.products).map((p) => p)).map(([v]) => [v, nice(v)] as [string, string])
      : key === "sku" ? unique(s.locations.flatMap((l) => l.skus))
      : key === "abc" ? [["A", "A"], ["B", "B"], ["C", "C"]]
      : key === "condition" ? CONDITIONS
      : key === "age" ? [["8", "Over 7 days"], ["15", "Over 14 days"], ["31", "Over 30 days"], ["61", "Over 60 days"]]
      : key === "employee" ? s.roster.map((w) => [w.code === "–" ? w.label : w.code, w.label] as [string, string]).filter((v, i, a) => a.findIndex((x) => x[0] === v[0]) === i)
      : key === "equipment" ? s.equipment.map((e) => [e.code, e.code] as [string, string])
      : key === "wave" ? unique(s.cartons.map((c) => c.wave))
      : key === "supplier" ? unique(s.reverse.map((r) => r.party))
      : key === "severity" ? [["critical", "Critical unresolved"], ["high", "High"], ["warning", "Warning"]]
      : key === "count" ? [["planned", "Planned"], ["active", "Active"], ["disputed", "Disputed"], ["completed", "Completed"]]
      : PERIODS.map((p) => [...p] as [string, string]);
  }
  return out;
}

const locationRecord = (l: LocationState, detail: string): SourceRecord => ({
  key: l.code, title: l.code, detail, select: { kind: "location", id: l.code }, href: `/locations/${l.code}`,
});

const contents = (l: LocationState) => [l.lpns.join(", "), l.skus.slice(0, 3).join(", "), l.pieces ? `${l.pieces} pc` : "", l.coils ? `${l.coils} coil` : ""].filter(Boolean).join(" · ") || "Empty";

export function layerView(layer: LayerKey, s: TwinSnapshot, filters: Filters): LayerView {
  const allowed = LAYER_FILTERS[layer];
  const f = Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && allowed.includes(k as FilterKey))) as Filters;
  const inZone = (zone: string | null | undefined) => !f.zone || zone === f.zone;
  const maxPicks = s.locations.reduce((n, l) => Math.max(n, l.picks), 0);
  const passes = (l: LocationState) =>
    inZone(anchorOf(l.code)?.zone)
    && (!f.face || l.code.startsWith(f.face))
    && (!f.sku || l.skus.includes(f.sku))
    && (!f.category || l.skus.some((k) => s.products[k] === f.category))
    && (!f.abc || l.abc === f.abc)
    && (!f.condition || layer === "reverse" || inCondition(l, f.condition))
    && (!f.age || layer === "reverse" || (l.ageDays ?? -1) >= Number(f.age))
    && (!f.count || l.counting === f.count);

  const narrowed = ["zone", "face", "sku", "category", "abc", "condition", "age", "count"].some((k) => f[k as FilterKey]);
  const locationLayer = !["workforce", "equipment", "flow", "bottlenecks", "exceptions", "reverse"].includes(layer) && !isAnalytic(layer);
  let match: Set<string> | null = null;
  let snapshot = s;
  let records: SourceRecord[] = [];
  let unit = "locations";

  if (locationLayer) {
    const shown = s.locations.filter((l) => passes(l) && (paintOf(layer, l, maxPicks) || (occupied(l) && (layer === "live" || layer === "occupancy"))));
    if (narrowed) match = new Set(s.locations.filter(passes).map((l) => l.code));
    records = shown
      .sort((a, b) => (layer === "picking" ? b.picks - a.picks : layer === "ageing" ? (b.ageDays ?? 0) - (a.ageDays ?? 0) : a.code.localeCompare(b.code)))
      .map((l) => locationRecord(l, [
        layer === "picking" ? `${l.picks} picks` : layer === "ageing" ? `${l.ageDays} days` : layer === "replenishment" ? `${l.cartons ?? 0} cartons, minimum ${l.min ?? "–"}` : (paintOf(layer, l, maxPicks)?.label ?? "Stock"),
        contents(l),
      ].join(" · ")));
  } else if (layer === "workforce") {
    const keep = (w: TwinSnapshot["workers"][number]) => inZone(w.zone) && (!f.employee || w.code === f.employee || w.label === f.employee);
    snapshot = { ...s, workers: s.workers.filter(keep) };
    records = s.roster.filter(keep).map((w) => {
      const drawn = snapshot.workers.findIndex((x) => x.code === w.code && x.label === w.label && x.task === w.task);
      return {
        key: `${w.code}${w.label}${w.task}`, title: `${w.code} ${w.label}`.trim(),
        detail: `${w.role} · ${w.status} · ${w.task}${w.equipment ? ` · ${w.equipment}` : ""}`,
        select: drawn >= 0 ? { kind: "worker" as const, id: String(drawn) } : null, href: "/resources",
      };
    });
    unit = "people";
  } else if (layer === "equipment") {
    snapshot = { ...s, equipment: s.equipment.filter((e) => (!f.equipment || e.code === f.equipment) && inZone(e.zone)) };
    records = snapshot.equipment.map((e) => ({ key: e.code, title: `${e.code} ${e.name}`, detail: `${e.status}${e.task ? ` · ${e.task}` : ""}`, select: { kind: "equipment", id: e.code }, href: `/equipment?device=${e.code}` }));
    unit = "units";
  } else if (layer === "exceptions") {
    snapshot = { ...s, exceptions: s.exceptions.filter((e) => (!f.severity || e.severity === f.severity) && inZone(e.zone)) };
    records = snapshot.exceptions.map((e) => ({ key: e.id, title: e.title, detail: `${nice(e.severity)} · ${e.entity}`, select: { kind: "exception", id: e.id }, href: e.href }));
    unit = "open exceptions";
  } else if (layer === "bottlenecks") {
    snapshot = { ...s, zones: s.zones.filter((z) => inZone(z.code)) };
    records = snapshot.zones.map((z) => ({ key: z.code, title: zoneByCode(z.code)?.name ?? z.code, detail: `${z.openTasks} open tasks · ${z.waiting} waiting${z.oldestMinutes !== null ? ` · oldest ${z.oldestMinutes} min` : ""}`, select: { kind: "zone", id: z.code }, href: null }));
    unit = "zones with work";
  } else if (isAnalytic(layer)) {
    const values = (s.zoneMetrics?.[layer] ?? []).filter((z) => inZone(z.code));
    records = [...values].sort((a, b) => b.value - a.value).map((z) => ({ key: z.code, title: zoneByCode(z.code)?.name ?? z.code, detail: `${z.text} · ${s.zoneMetrics!.source}`, select: { kind: "zone" as const, id: z.code }, href: z.href }));
    unit = "zones with analytics";
  } else if (layer === "flow") {
    snapshot = { ...s, cartons: s.cartons.filter((c) => !f.wave || c.wave === f.wave), moves: s.moves.filter((m) => inZone(anchorOf(m.to)?.zone) || inZone(anchorOf(m.from)?.zone)) };
    records = [...snapshot.moves].reverse().map((m) => ({
      key: String(m.id), title: `${nice(m.type)} ${m.lpn ?? m.sku}`, detail: `${m.from} → ${m.to} · ${m.quantity} ${m.uom} · ${m.at.slice(0, 16).replace("T", " ")} UTC`,
      select: anchorOf(m.to) ? { kind: "location" as const, id: m.to } : null, href: m.lpn ? `/lpns/${m.lpn}` : null,
    }));
    unit = "recorded movements";
  } else {
    const keep = s.reverse.filter((r) => (!f.supplier || r.party === f.supplier) && (!f.condition || r.condition === f.condition) && (!f.age || r.ageDays >= Number(f.age)));
    snapshot = { ...s, reverse: keep };
    if (f.supplier || f.condition || f.age) match = new Set(keep.flatMap((r) => (r.location ? [r.location] : [])));
    records = keep.map((r) => ({
      key: r.id, title: `${r.kind} ${r.reference}`,
      detail: [r.party, r.status, `${r.ageDays} days`, r.quantity ? `${r.quantity} pc` : "", r.location ?? "position not recorded", r.reason, r.lastMovement].filter(Boolean).join(" · "),
      select: r.location && anchorOf(r.location) ? { kind: "location", id: r.location } : null, href: r.href,
    }));
    unit = "open records";
  }

  const empty = records.length ? null
    : Object.keys(f).length ? "Nothing recorded matches these filters."
    : layer === "picking" ? "No completed pick transactions in this period."
    : "Nothing is recorded for this layer at the moment.";
  return { match, snapshot, records, total: records.length, unit, empty, options: options(layer, s) };
}

