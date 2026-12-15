/** Reporting periods in Vietnam time, each with the equal-length period before it. */
export const DAY_MS = 86_400_000;
const ICT = 7 * 3_600_000;

export const RANGES = {
  shift: "Current shift",
  today: "Today",
  yesterday: "Yesterday",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  custom: "Custom",
} as const;
export type RangeKey = keyof typeof RANGES;

/** Midnight in Vietnam of the day containing `t`, as epoch milliseconds. */
export const dayStart = (t: number) => Math.floor((t + ICT) / DAY_MS) * DAY_MS - ICT;
export const isoDay = (t: number) => new Date(t + ICT).toISOString().slice(0, 10);
export const hourOf = (t: number) => new Date(t + ICT).getUTCHours();

const parseDay = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00+07:00`) : NaN);

export interface Period {
  key: RangeKey;
  start: number;
  end: number;
  previous: { start: number; end: number };
}

export function resolvePeriod(
  range: string | undefined,
  now: number,
  shift: { start: string; end: string },
  from?: string,
  to?: string,
): Period {
  let key: RangeKey = range && range in RANGES ? (range as RangeKey) : "today";
  const today = dayStart(now);
  const clock = (hhmm: string) => (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))) * 60_000;
  let start = today;
  let end = now;
  if (key === "shift") {
    start = today + clock(shift.start);
    end = Math.max(start, Math.min(now, today + clock(shift.end)));
  } else if (key === "yesterday") {
    start = today - DAY_MS;
    end = today;
  } else if (key === "7d" || key === "30d") {
    start = today - (key === "7d" ? 6 : 29) * DAY_MS;
  } else if (key === "custom") {
    const a = parseDay(from);
    const b = parseDay(to);
    if (Number.isNaN(a) || Number.isNaN(b) || b < a || a > now) key = "today";
    else {
      start = a;
      end = Math.min(now, b + DAY_MS);
    }
  }
  // Compare a part-day with the same part of the day before; whole days with the days before them.
  const shiftBack = Math.max(1, Math.ceil((end - start) / DAY_MS)) * DAY_MS;
  return { key, start, end, previous: { start: start - shiftBack, end: end - shiftBack } };
}
