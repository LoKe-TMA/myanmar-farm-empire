import * as THREE from 'three';
import { MOBILE_RENDER_BUDGET } from '@mfe/game-config';

export interface WebGL2FoundationHandle {
  dispose: () => void;
}

export interface WebGL2FoundationCallbacks {
  onReady: () => void;
  onContextLost: () => void;
  onContextRestored: () => void;
  onUnsupported: () => void;
}

/**
 * Phase 1 Three.js WebGL2 bootstrap with mobile DPR cap and context-loss recovery.
 * Gameplay world, isometric camera controls, and 3D assets begin in Phase 2.
 */
export function mountWebGL2Foundation(
  container: HTMLElement,
  callbacks: WebGL2FoundationCallbacks,
): WebGL2FoundationHandle {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    callbacks.onUnsupported();
    return {
      dispose() {
        canvas.remove();
      },
    };
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    antialias: false,
    powerPreference: 'high-performance',
  });

  const dpr = Math.min(window.devicePixelRatio || 1, MOBILE_RENDER_BUDGET.maxDevicePixelRatio);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x1f3d2b, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  camera.position.set(0, 0, 10);

  const resize = () => {
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  };

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    callbacks.onContextLost();
  };

  const handleContextRestored = () => {
    resize();
    callbacks.onContextRestored();
  };

  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
  window.addEventListener('resize', resize);

  resize();
  callbacks.onReady();

  return {
    dispose() {
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      renderer.dispose();
      canvas.remove();
    },
  };
}
