import Link from "next/link";
import { DataNote, Denied, fmt, InfoLink, Screen } from "@/components/analytics/ui";
import { DataTable, type Cell } from "@/components/analytics/table";
import { Section } from "@/components/page-parts";
import { analyticsContext, one, seesPeople } from "@/server/analytics/context";
import { liveBoard, STATUSES, type Member, type Status } from "@/server/analytics/workforce";
import { cn } from "@/lib/utils";

export const metadata = { title: "Workforce overview" };

const TONE: Record<Status, string> = {
  Working: "bg-tone-success text-tone-success-fg", Travelling: "bg-tone-success text-tone-success-fg", Assigned: "bg-tone-info text-tone-info-fg", Available: "bg-tone-info text-tone-info-fg",
  Waiting: "bg-tone-warning text-tone-warning-fg", Blocked: "bg-tone-danger text-tone-danger-fg", "On Break": "bg-muted", Scheduled: "bg-muted", "Shift Completed": "bg-muted", Offline: "bg-muted text-muted-foreground",
};
const MARK: Record<Status, string> = { Working: "●", Travelling: "➜", Assigned: "◐", Available: "○", Waiting: "◔", Blocked: "✕", "On Break": "‖", Scheduled: "◷", "Shift Completed": "✓", Offline: "–" };
const Chip = ({ s }: { s: Status }) => <span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium", TONE[s])}>{MARK[s]} {s}</span>;
const clock = (t: number | null) => (t === null ? "–" : new Date(t).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }));
const workload = (m: Member) => (m.remaining === 0 ? "None" : m.remaining < 3 ? "Normal" : "High");

export default async function WorkforceOverview({ searchParams }: PageProps<"/workforce">) {
  const q = await searchParams;
  const { allowed, facts, db, now, user } = await analyticsContext(q, "workforce.view", "recorded");
  if (!allowed || !facts) return <Denied module="workforce" current="/workforce" />;
  const board = await liveBoard(db, facts, now);
  const named = seesPeople(user.role);
  const view = one(q, "view") ?? "table";
  const f = { role: one(q, "role") ?? "", zone: one(q, "zone") ?? "", shift: one(q, "shift") ?? "", status: one(q, "status") ?? "", type: one(q, "type") ?? "", equipment: one(q, "equipment") ?? "", load: one(q, "load") ?? "" };
  const members = board.members.filter((m) => (!f.role || m.role === f.role) && (!f.zone || m.zone === f.zone) && (!f.shift || m.shift === f.shift) && (!f.status || m.status === f.status) && (!f.type || m.taskType === f.type) && (!f.equipment || m.equipment === f.equipment) && (!f.load || workload(m) === f.load));
  const href = (extra: Record<string, string>) => `/workforce?${new URLSearchParams({ ...Object.fromEntries(Object.entries({ view, ...f }).filter(([, v]) => v)), ...extra })}`;
  const who = (m: Member) => (named ? m.name : `${m.role.replace(/_/g, " ").toLowerCase()} ${m.code}`);
  const selected = named ? board.members.find((m) => m.code === one(q, "person")) : undefined;
  const k = board.kpis;
  const tiles: [string, string | number, string, string?][] = [
    ["Scheduled", k.scheduled, `${k.accounts} accounts · ${k.support} station support, not in headcount`],
    ["Active", k.active, "on a task now"],
    ["Available", k.available, "on shift, no task"],
    ["Working", k.working, "task started"],
    ["Waiting", k.waiting, "paused task"],
    ["Blocked", k.blocked, "task with an exception"],
    ["On break", k.onBreak, "planned or recorded"],
    ["Operational utilisation", k.utilisation === null ? "–" : `${fmt(k.utilisation)}%`, "today, from task records", "utilisation"],
    ["Outstanding tasks", k.outstanding, "open, assigned or not"],
    ["Overdue tasks", k.overdue, "over 4 h old or past order due time"],
  ];
  const options = (key: keyof typeof f, label: string, values: string[]) => (
    <label className="grid gap-1 text-xs text-muted-foreground">{label}
      <select name={key} defaultValue={f[key]} className="field text-foreground">
        <option value="">All</option>
        {[...new Set(values.filter(Boolean))].sort().map((v) => <option key={v}>{v}</option>)}
      </select>
    </label>
  );
  const card = (m: Member) => (
    <Link key={m.code} href={named ? href({ person: m.code }) : "#"} scroll={false} className="block rounded-md border bg-card p-2 text-xs hover:bg-muted">
      <span className="flex items-center justify-between gap-1"><b className="truncate">{who(m)}</b><Chip s={m.status} /></span>
      <span className="block truncate text-muted-foreground">{m.task ?? "No task"}{m.equipment ? ` · ${m.equipment}` : ""}</span>
      <span className="block text-muted-foreground">{m.zone} · {m.done} done, {m.remaining} left</span>
    </Link>
  );

  return (
    <Screen module="workforce" current="/workforce" title="Workforce overview" description={`Who is scheduled and what they were last recorded doing, at ${clock(now.getTime())}${board.onShift ? "" : " (outside the 07:00–16:00 shift)"}. Zones come from the last task or the plan; nobody is tracked.`}>
      <DataNote source="recorded" kinds={["recorded", "calculated", "assumption"]} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        {tiles.map(([label, value, note, kpi]) => (
          <div key={label} className="panel min-w-0 border-l-4 border-l-primary px-3 py-2">
            <span className="flex items-center justify-between text-xs font-medium text-muted-foreground">{label}{kpi && <InfoLink kpi={kpi} />}</span>
            <span className="block text-2xl font-semibold tabular-nums">{value}</span>
            <span className="block text-xs text-muted-foreground">{note}</span>
          </div>
        ))}
      </div>
      <form className="panel flex flex-wrap items-end gap-2 p-3">
        <input type="hidden" name="view" value={view} />
        {options("role", "Role", board.members.map((m) => m.role))}
        {options("zone", "Zone", board.members.map((m) => m.zone))}
        {options("shift", "Shift", board.members.map((m) => m.shift))}
        {options("status", "Status", [...STATUSES])}
        {options("type", "Task type", board.members.map((m) => m.taskType ?? ""))}
        {options("equipment", "Equipment", board.members.map((m) => m.equipment ?? ""))}
        {options("load", "Workload", ["None", "Normal", "High"])}
        <button className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">Filter</button>
        <Link href={`/workforce?view=${view}`} className="rounded-md border px-3 py-1.5 text-sm">Clear</Link>
      </form>
      <div className="flex gap-1" role="group" aria-label="View">
        {[["table", "Employee table"], ["kanban", "Kanban"], ["zones", "Warehouse zones"]].map(([v, label]) => (
          <Link key={v} href={href({ view: v })} aria-current={view === v ? "true" : undefined} className={cn("rounded-md border px-3 py-1 text-sm", view === v && "bg-primary text-primary-foreground")}>{label}</Link>
        ))}
      </div>
      {view === "kanban" ? (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {STATUSES.map((s) => {
            const list = members.filter((m) => m.status === s);
            return list.length ? (
              <section key={s} className="w-56 shrink-0 space-y-2" aria-label={s}>
                <h2 className="text-sm font-semibold">{s} <span className="text-muted-foreground">{list.length}</span></h2>
                {list.map(card)}
              </section>
            ) : null;
          })}
        </div>
      ) : view === "zones" ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[...new Set(members.map((m) => m.zone))].sort().map((zone) => {
            const list = members.filter((m) => m.zone === zone);
            return (
              <Section key={zone} title={`${zone} · ${list.length}`} description={`${list.filter((m) => m.status === "Working").length} working, ${list.filter((m) => m.status === "Available").length} available`} actions={<Link href={`/map?zone=${zone}&layer=workforce`} className="text-xs text-primary hover:underline">Open in twin</Link>}>
                <div className="grid gap-2">{list.map(card)}</div>
              </Section>
            );
          })}
        </div>
      ) : (
        <Section title={`Employees (${members.length})`}>
          <DataTable
            head={["ID", "Name", "Role", "Qualified for", "Shift", "Zone", "Status", "Task", "SKU / order", "Equipment", "Started", "Elapsed min", "Done", "Left", "Last update"]}
            empty="Nobody matches these filters."
            rows={members.map((m): Cell[] => [m.code, named ? { text: m.name, href: href({ person: m.code }) } : "Restricted", m.role.replace(/_/g, " ").toLowerCase(), m.qualified.join(", "), m.shift, m.zone, `${MARK[m.status]} ${m.status}`, m.task, m.reference, m.equipment, clock(m.since), m.since ? Math.max(0, Math.round((now.getTime() - m.since) / 60_000)) : null, m.done, m.remaining, clock(m.updated)])}
          />
        </Section>
      )}
      {selected && (
        <aside aria-label={`${selected.name} summary`} className="panel fixed inset-y-0 right-0 z-40 w-full max-w-sm space-y-3 overflow-y-auto p-4 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-base font-semibold">{selected.name} <span className="text-muted-foreground">{selected.code}</span></h2>
            <Link href={href({})} scroll={false} className="rounded border px-2 text-sm" aria-label="Close">✕</Link>
          </div>
          <Chip s={selected.status} />
          <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
            {([["Role", selected.role.replace(/_/g, " ").toLowerCase()], ["Qualified for", selected.qualified.join(", ")], ["Shift", selected.shift], ["Last known zone", selected.zone], ["Current task", selected.task ?? "None"], ["SKU / order", selected.reference ?? "–"], ["Equipment", selected.equipment ?? "–"], ["Started", clock(selected.since)], ["Today", `${selected.done} done, ${selected.remaining} left`], ["Last update", clock(selected.updated)]] as const).map(([a, b]) => <div key={a} className="contents"><dt className="text-muted-foreground">{a}</dt><dd>{b}</dd></div>)}
          </dl>
          <div className="flex flex-col gap-2 text-sm">
            <Link href={`/workforce/people/${selected.code}`} className="rounded-md bg-primary px-3 py-1.5 text-center font-medium text-primary-foreground">Full performance profile</Link>
            <Link href={`/map?zone=${selected.zone}&layer=workforce`} className="rounded-md border px-3 py-1.5 text-center">Locate in Digital Twin</Link>
            <p className="text-xs text-muted-foreground">The twin shows the last confirmed zone. The person is not tracked between confirmations.</p>
          </div>
        </aside>
      )}
    </Screen>
  );
}
