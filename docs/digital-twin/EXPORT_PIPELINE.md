# Export pipeline

From `warehouse2.blend` to the web assets. The source file is only read.

| Script (`scripts/blender/`) | Does |
|---|---|
| `inspect_warehouse.py` | Lists objects, materials, images and sizes into `model-inventory.json` |
| `render_reference.py` | Renders the reference views |
| `classify_assets.py` | Rules that separate fixed scenery from movable things |
| `export_warehouse.py` | Writes the two GLB files and `src/domain/spatial-measured.json` |
| `validate_export.py` | Re-imports the GLB files, reports counts and renders them |

## Run

Blender 5.1 or newer. From the project root in PowerShell, with `$blender` set to the path of `blender.exe`:

```powershell
& $blender --background --factory-startup --disable-autoexec docs/warehouse-model/warehouse2.blend --python scripts/blender/export_warehouse.py -- "$PWD"
```

```powershell
& $blender --background --factory-startup --disable-autoexec --python scripts/blender/validate_export.py -- "$PWD" "$PWD/docs/digital-twin"
```

Run `npm test` and `npm run build` afterwards.

## What the export does

1. Applies modifiers.
2. Removes movable things from the scenery (stock, cartons, vehicles, equipment, people), so an empty position looks empty.
3. Exports one template for each movable thing; the application places copies from records.
4. Joins the scenery into five groups: site, walls, markings, racks, fixtures.
5. Limits textures to 256 px and compresses geometry with Draco. The decoder is served from `public/draco/`.

## Result (`export-validation.json`)

| File | Size | Triangles | Materials | Meshes (primitives) |
|---|---|---|---|---|
| `public/models/warehouse-static.glb` | 5.86 MB | 469,900 | 148 | 153 |
| `public/models/warehouse-templates.glb` | 0.35 MB | 25,023 | 29 | 39 |

The source has 1,353,064 triangles.

The application redraws the scenery with matte materials, so shine and roughness from Blender are not reproduced. From across the site, or in Low quality, a pallet load is drawn as a plain box.

A missing or unreadable model file switches the page to the 2D plan with a message.

## Phase 6.5 changes

The export applies `scripts/blender/corrections.py` and writes `warehouse-static-r2.glb` (the earlier `warehouse-static.glb` is kept). Fixed scenery is split into site, walls, racks, fixtures, markings, landscape, parked vehicles, offices and nine flow racks. `validate_export.py` checks the r2 file.
