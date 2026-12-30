import * as THREE from 'three';
import { CircuitId } from './types';
import { loadGlbWithProgress, sanitizeGlbMaterials } from './assetLoader';

export interface Real3DTrackConfig {
  id: CircuitId;
  url: string;
  label: string;
  sizeMb: string;
  scale: number;
  startHint: [number, number, number];
  startYaw: number;
  roadRegex: RegExp;
}

export const REAL_3D_TRACK_CONFIGS: Partial<Record<CircuitId, Real3DTrackConfig>> = {
  monaco_3d: {
    id: 'monaco_3d',
    url: '/tracks/monaco_3d.glb',
    label: 'Mônaco 3D Real',
    sizeMb: '42.8 MB',
    scale: 100,
    startHint: [-256, 0, 480],
    startYaw: -2.82,
    roadRegex: /gnd_track_.*road|gnd_track_.*asphalt/i,
  },
  interlagos_3d: {
    id: 'interlagos_3d',
    url: '/tracks/interlagos_3d.glb',
    label: 'Interlagos 3D Real',
    sizeMb: '51.4 MB',
    scale: 1,
    startHint: [0, 30, 0],
    startYaw: 0,
    roadRegex: /.*/,
  },
  nurburgring_3d: {
    id: 'nurburgring_3d',
    url: '/tracks/nurburgring_3d.glb',
    label: 'Nürburgring GP 3D',
    sizeMb: '47.9 MB',
    scale: 100,
    startHint: [-273, -21, -70],
    startYaw: 2.09,
    roadRegex: /gnd_nuerburgring_track_.*road|gnd_nuerburgring_track_.*asphalt/i,
  },
  catalunya_3d: {
    id: 'catalunya_3d',
    url: '/tracks/catalunya_3d.glb',
    label: 'Catalunya 3D',
    sizeMb: '51.4 MB',
    scale: 100,
    startHint: [218, 6, 178],
    startYaw: 2.16,
    roadRegex: /gnd_catalunya_road_.*road|gnd_catalunya_road_.*asphalt/i,
  },
  brands_hatch_3d: {
    id: 'brands_hatch_3d',
    url: '/tracks/brands_hatch_3d.glb',
    label: 'Brands Hatch 3D',
    sizeMb: '33.9 MB',
    scale: 100,
    startHint: [-402, -2, -192],
    startYaw: 1.67,
    roadRegex: /gnd_road_.*road|geo_brandshatch_.*asphalt/i,
  },
  laguna_seca_3d: {
    id: 'laguna_seca_3d',
    url: '/tracks/laguna_seca_3d.glb',
    label: 'Laguna Seca 3D',
    sizeMb: '34.7 MB',
    scale: 100,
    startHint: [-256, 5, -277],
    startYaw: 0.38,
    roadRegex: /gnd_road_track_.*road|gnd_conrete_.*road/i,
  },
  dubai_3d: {
    id: 'dubai_3d',
    url: '/tracks/dubai_3d.glb',
    label: 'Dubai Autodrome 3D',
    sizeMb: '34.8 MB',
    scale: 100,
    startHint: [-68, 9, 210],
    startYaw: -1.9,
    roadRegex: /gnd_dubai_road_.*road|gnd_dubai_.*asphalt/i,
  },
  leipzig_3d: {
    id: 'leipzig_3d',
    url: '/tracks/leipzig_3d.glb',
    label: 'Porsche Leipzig 3D',
    sizeMb: '32.5 MB',
    scale: 100,
    startHint: [-137, 0, -580],
    startYaw: 1.62,
    roadRegex: /gnd_leipzig_track_.*road|geo_leipzig_.*road|asphalt/i,
  },
  lemans_3d: {
    id: 'lemans_3d',
    url: '/tracks/lemans_3d.glb',
    label: 'Le Mans 3D (La Sarthe)',
    sizeMb: '121.3 MB',
    scale: 100,
    startHint: [-1006, -10, -626],
    startYaw: 2.93,
    roadRegex: /gnd_road_.*road_common|geo_terrain_.*road_main/i,
  },
};

export function isReal3DTrackId(id: CircuitId): boolean {
  return Boolean(REAL_3D_TRACK_CONFIGS[id]);
}

export interface GroundSampleResult {
  hit: boolean;
  y: number;
  normal: THREE.Vector3;
  isAsphalt: boolean;
  isCurb: boolean;
  isGrassOrGravel: boolean;
}

export interface WallCollisionResult {
  hit: boolean;
  x: number;
  z: number;
  normalX: number;
  normalZ: number;
  wallYaw: number;
}

export interface Real3DTrackInstance {
  config: Real3DTrackConfig;
  group: THREE.Group;
  spawnPos: THREE.Vector3;
  spawnYaw: number;
  bounds: THREE.Box3;
  sampleGround: (x: number, refY: number, z: number) => GroundSampleResult;
  resolveWallCollision: (
    prevX: number,
    prevY: number,
    prevZ: number,
    nextX: number,
    nextZ: number,
    yaw: number
  ) => WallCollisionResult;
  setWetness: (wetness: number) => void;
  dispose: () => void;
}

interface RoadMatRecord {
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseRoughness: number;
  baseEnv: number;
}

const GRID_CELL_SIZE = 75;
const WALL_CELL_SIZE = 45;
const _raycaster = new THREE.Raycaster();
const _wallRaycaster = new THREE.Raycaster();
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _rayDown = new THREE.Vector3(0, -1, 0);
const _upVec = new THREE.Vector3(0, 1, 0);
const _normalMatrix = new THREE.Matrix3();
const _hitNormal = new THREE.Vector3();

function classifySurface(name: string): { isAsphalt: boolean; isCurb: boolean; isOff: boolean } {
  const l = name.toLowerCase();
  const isCurb = l.includes('ripple') || l.includes('curb') || l.includes('kerb') || l.includes('rmbl');
  const isOff =
    !isCurb &&
    !l.includes('asphalt') &&
    !l.includes('road') &&
    (l.includes('grass') ||
      l.includes('gravel') ||
      l.includes('sand') ||
      l.includes('dirt') ||
      l.includes('soil'));
  const isAsphalt =
    !isOff &&
    (l.includes('road') || l.includes('asphalt') || l.includes('track') || l.includes('tarmac') || isCurb);
  return { isAsphalt, isCurb, isOff };
}

/**
 * Loads a real 3D .GLB circuit, scales it to true 1:1 meters, builds a spatial-hashed
 * mesh raycast grid for buttery 60 FPS suspension/terrain following, detects exact start
 * asphalt coordinates, and dynamically updates road wetness/gloss in Heavy Rain!
 */
export async function loadReal3DTrack(
  circuitId: CircuitId
): Promise<Real3DTrackInstance | null> {
  const config = REAL_3D_TRACK_CONFIGS[circuitId];
  if (!config) return null;

  const rawScene = await loadGlbWithProgress(config.url, config.label, true);
  if (!rawScene) return null;

  const group = new THREE.Group();
  group.name = `Real3DTrack_${circuitId}`;
  rawScene.scale.setScalar(config.scale);
  group.add(rawScene);

  // Sanitize materials (fixes alphaMode:BLEND bugs, keeps crisp alphaTest cutouts on trees & fences)
  sanitizeGlbMaterials(rawScene, { isTrack: true, envMapIntensity: 0.65 });

  group.updateMatrixWorld(true);

  const groundGrid = new Map<string, THREE.Mesh[]>();
  const wallGrid = new Map<string, THREE.Mesh[]>();
  const allGroundMeshes: THREE.Mesh[] = [];
  const roadMatSet = new Set<THREE.MeshStandardMaterial>();
  const roadMatRecords: RoadMatRecord[] = [];
  const tempBox = new THREE.Box3();
  const boxSize = new THREE.Vector3();

  const registerInGrid = (grid: Map<string, THREE.Mesh[]>, cellSize: number, mesh: THREE.Mesh) => {
    tempBox.setFromObject(mesh);
    if (tempBox.isEmpty()) return;
    const x0 = Math.floor(tempBox.min.x / cellSize);
    const x1 = Math.floor(tempBox.max.x / cellSize);
    const z0 = Math.floor(tempBox.min.z / cellSize);
    const z1 = Math.floor(tempBox.max.z / cellSize);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 450) return;
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`;
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(mesh);
      }
    }
  };

  const registerGroundMesh = (mesh: THREE.Mesh) => {
    allGroundMeshes.push(mesh);
    registerInGrid(groundGrid, GRID_CELL_SIZE, mesh);
  };

  rawScene.traverse((obj) => {
    const nm = (obj.name || '').toLowerCase();
    // Hide baked RR3 damage decal clutter
    if (nm === 'damage' || nm.includes('overlay_wall_damage')) {
      obj.visible = false;
      return;
    }
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.receiveShadow = true;

    const isSkyOrBg =
      nm.includes('sky_') ||
      nm.includes('hillsfar') ||
      nm.includes('crowd') ||
      nm.includes('tree') ||
      nm.includes('bush') ||
      nm.includes('veg_') ||
      nm.includes('org_') ||
      nm.includes('ceiling') ||
      nm.includes('shadow');
    if (isSkyOrBg) {
      mesh.castShadow = false;
      return;
    }

    const isArchOrProp =
      nm.includes('arc_') ||
      nm.includes('prop_') ||
      nm.includes('wall') ||
      nm.includes('fence') ||
      nm.includes('barrier') ||
      nm.includes('armco') ||
      nm.includes('guard') ||
      nm.includes('tire') ||
      nm.includes('tyre') ||
      nm.includes('rail') ||
      nm.includes('bldg') ||
      nm.includes('grandstand') ||
      nm.includes('tent') ||
      nm.includes('boat');

    tempBox.setFromObject(mesh);
    tempBox.getSize(boxSize);

    // Register vertical trackside barriers, Armco guardrails, concrete walls, tire walls & buildings in wallGrid
    const isWallCandidate =
      isArchOrProp ||
      boxSize.y > 0.55 ||
      config.id === 'interlagos_3d';
    if (isWallCandidate && (boxSize.x > 0.15 || boxSize.z > 0.15) && boxSize.y > 0.25) {
      registerInGrid(wallGrid, WALL_CELL_SIZE, mesh);
    }

    const isGroundCandidate =
      !isArchOrProp &&
      (nm.includes('gnd_') ||
        nm.includes('geo_') ||
        config.id === 'interlagos_3d');

    if (isGroundCandidate) {
      if (boxSize.x > 0.5 || boxSize.z > 0.5) {
        registerGroundMesh(mesh);
      }
    }

    // Track road/asphalt materials for live wet-rain specular gloss response
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (roadMatSet.has(mat)) continue;
      const matName = (mat.name || '').toLowerCase();
      const combined = `${nm} ${matName}`;
      if (
        config.roadRegex.test(nm) ||
        combined.includes('road') ||
        combined.includes('asphalt') ||
        combined.includes('tarmac')
      ) {
        roadMatSet.add(mat);
        roadMatRecords.push({
          mat,
          baseColor: mat.color.clone(),
          baseRoughness: Number.isFinite(mat.roughness) ? mat.roughness : 0.85,
          baseEnv: Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 0.55,
        });
      }
    }
  });

  const bounds = new THREE.Box3().setFromObject(group);

  // Fast local spatial-hash raycast against nearby ground meshes
  const sampleGround = (x: number, refY: number, z: number): GroundSampleResult => {
    const gx = Math.floor(x / GRID_CELL_SIZE);
    const gz = Math.floor(z / GRID_CELL_SIZE);
    const bucket = groundGrid.get(`${gx},${gz}`);
    if (!bucket || bucket.length === 0) {
      return {
        hit: false,
        y: refY,
        normal: _upVec.clone(),
        isAsphalt: true,
        isCurb: false,
        isGrassOrGravel: false,
      };
    }

    _rayOrigin.set(x, refY + 14.0, z);
    _raycaster.set(_rayOrigin, _rayDown);
    _raycaster.far = 42.0;

    const hits = _raycaster.intersectObjects(bucket, false);
    if (hits.length === 0) {
      return {
        hit: false,
        y: refY,
        normal: _upVec.clone(),
        isAsphalt: false,
        isCurb: false,
        isGrassOrGravel: true,
      };
    }

    // Prefer the closest hit that is actually road/curb (handles overpasses/tunnels cleanly)
    let chosen = hits[0];
    for (const h of hits) {
      const cls = classifySurface(h.object.name || '');
      if (Math.abs(h.point.y - refY) < 6.0 && (cls.isAsphalt || cls.isCurb)) {
        chosen = h;
        break;
      }
    }

    const normal = _upVec.clone();
    if (chosen.face) {
      _normalMatrix.getNormalMatrix(chosen.object.matrixWorld);
      normal.copy(chosen.face.normal).applyMatrix3(_normalMatrix).normalize();
      if (normal.y < 0) normal.negate();
    }

    const cls = classifySurface(chosen.object.name || '');
    return {
      hit: true,
      y: chosen.point.y,
      normal,
      isAsphalt: cls.isAsphalt || (!cls.isOff && !cls.isCurb),
      isCurb: cls.isCurb,
      isGrassOrGravel: cls.isOff,
    };
  };

  // Fast horizontal 3D barrier/wall collision resolver (continuous sweep + 6-ray chassis bumper probes)
  const localWallCandidates: THREE.Mesh[] = [];
  const localWallSeen = new Set<THREE.Mesh>();

  const collectWallCandidates = (cx: number, cz: number) => {
    localWallCandidates.length = 0;
    localWallSeen.clear();
    const gx0 = Math.floor((cx - 4.5) / WALL_CELL_SIZE);
    const gx1 = Math.floor((cx + 4.5) / WALL_CELL_SIZE);
    const gz0 = Math.floor((cz - 4.5) / WALL_CELL_SIZE);
    const gz1 = Math.floor((cz + 4.5) / WALL_CELL_SIZE);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const bucket = wallGrid.get(`${gx},${gz}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const m = bucket[i];
          if (!localWallSeen.has(m)) {
            localWallSeen.add(m);
            localWallCandidates.push(m);
          }
        }
      }
    }
    return localWallCandidates;
  };

  const resolveWallCollision = (
    prevX: number,
    prevY: number,
    prevZ: number,
    nextX: number,
    nextZ: number,
    yaw: number
  ): WallCollisionResult => {
    let outX = nextX;
    let outZ = nextZ;
    let hit = false;
    let bestNx = 0;
    let bestNz = 0;

    const candidates = collectWallCandidates(outX, outZ);
    if (candidates.length === 0) {
      return { hit: false, x: outX, z: outZ, normalX: 0, normalZ: 0, wallYaw: yaw };
    }

    const rayY = prevY + 0.56;
    const dx = outX - prevX;
    const dz = outZ - prevZ;
    const stepLen = Math.hypot(dx, dz);

    // 1. Continuous sweep ray from previous position to prevent tunneling through Armco/walls at 300+ km/h
    if (stepLen > 0.02) {
      const invStep = 1 / stepLen;
      _rayOrigin.set(prevX, rayY, prevZ);
      _rayDir.set(dx * invStep, 0, dz * invStep);
      _wallRaycaster.set(_rayOrigin, _rayDir);
      _wallRaycaster.far = stepLen + 1.55;
      const sweepHits = _wallRaycaster.intersectObjects(candidates, false);
      for (let i = 0; i < sweepHits.length; i++) {
        const h = sweepHits[i];
        if (!h.face) continue;
        _normalMatrix.getNormalMatrix(h.object.matrixWorld);
        _hitNormal.copy(h.face.normal).applyMatrix3(_normalMatrix).normalize();
        // Ignore horizontal road surfaces / gentle ramps; collide ONLY with vertical walls/barriers
        if (Math.abs(_hitNormal.y) > 0.58) continue;

        let nx = _hitNormal.x;
        let nz = _hitNormal.z;
        const nLen = Math.hypot(nx, nz);
        if (nLen < 0.001) continue;
        nx /= nLen;
        nz /= nLen;
        // Ensure normal points BACK against incoming ray (handles double-sided barrier meshes!)
        if (nx * _rayDir.x + nz * _rayDir.z > 0) {
          nx = -nx;
          nz = -nz;
        }
        const safeDist = Math.max(0, h.distance - 1.52);
        outX = prevX + _rayDir.x * safeDist + nx * 0.12;
        outZ = prevZ + _rayDir.z * safeDist + nz * 0.12;
        hit = true;
        bestNx = nx;
        bestNz = nz;
        break;
      }
    }

    // 2. 6-ray chassis perimeter probes (front nose, front corners, left/right sidepods, rear wing)
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = -fz;
    const rz = fx;

    const probes: [number, number, number][] = [
      [fx, fz, 2.35], // Front nose
      [fx * 0.86 + rx * 0.51, fz * 0.86 + rz * 0.51, 1.92], // Front-right wheel/wing
      [fx * 0.86 - rx * 0.51, fz * 0.86 - rz * 0.51, 1.92], // Front-left wheel/wing
      [rx, rz, 1.18], // Right sidepod
      [-rx, -rz, 1.18], // Left sidepod
      [-fx, -fz, 2.05], // Rear wing
    ];

    for (let p = 0; p < probes.length; p++) {
      const [dirX, dirZ, radius] = probes[p];
      _rayOrigin.set(outX, rayY, outZ);
      _rayDir.set(dirX, 0, dirZ);
      _wallRaycaster.set(_rayOrigin, _rayDir);
      _wallRaycaster.far = radius;

      const hits = _wallRaycaster.intersectObjects(candidates, false);
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        if (!h.face) continue;
        _normalMatrix.getNormalMatrix(h.object.matrixWorld);
        _hitNormal.copy(h.face.normal).applyMatrix3(_normalMatrix).normalize();
        if (Math.abs(_hitNormal.y) > 0.58) continue;

        let nx = _hitNormal.x;
        let nz = _hitNormal.z;
        const nLen = Math.hypot(nx, nz);
        if (nLen < 0.001) continue;
        nx /= nLen;
        nz /= nLen;
        if (nx * dirX + nz * dirZ > 0) {
          nx = -nx;
          nz = -nz;
        }

        const penetration = radius - h.distance + 0.06;
        outX += nx * penetration;
        outZ += nz * penetration;
        hit = true;
        bestNx = nx;
        bestNz = nz;
        break;
      }
    }

    // Wall tangent yaw aligned with the car's current travel direction
    let wallYaw = yaw;
    if (hit) {
      const t1x = -bestNz;
      const t1z = bestNx;
      const dot = t1x * fx + t1z * fz;
      wallYaw = dot >= 0 ? Math.atan2(t1x, t1z) : Math.atan2(-t1x, -t1z);
    }

    return {
      hit,
      x: outX,
      z: outZ,
      normalX: bestNx,
      normalZ: bestNz,
      wallYaw,
    };
  };

  // Snap spawn position squarely onto real asphalt mesh
  const spawnPos = new THREE.Vector3(
    config.startHint[0],
    config.startHint[1],
    config.startHint[2]
  );

  let foundRoad = false;
  // Probe center + small spiral ring in case startHint is slightly off center
  const offsets: [number, number][] = [
    [0, 0],
    [12, 0],
    [-12, 0],
    [0, 12],
    [0, -12],
    [28, 28],
    [-28, -28],
  ];
  for (const [ox, oz] of offsets) {
    _rayOrigin.set(spawnPos.x + ox, bounds.max.y + 80, spawnPos.z + oz);
    _raycaster.set(_rayOrigin, _rayDown);
    _raycaster.far = (bounds.max.y - bounds.min.y) + 200;
    const gx = Math.floor((spawnPos.x + ox) / GRID_CELL_SIZE);
    const gz = Math.floor((spawnPos.z + oz) / GRID_CELL_SIZE);
    const candidates = groundGrid.get(`${gx},${gz}`) || allGroundMeshes.slice(0, 20);
    if (candidates.length === 0) continue;
    const hits = _raycaster.intersectObjects(candidates, false);
    if (hits.length > 0) {
      const roadHit =
        hits.find((h) => classifySurface(h.object.name || '').isAsphalt) ?? hits[0];
      spawnPos.set(roadHit.point.x, roadHit.point.y + 0.04, roadHit.point.z);
      foundRoad = true;
      break;
    }
  }

  // Fallback for tracks without named road hint (e.g. Interlagos Object_*)
  if (!foundRoad && allGroundMeshes.length > 0) {
    const center = new THREE.Vector3();
    bounds.getCenter(center);
    _rayOrigin.set(center.x, bounds.max.y + 100, center.z);
    _raycaster.set(_rayOrigin, _rayDown);
    _raycaster.far = (bounds.max.y - bounds.min.y) + 250;
    const hits = _raycaster.intersectObjects(allGroundMeshes, false);
    if (hits.length > 0) {
      spawnPos.set(hits[0].point.x, hits[0].point.y + 0.04, hits[0].point.z);
    } else {
      spawnPos.set(center.x, 0, center.z);
    }
  }

  // Dynamic glossy wet-rain shader parameter sync for real .GLB road surfaces
  const setWetness = (wetness: number) => {
    const w = Math.max(0, Math.min(1, wetness));
    for (const rec of roadMatRecords) {
      // Darken tarmac gently when wet & turn glossy for overcast storm sky reflections
      const darken = 1.0 - w * 0.36;
      rec.mat.color.copy(rec.baseColor).multiplyScalar(darken);
      rec.mat.roughness = THREE.MathUtils.lerp(rec.baseRoughness, 0.22, w);
      rec.mat.envMapIntensity = THREE.MathUtils.lerp(rec.baseEnv, 1.35, w);
      rec.mat.needsUpdate = true;
    }
  };

  const dispose = () => {
    // Only detach from scene; cached master geometry/textures stay ready in glbCache
    if (group.parent) group.parent.remove(group);
    groundGrid.clear();
    wallGrid.clear();
    allGroundMeshes.length = 0;
  };

  return {
    config,
    group,
    spawnPos,
    spawnYaw: config.startYaw,
    bounds,
    sampleGround,
    resolveWallCollision,
    setWetness,
    dispose,
  };
}
