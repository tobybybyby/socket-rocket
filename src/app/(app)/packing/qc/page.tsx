import { ActionDialog, ActionForm } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { DEFECT_ORIGINS, QC_RESULTS } from "@/domain/outbound";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { awaitingQc } from "@/server/outbound/packing";

export const metadata = { title: "Final QC" };

export default async function FinalQc() {
  const db = await getDb();
  const units = await db.handlingUnit.findMany({ where: { status: { in: ["PICKED", "PACKED"] } }, include: { items: true, order: { include: { customer: true } } }, orderBy: { id: "asc" }, take: 400 });
  const waiting = units.filter(awaitingQc);
  const recent = await db.handlingUnit.findMany({ where: { qcAt: { not: null } }, include: { order: true }, orderBy: { qcAt: "desc" }, take: 25 });
  const skus = new Map((await db.sku.findMany()).map((s) => [s.id, s]));
  const whole = [...new Set(waiting.filter((u) => u.kind !== "CARTON").map((u) => u.order!.orderNo))];

  return (
    <>
      <ModuleHeader module="packing" current="/packing/qc" title="Final QC" description="Check customer, order, contents, quantities, labels, weight and packaging. Only a passed unit can be staged." />
      {whole.length > 0 && (
        <div className="panel flex flex-wrap items-center gap-2 p-3">
          <span className="text-sm">Pass all whole cartons, coils, pallets and kits of an order:</span>
          {whole.slice(0, 8).map((orderNo) => (
            <ActionForm key={orderNo} op="o.qcWhole" data={{ orderNo }} label={orderNo} variant="outline" />
          ))}
        </div>
      )}
      <Section title={`Waiting for the check (${waiting.length})`}>
        <Grid
          head={["Unit", "Type", "Customer", "Order", "Contents", "Weight", "Label", "Outcome"]}
          empty="Nothing is waiting."
          rows={waiting.slice(0, 60).map((u) => [
            <span key="u" className="font-mono">{u.code}</span>,
            words(u.kind),
            u.order!.customer.name,
            <CodeLink key="o" href={`/orders/${u.order!.orderNo}`}>{u.order!.orderNo}</CodeLink>,
            <span key="c" className="text-xs">{u.items.map((i) => `${skus.get(i.skuId)!.code} × ${i.quantity}`).join(", ")}</span>,
            u.kind === "CARTON" ? `${u.measuredKg?.toFixed(2)} kg (${u.deviationPct?.toFixed(1) ?? "manual"}%)` : "Not weighed",
            u.kind === "CARTON" ? `${u.cartonNo} of ${u.cartonCount}` : "–",
            <span key="a" className="flex gap-1">
              <ActionForm op="o.qc" data={{ unit: u.code, result: "PASSED" }} label="Pass" />
              <ActionDialog op="o.qc" data={{ unit: u.code }} label="Fail" title={`Final check of ${u.code}`} submit="Record outcome">
                <Field label="Outcome">
                  <select name="result" className="field">
                    {Object.entries(QC_RESULTS).filter(([k]) => k !== "PASSED").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <Field label="What is wrong"><input name="note" required minLength={5} className="field" /></Field>
                <Field label="Where the defect arose">
                  <select name="origin" className="field" defaultValue={DEFECT_ORIGINS.at(-1)}>
                    {DEFECT_ORIGINS.map((o) => <option key={o}>{o}</option>)}
                  </select>
                </Field>
              </ActionDialog>
            </span>,
          ])}
        />
      </Section>
      <Section title="Recent checks">
        <Grid
          head={["Time", "Unit", "Order", "Outcome"]}
          empty="No unit has been checked."
          rows={recent.map((u) => [when(u.qcAt), u.code, u.order?.orderNo, u.qcOutcome ? QC_RESULTS[u.qcOutcome as keyof typeof QC_RESULTS] : "–"])}
        />
      </Section>
    </>
  );
}
