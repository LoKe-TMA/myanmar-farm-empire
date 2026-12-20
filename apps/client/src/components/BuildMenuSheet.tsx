import { PHASE2_BUILDING_CATALOG } from '@mfe/game-config';
import { useFarmStore } from '../store/useFarmStore.js';

export function BuildMenuSheet() {
  const buildMenuOpen = useFarmStore((s) => s.buildMenuOpen);
  const layout = useFarmStore((s) => s.layout);
  const startPlacingBuilding = useFarmStore((s) => s.startPlacingBuilding);
  const setBuildMenuOpen = useFarmStore((s) => s.setBuildMenuOpen);

  if (!buildMenuOpen || !layout) return null;

  return (
    <section
      data-testid="build-menu-sheet"
      aria-label="Building Selection"
      style={{
        position: 'absolute',
        left: 'max(10px, env(safe-area-inset-left))',
        right: 'max(10px, env(safe-area-inset-right))',
        bottom: 'max(12px, env(safe-area-inset-bottom))',
        maxWidth: 520,
        margin: '0 auto',
        background: 'rgba(20, 38, 27, 0.94)',
        border: '1px solid rgba(242, 193, 78, 0.5)',
        borderRadius: 16,
        padding: 12,
        boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
        zIndex: 20,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
        }}
      >
        <strong style={{ fontSize: 14, color: '#f7d87c' }}>Select Myanmar Building</strong>
        <button
          type="button"
          onClick={() => setBuildMenuOpen(false)}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#c8decb',
            fontSize: 13,
            cursor: 'pointer',
            padding: '4px 8px',
          }}
        >
          Close
        </button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 8,
        }}
      >
        {PHASE2_BUILDING_CATALOG.map((def) => {
          const count = layout.buildings.filter((b) => b.buildingCode === def.code).length;
          const maxed = count >= def.maxCount;
          return (
            <button
              key={def.code}
              type="button"
              data-testid={`build-option-${def.code}`}
              disabled={maxed}
              onClick={() => startPlacingBuilding(def.code)}
              style={{
                textAlign: 'left',
                padding: '10px 11px',
                borderRadius: 12,
                background: maxed ? 'rgba(60, 72, 64, 0.55)' : 'rgba(38, 69, 49, 0.92)',
                border: '1px solid rgba(164, 214, 174, 0.35)',
                color: '#f5f8f2',
                cursor: maxed ? 'not-allowed' : 'pointer',
                opacity: maxed ? 0.55 : 1,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 13 }}>{def.displayName}</div>
              <div style={{ fontSize: 11, color: '#bdd7c2', marginTop: 2 }}>
                {def.width}×{def.height} · {count}/{def.maxCount} placed
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
