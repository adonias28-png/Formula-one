import { AudioSourceMode, CustomAudioStatus } from './types';

/**
 * Broadcast-Quality Multi-Layer F1 Audio Engine & Auto-Slicing Sample Importer
 *
 * 1. Dynamic 3-Band Multi-Layer Engine Crossfading (1,000 - 19,000 RPM):
 *    - Layer 1 (Low-End Idle/Rumble, 200-800 Hz): Dominant 1,000-5,000 RPM
 *    - Layer 2 (Throaty Mid-Range Bark, 600-2,000 Hz): Dominant 5,000-12,000 RPM
 *    - Layer 3 (Screaming High-Pitch Exhaust Shriek, 1,500-5,500 Hz): Dominant 12,000-19,000 RPM
 *    - Supports 3 authentic presets: V10 19k RPM (2004), V8 18k RPM (Aspirated), V6 Turbo Hybrid
 * 2. Professional Broadcast SFX:
 *    - Gearbox Pops & Cracks: 50ms upshift combustion cut + sharp exhaust pop + backfire crackle burst;
 *      aggressive +2,400 RPM downshift throttle blip
 *    - Wide Binaural Aerodynamic Wind Rush: Dual stereo-panned pink/white noise channels swelling above 180 km/h
 *    - FIA Curb Rumble: Dual-layer low-frequency thumping impact vibration synchronized to wheel speed
 *    - Granular Tire Squeal: Multi-band progressive rubber screech + tread-block chatter scaling with
 *      cornering slip-angle, tire wear, and brake lockups
 *    - Stereo Rival Doppler Pass: Left/Right panned passing whoosh + engine whine/roar
 * 3. Professional Audio Importer / Auto-Slicer:
 *    - Accepts a single audio file OR multi-file sample pack (.mp3 / .wav / .ogg / .m4a)
 *    - Automatically slices long rev-sweep recordings into 3 seamless crossfade-looped RPM zones
 *      (Idle / Mid / High) sorted by spectral centroid & modulates across the full RPM range.
 */

const MIN_RPM = 1000;
const IDLE_RPM = 3200;
const BUILTIN_REAL_F1_URL = '/assets/aistudio/motor_f1_0b1d8f1a.mp3';

function safeTarget(
  param: AudioParam | null | undefined,
  value: number,
  now: number,
  tc: number
): void {
  if (!param || !Number.isFinite(value) || !Number.isFinite(now) || !Number.isFinite(tc)) {
    return;
  }
  param.setTargetAtTime(value, now, Math.max(0.001, tc));
}

interface EnginePresetSpec {
  idleRpm: number;
  redlineRpm: number;
  bankOrder: number;
  fireOrder: number;
  shriekOrder: number;
  turboWhistleGain: number;
  lowGainBoost: number;
  midGainBoost: number;
  highGainBoost: number;
  shriekPeakHz: number;
}

const ENGINE_PRESETS: Record<'v10' | 'v8' | 'v6_hybrid', EnginePresetSpec> = {
  v10: {
    idleRpm: 3400,
    redlineRpm: 19000,
    bankOrder: 2.5, // 5-cyl bank growl
    fireOrder: 5.0, // 10-cyl firing fundamental
    shriekOrder: 7.5, // V10 harmonic header scream
    turboWhistleGain: 0.0,
    lowGainBoost: 1.0,
    midGainBoost: 1.05,
    highGainBoost: 1.12,
    shriekPeakHz: 3150,
  },
  v8: {
    idleRpm: 3600,
    redlineRpm: 18000,
    bankOrder: 2.0, // 4-cyl bank bark
    fireOrder: 4.0, // 8-cyl firing fundamental
    shriekOrder: 6.0, // V8 metallic rasp
    turboWhistleGain: 0.0,
    lowGainBoost: 1.06,
    midGainBoost: 1.18,
    highGainBoost: 1.0,
    shriekPeakHz: 2650,
  },
  v6_hybrid: {
    idleRpm: 3000,
    redlineRpm: 12800,
    bankOrder: 1.5, // 3-cyl bank rumble
    fireOrder: 3.0, // 6-cyl turbo growl
    shriekOrder: 4.5, // Upper turbo exhaust edge
    turboWhistleGain: 0.14,
    lowGainBoost: 1.24,
    midGainBoost: 1.08,
    highGainBoost: 0.55,
    shriekPeakHz: 2150,
  },
};

function createWarmExhaustCurve(): Float32Array<ArrayBuffer> {
  const samples = 4096;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    const shaped =
      x >= 0
        ? Math.tanh(x * 1.72 + 0.16 * x * x)
        : Math.tanh(x * 1.48 - 0.09 * x * x);
    curve[i] = Math.max(-0.98, Math.min(0.98, shaped));
  }
  return curve;
}

function createDeepRumbleWave(ctx: AudioContext): PeriodicWave {
  const harmonics = 5;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const weights = [0, 1.0, 0.58, 0.28, 0.12, 0.05];
  for (let n = 1; n <= harmonics; n++) {
    real[n] = weights[n];
    imag[n] = 0;
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createMidBarkWave(ctx: AudioContext): PeriodicWave {
  const harmonics = 8;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const weights = [0, 1.0, 0.72, 0.44, 0.24, 0.14, 0.08, 0.04, 0.02];
  for (let n = 1; n <= harmonics; n++) {
    const phase = n * 0.34;
    real[n] = weights[n] * Math.cos(phase);
    imag[n] = weights[n] * Math.sin(phase);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function createHighShriekWave(ctx: AudioContext): PeriodicWave {
  // Band-limited header resonance wave for iconic 12k-19k RPM shriek without harsh aliasing
  const harmonics = 6;
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  const weights = [0, 1.0, 0.64, 0.32, 0.15, 0.06, 0.025];
  for (let n = 1; n <= harmonics; n++) {
    const phase = n * 0.52;
    real[n] = weights[n] * Math.cos(phase);
    imag[n] = weights[n] * Math.sin(phase);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/** Estimate dominant pitch/brightness of an AudioBuffer segment via zero-crossing rate */
function estimateZeroCrossingHz(data: Float32Array, start: number, len: number, sampleRate: number): number {
  let crossings = 0;
  const end = Math.min(data.length - 1, start + len);
  for (let i = start + 1; i < end; i++) {
    if ((data[i - 1] <= 0 && data[i] > 0) || (data[i - 1] >= 0 && data[i] < 0)) {
      crossings++;
    }
  }
  const durSec = Math.max(0.01, (end - start) / sampleRate);
  return crossings / (2 * durSec);
}

/** Compute RMS amplitude of an AudioBuffer segment */
function estimateRms(data: Float32Array, start: number, len: number): number {
  const end = Math.min(data.length, start + len);
  if (end <= start) return 0;
  let sumSq = 0;
  const step = Math.max(1, Math.floor((end - start) / 4000));
  let count = 0;
  for (let i = start; i < end; i += step) {
    const v = data[i];
    sumSq += v * v;
    count++;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

/**
 * Builds a single, crystal-clear, phase-aligned loop slice (zero double-voice overlap).
 * Finds the exact sample offset near the loop end that aligns in phase with the loop start
 * via normalized cross-correlation, then applies a brief (~22ms) equal-power seam blend.
 */
function buildPhaseAlignedLoopSlice(
  ctx: AudioContext,
  source: AudioBuffer,
  startSample: number,
  targetSamples: number
): AudioBuffer {
  const sr = source.sampleRate;
  const channels = Math.min(2, Math.max(1, source.numberOfChannels));
  const total = source.length;
  const ch0 = source.getChannelData(0);

  const safeStart = Math.max(0, Math.min(total - 2048, Math.floor(startSample)));
  const maxAvail = total - safeStart;
  const xfade = Math.min(Math.floor(sr * 0.022), Math.floor(maxAvail * 0.08));
  const minLoopLen = Math.max(2048, Math.min(maxAvail - xfade - 1, Math.floor(targetSamples * 0.72)));
  const maxLoopLen = Math.max(minLoopLen + 1, Math.min(maxAvail - xfade - 1, Math.floor(targetSamples)));

  // Search for best waveform phase alignment between loop start and loop wrap point
  const corrWin = Math.min(Math.floor(sr * 0.018), Math.max(64, xfade));
  const searchSpan = Math.min(Math.floor(sr * 0.045), maxLoopLen - minLoopLen);
  let bestOutLen = maxLoopLen;
  let bestCorr = -Infinity;

  let startEnergy = 0;
  for (let k = 0; k < corrWin; k += 2) {
    const a = ch0[safeStart + k];
    startEnergy += a * a;
  }

  const baseCand = maxLoopLen - searchSpan;
  for (let offset = 0; offset <= searchSpan; offset += 2) {
    const candLen = baseCand + offset;
    const endIdx = safeStart + candLen;
    if (endIdx + corrWin >= total) break;
    let dot = 0;
    let endEnergy = 0;
    for (let k = 0; k < corrWin; k += 2) {
      const a = ch0[safeStart + k];
      const b = ch0[endIdx + k];
      dot += a * b;
      endEnergy += b * b;
    }
    const corr = dot / (Math.sqrt(startEnergy * endEnergy) + 1e-9);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestOutLen = candLen;
    }
  }

  const outLen = Math.max(1024, bestOutLen);
  const outBuf = ctx.createBuffer(channels, outLen, sr);

  let peak = 0.001;
  for (let ch = 0; ch < channels; ch++) {
    const srcData = source.getChannelData(ch);
    const out = outBuf.getChannelData(ch);
    for (let i = 0; i < outLen; i++) {
      let val = srcData[safeStart + i];
      if (i < xfade && safeStart + outLen + i < total) {
        const t = i / Math.max(1, xfade);
        const fadeIn = Math.sin(t * Math.PI * 0.5);
        const fadeOut = Math.cos(t * Math.PI * 0.5);
        val = val * fadeIn + srcData[safeStart + outLen + i] * fadeOut;
      }
      out[i] = val;
      const abs = Math.abs(val);
      if (abs > peak) peak = abs;
    }
  }

  // Normalize gently to -1.5 dB for consistent clean headroom
  const norm = Math.min(3.0, 0.84 / peak);
  for (let ch = 0; ch < channels; ch++) {
    const out = outBuf.getChannelData(ch);
    for (let i = 0; i < outLen; i++) {
      out[i] *= norm;
    }
  }
  return outBuf;
}

/** Estimate dominant periodicity & fundamental frequency of a short mono window via autocorrelation */
function estimatePeriodicity(
  data: Float32Array,
  start: number,
  len: number,
  sampleRate: number
): { hz: number; corr: number } {
  const step = sampleRate > 32000 ? 4 : 2;
  const effSr = sampleRate / step;
  const minLag = Math.max(8, Math.floor(effSr / 950));
  const maxLag = Math.min(Math.floor(len / (2 * step)), Math.floor(effSr / 75));
  if (maxLag <= minLag) return { hz: 150, corr: 0 };

  let bestLag = minLag;
  let bestCorr = -1;
  const sampleCount = Math.floor(len / step);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let dot = 0;
    let e1 = 0;
    let e2 = 0;
    const limit = sampleCount - lag;
    for (let i = 0; i < limit; i += 2) {
      const a = data[start + i * step];
      const b = data[start + (i + lag) * step];
      dot += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const corr = dot / (Math.sqrt(e1 * e2) + 1e-9);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  return { hz: effSr / bestLag, corr: bestCorr };
}

/**
 * Scans a real F1 recording and extracts ONE pure, full-bodied, rock-steady sustained
 * engine segment (zero gearshifts, zero overlapping layers) for single-voice playback.
 */
function extractCleanSingleEngineLoop(ctx: AudioContext, buf: AudioBuffer): AudioBuffer {
  const sr = buf.sampleRate;
  const ch0 = buf.getChannelData(0);
  const durSec = buf.duration;

  if (durSec < 1.8) {
    return buildPhaseAlignedLoopSlice(ctx, buf, 0, buf.length);
  }

  const sliceSec = Math.min(0.92, Math.max(0.55, durSec * 0.12));
  const sliceSamples = Math.floor(sr * sliceSec);
  const stepSamples = Math.floor(sr * 0.35);
  const scanStart = Math.floor(sr * Math.min(2.0, durSec * 0.08));
  const scanEnd = Math.max(scanStart + sliceSamples + 1, buf.length - Math.floor(sr * 0.5));

  // Pass 1: find overall peak RMS so we target energetic full-throttle engine tone (not quiet idle/gap)
  let maxRms = 0.001;
  for (let s = scanStart; s + sliceSamples < scanEnd; s += stepSamples) {
    const r = estimateRms(ch0, s, sliceSamples);
    if (r > maxRms) maxRms = r;
  }

  // Pass 2: score candidates by pitch steadiness, harmonic periodicity, and full-bodied RMS
  let bestStart = Math.floor(buf.length * 0.35);
  let bestScore = -Infinity;
  const subLen = Math.floor(sliceSamples / 3);

  for (let s = scanStart; s + sliceSamples < scanEnd; s += stepSamples) {
    const rms = estimateRms(ch0, s, sliceSamples);
    if (rms < maxRms * 0.52) continue;

    const z1 = estimateZeroCrossingHz(ch0, s, subLen, sr);
    const z2 = estimateZeroCrossingHz(ch0, s + subLen, subLen, sr);
    const z3 = estimateZeroCrossingHz(ch0, s + subLen * 2, subLen, sr);
    const meanZ = (z1 + z2 + z3) / 3;
    if (meanZ < 200 || meanZ > 3400) continue;

    const zcrSpread =
      (Math.abs(z1 - meanZ) + Math.abs(z2 - meanZ) + Math.abs(z3 - meanZ)) /
      Math.max(80, meanZ);
    // Reject segments containing gearshifts or steep sweeps early
    if (zcrSpread > 0.24) continue;

    const p1 = estimatePeriodicity(ch0, s, subLen, sr);
    const p2 = estimatePeriodicity(ch0, s + subLen, subLen, sr);
    const p3 = estimatePeriodicity(ch0, s + subLen * 2, subLen, sr);
    const avgHz = (p1.hz + p2.hz + p3.hz) / 3;
    const avgCorr = (p1.corr + p2.corr + p3.corr) / 3;
    const pitchDev =
      Math.max(Math.abs(p1.hz - avgHz), Math.abs(p2.hz - avgHz), Math.abs(p3.hz - avgHz)) /
      Math.max(40, avgHz);

    // Strongly reward rock-steady single-pitch harmonic tone with full body
    const rmsScore = rms / maxRms;
    const score = avgCorr * 3.0 + rmsScore * 1.4 - pitchDev * 8.5 - zcrSpread * 1.8;
    if (score > bestScore) {
      bestScore = score;
      bestStart = s;
    }
  }

  return buildPhaseAlignedLoopSlice(ctx, buf, bestStart, sliceSamples);
}

export interface RivalDopplerInput {
  /** 0 = far away / silent, 1 = wheel-to-wheel alongside */
  proximity: number;
  /** Positive = approaching rapidly, negative = receding behind */
  closingSpeedMps: number;
  /** Rival car speed in km/h */
  rivalSpeedKmh: number;
  /** Optional lateral stereo pan (-1 = rival on left, +1 = rival on right) */
  lateralPan?: number;
}

interface CustomZoneSlot {
  buffer: AudioBuffer;
  source: AudioBufferSourceNode | null;
  gain: GainNode;
  basePlaybackRate: number;
}

export class F1AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  // =========================================================================
  // 3-LAYER DYNAMIC MULTI-BAND ENGINE ARCHITECTURE (1,000 - 19,000 RPM)
  // =========================================================================
  // Layer 1: Deep Low-End Idle/Rumble (200-800 Hz, dominant 1k-5k RPM)
  private oscLowCrank: OscillatorNode | null = null;
  private oscLowSub: OscillatorNode | null = null;
  private lowNoiseFilter: BiquadFilterNode | null = null;
  private lowNoiseGain: GainNode | null = null;
  private layerLowFilter: BiquadFilterNode | null = null;
  private layerLowGain: GainNode | null = null;

  // Layer 2: Throaty Mid-Range Bark (600-2,000 Hz, dominant 5k-12k RPM)
  private oscMidBankA: OscillatorNode | null = null;
  private oscMidBankB: OscillatorNode | null = null;
  private midNoiseFilter: BiquadFilterNode | null = null;
  private midNoiseGain: GainNode | null = null;
  private layerMidFilter: BiquadFilterNode | null = null;
  private layerMidGain: GainNode | null = null;

  // Layer 3: Screaming High-Pitch Exhaust Shriek (1,500-5,500 Hz, dominant 12k-19k RPM)
  private oscHighFire: OscillatorNode | null = null;
  private oscHighShriek: OscillatorNode | null = null;
  private oscTurboWhistle: OscillatorNode | null = null;
  private turboWhistleGain: GainNode | null = null;
  private layerHighFilter: BiquadFilterNode | null = null;
  private layerHighGain: GainNode | null = null;

  // Unified Exhaust Saturation & Broadcast Onboard Mic EQ Bus
  private exhaustDriveGain: GainNode | null = null;
  private lowBodyShelf: BiquadFilterNode | null = null;
  private throatPeakFilter: BiquadFilterNode | null = null;
  private shriekPresenceFilter: BiquadFilterNode | null = null;
  private exhaustLp: BiquadFilterNode | null = null;
  private engineBusGain: GainNode | null = null;

  // Subtle Sequential Gearbox Whine
  private gearboxOsc: OscillatorNode | null = null;
  private gearboxFilter: BiquadFilterNode | null = null;
  private gearboxGain: GainNode | null = null;

  // Stereo Rival Doppler Pass (Real F1 Loop + Synth Backup + Air Whoosh + StereoPanner)
  private rivalOsc: OscillatorNode | null = null;
  private rivalFilter: BiquadFilterNode | null = null;
  private rivalGain: GainNode | null = null;
  private rivalRealSource: AudioBufferSourceNode | null = null;
  private rivalRealFilter: BiquadFilterNode | null = null;
  private rivalRealGain: GainNode | null = null;
  private rivalWhooshFilter: BiquadFilterNode | null = null;
  private rivalWhooshGain: GainNode | null = null;
  private rivalPanner: StereoPannerNode | null = null;

  // Built-in Real F1 Recording (/assets/aistudio/motor_f1_0b1d8f1a.mp3) 3-Zone Speed/RPM Bus
  private realF1Zones: CustomZoneSlot[] = [];
  private realF1BodyShelf: BiquadFilterNode | null = null;
  private realF1Filter: BiquadFilterNode | null = null;
  private realF1BusGain: GainNode | null = null;
  private realF1ArrayBufferPromise: Promise<ArrayBuffer | null> | null = null;
  private realF1Loading = false;
  private realF1Ready = false;

  // Custom Imported Audio / Auto-Sliced Multi-Zone Sample Pack Bus
  private customZones: CustomZoneSlot[] = [];
  private customFilter: BiquadFilterNode | null = null;
  private customBusGain: GainNode | null = null;
  private customFileName: string | null = null;
  private customDurationSec = 0;
  private customModeLabel = '';

  // Granular Tire Squeal (Dual-band rubber screech + chatter amplitude modulation)
  private screechMainFilter: BiquadFilterNode | null = null;
  private screechHarmFilter: BiquadFilterNode | null = null;
  private screechMainGain: GainNode | null = null;
  private screechHarmGain: GainNode | null = null;

  // Wide Binaural Aerodynamic Wind Rush (>180 km/h)
  private windLeftFilter: BiquadFilterNode | null = null;
  private windRightFilter: BiquadFilterNode | null = null;
  private windLeftGain: GainNode | null = null;
  private windRightGain: GainNode | null = null;

  // FIA Curb Rumble (Low-frequency dual thump + surface impact vibration)
  private curbOsc: OscillatorNode | null = null;
  private curbSubOsc: OscillatorNode | null = null;
  private curbGain: GainNode | null = null;
  private curbThumpNoiseFilter: BiquadFilterNode | null = null;
  private curbThumpNoiseGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private brightNoiseBuffer: AudioBuffer | null = null;

  private initialized = false;
  private enabled = true;
  private audioSource: AudioSourceMode = 'real_f1';

  // Mechanical state timers & organic roughness phase
  private lastGear = 1;
  private lastRpm = IDLE_RPM;
  private upshiftCutTimer = 0; // Crisp 50ms ignition combustion cut
  private downshiftBlipTimer = 0;
  private overrunCrackleAccum = 0;
  private limiterPhase = 0;
  private revBouncePhase = 0;
  private flutterPhase = 0;
  private squealGranularPhase = 0;
  private curbPulsePhase = 0;

  // Menu "Test Rev" Preview Loop
  private testRevRaf = 0;
  private testRevActive = false;

  constructor() {
    this.prefetchBuiltInRealF1Audio();
  }

  private prefetchBuiltInRealF1Audio(): void {
    if (this.realF1ArrayBufferPromise || typeof fetch !== 'function') return;
    this.realF1ArrayBufferPromise = fetch(BUILTIN_REAL_F1_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null);
  }

  private async loadBuiltInRealF1Audio(): Promise<void> {
    if (this.realF1Ready || this.realF1Loading || !this.ctx) return;
    this.realF1Loading = true;
    try {
      this.prefetchBuiltInRealF1Audio();
      const rawBuf = await this.realF1ArrayBufferPromise;
      if (!rawBuf || !this.ctx || !this.realF1BodyShelf) {
        this.realF1Loading = false;
        return;
      }
      const decoded = await this.ctx.decodeAudioData(rawBuf.slice(0));
      if (!this.ctx || !this.realF1BodyShelf) {
        this.realF1Loading = false;
        return;
      }
      // Extract ONE pure, steady-pitch, phase-aligned loop so there is NEVER a mixed/doubled sound
      const cleanLoopBuf = extractCleanSingleEngineLoop(this.ctx, decoded);
      this.stopRealF1ZoneSources();

      const singleGain = this.ctx.createGain();
      singleGain.gain.value = 1.0;
      this.realF1Zones = [
        { buffer: cleanLoopBuf, source: null, gain: singleGain, basePlaybackRate: 0.62 },
      ];
      this.startRealF1ZoneSources();

      this.realF1Ready = true;
    } catch {
      // Gracefully fall back to procedural V10 if decode fails
    } finally {
      this.realF1Loading = false;
    }
  }

  private stopRealF1ZoneSources(): void {
    for (const slot of this.realF1Zones) {
      if (slot.source) {
        try {
          slot.source.stop();
          slot.source.disconnect();
        } catch {
          // ignore
        }
        slot.source = null;
      }
      try {
        slot.gain.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.rivalRealSource) {
      try {
        this.rivalRealSource.stop();
        this.rivalRealSource.disconnect();
      } catch {
        // ignore
      }
      this.rivalRealSource = null;
    }
  }

  private startRealF1ZoneSources(): void {
    if (!this.ctx || !this.realF1BodyShelf) return;
    for (let i = 0; i < this.realF1Zones.length; i++) {
      const slot = this.realF1Zones[i];
      if (slot.source) {
        try {
          slot.source.stop();
          slot.source.disconnect();
        } catch {
          // ignore
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.loop = true;
      src.playbackRate.value = slot.basePlaybackRate;
      src.connect(slot.gain);
      slot.gain.connect(this.realF1BodyShelf);
      // Slight phase offset per zone prevents comb-filtering during crossfades
      const offset = (i * 0.23) % Math.max(0.1, slot.buffer.duration * 0.5);
      src.start(0, offset);
      slot.source = src;
    }
  }

  public initAndUnlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -11;
      compressor.knee.value = 14;
      compressor.ratio.value = 4.8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.11;
      compressor.connect(ctx.destination);
      this.compressor = compressor;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.9 : 0.0;
      master.connect(compressor);
      this.masterGain = master;

      // Buffer A: Warm pink/brown stereo noise (2 decorrelated channels for true binaural wind)
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const out = noiseBuffer.getChannelData(ch);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let brown = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.032;
          b1 = 0.985 * b1 + white * 0.044;
          b2 = 0.95 * b2 + white * 0.055;
          brown = (brown + 0.028 * white) / 1.028;
          out[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + brown * 1.65 + white * 0.18) * 0.65));
        }
      }
      this.noiseBuffer = noiseBuffer;

      // Buffer B: Crisp white/pink hybrid buffer for binaural wind air-hiss & tire squeal
      const brightBuffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const out = brightBuffer.getChannelData(ch);
        let p0 = 0;
        let p1 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          p0 = 0.96 * p0 + white * 0.14;
          p1 = 0.85 * p1 + white * 0.22;
          out[i] = Math.max(-1, Math.min(1, (p0 + p1 + white * 0.45) * 0.65));
        }
      }
      this.brightNoiseBuffer = brightBuffer;

      // =====================================================================
      // 1. MULTI-LAYER BROADCAST F1 ENGINE (LOW / MID / HIGH CROSSFADE)
      // =====================================================================
      const deepWave = createDeepRumbleWave(ctx);
      const midWave = createMidBarkWave(ctx);
      const shriekWave = createHighShriekWave(ctx);

      const exhaustDriveGain = ctx.createGain();
      exhaustDriveGain.gain.value = 1.0;

      const shaper = ctx.createWaveShaper();
      shaper.curve = createWarmExhaustCurve();
      shaper.oversample = '4x';

      const lowBodyShelf = ctx.createBiquadFilter();
      lowBodyShelf.type = 'lowshelf';
      lowBodyShelf.frequency.value = 260;
      lowBodyShelf.gain.value = 5.5;

      const throatPeakFilter = ctx.createBiquadFilter();
      throatPeakFilter.type = 'peaking';
      throatPeakFilter.frequency.value = 920;
      throatPeakFilter.Q.value = 1.15;
      throatPeakFilter.gain.value = 3.8;

      const shriekPresenceFilter = ctx.createBiquadFilter();
      shriekPresenceFilter.type = 'peaking';
      shriekPresenceFilter.frequency.value = 2900;
      shriekPresenceFilter.Q.value = 1.2;
      shriekPresenceFilter.gain.value = 2.0;

      const exhaustLp = ctx.createBiquadFilter();
      exhaustLp.type = 'lowpass';
      exhaustLp.frequency.value = 5200;
      exhaustLp.Q.value = 0.72;

      const engineBusGain = ctx.createGain();
      engineBusGain.gain.value = 0.0;

      exhaustDriveGain
        .connect(shaper)
        .connect(lowBodyShelf)
        .connect(throatPeakFilter)
        .connect(shriekPresenceFilter)
        .connect(exhaustLp)
        .connect(engineBusGain)
        .connect(master);

      const startTime = ctx.currentTime + 0.015;
      const idleCrankHz = IDLE_RPM / 60;

      // --- LAYER 1: Deep Low-End Idle/Rumble (200-800 Hz, 1k-5k RPM) ---
      const layerLowFilter = ctx.createBiquadFilter();
      layerLowFilter.type = 'lowpass';
      layerLowFilter.frequency.value = 580;
      layerLowFilter.Q.value = 1.1;

      const layerLowGain = ctx.createGain();
      layerLowGain.gain.value = 0.75;

      const oscLowCrank = ctx.createOscillator();
      oscLowCrank.setPeriodicWave(deepWave);
      oscLowCrank.frequency.value = idleCrankHz;

      const oscLowSub = ctx.createOscillator();
      oscLowSub.type = 'triangle';
      oscLowSub.frequency.value = idleCrankHz * 2.0;

      const lowNoiseSrc = ctx.createBufferSource();
      lowNoiseSrc.buffer = noiseBuffer;
      lowNoiseSrc.loop = true;
      const lowNoiseFilter = ctx.createBiquadFilter();
      lowNoiseFilter.type = 'bandpass';
      lowNoiseFilter.frequency.value = 340;
      lowNoiseFilter.Q.value = 1.2;
      const lowNoiseGain = ctx.createGain();
      lowNoiseGain.gain.value = 0.25;

      oscLowCrank.connect(layerLowFilter);
      oscLowSub.connect(layerLowFilter);
      lowNoiseSrc.connect(lowNoiseFilter).connect(lowNoiseGain).connect(layerLowFilter);
      layerLowFilter.connect(layerLowGain).connect(exhaustDriveGain);

      // --- LAYER 2: Throaty Mid-Range Bark (600-2,000 Hz, 5k-12k RPM) ---
      const layerMidFilter = ctx.createBiquadFilter();
      layerMidFilter.type = 'bandpass';
      layerMidFilter.frequency.value = 1050;
      layerMidFilter.Q.value = 0.75;

      const layerMidGain = ctx.createGain();
      layerMidGain.gain.value = 0.35;

      const oscMidBankA = ctx.createOscillator();
      oscMidBankA.setPeriodicWave(midWave);
      oscMidBankA.frequency.value = idleCrankHz * 2.5;

      const oscMidBankB = ctx.createOscillator();
      oscMidBankB.setPeriodicWave(midWave);
      oscMidBankB.frequency.value = idleCrankHz * 5.0 + 1.2;

      const midNoiseSrc = ctx.createBufferSource();
      midNoiseSrc.buffer = noiseBuffer;
      midNoiseSrc.loop = true;
      const midNoiseFilter = ctx.createBiquadFilter();
      midNoiseFilter.type = 'bandpass';
      midNoiseFilter.frequency.value = 980;
      midNoiseFilter.Q.value = 1.0;
      const midNoiseGain = ctx.createGain();
      midNoiseGain.gain.value = 0.22;

      oscMidBankA.connect(layerMidFilter);
      oscMidBankB.connect(layerMidFilter);
      midNoiseSrc.connect(midNoiseFilter).connect(midNoiseGain).connect(layerMidFilter);
      layerMidFilter.connect(layerMidGain).connect(exhaustDriveGain);

      // --- LAYER 3: Screaming High-Pitch Exhaust Shriek (1,500-5,500 Hz, 12k-19k RPM) ---
      const layerHighFilter = ctx.createBiquadFilter();
      layerHighFilter.type = 'bandpass';
      layerHighFilter.frequency.value = 2850;
      layerHighFilter.Q.value = 0.85;

      const layerHighGain = ctx.createGain();
      layerHighGain.gain.value = 0.0;

      const oscHighFire = ctx.createOscillator();
      oscHighFire.setPeriodicWave(shriekWave);
      oscHighFire.frequency.value = idleCrankHz * 5.0;

      const oscHighShriek = ctx.createOscillator();
      oscHighShriek.type = 'triangle';
      oscHighShriek.frequency.value = idleCrankHz * 7.5;

      const oscTurboWhistle = ctx.createOscillator();
      oscTurboWhistle.type = 'sine';
      oscTurboWhistle.frequency.value = 2400;
      const turboWhistleGain = ctx.createGain();
      turboWhistleGain.gain.value = 0.0;

      oscHighFire.connect(layerHighFilter);
      oscHighShriek.connect(layerHighFilter);
      oscTurboWhistle.connect(turboWhistleGain).connect(engineBusGain);
      layerHighFilter.connect(layerHighGain).connect(exhaustDriveGain);

      oscLowCrank.start(startTime);
      oscLowSub.start(startTime);
      lowNoiseSrc.start(startTime);
      oscMidBankA.start(startTime);
      oscMidBankB.start(startTime);
      midNoiseSrc.start(startTime);
      oscHighFire.start(startTime);
      oscHighShriek.start(startTime);
      oscTurboWhistle.start(startTime);

      this.oscLowCrank = oscLowCrank;
      this.oscLowSub = oscLowSub;
      this.lowNoiseFilter = lowNoiseFilter;
      this.lowNoiseGain = lowNoiseGain;
      this.layerLowFilter = layerLowFilter;
      this.layerLowGain = layerLowGain;

      this.oscMidBankA = oscMidBankA;
      this.oscMidBankB = oscMidBankB;
      this.midNoiseFilter = midNoiseFilter;
      this.midNoiseGain = midNoiseGain;
      this.layerMidFilter = layerMidFilter;
      this.layerMidGain = layerMidGain;

      this.oscHighFire = oscHighFire;
      this.oscHighShriek = oscHighShriek;
      this.oscTurboWhistle = oscTurboWhistle;
      this.turboWhistleGain = turboWhistleGain;
      this.layerHighFilter = layerHighFilter;
      this.layerHighGain = layerHighGain;

      this.exhaustDriveGain = exhaustDriveGain;
      this.lowBodyShelf = lowBodyShelf;
      this.throatPeakFilter = throatPeakFilter;
      this.shriekPresenceFilter = shriekPresenceFilter;
      this.exhaustLp = exhaustLp;
      this.engineBusGain = engineBusGain;

      // =====================================================================
      // 2. BUILT-IN REAL F1 ENGINE BUS + CUSTOM IMPORTED SAMPLE PACK BUS
      // =====================================================================
      const realF1BodyShelf = ctx.createBiquadFilter();
      realF1BodyShelf.type = 'lowshelf';
      realF1BodyShelf.frequency.value = 240;
      realF1BodyShelf.gain.value = 3.2;

      const realF1Filter = ctx.createBiquadFilter();
      realF1Filter.type = 'lowpass';
      realF1Filter.frequency.value = 8500;
      realF1Filter.Q.value = 0.65;

      const realF1BusGain = ctx.createGain();
      realF1BusGain.gain.value = 0.0;

      realF1BodyShelf.connect(realF1Filter).connect(realF1BusGain).connect(master);
      this.realF1BodyShelf = realF1BodyShelf;
      this.realF1Filter = realF1Filter;
      this.realF1BusGain = realF1BusGain;

      const customFilter = ctx.createBiquadFilter();
      customFilter.type = 'lowpass';
      customFilter.frequency.value = 5200;
      customFilter.Q.value = 0.72;

      const customBusGain = ctx.createGain();
      customBusGain.gain.value = 0.0;

      customFilter.connect(customBusGain).connect(master);
      this.customFilter = customFilter;
      this.customBusGain = customBusGain;

      // =====================================================================
      // 3. SEQUENTIAL STRAIGHT-CUT GEARBOX WHINE
      // =====================================================================
      const gearboxOsc = ctx.createOscillator();
      gearboxOsc.type = 'sine';
      gearboxOsc.frequency.value = 520;
      const gearboxFilter = ctx.createBiquadFilter();
      gearboxFilter.type = 'bandpass';
      gearboxFilter.frequency.value = 980;
      gearboxFilter.Q.value = 3.4;
      const gearboxGain = ctx.createGain();
      gearboxGain.gain.value = 0.0;
      gearboxOsc.connect(gearboxFilter).connect(gearboxGain).connect(master);
      gearboxOsc.start(startTime);

      this.gearboxOsc = gearboxOsc;
      this.gearboxFilter = gearboxFilter;
      this.gearboxGain = gearboxGain;

      // =====================================================================
      // 4. STEREO RIVAL DOPPLER PASSING ENGINE (REAL F1 + SYNTH FALLBACK + WHOOSH)
      // =====================================================================
      const rivalPanner = ctx.createStereoPanner();
      rivalPanner.pan.value = 0;
      rivalPanner.connect(master);

      const rivalOsc = ctx.createOscillator();
      rivalOsc.setPeriodicWave(midWave);
      rivalOsc.frequency.value = 420;
      const rivalFilter = ctx.createBiquadFilter();
      rivalFilter.type = 'lowpass';
      rivalFilter.frequency.value = 1450;
      rivalFilter.Q.value = 1.25;
      const rivalGain = ctx.createGain();
      rivalGain.gain.value = 0.0;
      rivalOsc.connect(rivalFilter).connect(rivalGain).connect(rivalPanner);
      rivalOsc.start(startTime);

      const rivalRealFilter = ctx.createBiquadFilter();
      rivalRealFilter.type = 'lowpass';
      rivalRealFilter.frequency.value = 3200;
      rivalRealFilter.Q.value = 0.85;
      const rivalRealGain = ctx.createGain();
      rivalRealGain.gain.value = 0.0;
      rivalRealFilter.connect(rivalRealGain).connect(rivalPanner);

      const rivalWhooshSrc = ctx.createBufferSource();
      rivalWhooshSrc.buffer = brightBuffer;
      rivalWhooshSrc.loop = true;
      const rivalWhooshFilter = ctx.createBiquadFilter();
      rivalWhooshFilter.type = 'bandpass';
      rivalWhooshFilter.frequency.value = 620;
      rivalWhooshFilter.Q.value = 1.0;
      const rivalWhooshGain = ctx.createGain();
      rivalWhooshGain.gain.value = 0.0;
      rivalWhooshSrc.connect(rivalWhooshFilter).connect(rivalWhooshGain).connect(rivalPanner);
      rivalWhooshSrc.start(startTime);

      this.rivalOsc = rivalOsc;
      this.rivalFilter = rivalFilter;
      this.rivalGain = rivalGain;
      this.rivalRealFilter = rivalRealFilter;
      this.rivalRealGain = rivalRealGain;
      this.rivalWhooshFilter = rivalWhooshFilter;
      this.rivalWhooshGain = rivalWhooshGain;
      this.rivalPanner = rivalPanner;

      // =====================================================================
      // 5. GRANULAR TIRE SQUEAL (DUAL-BAND RUBBER SCREECH + LOCKUP HARMONIC)
      // =====================================================================
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = brightBuffer;
      screechSrc.loop = true;

      const screechMainFilter = ctx.createBiquadFilter();
      screechMainFilter.type = 'bandpass';
      screechMainFilter.frequency.value = 1050;
      screechMainFilter.Q.value = 6.2;
      const screechMainGain = ctx.createGain();
      screechMainGain.gain.value = 0.0;

      const screechHarmFilter = ctx.createBiquadFilter();
      screechHarmFilter.type = 'bandpass';
      screechHarmFilter.frequency.value = 1860;
      screechHarmFilter.Q.value = 8.0;
      const screechHarmGain = ctx.createGain();
      screechHarmGain.gain.value = 0.0;

      screechSrc.connect(screechMainFilter).connect(screechMainGain).connect(master);
      screechSrc.connect(screechHarmFilter).connect(screechHarmGain).connect(master);
      screechSrc.start(startTime);

      this.screechMainFilter = screechMainFilter;
      this.screechMainGain = screechMainGain;
      this.screechHarmFilter = screechHarmFilter;
      this.screechHarmGain = screechHarmGain;

      // =====================================================================
      // 6. WIDE BINAURAL AERODYNAMIC WIND RUSH (>180 KM/H)
      // =====================================================================
      const windLeftSrc = ctx.createBufferSource();
      windLeftSrc.buffer = brightBuffer;
      windLeftSrc.loop = true;
      const windLeftFilter = ctx.createBiquadFilter();
      windLeftFilter.type = 'bandpass';
      windLeftFilter.frequency.value = 540;
      windLeftFilter.Q.value = 0.65;
      const windLeftGain = ctx.createGain();
      windLeftGain.gain.value = 0.0;
      const windLeftPan = ctx.createStereoPanner();
      windLeftPan.pan.value = -0.85;
      windLeftSrc.connect(windLeftFilter).connect(windLeftGain).connect(windLeftPan).connect(master);
      windLeftSrc.start(startTime, 0.0);

      const windRightSrc = ctx.createBufferSource();
      windRightSrc.buffer = brightBuffer;
      windRightSrc.loop = true;
      const windRightFilter = ctx.createBiquadFilter();
      windRightFilter.type = 'bandpass';
      windRightFilter.frequency.value = 610;
      windRightFilter.Q.value = 0.65;
      const windRightGain = ctx.createGain();
      windRightGain.gain.value = 0.0;
      const windRightPan = ctx.createStereoPanner();
      windRightPan.pan.value = 0.85;
      windRightSrc.connect(windRightFilter).connect(windRightGain).connect(windRightPan).connect(master);
      windRightSrc.start(startTime, 0.87); // Decorrelated stereo offset for expansive binaural width

      this.windLeftFilter = windLeftFilter;
      this.windLeftGain = windLeftGain;
      this.windRightFilter = windRightFilter;
      this.windRightGain = windRightGain;

      // =====================================================================
      // 7. FIA CURB RUMBLE (LOW-FREQUENCY THUMPING VIBRATION)
      // =====================================================================
      const curbOsc = ctx.createOscillator();
      curbOsc.type = 'triangle';
      curbOsc.frequency.value = 56;
      const curbSubOsc = ctx.createOscillator();
      curbSubOsc.type = 'sine';
      curbSubOsc.frequency.value = 34;
      const curbFilter = ctx.createBiquadFilter();
      curbFilter.type = 'lowpass';
      curbFilter.frequency.value = 150;
      const curbGain = ctx.createGain();
      curbGain.gain.value = 0.0;
      curbOsc.connect(curbFilter);
      curbSubOsc.connect(curbFilter);
      curbFilter.connect(curbGain).connect(master);
      curbOsc.start(startTime);
      curbSubOsc.start(startTime);

      const curbNoiseSrc = ctx.createBufferSource();
      curbNoiseSrc.buffer = noiseBuffer;
      curbNoiseSrc.loop = true;
      const curbThumpNoiseFilter = ctx.createBiquadFilter();
      curbThumpNoiseFilter.type = 'lowpass';
      curbThumpNoiseFilter.frequency.value = 190;
      const curbThumpNoiseGain = ctx.createGain();
      curbThumpNoiseGain.gain.value = 0.0;
      curbNoiseSrc.connect(curbThumpNoiseFilter).connect(curbThumpNoiseGain).connect(master);
      curbNoiseSrc.start(startTime);

      this.curbOsc = curbOsc;
      this.curbSubOsc = curbSubOsc;
      this.curbGain = curbGain;
      this.curbThumpNoiseFilter = curbThumpNoiseFilter;
      this.curbThumpNoiseGain = curbThumpNoiseGain;

      this.initialized = true;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      void this.loadBuiltInRealF1Audio();

      if (this.customZones.length > 0) {
        this.startCustomZoneSources();
      }
    } catch {
      // Gracefully ignore if Web Audio is blocked
    }
  }

  private stopCustomZoneSources(): void {
    for (const slot of this.customZones) {
      if (slot.source) {
        try {
          slot.source.stop();
          slot.source.disconnect();
        } catch {
          // ignore
        }
        slot.source = null;
      }
      try {
        slot.gain.disconnect();
      } catch {
        // ignore
      }
    }
  }

  private startCustomZoneSources(): void {
    if (!this.ctx || !this.customFilter) return;
    for (const slot of this.customZones) {
      if (slot.source) {
        try {
          slot.source.stop();
          slot.source.disconnect();
        } catch {
          // ignore
        }
      }
      const src = this.ctx.createBufferSource();
      src.buffer = slot.buffer;
      src.loop = true;
      src.playbackRate.value = slot.basePlaybackRate;
      src.connect(slot.gain);
      slot.gain.connect(this.customFilter);
      src.start();
      slot.source = src;
    }
  }

  /**
   * Decodes a single audio file OR multi-file sample pack (.mp3/.wav/.ogg/.m4a),
   * auto-slicing long rev-sweep files into 3 seamless RPM zones (Idle / Mid / High)
   * sorted by spectral brightness so custom packs crossfade smoothly from idle to 19,000 RPM.
   */
  public async importCustomAudio(input: File | File[]): Promise<CustomAudioStatus> {
    this.initAndUnlock();

    if (!this.ctx) {
      throw new Error('Web Audio indisponível neste navegador.');
    }
    const ctx = this.ctx;
    const files = Array.isArray(input) ? input.slice(0, 3) : [input];
    if (files.length === 0) {
      throw new Error('Nenhum arquivo de áudio selecionado.');
    }

    const decodedBuffers: { buf: AudioBuffer; zcr: number; name: string }[] = [];
    for (const file of files) {
      const arrayBuf = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const ch0 = decoded.getChannelData(0);
      const zcr = estimateZeroCrossingHz(ch0, 0, ch0.length, decoded.sampleRate);
      decodedBuffers.push({ buf: decoded, zcr, name: file.name });
    }

    this.stopCustomZoneSources();
    const nextZones: CustomZoneSlot[] = [];

    if (decodedBuffers.length >= 2) {
      // Multi-file Sample Pack: sort automatically from lowest pitch (Idle) -> highest pitch (Redline)
      decodedBuffers.sort((a, b) => a.zcr - b.zcr);
      for (const item of decodedBuffers) {
        const loopBuf = buildPhaseAlignedLoopSlice(
          ctx,
          item.buf,
          0,
          Math.min(item.buf.length, Math.floor(item.buf.sampleRate * 1.4))
        );
        const g = ctx.createGain();
        g.gain.value = 0.0;
        nextZones.push({ buffer: loopBuf, source: null, gain: g, basePlaybackRate: 0.85 });
      }
      this.customFileName =
        decodedBuffers.length === 2
          ? `${decodedBuffers[0].name} + 1`
          : `Pack ${decodedBuffers.length}x (${decodedBuffers[0].name})`;
      this.customDurationSec = decodedBuffers.reduce((s, d) => s + d.buf.duration, 0);
      this.customModeLabel = `Pack ${decodedBuffers.length} Camadas (Auto-Pitch)`;
    } else {
      const single = decodedBuffers[0];
      const buf = single.buf;
      this.customFileName = single.name;
      this.customDurationSec = buf.duration;

      // Single pure phase-aligned voice (prevents overlapping double-audio artifacts!)
      const loopBuf = extractCleanSingleEngineLoop(ctx, buf);
      const g = ctx.createGain();
      g.gain.value = 1.0;
      nextZones.push({ buffer: loopBuf, source: null, gain: g, basePlaybackRate: 0.62 });
      this.customModeLabel = 'Loop Puro Sincronizado (0.50x–1.75x)';
    }

    this.customZones = nextZones;
    this.startCustomZoneSources();
    this.audioSource = 'custom';
    return this.getCustomAudioStatus();
  }

  public getCustomAudioStatus(): CustomAudioStatus {
    return {
      loaded: this.customZones.length > 0,
      fileName: this.customFileName,
      durationSec: this.customDurationSec,
      sliceCount: this.customZones.length,
      modeLabel: this.customModeLabel,
    };
  }

  public setAudioSource(mode: AudioSourceMode): void {
    if (mode === 'custom' && this.customZones.length === 0) {
      this.audioSource = 'real_f1';
      return;
    }
    this.audioSource = mode;
    if (mode === 'real_f1' && this.initialized && !this.realF1Ready) {
      void this.loadBuiltInRealF1Audio();
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stopTestRev();
    }
    if (this.masterGain && this.ctx) {
      safeTarget(this.masterGain.gain, enabled ? 0.9 : 0.0, this.ctx.currentTime, 0.035);
    }
  }

  public silence(): void {
    if (this.testRevActive) return;
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    safeTarget(this.engineBusGain?.gain, 0, now, 0.055);
    safeTarget(this.realF1BusGain?.gain, 0, now, 0.055);
    safeTarget(this.customBusGain?.gain, 0, now, 0.055);
    safeTarget(this.gearboxGain?.gain, 0, now, 0.05);
    safeTarget(this.rivalGain?.gain, 0, now, 0.05);
    safeTarget(this.rivalRealGain?.gain, 0, now, 0.05);
    safeTarget(this.rivalWhooshGain?.gain, 0, now, 0.05);
    safeTarget(this.screechMainGain?.gain, 0, now, 0.05);
    safeTarget(this.screechHarmGain?.gain, 0, now, 0.05);
    safeTarget(this.windLeftGain?.gain, 0, now, 0.05);
    safeTarget(this.windRightGain?.gain, 0, now, 0.05);
    safeTarget(this.curbGain?.gain, 0, now, 0.04);
    safeTarget(this.curbThumpNoiseGain?.gain, 0, now, 0.04);
  }

  public stopTestRev(): void {
    if (this.testRevRaf) {
      cancelAnimationFrame(this.testRevRaf);
      this.testRevRaf = 0;
    }
    if (this.testRevActive) {
      this.testRevActive = false;
      this.silence();
    }
  }

  /**
   * Plays a 2.8-second broadcast rev-and-upshift demo inside Settings showcasing
   * all 3 crossfade layers (Low Rumble -> Mid Bark -> 19k RPM Shriek + Gearbox Pops).
   */
  public playTestRev(): void {
    this.initAndUnlock();
    if (!this.initialized || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.enabled) {
      this.setEnabled(true);
    }

    this.stopTestRev();
    this.testRevActive = true;
    let startMs: number | null = null;
    let prevMs = 0;
    this.lastGear = 1;
    let upshifted2 = false;
    let upshifted3 = false;

    const stepPreview = (nowMs: number) => {
      if (!this.testRevActive || !this.initialized) return;
      if (startMs === null) {
        startMs = nowMs;
        prevMs = nowMs;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      const elapsed = Math.max(0, (nowMs - startMs) / 1000);

      if (elapsed >= 3.2) {
        this.testRevActive = false;
        this.testRevRaf = 0;
        this.silence();
        return;
      }

      let rpmNorm = 0.0;
      let throttle = 1.0;
      let gear = 1;
      let speedKmh = 20;

      if (elapsed < 0.95) {
        const t = Math.max(0, Math.min(1, elapsed / 0.95));
        rpmNorm = 0.06 + Math.pow(t, 0.85) * 0.9;
        throttle = 1.0;
        gear = 1;
        speedKmh = 18 + t * 102;
      } else if (elapsed < 1.7) {
        if (!upshifted2) {
          upshifted2 = true;
          this.upshiftCutTimer = 0.05;
          this.triggerGearboxCrack(1.0, true);
        }
        const t = Math.max(0, Math.min(1, (elapsed - 0.95) / 0.75));
        rpmNorm = 0.56 + t * 0.42;
        throttle = 1.0;
        gear = 2;
        speedKmh = 120 + t * 95;
      } else if (elapsed < 2.45) {
        if (!upshifted3) {
          upshifted3 = true;
          this.upshiftCutTimer = 0.05;
          this.triggerGearboxCrack(1.05, true);
        }
        const t = Math.max(0, Math.min(1, (elapsed - 1.7) / 0.75));
        rpmNorm = 0.65 + t * 0.35;
        throttle = 1.0;
        gear = 3;
        speedKmh = 215 + t * 110;
      } else {
        const t = Math.max(0, Math.min(1, (elapsed - 2.45) / 0.75));
        rpmNorm = Math.max(0.05, 0.92 * (1 - t * 0.88));
        throttle = 0.0;
        gear = t > 0.38 ? 2 : 3;
        speedKmh = Math.max(70, 325 * (1 - t * 0.72));
      }

      this.updateEngineCore(
        dt,
        speedKmh,
        rpmNorm,
        gear,
        throttle,
        0,
        false,
        false,
        false,
        false,
        false,
        null,
        100,
        0
      );

      this.testRevRaf = requestAnimationFrame(stepPreview);
    };

    this.testRevRaf = requestAnimationFrame(stepPreview);
  }

  /**
   * Instantaneous Gearbox Combustion Cut Pop (50ms sharp transient) + Backfire Crackle Tail
   */
  private triggerGearboxCrack(intensity: number, includeBackfireTail: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || !this.brightNoiseBuffer || !this.enabled) {
      return;
    }
    const safeIntensity = Number.isFinite(intensity)
      ? Math.max(0.05, Math.min(1.4, intensity))
      : 0.6;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Deep punchy exhaust combustion pop transient (~50ms)
    const popSrc = ctx.createBufferSource();
    popSrc.buffer = this.noiseBuffer;
    const popFilter = ctx.createBiquadFilter();
    popFilter.type = 'lowpass';
    popFilter.frequency.setValueAtTime(340 + Math.random() * 240, now);
    popFilter.Q.value = 1.8;

    const popGain = ctx.createGain();
    popGain.gain.setValueAtTime(0.001, now);
    popGain.gain.linearRampToValueAtTime(0.48 * safeIntensity, now + 0.005);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    popSrc.connect(popFilter).connect(popGain).connect(this.masterGain);
    popSrc.start(now, Math.random() * 1.1, 0.065);

    // 2. Crisp metallic exhaust snap (gives unmistakable broadcast F1 upshift crack)
    const snapSrc = ctx.createBufferSource();
    snapSrc.buffer = this.brightNoiseBuffer;
    const snapFilter = ctx.createBiquadFilter();
    snapFilter.type = 'bandpass';
    snapFilter.frequency.setValueAtTime(1450 + Math.random() * 550, now);
    snapFilter.Q.value = 2.2;
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.linearRampToValueAtTime(0.24 * safeIntensity, now + 0.003);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    snapSrc.connect(snapFilter).connect(snapGain).connect(this.masterGain);
    snapSrc.start(now, Math.random() * 1.2, 0.042);

    // 3. Staggered secondary backfire crackles (14-44ms tail)
    if (includeBackfireTail) {
      const crackleCount = 2 + (Math.random() > 0.45 ? 1 : 0);
      for (let i = 0; i < crackleCount; i++) {
        const t0 = now + 0.018 + i * 0.016 + Math.random() * 0.01;
        const cSrc = ctx.createBufferSource();
        cSrc.buffer = this.brightNoiseBuffer;
        const cFilter = ctx.createBiquadFilter();
        cFilter.type = 'bandpass';
        cFilter.frequency.setValueAtTime(750 + Math.random() * 820, t0);
        cFilter.Q.value = 2.6;
        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(0.001, t0);
        cGain.gain.linearRampToValueAtTime((0.18 - i * 0.04) * safeIntensity, t0 + 0.003);
        cGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.024);
        cSrc.connect(cFilter).connect(cGain).connect(this.masterGain);
        cSrc.start(t0, Math.random() * 1.1, 0.032);
      }
    }
  }

  public update(
    dt: number,
    speedKmh: number,
    rpmRatio: number,
    gear: number,
    throttle: number,
    tireSlip: number,
    slipstream: boolean,
    drsActive: boolean,
    active: boolean,
    pitLimiterActive = false,
    limpMode = false,
    onCurb = false,
    rivalDoppler: RivalDopplerInput | null = null,
    tireWear = 100,
    brakeLockup = 0
  ): void {
    if (!this.initialized || !this.ctx || !this.enabled) return;

    if (active && this.testRevActive) {
      this.stopTestRev();
    }

    if (!active) {
      this.silence();
      return;
    }

    this.updateEngineCore(
      dt,
      speedKmh,
      rpmRatio,
      gear,
      throttle,
      tireSlip,
      slipstream,
      drsActive,
      pitLimiterActive,
      limpMode,
      onCurb,
      rivalDoppler,
      tireWear,
      brakeLockup
    );
  }

  private updateEngineCore(
    rawDt: number,
    rawSpeedKmh: number,
    rawRpmRatio: number,
    rawGear: number,
    rawThrottle: number,
    rawTireSlip: number,
    slipstream: boolean,
    drsActive: boolean,
    pitLimiterActive: boolean,
    limpMode: boolean,
    onCurb: boolean,
    rivalDoppler: RivalDopplerInput | null,
    rawTireWear: number,
    rawBrakeLockup: number
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (!Number.isFinite(now)) return;

    const dt = Number.isFinite(rawDt) ? Math.max(0.0005, Math.min(0.1, rawDt)) : 0.016;
    const speedKmh = Number.isFinite(rawSpeedKmh) ? Math.max(0, rawSpeedKmh) : 0;
    const rpmRatio = Number.isFinite(rawRpmRatio) ? Math.max(0, Math.min(1, rawRpmRatio)) : 0;
    const gear = Number.isFinite(rawGear) ? Math.max(1, Math.min(8, Math.round(rawGear))) : 1;
    const throttle = Number.isFinite(rawThrottle) ? Math.max(0, Math.min(1, rawThrottle)) : 0;
    const tireSlip = Number.isFinite(rawTireSlip) ? Math.max(0, Math.min(2, rawTireSlip)) : 0;
    const tireWear = Number.isFinite(rawTireWear) ? Math.max(0, Math.min(100, rawTireWear)) : 100;
    const brakeLockup = Number.isFinite(rawBrakeLockup) ? Math.max(0, Math.min(1, rawBrakeLockup)) : 0;

    // 1. Gearbox Mechanical Events (50ms Upshift Combustion Cut + Pop/Crackle & Aggressive Downshift Blip)
    if (gear !== this.lastGear) {
      if (gear > this.lastGear) {
        this.upshiftCutTimer = 0.05;
        this.triggerGearboxCrack(1.0, true);
      } else {
        this.downshiftBlipTimer = 0.13;
        this.triggerGearboxCrack(0.78, true);
      }
      this.lastGear = gear;
    }

    this.upshiftCutTimer = Math.max(0, this.upshiftCutTimer - dt);
    this.downshiftBlipTimer = Math.max(0, this.downshiftBlipTimer - dt);
    this.limiterPhase += dt;
    this.revBouncePhase += dt;
    this.flutterPhase += dt;
    this.squealGranularPhase += dt;
    this.curbPulsePhase += dt;

    const shiftCutGain = this.upshiftCutTimer > 0 ? 0.18 : 1.0;
    const blipRpmBoost =
      this.downshiftBlipTimer > 0 ? (this.downshiftBlipTimer / 0.13) * 2400 : 0;

    // Pit-lane 80 km/h speed limiter pulse
    const pitLimiterHit = pitLimiterActive && speedKmh >= 72 && throttle > 0.25;
    const pitWave = 0.5 + 0.5 * Math.sin(this.limiterPhase * Math.PI * 2 * 13);
    const pitGate = pitLimiterHit ? 0.38 + pitWave * 0.62 : 1.0;

    // Out-of-fuel sputter
    const limpGate =
      limpMode && throttle > 0.2
        ? 0.34 + 0.48 * (0.5 + 0.5 * Math.sin(this.limiterPhase * 17))
        : 1.0;

    const useRealF1 =
      this.audioSource === 'real_f1' && this.realF1Ready && this.realF1Zones.length > 0;
    const useCustom = this.audioSource === 'custom' && this.customZones.length > 0;
    const useSampleEngine = useRealF1 || useCustom;
    const preset: EnginePresetSpec =
      this.audioSource === 'v8'
        ? ENGINE_PRESETS.v8
        : this.audioSource === 'v6_hybrid'
          ? ENGINE_PRESETS.v6_hybrid
          : ENGINE_PRESETS.v10;

    const gearScale = 0.88 + ((gear - 1) / 7) * 0.14;
    let rpm =
      preset.idleRpm +
      rpmRatio * (preset.redlineRpm - preset.idleRpm) * gearScale +
      blipRpmBoost;
    if (drsActive) rpm += 260;
    if (pitLimiterHit) {
      rpm = Math.min(preset.redlineRpm * 0.55, 8800) + (pitWave - 0.5) * 680;
    }
    rpm = Math.max(MIN_RPM, Math.min(preset.redlineRpm + 250, rpm));

    // Top-gear rev limiter bounce
    const hittingRedlineLimiter =
      gear >= 8 && rpm >= preset.redlineRpm - 180 && throttle > 0.65 && !pitLimiterHit;
    const revBounceWave = 0.5 + 0.5 * Math.sin(this.revBouncePhase * Math.PI * 2 * 15);
    const revLimiterGate = hittingRedlineLimiter ? 0.36 + revBounceWave * 0.64 : 1.0;
    if (hittingRedlineLimiter) {
      rpm -= (1 - revBounceWave) * 440;
    }

    // Engine load combines throttle demand + rate of RPM rise
    const rpmAccelLoad = Math.max(0, Math.min(1, (rpm - this.lastRpm) / Math.max(1, dt * 8000)));
    this.lastRpm = rpm;

    const rpm01 = Math.max(0, Math.min(1, (rpm - MIN_RPM) / (preset.redlineRpm - MIN_RPM)));
    const loadDrive = Math.max(throttle * 0.85 + rpmAccelLoad * 0.25, this.downshiftBlipTimer > 0 ? 0.92 : 0);
    const clampedLoad = Math.max(0, Math.min(1, loadDrive));
    const totalCutGate = shiftCutGain * pitGate * limpGate * revLimiterGate;

    // =====================================================================
    // 2. DYNAMIC 3-LAYER CROSSFADING ENGINE (LOW 200-800 / MID 600-2k / HIGH 1.5k-5.5k)
    // =====================================================================
    // Normalize RPM onto canonical 1,000-19,000 RPM crossfade curves (scaled cleanly for V6 too)
    const canonicalRpm = 1000 + rpm01 * 18000;

    // Layer 1 (Low-End Idle/Rumble): Dominant 1,000-5,000 RPM, fades smoothly above 5k while retaining body
    const lowWeight =
      canonicalRpm <= 5000
        ? 1.0
        : Math.max(0.22, 1.0 - ((canonicalRpm - 5000) / 8500) * 0.78);

    // Layer 2 (Throaty Mid-Range Bark): Rises 3,800-6,000, dominates 5,000-12,000 RPM, blends smoothly into top-end
    const midIn = Math.max(0, Math.min(1, (canonicalRpm - 3400) / 2200));
    const midOut =
      canonicalRpm <= 12200
        ? 1.0
        : Math.max(0.45, 1.0 - ((canonicalRpm - 12200) / 6800) * 0.55);
    const midWeight = midIn * midOut;

    // Layer 3 (Screaming High-Pitch Exhaust Shriek): Kicks in smoothly from 11,000 to 19,000 RPM
    const highRaw = Math.max(0, Math.min(1, (canonicalRpm - 10800) / 6800));
    const highWeight = highRaw * highRaw * (3 - 2 * highRaw);

    const idleLope = (1 - rpm01) * 0.015 * Math.sin(this.flutterPhase * 29);
    const combustionJitter =
      0.0035 * Math.sin(this.flutterPhase * 67) +
      0.002 * Math.sin(this.flutterPhase * 113);
    const crankHz = Math.max(16, (rpm / 60) * (1 + idleLope + combustionJitter));

    // Layer 1 oscillators & 200-800 Hz filter sweep
    this.oscLowCrank?.frequency.setTargetAtTime(crankHz, now, 0.016);
    this.oscLowSub?.frequency.setTargetAtTime(crankHz * 2.0, now, 0.016);
    this.lowNoiseFilter?.frequency.setTargetAtTime(220 + rpm01 * 480, now, 0.024);
    this.lowNoiseGain?.gain.setTargetAtTime(0.18 + clampedLoad * 0.16, now, 0.024);
    this.layerLowFilter?.frequency.setTargetAtTime(
      Math.min(800, 240 + rpm01 * 520 + clampedLoad * 120),
      now,
      0.022
    );
    this.layerLowGain?.gain.setTargetAtTime(
      lowWeight * preset.lowGainBoost * (0.62 + clampedLoad * 0.24),
      now,
      0.022
    );

    // Layer 2 oscillators & 600-2,000 Hz throaty mid-bark sweep
    this.oscMidBankA?.frequency.setTargetAtTime(crankHz * preset.bankOrder, now, 0.015);
    this.oscMidBankB?.frequency.setTargetAtTime(crankHz * preset.fireOrder + 1.1, now, 0.015);
    this.midNoiseFilter?.frequency.setTargetAtTime(640 + rpm01 * 1120, now, 0.022);
    this.midNoiseGain?.gain.setTargetAtTime(0.14 + clampedLoad * 0.2, now, 0.022);
    this.layerMidFilter?.frequency.setTargetAtTime(
      Math.min(2000, 620 + rpm01 * 1280 + clampedLoad * 240),
      now,
      0.02
    );
    this.layerMidGain?.gain.setTargetAtTime(
      midWeight * preset.midGainBoost * (0.58 + clampedLoad * 0.34),
      now,
      0.02
    );

    // Layer 3 oscillators & 1,500-5,500 Hz screaming exhaust shriek sweep
    const fireHz = crankHz * preset.fireOrder;
    const shriekHz = Math.min(4800, crankHz * preset.shriekOrder);
    this.oscHighFire?.frequency.setTargetAtTime(fireHz, now, 0.014);
    this.oscHighShriek?.frequency.setTargetAtTime(shriekHz, now, 0.014);
    this.layerHighFilter?.frequency.setTargetAtTime(
      Math.min(5400, 1550 + highWeight * 2950 + clampedLoad * 520),
      now,
      0.02
    );
    this.layerHighGain?.gain.setTargetAtTime(
      highWeight * preset.highGainBoost * (0.48 + clampedLoad * 0.36),
      now,
      0.018
    );

    // Optional V6 Hybrid Turbo Whistle + MGU-K whine
    if (this.oscTurboWhistle && this.turboWhistleGain) {
      const turboFreq = 1850 + rpm01 * 2650 + clampedLoad * 650;
      safeTarget(this.oscTurboWhistle.frequency, turboFreq, now, 0.03);
      const turboLevel =
        !useSampleEngine && preset.turboWhistleGain > 0
          ? preset.turboWhistleGain * (0.35 + rpm01 * 0.65) * (0.35 + clampedLoad * 0.65)
          : 0;
      safeTarget(this.turboWhistleGain.gain, turboLevel, now, 0.03);
    }

    // Saturation drive & Broadcast Onboard Mic EQ
    safeTarget(this.exhaustDriveGain?.gain, 0.78 + clampedLoad * 1.1 + rpm01 * 0.28, now, 0.02);
    safeTarget(this.lowBodyShelf?.gain, 6.4 - highWeight * 2.2 + clampedLoad * 1.0, now, 0.03);
    safeTarget(this.throatPeakFilter?.frequency, 640 + rpm01 * 760, now, 0.028);
    safeTarget(this.throatPeakFilter?.gain, 3.6 + clampedLoad * 2.0, now, 0.028);
    safeTarget(this.shriekPresenceFilter?.frequency, preset.shriekPeakHz, now, 0.03);
    safeTarget(this.shriekPresenceFilter?.gain, -1.5 + highWeight * 4.2 + clampedLoad * 1.0, now, 0.026);
    safeTarget(
      this.exhaustLp?.frequency,
      Math.min(5800, 1450 + rpm01 * 3650 + clampedLoad * 650),
      now,
      0.022
    );

    const engineTargetGain = useSampleEngine
      ? 0.0
      : (0.34 + clampedLoad * 0.24 + rpm01 * 0.14) * totalCutGate;
    safeTarget(this.engineBusGain?.gain, engineTargetGain, now, 0.015);

    // =====================================================================
    // 2B. BUILT-IN REAL F1 AUDIO ENGINE (SPEED + RPM ACCELERATION CURVE)
    // =====================================================================
    const speedNorm = Math.max(0, Math.min(1, speedKmh / 335));
    // Blend car speed and engine RPM so the real F1 recording visibly accelerates with speed
    // across all 8 gears while still reflecting starting-grid revs, upshifts & downshift blips!
    const gridBlend = speedKmh < 8 ? 0.0 : Math.min(1, (speedKmh - 8) / 36);
    const speedDrivenCurve = Math.pow(speedNorm, 0.84) * 0.58 + rpm01 * 0.42;
    const driveProgress = Math.max(
      0,
      Math.min(1, rpm01 * (1 - gridBlend) + speedDrivenCurve * gridBlend)
    );
    const drsPitchLift = drsActive ? 0.055 : 0.0;
    const blipPitchLift =
      this.downshiftBlipTimer > 0 ? (this.downshiftBlipTimer / 0.13) * 0.16 : 0;

    if (this.realF1Filter && this.realF1BusGain && this.realF1BodyShelf) {
      if (useRealF1 && this.realF1Zones.length > 0) {
        // Strictly ONE clean phase-aligned F1 engine voice accelerating smoothly with speed & RPM
        const rate = Math.max(
          0.46,
          Math.min(1.78, 0.52 + driveProgress * 1.16 + drsPitchLift + blipPitchLift)
        );
        safeTarget(this.realF1Zones[0].source?.playbackRate, rate, now, 0.02);
        safeTarget(this.realF1Zones[0].gain.gain, 1.0, now, 0.02);

        // Open exhaust brightness naturally under throttle & high speed; warm muffled overrun off-throttle
        const realCutoff = Math.min(
          16000,
          1500 + driveProgress * 8200 + clampedLoad * 5200 + (drsActive ? 1200 : 0)
        );
        safeTarget(this.realF1Filter.frequency, realCutoff, now, 0.024);
        safeTarget(this.realF1BodyShelf.gain, 3.8 - driveProgress * 1.5 + clampedLoad * 1.0, now, 0.03);

        const realVol =
          (0.48 + clampedLoad * 0.34 + driveProgress * 0.2) * totalCutGate;
        safeTarget(this.realF1BusGain.gain, realVol, now, 0.015);
      } else {
        safeTarget(this.realF1BusGain.gain, 0, now, 0.04);
      }
    }

    // =====================================================================
    // 3. CUSTOM IMPORTED AUDIO / AUTO-SLICED MULTI-ZONE CROSSFADER
    // =====================================================================
    if (this.customFilter && this.customBusGain) {
      if (useCustom && this.customZones.length > 0) {
        const count = this.customZones.length;
        if (count === 1) {
          const slot = this.customZones[0];
          const rate = 0.52 + driveProgress * (2.15 - 0.52) + drsPitchLift;
          safeTarget(slot.source?.playbackRate, rate, now, 0.02);
          safeTarget(slot.gain.gain, 1.0, now, 0.02);
        } else {
          // Smooth equal-power crossfade across 2 or 3 auto-sliced / multi-file RPM zones
          const zoneWeights =
            count === 2
              ? [Math.cos(driveProgress * Math.PI * 0.5), Math.sin(driveProgress * Math.PI * 0.5)]
              : [lowWeight, midWeight, Math.max(0.05, highWeight)];
          const sumW = Math.max(0.001, zoneWeights.reduce((a, b) => a + b, 0));

          for (let i = 0; i < count; i++) {
            const slot = this.customZones[i];
            const centerRpm01 = count === 2 ? i : i * 0.5;
            const localDelta = driveProgress - centerRpm01;
            const rate = Math.max(0.5, Math.min(2.1, 1.0 + localDelta * 0.88 + drsPitchLift));
            safeTarget(slot.source?.playbackRate, rate, now, 0.02);
            safeTarget(slot.gain.gain, zoneWeights[i] / sumW, now, 0.025);
          }
        }

        const customCutoff = Math.min(15500, 1250 + driveProgress * 6400 + clampedLoad * 3600);
        safeTarget(this.customFilter.frequency, customCutoff, now, 0.024);

        const customVol = (0.42 + clampedLoad * 0.38 + driveProgress * 0.18) * totalCutGate;
        safeTarget(this.customBusGain.gain, customVol, now, 0.015);
      } else {
        safeTarget(this.customBusGain.gain, 0, now, 0.04);
      }
    }

    // =====================================================================
    // 4. SEQUENTIAL GEARBOX WHINE
    // =====================================================================
    if (this.gearboxOsc && this.gearboxGain && this.gearboxFilter) {
      const gearFreq = 380 + speedNorm * 980 + gear * 38;
      safeTarget(this.gearboxOsc.frequency, gearFreq, now, 0.028);
      safeTarget(this.gearboxFilter.frequency, gearFreq * 1.04, now, 0.028);
      const gbLevel =
        !useSampleEngine && speedKmh > 40
          ? (0.009 + speedNorm * 0.017) * (0.55 + clampedLoad * 0.45)
          : 0;
      safeTarget(this.gearboxGain.gain, gbLevel, now, 0.04);
    }

    // =====================================================================
    // 5. OFF-THROTTLE EXHAUST OVERRUN BURBLES & CRACKLES
    // =====================================================================
    if (throttle < 0.14 && speedKmh > 95 && rpm01 > 0.32) {
      this.overrunCrackleAccum += dt;
      if (this.overrunCrackleAccum > 0.075 + Math.random() * 0.085) {
        this.overrunCrackleAccum = 0;
        this.triggerGearboxCrack(0.32 + rpm01 * 0.26, false);
      }
    } else {
      this.overrunCrackleAccum = 0;
    }

    // =====================================================================
    // 6. STEREO RIVAL DOPPLER PASSING ENGINE + WHOOSH
    // =====================================================================
    if (
      this.rivalOsc &&
      this.rivalFilter &&
      this.rivalGain &&
      this.rivalWhooshFilter &&
      this.rivalWhooshGain &&
      this.rivalPanner
    ) {
      if (
        rivalDoppler &&
        Number.isFinite(rivalDoppler.proximity) &&
        rivalDoppler.proximity > 0.05 &&
        Number.isFinite(rivalDoppler.rivalSpeedKmh) &&
        rivalDoppler.rivalSpeedKmh > 65
      ) {
        const prox = Math.max(0, Math.min(1, rivalDoppler.proximity));
        const closingMps = Number.isFinite(rivalDoppler.closingSpeedMps)
          ? rivalDoppler.closingSpeedMps
          : 0;
        const rivalKmh = Math.max(0, rivalDoppler.rivalSpeedKmh);
        const pan =
          rivalDoppler.lateralPan !== undefined && Number.isFinite(rivalDoppler.lateralPan)
            ? Math.max(-0.92, Math.min(0.92, rivalDoppler.lateralPan))
            : 0;

        // Only bring in rival passing sound during genuine relative fly-bys (never double the player engine on grid/pack!)
        const passFactor = Math.max(0, Math.min(1, (Math.abs(closingMps) - 4.0) / 16.0));
        safeTarget(this.rivalPanner.pan, pan, now, 0.03);

        const dopplerRatio = Math.max(0.68, Math.min(1.42, (343 + closingMps * 1.55) / 343));
        const rivalSpeedNorm = Math.max(0, Math.min(1, rivalKmh / 335));

        // Keep duplicate MP3 rival source muted so the player's F1 recording always stays 100% pure & single-voice
        safeTarget(this.rivalRealGain?.gain, 0, now, 0.04);
        const rivalBaseHz = (240 + rivalSpeedNorm * 380) * dopplerRatio;
        safeTarget(this.rivalOsc.frequency, rivalBaseHz, now, 0.028);
        safeTarget(this.rivalFilter.frequency, rivalBaseHz * 1.9, now, 0.028);
        safeTarget(this.rivalGain.gain, prox * prox * passFactor * 0.09, now, 0.035);

        const relSpeedFactor = Math.min(1, Math.abs(closingMps) / 34);
        safeTarget(
          this.rivalWhooshFilter.frequency,
          (340 + relSpeedFactor * 760) * dopplerRatio,
          now,
          0.032
        );
        safeTarget(
          this.rivalWhooshGain.gain,
          prox * prox * passFactor * (0.06 + relSpeedFactor * 0.16),
          now,
          0.032
        );
      } else {
        safeTarget(this.rivalGain.gain, 0, now, 0.06);
        safeTarget(this.rivalRealGain?.gain, 0, now, 0.06);
        safeTarget(this.rivalWhooshGain.gain, 0, now, 0.06);
      }
    }

    // =====================================================================
    // 7. GRANULAR TIRE SQUEAL (SCALES WITH SLIP-ANGLE, TIRE WEAR & LOCKUPS)
    // =====================================================================
    const wearAmplifier = 1.0 + (1.0 - tireWear / 100) * 0.72; // Worn rubber howls earlier & louder
    const slipThreshold = Math.max(0.18, 0.34 - (1.0 - tireWear / 100) * 0.12);
    const cornerScreech = Math.min(
      1,
      Math.max(0, (tireSlip - slipThreshold) * 1.45 * wearAmplifier)
    );
    const totalScreech = Math.min(1, Math.max(cornerScreech, brakeLockup * 1.15));
    // Granular tread-block chatter modulation (18-32 Hz) so screech feels physically tactile
    const granularMod =
      0.74 +
      0.26 * Math.sin(this.squealGranularPhase * (18 + speedKmh * 0.06) * Math.PI * 2);

    this.screechMainGain?.gain.setTargetAtTime(
      totalScreech * 0.21 * granularMod,
      now,
      0.035
    );
    this.screechMainFilter?.frequency.setTargetAtTime(
      880 + totalScreech * 360 + (speedKmh / 335) * 180 + brakeLockup * 220,
      now,
      0.04
    );
    this.screechHarmGain?.gain.setTargetAtTime(
      Math.pow(totalScreech, 1.5) * (0.1 + brakeLockup * 0.14) * granularMod,
      now,
      0.035
    );
    this.screechHarmFilter?.frequency.setTargetAtTime(
      1720 + totalScreech * 480 + brakeLockup * 360,
      now,
      0.04
    );

    // =====================================================================
    // 8. WIDE BINAURAL AERODYNAMIC WIND RUSH (SWELLS DYNAMICALLY >180 KM/H)
    // =====================================================================
    const highSpeedWind = Math.max(0, Math.min(1, (speedKmh - 180) / 155));
    const baseAirflow = Math.max(0, Math.min(1, speedKmh / 335)) * 0.035;
    const windLevel =
      baseAirflow +
      Math.pow(highSpeedWind, 1.35) *
        (0.24 + (slipstream ? 0.11 : 0) + (drsActive ? 0.07 : 0));

    const windCutoffL = 320 + highSpeedWind * 1420 + (slipstream ? 260 : 0);
    const windCutoffR = 370 + highSpeedWind * 1540 + (drsActive ? 190 : 0);
    this.windLeftGain?.gain.setTargetAtTime(windLevel, now, 0.055);
    this.windRightGain?.gain.setTargetAtTime(windLevel * 0.98, now, 0.055);
    this.windLeftFilter?.frequency.setTargetAtTime(windCutoffL, now, 0.055);
    this.windRightFilter?.frequency.setTargetAtTime(windCutoffR, now, 0.055);

    // =====================================================================
    // 9. FIA CURB RUMBLE (SPEED-SYNCED LOW-FREQUENCY THUMPING VIBRATION)
    // =====================================================================
    if (onCurb && speedKmh > 24) {
      const curbIntensity = Math.min(1, speedKmh / 185);
      // Tire-over-curb tooth impact rhythm scales with speed (18 - 44 Hz)
      const thumpRateHz = 16 + curbIntensity * 28;
      const thumpPulse = 0.62 + 0.38 * Math.sin(this.curbPulsePhase * thumpRateHz * Math.PI * 2);

      this.curbOsc?.frequency.setTargetAtTime(42 + curbIntensity * 38, now, 0.018);
      this.curbSubOsc?.frequency.setTargetAtTime(28 + curbIntensity * 18, now, 0.018);
      this.curbGain?.gain.setTargetAtTime(0.28 * curbIntensity * thumpPulse, now, 0.016);
      this.curbThumpNoiseFilter?.frequency.setTargetAtTime(140 + curbIntensity * 130, now, 0.02);
      this.curbThumpNoiseGain?.gain.setTargetAtTime(
        0.16 * curbIntensity * thumpPulse,
        now,
        0.018
      );
    } else {
      this.curbGain?.gain.setTargetAtTime(0, now, 0.03);
      this.curbThumpNoiseGain?.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  public playStartBeep(isGo: boolean): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isGo ? 0.28 : 0.18, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.42 : 0.16));
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.45 : 0.18));
  }

  public playDrsChirp(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(1380, now + 0.09);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playPitWheelGuns(durationSec: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.enabled) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    const baseNow = ctx.currentTime;

    const offsets = [
      0.22,
      0.34,
      durationSec * 0.42,
      durationSec * 0.52,
      durationSec * 0.72,
      durationSec * 0.8,
    ];

    for (let i = 0; i < offsets.length; i++) {
      const t0 = baseNow + offsets[i];
      const dur = i % 2 === 0 ? 0.24 : 0.18;
      const startFreq = 1250 + (i % 3) * 180;
      const endFreq = 2100 + (i % 2) * 260;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(startFreq, t0);
      osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur * 0.65);
      osc.frequency.exponentialRampToValueAtTime(920, t0 + dur);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, t0);
      bp.Q.value = 2.8;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.14, t0 + 0.018);
      gain.gain.setValueAtTime(0.12, t0 + dur * 0.75);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      osc.connect(bp).connect(gain).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);

      if (this.brightNoiseBuffer) {
        const hiss = ctx.createBufferSource();
        hiss.buffer = this.brightNoiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.value = 1800;
        const hGain = ctx.createGain();
        hGain.gain.setValueAtTime(0.001, t0);
        hGain.gain.linearRampToValueAtTime(0.08, t0 + 0.02);
        hGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        hiss.connect(hp).connect(hGain).connect(master);
        hiss.start(t0, Math.random() * 1.1, dur + 0.02);
      }
    }

    const tGo = baseNow + Math.max(0.5, durationSec - 0.05);
    const goOsc = ctx.createOscillator();
    const goGain = ctx.createGain();
    goOsc.type = 'triangle';
    goOsc.frequency.setValueAtTime(880, tGo);
    goGain.gain.setValueAtTime(0.001, tGo);
    goGain.gain.linearRampToValueAtTime(0.22, tGo + 0.01);
    goGain.gain.exponentialRampToValueAtTime(0.001, tGo + 0.28);
    goOsc.connect(goGain).connect(master);
    goOsc.start(tGo);
    goOsc.stop(tGo + 0.3);
  }

  public playPitReleaseBeep(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const t0 = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? 880 : 1320, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.24, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
      osc.connect(gain).connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.18);
    }
  }

  /** Authentic FIA Team Radio Chirp + Short Bandpass Static Burst */
  public playRadioBeep(tone: 'info' | 'warn' | 'purple' = 'info'): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const baseFreq = tone === 'warn' ? 1480 : tone === 'purple' ? 2180 : 1950;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.setValueAtTime(tone === 'purple' ? baseFreq * 1.18 : baseFreq * 0.94, now + 0.04);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);

    if (this.brightNoiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.brightNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2400;
      bp.Q.value = 3.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, now + 0.01);
      ng.gain.linearRampToValueAtTime(0.035, now + 0.025);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      src.connect(bp).connect(ng).connect(this.masterGain);
      src.start(now + 0.01, Math.random() * 0.9, 0.13);
    }
  }

  public dispose(): void {
    this.stopTestRev();
    this.stopRealF1ZoneSources();
    this.realF1Zones = [];
    this.realF1Ready = false;
    this.stopCustomZoneSources();
    this.customZones = [];
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
