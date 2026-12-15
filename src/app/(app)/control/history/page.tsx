import type { Metadata } from "next";
import { Tag } from "@/components/control/parts";
import { ActionDialog } from "@/components/inbound/forms";
import { Grid, when } from "@/components/inbound/parts";
import { Field, ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { ADJUSTMENT_STATUS, ADJUSTMENT_TYPES } from "@/domain/control";
import { can } from "@/domain/rbac";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/session";
import { skuMap } from "@/server/control/views";

export const metadata: Metadata = { title: "Adjustment History" };

export default async function History() {
  const user = await requireUser();
  const db = await getDb();
  const [list, skus, users] = await Promise.all([db.inventoryAdjustment.findMany({ orderBy: { id: "desc" }, take: 200 }), skuMap(db), db.user.findMany()]);
  const who = (id: number | null) => users.find((u) => u.id === id)?.name ?? "–";
  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/history" title="Adjustment History" description="Posted entries are never edited. A mistake is undone with a reversal that stays in the ledger." />
      <Section title={`Adjustments (${list.length})`}>
        <Grid
          head={["Adjustment", "Type", "Product", "Location", "Before", "After", "Reason", "Requester", "Approver", "Posted", "Ledger", "Status", ""]}
          empty="No adjustment has been requested."
          rows={list.map((a) => [
            a.code, ADJUSTMENT_TYPES[a.type as keyof typeof ADJUSTMENT_TYPES], skus.get(a.skuId)?.code, a.locationCode, a.previousQty, a.newQty, a.rejectedReason ? `${a.reason} (rejected: ${a.rejectedReason})` : a.reason,
            who(a.requestedById), who(a.approvedById), when(a.postedAt),
            a.transactionIds ? <CodeLink key="t" href={`/transactions?q=${a.code}`}>{`#${a.transactionIds.replaceAll(",", ", #")}`}</CodeLink> : "–",
            <Tag key="s">{ADJUSTMENT_STATUS[a.status as keyof typeof ADJUSTMENT_STATUS]}</Tag>,
            a.status === "POSTED" && can(user.role, "inventory.reverse") ? (
              <ActionDialog key="r" op="c.reverseAdjustment" data={{ code: a.code }} label="Reverse" submit="Post reversal"><Field label="Reason"><input name="reason" required minLength={5} className="field" /></Field></ActionDialog>
            ) : "",
          ])}
        />
      </Section>
    </div>
  );
}
