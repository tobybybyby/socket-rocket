import { notFound } from "next/navigation";
import { CodeLink, Facts, PageHeader, Section } from "@/components/page-parts";
import { StockTable } from "@/components/stock-table";
import { TransactionTable } from "@/components/transaction-table";
import { formatDateTime } from "@/domain/format";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { lpnTrace } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function LpnPage({ params }: PageProps<"/lpns/[code]">) {
  await requireUser();
  const db = await getDb();
  const trace = await lpnTrace(db, decodeURIComponent((await params).code).toUpperCase());
  if (!trace) notFound();
  const { lpn, balances, history } = trace;
  // Plates created at receiving have an inbound record with the printable label.
  const inbound = await db.inboundPallet.findFirst({ where: { OR: [{ lpnCode: lpn.code }, { code: lpn.code }] } });
  const lots = [...new Map(history.map((t) => [t.lotId, t.lot.lotNo]))];

  return (
    <>
      <PageHeader title={lpn.code} description="Licence plate: where it is now and everything that happened to it.">
        {inbound && <CodeLink href={`/inbound/pallet/${inbound.code}`}>Label preview and receiving record</CodeLink>}
      </PageHeader>
      <Section title="Licence plate">
        <Facts
          items={[
            ["Type", words(lpn.type)],
            ["Created", formatDateTime(lpn.createdAt)],
            [
              "Lots carried",
              <span key="lots" className="flex flex-wrap gap-2">
                {lots.map(([id, lotNo]) => (
                  <CodeLink key={id} href={`/lots/${id}`}>
                    {lotNo}
                  </CodeLink>
                ))}
              </span>,
            ],
          ]}
        />
      </Section>
      <Section title="Stock on this plate now">
        <StockTable rows={balances} />
      </Section>
      <Section
        title="History, oldest first"
        description="Cartons moved into lanes leave the plate. Open the lot to follow them further."
      >
        <TransactionTable rows={history} />
      </Section>
    </>
  );
}
