import * as THREE from 'three';

export interface FarmMaterialLibrary {
  grassLight: THREE.MeshLambertMaterial;
  grassRich: THREE.MeshLambertMaterial;
  soilBase: THREE.MeshLambertMaterial;
  plotFurrow: THREE.MeshLambertMaterial;
  plotFrame: THREE.MeshLambertMaterial;
  pathDirt: THREE.MeshLambertMaterial;
  waterPond: THREE.MeshLambertMaterial;
  teakDark: THREE.MeshLambertMaterial;
  teakWarm: THREE.MeshLambertMaterial;
  bambooLight: THREE.MeshLambertMaterial;
  thatchGold: THREE.MeshLambertMaterial;
  roofTerracotta: THREE.MeshLambertMaterial;
  roofTierDark: THREE.MeshLambertMaterial;
  goldAccent: THREE.MeshLambertMaterial;
  brickRed: THREE.MeshLambertMaterial;
  stoneWarm: THREE.MeshLambertMaterial;
  windowGlow: THREE.MeshLambertMaterial;
  sackCloth: THREE.MeshLambertMaterial;
  foliageGreen: THREE.MeshLambertMaterial;
  foliageDeep: THREE.MeshLambertMaterial;
  palmTrunk: THREE.MeshLambertMaterial;
  chickenWhite: THREE.MeshLambertMaterial;
  chickenComb: THREE.MeshLambertMaterial;
  lotusPink: THREE.MeshLambertMaterial;
  selectionRing: THREE.MeshBasicMaterial;
  previewValid: THREE.MeshBasicMaterial;
  previewInvalid: THREE.MeshBasicMaterial;
  dispose: () => void;
}

function createSubtlePatternTexture(
  baseHex: string,
  accentHex: string,
  mode: 'grass' | 'soil' | 'path' | 'roof',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = accentHex;

  if (mode === 'grass') {
    for (let i = 0; i < 24; i += 1) {
      const x = (i * 19) % 60;
      const y = (i * 29) % 60;
      ctx.fillRect(x, y, 4, 4);
    }
  } else if (mode === 'soil') {
    for (let y = 4; y < 64; y += 10) {
      ctx.fillRect(0, y, 64, 4);
    }
  } else if (mode === 'path') {
    for (let i = 0; i < 16; i += 1) {
      const x = (i * 17 + 5) % 54;
      const y = (i * 23 + 7) % 54;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'roof') {
    for (let y = 0; y < 64; y += 8) {
      ctx.fillRect(0, y, 64, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createFarmMaterialLibrary(): FarmMaterialLibrary {
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const trackTex = (tex: THREE.CanvasTexture | null): THREE.CanvasTexture | undefined => {
    if (tex) textures.push(tex);
    return tex ?? undefined;
  };

  const trackMat = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };

  const grassTex = trackTex(createSubtlePatternTexture('#68b04d', '#5ba241', 'grass'));
  const soilTex = trackTex(createSubtlePatternTexture('#8f5d38', '#754929', 'soil'));
  const pathTex = trackTex(createSubtlePatternTexture('#d4b483', '#bfa06e', 'path'));
  const roofTex = trackTex(createSubtlePatternTexture('#b94a2c', '#983920', 'roof'));

  const lib: FarmMaterialLibrary = {
    grassLight: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x76bf57, map: grassTex }),
    ),
    grassRich: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x5ca342 }),
    ),
    soilBase: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x9c6a43 }),
    ),
    plotFurrow: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x804f2c, map: soilTex }),
    ),
    plotFrame: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x6b4423 }),
    ),
    pathDirt: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xd8b98a, map: pathTex }),
    ),
    waterPond: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x35a7d6, transparent: true, opacity: 0.9 }),
    ),
    teakDark: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x5c361e }),
    ),
    teakWarm: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x8d552d }),
    ),
    bambooLight: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xd4b26a }),
    ),
    thatchGold: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xcfa44e }),
    ),
    roofTerracotta: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xc24d2d, map: roofTex }),
    ),
    roofTierDark: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x7b2d1b }),
    ),
    goldAccent: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xf2c14e }),
    ),
    brickRed: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xa64b37 }),
    ),
    stoneWarm: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x9e9a8d }),
    ),
    windowGlow: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xffe08a }),
    ),
    sackCloth: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xe6d3a7 }),
    ),
    foliageGreen: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x3e8f3c }),
    ),
    foliageDeep: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x2b6e32 }),
    ),
    palmTrunk: trackMat(
      new THREE.MeshLambertMaterial({ color: 0x7a5c43 }),
    ),
    chickenWhite: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xfffaf0 }),
    ),
    chickenComb: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xd93829 }),
    ),
    lotusPink: trackMat(
      new THREE.MeshLambertMaterial({ color: 0xf48fb1 }),
    ),
    selectionRing: trackMat(
      new THREE.MeshBasicMaterial({ color: 0xffd54f, side: THREE.DoubleSide }),
    ),
    previewValid: trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x2ee574,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      }),
    ),
    previewInvalid: trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff4b4b,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
      }),
    ),
    dispose() {
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
    },
  };

  return lib;
}
