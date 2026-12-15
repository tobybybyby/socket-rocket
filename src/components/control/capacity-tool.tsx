"use client";

/** Interactive vendor-return capacity planner. A planning calculation, not a measured result. */
import { useState } from "react";
import { rtvCapacity, RTV, RTV_PLAN, RTV_SCENARIOS, type RtvPlan } from "@/domain/control";

const n = (x: number, d = 2) => x.toLocaleString("en-US", { maximumFractionDigits: d });

const FIELDS: [keyof RtvPlan, string, number][] = [
  ["outboundPallets", "Outbound volume, pallet equivalents a day", 0.1],
  ["defectPct", "Defect rate, %", 0.5],
  ["days", "Collection interval, days", 1],
  ["m2PerPallet", "Area per pallet, m²", 0.1],
  ["areaM2", "Annex area, m²", 1],
];

export function CapacityTool() {
  const [plan, setPlan] = useState<RtvPlan>(RTV_PLAN);
  const now = rtvCapacity(RTV_PLAN);
  const next = rtvCapacity(plan);
  const bars: { label: string; pct: number; area: number; custom?: boolean }[] = [
    ...RTV_SCENARIOS.map(([key, label, change]) => {
      const c = rtvCapacity({ ...RTV_PLAN, ...change });
      return { label: `${key}: ${label}`, pct: c.utilisationPct, area: c.requiredM2 };
    }),
    { label: "Your values", pct: next.utilisationPct, area: next.requiredM2, custom: true },
  ];
  const top = Math.max(100, ...bars.map((b) => b.pct)) * 1.1;
  return (
    <div className="grid gap-4">
      <p className="rounded-md border border-dashed bg-muted/60 px-3 py-2 text-sm">Planning calculation: accumulation without early collections. It is not a measurement of the warehouse.</p>
      <div className="flex flex-wrap items-end gap-3">
        {FIELDS.map(([key, label, step]) => (
          <label key={key} className="grid gap-1 text-xs text-muted-foreground">
            {label}
            <input type="number" min={0} step={step} value={plan[key]} onChange={(e) => setPlan({ ...plan, [key]: Math.max(0, Number(e.target.value) || 0) })} className="field w-36 text-foreground" />
          </label>
        ))}
        <button type="button" onClick={() => setPlan(RTV_PLAN)} className="h-8 rounded-md border px-3 text-sm">Reset</button>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 pr-4">Measure</th><th className="pr-4">Current design</th><th>Proposed</th></tr></thead>
          <tbody className="tabular-nums">
            {([
              ["Daily RTV volume, pallets", n(now.perDay, 3), n(next.perDay, 3)],
              ["Accumulated, pallet equivalents", n(now.pallets), n(next.pallets)],
              ["Required area, m²", n(now.requiredM2, 3), n(next.requiredM2, 3)],
              ["Utilisation, %", n(now.utilisationPct), n(next.utilisationPct)],
              ["Capacity shortage, m²", n(now.shortageM2), n(next.shortageM2)],
              [`Area to remove to reach ${RTV.warnPct}%, m²`, n(now.reductionM2), n(next.reductionM2)],
              [`Longest interval within ${RTV.warnPct}%, days`, now.recommendedDays ?? "–", next.recommendedDays ?? "–"],
              ["Annex capacity, pallets", now.capacityPallets, next.capacityPallets],
            ] as const).map(([label, a, b]) => (
              <tr key={label} className="border-b last:border-0"><td className="py-1.5 pr-4">{label}</td><td className="pr-4">{a}</td><td className="font-medium">{b}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <figure className="grid gap-2" aria-label="Utilisation by scenario">
        <figcaption className="text-xs text-muted-foreground">Utilisation of the annex. Marks: warning at {RTV.warnPct}%, full at 100%.</figcaption>
        {bars.map((b) => (
          <div key={b.label} className="grid gap-0.5 text-sm">
            <div className="flex justify-between gap-2"><span>{b.label}</span><span className="tabular-nums">{n(b.area, 3)} m² · {n(b.pct)}%{b.pct > 100 ? " · overflow" : b.pct >= RTV.warnPct ? " · warning" : ""}</span></div>
            <div className="relative h-4 rounded bg-muted">
              <div className={`h-4 rounded ${b.pct > 100 ? "bg-tone-danger-fg" : b.pct >= RTV.warnPct ? "bg-tone-warning-fg" : b.custom ? "bg-tone-special-fg" : "bg-primary"}`} style={{ width: `${(b.pct / top) * 100}%` }} />
              {[RTV.warnPct, 100].map((mark) => <span key={mark} className="absolute inset-y-0 w-0.5 bg-foreground/60" style={{ left: `${(mark / top) * 100}%` }} />)}
            </div>
          </div>
        ))}
      </figure>
    </div>
  );
}
