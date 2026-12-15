import type { Metadata } from "next";
import { Options, Photos, Tag } from "@/components/control/parts";
import { ActionForm, PhotoField } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { DEFECT_SOURCES, DISPOSITIONS, HOLD_ORIGINS, INSPECTION_CHECKS, RETURN_TYPES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { holdNo } from "@/server/control/quarantine";
import { quarantineBoard } from "@/server/control/views";

export const metadata: Metadata = { title: "Return Inspection" };

const WAITING = ["OPEN", "INVESTIGATING", "INSPECTING", "ESCALATED", "PENDING_ASSESSMENT", "CLAIM_INTERNAL", "DEFECTIVE", "REPACK", "DISPOSAL_REQUESTED", "DISPOSAL_APPROVED"];

export default async function Inspection({ searchParams }: PageProps<"/returns/inspection">) {
  const params = await searchParams;
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const board = await quarantineBoard(db, now);
  const queue = board.rows.filter((r) => WAITING.includes(r.hold.status));
  const current = queue.find((r) => r.hold.id === Number(params.hold)) ?? queue.find((r) => r.hold.origin === "CUSTOMER_RETURN") ?? queue[0];
  const h = current?.hold;
  const line = h?.returnLineId ? await db.returnLine.findUnique({ where: { id: h.returnLineId }, include: { returnOrder: true } }) : null;
  const history = h ? await db.auditLog.findMany({ where: { entityType: "Hold", entityId: holdNo(h.id) }, include: { user: true }, orderBy: { id: "asc" } }) : [];
  const photos = h
    ? await db.attachment.findMany({ where: { OR: [{ entityType: "Hold", entityId: holdNo(h.id) }, ...(line ? [{ entityType: "Return", entityId: line.returnOrder.rmaNo }] : []), ...(h.palletCode ? [{ entityType: "Pallet", entityId: h.palletCode }] : [])] }, select: { id: true, name: true } })
    : [];
  const decide = can(user.role, "quarantine.decide");

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/inspection" title="Return Inspection" description="Held goods are inspected here. Looking at electrical goods alone does not prove they are safe: record the required assessment." />
      <div className="grid gap-4 xl:grid-cols-[20rem_1fr]">
        <Section title={`Queue (${queue.length})`}>
          <ul className="space-y-1 text-sm">
            {queue.map((r) => (
              <li key={r.hold.id}>
                <a href={`/returns/inspection?hold=${r.hold.id}`} aria-current={r.hold.id === h?.id ? "true" : undefined} className={`block rounded-md border px-2 py-1.5 ${r.hold.id === h?.id ? "border-primary ring-2 ring-primary/30" : ""}`}>
                  <span className="font-medium">{holdNo(r.hold.id)}</span> · {r.hold.skuCode} × {r.hold.quantity}
                  <span className="block text-xs text-muted-foreground">{HOLD_ORIGINS[r.hold.origin as keyof typeof HOLD_ORIGINS]} · {r.hold.status.replaceAll("_", " ").toLowerCase()}{r.band === "OVERDUE" ? " · overdue" : ""}</span>
                </a>
              </li>
            ))}
            {!queue.length && <li className="text-muted-foreground">Nothing is waiting for inspection.</li>}
          </ul>
        </Section>
        {h && current && (
          <div className="min-w-0 space-y-4">
            <Section title={`${holdNo(h.id)} · ${current.sku.code}`} description={current.sku.name} actions={<Tag>{h.status.replaceAll("_", " ").toLowerCase()}</Tag>}>
              <Facts
                items={[
                  ["Quantity", `${h.quantity} ${current.sku.baseUom}`], ["Handling unit", <CodeLink key="l" href={`/lpns/${h.lpnCode}`}>{h.lpnCode!}</CodeLink>], ["Location", current.location],
                  ["Lot", h.lotId ? `Lot ${h.lotId}` : "Unknown"], ["Return", line ? <CodeLink key="r" href={`/returns/case/${line.returnOrder.rmaNo}`}>{line.returnOrder.rmaNo}</CodeLink> : "–"], ["Order", line?.returnOrder.orderNo ?? "–"],
                  ["Return kind", line ? RETURN_TYPES[line.returnOrder.returnType as keyof typeof RETURN_TYPES] : "–"], ["Reason", h.reason], ["Held since", when(h.openedAt)],
                  ["Expected condition", "Sealed, complete and unused, as dispatched"], ["Warranty", "No warranty terms are recorded for this product"], ["Supplier", current.supplier?.name ?? "From product master at disposition"],
                ]}
              />
              <h3 className="mt-4 mb-2 text-sm font-semibold">Photographs</h3>
              <Photos files={photos} />
            </Section>
            {decide && ["OPEN", "INVESTIGATING", "ESCALATED", "PENDING_ASSESSMENT"].includes(h.status) && <ActionForm op="c.beginInspection" data={{ holdId: h.id }} label="Start inspection" size="lg" />}
            {h.status === "REPACK" && (
              <Section title="Repacking at the VAS station" description="Record the work; the goods then return for a second inspection.">
                <ActionForm op="c.completeRepack" data={{ holdId: h.id }} label="Repacking done" size="lg">
                  <Field label="Activities and materials used"><input name="materials" required minLength={5} className="field w-80" /></Field>
                </ActionForm>
              </Section>
            )}
            {h.status === "DISPOSAL_REQUESTED" && <ActionForm op="c.approveDisposal" data={{ holdId: h.id }} label="Approve disposal" size="lg" />}
            {h.status === "DISPOSAL_APPROVED" && (
              <ActionForm op="c.confirmDisposal" data={{ holdId: h.id }} label="Confirm goods destroyed" size="lg">
                <Field label="Disposal evidence"><input name="evidence" required minLength={5} className="field w-80" /></Field>
              </ActionForm>
            )}
            {decide && !["REPACK", "DISPOSAL_REQUESTED", "DISPOSAL_APPROVED"].includes(h.status) && (
              <Section title="Checklist and disposition" description={`Divide ${h.quantity} ${current.sku.baseUom} between the outcomes. Anything not allotted stays on hold.`}>
                <ActionForm op="c.decide" data={{ holdId: h.id }} label="Record disposition" size="lg" className="grid gap-4">
                  <fieldset className="grid gap-1 sm:grid-cols-2">
                    <legend className="mb-1 text-sm font-medium">Checklist (every box is needed to release)</legend>
                    {Object.entries(INSPECTION_CHECKS).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" name="check" value={key} /> {label}</label>
                    ))}
                  </fieldset>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {Object.entries(DISPOSITIONS).map(([key, label]) => (
                      <Field key={key} label={label}><input name={`qty_${key}`} type="number" min={0} max={h.quantity} className="field" placeholder="0" /></Field>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <Field label="Where the defect arose"><select name="defectSource" defaultValue={h.defectSource} className="field"><Options rows={Object.entries(DEFECT_SOURCES)} /></select></Field>
                    <Field label="Inspection note"><input name="note" required minLength={5} className="field w-72" /></Field>
                    <Field label="Evidence (needed to charge a supplier)"><input name="evidence" className="field w-72" /></Field>
                  </div>
                  <PhotoField />
                </ActionForm>
              </Section>
            )}
            {!decide && <p className="text-sm text-muted-foreground">Your role can view but not decide holds. A quality inspector or supervisor records the disposition.</p>}
            <Section title="History">
              <Grid head={["When", "Who", "Step", "Result", "Quantity", "Note"]} empty="No decisions yet." rows={history.map((a) => [when(a.occurredAt), a.user.name, a.action.replaceAll("_", " ").toLowerCase(), a.toState ?? "–", a.quantity ?? "–", a.reason ?? "–"])} />
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
