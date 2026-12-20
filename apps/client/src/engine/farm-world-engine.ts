import * as THREE from 'three';
import { MOBILE_RENDER_BUDGET } from '@mfe/game-config';
import {
  getRotatedFootprint,
  type BuildingCode,
  type FarmLayoutResponse,
} from '@mfe/shared';
import type { PlacementDraft, RenderPerformanceSnapshot } from '../store/useFarmStore.js';
import { IsometricCameraController } from './camera-controller.js';
import { createFarmMaterialLibrary, type FarmMaterialLibrary } from './materials.js';
import {
  buildBuildingModel,
  buildRainTree,
  buildToddyPalm,
  disposeObject3DGeometries,
} from './myanmar-models.js';

export interface FarmWorldEngineCallbacks {
  onReady: () => void;
  onContextLost: () => void;
  onContextRestored: () => void;
  onUnsupported: () => void;
  onSelectPlot: (plotId: string) => void;
  onSelectBuilding: (buildingId: string) => void;
  onClearSelection: () => void;
  onPlacementCellMove: (gridX: number, gridY: number) => void;
  onPerfSample: (sample: RenderPerformanceSnapshot) => void;
}

export interface FarmWorldEngineDebugHandle {
  getCameraState: () => { targetX: number; targetZ: number; zoom: number };
  projectGridToScreen: (gridX: number, gridY: number) => { x: number; y: number };
  getRenderInfo: () => {
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    fps: number;
  };
}

declare global {
  interface Window {
    __MFE_ENGINE__?: FarmWorldEngineDebugHandle;
  }
}

export interface FarmWorldEngineHandle {
  syncLayout: (layout: FarmLayoutResponse) => void;
  syncSelection: (selectedPlotId: string | null, selectedBuildingId: string | null) => void;
  syncPlacementDraft: (draft: PlacementDraft | null) => void;
  dispose: () => void;
}

const TILE_SIZE = 1;
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function footprintCenter(
  anchorX: number,
  anchorY: number,
  baseWidth: number,
  baseHeight: number,
  rotation: 0 | 90 | 180 | 270,
): { cx: number; cz: number; width: number; height: number } {
  const { width, height } = getRotatedFootprint(baseWidth, baseHeight, rotation);
  return {
    cx: anchorX + width / 2,
    cz: anchorY + height / 2,
    width,
    height,
  };
}

export function mountFarmWorldEngine(
  container: HTMLElement,
  callbacks: FarmWorldEngineCallbacks,
): FarmWorldEngineHandle {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.setAttribute('data-testid', 'farm-3d-canvas');
  container.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    callbacks.onUnsupported();
    return {
      syncLayout() {},
      syncSelection() {},
      syncPlacementDraft() {},
      dispose() {
        canvas.remove();
      },
    };
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    antialias: true,
    powerPreference: 'high-performance',
  });
  const dpr = Math.min(window.devicePixelRatio || 1, MOBILE_RENDER_BUDGET.maxDevicePixelRatio);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x8ecae6, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9ed4ec, 38, 78);

  const materials: FarmMaterialLibrary = createFarmMaterialLibrary();

  // Warm sunlit tropical Myanmar lighting
  const hemiLight = new THREE.HemisphereLight(0xfff8e7, 0x4f7a3e, 0.85);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1d0, 1.15);
  sunLight.position.set(18, 26, 14);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 1024;
  sunLight.shadow.mapSize.height = 1024;
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 65;
  sunLight.shadow.camera.left = -14;
  sunLight.shadow.camera.right = 14;
  sunLight.shadow.camera.top = 14;
  sunLight.shadow.camera.bottom = -14;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);

  // Scene layers
  const environmentGroup = new THREE.Group();
  const terrainGroup = new THREE.Group();
  const plotsGroup = new THREE.Group();
  const buildingsGroup = new THREE.Group();
  const selectionGroup = new THREE.Group();
  const previewGroup = new THREE.Group();
  scene.add(
    environmentGroup,
    terrainGroup,
    plotsGroup,
    buildingsGroup,
    selectionGroup,
    previewGroup,
  );

  // Build surrounding Myanmar countryside scenery once
  const lotusGroup = new THREE.Group();
  buildCountrysideScenery(environmentGroup, lotusGroup, materials);

  // State tracked inside engine (zero React per-frame updates)
  let currentLayout: FarmLayoutResponse | null = null;
  let currentDraft: PlacementDraft | null = null;
  let selectedPlotId: string | null = null;
  let selectedBuildingId: string | null = null;
  let previewModelCode: BuildingCode | null = null;
  let previewModel: THREE.Group | null = null;
  let contextLost = false;
  let disposed = false;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();

  const screenToGrid = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, cameraController.camera);
    if (!raycaster.ray.intersectPlane(GROUND_PLANE, hitPoint)) return null;
    return {
      x: Math.floor(hitPoint.x / TILE_SIZE),
      y: Math.floor(hitPoint.z / TILE_SIZE),
    };
  };

  const findTaggedAncestor = (
    obj: THREE.Object3D | null,
    key: 'plotId' | 'buildingId',
  ): string | null => {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const val = cur.userData[key];
      if (typeof val === 'string') return val;
      cur = cur.parent;
    }
    return null;
  };

  const handleTap = (clientX: number, clientY: number) => {
    if (!currentLayout) return;

    // In placement or move mode, tapping moves the preview to the tapped tile
    if (currentDraft) {
      const cell = screenToGrid(clientX, clientY);
      if (cell) {
        const clampedX = THREE.MathUtils.clamp(cell.x, 0, currentLayout.region.gridWidth - 1);
        const clampedY = THREE.MathUtils.clamp(cell.y, 0, currentLayout.region.gridHeight - 1);
        callbacks.onPlacementCellMove(clampedX, clampedY);
      }
      return;
    }

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, cameraController.camera);

    // 1. Check buildings first (taller 3D objects)
    const buildingHits = raycaster.intersectObjects(buildingsGroup.children, true);
    if (buildingHits.length > 0) {
      const bId = findTaggedAncestor(buildingHits[0]!.object, 'buildingId');
      if (bId) {
        callbacks.onSelectBuilding(bId);
        return;
      }
    }

    // 2. Check interactive farm plots (instanced raycast -> plotId)
    const plotHits = raycaster.intersectObjects(plotsGroup.children, true);
    if (plotHits.length > 0) {
      const hit = plotHits[0]!;
      let pId: string | null = null;
      if (typeof hit.instanceId === 'number') {
        if (hit.object.userData.isPlotInstanced) {
          pId = plotIdsByInstance[hit.instanceId] ?? null;
        } else if (hit.object.userData.isPlotFurrowInstanced) {
          pId = plotIdsByInstance[Math.floor(hit.instanceId / 4)] ?? null;
        }
      } else {
        pId = findTaggedAncestor(hit.object, 'plotId');
      }
      if (pId) {
        callbacks.onSelectPlot(pId);
        return;
      }
    }

    // 3. Tapping invalid/empty ground clears selection
    callbacks.onClearSelection();
  };

  const handleHoverMove = (clientX: number, clientY: number) => {
    if (!currentLayout || !currentDraft) return;
    const cell = screenToGrid(clientX, clientY);
    if (!cell) return;
    if (
      cell.x >= 0 &&
      cell.y >= 0 &&
      cell.x < currentLayout.region.gridWidth &&
      cell.y < currentLayout.region.gridHeight
    ) {
      callbacks.onPlacementCellMove(cell.x, cell.y);
    }
  };

  const cameraController = new IsometricCameraController(
    canvas,
    {
      minX: 1,
      maxX: 15,
      minZ: 1,
      maxZ: 15,
      minZoom: 0.55,
      maxZoom: 2.4,
    },
    {
      onTap: handleTap,
      onPointerMove: handleHoverMove,
    },
  );

  const clearGroup = (group: THREE.Group) => {
    while (group.children.length > 0) {
      const child = group.children[0]!;
      group.remove(child);
      disposeObject3DGeometries(child);
    }
  };

  const rebuildTerrain = (layout: FarmLayoutResponse) => {
    clearGroup(terrainGroup);

    const byTerrain = {
      GRASS: [] as Array<{ x: number; y: number }>,
      SOIL: [] as Array<{ x: number; y: number }>,
      PATH: [] as Array<{ x: number; y: number }>,
      WATER: [] as Array<{ x: number; y: number }>,
    };

    for (const tile of layout.tiles) {
      byTerrain[tile.terrainType].push({ x: tile.x, y: tile.y });
    }

    const dummy = new THREE.Object3D();
    const createInstancedLayer = (
      coords: Array<{ x: number; y: number }>,
      material: THREE.Material,
      height: number,
      yPos: number,
      size = 0.985,
    ) => {
      if (coords.length === 0) return;
      const geo = new THREE.BoxGeometry(size, height, size);
      const mesh = new THREE.InstancedMesh(geo, material, coords.length);
      mesh.receiveShadow = true;
      coords.forEach((c, idx) => {
        dummy.position.set(c.x + 0.5, yPos, c.y + 0.5);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      terrainGroup.add(mesh);
    };

    createInstancedLayer(byTerrain.GRASS, materials.grassLight, 0.16, -0.08);
    createInstancedLayer(byTerrain.SOIL, materials.soilBase, 0.16, -0.08);
    createInstancedLayer(byTerrain.PATH, materials.pathDirt, 0.17, -0.075, 0.96);
    createInstancedLayer(byTerrain.WATER, materials.waterPond, 0.1, -0.1, 1.0);
  };

  let plotIdsByInstance: string[] = [];

  const rebuildPlots = (layout: FarmLayoutResponse) => {
    clearGroup(plotsGroup);
    plotIdsByInstance = layout.plots.map((p) => p.id);
    if (layout.plots.length === 0) return;

    const dummy = new THREE.Object3D();
    // 1. Instanced plot earthen border frames (1 draw call for all plots)
    const frameMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.92, 0.08, 0.92),
      materials.plotFrame,
      layout.plots.length,
    );
    frameMesh.receiveShadow = true;
    frameMesh.userData.isPlotInstanced = true;
    layout.plots.forEach((plot, idx) => {
      dummy.position.set(plot.x + 0.5, 0.04, plot.y + 0.5);
      dummy.updateMatrix();
      frameMesh.setMatrixAt(idx, dummy.matrix);
    });
    frameMesh.instanceMatrix.needsUpdate = true;
    plotsGroup.add(frameMesh);

    // 2. Instanced tilled soil furrows (1 draw call for all furrows across all plots)
    const offsets = [-0.27, -0.09, 0.09, 0.27];
    const furrowMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.78, 0.07, 0.12),
      materials.plotFurrow,
      layout.plots.length * offsets.length,
    );
    furrowMesh.receiveShadow = true;
    furrowMesh.userData.isPlotFurrowInstanced = true;
    let fIdx = 0;
    for (const plot of layout.plots) {
      for (const off of offsets) {
        dummy.position.set(plot.x + 0.5, 0.09, plot.y + 0.5 + off);
        dummy.updateMatrix();
        furrowMesh.setMatrixAt(fIdx, dummy.matrix);
        fIdx += 1;
      }
    }
    furrowMesh.instanceMatrix.needsUpdate = true;
    plotsGroup.add(furrowMesh);
  };

  const rebuildBuildings = (layout: FarmLayoutResponse) => {
    clearGroup(buildingsGroup);
    for (const b of layout.buildings) {
      const model = buildBuildingModel(b.buildingCode, materials);
      const { cx, cz } = footprintCenter(b.anchorX, b.anchorY, b.width, b.height, b.rotation);
      model.position.set(cx, 0, cz);
      model.rotation.y = -(b.rotation * Math.PI) / 180;
      model.userData.buildingId = b.id;
      // Dim original building slightly while it is actively being moved
      model.visible = !(
        currentDraft &&
        currentDraft.mode === 'moving' &&
        currentDraft.movingBuildingId === b.id
      );
      buildingsGroup.add(model);
    }
  };

  const rebuildSelectionHighlight = () => {
    clearGroup(selectionGroup);
    if (!currentLayout) return;

    if (selectedPlotId) {
      const plot = currentLayout.plots.find((p) => p.id === selectedPlotId);
      if (plot) {
        const ring = createSelectionFrame(1.04, 1.04, materials.selectionRing);
        ring.position.set(plot.x + 0.5, 0.14, plot.y + 0.5);
        selectionGroup.add(ring);
      }
    } else if (selectedBuildingId) {
      const b = currentLayout.buildings.find((item) => item.id === selectedBuildingId);
      if (b) {
        const { cx, cz, width, height } = footprintCenter(
          b.anchorX,
          b.anchorY,
          b.width,
          b.height,
          b.rotation,
        );
        const ring = createSelectionFrame(width + 0.12, height + 0.12, materials.selectionRing);
        ring.position.set(cx, 0.06, cz);
        selectionGroup.add(ring);
      }
    }
  };

  const rebuildPlacementPreview = () => {
    // Clear footprint highlight pads
    for (let i = previewGroup.children.length - 1; i >= 0; i -= 1) {
      const child = previewGroup.children[i]!;
      if (child !== previewModel) {
        previewGroup.remove(child);
        disposeObject3DGeometries(child);
      }
    }

    if (!currentDraft) {
      if (previewModel) {
        previewGroup.remove(previewModel);
        disposeObject3DGeometries(previewModel);
        previewModel = null;
        previewModelCode = null;
      }
      return;
    }

    if (!previewModel || previewModelCode !== currentDraft.buildingCode) {
      if (previewModel) {
        previewGroup.remove(previewModel);
        disposeObject3DGeometries(previewModel);
      }
      previewModel = buildBuildingModel(currentDraft.buildingCode, materials);
      previewModelCode = currentDraft.buildingCode;
      previewGroup.add(previewModel);
    }

    const baseWidth = currentDraft.buildingCode === 'water_well' ? 1 : 2;
    const baseHeight =
      currentDraft.buildingCode === 'water_well' || currentDraft.buildingCode === 'chicken_coop'
        ? 1
        : 2;

    const { cx, cz } = footprintCenter(
      currentDraft.anchorX,
      currentDraft.anchorY,
      baseWidth,
      baseHeight,
      currentDraft.rotation,
    );
    previewModel.position.set(cx, 0.12, cz);
    previewModel.rotation.y = -(currentDraft.rotation * Math.PI) / 180;

    // Render valid (green) or invalid (red) footprint glow pads
    const padMat = currentDraft.validation.valid
      ? materials.previewValid
      : materials.previewInvalid;
    for (const cell of currentDraft.validation.cells) {
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), padMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(cell.x + 0.5, 0.09, cell.y + 0.5);
      previewGroup.add(pad);
    }
  };

  const resize = () => {
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);
    cameraController.resize(width, height);
  };

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    callbacks.onContextLost();
  };

  const handleContextRestored = () => {
    contextLost = false;
    resize();
    callbacks.onContextRestored();
  };

  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
  window.addEventListener('resize', resize);

  resize();
  callbacks.onReady();

  // Render loop with 1-second performance sampling (no per-frame React state updates)
  let rafId = 0;
  let lastFrameMs = performance.now();
  let sampleStartMs = lastFrameMs;
  let frameCounter = 0;
  let lastMeasuredFps = 0;

  const animate = (nowMs: number) => {
    if (disposed) return;
    rafId = window.requestAnimationFrame(animate);
    if (contextLost) return;

    const dt = (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;

    cameraController.update(dt);

    // Subtle lotus bobbing in the village pond
    lotusGroup.position.y = Math.sin(nowMs * 0.002) * 0.015;

    renderer.render(scene, cameraController.camera);

    frameCounter += 1;
    const elapsed = nowMs - sampleStartMs;
    if (elapsed >= 1000) {
      lastMeasuredFps = Math.round((frameCounter * 1000) / elapsed);
      callbacks.onPerfSample({
        fps: lastMeasuredFps,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      });
      frameCounter = 0;
      sampleStartMs = nowMs;
    }
  };
  rafId = window.requestAnimationFrame(animate);

  // Expose read-only inspection & screen projection helper for E2E gameplay verification
  window.__MFE_ENGINE__ = {
    getCameraState: () => cameraController.getState(),
    projectGridToScreen: (gridX: number, gridY: number) => {
      const world = new THREE.Vector3(gridX + 0.5, 0.2, gridY + 0.5);
      world.project(cameraController.camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + ((world.x + 1) / 2) * rect.width,
        y: rect.top + ((-world.y + 1) / 2) * rect.height,
      };
    },
    getRenderInfo: () => ({
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      fps: lastMeasuredFps,
    }),
  };

  return {
    syncLayout(layout: FarmLayoutResponse) {
      currentLayout = layout;
      rebuildTerrain(layout);
      rebuildPlots(layout);
      rebuildBuildings(layout);
      rebuildSelectionHighlight();
      rebuildPlacementPreview();
    },
    syncSelection(plotId: string | null, buildingId: string | null) {
      selectedPlotId = plotId;
      selectedBuildingId = buildingId;
      rebuildSelectionHighlight();
    },
    syncPlacementDraft(draft: PlacementDraft | null) {
      const prevMovingId = currentDraft?.movingBuildingId;
      currentDraft = draft;
      if (currentLayout && prevMovingId !== draft?.movingBuildingId) {
        rebuildBuildings(currentLayout);
      }
      rebuildPlacementPreview();
    },
    dispose() {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      delete window.__MFE_ENGINE__;
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      cameraController.dispose();
      clearGroup(environmentGroup);
      clearGroup(terrainGroup);
      clearGroup(plotsGroup);
      clearGroup(buildingsGroup);
      clearGroup(selectionGroup);
      clearGroup(previewGroup);
      materials.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}

function createSelectionFrame(w: number, d: number, material: THREE.Material): THREE.Group {
  const frame = new THREE.Group();
  const thickness = 0.07;
  const top = new THREE.Mesh(new THREE.PlaneGeometry(w, thickness), material);
  top.rotation.x = -Math.PI / 2;
  top.position.set(0, 0, -d / 2);

  const bottom = new THREE.Mesh(new THREE.PlaneGeometry(w, thickness), material);
  bottom.rotation.x = -Math.PI / 2;
  bottom.position.set(0, 0, d / 2);

  const left = new THREE.Mesh(new THREE.PlaneGeometry(thickness, d), material);
  left.rotation.x = -Math.PI / 2;
  left.position.set(-w / 2, 0, 0);

  const right = new THREE.Mesh(new THREE.PlaneGeometry(thickness, d), material);
  right.rotation.x = -Math.PI / 2;
  right.position.set(w / 2, 0, 0);

  frame.add(top, bottom, left, right);
  return frame;
}

function buildCountrysideScenery(
  envGroup: THREE.Group,
  lotusGroup: THREE.Group,
  m: FarmMaterialLibrary,
): void {
  // Broad rolling Myanmar countryside meadow surrounding the 16x16 farm
  const meadow = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), m.grassRich);
  meadow.rotation.x = -Math.PI / 2;
  meadow.position.set(8, -0.18, 8);
  meadow.receiveShadow = true;
  envGroup.add(meadow);

  // Subtle raised border mound under the 16x16 farm plot
  const farmBase = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.24, 16.6), m.teakDark);
  farmBase.position.set(8, -0.22, 8);
  farmBase.receiveShadow = true;
  envGroup.add(farmBase);

  // Instanced wooden/bamboo farm perimeter fence posts & rails (2 draw calls total!)
  const postCoords: Array<{ x: number; z: number }> = [];
  const railMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i <= 16; i += 2) {
    // North & South edges (leave a welcoming entrance gap at South x=6)
    postCoords.push({ x: i, z: -0.15 });
    if (i !== 6) postCoords.push({ x: i, z: 16.15 });
    if (i < 16) {
      dummy.position.set(i + 1, 0.24, -0.15);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      railMatrices.push(dummy.matrix.clone());

      if (i !== 6) {
        dummy.position.set(i + 1, 0.24, 16.15);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        railMatrices.push(dummy.matrix.clone());
      }
    }
    // West & East edges
    if (i > 0 && i < 16) {
      postCoords.push({ x: -0.15, z: i });
      postCoords.push({ x: 16.15, z: i });
    }
    if (i < 16) {
      dummy.position.set(-0.15, 0.24, i + 1);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.updateMatrix();
      railMatrices.push(dummy.matrix.clone());

      dummy.position.set(16.15, 0.24, i + 1);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.updateMatrix();
      railMatrices.push(dummy.matrix.clone());
    }
  }

  const postMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.11, 0.45, 0.11),
    m.teakDark,
    postCoords.length,
  );
  postMesh.castShadow = true;
  postCoords.forEach((p, idx) => {
    dummy.position.set(p.x, 0.2, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    postMesh.setMatrixAt(idx, dummy.matrix);
  });
  postMesh.instanceMatrix.needsUpdate = true;
  envGroup.add(postMesh);

  const railMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.0, 0.08, 0.06),
    m.bambooLight,
    railMatrices.length,
  );
  railMatrices.forEach((mat, idx) => railMesh.setMatrixAt(idx, mat));
  railMesh.instanceMatrix.needsUpdate = true;
  envGroup.add(railMesh);

  // Toddy palms (Htan) & Rain trees framing the Myanmar countryside around the farm
  const palmSpots: Array<[number, number, number]> = [
    [-2.2, -1.8, 1.05],
    [1.8, -2.5, 0.92],
    [13.5, -2.4, 1.1],
    [18.2, 2.2, 1.0],
    [18.4, 11.5, 0.95],
    [-2.5, 13.8, 1.08],
    [11.2, 18.4, 0.9],
  ];
  for (const [x, z, scale] of palmSpots) {
    const palm = buildToddyPalm(m);
    palm.position.set(x, -0.15, z);
    palm.scale.setScalar(scale);
    envGroup.add(palm);
  }

  const rainTreeSpots: Array<[number, number, number]> = [
    [-3.4, 4.5, 1.1],
    [7.2, -3.2, 1.0],
    [18.8, 6.8, 1.15],
    [17.8, 16.8, 0.95],
    [-2.8, 17.5, 1.05],
  ];
  for (const [x, z, scale] of rainTreeSpots) {
    const tree = buildRainTree(m);
    tree.position.set(x, -0.15, z);
    tree.scale.setScalar(scale);
    envGroup.add(tree);
  }

  // Lotus pads & blossoms floating in the starter corner pond (x=13..14, y=12..13)
  const pad1 = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 8), m.foliageGreen);
  pad1.position.set(13.55, -0.02, 12.6);
  const pad2 = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.02, 8), m.foliageGreen);
  pad2.position.set(14.35, -0.02, 13.3);
  const blossom = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.12, 6), m.lotusPink);
  blossom.position.set(13.55, 0.05, 12.6);
  lotusGroup.add(pad1, pad2, blossom);
  envGroup.add(lotusGroup);
}
