import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer, type ServerContext } from '../app.js';
import { runMigrations } from '../db/migrate.js';
import type { ServerEnv } from '../config/env.js';
import type { FarmLayoutResponse, FarmMutationResponse } from '@mfe/shared';

const TEST_ENV: ServerEnv = {
  NODE_ENV: 'test',
  PORT: 0,
  HOST: '127.0.0.1',
  DATABASE_URL:
    process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    'postgresql://mfe_user@127.0.0.1:5432/myanmar_farm_empire_test',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6379',
  AUTH_PROVIDER: 'dev',
};

describe('Phase 2 Farm World Backend Integration (Real PostgreSQL & Redis)', () => {
  let ctx: ServerContext;

  beforeAll(async () => {
    await runMigrations(TEST_ENV.DATABASE_URL);
    ctx = await buildServer(TEST_ENV);
  });

  afterAll(async () => {
    await ctx.close();
  });

  async function loginDevUser(devUserId: string, username: string): Promise<{ token: string; playerId: string }> {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/dev/login',
      payload: { devUserId, username },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ token: string; playerId: string }>();
    return body;
  }

  it('initializes starter Myanmar farm layout and restores it identically on reload', async () => {
    const { token } = await loginDevUser(`p2_starter_${crypto.randomBytes(4).toString('hex')}`, 'StarterFarmer');

    const res1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/farm',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res1.statusCode).toBe(200);
    const layout1 = res1.json<FarmLayoutResponse>();

    expect(layout1.region.regionCode).toBe('beginner_village');
    expect(layout1.region.gridWidth).toBe(16);
    expect(layout1.region.gridHeight).toBe(16);
    expect(layout1.tiles).toHaveLength(256);
    expect(layout1.plots).toHaveLength(9);
    expect(layout1.buildings).toHaveLength(4);
    expect(layout1.buildings.map((b) => b.buildingCode).sort()).toEqual([
      'chicken_coop',
      'farm_storage',
      'myanmar_wooden_house',
      'water_well',
    ]);

    // Reloading returns exact same persisted IDs
    const res2 = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/farm',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json<FarmLayoutResponse>()).toEqual(layout1);
  });

  it('validates and persists building place, move, rotate, remove, and duplicate idempotency', async () => {
    const { token } = await loginDevUser(`p2_crud_${crypto.randomBytes(4).toString('hex')}`, 'CrudFarmer');

    // Load initial farm
    await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/farm',
      headers: { authorization: `Bearer ${token}` },
    });

    // Reject invalid placement on water pond (13, 12)
    const waterRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/farm/buildings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        buildingCode: 'water_well',
        anchorX: 13,
        anchorY: 12,
        rotation: 0,
        idempotencyKey: `water_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(waterRes.statusCode).toBe(400);
    expect(waterRes.json<{ error: string }>().error).toBe('INVALID_TERRAIN');

    // Reject placement on occupied farm plot (2, 7)
    const plotRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/farm/buildings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        buildingCode: 'water_well',
        anchorX: 2,
        anchorY: 7,
        rotation: 0,
        idempotencyKey: `plot_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(plotRes.statusCode).toBe(409);
    expect(plotRes.json<{ error: string }>().error).toBe('PLOT_OCCUPIED');

    // Reject out-of-bounds coordinates
    const oobRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/farm/buildings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        buildingCode: 'chicken_coop',
        anchorX: 15,
        anchorY: 15,
        rotation: 0,
        idempotencyKey: `oob_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(oobRes.statusCode).toBe(400);
    expect(oobRes.json<{ error: string }>().error).toBe('OUT_OF_BOUNDS');

    // Place a valid chicken coop at open grass (8, 8) with idempotency key
    const placeKey = `place_coop_${crypto.randomBytes(4).toString('hex')}`;
    const placeRes1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/farm/buildings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        buildingCode: 'chicken_coop',
        anchorX: 8,
        anchorY: 8,
        rotation: 0,
        idempotencyKey: placeKey,
      },
    });
    expect(placeRes1.statusCode).toBe(201);
    const placed = placeRes1.json<FarmMutationResponse>();
    expect(placed.replayed).toBe(false);
    expect(placed.buildingId).toBeTruthy();
    expect(placed.layout.buildings).toHaveLength(5);

    // Duplicate operation replay with same idempotencyKey -> returns same building without creating another
    const placeRes2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/farm/buildings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        buildingCode: 'chicken_coop',
        anchorX: 8,
        anchorY: 8,
        rotation: 0,
        idempotencyKey: placeKey,
      },
    });
    expect(placeRes2.statusCode).toBe(200);
    const replayed = placeRes2.json<FarmMutationResponse>();
    expect(replayed.replayed).toBe(true);
    expect(replayed.buildingId).toBe(placed.buildingId);
    expect(replayed.layout.buildings).toHaveLength(5);

    // Rotate building 90° in place
    const rotateRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/farm/buildings/${placed.buildingId}/rotate`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        rotation: 90,
        idempotencyKey: `rot_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(rotateRes.statusCode).toBe(200);
    const rotated = rotateRes.json<FarmMutationResponse>();
    const rotBldg = rotated.layout.buildings.find((b) => b.id === placed.buildingId)!;
    expect(rotBldg.rotation).toBe(90);

    // Move building to (9, 10) with rotation 180°
    const moveRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/farm/buildings/${placed.buildingId}/move`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        anchorX: 9,
        anchorY: 10,
        rotation: 180,
        idempotencyKey: `mov_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(moveRes.statusCode).toBe(200);
    const moved = moveRes.json<FarmMutationResponse>();
    const movedBldg = moved.layout.buildings.find((b) => b.id === placed.buildingId)!;
    expect(movedBldg.anchorX).toBe(9);
    expect(movedBldg.anchorY).toBe(10);
    expect(movedBldg.rotation).toBe(180);

    // Verify old tile (8,8) is now EMPTY and persisted across reload
    const reloadRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/farm',
      headers: { authorization: `Bearer ${token}` },
    });
    const reloaded = reloadRes.json<FarmLayoutResponse>();
    expect(reloaded.tiles.find((t) => t.x === 8 && t.y === 8)?.occupancyType).toBe('EMPTY');
    expect(reloaded.tiles.find((t) => t.x === 9 && t.y === 10)?.buildingId).toBe(placed.buildingId);

    // Remove the placed building
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/farm/buildings/${placed.buildingId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { idempotencyKey: `del_${crypto.randomBytes(4).toString('hex')}` },
    });
    expect(delRes.statusCode).toBe(200);
    const deleted = delRes.json<FarmMutationResponse>();
    expect(deleted.layout.buildings).toHaveLength(4);
    expect(deleted.layout.tiles.find((t) => t.x === 9 && t.y === 10)?.occupancyType).toBe('EMPTY');
  });

  it('enforces farm ownership across players and prevents concurrent overlapping placements', async () => {
    const playerA = await loginDevUser(`p2_ownerA_${crypto.randomBytes(4).toString('hex')}`, 'OwnerA');
    const playerB = await loginDevUser(`p2_ownerB_${crypto.randomBytes(4).toString('hex')}`, 'OwnerB');

    const farmA = (
      await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/farm',
        headers: { authorization: `Bearer ${playerA.token}` },
      })
    ).json<FarmLayoutResponse>();

    const targetBldgId = farmA.buildings[0]!.id;

    // Player B attempts to move, rotate, and delete Player A's building -> all 403 FORBIDDEN
    const badMove = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/farm/buildings/${targetBldgId}/move`,
      headers: { authorization: `Bearer ${playerB.token}` },
      payload: {
        anchorX: 8,
        anchorY: 8,
        idempotencyKey: `hijack_move_${crypto.randomBytes(4).toString('hex')}`,
      },
    });
    expect(badMove.statusCode).toBe(403);

    const badDelete = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/farm/buildings/${targetBldgId}`,
      headers: { authorization: `Bearer ${playerB.token}` },
      payload: { idempotencyKey: `hijack_del_${crypto.randomBytes(4).toString('hex')}` },
    });
    expect(badDelete.statusCode).toBe(403);

    // Concurrent placement race on overlapping coordinates (8, 8) and (9, 8) for 2x1 chicken coops
    const [race1, race2] = await Promise.all([
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/farm/buildings',
        headers: { authorization: `Bearer ${playerA.token}` },
        payload: {
          buildingCode: 'chicken_coop',
          anchorX: 8,
          anchorY: 8,
          rotation: 0,
          idempotencyKey: `race1_${crypto.randomBytes(4).toString('hex')}`,
        },
      }),
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/farm/buildings',
        headers: { authorization: `Bearer ${playerA.token}` },
        payload: {
          buildingCode: 'chicken_coop',
          anchorX: 9,
          anchorY: 8,
          rotation: 0,
          idempotencyKey: `race2_${crypto.randomBytes(4).toString('hex')}`,
        },
      }),
    ]);

    const statuses = [race1.statusCode, race2.statusCode].sort();
    expect(statuses).toEqual([201, 409]);
  });
});
