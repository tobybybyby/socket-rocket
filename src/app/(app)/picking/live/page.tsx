import { ActionForm } from "@/components/inbound/forms";
import { Grid, hhmm, Stat, Stats } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, ProgressBar, Section } from "@/components/page-parts";
import { METHODS, type Method } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";
import { awaitingRefill } from "@/server/outbound/core";
import { resources } from "@/server/outbound/views";

export const metadata = { title: "Live picking board" };

export default async function LivePicking() {
  const db = await getDb();
  const now = await appNow();
  const [rows, people] = await Promise.all([
    db.allocation.findMany({ where: { status: { in: ["OPEN", "PICKED"] }, line: { outboundOrder: { releasedAt: { not: null }, dispatchedAt: null } } }, include: { sku: true, location: true, line: { include: { outboundOrder: true } } }, orderBy: { id: "asc" } }),
    resources(db),
  ]);
  const open = rows.filter((r) => r.status === "OPEN");
  const methods = (Object.keys(METHODS) as Method[]).filter((m) => rows.some((r) => r.method === m));
  const pickers = people.filter((p) => p.role === "PICKER" || p.role === "FORKLIFT_OPERATOR");

  return (
    <>
      <ModuleHeader module="picking" current="/picking/live" title="Live picking board" description={`Released orders not yet dispatched, as of ${hhmm(now)}.`} />
      <Stats>
        <Stat label="Lines picked" value={rows.length - open.length} unit={`of ${rows.length}`} />
        <Stat label="Lines open" value={open.length} />
        <Stat label="Waiting for refill" value={open.filter(awaitingRefill).length} tone={open.some(awaitingRefill) ? "warning" : "neutral"} href="/replenishment/tasks" />
        <Stat label="Paused" value={open.filter((r) => r.paused).length} tone={open.some((r) => r.paused) ? "warning" : "neutral"} />
        <Stat label="Pickers working" value={pickers.filter((p) => p.task).length} unit={`of ${pickers.length}`} href="/resources" />
      </Stats>
      <Section title="Progress by method" description="Zone A full cartons, zone B carton flow, zone C wire cage, and the direct full-pallet route.">
        <ul className="space-y-3">
          {methods.map((m) => {
            const all = rows.filter((r) => r.method === m);
            const done = all.filter((r) => r.status === "PICKED").length;
            return (
              <li key={m}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-medium">{METHODS[m]}</span>
                  <span className="tabular-nums">{done} / {all.length} lines</span>
                </div>
                <ProgressBar value={done} max={all.length} label={METHODS[m]} />
              </li>
            );
          })}
        </ul>
        {!methods.length && <p className="text-sm text-muted-foreground">No released picking work. Release a wave on the wave planning screen.</p>}
      </Section>
      <Section title="People">
        <Grid
          head={["Person", "Activity", "Current task", "Since", "Then", "State"]}
          empty="No pickers."
          rows={pickers.map((p) => [p.name, p.group, p.task ? <CodeLink key="t" href={p.href}>{p.task}</CodeLink> : "–", hhmm(p.since), `${p.upcoming} more`, p.status])}
        />
      </Section>
      <Section title={`Next open tasks (${open.length})`}>
        <Grid
          head={["Task", "Order", "SKU", "Location", "Quantity", "State", ""]}
          empty="Nothing left to pick."
          rows={open.slice(0, 60).map((a) => [
            `PT-${a.id}`,
            <CodeLink key="o" href={`/orders/${a.line!.outboundOrder.orderNo}`}>{a.line!.outboundOrder.orderNo}</CodeLink>,
            a.sku.code,
            a.location.code,
            a.quantity,
            awaitingRefill(a) ? "Waiting for refill" : a.paused ? "Paused" : "Ready",
            a.paused ? <ActionForm key="r" op="o.pausePick" data={{ id: a.id, paused: "0" }} label="Resume" variant="outline" /> : <CodeLink key="w" href={`/picking/workstation?task=${a.id}`}>Open</CodeLink>,
          ])}
        />
      </Section>
    </>
  );
}
