import { create } from 'zustand';
import type { AuthSession } from '@mfe/shared';

export type RendererStatus = 'idle' | 'webgl2_ready' | 'context_lost' | 'unsupported';

export interface AppFoundationState {
  rendererStatus: RendererStatus;
  backendReady: boolean;
  session: AuthSession | null;
  setRendererStatus: (status: RendererStatus) => void;
  setBackendReady: (ready: boolean) => void;
  setSession: (session: AuthSession | null) => void;
}

export const useAppStore = create<AppFoundationState>((set) => ({
  rendererStatus: 'idle',
  backendReady: false,
  session: null,
  setRendererStatus: (rendererStatus) => set({ rendererStatus }),
  setBackendReady: (backendReady) => set({ backendReady }),
  setSession: (session) => set({ session }),
}));
