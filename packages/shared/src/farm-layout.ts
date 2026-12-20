import { z } from 'zod';
import { REGION_CODES } from './enums.js';

export const BUILDING_CODES = [
  'myanmar_wooden_house',
  'chicken_coop',
  'farm_storage',
  'water_well',
] as const;
export type BuildingCode = (typeof BUILDING_CODES)[number];

export const BUILDING_CATEGORIES = ['HOUSE', 'ANIMAL', 'STORAGE', 'UTILITY', 'DECORATION'] as const;
export type BuildingCategory = (typeof BUILDING_CATEGORIES)[number];

export const VALID_ROTATIONS = [0, 90, 180, 270] as const;
export type BuildingRotation = (typeof VALID_ROTATIONS)[number];

export const TERRAIN_TYPES = ['GRASS', 'SOIL', 'PATH', 'WATER'] as const;
export type TerrainType = (typeof TERRAIN_TYPES)[number];

export const TILE_OCCUPANCY_TYPES = ['EMPTY', 'PLOT', 'BUILDING', 'DECORATION'] as const;
export type TileOccupancyType = (typeof TILE_OCCUPANCY_TYPES)[number];

export const PLOT_SIMPLE_STATES = ['EMPTY', 'OCCUPIED'] as const;
export type PlotSimpleState = (typeof PLOT_SIMPLE_STATES)[number];

export const buildingRotationSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);

export const buildingCodeSchema = z.enum(BUILDING_CODES);
export const buildingCategorySchema = z.enum(BUILDING_CATEGORIES);
export const terrainTypeSchema = z.enum(TERRAIN_TYPES);
export const tileOccupancyTypeSchema = z.enum(TILE_OCCUPANCY_TYPES);

export const farmRegionSchema = z.object({
  id: z.string().uuid(),
  playerId: z.string().uuid(),
  regionCode: z.enum(REGION_CODES),
  gridWidth: z.number().int().positive(),
  gridHeight: z.number().int().positive(),
});
export type FarmRegionData = z.infer<typeof farmRegionSchema>;

export const farmTileSchema = z.object({
  id: z.string().uuid(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  terrainType: terrainTypeSchema,
  occupancyType: tileOccupancyTypeSchema,
  plotId: z.string().uuid().nullable(),
  buildingId: z.string().uuid().nullable(),
  unlocked: z.boolean(),
});
export type FarmTileData = z.infer<typeof farmTileSchema>;

export const farmPlotSchema = z.object({
  id: z.string().uuid(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  state: z.string().min(1),
  simpleState: z.enum(PLOT_SIMPLE_STATES),
  cropCode: z.string().nullable(),
  soilFertility: z.number().int().min(0).max(100),
  waterLevel: z.number().int().min(0).max(100),
});
export type FarmPlotData = z.infer<typeof farmPlotSchema>;

export const farmBuildingSchema = z.object({
  id: z.string().uuid(),
  buildingCode: buildingCodeSchema,
  category: buildingCategorySchema,
  level: z.number().int().positive(),
  capacity: z.number().int().nonnegative(),
  rotation: buildingRotationSchema,
  anchorX: z.number().int().nonnegative(),
  anchorY: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type FarmBuildingData = z.infer<typeof farmBuildingSchema>;

export const farmLayoutResponseSchema = z.object({
  region: farmRegionSchema,
  tiles: z.array(farmTileSchema),
  plots: z.array(farmPlotSchema),
  buildings: z.array(farmBuildingSchema),
});
export type FarmLayoutResponse = z.infer<typeof farmLayoutResponseSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(4)
  .max(128)
  .regex(/^[a-zA-Z0-9:_-]+$/, 'idempotencyKey must contain only alphanumeric characters, :, _, or -');

export const placeBuildingRequestSchema = z.object({
  regionCode: z.enum(REGION_CODES).default('beginner_village'),
  buildingCode: buildingCodeSchema,
  anchorX: z.number().int(),
  anchorY: z.number().int(),
  rotation: buildingRotationSchema.default(0),
  idempotencyKey: idempotencyKeySchema,
});
export type PlaceBuildingRequest = z.infer<typeof placeBuildingRequestSchema>;

export const moveBuildingRequestSchema = z.object({
  anchorX: z.number().int(),
  anchorY: z.number().int(),
  rotation: buildingRotationSchema.optional(),
  idempotencyKey: idempotencyKeySchema,
});
export type MoveBuildingRequest = z.infer<typeof moveBuildingRequestSchema>;

export const rotateBuildingRequestSchema = z.object({
  rotation: buildingRotationSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type RotateBuildingRequest = z.infer<typeof rotateBuildingRequestSchema>;

export const removeBuildingRequestSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
});
export type RemoveBuildingRequest = z.infer<typeof removeBuildingRequestSchema>;

export const farmMutationResponseSchema = z.object({
  layout: farmLayoutResponseSchema,
  buildingId: z.string().uuid().optional(),
  replayed: z.boolean().default(false),
});
export type FarmMutationResponse = z.infer<typeof farmMutationResponseSchema>;

export type PlacementErrorCode =
  | 'INVALID_BUILDING'
  | 'INVALID_ROTATION'
  | 'INVALID_COORDINATES'
  | 'OUT_OF_BOUNDS'
  | 'LOCKED_TILE'
  | 'INVALID_TERRAIN'
  | 'PLOT_OCCUPIED'
  | 'BUILDING_OVERLAP'
  | 'MAX_COUNT_REACHED';

export interface GridCell {
  x: number;
  y: number;
}

export interface PlacementValidationResult {
  valid: boolean;
  reason?: PlacementErrorCode;
  message?: string;
  cells: GridCell[];
}

export interface BuildingFootprintSpec {
  code: BuildingCode;
  width: number;
  height: number;
  maxCount: number;
}

export function isValidRotation(value: number): value is BuildingRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

export function rotateClockwise(rotation: BuildingRotation): BuildingRotation {
  switch (rotation) {
    case 0:
      return 90;
    case 90:
      return 180;
    case 180:
      return 270;
    case 270:
      return 0;
  }
}

export function getRotatedFootprint(
  baseWidth: number,
  baseHeight: number,
  rotation: BuildingRotation,
): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: baseHeight, height: baseWidth };
  }
  return { width: baseWidth, height: baseHeight };
}

export function getOccupiedCells(
  anchorX: number,
  anchorY: number,
  baseWidth: number,
  baseHeight: number,
  rotation: BuildingRotation,
): GridCell[] {
  const { width, height } = getRotatedFootprint(baseWidth, baseHeight, rotation);
  const cells: GridCell[] = [];
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) {
      cells.push({ x: anchorX + dx, y: anchorY + dy });
    }
  }
  return cells;
}

/**
 * Derives Phase 2 structured plot state ('EMPTY' | 'OCCUPIED') from underlying DB state.
 */
export function derivePlotSimpleState(rawState: string, cropCode: string | null): PlotSimpleState {
  if (rawState !== 'EMPTY' || cropCode !== null) {
    return 'OCCUPIED';
  }
  return 'EMPTY';
}

export interface ValidatePlacementInput {
  gridWidth: number;
  gridHeight: number;
  tiles: readonly Pick<
    FarmTileData,
    'x' | 'y' | 'terrainType' | 'occupancyType' | 'buildingId' | 'plotId' | 'unlocked'
  >[];
  buildings: readonly Pick<FarmBuildingData, 'id' | 'buildingCode'>[];
  spec: BuildingFootprintSpec;
  anchorX: number;
  anchorY: number;
  rotation: number;
  ignoreBuildingId?: string;
}

export function validateBuildingPlacement(input: ValidatePlacementInput): PlacementValidationResult {
  if (!Number.isInteger(input.anchorX) || !Number.isInteger(input.anchorY)) {
    return {
      valid: false,
      reason: 'INVALID_COORDINATES',
      message: 'Coordinates must be integer grid positions.',
      cells: [],
    };
  }

  if (!isValidRotation(input.rotation)) {
    return {
      valid: false,
      reason: 'INVALID_ROTATION',
      message: 'Rotation must be 0, 90, 180, or 270 degrees.',
      cells: [],
    };
  }

  // Count check applies when placing a new building (not when moving/rotating an existing one)
  if (!input.ignoreBuildingId) {
    const existingCount = input.buildings.filter((b) => b.buildingCode === input.spec.code).length;
    if (existingCount >= input.spec.maxCount) {
      return {
        valid: false,
        reason: 'MAX_COUNT_REACHED',
        message: `Maximum limit (${input.spec.maxCount}) reached for this building.`,
        cells: [],
      };
    }
  }

  const cells = getOccupiedCells(
    input.anchorX,
    input.anchorY,
    input.spec.width,
    input.spec.height,
    input.rotation,
  );

  const tileByCoord = new Map(input.tiles.map((t) => [`${t.x},${t.y}`, t]));

  for (const cell of cells) {
    if (
      cell.x < 0 ||
      cell.y < 0 ||
      cell.x >= input.gridWidth ||
      cell.y >= input.gridHeight
    ) {
      return {
        valid: false,
        reason: 'OUT_OF_BOUNDS',
        message: 'Placement extends outside farm boundaries.',
        cells,
      };
    }

    const tile = tileByCoord.get(`${cell.x},${cell.y}`);
    if (!tile) {
      return {
        valid: false,
        reason: 'OUT_OF_BOUNDS',
        message: 'Target tile does not exist in this farm region.',
        cells,
      };
    }

    if (!tile.unlocked) {
      return {
        valid: false,
        reason: 'LOCKED_TILE',
        message: 'Cannot place buildings on locked farm tiles.',
        cells,
      };
    }

    if (tile.terrainType === 'WATER' || tile.terrainType === 'PATH') {
      return {
        valid: false,
        reason: 'INVALID_TERRAIN',
        message:
          tile.terrainType === 'WATER'
            ? 'Cannot build on the water pond.'
            : 'Cannot build on agricultural paths.',
        cells,
      };
    }

    if (tile.occupancyType === 'PLOT' || tile.plotId !== null) {
      return {
        valid: false,
        reason: 'PLOT_OCCUPIED',
        message: 'Cannot place buildings on farmland plots.',
        cells,
      };
    }

    if (
      (tile.occupancyType === 'BUILDING' ||
        tile.occupancyType === 'DECORATION' ||
        tile.buildingId !== null) &&
      tile.buildingId !== input.ignoreBuildingId
    ) {
      return {
        valid: false,
        reason: 'BUILDING_OVERLAP',
        message: 'Another building already occupies this space.',
        cells,
      };
    }
  }

  return { valid: true, cells };
}

export function serializeFarmLayout(layout: FarmLayoutResponse): string {
  const validated = farmLayoutResponseSchema.parse(layout);
  return JSON.stringify(validated);
}

export function deserializeFarmLayout(serialized: string): FarmLayoutResponse {
  const parsed: unknown = JSON.parse(serialized);
  return farmLayoutResponseSchema.parse(parsed);
}
