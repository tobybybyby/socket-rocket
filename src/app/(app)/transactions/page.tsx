import Link from "next/link";
import { PageHeader, Section } from "@/components/page-parts";
import { TransactionTable } from "@/components/transaction-table";
import { Button } from "@/components/ui/button";
import { MovementType } from "@/generated/prisma/enums";
import { words } from "@/domain/labels";
import { getDb } from "@/server/db";
import { ledgerPage } from "@/server/queries";
import { requireUser } from "@/server/session";

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function TransactionsPage({ searchParams }: PageProps<"/transactions">) {
  await requireUser();
  const params = await searchParams;
  const q = one(params.q);
  const type = Object.values(MovementType).find((t) => t === one(params.type));
  const { rows, total, pages, page } = await ledgerPage(await getDb(), q, type, Number(one(params.page)) || 1);
  const href = (n: number) => `/transactions?${new URLSearchParams({ ...(q && { q }), ...(type && { type }), page: String(n) })}`;

  return (
    <>
      <PageHeader title="Movement ledger" description="Every inventory movement, newest first. Open a transaction to see its detail or reverse it.">
        <Button asChild variant="outline" size="lg">
          <a href={`/api/export/transactions?${new URLSearchParams({ ...(q && { q }), ...(type && { type }) })}`}>Export CSV</a>
        </Button>
      </PageHeader>
      <Section title="Inventory ledger">
        <form className="mb-3 flex flex-wrap items-end gap-3">
          <label className="grid min-w-52 flex-1 gap-1 text-xs text-muted-foreground">
            Search SKU, LPN, lot, location, operator or TX number
            <input name="q" type="search" defaultValue={q} className="field" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Type
            <select name="type" defaultValue={type ?? ""} className="field">
              <option value="">All</option>
              {Object.values(MovementType).map((t) => (
                <option key={t} value={t}>
                  {words(t)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" className="h-10">
            Apply
          </Button>
        </form>
        <TransactionTable rows={rows} />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p role="status" className="text-muted-foreground">
            {total.toLocaleString("en-US")} transactions · page {page} of {pages}
          </p>
          <div className="flex gap-2">
            {page > 1 && (
              <Button asChild variant="outline">
                <Link href={href(page - 1)}>Newer</Link>
              </Button>
            )}
            {page < pages && (
              <Button asChild variant="outline">
                <Link href={href(page + 1)}>Older</Link>
              </Button>
            )}
          </div>
        </div>
      </Section>
    </>
  );
}
