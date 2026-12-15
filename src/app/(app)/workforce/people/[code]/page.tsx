import Link from "next/link";
import { notFound } from "next/navigation";
import { Chart } from "@/components/analytics/chart";
import { DataTable, type Cell } from "@/components/analytics/table";
import { DataNote, Filters, fmt, Pair, Screen, Denied } from "@/components/analytics/ui";
import { Facts as FactList, Section } from "@/components/page-parts";
import { CATEGORIES, STAGES, STAGE_ZONE, type Category } from "@/domain/analytics/core";
import { analyticsContext, seesPeople } from "@/server/analytics/context";
import { CATEGORY_SERIES, hoursRow, personSummary, personTrend } from "@/server/analytics/people";

export const metadata = { title: "Employee profile" };

const stamp = (t: number) => new Date(t).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

export default async function Profile({ params, searchParams }: PageProps<"/workforce/people/[code]">) {
  const { code } = await params;
  const q = await searchParams;
  // Everyone may read their own profile; others only with the permission.
  const { facts, filter, window, source, user } = await analyticsContext(q, null);
  if (user.code !== code && !seesPeople(user.role)) return <Denied module="workforce" current="/workforce/people" />;
  if (!facts) return <Denied module="workforce" current="/workforce/people" />;
  const e = facts.employees.find((p) => p.code === code);
  if (!e) notFound();
  const s = personSummary(facts, filter, e);
  const trend = personTrend(facts, filter, e);
  const rows = [...s.activities].sort((a, b) => b.start - a.start);

  return (
    <Screen module="workforce" current="/workforce/people" title={`${e.name} · ${e.code}`} description="Figures to support coaching and planning. They are not a score: compare only work of the same kind, and read them with the delays outside the person's control.">
      <DataNote source={source} kinds={[source === "history" ? "synthetic" : "recorded", "calculated", "benchmark"]} />
      <Filters source={source} window={window} departments={false} />
      <Section title="Profile">
        <FactList items={[["Primary role", STAGES[e.primary]], ["Secondary roles", e.secondary.map((x) => STAGES[x]).join(", ") || "–"], ["Home area", <Link key="z" href={`/map?zone=${e.zone}&layer=workforce`} className="text-primary hover:underline">{e.zone}</Link>], ["Equipment authorisation", e.equipment.join(", ") || "None"], ["Shift", e.rostered ? "07:00–16:00" : "Not rostered"], ["Status", e.active ? "Active" : "Inactive"]]} />
      </Section>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {([
          ["Completed tasks", fmt(s.tasks, 0), "direct work finished"],
          ["Productivity", s.rate ? fmt(s.rate.value) : "–", s.rate ? `${s.rate.unit}, ${s.rate.stage.toLowerCase()} (n = ${s.rate.samples})` : "no finished work with a unit"],
          ["Standard-hour efficiency", s.efficiency.value === null ? "–" : `${fmt(s.efficiency.value)}%`, `n = ${s.efficiency.samples} with a standard`],
          ["Completed without exception", s.clean === null ? "–" : `${fmt(s.clean)}%`, `${s.exceptions} exceptions; not a quality inspection result`],
          ["Average processing", s.processingMin === null ? "–" : `${fmt(s.processingMin)} min`, "start to finish"],
          ["Average waiting", s.waitingMin === null ? "–" : `${fmt(s.waitingMin)} min`, "queued to start"],
          ["Operational utilisation", s.utilisation === null ? "–" : `${fmt(s.utilisation)}%`, "of net scheduled time"],
          ["Training", `${fmt(s.trainingHours)} h`, s.trainingHours ? "recorded in this period" : "none recorded in this period"],
        ] as const).map(([label, value, note]) => (
          <div key={label} className="panel px-3 py-2"><span className="block text-xs text-muted-foreground">{label}</span><b className="block text-xl tabular-nums">{value}</b><span className="block text-xs text-muted-foreground">{note}</span></div>
        ))}
      </div>
      <Section title="Where the scheduled time went" description={`Hours, each counted once. Delays outside the person's control: ${fmt(s.outsideControlHours)} h (waiting for stock or equipment, and downtime).`}>
        <Chart kind="hbar" height={120} unit="h" summary="Time distribution" data={[hoursRow("Time", s.time.total)]} series={CATEGORY_SERIES} />
        <p className="text-xs text-muted-foreground">{(Object.keys(CATEGORIES) as Category[]).filter((c) => s.time.total[c]).map((c) => `${CATEGORIES[c]} ${fmt(s.time.total[c] / 3_600_000)} h`).join(" · ") || "No scheduled time in this period."}</p>
      </Section>
      <Pair>
        <Section title="Completed tasks over time"><Chart kind="bar" summary="Completed tasks trend" data={trend} series={[{ key: "tasks", label: "Completed tasks" }]} /></Section>
        <Section title="Utilisation and efficiency" description="Percent"><Chart kind="line" unit="%" summary="Utilisation and efficiency trend" data={trend} series={[{ key: "utilisation", label: "Operational utilisation" }, { key: "efficiency", label: "Standard-hour efficiency" }]} /></Section>
      </Pair>
      <Section title={`Task history (${rows.length.toLocaleString("en-US")})`} description="Search by reference, date, zone, type or reason.">
        <DataTable
          head={["Reference", "Date", "Zone", "Type", "Start", "Completion", "Active min", "Waiting min", "Quantity", "Unit", "Outcome", "Reason"]}
          empty="No tasks in this period."
          rows={rows.map((a): Cell[] => [a.ref, a.day, STAGE_ZONE[a.stage], a.category === "direct" ? STAGES[a.stage] : a.category === "break" || a.category === "training" ? CATEGORIES[a.category] : `${STAGES[a.stage]} (${CATEGORIES[a.category].toLowerCase()})`, stamp(a.start), a.end === null ? null : stamp(a.end), a.end === null ? null : Math.round((a.end - a.start) / 60_000), a.queuedAt === undefined ? null : Math.max(0, Math.round((a.start - a.queuedAt) / 60_000)), a.quantity, a.unit, a.outcome, a.reason ?? null])}
        />
      </Section>
    </Screen>
  );
}
