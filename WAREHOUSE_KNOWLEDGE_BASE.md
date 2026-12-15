# Warehouse Knowledge Base: Electrical Supplies Distribution Centre (Sóng Thần IP)

**Version:** 1.0 (baseline, approved by the owner on 13 Dec 2026)  
**Date:** 13 Dec 2026  
**Scope:** analysis of the reference documents only. No application code or UI design.  
**Project type:** demonstration WMS with simulated ERP, OMS and WCS, not for live operation (owner, 13 Dec 2026).  
**Interface language:** English (owner, 13 Dec 2026).  
**Use:** this is the reference for all later development phases. Record every change in the change log (section 19).

---

## 0. How to read this document

### 0.1 Sources

| Tag | File | Used for | Citation form |
|---|---|---|---|
| **A2** | `A2-Warehouse-Design-Electrical-Supplies_v2-4 (1).pdf` (37 pages, Vietnamese) | Primary: layout, zones, equipment, flows | `A2 p.N` (PDF page) |
| **PL** | `Luong-cham-hang-pick-line_v2 (2).pdf` (Vietnamese) | Primary: carton-flow replenishment | `PL §N` |
| **TF** | `Tùng Flow.docx` (Team 10, Assignment 1b, slides 16–21 and budget appendix) | Primary: process steps, WMS transactions, shift schedule | `TF sl.N`, `TF App.` |
| **M2** | `M2_capacity_model.xlsx` (11 sheets) | SKU master, bill of materials, ABC, stock policy. Building and capacity figures are superseded | `M2 Sheet!Cell` |

A2, PL and TF are mostly written in Vietnamese. This document is my English rendering.

### 0.2 Status codes

| Code | Meaning |
|---|---|
| **C** | Confirmed design parameter: stated as the chosen design value in A2, PL or TF. This is a **concept design**; nothing is verified as built (A2 p.1 says drawings do not replace a CAD or fire-safety check) |
| **K** | Calculated figure: derived from other values |
| **A** | Assumption: the source says so, or it is plainly an estimate |
| **X** | Superseded: from an older design version. Do not use in the software |

`[KB]` marks a calculation or interpretation that is mine and does not appear in the sources.

### 0.3 Precedence when sources disagree (provisional, see P1)

1. A2 for physical layout, zones and equipment.
2. PL for carton-flow replenishment mechanics.
3. TF for process detail, WMS transactions and the shift schedule.
4. M2 for SKU master data only.

Conflicts are listed in section 14 and are not silently resolved.

---

## 1. Business context and demand

| Parameter | Value | Unit | Source | Status |
|---|---|---|---|---|
| Stores served | 700 | stores | M2 Inputs!B92; TF heading | C |
| Planned demand, normal season | 450 | apartment "jobs"/day | M2 Inputs!B89; A2 p.20–21 | A |
| Q4 peak factor | 1.3 | × | M2 Inputs!B90 | A |
| Working days | 300 | days/year | M2 Inputs!B91 | A |
| Store orders per day (normal) | 200 | orders/day | TF sl.18 | A |
| Lines per order | 20 | lines | TF sl.18 | A |
| Lines per day, normal / Q4 | 4,000 / 5,200 | lines/day | TF sl.18 | K (from A) |
| Value of one typical job | 11,872,425 | VND | M2 Summary!F9 | K |
| Annual sales at plan | 1,603 | VND bn/year | A2 p.21; M2 Space!C88 | K |
| Order cut-off for next-day delivery | 15:00 the previous day | time | TF sl.16 | A (the source label "A" means assumption) |

A **job** is the material demand of one two-bedroom flat of about 65 m² (M2 `Sales mix (BOM)`!A2). It is a planning unit, **not** a store order (A2 p.21; TF sl.18).

---

## 2. Physical layout and dimensions

### 2.1 Site

| Parameter | Value | Unit | Source | Status |
|---|---|---|---|---|
| Plot area | 9,800 | m² | A2 p.1; M2 Inputs!B3 | C |
| Plot dimensions | 110 × 89.09 | m | A2 p.1 | C (rounded to 0.01 m) |
| Operating area (warehouse 2,860 + left wing 525) | 3,385 | m² | A2 p.1 | C |
| Support (office 280, utilities 80, charging 90) | 450 | m² | A2 p.1 | C |
| Parking (two lots 350 + access 50) | 400 | m² | A2 p.1 | C |
| Yard, internal roads, fire, security | 3,589 | m² | A2 p.1 | C |
| Landscaping | 1,976 (20.2%) | m² | A2 p.1 | C |
| Building density, phase 1 / after 2a | 39.1 / 38.2 | % | A2 p.20 | K (direction looks wrong, see section 16) |
| Gates | 3 | Gate 1 staff, Gate 2 containers, Gate 3 delivery trucks | A2 p.1 | C |
| Internal road, right boundary (staff and fire) | 6 | m wide | A2 p.1 | C |
| Fire road, rear and left | 4 | m wide | A2 p.1 | C |

### 2.2 Warehouse building

| Parameter | Value | Unit | Source | Status |
|---|---|---|---|---|
| Main block | 65 × 44 (2,860) | m (m²) | A2 p.1 | C |
| Depth, front to back: front band / pick strip / forklift axis / racking | 10 / 3.5 / 4.5 / 26 | m | A2 p.1 | C |
| Left wing | 15 × 35 (525) | m (m²) | A2 p.12 | C |
| Clear height (floor to lowest roof structure) | 10 | m | A2 p.6 | C |
| Floor level | raised to container floor, about 1.3 | m | A2 p.6 | A |
| Dock doors | 6 doors, each 3.0 × 3.0, at 4 m centres, each with leveller | m | A2 p.4, p.9 | C |

### 2.3 Orientation

Viewed from the front, with the front at the bottom of the plan (A2 p.1–2):

```
             REAR: rear walkway 1.5 m, two exits
 +--------+--------------------------------------------------+
 |        |  RESERVE RACKING (26 m)                          |
 | LEFT   |  wire D1–D6 | devices D7–D10 | protection D11–D16 | spare D17–D18
 | WING   |--------------------------------------------------|
 | (RTV,  |  FORKLIFT AXIS 4.5 m (includes 1.2 m refill walk)|
 |  empty |  PICK STRIP 3.5 m (pick line + conveyor)         |
 | pallets|--------------------------------------------------|
 |  etc.) |  OUTBOUND 15 m | VAS + PACKING 30 m | INBOUND 20 m|  (front band 10 m)
 +--------+----O1-O2-O3-----------------------------I1-I2-I3--+
   charging bays in front of the wing      office, parking, utilities to the right
                        FRONT: truck yard
```

Schematic only, not to scale `[KB]`.

### 2.4 Coordinates stated in the text

No CAD file was supplied. Only these positions are written down (x in metres along the warehouse; origin not defined):

| Element | x | Source |
|---|---|---|
| Picker aisle | 24–79 | A2 p.3 |
| Refill walkway | 38.1–63 | A2 p.7; PL §6 |
| Cart / entry lane | 61–63 | A2 p.3, p.7; PL §6 |
| Drop pockets (1.4 m gaps in the rail) | 39.85 and 50.7 | PL §3 |
| Staff / yard fence | 84 | A2 p.17 |

---

## 3. Storage zones and capacity

### 3.1 Reserve racking

| Parameter | Value | Unit | Source | Status |
|---|---|---|---|---|
| Area | 65 × 26 (1,690) | m (m²) | A2 p.5 | C |
| Rack type | selective; 2 single + 8 back-to-back | 10 groups | A2 p.5 | C |
| Rack faces (rows) / aisles | 18 / 9 | faces / aisles | A2 p.5 | C |
| Rack aisle width | 4.5 | m | A2 p.5 | C |
| Bays per row / bay length | 8 / 2.8 (22.4 per row) | bays / m | A2 p.5 | C |
| Pallets per bay per level | 2 | pallets | A2 p.5 | C |
| Levels (phase 1) | 5: beams at 0 / 1.5 / 3.0 / 4.5 / 6.0 | m | A2 p.5 | C |
| **Total pallet positions** | **1,440** (18×8×2×5) | positions | A2 p.5 | K, checks |
| Pallet | ISO 1,200 × 1,000, one SKU each | mm | A2 p.5 | C |
| Max pallet weight | 1,000 | kg | A2 p.5 | C |
| Rack rating per position | ≥ 1,100 | kg | A2 p.5 | C |
| Max load height incl. pallet | 1.35 | m | A2 p.6; M2 Inputs!B73 | C |
| Top of highest load | 7.35 (7.81 with sprinkler clearance) | m | A2 p.5 | K |
| Sprinkler clearance | 0.457 | m | A2 p.6 (NFPA 13) | C |
| Rack end entry zone / rear walkway | 2.1 / 1.5 | m | A2 p.5 | C |
| Planned max occupancy | 85 | % | A2 p.5; M2 Inputs!B65 | C |
| Q4 peak demand | 643 (45%) | positions | A2 p.5 | K (from M2 v9, not supplied) |
| Average stock | 310 | pallets | A2 p.5 | K (from v9) |
| Days of stock (DSI) | about 12 | days | A2 p.5 | K (from v9) |
| Fill by family: wire / devices / protection L1–4 / protection L5 | 72 / 65 / 52 / 49 | % | A2 p.5 | K (basis not stated) |

### 3.2 Zone allocation

| Rows | Family | Positions `[KB]` (rows × 80) | Controls | Source |
|---|---|---|---|---|
| D1–D5 | Building wire | 400 | Locked mesh cage, ID card, CCTV | A2 p.5 |
| D6 | Wire (flex) | 80 | Same | A2 p.5 |
| D7–D10 | Wiring devices | 320 | Not locked | A2 p.5 |
| D11–D16 | Switching and protection | 480 | Not locked | A2 p.5 |
| D17–D18 | Spare | 160 | none stated | A2 p.5 |

**Location code:** `Row-Bay-Level-Position`, example `D08-B03-L2-P1` (A2 p.19). Barcode label on every rack position and carton-flow lane. TF sl.17 calls the second element "Section". The meaning and range of `P` are not defined; `[KB]` it is most likely the pallet slot 1–2 within a bay (P14).

### 3.3 Pick strip

| Parameter | Value | Unit | Source | Status |
|---|---|---|---|---|
| Strip depth: picker aisle + shelf + safety strip | 2.0 + 1.3 + 0.2 = 3.5 | m | A2 p.7 | C |
| Length use: 5 lane + 5 end + 31.1 pick line + 13.9 spare + 5 end + 5 lane | 65 | m | A2 p.7 | C |
| Pallet faces (7 fastest SKUs) | 7 (9.1 m at 1.3 m each) | faces | A2 p.7 | C |
| Carton-flow bays | 9 (about 22 m) | bays | A2 p.7; PL §4 | C |
| Bay size (W × D × H) | 2.44 × 1.22 × 2.13 | m | PL §4; TF sl.18 | C |
| Lanes per level / picking levels | 6 / 3 (level 4 = empty-carton return) | lanes / levels | A2 p.7; PL §4 | C |
| Lanes used | **147** (34 for 17 fast SKUs, 113 for 40 slow SKUs) | lanes | A2 p.7; PL §4; M2 v9 | K |
| Lanes available | stated 160; `[KB]` 9×6×3 = **162** | lanes | A2 p.7; PL §4 | Conflict C4 |
| Cartons per lane | 3 (40 cm carton); 5 ENC-08 boxes; 2 ENC-18/24/36 | cartons | PL §4 | C |
| Highest pick | about 1.2 | m | A2 p.6 | C |
| Conveyor | powered roller, 32 m × 0.6 m, 30 m/min, with 4 m spur to packing | | A2 p.7; TF sl.18 | C (speed: TF only) |

The 7 pallet-face SKUs are those moving ≥ 0.5 pallet/day at Q4 (PL §2). `[KB]` From M2 `Storage plan`!C28:C44 they are: **CB-ENC-12, CB-ENC-18, WD-SW1-WH, WD-SKD-WH, WD-PL1-WH, WD-PL2-WH, WD-BXF**. The count matches; confirm against v9.

### 3.4 Front band

**Inbound, 20 × 10 m, 200 m²** (A2 p.4, all C): apron 16 × 4.5 (72 m²); quarantine/returns 4 × 5 (20 m²) by door I3; staging 10.5 × 5.5 (57.75 m²) in **7 lanes × 3 pallets = 21 spots** (one 21-pallet container), 1.0 m pedestrian aisles between lane pairs, 1.5 m rear cross-aisle; QC/WMS/LPN desk 3.5 × 5.5 (19.25 m²); forklift lane 3 × 5; pallet-jack charging and telescopic conveyor park 1.5 × 5; staff walkway 1.5 × 5.

**Outbound, 15 × 10 m, 150 m²** (A2 p.9, all C): apron 15 × 4.5 (67.5 m²); staging 11 × 5.5 (60.5 m²) in **8 lanes × 4 pallets = 32 spots**, lanes 1.0 m wide in 4 pairs with 0.8 m aisles, one lane per truck; final-check desk 4 × 5.5 (22 m²); 3 pallet-jack charging points on the left wall.

**Packing and VAS, 30 × 10 m, 300 m²** (A2 p.10, all C): kit buffer and overflow staging 10 × 8 (80 m², 7 kit shelves, 3 auxiliary staging lanes); kitting 12 × 8 (96 m², 3 benches 1.83 × 0.76 m); packing 8 × 8 (64 m², 2 benches, empty-carton point 3 × 4); cart corridor 30 × 2 (60 m²).

### 3.5 Left wing (15 × 35 m, A2 p.12)

| Temporary cell | Area m² | Status |
|---|---|---|
| Empty pallets | 120 | C |
| Recycled packaging (baler) | 105 | C |
| Packing supplies and overflow | 120 | C |
| Return-to-vendor (RTV) | 90 | C |
| Empty reserve | 90 | C |

The five cells are gross areas including aisles and total 525 m². A 3.5 m lane along the right wall links to the forklift axis through a 4.5 m door. Phase 1 has mesh partitions and no racking. The WMS is to allocate the space between uses by zone code.

### 3.6 Other areas

| Area | Size | Contents | Source |
|---|---|---|---|
| Forklift charging | 15 × 6 m (90 m²) | 6 bays 2.5 × 3 m (R1–R3 reach, L1–L3 low-level), 15 × 3 m front lane | A2 p.14 |
| Utilities | 20 × 4 m (80 m²) | Electrical 32 m², fire pump/tank 24 m², generator 24 m² | A2 p.15 |
| Office | 20 × 14 m (280 m²) | Open office 100, manager 20, meeting 30, reception 25, pantry 40, WC 20, locker 15, store 10, corridor 20 | A2 p.16 |
| Parking | 350 m² + 50 access | 36 motorbikes, 6 cars | A2 p.17 |
| Yard | container court 20 wide × 41.1 deep (min 38.6); outbound court ≥ 17.1 deep; marshalling 20 × 10; van waiting 15 × 12; green island 30 × 6; drivers' room 20 m² | | A2 p.18 |

### 3.7 Pedestrian and truck safety rules (A2 p.3)

These affect WMS task release:

- Three pedestrian crossings of truck lanes only: Z1 (3 m lane behind QC), Z2 (right 5 m lane), Z3 (axis; counting or evacuation only).
- No pedestrians in the forklift axis, rack entry zones, the two 5 m lanes, dock aprons or charging area.
- **Entry to a reserve aisle on foot only after the WMS has locked that aisle.**
- The 2.1 m zone at each aisle head: no pallets, no standing.
- Forklift axis, two-way: 3.3 m truck lane + 2.1 m entry zone = 5.4 m (required ≥ 3.5 × 1.27 = 4.45 m), keep right (A2 p.7–8).

### 3.8 Expansion (A2 p.20–21)

| Phase | Change | Positions | Trigger (measured, not by date) | Base year |
|---|---|---|---|---|
| 1 | 5 levels | 1,440 | opening | 0 |
| 2a | 6th level at 7.5 m; door O4; charging moves into wing | 1,728 | Q4 occupied > 1,080 (75%) or outbound dock > 80% (57.6 pallets/day) | 5.9 |
| 2b | 6-level racking in wing (4 faces × 8 × 2 × 6 = 384) | 2,112 | Q4 occupied > 1,296 | 8.0 |
| After | satellite warehouse, lower DSI, goods-to-person | | demand > 2.79× plan | 11.6 |

The software should treat rack levels, rows, doors and zones as **configurable**, not fixed. `[KB]`

---

## 4. Products and SKU characteristics

81 SKUs (M2 `SKU data`). Full list in **Appendix A**.

| Family | SKUs | Units | Supply | Storage and pick | Source |
|---|---|---|---|---|---|
| Building wire (CADIVI, CV and VCmd) | 24 | 100 m coil, about 2–7.4 kg | Local | Coil pallets of 132–320 coils in the locked cage; picked from level-1 pallets; no pick line | M2; A2 p.7 |
| Wiring devices (Schneider AvatarOn) | 16 | piece | Local | Carton pallets; carton flow; fastest also pallet face | M2 |
| Switching and protection (Schneider Easy9 MCB, RCCB, RCBO, enclosures) | 41 | piece | Imported | Carton or enclosure pallets; carton flow | M2 |

| Parameter | Value | Source | Status |
|---|---|---|---|
| ABC by value, cut-offs | A ≤ 80%, B ≤ 95% running share; counts A 28 / B 20 / C 33 | M2 Inputs!B117:B118; `ABC value` | A (cut-offs), K (counts) |
| ABC by velocity (within family) | A 28 / B 21 / C 32 (wire A = 11; devices + protection A = 17) | M2 `ABC velocity` | K |
| Stock cover at peak, local / imported | 18 / 35 days | M2 Inputs!B119:B120 | A |
| Order interval R, local / imported | 14 / 28 days | M2 Inputs!B121, B123 | A |
| Lead time L, local / imported | 7 / 42 days | M2 Inputs!B122, B124 | A |
| Typical carton pallet | 36 cartons of 40×30×30 cm, 15 kg each, about 550 kg | TF sl.19; M2 | A |
| Heavy / medium pallet thresholds | ≥ 930 kg / ≥ 600 kg | M2 Inputs!B110:B111 | A |
| Max storage temperature: wire / devices / breakers / enclosures | 55 / 45 / 85 / 45 °C | M2 Inputs!B104:B107 | enclosures A |

**Data quality warnings (M2):** many unit prices are estimates (`SKU data` column M); 22 of 57 carton SKUs use a carton size derived from a sister SKU (Inputs!D46). No barcodes, GTINs or supplier item codes exist. SKU codes look like internal design codes.

**Kits (value-added service):** kit codes such as an AvatarOn switch set (module + plate + flush box) and a consumer-unit set (enclosure + MCB + RCBO) with circuit labels (A2 p.10). No complete kit BOM or code list is supplied.

---

## 5. Inbound workflow

### 5.1 Steps (A2 p.4; TF sl.16–17)

| # | Step | WMS action and resulting status |
|---|---|---|
| 1 | Supplier sends ASN (SKU, quantity, pallet count, ETA) and books | Match to purchase order, flag differences before arrival, assign I1/I2 in a 90-minute slot |
| 2 | Gate 2 check-in; back to door; chock wheels; inspect container and lashings, photograph | Check-in recorded |
| 3 | Unload whole pallets by electric pallet jack (telescopic conveyor for floor-loaded containers) to the 7 × 3 staging lanes | Unload while checking; pause if staging is full |
| 4 | Pallet-level QC: 100% visual, scan against ASN, sample 1 pallet per SKU per lot | See section 9 |
| 5 | Damaged or unverified: quarantine by I3 | Status lock, excluded from available stock; notify supplier |
| 6 | Attach LPN label (SKU, quantity, receipt date, lot) | LPN created |
| 7 | Confirm receipt; create put-away task | Status **received, awaiting put-away** (not yet available) |
| 8 | Put-away (section 6.2) | Status **available** |

A pallet is broken down only if mixed-SKU, too tall or leaning, or damaged; it is then restacked on a 1,200 × 1,000 pallet in staging (TF sl.17). Pre-sold ("ready-made", flow F10) pallets go straight from the inbound yard to outbound the same day and are still scanned in and out (A2 p.4; TF sl.20).

### 5.2 Figures

| Parameter | Value | Source | Status |
|---|---|---|---|
| Unloading rate | 18 pallets/hour/door (range 18–30) | TF sl.17; M2 Inputs!D35 | A |
| Inbound capacity | 288 pallets/day (2 × 18 × 8) | A2 p.4 | K |
| 21-pallet container unload | about 70 min | A2 p.4 | K (stated as from M3) |
| Appointment slot | 90 min | A2 p.4 | C |
| Q4 inbound | about 1.6 containers/day, "16% of slots" | A2 p.4 | K |
| Check, scan, label | 2 min/pallet | TF sl.17 | A |
| Put-away | 2.9 min/pallet (20.7/hour per truck), 62 m | TF sl.17 | K (from A) |
| Truck to rack | about 8 working min/pallet | TF sl.17 | K |
| Container dock-to-rack | under 2 hours with 2 reach trucks | TF sl.17 | K |
| Staging fills with one reach truck | after about 1.4 hours | TF sl.17 | K; so 2 trucks on heavy days |
| Supplier scheduling | at most one large supplier/day; wire, device and container deliveries ≥ 3 days apart | A2 p.4; TF sl.16 | A |
| Lot sizes: wire / devices / security products | about 171 / 140 / 132 pallets (443 if same day) | TF sl.16 | K (basis v9) |
| Inbound truck hours | 08:00–16:00 shift (truck ban 06:00–09:00 and 16:00–22:00) | TF sl.16 | C / A |

---

## 6. Inventory movement and allocation rules

### 6.1 Movements

| Flow | Path | Source |
|---|---|---|
| Standard | Receive/QC → reserve → pick line or wire cage → pack/VAS → staging → dock | A2 p.1 |
| Whole pallet / wire reels | Reserve or cage → left 5 m lane → staging lane (no packing) | A2 p.2 |
| Pre-sold pallet | Inbound staging → outbound same day | A2 p.4 |
| Replenishment | Reserve → pallet face or drop pocket → lane | A2 p.8 |
| Defect / return | I3 → quarantine → inspect → racking, RTV or scrap | A2 p.13; TF sl.21 |
| Empties and packaging | Pick line → 3 × 4 m point → baler in wing; empty pallets → wing | A2 p.10, p.12 |

Every movement is scanned through the WMS; each transaction records item, quantity, location, time and person (A2 p.1; TF sl.16).

### 6.2 Put-away location rules

The WMS chooses the location, not the driver. Priority order (TF sl.17; A2 p.5):

1. **Load:** pallet ≥ 930 kg only levels 1–2; maximum 1,000 kg per position.
2. **Heat:** level 5 only for breakers (devices never on level 5).
3. **Fragility:** devices and enclosures not on level 5.
4. **Velocity:** class A in sections near the axis, aim level 2; B middle, level 3; C back, highest allowed.
5. **Grouping and security:** wire stays in the cage.
6. **Serving door:** wire near the outbound side; security products near the inbound side.

M2 `Slotting` adds a rule that A2 and TF do not mention: pallets of 600–929 kg go no higher than level 4 (see C12 and P6).

The WMS reserves the target location when the task is created and blocks a wrong-location scan. If the location is occupied or the pallet does not fit, it reassigns, records the reason and tells the shift leader if it repeats. At first receipt of a SKU, carton size, cartons per layer and kg per carton are captured as master data (TF sl.17).

### 6.3 Allocation rules

- **FIFO by receipt date** for reserve stock (A2 p.5); lane loading from the rear gives natural FIFO (TF sl.19).
- Each SKU has **exactly one pick-location type** (pallet face, carton flow or wire cage) so pick stock is not split (PL §1). The 7 pallet-face SKUs are the stated exception: each also has 2 carton-flow lanes for loose items (PL §2).
- Slotting is reviewed every few months, especially before Q4 (A2 p.8; PL §1).
- Stock is allocated FIFO at wave release (TF sl.18).
- Lanes per SKU: fast = 2; slow = `MAX(1, ROUNDUP(Q4 cartons/day ÷ 2 waves ÷ cartons per lane))`; pick-line-only SKU = `ROUNDUP(stock in cartons ÷ cartons per lane)` (PL §4). Examples: ENC-08 9 lanes; 3-pin socket and 3-hole plate 3 lanes; most type B and C MCBs 1 lane.
- Cross-docking is excluded because suppliers deliver every 7–28 days while stores order daily (A2 p.1).

### 6.4 Inventory statuses

Collected from TF sl.17–21; the names are `[KB]` normalisations:

`Expected (ASN)` → `Received, awaiting put-away` → `In transit` → `Available` → `Allocated` → `Picked` → `Packing` → `Awaiting staging` → `Staged` → `Loaded` → `Dispatched`, plus `Hold/Defective`, `Awaiting inspection` and `RTV`.

`Allocated` is implied by wave release but is not named in the sources.

### 6.5 Cycle counting and adjustments

- ABC cycle counts: A monthly, B quarterly, C yearly (A2 p.5; TF sl.19).
- Extra count when a lane is nearly empty; daily balance per SKU `total = reserve + in transit + lane` with alert on any difference (TF sl.19).
- Stock adjustments need shift-leader approval and are logged (TF sl.19).

---

## 7. Replenishment and picking

### 7.1 Shift schedule (TF sl.18–19; **accepted by the project owner on 13 Dec 2026 as the working schedule**; TF still asks for team confirmation, see C2)

| Time | Picking | Refilling | Packing and kitting | Loading |
|---|---|---|---|---|
| 06:00–07:00 | none | Window A (2 people) | none | none |
| 07:00–10:00 | Block 1 (wave 1, rounds 1–3) | locked | 2 benches from 07:30 | from 09:00 |
| 10:00–11:30 | paused, staggered lunch | Window B | 1–2 benches, kitting | until 11:30 |
| 11:30–14:30 | Block 2 (wave 2, rounds 1–3) | locked | 2 benches to about 14:50 | from 13:30 |
| 14:30–16:30 | paused, cycle counts | Window C (main) | kitting for next morning, returns | until 16:00 |

Dispatch waves 09:00–11:30 and 13:30–16:00 (A2 p.9, C). Truck rounds 45 minutes apart: 09:00, 09:45, 10:30 and 13:30, 14:15, 15:00 (TF sl.18).

### 7.2 Picking

Wave release about **2 hours before truck time**; FIFO allocation; lines split into three zones; one carton ID per store (A2 p.7; TF sl.18).

| Zone | Goods | Lines/day (share) | Method | Rate (lines/h) | Labour-h normal / Q4 |
|---|---|---|---|---|---|
| a. Pallet faces | whole cartons, 7 fastest SKUs | 600 (15%) | cart + label, straight to staging | 60 (A) | 10.0 / 13.0 `[KB]` |
| b. Carton flow | retail boxes, 57 device and protection SKUs | 2,400 (60%) | pick-to-light, pick-and-pass | 99 (Cisco-Eagle) | 24.2 / 31.5 `[KB]` |
| c. Wire cage | 100 m reels, about 2,925 reels | 1,000 (25%) | card entry, low-level truck, scan each reel, to staging | 65 (A) | 15.4 / 20.0 `[KB]` |
| **Total** | | **4,000** | | | **49.6 / 64.5** |

Zone b: empty carton placed at the conveyor head; it stops only at zones holding items; light shows lane and quantity; picker confirms; complete carton diverts to packing. Pickers do not refill; an empty front carton is folded and placed on level 4 (A2 p.7–8; TF sl.18).

**Short pick:** record the short line, raise an alert, issue urgent replenishment or report the order short (TF sl.18).

**Conveyor failure fallback:** trolleys of 6–8 cartons and a put wall (TF sl.18, citing M2).

**Whole-pallet orders:** reach truck from reserve direct to the outbound lane (A2 p.2).

### 7.3 Replenishment

| | A. Pallet face (7) | B. Carton flow (147 lanes) |
|---|---|---|
| Unit | whole pallet | whole sealed cartons |
| Trigger | stock ≤ min | lane down to 1 carton |
| Quantity | 1 pallet | max − on hand (max 3 cartons/lane for 40 cm cartons) |
| Method | reach truck swaps from the axis; no person | truck drops pallet in a drop pocket; refiller pulls, scans and pushes cartons into lane backs; truck returns pallet |
| When | outside pick blocks | outside pick blocks |

Sequence (A2 p.8; PL §3):

1. WMS groups orders, sorted left to right: pallet faces → pocket 1 → pocket 2.
2. Driver keeps right in the 3.3 m lane, enters the aisle, lowers the pallet (chosen FIFO), scans location and LPN; status `In transit`.
3. Pallet face: remove the empty pallet, place the new one.
4. Drop pocket: truck turns 90°, sets the pallet down; refiller waits about 1 m behind a line in view of the driver.
5. Refiller pulls cartons, scanning each (WMS deducts from the LPN), and loads lane backs. Truck fetches a pallet for the other pocket (3–6 cartons, about 2–3 min).
6. Refiller presses "done"; truck puts the pallet back **in its original slot** and rescans (keeps FIFO). Pockets alternate.

Rules: never lower a pallet for only one carton; group several SKUs on the same section into one trip; in-transit stock should return to 0 within 30 minutes, alert if overdue (TF sl.19, A).

| Parameter | Value | Source | Status |
|---|---|---|---|
| Refill cycle | 2.3 min/pallet (40 m one way) | TF sl.19 | K (from A) |
| Refill windows total | 4.5 hours, 2 people = 9 labour-h | TF sl.19 | K |
| Refill work needed | about 4.6 labour-h | TF sl.19 | **X**: old bin design |
| Refill pallets/day | about 15 | TF sl.19 | **X**: recalculate |
| Pick-line refill / carton-flow replenishment + decant labour | 0.6 / 4.0 h (Q4 0.8 / 5.2) | TF sl.19 | **X**: recalculate |

---

## 8. Packing, value-added service, staging and dispatch

### 8.1 Packing (A2 p.10; TF sl.20)

1. Conveyor diverts carton to bench 1 or 2; WMS balances load.
2. Scan carton ID; screen shows line count and expected weight. Lines are **not** rescanned.
3. Weigh against expected weight; beyond threshold, block and open. **Threshold not defined.**
4. Seal; print packing slip and `x/y` parcel label; status `Awaiting staging`.
5. Short or weight-mismatch cartons wait beside the bench and do not go to a lane.

Time: 2.4 min/order (12 lines × 8 s + 45 s), 8.0 labour-h/day (Q4 10.4). Status A; TF calls it conservative.

### 8.2 Kitting (the only VAS, A2 p.10–11)

Store orders a kit code → components picked from the pick line → each scanned against the BOM → assembled → weighed → kit and circuit labels → kit buffer by delivery route → outbound wave. The WMS deducts components and adds kit stock. Morning-wave kits are built the afternoon before.

| Parameter | Value | Source | Status |
|---|---|---|---|
| Benches | 3 | A2 p.10 | C |
| Capacity, one shift | 2,880 sets **or** 144 combos | A2 p.10; M2 | K (from A) |
| Time | 30 s/set; 10 min/combo | M2 Inputs!B96:B97 | A |
| Planned volume | 1,440 sets/day = 12.0 labour-h (Q4 15.6) | TF sl.20 | A |

Cut-to-length is **not** offered (A2 p.11; M2's second VAS is X).

### 8.3 Final check, staging, loading (A2 p.9; TF sl.20)

1. Final-check desk: check and weigh parcels. Damaged goods go to the defect cage; replacement is picked from the pick line.
2. Scan parcel and lane labels; **WMS blocks a wrong lane**. One lane per truck; stack in reverse delivery order.
3. At the lane, compare parcel count (`x/y`) with the truck list and weigh; tell the shift leader if short.
4. Scan each parcel onto the truck (pallets by pallet jack, cartons by hand).
5. Record seal number, photograph compartment, driver signs; print delivery note and e-invoice; stock deducted as `Dispatched`.
6. Store POD closes the order; shortages or damage open a case.

Trucks have appointments, check in at Gate 3, and get a door and lane from the WMS; a late truck is re-slotted.

| Parameter | Value | Source | Status |
|---|---|---|---|
| Time per truck at door | 45 min | A2 p.9; M2 Inputs!B35 | A |
| Trucks per door per wave | 3 (150 ÷ 45, whole) | TF sl.20 | K |
| Outbound capacity | 18 trucks = 72 pallets/day | A2 p.9 | K |
| Truck | 2.5 t, 4 pallets | A2 p.9; M2 Inputs!B38 | C / A (see I1) |
| Q4 demand | 33.6 pallets/day, about 9 trucks (47%) | A2 p.9 | K (v9) |
| Staging peak | at most 2 rounds, about 11 pallets | A2 p.9 | K |
| Loading labour | 13 min/truck; 3.2 h/day (Q4 4.1) | TF sl.20 | A |

---

## 9. Quality control and exception handling

### 9.1 Control points

| Point | Check | On failure |
|---|---|---|
| Receiving | 100% visual, ASN scan, sample 1 pallet/SKU/lot (A) | Quarantine, photo, notify supplier, status lock |
| Put-away | Location scan | Blocked |
| Pick | Light confirm; reel scan | Short-pick process |
| Replenishment | LPN and each carton scanned | Balance alert |
| Packing | Weight vs expected | Block, open, hold |
| Final check | Weight and condition | Defect cage, replace from pick line |
| Staging | Parcel and lane scan; count `x/y` | Block wrong lane; escalate shortage |
| Gate | Paperwork and seal check | Hold |

### 9.2 Five levels of loss control (A2 p.19)

The A2 heading says five levels and the text lists four numbered items; `[KB]` item 4 seems to combine two (gate/pack/ship, and people).

1. Wire cage: ID-card lock, CCTV, barcode per reel.
2. Pick line: card swipe into the refill walkway, carton scans, CCTV.
3. Unlocked reserve: ID-card login on trucks, shrink-wrap check, ABC counts, CCTV at aisle heads.
4. Gate, packing and shipping: parcel weighing, per-trip scan, seal number. People: lockers outside the work area; no bags in pick or cage areas.

### 9.3 Exceptions defined in the sources

Short pick; location occupied or pallet does not fit; wrong location or lane scan; weight mismatch; parcel missing or in wrong lane at truck time (shift leader); late truck (re-slot); overdue in-transit (30 min) and overdue defect move (1 day); receiving-bay congestion (pause unloading); conveyor failure (trolleys).

Missing exception rules are listed in section 15.

---

## 10. Returns and reverse logistics (A2 p.12–13; TF sl.21)

**Sources of defects:** receiving QC; final check or staging; store returns arriving on delivery trucks.

1. Attach HOLD tag, photograph, record reason; status `Hold/Defective`.
2. Hold: QC defects in the 20 m² quarantine; final-check defects in the cage; store returns inspected at I3.
3. Inspection outcome: good → back to racking; defective → RTV; badly damaged → scrap.
4. Daily after 16:00: move to the RTV cell; nothing stays more than 1 day in inbound or outbound areas.
5. Get an RMA number from the brand (CADIVI, Schneider); record brand, SKU, quantity, reason.
6. Sort by brand in the RTV cell.
7. Brand truck every **30 days**, or sooner when a brand reaches 1 pallet or the cell passes 80% full; door O1 outside wave hours, via lane L1; count and sign; issue against RMA.
8. Reconcile credit note or replacement; close RMA.

| Parameter | Value | Source | Status |
|---|---|---|---|
| Defect rate used for space | 3% of outbound pallets (source range 2–3% of revenue) | A2 p.13 | A |
| Accumulation | 1.0 pallet/day × 30 ≈ 30 pallets × 2.4 m² ≈ 73 m² (81% of 90) | A2 p.13; TF sl.21 | K |
| Sensitivity | 5% → 121 m² (135%); 15-day cycle → 36 m² | TF sl.21 | K |
| Store-return workload | 2% of lines, 5 min/line: 6.7 h/day (Q4 8.7) | TF sl.21 | A. Different measure from the 3% above |
| Schneider Vietnam warranty | 18 months from delivery | A2 p.13 | external reference |
| Freight | brand collects | A2 p.13 | A, depends on contract |

**Packaging:** empty cartons and PE film are baled; empty pallets return to suppliers with their trips (A2 p.12).

---

## 11. Material handling and IT equipment

| Equipment | Qty | Notes | Source | Status |
|---|---|---|---|---|
| Reach truck, Li-ion (budget: 1.6 t; reference Toyota BT Reflex, 1.27 m wide) | 3 (2 working + 1 spare) | truck computer, ID reader; must reach 7.5 m for phase 2a | A2 p.5–6; TF | C |
| Electric low-level truck | 3 | wire cage | A2 p.7, p.14 | C |
| Electric pallet jack | 6 (5 + 1 spare) | inbound 2, outbound 3, RTV | A2 p.14; TF | C |
| Telescopic conveyor | 1 | shared by I1/I2 | A2 p.4 | C |
| Pick-and-pass roller conveyor | 32 m | WCS-controlled | A2 p.7; TF | C |
| Pick-to-light | 147 lanes (+ 7 pallet faces) | TF budgets 154 modules; A2 mentions 147 only | A2 p.19; TF | C / Conflict |
| Carton-flow bays | 9 | | A2 p.7 | C |
| Dock levellers | 6 | | A2 p.4, p.9 | C |
| RF handhelds | 20 **or** 12 | | A2 p.19 / TF App. | Conflict C6 |
| Truck-mounted computers | 6 | | A2 p.19; TF App. | C |
| Label printers | 8 (A2) **or** 4 industrial + 6 desktop (TF) | LPN, parcel, kit, returns | A2 p.19 / TF App. | Conflict C6 |
| Desktop barcode scanners / PCs | 7 / 8 | | TF App. | A |
| Scales | bench 3, floor 2 | packing, final check, inbound QC | TF App. | A |
| Carton sealer / baler | 1 / 1 | | TF App. | A |
| Carts | 30 | picking and kitting | TF App. | A |
| Cameras | about 40 | | TF App. | A |
| Card access points | 6 | refill walkway, cage, RTV | TF App. | A |
| Charging | 6 truck bays; 3 jack points outbound, 2 inbound | opportunity charging between waves | A2 p.14 | C |

No AGVs or tow trains in phase 1 (PL §7). Goods-to-person for about 40 slow SKUs is a later option only (A2 p.19).

---

## 12. Workforce and productivity

### 12.1 Headcount

| Parameter | Value | Source | Status |
|---|---|---|---|
| Direct staff, normal / Q4 | 14 / 18 | A2 p.16; TF sl.18 | C |
| Indirect staff | about 8: warehouse manager, shift supervisor, inventory controller, order and dock dispatcher, conveyor/pick-to-light technician | A2 p.16 | C (role counts not given) |
| Shift length | 480 min | M2 Inputs!B41 | A |
| Picking efficiency allowance | 85% (6.8 of 8 h) | TF sl.18 | A |

### 12.2 Allocation per period, normal / Q4 (TF sl.18; working schedule per P2)

| Job | Pick block | Pause |
|---|---|---|
| Picking | 10 / 13 | 0 |
| Packing | 2 / 3 | 1–2 |
| Loading and staging | 1 / 1–2 | 1–2 |
| Receiving and put-away | 1 / 1 | 1 / 1 |
| Refilling (driver + refiller) | 0 | 2 / 2 |
| Kitting, returns, counts | 0 | 9 / 12 |
| **Total** | **14 / 18** | **14 / 18** |

Station staffing also stated: per inbound door 2 unloaders + 1 checker, 1–2 reach drivers, 1 dock coordinator (TF sl.17); 2 packers, 2 kitters, 1 checker, 1–2 loaders per door, 1 returns/RTV person (TF sl.20–21). `[KB]` These station counts add up to more than 14 if staffed at once; they assume people rotate (I7).

### 12.3 Benchmarks

| Activity | Rate or time | Source | Status |
|---|---|---|---|
| Unloading | 18 pallets/h/door | TF sl.17 | A |
| Receiving check | 2 min/pallet | TF sl.17 | A |
| Put-away | 2.9 min/pallet | TF sl.17 | K/A |
| Reach truck speeds | 11 km/h; lift 0.4 m/s; lower 0.6 m/s; real travel 2.0 m/s; 45 s to place; +15% | TF sl.17 | external + A |
| Pick, pallet face / carton flow / wire | 60 / 99 / 65 lines/h | TF sl.18 | A / external / A |
| Comparison: paper / RF + cart | 70 / 79 lines/h | TF sl.18 | external |
| Pick-to-light saving | 59.7 → 49.6 h (Q4 77.6 → 64.5) | TF sl.18 | K |
| Packing | 2.4 min/order | TF sl.20 | A |
| Kitting | 30 s/set; 10 min/combo | M2 Inputs!B96:B97 | A |
| Returns | 5 min/line | TF sl.21 | A |
| Daily hours: unload / check / put-away | 3.0 / 0.9 / 1.3 (Q4 3.9 / 1.2 / 1.7) | TF sl.17 | K |
| Daily hours: receiving + put-away | 5.2 / 6.8 | TF sl.18 | K (matches the row above) |

All rates are pre-opening estimates. A2 p.19 plans to measure real times after 3 months.

---

## 13. KPIs and calculation methods

### 13.1 Targets stated in the sources

| KPI | Target | Source | Formula given? |
|---|---|---|---|
| Pick accuracy | ≥ 99.9% | A2 p.19 (proposed) | No |
| Inventory accuracy | ≥ 99.5% | A2 p.19 (proposed) | No |
| Rack occupancy | ≤ 85% planned; 2a trigger 75% | A2 p.5, p.20 | Yes: used ÷ total positions |
| Outbound dock utilisation | trigger > 80% | A2 p.20 | Yes: pallets/day ÷ 72 |
| RTV cell fill | pickup trigger > 80% | A2 p.13 | Implied by area |
| RTV cycle | 30 days | A2 p.13 | n/a |
| Defect residence in dock areas | ≤ 1 day | A2 p.13 | n/a |
| In-transit return to zero | ≤ 30 min | TF sl.19 | n/a |

A2 p.20 also asks the WMS to report occupancy and outbound pallets monthly.

### 13.2 KPI formulas `[KB]` (not in the sources; approved by the owner on 13 Dec 2026)

| KPI | Formula |
|---|---|
| Pick accuracy | 1 − (wrong or short lines found after picking ÷ lines picked) |
| Inventory accuracy | counted locations matching system SKU, LPN and quantity ÷ locations counted |
| Rack occupancy | occupied or reserved positions ÷ active positions |
| Dock utilisation (outbound) | pallets dispatched in a day ÷ (doors × 3 trucks × 2 waves × 4 pallets) |
| Dock-to-stock time | put-away confirm − truck check-in |
| On-time dispatch | trucks sealed by scheduled departure ÷ scheduled trucks |
| Order fill rate | lines shipped complete ÷ lines ordered |
| Labour productivity | confirmed lines ÷ labour hours, per zone |
| DSI | average stock ÷ average daily outbound (same unit) |
| Overdue in-transit | count of in-transit records older than 30 min |

---

## 14. Conflicting information

| ID | Conflict | Recommended interpretation |
|---|---|---|
| **C1** | A2 says it follows M2 **Excel v9**. The supplied M2 is older (table below) | Use A2. Please supply v9 |
| **C2** | Refill and pick timing. A2 p.8, PL §2: refill "before 09:00, 11:30–13:30, after 16:00". TF: refill 06:00–07:00, 10:00–11:30, 14:30–16:30, pick blocks 07:00–10:00 and 11:30–14:30. TF says A2 needs editing and the team must confirm | **Decided 13 Dec 2026:** use TF (P2). Keep windows configurable. A2 and PL still show the old times |
| **C3** | Pickers: A2 p.7 about 7 (Q4 9–10); TF 10 (13). `[KB]` 7.3 = 49.6 h ÷ 6.8 h with no efficiency loss; 10 = 49.6 ÷ (6 h × 85%). The methods differ as well as the schedule | **Follows the C2 decision:** 10 (13). The rates and 85% allowance remain unmeasured assumptions |
| **C4** | Lanes: 9 bays × 6 × 3 = 162, stated 160 (PL: "13 spare"; it would be 15). M2 uses 4 lanes × 4 levels (Inputs!B68:B69) | 162 physical, 147 used; verify with the shelf supplier |
| **C5** | SKUs on carton flow: "147 lanes, 50 SKUs" (A2 p.8) against 57 (A2 p.7; TF; PL) | 57 |
| **C6** | RF handhelds 20 vs 12; printers 8 vs 10; pick-to-light 147 vs 154 points | Treat devices as configurable; assume light modules on pallet faces too (154) |
| **C7** | TF sl.16: WMS "commands" conveyor, lights and scales; A2 p.1, p.19 and TF sl.17: WCS controls them | WMS → WCS → devices |
| **C8** | TF sl.16 notes an earlier analysis treated ERP and OMS as one layer; A2 p.19 writes "ERP/OMS" | Model ERP and OMS as separate logical interfaces |
| **C9** | Supplier delivery cycle: A2 "7–28 days"; M2 14 or 28; TF notes Operations Analyst 14–28 | Per-supplier setting |
| **C10** | Q4 outbound 33.6 pallets/day (A2) vs 35.05 (M2) | 33.6 (v9) |
| **C11** | Days of stock: wire 14 (TF sl.16 lot sizing), 18 / 35 days cover (M2), DSI about 12 (A2) | Different definitions; define per use |
| **C12** | Heavy-load rule: A2/TF mention only ≥ 930 kg; M2 also limits 600–929 kg to level 4 | Keep both (P6) |
| **C13** | `docs/Tung - Operation.docx` (earlier Vietnamese draft of TF) has refill before 09:00 / 11:30–13:30 / after 16:00, pick wave 1 07:00–09:00 (30% of lines), wave 2 09:30–13:00 (70%), about 7 pickers (Q4 9–10) | Keep the accepted TF schedule (P2); windows are configurable |
| **C14** | Pick line 31.1 m (A2 p.7) vs 30.8 m (A2 poster 1); conveyor 32 m (TF) vs about 31 m + 4 m spur (A2 poster III) | 31.1 m pick line |
| **C15** | Location code: A2 p.19 gives `D08-B03-L2-P1`; the phase 2.5 brief asks for a format "such as `R01-S01-L01-P01`" | Software uses `R08-S03-L02-P01`; R01–R18 = D1–D18, S = bay. Rack faces keep their D names in the design documents. Team to confirm before labels are printed |
| C16 | The phase 5 request lists 2 electric pallet trucks; the reference documents give 6 pallet jacks (section 11) | Phase 6.5: the owner gave 2 as the current reference. The software runs 2 (configurable); the design figure of 6 is kept here as the conflict until a newer approved schedule settles it (P19) |
| C17 | The request's single forklift operator per shift does not cover two working reach trucks and a spare | Phase 6.5: the relief driver is a cross-trained member of the existing direct headcount, not an added head (P19) |
| C18 | The 3D model `warehouse2.blend` differs from the documents: rack depth about 18.5 m against 22.4 m, level pitch about 1.2 m against 1.5 m, left annex about 11.7 m wide against 15 m, 4 carton-flow bays drawn against 9 | Phase 6.5: the web copy of the model is corrected to 22.4 m racks and 9 carton-flow racks; the annex figure was a misreading (the wing is 14.75 m). Rack aisles (about 1.7 m clear against 4.5 m) and the cage gates remain open (P18, C19) |
| C19 | The 3D model's nine rack aisles are 1.7–2.4 m clear between load blocks (1.7, 2.1 and 1.8 m for the three inside the cage). A2 p.5 gives 4.5 m for the nine truck aisles; A2 p.1 and p.7 give 4.5 m for the forklift spine as well (model: 4.94 m). On 14 Dec 2026 the owner stated that the 4.5 m refers to the main spine. The cage front fence has one door, so rack faces R01–R04 cannot be reached without crossing it | Not resolved: the two statements about 4.5 m are both kept. The 1.7 m aisle is an ordinary rack aisle that happens to lie inside the cage, not a separate cage aisle. Owner decision: model unchanged, no widening without confirmed dimensions, no gate invented. Access to R01–R04 is unverified and excluded from distance, speed, benchmark, routing and productivity figures; the route check keeps failing |

### C1 detail: superseded M2 values (status X)

| Item | M2 file | A2 (current) |
|---|---|---|
| Building | 70 × 50 m, 3,500 m² (Inputs!B6, B8) | 65 × 44 m + wing |
| Plan for phase 2 | 1,500 m² expansion pad | left wing, 6th level |
| Rack positions | 2,000 (20 rows × 10 sections) | 1,440 (18 × 8) |
| Positions needed at Q4 | 780 | 643 |
| Average / peak stock | 344 / 735 pallets | 310 average |
| Inbound staging | floor-area method, 100.8 m² | 7 × 3 lanes |
| Trucks per wave / outbound capacity | 10 / 80 pallets | 9 / 72 |
| Outbound staging | 96 m² | 8 × 4 lanes |
| Slow-SKU picking | 211 Euro bins, decant station | no bins, carton flow |
| Pallet faces | 17 | 7 |
| Pick line | 45 m | 31.1 m |
| VAS | kitting + cut-to-length | kitting only |
| Charging bays | 4 | 6 |
| Motorbikes / cars | 50 / 5 | 36 / 6 |

---

## 15. Missing data

**Documents referred to but not supplied:** assignment brief; M1 land table; M2 Excel v9; M3; Operations Analyst study; slide plan (slides 5, 9–11, 22–26); Assignment 1a; CAD drawings.

| ID | Missing | Why the WMS needs it |
|---|---|---|
| M01 | Real or sample order history | waves, slotting, min/max |
| M02 | Store master: addresses, routes, drop order, truck assignment | waves and reverse stacking |
| M03 | SKU-to-location and lane map; which SKU is in which bay | the core location setup |
| M04 | Barcodes, supplier codes, weights and dimensions verified | scanning and weight check |
| M05 | Min and max per pick location | replenishment trigger (PL §8 lists this as open) |
| M06 | Weight-check tolerance | packing block rule |
| M07 | Receiving over/short/damage tolerance and PO closing rules | receiving exceptions |
| M08 | Lot or serial tracking rules; whether FIFO is by receipt date across lots | traceability and warranty |
| M09 | Kit codes and BOMs | kitting |
| M10 | User roles, permissions, approval limits | security (only shift-leader approval is mentioned) |
| M11 | ERP, OMS, WCS interfaces: messages, timing, errors | integration |
| M12 | Order amendment, cancellation, backorder and allocation-priority rules | allocation |
| M13 | Downtime procedures (WMS, Wi-Fi, lights, scales, power) | resilience |
| M14 | Customer refund or exchange policy; scrap approval | returns |
| M15 | A confirmed order cut-off (15:00 is only an assumption in TF) | OMS rule |
| M16 | Count tolerance and recount rules; which ABC drives counting | cycle counting |
| M17 | Pallet and LPN label formats; `P` in the location code | labelling |
| M18 | KPI formulas and reporting periods | reporting |

---

## 16. Potential operational inconsistencies `[KB]`

| ID | Issue | Impact | Recommendation |
|---|---|---|---|
| **I1** | 4 pallets per 2.5 t truck assumes about 550 kg each. Wire pallets weigh 640–977 kg (M2 `Slotting`), so four would be 2.6–3.9 t | Overloaded trucks | WMS validates load weight, not just pallet count |
| **I2** | Staging lanes are 1.0 m wide and pallets are at least 1.0 m: no clearance (inbound lane width is implied by the stated geometry, not written) | Staging may not fit | Verify on CAD; make lane capacity configurable |
| **I3** | "No cross-dock", but pre-sold pallets flow inbound to outbound, skipping "available after put-away" | Status model conflict | Explicit flow-through process and status |
| **I4** | Short picks call for "urgent replenishment", but refilling is locked during pick blocks for safety | No safe way to resolve a short mid-wave | Define an exception: pause the zone and unlock, or short the line |
| **I5** | One carton per store: no check that 12 or more retail lines fit one 40 × 30 × 30 cm carton | Overflow cartons unhandled | Support several cartons per order (`x/y` labels already allow it) |
| **I6** | Picking "one truck round ahead" (A2 p.9) against a pick block starting 2 hours before the first truck | Staging could exceed the 2-round limit | Release picking by truck round |
| **I7** | Station staffing figures exceed 14 if concurrent; "locked" refill also removes the refiller from productive work during blocks | Labour plan is tight | Simulate before fixing shifts |
| **I8** | Demand is modelled twice: 450 jobs/day (stock, pallets) and 200 orders × 20 lines (labour). Nothing reconciles them | Test data may be inconsistent | Generate test orders from the job BOM and compare |
| **I9** | Two ABC classes (value, velocity) | Ambiguous counting and slotting | Velocity for slotting; value for counting (P8) |
| **I10** | A2 p.20 says density falls from 39.1% to 38.2% after adding a door and level; the footprint does not obviously change | Minor documentation error | Ignore for software |
| **I11** | Refill windows B and C overlap loading and put-away; reach trucks are only 2 working for put-away, refill and whole-pallet orders | Contention for trucks | Task priority and interleaving in WMS |
| **I12** | At 3% defects in Q4 the RTV cell is at 81%, already above the 80% pickup trigger | Frequent early pickups | Configurable threshold |
| **I13** | Weight check covers parcels, but wire reels and whole cartons bypass packing | Weaker control on the highest-value goods (wire about 61% of value) | Keep per-reel scan and final-check verification |

---

## 17. Relationships between ERP, OMS, WMS and WCS (A2 p.19; TF sl.16)

```
Stores ──orders──► OMS ──outbound orders, ASN──► WMS ──commands──► WCS ──► conveyor, pick-to-light, scales
                                                  │  ◄─confirmations─┘
                                                  ├──dispatch confirmation──► ERP ──► e-invoice, receivables, accounting
                                                  └──tasks and scans──► RF handhelds, truck computers, printers (Wi-Fi)
```

| System | Owns | Sends to WMS | Receives from WMS |
|---|---|---|---|
| **ERP** | prices, receivables, accounting, e-invoices | (master data and POs: not specified) | dispatch confirmation |
| **OMS** | store orders, cut-off, availability check, grouping by route and wave (1 or 2) | outbound orders, **ASNs** | (availability and status feedback: implied) |
| **WMS** | locations, stock, tasks, wave release, FIFO, kitting, counts, holds, RMA | n/a | n/a |
| **WCS** | conveyor, pick-to-light, scales | confirmations (`[KB]` implied) | equipment instructions |

Points to settle: TF sends ASNs from the OMS although they originate with suppliers against purchase orders, which normally live in the ERP; no system is named as item or store master. The team has no ERP yet, and ERP/OMS are to be selected with the WMS. TF suggests an enterprise cloud WMS (Oracle or Blue Yonder) from vendor press material. This project's software should therefore define **its own interface contracts with simulators** for ERP, OMS and WCS (P10).

Phase 1 scope per A2 p.19: WMS + RF, pick-to-light (147 lanes), pick-and-pass conveyor, telescopic conveyor, dock appointments.

### 17.1 Budget reference (TF App., all estimates, excluding VAT and duty)

| Group | US$ |
|---|---|
| Lifting and transport | 142,200 |
| Storage | 94,040 |
| Conveyor, pick-to-light, scales, packing | 102,945 |
| Docks | 77,280 |
| Information systems (WMS 110,000; WCS integration 40,000) | 217,760 |
| Benches | 13,356 |
| Building infrastructure | 273,780 |
| **Total / with 10% contingency** | **921,361 / 1,013,497** |

---

## 18. Working assumptions (accepted with the baseline; changeable)

The owner approved this baseline on 13 Dec 2026, including the recommended interpretations in sections 14 and 16. Approval does not turn assumptions or unverified figures into confirmed facts: their status codes are unchanged.

| ID | Assumption |
|---|---|
| P1 | Precedence: A2 > PL (refill mechanics) / TF (process detail) > M2 (SKU data only) |
| P2 | TF shift schedule applies, with 10 pickers (Q4 13); accepted by the project owner 13 Dec 2026. Times are configuration |
| P3 | 162 physical carton-flow lanes, 147 in use |
| P4 | 57 SKUs on carton flow; 7 also on pallet faces; wire only in the cage |
| P5 | The 7 pallet-face SKUs are those derived in section 3.3 |
| P6 | Level rules: ≥ 930 kg L1–2; 600–929 kg L1–4; devices and enclosures not on L5 |
| P7 | M2 SKU quantities, weights and pack sizes are usable as seed data, flagged unverified |
| P8 | Velocity class drives slotting; value class drives cycle-count frequency |
| P9 | WMS talks to equipment only through the WCS |
| P10 | **Confirmed by owner 13 Dec 2026:** this is a demo; ERP, OMS and WCS are simulated behind defined interfaces |
| P11 | Volumes: 200 orders and 4,000 lines/day normal, × 1.3 in Q4 |
| P12 | Racks, levels, doors, zones, devices and thresholds are configurable for expansion |
| P13 | Weight tolerance and other undefined thresholds will be settings with no hard-coded value |
| P14 | Location code `P` = pallet slot 1–2 within a bay |
| P15 | Software location codes follow C15 (R = rack face D, S = bay) |
| P16 | Phase 5 demonstration rules (count intervals, approval of every adjustment, quarantine and exception time limits, maintenance intervals, substitution mappings, a relief forklift operator) are software assumptions: ASSUMPTIONS.md A-38 to A-49 |
| P17 | One outbound schedule is used: pick 07:00–09:00 and 09:30–13:00, load 09:00–11:30 and 13:30–16:00, refill after 16:00, cut-off 15:00 the day before, as stated in the phase 4 and 5 requests. This replaces the TF pick blocks of P2 for the software |
| P18 | In the digital twin the supplied 3D model gives the appearance and the database gives capacity and addresses. Where the model lacks a position (returns door I3, annex cells, kit buffer) it is placed provisionally: ASSUMPTIONS.md A-50 to A-56 |

### Questions for your review

1. Can you supply Excel v9, the brief and M3?
2. ~~Is the TF shift schedule (C2) accepted?~~ Answered 13 Dec 2026: yes.
3. ~~Demonstration or live operation?~~ Answered 13 Dec 2026: demonstration with simulated ERP/OMS/WCS.
4. ~~Interface language?~~ Answered 13 Dec 2026: English.
5. ~~Are the proposed KPI formulas (13.2) acceptable?~~ Answered 13 Dec 2026: yes.

**Added 14 Dec 2026 (Phase 6.5), provisional until confirmed:** P19 2 electric pallet trucks and 3 reach trucks (2 active, 1 spare). The relief forklift operator is a cross-trained member of the existing 14 (Q4 18), not an extra head. I3 is beside I2 near quarantine; the kit buffer is beside kitting towards outbound; the left annex serves RTV, empty pallets, packaging and auxiliary storage, with cell assignments editable. P20 Until the rack aisle widths and cage gates are confirmed on site, no equipment route is treated as verified, and R01–R04 routes are not used for any travel-based figure.

**Added 15 Dec 2026 (Phase 7), provisional until confirmed:** P21 analytics assume the rostered 14 or 18 are present 07:00–16:00, as there is no attendance source; further planning assumptions are A-61 to A-66 in ASSUMPTIONS.md.

---

## 19. Extraction report and change log

### What was read

| File | Method | Result |
|---|---|---|
| A2 pages 1–21 | text extraction | Text read in full |
| A2 pages 22–37 | image posters with no text layer; viewed in a browser | **Only partly read**: titles, layout and main content visible; small labels, parameter boxes and dimension callouts not reliably legible, and not every page was viewed at reading size |
| A2 figures on pages 1–21 | not examined as images beyond page overviews | Diagram-only information may be missed |
| PL | text extraction | Text read; its schematic not examined visually (it says it is not to scale) |
| TF | XML text and tables | Read in full; no embedded images |
| M2 | XML, saved values and formulas | All sheets sampled or read. `SKU data`, `Allocation`, `Slotting` columns used selectively; values **not recalculated** |

No numbers were taken from the posters or measured from drawings. External sources cited inside the documents were **not** checked.

### Arithmetic checked

Matches: land budget total (9,800); warehouse depth (44 m) and front-band width (65 m); 1,440 / 1,728 / 2,112 positions; 643 = 45%; pick-line length 31.1 m; dock capacities 288 and 72; labour-hours 49.6 / 64.5; 10 and 13 pickers; packing 8.0 h; kitting 12.0 h and capacity; RTV 73 m²; budget group total.

Does not match: carton-flow lane count (C4).

### Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 13 Dec 2026 | First consolidation from the four reference files. Awaiting review |
| 0.2 | 13 Dec 2026 | Owner accepted the TF shift schedule (C2, C3, P2) |
| 0.3 | 13 Dec 2026 | Owner confirmed the project is a demo with simulated ERP, OMS and WCS (P10) |
| 0.4 | 13 Dec 2026 | Owner chose English as the interface language |
| 0.5 | 13 Dec 2026 | Owner approved the KPI formulas in 13.2 |
| 1.0 | 13 Dec 2026 | Owner approved the knowledge base as the baseline for the next phase |
| 1.1 | 13 Dec 2026 | Development phase 1: added `Tung - Operation.docx` (C13); corrected the 15:00 cut-off, where "A" meant assumption; added C14; A2 posters read at full resolution and floor-plan coordinates measured (see WAREHOUSE_CONFIGURATION.md), which supersedes the earlier statement that poster detail was not legible. Site x = warehouse x + 19 m |
| 1.2 | 13 Dec 2026 | Development phase 2.5: added C15 and P15 (location code format) |
| 1.3 | 13 Dec 2026 | Development phase 3: no warehouse fact changed. Software planning values not stated in the sources (arrival window, 6 quarantine positions, late and waiting limits) are recorded in ASSUMPTIONS.md A-19 to A-25 |
| 1.4 | 13 Dec 2026 | Development phase 4: no measured warehouse fact changed. The phase 4 request states a ±2% packing tolerance (M06), 2.5 t / 4-pallet vehicles and wave times that follow `Tung - Operation.docx` rather than the accepted TF pick blocks (C13); the software uses them provisionally (ASSUMPTIONS.md A-30, A-35). Kit BOMs, stores, routes and pick-location limits are synthetic (A-26 to A-32); M03 and M05 remain open |
| 1.5 | 13 Dec 2026 | Development phase 5: no measured warehouse fact changed. Added conflicts C16 and C17 and assumptions P16 and P17 (shared schedule from the phase 4 and 5 requests; demonstration rules for counting, returns, exceptions and equipment) |
| 1.6 | 14 Dec 2026 | Development phase 6: the supplied 3D model was audited. Added C18 (model against documented dimensions) and P18. No documented warehouse fact changed |
| 1.7 | 14 Dec 2026 | Development phase 6.5: fleet figure of 2 pallet trucks and the relief operator rule recorded (C16, C17, P19); web model corrected (C18); added C19 (rack aisle width and cage gates in the model). No measured warehouse fact changed |
| 1.8 | 14 Dec 2026 | Owner decision: the 3D model's cage fence and rack aisle width stay unchanged for now (C19). No warehouse fact changed |
| 1.9 | 14 Dec 2026 | Recorded the owner's statement on the 4.5 m dimension beside A2 p.5 and the re-measured rack aisles, 1.7–2.4 m (C19); added P20 (R01–R04 access unverified). No documented value changed |
| 1.10 | 15 Dec 2026 | Development phase 7: analytics built on the documented headcount, rates and capacities; added P21. Picking labour at Q4 computes to 64.515 h (documented as 64.5). No documented value changed |

---

## Appendix A. SKU master (from M2 `SKU data` rows 2–82 and `Allocation` columns C–D)

All values are unverified seed data (status A, see P7). Pallet kg = units per pallet × unit weight `[KB]`. Value and velocity are ABC classes. For wire the unit is a 100 m coil.

| SKU | Family | Description | Unit | Units/carton | Units/pallet | Unit kg | Pallet kg | Value | Velocity |
|---|---|---|---|---|---|---|---|---|---|
| CB-MCB-1P06 | Protection | MCB 1P, 6 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | B |
| CB-MCB-1P10 | Protection | MCB 1P, 10 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | B | A |
| CB-MCB-1P16 | Protection | MCB 1P, 16 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | B | A |
| CB-MCB-1P20 | Protection | MCB 1P, 20 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | B | A |
| CB-MCB-1P25 | Protection | MCB 1P, 25 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | A |
| CB-MCB-1P32 | Protection | MCB 1P, 32 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | A |
| CB-MCB-1P40 | Protection | MCB 1P, 40 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | B |
| CB-MCB-1P50 | Protection | MCB 1P, 50 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | C |
| CB-MCB-1P63 | Protection | MCB 1P, 63 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 144 | 5184 | 0.104 | 539 | C | C |
| CB-MCB-2P06 | Protection | MCB 2P, 6 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | C |
| CB-MCB-2P10 | Protection | MCB 2P, 10 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | C |
| CB-MCB-2P16 | Protection | MCB 2P, 16 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | C |
| CB-MCB-2P20 | Protection | MCB 2P, 20 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | C |
| CB-MCB-2P25 | Protection | MCB 2P, 25 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | B |
| CB-MCB-2P32 | Protection | MCB 2P, 32 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | A |
| CB-MCB-2P40 | Protection | MCB 2P, 40 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | A |
| CB-MCB-2P50 | Protection | MCB 2P, 50 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | B |
| CB-MCB-2P63 | Protection | MCB 2P, 63 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 72 | 2592 | 0.208 | 539 | C | B |
| CB-MCB-3P06 | Protection | MCB 3P, 6 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P10 | Protection | MCB 3P, 10 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P16 | Protection | MCB 3P, 16 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P20 | Protection | MCB 3P, 20 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P25 | Protection | MCB 3P, 25 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P32 | Protection | MCB 3P, 32 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P40 | Protection | MCB 3P, 40 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P50 | Protection | MCB 3P, 50 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-MCB-3P63 | Protection | MCB 3P, 63 A, C-curve, 4.5 kA, IEC 60898-1 | pc | 48 | 1728 | 0.315 | 544 | C | C |
| CB-RCCB-2P25 | Protection | RCCB 2P, 25 A, 30 mA, AC type, IEC 61008-1 | pc | 54 | 1944 | 0.195 | 379 | B | B |
| CB-RCCB-2P40 | Protection | RCCB 2P, 40 A, 30 mA, AC type, IEC 61008-1 | pc | 54 | 1944 | 0.195 | 379 | B | B |
| CB-RCCB-2P63 | Protection | RCCB 2P, 63 A, 30 mA, AC type, IEC 61008-1 | pc | 54 | 1944 | 0.195 | 379 | B | B |
| CB-RCBO-1N06 | Protection | RCBO 1P+N, 6 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | C | C |
| CB-RCBO-1N10 | Protection | RCBO 1P+N, 10 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | B | A |
| CB-RCBO-1N16 | Protection | RCBO 1P+N, 16 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | A | A |
| CB-RCBO-1N20 | Protection | RCBO 1P+N, 20 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | B | A |
| CB-RCBO-1N25 | Protection | RCBO 1P+N, 25 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | B | B |
| CB-RCBO-1N32 | Protection | RCBO 1P+N, 32 A, C-curve, 4.5 kA, 30 mA, IEC 61009-1 | pc | 120 | 4320 | 0.14 | 605 | C | B |
| CB-ENC-08 | Protection | Flush enclosure, 8 modules (18 mm), plain door | pc | 1 | 260 | 0.54 | 140 | C | B |
| CB-ENC-12 | Protection | Flush enclosure, 12 modules (18 mm), plain door | pc | 4 | 180 | 0.68 | 122 | A | A |
| CB-ENC-18 | Protection | Flush enclosure, 18 modules (18 mm), plain door | pc | 4 | 96 | 1.21 | 116 | B | A |
| CB-ENC-24 | Protection | Flush enclosure, 24 modules (18 mm), plain door | pc | 5 | 60 | 1.27 | 76 | B | B |
| CB-ENC-36 | Protection | Flush enclosure, 36 modules (18 mm), plain door | pc | 1 | 60 | 1.61 | 97 | C | C |
| WD-SW1-WH | Device | Switch 1-way 16AX 250V, S-size | pc | 240 | 8640 | 0.031 | 268 | A | A |
| WD-SW2-WH | Device | Switch 2-way (staircase) 16AX 250V, S-size | pc | 240 | 8640 | 0.031 | 268 | B | C |
| WD-SWI-WH | Device | Intermediate switch 16AX 250V, S-size | pc | 240 | 8640 | 0.031 | 268 | B | C |
| WD-SWD-WH | Device | Double-pole switch 20A 250V (water heater/AC) | pc | 240 | 8640 | 0.035 | 302 | A | C |
| WD-SK2-WH | Device | Socket 2-pin 16A 250V, S-size | pc | 240 | 8640 | 0.031 | 268 | C | C |
| WD-SK3-WH | Device | Socket 3-pin with earth 16A 250V, 2S-size | pc | 120 | 4320 | 0.052 | 225 | A | B |
| WD-SKD-WH | Device | Double socket 3-pin 16A 250V, E-size | pc | 80 | 2880 | 0.069 | 199 | A | A |
| WD-SIS-WH | Device | Switched double socket 3-pin 16A, complete | pc | 80 | 2880 | 0.118 | 340 | A | C |
| WD-TV-WH | Device | TV socket, coaxial 75 Ω | pc | 240 | 8640 | 0.014 | 121 | B | C |
| WD-LAN-WH | Device | Data socket RJ45 Cat6, shuttered | pc | 240 | 8640 | 0.02 | 173 | A | C |
| WD-PL1-WH | Device | Grid plate 1-gang, 120x70 mm | pc | 80 | 2880 | 0.03 | 86 | A | A |
| WD-PL2-WH | Device | Plate 2-gang, 120x70x25.7 mm | pc | 80 | 2880 | 0.035 | 101 | B | A |
| WD-PL3-WH | Device | Grid plate 3-gang | pc | 80 | 2880 | 0.04 | 115 | B | C |
| WD-BC-WH | Device | Blank cover module | pc | 240 | 8640 | 0.008 | 69 | C | B |
| WD-BXF | Device | Flush mounting box (for all AvatarOn A plates) | pc | 100 | 3600 | 0.06 | 216 | A | A |
| WD-BXS-WH | Device | Surface mounting box | pc | 50 | 1800 | 0.08 | 144 | C | C |
| WR-CV15-RD | Wire | CV 1x1.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 320 | 2.3 | 736 | A | A |
| WR-CV15-YE | Wire | CV 1x1.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 320 | 2.3 | 736 | C | C |
| WR-CV15-BU | Wire | CV 1x1.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 320 | 2.3 | 736 | A | A |
| WR-CV15-BK | Wire | CV 1x1.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 320 | 2.3 | 736 | A | A |
| WR-CV15-GY | Wire | CV 1x1.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 320 | 2 | 640 | B | A |
| WR-CV25-RD | Wire | CV 1x2.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 3.3 | 924 | A | A |
| WR-CV25-YE | Wire | CV 1x2.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 3.3 | 924 | B | B |
| WR-CV25-BU | Wire | CV 1x2.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 3.3 | 924 | A | A |
| WR-CV25-BK | Wire | CV 1x2.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 3.3 | 924 | A | A |
| WR-CV25-GY | Wire | CV 1x2.5 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 3.2 | 896 | A | A |
| WR-CV40-RD | Wire | CV 1x4.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 176 | 5.3 | 933 | A | A |
| WR-CV40-YE | Wire | CV 1x4.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 176 | 5.3 | 933 | B | C |
| WR-CV40-BU | Wire | CV 1x4.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 176 | 5.3 | 933 | A | B |
| WR-CV40-BK | Wire | CV 1x4.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 176 | 5.3 | 933 | A | B |
| WR-CV40-GY | Wire | CV 1x4.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 176 | 5.3 | 933 | A | A |
| WR-CV60-RD | Wire | CV 1x6.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 7.4 | 977 | A | B |
| WR-CV60-YE | Wire | CV 1x6.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 7.4 | 977 | C | C |
| WR-CV60-BU | Wire | CV 1x6.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 7.4 | 977 | A | C |
| WR-CV60-BK | Wire | CV 1x6.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 7.4 | 977 | A | C |
| WR-CV60-GY | Wire | CV 1x6.0 mm², 7-strand Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 7.4 | 977 | A | B |
| WR-VCMD075-WH | Wire | VCmd 2x0.75 mm², class 5 Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 280 | 2.8 | 784 | B | B |
| WR-VCMD10-WH | Wire | VCmd 2x1.0 mm², class 5 Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 224 | 3.4 | 762 | A | A |
| WR-VCMD15-WH | Wire | VCmd 2x1.5 mm², class 5 Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 192 | 4.4 | 845 | A | B |
| WR-VCMD25-WH | Wire | VCmd 2x2.5 mm², class 5 Cu, PVC, 0.6/1 kV, AS/NZS 5000.1 | coil 100 m | 1 | 132 | 6.6 | 871 | A | C |
