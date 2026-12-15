# Animation report (Phase 6.5)

Animation is interpolation between two recorded states. It never posts, delays or changes a transaction, and it is not a measured position. Code: `src/domain/motion.ts`, `src/components/twin/scene/`.

| Animation | Trigger in the records | How it moves | Verified by |
|---|---|---|---|
| Truck arrival, docking, departure | change of wait slot or dock; gone from the records | Gate 2 or 3, waiting row, lane, reverse onto the door; eases in and out; disappears at the gate | unit tests (order, direction, reverse leg); screenshot of a docked truck after its drive |
| Pallet moves (receiving, put-away, retrieval, replenishment, staging) | a ledger movement of a licence plate | travel, lift forks, pick up, carry, raise to level, set down, withdraw, return; the pallet is in one place only | unit tests (one place at a time, lifts to level height, placed once) |
| Loading | staged units stop being "ready" | the units move from their staging position to the docked truck | unit tests of the movement; not watched frame by frame |
| Pick-and-pass | carton and line records, conveyor state | carton stops at each rack it has a line at, lamp and quantity shown, waits for confirmation, skips the others, goes on to packing; cartons never overlap; 30 m/min on the simulation clock | unit tests; outbound scenario H; stops and conveyor fault seen on screen |
| Returns and RTV | return vehicle records; ledger movements to quarantine and RTV | the same vehicle and pallet rules | covered by the shared rules only |

Scenario **H, "Pick-and-pass, station by station"**, shows: normal picking, two cartons, waiting at a station, shortage, emergency replenishment, wrong scan, conveyor fault, manual fallback, recovery and packing.

## Limits

- Forklift and loading motion has automated tests but **no continuous visual review**; watch a demonstration before presenting it.
- Routes follow a simplified travel network. The route check finds 18 routes to R01–R04 crossing the cage fence (see GEOMETRY_RECONCILIATION.md).
- In rack aisles the truck reaches sideways, because the modelled aisle is too narrow to turn in.
- At most two machines of a kind are animated at once; a move that would wait more than 45 seconds is shown without a machine. At most 16 movements are kept.
- The supplier's RTV collection vehicle is not drawn: the records hold it as a collection, not as a vehicle visit.
- Workers do not walk; they are drawn at the last confirmed location.
