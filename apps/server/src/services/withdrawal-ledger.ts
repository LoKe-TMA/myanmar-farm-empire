import { eq, sql } from 'drizzle-orm';
import { RELEASABLE_WITHDRAWAL_STATUSES, type WithdrawalStatus } from '@mfe/shared';
import type { Database } from '../db/client.js';
import { financialAuditLogs, players, ucLedger, withdrawalRequests } from '../db/schema.js';

export interface LockWithdrawalInput {
  playerId: string;
  amountUc: string;
  destinationMeta: string;
  idempotencyKey: string;
  actorId: string;
}

export interface ReleaseWithdrawalInput {
  withdrawalId: string;
  targetStatus: 'REJECTED' | 'CANCELLED';
  actorType: 'ADMIN' | 'SYSTEM';
  actorId: string;
  reason: string;
  idempotencyKey: string;
}

export interface CompleteWithdrawalInput {
  withdrawalId: string;
  actorId: string;
  reason: string;
  idempotencyKey: string;
}

/**
 * Atomically locks UC from uc_available -> uc_locked, creates a withdrawal request,
 * appends an immutable uc_ledger row, and writes a financial_audit_logs entry.
 * Idempotent by (player_id, idempotency_key) to prevent duplicate deductions.
 */
export async function lockWithdrawalUc(db: Database, input: LockWithdrawalInput) {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(withdrawalRequests)
      .where(
        sql`${withdrawalRequests.playerId} = ${input.playerId} AND ${withdrawalRequests.idempotencyKey} = ${input.idempotencyKey}`,
      )
      .limit(1);

    if (existing[0]) {
      return { request: existing[0], deduplicated: true as const };
    }

    const lockedPlayerRows = await tx
      .select()
      .from(players)
      .where(eq(players.id, input.playerId))
      .for('update');

    const player = lockedPlayerRows[0];
    if (!player) {
      throw new Error('PLAYER_NOT_FOUND');
    }

    const updatedPlayers = await tx
      .update(players)
      .set({
        ucAvailable: sql`${players.ucAvailable} - ${input.amountUc}::numeric`,
        ucLocked: sql`${players.ucLocked} + ${input.amountUc}::numeric`,
        updatedAt: new Date(),
      })
      .where(
        sql`${players.id} = ${input.playerId} AND ${players.ucAvailable} >= ${input.amountUc}::numeric`,
      )
      .returning();

    const updatedPlayer = updatedPlayers[0];
    if (!updatedPlayer) {
      throw new Error('INSUFFICIENT_UC_AVAILABLE');
    }

    const createdRequests = await tx
      .insert(withdrawalRequests)
      .values({
        playerId: input.playerId,
        amountUc: input.amountUc,
        status: 'PENDING',
        destinationMeta: input.destinationMeta,
        idempotencyKey: input.idempotencyKey,
      })
      .returning();

    const request = createdRequests[0];
    if (!request) {
      throw new Error('WITHDRAWAL_CREATE_FAILED');
    }

    await tx.insert(ucLedger).values({
      playerId: input.playerId,
      entryType: 'WITHDRAWAL_LOCK',
      amount: `-${input.amountUc}`,
      availableAfter: updatedPlayer.ucAvailable,
      lockedAfter: updatedPlayer.ucLocked,
      referenceType: 'withdrawal_request',
      referenceId: request.id,
      idempotencyKey: `lock:${input.idempotencyKey}`,
      createdBy: input.actorId,
    });

    await tx.insert(financialAuditLogs).values({
      actorType: 'SYSTEM',
      actorId: input.actorId,
      action: 'WITHDRAWAL_LOCK',
      targetTable: 'withdrawal_requests',
      targetId: request.id,
      beforeJson: {
        ucAvailable: player.ucAvailable,
        ucLocked: player.ucLocked,
      },
      afterJson: {
        ucAvailable: updatedPlayer.ucAvailable,
        ucLocked: updatedPlayer.ucLocked,
        status: request.status,
      },
      reason: 'Player requested UC withdrawal; funds locked atomically',
    });

    return { request, deduplicated: false as const };
  });
}

/**
 * Atomically rejects or cancels a withdrawal request and releases uc_locked -> uc_available.
 * Guarded by row-level FOR UPDATE lock, releasable status check, and released_at IS NULL
 * to strictly prevent duplicate releases.
 */
export async function releaseWithdrawalUc(db: Database, input: ReleaseWithdrawalInput) {
  return db.transaction(async (tx) => {
    const reqRows = await tx
      .select()
      .from(withdrawalRequests)
      .where(eq(withdrawalRequests.id, input.withdrawalId))
      .for('update');

    const req = reqRows[0];
    if (!req) {
      throw new Error('WITHDRAWAL_NOT_FOUND');
    }

    const currentStatus = req.status as WithdrawalStatus;
    if (req.releasedAt !== null || req.completedAt !== null || !RELEASABLE_WITHDRAWAL_STATUSES.has(currentStatus)) {
      throw new Error(`WITHDRAWAL_NOT_RELEASABLE:${currentStatus}`);
    }

    const playerRows = await tx
      .select()
      .from(players)
      .where(eq(players.id, req.playerId))
      .for('update');

    const player = playerRows[0];
    if (!player) {
      throw new Error('PLAYER_NOT_FOUND');
    }

    const updatedPlayers = await tx
      .update(players)
      .set({
        ucLocked: sql`${players.ucLocked} - ${req.amountUc}::numeric`,
        ucAvailable: sql`${players.ucAvailable} + ${req.amountUc}::numeric`,
        updatedAt: new Date(),
      })
      .where(
        sql`${players.id} = ${req.playerId} AND ${players.ucLocked} >= ${req.amountUc}::numeric`,
      )
      .returning();

    const updatedPlayer = updatedPlayers[0];
    if (!updatedPlayer) {
      throw new Error('INSUFFICIENT_UC_LOCKED');
    }

    const now = new Date();
    const updatedReqs = await tx
      .update(withdrawalRequests)
      .set({
        status: input.targetStatus,
        releasedAt: now,
        reviewedBy: input.actorId,
        reviewReason: input.reason,
        updatedAt: now,
      })
      .where(
        sql`${withdrawalRequests.id} = ${req.id} AND ${withdrawalRequests.releasedAt} IS NULL AND ${withdrawalRequests.completedAt} IS NULL`,
      )
      .returning();

    const updatedReq = updatedReqs[0];
    if (!updatedReq) {
      throw new Error('WITHDRAWAL_ALREADY_FINALIZED');
    }

    await tx.insert(ucLedger).values({
      playerId: req.playerId,
      entryType: 'WITHDRAWAL_RELEASE',
      amount: req.amountUc,
      availableAfter: updatedPlayer.ucAvailable,
      lockedAfter: updatedPlayer.ucLocked,
      referenceType: 'withdrawal_request',
      referenceId: req.id,
      idempotencyKey: `release:${input.idempotencyKey}`,
      createdBy: input.actorId,
    });

    await tx.insert(financialAuditLogs).values({
      actorType: input.actorType,
      actorId: input.actorId,
      action: `WITHDRAWAL_${input.targetStatus}`,
      targetTable: 'withdrawal_requests',
      targetId: req.id,
      beforeJson: {
        status: req.status,
        ucAvailable: player.ucAvailable,
        ucLocked: player.ucLocked,
      },
      afterJson: {
        status: updatedReq.status,
        ucAvailable: updatedPlayer.ucAvailable,
        ucLocked: updatedPlayer.ucLocked,
      },
      reason: input.reason,
    });

    return updatedReq;
  });
}

/**
 * Atomically completes a PROCESSING withdrawal and deducts uc_locked permanently.
 */
export async function completeWithdrawalUc(db: Database, input: CompleteWithdrawalInput) {
  return db.transaction(async (tx) => {
    const reqRows = await tx
      .select()
      .from(withdrawalRequests)
      .where(eq(withdrawalRequests.id, input.withdrawalId))
      .for('update');

    const req = reqRows[0];
    if (!req) {
      throw new Error('WITHDRAWAL_NOT_FOUND');
    }

    if (req.status !== 'PROCESSING' || req.completedAt !== null || req.releasedAt !== null) {
      throw new Error(`WITHDRAWAL_NOT_COMPLETABLE:${req.status}`);
    }

    const playerRows = await tx
      .select()
      .from(players)
      .where(eq(players.id, req.playerId))
      .for('update');

    const player = playerRows[0];
    if (!player) {
      throw new Error('PLAYER_NOT_FOUND');
    }

    const updatedPlayers = await tx
      .update(players)
      .set({
        ucLocked: sql`${players.ucLocked} - ${req.amountUc}::numeric`,
        updatedAt: new Date(),
      })
      .where(
        sql`${players.id} = ${req.playerId} AND ${players.ucLocked} >= ${req.amountUc}::numeric`,
      )
      .returning();

    const updatedPlayer = updatedPlayers[0];
    if (!updatedPlayer) {
      throw new Error('INSUFFICIENT_UC_LOCKED');
    }

    const now = new Date();
    const updatedReqs = await tx
      .update(withdrawalRequests)
      .set({
        status: 'COMPLETED',
        completedAt: now,
        reviewedBy: input.actorId,
        reviewReason: input.reason,
        updatedAt: now,
      })
      .where(
        sql`${withdrawalRequests.id} = ${req.id} AND ${withdrawalRequests.completedAt} IS NULL AND ${withdrawalRequests.releasedAt} IS NULL`,
      )
      .returning();

    const updatedReq = updatedReqs[0];
    if (!updatedReq) {
      throw new Error('WITHDRAWAL_ALREADY_FINALIZED');
    }

    await tx.insert(ucLedger).values({
      playerId: req.playerId,
      entryType: 'WITHDRAWAL_COMPLETE',
      amount: `-${req.amountUc}`,
      availableAfter: updatedPlayer.ucAvailable,
      lockedAfter: updatedPlayer.ucLocked,
      referenceType: 'withdrawal_request',
      referenceId: req.id,
      idempotencyKey: `complete:${input.idempotencyKey}`,
      createdBy: input.actorId,
    });

    await tx.insert(financialAuditLogs).values({
      actorType: 'ADMIN',
      actorId: input.actorId,
      action: 'WITHDRAWAL_COMPLETED',
      targetTable: 'withdrawal_requests',
      targetId: req.id,
      beforeJson: {
        status: req.status,
        ucLocked: player.ucLocked,
      },
      afterJson: {
        status: updatedReq.status,
        ucLocked: updatedPlayer.ucLocked,
      },
      reason: input.reason,
    });

    return updatedReq;
  });
}
