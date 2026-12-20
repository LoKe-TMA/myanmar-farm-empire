import { useEffect, useRef } from 'react';
import { BuildMenuSheet } from './components/BuildMenuSheet.js';
import { PlacementBar } from './components/PlacementBar.js';
import { SelectionCard } from './components/SelectionCard.js';
import { StatusOverlay } from './components/StatusOverlay.js';
import { TopHud } from './components/TopHud.js';
import {
  mountFarmWorldEngine,
  type FarmWorldEngineHandle,
} from './engine/farm-world-engine.js';
import { useAppStore } from './store/useAppStore.js';
import { useFarmStore } from './store/useFarmStore.js';

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<FarmWorldEngineHandle | null>(null);

  const setRendererStatus = useAppStore((s) => s.setRendererStatus);
  const layout = useFarmStore((s) => s.layout);
  const selectedPlotId = useFarmStore((s) => s.selectedPlotId);
  const selectedBuildingId = useFarmStore((s) => s.selectedBuildingId);
  const placementDraft = useFarmStore((s) => s.placementDraft);
  const bootstrapFarm = useFarmStore((s) => s.bootstrapFarm);

  // Mount Three.js 3D world engine once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handle = mountFarmWorldEngine(el, {
      onReady: () => setRendererStatus('webgl2_ready'),
      onContextLost: () => setRendererStatus('context_lost'),
      onContextRestored: () => setRendererStatus('webgl2_ready'),
      onUnsupported: () => setRendererStatus('unsupported'),
      onSelectPlot: (plotId) => useFarmStore.getState().selectPlot(plotId),
      onSelectBuilding: (buildingId) => useFarmStore.getState().selectBuilding(buildingId),
      onClearSelection: () => useFarmStore.getState().clearSelection(),
      onPlacementCellMove: (x, y) => useFarmStore.getState().updateDraftPosition(x, y),
      onPerfSample: (sample) => useFarmStore.getState().setPerfMetrics(sample),
    });

    engineRef.current = handle;
    return () => {
      engineRef.current = null;
      handle.dispose();
    };
  }, [setRendererStatus]);

  // Bootstrap DevAuth session & load persisted farm layout from server
  useEffect(() => {
    void bootstrapFarm();
  }, [bootstrapFarm]);

  // Sync structured farm layout into 3D scene
  useEffect(() => {
    if (layout) {
      engineRef.current?.syncLayout(layout);
    }
  }, [layout]);

  // Sync plot/building selection highlight into 3D scene
  useEffect(() => {
    engineRef.current?.syncSelection(selectedPlotId, selectedBuildingId);
  }, [selectedPlotId, selectedBuildingId]);

  // Sync live placement/move preview into 3D scene
  useEffect(() => {
    engineRef.current?.syncPlacementDraft(placementDraft);
  }, [placementDraft]);

  return (
    <main
      style={{
        width: '100vw',
        height: '100dvh',
        position: 'relative',
        overflow: 'hidden',
        touchAction: 'none',
      }}
    >
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <TopHud />
      <BuildMenuSheet />
      <PlacementBar />
      <SelectionCard />
      <StatusOverlay />
    </main>
  );
}
