import { useEffect } from 'react';
import { useAppStore } from '../store/useAppStore.js';
import { useFarmStore } from '../store/useFarmStore.js';

export function StatusOverlay() {
  const rendererStatus = useAppStore((s) => s.rendererStatus);
  const loading = useFarmStore((s) => s.loading);
  const error = useFarmStore((s) => s.error);
  const toast = useFarmStore((s) => s.toast);
  const clearToast = useFarmStore((s) => s.clearToast);
  const bootstrapFarm = useFarmStore((s) => s.bootstrapFarm);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(clearToast, 3200);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  return (
    <>
      {toast && (
        <div
          data-testid="farm-toast"
          style={{
            position: 'absolute',
            top: 'calc(max(10px, env(safe-area-inset-top)) + 68px)',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(18, 36, 24, 0.92)',
            border: '1px solid rgba(242, 193, 78, 0.5)',
            color: '#f7f8f2',
            padding: '8px 14px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 600,
            zIndex: 30,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {toast}
        </div>
      )}

      {(loading || error || rendererStatus === 'context_lost' || rendererStatus === 'unsupported') && (
        <div
          data-testid="status-overlay"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(13, 26, 18, 0.78)',
            zIndex: 40,
            padding: 20,
          }}
        >
          <div
            style={{
              maxWidth: 360,
              background: '#172d1f',
              border: '1px solid rgba(242, 193, 78, 0.45)',
              borderRadius: 16,
              padding: 18,
              textAlign: 'center',
            }}
          >
            {rendererStatus === 'unsupported' && (
              <>
                <strong style={{ color: '#ff9494' }}>WebGL2 Not Supported</strong>
                <p style={{ fontSize: 13, color: '#d7e8d8', margin: '8px 0 0' }}>
                  This device WebView does not support WebGL2 required for the 3D farm world.
                </p>
              </>
            )}

            {rendererStatus === 'context_lost' && (
              <>
                <strong style={{ color: '#f7d87c' }}>Restoring 3D Graphics...</strong>
                <p style={{ fontSize: 13, color: '#d7e8d8', margin: '8px 0 0' }}>
                  WebGL context was interrupted. Waiting for automatic GPU recovery.
                </p>
              </>
            )}

            {loading && rendererStatus !== 'unsupported' && rendererStatus !== 'context_lost' && (
              <>
                <strong style={{ color: '#f7d87c' }}>Loading Myanmar Farm World...</strong>
                <p style={{ fontSize: 13, color: '#d7e8d8', margin: '8px 0 0' }}>
                  Syncing your village layout from the server.
                </p>
              </>
            )}

            {!loading && error && (
              <>
                <strong style={{ color: '#ff9494' }}>Could Not Load Farm</strong>
                <p style={{ fontSize: 13, color: '#d7e8d8', margin: '8px 0 12px' }}>{error}</p>
                <button
                  type="button"
                  onClick={() => void bootstrapFarm()}
                  style={{
                    padding: '9px 16px',
                    borderRadius: 10,
                    border: 'none',
                    background: '#e0a43b',
                    color: '#1b1407',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Retry
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
