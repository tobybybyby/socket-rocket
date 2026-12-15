import type { Metadata } from "next";
import { hours, Meter, num, Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { DEFECT_SOURCES, HOLD_ORIGINS } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { syncExceptions } from "@/server/control/exception-centre";
import { holdNo } from "@/server/control/quarantine";
import { quarantineBoard } from "@/server/control/views";

export const metadata: Metadata = { title: "Quarantine" };

const BAND = { NORMAL: ["Normal", "success"], MONITOR: ["Monitoring required", "info"], URGENT: ["Urgent", "warning"], OVERDUE: ["Overdue", "danger"] } as const;

export default async function Quarantine({ searchParams }: PageProps<"/returns/quarantine">) {
  const selected = Number((await searchParams).hold) || 0;
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  await syncExceptions(db, now);
  const q = await quarantineBoard(db, now);
  const spaces = Math.max(q.positions, q.occupied);
  const here = q.rows.filter((r) => r.inArea);

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/quarantine" title="Quarantine" description="One register for every source. Held stock is never available and is never released automatically.">
        {can(user.role, "rtv.manage") && <ActionForm op="c.endOfDay" label="End of day: move confirmed defects to RTV" variant="outline" />}
        {can(user.role, "inventory.hold") && (
          <ActionDialog op="c.placeHold" label="Hold stock" variant="default" title="Put stock on hold" submit="Hold">
            <Field label="Location"><input name="location" required className="field font-mono" /></Field>
            <Field label="Product code"><input name="sku" required className="field font-mono" /></Field>
            <Field label="Quantity"><input name="quantity" type="number" min={1} required className="field" /></Field>
            <Field label="Found during"><select name="origin" className="field" defaultValue="STORAGE"><Options rows={Object.entries(HOLD_ORIGINS)} /></select></Field>
            <Field label="Where the defect arose"><select name="defectSource" className="field" defaultValue="UNKNOWN"><Options rows={Object.entries(DEFECT_SOURCES)} /></select></Field>
            <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
          </ActionDialog>
        )}
      </ModuleHeader>
      <Stats>
        <Stat label="Physical area" value={q.areaM2} unit="m²" note="Beside dock I3" />
        <Stat label="Pallet positions" value={`${q.occupied} of ${q.positions}`} note="Provisional capacity" tone={q.occupied > q.positions ? "danger" : "neutral"} />
        <Stat label="Estimated footprint" value={num(q.footprintM2, 1)} unit="m²" note="From quantity; not measured" />
        <Stat label="Holding units open" value={q.rows.length} note={`${q.rows.length - here.length} held elsewhere (bench or in place)`} />
        <Stat label={`Over ${q.target} hours`} value={q.overdue} tone={q.overdue ? "danger" : "success"} />
      </Stats>

      <Section title="Occupancy board" description="Each tile is a handling unit in the quarantine area. Age bands: under 12 h, 12–20 h, 20–24 h, over the target.">
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
          {Array.from({ length: spaces }, (_, i) => here[i]).map((r, i) => (
            <li key={r?.hold.id ?? `free-${i}`} className={`min-h-40 rounded-lg border-2 p-2.5 text-xs ${!r ? "border-dashed text-muted-foreground" : r.hold.id === selected ? "border-primary ring-2 ring-primary/30" : r.band === "OVERDUE" ? "border-tone-danger-fg" : r.band === "URGENT" ? "border-tone-warning-fg" : "border-border"}`}>
              <span className="block text-muted-foreground">Position {i + 1}{i >= q.positions ? " (over capacity)" : ""}</span>
              {r ? (
                <>
                  <a href={`/returns/inspection?hold=${r.hold.id}`} className="block text-sm font-semibold text-primary">{holdNo(r.hold.id)}</a>
                  <span className="block font-medium">{r.sku.code} × {r.hold.quantity} {r.sku.baseUom}</span>
                  <span className="block">{HOLD_ORIGINS[r.hold.origin as keyof typeof HOLD_ORIGINS]}</span>
                  <span className="block truncate" title={r.hold.reason}>{r.hold.reason}</span>
                  <Tag tone={BAND[r.band][1]}>{BAND[r.band][0]}</Tag>
                  <Meter label={`${hours(r.hours)} held`} value={r.hours} max={q.target} text={r.remaining > 0 ? `${hours(r.remaining)} left` : `${hours(-r.remaining)} over`} tone={r.band === "OVERDUE" ? "danger" : r.band === "URGENT" ? "warning" : "info"} />
                </>
              ) : <span>Free</span>}
            </li>
          ))}
        </ol>
      </Section>

      <Section title={`Open holds (${q.rows.length})`}>
        <Grid
          head={["Hold", "Product", "Quantity", "Origin", "Defect arose", "Reason", "Location", "Responsible", "Held since", "Age", "Remaining", "Investigation", "Expected disposition", "Status"]}
          empty="Nothing is on hold."
          rows={q.rows.map((r) => [
            <CodeLink key="h" href={`/returns/inspection?hold=${r.hold.id}`}>{holdNo(r.hold.id)}</CodeLink>, r.sku.code, `${r.hold.quantity} ${r.sku.baseUom}`,
            HOLD_ORIGINS[r.hold.origin as keyof typeof HOLD_ORIGINS], DEFECT_SOURCES[r.hold.defectSource as keyof typeof DEFECT_SOURCES], r.hold.reason, r.location, r.person?.name ?? "Unassigned",
            when(r.hold.openedAt), <Tag key="b" tone={BAND[r.band][1]}>{`${BAND[r.band][0]} · ${hours(r.hours)}`}</Tag>, r.remaining > 0 ? hours(r.remaining) : "Overdue",
            r.hold.investigation ?? "–", r.hold.expectedDisposition ?? "Not decided", r.hold.status.replaceAll("_", " ").toLowerCase(),
          ])}
        />
      </Section>
    </div>
  );
}
