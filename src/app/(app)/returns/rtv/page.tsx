import type { Metadata } from "next";
import { dong, Meter, num, Tag } from "@/components/control/parts";
import { ActionDialog, ActionForm, PhotoField, ScanField } from "@/components/inbound/forms";
import { Grid, Stat, Stats, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Empty, Section } from "@/components/page-parts";
import { DEFECT_SOURCES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { rtvArea } from "@/server/control/rtv";
import { skuMap } from "@/server/control/views";

export const metadata: Metadata = { title: "Return to Vendor" };

export default async function Rtv() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [area, items, collections, suppliers, claims, skus] = await Promise.all([
    rtvArea(db, now),
    db.rtvItem.findMany({ orderBy: { id: "desc" } }),
    db.rtvCollection.findMany({ orderBy: { id: "desc" } }),
    db.supplier.findMany(),
    db.supplierClaim.findMany(),
    skuMap(db),
  ]);
  const manage = can(user.role, "rtv.manage");
  const move = manage || can(user.role, "quarantine.decide");
  const name = (id: number) => suppliers.find((s) => s.id === id)?.name ?? "–";
  const claim = (id: number | null) => claims.find((c) => c.id === id);
  const waiting = items.filter((i) => i.status === "AWAITING_TRANSFER");
  const held = area.groups.filter((g) => g.items.length);

  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/rtv" title="Return to Vendor" description="Left annex, 90 m². Goods here are still warehouse stock and can never be allocated. Areas are estimates at 2.4 m² a pallet equivalent.">
        {move && <ActionForm op="c.requestCollections" label="Request due collections" variant="outline" />}
      </ModuleHeader>
      <Stats>
        <Stat label="Area used" value={`${num(area.utilisationPct, 1)}%`} note={`${num(area.usedM2, 2)} of ${area.areaM2} m²; warning at ${area.warnPct}%`} tone={area.utilisationPct >= area.warnPct ? "warning" : "success"} />
        <Stat label="Area remaining" value={num(area.freeM2, 1)} unit="m²" note={`About ${area.plan.capacityPallets} pallet equivalents in total (planning)`} />
        <Stat label="Awaiting transfer" value={waiting.length} unit="tasks" />
        <Stat label="Open collections" value={collections.filter((c) => !["DISPATCHED", "CANCELLED"].includes(c.status)).length} />
      </Stats>

      <Section title="The annex by supplier" description="Block width follows the estimated floor area. Collection is due after 30 days, or earlier at one full pallet.">
        <div className="flex min-h-36 flex-wrap items-stretch gap-2 rounded-lg border-2 border-navy/40 bg-muted/40 p-3" role="img" aria-label={`Vendor return area ${num(area.utilisationPct, 1)} percent used`}>
          {held.map((g) => (
            <div key={g.supplier.id} className="panel min-w-52 p-2 text-xs" style={{ flexGrow: Math.max(1, g.occupiedM2), flexBasis: `${Math.max(12, (g.occupiedM2 / area.areaM2) * 100)}%` }}>
              <p className="text-sm font-semibold">{g.supplier.name}</p>
              <p>{g.fullPallets} full pallet equivalents + {num(g.partialPct)}% of another · {g.pallets} handling unit(s)</p>
              <p>{num(g.occupiedM2, 2)} m² · {dong(g.valueVnd)}</p>
              <p>Oldest {g.oldestDays} d · next collection {g.collection ? when(g.collection.plannedAt) : when(g.dueDate)}</p>
              <p>{g.pendingClaims} open claim(s) · {g.ready ? "Consolidated, ready" : "Not consolidated"}</p>
              <div className="mt-1 flex gap-1">
                {move && !g.ready && <ActionForm op="c.consolidate" data={{ supplierId: g.supplier.id }} label="Consolidate" variant="outline" />}
                {manage && !g.collection && <ActionForm op="c.requestCollections" data={{ supplierId: g.supplier.id }} label="Request collection" variant="outline" />}
              </div>
            </div>
          ))}
          <div className="grid min-w-32 flex-1 place-items-center rounded-md border border-dashed text-xs text-muted-foreground" style={{ flexGrow: area.freeM2, flexBasis: `${(area.freeM2 / area.areaM2) * 40}%` }}>
            {num(area.freeM2, 1)} m² free
          </div>
        </div>
        <div className="mt-3"><Meter label="Floor area" value={area.usedM2} max={area.areaM2} mark={(area.areaM2 * area.warnPct) / 100} text={`${num(area.utilisationPct, 1)}%`} tone={area.utilisationPct >= area.warnPct ? "warning" : "info"} /></div>
      </Section>

      <Section title={`Transfer tasks (${waiting.length})`} description="Scan the source unit and confirm the destination cell.">
        {waiting.length ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {waiting.map((i) => (
              <div key={i.id} className="panel p-3 text-sm">
                <p className="font-semibold">{i.code} · {skus.get(i.skuId)?.code} × {i.quantity}</p>
                <p className="text-xs text-muted-foreground">{name(i.supplierId)} · {i.reason}</p>
                {move && (
                  <ActionForm op="c.rtvTransfer" data={{ itemId: i.id }} label="Confirm transfer" className="mt-2 grid gap-2">
                    <ScanField label="Scan handling unit" expected={i.lpnCode} />
                    <Field label="Destination"><input name="destination" required defaultValue="RTV-01" className="field font-mono" /></Field>
                  </ActionForm>
                )}
              </div>
            ))}
          </div>
        ) : <Empty>No transfer is waiting.</Empty>}
      </Section>

      <Section title="Collections" description="RTV cell → annex door → staging lane L1 → dock O1 → supplier vehicle, outside the loading waves.">
        {collections.length ? (
          <div className="space-y-3">
            {collections.slice(0, 10).map((c) => {
              const own = items.filter((i) => i.collectionId === c.id);
              const total = own.reduce((n, i) => n + i.quantity, 0);
              const next = own.find((i) => i.status === "CONSOLIDATED");
              return (
                <div key={c.id} className="panel p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2"><span className="font-semibold">{c.code}</span> {name(c.supplierId)} <Tag tone={c.status === "DISPATCHED" ? "success" : c.status === "CANCELLED" ? "neutral" : "info"}>{c.status.toLowerCase()}</Tag>
                    <span className="text-xs text-muted-foreground">{c.trigger.replaceAll("_", " ").toLowerCase()} · planned {when(c.plannedAt)} · {own.length} item(s), {total} units{c.vehiclePlate ? ` · ${c.vehiclePlate}` : ""}{c.documentRef ? ` · ${c.documentRef}` : ""}{c.sealNo ? ` · seal ${c.sealNo}` : ""}</span></p>
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    {manage && c.status === "REQUESTED" && <ActionForm op="c.confirmCollection" data={{ collection: c.code }} label="Supplier confirmed"><Field label="Vehicle plate"><input name="plate" required className="field" /></Field></ActionForm>}
                    {manage && c.status === "CONFIRMED" && next && <ActionForm op="c.stageCollection" data={{ collection: c.code }} label="Stage at L1"><ScanField label="Scan supplier pallet" expected={next.lpnCode} /></ActionForm>}
                    {c.status === "CONFIRMED" && !next && <p className="mt-2 text-xs text-muted-foreground">Consolidate this supplier’s goods on the annex card above, then stage them at L1.</p>}
                    {manage && c.status === "STAGED" && (
                      <ActionForm op="c.loadCollection" data={{ collection: c.code }} label="Confirm loading at O1">
                        <Field label="Quantity counted"><input name="counted" type="number" required className="field w-28" /></Field>
                        <Field label="Collection note"><input name="documentRef" required className="field w-36" /></Field>
                        <PhotoField />
                      </ActionForm>
                    )}
                    {can(user.role, "inventory.return") && c.status === "DOCUMENTED" && <ActionForm op="c.dispatchCollection" data={{ collection: c.code }} label="Authorise dispatch"><Field label="Seal or signature"><input name="sealNo" required className="field" /></Field></ActionForm>}
                    {manage && ["REQUESTED", "CONFIRMED"].includes(c.status) && (
                      <ActionDialog op="c.cancelCollection" data={{ collection: c.code }} label="Cancel" submit="Cancel collection"><Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field></ActionDialog>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : <Empty>No collection has been requested.</Empty>}
      </Section>

      <Section title="Vendor-return register">
        <Grid
          head={["Item", "Supplier", "Product", "Lot", "Quantity", "Unit", "Status", "Origin of defect", "Source", "Claim", "Transferred", "Value"]}
          empty="No goods are registered for a vendor."
          rows={items.slice(0, 100).map((i) => [
            i.code, name(i.supplierId), skus.get(i.skuId)?.code, `Lot ${i.lotId}`, i.quantity, <CodeLink key="l" href={`/lpns/${i.lpnCode}`}>{i.lpnCode}</CodeLink>,
            i.status.replaceAll("_", " ").toLowerCase(), DEFECT_SOURCES[i.defectSource as keyof typeof DEFECT_SOURCES] ?? i.defectSource, i.sourceRef ?? "–",
            claim(i.claimId) ? <CodeLink key="c" href={`/returns/rma/${claim(i.claimId)!.code}`}>{claim(i.claimId)!.code}</CodeLink> : "–",
            when(i.transferredAt), dong(i.quantity * i.unitCostVnd),
          ])}
        />
      </Section>
    </div>
  );
}
