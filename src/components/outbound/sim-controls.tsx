"use client";

/** Fulfilment demonstration controls. They sit in the layout, so playback continues across screens. */
import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { advanceFulfilment, exitSimulation, startFulfilment } from "@/server/sim-actions";

export interface SimControlsProps {
  scenario: string;
  title: string;
  clock: string;
  step: number;
  total: number;
  next: string | null;
  last: string;
}

// Simulated seconds that pass in one real second. "Walkthrough" runs one step every few seconds.
const SPEEDS = [1, 5, 20, 60, 0];

export function SimControls({ scenario, title, clock, step, total, next, last }: SimControlsProps) {
  const [playing, setPlaying] = useState(false);
  const [played, setPlayed] = useState(false);
  const [speed, setSpeed] = useState(0);
  const [busy, start] = useTransition();
  const finished = step >= total;

  const advance = useCallback(
    (input: { seconds?: number; stage?: boolean }) =>
      start(async () => {
        const result = await advanceFulfilment(input);
        if (result.finished) setPlaying(false);
      }),
    [],
  );

  useEffect(() => {
    if (!playing || busy || finished) return;
    const timer = setTimeout(() => advance(speed ? { seconds: speed * 2 } : {}), speed ? 2000 : 7000);
    return () => clearTimeout(timer);
  }, [playing, busy, finished, speed, advance]);

  return (
    <aside aria-label="Simulation controls" className="border-b-2 border-tone-warning-fg bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg lg:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link href="/outbound/simulation" className="font-semibold underline">
          Simulated data · Scenario {scenario}: {title}
        </Link>
        <span className="whitespace-nowrap">
          Simulated time <b className="tabular-nums">{clock}</b>
        </span>
        <span className="whitespace-nowrap tabular-nums">
          Step {step} of {total}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" disabled={finished} onClick={() => { setPlaying(!playing); setPlayed(true); }}>
            {playing ? "Pause" : played ? "Resume" : "Play"}
          </Button>
          <Button size="sm" variant="outline" disabled={finished || busy || playing} onClick={() => advance({})}>
            Next event
          </Button>
          <Button size="sm" variant="outline" disabled={finished || busy || playing} onClick={() => advance({ stage: true })}>
            Next major stage
          </Button>
          <label className="sr-only" htmlFor="out-speed">Speed</label>
          <select id="out-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="field h-7 text-foreground">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>{s ? `${s}×` : "Walkthrough"}</option>
            ))}
          </select>
          <form action={startFulfilment} onSubmit={() => { setPlaying(false); setPlayed(false); }}>
            <input type="hidden" name="scenario" value={scenario} />
            <Button type="submit" size="sm" variant="outline">Reset</Button>
          </form>
          <form action={exitSimulation}>
            <input type="hidden" name="to" value="/outbound/simulation" />
            <Button type="submit" size="sm" variant="outline">Exit</Button>
          </form>
        </div>
      </div>
      <p className="mt-1 line-clamp-2 text-xs" role="status">
        {busy ? "Working… " : finished ? "Scenario complete. " : next ? `Next: ${next}. ` : ""}
        {last}
      </p>
    </aside>
  );
}
