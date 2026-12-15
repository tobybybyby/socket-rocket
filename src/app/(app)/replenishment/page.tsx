import { ActionForm, ScanField } from "@/components/inbound/forms";
import { ROLE_PERMISSIONS } from "@/domain/rbac";
import { cageNeeds } from "@/server/control/carryover";
import { Grid, Stat, Stats } from "@/components/inbound/parts";
import { Badge, Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { MINUTES } from "@/domain/outbound";
import { getDb } from "@/server/db";
import { detailOf, OPEN_TASK } from "@/server/outbound/replenishment";
import { replenishmentNeeds, sum } from "@/server/outbound/views";

export const metadata = { title: "Replenishment" };

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  return (
    <span className="block h-2 w-32 rounded bg-muted" aria-hidden>
      <span className={`block h-2 rounded ${tone}`} style={{ width: `${Math.min(100, max ? (value / max) * 100 : 0)}%` }} />
    </span>
  );
}

export default async function ReplenishmentOverview() {
  const db = await getDb();
  const [needs, tasks, done, putaway, racks] = await Promise.all([
    replenishmentNeeds(db),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: { in: [...OPEN_TASK] } }, orderBy: [{ priority: "desc" }, { id: "asc" }] }),
    db.task.findMany({ where: { type: "REPLENISHMENT", status: "DONE" } }),
    db.task.findMany({ where: { type: "PUTAWAY", status: { in: ["ACCEPTED", "TRAVELLING", "IN_PROGRESS", "ASSIGNED"] } } }),
    db.location.findMany({ where: { type: "RESERVE" }, select: { code: true, rackRow: true, bay: true } }),
  ]);
  const cycle = done.flatMap((t) => (t.startedAt && t.completedAt ? [(t.completedAt.getTime() - t.startedAt.getTime()) / 60_000] : []));
  const [cage, people] = await Promise.all([cageNeeds(db), db.user.findMany({ where: { active: true, onShift: true }, orderBy: { code: "asc" } })]);
  const operators = people.filter((u) => ROLE_PERMISSIONS[u.role].includes("inventory.replenish"));
  const below = needs.filter((n) => n.urgency > 0);
  const place = new Map(racks.map((r) => [r.code, r]));
  // Dual cycle: the refill pallet closest in rack row and bay to where a put-away ends.
  const pairs = putaway.flatMap((p) => {
    const at = place.get(p.toCode ?? "");
    const near = tasks
      .filter((t) => ["OPEN", "ASSIGNED"].includes(t.status))
      .map((t) => ({ t, from: place.get(t.fromCode ?? "") }))
      .filter((x) => at && x.from)
      .map((x) => ({ ...x, rows: Math.abs(Number(x.from!.rackRow!.slice(1)) - Number(at!.rackRow!.slice(1))), bays: Math.abs(x.from!.bay! - at!.bay!) }))
      .sort((a, b) => a.rows + a.bays - (b.rows + b.bays) || b.t.priority - a.t.priority)[0];
    return near ? [{ p, near }] : [];
  });

  return (
    <>
      <ModuleHeader module="replenishment" current="/replenishment" description="Pick faces and carton-flow lanes are refilled from reserve. Main refill after 16:00, top-up before 09:00, between waves 11:30–13:30, and whenever picking is waiting.">
        <ActionForm op="o.evaluate" label="Check locations and create tasks" size="lg" />
      </ModuleHeader>
      <Stats>
        <Stat label="Products below need" value={below.length} tone={below.length ? "warning" : "neutral"} />
        <Stat label="Pending tasks" value={tasks.length} href="/replenishment/tasks" />
        <Stat label="Emergency" value={tasks.filter((t) => t.subtype === "EMERGENCY").length} href="/replenishment/tasks?view=emergency" tone={tasks.some((t) => t.subtype === "EMERGENCY") ? "danger" : "neutral"} />
        <Stat label="Picks waiting for stock" value={sum(needs, (n) => (n.waiting ? 1 : 0))} unit="products" tone={needs.some((n) => n.waiting) ? "warning" : "neutral"} />
        <Stat label="Backlog, pallet movements" value={tasks.length} unit={`≈ ${Math.round(tasks.length * (MINUTES.REPLENISH_TRAVEL + MINUTES.REPLENISH_HANDLE))} min`} note="travel 2.3 min + handling 4 min (assumed)" />
        <Stat label="Completed" value={done.length} href="/replenishment/tasks?view=history" />
        <Stat label="Average cycle" value={cycle.length ? (sum(cycle, (c) => c) / cycle.length).toFixed(1) : "–"} unit="min" />
      </Stats>

      <Section title="Wire cage: coil refill to level 1" description="Coils move from a reserve position in the cage to a secured level-1 picking position, with an operator and two confirmations.">
        <Grid
          head={["Product", "Coils on level 1", "Source", "Task", "Action"]}
          empty="Every wire product has at least 20 coils on level 1."
          rows={cage.slice(0, 12).map((n) => [
            n.sku.code, `${n.onLevel1} of ${n.minimum} minimum`, `${n.source.location.code} · ${n.source.lpn?.code} · ${n.source.quantity} coils`,
            n.task ? `TSK-${n.task.id}: ${n.task.quantity} to ${n.task.toCode}` : "Not assigned",
            n.task ? (
              <ActionForm key="c" op="c.cageConfirm" data={{ taskId: n.task.id }} label="Confirm transfer" className="flex flex-wrap items-end gap-2">
                <ScanField label="Source pallet" name="scan" expected={n.task.lpnCode!} />
                <Field label="Destination"><input name="destination" required className="field w-32 font-mono" placeholder={n.task.toCode!} /></Field>
                <Field label="Coils"><input name="quantity" type="number" required className="field w-20" /></Field>
              </ActionForm>
            ) : (
              <ActionForm key="a" op="c.cageTask" data={{ sku: n.sku.code }} label="Assign">
                <input name="quantity" type="number" min={1} max={n.source.quantity} defaultValue={Math.min(n.minimum - n.onLevel1, n.source.quantity)} aria-label="Coils" className="field w-20" />
                <select name="assigneeId" aria-label="Operator" className="field">
                  {operators.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </ActionForm>
            ),
          ])}
        />
      </Section>

      <Section title="Task queue" description="Highest priority first, with the reason for it.">
        <Grid
          head={["Priority", "Task", "Type", "SKU", "Pallet", "From → to", "Why", "State"]}
          empty="No refill is waiting."
          rows={tasks.slice(0, 12).map((t) => [
            <Badge key="p" tone={t.priority >= 60 ? "danger" : t.priority >= 35 ? "warning" : "info"}>{String(t.priority)}</Badge>,
            <CodeLink key="t" href={`/replenishment/tasks?task=${t.id}`}>{`RT-${t.id}`}</CodeLink>,
            t.subtype === "LANE" ? "Carton flow" : t.subtype === "FACE" ? "Full pallet" : "Emergency",
            t.skuCode,
            t.lpnCode,
            `${t.fromCode} → ${detailOf(t).lanes.map((l) => l.code).join(", ")}`,
            <span key="w" className="text-xs">{detailOf(t).rationale}</span>,
            t.status.replaceAll("_", " ").toLowerCase(),
          ])}
        />
      </Section>

      {pairs.length > 0 && (
        <Section title="Dual-cycle suggestions" description="A reach truck finishing a put-away can collect a refill pallet on the way back. Distance is counted in rack rows and bays; no time saving is claimed.">
          <Grid
            head={["After put-away", "Ends at", "Next collect", "From", "Distance", "Urgency"]}
            empty=""
            rows={pairs.map(({ p, near }) => [`Task ${p.id} ${p.lpnCode}`, p.toCode, `RT-${near.t.id} ${near.t.lpnCode}`, near.t.fromCode, `${near.rows} rows, ${near.bays} bays`, near.t.priority])}
          />
        </Section>
      )}

      <Section title="Pick stock against demand" description="Units in pick locations, released demand, reserve and the quantity a refill would add.">
        <Grid
          head={["SKU", "In pick locations", "", "Reserved there", "Wave demand", "Waiting for refill", "Reserve", "Recommended", "Action"]}
          empty="No pick-face products."
          rows={needs.slice(0, 60).map((n) => [
            <CodeLink key="s" href={`/products/${n.sku.code}`}>{n.sku.code}</CodeLink>,
            `${n.units} / ${n.max}`,
            <Bar key="b" value={n.units} max={n.max} tone={n.urgency >= 2 ? "bg-destructive" : n.urgency === 1 ? "bg-tone-warning-fg" : "bg-tone-success-fg"} />,
            n.reserved,
            n.demand,
            n.waiting,
            n.reserve,
            n.recommended,
            n.task ? <CodeLink key="t" href={`/replenishment/tasks?task=${n.task.id}`}>{`RT-${n.task.id} open`}</CodeLink> : n.urgency ? <ActionForm key="e" op="o.emergency" data={{ skuId: n.sku.id }} label="Raise refill" variant="outline" /> : "–",
          ])}
        />
      </Section>
    </>
  );
}
