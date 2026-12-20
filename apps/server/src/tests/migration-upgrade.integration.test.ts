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

async function applySqlFile(client: Client, fullPath: string): Promise<void> {
  const sqlText = fs.readFileSync(fullPath, 'utf8');
  const statements = sqlText
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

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

describe('Migration History Compatibility (0000 -> 0001 -> 0002 -> 0003)', () => {
  it('Fresh path: upgrades populated 0000 DB through corrected 0001 -> 0002 -> 0003 via Drizzle and stays idempotent', async () => {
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

  it('Existing deployed path (historical 3fda9ee 0001 -> 0002 -> 0003): Drizzle executes 0003 without skipping and preserves all records', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      // Apply 0000, exact historical original 0001 from commit 3fda9ee, and 0002
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0000_open_rogue.sql'));
      await applySqlFile(client, path.join(FIXTURES_DIR, 'historical-0001-3fda9ee.sql'));
      await applySqlFile(client, path.join(DRIZZLE_DIR, '0002_far_frightful_four.sql'));
      await seedDrizzleMigrationsTable(client, [
        JOURNAL_WHEN.m0000,
        JOURNAL_WHEN.m0001,
        JOURNAL_WHEN.m0002,
      ]);

      // Populate records on the existing deployed DB
      const playerId = (
        await client.query<{ id: string }>(
          `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'hist_u', 'HistFarmer') RETURNING id`,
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
      const buildingId = (
        await client.query<{ id: string }>(
          `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
           VALUES ($1, $2, 'rice_barn', 'STORAGE', 1, 1) RETURNING id`,
          [playerId, regionId],
        )
      ).rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, plot_id, building_id)
         VALUES
           ($1, $2, 0, 0, 'PLOT', $3, NULL),
           ($1, $2, 1, 1, 'BUILDING', NULL, $4),
           ($1, $2, 2, 2, 'EMPTY', NULL, NULL)`,
        [regionId, playerId, plotId, buildingId],
      );

      await client.query(
        `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, idempotency_key, payload_json)
         VALUES ('player', $1, 'player.synced', 'hist_key_1', '{"ok":true}')`,
        [playerId],
      );

      // Run Drizzle migrator: MUST apply 0003 despite 0000/0001/0002 already being recorded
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

      const tilesCount = (
        await client.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM farm_tiles`)
      ).rows[0]!.count;
      expect(tilesCount).toBe('3');
    });
  });

  it('Existing deployed path (legacy occupant_id still present when 0001/0002 recorded): 0003 safely backfills, enforces FKs, and preserves outbox rows', async () => {
    await withTemporaryDatabase(async (client, dbUrl) => {
      // Simulate an existing DB at 0000 schema with 0002 lease_token added and 0000/0001/0002 recorded in journal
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

      // Drizzle executes 0003_legacy_0001_compatibility
      await runMigrations(dbUrl);
      await runMigrations(dbUrl);

      // Verify occupant_id dropped and all 4 tiles preserved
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

      // Verify composite cross-region FK is now enforced on farm_tiles
      await expect(
        client.query(
          `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, plot_id)
           VALUES ($1, $2, 0, 0, 'PLOT', $3)`,
          [region2Id, playerId, plotId],
        ),
      ).rejects.toThrow();
    });
  });

  it('Aborts migration 0003 safely with rollback when legacy occupant_id references invalid entities', async () => {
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

      // Verify safe rollback: occupant_id still intact
      const intact = await client.query<{ occupant_id: string | null }>(
        `SELECT occupant_id FROM farm_tiles WHERE x = 1 AND y = 1`,
      );
      expect(intact.rows[0]?.occupant_id).not.toBeNull();
    });
  });
});
