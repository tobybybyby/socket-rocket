import { DataBadge } from "@/components/data-badge";
import { CodeLink, Empty } from "@/components/page-parts";
import { ToneBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatNumber, formatTxId } from "@/domain/format";
import { words } from "@/domain/labels";
import type { TransactionRow } from "@/server/queries";

const HEADINGS = ["ID", "Time (ICT)", "Type", "SKU / lot", "Quantity", "LPN", "From → To", "Operator", "Reason", "Data"];

export function TransactionTable({ rows }: { rows: TransactionRow[] }) {
  if (rows.length === 0) return <Empty>No transactions.</Empty>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {HEADINGS.map((h) => (
            <TableHead key={h}>{h}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((t) => {
          const lpn = t.lpn ?? t.toLpn;
          return (
            <TableRow key={t.id}>
              <TableCell>
                <CodeLink href={`/transactions/${t.id}`}>{formatTxId(t.id)}</CodeLink>
                {t.reversedBy && <span className="block text-xs text-tone-danger-fg">reversed</span>}
              </TableCell>
              <TableCell className="whitespace-nowrap">{formatDateTime(t.occurredAt)}</TableCell>
              <TableCell>
                <ToneBadge tone={t.type === "REVERSAL" ? "danger" : "neutral"}>{words(t.type)}</ToneBadge>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <CodeLink href={`/products/${t.sku.code}`}>{t.sku.code}</CodeLink>
                <span className="block">
                  <CodeLink href={`/lots/${t.lotId}`}>{t.lot.lotNo}</CodeLink>
                </span>
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {formatNumber(t.quantity)} {t.uom}
              </TableCell>
              <TableCell className="whitespace-nowrap">{lpn ? <CodeLink href={`/lpns/${lpn.code}`}>{lpn.code}</CodeLink> : "–"}</TableCell>
              <TableCell className="whitespace-nowrap">
                <Place location={t.fromLocation} /> → <Place location={t.toLocation} />
              </TableCell>
              <TableCell className="whitespace-nowrap">{t.operator.name}</TableCell>
              <TableCell className="min-w-48 text-xs">{t.reason ?? "–"}</TableCell>
              <TableCell>
                <DataBadge kind={t.origin === "RECORDED" ? "recorded" : "simulated"} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function Place({ location }: { location: { code: string; type: string } }) {
  if (location.type === "VIRTUAL") return <span className="font-mono text-xs">{location.code}</span>;
  return <CodeLink href={`/locations/${location.code}`}>{location.code}</CodeLink>;
}
