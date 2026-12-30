import * as THREE from 'three';
import {
  createCarLiveryTexture,
  createHaloDecalTexture,
  createHelmetTexture,
  createTireSidewallTexture,
  ProceduralTextureSet,
} from './textures';
import { ConstructorId, TeamLivery, TIRE_COMPOUNDS, TireCompound } from './types';
import {
  CONSTRUCTOR_GLB_MODELS,
  ExtractedWheels,
  loadConstructorGlbCar,
  tryMountExternalSteeringWheel,
} from './assetLoader';

export interface F1CarRig {
  root: THREE.Group;
  bodyTiltGroup: THREE.Group;
  frontLeftSteer: THREE.Group;
  frontRightSteer: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  drsFlapPivot: THREE.Group;
  steeringWheelPivot: THREE.Group;
  brakeLightMat: THREE.MeshStandardMaterial;
  setTireCompound: (compound: TireCompound) => void;
  setTireDirt: (dirt: number) => void;
  setBrakeHeat: (heat01: number) => void;
  setExhaustHeat: (intensity01: number, time: number) => void;
  setSteeringAnimation: (
    steerNorm: number,
    shiftDir: -1 | 0 | 1,
    shiftPulse: number
  ) => void;
  setWheelMotion: (spinRad: number, steerRad: number) => void;
  setDriverHelmetVisible: (visible: boolean) => void;
  setDriverHandsVisible: (visible: boolean) => void;
  setOnboardCameraView: (isOnboard: boolean) => void;
  setExternalConstructorModel: (constructorId?: ConstructorId) => void;
  setLivery: (livery: TeamLivery) => void;
  updateWheelDisplay: (
    gear: number,
    speedKmh: number,
    rpmRatio: number,
    ersPct: number,
    drsActive: boolean
  ) => void;
  setPitAnimation: (jackLiftY: number, wheelOutwardOffset: number) => void;
  dispose: () => void;
}

// Reusable zero-GC math scratchpads for 2-bone cockpit arm articulation
const _armAxisY = new THREE.Vector3(0, 1, 0);
const _wristLocal = new THREE.Vector3();
const _shoulderLocal = new THREE.Vector3();
const _elbowLocal = new THREE.Vector3();
const _segDir = new THREE.Vector3();
const _segMid = new THREE.Vector3();
const _segQuat = new THREE.Quaternion();

// Wheel placement constants (realistic 2025/2026 F1 proportions)
const FRONT_AXLE_Z = 1.76;
const FRONT_TRACK_X = 0.97;
const FRONT_TIRE_R = 0.36;
const FRONT_TIRE_HW = 0.19;

const REAR_AXLE_Z = -1.48;
const REAR_TRACK_X = 0.98;
const REAR_TIRE_R = 0.378;
const REAR_TIRE_HW = 0.242;

function applyPaintFinish(
  mat: THREE.MeshPhysicalMaterial,
  finish: TeamLivery['finish'],
  isPlayer: boolean
): void {
  if (finish === 'matte') {
    mat.metalness = 0.18;
    mat.roughness = 0.45;
    mat.clearcoat = 0.2;
    mat.clearcoatRoughness = 0.34;
    mat.envMapIntensity = 0.64;
  } else if (finish === 'metallic') {
    mat.metalness = 0.62;
    mat.roughness = 0.22;
    mat.clearcoat = 0.96;
    mat.clearcoatRoughness = 0.06;
    mat.envMapIntensity = 1.06;
  } else {
    mat.metalness = isPlayer ? 0.24 : 0.28;
    mat.roughness = 0.18;
    mat.clearcoat = 0.94;
    mat.clearcoatRoughness = 0.07;
    mat.envMapIntensity = 0.96;
  }
  mat.needsUpdate = true;
}

function orientArmSegment(
  mesh: THREE.Object3D,
  start: THREE.Vector3,
  end: THREE.Vector3,
  radiusScale = 1
): void {
  _segDir.subVectors(end, start);
  const len = Math.max(0.02, _segDir.length());
  _segMid.addVectors(start, end).multiplyScalar(0.5);
  mesh.position.copy(_segMid);
  _segDir.divideScalar(len);
  _segQuat.setFromUnitVectors(_armAxisY, _segDir);
  mesh.quaternion.copy(_segQuat);
  mesh.scale.set(radiusScale, len, radiusScale);
}

const compoundSidewallCache: Partial<Record<TireCompound, THREE.CanvasTexture>> = {};

function getCompoundSidewallTexture(
  compound: TireCompound,
  maxAniso: number
): THREE.CanvasTexture {
  const existing = compoundSidewallCache[compound];
  if (existing) return existing;
  const tex = createTireSidewallTexture(TIRE_COMPOUNDS[compound].colorHex, maxAniso);
  compoundSidewallCache[compound] = tex;
  return tex;
}

// ===========================================================================
// PARAMETRIC SCULPTED MODERN F1 GEOMETRY BUILDERS (ZERO-BLOCKY, OUTWARD NORMALS)
// ===========================================================================

interface HullStation {
  z: number;
  halfWBot: number;
  halfWTop: number;
  yBot: number;
  yTop: number;
  topCrown: number; // 0.35..1.0 (higher = sharper central spine, lower = flatter deck)
  sideBulge?: number; // extra lateral bulge at mid-height
}

/**
 * Builds a closed, smoothly lofted symmetrical 3D fuselage along the Z axis (front +Z -> rear -Z)
 * with mathematically verified outward normals and smooth bodywork UV projection.
 */
function createLoftedHullGeometry(
  stations: HullStation[],
  radialSegments = 24
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = radialSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const zMax = stations[0].z;
  const zMin = stations[numStations - 1].z;
  const zSpan = Math.max(0.01, zMax - zMin);

  for (let s = 0; s < numStations; s++) {
    const st = stations[s];
    const u = (zMax - st.z) / zSpan;
    const midY = (st.yBot + st.yTop) * 0.5;
    const halfH = Math.max(0.005, (st.yTop - st.yBot) * 0.5);
    const bulge = st.sideBulge ?? 0;

    for (let r = 0; r < ringVerts; r++) {
      const frac = r / radialSegments;
      const theta = frac * Math.PI * 2;
      const c = Math.cos(theta);
      const sn = Math.sin(theta);

      // Smooth superellipse cross-section: flat bottom plank, sculpted curved cheeks, crowned top spine
      const topMix = sn > 0 ? sn : 0;
      const botMix = sn < 0 ? -sn : 0;
      const baseHalfW =
        st.halfWBot * (1 - topMix * 0.72) +
        st.halfWTop * (topMix * 0.72) +
        bulge * (1 - Math.abs(sn));

      const sidePow = sn >= 0 ? 0.76 : 0.62;
      const x = Math.sign(c) * Math.pow(Math.abs(c), sidePow) * baseHalfW;

      let yOffset: number;
      if (sn >= 0) {
        yOffset = Math.pow(sn, st.topCrown) * halfH;
      } else {
        // Flatter aerodynamic bottom surface
        yOffset = -Math.pow(botMix, 0.52) * halfH;
      }
      const y = midY + yOffset;

      positions.push(x, y, st.z);
      // Map vertical side/top cleanly into [0..1] V so pinstripe & sponsors align naturally
      const v = 0.5 - sn * 0.48;
      uvs.push(u, v);
    }
  }

  // Side surface quads: outward normal = (s+1 - s) x (r+1 - r) -> indices (a, c, b), (b, c, d)
  for (let s = 0; s < numStations - 1; s++) {
    for (let r = 0; r < radialSegments; r++) {
      const a = s * ringVerts + r;
      const b = a + 1;
      const c = (s + 1) * ringVerts + r;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Front cap (+Z outward normal)
  const frontCenterIdx = positions.length / 3;
  const st0 = stations[0];
  positions.push(0, (st0.yBot + st0.yTop) * 0.5, st0.z + 0.012);
  uvs.push(0, 0.5);
  for (let r = 0; r < radialSegments; r++) {
    indices.push(frontCenterIdx, r, r + 1);
  }

  // Rear cap (-Z outward normal)
  const rearCenterIdx = positions.length / 3;
  const stLast = stations[numStations - 1];
  const lastBase = (numStations - 1) * ringVerts;
  positions.push(0, (stLast.yBot + stLast.yTop) * 0.5, stLast.z - 0.012);
  uvs.push(1, 0.5);
  for (let r = 0; r < radialSegments; r++) {
    indices.push(rearCenterIdx, lastBase + r + 1, lastBase + r);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface SidepodStation {
  z: number;
  xInner: number;
  xOuter: number;
  yBot: number;
  yTop: number;
  undercutIndent: number; // pushes lower outer wall inward for authentic ground-effect undercut!
  gullyDrop: number; // downwash waterslide dish along top shoulder
}

/**
 * Builds an organically sculpted modern F1 ground-effect downwash sidepod for left (+1) or right (-1) side
 * with overhanging intake lip, deep undercut flank, waterslide top deck, and tight coke-bottle taper.
 */
function createSculptedSidepodGeometry(
  side: 1 | -1,
  stations: SidepodStation[],
  radialSegments = 22
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = radialSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const zMax = stations[0].z;
  const zMin = stations[numStations - 1].z;
  const zSpan = Math.max(0.01, zMax - zMin);

  for (let s = 0; s < numStations; s++) {
    const st = stations[s];
    const u = (zMax - st.z) / zSpan;
    const cx = (st.xInner + st.xOuter) * 0.5;
    const halfW = Math.max(0.015, (st.xOuter - st.xInner) * 0.5);
    const cy = (st.yBot + st.yTop) * 0.5;
    const halfH = Math.max(0.015, (st.yTop - st.yBot) * 0.5);

    for (let r = 0; r < ringVerts; r++) {
      const frac = r / radialSegments;
      const theta = frac * Math.PI * 2;
      const c = Math.cos(theta);
      const sn = Math.sin(theta);

      // Sculpted rounded-box outer cheek with dramatic lower undercut pinch
      let localX = cx + Math.sign(c) * Math.pow(Math.abs(c), 0.68) * halfW;
      if (c > 0 && sn < 0) {
        // Pull lower-outer quadrant inward for true modern F1 undercut!
        localX -= st.undercutIndent * c * (-sn);
      }

      let localY = cy + Math.sign(sn) * Math.pow(Math.abs(sn), 0.72) * halfH;
      if (sn > 0.35 && Math.abs(c) < 0.6) {
        // Subtle downwash waterslide gully on top deck
        localY -= st.gullyDrop * (1 - Math.abs(c) / 0.6) * (sn - 0.35) * 1.4;
      }

      positions.push(side * localX, localY, st.z);
      // Map vertical side (0=top, 1=bottom) cleanly so carbon waist & accent pinstripe flow along undercut!
      const v = 0.5 - sn * 0.48;
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < numStations - 1; s++) {
    for (let r = 0; r < radialSegments; r++) {
      const a = s * ringVerts + r;
      const b = a + 1;
      const c = (s + 1) * ringVerts + r;
      const d = c + 1;
      if (side > 0) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        // Flip winding when mirrored across X so normals point cleanly outward
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  // Front cap
  const frontCenterIdx = positions.length / 3;
  const st0 = stations[0];
  positions.push(side * (st0.xInner + st0.xOuter) * 0.5, (st0.yBot + st0.yTop) * 0.5, st0.z + 0.005);
  uvs.push(0, 0.5);
  for (let r = 0; r < radialSegments; r++) {
    if (side > 0) {
      indices.push(frontCenterIdx, r, r + 1);
    } else {
      indices.push(frontCenterIdx, r + 1, r);
    }
  }

  // Rear cap
  const rearCenterIdx = positions.length / 3;
  const stLast = stations[numStations - 1];
  const lastBase = (numStations - 1) * ringVerts;
  positions.push(
    side * (stLast.xInner + stLast.xOuter) * 0.5,
    (stLast.yBot + stLast.yTop) * 0.5,
    stLast.z - 0.005
  );
  uvs.push(1, 0.5);
  for (let r = 0; r < radialSegments; r++) {
    if (side > 0) {
      indices.push(rearCenterIdx, lastBase + r + 1, lastBase + r);
    } else {
      indices.push(rearCenterIdx, lastBase + r, lastBase + r + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface SweptWingSpec {
  span: number;
  chordCenter: number;
  chordTip: number;
  thickness: number;
  sweepBack: number; // positive sweeps tips rearward (-Z)
  sweepPow?: number;
  archY: number; // positive lifts tips relative to center (or negative drops center spoon)
  aoaCenterRad: number; // positive tilts trailing edge UP (downforce!)
  aoaTipRad: number;
  camber: number;
  spanSegments?: number;
  chordSegments?: number;
}

/**
 * Builds a true swept, cambered, arched 3D airfoil wing element (NOT a flat box!)
 * Centered around local (0, 0, 0) with verified outward normals.
 */
function createSweptAirfoilWingGeometry(spec: SweptWingSpec): THREE.BufferGeometry {
  const spanSegs = spec.spanSegments ?? 24;
  const halfLoop = spec.chordSegments ?? 8;
  const ringVerts = halfLoop * 2 + 1;
  const halfSpan = spec.span * 0.5;
  const sweepPow = spec.sweepPow ?? 1.45;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Normalized airfoil contour points (s = 0 at LE -> top -> TE -> bottom -> LE)
  // Using cosine clustering near leading & trailing edges for crisp aerodynamic curvature
  const profile: { cz: number; cy: number }[] = [];
  for (let j = 0; j < ringVerts; j++) {
    const isTop = j <= halfLoop;
    const t = isTop ? j / halfLoop : (ringVerts - 1 - j) / halfLoop; // 0 = LE (+0.5), 1 = TE (-0.5)
    const xc = 0.5 * (1 - Math.cos(t * Math.PI)); // 0 at LE .. 1 at TE
    // Classic NACA-inspired symmetrical thickness distribution
    const yt =
      5.0 *
      (0.2969 * Math.sqrt(Math.max(0, xc)) -
        0.126 * xc -
        0.3516 * xc * xc +
        0.2843 * xc * xc * xc -
        0.1015 * xc * xc * xc * xc);
    const yc = spec.camber * 4 * xc * (1 - xc); // gentle cambered arch
    const localZ = 0.5 - xc; // +0.5 at leading edge, -0.5 at trailing edge
    const localY = yc + (isTop ? yt : -yt * 0.72);
    profile.push({ cz: localZ, cy: localY });
  }

  for (let i = 0; i <= spanSegs; i++) {
    const frac = i / spanSegs; // 0 (-X) .. 1 (+X)
    const t = frac * 2 - 1; // -1 .. +1
    const u = Math.abs(t); // 0 center .. 1 tip
    const x = t * halfSpan;

    const chord = spec.chordCenter + (spec.chordTip - spec.chordCenter) * Math.pow(u, 1.2);
    const thick = spec.thickness * (1 - u * 0.14);
    const zSweep = -spec.sweepBack * Math.pow(u, sweepPow);
    const yArch = spec.archY * (1 - Math.cos(u * Math.PI * 0.5));
    const aoa = spec.aoaCenterRad + (spec.aoaTipRad - spec.aoaCenterRad) * u;
    const cosA = Math.cos(aoa);
    const sinA = Math.sin(aoa);

    for (let j = 0; j < ringVerts; j++) {
      const p = profile[j];
      const pz = p.cz * chord;
      const py = p.cy * thick;

      // Positive aoa lifts trailing edge (-Z -> +Y) for authentic F1 downforce pitch
      const rz = pz * cosA + py * sinA;
      const ry = -pz * sinA + py * cosA;

      positions.push(x, yArch + ry, zSweep + rz);
      uvs.push(frac, j / (ringVerts - 1));
    }
  }

  // Span quads: (a, c, b), (b, c, d) verified outward on top, bottom, LE & TE!
  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < ringVerts - 1; j++) {
      const a = i * ringVerts + j;
      const b = a + 1;
      const c = (i + 1) * ringVerts + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // End caps (-X and +X)
  const capEnd = (stationIdx: number, isPositiveX: boolean) => {
    const base = stationIdx * ringVerts;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < ringVerts - 1; j++) {
      cx += positions[(base + j) * 3];
      cy += positions[(base + j) * 3 + 1];
      cz += positions[(base + j) * 3 + 2];
    }
    const cnt = ringVerts - 1;
    const centerIdx = positions.length / 3;
    positions.push(cx / cnt, cy / cnt, cz / cnt);
    uvs.push(isPositiveX ? 1 : 0, 0.5);
    for (let j = 0; j < ringVerts - 1; j++) {
      if (isPositiveX) {
        indices.push(centerIdx, base + j, base + j + 1);
      } else {
        indices.push(centerIdx, base + j + 1, base + j);
      }
    }
  };
  capEnd(0, false);
  capEnd(spanSegs, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Shared reusable car geometry cache to keep GPU memory tight across all 8 cars */
interface SharedCarGeometries {
  frontTire: THREE.LatheGeometry;
  rearTire: THREE.LatheGeometry;
  frontRimBarrel: THREE.CylinderGeometry;
  rearRimBarrel: THREE.CylinderGeometry;
  rimOuterLipFront: THREE.TorusGeometry;
  rimOuterLipRear: THREE.TorusGeometry;
  nutGeo: THREE.CylinderGeometry;
  spokeGeo: THREE.BoxGeometry;
  brakeDiscGeo: THREE.CylinderGeometry;
  haloTubeGeo: THREE.TubeGeometry;
  noseMonocoqueGeo: THREE.BufferGeometry;
  rearEngineCoverGeo: THREE.BufferGeometry;
  sidepodLeftGeo: THREE.BufferGeometry;
  sidepodRightGeo: THREE.BufferGeometry;
  floorGeo: THREE.ExtrudeGeometry;
  floorEdgeWingLeftGeo: THREE.ExtrudeGeometry;
  floorEdgeWingRightGeo: THREE.ExtrudeGeometry;
  sharkFinGeo: THREE.ExtrudeGeometry;
  fwMainGeo: THREE.BufferGeometry;
  fwFlap1Geo: THREE.BufferGeometry;
  fwFlap2Geo: THREE.BufferGeometry;
  fwFlap3Geo: THREE.BufferGeometry;
  endplateFrontGeo: THREE.ExtrudeGeometry;
  frontDiveplaneGeo: THREE.ExtrudeGeometry;
  rwMainGeo: THREE.BufferGeometry;
  rwDrsGeo: THREE.BufferGeometry;
  rwBeamLowerGeo: THREE.BufferGeometry;
  rwBeamUpperGeo: THREE.BufferGeometry;
  endplateRearGeo: THREE.ExtrudeGeometry;
  swanNeckPylonGeo: THREE.ExtrudeGeometry;
  diffuserFinGeo: THREE.BoxGeometry;
  airboxScoopGeo: THREE.ExtrudeGeometry;
}

let cachedGeos: SharedCarGeometries | null = null;

function createTireLathe(radius: number, halfWidth: number): THREE.LatheGeometry {
  // Modern 18-inch low-profile F1 slick tire with crisp rounded shoulder & bead lip
  const pts: THREE.Vector2[] = [];
  const rimR = radius * 0.64;
  pts.push(new THREE.Vector2(rimR, -halfWidth * 0.88));
  pts.push(new THREE.Vector2(radius * 0.84, -halfWidth));
  pts.push(new THREE.Vector2(radius * 0.945, -halfWidth * 0.96));
  pts.push(new THREE.Vector2(radius * 0.992, -halfWidth * 0.82));
  pts.push(new THREE.Vector2(radius, -halfWidth * 0.58));
  pts.push(new THREE.Vector2(radius, halfWidth * 0.58));
  pts.push(new THREE.Vector2(radius * 0.992, halfWidth * 0.82));
  pts.push(new THREE.Vector2(radius * 0.945, halfWidth * 0.96));
  pts.push(new THREE.Vector2(radius * 0.84, halfWidth));
  pts.push(new THREE.Vector2(rimR, halfWidth * 0.88));

  const geo = new THREE.LatheGeometry(pts, 32);
  geo.rotateZ(Math.PI / 2); // Align axle along X axis
  geo.computeVertexNormals();
  return geo;
}

function getSharedGeometries(): SharedCarGeometries {
  if (cachedGeos) return cachedGeos;

  // 1. 18-inch Low-Profile Slick Tires & Forged Alloy Rim Barrels
  const frontTire = createTireLathe(FRONT_TIRE_R, FRONT_TIRE_HW);
  const rearTire = createTireLathe(REAR_TIRE_R, REAR_TIRE_HW);

  const frontRimBarrel = new THREE.CylinderGeometry(
    FRONT_TIRE_R * 0.645,
    FRONT_TIRE_R * 0.645,
    FRONT_TIRE_HW * 1.48,
    24,
    1,
    true
  );
  frontRimBarrel.rotateZ(Math.PI / 2);

  const rearRimBarrel = new THREE.CylinderGeometry(
    REAR_TIRE_R * 0.645,
    REAR_TIRE_R * 0.645,
    REAR_TIRE_HW * 1.48,
    24,
    1,
    true
  );
  rearRimBarrel.rotateZ(Math.PI / 2);

  const rimOuterLipFront = new THREE.TorusGeometry(FRONT_TIRE_R * 0.64, 0.013, 8, 28);
  rimOuterLipFront.rotateY(Math.PI / 2);
  const rimOuterLipRear = new THREE.TorusGeometry(REAR_TIRE_R * 0.64, 0.014, 8, 28);
  rimOuterLipRear.rotateY(Math.PI / 2);

  const nutGeo = new THREE.CylinderGeometry(0.052, 0.044, 0.28, 12);
  nutGeo.rotateZ(Math.PI / 2);

  const spokeGeo = new THREE.BoxGeometry(0.036, 0.215, 0.018);
  const brakeDiscGeo = new THREE.CylinderGeometry(0.195, 0.195, 0.038, 22);
  brakeDiscGeo.rotateZ(Math.PI / 2);

  // 2. Sculpted Modern F1 Halo Safety Arch
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.64, -0.34),
    new THREE.Vector3(-0.365, 0.79, 0.14),
    new THREE.Vector3(-0.23, 0.84, 0.50),
    new THREE.Vector3(0.0, 0.85, 0.64),
    new THREE.Vector3(0.23, 0.84, 0.50),
    new THREE.Vector3(0.365, 0.79, 0.14),
    new THREE.Vector3(0.34, 0.64, -0.34),
  ]);
  const haloTubeGeo = new THREE.TubeGeometry(haloCurve, 40, 0.04, 16, false);
  haloTubeGeo.computeVertexNormals();

  // 3. Long, Ultra-Low Sculpted F1 Needle Nose + Survival Cell Monocoque (front -> cockpit)
  const noseMonocoqueGeo = createLoftedHullGeometry(
    [
      { z: 2.76, halfWBot: 0.072, halfWTop: 0.052, yBot: 0.155, yTop: 0.228, topCrown: 0.65 },
      { z: 2.55, halfWBot: 0.11, halfWTop: 0.088, yBot: 0.165, yTop: 0.275, topCrown: 0.62 },
      { z: 2.2, halfWBot: 0.145, halfWTop: 0.125, yBot: 0.185, yTop: 0.36, topCrown: 0.6 },
      { z: 1.78, halfWBot: 0.185, halfWTop: 0.168, yBot: 0.21, yTop: 0.455, topCrown: 0.58 },
      { z: 1.32, halfWBot: 0.235, halfWTop: 0.22, yBot: 0.19, yTop: 0.555, topCrown: 0.55 },
      { z: 0.88, halfWBot: 0.285, halfWTop: 0.275, yBot: 0.16, yTop: 0.625, topCrown: 0.5 },
      { z: 0.54, halfWBot: 0.315, halfWTop: 0.305, yBot: 0.15, yTop: 0.635, topCrown: 0.48 },
      { z: 0.15, halfWBot: 0.32, halfWTop: 0.295, yBot: 0.15, yTop: 0.61, topCrown: 0.46 },
      { z: -0.34, halfWBot: 0.31, halfWTop: 0.285, yBot: 0.15, yTop: 0.63, topCrown: 0.48 },
    ],
    24
  );

  // 4. Tall Oval Roll-Hoop Engine Cover tapering smoothly into Coke-Bottle Rear Crash Structure
  const rearEngineCoverGeo = createLoftedHullGeometry(
    [
      { z: -0.3, halfWBot: 0.305, halfWTop: 0.18, yBot: 0.16, yTop: 0.72, topCrown: 0.62, sideBulge: 0.03 },
      { z: -0.44, halfWBot: 0.31, halfWTop: 0.145, yBot: 0.16, yTop: 0.995, topCrown: 0.74, sideBulge: 0.04 },
      { z: -0.68, halfWBot: 0.295, halfWTop: 0.135, yBot: 0.17, yTop: 0.97, topCrown: 0.76, sideBulge: 0.03 },
      { z: -1.04, halfWBot: 0.265, halfWTop: 0.115, yBot: 0.18, yTop: 0.87, topCrown: 0.78, sideBulge: 0.02 },
      { z: -1.42, halfWBot: 0.205, halfWTop: 0.088, yBot: 0.195, yTop: 0.72, topCrown: 0.8 },
      { z: -1.78, halfWBot: 0.145, halfWTop: 0.068, yBot: 0.22, yTop: 0.56, topCrown: 0.8 },
      { z: -2.06, halfWBot: 0.095, halfWTop: 0.052, yBot: 0.26, yTop: 0.44, topCrown: 0.75 },
    ],
    24
  );

  // 5. Sculpted Modern Ground-Effect Downwash Sidepods (Left +1 & Right -1)
  const podStations: SidepodStation[] = [
    { z: 0.64, xInner: 0.28, xOuter: 0.71, yBot: 0.34, yTop: 0.615, undercutIndent: 0.11, gullyDrop: 0.01 },
    { z: 0.46, xInner: 0.28, xOuter: 0.79, yBot: 0.25, yTop: 0.64, undercutIndent: 0.17, gullyDrop: 0.025 },
    { z: 0.12, xInner: 0.26, xOuter: 0.805, yBot: 0.21, yTop: 0.635, undercutIndent: 0.16, gullyDrop: 0.04 },
    { z: -0.34, xInner: 0.22, xOuter: 0.76, yBot: 0.195, yTop: 0.59, undercutIndent: 0.13, gullyDrop: 0.05 },
    { z: -0.82, xInner: 0.18, xOuter: 0.64, yBot: 0.19, yTop: 0.51, undercutIndent: 0.1, gullyDrop: 0.04 },
    { z: -1.28, xInner: 0.14, xOuter: 0.46, yBot: 0.19, yTop: 0.42, undercutIndent: 0.07, gullyDrop: 0.02 },
    { z: -1.68, xInner: 0.10, xOuter: 0.27, yBot: 0.20, yTop: 0.34, undercutIndent: 0.04, gullyDrop: 0.0 },
  ];
  const sidepodLeftGeo = createSculptedSidepodGeometry(1, podStations, 22);
  const sidepodRightGeo = createSculptedSidepodGeometry(-1, podStations, 22);

  // 6. Ground-Effect Carbon Venturi Underfloor + Slotted Floor-Edge Wing
  const floorShape = new THREE.Shape();
  floorShape.moveTo(-0.34, 1.12);
  floorShape.lineTo(-0.88, 0.72);
  floorShape.lineTo(-0.92, -0.95);
  floorShape.quadraticCurveTo(-0.84, -1.32, -0.62, -1.66);
  floorShape.lineTo(-0.46, -2.02);
  floorShape.lineTo(0.46, -2.02);
  floorShape.lineTo(0.62, -1.66);
  floorShape.quadraticCurveTo(0.84, -1.32, 0.92, -0.95);
  floorShape.lineTo(0.88, 0.72);
  floorShape.lineTo(0.34, 1.12);
  floorShape.closePath();
  const floorGeo = new THREE.ExtrudeGeometry(floorShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.016,
    bevelSegments: 2,
  });
  floorGeo.rotateX(Math.PI / 2);
  floorGeo.computeVertexNormals();

  // Raised sculpted carbon outer floor-edge wing strips (separate L/R to preserve outward normals)
  const buildFloorEdgeWing = (side: 1 | -1) => {
    const s = new THREE.Shape();
    if (side > 0) {
      s.moveTo(0.84, 0.74);
      s.lineTo(0.955, 0.64);
      s.lineTo(0.96, -0.92);
      s.lineTo(0.86, -1.06);
      s.lineTo(0.84, -0.82);
    } else {
      s.moveTo(-0.84, 0.74);
      s.lineTo(-0.84, -0.82);
      s.lineTo(-0.86, -1.06);
      s.lineTo(-0.96, -0.92);
      s.lineTo(-0.955, 0.64);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.045,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  };
  const floorEdgeWingLeftGeo = buildFloorEdgeWing(1);
  const floorEdgeWingRightGeo = buildFloorEdgeWing(-1);

  // 7. Sleek Modern Dorsal Shark Fin Spine
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.56, 0.985);
  finShape.quadraticCurveTo(-1.12, 0.95, -1.62, 0.89);
  finShape.lineTo(-1.74, 0.83);
  finShape.lineTo(-1.82, 0.54);
  finShape.lineTo(-0.62, 0.64);
  finShape.closePath();
  const sharkFinGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.02,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 2,
  });
  sharkFinGeo.translate(0, 0, -0.01);
  sharkFinGeo.rotateY(-Math.PI / 2);
  sharkFinGeo.computeVertexNormals();

  // 8. 4-Element Swept & Arched Modern Front Wing (matches reference photos 4 & 5!)
  const fwMainGeo = createSweptAirfoilWingGeometry({
    span: 1.98,
    chordCenter: 0.34,
    chordTip: 0.25,
    thickness: 0.044,
    sweepBack: 0.26,
    sweepPow: 1.35,
    archY: 0.032,
    aoaCenterRad: 0.06,
    aoaTipRad: 0.14,
    camber: 0.04,
    spanSegments: 28,
  });

  const fwFlap1Geo = createSweptAirfoilWingGeometry({
    span: 1.94,
    chordCenter: 0.22,
    chordTip: 0.19,
    thickness: 0.03,
    sweepBack: 0.28,
    sweepPow: 1.35,
    archY: 0.055,
    aoaCenterRad: 0.16,
    aoaTipRad: 0.26,
    camber: 0.05,
    spanSegments: 26,
  });

  const fwFlap2Geo = createSweptAirfoilWingGeometry({
    span: 1.88,
    chordCenter: 0.175,
    chordTip: 0.155,
    thickness: 0.026,
    sweepBack: 0.3,
    sweepPow: 1.38,
    archY: 0.072,
    aoaCenterRad: 0.28,
    aoaTipRad: 0.38,
    camber: 0.055,
    spanSegments: 24,
  });

  const fwFlap3Geo = createSweptAirfoilWingGeometry({
    span: 1.8,
    chordCenter: 0.145,
    chordTip: 0.13,
    thickness: 0.022,
    sweepBack: 0.31,
    sweepPow: 1.4,
    archY: 0.088,
    aoaCenterRad: 0.4,
    aoaTipRad: 0.5,
    camber: 0.06,
    spanSegments: 22,
  });

  // Sculpted Modern Front Wing Endplate + Outer Curved Diveplane Winglet
  const fEndShape = new THREE.Shape();
  fEndShape.moveTo(2.04, 0.075);
  fEndShape.lineTo(2.74, 0.085);
  fEndShape.quadraticCurveTo(2.72, 0.23, 2.52, 0.355);
  fEndShape.quadraticCurveTo(2.26, 0.415, 2.04, 0.36);
  fEndShape.closePath();
  const endplateFrontGeo = new THREE.ExtrudeGeometry(fEndShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 16,
  });
  endplateFrontGeo.translate(0, 0, -0.012);
  endplateFrontGeo.rotateY(-Math.PI / 2);
  endplateFrontGeo.computeVertexNormals();

  const diveShape = new THREE.Shape();
  diveShape.moveTo(2.14, 0.16);
  diveShape.quadraticCurveTo(2.42, 0.18, 2.66, 0.14);
  diveShape.lineTo(2.64, 0.175);
  diveShape.quadraticCurveTo(2.40, 0.24, 2.12, 0.25);
  diveShape.closePath();
  const frontDiveplaneGeo = new THREE.ExtrudeGeometry(diveShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  frontDiveplaneGeo.translate(0, 0, -0.0425);
  frontDiveplaneGeo.rotateY(-Math.PI / 2);
  frontDiveplaneGeo.computeVertexNormals();

  // 9. Modern Rolled-Corner Spoon Rear Wing + DRS Upper Flap + Dual Beam Wing + Swan-Neck Pylons
  const rwMainGeo = createSweptAirfoilWingGeometry({
    span: 1.12,
    chordCenter: 0.34,
    chordTip: 0.29,
    thickness: 0.052,
    sweepBack: -0.04,
    archY: 0.068, // signature modern F1 spoon dip in center!
    aoaCenterRad: 0.16,
    aoaTipRad: 0.12,
    camber: 0.075,
    spanSegments: 22,
  });

  const rwDrsGeo = createSweptAirfoilWingGeometry({
    span: 1.09,
    chordCenter: 0.22,
    chordTip: 0.205,
    thickness: 0.032,
    sweepBack: -0.02,
    archY: 0.028,
    aoaCenterRad: 0.34,
    aoaTipRad: 0.3,
    camber: 0.055,
    spanSegments: 20,
  });

  const rwBeamLowerGeo = createSweptAirfoilWingGeometry({
    span: 1.04,
    chordCenter: 0.22,
    chordTip: 0.19,
    thickness: 0.028,
    sweepBack: 0.04,
    archY: 0.02,
    aoaCenterRad: 0.22,
    aoaTipRad: 0.18,
    camber: 0.045,
    spanSegments: 16,
  });

  const rwBeamUpperGeo = createSweptAirfoilWingGeometry({
    span: 1.02,
    chordCenter: 0.16,
    chordTip: 0.145,
    thickness: 0.024,
    sweepBack: 0.05,
    archY: 0.024,
    aoaCenterRad: 0.32,
    aoaTipRad: 0.26,
    camber: 0.045,
    spanSegments: 16,
  });

  // Sculpted Modern Rear Wing Endplate with curved top transition & lower vent cutback
  const rEndShape = new THREE.Shape();
  rEndShape.moveTo(-1.82, 0.38);
  rEndShape.lineTo(-2.22, 0.42);
  rEndShape.quadraticCurveTo(-2.38, 0.64, -2.41, 1.07);
  rEndShape.quadraticCurveTo(-2.14, 1.12, -1.86, 1.01);
  rEndShape.quadraticCurveTo(-1.76, 0.84, -1.82, 0.38);
  rEndShape.closePath();
  const endplateRearGeo = new THREE.ExtrudeGeometry(rEndShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 3,
    curveSegments: 18,
  });
  endplateRearGeo.translate(0, 0, -0.013);
  endplateRearGeo.rotateY(-Math.PI / 2);
  endplateRearGeo.computeVertexNormals();

  // Curved S-profile Swan-Neck Rear Wing Pylon (arching over mainplane leading edge)
  const snShape = new THREE.Shape();
  snShape.moveTo(-1.82, 0.38);
  snShape.lineTo(-1.96, 0.38);
  snShape.quadraticCurveTo(-2.06, 0.72, -1.94, 0.92);
  snShape.quadraticCurveTo(-1.98, 0.98, -2.14, 0.96);
  snShape.lineTo(-2.14, 0.91);
  snShape.quadraticCurveTo(-2.02, 0.91, -1.98, 0.84);
  snShape.quadraticCurveTo(-1.94, 0.66, -1.82, 0.38);
  snShape.closePath();
  const swanNeckPylonGeo = new THREE.ExtrudeGeometry(snShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 14,
  });
  swanNeckPylonGeo.translate(0, 0, -0.011);
  swanNeckPylonGeo.rotateY(-Math.PI / 2);
  swanNeckPylonGeo.computeVertexNormals();

  const diffuserFinGeo = new THREE.BoxGeometry(0.02, 0.175, 0.44);

  // Authentic Oval/Triangular FIA Airbox Roll-Hoop Intake Collar
  const abOuter = new THREE.Shape();
  abOuter.moveTo(-0.145, 0.0);
  abOuter.quadraticCurveTo(-0.155, 0.175, 0.0, 0.21);
  abOuter.quadraticCurveTo(0.155, 0.175, 0.145, 0.0);
  abOuter.quadraticCurveTo(0.0, -0.035, -0.145, 0.0);
  const abHole = new THREE.Path();
  abHole.moveTo(-0.102, 0.025);
  abHole.quadraticCurveTo(-0.108, 0.142, 0.0, 0.168);
  abHole.quadraticCurveTo(0.108, 0.142, 0.102, 0.025);
  abHole.quadraticCurveTo(0.0, 0.005, -0.102, 0.025);
  abOuter.holes.push(abHole);
  const airboxScoopGeo = new THREE.ExtrudeGeometry(abOuter, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.014,
    bevelSegments: 3,
    curveSegments: 16,
  });
  airboxScoopGeo.translate(0, 0, -0.09);
  airboxScoopGeo.computeVertexNormals();

  cachedGeos = {
    frontTire,
    rearTire,
    frontRimBarrel,
    rearRimBarrel,
    rimOuterLipFront,
    rimOuterLipRear,
    nutGeo,
    spokeGeo,
    brakeDiscGeo,
    haloTubeGeo,
    noseMonocoqueGeo,
    rearEngineCoverGeo,
    sidepodLeftGeo,
    sidepodRightGeo,
    floorGeo,
    floorEdgeWingLeftGeo,
    floorEdgeWingRightGeo,
    sharkFinGeo,
    fwMainGeo,
    fwFlap1Geo,
    fwFlap2Geo,
    fwFlap3Geo,
    endplateFrontGeo,
    frontDiveplaneGeo,
    rwMainGeo,
    rwDrsGeo,
    rwBeamLowerGeo,
    rwBeamUpperGeo,
    endplateRearGeo,
    swanNeckPylonGeo,
    diffuserFinGeo,
    airboxScoopGeo,
  };
  return cachedGeos;
}

/**
 * Builds an aerodynamic teardrop-profile carbon suspension wishbone / pushrod arm
 * (flattened oval cross-section matching real F1 carbon aero shrouds).
 */
function createAeroWishboneRod(
  start: THREE.Vector3,
  end: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
  aeroFlatten = true
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = Math.max(0.01, dir.length());
  const geo = new THREE.CylinderGeometry(radius, radius, len, 8);
  if (aeroFlatten) {
    // Flatten vertically & elongate longitudinally into a true F1 aero airfoil wishbone shroud
    geo.scale(0.58, 1.0, 1.85);
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(start).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

export function createF1Car(
  livery: TeamLivery,
  textures: ProceduralTextureSet,
  castShadows: boolean
): F1CarRig {
  const geos = getSharedGeometries();
  const root = new THREE.Group();
  const bodyTiltGroup = new THREE.Group();
  root.add(bodyTiltGroup);

  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const isPlayerCar = livery.id === 'player';

  // Per-car 1024x1024 procedural team livery texture & compound 18-inch tire sidewall branding
  let currentLiveryTex = createCarLiveryTexture(livery, textures.maxAniso);
  const sidewallTex = createTireSidewallTexture(livery.tireStripe, textures.maxAniso);
  ownedTextures.push(currentLiveryTex, sidewallTex);

  // 1. Deep Automotive Paint with 1024x1024 Livery + Panel Seam Normal Map (non-glare calibrated)
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: currentLiveryTex,
    normalMap: textures.carPanelNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
  });
  applyPaintFinish(paintMat, livery.finish, isPlayerCar);

  // 1b. Clean Solid Team Paint for Wing Flaps, Endplates & Halo Fairings
  const solidPaintMat = new THREE.MeshPhysicalMaterial({
    color: livery.primary,
  });
  applyPaintFinish(solidPaintMat, livery.finish, isPlayerCar);

  // 2. High-Contrast Secondary Accent Paint (smooth passing floodlight glint, zero glare)
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: livery.accent,
    metalness: 0.26,
    roughness: 0.32,
    clearcoat: 0.45,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.55,
  });

  // 3. Exposed 2x2 Diagonal Twill Carbon Fiber (Halo & aero wings — deep satin clearcoat glint)
  const carbonMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.carbonMap,
    normalMap: textures.carbonNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    metalness: 0.32,
    roughness: 0.28,
    clearcoat: 0.78,
    clearcoatRoughness: 0.14,
    sheen: 0.28,
    sheenRoughness: 0.36,
    sheenColor: new THREE.Color(0x94a3b8),
    envMapIntensity: 0.82,
  });

  // 3b. Ultra-Dark Recessed Intake Cavity Matte Black (radiator inlets, airbox interior, exhaust throat)
  const darkCavityMat = new THREE.MeshStandardMaterial({
    color: 0x07080b,
    roughness: 0.95,
    metalness: 0.05,
    envMapIntensity: 0.08,
  });

  // 4. Dynamic Tire Tread Texture (Player car gets live grass & dirt accumulation canvas!)
  let tireDirtCanvas: HTMLCanvasElement | null = null;
  let tireDirtCtx: CanvasRenderingContext2D | null = null;
  let tireDirtBaseCanvas: HTMLCanvasElement | null = null;
  let dynamicTreadTex: THREE.CanvasTexture | null = null;
  let lastPaintedDirt = -1;

  if (isPlayerCar) {
    const srcImg = textures.tireTreadMap.image as HTMLCanvasElement;
    const tSize = srcImg.width || 256;
    tireDirtBaseCanvas = document.createElement('canvas');
    tireDirtBaseCanvas.width = tSize;
    tireDirtBaseCanvas.height = tSize;
    tireDirtBaseCanvas.getContext('2d')!.drawImage(srcImg, 0, 0, tSize, tSize);

    tireDirtCanvas = document.createElement('canvas');
    tireDirtCanvas.width = tSize;
    tireDirtCanvas.height = tSize;
    tireDirtCtx = tireDirtCanvas.getContext('2d')!;
    tireDirtCtx.drawImage(tireDirtBaseCanvas, 0, 0);

    dynamicTreadTex = new THREE.CanvasTexture(tireDirtCanvas);
    dynamicTreadTex.wrapS = THREE.RepeatWrapping;
    dynamicTreadTex.wrapT = THREE.RepeatWrapping;
    dynamicTreadTex.repeat.set(1, 3);
    dynamicTreadTex.colorSpace = THREE.SRGBColorSpace;
    dynamicTreadTex.anisotropy = textures.maxAniso;
    ownedTextures.push(dynamicTreadTex);
  }

  // Worn Dark Charcoal Slick Tire Contact Patch (#18181a, gritty matte roughness 0.88)
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: dynamicTreadTex ?? textures.tireTreadMap,
    normalMap: textures.tireTreadNormal,
    normalScale: new THREE.Vector2(0.95, 0.95),
    metalness: 0.02,
    roughness: 0.88,
    envMapIntensity: 0.15,
  });

  // 4b. Smoother Dark Charcoal Tire Sidewall with 18" P-ZERO Branding & Compound Arcs
  const tireSidewallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: sidewallTex,
    metalness: 0.04,
    roughness: 0.65,
    envMapIntensity: 0.15,
  });

  // 5. Brushed Titanium / Alloy (exhaust, wastegates, pitot, floor stays, flap adjusters)
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x8f99a8,
    metalness: 0.82,
    roughness: 0.32,
    envMapIntensity: 0.45,
  });

  // 6. Satin Forged Magnesium Alloy Wheel Rims
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x1e232d,
    metalness: 0.86,
    roughness: 0.24,
    envMapIntensity: 0.75,
  });

  // 6b. Anodized Red/Gold Center-Lock Wheel Nut + Painted Multi-Piston Brake Calipers
  const wheelNutMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    metalness: 0.65,
    roughness: 0.28,
    envMapIntensity: 0.4,
  });

  const caliperMat = new THREE.MeshStandardMaterial({
    color: 0xcc1616,
    emissive: new THREE.Color(0x990b0b),
    emissiveIntensity: 0.85,
    metalness: 0.42,
    roughness: 0.32,
    envMapIntensity: 0.35,
  });

  // 6c. Dynamic Carbon-Ceramic Brake Discs (glow incandescent orange-red under heavy braking!)
  const brakeDiscMat = new THREE.MeshStandardMaterial({
    color: 0x3b3f47,
    emissive: new THREE.Color(0xff3800),
    emissiveIntensity: 0.0,
    metalness: 0.72,
    roughness: 0.38,
    envMapIntensity: 0.4,
    toneMapped: false,
  });

  // 7. Glossy Racing-Stripe Driver Helmet, Iridescent Tinted Visor & Exposed Carbon Halo
  let currentHelmetTex = createHelmetTexture(livery, textures.maxAniso);
  let currentHaloTex = createHaloDecalTexture(livery, textures.maxAniso);
  ownedTextures.push(currentHelmetTex, currentHaloTex);

  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: currentHelmetTex,
    metalness: 0.22,
    roughness: 0.16,
    clearcoat: 0.92,
    clearcoatRoughness: 0.1,
    envMapIntensity: 0.65,
  });

  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x09162e,
    metalness: 0.82,
    roughness: 0.1,
    clearcoat: 0.95,
    clearcoatRoughness: 0.06,
    envMapIntensity: 0.85,
  });

  const haloCarbonMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: currentHaloTex,
    normalMap: textures.carbonNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    metalness: 0.24,
    roughness: 0.34,
    clearcoat: 0.42,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.5,
  });

  // 8. Emissive Rear FIA Rain / ERS LED Blade
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xff1111,
    emissive: new THREE.Color(0xff1818),
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.1,
    toneMapped: false,
  });

  // 8b. Broadcast Yellow FIA T-Cam Housing Material
  const tcamYellowMat = new THREE.MeshStandardMaterial({
    color: 0xeadb2a,
    roughness: 0.36,
    metalness: 0.14,
    envMapIntensity: 0.3,
  });

  // 9. Multi-Layered Dense Contact Shadow + Baked Crevice AO Gradients
  const shadowCoreMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const shadowAmbientMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const creviceAoMat = new THREE.MeshBasicMaterial({
    map: textures.creviceAoMap,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  ownedMaterials.push(
    paintMat,
    solidPaintMat,
    accentMat,
    carbonMat,
    haloCarbonMat,
    darkCavityMat,
    tireMat,
    tireSidewallMat,
    metalMat,
    rimMat,
    wheelNutMat,
    caliperMat,
    brakeDiscMat,
    helmetMat,
    visorMat,
    brakeLightMat,
    tcamYellowMat,
    shadowCoreMat,
    shadowAmbientMat,
    creviceAoMat
  );

  // Dual-layer grounded contact shadow directly beneath every car
  const shadowCoreGeo = new THREE.PlaneGeometry(2.42, 5.75);
  const shadowAmbientGeo = new THREE.PlaneGeometry(3.35, 6.85);
  const aoQuadGeo = new THREE.PlaneGeometry(1, 1);
  ownedGeometries.push(shadowCoreGeo, shadowAmbientGeo, aoQuadGeo);

  const shadowCore = new THREE.Mesh(shadowCoreGeo, shadowCoreMat);
  shadowCore.rotation.x = -Math.PI / 2;
  shadowCore.position.set(0, 0.024, 0.14);
  root.add(shadowCore);

  const shadowAmbient = new THREE.Mesh(shadowAmbientGeo, shadowAmbientMat);
  shadowAmbient.rotation.x = -Math.PI / 2;
  shadowAmbient.position.set(0, 0.018, 0.14);
  root.add(shadowAmbient);

  // Baked Crevice AO gradients under front wing, rear diffuser, wheel wells & sidepod undercuts
  const frontWingAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
  frontWingAo.rotation.x = -Math.PI / 2;
  frontWingAo.scale.set(2.12, 0.84, 1);
  frontWingAo.position.set(0, 0.03, 2.52);
  root.add(frontWingAo);

  const rearWingAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
  rearWingAo.rotation.x = -Math.PI / 2;
  rearWingAo.scale.set(1.52, 0.94, 1);
  rearWingAo.position.set(0, 0.03, -2.08);
  root.add(rearWingAo);

  for (const side of [-1, 1]) {
    const frontWellAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
    frontWellAo.rotation.y = side * (Math.PI / 2);
    frontWellAo.scale.set(0.76, 0.62, 1);
    frontWellAo.position.set(side * 0.74, 0.36, FRONT_AXLE_Z);
    bodyTiltGroup.add(frontWellAo);

    const rearWellAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
    rearWellAo.rotation.y = side * (Math.PI / 2);
    rearWellAo.scale.set(0.84, 0.66, 1);
    rearWellAo.position.set(side * 0.72, 0.38, REAR_AXLE_Z);
    bodyTiltGroup.add(rearWellAo);

    const undercutAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
    undercutAo.rotation.x = -Math.PI / 2;
    undercutAo.scale.set(0.66, 2.05, 1);
    undercutAo.position.set(side * 0.6, 0.175, -0.26);
    bodyTiltGroup.add(undercutAo);
  }

  // =========================================================================
  // 1. GROUND-EFFECT CARBON UNDERFLOOR, VENTURI FENCES & FLOOR-EDGE WINGS
  // =========================================================================
  const floorMesh = new THREE.Mesh(geos.floorGeo, carbonMat);
  floorMesh.position.set(0, 0.155, 0);
  floorMesh.castShadow = castShadows;
  floorMesh.receiveShadow = true;
  bodyTiltGroup.add(floorMesh);

  const venturiFenceGeo = new THREE.BoxGeometry(0.014, 0.145, 0.52);
  const floorStayGeo = new THREE.CylinderGeometry(0.007, 0.007, 0.42, 6);
  ownedGeometries.push(venturiFenceGeo, floorStayGeo);

  for (const side of [-1, 1]) {
    // Slotted outer carbon floor-edge wing
    const edgeWing = new THREE.Mesh(
      side > 0 ? geos.floorEdgeWingLeftGeo : geos.floorEdgeWingRightGeo,
      carbonMat
    );
    edgeWing.position.set(0, 0.175, 0);
    edgeWing.castShadow = castShadows;
    bodyTiltGroup.add(edgeWing);

    // 3 sculpted front Venturi tunnel inlet strakes / bargeboard fences per side
    for (let v = 0; v < 3; v++) {
      const fence = new THREE.Mesh(venturiFenceGeo, carbonMat);
      fence.position.set(side * (0.44 + v * 0.19), 0.215, 0.72 - v * 0.05);
      fence.rotation.y = side * (0.22 - v * 0.05);
      bodyTiltGroup.add(fence);
    }

    // Metallic titanium rear floor stay rod (visible in track 3/4 photo!)
    const stay = new THREE.Mesh(floorStayGeo, metalMat);
    stay.position.set(side * 0.64, 0.34, -1.22);
    stay.rotation.z = side * 0.44;
    stay.rotation.x = 0.12;
    bodyTiltGroup.add(stay);
  }

  // =========================================================================
  // 2. SCULPTED NEEDLE NOSE, MONOCOQUE, ENGINE COVER & DOWNWASH SIDEPODS
  // =========================================================================
  const noseMonoMesh = new THREE.Mesh(geos.noseMonocoqueGeo, paintMat);
  noseMonoMesh.castShadow = castShadows;
  noseMonoMesh.receiveShadow = true;
  bodyTiltGroup.add(noseMonoMesh);

  const engineCoverMesh = new THREE.Mesh(geos.rearEngineCoverGeo, paintMat);
  engineCoverMesh.castShadow = castShadows;
  engineCoverMesh.receiveShadow = true;
  bodyTiltGroup.add(engineCoverMesh);

  // Subtle sculpted accent spine pinstripe along needle nose top ridge
  const nosePinstripeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.232, 2.74),
    new THREE.Vector3(0, 0.365, 2.18),
    new THREE.Vector3(0, 0.56, 1.32),
    new THREE.Vector3(0, 0.635, 0.72),
  ]);
  const nosePinstripeGeo = new THREE.TubeGeometry(nosePinstripeCurve, 18, 0.012, 6, false);
  nosePinstripeGeo.scale(2.8, 0.32, 1);
  ownedGeometries.push(nosePinstripeGeo);
  const nosePinstripe = new THREE.Mesh(nosePinstripeGeo, accentMat);
  bodyTiltGroup.add(nosePinstripe);

  // Sculpted Left (+X) & Right (-X) Undercut Downwash Sidepods
  const leftPod = new THREE.Mesh(geos.sidepodLeftGeo, paintMat);
  leftPod.castShadow = castShadows;
  leftPod.receiveShadow = true;
  bodyTiltGroup.add(leftPod);

  const rightPod = new THREE.Mesh(geos.sidepodRightGeo, paintMat);
  rightPod.castShadow = castShadows;
  rightPod.receiveShadow = true;
  bodyTiltGroup.add(rightPod);

  // Sculpted Curved Overbite Sidepod Radiator Intakes, Curved Airfoil Splitter Vanes & Teardrop Nose Cam Pods
  const intakeMouthShape = new THREE.Shape();
  intakeMouthShape.moveTo(-0.20, -0.055);
  intakeMouthShape.quadraticCurveTo(0.0, -0.088, 0.20, -0.045);
  intakeMouthShape.quadraticCurveTo(0.22, 0.02, 0.185, 0.072);
  intakeMouthShape.quadraticCurveTo(0.0, 0.095, -0.19, 0.068);
  intakeMouthShape.quadraticCurveTo(-0.22, 0.015, -0.20, -0.055);
  const intakeMouthGeo = new THREE.ExtrudeGeometry(intakeMouthShape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 3,
    curveSegments: 14,
  });
  intakeMouthGeo.center();
  intakeMouthGeo.computeVertexNormals();

  const intakeLipShape = new THREE.Shape();
  intakeLipShape.moveTo(-0.23, 0.0);
  intakeLipShape.quadraticCurveTo(0.0, 0.032, 0.23, -0.008);
  intakeLipShape.quadraticCurveTo(0.24, -0.022, 0.21, -0.024);
  intakeLipShape.quadraticCurveTo(0.0, 0.006, -0.21, -0.02);
  intakeLipShape.closePath();
  const intakeLipGeo = new THREE.ExtrudeGeometry(intakeLipShape, {
    depth: 0.17,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 3,
    curveSegments: 14,
  });
  intakeLipGeo.center();
  intakeLipGeo.computeVertexNormals();

  const intakeVaneGeo = new THREE.CapsuleGeometry(0.008, 0.34, 4, 8);
  intakeVaneGeo.rotateZ(Math.PI / 2);
  intakeVaneGeo.scale(1, 0.65, 3.8);

  const gillSlatGeo = new THREE.CapsuleGeometry(0.008, 0.095, 4, 8);
  gillSlatGeo.rotateZ(Math.PI / 2);
  gillSlatGeo.scale(1, 0.55, 2.2);

  // Teardrop aerodynamic FIA nose-flank broadcast camera pod (zero flat boxes)
  const noseCamShape = new THREE.Shape();
  noseCamShape.moveTo(0, -0.048);
  noseCamShape.quadraticCurveTo(0.042, -0.038, 0.036, 0.015);
  noseCamShape.quadraticCurveTo(0.018, 0.052, 0, 0.056);
  noseCamShape.quadraticCurveTo(-0.018, 0.052, -0.036, 0.015);
  noseCamShape.quadraticCurveTo(-0.042, -0.038, 0, -0.048);
  const noseCamGeo = new THREE.ExtrudeGeometry(noseCamShape, {
    depth: 0.022,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: 12,
  });
  noseCamGeo.rotateX(Math.PI / 2);
  noseCamGeo.center();
  noseCamGeo.computeVertexNormals();
  ownedGeometries.push(intakeMouthGeo, intakeLipGeo, intakeVaneGeo, gillSlatGeo, noseCamGeo);

  for (const side of [-1, 1]) {
    // Deep recessed curved radiator cavity mouth under the sidepod overbite
    const mouth = new THREE.Mesh(intakeMouthGeo, darkCavityMat);
    mouth.position.set(side * 0.50, 0.485, 0.62);
    mouth.rotation.y = side * -0.14;
    bodyTiltGroup.add(mouth);

    // Sleek overhanging curved upper intake lip ("overbite" shark-mouth)
    const lip = new THREE.Mesh(intakeLipGeo, solidPaintMat);
    lip.position.set(side * 0.51, 0.576, 0.665);
    lip.rotation.y = side * -0.14;
    lip.rotation.x = 0.08;
    bodyTiltGroup.add(lip);

    // Internal sculpted carbon airfoil flow-splitter vane inside radiator mouth
    const vane = new THREE.Mesh(intakeVaneGeo, carbonMat);
    vane.position.set(side * 0.50, 0.488, 0.64);
    vane.rotation.y = side * -0.14;
    bodyTiltGroup.add(vane);

    // Curved 3D accent pinstripe tracing the sidepod lower waist & nose flank
    const waistCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.21, 0.34, 1.48),
      new THREE.Vector3(side * 0.31, 0.39, 0.84),
      new THREE.Vector3(side * 0.78, 0.44, 0.34),
      new THREE.Vector3(side * 0.76, 0.39, -0.34),
      new THREE.Vector3(side * 0.56, 0.33, -0.96),
      new THREE.Vector3(side * 0.28, 0.28, -1.56),
    ]);
    const waistGeo = new THREE.TubeGeometry(waistCurve, 26, 0.011, 6, false);
    ownedGeometries.push(waistGeo);
    const waistStrip = new THREE.Mesh(waistGeo, accentMat);
    bodyTiltGroup.add(waistStrip);

    // 7 sculpted 3D angled cooling louver gills along upper engine-cover shoulder
    for (let g = 0; g < 7; g++) {
      const t = g / 6;
      const gill = new THREE.Mesh(gillSlatGeo, darkCavityMat);
      gill.position.set(
        side * (0.285 - t * 0.075),
        0.78 - t * 0.14,
        -0.58 - t * 0.68
      );
      gill.rotation.z = side * -0.58;
      gill.rotation.y = side * 0.18;
      bodyTiltGroup.add(gill);
    }

    // Sculpted aerodynamic teardrop FIA nose-flank broadcast camera pods
    const noseCam = new THREE.Mesh(noseCamGeo, carbonMat);
    noseCam.position.set(side * 0.23, 0.41, 1.44);
    noseCam.rotation.y = side * -0.14;
    bodyTiltGroup.add(noseCam);
  }

  // =========================================================================
  // 3. OVAL FIA AIRBOX ROLL HOOP, DORSAL SHARK FIN & BROADCAST T-CAM POD
  // =========================================================================
  const sharkFin = new THREE.Mesh(geos.sharkFinGeo, paintMat);
  sharkFin.castShadow = castShadows;
  bodyTiltGroup.add(sharkFin);

  // Sculpted hollow oval/triangular carbon airbox roll-hoop intake collar + deep dark interior
  const airboxCollar = new THREE.Mesh(geos.airboxScoopGeo, carbonMat);
  airboxCollar.position.set(0, 0.805, -0.37);
  airboxCollar.castShadow = castShadows;
  bodyTiltGroup.add(airboxCollar);

  const airboxInnerGeo = new THREE.CylinderGeometry(0.095, 0.08, 0.14, 14);
  airboxInnerGeo.rotateX(Math.PI / 2);
  ownedGeometries.push(airboxInnerGeo);
  const airboxInner = new THREE.Mesh(airboxInnerGeo, darkCavityMat);
  airboxInner.position.set(0, 0.895, -0.4);
  bodyTiltGroup.add(airboxInner);

  // Crisp accent roll-hoop border ring around airbox scoop
  const airboxTrimGeo = new THREE.TorusGeometry(0.118, 0.011, 8, 18, Math.PI * 1.15);
  ownedGeometries.push(airboxTrimGeo);
  const airboxTrim = new THREE.Mesh(airboxTrimGeo, accentMat);
  airboxTrim.position.set(0, 0.875, -0.275);
  airboxTrim.rotation.z = -Math.PI * 0.075;
  bodyTiltGroup.add(airboxTrim);

  // Broadcast T-Cam atop airbox grouped into tcamPodGroup (hidden in onboard T-Cam so ZERO yellow box clips view!)
  const tcamPodGroup = new THREE.Group();
  const tcamStemShape = new THREE.Shape();
  tcamStemShape.moveTo(-0.016, -0.032);
  tcamStemShape.quadraticCurveTo(0.018, 0, 0.016, 0.032);
  tcamStemShape.lineTo(-0.016, 0.032);
  tcamStemShape.quadraticCurveTo(-0.02, 0, -0.016, -0.032);
  const tcamStemGeo = new THREE.ExtrudeGeometry(tcamStemShape, {
    depth: 0.125,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  tcamStemGeo.rotateX(-Math.PI / 2);
  tcamStemGeo.center();
  tcamStemGeo.computeVertexNormals();

  const tcamBarGeo = new THREE.CapsuleGeometry(0.017, 0.27, 6, 12);
  tcamBarGeo.rotateZ(Math.PI / 2);
  tcamBarGeo.scale(1, 0.92, 1.65);

  const tcamCapGeo = new THREE.CapsuleGeometry(0.011, 0.28, 6, 12);
  tcamCapGeo.rotateZ(Math.PI / 2);
  tcamCapGeo.scale(1, 0.65, 1.5);

  const tcamWingletGeo = new THREE.CapsuleGeometry(0.008, 0.21, 4, 10);
  tcamWingletGeo.rotateZ(Math.PI / 2);
  tcamWingletGeo.scale(1, 0.6, 2.2);
  ownedGeometries.push(tcamStemGeo, tcamBarGeo, tcamCapGeo, tcamWingletGeo);

  const tcamStem = new THREE.Mesh(tcamStemGeo, carbonMat);
  tcamStem.position.set(0, 1.075, -0.46);
  const tcamBar = new THREE.Mesh(tcamBarGeo, carbonMat);
  tcamBar.position.set(0, 1.14, -0.46);
  const tcamCap = new THREE.Mesh(tcamCapGeo, isPlayerCar ? tcamYellowMat : accentMat);
  tcamCap.position.set(0, 1.158, -0.46);
  const tcamLowerWing = new THREE.Mesh(tcamWingletGeo, carbonMat);
  tcamLowerWing.position.set(0, 1.03, -0.44);
  tcamPodGroup.add(tcamStem, tcamBar, tcamCap, tcamLowerWing);
  bodyTiltGroup.add(tcamPodGroup);

  // =========================================================================
  // 4. SCULPTED CARBON COCKPIT TUB, CURVED HEADRESTS, GLOSSY 3D HELMET & WHEEL
  // =========================================================================
  // Ergonomic curved U-shaped carbon cockpit coaming & recessed dark survival cell (ZERO flat boxes)
  const cockpitWellShape = new THREE.Shape();
  cockpitWellShape.moveTo(-0.21, -0.44);
  cockpitWellShape.quadraticCurveTo(0, -0.48, 0.21, -0.44);
  cockpitWellShape.quadraticCurveTo(0.24, -0.05, 0.20, 0.36);
  cockpitWellShape.quadraticCurveTo(0, 0.45, -0.20, 0.36);
  cockpitWellShape.quadraticCurveTo(-0.24, -0.05, -0.21, -0.44);
  const cockpitWellGeo = new THREE.ExtrudeGeometry(cockpitWellShape, {
    depth: 0.14,
    bevelEnabled: false,
    curveSegments: 16,
  });
  cockpitWellGeo.rotateX(Math.PI / 2);
  cockpitWellGeo.center();
  cockpitWellGeo.computeVertexNormals();

  // Smooth curved carbon cockpit rim tube sweeping around the survival cell opening
  const coamingCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.23, 0.655, -0.36),
    new THREE.Vector3(-0.255, 0.648, -0.06),
    new THREE.Vector3(-0.225, 0.65, 0.32),
    new THREE.Vector3(0.0, 0.675, 0.50),
    new THREE.Vector3(0.225, 0.65, 0.32),
    new THREE.Vector3(0.255, 0.648, -0.06),
    new THREE.Vector3(0.23, 0.655, -0.36),
  ]);
  const coamingGeo = new THREE.TubeGeometry(coamingCurve, 32, 0.028, 10, false);
  coamingGeo.scale(1.0, 0.85, 1.0);

  // Sculpted curved ergonomic FIA side headrest bolsters (beveled curves wrapping smoothly behind driver)
  const bolsterShape = new THREE.Shape();
  bolsterShape.moveTo(-0.34, -0.04);
  bolsterShape.quadraticCurveTo(-0.18, 0.072, 0.12, 0.056);
  bolsterShape.quadraticCurveTo(0.30, 0.04, 0.34, -0.025);
  bolsterShape.lineTo(0.32, -0.065);
  bolsterShape.quadraticCurveTo(0.0, -0.075, -0.32, -0.065);
  bolsterShape.closePath();
  const padSideGeo = new THREE.ExtrudeGeometry(bolsterShape, {
    depth: 0.042,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 4,
    curveSegments: 16,
  });
  padSideGeo.rotateY(Math.PI / 2);
  padSideGeo.center();
  padSideGeo.computeVertexNormals();

  // Contoured curved U-shaped rear headrest foam collar behind the driver helmet
  const headrestCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.185, 0.66, -0.18),
    new THREE.Vector3(-0.155, 0.695, -0.30),
    new THREE.Vector3(0.0, 0.725, -0.355),
    new THREE.Vector3(0.155, 0.695, -0.30),
    new THREE.Vector3(0.185, 0.66, -0.18),
  ]);
  const padHeadGeo = new THREE.TubeGeometry(headrestCurve, 22, 0.042, 10, false);
  ownedGeometries.push(cockpitWellGeo, coamingGeo, padSideGeo, padHeadGeo);

  const cockpitPadRedMat = new THREE.MeshStandardMaterial({
    color: livery.accent,
    roughness: 0.84,
    metalness: 0.04,
    envMapIntensity: 0.15,
  });
  const cockpitPadDarkMat = new THREE.MeshStandardMaterial({
    color: 0x16181e,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.15,
  });
  const suitMat = new THREE.MeshStandardMaterial({
    color: livery.suitColor ?? livery.primary,
    roughness: 0.82,
    metalness: 0.04,
    envMapIntensity: 0.18,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: livery.gloveColor ?? 0x14171f,
    roughness: 0.8,
    metalness: 0.05,
    envMapIntensity: 0.18,
  });
  const gloveAccentMat = new THREE.MeshStandardMaterial({
    color: livery.gloveAccent ?? livery.accent,
    roughness: 0.62,
    metalness: 0.1,
    envMapIntensity: 0.22,
  });
  const alcantaraMat = new THREE.MeshStandardMaterial({
    color: 0x17191f,
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.1,
  });
  ownedMaterials.push(
    cockpitPadRedMat,
    cockpitPadDarkMat,
    suitMat,
    gloveMat,
    gloveAccentMat,
    alcantaraMat
  );

  const cockpit = new THREE.Mesh(cockpitWellGeo, darkCavityMat);
  cockpit.position.set(0, 0.56, 0.02);
  bodyTiltGroup.add(cockpit);

  const cockpitCoaming = new THREE.Mesh(coamingGeo, carbonMat);
  bodyTiltGroup.add(cockpitCoaming);

  const cockpitAo = new THREE.Mesh(aoQuadGeo, creviceAoMat);
  cockpitAo.rotation.x = -Math.PI / 2;
  cockpitAo.scale.set(0.56, 0.95, 1);
  cockpitAo.position.set(0, 0.642, 0.02);
  bodyTiltGroup.add(cockpitAo);

  for (const side of [-1, 1]) {
    const bolster = new THREE.Mesh(
      padSideGeo,
      isPlayerCar ? cockpitPadRedMat : cockpitPadDarkMat
    );
    bolster.position.set(side * 0.218, 0.642, -0.02);
    bolster.rotation.z = side * -0.14;
    bodyTiltGroup.add(bolster);
  }
  const headrestPad = new THREE.Mesh(padHeadGeo, cockpitPadDarkMat);
  bodyTiltGroup.add(headrestPad);

  // Glossy Rounded 3D F1 Driver Helmet (visible at bottom-center of T-Cam, Chase & Showroom!)
  const driverHelmetGroup = new THREE.Group();
  driverHelmetGroup.name = 'DriverHelmetGroup';
  const helmetGeo = new THREE.SphereGeometry(0.162, 28, 22);
  ownedGeometries.push(helmetGeo);
  const helmet = new THREE.Mesh(helmetGeo, helmetMat);
  helmet.scale.set(0.94, 0.98, 1.14);
  helmet.position.set(0, 0.715, -0.105);
  helmet.castShadow = castShadows;
  driverHelmetGroup.add(helmet);

  // Sculpted lower chin guard fairing (gives authentic full-face Bell/Schuberth F1 helmet profile)
  const chinGuardGeo = new THREE.CylinderGeometry(0.135, 0.148, 0.105, 22, 1, false, -Math.PI * 0.45, Math.PI * 0.9);
  ownedGeometries.push(chinGuardGeo);
  const chinGuard = new THREE.Mesh(chinGuardGeo, helmetMat);
  chinGuard.position.set(0, 0.652, -0.055);
  chinGuard.scale.set(0.96, 1.0, 1.06);
  driverHelmetGroup.add(chinGuard);

  // Dark reflective iridium curved F1 visor + upper visor tear-off strip
  const visorGeo = new THREE.SphereGeometry(
    0.167,
    24,
    14,
    -Math.PI * 0.36,
    Math.PI * 0.72,
    Math.PI * 0.28,
    Math.PI * 0.27
  );
  const visorBrowGeo = new THREE.SphereGeometry(
    0.169,
    24,
    8,
    -Math.PI * 0.35,
    Math.PI * 0.7,
    Math.PI * 0.245,
    Math.PI * 0.055
  );
  ownedGeometries.push(visorGeo, visorBrowGeo);

  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.rotation.y = Math.PI * 0.5;
  visor.scale.set(1.13, 0.98, 0.94);
  visor.position.set(0, 0.718, -0.095);
  driverHelmetGroup.add(visor);

  const visorBrow = new THREE.Mesh(visorBrowGeo, accentMat);
  visorBrow.rotation.y = Math.PI * 0.5;
  visorBrow.scale.set(1.13, 0.98, 0.94);
  visorBrow.position.set(0, 0.72, -0.095);
  driverHelmetGroup.add(visorBrow);

  // Sculpted clear-carbon rear aerodynamic helmet winglet / spoiler (replaces boxy top stripe!)
  const helmetSpoilerShape = new THREE.Shape();
  helmetSpoilerShape.moveTo(-0.088, 0);
  helmetSpoilerShape.quadraticCurveTo(0, 0.042, 0.088, 0);
  helmetSpoilerShape.lineTo(0.072, -0.036);
  helmetSpoilerShape.quadraticCurveTo(0, -0.012, -0.072, -0.036);
  helmetSpoilerShape.closePath();
  const helmetSpoilerGeo = new THREE.ExtrudeGeometry(helmetSpoilerShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 12,
  });
  helmetSpoilerGeo.rotateX(Math.PI * 0.68);
  helmetSpoilerGeo.center();
  helmetSpoilerGeo.computeVertexNormals();
  ownedGeometries.push(helmetSpoilerGeo);
  const helmetSpoiler = new THREE.Mesh(helmetSpoilerGeo, carbonMat);
  helmetSpoiler.position.set(0, 0.808, -0.255);
  driverHelmetGroup.add(helmetSpoiler);

  bodyTiltGroup.add(driverHelmetGroup);

  // =========================================================================
  // PRO-GRADE CARBON BUTTERFLY F1 STEERING WHEEL + OPTIONAL DRIVER HANDS
  // =========================================================================
  const steeringWheelPivot = new THREE.Group();
  steeringWheelPivot.name = 'SteeringWheelPivot';
  if (isPlayerCar) {
    steeringWheelPivot.position.set(0, 0.722, 0.422);
    steeringWheelPivot.rotation.x = -0.20;
    steeringWheelPivot.scale.setScalar(1.08);
  } else {
    steeringWheelPivot.position.set(0, 0.675, 0.345);
    steeringWheelPivot.rotation.x = -0.34;
  }

  let liveWheelCanvas: HTMLCanvasElement | null = null;
  let liveWheelCtx: CanvasRenderingContext2D | null = null;
  let liveWheelTex: THREE.CanvasTexture | null = null;
  if (isPlayerCar) {
    liveWheelCanvas = document.createElement('canvas');
    liveWheelCanvas.width = 512;
    liveWheelCanvas.height = 256;
    liveWheelCtx = liveWheelCanvas.getContext('2d')!;
    liveWheelTex = new THREE.CanvasTexture(liveWheelCanvas);
    liveWheelTex.colorSpace = THREE.SRGBColorSpace;
    liveWheelTex.anisotropy = textures.maxAniso;
    ownedTextures.push(liveWheelTex);
  }

  const swScreenMat = new THREE.MeshStandardMaterial({
    color: 0x0d121a,
    map: liveWheelTex ?? textures.wheelDisplayMap,
    emissiveMap: liveWheelTex ?? textures.wheelDisplayMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: isPlayerCar ? 1.32 : 1.0,
    roughness: 0.62,
    metalness: 0.04,
  });
  ownedMaterials.push(swScreenMat);

  const proceduralWheelGroup = new THREE.Group();
  steeringWheelPivot.add(proceduralWheelGroup);

  const driverHandsOnWheelGroup = new THREE.Group();
  driverHandsOnWheelGroup.visible = false;
  steeringWheelPivot.add(driverHandsOnWheelGroup);

  const driverArmsBodyGroup = new THREE.Group();
  driverArmsBodyGroup.visible = false;
  bodyTiltGroup.add(driverArmsBodyGroup);

  let leftPaddlePivot: THREE.Group | null = null;
  let rightPaddlePivot: THREE.Group | null = null;
  let leftShiftFingerGroup: THREE.Group | null = null;
  let rightShiftFingerGroup: THREE.Group | null = null;
  let leftWristAnchor: THREE.Object3D | null = null;
  let rightWristAnchor: THREE.Object3D | null = null;
  let leftUpperArmMesh: THREE.Mesh | null = null;
  let leftForearmMesh: THREE.Mesh | null = null;
  let rightUpperArmMesh: THREE.Mesh | null = null;
  let rightForearmMesh: THREE.Mesh | null = null;

  if (isPlayerCar) {
    // Dedicated fine-scale motorsport carbon fiber material for the cockpit steering wheel
    const wheelCarbonMat = new THREE.MeshPhysicalMaterial({
      color: 0x2a2f38,
      map: textures.carbonMap,
      normalMap: textures.carbonNormal,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughness: 0.38,
      metalness: 0.22,
      clearcoat: 0.35,
      clearcoatRoughness: 0.24,
      envMapIntensity: 0.65,
    });
    const anodizedBezelMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.36,
      metalness: 0.72,
      envMapIntensity: 0.7,
    });
    const knurledMetalMat = new THREE.MeshStandardMaterial({
      color: 0x2d333d,
      roughness: 0.34,
      metalness: 0.85,
      envMapIntensity: 0.85,
    });
    const wheelGripMat = new THREE.MeshStandardMaterial({
      color: 0x15181e,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.08,
    });
    ownedMaterials.push(wheelCarbonMat, anodizedBezelMat, knurledMetalMat, wheelGripMat);

    // Authentic FIA F1 butterfly carbon faceplate (contoured Mercedes/Ferrari/Red Bull silhouette)
    const bf = new THREE.Shape();
    bf.moveTo(-0.128, 0.078);
    bf.quadraticCurveTo(-0.072, 0.086, 0.0, 0.086);
    bf.quadraticCurveTo(0.072, 0.086, 0.128, 0.078);
    bf.quadraticCurveTo(0.148, 0.072, 0.146, 0.048);
    bf.quadraticCurveTo(0.132, 0.022, 0.134, -0.018);
    bf.quadraticCurveTo(0.146, -0.056, 0.128, -0.078);
    bf.quadraticCurveTo(0.104, -0.086, 0.086, -0.068);
    bf.lineTo(0.064, -0.074);
    bf.lineTo(-0.064, -0.074);
    bf.lineTo(-0.086, -0.068);
    bf.quadraticCurveTo(-0.104, -0.086, -0.128, -0.078);
    bf.quadraticCurveTo(-0.146, -0.056, -0.134, -0.018);
    bf.quadraticCurveTo(-0.132, 0.022, -0.146, 0.048);
    bf.quadraticCurveTo(-0.148, 0.072, -0.128, 0.078);
    bf.closePath();

    // Sculpted ergonomic thumb cutouts
    for (const side of [-1, 1]) {
      const hole = new THREE.Path();
      const cx = side * 0.106;
      hole.absellipse(cx, 0.016, 0.015, 0.026, 0, Math.PI * 2, true, 0);
      bf.holes.push(hole);
    }

    const bfGeo = new THREE.ExtrudeGeometry(bf, {
      depth: 0.020,
      bevelEnabled: true,
      bevelThickness: 0.0045,
      bevelSize: 0.004,
      bevelSegments: 4,
      curveSegments: 22,
    });
    bfGeo.translate(0, 0, -0.010);
    // CRITICAL UV FIX: ExtrudeGeometry outputs UVs in raw meters (-0.15..+0.15).
    // Scaling UVs by 18x produces crisp millimeter-scale 2x2 twill carbon fiber weave!
    const bfUv = bfGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < bfUv.count; i++) {
      bfUv.setXY(i, bfUv.getX(i) * 18.0, bfUv.getY(i) * 18.0);
    }
    bfUv.needsUpdate = true;
    bfGeo.computeVertexNormals();
    ownedGeometries.push(bfGeo);

    const bfPlate = new THREE.Mesh(bfGeo, wheelCarbonMat);
    proceduralWheelGroup.add(bfPlate);

    // Quick-release aluminum steering column collar & carbon shaft
    const colGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.24, 16);
    colGeo.rotateX(Math.PI / 2);
    const qrCollarGeo = new THREE.CylinderGeometry(0.030, 0.030, 0.024, 18);
    qrCollarGeo.rotateX(Math.PI / 2);
    ownedGeometries.push(colGeo, qrCollarGeo);
    const colMesh = new THREE.Mesh(colGeo, wheelCarbonMat);
    colMesh.position.set(0, 0, 0.125);
    const qrCollar = new THREE.Mesh(qrCollarGeo, knurledMetalMat);
    qrCollar.position.set(0, 0, 0.022);
    proceduralWheelGroup.add(colMesh, qrCollar);

    // Recessed CNC-machined anodized bezel + anti-glare OLED telemetry screen
    const bezelOuterGeo = new THREE.BoxGeometry(0.168, 0.094, 0.008);
    const bezelInnerGeo = new THREE.BoxGeometry(0.158, 0.086, 0.009);
    const swScreenGeo = new THREE.PlaneGeometry(0.152, 0.080);
    ownedGeometries.push(bezelOuterGeo, bezelInnerGeo, swScreenGeo);

    const bezelOuter = new THREE.Mesh(bezelOuterGeo, anodizedBezelMat);
    bezelOuter.position.set(0, 0.018, -0.013);
    const bezelInner = new THREE.Mesh(bezelInnerGeo, cockpitPadDarkMat);
    bezelInner.position.set(0, 0.018, -0.0145);
    proceduralWheelGroup.add(bezelOuter, bezelInner);

    const swScreen = new THREE.Mesh(swScreenGeo, swScreenMat);
    swScreen.position.set(0, 0.018, -0.0195);
    swScreen.rotation.y = Math.PI;
    proceduralWheelGroup.add(swScreen);

    // Realistic knurled metallic rotary encoders (outer knurled ring + recessed colored selector cap)
    const dialBaseGeo = new THREE.CylinderGeometry(0.0115, 0.0125, 0.008, 18);
    dialBaseGeo.rotateX(Math.PI / 2);
    const dialCapGeo = new THREE.CylinderGeometry(0.0072, 0.0078, 0.012, 16);
    dialCapGeo.rotateX(Math.PI / 2);
    const btnCollarGeo = new THREE.CylinderGeometry(0.0072, 0.0078, 0.006, 14);
    btnCollarGeo.rotateX(Math.PI / 2);
    const btnCapGeo = new THREE.CylinderGeometry(0.0048, 0.0052, 0.009, 14);
    btnCapGeo.rotateX(Math.PI / 2);
    const thumbWheelGeo = new THREE.CylinderGeometry(0.009, 0.009, 0.018, 14);
    ownedGeometries.push(dialBaseGeo, dialCapGeo, btnCollarGeo, btnCapGeo, thumbWheelGeo);

    const rotarySpecs: [number, number, number][] = [
      [-0.044, -0.048, 0xdc2626], // DIFF
      [0.0, -0.048, 0xd97706],    // STRAT
      [0.044, -0.048, 0x0284c7],  // BMIG
    ];
    for (const [dx, dy, hex] of rotarySpecs) {
      const base = new THREE.Mesh(dialBaseGeo, knurledMetalMat);
      base.position.set(dx, dy, -0.0155);
      proceduralWheelGroup.add(base);

      const dMat = new THREE.MeshStandardMaterial({
        color: hex,
        roughness: 0.34,
        metalness: 0.55,
      });
      ownedMaterials.push(dMat);
      const cap = new THREE.Mesh(dialCapGeo, dMat);
      cap.position.set(dx, dy, -0.0175);
      proceduralWheelGroup.add(cap);
    }

    // Recessed motorsport push-buttons with protective anodized collars (PIT, DRS, OVT, RAD, ACK, N)
    const thumbBtnSpecs: [number, number, number][] = [
      [-0.095, 0.056, 0x16a34a],
      [0.095, 0.056, 0xea580c],
      [-0.095, -0.022, 0x2563eb],
      [0.095, -0.022, 0xca8a04],
      [-0.078, -0.054, 0xdc2626],
      [0.078, -0.054, 0x94a3b8],
    ];
    for (const [bx, by, hex] of thumbBtnSpecs) {
      const collar = new THREE.Mesh(btnCollarGeo, anodizedBezelMat);
      collar.position.set(bx, by, -0.0145);
      proceduralWheelGroup.add(collar);

      const bMat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: new THREE.Color(hex),
        emissiveIntensity: 0.22,
        roughness: 0.36,
        metalness: 0.24,
      });
      ownedMaterials.push(bMat);
      const btn = new THREE.Mesh(btnCapGeo, bMat);
      btn.position.set(bx, by, -0.0165);
      proceduralWheelGroup.add(btn);
    }

    // Side thumb-rotary wheels (Brake Bias / Diff Entry) embedded in grip shoulders
    for (const side of [-1, 1]) {
      const tw = new THREE.Mesh(thumbWheelGeo, knurledMetalMat);
      tw.position.set(side * 0.118, 0.044, -0.011);
      tw.rotation.z = side * 0.18;
      proceduralWheelGroup.add(tw);
    }

    // Continuous sculpted ergonomic Alcantara grips (upper horn + main contoured grip + lower heel)
    const gripMainGeo = new THREE.CapsuleGeometry(0.0175, 0.092, 8, 16);
    gripMainGeo.scale(0.92, 1.0, 1.18);
    const gripHornGeo = new THREE.CapsuleGeometry(0.0145, 0.032, 6, 12);
    const paddleGeo = new THREE.CapsuleGeometry(0.007, 0.046, 4, 10);
    paddleGeo.rotateZ(Math.PI / 2);
    paddleGeo.scale(1, 1.32, 0.32);

    // Optional gloved hands (hidden by default like iRacing/ACC; toggleable in Pause Menu)
    const palmGeo = new THREE.CapsuleGeometry(0.021, 0.04, 8, 14);
    palmGeo.scale(0.92, 1.0, 0.78);
    const knuckleGeo = new THREE.CapsuleGeometry(0.010, 0.034, 6, 10);
    knuckleGeo.rotateZ(Math.PI / 2);
    knuckleGeo.scale(1.0, 0.82, 0.95);
    const thumbGeo = new THREE.CapsuleGeometry(0.0095, 0.03, 6, 10);
    const fingerGeo = new THREE.CapsuleGeometry(0.008, 0.028, 6, 10);
    const cuffGeo = new THREE.CylinderGeometry(0.025, 0.029, 0.042, 14);
    cuffGeo.rotateX(Math.PI / 2);
    ownedGeometries.push(
      gripMainGeo,
      gripHornGeo,
      paddleGeo,
      palmGeo,
      knuckleGeo,
      thumbGeo,
      fingerGeo,
      cuffGeo
    );

    for (const side of [1, -1] as const) {
      const grip = new THREE.Mesh(gripMainGeo, wheelGripMat);
      grip.position.set(side * 0.136, -0.010, -0.002);
      grip.rotation.z = side * -0.09;
      proceduralWheelGroup.add(grip);

      const upperHorn = new THREE.Mesh(gripHornGeo, wheelGripMat);
      upperHorn.position.set(side * 0.138, 0.056, -0.002);
      upperHorn.rotation.z = side * 0.35;
      proceduralWheelGroup.add(upperHorn);

      const pPivot = new THREE.Group();
      pPivot.position.set(side * 0.064, 0.008, 0.018);
      const pBlade = new THREE.Mesh(paddleGeo, wheelCarbonMat);
      pBlade.position.set(side * 0.038, 0, 0.004);
      pPivot.add(pBlade);
      proceduralWheelGroup.add(pPivot);
      if (side === 1) leftPaddlePivot = pPivot;
      else rightPaddlePivot = pPivot;

      const handGroup = new THREE.Group();
      handGroup.position.set(side * 0.144, -0.012, -0.016);
      handGroup.rotation.z = side * -0.08;

      const palm = new THREE.Mesh(palmGeo, gloveMat);
      palm.position.set(side * 0.012, -0.002, -0.008);
      palm.rotation.x = 0.18;
      handGroup.add(palm);

      const knuckle = new THREE.Mesh(knuckleGeo, gloveAccentMat);
      knuckle.position.set(side * 0.013, 0.014, -0.014);
      knuckle.rotation.y = side * -0.18;
      handGroup.add(knuckle);

      const thumb = new THREE.Mesh(thumbGeo, gloveMat);
      thumb.position.set(-side * 0.022, 0.032, -0.013);
      thumb.rotation.z = side * 0.92;
      thumb.rotation.x = 0.25;
      handGroup.add(thumb);

      for (let f = 0; f < 2; f++) {
        const finger = new THREE.Mesh(fingerGeo, gloveMat);
        finger.position.set(-side * 0.006, -0.018 - f * 0.018, 0.014);
        finger.rotation.z = side * 1.45;
        finger.rotation.y = side * 0.35;
        handGroup.add(finger);
      }

      const shiftFingers = new THREE.Group();
      shiftFingers.position.set(-side * 0.002, 0.012, 0.015);
      for (let f = 0; f < 2; f++) {
        const sf = new THREE.Mesh(fingerGeo, gloveMat);
        sf.position.set(-side * 0.016, 0.012 - f * 0.019, 0.012);
        sf.rotation.z = side * 1.52;
        sf.rotation.y = side * 0.48;
        shiftFingers.add(sf);
      }
      handGroup.add(shiftFingers);
      if (side === 1) leftShiftFingerGroup = shiftFingers;
      else rightShiftFingerGroup = shiftFingers;

      const cuff = new THREE.Mesh(cuffGeo, gloveMat);
      cuff.position.set(side * 0.016, -0.028, -0.034);
      cuff.rotation.x = 0.35;
      handGroup.add(cuff);

      const cuffStripe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.027, 0.028, 0.009, 14),
        gloveAccentMat
      );
      cuffStripe.geometry.rotateX(Math.PI / 2);
      ownedGeometries.push(cuffStripe.geometry);
      cuffStripe.position.set(side * 0.016, -0.024, -0.028);
      cuffStripe.rotation.x = 0.35;
      handGroup.add(cuffStripe);

      const wristAnchor = new THREE.Object3D();
      wristAnchor.position.set(side * 0.018, -0.032, -0.044);
      handGroup.add(wristAnchor);
      if (side === 1) leftWristAnchor = wristAnchor;
      else rightWristAnchor = wristAnchor;

      driverHandsOnWheelGroup.add(handGroup);
    }

    const shoulderGeo = new THREE.SphereGeometry(0.072, 14, 12);
    const torsoGeo = new THREE.CapsuleGeometry(0.115, 0.14, 8, 16);
    torsoGeo.rotateZ(Math.PI / 2);
    torsoGeo.scale(1.0, 0.68, 0.86);
    const beltGeo = new THREE.CapsuleGeometry(0.018, 0.21, 6, 10);
    beltGeo.rotateX(Math.PI / 2);
    beltGeo.scale(1.25, 0.36, 1.0);
    const armUnitGeo = new THREE.CylinderGeometry(0.033, 0.044, 1.0, 14);
    const forearmUnitGeo = new THREE.CylinderGeometry(0.027, 0.036, 1.0, 14);
    ownedGeometries.push(shoulderGeo, torsoGeo, beltGeo, armUnitGeo, forearmUnitGeo);

    const torso = new THREE.Mesh(torsoGeo, suitMat);
    torso.position.set(0, 0.555, -0.1);
    torso.rotation.x = 0.32;
    driverArmsBodyGroup.add(torso);

    for (const side of [1, -1] as const) {
      const shoulder = new THREE.Mesh(shoulderGeo, suitMat);
      shoulder.scale.set(1.05, 0.88, 1.15);
      shoulder.position.set(side * 0.175, 0.575, -0.06);
      driverArmsBodyGroup.add(shoulder);

      const belt = new THREE.Mesh(beltGeo, cockpitPadRedMat);
      belt.position.set(side * 0.095, 0.635, -0.07);
      belt.rotation.x = 0.42;
      driverArmsBodyGroup.add(belt);

      const upperArm = new THREE.Mesh(armUnitGeo, suitMat);
      const forearm = new THREE.Mesh(forearmUnitGeo, suitMat);
      driverArmsBodyGroup.add(upperArm, forearm);
      if (side === 1) {
        leftUpperArmMesh = upperArm;
        leftForearmMesh = forearm;
      } else {
        rightUpperArmMesh = upperArm;
        rightForearmMesh = forearm;
      }
    }

    // Plug-and-play external steering wheel override (if user drops public/models/wheel.glb)
    void tryMountExternalSteeringWheel(steeringWheelPivot, proceduralWheelGroup, swScreenMat);
  } else {
    const swBodyGeo = new THREE.BoxGeometry(0.285, 0.148, 0.028);
    const swGripGeo = new THREE.CapsuleGeometry(0.024, 0.09, 4, 8);
    const swScreenGeo = new THREE.PlaneGeometry(0.258, 0.128);
    const gloveGeo = new THREE.SphereGeometry(0.042, 10, 8);
    ownedGeometries.push(swBodyGeo, swGripGeo, swScreenGeo, gloveGeo);

    const swBody = new THREE.Mesh(swBodyGeo, carbonMat);
    proceduralWheelGroup.add(swBody);

    const swScreen = new THREE.Mesh(swScreenGeo, swScreenMat);
    swScreen.position.set(0, 0, -0.016);
    swScreen.rotation.y = Math.PI;
    proceduralWheelGroup.add(swScreen);

    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(swGripGeo, gloveMat);
      grip.position.set(side * 0.138, 0, -0.008);
      proceduralWheelGroup.add(grip);

      const glove = new THREE.Mesh(gloveGeo, gloveMat);
      glove.scale.set(0.85, 1.3, 1.05);
      glove.position.set(side * 0.148, -0.005, -0.024);
      proceduralWheelGroup.add(glove);
    }
  }
  bodyTiltGroup.add(steeringWheelPivot);

  // =========================================================================
  // 5. EXPOSED CARBON HALO WITH SPONSOR DECALS, PITOT & SCULPTED WING MIRRORS
  // =========================================================================
  const haloArch = new THREE.Mesh(geos.haloTubeGeo, haloCarbonMat);
  haloArch.castShadow = castShadows;
  bodyTiltGroup.add(haloArch);

  const haloPillar = createAeroWishboneRod(
    new THREE.Vector3(0, 0.61, 0.74),
    new THREE.Vector3(0, 0.84, 0.63),
    0.02,
    carbonMat,
    true
  );
  ownedGeometries.push(haloPillar.geometry);
  bodyTiltGroup.add(haloPillar);

  // Nose Pitot Tube & Aero Sensor Mast ahead of Halo
  const pitotGeo = new THREE.CylinderGeometry(0.005, 0.007, 0.185, 8);
  const pitotTipGeo = new THREE.CapsuleGeometry(0.004, 0.042, 4, 8);
  pitotTipGeo.rotateZ(Math.PI / 2);
  ownedGeometries.push(pitotGeo, pitotTipGeo);
  const pitot = new THREE.Mesh(pitotGeo, metalMat);
  pitot.position.set(0, 0.695, 1.04);
  const pitotTip = new THREE.Mesh(pitotTipGeo, metalMat);
  pitotTip.position.set(0, 0.785, 1.04);
  bodyTiltGroup.add(pitot, pitotTip);

  // Sculpted Aerodynamic Wing Mirrors (smooth beveled teardrop pods + curved carbon aero brow + slim stalks)
  const mirrorBodyShape = new THREE.Shape();
  mirrorBodyShape.moveTo(-0.095, -0.024);
  mirrorBodyShape.quadraticCurveTo(0, -0.036, 0.092, -0.02);
  mirrorBodyShape.quadraticCurveTo(0.112, 0.005, 0.088, 0.032);
  mirrorBodyShape.quadraticCurveTo(0, 0.04, -0.09, 0.03);
  mirrorBodyShape.quadraticCurveTo(-0.11, 0.004, -0.095, -0.024);
  const mirrorHousingGeo = new THREE.ExtrudeGeometry(mirrorBodyShape, {
    depth: 0.068,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.009,
    bevelSegments: 4,
    curveSegments: 14,
  });
  mirrorHousingGeo.center();
  mirrorHousingGeo.computeVertexNormals();

  const mirrorHoodShape = new THREE.Shape();
  mirrorHoodShape.moveTo(-0.115, -0.004);
  mirrorHoodShape.quadraticCurveTo(0, 0.016, 0.115, -0.004);
  mirrorHoodShape.lineTo(0.11, -0.012);
  mirrorHoodShape.quadraticCurveTo(0, 0.005, -0.11, -0.012);
  mirrorHoodShape.closePath();
  const mirrorHoodGeo = new THREE.ExtrudeGeometry(mirrorHoodShape, {
    depth: 0.095,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 14,
  });
  mirrorHoodGeo.center();
  mirrorHoodGeo.computeVertexNormals();

  const mirrorGlassShape = new THREE.Shape();
  mirrorGlassShape.moveTo(-0.082, -0.018);
  mirrorGlassShape.quadraticCurveTo(0, -0.026, 0.082, -0.016);
  mirrorGlassShape.quadraticCurveTo(0.094, 0.004, 0.078, 0.022);
  mirrorGlassShape.quadraticCurveTo(0, 0.028, -0.078, 0.022);
  mirrorGlassShape.quadraticCurveTo(-0.092, 0.004, -0.082, -0.018);
  const mirrorGlassGeo = new THREE.ShapeGeometry(mirrorGlassShape, 12);
  const mirrorGlassMat = new THREE.MeshStandardMaterial({
    color: 0xb2d8f5,
    metalness: 0.94,
    roughness: 0.05,
    envMapIntensity: 0.95,
  });
  ownedGeometries.push(mirrorHousingGeo, mirrorHoodGeo, mirrorGlassGeo);
  ownedMaterials.push(mirrorGlassMat);

  for (const side of [-1, 1]) {
    const mirrorStalkA = createAeroWishboneRod(
      new THREE.Vector3(side * 0.31, 0.59, 0.56),
      new THREE.Vector3(side * 0.58, 0.685, 0.56),
      0.01,
      carbonMat,
      true
    );
    const mirrorStalkB = createAeroWishboneRod(
      new THREE.Vector3(side * 0.58, 0.58, 0.53),
      new THREE.Vector3(side * 0.62, 0.68, 0.55),
      0.009,
      carbonMat,
      true
    );
    ownedGeometries.push(mirrorStalkA.geometry, mirrorStalkB.geometry);
    bodyTiltGroup.add(mirrorStalkA, mirrorStalkB);

    const mirrorHousing = new THREE.Mesh(mirrorHousingGeo, solidPaintMat);
    mirrorHousing.position.set(side * 0.62, 0.695, 0.558);
    mirrorHousing.rotation.y = side * -0.14;
    mirrorHousing.castShadow = castShadows;
    bodyTiltGroup.add(mirrorHousing);

    const mirrorHood = new THREE.Mesh(mirrorHoodGeo, carbonMat);
    mirrorHood.position.set(side * 0.625, 0.742, 0.562);
    mirrorHood.rotation.y = side * -0.14;
    bodyTiltGroup.add(mirrorHood);

    const mirrorGlass = new THREE.Mesh(mirrorGlassGeo, mirrorGlassMat);
    mirrorGlass.position.set(side * 0.62, 0.695, 0.509);
    mirrorGlass.rotation.y = Math.PI + side * -0.14;
    bodyTiltGroup.add(mirrorGlass);
  }

  // =========================================================================
  // 6. 4-ELEMENT SWEPT FRONT WING + NOSE PYLONS + SCULPTED ENDPLATES & DIVEPLANES
  // =========================================================================
  const fwMain = new THREE.Mesh(geos.fwMainGeo, carbonMat);
  fwMain.position.set(0, 0.095, 2.66);
  fwMain.castShadow = castShadows;
  fwMain.receiveShadow = true;
  bodyTiltGroup.add(fwMain);

  const fwFlap1 = new THREE.Mesh(geos.fwFlap1Geo, solidPaintMat);
  fwFlap1.position.set(0, 0.132, 2.48);
  fwFlap1.castShadow = castShadows;
  bodyTiltGroup.add(fwFlap1);

  const fwFlap2 = new THREE.Mesh(geos.fwFlap2Geo, solidPaintMat);
  fwFlap2.position.set(0, 0.175, 2.34);
  fwFlap2.castShadow = castShadows;
  bodyTiltGroup.add(fwFlap2);

  const fwFlap3 = new THREE.Mesh(geos.fwFlap3Geo, accentMat);
  fwFlap3.position.set(0, 0.222, 2.21);
  fwFlap3.castShadow = castShadows;
  bodyTiltGroup.add(fwFlap3);

  // Metallic flap adjuster brackets + Twin carbon nose-to-wing mounting pylons + Sculpted endplates
  const adjusterGeo = new THREE.BoxGeometry(0.014, 0.048, 0.12);
  const fwFootplateGeo = new THREE.BoxGeometry(0.11, 0.016, 0.68);
  const nosePylonGeo = new THREE.BoxGeometry(0.018, 0.095, 0.22);
  ownedGeometries.push(adjusterGeo, fwFootplateGeo, nosePylonGeo);

  for (const side of [-1, 1]) {
    // Nose pylon connecting low needle nose down onto swept front wing mainplane
    const nPylon = new THREE.Mesh(nosePylonGeo, carbonMat);
    nPylon.position.set(side * 0.068, 0.14, 2.58);
    bodyTiltGroup.add(nPylon);

    // Sculpted modern curved front wing endplate (painted outer face)
    const fEnd = new THREE.Mesh(geos.endplateFrontGeo, solidPaintMat);
    fEnd.position.set(side * 0.97, 0.0, 0.0);
    fEnd.rotation.z = side * 0.08;
    fEnd.castShadow = castShadows;
    bodyTiltGroup.add(fEnd);

    // Wide lower carbon footplate jutting outward along asphalt
    const footplate = new THREE.Mesh(fwFootplateGeo, carbonMat);
    footplate.position.set(side * 1.005, 0.082, 2.38);
    bodyTiltGroup.add(footplate);

    // Curved outer diveplane aero winglet mounted on outer endplate wall
    const diveplane = new THREE.Mesh(geos.frontDiveplaneGeo, carbonMat);
    diveplane.position.set(side * 1.02, 0.02, 0.0);
    bodyTiltGroup.add(diveplane);

    // Tiny brushed titanium slot-gap flap adjusters across front wing span
    for (const ax of [0.34, 0.68]) {
      const adj = new THREE.Mesh(adjusterGeo, metalMat);
      adj.position.set(side * ax, 0.195, 2.33 - ax * 0.14);
      bodyTiltGroup.add(adj);
    }
  }

  // =========================================================================
  // 7. MODERN SPOON REAR WING + TWIN SWAN-NECK PYLONS + DRS POD + DUAL BEAM WING + DIFFUSER
  // =========================================================================
  const rwMain = new THREE.Mesh(geos.rwMainGeo, solidPaintMat);
  rwMain.position.set(0, 0.80, -2.14);
  rwMain.castShadow = castShadows;
  rwMain.receiveShadow = true;
  bodyTiltGroup.add(rwMain);

  // Dual-element carbon beam wing tucked cleanly above rear diffuser
  const rwBeamLower = new THREE.Mesh(geos.rwBeamLowerGeo, carbonMat);
  rwBeamLower.position.set(0, 0.43, -2.06);
  bodyTiltGroup.add(rwBeamLower);

  const rwBeamUpper = new THREE.Mesh(geos.rwBeamUpperGeo, carbonMat);
  rwBeamUpper.position.set(0, 0.525, -2.14);
  bodyTiltGroup.add(rwBeamUpper);

  // Twin curved Swan-Neck Pylons + Sculpted Painted Rear Wing Endplates
  for (const side of [-1, 1]) {
    const pylon = new THREE.Mesh(geos.swanNeckPylonGeo, carbonMat);
    pylon.position.set(side * 0.092, 0.0, 0.0);
    pylon.castShadow = castShadows;
    bodyTiltGroup.add(pylon);

    const rEnd = new THREE.Mesh(geos.endplateRearGeo, solidPaintMat);
    rEnd.position.set(side * 0.575, 0.0, 0.0);
    rEnd.castShadow = castShadows;
    bodyTiltGroup.add(rEnd);
  }

  // Central Carbon DRS Actuator Pod bridging twin swan-neck pylons to DRS flap
  const drsPodGeo = new THREE.CapsuleGeometry(0.036, 0.15, 6, 12);
  drsPodGeo.rotateX(Math.PI / 2);
  ownedGeometries.push(drsPodGeo);
  const drsPod = new THREE.Mesh(drsPodGeo, carbonMat);
  drsPod.position.set(0, 0.96, -2.12);
  bodyTiltGroup.add(drsPod);

  // Animated DRS Pivot Group (opens curved upper flap flat when DRS is active!)
  const drsFlapPivot = new THREE.Group();
  drsFlapPivot.position.set(0, 0.975, -2.23);
  const drsFlapMesh = new THREE.Mesh(geos.rwDrsGeo, accentMat);
  drsFlapMesh.position.set(0, 0.02, 0.045);
  drsFlapMesh.castShadow = castShadows;
  drsFlapPivot.add(drsFlapMesh);
  bodyTiltGroup.add(drsFlapPivot);

  // Multi-Channel Rear Venturi Diffuser + 6 Strakes + Titanium Exhaust + Dual Wastegates + Rounded FIA Rain LED Pod
  const diffuserArchShape = new THREE.Shape();
  diffuserArchShape.moveTo(-0.53, 0);
  diffuserArchShape.quadraticCurveTo(0, 0.048, 0.53, 0);
  diffuserArchShape.lineTo(0.51, -0.022);
  diffuserArchShape.quadraticCurveTo(0, 0.022, -0.51, -0.022);
  diffuserArchShape.closePath();
  const diffuserTopGeo = new THREE.ExtrudeGeometry(diffuserArchShape, {
    depth: 0.52,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 14,
  });
  diffuserTopGeo.center();
  diffuserTopGeo.computeVertexNormals();

  const exhaustGeo = new THREE.CylinderGeometry(0.056, 0.062, 0.32, 16);
  exhaustGeo.rotateX(Math.PI / 2);
  const exhaustBoreGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.04, 14);
  exhaustBoreGeo.rotateX(Math.PI / 2);
  const wastegateGeo = new THREE.CylinderGeometry(0.021, 0.023, 0.24, 10);
  wastegateGeo.rotateX(Math.PI / 2);

  const rainPodShape = new THREE.Shape();
  rainPodShape.moveTo(-0.042, -0.088);
  rainPodShape.quadraticCurveTo(0.048, -0.088, 0.044, 0);
  rainPodShape.quadraticCurveTo(0.044, 0.09, 0, 0.092);
  rainPodShape.quadraticCurveTo(-0.044, 0.09, -0.044, 0);
  rainPodShape.quadraticCurveTo(-0.048, -0.088, -0.042, -0.088);
  const rainLightHousingGeo = new THREE.ExtrudeGeometry(rainPodShape, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 12,
  });
  rainLightHousingGeo.center();
  rainLightHousingGeo.computeVertexNormals();

  const rainLightGeo = new THREE.CapsuleGeometry(0.022, 0.11, 4, 8);
  rainLightGeo.scale(1.0, 1.0, 0.65);
  ownedGeometries.push(
    diffuserTopGeo,
    exhaustGeo,
    exhaustBoreGeo,
    wastegateGeo,
    rainLightHousingGeo,
    rainLightGeo
  );

  const diffuserTop = new THREE.Mesh(diffuserTopGeo, carbonMat);
  diffuserTop.position.set(0, 0.235, -2.06);
  diffuserTop.rotation.x = -0.27;
  bodyTiltGroup.add(diffuserTop);

  for (const fx of [-0.49, -0.31, -0.13, 0.13, 0.31, 0.49]) {
    const fin = new THREE.Mesh(geos.diffuserFinGeo, carbonMat);
    fin.position.set(fx, 0.165, -2.06);
    bodyTiltGroup.add(fin);
  }

  const exhaust = new THREE.Mesh(exhaustGeo, metalMat);
  exhaust.position.set(0, 0.415, -2.0);
  bodyTiltGroup.add(exhaust);

  const exhaustBore = new THREE.Mesh(exhaustBoreGeo, darkCavityMat);
  exhaustBore.position.set(0, 0.415, -2.15);
  bodyTiltGroup.add(exhaustBore);

  for (const side of [-1, 1]) {
    const wg = new THREE.Mesh(wastegateGeo, metalMat);
    wg.position.set(side * 0.072, 0.385, -1.98);
    bodyTiltGroup.add(wg);
  }

  const rainLightHousing = new THREE.Mesh(rainLightHousingGeo, carbonMat);
  rainLightHousing.position.set(0, 0.315, -2.12);
  bodyTiltGroup.add(rainLightHousing);

  const rainLight = new THREE.Mesh(rainLightGeo, brakeLightMat);
  rainLight.position.set(0, 0.315, -2.158);
  bodyTiltGroup.add(rainLight);

  // Shimmering Exhaust Heat Haze Plume behind rear exhaust
  const heatPlumeGeo = new THREE.ConeGeometry(0.28, 1.35, 14, 1, true);
  heatPlumeGeo.rotateX(Math.PI / 2);
  const heatPlumeUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 0.35 },
  };
  const heatPlumeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: heatPlumeUniforms,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNorm;
      varying vec3 vViewPos;
      uniform float uTime;
      uniform float uIntensity;
      void main() {
        vUv = uv;
        vec3 p = position;
        float shimmer = sin(p.z * 14.0 - uTime * 28.0) * 0.022 * (1.0 - uv.y) * uIntensity;
        p.x += shimmer;
        p.y += cos(p.z * 11.0 - uTime * 23.0) * 0.022 * (1.0 - uv.y) * uIntensity + (1.0 - uv.y) * 0.12;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewPos = -mv.xyz;
        vNorm = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNorm;
      varying vec3 vViewPos;
      uniform float uTime;
      uniform float uIntensity;
      void main() {
        float edgeFade = pow(abs(dot(normalize(vNorm), normalize(vViewPos))), 1.4);
        float lenFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
        float wave = 0.55 + 0.45 * sin(vUv.y * 28.0 + uTime * 32.0 + sin(vUv.x * 18.0) * 2.0);
        float alpha = edgeFade * lenFade * wave * 0.14 * uIntensity;
        vec3 col = mix(vec3(0.95, 0.72, 0.48), vec3(0.85, 0.9, 1.0), 1.0 - vUv.y);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  ownedGeometries.push(heatPlumeGeo);
  ownedMaterials.push(heatPlumeMat);
  const heatPlumeMesh = new THREE.Mesh(heatPlumeGeo, heatPlumeMat);
  heatPlumeMesh.position.set(0, 0.45, -2.74);
  bodyTiltGroup.add(heatPlumeMesh);

  // =========================================================================
  // 8. DOUBLE-WISHBONE + PUSHROD/PULLROD AERODYNAMIC CARBON SUSPENSION
  // =========================================================================
  const addSuspensionAssembly = (zAxle: number, side: number, isFront: boolean) => {
    const hubX = side * (isFront ? 0.85 : 0.83);
    const bodyX = side * (isFront ? 0.185 : 0.20);
    const rods: [THREE.Vector3, THREE.Vector3, number][] = [
      // Upper front & rear wishbone legs (multi-link anti-dive geometry)
      [new THREE.Vector3(bodyX, isFront ? 0.44 : 0.46, zAxle + 0.28), new THREE.Vector3(hubX, 0.43, zAxle), 0.018],
      [new THREE.Vector3(bodyX, isFront ? 0.41 : 0.44, zAxle - 0.26), new THREE.Vector3(hubX, 0.43, zAxle), 0.018],
      // Lower front & rear wishbone legs
      [new THREE.Vector3(bodyX, 0.22, zAxle + 0.25), new THREE.Vector3(hubX, 0.24, zAxle), 0.019],
      [new THREE.Vector3(bodyX, 0.21, zAxle - 0.25), new THREE.Vector3(hubX, 0.24, zAxle), 0.019],
      // Steering track-rod / Rear toe-link
      [new THREE.Vector3(bodyX, 0.30, zAxle + (isFront ? 0.08 : -0.14)), new THREE.Vector3(hubX, 0.31, zAxle + (isFront ? 0.07 : -0.1)), 0.013],
      // Front diagonal pushrod OR Rear diagonal pullrod (iconic F1 visual signature!)
      isFront
        ? [new THREE.Vector3(bodyX, 0.46, zAxle - 0.04), new THREE.Vector3(hubX, 0.245, zAxle), 0.014]
        : [new THREE.Vector3(bodyX, 0.22, zAxle - 0.05), new THREE.Vector3(hubX, 0.425, zAxle), 0.014],
    ];
    for (const [a, b, r] of rods) {
      const rod = createAeroWishboneRod(a, b, r, carbonMat, true);
      ownedGeometries.push(rod.geometry);
      bodyTiltGroup.add(rod);
    }
  };
  addSuspensionAssembly(FRONT_AXLE_Z, -1, true);
  addSuspensionAssembly(FRONT_AXLE_Z, 1, true);
  addSuspensionAssembly(REAR_AXLE_Z, -1, false);
  addSuspensionAssembly(REAR_AXLE_Z, 1, false);

  // =========================================================================
  // 9. 18-INCH LOW-PROFILE WHEELS, 10-SPOKE FORGED RIMS, BRAKE DUCTS & CARBON AERO BROWS
  // =========================================================================
  const wheelMeshes: THREE.Object3D[] = [];
  // Sculpted curved Brembo-style multi-piston caliper & curved carbon brake duct scoop
  const caliperShape = new THREE.Shape();
  caliperShape.absarc(0, 0, 0.182, -0.45, 0.45, false);
  caliperShape.absarc(0, 0, 0.125, 0.45, -0.45, true);
  caliperShape.closePath();
  const caliperGeo = new THREE.ExtrudeGeometry(caliperShape, {
    depth: 0.068,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: 12,
  });
  caliperGeo.rotateY(Math.PI / 2);
  caliperGeo.center();
  caliperGeo.computeVertexNormals();

  const ductShape = new THREE.Shape();
  ductShape.moveTo(-0.075, -0.075);
  ductShape.quadraticCurveTo(0.065, -0.065, 0.078, 0.015);
  ductShape.quadraticCurveTo(0.055, 0.082, -0.062, 0.072);
  ductShape.quadraticCurveTo(-0.085, 0.0, -0.075, -0.075);
  const brakeDuctScoopGeo = new THREE.ExtrudeGeometry(ductShape, {
    depth: 0.062,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 12,
  });
  brakeDuctScoopGeo.rotateY(Math.PI / 2);
  brakeDuctScoopGeo.center();
  brakeDuctScoopGeo.computeVertexNormals();

  const brakeCakeTinGeo = new THREE.CylinderGeometry(0.205, 0.205, 0.032, 20);
  brakeCakeTinGeo.rotateZ(Math.PI / 2);
  ownedGeometries.push(caliperGeo, brakeDuctScoopGeo, brakeCakeTinGeo);

  const createWheelAssembly = (isFront: boolean, side: number): THREE.Group => {
    const wheelHolder = new THREE.Group();
    const spinGroup = new THREE.Group();
    const radius = isFront ? FRONT_TIRE_R : REAR_TIRE_R;
    const halfW = isFront ? FRONT_TIRE_HW : REAR_TIRE_HW;

    // 18-inch low-profile worn charcoal slick tire
    const tire = new THREE.Mesh(isFront ? geos.frontTire : geos.rearTire, tireMat);
    tire.castShadow = castShadows;
    tire.receiveShadow = true;
    spinGroup.add(tire);

    // Branded smoother rubber sidewalls on outer & inner faces (18-inch proportions)
    const sidewallGeo = new THREE.RingGeometry(radius * 0.635, radius * 0.945, 32);
    ownedGeometries.push(sidewallGeo);

    const outerSidewall = new THREE.Mesh(sidewallGeo, tireSidewallMat);
    outerSidewall.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    outerSidewall.position.x = side * (halfW - 0.002);
    spinGroup.add(outerSidewall);

    const innerSidewall = new THREE.Mesh(sidewallGeo, tireSidewallMat);
    innerSidewall.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    innerSidewall.position.x = -side * (halfW - 0.002);
    spinGroup.add(innerSidewall);

    // Deep recessed forged alloy rim barrel + crisp outer metallic bead lip
    const barrel = new THREE.Mesh(
      isFront ? geos.frontRimBarrel : geos.rearRimBarrel,
      rimMat
    );
    spinGroup.add(barrel);

    const outerLip = new THREE.Mesh(
      isFront ? geos.rimOuterLipFront : geos.rimOuterLipRear,
      rimMat
    );
    outerLip.position.x = side * (halfW * 0.72);
    spinGroup.add(outerLip);

    // 10-spoke split Y-pattern forged motorsport spokes (5 twin pairs like real F1 wheels!)
    const spokeRadius = radius * 0.34;
    for (let s = 0; s < 5; s++) {
      const baseAngle = (s * Math.PI * 2) / 5;
      for (const pairOffset of [-0.14, 0.14]) {
        const a = baseAngle + pairOffset;
        const spoke = new THREE.Mesh(geos.spokeGeo, rimMat);
        spoke.position.set(
          side * (halfW * 0.38),
          Math.cos(a) * spokeRadius,
          Math.sin(a) * spokeRadius
        );
        spoke.rotation.x = a;
        spinGroup.add(spoke);
      }
    }

    // Center-lock anodized wheel nut + hub collar
    const nut = new THREE.Mesh(geos.nutGeo, wheelNutMat);
    nut.position.x = side * 0.025;
    spinGroup.add(nut);

    // Dynamic carbon-ceramic brake disc rotating with hub (glows incandescent under heavy braking)
    const disc = new THREE.Mesh(geos.brakeDiscGeo, brakeDiscMat);
    disc.position.x = -side * (halfW * 0.2);
    spinGroup.add(disc);

    wheelMeshes.push(spinGroup);
    wheelHolder.add(spinGroup);

    // Non-spinning inner carbon brake cake-tin shroud + air-scoop duct + painted multi-piston caliper
    const cakeTin = new THREE.Mesh(brakeCakeTinGeo, carbonMat);
    cakeTin.position.x = -side * (halfW * 0.72);
    wheelHolder.add(cakeTin);

    const ductScoop = new THREE.Mesh(brakeDuctScoopGeo, carbonMat);
    ductScoop.position.set(-side * (halfW * 0.88), 0.04, isFront ? 0.08 : -0.06);
    wheelHolder.add(ductScoop);

    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(side * 0.015, 0.01, isFront ? -0.145 : 0.145);
    wheelHolder.add(caliper);

    return wheelHolder;
  };

  // Sculpted Curved Carbon Front Over-Wheel Aero Deflectors (Brows) matching Photos 2, 4 & 5!
  const browShape = new THREE.Shape();
  browShape.absarc(0, 0, FRONT_TIRE_R + 0.045, Math.PI * 0.06, Math.PI * 0.72, false);
  browShape.absarc(0, 0, FRONT_TIRE_R + 0.022, Math.PI * 0.72, Math.PI * 0.06, true);
  browShape.closePath();
  const wheelBrowGeo = new THREE.ExtrudeGeometry(browShape, {
    depth: 0.105,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 20,
  });
  wheelBrowGeo.translate(0, 0, -0.0525);
  wheelBrowGeo.rotateY(Math.PI / 2);
  wheelBrowGeo.computeVertexNormals();
  ownedGeometries.push(wheelBrowGeo);

  const frontLeftSteer = new THREE.Group();
  frontLeftSteer.position.set(FRONT_TRACK_X, FRONT_TIRE_R, FRONT_AXLE_Z);
  frontLeftSteer.add(createWheelAssembly(true, 1));
  const leftBrow = new THREE.Mesh(wheelBrowGeo, carbonMat);
  leftBrow.position.set(-0.155, 0.0, 0.0);
  leftBrow.castShadow = castShadows;
  frontLeftSteer.add(leftBrow);
  root.add(frontLeftSteer);

  const frontRightSteer = new THREE.Group();
  frontRightSteer.position.set(-FRONT_TRACK_X, FRONT_TIRE_R, FRONT_AXLE_Z);
  frontRightSteer.add(createWheelAssembly(true, -1));
  const rightBrow = new THREE.Mesh(wheelBrowGeo, carbonMat);
  rightBrow.position.set(0.155, 0.0, 0.0);
  rightBrow.castShadow = castShadows;
  frontRightSteer.add(rightBrow);
  root.add(frontRightSteer);

  // Rear Left (+X) & Rear Right (-X)
  const rearLeft = createWheelAssembly(false, 1);
  rearLeft.position.set(REAR_TRACK_X, REAR_TIRE_R, REAR_AXLE_Z);
  root.add(rearLeft);

  const rearRight = createWheelAssembly(false, -1);
  rearRight.position.set(-REAR_TRACK_X, REAR_TIRE_R, REAR_AXLE_Z);
  root.add(rearRight);

  const setTireCompound = (compound: TireCompound) => {
    const tex = getCompoundSidewallTexture(compound, textures.asphaltMap.anisotropy || 4);
    if (tireSidewallMat.map !== tex) {
      tireSidewallMat.map = tex;
      tireSidewallMat.needsUpdate = true;
    }
  };

  // Precomputed deterministic grass blade & dirt speck pattern for dynamic off-track tire contamination
  const dirtSpecks: {
    x: number;
    y: number;
    len: number;
    w: number;
    ang: number;
    isGrass: boolean;
    shade: number;
    threshold: number;
  }[] = [];
  if (isPlayerCar && tireDirtCanvas) {
    const tSize = tireDirtCanvas.width;
    let s = 88421;
    const rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < 420; i++) {
      dirtSpecks.push({
        x: rng() * tSize,
        y: rng() * tSize,
        len: 5 + rng() * 14,
        w: 1.8 + rng() * 3.8,
        ang: (rng() - 0.5) * 1.4,
        isGrass: rng() > 0.38,
        shade: rng(),
        threshold: rng() * 0.92,
      });
    }
  }

  const setTireDirt = (dirt: number) => {
    if (!tireDirtCtx || !tireDirtBaseCanvas || !dynamicTreadTex) return;
    const clamped = Math.max(0, Math.min(1, dirt));
    const quantized = Math.round(clamped * 25) / 25;
    if (quantized === lastPaintedDirt) return;
    lastPaintedDirt = quantized;

    const w = tireDirtBaseCanvas.width;
    const h = tireDirtBaseCanvas.height;
    tireDirtCtx.drawImage(tireDirtBaseCanvas, 0, 0);

    if (quantized > 0.01) {
      tireDirtCtx.fillStyle = `rgba(68, 58, 34, ${(quantized * 0.36).toFixed(3)})`;
      tireDirtCtx.fillRect(0, 0, w, h);

      for (const sp of dirtSpecks) {
        if (sp.threshold > quantized) continue;
        const alpha = Math.min(0.92, (quantized - sp.threshold) * 2.4 + 0.25);
        tireDirtCtx.save();
        tireDirtCtx.translate(sp.x, sp.y);
        tireDirtCtx.rotate(sp.ang);
        if (sp.isGrass) {
          const g = Math.round(108 + sp.shade * 58);
          const r = Math.round(48 + sp.shade * 36);
          tireDirtCtx.fillStyle = `rgba(${r}, ${g}, 28, ${alpha.toFixed(2)})`;
          tireDirtCtx.fillRect(-sp.len * 0.5, -sp.w * 0.35, sp.len, sp.w * 0.7);
        } else {
          const br = Math.round(78 + sp.shade * 34);
          tireDirtCtx.fillStyle = `rgba(${br}, ${Math.round(br * 0.76)}, ${Math.round(br * 0.48)}, ${alpha.toFixed(2)})`;
          tireDirtCtx.beginPath();
          tireDirtCtx.ellipse(0, 0, sp.w * 0.9, sp.w * 0.65, 0, 0, Math.PI * 2);
          tireDirtCtx.fill();
        }
        tireDirtCtx.restore();
      }
    }
    dynamicTreadTex.needsUpdate = true;
  };

  let lastWheelKey = '';
  const updateWheelDisplay = (
    gear: number,
    speedKmh: number,
    rpmRatio: number,
    ersPct: number,
    drsActive: boolean
  ) => {
    if (!liveWheelCtx || !liveWheelTex) return;
    const ledCount = Math.round(Math.max(0, Math.min(1, rpmRatio)) * 15);
    const roundedSpeed = Math.round(speedKmh / 2) * 2;
    const roundedErs = Math.round(ersPct / 4) * 4;
    const key = `${gear}|${roundedSpeed}|${ledCount}|${roundedErs}|${drsActive ? 1 : 0}`;
    if (key === lastWheelKey) return;
    lastWheelKey = key;

    const ctx = liveWheelCtx;
    ctx.fillStyle = '#06080d';
    ctx.fillRect(0, 0, 512, 256);

    for (let i = 0; i < 15; i++) {
      const lit = i < ledCount;
      let col = '#1b2434';
      if (lit) {
        if (i < 5) col = '#22c55e';
        else if (i < 10) col = '#ef4444';
        else col = '#38bdf8';
      }
      const cx = 36 + i * 31.4;
      if (lit) {
        ctx.fillStyle = `${col}44`;
        ctx.beginPath();
        ctx.arc(cx, 26, 14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx, 26, 8.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#0b111c';
    ctx.fillRect(18, 48, 476, 192);
    ctx.strokeStyle = drsActive ? '#22c55e' : '#263348';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 48, 476, 192);

    ctx.textAlign = 'left';
    ctx.font = '800 44px "JetBrains Mono", monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(String(speedKmh).padStart(3, ' '), 34, 118);
    ctx.font = '700 18px "Chakra Petch", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText('KM/H', 36, 146);

    ctx.textAlign = 'right';
    ctx.fillStyle = drsActive ? '#14532d' : '#162032';
    ctx.fillRect(366, 68, 112, 38);
    ctx.strokeStyle = drsActive ? '#22c55e' : '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(366, 68, 112, 38);
    ctx.font = '800 22px "Chakra Petch", sans-serif';
    ctx.fillStyle = drsActive ? '#4ade80' : '#94a3b8';
    ctx.fillText(drsActive ? 'DRS ON' : 'ERS', 466, 95);

    ctx.font = '700 26px "JetBrains Mono", monospace';
    ctx.fillStyle = '#a3e635';
    ctx.fillText(`${Math.round(ersPct)}%`, 474, 142);

    const gearText = gear <= 0 ? 'N' : String(gear);
    ctx.textAlign = 'center';
    ctx.font = '900 112px "Chakra Petch", sans-serif';
    ctx.fillStyle = gear <= 0 ? '#facc15' : '#ffffff';
    ctx.fillText(gearText, 256, 168);

    ctx.fillStyle = '#182234';
    ctx.fillRect(34, 198, 444, 22);
    const barW = Math.round(444 * Math.max(0, Math.min(1, ersPct / 100)));
    ctx.fillStyle = drsActive ? '#4ade80' : '#a3e635';
    ctx.fillRect(34, 198, barW, 22);

    liveWheelTex.needsUpdate = true;
  };

  const setSteeringAnimation = (
    steerNorm: number,
    shiftDir: -1 | 0 | 1,
    shiftPulse: number
  ) => {
    const clampedSteer = Math.max(-1, Math.min(1, steerNorm));
    const maxLockRad = isPlayerCar ? 2.094 : 0.72;
    steeringWheelPivot.rotation.z = -clampedSteer * maxLockRad;

    if (!isPlayerCar) return;

    const pulse = Math.max(0, Math.min(1, shiftPulse));
    const rightPull = shiftDir > 0 ? pulse : 0;
    const leftPull = shiftDir < 0 ? pulse : 0;

    if (rightPaddlePivot) {
      rightPaddlePivot.rotation.y = rightPull * 0.24;
    }
    if (leftPaddlePivot) {
      leftPaddlePivot.rotation.y = -leftPull * 0.24;
    }
    if (rightShiftFingerGroup) {
      rightShiftFingerGroup.rotation.y = -rightPull * 0.28;
      rightShiftFingerGroup.position.z = 0.015 - rightPull * 0.008;
    }
    if (leftShiftFingerGroup) {
      leftShiftFingerGroup.rotation.y = leftPull * 0.28;
      leftShiftFingerGroup.position.z = 0.015 - leftPull * 0.008;
    }

    if (
      driverHandsOnWheelGroup.visible &&
      leftWristAnchor &&
      rightWristAnchor &&
      leftUpperArmMesh &&
      leftForearmMesh &&
      rightUpperArmMesh &&
      rightForearmMesh
    ) {
      steeringWheelPivot.updateMatrix();
      leftWristAnchor.updateMatrix();
      rightWristAnchor.updateMatrix();

      const updateSideArm = (
        side: 1 | -1,
        wristAnchor: THREE.Object3D,
        upperMesh: THREE.Mesh,
        foreMesh: THREE.Mesh
      ) => {
        _wristLocal.set(0, 0, 0);
        _wristLocal.applyMatrix4(wristAnchor.matrix);
        if (wristAnchor.parent) {
          wristAnchor.parent.updateMatrix();
          _wristLocal.applyMatrix4(wristAnchor.parent.matrix);
        }
        _wristLocal.applyMatrix4(steeringWheelPivot.matrix);

        _shoulderLocal.set(side * 0.178, 0.575, -0.055);

        _elbowLocal.lerpVectors(_shoulderLocal, _wristLocal, 0.48);
        _elbowLocal.x += side * 0.055;
        _elbowLocal.y -= 0.052;
        _elbowLocal.z -= 0.025;

        orientArmSegment(upperMesh, _shoulderLocal, _elbowLocal, 1.0);
        orientArmSegment(foreMesh, _elbowLocal, _wristLocal, 0.96);
      };

      updateSideArm(1, leftWristAnchor, leftUpperArmMesh, leftForearmMesh);
      updateSideArm(-1, rightWristAnchor, rightUpperArmMesh, rightForearmMesh);
    }
  };

  const setDriverHelmetVisible = (visible: boolean) => {
    driverHelmetGroup.visible = visible && !externalCarActive;
  };

  const setDriverHandsVisible = (visible: boolean) => {
    driverHandsOnWheelGroup.visible = visible;
    driverArmsBodyGroup.visible = visible;
  };

  // Track procedural chassis children so we can seamlessly toggle between real .GLB models
  // (Ferrari 2019, Aston Martin AMR23, Gulf McLaren 2022) and procedural F1 cars
  const proceduralChassisChildren = bodyTiltGroup.children.filter(
    (c) =>
      c.name !== 'SteeringWheelPivot' &&
      c.name !== 'DriverHelmetGroup' &&
      c !== driverArmsBodyGroup
  );
  const proceduralWheelGroups: THREE.Object3D[] = [
    frontLeftSteer,
    frontRightSteer,
    rearLeft,
    rearRight,
  ];
  let externalCarGroup: THREE.Group | null = null;
  let externalWheelSpinGroups: THREE.Object3D[] = [];
  let externalWheelSteerGroups: THREE.Object3D[] = [];
  let externalCarActive = false;
  let externalModelSeq = 0;
  let currentIsOnboard = false;

  const setWheelMotion = (spinRad: number, steerRad: number) => {
    frontLeftSteer.rotation.y = steerRad;
    frontRightSteer.rotation.y = steerRad;
    for (let i = 0; i < wheelMeshes.length; i++) {
      wheelMeshes[i].rotation.x = spinRad;
    }
    for (let i = 0; i < externalWheelSteerGroups.length; i++) {
      externalWheelSteerGroups[i].rotation.y = steerRad;
    }
    for (let i = 0; i < externalWheelSpinGroups.length; i++) {
      externalWheelSpinGroups[i].rotation.x = spinRad;
    }
  };

  const syncExternalVisibility = () => {
    for (const child of proceduralChassisChildren) {
      child.visible = !externalCarActive;
    }
    for (const wg of proceduralWheelGroups) {
      wg.visible = !externalCarActive;
    }
    // In Showroom/Chase, hide procedural helmet & wheel when a full external .GLB car is shown;
    // in onboard cockpit/T-Cam, show our live OLED steering wheel cleanly
    steeringWheelPivot.visible = !externalCarActive || currentIsOnboard;
    if (externalCarActive) {
      driverHelmetGroup.visible = false;
    }
  };

  const setExternalConstructorModel = (constructorId?: ConstructorId) => {
    if (!isPlayerCar) return;
    const reqSeq = ++externalModelSeq;
    const hasCustomGlb = constructorId ? Boolean(CONSTRUCTOR_GLB_MODELS[constructorId]) : false;

    if (!hasCustomGlb) {
      if (externalCarGroup) {
        bodyTiltGroup.remove(externalCarGroup);
        externalCarGroup = null;
      }
      externalWheelSpinGroups = [];
      externalWheelSteerGroups = [];
      externalCarActive = false;
      syncExternalVisibility();
      return;
    }

    void loadConstructorGlbCar(constructorId, swScreenMat).then((loaded) => {
      if (reqSeq !== externalModelSeq) return;
      if (externalCarGroup) {
        bodyTiltGroup.remove(externalCarGroup);
        externalCarGroup = null;
      }
      if (loaded) {
        externalCarGroup = loaded;
        const extWheels = loaded.userData.wheels as ExtractedWheels | undefined;
        externalWheelSpinGroups = extWheels?.spinGroups ?? [];
        externalWheelSteerGroups = extWheels?.steerGroups ?? [];
        bodyTiltGroup.add(loaded);
        externalCarActive = true;
      } else {
        externalWheelSpinGroups = [];
        externalWheelSteerGroups = [];
        externalCarActive = false;
      }
      syncExternalVisibility();
    });
  };

  // Onboard T-Cam mode hides the overhead T-Cam pod so ZERO yellow rectangle blocks the camera,
  // while keeping the glossy rounded 3D driver helmet visible at the bottom-center!
  const setOnboardCameraView = (isOnboard: boolean) => {
    currentIsOnboard = isOnboard;
    tcamPodGroup.visible = !isOnboard && !externalCarActive;
    driverHelmetGroup.visible = !externalCarActive;
    steeringWheelPivot.visible = !externalCarActive || isOnboard;
  };

  const setLivery = (nextLivery: TeamLivery) => {
    const nextTex = createCarLiveryTexture(nextLivery, textures.maxAniso);
    const oldTex = currentLiveryTex;
    currentLiveryTex = nextTex;
    const oldIdx = ownedTextures.indexOf(oldTex);
    if (oldIdx >= 0) {
      ownedTextures[oldIdx] = nextTex;
    } else {
      ownedTextures.push(nextTex);
    }
    paintMat.map = nextTex;
    applyPaintFinish(paintMat, nextLivery.finish, isPlayerCar);
    oldTex.dispose();

    const nextHelmetTex = createHelmetTexture(nextLivery, textures.maxAniso);
    const oldHelmetTex = currentHelmetTex;
    currentHelmetTex = nextHelmetTex;
    const oldHIdx = ownedTextures.indexOf(oldHelmetTex);
    if (oldHIdx >= 0) ownedTextures[oldHIdx] = nextHelmetTex;
    else ownedTextures.push(nextHelmetTex);
    helmetMat.map = nextHelmetTex;
    helmetMat.needsUpdate = true;
    oldHelmetTex.dispose();

    const nextHaloTex = createHaloDecalTexture(nextLivery, textures.maxAniso);
    const oldHaloTex = currentHaloTex;
    currentHaloTex = nextHaloTex;
    const oldHaloIdx = ownedTextures.indexOf(oldHaloTex);
    if (oldHaloIdx >= 0) ownedTextures[oldHaloIdx] = nextHaloTex;
    else ownedTextures.push(nextHaloTex);
    haloCarbonMat.map = nextHaloTex;
    haloCarbonMat.needsUpdate = true;
    oldHaloTex.dispose();

    solidPaintMat.color.setHex(nextLivery.primary);
    applyPaintFinish(solidPaintMat, nextLivery.finish, isPlayerCar);
    accentMat.color.setHex(nextLivery.accent);
    suitMat.color.setHex(nextLivery.suitColor ?? nextLivery.primary);
    gloveMat.color.setHex(nextLivery.gloveColor ?? 0x14171f);
    gloveAccentMat.color.setHex(nextLivery.gloveAccent ?? nextLivery.accent);
    cockpitPadRedMat.color.setHex(nextLivery.accent);
  };

  if (isPlayerCar) {
    updateWheelDisplay(0, 0, 0.15, 100, false);
    setSteeringAnimation(0, 0, 0);
  }

  const setPitAnimation = (jackLiftY: number, wheelOutwardOffset: number) => {
    bodyTiltGroup.position.y = jackLiftY;
    frontLeftSteer.position.y = FRONT_TIRE_R + jackLiftY;
    frontRightSteer.position.y = FRONT_TIRE_R + jackLiftY;
    rearLeft.position.y = REAR_TIRE_R + jackLiftY;
    rearRight.position.y = REAR_TIRE_R + jackLiftY;

    frontLeftSteer.position.x = FRONT_TRACK_X + wheelOutwardOffset;
    frontRightSteer.position.x = -FRONT_TRACK_X - wheelOutwardOffset;
    rearLeft.position.x = REAR_TRACK_X + wheelOutwardOffset;
    rearRight.position.x = -REAR_TRACK_X - wheelOutwardOffset;
  };

  const setBrakeHeat = (heat01: number) => {
    const h = Math.max(0, Math.min(1, heat01));
    const glow = h > 0.14 ? Math.pow((h - 0.14) / 0.86, 1.45) : 0;
    brakeDiscMat.emissiveIntensity = glow * 3.85;
    brakeDiscMat.emissive.setRGB(
      1.0,
      0.16 + glow * 0.36,
      0.01 + glow * 0.08
    );
  };

  const setExhaustHeat = (intensity01: number, time: number) => {
    const clamped = Math.max(0, Math.min(1, intensity01));
    heatPlumeUniforms.uIntensity.value = clamped;
    heatPlumeUniforms.uTime.value = time;
    heatPlumeMesh.visible = clamped > 0.04;
  };

  return {
    root,
    bodyTiltGroup,
    frontLeftSteer,
    frontRightSteer,
    wheelMeshes,
    drsFlapPivot,
    steeringWheelPivot,
    brakeLightMat,
    setTireCompound,
    setTireDirt,
    setBrakeHeat,
    setExhaustHeat,
    setSteeringAnimation,
    setWheelMotion,
    setDriverHelmetVisible,
    setDriverHandsVisible,
    setOnboardCameraView,
    setExternalConstructorModel,
    setLivery,
    updateWheelDisplay,
    setPitAnimation,
    dispose: () => {
      for (const m of ownedMaterials) m.dispose();
      for (const g of ownedGeometries) g.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
