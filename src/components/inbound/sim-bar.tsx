"use client";

/** The demonstration controls. They sit in the layout, so playback continues while screens change. */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { advanceSimulation, exitSimulation, startSimulation } from "@/server/sim-actions";

export interface SimBarProps {
  scenario: string;
  title: string;
  clock: string;
  unloaded: number;
  stored: number;
  total: number;
  last: string;
  finished: boolean;
}

const SPEEDS = [1, 5, 20, 60];

export function SimBar({ scenario, title, clock, unloaded, stored, total, last, finished }: SimBarProps) {
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(false);
  const [speed, setSpeed] = useState(20);
  const [busy, start] = useTransition();
  const [real, setReal] = useState<string | null>(null);
  const previous = useRef(0);

  useEffect(() => {
    const show = () => setReal(new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh" }));
    show();
    const timer = setInterval(show, 1000);
    return () => clearInterval(timer);
  }, []);

  const tick = useCallback(
    (input: { steps?: number; seconds?: number }) =>
      start(async () => {
        const result = await advanceSimulation(input);
        if (result.finished) setPlaying(false);
      }),
    [],
  );

  // One request at a time: the next is scheduled only after the last has answered.
  useEffect(() => {
    if (!playing || busy || finished) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      const elapsed = Math.min(3, (now - previous.current) / 1000);
      previous.current = now;
      tick({ seconds: elapsed * speed });
    }, 1000);
    return () => clearTimeout(timer);
  }, [playing, busy, finished, speed, tick]);

  return (
    <aside aria-label="Simulation controls" className="border-b-2 border-tone-warning-fg bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg lg:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/inbound/simulation" className="font-semibold underline">
          Simulated data · Scenario {scenario}: {title}
        </Link>
        <span className="whitespace-nowrap">
          Simulated time <b className="tabular-nums">{clock}</b>
          <span className="opacity-70"> · real time {real ?? "…"}</span>
        </span>
        <span className="whitespace-nowrap tabular-nums">
          {unloaded}/{total} unloaded · {stored} stored
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            disabled={finished}
            onClick={() => {
              previous.current = Date.now();
              setPlaying(!playing);
              setPlayed(true);
            }}
          >
            {playing ? "Pause" : played ? "Resume" : "Play"}
          </Button>
          <Button size="sm" variant="outline" disabled={finished || busy || playing} onClick={() => tick({ steps: 1 })}>
            Next step
          </Button>
          <label className="sr-only" htmlFor="sim-speed">
            Speed
          </label>
          <select id="sim-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field h-7 text-foreground">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          <form
            action={startSimulation}
            onSubmit={() => {
              setPlaying(false);
              setPlayed(false);
            }}
          >
            <input type="hidden" name="scenario" value={scenario} />
            <Button type="submit" size="sm" variant="outline">
              Reset scenario
            </Button>
          </form>
          <form action={exitSimulation}>
            <Button type="submit" size="sm" variant="outline">
              Exit simulation
            </Button>
          </form>
        </div>
      </div>
      <p className="mt-1 truncate text-xs" role="status">
        {finished ? "Scenario complete. " : busy && !playing ? "Working… " : ""}
        {last}
      </p>
    </aside>
  );
}
