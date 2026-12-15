# WMS project

- [WAREHOUSE_KNOWLEDGE_BASE.md](WAREHOUSE_KNOWLEDGE_BASE.md) describes the real warehouse this software is designed for. Read the relevant sections before any design or development work.
- Keep it current: when a decision, correction or new document changes a fact, update the knowledge base and add a change-log row.
- Do not silently resolve conflicting information. Record it (sections 14 and 16) and state the provisional assumption (section 18).
- The owner approved version 1.0 as the baseline on 13 Dec 2026 and asked for development the same day, one phase at a time. Do not start the next phase until the owner asks.
- Read [REQUIREMENTS_TRACKER.md](REQUIREMENTS_TRACKER.md), [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md), [BUSINESS_RULES.md](BUSINESS_RULES.md) and [ASSUMPTIONS.md](ASSUMPTIONS.md) before changing code, and update them at the end of each phase.
- Only `src/server/ledger.ts` writes inventory. The ledger is append-only: keep the SQLite triggers in any new migration.
- Run `npm run check` before calling work done.
