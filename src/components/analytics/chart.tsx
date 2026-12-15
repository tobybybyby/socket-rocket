"use client";

/** One chart component for every analytics screen, so colours, units and tooltips stay the same. */
import { useSyncExternalStore } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export const COLOURS = ["#2563eb", "#0d9488", "#b45309", "#7c3aed", "#475569", "#be185d", "#4d7c0f", "#0369a1", "#94a3b8"];

export interface ChartSeries { key: string; label: string; colour?: string; dashed?: boolean; type?: "bar" | "line"; axis?: "right" }

export interface ChartProps {
  kind: "line" | "bar" | "stacked" | "hbar" | "area" | "combo";
  data: Record<string, string | number | null>[];
  series: ChartSeries[];
  unit?: string;
  x?: string;
  height?: number;
  summary: string;
  /** Makes each bar group open the record list for its row. */
  links?: string[];
}

const mounted = () => () => {};
const tidy = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(v ?? "–"));

export function Chart({ kind, data, series, unit = "", x = "label", height = 240, summary, links }: ChartProps) {
  // Charts measure their container, which only exists in the browser.
  const ready = useSyncExternalStore(mounted, () => true, () => false);
  if (!data.length || data.every((row) => series.every((s) => row[s.key] === null || row[s.key] === undefined))) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Not enough data for this chart in the chosen period.</p>;
  }
  if (!ready) return <div style={{ height }} />;
  const horizontal = kind === "hbar";
  const Root = kind === "line" ? LineChart : kind === "area" ? AreaChart : kind === "combo" ? ComposedChart : BarChart;
  const open = (index: number | undefined) => {
    if (links && index !== undefined && links[index]) window.location.assign(links[index]);
  };
  return (
    <figure aria-label={summary} className="min-w-0">
      <ResponsiveContainer width="100%" height={height}>
        <Root data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 4, right: 8, left: horizontal ? 8 : -8, bottom: 0 }} onClick={links ? (s) => open(Number(s?.activeTooltipIndex)) : undefined} style={links ? { cursor: "pointer" } : undefined}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          {horizontal ? (
            <>
              <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={tidy} />
              <YAxis type="category" dataKey={x} width={130} tick={{ fontSize: 11 }} interval={0} />
            </>
          ) : (
            <>
              <XAxis dataKey={x} tick={{ fontSize: 11 }} minTickGap={16} />
              <YAxis yAxisId="left" tick={{ fontSize: 11 }} tickFormatter={tidy} />
              {series.some((s) => s.axis === "right") && <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} domain={[0, 100]} unit="%" />}
            </>
          )}
          <Tooltip formatter={(v, name) => [`${tidy(v)}${unit ? ` ${unit}` : ""}`, name]} contentStyle={{ fontSize: 12 }} />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {series.map((s, i) => {
            const colour = s.colour ?? COLOURS[i % COLOURS.length];
            const common = { dataKey: s.key, name: s.label, isAnimationActive: false, ...(horizontal ? {} : { yAxisId: s.axis === "right" ? "right" : "left" }) };
            if (kind === "line" || s.type === "line") return <Line key={s.key} {...common} stroke={colour} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} dot={data.length < 16} connectNulls={false} />;
            if (kind === "area") return <Area key={s.key} {...common} stroke={colour} fill={colour} fillOpacity={0.18} />;
            return <Bar key={s.key} {...common} fill={colour} stackId={kind === "stacked" || kind === "hbar" ? "all" : undefined} />;
          })}
        </Root>
      </ResponsiveContainer>
    </figure>
  );
}
