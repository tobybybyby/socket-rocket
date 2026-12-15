import { notFound } from "next/navigation";
import { AuditList } from "@/components/audit-list";
import { DataBadge } from "@/components/data-badge";
import { SkuForm } from "@/components/forms";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { ProductThumb } from "@/components/product-thumb";
import { StockTable } from "@/components/stock-table";
import { ToneBadge } from "@/components/status-badge";
import { TransactionTable } from "@/components/transaction-table";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { replenishmentRule, storageRestrictions } from "@/domain/catalog";
import { formatNumber, formatVnd } from "@/domain/format";
import { toneFor, words } from "@/domain/labels";
import { maxLevelFor } from "@/domain/putaway";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { inventorySnapshot } from "@/server/inventory";
import { HISTORY_LIMIT, skuDetail } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function ProductPage({ params }: PageProps<"/products/[code]">) {
  const user = await requireUser();
  const db = await getDb();
  const detail = await skuDetail(db, decodeURIComponent((await params).code).toUpperCase());
  if (!detail) notFound();
  const { sku, balances, history, total, audit } = detail;
  const [{ summaries }, suppliers, zones] = await Promise.all([inventorySnapshot(db), db.supplier.findMany(), db.zone.findMany()]);
  const s = summaries.find((x) => x.sku.code === sku.code)!;

  const uom = sku.baseUom;
  const qty = (n: number | null) => (n === null ? "Not set" : `${formatNumber(n)} ${uom}`);
  const money = (n: number | null) => (n === null ? "Not set" : formatVnd(n));
  const mm = (n: number | null) => (n === null ? "Not set" : `${n} mm`);
  const palletKg = sku.unitsPerPallet * sku.unitWeightKg;
  const volume = sku.lengthMm && sku.widthMm && sku.heightMm ? (sku.lengthMm * sku.widthMm * sku.heightMm) / 1e6 : null;
  const restrictions = storageRestrictions({
    skuCode: sku.code,
    family: sku.family,
    weightKg: palletKg,
    fragile: sku.fragile,
    maxLevel: maxLevelFor({ skuCode: sku.code, family: sku.family, weightKg: palletKg, fragile: sku.fragile }),
  });
  const zone = zones.find((z) => z.code === sku.preferredZone)?.name ?? "Not set";

  return (
    <>
      <PageHeader title={sku.code} description={sku.name}>
        <ToneBadge tone={toneFor(s.status)}>{s.status}</ToneBadge>
        <ToneBadge tone={sku.active ? "success" : "neutral"}>{sku.active ? "Active" : "Discontinued"}</ToneBadge>
        <ToneBadge tone={sku.verified ? "success" : "warning"}>{sku.verified ? "Verified" : "Unverified data"}</ToneBadge>
        {sku.synthetic && <DataBadge kind="simulated" />}
      </PageHeader>

      {sku.synthetic && (
        <p role="note" className="rounded-md bg-tone-warning px-3 py-2 text-sm text-tone-warning-fg">
          Demonstration record. Barcode, dimensions, prices and stock levels are generated, not manufacturer data.
        </p>
      )}

      <div className="grid gap-3 xl:grid-cols-12">
        <Section title="Identification" className="xl:col-span-8">
          <div className="flex flex-col gap-4 sm:flex-row">
            <Dialog
              title={`${sku.code} image`}
              description="Category illustration. No verified product photograph is available."
              trigger={
                <button type="button" className="self-start" aria-label="Enlarge image">
                  <ProductThumb family={words(sku.family)} large />
                </button>
              }
            >
              <div className="flex justify-center">
                <ProductThumb family={words(sku.family)} large />
              </div>
            </Dialog>
            <div className="min-w-0 flex-1">
              <Facts
                items={[
                  ["SKU code", sku.code],
                  ["Barcode", sku.barcode ?? "Not set"],
                  ["Brand", sku.brand || "Not set"],
                  ["Category", words(sku.family)],
                  ["Subcategory", sku.subcategory || "Not set"],
                  ["Supplier", sku.supplier?.name ?? "Not set"],
                  ["Supplier lead time", sku.supplier?.leadTimeDays ? `${sku.supplier.leadTimeDays} days` : "Not set"],
                  ["Description", sku.description],
                ]}
              />
            </div>
          </div>
        </Section>
        <Section title="Classification" className="xl:col-span-4">
          <Facts
            columns={2}
            items={[
              ["Operational ABC", sku.velocityClass],
              ["Financial ABC", sku.valueClass],
              ["Movement", { A: "Fast moving", B: "Medium moving", C: "Slow moving" }[sku.velocityClass]],
              ["Condition on hand", s.held ? `${formatNumber(s.held)} ${uom} on hold` : "No held stock"],
              ["Picking method", words(sku.pickType)],
              ["Fragile", sku.fragile ? "Yes" : "No"],
            ]}
          />
        </Section>
        <Section title="Physical specifications" className="xl:col-span-6">
          <Facts
            items={[
              ["Length", mm(sku.lengthMm)],
              ["Width", mm(sku.widthMm)],
              ["Height", mm(sku.heightMm)],
              ["Unit weight", `${sku.unitWeightKg} kg`],
              ["Unit volume", volume === null ? "Not set" : `${volume.toFixed(3)} L`],
              ["Unit of measure", uom === "coil" ? "100 m coil" : "Piece"],
              ["Units per carton", qty(sku.unitsPerCarton)],
              ["Cartons per pallet", formatNumber(sku.unitsPerPallet / sku.unitsPerCarton)],
              ["Units per pallet", qty(sku.unitsPerPallet)],
              ["Pallet weight", `${formatNumber(palletKg)} kg`],
            ]}
          />
        </Section>
        <Section title="Inventory parameters" className="xl:col-span-6">
          <Facts
            items={[
              ["Minimum", qty(sku.minQty)],
              ["Maximum", qty(sku.maxQty)],
              ["Safety stock", qty(sku.safetyStockQty)],
              ["Reorder point", qty(sku.reorderPointQty)],
              ["Preferred zone", zone],
              [
                "Pick locations",
                sku.homeLocations.length ? (
                  <span key="h" className="flex flex-wrap gap-2">
                    {sku.homeLocations.map((l) => (
                      <CodeLink key={l.id} href={`/locations/${l.code}`}>
                        {l.code}
                      </CodeLink>
                    ))}
                  </span>
                ) : (
                  "None (picked from reserve)"
                ),
              ],
              ["Storage restrictions", restrictions.join("; ")],
              ["Replenishment rule", replenishmentRule(sku.pickType)],
            ]}
          />
        </Section>
        <Section title="Commercial information" description="Sales velocity and annual value are extrapolated from the last 30 days" className="xl:col-span-12">
          <Facts
            items={[
              ["Unit purchase cost", money(sku.unitCostVnd)],
              ["Selling price", money(sku.sellingPriceVnd)],
              ["Inventory value", money(s.value)],
              ["Annual consumption value", money(s.annualValue)],
              ["Sales velocity", `${formatNumber(s.perDay)} ${uom} per day`],
              ["Days of inventory", s.daysOfInventory === null ? "Not calculable: no shipments" : `${formatNumber(s.daysOfInventory)} days`],
            ]}
          />
        </Section>
      </div>

      <Section
        title="Stock now"
        description={`${formatNumber(s.onHand)} ${uom} on hand · ${formatNumber(s.available)} available · ${formatNumber(s.forward)} in forward picking`}
        actions={<CodeLink href={`/journey?q=${sku.code}`}>Product Journey</CodeLink>}
      >
        <StockTable rows={balances} />
      </Section>

      {can(user.role, "master.manage") && (
        <details className="panel group">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">Edit product</summary>
          <div className="border-t p-4">
            <p className="mb-3 text-xs text-muted-foreground">Changes are logged. Stored pallets are not re-checked against a new weight.</p>
            <SkuForm sku={sku} suppliers={suppliers} zones={zones} />
          </div>
        </details>
      )}

      <Section
        title="Transactions, newest first"
        description={total > HISTORY_LIMIT ? `Latest ${HISTORY_LIMIT} of ${total}.` : undefined}
        actions={
          <Button asChild variant="outline">
            <a href={`/api/export/transactions?q=${encodeURIComponent(sku.code)}`}>Export CSV</a>
          </Button>
        }
      >
        <TransactionTable rows={history} />
      </Section>
      <AuditList entries={audit} />
    </>
  );
}
