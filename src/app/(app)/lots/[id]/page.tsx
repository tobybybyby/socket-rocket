import { notFound } from "next/navigation";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { StockTable } from "@/components/stock-table";
import { TransactionTable } from "@/components/transaction-table";
import { formatDateTime } from "@/domain/format";
import { getDb } from "@/server/db";
import { lotTrace } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function LotPage({ params }: PageProps<"/lots/[id]">) {
  await requireUser();
  const id = Number((await params).id);
  const trace = Number.isInteger(id) && id > 0 ? await lotTrace(await getDb(), id) : null;
  if (!trace) notFound();
  const { lot, balances, history } = trace;

  return (
    <>
      <PageHeader title={`Lot ${lot.lotNo}`} description="A received batch, followed wherever its units went." />
      <Section title="Lot">
        <Facts
          items={[
            ["SKU", <CodeLink key="s" href={`/products/${lot.sku.code}`}>{lot.sku.code}</CodeLink>],
            ["Description", lot.sku.description],
            ["Received (FIFO date)", formatDateTime(lot.receivedAt)],
          ]}
        />
      </Section>
      <Section title="Where it is now">
        <StockTable rows={balances} />
      </Section>
      <Section title="History, oldest first">
        <TransactionTable rows={history} />
      </Section>
    </>
  );
}
