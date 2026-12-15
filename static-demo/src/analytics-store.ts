/** The synthetic 365-day operating history, generated in the browser by the same pure code the full application uses. */
import { generateHistory, HISTORY_DAYS } from "@/domain/analytics/history";
import type { Employee, Facts } from "@/domain/analytics/core";
import { analyticsWindow } from "@/domain/analytics/period";
import type { Filter } from "@/domain/analytics/metrics";
import { DEPARTMENTS } from "@/domain/analytics/core";
import { useEffect, useState } from "react";
import { loadData } from "./data";

let cached: Promise<{ facts: Facts; people: Employee[] }> | null = null;

export function loadFacts() {
  cached ??= loadData<Employee[]>("employees.json").then((people) => {
    // Whole hours, so the figures do not shift while a page is open.
    const now = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    return { people, facts: generateHistory(people, now, HISTORY_DAYS) };
  });
  return cached;
}

export function useFacts() {
  const [state, setState] = useState<{ facts: Facts; people: Employee[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadFacts().then((s) => live && setState(s), (e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, []);
  return { ...state, error };
}

/** The period and department chosen in the address, as the full application reads them. */
export function filterFrom(query: URLSearchParams, now: number) {
  const window = analyticsWindow(query.get("range") ?? undefined, now, query.get("from") ?? undefined, query.get("to") ?? undefined);
  const dept = query.get("dept") ?? undefined;
  const filter: Filter = { start: window.start, end: window.end, department: dept && dept in DEPARTMENTS ? dept : undefined };
  return { window, filter, previous: { ...filter, ...window.previous } };
}
