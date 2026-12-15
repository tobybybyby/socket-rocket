# KPI dictionary

Generated from `src/domain/analytics/dictionary.ts`, which is also what the application shows under Decision Support → KPI Dictionary. Calculations are in `src/domain/analytics/metrics.ts`, `core.ts`, `capacity.ts` and `cost.ts`. Every figure is calculated from demonstration data.

## Order fulfilment rate (`fill`)

- **Category:** Service
- **Purpose:** Share of due orders that left complete
- **Formula:** Due orders dispatched in full ÷ Due orders, open overdue ones included × 100
- **Numerator:** Due orders dispatched in full
- **Denominator:** Due orders, open overdue ones included
- **Unit:** %
- **Source:** Outbound orders and lines
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Higher is better
- **Exclusions:** Cancelled records
- **Limitations:** Demonstration data only

## OTIF (`otif`)

- **Category:** Service
- **Purpose:** Share of due orders delivered on time and complete
- **Formula:** Delivered within due time + 2 h and complete ÷ Due orders whose window has passed × 100
- **Numerator:** Delivered within due time + 2 h and complete
- **Denominator:** Due orders whose window has passed
- **Unit:** %
- **Source:** Orders, proof of delivery
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Higher is better
- **Exclusions:** Cancelled records
- **Limitations:** The two-hour delivery window is an assumption

## Inventory accuracy (`accuracy`)

- **Category:** Inventory
- **Purpose:** How often a count agrees with the record
- **Formula:** Counted locations without a variance ÷ Counted locations × 100
- **Numerator:** Counted locations without a variance
- **Denominator:** Counted locations
- **Unit:** %
- **Source:** Cycle count lines
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** ≥ 99.5% (Knowledge base §13.2)
- **Direction:** Higher is better
- **Exclusions:** Cancelled records
- **Limitations:** Demonstration data only

## Reserve storage utilisation (`reserve`)

- **Category:** Capacity
- **Purpose:** How full the reserve racking is
- **Formula:** Average occupied reserve positions ÷ 1,440 positions × 100
- **Numerator:** Average occupied reserve positions
- **Denominator:** 1,440 positions
- **Unit:** %
- **Source:** Ledger balances or daily summaries
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** Warning above 85% (Knowledge base §13.2)
- **Direction:** Capacity warning
- **Exclusions:** Cancelled records
- **Limitations:** Blocked positions are shown separately, not removed from the denominator

## Labour performance efficiency (`productivity`)

- **Category:** Labour
- **Purpose:** Work earned at planning rates against time spent
- **Formula:** Standard hours earned ÷ Actual direct hours on work with a standard × 100
- **Numerator:** Standard hours earned
- **Denominator:** Actual direct hours on work with a standard
- **Unit:** %
- **Source:** Task and activity times
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** Carton 60, flow 99, wire 65 lines/h; QC 2 min, put-away 2.9 min per pallet; 18 pallets/h per dock crew (Design documents (TF sl.17–18, A2))
- **Direction:** Higher is better
- **Exclusions:** Work without a documented or assumed standard; open tasks
- **Limitations:** Packing uses a 2.4 minute planning assumption

## Operational labour utilisation (`utilisation`)

- **Category:** Labour
- **Purpose:** Share of available time spent on work
- **Formula:** Direct + necessary travel + supporting time ÷ Scheduled − breaks − training × 100
- **Numerator:** Direct + necessary travel + supporting time
- **Denominator:** Scheduled − breaks − training
- **Unit:** %
- **Source:** Shifts and activity intervals
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** No target documented
- **Direction:** Target range
- **Exclusions:** Cancelled records
- **Limitations:** Unrecorded time stays unclassified and lowers the figure; see coverage

## Direct labour utilisation (`directUtilisation`)

- **Category:** Labour
- **Purpose:** Share of available time on direct processing
- **Formula:** Direct processing time ÷ Scheduled − breaks − training × 100
- **Numerator:** Direct processing time
- **Denominator:** Scheduled − breaks − training
- **Unit:** %
- **Source:** Shifts and activity intervals
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Target range
- **Exclusions:** Cancelled records
- **Limitations:** Demonstration data only

## Waiting time ratio (`waitingRatio`)

- **Category:** Labour
- **Purpose:** Share of available time lost to waits and downtime
- **Formula:** Waiting for inventory + equipment + downtime ÷ Scheduled − breaks − training × 100
- **Numerator:** Waiting for inventory + equipment + downtime
- **Denominator:** Scheduled − breaks − training
- **Unit:** %
- **Source:** Activity intervals
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Lower is better
- **Exclusions:** Cancelled records
- **Limitations:** Demonstration data only

## Travel time ratio (`travelRatio`)

- **Category:** Labour
- **Purpose:** Share of available time recorded as travel
- **Formula:** Recorded travel time ÷ Scheduled − breaks − training × 100
- **Numerator:** Recorded travel time
- **Denominator:** Scheduled − breaks − training
- **Unit:** %
- **Source:** Activity intervals
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Lower is better
- **Exclusions:** Cancelled records
- **Limitations:** Only travel recorded as its own interval; walking while picking stays in processing

## Average order cycle time (`cycle`)

- **Category:** Service
- **Purpose:** Elapsed time from order to dispatch
- **Formula:** Sum of (dispatch − order creation) ÷ Orders dispatched
- **Numerator:** Sum of (dispatch − order creation)
- **Denominator:** Orders dispatched
- **Unit:** h
- **Source:** Orders
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** Cut-off 15:00 the day before (TF sl.18)
- **Direction:** Lower is better
- **Exclusions:** Cancelled records
- **Limitations:** Actual end-to-end timeline; stage durations are never added up

## Equipment availability (`availability`)

- **Category:** Equipment
- **Purpose:** Time production equipment was not failed
- **Formula:** Scheduled hours − failure hours ÷ Scheduled hours (10 a day) × 100
- **Numerator:** Scheduled hours − failure hours
- **Denominator:** Scheduled hours (10 a day)
- **Unit:** %
- **Source:** Downtime records
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Higher is better
- **Exclusions:** The spare reach truck, charging and planned maintenance
- **Limitations:** Operating day of 10 hours is an assumption

## Orders dispatched (`throughput`)

- **Category:** Throughput
- **Purpose:** Completed outbound volume
- **Formula:** Orders that left
- **Numerator:** Orders that left
- **Denominator:** –
- **Unit:** orders
- **Source:** Orders
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Informational
- **Exclusions:** Cancelled records
- **Limitations:** Demonstration data only

## Cost per completed order (`costPerOrder`)

- **Category:** Cost
- **Purpose:** Handling cost of one order
- **Formula:** Operating cost with a known rate ÷ Orders dispatched
- **Numerator:** Operating cost with a known rate
- **Denominator:** Orders dispatched
- **Unit:** VND
- **Source:** Cost inputs and activity times
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Lower is better
- **Exclusions:** Cancelled records
- **Limitations:** Partial while any rate is missing; holding cost and capital expenditure excluded

## Stage processing time (`stageProcessing`)

- **Category:** Material flow
- **Purpose:** How long the work itself takes
- **Formula:** Sum of active processing intervals ÷ Completed tasks
- **Numerator:** Sum of active processing intervals
- **Denominator:** Completed tasks
- **Unit:** min
- **Source:** Task times
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Lower is better
- **Exclusions:** Paused and waiting intervals
- **Limitations:** Demonstration data only

## Stage waiting time (`stageWait`)

- **Category:** Material flow
- **Purpose:** How long work waits to start
- **Formula:** Sum of (start − queue entry) ÷ Tasks with a queue time
- **Numerator:** Sum of (start − queue entry)
- **Denominator:** Tasks with a queue time
- **Unit:** min
- **Source:** Task times
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Lower is better
- **Exclusions:** Cancelled records
- **Limitations:** Tasks without a queue time are left out, not counted as zero

## Inventory turnover (`turnover`)

- **Category:** Inventory
- **Purpose:** How often stock is renewed
- **Formula:** Cost of goods sold ÷ Average inventory value
- **Numerator:** Cost of goods sold
- **Denominator:** Average inventory value
- **Unit:** ×
- **Source:** Cost inputs
- **Updated:** On each page load
- **Filters:** Period, data source
- **Benchmark or target:** None documented
- **Direction:** Informational
- **Exclusions:** Cancelled records
- **Limitations:** Not calculated without cost of goods sold and pallet value
