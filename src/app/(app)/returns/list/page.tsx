import type { Metadata } from "next";
import { Options, Tag } from "@/components/control/parts";
import { ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { RETURN_DONE, RETURN_TYPES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { eligibility } from "@/server/control/returns";
import { stageName } from "@/server/control/views";

export const metadata: Metadata = { title: "Customer Returns" };

export default async function Returns({ searchParams }: PageProps<"/returns/list">) {
  const params = await searchParams;
  const user = await requireUser();
  const db = await getDb();
  const stages = String(params.stage ?? "").split(",").filter(Boolean);
  const orderNo = String(params.order ?? "");
  const [returns, deliveries, order] = await Promise.all([
    db.returnOrder.findMany({ where: stages.length ? { stage: { in: stages } } : {}, include: { customer: true, lines: true }, orderBy: { createdAt: "desc" }, take: 200 }),
    db.proofOfDelivery.findMany({ orderBy: { confirmedAt: "desc" }, take: 100 }),
    orderNo ? db.outboundOrder.findUnique({ where: { orderNo }, include: { customer: true, lines: { include: { sku: true } } } }) : null,
  ]);
  const lines = order ? await Promise.all(order.lines.map(async (l) => ({ l, can: await eligibility(db, l.id) }))) : [];
  const create = can(user.role, "returns.manage") || can(user.role, "returns.approve");

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/list" title="Customer Returns" description="A request or approval never adds stock. Stock is recorded only when goods are counted in at I3." />
      {create && (
        <Section title="New return" description="Choose a delivered order, then the quantities.">
          <form className="mb-3 flex flex-wrap items-end gap-2">
            <Field label="Delivered order">
              <select name="order" defaultValue={orderNo} className="field">
                <Options placeholder="Choose…" rows={deliveries.map((d) => [d.orderNo, `${d.orderNo} · ${d.acceptedQty} accepted, ${d.rejectedQty} refused`])} />
              </select>
            </Field>
            <button className="h-8 rounded-md border px-3 text-sm">Show lines</button>
          </form>
          {!deliveries.length && <p className="text-sm text-muted-foreground">No order has a proof of delivery yet. Run the fulfilment simulation or confirm a delivery first.</p>}
          {order && (
            <ActionForm op="c.createReturn" data={{ orderNo }} label="Request return" size="lg" className="grid gap-3">
              <p className="text-sm font-medium">{order.customer?.name}</p>
              <Grid
                head={["Product", "Delivered", "Can return (accepted)", "Can return (refused)", "Return quantity"]}
                empty="No lines."
                rows={lines.map(({ l, can: c }) => [
                  l.sku.code, `${l.deliveredQty} ${l.sku.baseUom}`, c.accepted, c.rejected,
                  <span key="q"><input type="hidden" name="lineId" value={l.id} /><input name="qty" type="number" min={0} max={Math.max(c.accepted, c.rejected)} defaultValue={0} aria-label={`Quantity of ${l.sku.code}`} className="field w-24" /></span>,
                ])}
              />
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Kind of return"><select name="returnType" required defaultValue="AFTER_DELIVERY" className="field"><Options rows={Object.entries(RETURN_TYPES)} /></select></Field>
                <Field label="Reason"><input name="reason" required minLength={5} className="field w-72" /></Field>
                <Field label="Expected at"><input name="expectedAt" type="datetime-local" className="field" /></Field>
                <Field label="Carrier"><input name="carrier" className="field w-40" /></Field>
                <Field label="Photograph"><input name="photo" type="file" accept="image/*" className="field h-auto py-1" /></Field>
              </div>
            </ActionForm>
          )}
        </Section>
      )}
      <Section title={`Returns (${returns.length})`} actions={stages.length ? <CodeLink href="/returns/list">Show all</CodeLink> : undefined}>
        <Grid
          head={["Return", "Kind", "Customer", "Order", "Requested", "Approved", "Received", "Outstanding", "Status", "Expected", "Created"]}
          empty="No returns match."
          rows={returns.map((r) => {
            const sum = (k: "requestedQty" | "approvedQty" | "receivedQty") => r.lines.reduce((n, l) => n + l[k], 0);
            return [
              <CodeLink key="n" href={`/returns/case/${r.rmaNo}`}>{r.rmaNo}</CodeLink>,
              RETURN_TYPES[r.returnType as keyof typeof RETURN_TYPES] ?? r.returnType,
              r.customer?.name, r.orderNo ?? "–", sum("requestedQty"), sum("approvedQty"), sum("receivedQty"),
              RETURN_DONE.includes(r.stage) ? 0 : Math.max(0, (sum("approvedQty") || sum("requestedQty")) - sum("receivedQty")),
              <Tag key="s">{stageName(r.stage)}</Tag>, when(r.expectedAt), when(r.createdAt),
            ];
          })}
        />
      </Section>
    </div>
  );
}
