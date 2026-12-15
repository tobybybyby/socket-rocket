"use client";

/**
 * The application's table: search, sort, multi-value filters, column choice, pages, selection,
 * CSV export and a detail drawer. Pages pass plain rows and column descriptions.
 */
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Columns3, Download, Filter, MoreHorizontal, RotateCcw, Search, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Facts } from "@/components/page-parts";
import { ProductThumb } from "@/components/product-thumb";
import { ToneBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, Menu, MenuCheck, MenuItem } from "@/components/ui/overlay";
import { toCsv } from "@/domain/csv";
import { formatNumber, formatVnd } from "@/domain/format";
import { toneFor } from "@/domain/labels";
import { cn } from "@/lib/utils";

export interface GridColumn {
  key: string;
  label: string;
  type?: "text" | "number" | "money" | "badge" | "link" | "thumb";
  /** For links: the row property holding the target. */
  hrefKey?: string;
  filter?: boolean;
  /** Available in the column menu and the drawer, but not shown at first. */
  hidden?: boolean;
}

export type GridRow = Record<string, string | number | null | undefined> & { id: string };

interface Props {
  rows: GridRow[];
  columns: GridColumn[];
  /** Used for the export file name and the drawer title. */
  name: string;
  searchLabel?: string;
  empty?: string;
  /** Filters applied when the list opens, for example from a link. */
  initial?: Record<string, string[]>;
}

const value = (column: GridColumn, row: GridRow) => {
  const v = row[column.key];
  if (v === null || v === undefined || v === "") return "–";
  if (column.type === "number") return formatNumber(Number(v));
  if (column.type === "money") return formatVnd(Number(v));
  return String(v);
};

function Cell({ column, row }: { column: GridColumn; row: GridRow }) {
  const text = value(column, row);
  if (column.type === "thumb") return <ProductThumb family={String(row[column.key])} />;
  if (column.type === "badge") return text === "–" ? "–" : <ToneBadge tone={toneFor(text)}>{text}</ToneBadge>;
  if (column.type === "link") {
    const href = row[column.hrefKey ?? "href"];
    return href ? (
      <Link href={String(href)} onClick={(e) => e.stopPropagation()} className="font-medium whitespace-nowrap text-primary hover:underline">
        {text}
      </Link>
    ) : (
      <span className="text-muted-foreground">{text}</span>
    );
  }
  const numeric = column.type === "number" || column.type === "money";
  return <span className={cn(numeric && "block text-right", "whitespace-nowrap")}>{text}</span>;
}

export function DataGrid({ rows, columns, name, searchLabel = "Search", empty = "No records.", initial = {} }: Props) {
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [filters, setFilters] = useState<ColumnFiltersState>(() => Object.entries(initial).map(([id, value]) => ({ id, value })));
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [visibility, setVisibility] = useState<VisibilityState>(
    Object.fromEntries(columns.filter((c) => c.hidden).map((c) => [c.key, false])),
  );
  const [open, setOpen] = useState<GridRow | null>(null);

  const defs: ColumnDef<GridRow>[] = columns.map((c) => ({
    id: c.key,
    accessorFn: (row) => row[c.key] ?? "",
    header: c.label,
    sortingFn: c.type === "number" || c.type === "money" ? "basic" : "alphanumeric",
    filterFn: (row, id, chosen: string[]) => chosen.includes(String(row.getValue(id))),
    cell: ({ row }) => <Cell column={c} row={row.original} />,
  }));

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table manages its own state.
  const table = useReactTable({
    data: rows,
    columns: defs,
    getRowId: (row) => row.id,
    state: { globalFilter: search, sorting, columnFilters: filters, rowSelection: selection, columnVisibility: visibility },
    onGlobalFilterChange: setSearch,
    onSortingChange: setSorting,
    onColumnFiltersChange: setFilters,
    onRowSelectionChange: setSelection,
    onColumnVisibilityChange: setVisibility,
    globalFilterFn: "includesString",
    // Keep the reader's page when data is refreshed behind the drawer.
    autoResetPageIndex: false,
    initialState: { pagination: { pageSize: 25 } },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const filtered = table.getFilteredRowModel().rows;
  const selected = table.getSelectedRowModel().rows;
  const { pageIndex, pageSize } = table.getState().pagination;
  const pages = Math.max(1, table.getPageCount());
  const active = filters.flatMap((f) => (f.value as string[]).map((v) => ({ id: f.id, v })));
  const labelOf = (id: string) => columns.find((c) => c.key === id)!.label;
  const toFirst = () => table.setPageIndex(0);

  function toggle(id: string, v: string) {
    const column = table.getColumn(id)!;
    const current = (column.getFilterValue() as string[] | undefined) ?? [];
    const next = current.includes(v) ? current.filter((x) => x !== v) : [...current, v];
    column.setFilterValue(next.length ? next : undefined);
    toFirst();
  }

  function exportCsv() {
    const shown = columns.filter((c) => c.type !== "thumb");
    const source = selected.length ? selected : table.getPrePaginationRowModel().rows;
    const csv = toCsv(
      shown.map((c) => c.label),
      source.map((r) => shown.map((c) => r.original[c.key] ?? "")),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `socket-rocket-${name}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-44 flex-1">
          <span className="sr-only">{searchLabel}</span>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <input
            type="search"
            placeholder={searchLabel}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              toFirst();
            }}
            className="field w-full pl-8"
          />
        </label>
        {columns
          .filter((c) => c.filter)
          .map((c) => {
            const options = [...new Set(rows.map((r) => String(r[c.key] ?? "")).filter(Boolean))].sort();
            const chosen = (table.getColumn(c.key)!.getFilterValue() as string[] | undefined) ?? [];
            return (
              <Menu
                key={c.key}
                align="start"
                trigger={
                  <Button variant="outline" size="lg" className="bg-card">
                    <Filter aria-hidden />
                    {c.label}
                    {chosen.length > 0 && <span className="rounded bg-tone-info px-1 text-tone-info-fg">{chosen.length}</span>}
                  </Button>
                }
              >
                {options.map((o) => (
                  <MenuCheck key={o} checked={chosen.includes(o)} onChange={() => toggle(c.key, o)}>
                    {o}
                  </MenuCheck>
                ))}
              </Menu>
            );
          })}
        <Menu
          trigger={
            <Button variant="outline" size="lg" className="bg-card">
              <Columns3 aria-hidden />
              Columns
            </Button>
          }
        >
          {table.getAllLeafColumns().map((c) => (
            <MenuCheck key={c.id} checked={c.getIsVisible()} onChange={(v) => c.toggleVisibility(v)}>
              {labelOf(c.id)}
            </MenuCheck>
          ))}
        </Menu>
        <Button variant="outline" size="lg" className="bg-card" onClick={exportCsv} disabled={filtered.length === 0}>
          <Download aria-hidden />
          {selected.length ? `Export ${selected.length} selected` : "Export CSV"}
        </Button>
      </div>

      {(active.length > 0 || search) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {active.map(({ id, v }) => (
            <button
              key={`${id}-${v}`}
              type="button"
              onClick={() => toggle(id, v)}
              className="flex items-center gap-1 rounded border bg-muted px-2 py-0.5 text-xs"
              aria-label={`Remove filter ${labelOf(id)} ${v}`}
            >
              {labelOf(id)}: {v}
              <X className="size-3" aria-hidden />
            </button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setFilters([]);
              setSearch("");
              toFirst();
            }}
          >
            <RotateCcw aria-hidden />
            Reset filters
          </Button>
        </div>
      )}

      <div className="max-h-[62vh] overflow-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-muted">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                <th className="w-8 px-2">
                  <input
                    type="checkbox"
                    aria-label="Select all rows on this page"
                    checked={table.getIsAllPageRowsSelected()}
                    onChange={table.getToggleAllPageRowsSelectedHandler()}
                  />
                </th>
                {group.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                      className="px-2 text-left text-xs font-semibold text-muted-foreground"
                    >
                      <button type="button" onClick={header.column.getToggleSortingHandler()} className="flex items-center gap-1 py-2 whitespace-nowrap">
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === "asc" && <ArrowUp className="size-3" aria-hidden />}
                        {sorted === "desc" && <ArrowDown className="size-3" aria-hidden />}
                      </button>
                    </th>
                  );
                })}
                <th className="w-10">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                onClick={() => setOpen(row.original)}
                className={cn("cursor-pointer border-t hover:bg-muted/60", row.getIsSelected() && "bg-tone-info/60")}
              >
                <td className="px-2 text-center" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label="Select row" checked={row.getIsSelected()} onChange={row.getToggleSelectedHandler()} />
                </td>
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-2 py-1.5">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
                <td className="pr-1" onClick={(e) => e.stopPropagation()}>
                  <Menu
                    trigger={
                      <Button variant="ghost" size="icon-sm" aria-label="Row actions">
                        <MoreHorizontal />
                      </Button>
                    }
                  >
                    <MenuItem onSelect={() => setOpen(row.original)}>Quick view</MenuItem>
                    {row.original.href && (
                      <MenuItem asChild>
                        <Link href={String(row.original.href)}>Open record</Link>
                      </MenuItem>
                    )}
                    <MenuItem onSelect={() => navigator.clipboard?.writeText(value(columns.find((c) => c.type !== "thumb")!, row.original))}>
                      Copy code
                    </MenuItem>
                  </Menu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{rows.length ? "No rows match the filters." : empty}</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p role="status">
          {filtered.length.toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")} rows
        </p>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1">
            Rows
            <select value={pageSize} onChange={(e) => table.setPageSize(Number(e.target.value))} className="field h-7">
              {[25, 50, 100].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <span>
            Page {Math.min(pageIndex + 1, pages)} of {pages}
          </span>
          <Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>
            Previous
          </Button>
          <Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
            Next
          </Button>
        </div>
      </div>

      <Dialog
        side="right"
        open={open !== null}
        onOpenChange={(v) => !v && setOpen(null)}
        title={open ? value(columns.find((c) => c.type !== "thumb")!, open) : ""}
        description="Quick view. The list keeps its filters and position."
      >
        {open && (
          <div className="space-y-4">
            <Facts
              columns={2}
              items={columns.filter((c) => c.type !== "thumb").map((c) => [c.label, <Cell key={c.key} column={{ ...c }} row={open} />])}
            />
            {open.href && (
              <Button asChild size="lg">
                <Link href={String(open.href)}>Open full record</Link>
              </Button>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
