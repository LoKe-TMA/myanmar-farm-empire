import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import {
  moveBuildingRequestSchema,
  placeBuildingRequestSchema,
  REGION_CODES,
  removeBuildingRequestSchema,
  rotateBuildingRequestSchema,
  type AuthSession,
} from '@mfe/shared';
import type { AuthAdapter } from '../auth/auth-adapter.js';
import type { Database } from '../db/client.js';
import {
  FarmLayoutError,
  getOrInitializePlayerFarm,
  moveBuildingOnFarm,
  placeBuildingOnFarm,
  removeBuildingFromFarm,
  rotateBuildingOnFarm,
} from '../services/farm-layout-service.js';

const uuidParamSchema = z.object({
  buildingId: z.string().uuid(),
});

const farmQuerySchema = z.object({
  regionCode: z.enum(REGION_CODES).default('beginner_village'),
});

async function requireSession(
  request: FastifyRequest,
  reply: FastifyReply,
  authAdapter: AuthAdapter,
): Promise<AuthSession | null> {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    await reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Missing Bearer token.' });
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  const session = await authAdapter.verifySessionToken(token);
  if (!session) {
    await reply.code(401).send({ error: 'INVALID_SESSION', message: 'Invalid or expired session.' });
    return null;
  }
  return session;
}

function handleRouteError(reply: FastifyReply, err: unknown) {
  if (err instanceof ZodError) {
    return reply.code(400).send({
      error: 'VALIDATION_ERROR',
      message: 'Invalid request payload.',
      details: err.flatten(),
    });
  }
  if (err instanceof FarmLayoutError) {
    return reply.code(err.statusCode).send({
      error: err.code,
      message: err.message,
    });
  }
  throw err;
}

export function registerFarmRoutes(
  app: FastifyInstance,
  db: Database,
  authAdapter: AuthAdapter,
): void {
  app.get('/api/v1/farm', async (request, reply) => {
    const session = await requireSession(request, reply, authAdapter);
    if (!session) return;

    try {
      const query = farmQuerySchema.parse(request.query ?? {});
      const layout = await getOrInitializePlayerFarm(db, session.playerId, query.regionCode);
      return reply.code(200).send(layout);
    } catch (err: unknown) {
      return handleRouteError(reply, err);
    }
  });

  app.post('/api/v1/farm/buildings', async (request, reply) => {
    const session = await requireSession(request, reply, authAdapter);
    if (!session) return;

    try {
      const parsed = placeBuildingRequestSchema.parse(request.body);
      const result = await placeBuildingOnFarm(db, session.playerId, parsed);
      return reply.code(result.replayed ? 200 : 201).send(result);
    } catch (err: unknown) {
      return handleRouteError(reply, err);
    }
  });

  app.patch('/api/v1/farm/buildings/:buildingId/move', async (request, reply) => {
    const session = await requireSession(request, reply, authAdapter);
    if (!session) return;

    try {
      const { buildingId } = uuidParamSchema.parse(request.params);
      const parsed = moveBuildingRequestSchema.parse(request.body);
      const result = await moveBuildingOnFarm(db, session.playerId, buildingId, parsed);
      return reply.code(200).send(result);
    } catch (err: unknown) {
      return handleRouteError(reply, err);
    }
  });

  app.patch('/api/v1/farm/buildings/:buildingId/rotate', async (request, reply) => {
    const session = await requireSession(request, reply, authAdapter);
    if (!session) return;

    try {
      const { buildingId } = uuidParamSchema.parse(request.params);
      const parsed = rotateBuildingRequestSchema.parse(request.body);
      const result = await rotateBuildingOnFarm(db, session.playerId, buildingId, parsed);
      return reply.code(200).send(result);
    } catch (err: unknown) {
      return handleRouteError(reply, err);
    }
  });

  app.delete('/api/v1/farm/buildings/:buildingId', async (request, reply) => {
    const session = await requireSession(request, reply, authAdapter);
    if (!session) return;

    try {
      const { buildingId } = uuidParamSchema.parse(request.params);
      const headerKey = request.headers['idempotency-key'];
      const bodyObj =
        typeof request.body === 'object' && request.body !== null
          ? (request.body as Record<string, unknown>)
          : {};
      const parsed = removeBuildingRequestSchema.parse({
        idempotencyKey:
          typeof bodyObj.idempotencyKey === 'string'
            ? bodyObj.idempotencyKey
            : typeof headerKey === 'string'
              ? headerKey
              : undefined,
      });
      const result = await removeBuildingFromFarm(db, session.playerId, buildingId, parsed);
      return reply.code(200).send(result);
    } catch (err: unknown) {
      return handleRouteError(reply, err);
    }
  });
}
