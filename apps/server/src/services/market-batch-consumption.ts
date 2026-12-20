import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  goldLedger,
  inventoryItems,
  marketTransactionBatches,
  marketTransactions,
  players,
  productionBatches,
  transactionalOutbox,
} from '../db/schema.js';

export interface ConsumeProductionBatchesInput {
  playerId: string;
  itemCode: string;
  quantity: number;
  unitPriceGold: number;
  saleSeasonId: string | null;
  priceEventId?: string | null;
  idempotencyKey: string;
}

export interface ConsumedBatchLink {
  productionBatchId: string;
  productionSeasonId: string | null;
  saleSeasonId: string | null;
  quantityConsumed: number;
  isSameSeasonEligible: boolean;
}

export interface ConsumeProductionBatchesResult {
  deduplicated: boolean;
  transactionId: string;
  totalGold: number;
  newGoldBalance: number;
  batches: ConsumedBatchLink[];
}

/**
 * Atomically consumes player-owned production batches in FIFO order during a Server Market sale:
 * - Deduplicates via (player_id, idempotency_key) to prevent duplicate market sales.
 * - Locks player, inventory_items, and eligible production_batches rows with FOR UPDATE.
 * - Prevents overselling beyond batch remaining_qty or inventory quantity under concurrency.
 * - Credits Gold and appends gold_ledger + transactional_outbox in the same transaction.
 * - Preserves production_season_id vs. sale_season_id provenance on every consumed batch.
 */
export async function consumeProductionBatchesForMarketSale(
  db: Database,
  input: ConsumeProductionBatchesInput,
): Promise<ConsumeProductionBatchesResult> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('INVALID_SALE_QUANTITY');
  }
  if (!Number.isInteger(input.unitPriceGold) || input.unitPriceGold < 0) {
    throw new Error('INVALID_UNIT_PRICE');
  }

  return db.transaction(async (tx) => {
    // 1. Lock player row first (consistent lock ordering to prevent deadlocks)
    const lockedPlayers = await tx
      .select()
      .from(players)
      .where(eq(players.id, input.playerId))
      .for('update');

    const player = lockedPlayers[0];
    if (!player) {
      throw new Error('PLAYER_NOT_FOUND');
    }

    // 2. Idempotency check (prevent duplicate market sales)
    const existingTxRows = await tx
      .select()
      .from(marketTransactions)
      .where(
        and(
          eq(marketTransactions.playerId, input.playerId),
          eq(marketTransactions.idempotencyKey, input.idempotencyKey),
        ),
      )
      .limit(1);

    const existingTx = existingTxRows[0];
    if (existingTx) {
      const existingLinks = await tx
        .select()
        .from(marketTransactionBatches)
        .where(eq(marketTransactionBatches.marketTransactionId, existingTx.id));

      return {
        deduplicated: true,
        transactionId: existingTx.id,
        totalGold: existingTx.totalGold,
        newGoldBalance: player.goldBalance,
        batches: existingLinks.map((link) => ({
          productionBatchId: link.productionBatchId,
          productionSeasonId: link.productionSeasonId,
          saleSeasonId: link.saleSeasonId,
          quantityConsumed: link.quantityConsumed,
          isSameSeasonEligible: link.isSameSeasonEligible,
        })),
      };
    }

    // 3. Lock inventory item row and verify sufficient inventory
    const lockedInventory = await tx
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.playerId, input.playerId),
          eq(inventoryItems.itemCode, input.itemCode),
        ),
      )
      .for('update');

    const inventoryRow = lockedInventory[0];
    if (!inventoryRow || inventoryRow.quantity < input.quantity) {
      throw new Error('INSUFFICIENT_INVENTORY');
    }

    // 4. Lock eligible player-owned production batches in deterministic FIFO order
    const lockedBatches = await tx
      .select()
      .from(productionBatches)
      .where(
        and(
          eq(productionBatches.playerId, input.playerId),
          eq(productionBatches.itemCode, input.itemCode),
          gt(productionBatches.remainingQty, 0),
        ),
      )
      .orderBy(asc(productionBatches.producedAt), asc(productionBatches.id))
      .for('update');

    const totalAvailableInBatches = lockedBatches.reduce((sum, b) => sum + b.remainingQty, 0);
    if (totalAvailableInBatches < input.quantity) {
      throw new Error('INSUFFICIENT_PROVENANCED_STOCK');
    }

    // 5. Create market transaction record
    const totalGold = input.quantity * input.unitPriceGold;
    const insertedTx = await tx
      .insert(marketTransactions)
      .values({
        playerId: input.playerId,
        saleSeasonId: input.saleSeasonId,
        txType: 'SELL_PRODUCT',
        itemCode: input.itemCode,
        quantity: input.quantity,
        unitPriceGold: input.unitPriceGold,
        totalGold,
        priceEventId: input.priceEventId ?? null,
        idempotencyKey: input.idempotencyKey,
      })
      .returning();

    const marketTx = insertedTx[0];
    if (!marketTx) {
      throw new Error('MARKET_TX_CREATE_FAILED');
    }

    // 6. Consume batches FIFO and record provenance links
    let remainingToConsume = input.quantity;
    const consumedLinks: ConsumedBatchLink[] = [];

    for (const batch of lockedBatches) {
      if (remainingToConsume <= 0) break;
      const takeQty = Math.min(batch.remainingQty, remainingToConsume);

      await tx
        .update(productionBatches)
        .set({
          remainingQty: sql`${productionBatches.remainingQty} - ${takeQty}`,
        })
        .where(eq(productionBatches.id, batch.id));

      const insertedLinks = await tx
        .insert(marketTransactionBatches)
        .values({
          marketTransactionId: marketTx.id,
          productionBatchId: batch.id,
          productionSeasonId: batch.productionSeasonId,
          saleSeasonId: input.saleSeasonId,
          quantityConsumed: takeQty,
        })
        .returning();

      const link = insertedLinks[0];
      if (!link) {
        throw new Error('PROVENANCE_LINK_FAILED');
      }

      consumedLinks.push({
        productionBatchId: link.productionBatchId,
        productionSeasonId: link.productionSeasonId,
        saleSeasonId: link.saleSeasonId,
        quantityConsumed: link.quantityConsumed,
        isSameSeasonEligible: link.isSameSeasonEligible,
      });

      remainingToConsume -= takeQty;
    }

    // 7. Deduct inventory atomically
    await tx
      .update(inventoryItems)
      .set({
        quantity: sql`${inventoryItems.quantity} - ${input.quantity}`,
        updatedAt: new Date(),
      })
      .where(eq(inventoryItems.id, inventoryRow.id));

    // 8. Credit Gold and append gold_ledger atomically
    const updatedPlayers = await tx
      .update(players)
      .set({
        goldBalance: sql`${players.goldBalance} + ${totalGold}`,
        updatedAt: new Date(),
      })
      .where(eq(players.id, input.playerId))
      .returning();

    const updatedPlayer = updatedPlayers[0];
    if (!updatedPlayer) {
      throw new Error('PLAYER_GOLD_CREDIT_FAILED');
    }

    await tx.insert(goldLedger).values({
      playerId: input.playerId,
      entryType: 'MARKET_SALE',
      amount: totalGold,
      balanceAfter: updatedPlayer.goldBalance,
      referenceType: 'market_transaction',
      referenceId: marketTx.id,
      idempotencyKey: `gold:market_sale:${input.idempotencyKey}`,
    });

    // 9. Emit transactional outbox event in the same PostgreSQL transaction
    await tx.insert(transactionalOutbox).values({
      aggregateType: 'market_transaction',
      aggregateId: marketTx.id,
      eventName: 'market.sale.completed',
      idempotencyKey: `outbox:market_sale:${marketTx.id}`,
      payloadJson: {
        marketTransactionId: marketTx.id,
        playerId: input.playerId,
        itemCode: input.itemCode,
        quantity: input.quantity,
        totalGold,
        saleSeasonId: input.saleSeasonId,
        sameSeasonEligibleQty: consumedLinks
          .filter((l) => l.isSameSeasonEligible)
          .reduce((sum, l) => sum + l.quantityConsumed, 0),
      },
    });

    return {
      deduplicated: false,
      transactionId: marketTx.id,
      totalGold,
      newGoldBalance: updatedPlayer.goldBalance,
      batches: consumedLinks,
    };
  });
}
