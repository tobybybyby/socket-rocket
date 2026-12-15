"use client";

/** Global filters and the material-flow strip of the Control Tower. */
import { AlertTriangle, ArrowRight, RotateCcw } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { RANGES, type RangeKey } from "@/domain/period";
import { cn } from "@/lib/utils";

export function FilterBar({ range, from, to, zones }: { range: RangeKey; from: string; to: string; zones: { code: string; name: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [custom, setCustom] = useState({ open: range === "custom", from, to });

  function set(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    start(() => router.push(`${path}?${next}`, { scroll: false }));
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      <div role="group" aria-label="Period" className="flex flex-wrap rounded-md border bg-card p-0.5">
        {(Object.keys(RANGES) as RangeKey[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={range === key}
            onClick={() => (key === "custom" ? setCustom((c) => ({ ...c, open: true })) : set({ range: key, from: "", to: "" }))}
            className={cn("rounded px-2.5 py-1 text-xs", range === key ? "bg-navy text-white" : "hover:bg-muted")}
          >
            {RANGES[key]}
          </button>
        ))}
      </div>
      {custom.open && (
        <form
          className="flex flex-wrap items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            set({ range: "custom", from: custom.from, to: custom.to });
          }}
        >
          <input type="date" aria-label="From date" required value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="field h-8" />
          <input type="date" aria-label="To date" required min={custom.from} value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="field h-8" />
          <Button type="submit" size="lg">
            Apply
          </Button>
        </form>
      )}
      <select aria-label="Product category" value={params.get("family") ?? ""} onChange={(e) => set({ family: e.target.value })} className="field h-8">
        <option value="">All categories</option>
        <option value="WIRE">Wire</option>
        <option value="WIRING_DEVICE">Wiring device</option>
        <option value="PROTECTION">Protection</option>
      </select>
      <select aria-label="Warehouse zone" value={params.get("zone") ?? ""} onChange={(e) => set({ zone: e.target.value })} className="field h-8">
        <option value="">All zones</option>
        {zones.map((z) => (
          <option key={z.code} value={z.code}>
            {z.name}
          </option>
        ))}
      </select>
      {params.size > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setCustom({ open: false, from: "", to: "" });
            start(() => router.push(path, { scroll: false }));
          }}
        >
          <RotateCcw aria-hidden />
          Reset
        </Button>
      )}
      {pending && <span className="text-xs text-muted-foreground">Updating…</span>}
    </div>
  );
}

export interface FlowStage {
  key: string;
  label: string;
  wip: number;
  completed: number | null;
  throughput: number | null;
  processing?: number | null;
  waiting?: number | null;
  bottleneck?: boolean;
  /** Shown instead of counts where the activity is not recorded. */
  note?: string;
}

/** Which stages each kind of goods passes through (A2 flow). */
const ROUTES: Record<string, string[] | null> = {
  "All routes": null,
  "Full pallets": ["receiving", "qc", "putaway", "reserve", "staging", "dispatch"],
  "Wire reels": ["receiving", "qc", "putaway", "reserve", "picking", "staging", "dispatch"],
  "Full cartons": ["receiving", "qc", "putaway", "reserve", "replenishment", "picking", "packing", "staging", "dispatch"],
};

const minutes = (m: number) => (m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`);

export function MaterialFlow({ stages }: { stages: FlowStage[] }) {
  const [route, setRoute] = useState("All routes");
  const used = ROUTES[route];
  return (
    <div className="space-y-2">
      <div role="group" aria-label="Route" className="flex flex-wrap gap-1">
        {Object.keys(ROUTES).map((r) => (
          <button key={r} type="button" aria-pressed={route === r} onClick={() => setRoute(r)} className={cn("rounded border px-2 py-0.5 text-xs", route === r && "border-primary bg-tone-info text-tone-info-fg")}>
            {r}
          </button>
        ))}
      </div>
      <ol className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-9">
        {stages.map((s, i) => (
          <li key={s.key} className={cn("relative rounded-md border p-2", used && !used.includes(s.key) && "opacity-35", s.bottleneck && "border-tone-warning-fg bg-tone-warning")}>
            <p className="flex min-h-8 items-start justify-between gap-1 text-xs font-semibold leading-tight">
              {s.label}
              {s.bottleneck && <AlertTriangle className="size-3.5 shrink-0 text-tone-warning-fg" aria-label="Bottleneck: waiting over 60 minutes" />}
            </p>
            <p className="text-xl font-semibold tabular-nums">{s.wip}</p>
            <p className="text-[11px] text-muted-foreground">in stage now</p>
            <dl className="mt-1 space-y-0.5 text-[11px]">
              {s.completed === null ? (
                <p className="text-muted-foreground">{s.note}</p>
              ) : (
                <>
                  <div className="flex justify-between gap-1">
                    <dt className="text-muted-foreground">Done</dt>
                    <dd className="font-medium">{s.completed}</dd>
                  </div>
                  <div className="flex justify-between gap-1">
                    <dt className="text-muted-foreground">Per hour</dt>
                    <dd className="font-medium">{s.throughput!.toFixed(1)}</dd>
                  </div>
                </>
              )}
              {s.processing != null && (
                <div className="flex justify-between gap-1">
                  <dt className="text-muted-foreground">Process</dt>
                  <dd className="font-medium">{minutes(s.processing)}</dd>
                </div>
              )}
              {s.waiting != null && (
                <div className="flex justify-between gap-1">
                  <dt className="text-muted-foreground">Wait</dt>
                  <dd className="font-medium">{minutes(s.waiting)}</dd>
                </div>
              )}
            </dl>
            {i < stages.length - 1 && <ArrowRight className="absolute -right-[11px] top-1/2 z-10 hidden size-3.5 text-muted-foreground xl:block" aria-hidden />}
          </li>
        ))}
      </ol>
    </div>
  );
}
