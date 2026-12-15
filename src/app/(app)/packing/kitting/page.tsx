import { ActionDialog, ActionForm, ScanField } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { Badge, Field, Hidden, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, ProgressBar, Section } from "@/components/page-parts";
import { words } from "@/domain/labels";
import { KIT_BUFFER_CAPACITY } from "@/domain/outbound";
import { appNow, getDb } from "@/server/db";

export const metadata = { title: "Kitting work orders" };

export default async function Kitting() {
  const db = await getDb();
  const now = await appNow();
  const [orders, kits, parts, users, buffer, stock] = await Promise.all([
    db.kitWorkOrder.findMany({ include: { allocations: { include: { location: true, sku: true } } }, orderBy: { id: "desc" }, take: 40 }),
    db.sku.findMany({ where: { pickType: "KIT" }, include: { kitSpec: true }, orderBy: { code: "asc" } }),
    db.kitComponent.findMany({ include: { component: true } }),
    db.user.findMany(),
    db.inventoryBalance.findMany({ where: { location: { type: "KIT_BUFFER" } }, include: { location: true, sku: true, lot: true } }),
    db.inventoryBalance.groupBy({ by: ["skuId"], where: { status: "AVAILABLE" }, _sum: { quantity: true } }),
  ]);
  const kit = new Map(kits.map((k) => [k.id, k]));
  const person = new Map(users.map((u) => [u.id, u.name.replace(/^Demo /, "")]));
  const open = orders.filter((o) => ["OPEN", "RELEASED", "PICKED", "VERIFIED"].includes(o.status));
  const used = new Set(buffer.map((b) => b.locationId)).size;
  const have = (skuId: number) => stock.find((s) => s.skuId === skuId)?._sum.quantity ?? 0;

  return (
    <>
      <ModuleHeader module="packing" current="/packing/kitting" title="Kitting work orders" description="Components are reserved, picked to a bench, verified against the bill of materials and turned into a kit in one transaction. Kits for the morning wave are built the afternoon before.">
        <ActionDialog op="o.kitCreate" label="New work order" variant="default" size="lg" submit="Create">
          <Field label="Kit">
            <select name="kitSkuId" className="field">{kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>
          </Field>
          <Field label="Quantity"><input type="number" name="quantity" min={1} max={100} defaultValue={2} required className="field" /></Field>
          <Field label="Sales order (optional)"><input name="orderNo" className="field" /></Field>
        </ActionDialog>
      </ModuleHeader>

      <Stats>
        <Stat label="Waiting" value={open.filter((o) => o.status === "OPEN").length} />
        <Stat label="In progress" value={open.length - open.filter((o) => o.status === "OPEN").length} />
        <Stat label="Completed" value={orders.filter((o) => o.status === "DONE").length} />
        <Stat label="Kit buffer" value={used} unit={`of ${KIT_BUFFER_CAPACITY} shelves`} tone={used >= KIT_BUFFER_CAPACITY ? "danger" : "neutral"} />
      </Stats>

      <ul className="grid gap-3 xl:grid-cols-2">
        {open.map((o) => {
          const k = kit.get(o.kitSkuId)!;
          const list = parts.filter((p) => p.kitSkuId === o.kitSkuId);
          const scanned = new Set(o.scanned.split(",").filter(Boolean));
          const late = now > o.plannedAt;
          const next = list.find((p) => !scanned.has(p.component.code));
          return (
            <li key={o.id} className="panel space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{o.code} · {k.name} × {o.quantity}</h2>
                <Badge tone={late ? "danger" : "info"}>{late ? `${words(o.status)}, late` : words(o.status)}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {o.orderNo ? <CodeLink href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink> : "For stock"} · {o.station ?? "no bench yet"} · {o.assigneeId ? person.get(o.assigneeId) : "unassigned"} · needed by {when(o.plannedAt)}
              </p>
              <ProgressBar value={scanned.size} max={list.length} label="Components verified" />
              <ul className="text-sm">
                {list.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2 py-0.5">
                    <span>{scanned.has(p.component.code) ? "✓" : "○"} <span className="font-mono">{p.component.code}</span> × {p.quantity * o.quantity}</span>
                    <span className={`text-xs ${o.status === "OPEN" && have(p.componentId) < p.quantity * o.quantity ? "font-semibold text-tone-danger-fg" : "text-muted-foreground"}`}>
                      {o.status === "OPEN" ? (have(p.componentId) < p.quantity * o.quantity ? "Missing" : "In stock") : (o.allocations.filter((a) => a.skuId === p.componentId).map((a) => a.location.code).join(", ") || "–")}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="border-t pt-3">
                {o.status === "OPEN" && <ActionForm op="o.kitRelease" data={{ code: o.code }} label="Release and reserve components" size="lg"><Hidden name="station" value={`KIT-${(o.id % 3) + 1}`} /></ActionForm>}
                {o.status === "RELEASED" && <ActionForm op="o.kitPick" data={{ code: o.code }} label="Confirm components picked to the bench" size="lg" />}
                {o.status === "PICKED" && (
                  <ActionForm key={scanned.size} op="o.kitScan" data={{ code: o.code }} label="Verify component" size="lg">
                    <ScanField label="Scan component" expected={next?.component.code} />
                  </ActionForm>
                )}
                {o.status === "VERIFIED" && (
                  <ActionForm op="o.kitAssemble" data={{ code: o.code }} label="Print labels, weigh and complete" size="lg">
                    <Field label={`Kit weight, kg (expected ${(k.kitSpec!.expectedWeightKg * o.quantity).toFixed(2)})`}>
                      <input type="number" name="kg" step="0.001" required defaultValue={(k.kitSpec!.expectedWeightKg * o.quantity).toFixed(3)} className="field h-10" />
                    </Field>
                  </ActionForm>
                )}
              </div>
            </li>
          );
        })}
        {!open.length && <li className="text-sm text-muted-foreground">No open work orders. Releasing a wave creates them for kits that are not in the buffer.</li>}
      </ul>

      <Section title="Kit buffer" description="Finished kits waiting for their order.">
        <Grid
          head={["Shelf", "Kit", "Quantity", "Work order", "Customer order", "Held for", "Departure"]}
          empty="The kit buffer is empty."
          rows={buffer.map((b) => {
            const wo = orders.find((o) => o.code === b.lot.lotNo);
            return [b.location.code, b.sku.name, b.quantity, wo?.code ?? b.lot.lotNo, wo?.orderNo ?? "Stock", `${Math.max(0, Math.round((now.getTime() - b.lot.receivedAt.getTime()) / 60_000))} min`, wo ? when(wo.plannedAt) : "–"];
          })}
        />
      </Section>

      <Section title="Completed work orders">
        <Grid
          head={["Work order", "Kit", "Quantity", "Order", "Completed", "State", ""]}
          empty="Nothing completed yet."
          rows={orders.filter((o) => ["DONE", "DISASSEMBLED"].includes(o.status)).map((o) => [
            <CodeLink key="c" href={`/journey?q=${o.code}`}>{o.code}</CodeLink>,
            kit.get(o.kitSkuId)?.name,
            o.quantity,
            o.orderNo ?? "Stock",
            when(o.completedAt),
            words(o.status),
            o.status === "DONE" ? (
              <ActionDialog key="d" op="o.kitDisassemble" data={{ code: o.code }} label="Disassemble" title={`Take ${o.code} apart`} description="Enter what cannot be recovered; the rest returns to stock." submit="Disassemble">
                <Field label="Kits to take apart"><input type="number" name="quantity" min={1} max={o.quantity} defaultValue={1} required className="field" /></Field>
                {parts.filter((p) => p.kitSkuId === o.kitSkuId).map((p) => (
                  <Field key={p.id} label={`${p.component.code} lost`}>
                    <Hidden name="lostSku" value={p.componentId} />
                    <input type="number" name="lostQty" min={0} defaultValue={0} className="field" />
                  </Field>
                ))}
                <Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field>
              </ActionDialog>
            ) : "–",
          ])}
        />
      </Section>
    </>
  );
}
