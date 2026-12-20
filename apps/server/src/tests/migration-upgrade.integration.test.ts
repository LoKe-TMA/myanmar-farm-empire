import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DRIZZLE_DIR = path.resolve(__dirname, '../../drizzle');

const BASE_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test';

function replaceDatabaseName(connectionString: string, dbName: string): string {
  const parsed = new URL(connectionString);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function withTemporaryDatabase(fn: (client: Client) => Promise<void>): Promise<void> {
  const tempDbName = `mfe_mig_${crypto.randomBytes(5).toString('hex')}`;
  const adminClient = new Client({ connectionString: replaceDatabaseName(BASE_DB_URL, 'postgres') });
  await adminClient.connect();
  await adminClient.query(`CREATE DATABASE "${tempDbName}"`);

  const tempClient = new Client({ connectionString: replaceDatabaseName(BASE_DB_URL, tempDbName) });
  try {
    await tempClient.connect();
    await fn(tempClient);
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

async function applySqlFile(client: Client, filename: string): Promise<void> {
  const sqlText = fs.readFileSync(path.join(DRIZZLE_DIR, filename), 'utf8');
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

describe('Migration 0001 Upgrade Safety — Real PostgreSQL Data Preservation', () => {
  it('preserves valid legacy PLOT, BUILDING, DECORATION, EMPTY tiles and transactional_outbox rows when upgrading 0000 -> 0001 -> 0002', async () => {
    await withTemporaryDatabase(async (client) => {
      // 1. Initialize database at migration 0000
      await applySqlFile(client, '0000_open_rogue.sql');

      // 2. Insert legacy player, region, plot, building, decoration, and tiles using old occupant_id
      const playerRes = await client.query<{ id: string }>(
        `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'legacy_user', 'LegacyFarmer') RETURNING id`,
      );
      const playerId = playerRes.rows[0]!.id;

      const regionRes = await client.query<{ id: string }>(
        `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
        [playerId],
      );
      const regionId = regionRes.rows[0]!.id;

      const plotRes = await client.query<{ id: string }>(
        `INSERT INTO farm_plots (player_id, player_region_id, state) VALUES ($1, $2, 'GROWING') RETURNING id`,
        [playerId, regionId],
      );
      const plotId = plotRes.rows[0]!.id;

      const houseRes = await client.query<{ id: string }>(
        `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
         VALUES ($1, $2, 'myanmar_wooden_house', 'HOUSE', 2, 2) RETURNING id`,
        [playerId, regionId],
      );
      const houseId = houseRes.rows[0]!.id;

      const pagodaRes = await client.query<{ id: string }>(
        `INSERT INTO farm_buildings (player_id, player_region_id, building_code, category, anchor_x, anchor_y)
         VALUES ($1, $2, 'village_pagoda', 'DECORATION', 4, 4) RETURNING id`,
        [playerId, regionId],
      );
      const pagodaId = pagodaRes.rows[0]!.id;

      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES
           ($1, $2, 0, 0, 'PLOT', $3),
           ($1, $2, 2, 2, 'BUILDING', $4),
           ($1, $2, 4, 4, 'DECORATION', $5),
           ($1, $2, 6, 6, 'EMPTY', NULL)`,
        [regionId, playerId, plotId, houseId, pagodaId],
      );

      // 3. Insert legacy transactional_outbox rows (one pending, one already processed)
      const outboxPending = await client.query<{ id: string }>(
        `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, payload_json)
         VALUES ('player', $1, 'player.created', '{"legacy":true}') RETURNING id`,
        [playerId],
      );
      const outboxDone = await client.query<{ id: string }>(
        `INSERT INTO transactional_outbox (aggregate_type, aggregate_id, event_name, payload_json, processed_at)
         VALUES ('player', $1, 'player.verified', '{"legacy":true}', NOW()) RETURNING id`,
        [playerId],
      );

      // 4. Upgrade to migration 0001 and 0002
      await applySqlFile(client, '0001_boring_jack_power.sql');
      await applySqlFile(client, '0002_far_frightful_four.sql');

      // 5. Verify all 4 tile records and typed references were preserved accurately
      const tilesRes = await client.query<{
        x: number;
        occupancy_type: string;
        plot_id: string | null;
        building_id: string | null;
      }>(`SELECT x, occupancy_type, plot_id, building_id FROM farm_tiles ORDER BY x ASC`);

      expect(tilesRes.rows).toEqual([
        { x: 0, occupancy_type: 'PLOT', plot_id: plotId, building_id: null },
        { x: 2, occupancy_type: 'BUILDING', plot_id: null, building_id: houseId },
        { x: 4, occupancy_type: 'DECORATION', plot_id: null, building_id: pagodaId },
        { x: 6, occupancy_type: 'EMPTY', plot_id: null, building_id: null },
      ]);

      // Verify legacy occupant_id column was dropped
      const colCheck = await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'farm_tiles' AND column_name = 'occupant_id'`,
      );
      expect(colCheck.rows).toHaveLength(0);

      // 6. Verify legacy transactional_outbox rows received deterministic unique idempotency_keys and proper status
      const outboxRes = await client.query<{
        id: string;
        idempotency_key: string;
        status: string;
      }>(`SELECT id, idempotency_key, status FROM transactional_outbox`);

      const byId = new Map(outboxRes.rows.map((r) => [r.id, r]));
      expect(byId.get(outboxPending.rows[0]!.id)).toEqual({
        id: outboxPending.rows[0]!.id,
        idempotency_key: `legacy:outbox:${outboxPending.rows[0]!.id}`,
        status: 'PENDING',
      });
      expect(byId.get(outboxDone.rows[0]!.id)).toEqual({
        id: outboxDone.rows[0]!.id,
        idempotency_key: `legacy:outbox:${outboxDone.rows[0]!.id}`,
        status: 'PROCESSED',
      });
    });
  });

  it('aborts migration 0001 safely with a clear error when legacy tile data references missing or cross-region entities', async () => {
    await withTemporaryDatabase(async (client) => {
      await applySqlFile(client, '0000_open_rogue.sql');

      const playerRes = await client.query<{ id: string }>(
        `INSERT INTO players (auth_provider, external_id, username) VALUES ('dev', 'bad_legacy', 'BadLegacy') RETURNING id`,
      );
      const playerId = playerRes.rows[0]!.id;

      const regionRes = await client.query<{ id: string }>(
        `INSERT INTO player_regions (player_id, region_code) VALUES ($1, 'beginner_village') RETURNING id`,
        [playerId],
      );
      const regionId = regionRes.rows[0]!.id;

      // Insert a legacy PLOT tile pointing at a non-existent plot UUID
      await client.query(
        `INSERT INTO farm_tiles (player_region_id, player_id, x, y, occupancy_type, occupant_id)
         VALUES ($1, $2, 1, 1, 'PLOT', $3)`,
        [regionId, playerId, crypto.randomUUID()],
      );

      await expect(applySqlFile(client, '0001_boring_jack_power.sql')).rejects.toThrow(
        /Migration 0001 aborted: 1 PLOT farm_tiles row\(s\) reference missing or cross-owner\/cross-region farm_plots/,
      );

      // Verify transaction rolled back cleanly and legacy occupant_id data was NOT lost
      const intact = await client.query<{ occupant_id: string | null }>(
        `SELECT occupant_id FROM farm_tiles WHERE x = 1 AND y = 1`,
      );
      expect(intact.rows).toHaveLength(1);
      expect(intact.rows[0]?.occupant_id).not.toBeNull();
    });
  });
});
