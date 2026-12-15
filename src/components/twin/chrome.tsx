"use client";

/** KPI strip, layer panel and legend around the model. */
import { LAYERS, LEGENDS, layerNotice, type LayerKey, type TwinSnapshot } from "@/domain/twin";
import { ZONES } from "@/domain/spatial";
import { type Level, type Quality, type Selection, VIEW_TOGGLES, type Show, type ViewToggle } from "./types";

export function KpiStrip({ snapshot, onPick }: { snapshot: TwinSnapshot; onPick: (layer: LayerKey) => void }) {
  const k = snapshot.kpi;
  const tiles: [string, string, LayerKey][] = [
    ["Reserve used", `${k.reserveTotal ? Math.round((k.reserveOccupied / k.reserveTotal) * 100) : 0}% · ${k.reserveOccupied}/${k.reserveTotal}`, "occupancy"],
    ["Inbound docks", `${k.inboundDocks} of 3`, "live"],
    ["Outbound docks", `${k.outboundDocks} of 3`, "live"],
    ["People on tasks", `${k.workers} of ${snapshot.workforce.onShift} on shift`, "workforce"],
    ["Equipment in use", `${k.equipment} of ${snapshot.equipment.length}`, "equipment"],
    ["Order progress", k.orderProgressPct === null ? "No released orders" : `${k.orderProgressPct}% picked`, "flow"],
    ["Critical exceptions", `${k.critical}`, "exceptions"],
  ];
  // Only stock has a history; the other figures are not invented for a past moment.
  if (snapshot.mode === "replay") for (const tile of tiles.slice(1)) tile[1] = "Not in history";
  return (
    <ul className="flex gap-1.5 overflow-x-auto lg:grid lg:grid-cols-7">
      {tiles.map(([label, value, layer]) => (
        <li key={label} className="min-w-32 lg:min-w-0">
          <button type="button" onClick={() => onPick(layer)} className={`w-full rounded-md border bg-card px-2 py-1 text-left hover:bg-muted ${label === "Critical exceptions" && k.critical ? "border-tone-danger-fg" : ""}`}>
            <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
            <span className="block truncate text-sm font-semibold tabular-nums">{value}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function LayerPanel({ layer, onLayer, selection, onSelect, show, quality, onToggle, onQuality, threeD }: {
  layer: LayerKey;
  onLayer: (l: LayerKey) => void;
  selection: Selection;
  onSelect: (s: Selection) => void;
  show: Show;
  quality: Quality;
  onToggle: (k: ViewToggle) => void;
  onQuality: (q: Quality) => void;
  threeD: boolean;
}) {
  return (
    <div className="space-y-3 p-2 text-sm">
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-muted-foreground">Layer</legend>
        {(Object.keys(LAYERS) as LayerKey[]).map((key) => (
          <label key={key} className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 hover:bg-muted ${layer === key ? "bg-muted font-medium" : ""}`}>
            <input type="radio" name="layer" checked={layer === key} onChange={() => onLayer(key)} />
            {LAYERS[key].label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-muted-foreground">Show</legend>
        {(Object.keys(VIEW_TOGGLES) as ViewToggle[]).filter((k) => threeD || !["walls", "offices", "parked", "landscape", "roof"].includes(k)).map((k) => (
          <label key={k} className="flex items-center gap-2 px-1.5"><input type="checkbox" checked={show[k]} onChange={() => onToggle(k)} /> {VIEW_TOGGLES[k]}</label>
        ))}
        {show.isolate && selection?.kind !== "zone" && <p className="px-1.5 text-xs text-muted-foreground">Choose a zone below to isolate it.</p>}
      </fieldset>
      {threeD && (
        <label className="block text-xs font-semibold text-muted-foreground">
          Rendering quality
          <select className="field mt-1 w-full font-normal" value={quality} onChange={(e) => onQuality(e.target.value as Quality)}>
            <option value="low">Low</option>
            <option value="balanced">Balanced</option>
            <option value="high">High</option>
          </select>
        </label>
      )}
      <div>
        <p className="mb-1 text-xs font-semibold text-muted-foreground">Zones</p>
        <ul>
          {ZONES.map((z) => (
            <li key={z.code}>
              <button type="button" className={`w-full rounded px-1.5 py-0.5 text-left hover:bg-muted ${selection?.kind === "zone" && selection.id === z.code ? "bg-muted font-medium" : ""}`} onClick={() => onSelect({ kind: "zone", id: z.code })}>
                {z.name}{z.confidence === "provisional" ? " (provisional)" : ""}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Legend({ layer, snapshot, period }: { layer: LayerKey; snapshot: TwinSnapshot; period: string }) {
  const notice = layerNotice(layer, snapshot);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Legend">
      <b>{LAYERS[layer].label}</b>
      <span className="text-muted-foreground">({LAYERS[layer].unit}{layer === "picking" ? `, ${period}` : ""})</span>
      {notice ? (
        <span className="rounded bg-tone-warning px-1.5 text-tone-warning-fg">{notice}</span>
      ) : (
        LEGENDS[layer].map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1">
            <span aria-hidden className="size-2.5 rounded-sm border border-slate-400" style={{ background: p.colour }} />
            {p.label}
          </span>
        ))
      )}
    </div>
  );
}

export const LEVELS: { key: Level; label: string }[] = [
  { key: "site", label: "Site" },
  { key: "warehouse", label: "Warehouse" },
  { key: "rack", label: "Rack" },
];
