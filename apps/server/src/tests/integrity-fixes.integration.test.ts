import crypto from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type DbHandle } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import {
  farmBuildings,
  farmPlots,
  farmTiles,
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

async function waitForCondition(check: () => Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

describe('Phase 1 Final Integrity Fixes — Real PostgreSQL & Redis Integration Tests', () => {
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

      // Valid PLOT occupancy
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

      // Valid BUILDING occupancy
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

      // Reject non-existent plot UUID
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

      // Reject cross-region occupancy (plot belongs to regionA1, tile is in regionA2)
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

      // Reject cross-player occupancy (building belongs to playerB, tile belongs to playerA)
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

      // Reject same plot occupying a second tile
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

      // Reject incompatible occupancy (EMPTY retaining plotId)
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

      // Reject incompatible occupancy (BUILDING referencing plotId)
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

      // Reject deleting plot while tile still references it (no orphaned occupancy)
      await expect(db.delete(farmPlots).where(eq(farmPlots.id, plotA1!.id))).rejects.toThrow();

      // Clearing tile to EMPTY allows clean entity removal
      await db
        .update(farmTiles)
        .set({ occupancyType: 'EMPTY', plotId: null })
        .where(eq(farmTiles.id, plotTile!.id));
      await expect(db.delete(farmPlots).where(eq(farmPlots.id, plotA1!.id))).resolves.toBeDefined();
    });
  });

  describe('2. Transactional Outbox Processing (PostgreSQL + BullMQ)', () => {
    it('proves concurrent claiming, retry with exponential backoff, failed tracking, idempotency, and crash recovery', async () => {
      const db = dbHandle!.db;
      const runTag = crypto.randomBytes(4).toString('hex');
      const queueName = `mfe-outbox-test-${runTag}`;

      expect(computeExponentialBackoffMs(1, 50, 1000)).toBe(50);
      expect(computeExponentialBackoffMs(2, 50, 1000)).toBe(100);
      expect(computeExponentialBackoffMs(3, 50, 1000)).toBe(200);

      const executionCounts = new Map<string, number>();

      const handler = async (event: { id: string; eventName: string; idempotencyKey: string }) => {
        const count = (executionCounts.get(event.idempotencyKey) ?? 0) + 1;
        executionCounts.set(event.idempotencyKey, count);

        if (event.eventName === 'test.transient_retry' && count < 3) {
          throw new Error(`Transient failure attempt ${count}`);
        }
        if (event.eventName === 'test.permanent_failure') {
          throw new Error('Permanent downstream rejection');
        }
      };

      // Insert 4 normal events, 1 transient-retry event, 1 permanent-failure event, and 1 crashed/stale PROCESSING event
      const concurrentKeys = [0, 1, 2, 3].map((i) => `outbox_conc_${runTag}_${i}`);
      const retryKey = `outbox_retry_${runTag}`;
      const failKey = `outbox_fail_${runTag}`;
      const staleKey = `outbox_stale_${runTag}`;

      const inserted = await db
        .insert(transactionalOutbox)
        .values([
          ...concurrentKeys.map((k, i) => ({
            aggregateType: 'test',
            aggregateId: `agg_${i}`,
            eventName: 'test.concurrent_ok',
            idempotencyKey: k,
            payloadJson: { index: i },
            maxAttempts: 3,
          })),
          {
            aggregateType: 'test',
            aggregateId: 'agg_retry',
            eventName: 'test.transient_retry',
            idempotencyKey: retryKey,
            payloadJson: { retry: true },
            maxAttempts: 4,
          },
          {
            aggregateType: 'test',
            aggregateId: 'agg_fail',
            eventName: 'test.permanent_failure',
            idempotencyKey: failKey,
            payloadJson: { fail: true },
            maxAttempts: 2,
          },
          {
            aggregateType: 'test',
            aggregateId: 'agg_stale',
            eventName: 'test.stale_recovery',
            idempotencyKey: staleKey,
            payloadJson: { recovered: true },
            status: 'PROCESSING',
            lockedBy: 'crashed-worker-old',
            lockedAt: new Date(Date.now() - 60_000),
            maxAttempts: 3,
          },
        ])
        .returning();

      const allIds = inserted.map((r) => r.id);

      const processorA = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `worker-a-${runTag}`,
        baseBackoffMs: 40,
        maxBackoffMs: 200,
        leaseTimeoutMs: 5_000,
        pollIntervalMs: 60,
        handler,
      });

      const processorB = new OutboxProcessor({
        db,
        redisUrl: REDIS_URL,
        queueName,
        workerId: `worker-b-${runTag}`,
        baseBackoffMs: 40,
        maxBackoffMs: 200,
        leaseTimeoutMs: 5_000,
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

        // 1. All 4 concurrent events processed exactly once
        for (const k of concurrentKeys) {
          expect(byKey.get(k)?.status).toBe('PROCESSED');
          expect(executionCounts.get(k)).toBe(1);
        }

        // 2. Transient event retried with exponential backoff and succeeded on 3rd attempt
        const retryRow = byKey.get(retryKey);
        expect(retryRow?.status).toBe('PROCESSED');
        expect(retryRow?.attempts).toBe(3);
        expect(executionCounts.get(retryKey)).toBe(3);

        // 3. Permanent failure tracked as FAILED with failedAt & lastError
        const failRow = byKey.get(failKey);
        expect(failRow?.status).toBe('FAILED');
        expect(failRow?.attempts).toBe(2);
        expect(failRow?.failedAt).not.toBeNull();
        expect(failRow?.lastError).toContain('Permanent downstream rejection');

        // 4. Stale PROCESSING row recovered after simulated restart
        const staleRow = byKey.get(staleKey);
        expect(staleRow?.status).toBe('PROCESSED');
        expect(executionCounts.get(staleKey)).toBe(1);

        // 5. Idempotency check: re-processing an already-processed outbox event does not invoke handler again
        const dupResult = await processorA.processOutboxEvent(byKey.get(concurrentKeys[0]!)!.id);
        expect(dupResult).toBe('DUPLICATE');
        expect(executionCounts.get(concurrentKeys[0]!)).toBe(1);

        const receipts = await db
          .select()
          .from(processedOutboxEvents)
          .where(inArray(processedOutboxEvents.outboxId, allIds));
        expect(receipts).toHaveLength(6); // 4 concurrent + 1 retry + 1 recovered (permanent failure excluded)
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

      // Seed 40 units from Season 1 + 60 units from Season 2 = 100 units total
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

      // Other player cannot consume player's batches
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

      // Concurrent oversell test: two simultaneous sales of 70 units each from 100 available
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

      // Verify FIFO provenance across seasons: 40 from S1 (ineligible for S2) + 30 from S2 (eligible for S2)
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

      // Duplicate replay of winning key must NOT deduct or credit again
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

      // Verify exact DB balances, inventory, batch remaining_qty, gold_ledger, and outbox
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
