import { ForwardLine } from "@/components/outbound/forward-line";
import { ModuleHeader } from "@/components/outbound/parts";
import { appNow, getDb } from "@/server/db";
import { forwardLine } from "@/server/outbound/views";

export const metadata = { title: "Forward picking line" };

export default async function ForwardPickingLine(props: PageProps<"/picking/line">) {
  const { bay, lane } = (await props.searchParams) as { bay?: string; lane?: string };
  const db = await getDb();
  const data = await forwardLine(db, await appNow());
  const c = data.counts;
  return (
    <>
      <ModuleHeader
        module="picking"
        current="/picking/line"
        title="Forward picking line"
        description={`${data.faces.length} pallet faces and ${c.racks} carton-flow racks, 6 lanes per level, 3 levels in use. ${c.theoretical} lanes drawn, ${c.allocated} allocated, ${c.unallocated} unallocated. Fast: ${c.fastSkus} SKUs on ${c.fastLanes} lanes; slow: ${c.slowSkus} SKUs on ${c.slowLanes}. Capacity is a design figure, not measured.`}
      />
      <ForwardLine faces={data.faces} lanes={data.lanes} initialBay={Number(bay) || 1} initialLane={lane ?? null} />
    </>
  );
}
