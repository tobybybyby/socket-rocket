import { SkuForm } from "@/components/forms";
import { PageHeader, Section } from "@/components/page-parts";
import { can, ROLES } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export default async function NewProductPage() {
  const user = await requireUser();
  const db = await getDb();
  const [suppliers, zones] = await Promise.all([db.supplier.findMany(), db.zone.findMany()]);
  return (
    <>
      <PageHeader title="New product" description="Creates a product record. Stock arrives through receiving, never from this form." />
      <Section title="Product">
        {can(user.role, "master.manage") ? (
          <SkuForm suppliers={suppliers} zones={zones} />
        ) : (
          <p className="text-sm">The {ROLES[user.role]} role cannot create products. Ask the Warehouse Manager or a System Administrator.</p>
        )}
      </Section>
    </>
  );
}
