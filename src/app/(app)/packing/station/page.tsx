import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/inbound/forms";
import { PrintButton } from "@/components/inbound/forms";
import { Badge, Field, Hidden, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty } from "@/components/page-parts";
import { getDb } from "@/server/db";
import { tolerance } from "@/server/outbound/core";

export const metadata = { title: "Packing workstation" };

export default async function PackingStation(props: PageProps<"/packing/station">) {
  const { unit: code } = (await props.searchParams) as { unit?: string };
  const db = await getDb();
  const include = { items: true, order: { include: { customer: true, wave: true } } } as const;
  const queue = await db.handlingUnit.findMany({ where: { kind: "CARTON", status: "PICKED" }, include, orderBy: [{ packStartedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }], take: 30 });
  // The address names the carton, so it stays on screen while it is counted and weighed.
  if (!code && queue[0]) redirect(`/packing/station?unit=${queue[0].code}`);
  const unit = code ? await db.handlingUnit.findUnique({ where: { code }, include }) : null;
  const skus = new Map((await db.sku.findMany({ where: { id: { in: unit?.items.map((i) => i.skuId) ?? [] } } })).map((s) => [s.id, s]));
  const limit = await tolerance(db);

  const complete = unit?.items.every((i) => (skus.get(i.skuId)?.unitWeightKg ?? 0) > 0) ?? false;
  const expected = unit && complete ? unit.items.reduce((n, i) => n + i.quantity * skus.get(i.skuId)!.unitWeightKg, unit.tareKg) : null;
  const open = unit ? await db.opsException.findFirst({ where: { kind: "WEIGHT_DISCREPANCY", entity: unit.code, resolvedAt: null } }) : null;
  const atStation = unit?.status === "PICKED" && unit.kind === "CARTON";
  const passed = Boolean(unit?.measuredKg && !open);

  return (
    <>
      <ModuleHeader module="packing" current="/packing/station" title="Packing workstation" description={`Weight tolerance ±${limit}%. The scale is simulated: the demo buttons put a reading in the field.`} />
      <div className="grid gap-4 xl:grid-cols-[14rem_1fr]">
        <aside className="panel h-fit p-3">
          <h2 className="mb-2 text-sm font-semibold">Waiting ({queue.length})</h2>
          <ul className="max-h-[28rem] space-y-1 overflow-y-auto text-sm">
            {queue.map((q) => (
              <li key={q.id}>
                <Link href={`/packing/station?unit=${q.code}`} className={`block rounded px-2 py-1 ${q.id === unit?.id ? "bg-primary/10 font-semibold" : "hover:bg-muted"}`}>
                  <span className="font-mono">{q.code}</span>
                  <span className="block text-xs text-muted-foreground">{q.order?.customer.name}</span>
                </Link>
              </li>
            ))}
            {!queue.length && <li className="text-muted-foreground">No cartons.</li>}
          </ul>
        </aside>

        {!unit?.order ? (
          <Empty>No carton is waiting at packing. Picked loose items appear here.</Empty>
        ) : (
          <section className="panel space-y-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">
                <span className="font-semibold">{unit.order.customer.name}</span> · <CodeLink href={`/orders/${unit.order.orderNo}`}>{unit.order.orderNo}</CodeLink> · {unit.order.wave?.code} · <span className="font-mono">{unit.code}</span>
              </p>
              <Badge tone={open ? "danger" : unit.status === "PICKED" ? "info" : "success"}>{open ? "Blocked: weight" : unit.status === "PICKED" ? "At packing" : "Sealed"}</Badge>
            </div>

            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-1">Product</th><th>Expected</th><th>Counted</th><th>Unit kg</th><th />
                </tr>
              </thead>
              <tbody>
                {unit.items.map((i) => {
                  const sku = skus.get(i.skuId)!;
                  const short = i.confirmedQty !== null && i.confirmedQty < i.quantity;
                  return (
                    <tr key={i.id} className={`border-b last:border-0 ${short ? "bg-tone-danger text-tone-danger-fg" : ""}`}>
                      <td className="py-2"><span className="font-mono">{sku.code}</span><span className="block text-xs">{sku.name}</span></td>
                      <td className="text-lg font-semibold tabular-nums">{i.quantity}</td>
                      <td className="tabular-nums">{i.confirmedQty ?? "not counted"}{short && ` · ${i.quantity - i.confirmedQty!} missing`}</td>
                      <td className="tabular-nums">{sku.unitWeightKg > 0 ? sku.unitWeightKg : "missing"}</td>
                      <td>
                        {atStation && (
                          <ActionForm op="o.count" data={{ unit: unit.code, itemId: i.id }} label={short ? "Record corrective pick" : "Count"} variant="outline">
                            <input type="number" name="count" min={0} max={i.quantity} defaultValue={i.quantity} aria-label={`Count of ${sku.code}`} className="field w-20" />
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="grid gap-3 sm:grid-cols-4">
              {[
                ["Carton (tare)", `${unit.tareKg.toFixed(2)} kg`],
                ["Expected gross", expected === null ? "Manual check" : `${expected.toFixed(2)} kg`],
                ["Measured gross", unit.measuredKg === null ? "–" : `${unit.measuredKg.toFixed(2)} kg`],
                ["Deviation", unit.deviationPct === null ? "–" : `${unit.deviationPct.toFixed(1)}%`],
              ].map(([k, v]) => (
                <div key={k} className={`rounded-lg border p-3 text-center ${k === "Deviation" && open ? "border-destructive bg-tone-danger text-tone-danger-fg" : ""}`}>
                  <p className="text-xs">{k}</p>
                  <p className="text-2xl font-semibold tabular-nums">{v}</p>
                </div>
              ))}
            </div>

            {atStation && expected !== null && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Demo scale:</span>
                <ActionForm op="o.weigh" data={{ unit: unit.code, kg: (expected * 1.004).toFixed(3) }} label="Correct weight" variant="outline" />
                <ActionForm op="o.weigh" data={{ unit: unit.code, kg: (expected * 0.92).toFixed(3) }} label="8% light" variant="outline" />
              </div>
            )}
            {atStation && (
              <ActionForm key={String(unit.measuredKg)} op="o.weigh" data={{ unit: unit.code }} label="Record weight" size="lg">
                <Field label="Scale reading, kg"><input type="number" name="kg" step="0.001" min="0.001" required className="field h-10 w-32" /></Field>
                <Field label={expected === null ? "Manual verification reason (required)" : "Manual reason, if no weight"}><input name="manualReason" required={expected === null} className="field h-10" /></Field>
              </ActionForm>
            )}
            {atStation && passed && (
              <div className="rounded-lg border border-tone-success-fg p-3">
                <ActionForm op="o.pack" data={{ unit: unit.code }} label="Seal, label and complete" size="lg">
                  <Field label="Carton"><select name="cartonType" className="field h-10"><option>Standard carton, 0.4 kg</option></select></Field>
                  <Field label="Station"><select name="station" className="field h-10"><option>PACK-1</option><option>PACK-2</option></select></Field>
                  <Field label="Seal number"><input name="sealNo" required defaultValue={`S-${unit.code.slice(-6)}`} className="field h-10" /></Field>
                  <Hidden name="material" value="void fill" />
                </ActionForm>
              </div>
            )}
            {open && <p className="rounded-md bg-tone-danger px-3 py-2 text-sm text-tone-danger-fg">{open.detail} Count each product, record any corrective pick, then weigh again.</p>}

            {unit.labelAt && (
              <div className="space-y-2">
                <div className="max-w-sm rounded border-2 border-foreground p-3 text-sm">
                  <p className="text-xs font-semibold">SHIPPING LABEL · DEMONSTRATION</p>
                  <p className="text-lg font-semibold">{unit.order.customer.name}</p>
                  <p className="text-xs">{unit.order.customer.address}</p>
                  <p className="mt-1">{unit.order.orderNo} · route {unit.order.routeCode}</p>
                  <p>Carton {unit.cartonNo} of {unit.cartonCount} · seal {unit.sealNo}</p>
                  <p className="mt-2 text-center font-mono text-2xl tracking-widest">{unit.code}</p>
                </div>
                <PrintButton label="Print shipping label" />
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
