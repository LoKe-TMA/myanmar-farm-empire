import * as THREE from 'three';
import type { BuildingCode } from '@mfe/shared';
import type { FarmMaterialLibrary } from './materials.js';

function addBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  material: THREE.Material,
  castShadow = true,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/**
 * 1. Myanmar Wooden Farmhouse (2x2 footprint):
 * Raised teak floor on wooden support pillars (stilts), wooden front stairs,
 * slatted timber walls, shuttered windows, traditional multi-tiered Myanmar
 * gabled roof silhouette with golden ridge finials, and a clay water pot (ye-oh).
 */
export function buildMyanmarWoodenHouse(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  // 9 sturdy teak support pillars (stilts) raising the house above monsoon ground
  const pillarPositions = [-0.72, 0, 0.72];
  for (const px of pillarPositions) {
    for (const pz of pillarPositions) {
      addBox(group, 0.12, 0.48, 0.12, px, 0.24, pz, m.teakDark);
    }
  }

  // Raised teak floor deck + breezy front veranda
  addBox(group, 1.72, 0.1, 1.72, 0, 0.52, 0, m.teakWarm);
  // Veranda bamboo railing on front (+Z)
  addBox(group, 0.55, 0.06, 0.06, -0.55, 0.82, 0.82, m.bambooLight);
  addBox(group, 0.55, 0.06, 0.06, 0.55, 0.82, 0.82, m.bambooLight);
  addBox(group, 0.06, 0.3, 0.06, -0.8, 0.68, 0.82, m.teakDark);
  addBox(group, 0.06, 0.3, 0.06, -0.3, 0.68, 0.82, m.teakDark);
  addBox(group, 0.06, 0.3, 0.06, 0.3, 0.68, 0.82, m.teakDark);
  addBox(group, 0.06, 0.3, 0.06, 0.8, 0.68, 0.82, m.teakDark);

  // Wooden entrance stairs descending to ground
  addBox(group, 0.42, 0.08, 0.16, 0, 0.38, 0.88, m.teakWarm);
  addBox(group, 0.42, 0.08, 0.16, 0, 0.22, 0.98, m.teakWarm);
  addBox(group, 0.42, 0.08, 0.16, 0, 0.08, 1.08, m.teakWarm);

  // Main wooden cabin walls (set slightly back to leave front veranda)
  addBox(group, 1.44, 0.78, 1.12, 0, 0.96, -0.18, m.teakWarm);
  // Horizontal timber trim bands
  addBox(group, 1.48, 0.07, 1.16, 0, 0.62, -0.18, m.teakDark);
  addBox(group, 1.48, 0.07, 1.16, 0, 1.32, -0.18, m.teakDark);

  // Front wooden doorway + warm glowing shuttered windows
  addBox(group, 0.34, 0.58, 0.06, 0, 0.86, 0.39, m.teakDark);
  addBox(group, 0.26, 0.26, 0.06, -0.46, 0.98, 0.39, m.windowGlow, false);
  addBox(group, 0.26, 0.26, 0.06, 0.46, 0.98, 0.39, m.windowGlow, false);
  // Side windows
  addBox(group, 0.06, 0.26, 0.32, 0.73, 0.98, -0.18, m.windowGlow, false);
  addBox(group, 0.06, 0.26, 0.32, -0.73, 0.98, -0.18, m.windowGlow, false);

  // Lower veranda overhang roof
  const lowerRoof = new THREE.Mesh(new THREE.ConeGeometry(1.42, 0.42, 4), m.roofTerracotta);
  lowerRoof.position.set(0, 1.54, 0.02);
  lowerRoof.rotation.y = Math.PI / 4;
  lowerRoof.scale.set(1.06, 1, 1.06);
  lowerRoof.castShadow = true;
  lowerRoof.receiveShadow = true;
  group.add(lowerRoof);

  // Upper traditional Myanmar tiered roof (pyatthat-inspired double-tier silhouette)
  const upperRoof = new THREE.Mesh(new THREE.ConeGeometry(0.92, 0.56, 4), m.roofTierDark);
  upperRoof.position.set(0, 1.98, -0.1);
  upperRoof.rotation.y = Math.PI / 4;
  upperRoof.castShadow = true;
  upperRoof.receiveShadow = true;
  group.add(upperRoof);

  // Decorative Myanmar ridge finial spire
  const finial = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 6), m.goldAccent);
  finial.position.set(0, 2.38, -0.1);
  finial.castShadow = true;
  group.add(finial);

  // Traditional terracotta drinking-water pot (ye-oh) on small wooden stand beside porch
  addBox(group, 0.16, 0.2, 0.16, 0.66, 0.1, 0.72, m.teakDark);
  const pot = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.brickRed);
  pot.position.set(0.66, 0.28, 0.72);
  pot.castShadow = true;
  group.add(pot);

  return group;
}

/**
 * 2. Small Chicken Coop (2x1 footprint):
 * Elevated bamboo-and-timber poultry house on stilts, palm-thatch pitched roof,
 * slatted bamboo yard fence, wooden ramp, feed trough, and 2 cartoon chickens.
 */
export function buildChickenCoop(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  // Left half (-X): elevated bamboo coop house
  for (const sx of [-0.78, -0.12]) {
    for (const sz of [-0.34, 0.34]) {
      addBox(group, 0.08, 0.28, 0.08, sx, 0.14, sz, m.teakDark);
    }
  }
  addBox(group, 0.78, 0.07, 0.76, -0.45, 0.3, 0, m.bambooLight);
  addBox(group, 0.72, 0.52, 0.68, -0.45, 0.58, 0, m.bambooLight);
  // Coop little doorway facing the yard (+X)
  addBox(group, 0.06, 0.28, 0.24, -0.08, 0.48, 0, m.teakDark);

  // Palm-thatch pitched roof
  const thatchRoof = new THREE.Mesh(new THREE.ConeGeometry(0.64, 0.44, 4), m.thatchGold);
  thatchRoof.position.set(-0.45, 1.04, 0);
  thatchRoof.rotation.y = Math.PI / 4;
  thatchRoof.scale.set(1.08, 1, 1.04);
  thatchRoof.castShadow = true;
  thatchRoof.receiveShadow = true;
  group.add(thatchRoof);

  // Slanted chicken ramp into yard
  const ramp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.18), m.teakWarm);
  ramp.position.set(0.08, 0.16, 0);
  ramp.rotation.z = -0.55;
  ramp.castShadow = true;
  group.add(ramp);

  // Right half (+X): fenced bamboo chicken run
  addBox(group, 0.88, 0.05, 0.05, 0.44, 0.28, -0.38, m.bambooLight);
  addBox(group, 0.88, 0.05, 0.05, 0.44, 0.28, 0.38, m.bambooLight);
  addBox(group, 0.05, 0.05, 0.76, 0.88, 0.28, 0, m.bambooLight);
  for (const fx of [0.15, 0.52, 0.88]) {
    addBox(group, 0.06, 0.36, 0.06, fx, 0.18, -0.38, m.teakDark);
    addBox(group, 0.06, 0.36, 0.06, fx, 0.18, 0.38, m.teakDark);
  }
  // Feeding trough
  addBox(group, 0.28, 0.08, 0.12, 0.6, 0.05, -0.18, m.teakWarm);

  // Two stylized cartoon village chickens in the yard
  const addChicken = (cx: number, cz: number, rotY: number) => {
    const c = new THREE.Group();
    c.position.set(cx, 0, cz);
    c.rotation.y = rotY;
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.11, 7, 6), m.chickenWhite);
    body.scale.set(1.2, 0.95, 0.9);
    body.position.set(0, 0.14, 0);
    body.castShadow = true;
    c.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.065, 7, 6), m.chickenWhite);
    head.position.set(0.1, 0.24, 0);
    c.add(head);
    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.025), m.chickenComb);
    comb.position.set(0.1, 0.31, 0);
    c.add(comb);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.06, 4), m.goldAccent);
    beak.position.set(0.17, 0.23, 0);
    beak.rotation.z = -Math.PI / 2;
    c.add(beak);
    group.add(c);
  };
  addChicken(0.45, 0.14, 0.5);
  addChicken(0.68, -0.02, -2.1);

  return group;
}

/**
 * 3. Basic Farm Storage Building (2x2 footprint):
 * Elevated teak rice granary (kyi) on stone piers, timber walls with bracing,
 * double barn doors, pitched terracotta roof, and stacked woven paddy sacks.
 */
export function buildFarmStorage(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  // Warm stone foundation platform
  addBox(group, 1.72, 0.2, 1.66, 0, 0.1, 0, m.stoneWarm);

  // Sturdy teak granary body
  addBox(group, 1.52, 0.96, 1.38, 0, 0.68, -0.04, m.teakWarm);
  // Vertical corner beams
  for (const bx of [-0.74, 0.74]) {
    for (const bz of [-0.71, 0.63]) {
      addBox(group, 0.12, 1.0, 0.12, bx, 0.68, bz, m.teakDark);
    }
  }

  // Double wooden barn doors on front (+Z)
  addBox(group, 0.62, 0.72, 0.08, 0, 0.56, 0.66, m.teakDark);
  addBox(group, 0.04, 0.72, 0.1, 0, 0.56, 0.67, m.bambooLight);

  // Steep pitched terracotta roof
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.36, 0.72, 4), m.roofTerracotta);
  roof.position.set(0, 1.52, -0.04);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.08, 1, 1.02);
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // Ridge beam cap
  addBox(group, 0.18, 0.12, 0.18, 0, 1.88, -0.04, m.roofTierDark);

  // Woven paddy sacks stacked beside the front door
  const sack1 = new THREE.Mesh(new THREE.SphereGeometry(0.16, 7, 6), m.sackCloth);
  sack1.scale.set(1.1, 0.85, 0.9);
  sack1.position.set(-0.56, 0.3, 0.74);
  sack1.castShadow = true;
  group.add(sack1);

  const sack2 = new THREE.Mesh(new THREE.SphereGeometry(0.14, 7, 6), m.sackCloth);
  sack2.scale.set(1.0, 0.85, 0.9);
  sack2.position.set(-0.34, 0.28, 0.78);
  sack2.castShadow = true;
  group.add(sack2);

  return group;
}

/**
 * 4. Village Water Well (1x1 footprint):
 * Circular brick well wall, shimmering blue water inside, teak A-frame posts,
 * crossbeam pulley with wooden bucket, and small shelter roof.
 */
export function buildWaterWell(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  // Stone base ring
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.08, 10), m.stoneWarm);
  base.position.set(0, 0.04, 0);
  base.receiveShadow = true;
  group.add(base);

  // Red brick circular rim
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.37, 0.42, 10), m.brickRed);
  rim.position.set(0, 0.28, 0);
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(rim);

  // Shimmering water surface inside well
  const water = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 10), m.waterPond);
  water.position.set(0, 0.48, 0);
  group.add(water);

  // Two teak vertical roof posts
  addBox(group, 0.07, 0.72, 0.07, -0.32, 0.74, 0, m.teakDark);
  addBox(group, 0.07, 0.72, 0.07, 0.32, 0.74, 0, m.teakDark);

  // Horizontal pulley beam + rope + hanging wooden bucket
  addBox(group, 0.68, 0.06, 0.06, 0, 0.84, 0, m.teakWarm);
  addBox(group, 0.025, 0.26, 0.025, 0, 0.7, 0, m.bambooLight, false);
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.12, 7), m.teakWarm);
  bucket.position.set(0, 0.56, 0);
  bucket.castShadow = true;
  group.add(bucket);

  // Small pitched canopy roof
  const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.54, 0.34, 4), m.thatchGold);
  canopy.position.set(0, 1.24, 0);
  canopy.rotation.y = Math.PI / 4;
  canopy.castShadow = true;
  group.add(canopy);

  return group;
}

export function buildBuildingModel(code: BuildingCode, m: FarmMaterialLibrary): THREE.Group {
  switch (code) {
    case 'myanmar_wooden_house':
      return buildMyanmarWoodenHouse(m);
    case 'chicken_coop':
      return buildChickenCoop(m);
    case 'farm_storage':
      return buildFarmStorage(m);
    case 'water_well':
      return buildWaterWell(m);
  }
}

/**
 * Interactive 3D Farmland Plot (1x1):
 * Wooden/earthen border frame with raised tilled soil furrows.
 */
export function buildFarmPlotModel(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  // Slightly raised plot base frame
  addBox(group, 0.92, 0.08, 0.92, 0, 0.04, 0, m.plotFrame, false);

  // 4 distinct tilled soil furrows so plots read unmistakably on mobile screens
  for (const offset of [-0.27, -0.09, 0.09, 0.27]) {
    addBox(group, 0.78, 0.07, 0.12, 0, 0.09, offset, m.plotFurrow, false);
  }

  return group;
}

/**
 * Stylized Myanmar Toddy Palm (Htan) for countryside perimeter scenery.
 */
export function buildToddyPalm(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 2.2, 6), m.palmTrunk);
  trunk.position.set(0, 1.1, 0);
  trunk.castShadow = true;
  group.add(trunk);

  // Fan-shaped palm crown
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    const frond = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.95, 4), m.foliageGreen);
    frond.position.set(Math.cos(angle) * 0.42, 2.25, Math.sin(angle) * 0.42);
    frond.rotation.z = -Math.cos(angle) * 1.15;
    frond.rotation.x = Math.sin(angle) * 1.15;
    frond.castShadow = true;
    group.add(frond);
  }

  return group;
}

/**
 * Stylized Myanmar Rain Tree (Kukko) for lush shade around the farm.
 */
export function buildRainTree(m: FarmMaterialLibrary): THREE.Group {
  const group = new THREE.Group();

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.0, 6), m.teakDark);
  trunk.position.set(0, 0.5, 0);
  trunk.castShadow = true;
  group.add(trunk);

  const canopyMain = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), m.foliageDeep);
  canopyMain.scale.set(1.25, 0.65, 1.25);
  canopyMain.position.set(0, 1.25, 0);
  canopyMain.castShadow = true;
  group.add(canopyMain);

  const canopyTop = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), m.foliageGreen);
  canopyTop.scale.set(1.15, 0.6, 1.15);
  canopyTop.position.set(0.18, 1.58, -0.1);
  canopyTop.castShadow = true;
  group.add(canopyTop);

  return group;
}

export function disposeObject3DGeometries(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
    }
  });
}
