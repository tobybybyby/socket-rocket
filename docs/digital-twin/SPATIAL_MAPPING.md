# Spatial mapping

`src/domain/spatial.ts` is the only place that turns a database location code into a position. The 2D plan and the 3D view both use it, so they always agree.

- Units: metres. Origin at the model's origin, x to the right, y towards the back, h up. Three.js uses (x, h, −y).
- Every anchor carries: code, zone, position, size (width, depth, height), confidence and source.
- [spatial-manifest.json](spatial-manifest.json) lists all anchors and zones. `tests/twin.test.ts` regenerates it and checks it.
- Positions measured from the model are written by the export script to `src/domain/spatial-measured.json`.

## Validation

| Check | Result |
|---|---|
| Database locations (virtual ones excluded) | 1,693, all mapped |
| Reserve positions | 1,440 distinct anchors (18 faces × 8 sections × 2 positions × 5 levels) |
| Carton-flow lanes | 162 |
| Pallet faces | 7 |
| Inbound / outbound staging | 21 / 32 |
| Doors | 6 |

## Confidence

**Confirmed** = read straight from the model and unambiguous. **Assumed** = inferred from the model and the documents. **Provisional** = no source says it; check before relying on it.

Of 1,693 anchors: 7 confirmed, 1,673 assumed, 13 provisional. The reserve positions are "assumed" because the faces and levels are measured from the model, but which face is R01 and which end is section 1 is our choice.

| Mapping | Confidence | Basis |
|---|---|---|
| Vehicle doors I1, I2, O1–O3 | confirmed | The model's parked vehicles |
| Quarantine area, conveyor belt | confirmed | Modelled floor area and belt |
| Reserve face and level | assumed | Measured rack columns and beams (A-50) |
| Forward pallet faces and lanes | assumed | Model's pick line divided by the documented counts (A-51) |
| Staging, benches, equipment parking | assumed | Matching objects of the model (A-52) |
| Door I3 | provisional | Not identifiable in the model (A-53) |
| Annex storage and RTV cells | provisional | `src/config/annex-cells.json` (A-54) |
| Kit buffer | provisional | Not modelled (A-55) |

## Selection

A location is identified by its database code everywhere: search, 2D click, 3D click, drawer and camera focus. Clicking a pallet face in the 3D view opens the same record as clicking it in the plan.

## Phase 6.5 changes

The model is now `warehouse-static-r2.glb`: racks 22.4 m deep, 9 carton-flow racks, cage front at y = 14.8 m. Anchors were recalculated from `layout` in `spatial-measured.json`. Confidence is one of confirmed, from the model, by rule, provisional, invalid or unmapped; a generated coordinate is never counted as confirmed. Results: SPATIAL_VALIDATION_REPORT.md.
