/** The working day from the accepted schedule (knowledge base P2), in Vietnam time. */
import { TIME_ZONE } from "./format";

export interface ShiftBlock {
  label: string;
  startTime: string;
  endTime: string;
  kind: string;
}

const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });

export function shiftHours(blocks: ShiftBlock[]) {
  const starts = blocks.map((b) => b.startTime).sort();
  const ends = blocks.map((b) => b.endTime).sort();
  return { start: starts[0] ?? "06:00", end: ends.at(-1) ?? "16:30" };
}

export function currentShift(blocks: ShiftBlock[], now: Date) {
  const time = hhmm.format(now);
  const { start, end } = shiftHours(blocks);
  if (time < start || time >= end) return { name: `Off shift (${start}–${end})`, onShift: false };
  const block = blocks.find((b) => ["PICK", "REFILL"].includes(b.kind) && time >= b.startTime && time < b.endTime);
  return { name: `Day shift · ${block?.label ?? "Operations"}`, onShift: true };
}
