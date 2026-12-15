# Spatial validation report

Written by `tests/refinement.test.ts` on a freshly seeded database; the same checks run in the twin under **Validate** against whatever data is on screen.

## Results

| Check | Result | Finding |
|---|---|---|
| 1,440 unique reserve location ids | Pass | 1440 unique ids, 1440 records placed |
| 80 positions on every rack face | Pass | 18 faces × 80 |
| Every location has an anchor or is listed unresolved | Pass | 1693 anchored, none unresolved |
| No two positions overlap | Pass | 1685 volumes checked in pairs |
| Reserve pallets sit on one of the five rack levels | Pass | levels at 0.375, 1.75, 3.375, 5, 6.375 m |
| Nothing floats: floor, belt, flow-rack level or rack level | Pass | every base height is a support |
| No pallet or floor position cuts through a rack | Pass | all inside their bay or clear of the racks |
| Objects lie inside their zones | Pass | centres inside |
| Staging positions lie wholly within their boundaries | Pass | inbound, outbound and quarantine footprints inside |
| Equipment routes stay clear of racks, conveyor and fences | **Fail** | 18 of 232 routes cross a fixed structure |
| Forklift spine at least 4.5 m | Pass | 4.94 m between the refill walkway and the rack fronts; 4.53 m at the cage fence |
| Operational locations can be selected | Pass | every anchor has a clickable volume |
| No two locations share an anchor | Pass | all anchors distinct |
| One pallet per reserve position | Pass | no position holds two licence plates |

## Mapping confidence of 1693 database locations

| Status | Locations |
|---|---|
| Confirmed | 7 |
| Geometry-derived | 1445 |
| Rule-derived | 228 |
| Provisional | 13 |
| Invalid | 0 |
| Unmapped | 0 |

- **Confirmed**: the model object and the documented item identify each other (quarantine floor, conveyor belt, docks O1–O3, I1, I2).
- **Geometry-derived**: measured from the corrected model, but which record it stands for is a convention (for example section 1 nearest the spine).
- **Rule-derived**: calculated inside a modelled area by a stated rule (pallet faces, carton lanes, staging slots, benches).
- **Provisional**: no source gives the position (I3, annex cells, kit buffer).

## Items the checks list

### Equipment routes stay clear of racks, conveyor and fences

- R01-S04-L01-P02: cage front fence
- R01-S05-L01-P01: cage front fence
- R01-S05-L01-P02: cage front fence
- R01-S06-L01-P01: cage front fence
- R01-S06-L01-P02: cage front fence
- R01-S07-L01-P01: cage front fence
- R01-S07-L01-P02: cage front fence
- R01-S08-L01-P01: cage front fence
- R01-S08-L01-P02: cage front fence
- R03-S04-L01-P02: cage front fence
- R03-S05-L01-P01: cage front fence
- R03-S05-L01-P02: cage front fence
- … 18 of 232 routes cross a fixed structure

## What is and is not verified

| Question | Status |
|---|---|
| Inventory location mapping | Valid for the statuses above; says where stock is recorded, not how to reach it |
| Equipment accessibility | **None verified**: no route has been surveyed on site |
| Movement paths | All estimated, including those that are clear in the model |
| Physical access to R01–R04 | **Unresolved** (4 faces, 320 positions): the real cage gates are unknown |

No distance, speed, labour benchmark, route optimisation or equipment productivity figure may use an R01–R04 route. Put-away gives no distance for them and ranks all cage faces without travel. Recorded stock movements and recorded task durations are not affected.

## Unresolved differences

1. **Cage access.** The model's wire cage has a continuous front fence with one door (at the aisle between R05 and R06). The aisles serving R01–R04 can only be reached through the fence, and the 0.41 m between fence and racks is too narrow to drive along. No gates have been invented: please confirm where the cage gates are.
2. **Section and position order** (A-50): section 1 is taken as nearest the spine; the documents do not say.
3. **Annex cell positions** and the **kit buffer** and **I3** places are provisional and stay editable.
4. **Flow racks** are built from the model's own shelf and post parts; the lane dividers are not physical measurements of the real racks.
