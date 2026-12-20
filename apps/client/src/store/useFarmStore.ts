import { create } from 'zustand';
import { getBuildingDefinition } from '@mfe/game-config';
import {
  rotateClockwise,
  validateBuildingPlacement,
  type BuildingCode,
  type BuildingRotation,
  type FarmLayoutResponse,
  type PlacementValidationResult,
} from '@mfe/shared';
import {
  apiMoveBuilding,
  apiPlaceBuilding,
  apiRemoveBuilding,
  apiRotateBuilding,
  fetchPlayerFarm,
  loginWithDevAuth,
} from '../api/farm-api.js';
import { useAppStore } from './useAppStore.js';

export type InteractionMode = 'explore' | 'placing' | 'moving';

export interface PlacementDraft {
  mode: 'placing' | 'moving';
  buildingCode: BuildingCode;
  movingBuildingId?: string;
  anchorX: number;
  anchorY: number;
  rotation: BuildingRotation;
  validation: PlacementValidationResult;
}

export interface RenderPerformanceSnapshot {
  fps: number;
  drawCalls: number;
  triangles: number;
}

export interface FarmWorldState {
  layout: FarmLayoutResponse | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  toast: string | null;
  buildMenuOpen: boolean;
  selectedPlotId: string | null;
  selectedBuildingId: string | null;
  interactionMode: InteractionMode;
  placementDraft: PlacementDraft | null;
  perfMetrics: RenderPerformanceSnapshot;

  bootstrapFarm: (devUserId?: string, username?: string) => Promise<void>;
  setBuildMenuOpen: (open: boolean) => void;
  selectPlot: (plotId: string | null) => void;
  selectBuilding: (buildingId: string | null) => void;
  clearSelection: () => void;
  startPlacingBuilding: (buildingCode: BuildingCode) => void;
  startMovingSelectedBuilding: () => void;
  updateDraftPosition: (anchorX: number, anchorY: number) => void;
  rotateDraft: () => void;
  cancelPlacement: () => void;
  confirmPlacement: () => Promise<void>;
  rotateSelectedBuilding: () => Promise<void>;
  removeSelectedBuilding: () => Promise<void>;
  setPerfMetrics: (metrics: RenderPerformanceSnapshot) => void;
  clearToast: () => void;
}

const DEFAULT_DEV_USER_KEY = 'mfe_dev_user_id';

function resolveDevUserId(explicit?: string): string {
  if (explicit) return explicit;
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('devUserId');
    if (fromQuery && /^[a-zA-Z0-9_-]{3,64}$/.test(fromQuery)) {
      window.localStorage.setItem(DEFAULT_DEV_USER_KEY, fromQuery);
      return fromQuery;
    }
    const stored = window.localStorage.getItem(DEFAULT_DEV_USER_KEY);
    if (stored && /^[a-zA-Z0-9_-]{3,64}$/.test(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access restrictions in private WebViews
  }
  return 'farmer_myanmar_01';
}

function computeDraftValidation(
  layout: FarmLayoutResponse,
  buildingCode: BuildingCode,
  anchorX: number,
  anchorY: number,
  rotation: BuildingRotation,
  ignoreBuildingId?: string,
): PlacementValidationResult {
  const spec = getBuildingDefinition(buildingCode);
  return validateBuildingPlacement({
    gridWidth: layout.region.gridWidth,
    gridHeight: layout.region.gridHeight,
    tiles: layout.tiles,
    buildings: layout.buildings,
    spec,
    anchorX,
    anchorY,
    rotation,
    ignoreBuildingId,
  });
}

function findInitialValidAnchor(
  layout: FarmLayoutResponse,
  buildingCode: BuildingCode,
  rotation: BuildingRotation,
): { anchorX: number; anchorY: number } {
  const centerX = Math.floor(layout.region.gridWidth / 2);
  const centerY = Math.floor(layout.region.gridHeight / 2);

  // Spiral outward from center to find a clean open spot for initial preview
  for (let radius = 0; radius < Math.max(layout.region.gridWidth, layout.region.gridHeight); radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const x = centerX + dx;
        const y = centerY + dy;
        const result = computeDraftValidation(layout, buildingCode, x, y, rotation);
        if (result.valid) {
          return { anchorX: x, anchorY: y };
        }
      }
    }
  }
  return { anchorX: centerX, anchorY: centerY };
}

export const useFarmStore = create<FarmWorldState>((set, get) => ({
  layout: null,
  loading: false,
  saving: false,
  error: null,
  toast: null,
  buildMenuOpen: false,
  selectedPlotId: null,
  selectedBuildingId: null,
  interactionMode: 'explore',
  placementDraft: null,
  perfMetrics: { fps: 0, drawCalls: 0, triangles: 0 },

  async bootstrapFarm(devUserId, username) {
    set({ loading: true, error: null });
    try {
      const resolvedId = resolveDevUserId(devUserId);
      const session = await loginWithDevAuth(resolvedId, username ?? 'AungFarmer');
      useAppStore.getState().setSession(session);
      useAppStore.getState().setBackendReady(true);

      const layout = await fetchPlayerFarm(session.token, 'beginner_village');
      set({ layout, loading: false, error: null });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load farm world.';
      set({ loading: false, error: message });
    }
  },

  setBuildMenuOpen(open) {
    set((state) => ({
      buildMenuOpen: open,
      selectedPlotId: open ? null : state.selectedPlotId,
      selectedBuildingId: open ? null : state.selectedBuildingId,
    }));
  },

  selectPlot(plotId) {
    const { interactionMode } = get();
    if (interactionMode !== 'explore') return;
    set({
      selectedPlotId: plotId,
      selectedBuildingId: null,
      buildMenuOpen: false,
    });
  },

  selectBuilding(buildingId) {
    const { interactionMode } = get();
    if (interactionMode !== 'explore') return;
    set({
      selectedBuildingId: buildingId,
      selectedPlotId: null,
      buildMenuOpen: false,
    });
  },

  clearSelection() {
    set({
      selectedPlotId: null,
      selectedBuildingId: null,
      buildMenuOpen: false,
    });
  },

  startPlacingBuilding(buildingCode) {
    const { layout } = get();
    if (!layout) return;
    const rotation: BuildingRotation = 0;
    const { anchorX, anchorY } = findInitialValidAnchor(layout, buildingCode, rotation);
    const validation = computeDraftValidation(layout, buildingCode, anchorX, anchorY, rotation);

    set({
      buildMenuOpen: false,
      selectedPlotId: null,
      selectedBuildingId: null,
      interactionMode: 'placing',
      placementDraft: {
        mode: 'placing',
        buildingCode,
        anchorX,
        anchorY,
        rotation,
        validation,
      },
      toast: null,
    });
  },

  startMovingSelectedBuilding() {
    const { layout, selectedBuildingId } = get();
    if (!layout || !selectedBuildingId) return;
    const building = layout.buildings.find((b) => b.id === selectedBuildingId);
    if (!building) return;

    const validation = computeDraftValidation(
      layout,
      building.buildingCode,
      building.anchorX,
      building.anchorY,
      building.rotation,
      building.id,
    );

    set({
      interactionMode: 'moving',
      buildMenuOpen: false,
      selectedPlotId: null,
      placementDraft: {
        mode: 'moving',
        buildingCode: building.buildingCode,
        movingBuildingId: building.id,
        anchorX: building.anchorX,
        anchorY: building.anchorY,
        rotation: building.rotation,
        validation,
      },
      toast: null,
    });
  },

  updateDraftPosition(anchorX, anchorY) {
    const { layout, placementDraft } = get();
    if (!layout || !placementDraft) return;
    if (placementDraft.anchorX === anchorX && placementDraft.anchorY === anchorY) return;

    const validation = computeDraftValidation(
      layout,
      placementDraft.buildingCode,
      anchorX,
      anchorY,
      placementDraft.rotation,
      placementDraft.movingBuildingId,
    );

    set({
      placementDraft: {
        ...placementDraft,
        anchorX,
        anchorY,
        validation,
      },
    });
  },

  rotateDraft() {
    const { layout, placementDraft } = get();
    if (!layout || !placementDraft) return;
    const nextRotation = rotateClockwise(placementDraft.rotation);
    const validation = computeDraftValidation(
      layout,
      placementDraft.buildingCode,
      placementDraft.anchorX,
      placementDraft.anchorY,
      nextRotation,
      placementDraft.movingBuildingId,
    );

    set({
      placementDraft: {
        ...placementDraft,
        rotation: nextRotation,
        validation,
      },
    });
  },

  cancelPlacement() {
    set({
      interactionMode: 'explore',
      placementDraft: null,
    });
  },

  async confirmPlacement() {
    const { layout, placementDraft, saving } = get();
    const session = useAppStore.getState().session;
    if (!layout || !placementDraft || !session || saving) return;

    if (!placementDraft.validation.valid) {
      set({ toast: placementDraft.validation.message ?? 'Invalid placement location.' });
      return;
    }

    set({ saving: true, toast: null });
    try {
      if (placementDraft.mode === 'placing') {
        const res = await apiPlaceBuilding(session.token, {
          regionCode: layout.region.regionCode,
          buildingCode: placementDraft.buildingCode,
          anchorX: placementDraft.anchorX,
          anchorY: placementDraft.anchorY,
          rotation: placementDraft.rotation,
        });
        set({
          layout: res.layout,
          saving: false,
          interactionMode: 'explore',
          placementDraft: null,
          selectedBuildingId: res.buildingId ?? null,
          toast: 'Building placed and saved.',
        });
      } else if (placementDraft.movingBuildingId) {
        const res = await apiMoveBuilding(session.token, placementDraft.movingBuildingId, {
          anchorX: placementDraft.anchorX,
          anchorY: placementDraft.anchorY,
          rotation: placementDraft.rotation,
        });
        set({
          layout: res.layout,
          saving: false,
          interactionMode: 'explore',
          placementDraft: null,
          selectedBuildingId: res.buildingId ?? placementDraft.movingBuildingId,
          toast: 'Building moved and saved.',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save building placement.';
      set({ saving: false, toast: message });
    }
  },

  async rotateSelectedBuilding() {
    const { layout, selectedBuildingId, saving } = get();
    const session = useAppStore.getState().session;
    if (!layout || !selectedBuildingId || !session || saving) return;

    const building = layout.buildings.find((b) => b.id === selectedBuildingId);
    if (!building) return;

    const nextRotation = rotateClockwise(building.rotation);
    const validation = computeDraftValidation(
      layout,
      building.buildingCode,
      building.anchorX,
      building.anchorY,
      nextRotation,
      building.id,
    );
    if (!validation.valid) {
      set({ toast: validation.message ?? 'Cannot rotate building here — space blocked.' });
      return;
    }

    set({ saving: true, toast: null });
    try {
      const res = await apiRotateBuilding(session.token, building.id, {
        rotation: nextRotation,
      });
      set({
        layout: res.layout,
        saving: false,
        toast: `Rotated to ${nextRotation}°.`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to rotate building.';
      set({ saving: false, toast: message });
    }
  },

  async removeSelectedBuilding() {
    const { layout, selectedBuildingId, saving } = get();
    const session = useAppStore.getState().session;
    if (!layout || !selectedBuildingId || !session || saving) return;

    set({ saving: true, toast: null });
    try {
      const res = await apiRemoveBuilding(session.token, selectedBuildingId);
      set({
        layout: res.layout,
        saving: false,
        selectedBuildingId: null,
        toast: 'Building removed.',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to remove building.';
      set({ saving: false, toast: message });
    }
  },

  setPerfMetrics(perfMetrics) {
    set({ perfMetrics });
  },

  clearToast() {
    set({ toast: null });
  },
}));
