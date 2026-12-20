import * as THREE from 'three';

export interface IsometricCameraBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minZoom: number;
  maxZoom: number;
}

export interface CameraInputCallbacks {
  onTap: (clientX: number, clientY: number) => void;
  onPointerMove?: (clientX: number, clientY: number) => void;
}

const TAP_MAX_DISTANCE_PX = 10;
const BASE_FRUSTUM_HALF_HEIGHT = 9.5;
const CAMERA_DISTANCE = 28;

/**
 * Real Three.js OrthographicCamera controller tuned for Clash-of-Clans-style
 * isometric/oblique farm management on mobile touchscreens and desktop mice.
 * - Mobile: 1-finger drag to pan, 2-finger pinch to zoom, prevents browser scroll
 * - Desktop: mouse drag to pan, mouse wheel to zoom
 * - Smooth damped interpolation with world boundary & zoom clamping
 */
export class IsometricCameraController {
  readonly camera: THREE.OrthographicCamera;
  private readonly domElement: HTMLCanvasElement;
  private readonly bounds: IsometricCameraBounds;
  private readonly callbacks: CameraInputCallbacks;

  private target = new THREE.Vector3(7.5, 0, 7.5);
  private desiredTarget = new THREE.Vector3(7.5, 0, 7.5);
  private currentZoom = 0.82;
  private desiredZoom = 0.82;
  private initializedAspect = false;
  private aspect = 1;

  // Isometric camera basis vectors projected onto world XZ ground plane
  private readonly rightDir = new THREE.Vector3();
  private readonly forwardGroundDir = new THREE.Vector3();
  private readonly cameraOffset = new THREE.Vector3(1, 1.05, 1)
    .normalize()
    .multiplyScalar(CAMERA_DISTANCE);

  // Pointer & multi-touch state
  private activePointers = new Map<number, { x: number; y: number }>();
  private dragStartPos: { x: number; y: number } | null = null;
  private lastSinglePos: { x: number; y: number } | null = null;
  private maxDragDistance = 0;
  private lastPinchDistance: number | null = null;
  private isPinching = false;

  constructor(
    domElement: HTMLCanvasElement,
    bounds: IsometricCameraBounds,
    callbacks: CameraInputCallbacks,
  ) {
    this.domElement = domElement;
    this.bounds = bounds;
    this.callbacks = callbacks;

    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 120);
    this.updateCameraTransform();

    // Prevent browser scroll/pinch gestures on mobile WebView
    this.domElement.style.touchAction = 'none';

    this.domElement.addEventListener('pointerdown', this.handlePointerDown, { passive: false });
    this.domElement.addEventListener('pointermove', this.handlePointerMove, { passive: false });
    this.domElement.addEventListener('pointerup', this.handlePointerUp, { passive: false });
    this.domElement.addEventListener('pointercancel', this.handlePointerUp, { passive: false });
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    this.domElement.addEventListener('touchmove', this.preventTouchScroll, { passive: false });
  }

  resize(width: number, height: number): void {
    this.aspect = Math.max(width, 1) / Math.max(height, 1);
    if (!this.initializedAspect) {
      this.initializedAspect = true;
      const initialZoom = this.aspect < 0.75 ? 0.72 : 1.0;
      this.currentZoom = initialZoom;
      this.desiredZoom = initialZoom;
    }
    this.updateProjection();
  }

  update(deltaSeconds: number): void {
    const smooth = 1 - Math.exp(-Math.min(deltaSeconds, 0.1) * 14);
    this.target.lerp(this.desiredTarget, smooth);
    this.currentZoom += (this.desiredZoom - this.currentZoom) * smooth;
    this.updateCameraTransform();
    this.updateProjection();
  }

  getState(): { targetX: number; targetZ: number; zoom: number } {
    return {
      targetX: this.target.x,
      targetZ: this.target.z,
      zoom: this.currentZoom,
    };
  }

  setView(targetX: number, targetZ: number, zoom?: number): void {
    this.desiredTarget.x = THREE.MathUtils.clamp(targetX, this.bounds.minX, this.bounds.maxX);
    this.desiredTarget.z = THREE.MathUtils.clamp(targetZ, this.bounds.minZ, this.bounds.maxZ);
    if (typeof zoom === 'number') {
      this.desiredZoom = THREE.MathUtils.clamp(zoom, this.bounds.minZoom, this.bounds.maxZoom);
    }
  }

  private updateCameraTransform(): void {
    this.camera.position.copy(this.target).add(this.cameraOffset);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();

    // Recompute ground-plane pan axes from current camera orientation
    this.rightDir.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.rightDir.y = 0;
    this.rightDir.normalize();

    this.forwardGroundDir.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.forwardGroundDir.y = 0;
    this.forwardGroundDir.normalize();
  }

  private updateProjection(): void {
    const halfH = BASE_FRUSTUM_HALF_HEIGHT;
    const halfW = halfH * this.aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.zoom = this.currentZoom;
    this.camera.updateProjectionMatrix();
  }

  private panByScreenPixels(dx: number, dy: number): void {
    const viewportHeight = Math.max(this.domElement.clientHeight, 1);
    const worldPerPixel = (BASE_FRUSTUM_HALF_HEIGHT * 2) / (viewportHeight * this.currentZoom);

    // Dragging right moves world right (camera target moves left)
    this.desiredTarget.addScaledVector(this.rightDir, -dx * worldPerPixel);
    // Dragging down moves world down (camera target moves forward/up along ground)
    this.desiredTarget.addScaledVector(this.forwardGroundDir, dy * worldPerPixel * 1.45);

    this.desiredTarget.x = THREE.MathUtils.clamp(
      this.desiredTarget.x,
      this.bounds.minX,
      this.bounds.maxX,
    );
    this.desiredTarget.z = THREE.MathUtils.clamp(
      this.desiredTarget.z,
      this.bounds.minZ,
      this.bounds.maxZ,
    );
  }

  private adjustZoomByFactor(factor: number): void {
    this.desiredZoom = THREE.MathUtils.clamp(
      this.desiredZoom * factor,
      this.bounds.minZoom,
      this.bounds.maxZoom,
    );
  }

  private preventTouchScroll = (event: TouchEvent): void => {
    event.preventDefault();
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1) return;
    event.preventDefault();

    try {
      this.domElement.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in headless tests may not have an active browser pointer
    }

    this.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.activePointers.size === 1) {
      this.dragStartPos = { x: event.clientX, y: event.clientY };
      this.lastSinglePos = { x: event.clientX, y: event.clientY };
      this.maxDragDistance = 0;
      this.isPinching = false;
      this.lastPinchDistance = null;
    } else if (this.activePointers.size === 2) {
      this.isPinching = true;
      this.dragStartPos = null;
      this.lastSinglePos = null;
      this.lastPinchDistance = this.computePinchDistance();
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.activePointers.size === 0) {
      this.callbacks.onPointerMove?.(event.clientX, event.clientY);
      return;
    }

    if (!this.activePointers.has(event.pointerId)) return;
    event.preventDefault();

    this.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (this.activePointers.size === 2) {
      const dist = this.computePinchDistance();
      if (this.lastPinchDistance !== null && this.lastPinchDistance > 4 && dist > 4) {
        this.adjustZoomByFactor(dist / this.lastPinchDistance);
      }
      this.lastPinchDistance = dist;
      return;
    }

    if (this.activePointers.size === 1 && this.lastSinglePos) {
      const dx = event.clientX - this.lastSinglePos.x;
      const dy = event.clientY - this.lastSinglePos.y;
      this.lastSinglePos = { x: event.clientX, y: event.clientY };

      if (this.dragStartPos) {
        const totalDist = Math.hypot(
          event.clientX - this.dragStartPos.x,
          event.clientY - this.dragStartPos.y,
        );
        if (totalDist > this.maxDragDistance) {
          this.maxDragDistance = totalDist;
        }
      }

      if (this.maxDragDistance >= TAP_MAX_DISTANCE_PX) {
        this.panByScreenPixels(dx, dy);
      }
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const wasSingle = this.activePointers.size === 1;
    const wasTap =
      wasSingle &&
      !this.isPinching &&
      this.dragStartPos !== null &&
      this.maxDragDistance < TAP_MAX_DISTANCE_PX;

    this.activePointers.delete(event.pointerId);
    try {
      if (this.domElement.hasPointerCapture(event.pointerId)) {
        this.domElement.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic capture release errors
    }

    if (this.activePointers.size === 0) {
      this.lastSinglePos = null;
      this.dragStartPos = null;
      this.lastPinchDistance = null;
      if (wasTap) {
        this.callbacks.onTap(event.clientX, event.clientY);
      }
      this.isPinching = false;
    } else if (this.activePointers.size === 1) {
      const remaining = Array.from(this.activePointers.values())[0]!;
      this.lastSinglePos = { x: remaining.x, y: remaining.y };
      this.lastPinchDistance = null;
    }
  };

  private handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    this.adjustZoomByFactor(factor);
  };

  private computePinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
  }

  dispose(): void {
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handleWheel);
    this.domElement.removeEventListener('touchmove', this.preventTouchScroll);
  }
}
