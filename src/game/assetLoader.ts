import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { ConstructorId, WeatherPreset } from './types';

export interface AssetLoadProgress {
  active: boolean;
  label: string;
  pct: number; // 0..100
  loadedMb: number;
  totalMb: number;
}

export const CONSTRUCTOR_GLB_MODELS: Partial<Record<ConstructorId, string>> = {
  rosso: '/models/ferrari_f1_2019.glb',
  apex_bull: '/models/oracle_red_bull_f1_car_rb19_2023.glb',
  british_green: '/models/aston_martin_f1_amr23_2023.glb',
  papaya: '/models/gulf_mclaren_f1_2022_car.glb',
  mclaren_mcl60: '/models/mclaren_mcl60_f1_2023.glb',
  f1_2022: '/models/f1_2022_generic.glb',
  lotus_16: '/models/lotus_16_f1_1959.glb',
  lotus_49c: '/models/lotus_49c_f1.glb',
};

// Shared loaders with local offline Draco decompression (/draco/)
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('/draco/');
dracoLoader.setDecoderConfig({ type: 'wasm' });

const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

const rgbeLoader = new RGBELoader();

// Global optional progress listener so the React UI shows crisp live loading overlays
let globalProgressListener: ((p: AssetLoadProgress) => void) | null = null;
export function setAssetLoadProgressListener(
  listener: ((p: AssetLoadProgress) => void) | null
): void {
  globalProgressListener = listener;
}

function emitProgress(label: string, loaded: number, total: number, active = true) {
  if (!globalProgressListener) return;
  const loadedMb = loaded / (1024 * 1024);
  const totalMb = total > 0 ? total / (1024 * 1024) : 0;
  const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 50;
  globalProgressListener({ active, label, pct, loadedMb, totalMb });
}

// Cache for loaded PMREM HDRI textures by URL
const hdriEnvCache = new Map<string, Promise<THREE.Texture | null>>();
// Cache for checked/loaded GLB assets (stores null on 404 so we never re-fetch missing optional assets)
const glbCache = new Map<string, Promise<THREE.Group | null>>();

export const HDRI_BY_WEATHER: Record<WeatherPreset, string> = {
  midday: '/hdri/midday.hdr',
  golden: '/hdri/golden.hdr',
  overcast: '/hdri/overcast.hdr',
  // Heavy rain uses real photographic overcast sky HDRI so wet paint, carbon & puddles gleam naturally!
  rain: '/hdri/overcast.hdr',
};

/**
 * Loads a real photographic .HDR equirectangular environment map via RGBELoader
 * and converts it into a hardware-filtered PMREM cubemap for realistic PBR reflections
 * on car clearcoat, Halo carbon fiber, visors, glass, and asphalt.
 */
export function loadRealHdriEnvironment(
  renderer: THREE.WebGLRenderer,
  url: string
): Promise<THREE.Texture | null> {
  const existing = hdriEnvCache.get(url);
  if (existing) return existing;

  const promise = new Promise<THREE.Texture | null>((resolve) => {
    rgbeLoader.load(
      url,
      (hdrTexture) => {
        try {
          hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
          const pmrem = new THREE.PMREMGenerator(renderer);
          pmrem.compileEquirectangularShader();
          const rt = pmrem.fromEquirectangular(hdrTexture);
          hdrTexture.dispose();
          pmrem.dispose();
          resolve(rt.texture);
        } catch {
          hdrTexture.dispose();
          resolve(null);
        }
      },
      undefined,
      () => {
        resolve(null);
      }
    );
  });

  hdriEnvCache.set(url, promise);
  return promise;
}

/**
 * Fetches a .GLB with streaming byte progress and parses it using GLTFLoader + Draco.
 * Returns null cleanly if missing or invalid (never spams console errors).
 */
export async function loadGlbWithProgress(
  url: string,
  label?: string,
  showGlobalProgress = false
): Promise<THREE.Group | null> {
  const dispLabel = label || url.split('/').pop() || 'Modelo 3D';
  const existing = glbCache.get(url);
  if (existing) {
    if (showGlobalProgress) {
      emitProgress(dispLabel, 0, 0, true);
    }
    const master = await existing;
    if (showGlobalProgress) {
      emitProgress(dispLabel, 1, 1, false);
    }
    if (!master) {
      glbCache.delete(url);
      return null;
    }
    return master.clone(true);
  }

  const promise = (async () => {
    try {
      const head = await fetch(url, { method: 'HEAD' });
      if (!head.ok) {
        glbCache.delete(url);
        return null;
      }
      const contentType = head.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        glbCache.delete(url);
        return null;
      }

      const totalHeader = parseInt(head.headers.get('content-length') || '0', 10);

      if (showGlobalProgress) {
        emitProgress(dispLabel, 0, totalHeader, true);
      }

      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        gltfLoader.load(
          url,
          (g) => resolve(g),
          (ev) => {
            if (showGlobalProgress) {
              emitProgress(dispLabel, ev.loaded, ev.total || totalHeader, true);
            }
          },
          (err) => reject(err)
        );
      });

      if (showGlobalProgress) {
        emitProgress(dispLabel, totalHeader, totalHeader, false);
      }
      return gltf.scene;
    } catch {
      glbCache.delete(url);
      if (showGlobalProgress) {
        emitProgress('', 0, 0, false);
      }
      return null;
    }
  })();

  glbCache.set(url, promise);
  const master = await promise;
  return master ? master.clone(true) : null;
}

export async function tryLoadGlbAsset(
  url: string,
  label?: string,
  showGlobalProgress = false
): Promise<THREE.Group | null> {
  return loadGlbWithProgress(url, label, showGlobalProgress);
}

/**
 * Fixes Sketchfab FBX->GLB alphaMode:BLEND bugs on opaque meshes while preserving true glass,
 * decals, foliage cutouts, and fences.
 */
export function sanitizeGlbMaterials(
  scene: THREE.Object3D,
  options: { isTrack?: boolean; envMapIntensity?: number } = {}
): void {
  const isTrack = Boolean(options.isTrack);
  const minEnv = options.envMapIntensity ?? (isTrack ? 0.55 : 1.0);

  scene.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    const nodeName = (m.name || '').toLowerCase();

    if (!isTrack) {
      m.castShadow = true;
      m.receiveShadow = true;
    }

    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (!mat) continue;
      const matName = (mat.name || '').toLowerCase();
      const combined = `${nodeName} ${matName}`;

      const isDecal =
        !isTrack &&
        (matName.includes('decal') ||
          matName.includes('sticker') ||
          matName.includes('logo') ||
          matName.includes('sponsor'));

      const isFoliageOrFence =
        isTrack &&
        (combined.includes('tree') ||
          combined.includes('bush') ||
          combined.includes('veg_') ||
          combined.includes('org_') ||
          combined.includes('hedge') ||
          combined.includes('foliage') ||
          combined.includes('leaf') ||
          combined.includes('fence') ||
          combined.includes('alpha') ||
          combined.includes('rail') ||
          combined.includes('crowd') ||
          combined.includes('hillsfar'));

      const isGlass =
        combined.includes('glass') ||
        combined.includes('visor') ||
        combined.includes('windshield') ||
        combined.includes('lens') ||
        combined.includes('window');

      if (isDecal) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.depthTest = true;
        mat.alphaTest = 0.08;
        mat.side = THREE.FrontSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -1;
        m.renderOrder = 2;
      } else if (isFoliageOrFence) {
        // Cutout alphaTest keeps trees, foliage cards, catch-fences, and railings crisp without white edges
        mat.transparent = false;
        mat.alphaTest = 0.56;
        mat.depthWrite = true;
        mat.side = THREE.DoubleSide;
      } else if (!isGlass) {
        // Solid bodywork, tires, asphalt, concrete, & buildings exported with alphaMode:BLEND lose depthWrite and render holes!
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.depthWrite = true;
        mat.depthTest = true;
        mat.alphaTest = 0;
      }

      if ('envMapIntensity' in mat) {
        const std = mat as THREE.MeshStandardMaterial;
        std.envMapIntensity = Math.max(std.envMapIntensity ?? minEnv, minEnv);
      }
      mat.needsUpdate = true;
    }
  });
}

export interface BoundExternalWheel {
  root: THREE.Group;
  screenMesh: THREE.Mesh | null;
}

/**
 * Normalizes and binds the real Mercedes W11 F1 steering wheel .GLB (/models/wheel.glb).
 * Rotates it upright facing the driver (-Z), normalizes width to 0.30m, and mounts our
 * crisp live OLED telemetry screen right over its display bezel if there's no separate Screen_OLED mesh.
 */
export function bindExternalSteeringWheel(
  gltfScene: THREE.Group,
  screenMat: THREE.Material
): BoundExternalWheel {
  const wrapper = new THREE.Group();
  wrapper.name = 'ExternalF1SteeringWheel';

  sanitizeGlbMaterials(gltfScene, { isTrack: false, envMapIntensity: 0.95 });

  // Measure raw bounds to detect if the wheel is lying flat (Y-up thin axis) like Sketchfab W11
  wrapper.add(gltfScene);
  wrapper.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);

  if (size.y < size.z * 0.72 && size.y < size.x * 0.5) {
    // Rotate -90° around X so the front face aims straight at driver (-Z), then roll +180° around Z via wrapper pivot so screen is on TOP & dials on BOTTOM!
    const rollPivot = new THREE.Group();
    gltfScene.rotation.set(-Math.PI / 2, 0, 0);
    rollPivot.add(gltfScene);
    rollPivot.rotation.z = Math.PI;
    wrapper.remove(gltfScene);
    wrapper.add(rollPivot);
    wrapper.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(wrapper);
    box.getSize(size);
  }

  box.getCenter(center);
  const maxSpan = Math.max(size.x, size.y, size.z, 0.001);
  const targetWidth = 0.295;
  const scale = targetWidth / maxSpan;

  wrapper.children[0].scale.multiplyScalar(scale);
  wrapper.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(wrapper);
  box.getCenter(center);
  wrapper.children[0].position.sub(center);

  let screenMesh: THREE.Mesh | null = null;
  gltfScene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      const lower = m.name.toLowerCase();
      if (
        lower.includes('screen') ||
        lower.includes('oled') ||
        lower.includes('display') ||
        lower.includes('dash')
      ) {
        m.material = screenMat;
        screenMesh = m;
      }
    }
  });

  // For single-mesh baked steering wheels (like W11 wheel_lp), float our crisp live OLED display flush in front of the upper screen bezel
  if (!screenMesh) {
    const finalBox = new THREE.Box3().setFromObject(wrapper);
    const frontZ = finalBox.min.z + 0.004;
    const oledGeo = new THREE.PlaneGeometry(0.094, 0.048);
    const oledMat = (screenMat as THREE.MeshStandardMaterial).clone();
    oledMat.depthTest = false; // Guarantees crisp unoccluded telemetry readout inside the recessed bezel
    const oledMesh = new THREE.Mesh(oledGeo, oledMat);
    oledMesh.name = 'W11_Live_OLED';
    oledMesh.position.set(0, 0.032, frontZ);
    oledMesh.rotation.y = Math.PI;
    oledMesh.renderOrder = 10;
    wrapper.add(oledMesh);
    screenMesh = oledMesh;
  }

  return { root: wrapper, screenMesh };
}

export async function tryMountExternalSteeringWheel(
  pivot: THREE.Group,
  proceduralGroup: THREE.Group,
  screenMat: THREE.Material
): Promise<boolean> {
  const scene = await tryLoadGlbAsset('/models/wheel.glb', 'Volante Mercedes W11', false);
  if (!scene) return false;
  const bound = bindExternalSteeringWheel(scene, screenMat);
  proceduralGroup.visible = false;
  pivot.add(bound.root);
  return true;
}

/**
 * Auto-normalizes any external F1 .GLB car scene:
 * 1. Aligns longest horizontal axis along Z
 * 2. Detects nose vs rear wing height so the nose ALWAYS faces +Z (forward)
 * 3. Scales total length to realistic 5.55m FIA F1 length (or 4.05m for classic 1959/1970 Lotus)
 * 4. Centers X/Z and places bottom of tires flush on y = 0
 * 5. Sanitizes Sketchfab materials & enhances PBR HDRI reflections
 */
export function normalizeExternalF1Car(
  scene: THREE.Group,
  screenMat?: THREE.Material,
  targetLengthM = 5.55
): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.name = 'ExternalF1CarWrapper';
  wrapper.add(scene);

  wrapper.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  if (size.x > size.z * 1.25) {
    scene.rotation.y += Math.PI / 2;
    wrapper.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(wrapper);
    box.getSize(size);
    box.getCenter(center);
  }

  // Auto-detect nose vs rear-wing direction using vertex Y heights at +Z vs -Z ends
  const zFrontThresh = center.z + size.z * 0.28;
  const zRearThresh = center.z - size.z * 0.28;
  let posZMaxY = -Infinity;
  let negZMaxY = -Infinity;
  const v = new THREE.Vector3();

  scene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      const pos = m.geometry?.attributes?.position;
      if (!pos) return;
      const step = Math.max(1, Math.floor(pos.count / 400));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        if (v.z >= zFrontThresh && v.y > posZMaxY) posZMaxY = v.y;
        if (v.z <= zRearThresh && v.y > negZMaxY) negZMaxY = v.y;
      }
    }
  });

  if (posZMaxY > -Infinity && negZMaxY > -Infinity && posZMaxY > negZMaxY + size.y * 0.12) {
    scene.rotation.y += Math.PI;
    wrapper.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(wrapper);
    box.getSize(size);
    box.getCenter(center);
  }

  const lengthZ = Math.max(size.z, 0.001);
  const scale = targetLengthM / lengthZ;
  scene.scale.multiplyScalar(scale);

  wrapper.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(wrapper);
  box.getCenter(center);
  scene.position.x -= center.x;
  scene.position.z -= center.z;
  scene.position.y -= box.min.y;

  sanitizeGlbMaterials(scene, { isTrack: false, envMapIntensity: 1.0 });

  if (screenMat) {
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        const lower = m.name.toLowerCase();
        if (lower.includes('screen_oled') || lower.includes('wheel_display')) {
          m.material = screenMat;
        }
      }
    });
  }

  return wrapper;
}

export interface ExtractedWheels {
  spinGroups: THREE.Object3D[];
  steerGroups: THREE.Object3D[];
}

const WHEEL_NAME_RE =
  /(^|[^a-z])(rims?|tyres?|tires?|wheels?|brakes?|discs?|calipers?)([^a-z]|$)/i;

/**
 * Splits the wheels out of an already-normalized external F1 car (wrapper at identity, nose +Z, ground y=0)
 * into four independent pivot groups (FL/FR/RL/RR) that can spin (rotation.x) and steer (front rotation.y).
 *
 *  - Named mode: meshes whose node/material is tire/tyre/rim/wheel/brake are split by quadrant.
 *  - Baked mode (single-body GLBs like AMR23/RB19/MCL60): wheel triangles are carved out of the body
 *    by locating both axles via a histogram and cutting cylinders around them.
 * Geometry is cloned, so the cached master GLB is never modified.
 */
export function extractSpinningWheels(wrapper: THREE.Group, allowBaked: boolean): ExtractedWheels {
  const result: ExtractedWheels = { spinGroups: [], steerGroups: [] };
  wrapper.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(wrapper.matrixWorld).invert();

  interface MeshData {
    mesh: THREE.Mesh;
    M: THREE.Matrix4;
    tpos: Float32Array;
    index: ArrayLike<number> | null;
    triCount: number;
    cent: Float32Array;
    named: boolean;
    bucket: Int8Array;
  }
  const items: MeshData[] = [];
  const v = new THREE.Vector3();

  wrapper.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (Array.isArray(m.material)) return;
    const geo = m.geometry;
    const pos = geo?.attributes?.position;
    if (!pos) return;
    const M = new THREE.Matrix4().copy(inv).multiply(m.matrixWorld);
    const n = pos.count;
    const tpos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      tpos[i * 3] = v.x;
      tpos[i * 3 + 1] = v.y;
      tpos[i * 3 + 2] = v.z;
    }
    const index = geo.index ? geo.index.array : null;
    const triCount = index ? Math.floor(index.length / 3) : Math.floor(n / 3);
    const cent = new Float32Array(triCount * 3);
    for (let t = 0; t < triCount; t++) {
      const a = index ? index[t * 3] : t * 3;
      const b = index ? index[t * 3 + 1] : t * 3 + 1;
      const c = index ? index[t * 3 + 2] : t * 3 + 2;
      cent[t * 3] = (tpos[a * 3] + tpos[b * 3] + tpos[c * 3]) / 3;
      cent[t * 3 + 1] = (tpos[a * 3 + 1] + tpos[b * 3 + 1] + tpos[c * 3 + 1]) / 3;
      cent[t * 3 + 2] = (tpos[a * 3 + 2] + tpos[b * 3 + 2] + tpos[c * 3 + 2]) / 3;
    }
    const matName = (m.material as THREE.Material)?.name || '';
    const named = WHEEL_NAME_RE.test(m.name || '') || WHEEL_NAME_RE.test(matName);
    items.push({
      mesh: m,
      M,
      tpos,
      index,
      triCount,
      cent,
      named,
      bucket: new Int8Array(triCount).fill(-1),
    });
  });

  // Quadrant bucket: 0 = RL(-x? no: x<0) rear, 1 = rear x>0, 2 = front x<0, 3 = front x>0
  const axleCenters: { y: number; z: number }[] | null = [
    { y: 0, z: 0 },
    { y: 0, z: 0 },
    { y: 0, z: 0 },
    { y: 0, z: 0 },
  ];
  let fixedCenter = false;
  let namedTris = 0;
  for (const it of items) if (it.named) namedTris += it.triCount;

  if (namedTris > 400) {
    // ---- Named mode: 2-means on z to split front/rear axles ----
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const it of items) {
      if (!it.named) continue;
      for (let t = 0; t < it.triCount; t++) {
        const z = it.cent[t * 3 + 2];
        if (z < zMin) zMin = z;
        if (z > zMax) zMax = z;
      }
    }
    let c0 = zMin;
    let c1 = zMax;
    for (let iter = 0; iter < 8; iter++) {
      let s0 = 0;
      let n0 = 0;
      let s1 = 0;
      let n1 = 0;
      const mid = (c0 + c1) * 0.5;
      for (const it of items) {
        if (!it.named) continue;
        for (let t = 0; t < it.triCount; t++) {
          const z = it.cent[t * 3 + 2];
          if (z > mid) {
            s1 += z;
            n1++;
          } else {
            s0 += z;
            n0++;
          }
        }
      }
      if (n0 > 0) c0 = s0 / n0;
      if (n1 > 0) c1 = s1 / n1;
    }
    const zMid = (c0 + c1) * 0.5;
    if (c1 - c0 < 1.8) return result; // not two clearly separated axles
    for (const it of items) {
      if (!it.named) continue;
      for (let t = 0; t < it.triCount; t++) {
        const x = it.cent[t * 3];
        const z = it.cent[t * 3 + 2];
        it.bucket[t] = (x > 0 ? 1 : 0) + (z > zMid ? 2 : 0);
      }
    }
  } else if (allowBaked) {
    // ---- Baked mode: find axles by histogram of low, outboard triangles ----
    const BIN = 0.08;
    const Z_LIM = 2.3;
    const bins = new Float32Array(Math.ceil((Z_LIM * 2) / BIN) + 1);
    for (const it of items) {
      for (let t = 0; t < it.triCount; t++) {
        const x = Math.abs(it.cent[t * 3]);
        const y = it.cent[t * 3 + 1];
        const z = it.cent[t * 3 + 2];
        if (y < 0.5 && x > 0.6 && Math.abs(z) < Z_LIM) {
          bins[Math.floor((z + Z_LIM) / BIN)] += 1;
        }
      }
    }
    const smooth = new Float32Array(bins.length);
    for (let i = 0; i < bins.length; i++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += bins[Math.max(0, Math.min(bins.length - 1, i + k))];
      smooth[i] = s;
    }
    const peak = (zLo: number, zHi: number): { z: number; count: number } => {
      let best = -1;
      let bestVal = 0;
      for (let i = 0; i < smooth.length; i++) {
        const z = i * BIN - Z_LIM + BIN * 0.5;
        if (z < zLo || z > zHi) continue;
        if (smooth[i] > bestVal) {
          bestVal = smooth[i];
          best = i;
        }
      }
      return { z: best >= 0 ? best * BIN - Z_LIM + BIN * 0.5 : 0, count: bestVal };
    };
    const front = peak(0.8, Z_LIM);
    const rear = peak(-Z_LIM, -0.8);
    if (front.count < 150 || rear.count < 150) return result;

    const R_FRONT = 0.36;
    const R_REAR = 0.378;
    const centers = [
      { y: R_REAR, z: rear.z },
      { y: R_REAR, z: rear.z },
      { y: R_FRONT, z: front.z },
      { y: R_FRONT, z: front.z },
    ];
    for (let q = 0; q < 4; q++) axleCenters[q] = centers[q];
    fixedCenter = true;
    for (const it of items) {
      for (let t = 0; t < it.triCount; t++) {
        const x = it.cent[t * 3];
        const y = it.cent[t * 3 + 1];
        const z = it.cent[t * 3 + 2];
        if (Math.abs(x) < 0.58) continue;
        const isFront = z > 0;
        const ctr = isFront ? centers[2] : centers[0];
        const R = isFront ? R_FRONT : R_REAR;
        const d = Math.hypot(y - ctr.y, z - ctr.z);
        if (d < R + 0.03) {
          it.bucket[t] = (x > 0 ? 1 : 0) + (isFront ? 2 : 0);
        }
      }
    }
  } else {
    return result;
  }

  // ---- Per-quadrant bounds (x mid, and y/z center when named) ----
  const bMin = Array.from({ length: 4 }, () => new THREE.Vector3(Infinity, Infinity, Infinity));
  const bMax = Array.from({ length: 4 }, () => new THREE.Vector3(-Infinity, -Infinity, -Infinity));
  const triCountPerBucket = [0, 0, 0, 0];
  for (const it of items) {
    for (let t = 0; t < it.triCount; t++) {
      const b = it.bucket[t];
      if (b < 0) continue;
      triCountPerBucket[b]++;
      for (let k = 0; k < 3; k++) {
        const vi = it.index ? it.index[t * 3 + k] : t * 3 + k;
        const px = it.tpos[vi * 3];
        const py = it.tpos[vi * 3 + 1];
        const pz = it.tpos[vi * 3 + 2];
        if (px < bMin[b].x) bMin[b].x = px;
        if (py < bMin[b].y) bMin[b].y = py;
        if (pz < bMin[b].z) bMin[b].z = pz;
        if (px > bMax[b].x) bMax[b].x = px;
        if (py > bMax[b].y) bMax[b].y = py;
        if (pz > bMax[b].z) bMax[b].z = pz;
      }
    }
  }
  for (let q = 0; q < 4; q++) {
    if (triCountPerBucket[q] < 120) return result; // need all four wheels, otherwise leave body untouched
  }

  const pivotCenters: THREE.Vector3[] = [];
  for (let q = 0; q < 4; q++) {
    const cx = (bMin[q].x + bMax[q].x) * 0.5;
    const cy = fixedCenter ? axleCenters[q].y : (bMin[q].y + bMax[q].y) * 0.5;
    const cz = fixedCenter ? axleCenters[q].z : (bMin[q].z + bMax[q].z) * 0.5;
    pivotCenters.push(new THREE.Vector3(cx, cy, cz));
  }

  // ---- Build pivot hierarchy: steer group -> spin group -> picked mesh parts ----
  const steerGroups: THREE.Group[] = [];
  const spinGroups: THREE.Group[] = [];
  for (let q = 0; q < 4; q++) {
    const steer = new THREE.Group();
    steer.position.copy(pivotCenters[q]);
    steer.name = `ExtWheelSteer_${q}`;
    const spin = new THREE.Group();
    spin.name = `ExtWheelSpin_${q}`;
    steer.add(spin);
    wrapper.add(steer);
    steerGroups.push(steer);
    spinGroups.push(spin);
  }

  for (const it of items) {
    const geo = it.mesh.geometry;
    const keep: number[] = [];
    const picked: number[][] = [[], [], [], []];
    let anyPicked = false;
    for (let t = 0; t < it.triCount; t++) {
      const a = it.index ? it.index[t * 3] : t * 3;
      const b = it.index ? it.index[t * 3 + 1] : t * 3 + 1;
      const c = it.index ? it.index[t * 3 + 2] : t * 3 + 2;
      const bk = it.bucket[t];
      if (bk < 0) keep.push(a, b, c);
      else {
        picked[bk].push(a, b, c);
        anyPicked = true;
      }
    }
    if (!anyPicked) continue;

    const keepGeo = geo.clone();
    keepGeo.setIndex(new THREE.BufferAttribute(Uint32Array.from(keep), 1));
    keepGeo.clearGroups();
    it.mesh.geometry = keepGeo;
    if (keep.length === 0) it.mesh.visible = false;

    for (let q = 0; q < 4; q++) {
      if (picked[q].length === 0) continue;
      const g = geo.clone();
      g.applyMatrix4(it.M);
      g.translate(-pivotCenters[q].x, -pivotCenters[q].y, -pivotCenters[q].z);
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(picked[q]), 1));
      g.clearGroups();
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const part = new THREE.Mesh(g, it.mesh.material);
      part.castShadow = true;
      part.receiveShadow = true;
      part.frustumCulled = false;
      spinGroups[q].add(part);
    }
  }

  for (let q = 0; q < 4; q++) {
    result.spinGroups.push(spinGroups[q]);
    if (q >= 2) result.steerGroups.push(steerGroups[q]);
  }
  return result;
}

const BAKED_BODY_CARS: ConstructorId[] = ['british_green', 'apex_bull', 'mclaren_mcl60'];

export async function loadConstructorGlbCar(
  constructorId?: ConstructorId,
  screenMat?: THREE.Material
): Promise<THREE.Group | null> {
  const url =
    (constructorId ? CONSTRUCTOR_GLB_MODELS[constructorId] : undefined) ?? '/models/car.glb';
  const labelMap: Partial<Record<ConstructorId, string>> = {
    rosso: 'Ferrari SF90',
    apex_bull: 'Red Bull RB19',
    british_green: 'Aston Martin AMR23',
    papaya: 'McLaren Gulf MCL36',
    mclaren_mcl60: 'McLaren MCL60',
    f1_2022: 'F1 2022 Concept',
    lotus_16: 'Lotus 16 (1959)',
    lotus_49c: 'Lotus 49C (1970)',
  };
  const label = constructorId ? labelMap[constructorId] : 'Carro F1 3D';
  const scene = await loadGlbWithProgress(url, label, Boolean(constructorId));
  if (!scene) return null;
  const isClassic = constructorId === 'lotus_16' || constructorId === 'lotus_49c';
  const wrapper = normalizeExternalF1Car(scene, screenMat, isClassic ? 4.35 : 5.55);
  try {
    const wheels = extractSpinningWheels(
      wrapper,
      constructorId ? BAKED_BODY_CARS.includes(constructorId) : false
    );
    wrapper.userData.wheels = wheels;
  } catch {
    wrapper.userData.wheels = { spinGroups: [], steerGroups: [] } as ExtractedWheels;
  }
  return wrapper;
}

export async function tryMountExternalCarBody(
  bodyTiltGroup: THREE.Group,
  screenMat?: THREE.Material,
  constructorId?: ConstructorId
): Promise<THREE.Group | null> {
  const wrapper = await loadConstructorGlbCar(constructorId, screenMat);
  if (!wrapper) return null;

  for (const child of bodyTiltGroup.children) {
    if (child.name !== 'SteeringWheelPivot' && child.name !== 'DriverHelmetGroup') {
      child.visible = false;
    }
  }
  wrapper.name = 'ExternalF1CarBody';
  bodyTiltGroup.add(wrapper);
  return wrapper;
}
