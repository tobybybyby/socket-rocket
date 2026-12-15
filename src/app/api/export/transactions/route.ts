import { toCsv } from "@/domain/csv";
import { formatDateTime, formatTxId } from "@/domain/format";
import { MovementType } from "@/generated/prisma/enums";
import { getDb } from "@/server/db";
import { ledgerFilter, TRANSACTION_INCLUDE } from "@/server/queries";
import { currentUser } from "@/server/session";

/** The whole filtered ledger, not only the page on screen. */
export async function GET(request: Request) {
  if (!(await currentUser())) return new Response("Not signed in", { status: 401 });
  const params = new URL(request.url).searchParams;
  const type = Object.values(MovementType).find((t) => t === params.get("type"));
  const rows = await (await getDb()).inventoryTransaction.findMany({
    where: ledgerFilter(params.get("q") ?? "", type),
    include: TRANSACTION_INCLUDE,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
  });
  const csv = toCsv(
    ["ID", "Time (ICT)", "Type", "SKU", "Lot", "Quantity", "Unit", "Source LPN", "Destination LPN", "From", "To", "Operator", "Reason", "Document", "Data"],
    rows.map((t) => [
      formatTxId(t.id), formatDateTime(t.occurredAt), t.type, t.sku.code, t.lot.lotNo, t.quantity, t.uom,
      t.lpn?.code ?? "", t.toLpn?.code ?? "", t.fromLocation.code, t.toLocation.code, t.operator.name, t.reason ?? "",
      t.referenceId ?? "", t.origin,
    ]),
  );
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="socket-rocket-ledger.csv"' },
  });
}
