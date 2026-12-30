import { GraphicsTier, GpuProfile, QualityPreset } from './types';

export interface GraphicsTierSpec {
  tier: GraphicsTier;
  label: string;
  dprCap: number;
  shadowMapSize: number;
  antialias: boolean;
  postProcess: boolean;
  anisotropyCap: number;
  particleDensity: number;
  heatHaze: boolean;
  drawAhead: number;
  drawBehind: number;
  showSpectators: boolean;
  envMapIntensityScale: number;
  fogNear: number;
  fogFar: number;
}

export const GRAPHICS_TIER_SPECS: Record<GraphicsTier, GraphicsTierSpec> = {
  low: {
    tier: 'low',
    label: 'Baixo (Tier 1)',
    dprCap: 1.25,
    shadowMapSize: 1024,
    antialias: false,
    postProcess: false,
    anisotropyCap: 16,
    particleDensity: 0.48,
    heatHaze: false,
    drawAhead: 0.26,
    drawBehind: 0.11,
    showSpectators: false,
    envMapIntensityScale: 0.78,
    fogNear: 240,
    fogFar: 980,
  },
  high: {
    tier: 'high',
    label: 'Alto (Tier 2)',
    dprCap: 1.5,
    shadowMapSize: 2048,
    antialias: true,
    postProcess: true,
    anisotropyCap: 16,
    particleDensity: 1.05,
    heatHaze: true,
    drawAhead: 0.38,
    drawBehind: 0.17,
    showSpectators: true,
    envMapIntensityScale: 0.94,
    fogNear: 340,
    fogFar: 1500,
  },
  ultra: {
    tier: 'ultra',
    label: 'Ultra (Tier 3)',
    dprCap: 1.75,
    shadowMapSize: 2048,
    antialias: true,
    postProcess: true,
    anisotropyCap: 16,
    particleDensity: 1.65,
    heatHaze: true,
    drawAhead: 0.54,
    drawBehind: 0.25,
    showSpectators: true,
    envMapIntensityScale: 1.0,
    fogNear: 420,
    fogFar: 1850,
  },
};

export function shortenGpuName(raw: string): string {
  if (!raw || raw.trim().length === 0) return 'WebGL GPU';

  let clean = raw.trim();

  // Strip ANGLE (Vendor, Renderer, Backend) wrapper to extract actual GPU model
  const angleMatch = clean.match(/^ANGLE\s*\(([^,]+),\s*([^,)]+)/i);
  if (angleMatch && angleMatch[2]) {
    clean = angleMatch[2].trim();
  }

  // Strip Direct3D / OpenGL / Vulkan backend suffixes and trademark symbols
  clean = clean
    .replace(/Direct3D\d*.*$/i, '')
    .replace(/OpenGL.*$/i, '')
    .replace(/Vulkan.*$/i, '')
    .replace(/vs_\d+_\d+.*$/i, '')
    .replace(/\(R\)|\(TM\)|®|™/gi, '')
    .replace(/\bGraphics\s+Engine\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length === 0) clean = raw.trim();
  if (clean.length > 30) {
    return `${clean.slice(0, 29).trim()}…`;
  }
  return clean;
}

/**
 * Probes WebGL2 WEBGL_debug_renderer_info + navigator.hardwareConcurrency to classify
 * the device GPU into Tier 1 (low), Tier 2 (high), or Tier 3 (ultra).
 */
export function detectGpuProfile(): GpuProfile {
  const cores =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? Math.max(1, navigator.hardwareConcurrency)
      : 4;

  let rawRenderer = '';
  let isSoftwareGl = false;

  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);

    if (!gl) {
      isSoftwareGl = true;
      rawRenderer = 'Software WebGL';
    } else {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      rawRenderer = String(gl.getParameter(param) || 'WebGL GPU');
      isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rawRenderer);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    isSoftwareGl = true;
    rawRenderer = 'Software WebGL';
  }

  const detectedTier = classifyGpuTier(rawRenderer, cores, isSoftwareGl);
  const spec = GRAPHICS_TIER_SPECS[detectedTier];
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  return {
    rawRenderer,
    shortName: isSoftwareGl ? 'Software WebGL' : shortenGpuName(rawRenderer),
    isSoftwareGl,
    cores,
    detectedTier,
    activeTier: detectedTier,
    effectiveDpr: isSoftwareGl ? 1.0 : Math.min(nativeDpr, spec.dprCap),
    dynamicScaled: false,
  };
}

function classifyGpuTier(
  renderer: string,
  cores: number,
  isSoftwareGl: boolean
): GraphicsTier {
  if (isSoftwareGl) return 'low';

  const r = renderer;

  // Tier 3 (Ultra): Dedicated desktop GPUs, Apple M-series, Snapdragon 8 Gen (Adreno 730+/8xx), flagship Mali/Immortalis
  const isUltraGpu =
    /\b(RTX|Quadro|TITAN)\b/i.test(r) ||
    /\bGTX\s*(1[06-9]\d{2}|20\d{2}|9[78]0)\b/i.test(r) ||
    /\bRadeon\s*(RX|PRO|VII)\b/i.test(r) ||
    /\bRX\s*[5-9]\d{2,3}\b/i.test(r) ||
    /\bArc\s*A[57]\d{2}\b/i.test(r) ||
    /\bApple\s*M[1-9]\b/i.test(r) ||
    /\bAdreno\s*(\(TM\)\s*)?(7[3-9]\d|8\d\d)\b/i.test(r) ||
    /\b(Immortalis-G|Mali-G715|Mali-G720|Mali-G725|Xclipse\s*9[4-9]0)\b/i.test(r);

  if (isUltraGpu) return 'ultra';

  // Tier 1 (Low): Entry / older mobile GPUs and very low-core devices
  const isLowGpu =
    /\bAdreno\s*(\(TM\)\s*)?([2-5]\d\d|60\d|61[0-9])\b/i.test(r) ||
    /\bMali-(4\d\d|T\d+|G[345]\d)\b/i.test(r) ||
    /\bPowerVR\s*(SGX|GE8)\b/i.test(r) ||
    /\bIntel\s*HD\s*Graphics\s*[2-5]\d\d\b/i.test(r);

  if (isLowGpu) return 'low';

  // Tier 2 (High): Mid-to-flagship mobile GPUs (Adreno 620-729, Mali-G7x/G68, Apple GPU) and modern integrated GPUs
  const isHighGpu =
    /\bAdreno\s*(\(TM\)\s*)?(6[2-9]\d|7[0-2]\d)\b/i.test(r) ||
    /\bMali-G(68|69|7\d)\b/i.test(r) ||
    /\bApple\s*GPU\b/i.test(r) ||
    /\b(Xclipse|PowerVR\s*Rogue|Intel.*(Iris|UHD|Xe|Arc)|Radeon\s*Graphics|Vega|GTX)\b/i.test(r);

  if (isHighGpu) {
    // Desktop Apple GPU (often masked as "Apple GPU" on Safari macOS) with >= 8 cores can handle Ultra
    const isDesktopViewport =
      typeof window !== 'undefined' && Math.max(window.screen.width, window.screen.height) >= 1200;
    if (/\bApple\s*GPU\b/i.test(r) && cores >= 8 && isDesktopViewport) {
      return 'ultra';
    }
    return 'high';
  }

  // Fallback classification based on hardware concurrency
  if (cores >= 8) return 'high';
  if (cores <= 3) return 'low';
  return 'high';
}

export function resolveGraphicsTier(
  preset: QualityPreset,
  detectedTier: GraphicsTier
): GraphicsTier {
  if (preset === 'auto') return detectedTier;
  return preset;
}
