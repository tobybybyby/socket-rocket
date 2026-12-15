# Capacity model

Each area keeps its own unit. There is deliberately no averaged warehouse figure.

| Area | Capacity | How current use is obtained |
|---|---|---|
| Reserve pallet positions | 1,440 (planning stock 310 average, 643 peak) | ledger replay, time-weighted per day |
| Inbound staging | 21 (7 lanes × 3) | synthetic history only; not recorded by the application |
| Outbound staging | 32 (8 lanes × 4); design peak about 11 pallets | synthetic history only |
| Forward pick faces and lanes | 7 faces; 162 lanes, 147 allocated | balances against the configured or default carton limit |
| Quarantine | 20 m² | documented area |
| Vendor-return area | 90 m² | estimated from pallet footprints |

- Warning level: 85 % (reserve). Days above it are counted per area.
- Headroom = capacity − peak.
- Expansion scenarios: 1,440 (built), 1,728 and 2,112 (**not built**), against a stock volume you enter.
- Rack dimensions, aisle widths and cage gates are not surveyed; the model geometry was not changed in this phase.
