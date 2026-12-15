/** Rebuilding stock from ledger movements. Pure, so the replay screen and the tests share it. */
import { EMPTY_LOCATION, type LocationState } from "./twin";

export interface ReplayEvent {
  id: number;
  at: string;
  type: string;
  sku: string;
  lpn: string | null;
  fromLpn: string | null;
  quantity: number;
  uom: "pc" | "coil";
  from: string;
  to: string;
}

const VIRTUAL_PREFIX = "V-";

/** Physical stock per location after applying movements, oldest first. */
export function stateFrom(events: ReplayEvent[], base: LocationState[] = []): LocationState[] {
  const state = new Map(base.map((l) => [l.code, { ...l, skus: [...l.skus], lpns: [...l.lpns] }]));
  for (const e of events) {
    for (const [code, sign, lpn] of [[e.from, -1, e.fromLpn], [e.to, 1, e.lpn]] as const) {
      if (code.startsWith(VIRTUAL_PREFIX)) continue;
      const l = state.get(code) ?? EMPTY_LOCATION(code);
      if (e.uom === "coil") l.coils += sign * e.quantity;
      else l.pieces += sign * e.quantity;
      if (sign > 0) {
        if (!l.skus.includes(e.sku)) l.skus.push(e.sku);
        if (lpn && !l.lpns.includes(lpn)) l.lpns.push(lpn);
      }
      state.set(code, l);
    }
  }
  for (const l of state.values()) {
    l.type = l.type || (/^R\d\d-/.test(l.code) ? "RESERVE" : "");
    if (l.pieces + l.coils === 0) {
      l.skus = [];
      l.lpns = [];
    }
  }
  return [...state.values()].filter((l) => l.pieces + l.coils !== 0);
}
