import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// 1. Players
export const players = pgTable(
  'players',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authProvider: text('auth_provider').notNull().default('dev'),
    externalId: text('external_id').notNull(),
    username: text('username').notNull(),
    level: integer('level').notNull().default(1),
    xp: bigint('xp', { mode: 'number' }).notNull().default(0),
    goldBalance: bigint('gold_balance', { mode: 'number' }).notNull().default(500),
    ucAvailable: numeric('uc_available', { precision: 18, scale: 6 }).notNull().default('0'),
    ucLocked: numeric('uc_locked', { precision: 18, scale: 6 }).notNull().default('0'),
    tutorialStep: integer('tutorial_step').notNull().default(0),
    status: text('status').notNull().default('ACTIVE'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('players_provider_external_uidx').on(table.authProvider, table.externalId),
    check('players_gold_non_negative_chk', sql`${table.goldBalance} >= 0`),
    check('players_uc_available_non_negative_chk', sql`${table.ucAvailable} >= 0`),
    check('players_uc_locked_non_negative_chk', sql`${table.ucLocked} >= 0`),
  ],
);

// 2. Player Regions
export const playerRegions = pgTable(
  'player_regions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    regionCode: text('region_code').notNull(),
    gridWidth: integer('grid_width').notNull().default(16),
    gridHeight: integer('grid_height').notNull().default(16),
    unlockedAt: timestamp('unlocked_at', { withTimezone: true }).defaultNow().notNull(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('player_regions_player_region_uidx').on(table.playerId, table.regionCode),
    unique('player_regions_id_player_uq').on(table.id, table.playerId),
  ],
);

// 3. Crops Config
export const crops = pgTable(
  'crops',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    regionCodes: jsonb('region_codes').$type<string[]>().notNull().default([]),
    unlockLevel: integer('unlock_level').notNull().default(1),
    unlockGold: bigint('unlock_gold', { mode: 'number' }).notNull().default(0),
    seedPriceGold: bigint('seed_price_gold', { mode: 'number' }).notNull(),
    baseSellPriceGold: bigint('base_sell_price_gold', { mode: 'number' }).notNull(),
    growthSeconds: integer('growth_seconds').notNull(),
    baseYield: integer('base_yield').notNull().default(1),
    waterNeed: integer('water_need').notNull().default(1),
    enabled: boolean('enabled').notNull().default(true),
  },
  (table) => [
    check('crops_growth_positive_chk', sql`${table.growthSeconds} > 0`),
    check('crops_prices_non_negative_chk', sql`${table.seedPriceGold} >= 0 AND ${table.baseSellPriceGold} >= 0`),
  ],
);

// 4. Farm Plots
export const farmPlots = pgTable(
  'farm_plots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').notNull(),
    playerRegionId: uuid('player_region_id').notNull(),
    cropCode: text('crop_code').references(() => crops.code),
    state: text('state').notNull().default('EMPTY'),
    soilFertility: integer('soil_fertility').notNull().default(100),
    waterLevel: integer('water_level').notNull().default(0),
    fertilizerCode: text('fertilizer_code'),
    irrigated: boolean('irrigated').notNull().default(false),
    plantedAt: timestamp('planted_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'farm_plots_region_player_fk',
    }).onDelete('cascade'),
    unique('farm_plots_id_player_region_uq').on(table.id, table.playerId, table.playerRegionId),
    check('farm_plots_fertility_range_chk', sql`${table.soilFertility} BETWEEN 0 AND 100`),
    check('farm_plots_water_range_chk', sql`${table.waterLevel} BETWEEN 0 AND 100`),
  ],
);

// 5. Farm Buildings & Decorations
export const farmBuildings = pgTable(
  'farm_buildings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').notNull(),
    playerRegionId: uuid('player_region_id').notNull(),
    buildingCode: text('building_code').notNull(),
    category: text('category').notNull(),
    level: integer('level').notNull().default(1),
    capacity: integer('capacity').notNull().default(0),
    rotation: integer('rotation').notNull().default(0),
    anchorX: integer('anchor_x').notNull(),
    anchorY: integer('anchor_y').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'farm_buildings_region_player_fk',
    }).onDelete('cascade'),
    unique('farm_buildings_id_player_uq').on(table.id, table.playerId),
    unique('farm_buildings_id_player_region_uq').on(table.id, table.playerId, table.playerRegionId),
    check('farm_buildings_rotation_chk', sql`${table.rotation} IN (0, 90, 180, 270)`),
  ],
);

// 6. Farm Tiles (Database-enforced referential & same-player/same-region occupancy ledger)
export const farmTiles = pgTable(
  'farm_tiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerRegionId: uuid('player_region_id').notNull(),
    playerId: uuid('player_id').notNull(),
    x: integer('x').notNull(),
    y: integer('y').notNull(),
    terrainType: text('terrain_type').notNull().default('SOIL'),
    occupancyType: text('occupancy_type').notNull().default('EMPTY'),
    plotId: uuid('plot_id'),
    buildingId: uuid('building_id'),
    unlocked: boolean('unlocked').notNull().default(true),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'farm_tiles_region_player_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.plotId, table.playerId, table.playerRegionId],
      foreignColumns: [farmPlots.id, farmPlots.playerId, farmPlots.playerRegionId],
      name: 'farm_tiles_plot_owner_region_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.buildingId, table.playerId, table.playerRegionId],
      foreignColumns: [farmBuildings.id, farmBuildings.playerId, farmBuildings.playerRegionId],
      name: 'farm_tiles_building_owner_region_fk',
    }).onDelete('restrict'),
    uniqueIndex('farm_tiles_region_xy_uidx').on(table.playerRegionId, table.x, table.y),
    uniqueIndex('farm_tiles_plot_single_tile_uidx')
      .on(table.plotId)
      .where(sql`${table.plotId} IS NOT NULL`),
    check(
      'farm_tiles_occupancy_referential_chk',
      sql`(
        (${table.occupancyType} = 'EMPTY' AND ${table.plotId} IS NULL AND ${table.buildingId} IS NULL)
        OR (${table.occupancyType} = 'PLOT' AND ${table.plotId} IS NOT NULL AND ${table.buildingId} IS NULL)
        OR (${table.occupancyType} IN ('BUILDING', 'DECORATION') AND ${table.buildingId} IS NOT NULL AND ${table.plotId} IS NULL)
      )`,
    ),
  ],
);

// 7. Inventory Items
export const inventoryItems = pgTable(
  'inventory_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    itemCode: text('item_code').notNull(),
    itemCategory: text('item_category').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('inventory_items_player_item_uidx').on(table.playerId, table.itemCode),
    check('inventory_items_qty_non_negative_chk', sql`${table.quantity} >= 0`),
  ],
);

// 8. Seasons
export const seasons = pgTable(
  'seasons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seasonNumber: integer('season_number').notNull().unique(),
    title: text('title').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: text('status').notNull().default('UPCOMING'),
    ucBudgetCap: numeric('uc_budget_cap', { precision: 18, scale: 6 }).notNull().default('0'),
    scoringWeightsJson: jsonb('scoring_weights_json').$type<Record<string, number>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('seasons_window_chk', sql`${table.endsAt} > ${table.startsAt}`)],
);

// 9. Production Batches (Strict production_season_id provenance)
export const productionBatches = pgTable(
  'production_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    playerRegionId: uuid('player_region_id').notNull(),
    productionSeasonId: uuid('production_season_id').references(() => seasons.id),
    itemCode: text('item_code').notNull(),
    sourceType: text('source_type').notNull(),
    sourceEntityId: uuid('source_entity_id'),
    producedQty: bigint('produced_qty', { mode: 'number' }).notNull(),
    remainingQty: bigint('remaining_qty', { mode: 'number' }).notNull(),
    producedAt: timestamp('produced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'production_batches_region_player_fk',
    }).onDelete('cascade'),
    index('production_batches_player_item_season_idx').on(
      table.playerId,
      table.itemCode,
      table.productionSeasonId,
    ),
    check('production_batches_qty_chk', sql`${table.producedQty} > 0 AND ${table.remainingQty} >= 0 AND ${table.remainingQty} <= ${table.producedQty}`),
  ],
);

// 10. Animals Config & Player Animals
export const animals = pgTable('animals', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  barnCategory: text('barn_category').notNull(),
  unlockLevel: integer('unlock_level').notNull().default(1),
  unlockGold: bigint('unlock_gold', { mode: 'number' }).notNull().default(0),
  feedItemCode: text('feed_item_code').notNull(),
  productItemCode: text('product_item_code').notNull(),
  cycleSeconds: integer('cycle_seconds').notNull(),
  maxOfflineSeconds: integer('max_offline_seconds').notNull().default(28800),
  enabled: boolean('enabled').notNull().default(true),
});

export const playerAnimals = pgTable(
  'player_animals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').notNull(),
    buildingId: uuid('building_id').notNull(),
    animalCode: text('animal_code')
      .notNull()
      .references(() => animals.code),
    health: integer('health').notNull().default(100),
    hunger: integer('hunger').notNull().default(100),
    hydration: integer('hydration').notNull().default(100),
    cleanliness: integer('cleanliness').notNull().default(100),
    lastCollectedAt: timestamp('last_collected_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.buildingId, table.playerId],
      foreignColumns: [farmBuildings.id, farmBuildings.playerId],
      name: 'player_animals_building_player_fk',
    }).onDelete('cascade'),
    check(
      'player_animals_stats_range_chk',
      sql`${table.health} BETWEEN 0 AND 100 AND ${table.hunger} BETWEEN 0 AND 100 AND ${table.hydration} BETWEEN 0 AND 100 AND ${table.cleanliness} BETWEEN 0 AND 100`,
    ),
  ],
);

// 11. Workers Config, Player Workers, Assignments & Job History
export const workers = pgTable('workers', {
  tierCode: text('tier_code').primaryKey(),
  name: text('name').notNull(),
  hireGoldCost: bigint('hire_gold_cost', { mode: 'number' }).notNull(),
  baseSpeedMultiplier: numeric('base_speed_multiplier', { precision: 6, scale: 3 }).notNull().default('1.000'),
  maxLevel: integer('max_level').notNull().default(10),
  enabled: boolean('enabled').notNull().default(true),
});

export const playerWorkers = pgTable(
  'player_workers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').notNull(),
    playerRegionId: uuid('player_region_id').notNull(),
    workerTier: text('worker_tier')
      .notNull()
      .references(() => workers.tierCode),
    level: integer('level').notNull().default(1),
    stamina: integer('stamina').notNull().default(100),
    hiredAt: timestamp('hired_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'player_workers_region_player_fk',
    }).onDelete('cascade'),
    unique('player_workers_id_player_uq').on(table.id, table.playerId),
  ],
);

export const workerAssignments = pgTable(
  'worker_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workerId: uuid('worker_id').notNull(),
    playerId: uuid('player_id').notNull(),
    playerRegionId: uuid('player_region_id').notNull(),
    role: text('role').notNull(),
    areaBoundsJson: jsonb('area_bounds_json').$type<Record<string, number>>().notNull().default({}),
    priority: integer('priority').notNull().default(5),
    active: boolean('active').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.workerId, table.playerId],
      foreignColumns: [playerWorkers.id, playerWorkers.playerId],
      name: 'worker_assignments_worker_player_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'worker_assignments_region_player_fk',
    }).onDelete('cascade'),
    check('worker_assignments_priority_chk', sql`${table.priority} BETWEEN 1 AND 10`),
    check('worker_assignments_role_chk', sql`${table.role} IN ('CROP_CARE', 'ANIMAL_CARE', 'HARVEST')`),
  ],
);

export const workerJobHistory = pgTable(
  'worker_job_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workerId: uuid('worker_id').notNull(),
    playerId: uuid('player_id').notNull(),
    jobType: text('job_type').notNull(),
    targetEntityId: uuid('target_entity_id'),
    status: text('status').notNull(),
    resultSummary: jsonb('result_summary').$type<Record<string, unknown>>().notNull().default({}),
    executedAt: timestamp('executed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.workerId, table.playerId],
      foreignColumns: [playerWorkers.id, playerWorkers.playerId],
      name: 'worker_job_history_worker_player_fk',
    }).onDelete('cascade'),
  ],
);

// 12. Admin Events (Market Price Events vs. UC Competition Events)
export const adminEvents = pgTable(
  'admin_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    status: text('status').notNull().default('SCHEDULED'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull().default({}),
    budgetCap: numeric('budget_cap', { precision: 18, scale: 6 }).notNull().default('0'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('admin_events_type_chk', sql`${table.eventType} IN ('MARKET_PRICE_EVENT', 'UC_COMPETITION_EVENT')`),
    check('admin_events_window_chk', sql`${table.endsAt} > ${table.startsAt}`),
  ],
);

// 13. Market Configuration & Market Transactions (Strict sale_season_id vs production_season_id)
export const marketConfigurations = pgTable(
  'market_configurations',
  {
    itemCode: text('item_code').primaryKey(),
    itemCategory: text('item_category').notNull(),
    basePriceGold: bigint('base_price_gold', { mode: 'number' }).notNull(),
    dailyPlayerCap: bigint('daily_player_cap', { mode: 'number' }).notNull(),
    globalPeriodCap: bigint('global_period_cap', { mode: 'number' }).notNull(),
    periodBudgetGold: bigint('period_budget_gold', { mode: 'number' }).notNull(),
    periodSpentGold: bigint('period_spent_gold', { mode: 'number' }).notNull().default(0),
    eligibleForPlayerSale: boolean('eligible_for_player_sale').notNull().default(false),
    eligibleForMarketSupply: boolean('eligible_for_market_supply').notNull().default(false),
    updatedBy: text('updated_by').notNull().default('system'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('market_cfg_budget_chk', sql`${table.periodSpentGold} >= 0 AND ${table.periodSpentGold} <= ${table.periodBudgetGold}`),
    check(
      'market_cfg_no_harvest_resale_chk',
      sql`NOT (${table.itemCategory} IN ('CROP', 'ANIMAL_PRODUCT') AND ${table.eligibleForMarketSupply} = true)`,
    ),
  ],
);

export const marketTransactions = pgTable(
  'market_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    saleSeasonId: uuid('sale_season_id').references(() => seasons.id),
    txType: text('tx_type').notNull(),
    itemCode: text('item_code').notNull(),
    quantity: bigint('quantity', { mode: 'number' }).notNull(),
    unitPriceGold: bigint('unit_price_gold', { mode: 'number' }).notNull(),
    totalGold: bigint('total_gold', { mode: 'number' }).notNull(),
    priceEventId: uuid('price_event_id').references(() => adminEvents.id),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('market_tx_player_idempotency_uidx').on(table.playerId, table.idempotencyKey),
    check('market_tx_type_chk', sql`${table.txType} IN ('SELL_PRODUCT', 'BUY_SUPPLY')`),
    check('market_tx_amounts_chk', sql`${table.quantity} > 0 AND ${table.unitPriceGold} >= 0 AND ${table.totalGold} = ${table.quantity} * ${table.unitPriceGold}`),
  ],
);

export const marketTransactionBatches = pgTable(
  'market_transaction_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    marketTransactionId: uuid('market_transaction_id')
      .notNull()
      .references(() => marketTransactions.id, { onDelete: 'cascade' }),
    productionBatchId: uuid('production_batch_id')
      .notNull()
      .references(() => productionBatches.id, { onDelete: 'restrict' }),
    productionSeasonId: uuid('production_season_id').references(() => seasons.id),
    saleSeasonId: uuid('sale_season_id').references(() => seasons.id),
    quantityConsumed: bigint('quantity_consumed', { mode: 'number' }).notNull(),
    isSameSeasonEligible: boolean('is_same_season_eligible')
      .generatedAlwaysAs(
        sql`(${sql.identifier('production_season_id')} IS NOT NULL AND ${sql.identifier('sale_season_id')} IS NOT NULL AND ${sql.identifier('production_season_id')} = ${sql.identifier('sale_season_id')})`,
      )
      .notNull(),
  },
  (table) => [
    check('market_tx_batches_qty_chk', sql`${table.quantityConsumed} > 0`),
    index('market_tx_batches_sale_season_eligible_idx').on(
      table.saleSeasonId,
      table.isSameSeasonEligible,
    ),
  ],
);

// 14. Season Snapshots & Leaderboard Scores
export const seasonSnapshots = pgTable(
  'season_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'restrict' }),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    rank: integer('rank').notNull(),
    farmValueScore: numeric('farm_value_score', { precision: 18, scale: 6 }).notNull().default('0'),
    cropScore: numeric('crop_score', { precision: 18, scale: 6 }).notNull().default('0'),
    livestockScore: numeric('livestock_score', { precision: 18, scale: 6 }).notNull().default('0'),
    verifiedSalesScore: numeric('verified_sales_score', { precision: 18, scale: 6 }).notNull().default('0'),
    totalScore: numeric('total_score', { precision: 18, scale: 6 }).notNull().default('0'),
    proposedUcReward: numeric('proposed_uc_reward', { precision: 18, scale: 6 }).notNull().default('0'),
    approvedBy: text('approved_by'),
    issuedAt: timestamp('issued_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('season_snapshots_season_player_uidx').on(table.seasonId, table.playerId),
    uniqueIndex('season_snapshots_season_rank_uidx').on(table.seasonId, table.rank),
  ],
);

export const leaderboardScores = pgTable(
  'leaderboard_scores',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => seasons.id, { onDelete: 'cascade' }),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    normalizedScore: numeric('normalized_score', { precision: 18, scale: 6 }).notNull().default('0'),
    metricsJson: jsonb('metrics_json').$type<Record<string, number>>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.seasonId, table.playerId] }),
    index('leaderboard_scores_rank_idx').on(table.seasonId, table.normalizedScore),
  ],
);

// 15. Separate Gold Ledger & UC Ledger
export const goldLedger = pgTable(
  'gold_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    entryType: text('entry_type').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('gold_ledger_idempotency_uidx').on(table.idempotencyKey),
    check('gold_ledger_balance_non_negative_chk', sql`${table.balanceAfter} >= 0`),
  ],
);

export const ucLedger = pgTable(
  'uc_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    entryType: text('entry_type').notNull(),
    amount: numeric('amount', { precision: 18, scale: 6 }).notNull(),
    availableAfter: numeric('available_after', { precision: 18, scale: 6 }).notNull(),
    lockedAfter: numeric('locked_after', { precision: 18, scale: 6 }).notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uc_ledger_idempotency_uidx').on(table.idempotencyKey),
    check(
      'uc_ledger_entry_type_chk',
      sql`${table.entryType} IN ('SEASON_REWARD', 'EVENT_REWARD', 'WITHDRAWAL_LOCK', 'WITHDRAWAL_RELEASE', 'WITHDRAWAL_COMPLETE', 'ADMIN_ADJUST')`,
    ),
    check('uc_ledger_balances_non_negative_chk', sql`${table.availableAfter} >= 0 AND ${table.lockedAfter} >= 0`),
  ],
);

// 16. Withdrawal Requests (Atomic Lock / Release / Complete State Machine)
export const withdrawalRequests = pgTable(
  'withdrawal_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'restrict' }),
    amountUc: numeric('amount_uc', { precision: 18, scale: 6 }).notNull(),
    status: text('status').notNull().default('PENDING'),
    destinationMeta: text('destination_meta').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }).defaultNow().notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    reviewedBy: text('reviewed_by'),
    reviewReason: text('review_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('withdrawal_requests_player_idempotency_uidx').on(
      table.playerId,
      table.idempotencyKey,
    ),
    check('withdrawal_amount_positive_chk', sql`${table.amountUc} > 0`),
    check(
      'withdrawal_status_chk',
      sql`${table.status} IN ('REQUESTED', 'VALIDATED', 'PENDING', 'APPROVED', 'PROCESSING', 'COMPLETED', 'REJECTED', 'CANCELLED')`,
    ),
    check(
      'withdrawal_terminal_exclusivity_chk',
      sql`NOT (${table.releasedAt} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`,
    ),
  ],
);

// 17. Financial Audit Logs (Append-only)
export const financialAuditLogs = pgTable(
  'financial_audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    targetTable: text('target_table').notNull(),
    targetId: text('target_id').notNull(),
    beforeJson: jsonb('before_json').$type<Record<string, unknown> | null>(),
    afterJson: jsonb('after_json').$type<Record<string, unknown> | null>(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('financial_audit_target_idx').on(table.targetTable, table.targetId)],
);

// 18. Risk Signals
export const riskSignals = pgTable(
  'risk_signals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => players.id, { onDelete: 'cascade' }),
    signalType: text('signal_type').notNull(),
    severity: text('severity').notNull(),
    scoreDelta: integer('score_delta').notNull().default(0),
    evidenceJson: jsonb('evidence_json').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('OPEN'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('risk_signals_status_severity_idx').on(table.status, table.severity, table.createdAt)],
);

// 19. Transactional Outbox & Idempotent Event Receipt Ledger
export const transactionalOutbox = pgTable(
  'transactional_outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    eventName: text('event_name').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    lockedBy: text('locked_by'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    leaseToken: uuid('lease_token'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('transactional_outbox_idempotency_uidx').on(table.idempotencyKey),
    index('transactional_outbox_pending_poll_idx')
      .on(table.nextAttemptAt, table.createdAt)
      .where(sql`${table.status} = 'PENDING'`),
    index('transactional_outbox_processing_lease_idx')
      .on(table.lockedAt)
      .where(sql`${table.status} = 'PROCESSING'`),
    check(
      'transactional_outbox_status_chk',
      sql`${table.status} IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED')`,
    ),
    check('transactional_outbox_attempts_chk', sql`${table.attempts} >= 0 AND ${table.maxAttempts} > 0`),
  ],
);

export const processedOutboxEvents = pgTable(
  'processed_outbox_events',
  {
    outboxId: uuid('outbox_id')
      .primaryKey()
      .references(() => transactionalOutbox.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    consumerName: text('consumer_name').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull(),
  },
);

// 20. Phase 2 Farm Layout Operation Idempotency Ledger
export const farmLayoutOperations = pgTable(
  'farm_layout_operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    playerId: uuid('player_id').notNull(),
    playerRegionId: uuid('player_region_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    operationType: text('operation_type').notNull(),
    targetBuildingId: uuid('target_building_id'),
    responseJson: jsonb('response_json').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.playerRegionId, table.playerId],
      foreignColumns: [playerRegions.id, playerRegions.playerId],
      name: 'farm_layout_operations_region_player_fk',
    }).onDelete('cascade'),
    uniqueIndex('farm_layout_operations_player_idempotency_uidx').on(
      table.playerId,
      table.idempotencyKey,
    ),
    check(
      'farm_layout_operations_type_chk',
      sql`${table.operationType} IN ('PLACE', 'MOVE', 'ROTATE', 'REMOVE')`,
    ),
  ],
);
