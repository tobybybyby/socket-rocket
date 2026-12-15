# Model audit: warehouse2.blend

Audited 13–14 Dec 2026 with `scripts/blender/inspect_warehouse.py`. Full dump: [model-inventory.json](model-inventory.json). Reference renders: [renders/](renders/).

## Compatibility

| Item | Finding |
|---|---|
| Source file | `docs/warehouse-model/warehouse2.blend`, about 149 MB, a copy of the supplied file. Never saved by any script |
| Blender used | 5.3.1 (file format 5.1.30). Opens without errors |
| How Blender was run | Unpacked from the supplied installer into a temporary folder, **not installed**. Run with `--background --factory-startup --disable-autoexec` |
| Linked library | Blender's own `geometry_nodes_essentials.blend`. It comes with Blender, so nothing is missing |
| Images | 155, of which 154 are packed in the file. No missing textures |
| Units | Metric, but the model is drawn 5.0 × 4.08 × 0.40 units. **1 unit = 22 m** (110 m site / 5.0) |

## Contents

3,370 objects: 1,665 empties, 1,703 meshes, 1 camera, 1 light. 341 materials, 1,353,064 triangles, one collection. Most names are generic (`Cube.035`, `Sketchfab_model.014`), so objects are classified by material, size and position (`scripts/blender/classify_assets.py`).

Modifiers (mostly geometry nodes) are applied before export. Forklifts are single merged meshes, so masts and forks cannot move separately.

## Comparison with the supplied screenshots

The renders match the three screenshots in layout: green land, grey yard, two blue inbound trucks, three gates, offices and parking on the right, left annex, blue-and-orange racking at the back, the L conveyor and the benches at the front. No part of the layout was redesigned.

## Model against documented dimensions

The model is not stretched to fit the documents. Capacity and addresses come from the database.

| Item | Model | Documents | How it is handled |
|---|---|---|---|
| Warehouse footprint | about 65.5 × 44 m | 65 × 44 m | Matches |
| Left annex width | about 11.7 m | 15 m | Model kept |
| Rack depth (front to back) | 18.5 m | 22.4 m | Model kept; 8 sections share the 18.5 m |
| Level pitch | about 1.2 m | 1.5 m | Model kept |
| Carton-flow bays | 4 drawn | 9 | The twin draws the 9 documented bays of records over the model's pick line |
| Parked vehicles | 36 motorbikes, 6 cars | 36 / 6 in section 2 comparison | Matches |
| Roof | not modelled | 10 m clear height | Optional outline at 10 m |
| Kit buffer shelving | not modelled | 7 positions | Positions are provisional |

## To verify by hand

1. Which cell of the left annex holds which documented area (`src/config/annex-cells.json`).
2. Where the returns door I3 is. The model shows two inbound vehicles only.
3. Rack face numbering: face 1 is taken as the leftmost, section 1 as nearest the forklift axis.
4. The dimension differences above, against the drawings (no CAD file was supplied).

## Phase 6.5 correction

The left annex figure above (about 11.7 m) measured the fenced cell only. The wing is 14.75 m wide, which matches the documented 15 m. Rack depth and carton-flow differences are corrected in the web variant; see GEOMETRY_RECONCILIATION.md.
