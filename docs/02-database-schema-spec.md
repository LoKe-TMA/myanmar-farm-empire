# Myanmar Farm Empire — Database Architecture & Integrity Specification

Engine: **PostgreSQL 16** (compatible with 15+) managed via **Drizzle ORM** with versioned SQL migrations.

## 1. Core Integrity Principles

1. **Composite Ownership Enforcement**: Child entities (`farm_tiles`, `farm_plots`, `farm_buildings`, `player_animals`, `player_workers`) carry `(player_id, player_region_id)` and reference composite unique keys on parent tables so an entity can **never** belong to a region owned by another player.
2. **Zero Orphaned Occupancy**: `farm_tiles` acts as the single occupancy ledger per `(player_region_id, x, y)` with `CHECK` constraints enforcing that `occupancy_type = 'EMPTY'` has `occupant_id IS NULL` and non-empty tiles always have a non-null `occupant_id`.
3. **Immutable Financial Accounting**:
   - Gold mutations record append-only entries in `gold_ledger` (and mirror cached balance on `players.gold_balance` updated atomically with `CHECK (gold_balance >= 0)`).
   - UC mutations record append-only entries in `uc_ledger` (separate table, separate service, `CHECK (uc_available >= 0 AND uc_locked >= 0)`). Gold and UC never share a ledger table or transaction helper.
4. **Season-Strict Inventory Provenance (`production_season_id` vs. `sale_season_id`)**:
   - Every harvested crop or collected animal product creates a `production_batches` row tagged with `production_season_id`.
   - Every market sale records `sale_season_id` on `market_transactions` and links consumed batches in `market_transaction_batches` with both `production_season_id` and `sale_season_id`, plus a PostgreSQL generated boolean column:
     `is_same_season_eligible BOOLEAN GENERATED ALWAYS AS (production_season_id IS NOT NULL AND sale_season_id IS NOT NULL AND production_season_id = sale_season_id) STORED`.
   - Goods produced in Season A and sold in Season B are strictly marked `is_same_season_eligible = false` and **never** count toward Season B's verified seasonal production or sales leaderboard metrics.
5. **Atomic UC Withdrawal Locking, Rejection, Cancellation & Release**:
   - Requesting a withdrawal atomically locks `uc_available -> uc_locked`, creates `withdrawal_requests` (`status = 'PENDING'`, unique `(player_id, idempotency_key)`), inserts an immutable `uc_ledger` (`WITHDRAWAL_LOCK`) row, and writes `financial_audit_logs`.
   - Rejecting or cancelling a withdrawal runs inside a `SELECT ... FOR UPDATE` transaction that verifies the request is in a releasable state (`REQUESTED`, `VALIDATED`, `PENDING`, `APPROVED`), transitions it atomically to `REJECTED` or `CANCELLED` (and records `released_at`), moves `uc_locked -> uc_available`, appends `uc_ledger` (`WITHDRAWAL_RELEASE`), and writes `financial_audit_logs`.
   - Completing a withdrawal verifies `status = 'PROCESSING'`, transitions to `COMPLETED`, deducts `uc_locked`, appends `uc_ledger` (`WITHDRAWAL_COMPLETE`), and writes `financial_audit_logs`.
   - Unique partial/composite idempotency constraints and terminal-state guards guarantee **zero duplicate deductions and zero duplicate releases**.
6. **Transactional Outbox**: `transactional_outbox` is written inside the same PostgreSQL transaction as domain mutations; Redis/BullMQ workers consume outbox rows asynchronously and idempotently.

---

## 2. Implemented Schema Modules (23 Domains)

All 23 modules are defined in `apps/server/src/db/schema.ts` and materialized via Drizzle SQL migrations in `apps/server/drizzle/`:

1. `players`
2. `player_regions`
3. `farm_tiles`
4. `farm_plots`
5. `farm_buildings`
6. `inventory_items`
7. `production_batches` (with `production_season_id`)
8. `crops`
9. `animals` & `player_animals`
10. `workers` & `player_workers`
11. `worker_assignments`
12. `worker_job_history`
13. `market_transactions` (with `sale_season_id`) & `market_transaction_batches` (with `production_season_id`, `sale_season_id`, `is_same_season_eligible`)
14. `market_configurations`
15. `seasons`
16. `season_snapshots`
17. `leaderboard_scores`
18. `admin_events`
19. `gold_ledger` & `uc_ledger` (strictly separated)
20. `withdrawal_requests` (with atomic lock/release/complete state guards)
21. `financial_audit_logs`
22. `risk_signals`
23. `transactional_outbox`

## Historical Migration `0001` Data-Safety & Recovery Procedure

An earlier revision of `0001_boring_jack_power.sql` (commit `3fda9ee`) added `farm_tiles.plot_id` and `farm_tiles.building_id` and dropped `farm_tiles.occupant_id` without backfilling occupied rows first.

- **Recoverable legacy state (`occupant_id` still present)**: Migration `0003_legacy_0001_compatibility.sql` validates all legacy `occupant_id` references (type, ownership, region, and uniqueness), backfills `plot_id`/`building_id`, and drops `occupant_id` only after validation and backfill succeed.
- **Unrecoverable historical state (`occupant_id` already dropped with missing `plot_id`/`building_id` on occupied tiles)**: Migration `0003` **cannot** reconstruct UUIDs that were already discarded by historical `0001`. It detects any `PLOT`, `BUILDING`, or `DECORATION` tile with a missing `plot_id`/`building_id` and aborts atomically without fabricating IDs or recording `0003` as applied.

### Required Recovery Procedure for Affected Databases

If `0003_legacy_0001_compatibility.sql` aborts with the unrecoverable occupied-tiles error:

1. **Preferred — Restore from pre-migration backup**: Restore the database from the snapshot taken prior to running historical `0001`, then run the current migration chain (`pnpm db:migrate`), which applies corrected `0001 -> 0002 -> 0003` safely.
2. **Alternative — Explicitly reviewed manual data-recovery mapping**: If no pre-migration backup exists, audit the affected `farm_tiles` rows alongside `farm_plots` and `farm_buildings` (matching `player_id`, `player_region_id`, and `farm_buildings.anchor_x`/`anchor_y` where applicable), produce an operator-reviewed SQL backfill script that populates the exact verified `plot_id` and `building_id` values, apply it in a transaction, verify zero occupied rows remain with `NULL` references, and then re-run `pnpm db:migrate`.
