import { Queue, Worker, type Job } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { processedOutboxEvents, transactionalOutbox } from '../db/schema.js';

export type OutboxTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface OutboxEventRecord {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventName: string;
  idempotencyKey: string;
  payloadJson: Record<string, unknown>;
  status: string;
  attempts: number;
  maxAttempts: number;
  leaseToken: string;
  lockedBy: string;
}

export interface OutboxHandlerContext {
  /** Returns false if lease renewal detected that this worker lost ownership. */
  isLeaseValid: () => boolean;
}

export type ExternalOutboxHandler = (
  event: OutboxEventRecord,
  context: OutboxHandlerContext,
) => Promise<void>;

export type TransactionalOutboxHandler = (
  event: OutboxEventRecord,
  tx: OutboxTransaction,
) => Promise<void>;

export type OutboxProcessOutcome =
  | 'PROCESSED'
  | 'DUPLICATE'
  | 'STALE_OWNER'
  | 'RETRY_SCHEDULED'
  | 'FAILED';

export interface OutboxJobPayload {
  outboxId: string;
  leaseToken: string;
  claimedBy: string;
}

export interface OutboxProcessorOptions {
  db: Database;
  redisUrl: string;
  queueName?: string;
  workerId: string;
  consumerName?: string;
  batchSize?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  leaseTimeoutMs?: number;
  leaseRenewalIntervalMs?: number;
  enableLeaseRenewal?: boolean;
  pollIntervalMs?: number;
  /**
   * Optional custom enqueue hook (defaults to BullMQ queue.add).
   * Useful for fault injection testing when PostgreSQL claim succeeds but Redis enqueue fails.
   */
  enqueueOverride?: (event: OutboxEventRecord) => Promise<void>;
  /**
   * External side-effect handler (at-least-once delivery; downstream MUST deduplicate via event.idempotencyKey).
   */
  handler?: ExternalOutboxHandler;
  /**
   * Transactional DB side-effect handler executed inside the SAME PostgreSQL transaction
   * as the fenced status update and processed_outbox_events receipt (transactional idempotency).
   */
  transactionalHandler?: TransactionalOutboxHandler;
}

export function computeExponentialBackoffMs(
  attempt: number,
  baseBackoffMs: number,
  maxBackoffMs: number,
): number {
  const exponent = Math.max(attempt - 1, 0);
  return Math.min(baseBackoffMs * 2 ** exponent, maxBackoffMs);
}

/**
 * PostgreSQL-backed Transactional Outbox Processor with BullMQ execution, lease fencing,
 * lease renewal, bounded retries across crashes/expiries, and safe Redis enqueue recovery.
 *
 * Delivery Guarantees:
 * - Database side effects executed in `transactionalHandler(event, tx)` are transactionally
 *   idempotent: the business write, receipt insert, and fenced status update commit atomically,
 *   rolling back completely if a stale worker lost its lease.
 * - External side effects executed in `handler(event)` are at-least-once: external consumers
 *   MUST enforce idempotency using `event.idempotencyKey`.
 */
export class OutboxProcessor {
  private readonly db: Database;
  private readonly queue: Queue<OutboxJobPayload>;
  private readonly worker: Worker<OutboxJobPayload>;
  private readonly workerId: string;
  private readonly consumerName: string;
  private readonly batchSize: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly leaseTimeoutMs: number;
  private readonly leaseRenewalIntervalMs: number;
  private readonly enableLeaseRenewal: boolean;
  private readonly pollIntervalMs: number;
  private readonly enqueueOverride?: (event: OutboxEventRecord) => Promise<void>;
  private readonly handler?: ExternalOutboxHandler;
  private readonly transactionalHandler?: TransactionalOutboxHandler;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(options: OutboxProcessorOptions) {
    if (!options.handler && !options.transactionalHandler) {
      throw new Error('OutboxProcessor requires handler and/or transactionalHandler.');
    }

    this.db = options.db;
    this.workerId = options.workerId;
    this.consumerName = options.consumerName ?? 'default-outbox-consumer';
    this.batchSize = options.batchSize ?? 25;
    this.baseBackoffMs = options.baseBackoffMs ?? 100;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? 30_000;
    this.leaseRenewalIntervalMs =
      options.leaseRenewalIntervalMs ?? Math.max(Math.floor(this.leaseTimeoutMs / 3), 25);
    this.enableLeaseRenewal = options.enableLeaseRenewal ?? true;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.enqueueOverride = options.enqueueOverride;
    this.handler = options.handler;
    this.transactionalHandler = options.transactionalHandler;

    const queueName = options.queueName ?? 'mfe-transactional-outbox';
    const connection = {
      url: options.redisUrl,
      maxRetriesPerRequest: null,
    };

    this.queue = new Queue<OutboxJobPayload>(queueName, { connection });
    this.worker = new Worker<OutboxJobPayload>(
      queueName,
      async (job: Job<OutboxJobPayload>) => {
        await this.processOutboxEvent(
          job.data.outboxId,
          job.data.leaseToken,
          job.data.claimedBy,
        );
      },
      {
        connection,
        concurrency: 5,
      },
    );
  }

  /**
   * Reclaims expired PROCESSING leases (e.g., after worker crash or stall).
   * Enforces bounded retries: rows that have already reached `max_attempts` transition
   * directly to terminal `FAILED`; rows with remaining attempts return to `PENDING`.
   */
  async reclaimStaleLocks(leaseTimeoutMs = this.leaseTimeoutMs): Promise<{
    requeued: number;
    failed: number;
  }> {
    const cutoff = new Date(Date.now() - leaseTimeoutMs);

    const failedRows = await this.db
      .update(transactionalOutbox)
      .set({
        status: 'FAILED',
        failedAt: new Date(),
        lockedBy: null,
        lockedAt: null,
        leaseToken: null,
        lastError: 'Lease expired and max_attempts reached',
      })
      .where(
        sql`${transactionalOutbox.status} = 'PROCESSING'
          AND ${transactionalOutbox.lockedAt} < ${cutoff}
          AND ${transactionalOutbox.attempts} >= ${transactionalOutbox.maxAttempts}`,
      )
      .returning({ id: transactionalOutbox.id });

    const requeuedRows = await this.db
      .update(transactionalOutbox)
      .set({
        status: 'PENDING',
        lockedBy: null,
        lockedAt: null,
        leaseToken: null,
        nextAttemptAt: new Date(),
        lastError: 'Lease expired; reclaimed for retry',
      })
      .where(
        sql`${transactionalOutbox.status} = 'PROCESSING'
          AND ${transactionalOutbox.lockedAt} < ${cutoff}
          AND ${transactionalOutbox.attempts} < ${transactionalOutbox.maxAttempts}`,
      )
      .returning({ id: transactionalOutbox.id });

    return {
      requeued: requeuedRows.length,
      failed: failedRows.length,
    };
  }

  /**
   * Atomically claims up to `limit` due PENDING rows via FOR UPDATE SKIP LOCKED,
   * issuing a unique `lease_token` fencing UUID and incrementing `attempts` up front
   * so total attempts (including crashes/lease expiries) are strictly bounded.
   */
  async claimPendingBatch(limit = this.batchSize): Promise<OutboxEventRecord[]> {
    return this.db.transaction(async (tx) => {
      const result = await tx.execute(sql`
        WITH due AS (
          SELECT id
          FROM transactional_outbox
          WHERE status = 'PENDING'
            AND next_attempt_at <= NOW()
            AND attempts < max_attempts
          ORDER BY next_attempt_at ASC, created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${limit}
        )
        UPDATE transactional_outbox AS o
        SET
          status = 'PROCESSING',
          attempts = o.attempts + 1,
          locked_by = ${this.workerId},
          locked_at = NOW(),
          lease_token = gen_random_uuid()
        FROM due
        WHERE o.id = due.id
        RETURNING
          o.id,
          o.aggregate_type,
          o.aggregate_id,
          o.event_name,
          o.idempotency_key,
          o.payload_json,
          o.status,
          o.attempts,
          o.max_attempts,
          o.lease_token,
          o.locked_by
      `);

      return result.rows.map((row) => ({
        id: String(row.id),
        aggregateType: String(row.aggregate_type),
        aggregateId: String(row.aggregate_id),
        eventName: String(row.event_name),
        idempotencyKey: String(row.idempotency_key),
        payloadJson: (row.payload_json ?? {}) as Record<string, unknown>,
        status: String(row.status),
        attempts: Number(row.attempts),
        maxAttempts: Number(row.max_attempts),
        leaseToken: String(row.lease_token),
        lockedBy: String(row.locked_by),
      }));
    });
  }

  /**
   * Renews `locked_at` only if this worker still holds the active `lease_token`.
   */
  async renewLease(outboxId: string, leaseToken: string, ownerId: string): Promise<boolean> {
    const updated = await this.db
      .update(transactionalOutbox)
      .set({ lockedAt: new Date() })
      .where(
        sql`${transactionalOutbox.id} = ${outboxId}
          AND ${transactionalOutbox.status} = 'PROCESSING'
          AND ${transactionalOutbox.lockedBy} = ${ownerId}
          AND ${transactionalOutbox.leaseToken} = ${leaseToken}::uuid`,
      )
      .returning({ id: transactionalOutbox.id });
    return updated.length === 1;
  }

  /**
   * Releases a claimed row back to PENDING (or FAILED if attempts exhausted) when Redis
   * enqueue fails after PostgreSQL already committed the claim.
   */
  private async releaseFailedEnqueue(event: OutboxEventRecord, errorMessage: string): Promise<void> {
    if (event.attempts >= event.maxAttempts) {
      await this.db
        .update(transactionalOutbox)
        .set({
          status: 'FAILED',
          failedAt: new Date(),
          lockedBy: null,
          lockedAt: null,
          leaseToken: null,
          lastError: `Enqueue failed (max attempts reached): ${errorMessage}`,
        })
        .where(
          sql`${transactionalOutbox.id} = ${event.id}
            AND ${transactionalOutbox.status} = 'PROCESSING'
            AND ${transactionalOutbox.lockedBy} = ${event.lockedBy}
            AND ${transactionalOutbox.leaseToken} = ${event.leaseToken}::uuid`,
        );
      return;
    }

    const backoffMs = computeExponentialBackoffMs(
      event.attempts,
      this.baseBackoffMs,
      this.maxBackoffMs,
    );
    await this.db
      .update(transactionalOutbox)
      .set({
        status: 'PENDING',
        nextAttemptAt: new Date(Date.now() + backoffMs),
        lockedBy: null,
        lockedAt: null,
        leaseToken: null,
        lastError: `Enqueue failed: ${errorMessage}`,
      })
      .where(
        sql`${transactionalOutbox.id} = ${event.id}
          AND ${transactionalOutbox.status} = 'PROCESSING'
          AND ${transactionalOutbox.lockedBy} = ${event.lockedBy}
          AND ${transactionalOutbox.leaseToken} = ${event.leaseToken}::uuid`,
      );
  }

  /**
   * Runs one full poll cycle: reclaim stale leases -> claim due rows -> enqueue to BullMQ.
   * If Redis enqueue fails after claim commit, immediately releases the claim back to PENDING
   * so events are never permanently stranded in PROCESSING.
   */
  async pollOnce(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    try {
      await this.reclaimStaleLocks();
      const claimed = await this.claimPendingBatch();
      let enqueued = 0;

      for (const row of claimed) {
        try {
          if (this.enqueueOverride) {
            await this.enqueueOverride(row);
          } else {
            await this.queue.add(
              row.eventName,
              {
                outboxId: row.id,
                leaseToken: row.leaseToken,
                claimedBy: row.lockedBy,
              },
              {
                jobId: `${row.id}-lease-${row.leaseToken}`,
                removeOnComplete: true,
                removeOnFail: 100,
              },
            );
          }
          enqueued += 1;
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          await this.releaseFailedEnqueue(row, message);
        }
      }
      return enqueued;
    } finally {
      this.polling = false;
    }
  }

  /**
   * Processes a claimed outbox event with strict lease/fencing verification:
   * - Rejects duplicate or stale BullMQ deliveries before invoking handlers.
   * - Optionally renews lease while long-running handlers execute.
   * - Commits transactional DB side effects, receipt insert, and fenced status update atomically.
   * - If ownership was lost before completion, rolls back DB side effects and returns STALE_OWNER.
   */
  async processOutboxEvent(
    outboxId: string,
    expectedLeaseToken: string,
    expectedOwnerId: string,
  ): Promise<OutboxProcessOutcome> {
    const rows = await this.db
      .select()
      .from(transactionalOutbox)
      .where(eq(transactionalOutbox.id, outboxId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return 'DUPLICATE';
    }

    if (row.status === 'PROCESSED') {
      return 'DUPLICATE';
    }

    // Strict ownership & fencing check before executing any handler
    if (
      row.status !== 'PROCESSING' ||
      row.lockedBy !== expectedOwnerId ||
      row.leaseToken !== expectedLeaseToken
    ) {
      return 'STALE_OWNER';
    }

    // Fast-path check for an existing receipt (handles crash right after receipt in external flows)
    const existingReceipt = await this.db
      .select({ outboxId: processedOutboxEvents.outboxId })
      .from(processedOutboxEvents)
      .where(eq(processedOutboxEvents.idempotencyKey, row.idempotencyKey))
      .limit(1);

    if (existingReceipt[0]) {
      const updated = await this.db
        .update(transactionalOutbox)
        .set({
          status: 'PROCESSED',
          processedAt: new Date(),
          lockedBy: null,
          lockedAt: null,
          leaseToken: null,
        })
        .where(
          sql`${transactionalOutbox.id} = ${row.id}
            AND ${transactionalOutbox.status} = 'PROCESSING'
            AND ${transactionalOutbox.lockedBy} = ${expectedOwnerId}
            AND ${transactionalOutbox.leaseToken} = ${expectedLeaseToken}::uuid`,
        )
        .returning({ id: transactionalOutbox.id });
      return updated.length === 1 ? 'DUPLICATE' : 'STALE_OWNER';
    }

    const eventRecord: OutboxEventRecord = {
      id: row.id,
      aggregateType: row.aggregateType,
      aggregateId: row.aggregateId,
      eventName: row.eventName,
      idempotencyKey: row.idempotencyKey,
      payloadJson: row.payloadJson,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.maxAttempts,
      leaseToken: expectedLeaseToken,
      lockedBy: expectedOwnerId,
    };

    let leaseStillValid = true;
    let renewalTimer: ReturnType<typeof setInterval> | null = null;
    if (this.enableLeaseRenewal) {
      renewalTimer = setInterval(() => {
        void this.renewLease(row.id, expectedLeaseToken, expectedOwnerId)
          .then((ok) => {
            if (!ok) leaseStillValid = false;
          })
          .catch(() => {
            leaseStillValid = false;
          });
      }, this.leaseRenewalIntervalMs);
    }

    try {
      if (this.handler) {
        await this.handler(eventRecord, {
          isLeaseValid: () => leaseStillValid,
        });
      }

      const commitOutcome = await this.db.transaction(async (tx) => {
        // 1. Fenced status update FIRST — locks the outbox row and verifies ownership atomically
        const fenced = await tx
          .update(transactionalOutbox)
          .set({
            status: 'PROCESSED',
            processedAt: new Date(),
            lockedBy: null,
            lockedAt: null,
            leaseToken: null,
            lastError: null,
          })
          .where(
            sql`${transactionalOutbox.id} = ${row.id}
              AND ${transactionalOutbox.status} = 'PROCESSING'
              AND ${transactionalOutbox.lockedBy} = ${expectedOwnerId}
              AND ${transactionalOutbox.leaseToken} = ${expectedLeaseToken}::uuid`,
          )
          .returning({ id: transactionalOutbox.id });

        if (fenced.length === 0) {
          throw new Error('OUTBOX_OWNERSHIP_LOST');
        }

        // 2. Insert unique idempotency receipt; conflicts guarantee zero duplicate transactional effects
        const receiptInserted = await tx
          .insert(processedOutboxEvents)
          .values({
            outboxId: row.id,
            idempotencyKey: row.idempotencyKey,
            consumerName: this.consumerName,
          })
          .onConflictDoNothing()
          .returning({ outboxId: processedOutboxEvents.outboxId });

        if (receiptInserted.length === 0) {
          return 'DUPLICATE' as const;
        }

        // 3. Execute DB-side effects inside the SAME transaction as the fenced completion + receipt
        if (this.transactionalHandler) {
          await this.transactionalHandler(eventRecord, tx);
        }

        return 'PROCESSED' as const;
      });

      return commitOutcome;
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'OUTBOX_OWNERSHIP_LOST') {
        return 'STALE_OWNER';
      }

      const errorMessage = err instanceof Error ? err.message : String(err);

      if (row.attempts >= row.maxAttempts) {
        const fencedFail = await this.db
          .update(transactionalOutbox)
          .set({
            status: 'FAILED',
            failedAt: new Date(),
            lockedBy: null,
            lockedAt: null,
            leaseToken: null,
            lastError: errorMessage,
          })
          .where(
            sql`${transactionalOutbox.id} = ${row.id}
              AND ${transactionalOutbox.status} = 'PROCESSING'
              AND ${transactionalOutbox.lockedBy} = ${expectedOwnerId}
              AND ${transactionalOutbox.leaseToken} = ${expectedLeaseToken}::uuid`,
          )
          .returning({ id: transactionalOutbox.id });

        return fencedFail.length === 1 ? 'FAILED' : 'STALE_OWNER';
      }

      const backoffMs = computeExponentialBackoffMs(
        row.attempts,
        this.baseBackoffMs,
        this.maxBackoffMs,
      );
      const nextAttemptAt = new Date(Date.now() + backoffMs);

      const fencedRetry = await this.db
        .update(transactionalOutbox)
        .set({
          status: 'PENDING',
          nextAttemptAt,
          lockedBy: null,
          lockedAt: null,
          leaseToken: null,
          lastError: errorMessage,
        })
        .where(
          sql`${transactionalOutbox.id} = ${row.id}
            AND ${transactionalOutbox.status} = 'PROCESSING'
            AND ${transactionalOutbox.lockedBy} = ${expectedOwnerId}
            AND ${transactionalOutbox.leaseToken} = ${expectedLeaseToken}::uuid`,
        )
        .returning({ id: transactionalOutbox.id });

      return fencedRetry.length === 1 ? 'RETRY_SCHEDULED' : 'STALE_OWNER';
    } finally {
      if (renewalTimer) {
        clearInterval(renewalTimer);
      }
    }
  }

  start(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
  }

  async waitUntilReady(): Promise<void> {
    await this.worker.waitUntilReady();
  }

  async close(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await this.worker.close();
    await this.queue.close();
  }
}
