# Assumptions, discrepancies and decisions

The knowledge base holds the warehouse facts: conflicts in §14, missing data in §15, operational risks in §16, working assumptions P1–P14 in §18. This file adds what the software build introduced.

## 1. Software assumptions (temporary; please confirm)

| ID | Assumption | Effect if wrong |
|---|---|---|
| A-01 | P1–P14 of the knowledge base apply | varies |
| A-02 | The floor-plan coordinates measured from the posters are accurate to about ±0.2 m (no CAD file) | digital twin positions shift |
| A-03 | The role/permission matrix in BUSINESS_RULES §4 | access rules change |
| A-04 | Stock is counted in pieces (devices, protection) and 100 m coils (wire) | unit model changes |
| A-05 | Demo stock targets the A2 average of 310 pallets (150 wire, 70 devices, 90 protection), weighted 3:2:1 by velocity; the seed gives 314 occupied positions | demo only |
| A-06 | Lane-to-SKU plan as in WAREHOUSE_CONFIGURATION §5 | demo only |
| A-07 | Supplier, user and lot names are invented demo values; only the brands CADIVI and Schneider come from the sources | demo only |
| A-08 | Resolved in 2.5: a staging spot takes one pallet | – |
| A-09 | A reversal skips the put-away weight, level and SKU-assignment checks. It still refuses a blocked location and an occupied reserve position | a restored position could break a weight or assignment rule changed since |
| A-10 | Every role may view all enquiry screens, including unit cost | some roles may need to be restricted |
| A-11 | Warehouse Manager, Shift Supervisor and System Administrator may block or unblock a location | access rules change |
| A-12 | A reversal has no time limit and needs one authorised person, who may also have made the original | a second approval or a time window would be needed |
| A-13 | Changing a SKU's weight or pack size does not re-check pallets already stored | a stored pallet could exceed a level limit unnoticed |
| A-14 | Barcodes, dimensions, costs, prices, min/max, safety stock and reorder points are generated (marked synthetic); brand: CADIVI for wire, Schneider Electric otherwise | all values and money figures are illustrative |
| A-15 | A pallet waiting more than 60 minutes for put-away is an exception | alerts too early or late |
| A-16 | Velocity and annual consumption value are extrapolated from 30 days of simulated full-pallet shipments | figures are illustrative |
| A-17 | Demo history moves full pallets only; no carton picking or replenishment is simulated | forward stock does not change over time |
| A-18 | Fragile means not above level 4; no product is marked fragile in the demo data | rule has no visible effect until a product is marked |

| A-19 | Trucks are planned 09:00–16:00 in 90-minute slots | bookings are refused or allowed wrongly |
| A-20 | Quarantine (about 4 × 5 m) holds 6 pallets | the full-quarantine exception fires at the wrong point |
| A-21 | A vehicle is late after 30 minutes; a dock wait over 60 minutes is long | exception noise |
| A-22 | A wrong destination scan is refused; another position needs a supervisor override with a reason | process differs on the floor |
| A-23 | Planning values: 18 pallets an hour per dock, 2 minutes inspection, 2.9 minutes put-away. Actuals are measured separately | the simulation is faster or slower than reality |
| A-24 | Distances to recommended positions are estimated from the floor-plan coordinates | ranking between near positions may be wrong |
| A-25 | A hold is overdue after 24 hours ("1 day") | escalation timing |

| A-26 | The 200 stores (ST-001…ST-200, "Volt Retail"), addresses, coordinates, time windows and priorities are invented | all customer data is illustrative |
| A-27 | Eight route groups around Ho Chi Minh City, with invented distances and drive times | trip plans and arrival times are illustrative |
| A-28 | Four demonstration kits: their bills of materials, weights, assembly minutes and prices are invented and not certified product sets | replace with approved BOMs |
| A-29 | Minutes not given by any source: full pallet 6, kit pick 2, packing 2.4 a carton, loading 9 a pallet, refill travel 2.3 and handling 4 | labour and finish-time forecasts are wrong |
| A-30 | Packing tolerance ±2% (from the phase 4 request); carton tare 0.4 kg, at most 20 kg | cartons are blocked or passed wrongly |
| A-31 | Goods volume: 0.06 m³ a carton, 0.02 m³ a coil or kit; vehicle 14 m³; a mixed pallet up to 900 kg | trips are over- or under-filled |
| A-32 | A lane holds 1 to 3 cartons (5 or 2 for large enclosures); a pallet face is refilled at about 15% of its maximum | refills too early or late |
| A-33 | Added demonstration accounts: 8 pickers, 2 packers, 1 loader | staffing figures are illustrative |
| A-34 | A generated order day, its timings and vehicle movements are scripted; a fixed seed gives the same orders | simulated results are not performance evidence |
| A-35 | Outbound uses the wave and refill times of the phase 4 request, not the pick blocks of the accepted schedule | forecasts differ from the shift plan |
| A-36 | A staging lane belongs to one vehicle trip until it leaves | fewer or more lanes available than in practice |
| A-37 | Receipts of the generated 30-day history (`DEMO_ASN`) are legacy movements without ASN or pallet records | inbound figures leave them out |
| A-38 | Count frequency: class A every 7 days, B 30, C 91; a recount is suggested above a 2% difference | counting effort is wrong |
| A-39 | Every stock adjustment needs a second person's approval, whatever its value; no value limits are defined | the approval process may be heavier than in practice |
| A-40 | Quarantine holds 6 pallet positions on 20 m²; monitor after 12 h, urgent after 20 h, overdue after 24 h | alerts too early or late |
| A-41 | RTV cell 90 m² at 2.4 m² a pallet; capacity tool uses 33.6 Q4 outbound pallet equivalents a day | the capacity figures change in proportion |
| A-42 | Exception target times: critical 4 h, high 8 h, warning 24 h | overdue flags are wrong |
| A-43 | Maintenance intervals by equipment type (30 to 180 days) are invented; availability uses an 8-hour day | maintenance dates and availability are illustrative |
| A-44 | Two substitution mappings (switch 1-way to 2-way, plate 2-gang to 1-gang), both needing the store's approval, are demonstration data | replace with approved mappings |
| A-45 | Staffing is 14 on shift in the standard profile and 18 in Q4 (10/2/1/1 and 13/3/1/1 by role) | labour forecasts are wrong |
| A-46 | Q4 Peak (260 orders, 5,200 lines) and Stress (300 orders, 6,000 lines) order counts are inferred at 20 lines an order | demo profiles only |
| A-47 | One shared outbound schedule: cut-off 15:00 the day before; wave 1 pick 07:00–09:00, load 09:00–11:30; wave 2 pick 09:30–13:00, load 13:30–16:00; main refill after 16:00. Replaces A-35 | forecasts differ if the accepted TF pick blocks are meant |
| A-48 | A second demonstration forklift operator was added so a relief driver exists | staffing figures are illustrative |
| A-49 | Superseded in phase 6.5: the fleet is 2 electric pallet trucks and 3 reach trucks (2 active), set in `src/config/fleet.ts`; the design documents give 6 pallet jacks (C16) | counts would need changing in that file |
| A-50 | Digital twin: rack face R01 is the leftmost of the model and section 1 is the end nearest the forklift axis | positions are shown mirrored |
| A-51 | Digital twin: the 7 pallet faces and 9 × 6 × 3 carton-flow lanes are spread evenly along the model's pick line | a face or lane is highlighted a little off its real place |
| A-52 | Digital twin: staging lanes, packing and kitting benches and equipment parking use the matching objects of the model; equipment and people are drawn at a home or task position, not tracked | a marker does not show where the unit really is |
| A-53 | Digital twin: returns door I3 is placed right of I2 | returns arrive at the wrong door on screen |
| A-54 | Digital twin: which left-annex cell holds which area is set in `src/config/annex-cells.json` | annex and RTV stock is shown in the wrong cell |
| A-55 | Digital twin: the kit buffer, which the model does not contain, is placed at the front beside packing | kit buffer stock is shown in the wrong place |
| A-56 | Digital twin: routes of moving markers follow the aisles and are estimated | the drawn path differs from the path taken |
| A-57 | The relief forklift operator is one of the existing direct staff, cross-trained | staffing figures would be wrong |
| A-58 | In the modelled rack aisles (1.7 to 2.4 m clear) the reach truck is animated along the aisle, reaching sideways | the animation would not match the real truck |
| A-59 | No cage gate is added to the model and the aisle widths are unchanged (owner decision, 14 Dec 2026); equipment routes to R01–R04 are reported as crossing the fence | those routes are drawn through a fence |
| A-60 | No distance is given for R01–R04, and put-away ranks all wire-cage faces (R01–R06) without travel distance; between equal scores R05 and R06 come first | wire pallets may be sent further than necessary |
| A-61 | No attendance is recorded: scheduled time is the planned day of the rostered staff, 07:00–16:00 | utilisation and labour cost would be wrong |
| A-62 | OTIF: on time means delivered within 2 hours of the due time | OTIF would differ |
| A-63 | Planning volumes: 40 inbound pallets and 60 replenishment movements on a standard day; replenishment handling 4 min on top of 2.3 min travel; packing 2.4 min per order | scenario hours would differ |
| A-64 | Equipment is scheduled 10 hours a day | availability, MTBF and utilisation would differ |
| A-65 | Bottleneck score weights and recommendation thresholds as in docs/analytics/SCENARIO_MODEL.md | a different order of priorities |
| A-66 | Demonstration cost rates (offered, not loaded) and the synthetic 12-month history are invented and labelled so | none, if the label is read |
| A-67 | The GitHub Pages demo uses a fixed synthetic Standard Day (14 Dec 2026) exported from a throw-away database; its analytics history is generated in the browser | the demo is labelled synthetic; figures are illustrative |
| A-68 | The Pages demo is read-only for ledger work and keeps visitor changes only in localStorage | no server exists on GitHub Pages |
| A-69 | The earlier Pages failure is attributed to uploading the repository root instead of a built site | inferred from the workflow and error text; the Actions log was not available |
| A-70 | Logo lettering is live SVG text with a Segoe UI/Inter/Arial stack | fonts could not be outlined in this environment; shapes are unaffected |

A-19 to A-25 were reviewed for phase 4 and remain unconfirmed.

## 2. Discrepancies found in this phase

| ID | Discrepancy | Provisional handling |
|---|---|---|
| C13 | `docs/Tung - Operation.docx` has refill "before 09:00, 11:30–13:30, after 16:00", pick wave 1 07:00–09:00 (30% of lines), wave 2 09:30–13:00 (70%), about 7 pickers (Q4 9–10). The newer `Tùng Flow.docx` has the schedule you accepted (10 pickers, Q4 13) | Keep the accepted schedule; it is stored as data and can be switched |
| C14 | Pick line 31.1 m (A2 p.7) vs 30.8 m (poster 1); conveyor 32 m (Tùng Flow) vs about 31 m plus 4 m spur (A2 poster III) | 31.1 m; conveyor length not used yet |
| Correction | The knowledge base read "A: 15:00" as an order class. In the source, "A" is the label for *assumption*: the 15:00 order cut-off is assumed | Corrected in the knowledge base (M15) |
| C16 | The phase 5 request lists 2 electric pallet trucks; the documents give 6 pallet jacks | Documented 6 kept; please confirm |
| Docs folder | The brief names a `/docs` folder that did not exist | Created; the two named files copied in |
| Named file | The brief names `Tung - Operation.docx`, an earlier Vietnamese draft of `Tùng Flow.docx` | Both used; newer wins on conflict |

Also in the parent folder, found but **not read**: the assignment brief (`ASM1b - Warehouse Design Project - Sem3-2026-2.docx`), documents for M1, M2 and M5, a task-distribution file and course slides.

## 3. Implementation decisions

| ID | Decision | Reason |
|---|---|---|
| D-01 | Prisma 7.10 with the better-sqlite3 adapter | the current "latest" tag is an 8.0 release candidate |
| D-02 | TypeScript 5 and TanStack Table 8 | newer majors are too recent for this toolchain |
| D-03 | Next.js Cache Components off | every screen reads live data |
| D-04 | Ledger immutability and non-negative stock enforced by SQLite triggers as well as code | protects against any other writer. The triggers are hand-written in the initial migration and must be kept in later migrations |
| D-05 | Demo persona selection instead of passwords, only when `DEMO_MODE=true` | the brief asks for Demo Mode; real sign-in is later work |
| D-06 | App listens on `localhost` only | a password-free demo must not be reachable from the network |
| D-07 | Demo data is created through the posting service | balances reconcile and rules are obeyed |
| D-08 | Demo timestamps are relative to the moment of reset | the demo always looks current |
| D-09 | Since 2.5 the menu lists all modules; unbuilt ones carry their phase number and open a page saying so | the brief asks for the full navigation |
| D-10 | Inventory, location and product lists are filtered in the browser; the ledger is filtered and paged on the server | the lists are small (hundreds to a few thousand rows); the ledger only grows |
| D-12 | The simulation runs on a copy of the database (`prisma/sim.db`), chosen by a browser cookie | recorded data cannot be overwritten; reset is a new copy |
| D-13 | A pallet on a reach truck sits in a mobile location (`RT-1`…`RT-3`) as in transit | stock is never in two places or nowhere |
| D-14 | A reservation is an `Allocation` row, not a change of stock status | physical stock stays unchanged until picking |
| D-15 | Demonstration day and fulfilment simulation run on a fresh copy of the database with a running demonstration clock | the recorded database is never changed |
| D-16 | A held quantity is never moved into or out of stock by the screens themselves; every phase 5 movement goes through the posting service | one place enforces the rules |
| D-17 | The guided phase 5 demonstrations run on the same isolated copy as the other simulations | recorded data is never changed |
| D-11 | The reversal screen runs the real reversal and rolls it back before offering the button | the screen and the posting service cannot disagree |
