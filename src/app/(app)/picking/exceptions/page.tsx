import { ExceptionList } from "@/components/outbound/exception-list";
import { ModuleHeader } from "@/components/outbound/parts";
import { Section } from "@/components/page-parts";
import { getDb } from "@/server/db";

export const metadata = { title: "Picking exceptions" };

export default async function PickingExceptions() {
  const db = await getDb();
  const rows = await db.opsException.findMany({
    where: { kind: { in: ["PICK_SHORTAGE", "PICK_DAMAGE", "SUPERVISOR_REQUEST", "CONVEYOR_FAULT", "ORDER_HELD_BACK"] } },
    orderBy: [{ resolvedAt: "asc" }, { id: "desc" }],
    take: 100,
  });
  return (
    <>
      <ModuleHeader module="picking" current="/picking/exceptions" title="Picking exceptions" description="Shortages, damage, help requests, conveyor stops and orders held back from a wave." />
      <Section title={`Exceptions (${rows.filter((r) => !r.resolvedAt).length} open)`}>
        <ExceptionList rows={rows} />
      </Section>
    </>
  );
}
