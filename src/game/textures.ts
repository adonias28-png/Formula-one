import * as THREE from 'three';
import { TeamLivery } from './types';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltPuddleMap: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  carbonNormal: THREE.CanvasTexture;
  carPanelNormal: THREE.CanvasTexture;
  curbMap: THREE.CanvasTexture;
  curbNormal: THREE.CanvasTexture;
  tireSidewallMap: THREE.CanvasTexture;
  tireTreadMap: THREE.CanvasTexture;
  tireTreadNormal: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  grassNormal: THREE.CanvasTexture;
  vergeRunoffMap: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
  gravelNormal: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  creviceAoMap: THREE.CanvasTexture;
  particleSoftMap: THREE.CanvasTexture;
  bannerMap: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  barkNormal: THREE.CanvasTexture;
  foliageMap: THREE.CanvasTexture;
  foliageNormal: THREE.CanvasTexture;
  wallMap: THREE.CanvasTexture;
  catchFenceMap: THREE.CanvasTexture;
  wheelDisplayMap: THREE.CanvasTexture;
  maxAniso: number;
  setAnisotropy: (level: number) => void;
  dispose: () => void;
}

/** Deterministic fast PRNG for crisp repeatable textures */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Convert a grayscale heightfield Float32Array into a tangent-space normal CanvasTexture */
function heightToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  repeatX = 1,
  repeatY = 1,
  maxAniso = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function createAsphaltTextures(maxAniso: number) {
  // 1024x1024 seamless ultra-fine micro-aggregate tarmac tile (tiled at ~3m x 3m on track -> ~3mm pebbles!)
  const size = 1024;
  const rand = mulberry32(4219);
  const heights = new Float32Array(size * size);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  // Seamless micro-pebble noise grid (128x128 tileable) for tight crushed basalt aggregate
  const gN = 128;
  const pebbleGrid = new Float32Array(gN * gN);
  for (let i = 0; i < pebbleGrid.length; i++) pebbleGrid[i] = rand();

  const samplePebble = (x: number, y: number, scale: number): number => {
    const gx = ((x / scale) % gN + gN) % gN;
    const gy = ((y / scale) % gN + gN) % gN;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % gN;
    const y1 = (y0 + 1) % gN;
    const fx = gx - x0;
    const fy = gy - y0;
    const n00 = pebbleGrid[y0 * gN + x0];
    const n10 = pebbleGrid[y0 * gN + x1];
    const n01 = pebbleGrid[y1 * gN + x0];
    const n11 = pebbleGrid[y1 * gN + x1];
    return (n00 + (n10 - n00) * fx) * (1 - fy) + (n01 + (n11 - n01) * fx) * fy;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;

      // Dense, razor-sharp salt-and-pepper micro-aggregate (1px grit + 2.5px crushed stone + 6px subtle tonal variation)
      const g1 = rand();
      const g2 = rand();
      const fineSaltPepper = (g1 * 0.62 + g2 * 0.38) - 0.5;
      const stone2px = samplePebble(x, y, 2.5) - 0.5;
      const stone6px = samplePebble(x + 37, y + 53, 8.0) - 0.5;

      // Crisp quartz/granite flecks & dark bitumen binder pockets
      const mineralSpeck = g1 > 0.945 ? 14 : g1 > 0.88 ? 6 : g1 < 0.08 ? -9 : 0;
      const grain = fineSaltPepper * 0.55 + stone2px * 0.32 + stone6px * 0.13;

      heights[idx] = Math.max(0, Math.min(1, 0.5 + fineSaltPepper * 0.58 + stone2px * 0.42));

      // Dry charcoal tarmac base #232529 (35, 37, 41) with ultra-fine high-frequency stone aggregate
      const baseR = 35 + grain * 18 + mineralSpeck;
      const baseG = 37 + grain * 18 + mineralSpeck;
      const baseB = 41 + grain * 19 + mineralSpeck;
      aImg.data[p] = Math.max(14, Math.min(255, Math.round(baseR)));
      aImg.data[p + 1] = Math.max(15, Math.min(255, Math.round(baseG)));
      aImg.data[p + 2] = Math.max(18, Math.min(255, Math.round(baseB)));
      aImg.data[p + 3] = 255;

      // High-frequency stone roughness variation (0.80 - 0.96 dry matte mineral finish)
      const roughVal = Math.max(
        198,
        Math.min(250, Math.round(228 - mineralSpeck * 1.4 + fineSaltPepper * 22 + stone2px * 14))
      );
      rImg.data[p] = roughVal;
      rImg.data[p + 1] = roughVal;
      rImg.data[p + 2] = roughVal;
      rImg.data[p + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const asphaltMap = new THREE.CanvasTexture(albedoCanvas);
  asphaltMap.wrapS = THREE.RepeatWrapping;
  asphaltMap.wrapT = THREE.RepeatWrapping;
  asphaltMap.colorSpace = THREE.SRGBColorSpace;
  asphaltMap.anisotropy = maxAniso;

  const asphaltRoughness = new THREE.CanvasTexture(roughCanvas);
  asphaltRoughness.wrapS = THREE.RepeatWrapping;
  asphaltRoughness.wrapT = THREE.RepeatWrapping;
  asphaltRoughness.colorSpace = THREE.NoColorSpace;
  asphaltRoughness.anisotropy = maxAniso;

  // Full 1024x1024 tight micro-aggregate normal map so close-up asphalt pebbles look razor sharp
  const asphaltNormal = heightToNormalTexture(heights, size, 1.55, 1, 1, maxAniso);

  // Procedural seamless wet-track Puddle Distribution Mask (512x512 linear)
  // Ultra-smooth organic multi-octave gradient (ZERO harsh leopard-print spots or stripes)
  const pSize = 512;
  const pCanvas = document.createElement('canvas');
  pCanvas.width = pSize;
  pCanvas.height = pSize;
  const pCtx = pCanvas.getContext('2d')!;
  const pImg = pCtx.createImageData(pSize, pSize);

  const gridN = 8;
  const pRand = mulberry32(5099);
  const grid = new Float32Array(gridN * gridN);
  for (let i = 0; i < grid.length; i++) grid[i] = pRand();

  const sampleTileNoise = (nx: number, ny: number, freq: number): number => {
    const gx = ((nx * freq) % gridN + gridN) % gridN;
    const gy = ((ny * freq) % gridN + gridN) % gridN;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % gridN;
    const y1 = (y0 + 1) % gridN;
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = grid[y0 * gridN + x0];
    const n10 = grid[y0 * gridN + x1];
    const n01 = grid[y1 * gridN + x0];
    const n11 = grid[y1 * gridN + x1];
    const top = n00 + (n10 - n00) * sx;
    const bot = n01 + (n11 - n01) * sx;
    return top + (bot - top) * sy;
  };

  for (let y = 0; y < pSize; y++) {
    const ny = y / pSize;
    for (let x = 0; x < pSize; x++) {
      const nx = x / pSize;
      // Gentle broad domain warp for wide, continuous, natural drainage sheen
      const warpX = (sampleTileNoise(nx + 0.31, ny + 0.17, 2) - 0.5) * 0.22;
      const warpY = (sampleTileNoise(nx + 0.73, ny + 0.59, 2) - 0.5) * 0.22;
      const wx = nx + warpX;
      const wy = ny + warpY;

      const fbm =
        sampleTileNoise(wx, wy, 2) * 0.62 +
        sampleTileNoise(wx + 0.23, wy + 0.61, 4) * 0.28 +
        sampleTileNoise(wx + 0.57, wy + 0.13, 8) * 0.1;

      // Soft continuous gradient (never binary/spotted holes)
      const t = Math.max(0, Math.min(1, (fbm - 0.26) / 0.52));
      const smoothGrad = t * t * (3 - 2 * t);
      const val = Math.round(smoothGrad * 255);
      const idx = (y * pSize + x) * 4;
      pImg.data[idx] = val;
      pImg.data[idx + 1] = val;
      pImg.data[idx + 2] = val;
      pImg.data[idx + 3] = 255;
    }
  }
  pCtx.putImageData(pImg, 0, 0);
  const asphaltPuddleMap = new THREE.CanvasTexture(pCanvas);
  asphaltPuddleMap.wrapS = THREE.RepeatWrapping;
  asphaltPuddleMap.wrapT = THREE.RepeatWrapping;
  asphaltPuddleMap.colorSpace = THREE.NoColorSpace;
  asphaltPuddleMap.anisotropy = maxAniso;

  return { asphaltMap, asphaltNormal, asphaltRoughness, asphaltPuddleMap };
}

function createCarbonTextures(maxAniso: number) {
  const size = 256;
  const heights = new Float32Array(size * size);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const cell = 12; // sharp, high-contrast 2x2 diagonal twill weave
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      const lx = (x % cell) / cell;
      const ly = (y % cell) / cell;

      // Authentic 2x2 diagonal twill weave
      const twill = (cx + cy) % 4;
      const isWarp = twill < 2;

      const arch = isWarp ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
      const cross = isWarp
        ? 0.72 + 0.28 * Math.sin(ly * Math.PI)
        : 0.72 + 0.28 * Math.sin(lx * Math.PI);
      const fiber = Math.pow(arch, 0.75) * cross;

      heights[y * size + x] = fiber;

      // Deep charcoal-black carbon hollows contrasted with crisp silver-graphite fiber crests
      const shade = isWarp
        ? Math.round(11 + fiber * 54)
        : Math.round(8 + fiber * 30);
      const idx = (y * size + x) * 4;
      img.data[idx] = shade;
      img.data[idx + 1] = shade + 2;
      img.data[idx + 2] = shade + 5;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const carbonMap = new THREE.CanvasTexture(canvas);
  carbonMap.wrapS = THREE.RepeatWrapping;
  carbonMap.wrapT = THREE.RepeatWrapping;
  carbonMap.repeat.set(10, 10);
  carbonMap.colorSpace = THREE.SRGBColorSpace;
  carbonMap.anisotropy = maxAniso;

  const carbonNormal = heightToNormalTexture(heights, size, 2.4, 10, 10, maxAniso);
  return { carbonMap, carbonNormal };
}

function createCurbTextures(maxAniso: number) {
  const size = 256;
  const heights = new Float32Array(size * size);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Crisp high-contrast red and pure white FIA curbs
  const bands = 4;
  const bandH = size / bands;
  for (let i = 0; i < bands; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#ffffff';
    ctx.fillRect(0, i * bandH, size, bandH);
  }

  // Subtle ribbed heightfield
  const rand = mulberry32(901);
  for (let y = 0; y < size; y++) {
    const rib = Math.sin((y / size) * Math.PI * 16);
    for (let x = 0; x < size; x++) {
      const edgeBevel = Math.sin((x / size) * Math.PI);
      heights[y * size + x] = (rib * 0.5 + 0.5) * 0.65 * edgeBevel + rand() * 0.05;
    }
  }

  const curbMap = new THREE.CanvasTexture(canvas);
  curbMap.wrapS = THREE.RepeatWrapping;
  curbMap.wrapT = THREE.RepeatWrapping;
  curbMap.colorSpace = THREE.SRGBColorSpace;
  curbMap.anisotropy = maxAniso;

  const curbNormal = heightToNormalTexture(heights, size, 2.2, 1, 1, maxAniso);
  return { curbMap, curbNormal };
}

/** Generates a matte FIA curb CanvasTexture with a circuit-specific repeating band palette */
export function createCustomCurbTexture(
  colors: string[],
  maxAniso = 8
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const palette = colors.length > 0 ? colors : ['#dc2626', '#f1f5f9'];
  const repeatCount = palette.length === 3 ? 6 : 4;
  const bandH = size / repeatCount;

  for (let i = 0; i < repeatCount; i++) {
    ctx.fillStyle = palette[i % palette.length];
    ctx.fillRect(0, Math.floor(i * bandH), size, Math.ceil(bandH) + 1);
  }

  // Concrete bevel groove shadow between individual curb slabs
  ctx.fillStyle = 'rgba(18, 22, 28, 0.42)';
  for (let i = 0; i < repeatCount; i++) {
    ctx.fillRect(0, Math.floor(i * bandH), size, 3);
  }

  // Realistic chipped paint wear exposing raw gray concrete along apex edges & ridges
  const rand = mulberry32(4123);
  for (let i = 0; i < 115; i++) {
    const cx = rand() < 0.65 ? rand() * size * 0.32 : size * 0.68 + rand() * size * 0.32;
    const cy = rand() * size;
    const cw = 3 + rand() * 14;
    const ch = 2 + rand() * 7;
    const tone = 92 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgba(${tone}, ${tone + 2}, ${tone + 5}, ${0.35 + rand() * 0.45})`;
    ctx.fillRect(cx, cy, cw, ch);
  }

  // Rubber scuffing across curb crown so paint looks realistic, worn, and grounded
  for (let i = 0; i < 85; i++) {
    ctx.fillStyle = `rgba(14, 16, 20, ${0.08 + rand() * 0.16})`;
    ctx.fillRect(rand() * size, rand() * size, 12 + rand() * 34, 3 + rand() * 7);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/** Generates a per-compound realistic 18-inch F1 sidewall CanvasTexture with P ZERO branding, checkered corner blocks & compound arcs */
export function createTireSidewallTexture(
  stripeHex: number,
  maxAniso: number
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  // Deep satin-matte motorsport rubber (#16171a)
  ctx.fillStyle = '#16171a';
  ctx.fillRect(0, 0, size, size);

  // Concentric molded sidewall contour rings & bead seat lip
  ctx.strokeStyle = '#1f2126';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.455, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#101114';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.345, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp compound-colored outer & inner twin motorsport arcs (Soft Red / Medium Yellow / Hard White / Inter Green / Wet Blue)
  const stripeCss = `#${stripeHex.toString(16).padStart(6, '0')}`;
  const drawArcSpan = (r: number, width: number, a0: number, a1: number, col: string) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();
  };

  // Two clean sweeping compound bracket arcs between the top & bottom logos
  for (const offset of [0, Math.PI]) {
    drawArcSpan(size * 0.41, 10, offset - 0.56, offset + 0.56, stripeCss);
    // Subtle checkered motorsport accent ticks at ends of compound arcs
    for (let t = 0; t < 4; t++) {
      const a = offset + 0.62 + t * 0.055;
      ctx.fillStyle = t % 2 === 0 ? stripeCss : '#d8dee9';
      ctx.save();
      ctx.translate(cx + Math.cos(a) * size * 0.41, cy + Math.sin(a) * size * 0.41);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillRect(-3.5, -5, 7, 10);
      ctx.restore();
    }
  }

  // Curved bold tire sidewall typography ("P ZERO" & "APEX GP")
  const drawCurvedText = (
    text: string,
    centerAngle: number,
    radius: number,
    font: string,
    color: string,
    stepRad: number
  ) => {
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const base = centerAngle - ((text.length - 1) * stepRad) / 2;
    for (let i = 0; i < text.length; i++) {
      const a = base + i * stepRad;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
    ctx.restore();
  };

  drawCurvedText(
    'P ZERO',
    -Math.PI * 0.5,
    size * 0.412,
    '900 28px "Chakra Petch", sans-serif',
    stripeCss,
    0.115
  );
  drawCurvedText(
    'P ZERO',
    Math.PI * 0.5,
    size * 0.412,
    '900 28px "Chakra Petch", sans-serif',
    stripeCss,
    0.115
  );

  // Inner subtle rim-edge telemetry ring markings (visible on 18-inch low-profile sidewalls)
  drawCurvedText(
    'F1 · PRO · 18"',
    0,
    size * 0.352,
    '700 13px "Chakra Petch", sans-serif',
    '#cbd5e1',
    0.072
  );
  drawCurvedText(
    'VELOCITY · SLICK',
    Math.PI,
    size * 0.352,
    '700 13px "Chakra Petch", sans-serif',
    '#cbd5e1',
    0.068
  );

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/** Generates a 1024x1024 high-contrast procedural modern F1 team livery texture with aero carbon waist, pinstripe, cooling louvers & sponsors */
export function createCarLiveryTexture(
  livery: TeamLivery,
  maxAniso: number
): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(
    livery.primary ^ (livery.secondary << 3) ^ livery.carNumber.charCodeAt(0)
  );

  const pCol = new THREE.Color(livery.primary);
  const sCol = new THREE.Color(livery.secondary);
  const aCol = new THREE.Color(livery.accent);
  const pHex = `#${pCol.getHexString()}`;
  const sHex = `#${sCol.getHexString()}`;
  const aHex = `#${aCol.getHexString()}`;

  // Sculpted vertical paint shading (subtle lower-flank crevice AO + clean crown sheen)
  const pDark = pCol.clone().multiplyScalar(0.62);
  const pMid = pCol.clone().multiplyScalar(0.96);
  const pLight = pCol.clone().multiplyScalar(1.07);
  const baseGrad = ctx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, `#${pDark.getHexString()}`);
  baseGrad.addColorStop(0.22, pHex);
  baseGrad.addColorStop(0.5, `#${pLight.getHexString()}`);
  baseGrad.addColorStop(0.76, `#${pMid.getHexString()}`);
  baseGrad.addColorStop(1, `#${pDark.getHexString()}`);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle automotive metallic paint micro-flake so bodywork catches studio light naturally
  for (let i = 0; i < 4800; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const alpha = 0.024 + rand() * 0.036;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(gx, gy, 2, 2);
  }

  // Sweeping exposed dark carbon-fiber lower sidepod & coke-bottle aero flank (matches modern F1 liveries)
  ctx.fillStyle = '#111419';
  ctx.beginPath();
  ctx.moveTo(0, size * 0.72);
  ctx.bezierCurveTo(size * 0.34, size * 0.7, size * 0.68, size * 0.63, size, size * 0.59);
  ctx.lineTo(size, size);
  ctx.lineTo(0, size);
  ctx.closePath();
  ctx.fill();

  // Subtle 2x2 carbon twill micro-pattern inside the dark exposed-carbon lower flank
  ctx.fillStyle = 'rgba(255, 255, 255, 0.048)';
  for (let cy = Math.floor(size * 0.6); cy < size; cy += 8) {
    for (let cx = (cy % 16 === 0 ? 0 : 4); cx < size; cx += 8) {
      ctx.fillRect(cx, cy, 3, 3);
    }
  }

  // Crisp secondary dark aero wedge on upper rear engine-cover spine
  ctx.fillStyle = sHex;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size * 0.32, 0);
  ctx.lineTo(size * 0.16, size * 0.22);
  ctx.lineTo(0, size * 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1.0;

  // Razor-sharp signature F1 accent pinstripe separating primary paint & dark carbon waist
  ctx.strokeStyle = aHex;
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.715);
  ctx.bezierCurveTo(size * 0.34, size * 0.695, size * 0.68, size * 0.625, size, size * 0.585);
  ctx.stroke();

  // Thin crisp secondary highlight line running parallel to accent pinstripe
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.703);
  ctx.bezierCurveTo(size * 0.34, size * 0.683, size * 0.68, size * 0.613, size, size * 0.573);
  ctx.stroke();

  // Subtle modern dot-matrix / halftone aerodynamic texture near rear engine cover
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 16; col++) {
      const r = Math.max(1, 3.4 - col * 0.18);
      ctx.beginPath();
      ctx.arc(size * 0.08 + col * 14, size * 0.28 + row * 12, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Authentic sculpted dark carbon cooling louver gills along sidepod / engine-cover shoulder
  for (let i = 0; i < 9; i++) {
    const lx = size * 0.24 + i * 24;
    const ly = size * 0.17;
    ctx.fillStyle = 'rgba(7, 9, 13, 0.88)';
    ctx.beginPath();
    ctx.moveTo(lx + 4, ly);
    ctx.lineTo(lx + 15, ly);
    ctx.lineTo(lx + 11, ly + 62);
    ctx.lineTo(lx, ly + 62);
    ctx.closePath();
    ctx.fill();
    // Subtle metallic lip highlight on trailing edge of each gill
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(lx + 14, ly + 2, 2, 58);
  }

  // Crisp bodywork panel seams & subtle crevice ambient occlusion
  ctx.strokeStyle = 'rgba(6, 8, 12, 0.62)';
  ctx.lineWidth = 3;
  for (const sy of [148, 372, 560]) {
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(size, sy);
    ctx.stroke();
  }
  for (const sx of [256, 512, 768]) {
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, size);
    ctx.stroke();
  }

  // Tiny titanium Dzus quick-release panel fasteners along seams
  ctx.fillStyle = 'rgba(215, 224, 236, 0.55)';
  for (let sx = 64; sx < size; sx += 88) {
    ctx.beginPath();
    ctx.arc(sx, 155, 2.8, 0, Math.PI * 2);
    ctx.arc(sx, 568, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // FIA electrical cutoff safety lightning badge near cockpit surround
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(548, 198);
  ctx.lineTo(564, 226);
  ctx.lineTo(532, 226);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('E', 548, 222);

  // Determine paint brightness for optimal sponsor logo legibility
  const pr = ((livery.primary >> 16) & 255) / 255;
  const pg = ((livery.primary >> 8) & 255) / 255;
  const pb = (livery.primary & 255) / 255;
  const isLightPrimary = pr * 0.299 + pg * 0.587 + pb * 0.114 > 0.62;

  const drawSponsor = (
    text: string,
    x: number,
    y: number,
    fontSize: number,
    color: string,
    onLightBg = false
  ) => {
    ctx.save();
    ctx.font = `800 ${fontSize}px "Chakra Petch", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = onLightBg ? 'rgba(0, 0, 0, 0.16)' : 'rgba(0, 0, 0, 0.52)';
    ctx.fillText(text, x + 2, y + 2);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  const mainTextCol = isLightPrimary ? '#10131a' : '#f8fafc';
  // Prominent sidepod & engine-cover sponsor wordmarks (clean horizontal motorsport typography)
  drawSponsor(livery.sponsor, 300, 468, 66, mainTextCol, isLightPrimary);
  drawSponsor(livery.sponsor, 760, 468, 62, mainTextCol, isLightPrimary);
  drawSponsor(`#${livery.carNumber}`, 512, 295, 76, isLightPrimary ? '#10131a' : aHex, isLightPrimary);
  drawSponsor('PROFORCE', 270, 790, 44, '#f8fafc', false);
  drawSponsor('AERO·GP', 740, 765, 44, '#f8fafc', false);
  drawSponsor('KINETIC·F1', 512, 885, 34, aHex, false);
  drawSponsor('CARBON·X', 760, 290, 34, mainTextCol, isLightPrimary);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createTireTextures(maxAniso: number) {
  const tireSidewallMap = createTireSidewallTexture(0xeab308, maxAniso);

  // Dark charcoal worn slick contact-patch albedo + micro-grain/graining wear normal map
  const tSize = 256;
  const rand = mulberry32(773);
  const heights = new Float32Array(tSize * tSize);
  const treadCanvas = document.createElement('canvas');
  treadCanvas.width = tSize;
  treadCanvas.height = tSize;
  const tCtx = treadCanvas.getContext('2d')!;
  const tImg = tCtx.createImageData(tSize, tSize);

  for (let y = 0; y < tSize; y++) {
    for (let x = 0; x < tSize; x++) {
      const u = x / tSize;
      const idx = y * tSize + x;
      const p = idx * 4;
      // Circumferential heat-wear & rubber graining across contact patch
      const band = Math.sin(u * Math.PI * 14) * 0.22 + 0.5;
      const grain = rand() * 0.52;
      const marble = Math.sin(x * 0.35 + y * 0.12) * 0.12;
      heights[idx] = band * 0.48 + grain + marble;

      // Dark charcoal #18181a rubber with subtle worn matte graining
      const lum = Math.max(14, Math.min(44, Math.round(22 + grain * 14 + band * 5)));
      tImg.data[p] = lum;
      tImg.data[p + 1] = lum;
      tImg.data[p + 2] = lum + 2;
      tImg.data[p + 3] = 255;
    }
  }
  tCtx.putImageData(tImg, 0, 0);

  const tireTreadMap = new THREE.CanvasTexture(treadCanvas);
  tireTreadMap.wrapS = THREE.RepeatWrapping;
  tireTreadMap.wrapT = THREE.RepeatWrapping;
  tireTreadMap.repeat.set(1, 3);
  tireTreadMap.colorSpace = THREE.SRGBColorSpace;
  tireTreadMap.anisotropy = maxAniso;

  const tireTreadNormal = heightToNormalTexture(heights, tSize, 1.45, 1, 3, maxAniso);
  return { tireSidewallMap, tireTreadMap, tireTreadNormal };
}

function createGrassAndGravelTextures(maxAniso: number) {
  // 1. Multi-layered European GP Circuit Grass (olive/deep-green patches + mowed stripes + fine blade noise)
  const size = 512;
  const randG = mulberry32(3031);
  const grassH = new Float32Array(size * size);
  const gCanvas = document.createElement('canvas');
  gCanvas.width = size;
  gCanvas.height = size;
  const gCtx = gCanvas.getContext('2d')!;
  const gImg = gCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const mowedBand = Math.sin((y / size) * Math.PI * 6) * 5.5;
    for (let x = 0; x < size; x++) {
      const n = randG();
      const blade = randG();
      // Natural olive & deep-green patchy turf variation
      const patch =
        Math.sin(x * 0.0245 + y * 0.012) * Math.cos(y * 0.0245 - x * 0.018) * 0.5 + 0.5;
      const drySpeck = blade > 0.91 ? 1.0 : 0.0;
      const idx = y * size + x;
      grassH[idx] = n * 0.65 + blade * 0.35;
      const p = idx * 4;

      const r = 46 + patch * 24 + n * 16 + mowedBand * 0.7 + drySpeck * 24;
      const g = 74 + patch * 22 + n * 20 + mowedBand * 1.15 + drySpeck * 10;
      const b = 28 + patch * 8 + n * 10 + mowedBand * 0.3;

      gImg.data[p] = Math.max(22, Math.min(255, r));
      gImg.data[p + 1] = Math.max(38, Math.min(255, g));
      gImg.data[p + 2] = Math.max(16, Math.min(255, b));
      gImg.data[p + 3] = 255;
    }
  }
  gCtx.putImageData(gImg, 0, 0);
  const grassMap = new THREE.CanvasTexture(gCanvas);
  grassMap.wrapS = THREE.RepeatWrapping;
  grassMap.wrapT = THREE.RepeatWrapping;
  grassMap.repeat.set(65, 65);
  grassMap.colorSpace = THREE.SRGBColorSpace;
  grassMap.anisotropy = maxAniso;

  const gnSize = 256;
  const gnHeights = new Float32Array(gnSize * gnSize);
  for (let y = 0; y < gnSize; y++) {
    for (let x = 0; x < gnSize; x++) {
      gnHeights[y * gnSize + x] = grassH[(y * 2) * size + (x * 2)];
    }
  }
  const grassNormal = heightToNormalTexture(gnHeights, gnSize, 1.35, 65, 65, maxAniso);

  // 2. Trackside Verge Runoff (dusty brown/gravel strips along curb & wall edges blending into olive/green turf)
  const vCanvas = document.createElement('canvas');
  vCanvas.width = size;
  vCanvas.height = size;
  const vCtx = vCanvas.getContext('2d')!;
  const vImg = vCtx.createImageData(size, size);
  const randV = mulberry32(4812);

  for (let y = 0; y < size; y++) {
    const mowed = Math.sin((y / size) * Math.PI * 8) * 5;
    for (let x = 0; x < size; x++) {
      const u = x / size; // 0 = inner curb edge, 1 = outer wall edge
      const n = randV();
      const pebble = randV();
      const idx = y * size + x;
      const p = idx * 4;

      // Irregular organic edge noise for dusty dirt/gravel transition next to curb & wall
      const edgeWobble = Math.sin(y * 0.049) * 0.025 + Math.cos(y * 0.12) * 0.015;
      const curbDust = Math.max(0, Math.min(1, 1 - (u - (0.08 + edgeWobble)) / 0.16));
      const wallDust = Math.max(0, Math.min(1, (u - (0.78 + edgeWobble)) / 0.16));
      const dustMix = Math.max(curbDust, wallDust);

      // Rich olive/deep-green grass color
      const patch = Math.sin(x * 0.036 + y * 0.024) * 0.5 + 0.5;
      const gr = 48 + patch * 22 + n * 16 + mowed * 0.6;
      const gg = 76 + patch * 20 + n * 20 + mowed * 1.1;
      const gb = 28 + patch * 8 + n * 10;

      // Dusty brown earth & fine gravel transition color
      const gravelTone = 104 + pebble * 36 + (n - 0.5) * 18;
      const dr = gravelTone + 10;
      const dg = gravelTone - 4;
      const db = gravelTone - 22;

      vImg.data[p] = Math.max(20, Math.min(255, gr * (1 - dustMix) + dr * dustMix));
      vImg.data[p + 1] = Math.max(26, Math.min(255, gg * (1 - dustMix) + dg * dustMix));
      vImg.data[p + 2] = Math.max(16, Math.min(255, gb * (1 - dustMix) + db * dustMix));
      vImg.data[p + 3] = 255;
    }
  }
  vCtx.putImageData(vImg, 0, 0);
  const vergeRunoffMap = new THREE.CanvasTexture(vCanvas);
  vergeRunoffMap.wrapS = THREE.ClampToEdgeWrapping;
  vergeRunoffMap.wrapT = THREE.RepeatWrapping;
  vergeRunoffMap.colorSpace = THREE.SRGBColorSpace;
  vergeRunoffMap.anisotropy = maxAniso;

  // 3. Gravel trap texture
  const gSize = 256;
  const randR = mulberry32(5512);
  const gravelH = new Float32Array(gSize * gSize);
  const rCanvas = document.createElement('canvas');
  rCanvas.width = gSize;
  rCanvas.height = gSize;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(gSize, gSize);

  for (let y = 0; y < gSize; y++) {
    const rake = Math.sin(xNorm(y, gSize) * Math.PI * 24) * 0.25;
    for (let x = 0; x < gSize; x++) {
      const pebble = randR();
      const idx = y * gSize + x;
      gravelH[idx] = pebble * 0.75 + (rake + 0.25);
      const p = idx * 4;
      const tone = 128 + pebble * 42 + rake * 16;
      rImg.data[p] = Math.min(255, tone + 12);
      rImg.data[p + 1] = Math.min(255, tone + 2);
      rImg.data[p + 2] = Math.min(255, tone - 14);
      rImg.data[p + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);
  const gravelMap = new THREE.CanvasTexture(rCanvas);
  gravelMap.wrapS = THREE.RepeatWrapping;
  gravelMap.wrapT = THREE.RepeatWrapping;
  gravelMap.colorSpace = THREE.SRGBColorSpace;
  gravelMap.anisotropy = maxAniso;
  const gravelNormal = heightToNormalTexture(gravelH, gSize, 2.0, 1, 1, maxAniso);

  return { grassMap, grassNormal, vergeRunoffMap, gravelMap, gravelNormal };
}

function xNorm(v: number, s: number) {
  return v / s;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.06,
    size / 2,
    size / 2,
    size * 0.49
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.94)');
  grad.addColorStop(0.42, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.76, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCreviceAoTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.04,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.88)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.56)');
  grad.addColorStop(0.78, 'rgba(0, 0, 0, 0.18)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCarPanelNormalTexture(maxAniso: number): THREE.CanvasTexture {
  // Subtle metallic paint micro-flake + crisp aerodynamic bodywork panel seams matching livery UV seams
  const size = 512;
  const rand = mulberry32(2024);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Very fine metallic paint micro-flake variation
      heights[y * size + x] = 0.5 + (rand() - 0.5) * 0.055;
    }
  }

  // Carve crisp recessed panel seam grooves matching 1024px livery seams (divided by 2)
  const carveHorizontal = (sy: number) => {
    for (let x = 0; x < size; x++) {
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.max(0, Math.min(size - 1, sy + dy));
        heights[yy * size + x] -= dy === 0 ? 0.34 : 0.14;
      }
    }
  };
  const carveVertical = (sx: number) => {
    for (let y = 0; y < size; y++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = Math.max(0, Math.min(size - 1, sx + dx));
        heights[y * size + xx] -= dx === 0 ? 0.34 : 0.14;
      }
    }
  };

  for (const sy of [80, 190, 310, 410]) carveHorizontal(sy);
  for (const sx of [128, 256, 384]) carveVertical(sx);

  return heightToNormalTexture(heights, size, 1.35, 1, 1, maxAniso);
}

function createParticleSoftTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    2,
    size / 2,
    size / 2,
    size / 2
  );
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.18)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBannerTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 128);

  // Red motorsport racing stripe
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, 512, 16);
  ctx.fillRect(0, 112, 512, 16);

  // Diagonal dynamic chevrons
  ctx.fillStyle = '#1e293b';
  for (let i = -40; i < 560; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 16);
    ctx.lineTo(i + 28, 16);
    ctx.lineTo(i + 8, 112);
    ctx.lineTo(i - 20, 112);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 46px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('APEX GRAND PRIX', 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createBarkAndFoliageTextures(maxAniso: number) {
  // 1. Natural Organic Dark-Brown Bark Grain (ZERO grid or blocky vertical stripes)
  const bSize = 256;
  const randB = mulberry32(6142);
  const bCanvas = document.createElement('canvas');
  bCanvas.width = bSize;
  bCanvas.height = bSize;
  const bCtx = bCanvas.getContext('2d')!;

  bCtx.fillStyle = '#362418';
  bCtx.fillRect(0, 0, bSize, bSize);

  // Irregular organic vertical bark fiber strips & subtle crevices
  for (let i = 0; i < 360; i++) {
    const x = randB() * bSize;
    const y = randB() * bSize;
    const w = 1.5 + randB() * 4.5;
    const h = 22 + randB() * 78;
    const tones = ['#23160e', '#2d1d12', '#3f2a1c', '#4a3322', '#261810'];
    bCtx.fillStyle = tones[Math.floor(randB() * tones.length)];
    for (const oy of [-bSize, 0, bSize]) {
      bCtx.fillRect(x, y + oy, w, h);
    }
  }
  // Subtle weathered bark fissures
  bCtx.strokeStyle = 'rgba(18, 10, 6, 0.55)';
  bCtx.lineWidth = 1.4;
  for (let i = 0; i < 42; i++) {
    const sx = randB() * bSize;
    bCtx.beginPath();
    bCtx.moveTo(sx, 0);
    for (let y = 16; y <= bSize; y += 16) {
      bCtx.lineTo(sx + (randB() - 0.5) * 4.5, y);
    }
    bCtx.stroke();
  }

  const bData = bCtx.getImageData(0, 0, bSize, bSize).data;
  const barkH = new Float32Array(bSize * bSize);
  for (let i = 0; i < bSize * bSize; i++) {
    barkH[i] = (bData[i * 4] * 0.4 + bData[i * 4 + 1] * 0.4 + bData[i * 4 + 2] * 0.2) / 255;
  }

  const barkMap = new THREE.CanvasTexture(bCanvas);
  barkMap.wrapS = THREE.RepeatWrapping;
  barkMap.wrapT = THREE.RepeatWrapping;
  barkMap.repeat.set(1, 2);
  barkMap.colorSpace = THREE.SRGBColorSpace;
  barkMap.anisotropy = maxAniso;
  const barkNormal = heightToNormalTexture(barkH, bSize, 1.5, 1, 2, maxAniso);

  // 2. Alpha-Cutout Organic Multi-Leaf Canopy Cluster (feathery leaf silhouettes, sunlit olive + deep forest green)
  const fSize = 512;
  const randF = mulberry32(9281);
  const fCanvas = document.createElement('canvas');
  fCanvas.width = fSize;
  fCanvas.height = fSize;
  const fCtx = fCanvas.getContext('2d')!;
  fCtx.clearRect(0, 0, fSize, fSize);

  const leafColors = [
    '#1b3b1e',
    '#224924',
    '#2a5729',
    '#34662d',
    '#417331',
    '#4f7f36',
    '#5c893b',
    '#173319',
  ];

  // Draw dense clustered organic leaves leaving feathery transparent gaps near the outer silhouette
  for (let i = 0; i < 1150; i++) {
    // Cluster densely inside organic radial cloud with ragged outer leaf fringe
    const a = randF() * Math.PI * 2;
    const radialBias = Math.pow(randF(), 0.62);
    const rMax = fSize * (0.42 + 0.06 * Math.sin(a * 5 + 1.2));
    const cx = fSize * 0.5 + Math.cos(a) * radialBias * rMax;
    const cy = fSize * 0.5 + Math.sin(a) * radialBias * rMax;

    const rx = 8 + randF() * 14;
    const ry = 4.2 + randF() * 7.5;
    const ang = a + (randF() - 0.5) * 1.4;
    // Darker forest green toward bottom/center, brighter sunlit olive toward top/outer rim
    const topBias = 1 - cy / fSize;
    let colorIdx = Math.floor(randF() * leafColors.length);
    if (topBias > 0.6 && randF() > 0.35) colorIdx = 4 + Math.floor(randF() * 3);
    if (topBias < 0.32 && randF() > 0.35) colorIdx = Math.floor(randF() * 3);

    fCtx.save();
    fCtx.translate(cx, cy);
    fCtx.rotate(ang);
    fCtx.fillStyle = leafColors[colorIdx];
    fCtx.beginPath();
    fCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    fCtx.fill();

    // Subtle sunlit leaf midrib highlight
    fCtx.strokeStyle = 'rgba(155, 200, 105, 0.22)';
    fCtx.lineWidth = 1.0;
    fCtx.beginPath();
    fCtx.moveTo(-rx * 0.72, 0);
    fCtx.lineTo(rx * 0.72, 0);
    fCtx.stroke();
    fCtx.restore();
  }

  // Extract heightfield from foliage alpha+luminance for crisp leaf bump normal map
  const fnSize = 256;
  const fImgData = fCtx.getImageData(0, 0, fSize, fSize).data;
  const foliageH = new Float32Array(fnSize * fnSize);
  for (let y = 0; y < fnSize; y++) {
    for (let x = 0; x < fnSize; x++) {
      const si = ((y * 2) * fSize + (x * 2)) * 4;
      const lum = (fImgData[si] * 0.3 + fImgData[si + 1] * 0.6 + fImgData[si + 2] * 0.1) / 255;
      foliageH[y * fnSize + x] = lum * (fImgData[si + 3] / 255);
    }
  }

  const foliageMap = new THREE.CanvasTexture(fCanvas);
  foliageMap.wrapS = THREE.ClampToEdgeWrapping;
  foliageMap.wrapT = THREE.ClampToEdgeWrapping;
  foliageMap.colorSpace = THREE.SRGBColorSpace;
  foliageMap.anisotropy = maxAniso;
  const foliageNormal = heightToNormalTexture(foliageH, fnSize, 2.0, 1, 1, maxAniso);

  return { barkMap, barkNormal, foliageMap, foliageNormal };
}

function createMotorsportCircuitTextures(maxAniso: number) {
  // 1. Vibrant, Ultra-Sharp FIA Trackside Sponsor Barrier Walls (1024x256 for crisp foreground depth)
  const wCanvas = document.createElement('canvas');
  wCanvas.width = 1024;
  wCanvas.height = 256;
  const wCtx = wCanvas.getContext('2d')!;

  const panels = [
    { bg: '#0c2340', accent: '#38bdf8', text: 'APEX GP', textCol: '#f8fafc' },
    { bg: '#b91c1c', accent: '#facc15', text: 'P-ZERO', textCol: '#ffffff' },
    { bg: '#064e3b', accent: '#34d399', text: 'VELOX', textCol: '#f8fafc' },
    { bg: '#181c24', accent: '#ef4444', text: 'CHRONO F1', textCol: '#f8fafc' },
  ];

  const pw = 256;
  panels.forEach((panel, idx) => {
    const ox = idx * pw;
    wCtx.fillStyle = panel.bg;
    wCtx.fillRect(ox, 0, pw, 256);

    // Top concrete bevel lip & dark rubber-scuffed bottom skirt
    wCtx.fillStyle = '#4b5563';
    wCtx.fillRect(ox, 0, pw, 14);
    wCtx.fillStyle = '#181b20';
    wCtx.fillRect(ox, 224, pw, 32);

    // Dynamic motorsport diagonal slash accent
    wCtx.fillStyle = panel.accent;
    wCtx.beginPath();
    wCtx.moveTo(ox + 18, 224);
    wCtx.lineTo(ox + 56, 224);
    wCtx.lineTo(ox + 84, 14);
    wCtx.lineTo(ox + 46, 14);
    wCtx.closePath();
    wCtx.globalAlpha = 0.2;
    wCtx.fill();
    wCtx.globalAlpha = 1.0;

    // Crisp horizontal racing stripe
    wCtx.fillStyle = panel.accent;
    wCtx.fillRect(ox + 16, 186, pw - 32, 10);

    // High-contrast sponsor typography
    wCtx.fillStyle = panel.textCol;
    wCtx.font = '900 44px "Chakra Petch", sans-serif';
    wCtx.textAlign = 'center';
    wCtx.textBaseline = 'middle';
    wCtx.fillText(panel.text, ox + pw * 0.5, 114);

    // Crisp vertical barrier panel seam
    wCtx.fillStyle = 'rgba(8, 10, 14, 0.72)';
    wCtx.fillRect(ox + pw - 3, 0, 3, 256);
  });

  const wallMap = new THREE.CanvasTexture(wCanvas);
  wallMap.wrapS = THREE.RepeatWrapping;
  wallMap.wrapT = THREE.ClampToEdgeWrapping;
  wallMap.colorSpace = THREE.SRGBColorSpace;
  wallMap.anisotropy = maxAniso;

  // 2. Authentic Transparent FIA Chain-Link Debris Catch Fence (Images 1, 2 & 3)
  const fCanvas = document.createElement('canvas');
  fCanvas.width = 128;
  fCanvas.height = 128;
  const fCtx = fCanvas.getContext('2d')!;
  fCtx.clearRect(0, 0, 128, 128);

  // Crisp metallic diagonal wire mesh
  fCtx.strokeStyle = 'rgba(55, 62, 72, 0.85)';
  fCtx.lineWidth = 2.2;
  const step = 16;
  for (let i = -128; i <= 256; i += step) {
    fCtx.beginPath();
    fCtx.moveTo(i, 0);
    fCtx.lineTo(i + 128, 128);
    fCtx.stroke();

    fCtx.beginPath();
    fCtx.moveTo(i + 128, 0);
    fCtx.lineTo(i, 128);
    fCtx.stroke();
  }
  // Horizontal steel tension cables
  fCtx.strokeStyle = 'rgba(40, 46, 54, 0.92)';
  fCtx.lineWidth = 3;
  for (const hy of [10, 46, 84, 120]) {
    fCtx.beginPath();
    fCtx.moveTo(0, hy);
    fCtx.lineTo(128, hy);
    fCtx.stroke();
  }

  const catchFenceMap = new THREE.CanvasTexture(fCanvas);
  catchFenceMap.wrapS = THREE.RepeatWrapping;
  catchFenceMap.wrapT = THREE.RepeatWrapping;
  catchFenceMap.colorSpace = THREE.SRGBColorSpace;
  catchFenceMap.anisotropy = maxAniso;

  // 3. Detailed F1 Carbon Steering Wheel OLED Screen & Buttons (Image 2 Cockpit)
  const swCanvas = document.createElement('canvas');
  swCanvas.width = 256;
  swCanvas.height = 128;
  const swCtx = swCanvas.getContext('2d')!;

  swCtx.fillStyle = '#090b10';
  swCtx.fillRect(0, 0, 256, 128);

  // Top RPM shift LEDs
  const leds = [
    '#22c55e', '#22c55e', '#22c55e', '#22c55e', '#22c55e',
    '#ef4444', '#ef4444', '#ef4444', '#ef4444', '#ef4444',
    '#38bdf8', '#38bdf8', '#38bdf8', '#38bdf8', '#38bdf8',
  ];
  leds.forEach((c, idx) => {
    swCtx.fillStyle = c;
    swCtx.beginPath();
    swCtx.arc(22 + idx * 15, 14, 4.2, 0, Math.PI * 2);
    swCtx.fill();
  });

  // Central telemetry LCD bezel
  swCtx.fillStyle = '#111827';
  swCtx.fillRect(62, 26, 132, 76);
  swCtx.strokeStyle = '#334155';
  swCtx.lineWidth = 2;
  swCtx.strokeRect(62, 26, 132, 76);

  // Telemetry values on wheel screen
  swCtx.fillStyle = '#f8fafc';
  swCtx.font = 'bold 38px "JetBrains Mono", monospace';
  swCtx.textAlign = 'center';
  swCtx.fillText('F1', 128, 72);
  swCtx.fillStyle = '#22c55e';
  swCtx.fillRect(72, 84, 112, 8);
  swCtx.fillStyle = '#38bdf8';
  swCtx.font = 'bold 12px monospace';
  swCtx.fillText('ERS 88% · DRS', 128, 42);

  // Left & Right colorful F1 thumb buttons
  const btnCols = ['#ef4444', '#facc15', '#3b82f6', '#22c55e', '#f97316', '#a855f7'];
  for (let i = 0; i < 3; i++) {
    swCtx.fillStyle = btnCols[i];
    swCtx.beginPath();
    swCtx.arc(32, 42 + i * 24, 7.5, 0, Math.PI * 2);
    swCtx.fill();

    swCtx.fillStyle = btnCols[i + 3];
    swCtx.beginPath();
    swCtx.arc(224, 42 + i * 24, 7.5, 0, Math.PI * 2);
    swCtx.fill();
  }

  // Bottom rotary switches
  for (const rx of [92, 128, 164]) {
    swCtx.fillStyle = '#334155';
    swCtx.beginPath();
    swCtx.arc(rx, 114, 9, 0, Math.PI * 2);
    swCtx.fill();
    swCtx.fillStyle = '#eab308';
    swCtx.fillRect(rx - 2, 107, 4, 8);
  }

  const wheelDisplayMap = new THREE.CanvasTexture(swCanvas);
  wheelDisplayMap.colorSpace = THREE.SRGBColorSpace;
  wheelDisplayMap.anisotropy = maxAniso;

  return { wallMap, catchFenceMap, wheelDisplayMap };
}

export function createProceduralTextures(
  renderer: THREE.WebGLRenderer
): ProceduralTextureSet {
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const { asphaltMap, asphaltNormal, asphaltRoughness, asphaltPuddleMap } =
    createAsphaltTextures(maxAniso);
  const { carbonMap, carbonNormal } = createCarbonTextures(maxAniso);
  const carPanelNormal = createCarPanelNormalTexture(maxAniso);
  const { curbMap, curbNormal } = createCurbTextures(maxAniso);
  const { tireSidewallMap, tireTreadMap, tireTreadNormal } =
    createTireTextures(maxAniso);
  const { grassMap, grassNormal, vergeRunoffMap, gravelMap, gravelNormal } =
    createGrassAndGravelTextures(maxAniso);
  const contactShadowMap = createContactShadowTexture();
  const creviceAoMap = createCreviceAoTexture();
  const particleSoftMap = createParticleSoftTexture();
  const bannerMap = createBannerTexture(maxAniso);
  const { barkMap, barkNormal, foliageMap, foliageNormal } =
    createBarkAndFoliageTextures(maxAniso);
  const { wallMap, catchFenceMap, wheelDisplayMap } =
    createMotorsportCircuitTextures(maxAniso);

  const all = [
    asphaltMap,
    asphaltNormal,
    asphaltRoughness,
    asphaltPuddleMap,
    carbonMap,
    carbonNormal,
    carPanelNormal,
    curbMap,
    curbNormal,
    tireSidewallMap,
    tireTreadMap,
    tireTreadNormal,
    grassMap,
    grassNormal,
    vergeRunoffMap,
    gravelMap,
    gravelNormal,
    contactShadowMap,
    creviceAoMap,
    particleSoftMap,
    bannerMap,
    barkMap,
    barkNormal,
    foliageMap,
    foliageNormal,
    wallMap,
    catchFenceMap,
    wheelDisplayMap,
  ];

  return {
    asphaltMap,
    asphaltNormal,
    asphaltRoughness,
    asphaltPuddleMap,
    carbonMap,
    carbonNormal,
    carPanelNormal,
    curbMap,
    curbNormal,
    tireSidewallMap,
    tireTreadMap,
    tireTreadNormal,
    grassMap,
    grassNormal,
    vergeRunoffMap,
    gravelMap,
    gravelNormal,
    contactShadowMap,
    creviceAoMap,
    particleSoftMap,
    bannerMap,
    barkMap,
    barkNormal,
    foliageMap,
    foliageNormal,
    wallMap,
    catchFenceMap,
    wheelDisplayMap,
    maxAniso,
    setAnisotropy: (level: number) => {
      const clamped = Math.max(1, Math.min(maxAniso, Math.round(level)));
      const sharpRoadMaps = new Set<THREE.Texture>([
        asphaltMap,
        asphaltNormal,
        asphaltRoughness,
        asphaltPuddleMap,
        curbMap,
        curbNormal,
      ]);
      for (const tex of all) {
        // Keep track asphalt, curbs, and puddle maps locked at full maxAniso for razor-sharp distance clarity
        tex.anisotropy = sharpRoadMaps.has(tex) ? maxAniso : clamped;
        tex.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const tex of all) tex.dispose();
    },
  };
}

/**
 * Generates crisp FIA trackside braking distance marker board textures (150m, 100m, 50m).
 */
export function createBrakingBoardTexture(
  meters: 150 | 100 | 50,
  maxAniso = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  // Matte off-white FIA distance board background (never blown out)
  ctx.fillStyle = '#e5e9ef';
  ctx.fillRect(0, 0, 256, 192);

  // Crisp black outer frame
  ctx.strokeStyle = '#111318';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 182);

  // Red FIA accent bar at top
  ctx.fillStyle = '#dc1e2a';
  ctx.fillRect(10, 10, 236, 22);

  // Small meter bars (3 bars = 150, 2 bars = 100, 1 bar = 50)
  const bars = meters === 150 ? 3 : meters === 100 ? 2 : 1;
  ctx.fillStyle = '#111318';
  for (let i = 0; i < bars; i++) {
    ctx.fillRect(24 + i * 26, 148, 18, 22);
  }

  // Bold high-contrast black distance numerals
  ctx.fillStyle = '#0e1116';
  ctx.font = '900 102px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(meters), 132, 96);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Generates a glossy F1 driver helmet shell texture with swooping racing stripes,
 * team accents, crown aero vents, and sponsor markings.
 */
export function createHelmetTexture(
  livery: TeamLivery,
  maxAniso = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const primary = '#' + livery.primary.toString(16).padStart(6, '0');
  const secondary = '#' + livery.secondary.toString(16).padStart(6, '0');
  const accent = '#' + livery.accent.toString(16).padStart(6, '0');

  // Glossy crisp helmet base (white/primary split for high-contrast T-Cam visibility)
  ctx.fillStyle = livery.id === 'player' ? '#f1f5f9' : primary;
  ctx.fillRect(0, 0, 512, 256);

  // Dark carbon lower chin rim band
  ctx.fillStyle = '#12151c';
  ctx.fillRect(0, 206, 512, 50);

  // Sweeping aerodynamic side lightning / wing bands
  ctx.fillStyle = livery.id === 'player' ? '#dc2626' : accent;
  ctx.beginPath();
  ctx.moveTo(0, 128);
  ctx.bezierCurveTo(130, 82, 240, 162, 512, 118);
  ctx.lineTo(512, 152);
  ctx.bezierCurveTo(250, 194, 130, 116, 0, 160);
  ctx.closePath();
  ctx.fill();

  // Secondary sharp pinstripe framing the aero swoosh
  ctx.strokeStyle = livery.id === 'player' ? '#0f172a' : secondary;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(0, 122);
  ctx.bezierCurveTo(130, 76, 240, 156, 512, 112);
  ctx.stroke();

  // Crown racing stripe & top aero intake vents (highly visible in T-Cam!)
  ctx.fillStyle = livery.id === 'player' ? '#0f172a' : secondary;
  ctx.fillRect(0, 0, 512, 46);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 44, 512, 10);

  // Subtle top air-intake vent slots
  ctx.fillStyle = '#090b10';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.roundRect(70 + i * 106, 16, 48, 12, 5);
    ctx.fill();
  }

  // Crisp side/forehead sponsor mark
  ctx.fillStyle = livery.id === 'player' ? '#0f172a' : '#f8fafc';
  ctx.font = '900 22px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const helmetBrand = (livery.sponsor || livery.team || 'APEX').toUpperCase();
  ctx.fillText(helmetBrand, 128, 86);
  ctx.fillText(helmetBrand, 384, 86);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Generates an exposed 2x2 carbon-fiber Halo texture with crisp top-curve sponsor decals.
 */
export function createHaloDecalTexture(
  livery: TeamLivery,
  maxAniso = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Dark exposed carbon-fiber weave background
  ctx.fillStyle = '#14171d';
  ctx.fillRect(0, 0, 512, 128);
  for (let y = 0; y < 128; y += 6) {
    for (let x = 0; x < 512; x += 6) {
      const even = ((x + y) / 6) % 2 === 0;
      ctx.fillStyle = even ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.22)';
      ctx.fillRect(x, y, 5, 5);
    }
  }

  // Thin crisp livery accent pinstripe along Halo upper shoulder
  const accentHex = '#' + livery.accent.toString(16).padStart(6, '0');
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 56, 512, 4);
  ctx.fillRect(0, 68, 512, 4);

  // Crisp white sponsor logos along both Halo arms (readable in T-Cam & Showroom)
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 22px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = (livery.sponsor || livery.shortCode || 'APEX').toUpperCase();
  ctx.fillText(label, 128, 36);
  ctx.fillText('VELOX', 256, 36);
  ctx.fillText(label, 384, 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

