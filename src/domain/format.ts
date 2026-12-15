/** Display conventions: Asia/Ho_Chi_Minh time, metric units, VND. Storage is UTC. */
export const TIME_ZONE = "Asia/Ho_Chi_Minh";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});
const vnd = new Intl.NumberFormat("en-US", { style: "currency", currency: "VND", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export const formatDateTime = (d: Date) => dateTime.format(d);
export const formatVnd = (amount: number) => vnd.format(amount);
export const formatNumber = (n: number) => number.format(n);
export const formatTxId = (id: number) => `TX-${String(id).padStart(6, "0")}`;
