# Performance report (Phase 6.5)

Measured 14 Dec 2026 on a production build. Raw results of the last run: `browser-check.json`.

## Environment

- Windows 11, Intel Arc integrated graphics (Direct3D 11), 18 logical processors.
- Microsoft Edge 159, headless, 1600 × 1000 window, device pixel ratio 1, canvas 1096 × 734 unless stated.
- Method (`scripts/twin-check.mjs`): the view is redrawn continuously while the camera is dragged; `window.__twinBench` records frames and the gaps between them. In normal use the view redraws only when something changes.

## Last run, Balanced quality unless stated

After the access labels were added. Earlier the same day a run gave 106 to 120 FPS.

| View | FPS | Median frame, ms | 95th, ms | 99th, ms | Draw calls | Triangles |
|---|---|---|---|---|---|---|
| Entire site, two passes | 98 / 106 | 9.5 / 8.7 | 15.5 / 14.4 | 18.9 / 23.3 | 284 | 532,512 |
| Warehouse interior, two passes | 115 / 107 | 8.4 / 8.5 | 11.3 / 13.4 | 20.1 / 22.9 | 207 | 513,410 |
| Entire site, Low / High / Balanced | 99 / 108 / 113 | 8.8 / 8.6 / 8.4 | 13.8 / 13.5 / 12.4 | 26.3 / 16.4 / 16.6 | 284 | 532,512 |
| Rack close-up | 116 | 8.3 | 10.9 | 17.3 | 200 | 500,649 |
| Guided receipt | 104 | 8.5 | 16.7 | 23.1 | 171 | 697,680 |
| Active conveyor, camera moving / still | 113 / 117 | 8.5 / 8.4 | 12.2 / 11.1 | 16.1 / 13.9 | 231 / 230 | 760,950 |
| Outbound staging and loading | 111 | 8.4 | 11.4 | 16.6 | 250 | 785,915 |
| Breakdown and exceptions | 116 | 8.4 | 10.6 | 13.8 | 250 | 514,222 |
| Presentation, reserve scene (canvas 1310 × 820) | 120 | 8.3 | 9.5 | 11.0 | 115 | 193,143 |

## Variation between runs

Earlier runs of the same script the same day gave **44 to 120 FPS**, with 99th-percentile frames up to 275 ms in the slowest one. In that run the desktop app's preview pane was in use at the same time on the same graphics chip. The target of at least 30 FPS was met in every run.

The earlier "30 against 120 FPS" finding: 120 is the display limit (8.3 ms frames). Lower figures coincide with other load on the machine; the desktop preview pane also slows a page that is not in front to 1 or 2 frames a second, so it must not be used for measurement. The cause of the original 30 FPS session cannot be established after the fact. **Plan on 30 FPS** until the presentation computer has been measured.

## Stability

- Ten 2D/3D switches: geometries 269 → 269, textures 53 → 53, draw calls 284 → 284, one canvas. No growth, no lost context.
- Each model file was requested once; JavaScript heap about 80 to 100 MB after the switches.
- With model files blocked, the page shows the 2D plan and says why.
- Tablet (820 × 1180) and phone (390 × 844) widths: ready, no sideways scroll. These are emulated sizes, not devices.

## Full screen

Headless and embedded browsers refuse it. In a visible Edge window (`fullscreen-check.json`) it was granted from the toolbar button and from Presentation, and left cleanly.

## Cost and controls

- Model files: `warehouse-static-r2.glb` 5.9 MB, `warehouse-templates.glb` 0.35 MB, plus the Draco decoder.
- Parked vehicles are about 210,000 of the model's 470,000 triangles; switching them off is the cheapest saving.
- Low quality turns shadows off and reduces pixel ratio and pallet detail.

## Not measured

The presentation computer, a projector, real phones or tablets, a session of several hours, and a network deployment.
