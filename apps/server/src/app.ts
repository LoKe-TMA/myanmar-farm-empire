import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { DevAuthAdapter, type AuthAdapter } from './auth/auth-adapter.js';
import type { ServerEnv } from './config/env.js';
import { createDatabase, type DbHandle } from './db/client.js';
import { createRedisHandle, type RedisHandle } from './queue/redis.js';
import { registerFarmRoutes } from './routes/farm-routes.js';

export interface ServerContext {
  app: FastifyInstance;
  dbHandle: DbHandle;
  redisHandle: RedisHandle;
  authAdapter: AuthAdapter;
  close: () => Promise<void>;
}

export async function buildServer(env: ServerEnv): Promise<ServerContext> {
  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });

  const dbHandle = createDatabase(env.DATABASE_URL);
  const redisHandle = createRedisHandle(env.REDIS_URL);

  if (env.AUTH_PROVIDER === 'telegram') {
    throw new Error('TelegramAuthAdapter is scheduled for Phase 9 and not enabled in Phase 2.');
  }

  const authAdapter: AuthAdapter = new DevAuthAdapter(dbHandle.db, env.NODE_ENV);

  app.get('/health', async () => ({
    status: 'ok',
    service: 'myanmar-farm-empire-server',
    timestamp: new Date().toISOString(),
  }));

  app.get('/ready', async (_request, reply) => {
    const [pgOk, redisOk] = await Promise.all([dbHandle.ping(), redisHandle.ping()]);
    const ready = pgOk && redisOk;
    reply.code(ready ? 200 : 503);
    return {
      status: ready ? 'ready' : 'not_ready',
      checks: {
        postgres: pgOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
      },
      timestamp: new Date().toISOString(),
    };
  });

  app.post('/api/v1/auth/dev/login', async (request, reply) => {
    try {
      const session = await authAdapter.authenticate(request.body);
      return reply.code(200).send(session);
    } catch (err: unknown) {
      if (err instanceof ZodError) {
        return reply.code(400).send({
          error: 'VALIDATION_ERROR',
          details: err.flatten(),
        });
      }
      throw err;
    }
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    const token = header.slice('Bearer '.length).trim();
    const session = await authAdapter.verifySessionToken(token);
    if (!session) {
      return reply.code(401).send({ error: 'INVALID_SESSION' });
    }
    return reply.code(200).send(session);
  });

  registerFarmRoutes(app, dbHandle.db, authAdapter);

  return {
    app,
    dbHandle,
    redisHandle,
    authAdapter,
    async close() {
      await app.close();
      await redisHandle.close();
      await dbHandle.close();
    },
  };
}
