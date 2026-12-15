import type { Metadata } from "next";
import Link from "next/link";
import { hours, Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { Field } from "@/components/outbound/parts";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { EXCEPTION_ACTIVE, EXCEPTION_STATUS } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { metaOf, syncExceptions } from "@/server/control/exception-centre";

export const metadata: Metadata = { title: "Exception Centre" };

export default async function Exceptions({ searchParams }: PageProps<"/exceptions">) {
  const params = await searchParams;
  const get = (k: string) => String(params[k] ?? "");
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  await syncExceptions(db, now);
  const [all, users] = await Promise.all([db.opsException.findMany({ orderBy: { openedAt: "desc" }, take: 1000 }), db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } })]);
  const who = (id: number | null) => users.find((u) => u.id === id)?.name ?? "Unassigned";
  const rank: Record<string, number> = { critical: 0, high: 1, warning: 2 };
  const age = (e: (typeof all)[number]) => ((e.resolvedAt ?? now).getTime() - e.openedAt.getTime()) / 3_600_000;
  const active = all.filter((e) => !e.resolvedAt);
  const late = active.filter((e) => e.dueAt && e.dueAt < now);
  const day = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const done = all.filter((e) => e.resolvedAt);
  const zones = [...new Set(all.map((e) => metaOf(e.kind).zone))].sort();
  const departments = [...new Set(all.map((e) => e.department ?? metaOf(e.kind).department))].sort();
  const view = get("view") === "kanban" ? "kanban" : "queue";
  const showResolved = get("show") === "all";

  const rows = (showResolved ? all : active)
    .filter((e) => !get("severity") || e.severity === get("severity"))
    .filter((e) => !get("zone") || metaOf(e.kind).zone === get("zone"))
    .filter((e) => !get("department") || (e.department ?? metaOf(e.kind).department) === get("department"))
    .filter((e) => !get("owner") || (get("owner") === "none" ? !e.ownerId : e.ownerId === Number(get("owner"))))
    .filter((e) => !get("date") || day(e.openedAt) === get("date"))
    .filter((e) => !get("age") || age(e) >= Number(get("age")))
    .sort((a, b) => rank[a.severity] - rank[b.severity] || a.openedAt.getTime() - b.openedAt.getTime());
  const selected = all.find((e) => e.id === Number(get("id")));
  const manage = can(user.role, "exception.manage");
  const link = (extra: Record<string, string>) => `/exceptions?${new URLSearchParams({ ...(Object.fromEntries(Object.entries(params).filter(([, v]) => v)) as Record<string, string>), ...extra })}`;
  const countable = selected && ["PICK_SHORTAGE", "UNIDENTIFIED_PRODUCT"].includes(selected.kind) && !selected.resolvedAt && !selected.reference;

  return (
    <div className="space-y-4">
      <PageHeader title="Exception Centre" description="Everything that needs attention, from every module. One active record per cause.">
        <div className="flex gap-3 text-sm">
          <Link href={link({ view: "queue" })} className={view === "queue" ? "font-semibold" : "text-primary underline"}>Priority queue</Link>
          <Link href={link({ view: "kanban" })} className={view === "kanban" ? "font-semibold" : "text-primary underline"}>Board</Link>
          <Link href={link({ show: showResolved ? "" : "all" })} className="text-primary underline">{showResolved ? "Active only" : "Include resolved"}</Link>
        </div>
      </PageHeader>
      <Stats>
        <Stat label="Critical" value={active.filter((e) => e.severity === "critical").length} tone="danger" href="/exceptions?severity=critical" />
        <Stat label="High priority" value={active.filter((e) => e.severity === "high").length} tone="warning" href="/exceptions?severity=high" />
        <Stat label="Unassigned" value={active.filter((e) => !e.ownerId).length} href="/exceptions?owner=none" />
        <Stat label="Overdue" value={late.length} tone={late.length ? "danger" : "success"} />
        <Stat label="Resolved today" value={done.filter((e) => day(e.resolvedAt!) === day(now)).length} />
        <Stat label="Average resolution" value={done.length ? hours(done.reduce((n, e) => n + age(e), 0) / done.length) : "–"} note={`${done.length} resolved`} />
        <Stat label="Repeated" value={all.filter((e) => e.occurrences > 1).length} note="Reported more than once" />
        <Stat label="By zone" value={zones.length} unit="zones" note={zones.map((z) => `${z} ${active.filter((e) => metaOf(e.kind).zone === z).length}`).filter((s) => !s.endsWith(" 0")).slice(0, 3).join(" · ")} />
      </Stats>

      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="view" value={view} />
        <Field label="Severity"><select name="severity" defaultValue={get("severity")} className="field"><Options placeholder="Any" rows={[["critical", "Critical"], ["high", "High"], ["warning", "Warning"]]} /></select></Field>
        <Field label="Zone"><select name="zone" defaultValue={get("zone")} className="field"><Options placeholder="Any" rows={zones.map((z) => [z, z])} /></select></Field>
        <Field label="Department"><select name="department" defaultValue={get("department")} className="field"><Options placeholder="Any" rows={departments.map((d) => [d, d])} /></select></Field>
        <Field label="Employee"><select name="owner" defaultValue={get("owner")} className="field"><Options placeholder="Anyone" rows={[["none", "Unassigned"], ...users.map((u) => [u.id, u.name] as [number, string])]} /></select></Field>
        <Field label="Detected on"><input type="date" name="date" defaultValue={get("date")} className="field" /></Field>
        <Field label="Older than"><select name="age" defaultValue={get("age")} className="field"><Options placeholder="Any age" rows={[[4, "4 h"], [8, "8 h"], [24, "1 day"], [72, "3 days"]]} /></select></Field>
        <button className="h-8 rounded-md border px-3 text-sm">Filter</button>
        <Link href="/exceptions" className="text-sm text-primary underline">Clear</Link>
      </form>

      {selected && (
        <Section title={`EX-${selected.id} · ${metaOf(selected.kind).category}`} description={selected.detail} actions={<Tag>{EXCEPTION_STATUS[selected.status as keyof typeof EXCEPTION_STATUS] ?? selected.status}</Tag>}>
          <Facts
            items={[
              ["Source module", selected.sourceModule], ["Severity", <Tag key="s" tone={selected.severity === "critical" ? "danger" : selected.severity === "high" ? "warning" : "neutral"}>{selected.severity}</Tag>],
              ["Affected record", <CodeLink key="r" href={selected.href}>{selected.entity}</CodeLink>], ["Product / location", [selected.skuCode, selected.locationCode].filter(Boolean).join(" · ") || "–"],
              ["Reference", selected.reference ?? "–"], ["Detected", when(selected.openedAt)], ["Owner", who(selected.ownerId)], ["Department", selected.department],
              ["Expected resolution", when(selected.dueAt)], ["Elapsed", hours(age(selected))], ["Business impact", selected.impact], ["Recommended action", selected.action],
              ["Notes", selected.notes ?? "–"], ["Resolution evidence", selected.resolution ?? "–"], ["Root cause", selected.rootCause ?? "–"],
              ["Times reported", selected.occurrences], ["Part of", selected.parentId ? <CodeLink key="p" href={`/exceptions?id=${selected.parentId}`}>{`EX-${selected.parentId}`}</CodeLink> : "–"],
              ["Related", all.filter((e) => e.parentId === selected.id).map((e) => `EX-${e.id}`).join(", ") || "–"],
            ]}
          />
          {manage && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              {!selected.resolvedAt && (
                <>
                  <ActionForm op="c.assignException" data={{ id: selected.id }} label="Assign"><select name="ownerId" aria-label="Owner" defaultValue={selected.ownerId ?? user.id} className="field"><Options rows={users.map((u) => [u.id, u.name])} /></select></ActionForm>
                  <ActionDialog op="c.updateException" data={{ id: selected.id }} label="Update" submit="Save">
                    <Field label="Status"><select name="status" className="field"><option value="INVESTIGATING">Investigating</option><option value="AWAITING_ACTION">Awaiting action</option><option value="AWAITING_EXTERNAL">Awaiting external response</option></select></Field>
                    <Field label="Note"><input name="note" className="field" /></Field>
                    <Field label="Root cause"><input name="rootCause" className="field" defaultValue={selected.rootCause ?? ""} /></Field>
                  </ActionDialog>
                  <ActionDialog op="c.resolveException" data={{ id: selected.id }} label="Resolve" variant="default" submit="Resolve">
                    <Field label="What was done, and the evidence"><input name="resolution" required minLength={5} className="field" /></Field>
                    <Field label="Root cause"><input name="rootCause" className="field" defaultValue={selected.rootCause ?? ""} /></Field>
                    {user.role === "WAREHOUSE_MANAGER" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="authorised" /> Close although the condition is still there (manager authorisation)</label>}
                  </ActionDialog>
                </>
              )}
              {selected.status === "RESOLVED" && <ActionForm op="c.advanceException" data={{ id: selected.id, to: "VERIFIED" }} label="Verify" />}
              {selected.status === "VERIFIED" && <ActionForm op="c.advanceException" data={{ id: selected.id, to: "CLOSED" }} label="Close" />}
              {selected.resolvedAt && <ActionDialog op="c.advanceException" data={{ id: selected.id, to: "REOPENED" }} label="Reopen" submit="Reopen"><Field label="Why"><input name="note" required minLength={5} className="field" /></Field></ActionDialog>}
            </div>
          )}
          {countable && can(user.role, "count.manage") && (
            <div className="mt-2">
              <ActionForm op="c.countFromException" data={{ id: selected.id }} label="Raise a blind count">
                <select name="assigneeId" aria-label="Counter" className="field"><Options placeholder="Any counter" rows={users.filter((u) => u.role === "PICKER" && u.onShift).map((u) => [u.id, u.name])} /></select>
              </ActionForm>
            </div>
          )}
        </Section>
      )}

      {view === "queue" ? (
        <Section title={`Priority queue (${rows.length})`}>
          <Grid
            head={["ID", "Severity", "Category", "Record", "Detail", "Department", "Owner", "Age", "Due", "Status"]}
            empty="No exception matches."
            rows={rows.slice(0, 200).map((e) => [
              <CodeLink key="i" href={link({ id: String(e.id) })}>{`EX-${e.id}`}</CodeLink>,
              <Tag key="s" tone={e.severity === "critical" ? "danger" : e.severity === "high" ? "warning" : "neutral"}>{e.severity}</Tag>,
              metaOf(e.kind).category, <CodeLink key="r" href={e.href}>{e.entity}</CodeLink>, e.detail, e.department, who(e.ownerId), hours(age(e)),
              e.dueAt && e.dueAt < now && !e.resolvedAt ? <span key="d" className="font-semibold text-tone-danger-fg">Overdue</span> : when(e.dueAt),
              <Tag key="t">{EXCEPTION_STATUS[e.status as keyof typeof EXCEPTION_STATUS] ?? e.status}</Tag>,
            ])}
          />
        </Section>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {[["Open", ["OPEN", "REOPENED"]], ["Assigned", ["ASSIGNED"]], ["Investigating", ["INVESTIGATING"]], ["Waiting", ["AWAITING_ACTION", "AWAITING_EXTERNAL"]], ["Resolved", ["RESOLVED", "VERIFIED", "CLOSED"]]].map(([title, states]) => {
            const column = (showResolved ? rows : [...rows, ...done.filter((e) => day(e.resolvedAt!) === day(now))]).filter((e) => (states as string[]).includes(e.status) && (title === "Resolved" || EXCEPTION_ACTIVE.includes(e.status)));
            return (
              <Section key={title as string} title={`${title} (${column.length})`}>
                <ul className="space-y-2">
                  {column.slice(0, 30).map((e) => (
                    <li key={e.id}>
                      <Link href={link({ id: String(e.id) })} className={`block rounded-md border-l-4 border bg-card p-2 text-xs ${e.severity === "critical" ? "border-l-tone-danger-fg" : e.severity === "high" ? "border-l-tone-warning-fg" : ""}`}>
                        <span className="font-semibold">EX-{e.id} · {e.severity}</span>
                        <span className="block">{metaOf(e.kind).category}: {e.entity}</span>
                        <span className="block text-muted-foreground">{who(e.ownerId)} · {hours(age(e))}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            );
          })}
        </div>
      )}
    </div>
  );
}
