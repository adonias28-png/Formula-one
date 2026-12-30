export type GamePhase = 'menu' | 'countdown' | 'racing' | 'paused' | 'finished';

export type QualityPreset = 'auto' | 'low' | 'high' | 'ultra';

export type GraphicsTier = 'low' | 'high' | 'ultra';

export type AudioSourceMode = 'real_f1' | 'v10' | 'v8' | 'v6_hybrid' | 'custom';

export type CameraMode = 'chase' | 'tcam';

export type MobileControlScheme = 'buttons' | 'tilt' | 'split';

export interface GpuProfile {
  rawRenderer: string;
  shortName: string;
  isSoftwareGl: boolean;
  cores: number;
  detectedTier: GraphicsTier;
  activeTier: GraphicsTier;
  effectiveDpr: number;
  dynamicScaled: boolean;
}

export interface CustomAudioStatus {
  loaded: boolean;
  fileName: string | null;
  durationSec: number;
  sliceCount?: number;
  modeLabel?: string;
}

export type CircuitId =
  | 'interlagos'
  | 'monza'
  | 'spa'
  | 'monaco'
  | 'silverstone';

export type WeatherPreset = 'midday' | 'golden' | 'overcast' | 'rain';

export type ConstructorId =
  | 'rosso'
  | 'apex_bull'
  | 'silver_arrow'
  | 'papaya'
  | 'british_green'
  | 'alpine';

export type PaintFinish = 'gloss' | 'matte' | 'metallic';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

export type PitPhase = 'none' | 'entry' | 'lane' | 'box' | 'exit';

export interface TireCompoundSpec {
  id: TireCompound;
  name: string;
  short: string;
  colorHex: number;
  cssColor: string;
  gripMult: number;
  wetGripMult: number;
  wearRate: number;
  isWetTire: boolean;
}

export const TIRE_COMPOUNDS: Record<TireCompound, TireCompoundSpec> = {
  soft: {
    id: 'soft',
    name: 'Macio',
    short: 'S',
    colorHex: 0xef233c,
    cssColor: '#ef4444',
    gripMult: 1.07,
    wetGripMult: 0.72,
    wearRate: 1.45,
    isWetTire: false,
  },
  medium: {
    id: 'medium',
    name: 'Médio',
    short: 'M',
    colorHex: 0xeab308,
    cssColor: '#eab308',
    gripMult: 1.0,
    wetGripMult: 0.74,
    wearRate: 1.0,
    isWetTire: false,
  },
  hard: {
    id: 'hard',
    name: 'Duro',
    short: 'H',
    colorHex: 0xe2e8f0,
    cssColor: '#f1f5f9',
    gripMult: 0.94,
    wetGripMult: 0.7,
    wearRate: 0.65,
    isWetTire: false,
  },
  inter: {
    id: 'inter',
    name: 'Inter',
    short: 'I',
    colorHex: 0x22c55e,
    cssColor: '#22c55e',
    gripMult: 0.9,
    wetGripMult: 0.98,
    wearRate: 1.15,
    isWetTire: true,
  },
  wet: {
    id: 'wet',
    name: 'Chuva',
    short: 'W',
    colorHex: 0x38bdf8,
    cssColor: '#38bdf8',
    gripMult: 0.84,
    wetGripMult: 1.05,
    wearRate: 0.88,
    isWetTire: true,
  },
};

export interface GameSettings {
  quality: QualityPreset;
  autoThrottle: boolean;
  soundEnabled: boolean;
  audioSource: AudioSourceMode;
  controlScheme: MobileControlScheme;
  steeringSensitivity: number; // 0.5 .. 2.0
  autoHideTouchOnGamepad: boolean;
  circuitId: CircuitId;
  totalLaps: number; // 1..30 (presets: 3, 5, 10, 15, 20)
  startingCompound: TireCompound;
  showRacingLine: boolean;
  weather: WeatherPreset;
  constructorId: ConstructorId;
}

export type SectorStatus = 'none' | 'yellow' | 'green' | 'purple';
export type ErsMode = 'CHARGING' | 'DEPLOYING' | 'OVERTAKE';

export interface GamepadStatus {
  connected: boolean;
  name: string;
  id: string;
  index: number | null;
}

export type CarUpgradeKey = 'engine' | 'aero' | 'brakes' | 'chassis' | 'ers';
export type DriverSkillKey = 'reflexes' | 'tireManagement' | 'overtaking' | 'racecraft';

export interface CarUpgrades {
  engine: number; // 1..5
  aero: number; // 1..5
  brakes: number; // 1..5
  chassis: number; // 1..5
  ers: number; // 1..5
}

export interface DriverSkills {
  reflexes: number; // 1..5
  tireManagement: number; // 1..5
  overtaking: number; // 1..5
  racecraft: number; // 1..5
}

export interface CareerPerformanceBonuses {
  topSpeedMult: number;
  accelMult: number;
  brakeMult: number;
  gripMult: number;
  slideReductionMult: number;
  steerResponseMult: number;
  drsBoostMult: number;
  drsChargeMult: number;
  slipstreamMult: number;
  tireWearMult: number;
  fuelBurnMult: number;
  offTrackGripBonus: number;
  pitDurationReductionSec: number;
  rewardMult: number;
}

export interface SeasonRoundResult {
  roundIndex: number; // 0..4
  circuitId: CircuitId;
  playerPosition: number;
  pointsEarned: number;
  fastestLap: boolean;
  raceTimeMs: number;
}

export interface CareerProfile {
  driverName: string;
  level: number;
  xp: number;
  credits: number;
  skillPoints: number;
  carUpgrades: CarUpgrades;
  driverSkills: DriverSkills;
  seasonNumber: number;
  seasonPoints: Record<string, number>; // driverId -> points
  seasonResults: SeasonRoundResult[];
  stats: {
    racesCompleted: number;
    wins: number;
    podiums: number;
    championships: number;
    totalPoints: number;
    bestFinish: number | null;
  };
}

export interface RaceRewardSummary {
  position: number;
  circuitId: CircuitId;
  circuitName: string;
  creditsEarned: number;
  xpEarned: number;
  championshipPointsEarned: number;
  fastestLapBonus: boolean;
  leveledUp: boolean;
  newLevel: number;
  skillPointsGained: number;
  countedForSeason: boolean;
  seasonRoundNumber: number | null;
  seasonCompleted: boolean;
  seasonChampion: boolean;
}

export interface MinimapPoint {
  x: number; // normalized 0..100 SVG space
  y: number; // normalized 0..100 SVG space
}

export interface MinimapCarMarker {
  id: string;
  x: number; // normalized 0..100 SVG space
  y: number; // normalized 0..100 SVG space
  color: string;
  isPlayer: boolean;
}

export interface RaceDriverStanding {
  id: string;
  name: string;
  shortCode: string;
  team: string;
  color: string;
  isPlayer: boolean;
  position: number;
  lap: number;
  totalProgress: number;
  finishTime: number | null;
  gapSeconds: number;
  tireCompound: TireCompound;
  inPit: boolean;
}

export interface HudTelemetry {
  phase: GamePhase;
  circuitId: CircuitId;
  circuitName: string;
  weather: WeatherPreset;
  speedKmh: number;
  gear: number; // 0 = N (neutral), 1..8
  rpm: number; // 4000..18500
  rpmRatio: number; // 0..1
  throttle: number; // 0..1 live throttle %
  brake: number; // 0..1 live brake pressure %
  ersEnergyMj: number; // 0..4.0 MJ
  ersMode: ErsMode;
  playerHeadingDeg: number; // 0..360 deg for minimap arrow
  tireDirt: number; // 0..1 grass/dirt on tire treads
  currentSector: 1 | 2 | 3;
  sectorTimesMs: [number | null, number | null, number | null];
  sectorStatus: [SectorStatus, SectorStatus, SectorStatus];
  position: number; // 1..8
  totalCars: number;
  lap: number;
  totalLaps: number;
  drsAvailable: boolean;
  drsActive: boolean;
  drsCharge: number; // 0..1
  slipstream: boolean;
  offTrack: boolean;
  onCurb: boolean;
  countdownLights: number; // 0..5 red lights, -1 = lights out
  raceTimeMs: number;
  currentLapMs: number;
  bestLapMs: number | null;
  gapAheadSeconds: number | null; // null if P1
  fps: number;
  cameraMode: CameraMode;
  wrongWay: boolean;
  // Fuel, Tires & Pit Lane Telemetry
  fuel: number; // 0..100
  tireWear: number; // 0..100 (100 = fresh)
  tireCompound: TireCompound;
  pitRequested: boolean;
  pitPhase: PitPhase;
  pitLimiterActive: boolean;
  pitStopProgress: number; // 0..1
  pitStopDuration: number; // seconds
  pitNextCompound: TireCompound;
  limpMode: boolean; // true when fuel === 0
  standings: RaceDriverStanding[];
  minimapPath: MinimapPoint[];
  minimapPitPath: MinimapPoint[];
  minimapStart: MinimapPoint;
  minimapCars: MinimapCarMarker[];
}

export interface ControlInput {
  steer: number; // -1 (left) to +1 (right)
  throttle: number; // 0..1
  brake: number; // 0..1
  drsPressed: boolean;
}

export interface TeamLivery {
  id: string;
  name: string;
  shortCode: string;
  team: string;
  carNumber: string;
  sponsor: string;
  primary: number;
  secondary: number;
  accent: number;
  helmet: number;
  tireStripe: number;
  cssColor: string;
  suitColor?: number;
  gloveColor?: number;
  gloveAccent?: number;
  finish?: PaintFinish;
}

export interface ConstructorTeamSpec {
  id: ConstructorId;
  name: string;
  shortName: string;
  origin: string;
  chassisCode: string;
  carNumber: string;
  sponsor: string;
  primary: number;
  secondary: number;
  accent: number;
  helmet: number;
  suitColor: number;
  gloveColor: number;
  gloveAccent: number;
  finish: PaintFinish;
  cssColor: string;
  accentCss: string;
  spotlightHex: number;
}

export const CONSTRUCTOR_TEAMS: ConstructorTeamSpec[] = [
  {
    id: 'rosso',
    name: 'Scuderia Rosso',
    shortName: 'Rosso',
    origin: 'Maranello, Itália',
    chassisCode: 'SR-25 V10',
    carNumber: '16',
    sponsor: 'ROSSO·F1',
    primary: 0xc8102e,
    secondary: 0x111318,
    accent: 0xfacc15,
    helmet: 0xdc1e2a,
    suitColor: 0xb51224,
    gloveColor: 0x17191f,
    gloveAccent: 0xfacc15,
    finish: 'gloss',
    cssColor: '#dc2626',
    accentCss: '#facc15',
    spotlightHex: 0xffe8dc,
  },
  {
    id: 'apex_bull',
    name: 'Apex Bull Racing',
    shortName: 'Apex Bull',
    origin: 'Milton Keynes, UK',
    chassisCode: 'AB-21 EVO',
    carNumber: '01',
    sponsor: 'APEX·BULL',
    primary: 0x0b1538,
    secondary: 0xb91c1c,
    accent: 0xfacc15,
    helmet: 0xf8fafc,
    suitColor: 0x0f1a42,
    gloveColor: 0x141824,
    gloveAccent: 0xef4444,
    finish: 'matte',
    cssColor: '#2563eb',
    accentCss: '#facc15',
    spotlightHex: 0xdce8ff,
  },
  {
    id: 'silver_arrow',
    name: 'Silver Arrow GP',
    shortName: 'Silver Arrow',
    origin: 'Brackley, UK',
    chassisCode: 'SA-W16',
    carNumber: '44',
    sponsor: 'PETRO·X',
    primary: 0xbac3d1,
    secondary: 0x0d1016,
    accent: 0x00d2be,
    helmet: 0xeab308,
    suitColor: 0x1a1e26,
    gloveColor: 0x141820,
    gloveAccent: 0x00d2be,
    finish: 'metallic',
    cssColor: '#94a3b8',
    accentCss: '#14b8a6',
    spotlightHex: 0xe2f6ff,
  },
  {
    id: 'papaya',
    name: 'Papaya Motorsport',
    shortName: 'Papaya',
    origin: 'Woking, UK',
    chassisCode: 'PM-39',
    carNumber: '04',
    sponsor: 'PAPAYA·GP',
    primary: 0xf26410,
    secondary: 0x111318,
    accent: 0x0ea5e9,
    helmet: 0xa3e635,
    suitColor: 0xd9560b,
    gloveColor: 0x15171c,
    gloveAccent: 0x38bdf8,
    finish: 'gloss',
    cssColor: '#f97316',
    accentCss: '#38bdf8',
    spotlightHex: 0xffebd6,
  },
  {
    id: 'british_green',
    name: 'British Racing Green',
    shortName: 'BRG Works',
    origin: 'Silverstone, UK',
    chassisCode: 'AMR-25',
    carNumber: '14',
    sponsor: 'EMERALD',
    primary: 0x044d3c,
    secondary: 0x0d1316,
    accent: 0xa3e635,
    helmet: 0x0ea5e9,
    suitColor: 0x054234,
    gloveColor: 0x131918,
    gloveAccent: 0xa3e635,
    finish: 'metallic',
    cssColor: '#10b981',
    accentCss: '#a3e635',
    spotlightHex: 0xdcffec,
  },
  {
    id: 'alpine',
    name: 'Bleu Alpine GP',
    shortName: 'Bleu Alpine',
    origin: 'Enstone, França',
    chassisCode: 'BA-525',
    carNumber: '10',
    sponsor: 'ALPINE·F1',
    primary: 0x0c4fb3,
    secondary: 0x10141e,
    accent: 0xf43f5e,
    helmet: 0x38bdf8,
    suitColor: 0x0d3d8c,
    gloveColor: 0x141822,
    gloveAccent: 0xf43f5e,
    finish: 'metallic',
    cssColor: '#0ea5e9',
    accentCss: '#f43f5e',
    spotlightHex: 0xdbeeff,
  },
];

export function getConstructorById(id: ConstructorId): ConstructorTeamSpec {
  return CONSTRUCTOR_TEAMS.find((c) => c.id === id) ?? CONSTRUCTOR_TEAMS[0];
}

export function constructorToPlayerLivery(spec: ConstructorTeamSpec): TeamLivery {
  return {
    id: 'player',
    name: 'VOCÊ',
    shortCode: 'VOC',
    team: spec.name,
    carNumber: spec.carNumber,
    sponsor: spec.sponsor,
    primary: spec.primary,
    secondary: spec.secondary,
    accent: spec.accent,
    helmet: spec.helmet,
    tireStripe: 0xeab308,
    cssColor: spec.cssColor,
    suitColor: spec.suitColor,
    gloveColor: spec.gloveColor,
    gloveAccent: spec.gloveAccent,
    finish: spec.finish,
  };
}

export const TEAM_LIVERIES: TeamLivery[] = [
  constructorToPlayerLivery(CONSTRUCTOR_TEAMS[0]),
  {
    id: 'ai_1',
    name: 'M. Vermeer',
    shortCode: 'VER',
    team: 'Oracle Racing',
    carNumber: '01',
    sponsor: 'VORTEX',
    primary: 0x0b1536,
    secondary: 0xb91c1c,
    accent: 0xeab308,
    helmet: 0xe2e8f0,
    tireStripe: 0xef233c,
    cssColor: '#3b82f6',
  },
  {
    id: 'ai_2',
    name: 'F. Alonso',
    shortCode: 'ALO',
    team: 'British Green GP',
    carNumber: '14',
    sponsor: 'EMERALD',
    primary: 0x044738,
    secondary: 0x0e1419,
    accent: 0x84cc16,
    helmet: 0x0ea5e9,
    tireStripe: 0xef233c,
    cssColor: '#10b981',
  },
  {
    id: 'ai_3',
    name: 'C. Moretti',
    shortCode: 'MOR',
    team: 'Scuderia Rosso',
    carNumber: '16',
    sponsor: 'ROSSO',
    primary: 0xa30e19,
    secondary: 0x111318,
    accent: 0xf1f5f9,
    helmet: 0xdc2626,
    tireStripe: 0xeab308,
    cssColor: '#ef4444',
  },
  {
    id: 'ai_4',
    name: 'L. Navarro',
    shortCode: 'NAV',
    team: 'Papaya Works',
    carNumber: '04',
    sponsor: 'AERO-X',
    primary: 0xd15208,
    secondary: 0x12141a,
    accent: 0x0284c7,
    helmet: 0xa3e635,
    tireStripe: 0xeab308,
    cssColor: '#f97316',
  },
  {
    id: 'ai_5',
    name: 'L. Sterling',
    shortCode: 'STE',
    team: 'Silver Arrow',
    carNumber: '44',
    sponsor: 'TURBO',
    primary: 0x262c36,
    secondary: 0x0f1218,
    accent: 0x00c2b2,
    helmet: 0xeab308,
    tireStripe: 0xef233c,
    cssColor: '#14b8a6',
  },
  {
    id: 'ai_6',
    name: 'P. Laurent',
    shortCode: 'LAU',
    team: 'Alpine Corsa',
    carNumber: '10',
    sponsor: 'CORSA',
    primary: 0x09489e,
    secondary: 0x11151f,
    accent: 0xe11d48,
    helmet: 0x38bdf8,
    tireStripe: 0xe2e8f0,
    cssColor: '#0ea5e9',
  },
  {
    id: 'ai_7',
    name: 'K. Sato',
    shortCode: 'SAT',
    team: 'Carbon Works',
    carNumber: '22',
    sponsor: 'KINETIC',
    primary: 0xcbd2dc,
    secondary: 0x14171d,
    accent: 0xb91c1c,
    helmet: 0xb91c1c,
    tireStripe: 0xe2e8f0,
    cssColor: '#e2e8f0',
  },
];
