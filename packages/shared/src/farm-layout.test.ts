import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  derivePlotSimpleState,
  deserializeFarmLayout,
  getOccupiedCells,
  getRotatedFootprint,
  rotateClockwise,
  serializeFarmLayout,
  validateBuildingPlacement,
  type BuildingFootprintSpec,
  type FarmLayoutResponse,
  type FarmTileData,
} from './farm-layout.js';

function makeGrid(width: number, height: number): FarmTileData[] {
  const tiles: FarmTileData[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      tiles.push({
        id: crypto.randomUUID(),
        x,
        y,
        terrainType: 'GRASS',
        occupancyType: 'EMPTY',
        plotId: null,
        buildingId: null,
        unlocked: true,
      });
    }
  }
  return tiles;
}

const COOP_SPEC: BuildingFootprintSpec = {
  code: 'chicken_coop',
  width: 2,
  height: 1,
  maxCount: 4,
};

describe('Phase 2 Farm Layout & Placement Game Logic', () => {
  it('derives structured plot states (EMPTY vs OCCUPIED)', () => {
    expect(derivePlotSimpleState('EMPTY', null)).toBe('EMPTY');
    expect(derivePlotSimpleState('GROWING', 'rice_basic')).toBe('OCCUPIED');
    expect(derivePlotSimpleState('EMPTY', 'rice_basic')).toBe('OCCUPIED');
  });

  it('computes rotated footprints and occupied cells accurately across 0/90/180/270', () => {
    expect(rotateClockwise(0)).toBe(90);
    expect(rotateClockwise(90)).toBe(180);
    expect(rotateClockwise(180)).toBe(270);
    expect(rotateClockwise(270)).toBe(0);

    expect(getRotatedFootprint(2, 1, 0)).toEqual({ width: 2, height: 1 });
    expect(getRotatedFootprint(2, 1, 90)).toEqual({ width: 1, height: 2 });
    expect(getRotatedFootprint(2, 1, 180)).toEqual({ width: 2, height: 1 });
    expect(getRotatedFootprint(2, 1, 270)).toEqual({ width: 1, height: 2 });

    expect(getOccupiedCells(5, 5, 2, 1, 90)).toEqual([
      { x: 5, y: 5 },
      { x: 5, y: 6 },
    ]);
  });

  it('validates boundaries, coordinates, rotation, terrain, plots, and building collisions', () => {
    const tiles = makeGrid(8, 8);
    const existingBldgId = crypto.randomUUID();
    const plotId = crypto.randomUUID();

    // Mark (2,2) as WATER, (3,3) as PATH, (4,4) as PLOT, (5,5) as BUILDING, (1,1) as locked
    tiles.find((t) => t.x === 2 && t.y === 2)!.terrainType = 'WATER';
    tiles.find((t) => t.x === 3 && t.y === 3)!.terrainType = 'PATH';
    const plotTile = tiles.find((t) => t.x === 4 && t.y === 4)!;
    plotTile.occupancyType = 'PLOT';
    plotTile.plotId = plotId;
    const bldgTile = tiles.find((t) => t.x === 5 && t.y === 5)!;
    bldgTile.occupancyType = 'BUILDING';
    bldgTile.buildingId = existingBldgId;
    tiles.find((t) => t.x === 1 && t.y === 1)!.unlocked = false;

    const baseInput = {
      gridWidth: 8,
      gridHeight: 8,
      tiles,
      buildings: [{ id: existingBldgId, buildingCode: 'water_well' as const }],
      spec: COOP_SPEC,
    };

    // Valid placement
    const ok = validateBuildingPlacement({ ...baseInput, anchorX: 0, anchorY: 0, rotation: 0 });
    expect(ok.valid).toBe(true);
    expect(ok.cells).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ]);

    // Non-integer coordinates
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 1.5, anchorY: 0, rotation: 0 }).reason,
    ).toBe('INVALID_COORDINATES');

    // Invalid rotation
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 0, anchorY: 0, rotation: 45 }).reason,
    ).toBe('INVALID_ROTATION');

    // Out of bounds
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 7, anchorY: 0, rotation: 0 }).reason,
    ).toBe('OUT_OF_BOUNDS');
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: -1, anchorY: 0, rotation: 0 }).reason,
    ).toBe('OUT_OF_BOUNDS');

    // Locked tile
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 1, anchorY: 1, rotation: 0 }).reason,
    ).toBe('LOCKED_TILE');

    // Invalid terrain (WATER & PATH)
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 2, anchorY: 2, rotation: 0 }).reason,
    ).toBe('INVALID_TERRAIN');
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 3, anchorY: 3, rotation: 0 }).reason,
    ).toBe('INVALID_TERRAIN');

    // Occupied plot
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 4, anchorY: 4, rotation: 0 }).reason,
    ).toBe('PLOT_OCCUPIED');

    // Building overlap
    expect(
      validateBuildingPlacement({ ...baseInput, anchorX: 5, anchorY: 5, rotation: 0 }).reason,
    ).toBe('BUILDING_OVERLAP');

    // Self-overlap allowed when moving/rotating existing building
    expect(
      validateBuildingPlacement({
        ...baseInput,
        anchorX: 5,
        anchorY: 5,
        rotation: 90,
        ignoreBuildingId: existingBldgId,
      }).valid,
    ).toBe(true);
  });

  it('serializes and restores farm layouts losslessly', () => {
    const regionId = crypto.randomUUID();
    const playerId = crypto.randomUUID();
    const plotId = crypto.randomUUID();
    const buildingId = crypto.randomUUID();

    const layout: FarmLayoutResponse = {
      region: {
        id: regionId,
        playerId,
        regionCode: 'beginner_village',
        gridWidth: 2,
        gridHeight: 2,
      },
      tiles: [
        {
          id: crypto.randomUUID(),
          x: 0,
          y: 0,
          terrainType: 'SOIL',
          occupancyType: 'PLOT',
          plotId,
          buildingId: null,
          unlocked: true,
        },
        {
          id: crypto.randomUUID(),
          x: 1,
          y: 0,
          terrainType: 'GRASS',
          occupancyType: 'BUILDING',
          plotId: null,
          buildingId,
          unlocked: true,
        },
      ],
      plots: [
        {
          id: plotId,
          x: 0,
          y: 0,
          state: 'EMPTY',
          simpleState: 'EMPTY',
          cropCode: null,
          soilFertility: 100,
          waterLevel: 50,
        },
      ],
      buildings: [
        {
          id: buildingId,
          buildingCode: 'water_well',
          category: 'UTILITY',
          level: 1,
          capacity: 0,
          rotation: 90,
          anchorX: 1,
          anchorY: 0,
          width: 1,
          height: 1,
        },
      ],
    };

    const raw = serializeFarmLayout(layout);
    const restored = deserializeFarmLayout(raw);
    expect(restored).toEqual(layout);
  });
});
