import type {
  BuildingCategory,
  BuildingCode,
  BuildingFootprintSpec,
  BuildingRotation,
  TerrainType,
} from '@mfe/shared';

export interface BuildingDefinition extends BuildingFootprintSpec {
  code: BuildingCode;
  displayName: string;
  myanmarSubtitle: string;
  category: BuildingCategory;
  width: number;
  height: number;
  capacity: number;
  maxCount: number;
  description: string;
}

export const PHASE2_BUILDING_CATALOG: readonly BuildingDefinition[] = [
  {
    code: 'myanmar_wooden_house',
    displayName: 'Myanmar Wooden Farmhouse',
    myanmarSubtitle: 'Traditional Raised Teak Home',
    category: 'HOUSE',
    width: 2,
    height: 2,
    capacity: 0,
    maxCount: 2,
    description: 'Stilted teak farmhouse with tiered roof silhouette and breezy front veranda.',
  },
  {
    code: 'chicken_coop',
    displayName: 'Chicken Coop',
    myanmarSubtitle: 'Bamboo & Thatch Poultry Pen',
    category: 'ANIMAL',
    width: 2,
    height: 1,
    capacity: 6,
    maxCount: 6,
    description: 'Elevated bamboo coop with palm-leaf roof and fenced yard for village hens.',
  },
  {
    code: 'farm_storage',
    displayName: 'Farm Storage Barn',
    myanmarSubtitle: 'Teak Rice Granary',
    category: 'STORAGE',
    width: 2,
    height: 2,
    capacity: 120,
    maxCount: 4,
    description: 'Dry elevated timber storehouse for paddy sacks, seeds, and farm tools.',
  },
  {
    code: 'water_well',
    displayName: 'Village Water Well',
    myanmarSubtitle: 'Brick & Pulley Well',
    category: 'UTILITY',
    width: 1,
    height: 1,
    capacity: 0,
    maxCount: 6,
    description: 'Hand-dug brick well with wooden pulley roof supplying clean farm water.',
  },
] as const;

const BUILDING_MAP: ReadonlyMap<BuildingCode, BuildingDefinition> = new Map(
  PHASE2_BUILDING_CATALOG.map((b) => [b.code, b]),
);

export function getBuildingDefinition(code: BuildingCode): BuildingDefinition {
  const def = BUILDING_MAP.get(code);
  if (!def) {
    throw new Error(`Unknown building code: ${code}`);
  }
  return def;
}

export interface StarterBuildingPlacement {
  buildingCode: BuildingCode;
  anchorX: number;
  anchorY: number;
  rotation: BuildingRotation;
}

export interface StarterPlotPlacement {
  x: number;
  y: number;
}

/**
 * Deterministic 16x16 Beginner Village starter layout:
 * - Raised Myanmar Wooden Farmhouse at (2, 2) [2x2]
 * - Water Well at (5, 4) [1x1]
 * - Chicken Coop at (11, 2) [2x1]
 * - Farm Storage Barn at (11, 5) [2x2]
 * - 9 interactive farmland plots in a 3x3 cluster at x=2..4, y=7..9
 * - Agricultural paths connecting farmhouse, well, coop, barn, and farmland
 * - Village water pond at x=13..14, y=12..13 (invalid for building placement)
 * - Open grass/soil expansion space across the center & south-east
 */
export const STARTER_FARM_GRID = {
  width: 16,
  height: 16,
} as const;

export const STARTER_BUILDINGS: readonly StarterBuildingPlacement[] = [
  { buildingCode: 'myanmar_wooden_house', anchorX: 2, anchorY: 2, rotation: 0 },
  { buildingCode: 'water_well', anchorX: 5, anchorY: 4, rotation: 0 },
  { buildingCode: 'chicken_coop', anchorX: 11, anchorY: 2, rotation: 0 },
  { buildingCode: 'farm_storage', anchorX: 11, anchorY: 5, rotation: 0 },
] as const;

export const STARTER_PLOTS: readonly StarterPlotPlacement[] = [
  { x: 2, y: 7 },
  { x: 3, y: 7 },
  { x: 4, y: 7 },
  { x: 2, y: 8 },
  { x: 3, y: 8 },
  { x: 4, y: 8 },
  { x: 2, y: 9 },
  { x: 3, y: 9 },
  { x: 4, y: 9 },
] as const;

export function getStarterTerrainType(x: number, y: number): TerrainType {
  // Scenic corner pond (invalid for building placement)
  if (x >= 13 && x <= 14 && y >= 12 && y <= 13) {
    return 'WATER';
  }

  // Agricultural dirt/stepping-stone paths connecting buildings and plots
  const isMainEastWestPath = y === 5 && x >= 2 && x <= 10;
  const isNorthSouthEntryPath = x === 6 && y >= 2 && y <= 11;
  const isCoopSpurPath = y === 3 && x >= 7 && x <= 10;
  const isPlotAccessPath = x === 5 && y >= 6 && y <= 9;
  if (isMainEastWestPath || isNorthSouthEntryPath || isCoopSpurPath || isPlotAccessPath) {
    return 'PATH';
  }

  // Rich agricultural soil zone around the starter plots
  if (x >= 1 && x <= 5 && y >= 6 && y <= 10) {
    return 'SOIL';
  }

  return 'GRASS';
}
