"use client";

/** The forward picking line: a plan view of faces and racks, and the front of one rack lane by lane. */
import Link from "next/link";
import { useState } from "react";
import { ActionForm } from "@/components/inbound/forms";
import { cn } from "@/lib/utils";
import type { LaneState, LaneView } from "@/server/outbound/views";

const STATE: Record<LaneState, { label: string; mark: string; cls: string }> = {
  green: { label: "Sufficient", mark: "✓", cls: "bg-tone-success text-tone-success-fg border-tone-success-fg" },
  amber: { label: "Nearing minimum", mark: "!", cls: "bg-tone-warning text-tone-warning-fg border-tone-warning-fg" },
  red: { label: "Shortage or blocked", mark: "✕", cls: "bg-tone-danger text-tone-danger-fg border-tone-danger-fg" },
  blue: { label: "Active picking", mark: "▶", cls: "bg-primary/15 text-primary border-primary" },
  purple: { label: "Refilling", mark: "↻", cls: "bg-tone-special text-tone-special-fg border-tone-special-fg" },
  grey: { label: "Empty or unallocated", mark: "–", cls: "bg-muted text-muted-foreground border-border" },
};
const WORST: LaneState[] = ["red", "purple", "blue", "amber", "green", "grey"];
const worst = (lanes: LaneView[]) => WORST.find((s) => lanes.some((l) => l.state === s)) ?? "grey";

interface Filters {
  level: string;
  family: string;
  velocity: string;
  state: string;
  person: string;
}

export function ForwardLine({ faces, lanes, initialBay, initialLane }: { faces: LaneView[]; lanes: LaneView[]; initialBay: number; initialLane: string | null }) {
  const [bay, setBay] = useState(initialBay);
  const [selected, setSelected] = useState<string | null>(initialLane);
  const [f, setF] = useState<Filters>({ level: "", family: "", velocity: "", state: "", person: "" });
  const match = (l: LaneView) =>
    (!f.level || String(l.level) === f.level) && (!f.family || l.family === f.family) && (!f.velocity || l.velocity === f.velocity) &&
    (!f.state || (f.state === "urgent" ? l.state === "red" || l.state === "amber" : f.state === "active" ? l.pendingPicks > 0 : f.state === "exception" ? Boolean(l.exception) : l.state === f.state)) &&
    (!f.person || l.pickers.includes(f.person));
  const filtering = Object.values(f).some(Boolean);
  const people = [...new Set([...faces, ...lanes].flatMap((l) => l.pickers))].sort();
  const lane = [...faces, ...lanes].find((l) => l.code === selected) ?? null;
  const rack = lanes.filter((l) => l.bay === bay);

  const select = (name: keyof Filters, label: string, options: [string, string][]) => (
    <label className="grid gap-0.5 text-xs text-muted-foreground">
      {label}
      <select value={f[name]} onChange={(e) => setF({ ...f, [name]: e.target.value })} className="field h-8 text-foreground">
        <option value="">All</option>
        {options.map(([v, t]) => (
          <option key={v} value={v}>{t}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-end gap-3 p-3">
        {select("level", "Level", [["3", "Level 3"], ["2", "Level 2"], ["1", "Level 1"]])}
        {select("family", "Category", [["WIRING_DEVICE", "Wiring devices"], ["PROTECTION", "Protection"]])}
        {select("velocity", "ABC class", [["A", "A"], ["B", "B"], ["C", "C"]])}
        {select("state", "Status", [["urgent", "Urgent"], ["active", "Picks waiting"], ["purple", "Refilling"], ["exception", "Exceptions"], ["grey", "Empty"]])}
        {select("person", "Picker", people.map((p) => [p, p]))}
        <ul className="ml-auto flex flex-wrap gap-1.5" aria-label="Colour key">
          {Object.values(STATE).map((s) => (
            <li key={s.label} className={cn("rounded border px-1.5 py-0.5 text-[11px]", s.cls)}>
              {s.mark} {s.label}
            </li>
          ))}
        </ul>
      </div>

      <section className="panel overflow-x-auto p-3" aria-label="Plan view of the picking line">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Plan view, not to scale. Refill from the rear, pick from the front.</p>
        <div className="min-w-[880px] space-y-2">
          <div className="rounded border border-dashed py-1 text-center text-[11px] text-muted-foreground">Rear replenishment side · drop-off points DROP-1 (pallet faces) and DROP-2 (carton flow)</div>
          <div className="flex gap-2">
            <div className="flex gap-1" role="group" aria-label="Pallet faces">
              {faces.map((face) => (
                <button key={face.code} type="button" onClick={() => setSelected(face.code)} aria-pressed={selected === face.code}
                  className={cn("w-14 rounded border-2 px-1 py-2 text-[11px] leading-tight", STATE[face.state].cls, selected === face.code && "ring-2 ring-foreground", filtering && !match(face) && "opacity-30")}>
                  <span className="block font-semibold">{face.code}</span>
                  <span className="block">{STATE[face.state].mark} {face.cartons} ct</span>
                </button>
              ))}
            </div>
            <div className="flex flex-1 gap-1" role="group" aria-label="Carton-flow racks">
              {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => {
                const own = lanes.filter((l) => l.bay === n);
                const hit = own.filter(match).length;
                const state = worst(filtering ? own.filter(match) : own);
                return (
                  <button key={n} type="button" onClick={() => { setBay(n); setSelected(null); }} aria-pressed={bay === n}
                    className={cn("flex-1 rounded border-2 px-1 py-2 text-[11px] leading-tight", STATE[state].cls, bay === n && "ring-2 ring-foreground", filtering && !hit && "opacity-30")}>
                    <span className="block text-sm font-semibold">CF{String(n).padStart(2, "0")}</span>
                    <span className="block">{STATE[state].mark} {filtering ? `${hit} match` : `${own.reduce((s, l) => s + l.pendingPicks, 0)} picks`}</span>
                  </button>
                );
              })}
            </div>
            <div className="w-24 rounded border border-dashed p-1 text-center text-[11px] text-muted-foreground">Expansion space</div>
          </div>
          <div className="rounded border border-dashed py-1 text-center text-[11px] text-muted-foreground">Front picking side · pick-to-light</div>
          <div className="flex items-center gap-2 text-[11px]">
            <div className="flex-1 rounded bg-muted py-1.5 text-center font-medium">Main conveyor → → →</div>
            <Link href="/packing" className="rounded border px-3 py-1.5 font-medium text-primary">Divert to packing ↘</Link>
          </div>
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
        <section className="panel overflow-x-auto p-3" aria-label={`Rack CF${String(bay).padStart(2, "0")} from the front`}>
          <h2 className="mb-2 text-sm font-semibold">Rack CF{String(bay).padStart(2, "0")}, front view: 3 levels × 6 lanes</h2>
          <div className="min-w-[640px] space-y-2">
            {[3, 2, 1].map((level) => (
              <div key={level} className="flex gap-1.5">
                <span className="w-7 self-center text-xs text-muted-foreground">L{level}</span>
                {Array.from({ length: 6 }, (_, i) => i + 1).map((position) => {
                  const l = rack.find((x) => x.level === level && x.position === position);
                  if (!l) return <span key={position} className="flex-1" />;
                  return (
                    <button key={position} type="button" onClick={() => setSelected(l.code)} aria-pressed={selected === l.code}
                      aria-label={`${l.code} ${l.skuCode ?? "unallocated"}: ${l.note}, ${l.cartons} of ${l.max} cartons`}
                      className={cn("flex-1 rounded border-2 p-1 text-left text-[11px] leading-tight", STATE[l.state].cls, selected === l.code && "ring-2 ring-foreground", filtering && !match(l) && "opacity-30")}>
                      <span className="flex justify-between font-semibold"><span>{position}</span><span>{STATE[l.state].mark}</span></span>
                      <span className="block truncate font-mono">{l.skuCode ?? "free"}</span>
                      <span className="mt-1 flex gap-0.5" aria-hidden>
                        {Array.from({ length: Math.min(l.max, 5) }, (_, c) => {
                          const front = c === 0 && l.units > 0;
                          const full = c < l.cartons;
                          const partial = front && l.front < l.unitsPerCarton;
                          return (
                            <span key={c} title={front ? "Front carton, open" : "Behind, sealed"}
                              className={cn("h-4 flex-1 rounded-sm border border-current", full && (partial ? "bg-gradient-to-t from-current from-50% to-transparent to-50%" : "bg-current"), front && "border-dashed")} />
                          );
                        })}
                      </span>
                      <span className="block tabular-nums">{l.units} {l.uom}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Carton blocks: the first, dashed, is the open front carton (half filled when partly picked); the others are sealed cartons behind it.</p>
        </section>

        <aside className="panel p-4" aria-live="polite">
          {!lane ? (
            <p className="text-sm text-muted-foreground">Select a lane or a pallet face.</p>
          ) : (
            <div className="space-y-3">
              <div>
                <h2 className="text-base font-semibold">{lane.code}</h2>
                <p className={cn("inline-block rounded border px-1.5 py-0.5 text-xs", STATE[lane.state].cls)}>{STATE[lane.state].mark} {lane.note}</p>
              </div>
              {lane.skuCode ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  {([
                    ["SKU", lane.skuCode], ["Product", lane.skuName], ["Units", `${lane.units} ${lane.uom}`], ["Cartons", `${lane.cartons} of ${lane.max}`],
                    ["In front carton", `${lane.units ? lane.front : 0} of ${lane.unitsPerCarton}`], ["Min / max", `${lane.min} / ${lane.max} cartons`],
                    ["Pending picks", `${lane.pendingPicks} tasks, ${lane.pending} ${lane.uom}`], ["Next refill", lane.nextRefill ?? "None planned"],
                    ["Empties in", lane.hoursToEmpty === null ? "No recent picks" : `about ${lane.hoursToEmpty.toFixed(1)} h`], ["Picker", lane.pickers.join(", ") || "–"],
                  ] as const).map(([k, v]) => (
                    <div key={k} className={k === "Product" ? "col-span-2" : ""}>
                      <dt className="text-xs text-muted-foreground">{k}</dt>
                      <dd className="font-medium">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm">No product is assigned to this lane.</p>
              )}
              {lane.exception && <p className="rounded-md bg-tone-danger px-2 py-1 text-sm text-tone-danger-fg">{lane.exception}</p>}
              {lane.orders.length > 0 && (
                <p className="text-sm">
                  Orders: {lane.orders.map((o) => <Link key={o} href={`/orders/${o}`} className="mr-2 font-medium text-primary underline">{o}</Link>)}
                </p>
              )}
              {lane.skuCode && (
                <div className="flex flex-wrap gap-x-3 gap-y-2 text-sm">
                  <Link className="text-primary underline" href={`/locations/${lane.code}`}>Inventory</Link>
                  <Link className="text-primary underline" href={`/products/${lane.skuCode}`}>Product</Link>
                  <Link className="text-primary underline" href={`/journey?q=${lane.skuCode}`}>History</Link>
                  <Link className="text-primary underline" href="/picking/exceptions">Report a discrepancy</Link>
                </div>
              )}
              {lane.skuId && <ActionForm key={lane.code} op="o.emergency" data={{ skuId: lane.skuId }} label="Generate refill task" size="lg" />}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
