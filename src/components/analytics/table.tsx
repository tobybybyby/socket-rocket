"use client";

/** A searchable, sortable table of plain values; a cell may carry a link. */
import Link from "next/link";
import { useState } from "react";

export type Cell = string | number | null | { text: string; href: string };
const text = (c: Cell) => (c === null ? "" : typeof c === "object" ? c.text : c);

export function DataTable({ head, rows, empty = "No records.", search = true, pageSize = 25 }: { head: string[]; rows: Cell[][]; empty?: string; search?: boolean; pageSize?: number }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ column: number; down: boolean } | null>(null);
  const [shown, setShown] = useState(pageSize);
  const needle = query.trim().toLowerCase();
  let visible = needle ? rows.filter((r) => r.some((c) => String(text(c)).toLowerCase().includes(needle))) : rows;
  if (sort) {
    visible = [...visible].sort((a, b) => {
      const x = text(a[sort.column]);
      const y = text(b[sort.column]);
      const n = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true });
      return sort.down ? -n : n;
    });
  }
  return (
    <div className="space-y-2">
      {search && rows.length > 8 && <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this table" aria-label="Search this table" className="field w-full max-w-xs" />}
      {!visible.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                {head.map((h, i) => (
                  <th key={h} className="whitespace-nowrap py-1.5 pr-4 font-medium" aria-sort={sort?.column === i ? (sort.down ? "descending" : "ascending") : undefined}>
                    <button type="button" className="hover:text-foreground" onClick={() => setSort({ column: i, down: sort?.column === i ? !sort.down : false })}>
                      {h}{sort?.column === i ? (sort.down ? " ↓" : " ↑") : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, shown).map((row, i) => (
                <tr key={i} className="border-b last:border-0">
                  {row.map((c, j) => (
                    <td key={j} className={`py-1.5 pr-4 align-top ${typeof c === "number" ? "tabular-nums" : ""}`}>
                      {c === null ? "–" : typeof c === "object" ? <Link href={c.href} className="font-medium text-primary hover:underline">{c.text}</Link> : typeof c === "number" ? c.toLocaleString("en-US", { maximumFractionDigits: 1 }) : c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {visible.length > shown && (
        <button type="button" className="rounded-md border px-2 py-1 text-xs hover:bg-muted" onClick={() => setShown(shown + pageSize * 3)}>
          Show more ({shown} of {visible.length.toLocaleString("en-US")})
        </button>
      )}
    </div>
  );
}
