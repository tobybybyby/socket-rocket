# Labour model

## People

- A **user account** is not a member of staff. 14 direct staff are rostered on a standard day, 18 in Q4. The relief forklift driver is inside that number.
- Other operating accounts are shown as **station support** and are not in the headcount.
- Cross-training never counts a person twice.
- No clock-in exists: scheduled time is the planned day, 07:00–16:00.

## Time categories

Highest priority first; where two overlap, the earlier keeps the time:
direct processing, necessary travel, supporting work, equipment downtime, waiting for equipment, waiting for inventory, training, authorised breaks, unclassified.

- Net eligible time = scheduled − breaks − training
- Direct utilisation = direct ÷ net
- Operational utilisation = (direct + travel + support) ÷ net
- Waiting ratio = (both waits + downtime) ÷ net
- Coverage = share of scheduled time that is classified (shown beside utilisation)

## Standards

| Work | Standard | Status |
|---|---|---|
| Unloading | 18 pallets per active dock hour, two-person crew | documented |
| Quality inspection | about 2 min per pallet | documented |
| Put-away | about 2.9 min per pallet | documented |
| Replenishment | 2.3 min travel per movement, plus 4 min handling | travel documented, handling assumed |
| Picking: full carton / carton flow / wire | 60 / 99 / 65 lines per labour hour | documented |
| Packing | 2.4 min per order | planning assumption |

Efficiency = standard hours earned ÷ actual hours on work that has a standard. Different units (pallets, lines, cartons) are never added. Individual and crew unloading rates are kept apart. No ranking across different work and no score on a person.

## Demand calculator

Picking hours = lines × zone share ÷ zone rate. Concurrent pickers per wave = hours in the wave ÷ wave picking window (wave 1: 30 % in 2 h; wave 2: 70 % in 3.5 h).

| | Standard (4,000 lines) | Q4 (5,200 lines) |
|---|---|---|
| Full carton, h | 10.00 | 13.00 |
| Carton flow, h | 24.24 | 31.52 |
| Wire, h | 15.38 | 20.00 |
| **Picking, h** | **49.63** | **64.515** (shown 64.52; the request quotes ≈64.51) |
| Wave 1 / wave 2 pickers | 7.44 / 9.93 | 9.68 / 12.90 |

Other hours at standard volume: QC 1.3 (40 pallets), put-away 1.9, replenishment 6.3 (60 movements), packing 8.0, loading 3.2; total 70.4 against 115.5 available (14 × 8.25 h). Inbound pallets and replenishment movements per day are planning assumptions.

These are aggregate capacity figures, not a feasible schedule. Qualification, breaks, equipment and overlap are checked on the Shift Planning screen.
