/**
 * Stock buckets. Every unit is in exactly one bucket, so the buckets add up to physical stock.
 * Where the stock stands (forward picking, reserve, staging) is a separate question and is never added to these.
 */
export const BUCKETS = ["Available", "Allocated", "Awaiting QC", "Pending put-away", "Quarantined", "Damaged", "Returned", "In transit"] as const;
export type Bucket = (typeof BUCKETS)[number];

export function bucketOf(status: string, holdCondition?: string): Bucket {
  if (status === "AVAILABLE") return "Available";
  if (status === "AWAITING_PUTAWAY") return "Pending put-away";
  if (status === "HOLD") return holdCondition === "DAMAGED" ? "Damaged" : "Quarantined";
  if (status === "AWAITING_INSPECTION") return "Awaiting QC";
  if (status === "RTV") return "Returned";
  if (status === "IN_TRANSIT") return "In transit";
  return "Allocated";
}

export function stockStatus(onHand: number, available: number, reorderPoint: number | null, max: number | null) {
  if (onHand === 0) return "Out of stock";
  if (reorderPoint !== null && available < reorderPoint) return "Low stock";
  if (max !== null && onHand > max) return "Overstock";
  return "In stock";
}

export const AGE_BANDS = ["0–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;
export const ageBand = (days: number) => AGE_BANDS[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3];

/** First in, first out: oldest receipt first, lot number as the tie-break. */
export function fifoOrder<T extends { receivedAt: Date; lotNo: string }>(lots: T[]): T[] {
  return [...lots].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime() || a.lotNo.localeCompare(b.lotNo));
}
