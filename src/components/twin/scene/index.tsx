"use client";

/** The 3D view: camera, light, quality and the layers of the scene. Loaded only when it is shown. */
import { CameraControls, useProgress } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { focusedFace, HEAT_LAYERS, type CameraRequest, type Quality, type SceneProps } from "../types";
import { Actors, Conveyor } from "./actors";
import { HandlingLayer } from "./handling";
import { Vehicles } from "./vehicles";
import { useTemplates } from "./assets";
import { Labels, labelsFor } from "./labels";
import { Movers, Overlays } from "./overlays";
import { StaticModel } from "./static-model";
import { Stock } from "./stock";
import { Validation } from "./validation";

const DPR: Record<Quality, [number, number]> = { low: [0.75, 1], balanced: [1, 1.25], high: [1, 2] };

const eye = ({ target, distance, polar, azimuth }: CameraRequest): [number, number, number, number, number, number] => [
  target[0] + distance * Math.sin(polar) * Math.sin(azimuth),
  distance * Math.cos(polar),
  -target[1] + distance * Math.sin(polar) * Math.cos(azimuth),
  target[0], 0, -target[1],
];

function CameraRig({ request }: { request: CameraRequest }) {
  const controls = useRef<CameraControls>(null);
  const placed = useRef(false);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  useEffect(() => {
    // A narrow screen stands further back so the same area stays in view.
    const distance = request.distance * Math.max(1, 1.45 / aspect);
    void controls.current?.setLookAt(...eye({ ...request, distance }), placed.current);
    placed.current = true;
  }, [request, aspect]);
  return <CameraControls ref={controls} makeDefault maxPolarAngle={1.45} minDistance={5} maxDistance={260} smoothTime={0.35} dollyToCursor />;
}

/** Redraws when something outside the canvas changes, and offers a measurement for the performance report. */
function Housekeeping({ redraw, quality }: { redraw: unknown; quality: Quality }) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const frames = useRef(0);
  const times = useRef<number[]>([]);
  useFrame(() => {
    frames.current++;
    times.current.push(performance.now());
    if (times.current.length > 2000) times.current.splice(0, 1000);
  });
  useEffect(() => {
    const { gl } = get();
    gl.shadowMap.enabled = quality !== "low";
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [redraw, quality, get, invalidate]);
  useEffect(() => {
    const { gl } = get();
    const host = window as unknown as { __twinBench?: (ms?: number) => Promise<Record<string, number>> };
    host.__twinBench = (ms = 3000) =>
      new Promise((done) => {
        const from = frames.current;
        const start = performance.now();
        times.current = [];
        const tick = () => {
          invalidate();
          const elapsed = performance.now() - start;
          if (elapsed < ms) return void requestAnimationFrame(tick);
          const gaps = times.current.slice(1).map((t, i) => t - times.current[i]).sort((a, b) => a - b);
          const at = (q: number) => Math.round((gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))] ?? 0) * 10) / 10;
          done({
            medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99),
            fps: Math.round(((frames.current - from) / elapsed) * 1000), frames: frames.current - from,
            drawCalls: gl.info.render.calls, triangles: gl.info.render.triangles,
            geometries: gl.info.memory.geometries, textures: gl.info.memory.textures,
            pixelRatio: gl.getPixelRatio(), width: gl.domElement.width, height: gl.domElement.height,
          });
        };
        requestAnimationFrame(tick);
      });
    return () => { delete host.__twinBench; };
  }, [get, invalidate]);
  return null;
}

function World(props: SceneProps & { labelLayer: React.RefObject<HTMLDivElement | null>; onReady: () => void }) {
  const templates = useTemplates();
  const { quality, layer, walls, onSelect, selection, movers, animating, onReady } = props;
  const shadows = quality !== "low";
  const labels = useMemo(() => (props.labels ? labelsFor(props) : []), [props]);
  const clear = useCallback(() => onSelect(null), [onSelect]);
  useEffect(onReady, [onReady]);
  return (
    <>
      <color attach="background" args={["#e9eef4"]} />
      <hemisphereLight args={["#f7faff", "#737a85", 1.25]} />
      {/* A low fill from the opposite side, so rack faces turned away from the sun still read apart. */}
      <directionalLight position={[-45, 25, -30]} intensity={0.35} color="#dbe6ff" />
      <directionalLight
        position={[35, 70, 40]}
        intensity={1.75}
        color="#fff6e8"
        castShadow={shadows}
        shadow-mapSize={quality === "high" ? [2048, 2048] : [1024, 1024]}
        shadow-camera-left={-70}
        shadow-camera-right={70}
        shadow-camera-top={70}
        shadow-camera-bottom={-70}
        shadow-camera-far={220}
        shadow-bias={-0.0006}
        shadow-normalBias={0.05}
      />
      <StaticModel walls={walls} offices={props.show.offices} parked={props.show.parked} landscape={props.show.landscape} isolated={props.level === "rack" && !!focusedFace(selection)} dimmed={HEAT_LAYERS.includes(layer)} shadows={shadows} onGround={clear} />
      <Stock {...props} templates={templates} shadows={shadows} />
      <Actors {...props} templates={templates} />
      {/* Keyed by the data source, so switching to or resetting a demonstration does not drive anything. */}
      <Vehicles key={`v${props.epoch}`} {...props} templates={templates} />
      <Conveyor key={`c${props.epoch}`} {...props} />
      <HandlingLayer {...props} templates={templates} />
      <Overlays {...props} />
      <Movers {...props} />
      <Validation {...props} />
      <Labels labels={labels} layer={props.labelLayer} onSelect={onSelect} />
      <CameraRig request={props.camera} />
      <Housekeeping redraw={[props.snapshot, walls, selection, movers, animating, layer, props.level, props.validation, props.levelShown, props.show]} quality={quality} />
    </>
  );
}

function Loading() {
  const { active, progress } = useProgress();
  if (!active) return null;
  return (
    <div className="absolute inset-x-0 top-1/2 mx-auto w-64 rounded-md border bg-card p-3 text-center text-sm shadow">
      Loading the warehouse model, {Math.round(progress)}%
      <progress className="mt-2 w-full" max={100} value={progress} />
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode; onFail: (reason: string) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    this.props.onFail(error.message);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function Scene({ onFail, onReady, ...props }: SceneProps & { onFail: (reason: string) => void; onReady: () => void }) {
  const labelLayer = useRef<HTMLDivElement>(null);
  return (
    <div className="relative h-full w-full" data-testid="twin-3d">
      <Boundary onFail={onFail}>
        <Canvas
          frameloop="demand"
          flat
          shadows={{ type: THREE.PCFShadowMap }}
          dpr={DPR[props.quality]}
          camera={{ fov: 42, near: 0.5, far: 700, position: [0, 80, 95] }}
          gl={{ antialias: true, powerPreference: "high-performance" }}
          // Leaving the 3D view releases the context on purpose; only a loss while it is on screen is a failure.
          onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", () => { if (gl.domElement.isConnected) onFail("The graphics context was lost"); })}
          aria-label="Three-dimensional warehouse model"
        >
          <Suspense fallback={null}>
            <World {...props} labelLayer={labelLayer} onReady={onReady} />
          </Suspense>
        </Canvas>
      </Boundary>
      <div ref={labelLayer} className="pointer-events-none absolute inset-0 overflow-hidden" />
      <Loading />
    </div>
  );
}
