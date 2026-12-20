import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FarmLayoutResponse } from '@mfe/shared';
import { useFarmStore } from './useFarmStore.js';

function createSampleLayout(): FarmLayoutResponse {
  const regionId = crypto.randomUUID();
  const playerId = crypto.randomUUID();
  const plotId = crypto.randomUUID();
  const buildingId = crypto.randomUUID();

  const tiles: FarmLayoutResponse['tiles'] = [];
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const isPlot = x === 1 && y === 1;
      const isBldg = x === 3 && y === 3;
      tiles.push({
        id: crypto.randomUUID(),
        x,
        y,
        terrainType: x === 7 && y === 7 ? 'WATER' : 'GRASS',
        occupancyType: isPlot ? 'PLOT' : isBldg ? 'BUILDING' : 'EMPTY',
        plotId: isPlot ? plotId : null,
        buildingId: isBldg ? buildingId : null,
        unlocked: true,
      });
    }
  }

  return {
    region: {
      id: regionId,
      playerId,
      regionCode: 'beginner_village',
      gridWidth: 8,
      gridHeight: 8,
    },
    tiles,
    plots: [
      {
        id: plotId,
        x: 1,
        y: 1,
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
        rotation: 0,
        anchorX: 3,
        anchorY: 3,
        width: 1,
        height: 1,
      },
    ],
  };
}

describe('useFarmStore interaction state machine', () => {
  beforeEach(() => {
    const layout = createSampleLayout();
    useFarmStore.setState({
      layout,
      loading: false,
      saving: false,
      error: null,
      toast: null,
      buildMenuOpen: false,
      selectedPlotId: null,
      selectedBuildingId: null,
      interactionMode: 'explore',
      placementDraft: null,
    });
  });

  it('selects and deselects plots cleanly', () => {
    const plotId = useFarmStore.getState().layout!.plots[0]!.id;
    useFarmStore.getState().selectPlot(plotId);
    expect(useFarmStore.getState().selectedPlotId).toBe(plotId);
    expect(useFarmStore.getState().selectedBuildingId).toBeNull();

    useFarmStore.getState().clearSelection();
    expect(useFarmStore.getState().selectedPlotId).toBeNull();
  });

  it('supports building placement draft, movement, rotation, validation, and cancellation', () => {
    useFarmStore.getState().startPlacingBuilding('chicken_coop');
    expect(useFarmStore.getState().interactionMode).toBe('placing');
    expect(useFarmStore.getState().placementDraft?.validation.valid).toBe(true);

    // Move draft onto water tile (7, 7) -> invalid
    useFarmStore.getState().updateDraftPosition(7, 7);
    expect(useFarmStore.getState().placementDraft?.validation.valid).toBe(false);

    // Move draft onto open grass (5, 2) and rotate 90° -> valid
    useFarmStore.getState().updateDraftPosition(5, 2);
    useFarmStore.getState().rotateDraft();
    expect(useFarmStore.getState().placementDraft?.rotation).toBe(90);
    expect(useFarmStore.getState().placementDraft?.validation.valid).toBe(true);

    // Cancel returns to explore mode
    useFarmStore.getState().cancelPlacement();
    expect(useFarmStore.getState().interactionMode).toBe('explore');
    expect(useFarmStore.getState().placementDraft).toBeNull();
  });

  it('enters moving mode for a selected building and validates new position', () => {
    const buildingId = useFarmStore.getState().layout!.buildings[0]!.id;
    useFarmStore.getState().selectBuilding(buildingId);
    expect(useFarmStore.getState().selectedBuildingId).toBe(buildingId);

    useFarmStore.getState().startMovingSelectedBuilding();
    expect(useFarmStore.getState().interactionMode).toBe('moving');
    expect(useFarmStore.getState().placementDraft?.movingBuildingId).toBe(buildingId);

    // Move onto occupied plot (1,1) -> invalid
    useFarmStore.getState().updateDraftPosition(1, 1);
    expect(useFarmStore.getState().placementDraft?.validation.reason).toBe('PLOT_OCCUPIED');

    // Move onto open grass (2,2) -> valid
    useFarmStore.getState().updateDraftPosition(2, 2);
    expect(useFarmStore.getState().placementDraft?.validation.valid).toBe(true);
  });
});
