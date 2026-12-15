"use client";

/** Manual and automatic playback of the control demonstration. */
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { controlAction } from "@/server/control/actions";

export function SimPlayer({ finished }: { finished: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [fast, setFast] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  const send = useCallback((op: string, mode?: string) => {
    const form = new FormData();
    form.set("op", op);
    if (mode) form.set("mode", mode);
    start(async () => {
      const result = await controlAction(null, form);
      if (result) setMessage(result);
      if (result && !result.ok) setPlaying(false);
    });
  }, []);

  useEffect(() => {
    if (!playing || pending || finished) return;
    const timer = setTimeout(() => send("c.simStep", "next"), fast ? 800 : 3000);
    return () => clearTimeout(timer);
  }, [playing, pending, finished, fast, send]);

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => { setPlaying(false); send("c.simStep", "next"); }} disabled={pending || finished}>Next step</Button>
        <Button type="button" variant="outline" onClick={() => setPlaying(!playing)} disabled={finished}>{playing && !finished ? "Pause" : "Auto play"}</Button>
        <Button type="button" variant="outline" onClick={() => send("c.simStep", "stage")} disabled={pending || finished}>Next major stage</Button>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} /> Accelerated</label>
        <Button type="button" variant="outline" onClick={() => { setPlaying(false); send("c.simReset"); }} disabled={pending}>Reset</Button>
        <Button type="button" variant="secondary" onClick={() => { setPlaying(false); send("c.simExit"); }} disabled={pending}>Exit demonstration</Button>
        {pending && <span className="text-sm text-muted-foreground">Working…</span>}
        {finished && <span className="text-sm font-medium text-tone-success-fg">✓ Scenario complete</span>}
      </div>
      {message && <p role="status" className={`text-sm ${message.ok ? "" : "text-tone-danger-fg"}`}>{message.message}</p>}
    </div>
  );
}
