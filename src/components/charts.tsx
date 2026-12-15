"use client";

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty } from "@/components/page-parts";

const axis = { fontSize: 11, fill: "var(--muted-foreground)" };
const tooltip = { contentStyle: { borderRadius: 8, border: "1px solid var(--border)", fontSize: 12 } };

/** Fixed height so that neighbouring chart panels line up. */
function Frame({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <div role="img" aria-label={label} className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 224 }}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export function ThroughputChart({ data }: { data: { hour: string; inbound: number; outbound: number }[] }) {
  if (data.length === 0) return <Empty>No pallets received or dispatched in this period.</Empty>;
  return (
    <Frame label="Pallets received and dispatched by hour of day">
      <BarChart data={data} margin={{ left: -24, right: 4 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="hour" tick={axis} />
        <YAxis allowDecimals={false} tick={axis} />
        <Tooltip {...tooltip} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="inbound" name="Inbound pallets" fill="var(--chart-1)" radius={[2, 2, 0, 0]} />
        <Bar dataKey="outbound" name="Outbound pallets" fill="var(--chart-2)" radius={[2, 2, 0, 0]} />
      </BarChart>
    </Frame>
  );
}

export function UtilisationChart({ data }: { data: { day: string; pct: number; positions: number }[] }) {
  return (
    <Frame label="Reserve positions occupied at the end of each of the last 14 days, in percent">
      <LineChart data={data} margin={{ left: -20, right: 8, top: 8 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="day" tick={axis} />
        <YAxis domain={[0, 100]} unit="%" tick={axis} />
        <Tooltip {...tooltip} formatter={(v) => [`${v}%`, "Occupied"]} />
        <ReferenceLine y={85} stroke="var(--chart-3)" strokeDasharray="4 4" label={{ value: "85% limit", fontSize: 11, fill: "var(--muted-foreground)", position: "insideTopRight" }} />
        <Line type="monotone" dataKey="pct" stroke="var(--chart-1)" strokeWidth={2} dot={false} />
      </LineChart>
    </Frame>
  );
}

export function RoleChart({ data }: { data: { role: string; movements: number }[] }) {
  if (data.length === 0) return <Empty>No movements in this period.</Empty>;
  return (
    <Frame label="Stock movements in the period by the role that posted them">
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 12 }}>
        <CartesianGrid stroke="var(--border)" horizontal={false} />
        <XAxis type="number" allowDecimals={false} tick={axis} />
        <YAxis type="category" dataKey="role" width={128} tick={axis} />
        <Tooltip {...tooltip} />
        <Bar dataKey="movements" name="Movements" fill="var(--chart-1)" radius={[0, 2, 2, 0]} />
      </BarChart>
    </Frame>
  );
}

export interface Series {
  key: string;
  name: string;
}

/** Bars by category. Each series keeps the same colour slot wherever it appears. */
export function Bars({
  data,
  x,
  series,
  label,
  stacked,
  horizontal,
  empty,
}: {
  data: Record<string, string | number>[];
  x: string;
  series: Series[];
  label: string;
  stacked?: boolean;
  horizontal?: boolean;
  empty: string;
}) {
  if (!data.length) return <Empty>{empty}</Empty>;
  return (
    <Frame label={label}>
      <BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ left: horizontal ? 8 : -24, right: 8 }}>
        <CartesianGrid stroke="var(--border)" vertical={!!horizontal} horizontal={!horizontal} />
        {horizontal ? <XAxis type="number" allowDecimals={false} tick={axis} /> : <XAxis dataKey={x} tick={axis} />}
        {horizontal ? <YAxis type="category" dataKey={x} width={140} tick={axis} /> : <YAxis allowDecimals={false} tick={axis} />}
        <Tooltip {...tooltip} />
        {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} stackId={stacked ? "a" : undefined} fill={`var(--chart-${i + 1})`} radius={stacked ? 0 : 2} />
        ))}
      </BarChart>
    </Frame>
  );
}
