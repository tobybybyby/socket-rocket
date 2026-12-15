import { JourneyCases } from "@/components/control/summaries";
import { Grid, when } from "@/components/inbound/parts";
import { DataBadge } from "@/components/data-badge";
import { CodeLink, Empty, Facts, PageHeader, Section } from "@/components/page-parts";
import { Timeline, type TimelineEvent } from "@/components/timeline";
import { Place } from "@/components/transaction-table";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatNumber, formatTxId } from "@/domain/format";
import { words, type Tone } from "@/domain/labels";
import { getDb } from "@/server/db";
import { journey, JOURNEY_LIMIT, type Journey } from "@/server/journey";
import { requireUser } from "@/server/session";

const ACTIVITY: Record<string, [string, Tone]> = {
  RECEIPT: ["Receiving", "info"], PUTAWAY: ["Put-away", "success"], TRANSFER: ["Transfer", "neutral"],
  REPLENISHMENT: ["Replenishment", "info"], PICK: ["Picking confirmed", "info"], PACK: ["Packing", "special"],
  STAGE: ["Outbound staging", "info"], LOAD: ["Loading", "info"], SHIP: ["Dispatch", "success"],
  CUSTOMER_RETURN: ["Customer return", "special"], SUPPLIER_RETURN: ["Return to vendor", "special"],
  STATUS_CHANGE: ["Status change", "warning"], ADJUSTMENT: ["Adjustment", "warning"], REVERSAL: ["Correction", "danger"],
};

const duration = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`);

function toEvent(t: Journey["events"][number]): TimelineEvent {
  const [activity, tone] = ACTIVITY[t.type];
  const title = t.type === "STATUS_CHANGE" && t.toStatus === "HOLD" ? "Quarantine" : activity;
  const lpn = t.toLpn ?? t.lpn;
  const details: [string, React.ReactNode][] = [
    ["Event", <CodeLink key="id" href={`/transactions/${t.id}`}>{formatTxId(t.id)}</CodeLink>],
    ["From", <Place key="f" location={t.fromLocation} />],
    ["To", <Place key="t" location={t.toLocation} />],
    ["Quantity", `${formatNumber(t.quantity)} ${t.uom}`],
    ["Lot", <CodeLink key="l" href={`/lots/${t.lotId}`}>{t.lot.lotNo}</CodeLink>],
  ];
  if (lpn) details.push(["LPN", <CodeLink key="p" href={`/lpns/${lpn.code}`}>{lpn.code}</CodeLink>]);
  if (t.lpn && !t.toLpn && t.toLocation.type !== "VIRTUAL") details.push(["Genealogy", "Cartons split from the pallet"]);
  details.push(["Employee", t.operator.name], ["Equipment", "Not recorded"]);
  if (t.referenceId) details.push(["Document", t.referenceId]);
  if (t.sincePreviousMin !== null) details.push(["Since previous step", duration(t.sincePreviousMin)]);
  details.push(["Condition after", t.toStatus ? words(t.toStatus) : "Left the warehouse"]);
  if (t.reason) details.push(["Reason", t.reason]);
  if (t.reversedBy) details.push(["Note", `Undone by ${formatTxId(t.reversedBy.id)}`]);
  return { id: String(t.id), time: formatDateTime(t.occurredAt), title, tone, details };
}

export default async function JourneyPage({ searchParams }: PageProps<"/journey">) {
  await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  const db = await getDb();
  const [result, skus] = await Promise.all([journey(db, q), db.sku.findMany({ select: { code: true, name: true }, orderBy: { code: "asc" } })]);
  const lots = result?.lots.slice(0, 40) ?? [];
  const lpns = result?.lpns.slice(0, 40) ?? [];

  return (
    <>
      <PageHeader title="Product Journey" description="Follow a product, pallet, lot or shipment from supplier to where it is now.">
        <DataBadge kind="simulated" />
      </PageHeader>
      <Section title="Find" description="Scan or type an LPN, lot number, SKU, ASN, shipment or TX number">
        <form className="flex max-w-xl gap-2">
          <label htmlFor="q" className="sr-only">
            Code to follow
          </label>
          <input id="q" name="q" key={q} defaultValue={q} list="skus" autoFocus={!q} required autoComplete="off" autoCapitalize="characters" className="field h-11 min-w-0 flex-1 text-base" />
          <datalist id="skus">
            {skus.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </datalist>
          <Button type="submit" className="h-11 px-5">
            Follow
          </Button>
        </form>
      </Section>

      {q && !result && (
        <Section title="No match">
          <Empty>Nothing is recorded under “{q}”. Orders appear once stock is reserved for them.</Empty>
        </Section>
      )}

      {result && <JourneyCases db={db} lpns={result.lpns.slice(0, 40).map((l) => l.code)} skuCode={result.sku?.code} />}

      {result && (
        <>
          <Section title={`${result.kind} ${result.code}`} description={result.sku ? result.sku.name : "Several products"}>
            <Facts
              items={[
                ["Product", result.sku ? <CodeLink key="s" href={`/products/${result.sku.code}`}>{result.sku.code}</CodeLink> : "Several"],
                ...(result.totals
                  ? ([
                      ["Received", `${formatNumber(result.totals.received)} ${result.totals.uom}`],
                      ["Dispatched", `${formatNumber(result.totals.dispatched)} ${result.totals.uom}`],
                      ["On hand now", `${formatNumber(result.totals.onHand)} ${result.totals.uom}`],
                      ["Of which loose cartons", `${formatNumber(result.totals.looseUnits)} ${result.totals.uom}`],
                    ] as [string, React.ReactNode][])
                  : []),
                [
                  `Lots (${result.lots.length})`,
                  <span key="lots" className="flex flex-wrap gap-2">
                    {lots.map((l) => (
                      <CodeLink key={l.id} href={`/journey?q=${l.lotNo}`}>
                        {l.lotNo}
                      </CodeLink>
                    ))}
                  </span>,
                ],
                [
                  `Licence plates (${result.lpns.length})`,
                  <span key="lpns" className="flex flex-wrap gap-2">
                    {lpns.map((l) => (
                      <CodeLink key={l.code} href={`/journey?q=${l.code}`}>
                        {l.code}
                      </CodeLink>
                    ))}
                  </span>,
                ],
                ...(result.kind === "LPN" && result.lpns.some((l) => l.code === result.code)
                  ? ([["LPN generated", formatDateTime(result.lpns.find((l) => l.code === result.code)!.createdAt)]] as [string, React.ReactNode][])
                  : []),
                ["Documents", result.documents.slice(0, 8).join(", ") || "None"],
              ]}
            />
          </Section>
          {result.outbound.length > 0 && (
            <Section title={`Customer orders (${result.outbound.length})`} description="Allocation, dispatch and proof of delivery of goods from these lots.">
              <Grid
                head={["Order", "Customer", "Quantity", "Allocated", "Shipment", "Dispatched", "Delivered", "Received by"]}
                empty=""
                rows={result.outbound.map((o) => [<CodeLink key="o" href={`/orders/${o.orderNo}`}>{o.orderNo}</CodeLink>, o.customer, o.quantity, when(o.allocatedAt), o.shipmentNo ?? "–", when(o.dispatchedAt), when(o.deliveredAt), o.recipient ?? "–"])}
              />
            </Section>
          )}
          <Section
            title="Timeline, oldest first"
            description={result.total > JOURNEY_LIMIT ? `Latest ${JOURNEY_LIMIT} of ${result.total} events. Open a lot or LPN for its full history.` : `${result.total} events`}
          >
            <Timeline events={result.events.map(toEvent)} />
          </Section>
        </>
      )}
    </>
  );
}
