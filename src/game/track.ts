import * as THREE from 'three';
import {
  createBrakingBoardTexture,
  createCustomCurbTexture,
  ProceduralTextureSet,
} from './textures';
import { CircuitDefinition } from './circuits';
import { MinimapPoint, TEAM_LIVERIES } from './types';

export interface TrackSample {
  t: number;
  point: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  curvature: number;
  slopeAngle: number; // rad, + uphill, - downhill
  verticalCurvature: number; // d(slope)/ds, + compression valley, - crest
  isDrsZone: boolean;
  isPitOpenZone: boolean; // Main straight segment where pitSide wall/curb opens into pit lane
}

export interface TrackProjection {
  t: number;
  distanceAlong: number;
  lateralOffset: number; // + = s.right (+X on main straight), - = -s.right (-X)
  point: THREE.Vector3;
  interpolatedY: number;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  curvature: number;
  slopeAngle: number;
  verticalCurvature: number;
  isDrsZone: boolean;
  isPitOpenZone: boolean;
  sampleIndex: number;
}

export interface PitLaneInfo {
  pitSide: 1 | -1;
  pitCenterX: number;
  pitHalfWidth: number;
  pitWallX: number;
  outerWallX: number;
  entryZStart: number;
  limiterZStart: number;
  limiterZEnd: number;
  exitZEnd: number;
  playerBoxZ: number;
  aiBoxZOffsets: number[];
}

export interface CircuitTrack {
  circuit: CircuitDefinition;
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  samples: TrackSample[];
  totalLength: number;
  trackWidth: number;
  runoffWidth: number;
  pitLane: PitLaneInfo;
  startLightMats: THREE.MeshStandardMaterial[];
  asphaltShaderUniforms: {
    uReflectionMap: { value: THREE.Texture | null };
    uReflectionStrength: { value: number };
    uResolution: { value: THREE.Vector2 };
    uWetness: { value: number };
    uTime: { value: number };
  };
  projectPoint: (pos: THREE.Vector3, hintIndex?: number) => TrackProjection;
  getSampleAtDistance: (dist: number) => TrackSample;
  getSampleAtT: (t: number) => TrackSample;
  isNearPitZone: (x: number, z: number, margin?: number) => boolean;
  setPitGuideVisuals: (time: number, guideAlpha: number, boxGlow: number) => void;
  setRacingLineState: (visible: boolean, time: number, overspeedPulse: number) => void;
  setWeather: (
    wetness: number,
    time: number,
    rainLightPositions?: THREE.Vector4[],
    floodlightPositions?: THREE.Vector4[]
  ) => void;
  getTargetSpeedAtSample: (sampleIndex: number) => number;
  addSkidmark: (x: number, y: number, z: number, yaw: number, alpha: number) => void;
  resetSkidmarks: () => void;
  minimapPath: MinimapPoint[];
  minimapPitPath: MinimapPoint[];
  minimapStart: MinimapPoint;
  worldToMinimap: (x: number, z: number) => MinimapPoint;
  dispose: () => void;
}

const SAMPLE_COUNT = 680;

function isSampleInPitOpenZone(p: THREE.Vector3): boolean {
  return Math.abs(p.x) < 26 && p.z >= -124 && p.z <= 122;
}

function buildRibbonGeometry(
  samples: TrackSample[],
  leftOffset: number,
  rightOffset: number,
  yOffset: number,
  uRepeatAcross: number,
  vRepeatPerMeter: number,
  totalLength: number,
  skipPitOpen = false
): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const dist = (i / n) * totalLength;
    const vCoord = dist * vRepeatPerMeter;

    const lx = s.point.x + s.right.x * leftOffset;
    const lz = s.point.z + s.right.z * leftOffset;
    const rx = s.point.x + s.right.x * rightOffset;
    const rz = s.point.z + s.right.z * rightOffset;
    const y = s.point.y + yOffset;

    const base = i * 2;
    positions[base * 3] = lx;
    positions[base * 3 + 1] = y;
    positions[base * 3 + 2] = lz;

    positions[(base + 1) * 3] = rx;
    positions[(base + 1) * 3 + 1] = y;
    positions[(base + 1) * 3 + 2] = rz;

    normals[base * 3] = 0;
    normals[base * 3 + 1] = 1;
    normals[base * 3 + 2] = 0;
    normals[(base + 1) * 3] = 0;
    normals[(base + 1) * 3 + 1] = 1;
    normals[(base + 1) * 3 + 2] = 0;

    uvs[base * 2] = 0;
    uvs[base * 2 + 1] = vCoord;
    uvs[(base + 1) * 2] = uRepeatAcross;
    uvs[(base + 1) * 2 + 1] = vCoord;

    if (i < n) {
      const sNext = samples[(i + 1) % n];
      if (skipPitOpen && (s.isPitOpenZone || sNext.isPitOpenZone)) {
        continue;
      }
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the 3D racing tarmac ribbon with elevation support and vertex-colored rubber build-up:
 * braking zones approaching corners and corner apexes naturally accumulate heavier dark tire marks.
 */
function buildAsphaltRibbonGeometry(
  samples: TrackSample[],
  halfWidth: number,
  vRepeatPerMeter: number,
  totalLength: number
): THREE.BufferGeometry {
  const n = samples.length;
  const cols = 5;
  const positions = new Float32Array((n + 1) * cols * 3);
  const normals = new Float32Array((n + 1) * cols * 3);
  const uvs = new Float32Array((n + 1) * cols * 2);
  const roadAcross = new Float32Array((n + 1) * cols);
  const colors = new Float32Array((n + 1) * cols * 3);
  const indices: number[] = [];

  // Tile U across track width at the exact same metric density as V along length (zero stretching!)
  const uRepeatAcross = halfWidth * 2 * vRepeatPerMeter;

  for (let i = 0; i <= n; i++) {
    const idxSample = i % n;
    const s = samples[idxSample];
    const sAhead = samples[(idxSample + 12) % n];
    const brakingRubber = Math.min(1, Math.abs(sAhead.curvature) * 75);
    const apexRubber = Math.min(1, Math.abs(s.curvature) * 85);
    const apexSide = s.curvature > 0 ? -1 : 1;

    const dist = (i / n) * totalLength;
    const vCoord = dist * vRepeatPerMeter;

    for (let c = 0; c < cols; c++) {
      const frac = c / (cols - 1);
      const lat = (frac * 2 - 1) * halfWidth;
      const vIdx = i * cols + c;

      positions[vIdx * 3] = s.point.x + s.right.x * lat;
      positions[vIdx * 3 + 1] = s.point.y;
      positions[vIdx * 3 + 2] = s.point.z + s.right.z * lat;

      normals[vIdx * 3] = 0;
      normals[vIdx * 3 + 1] = 1;
      normals[vIdx * 3 + 2] = 0;

      uvs[vIdx * 2] = frac * uRepeatAcross;
      uvs[vIdx * 2 + 1] = vCoord;
      roadAcross[vIdx] = frac;

      let shade = 1.0;
      if (c > 0 && c < cols - 1) {
        const lanePos = frac * 2 - 1;
        const isApexSide = Math.sign(lanePos) === apexSide || lanePos === 0;
        const apexDark = isApexSide ? apexRubber * 0.24 : apexRubber * 0.08;
        const brakeDark = brakingRubber * 0.18;
        shade = Math.max(0.66, 1.0 - apexDark - brakeDark);
      }
      colors[vIdx * 3] = shade;
      colors[vIdx * 3 + 1] = shade;
      colors[vIdx * 3 + 2] = shade;
    }

    if (i < n) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const cVert = (i + 1) * cols + c;
        const d = cVert + 1;
        indices.push(a, cVert, b, b, cVert, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aRoadAcross', new THREE.BufferAttribute(roadAcross, 1));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a sloped embankment skirt under elevated track sections (Spa Eau Rouge, Interlagos, Monaco) */
function buildElevationEmbankment(
  samples: TrackSample[],
  innerOffset: number,
  outerOffset: number,
  baseY: number,
  flipWinding: boolean
): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const base = i * 2;
    const ix = s.point.x + s.right.x * innerOffset;
    const iz = s.point.z + s.right.z * innerOffset;
    const ox = s.point.x + s.right.x * outerOffset;
    const oz = s.point.z + s.right.z * outerOffset;

    positions[base * 3] = ix;
    positions[base * 3 + 1] = s.point.y - 0.06;
    positions[base * 3 + 2] = iz;

    positions[(base + 1) * 3] = ox;
    positions[(base + 1) * 3 + 1] = baseY;
    positions[(base + 1) * 3 + 2] = oz;

    uvs[base * 2] = 0;
    uvs[base * 2 + 1] = i * 0.25;
    uvs[(base + 1) * 2] = 2;
    uvs[(base + 1) * 2 + 1] = i * 0.25;

    if (i < n) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      if (flipWinding) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a smooth 3D flat ribbon along an arbitrary open spline (used for animated pit guide line) */
function buildOpenCurveRibbon(
  points: THREE.Vector3[],
  halfWidth: number,
  segments: number
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.4);
  const up = new THREE.Vector3(0, 1, 0);
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices: number[] = [];
  const totalLen = curve.getLength();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const pt = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    tan.y = 0;
    tan.normalize();
    const right = new THREE.Vector3().crossVectors(up, tan).normalize();

    const base = i * 2;
    positions[base * 3] = pt.x - right.x * halfWidth;
    positions[base * 3 + 1] = pt.y + 0.055;
    positions[base * 3 + 2] = pt.z - right.z * halfWidth;

    positions[(base + 1) * 3] = pt.x + right.x * halfWidth;
    positions[(base + 1) * 3 + 1] = pt.y + 0.055;
    positions[(base + 1) * 3 + 2] = pt.z + right.z * halfWidth;

    uvs[base * 2] = 0;
    uvs[base * 2 + 1] = (t * totalLen) / 8.0;
    uvs[(base + 1) * 2] = 1;
    uvs[(base + 1) * 2 + 1] = (t * totalLen) / 8.0;

    if (i < segments) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createCircuitTrack(
  circuit: CircuitDefinition,
  textures: ProceduralTextureSet
): CircuitTrack {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  const trackHalfWidth = circuit.trackHalfWidth;
  const runoffExtraWidth = circuit.runoffExtraWidth;
  const pitSide = circuit.pitSide;

  const ctrlPts = circuit.controlPoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(ctrlPts, true, 'catmullrom', 0.45);
  const totalLength = curve.getLength();

  // Sample spline evenly, keeping the start/finish straight & pit lane dead-flat at y = 0
  const samples: TrackSample[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  let minTrackY = 0;
  let maxTrackY = 0;

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const t = i / SAMPLE_COUNT;
    const point = curve.getPointAt(t);
    // Keep main straight corridor strictly flush at y = 0 for start grid & pit complex
    if (Math.abs(point.x) < 28 && point.z >= -135 && point.z <= 135) {
      point.y = 0;
    }
    if (point.y < minTrackY) minTrackY = point.y;
    if (point.y > maxTrackY) maxTrackY = point.y;

    const tangent = curve.getTangentAt(t);
    tangent.y = 0;
    tangent.normalize();
    const right = new THREE.Vector3().crossVectors(up, tangent).normalize();

    samples.push({
      t,
      point,
      tangent,
      right,
      curvature: 0,
      slopeAngle: 0,
      verticalCurvature: 0,
      isDrsZone: false,
      isPitOpenZone: isSampleInPitOpenZone(point),
    });
  }

  // Compute signed curvature, 3D slope gradient + circuit-specific DRS zones
  const rawSlopes = new Float32Array(SAMPLE_COUNT);
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const prev1 = samples[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next1 = samples[(i + 1) % SAMPLE_COUNT];
    const dx = next1.point.x - prev1.point.x;
    const dz = next1.point.z - prev1.point.z;
    const horizDist = Math.max(0.1, Math.hypot(dx, dz));
    const dy = next1.point.y - prev1.point.y;
    rawSlopes[i] = THREE.MathUtils.clamp(Math.atan2(dy, horizDist), -0.32, 0.32);

    const prev = samples[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next = samples[(i + 2) % SAMPLE_COUNT];
    const crossY =
      prev.tangent.z * next.tangent.x - prev.tangent.x * next.tangent.z;
    const ds = (4 / SAMPLE_COUNT) * totalLength;
    samples[i].curvature = crossY / ds;

    const t = samples[i].t;
    samples[i].isDrsZone = circuit.drsZones.some(([a, b]) => t >= a && t <= b);
  }

  // Smooth slope angle (moving average radius 2) and compute vertical curvature d(slope)/ds
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) {
      sum += rawSlopes[(i + k + SAMPLE_COUNT) % SAMPLE_COUNT];
    }
    samples[i].slopeAngle = sum / 5;
  }
  const slopeDs = (4 / SAMPLE_COUNT) * totalLength;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const prev = samples[(i - 2 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const next = samples[(i + 2) % SAMPLE_COUNT];
    samples[i].verticalCurvature = (next.slopeAngle - prev.slopeAngle) / Math.max(0.5, slopeDs);
  }

  // Pit Lane World Layout (generously wide, zero clipping at entry/exit)
  const pitCenterX = pitSide * (trackHalfWidth + 11.4);
  const pitHalfWidth = 4.3; // 8.6m wide lane
  const pitWallX = pitSide * (trackHalfWidth + 4.35);
  const outerWallX = pitSide * (trackHalfWidth + 15.8);
  const pitLane: PitLaneInfo = {
    pitSide,
    pitCenterX,
    pitHalfWidth,
    pitWallX,
    outerWallX,
    entryZStart: -124,
    limiterZStart: -60,
    limiterZEnd: 70,
    exitZEnd: 122,
    playerBoxZ: 16,
    aiBoxZOffsets: [-44, -30, -16, -2, 30, 44, 56],
  };

  // =========================================================================
  // 1. EXPANSIVE BASE TERRAIN (Grassland vs Monaco Coastal Harbor & Concrete)
  // =========================================================================
  const baseTerrainY = Math.min(-0.18, minTrackY - 0.55);
  const terrainGeo = new THREE.PlaneGeometry(3400, 3400, 1, 1);
  terrainGeo.rotateX(-Math.PI / 2);

  let terrainMat: THREE.MeshStandardMaterial;
  if (circuit.isStreetCircuit) {
    // Monaco: Sunlit Mediterranean coastal concrete plaza & deep azure harbor sea
    terrainMat = new THREE.MeshStandardMaterial({
      color: 0x3f4652,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.14,
    });
  } else {
    terrainMat = new THREE.MeshStandardMaterial({
      map: textures.grassMap,
      normalMap: textures.grassNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.1,
    });
  }
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.position.set(-80, baseTerrainY, 0);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);
  disposables.push(terrainGeo, terrainMat);

  // If track has elevation (Spa Eau Rouge +23m, Interlagos, Monaco Casino), add continuous hillside embankments
  if (maxTrackY - minTrackY > 1.5) {
    const skirtMat = circuit.isStreetCircuit
      ? new THREE.MeshStandardMaterial({
          color: 0x5c6370,
          roughness: 0.9,
          metalness: 0.04,
          envMapIntensity: 0.14,
        })
      : new THREE.MeshStandardMaterial({
          map: textures.grassMap,
          roughness: 0.95,
          metalness: 0.0,
          envMapIntensity: 0.1,
        });
    const innerEdge = trackHalfWidth + runoffExtraWidth - 0.5;
    const outerSkirt = innerEdge + 38;
    const leftSkirtGeo = buildElevationEmbankment(
      samples,
      -innerEdge,
      -outerSkirt,
      baseTerrainY,
      true
    );
    const rightSkirtGeo = buildElevationEmbankment(
      samples,
      innerEdge,
      outerSkirt,
      baseTerrainY,
      false
    );
    const leftSkirt = new THREE.Mesh(leftSkirtGeo, skirtMat);
    const rightSkirt = new THREE.Mesh(rightSkirtGeo, skirtMat);
    leftSkirt.receiveShadow = true;
    rightSkirt.receiveShadow = true;
    group.add(leftSkirt, rightSkirt);
    disposables.push(skirtMat, leftSkirtGeo, rightSkirtGeo);
  }

  // =========================================================================
  // 2. TRACKSIDE RUNOFFS (Grass/Gravel on GP Circuits vs Paved Apron in Monaco)
  // =========================================================================
  const vergeMat = circuit.isStreetCircuit
    ? new THREE.MeshStandardMaterial({
        color: 0x454b56,
        roughness: 0.92,
        metalness: 0.02,
        envMapIntensity: 0.12,
      })
    : new THREE.MeshStandardMaterial({
        map: textures.vergeRunoffMap,
        normalMap: textures.grassNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.95,
        metalness: 0.0,
        envMapIntensity: 0.1,
      });

  const leftRunoffGeo = buildRibbonGeometry(
    samples,
    -(trackHalfWidth + 1.1),
    -(trackHalfWidth + runoffExtraWidth),
    -0.02,
    1,
    0.12,
    totalLength,
    pitSide === -1
  );
  const lIdx = leftRunoffGeo.getIndex();
  if (lIdx) {
    const arr = lIdx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    lIdx.needsUpdate = true;
    leftRunoffGeo.computeVertexNormals();
  }
  const rightRunoffGeo = buildRibbonGeometry(
    samples,
    trackHalfWidth + 1.1,
    trackHalfWidth + runoffExtraWidth,
    -0.02,
    1,
    0.12,
    totalLength,
    pitSide === 1
  );
  const leftRunoff = new THREE.Mesh(leftRunoffGeo, vergeMat);
  const rightRunoff = new THREE.Mesh(rightRunoffGeo, vergeMat);
  leftRunoff.receiveShadow = true;
  rightRunoff.receiveShadow = true;
  group.add(leftRunoff, rightRunoff);
  disposables.push(vergeMat, leftRunoffGeo, rightRunoffGeo);

  // =========================================================================
  // 3. CIRCUIT-SPECIFIC FIA RUMBLE CURBS (e.g. Interlagos Green/Yellow/White)
  // =========================================================================
  const customCurbTex = createCustomCurbTexture(circuit.curbColors, textures.maxAniso);
  const curbMat = new THREE.MeshStandardMaterial({
    map: customCurbTex,
    normalMap: textures.curbNormal,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughness: 0.72,
    metalness: 0.02,
    envMapIntensity: 0.12,
  });
  const leftCurbGeo = buildRibbonGeometry(
    samples,
    -(trackHalfWidth + 1.45),
    -(trackHalfWidth - 0.1),
    0.025,
    1,
    0.22,
    totalLength,
    pitSide === -1
  );
  const rightCurbGeo = buildRibbonGeometry(
    samples,
    trackHalfWidth - 0.1,
    trackHalfWidth + 1.45,
    0.025,
    1,
    0.22,
    totalLength,
    pitSide === 1
  );
  const leftCurb = new THREE.Mesh(leftCurbGeo, curbMat);
  const rightCurb = new THREE.Mesh(rightCurbGeo, curbMat);
  leftCurb.receiveShadow = true;
  rightCurb.receiveShadow = true;
  group.add(leftCurb, rightCurb);
  disposables.push(customCurbTex, curbMat, leftCurbGeo, rightCurbGeo);

  // =========================================================================
  // 4. NEXT-GEN PBR RACING ASPHALT (Dry Matte Fine-Grain + Dark Wet Puddle Roughness)
  // =========================================================================
  const rainLightVecs: THREE.Vector4[] = Array.from(
    { length: 8 },
    () => new THREE.Vector4(0, -999, 0, 0)
  );
  const floodlightVecs: THREE.Vector4[] = Array.from(
    { length: 4 },
    () => new THREE.Vector4(0, -999, 0, 0)
  );
  const asphaltShaderUniforms = {
    uReflectionMap: { value: null as THREE.Texture | null },
    uReflectionStrength: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uWetness: { value: 0.0 },
    uTime: { value: 0.0 },
    uPuddleMap: { value: textures.asphaltPuddleMap },
    uRainLights: { value: rainLightVecs },
    uFloodlights: { value: floodlightVecs },
  };

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.26,
    vertexColors: true,
  });

  // Extend MeshStandardMaterial via onBeforeCompile to preserve full PBR lighting,
  // PCFSoftShadowMap, FogExp2, and PMREM reflections:
  // - Razor-sharp analytical FIA white track-limit lines + smooth continuous dark rubber racing grooves
  // - Wet asphalt shifts cleanly from #232529 dry to #171a1f wet slate (never white blotches)
  // - Organic puddles modulate roughness smoothly between 0.55 (damp) and 0.22 (wet sheen) — ZERO spotted holes
  asphaltMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = asphaltShaderUniforms.uWetness;
    shader.uniforms.uTime = asphaltShaderUniforms.uTime;
    shader.uniforms.uPuddleMap = asphaltShaderUniforms.uPuddleMap;
    shader.uniforms.uRainLights = asphaltShaderUniforms.uRainLights;
    shader.uniforms.uFloodlights = asphaltShaderUniforms.uFloodlights;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aRoadAcross;
        varying vec3 vAsphaltWorldPos;
        varying float vRoadAcross;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vAsphaltWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vRoadAcross = aRoadAcross;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWetness;
        uniform float uTime;
        uniform sampler2D uPuddleMap;
        uniform vec4 uRainLights[8];
        uniform vec4 uFloodlights[4];
        varying vec3 vAsphaltWorldPos;
        varying float vRoadAcross;

        float puddleRipple(vec2 wp, float t) {
          vec2 cell = floor(wp * 0.72);
          vec2 f = fract(wp * 0.72) - 0.5;
          float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
          float phase = fract(t * (1.2 + h * 0.65) + h * 6.283);
          float r = length(f);
          return sin((r - phase * 0.48) * 32.0) * exp(-r * 6.8) * (1.0 - phase);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Smooth, continuous longitudinal dark rubber tire-mark grooves along dual racing wheel tracks
        float gL1 = exp(-pow((vRoadAcross - 0.30) / 0.044, 2.0));
        float gR1 = exp(-pow((vRoadAcross - 0.43) / 0.044, 2.0));
        float gL2 = exp(-pow((vRoadAcross - 0.57) / 0.044, 2.0));
        float gR2 = exp(-pow((vRoadAcross - 0.70) / 0.044, 2.0));
        float centerLane = exp(-pow((vRoadAcross - 0.50) / 0.25, 2.0)) * 0.22;
        float rubberGroove = clamp((gL1 + gR1 + gL2 + gR2) * 0.58 + centerLane, 0.0, 1.0);
        diffuseColor.rgb *= (1.0 - rubberGroove * 0.34);

        // Off-line rubber marbles & dust specks near track edges
        float marblesBand = smoothstep(0.14, 0.04, vRoadAcross) + smoothstep(0.86, 0.96, vRoadAcross);
        float marbleHash = fract(sin(dot(floor(vAsphaltWorldPos.xz * 7.5), vec2(127.1, 311.7))) * 43758.5453);
        float isMarble = step(0.84, marbleHash) * clamp(marblesBand, 0.0, 1.0);
        diffuseColor.rgb *= (1.0 - marblesBand * 0.09 - isMarble * 0.22);

        // Crisp continuous FIA white painted track-limit lines on left & right edges
        float leftLine = smoothstep(0.011, 0.014, vRoadAcross) * (1.0 - smoothstep(0.028, 0.031, vRoadAcross));
        float rightLine = smoothstep(0.969, 0.972, vRoadAcross) * (1.0 - smoothstep(0.986, 0.989, vRoadAcross));
        float isPaintLine = clamp(leftLine + rightLine, 0.0, 1.0);
        vec3 dryPaintCol = vec3(0.70, 0.73, 0.77);
        diffuseColor.rgb = mix(diffuseColor.rgb, dryPaintCol, isPaintLine * 0.92);

        float vPuddleMask = 0.0;
        if (uWetness > 0.01) {
          // Broad, ultra-smooth organic puddles in world-space XZ (zero spotted/leopard-print holes)
          vec2 wp1 = vAsphaltWorldPos.xz * 0.013;
          mat2 rotP = mat2(0.819, -0.574, 0.574, 0.819);
          vec2 wp2 = (rotP * vAsphaltWorldPos.xz) * 0.029 + vec2(0.37, 0.71);
          float pBase = texture2D(uPuddleMap, wp1).r;
          float pDetail = texture2D(uPuddleMap, wp2).r;
          float organicField = pBase * 0.72 + pDetail * 0.28;
          vPuddleMask = smoothstep(0.24, 0.80, organicField) * uWetness;

          // Balanced wet slate-charcoal asphalt (rich dark contrast with gleaming puddles — NEVER pure black or chalky white!)
          vec3 wetBaseCol = vec3(0.032, 0.038, 0.047);
          vec3 puddleDarkCol = vec3(0.016, 0.021, 0.028);
          vec3 wetTarmacCol = mix(diffuseColor.rgb * 0.52, wetBaseCol, 0.48);
          wetTarmacCol = mix(wetTarmacCol, puddleDarkCol, vPuddleMask * 0.58);
          vec3 wetPaintCol = diffuseColor.rgb * 0.86;
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(wetTarmacCol, wetPaintCol, isPaintLine), uWetness);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Slightly smoother sheen along rubbered racing grooves even on dry tarmac
        roughnessFactor = max(0.68, roughnessFactor - rubberGroove * 0.11);
        if (uWetness > 0.01) {
          // Damp asphalt (0.42) vs gleaming mirror-like standing puddles (0.08) for crisp F1 24 rain reflections
          float dampRough = mix(roughnessFactor, 0.42, uWetness);
          roughnessFactor = mix(dampRough, 0.08, vPuddleMask);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uWetness > 0.01 && vPuddleMask > 0.02) {
          // Gently soften stone micro-bump inside standing water & add subtle animated rain ripples
          vec3 flatN = normalize(vNormal);
          float rip = puddleRipple(vAsphaltWorldPos.xz, uTime) * 0.036 * vPuddleMask;
          vec3 puddleN = normalize(flatN + vec3(rip, 0.0, -rip));
          normal = normalize(mix(normal, puddleN, vPuddleMask * 0.68));
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 viewDirW = normalize(cameraPosition - vAsphaltWorldPos);
        vec2 viewXZ = normalize(viewDirW.xz + vec2(0.0001));

        // Soft warm-white overhead stadium floodlight pools & elongated wet-asphalt reflection streaks
        vec3 floodSpecAccum = vec3(0.0);
        vec3 floodDiffAccum = vec3(0.0);
        for (int j = 0; j < 4; j++) {
          vec4 fl = uFloodlights[j];
          if (fl.y < -50.0 || fl.w <= 0.04) continue;
          vec2 fd = vAsphaltWorldPos.xz - fl.xz;
          float fDistSq = dot(fd, fd);
          if (fDistSq < 1800.0) {
            float pool = exp(-fDistSq * 0.0024);
            floodDiffAccum += vec3(1.0, 0.94, 0.82) * pool * fl.w * 0.048;

            if (uWetness > 0.01) {
              float fProj = dot(fd, viewXZ);
              float fAlong = abs(fProj);
              float fAcross = length(fd - viewXZ * fProj);
              float fStreak = exp(-fAcross * 0.24) * exp(-fAlong * 0.055);
              floodSpecAccum += vec3(1.0, 0.95, 0.85) * fStreak * fl.w;
            }
          }
        }
        reflectedLight.directDiffuse += floodDiffAccum;
        // Balanced grazing-angle Fresnel wet tarmac sheen reflecting overcast silver sky (crisp & glossy, never white!)
        float fresnelGrazing = pow(1.0 - max(dot(normal, viewDirW), 0.0), 4.2);
        reflectedLight.indirectSpecular += vec3(0.044, 0.054, 0.068) * fresnelGrazing * (0.28 + 0.72 * uWetness) * (0.55 + 0.45 * vPuddleMask);
        if (uWetness > 0.01) {
          reflectedLight.directSpecular += min(floodSpecAccum, vec3(0.32)) * uWetness * (0.14 + 0.24 * vPuddleMask);

          vec3 tailAccum = vec3(0.0);
          for (int i = 0; i < 8; i++) {
            vec4 lp = uRainLights[i];
            if (lp.y < -50.0 || lp.w <= 0.05) continue;
            vec3 d = vAsphaltWorldPos - lp.xyz;
            float distSq = dot(d.xz, d.xz);
            if (distSq < 150.0) {
              float proj = dot(d.xz, viewXZ);
              float along = abs(proj);
              float across = length(d.xz - viewXZ * proj);
              float streak = exp(-across * 1.65) * exp(-along * 0.24) * exp(-abs(d.y) * 1.8);
              tailAccum += vec3(0.85, 0.04, 0.03) * streak * lp.w;
            }
          }
          reflectedLight.directSpecular += tailAccum * uWetness * (0.28 + 0.72 * vPuddleMask);
        }`
      );
  };

  // High-frequency metric micro-grain tiling (0.34 tiles/meter -> ~2.94m x 2.94m per 1024px tile!)
  const asphaltGeo = buildAsphaltRibbonGeometry(
    samples,
    trackHalfWidth,
    0.34,
    totalLength
  );
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);
  disposables.push(asphaltGeo, asphaltMat);

  // =========================================================================
  // 4b. FIA CONCRETE / ARMCO WALLS & CATCH FENCING (with clean Pit Opening!)
  // =========================================================================
  const buildVerticalRibbon = (
    lateralOffset: number,
    yBottomOffset: number,
    yTopOffset: number,
    faceInwardSign: number,
    uPerMeter: number,
    vRepeat: number,
    skipPitOpen: boolean
  ): THREE.BufferGeometry => {
    const num = samples.length;
    const positions = new Float32Array((num + 1) * 2 * 3);
    const normals = new Float32Array((num + 1) * 2 * 3);
    const uvs = new Float32Array((num + 1) * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i <= num; i++) {
      const s = samples[i % num];
      const dist = (i / num) * totalLength;
      // Right-hand rule along +Z puts +X (faceInwardSign < 0) on the LEFT of screen & -X (faceInwardSign > 0) on the RIGHT!
      // Flip U on faceInwardSign > 0 so sponsor logos read cleanly left-to-right on BOTH walls!
      const u = (faceInwardSign < 0 ? dist : totalLength - dist) * uPerMeter;
      const wx = s.point.x + s.right.x * lateralOffset;
      const wz = s.point.z + s.right.z * lateralOffset;
      const nx = s.right.x * faceInwardSign;
      const nz = s.right.z * faceInwardSign;

      const base = i * 2;
      positions[base * 3] = wx;
      positions[base * 3 + 1] = s.point.y + yBottomOffset;
      positions[base * 3 + 2] = wz;
      positions[(base + 1) * 3] = wx;
      positions[(base + 1) * 3 + 1] = s.point.y + yTopOffset;
      positions[(base + 1) * 3 + 2] = wz;

      normals[base * 3] = nx;
      normals[base * 3 + 1] = 0;
      normals[base * 3 + 2] = nz;
      normals[(base + 1) * 3] = nx;
      normals[(base + 1) * 3 + 1] = 0;
      normals[(base + 1) * 3 + 2] = nz;

      uvs[base * 2] = u;
      uvs[base * 2 + 1] = 0;
      uvs[(base + 1) * 2] = u;
      uvs[(base + 1) * 2 + 1] = vRepeat;

      if (i < num) {
        const sNext = samples[(i + 1) % num];
        if (skipPitOpen && (s.isPitOpenZone || sNext.isPitOpenZone)) {
          continue;
        }
        const a = base;
        const b = base + 1;
        const c = base + 2;
        const d = base + 3;
        if (faceInwardSign > 0) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  };

  // Tight close Armco walls on Monaco; generous FIA walls on GP circuits
  const wallOffset = circuit.isStreetCircuit
    ? trackHalfWidth + 1.65
    : trackHalfWidth + 4.35;

  const wallMat = circuit.isStreetCircuit
    ? new THREE.MeshStandardMaterial({
        color: 0xa4adb9, // galvanized metallic Monaco Armco guardrails
        roughness: 0.48,
        metalness: 0.58,
        envMapIntensity: 0.3,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        map: textures.wallMap,
        roughness: 0.78,
        metalness: 0.06,
        side: THREE.DoubleSide,
      });

  const leftWallGeo = buildVerticalRibbon(
    -wallOffset,
    -0.06,
    1.22,
    1,
    0.11,
    1,
    pitSide === -1
  );
  const rightWallGeo = buildVerticalRibbon(
    wallOffset,
    -0.06,
    1.22,
    -1,
    0.11,
    1,
    pitSide === 1
  );
  const leftWall = new THREE.Mesh(leftWallGeo, wallMat);
  const rightWall = new THREE.Mesh(rightWallGeo, wallMat);
  leftWall.receiveShadow = true;
  rightWall.receiveShadow = true;
  group.add(leftWall, rightWall);
  disposables.push(wallMat, leftWallGeo, rightWallGeo);

  const fenceMat = new THREE.MeshStandardMaterial({
    map: textures.catchFenceMap,
    transparent: true,
    alphaTest: 0.16,
    roughness: 0.45,
    metalness: 0.65,
    side: THREE.DoubleSide,
  });
  const leftFenceGeo = buildVerticalRibbon(
    -(wallOffset + 0.12),
    1.2,
    4.6,
    1,
    0.45,
    2.2,
    pitSide === -1
  );
  const rightFenceGeo = buildVerticalRibbon(
    wallOffset + 0.12,
    1.2,
    4.6,
    -1,
    0.45,
    2.2,
    pitSide === 1
  );
  const leftFence = new THREE.Mesh(leftFenceGeo, fenceMat);
  const rightFence = new THREE.Mesh(rightFenceGeo, fenceMat);
  group.add(leftFence, rightFence);
  disposables.push(fenceMat, leftFenceGeo, rightFenceGeo);

  // =========================================================================
  // 5. WIDE PARALLEL PIT LANE, ENTRY/EXIT FUNNELS, PIT WALL, GARAGES & PIT BOX
  // =========================================================================
  const pitGroup = new THREE.Group();

  // Wide Pit Apron Asphalt covering Pit Entry Funnel (-126..-60), Pit Lane (-60..+70), Pit Exit (+70..+124)
  const pitApronMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltMap,
    normalMap: textures.asphaltNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.91,
    metalness: 0.0,
    envMapIntensity: 0.14,
    color: 0xd4dae2,
  });

  // Main Pit Complex Apron slab seamlessly joining track edge to garage line
  const apronInnerX = pitSide * (trackHalfWidth - 0.1);
  const apronOuterX = pitSide * (trackHalfWidth + 16.4);
  const apronWidth = Math.abs(apronOuterX - apronInnerX);
  const apronMidX = (apronInnerX + apronOuterX) * 0.5;
  const apronGeo = new THREE.PlaneGeometry(apronWidth, 250);
  apronGeo.rotateX(-Math.PI / 2);
  // Tile pit apron UVs at the exact same fine micro-aggregate scale as main tarmac
  const apronUv = apronGeo.attributes.uv;
  for (let i = 0; i < apronUv.count; i++) {
    apronUv.setXY(i, apronUv.getX(i) * apronWidth * 0.34, apronUv.getY(i) * 250 * 0.34);
  }
  apronUv.needsUpdate = true;
  const apronMesh = new THREE.Mesh(apronGeo, pitApronMat);
  apronMesh.position.set(apronMidX, -0.008, -1);
  apronMesh.receiveShadow = true;
  pitGroup.add(apronMesh);
  disposables.push(pitApronMat, apronGeo);

  // Crisp White Pit Lane Markings: Speed Limit Line (80), Exit Line, Lane Borders
  const paintLineMat = new THREE.MeshBasicMaterial({
    color: 0xe6ecf5,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const limitLineGeo = new THREE.PlaneGeometry(pitHalfWidth * 2.0, 0.55);
  limitLineGeo.rotateX(-Math.PI / 2);
  const entryLimitLine = new THREE.Mesh(limitLineGeo, paintLineMat);
  entryLimitLine.position.set(pitCenterX, 0.02, pitLane.limiterZStart);
  const exitLimitLine = new THREE.Mesh(limitLineGeo, paintLineMat);
  exitLimitLine.position.set(pitCenterX, 0.02, pitLane.limiterZEnd);

  // Longitudinal fast-lane / working-lane divider stripe
  const laneDividerGeo = new THREE.PlaneGeometry(0.18, 134);
  laneDividerGeo.rotateX(-Math.PI / 2);
  const laneDivider = new THREE.Mesh(laneDividerGeo, paintLineMat);
  laneDivider.position.set(pitCenterX + pitSide * 1.9, 0.02, 5);

  pitGroup.add(entryLimitLine, exitLimitLine, laneDivider);
  disposables.push(paintLineMat, limitLineGeo, laneDividerGeo);

  // Pit Entry Speed-Limit "80" Signboard & Flexible Orange/White Bollards
  const bollardGeo = new THREE.CylinderGeometry(0.13, 0.16, 0.95, 10);
  const bollardMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: new THREE.Color(0x9a3412),
    emissiveIntensity: 0.45,
    roughness: 0.45,
  });
  for (let b = 0; b < 4; b++) {
    const bollard = new THREE.Mesh(bollardGeo, bollardMat);
    bollard.position.set(
      pitWallX,
      0.47,
      pitLane.limiterZStart - 8 + b * 2.1
    );
    pitGroup.add(bollard);
  }
  disposables.push(bollardGeo, bollardMat);

  // Concrete FIA Pit Wall separating main straight & pit lane (strictly between z = -58 .. +68 so entry/exit stay wide open!)
  const pitWallLen = 126;
  const pitWallGeo = new THREE.BoxGeometry(0.62, 1.15, pitWallLen);
  const pitWallMat = new THREE.MeshStandardMaterial({
    map: textures.wallMap,
    roughness: 0.78,
    metalness: 0.08,
  });
  const pitWallMesh = new THREE.Mesh(pitWallGeo, pitWallMat);
  pitWallMesh.position.set(pitWallX, 0.57, 5);
  pitWallMesh.castShadow = true;
  pitWallMesh.receiveShadow = true;
  pitGroup.add(pitWallMesh);

  // Pit Wall Command Gantry / Engineer Desk Canopy along middle of pit wall
  const deskRoofGeo = new THREE.BoxGeometry(1.9, 0.14, 24);
  const deskMat = new THREE.MeshStandardMaterial({
    color: 0x1e2530,
    roughness: 0.45,
    metalness: 0.65,
  });
  const deskRoof = new THREE.Mesh(deskRoofGeo, deskMat);
  deskRoof.position.set(pitWallX, 2.75, 12);
  pitGroup.add(deskRoof);
  disposables.push(pitWallGeo, pitWallMat, deskRoofGeo, deskMat);

  // Row of 8 F1 Team Pit Garages along Outer Pit Lane Edge
  const garageX = pitSide * (trackHalfWidth + 19.6);
  const garageBodyMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.72,
    metalness: 0.18,
  });
  const garageRoofMat = new THREE.MeshStandardMaterial({
    color: 0x3b4352,
    roughness: 0.58,
    metalness: 0.32,
  });
  const garageBayMat = new THREE.MeshStandardMaterial({
    color: 0x0d1016,
    roughness: 0.9,
  });

  const mainBuildingGeo = new THREE.BoxGeometry(7.2, 5.4, 128);
  const mainBuilding = new THREE.Mesh(mainBuildingGeo, garageBodyMat);
  mainBuilding.position.set(garageX, 2.7, 5);
  mainBuilding.castShadow = true;
  mainBuilding.receiveShadow = true;
  pitGroup.add(mainBuilding);

  // Cantilevered Pit Building Roof overhanging garage bays
  const overhangGeo = new THREE.BoxGeometry(10.8, 0.45, 130);
  const overhang = new THREE.Mesh(overhangGeo, garageRoofMat);
  overhang.position.set(garageX - pitSide * 1.6, 5.55, 5);
  overhang.castShadow = true;
  pitGroup.add(overhang);

  const bayOpeningGeo = new THREE.PlaneGeometry(8.8, 3.1);
  const fasciaStripGeo = new THREE.BoxGeometry(0.18, 0.85, 11.5);
  const pitZSlots = [-44, -30, -16, -2, 16, 30, 44, 56];

  TEAM_LIVERIES.forEach((team, idx) => {
    const zSlot = pitZSlots[idx % pitZSlots.length];
    const isPlayerBay = team.id === 'player';
    const bayZ = isPlayerBay ? pitLane.playerBoxZ : zSlot;

    const bayDoor = new THREE.Mesh(bayOpeningGeo, garageBayMat);
    bayDoor.position.set(garageX - pitSide * 3.63, 1.65, bayZ);
    bayDoor.rotation.y = pitSide > 0 ? -Math.PI / 2 : Math.PI / 2;
    pitGroup.add(bayDoor);

    const teamAccentMat = new THREE.MeshStandardMaterial({
      color: team.primary,
      emissive: isPlayerBay ? new THREE.Color(0x0ea5e9) : new THREE.Color(0x000000),
      emissiveIntensity: isPlayerBay ? 0.45 : 0.0,
      roughness: 0.42,
    });
    const fascia = new THREE.Mesh(fasciaStripGeo, teamAccentMat);
    fascia.position.set(garageX - pitSide * 3.66, 4.15, bayZ);
    pitGroup.add(fascia);
    disposables.push(teamAccentMat);
  });
  disposables.push(
    garageBodyMat,
    garageRoofMat,
    garageBayMat,
    mainBuildingGeo,
    overhangGeo,
    bayOpeningGeo,
    fasciaStripGeo
  );

  // Highlighted Player Pit Box (White painted L-box + Animated Glowing Emerald Pad)
  const pitBoxPadGeo = new THREE.PlaneGeometry(4.4, 7.6);
  pitBoxPadGeo.rotateX(-Math.PI / 2);
  const pitBoxGlowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 0.35 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uGlow;
      varying vec2 vUv;
      void main() {
        float edgeX = min(vUv.x, 1.0 - vUv.x);
        float edgeY = min(vUv.y, 1.0 - vUv.y);
        float border = 1.0 - smoothstep(0.04, 0.09, min(edgeX, edgeY));
        float pulse = 0.72 + 0.28 * sin(uTime * 5.0);
        float fill = 0.16 * uGlow * pulse;
        float alpha = clamp(border * (0.45 + 0.55 * uGlow * pulse) + fill, 0.0, 0.92);
        vec3 col = mix(vec3(0.06, 0.85, 0.48), vec3(0.42, 1.0, 0.72), border);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const pitBoxPad = new THREE.Mesh(pitBoxPadGeo, pitBoxGlowMat);
  pitBoxPad.position.set(pitCenterX, 0.035, pitLane.playerBoxZ);
  pitGroup.add(pitBoxPad);
  disposables.push(pitBoxPadGeo, pitBoxGlowMat);

  // =========================================================================
  // 5b. DYNAMIC ANIMATED GLOWING GREEN PIT-ENTRY GUIDE LINE
  // =========================================================================
  const guidePoints: THREE.Vector3[] = [];
  // Trace ~90m back along the actual circuit before z = -120 so the line guides smoothly from the final corner!
  const entrySample = samples.reduce((best, s) =>
    Math.hypot(s.point.x, s.point.z - -124) < Math.hypot(best.point.x, best.point.z - -124)
      ? s
      : best
  );
  const entryIdx = Math.round(entrySample.t * SAMPLE_COUNT) % SAMPLE_COUNT;
  for (let stepBack = 28; stepBack >= 2; stepBack -= 4) {
    const s = samples[(entryIdx - stepBack + SAMPLE_COUNT) % SAMPLE_COUNT];
    const blendLat = pitSide * (trackHalfWidth * 0.45 * (1 - stepBack / 28));
    guidePoints.push(
      new THREE.Vector3(
        s.point.x + s.right.x * blendLat,
        s.point.y,
        s.point.z + s.right.z * blendLat
      )
    );
  }
  guidePoints.push(new THREE.Vector3(pitSide * (trackHalfWidth * 0.65), 0, -112));
  guidePoints.push(new THREE.Vector3(pitSide * (trackHalfWidth + 4.5), 0, -90));
  guidePoints.push(new THREE.Vector3(pitCenterX, 0, -64));
  guidePoints.push(new THREE.Vector3(pitCenterX, 0, -24));
  guidePoints.push(new THREE.Vector3(pitCenterX, 0, pitLane.playerBoxZ));

  const guideGeo = buildOpenCurveRibbon(guidePoints, 0.85, 84);
  const guideMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        if (uOpacity <= 0.01) discard;
        float cx = abs(vUv.x - 0.5) * 2.0; // 0 at center, 1 at edge
        float chevronV = fract(vUv.y * 0.85 - uTime * 2.4 + cx * 0.35);
        float arrow = smoothstep(0.18, 0.32, chevronV) * (1.0 - smoothstep(0.62, 0.78, chevronV));
        float rail = smoothstep(0.75, 0.96, cx) * 0.35;
        float centerFade = 1.0 - smoothstep(0.68, 1.0, cx);
        float pattern = clamp(arrow * centerFade + rail, 0.0, 1.0);
        vec3 col = mix(vec3(0.05, 0.82, 0.42), vec3(0.55, 1.0, 0.72), arrow);
        gl_FragColor = vec4(col, pattern * uOpacity * 0.88);
      }
    `,
  });
  const guideMesh = new THREE.Mesh(guideGeo, guideMat);
  guideMesh.visible = false;
  pitGroup.add(guideMesh);
  disposables.push(guideGeo, guideMat);

  group.add(pitGroup);

  // =========================================================================
  // 6. START/FINISH LINE CHECKERED STRIP, GRID BOXES & 5-LIGHT GANTRY
  // =========================================================================
  const startSample = samples[0];
  const startGroup = new THREE.Group();
  startGroup.position.set(startSample.point.x, startSample.point.y, startSample.point.z);
  startGroup.rotation.y = Math.atan2(startSample.tangent.x, startSample.tangent.z);

  const checkCanvas = document.createElement('canvas');
  checkCanvas.width = 256;
  checkCanvas.height = 64;
  const cCtx = checkCanvas.getContext('2d')!;
  const sq = 16;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 16; x++) {
      cCtx.fillStyle = (x + y) % 2 === 0 ? '#e6ecf5' : '#111827';
      cCtx.fillRect(x * sq, y * sq, sq, sq);
    }
  }
  const checkTex = new THREE.CanvasTexture(checkCanvas);
  checkTex.colorSpace = THREE.SRGBColorSpace;
  const checkMat = new THREE.MeshStandardMaterial({
    map: checkTex,
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const checkGeo = new THREE.PlaneGeometry(trackHalfWidth * 1.9, 2.2);
  checkGeo.rotateX(-Math.PI / 2);
  const checkMesh = new THREE.Mesh(checkGeo, checkMat);
  checkMesh.position.set(0, 0.02, 0);
  checkMesh.receiveShadow = true;
  startGroup.add(checkMesh);
  disposables.push(checkTex, checkMat, checkGeo);

  const gridLineMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const gridBarGeo = new THREE.PlaneGeometry(2.4, 0.18);
  gridBarGeo.rotateX(-Math.PI / 2);
  const gridLaneOffset = Math.min(3.1, trackHalfWidth * 0.42);
  for (let i = 0; i < 8; i++) {
    const lane = i % 2 === 0 ? -gridLaneOffset : gridLaneOffset;
    const zBack = -(8 + i * 7.5);
    const bar = new THREE.Mesh(gridBarGeo, gridLineMat);
    bar.position.set(lane, 0.02, zBack);
    startGroup.add(bar);
  }
  disposables.push(gridLineMat, gridBarGeo);

  const gantrySteelMat = new THREE.MeshStandardMaterial({
    color: 0x1e222b,
    metalness: 0.75,
    roughness: 0.36,
  });
  const gantryBannerMat = new THREE.MeshStandardMaterial({
    map: textures.bannerMap,
    roughness: 0.58,
    metalness: 0.1,
  });
  const pillarGeo = new THREE.BoxGeometry(0.95, 7.6, 0.95);
  const beamGeo = new THREE.BoxGeometry(trackHalfWidth * 2 + 5.2, 1.85, 1.05);
  const bannerFaceGeo = new THREE.PlaneGeometry(trackHalfWidth * 2 + 2.0, 1.65);

  const leftPillar = new THREE.Mesh(pillarGeo, gantrySteelMat);
  leftPillar.position.set(-(trackHalfWidth + 2.3), 3.8, 0);
  leftPillar.castShadow = true;
  const rightPillar = new THREE.Mesh(pillarGeo, gantrySteelMat);
  rightPillar.position.set(trackHalfWidth + 2.3, 3.8, 0);
  rightPillar.castShadow = true;
  const beam = new THREE.Mesh(beamGeo, gantrySteelMat);
  beam.position.set(0, 7.1, 0);
  beam.castShadow = true;

  const frontBanner = new THREE.Mesh(bannerFaceGeo, gantryBannerMat);
  frontBanner.position.set(0, 7.1, -0.56);
  frontBanner.rotation.y = Math.PI;
  const backBanner = new THREE.Mesh(bannerFaceGeo, gantryBannerMat);
  backBanner.position.set(0, 7.1, 0.56);

  startGroup.add(leftPillar, rightPillar, beam, frontBanner, backBanner);
  disposables.push(gantrySteelMat, gantryBannerMat, pillarGeo, beamGeo, bannerFaceGeo);

  const podHousingGeo = new THREE.BoxGeometry(0.72, 1.15, 0.42);
  const bulbGeo = new THREE.CircleGeometry(0.24, 16);
  const startLightMats: THREE.MeshStandardMaterial[] = [];

  for (let i = 0; i < 5; i++) {
    const xPos = (i - 2) * 1.45;
    const housing = new THREE.Mesh(podHousingGeo, gantrySteelMat);
    housing.position.set(xPos, 5.75, -0.15);
    startGroup.add(housing);

    const lightMat = new THREE.MeshStandardMaterial({
      color: 0x260808,
      emissive: new THREE.Color(0xff1414),
      emissiveIntensity: 0.0,
      roughness: 0.2,
      toneMapped: false,
    });
    startLightMats.push(lightMat);
    disposables.push(lightMat);

    for (const dy of [-0.25, 0.25]) {
      const bulb = new THREE.Mesh(bulbGeo, lightMat);
      bulb.position.set(xPos, 5.75 + dy, -0.37);
      bulb.rotation.y = Math.PI;
      startGroup.add(bulb);
    }
  }
  disposables.push(podHousingGeo, bulbGeo);
  group.add(startGroup);

  // Fast projection helper (searches near hintIndex first for O(1) per-car lookup)
  const projectPoint = (pos: THREE.Vector3, hintIndex?: number): TrackProjection => {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < SAMPLE_COUNT) {
      const windowRadius = 48;
      for (let offset = -windowRadius; offset <= windowRadius; offset++) {
        const idx = (hintIndex + offset + SAMPLE_COUNT) % SAMPLE_COUNT;
        const p = samples[idx].point;
        const dx = pos.x - p.x;
        const dz = pos.z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }

    if (hintIndex === undefined || bestDistSq > 6400) {
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        const p = samples[i].point;
        const dx = pos.x - p.x;
        const dz = pos.z - p.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
    }

    const s = samples[bestIdx];
    const relX = pos.x - s.point.x;
    const relZ = pos.z - s.point.z;
    const lateralOffset = relX * s.right.x + relZ * s.right.z;
    const alongDelta = relX * s.tangent.x + relZ * s.tangent.z;
    let distAlong = (bestIdx / SAMPLE_COUNT) * totalLength + alongDelta;
    distAlong = ((distAlong % totalLength) + totalLength) % totalLength;

    const interpolatedY = s.point.y + Math.tan(s.slopeAngle) * alongDelta;

    return {
      t: distAlong / totalLength,
      distanceAlong: distAlong,
      lateralOffset,
      point: s.point,
      interpolatedY,
      tangent: s.tangent,
      right: s.right,
      curvature: s.curvature,
      slopeAngle: s.slopeAngle,
      verticalCurvature: s.verticalCurvature,
      isDrsZone: s.isDrsZone,
      isPitOpenZone: s.isPitOpenZone,
      sampleIndex: bestIdx,
    };
  };

  const getSampleAtT = (t: number): TrackSample => {
    const wrapped = ((t % 1) + 1) % 1;
    const idx = Math.floor(wrapped * SAMPLE_COUNT) % SAMPLE_COUNT;
    return samples[idx];
  };

  const getSampleAtDistance = (dist: number): TrackSample => {
    return getSampleAtT(dist / totalLength);
  };

  const isNearPitZone = (x: number, z: number, margin = 4): boolean => {
    if (z < pitLane.entryZStart - margin || z > pitLane.exitZEnd + margin) {
      return false;
    }
    const minX = Math.min(0, pitSide * (trackHalfWidth + 24 + margin));
    const maxX = Math.max(0, pitSide * (trackHalfWidth + 24 + margin));
    return x >= minX && x <= maxX;
  };

  const setPitGuideVisuals = (time: number, guideAlpha: number, boxGlow: number) => {
    guideMat.uniforms.uTime.value = time;
    guideMat.uniforms.uOpacity.value = guideAlpha;
    guideMesh.visible = guideAlpha > 0.02;

    pitBoxGlowMat.uniforms.uTime.value = time;
    pitBoxGlowMat.uniforms.uGlow.value = boxGlow;
  };

  // ---------------------------------------------------------------------------
  // PAINTED GREEN FIA RUNOFF PADS OUTSIDE KEY CORNERS (Non-street circuits)
  // ---------------------------------------------------------------------------
  if (!circuit.isStreetCircuit) {
    const padPositions: number[] = [];
    const padNormals: number[] = [];
    const padIndices: number[] = [];
    const greenPadMat = new THREE.MeshStandardMaterial({
      color: 0x1d6f42,
      roughness: 0.86,
      metalness: 0.0,
      envMapIntensity: 0.14,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    disposables.push(greenPadMat);

    for (const side of [-1, 1]) {
      let runStart = -1;
      for (let i = 0; i <= SAMPLE_COUNT; i++) {
        const s = samples[i % SAMPLE_COUNT];
        // Paint green runoff pad on the outer edge of corners
        const isOuterCorner =
          !s.isPitOpenZone &&
          Math.abs(s.curvature) > 0.0044 &&
          Math.sign(s.curvature) === -side;

        if (isOuterCorner && runStart === -1) {
          runStart = i;
        } else if ((!isOuterCorner || i === SAMPLE_COUNT) && runStart !== -1) {
          if (i - runStart >= 3) {
            const baseV = padPositions.length / 3;
            const innerLat = side * (trackHalfWidth + 1.08);
            const outerLat = side * (trackHalfWidth + 3.45);
            const segLen = i - runStart;
            for (let k = 0; k <= segLen; k++) {
              const sk = samples[(runStart + k) % SAMPLE_COUNT];
              const p1x = sk.point.x + sk.right.x * innerLat;
              const p1z = sk.point.z + sk.right.z * innerLat;
              const p2x = sk.point.x + sk.right.x * outerLat;
              const p2z = sk.point.z + sk.right.z * outerLat;
              const py = sk.point.y + 0.018;
              padPositions.push(p1x, py, p1z, p2x, py, p2z);
              padNormals.push(0, 1, 0, 0, 1, 0);
              if (k < segLen) {
                const a = baseV + k * 2;
                const b = a + 1;
                const c = a + 2;
                const d = a + 3;
                if (side > 0) {
                  padIndices.push(a, c, b, b, c, d);
                } else {
                  padIndices.push(a, b, c, b, d, c);
                }
              }
            }
          }
          runStart = -1;
        }
      }
    }

    if (padIndices.length > 0) {
      const greenPadGeo = new THREE.BufferGeometry();
      greenPadGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(padPositions, 3)
      );
      greenPadGeo.setAttribute(
        'normal',
        new THREE.Float32BufferAttribute(padNormals, 3)
      );
      greenPadGeo.setIndex(padIndices);
      disposables.push(greenPadGeo);
      const greenPadMesh = new THREE.Mesh(greenPadGeo, greenPadMat);
      greenPadMesh.receiveShadow = true;
      group.add(greenPadMesh);
    }
  }

  // ---------------------------------------------------------------------------
  // 3D DYNAMIC RACING LINE (TRAÇADO IDEAL) + CORNER TARGET SPEEDS
  // ---------------------------------------------------------------------------
  const metersPerSample = totalLength / SAMPLE_COUNT;
  const rawLat = new Float32Array(SAMPLE_COUNT);
  const idealLat = new Float32Array(SAMPLE_COUNT);
  const targetSpeedsMs = new Float32Array(SAMPLE_COUNT);
  const brakeSeverity = new Float32Array(SAMPLE_COUNT);

  const maxLineLat = trackHalfWidth * 0.56;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const s = samples[i];
    const curv = s.curvature;
    // Target speed based on curvature (higher curvature = tighter corner)
    const absCurv = Math.abs(curv);
    if (absCurv < 0.0022) {
      targetSpeedsMs[i] = 94; // full straight speed (~338 km/h)
    } else {
      targetSpeedsMs[i] = Math.max(24, Math.min(92, Math.sqrt(18.5 / (absCurv + 0.0012))));
    }

    // Look slightly ahead to set up outside entry, clip inside apex, flow outside on exit
    const aheadCurv = samples[(i + Math.round(55 / metersPerSample)) % SAMPLE_COUNT].curvature;
    if (Math.abs(curv) > 0.0045) {
      // At apex: hug inside of corner
      rawLat[i] = THREE.MathUtils.clamp(Math.sign(curv) * maxLineLat, -maxLineLat, maxLineLat);
    } else if (Math.abs(aheadCurv) > 0.0065) {
      // Approaching corner: open up to the outside edge
      rawLat[i] = THREE.MathUtils.clamp(-Math.sign(aheadCurv) * maxLineLat * 0.82, -maxLineLat, maxLineLat);
    } else {
      rawLat[i] = 0;
    }
  }

  // Smooth the ideal lateral line with 2 circular Gaussian-like passes so it flows like real F1 telemetry
  const smoothPass = (src: Float32Array, dst: Float32Array, radius: number) => {
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      let sum = 0;
      let wSum = 0;
      for (let k = -radius; k <= radius; k++) {
        const w = 1 - Math.abs(k) / (radius + 1);
        sum += src[(i + k + SAMPLE_COUNT) % SAMPLE_COUNT] * w;
        wSum += w;
      }
      dst[i] = sum / wSum;
    }
  };
  const tempLat = new Float32Array(SAMPLE_COUNT);
  smoothPass(rawLat, tempLat, 10);
  smoothPass(tempLat, idealLat, 8);

  // Compute braking zone severity (0 = Green accel, 0.5 = Yellow/Orange entry, 1.0 = Bright Red braking)
  const lookAheadSamples = Math.max(12, Math.round(125 / metersPerSample));
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    let minAheadSpeed = targetSpeedsMs[i];
    let distToMin = 0;
    for (let stepAhead = 1; stepAhead <= lookAheadSamples; stepAhead++) {
      const idx = (i + stepAhead) % SAMPLE_COUNT;
      if (targetSpeedsMs[idx] < minAheadSpeed) {
        minAheadSpeed = targetSpeedsMs[idx];
        distToMin = stepAhead * metersPerSample;
      }
    }

    // Required deceleration energy if entering this zone at racing pace
    const approachSpeed = Math.min(88, targetSpeedsMs[i]);
    const speedDrop = Math.max(0, approachSpeed - minAheadSpeed);
    const localAbsCurv = Math.abs(samples[i].curvature);

    let sev = 0;
    if (speedDrop > 16 && distToMin > 6 && distToMin < 118) {
      // Heavy braking zone approaching sharp corner
      const prox = 1.0 - Math.abs(distToMin - 46) / 76;
      sev = Math.max(sev, THREE.MathUtils.clamp((speedDrop / 34) * Math.max(0.35, prox), 0, 1));
    }
    if (localAbsCurv > 0.0085) {
      // Mid-apex tight corner: lift/trail-brake yellow-orange
      sev = Math.max(sev, 0.56);
    } else if (localAbsCurv > 0.0048) {
      sev = Math.max(sev, 0.36);
    }
    brakeSeverity[i] = sev;
  }

  // Lightly smooth braking severity transitions for crisp color gradients
  const smoothBrake = new Float32Array(SAMPLE_COUNT);
  smoothPass(brakeSeverity, smoothBrake, 3);

  // Build 3D Racing Line ribbon mesh directly on asphalt
  const rlHalfWidth = 0.62;
  const rlVertCount = (SAMPLE_COUNT + 1) * 2;
  const rlPositions = new Float32Array(rlVertCount * 3);
  const rlUvs = new Float32Array(rlVertCount * 2);
  const rlColors = new Float32Array(rlVertCount * 3);
  const rlBrakeAttr = new Float32Array(rlVertCount);
  const rlIndices: number[] = [];

  const colGreen = new THREE.Color(0x22c55e);
  const colAmber = new THREE.Color(0xf59e0b);
  const colRed = new THREE.Color(0xef4444);
  const tmpCol = new THREE.Color();

  for (let i = 0; i <= SAMPLE_COUNT; i++) {
    const idx = i % SAMPLE_COUNT;
    const s = samples[idx];
    const lat = idealLat[idx];
    const sev = smoothBrake[idx];
    const dist = (i / SAMPLE_COUNT) * totalLength;

    if (sev < 0.45) {
      tmpCol.copy(colGreen).lerp(colAmber, sev / 0.45);
    } else {
      tmpCol.copy(colAmber).lerp(colRed, Math.min(1, (sev - 0.45) / 0.35));
    }

    const cx = s.point.x + s.right.x * lat;
    const cz = s.point.z + s.right.z * lat;
    const cy = s.point.y + 0.036;

    const lx = cx - s.right.x * rlHalfWidth;
    const lz = cz - s.right.z * rlHalfWidth;
    const rx = cx + s.right.x * rlHalfWidth;
    const rz = cz + s.right.z * rlHalfWidth;

    const base = i * 2;
    rlPositions[base * 3] = lx;
    rlPositions[base * 3 + 1] = cy;
    rlPositions[base * 3 + 2] = lz;
    rlPositions[(base + 1) * 3] = rx;
    rlPositions[(base + 1) * 3 + 1] = cy;
    rlPositions[(base + 1) * 3 + 2] = rz;

    rlUvs[base * 2] = 0;
    rlUvs[base * 2 + 1] = dist * 0.14;
    rlUvs[(base + 1) * 2] = 1;
    rlUvs[(base + 1) * 2 + 1] = dist * 0.14;

    for (let v = 0; v < 2; v++) {
      rlColors[(base + v) * 3] = tmpCol.r;
      rlColors[(base + v) * 3 + 1] = tmpCol.g;
      rlColors[(base + v) * 3 + 2] = tmpCol.b;
      rlBrakeAttr[base + v] = sev;
    }

    if (i < SAMPLE_COUNT) {
      const a = base;
      const b = base + 1;
      const c = base + 2;
      const d = base + 3;
      rlIndices.push(a, c, b, b, c, d);
    }
  }

  const racingLineGeo = new THREE.BufferGeometry();
  racingLineGeo.setAttribute('position', new THREE.BufferAttribute(rlPositions, 3));
  racingLineGeo.setAttribute('uv', new THREE.BufferAttribute(rlUvs, 2));
  racingLineGeo.setAttribute('aColor', new THREE.BufferAttribute(rlColors, 3));
  racingLineGeo.setAttribute('aBrake', new THREE.BufferAttribute(rlBrakeAttr, 1));
  racingLineGeo.setIndex(rlIndices);

  const racingLineMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    uniforms: {
      uTime: { value: 0 },
      uOverspeedPulse: { value: 0 },
    },
    vertexShader: `
      attribute vec3 aColor;
      attribute float aBrake;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vBrake;
      void main() {
        vUv = uv;
        vColor = aColor;
        vBrake = aBrake;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uOverspeedPulse;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vBrake;
      void main() {
        float distFromCenter = abs(vUv.x - 0.5) * 2.0;
        // Soft anti-aliased ribbon edges
        float edgeMask = 1.0 - smoothstep(0.62, 1.0, distFromCenter);
        // Subtle animated forward chevron dashes along the racing line
        float chevCoord = fract(vUv.y - uTime * 1.15 - distFromCenter * 0.42);
        float chevBoost = smoothstep(0.55, 0.85, chevCoord) * 0.28;
        // Dynamic pulse on red braking zones when approaching too fast
        float isHeavyBrake = smoothstep(0.58, 0.78, vBrake);
        float pulse = isHeavyBrake * uOverspeedPulse * (0.5 + 0.5 * sin(uTime * 14.0));
        vec3 col = vColor * (0.95 + chevBoost + pulse * 0.45);
        float alpha = edgeMask * (0.54 + chevBoost * 0.45 + pulse * 0.22);
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
      }
    `,
  });
  disposables.push(racingLineGeo, racingLineMat);

  const racingLineMesh = new THREE.Mesh(racingLineGeo, racingLineMat);
  racingLineMesh.renderOrder = 2;
  group.add(racingLineMesh);

  const setRacingLineState = (
    visible: boolean,
    time: number,
    overspeedPulse: number
  ) => {
    racingLineMesh.visible = visible;
    if (visible) {
      racingLineMat.uniforms.uTime.value = time;
      racingLineMat.uniforms.uOverspeedPulse.value = overspeedPulse;
    }
  };

  const getTargetSpeedAtSample = (sampleIndex: number): number => {
    const idx = ((sampleIndex % SAMPLE_COUNT) + SAMPLE_COUNT) % SAMPLE_COUNT;
    return targetSpeedsMs[idx];
  };

  // ---------------------------------------------------------------------------
  // TRACKSIDE 150m / 100m / 50m FIA BRAKING MARKER BOARDS
  // ---------------------------------------------------------------------------
  const boardTex150 = createBrakingBoardTexture(150, textures.maxAniso);
  const boardTex100 = createBrakingBoardTexture(100, textures.maxAniso);
  const boardTex50 = createBrakingBoardTexture(50, textures.maxAniso);
  const boardBackMat = new THREE.MeshStandardMaterial({
    color: 0x1b1e25,
    roughness: 0.75,
    metalness: 0.25,
  });
  const boardPostMat = new THREE.MeshStandardMaterial({
    color: 0x333842,
    roughness: 0.65,
    metalness: 0.45,
  });
  const boardFaceMats: Record<150 | 100 | 50, THREE.MeshStandardMaterial> = {
    150: new THREE.MeshStandardMaterial({
      map: boardTex150,
      roughness: 0.68,
      metalness: 0.04,
      envMapIntensity: 0.12,
    }),
    100: new THREE.MeshStandardMaterial({
      map: boardTex100,
      roughness: 0.68,
      metalness: 0.04,
      envMapIntensity: 0.12,
    }),
    50: new THREE.MeshStandardMaterial({
      map: boardTex50,
      roughness: 0.68,
      metalness: 0.04,
      envMapIntensity: 0.12,
    }),
  };
  const boardPlateGeo = new THREE.BoxGeometry(1.55, 1.15, 0.08);
  const boardPostGeo = new THREE.CylinderGeometry(0.04, 0.045, 1.45, 6);
  disposables.push(
    boardTex150,
    boardTex100,
    boardTex50,
    boardBackMat,
    boardPostMat,
    boardFaceMats[150],
    boardFaceMats[100],
    boardFaceMats[50],
    boardPlateGeo,
    boardPostGeo
  );

  // Detect major braking corner peaks spaced at least 165m apart
  const cornerPeaks: { idx: number; side: number }[] = [];
  const minPeakSampleGap = Math.round(165 / metersPerSample);
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const absC = Math.abs(samples[i].curvature);
    if (absC < 0.0092) continue;
    // Verify local maximum within +-10 samples
    let isPeak = true;
    for (let k = -10; k <= 10; k++) {
      if (k === 0) continue;
      if (Math.abs(samples[(i + k + SAMPLE_COUNT) % SAMPLE_COUNT].curvature) > absC) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    const tooClose = cornerPeaks.some((p) => {
      const diff = Math.min(
        Math.abs(p.idx - i),
        SAMPLE_COUNT - Math.abs(p.idx - i)
      );
      return diff < minPeakSampleGap;
    });
    if (tooClose) continue;
    // Place boards on the outside of the corner approach
    const outsideSign = samples[i].curvature >= 0 ? -1 : 1;
    cornerPeaks.push({ idx: i, side: outsideSign });
  }

  for (const peak of cornerPeaks) {
    const peakDist = (peak.idx / SAMPLE_COUNT) * totalLength;
    for (const distMeters of [150, 100, 50] as const) {
      const boardDist =
        (((peakDist - distMeters) % totalLength) + totalLength) % totalLength;
      const sample = getSampleAtDistance(boardDist);
      // Avoid placing marker boards across pit lane entrance opening
      const boardSide =
        sample.isPitOpenZone && peak.side === pitSide ? -peak.side : peak.side;
      const latOffset =
        boardSide *
        (trackHalfWidth + (circuit.isStreetCircuit ? 1.75 : 3.25));
      const bx = sample.point.x + sample.right.x * latOffset;
      const bz = sample.point.z + sample.right.z * latOffset;
      const by = sample.point.y;

      const boardGroup = new THREE.Group();
      boardGroup.position.set(bx, by, bz);
      // Face squarely toward approaching cars (-sample.tangent)
      boardGroup.rotation.y = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const plateMats = [
        boardBackMat,
        boardBackMat,
        boardBackMat,
        boardBackMat,
        boardFaceMats[distMeters],
        boardBackMat,
      ];
      const plate = new THREE.Mesh(boardPlateGeo, plateMats);
      plate.position.set(0, 1.42, 0);
      plate.castShadow = true;
      boardGroup.add(plate);

      for (const px of [-0.52, 0.52]) {
        const post = new THREE.Mesh(boardPostGeo, boardPostMat);
        post.position.set(px, 0.72, -0.02);
        boardGroup.add(post);
      }

      group.add(boardGroup);
    }
  }

  // Compute aspect-preserving normalized 2D minimap bounds (11..89 inside 100x100 SVG space)
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of samples) {
    if (s.point.x < minX) minX = s.point.x;
    if (s.point.x > maxX) maxX = s.point.x;
    if (s.point.z < minZ) minZ = s.point.z;
    if (s.point.z > maxZ) maxZ = s.point.z;
  }
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const maxSpan = Math.max(spanX, spanZ);
  const pad = 11;
  const usable = 100 - pad * 2;
  const offsetX = pad + (((maxSpan - spanX) * 0.5) / maxSpan) * usable;
  const offsetY = pad + (((maxSpan - spanZ) * 0.5) / maxSpan) * usable;

  const worldToMinimap = (x: number, z: number): MinimapPoint => ({
    x: Number((offsetX + ((maxX - x) / maxSpan) * usable).toFixed(2)),
    y: Number((offsetY + ((maxZ - z) / maxSpan) * usable).toFixed(2)),
  });

  const minimapPath: MinimapPoint[] = [];
  const step = Math.max(1, Math.floor(SAMPLE_COUNT / 128));
  for (let i = 0; i < SAMPLE_COUNT; i += step) {
    const pt = samples[i].point;
    minimapPath.push(worldToMinimap(pt.x, pt.z));
  }
  const minimapStart = worldToMinimap(samples[0].point.x, samples[0].point.z);
  const minimapPitPath: MinimapPoint[] = [
    worldToMinimap(pitSide * trackHalfWidth * 0.4, pitLane.entryZStart),
    worldToMinimap(pitCenterX, pitLane.limiterZStart),
    worldToMinimap(pitCenterX, pitLane.playerBoxZ),
    worldToMinimap(pitCenterX, pitLane.limiterZEnd),
    worldToMinimap(pitSide * trackHalfWidth * 0.4, pitLane.exitZEnd),
  ];

  const setWeather = (
    wetness: number,
    time: number,
    rainLightPositions?: THREE.Vector4[],
    floodlightPositions?: THREE.Vector4[]
  ) => {
    const w = THREE.MathUtils.clamp(wetness, 0, 1);
    asphaltShaderUniforms.uWetness.value = w;
    asphaltShaderUniforms.uTime.value = time;

    // Keep wet asphalt envMapIntensity at 0.45 for soft readable floodlight streaks without glare
    asphaltMat.envMapIntensity = THREE.MathUtils.lerp(0.24, 0.45, w);

    // Match pit apron tarmac cleanly to dark wet slate asphalt
    pitApronMat.color.setHex(w > 0.5 ? 0x5a6270 : 0xd4dae2);
    pitApronMat.roughness = THREE.MathUtils.lerp(0.91, 0.54, w);
    pitApronMat.envMapIntensity = THREE.MathUtils.lerp(0.14, 0.38, w);

    // Make curbs look convincingly damp without blowing out to white
    curbMat.roughness = THREE.MathUtils.lerp(0.88, 0.38, w);
    curbMat.envMapIntensity = THREE.MathUtils.lerp(0.14, 0.4, w);

    if (rainLightPositions) {
      for (let i = 0; i < 8; i++) {
        if (i < rainLightPositions.length) {
          rainLightVecs[i].copy(rainLightPositions[i]);
        } else {
          rainLightVecs[i].set(0, -999, 0, 0);
        }
      }
    }

    if (floodlightPositions) {
      for (let i = 0; i < 4; i++) {
        if (i < floodlightPositions.length) {
          floodlightVecs[i].copy(floodlightPositions[i]);
        } else {
          floodlightVecs[i].set(0, -999, 0, 0);
        }
      }
    }
  };

  // Persistent Zero-GC Skidmarks ring-buffer (240 decals) for heavy lockups & wheelspin
  const SKID_MAX = 240;
  const skidGeo = new THREE.PlaneGeometry(0.32, 1.45);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x090a0d,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, SKID_MAX);
  skidMesh.frustumCulled = false;
  skidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const skidDummy = new THREE.Object3D();
  let skidCursor = 0;
  const resetSkidmarks = () => {
    skidDummy.position.set(0, -999, 0);
    skidDummy.scale.set(0, 0, 0);
    skidDummy.updateMatrix();
    for (let i = 0; i < SKID_MAX; i++) {
      skidMesh.setMatrixAt(i, skidDummy.matrix);
    }
    skidMesh.instanceMatrix.needsUpdate = true;
    skidCursor = 0;
  };
  resetSkidmarks();
  group.add(skidMesh);
  disposables.push(skidGeo, skidMat);

  const addSkidmark = (x: number, y: number, z: number, yaw: number, alpha: number) => {
    const s = Math.max(0.45, Math.min(1.15, alpha));
    skidDummy.position.set(x, y + 0.022, z);
    skidDummy.rotation.set(0, yaw, 0);
    skidDummy.scale.set(0.85 + s * 0.25, 1, 0.75 + s * 0.55);
    skidDummy.updateMatrix();
    skidMesh.setMatrixAt(skidCursor, skidDummy.matrix);
    skidMesh.instanceMatrix.needsUpdate = true;
    skidCursor = (skidCursor + 1) % SKID_MAX;
  };

  return {
    circuit,
    group,
    terrainMesh,
    curve,
    samples,
    totalLength,
    trackWidth: trackHalfWidth * 2,
    runoffWidth: trackHalfWidth + runoffExtraWidth,
    pitLane,
    startLightMats,
    asphaltShaderUniforms,
    projectPoint,
    getSampleAtDistance,
    getSampleAtT,
    isNearPitZone,
    setPitGuideVisuals,
    setRacingLineState,
    setWeather,
    getTargetSpeedAtSample,
    addSkidmark,
    resetSkidmarks,
    minimapPath,
    minimapPitPath,
    minimapStart,
    worldToMinimap,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
