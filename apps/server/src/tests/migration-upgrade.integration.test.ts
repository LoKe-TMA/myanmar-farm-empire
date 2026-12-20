import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DRIZZLE_DIR = path.resolve(__dirname, '../../drizzle');
const FIXTURES_DIR = path.resolve(__dirname, './fixtures');

const BASE_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test';

// Exact journal `when` timestamps from drizzle/meta/_journal.json
const JOURNAL_WHEN = {
  m0000: 1797772248668,
  m0001: 1797773012380,
  m0002: 1797774416225,
  m0003: 1797775200000,
} as const;

function replaceDatabaseName(connectionString: string, dbName: string): string {
  const parsed = new URL(connectionString);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function withTemporaryDatabase(
  fn: (client: Client, dbUrl: string) => Promise<void>,
): Promise<void> {
  const tempDbName = `mfe_mig_${crypto.randomBytes(5).toString('hex')}`;
  const adminClient = new Client({ connectionString: replaceDatabaseName(BASE_DB_URL, 'postgres') });
  await adminClient.connect();
  await adminClient.query(`CREATE DATABASE "${tempDbName}"`);

  const dbUrl = replaceDatabaseName(BASE_DB_URL, tempDbName);
  const tempClient = new Client({ connectionString: dbUrl });
  try {
    await tempClient.connect();
    await fn(tempClient, dbUrl);
  } finally {
    await tempClient.end().catch(() => {});
    await adminClient
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [tempDbName],
      )
      .catch(() => {});
    await adminClient.query(`DROP DATABASE IF EXISTS "${tempDbName}"`).catch(() => {});
    await adminClient.end().catch(() => {});
  }
}

function splitSqlStatements(fullPath: string): string[] {
  const sqlText = fs.readFileSync(fullPath, 'utf8');
  return sqlText
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function applySqlFile(client: Client, fullPath: string): Promise<void> {
  const statements = splitSqlStatements(fullPath);

  await client.query('BEGIN');
  try {
    for (const stmt of statements) {
      await client.query(stmt);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/**
 * Executes a SQL file statement-by-statement in autocommit mode (matching non-transactional
 * SQL execution where earlier DDL such as DROP COLUMN commits even if a later CHECK fails).
 * Returns the list of statement failures encountered.
 */
async function applySqlFileStatementByStatement(
  client: Client,
  fullPath: string,
): Promise<Array<{ statement: string; error: string }>> {
  const statements = splitSqlStatements(fullPath);
  const failures: Array<{ statement: string; error: string }> = [];
  for (const stmt of statements) {
    try {
      await client.query(stmt);
    } catch (err) {
      failures.push({
        statement: stmt,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return failures;
}

async function seedDrizzleMigrationsTable(
  client: Client,
  appliedTimestamps: readonly number[],
): Promise<void> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);
  for (const ts of appliedTimestamps) {
    await client.query(
      `INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)`,
      [`historical_hash_${ts}`, ts],
    );
  }
}

describe('Migration History Compatibility & Data Safety (0000 -> 0001 -> 0002 -> 0003)', () => {
  it('Test A — Fresh corrected migration: populated 0000 -> corrected 0001 -> 0002 -> 0003 preserves all tiles and outbox rows', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));
      await seedDrizzleMigrationsTable(client, [JOURNAL_WHEN.m0000]);

      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'fresh_u', 'FreshFarmer') RETURNING id`,
        )
      ).rows[0]!.id;

      const regionId = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      const plotId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_plots (player_id, player_region_id, state) VALUES ($1, $2, 'GROWING') RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      const houseId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'myanmar_wooden_house', 'HOUSE', 2, 2) RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      const pagodaId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'village_pagoda', 'DECORATION', 4, 4) RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES
           ($1, $2, 0, 0, 'PLOT', $3),
           ($1, $2, 2, 2, 'BUILDING', $4),
           ($1, $2, 4, 4, 'DECORATION', $5),
           ($1, $2, 6, 6, 'EMPTY', NULL)`,
        [regionId, playerId, plotId, houseId, pagodaId],
      );

      const outboxPending = (
        await client.query<{ id: string }>(
          `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, payload_json)
           VALUES ('player', $1, 'player.created', '{"legacy":true}') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      const outboxDone = (
        await client.query<{ id: string }>(
          `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, payload_json, processed_at)
           VALUES ('player', $1, 'player.verified', '{"legacy":true}', NOW()) RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      // Run Drizzle migrator: applies corrected 0001 -> 0002 -> 0003
      await runMigrations(dbUrl);
      // Re-run Drizzle migrator: must be a clean no-op
      await runMigrations(dbUrl);

      const tiles = (
        await client.query<{
          x: number;
          occupancy_type: string;
          plot_id: string | null;
          building_id: string | null;
        }>(`SELECT x, occupancy_type, plot_id, building_id FROM farm_tiles ORDER BY x ASC`)
      ).rows;

      expect(tiles).toEqual([
        { x: 0, occupancy_type: 'PLOT', plot_id: plotId, building_id: null },
        { x: 2, occupancy_type: 'BUILDING', plot_id: null, building_id: houseId },
        { x: 4, occupancy_type: 'DECORATION', plot_id: null, building_id: pagodaId },
        { x: 6, occupancy_type: 'EMPTY', plot_id: null, building_id: null },
      ]);

      const outboxRows = (
        await client.query<{ id: string; idempotency_key: string; status: string }>(
          `SELECT id, idempotency_key, status FROM transactional_outbox`,
        )
      ).rows;
      const byId = new Map(outboxRows.map((r) => [r.id, r]));
      expect(byId.get(outboxPending)).toEqual({
        id: outboxPending,
        idempotency_key: `legacy:outbox:${outboxPending}`,
        status: 'PENDING',
      });
      expect(byId.get(outboxDone)).toEqual({
        id: outboxDone,
        idempotency_key: `legacy:outbox:${outboxDone}`,
        status: 'PROCESSED',
      });
    });
  });

  it('Test B — Historical 0001 with pre-existing data: 0003 explicitly aborts on discarded occupant references without data loss or recording 0003', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      // 1. Create 0000 schema
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));

      // 2. Insert actual legacy occupied tiles using occupant_id BEFORE historical 0001 runs
      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'hist_loss_u', 'HistLossFarmer') RETURNING id`,
        )
      ).rows[0]!.id;
      const regionId = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;
      const plotId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_plots (player_id, player_region_id, state) VALUES ($1, $2, 'GROWING') RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;
      const houseId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'myanmar_wooden_house', 'HOUSE', 2, 2) RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;
      const pagodaId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'village_pagoda', 'DECORATION', 4, 4) RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES
           ($1, $2, 0, 0, 'PLOT', $3),
           ($1, $2, 2, 2, 'BUILDING', $4),
           ($1, $2, 4, 4, 'DECORATION', $5),
           ($1, $2, 6, 6, 'EMPTY', NULL)`,
        [regionId, playerId, plotId, houseId, pagodaId],
      );

      // 3. Execute exact historical 0001 fixture (statement-by-statement so DROP COLUMN occupant_id
      //    discards the legacy references before the trailing CHECK constraint fails)
      const histFailures = await applySqlFileStatementByStatement(
        client,
        path.join(FIXTURES_DIR, 'historical-0001-3fda9ee.sql'),
      );
      expect(histFailures.some((f) => f.statement.includes('farm_tiles_occupancy_referential_chk'))).toBe(true);

      // Confirm historical 0001 dropped occupant_id without backfilling plot_id/building_id
      const occupantCol = await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'farm_tiles' AND column_name = 'occupant_id'`,
      );
      expect(occupantCol.rows).toHaveLength(0);

      // 4. Execute 0002 and record 0000/0001/0002 in Drizzle journal
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0002_far_frightful_four.sql'));
      await seedDrizzleMigrationsTable(client, [
        JOURNAL_WHEN.m0000,
        JOURNAL_WHEN.m0001,
        JOURNAL_WHEN.m0002,
      ]);

      // 5. Execute 0003 through the actual Drizzle migrator: MUST fail explicitly
      await expect(runMigrations(dbUrl)).rejects.toThrow(
        /Migration 0003 aborted: 3 occupied farm_tiles row\(s\) are missing plot_id\/building_id while legacy column occupant_id no longer exists\. Historical migration 0001 may have discarded occupant references/,
      );

      // 6. Verify 0003 was NOT recorded as applied
      const applied0003 = (
        await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM "drizzle"."__drizzle_migrations" WHERE created_at = $1`,
          [JOURNAL_WHEN.m0003],
        )
      ).rows[0]!.count;
      expect(applied0003).toBe('0');

      // 7. Verify no additional data was lost and no fake IDs were invented
      const tilesAfter = (
        await client.query<{
          x: number;
          occupancy_type: string;
          plot_id: string | null;
          building_id: string | null;
        }>(`SELECT x, occupancy_type, plot_id, building_id FROM farm_tiles ORDER BY x ASC`)
      ).rows;
      expect(tilesAfter).toEqual([
        { x: 0, occupancy_type: 'PLOT', plot_id: null, building_id: null },
        { x: 2, occupancy_type: 'BUILDING', plot_id: null, building_id: null },
        { x: 4, occupancy_type: 'DECORATION', plot_id: null, building_id: null },
        { x: 6, occupancy_type: 'EMPTY', plot_id: null, building_id: null },
      ]);

      const plotsCount = (
        await client.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM farm_plots`)
      ).rows[0]!.count;
      const buildingsCount = (
        await client.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM farm_buildings`)
      ).rows[0]!.count;
      expect(plotsCount).toBe('1');
      expect(buildingsCount).toBe('2');
    });
  });

  it('Test C — Historical 0001 on an empty database: 0001 -> 0002 -> 0003 completes safely and idempotently', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      // Apply 0000, exact historical 0001 from commit 3fda9ee, and 0002 on an empty database
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));
      await applySqlFile(client, path.join(FIXTURES_DIR, 'historical-0001-3fda9ee.sql'));
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0002_far_frightful_four.sql'));
      await seedDrizzleMigrationsTable(client, [
        JOURNAL_WHEN.m0000,
        JOURNAL_WHEN.m0001,
        JOURNAL_WHEN.m0002,
      ]);

      // Run Drizzle migrator: MUST apply 0003 cleanly on empty DB
      await runMigrations(dbUrl);

      const appliedCount = (
        await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM "drizzle"."__drizzle_migrations" WHERE created_at = $1`,
          [JOURNAL_WHEN.m0003],
        )
      ).rows[0]!.count;
      expect(appliedCount).toBe('1');

      // Re-run migrator idempotently
      await runMigrations(dbUrl);

      // Confirm schema constraints remain active for new inserts
      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'empty_hist_u', 'EmptyHistFarmer') RETURNING id`,
        )
      ).rows[0]!.id;
      const regionId = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;
      const plotId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_plots (player_id, player_region_id, state) VALUES ($1, $2, 'GROWING') RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, plot_id)
         VALUES ($1, $2, 0, 0, 'PLOT', $3)`,
        [regionId, playerId, plotId],
      );

      const tileRow = (
        await client.query<{ plot_id: string | null }>(`SELECT plot_id FROM farm_tiles WHERE x = 0 AND y = 0`)
      ).rows[0];
      expect(tileRow?.plot_id).toBe(plotId);
    });
  });

  it('Test D — Legacy occupant_id still available (0000/0001/0002 in journal): 0003 backfills, enforces FKs, and reruns idempotently', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      // Simulate a DB whose migration journal records 0000/0001/0002 but whose schema still retains occupant_id
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0002_far_frightful_four.sql'));
      await seedDrizzleMigrationsTable(client, [
        JOURNAL_WHEN.m0000,
        JOURNAL_WHEN.m0001,
        JOURNAL_WHEN.m0002,
      ]);

      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'compat_u', 'CompatFarmer') RETURNING id`,
        )
      ).rows[0]!.id;
      const region1Id = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;
      const region2Id = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'dry_zone') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      const plotId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_plots (player_id, player_region_id, state) VALUES ($1, $2, 'GROWING') RETURNING id`,
          [playerId, region1Id],
        )
      ).rows[0]!.id;
      const houseId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'myanmar_wooden_house', 'HOUSE', 2, 2) RETURNING id`,
          [playerId, region1Id],
        )
      ).rows[0]!.id;
      const pagodaId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'village_pagoda', 'DECORATION', 4, 4) RETURNING id`,
          [playerId, region1Id],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES
           ($1, $2, 0, 0, 'PLOT', $3),
           ($1, $2, 2, 2, 'BUILDING', $4),
           ($1, $2, 4, 4, 'DECORATION', $5),
           ($1, $2, 6, 6, 'EMPTY', NULL)`,
        [region1Id, playerId, plotId, houseId, pagodaId],
      );

      const legacyOutboxId = (
        await client.query<{ id: string }>(
          `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, payload_json)
           VALUES ('player', $1, 'player.legacy', '{"v":1}') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      // Drizzle executes 0003_legacy_0001_compatibility and idempotent rerun
      await runMigrations(dbUrl);
      await runMigrations(dbUrl);

      // Verify occupant_id dropped only after backfill and all 4 tiles preserved
      const occupantCol = await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'farm_tiles' AND column_name = 'occupant_id'`,
      );
      expect(occupantCol.rows).toHaveLength(0);

      const tiles = (
        await client.query<{
          x: number;
          occupancy_type: string;
          plot_id: string | null;
          building_id: string | null;
        }>(`SELECT x, occupancy_type, plot_id, building_id FROM farm_tiles ORDER BY x ASC`)
      ).rows;
      expect(tiles).toEqual([
        { x: 0, occupancy_type: 'PLOT', plot_id: plotId, building_id: null },
        { x: 2, occupancy_type: 'BUILDING', plot_id: null, building_id: houseId },
        { x: 4, occupancy_type: 'DECORATION', plot_id: null, building_id: pagodaId },
        { x: 6, occupancy_type: 'EMPTY', plot_id: null, building_id: null },
      ]);

      // Verify legacy outbox row backfilled
      const outboxRow = (
        await client.query<{ idempotency_key: string; status: string }>(
          `SELECT idempotency_key, status FROM transactional_outbox WHERE id = $1`,
          [legacyOutboxId],
        )
      ).rows[0];
      expect(outboxRow).toEqual({
        idempotency_key: `legacy:outbox:${legacyOutboxId}`,
        status: 'PENDING',
      });

      // Verify composite cross-region FK is enforced on farm_tiles
      await expect(
        client.query(
          `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, plot_id)
           VALUES ($1, $2, 0, 0, 'PLOT', $3)`,
          [region2Id, playerId, plotId],
        ),
      ).rejects.toThrow();
    });
  });

  it('Aborts migration 0003 atomically when legacy occupant_id references invalid entities', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0002_far_frightful_four.sql'));
      await seedDrizzleMigrationsTable(client, [
        JOURNAL_WHEN.m0000,
        JOURNAL_WHEN.m0001,
        JOURNAL_WHEN.m0002,
      ]);

      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'bad_compat', 'BadCompat') RETURNING id`,
        )
      ).rows[0]!.id;
      const regionId = (
        await client.query<{ id: string }>(
          `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
          [playerId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES ($1, $2, 1, 1, 'PLOT', $3)`,
        [regionId, playerId, crypto.randomUUID()],
      );

      await expect(runMigrations(dbUrl)).rejects.toThrow(
        /Migration 0003 aborted: 1 PLOT farm_tiles row\(s\) reference missing or cross-owner\/cross-region farm_plots/,
      );

      // Verify atomic rollback: occupant_id still intact and 0003 not recorded
      const intact = await client.query<{ occupant_id: string | null }>(
        `SELECT occupant_id FROM farm_tiles WHERE x = 1 AND y = 1`,
      );
      expect(intact.rows[0]?.occupant_id).not.toBeNull();

      const applied0003 = (
        await client.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM "drizzle"."__drizzle_migrations" WHERE created_at = $1`,
          [JOURNAL_WHEN.m0003],
        )
      ).rows[0]!.count;
      expect(applied0003).toBe('0');
    });
  });
});
