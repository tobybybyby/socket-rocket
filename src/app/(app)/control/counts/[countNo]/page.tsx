import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dong, num, Options, Photos, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm, PhotoField } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { ADJUSTMENT_STATUS, COUNT_STAGES, COUNT_TYPES, variance } from "@/domain/control";
import { can, ROLE_PERMISSIONS } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { CONCLUSIONS } from "@/server/control/counting";

export const metadata: Metadata = { title: "Cycle count" };

export default async function Count({ params }: PageProps<"/control/counts/[countNo]">) {
  const countNo = decodeURIComponent((await params).countNo);
  const user = await requireUser();
  const db = await getDb();
  const count = await db.cycleCount.findUnique({ where: { countNo }, include: { lines: { include: { sku: true }, orderBy: { id: "asc" } } } });
  if (!count) notFound();
  const [users, photos, adjustments] = await Promise.all([
    db.user.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.attachment.findMany({ where: { entityType: "Count", entityId: countNo }, select: { id: true, name: true } }),
    db.inventoryAdjustment.findMany({ where: { reference: countNo } }),
  ]);
  const counter = users.find((u) => u.id === count.assigneeId);
  const manage = can(user.role, "count.manage");
  // The person counting, and anyone who only counts, never sees the expected quantities.
  const supervisor = (manage || can(user.role, "count.approve")) && user.id !== count.assigneeId;
  const mayCount = can(user.role, "count.perform");
  const counting = count.stage === "COUNTING" && mayCount && user.id === count.assigneeId;
  const others = users.filter((u) => u.id !== count.assigneeId && u.onShift && ROLE_PERMISSIONS[u.role].includes("count.perform"));
  const locations = count.lines.map((l) => l.locationCode);
  const [movements, damage] = supervisor && ["SUBMITTED", "CLOSED", "RECOUNT"].includes(count.stage)
    ? await Promise.all([
        db.inventoryTransaction.findMany({
          where: { skuId: { in: count.lines.map((l) => l.skuId) }, OR: [{ fromLocation: { code: { in: locations } } }, { toLocation: { code: { in: locations } } }] },
          include: { sku: true, fromLocation: true, toLocation: true, operator: true }, orderBy: { id: "desc" }, take: 25,
        }),
        db.opsException.findMany({ where: { OR: [{ entity: { in: locations } }, { locationCode: { in: locations } }] }, orderBy: { id: "desc" }, take: 10 }),
      ])
    : [[], []];

  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/counts" title={`Count ${countNo}`} description={COUNT_TYPES[count.type as keyof typeof COUNT_TYPES]}>
        <Tag>{COUNT_STAGES[count.stage as keyof typeof COUNT_STAGES]}</Tag>
      </ModuleHeader>
      <Section title="Task">
        <Facts items={[["Counter", counter?.name ?? "Not yet taken"], ["Priority", count.priority], ["Planned", when(count.plannedFor)], ["Released", when(count.releasedAt)], ["Started", when(count.startedAt)], ["Submitted", when(count.submittedAt)], ["Reference", count.reference ?? "–"], ["Recount above", `${count.recountPct}%`], ["Note", count.note ?? "–"]]} />
      </Section>

      {count.stage === "PLANNED" && manage && <ActionForm op="c.releaseCount" data={{ countNo }} label="Release to the counter" />}

      {count.stage === "RELEASED" && mayCount && <ActionForm op="c.startCount" data={{ countNo }} label="Accept and start counting" size="lg" />}

      {counting && (
        <Section title="Blind count" description="Scan the product at each location and enter what is physically there. Enter 0 if empty.">
          <ActionForm op="c.submitCount" data={{ countNo }} label="Submit count" size="lg" className="grid max-w-2xl gap-4">
            {count.lines.map((l) => (
              <fieldset key={l.id} className="panel grid gap-2 p-3 sm:grid-cols-3">
                <legend className="px-1 font-mono text-base font-semibold">{l.locationCode}</legend>
                <input type="hidden" name="lineId" value={l.id} />
                <Field label={`Scan product (${l.sku.name})`}>
                  <input name="lineScan" required autoComplete="off" className="field h-11 font-mono text-base" list={`scan-${l.id}`} />
                  <datalist id={`scan-${l.id}`}><option value={l.sku.code}>Demo scan</option></datalist>
                </Field>
                <Field label={`Quantity, ${l.sku.baseUom}`}><input name="lineCounted" type="number" min={0} required inputMode="numeric" className="field h-11 text-base" /></Field>
                <Field label="Note"><input name="lineNote" className="field h-11" /></Field>
              </fieldset>
            ))}
            <fieldset className="grid gap-2 sm:grid-cols-3">
              <legend className="text-sm font-medium">Unexpected product (optional)</legend>
              <Field label="Location"><select name="extraLocation" className="field h-11"><Options rows={locations.map((l) => [l, l])} /></select></Field>
              <Field label="Scan"><input name="extraScan" className="field h-11 font-mono" /></Field>
              <Field label="Quantity"><input name="extraCounted" type="number" min={1} className="field h-11" /></Field>
            </fieldset>
            <PhotoField />
          </ActionForm>
        </Section>
      )}
      {count.stage === "COUNTING" && !counting && <p className="text-sm text-muted-foreground">{counter?.name} is counting. Quantities are shown after submission.</p>}

      {supervisor && ["SUBMITTED", "CLOSED", "RECOUNT"].includes(count.stage) && (
        <>
          <Section title="Expected against counted" description="Expected is the book quantity when the count was submitted: the quantity at the start plus movements made while counting.">
            <Grid
              head={["Location", "Product", "At start", "Moved while counting", "Expected", "Counted", "Variance", "%", "Value", "Result", "Note"]}
              empty="No lines."
              rows={count.lines.map((l) => {
                const v = l.countedQty === null ? null : variance(l.systemQty + l.movedQty, l.countedQty, l.sku.unitCostVnd);
                return [
                  <CodeLink key="l" href={`/locations/${l.locationCode}`}>{l.locationCode}</CodeLink>, l.sku.code, l.systemQty, l.movedQty, l.systemQty + l.movedQty, l.countedQty ?? "–",
                  v ? <span key="v" className={v.quantity ? "font-semibold text-tone-danger-fg" : ""}>{v.quantity > 0 ? "+" : ""}{v.quantity}</span> : "–",
                  v?.pct === null || !v ? "Not defined" : `${num(v.pct, 1)}%${v.pct > count.recountPct ? " · over threshold" : ""}`,
                  v?.valueVnd === null || !v ? "–" : dong(v.valueVnd), l.result?.toLowerCase() ?? "–", l.note ?? "–",
                ];
              })}
            />
          </Section>
          {count.stage === "SUBMITTED" && (
            <Section title="Actions" description="A difference is a fact to explain; this system makes no judgement about its cause.">
              <div className="flex flex-wrap items-center gap-2">
                {manage && (
                  <>
                    <ActionDialog op="c.recount" data={{ countNo }} label="Independent recount" variant="default" submit="Request recount">
                      <Field label="A different counter"><select name="assigneeId" required className="field"><Options rows={others.map((u) => [u.id, u.name])} /></select></Field>
                    </ActionDialog>
                    <ActionDialog op="c.investigate" data={{ countNo }} label="Record investigation" submit="Record">
                      <Field label="Conclusion"><select name="conclusion" className="field"><Options rows={CONCLUSIONS.map((c) => [c, c])} /></select></Field>
                      <Field label="What was found"><input name="note" required minLength={5} className="field" /></Field>
                    </ActionDialog>
                    <ActionDialog op="c.adjustFromCount" data={{ countNo }} label="Request adjustment" submit="Send for approval">
                      <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
                      <Field label="Evidence"><input name="evidence" required className="field" /></Field>
                    </ActionDialog>
                  </>
                )}
                {can(user.role, "count.approve") && (
                  <ActionDialog op="c.closeCount" data={{ countNo }} label="Close without adjustment" submit="Close count"><Field label="Why no change is needed"><input name="reason" required minLength={5} className="field" /></Field></ActionDialog>
                )}
              </div>
            </Section>
          )}
          <Section title="Adjustments from this count">
            <Grid head={["Adjustment", "Location", "From", "To", "Status"]} empty="None." rows={adjustments.map((a) => [<CodeLink key="a" href={a.status === "PENDING_APPROVAL" ? "/control/approval" : "/control/history"}>{a.code}</CodeLink>, a.locationCode, a.previousQty, a.newQty, <Tag key="s">{ADJUSTMENT_STATUS[a.status as keyof typeof ADJUSTMENT_STATUS]}</Tag>])} />
          </Section>
          <Section title="Movement history at these locations">
            <Grid head={["When", "Type", "Product", "Quantity", "From", "To", "Operator"]} empty="No movements." rows={movements.map((m) => [when(m.occurredAt), m.type.replaceAll("_", " ").toLowerCase(), m.sku.code, m.quantity, m.fromLocation?.code, m.toLocation?.code, m.operator.name])} />
          </Section>
          <Section title="Damage and shortage reports, earlier exceptions">
            <Grid head={["When", "Report", "Detail"]} empty="None." rows={damage.map((e) => [when(e.openedAt), <CodeLink key="e" href={`/exceptions?id=${e.id}`}>{`EX-${e.id}`}</CodeLink>, e.detail])} />
          </Section>
        </>
      )}
      {photos.length > 0 && <Section title="Photographs"><Photos files={photos} /></Section>}
    </div>
  );
}
