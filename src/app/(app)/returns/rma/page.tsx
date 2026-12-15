import type { Metadata } from "next";
import { dong, Tag } from "@/components/control/parts";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { CLAIM_STATUS } from "@/domain/control";
import { getDb } from "@/server/db";
import { claimValue } from "@/server/control/claims";

export const metadata: Metadata = { title: "RMA Management" };

export default async function Claims() {
  const db = await getDb();
  const [claims, suppliers] = await Promise.all([db.supplierClaim.findMany({ include: { lines: true, settlements: true }, orderBy: { id: "desc" } }), db.supplier.findMany()]);
  return (
    <div className="space-y-4">
      <ModuleHeader module="returns" current="/returns/rma" title="RMA Management" description="Supplier return authorisations. A claim is opened as a draft when a supplier defect is confirmed; nothing is sent to a supplier by this system." />
      <Section title={`Supplier claims (${claims.length})`}>
        <Grid
          head={["Claim", "Supplier", "Supplier RMA", "Status", "Units", "Claimed", "Approved", "Recovered", "Outstanding", "Submitted", "Closed"]}
          empty="No claim yet. Confirm a supplier defect in Return Inspection to open one."
          rows={claims.map((c) => {
            const value = claimValue(c.lines);
            const recovered = c.settlements.reduce((n, s) => n + s.amountVnd, 0);
            return [
              <CodeLink key="c" href={`/returns/rma/${c.code}`}>{c.code}</CodeLink>, suppliers.find((s) => s.id === c.supplierId)?.name, c.supplierRef ?? "–",
              <Tag key="s">{CLAIM_STATUS[c.status as keyof typeof CLAIM_STATUS]}</Tag>, c.lines.reduce((n, l) => n + l.quantity, 0),
              dong(value.claimed), dong(value.approved), dong(recovered), dong(Math.max(0, value.approved - recovered)), when(c.submittedAt), when(c.closedAt),
            ];
          })}
        />
      </Section>
    </div>
  );
}
