import { CodeLink, Empty } from "@/components/page-parts";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatNumber } from "@/domain/format";
import type { StockRow } from "@/server/queries";

/** Current stock positions on a detail screen. */
export function StockTable({ rows }: { rows: StockRow[] }) {
  if (rows.length === 0) return <Empty>No stock here now.</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {["SKU", "Lot", "Received", "Location", "LPN", "Status", "Quantity"].map((h) => (
            <TableHead key={h}>{h}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((b) => (
          <TableRow key={b.id}>
            <TableCell>
              <CodeLink href={`/products/${b.sku.code}`}>{b.sku.code}</CodeLink>
            </TableCell>
            <TableCell>
              <CodeLink href={`/lots/${b.lotId}`}>{b.lot.lotNo}</CodeLink>
            </TableCell>
            <TableCell className="whitespace-nowrap">{formatDateTime(b.lot.receivedAt)}</TableCell>
            <TableCell>
              <CodeLink href={`/locations/${b.location.code}`}>{b.location.code}</CodeLink>
            </TableCell>
            <TableCell>{b.lpn ? <CodeLink href={`/lpns/${b.lpn.code}`}>{b.lpn.code}</CodeLink> : "Loose cartons"}</TableCell>
            <TableCell>
              <StatusBadge status={b.status} />
            </TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">
              {formatNumber(b.quantity)} {b.sku.baseUom}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
