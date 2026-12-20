import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer, type ServerContext } from '../app.js';
import { loadEnv } from '../config/env.js';
import { runMigrations } from '../db/migrate.js';
import {
  farmTiles,
  financialAuditLogs,
  marketTransactionBatches,
  marketTransactions,
  playerRegions,
  players,
  productionBatches,
  seasons,
  ucLedger,
  withdrawalRequests,
} from '../db/schema.js';
import { lockWithdrawalUc, releaseWithdrawalUc } from '../services/withdrawal-ledger.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

describe('Phase 1 Foundation — Real PostgreSQL & Redis Integration Tests', () => {
  let ctx: ServerContext;

  beforeAll(async () => {
    await runMigrations(TEST_DB_URL);
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      REDIS_URL,
      AUTH_PROVIDER: 'dev',
    });
    ctx = await buildServer(env);
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('applies Drizzle migrations idempotently and materializes core tables', async () => {
    await expect(runMigrations(TEST_DB_URL)).resolves.toBeUndefined();

    const result = await ctx.dbHandle.pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = new Set(result.rows.map((r) => r.table_name));
    const expectedTables = [
      'players',
      'player_regions',
      'farm_tiles',
      'farm_plots',
      'farm_buildings',
      'inventory_items',
      'production_batches',
      'crops',
      'animals',
      'player_animals',
      'workers',
      'player_workers',
      'worker_assignments',
      'worker_job_history',
      'market_transactions',
      'market_transaction_batches',
      'market_configurations',
      'seasons',
      'season_snapshots',
      'leaderboard_scores',
      'admin_events',
      'gold_ledger',
      'uc_ledger',
      'withdrawal_requests',
      'financial_audit_logs',
      'risk_signals',
      'transactional_outbox',
    ];
    for (const table of expectedTables) {
      expect(names.has(table), `Missing table ${table}`).toBe(true);
    }
  });

  it('verifies /health, /ready (live PostgreSQL + Redis), BullMQ, and DevAuthAdapter', async () => {
    const healthRes = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().status).toBe('ok');

    const readyRes = await ctx.app.inject({ method: 'GET', url: '/ready' });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toMatchObject({
      status: 'ready',
      checks: { postgres: 'up', redis: 'up' },
    });

    const job = await ctx.redisHandle.outboxQueue.add('phase1-connectivity-check', {
      ts: Date.now(),
    });
    expect(job.id).toBeDefined();
    await job.remove();

    const devUserId = `dev_${crypto.randomBytes(6).toString('hex')}`;
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/dev/login',
      payload: { devUserId, username: 'Phase1Tester' },
    });
    expect(loginRes.statusCode).toBe(200);
    const session = loginRes.json() as { token: string; playerId: string; provider: string };
    expect(session.provider).toBe('dev');

    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { authorization: `Bearer ${session.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().playerId).toBe(session.playerId);
  });

  it('distinguishes production_season_id from sale_season_id in PostgreSQL provenance records', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const [player] = await ctx.dbHandle.db
      .insert(players)
      .values({
        authProvider: 'dev',
        externalId: `prov_${suffix}`,
        username: `Prov_${suffix}`,
      })
      .returning();
    expect(player).toBeDefined();

    const [region] = await ctx.dbHandle.db
      .insert(playerRegions)
      .values({
        playerId: player!.id,
        regionCode: 'beginner_village',
      })
      .returning();

    // Verify farm_tiles CHECK constraint blocks orphaned occupancy
    await expect(
      ctx.dbHandle.db.insert(farmTiles).values({
        playerId: player!.id,
        playerRegionId: region!.id,
        x: 0,
        y: 0,
        occupancyType: 'BUILDING',
        occupantId: null,
      }),
    ).rejects.toThrow();

    const baseSeasonNum = Math.floor(Date.now() / 1000) % 1_000_000;
    const [season1] = await ctx.dbHandle.db
      .insert(seasons)
      .values({
        seasonNumber: baseSeasonNum,
        title: `Season ${baseSeasonNum}`,
        startsAt: new Date('2026-01-01T00:00:00Z'),
        endsAt: new Date('2026-01-31T00:00:00Z'),
        status: 'SETTLED',
      })
      .returning();

    const [season2] = await ctx.dbHandle.db
      .insert(seasons)
      .values({
        seasonNumber: baseSeasonNum + 1,
        title: `Season ${baseSeasonNum + 1}`,
        startsAt: new Date('2026-02-01T00:00:00Z'),
        endsAt: new Date('2026-03-03T00:00:00Z'),
        status: 'ACTIVE',
      })
      .returning();

    const [batchS1] = await ctx.dbHandle.db
      .insert(productionBatches)
      .values({
        playerId: player!.id,
        playerRegionId: region!.id,
        productionSeasonId: season1!.id,
        itemCode: 'rice_basic',
        sourceType: 'CROP_HARVEST',
        producedQty: 100,
        remainingQty: 100,
      })
      .returning();

    const [batchS2] = await ctx.dbHandle.db
      .insert(productionBatches)
      .values({
        playerId: player!.id,
        playerRegionId: region!.id,
        productionSeasonId: season2!.id,
        itemCode: 'rice_basic',
        sourceType: 'CROP_HARVEST',
        producedQty: 50,
        remainingQty: 50,
      })
      .returning();

    const [saleInS2] = await ctx.dbHandle.db
      .insert(marketTransactions)
      .values({
        playerId: player!.id,
        saleSeasonId: season2!.id,
        txType: 'SELL_PRODUCT',
        itemCode: 'rice_basic',
        quantity: 60,
        unitPriceGold: 10,
        totalGold: 600,
        idempotencyKey: `sale_${suffix}`,
      })
      .returning();

    const insertedLinks = await ctx.dbHandle.db
      .insert(marketTransactionBatches)
      .values([
        {
          marketTransactionId: saleInS2!.id,
          productionBatchId: batchS1!.id,
          productionSeasonId: season1!.id,
          saleSeasonId: season2!.id,
          quantityConsumed: 40,
        },
        {
          marketTransactionId: saleInS2!.id,
          productionBatchId: batchS2!.id,
          productionSeasonId: season2!.id,
          saleSeasonId: season2!.id,
          quantityConsumed: 20,
        },
      ])
      .returning();

    const crossSeason = insertedLinks.find((l) => l.productionBatchId === batchS1!.id);
    const sameSeason = insertedLinks.find((l) => l.productionBatchId === batchS2!.id);

    expect(crossSeason?.isSameSeasonEligible).toBe(false);
    expect(sameSeason?.isSameSeasonEligible).toBe(true);
  });

  it('enforces atomic UC withdrawal locking, idempotency, rejection/cancellation release, and prevents duplicate release', async () => {
    const suffix = crypto.randomBytes(4).toString('hex');
    const [player] = await ctx.dbHandle.db
      .insert(players)
      .values({
        authProvider: 'dev',
        externalId: `uc_${suffix}`,
        username: `UC_${suffix}`,
        ucAvailable: '100.000000',
        ucLocked: '0.000000',
      })
      .returning();

    const lockKey = `wd_lock_${suffix}`;
    const firstLock = await lockWithdrawalUc(ctx.dbHandle.db, {
      playerId: player!.id,
      amountUc: '40.000000',
      destinationMeta: 'masked-wallet-01',
      idempotencyKey: lockKey,
      actorId: player!.id,
    });
    expect(firstLock.deduplicated).toBe(false);

    // Replay same idempotency key must NOT deduct twice
    const duplicateLock = await lockWithdrawalUc(ctx.dbHandle.db, {
      playerId: player!.id,
      amountUc: '40.000000',
      destinationMeta: 'masked-wallet-01',
      idempotencyKey: lockKey,
      actorId: player!.id,
    });
    expect(duplicateLock.deduplicated).toBe(true);
    expect(duplicateLock.request.id).toBe(firstLock.request.id);

    const [afterLockPlayer] = await ctx.dbHandle.db
      .select()
      .from(players)
      .where(eq(players.id, player!.id));
    expect(afterLockPlayer?.ucAvailable).toBe('60.000000');
    expect(afterLockPlayer?.ucLocked).toBe('40.000000');

    // Concurrent release attempts (REJECTED vs CANCELLED) — exactly ONE must succeed
    const [r1, r2] = await Promise.allSettled([
      releaseWithdrawalUc(ctx.dbHandle.db, {
        withdrawalId: firstLock.request.id,
        targetStatus: 'REJECTED',
        actorType: 'ADMIN',
        actorId: 'admin_01',
        reason: 'Compliance check failed',
        idempotencyKey: `rel_a_${suffix}`,
      }),
      releaseWithdrawalUc(ctx.dbHandle.db, {
        withdrawalId: firstLock.request.id,
        targetStatus: 'CANCELLED',
        actorType: 'SYSTEM',
        actorId: player!.id,
        reason: 'Player requested cancellation',
        idempotencyKey: `rel_b_${suffix}`,
      }),
    ]);

    const succeeded = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const [afterReleasePlayer] = await ctx.dbHandle.db
      .select()
      .from(players)
      .where(eq(players.id, player!.id));
    expect(afterReleasePlayer?.ucAvailable).toBe('100.000000');
    expect(afterReleasePlayer?.ucLocked).toBe('0.000000');

    const ledgerRows = await ctx.dbHandle.db
      .select()
      .from(ucLedger)
      .where(eq(ucLedger.playerId, player!.id));
    expect(ledgerRows.map((l) => l.entryType).sort()).toEqual([
      'WITHDRAWAL_LOCK',
      'WITHDRAWAL_RELEASE',
    ]);

    const auditRows = await ctx.dbHandle.db
      .select()
      .from(financialAuditLogs)
      .where(eq(financialAuditLogs.targetId, firstLock.request.id));
    expect(auditRows.length).toBe(2);

    const [finalReq] = await ctx.dbHandle.db
      .select()
      .from(withdrawalRequests)
      .where(eq(withdrawalRequests.id, firstLock.request.id));
    expect(['REJECTED', 'CANCELLED']).toContain(finalReq?.status);
    expect(finalReq?.releasedAt).not.toBeNull();
  });
});
