import * as THREE from 'three';
import { CircuitTrack } from './track';
import { ProceduralTextureSet } from './textures';

export interface TrackEnvironment {
  group: THREE.Group;
  floodlightPositions: THREE.Vector3[];
  setFloodlightIntensity: (strength: number) => void;
  setLodProfile: (drawAhead: number, drawBehind: number, showSpectators: boolean) => void;
  update: (time: number, playerTrackT: number, dt: number) => void;
  dispose: () => void;
}

const CHUNK_COUNT = 16;

function seededRand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Merge an array of indexed/non-indexed BufferGeometries with position, normal, and uv attributes */
function mergeSimpleGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));

  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const idx = vOffset + i;
      positions[idx * 3] = pos.getX(i);
      positions[idx * 3 + 1] = pos.getY(i);
      positions[idx * 3 + 2] = pos.getZ(i);

      if (norm) {
        normals[idx * 3] = norm.getX(i);
        normals[idx * 3 + 1] = norm.getY(i);
        normals[idx * 3 + 2] = norm.getZ(i);
      } else {
        normals[idx * 3 + 1] = 1;
      }

      if (uv) {
        uvs[idx * 2] = uv.getX(i);
        uvs[idx * 2 + 1] = uv.getY(i);
      }
    }
    vOffset += pos.count;
    if (g !== geos[nonIndexed.indexOf(g)]) {
      g.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (totalIndices > 0) {
    merged.computeBoundingSphere();
  }
  return merged;
}

/** Organic, feathery multi-plane alpha-cutout leaf cluster BufferGeometry */
function createLeafClusterGeometry(
  width: number,
  height: number,
  seed: number
): THREE.BufferGeometry {
  const rand = seededRand(seed);
  const cards: THREE.BufferGeometry[] = [];
  const cardConfigs = [
    { ry: 0.0, rx: 0.14, rz: 0.06, oy: 0.0, s: 1.0 },
    { ry: Math.PI * 0.34, rx: -0.18, rz: -0.08, oy: 0.18, s: 0.96 },
    { ry: Math.PI * 0.68, rx: 0.2, rz: 0.1, oy: -0.12, s: 0.94 },
    { ry: Math.PI * 0.18, rx: Math.PI * 0.38, rz: 0.12, oy: 0.32, s: 0.9 },
    { ry: Math.PI * 0.56, rx: -Math.PI * 0.36, rz: -0.1, oy: -0.24, s: 0.88 },
  ];

  for (const cfg of cardConfigs) {
    const plane = new THREE.PlaneGeometry(width * cfg.s, height * cfg.s, 2, 2);
    const pos = plane.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const rSq =
        (px * px) / (width * width + 0.01) + (py * py) / (height * height + 0.01);
      pos.setZ(i, (0.28 - rSq * 0.85) * 0.45);
    }
    plane.computeVertexNormals();
    plane.rotateX(cfg.rx + (rand() - 0.5) * 0.12);
    plane.rotateZ(cfg.rz + (rand() - 0.5) * 0.12);
    plane.rotateY(cfg.ry + (rand() - 0.5) * 0.18);
    plane.translate(
      (rand() - 0.5) * width * 0.14,
      cfg.oy * height * 0.3,
      (rand() - 0.5) * width * 0.14
    );
    const norm = plane.attributes.normal as THREE.BufferAttribute;
    const p = plane.attributes.position as THREE.BufferAttribute;
    const tmp = new THREE.Vector3();
    for (let i = 0; i < norm.count; i++) {
      tmp.set(p.getX(i), p.getY(i) + height * 0.25, p.getZ(i)).normalize();
      norm.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
    cards.push(plane);
  }

  const merged = mergeSimpleGeometries(cards);
  for (const c of cards) c.dispose();
  return merged;
}

/** Slender, naturally tapered dark-brown tree trunk with gentle organic lean and subtle root flare */
function createTreeTrunkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.14, 0.28, 5.4, 10, 5);
  const pos = trunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = (y + 2.7) / 5.4;
    const flare = t < 0.16 ? 1.0 + (0.16 - t) * 2.1 : 1.0;
    const bendX = Math.sin(t * Math.PI * 0.9) * 0.16;
    const bendZ = Math.sin(t * Math.PI * 0.65) * 0.1;
    pos.setXYZ(i, x * flare + bendX, y, z * flare + bendZ);
  }
  trunk.computeVertexNormals();
  return trunk;
}

/** Sculpted rounded seated spectator silhouette (rounded shoulders/torso + neck + head, zero blocky cubes) */
function createSeatedSpectatorGeometry(): THREE.BufferGeometry {
  const torso = new THREE.CapsuleGeometry(0.21, 0.28, 5, 10);
  torso.scale(1.12, 1.0, 0.72);
  torso.translate(0, 0.31, 0);

  const neck = new THREE.CylinderGeometry(0.062, 0.078, 0.1, 8);
  neck.translate(0, 0.56, 0.01);

  const head = new THREE.SphereGeometry(0.135, 10, 8);
  head.scale(0.95, 1.04, 1.0);
  head.translate(0, 0.70, 0.02);

  const capBrim = new THREE.CylinderGeometry(0.142, 0.142, 0.024, 10, 1, false, -Math.PI * 0.4, Math.PI * 0.8);
  capBrim.translate(0, 0.75, 0.06);

  const merged = mergeSimpleGeometries([torso, neck, head, capBrim]);
  torso.dispose();
  neck.dispose();
  head.dispose();
  capBrim.dispose();
  return merged;
}

/**
 * Sleek F1 circuit stadium floodlight tower geometry (base at origin, overhanging toward +X):
 * concrete plinth + tapered steel truss mast + angled boom arm + gusset strut + rectangular floodlight cradle.
 */
function createStadiumPoleGeometry(): THREE.BufferGeometry {
  const basePlinth = new THREE.CylinderGeometry(0.28, 0.36, 0.55, 8);
  basePlinth.translate(0, 0.275, 0);

  const lowerMast = new THREE.CylinderGeometry(0.125, 0.22, 8.7, 10);
  lowerMast.translate(0, 4.65, 0);

  // Mid-mast truss collar rings for realistic circuit stadium lighting towers
  const collarA = new THREE.CylinderGeometry(0.21, 0.22, 0.16, 10);
  collarA.translate(0, 4.8, 0);
  const collarB = new THREE.CylinderGeometry(0.16, 0.17, 0.16, 10);
  collarB.translate(0, 8.65, 0);

  // Angled overhanging boom neck leaning ~2.15m toward +X (inward over track edge)
  const upperBoom = new THREE.CylinderGeometry(0.088, 0.125, 3.2, 8);
  upperBoom.rotateZ(-0.74);
  upperBoom.translate(1.06, 9.75, 0);

  // Diagonal structural truss brace under boom
  const gusset = new THREE.CylinderGeometry(0.042, 0.048, 2.15, 6);
  gusset.rotateZ(-0.96);
  gusset.translate(0.84, 8.78, 0);

  // Rectangular rear floodlight bank housing + protective glare hood at tip (tilted -0.52 rad to aim +X downward onto track)
  const backHousing = new THREE.BoxGeometry(0.32, 0.78, 2.18);
  backHousing.rotateZ(-0.52);
  backHousing.translate(2.12, 10.74, 0);

  const hoodVisor = new THREE.BoxGeometry(0.46, 0.06, 2.22);
  hoodVisor.rotateZ(-0.34);
  hoodVisor.translate(2.38, 11.02, 0);

  const merged = mergeSimpleGeometries([
    basePlinth,
    lowerMast,
    collarA,
    collarB,
    upperBoom,
    gusset,
    backHousing,
    hoodVisor,
  ]);
  basePlinth.dispose();
  lowerMast.dispose();
  collarA.dispose();
  collarB.dispose();
  upperBoom.dispose();
  gusset.dispose();
  backHousing.dispose();
  hoodVisor.dispose();
  return merged;
}

/** Procedural multi-LED stadium floodlight bank emitter face texture (crisp 8x3 LED matrix, NO white ball!) */
function createLedBankTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  // Dark metallic luminaire bezel
  ctx.fillStyle = '#12161d';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);

  const cols = 8;
  const rows = 3;
  const cellW = 232 / cols;
  const cellH = 104 / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const cx = 12 + col * cellW + cellW * 0.5;
      const cy = 12 + r * cellH + cellH * 0.5;

      // Dark anodized reflector cup
      ctx.fillStyle = '#1e2430';
      ctx.fillRect(cx - cellW * 0.4, cy - cellH * 0.4, cellW * 0.8, cellH * 0.8);

      // Crisp warm-white LED emitter lens
      const grad = ctx.createRadialGradient(cx, cy, 1.5, cx, cy, cellW * 0.34);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.5, '#fff6df');
      grad.addColorStop(1, '#b8a98a');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(cellW, cellH) * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural national & motorsport flag texture matching each circuit's country + team flags */
function createCircuitFlagTexture(
  variant: 'country' | 'teamA' | 'teamB' | 'checkered',
  circuitId: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;

  if (variant === 'country') {
    if (circuitId === 'interlagos') {
      // Brazil
      ctx.fillStyle = '#009c3b';
      ctx.fillRect(0, 0, 256, 160);
      ctx.fillStyle = '#ffdf00';
      ctx.beginPath();
      ctx.moveTo(128, 16);
      ctx.lineTo(234, 80);
      ctx.lineTo(128, 144);
      ctx.lineTo(22, 80);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#002776';
      ctx.beginPath();
      ctx.arc(128, 80, 38, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(122, 108, 48, -Math.PI * 0.72, -Math.PI * 0.25);
      ctx.stroke();
    } else if (circuitId === 'monza') {
      // Italy
      ctx.fillStyle = '#009246';
      ctx.fillRect(0, 0, 86, 160);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(86, 0, 84, 160);
      ctx.fillStyle = '#ce2b37';
      ctx.fillRect(170, 0, 86, 160);
    } else if (circuitId === 'spa') {
      // Belgium
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 0, 86, 160);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(86, 0, 84, 160);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(170, 0, 86, 160);
    } else if (circuitId === 'monaco') {
      // Monaco
      ctx.fillStyle = '#ce1126';
      ctx.fillRect(0, 0, 256, 80);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 80, 256, 80);
    } else {
      // UK Union Jack (Silverstone)
      ctx.fillStyle = '#012169';
      ctx.fillRect(0, 0, 256, 160);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 28;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(256, 160);
      ctx.moveTo(256, 0);
      ctx.lineTo(0, 160);
      ctx.stroke();
      ctx.strokeStyle = '#c8102e';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(256, 160);
      ctx.moveTo(256, 0);
      ctx.lineTo(0, 160);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(102, 0, 52, 160);
      ctx.fillRect(0, 54, 256, 52);
      ctx.fillStyle = '#c8102e';
      ctx.fillRect(112, 0, 32, 160);
      ctx.fillRect(0, 64, 256, 32);
    }
  } else if (variant === 'teamA') {
    // Scuderia Crimson & Gold motorsport fan flag
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 118, 256, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 18, 256, 10);
    ctx.font = '900 46px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('F1 GP', 128, 76);
  } else if (variant === 'teamB') {
    // Racing Emerald / Lime / White fan flag
    ctx.fillStyle = '#065f46';
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = '#a3e635';
    ctx.beginPath();
    ctx.moveTo(0, 160);
    ctx.lineTo(256, 54);
    ctx.lineTo(256, 98);
    ctx.lineTo(0, 160);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 42px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('APEX', 112, 66);
  } else {
    // Motorsport Checkered Flag
    const sq = 32;
    for (let y = 0; y < 160; y += sq) {
      for (let x = 0; x < 256; x += sq) {
        ctx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#f8fafc' : '#111318';
        ctx.fillRect(x, y, sq, sq);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Procedural Monaco Riviera apartment facade texture (matte cream stucco + recessed balcony windows) */
/** High-resolution Monaco Riviera architectural facade (stucco grain + limestone courses + French window frames + mullions) */
function createMonacoFacadeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Warm Mediterranean limestone / stucco base with subtle vertical weathering
  const baseGrad = ctx.createLinearGradient(0, 0, 0, 1024);
  baseGrad.addColorStop(0, '#eae2d6');
  baseGrad.addColorStop(0.7, '#dfd5c6');
  baseGrad.addColorStop(1, '#c8beb0');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, 512, 1024);

  // Subtle stucco grain & horizontal ashlar stone seams
  const rand = seededRand(9012);
  for (let i = 0; i < 2400; i++) {
    const gx = rand() * 512;
    const gy = rand() * 1024;
    const alpha = 0.03 + rand() * 0.04;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,250,242,${alpha})` : `rgba(82,72,58,${alpha})`;
    ctx.fillRect(gx, gy, 2 + rand() * 5, 1 + rand() * 3);
  }

  const rows = 8;
  const cols = 4;
  const rowH = 1024 / rows;
  const colW = 512 / cols;

  for (let r = 0; r < rows; r++) {
    const y = r * rowH;

    // Horizontal stone cornice band & soft ambient occlusion shadow under balcony slab
    ctx.fillStyle = 'rgba(42, 36, 30, 0.24)';
    ctx.fillRect(0, y, 512, 12);
    ctx.fillStyle = '#f2ece2';
    ctx.fillRect(0, y + rowH - 12, 512, 8);
    ctx.fillStyle = '#b4a99a';
    ctx.fillRect(0, y + rowH - 4, 512, 4);

    // Vertical pilasters between bays
    for (let col = 0; col <= cols; col++) {
      const px = col * colW;
      ctx.fillStyle = 'rgba(255, 252, 245, 0.22)';
      ctx.fillRect(px - 6, y, 12, rowH);
    }

    for (let col = 0; col < cols; col++) {
      const x = col * colW + 22;
      const w = colW - 44;
      const h = rowH - 36;
      const wy = y + 18;

      // Deep recessed stone reveal & lintel
      ctx.fillStyle = '#9e9487';
      ctx.fillRect(x - 5, wy - 5, w + 10, h + 10);
      ctx.fillStyle = '#f4efe7';
      ctx.fillRect(x - 7, wy - 8, w + 14, 6);

      // Tinted architectural glass with subtle sky-to-interior gradient
      const winGrad = ctx.createLinearGradient(x, wy, x + w, wy + h);
      const lit = (r * 7 + col * 13) % 5 === 0;
      if (lit) {
        winGrad.addColorStop(0, '#4f657a');
        winGrad.addColorStop(0.55, '#3b4b5c');
        winGrad.addColorStop(1, '#685943');
      } else {
        winGrad.addColorStop(0, '#3a5168');
        winGrad.addColorStop(0.5, '#253647');
        winGrad.addColorStop(1, '#182430');
      }
      ctx.fillStyle = winGrad;
      ctx.fillRect(x, wy, w, h);

      // Diagonal glass sky reflection highlight
      ctx.fillStyle = 'rgba(215, 232, 248, 0.16)';
      ctx.beginPath();
      ctx.moveTo(x + 2, wy + 2);
      ctx.lineTo(x + w * 0.65, wy + 2);
      ctx.lineTo(x + w * 0.25, wy + h - 2);
      ctx.lineTo(x + 2, wy + h - 2);
      ctx.closePath();
      ctx.fill();

      // Crisp cream French-door window frame & central vertical/horizontal mullions
      ctx.strokeStyle = '#efe9df';
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 1, wy + 1, w - 2, h - 2);
      ctx.fillStyle = '#e4ddd1';
      ctx.fillRect(x + w * 0.5 - 2, wy, 4, h);
      ctx.fillRect(x, wy + h * 0.34 - 1.5, w, 3);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Builds multi-tier 3D Monaco architectural balcony slabs geometry (unit normalized 1x1x1 building) */
function createMonacoBalconySlabsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const floors = 7;
  for (let f = 1; f <= floors; f++) {
    const y = -0.5 + (f / (floors + 1));
    // Overhanging stone balcony ledge wrapping all 4 sides
    const slab = new THREE.BoxGeometry(1.09, 0.018, 1.09);
    slab.translate(0, y, 0);
    parts.push(slab);
  }
  // Top crown cornice ledge
  const crown = new THREE.BoxGeometry(1.11, 0.032, 1.11);
  crown.translate(0, 0.505, 0);
  parts.push(crown);

  // Ground-floor stone podium base
  const podium = new THREE.BoxGeometry(1.06, 0.14, 1.06);
  podium.translate(0, -0.43, 0);
  parts.push(podium);

  const merged = mergeSimpleGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Builds 3D wrought-iron / tinted-glass Riviera balcony railings + rooftop penthouse geometry */
function createMonacoBalconyRailsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const floors = 7;
  for (let f = 1; f <= floors; f++) {
    const y = -0.5 + (f / (floors + 1)) + 0.024;
    // 4 perimeter balustrade bars around the balcony deck
    const front = new THREE.BoxGeometry(1.07, 0.030, 0.014);
    front.translate(0, y, 0.535);
    const back = new THREE.BoxGeometry(1.07, 0.030, 0.014);
    back.translate(0, y, -0.535);
    const left = new THREE.BoxGeometry(0.014, 0.030, 1.07);
    left.translate(-0.535, y, 0);
    const right = new THREE.BoxGeometry(0.014, 0.030, 1.07);
    right.translate(0.535, y, 0);
    parts.push(front, back, left, right);
  }
  // Rooftop mechanical / penthouse setback terrace
  const penthouse = new THREE.BoxGeometry(0.68, 0.095, 0.68);
  penthouse.translate(0, 0.56, 0);
  parts.push(penthouse);

  const merged = mergeSimpleGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

/** Procedural Mediterranean harbor water texture */
function createMarinaWaterTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, '#0a4a78');
  grad.addColorStop(0.5, '#0e6196');
  grad.addColorStop(1, '#08416b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const rand = seededRand(4021);
  for (let i = 0; i < 650; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const w = 16 + rand() * 44;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(130, 208, 245, 0.14)' : 'rgba(6, 42, 72, 0.18)';
    ctx.fillRect(x, y, w, 2.2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  return tex;
}

interface SceneryChunk {
  index: number;
  centerT: number;
  group: THREE.Group;
  spectatorMesh: THREE.InstancedMesh | null;
  streamFactor: number;
}

/**
 * Circuit-Aware Instanced Scenery & Architectural Grandstands with Elevation Support.
 * Adapts smoothly to all 5 circuits:
 * - Interlagos: Subtropical trees, main straight & Senna S grandstands
 * - Monza: Dense Royal Park forest corridors
 * - Spa-Francorchamps: Dense tall Ardennes forest hills following +23m Eau Rouge elevation
 * - Monaco: Coastal Mediterranean Marina with moored yachts + Monte Carlo apartment buildings
 * - Silverstone: Wide open flat runoffs with extra grandstands & distant parkland treeline
 */
export function createTrackEnvironment(
  track: CircuitTrack,
  textures: ProceduralTextureSet,
  sunDirection: THREE.Vector3,
  castShadows: boolean
): TrackEnvironment {
  const group = new THREE.Group();
  const staticGroup = new THREE.Group();
  group.add(staticGroup);

  const disposables: { dispose: () => void }[] = [];
  const circuitId = track.circuit.id;
  const isStreet = track.circuit.isStreetCircuit;
  const pitSide = track.pitLane.pitSide;

  const seedMap: Record<string, number> = {
    interlagos: 8842,
    monza: 3117,
    spa: 5291,
    monaco: 7073,
    silverstone: 9412,
  };
  const rand = seededRand(seedMap[circuitId] ?? 8842);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const samples = track.samples;
  const n = samples.length;
  const halfTrack = track.trackWidth * 0.5;
  const wallOffset = isStreet ? halfTrack + 1.65 : halfTrack + 4.35;

  const isClearOfTrack = (x: number, z: number, minClearance: number): boolean => {
    if (track.isNearPitZone(x, z, 5.5)) return false;
    const minSq = minClearance * minClearance;
    for (let i = 0; i < n; i += 4) {
      const p = samples[i].point;
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < minSq) return false;
    }
    return true;
  };

  // Shared PBR Materials
  const barrierGeo = new THREE.BoxGeometry(0.14, 4.85, 0.16);
  const barrierMat = new THREE.MeshStandardMaterial({
    color: 0x525d6d,
    roughness: 0.55,
    metalness: 0.55,
    envMapIntensity: 0.25,
  });

  const poleGeo = createStadiumPoleGeometry();
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x262e39,
    metalness: 0.72,
    roughness: 0.38,
    envMapIntensity: 0.35,
  });

  // Rectangular Multi-LED Stadium Floodlight Emitter Bank Face (crisp 8x3 LED grid, NO white balls!)
  const ledBankTex = createLedBankTexture();
  ledBankTex.anisotropy = textures.maxAniso;
  const lampGeo = new THREE.PlaneGeometry(2.06, 0.68);
  lampGeo.rotateY(Math.PI / 2); // Front emitter face points toward +X (inward over track)
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ledBankTex,
    emissive: new THREE.Color(0xfff5e0),
    emissiveMap: ledBankTex,
    emissiveIntensity: 1.85,
    roughness: 0.2,
    metalness: 0.12,
    toneMapped: false,
  });

  const coneGeo = new THREE.ConeGeometry(0.24, 0.68, 8);
  const coneMat = new THREE.MeshStandardMaterial({
    color: 0xe84d00,
    roughness: 0.62,
    metalness: 0.0,
    envMapIntensity: 0.15,
  });

  const trunkGeo = createTreeTrunkGeometry();
  const branchGeo = new THREE.CylinderGeometry(0.055, 0.11, 2.3, 7);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: textures.barkMap,
    normalMap: textures.barkNormal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.08,
  });

  const leafClusterGeo = createLeafClusterGeometry(4.4, 3.6, 307);
  const windTimeUniform = { value: 0 };
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.foliageMap,
    normalMap: textures.foliageNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  foliageMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float swayPhase = 0.0;
        #ifdef USE_INSTANCING
          swayPhase = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.13;
        #endif
        float canopyMask = smoothstep(-0.8, 1.5, transformed.y);
        transformed.x += sin(uWindTime * 1.6 + swayPhase + transformed.y * 0.4) * 0.11 * canopyMask;
        transformed.z += cos(uWindTime * 1.3 + swayPhase * 1.4) * 0.08 * canopyMask;`
      );
  };

  // Grandstand Materials
  const concreteStepMat = new THREE.MeshStandardMaterial({
    color: 0x7a8391,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.14,
  });
  const concreteDarkMat = new THREE.MeshStandardMaterial({
    color: 0x4b5361,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.12,
  });
  const stairAisleMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3af,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  const steelTrussMat = new THREE.MeshStandardMaterial({
    color: 0x2b3340,
    metalness: 0.68,
    roughness: 0.42,
    envMapIntensity: 0.3,
  });
  const railingMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.65,
    roughness: 0.45,
    envMapIntensity: 0.25,
  });
  const roofDeckMat = new THREE.MeshStandardMaterial({
    color: 0x3b4350,
    roughness: 0.66,
    metalness: 0.28,
    envMapIntensity: 0.24,
  });
  const bannerMat = new THREE.MeshStandardMaterial({
    map: textures.bannerMap,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.14,
  });

  // GPU-animated cheering spectators (lightweight subtle bobbing via vertex shader, zero CPU cost!)
  const crowdTimeUniform = { value: 0 };
  const spectatorGeo = createSeatedSpectatorGeometry();
  const spectatorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });
  spectatorMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = crowdTimeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 instSeed = instanceMatrix[3].xz;
          float phase = fract(sin(dot(instSeed, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
          float cheerFreq = 2.6 + fract(phase * 1.37) * 2.1;
          float bob = max(0.0, sin(uTime * cheerFreq + phase)) * 0.11 * smoothstep(0.08, 0.55, position.y);
          transformed.y += bob;
          transformed.x += sin(uTime * (cheerFreq * 0.5) + phase) * 0.025 * smoothstep(0.12, 0.7, position.y);
        #endif`
      );
  };

  const strutGeo = new THREE.CylinderGeometry(0.18, 0.24, 11.4, 8);

  disposables.push(
    barrierGeo,
    barrierMat,
    poleGeo,
    poleMat,
    ledBankTex,
    lampGeo,
    lampMat,
    coneGeo,
    coneMat,
    trunkGeo,
    branchGeo,
    trunkMat,
    leafClusterGeo,
    foliageMat,
    concreteStepMat,
    concreteDarkMat,
    stairAisleMat,
    steelTrussMat,
    railingMat,
    roofDeckMat,
    bannerMat,
    spectatorGeo,
    spectatorMat,
    strutGeo
  );

  // =========================================================================
  // MONACO COASTAL MARINA & MONTE CARLO BUILDINGS (only for Monaco circuit)
  // =========================================================================
  let marinaWaterTex: THREE.CanvasTexture | null = null;
  if (circuitId === 'monaco') {
    marinaWaterTex = createMarinaWaterTexture();
    const waterMat = new THREE.MeshStandardMaterial({
      map: marinaWaterTex,
      roughness: 0.24,
      metalness: 0.22,
      envMapIntensity: 0.55,
    });

    // East harbor bay (+X side along Boulevard Albert 1er & Swimming Pool)
    const eastBayGeo = new THREE.PlaneGeometry(520, 760);
    eastBayGeo.rotateX(-Math.PI / 2);
    const eastBay = new THREE.Mesh(eastBayGeo, waterMat);
    eastBay.position.set(295, -0.26, -30);
    staticGroup.add(eastBay);

    // South harbor extension (-Z side behind Tabac & Nouvelle Chicane)
    const southBayGeo = new THREE.PlaneGeometry(660, 380);
    southBayGeo.rotateX(-Math.PI / 2);
    const southBay = new THREE.Mesh(southBayGeo, waterMat);
    southBay.position.set(-140, -0.26, -438);
    staticGroup.add(southBay);

    // Concrete harbor quay seawall & marina wooden piers
    const quayMat = new THREE.MeshStandardMaterial({
      color: 0x9aa3ad,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.14,
    });
    const quayGeo = new THREE.BoxGeometry(10, 1.4, 420);
    const quayMesh = new THREE.Mesh(quayGeo, quayMat);
    quayMesh.position.set(36, -0.35, -30);
    quayMesh.receiveShadow = true;
    staticGroup.add(quayMesh);

    // Moored Mediterranean Superyachts (instanced white hulls + dark cabin windows)
    const hullGeo = new THREE.BoxGeometry(4.4, 1.7, 15.5);
    const cabinGeo = new THREE.BoxGeometry(3.2, 1.65, 8.6);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.42,
      metalness: 0.08,
      envMapIntensity: 0.25,
    });
    const cabinMat = new THREE.MeshStandardMaterial({
      color: 0x1e2d40,
      roughness: 0.25,
      metalness: 0.35,
      envMapIntensity: 0.35,
    });

    const yachtPositions: { x: number; z: number; rotY: number; scale: number }[] = [];
    for (let i = 0; i < 14; i++) {
      yachtPositions.push({
        x: 56 + (i % 2) * 28 + rand() * 8,
        z: -195 + i * 26 + (rand() - 0.5) * 6,
        rotY: Math.PI * 0.5 + (rand() - 0.5) * 0.14,
        scale: 0.85 + rand() * 0.55,
      });
    }
    for (let i = 0; i < 10; i++) {
      yachtPositions.push({
        x: -210 + i * 24 + (rand() - 0.5) * 6,
        z: -268 - (i % 2) * 24 - rand() * 8,
        rotY: (rand() - 0.5) * 0.18,
        scale: 0.9 + rand() * 0.55,
      });
    }

    const hullInst = new THREE.InstancedMesh(hullGeo, deckMat, yachtPositions.length);
    const cabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, yachtPositions.length);
    yachtPositions.forEach((y, idx) => {
      dummy.position.set(y.x, 0.55 * y.scale, y.z);
      dummy.rotation.set(0, y.rotY, 0);
      dummy.scale.set(y.scale, y.scale, y.scale);
      dummy.updateMatrix();
      hullInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(y.x, 1.85 * y.scale, y.z);
      dummy.rotation.set(0, y.rotY, 0);
      dummy.scale.set(y.scale, y.scale, y.scale);
      dummy.updateMatrix();
      cabinInst.setMatrixAt(idx, dummy.matrix);
    });
    hullInst.instanceMatrix.needsUpdate = true;
    cabinInst.instanceMatrix.needsUpdate = true;
    staticGroup.add(hullInst, cabinInst);

    // Monte Carlo Hillside Multi-Story 3D Architectural Buildings (Stucco + 3D Balconies + Railings + Penthouse)
    const facadeTex = createMonacoFacadeTexture();
    facadeTex.anisotropy = textures.maxAniso;
    const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
    const balconySlabGeo = createMonacoBalconySlabsGeometry();
    const balconyRailGeo = createMonacoBalconyRailsGeometry();

    const buildingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: facadeTex,
      roughness: 0.72,
      metalness: 0.08,
      envMapIntensity: 0.32,
    });
    const balconyStoneMat = new THREE.MeshStandardMaterial({
      color: 0xf1ece3,
      roughness: 0.82,
      metalness: 0.04,
      envMapIntensity: 0.22,
    });
    const balconyRailMat = new THREE.MeshStandardMaterial({
      color: 0x26313d,
      roughness: 0.32,
      metalness: 0.68,
      envMapIntensity: 0.85,
    });

    const buildingPalette = [
      0xf3eadc, // Warm Riviera ivory
      0xebd8c1, // Monte Carlo sandstone
      0xe4c6ae, // Pale terracotta stucco
      0xe3e7ec, // Crisp Belle Époque limestone
      0xeee4d6, // Cream plaster
    ];

    const buildings: {
      x: number;
      y: number;
      z: number;
      w: number;
      h: number;
      d: number;
      rotY: number;
      tint: number;
    }[] = [];

    for (let i = 0; i < n; i += 7) {
      const s = samples[i];
      const rotY = Math.atan2(s.tangent.x, s.tangent.z);
      for (const side of [-1, 1]) {
        // Keep harbor side (+X) open for marina views near main straight & swimming pool
        const distOut = halfTrack + 12.5 + rand() * 14;
        const bx = s.point.x + s.right.x * side * distOut;
        const bz = s.point.z + s.right.z * side * distOut;
        if (bx > 26 || bz < -242) continue;
        if (!isClearOfTrack(bx, bz, halfTrack + 9.0)) continue;

        const w = 11 + rand() * 10;
        const d = 11 + rand() * 11;
        const h = 16 + rand() * 24;
        buildings.push({
          x: bx,
          y: s.point.y,
          z: bz,
          w,
          h,
          d,
          rotY,
          tint: buildingPalette[Math.floor(rand() * buildingPalette.length)],
        });
      }
    }

    if (buildings.length > 0) {
      const bInst = new THREE.InstancedMesh(buildingGeo, buildingMat, buildings.length);
      const slabInst = new THREE.InstancedMesh(balconySlabGeo, balconyStoneMat, buildings.length);
      const railInst = new THREE.InstancedMesh(balconyRailGeo, balconyRailMat, buildings.length);
      bInst.castShadow = castShadows;
      bInst.receiveShadow = true;
      slabInst.castShadow = castShadows;
      slabInst.receiveShadow = true;
      railInst.receiveShadow = true;

      buildings.forEach((b, idx) => {
        // Ground foundation extends 8m below track elevation so hillside towers never float
        const totalH = b.h + 8;
        dummy.position.set(b.x, b.y + b.h * 0.5 - 4, b.z);
        dummy.rotation.set(0, b.rotY, 0);
        dummy.scale.set(b.w, totalH, b.d);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);
        slabInst.setMatrixAt(idx, dummy.matrix);
        railInst.setMatrixAt(idx, dummy.matrix);
        color.setHex(b.tint);
        bInst.setColorAt(idx, color);
      });
      bInst.instanceMatrix.needsUpdate = true;
      slabInst.instanceMatrix.needsUpdate = true;
      railInst.instanceMatrix.needsUpdate = true;
      if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
      bInst.computeBoundingSphere();
      slabInst.computeBoundingSphere();
      railInst.computeBoundingSphere();
      staticGroup.add(bInst, slabInst, railInst);
    }

    disposables.push(
      marinaWaterTex,
      waterMat,
      eastBayGeo,
      southBayGeo,
      quayMat,
      quayGeo,
      hullGeo,
      cabinGeo,
      deckMat,
      cabinMat,
      facadeTex,
      buildingGeo,
      balconySlabGeo,
      balconyRailGeo,
      buildingMat,
      balconyStoneMat,
      balconyRailMat
    );
  }

  // Per-chunk data buckets
  interface ChunkBuckets {
    barriers: { pos: THREE.Vector3; rotY: number; colorHex: number }[];
    poles: THREE.Matrix4[];
    lamps: THREE.Matrix4[];
    cones: THREE.Vector3[];
    trees: { x: number; y: number; z: number; scale: number; rotY: number; tint: number }[];
    spectators: { pos: THREE.Vector3; rotY: number; color: number }[];
    struts: THREE.Matrix4[];
    extraMeshes: THREE.Object3D[];
  }

  const buckets: ChunkBuckets[] = Array.from({ length: CHUNK_COUNT }, () => ({
    barriers: [],
    poles: [],
    lamps: [],
    cones: [],
    trees: [],
    spectators: [],
    struts: [],
    extraMeshes: [],
  }));

  const chunkIndexForT = (t: number) =>
    Math.floor((((t % 1) + 1) % 1) * CHUNK_COUNT) % CHUNK_COUNT;

  // 1. Tall Steel FIA Catch-Fence Support Posts right behind walls (skip open pit entry/exit!)
  for (let i = 0; i < n; i += 2) {
    const s = samples[i];
    const cIdx = chunkIndexForT(s.t);
    const rotY = Math.atan2(s.tangent.x, s.tangent.z);

    for (const side of [-1, 1]) {
      if (s.isPitOpenZone && side === pitSide) continue;
      const offset = side * (wallOffset + 0.22);
      const bx = s.point.x + s.right.x * offset;
      const bz = s.point.z + s.right.z * offset;
      if (!isClearOfTrack(bx, bz, halfTrack + (isStreet ? 1.1 : 3.2))) continue;

      buckets[cIdx].barriers.push({
        pos: new THREE.Vector3(bx, s.point.y + 2.4, bz),
        rotY,
        colorHex: 0x626d7d,
      });
    }
  }

  // 2. Realistic Multi-LED Stadium Floodlight Towers + Directional Volumetric Cones (ZERO White Balls!)
  const floodlightPoleMatrices: THREE.Matrix4[] = [];
  const floodlightLampMatrices: THREE.Matrix4[] = [];
  const floodlightConeMatrices: THREE.Matrix4[] = [];
  const floodlightPositions: THREE.Vector3[] = [];
  const metersPerSample = track.totalLength / n;
  const poleStep = Math.max(4, Math.round(45 / Math.max(0.5, metersPerSample)));

  dummy.rotation.order = 'YXZ';
  for (let i = 0; i < n; i += poleStep) {
    const s = samples[i];
    for (const side of [-1, 1] as const) {
      if (s.isPitOpenZone && side === pitSide) continue;
      const lateralOffset = side * (wallOffset + (isStreet ? 1.35 : 2.35));
      const px = s.point.x + s.right.x * lateralOffset;
      const pz = s.point.z + s.right.z * lateralOffset;
      if (!isClearOfTrack(px, pz, halfTrack + (isStreet ? 1.2 : 3.2))) continue;

      // Aim local +X straight inward toward the track centerline
      const inwardX = -s.right.x * side;
      const inwardZ = -s.right.z * side;
      const rotY = Math.atan2(-inwardZ, inwardX);

      dummy.position.set(px, s.point.y - 0.08, pz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floodlightPoleMatrices.push(dummy.matrix.clone());

      // Rectangular multi-LED emitter face mounted flush on angled floodlight head facing down onto tarmac
      const lampX = px + inwardX * 2.28;
      const lampY = s.point.y + 10.65;
      const lampZ = pz + inwardZ * 2.28;
      dummy.position.set(lampX, lampY, lampZ);
      dummy.rotation.set(0, rotY, -0.52);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floodlightLampMatrices.push(dummy.matrix.clone());

      // Subtle directional downward volumetric light cone starting cleanly beneath the LED bank
      dummy.position.set(lampX + inwardX * 2.55, lampY - 5.1, lampZ + inwardZ * 2.55);
      dummy.rotation.set(0, rotY, 0.44);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      floodlightConeMatrices.push(dummy.matrix.clone());

      floodlightPositions.push(new THREE.Vector3(lampX, lampY - 0.12, lampZ));
    }
  }
  dummy.rotation.order = 'XYZ';

  // Render all stadium towers, multi-LED banks, and subtle downward volumetric cones in 3 draw calls
  const volConeUniforms = {
    uStrength: { value: 0.0 },
  };
  let volConeInst: THREE.InstancedMesh | null = null;
  if (floodlightPoleMatrices.length > 0) {
    const stadiumPoleInst = new THREE.InstancedMesh(
      poleGeo,
      poleMat,
      floodlightPoleMatrices.length
    );
    stadiumPoleInst.castShadow = false;
    stadiumPoleInst.receiveShadow = false;
    floodlightPoleMatrices.forEach((m, idx) => stadiumPoleInst.setMatrixAt(idx, m));
    stadiumPoleInst.instanceMatrix.needsUpdate = true;
    stadiumPoleInst.frustumCulled = false;
    staticGroup.add(stadiumPoleInst);

    const stadiumLampInst = new THREE.InstancedMesh(
      lampGeo,
      lampMat,
      floodlightLampMatrices.length
    );
    stadiumLampInst.castShadow = false;
    floodlightLampMatrices.forEach((m, idx) => stadiumLampInst.setMatrixAt(idx, m));
    stadiumLampInst.instanceMatrix.needsUpdate = true;
    stadiumLampInst.frustumCulled = false;
    staticGroup.add(stadiumLampInst);

    // Subtle open-ended directional volumetric light beam cone (no giant white ball!)
    const volConeGeo = new THREE.CylinderGeometry(0.65, 4.6, 11.4, 14, 1, true);
    const volConeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: volConeUniforms,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mvPos = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            mvPos = instanceMatrix * mvPos;
          #endif
          mvPos = modelViewMatrix * mvPos;
          vViewPos = -mvPos.xyz;
          vec3 n = normal;
          #ifdef USE_INSTANCING
            n = mat3(instanceMatrix) * n;
          #endif
          vNormalV = normalize(normalMatrix * n);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uStrength;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewPos;
        void main() {
          // Smooth downward attenuation from top LED fixture (vUv.y = 1) to ground (vUv.y = 0)
          float topSoft = smoothstep(1.0, 0.86, vUv.y);
          float bottomFade = smoothstep(0.0, 0.68, vUv.y);
          float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewPos))), 2.2);
          float alpha = topSoft * bottomFade * fresnel * 0.042 * uStrength;
          vec3 beamCol = vec3(1.0, 0.96, 0.88);
          gl_FragColor = vec4(beamCol, alpha);
        }
      `,
    });
    volConeInst = new THREE.InstancedMesh(
      volConeGeo,
      volConeMat,
      floodlightConeMatrices.length
    );
    floodlightConeMatrices.forEach((m, idx) => volConeInst!.setMatrixAt(idx, m));
    volConeInst.instanceMatrix.needsUpdate = true;
    volConeInst.frustumCulled = false;
    volConeInst.renderOrder = 3;
    staticGroup.add(volConeInst);
    disposables.push(volConeGeo, volConeMat);
  }

  // 2b. Overhead Steel-Truss Track Bridge Gantries at key sectors (high-depth architectural framing!)
  const bridgeTs = [0.24, 0.52, 0.77];
  const bridgeSpan = wallOffset * 2 + 2.8;
  const bridgeClearance = 7.4;
  const bridgeTowerGeo = new THREE.BoxGeometry(0.95, bridgeClearance + 1.6, 1.35);
  const bridgeDeckGeo = new THREE.BoxGeometry(bridgeSpan + 1.2, 1.65, 1.55);
  const bridgeBannerGeo = new THREE.PlaneGeometry(bridgeSpan - 0.6, 1.48);
  const bridgeChordGeo = new THREE.BoxGeometry(bridgeSpan + 1.4, 0.18, 1.72);
  disposables.push(bridgeTowerGeo, bridgeDeckGeo, bridgeBannerGeo, bridgeChordGeo);

  for (const bt of bridgeTs) {
    const sIdx = Math.floor(bt * n) % n;
    const s = samples[sIdx];
    if (s.isPitOpenZone) continue;

    const bridgeGroup = new THREE.Group();
    bridgeGroup.position.set(s.point.x, s.point.y, s.point.z);
    bridgeGroup.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);

    for (const side of [-1, 1]) {
      const tower = new THREE.Mesh(bridgeTowerGeo, steelTrussMat);
      tower.position.set(side * (bridgeSpan * 0.5), (bridgeClearance + 1.6) * 0.5 - 0.2, 0);
      tower.castShadow = castShadows;
      bridgeGroup.add(tower);
    }

    const deck = new THREE.Mesh(bridgeDeckGeo, steelTrussMat);
    deck.position.set(0, bridgeClearance + 0.85, 0);
    deck.castShadow = castShadows;
    bridgeGroup.add(deck);

    const topChord = new THREE.Mesh(bridgeChordGeo, railingMat);
    topChord.position.set(0, bridgeClearance + 1.74, 0);
    const botChord = new THREE.Mesh(bridgeChordGeo, railingMat);
    botChord.position.set(0, bridgeClearance - 0.02, 0);
    bridgeGroup.add(topChord, botChord);

    const frontBanner = new THREE.Mesh(bridgeBannerGeo, bannerMat);
    frontBanner.position.set(0, bridgeClearance + 0.85, 0.8);
    const backBanner = new THREE.Mesh(bridgeBannerGeo, bannerMat);
    backBanner.position.set(0, bridgeClearance + 0.85, -0.8);
    backBanner.rotation.y = Math.PI;
    bridgeGroup.add(frontBanner, backBanner);

    staticGroup.add(bridgeGroup);
  }

  // 3. Apex Cones per chunk
  for (let i = 0; i < n; i += 9) {
    const s = samples[i];
    if (Math.abs(s.curvature) > 0.0055) {
      const cIdx = chunkIndexForT(s.t);
      const insideSide = s.curvature > 0 ? -1 : 1;
      if (s.isPitOpenZone && insideSide === pitSide) continue;
      const offset = insideSide * (halfTrack + 1.85);
      buckets[cIdx].cones.push(
        new THREE.Vector3(
          s.point.x + s.right.x * offset,
          s.point.y + 0.34,
          s.point.z + s.right.z * offset
        )
      );
    }
  }

  // 4. Circuit-Specific Trees (dense Ardennes/Monza parks, wide Silverstone margins, sparse Monaco palms)
  const treeStep =
    circuitId === 'spa' || circuitId === 'monza'
      ? 2
      : circuitId === 'monaco'
        ? 10
        : circuitId === 'silverstone'
          ? 4
          : 2;

  for (let i = 0; i < n; i += treeStep) {
    const s = samples[i];
    const cIdx = chunkIndexForT(s.t);

    for (const side of [-1, 1]) {
      // Leave clear sightline around main straight grandstands & pit complex
      if (s.isPitOpenZone && side === pitSide) continue;
      if (s.isPitOpenZone && side === -pitSide && Math.abs(s.point.z) < 88) continue;

      const rows =
        circuitId === 'spa'
          ? i % 4 === 0
            ? 3
            : 2
          : circuitId === 'monza'
            ? i % 4 === 0
              ? 2
              : 1
            : circuitId === 'monaco'
              ? 1
              : circuitId === 'silverstone'
                ? 1
                : i % 4 === 0
                  ? 2
                  : 1;

      for (let r = 0; r < rows; r++) {
        const baseOut =
          circuitId === 'silverstone'
            ? 24.0 + r * 14
            : circuitId === 'monaco'
              ? halfTrack + 5.2
              : (r === 0 ? 15.8 : r === 1 ? 27.5 : 41.0);
        const jitterOut = circuitId === 'monaco' ? 3.5 : r === 0 ? 10.5 : 22.0;
        const distOut = baseOut + rand() * jitterOut;
        const tx = s.point.x + s.right.x * side * distOut + (rand() - 0.5) * 6.5;
        const tz = s.point.z + s.right.z * side * distOut + (rand() - 0.5) * 6.5;

        // Keep Monaco trees out of the harbor water!
        if (circuitId === 'monaco' && (tx > 28 || tz < -242)) continue;
        if (
          !isClearOfTrack(
            tx,
            tz,
            halfTrack + (circuitId === 'monaco' ? 3.4 : circuitId === 'silverstone' ? 14.0 : 9.0)
          )
        ) {
          continue;
        }

        const scaleBase =
          circuitId === 'spa' ? 1.15 : circuitId === 'monaco' ? 0.72 : 0.95;
        buckets[cIdx].trees.push({
          x: tx,
          y: s.point.y,
          z: tz,
          scale: scaleBase + rand() * (circuitId === 'spa' ? 0.85 : 0.65),
          rotY: rand() * Math.PI * 2,
          tint: rand(),
        });
      }
    }
  }

  // 5. Realistic Architectural F1 Grandstands (placed cleanly on non-pit side & iconic corners)
  const nonPitSide = -pitSide;
  const standDefs =
    circuitId === 'silverstone'
      ? [
          { t: 0.025, side: nonPitSide, dist: 23.5, length: 72 },
          { t: 0.07, side: nonPitSide, dist: 23.5, length: 64 },
          { t: 0.28, side: -1, dist: 26.5, length: 62 },
          { t: 0.62, side: 1, dist: 26.5, length: 66 },
          { t: 0.86, side: -1, dist: 25.5, length: 58 },
        ]
      : circuitId === 'monaco'
        ? [
            { t: 0.02, side: nonPitSide, dist: 16.5, length: 54 },
            { t: 0.76, side: 1, dist: 15.5, length: 48 },
          ]
        : [
            { t: 0.025, side: nonPitSide, dist: 23.5, length: 72 },
            { t: 0.072, side: nonPitSide, dist: 23.5, length: 62 },
            { t: 0.36, side: nonPitSide, dist: 26.5, length: 60 },
            { t: 0.78, side: nonPitSide, dist: 26.0, length: 58 },
          ];

  const crowdColors = [
    0xdc2626,
    0x2563eb,
    0xea580c,
    0x059669,
    0xd97706,
    0xdbe2ea,
    0x0284c7,
    0x1e293b,
  ];

  const yAxis = new THREE.Vector3(0, 1, 0);
  const flagPlacements: { pos: THREE.Vector3; rotY: number; variant: number }[] = [];

  for (const def of standDefs) {
    const sampleIdx = Math.floor((((def.t % 1) + 1) % 1) * n) % n;
    const s = samples[sampleIdx];
    const cIdx = chunkIndexForT(s.t);
    const sx = s.point.x + s.right.x * def.side * def.dist;
    const sz = s.point.z + s.right.z * def.side * def.dist;
    if (track.isNearPitZone(sx, sz, 10)) continue;

    const standGroup = new THREE.Group();
    standGroup.position.set(sx, s.point.y, sz);
    const faceTrackRot =
      Math.atan2(s.tangent.x, s.tangent.z) + (def.side > 0 ? Math.PI : 0);
    standGroup.rotation.y = faceTrackRot;

    const tiers = 7;
    const tierStepX = 1.45;
    const tierStepY = 0.88;
    const baseHeight = 1.5;

    for (let tier = 0; tier < tiers; tier++) {
      const h = baseHeight + tier * tierStepY;
      const xPos = -tier * tierStepX;
      const tierGeo = new THREE.BoxGeometry(tierStepX + 0.15, h, def.length);
      const tierMesh = new THREE.Mesh(tierGeo, concreteStepMat);
      tierMesh.position.set(xPos, h * 0.5, 0);
      tierMesh.castShadow = castShadows;
      tierMesh.receiveShadow = true;
      standGroup.add(tierMesh);
      disposables.push(tierGeo);

      const riserGeo = new THREE.BoxGeometry(0.08, tierStepY * 0.72, def.length + 0.04);
      const riserMesh = new THREE.Mesh(riserGeo, concreteDarkMat);
      riserMesh.position.set(xPos + tierStepX * 0.52, h - tierStepY * 0.36, 0);
      standGroup.add(riserMesh);
      disposables.push(riserGeo);
    }

    const totalDepth = tiers * tierStepX;
    const topHeight = baseHeight + (tiers - 1) * tierStepY;
    const backWallGeo = new THREE.BoxGeometry(0.45, topHeight + 2.1, def.length + 0.4);
    const backWall = new THREE.Mesh(backWallGeo, concreteDarkMat);
    backWall.position.set(-totalDepth + 0.55, (topHeight + 2.1) * 0.5, 0);
    backWall.castShadow = castShadows;
    backWall.receiveShadow = true;
    standGroup.add(backWall);

    const sideWallGeo = new THREE.BoxGeometry(totalDepth + 0.6, topHeight + 1.2, 0.42);
    for (const endSign of [-1, 1]) {
      const sideWall = new THREE.Mesh(sideWallGeo, concreteDarkMat);
      sideWall.position.set(
        -totalDepth * 0.5 + 0.55,
        (topHeight + 1.2) * 0.5,
        endSign * (def.length * 0.5 + 0.1)
      );
      sideWall.castShadow = castShadows;
      sideWall.receiveShadow = true;
      standGroup.add(sideWall);
    }
    disposables.push(backWallGeo, sideWallGeo);

    const aisleZPositions = [-def.length * 0.31, 0, def.length * 0.31];
    const stairWidth = 2.05;
    const aisleLength = Math.hypot(totalDepth, tiers * tierStepY);
    const aislePitch = Math.atan2(tiers * tierStepY, totalDepth);

    const stairSlabGeo = new THREE.BoxGeometry(aisleLength, 0.24, stairWidth);
    const handrailGeo = new THREE.BoxGeometry(aisleLength, 0.07, 0.07);
    const railPostGeo = new THREE.BoxGeometry(0.06, 0.95, 0.06);
    disposables.push(stairSlabGeo, handrailGeo, railPostGeo);

    for (const az of aisleZPositions) {
      const stairMesh = new THREE.Mesh(stairSlabGeo, stairAisleMat);
      stairMesh.position.set(
        -totalDepth * 0.5 + 0.65,
        baseHeight + tiers * tierStepY * 0.5 - 0.15,
        az
      );
      stairMesh.rotation.z = -aislePitch;
      stairMesh.receiveShadow = true;
      standGroup.add(stairMesh);

      const hRail = new THREE.Mesh(handrailGeo, railingMat);
      hRail.position.set(
        -totalDepth * 0.5 + 0.65,
        baseHeight + tiers * tierStepY * 0.5 + 0.72,
        az
      );
      hRail.rotation.z = -aislePitch;
      standGroup.add(hRail);
    }

    const frontRailGeo = new THREE.BoxGeometry(0.07, 0.07, def.length);
    const frontRailTop = new THREE.Mesh(frontRailGeo, railingMat);
    frontRailTop.position.set(0.8, baseHeight + 0.96, 0);
    const frontRailMid = new THREE.Mesh(frontRailGeo, railingMat);
    frontRailMid.position.set(0.8, baseHeight + 0.52, 0);
    standGroup.add(frontRailTop, frontRailMid);
    disposables.push(frontRailGeo);

    const railPosts = Math.floor(def.length / 4.2);
    for (let rp = 0; rp <= railPosts; rp++) {
      const rz = -def.length * 0.49 + (rp / railPosts) * (def.length * 0.98);
      const post = new THREE.Mesh(railPostGeo, railingMat);
      post.position.set(0.8, baseHeight + 0.48, rz);
      standGroup.add(post);
    }

    const fasciaGeo = new THREE.BoxGeometry(0.24, 1.42, def.length);
    const fasciaMesh = new THREE.Mesh(fasciaGeo, bannerMat);
    fasciaMesh.position.set(0.88, 0.74, 0);
    standGroup.add(fasciaMesh);
    disposables.push(fasciaGeo);

    const roofWidth = totalDepth + 2.6;
    const roofY = topHeight + 4.35;
    const roofPitch = -0.15;

    const roofDeckGeo = new THREE.BoxGeometry(roofWidth, 0.22, def.length + 2.2);
    const roofDeck = new THREE.Mesh(roofDeckGeo, roofDeckMat);
    roofDeck.position.set(-totalDepth * 0.42, roofY, 0);
    roofDeck.rotation.z = roofPitch;
    roofDeck.castShadow = castShadows;
    roofDeck.receiveShadow = true;
    standGroup.add(roofDeck);

    const purlinGeo = new THREE.BoxGeometry(0.22, 0.34, def.length + 2.0);
    for (const px of [1.1, -totalDepth * 0.42, -totalDepth + 0.6]) {
      const py = roofY + (px + totalDepth * 0.42) * Math.tan(roofPitch) - 0.22;
      const purlin = new THREE.Mesh(purlinGeo, steelTrussMat);
      purlin.position.set(px, py, 0);
      purlin.castShadow = castShadows;
      standGroup.add(purlin);
    }

    const trussCount = Math.max(4, Math.floor(def.length / 9.2));
    const upperChordGeo = new THREE.BoxGeometry(roofWidth, 0.16, 0.16);
    const lowerChordGeo = new THREE.BoxGeometry(roofWidth * 0.94, 0.14, 0.14);
    const diagBraceGeo = new THREE.BoxGeometry(1.75, 0.1, 0.1);
    disposables.push(roofDeckGeo, purlinGeo, upperChordGeo, lowerChordGeo, diagBraceGeo);

    for (let tr = 0; tr <= trussCount; tr++) {
      const localZ = -def.length * 0.48 + (tr / trussCount) * (def.length * 0.96);

      const uChord = new THREE.Mesh(upperChordGeo, steelTrussMat);
      uChord.position.set(-totalDepth * 0.42, roofY - 0.18, localZ);
      uChord.rotation.z = roofPitch;
      uChord.castShadow = castShadows;
      standGroup.add(uChord);

      const lChord = new THREE.Mesh(lowerChordGeo, steelTrussMat);
      lChord.position.set(-totalDepth * 0.46, roofY - 0.88, localZ);
      lChord.rotation.z = roofPitch * 0.65;
      standGroup.add(lChord);

      for (let d = 0; d < 4; d++) {
        const dx = 0.2 - d * 2.55;
        const dy = roofY - 0.55 + (dx + totalDepth * 0.42) * Math.tan(roofPitch);
        const brace = new THREE.Mesh(diagBraceGeo, steelTrussMat);
        brace.position.set(dx, dy, localZ);
        brace.rotation.z = d % 2 === 0 ? 0.52 : -0.52;
        standGroup.add(brace);
      }

      const worldColPos = new THREE.Vector3(-totalDepth + 0.55, 5.7, localZ);
      worldColPos.applyAxisAngle(yAxis, faceTrackRot);
      worldColPos.add(standGroup.position);
      dummy.position.copy(worldColPos);
      dummy.rotation.set(0, faceTrackRot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      buckets[cIdx].struts.push(dummy.matrix.clone());
    }

    for (let tier = 0; tier < tiers; tier++) {
      const h = baseHeight + tier * tierStepY;
      const xLocal = -tier * tierStepX + 0.1;
      const seatSpacing = 1.25;
      const seatCount = Math.floor((def.length - 2.4) / seatSpacing);

      for (let seat = 0; seat < seatCount; seat++) {
        const zLocal = -def.length * 0.47 + seat * seatSpacing + (rand() - 0.5) * 0.24;
        let inAisle = false;
        for (const az of aisleZPositions) {
          if (Math.abs(zLocal - az) < stairWidth * 0.62) {
            inAisle = true;
            break;
          }
        }
        if (inAisle || rand() < 0.18) continue;

        const worldPos = new THREE.Vector3(xLocal, h, zLocal);
        worldPos.applyAxisAngle(yAxis, faceTrackRot);
        worldPos.add(standGroup.position);
        buckets[cIdx].spectators.push({
          pos: worldPos,
          rotY: faceTrackRot + (rand() - 0.5) * 0.25,
          color: crowdColors[Math.floor(rand() * crowdColors.length)],
        });
      }
    }

    // Collect flag pole anchors along every grandstand roof & front balustrade
    const flagCountOnStand = Math.max(4, Math.floor(def.length / 11));
    for (let fi = 0; fi <= flagCountOnStand; fi++) {
      const fz = -def.length * 0.44 + (fi / flagCountOnStand) * (def.length * 0.88);
      const localFlagPos = new THREE.Vector3(0.85, baseHeight + 1.0, fz);
      localFlagPos.applyAxisAngle(yAxis, faceTrackRot);
      localFlagPos.add(standGroup.position);
      flagPlacements.push({
        pos: localFlagPos,
        rotY: faceTrackRot + Math.PI * 0.5,
        variant: fi % 3 === 0 ? 0 : fi % 3 === 1 ? 1 : fi % 2 === 0 ? 2 : 3,
      });

      // Roofline national & team flags crowning every grandstand
      const localRoofFlag = new THREE.Vector3(-totalDepth * 0.82, roofY + 0.35, fz);
      localRoofFlag.applyAxisAngle(yAxis, faceTrackRot);
      localRoofFlag.add(standGroup.position);
      flagPlacements.push({
        pos: localRoofFlag,
        rotY: faceTrackRot + Math.PI * 0.5,
        variant: fi % 2 === 0 ? 0 : 3,
      });
    }

    // Hanging grandstand back-wall sponsor banner for rich architectural depth
    const backBannerGeo = new THREE.PlaneGeometry(def.length * 0.86, 1.85);
    const backBanner = new THREE.Mesh(backBannerGeo, bannerMat);
    backBanner.position.set(-totalDepth + 0.82, topHeight + 1.15, 0);
    backBanner.rotation.y = Math.PI / 2;
    standGroup.add(backBanner);
    disposables.push(backBannerGeo);

    buckets[cIdx].extraMeshes.push(standGroup);
  }

  // Build final GPU-Instanced Chunk Groups
  const chunks: SceneryChunk[] = [];
  const lowerCanopyTints =
    circuitId === 'spa' ? [0x4c6848, 0x3f5b3f, 0x55714e] : [0x6e8860, 0x627c57, 0x738c64];
  const midCanopyTints =
    circuitId === 'spa'
      ? [0x66845c, 0x5b7a52, 0x708f64, 0x7d9968]
      : [0x8fae76, 0x99b87c, 0x82a36e, 0xa2be7f];
  const topCanopyTints =
    circuitId === 'spa' ? [0x8ea972, 0x9ab47c, 0x819d68] : [0xb6cf8c, 0xc0d690, 0xa9c682];

  void sunDirection;

  for (let c = 0; c < CHUNK_COUNT; c++) {
    const b = buckets[c];
    const chunkGroup = new THREE.Group();

    if (b.barriers.length > 0) {
      const inst = new THREE.InstancedMesh(barrierGeo, barrierMat, b.barriers.length);
      inst.castShadow = castShadows;
      inst.receiveShadow = true;
      b.barriers.forEach((item, idx) => {
        dummy.position.copy(item.pos);
        dummy.rotation.set(0, item.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        color.setHex(item.colorHex);
        inst.setColorAt(idx, color);
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      chunkGroup.add(inst);
    }

    if (b.poles.length > 0) {
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, b.poles.length);
      poleInst.castShadow = castShadows;
      b.poles.forEach((m, idx) => poleInst.setMatrixAt(idx, m));
      poleInst.instanceMatrix.needsUpdate = true;
      poleInst.computeBoundingSphere();
      chunkGroup.add(poleInst);

      const lampInst = new THREE.InstancedMesh(lampGeo, lampMat, b.lamps.length);
      b.lamps.forEach((m, idx) => lampInst.setMatrixAt(idx, m));
      lampInst.instanceMatrix.needsUpdate = true;
      lampInst.computeBoundingSphere();
      chunkGroup.add(lampInst);
    }

    if (b.cones.length > 0) {
      const coneInst = new THREE.InstancedMesh(coneGeo, coneMat, b.cones.length);
      b.cones.forEach((p, idx) => {
        dummy.position.copy(p);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        coneInst.setMatrixAt(idx, dummy.matrix);
      });
      coneInst.instanceMatrix.needsUpdate = true;
      coneInst.computeBoundingSphere();
      chunkGroup.add(coneInst);
    }

    if (b.trees.length > 0) {
      const tc = b.trees.length;
      const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, tc);
      const branchInst = new THREE.InstancedMesh(branchGeo, trunkMat, tc * 2);
      const foliageInst = new THREE.InstancedMesh(leafClusterGeo, foliageMat, tc * 4);

      trunkInst.castShadow = castShadows;
      trunkInst.receiveShadow = true;
      foliageInst.castShadow = castShadows;
      foliageInst.receiveShadow = true;

      b.trees.forEach((t, idx) => {
        const s = t.scale;
        const baseY = t.y;
        const cosR = Math.cos(t.rotY);
        const sinR = Math.sin(t.rotY);

        dummy.position.set(t.x, baseY + 2.55 * s - 0.14, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(idx, dummy.matrix);

        for (let br = 0; br < 2; br++) {
          const sideSign = br === 0 ? 1 : -1;
          const ox = sideSign * 0.62 * s;
          dummy.position.set(t.x + ox * cosR, baseY + 4.15 * s, t.z - ox * sinR);
          dummy.rotation.set(0.1 * sideSign, t.rotY, -sideSign * 0.56);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          branchInst.setMatrixAt(idx * 2 + br, dummy.matrix);
        }

        const fBase = idx * 4;

        dummy.position.set(t.x, baseY + 5.25 * s, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(s * 1.18, s * 0.92, s * 1.18);
        dummy.updateMatrix();
        foliageInst.setMatrixAt(fBase, dummy.matrix);
        color.setHex(lowerCanopyTints[idx % lowerCanopyTints.length]);
        foliageInst.setColorAt(fBase, color);

        for (let lobe = 0; lobe < 2; lobe++) {
          const sideSign = lobe === 0 ? 1 : -1;
          const lx = sideSign * 1.45 * s;
          const lz = (lobe === 0 ? 0.72 : -0.68) * s;
          dummy.position.set(
            t.x + lx * cosR - lz * sinR,
            baseY + (5.95 + lobe * 0.45) * s,
            t.z + lx * sinR + lz * cosR
          );
          dummy.rotation.set(0.08 * sideSign, t.rotY + 1.2 + lobe * 1.7, 0);
          dummy.scale.set(s * 0.98, s * 0.92, s * 0.98);
          dummy.updateMatrix();
          foliageInst.setMatrixAt(fBase + 1 + lobe, dummy.matrix);
          color.setHex(midCanopyTints[(idx + lobe) % midCanopyTints.length]);
          foliageInst.setColorAt(fBase + 1 + lobe, color);
        }

        dummy.position.set(
          t.x + 0.25 * s * cosR,
          baseY + 7.65 * s,
          t.z - 0.25 * s * sinR
        );
        dummy.rotation.set(0, t.rotY + 2.1, 0);
        dummy.scale.set(s * 0.96, s * 0.98, s * 0.96);
        dummy.updateMatrix();
        foliageInst.setMatrixAt(fBase + 3, dummy.matrix);
        color.setHex(topCanopyTints[idx % topCanopyTints.length]);
        foliageInst.setColorAt(fBase + 3, color);
      });

      for (const inst of [trunkInst, branchInst, foliageInst]) {
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();
        chunkGroup.add(inst);
      }
    }

    let spectatorMesh: THREE.InstancedMesh | null = null;
    if (b.spectators.length > 0) {
      const spInst = new THREE.InstancedMesh(spectatorGeo, spectatorMat, b.spectators.length);
      spInst.receiveShadow = true;
      b.spectators.forEach((sp, idx) => {
        dummy.position.copy(sp.pos);
        dummy.rotation.set(0, sp.rotY, 0);
        dummy.scale.set(1, 0.88 + (idx % 3) * 0.12, 1);
        dummy.updateMatrix();
        spInst.setMatrixAt(idx, dummy.matrix);
        color.setHex(sp.color);
        spInst.setColorAt(idx, color);
      });
      spInst.instanceMatrix.needsUpdate = true;
      if (spInst.instanceColor) spInst.instanceColor.needsUpdate = true;
      spInst.computeBoundingSphere();
      chunkGroup.add(spInst);
      spectatorMesh = spInst;
    }

    if (b.struts.length > 0) {
      const strutInst = new THREE.InstancedMesh(strutGeo, steelTrussMat, b.struts.length);
      strutInst.castShadow = castShadows;
      b.struts.forEach((m, idx) => strutInst.setMatrixAt(idx, m));
      strutInst.instanceMatrix.needsUpdate = true;
      strutInst.computeBoundingSphere();
      chunkGroup.add(strutInst);
    }

    for (const extra of b.extraMeshes) {
      chunkGroup.add(extra);
    }

    group.add(chunkGroup);
    chunks.push({
      index: c,
      centerT: (c + 0.5) / CHUNK_COUNT,
      group: chunkGroup,
      spectatorMesh,
      streamFactor: 1.0,
    });
  }

  // =========================================================================
  // 6. ANIMATED WAVING COUNTRY & TEAM FLAGS (Grandstands + Trackside Catch Fences on ALL 5 Circuits)
  // =========================================================================
  const fenceFlagStep = Math.max(8, Math.round(n / 18));
  for (let i = 0; i < n; i += fenceFlagStep) {
    const s = samples[i];
    const side = i % 2 === 0 ? nonPitSide : -nonPitSide;
    if (s.isPitOpenZone && side === pitSide) continue;
    const fx = s.point.x + s.right.x * side * (wallOffset + 0.55);
    const fz = s.point.z + s.right.z * side * (wallOffset + 0.55);
    if (!isClearOfTrack(fx, fz, halfTrack + (isStreet ? 1.1 : 3.0))) continue;
    const trackYaw = Math.atan2(s.tangent.x, s.tangent.z);
    flagPlacements.push({
      pos: new THREE.Vector3(fx, s.point.y + 3.2, fz),
      rotY: trackYaw + 0.35,
      variant: (i / fenceFlagStep) % 4,
    });
  }

  const flagTimeUniform = { value: 0 };
  if (flagPlacements.length > 0) {
    const flagPoleGeo = new THREE.CylinderGeometry(0.032, 0.042, 3.6, 6);
    flagPoleGeo.translate(0, 1.8, 0);
    const flagPoleInst = new THREE.InstancedMesh(flagPoleGeo, railingMat, flagPlacements.length);
    flagPlacements.forEach((fp, idx) => {
      dummy.position.copy(fp.pos);
      dummy.rotation.set(0, fp.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      flagPoleInst.setMatrixAt(idx, dummy.matrix);
    });
    flagPoleInst.instanceMatrix.needsUpdate = true;
    flagPoleInst.frustumCulled = false;
    staticGroup.add(flagPoleInst);
    disposables.push(flagPoleGeo);

    // Subdivided cloth plane anchored cleanly at x = 0 (pole edge), waving smoothly in the wind on GPU!
    const flagClothGeo = new THREE.PlaneGeometry(2.2, 1.35, 10, 3);
    flagClothGeo.translate(1.12, 2.92, 0);
    disposables.push(flagClothGeo);

    const variantKeys: ('country' | 'teamA' | 'teamB' | 'checkered')[] = [
      'country',
      'teamA',
      'teamB',
      'checkered',
    ];
    variantKeys.forEach((vKey, vIdx) => {
      const subset = flagPlacements.filter((fp) => Math.floor(fp.variant) % 4 === vIdx);
      if (subset.length === 0) return;

      const fTex = createCircuitFlagTexture(vKey, circuitId);
      fTex.anisotropy = textures.maxAniso;
      const fMat = new THREE.MeshStandardMaterial({
        map: fTex,
        roughness: 0.72,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      fMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = flagTimeUniform;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uTime;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float pin = clamp(uv.x, 0.0, 1.0);
            float phase = 0.0;
            #ifdef USE_INSTANCING
              phase = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;
            #endif
            float wave1 = sin(uTime * 5.4 - pin * 6.5 + phase) * 0.24 * pin;
            float wave2 = cos(uTime * 8.2 - pin * 10.2 + phase * 1.7 + uv.y * 2.4) * 0.07 * pin;
            transformed.z += wave1 + wave2;
            transformed.y += sin(uTime * 4.1 - pin * 4.8 + phase) * 0.06 * pin;`
          );
      };

      const flagInst = new THREE.InstancedMesh(flagClothGeo, fMat, subset.length);
      subset.forEach((fp, idx) => {
        dummy.position.copy(fp.pos);
        dummy.rotation.set(0, fp.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        flagInst.setMatrixAt(idx, dummy.matrix);
      });
      flagInst.instanceMatrix.needsUpdate = true;
      flagInst.frustumCulled = false;
      staticGroup.add(flagInst);
      disposables.push(fTex, fMat);
    });
  }

  // =========================================================================
  // 7. LIT CITY SKYSCRAPERS WITH WARM/COOL/CYAN EMISSIVE WINDOWS + BLINKING ROOFTOP BEACONS
  // =========================================================================
  const skylineRng = (seed: number) => {
    const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const skylineGeo = new THREE.BoxGeometry(1, 1, 1);

  const skyBldCanvas = document.createElement('canvas');
  skyBldCanvas.width = 256;
  skyBldCanvas.height = 512;
  const sbCtx = skyBldCanvas.getContext('2d')!;

  const skyEmissiveCanvas = document.createElement('canvas');
  skyEmissiveCanvas.width = 256;
  skyEmissiveCanvas.height = 512;
  const seCtx = skyEmissiveCanvas.getContext('2d')!;

  // Dark steel-glass modern architectural skyscraper facade
  sbCtx.fillStyle = '#242c38';
  sbCtx.fillRect(0, 0, 256, 512);
  seCtx.fillStyle = '#000000';
  seCtx.fillRect(0, 0, 256, 512);

  // Subtle vertical architectural mullions & floor slabs
  sbCtx.fillStyle = '#1b222c';
  for (let x = 0; x < 256; x += 32) sbCtx.fillRect(x, 0, 4, 512);
  for (let y = 0; y < 512; y += 16) sbCtx.fillRect(0, y, 256, 3);

  const litPalette = ['#ffd57a', '#ffebb0', '#e6f1ff', '#7ee8fa', '#ffe08a'];
  for (let wy = 5; wy < 504; wy += 16) {
    // Occasional dark mechanical floor
    if (wy % 144 === 5) continue;
    const floorLitBias = 0.34 + skylineRng(wy * 3.7) * 0.36;
    for (let wx = 6; wx < 248; wx += 16) {
      const rVal = skylineRng(wx * 13.3 + wy * 7.1);
      if (rVal < floorLitBias) {
        const colHex = litPalette[Math.floor(skylineRng(wx * 29 + wy * 19) * litPalette.length)];
        sbCtx.fillStyle = colHex;
        sbCtx.fillRect(wx, wy, 10, 9);
        seCtx.fillStyle = colHex;
        seCtx.fillRect(wx, wy, 10, 9);
      } else {
        sbCtx.fillStyle = rVal > 0.8 ? '#394658' : '#18202b';
        sbCtx.fillRect(wx, wy, 10, 9);
      }
    }
  }

  const skyBldTex = new THREE.CanvasTexture(skyBldCanvas);
  skyBldTex.wrapS = THREE.RepeatWrapping;
  skyBldTex.wrapT = THREE.RepeatWrapping;
  skyBldTex.colorSpace = THREE.SRGBColorSpace;

  const skyBldEmissiveTex = new THREE.CanvasTexture(skyEmissiveCanvas);
  skyBldEmissiveTex.wrapS = THREE.RepeatWrapping;
  skyBldEmissiveTex.wrapT = THREE.RepeatWrapping;
  skyBldEmissiveTex.colorSpace = THREE.SRGBColorSpace;

  const skylineMat = new THREE.MeshStandardMaterial({
    map: skyBldTex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: skyBldEmissiveTex,
    emissiveIntensity: 0.72,
    roughness: 0.52,
    metalness: 0.28,
    envMapIntensity: 0.32,
  });
  disposables.push(skylineGeo, skyBldTex, skyBldEmissiveTex, skylineMat);

  const skylineMatrices: { mat: THREE.Matrix4; shade: number }[] = [];
  const beaconPositions: number[] = [];
  const beaconPhases: number[] = [];
  // Only render urban skyline on Monaco (Mediterranean city) & distant Interlagos (São Paulo)!
  // Natural GP circuits (Spa, Monza, Silverstone) get authentic forested 3D mountains/hills instead.
  const towerCount =
    circuitId === 'monaco' ? 68 : circuitId === 'interlagos' ? 46 : 0;
  const skylineBaseRadius = circuitId === 'interlagos' ? 690 : 455;
  for (let i = 0; i < towerCount; i++) {
    const angle = (i / towerCount) * Math.PI * 2 + (skylineRng(i * 3.1) - 0.5) * 0.04;
    // Keep Monaco's southern harbor open to the sea
    if (circuitId === 'monaco' && Math.sin(angle) < -0.25) continue;
    // Cluster city skyscrapers in realistic urban districts around the horizon
    const cluster = Math.sin(angle * 3.0 + 0.8) * 0.5 + 0.5;
    if (cluster < 0.28 && circuitId !== 'monaco') continue;

    const r = skylineBaseRadius + skylineRng(i * 5.7) * 145;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const w = 16 + skylineRng(i * 7.3) * 26;
    const d = 14 + skylineRng(i * 9.1) * 24;
    const h = 28 + cluster * (circuitId === 'interlagos' ? 62 : 76) + skylineRng(i * 11.9) * 48;

    dummy.position.set(x, h * 0.5 - 3.0, z);
    dummy.rotation.set(0, -angle + (skylineRng(i * 13.7) - 0.5) * 0.5, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    skylineMatrices.push({
      mat: dummy.matrix.clone(),
      shade: 0.72 + skylineRng(i * 17.3) * 0.34,
    });

    // Subtle aviation warning beacons only on Monaco tall towers
    if (circuitId === 'monaco' && h > 64) {
      beaconPositions.push(x, h - 1.5, z);
      beaconPhases.push(skylineRng(i * 23.1) * Math.PI * 2);
    }
  }

  // Authentic Layered 3D Horizon Mountains & Forested Hills (Spa Ardennes, Monza Pre-Alps, Silverstone Downs, Monaco Cliffs)
  const buildHorizonRing = (
    innerR: number,
    outerR: number,
    maxHeight: number,
    ridgeFreq: number,
    colorHex: number,
    seedOffset: number,
    skipSouthHarbor: boolean
  ) => {
    const segs = 120;
    const posArr = new Float32Array((segs + 1) * 2 * 3);
    const idxArr: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = u * Math.PI * 2;
      const harborCut = skipSouthHarbor && Math.sin(a) < -0.15 ? 0.0 : 1.0;
      const n1 = Math.sin(a * ridgeFreq + seedOffset) * 0.5 + 0.5;
      const n2 = Math.sin(a * (ridgeFreq * 2.13) + seedOffset * 1.9) * 0.5 + 0.5;
      const n3 = Math.cos(a * (ridgeFreq * 3.7) - seedOffset * 0.7) * 0.5 + 0.5;
      const h = (14 + maxHeight * (n1 * 0.55 + n2 * 0.3 + n3 * 0.15)) * harborCut;
      const baseX = Math.cos(a) * innerR;
      const baseZ = Math.sin(a) * innerR;
      const peakX = Math.cos(a) * outerR;
      const peakZ = Math.sin(a) * outerR;
      const v = i * 2;
      posArr[v * 3] = baseX;
      posArr[v * 3 + 1] = -8;
      posArr[v * 3 + 2] = baseZ;
      posArr[(v + 1) * 3] = peakX;
      posArr[(v + 1) * 3 + 1] = h;
      posArr[(v + 1) * 3 + 2] = peakZ;
      if (i < segs) {
        idxArr.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setIndex(idxArr);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.1,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mat);
  };

  if (circuitId === 'spa') {
    buildHorizonRing(540, 740, 92, 6, 0x3b5239, 0.4, false);
    buildHorizonRing(720, 980, 155, 4, 0x455a5e, 1.8, false);
  } else if (circuitId === 'monza') {
    buildHorizonRing(590, 790, 56, 7, 0x496144, 1.1, false);
    buildHorizonRing(760, 1080, 175, 5, 0x627386, 2.7, false);
  } else if (circuitId === 'silverstone') {
    buildHorizonRing(560, 780, 38, 6, 0x566a4e, 0.9, false);
    buildHorizonRing(740, 1020, 62, 4, 0x607268, 2.2, false);
  } else if (circuitId === 'interlagos') {
    buildHorizonRing(560, 760, 54, 5, 0x485d46, 0.3, false);
    buildHorizonRing(790, 1060, 88, 3, 0x5e6e78, 1.5, false);
  } else if (circuitId === 'monaco') {
    buildHorizonRing(480, 680, 128, 5, 0x6c7268, 0.8, true);
  }

  // Trackside Red/White FIA Safety Tire Stacks on high-curvature outer corners (non-street)
  if (!isStreet) {
    const tireStackGeo = new THREE.CylinderGeometry(0.46, 0.46, 1.15, 10);
    const tireStackMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.14,
    });
    const tireMatrices: THREE.Matrix4[] = [];
    const tireColors: number[] = [];
    const stackStep = Math.max(2, Math.round(n / 180));
    for (let i = 0; i < n; i += stackStep) {
      const s = samples[i];
      if (Math.abs(s.curvature) < 0.0085 || s.isPitOpenZone) continue;
      const outSide = s.curvature >= 0 ? -1 : 1;
      const lat = outSide * (wallOffset - 0.65);
      const tx = s.point.x + s.right.x * lat;
      const tz = s.point.z + s.right.z * lat;
      dummy.position.set(tx, s.point.y + 0.56, tz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireMatrices.push(dummy.matrix.clone());
      tireColors.push((i / stackStep) % 2 === 0 ? 0xdc2626 : 0xf1f5f9);
    }
    if (tireMatrices.length > 0) {
      const tireInst = new THREE.InstancedMesh(tireStackGeo, tireStackMat, tireMatrices.length);
      tireMatrices.forEach((m, idx) => {
        tireInst.setMatrixAt(idx, m);
        color.setHex(tireColors[idx]);
        tireInst.setColorAt(idx, color);
      });
      tireInst.instanceMatrix.needsUpdate = true;
      if (tireInst.instanceColor) tireInst.instanceColor.needsUpdate = true;
      tireInst.frustumCulled = false;
      staticGroup.add(tireInst);
      disposables.push(tireStackGeo, tireStackMat);
    }
  }

  // Subtle 3D Trackside Grass Tufts along outer runoff verges (hidden on Low tier)
  let grassTuftsMesh: THREE.InstancedMesh | null = null;
  if (!isStreet) {
    const tuftBladeA = new THREE.PlaneGeometry(0.62, 0.34);
    const tuftBladeB = new THREE.PlaneGeometry(0.62, 0.34);
    tuftBladeB.rotateY(Math.PI * 0.5);
    const tuftGeo = mergeSimpleGeometries([tuftBladeA, tuftBladeB]);
    tuftBladeA.dispose();
    tuftBladeB.dispose();
    const tuftMat = new THREE.MeshStandardMaterial({
      color: circuitId === 'spa' ? 0x3b5832 : 0x4b6938,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const tuftStep = Math.max(2, Math.round(n / 130));
    const tuftMats: THREE.Matrix4[] = [];
    for (let i = 0; i < n; i += tuftStep) {
      const s = samples[i];
      for (const side of [-1, 1]) {
        if (s.isPitOpenZone && side === pitSide) continue;
        const lat = side * (halfTrack + 2.35 + skylineRng(i * 1.9 + side) * 1.5);
        const gx = s.point.x + s.right.x * lat;
        const gz = s.point.z + s.right.z * lat;
        dummy.position.set(gx, s.point.y + 0.14, gz);
        dummy.rotation.set(0, skylineRng(i * 3.7 + side) * Math.PI, 0);
        const sc = 0.75 + skylineRng(i * 5.3 + side) * 0.65;
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        tuftMats.push(dummy.matrix.clone());
      }
    }
    if (tuftMats.length > 0) {
      grassTuftsMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftMats.length);
      tuftMats.forEach((m, idx) => grassTuftsMesh!.setMatrixAt(idx, m));
      grassTuftsMesh.instanceMatrix.needsUpdate = true;
      grassTuftsMesh.frustumCulled = false;
      staticGroup.add(grassTuftsMesh);
      disposables.push(tuftGeo, tuftMat);
    }
  }

  if (skylineMatrices.length > 0) {
    const skylineInst = new THREE.InstancedMesh(
      skylineGeo,
      skylineMat,
      skylineMatrices.length
    );
    skylineMatrices.forEach((entry, idx) => {
      skylineInst.setMatrixAt(idx, entry.mat);
      color.setRGB(entry.shade * 0.88, entry.shade * 0.93, entry.shade);
      skylineInst.setColorAt(idx, color);
    });
    skylineInst.instanceMatrix.needsUpdate = true;
    if (skylineInst.instanceColor) skylineInst.instanceColor.needsUpdate = true;
    skylineInst.frustumCulled = false;
    group.add(skylineInst);
  }

  const beaconUniforms = {
    uTime: { value: 0 },
  };
  if (beaconPositions.length > 0) {
    const beaconGeo = new THREE.BufferGeometry();
    beaconGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(beaconPositions, 3)
    );
    beaconGeo.setAttribute(
      'aPhase',
      new THREE.Float32BufferAttribute(beaconPhases, 1)
    );
    const beaconMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: beaconUniforms,
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vPulse;
        void main() {
          vPulse = smoothstep(-0.1, 0.85, sin(uTime * 2.8 + aPhase));
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp((1400.0 / max(10.0, -mvPos.z)) * (0.65 + 0.55 * vPulse), 2.5, 11.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying float vPulse;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float d = length(uv);
          if (d > 0.5) discard;
          float glow = exp(-d * d * 18.0);
          float core = smoothstep(0.24, 0.04, d);
          vec3 col = mix(vec3(1.0, 0.08, 0.05), vec3(1.0, 0.65, 0.55), core);
          gl_FragColor = vec4(col, (glow * 0.75 + core * 0.55) * (0.25 + 0.75 * vPulse));
        }
      `,
    });
    const beaconPoints = new THREE.Points(beaconGeo, beaconMat);
    beaconPoints.frustumCulled = false;
    group.add(beaconPoints);
    disposables.push(beaconGeo, beaconMat);
  }

  let lodDrawAhead = 0.36;
  let lodDrawBehind = 0.16;

  return {
    group,
    floodlightPositions,
    setFloodlightIntensity: (strength: number) => {
      const s = THREE.MathUtils.clamp(strength, 0, 1);
      lampMat.emissiveIntensity = 0.32 + s * 1.95;
      volConeUniforms.uStrength.value = s;
      if (volConeInst) {
        volConeInst.visible = s > 0.05;
      }
      // Brighten lit city skyscraper windows only in overcast/rain/sunset; subtle daylight reflection in midday
      skylineMat.emissiveIntensity =
        circuitId === 'interlagos' ? 0.08 + s * 0.35 : 0.14 + s * 0.82;
    },
    setLodProfile: (drawAhead: number, drawBehind: number, showSpectators: boolean) => {
      lodDrawAhead = drawAhead;
      lodDrawBehind = drawBehind;
      if (grassTuftsMesh) {
        grassTuftsMesh.visible = showSpectators;
      }
      for (const chunk of chunks) {
        if (chunk.spectatorMesh) {
          chunk.spectatorMesh.visible = showSpectators;
        }
      }
    },
    update: (time: number, playerTrackT: number, dt: number) => {
      crowdTimeUniform.value = time;
      flagTimeUniform.value = time;
      beaconUniforms.uTime.value = time;
      windTimeUniform.value = time;

      // Subtle Mediterranean harbor shimmer on Monaco
      if (marinaWaterTex) {
        marinaWaterTex.offset.x = (time * 0.012) % 1;
        marinaWaterTex.offset.y = (time * 0.008) % 1;
      }

      // Progressive trackside streaming (honors active GPU Tier draw distance!)
      const wrappedPlayerT = ((playerTrackT % 1) + 1) % 1;
      for (const chunk of chunks) {
        let delta = chunk.centerT - wrappedPlayerT;
        if (delta > 0.5) delta -= 1.0;
        if (delta < -0.5) delta += 1.0;

        const shouldBeActive = delta >= -lodDrawBehind && delta <= lodDrawAhead;
        if (shouldBeActive) {
          if (!chunk.group.visible) {
            chunk.group.visible = true;
            chunk.streamFactor = delta > lodDrawAhead * 0.55 ? 0.01 : 1.0;
          }
          chunk.streamFactor = THREE.MathUtils.damp(chunk.streamFactor, 1.0, 6.0, dt);
          chunk.group.position.y = (1.0 - chunk.streamFactor) * -2.2;
        } else {
          chunk.group.visible = false;
          chunk.streamFactor = 0.0;
        }
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
