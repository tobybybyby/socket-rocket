# Analytics data coverage

As of 15 Dec 2026 (demonstration clock). Two datasets, never mixed on one screen:

| Dataset | What it is | Where it lives |
|---|---|---|
| Application records | Seeded demonstration transactions and tasks in this application. Not observations of a real warehouse | `prisma/dev.db` |
| Synthetic 12-month history | 365 days generated from seed 20261214 (`src/domain/analytics/history.ts`). Never written to any database | memory |

## What the application records hold

| Table | Rows | Coverage |
|---|---|---|
| InventoryTransaction | 1,992 | 29 Sep to 13 Dec 2026 |
| Lot | 554 | receipt dates drive stock age |
| Task | 23 | put-away only: 19 done with start and completion, 4 waiting |
| LabourActivity | 19 | put-away |
| InboundPallet | 20 | all have receipt, QC start, QC end and inspector |
| VehicleVisit | 7 | 5 with unloading start, end and crew |
| ScheduleBlock / DockAppointment | 8 / 9 | plan data |
| QualityHold | 2 | both open, cause not established |
| OutboundOrder, OutboundLine, Allocation, HandlingUnit, KitWorkOrder | 0 | no picking, packing or dispatch records |
| CycleCountLine | 0 | no counts |
| EquipmentDowntime | 0 | no failures |

So on the recorded dataset, service, picking, packing, accuracy and equipment-failure figures show "–" or an empty state. Use the synthetic history, or the isolated phase 4 and 5 simulations, to see them filled.

## Per KPI

| KPI | Source tables and timestamps | Unit | Missing data and method | Excluded | Limitation |
|---|---|---|---|---|---|
| Fulfilment | OutboundOrder `dueAt`, `dispatchedAt`; OutboundLine ordered and shipped | % | open overdue orders stay in the denominator | cancelled, unconfirmed | none recorded yet |
| OTIF | `deliveredAt` against `dueAt` | % | counted once the window has passed | cancelled | 2 h window assumed |
| Inventory accuracy | CycleCountLine `countedQty` | % | no counts → "–" | uncounted lines | none recorded yet |
| Reserve utilisation | ledger replayed per day; time-weighted | % of 1,440 | days before the first movement are blank | – | blocked positions shown separately |
| Labour efficiency | task, pick, pack, QC and unloading start/end | % | work without a standard is left out | open, cancelled | packing standard assumed |
| Labour utilisation | activity intervals against rostered 07:00–16:00 | % | unrecorded time is "Unclassified" | breaks, training | no attendance is recorded |
| Order cycle time | `orderedAt` → `dispatchedAt` | h | orders without both are left out | cancelled | – |
| Stage processing and wait | `createdAt`/`queuedAt`, `startedAt`, `completedAt` | min | missing start or end leaves the item out, never 0 | cancelled | paused minutes are subtracted; the time of the pause is unknown |
| Equipment availability, MTBF, MTTR | EquipmentDowntime; 10 h per day | %, h | no failures → MTBF and MTTR blank | spare truck | scheduled hours assumed |
| Cost | activity hours, orders, returns × CostParameter | VND | a missing rate leaves the component out and marks the result partial | capital cost | no rates are entered |
| Turnover, days of inventory | cost of goods sold, pallet value | times, days | blank until both are entered | – | not available |

## Handling of awkward records

Overlapping intervals are counted once, in the higher-priority category. Intervals crossing midnight are split by the window. The same person, stage and interval recorded twice is counted once (not for picking, where one interval legitimately holds several lines). Reversed transactions are excluded. A period still running is compared with the same elapsed part of the previous one. A zero denominator gives "–".

## Not measured

Attendance, walking distance, travel speed, route length and anything derived from the model geometry. Routes are estimated, not surveyed; access to R01–R04 (320 positions) is unverified, so no travel-based figure is given for them. Movement speed in the digital twin is animation, not performance.
