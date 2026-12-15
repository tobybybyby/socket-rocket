"use client";

/** Presentation Mode: a guided walk through the twin, using only figures the records hold. */
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { occupied, type LayerKey, type TwinSnapshot } from "@/domain/twin";
import type { PresetKey, Selection } from "./types";

export interface SceneSetup {
  preset: PresetKey;
  layer: LayerKey;
  selection: Selection;
  demo: { engine: "inbound" | "outbound" | "control"; scenario: string } | null;
}

interface TourScene {
  title: string;
  preset: PresetKey;
  layer: LayerKey;
  text: (s: TwinSnapshot) => string[];
  pick?: (s: TwinSnapshot) => Selection;
  demo?: SceneSetup["demo"];
}

const n = (v: number) => v.toLocaleString("en-GB");
const count = (s: TwinSnapshot, type: string) => s.locations.filter((l) => l.type === type && occupied(l)).length;

export const TOUR: TourScene[] = [
  { title: "The distribution centre", preset: "site", layer: "live", text: () => ["A 9,800 m² site for an electrical-supplies distribution centre.", "Goods flow in a U: in at the front right, stored at the back, out at the front left."] },
  { title: "Appointment and yard", preset: "site", layer: "flow", text: (s) => ["Deliveries book a slot. Gate 2 receives, Gate 3 dispatches, Gate 1 is for staff.", `${s.vehicles.length} vehicles are recorded on site now.`], demo: { engine: "inbound", scenario: "A" } },
  { title: "Receiving and quality inspection", preset: "inbound", layer: "live", text: (s) => ["Docks I1 and I2 unload. Every pallet gets a licence plate and a quality check before it becomes available.", `${count(s, "INBOUND_STAGING")} of 21 inbound staging positions hold stock.`], demo: { engine: "inbound", scenario: "A" } },
  { title: "Intelligent storage", preset: "warehouse", layer: "flow", text: () => ["The system proposes a position from family rules, weight and travel distance.", "The operator confirms by scanning; a wrong scan posts nothing."], demo: { engine: "inbound", scenario: "E" } },
  {
    title: "Reserve inventory", preset: "reserve", layer: "occupancy",
    text: (s) => [`${n(s.kpi.reserveOccupied)} of ${n(s.kpi.reserveTotal)} pallet positions are occupied (${Math.round((s.kpi.reserveOccupied / s.kpi.reserveTotal) * 100)}%).`, "Each position has its own address: rack face, section, level and position."],
    pick: (s) => { const l = s.locations.find((x) => x.type === "RESERVE" && x.lpns.length); return l ? { kind: "location", id: l.code } : null; },
  },
  { title: "Replenishment", preset: "picking", layer: "replenishment", text: (s) => [`${s.locations.filter((l) => l.replen === "below").length} pick locations are below minimum and ${s.locations.filter((l) => l.replen === "pending" || l.replen === "emergency").length} have a refill on the way.`, "A reserve pallet is brought to the drop pocket behind the pick line."], demo: { engine: "outbound", scenario: "B" } },
  { title: "Forward picking and pick-to-light", preset: "picking", layer: "live", text: (s) => ["7 pallet faces and 9 carton-flow racks (162 lane places, 147 allocated) feed an L-shaped conveyor.", `${s.cartons.length} cartons are on the line now. A carton stops only where it has a line to pick.`], demo: { engine: "outbound", scenario: "H" }, pick: (s) => (s.cartons[0] ? { kind: "carton", id: s.cartons[0].code } : null) },
  { title: "Packing and VAS", preset: "packing", layer: "live", text: (s) => ["Each carton is checked by content and weight before it is sealed. Kits are assembled from picked components.", `${s.cartons.filter((c) => c.status !== "picking").length} cartons wait at packing.`], demo: { engine: "outbound", scenario: "C" } },
  { title: "Outbound staging and loading", preset: "outbound", layer: "live", text: (s) => [`${s.staged.length} of 32 outbound staging positions are filled.`, "Trucks are loaded in reverse delivery order, and each load is confirmed by scan."], demo: { engine: "outbound", scenario: "A" } },
  { title: "Dispatch", preset: "site", layer: "live", text: (s) => [`${s.kpi.outboundDocks} of 3 outbound docks are in use.`, "A truck leaves only after verification, seal and dispatch are confirmed; the stock is deducted once, at that confirmation."], demo: { engine: "outbound", scenario: "A" } },
  {
    title: "Returns and equipment exceptions", preset: "returns", layer: "exceptions",
    text: (s) => [`${s.locations.filter((l) => l.held && occupied(l)).length} locations hold quarantined stock.`, s.exceptions.length ? `${s.exceptions.length} exceptions are open, ${s.kpi.critical} critical. First: ${s.exceptions[0].title} (${s.exceptions[0].entity}).` : "No exception is open in the data shown."],
    demo: { engine: "outbound", scenario: "D" },
    pick: (s) => (s.exceptions[0] ? { kind: "exception", id: s.exceptions[0].id } : null),
  },
  {
    title: "Management overview", preset: "front", layer: "bottlenecks",
    text: (s) => [
      `Reserve ${Math.round((s.kpi.reserveOccupied / s.kpi.reserveTotal) * 100)}% full. ${s.kpi.workers} people on active tasks of ${s.workforce.onShift} on shift. ${s.kpi.critical} critical exceptions.`,
      `Order progress: ${s.kpi.orderProgressPct === null ? "no released orders" : `${s.kpi.orderProgressPct}% of released quantity picked`}.`,
      "Every pallet has an address and every movement a record. No measured before-and-after figures exist yet.",
    ],
  },
];

type Pace = "quick" | "detailed" | "manual";
// 12 scenes: about 2.5 minutes quick, 6 minutes detailed.
const SECONDS: Record<Pace, number> = { quick: 13, detailed: 30, manual: 0 };
const PACES: [Pace, string][] = [["quick", "Quick tour, about 2½ minutes"], ["detailed", "Detailed, about 6 minutes"], ["manual", "Manual, you press Next"]];

export function Tour({ snapshot, onScene, onExit }: { snapshot: TwinSnapshot; onScene: (s: SceneSetup) => void; onExit: () => void }) {
  const [index, setIndex] = useState<number | null>(null);
  const [auto, setAuto] = useState(false);
  const [pace, setPace] = useState<Pace>("quick");
  const [demos, setDemos] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [figures, setFigures] = useState(false);
  const seconds = SECONDS[pace];

  const show = (i: number) => {
    const scene = TOUR[i];
    setIndex(i);
    onScene({ preset: scene.preset, layer: scene.layer, selection: scene.pick?.(snapshot) ?? null, demo: demos ? (scene.demo ?? null) : null });
  };

  useEffect(() => {
    if (!auto || index === null || !seconds) return;
    const timer = setTimeout(() => (index < TOUR.length - 1 ? show(index + 1) : setAuto(false)), seconds * 1000);
    return () => clearTimeout(timer);
    // Restarted only when the scene or the pace changes, not on every data poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, index, seconds]);

  const scene = index === null ? null : TOUR[index];
  return (
    <div role="dialog" aria-label="Presentation" className="absolute bottom-3 left-1/2 z-20 w-[min(46rem,calc(100%-1.5rem))] -translate-x-1/2 rounded-lg border bg-card/95 p-3 shadow-lg">
      <div className="flex items-start justify-between gap-3">
        <div aria-live="polite">
          <p className="text-xs text-muted-foreground">{index === null ? "SOCKET-ROCKET WMS · Presentation Mode" : `SOCKET-ROCKET WMS · Scene ${index + 1} of ${TOUR.length} · ${snapshot.mode === "demo" ? "Demonstration data" : "Recorded data"}`}</p>
          <h3 className="text-lg font-semibold">{scene?.title ?? "Warehouse Digital Twin"}</h3>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Exit presentation" onClick={onExit}><X aria-hidden /></Button>
      </div>
      {index !== null && <progress className="mb-1 h-1.5 w-full" aria-label="Presentation progress" max={TOUR.length} value={index + 1} />}
      {scene && figures && (
        <dl className="mb-1 flex flex-wrap gap-x-4 text-xs" aria-label="Key figures">
          {[["Reserve used", `${Math.round((snapshot.kpi.reserveOccupied / snapshot.kpi.reserveTotal) * 100)}%`], ["Inbound docks", `${snapshot.kpi.inboundDocks} of 3`], ["Outbound docks", `${snapshot.kpi.outboundDocks} of 3`], ["People on tasks", `${snapshot.kpi.workers} of ${snapshot.workforce.onShift}`], ["Critical exceptions", `${snapshot.kpi.critical}`]].map(([k, v]) => (
            <div key={k} className="flex gap-1"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold">{v}</dd></div>
          ))}
        </dl>
      )}
      {scene ? (
        captions && <div className="space-y-1 text-sm">{scene.text(snapshot).map((t) => <p key={t}>{t}</p>)}</div>
      ) : (
        <div className="space-y-2 text-sm">
          <p>Twelve scenes from the gate to the management view.</p>
          <div className="flex flex-wrap gap-x-4">
            {PACES.map(([key, label]) => <label key={key} className="inline-flex items-center gap-1"><input type="radio" name="pace" checked={pace === key} onChange={() => setPace(key)} /> {label}</label>)}
          </div>
          <label className="flex items-center gap-1"><input type="checkbox" checked={demos} onChange={(e) => setDemos(e.target.checked)} /> Play the demonstrations in the scenes that have one (uses a separate copy of the data)</label>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {index === null ? (
          <>
            <Button size="sm" onClick={() => { show(0); setAuto(pace !== "manual"); }}><Play aria-hidden /> Start</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" disabled={index === 0} onClick={() => show(index - 1)}><ChevronLeft aria-hidden /> Previous</Button>
            <Button size="sm" variant="outline" disabled={index === TOUR.length - 1} onClick={() => show(index + 1)}>Next <ChevronRight aria-hidden /></Button>
            {pace !== "manual" && <Button size="sm" variant="outline" aria-pressed={auto} onClick={() => setAuto(!auto)}>{auto ? <><Pause aria-hidden /> Pause</> : <><Play aria-hidden /> Play</>}</Button>}
            <Button size="sm" variant="outline" onClick={() => show(0)}><RotateCcw aria-hidden /> Restart</Button>
          </>
        )}
        {index !== null && (
          <>
            <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} /> Captions</label>
            <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={figures} onChange={(e) => setFigures(e.target.checked)} /> Key figures</label>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={onExit}>Exit</Button>
      </div>
    </div>
  );
}
