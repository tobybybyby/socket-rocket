# Scenario model

`src/domain/analytics/planning.ts`. Arithmetic on the inputs shown: hours, head counts and utilisation percentages. **Not a discrete-event simulation**: no queue lengths, no predicted OTIF. It reads no live stock and never changes inventory, tasks or assignments. Scenarios can be saved, renamed, duplicated, compared and deleted.

| Preset | Change from the standard day |
|---|---|
| A Standard day | 4,000 lines, 14 direct staff |
| B Q4 peak | × 1.3 demand, 18 staff, 13 pickers |
| C Absence | two people away |
| D Conveyor interruption | 2 h, manual work at 60 % |
| E Reallocation | one cross-trained packer to picking |
| F / F+ Reach truck failure | one truck down; then the spare assigned |
| G Expansion | peak stock against 1,728 or 2,112 positions (not built) |
| H Stress | 6,000 lines with the peak workforce |

## Rules

- Demand scales replenishment, loading (3.2 h standard) and the staging peak (11 pallets in Q4, about 8.5 standard).
- Trucks needed = outbound pallets (33.6 ÷ 1.3 standard) ÷ 4, against 18 door slots a day.
- Reach-truck load = put-away and replenishment travel only; lifting is not modelled, so it understates.
- Main constraint = the highest of: wave picking, total labour, reach trucks, reserve, outbound staging, truck slots, return area.
- Risk is High when a wave finishes late or a load exceeds 110 %; Raised above 90 %.

## Bottleneck score and recommendations

Score = 40 × waiting (full at 45 min) + 35 × blocked share (full at 4 %) + 25 × open and queued work (full at 10). A cause is **confirmed** only where a reason was recorded; otherwise **possible**. Recommendations come from fixed rules: score 40 or more, reserve peak above 85 %, return area above 70 %, failure downtime of 2 h or more, shortages or open replenishment, three or more supplier defects, over 10 person-hours waiting for equipment, open exceptions. Nothing is carried out automatically.
