import { Queue, Worker, type Job } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { processedOutboxEvents, transactionalOutbox } from '../db/schema.js';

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
}

export type OutboxEventHandler = (event: OutboxEventRecord) => Promise<void>;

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
  pollIntervalMs?: number;
  handler: OutboxEventHandler;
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
 * PostgreSQL-backed Transactional Outbox Processor with BullMQ execution:
 * - Claims eligible PENDING rows safely via FOR UPDATE SKIP LOCKED.
 * - Reclaims stale PROCESSING leases after crashes/restarts.
 * - Dispatches claimed rows to BullMQ for async execution.
 * - Enforces idempotent execution via processed_outbox_events.
 * - Applies exponential backoff on transient failures and tracks terminal FAILED rows.
 */
export class OutboxProcessor {
  private readonly db: Database;
  private readonly queue: Queue<{ outboxId: string }>;
  private readonly worker: Worker<{ outboxId: string }>;
  private readonly workerId: string;
  private readonly consumerName: string;
  private readonly batchSize: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly leaseTimeoutMs: number;
  private readonly pollIntervalMs: number;
  private readonly handler: OutboxEventHandler;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  constructor(options: OutboxProcessorOptions) {
    this.db = options.db;
    this.workerId = options.workerId;
    this.consumerName = options.consumerName ?? 'default-outbox-consumer';
    this.batchSize = options.batchSize ?? 25;
    this.baseBackoffMs = options.baseBackoffMs ?? 100;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? 30_000;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.handler = options.handler;

    const queueName = options.queueName ?? 'mfe-transactional-outbox';
    const connection = {
      url: options.redisUrl,
      maxRetriesPerRequest: null,
    };

    this.queue = new Queue<{ outboxId: string }>(queueName, { connection });
    this.worker = new Worker<{ outboxId: string }>(
      queueName,
      async (job: Job<{ outboxId: string }>) => {
        await this.processOutboxEvent(job.data.outboxId);
      },
      {
        connection,
        concurrency: 5,
      },
    );
  }

  /**
   * Resets PROCESSING rows whose lease has expired (e.g., after a worker crash/restart)
   * back to PENDING so another processor instance can safely recover them.
   */
  async reclaimStaleLocks(leaseTimeoutMs = this.leaseTimeoutMs): Promise<number> {
    const cutoff = new Date(Date.now() - leaseTimeoutMs);
    const reclaimed = await this.db
      .update(transactionalOutbox)
      .set({
        status: 'PENDING',
        lockedBy: null,
        lockedAt: null,
        nextAttemptAt: new Date(),
      })
      .where(
        sql`${transactionalOutbox.status} = 'PROCESSING' AND ${transactionalOutbox.lockedAt} < ${cutoff}`,
      )
      .returning({ id: transactionalOutbox.id });
    return reclaimed.length;
  }

  /**
   * Atomically claims up to batchSize due PENDING outbox rows using FOR UPDATE SKIP LOCKED.
   */
  async claimPendingBatch(limit = this.batchSize): Promise<OutboxEventRecord[]> {
    return this.db.transaction(async (tx) => {
      const result = await tx.execute(sql`
        WITH due AS (
          SELECT id
          FROM transactional_outbox
          WHERE status = 'PENDING'
            AND next_attempt_at <= NOW()
          ORDER BY next_attempt_at ASC, created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${limit}
        )
        UPDATE transactional_outbox AS o
        SET
          status = 'PROCESSING',
          locked_by = ${this.workerId},
          locked_at = NOW()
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
          o.max_attempts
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
      }));
    });
  }

  /**
   * Runs one full poll cycle: reclaim stale locks -> claim due rows -> enqueue to BullMQ.
   */
  async pollOnce(): Promise<number> {
    if (this.polling) return 0;
    this.polling = true;
    try {
      await this.reclaimStaleLocks();
      const claimed = await this.claimPendingBatch();
      for (const row of claimed) {
        await this.queue.add(
          row.eventName,
          { outboxId: row.id },
          {
            jobId: `${row.id}-attempt-${row.attempts + 1}`,
            removeOnComplete: true,
            removeOnFail: 100,
          },
        );
      }
      return claimed.length;
    } finally {
      this.polling = false;
    }
  }

  /**
   * Processes a single claimed outbox event idempotently, recording exponential backoff
   * on transient errors or transitioning to terminal FAILED once maxAttempts is reached.
   */
  async processOutboxEvent(outboxId: string): Promise<'PROCESSED' | 'DUPLICATE' | 'RETRY_SCHEDULED' | 'FAILED'> {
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

    // Check idempotency receipt ledger before executing business side effects
    const existingReceipt = await this.db
      .select({ outboxId: processedOutboxEvents.outboxId })
      .from(processedOutboxEvents)
      .where(eq(processedOutboxEvents.idempotencyKey, row.idempotencyKey))
      .limit(1);

    if (existingReceipt[0]) {
      await this.db
        .update(transactionalOutbox)
        .set({
          status: 'PROCESSED',
          processedAt: new Date(),
          lockedBy: null,
          lockedAt: null,
        })
        .where(eq(transactionalOutbox.id, row.id));
      return 'DUPLICATE';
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
    };

    try {
      await this.handler(eventRecord);

      await this.db.transaction(async (tx) => {
        await tx
          .insert(processedOutboxEvents)
          .values({
            outboxId: row.id,
            idempotencyKey: row.idempotencyKey,
            consumerName: this.consumerName,
          })
          .onConflictDoNothing();

        await tx
          .update(transactionalOutbox)
          .set({
            status: 'PROCESSED',
            attempts: row.attempts + 1,
            processedAt: new Date(),
            lockedBy: null,
            lockedAt: null,
            lastError: null,
          })
          .where(eq(transactionalOutbox.id, row.id));
      });

      return 'PROCESSED';
    } catch (err: unknown) {
      const nextAttemptCount = row.attempts + 1;
      const errorMessage = err instanceof Error ? err.message : String(err);

      if (nextAttemptCount >= row.maxAttempts) {
        await this.db
          .update(transactionalOutbox)
          .set({
            status: 'FAILED',
            attempts: nextAttemptCount,
            failedAt: new Date(),
            lockedBy: null,
            lockedAt: null,
            lastError: errorMessage,
          })
          .where(eq(transactionalOutbox.id, row.id));
        return 'FAILED';
      }

      const backoffMs = computeExponentialBackoffMs(
        nextAttemptCount,
        this.baseBackoffMs,
        this.maxBackoffMs,
      );
      const nextAttemptAt = new Date(Date.now() + backoffMs);

      await this.db
        .update(transactionalOutbox)
        .set({
          status: 'PENDING',
          attempts: nextAttemptCount,
          nextAttemptAt,
          lockedBy: null,
          lockedAt: null,
          lastError: errorMessage,
        })
        .where(eq(transactionalOutbox.id, row.id));
      return 'RETRY_SCHEDULED';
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
