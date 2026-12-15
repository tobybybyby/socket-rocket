"use client";

/** The filters of the layer on screen and the records behind what it shows. */
import Link from "next/link";
import { FILTER_LABEL, LAYER_FILTERS, type FilterKey, type Filters, type LayerView, type SourceRecord } from "@/domain/filters";
import { LAYERS, type LayerKey, type RtvState } from "@/domain/twin";
import type { Selection } from "./types";

const SHOWN = 40;

export function RecordsPanel({ layer, view, filters, onChange, onSelect, asAt, rtv }: {
  layer: LayerKey;
  view: LayerView;
  filters: Filters;
  onChange: (f: Filters) => void;
  onSelect: (s: Selection) => void;
  /** When the data was read. */
  asAt: string;
  rtv: RtvState | null;
}) {
  const active = LAYER_FILTERS[layer].filter((k) => filters[k]);
  const set = (k: FilterKey, v: string) => onChange({ ...filters, [k]: v || undefined });
  const open = (r: SourceRecord) => r.select && onSelect(r.select);
  return (
    <section className="space-y-2 border-b p-2 text-xs" aria-label="Layer filters and records" data-testid="records-panel">
      {LAYER_FILTERS[layer].map((k) => (
        <label key={k} className="block">
          <span className="text-muted-foreground">{FILTER_LABEL[k]}</span>
          <select className="field mt-0.5 h-7 w-full text-xs" aria-label={FILTER_LABEL[k]} value={filters[k] ?? (k === "period" ? "30" : "")} onChange={(e) => set(k, e.target.value)}>
            {k !== "period" && <option value="">All</option>}
            {view.options[k]?.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            {k === "period" && filters.period && !["1", "7", "30"].includes(filters.period) && <option value={filters.period}>Last {filters.period} days</option>}
          </select>
          {k === "period" && (
            <span className="mt-1 flex items-center gap-1">
              Custom days
              <input type="number" min={1} max={365} className="field h-6 w-16 text-xs" aria-label="Custom period in days" onKeyDown={(e) => { if (e.key === "Enter") set(k, e.currentTarget.value); }} onBlur={(e) => { if (e.target.value) set(k, e.target.value); }} />
            </span>
          )}
        </label>
      ))}
      {active.length > 0 && <button type="button" className="underline" onClick={() => onChange({})}>Clear filters</button>}
      {layer === "reverse" && rtv && (
        <div className="rounded-md border p-1.5">
          <p className="font-medium">Vendor-return area: {rtv.utilisationPct.toFixed(1)}% of {rtv.areaM2} m²</p>
          <p className="text-muted-foreground">Calculated from pallet equivalents; not surveyed positions. The annex cell is provisional.</p>
          <ul>
            {rtv.suppliers.map((s) => (
              <li key={s.name}>{s.name}: {s.pallets} pallet(s), {s.palletEquivalents.toFixed(2)} equivalent, oldest {s.oldestDays ?? "–"} days, {s.ready ? "ready for collection" : "not consolidated"}{s.collection ? `, collection ${s.collection}` : ""}</li>
            ))}
            {!rtv.suppliers.length && <li>No supplier stock awaiting return.</li>}
          </ul>
        </div>
      )}
      <details open={layer !== "live"}>
        <summary className="cursor-pointer font-semibold">{view.total} {view.unit} · {LAYERS[layer].label}</summary>
        <p className="text-muted-foreground">As at {asAt}</p>
        {view.empty && <p className="mt-1 rounded bg-muted p-1.5">{view.empty}</p>}
        <ul className="mt-1 space-y-1">
          {view.records.slice(0, SHOWN).map((r) => (
            <li key={r.key} className="rounded border p-1">
              {r.select ? <button type="button" className="text-left font-medium underline" onClick={() => open(r)}>{r.title}</button> : <span className="font-medium">{r.title}</span>}
              <p className="text-muted-foreground">{r.detail}</p>
              {r.href && <Link className="underline" href={r.href}>Open record</Link>}
            </li>
          ))}
        </ul>
        {view.total > SHOWN && <p className="mt-1 text-muted-foreground">First {SHOWN} shown; filter to see the rest.</p>}
      </details>
    </section>
  );
}
