import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty, Section } from "@/components/page-parts";
import { ADJUSTMENT_STATUS, ADJUSTMENT_TYPES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { skuMap } from "@/server/control/views";

export const metadata: Metadata = { title: "Adjustment Approval" };

export default async function Approval() {
  const user = await requireUser();
  const db = await getDb();
  const [list, skus, users] = await Promise.all([
    db.inventoryAdjustment.findMany({ where: { status: { in: ["PENDING_APPROVAL", "PENDING_RECOUNT", "PENDING_INVESTIGATION"] } }, orderBy: { id: "asc" } }),
    skuMap(db),
    db.user.findMany(),
  ]);
  const who = (id: number | null) => users.find((u) => u.id === id)?.name ?? "–";
  const approve = can(user.role, "count.approve");

  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/approval" title="Adjustment Approval" description="The person who counted or asked for a change cannot approve it. An approved request posts once." />
      <Section title={`Waiting (${list.length})`}>
        {list.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {list.map((a) => {
              const own = a.requestedById === user.id || a.counterId === user.id;
              const delta = a.newQty - a.previousQty;
              return (
                <article key={a.code} className="panel p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2"><span className="font-semibold">{a.code}</span> {ADJUSTMENT_TYPES[a.type as keyof typeof ADJUSTMENT_TYPES]} <Tag>{ADJUSTMENT_STATUS[a.status as keyof typeof ADJUSTMENT_STATUS]}</Tag></p>
                  <p className="mt-1">{skus.get(a.skuId)?.code} at <CodeLink href={`/locations/${a.locationCode}`}>{a.locationCode}</CodeLink>{a.lpnCode ? ` on ${a.lpnCode}` : ""} · lot {a.lotId}</p>
                  <div className="my-2 flex items-center gap-3 tabular-nums">
                    <span className="rounded-md border px-3 py-1 text-center"><span className="block text-xs text-muted-foreground">Recorded</span><span className="text-xl font-semibold">{a.previousQty}</span></span>
                    <span aria-hidden>→</span>
                    <span className="rounded-md border border-primary px-3 py-1 text-center"><span className="block text-xs text-muted-foreground">{a.type === "LOCATION" ? `Moves to ${a.toLocationCode}` : "Proposed"}</span><span className="text-xl font-semibold">{a.newQty}</span></span>
                    <span className={delta < 0 ? "font-semibold text-tone-danger-fg" : "font-semibold text-tone-success-fg"}>{delta > 0 ? "+" : ""}{delta} {skus.get(a.skuId)?.baseUom}</span>
                  </div>
                  <p>{a.reason}</p>
                  <p className="text-xs text-muted-foreground">Evidence: {a.evidence ?? "none"} · Reference {a.reference} · Requested by {who(a.requestedById)} {when(a.requestedAt)} · Counted by {who(a.counterId)}</p>
                  {a.status === "PENDING_RECOUNT" && <p className="mt-1 text-tone-warning-fg">Stock moved after this request. Reject it and count again.</p>}
                  {approve && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {a.status === "PENDING_APPROVAL" && !own && <ActionForm op="c.approveAdjustment" data={{ code: a.code }} label="Approve and post" />}
                      {own && <span className="text-xs text-muted-foreground">You asked for or counted this; somebody else approves it.</span>}
                      <ActionDialog op="c.rejectAdjustment" data={{ code: a.code }} label="Reject" submit="Reject"><Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field></ActionDialog>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : <Empty>No adjustment is waiting.</Empty>}
      </Section>
      {can(user.role, "count.manage") && (
        <Section title="Request another adjustment" description="For damage, a wrong transaction, a unit or location correction, or a write-off. It needs a reference and evidence.">
          <ActionForm op="c.requestAdjustment" label="Send for approval" size="lg" className="flex flex-wrap items-end gap-3">
            <Field label="Type"><select name="type" className="field" defaultValue="DAMAGE"><Options rows={Object.entries(ADJUSTMENT_TYPES).filter(([k]) => !k.startsWith("COUNT"))} /></select></Field>
            <Field label="Product"><input name="sku" required className="field w-36 font-mono" /></Field>
            <Field label="Location"><input name="location" required className="field w-36 font-mono" /></Field>
            <Field label="Licence plate"><input name="lpn" className="field w-32 font-mono" /></Field>
            <Field label="New quantity"><input name="newQty" type="number" min={0} required className="field w-24" /></Field>
            <Field label="Moved to (location correction)"><input name="toLocation" className="field w-36 font-mono" /></Field>
            <Field label="Reference"><input name="reference" required className="field w-32" /></Field>
            <Field label="Reason"><input name="reason" required minLength={5} className="field w-56" /></Field>
            <Field label="Evidence"><input name="evidence" required className="field w-56" /></Field>
          </ActionForm>
        </Section>
      )}
    </div>
  );
}
