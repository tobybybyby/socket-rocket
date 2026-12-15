import type { Metadata } from "next";
import { ActionDialog } from "@/components/inbound/forms";
import { Reason } from "@/components/inbound/visit";
import { Grid, Stat, Stats, SubNav, when, Word } from "@/components/inbound/parts";
import { CodeLink, PageHeader, Section } from "@/components/page-parts";
import { duration, HOLD_STATUS, INBOUND, minutesBetween, refNo } from "@/domain/inbound";
import { words } from "@/domain/labels";
import { can } from "@/domain/rbac";
import { appNow, getDb } from "@/server/db";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Quarantine" };

const ADVICE: Record<string, string> = {
  OPEN: "Reinspect, or confirm defective",
  INVESTIGATING: "Finish the investigation",
  ESCALATED: "Supervisor decision needed",
  REPACK: "Repack, reinspect, release",
  DEFECTIVE: "Move to return-to-vendor",
};

export default async function Quarantine() {
  const user = await requireUser();
  const [db, now] = [await getDb(), await appNow()];
  const [holds, skus, suppliers, inspectors] = await Promise.all([
    db.qualityHold.findMany({ where: { origin: { not: "CUSTOMER_RETURN" } }, orderBy: { openedAt: "desc" }, take: 200 }),
    db.sku.findMany({ select: { code: true, baseUom: true } }),
    db.supplier.findMany(),
    db.user.findMany({ select: { id: true, name: true } }),
  ]);
  const open = holds.filter((h) => !h.closedAt).reverse();
  const closed = holds.filter((h) => h.closedAt);
  const age = (h: (typeof holds)[number]) => minutesBetween(h.openedAt, h.closedAt ?? now)!;
  const limit = INBOUND.holdHours * 60;
  const overdue = open.filter((h) => age(h) > limit).length;
  const decide = can(user.role, "inventory.hold");
  const uom = (code: string) => skus.find((s) => s.code === code)?.baseUom ?? "";

  return (
    <div className="space-y-4">
      <PageHeader title="Quarantine" description={`About 20 m² (4 × 5 m) beside dock I3. Planned here as ${INBOUND.quarantinePositions} pallet positions, an assumption to confirm on site. Held stock is never available.`} />
      <SubNav module="inbound" current="/inbound/quarantine" />
      <Stats>
        <Stat label="Holding units" value={`${open.length} of ${INBOUND.quarantinePositions}`} note={open.length > INBOUND.quarantinePositions ? "Over the planned space" : "Planned positions"} tone={open.length > INBOUND.quarantinePositions ? "danger" : "neutral"} />
        <Stat label={`Held over ${INBOUND.holdHours} hours`} value={overdue} note="Escalate these" tone={overdue ? "danger" : "success"} />
        <Stat label="Oldest hold" value={open.length ? duration(Math.max(...open.map(age))) : "–"} />
      </Stats>

      <Section title={`On hold (${open.length})`}>
        <Grid
          head={["Hold", "Licence plate", "SKU", "Supplier", "Quantity", "Defect", "Condition", "Reason", "Held", "Until escalation", "Inspector", "Status", "Recommended", "Decision"]}
          empty="Nothing is on hold."
          rows={open.map((h) => {
            const left = limit - age(h);
            return [
              <span key="h" className="whitespace-nowrap font-medium">{refNo("QH", h.id)}</span>,
              h.lpnCode ? <CodeLink key="l" href={`/lpns/${h.lpnCode}`}>{h.lpnCode}</CodeLink> : "–",
              h.skuCode,
              suppliers.find((s) => s.id === h.supplierId)?.code ?? "–",
              `${h.quantity} ${uom(h.skuCode)}`,
              h.defectCategory ?? "Not classified",
              words(h.condition),
              h.reason,
              duration(age(h)),
              left > 0 ? <span key="t" className={left < 240 ? "font-semibold text-tone-warning-fg" : ""}>{duration(left)}</span> : <span key="t" className="font-semibold text-tone-danger-fg">Overdue {duration(-left)}</span>,
              inspectors.find((u) => u.id === h.inspectorId)?.name ?? "–",
              <Word key="s">{HOLD_STATUS[h.status as keyof typeof HOLD_STATUS] ?? h.status}</Word>,
              ADVICE[h.status] ?? "–",
              decide ? (
                <ActionDialog key="d" op="resolveHold" data={{ id: h.id }} label="Decide" title={`Decide ${refNo("QH", h.id)}`} description={`${h.quantity} of ${h.skuCode}. Every decision is audited.`} submit="Record decision">
                  <label className="grid gap-1 text-sm">
                    Decision
                    <select name="action" required defaultValue="" className="field">
                      <option value="" disabled>
                        Choose…
                      </option>
                      {h.status !== "DEFECTIVE" && <option value="RELEASE">Release all after reinspection</option>}
                      {h.status !== "DEFECTIVE" && <option value="PARTIAL_RELEASE">Release part</option>}
                      <option value="REPACK">Repacking required</option>
                      <option value="ESCALATE">Continue investigation and escalate</option>
                      <option value="DEFECTIVE">Confirm defective</option>
                      <option value="RTV">Transfer to pending return-to-vendor</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm">
                    Quantity (only for a partial release)
                    <input type="number" name="quantity" min={1} max={h.quantity - 1} className="field" />
                  </label>
                  <Reason label="Reason" />
                </ActionDialog>
              ) : (
                "–"
              ),
            ];
          })}
        />
      </Section>

      <Section title="Closed holds" description="Released stock goes back through put-away. Returns to the vendor are processed in the returns module when it is available.">
        <Grid
          head={["Hold", "SKU", "Opened", "Closed", "Result", "Note"]}
          empty="No hold has been closed."
          rows={closed.slice(0, 30).map((h) => [refNo("QH", h.id), h.skuCode, when(h.openedAt), when(h.closedAt), HOLD_STATUS[h.status as keyof typeof HOLD_STATUS] ?? "Closed", h.disposition ?? "–"])}
        />
      </Section>
    </div>
  );
}
