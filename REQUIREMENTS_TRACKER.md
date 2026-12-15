# Requirements tracker

Last updated: 13 Dec 2026, after phase 4. Update this file at the end of every phase.

**Status:** Done · Partial (works, with the named gap) · Planned (not built; the screen says so).
**Testing:** T = automated test · B = checked in a browser · – = nothing to test yet.

## Continuity and design

| ID | Requirement | Phase | Status | Module | Remaining work | Testing |
|---|---|---|---|---|---|---|
| R01 | Keep phase 1–2 features, ledger and business rules | 2.5 | Done | all | – | T, B |
| R02 | Persistent requirements tracker | 2.5 | Done | this file | – | – |
| R03 | Phase 9: integration, end-to-end testing, refinement, performance, presentation mode | 9 | Planned | roadmap | all of phase 9 | – |
| R04 | Central design system: palette, Inter, tabular numbers, compact panels | 2.5 | Done | `globals.css`, `components` | – | B |
| R05 | Sidebar with five groups and 17 modules, compact mode, alert badges, unbuilt modules marked | 2.5 | Done | shell | – | B |
| R06 | Top bar: breadcrumbs, warehouse, search, shift, clock, Demo Mode, notifications, user and role | 2.5 | Done | shell | warehouse selector has one warehouse | B |
| R07 | Global search (Ctrl+K), grouped by type | 2.5 / 3 / 4 | Done | search | – | T, B |
| R08 | Usable at 1920, 1440, 1366, tablet and mobile | 2.5 | Done | all | real devices not tried | B |

## Reusable components

| ID | Requirement | Phase | Status | Remaining work | Testing |
|---|---|---|---|---|---|
| C01 | KPI cards, trend, benchmark, progress bars, badges, alert panels, charts, timeline, drawer, dialog, toast, loading, error and empty states | 2.5 | Done | – | B |
| C02 | Tables: search, sort, multi-filter, chips, columns, paging, sticky header, selection, CSV, row drawer and menu, reset | 2.5 | Done | the movement ledger is filtered and paged on the server, with fewer controls | B |
| C03 | Date range and searchable dropdowns | 2.5 | Partial | custom range on the Control Tower only; searchable input on Product Journey only | B |
| C04 | Barcode scanning input, image preview | 2.5 | Partial | keyboard-wedge input only; illustrations, no product photographs | B |

## Control Tower

| ID | Requirement | Phase | Status | Remaining work (integration needed) | Testing |
|---|---|---|---|---|---|
| T01 | Reserve utilisation and dock-to-stock with trend and drill-down | 2.5 | Done | no dock-to-stock target agreed | T, B |
| T02 | Orders dispatched, fill rate | 4 | Done | – | T, B |
| T03 | Picking productivity | 4 | Done | from simulated task times | T, B |
| T04 | Critical exceptions card and panel | 2.5 / 3 | Done | equipment device events (phase 5) | T, B |
| T05 | Warehouse overview map | 2.5 | Done | static plan with stock shading; live movement in phase 6 | B |
| T06 | Material flow with routes, WIP, completed, time, throughput, bottleneck | 2.5 / 3 / 4 | Partial | picking and packing have counts but no average time on the Control Tower | B |
| T07 | Charts: hourly in/out, utilisation trend, workforce by role, recent transactions | 2.5 | Done | workforce shows movements by role, not hours (7) | B |
| T08 | Charts: planned vs actual orders, wave progress | 4 | Partial | wave progress shown; no planned-versus-actual order chart | B |
| T09 | Period, category and zone filters | 2.5 | Done | – | T, B |

## Product master and inventory

| ID | Requirement | Phase | Status | Remaining work | Testing |
|---|---|---|---|---|---|
| P01 | Full product fields, list, detail, create, edit, validation, permissions; synthetic data marked | 2.5 | Done | verified specifications and images from the team | T, B |
| P02 | Views: overview, SKU, location, LPN, lot, condition, movement, ageing, exceptions | 2.5 | Done | – | T, B |
| P03 | Buckets without double counting | 2.5 | Partial | "returned" and "in transit" stay zero until phases 4–5 post such stock | T |
| P04 | Location detail: capacity, occupancy, load, contents, tasks, status | 3 | Done | put-away tasks only | T, B |
| P05 | Location code `R01-S01-L01-P01` | 2.5 | Done | team to confirm (knowledge base C15) | T, B |

## Product Journey and data integrity

| ID | Requirement | Phase | Status | Remaining work | Testing |
|---|---|---|---|---|---|
| J01 | Timeline by SKU, LPN, lot, shipment, ASN or order, only real events | 3 / 4 | Done | – | T, B |
| J02 | Event fields | 2.5 | Partial | equipment is "not recorded" until tasks and WCS (3, 5) | B |
| J03 | Genealogy: split, consolidation, repack, kit, components, returns | 4–5 | Partial | returns phase 5 | T |
| I01 | Single ledger, unique IDs, history, permissions, no negative stock | 1 | Done | – | T |
| I02 | Unit of measure check, no duplicate posting or reservation, concurrency | 2.5 | Done | unit check applies when a caller supplies a unit | T |
| I03 | Storage rules: 1,000 kg, ≥ 930 kg low, level 5, fragile, wire cage, one pallet per spot | 2.5 | Done | lane capacity is shown, not enforced | T |
| I04 | FIFO by receipt date | 2.5 / 4 | Done | enforced at allocation | T |
| I05 | Authorised adjustments | 5 | Planned | approval workflow (ledger supports the movement) | – |

## Demonstration data and simulation

| ID | Requirement | Phase | Status | Remaining work | Testing |
|---|---|---|---|---|---|
| S01 | Benchmarks, assumptions, synthetic, calculated and recorded data told apart | 2.5 | Done | – | B |
| S02 | Simulation engine: start, pause, reset, 1×/5×/20×/60× | 3 / 4 / 5 | Partial | WCS simulation in phase 5 | T, B |
| S03 | Scenarios: normal, Q4 peak, delayed inbound, QC failure, shortage, breakdown, returns | 3–5 | Partial | returns phase 5 | T, B |

## Phase 3: yard, inbound, quality, put-away

Numbers are the sections of the phase 3 request.

| ID | Requirement | Status | Remaining work | Testing |
|---|---|---|---|---|
| §1 | Inbound journey with exception routes, shared data | Done | – | T, B |
| §2 | Interface refinements | Done | – | B |
| §3–§4 | Navigation, yard control centre, dock board, queue | Done | – | B |
| §5 | Calendar, ASN, reconciliation | Done | operating window and one-large-supplier rule are assumptions | T, B |
| §6 | Gate 2 check-in and timestamps | Done | – | T |
| §7 | Unloading, repalletising, 21-position staging | Done | – | T, B |
| §8–§9 | Receiving, quality, quarantine | Done | supplier notification not sent | T, B |
| §10 | LPNs, label preview, split | Done | no printer or scanner hardware | T, B |
| §11–§12 | Rule-based put-away and tasks | Done | dual-cycle advice with phase 4 | T, B |
| §13 | Equipment and employees | Partial | no status board | T |
| §14–§15 | Inbound overview, Control Tower, map, search | Done | staging trend is today only | B |
| §16 | Guided simulation A–E | Done | B played in the browser; others by test | T, B |
| §17 | Roles and audit | Done | – | T, B |
| §18 | Acceptance tests | Done | real devices not tried | T, B |

## Visibility, BI, prediction, decision support, presentation

| ID | Requirement | Phase | Status | Testing |
|---|---|---|---|---|
| V01 | Material movement tracking, product journey | 2.5 | Done (recorded movements only) | T, B |
| V02 | Real-time monitoring, digital twin | 6 | Partial: static map | B |
| V03 | Vehicle lifecycle | 3 | Done (inbound) | T, B |
| V04 | Employee task status | 3–4 | Done | Resource Board; workforce analytics phase 7 | B |
| V05 | Equipment status, congestion | 5–6 | Planned | – |
| V06 | Bottlenecks, queue waiting, processing and travel time | 4, 7 | Done except measured travel time | T, B |
| B01 | Space utilisation, ageing, sales velocity, ABC | 2.5 | Partial: ABC classes are stored, not recalculated | T |
| B02 | History, period comparison, zone capacity, turnover, labour productivity | 7 | Done; turnover needs cost of goods sold, not supplied | T, B |
| B03 | Pick accuracy, fill rate, OTIF, return and defect rate | 7 (data from 3–5) | Partial: fill, OTIF, accuracy, returns and defects; no separate pick-accuracy figure | T, B |
| B04 | Supplier, carrier and customer satisfaction scores | 8 | Planned | – |
| F01 | Demand forecast, stockout, replenishment and capacity recommendations, slotting | 8 | Planned | – |
| F02 | Labour demand, delay prediction | 7–8 | Partial: labour demand calculator; no delay prediction | T, B |
| D01 | Prioritised alerts with next action | 2.5 | Done | T, B |
| D02 | What-if, recommendation centre, root cause, current vs proposed | 8 | Done in phase 7 (rules and arithmetic, not simulation) | T, B |
| X01 | Fullscreen, guided demo, walkthrough, reports, before/after, demo data controls | 9 | Planned (CSV export and `npm run db:reset` exist now) | – |

## Phase 4: fulfilment, replenishment, picking, packing, VAS, outbound

Numbers are the sections of the phase 4 request.

| ID | Requirement | Status | Remaining work | Testing |
|---|---|---|---|---|
| §1 | Backup, preserved data, legacy receipts, demo day, shared task assignment | Done | – | T, B |
| §2–§4 | Lifecycle, operating profile, synthetic customers, orders and kits | Done | real master data | T, B |
| §5 | Navigation | Done | weight verification and routes are inside other screens | B |
| §6 | Order management and CSV import | Done | – | T, B |
| §7 | Allocation | Partial | no substitutions | T, B |
| §8 | Wave planning and labour forecast | Done | – | T, B |
| §9 | Replenishment | Partial | no coil refill to level-1 cage positions | T, B |
| §10–§11 | Forward picking line and pick-to-light workstation | Done | hardware simulated | T, B |
| §12 | Full carton, pallet and wire picking | Done | – | T, B |
| §13 | Packing and weight check | Done | scale and printer simulated | T, B |
| §14 | Kitting and disassembly | Done | – | T |
| §15 | Final QC | Done | – | T |
| §16 | Staging board | Done | – | T, B |
| §17 | Loading and dispatch | Partial | no dispatch photo | T, B |
| §18 | Delivery and proof of delivery | Done | returns received in phase 5 | T, B |
| §19 | Resource board and bottlenecks | Done | no automatic reassignment, as asked | B |
| §20 | Control Tower, map, journey, search, notifications | Done | – | T, B |
| §21 | Outbound performance analytics | Done | simulated sample only | B |
| §22 | Fulfilment simulation A–G | Partial | E is an aggregate calculation; B played in the browser, A–D, F, G by test | T, B |
| §23 | Interface and sizes | Partial | 1920 px and tablet not re-checked on the new screens | B |
| §24 | Tests | Done | real devices not tried | T, B |
| §25 | Documentation | Done | – | – |

## Phase 5: reverse logistics, inventory control, exceptions, equipment and WCS

Numbers are the sections of the phase 5 request. Phase 4 items §7, §9, §17 and §23 marked partial above are closed here (substitution, coil refill, dispatch photo, screen sizes).

| ID | Requirement | Status | Remaining work | Testing |
|---|---|---|---|---|
| §1 | Backup, preserved data, reconciliation, one posting service | Done | – | T, B |
| §2 | Carry-overs: substitution, cage coils, photographs, staffing, schedule, demo profiles | Done | camera capture is a file upload | T, B |
| §3–§4 | Navigation: returns, inventory control, exceptions, equipment | Done | – | B |
| §5–§9 | Returns overview, customer returns, I3, inspection, quarantine | Done | – | T, B |
| §10–§12 | RTV cell, supplier claims, capacity tool | Done | supplier side simulated | T, B |
| §13–§15 | Cycle counts, blind count, adjustments with separated duties | Done | – | T, B |
| §16 | Exception Centre | Done | – | T, B |
| §17–§21 | Equipment, WCS, conveyor, PTL, scales, maintenance | Done | all devices simulated; some measures lack data | T, B |
| §22 | Control Tower, map, journey, search | Done | – | T, B |
| §23 | Analytics with definitions | Done | simulated sample only | B |
| §24 | Guided demonstrations A–G | Done | A and G played in the browser, the rest by test | T, B |
| §25 | Interface and sizes | Done | keyboard and screen reader not checked | B |
| §26 | Permissions and audit | Done | no real sign-in | T |
| §27 | Tests and browser checks | Partial | restocking put-away not done through the screens | T, B |
| §28 | Documentation | Done | – | – |

## Phase 6: hybrid 2D and 3D digital twin

Numbers are the sections of the phase 6 request. T = automated test, B = browser check.

| ID | Requirement | Status | Remaining work | Testing |
|---|---|---|---|---|
| §1–§2 | Pre-flight and reference model, data preserved | Done | – | T |
| §3 | Model inspection and audit | Done | – | – |
| §4 | Export pipeline and validation | Done | – | B |
| §5 | 2D and 3D over shared model and selection | Done | – | T, B |
| §6 | Spatial mapping and manifest | Done | provisional mappings to confirm | T |
| §7 | Workspace, toolbar, panels, drawer | Done | – | B |
| §8 | Levels, presets, camera | Done | – | B |
| §9 | Rack and pallet view | Done | exploded levels and level filter checked less than the rest | T, B |
| §10 | Inbound | Done | door I3 provisional | B |
| §11 | Forward picking and conveyor | Partial | no per-carton stop animation at each station | B |
| §12 | Packing, VAS, outbound | Partial | no departure animation; kit and BOM detail stays on the packing screens | B |
| §13 | Returns, quarantine, RTV | Partial | returns detail stays mostly on the returns screens | B |
| §14 | Movement network | Partial | one network for all vehicle types; routes estimated | T, B |
| §15 | Fourteen layers | Partial | filters and drill-down limited | T, B |
| §16 | Workforce and equipment | Partial | positions not tracked; history on the equipment screens | T |
| §17 | Follow Product | Done | – | T, B |
| §18 | Historical replay | Partial | stock only | T, B |
| §19 | Recorded, demo, replay modes | Done | – | T, B |
| §20 | Presentation | Done | timed lengths not measured end to end | B |
| §21 | Visual design | Done | – | B |
| §22 | Performance | Partial | see PERFORMANCE_REPORT.md | B |
| §23 | Tests and browser checks | Partial | fullscreen and physical devices untested | T, B |
| §24 | Documentation | Done | – | – |

## Phase 6.5: refinement, spatial validation, operational animation

Numbers are the sections of the phase 6.5 request. T = automated test, B = browser check.

| ID | Requirement | Status | Remaining work | Testing |
|---|---|---|---|---|
| §1 | Fleet, staffing, schedule, provisional layout | Done | 6 pallet jacks in the design documents remains a recorded conflict | T |
| §2 | Spatial validation mode and report | Done | one check fails: routes cross the cage fence | T, B |
| §3 | Geometry reconciliation | Partial | rack aisle width and cage gates not corrected | T |
| §4 | Visual quality and view switches | Done | subjective; owner review | B |
| §5 | Truck arrival and departure | Done | motion not reviewed continuously | T, B |
| §6 | Forklift and pallet movement | Partial | motion not reviewed continuously on screen | T |
| §7 | Pick-and-pass | Done | – | T, B |
| §8 | Outbound loading and departure | Partial | loading not watched frame by frame | T |
| §9 | Returns and RTV | Partial | RTV collection vehicle not drawn; no restock or repack animation of its own | T, B |
| §10 | Layer filters and drill-down | Done | – | T, B |
| §11 | Employees and equipment | Done | positions are last confirmed, not tracked | T, B |
| §12 | Replay by event type | Partial | past vehicle and employee positions not drawn | T, B |
| §13 | Follow Product | Done | – | T, B |
| §14 | Presentation and full screen | Done | timed lengths not measured end to end | B |
| §15 | Performance | Done | not measured on the presentation computer or a projector | B |
| §16 | Tests, screenshots, documents | Done | physical devices untested | T, B |
| §17 | Keep model, fence and aisles unchanged; record R01–R04 access as a known limitation | Done | **needs site verification**: cage gates and aisle widths | T |
| §18 | Separate mapping, accessibility, estimated paths and unresolved access | Done | – | T, B |
| §19 | Exclude R01–R04 routes from distance, speed, benchmark, routing and productivity figures | Done | Phase 7 analytics must use `src/domain/access.ts` | T |
| §2 (check) | Equipment routes stay clear | **Failed, known limitation** | real gate positions | T |

## Phase 7: workforce, analytics and decision support

T = automated test, B = checked in the browser. Gaps are in docs/analytics/ANALYTICS_VALIDATION.md.

| § | Requirement | Status | Testing |
|---|---|---|---|
| §1–2 | Preserve data and features; backup; geometry unchanged; provenance | Done | T, B |
| §3 | One analytics service; data coverage | Done | T |
| §4–7 | Workforce board, profile, shift planning | Done | T, B |
| §8–10 | Benchmarks, time analysis, demand calculator | Done | T, B |
| §11 | Executive dashboard | Partial: two filters missing | B |
| §12 | Material flow | Partial: some stages absent | T, B |
| §13 | Bottlenecks | Partial: affected orders not a timeline | T, B |
| §14–16 | Capacity, inventory and quality, equipment | Done; thin on recorded data | T, B |
| §17 | Cost | Partial: overtime not costed; no rates entered | T, B |
| §18–19 | Simulator, recommendations | Done | T, B |
| §20 | Reports and history | Done; Excel and print not opened in those programs | T, B |
| §21 | KPI dictionary | Partial: 16 entries; icons not on every chart | B |
| §22–24 | Twin layers, interface, permissions and audit | Done | T, B |
| §25–26 | Tests, browser checks, documents | Done; no physical devices | T, B |

