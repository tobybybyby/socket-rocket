import Link from "next/link";
import { DataBadge } from "@/components/data-badge";
import { DataGrid, type GridColumn, type GridRow } from "@/components/data-grid";
import { PageHeader, Section } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { words } from "@/domain/labels";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { inventorySnapshot, VELOCITY_DAYS } from "@/server/inventory";
import { requireUser } from "@/server/session";

const COLUMNS: GridColumn[] = [
  { key: "family", label: "Image", type: "thumb" },
  { key: "code", label: "SKU", type: "link" },
  { key: "name", label: "Product name" },
  { key: "category", label: "Category", filter: true },
  { key: "brand", label: "Brand", filter: true },
  { key: "subcategory", label: "Subcategory", hidden: true },
  { key: "operational", label: "Operational ABC", filter: true },
  { key: "financial", label: "Financial ABC" },
  { key: "movement", label: "Movement", filter: true },
  { key: "onHand", label: "On hand", type: "number" },
  { key: "uom", label: "Unit" },
  { key: "perDay", label: "Shipped per day", type: "number" },
  { key: "annual", label: "Annual consumption value", type: "money", hidden: true },
  { key: "cost", label: "Unit cost", type: "money" },
  { key: "value", label: "Inventory value", type: "money" },
  { key: "supplier", label: "Supplier", hidden: true },
  { key: "state", label: "Lifecycle", type: "badge", filter: true },
  { key: "data", label: "Data", type: "badge", filter: true },
];
const MOVEMENT = { A: "Fast", B: "Medium", C: "Slow" };

export default async function ProductsPage() {
  const user = await requireUser();
  const { summaries } = await inventorySnapshot(await getDb());
  const rows: GridRow[] = summaries.map((s) => ({
    id: s.sku.code,
    href: `/products/${s.sku.code}`,
    family: words(s.sku.family),
    code: s.sku.code,
    name: s.sku.name,
    category: words(s.sku.family),
    brand: s.sku.brand,
    subcategory: s.sku.subcategory,
    operational: s.sku.velocityClass,
    financial: s.sku.valueClass,
    movement: MOVEMENT[s.sku.velocityClass],
    onHand: s.onHand,
    uom: s.sku.baseUom,
    perDay: Math.round(s.perDay * 10) / 10,
    annual: s.annualValue,
    cost: s.sku.unitCostVnd,
    value: s.value,
    supplier: s.sku.supplier?.name ?? "",
    state: s.sku.active ? "Active" : "Discontinued",
    data: s.sku.verified ? "Verified" : s.sku.synthetic ? "Synthetic" : "Unverified",
  }));

  return (
    <>
      <PageHeader
        title="SKU Intelligence"
        description={`${rows.length} products. Codes, names, pack sizes and weights come from the team's model; brand ranges from the sources; prices, dimensions and stock levels are generated. Velocity uses the last ${VELOCITY_DAYS} days of shipments.`}
      >
        <DataBadge kind="simulated" />
        {can(user.role, "master.manage") && (
          <Button asChild size="lg">
            <Link href="/products/new">New product</Link>
          </Button>
        )}
      </PageHeader>
      <Section title="Product master">
        <DataGrid name="products" rows={rows} columns={COLUMNS} searchLabel="Search SKU, name or supplier" />
      </Section>
    </>
  );
}
