import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { dong, Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Facts, Section } from "@/components/page-parts";
import { CLAIM_STATUS } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { claimNotices, claimValue, replacementReceived } from "@/server/control/claims";
import { skuMap } from "@/server/control/views";

export const metadata: Metadata = { title: "Supplier claim" };

export default async function Claim({ params }: PageProps<"/returns/rma/[code]">) {
  const code = decodeURIComponent((await params).code);
  const user = await requireUser();
  const db = await getDb();
  const c = await db.supplierClaim.findUnique({ where: { code }, include: { lines: true, settlements: true } });
  if (!c) notFound();
  const [supplier, skus, items, history] = await Promise.all([
    db.supplier.findUniqueOrThrow({ where: { id: c.supplierId } }),
    skuMap(db),
    db.rtvItem.findMany({ where: { claimId: c.id } }),
    db.auditLog.findMany({ where: { entityType: "Claim", entityId: code }, include: { user: true }, orderBy: { id: "asc" } }),
  ]);
  const settlements = await Promise.all(c.settlements.map(async (s) => ({ s, received: s.asnNo ? await replacementReceived(db, s.asnNo) : null })));
  const value = claimValue(c.lines);
  const recovered = c.settlements.reduce((n, s) => n + s.amountVnd, 0);
  const manage = can(user.role, "claim.manage");
  const notices = claimNotices({ ...c, lines: c.lines.map((l) => ({ ...l, sku: skus.get(l.skuId)!.code })) }, supplier.name);

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/rma" title={`Claim ${c.code}`} description={supplier.name}>
        <Tag>{CLAIM_STATUS[c.status as keyof typeof CLAIM_STATUS]}</Tag>
      </ModuleHeader>
      <Section title="Summary">
        <Facts items={[["Supplier RMA number", c.supplierRef ?? "Not received"], ["Submitted", when(c.submittedAt)], ["Response", c.response ? `${when(c.respondedAt)} · ${c.response}` : "–"], ["Collected", when(c.collectedAt)], ["Claim value", dong(value.claimed)], ["Approved", dong(value.approved)], ["Recovered", dong(recovered)], ["Outstanding", dong(Math.max(0, value.approved - recovered))], ["Closed", when(c.closedAt)]]} />
      </Section>
      <Section title="Defective goods">
        <Grid head={["Record", "Product", "Lot", "Quantity", "Approved", "Unit cost", "Value", "State"]} empty="No lines." rows={c.lines.map((l) => {
          const item = items.find((i) => i.id === l.rtvItemId);
          return [item?.code ?? "–", skus.get(l.skuId)?.code, `Lot ${l.lotId}`, l.quantity, l.approvedQty, dong(l.unitCostVnd), dong(l.quantity * l.unitCostVnd), item?.status.replaceAll("_", " ").toLowerCase() ?? "–"];
        })} />
      </Section>
      {manage && c.status !== "CLOSED" && (
        <Section title="Actions">
          <div className="flex flex-wrap items-center gap-2">
            {c.status === "DRAFT" && <ActionDialog op="c.submitClaim" data={{ claimId: c.id }} label="Mark as submitted" variant="default" submit="Submit"><Field label="Supplier RMA number, if known"><input name="supplierRef" className="field" /></Field></ActionDialog>}
            {c.status === "AWAITING_RESPONSE" && (
              <ActionDialog op="c.claimResponse" data={{ claimId: c.id }} label="Record supplier response" variant="default" submit="Record">
                <Field label="Supplier RMA number"><input name="supplierRef" defaultValue={c.supplierRef ?? ""} className="field" /></Field>
                {c.lines.map((l) => <Field key={l.id} label={`${skus.get(l.skuId)?.code}: approved of ${l.quantity} (0 rejects)`}><input name={`approve_${l.id}`} type="number" min={0} max={l.quantity} defaultValue={l.quantity} className="field" /></Field>)}
                <Field label="What the supplier said"><input name="response" required minLength={5} className="field" /></Field>
              </ActionDialog>
            )}
            {["AWAITING_CREDIT", "AWAITING_REPLACEMENT", "PARTIALLY_RESOLVED", "COLLECTED"].includes(c.status) && (
              <>
                <ActionDialog op="c.settleClaim" data={{ claimId: c.id, type: "CREDIT" }} label="Record credit note" submit="Record credit">
                  <Field label="Credit note number"><input name="reference" required minLength={3} className="field" /></Field>
                  <Field label="Amount, ₫"><input name="amount" type="number" min={1} required defaultValue={value.approved - recovered} className="field" /></Field>
                </ActionDialog>
                <ActionDialog op="c.settleClaim" data={{ claimId: c.id, type: "REPLACEMENT" }} label="Record promised replacement" submit="Create expected delivery">
                  <Field label="Replacement reference"><input name="reference" required minLength={3} className="field" /></Field>
                  <Field label="Product"><select name="lineId" className="field"><Options rows={c.lines.filter((l) => l.approvedQty).map((l) => [l.id, `${skus.get(l.skuId)?.code} (approved ${l.approvedQty})`])} /></select></Field>
                  <Field label="Quantity"><input name="quantity" type="number" min={1} required className="field" /></Field>
                </ActionDialog>
              </>
            )}
            {["RESOLVED", "REJECTED", "AWAITING_REPLACEMENT"].includes(c.status) && <ActionForm op="c.closeClaim" data={{ claimId: c.id }} label="Close claim" />}
            <CodeLink href="/returns/rtv">Collections</CodeLink>
          </div>
        </Section>
      )}
      <Section title="Recovery">
        <Grid head={["When", "Type", "Reference", "Value", "Quantity", "Expected delivery", "Received"]} empty="Nothing recovered yet." rows={settlements.map(({ s, received }) => [when(s.at), s.type.toLowerCase(), s.reference, dong(s.amountVnd), s.quantity || "–", s.asnNo ? <CodeLink key="a" href={`/inbound/asn/${s.asnNo}`}>{s.asnNo}</CodeLink> : "–", received === null ? "–" : `${received} of ${s.quantity}`])} />
      </Section>
      <Section title="Draft messages to the supplier" description="Internal drafts for a person to check and send outside this system.">
        <div className="grid gap-3 md:grid-cols-2">
          {notices.map(([title, text]) => <details key={title} className="panel p-3 text-sm"><summary className="cursor-pointer font-medium">{title} (draft, not sent)</summary><p className="mt-2 text-muted-foreground">{text}</p></details>)}
        </div>
      </Section>
      <Section title="History">
        <Grid head={["When", "Who", "Step", "State", "Note"]} empty="No steps yet." rows={history.map((a) => [when(a.occurredAt), a.user.name, a.action.replaceAll("_", " ").toLowerCase(), a.toState ?? "–", a.reason ?? a.detail ?? "–"])} />
      </Section>
    </div>
  );
}
