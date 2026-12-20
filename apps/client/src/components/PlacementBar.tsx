import { getBuildingDefinition } from '@mfe/game-config';
import { useFarmStore } from '../store/useFarmStore.js';

export function PlacementBar() {
  const draft = useFarmStore((s) => s.placementDraft);
  const saving = useFarmStore((s) => s.saving);
  const rotateDraft = useFarmStore((s) => s.rotateDraft);
  const confirmPlacement = useFarmStore((s) => s.confirmPlacement);
  const cancelPlacement = useFarmStore((s) => s.cancelPlacement);

  if (!draft) return null;

  const def = getBuildingDefinition(draft.buildingCode);
  const valid = draft.validation.valid;

  return (
    <section
      data-testid="placement-bar"
      aria-label="Placement Controls"
      style={{
        position: 'absolute',
        left: 'max(10px, env(safe-area-inset-left))',
        right: 'max(10px, env(safe-area-inset-right))',
        bottom: 'max(12px, env(safe-area-inset-bottom))',
        maxWidth: 460,
        margin: '0 auto',
        background: 'rgba(18, 34, 24, 0.95)',
        border: `1.5px solid ${valid ? '#3ee07f' : '#ff6363'}`,
        borderRadius: 16,
        padding: 12,
        boxShadow: '0 8px 26px rgba(0,0,0,0.45)',
        zIndex: 25,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#f7d87c' }}>
            {draft.mode === 'moving' ? 'Moving' : 'Placing'}: {def.displayName}
          </div>
          <div style={{ fontSize: 11, color: '#c9decb', marginTop: 2 }}>
            Tile ({draft.anchorX}, {draft.anchorY}) · Rot {draft.rotation}° · Tap ground to move
          </div>
        </div>
        <span
          data-testid="placement-validity-badge"
          style={{
            fontSize: 11,
            fontWeight: 700,
            padding: '4px 8px',
            borderRadius: 999,
            background: valid ? 'rgba(46, 229, 116, 0.2)' : 'rgba(255, 75, 75, 0.22)',
            color: valid ? '#6cf7a1' : '#ff9494',
            whiteSpace: 'nowrap',
          }}
        >
          {valid ? 'Valid' : 'Invalid'}
        </span>
      </div>

      {!valid && draft.validation.message && (
        <div
          data-testid="placement-error-msg"
          style={{ fontSize: 11, color: '#ff9e9e', marginBottom: 8 }}
        >
          {draft.validation.message}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          data-testid="btn-draft-rotate"
          disabled={saving}
          onClick={rotateDraft}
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
          data-testid="btn-draft-cancel"
          disabled={saving}
          onClick={cancelPlacement}
          style={{
            flex: 1,
            padding: '10px 8px',
            borderRadius: 10,
            border: '1px solid rgba(255,255,255,0.2)',
            background: '#4a3030',
            color: '#ffd9d9',
            fontWeight: 600,
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="btn-draft-confirm"
          disabled={!valid || saving}
          onClick={() => void confirmPlacement()}
          style={{
            flex: 1.2,
            padding: '10px 8px',
            borderRadius: 10,
            border: 'none',
            background: valid ? '#2ecc71' : '#4a5a50',
            color: valid ? '#0b2213' : '#b4c2b8',
            fontWeight: 700,
            fontSize: 13,
            cursor: !valid || saving ? 'not-allowed' : 'pointer',
          }}
        >
          {saving ? 'Saving...' : 'Confirm'}
        </button>
      </div>
    </section>
  );
}
