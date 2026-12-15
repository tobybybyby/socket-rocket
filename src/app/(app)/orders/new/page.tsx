import { NewOrderForm } from "@/components/outbound/new-order";
import { ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { appNow, getDb } from "@/server/db";
import { dayKey } from "@/server/outbound/core";

export const metadata = { title: "New order" };

export default async function NewOrder() {
  const db = await getDb();
  const now = await appNow();
  const [customers, skus] = await Promise.all([
    db.customer.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    db.sku.findMany({ where: { active: true }, orderBy: { code: "asc" }, select: { code: true, name: true, baseUom: true } }),
  ]);
  return (
    <>
      <ModuleHeader module="orders" current="/orders/list" title="New sales order" />
      <Section title="Order" description="The order is confirmed when saved and can then be allocated. Quantities are in the product's base unit.">
        <NewOrderForm customers={customers.map((c) => ({ id: c.id, label: `${c.code} ${c.name}` }))} skus={skus} day={dayKey(new Date(now.getTime() + 86_400_000))} />
      </Section>
    </>
  );
}
