# SOCKET-ROCKET WMS – Project brief

**SOCKET-ROCKET WMS – Electrical Distribution Intelligence** is a presentation-ready prototype of a warehouse management platform for an electrical supplies distribution centre in Vietnam that serves retail stores and business customers.

It is a **demonstration**. ERP, OMS, WCS and all devices are simulated.

## Objective

Let users monitor, execute, investigate and analyse warehouse operations across the whole product lifecycle, in eight areas:

1. Warehouse management (WMS)
2. Yard and dock management
3. Warehouse control system (WCS) monitoring
4. Interactive 2D warehouse digital twin
5. Warehouse labour management
6. Business intelligence and performance analytics
7. Demand forecasting and inventory intelligence
8. Supplier and logistics partner performance

## Source documents

| Document | Role |
|---|---|
| `docs/A2-Warehouse-Design-Electrical-Supplies_v2-4 (1).pdf` | **Primary**: layout, zones, equipment, benchmarks, floor plans (PDF pages 22–37) |
| `docs/Tung - Operation.docx` | **Primary**: process steps and WMS transactions (Vietnamese draft) |
| `Tùng Flow.docx` | Newer English version of the same operations document; its shift schedule was accepted by the owner |
| `Luong-cham-hang-pick-line_v2 (2).pdf` | Carton-flow replenishment |
| `M2_capacity_model.xlsx` | SKU master only; its building figures are superseded |
| [WAREHOUSE_KNOWLEDGE_BASE.md](WAREHOUSE_KNOWLEDGE_BASE.md) | Consolidated, sourced facts and conflicts (approved baseline) |

## Project documents

| File | Contents |
|---|---|
| [WAREHOUSE_CONFIGURATION.md](WAREHOUSE_CONFIGURATION.md) | Floor plan, coordinates, locations, equipment, schedule |
| [BUSINESS_RULES.md](BUSINESS_RULES.md) | Rules, their source and whether they are enforced yet |
| [DATA_DICTIONARY.md](DATA_DICTIONARY.md) | Database tables, fields and code lists |
| [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) | What is built, verified and planned |
| [ASSUMPTIONS.md](ASSUMPTIONS.md) | Assumptions, discrepancies and implementation decisions |

## Users

Warehouse Manager, Shift Supervisor, Gate Officer, Receiving Operator, QC Inspector, Forklift Operator, Picker, Packing and VAS Operator, Dispatch Officer, Business Analyst, System Administrator.

## Principles (acceptance criteria for every phase)

- One shared relational database; every module reads the same records.
- Every inventory movement is a persistent transaction with ID, time, operator, SKU, lot, quantity, unit, LPN, source, destination and reason where applicable.
- Movements are never edited or deleted. Corrections are authorised compensating transactions.
- Business rules live outside interface components.
- Figures are queried or calculated, never typed into a screen.
- Each figure is identifiable as **Recorded**, **Simulated**, **Design benchmark** or **Calculated**.
- Simulated hardware is never presented as real.
- No button or action that does nothing.
- English interface, Asia/Ho_Chi_Minh time, metric units, VND.
- Works on desktop, tablet and handheld scanners.

## Architecture

One Next.js application (App Router) with one SQLite database accessed through Prisma.

```
Browser (desktop · tablet · handheld)
   │  server-rendered pages + server actions
   ▼
src/app, src/components     interface only: no business rules
   ▼
src/server                  services: session, posting, read models, demo seed
   ▼
src/domain                  pure rules: movements, put-away, access, formats (no database, no React)
src/config                  floor plan and roadmap
   ▼
Prisma → SQLite             one schema, append-only ledger enforced by triggers
```

| Concern | Decision |
|---|---|
| Stock truth | `InventoryTransaction` is the ledger; `InventoryBalance` is a projection written in the same database transaction by `src/server/ledger.ts`, the only writer |
| Double entry | Every movement has a source and a destination; virtual locations stand for supplier, customer and adjustment |
| Access control | Role → permission matrix, checked inside the posting service, not only in the interface |
| External systems | ERP, OMS and WCS will sit behind interface contracts with simulators; messages are logged in `IntegrationMessage`. WMS reaches equipment only through the WCS |
| Demo mode | `DEMO_MODE=true`: persona selection instead of sign-in, simulated data, resettable database |
| Digital twin | SVG drawn from zone and location coordinates stored in the database |
| Time | Stored in UTC, shown in Vietnam time |

Technology: Next.js 16, React 19, TypeScript 5, Tailwind CSS 4, shadcn/ui, Lucide, Prisma 7 with SQLite, Vitest. TanStack Table drives the list screens and Recharts the charts. Inter is bundled through @fontsource-variable/inter.

## Run it

Requires Node.js 22 or later.

```powershell
npm install
```

```powershell
Copy-Item .env.example .env
```

```powershell
npm run setup
```

```powershell
npm run dev
```

Then open http://localhost:3000. `npm run db:reset` restores the demonstration data (stop the app first). `npm run check` runs lint, type check, tests and a production build.

`npm run db:upgrade` applies new migrations to an existing database and adds the inbound demonstration data without resetting anything. The inbound simulation (Inbound & QC → Run inbound simulation) works on a copy, `prisma/sim.db`, and never changes the main data. `npm run build` then `npm run start -- -p 3218` serves the production build.
