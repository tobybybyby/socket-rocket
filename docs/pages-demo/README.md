# SOCKET-ROCKET WMS – GitHub Pages demo

Live address: https://tobybybyby.github.io/socket-rocket/ (repository `tobybybyby/socket-rocket`, base path `/socket-rocket/`).

The full application (Next.js, Prisma, SQLite ledger, server actions, API routes, sign-in personas, guided simulations) needs a Node server and **cannot run on GitHub Pages**. The demo is a separate, browser-only build in the same repository. It does not replace or change the full application.

## Why the earlier workflow failed

`.github/workflows/static.yml` (created on GitHub) uploaded `path: '.'` with `actions/upload-pages-artifact@v3`. The repository root holds a Next.js project, not a built site, and the artifact it uploads was not a valid `github-pages` artifact with an `index.html`; the deploy job then stopped with "Found 0 artifact(s)". The cause is inferred from the workflow file and the error text; the Actions log itself was not available to inspect. The new workflow builds first and uploads only `dist-pages/`.

## How it is built

| Part | Where |
|---|---|
| Vite config (base `/socket-rocket/`, output `dist-pages/`) | `vite.config.pages.ts` |
| Browser app (hash routing, shell, screens) | `static-demo/src/` |
| Synthetic dataset generator | `scripts/pages-data.ts` → `static-demo/public/data/*.json` (git-ignored) |
| Asset copy (GLB, Draco, brand SVG) | `scripts/pages-prepare.mjs` |
| Artifact checks | `scripts/pages-verify.mjs` |
| Workflow | `.github/workflows/static.yml` |

Shared with the full application, without copies: the design system and components (`src/components`), the pure domain and analytics code (`src/domain`), the Digital Twin (`src/components/twin`, 2D plan, 3D scene, filters, replay, tour). Next-only imports are replaced at build time by small shims (`static-demo/src/shims`): `next/link` and `next/navigation` work on the URL hash, `next/dynamic` becomes a lazy chunk, and server actions become read-only explanations or browser-local saves.

Commands: `npm run dev:pages`, `npm run build:pages`, `npm run preview:pages` (serves `dist-pages/` at http://localhost:5198/socket-rocket/). `build:pages` generates the dataset, copies the assets, builds, and then runs `pages-verify.mjs`.

## The dataset

`scripts/pages-data.ts` never reads the development database. It creates a throw-away SQLite file, applies the real migrations, seeds the demonstration warehouse, runs the *Standard Day* demonstration (200 orders, 4,000 lines on a fixed date, 14 Dec 2026), checks that the ledger reconciles, and exports plain JSON: products, locations, stock, licence plates, ledger postings, orders, waves, shipments, vehicles, inbound, quality holds, returns, equipment, tasks, exceptions, synthetic employees (codes, names, roles), the Digital Twin snapshot, per-location details, follow-product results, a replay and the spatial validation. Not exported: passwords or sessions, attachments, audit text, the database itself. The dataset is labelled *Synthetic demonstration dataset* in the interface. The 12-month analytics history is generated in the browser from a fixed seed.

## What works, what is limited

Works: Control Tower, Digital Twin (2D/3D, site/warehouse/rack views, layers, pallet selection, Follow Product, replay of the demonstration day, validation, Presentation Mode, 2D fallback), Inventory & Storage, Product Journey, Yard & Dock, Inbound & QC, Order Management, Replenishment, Picking & Waves, Packing & VAS, Outbound & Dispatch, Returns & RTV, Equipment & WCS (tables of the dataset, searchable, sortable, exportable), Workforce Management, Performance Analytics, Decision Support (bottlenecks, what-if simulator with browser-saved scenarios, recommendations with browser-kept review status, reports with print/PDF header, KPI dictionary), global product/order/location search, Reset demo, Interactive Demo indicator.

Limited because GitHub Pages has no server: nothing writes to the ledger (receiving, picking, packing, dispatch, adjustments, counts), the guided simulations that post to the ledger, shift edits, task assignment, cost rates, sign-in and role switching, the audit log, attachments. Where a screen depends on one of these it says so. Some sub-screens (for example Kitting, Cycle count planning, Pick-to-light monitoring) show the module's main table with a note, because their records are not in the browser dataset.

Per-visitor changes (saved scenarios, reviews, a note on the exception list) live in `localStorage` under `socket-rocket-demo:`; *Reset demo* removes them. Nothing is sent anywhere.

## Deployment

1. In the repository: Settings → Pages → Source: **GitHub Actions**.
2. Push to `main` (or run the workflow manually). Job `build` runs `npm ci`, `prisma generate`, `npm run build:pages`, then uploads only `dist-pages/` as artifact `github-pages`; job `deploy` publishes it to the `github-pages` environment.
3. Open https://tobybybyby.github.io/socket-rocket/.
