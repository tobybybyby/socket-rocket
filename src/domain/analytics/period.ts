/** Reporting periods of the analytics screens, each with the comparable period before it. */
import { DAY_MS, dayStart, isoDay } from "../period";

export const ANALYTICS_RANGES = { shift: "Current shift", today: "Today", yesterday: "Yesterday", "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", month: "Month to date", quarter: "Quarter to date", year: "Year to date", custom: "Custom" } as const;
export type AnalyticsRange = keyof typeof ANALYTICS_RANGES;

export interface Window { key: AnalyticsRange; start: number; end: number; previous: { start: number; end: number }; partial: boolean }

const parse = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00+07:00`) : NaN);
/** Midnight (Vietnam) of the first day of the month `back` months before the one containing `t`. */
function monthStart(t: number, back = 0) {
  const [y, m] = isoDay(t).split("-").map(Number);
  return Date.parse(`${new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10)}T00:00:00+07:00`);
}

/**
 * A period that is still running is compared with the same elapsed part of the period before,
 * never with the whole of it.
 */
export function analyticsWindow(range: string | undefined, now: number, from?: string, to?: string): Window {
  let key: AnalyticsRange = range && range in ANALYTICS_RANGES ? (range as AnalyticsRange) : "30d";
  const today = dayStart(now);
  let start = today - 29 * DAY_MS;
  let end = now;
  let previousStart: number | null = null;
  if (key === "shift") start = today + 6 * 3_600_000;
  else if (key === "today") start = today;
  else if (key === "yesterday") [start, end] = [today - DAY_MS, today];
  else if (key === "7d") start = today - 6 * DAY_MS;
  else if (key === "90d") start = today - 89 * DAY_MS;
  else if (key === "month") [start, previousStart] = [monthStart(now), monthStart(now, 1)];
  else if (key === "quarter") {
    const month = Number(isoDay(now).slice(5, 7)) - 1;
    [start, previousStart] = [monthStart(now, month % 3), monthStart(now, (month % 3) + 3)];
  } else if (key === "year") {
    const month = Number(isoDay(now).slice(5, 7)) - 1;
    [start, previousStart] = [monthStart(now, month), monthStart(now, month + 12)];
  } else if (key === "custom") {
    const a = parse(from);
    const b = parse(to);
    if (Number.isNaN(a) || Number.isNaN(b) || b < a || a > now) key = "30d";
    else [start, end] = [a, Math.min(now, b + DAY_MS)];
  }
  if (end < start) end = start;
  const back = Math.max(1, Math.ceil((end - start) / DAY_MS)) * DAY_MS;
  const prev = previousStart === null ? { start: start - back, end: end - back } : { start: previousStart, end: previousStart + (end - start) };
  return { key, start, end, previous: prev, partial: end === now && now < today + DAY_MS };
}
