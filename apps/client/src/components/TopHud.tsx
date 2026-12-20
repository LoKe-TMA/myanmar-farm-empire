import { useAppStore } from '../store/useAppStore.js';
import { useFarmStore } from '../store/useFarmStore.js';

export function TopHud() {
  const session = useAppStore((s) => s.session);
  const layout = useFarmStore((s) => s.layout);
  const interactionMode = useFarmStore((s) => s.interactionMode);
  const buildMenuOpen = useFarmStore((s) => s.buildMenuOpen);
  const setBuildMenuOpen = useFarmStore((s) => s.setBuildMenuOpen);
  const perfMetrics = useFarmStore((s) => s.perfMetrics);

  return (
    <header
      style={{
        position: 'absolute',
        top: 'max(10px, env(safe-area-inset-top))',
        left: 'max(10px, env(safe-area-inset-left))',
        right: 'max(10px, env(safe-area-inset-right))',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        pointerEvents: 'none',
        zIndex: 10,
      }}
    >
      <div
        data-testid="hud-farm-info"
        style={{
          pointerEvents: 'auto',
          background: 'rgba(22, 42, 29, 0.88)',
          border: '1px solid rgba(242, 193, 78, 0.45)',
          borderRadius: 12,
          padding: '8px 12px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.28)',
          backdropFilter: 'blur(6px)',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 14, color: '#f7d87c', lineHeight: 1.2 }}>
          Myanmar Farm Empire
        </div>
        <div style={{ fontSize: 11, color: '#d7e8d8', marginTop: 2 }}>
          {session ? session.username : 'Connecting...'} · Beginner Village
          {layout ? ` · ${layout.buildings.length} Buildings · ${layout.plots.length} Plots` : ''}
        </div>
        {perfMetrics.fps > 0 && (
          <div style={{ fontSize: 10, color: '#9ec4a3', marginTop: 2 }}>
            {perfMetrics.fps} FPS · {perfMetrics.drawCalls} calls
          </div>
        )}
      </div>

      <button
        type="button"
        data-testid="btn-open-build-menu"
        disabled={!layout || interactionMode !== 'explore'}
        onClick={() => setBuildMenuOpen(!buildMenuOpen)}
        style={{
          pointerEvents: 'auto',
          background: buildMenuOpen ? '#d98a2b' : '#e0a43b',
          color: '#1b1407',
          border: '2px solid #fff0c2',
          borderRadius: 12,
          padding: '10px 16px',
          fontWeight: 700,
          fontSize: 14,
          cursor: !layout || interactionMode !== 'explore' ? 'not-allowed' : 'pointer',
          opacity: !layout || interactionMode !== 'explore' ? 0.55 : 1,
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
        }}
      >
        {buildMenuOpen ? 'Close' : '+ Build'}
      </button>
    </header>
  );
}
