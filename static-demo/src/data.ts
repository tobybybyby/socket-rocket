import { useEffect, useState } from "react";

export type Row = Record<string, string | number | boolean | null | Row[] | undefined>;
export interface Tables {
  meta: { label: string; generatedAt: string; clock: string; day: string; orders: number; lines: number };
  skus: Row[]; locations: Row[]; balances: Row[]; lpns: Row[]; transactions: Row[]; customers: Row[]; suppliers: Row[]; orders: Row[]; waves: Row[];
  shipments: Row[]; visits: Row[]; appointments: Row[]; inbound: Row[]; pallets: Row[]; holds: Row[]; returns: Row[]; equipment: Row[]; tasks: Row[];
  exceptions: Row[]; employees: Row[]; shifts: Row[];
}

const BASE = import.meta.env.BASE_URL;
const cache = new Map<string, Promise<unknown>>();

/** One JSON file of the synthetic dataset, fetched once. */
export function loadData<T>(file: string): Promise<T> {
  let p = cache.get(file) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`${BASE}data/${file}`).then((r) => {
      if (!r.ok) throw new Error(`The demo dataset file ${file} could not be loaded (${r.status}).`);
      return r.json() as Promise<T>;
    });
    cache.set(file, p);
    p.catch(() => cache.delete(file));
  }
  return p;
}

export const loadTables = () => loadData<Tables>("tables.json");

export function useData<T>(file: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let live = true;
    loadData<T>(file).then((data) => live && setState({ data, error: null }), (e: Error) => live && setState({ data: null, error: e.message }));
    return () => { live = false; };
  }, [file]);
  return state;
}

export const useTables = () => useData<Tables>("tables.json");

const stamp = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d/;
export const when = (v: unknown) => (typeof v === "string" && ISO.test(v) ? stamp.format(new Date(v)) : v == null ? null : String(v));

/** Rows for the shared grid: ids added, timestamps shown in the warehouse's time zone. */
export function gridRows(rows: Row[], idKey?: string) {
  return rows.map((r, i) => {
    const out: Record<string, string | number | null | undefined> = { id: String(idKey ? r[idKey] : (r.id ?? r.code ?? i)) + (idKey ? "" : "") };
    for (const [k, v] of Object.entries(r)) {
      if (Array.isArray(v)) continue;
      out[k] = typeof v === "string" && ISO.test(v) ? stamp.format(new Date(v)) : typeof v === "boolean" ? (v ? "Yes" : "No") : (v as string | number | null | undefined);
    }
    return out as { id: string } & Record<string, string | number | null | undefined>;
  });
}
