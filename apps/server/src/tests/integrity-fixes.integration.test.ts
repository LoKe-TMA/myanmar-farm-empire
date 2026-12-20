import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import {
  farmBuildings,
  farmPlots,
  farmTiles,
  financialAuditLogs,
  goldLedger,
  inventoryItems,
  playerRegions,
  players,
  processedOutboxEvents,
  productionBatches,
  seasons,
  transactionalOutbox,
} from '../db/schema.js';
import { computeExponentialBackoffMs, OutboxProcessor } from '../queue/outbox-processor.js';
import { consumeProductionBatchesForMarketSale } from '../services/market-batch-consumption.js';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Phase 1 Final Integrity & Reliability Fixes — Real PostgreSQL & Redis Integration Tests', () => {
  let dbHandle: DbHandle | undefined;

  beforeAll(async () => {
    await runMigrations(TEST_DB_URL);
    dbHandle = createDatabase(TEST_DB_URL);
  });

  afterAll(async () => {
    if (dbHandle) {
      await dbHandle.close();
    }
  });

  describe('1. Farm Tile Occupancy Referential Integrity', () => {
    it('enforces valid FKs, same-player/same-region ownership, exclusive typing, single-tile plot constraint, and ON DELETE RESTRICT', async () => {
      const db = dbHandle!.db;
      const suffix = crypto.randomBytes(4).toString('hex');

      const [playerA] = await db
        .insert(players)
        .values({ authProvider: 'dev', externalId: `occ_a_${suffix}`, username: `OccA_${suffix}` })
        .returning();
      const [playerB] = await db
        .insert(players)
        .values({ authProvider: 'dev', externalId: `occ_b_${suffix}`, username: `OccB_${suffix}` })
        .returning();

      const [regionA1] = await db
        .insert(playerRegions)
        .values({ playerId: playerA!.id, regionCode: 'beginner_village' })
        .returning();
      const [regionA2] = await db
        .insert(playerRegions)
        .values({ playerId: playerA!.id, regionCode: 'dry_zone' })
        .returning();
      const [regionB1] = await db
        .insert(playerRegions)
        .values({ playerId: playerB!.id, regionCode: 'beginner_village' })
        .returning();

      const [plotA1] = await db
        .insert(farmPlots)
        .values({ playerId: playerA!.id, playerRegionId: regionA1!.id })
        .returning();
      const [buildingA1] = await db
        .insert(farmBuildings)
        .values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          buildingCode: 'myanmar_wooden_house',
          category: 'HOUSE',
          anchorX: 2,
          anchorY: 2,
        })
        .returning();
      const [buildingB1] = await db
        .insert(farmBuildings)
        .values({
          playerId: playerB!.id,
          playerRegionId: regionB1!.id,
          buildingCode: 'chicken_coop',
          category: 'COOP',
          anchorX: 0,
          anchorY: 0,
        })
        .returning();

      const [plotTile] = await db
        .insert(farmTiles)
        .values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 0,
          y: 0,
          occupancyType: 'PLOT',
          plotId: plotA1!.id,
          buildingId: null,
        })
        .returning();
      expect(plotTile?.plotId).toBe(plotA1!.id);

      const [buildingTile] = await db
        .insert(farmTiles)
        .values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 2,
          y: 2,
          occupancyType: 'BUILDING',
          plotId: null,
          buildingId: buildingA1!.id,
        })
        .returning();
      expect(buildingTile?.buildingId).toBe(buildingA1!.id);

      // Non-existent plot UUID rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 1,
          y: 0,
          occupancyType: 'PLOT',
          plotId: crypto.randomUUID(),
        }),
      ).rejects.toThrow();

      // Cross-region plot rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA2!.id,
          x: 0,
          y: 0,
          occupancyType: 'PLOT',
          plotId: plotA1!.id,
        }),
      ).rejects.toThrow();

      // Cross-player building rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 3,
          y: 3,
          occupancyType: 'BUILDING',
          buildingId: buildingB1!.id,
        }),
      ).rejects.toThrow();

      // Same plot on a second tile rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 0,
          y: 1,
          occupancyType: 'PLOT',
          plotId: plotA1!.id,
        }),
      ).rejects.toThrow();

      // EMPTY retaining plotId rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 4,
          y: 4,
          occupancyType: 'EMPTY',
          plotId: plotA1!.id,
        }),
      ).rejects.toThrow();

      // BUILDING referencing plotId rejected
      await expect(
        db.insert(farmTiles).values({
          playerId: playerA!.id,
          playerRegionId: regionA1!.id,
          x: 5,
          y: 5,
          occupancyType: 'BUILDING',
          plotId: plotA1!.id,
        }),
      ).rejects.toThrow();

      // ON DELETE RESTRICT prevents orphaned occupancy records
      await expect(db.delete(farmPlots).where(eq(farmPlots.id, plotA1!.id))).rejects.toThrow();

      await db
        .update(farmTiles)
        .set({ occupancyType: 'EMPTY', plotId: null })
        .where(eq(farmTiles.id, plotTile!.id));
      await expect(db.delete(farmPlots).where(eq(farmPlots.id, plotA1!.id))).resolves.toBeDefined();
    });
  });

  describe('2. Transactional Outbox Concurrency, Lease Fencing & Crash Recovery', () => {
    beforeEach(async () => {
      await dbHandle!.db.delete(transactionalOutbox).where(inArray(transactionalOutbox.status, ['PENDING', 'PROCESSING']));
    });
    it('prevents stale worker from completing after lease expiry and prevents duplicate transactional DB effects', async () => {
      const db = dbHandle!.db;
      const runTag = crypto.randomBytes(4).toString('hex');
      const queueName = `mfe-outbox-race-${runTag}`;
      const targetId = `race_target_${runTag}`;

      const [eventRow] = await db
        .insert(transactionalOutbox)
        .values({
          aggregateType: 'race_test',
          aggregateId: targetId,
          eventName: 'test.slow_handler_race',
          idempotencyKey: `race_key_${runTag}`,
          payloadJson: { targetId },
          maxAttempts: 3,
        })
        .returning();

      // Worker A deliberately disables lease renewal and stalls longer than leaseTimeoutMs (180ms)
      const workerA = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `stale-worker-a-${runTag}`,
        leaseTimeoutMs: 180,
        enableLeaseRenewal: false,
        handler: async () => {
          await sleep(420);
        },
        transactionalHandler: async (evt, tx) => {
          await tx.insert(financialAuditLogs).values({
            actorType: 'SYSTEM',
            actorId: evt.lockedBy,
            action: 'OUTBOX_RACE_EFFECT',
            targetTable: 'race_test',
            targetId,
            beforeJson: null,
            afterJson: { leaseToken: evt.leaseToken },
            reason: 'Worker A transactional DB side effect',
          });
        },
      });

      const workerB = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `recovery-worker-b-${runTag}`,
        leaseTimeoutMs: 180,
        enableLeaseRenewal: true,
        transactionalHandler: async (evt, tx) => {
          await tx.insert(financialAuditLogs).values({
            actorType: 'SYSTEM',
            actorId: evt.lockedBy,
            action: 'OUTBOX_RACE_EFFECT',
            targetTable: 'race_test',
            targetId,
            beforeJson: null,
            afterJson: { leaseToken: evt.leaseToken },
            reason: 'Worker B transactional DB side effect',
          });
        },
      });

      try {
        // 1. Worker A claims the event and starts its slow handler
        const claimedByA = await workerA.claimPendingBatch(1);
        expect(claimedByA).toHaveLength(1);
        const eventA = claimedByA[0]!;
        expect(eventA.id).toBe(eventRow!.id);

        const workerAPromise = workerA.processOutboxEvent(
          eventA.id,
          eventA.leaseToken,
          eventA.lockedBy,
        );

        // 2. Wait for Worker A's lease to expire while Worker A is still running
        await sleep(240);

        // 3. Worker B reclaims the expired lease, claims with a fresh leaseToken, and completes
        const reclaimed = await workerB.reclaimStaleLocks(180);
        expect(reclaimed).toEqual({ requeued: 1, failed: 0 });

        const claimedByB = await workerB.claimPendingBatch(1);
        expect(claimedByB).toHaveLength(1);
        const eventB = claimedByB[0]!;
        expect(eventB.leaseToken).not.toBe(eventA.leaseToken);

        const outcomeB = await workerB.processOutboxEvent(
          eventB.id,
          eventB.leaseToken,
          eventB.lockedBy,
        );
        expect(outcomeB).toBe('PROCESSED');

        // 4. Stale Worker A now finishes its sleep and attempts fenced commit -> MUST be rejected!
        const outcomeA = await workerAPromise;
        expect(outcomeA).toBe('STALE_OWNER');

        // 5. Verify ONLY Worker B's transactional DB side effect committed (zero duplicates!)
        const effects = await db
          .select()
          .from(financialAuditLogs)
          .where(eq(financialAuditLogs.targetId, targetId));
        expect(effects).toHaveLength(1);
        expect(effects[0]?.actorId).toBe(`recovery-worker-b-${runTag}`);

        // 6. Verify BullMQ duplicate job replay with old or new token is safely ignored
        const replayStale = await workerB.processOutboxEvent(
          eventA.id,
          eventA.leaseToken,
          eventA.lockedBy,
        );
        expect(replayStale).toBe('DUPLICATE');
      } finally {
        await workerA.close();
        await workerB.close();
      }
    });

    it('renews lease during long-running handlers so healthy workers keep ownership', async () => {
      const db = dbHandle!.db;
      const runTag = crypto.randomBytes(4).toString('hex');
      const queueName = `mfe-outbox-renew-${runTag}`;

      const [eventRow] = await db
        .insert(transactionalOutbox)
        .values({
          aggregateType: 'renew_test',
          aggregateId: runTag,
          eventName: 'test.lease_renewal',
          idempotencyKey: `renew_key_${runTag}`,
          payloadJson: { renew: true },
          maxAttempts: 2,
        })
        .returning();

      const workerA = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `renew-worker-a-${runTag}`,
        leaseTimeoutMs: 220,
        leaseRenewalIntervalMs: 55,
        enableLeaseRenewal: true,
        handler: async (_evt, ctx) => {
          await sleep(360);
          expect(ctx.isLeaseValid()).toBe(true);
        },
      });

      const workerB = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `renew-worker-b-${runTag}`,
        leaseTimeoutMs: 220,
        handler: async () => {},
      });

      try {
        const claimed = await workerA.claimPendingBatch(1);
        const evt = claimed.find((c) => c.id === eventRow!.id)!;
        expect(evt).toBeDefined();

        const runPromise = workerA.processOutboxEvent(evt.id, evt.leaseToken, evt.lockedBy);

        // Wait past original 220ms lease — Worker A's heartbeat should have renewed locked_at!
        await sleep(260);
        const reclaimed = await workerB.reclaimStaleLocks(220);
        expect(reclaimed).toEqual({ requeued: 0, failed: 0 });

        const outcome = await runPromise;
        expect(outcome).toBe('PROCESSED');

        const [finalRow] = await db
          .select()
          .from(transactionalOutbox)
          .where(eq(transactionalOutbox.id, eventRow!.id));
        expect(finalRow?.status).toBe('PROCESSED');
        expect(finalRow?.attempts).toBe(1);
      } finally {
        await workerA.close();
        await workerB.close();
      }
    });

    it('bounds retry attempts across worker crashes/lease expiries and recovers from Redis enqueue failures', async () => {
      const db = dbHandle!.db;
      const runTag = crypto.randomBytes(4).toString('hex');
      const queueName = `mfe-outbox-bound-${runTag}`;

      // Part A: Bounded retries across repeated worker crashes (maxAttempts = 2)
      const [crashRow] = await db
        .insert(transactionalOutbox)
        .values({
          aggregateType: 'crash_bound',
          aggregateId: runTag,
          eventName: 'test.bounded_crash',
          idempotencyKey: `crash_bound_${runTag}`,
          payloadJson: {},
          maxAttempts: 2,
        })
        .returning();

      const workerCrash = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `crash-worker-${runTag}`,
        leaseTimeoutMs: 60,
        handler: async () => {},
      });

      // Part B: Redis enqueue failure recovery (claim commits in PG, Redis enqueue throws)
      let enqueueFailCount = 0;
      const [enqueueRow] = await db
        .insert(transactionalOutbox)
        .values({
          aggregateType: 'enqueue_recovery',
          aggregateId: runTag,
          eventName: 'test.enqueue_failure',
          idempotencyKey: `enqueue_fail_${runTag}`,
          payloadJson: {},
          maxAttempts: 3,
        })
        .returning();

      const flakyEnqueueProcessor = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `flaky-enqueue-${runTag}`,
        baseBackoffMs: 25,
        enqueueOverride: async () => {
          enqueueFailCount += 1;
          throw new Error('Redis ECONNREFUSED simulated');
        },
        handler: async () => {},
      });

      const healthyProcessor = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `healthy-recovery-${runTag}`,
        baseBackoffMs: 25,
        pollIntervalMs: 50,
        handler: async () => {},
      });

      try {
        // Crash attempt 1
        const c1 = await workerCrash.claimPendingBatch(10);
        expect(c1.some((r) => r.id === crashRow!.id)).toBe(true);
        // Simulate crash (do not call processOutboxEvent) and wait past leaseTimeoutMs
        await sleep(90);
        const r1 = await workerCrash.reclaimStaleLocks(60);
        expect(r1.requeued).toBeGreaterThanOrEqual(1);

        // Crash attempt 2 (reaches maxAttempts = 2)
        const c2 = await workerCrash.claimPendingBatch(10);
        expect(c2.some((r) => r.id === crashRow!.id)).toBe(true);
        await sleep(90);
        const r2 = await workerCrash.reclaimStaleLocks(60);
        expect(r2.failed).toBeGreaterThanOrEqual(1);

        const [afterCrash] = await db
          .select()
          .from(transactionalOutbox)
          .where(eq(transactionalOutbox.id, crashRow!.id));
        expect(afterCrash?.status).toBe('FAILED');
        expect(afterCrash?.attempts).toBe(2);
        expect(afterCrash?.failedAt).not.toBeNull();

        // Now verify Redis enqueue failure does NOT strand enqueueRow in PROCESSING
        await db
          .update(transactionalOutbox)
          .set({ status: 'PENDING', attempts: 0, nextAttemptAt: new Date(Date.now() - 1000) })
          .where(eq(transactionalOutbox.id, enqueueRow!.id));

        const enqueuedCount = await flakyEnqueueProcessor.pollOnce();
        expect(enqueuedCount).toBe(0);
        expect(enqueueFailCount).toBeGreaterThanOrEqual(1);

        const [afterFailedEnqueue] = await db
          .select()
          .from(transactionalOutbox)
          .where(eq(transactionalOutbox.id, enqueueRow!.id));
        expect(afterFailedEnqueue?.status).toBe('PENDING');
        expect(afterFailedEnqueue?.lockedBy).toBeNull();
        expect(afterFailedEnqueue?.lastError).toContain('Enqueue failed: Redis ECONNREFUSED');

        // Healthy processor picks it up after backoff and completes via real BullMQ
        await healthyProcessor.waitUntilReady();
        healthyProcessor.start();
        await waitForCondition(async () => {
          const [row] = await db
            .select()
            .from(transactionalOutbox)
            .where(eq(transactionalOutbox.id, enqueueRow!.id));
          return row?.status === 'PROCESSED';
        });
      } finally {
        await workerCrash.close();
        await flakyEnqueueProcessor.close();
        await healthyProcessor.close();
      }
    });

    it('processes concurrent live BullMQ events, exponential backoff retries, and terminal failures', async () => {
      const db = dbHandle!.db;
      const runTag = crypto.randomBytes(4).toString('hex');
      const queueName = `mfe-outbox-live-${runTag}`;

      expect(computeExponentialBackoffMs(1, 50, 1000)).toBe(50);
      expect(computeExponentialBackoffMs(2, 50, 1000)).toBe(100);
      expect(computeExponentialBackoffMs(3, 50, 1000)).toBe(200);

      const executionCounts = new Map<string, number>();
      const handler = async (event: { eventName: string; idempotencyKey: string }) => {
        const count = (executionCounts.get(event.idempotencyKey) ?? 0) + 1;
        executionCounts.set(event.idempotencyKey, count);

        if (event.eventName === 'test.transient_retry' && count < 3) {
          throw new Error(`Transient failure attempt ${count}`);
        }
        if (event.eventName === 'test.permanent_failure') {
          throw new Error('Permanent downstream rejection');
        }
      };

      const concurrentKeys = [0, 1, 2, 3].map((i) => `live_conc_${runTag}_${i}`);
      const retryKey = `live_retry_${runTag}`;
      const failKey = `live_fail_${runTag}`;

      const inserted = await db
        .insert(transactionalOutbox)
        .values([
          ...concurrentKeys.map((k, i) => ({
            aggregateType: 'live',
            aggregateId: `agg_${i}`,
            eventName: 'test.concurrent_ok',
            idempotencyKey: k,
            payloadJson: { index: i },
            maxAttempts: 3,
          })),
          {
            aggregateType: 'live',
            aggregateId: 'agg_retry',
            eventName: 'test.transient_retry',
            idempotencyKey: retryKey,
            payloadJson: { retry: true },
            maxAttempts: 4,
          },
          {
            aggregateType: 'live',
            aggregateId: 'agg_fail',
            eventName: 'test.permanent_failure',
            idempotencyKey: failKey,
            payloadJson: { fail: true },
            maxAttempts: 2,
          },
        ])
        .returning();

      const allIds = inserted.map((r) => r.id);

      const processorA = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `live-worker-a-${runTag}`,
        baseBackoffMs: 40,
        maxBackoffMs: 200,
        pollIntervalMs: 60,
        handler,
      });

      const processorB = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `live-worker-b-${runTag}`,
        baseBackoffMs: 40,
        maxBackoffMs: 200,
        pollIntervalMs: 60,
        handler,
      });

      try {
        await Promise.all([processorA.waitUntilReady(), processorB.waitUntilReady()]);
        processorA.start();
        processorB.start();

        await waitForCondition(async () => {
          const rows = await db
            .select()
            .from(transactionalOutbox)
            .where(inArray(transactionalOutbox.id, allIds));
          return rows.every((r) => r.status === 'PROCESSED' || r.status === 'FAILED');
        }, 10_000);

        const finalRows = await db
          .select()
          .from(transactionalOutbox)
          .where(inArray(transactionalOutbox.id, allIds));
        const byKey = new Map(finalRows.map((r) => [r.idempotencyKey, r]));

        for (const k of concurrentKeys) {
          expect(byKey.get(k)?.status).toBe('PROCESSED');
          expect(executionCounts.get(k)).toBe(1);
        }

        expect(byKey.get(retryKey)?.status).toBe('PROCESSED');
        expect(byKey.get(retryKey)?.attempts).toBe(3);

        expect(byKey.get(failKey)?.status).toBe('FAILED');
        expect(byKey.get(failKey)?.attempts).toBe(2);
        expect(byKey.get(failKey)?.failedAt).not.toBeNull();

        const receipts = await db
          .select()
          .from(processedOutboxEvents)
          .where(inArray(processedOutboxEvents.outboxId, allIds));
        expect(receipts).toHaveLength(5);
      } finally {
        await processorA.close();
        await processorB.close();
      }
    });
  });

  describe('3. Production Batch Consumption Concurrency & Provenance', () => {
    it('consumes FIFO across seasons atomically, deduplicates replays, and prevents concurrent overselling', async () => {
      const db = dbHandle!.db;
      const suffix = crypto.randomBytes(4).toString('hex');

      const [player] = await db
        .insert(players)
        .values({
          authProvider: 'dev',
          externalId: `mkt_${suffix}`,
          username: `Mkt_${suffix}`,
          goldBalance: 500,
        })
        .returning();

      const [otherPlayer] = await db
        .insert(players)
        .values({
          authProvider: 'dev',
          externalId: `mkt_other_${suffix}`,
          username: `MktOther_${suffix}`,
          goldBalance: 500,
        })
        .returning();

      const [region] = await db
        .insert(playerRegions)
        .values({ playerId: player!.id, regionCode: 'beginner_village' })
        .returning();

      const seasonNum = Math.floor(Math.random() * 400_000) + 600_000;
      const [s1] = await db
        .insert(seasons)
        .values({
          seasonNumber: seasonNum,
          title: `Season ${seasonNum}`,
          startsAt: new Date('2026-03-01T00:00:00Z'),
          endsAt: new Date('2026-03-31T00:00:00Z'),
          status: 'SETTLED',
        })
        .returning();

      const [s2] = await db
        .insert(seasons)
        .values({
          seasonNumber: seasonNum + 1,
          title: `Season ${seasonNum + 1}`,
          startsAt: new Date('2026-04-01T00:00:00Z'),
          endsAt: new Date('2026-05-01T00:00:00Z'),
          status: 'ACTIVE',
        })
        .returning();

      await db.insert(inventoryItems).values({
        playerId: player!.id,
        itemCode: 'paw_san_rice',
        itemCategory: 'CROP',
        quantity: 100,
      });

      const [batch1] = await db
        .insert(productionBatches)
        .values({
          playerId: player!.id,
          playerRegionId: region!.id,
          productionSeasonId: s1!.id,
          itemCode: 'paw_san_rice',
          sourceType: 'CROP_HARVEST',
          producedQty: 40,
          remainingQty: 40,
          producedAt: new Date('2026-03-15T00:00:00Z'),
        })
        .returning();

      const [batch2] = await db
        .insert(productionBatches)
        .values({
          playerId: player!.id,
          playerRegionId: region!.id,
          productionSeasonId: s2!.id,
          itemCode: 'paw_san_rice',
          sourceType: 'CROP_HARVEST',
          producedQty: 60,
          remainingQty: 60,
          producedAt: new Date('2026-04-10T00:00:00Z'),
        })
        .returning();

      await expect(
        consumeProductionBatchesForMarketSale(db, {
          playerId: otherPlayer!.id,
          itemCode: 'paw_san_rice',
          quantity: 10,
          unitPriceGold: 15,
          saleSeasonId: s2!.id,
          idempotencyKey: `other_sale_${suffix}`,
        }),
      ).rejects.toThrow('INSUFFICIENT_INVENTORY');

      const keyA = `conc_sale_a_${suffix}`;
      const keyB = `conc_sale_b_${suffix}`;
      const [resA, resB] = await Promise.allSettled([
        consumeProductionBatchesForMarketSale(db, {
          playerId: player!.id,
          itemCode: 'paw_san_rice',
          quantity: 70,
          unitPriceGold: 15,
          saleSeasonId: s2!.id,
          idempotencyKey: keyA,
        }),
        consumeProductionBatchesForMarketSale(db, {
          playerId: player!.id,
          itemCode: 'paw_san_rice',
          quantity: 70,
          unitPriceGold: 15,
          saleSeasonId: s2!.id,
          idempotencyKey: keyB,
        }),
      ]);

      const wins = [resA, resB].filter((r) => r.status === 'fulfilled');
      const losses = [resA, resB].filter((r) => r.status === 'rejected');
      expect(wins).toHaveLength(1);
      expect(losses).toHaveLength(1);

      const winningResult = wins[0]!.value;
      const winningKey = resA.status === 'fulfilled' ? keyA : keyB;
      expect(winningResult.deduplicated).toBe(false);
      expect(winningResult.totalGold).toBe(1050);
      expect(winningResult.newGoldBalance).toBe(1550);

      const link1 = winningResult.batches.find((b) => b.productionBatchId === batch1!.id);
      const link2 = winningResult.batches.find((b) => b.productionBatchId === batch2!.id);
      expect(link1).toMatchObject({
        quantityConsumed: 40,
        productionSeasonId: s1!.id,
        saleSeasonId: s2!.id,
        isSameSeasonEligible: false,
      });
      expect(link2).toMatchObject({
        quantityConsumed: 30,
        productionSeasonId: s2!.id,
        saleSeasonId: s2!.id,
        isSameSeasonEligible: true,
      });

      const replay = await consumeProductionBatchesForMarketSale(db, {
        playerId: player!.id,
        itemCode: 'paw_san_rice',
        quantity: 70,
        unitPriceGold: 15,
        saleSeasonId: s2!.id,
        idempotencyKey: winningKey,
      });
      expect(replay.deduplicated).toBe(true);
      expect(replay.transactionId).toBe(winningResult.transactionId);

      const [updatedPlayer] = await db.select().from(players).where(eq(players.id, player!.id));
      expect(updatedPlayer?.goldBalance).toBe(1550);

      const [updatedInv] = await db
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.playerId, player!.id));
      expect(updatedInv?.quantity).toBe(30);

      const [updatedB1] = await db
        .select()
        .from(productionBatches)
        .where(eq(productionBatches.id, batch1!.id));
      const [updatedB2] = await db
        .select()
        .from(productionBatches)
        .where(eq(productionBatches.id, batch2!.id));
      expect(updatedB1?.remainingQty).toBe(0);
      expect(updatedB2?.remainingQty).toBe(30);

      const ledgerRows = await db
        .select()
        .from(goldLedger)
        .where(eq(goldLedger.playerId, player!.id));
      expect(ledgerRows).toHaveLength(1);
      expect(ledgerRows[0]?.amount).toBe(1050);

      const outboxRows = await db
        .select()
        .from(transactionalOutbox)
        .where(eq(transactionalOutbox.aggregateId, winningResult.transactionId));
      expect(outboxRows).toHaveLength(1);
      expect(outboxRows[0]?.eventName).toBe('market.sale.completed');
      expect(outboxRows[0]?.payloadJson.sameSeasonEligibleQty).toBe(30);
    });
  });
});
