import { describe, expect, it } from 'vitest';
import { useAppStore } from './useAppStore.js';

describe('Client foundation Zustand store', () => {
  it('tracks renderer status transitions cleanly', () => {
    expect(useAppStore.getState().rendererStatus).toBe('idle');
    useAppStore.getState().setRendererStatus('webgl2_ready');
    expect(useAppStore.getState().rendererStatus).toBe('webgl2_ready');
    useAppStore.getState().setRendererStatus('context_lost');
    expect(useAppStore.getState().rendererStatus).toBe('context_lost');
  });
});
