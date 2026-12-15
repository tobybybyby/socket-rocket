# Cost model

Operating cost in VND, from entered rates. **No rate is entered in the recorded database.** Each rate has a status: Verified, Assumed, Synthetic demonstration or Missing. A missing rate leaves the component out and marks the result partial; it is never read as zero. Only the Warehouse Manager sees or changes cost, and every change is audited.

| Component | Formula | Demonstration value offered by the "Fill missing rates" button |
|---|---|---|
| Labour (direct, and waiting or supporting) | recorded hours × role rate | pickers 48,000; packing 46,000; forklift 55,000; dispatch 52,000; other 45,000 per hour |
| Equipment operation | active truck hours × rate | reach 60,000; pallet truck 18,000 per hour |
| Equipment repair | failures × rate | 850,000 |
| Packaging and labels | dispatched orders × (carton + label) | 9,500 + 350 (one carton per order, assumed) |
| Repacking returns | returned lines × rate | 7,000 |
| Damaged goods | warehouse-attributable defects × write-off | 2,400,000 |
| Inventory holding | average pallets × pallet value × annual rate × days ÷ 365 | rate 18 %; **pallet value has no demonstration value** |

- Cost per order = operating cost (holding excluded) ÷ orders dispatched
- Cost per picked line = picking labour ÷ lines picked
- Cost per pallet moved = inbound, storage and loading work ÷ pallets in and out
- Turnover = cost of goods sold ÷ average inventory value; days = 365 ÷ turnover. Blank without both.

Not used yet: the overtime rate is stored but no overtime is costed, because no overtime is recorded. Capital expenditure is out of scope.
