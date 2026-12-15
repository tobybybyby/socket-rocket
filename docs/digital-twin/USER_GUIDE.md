# Warehouse Digital Twin: user guide

Open **Warehouse Digital Twin** in the menu (`/map`).

## Looking around

- **2D / 3D** switches view; the selection is kept.
- **Site / Warehouse / Rack** sets the level. The list beside it jumps to a preset view. **Rack** opens the face of what is selected or located.
- 3D: drag to orbit, scroll to zoom, right-drag to pan. **Focus** centres the selection, **Reset** returns.
- Left panel: the layer's filters and records, the layer list, **Show** switches, rendering quality and zones.
- **Show**: labels, inventory, workers, equipment, material flow, zone boundaries, isolate selected zone, walls, offices, parked vehicles, landscaping, roof outline. These change the picture only.

## Layers, filters and records

Choose one of 14 layers. Each offers only the filters that apply to it and lists the records behind what it shows, with the time they were read. Click an entry to go to it, or **Open record** for its page. An empty result says why.

- Picking heatmap: today, 7 days, 30 days or a custom number of days.
- Reverse logistics: open quarantine holds, returns and vendor claims, plus vendor-return area use. Area use is calculated from pallet equivalents, not surveyed positions.
- Workforce and equipment: a dashed line joins a person to the equipment the records assign to them. In recorded data a position is the last confirmed one; in a demonstration it is simulated.

## Finding and following stock

- Click a position, vehicle, piece of equipment or person for its details.
- Search accepts a location, SKU, licence plate, lot, carton, order or shipment.
- The result panel shows previous, latest and next expected stage, quantity, employee, equipment, stage duration, waiting time, the transaction, related orders and returns, and split or related licence plates. **Follow product** steps through the stages; **Replay movement** animates them.

## Data modes

| Badge | Meaning |
|---|---|
| Recorded data | The warehouse records, refreshed every 5 seconds |
| Demo simulation | A scripted scenario on a separate copy of the database |
| Historical replay | A past period rebuilt from the records. Read-only |

## Demonstrations

Pick a scenario in **Demo…**, press **Play** or **Next event**, then **Return to recorded data**. Suggested: inbound "Normal receipt", outbound "Normal mixed order", "Station by station" and "Conveyor breakdown".

## Replay

Press **Replay**, choose the dates and **Load period**. Play or step through stock movements; use **Event type** with **Previous/Next event** to jump between vehicles, docks, receiving, QC, put-away, replenishment, picking, packing, staging, dispatch, returns, faults, exceptions and adjustments. Types with nothing recorded say so. Stock is rebuilt from the ledger, markers are recorded events, and motion between two places is interpolation. Past vehicle and employee positions are not drawn.

## Presentation

Press **Presentation**. Choose Quick (about 2½ minutes), Detailed (about 6) or Manual. Use Previous, Next, Pause, Restart and Exit; switch captions and key figures on or off; pause at any time to look around. "Play the demonstrations" runs scenarios on the demonstration copy.

Full screen works in Edge and Chrome. An embedded browser may refuse it; a notice says so and everything else works.

## Spatial validation

**Validate** shows each position's confidence (confirmed, from the model, by rule, provisional, invalid, unmapped), with anchors, selection boxes, zone boundaries, routes and ids, and the results of the geometry checks. It separates location mapping, verified accessibility (none yet), estimated paths and unresolved access (R01–R04).

## Who sees what

Names of colleagues appear only for supervisor roles; others see roles.

## Automated browser checks

`scripts/twin-check.mjs` measures performance and captures screenshots. Run it against the second server (`voltflow-check`, port 3219), which has its own demonstration database:

```powershell
node scripts/twin-check.mjs http://localhost:3219 "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" "$env:TEMP\twin-check"
```

`scripts/twin-fullscreen.mjs` takes the same arguments and opens a visible window for a few seconds to test full screen.
