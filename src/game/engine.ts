import * as THREE from 'three';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { createF1Car, F1CarRig } from './carModel';
import { createCircuitTrack, CircuitTrack, TrackProjection } from './track';
import { getCircuitById } from './circuits';
import { createVolumetricSky, createWeatherEnvironment, VolumetricSkyRig } from './sky';
import { HDRI_BY_WEATHER, loadRealHdriEnvironment } from './assetLoader';
import {
  isReal3DTrackId,
  loadReal3DTrack,
  Real3DTrackInstance,
} from './realTrackLoader';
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
  CarSetupConfig,
  CircuitId,
  constructorToPlayerLivery,
  ControlInput,
  CustomAudioStatus,
  EngineerRadioMessage,
  ErsDeployPolicy,
  ErsMode,
  FuelMixMode,
  GamePhase,
  GamepadStatus,
  GameSettings,
  getConstructorById,
  GpuProfile,
  GraphicsTier,
  HudTelemetry,
  PitPhase,
  RaceDriverStanding,
  RadarContact,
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
  drsDetectionEligible: boolean;
  wasInDrsZone: boolean;
  drsCharge: number; // 0..1 (mirrors ERS battery for legacy consumers)
  ersCharge: number; // 0..1 real MGU-K 4.0 MJ battery
  ersActive: boolean; // MGU-K Overtake deployed
  gear: number; // -1 = R, 0 = N, 1..8
  reverseHoldTimer: number;
  wheelSpinSlip: number; // 0..1 rear wheelspin
  sampleIndex: number;
  lastT: number;
  lap: number; // 1..totalLaps (starts at 1)
  totalProgress: number; // continuous laps + t
  finishTime: number | null;
  lapStartMs: number;
  bestLapMs: number | null;
  lapInvalidated: boolean;
  trackLimitWarnings: number;
  timePenaltySec: number;
  offTrackStrikeTimer: number;
  offTrackStrikeCooldown: number;
  cpTimes: Float64Array;
  lastCpStep: number;
  // Grand Prix Simulation: Fuel, Tire Wear, Tire Dirt & Pit Stops
  fuel: number; // 0..100
  tireWear: number; // 0..100
  tireWears: [number, number, number, number]; // [FL, FR, RL, RR] 0..100
  tireTempsC: [number, number, number, number]; // [FL, FR, RL, RR] °C
  brakeTempC: number; // 200..1150 °C
  roadPitch: number; // rad, + nose up (uphill)
  roadRoll: number; // rad, bank/cross-slope
  verticalLoadMult: number; // centripetal valley/crest load factor
  gForceLat: number; // signed lateral G
  gForceLong: number; // signed longitudinal G
  slipAngleDeg: number; // rear slip angle deg
  bottomingOut: number; // 0..1 underfloor plank compression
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
const GEAR_MAX_KMH = [0, 96, 136, 174, 210, 244, 278, 310, 352];
const REVERSE_MAX_MPS = 42 / 3.6; // -42 km/h reverse gear cap
const CP_PER_LAP = 32;
const CP_BUFFER_SIZE = 1024; // 32 laps * 32 checkpoints (zero GC)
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

function getTireStartTempC(compound: TireCompound, isFreshPitStop: boolean): number {
  if (isFreshPitStop) {
    if (compound === 'wet') return 50;
    if (compound === 'inter') return 60;
    return 76;
  }
  switch (compound) {
    case 'soft':
      return 92;
    case 'medium':
      return 94;
    case 'hard':
      return 95;
    case 'inter':
      return 70;
    case 'wet':
      return 58;
  }
}

function computeThermalGripMult(tempC: number, compound: TireCompound): number {
  const spec = TIRE_COMPOUNDS[compound];
  if (tempC < spec.optTempMinC) {
    const deficit = Math.min(1, (spec.optTempMinC - tempC) / 38);
    return 1.0 - deficit * 0.17; // down to 0.83 when freezing cold
  }
  if (tempC > spec.optTempMaxC) {
    const excess = Math.min(1, (tempC - spec.optTempMaxC) / 28);
    return 1.0 - excess * 0.19; // down to 0.81 when severely overheated
  }
  return 1.0;
}

function computeThermalWearMult(tempC: number, compound: TireCompound): number {
  const spec = TIRE_COMPOUNDS[compound];
  if (tempC <= spec.optTempMaxC) return 1.0;
  const excess = Math.min(1, (tempC - spec.optTempMaxC) / Math.max(10, spec.overheatTempC - spec.optTempMaxC + 10));
  return 1.0 + excess * 0.85;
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
  private hdriRequestSeq = 0;
  private activeRealTrack: Real3DTrackInstance | null = null;
  private realTrackLoadSeq = 0;
  private realTrackLoadingId: CircuitId | null = null;
  private pendingStartAfterTrackLoad = false;
  private realTrackLapArmed = false;
  private realTrackMaxDist = 0;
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
    ersOvertakePressed: false,
    rbPressed: false,
    shiftUpJustPressed: false,
    shiftDownJustPressed: false,
    lookBackPressed: false,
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
    ersOvertakePressed: false,
    lookBackPressed: false,
  };

  // Player Pit Strategy & Career Performance Modifiers
  private pitRequested = false;
  private pitNextCompound: TireCompound = 'medium';
  private pitGuideAlpha = 0;
  private pitReleaseBeepPlayed = false;
  private pitTiresSwappedInBox = false;
  private careerBonuses: CareerPerformanceBonuses = { ...DEFAULT_CAREER_BONUSES };

  // Phase 3: MFD Strategy, Qualifying, Time Trial Ghost Car, Delta & Engineer Radio
  private fuelMix: FuelMixMode = 'standard';
  private ersPolicy: ErsDeployPolicy = 'balanced';
  private liveBrakeBias = 57;
  private isQualifying = false;
  private qualiCompleted = false;
  private qualiGridPosition: number | null = null;
  private earnedStartSlotIndex: number | null = null;
  private bestLapCpOffsets = new Float64Array(CP_PER_LAP).fill(-1);
  private currentLapCpOffsets = new Float64Array(CP_PER_LAP).fill(-1);
  private deltaBestSec: number | null = null;
  private radioMessage: EngineerRadioMessage | null = null;
  private radioTimer = 0;
  private radioCooldown = 0;
  private radioSeq = 0;
  private drsRadioAnnounced = false;
  private lowFuelRadioAnnounced = false;
  private skidAccum = 0;
  private virtualMirrorActive = false;

  // 3D Ghost Car recording & playback (20 Hz, max 240s = 4800 samples * 5 floats)
  private ghostMesh: THREE.Group | null = null;
  private ghostRecSamples = new Float32Array(4800 * 5);
  private ghostRecCount = 0;
  private ghostBestSamples = new Float32Array(4800 * 5);
  private ghostBestCount = 0;
  private ghostSampleAccum = 0;
  private ghostPlaybackTimer = 0;
  private readonly _mirrorCamPos = new THREE.Vector3();
  private readonly _mirrorCamLook = new THREE.Vector3();
  private readonly _cockpitLocalOffset = new THREE.Vector3();
  private readonly _cockpitEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Race timing, sectors & countdown state
  private countdownTimer = 0;
  private countdownLights = 0;
  private countdownHoldDuration = 0.8;
  private lightsOutBannerTimer = 0;
  private raceTimeMs = 0;
  private currentLapStartMs = 0;
  private bestLapMs: number | null = null;
  private countdownRevRatio = 0.45;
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

    // 5. Build Player + 7 AI F1 Cars + Translucent 3D Ghost Car for Time Trial
    this.createAllCars();
    this.createGhostMesh();
    this.liveBrakeBias = this.settings.carSetup.brakeBias;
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
    if (isReal3DTrackId(this.settings.circuitId)) {
      this.beginLoadRealTrack(this.settings.circuitId, false);
    }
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

    // Asynchronously upgrade to real CC0 photographic HDRI environment map (Poly Haven).
    // Uses overcast.hdr for Heavy Rain so wet cars, clearcoat, and puddles gleam realistically in daytime storm light!
    const reqId = ++this.hdriRequestSeq;
    const hdriUrl = HDRI_BY_WEATHER[preset] ?? HDRI_BY_WEATHER.midday;
    void loadRealHdriEnvironment(this.renderer, hdriUrl).then((hdrTex) => {
      if (this.disposed || reqId !== this.hdriRequestSeq || !hdrTex) return;
      this.scene.environment = hdrTex;
    });
    if ('environmentIntensity' in this.scene) {
      (this.scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity =
        preset === 'rain' ? 1.15 : 1.0;
    }
    this.activeRealTrack?.setWetness(cfg.wetness);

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
    if (preset === 'rain') return 0.45;
    if (preset === 'overcast') return 0.35;
    if (preset === 'golden') return 0.72;
    return 0.12;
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
    const isRealTrack = this.activeRealTrack !== null;
    this.showroom.setVisible(isShowroom);
    this.sky.skyMesh.visible = !isShowroom;
    this.track.group.visible = !isShowroom && !isRealTrack;
    this.environment.group.visible = !isShowroom && !isRealTrack;
    this.pitCrew.group.visible = !isShowroom && !isRealTrack;
    if (this.activeRealTrack) {
      this.activeRealTrack.group.visible = !isShowroom;
    }
    this.particles.group.visible = !isShowroom;

    for (const car of this.cars) {
      car.rig.root.visible = car.isPlayer ? true : (!isShowroom && !isRealTrack);
    }

    if (isShowroom) {
      this.applyShowroomLightingOverride();
      this.playerCar?.rig.setOnboardCameraView(false);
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
      if (isPlayer) {
        rig.setDriverHandsVisible(this.settings.showDriverHands);
        rig.setExternalConstructorModel(this.settings.constructorId);
      }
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
        drsDetectionEligible: false,
        wasInDrsZone: false,
        drsCharge: 1.0,
        ersCharge: 1.0,
        ersActive: false,
        gear: 1,
        reverseHoldTimer: 0,
        wheelSpinSlip: 0,
        sampleIndex: 0,
        lastT: 0.98,
        lap: 1,
        totalProgress: 0,
        finishTime: null,
        lapStartMs: 0,
        bestLapMs: null,
        lapInvalidated: false,
        trackLimitWarnings: 0,
        timePenaltySec: 0,
        offTrackStrikeTimer: 0,
        offTrackStrikeCooldown: 0,
        cpTimes: new Float64Array(CP_BUFFER_SIZE).fill(-1),
        lastCpStep: -1,
        fuel: 100,
        tireWear: 100,
        tireWears: [100, 100, 100, 100],
        tireTempsC: [92, 92, 92, 92],
        brakeTempC: 420,
        roadPitch: 0,
        roadRoll: 0,
        verticalLoadMult: 1,
        gForceLat: 0,
        gForceLong: 0,
        slipAngleDeg: 0,
        bottomingOut: 0,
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

  private createGhostMesh() {
    const ghostGroup = new THREE.Group();
    const gMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 0.75,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 4.4), gMat);
    body.position.set(0, 0.4, 0.1);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 1.5), gMat);
    nose.position.set(0, 0.28, 2.2);
    const fw = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.08, 0.55), gMat);
    fw.position.set(0, 0.16, 2.45);
    const rw = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 0.42), gMat);
    rw.position.set(0, 0.88, -2.05);
    const airbox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.9), gMat);
    airbox.position.set(0, 0.78, -0.5);
    ghostGroup.add(body, nose, fw, rw, airbox);
    ghostGroup.visible = false;
    this.ghostMesh = ghostGroup;
    this.scene.add(ghostGroup);
  }

  private triggerRadio(text: string, tone: 'info' | 'warn' | 'purple' = 'info', force = false) {
    if (!force && this.radioCooldown > 0) return;
    this.radioSeq += 1;
    this.radioMessage = { id: this.radioSeq, text, tone };
    this.radioTimer = 4.2;
    this.radioCooldown = 5.5;
    this.audio.playRadioBeep(tone);
  }

  private resetGridPositions() {
    this.track.resetSkidmarks();
    const isWet = this.weatherConfig.wetness > 0.5;
    const isSoloSession = this.isQualifying || this.settings.sessionMode === 'timetrial';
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

    // Reorder grid placement if player earned a specific Qualifying position
    const targetSlot = this.earnedStartSlotIndex !== null ? this.earnedStartSlotIndex : 5;
    const playerIdx = this.cars.findIndex((c) => c.isPlayer);
    const orderedCars = [...this.cars];
    if (playerIdx >= 0 && playerIdx !== targetSlot && targetSlot >= 0 && targetSlot < orderedCars.length) {
      const [pCar] = orderedCars.splice(playerIdx, 1);
      orderedCars.splice(targetSlot, 0, pCar);
    }

    orderedCars.forEach((car, gridIdx) => {
      car.rig.root.visible = car.isPlayer ? true : !isSoloSession;
      let distBack = 8.5 + gridIdx * 7.5;
      let launchSpeed = 0;
      let lane = gridIdx % 2 === 0 ? -gridLaneOffset : gridLaneOffset;

      if (car.isPlayer && this.isQualifying) {
        // Flying start ~10% before start/finish line on fresh warm tires & low fuel
        distBack = Math.min(this.track.totalLength * 0.1, 220);
        launchSpeed = 58;
        lane = 0;
      }

      const distAlong =
        (((this.track.totalLength - distBack) % this.track.totalLength) +
          this.track.totalLength) %
        this.track.totalLength;
      const sample = this.track.getSampleAtDistance(distAlong);

      car.pos.set(
        sample.point.x + sample.right.x * lane,
        sample.point.y,
        sample.point.z + sample.right.z * lane
      );
      car.vel.set(sample.tangent.x * launchSpeed, 0, sample.tangent.z * launchSpeed);
      car.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);
      car.speed = launchSpeed;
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
      car.drsDetectionEligible = false;
      car.wasInDrsZone = false;
      car.drsCharge = 1.0;
      car.ersCharge = 1.0;
      car.ersActive = false;
      car.gear = 1;
      car.reverseHoldTimer = 0;
      car.wheelSpinSlip = 0;

      // Reset fuel, tires, dirt, and pit stop state
      car.fuel = this.isQualifying && car.isPlayer ? 18 : 100;
      car.tireWear = 100;
      car.tireWears[0] = 100;
      car.tireWears[1] = 100;
      car.tireWears[2] = 100;
      car.tireWears[3] = 100;
      car.tireDirt = 0;
      const startComp = car.isPlayer ? this.settings.startingCompound : aiCompounds[gridIdx];
      const startTemp = getTireStartTempC(startComp, false);
      car.tireTempsC[0] = startTemp;
      car.tireTempsC[1] = startTemp;
      car.tireTempsC[2] = startTemp;
      car.tireTempsC[3] = startTemp;
      car.brakeTempC = 420;
      car.roadPitch = 0;
      car.roadRoll = 0;
      car.verticalLoadMult = 1;
      car.gForceLat = 0;
      car.gForceLong = 0;
      car.slipAngleDeg = 0;
      car.bottomingOut = 0;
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
      car.lapStartMs = 0;
      car.bestLapMs = null;
      car.lapInvalidated = false;
      car.trackLimitWarnings = 0;
      car.timePenaltySec = 0;
      car.offTrackStrikeTimer = 0;
      car.offTrackStrikeCooldown = 0;
      car.cpTimes.fill(-1);
      car.lastCpStep = -1;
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
    this.countdownRevRatio = 0.45;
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
    this.deltaBestSec = null;
    this.currentLapCpOffsets.fill(-1);
    this.bestLapCpOffsets.fill(-1);
    this.ghostRecCount = 0;
    this.ghostSampleAccum = 0;
    this.ghostPlaybackTimer = 0;
    this.drsRadioAnnounced = false;
    this.lowFuelRadioAnnounced = false;
    this.radioMessage = null;
    this.radioTimer = 0;
    this.radioCooldown = 0;
    this.liveBrakeBias = this.settings.carSetup.brakeBias;
    if (this.ghostMesh) this.ghostMesh.visible = false;

    // When driving a real 3D .GLB circuit, snap the player car right onto the real asphalt start line!
    if (this.activeRealTrack && this.playerCar) {
      const rt = this.activeRealTrack;
      const p = this.playerCar;
      p.pos.copy(rt.spawnPos);
      p.yaw = rt.spawnYaw;
      p.speed = 0;
      p.lateralVel = 0;
      p.vel.set(0, 0, 0);
      p.lap = 1;
      p.totalProgress = 0;
      p.lapStartMs = 0;
      this.realTrackLapArmed = false;
      this.realTrackMaxDist = 0;
      this.syncCarVisuals(p, 0.016);
      for (const car of this.cars) {
        if (!car.isPlayer) car.rig.root.visible = false;
      }
    }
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
  private beginLoadRealTrack(circuitId: CircuitId, startWhenReady: boolean) {
    if (startWhenReady) {
      this.pendingStartAfterTrackLoad = true;
    }
    if (this.activeRealTrack && this.activeRealTrack.config.id === circuitId) {
      if (this.pendingStartAfterTrackLoad) {
        this.pendingStartAfterTrackLoad = false;
        this.startRace(true);
      }
      return;
    }
    if (this.realTrackLoadingId === circuitId) {
      return;
    }

    const reqSeq = ++this.realTrackLoadSeq;
    this.realTrackLoadingId = circuitId;

    void loadReal3DTrack(circuitId)
      .then((loaded) => {
        if (this.disposed || reqSeq !== this.realTrackLoadSeq) return;
        this.realTrackLoadingId = null;

        if (!loaded) {
          const shouldStart = this.pendingStartAfterTrackLoad;
          this.pendingStartAfterTrackLoad = false;
          if (shouldStart) {
            this.triggerRadio('PISTA 3D INDISPONÍVEL · INICIANDO PISTA PADRÃO', 'warn', true);
            this.startRace(true);
          }
          return;
        }

        if (this.activeRealTrack) {
          this.activeRealTrack.dispose();
        }
        this.activeRealTrack = loaded;
        loaded.setWetness(this.weatherConfig.wetness);
        loaded.group.visible = !this.showroomModeActive;
        this.scene.add(loaded.group);
        this.resetGridPositions();

        const shouldStart = this.pendingStartAfterTrackLoad;
        this.pendingStartAfterTrackLoad = false;
        if (shouldStart) {
          this.startRace(true);
        } else if (this.phase !== 'menu') {
          this.syncShowroomSceneMode(false);
        }
        this.triggerRadio(`${loaded.config.label.toUpperCase()} CARREGADA · 3D REAL!`, 'purple', true);
        this.emitTelemetry();
      })
      .catch(() => {
        if (this.disposed || reqSeq !== this.realTrackLoadSeq) return;
        this.realTrackLoadingId = null;
        const shouldStart = this.pendingStartAfterTrackLoad;
        this.pendingStartAfterTrackLoad = false;
        if (shouldStart) {
          this.startRace(true);
        }
      });
  }

  public setCircuit(circuitId: CircuitId) {
    if (this.settings.circuitId === circuitId && this.track.circuit.id === circuitId) {
      if (isReal3DTrackId(circuitId) && !this.activeRealTrack) {
        this.beginLoadRealTrack(circuitId, false);
      }
      return;
    }
    this.settings.circuitId = circuitId;
    this.pendingStartAfterTrackLoad = false;
    this.realTrackLoadingId = null;
    this.realTrackLoadSeq++;

    // Unmount any previous real 3D GLB track
    if (this.activeRealTrack) {
      this.activeRealTrack.dispose();
      this.activeRealTrack = null;
    }

    if (isReal3DTrackId(circuitId)) {
      this.track.circuit = getCircuitById(circuitId);
      this.beginLoadRealTrack(circuitId, false);
      this.emitTelemetry();
      return;
    }

    // Standard GP procedural circuit swap (full 8-car AI grid + pit lane + DRS)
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

  public startRace(skipRealTrackCheck = false) {
    this.audio.initAndUnlock();
    const comingFromShowroom = this.phase === 'menu';
    const prevShowroomPos = this.camPos.clone();
    const prevShowroomLook = this.camLook.clone();
    const prevShowroomFov = this.camFov;

    if (!skipRealTrackCheck && isReal3DTrackId(this.settings.circuitId) && !this.activeRealTrack) {
      this.beginLoadRealTrack(this.settings.circuitId, true);
      return;
    }

    const isRealTrack = this.activeRealTrack !== null;
    this.isQualifying = isRealTrack || this.settings.sessionMode === 'qualifying_race';
    this.qualiCompleted = false;
    this.qualiGridPosition = null;
    if (!this.isQualifying && this.earnedStartSlotIndex === null) {
      this.earnedStartSlotIndex = null;
    }

    this.resetGridPositions();
    this.syncShowroomSceneMode(false);
    // Quali starts flying immediately; Race/Time Trial run grid countdown
    if (this.isQualifying) {
      this.phase = 'racing';
      this.countdownLights = 0;
      this.setStartLightsVisual(0);
      this.triggerRadio('VOLTA RÁPIDA DE QUALIFICAÇÃO. PISTA LIVRE!', 'purple', true);
    } else {
      this.phase = 'countdown';
      this.countdownTimer = 0;
      this.countdownLights = 0;
      this.countdownHoldDuration = 0.55 + Math.random() * 0.65;
      if (this.settings.sessionMode === 'timetrial') {
        this.ghostBestCount = 0;
        this.triggerRadio('TREINO LIVRE COM GHOST. MARQUE SUA VOLTA.', 'info', true);
      }
    }
    this.prevPlayerGear = this.isQualifying ? 5 : 1;
    this.shiftDir = 0;
    this.shiftPulse = 0;

    const p = this.playerCar;
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    const isLandscape = this.camera.aspect >= 1.0;

    if (comingFromShowroom && !this.isQualifying) {
      // Launch a buttery 1.15s cinematic 3D camera sweep from the Showroom angle straight onto the starting grid!
      this.sweepStartPos.copy(prevShowroomPos);
      this.sweepStartLook.copy(prevShowroomLook);
      this.sweepStartFov = prevShowroomFov;
      this.gridSweepActive = true;
      this.gridSweepTimer = 0;
    } else {
      this.gridSweepActive = false;
      if (this.cameraMode === 'cockpit') {
        this.camPos.set(p.pos.x, p.pos.y + 0.8, p.pos.z);
        this.camLook.set(p.pos.x + fx * 20, p.pos.y + 0.72, p.pos.z + fz * 20);
        this.camFov = isLandscape ? 68 : 74;
      } else if (this.cameraMode === 'tcam') {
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

  public startGrandPrixFromQuali() {
    if (!this.qualiCompleted) return;
    this.earnedStartSlotIndex = this.qualiGridPosition !== null ? this.qualiGridPosition - 1 : 5;
    this.isQualifying = false;
    this.qualiCompleted = false;
    this.resetGridPositions();
    this.syncShowroomSceneMode(false);
    this.phase = 'countdown';
    this.countdownTimer = 0;
    this.countdownLights = 0;
    this.countdownHoldDuration = 0.55 + Math.random() * 0.65;
    this.gridSweepActive = false;
    this.triggerRadio(`GRID P${this.earnedStartSlotIndex + 1}. PREPARE-SE PARA A LARGADA.`, 'info', true);
    this.emitTelemetry();
  }

  public cycleFuelMix(): FuelMixMode {
    const order: FuelMixMode[] = ['lean', 'standard', 'rich'];
    this.fuelMix = order[(order.indexOf(this.fuelMix) + 1) % order.length];
    this.triggerRadio(
      this.fuelMix === 'rich'
        ? 'MAPA RICO ATIVADO (+POTÊNCIA)'
        : this.fuelMix === 'lean'
          ? 'MAPA ECONÔMICO ATIVADO'
          : 'MAPA DE COMBUSTÍVEL PADRÃO',
      'info',
      true
    );
    this.emitTelemetry();
    return this.fuelMix;
  }

  public cycleErsPolicy(): ErsDeployPolicy {
    const order: ErsDeployPolicy[] = ['harvest', 'balanced', 'hotlap'];
    this.ersPolicy = order[(order.indexOf(this.ersPolicy) + 1) % order.length];
    this.emitTelemetry();
    return this.ersPolicy;
  }

  public adjustLiveBrakeBias(delta: number) {
    this.liveBrakeBias = THREE.MathUtils.clamp(Math.round(this.liveBrakeBias + delta), 50, 62);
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
    const order: CameraMode[] = ['cockpit', 'tcam', 'chase'];
    this.cameraMode = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.syncCameraVisibilityFlags();
    this.emitTelemetry();
    return this.cameraMode;
  }

  private syncCameraVisibilityFlags() {
    if (!this.playerCar) return;
    if (this.phase === 'menu') {
      this.playerCar.rig.setOnboardCameraView(false);
      this.playerCar.rig.setDriverHelmetVisible(true);
      return;
    }
    const sweepHiding =
      this.gridSweepActive && this.gridSweepTimer < this.gridSweepDuration * 0.72;
    if (this.cameraMode === 'cockpit' && !sweepHiding) {
      this.playerCar.rig.setOnboardCameraView(true);
      this.playerCar.rig.setDriverHelmetVisible(false);
    } else if (this.cameraMode === 'tcam' && !sweepHiding) {
      this.playerCar.rig.setOnboardCameraView(true);
      this.playerCar.rig.setDriverHelmetVisible(true);
    } else {
      this.playerCar.rig.setOnboardCameraView(false);
      this.playerCar.rig.setDriverHelmetVisible(true);
    }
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
    if (partial.carSetup) {
      this.liveBrakeBias = partial.carSetup.brakeBias;
    }
    if (partial.showDriverHands !== undefined && this.playerCar) {
      this.playerCar.rig.setDriverHandsVisible(this.settings.showDriverHands);
    }
    this.audio.setEnabled(this.settings.soundEnabled);
    if (partial.audioSource) {
      this.audio.setAudioSource(partial.audioSource);
    }

    if (partial.constructorId && partial.constructorId !== prevConstructor) {
      const spec = getConstructorById(partial.constructorId);
      const nextLivery = constructorToPlayerLivery(spec);
      this.playerCar.rig.setLivery(nextLivery);
      this.playerCar.rig.setExternalConstructorModel(partial.constructorId);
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
    if (partial.ersOvertakePressed !== undefined)
      this.input.ersOvertakePressed = partial.ersOvertakePressed;
    if (partial.lookBackPressed !== undefined)
      this.input.lookBackPressed = partial.lookBackPressed;
  }

  public shiftUp() {
    if (this.phase !== 'racing' || this.settings.transmission !== 'manual') return;
    const p = this.playerCar;
    if (p.pitPhase === 'box') return;
    if (p.gear < 8) {
      p.gear += 1;
      this.shiftDir = 1;
      this.shiftPulse = 1.0;
    }
  }

  public shiftDown() {
    if (this.phase !== 'racing' || this.settings.transmission !== 'manual') return;
    const p = this.playerCar;
    if (p.pitPhase === 'box') return;
    if (p.gear > 1) {
      p.gear -= 1;
      this.shiftDir = -1;
      this.shiftPulse = 1.0;
    } else if (p.gear === 1 && p.speed < 4.0) {
      p.gear = 0;
      this.shiftDir = -1;
      this.shiftPulse = 1.0;
    } else if (p.gear === 0 && p.speed < 4.0) {
      p.gear = -1;
      this.shiftDir = -1;
      this.shiftPulse = 1.0;
    }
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
    if (this.settings.transmission === 'manual' && this.phase === 'racing') {
      if (gp.shiftUpJustPressed) this.shiftUp();
      if (gp.shiftDownJustPressed) this.shiftDown();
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
        // Launching at very high RPM (>88%) causes initial rear wheelspin
        if (!this.settings.autoThrottle && this.countdownRevRatio > 0.88) {
          this.playerCar.wheelSpinSlip = Math.min(0.85, (this.countdownRevRatio - 0.78) * 3.8);
          this.playerCar.tireSlip = Math.max(this.playerCar.tireSlip, this.playerCar.wheelSpinSlip);
        }
        this.phase = 'racing';
        this.emitTelemetry();
      }

      const gpRev = this.lastGamepadPoll.connected && this.lastGamepadPoll.throttlePressed
        ? this.lastGamepadPoll.throttle
        : 0;
      const launchThrottle = !this.settings.autoThrottle
        ? Math.max(this.input.throttle, gpRev)
        : 0.45 + 0.12 * Math.sin(this.elapsedTime * 11);
      const targetRev = !this.settings.autoThrottle
        ? 0.24 + launchThrottle * 0.74
        : 0.45 + 0.12 * Math.sin(this.elapsedTime * 11);
      this.countdownRevRatio = THREE.MathUtils.damp(this.countdownRevRatio, targetRev, 9.0, dt);

      this.playerCar.rig.updateWheelDisplay(
        1,
        0,
        this.countdownRevRatio,
        Math.round(this.playerCar.ersCharge * 100),
        false
      );
      this.playerCar.rig.setSteeringAnimation(0, 0, 0);
      this.playerCar.rig.setOnboardCameraView(
        this.cameraMode === 'tcam' && !(this.gridSweepActive && this.gridSweepTimer < this.gridSweepDuration * 0.72)
      );
      this.audio.update(
        dt,
        0,
        this.countdownRevRatio,
        1,
        Math.max(0.2, launchThrottle),
        0,
        false,
        false,
        true,
        false,
        false,
        false
      );
    } else if (this.phase === 'racing' || this.phase === 'finished') {
      if (this.phase === 'racing') {
        this.raceTimeMs += dt * 1000;
        if (this.lightsOutBannerTimer > 0) {
          this.lightsOutBannerTimer = Math.max(0, this.lightsOutBannerTimer - dt);
        }
      }

      this.shiftPulse = Math.max(0, this.shiftPulse - dt * 5.8);

      // Update Engineer Radio timers & occasional key race notifications
      if (this.radioCooldown > 0) this.radioCooldown = Math.max(0, this.radioCooldown - dt);
      if (this.radioTimer > 0) {
        this.radioTimer = Math.max(0, this.radioTimer - dt);
        if (this.radioTimer <= 0) this.radioMessage = null;
      }

      if (this.activeRealTrack) {
        if (this.phase === 'racing') {
          this.stepPlayerPhysics(this.playerCar, dt);
        }
        this.syncCarVisuals(this.playerCar, dt);
      } else {
        const isSoloSession = this.isQualifying || this.settings.sessionMode === 'timetrial';
        for (const car of this.cars) {
          if (car.isPlayer && this.phase === 'racing') {
            this.stepPlayerPhysics(car, dt);
          } else if (!isSoloSession) {
            this.stepAiCar(car, dt);
          }
        }

        if (!isSoloSession) {
          this.resolveCarCollisions();
        }
      }

      // Detect gear shift direction for rear paddle-shifter finger twitch animation
      const p = this.playerCar;
      const speedKmh = Math.abs(p.speed) * 3.6;
      const { gear, rpmRatio } = this.computeCarGearAndRpm(p);
      if (this.phase === 'racing' && gear !== this.prevPlayerGear) {
        this.shiftDir = gear > this.prevPlayerGear ? 1 : -1;
        this.shiftPulse = 1.0;
        this.prevPlayerGear = gear;
      }

      const isSoloSession = this.isQualifying || this.settings.sessionMode === 'timetrial' || this.activeRealTrack !== null;
      // Trigger one-shot race radio cues
      if (this.phase === 'racing' && !isSoloSession) {
        if (p.lap >= 2 && !this.drsRadioAnnounced && this.weatherConfig.wetness <= 0.35) {
          this.drsRadioAnnounced = true;
          this.triggerRadio('DRS LIBERADO NAS ZONAS (< 1.0s DO CARRO À FRENTE)', 'info');
        } else if (p.fuel < 22 && !this.lowFuelRadioAnnounced) {
          this.lowFuelRadioAnnounced = true;
          this.triggerRadio('COMBUSTÍVEL BAIXO. BOX NESTA VOLTA!', 'warn');
        }
      }

      // Record & Play 3D Ghost Car during Time Trial
      if (this.phase === 'racing' && this.settings.sessionMode === 'timetrial' && p.totalProgress >= 0) {
        this.ghostSampleAccum += dt;
        if (this.ghostSampleAccum >= 0.05 && this.ghostRecCount < 4800) {
          this.ghostSampleAccum -= 0.05;
          const b = this.ghostRecCount * 5;
          this.ghostRecSamples[b] = p.pos.x;
          this.ghostRecSamples[b + 1] = p.pos.y;
          this.ghostRecSamples[b + 2] = p.pos.z;
          this.ghostRecSamples[b + 3] = p.yaw;
          this.ghostRecSamples[b + 4] = p.roadPitch;
          this.ghostRecCount += 1;
        }
        if (this.ghostMesh && this.ghostBestCount > 2) {
          this.ghostPlaybackTimer += dt;
          const gIdx = Math.min(
            this.ghostBestCount - 1,
            Math.floor(this.ghostPlaybackTimer * 20)
          );
          const gb = gIdx * 5;
          this.ghostMesh.visible = true;
          this.ghostMesh.position.set(
            this.ghostBestSamples[gb],
            this.ghostBestSamples[gb + 1],
            this.ghostBestSamples[gb + 2]
          );
          this.ghostMesh.rotation.order = 'YXZ';
          this.ghostMesh.rotation.set(
            -this.ghostBestSamples[gb + 4],
            this.ghostBestSamples[gb + 3],
            0
          );
        }
      }

      for (const car of this.cars) {
        if (!car.isPlayer && isSoloSession) continue;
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
        speedKmh < 1 && p.throttle < 0.05 && p.gear >= 0 ? 0 : gear,
        Math.round(speedKmh),
        p.pitPhase === 'box' ? 0.12 : rpmRatio,
        Math.round(p.ersCharge * 100),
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
      p.rig.setOnboardCameraView(false);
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
    if (this.settings.sessionMode === 'timetrial' && car.isPlayer) return;
    const distDelta = Math.abs(car.speed) * dt;
    if (distDelta <= 0.01) return;

    const lapFraction = distDelta / this.track.totalLength;
    const totalLaps = this.settings.totalLaps;

    // Fuel consumption scales with lap fraction, throttle demand, MFD Fuel Mix & Career ERS upgrade
    const fuelPerLap = getFuelDrainPerLap(totalLaps);
    const throttleBurn = 0.55 + car.throttle * 0.55;
    const fuelMixMult = !car.isPlayer
      ? 1.0
      : this.fuelMix === 'rich'
        ? 1.22
        : this.fuelMix === 'lean'
          ? 0.82
          : 1.0;
    const fuelMult = (car.isPlayer ? this.careerBonuses.fuelBurnMult : 1.0) * fuelMixMult;
    car.fuel = Math.max(0, car.fuel - lapFraction * fuelPerLap * throttleBurn * fuelMult);

    // Individual 4-wheel tire degradation scaled by compound, corner load, lockup, wheelspin & thermal overheat
    const baseWear = getBaseTireWearPerLap(totalLaps);
    const compSpec = TIRE_COMPOUNDS[car.tireCompound];
    const wearMult = car.isPlayer ? this.careerBonuses.tireWearMult : 1.0;
    const offMult = car.offTrack ? 0.42 : 0;
    // Positive gForceLat = turning LEFT -> outside tires are RIGHT (FR=1, RR=3)
    const latLoad = THREE.MathUtils.clamp(car.gForceLat / 4.2, -1, 1);
    const leftBias = 1 + Math.max(0, -latLoad) * 0.34 - Math.max(0, latLoad) * 0.14;
    const rightBias = 1 + Math.max(0, latLoad) * 0.34 - Math.max(0, -latLoad) * 0.14;
    const frontStress = 1 + car.tireSlip * 0.45 + car.brakeLockup * 0.95 + offMult;
    const rearStress = 1 + car.tireSlip * 0.55 + car.wheelSpinSlip * 0.95 + offMult;

    const wheelBiases = [
      frontStress * leftBias,
      frontStress * rightBias,
      rearStress * leftBias,
      rearStress * rightBias,
    ];
    let sumWear = 0;
    let minWear = 100;
    for (let i = 0; i < 4; i++) {
      const thMult = computeThermalWearMult(car.tireTempsC[i], car.tireCompound);
      const next = Math.max(
        0,
        car.tireWears[i] - lapFraction * baseWear * compSpec.wearRate * wheelBiases[i] * thMult * wearMult
      );
      car.tireWears[i] = next;
      sumWear += next;
      if (next < minWear) minWear = next;
    }
    const avgWear = sumWear * 0.25;
    car.tireWear = minWear * 0.4 + avgWear * 0.6;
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

      // Mount fresh compound tires right at the midpoint of the wheel-swap animation (cooler out-lap temp!)
      if (pct >= 0.5 && !this.pitTiresSwappedInBox) {
        this.pitTiresSwappedInBox = true;
        car.tireWear = 100;
        car.tireWears[0] = 100;
        car.tireWears[1] = 100;
        car.tireWears[2] = 100;
        car.tireWears[3] = 100;
        const freshTemp = getTireStartTempC(this.pitNextCompound, true);
        car.tireTempsC[0] = freshTemp;
        car.tireTempsC[1] = freshTemp;
        car.tireTempsC[2] = freshTemp;
        car.tireTempsC[3] = freshTemp;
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
        car.tireWears[0] = 100;
        car.tireWears[1] = 100;
        car.tireWears[2] = 100;
        car.tireWears[3] = 100;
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

    const rt = this.activeRealTrack;
    const rtGround = rt ? rt.sampleGround(car.pos.x, car.pos.y, car.pos.z) : null;
    const proj = this.track.projectPoint(car.pos, car.sampleIndex);
    if (!rt) {
      car.sampleIndex = proj.sampleIndex;
    }

    const halfTrack = this.track.trackWidth * 0.5;
    const inPitStraightZ =
      !rt &&
      Math.abs(car.pos.x) < 38 &&
      car.pos.z >= pit.entryZStart &&
      car.pos.z <= pit.exitZEnd;
    const inPitLaneCorridor =
      inPitStraightZ && car.pos.x * pit.pitSide > Math.abs(pit.pitWallX) - 0.5;
    const inPitLimiterZone =
      inPitLaneCorridor &&
      car.pos.z >= pit.limiterZStart &&
      car.pos.z <= pit.limiterZEnd;

    // Update Pit Phase transitions (skipped on Real 3D GLB tracks)
    if (!rt && inPitLimiterZone) {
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
      !rt &&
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
    if (rt && rtGround) {
      car.offTrack = rtGround.isGrassOrGravel;
      car.onCurb = rtGround.isCurb && Math.abs(car.speed) > 9;
    } else {
      car.offTrack = !inPitSurface && absLat > halfTrack + 0.55;
      car.onCurb =
        !inPitSurface &&
        !car.offTrack &&
        absLat > halfTrack - 0.35 &&
        absLat < halfTrack + 1.65 &&
        car.speed > 9;
    }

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

    const drsTriggered =
      this.input.drsPressed ||
      gp.drsPressed ||
      (this.settings.transmission === 'auto' && gp.rbPressed);
    const ersOvertakeTriggered =
      this.input.ersOvertakePressed || gp.ersOvertakePressed;
    car.throttle = throttleInput;
    car.braking = brakeInput;

    car.slipstream = !inPitLaneCorridor && this.checkSlipstream(car, proj);

    // =========================================================================
    // FIA DRS RULES (Lap >= 2, Dry Track, Inside DRS Zone, < 1.0s at Detection)
    // =========================================================================
    const limpMode = car.fuel <= 0.05;
    const isDryTrack = this.weatherConfig.wetness <= 0.35;
    const drsRulesAllowed =
      car.lap >= 2 && isDryTrack && !inPitLaneCorridor && !limpMode;

    if (!car.wasInDrsZone && proj.isDrsZone) {
      car.drsDetectionEligible =
        drsRulesAllowed && this.checkDrsDetectionGap(car, proj);
    } else if (!proj.isDrsZone || !drsRulesAllowed) {
      car.drsDetectionEligible = false;
    }
    car.wasInDrsZone = proj.isDrsZone;

    if (car.drsActive) {
      if (
        !proj.isDrsZone ||
        !drsRulesAllowed ||
        !car.drsDetectionEligible ||
        brakeInput > 0.12 ||
        throttleInput < 0.25 ||
        car.speed < 25
      ) {
        car.drsActive = false;
      }
    } else if (
      proj.isDrsZone &&
      drsRulesAllowed &&
      car.drsDetectionEligible &&
      drsTriggered &&
      car.speed > 26 &&
      brakeInput < 0.12 &&
      throttleInput >= 0.25
    ) {
      car.drsActive = true;
      this.audio.playDrsChirp();
    }

    // Dynamic Grass & Dirt Accumulation on Tire Treads (sticks off-track, cleans over 3-5s on asphalt)
    if (car.offTrack && !this.track.circuit.isStreetCircuit && Math.abs(car.speed) > 4) {
      const accumRate = 0.34 + Math.min(0.42, Math.abs(car.speed) * 0.011);
      car.tireDirt = Math.min(1, car.tireDirt + dt * accumRate);
    } else if (!car.offTrack && car.tireDirt > 0 && Math.abs(car.speed) > 3) {
      // Gradually scrubs off back to clean black slick rubber over ~3.5-5s of rolling on tarmac
      const cleanRate = 0.14 + Math.min(0.16, Math.abs(car.speed) * 0.0024);
      car.tireDirt = Math.max(0, car.tireDirt - dt * cleanRate);
    }

    // =========================================================================
    // TRACK LIMITS, CORNER CUTTING & FIA PENALTIES (+3s every 3 warnings)
    // =========================================================================
    if (car.offTrackStrikeCooldown > 0) {
      car.offTrackStrikeCooldown = Math.max(0, car.offTrackStrikeCooldown - dt);
    }
    if (car.offTrack && car.totalProgress >= 0 && car.pitPhase === 'none') {
      car.offTrackStrikeTimer += dt;
      const cuttingApex =
        proj.curvature * proj.lateralOffset > 0.015 && Math.abs(car.speed) > 16;
      const sustainedOffTrack =
        car.offTrackStrikeTimer > 0.75 && Math.abs(car.speed) > 28;
      if (cuttingApex || sustainedOffTrack) {
        car.lapInvalidated = true;
        if (car.offTrackStrikeCooldown <= 0) {
          car.trackLimitWarnings += 1;
          car.offTrackStrikeCooldown = 4.5;
          if (car.trackLimitWarnings % 3 === 0) {
            car.timePenaltySec += 3;
          }
        }
      }
    } else {
      car.offTrackStrikeTimer = Math.max(0, car.offTrackStrikeTimer - dt * 2.0);
    }

    // =========================================================================
    // TRANSMISSION (AUTO / MANUAL + REVERSE + NEUTRAL)
    // =========================================================================
    const speedAbs = Math.abs(car.speed);
    const speedNorm = Math.min(1, speedAbs / 92);

    if (this.settings.transmission === 'auto') {
      if (car.gear === -1) {
        if (throttleInput > 0.15) {
          car.gear = 1;
          car.reverseHoldTimer = 0;
        }
      } else if (speedAbs < 0.8 && brakeInput > 0.6 && throttleInput < 0.05) {
        car.reverseHoldTimer += dt;
        if (car.reverseHoldTimer > 0.55) {
          car.gear = -1;
          car.reverseHoldTimer = 0;
        }
      } else {
        car.reverseHoldTimer = 0;
        if (car.gear <= 0) {
          car.gear = 1;
        } else {
          const speedKmhAuto = speedAbs * 3.6;
          let targetGear = 1;
          for (let g = 1; g <= 8; g++) {
            if (speedKmhAuto < GEAR_THRESHOLDS_KMH[g]) {
              targetGear = g;
              break;
            }
            targetGear = 8;
          }
          car.gear = targetGear;
        }
      }
    } else {
      car.reverseHoldTimer = 0;
    }

    // =========================================================================
    // SEPARATE ERS (MGU-K 4.0 MJ BATTERY — HARVEST / BALANCED / HOTLAP / OVERTAKE)
    // =========================================================================
    const hotlapAutoDeploy =
      this.ersPolicy === 'hotlap' &&
      car.ersCharge > 0.15 &&
      throttleInput > 0.75 &&
      !inPitLaneCorridor &&
      !limpMode &&
      car.gear >= 1;
    const ersOvertakeActive =
      ersOvertakeTriggered &&
      car.ersCharge > 0.01 &&
      throttleInput > 0.35 &&
      !inPitLaneCorridor &&
      !limpMode &&
      car.gear >= 1;
    car.ersActive = ersOvertakeActive || hotlapAutoDeploy;
    if (ersOvertakeActive) {
      car.ersCharge = Math.max(0, car.ersCharge - 0.175 * dt);
    } else if (hotlapAutoDeploy) {
      car.ersCharge = Math.max(0, car.ersCharge - 0.075 * dt);
    } else {
      const harvestBoost = this.ersPolicy === 'harvest' ? 1.35 : 1.0;
      const regenBrake =
        car.effectiveBrake * speedNorm * 0.26 * this.careerBonuses.drsChargeMult * harvestBoost;
      const regenCoast =
        throttleInput < 0.2 && car.speed > 22 ? 0.09 * harvestBoost : 0;
      car.ersCharge = Math.min(1, car.ersCharge + (regenBrake + regenCoast) * dt);
    }
    // Keep legacy drsCharge synced to MGU-K battery for UI/HUD consumers
    car.drsCharge = car.ersCharge;

    // =========================================================================
    // PHASE 2: 3D SLOPE GRAVITY, VERTICAL COMPRESSION, THERMODYNAMICS,
    //          DYNAMIC BICYCLE MODEL & FRICTION CIRCLE
    // =========================================================================
    const isWetTrack = this.weatherConfig.wetness > 0.5;
    const compSpec = TIRE_COMPOUNDS[car.tireCompound];
    const compGrip = isWetTrack ? compSpec.wetGripMult : compSpec.gripMult;

    // 3D track slope alignment (live raycast surface normal on Real 3D GLB tracks!)
    const fxPre = Math.sin(car.yaw);
    const fzPre = Math.cos(car.yaw);
    let targetRoadPitch = 0;
    let targetRoadRoll = 0;
    if (rt && rtGround && rtGround.hit) {
      const rxPre = -fzPre;
      const rzPre = fxPre;
      const nDotF = rtGround.normal.x * fxPre + rtGround.normal.z * fzPre;
      const nDotR = rtGround.normal.x * rxPre + rtGround.normal.z * rzPre;
      targetRoadPitch = THREE.MathUtils.clamp(-Math.atan2(nDotF, rtGround.normal.y), -0.35, 0.35);
      targetRoadRoll = THREE.MathUtils.clamp(Math.atan2(nDotR, rtGround.normal.y), -0.28, 0.28);
    } else {
      const headingAlong = fxPre * proj.tangent.x + fzPre * proj.tangent.z;
      const headingAcross = fxPre * proj.right.x + fzPre * proj.right.z;
      targetRoadPitch = inPitStraightZ ? 0 : proj.slopeAngle * headingAlong;
      targetRoadRoll = inPitStraightZ ? 0 : -proj.slopeAngle * headingAcross;
    }
    car.roadPitch = THREE.MathUtils.damp(car.roadPitch, targetRoadPitch, 16, dt);
    car.roadRoll = THREE.MathUtils.damp(car.roadRoll, targetRoadRoll, 16, dt);

    // Centripetal vertical load (Eau Rouge compression > 1.0, Raidillon crest < 1.0)
    const headingAlongCur = fxPre * proj.tangent.x + fzPre * proj.tangent.z;
    car.verticalLoadMult = rt || inPitStraightZ
      ? 1.0
      : THREE.MathUtils.clamp(
          1 + (car.speed * car.speed * proj.verticalCurvature * headingAlongCur) / GRAVITY_MPS2,
          0.58,
          1.82
        );
    car.bottomingOut = THREE.MathUtils.clamp(
      (car.verticalLoadMult - 1.18) * 2.2 +
        (speedAbs > 76 ? (speedAbs - 76) * 0.02 : 0) +
        (this.settings.carSetup.rideHeight <= 3 && speedAbs > 65 ? 0.25 : 0),
      0,
      1
    );

    // Per-axle thermal & wear grip multipliers
    const frontWearAvg = (car.tireWears[0] + car.tireWears[1]) * 0.5;
    const rearWearAvg = (car.tireWears[2] + car.tireWears[3]) * 0.5;
    const frontWearFactor = 0.64 + 0.36 * Math.pow(frontWearAvg / 100, 0.72);
    const rearWearFactor = 0.64 + 0.36 * Math.pow(rearWearAvg / 100, 0.72);
    const wearFactor = (frontWearFactor + rearWearFactor) * 0.5;

    const frontThermalGrip =
      (computeThermalGripMult(car.tireTempsC[0], car.tireCompound) +
        computeThermalGripMult(car.tireTempsC[1], car.tireCompound)) *
      0.5;
    const rearThermalGrip =
      (computeThermalGripMult(car.tireTempsC[2], car.tireCompound) +
        computeThermalGripMult(car.tireTempsC[3], car.tireCompound)) *
      0.5;
    const dirtGripMult = 1.0 - car.tireDirt * 0.12;
    const baseGripMult = compGrip * dirtGripMult * this.careerBonuses.gripMult;
    const totalTireGrip = baseGripMult * wearFactor * ((frontThermalGrip + rearThermalGrip) * 0.5);

    // Carbon brake disc thermal efficiency (cold <300°C bites less, >980°C brake fade)
    const brakeThermalMult =
      car.brakeTempC < 300
        ? THREE.MathUtils.lerp(0.88, 1.0, Math.max(0, (car.brakeTempC - 180) / 120))
        : car.brakeTempC > 950
          ? THREE.MathUtils.lerp(1.0, 0.8, Math.min(1, (car.brakeTempC - 950) / 220))
          : 1.0;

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

    // Car Setup aerodynamic & mechanical coefficients
    const setup: CarSetupConfig = this.settings.carSetup;
    const fwMult = 0.78 + ((setup.frontWing - 1) / 10) * 0.46; // 0.78..1.24
    const rwMult = 0.78 + ((setup.rearWing - 1) / 10) * 0.46; // 0.78..1.24
    const setupDragMult = 0.91 + (((setup.frontWing + setup.rearWing) * 0.5 - 1) / 10) * 0.19; // 0.91..1.10
    const groundEffectMult = 1.07 - ((setup.rideHeight - 1) / 10) * 0.09; // lower ride = more downforce

    // Slope gravity force (-mg sin(pitch) slows climbs, accelerates descents)
    const slopeGravityN = -totalMassKg * GRAVITY_MPS2 * Math.sin(car.roadPitch);

    // Aerodynamic Downforce (split front/rear; DRS cuts rear downforce ~22%) & Quadratic Drag
    const frontDownforceN = 0.74 * speedAbs * speedAbs * fwMult * groundEffectMult;
    const rearDownforceN = 0.94 * speedAbs * speedAbs * rwMult * groundEffectMult * (car.drsActive ? 0.78 : 1.0);
    const aeroDownforceN = frontDownforceN + rearDownforceN;
    const drsDragMult = car.drsActive
      ? 0.855 / (1 + (this.careerBonuses.drsBoostMult - 1) * 0.12)
      : 1.0;
    const draftDragMult = car.slipstream ? 0.93 : 1.0;
    const kDrag = 1.16 * setupDragMult * drsDragMult * draftDragMult * (isWetTrack ? 1.03 : 1.0);
    const dragForceN = kDrag * car.speed * speedAbs;
    // Progressive off-track rolling resistance (FIX: never traps the car at 0 km/h in grass!)
    const rollResistBase = car.offTrack
      ? THREE.MathUtils.lerp(360, 2650, Math.min(1, speedAbs / 16)) + speedAbs * 64
      : 440;
    const rollResistN = car.speed === 0 ? 0 : Math.sign(car.speed) * rollResistBase;

    // Progressive F1 Power & Traction-Limited Torque Curve (+120 kW Overtake / +45 kW Hotlap + Fuel Mix)
    const sputterMult =
      limpMode ? 0.48 + 0.32 * Math.sin(this.elapsedTime * 18) : 1.0;
    const draftPowerBoost = car.slipstream ? 1.0 + 0.018 * this.careerBonuses.slipstreamMult : 1.0;
    const fuelMixPower = this.fuelMix === 'rich' ? 1.035 : this.fuelMix === 'lean' ? 0.965 : 1.0;
    const ersPowerAddW = ersOvertakeActive
      ? 120000 * this.careerBonuses.drsBoostMult
      : hotlapAutoDeploy
        ? 45000 * this.careerBonuses.drsBoostMult
        : 0;
    const peakPowerW =
      (890000 *
        wetSpeedMult *
        fuelMixPower *
        this.careerBonuses.topSpeedMult *
        Math.pow(this.careerBonuses.accelMult, 0.7) *
        draftPowerBoost +
        ersPowerAddW) *
      sputterMult *
      (0.92 + 0.08 * rearWearFactor);

    const staticWeightN = totalMassKg * GRAVITY_MPS2 * car.verticalLoadMult;
    const launchRamp = THREE.MathUtils.clamp(0.84 + (speedAbs / 28) * 0.16, 0.84, 1.0);
    const offTrackFactor = Math.min(0.86, 0.70 + this.careerBonuses.offTrackGripBonus);
    // Low-speed escape traction on grass so the car always pulls cleanly back to asphalt
    const lowSpeedEscapeBoost = car.offTrack
      ? THREE.MathUtils.lerp(0.22, 0, Math.min(1, speedAbs / 10))
      : 0;
    const surfaceGrip = car.offTrack ? Math.min(0.92, offTrackFactor + lowSpeedEscapeBoost) : 1.0;

    // Longitudinal weight transfer estimate from previous frame G-long (positive accel shifts weight rearward)
    const longShiftN = THREE.MathUtils.clamp(
      (car.gForceLong * totalMassKg * GRAVITY_MPS2) * 0.22,
      -4200,
      4200
    );
    const frontNormalN = Math.max(900, staticWeightN * 0.46 + frontDownforceN - longShiftN);
    const rearNormalN = Math.max(900, staticWeightN * 0.54 + rearDownforceN + longShiftN);

    const frontGripCapN = frontNormalN * 1.48 * baseGripMult * frontWearFactor * frontThermalGrip * surfaceGrip;
    // Sticky F1 rear slicks (~1.85 peak longitudinal mu) enable realistic ~2.5s 0-100 km/h launches
    const rearGripCapN = rearNormalN * 1.85 * baseGripMult * rearWearFactor * rearThermalGrip * surfaceGrip * launchRamp;
    const tractionCapN = (staticWeightN + aeroDownforceN) * 1.25 * totalTireGrip * launchRamp;

    let netLongAccel = 0;
    let wheelSpinTarget = 0;
    let driveForceUsedN = 0;
    let brakeForceUsedN = 0;
    const tcMode = this.settings.tractionAssist;

    if (car.gear === -1) {
      // Reverse Gear (-42 km/h cap)
      const revDriveInput = this.settings.transmission === 'auto'
        ? Math.max(car.effectiveBrake, car.effectiveThrottle)
        : car.effectiveThrottle;
      const revBrakeInput = this.settings.transmission === 'auto' ? 0 : car.effectiveBrake;
      if (car.speed > 0.35) {
        const decelN =
          (16200 + 1.12 * speedAbs * speedAbs) *
          wetBrakeMult *
          brakeThermalMult *
          Math.max(revDriveInput, revBrakeInput);
        brakeForceUsedN = decelN;
        netLongAccel = (-decelN - dragForceN - rollResistN + slopeGravityN) / totalMassKg;
      } else {
        const revForceN = -9800 * revDriveInput * sputterMult;
        const revBrakeN = 14000 * revBrakeInput;
        netLongAccel = (revForceN + revBrakeN - dragForceN - rollResistN + slopeGravityN) / totalMassKg;
      }
      car.speed += netLongAccel * dt;
      car.speed = Math.max(-REVERSE_MAX_MPS, car.speed);
    } else if (car.gear === 0) {
      // Neutral — free coast + brakes
      const brakeForceN =
        (16200 + 1.12 * speedAbs * speedAbs) *
        wetBrakeMult *
        brakeThermalMult *
        this.careerBonuses.brakeMult *
        car.effectiveBrake;
      brakeForceUsedN = brakeForceN;
      const brakeSign = car.speed > 0.05 ? -1 : car.speed < -0.05 ? 1 : 0;
      netLongAccel = (brakeSign * brakeForceN - dragForceN - rollResistN + slopeGravityN) / totalMassKg;
      car.speed += netLongAccel * dt;
      if (Math.abs(car.speed) < 0.15 && car.effectiveBrake > 0.2) car.speed = 0;
    } else {
      // Forward Gears 1..8 with Manual Rev Limiter, Low-RPM Bogging & TC Modes
      const gearMaxMps = (GEAR_MAX_KMH[car.gear] / 3.6) * this.careerBonuses.topSpeedMult;
      const prevMaxMps =
        car.gear > 1
          ? (GEAR_THRESHOLDS_KMH[car.gear - 1] / 3.6) * this.careerBonuses.topSpeedMult
          : 0;
      const gearRpmRatio = THREE.MathUtils.clamp(
        car.gear === 1
          ? speedAbs / Math.max(1, gearMaxMps)
          : 0.42 + ((speedAbs - prevMaxMps * 0.6) / Math.max(1, gearMaxMps - prevMaxMps * 0.6)) * 0.58,
        0.18,
        1.0
      );

      let revLimiterMult = 1.0;
      if (this.settings.transmission === 'manual' && gearRpmRatio >= 0.99) {
        revLimiterMult = 0.12 + 0.14 * Math.sin(this.elapsedTime * 95);
      } else if (this.settings.transmission === 'manual' && car.gear > 1 && gearRpmRatio < 0.48) {
        revLimiterMult = THREE.MathUtils.clamp(0.45 + (gearRpmRatio / 0.48) * 0.55, 0.45, 1.0);
      }

      const rawPowerForceN = (peakPowerW / Math.max(14.5, speedAbs)) * revLimiterMult;
      const requestedDriveN = rawPowerForceN * car.effectiveThrottle;

      // Traction Control limits excess drive torque in corners/wet
      let allowedDriveN = requestedDriveN;
      if (tcMode === 'full') {
        const cornerCap = Math.abs(car.steerAngle) > 0.12 ? 0.94 : 1.0;
        allowedDriveN = Math.min(requestedDriveN, rearGripCapN * cornerCap);
      } else if (tcMode === 'low') {
        const slipCut = Math.abs(car.slipAngleDeg) > 12 ? 0.86 : 1.08;
        allowedDriveN = Math.min(requestedDriveN, rearGripCapN * slipCut);
      }

      if (allowedDriveN > rearGripCapN && car.effectiveThrottle > 0.2) {
        wheelSpinTarget = THREE.MathUtils.clamp(
          (allowedDriveN - rearGripCapN) / Math.max(1, rearGripCapN),
          0,
          1
        );
      }

      driveForceUsedN = Math.min(tractionCapN, allowedDriveN);
      const brakeForceN =
        (16200 + 1.12 * speedAbs * speedAbs) *
        wetBrakeMult *
        brakeThermalMult *
        this.careerBonuses.brakeMult *
        car.effectiveBrake *
        (0.82 + 0.18 * totalTireGrip);
      brakeForceUsedN = brakeForceN;

      const brakeSign = car.speed < -0.05 ? 1 : -1;
      netLongAccel =
        (driveForceUsedN + brakeSign * brakeForceN - dragForceN - rollResistN + slopeGravityN) /
        totalMassKg;
      car.speed += netLongAccel * dt;

      if (this.settings.transmission === 'manual' && car.speed > gearMaxMps) {
        car.speed = THREE.MathUtils.damp(car.speed, gearMaxMps, 12, dt);
      }
      if (car.speed < 0 && car.effectiveThrottle > 0.05) {
        car.speed = Math.min(0, car.speed);
      } else if (car.speed < 0 && car.effectiveBrake > 0.2) {
        car.speed = 0;
      }
    }

    car.wheelSpinSlip = THREE.MathUtils.damp(car.wheelSpinSlip, wheelSpinTarget, 8.5, dt);
    car.gForceLong = THREE.MathUtils.damp(car.gForceLong, netLongAccel / GRAVITY_MPS2, 11, dt);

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
          ? 56.0 + this.careerBonuses.offTrackGripBonus * 26
          : 97.5 * this.careerBonuses.topSpeedMult; // ~351 km/h safety cap
    car.speed = Math.max(-REVERSE_MAX_MPS, Math.min(hardCapMps, car.speed));

    // Steering input shaping (heavy & precise at 300+ km/h)
    const combinedSteer =
      gp.connected && Math.abs(gp.steer) > 0.005 ? gp.steer : this.input.steer;
    const clampedSteer = THREE.MathUtils.clamp(combinedSteer, -1, 1);
    const progressiveSteer =
      Math.sign(clampedSteer) * (0.68 * Math.abs(clampedSteer) + 0.32 * clampedSteer * clampedSteer);
    const targetSteer = -progressiveSteer;

    const effSpeedNorm = Math.min(1, Math.abs(car.speed) / 92);
    const steerDamp =
      THREE.MathUtils.lerp(9.6, 5.4, Math.pow(effSpeedNorm, 0.85)) *
      this.careerBonuses.steerResponseMult;
    car.steerAngle = THREE.MathUtils.damp(car.steerAngle, targetSteer, steerDamp, dt);

    // Brake lockup detection (front bias 58%)
    const rawLockup =
      car.effectiveBrake > 0.72 && Math.abs(car.speed) > 22
        ? ((car.effectiveBrake - 0.72) / 0.28) *
          (0.55 + Math.abs(car.steerAngle) * 0.65) *
          (1.25 - frontThermalGrip * baseGripMult * 0.35)
        : 0;
    car.brakeLockup = THREE.MathUtils.clamp(rawLockup, 0, 1);

    // =========================================================================
    // DYNAMIC BICYCLE MODEL + COUPLED FRICTION CIRCLE (2 sub-steps for stability)
    // =========================================================================
    const frontBiasFrac = THREE.MathUtils.clamp(this.liveBrakeBias / 100, 0.5, 0.62);
    const frontBrakeShare = brakeForceUsedN * frontBiasFrac;
    const uFront = THREE.MathUtils.clamp(frontBrakeShare / Math.max(1000, frontGripCapN), 0, 0.96);
    const uRear = THREE.MathUtils.clamp(
      Math.max(driveForceUsedN, brakeForceUsedN * (1 - frontBiasFrac)) / Math.max(1000, rearGripCapN),
      0,
      0.97
    );

    // Friction circle: heavy braking robs front lateral turn-in; heavy throttle robs rear lateral grip
    const lockupPenalty = 1.0 - car.brakeLockup * 0.28;
    const trailBrakeTurnIn = car.effectiveBrake > 0.08 && car.effectiveBrake < 0.7 ? 1.05 : 1.0;
    const rearThrottleOversteer =
      tcMode === 'off' ? 0.85 : tcMode === 'low' ? 0.55 : 0.28;

    const frontLatCapN =
      frontGripCapN * Math.sqrt(Math.max(0.18, 1 - 0.72 * uFront * uFront)) * lockupPenalty * trailBrakeTurnIn;
    const rearLatCapN =
      rearGripCapN * Math.sqrt(Math.max(0.14, 1 - rearThrottleOversteer * uRear * uRear));

    const wheelbaseA = 1.76; // CG to front axle (m)
    const wheelbaseB = 1.48; // CG to rear axle (m)
    const yawInertia = 1280; // kg*m^2
    const maxSteerRad = THREE.MathUtils.lerp(0.32, 0.145, Math.pow(effSpeedNorm, 0.72));
    const deltaRad = car.steerAngle * maxSteerRad;
    const vxSafe = Math.max(5.5, Math.abs(car.speed));
    const dirSign = car.speed < -0.1 ? -1 : 1;

    if (Math.abs(car.speed) < 2.2) {
      // Smooth low-speed kinematic turning for pits & grid launches
      const lowYaw = car.steerAngle * 1.45 * (Math.abs(car.speed) / 2.2) * dirSign;
      car.yawRate = THREE.MathUtils.damp(car.yawRate, lowYaw, 10, dt);
      car.lateralVel = THREE.MathUtils.damp(car.lateralVel, 0, 10, dt);
      car.yaw = normalizeAngle(car.yaw + car.yawRate * dt);
    } else {
      const subDt = dt * 0.5;
      for (let s = 0; s < 2; s++) {
        // Three.js frame: +yaw (CCW) turns toward LEFT (-right), lateralVel is along +right (RIGHT).
        // Front axle velocity along LEFT (-right): a * yawRate - lateralVel
        // Rear axle velocity along LEFT (-right): -b * yawRate - lateralVel
        const alphaF = deltaRad - Math.atan2(wheelbaseA * car.yawRate - car.lateralVel, vxSafe) * dirSign;
        const alphaR = Math.atan2(wheelbaseB * car.yawRate + car.lateralVel, vxSafe) * dirSign;

        // Smooth Pacejka-like hyperbolic tangent saturation (positive fy = force toward LEFT / -right)
        const fyF = frontLatCapN * Math.tanh(alphaF * 4.4) * 1.05;
        const fyR = rearLatCapN * Math.tanh(alphaR * 4.8) * 1.05;

        const yawTorque = wheelbaseA * fyF - wheelbaseB * fyR;
        // Rotating frame equation along +right: dv_lat/dt = vx * yawRate - (fyF + fyR) / m
        const latAccel = vxSafe * car.yawRate * dirSign - (fyF + fyR) / totalMassKg;
        const yawAccel = yawTorque / yawInertia;

        // Natural aero stability damping + chassis balance
        const dampRate = THREE.MathUtils.lerp(4.2, 6.4, effSpeedNorm) * this.careerBonuses.slideReductionMult;
        car.yawRate += yawAccel * subDt;
        car.yawRate = THREE.MathUtils.clamp(
          car.yawRate * Math.exp(-dampRate * 0.35 * subDt),
          -2.4,
          2.4
        );
        car.lateralVel += latAccel * subDt;
        const maxLatVel = Math.max(4.5, Math.abs(car.speed) * (car.offTrack ? 0.28 : 0.22));
        car.lateralVel = THREE.MathUtils.clamp(
          car.lateralVel * Math.exp(-dampRate * 0.38 * subDt),
          -maxLatVel,
          maxLatVel
        );
        car.yaw = normalizeAngle(car.yaw + car.yawRate * subDt);
      }
    }

    // Power-oversteer kick when TC OFF/LOW and wheelspin exceeds rear grip (scaled by differential lock setup)
    if (car.wheelSpinSlip > 0.15 && Math.abs(car.steerAngle) > 0.15 && car.speed > 10) {
      const diffFactor = 0.72 + ((this.settings.carSetup.diffLock - 50) / 50) * 0.56;
      const oversteerGain =
        (tcMode === 'off' ? 1.05 : tcMode === 'low' ? 0.36 : 0.0) * diffFactor;
      car.yawRate += Math.sign(car.steerAngle) * car.wheelSpinSlip * oversteerGain * dt;
    }

    // Compute live G-forces (+latG = turning LEFT, loads RIGHT tires) & rear slip angle in degrees
    const latG = (car.yawRate * car.speed) / GRAVITY_MPS2;
    car.gForceLat = THREE.MathUtils.damp(car.gForceLat, latG, 10, dt);
    const rearSlipRad = Math.atan2(Math.abs(car.lateralVel), Math.max(4, Math.abs(car.speed)));
    car.slipAngleDeg = THREE.MathUtils.damp(
      car.slipAngleDeg,
      THREE.MathUtils.radToDeg(rearSlipRad) * Math.sign(car.lateralVel || 1),
      10,
      dt
    );

    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const rx = -fz;
    const rz = fx;

    const prevCarX = car.pos.x;
    const prevCarY = car.pos.y;
    const prevCarZ = car.pos.z;

    car.vel.set(
      fx * car.speed + rx * car.lateralVel,
      0,
      fz * car.speed + rz * car.lateralVel
    );
    car.pos.addScaledVector(car.vel, dt);

    // =========================================================================
    // 4-WHEEL TIRE & CARBON BRAKE THERMODYNAMICS
    // =========================================================================
    const ambientTempC = this.weatherConfig.wetness > 0.4 ? 18 : 29;
    const airCoolRate = 0.015 + effSpeedNorm * 0.052;
    const wetCoolBonus = this.weatherConfig.wetness * (compSpec.isWetTire ? 0.018 : 0.088);
    const latHeatLoad = Math.abs(car.gForceLat);
    // Positive gForceLat = turning LEFT -> outside tires are RIGHT (FR, RR)
    const leftSideHeatBias = car.gForceLat < -0.2 ? 1.38 : car.gForceLat > 0.2 ? 0.72 : 1.0;
    const rightSideHeatBias = car.gForceLat > 0.2 ? 1.38 : car.gForceLat < -0.2 ? 0.72 : 1.0;

    // Heat generated at front/rear left/right tires
    const cornerHeat = latHeatLoad * (compSpec.isWetTire && !isWetTrack ? 3.2 : 1.65);
    const frontBrakeHeat = car.effectiveBrake * effSpeedNorm * 14.0 + car.brakeLockup * 24.0;
    const rearTractionHeat =
      car.effectiveThrottle * effSpeedNorm * 3.8 + car.wheelSpinSlip * 18.0;
    const slideHeat = Math.min(18, Math.abs(car.slipAngleDeg) * 0.95);

    const heatInputs = [
      cornerHeat * leftSideHeatBias + frontBrakeHeat + slideHeat * 0.4,
      cornerHeat * rightSideHeatBias + frontBrakeHeat + slideHeat * 0.4,
      cornerHeat * leftSideHeatBias + rearTractionHeat + slideHeat * 0.85,
      cornerHeat * rightSideHeatBias + rearTractionHeat + slideHeat * 0.85,
    ];
    for (let i = 0; i < 4; i++) {
      const cool = (car.tireTempsC[i] - ambientTempC) * (airCoolRate + wetCoolBonus);
      car.tireTempsC[i] = THREE.MathUtils.clamp(
        car.tireTempsC[i] + (heatInputs[i] - cool) * dt,
        35,
        142
      );
    }

    // Carbon brake disc temperature (220°C ambient floor -> 1120°C incandescent peak)
    const brakeHeatIn = car.effectiveBrake * (95 + effSpeedNorm * 240);
    const brakeCoolOut = (car.brakeTempC - 210) * (0.09 + effSpeedNorm * 0.28 + this.weatherConfig.wetness * 0.14);
    car.brakeTempC = THREE.MathUtils.clamp(
      car.brakeTempC + (brakeHeatIn - brakeCoolOut) * dt,
      200,
      1150
    );
    car.brakeHeat = THREE.MathUtils.clamp((car.brakeTempC - 360) / 680, 0, 1);

    // Overall slip indicator (feeds smoke/audio/degradation)
    const cornerSlip =
      Math.min(1, Math.abs(car.slipAngleDeg) / 14) * effSpeedNorm * (car.offTrack ? 0.6 : 1.0);
    const brakeSlip =
      car.effectiveBrake * (Math.abs(car.speed) > 24 ? 0.85 : 0.18) + car.brakeLockup * 0.35;
    car.tireSlip = THREE.MathUtils.clamp(
      Math.max(cornerSlip, brakeSlip, car.wheelSpinSlip * 0.9),
      0,
      1
    );

    // Chassis roll & longitudinal weight-transfer pitch
    car.bodyRoll = THREE.MathUtils.damp(
      car.bodyRoll,
      car.gForceLat * 0.016,
      8.5,
      dt
    );
    const targetPitch =
      (car.effectiveBrake * 0.048 - car.effectiveThrottle * 0.016) *
      Math.min(1, Math.abs(car.speed) / 18);
    car.bodyPitch = THREE.MathUtils.damp(car.bodyPitch, targetPitch, 8.5, dt);

    // On Real 3D .GLB tracks: real 3D horizontal wall/barrier raycast collision + asphalt height + lap timer!
    if (rt) {
      const margin = 12;
      car.pos.x = THREE.MathUtils.clamp(car.pos.x, rt.bounds.min.x + margin, rt.bounds.max.x - margin);
      car.pos.z = THREE.MathUtils.clamp(car.pos.z, rt.bounds.min.z + margin, rt.bounds.max.z - margin);

      // Solid 3D barrier & wall collision (stops car from passing through Armco, concrete walls & buildings!)
      const wallCol = rt.resolveWallCollision(
        prevCarX,
        prevCarY,
        prevCarZ,
        car.pos.x,
        car.pos.z,
        car.yaw
      );
      if (wallCol.hit) {
        car.pos.x = wallCol.x;
        car.pos.z = wallCol.z;
        this.applyWallImpact(car, wallCol.wallYaw, wallCol.normalX, wallCol.normalZ, dt);
      }

      const postGround = rt.sampleGround(car.pos.x, car.pos.y, car.pos.z);
      if (postGround.hit) {
        car.pos.y = THREE.MathUtils.damp(car.pos.y, postGround.y + 0.03, 28, dt);
      }

      // Clear spline-based track-limit strikes on 3D GLB tracks so false "VOLTA INVALIDADA" banners never trigger
      car.lapInvalidated = false;
      car.trackLimitWarnings = 0;

      const dStart = Math.hypot(car.pos.x - rt.spawnPos.x, car.pos.z - rt.spawnPos.z);
      if (dStart > this.realTrackMaxDist) this.realTrackMaxDist = dStart;
      if (this.realTrackMaxDist > 220) this.realTrackLapArmed = true;
      if (this.realTrackLapArmed && dStart < 24 && Math.abs(car.speed) > 4) {
        const lapMs = this.raceTimeMs - car.lapStartMs;
        if (lapMs > 15000) {
          if (car.bestLapMs === null || lapMs < car.bestLapMs) {
            car.bestLapMs = lapMs;
            this.bestLapMs = lapMs;
            this.triggerRadio(`MELHOR VOLTA: ${(lapMs / 1000).toFixed(3)}s!`, 'purple', true);
          } else {
            this.triggerRadio(`VOLTA ${car.lap} CONCLUÍDA!`, 'info', true);
          }
          car.lap += 1;
          car.lapStartMs = this.raceTimeMs;
          this.currentLapStartMs = this.raceTimeMs;
          this.realTrackLapArmed = false;
          this.realTrackMaxDist = 0;
        }
      }
      return;
    }

    // Enforce FIA concrete / Monaco Armco / Pit Lane wall bounds cleanly (no free wall-riding)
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

      // 1. Non-pit side wall (inward normal = +pitSide along X)
      if (sideX < -nonPitLimit) {
        car.pos.x = -pit.pitSide * nonPitLimit;
        this.applyWallImpact(car, 0, pit.pitSide, 0, dt);
      }
      // 2. Pit garage outer wall (inward normal = -pitSide along X)
      if (sideX > outerLimit) {
        car.pos.x = pit.pitSide * outerLimit;
        this.applyWallImpact(car, 0, -pit.pitSide, 0, dt);
      }
      // 3. Pit divider wall along limiter zone (z = -58..+68)
      if (car.pos.z >= pit.limiterZStart + 2 && car.pos.z <= pit.limiterZEnd - 2) {
        const wasInPit = inPitLaneCorridor;
        if (wasInPit && sideX < pitWallAbs + 1.15) {
          car.pos.x = pit.pitSide * (pitWallAbs + 1.15);
          this.applyWallImpact(car, 0, pit.pitSide, 0, dt);
        } else if (!wasInPit && sideX > pitWallAbs - 1.15) {
          car.pos.x = pit.pitSide * (pitWallAbs - 1.15);
          this.applyWallImpact(car, 0, -pit.pitSide, 0, dt);
        }
      }
    } else if (Math.abs(postProj.lateralOffset) > baseWallLat) {
      const sign = Math.sign(postProj.lateralOffset);
      const excess = Math.abs(postProj.lateralOffset) - baseWallLat;
      car.pos.x -= postProj.right.x * sign * (excess + 0.08);
      car.pos.z -= postProj.right.z * sign * (excess + 0.08);
      const trackYaw = Math.atan2(postProj.tangent.x, postProj.tangent.z);
      this.applyWallImpact(car, trackYaw, -postProj.right.x * sign, -postProj.right.z * sign, dt);
    }

    // Track 3D road elevation smoothly (flat y=0 in pit lane, continuous interpolatedY on hills)
    const targetY = postInPitStraight ? 0 : postProj.interpolatedY;
    car.pos.y = THREE.MathUtils.damp(car.pos.y, targetY, 24, dt);

    // Drain fuel & tires
    this.drainResources(car, dt);

    // Update lap progression
    this.updateLapProgress(car, postProj);
  }

  private applyWallImpact(
    car: CarState,
    trackYaw: number,
    inwardNx: number,
    inwardNz: number,
    dt: number
  ) {
    const absSpeed = Math.abs(car.speed);
    // Directional check: only penalize velocity pushing INTO the wall (never trap player reversing/steering out!)
    const vIntoWall = -(car.vel.x * inwardNx + car.vel.z * inwardNz);
    if (vIntoWall <= 0.35) {
      return;
    }

    const angleDiff = normalizeAngle(trackYaw - car.yaw);
    const sinImpact = Math.abs(Math.sin(angleDiff));

    if (absSpeed > 1.8) {
      const scrapeLoss = 1 - Math.min(0.45, (0.65 + sinImpact * 1.4) * dt);
      const impactDrop = sinImpact > 0.25 ? Math.max(0.45, 1 - sinImpact * 0.48) : 1.0;
      const nextAbs = Math.max(1.2, absSpeed * scrapeLoss * impactDrop);
      car.speed = Math.sign(car.speed) * nextAbs;
      car.tireSlip = Math.max(car.tireSlip, Math.min(1, 0.3 + sinImpact * 0.55));

      _v2.set(car.pos.x, car.pos.y + 0.32, car.pos.z);
      this.particles.emitSparks(_v2, car.vel, sinImpact > 0.35 ? 6 : 2);
    }

    // Gentle wall bounce along inward normal
    car.lateralVel *= 0.25;
    if (absSpeed > 4.0 && sinImpact > 0.08) {
      const rightX = -Math.cos(car.yaw);
      const rightZ = Math.sin(car.yaw);
      const pushSide = Math.sign(inwardNx * rightX + inwardNz * rightZ);
      car.yaw = normalizeAngle(car.yaw - pushSide * 0.03 * sinImpact);
    }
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

    const isWetTrack = this.weatherConfig.wetness > 0.5;
    const aiCompSpec = TIRE_COMPOUNDS[car.tireCompound];
    const aiCompGrip = isWetTrack ? aiCompSpec.wetGripMult : aiCompSpec.gripMult;
    const aiWearFactor = 0.64 + 0.36 * Math.pow(car.tireWear / 100, 0.72);
    const aiTireGrip = aiCompGrip * aiWearFactor;

    const cornerSpeedLimit = THREE.MathUtils.clamp(
      (1.06 / (maxCurv + 0.0088)) * aiTireGrip,
      24,
      91
    );

    car.slipstream = this.checkSlipstream(car, proj);

    // Authentic FIA DRS Rules for AI (Lap >= 2, dry track, inside zone, < 1.0s at detection)
    const aiDrsAllowed = car.lap >= 2 && this.weatherConfig.wetness <= 0.35;
    if (!car.wasInDrsZone && proj.isDrsZone) {
      car.drsDetectionEligible = aiDrsAllowed && this.checkDrsDetectionGap(car, proj);
    } else if (!proj.isDrsZone || !aiDrsAllowed) {
      car.drsDetectionEligible = false;
    }
    car.wasInDrsZone = proj.isDrsZone;
    car.drsActive =
      proj.isDrsZone &&
      aiDrsAllowed &&
      car.drsDetectionEligible &&
      maxCurv < 0.0038 &&
      car.speed > 52;

    const aiWetPace = isWetTrack ? (aiCompSpec.isWetTire ? 0.94 : 0.88) : 1.0;
    const topSpeed =
      89.2 *
      aiWetPace *
      car.aiBaseSpeedFactor *
      (0.95 + 0.05 * aiTireGrip) *
      (car.drsActive ? 1.045 : 1.0) *
      (car.slipstream ? 1.028 : 1.0);

    const targetSpeed = Math.min(
      topSpeed,
      cornerSpeedLimit * aiWetPace * (0.92 + car.aiBaseSpeedFactor * 0.08)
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
    const aiHalfTrack = this.track.trackWidth * 0.5;
    const aiWallLimit =
      (this.track.circuit.isStreetCircuit ? aiHalfTrack + 1.65 : aiHalfTrack + 4.35) - 1.05;
    if (Math.abs(postProj.lateralOffset) > aiWallLimit) {
      const sign = Math.sign(postProj.lateralOffset);
      const excess = Math.abs(postProj.lateralOffset) - aiWallLimit;
      car.pos.x -= postProj.right.x * sign * (excess + 0.05);
      car.pos.z -= postProj.right.z * sign * (excess + 0.05);
    }
    const aiAlong = fx * postProj.tangent.x + fz * postProj.tangent.z;
    const aiAcross = fx * postProj.right.x + fz * postProj.right.z;
    car.roadPitch = THREE.MathUtils.damp(car.roadPitch, postProj.slopeAngle * aiAlong, 16, dt);
    car.roadRoll = THREE.MathUtils.damp(car.roadRoll, -postProj.slopeAngle * aiAcross, 16, dt);
    car.pos.y = THREE.MathUtils.damp(car.pos.y, postProj.interpolatedY, 24, dt);

    this.drainResources(car, dt);
    this.updateLapProgress(car, postProj);
  }

  private checkDrsDetectionGap(car: CarState, proj: TrackProjection): boolean {
    const maxGapDist = Math.max(24, Math.abs(car.speed) * 1.0);
    const maxGapDistSq = (maxGapDist + 8) * (maxGapDist + 8);
    for (const other of this.cars) {
      if (other === car || other.pitPhase !== 'none') continue;
      // Check progress gap first (accurate even around sweeping curves)
      const progDelta = other.totalProgress - car.totalProgress;
      if (progDelta > 0.0005 && progDelta * this.track.totalLength <= maxGapDist) {
        return true;
      }
      const dx = other.pos.x - car.pos.x;
      const dz = other.pos.z - car.pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= maxGapDistSq) {
        const fwd = dx * proj.tangent.x + dz * proj.tangent.z;
        if (fwd > 2.5 && fwd <= maxGapDist) {
          return true;
        }
      }
    }
    return false;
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
    // Symmetric 2D SAT (Separating Axis Theorem) OBB collision resolution
    const halfWid = 1.06; // 2.12m F1 width
    const halfLen = 2.425; // 4.85m F1 length
    const maxRadiusSq = (halfLen * 2.3) * (halfLen * 2.3);

    for (let i = 0; i < this.cars.length; i++) {
      const a = this.cars[i];
      if (a.pitPhase === 'box') continue;
      const afx = Math.sin(a.yaw);
      const afz = Math.cos(a.yaw);
      const arx = -afz;
      const arz = afx;

      for (let j = i + 1; j < this.cars.length; j++) {
        const b = this.cars[j];
        if (b.pitPhase === 'box') continue;
        // Don't collide cars on different sides of the pit wall
        if ((a.pitPhase === 'lane') !== (b.pitPhase === 'lane')) continue;

        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq > maxRadiusSq || distSq < 0.0001) continue;

        const bfx = Math.sin(b.yaw);
        const bfz = Math.cos(b.yaw);
        const brx = -bfz;
        const brz = bfx;

        let minOverlap = Infinity;
        let nx = 0;
        let nz = 0;
        let separated = false;

        for (let axisIdx = 0; axisIdx < 4; axisIdx++) {
          let ux = 0;
          let uz = 0;
          if (axisIdx === 0) {
            ux = afx;
            uz = afz;
          } else if (axisIdx === 1) {
            ux = arx;
            uz = arz;
          } else if (axisIdx === 2) {
            ux = bfx;
            uz = bfz;
          } else {
            ux = brx;
            uz = brz;
          }

          const distProj = Math.abs(dx * ux + dz * uz);
          const ra =
            halfLen * Math.abs(afx * ux + afz * uz) +
            halfWid * Math.abs(arx * ux + arz * uz);
          const rb =
            halfLen * Math.abs(bfx * ux + bfz * uz) +
            halfWid * Math.abs(brx * ux + brz * uz);
          const overlap = ra + rb - distProj;
          if (overlap <= 0) {
            separated = true;
            break;
          }
          if (overlap < minOverlap) {
            minOverlap = overlap;
            const sign = dx * ux + dz * uz >= 0 ? 1 : -1;
            nx = ux * sign;
            nz = uz * sign;
          }
        }

        if (separated) continue;

        // Symmetric MTV positional separation
        const push = minOverlap * 0.52;
        a.pos.x -= nx * push;
        a.pos.z -= nz * push;
        b.pos.x += nx * push;
        b.pos.z += nz * push;

        // Equal-mass momentum exchange along contact normal (true velocity projection)
        const vax = afx * a.speed + arx * a.lateralVel;
        const vaz = afz * a.speed + arz * a.lateralVel;
        const vbx = bfx * b.speed + brx * b.lateralVel;
        const vbz = bfz * b.speed + brz * b.lateralVel;
        const relVn = (vbx - vax) * nx + (vbz - vaz) * nz;

        if (relVn < 0) {
          const restitution = 0.25;
          const jImp = -(1 + restitution) * relVn * 0.5;
          const impX = nx * jImp;
          const impZ = nz * jImp;

          const dSpeedA = -(impX * afx + impZ * afz);
          const dSpeedB = impX * bfx + impZ * bfz;
          a.speed = THREE.MathUtils.clamp(a.speed + dSpeedA * 0.85, -REVERSE_MAX_MPS, 110);
          b.speed = THREE.MathUtils.clamp(b.speed + dSpeedB * 0.85, -REVERSE_MAX_MPS, 110);

          // Moderate yaw torque when clipped off-center
          const torqueA = THREE.MathUtils.clamp((dx * -impZ - dz * -impX) * 0.012, -1.1, 1.1);
          const torqueB = THREE.MathUtils.clamp((dx * impZ - dz * impX) * 0.012, -1.1, 1.1);
          a.yawRate = THREE.MathUtils.clamp(a.yawRate + torqueA, -2.5, 2.5);
          b.yawRate = THREE.MathUtils.clamp(b.yawRate + torqueB, -2.5, 2.5);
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
        car.lapStartMs = this.raceTimeMs;
        car.lapInvalidated = false;
        if (car.isPlayer) {
          this.currentLapStartMs = this.raceTimeMs;
          this.sectorStartMs = this.raceTimeMs;
          this.currentSector = 1;
        }
      } else {
        const lapDuration = this.raceTimeMs - car.lapStartMs;
        if (
          this.phase === 'racing' &&
          lapDuration > 8000 &&
          !car.lapInvalidated &&
          (car.bestLapMs === null || lapDuration < car.bestLapMs)
        ) {
          car.bestLapMs = lapDuration;
          if (car.isPlayer) {
            this.bestLapMs = lapDuration;
            this.bestLapCpOffsets.set(this.currentLapCpOffsets);
            if (this.settings.sessionMode === 'timetrial' && this.ghostRecCount > 2) {
              this.ghostBestSamples.set(this.ghostRecSamples.subarray(0, this.ghostRecCount * 5));
              this.ghostBestCount = this.ghostRecCount;
            }
            this.triggerRadio('VOLTA MAIS RÁPIDA PESSOAL! ÓTIMO RITMO.', 'purple', true);
          }
        }
        car.lapStartMs = this.raceTimeMs;
        car.lapInvalidated = false;
        if (car.isPlayer && this.phase === 'racing') {
          this.recordPlayerSector(2);
          this.currentLapStartMs = this.raceTimeMs;
          this.currentSector = 1;
          this.currentLapCpOffsets.fill(-1);
          this.ghostRecCount = 0;
          this.ghostPlaybackTimer = 0;

          // Finish One-Shot Qualifying lap -> calculate real grid position vs simulated AI times!
          if (this.isQualifying) {
            const refPoleMs = (this.track.totalLength / 63.5) * 1000 * (this.weatherConfig.wetness > 0.5 ? 1.08 : 1.0);
            const playerTime = lapDuration > 8000 && !car.lapInvalidated ? lapDuration : refPoleMs * 1.12;
            let beatsCount = 0;
            for (const ai of this.cars) {
              if (ai.isPlayer) continue;
              const aiQualiMs = refPoleMs / ai.aiBaseSpeedFactor * (0.992 + Math.random() * 0.018);
              ai.bestLapMs = Math.round(aiQualiMs);
              if (playerTime < aiQualiMs) beatsCount += 1;
            }
            this.qualiGridPosition = Math.max(1, Math.min(8, 8 - beatsCount));
            this.qualiCompleted = true;
            this.phase = 'finished';
            this.audio.silence();
            this.triggerRadio(
              this.qualiGridPosition === 1
                ? 'POLE POSITION! EXCELENTE VOLTA!'
                : `CLASSIFICADO EM P${this.qualiGridPosition} PARA O GRID.`,
              this.qualiGridPosition <= 3 ? 'purple' : 'info',
              true
            );
            this.emitTelemetry();
          }
        }
        car.lap += 1;
        if (
          this.settings.sessionMode !== 'timetrial' &&
          !this.isQualifying &&
          car.lap > totalLaps &&
          car.finishTime === null
        ) {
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

    // Record exact timestamp at 32 micro-checkpoints per lap for rock-solid gap timing
    if (this.phase === 'racing' && car.totalProgress >= 0) {
      const stepIdx = Math.min(
        CP_BUFFER_SIZE - 1,
        Math.floor(car.totalProgress * CP_PER_LAP)
      );
      if (stepIdx > car.lastCpStep) {
        const prevStep = car.lastCpStep;
        const prevTime = prevStep >= 0 ? car.cpTimes[prevStep] : this.raceTimeMs;
        const span = Math.max(1, stepIdx - prevStep);
        for (let s = prevStep + 1; s <= stepIdx; s++) {
          const frac = (s - prevStep) / span;
          const stamp = prevTime + (this.raceTimeMs - prevTime) * frac;
          car.cpTimes[s] = stamp;
          if (car.isPlayer) {
            const slot = s % CP_PER_LAP;
            const relMs = Math.max(0, stamp - this.currentLapStartMs);
            this.currentLapCpOffsets[slot] = relMs;
            if (this.bestLapCpOffsets[slot] >= 0) {
              this.deltaBestSec = Number(((relMs - this.bestLapCpOffsets[slot]) / 1000).toFixed(3));
            } else if (this.isQualifying) {
              const targetLapMs = (this.track.totalLength / 63.5) * 1000;
              const expectedMs = ((slot + 1) / CP_PER_LAP) * targetLapMs;
              this.deltaBestSec = Number(((relMs - expectedMs) / 1000).toFixed(3));
            }
          }
        }
        car.lastCpStep = stepIdx;
      }
    }
  }

  private syncCarVisuals(car: CarState, dt: number) {
    const rig = car.rig;
    rig.root.position.copy(car.pos);
    rig.root.rotation.order = 'YXZ';
    if (this.phase === 'menu') {
      rig.root.rotation.set(0, car.yaw, 0);
    } else {
      // Negative X rotation lifts nose UP (+Z forward, right-hand rule around +X)
      rig.root.rotation.set(-car.roadPitch, car.yaw, car.roadRoll);
    }

    rig.bodyTiltGroup.rotation.z = car.bodyRoll;
    rig.bodyTiltGroup.rotation.x = car.bodyPitch;
    const rumbleBounce = car.offTrack && car.speed > 5
      ? Math.sin(this.elapsedTime * 55) * 0.025
      : car.onCurb
        ? Math.sin(this.elapsedTime * 72) * 0.018
        : 0;
    if (car.pitPhase !== 'box') {
      rig.bodyTiltGroup.position.y = rumbleBounce - car.bottomingOut * 0.022;
    }

    const visualSteer = car.steerAngle * 0.42;
    car.wheelSpin += (car.speed / 0.365) * dt;
    rig.setWheelMotion(car.wheelSpin, visualSteer);
    rig.setSteeringAnimation(
      car.steerAngle,
      car.isPlayer ? this.shiftDir : 0,
      car.isPlayer ? this.shiftPulse : 0
    );
    if (car.isPlayer) {
      this.syncCameraVisibilityFlags();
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

      // 1. Titanium underbody sparks at high speeds (>245 km/h), riding curbs, or valley bottoming-out (Eau Rouge)
      if ((speedKmh > 245 || car.bottomingOut > 0.35 || (car.onCurb && speedKmh > 130)) && this.sparkAccum > sparkInterval) {
        const sparkChance =
          (car.onCurb ? 0.6 : car.bottomingOut > 0.35 ? 0.85 : (speedKmh - 240) / 140) *
          Math.min(1.4, density);
        if (Math.random() < sparkChance * (car.isPlayer ? 0.95 : 0.45)) {
          _v1.set(car.pos.x - fx * 1.85, car.pos.y + 0.07, car.pos.z - fz * 1.85);
          const sparkCount = Math.max(
            1,
            Math.round((car.bottomingOut > 0.45 ? 5 : car.isPlayer ? 3 : 2) * density)
          );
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

      // 3. Dry tire smoke & persistent Skidmarks under heavy braking, worn tires, or hard cornering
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

      if (
        !isWetTrack &&
        !car.offTrack &&
        Math.abs(car.speed) > 12 &&
        (car.brakeLockup > 0.25 || car.tireSlip > 0.62) &&
        this.skidAccum > 0.045
      ) {
        const skidAxleDist = car.brakeLockup > 0.25 ? 1.52 : -1.42;
        for (const side of [-1, 1]) {
          this.track.addSkidmark(
            car.pos.x + fx * skidAxleDist + rx * side * 0.94,
            car.pos.y,
            car.pos.z + fz * skidAxleDist + rz * side * 0.94,
            car.yaw,
            Math.max(car.brakeLockup, car.tireSlip)
          );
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

    this.skidAccum += dt;
    if (this.sparkAccum > sparkInterval) this.sparkAccum = 0;
    if (this.smokeAccum > smokeInterval) this.smokeAccum = 0;
    if (this.dustAccum > dustInterval) this.dustAccum = 0;
    if (this.sprayAccum > sprayInterval) this.sprayAccum = 0;
    if (this.slipstreamAccum > 0.024) this.slipstreamAccum = 0;
    if (this.heatHazeAccum > 0.036) this.heatHazeAccum = 0;
    if (this.skidAccum > 0.045) this.skidAccum = 0;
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
        const slopeLookY = Math.tan(p.roadPitch) * chaseLookDist;
        _camTargetLook.set(
          _camTargetPos.x + fx * chaseLookDist + rx * (p.steerAngle * 0.9),
          _camTargetPos.y - chaseDrop + slopeLookY - this.camPitchOffset * 0.95,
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
      } else if (this.cameraMode === 'cockpit') {
        // Authentic Driver Eye-Line Cockpit Camera inside the Halo with subtle Look-to-Apex!
        const speedNorm = Math.min(1, p.speed / 92);
        this._cockpitEuler.set(-p.roadPitch - p.bodyPitch * 0.45, p.yaw, p.roadRoll + p.bodyRoll * 0.35);
        this._cockpitLocalOffset.set(0, 0.9 + this.camHeaveOffset * 0.45, 0.08);
        this._cockpitLocalOffset.applyEuler(this._cockpitEuler);
        _camTargetPos.set(
          p.pos.x + this._cockpitLocalOffset.x,
          p.pos.y + this._cockpitLocalOffset.y,
          p.pos.z + this._cockpitLocalOffset.z
        );

        const fx = Math.sin(p.yaw);
        const fz = Math.cos(p.yaw);
        const rx = -fz;
        const rz = fx;
        const lookDist = 22.0;
        const apexShift = -p.steerAngle * 1.15;
        const slopeLookY = Math.tan(p.roadPitch) * lookDist;
        _camTargetLook.set(
          _camTargetPos.x + fx * lookDist + rx * apexShift,
          _camTargetPos.y - 2.15 + slopeLookY - this.camPitchOffset * 0.65,
          _camTargetPos.z + fz * lookDist + rz * apexShift
        );
        const isLandscape = this.camera.aspect >= 1.0;
        targetFov = (isLandscape ? 68 : 74) + speedNorm * 2.5 + (p.drsActive ? 1.0 : 0);
        this.camRoll = THREE.MathUtils.damp(
          this.camRoll,
          p.roadRoll * 0.35 - p.steerAngle * speedNorm * 0.025,
          9,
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
          p.pos.x - fx * (0.62 - forwardSurge) + rx * gForceLeanX,
          p.pos.y + 1.35 + vibY - this.camPitchOffset * 0.035,
          p.pos.z - fz * (0.62 - forwardSurge) + rz * gForceLeanX
        );
        const tcamLookDist = 18.0;
        const tcamDrop = tcamLookDist * Math.tan(THREE.MathUtils.degToRad(13.5));
        const slopeLookY = Math.tan(p.roadPitch) * tcamLookDist;
        _camTargetLook.set(
          _camTargetPos.x + fx * tcamLookDist + rx * lookShift,
          _camTargetPos.y - tcamDrop + slopeLookY - p.bodyPitch * 1.4 - this.camPitchOffset * 0.78 + vibY * 0.35,
          _camTargetPos.z + fz * tcamLookDist + rz * lookShift
        );

        const isLandscape = this.camera.aspect >= 1.0;
        const baseTcamFov = isLandscape ? 70 : 74 + (1 - this.camera.aspect) * 10;
        targetFov = baseTcamFov + speedNorm * 3.0 + (p.drsActive ? 1.0 : 0);
        this.camRoll = THREE.MathUtils.damp(
          this.camRoll,
          -p.steerAngle * speedNorm * 0.034,
          8,
          dt
        );
      }

      // Instant Look-Back Rear Mirror Camera (no lerp lag)
      const lookBackActive =
        (this.phase === 'racing' || this.phase === 'countdown') &&
        (this.input.lookBackPressed || this.lastGamepadPoll.lookBackPressed);

      if (lookBackActive) {
        const fx = Math.sin(p.yaw);
        const fz = Math.cos(p.yaw);
        const isChase = this.cameraMode === 'chase';
        const camDistFwd = isChase ? 4.8 : 0.45;
        const camHeight = p.pos.y + (isChase ? 1.85 : 1.38);
        const backSlopeY = -Math.tan(p.roadPitch) * 22.0;
        this.camPos.set(
          p.pos.x + fx * camDistFwd,
          camHeight,
          p.pos.z + fz * camDistFwd
        );
        this.camLook.set(
          p.pos.x - fx * 22.0,
          p.pos.y + 0.9 + backSlopeY,
          p.pos.z - fz * 22.0
        );
        this.camFov = this.camera.aspect >= 1.0 ? 72 : 76;
        this.camRoll = 0;
        this.gridSweepActive = false;
      } else if (this.gridSweepActive) {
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

    // Snap shadow camera to world texel grid (tighter 25m frustum in Cockpit/T-Cam for razor-sharp Halo shadows!)
    const frustum = this.cameraMode === 'chase' ? 36 : 25;
    if (this.sunLight.shadow.camera.right !== frustum) {
      this.sunLight.shadow.camera.left = -frustum;
      this.sunLight.shadow.camera.right = frustum;
      this.sunLight.shadow.camera.top = frustum;
      this.sunLight.shadow.camera.bottom = -frustum;
      this.sunLight.shadow.camera.updateProjectionMatrix();
    }
    const mapSize = this.activeTierSpec.shadowMapSize;
    const texelWorld = (frustum * 2) / mapSize;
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

    // Real-Time 3D Virtual Rear-View Mirror (rendered cleanly via WebGL scissor viewport)
    const lookBackActive =
      this.input.lookBackPressed || this.lastGamepadPoll.lookBackPressed;
    const showMirror =
      this.settings.virtualMirror &&
      !this.showroomModeActive &&
      (this.phase === 'racing' || this.phase === 'countdown') &&
      (this.cameraMode === 'cockpit' || this.cameraMode === 'tcam') &&
      !lookBackActive &&
      this.width >= this.height;
    this.virtualMirrorActive = showMirror;

    if (showMirror && !this.isSoftwareGl) {
      const p = this.playerCar;
      const fx = Math.sin(p.yaw);
      const fz = Math.cos(p.yaw);
      const mirrorW = Math.max(180, Math.min(300, Math.round(this.width * 0.24)));
      const mirrorH = 54;
      const mirrorX = Math.round((this.width - mirrorW) * 0.5);
      const mirrorY = Math.max(0, this.height - mirrorH - 10);

      this._mirrorCamPos.set(p.pos.x - fx * 0.9, p.pos.y + 1.08, p.pos.z - fz * 0.9);
      this._mirrorCamLook.set(
        p.pos.x - fx * 28.0,
        p.pos.y + 0.85 - Math.tan(p.roadPitch) * 28.0,
        p.pos.z - fz * 28.0
      );
      this.reflectionCamera.fov = 52;
      this.reflectionCamera.aspect = mirrorW / mirrorH;
      this.reflectionCamera.position.copy(this._mirrorCamPos);
      this.reflectionCamera.lookAt(this._mirrorCamLook);
      this.reflectionCamera.updateProjectionMatrix();

      const prevAutoClear = this.renderer.autoClear;
      const prevPlayerVis = p.rig.root.visible;
      const prevSkyPos = this.sky.skyMesh.position.clone();

      p.rig.root.visible = false;
      this.sky.skyMesh.position.copy(this._mirrorCamPos);
      this.renderer.autoClear = true;
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(mirrorX, mirrorY, mirrorW, mirrorH);
      this.renderer.setScissor(mirrorX, mirrorY, mirrorW, mirrorH);
      this.renderer.render(this.scene, this.reflectionCamera);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.width, this.height);
      this.renderer.autoClear = prevAutoClear;
      this.sky.skyMesh.position.copy(prevSkyPos);
      p.rig.root.visible = prevPlayerVis;
    }
  }

  private computeCarGearAndRpm(car: CarState): { gear: number; rpmRatio: number } {
    const absSpeedKmh = Math.abs(car.speed) * 3.6;
    if (car.gear === -1) {
      const rT = THREE.MathUtils.clamp(absSpeedKmh / 42, 0, 1);
      return { gear: -1, rpmRatio: THREE.MathUtils.lerp(0.28, 0.78, rT) };
    }
    if (car.gear === 0) {
      return { gear: 0, rpmRatio: THREE.MathUtils.lerp(0.24, 0.94, car.effectiveThrottle) };
    }
    if (car.isPlayer && this.settings.transmission === 'manual') {
      const gear = Math.max(1, Math.min(8, car.gear));
      const maxKmh = GEAR_MAX_KMH[gear] * this.careerBonuses.topSpeedMult;
      const lowKmh = gear === 1 ? 0 : GEAR_THRESHOLDS_KMH[gear - 1] * 0.62 * this.careerBonuses.topSpeedMult;
      const localT = THREE.MathUtils.clamp((absSpeedKmh - lowKmh) / Math.max(1, maxKmh - lowKmh), 0, 1);
      const baseRpm = THREE.MathUtils.lerp(gear === 1 ? 0.24 : 0.44, 0.995, localT);
      return { gear, rpmRatio: Math.min(1, baseRpm + car.wheelSpinSlip * 0.24) };
    }
    if (absSpeedKmh < 3) {
      return { gear: 1, rpmRatio: Math.min(1, 0.24 + car.wheelSpinSlip * 0.35) };
    }
    let gear = 1;
    for (let g = 1; g <= 8; g++) {
      if (absSpeedKmh < GEAR_THRESHOLDS_KMH[g]) {
        gear = g;
        break;
      }
      gear = 8;
    }
    const low = GEAR_THRESHOLDS_KMH[gear - 1];
    const high = GEAR_THRESHOLDS_KMH[gear];
    const localT = THREE.MathUtils.clamp((absSpeedKmh - low) / (high - low), 0, 1);
    const rpmRatio = Math.min(
      1,
      THREE.MathUtils.lerp(gear === 1 ? 0.28 : 0.58, 0.985, localT) + car.wheelSpinSlip * 0.2
    );
    return { gear, rpmRatio };
  }

  private computeStandings(): RaceDriverStanding[] {
    const totalLaps = this.settings.totalLaps;
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finishTime !== null && b.finishTime !== null) {
        return a.finishTime + a.timePenaltySec * 1000 - (b.finishTime + b.timePenaltySec * 1000);
      }
      if (a.finishTime !== null) return -1;
      if (b.finishTime !== null) return 1;
      return b.totalProgress - a.totalProgress;
    });

    const leader = sorted[0];
    const leaderProgress = leader?.totalProgress ?? 0;
    const leaderStepF = Math.max(0, leaderProgress * CP_PER_LAP);
    const leaderFinishTotal =
      leader?.finishTime !== null && leader?.finishTime !== undefined
        ? leader.finishTime + leader.timePenaltySec * 1000
        : null;

    return sorted.map((c, idx) => {
      let gapSeconds = 0;
      if (idx > 0 && leader) {
        if (c.finishTime !== null && leaderFinishTotal !== null) {
          gapSeconds = Math.max(
            0,
            (c.finishTime + c.timePenaltySec * 1000 - leaderFinishTotal) / 1000
          );
        } else if (c.totalProgress >= 0 && leaderProgress >= 0) {
          const cStepF = c.totalProgress * CP_PER_LAP;
          const cStep = Math.min(CP_BUFFER_SIZE - 1, Math.floor(cStepF));
          const frac = cStepF - cStep;
          const t0 = leader.cpTimes[cStep];
          const t1 = cStep + 1 < CP_BUFFER_SIZE ? leader.cpTimes[cStep + 1] : -1;
          if (t0 >= 0 && t1 >= 0) {
            const leaderAtPos = t0 + (t1 - t0) * frac;
            gapSeconds = Math.max(0, (this.raceTimeMs - leaderAtPos) / 1000);
          } else if (t0 >= 0 && leaderStepF > cStep + 0.05) {
            const span = leaderStepF - cStep;
            const remaining = Math.max(0, span - frac);
            gapSeconds = Math.max(
              0,
              ((this.raceTimeMs - t0) * (remaining / span)) / 1000
            );
          } else {
            const distMeters = Math.max(
              0,
              (leaderProgress - c.totalProgress) * this.track.totalLength
            );
            gapSeconds = distMeters / 58;
          }
        } else {
          const distMeters = Math.max(
            0,
            (leaderProgress - c.totalProgress) * this.track.totalLength
          );
          gapSeconds = distMeters / 58;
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
        bestLapMs: c.bestLapMs,
        timePenaltySec: c.timePenaltySec,
      };
    });
  }

  private emitTelemetry() {
    const p = this.playerCar;
    const totalLaps = this.settings.totalLaps;
    const speedKmh = Math.round(Math.abs(p.speed) * 3.6);
    const { gear, rpmRatio } = this.computeCarGearAndRpm(p);
    const standings = this.computeStandings();
    const playerStanding = standings.find((s) => s.isPlayer);
    const playerPos = playerStanding ? playerStanding.position : 6;
    const proj = this.track.projectPoint(p.pos, p.sampleIndex);

    // Session fastest lap across all 8 cars
    let sessionFastestLapMs: number | null = null;
    let sessionFastestLapDriverId: string | null = null;
    for (const c of this.cars) {
      if (c.bestLapMs !== null && (sessionFastestLapMs === null || c.bestLapMs < sessionFastestLapMs)) {
        sessionFastestLapMs = c.bestLapMs;
        sessionFastestLapDriverId = c.id;
      }
    }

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
    const rx = -fz;
    const rz = fx;
    const wrongWay =
      p.pitPhase === 'none' &&
      p.speed > 6 &&
      fx * proj.tangent.x + fz * proj.tangent.z < -0.45;

    // Proximity radar contacts in player's local frame (+relLatM = right, +relFwdM = ahead)
    const radarContacts: RadarContact[] = [];
    if (this.phase === 'racing' || this.phase === 'countdown') {
      for (const c of this.cars) {
        if (c.isPlayer || c.pitPhase === 'box') continue;
        const dx = c.pos.x - p.pos.x;
        const dz = c.pos.z - p.pos.z;
        const relFwdM = dx * fx + dz * fz;
        const relLatM = dx * rx + dz * rz;
        if (Math.abs(relFwdM) <= 10.5 && Math.abs(relLatM) <= 5.5) {
          radarContacts.push({
            id: c.id,
            relLatM: Number(relLatM.toFixed(2)),
            relFwdM: Number(relFwdM.toFixed(2)),
            color: c.cssColor,
          });
        }
      }
    }

    const pitLimiterActive =
      p.pitPhase === 'lane' || (p.pitPhase === 'exit' && this.isInPitLimiter(p));
    const limpMode = p.fuel <= 0.05 && p.pitPhase !== 'box';

    const drsAvailable =
      this.phase === 'racing' &&
      !p.drsActive &&
      !pitLimiterActive &&
      !limpMode &&
      p.pitPhase !== 'box' &&
      p.lap >= 2 &&
      this.weatherConfig.wetness <= 0.35 &&
      proj.isDrsZone &&
      p.drsDetectionEligible &&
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
        ? this.countdownRevRatio
        : p.pitPhase === 'box'
          ? 0.22
          : rpmRatio;
    const rpm = Math.round(3500 + effectiveRpmRatio * 14500);
    const ersEnergyMj = Number((p.ersCharge * 4.0).toFixed(1));
    const ersBatteryPct = Math.round(p.ersCharge * 100);
    const ersMode: ErsMode = p.ersActive
      ? 'OVERTAKE'
      : p.braking > 0.12 || p.throttle < 0.2
        ? 'CHARGING'
        : 'DEPLOYING';
    const playerHeadingDeg = Math.round((Math.atan2(-fx, fz) * 180) / Math.PI);

    const displayGear =
      this.phase === 'menu'
        ? 0
        : p.gear === -1
          ? -1
          : p.gear === 0
            ? 0
            : speedKmh < 1 && p.throttle < 0.05 && this.phase !== 'countdown' && this.settings.transmission === 'auto'
              ? 0
              : gear;

    this.onTelemetry({
      phase: this.phase,
      circuitId: this.track.circuit.id,
      circuitName: this.track.circuit.name,
      weather: this.settings.weather,
      speedKmh,
      gear: displayGear,
      transmission: this.settings.transmission,
      rpm,
      rpmRatio: effectiveRpmRatio,
      throttle: Number(p.throttle.toFixed(2)),
      brake: Number(p.braking.toFixed(2)),
      ersEnergyMj,
      ersBatteryPct,
      ersActive: p.ersActive,
      ersMode,
      playerHeadingDeg,
      tireDirt: Number(p.tireDirt.toFixed(2)),
      wheelSpin: Number(p.wheelSpinSlip.toFixed(2)),
      currentSector: this.currentSector,
      sectorTimesMs: [...this.sectorTimesMs] as [number | null, number | null, number | null],
      sectorStatus: [...this.sectorStatus] as [SectorStatus, SectorStatus, SectorStatus],
      position: playerPos,
      totalCars: this.cars.length,
      lap: Math.min(totalLaps, p.lap),
      totalLaps,
      drsAvailable,
      drsActive: p.drsActive,
      drsInZone: proj.isDrsZone,
      drsDetectionLocked: p.drsDetectionEligible,
      drsCharge: p.ersCharge,
      slipstream: p.slipstream,
      offTrack: p.offTrack,
      onCurb: p.onCurb,
      trackLimitWarnings: p.trackLimitWarnings,
      timePenaltySec: p.timePenaltySec,
      lapInvalidated: p.lapInvalidated,
      sessionFastestLapMs,
      sessionFastestLapDriverId,
      radarContacts,
      isQualifying: this.isQualifying,
      isTimeTrial: this.settings.sessionMode === 'timetrial',
      qualiCompleted: this.qualiCompleted,
      qualiGridPosition: this.qualiGridPosition,
      deltaBestSec: this.deltaBestSec,
      fuelMix: this.fuelMix,
      ersPolicy: this.ersPolicy,
      brakeBias: this.liveBrakeBias,
      virtualMirrorActive: this.virtualMirrorActive,
      radioMessage: this.radioMessage,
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
      tireWears: [
        Math.round(p.tireWears[0]),
        Math.round(p.tireWears[1]),
        Math.round(p.tireWears[2]),
        Math.round(p.tireWears[3]),
      ],
      tireTempsC: [
        Math.round(p.tireTempsC[0]),
        Math.round(p.tireTempsC[1]),
        Math.round(p.tireTempsC[2]),
        Math.round(p.tireTempsC[3]),
      ],
      brakeTempC: Math.round(p.brakeTempC),
      gForceLat: Number(p.gForceLat.toFixed(1)),
      gForceLong: Number(p.gForceLong.toFixed(1)),
      slipAngleDeg: Number(p.slipAngleDeg.toFixed(1)),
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
