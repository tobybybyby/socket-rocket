/** The KPI dictionary. The information icon of every dashboard figure points here. */
export type Direction = "Higher is better" | "Lower is better" | "Target range" | "Capacity warning" | "Informational";

export interface KpiDefinition {
  key: string;
  name: string;
  category: string;
  purpose: string;
  formula: string;
  numerator: string;
  denominator: string;
  unit: string;
  source: string;
  frequency: string;
  filters: string;
  benchmark: string;
  benchmarkSource: string;
  direction: Direction;
  target?: number;
  exclusions: string;
  limitations: string;
}

const d = (key: string, name: string, category: string, purpose: string, numerator: string, denominator: string, unit: string, source: string, direction: Direction, extra: Partial<KpiDefinition> = {}): KpiDefinition => ({
  key, name, category, purpose, numerator, denominator, unit, source, direction,
  formula: denominator === "–" ? numerator : `${numerator} ÷ ${denominator}${unit === "%" ? " × 100" : ""}`,
  frequency: "On each page load", filters: "Period, data source", benchmark: "None documented", benchmarkSource: "–", exclusions: "Cancelled records", limitations: "Demonstration data only", ...extra,
});

export const KPI_DICTIONARY: KpiDefinition[] = [
  d("fill", "Order fulfilment rate", "Service", "Share of due orders that left complete", "Due orders dispatched in full", "Due orders, open overdue ones included", "%", "Outbound orders and lines", "Higher is better"),
  d("otif", "OTIF", "Service", "Share of due orders delivered on time and complete", "Delivered within due time + 2 h and complete", "Due orders whose window has passed", "%", "Orders, proof of delivery", "Higher is better", { limitations: "The two-hour delivery window is an assumption" }),
  d("accuracy", "Inventory accuracy", "Inventory", "How often a count agrees with the record", "Counted locations without a variance", "Counted locations", "%", "Cycle count lines", "Higher is better", { target: 99.5, benchmark: "≥ 99.5%", benchmarkSource: "Knowledge base §13.2" }),
  d("reserve", "Reserve storage utilisation", "Capacity", "How full the reserve racking is", "Average occupied reserve positions", "1,440 positions", "%", "Ledger balances or daily summaries", "Capacity warning", { target: 85, benchmark: "Warning above 85%", benchmarkSource: "Knowledge base §13.2", limitations: "Blocked positions are shown separately, not removed from the denominator" }),
  d("productivity", "Labour performance efficiency", "Labour", "Work earned at planning rates against time spent", "Standard hours earned", "Actual direct hours on work with a standard", "%", "Task and activity times", "Higher is better", { target: 100, benchmark: "Carton 60, flow 99, wire 65 lines/h; QC 2 min, put-away 2.9 min per pallet; 18 pallets/h per dock crew", benchmarkSource: "Design documents (TF sl.17–18, A2)", exclusions: "Work without a documented or assumed standard; open tasks", limitations: "Packing uses a 2.4 minute planning assumption" }),
  d("utilisation", "Operational labour utilisation", "Labour", "Share of available time spent on work", "Direct + necessary travel + supporting time", "Scheduled − breaks − training", "%", "Shifts and activity intervals", "Target range", { benchmark: "No target documented", limitations: "Unrecorded time stays unclassified and lowers the figure; see coverage" }),
  d("directUtilisation", "Direct labour utilisation", "Labour", "Share of available time on direct processing", "Direct processing time", "Scheduled − breaks − training", "%", "Shifts and activity intervals", "Target range"),
  d("waitingRatio", "Waiting time ratio", "Labour", "Share of available time lost to waits and downtime", "Waiting for inventory + equipment + downtime", "Scheduled − breaks − training", "%", "Activity intervals", "Lower is better"),
  d("travelRatio", "Travel time ratio", "Labour", "Share of available time recorded as travel", "Recorded travel time", "Scheduled − breaks − training", "%", "Activity intervals", "Lower is better", { limitations: "Only travel recorded as its own interval; walking while picking stays in processing" }),
  d("cycle", "Average order cycle time", "Service", "Elapsed time from order to dispatch", "Sum of (dispatch − order creation)", "Orders dispatched", "h", "Orders", "Lower is better", { benchmark: "Cut-off 15:00 the day before", benchmarkSource: "TF sl.18", limitations: "Actual end-to-end timeline; stage durations are never added up" }),
  d("availability", "Equipment availability", "Equipment", "Time production equipment was not failed", "Scheduled hours − failure hours", "Scheduled hours (10 a day)", "%", "Downtime records", "Higher is better", { exclusions: "The spare reach truck, charging and planned maintenance", limitations: "Operating day of 10 hours is an assumption" }),
  d("throughput", "Orders dispatched", "Throughput", "Completed outbound volume", "Orders that left", "–", "orders", "Orders", "Informational"),
  d("costPerOrder", "Cost per completed order", "Cost", "Handling cost of one order", "Operating cost with a known rate", "Orders dispatched", "VND", "Cost inputs and activity times", "Lower is better", { limitations: "Partial while any rate is missing; holding cost and capital expenditure excluded" }),
  d("stageProcessing", "Stage processing time", "Material flow", "How long the work itself takes", "Sum of active processing intervals", "Completed tasks", "min", "Task times", "Lower is better", { exclusions: "Paused and waiting intervals" }),
  d("stageWait", "Stage waiting time", "Material flow", "How long work waits to start", "Sum of (start − queue entry)", "Tasks with a queue time", "min", "Task times", "Lower is better", { limitations: "Tasks without a queue time are left out, not counted as zero" }),
  d("turnover", "Inventory turnover", "Inventory", "How often stock is renewed", "Cost of goods sold", "Average inventory value", "×", "Cost inputs", "Informational", { limitations: "Not calculated without cost of goods sold and pallet value" }),
];

export const definition = (key: string) => KPI_DICTIONARY.find((k) => k.key === key);
