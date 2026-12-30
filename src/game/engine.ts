import * as THREE from 'three';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { createF1Car, F1CarRig } from './carModel';
import { createCircuitTrack, CircuitTrack, TrackProjection } from './track';
import { getCircuitById } from './circuits';
import { createVolumetricSky, createWeatherEnvironment, VolumetricSkyRig } from './sky';
import { createTrackEnvironment, TrackEnvironment } from './environment';
import { createRaceParticleSystem, RaceParticleSystem } from './particles';
import { createPostProcessPipeline, PostProcessPipeline } from './postprocessing';
import { createAnimatedPitCrew, AnimatedPitCrewRig } from './pitCrew';
import { createShowroomStage, ShowroomStage } from './showroom';
import { F1AudioEngine, RivalDopplerInput } from './audio';
import { GamepadManager, GamepadPollResult } from './gamepad';
import {
  WEATHER_PRESETS,
  WeatherLightingConfig,
  computeSunDirection,
} from './weather';
import {
  detectGpuProfile,
  GRAPHICS_TIER_SPECS,
  GraphicsTierSpec,
  resolveGraphicsTier,
} from './gpu';
import {
  AudioSourceMode,
  CameraMode,
  CareerPerformanceBonuses,
  CircuitId,
  constructorToPlayerLivery,
  ControlInput,
  CustomAudioStatus,
  ErsMode,
  GamePhase,
  GamepadStatus,
  GameSettings,
  getConstructorById,
  GpuProfile,
  GraphicsTier,
  HudTelemetry,
  PitPhase,
  RaceDriverStanding,
  SectorStatus,
  TEAM_LIVERIES,
  TIRE_COMPOUNDS,
  TireCompound,
  WeatherPreset,
} from './types';

const DEFAULT_CAREER_BONUSES: CareerPerformanceBonuses = {
  topSpeedMult: 1,
  accelMult: 1,
  brakeMult: 1,
  gripMult: 1,
  slideReductionMult: 1,
  steerResponseMult: 1,
  drsBoostMult: 1,
  drsChargeMult: 1,
  slipstreamMult: 1,
  tireWearMult: 1,
  fuelBurnMult: 1,
  offTrackGripBonus: 0,
  pitDurationReductionSec: 0,
  rewardMult: 1,
};

interface CarState {
  id: string;
  name: string;
  shortCode: string;
  team: string;
  cssColor: string;
  isPlayer: boolean;
  rig: F1CarRig;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  speed: number; // m/s
  lateralVel: number;
  steerAngle: number;
  wheelSpin: number;
  drsOpenAmount: number;
  bodyRoll: number;
  bodyPitch: number;
  braking: number;
  brakeHeat: number; // 0..1 incandescent brake disc glow
  throttle: number;
  effectiveThrottle: number;
  effectiveBrake: number;
  brakeLockup: number;
  yawRate: number;
  tireSlip: number;
  offTrack: boolean;
  onCurb: boolean;
  slipstream: boolean;
  drsActive: boolean;
  drsCharge: number; // 0..1
  sampleIndex: number;
  lastT: number;
  lap: number; // 1..totalLaps (starts at 1)
  totalProgress: number; // continuous laps + t
  finishTime: number | null;
  // Grand Prix Simulation: Fuel, Tire Wear, Tire Dirt & Pit Stops
  fuel: number; // 0..100
  tireWear: number; // 0..100
  tireDirt: number; // 0..1 grass & dirt stuck to treads
  tireCompound: TireCompound;
  pitPhase: PitPhase;
  pitStopTimer: number;
  pitStopDuration: number;
  // AI specific parameters
  aiBaseSpeedFactor: number;
  aiLanePref: number;
  aiCurrentLane: number;
  aiSkillTimer: number;
  aiAggression: number;
  aiWantsPit: boolean;
  aiBoxZ: number;
}

const CAR_BASE_MASS_KG = 798; // FIA modern F1 minimum mass
const GRAVITY_MPS2 = 9.81;
const GEAR_THRESHOLDS_KMH = [0, 82, 124, 164, 202, 238, 272, 304, 348];
const PIT_LIMITER_MPS = 80 / 3.6; // 80 km/h official F1 pit speed limit
const LIMP_MODE_MPS = 80 / 3.6; // 80 km/h out-of-fuel limp mode

// Module-scope reusable vectors (Zero GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _sunWorldPos = new THREE.Vector3();
const _sunProj = new THREE.Vector3();
const _sunScreen2 = new THREE.Vector2();

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function getFuelDrainPerLap(totalLaps: number): number {
  if (totalLaps <= 3) return 17.5; // Sprint finishes comfortably (~48% left)
  if (totalLaps <= 5) return 22.0; // 5-lap GP rewards 1 strategic pit stop
  if (totalLaps <= 10) return 14.5; // 10-lap GP -> 1 stop
  if (totalLaps <= 15) return 11.5; // 15-lap GP -> 1-2 stops
  return 9.6; // 20+ lap GP -> 2 stops
}

function getBaseTireWearPerLap(totalLaps: number): number {
  if (totalLaps <= 3) return 15.5;
  if (totalLaps <= 5) return 21.0;
  if (totalLaps <= 10) return 14.0;
  if (totalLaps <= 15) return 11.0;
  return 9.2;
}

export class F1GameEngine {
  private container: HTMLElement;
  private onTelemetry: (t: HudTelemetry) => void;
  private onContextLost?: (lost: boolean) => void;
  private onGpuProfileChange?: (profile: GpuProfile) => void;

  private gpuProfile: GpuProfile;
  private activeTier: GraphicsTier;
  private activeTierSpec: GraphicsTierSpec;
  private dynamicDprStepDown = 0; // accumulated step-downs in Auto mode (0.15 increments)
  private effectiveDpr = 1;
  private rollingFpsAvg = 60;
  private lowFpsDuration = 0;
  private dynamicScaleCooldown = 0;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private reflectionCamera: THREE.PerspectiveCamera;
  private reflectionRT: THREE.WebGLRenderTarget | null = null;
  private postProcess: PostProcessPipeline | null = null;
  private resizeObserver: ResizeObserver;

  private textures: ProceduralTextureSet;
  private envMap: THREE.Texture;
  private sky: VolumetricSkyRig;
  private track: CircuitTrack;
  private pitCrew: AnimatedPitCrewRig;
  private showroom: ShowroomStage;
  private environment: TrackEnvironment;
  private particles: RaceParticleSystem;
  private audio: F1AudioEngine;
  private gamepad: GamepadManager;
  private lastGamepadPoll: GamepadPollResult = {
    connected: false,
    active: false,
    steer: 0,
    throttle: 0,
    throttlePressed: false,
    brake: 0,
    drsPressed: false,
    cameraJustPressed: false,
    pauseJustPressed: false,
  };

  private weatherConfig: WeatherLightingConfig;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private sunLight: THREE.DirectionalLight;
  private sunDirection = new THREE.Vector3(0.58, 0.42, 0.69).normalize();
  private rainLightPositions: THREE.Vector4[] = Array.from(
    { length: 8 },
    () => new THREE.Vector4(0, -999, 0, 0)
  );
  // Mobile-optimized pool of 4 dynamic stadium floodlight PointLights (zero per-frame GC)
  private floodlightPool: THREE.PointLight[] = [];
  private activeFloodlightVecs: THREE.Vector4[] = Array.from(
    { length: 4 },
    () => new THREE.Vector4(0, -999, 0, 0)
  );
  private floodlightBestScores = [Infinity, Infinity, Infinity, Infinity];
  private floodlightBestIdx = [-1, -1, -1, -1];
  private floodlightStrength = 0.85;

  private cars: CarState[] = [];
  private playerCar!: CarState;

  private phase: GamePhase = 'menu';
  private settings: GameSettings;
  private cameraMode: CameraMode = 'tcam';
  private input: ControlInput = {
    steer: 0,
    throttle: 0,
    brake: 0,
    drsPressed: false,
  };

  // Player Pit Strategy & Career Performance Modifiers
  private pitRequested = false;
  private pitNextCompound: TireCompound = 'medium';
  private pitGuideAlpha = 0;
  private pitReleaseBeepPlayed = false;
  private pitTiresSwappedInBox = false;
  private careerBonuses: CareerPerformanceBonuses = { ...DEFAULT_CAREER_BONUSES };

  // Race timing, sectors & countdown state
  private countdownTimer = 0;
  private countdownLights = 0;
  private countdownHoldDuration = 0.8;
  private lightsOutBannerTimer = 0;
  private raceTimeMs = 0;
  private currentLapStartMs = 0;
  private bestLapMs: number | null = null;
  private currentSector: 1 | 2 | 3 = 1;
  private sectorStartMs = 0;
  private sectorTimesMs: [number | null, number | null, number | null] = [null, null, null];
  private bestSectorTimesMs: [number | null, number | null, number | null] = [null, null, null];
  private sectorStatus: [SectorStatus, SectorStatus, SectorStatus] = ['none', 'none', 'none'];
  private elapsedTime = 0;

  // Camera smooth, cinematic showroom-to-grid sweep & dynamic suspension physics state
  private camPos = new THREE.Vector3(0, 8, -32);
  private camLook = new THREE.Vector3(0, 1, 0);
  private camFov = 58;
  private camRoll = 0;
  private prevPlayerSpeed = 0;
  private camPitchOffset = 0;
  private camPitchVel = 0;
  private camHeaveOffset = 0;
  private camHeaveVel = 0;
  private showroomModeActive = false;
  private showroomOrbitAngle = 0.68;
  private showroomOrbitVel = 0;
  private showroomDragging = false;
  private showroomPointerId: number | null = null;
  private showroomLastPointerX = 0;
  private showroomManualHold = 0;
  private gridSweepActive = false;
  private gridSweepTimer = 0;
  private readonly gridSweepDuration = 1.15;
  private sweepStartPos = new THREE.Vector3();
  private sweepStartLook = new THREE.Vector3();
  private sweepStartFov = 40;

  // Player cockpit gear-shift paddle animation state
  private prevPlayerGear = 0;
  private shiftDir: -1 | 0 | 1 = 0;
  private shiftPulse = 0;

  // Loop, haptics & FPS tracking
  private frameId = 0;
  private lastNow = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private hudEmitAccum = 0;
  private sparkAccum = 0;
  private smokeAccum = 0;
  private dustAccum = 0;
  private sprayAccum = 0;
  private slipstreamAccum = 0;
  private heatHazeAccum = 0;
  private curbVibrateAccum = 0;
  private disposed = false;

  private width = 1;
  private height = 1;

  constructor(
    container: HTMLElement,
    initialSettings: GameSettings,
    onTelemetry: (t: HudTelemetry) => void,
    onContextLost?: (lost: boolean) => void,
    onGamepadChange?: (status: GamepadStatus, eventType: 'connected' | 'disconnected') => void,
    onGpuProfileChange?: (profile: GpuProfile) => void
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.pitNextCompound = initialSettings.startingCompound;
    this.onTelemetry = onTelemetry;
    this.onContextLost = onContextLost;
    this.onGpuProfileChange = onGpuProfileChange;

    // 0. Adaptive GPU Detection (WEBGL_debug_renderer_info + hardwareConcurrency)
    this.gpuProfile = detectGpuProfile();
    this.isSoftwareGl = this.gpuProfile.isSoftwareGl;
    this.activeTier = resolveGraphicsTier(this.settings.quality, this.gpuProfile.detectedTier);
    this.activeTierSpec = GRAPHICS_TIER_SPECS[this.activeTier];
    this.effectiveDpr = this.computeEffectiveDpr();
    this.gpuProfile = {
      ...this.gpuProfile,
      activeTier: this.activeTier,
      effectiveDpr: this.effectiveDpr,
      dynamicScaled: false,
    };

    this.gamepad = new GamepadManager(onGamepadChange);

    const rect = container.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));

    this.weatherConfig =
      WEATHER_PRESETS[this.settings.weather] ?? WEATHER_PRESETS.midday;
    computeSunDirection(
      this.weatherConfig.sunElevationDeg,
      this.weatherConfig.sunAzimuthDeg,
      this.sunDirection
    );

    // 1. Adaptive WebGL2 Renderer Configuration (Tier-aware MSAA, DPR & Filmic ACES)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && this.activeTierSpec.antialias,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.weatherConfig.exposure;
    this.renderer.setPixelRatio(this.effectiveDpr);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = false;

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    container.appendChild(canvas);

    canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    // 2. Scene, Physically Matched Aerial Perspective (FogExp2) & Camera
    this.scene = new THREE.Scene();
    const initialFogDensity =
      this.weatherConfig.fogDensity * (this.activeTier === 'low' ? 1.15 : 1.0);
    this.scene.fog = new THREE.FogExp2(this.weatherConfig.fogColor, initialFogDensity);

    this.camera = new THREE.PerspectiveCamera(
      70,
      this.width / this.height,
      0.08,
      1950
    );
    this.reflectionCamera = new THREE.PerspectiveCamera(
      56,
      this.width / this.height,
      0.25,
      1400
    );

    // 3. Procedural HDR PMREM IBL Environment + Tight-Frustum Next-Gen Light Rig
    this.envMap = createWeatherEnvironment(this.renderer, this.weatherConfig);
    this.scene.environment = this.envMap;

    this.hemiLight = new THREE.HemisphereLight(
      this.weatherConfig.hemiSkyColor,
      this.weatherConfig.hemiGroundColor,
      this.weatherConfig.hemiIntensity
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(
      this.weatherConfig.keyLightColor,
      this.weatherConfig.keyLightIntensity
    );
    this.sunLight.castShadow = !this.isSoftwareGl;
    const shadowSize = this.activeTierSpec.shadowMapSize;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 170;
    const frustum = 36;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    this.sunLight.shadow.radius = 2.5;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(
      this.weatherConfig.rimLightColor,
      this.weatherConfig.rimLightIntensity
    );
    this.rimLight.position.set(-40, 28, -50);
    this.scene.add(this.rimLight);

    // Mobile-friendly dynamic stadium floodlight pool: strictly 4 non-shadow-casting PointLights
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xfff3db, 0, 55, 1.6);
      pl.castShadow = false;
      pl.position.set(0, -999, 0);
      this.scene.add(pl);
      this.floodlightPool.push(pl);
    }

    // 4. Procedural PBR Textures (maxAnisotropy up to 16), Physical Sky, Track, Scenery & Particles
    this.textures = createProceduralTextures(this.renderer);
    this.textures.setAnisotropy(this.activeTierSpec.anisotropyCap);

    this.sky = createVolumetricSky(this.weatherConfig);
    this.scene.add(this.sky.skyMesh);

    this.track = createCircuitTrack(getCircuitById(this.settings.circuitId), this.textures);
    this.scene.add(this.track.group);

    this.pitCrew = createAnimatedPitCrew(this.track.pitLane, !this.isSoftwareGl);
    this.scene.add(this.pitCrew.group);

    this.environment = createTrackEnvironment(
      this.track,
      this.textures,
      this.sunDirection,
      !this.isSoftwareGl
    );
    this.environment.setLodProfile(
      this.activeTierSpec.drawAhead,
      this.activeTierSpec.drawBehind,
      this.activeTierSpec.showSpectators
    );
    this.scene.add(this.environment.group);

    this.particles = createRaceParticleSystem(this.textures.particleSoftMap);
    this.scene.add(this.particles.group);

    // 4b. Dark Dramatic 3D Pit-Garage Constructor Showroom Turntable
    this.showroom = createShowroomStage(this.textures, !this.isSoftwareGl);
    this.showroom.setConstructor(getConstructorById(this.settings.constructorId), false);
    this.scene.add(this.showroom.group);

    // 5. Build Player + 7 AI F1 Cars
    this.createAllCars();
    this.resetGridPositions();

    // 6. Next-Gen Filmic Post-Processing Composer (active on High/Ultra tiers)
    this.track.asphaltShaderUniforms.uReflectionStrength.value = 0;
    if (!this.isSoftwareGl) {
      this.postProcess = createPostProcessPipeline(
        this.renderer,
        this.scene,
        this.camera,
        this.width,
        this.height,
        this.activeTier,
        this.effectiveDpr
      );
      this.updateAsphaltResolutionUniform();
    }

    // Apply initial weather uniforms across track, rain streaks & filmic post-processing
    this.applyWeather(this.settings.weather, false);

    // Start cleanly inside the 3D Pit-Garage Showroom on launch
    this.syncShowroomSceneMode(true);
    const p0 = this.playerCar;
    this.camPos.set(p0.pos.x + 3.9, p0.pos.y + 1.48, p0.pos.z + 4.5);
    this.camLook.set(p0.pos.x, p0.pos.y + 0.3, p0.pos.z);
    this.camFov = 40;

    // Interactive horizontal drag orbit on canvas while in 3D Showroom
    const canvasEl = this.renderer.domElement;
    canvasEl.addEventListener('pointerdown', this.handleShowroomPointerDown);
    canvasEl.addEventListener('pointermove', this.handleShowroomPointerMove);
    canvasEl.addEventListener('pointerup', this.handleShowroomPointerUp);
    canvasEl.addEventListener('pointercancel', this.handleShowroomPointerUp);

    // 7. Classic 19,000 RPM F1 V10 + Custom Audio Engine
    this.audio = new F1AudioEngine();
    this.audio.setEnabled(this.settings.soundEnabled);
    this.audio.setAudioSource(this.settings.audioSource);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // 8. ResizeObserver for AI Studio portrait/landscape preview responsiveness
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        if (cr.width > 0 && cr.height > 0) {
          this.handleResize(Math.floor(cr.width), Math.floor(cr.height));
        }
      }
    });
    this.resizeObserver.observe(container);

    this.notifyGpuProfile();
    this.emitTelemetry();
    this.lastNow = performance.now();
    this.tick();
  }

  private computeEffectiveDpr(): number {
    if (this.isSoftwareGl) return 1.0;
    const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const isRain = (this.weatherConfig?.rainIntensity ?? 0) > 0.1;
    if (isRain) {
      // Lock crisp resolution during rain strictly within [1.25, 1.75] (never muddy sub-1.25 DPR)
      const rainTarget = THREE.MathUtils.clamp(
        Math.min(Math.max(nativeDpr, 1.25), this.activeTierSpec.dprCap),
        1.25,
        1.75
      );
      if (this.settings.quality !== 'auto') {
        return Number(rainTarget.toFixed(2));
      }
      return Number(Math.max(1.25, rainTarget - this.dynamicDprStepDown).toFixed(2));
    }
    const tierBaseDpr = Math.min(nativeDpr, this.activeTierSpec.dprCap);
    if (this.settings.quality !== 'auto') {
      return Number(tierBaseDpr.toFixed(2));
    }
    return Number(Math.max(1.0, tierBaseDpr - this.dynamicDprStepDown).toFixed(2));
  }

  private notifyGpuProfile() {
    this.gpuProfile = {
      ...this.gpuProfile,
      activeTier: this.activeTier,
      effectiveDpr: this.effectiveDpr,
      dynamicScaled: this.settings.quality === 'auto' && this.dynamicDprStepDown > 0.01,
    };
    this.onGpuProfileChange?.(this.gpuProfile);
  }

  private applyGraphicsTier(resetDynamicScale = true) {
    this.activeTier = resolveGraphicsTier(this.settings.quality, this.gpuProfile.detectedTier);
    this.activeTierSpec = GRAPHICS_TIER_SPECS[this.activeTier];
    if (resetDynamicScale) {
      this.dynamicDprStepDown = 0;
      this.lowFpsDuration = 0;
    }

    this.effectiveDpr = this.computeEffectiveDpr();
    this.renderer.setPixelRatio(this.effectiveDpr);
    this.renderer.setSize(this.width, this.height, false);

    // Update shadow map resolution (512 / 1024 / 2048)
    if (!this.isSoftwareGl) {
      const sz = this.activeTierSpec.shadowMapSize;
      if (this.sunLight.shadow.mapSize.x !== sz) {
        this.sunLight.shadow.mapSize.set(sz, sz);
        this.sunLight.shadow.map?.dispose();
        this.sunLight.shadow.map = null;
      }
      this.postProcess?.setSize(this.width, this.height, this.activeTier, this.effectiveDpr);
    }

    // Update anisotropic texture filtering for razor-sharp road/curbs on Ultra
    this.textures.setAnisotropy(this.activeTierSpec.anisotropyCap);

    // Update scenery LOD draw distance & spectator density
    this.environment.setLodProfile(
      this.activeTierSpec.drawAhead,
      this.activeTierSpec.drawBehind,
      this.activeTierSpec.showSpectators
    );

    // Update aerial perspective fog density for tier while preserving weather horizon tint
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(this.weatherConfig.fogColor);
      this.scene.fog.density =
        this.weatherConfig.fogDensity * (this.activeTier === 'low' ? 1.15 : 1.0);
    }

    this.updateAsphaltResolutionUniform();
    this.notifyGpuProfile();
  }

  private applyWeather(preset: WeatherPreset, rebuildEnv = true) {
    const cfg = WEATHER_PRESETS[preset] ?? WEATHER_PRESETS.midday;
    this.weatherConfig = cfg;
    computeSunDirection(cfg.sunElevationDeg, cfg.sunAzimuthDeg, this.sunDirection);

    this.sky.applyWeather(cfg);

    if (rebuildEnv) {
      const oldEnv = this.envMap;
      this.envMap = createWeatherEnvironment(this.renderer, cfg);
      this.scene.environment = this.envMap;
      oldEnv.dispose();
    }

    this.renderer.toneMappingExposure = cfg.exposure;

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(cfg.fogColor);
      this.scene.fog.density =
        cfg.fogDensity * (this.activeTier === 'low' ? 1.15 : 1.0);
    } else {
      this.scene.fog = new THREE.FogExp2(
        cfg.fogColor,
        cfg.fogDensity * (this.activeTier === 'low' ? 1.15 : 1.0)
      );
    }

    this.sunLight.color.setHex(cfg.keyLightColor);
    this.sunLight.intensity = cfg.keyLightIntensity;
    this.hemiLight.color.setHex(cfg.hemiSkyColor);
    this.hemiLight.groundColor.setHex(cfg.hemiGroundColor);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.rimLight.color.setHex(cfg.rimLightColor);
    this.rimLight.intensity = cfg.rimLightIntensity;

    this.particles.setRainIntensity(cfg.rainIntensity);
    this.postProcess?.applyWeather(cfg);
    this.floodlightStrength = this.getWeatherFloodlightStrength(cfg.id);
    this.environment.setFloodlightIntensity(this.floodlightStrength);
    this.updateDynamicFloodlightPool();
    this.track.setWeather(
      cfg.wetness,
      this.elapsedTime,
      this.rainLightPositions,
      this.activeFloodlightVecs
    );

    // Immediately enforce crisp DPR range ([1.25, 1.75] in rain) when weather switches
    const nextDpr = this.computeEffectiveDpr();
    if (Math.abs(nextDpr - this.effectiveDpr) > 0.005) {
      this.effectiveDpr = nextDpr;
      this.renderer.setPixelRatio(this.effectiveDpr);
      this.renderer.setSize(this.width, this.height, false);
      if (!this.isSoftwareGl) {
        this.postProcess?.setSize(this.width, this.height, this.activeTier, this.effectiveDpr);
        this.updateAsphaltResolutionUniform();
      }
      this.notifyGpuProfile();
    }

    this.updateShadowFrustum();

    // Keep dramatic studio lighting intact if user changes weather while in Showroom
    if (this.showroomModeActive) {
      this.applyShowroomLightingOverride();
    }
  }

  private getWeatherFloodlightStrength(preset: WeatherPreset): number {
    if (preset === 'rain') return 1.0;
    if (preset === 'overcast') return 0.92;
    if (preset === 'golden') return 0.85;
    return 0.35;
  }

  private updateDynamicFloodlightPool() {
    const poles = this.environment?.floodlightPositions;
    if (
      this.showroomModeActive ||
      !this.playerCar ||
      !poles ||
      poles.length === 0 ||
      this.floodlightStrength <= 0.02
    ) {
      for (let k = 0; k < this.floodlightPool.length; k++) {
        this.floodlightPool[k].intensity = 0;
        this.activeFloodlightVecs[k].set(0, -999, 0, 0);
      }
      return;
    }

    const px = this.playerCar.pos.x;
    const pz = this.playerCar.pos.z;
    const fx = Math.sin(this.playerCar.yaw);
    const fz = Math.cos(this.playerCar.yaw);

    const bestScores = this.floodlightBestScores;
    const bestIdx = this.floodlightBestIdx;
    bestScores[0] = Infinity;
    bestScores[1] = Infinity;
    bestScores[2] = Infinity;
    bestScores[3] = Infinity;
    bestIdx[0] = -1;
    bestIdx[1] = -1;
    bestIdx[2] = -1;
    bestIdx[3] = -1;

    // Zero-GC top-4 scan prioritizing floodlight poles ahead of and beside the player car
    for (let i = 0; i < poles.length; i++) {
      const lp = poles[i];
      const dx = lp.x - px;
      const dz = lp.z - pz;
      const distSq = dx * dx + dz * dz;
      const fwdDot = dx * fx + dz * fz;
      const score = fwdDot < -16 ? distSq + 2400 : distSq;

      if (score < bestScores[3]) {
        let pos = 3;
        while (pos > 0 && score < bestScores[pos - 1]) {
          bestScores[pos] = bestScores[pos - 1];
          bestIdx[pos] = bestIdx[pos - 1];
          pos--;
        }
        bestScores[pos] = score;
        bestIdx[pos] = i;
      }
    }

    const lightIntensity = 2.2 * this.floodlightStrength;
    for (let k = 0; k < 4; k++) {
      const idx = bestIdx[k];
      const pl = this.floodlightPool[k];
      if (idx >= 0) {
        const lp = poles[idx];
        // Position light just beneath the overhanging LED head so it washes car & track cleanly
        pl.position.set(lp.x, lp.y - 1.2, lp.z);
        pl.intensity = lightIntensity;
        this.activeFloodlightVecs[k].set(lp.x, lp.y, lp.z, this.floodlightStrength);
      } else {
        pl.intensity = 0;
        this.activeFloodlightVecs[k].set(0, -999, 0, 0);
      }
    }
  }

  private applyShowroomLightingOverride() {
    this.scene.background = new THREE.Color(0x070a10);
    this.scene.fog = new THREE.FogExp2(0x070a10, 0.02);
    this.renderer.toneMappingExposure = 0.82;
    // Zero out outdoor sun/hemi/rim/stadium lights so ONLY the balanced 3-light studio rig illuminates the Showroom
    this.sunLight.intensity = 0;
    this.hemiLight.intensity = 0;
    this.rimLight.intensity = 0;
    for (let k = 0; k < this.floodlightPool.length; k++) {
      this.floodlightPool[k].intensity = 0;
    }
  }

  private handleShowroomPointerDown = (e: PointerEvent) => {
    if (this.phase !== 'menu') return;
    this.showroomDragging = true;
    this.showroomPointerId = e.pointerId;
    this.showroomLastPointerX = e.clientX;
    this.showroomOrbitVel = 0;
    this.showroomManualHold = 3.0;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture failures on synthetic events
    }
  };

  private handleShowroomPointerMove = (e: PointerEvent) => {
    if (!this.showroomDragging || this.phase !== 'menu') return;
    if (this.showroomPointerId !== null && e.pointerId !== this.showroomPointerId) return;
    const dx = e.clientX - this.showroomLastPointerX;
    this.showroomLastPointerX = e.clientX;
    const deltaAngle = -dx * 0.0082;
    this.showroomOrbitAngle += deltaAngle;
    this.showroomOrbitVel = THREE.MathUtils.clamp(deltaAngle * 34, -3.5, 3.5);
    this.showroomManualHold = 3.0;
  };

  private handleShowroomPointerUp = (e: PointerEvent) => {
    if (this.showroomPointerId !== null && e.pointerId !== this.showroomPointerId) return;
    this.showroomDragging = false;
    this.showroomPointerId = null;
  };

  private syncShowroomSceneMode(isShowroom: boolean) {
    this.showroomModeActive = isShowroom;
    this.showroom.setVisible(isShowroom);
    this.sky.skyMesh.visible = !isShowroom;
    this.track.group.visible = !isShowroom;
    this.environment.group.visible = !isShowroom;
    this.pitCrew.group.visible = !isShowroom;
    this.particles.group.visible = !isShowroom;

    for (const car of this.cars) {
      car.rig.root.visible = car.isPlayer ? true : !isShowroom;
    }

    if (isShowroom) {
      this.applyShowroomLightingOverride();
      this.playerCar?.rig.setDriverHelmetVisible(true);
    } else {
      this.scene.background = null;
      const cfg = this.weatherConfig;
      this.renderer.toneMappingExposure = cfg.exposure;
      this.scene.fog = new THREE.FogExp2(
        cfg.fogColor,
        cfg.fogDensity * (this.activeTier === 'low' ? 1.15 : 1.0)
      );
      this.sunLight.color.setHex(cfg.keyLightColor);
      this.sunLight.intensity = cfg.keyLightIntensity;
      this.hemiLight.color.setHex(cfg.hemiSkyColor);
      this.hemiLight.groundColor.setHex(cfg.hemiGroundColor);
      this.hemiLight.intensity = cfg.hemiIntensity;
      this.rimLight.color.setHex(cfg.rimLightColor);
      this.rimLight.intensity = cfg.rimLightIntensity;
    }
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.onContextLost?.(true);
  };

  private handleContextRestored = () => {
    this.onContextLost?.(false);
  };

  private updateAsphaltResolutionUniform() {
    if (!this.isSoftwareGl && this.postProcess && this.activeTierSpec.postProcess) {
      this.postProcess.getRenderTargetSize(
        this.track.asphaltShaderUniforms.uResolution.value
      );
      return;
    }
    this.track.asphaltShaderUniforms.uResolution.value.set(
      this.width * this.effectiveDpr,
      this.height * this.effectiveDpr
    );
  }

  private handleResize(w: number, h: number) {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.reflectionCamera.aspect = aspect;
    this.reflectionCamera.updateProjectionMatrix();

    this.effectiveDpr = this.computeEffectiveDpr();
    this.renderer.setPixelRatio(this.effectiveDpr);
    this.renderer.setSize(w, h, false);

    if (!this.isSoftwareGl) {
      this.postProcess?.setSize(w, h, this.activeTier, this.effectiveDpr);
      this.updateAsphaltResolutionUniform();
    }
    this.notifyGpuProfile();
  }

  private createAllCars() {
    const gridOrder = [
      TEAM_LIVERIES[1],
      TEAM_LIVERIES[2],
      TEAM_LIVERIES[3],
      TEAM_LIVERIES[4],
      TEAM_LIVERIES[5],
      TEAM_LIVERIES[0], // Player starts P6!
      TEAM_LIVERIES[6],
      TEAM_LIVERIES[7],
    ];

    const aiPaceTiers = [0.955, 0.935, 0.915, 0.895, 0.875, 1.0, 0.855, 0.835];
    const aiCompounds: TireCompound[] = [
      'soft',
      'medium',
      'soft',
      'medium',
      'hard',
      this.settings.startingCompound,
      'medium',
      'hard',
    ];

    gridOrder.forEach((livery, gridIdx) => {
      const isPlayer = livery.id === 'player';
      const activeLivery = isPlayer
        ? constructorToPlayerLivery(getConstructorById(this.settings.constructorId))
        : livery;
      const rig = createF1Car(activeLivery, this.textures, !this.isSoftwareGl);
      const startComp = isPlayer ? this.settings.startingCompound : aiCompounds[gridIdx];
      rig.setTireCompound(startComp);
      this.scene.add(rig.root);

      const state: CarState = {
        id: activeLivery.id,
        name: activeLivery.name,
        shortCode: activeLivery.shortCode,
        team: activeLivery.team,
        cssColor: activeLivery.cssColor,
        isPlayer,
        rig,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        yaw: 0,
        speed: 0,
        lateralVel: 0,
        steerAngle: 0,
        wheelSpin: 0,
        drsOpenAmount: 0,
        bodyRoll: 0,
        bodyPitch: 0,
        braking: 0,
        brakeHeat: 0,
        throttle: 0,
        effectiveThrottle: 0,
        effectiveBrake: 0,
        brakeLockup: 0,
        yawRate: 0,
        tireSlip: 0,
        offTrack: false,
        onCurb: false,
        slipstream: false,
        drsActive: false,
        drsCharge: 0.7,
        sampleIndex: 0,
        lastT: 0.98,
        lap: 1,
        totalProgress: 0,
        finishTime: null,
        fuel: 100,
        tireWear: 100,
        tireDirt: 0,
        tireCompound: startComp,
        pitPhase: 'none',
        pitStopTimer: 0,
        pitStopDuration: 3.0,
        aiBaseSpeedFactor: aiPaceTiers[gridIdx],
        aiLanePref: (gridIdx % 2 === 0 ? -1 : 1) * (1.1 + (gridIdx % 3) * 0.55),
        aiCurrentLane: gridIdx % 2 === 0 ? -2.9 : 2.9,
        aiSkillTimer: gridIdx * 1.3,
        aiAggression: 0.5 + (gridIdx % 3) * 0.2,
        aiWantsPit: false,
        aiBoxZ: this.track.pitLane.aiBoxZOffsets[gridIdx % this.track.pitLane.aiBoxZOffsets.length] ?? -20,
      };

      this.cars.push(state);
      if (isPlayer) {
        this.playerCar = state;
      }
    });
  }

  private resetGridPositions() {
    const isWet = this.weatherConfig.wetness > 0.5;
    const aiCompounds: TireCompound[] = isWet
      ? [
          'inter',
          'wet',
          'inter',
          'wet',
          'inter',
          this.settings.startingCompound,
          'inter',
          'wet',
        ]
      : [
          'soft',
          'medium',
          'soft',
          'medium',
          'hard',
          this.settings.startingCompound,
          'medium',
          'hard',
        ];
    const gridLaneOffset = Math.min(3.1, this.track.trackWidth * 0.24);

    this.cars.forEach((car, gridIdx) => {
      const distBack = 8.5 + gridIdx * 7.5;
      const distAlong =
        (((this.track.totalLength - distBack) % this.track.totalLength) +
          this.track.totalLength) %
        this.track.totalLength;
      const sample = this.track.getSampleAtDistance(distAlong);
      const lane = gridIdx % 2 === 0 ? -gridLaneOffset : gridLaneOffset;

      car.pos.set(
        sample.point.x + sample.right.x * lane,
        sample.point.y,
        sample.point.z + sample.right.z * lane
      );
      car.vel.set(0, 0, 0);
      car.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
      car.speed = 0;
      car.lateralVel = 0;
      car.steerAngle = 0;
      car.wheelSpin = 0;
      car.drsOpenAmount = 0;
      car.bodyRoll = 0;
      car.bodyPitch = 0;
      car.braking = 0;
      car.brakeHeat = 0;
      car.throttle = 0;
      car.effectiveThrottle = 0;
      car.effectiveBrake = 0;
      car.brakeLockup = 0;
      car.yawRate = 0;
      car.tireSlip = 0;
      car.offTrack = false;
      car.onCurb = false;
      car.slipstream = false;
      car.drsActive = false;
      car.drsCharge = 0.65;

      // Reset fuel, tires, dirt, and pit stop state
      car.fuel = 100;
      car.tireWear = 100;
      car.tireDirt = 0;
      const startComp = car.isPlayer ? this.settings.startingCompound : aiCompounds[gridIdx];
      car.tireCompound = startComp;
      car.rig.setTireCompound(startComp);
      car.rig.setTireDirt(0);
      car.rig.setPitAnimation(0, 0);
      car.pitPhase = 'none';
      car.pitStopTimer = 0;
      car.pitStopDuration = 3.0;
      car.aiWantsPit = false;
      car.aiBoxZ =
        this.track.pitLane.aiBoxZOffsets[gridIdx % this.track.pitLane.aiBoxZOffsets.length] ?? -20;

      const proj = this.track.projectPoint(car.pos);
      car.sampleIndex = proj.sampleIndex;
      car.lastT = proj.t;
      car.lap = 1;
      car.totalProgress = -(distBack / this.track.totalLength);
      car.finishTime = null;
      car.aiCurrentLane = lane;

      this.syncCarVisuals(car, 0.016);
    });

    this.pitRequested = false;
    this.pitNextCompound = this.settings.startingCompound;
    this.pitGuideAlpha = 0;
    this.pitReleaseBeepPlayed = false;
    this.pitTiresSwappedInBox = false;
    this.track.setPitGuideVisuals(this.elapsedTime, 0, 0.25);

    this.particles.reset();
    this.setStartLightsVisual(0);
    this.raceTimeMs = 0;
    this.currentLapStartMs = 0;
    this.bestLapMs = null;
    this.currentSector = 1;
    this.sectorStartMs = 0;
    this.sectorTimesMs = [null, null, null];
    this.bestSectorTimesMs = [null, null, null];
    this.sectorStatus = ['none', 'none', 'none'];
    this.lightsOutBannerTimer = 0;
    this.prevPlayerSpeed = 0;
    this.camPitchOffset = 0;
    this.camPitchVel = 0;
    this.camHeaveOffset = 0;
    this.camHeaveVel = 0;
  }

  private setStartLightsVisual(litCount: number) {
    for (let i = 0; i < this.track.startLightMats.length; i++) {
      const lit = i < litCount;
      this.track.startLightMats[i].emissiveIntensity = lit ? 5.2 : 0.0;
      this.track.startLightMats[i].color.setHex(lit ? 0xff2222 : 0x260808);
    }
  }

  // =========================================================================
  // PUBLIC CONTROLS & LIFECYCLE API
  // =========================================================================
  public setCircuit(circuitId: CircuitId) {
    if (this.settings.circuitId === circuitId && this.track.circuit.id === circuitId) {
      return;
    }
    this.settings.circuitId = circuitId;

    // Dispose and swap out old circuit + pit crew + environment cleanly
    this.scene.remove(this.environment.group);
    this.environment.dispose();
    this.scene.remove(this.pitCrew.group);
    this.pitCrew.dispose();
    this.scene.remove(this.track.group);
    this.track.dispose();

    this.track = createCircuitTrack(getCircuitById(circuitId), this.textures);
    this.track.asphaltShaderUniforms.uReflectionStrength.value = 0;
    this.scene.add(this.track.group);

    this.pitCrew = createAnimatedPitCrew(this.track.pitLane, !this.isSoftwareGl);
    this.scene.add(this.pitCrew.group);

    this.environment = createTrackEnvironment(
      this.track,
      this.textures,
      this.sunDirection,
      !this.isSoftwareGl
    );
    this.environment.setLodProfile(
      this.activeTierSpec.drawAhead,
      this.activeTierSpec.drawBehind,
      this.activeTierSpec.showSpectators
    );
    this.environment.setFloodlightIntensity(this.floodlightStrength);
    this.scene.add(this.environment.group);

    this.updateAsphaltResolutionUniform();
    this.resetGridPositions();
    this.updateDynamicFloodlightPool();
    this.track.setWeather(
      this.weatherConfig.wetness,
      this.elapsedTime,
      this.rainLightPositions,
      this.activeFloodlightVecs
    );
    if (this.phase === 'menu') {
      this.syncShowroomSceneMode(true);
    }
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.emitTelemetry();
  }

  public returnToMenu() {
    this.phase = 'menu';
    this.gridSweepActive = false;
    this.audio.silence();
    this.resetGridPositions();
    this.syncShowroomSceneMode(true);
    this.emitTelemetry();
  }

  public togglePitRequest() {
    if (this.phase !== 'racing') return;
    if (this.playerCar.pitPhase === 'box') return;
    this.pitRequested = !this.pitRequested;
    this.emitTelemetry();
  }

  public selectNextPitCompound(compound: TireCompound) {
    this.pitNextCompound = compound;
    if (this.phase === 'menu') {
      this.settings.startingCompound = compound;
      this.playerCar.tireCompound = compound;
      this.playerCar.rig.setTireCompound(compound);
    }
    this.emitTelemetry();
  }

  public startRace() {
    this.audio.initAndUnlock();
    const comingFromShowroom = this.phase === 'menu';
    const prevShowroomPos = this.camPos.clone();
    const prevShowroomLook = this.camLook.clone();
    const prevShowroomFov = this.camFov;

    this.resetGridPositions();
    this.syncShowroomSceneMode(false);
    this.phase = 'countdown';
    this.countdownTimer = 0;
    this.countdownLights = 0;
    this.countdownHoldDuration = 0.55 + Math.random() * 0.65;
    this.prevPlayerGear = 1;
    this.shiftDir = 0;
    this.shiftPulse = 0;

    const p = this.playerCar;
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const isLandscape = this.camera.aspect >= 1.0;

    if (comingFromShowroom) {
      // Launch a buttery 1.15s cinematic 3D camera sweep from the Showroom angle straight onto the starting grid!
      this.sweepStartPos.copy(prevShowroomPos);
      this.sweepStartLook.copy(prevShowroomLook);
      this.sweepStartFov = prevShowroomFov;
      this.gridSweepActive = true;
      this.gridSweepTimer = 0;
    } else {
      this.gridSweepActive = false;
      if (this.cameraMode === 'tcam') {
        const tcamDist = 18.0;
        const tcamDrop = tcamDist * Math.tan(THREE.MathUtils.degToRad(12.8));
        this.camPos.set(p.pos.x - fx * 0.68, p.pos.y + 1.36, p.pos.z - fz * 0.68);
        this.camLook.set(
          this.camPos.x + fx * tcamDist,
          this.camPos.y - tcamDrop,
          this.camPos.z + fz * tcamDist
        );
        this.camFov = isLandscape ? 72 : 76 + (1 - this.camera.aspect) * 10;
      } else {
        const chaseDist = 18.0;
        const chaseDrop = chaseDist * Math.tan(THREE.MathUtils.degToRad(14.8));
        this.camPos.set(p.pos.x - fx * 5.75, p.pos.y + 2.06, p.pos.z - fz * 5.75);
        this.camLook.set(
          this.camPos.x + fx * chaseDist,
          this.camPos.y - chaseDrop,
          this.camPos.z + fz * chaseDist
        );
        this.camFov = isLandscape ? 72 : 76 + (1 - this.camera.aspect) * 10;
      }
    }
    this.emitTelemetry();
  }

  public pauseRace() {
    if (this.phase === 'racing' || this.phase === 'countdown') {
      this.phase = 'paused';
      this.audio.silence();
      this.emitTelemetry();
    }
  }

  public resumeRace() {
    if (this.phase === 'paused') {
      this.phase = this.countdownLights > 0 ? 'countdown' : 'racing';
      this.lastNow = performance.now();
      this.emitTelemetry();
    }
  }

  public togglePause() {
    if (this.phase === 'paused') this.resumeRace();
    else if (this.phase === 'racing' || this.phase === 'countdown') this.pauseRace();
  }

  public toggleCameraMode(): CameraMode {
    this.cameraMode = this.cameraMode === 'chase' ? 'tcam' : 'chase';
    this.playerCar?.rig.setDriverHelmetVisible(
      this.phase === 'menu' || this.cameraMode !== 'tcam'
    );
    this.emitTelemetry();
    return this.cameraMode;
  }

  public updateSettings(partial: Partial<GameSettings>) {
    const prevQuality = this.settings.quality;
    const prevCircuit = this.settings.circuitId;
    const prevWeather = this.settings.weather;
    const prevConstructor = this.settings.constructorId;
    const nextLaps =
      partial.totalLaps !== undefined
        ? Math.max(1, Math.min(30, Math.round(partial.totalLaps)))
        : this.settings.totalLaps;

    this.settings = { ...this.settings, ...partial, totalLaps: nextLaps };
    this.audio.setEnabled(this.settings.soundEnabled);
    if (partial.audioSource) {
      this.audio.setAudioSource(partial.audioSource);
    }

    if (partial.constructorId && partial.constructorId !== prevConstructor) {
      const spec = getConstructorById(partial.constructorId);
      const nextLivery = constructorToPlayerLivery(spec);
      this.playerCar.rig.setLivery(nextLivery);
      this.playerCar.team = spec.name;
      this.playerCar.cssColor = spec.cssColor;
      this.showroom.setConstructor(spec, true);
    }

    if (partial.circuitId && partial.circuitId !== prevCircuit) {
      this.setCircuit(partial.circuitId);
    }

    if (partial.weather && partial.weather !== prevWeather) {
      this.applyWeather(partial.weather, true);
      if (this.phase === 'menu') {
        const wetMode = partial.weather === 'rain';
        this.cars.forEach((c, idx) => {
          if (!c.isPlayer) {
            const comp: TireCompound = wetMode
              ? idx % 2 === 0
                ? 'inter'
                : 'wet'
              : idx % 3 === 0
                ? 'soft'
                : idx % 3 === 1
                  ? 'medium'
                  : 'hard';
            c.tireCompound = comp;
            c.rig.setTireCompound(comp);
          }
        });
      }
    }

    if (partial.startingCompound && this.phase === 'menu') {
      this.pitNextCompound = partial.startingCompound;
      this.playerCar.tireCompound = partial.startingCompound;
      this.playerCar.rig.setTireCompound(partial.startingCompound);
    }

    if (partial.quality && partial.quality !== prevQuality) {
      this.applyGraphicsTier(true);
    }
    this.emitTelemetry();
  }

  public async importCustomEngineAudio(files: File | File[]): Promise<CustomAudioStatus> {
    const status = await this.audio.importCustomAudio(files);
    this.settings.audioSource = 'custom';
    return status;
  }

  public setAudioSourceMode(mode: AudioSourceMode) {
    this.settings.audioSource = mode;
    this.audio.setAudioSource(mode);
  }

  public playTestRev() {
    this.audio.playTestRev();
  }

  public stopTestRev() {
    this.audio.stopTestRev();
  }

  public getCustomAudioStatus(): CustomAudioStatus {
    return this.audio.getCustomAudioStatus();
  }

  public getGpuProfile(): GpuProfile {
    return this.gpuProfile;
  }

  public setCareerBonuses(bonuses: CareerPerformanceBonuses) {
    this.careerBonuses = { ...bonuses };
  }

  public setInput(partial: Partial<ControlInput>) {
    if (partial.steer !== undefined) this.input.steer = partial.steer;
    if (partial.throttle !== undefined) this.input.throttle = partial.throttle;
    if (partial.brake !== undefined) this.input.brake = partial.brake;
    if (partial.drsPressed !== undefined) this.input.drsPressed = partial.drsPressed;
  }

  // =========================================================================
  // MAIN SIMULATION LOOP
  // =========================================================================
  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      // Rolling average FPS for smooth Dynamic FPS Resolution Scaler
      this.rollingFpsAvg = this.rollingFpsAvg * 0.65 + this.currentFps * 0.35;
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    // Dynamic FPS Resolution Scaler (Auto mode only): never drop below 1.25 in rain (or 1.0 dry)
    if (
      this.settings.quality === 'auto' &&
      !this.isSoftwareGl &&
      this.phase === 'racing'
    ) {
      const minDprFloor = this.weatherConfig.rainIntensity > 0.1 ? 1.25 : 1.0;
      if (this.dynamicScaleCooldown > 0) {
        this.dynamicScaleCooldown = Math.max(0, this.dynamicScaleCooldown - dt);
      } else if (this.rollingFpsAvg < 46) {
        this.lowFpsDuration += dt;
        if (this.lowFpsDuration >= 2.0 && this.effectiveDpr > minDprFloor + 0.01) {
          this.dynamicDprStepDown += 0.15;
          this.lowFpsDuration = 0;
          this.dynamicScaleCooldown = 2.5;
          this.applyGraphicsTier(false);
        }
      } else {
        this.lowFpsDuration = Math.max(0, this.lowFpsDuration - dt * 1.5);
      }
    }

    // Poll native Android / HTML5 Gamepad API every frame (including while paused)
    const gp = this.gamepad.poll(this.settings.steeringSensitivity, 0.08);
    this.lastGamepadPoll = gp;
    if (gp.pauseJustPressed) {
      if (this.phase === 'menu' || this.phase === 'finished') {
        this.startRace();
      } else {
        this.togglePause();
      }
    }
    if (gp.cameraJustPressed && (this.phase === 'racing' || this.phase === 'countdown')) {
      this.toggleCameraMode();
    }

    if (this.phase !== 'paused') {
      this.elapsedTime += dt;
      this.stepSimulation(dt);
    }

    this.renderFrame();

    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitTelemetry();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 8);
    } else {
      this.frameId = window.setTimeout(cb, 90);
    }
  }

  private isInPitLimiter(car: CarState): boolean {
    const pit = this.track.pitLane;
    return (
      Math.abs(car.pos.x) < 38 &&
      car.pos.x * pit.pitSide > Math.abs(pit.pitWallX) - 0.5 &&
      car.pos.z >= pit.limiterZStart &&
      car.pos.z <= pit.limiterZEnd
    );
  }

  private stepSimulation(dt: number) {
    if (this.phase === 'countdown') {
      this.countdownTimer += dt;
      const targetLights = Math.min(5, Math.floor(this.countdownTimer / 0.68) + 1);
      if (targetLights > this.countdownLights && this.countdownLights < 5) {
        this.countdownLights = targetLights;
        this.setStartLightsVisual(this.countdownLights);
        this.audio.playStartBeep(false);
        this.emitTelemetry();
      }
      if (this.countdownTimer >= 5 * 0.68 + this.countdownHoldDuration) {
        this.countdownLights = -1;
        this.lightsOutBannerTimer = 1.1;
        this.setStartLightsVisual(0);
        this.audio.playStartBeep(true);
        this.phase = 'racing';
        this.emitTelemetry();
      }

      const revWave = 0.45 + 0.12 * Math.sin(this.elapsedTime * 11);
      this.playerCar.rig.updateWheelDisplay(1, 0, revWave, Math.round(this.playerCar.drsCharge * 100), false);
      this.playerCar.rig.setSteeringAnimation(0, 0, 0);
      this.playerCar.rig.setDriverHelmetVisible(
        this.cameraMode !== 'tcam' || (this.gridSweepActive && this.gridSweepTimer < this.gridSweepDuration * 0.72)
      );
      this.audio.update(dt, 0, revWave, 1, 0.55, 0, false, false, true, false, false, false);
    } else if (this.phase === 'racing' || this.phase === 'finished') {
      if (this.phase === 'racing') {
        this.raceTimeMs += dt * 1000;
        if (this.lightsOutBannerTimer > 0) {
          this.lightsOutBannerTimer = Math.max(0, this.lightsOutBannerTimer - dt);
        }
      }

      this.shiftPulse = Math.max(0, this.shiftPulse - dt * 5.8);

      for (const car of this.cars) {
        if (car.isPlayer && this.phase === 'racing') {
          this.stepPlayerPhysics(car, dt);
        } else {
          this.stepAiCar(car, dt);
        }
      }

      this.resolveCarCollisions();

      // Detect gear shift direction for rear paddle-shifter finger twitch animation
      const p = this.playerCar;
      const speedKmh = p.speed * 3.6;
      const { gear, rpmRatio } = this.computeGearAndRpm(speedKmh);
      if (this.phase === 'racing' && gear !== this.prevPlayerGear) {
        this.shiftDir = gear > this.prevPlayerGear ? 1 : -1;
        this.shiftPulse = 1.0;
        this.prevPlayerGear = gear;
      }

      for (const car of this.cars) {
        this.syncCarVisuals(car, dt);
      }

      this.emitRaceParticles(dt);

      // Dynamic Glowing Green Pit-Entry Guide Line & Player Pit Box Glow
      const wantsPitVisual =
        this.phase === 'racing' &&
        (p.fuel < 20 ||
          p.tireWear < 30 ||
          this.pitRequested ||
          p.pitPhase === 'entry' ||
          p.pitPhase === 'lane' ||
          p.pitPhase === 'box');
      this.pitGuideAlpha = THREE.MathUtils.damp(
        this.pitGuideAlpha,
        wantsPitVisual ? 1.0 : 0.0,
        5.5,
        dt
      );
      this.track.setPitGuideVisuals(
        this.elapsedTime,
        this.pitGuideAlpha,
        wantsPitVisual ? 1.0 : 0.25
      );

      // Subtle mobile haptic rumble when riding curbs
      this.curbVibrateAccum += dt;
      if (p.onCurb && this.phase === 'racing' && this.curbVibrateAccum >= 0.14) {
        this.curbVibrateAccum = 0;
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(10);
          }
        } catch {
          // ignore
        }
      }

      // Compute nearest AI rival Doppler passing telemetry (whoosh + pitch shift)
      const rivalDoppler = this.computeNearestRivalDoppler(p);

      // Update Screaming 19,000 RPM V10 / Custom Audio Engine & Live F1 Steering Wheel OLED
      const pitLimiterActive =
        p.pitPhase === 'lane' || (p.pitPhase === 'exit' && this.isInPitLimiter(p));
      const limpMode = p.fuel <= 0.05 && p.pitPhase !== 'box';

      p.rig.setTireDirt(p.tireDirt);
      p.rig.updateWheelDisplay(
        speedKmh < 1 && p.throttle < 0.05 ? 0 : gear,
        Math.round(speedKmh),
        p.pitPhase === 'box' ? 0.12 : rpmRatio,
        Math.round(p.drsCharge * 100),
        p.drsActive
      );

      // Animated 3D Pit Crew, Jack Lift, Fuel Hose & Lollipop Pit Board
      const pitStopProgress =
        p.pitPhase === 'box'
          ? Math.min(1, p.pitStopTimer / Math.max(0.1, p.pitStopDuration))
          : 0;
      this.pitCrew.update(
        dt,
        this.elapsedTime,
        p.pitPhase,
        this.pitRequested,
        pitStopProgress,
        p.fuel,
        this.pitNextCompound,
        (puffPos, dirX, dirZ) => this.particles.emitPitAirPuff(puffPos, dirX, dirZ)
      );
      if (p.pitPhase === 'box' || this.pitCrew.getChassisLiftY() > 0.002) {
        p.rig.setPitAnimation(
          this.pitCrew.getChassisLiftY(),
          this.pitCrew.getWheelOutwardOffset()
        );
      } else {
        p.rig.setPitAnimation(0, 0);
      }

      // 3D Dynamic Racing Line with overspeed braking-zone pulse
      const lookAheadIdx = p.sampleIndex + Math.round(52 / (this.track.totalLength / this.track.samples.length));
      const upcomingCornerTarget = this.track.getTargetSpeedAtSample(lookAheadIdx);
      const overspeedPulse =
        p.pitPhase === 'none' && p.speed > upcomingCornerTarget + 6
          ? Math.min(1, (p.speed - upcomingCornerTarget - 6) / 18)
          : 0;
      this.track.setRacingLineState(
        this.settings.showRacingLine,
        this.elapsedTime,
        overspeedPulse
      );

      this.audio.update(
        dt,
        speedKmh,
        p.pitPhase === 'box' ? 0.08 : rpmRatio,
        gear,
        p.pitPhase === 'box' ? 0.1 : p.effectiveThrottle,
        p.tireSlip,
        p.slipstream,
        p.drsActive,
        this.phase === 'racing',
        pitLimiterActive,
        limpMode,
        p.onCurb,
        rivalDoppler,
        p.tireWear,
        p.brakeLockup
      );
    } else {
      // Menu Phase: Dramatic Pit-Garage 3D Turntable Showcase
      this.audio.silence();
      this.track.setPitGuideVisuals(this.elapsedTime, 0, 0.25);
      this.track.setRacingLineState(false, this.elapsedTime, 0);
      const p = this.playerCar;
      const turntableYaw = this.showroom.update(dt, this.elapsedTime, p.pos, p.yaw);
      p.rig.root.position.copy(p.pos);
      p.rig.root.rotation.y = turntableYaw;
      p.rig.bodyTiltGroup.rotation.set(0, 0, 0);
      p.rig.bodyTiltGroup.position.y = 0;
      p.rig.frontLeftSteer.rotation.y = 0.08;
      p.rig.frontRightSteer.rotation.y = 0.08;
      p.rig.setSteeringAnimation(0, 0, 0);
      p.rig.setDriverHelmetVisible(true);
      p.rig.setExhaustHeat(0, this.elapsedTime);
      p.rig.brakeLightMat.emissiveIntensity = 1.6 + Math.sin(this.elapsedTime * 3.5) * 0.6;
      p.rig.updateWheelDisplay(0, 0, 0.18, 100, false);
    }

    // Keep idle exhaust heat shimmer and rain lights alive on the grid in Menu & Countdown
    if (this.phase === 'menu' || this.phase === 'countdown') {
      for (const c of this.cars) {
        this.syncCarVisuals(c, dt);
      }
    }

    // Update wet asphalt puddle shader & synchronized flashing red rear rain-light reflections
    for (let i = 0; i < this.cars.length && i < this.rainLightPositions.length; i++) {
      const c = this.cars[i];
      const cfx = Math.sin(c.yaw);
      const cfz = Math.cos(c.yaw);
      const lightStrength = THREE.MathUtils.clamp(
        c.rig.brakeLightMat.emissiveIntensity / 5.5,
        0.08,
        1.25
      );
      this.rainLightPositions[i].set(
        c.pos.x - cfx * 2.52,
        c.pos.y + 0.32,
        c.pos.z - cfz * 2.52,
        lightStrength
      );
    }
    this.updateDynamicFloodlightPool();
    this.track.setWeather(
      this.weatherConfig.wetness,
      this.elapsedTime,
      this.rainLightPositions,
      this.activeFloodlightVecs
    );

    this.particles.update(dt, this.camera.position, this.playerCar.vel);
    this.environment.update(this.elapsedTime, this.playerCar.lastT, dt);
    this.updateCamera(dt);
    this.sky.update(this.elapsedTime, this.camera.position);
    this.updateShadowFrustum();
  }

  private drainResources(car: CarState, dt: number) {
    if (car.pitPhase === 'box') return;
    const distDelta = car.speed * dt;
    if (distDelta <= 0.01) return;

    const lapFraction = distDelta / this.track.totalLength;
    const totalLaps = this.settings.totalLaps;

    // Fuel consumption scales with lap fraction, throttle demand & Career ERS upgrade
    const fuelPerLap = getFuelDrainPerLap(totalLaps);
    const throttleBurn = 0.55 + car.throttle * 0.55;
    const fuelMult = car.isPlayer ? this.careerBonuses.fuelBurnMult : 1.0;
    car.fuel = Math.max(0, car.fuel - lapFraction * fuelPerLap * throttleBurn * fuelMult);

    // Tire degradation scales with compound wearRate, slip, off-track & Career Chassis/Tire Management
    const baseWear = getBaseTireWearPerLap(totalLaps);
    const compSpec = TIRE_COMPOUNDS[car.tireCompound];
    const slipStress = 1.0 + car.tireSlip * 0.65 + (car.offTrack ? 0.45 : 0);
    const wearMult = car.isPlayer ? this.careerBonuses.tireWearMult : 1.0;
    car.tireWear = Math.max(
      0,
      car.tireWear - lapFraction * baseWear * compSpec.wearRate * slipStress * wearMult
    );
  }

  private stepPlayerPhysics(car: CarState, dt: number) {
    const pit = this.track.pitLane;

    // =========================================================================
    // PIT BOX STOP SEQUENCE (2.5s - 4.0s Tire Change & Refuel)
    // =========================================================================
    if (car.pitPhase === 'box') {
      car.speed = THREE.MathUtils.damp(car.speed, 0, 12, dt);
      car.lateralVel = 0;
      car.throttle = 0;
      car.braking = 1;
      car.drsActive = false;
      car.onCurb = false;
      car.offTrack = false;
      car.tireSlip = 0;
      car.pos.x = THREE.MathUtils.damp(car.pos.x, pit.pitCenterX, 8, dt);
      car.pos.z = THREE.MathUtils.damp(car.pos.z, pit.playerBoxZ, 8, dt);
      car.pos.y = THREE.MathUtils.damp(car.pos.y, 0, 12, dt);
      car.yaw = normalizeAngle(car.yaw + normalizeAngle(0 - car.yaw) * Math.min(1, dt * 10));
      car.vel.set(0, 0, 0);

      car.pitStopTimer += dt;
      // Visually animate fuel gauge filling up smoothly during the stop!
      const pct = Math.min(1, car.pitStopTimer / Math.max(0.1, car.pitStopDuration));
      if (pct > 0.14) {
        car.fuel = Math.min(100, car.fuel + dt * (118 / Math.max(1.4, car.pitStopDuration)));
      }

      // Mount fresh compound tires right at the midpoint of the wheel-swap animation
      if (pct >= 0.5 && !this.pitTiresSwappedInBox) {
        this.pitTiresSwappedInBox = true;
        car.tireWear = 100;
        car.tireDirt = 0;
        car.tireCompound = this.pitNextCompound;
        car.rig.setTireCompound(this.pitNextCompound);
        car.rig.setTireDirt(0);
      }

      // Fire crisp green-light release chime right as Lollipop Mechanic lifts board to GO! GO! GO!
      if (pct >= 0.9 && !this.pitReleaseBeepPlayed) {
        this.pitReleaseBeepPlayed = true;
        this.audio.playPitReleaseBeep();
      }

      if (car.pitStopTimer >= car.pitStopDuration) {
        car.fuel = 100;
        car.tireWear = 100;
        car.tireDirt = 0;
        car.tireCompound = this.pitNextCompound;
        car.rig.setTireCompound(this.pitNextCompound);
        car.rig.setTireDirt(0);
        car.pitPhase = 'exit';
        car.pitStopTimer = 0;
        car.speed = 14.5; // Crisp green-light pit release!
        this.pitRequested = false;
        this.pitReleaseBeepPlayed = false;
        this.pitTiresSwappedInBox = false;
        this.emitTelemetry();
      }
      return;
    }

    const proj = this.track.projectPoint(car.pos, car.sampleIndex);
    car.sampleIndex = proj.sampleIndex;

    const halfTrack = this.track.trackWidth * 0.5;
    const inPitStraightZ =
      Math.abs(car.pos.x) < 38 &&
      car.pos.z >= pit.entryZStart &&
      car.pos.z <= pit.exitZEnd;
    const inPitLaneCorridor =
      inPitStraightZ && car.pos.x * pit.pitSide > Math.abs(pit.pitWallX) - 0.5;
    const inPitLimiterZone =
      inPitLaneCorridor &&
      car.pos.z >= pit.limiterZStart &&
      car.pos.z <= pit.limiterZEnd;

    // Update Pit Phase transitions
    if (inPitLimiterZone) {
      if (car.pitPhase !== 'exit') {
        car.pitPhase = 'lane';
        // Pull into Player Pit Box when near box Z and player needs service or requested pit
        const needsService = car.fuel < 94 || car.tireWear < 94 || this.pitRequested;
        if (
          needsService &&
          Math.abs(car.pos.z - pit.playerBoxZ) < 7.2 &&
          Math.abs(car.pos.x - pit.pitCenterX) < 5.5
        ) {
          car.pitPhase = 'box';
          car.pitStopTimer = 0;
          this.pitReleaseBeepPlayed = false;
          this.pitTiresSwappedInBox = false;
          const rawPitDuration =
            2.6 + ((100 - car.fuel) / 100) * 1.4 - this.careerBonuses.pitDurationReductionSec;
          car.pitStopDuration = Number(Math.max(1.9, rawPitDuration).toFixed(2));
          car.drsActive = false;
          this.audio.playPitWheelGuns(car.pitStopDuration);
          this.emitTelemetry();
          return;
        }
      }
    } else if (
      inPitStraightZ &&
      car.pos.z < pit.limiterZStart &&
      car.pos.x * pit.pitSide > halfTrack - 0.4
    ) {
      if (car.pitPhase !== 'exit') {
        car.pitPhase = 'entry';
      }
    } else if (car.pitPhase === 'exit') {
      if (!inPitStraightZ || car.pos.z > pit.exitZEnd - 2) {
        car.pitPhase = 'none';
      }
    } else {
      car.pitPhase = 'none';
    }

    const inPitSurface =
      inPitStraightZ &&
      car.pos.x * pit.pitSide > halfTrack - 0.5 &&
      car.pos.x * pit.pitSide < Math.abs(pit.outerWallX) + 0.5;

    const absLat = Math.abs(proj.lateralOffset);
    car.offTrack = !inPitSurface && absLat > halfTrack + 0.55;
    car.onCurb =
      !inPitSurface &&
      !car.offTrack &&
      absLat > halfTrack - 0.35 &&
      absLat < halfTrack + 1.65 &&
      car.speed > 9;

    // Merge Touch/Keyboard with HTML5 Gamepad API
    const gp = this.lastGamepadPoll;
    const brakeInput = THREE.MathUtils.clamp(Math.max(this.input.brake, gp.brake), 0, 1);

    let throttleInput: number;
    if (gp.connected && gp.throttlePressed) {
      throttleInput = THREE.MathUtils.clamp(
        gp.throttle * Math.max(0, 1 - brakeInput * 1.4),
        0,
        1
      );
    } else if (this.settings.autoThrottle) {
      throttleInput = Math.max(0, 1 - brakeInput * 1.4);
    } else {
      throttleInput = THREE.MathUtils.clamp(Math.max(this.input.throttle, gp.throttle), 0, 1);
    }

    const drsTriggered = this.input.drsPressed || gp.drsPressed;
    car.throttle = throttleInput;
    car.braking = brakeInput;

    car.slipstream = !inPitLaneCorridor && this.checkSlipstream(car, proj);

    // DRS logic (blocked inside pit lane & out-of-fuel limp mode)
    const limpMode = car.fuel <= 0.05;
    if (car.drsActive) {
      car.drsCharge = Math.max(0, car.drsCharge - dt * 0.28);
      if (
        car.drsCharge <= 0.01 ||
        brakeInput > 0.25 ||
        car.speed < 28 ||
        inPitLaneCorridor ||
        limpMode
      ) {
        car.drsActive = false;
      }
    } else {
      const baseChargeRate = proj.isDrsZone ? 0.24 : 0.12 + brakeInput * 0.16;
      const chargeRate = baseChargeRate * this.careerBonuses.drsChargeMult;
      car.drsCharge = Math.min(1, car.drsCharge + dt * chargeRate);
      const minToTrigger = proj.isDrsZone ? 0.15 : 0.35;
      if (
        !inPitLaneCorridor &&
        !limpMode &&
        drsTriggered &&
        car.drsCharge >= minToTrigger &&
        car.speed > 26 &&
        brakeInput < 0.2
      ) {
        car.drsActive = true;
        this.audio.playDrsChirp();
      }
    }

    // Dynamic Grass & Dirt Accumulation on Tire Treads (sticks off-track, cleans over 3-5s on asphalt)
    if (car.offTrack && !this.track.circuit.isStreetCircuit && car.speed > 4) {
      const accumRate = 0.34 + Math.min(0.42, car.speed * 0.011);
      car.tireDirt = Math.min(1, car.tireDirt + dt * accumRate);
    } else if (!car.offTrack && car.tireDirt > 0 && car.speed > 3) {
      // Gradually scrubs off back to clean black slick rubber over ~3.5-5s of rolling on tarmac
      const cleanRate = 0.14 + Math.min(0.16, car.speed * 0.0024);
      car.tireDirt = Math.max(0, car.tireDirt - dt * cleanRate);
    }

    // =========================================================================
    // REALISTIC 798 KG F1 MASS, PROGRESSIVE TORQUE, v² AERO DRAG & BRAKING
    // Calibrated: 0-100 ~2.6s, 0-200 ~4.8s, 0-300 ~8.5s, 318-336 km/h top speed,
    // and ~110-130m progressive braking distance from 300 km/h.
    // =========================================================================
    const isWetTrack = this.weatherConfig.wetness > 0.5;
    const compSpec = TIRE_COMPOUNDS[car.tireCompound];
    const compGrip = isWetTrack ? compSpec.wetGripMult : compSpec.gripMult;
    const wearFactor = 0.64 + 0.36 * Math.pow(car.tireWear / 100, 0.72);
    const dirtGripMult = 1.0 - car.tireDirt * 0.12;
    const totalTireGrip = compGrip * wearFactor * dirtGripMult * this.careerBonuses.gripMult;

    // Smooth pedal & powertrain inertia (no digital snap warp-speed)
    car.effectiveThrottle = THREE.MathUtils.damp(
      car.effectiveThrottle,
      throttleInput,
      throttleInput > car.effectiveThrottle ? 10.5 : 16.0,
      dt
    );
    car.effectiveBrake = THREE.MathUtils.damp(
      car.effectiveBrake,
      brakeInput,
      brakeInput > car.effectiveBrake ? 9.5 : 15.0,
      dt
    );

    const totalMassKg = CAR_BASE_MASS_KG + (car.fuel / 100) * 48; // 798 kg empty -> ~846 kg race fuel
    const wetSpeedMult = isWetTrack ? (compSpec.isWetTire ? 0.96 : 0.93) : 1.0;
    const wetBrakeMult = isWetTrack ? (compSpec.isWetTire ? 0.9 : 0.72) : 1.0;

    // Aerodynamic Downforce & Quadratic Drag (Drag = k * v^2)
    const aeroDownforceN = 1.68 * car.speed * car.speed * (car.drsActive ? 0.9 : 1.0);
    const drsDragMult = car.drsActive ? 0.875 : 1.0;
    const draftDragMult = car.slipstream ? 0.93 : 1.0;
    const kDrag = 1.16 * drsDragMult * draftDragMult * (isWetTrack ? 1.03 : 1.0);
    const dragForceN = kDrag * car.speed * car.speed;
    const rollResistN = car.offTrack ? 3800 + car.speed * 58 : 440;

    // Progressive F1 Power & Traction-Limited Torque Curve
    const sputterMult =
      limpMode ? 0.48 + 0.32 * Math.sin(this.elapsedTime * 18) : 1.0;
    const drsPowerBoost = car.drsActive ? 1.0 + 0.025 * this.careerBonuses.drsBoostMult : 1.0;
    const draftPowerBoost = car.slipstream ? 1.0 + 0.018 * this.careerBonuses.slipstreamMult : 1.0;
    const peakPowerW =
      890000 *
      wetSpeedMult *
      this.careerBonuses.topSpeedMult *
      Math.pow(this.careerBonuses.accelMult, 0.7) *
      drsPowerBoost *
      draftPowerBoost *
      sputterMult *
      (0.92 + 0.08 * wearFactor);

    // Standing-start traction & clutch progression (prevents warp launch from 0)
    const launchRamp = THREE.MathUtils.clamp(0.84 + (car.speed / 28) * 0.16, 0.84, 1.0);
    const tractionCapN =
      (totalMassKg * GRAVITY_MPS2 + aeroDownforceN) * 1.18 * totalTireGrip * launchRamp;
    const powerForceN = peakPowerW / Math.max(14.5, car.speed);
    const driveForceN = Math.min(tractionCapN, powerForceN) * car.effectiveThrottle;

    // Progressive Carbon-Ceramic Braking (~115-125m stopping distance from 300 km/h)
    const brakeForceN =
      (16200 + 1.12 * car.speed * car.speed) *
      wetBrakeMult *
      this.careerBonuses.brakeMult *
      car.effectiveBrake *
      (0.82 + 0.18 * totalTireGrip);

    const netLongAccel = (driveForceN - brakeForceN - dragForceN - rollResistN) / totalMassKg;
    car.speed += netLongAccel * dt;

    // Natural physical speed ceiling (off-track, pit limiter, out-of-fuel limp mode)
    if (inPitLimiterZone && car.speed > PIT_LIMITER_MPS) {
      car.speed = Math.max(PIT_LIMITER_MPS, car.speed - 32 * dt);
    } else if (limpMode && car.speed > LIMP_MODE_MPS) {
      car.speed = Math.max(LIMP_MODE_MPS, car.speed - 20 * dt);
    }
    const hardCapMps = inPitLimiterZone
      ? PIT_LIMITER_MPS
      : limpMode
        ? LIMP_MODE_MPS
        : car.offTrack
          ? 64.0 + this.careerBonuses.offTrackGripBonus * 32
          : 97.5 * this.careerBonuses.topSpeedMult; // ~351 km/h absolute safety cap (natural aero plateau 318-336 km/h)
    car.speed = Math.max(0, Math.min(hardCapMps, car.speed));

    // Planted, Heavy F1 Steering & Natural Rotational Inertia (zero high-speed twitchiness)
    const combinedSteer =
      gp.connected && Math.abs(gp.steer) > 0.005 ? gp.steer : this.input.steer;
    const clampedSteer = THREE.MathUtils.clamp(combinedSteer, -1, 1);
    // Progressive steering curve keeps center stable & precise at 300+ km/h
    const progressiveSteer =
      Math.sign(clampedSteer) * (0.68 * Math.abs(clampedSteer) + 0.32 * clampedSteer * clampedSteer);
    const targetSteer = -progressiveSteer;

    const speedNorm = Math.min(1, car.speed / 92);
    const steerDamp =
      THREE.MathUtils.lerp(9.6, 5.4, Math.pow(speedNorm, 0.85)) *
      this.careerBonuses.steerResponseMult;
    car.steerAngle = THREE.MathUtils.damp(car.steerAngle, targetSteer, steerDamp, dt);

    const offTrackFactor = Math.min(0.95, 0.82 + this.careerBonuses.offTrackGripBonus);
    // Forward weight transfer under light trail-braking aids nose turn-in; excessive lockup causes understeer
    const trailBrakeBonus =
      car.effectiveBrake > 0.08 && car.effectiveBrake < 0.72 ? 1.04 : 1.0;
    const lockupUndersteer =
      car.effectiveBrake > 0.82 && Math.abs(car.steerAngle) > 0.35 ? 0.88 : 1.0;
    const gripFactor =
      (car.offTrack ? offTrackFactor : 1.0) * totalTireGrip * trailBrakeBonus * lockupUndersteer;

    const maxYawRate =
      THREE.MathUtils.lerp(2.05, 0.74, Math.pow(speedNorm, 0.78)) * gripFactor;
    const lowSpeedRamp = Math.max(0.32, Math.min(1, car.speed / 8.5));
    const targetYawRate = car.steerAngle * maxYawRate * lowSpeedRamp;

    // Physical yaw momentum damping (planted 798 kg chassis)
    const yawInertiaDamp = THREE.MathUtils.lerp(11.0, 6.4, speedNorm);
    car.yawRate = THREE.MathUtils.damp(car.yawRate, targetYawRate, yawInertiaDamp, dt);
    car.yaw = normalizeAngle(car.yaw + car.yawRate * dt);

    // Realistic lateral slip-angle & cornering weight transfer
    const wetSlideAdd = isWetTrack ? (compSpec.isWetTire ? 0.14 : 0.56) : 0;
    const wearSlideMult = 1.0 + (1.0 - wearFactor) * 1.48 + wetSlideAdd;
    const targetLatVel =
      car.steerAngle *
      car.speed *
      (car.offTrack
        ? 0.13
        : 0.068 * wearSlideMult * this.careerBonuses.slideReductionMult);
    car.lateralVel = THREE.MathUtils.damp(car.lateralVel, targetLatVel, 6.2, dt);

    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const rx = -fz;
    const rz = fx;

    car.vel.set(
      fx * car.speed + rx * car.lateralVel,
      0,
      fz * car.speed + rz * car.lateralVel
    );
    car.pos.addScaledVector(car.vel, dt);

    // Tire slip & front brake-lockup detection (feeds granular tire squeal & smoke)
    const cornerSlip =
      Math.abs(car.steerAngle) * speedNorm * (car.offTrack ? 0.45 : 1.08 * wearSlideMult);
    const rawLockup =
      car.effectiveBrake > 0.72 && car.speed > 22
        ? ((car.effectiveBrake - 0.72) / 0.28) *
          (0.55 + Math.abs(car.steerAngle) * 0.65) *
          (1.25 - totalTireGrip * 0.35)
        : 0;
    car.brakeLockup = THREE.MathUtils.clamp(rawLockup, 0, 1);
    const brakeSlip = car.effectiveBrake * (car.speed > 24 ? 0.85 : 0.18) + car.brakeLockup * 0.35;
    car.tireSlip = THREE.MathUtils.clamp(Math.max(cornerSlip, brakeSlip), 0, 1);

    // Incandescent carbon-ceramic brake disc thermal state
    if (car.effectiveBrake > 0.15 && car.speed > 16) {
      car.brakeHeat = Math.min(
        1,
        car.brakeHeat + dt * car.effectiveBrake * (0.9 + speedNorm * 1.8)
      );
    } else {
      car.brakeHeat = Math.max(0, car.brakeHeat - dt * (0.24 + speedNorm * 0.65));
    }

    // Chassis roll & longitudinal weight-transfer pitch
    car.bodyRoll = THREE.MathUtils.damp(
      car.bodyRoll,
      car.yawRate * speedNorm * 0.058,
      8.5,
      dt
    );
    const targetPitch =
      (car.effectiveBrake * 0.048 - car.effectiveThrottle * 0.016) * Math.min(1, car.speed / 18);
    car.bodyPitch = THREE.MathUtils.damp(car.bodyPitch, targetPitch, 8.5, dt);

    // Enforce FIA concrete / Monaco Armco / Pit Lane wall bounds cleanly
    const postProj = this.track.projectPoint(car.pos, car.sampleIndex);
    car.sampleIndex = postProj.sampleIndex;

    const wallOffset = this.track.circuit.isStreetCircuit
      ? halfTrack + 1.65
      : halfTrack + 4.35;
    const baseWallLat = wallOffset - 1.05;

    const postInPitStraight =
      Math.abs(car.pos.x) < 38 &&
      car.pos.z >= pit.entryZStart &&
      car.pos.z <= pit.exitZEnd;

    if (postInPitStraight) {
      const sideX = car.pos.x * pit.pitSide; // positive = toward pit lane
      const outerLimit = Math.abs(pit.outerWallX) - 1.15;
      const nonPitLimit = baseWallLat;
      const pitWallAbs = Math.abs(pit.pitWallX);

      // 1. Non-pit side wall
      if (sideX < -nonPitLimit) {
        car.pos.x = -pit.pitSide * nonPitLimit;
        this.applyWallGlide(car, 0, dt);
      }
      // 2. Pit garage outer wall
      if (sideX > outerLimit) {
        car.pos.x = pit.pitSide * outerLimit;
        this.applyWallGlide(car, 0, dt);
      }
      // 3. Pit divider wall along limiter zone (z = -58..+68)
      if (car.pos.z >= pit.limiterZStart + 2 && car.pos.z <= pit.limiterZEnd - 2) {
        const wasInPit = inPitLaneCorridor;
        if (wasInPit && sideX < pitWallAbs + 1.15) {
          car.pos.x = pit.pitSide * (pitWallAbs + 1.15);
          this.applyWallGlide(car, 0, dt);
        } else if (!wasInPit && sideX > pitWallAbs - 1.15) {
          car.pos.x = pit.pitSide * (pitWallAbs - 1.15);
          this.applyWallGlide(car, 0, dt);
        }
      }
    } else if (Math.abs(postProj.lateralOffset) > baseWallLat) {
      const sign = Math.sign(postProj.lateralOffset);
      const excess = Math.abs(postProj.lateralOffset) - baseWallLat;
      car.pos.x -= postProj.right.x * sign * (excess + 0.05);
      car.pos.z -= postProj.right.z * sign * (excess + 0.05);
      const trackYaw = Math.atan2(postProj.tangent.x, postProj.tangent.z);
      this.applyWallGlide(car, trackYaw, dt);
    }

    // Track 3D road elevation smoothly (flat y=0 in pit lane, full hillside elevation on track)
    const targetY = postInPitStraight ? 0 : postProj.point.y;
    car.pos.y = THREE.MathUtils.damp(car.pos.y, targetY, 24, dt);

    // Drain fuel & tires
    this.drainResources(car, dt);

    // Update lap progression
    this.updateLapProgress(car, postProj);
  }

  private applyWallGlide(car: CarState, trackYaw: number, dt: number) {
    if (car.speed > 14) {
      car.speed = Math.max(14, car.speed * Math.max(0.88, 1 - 1.6 * dt));
    }
    const diff = normalizeAngle(trackYaw - car.yaw);
    car.yaw = normalizeAngle(car.yaw + diff * Math.min(1, dt * 8.5));
  }

  private stepAiCar(car: CarState, dt: number) {
    const pit = this.track.pitLane;

    // AI Pit Stop Execution
    if (car.pitPhase === 'box') {
      car.speed = THREE.MathUtils.damp(car.speed, 0, 10, dt);
      car.pos.x = THREE.MathUtils.damp(car.pos.x, pit.pitCenterX, 8, dt);
      car.pos.z = THREE.MathUtils.damp(car.pos.z, car.aiBoxZ, 8, dt);
      car.pos.y = 0;
      car.yaw = normalizeAngle(car.yaw + normalizeAngle(0 - car.yaw) * Math.min(1, dt * 10));
      car.vel.set(0, 0, 0);
      car.braking = 1;
      car.throttle = 0;
      car.drsActive = false;
      car.pitStopTimer += dt;

      if (car.pitStopTimer >= car.pitStopDuration) {
        car.fuel = 100;
        car.tireWear = 100;
        const isWetRace = this.weatherConfig.wetness > 0.5;
        const nextComp: TireCompound = isWetRace
          ? Math.random() > 0.45
            ? 'inter'
            : 'wet'
          : this.settings.totalLaps - car.lap <= 3
            ? 'soft'
            : 'medium';
        car.tireCompound = nextComp;
        car.rig.setTireCompound(nextComp);
        car.aiWantsPit = false;
        car.pitPhase = 'exit';
        car.pitStopTimer = 0;
        car.speed = 15;
      }
      return;
    }

    const proj = this.track.projectPoint(car.pos, car.sampleIndex);
    car.sampleIndex = proj.sampleIndex;
    car.aiSkillTimer += dt;

    // Decide if AI should pit on 5+ lap races
    if (
      !car.isPlayer &&
      this.settings.totalLaps >= 5 &&
      car.lap < this.settings.totalLaps &&
      car.pitPhase === 'none' &&
      (car.fuel < 26 || car.tireWear < 28)
    ) {
      car.aiWantsPit = true;
    }

    // Check if AI is actively pitting through the pit corridor
    const aiApproachingPit =
      car.aiWantsPit &&
      (proj.t > 0.88 ||
        (Math.abs(car.pos.x) < 38 && car.pos.z >= pit.entryZStart - 25 && car.pos.z <= pit.limiterZEnd));

    if (aiApproachingPit || car.pitPhase === 'lane' || car.pitPhase === 'exit') {
      let targetX = pit.pitCenterX;
      let targetZ = car.pos.z + 24;
      let targetSpeed = PIT_LIMITER_MPS;

      if (car.pitPhase === 'exit') {
        if (car.pos.z < pit.limiterZEnd) {
          targetX = pit.pitCenterX;
          targetZ = car.pos.z + 22;
          targetSpeed = PIT_LIMITER_MPS;
        } else if (car.pos.z < pit.exitZEnd) {
          targetX = pit.pitSide * 3.2;
          targetZ = pit.exitZEnd + 25;
          targetSpeed = 52;
        } else {
          car.pitPhase = 'none';
        }
      } else {
        if (car.pos.z < pit.limiterZStart) {
          car.pitPhase = 'entry';
          targetX = pit.pitCenterX;
          targetZ = Math.max(pit.limiterZStart + 10, car.pos.z + 26);
          targetSpeed = 32;
        } else {
          car.pitPhase = 'lane';
          targetX = pit.pitCenterX;
          targetZ = car.aiBoxZ + 4;
          targetSpeed = PIT_LIMITER_MPS;

          if (Math.abs(car.pos.z - car.aiBoxZ) < 4.5) {
            car.pitPhase = 'box';
            car.pitStopTimer = 0;
            car.pitStopDuration = 2.9;
            return;
          }
        }
      }

      if (car.pitPhase !== 'none') {
        const desiredYaw = Math.atan2(targetX - car.pos.x, targetZ - car.pos.z);
        const yawErr = normalizeAngle(desiredYaw - car.yaw);
        car.steerAngle = THREE.MathUtils.clamp(yawErr * 2.2, -1, 1);
        car.yaw = normalizeAngle(car.yaw + THREE.MathUtils.clamp(yawErr, -2.8 * dt, 2.8 * dt));
        car.speed = THREE.MathUtils.damp(car.speed, targetSpeed, 3.8, dt);
        car.throttle = car.speed < targetSpeed ? 0.65 : 0.1;
        car.braking = car.speed > targetSpeed + 2 ? 0.7 : 0;
        car.drsActive = false;
        car.slipstream = false;
        car.offTrack = false;
        car.onCurb = false;

        const fx = Math.sin(car.yaw);
        const fz = Math.cos(car.yaw);
        car.vel.set(fx * car.speed, 0, fz * car.speed);
        car.pos.addScaledVector(car.vel, dt);
        car.pos.y = THREE.MathUtils.damp(car.pos.y, 0, 18, dt);

        const postProj = this.track.projectPoint(car.pos, car.sampleIndex);
        car.sampleIndex = postProj.sampleIndex;
        this.updateLapProgress(car, postProj);
        return;
      }
    }

    // Normal AI Racing Physics
    const lookShort = this.track.getSampleAtDistance(proj.distanceAlong + 16 + car.speed * 0.24);
    const lookMed = this.track.getSampleAtDistance(proj.distanceAlong + 48);
    const lookFar = this.track.getSampleAtDistance(proj.distanceAlong + 92);

    const maxCurv = Math.max(
      Math.abs(proj.curvature),
      Math.abs(lookShort.curvature),
      Math.abs(lookMed.curvature) * 0.9,
      Math.abs(lookFar.curvature) * 0.72
    );

    const cornerSpeedLimit = THREE.MathUtils.clamp(1.06 / (maxCurv + 0.0088), 26, 91);

    let rubberBand = 1.0;
    if (!car.isPlayer && this.phase === 'racing') {
      const progressDiff = car.totalProgress - this.playerCar.totalProgress;
      if (progressDiff > 0.12) rubberBand = 0.945;
      else if (progressDiff < -0.14) rubberBand = 1.04;
    }

    car.slipstream = this.checkSlipstream(car, proj);
    car.drsActive =
      proj.isDrsZone &&
      maxCurv < 0.0035 &&
      car.speed > 55 &&
      Math.sin(car.aiSkillTimer * 0.7) > -0.2;

    const aiWearFactor = 0.85 + 0.15 * (car.tireWear / 100);
    const aiWetPace = this.weatherConfig.wetness > 0.5 ? 0.91 : 1.0;
    const topSpeed =
      89.2 *
      aiWetPace *
      car.aiBaseSpeedFactor *
      rubberBand *
      aiWearFactor *
      (car.drsActive ? 1.045 : 1.0) *
      (car.slipstream ? 1.028 : 1.0);

    const targetSpeed = Math.min(
      topSpeed,
      cornerSpeedLimit * aiWetPace * (0.92 + car.aiBaseSpeedFactor * 0.08) * aiWearFactor
    );

    const maxLane = Math.max(3.6, this.track.trackWidth * 0.5 - 2.1);
    let desiredLane = car.aiLanePref + Math.sin(car.aiSkillTimer * 0.45) * 1.0;
    desiredLane += THREE.MathUtils.clamp(-lookMed.curvature * 260, -maxLane * 0.75, maxLane * 0.75);

    for (const other of this.cars) {
      if (other === car || other.pitPhase === 'box') continue;
      const dx = other.pos.x - car.pos.x;
      const dz = other.pos.z - car.pos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 18 * 18) {
        const fwdDot = dx * proj.tangent.x + dz * proj.tangent.z;
        const latDot = dx * proj.right.x + dz * proj.right.z;
        if (fwdDot > 0.5 && fwdDot < 17 && Math.abs(latDot) < 2.8) {
          desiredLane += latDot >= 0 ? -3.0 : 3.0;
        }
      }
    }
    desiredLane = THREE.MathUtils.clamp(desiredLane, -maxLane, maxLane);
    car.aiCurrentLane = THREE.MathUtils.damp(car.aiCurrentLane, desiredLane, 2.8, dt);

    _v1.set(
      lookShort.point.x + lookShort.right.x * car.aiCurrentLane,
      lookShort.point.y,
      lookShort.point.z + lookShort.right.z * car.aiCurrentLane
    );

    const toTargetX = _v1.x - car.pos.x;
    const toTargetZ = _v1.z - car.pos.z;
    const desiredYaw = Math.atan2(toTargetX, toTargetZ);
    const yawErr = normalizeAngle(desiredYaw - car.yaw);

    car.steerAngle = THREE.MathUtils.clamp(yawErr * 2.0, -1, 1);
    car.yaw = normalizeAngle(car.yaw + THREE.MathUtils.clamp(yawErr, -2.3 * dt, 2.3 * dt));

    if (car.speed < targetSpeed) {
      // Match realistic 798 kg F1 acceleration curve (~10-13 m/s² mid, tapering via v² drag)
      const speedNormAi = Math.min(1, car.speed / 92);
      const accel =
        THREE.MathUtils.lerp(11.4, 3.2, Math.pow(speedNormAi, 1.35)) * car.aiBaseSpeedFactor;
      car.speed = Math.min(targetSpeed, car.speed + accel * dt);
      car.throttle = 1;
      car.braking = 0;
    } else {
      const decel = Math.min(28, (car.speed - targetSpeed) * 2.2 + 7.5);
      car.speed = Math.max(targetSpeed, car.speed - decel * dt);
      car.throttle = 0;
      car.braking = car.speed - targetSpeed > 5 ? 0.85 : 0.25;
    }

    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    car.vel.set(fx * car.speed, 0, fz * car.speed);
    car.pos.addScaledVector(car.vel, dt);

    const aiSpeedNorm = Math.min(1, car.speed / 95);
    if (car.braking > 0.2 && car.speed > 18) {
      car.brakeHeat = Math.min(1, car.brakeHeat + dt * car.braking * (0.8 + aiSpeedNorm * 1.6));
    } else {
      car.brakeHeat = Math.max(0, car.brakeHeat - dt * (0.28 + aiSpeedNorm * 0.65));
    }

    car.bodyRoll = THREE.MathUtils.damp(car.bodyRoll, -car.steerAngle * 0.045, 9, dt);
    car.bodyPitch = THREE.MathUtils.damp(car.bodyPitch, car.braking * 0.035, 9, dt);
    car.offTrack = Math.abs(proj.lateralOffset) > this.track.trackWidth * 0.5 + 0.55;
    car.onCurb = false;
    car.tireSlip = Math.min(1, Math.abs(car.steerAngle) * (car.speed / 85));

    const postProj = this.track.projectPoint(car.pos, car.sampleIndex);
    car.sampleIndex = postProj.sampleIndex;
    car.pos.y = THREE.MathUtils.damp(car.pos.y, postProj.point.y, 24, dt);

    this.drainResources(car, dt);
    this.updateLapProgress(car, postProj);
  }

  private checkSlipstream(car: CarState, proj: TrackProjection): boolean {
    if (car.speed < 36) return false;
    for (const other of this.cars) {
      if (other === car || other.pitPhase !== 'none') continue;
      const dx = other.pos.x - car.pos.x;
      const dz = other.pos.z - car.pos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 38 * 38 || distSq < 4.5 * 4.5) continue;
      const fwd = dx * proj.tangent.x + dz * proj.tangent.z;
      const lat = Math.abs(dx * proj.right.x + dz * proj.right.z);
      if (fwd > 4.5 && fwd < 36 && lat < 2.65) {
        return true;
      }
    }
    return false;
  }

  private resolveCarCollisions() {
    const minWidth = 2.25;
    const minLen = 4.9;
    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (a.pitPhase === 'box') continue;
      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (b.pitPhase === 'box') continue;
        // Don't collide cars on different sides of the pit wall
        if ((a.pitPhase === 'lane') !== (b.pitPhase === 'lane')) continue;

        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > minLen * minLen || distSq < 0.0001) continue;

        const fx = Math.sin(a.yaw);
        const fz = Math.cos(a.yaw);
        const rx = -fz;
        const rz = fx;

        const localFwd = dx * fx + dz * fz;
        const localLat = dx * rx + dz * rz;

        if (Math.abs(localFwd) < minLen && Math.abs(localLat) < minWidth) {
          const overlapLat = minWidth - Math.abs(localLat);
          const overlapFwd = minLen - Math.abs(localFwd);

          if (overlapLat < overlapFwd) {
            const sign = localLat >= 0 ? 1 : -1;
            const push = overlapLat * 0.52;
            a.pos.x -= rx * sign * push;
            a.pos.z -= rz * sign * push;
            b.pos.x += rx * sign * push;
            b.pos.z += rz * sign * push;
          } else {
            const sign = localFwd >= 0 ? 1 : -1;
            const push = overlapFwd * 0.52;
            a.pos.x -= fx * sign * push;
            a.pos.z -= fz * sign * push;
            b.pos.x += fx * sign * push;
            b.pos.z += fz * sign * push;

            const avg = (a.speed + b.speed) * 0.5;
            a.speed = THREE.MathUtils.lerp(a.speed, avg * 0.96, 0.45);
            b.speed = THREE.MathUtils.lerp(b.speed, avg * 1.01, 0.45);
          }

          _v2.set(
            (a.pos.x + b.pos.x) * 0.5,
            (a.pos.y + b.pos.y) * 0.5 + 0.35,
            (a.pos.z + b.pos.z) * 0.5
          );
          this.particles.emitSparks(_v2, a.vel, 4);
        }
      }
    }
  }

  private recordPlayerSector(sectorIdx: 0 | 1 | 2) {
    const duration = this.raceTimeMs - this.sectorStartMs;
    this.sectorStartMs = this.raceTimeMs;
    if (duration < 2500) return;

    this.sectorTimesMs[sectorIdx] = duration;
    const prevBest = this.bestSectorTimesMs[sectorIdx];
    if (prevBest === null || duration < prevBest) {
      this.bestSectorTimesMs[sectorIdx] = duration;
      this.sectorStatus[sectorIdx] = prevBest === null ? 'green' : 'purple';
    } else if (duration < prevBest * 1.015) {
      this.sectorStatus[sectorIdx] = 'green';
    } else {
      this.sectorStatus[sectorIdx] = 'yellow';
    }
  }

  private updateLapProgress(car: CarState, proj: TrackProjection) {
    const t = proj.t;
    const totalLaps = this.settings.totalLaps;

    // Live Sector 1 / 2 / 3 tracking for Player broadcast timing HUD
    if (car.isPlayer && this.phase === 'racing' && car.totalProgress >= 0) {
      if (car.lastT < 0.333 && t >= 0.333 && t < 0.6) {
        this.recordPlayerSector(0);
        this.currentSector = 2;
      } else if (car.lastT < 0.666 && t >= 0.666 && t < 0.92) {
        this.recordPlayerSector(1);
        this.currentSector = 3;
      }
    }

    if (car.lastT > 0.82 && t < 0.18) {
      if (car.totalProgress < 0) {
        car.lap = 1;
        if (car.isPlayer) {
          this.currentLapStartMs = this.raceTimeMs;
          this.sectorStartMs = this.raceTimeMs;
          this.currentSector = 1;
        }
      } else {
        if (car.isPlayer && this.phase === 'racing') {
          this.recordPlayerSector(2);
          const lapDuration = this.raceTimeMs - this.currentLapStartMs;
          if (lapDuration > 8000 && (this.bestLapMs === null || lapDuration < this.bestLapMs)) {
            this.bestLapMs = lapDuration;
          }
          this.currentLapStartMs = this.raceTimeMs;
          this.currentSector = 1;
        }
        car.lap += 1;
        if (car.lap > totalLaps && car.finishTime === null) {
          car.finishTime = this.raceTimeMs;
          if (car.isPlayer && this.phase === 'racing') {
            this.phase = 'finished';
            this.audio.silence();
            this.emitTelemetry();
          }
        }
      }
    } else if (car.lastT < 0.15 && t > 0.85 && car.totalProgress > 0.2) {
      car.lap = Math.max(1, car.lap - 1);
    }

    car.lastT = t;
    if (car.totalProgress < 0 && t > 0.5) {
      car.totalProgress = t - 1.0;
    } else {
      car.totalProgress = car.lap - 1 + t;
    }
  }

  private syncCarVisuals(car: CarState, dt: number) {
    const rig = car.rig;
    rig.root.position.copy(car.pos);
    rig.root.rotation.y = car.yaw;

    rig.bodyTiltGroup.rotation.z = car.bodyRoll;
    rig.bodyTiltGroup.rotation.x = car.bodyPitch;
    const rumbleBounce = car.offTrack && car.speed > 5
      ? Math.sin(this.elapsedTime * 55) * 0.025
      : car.onCurb
        ? Math.sin(this.elapsedTime * 72) * 0.018
        : 0;
    if (car.pitPhase !== 'box') {
      rig.bodyTiltGroup.position.y = rumbleBounce;
    }

    const visualSteer = car.steerAngle * 0.42;
    rig.frontLeftSteer.rotation.y = visualSteer;
    rig.frontRightSteer.rotation.y = visualSteer;
    rig.setSteeringAnimation(
      car.steerAngle,
      car.isPlayer ? this.shiftDir : 0,
      car.isPlayer ? this.shiftPulse : 0
    );
    if (car.isPlayer) {
      rig.setDriverHelmetVisible(
        this.phase === 'menu' ||
          this.cameraMode !== 'tcam' ||
          (this.gridSweepActive && this.gridSweepTimer < this.gridSweepDuration * 0.72)
      );
    }

    car.wheelSpin += (car.speed / 0.365) * dt;
    for (const w of rig.wheelMeshes) {
      w.rotation.x = car.wheelSpin;
    }

    const targetDrs = car.drsActive ? 1 : 0;
    car.drsOpenAmount = THREE.MathUtils.damp(car.drsOpenAmount, targetDrs, 14, dt);
    rig.drsFlapPivot.rotation.x = -car.drsOpenAmount * 0.42;

    const isHeavyRain = this.weatherConfig.rainIntensity > 0.2;
    const rainPhaseOffset = car.isPlayer ? 0 : (car.aiBaseSpeedFactor * 19) % 6.28;
    const rainPulse = isHeavyRain
      ? Math.sin(this.elapsedTime * 34 + rainPhaseOffset) > -0.15
        ? 5.8
        : 0.35
      : Math.sin(this.elapsedTime * 22 + rainPhaseOffset) > 0.25
        ? 2.4
        : 0.9;
    rig.brakeLightMat.emissiveIntensity =
      car.braking > 0.2 ? 6.8 : isHeavyRain || car.speed > 20 ? rainPulse : 1.5;

    // Incandescent hot carbon brake discs & shimmering exhaust heat haze
    rig.setBrakeHeat(car.brakeHeat);
    const exhaustBase =
      car.speed < 10
        ? 0.78
        : Math.max(0.18, car.throttle * 0.95);
    const rainCool = 1 - this.weatherConfig.rainIntensity * 0.55;
    rig.setExhaustHeat(exhaustBase * rainCool, this.elapsedTime);
  }

  private computeNearestRivalDoppler(player: CarState): RivalDopplerInput | null {
    let bestDistSq = 28 * 28;
    let nearest: CarState | null = null;
    for (const c of this.cars) {
      if (c.isPlayer || c.pitPhase === 'box') continue;
      const dx = c.pos.x - player.pos.x;
      const dz = c.pos.z - player.pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        nearest = c;
      }
    }
    if (!nearest) return null;

    const dist = Math.sqrt(bestDistSq);
    const invDist = dist > 0.001 ? 1 / dist : 0;
    const dirX = (nearest.pos.x - player.pos.x) * invDist;
    const dirZ = (nearest.pos.z - player.pos.z) * invDist;
    // Relative velocity of rival toward player (positive = closing/approaching, negative = receding)
    const relVx = player.vel.x - nearest.vel.x;
    const relVz = player.vel.z - nearest.vel.z;
    const closingSpeedMps = relVx * dirX + relVz * dirZ;
    const proximity = Math.max(0, 1 - dist / 28);

    // Stereo lateral pan (-1 = rival on player's left, +1 = rival on player's right)
    const rx = -Math.cos(player.yaw);
    const rz = Math.sin(player.yaw);
    const latDist = (nearest.pos.x - player.pos.x) * rx + (nearest.pos.z - player.pos.z) * rz;
    const lateralPan = THREE.MathUtils.clamp(latDist / 7.5, -0.92, 0.92);

    return {
      proximity,
      closingSpeedMps,
      rivalSpeedKmh: nearest.speed * 3.6,
      lateralPan,
    };
  }

  private emitRaceParticles(dt: number) {
    this.sparkAccum += dt;
    this.smokeAccum += dt;
    this.dustAccum += dt;
    this.sprayAccum += dt;
    this.slipstreamAccum += dt;
    this.heatHazeAccum += dt;

    const density = this.activeTierSpec.particleDensity;
    const sparkInterval = 0.032 / Math.max(0.4, density);
    const smokeInterval = 0.028 / Math.max(0.4, density);
    const dustInterval = 0.03 / Math.max(0.4, density);
    const sprayInterval = 0.038 / Math.max(0.55, Math.min(1.15, density));
    const isWetTrack = this.weatherConfig.wetness > 0.5;
    const maxCarDistSq = this.activeTier === 'low' ? 46 * 46 : 86 * 86;

    for (const car of this.cars) {
      if (!car.isPlayer && car.pos.distanceToSquared(this.playerCar.pos) > maxCarDistSq) {
        continue;
      }

      const fx = Math.sin(car.yaw);
      const fz = Math.cos(car.yaw);
      const rx = -fz;
      const rz = fx;
      const speedKmh = car.speed * 3.6;

      // 1. Titanium underbody sparks at high speeds (>245 km/h) or riding curbs
      if ((speedKmh > 245 || (car.onCurb && speedKmh > 130)) && this.sparkAccum > sparkInterval) {
        const sparkChance = (car.onCurb ? 0.6 : (speedKmh - 240) / 140) * Math.min(1.4, density);
        if (Math.random() < sparkChance * (car.isPlayer ? 0.95 : 0.45)) {
          _v1.set(car.pos.x - fx * 1.85, car.pos.y + 0.07, car.pos.z - fz * 1.85);
          const sparkCount = Math.max(1, Math.round((car.isPlayer ? 3 : 2) * density));
          this.particles.emitSparks(_v1, car.vel, sparkCount);
        }
      }

      // 2. Subtle Translucent Water Spray strictly from behind rear diffuser & rear tires
      if (isWetTrack && car.speed > 14 && this.sprayAccum > sprayInterval) {
        const intensity = THREE.MathUtils.clamp((car.speed - 12) / 76, 0.22, 0.95);
        // Central diffuser fine mist plume
        _v1.set(car.pos.x - fx * 2.52, car.pos.y + 0.2, car.pos.z - fz * 2.52);
        this.particles.emitWaterSpray(_v1, car.vel, intensity * 0.9);
        // Left & right rear tire spray trails (strictly behind rear contact patches)
        for (const side of [-1, 1]) {
          _v1.set(
            car.pos.x - fx * 2.12 + rx * side * 0.86,
            car.pos.y + 0.12,
            car.pos.z - fz * 2.12 + rz * side * 0.86
          );
          this.particles.emitWaterSpray(_v1, car.vel, intensity * 0.78);
        }
      }

      // 3. Dry tire smoke under heavy braking, worn tires, or hard cornering (suppressed when soaked)
      if (
        !isWetTrack &&
        !car.offTrack &&
        car.tireSlip > 0.42 &&
        car.speed > 18 &&
        this.smokeAccum > smokeInterval
      ) {
        const sides = this.activeTier === 'low' ? [1] : [-1, 1];
        for (const side of sides) {
          _v1.set(
            car.pos.x - fx * 1.48 + rx * side * 0.94,
            car.pos.y + 0.06,
            car.pos.z - fz * 1.48 + rz * side * 0.94
          );
          this.particles.emitSmoke(_v1, car.vel, car.tireSlip);
        }
      }

      // 4. Green grass blades & dusty dirt kicks when off-track (non-street circuits)
      if (
        car.offTrack &&
        !this.track.circuit.isStreetCircuit &&
        car.speed > 6 &&
        this.dustAccum > dustInterval
      ) {
        const sides = this.activeTier === 'low' ? [1] : [-1, 1];
        for (const side of sides) {
          _v1.set(
            car.pos.x - fx * 1.55 + rx * side * 0.95,
            car.pos.y + 0.08,
            car.pos.z - fz * 1.55 + rz * side * 0.95
          );
          this.particles.emitGrassDirt(_v1, car.vel, Math.min(1, car.speed / 45));
          if (!isWetTrack) {
            this.particles.emitDust(_v1, car.vel, Math.min(0.85, car.speed / 50));
          }
        }
      }

      // 5. Slipstream visible airflow streaks when drafting behind an opponent
      if (
        this.activeTier !== 'low' &&
        car.isPlayer &&
        car.slipstream &&
        car.speed > 40 &&
        this.slipstreamAccum > 0.024
      ) {
        for (const side of [-1, 1]) {
          _v1.set(
            car.pos.x + fx * (3.5 + Math.random() * 6.5) + rx * side * (0.65 + Math.random() * 0.9),
            car.pos.y + 0.55 + Math.random() * 0.75,
            car.pos.z + fz * (3.5 + Math.random() * 6.5) + rz * side * (0.65 + Math.random() * 0.9)
          );
          this.particles.emitSlipstreamStreak(_v1, car.vel, fx, fz);
        }
      }

      // 6. High/Ultra Tier: Exhaust heat-haze shimmer particles behind rear diffuser
      if (
        this.activeTierSpec.heatHaze &&
        !isWetTrack &&
        car.throttle > 0.65 &&
        car.speed > 12 &&
        this.heatHazeAccum > 0.036
      ) {
        _v1.set(car.pos.x - fx * 2.45, car.pos.y + 0.34, car.pos.z - fz * 2.45);
        this.particles.emitHeatHaze(_v1, car.vel, car.throttle);
      }
    }

    if (this.sparkAccum > sparkInterval) this.sparkAccum = 0;
    if (this.smokeAccum > smokeInterval) this.smokeAccum = 0;
    if (this.dustAccum > dustInterval) this.dustAccum = 0;
    if (this.sprayAccum > sprayInterval) this.sprayAccum = 0;
    if (this.slipstreamAccum > 0.024) this.slipstreamAccum = 0;
    if (this.heatHazeAccum > 0.036) this.heatHazeAccum = 0;
  }

  private updateCamera(dt: number) {
    const p = this.playerCar;
    const speedKmh = p.speed * 3.6;

    // Dynamic Camera Suspension Physics (damped longitudinal micro-pitch + curb/road heave)
    const longAccel = THREE.MathUtils.clamp(
      (p.speed - this.prevPlayerSpeed) / Math.max(0.004, dt),
      -48,
      36
    );
    this.prevPlayerSpeed = p.speed;

    const targetPitchOff = THREE.MathUtils.clamp(-longAccel * 0.0068, -0.26, 0.32);
    const pitchForce = (targetPitchOff - this.camPitchOffset) * 72 - this.camPitchVel * 13.5;
    this.camPitchVel += pitchForce * dt;
    this.camPitchOffset += this.camPitchVel * dt;

    const curbImpulse = p.onCurb
      ? Math.sin(this.elapsedTime * 76) * 0.032 + Math.cos(this.elapsedTime * 112) * 0.014
      : p.offTrack && p.speed > 8
        ? Math.sin(this.elapsedTime * 58) * 0.026
        : 0;
    const heaveForce = (curbImpulse - this.camHeaveOffset) * 120 - this.camHeaveVel * 16;
    this.camHeaveVel += heaveForce * dt;
    this.camHeaveOffset += this.camHeaveVel * dt;

    if (this.phase === 'menu') {
      // Clean 3/4 Pit-Garage Studio Hero Camera — supports smooth horizontal touch/mouse drag orbit
      const isLandscape = this.camera.aspect >= 1.0;
      if (!this.showroomDragging) {
        if (Math.abs(this.showroomOrbitVel) > 0.002) {
          this.showroomOrbitAngle += this.showroomOrbitVel * dt;
          this.showroomOrbitVel *= Math.exp(-5.5 * dt);
        } else {
          this.showroomOrbitVel = 0;
        }
        if (this.showroomManualHold > 0) {
          this.showroomManualHold = Math.max(0, this.showroomManualHold - dt);
        } else {
          this.showroomOrbitAngle += dt * 0.1;
        }
      }

      const angle = this.showroomOrbitAngle;
      const radius = isLandscape ? 5.85 : 6.95;
      _camTargetPos.set(
        p.pos.x + Math.sin(angle) * radius,
        p.pos.y + (isLandscape ? 1.48 : 1.78) + Math.sin(this.elapsedTime * 0.35) * 0.08,
        p.pos.z + Math.cos(angle) * radius
      );
      // Frame the F1 car cleanly right in the unobstructed center of the viewport
      _camTargetLook.set(p.pos.x, p.pos.y + (isLandscape ? 0.32 : 0.26), p.pos.z);
      const lerpRate = this.showroomDragging ? 14.0 : 5.2;
      this.camPos.lerp(_camTargetPos, 1 - Math.exp(-lerpRate * dt));
      this.camLook.lerp(_camTargetLook, 1 - Math.exp(-6.0 * dt));
      this.camFov = THREE.MathUtils.damp(this.camFov, isLandscape ? 40 : 45, 4.5, dt);
      this.camRoll = THREE.MathUtils.damp(this.camRoll, 0, 5, dt);
    } else {
      let targetFov: number;
      if (this.cameraMode === 'chase') {
        // Elevated 3rd-Person Chase Camera (~2.06m high, ~-14.8 deg downward pitch, expansive 72-76 deg FOV)
        const fx = Math.sin(p.yaw);
        const fz = Math.cos(p.yaw);
        const rx = -fz;
        const rz = fx;
        const speedNorm = Math.min(1, p.speed / 92);

        const highSpeedJitter =
          speedKmh > 265 ? ((speedKmh - 265) / 80) * Math.sin(this.elapsedTime * 58) * 0.005 : 0;

        const distBehind =
          5.75 + speedNorm * 0.65 + (p.drsActive ? 0.3 : 0) - this.camPitchOffset * 0.45;
        const height =
          p.pos.y + 2.06 + speedNorm * 0.08 + highSpeedJitter + this.camHeaveOffset * 0.9;
        const lateralSwing = -p.steerAngle * (0.48 + speedNorm * 0.16);

        _camTargetPos.set(
          p.pos.x - fx * distBehind + rx * lateralSwing,
          height,
          p.pos.z - fz * distBehind + rz * lateralSwing
        );
        const chaseLookDist = 18.0;
        const chaseDrop = chaseLookDist * Math.tan(THREE.MathUtils.degToRad(14.8));
        _camTargetLook.set(
          _camTargetPos.x + fx * chaseLookDist + rx * (p.steerAngle * 0.9),
          _camTargetPos.y - chaseDrop - this.camPitchOffset * 0.95,
          _camTargetPos.z + fz * chaseLookDist + rz * (p.steerAngle * 0.9)
        );

        const isLandscape = this.camera.aspect >= 1.0;
        const baseChaseFov = isLandscape ? 72 : 76 + (1 - this.camera.aspect) * 10;
        targetFov = baseChaseFov + speedNorm * 3.0 + (p.drsActive ? 1.0 : 0);
        this.camRoll = THREE.MathUtils.damp(
          this.camRoll,
          -p.steerAngle * speedNorm * 0.036,
          7.5,
          dt
        );
      } else {
        // Elevated F1 Roll-Hoop T-Cam (~1.36m high, pulled back behind airbox, -12.8 deg pitch, 72-76 deg FOV)
        const fx = Math.sin(p.yaw);
        const fz = Math.cos(p.yaw);
        const rx = -fz;
        const rz = fx;
        const speedNorm = Math.min(1, p.speed / 92);

        const aeroHighSpeedVib =
          speedKmh > 265
            ? ((speedKmh - 265) / 80) *
              (Math.sin(this.elapsedTime * 74) * 0.0038 + Math.cos(this.elapsedTime * 118) * 0.002)
            : 0;
        const vibY =
          (p.speed > 14 ? Math.sin(this.elapsedTime * 44) * 0.0018 * speedNorm : 0) +
          aeroHighSpeedVib +
          this.camHeaveOffset * 0.8;
        const vibX =
          (speedKmh > 265 ? Math.cos(this.elapsedTime * 82) * 0.0022 * ((speedKmh - 265) / 80) : 0) +
          (p.onCurb ? Math.cos(this.elapsedTime * 62) * 0.008 : 0);

        const gForceLeanX = -p.steerAngle * speedNorm * 0.055 + vibX;
        const lookShift = -p.steerAngle * 0.85;
        const forwardSurge = this.camPitchOffset * 0.08;

        _camTargetPos.set(
          p.pos.x - fx * (0.68 - forwardSurge) + rx * gForceLeanX,
          p.pos.y + 1.36 + vibY - this.camPitchOffset * 0.035,
          p.pos.z - fz * (0.68 - forwardSurge) + rz * gForceLeanX
        );
        const tcamLookDist = 18.0;
        const tcamDrop = tcamLookDist * Math.tan(THREE.MathUtils.degToRad(12.8));
        _camTargetLook.set(
          _camTargetPos.x + fx * tcamLookDist + rx * lookShift,
          _camTargetPos.y - tcamDrop - p.bodyPitch * 1.4 - this.camPitchOffset * 0.78 + vibY * 0.35,
          _camTargetPos.z + fz * tcamLookDist + rz * lookShift
        );

        const isLandscape = this.camera.aspect >= 1.0;
        const baseTcamFov = isLandscape ? 72 : 76 + (1 - this.camera.aspect) * 10;
        targetFov = baseTcamFov + speedNorm * 3.0 + (p.drsActive ? 1.0 : 0);
        this.camRoll = THREE.MathUtils.damp(
          this.camRoll,
          -p.steerAngle * speedNorm * 0.034,
          8,
          dt
        );
      }

      // Smooth 1.15s cinematic 3D camera sweep from Showroom straight onto Starting Grid!
      if (this.gridSweepActive) {
        this.gridSweepTimer += dt;
        const rawT = Math.min(1, this.gridSweepTimer / this.gridSweepDuration);
        // Smoothstep cubic easing with gentle aerial arc at mid-flight
        const ease = rawT * rawT * (3 - 2 * rawT);
        const arcLift = Math.sin(rawT * Math.PI) * 1.35;
        this.camPos.lerpVectors(this.sweepStartPos, _camTargetPos, ease);
        this.camPos.y += arcLift;
        this.camLook.lerpVectors(this.sweepStartLook, _camTargetLook, ease);
        this.camFov = THREE.MathUtils.lerp(this.sweepStartFov, targetFov, ease);
        if (rawT >= 1) {
          this.gridSweepActive = false;
        }
      } else if (this.cameraMode === 'chase') {
        const posDamp = 1 - Math.exp(-12.0 * dt);
        const lookDamp = 1 - Math.exp(-14.0 * dt);
        this.camPos.lerp(_camTargetPos, posDamp);
        this.camLook.lerp(_camTargetLook, lookDamp);
        this.camFov = THREE.MathUtils.damp(this.camFov, targetFov, 6.5, dt);
      } else {
        this.camPos.copy(_camTargetPos);
        this.camLook.copy(_camTargetLook);
        this.camFov = THREE.MathUtils.damp(this.camFov, targetFov, 7, dt);
      }
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.camera.rotateZ(this.camRoll);

    if (Math.abs(this.camera.fov - this.camFov) > 0.02) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateShadowFrustum() {
    if (this.isSoftwareGl) return;
    const p = this.playerCar;
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);

    const tx = p.pos.x + fx * 10;
    const tz = p.pos.z + fz * 10;

    // Snap shadow camera to world texel grid (72m = 2 * 36m frustum) to prevent shimmer
    const mapSize = this.activeTierSpec.shadowMapSize;
    const texelWorld = 72 / mapSize;
    const snappedX = Math.round(tx / texelWorld) * texelWorld;
    const snappedZ = Math.round(tz / texelWorld) * texelWorld;

    this.sunLight.target.position.set(snappedX, p.pos.y, snappedZ);
    this.sunLight.position
      .set(snappedX, p.pos.y, snappedZ)
      .addScaledVector(this.sunDirection, 82);
    this.sunLight.target.updateMatrixWorld();
  }

  private renderFrame() {
    this.track.asphaltShaderUniforms.uReflectionStrength.value = 0;

    if (this.isSoftwareGl || !this.postProcess || !this.activeTierSpec.postProcess) {
      this.renderer.render(this.scene, this.camera);
    } else {
      _sunWorldPos
        .copy(this.camera.position)
        .addScaledVector(this.sunDirection, 900);
      _sunProj.copy(_sunWorldPos).project(this.camera);
      _sunScreen2.set(_sunProj.x * 0.5 + 0.5, _sunProj.y * 0.5 + 0.5);
      this.camera.getWorldDirection(_v4);
      const sunDot = _v4.dot(this.sunDirection);
      const sunVisibility = this.showroomModeActive
        ? 0
        : THREE.MathUtils.clamp((sunDot - 0.55) / 0.45, 0, 1) *
          (1 - this.weatherConfig.cloudCoverage * 0.72);

      this.postProcess.updateUniforms(
        this.showroomModeActive ? 0 : this.playerCar.speed * 3.6,
        this.showroomModeActive ? false : this.playerCar.drsActive,
        this.elapsedTime,
        _sunScreen2,
        sunVisibility,
        this.showroomModeActive
      );
      this.postProcess.render();
    }
  }

  private computeGearAndRpm(speedKmh: number): { gear: number; rpmRatio: number } {
    if (speedKmh < 3) {
      return { gear: 1, rpmRatio: 0.24 };
    }
    let gear = 1;
    for (let g = 1; g <= 8; g++) {
      if (speedKmh < GEAR_THRESHOLDS_KMH[g]) {
        gear = g;
        break;
      }
      gear = 8;
    }
    const low = GEAR_THRESHOLDS_KMH[gear - 1];
    const high = GEAR_THRESHOLDS_KMH[gear];
    const localT = THREE.MathUtils.clamp((speedKmh - low) / (high - low), 0, 1);
    const rpmRatio = THREE.MathUtils.lerp(gear === 1 ? 0.28 : 0.58, 0.985, localT);
    return { gear, rpmRatio };
  }

  private computeStandings(): RaceDriverStanding[] {
    const totalLaps = this.settings.totalLaps;
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finishTime !== null && b.finishTime !== null) {
        return a.finishTime - b.finishTime;
      }
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      return b.totalProgress - a.totalProgress;
    });

    const leaderProgress = sorted[0]?.totalProgress ?? 0;
    const leaderTime = sorted[0]?.finishTime ?? null;

    return sorted.map((c, idx) => {
      let gapSeconds = 0;
      if (idx > 0) {
        if (c.finishTime !== null && leaderTime !== null) {
          gapSeconds = (c.finishTime - leaderTime) / 1000;
        } else {
          const distMeters = Math.max(
            0,
            (leaderProgress - c.totalProgress) * this.track.totalLength
          );
          gapSeconds = distMeters / Math.max(35, c.speed);
        }
      }
      return {
        id: c.id,
        name: c.name,
        shortCode: c.shortCode,
        team: c.team,
        color: c.cssColor,
        isPlayer: c.isPlayer,
        position: idx + 1,
        lap: Math.min(totalLaps, c.lap),
        totalProgress: c.totalProgress,
        finishTime: c.finishTime,
        gapSeconds,
        tireCompound: c.tireCompound,
        inPit: c.pitPhase === 'lane' || c.pitPhase === 'box',
      };
    });
  }

  private emitTelemetry() {
    const p = this.playerCar;
    const totalLaps = this.settings.totalLaps;
    const speedKmh = Math.round(p.speed * 3.6);
    const { gear, rpmRatio } = this.computeGearAndRpm(speedKmh);
    const standings = this.computeStandings();
    const playerStanding = standings.find((s) => s.isPlayer);
    const playerPos = playerStanding ? playerStanding.position : 6;
    const proj = this.track.projectPoint(p.pos, p.sampleIndex);

    // Live gap to car immediately ahead (null if P1 Leader)
    let gapAheadSeconds: number | null = null;
    if (playerPos > 1 && playerStanding) {
      const ahead = standings[playerPos - 2];
      if (ahead) {
        gapAheadSeconds = Math.max(0, playerStanding.gapSeconds - ahead.gapSeconds);
      }
    }

    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const wrongWay =
      p.pitPhase === 'none' && p.speed > 6 && fx * proj.tangent.x + fz * proj.tangent.z < -0.45;

    const pitLimiterActive =
      p.pitPhase === 'lane' || (p.pitPhase === 'exit' && this.isInPitLimiter(p));
    const limpMode = p.fuel <= 0.05 && p.pitPhase !== 'box';

    const minDrs = proj.isDrsZone ? 0.15 : 0.35;
    const drsAvailable =
      this.phase === 'racing' &&
      !p.drsActive &&
      !pitLimiterActive &&
      !limpMode &&
      p.pitPhase !== 'box' &&
      p.drsCharge >= minDrs &&
      p.speed > 26;

    const minimapCars = this.cars.map((c) => {
      const mp = this.track.worldToMinimap(c.pos.x, c.pos.z);
      return {
        id: c.id,
        x: mp.x,
        y: mp.y,
        color: c.cssColor,
        isPlayer: c.isPlayer,
      };
    });

    const effectiveRpmRatio =
      this.phase === 'countdown'
        ? 0.52 + Math.sin(this.elapsedTime * 11) * 0.12
        : p.pitPhase === 'box'
          ? 0.22
          : rpmRatio;
    const rpm = Math.round(3500 + effectiveRpmRatio * 14500);
    const ersEnergyMj = Number((p.drsCharge * 4.0).toFixed(1));
    const ersMode: ErsMode = p.drsActive
      ? 'OVERTAKE'
      : p.braking > 0.12 || p.throttle < 0.55 || p.drsCharge < 0.95
        ? 'CHARGING'
        : 'DEPLOYING';
    // Exact directional heading angle in SVG minimap coordinates (0 deg = Up / +Z)
    const playerHeadingDeg = Math.round((Math.atan2(-fx, fz) * 180) / Math.PI);

    const displayGear =
      this.phase === 'menu' || (speedKmh < 1 && p.throttle < 0.05 && this.phase !== 'countdown')
        ? 0
        : gear;

    this.onTelemetry({
      phase: this.phase,
      circuitId: this.track.circuit.id,
      circuitName: this.track.circuit.name,
      weather: this.settings.weather,
      speedKmh,
      gear: displayGear,
      rpm,
      rpmRatio: effectiveRpmRatio,
      throttle: Number(p.throttle.toFixed(2)),
      brake: Number(p.braking.toFixed(2)),
      ersEnergyMj,
      ersMode,
      playerHeadingDeg,
      tireDirt: Number(p.tireDirt.toFixed(2)),
      currentSector: this.currentSector,
      sectorTimesMs: [...this.sectorTimesMs] as [number | null, number | null, number | null],
      sectorStatus: [...this.sectorStatus] as [SectorStatus, SectorStatus, SectorStatus],
      position: playerPos,
      totalCars: this.cars.length,
      lap: Math.min(totalLaps, p.lap),
      totalLaps,
      drsAvailable,
      drsActive: p.drsActive,
      drsCharge: p.drsCharge,
      slipstream: p.slipstream,
      offTrack: p.offTrack,
      onCurb: p.onCurb,
      countdownLights:
        this.phase === 'countdown'
          ? this.countdownLights
          : this.lightsOutBannerTimer > 0
            ? -1
            : 0,
      raceTimeMs: this.raceTimeMs,
      currentLapMs: Math.max(0, this.raceTimeMs - this.currentLapStartMs),
      bestLapMs: this.bestLapMs,
      gapAheadSeconds,
      fuel: Math.round(p.fuel),
      tireWear: Math.round(p.tireWear),
      tireCompound: p.tireCompound,
      pitRequested: this.pitRequested,
      pitPhase: p.pitPhase,
      pitLimiterActive,
      pitStopProgress:
        p.pitPhase === 'box'
          ? Math.min(1, p.pitStopTimer / Math.max(0.1, p.pitStopDuration))
          : 0,
      pitStopDuration: p.pitStopDuration,
      pitNextCompound: this.pitNextCompound,
      limpMode,
      fps: this.currentFps,
      cameraMode: this.cameraMode,
      wrongWay,
      standings,
      minimapPath: this.track.minimapPath,
      minimapPitPath: this.track.minimapPitPath,
      minimapStart: this.track.minimapStart,
      minimapCars,
    });
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    canvas.removeEventListener('pointerdown', this.handleShowroomPointerDown);
    canvas.removeEventListener('pointermove', this.handleShowroomPointerMove);
    canvas.removeEventListener('pointerup', this.handleShowroomPointerUp);
    canvas.removeEventListener('pointercancel', this.handleShowroomPointerUp);

    for (const c of this.cars) {
      c.rig.dispose();
    }
    this.particles.dispose();
    this.showroom.dispose();
    this.environment.dispose();
    this.pitCrew.dispose();
    this.track.dispose();
    this.sky.dispose();
    this.textures.dispose();
    this.envMap.dispose();
    this.reflectionRT?.dispose();
    this.postProcess?.dispose();
    this.gamepad.dispose();
    this.audio.dispose();
    this.renderer.dispose();

    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }

  public getGamepadStatus(): GamepadStatus {
    return this.gamepad.getStatus();
  }
}
