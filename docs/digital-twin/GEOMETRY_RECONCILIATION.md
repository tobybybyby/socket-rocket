# Geometry reconciliation (Phase 6.5)

The documented design and the supplied model `warehouse2.blend` disagreed in places. The corrections are made by `scripts/blender/corrections.py` on a flattened copy during export. **`warehouse2.blend` is not edited**, and the first web model `public/models/warehouse-static.glb` is kept (also in `backups/models-phase6/`). The application now loads `warehouse-static-r2.glb`.

| Item | Model as supplied | Documented | What r2 does |
|---|---|---|---|
| Reserve rack depth | about 18.5 m | 22.4 m | Rack run stretched to 22.4 m, rear face unchanged. Level pitch grows by the matching 1.25 |
| Wire cage, fence and door | follow the old rack front | at the rack front | Moved with the racks; cage front at y = 14.8 |
| Carton flow | 4 visual bays | 9 racks, 6 lanes, 3 levels | The 4 bays are replaced by 9 racks of 2.44 m pitch (2.36 m wide) |
| Pallet pick faces | | 7 faces of about 1.3 m | Anchored x −27.4 to −18.3 |
| Forward-pick frontage | | about 31.1 m | 9.1 m of faces and 21.96 m of racks |
| Pick line rear, walkway, yellow axis line | | | Shifted 1.1 to 1.55 m to make room for the longer racks |
| Left annex width | the audit's "about 11.7 m" was the fenced cell only | 15 m | No change: the wing measures 14.75 m (x −50.18 to −35.43) |
| Scenery groups | one site layer | | Landscaping, parked vehicles and offices are separate objects so they can be switched off |

Forward picking: 7 pallet faces and 9 individually identified racks, 162 theoretical lanes, 147 allocated, 15 unallocated.

## Still different, not corrected

Owner decision, 14 Dec 2026: keep the model's cage fence and aisle width unchanged for now.

- **Rack aisles.** Between load blocks the model's nine aisles are 1.69, 2.09, 1.79, 2.19, 1.89, 1.99, 1.99, 1.99 and 2.39 m (R01 to R18); the first three are inside the cage. They run front to back and are not the forklift spine in front of the racks (4.94 m in the model). A2 p.5 gives 4.5 m for these nine aisles, and A2 p.1 and p.7 give 4.5 m for the spine; the owner reads the figure as the spine. There is no separate cage aisle. The modelled load block is 2.2 m across, which may be why the aisles are narrow (inference, not checked). Nothing was widened. The animation keeps the truck along the aisle, reaching sideways.
- **Cage fence.** The fence stands about 0.4–0.5 m in front of racks R01–R04 and the model has one cage door, between R05 and R06. The route check reports 18 of 232 equipment routes crossing the fence, and stays failed. Access to R01–R04 is unverified and excluded from travel-based figures. No gate was invented.
- **Annex cells.** No source says which cell holds which use. The assignment stays provisional and editable in `src/config/annex-cells.json`.
- **I3 and the kit buffer** are placed as provisionally described (I3 next to I2 near quarantine; kit buffer beside kitting towards outbound) and marked provisional.
- Positions are taken from the model or derived by rule. None has been surveyed on site.
