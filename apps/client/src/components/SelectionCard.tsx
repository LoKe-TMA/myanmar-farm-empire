import { getBuildingDefinition } from '@mfe/game-config';
import { useFarmStore } from '../store/useFarmStore.js';

export function SelectionCard() {
  const layout = useFarmStore((s) => s.layout);
  const selectedPlotId = useFarmStore((s) => s.selectedPlotId);
  const selectedBuildingId = useFarmStore((s) => s.selectedBuildingId);
  const interactionMode = useFarmStore((s) => s.interactionMode);
  const saving = useFarmStore((s) => s.saving);
  const clearSelection = useFarmStore((s) => s.clearSelection);
  const startMovingSelectedBuilding = useFarmStore((s) => s.startMovingSelectedBuilding);
  const rotateSelectedBuilding = useFarmStore((s) => s.rotateSelectedBuilding);
  const removeSelectedBuilding = useFarmStore((s) => s.removeSelectedBuilding);

  if (!layout || interactionMode !== 'explore') return null;

  if (selectedPlotId) {
    const plot = layout.plots.find((p) => p.id === selectedPlotId);
    if (!plot) return null;

    return (
      <section
        data-testid="plot-selection-card"
        aria-label="Selected Plot"
        style={{
          position: 'absolute',
          left: 'max(10px, env(safe-area-inset-left))',
          right: 'max(10px, env(safe-area-inset-right))',
          bottom: 'max(12px, env(safe-area-inset-bottom))',
          maxWidth: 420,
          margin: '0 auto',
          background: 'rgba(20, 38, 27, 0.94)',
          border: '1.5px solid #ffd54f',
          borderRadius: 16,
          padding: 12,
          boxShadow: '0 8px 24px rgba(0,0,0,0.42)',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#f7d87c' }}>
              Farmland Plot ({plot.x}, {plot.y})
            </div>
            <div
              data-testid="plot-state-value"
              style={{ fontSize: 12, color: '#d7e8d8', marginTop: 3 }}
            >
              State: <strong>{plot.simpleState}</strong> · Fertility: {plot.soilFertility}%
            </div>
          </div>
          <button
            type="button"
            data-testid="btn-deselect-plot"
            onClick={clearSelection}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: '#2b4f39',
              color: '#fff',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Deselect
          </button>
        </div>
      </section>
    );
  }

  if (selectedBuildingId) {
    const building = layout.buildings.find((b) => b.id === selectedBuildingId);
    if (!building) return null;
    const def = getBuildingDefinition(building.buildingCode);

    return (
      <section
        data-testid="building-selection-card"
        aria-label="Selected Building"
        style={{
          position: 'absolute',
          left: 'max(10px, env(safe-area-inset-left))',
          right: 'max(10px, env(safe-area-inset-right))',
          bottom: 'max(12px, env(safe-area-inset-bottom))',
          maxWidth: 460,
          margin: '0 auto',
          background: 'rgba(20, 38, 27, 0.94)',
          border: '1.5px solid #ffd54f',
          borderRadius: 16,
          padding: 12,
          boxShadow: '0 8px 24px rgba(0,0,0,0.42)',
          zIndex: 20,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 10,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#f7d87c' }}>{def.displayName}</div>
            <div
              data-testid="selected-building-meta"
              style={{ fontSize: 12, color: '#c8decb', marginTop: 2 }}
            >
              Tile ({building.anchorX}, {building.anchorY}) · Rot {building.rotation}° ·{' '}
              {building.width}×{building.height}
            </div>
          </div>
          <button
            type="button"
            data-testid="btn-deselect-building"
            onClick={clearSelection}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#c8decb',
              fontSize: 12,
              cursor: 'pointer',
              padding: '4px 8px',
            }}
          >
            Close
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            data-testid="btn-building-move"
            disabled={saving}
            onClick={startMovingSelectedBuilding}
            style={{
              flex: 1,
              padding: '10px 8px',
              borderRadius: 10,
              border: 'none',
              background: '#e0a43b',
              color: '#1b1407',
              fontWeight: 700,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Move
          </button>
          <button
            type="button"
            data-testid="btn-building-rotate"
            disabled={saving}
            onClick={() => void rotateSelectedBuilding()}
            style={{
              flex: 1,
              padding: '10px 8px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.2)',
              background: '#2b4f39',
              color: '#fff',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Rotate 90°
          </button>
          <button
            type="button"
            data-testid="btn-building-remove"
            disabled={saving}
            onClick={() => void removeSelectedBuilding()}
            style={{
              flex: 1,
              padding: '10px 8px',
              borderRadius: 10,
              border: '1px solid rgba(255, 130, 130, 0.35)',
              background: '#6e2828',
              color: '#ffe0e0',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Remove
          </button>
        </div>
      </section>
    );
  }

  return null;
}
