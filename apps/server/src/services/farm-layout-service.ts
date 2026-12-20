import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  getBuildingDefinition,
  getStarterTerrainType,
  STARTER_BUILDINGS,
  STARTER_FARM_GRID,
  STARTER_PLOTS,
} from '@mfe/game-config';
import {
  derivePlotSimpleState,
  farmMutationResponseSchema,
  getOccupiedCells,
  isValidRotation,
  validateBuildingPlacement,
  type BuildingCategory,
  type BuildingCode,
  type BuildingRotation,
  type FarmBuildingData,
  type FarmLayoutResponse,
  type FarmMutationResponse,
  type FarmPlotData,
  type FarmTileData,
  type MoveBuildingRequest,
  type PlaceBuildingRequest,
  type PlacementErrorCode,
  type RegionCode,
  type RemoveBuildingRequest,
  type RotateBuildingRequest,
  type TerrainType,
  type TileOccupancyType,
} from '@mfe/shared';
import type { Database } from '../db/client.js';
import {
  farmBuildings,
  farmLayoutOperations,
  farmPlots,
  farmTiles,
  playerRegions,
} from '../db/schema.js';

export class FarmLayoutError extends Error {
  readonly statusCode: number;
  readonly code: PlacementErrorCode | 'REGION_NOT_FOUND' | 'BUILDING_NOT_FOUND' | 'FORBIDDEN';

  constructor(
    statusCode: number,
    code: PlacementErrorCode | 'REGION_NOT_FOUND' | 'BUILDING_NOT_FOUND' | 'FORBIDDEN',
    message: string,
  ) {
    super(message);
    this.name = 'FarmLayoutError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

function statusCodeForPlacementReason(reason: PlacementErrorCode | undefined): number {
  switch (reason) {
    case 'BUILDING_OVERLAP':
    case 'PLOT_OCCUPIED':
    case 'MAX_COUNT_REACHED':
      return 409;
    default:
      return 400;
  }
}

function toBuildingRotation(value: number): BuildingRotation {
  if (!isValidRotation(value)) {
    throw new FarmLayoutError(500, 'INVALID_ROTATION', `Unexpected rotation stored in DB: ${value}`);
  }
  return value;
}

async function buildLayoutSnapshot(
  tx: DbTransaction,
  regionRow: typeof playerRegions.$inferSelect,
): Promise<FarmLayoutResponse> {
  const tileRows = await tx
    .select()
    .from(farmTiles)
    .where(
      and(
        eq(farmTiles.playerRegionId, regionRow.id),
        eq(farmTiles.playerId, regionRow.playerId),
      ),
    )
    .orderBy(asc(farmTiles.y), asc(farmTiles.x));

  const plotRows = await tx
    .select()
    .from(farmPlots)
    .where(
      and(
        eq(farmPlots.playerRegionId, regionRow.id),
        eq(farmPlots.playerId, regionRow.playerId),
      ),
    );

  const buildingRows = await tx
    .select()
    .from(farmBuildings)
    .where(
      and(
        eq(farmBuildings.playerRegionId, regionRow.id),
        eq(farmBuildings.playerId, regionRow.playerId),
      ),
    )
    .orderBy(asc(farmBuildings.createdAt), asc(farmBuildings.id));

  const tileByPlotId = new Map<string, typeof farmTiles.$inferSelect>();
  for (const tile of tileRows) {
    if (tile.plotId) {
      tileByPlotId.set(tile.plotId, tile);
    }
  }

  const tiles: FarmTileData[] = tileRows.map((t) => ({
    id: t.id,
    x: t.x,
    y: t.y,
    terrainType: t.terrainType as TerrainType,
    occupancyType: t.occupancyType as TileOccupancyType,
    plotId: t.plotId,
    buildingId: t.buildingId,
    unlocked: t.unlocked,
  }));

  const plots: FarmPlotData[] = plotRows
    .map((p) => {
      const tile = tileByPlotId.get(p.id);
      if (!tile) return null;
      return {
        id: p.id,
        x: tile.x,
        y: tile.y,
        state: p.state,
        simpleState: derivePlotSimpleState(p.state, p.cropCode),
        cropCode: p.cropCode,
        soilFertility: p.soilFertility,
        waterLevel: p.waterLevel,
      };
    })
    .filter((p): p is FarmPlotData => p !== null)
    .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

  const buildings: FarmBuildingData[] = buildingRows.map((b) => {
    const code = b.buildingCode as BuildingCode;
    const def = getBuildingDefinition(code);
    return {
      id: b.id,
      buildingCode: code,
      category: b.category as BuildingCategory,
      level: b.level,
      capacity: b.capacity,
      rotation: toBuildingRotation(b.rotation),
      anchorX: b.anchorX,
      anchorY: b.anchorY,
      width: def.width,
      height: def.height,
    };
  });

  return {
    region: {
      id: regionRow.id,
      playerId: regionRow.playerId,
      regionCode: regionRow.regionCode as RegionCode,
      gridWidth: regionRow.gridWidth,
      gridHeight: regionRow.gridHeight,
    },
    tiles,
    plots,
    buildings,
  };
}

async function lockOrInitBeginnerRegion(
  tx: DbTransaction,
  playerId: string,
  regionCode: RegionCode = 'beginner_village',
): Promise<typeof playerRegions.$inferSelect> {
  // Ensure region row exists safely under concurrent first-load requests
  if (regionCode === 'beginner_village') {
    await tx
      .insert(playerRegions)
      .values({
        playerId,
        regionCode,
        gridWidth: STARTER_FARM_GRID.width,
        gridHeight: STARTER_FARM_GRID.height,
      })
      .onConflictDoNothing({
        target: [playerRegions.playerId, playerRegions.regionCode],
      });
  }

  // Acquire row-level FOR UPDATE lock on the player's region to serialize all layout mutations
  const lockedRows = await tx
    .select()
    .from(playerRegions)
    .where(and(eq(playerRegions.playerId, playerId), eq(playerRegions.regionCode, regionCode)))
    .for('update');

  const region = lockedRows[0];
  if (!region) {
    throw new FarmLayoutError(404, 'REGION_NOT_FOUND', `Region '${regionCode}' is not unlocked.`);
  }

  // Check whether starter tiles have already been seeded
  const tileCountRes = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(farmTiles)
    .where(eq(farmTiles.playerRegionId, region.id));

  if ((tileCountRes[0]?.count ?? 0) === 0 && regionCode === 'beginner_village') {
    await seedStarterFarmInTx(tx, region);
  }

  return region;
}

async function seedStarterFarmInTx(
  tx: DbTransaction,
  region: typeof playerRegions.$inferSelect,
): Promise<void> {
  // 1. Insert 16x16 terrain tiles
  const tileValues: Array<typeof farmTiles.$inferInsert> = [];
  for (let y = 0; y < region.gridHeight; y += 1) {
    for (let x = 0; x < region.gridWidth; x += 1) {
      tileValues.push({
        playerRegionId: region.id,
        playerId: region.playerId,
        x,
        y,
        terrainType: getStarterTerrainType(x, y),
        occupancyType: 'EMPTY',
        plotId: null,
        buildingId: null,
        unlocked: true,
      });
    }
  }
  await tx.insert(farmTiles).values(tileValues);

  // 2. Insert starter interactive farm plots and link them to tiles
  for (const starterPlot of STARTER_PLOTS) {
    const [plot] = await tx
      .insert(farmPlots)
      .values({
        playerId: region.playerId,
        playerRegionId: region.id,
        state: 'EMPTY',
        soilFertility: 100,
        waterLevel: 50,
      })
      .returning();

    if (!plot) continue;

    await tx
      .update(farmTiles)
      .set({
        occupancyType: 'PLOT',
        plotId: plot.id,
        buildingId: null,
      })
      .where(
        and(
          eq(farmTiles.playerRegionId, region.id),
          eq(farmTiles.x, starterPlot.x),
          eq(farmTiles.y, starterPlot.y),
        ),
      );
  }

  // 3. Insert starter Myanmar buildings and occupy their footprint tiles
  for (const starterBldg of STARTER_BUILDINGS) {
    const def = getBuildingDefinition(starterBldg.buildingCode);
    const [created] = await tx
      .insert(farmBuildings)
      .values({
        playerId: region.playerId,
        playerRegionId: region.id,
        buildingCode: def.code,
        category: def.category,
        level: 1,
        capacity: def.capacity,
        rotation: starterBldg.rotation,
        anchorX: starterBldg.anchorX,
        anchorY: starterBldg.anchorY,
      })
      .returning();

    if (!created) continue;

    const cells = getOccupiedCells(
      starterBldg.anchorX,
      starterBldg.anchorY,
      def.width,
      def.height,
      starterBldg.rotation,
    );
    const occupancy: TileOccupancyType = def.category === 'DECORATION' ? 'DECORATION' : 'BUILDING';

    for (const cell of cells) {
      await tx
        .update(farmTiles)
        .set({
          occupancyType: occupancy,
          buildingId: created.id,
          plotId: null,
        })
        .where(
          and(
            eq(farmTiles.playerRegionId, region.id),
            eq(farmTiles.x, cell.x),
            eq(farmTiles.y, cell.y),
          ),
        );
    }
  }
}

async function findReplayedOperation(
  tx: DbTransaction,
  playerId: string,
  idempotencyKey: string,
): Promise<FarmMutationResponse | null> {
  const existing = await tx
    .select()
    .from(farmLayoutOperations)
    .where(
      and(
        eq(farmLayoutOperations.playerId, playerId),
        eq(farmLayoutOperations.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  if (!existing[0]) {
    return null;
  }

  const parsed = farmMutationResponseSchema.parse(existing[0].responseJson);
  return { ...parsed, replayed: true };
}

export async function getOrInitializePlayerFarm(
  db: Database,
  playerId: string,
  regionCode: RegionCode = 'beginner_village',
): Promise<FarmLayoutResponse> {
  return db.transaction(async (tx) => {
    const region = await lockOrInitBeginnerRegion(tx, playerId, regionCode);
    return buildLayoutSnapshot(tx, region);
  });
}

export async function placeBuildingOnFarm(
  db: Database,
  playerId: string,
  input: PlaceBuildingRequest,
): Promise<FarmMutationResponse> {
  return db.transaction(async (tx) => {
    const region = await lockOrInitBeginnerRegion(tx, playerId, input.regionCode);

    const replayed = await findReplayedOperation(tx, playerId, input.idempotencyKey);
    if (replayed) {
      return replayed;
    }

    const def = getBuildingDefinition(input.buildingCode);
    const currentLayout = await buildLayoutSnapshot(tx, region);

    const validation = validateBuildingPlacement({
      gridWidth: region.gridWidth,
      gridHeight: region.gridHeight,
      tiles: currentLayout.tiles,
      buildings: currentLayout.buildings,
      spec: def,
      anchorX: input.anchorX,
      anchorY: input.anchorY,
      rotation: input.rotation,
    });

    if (!validation.valid) {
      throw new FarmLayoutError(
        statusCodeForPlacementReason(validation.reason),
        validation.reason ?? 'INVALID_COORDINATES',
        validation.message ?? 'Invalid building placement.',
      );
    }

    const [created] = await tx
      .insert(farmBuildings)
      .values({
        playerId,
        playerRegionId: region.id,
        buildingCode: def.code,
        category: def.category,
        level: 1,
        capacity: def.capacity,
        rotation: input.rotation,
        anchorX: input.anchorX,
        anchorY: input.anchorY,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to insert farm building.');
    }

    const occupancy: TileOccupancyType = def.category === 'DECORATION' ? 'DECORATION' : 'BUILDING';
    const tileIdsToOccupy = validation.cells
      .map((cell) => currentLayout.tiles.find((t) => t.x === cell.x && t.y === cell.y)?.id)
      .filter((id): id is string => typeof id === 'string');

    await tx
      .update(farmTiles)
      .set({
        occupancyType: occupancy,
        buildingId: created.id,
        plotId: null,
      })
      .where(
        and(eq(farmTiles.playerRegionId, region.id), inArray(farmTiles.id, tileIdsToOccupy)),
      );

    const updatedLayout = await buildLayoutSnapshot(tx, region);
    const response: FarmMutationResponse = {
      layout: updatedLayout,
      buildingId: created.id,
      replayed: false,
    };

    await tx.insert(farmLayoutOperations).values({
      playerId,
      playerRegionId: region.id,
      idempotencyKey: input.idempotencyKey,
      operationType: 'PLACE',
      targetBuildingId: created.id,
      responseJson: response as unknown as Record<string, unknown>,
    });

    return response;
  });
}

async function moveOrRotateBuildingInternal(
  db: Database,
  playerId: string,
  buildingId: string,
  operationType: 'MOVE' | 'ROTATE',
  params: {
    anchorX?: number;
    anchorY?: number;
    rotation?: BuildingRotation;
    idempotencyKey: string;
  },
): Promise<FarmMutationResponse> {
  return db.transaction(async (tx) => {
    // Check idempotency early if the building already belongs to the player or was previously moved
    const earlyReplay = await findReplayedOperation(tx, playerId, params.idempotencyKey);
    if (earlyReplay) {
      return earlyReplay;
    }

    const existingRows = await tx
      .select()
      .from(farmBuildings)
      .where(eq(farmBuildings.id, buildingId))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      throw new FarmLayoutError(404, 'BUILDING_NOT_FOUND', 'Building not found.');
    }
    if (existing.playerId !== playerId) {
      throw new FarmLayoutError(403, 'FORBIDDEN', 'You do not own this building.');
    }

    // Lock the owning player_region FOR UPDATE to prevent concurrent overlap races
    const regionRows = await tx
      .select()
      .from(playerRegions)
      .where(
        and(eq(playerRegions.id, existing.playerRegionId), eq(playerRegions.playerId, playerId)),
      )
      .for('update');

    const region = regionRows[0];
    if (!region) {
      throw new FarmLayoutError(404, 'REGION_NOT_FOUND', 'Owning region not found.');
    }

    // Re-check idempotency after acquiring region lock
    const lockedReplay = await findReplayedOperation(tx, playerId, params.idempotencyKey);
    if (lockedReplay) {
      return lockedReplay;
    }

    // Re-read building under lock
    const lockedBuilding = (
      await tx
        .select()
        .from(farmBuildings)
        .where(and(eq(farmBuildings.id, buildingId), eq(farmBuildings.playerId, playerId)))
        .limit(1)
    )[0];

    if (!lockedBuilding) {
      throw new FarmLayoutError(404, 'BUILDING_NOT_FOUND', 'Building no longer exists.');
    }

    const targetX = params.anchorX ?? lockedBuilding.anchorX;
    const targetY = params.anchorY ?? lockedBuilding.anchorY;
    const targetRotation = params.rotation ?? toBuildingRotation(lockedBuilding.rotation);

    const def = getBuildingDefinition(lockedBuilding.buildingCode as BuildingCode);
    const currentLayout = await buildLayoutSnapshot(tx, region);

    const validation = validateBuildingPlacement({
      gridWidth: region.gridWidth,
      gridHeight: region.gridHeight,
      tiles: currentLayout.tiles,
      buildings: currentLayout.buildings,
      spec: def,
      anchorX: targetX,
      anchorY: targetY,
      rotation: targetRotation,
      ignoreBuildingId: lockedBuilding.id,
    });

    if (!validation.valid) {
      throw new FarmLayoutError(
        statusCodeForPlacementReason(validation.reason),
        validation.reason ?? 'INVALID_COORDINATES',
        validation.message ?? 'Invalid building position or rotation.',
      );
    }

    // 1. Release old tiles
    await tx
      .update(farmTiles)
      .set({
        occupancyType: 'EMPTY',
        buildingId: null,
      })
      .where(
        and(
          eq(farmTiles.playerRegionId, region.id),
          eq(farmTiles.buildingId, lockedBuilding.id),
        ),
      );

    // 2. Update building anchor and rotation
    await tx
      .update(farmBuildings)
      .set({
        anchorX: targetX,
        anchorY: targetY,
        rotation: targetRotation,
      })
      .where(eq(farmBuildings.id, lockedBuilding.id));

    // 3. Occupy new footprint tiles
    const occupancy: TileOccupancyType = def.category === 'DECORATION' ? 'DECORATION' : 'BUILDING';
    const tileIdsToOccupy = validation.cells
      .map((cell) => currentLayout.tiles.find((t) => t.x === cell.x && t.y === cell.y)?.id)
      .filter((id): id is string => typeof id === 'string');

    await tx
      .update(farmTiles)
      .set({
        occupancyType: occupancy,
        buildingId: lockedBuilding.id,
        plotId: null,
      })
      .where(
        and(eq(farmTiles.playerRegionId, region.id), inArray(farmTiles.id, tileIdsToOccupy)),
      );

    const updatedLayout = await buildLayoutSnapshot(tx, region);
    const response: FarmMutationResponse = {
      layout: updatedLayout,
      buildingId: lockedBuilding.id,
      replayed: false,
    };

    await tx.insert(farmLayoutOperations).values({
      playerId,
      playerRegionId: region.id,
      idempotencyKey: params.idempotencyKey,
      operationType,
      targetBuildingId: lockedBuilding.id,
      responseJson: response as unknown as Record<string, unknown>,
    });

    return response;
  });
}

export async function moveBuildingOnFarm(
  db: Database,
  playerId: string,
  buildingId: string,
  input: MoveBuildingRequest,
): Promise<FarmMutationResponse> {
  return moveOrRotateBuildingInternal(db, playerId, buildingId, 'MOVE', {
    anchorX: input.anchorX,
    anchorY: input.anchorY,
    rotation: input.rotation,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function rotateBuildingOnFarm(
  db: Database,
  playerId: string,
  buildingId: string,
  input: RotateBuildingRequest,
): Promise<FarmMutationResponse> {
  return moveOrRotateBuildingInternal(db, playerId, buildingId, 'ROTATE', {
    rotation: input.rotation,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function removeBuildingFromFarm(
  db: Database,
  playerId: string,
  buildingId: string,
  input: RemoveBuildingRequest,
): Promise<FarmMutationResponse> {
  return db.transaction(async (tx) => {
    const earlyReplay = await findReplayedOperation(tx, playerId, input.idempotencyKey);
    if (earlyReplay) {
      return earlyReplay;
    }

    const existingRows = await tx
      .select()
      .from(farmBuildings)
      .where(eq(farmBuildings.id, buildingId))
      .limit(1);

    const existing = existingRows[0];
    if (!existing) {
      throw new FarmLayoutError(404, 'BUILDING_NOT_FOUND', 'Building not found.');
    }
    if (existing.playerId !== playerId) {
      throw new FarmLayoutError(403, 'FORBIDDEN', 'You do not own this building.');
    }

    const regionRows = await tx
      .select()
      .from(playerRegions)
      .where(
        and(eq(playerRegions.id, existing.playerRegionId), eq(playerRegions.playerId, playerId)),
      )
      .for('update');

    const region = regionRows[0];
    if (!region) {
      throw new FarmLayoutError(404, 'REGION_NOT_FOUND', 'Owning region not found.');
    }

    const lockedReplay = await findReplayedOperation(tx, playerId, input.idempotencyKey);
    if (lockedReplay) {
      return lockedReplay;
    }

    // Clear tile references first (respects ON DELETE RESTRICT composite FK)
    await tx
      .update(farmTiles)
      .set({
        occupancyType: 'EMPTY',
        buildingId: null,
      })
      .where(
        and(eq(farmTiles.playerRegionId, region.id), eq(farmTiles.buildingId, existing.id)),
      );

    await tx.delete(farmBuildings).where(eq(farmBuildings.id, existing.id));

    const updatedLayout = await buildLayoutSnapshot(tx, region);
    const response: FarmMutationResponse = {
      layout: updatedLayout,
      buildingId: existing.id,
      replayed: false,
    };

    await tx.insert(farmLayoutOperations).values({
      playerId,
      playerRegionId: region.id,
      idempotencyKey: input.idempotencyKey,
      operationType: 'REMOVE',
      targetBuildingId: existing.id,
      responseJson: response as unknown as Record<string, unknown>,
    });

    return response;
  });
}
