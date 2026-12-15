# Implementation status

Last updated: 15 Dec 2026. Current phase: **7 (workforce management, performance analytics and decision support), built with the gaps listed below**, awaiting the owner's review. Phase 8 has not been started. Requirement-by-requirement status: REQUIREMENTS_TRACKER.md.

## Built

**Phase 1 (foundation)**

- Project set up with the requested stack.
- Database schema for all eight areas, with the append-only ledger migration.
- Posting service with compensating reversals, role checks and put-away rules.
- Demonstration seed (81 SKUs, all locations, stock built through the ledger) and reset.
- Project documentation.

**Phase 2 (this update)**

| Screen | What it does |
|---|---|
| All screens | navigation, demo persona switch, Demo Mode banner, scan-or-type lookup, shared status colours and data-class badges |
| `/` | ledger integrity, four figures, latest transactions, permissions, roadmap, design parameters |
| `/trace` | finds an LPN, location, SKU, lot or transaction from a scanned or typed code |
| `/inventory` | every stock position; search, filter, sort, 50 rows a page |
| `/transactions`, `/transactions/{id}` | the ledger, filtered and paged; full record; reversal with reason and confirmation |
| `/lpns/{code}`, `/lots/{id}` | where it is now and its history, oldest first |
| `/locations`, `/locations/{code}` | location master, contents, history; block and unblock with a reason |
| `/products`, `/products/{code}` | SKU master, stock, history; edit by Warehouse Manager or System Administrator |

Changes to products and locations are written to an audit log and shown on the record.

**Not built:** creating or deleting SKUs, locations, suppliers or users; label printing; export. Tables for later phases (yard, orders, tasks, counts, returns, devices, labour, forecasting) exist but hold no data except equipment. **No operational module is built.**

**Defect from phase 1, fixed:** a reversal could put a second pallet into an occupied reserve position, or stock into a blocked location. Both are now refused and covered by a test. Reversing a quality hold now also closes its hold record.

**Phase 2.5 (foundation review and redesign)**

| Screen | What changed |
|---|---|
| All | new design system, grouped sidebar (compact mode), top bar with Ctrl+K search, notifications, role switch; loading and error states |
| `/` | Control Tower: figures, map, exceptions, material flow, charts, period, category and zone filters |
| `/map` | floor plan with stock shading per rack face |
| `/inventory` | eight views: overview, SKU, location, LPN, lot, condition, ageing, exceptions |
| `/products` | SKU Intelligence: full product fields, create and edit |
| `/locations` | status, capacity, occupancy, load, last movement |
| `/journey` | Product Journey (replaces `/trace`, which redirects) |
| `/transactions` | CSV export |
| `/settings` | audit log, design parameters, roles, shift schedule, roadmap |
| `/planned/{module}` | says what each unbuilt module will do and in which phase |

Data: new product and location columns (migration `foundation_review`); location codes are now `R01-S01-L01-P01`; the demo history now covers 30 days of full-pallet dispatch and replenishing receipts.

**Not built:** deleting SKUs; creating locations, suppliers or users; label printing; simulation controls. Tables for later phases hold no data except equipment. **No operational module is built.**

**Phase 3 (yard, inbound, quality, put-away)**

| Screen | What it does |
|---|---|
| `/yard`, `/yard/board` | yard figures, dock board (I1, I2 working; I3 and O1–O3 shown only), waiting queue with priority |
| `/yard/calendar` | day and week calendar; book, reschedule, cancel; overlap and arrival-window checks |
| `/yard/vehicles`, `/yard/history`, `/yard/visit/{id}` | gate register, check-in, gate-out, timeline and durations per vehicle |
| `/inbound` | inbound figures, live pipeline, charts, supplier punctuality, KPI definitions |
| `/inbound/asn`, `/inbound/asn/{no}` | ASN entry and reconciliation |
| `/inbound/receiving` | 21-position staging board, receiving, repalletising |
| `/inbound/quality`, `/inbound/quarantine` | checklist, partial acceptance, photo, holds and their decisions |
| `/inbound/putaway`, `/inbound/task/{id}` | board and table; recommended positions; accept, scan, pick up, confirm |
| `/inbound/pallet/{code}`, `/inbound/history` | pallet record, printable label preview, completed work |
| `/inbound/simulation` | scenarios A–E in an isolated copy of the data |

Also changed: Control Tower (critical banner, three main figures, inbound strip), inventory overview, warehouse map (dock, staging, quarantine and put-away state; upright rack labels), global search (ASN, PO, appointment, receiving, inspection, quarantine, put-away task, vehicle), location status "Reserved", audit log columns. Data: migration `inbound_operations`; `npm run db:upgrade` adds inbound demonstration data to an existing database without resetting it.

**Not built or partial**

| Item | State |
|---|---|
| Employee and equipment status board | statuses are used to allow or refuse assignment; no screen lists every person and truck |
| Dual-cycle (put-away with replenishment) recommendations | not built; needs replenishment (phase 4) |
| Camera or hardware scanner | keyboard input and labelled demo scans only |
| Printing | label preview uses the browser's print; no printer integration |
| Supplier notification of damage | not sent; no ERP interface |
| Returns to vendor | a hold can be marked for transfer; processing is phase 5 |

**Phase 4 (order fulfilment to proof of delivery)**

| Screens | What they do |
|---|---|
| `/orders`, `/orders/list`, `/orders/new`, `/orders/{no}` | pipeline, manual, generated and CSV orders, edit before release, cancel with stock return, journey and genealogy per order |
| `/orders/allocation`, `/orders/backorders`, `/orders/customers` | FIFO reservation, shortages, 200 synthetic stores on 8 routes |
| `/replenishment`, `/replenishment/locations`, `/replenishment/tasks` | triggers, priority queue with reasons, scanned steps, emergency and history |
| `/picking`, `/picking/live`, `/picking/line` | two waves with labour forecast, live board, plan and rack elevation of the forward line |
| `/picking/workstation`, `/picking/wire`, `/picking/exceptions` | pick-to-light and pick-and-pass (simulated), coil picking, exceptions |
| `/packing`, `/packing/station`, `/packing/kitting`, `/packing/kits`, `/packing/qc` | count, weight check, seal and label preview, kit work orders and BOMs, final QC |
| `/outbound`, `/outbound/staging`, `/outbound/loading`, `/outbound/dispatch` | 32-position staging board, loading in reverse stop order, dispatch, tracking, proof of delivery |
| `/outbound/analytics`, `/outbound/simulation` | measures from recorded events; scenarios A–G and Prepare Demo Day |
| `/resources` | who is working on what, and where work queues |

Also changed: Control Tower (outbound strip, wave progress), warehouse map, global search, Product Journey, inventory views (reservations count as allocated), exceptions, sidebar. Data: migration `outbound`; `npm run db:upgrade` adds customers, routes, workers and kit definitions to an existing database and posts no movement.

**Not built or partial (phase 4)**

| Item | State |
|---|---|
| Product substitutions | not built; a shortage becomes a backorder |
| Refilling coils into level-1 cage positions | not built; coils are picked from reserve |
| Weight verification and delivery routes | part of the packing workstation and of "Customers and routes", not separate tabs |
| Import of real master data | CSV import covers orders only |
| Dispatch photo | not captured |
| Scenario E (Q4 peak) | an aggregate calculation, not a played day |
| Timings, conveyor and vehicle movement in simulations | scripted and schematic, not measured |
| Printing, scanners, scales, pick-to-light, conveyor, GPS | simulated; no hardware connected |

**Phase 5 (reverse logistics, inventory control, exceptions, equipment and WCS)**

| Screens | What they do |
|---|---|
| `/returns`, `/returns/list`, `/returns/case/{no}`, `/returns/history` | overview, customer returns of eight kinds, approval, collection, gate, timeline |
| `/returns/receiving`, `/returns/inspection`, `/returns/quarantine` | receipt at I3, checklist and split dispositions, one quarantine view with age bands |
| `/returns/rtv`, `/returns/rma`, `/returns/analytics` | vendor-return cell, claims, settlement, collection and dispatch, measures with their definitions, capacity planner |
| `/control`, `/control/planning`, `/control/counts/{no}`, `/control/variance`, `/control/approval`, `/control/history` | count planning, blind count, investigation, recount, approval and posting |
| `/exceptions` | one register from all sources, queue and board, parent and child, verification and closure |
| `/equipment` and its board, conveyor, PTL, scales, maintenance, downtime and WCS pages | status, assignment, work orders, availability, command log of a simulated WCS |
| `/returns/simulation` | guided demonstrations A–G on an isolated copy: play, pause, next event, next stage, accelerate, reset, exit, before and after |

Also changed: substitutions, coil refill to level-1 cage positions, dispatch photographs, staffing profiles, one shared schedule, demo-day profiles, Control Tower, map, Product Journey, search, sidebar, I3 in yard and resources. Data: migration `control`, additive; `npm run db:upgrade` adds master data and posts no movement.

**Phase 4 carry-overs:** substitution, cage coil refill, dispatch photographs, staffing, shared schedule and demo profiles are built.

**Partial or not built (phase 5)**

| Item | State |
|---|---|
| Destruction of scrap | a second person approves the disposal request; no certificate or carrier workflow |
| Equipment utilisation and MTBF | shown only for units with recorded task times; otherwise "not available" |
| Camera capture | photographs are file uploads |
| Supplier, ERP, e-mail and device interfaces | simulated; nothing is sent or connected |
| Demonstration C of this phase | a planning calculation, no stock moves |

**Phase 6 (hybrid 2D and 3D digital twin)**

- `/map` is now the Warehouse Digital Twin: 3D from the supplied Blender model and a 2D plan over one spatial model and one selection.
- Site, warehouse and rack levels; 14 layers; location, vehicle, equipment and worker drawers; Follow Product; live, demonstration and replay modes; 12-scene presentation.
- Export pipeline in `scripts/blender/`, documents in `docs/digital-twin/`. No database schema change.

Verified on 14 Dec 2026: `npm run check` passed (155 tests in 10 files); browser checks and measured performance in `docs/digital-twin/PERFORMANCE_REPORT.md`; recorded stock unchanged by the twin.

Gaps: no roof model (outline only); equipment and people are not tracked; one estimated route network for all vehicle types; no departure animation for a dispatched vehicle; layer filtering is limited to the layer's own colours and zone list; replay reconstructs stock only; level of detail covers pallet loads only; fullscreen could not be exercised by the automated browser; no test on a physical phone or tablet.

## Verified on 13 Dec 2026

| Check | Result |
|---|---|
| `npm run check` (lint, type check, tests, production build) | pass |
| Automated tests | 134 in 9 files: 86 from phases 1–4 and 48 in `tests/phase5.test.ts`, including all seven scenarios and a 200-order day; no earlier test removed or weakened |
| Recorded database | before and after: 1,992 transactions, 493 balance rows, every SKU, lot, location, licence plate, condition and unit row identical; 0 ledger mismatches. Pieces and coils are reconciled separately (`node scripts/reconcile.mjs`) |
| Browser, through the forms (simulated copy) | gate check-in and receipt at I3, split inspection, repack, RTV transfer, claim, supplier response, collection to dispatch, credit note, conveyor failure, fault report, count planning, blind count, adjustment request and approval by a second role |
| Browser, demonstrations | A and G played to the end; B–F covered by tests |
| Browser, demonstration day of 200 orders and 4,000 lines | prepared in about 2 minutes; 14 pages answered in under 1.2 s |
| Browser, layout | 20 new pages without sideways page scroll at 375, 768, 1366 and 1920 px after one top-bar fix |

Not verified: real devices, camera, printed labels, keyboard-only and screen-reader use, several people working at once, restocking put-away through the screens (covered by scenario A), 260- and 300-order days on screen (prepared on a copy by a temporary test), the release button on the count page.

Fixed during verification: a full staging pallet could be suggested and then refused (rounding), which made the 200-order day fail on the recorded data; no banner was shown during the phase 5 demonstrations.

Backups made before phase 5: `backups/dev-before-phase5-20261213-222536.db`, `backups/totals-before-phase5.json`, `backups/code-before-phase5/`.

## Phase 6.5 (14 Dec 2026)

Built: spatial validation mode, tests and report; geometry corrections in a new web model (`warehouse-static-r2.glb`, the Blender file and first export unchanged); fleet of 3 reach trucks and 2 pallet trucks; truck, pallet and station-by-station conveyor animation; scenario H; layer filters with source records; people and equipment detail; event-type replay and a fuller Follow Product panel; view switches; a 12-scene presentation with three paces.

Verified: `npm run check` (173 tests and production build); headless and visible Microsoft Edge (screenshots, frame rates, 2D/3D switching, missing model file, tablet and phone widths, full screen). Details in docs/digital-twin/.

### Known spatial limitation, needs verification on site

Equipment access to rack faces R01–R04 (320 reserve positions) is **unresolved**: the model's cage fence has one door and the real gates are unknown. The route check **fails** (18 of 232 routes) and stays failed. No distance is given for these faces and they are excluded from travel, speed, benchmark, routing and productivity figures; put-away ranks cage faces without travel. No equipment route anywhere is surveyed. The model's rack aisles (1.7–2.4 m) also differ from the 4.5 m in A2 p.5. To close: measure the gates and aisle widths, then update the model and `src/domain/access.ts`.

Limits: forklift and loading motion is tested but not reviewed continuously on screen; positions are not surveyed; no real phone, tablet or projector was used.

## Phase 7 (15 Dec 2026)

Built: Workforce Management (live board, directory and profile, performance, shift planning, assignment, labour calculator, history); Performance Analytics (executive, inbound, outbound, material flow, capacity, inventory, quality, equipment, cost); Decision Support (bottlenecks, what-if, recommendations, reports with CSV/Excel/print, KPI dictionary); analytics layers in the digital twin; workforce summary on the Control Tower. One calculation service (`src/domain/analytics`) feeds all of them. A seeded 12-month synthetic history is kept in memory, apart from the records.

Database: four new tables (ScheduleAssignment, CostParameter, SavedScenario, RecommendationState) and an index on Task.completedAt (migration `20261214000000_analytics`). Backup before it: `backups/dev-before-phase7.db`; inventory reconciled afterwards with no difference.

Verified: see docs/analytics/ANALYTICS_VALIDATION.md.

Gaps: no product-category or fulfilment-method filter; not every process stage is in material flow; information icons only on headline figures; affected orders as a table; overtime not costed; no cost rates entered, so cost figures on the records are blank until entered; the recorded data has no orders, counts or equipment failures.

## Rebrand and GitHub Pages demo (16 Dec 2026)

Rebrand: the product is now **SOCKET-ROCKET WMS** (tagline *Electrical Distribution Intelligence*): new vector logo set in `public/brand/` (horizontal light and dark, icon, compact icon, favicon), sidebar, mobile header, browser tab titles ("SOCKET-ROCKET WMS | Control Tower"), metadata, export file names, licence-plate label, report headers and footers, Presentation Mode. Internal identifiers (cookie names, storage keys, database holder, test temp prefix, preview server names) keep their original spelling so nothing breaks. Logo text is live SVG text, not outlined paths.

Pages demo: a separate Vite build (`static-demo/`, `vite.config.pages.ts`) with a synthetic browser dataset; see [docs/pages-demo/README.md](docs/pages-demo/README.md). The full application is unchanged in behaviour. `static.yml` was replaced by a build job and a deploy job.

Gaps: the demo is read-only for ledger work; some sub-screens show the module's main table; guided ledger simulations are not available; the 3D scene needs WebGL2 (2D fallback otherwise).

## Known issues

| Issue | Impact |
|---|---|
| In the Claude desktop preview pane, the development server's hot reload cannot connect and the page reloads repeatedly | development only; use the production preview (`voltflow-prod` in `.claude/launch.json`) after `npm run build`. Not tested in an ordinary browser |
| `npm audit` reports 3 high findings, all from `effect` inside the Prisma command-line tool | development tool only, not the running app; the offered fix downgrades Prisma |
| No real authentication | Demo Mode only |
| The older demo history has receipts with no ASN or pallet record. They are labelled legacy movements; no documents or timestamps were invented | inbound figures leave them out; the ledger and Control Tower include them |
| Preparing a demonstration day takes about 30 s for 40 orders, about 2 minutes for 200 and longer for 260 or 300; the page shows no progress bar | prepare large days before presenting |
| Tests seed a database and copy it per case; on a busy computer setup can exceed its limit, and the phase 5 file alone takes about 100 s | run `npm run check` with the app server stopped |
| Acting by hand while a simulation is playing can leave a scripted step impossible | the simulation logs the refusal, retries and then gives up on that step; use Reset scenario |
| The folder is not a git repository | no version history to protect working features; tests are the only guard |

- The *Standard Day* demonstration generator (`prepareDay`) fails on some dates (seen for 16 Dec 2026: "2 handling units of these orders are not on the vehicle", code NOT_LOADED) because it seeds from the date. It passes for 14 Dec 2026, which the Pages dataset uses. Not fixed here; to be investigated.

## Roadmap

Each phase ends with: status updated, tests run, assumptions reported, earlier features still passing.

| Phase | Scope | Done when |
|---|---|---|
| 1 ✔ | Foundation | above |
| 2 ✔ | App shell and navigation, design tokens, master data, inventory enquiry, LPN/lot/location traceability, reversal screen | any pallet's history can be followed and a mistake reversed by an authorised role |
| 2.5 ✔ | Foundation review, enterprise interface, inventory views, Product Journey | tracker reviewed by the owner |
| 3 ✔ | Yard and dock, ASN, gate check-in, receiving, QC and hold, directed put-away, handheld scan screens | a delivery goes from gate to rack |
| 4 ✔ | Simulated OMS orders, waves, replenishment, picking, packing, kitting, staging, loading with weight check | an order goes from release to departure |
| 5 ✔ | Returns and RTV, cycle counts with approval, exceptions, WCS simulator and monitoring | exceptions can be raised, investigated and closed |
| 6 ✔ | Hybrid 2D and 3D digital twin, live view, demonstrations, replay, presentation | owner review |
| 7 ✔ | Labour planning and productivity, KPI and BI dashboards | every KPI traces to transactions |
| 8 | Demand history, forecasting, inventory intelligence, supplier and carrier scorecards | forecasts and scores are explainable |
| 9 | Final integration, end-to-end testing, UI refinement, performance, presentation mode | a guided demonstration runs from start to finish |

## Needed from the owner before later phases

| Needed by | Item |
|---|---|
| Before real use | receiving tolerances, label format, dock hours, quarantine capacity (assumed for now, see ASSUMPTIONS) |
| Before real use | real store list and routes, order history, pick-location min/max, weight tolerance, kit bills of materials (synthetic now, ASSUMPTIONS A-26 on) |
| Before real use | count tolerances and approval limits, RTV and quarantine capacities, maintenance intervals, substitution mappings (assumed, A-38 on) |
| Phase 8 | real or sample order history, otherwise it will be generated and labelled simulated |

Also useful at any time: CAD drawings and capacity model v9.
