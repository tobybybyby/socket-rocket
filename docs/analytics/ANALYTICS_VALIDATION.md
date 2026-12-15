# Analytics validation

15 Dec 2026.

## Automated

`npm run check` (lint, types, tests, build). `tests/analytics.test.ts` holds the 40 phase 7 tests. The result of the last run is in IMPLEMENTATION_STATUS.md. The Vitest hook timeout was raised from 120 s to 300 s because parallel database seeding exceeded it.

Picking labour: 49.63 h standard, 64.515 h Q4.

## Browser

`node scripts/analytics-check.mjs <url> <edge> <profile>` against a **copy** of the database (`voltflow-check`, port 3219; it refuses port 3218). Headless Edge. 24 screens at 1920×1080, 1440×900, 1366×768, 820×1180 and 390×844: no horizontal overflow, no console errors, load 0.4–1.6 s. Results in `browser-check.json`, pictures in `screenshots/`.

Interactions passed: employee drawer and twin link; schedule move saved and audited; overlap refused; plan reset; calculator mix validation; scenario compare and save; recommendation review; CSV and Excel export; twin analytics layer in 3D and 2D; analyst cannot open a profile or cost and sees no names.

Not tested: physical phones, tablets or scanners; the presentation projector; a real Excel application opening the export; the print dialog.

## Faults found by looking at the screens, and fixed

Black chart bars; broken record links; capacity showing 0 forward-pick units; missing cost shown as 0 ₫; synthetic history giving today a full day of pallets before the shift; idle hours for equipment whose use is not recorded; flow queue always 0; outbound staging in scenarios reaching 140 % against a documented peak of about 11 pallets.

## Inventory reconciliation

`node scripts/reconcile.mjs prisma/dev.db <out> --compare backups/totals-before-phase7.json`: integrity ok, 5 triggers, 1,992 transactions, 493 balance rows; every SKU, lot, location, licence plate, condition and unit row matches. Backup: `backups/dev-before-phase7.db`.

## Known failure, not suppressed

The digital-twin spatial validation still fails "equipment routes stay clear" (18 of 232 estimated routes cross the cage fence; R01–R04 access unverified). Geometry was not changed.

## Partial or missing against the request

- Executive filters for product category and fulfilment method: not built.
- Vehicle waiting, docking, receiving, dispatch, returns, quarantine and vendor-return stages: not in the material-flow activity model (vehicle times appear under Inbound).
- Information icons are on headline KPIs and main tables, not on every chart. The dictionary has 16 entries.
- Affected orders are a table, not a timeline.
- Overtime cost is not calculated.
- The equipment layer in the twin is an average per zone.
- The synthetic roster puts no one permanently in inbound; unloading, QC and put-away come from cross-trained pickers.
