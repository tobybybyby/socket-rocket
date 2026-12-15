# Business rules

Status: **Enforced** = checked by code now and covered by tests · **Modelled** = data or permission exists, workflow not built · **Planned (n)** = phase n.

## 1. Inventory ledger

| ID | Rule | Source | Status |
|---|---|---|---|
| L1 | Every movement records ID, time, operator, SKU, lot, quantity, unit, LPN, source, destination and reason where applicable | brief; A2 p.1; TF sl.16 | Enforced |
| L2 | The ledger is append-only; database triggers reject update and delete | brief | Enforced |
| L3 | A correction is a compensating transaction, with a reason, by an authorised role; a movement can be reversed once; a reversal cannot be reversed | brief | Enforced |
| L4 | A reversal fails if the stock is no longer where the movement put it | software | Enforced |
| L5 | Quantities are whole numbers above zero; stock can never go negative | software | Enforced |
| L6 | A repeated request with the same idempotency key posts once | software | Enforced |
| L7 | Balances equal the sum of the ledger (checked by `/api/health` and the status screen) | software | Enforced |
| L8 | Reasons are mandatory for adjustment, status change, returns and reversal | software | Enforced |
| L9 | A reversal cannot move stock into a blocked location or an occupied reserve position | software | Enforced |
| L10 | Reversing a movement that placed stock on hold closes the hold record | software | Enforced |
| L11 | A movement that states a unit of measure must use the SKU's unit | software | Enforced |

## 2. Movement types

| Type | From → to |
|---|---|
| RECEIPT | virtual supplier → physical |
| PUTAWAY, TRANSFER, REPLENISHMENT, PICK, PACK, STAGE, LOAD | physical → physical |
| SHIP | physical → virtual customer |
| CUSTOMER_RETURN / SUPPLIER_RETURN | from virtual customer / to virtual supplier |
| STATUS_CHANGE | physical → physical (or same location) |
| ADJUSTMENT | to or from the virtual adjustment location |
| REVERSAL | exact inverse of the original |

Only AVAILABLE or ALLOCATED stock can be picked or replenished, so held stock cannot leave. **Enforced.**

## 3. Master data and locations

| ID | Rule | Source | Status |
|---|---|---|---|
| M1 | Only roles with master-data permission may change a SKU; each change is logged with old and new values | software | Enforced |
| M2 | A pallet cannot hold fewer units than a carton; weight must be above zero | software | Enforced |
| M3 | Blocking or unblocking a location needs permission and a reason of at least 5 characters, and is logged | software (A-11) | Enforced |
| M4 | A blocked location accepts no stock; stock already there can be moved out | software | Enforced |
| M5 | A block may be marked "under maintenance" | software | Enforced |
| M6 | A new SKU needs a unique code and barcode; wire must use the wire cage picking method and nothing else may | A2 p.5 | Enforced |
| M7 | Minimum, safety stock, reorder point and maximum must be consistent with one another | software | Enforced |
| M8 | Saving a product as verified removes its "synthetic" mark | software | Enforced |

## Inventory views

| ID | Rule | Status |
|---|---|---|
| V1 | Every stored unit is in exactly one bucket: Available, Allocated, Pending put-away, Quarantined, Damaged, Returned, In transit. Forward picking is a location view of the same stock | Enforced |
| V2 | Only available stock counts as available; held, awaiting put-away and allocated stock do not | Enforced |
| V3 | Low stock: available below the reorder point. Out of stock: nothing available. Over stock: on hand above the maximum | Enforced |
| V4 | Days of inventory = available ÷ average daily shipments of the last 30 days | Calculated (A-16) |
| V5 | FIFO order is by lot receipt date | Shown; enforced at allocation in phase 4 |

## 4. Roles and permissions

The sources define no roles or approval limits (only shift-leader approval of adjustments). This matrix is an **assumption** (A-03). Source of truth: [src/domain/rbac.ts](src/domain/rbac.ts).

| Role | May |
|---|---|
| Warehouse Manager | everything except user administration and demo reset |
| Shift Supervisor | as Manager, without master data; includes reverse, adjust, approve counts and returns, block locations |
| Gate Officer | yard management |
| Receiving Operator | receive, put away, returns |
| QC Inspector | hold and release, returns, transfer |
| Forklift Operator | put away, transfer, replenish |
| Picker | pick, count |
| Packing and VAS Operator | pack, stage |
| Dispatch Officer | stage, ship, yard management |
| Business Analyst | view analytics (read only) |
| Inventory Controller | plan counts, count, investigate, request adjustments, handle exceptions, transfer; **cannot approve** |
| Maintenance Technician | maintenance, equipment status and simulated devices |
| System Administrator | master data, location blocking, users, demo reset, analytics; **no stock movements** |

Each movement type needs its permission, checked inside the posting service. **Enforced.**

## 5. Put-away

| ID | Rule | Source | Status |
|---|---|---|---|
| P1 | ≤ 1,000 kg per position | A2 p.5 | Enforced |
| P2 | ≥ 930 kg: levels 1–2 | A2 p.5; TF sl.17 | Enforced |
| P3 | 600–929 kg: levels 1–4 | M2 (assumption, KB P6) | Enforced |
| P4 | Level 5 only for breakers (MCB, RCCB, RCBO) | A2 p.5 | Enforced |
| P5 | Wire only in the cage (R01–R06); nothing else in the cage | A2 p.5 | Enforced |
| P6 | One pallet (LPN) and one SKU per reserve position; one pallet per pallet face and staging spot | software | Enforced |
| P10 | Fragile goods never on level 5 | brief (phase 2.5) | Enforced |
| P7 | A blocked or wrongly assigned location is refused | A2 p.3; TF sl.17 | Enforced |
| P8 | Class A near the axis at level 2, B middle at level 3, C back and high | A2 p.5 | Used to rank recommendations |
| P9 | Family rows: devices R07–R10, protection R11–R16, R17–R18 spare | A2 p.5 | Used to rank recommendations |

Weight is computed from units × unit weight; SKU weights are unverified.

## 6. Inbound, yard and quality (built in phase 3)

| ID | Rule |
|---|---|
| Y1 | One booking per dock and time; 90-minute default slot. Outside 09:00–16:00 needs a supervisor and a reason |
| Y2 | A vehicle without an expected ASN and booking is held at the gate until a supervisor authorises or rejects it |
| Y3 | Arriving more than 30 minutes after the slot is recorded as late |
| Y4 | One vehicle per dock; blocked or maintenance docks refused; unloading needs two unloaders and an electric pallet truck |
| Y5 | Priority changes, short deliveries, rejections and overrides need a reason |
| Y6 | Progress moves only when work is recorded, never with the clock alone |
| I1 | A receipt posts stock as awaiting inspection. It is not available |
| I2 | The scanned product must match the pallet; a repeated scan posts once; undelivered goods are never stock |
| I3 | Staging holds 21 pallets; unloading is refused when no position is free |
| Q1 | Every pallet is checked outside; one pallet per SKU per lot is sampled |
| Q2 | Partial results split the pallet: accepted and held quantities get their own licence plates and add up to the received quantity |
| Q3 | Held stock sits in quarantine as HOLD, never available. More than 24 hours is overdue |
| Q4 | A hold is closed by an authorised role with a reason: release, partial release, repack, escalate, defective, or return to vendor |
| M1 | Only inspected stock can be put away. Hard rules P1–P7 and P10 are never traded for distance |
| M2 | A position is reserved for one task; only the destination scan followed by confirmation makes stock available |
| M3 | A wrong scan posts nothing and records an exception. A missing position or weight raises an exception |
| M4 | One active task per operator and truck; unavailable equipment and people on break are refused |
| M5 | Receipts and put-away movements are not undone by ledger reversal |
| A1 | Each step records user, role, time, record, previous and new state, and where relevant quantity, reason and transaction |

KPI definitions: waiting = docking − check-in; turnaround = gate-out − gate-in; productivity = unloaded pallets ÷ active unloading hours; pass rate = passed ÷ inspected (carton equivalents); put-away cycle = completion − start; pallet dock-to-stock = available − docking; shipment dock-to-stock = last accepted pallet available − docking; staging use = occupied ÷ 21; on time = on-time arrivals ÷ scheduled arrivals.

Not built: pre-sold flow-through, supplier notification.

## 7. Fulfilment, replenishment, picking, packing and dispatch (built in phase 4)

| ID | Rule |
|---|---|
| F1 | Only confirmed orders are allocated, most urgent first, oldest receipt first, in one transaction. A reservation lowers available-to-promise, not physical stock, and stock is never reserved twice or created |
| F2 | A whole unreserved reserve pallet goes to an order that needs at least a pallet; full cartons come from the pallet face; loose units from the carton-flow lanes; coils from the wire cage |
| F3 | What cannot be covered is a shortage on the line (backorder) |
| F4 | An order may be edited before release and cancelled before loading, with a reason; cancelling releases reservations and returns picked stock with its own movements |
| F5 | The ledger refuses a movement that would take stock reserved for someone else |
| W1 | Unplanned orders of a day are shared into two waves, the most urgent 30% first. A released wave takes no more orders by itself |
| W2 | Labour = carton lines/60 + loose lines/99 + coil lines/65 hours, plus pallets and kits; lines go to the least-loaded available picker |
| R1 | A refill task is created when a location is at or below its minimum or released demand is not covered; never a second task for the same place, never beyond the lane |
| R2 | Each physical step needs the pallet label; the remainder of a split pallet goes back with its reservations |
| R3 | Priority = waiting pick, emergency, departure time, hours to empty and velocity class; the reasons are shown |
| PK1 | A pick needs the right location and product (or pallet) scan and posts once. More than the open quantity, a wrong scan or a repeat is refused and recorded |
| PK2 | A shortage or damage report asks for stock or holds it; nothing is adjusted without a count |
| PA1 | Carton weight must be within ±2% of the computed weight (setting). Outside it the carton stays at packing until recounted. A missing weight needs a manual verification with a reason |
| K1 | A kit is released only when every component can be reserved; assembly consumes components and creates the kit in one transaction; disassembly records unrecovered parts as loss |
| Q1 | Nothing is staged without passing final QC |
| S1 | A unit is staged only on its vehicle's lane and in a position with room |
| L1 | Pallets load in reverse stop order (a change needs a reason); a pallet of another vehicle is refused; pallets, weight and volume are limited separately |
| L2 | Anything not loaded needs a supervisor's reason at load verification |
| D1 | Dispatch happens once, after verification, seal and documents, and is the only point where outbound stock leaves the books |
| D2 | Proof of delivery is recorded once and posts no stock movement. Rejected goods open a return (RMA) and are not restocked until received (phase 5) |

## 8. Returns, quarantine, vendor returns, counting, exceptions and equipment (built in phase 5)

Limits and intervals in this section are demonstration rules unless a source is named (ASSUMPTIONS A-38 on).

| ID | Rule |
|---|---|
| R-1 | A return needs a dispatched order. No more can be returned than was delivered and accepted (or refused at the door) less what earlier returns already claim |
| R-2 | A return is approved or refused by a role with `returns.approve`; only an approved return is collected, admitted at the gate and received |
| R-3 | Goods are received only with the vehicle at dock I3, and go to quarantine. They are not sellable until a disposition releases them |
| R-4 | A repeated receipt, inspection or resolution is refused; nothing is posted twice |
| QR-1 | Every held quantity gets exactly one disposition: resellable, repack, technical assessment, supplier defect, internal or transport damage, or scrap. The parts must add up to the held quantity |
| QR-2 | Release needs every item of the inspection checklist. Goods confirmed defective cannot be released |
| QR-3 | A supplier is charged only with the source "Supplier-related inbound defect" and evidence. Internal and transport damage are never charged to the supplier |
| QR-4 | Disposal needs a second person's approval |
| QR-5 | A hold is overdue after 24 hours; it is flagged for monitoring from 12 h and urgent from 20 h |
| V-1 | Vendor returns go to RTV-01 by scan of the handling unit, then by supplier: claim, collection request, supplier confirmation, consolidation, staging on lane L1 and dispatch at O1 |
| V-2 | Nothing leaves without a claim the supplier has approved, a counted quantity equal to the record, and a seal or signature reference. A collection is dispatched once |
| V-3 | The RTV cell is 90 m², 2.4 m² a pallet; warning at 80% and collection at 30 days |
| V-4 | A claim is settled by credit note or replacement up to the approved value. A promised replacement is not stock: it counts only when received against its ASN |
| CC-1 | Counts are blind: the counter sees no expected quantity. ABC counts repeat every 7, 30 and 91 days for classes A, B and C |
| CC-2 | A variance is investigated before anything changes. A recount is done by another person, and a counter does not close their own variance |
| AD-1 | Every adjustment is a request. Nothing changes until it is approved by a second person with `count.approve` and `inventory.adjust`; neither the counter nor the requester may approve. There is no value threshold below which this is skipped |
| AD-2 | If stock of that product has moved at that location since the request, it is not posted and goes back for recount |
| AD-3 | An approved adjustment is posted once through the ledger, and can be reversed once by a role with `inventory.reverse` |
| EX-1 | One open exception per condition and record; a repeat updates it. Related exceptions are linked parent and child |
| EX-2 | Target times: critical 4 h, high 8 h, warning 24 h |
| EX-3 | An exception whose condition still exists cannot be closed unless the warehouse manager authorises it |
| EQ-1 | Equipment that is charging, faulty, under maintenance or offline cannot be assigned; a device and a person have at most one assignment |
| EQ-2 | A faulty unit returns to service only through a work order approved by someone other than the technician |
| EQ-3 | All device behaviour is simulated. A failed or timed-out command is shown as failed and posts nothing |
| SUB-1 | A substitution needs a configured compatibility, free stock, a whole-unit conversion, an authorised role and, where the mapping requires it, the store's approval reference |
| RP-1 | A wire coil is moved to a level-1 cage position only by scanning the source pallet, with the task quantity, into a free or same-product position; reserved coils stay |

## 8a. Digital twin (built in phase 6)

- The twin only reads. It never posts stock, and an animation never creates or changes a record.
- A position is drawn as occupied only when the balances hold stock there. Reserved-empty is shown differently from occupied.
- Moving markers are drawn for recorded ledger movements between two places; their routes are estimated.
- Demonstrations run on the isolated copy (D-15, D-17). Replay rebuilds stock from the ledger and is read-only. The view always names its mode.
- Vehicles appear only when a vehicle record exists. Unit states of equipment and the conveyor are simulated.
- Fleet counts come from `src/config/fleet.ts`; units beyond them are marked "Not in fleet" and hidden, not deleted.
- A layer lists only recorded entries; a filter never changes a record. Replay and Follow Product write nothing.
- Animation is drawn between recorded states and never posts or delays a transaction.
- Colleagues' names are shown only to roles that may supervise inbound or outbound work; others see roles. Count and replenishment actions need the matching permission.

### Equipment access that is not verified

- Inventory location mapping, verified equipment accessibility, estimated movement paths and unresolved physical access are four separate statements. A mapped location says nothing about whether equipment can reach it.
- No route is verified by site survey. Access to rack faces R01–R04 is unresolved (`src/domain/access.ts`).
- R01–R04 routes are never an input to travel distance, movement speed, labour benchmarking, route optimisation or equipment productivity figures.
- Confirmed inventory transactions and recorded task start and end times may still be analysed.

## 9. KPIs and analytics (built in phase 7)

Formulas are in knowledge base §13.2 (approved). Targets: pick accuracy ≥ 99.9%, inventory accuracy ≥ 99.5%, reserve occupancy ≤ 85%, outbound dock trigger 80%.

Built in phase 7: definitions in docs/analytics/KPI_DICTIONARY.md, time and labour rules in LABOUR_MODEL.md, capacity, cost and scenario rules in the files beside them.

- Every figure comes from `src/domain/analytics`; screens do not recalculate.
- A missing value or zero denominator gives no figure, never zero.
- A scenario never changes inventory, tasks or assignments.
- A shift plan change is validated (overlap, qualification, equipment) and audited, as is every cost rate change.
- Permissions: Manager all, including cost and recommendation review; Supervisor operational, team, assignment and scheduling; Business Analyst read-only plus scenarios, without names or cost; operators their own tasks.
