import type { Metadata } from "next";
import { dong, Tag } from "@/components/control/parts";
import { Grid, when } from "@/components/inbound/parts";
import { ModuleHeader } from "@/components/outbound/parts";
import { CodeLink, Section } from "@/components/page-parts";
import { COUNT_STAGES, variance } from "@/domain/control";
import { getDb } from "@/server/db";
import { countRows } from "@/server/control/views";

export const metadata: Metadata = { title: "Variance Investigation" };

export default async function Variance() {
  const rows = (await countRows(await getDb())).filter((r) => r.off > 0);
  const lines = rows.flatMap((r) => r.count.lines.filter((l) => l.result && l.result !== "MATCH").map((l) => ({ r, l, v: variance(l.systemQty + l.movedQty, l.countedQty!, l.sku.unitCostVnd) })));
  return (
    <div className="space-y-4">
      <ModuleHeader module="control" current="/control/variance" title="Variance Investigation" description="Lines whose count differs from the book. Open the count to recount, investigate or request an adjustment." />
      <Section title={`Differences (${lines.length})`}>
        <Grid
          head={["Count", "Submitted", "Location", "Product", "Expected", "Counted", "Variance", "Value", "Status"]}
          empty="No count has found a difference."
          rows={lines.map(({ r, l, v }) => [
            <CodeLink key="c" href={`/control/counts/${r.count.countNo}`}>{r.count.countNo}</CodeLink>, when(r.count.submittedAt), l.locationCode, l.sku.code, l.systemQty + l.movedQty, l.countedQty,
            `${v.quantity > 0 ? "+" : ""}${v.quantity}`, v.valueVnd === null ? "–" : dong(v.valueVnd), <Tag key="s">{COUNT_STAGES[r.count.stage as keyof typeof COUNT_STAGES]}</Tag>,
          ])}
        />
      </Section>
    </div>
  );
}
