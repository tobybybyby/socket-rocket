"use client";

/**
 * The Warehouse Digital Twin screen. It owns what is being looked at (view, level, layer,
 * selection) and where the data comes from (recorded, demonstration, replay); the 2D plan and
 * the 3D scene only draw it.
 */
import { Box, Focus, Ruler, Layers, Maximize, Minimize, PanelLeftClose, Play, Presentation, RotateCcw, Search, SkipForward, Square } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { EMPTY_LOCATION, LAYERS, occupied, type LayerKey, type LocationState, type TwinSnapshot, isAnalytic, type ZoneMetrics } from "@/domain/twin";
import { layerView, type Filters } from "@/domain/filters";
import { anchorOf } from "@/domain/spatial";
import { replayLocations } from "./replay-state";
import type { EngineInfo } from "@/server/twin/view";
import type { FindResult, FollowStage } from "@/server/twin/records";
import { KpiStrip, LayerPanel, Legend, LEVELS } from "./chrome";
import { Drawer } from "./drawer";
import { FollowPanel, type Following } from "./follow";
import Plan2D from "./plan-2d";
import { ReplayBar, type ReplayState } from "./replay";
import { RecordsPanel } from "./records-panel";
import { Tour, type SceneSetup } from "./tour";
import { ValidationPanel } from "./validation-panel";
import { ask, focusedFace, moverFor, NO_TRANSIT, schedule, transitAt, presetFor, PRESETS, stockMap, type AnimClock, type CameraRequest, type Level, type Mover, type PresetKey, type Quality, type SceneProps, type Selection, type Transit, type ValidationView, DEFAULT_SHOW, type Show } from "./types";

const Scene = dynamic(() => import("./scene"), {
  ssr: false,
  loading: () => <p className="p-6 text-center text-sm text-muted-foreground">Preparing the 3D view…</p>,
});

const SCENARIOS = {
  inbound: [["A", "Normal receipt"], ["B", "Damaged goods"], ["C", "Late arrival"], ["D", "Staging congestion"], ["E", "Wrong put-away scan"]],
  outbound: [["A", "Mixed order"], ["B", "Emergency refill"], ["C", "Packing discrepancy"], ["D", "Conveyor breakdown"], ["E", "Q4 peak"], ["F", "Incorrect loading"], ["G", "Full journey"], ["H", "Station by station"]],
  control: [["A", "Customer return"], ["B", "Supplier return"], ["C", "Vendor-return capacity"], ["D", "Count discrepancy"], ["E", "Conveyor breakdown"], ["F", "Reach truck failure"], ["G", "Closed loop"]],
} as const;

// Asked once: every probe is a graphics context, and a browser keeps only a few alive.
let webglSupport: boolean | undefined;
const webgl = () => {
  if (webglSupport === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webglSupport = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webglSupport = false;
    }
  }
  return webglSupport;
};
const noSubscribe = () => () => {};

export function TwinApp({ initial, initialInfo, demoMode, start }: { initial: TwinSnapshot; initialInfo: EngineInfo; demoMode: boolean; start?: { layer?: LayerKey; zone?: string } }) {
  const router = useRouter();
  const [live, setLive] = useState({ snapshot: initial, info: initialInfo });
  const supported = useSyncExternalStore(noSubscribe, webgl, () => true);
  const [failure, setFailure] = useState<string | null>(null);
  const [wanted, setView] = useState<"3d" | "2d">("3d");
  const view = failure || !supported ? "2d" : wanted;
  const [level, setLevel] = useState<Level>(start?.zone || start?.layer ? "warehouse" : "site");
  const [preset, setPreset] = useState<PresetKey>(start?.zone || start?.layer ? "warehouse" : "site");
  const [camera, setCamera] = useState<CameraRequest>(() => { const p = PRESETS[start?.zone || start?.layer ? "warehouse" : "site"]; return { ...p, target: [...p.target] as [number, number], n: 0 }; });
  const [layer, setLayer] = useState<LayerKey>(start?.layer ?? "live");
  const [selection, setSelection] = useState<Selection>(start?.zone ? { kind: "zone", id: start.zone } : null);
  const [highlight, setHighlight] = useState<string[]>([]);
  const [show, setShow] = useState<Show>(DEFAULT_SHOW);
  const [quality, setQuality] = useState<Quality>("balanced");
  // null follows the screen size: open beside the model on a wide screen, closed on a narrow one.
  const [panel, setPanel] = useState<boolean | null>(null);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [movers, setMovers] = useState<Mover[]>([]);
  const [levelShown, setLevelShown] = useState<number | null>(null);
  const [exploded, setExploded] = useState(false);
  const [following, setFollowing] = useState<Following | null>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [replayState, setReplayState] = useState<ReplayState | null>(null);
  const [touring, setTouring] = useState(false);
  const [full, setFull] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [transit, setTransit] = useState<Transit>(NO_TRANSIT);
  const [epoch, setEpoch] = useState(0);
  const latest = useRef(initial);
  const [filters, setFilters] = useState<Filters>({});
  const pickDays = useRef("30");
  const [validation, setValidation] = useState<ValidationView | null>(null);

  const root = useRef<HTMLDivElement>(null);
  const clock = useRef<AnimClock>({ t: 0, speed: 1, paused: false });
  const seen = useRef({ highWater: initial.highWater, mode: initial.mode });
  const tourDemo = useRef<string | null>(null);

  useEffect(() => {
    clock.current.speed = speed;
    clock.current.paused = paused;
  }, [speed, paused]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      if (!clock.current.paused) clock.current.t += (Math.min(100, now - last) / 1000) * clock.current.speed;
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  /* One batched read. New ledger rows since the last one become movements. */
  const refresh = useCallback(async () => {
    const r = await ask(`/api/twin?pickDays=${pickDays.current}`, { cache: "no-store" });
    if (!r.ok) return setNotice("The latest data could not be read. What is shown may be out of date.");
    const next: { snapshot: TwinSnapshot; info: EngineInfo } = await r.json();
    const s = next.snapshot;
    if (s.mode !== seen.current.mode || s.highWater < seen.current.highWater) {
      setMovers([]);
      setEpoch((e) => e + 1);
    } else {
      const now = clock.current.t;
      const moves = s.moves.filter((m) => m.id > seen.current.highWater).slice(-12);
      // Loading is recorded on the handling unit, not as a stock movement: from staging to the vehicle's door.
      const waiting = new Set(latest.current.staged.filter((x) => x.ready).map((x) => x.unit));
      const loaded = s.staged.filter((x) => !x.ready && waiting.has(x.unit)).flatMap((x, i) => {
        const door = s.vehicles.find((v) => v.reference === x.shipment)?.dock;
        return door ? [{ id: -(Date.now() + i), type: "LOAD", at: s.clock, from: x.position, to: `DOCK-${door}`, lpn: x.unit, sku: "", quantity: 1, uom: "unit" }] : [];
      });
      const fresh = [...moves, ...loaded].flatMap((m, i) => moverFor(m, now + i * 0.8, s) ?? []);
      if (fresh.length) setMovers((old) => schedule(old, fresh, now));
    }
    latest.current = s;
    seen.current = { highWater: s.highWater, mode: s.mode };
    setLive(next);
    setNotice(null);
  }, []);

  useEffect(() => {
    if (replaying) return;
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [refresh, replaying]);

  // Which destinations are still empty on screen follows the same clock as the machines.
  useEffect(() => {
    let key = "";
    const update = () => {
      const next = transitAt(movers, clock.current.t);
      const now = `${[...next.hidden].join()}|${next.busy.forklift}|${next.busy.palletJack}`;
      if (now !== key) {
        key = now;
        setTransit(next);
      }
    };
    update();
    const timer = setInterval(update, 150);
    return () => clearInterval(timer);
  }, [movers]);

  const sim = useCallback(async (body: object) => {
    setBusy(true);
    const r = await ask("/api/twin/sim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) setNotice(await r.text());
    await refresh();
    setBusy(false);
    return r.ok;
  }, [refresh]);

  const startDemo = async (engine: string, scenario: string) => {
    setPlaying(false);
    setReplaying(false);
    setReplayState(null);
    if (await sim({ op: "start", engine, scenario })) router.refresh();
  };
  const exitDemo = async () => {
    setPlaying(false);
    if (live.snapshot.mode === "demo" && (await sim({ op: "exit" }))) router.refresh();
  };

  // Playing a demonstration: one event at a time, never overlapping, stopped by pause.
  useEffect(() => {
    if (!playing || paused || busy || !live.info.playable || live.info.finished) return;
    const timer = setTimeout(() => void sim({ op: "step" }), 2500 / speed);
    return () => clearTimeout(timer);
  }, [playing, paused, busy, live, speed, sim]);

  const look = useCallback((c: Omit<CameraRequest, "n">) => setCamera((old) => ({ ...c, n: old.n + 1 })), []);
  const goPreset = useCallback((key: PresetKey) => {
    const p = PRESETS[key];
    setPreset(key);
    setLevel(p.level);
    look({ target: [...p.target] as [number, number], distance: p.distance, polar: p.polar, azimuth: p.azimuth });
  }, [look]);

  const validate = async () => {
    if (validation) return setValidation(null);
    const r = await ask("/api/twin/validation", { cache: "no-store" });
    if (!r.ok) return setNotice("The spatial checks could not be run.");
    setValidation({ report: await r.json(), anchors: true, volumes: false, zones: true, paths: false, ids: true });
    setPanel(true);
    goPreset("warehouse");
  };

  /* In replay the stock is the rebuilt one, and nothing that has no history is shown. */
  const snapshot = useMemo<TwinSnapshot>(() => {
    if (!replaying || !replayState) return live.snapshot;
    const locations = replayLocations(replayState);
    const at = replayState.at ? replayState.data.events[replayState.at - 1].at : replayState.data.from;
    return {
      ...live.snapshot, mode: "replay", modeLabel: "Reconstructed from the ledger", clock: at, locations,
      equipment: [], workers: [], roster: [], reverse: [], rtv: null, vehicles: [], cartons: [], staged: [], exceptions: [], zones: [], moves: [],
      conveyor: { available: true, note: null },
      kpi: { ...live.snapshot.kpi, reserveOccupied: locations.filter((l) => l.type === "RESERVE" && occupied(l)).length, inboundDocks: 0, outboundDocks: 0, workers: 0, equipment: 0, orderProgressPct: null, critical: 0 },
    };
  }, [live, replaying, replayState]);

  const [zoneMetrics, setZoneMetrics] = useState<ZoneMetrics>();
  const analytic = isAnalytic(layer);
  useEffect(() => {
    if (!analytic || zoneMetrics) return;
    void fetch("/api/analytics/zones").then(async (r) => (r.ok ? setZoneMetrics((await r.json()) as ZoneMetrics) : setNotice("Analytics could not be loaded."))).catch(() => setNotice("Analytics could not be loaded."));
  }, [analytic, zoneMetrics]);
  const view3 = useMemo(() => layerView(layer, { ...snapshot, zoneMetrics }, filters), [layer, snapshot, zoneMetrics, filters]);
  const filter = (next: Filters) => {
    setFilters(next);
    const days = next.period ?? "30";
    if (days !== pickDays.current) {
      pickDays.current = days;
      void refresh();
    }
  };
  const chooseLayer = useCallback((next: LayerKey) => {
    setLayer(next);
    setFilters({});
  }, []);

  const stock = useMemo(() => {
    const map = stockMap(snapshot.locations);
    for (const code of highlight) if (!map.has(code)) map.set(code, EMPTY_LOCATION(code));
    return map;
  }, [snapshot, highlight]);

  const select = useCallback((s: Selection) => {
    setSelection(s);
    setFollowing(null);
    if (s?.kind !== "face" && s?.kind !== "location") setExploded(false);
  }, []);

  const rackView = (face: string) => {
    setLevel("rack");
    setSelection({ kind: "face", id: face });
    look(presetFor({ kind: "face", id: face }, snapshot)!);
  };
  const focus = () => {
    const to = presetFor(selection ?? (highlight[0] ? { kind: "location", id: highlight[0] } : null), snapshot);
    if (to) look(to);
  };

  const locate = (codes: string[]) => {
    setHighlight(codes);
    const to = codes[0] ? presetFor({ kind: "location", id: codes[0] }, snapshot) : null;
    if (to) {
      setLevel("warehouse");
      look(codes.length > 1 ? { target: [-6, 18], distance: 62, polar: 0.6, azimuth: 0 } : to);
    }
  };

  const followQuery = async (q: string) => {
    if (!q.trim()) return;
    const r = await ask(`/api/twin/follow?q=${encodeURIComponent(q.trim())}`);
    if (!r.ok) return setNotice(`Nothing is recorded under "${q.trim()}".`);
    const result: FindResult = await r.json();
    setNotice(null);
    setSelection(null);
    setFollowing({ result, step: null, auto: false });
    locate(result.locations);
  };

  const showStage = (stage: FollowStage) => {
    const code = anchorOf(stage.to) ? stage.to : anchorOf(stage.from) ? stage.from : null;
    setHighlight(code ? [code] : []);
    const to = code ? presetFor({ kind: "location", id: code }, snapshot) : null;
    if (to) look(to);
    const mover = moverFor({ id: -Date.now(), type: stage.type, at: stage.at, from: stage.from, to: stage.to, lpn: stage.lpn, sku: "", quantity: stage.quantity, uom: stage.uom }, clock.current.t, snapshot);
    setMovers(mover ? [mover] : []);
  };
  const replayMovement = (stages: FollowStage[]) => {
    let born = clock.current.t;
    const list = stages.slice(-20).flatMap((s, i) => {
      const m = moverFor({ id: -(Date.now() + i), type: s.type, at: s.at, from: s.from, to: s.to, lpn: s.lpn, sku: "", quantity: s.quantity, uom: s.uom }, born, snapshot);
      if (m) born += m.duration;
      return m ?? [];
    });
    setMovers(list);
    goPreset("warehouse");
  };

  const applyReplay = (next: ReplayState | null) => {
    // Stepping forward draws the movement that was just applied.
    if (next && replayState && next.data === replayState.data && next.at === replayState.at + 1) {
      const e = next.data.events[next.at - 1];
      const m = moverFor({ id: e.id, type: e.type, at: e.at, from: e.from, to: e.to, lpn: e.lpn, sku: e.sku, quantity: e.quantity, uom: e.uom }, clock.current.t, live.snapshot);
      setMovers((old) => (m ? [...old.filter((x) => x.id !== m.id), m].slice(-6) : old));
    } else setMovers([]);
    setReplayState(next);
  };

  const enterReplay = () => {
    setPlaying(false);
    setMovers([]);
    setFollowing(null);
    setSelection(null);
    setReplaying(true);
  };
  const exitReplay = () => {
    setReplaying(false);
    setReplayState(null);
    setMovers([]);
    void refresh();
  };

  const tourScene = async (scene: SceneSetup) => {
    goPreset(scene.preset);
    chooseLayer(scene.layer);
    select(scene.selection);
    setHighlight([]);
    const key = scene.demo ? `${scene.demo.engine}:${scene.demo.scenario}` : null;
    if (key && key !== tourDemo.current) {
      tourDemo.current = key;
      await startDemo(scene.demo!.engine, scene.demo!.scenario);
    }
    setPlaying(!!scene.demo);
    setPaused(false);
  };
  const endTour = () => {
    setTouring(false);
    setPlaying(false);
    if (tourDemo.current) void exitDemo();
    tourDemo.current = null;
    if (document.fullscreenElement) void document.exitFullscreen();
  };

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const fullscreen = () => {
    if (document.fullscreenElement) return void document.exitFullscreen();
    const refused = "This browser does not allow full screen here. Everything else works in the window.";
    void root.current?.requestFullscreen()?.catch(() => setNotice(refused));
    // Some embedded browsers neither grant nor refuse the request.
    setTimeout(() => { if (!document.fullscreenElement) setNotice(refused); }, 1500);
  };

  const fail = useCallback((reason: string) => setFailure(reason), []);
  const onReady = useCallback(() => setReady(true), []);

  /* The view toggles take things off the picture; the records behind it are unchanged. */
  const isolated = show.isolate && selection?.kind === "zone" ? selection.id : null;
  const inZone = (code: string) => !isolated || anchorOf(code)?.zone === isolated;
  const source = view3.snapshot;
  const shownStock = !show.inventory ? new Map<string, LocationState>() : isolated ? new Map([...stock].filter(([code]) => inZone(code))) : stock;
  const drawn: TwinSnapshot = {
    ...source,
    locations: !show.inventory ? [] : source.locations.filter((l) => inZone(l.code)),
    staged: !show.inventory || (isolated && isolated !== "OUTBOUND") ? [] : source.staged,
    cartons: !show.inventory ? [] : source.cartons,
    workers: show.workers ? source.workers.filter((w) => !isolated || w.zone === isolated) : [],
    equipment: show.equipment ? source.equipment.filter((e) => !isolated || e.zone === isolated) : [],
  };

  const props: SceneProps = {
    show,
    snapshot: drawn, match: view3.match, stock: shownStock, layer, level, selection, onSelect: select, highlight, movers, transit, epoch, clock, animating: !paused,
    validation: touring ? null : validation, labels: show.labels, walls: show.walls, roof: show.roof, quality, camera, levelShown: level === "rack" ? levelShown : null, exploded: level === "rack" && exploded,
  };
  const drawerOpen = !!selection || !!following;
  const mode = replaying ? "replay" : live.snapshot.mode;
  const badge = { recorded: ["RECORDED DATA", "bg-tone-success text-tone-success-fg"], demo: ["DEMO SIMULATION", "bg-tone-warning text-tone-warning-fg"], replay: ["HISTORICAL REPLAY", "bg-tone-special text-tone-special-fg"] }[mode];
  const segment = "h-7 rounded-md border px-2 text-xs font-medium hover:bg-muted aria-pressed:bg-navy aria-pressed:text-white";

  return (
    <div ref={root} className={`flex flex-col gap-1.5 bg-background ${full ? "h-screen p-2" : "lg:h-[calc(100dvh-5.5rem)] lg:min-h-[34rem]"}`} data-ready={view === "2d" || ready}>
      <h1 className="sr-only">Warehouse Digital Twin</h1>
      {!touring && <KpiStrip snapshot={snapshot} onPick={chooseLayer} />}

      <div role="toolbar" aria-label="View controls" className="flex flex-wrap items-center gap-1.5 rounded-md border bg-card p-1.5">
        <Button size="icon-sm" variant="outline" aria-label="Layer panel" aria-pressed={panel ?? undefined} onClick={() => setPanel((p) => !(p ?? window.matchMedia("(min-width: 1024px)").matches))}>{panel === false ? <Layers aria-hidden /> : <PanelLeftClose aria-hidden />}</Button>
        <div role="group" aria-label="Dimension" className="flex gap-0.5">
          <button type="button" className={segment} aria-pressed={view === "2d"} onClick={() => setView("2d")}><Square className="mr-1 inline size-3" aria-hidden />2D</button>
          <button type="button" className={segment} aria-pressed={view === "3d"} disabled={!!failure || !supported} onClick={() => setView("3d")}><Box className="mr-1 inline size-3" aria-hidden />3D</button>
        </div>
        <div role="group" aria-label="View level" className="flex gap-0.5">
          {LEVELS.map((l) => (
            <button key={l.key} type="button" className={segment} aria-pressed={level === l.key}
              onClick={() => (l.key === "site" ? goPreset("site") : l.key === "warehouse" ? goPreset("warehouse") : rackView(focusedFace(selection) ?? highlight.find((c) => /^R\d\d-/.test(c))?.slice(0, 3) ?? "R08"))}>
              {l.label}
            </button>
          ))}
        </div>
        <select aria-label="Camera preset" className="field h-7 text-xs" value={preset} onChange={(e) => goPreset(e.target.value as PresetKey)}>
          {Object.entries(PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
        </select>
        <select aria-label="Layer" className="field h-7 text-xs lg:hidden" value={layer} onChange={(e) => chooseLayer(e.target.value as LayerKey)}>
          {Object.entries(LAYERS).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}
        </select>
        <form className="flex items-center gap-1" role="search" onSubmit={(e) => { e.preventDefault(); void followQuery(query); }}>
          <input className="field h-7 w-44 text-xs" placeholder="Search or scan SKU, LPN, lot, order" aria-label="Search or scan SKU, licence plate, lot, carton, order or shipment" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Button size="icon-sm" type="submit" variant="outline" aria-label="Find"><Search aria-hidden /></Button>
        </form>
        <div role="group" aria-label="Data mode" className="flex gap-0.5">
          <button type="button" className={segment} aria-pressed={mode === "recorded"} onClick={() => { if (replaying) exitReplay(); void exitDemo(); }}>Live</button>
          {demoMode && (
            <select aria-label="Start a demonstration" className={`field h-7 w-24 text-xs ${mode === "demo" ? "border-tone-warning-fg bg-tone-warning" : ""}`} value="" onChange={(e) => { const [engine, key] = e.target.value.split(":"); if (key) void startDemo(engine, key); }}>
              <option value="">Demo…</option>
              {Object.entries(SCENARIOS).map(([engine, list]) => (
                <optgroup key={engine} label={engine === "inbound" ? "Inbound" : engine === "outbound" ? "Outbound" : "Returns and control"}>
                  {list.map(([key, title]) => <option key={key} value={`${engine}:${key}`}>{title}</option>)}
                </optgroup>
              ))}
            </select>
          )}
          <button type="button" className={segment} aria-pressed={mode === "replay"} onClick={enterReplay}>Replay</button>
        </div>
        <label className="text-xs">Speed <select className="field h-7 text-xs" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[0.5, 1, 2, 4].map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
        <button type="button" className={segment} aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? "Resume motion" : "Pause motion"}</button>
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="outline" aria-pressed={!!validation} onClick={() => void validate()}><Ruler aria-hidden /> Validate</Button>
          <Button size="sm" variant="outline" onClick={focus} disabled={!selection && !highlight.length}><Focus aria-hidden /> Focus</Button>
          <Button size="sm" variant="outline" onClick={() => { setSelection(null); setHighlight([]); setFollowing(null); setMovers([]); goPreset("site"); }}><RotateCcw aria-hidden /> Reset</Button>
          <Button size="icon-sm" variant="outline" aria-label={full ? "Leave full screen" : "Full screen"} onClick={() => fullscreen()}>{full ? <Minimize aria-hidden /> : <Maximize aria-hidden />}</Button>
          <Button size="sm" onClick={() => { setTouring(true); setPanel(false); setSelection(null); fullscreen(); }}><Presentation aria-hidden /> Presentation</Button>
        </div>
      </div>

      <div className={`relative flex gap-1.5 ${full ? "min-h-0 flex-1" : "h-[70dvh] min-h-[22rem] lg:h-auto lg:min-h-0 lg:flex-1"}`}>
        {panel !== false && !touring && (
          <div className={`absolute inset-y-0 left-0 z-10 w-52 shrink-0 overflow-y-auto rounded-md border bg-card shadow-md lg:static lg:shadow-none ${panel === null ? "hidden lg:block" : ""}`}>
            {validation ? (
              <ValidationPanel view={validation} selection={selection} onClose={() => setValidation(null)}
                onToggle={(k) => setValidation((v) => v && { ...v, [k]: !v[k] })}
                onSelect={(s) => { select(s); const to = presetFor(s, snapshot); if (to) look(to); }} />
            ) : <><RecordsPanel layer={layer} view={view3} filters={filters} onChange={filter} rtv={snapshot.rtv}
              asAt={new Date(snapshot.generatedAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              onSelect={(s) => { select(s); const to = presetFor(s, snapshot); if (to) { setLevel("warehouse"); look(to); } }} />
            <LayerPanel layer={layer} onLayer={chooseLayer} selection={selection} onSelect={(s) => { select(s); const to = presetFor(s, snapshot); if (to) look(to); }}
              show={show} quality={quality} threeD={view === "3d"}
              onToggle={(k) => setShow((v) => ({ ...v, [k]: !v[k] }))} onQuality={setQuality} /></>}
          </div>
        )}

        <div className="relative min-w-0 flex-1 overflow-hidden rounded-md border">
          {view === "3d" ? <Scene {...props} onFail={fail} onReady={onReady} /> : <Plan2D {...props} />}
          <div className="pointer-events-none absolute left-2 top-2 flex flex-col items-start gap-1">
            <p className={`rounded-md px-2 py-1 text-xs font-bold shadow-sm ${badge[1]}`} data-testid="twin-mode">{badge[0]}{mode === "demo" ? ` · ${live.info.label}` : ""}</p>
            {(failure || !supported) && <p className="rounded-md bg-tone-warning px-2 py-1 text-xs text-tone-warning-fg">3D is not available{failure ? `: ${failure}` : " in this browser"}. The 2D plan shows the same records.</p>}
            {notice && <p role="status" className="pointer-events-auto rounded-md bg-tone-warning px-2 py-1 text-xs text-tone-warning-fg">{notice}</p>}
            {!snapshot.conveyor.available && <p className="rounded-md bg-tone-danger px-2 py-1 text-xs text-tone-danger-fg">Conveyor stopped: {snapshot.conveyor.note?.replace(/\.$/, "")}. Cartons are moved by hand.</p>}
            {movers.length > 0 && <p className="rounded-md bg-card/90 px-2 py-1 text-[11px] shadow-sm">Moving markers illustrate recorded movements. Routes are estimated, not tracked. Equipment access to R01–R04 is not verified.</p>}
          </div>
          {touring && <Tour snapshot={snapshot} onScene={(s) => void tourScene(s)} onExit={endTour} />}
        </div>

        {drawerOpen && !touring && (
          <div className="absolute inset-y-0 right-0 z-10 w-[min(21rem,92%)] shrink-0 overflow-hidden rounded-md border bg-card shadow-md xl:static xl:shadow-none">
            {following ? (
              <FollowPanel following={following} onChange={setFollowing} onClose={() => { setFollowing(null); setHighlight([]); setMovers([]); }} onLocate={locate} onStage={showStage} onReplay={replayMovement} onFollow={(q) => void followQuery(q)} />
            ) : (
              <Drawer selection={selection!} snapshot={view3.snapshot} stock={stock} layer={layer} onSelect={select} onClose={() => setSelection(null)} onFollow={(q) => void followQuery(q)} onLocate={locate}
                level={level} onRackView={rackView} levelShown={levelShown} onLevelShown={setLevelShown} exploded={exploded} onExplode={setExploded} replaying={replaying} />
            )}
          </div>
        )}
      </div>

      {!touring && (
        <footer className="space-y-1 rounded-md border bg-card px-2 py-1">
          {replaying && <ReplayBar clock={live.snapshot.clock} speed={speed} state={replayState} onState={applyReplay} onExit={exitReplay} onMark={(code) => locate([code])} />}
          {mode === "demo" && (
            <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Demonstration controls">
              <Button size="sm" variant="outline" disabled={!live.info.playable || live.info.finished} aria-pressed={playing} onClick={() => { setPlaying(!playing); setPaused(false); }}>
                <Play aria-hidden /> {playing ? "Stop playing" : "Play"}
              </Button>
              <Button size="sm" variant="outline" disabled={!live.info.playable || live.info.finished || busy} onClick={() => void sim({ op: "step" })}><SkipForward aria-hidden /> Next event</Button>
              <Button size="sm" variant="outline" disabled={!live.info.playable || busy} onClick={() => { setPlaying(false); void sim({ op: "reset" }); }}>Restart scenario</Button>
              <Button size="sm" variant="outline" onClick={() => void exitDemo()}>Return to recorded data</Button>
              <span className="min-w-0 flex-1 truncate">{live.info.finished ? "Demonstration complete. " : ""}{live.info.last ?? "Ready."}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <Legend layer={layer} snapshot={view3.snapshot} period={filters.period === "1" ? "today" : `last ${filters.period ?? 30} days`} />
            <p className="text-xs text-muted-foreground">
              {mode === "replay" ? "As at " : "Time "}<span className="tabular-nums">{new Date(snapshot.clock).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              {" · "}{mode === "recorded" ? "Warehouse records" : mode === "demo" ? "Demonstration copy" : "Ledger reconstruction"}
              {" · updated "}{new Date(snapshot.generatedAt).toLocaleTimeString("en-GB")}
              {selection ? ` · selected ${selection.id}` : ""}
            </p>
          </div>
        </footer>
      )}
    </div>
  );
}
