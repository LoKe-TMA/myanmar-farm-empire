# Myanmar Farm Empire — Database Architecture & Integrity Specification (Phase 0)

Engine: **PostgreSQL 16** managed via **Drizzle ORM** with versioned SQL migrations.

## 1. Core Integrity Principles

1. **Composite Ownership Enforcement**: Child entities (`farm_tiles`, `farm_plots`, `farm_buildings`, `animals`, `workers`) carry `(player_id, player_region_id)` and reference composite unique keys on parent tables so an entity can **never** belong to a region owned by another player.
2. **Zero Orphaned Occupancy**: `farm_tiles` acts as the single occupancy ledger per `(player_region_id, x, y)`. Placing a plot, building, or decoration locks the footprint tiles inside one transaction and enforces a `CHECK` constraint so exactly one occupant type (`plot_id`, `building_id`, `decoration_id`) is referenced when `occupancy_type != 'EMPTY'`.
3. **Immutable Financial Accounting**:
   - Gold mutations record append-only entries in `gold_ledger` (and mirror cached balance on `players.gold_balance` updated atomically with `CHECK (gold_balance >= 0)`).
   - UC mutations record append-only entries in `uc_ledger` (separate table, separate service, `CHECK` on available vs. locked balance). Gold and UC never share a ledger table or transaction helper.
4. **Inventory Provenance & FIFO/Batch Consumption**:
   - Every harvested crop or collected animal product creates a `production_batches` row (`origin_type`, `season_id`, `player_region_id`, `produced_qty`, `remaining_qty`, `produced_at`).
   - Market sales decrement `remaining_qty` (`CHECK (remaining_qty >= 0)`) and link via `market_transaction_batches`, guaranteeing seasonal leaderboard sales only credit goods genuinely produced in that season.
5. **Idempotency & Replay Protection**: All mutating endpoints require `idempotency_key` stored with a unique `(player_id, idempotency_key)` constraint on `market_transactions`, `withdrawal_requests`, `uc_ledger`, and a general `idempotency_keys` table.
6. **Transactional Outbox**: `transactional_outbox` is written inside the same PostgreSQL transaction as domain mutations; workers claim rows via `FOR UPDATE SKIP LOCKED` and mark `processed_at`.

---

## 2. Schema Modules (23 Required Domains)

| # | Module / Table(s) | Key Columns & Relationships | Primary Integrity Rules |
|---|-------------------|-----------------------------|-------------------------|
| 1 | `players` | `id`, `auth_provider`, `external_id`, `username`, `level`, `xp`, `gold_balance`, `uc_available`, `uc_locked`, `tutorial_step`, `status` | Unique `(auth_provider, external_id)`; `CHECK (gold_balance >= 0 AND uc_available >= 0 AND uc_locked >= 0)`. |
| 2 | `player_regions` | `id`, `player_id`, `region_code`, `unlocked_at`, `grid_width`, `grid_height`, `last_synced_at` | Unique `(player_id, region_code)`; composite unique `(id, player_id)` for child FKs. |
| 3 | `farm_tiles` | `id`, `player_region_id`, `player_id`, `x`, `y`, `terrain_type`, `occupancy_type`, `occupant_id`, `unlocked` | Unique `(player_region_id, x, y)`; FK `(player_region_id, player_id)` -> `player_regions`; `CHECK` preventing null occupant when occupied. |
| 4 | `farm_plots` | `id`, `player_id`, `player_region_id`, `crop_id`, `state`, `soil_fertility`, `water_level`, `fertilizer_code`, `planted_at`, `ready_at`, `irrigated` | FK `(player_region_id, player_id)`; `CHECK (soil_fertility BETWEEN 0 AND 100)`; server-only timestamps. |
| 5 | `farm_buildings` | `id`, `player_id`, `player_region_id`, `building_code`, `category` (`HOUSE`, `BARN`, `COOP`, `DECORATION`, `STORAGE`), `level`, `rotation`, `anchor_x`, `anchor_y` | FK `(player_region_id, player_id)`; `CHECK (rotation IN (0, 90, 180, 270))`; footprint tiles validated transactionally. |
| 6 | `inventory_items` | `id`, `player_id`, `item_code`, `item_category` (`SEED`, `FEED`, `CROP`, `ANIMAL_PRODUCT`, `FERTILIZER`), `quantity` | Unique `(player_id, item_code)`; `CHECK (quantity >= 0)`. |
| 7 | `production_batches` | `id`, `player_id`, `player_region_id`, `season_id`, `item_code`, `source_type` (`CROP_HARVEST`, `ANIMAL_PRODUCT`), `source_entity_id`, `produced_qty`, `remaining_qty`, `produced_at` | `CHECK (produced_qty > 0 AND remaining_qty >= 0 AND remaining_qty <= produced_qty)`; indexed by `(player_id, item_code, season_id)`. |
| 8 | `crops` (config) | `code`, `name`, `region_codes`, `unlock_level`, `unlock_gold`, `seed_price_gold`, `base_sell_price_gold`, `growth_seconds`, `base_yield`, `water_need`, `enabled` | Admin-configurable; positive growth/price checks. |
| 9 | `animals` (config & `player_animals`) | Config: `code`, `barn_type`, `unlock_level`, `unlock_gold`, `feed_item_code`, `product_item_code`, `cycle_seconds`, `max_offline_seconds`. Instance: `id`, `player_id`, `building_id`, `animal_code`, `health`, `hunger`, `hydration`, `cleanliness`, `last_collected_at` | Instance FK to `farm_buildings(id, player_id)` + barn capacity trigger/transaction check; stats bounded `0..100`. |
| 10 | `workers` (config & `player_workers`) | `id`, `player_id`, `player_region_id`, `worker_tier`, `level`, `stamina`, `speed_multiplier`, `hired_at` | No factory/industrial roles; FK `(player_region_id, player_id)`. |
| 11 | `worker_assignments` | `id`, `worker_id`, `player_id`, `player_region_id`, `role` (`CROP_CARE`, `ANIMAL_CARE`, `HARVEST`), `area_bounds_json`, `priority`, `active` | FK `(worker_id, player_id)` -> `player_workers`; `CHECK (priority BETWEEN 1 AND 10)`; one active assignment per worker enforced by partial unique index. |
| 12 | `worker_job_history` | `id`, `worker_id`, `player_id`, `job_type`, `target_entity_id`, `status`, `executed_at`, `result_summary` | Append-only audit of server-authoritative worker ticks. |
| 13 | `market_transactions` | `id`, `player_id`, `season_id`, `tx_type` (`SELL_PRODUCT`, `BUY_SUPPLY`), `item_code`, `quantity`, `unit_price_gold`, `total_gold`, `price_event_id`, `idempotency_key`, `created_at` | Unique `(player_id, idempotency_key)`; `CHECK (quantity > 0 AND total_gold = quantity * unit_price_gold)`; `BUY_SUPPLY` restricted to `SEED`/`FEED`/`FERTILIZER`. |
| 14 | `market_configurations` | `item_code`, `base_price_gold`, `daily_player_cap`, `global_period_cap`, `period_budget_gold`, `period_spent_gold`, `eligible_for_sale`, `updated_by` | `CHECK (period_spent_gold <= period_budget_gold)`; row-level `SELECT ... FOR UPDATE` on sale. |
| 15 | `seasons` | `id`, `season_number`, `starts_at`, `ends_at`, `status` (`UPCOMING`, `ACTIVE`, `CALCULATING`, `PENDING_APPROVAL`, `SETTLED`), `uc_budget_cap`, `scoring_weights_json` | Exclusion constraint preventing overlapping `ACTIVE` seasons; duration default 30 days. |
| 16 | `season_snapshots` | `id`, `season_id`, `player_id`, `rank`, `farm_value_score`, `crop_score`, `livestock_score`, `verified_sales_score`, `total_score`, `proposed_uc_reward`, `approved_by`, `issued_at` | Unique `(season_id, player_id)` and `(season_id, rank)`; immutable after `SETTLED`. |
| 17 | `leaderboard_scores` | `season_id`, `player_id`, `normalized_score`, `metrics_json`, `updated_at` | PK `(season_id, player_id)`; indexed `(season_id, normalized_score DESC)`. |
| 18 | `admin_events` | `id`, `event_type` (`MARKET_PRICE_EVENT`, `UC_COMPETITION_EVENT`), `title`, `status`, `starts_at`, `ends_at`, `config_json`, `budget_cap`, `created_by` | Strict enum separation between Market Price Events and UC Competition Events. |
| 19 | `uc_ledger` | `id`, `player_id`, `entry_type` (`SEASON_REWARD`, `EVENT_REWARD`, `WITHDRAWAL_LOCK`, `WITHDRAWAL_COMPLETE`, `WITHDRAWAL_REFUND`, `ADMIN_ADJUST`), `amount`, `balance_after`, `reference_type`, `reference_id`, `idempotency_key`, `created_by`, `created_at` | Append-only; unique `idempotency_key`; never accepts farming/mission/offline sources. |
| 20 | `withdrawal_requests` | `id`, `player_id`, `amount_uc`, `status` (`REQUESTED`, `VALIDATED`, `PENDING`, `APPROVED`, `PROCESSING`, `COMPLETED`, `REJECTED`), `destination_meta_encrypted`, `idempotency_key`, `reviewed_by`, `reviewed_at`, `created_at` | Unique `(player_id, idempotency_key)`; locks `uc_available -> uc_locked` atomically; prevents duplicate deductions or transitions via state-transition guard. |
| 21 | `financial_audit_logs` | `id`, `actor_type` (`ADMIN`, `SYSTEM`), `actor_id`, `action`, `target_table`, `target_id`, `before_json`, `after_json`, `reason`, `ip_address`, `created_at` | Append-only (no `UPDATE`/`DELETE` grants for app role). |
| 22 | `risk_signals` | `id`, `player_id`, `signal_type`, `severity` (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), `score_delta`, `evidence_json`, `status` (`OPEN`, `REVIEWED`, `DISMISSED`, `ACTIONED`), `created_at` | Indexed by `(status, severity, created_at DESC)`. |
| 23 | `transactional_outbox` | `id`, `aggregate_type`, `aggregate_id`, `event_name`, `payload_json`, `created_at`, `processed_at`, `attempts`, `last_error` | Indexed on `(processed_at) WHERE processed_at IS NULL` for fast worker polling. |
