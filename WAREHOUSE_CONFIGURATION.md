# Warehouse configuration

How the real warehouse is represented in the software. The machine-readable form is [src/config/layout.ts](src/config/layout.ts) and [src/server/demo-seed.ts](src/server/demo-seed.ts).

**Confidence codes:** **W** written in a source · **M** measured from a to-scale A2 poster (about ±0.2 m) · **A** assumption.

## 1. Coordinate system

- Origin: front-left corner of the 65 × 44 m warehouse. x grows to the right (towards inbound), y towards the back.
- Metres. The left wing has negative x.
- Site coordinates used in A2 and the knowledge base: **site x = warehouse x + 19** (M; matches the drop pockets at x 39.85 and 50.7 and the picker aisle x 24–79).

The posters are drawn to scale: 65 m spans 1,189 px and 44 m spans 805 px on PDF page 23 (18.3 px/m).

## 2. Site

| Item | Value | Source | Code |
|---|---|---|---|
| Site | 110 × 89.09 m = 9,800 m² | A2 p.1, poster 1 | W |
| Warehouse | 65 × 44 m = 2,860 m², clear height 10 m | A2 p.1 | W |
| Left wing | 15 × 35 m = 525 m² | A2 p.12 | W |
| Depth bands (front to back) | front 10 · pick strip 3.5 · forklift axis 4.5 · racking 26 m | A2 p.1 | W |
| Gates | Gate 1 staff and cars, Gate 2 inbound, Gate 3 outbound | A2 poster 1 | W |
| Yard | container court 41.1 m deep; outbound court ≥ 17.1 m; van waiting 180 m²; marshalling 200 m² | A2 p.18 | W |

Yard rectangles are **not yet in the database**. They will be measured when the yard module is built (phase 3).

## 3. Zones in the database

| Code | Zone | x | y | Width | Depth | Code |
|---|---|---|---|---|---|---|
| RESERVE | Reserve racking | 0 | 18 | 65 | 26 | W |
| AXIS | Forklift axis (3.3 m lane + 1.2 m refill walkway behind the lanes) | 0 | 13.5 | 65 | 4.5 | W |
| PICK | Pick strip | 0 | 10 | 65 | 3.5 | W |
| OUTBOUND | Outbound area | 0 | 0 | 15 | 10 | W/M |
| KITBUF | Kit buffer and overflow staging | 15 | 2 | 10 | 8 | M |
| KIT | Kitting | 25 | 2 | 12 | 8 | M |
| PACK | Packing | 37 | 2 | 8 | 8 | M |
| INBOUND | Inbound area | 45 | 0 | 20 | 10 | W/M |
| QUARANTINE | Quarantine and returns | 61 | 0 | 4 | 5 | M |
| WING | Left wing | −15 | 9 | 15 | 35 | M |
| CHARGING | Forklift charging | −15 | 3 | 15 | 6 | M |

A 2 m cart corridor (y 0–2, x 15–45) runs in front of kit buffer, kitting and packing.

Inside the inbound area (M): 7 staging lanes x 45–55.5, QC/LPN desk x 55.5–59, forklift lane x 59–62, charging strip x 62–63.5, staff walkway x 63.5–65.
Inside the outbound area (M): 8 staging lanes x 0–11, final-check desk x 11–15.

## 4. Reserve racking

| Item | Value | Code |
|---|---|---|
| Rack faces | 18 (D1–D18) in 10 blocks, 9 aisles of 4.5 m | W |
| Face depth | 1.1 m | M |
| Bays per face | 8 × 2.8 m, from y 20.1 to 42.5; bay 1 is nearest the axis | W/M |
| Levels | 5; beams at 0 / 1.5 / 3.0 / 4.5 / 6.0 m | W |
| Positions per bay and level | 2 | W |
| Total | **1,440 positions** | W |
| Position load | ≤ 1,000 kg (rack rated ≥ 1,100 kg) | W |
| Entry zone / rear walkway | 2.1 m / 1.5 m | W |

Face x positions (left edge, M): D1 0 · D2 5.6 · D3 6.7 · D4 12.3 · D5 13.4 · D6 19.0 · D7 20.1 · D8 25.7 · D9 26.8 · D10 32.4 · D11 33.5 · D12 39.1 · D13 40.2 · D14 45.8 · D15 46.9 · D16 52.5 · D17 53.6 · D18 59.2.

| Rows | Family | Control |
|---|---|---|
| R01–R06 | Building wire | locked cage, ID card, CCTV |
| R07–R10 | Wiring devices | |
| R11–R16 | Switching and protection | |
| R17–R18 | Spare | |

**Location code** `R08-S03-L02-P01` = rack face, section (bay), level, position (position = pallet slot 1–2, assumption). Faces D1–D18 in A2 are R01–R18 in the software (knowledge base C15).

## 5. Pick strip

| Item | Value | Code |
|---|---|---|
| Pallet faces | 7 (`PF-01`…`PF-07`), 1.3 m each, x 10–19.1 | W/M |
| Carton flow | 9 bays 2.44 m wide from x 19.1; 6 lanes × 3 picking levels = 162 lanes, 147 in use | W |
| Lane code | `CF05-L2-N4` = bay, level, lane | A |
| Conveyor | 0.6 m wide, about 31–32 m plus 4 m spur to packing | W (see discrepancy C14) |
| Refill walkway | 1.2 m, railed, 2 drop pockets | W |

Seeded lane plan (A): 17 fast non-wire SKUs have 2 lanes each; 40 slow SKUs share 113 (CB-ENC-08 has 9, WD-SK3-WH and WD-PL3-WH 3). Level 2 is filled first. The real SKU-to-lane map is missing (knowledge base M03).

## 6. Docks and other locations

| Locations | Count | Notes | Code |
|---|---|---|---|
| `DOCK-I1`, `DOCK-I2`, `DOCK-I3` | 3 | 3 × 3 m; I3 returns and spare; centres x 49, 53, 57 | W/M |
| `DOCK-O1`…`O3` | 3 | 4 m spacing; centres x 3.5, 7.5, 11.5 | W/M |
| `IN-S1-1`…`IN-S7-3` | 21 | inbound staging, 1 pallet each | W |
| `OUT-S1-1`…`OUT-S8-4` | 32 | outbound staging | W |
| `QUAR-01` | 1 | quarantine, 20 m²; 6 pallet positions assumed (A-20) | W |
| `RT-1`…`RT-3` | 3 | reach trucks as mobile locations for stock in transit | software |
| `PACK-1`, `PACK-2` | 2 | packing benches | W |
| `KIT-1`…`KIT-3` | 3 | kitting benches | W |
| `KB-01`…`KB-07` | 7 | kit buffer shelves | W |
| `RTV-01` | 1 | return-to-vendor cell, 90 m² | W |
| `WING-EMPTY-PALLET`, `-PACKAGING`, `-SUPPLIES`, `-RESERVE` | 4 | 120 / 105 / 120 / 90 m² | W |
| `V-SUPPLIER`, `V-CUSTOMER`, `V-ADJUSTMENT` | 3 | virtual ends of movements | software |

## 7. Equipment (simulated in the demo)

Seeded: 3 reach trucks (2 working, 1 spare), 3 low-level order pickers, 2 electric pallet trucks in the fleet (the design documents give 6; see knowledge base C16, set in `src/config/fleet.ts`), 1 conveyor, 1 pick-to-light controller, 1 packing scale; phase 3 adds 1 telescopic conveyor, 1 QC scale and 1 label printer. RF scanners, CCTV and ID readers are not modelled (counts conflict, C6).

Phase 5: RTV area `RTV-01` (90 m²), quarantine `QUAR-01` (20 m², 6 positions), returns dock I3. Equipment status, charging, maintenance, conveyor, pick-to-light and scale behaviour are simulated.

## 8. Working shift schedule (Vietnam time)

| Block | Time |
|---|---|
| Top-up refill | 06:00–07:00 |
| Wave 1 picking | 07:00–09:00 |
| Packing and VAS | 07:30–14:50 |
| Wave 1 loading | 09:00–11:30 |
| Wave 2 picking | 09:30–13:00 |
| Refill between waves | 11:30–13:30 |
| Wave 2 loading | 13:30–16:00 |
| Main refill | 16:00–17:00 |

Since phase 5 this is the one schedule used by waves, replenishment, staffing, analytics and simulations, stored in `ScheduleBlock`; the order cut-off is 15:00 the day before. It replaces the TF pick blocks accepted earlier (07:00–10:00, 11:30–14:30), which remain recorded in the knowledge base (C2, C13).

## 9a. Outbound operation (phase 4)

| Item | Value | Code |
|---|---|---|
| Order cut-off | 15:00 the day before delivery | A |
| Wave 1 | 30% of orders; pick 07:00–09:00, load 09:00–11:30, depart by 11:30 | request |
| Wave 2 | 70%; pick 09:30–13:00, load 13:30–16:00, depart by 16:00 | request |
| Replenishment windows | main after 16:00, top-up before 09:00, between waves 11:30–13:30, emergency any time | request |
| Staging | 8 lanes × 4 positions = 32 | W |
| Outbound docks | O1–O3 | W |
| Vehicle | 4 pallets, 2,500 kg, 14 m³ (A), 45 minutes to load | W |
| Carton-flow lane | 1 to 3 cartons unless the SKU's carton size needs another figure; editable per lane | A |
| Conveyor speed | 30 m/min | request |
| Kit buffer | 7 shelves | W |

The wave times below are the same as section 8.

## 9. Expansion (configurable, not built)

Phase 2a adds level 6 (1,728 positions) and door O4; phase 2b racks the wing (2,112).

## 10. Digital twin (phase 6)

- Model: `docs/warehouse-model/warehouse2.blend`, 1 model unit = 22 m. Audit: `docs/digital-twin/MODEL_AUDIT.md`.
- Positions of locations: `src/domain/spatial.ts` (mapping and confidence: `docs/digital-twin/SPATIAL_MAPPING.md`).
- Left-annex cells: `src/config/annex-cells.json` (provisional, editable).
- The model uses its own origin, not the front-left corner of section 1.
