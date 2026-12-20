import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export interface RedisHandle {
  client: Redis;
  outboxQueue: Queue;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createRedisHandle(redisUrl: string): RedisHandle {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const outboxQueue = new Queue('mfe-transactional-outbox', {
    connection: {
      url: redisUrl,
      maxRetriesPerRequest: null,
    },
  });

  return {
    client,
    outboxQueue,
    async ping() {
      try {
        const pong = await client.ping();
        return pong === 'PONG';
      } catch {
        return false;
      }
    },
    async close() {
      await outboxQueue.close();
      await client.quit();
    },
  };
}
