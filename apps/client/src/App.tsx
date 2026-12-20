import { useEffect, useRef } from 'react';
import { MOBILE_RENDER_BUDGET } from '@mfe/game-config';
import { mountWebGL2Foundation } from './engine/webgl2-foundation.js';
import { useAppStore } from './store/useAppStore.js';

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererStatus = useAppStore((s) => s.rendererStatus);
  const setRendererStatus = useAppStore((s) => s.setRendererStatus);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handle = mountWebGL2Foundation(el, {
      onReady: () => setRendererStatus('webgl2_ready'),
      onContextLost: () => setRendererStatus('context_lost'),
      onContextRestored: () => setRendererStatus('webgl2_ready'),
      onUnsupported: () => setRendererStatus('unsupported'),
    });

    return () => {
      handle.dispose();
    };
  }, [setRendererStatus]);

  return (
    <main style={{ width: '100vw', height: '100vh', position: 'relative', overflow: 'hidden' }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <aside
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(15, 28, 19, 0.86)',
          border: '1px solid rgba(132, 204, 152, 0.3)',
          fontSize: 13,
        }}
      >
        <strong>Myanmar Farm Empire — Phase 1 Foundation</strong>
        <div>Renderer: {rendererStatus}</div>
        <div>
          Target Budget: {MOBILE_RENDER_BUDGET.targetFps} FPS / DPR &le;{' '}
          {MOBILE_RENDER_BUDGET.maxDevicePixelRatio}
        </div>
      </aside>
    </main>
  );
}
