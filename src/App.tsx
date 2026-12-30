import { useEffect, useRef, useState, useCallback } from 'react';
import { Gamepad2 } from 'lucide-react';
import { F1GameEngine } from './game/engine';
import {
  CareerProfile,
  CarUpgradeKey,
  CircuitId,
  ConstructorId,
  ControlInput,
  CustomAudioStatus,
  DriverSkillKey,
  GamepadStatus,
  GameSettings,
  GpuProfile,
  HudTelemetry,
  QualityPreset,
  RaceRewardSummary,
  TireCompound,
  WeatherPreset,
} from './game/types';
import {
  applyRaceFinishToCareer,
  computeCareerBonuses,
  createDefaultCareer,
  loadCareerProfile,
  purchaseCarUpgrade,
  saveCareerProfile,
  startNewSeason,
  upgradeDriverSkill,
} from './game/career';
import { HUD } from './components/HUD';
import { FinishScreen, PauseMenu, StartScreen } from './components/Menus';
import { CareerModal } from './components/CareerModal';

const SETTINGS_STORAGE_KEY = 'apex_gp_settings_v2';

const VALID_CIRCUITS: CircuitId[] = ['interlagos', 'monza', 'spa', 'monaco', 'silverstone'];
const VALID_COMPOUNDS: TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];
const VALID_QUALITY: QualityPreset[] = ['auto', 'low', 'high', 'ultra'];
const VALID_WEATHER: WeatherPreset[] = ['midday', 'golden', 'overcast', 'rain'];
const VALID_CONSTRUCTORS: ConstructorId[] = [
  'rosso',
  'apex_bull',
  'silver_arrow',
  'papaya',
  'british_green',
  'alpine',
];

const DEFAULT_SETTINGS: GameSettings = {
  quality: 'auto',
  autoThrottle: true,
  soundEnabled: true,
  audioSource: 'real_f1',
  controlScheme: 'buttons',
  steeringSensitivity: 1.0,
  autoHideTouchOnGamepad: true,
  circuitId: 'interlagos',
  totalLaps: 5,
  startingCompound: 'medium',
  showRacingLine: true,
  weather: 'midday',
  constructorId: 'rosso',
};

const REAL_F1_AUDIO_MIGRATION_KEY = 'apex_gp_real_f1_audio_v1';

function loadSavedSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    const migratedRealF1 = localStorage.getItem(REAL_F1_AUDIO_MIGRATION_KEY) === '1';
    let restoredAudio: GameSettings['audioSource'] = 'real_f1';
    if (!migratedRealF1) {
      // One-time upgrade so returning players immediately get the newly integrated real F1 audio
      localStorage.setItem(REAL_F1_AUDIO_MIGRATION_KEY, '1');
      restoredAudio = 'real_f1';
    } else if (
      parsed.audioSource === 'real_f1' ||
      parsed.audioSource === 'v10' ||
      parsed.audioSource === 'v8' ||
      parsed.audioSource === 'v6_hybrid'
    ) {
      restoredAudio = parsed.audioSource;
    }
    return {
      quality:
        parsed.quality && VALID_QUALITY.includes(parsed.quality)
          ? parsed.quality
          : 'auto',
      autoThrottle:
        typeof parsed.autoThrottle === 'boolean' ? parsed.autoThrottle : true,
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      audioSource: restoredAudio,
      controlScheme:
        parsed.controlScheme === 'tilt' || parsed.controlScheme === 'split'
          ? parsed.controlScheme
          : 'buttons',
      steeringSensitivity:
        typeof parsed.steeringSensitivity === 'number' &&
        parsed.steeringSensitivity >= 0.5 &&
        parsed.steeringSensitivity <= 2.0
          ? parsed.steeringSensitivity
          : 1.0,
      autoHideTouchOnGamepad:
        typeof parsed.autoHideTouchOnGamepad === 'boolean'
          ? parsed.autoHideTouchOnGamepad
          : true,
      circuitId:
        parsed.circuitId && VALID_CIRCUITS.includes(parsed.circuitId)
          ? parsed.circuitId
          : 'interlagos',
      totalLaps:
        typeof parsed.totalLaps === 'number' &&
        parsed.totalLaps >= 1 &&
        parsed.totalLaps <= 30
          ? Math.round(parsed.totalLaps)
          : 5,
      startingCompound:
        parsed.startingCompound && VALID_COMPOUNDS.includes(parsed.startingCompound)
          ? parsed.startingCompound
          : 'medium',
      showRacingLine:
        typeof parsed.showRacingLine === 'boolean' ? parsed.showRacingLine : true,
      weather:
        parsed.weather && VALID_WEATHER.includes(parsed.weather)
          ? parsed.weather
          : 'midday',
      constructorId:
        parsed.constructorId && VALID_CONSTRUCTORS.includes(parsed.constructorId)
          ? parsed.constructorId
          : 'rosso',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

const INITIAL_TELEMETRY: HudTelemetry = {
  phase: 'menu',
  circuitId: 'interlagos',
  circuitName: 'Interlagos',
  weather: 'midday',
  speedKmh: 0,
  gear: 0,
  rpm: 4200,
  rpmRatio: 0.25,
  throttle: 0,
  brake: 0,
  ersEnergyMj: 2.6,
  ersMode: 'CHARGING',
  playerHeadingDeg: 0,
  tireDirt: 0,
  currentSector: 1,
  sectorTimesMs: [null, null, null],
  sectorStatus: ['none', 'none', 'none'],
  position: 6,
  totalCars: 8,
  lap: 1,
  totalLaps: 5,
  drsAvailable: false,
  drsActive: false,
  drsCharge: 0.65,
  slipstream: false,
  offTrack: false,
  onCurb: false,
  countdownLights: 0,
  raceTimeMs: 0,
  currentLapMs: 0,
  bestLapMs: null,
  gapAheadSeconds: null,
  fuel: 100,
  tireWear: 100,
  tireCompound: 'medium',
  pitRequested: false,
  pitPhase: 'none',
  pitLimiterActive: false,
  pitStopProgress: 0,
  pitStopDuration: 3.0,
  pitNextCompound: 'medium',
  limpMode: false,
  fps: 60,
  cameraMode: 'tcam',
  wrongWay: false,
  standings: [],
  minimapPath: [],
  minimapPitPath: [],
  minimapStart: { x: 50, y: 50 },
  minimapCars: [],
};

const INITIAL_GAMEPAD_STATUS: GamepadStatus = {
  connected: false,
  name: '',
  id: '',
  index: null,
};

interface ControllerToast {
  message: string;
  connected: boolean;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<F1GameEngine | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  const keyStateRef = useRef({
    left: false,
    right: false,
    up: false,
    down: false,
    space: false,
  });
  const touchStateRef = useRef<ControlInput>({
    steer: 0,
    throttle: 0,
    brake: 0,
    drsPressed: false,
  });

  const [settings, setSettings] = useState<GameSettings>(() => loadSavedSettings());
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);
  const [contextLost, setContextLost] = useState(false);
  const [gamepadStatus, setGamepadStatus] = useState<GamepadStatus>(
    INITIAL_GAMEPAD_STATUS
  );
  const [controllerToast, setControllerToast] = useState<ControllerToast | null>(
    null
  );
  const [gpuProfile, setGpuProfile] = useState<GpuProfile | null>(null);
  const [customAudioStatus, setCustomAudioStatus] = useState<CustomAudioStatus>({
    loaded: false,
    fileName: null,
    durationSec: 0,
  });
  const [importingAudio, setImportingAudio] = useState(false);
  const [audioImportError, setAudioImportError] = useState<string | null>(null);
  const [menuSettingsOpen, setMenuSettingsOpen] = useState(false);
  const [career, setCareer] = useState<CareerProfile>(() => loadCareerProfile());
  const [careerModalTab, setCareerModalTab] = useState<
    'car' | 'driver' | 'championship' | null
  >(null);
  const [lastRaceReward, setLastRaceReward] = useState<RaceRewardSummary | null>(null);
  const raceRewardedRef = useRef(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const isLandscape = viewport.width >= viewport.height;
  const isCompactLandscape = isLandscape && viewport.height < 520;

  const syncMergedInput = useCallback(() => {
    const k = keyStateRef.current;
    const t = touchStateRef.current;
    const keySteer = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    const steer = keySteer !== 0 ? keySteer : t.steer;
    const throttle = k.up ? 1 : t.throttle;
    const brake = k.down ? 1 : t.brake;
    const drsPressed = k.space || t.drsPressed;

    engineRef.current?.setInput({ steer, throttle, brake, drsPressed });
  }, []);

  const showControllerToast = useCallback((message: string, connected: boolean) => {
    setControllerToast({ message, connected });
    if (toastTimeoutRef.current !== null) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = window.setTimeout(() => {
      setControllerToast(null);
      toastTimeoutRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    const updateViewport = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    const handleFullscreenChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
      updateViewport();
    };

    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, []);

  const handleToggleFullscreenLandscape = useCallback(async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const rootEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    const currentlyFull = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

    if (currentlyFull) {
      try {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Safely ignore browser restrictions
      }
      try {
        const orientation = screen.orientation as ScreenOrientation & {
          unlock?: () => void;
        };
        orientation?.unlock?.();
      } catch {
        // Safely ignore unsupported orientation unlock
      }
      return;
    }

    try {
      if (rootEl.requestFullscreen) {
        await rootEl.requestFullscreen();
      } else if (rootEl.webkitRequestFullscreen) {
        await rootEl.webkitRequestFullscreen();
      }
    } catch {
      // Safely continue if fullscreen blocked in iframe/browser
    }

    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape');
      }
    } catch {
      // Safely ignore on desktop / iOS / browsers that disallow orientation lock
    }
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const initialSettings = loadSavedSettings();
    const engine = new F1GameEngine(
      mount,
      initialSettings,
      (nextTelemetry) => setTelemetry(nextTelemetry),
      (lost) => setContextLost(lost),
      (status, eventType) => {
        setGamepadStatus(status);
        if (eventType === 'connected') {
          showControllerToast(`Controle Conectado: ${status.name}`, true);
        } else {
          showControllerToast('Controle Desconectado', false);
        }
      },
      (profile) => setGpuProfile(profile)
    );
    engineRef.current = engine;
    engine.setCareerBonuses(computeCareerBonuses(loadCareerProfile()));
    setGpuProfile(engine.getGpuProfile());
    setCustomAudioStatus(engine.getCustomAudioStatus());

    const initialPad = engine.getGamepadStatus();
    if (initialPad.connected) {
      setGamepadStatus(initialPad);
    }

    return () => {
      if (toastTimeoutRef.current !== null) {
        window.clearTimeout(toastTimeoutRef.current);
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, [showControllerToast]);

  // Desktop keyboard controls (A/D, Arrows, W/S, Space DRS, B Pit Request, C Camera, Esc/P Pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(
          e.code
        )
      ) {
        e.preventDefault();
      }
      const k = keyStateRef.current;
      switch (e.code) {
        case 'KeyA':
        case 'ArrowLeft':
          k.left = true;
          break;
        case 'KeyD':
        case 'ArrowRight':
          k.right = true;
          break;
        case 'KeyW':
        case 'ArrowUp':
          k.up = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          k.down = true;
          break;
        case 'Space':
          k.space = true;
          break;
        case 'KeyB':
          if (!e.repeat) engineRef.current?.togglePitRequest();
          break;
        case 'KeyC':
          if (!e.repeat) engineRef.current?.toggleCameraMode();
          break;
        case 'Escape':
        case 'KeyP':
          if (!e.repeat) engineRef.current?.togglePause();
          break;
        default:
          return;
      }
      syncMergedInput();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const k = keyStateRef.current;
      switch (e.code) {
        case 'KeyA':
        case 'ArrowLeft':
          k.left = false;
          break;
        case 'KeyD':
        case 'ArrowRight':
          k.right = false;
          break;
        case 'KeyW':
        case 'ArrowUp':
          k.up = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          k.down = false;
          break;
        case 'Space':
          k.space = false;
          break;
        default:
          return;
      }
      syncMergedInput();
    };

    const onBlur = () => {
      keyStateRef.current = {
        left: false,
        right: false,
        up: false,
        down: false,
        space: false,
      };
      touchStateRef.current = {
        steer: 0,
        throttle: 0,
        brake: 0,
        drsPressed: false,
      };
      syncMergedInput();
    };

    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [syncMergedInput]);

  const handleTouchInput = useCallback(
    (partial: Partial<ControlInput>) => {
      touchStateRef.current = { ...touchStateRef.current, ...partial };
      syncMergedInput();
    },
    [syncMergedInput]
  );

  // Sync Career Car & Driver bonuses to 3D physics engine & persist to localStorage
  useEffect(() => {
    saveCareerProfile(career);
    engineRef.current?.setCareerBonuses(computeCareerBonuses(career));
  }, [career]);

  // Grant Career Rewards (Credits, XP, Level-Ups & Championship Points) once per finished race
  useEffect(() => {
    if (telemetry.phase === 'countdown' || telemetry.phase === 'racing') {
      raceRewardedRef.current = false;
      return;
    }
    if (telemetry.phase === 'finished' && !raceRewardedRef.current) {
      raceRewardedRef.current = true;
      setCareer((prev) => {
        const { nextProfile, reward } = applyRaceFinishToCareer(prev, telemetry);
        setLastRaceReward(reward);
        return nextProfile;
      });
    }
  }, [telemetry]);

  const handleStartRace = useCallback(() => {
    setMenuSettingsOpen(false);
    setCareerModalTab(null);
    setLastRaceReward(null);
    raceRewardedRef.current = false;
    engineRef.current?.stopTestRev();
    engineRef.current?.startRace();
  }, []);

  const handleReturnToMenu = useCallback(() => {
    setMenuSettingsOpen(false);
    setCareerModalTab(null);
    engineRef.current?.stopTestRev();
    engineRef.current?.returnToMenu();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pauseRace();
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.stopTestRev();
    engineRef.current?.resumeRace();
  }, []);

  const handleCloseMenuSettings = useCallback(() => {
    engineRef.current?.stopTestRev();
    setMenuSettingsOpen(false);
  }, []);

  const handleToggleCamera = useCallback(() => {
    engineRef.current?.toggleCameraMode();
  }, []);

  const handleTogglePitRequest = useCallback(() => {
    engineRef.current?.togglePitRequest();
  }, []);

  const handleSelectNextPitCompound = useCallback((compound: TireCompound) => {
    engineRef.current?.selectNextPitCompound(compound);
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      engineRef.current?.updateSettings(partial);
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const handleImportCustomAudio = useCallback(
    async (files: File | File[]) => {
      const engine = engineRef.current;
      if (!engine) return;
      setImportingAudio(true);
      setAudioImportError(null);
      try {
        const status = await engine.importCustomEngineAudio(files);
        setCustomAudioStatus(status);
        handleUpdateSettings({ audioSource: 'custom', soundEnabled: true });
      } catch (err) {
        setAudioImportError(
          err instanceof Error
            ? err.message
            : 'Não foi possível decodificar o arquivo de áudio.'
        );
      } finally {
        setImportingAudio(false);
      }
    },
    [handleUpdateSettings]
  );

  const handleTestRev = useCallback(() => {
    if (!settings.soundEnabled) {
      handleUpdateSettings({ soundEnabled: true });
    }
    engineRef.current?.playTestRev();
  }, [settings.soundEnabled, handleUpdateSettings]);

  const handleSelectCircuit = useCallback(
    (circuitId: CircuitId) => {
      handleUpdateSettings({ circuitId });
    },
    [handleUpdateSettings]
  );

  const handleUpgradeCar = useCallback((key: CarUpgradeKey) => {
    setCareer((prev) => purchaseCarUpgrade(prev, key));
  }, []);

  const handleUpgradeDriver = useCallback(
    (key: DriverSkillKey, useSkillPoint: boolean) => {
      setCareer((prev) => upgradeDriverSkill(prev, key, useSkillPoint));
    },
    []
  );

  const handleRenameDriver = useCallback((driverName: string) => {
    setCareer((prev) => ({ ...prev, driverName }));
  }, []);

  const handleStartSeasonRound = useCallback(
    (circuitId: CircuitId) => {
      handleUpdateSettings({ circuitId });
      setCareerModalTab(null);
      setMenuSettingsOpen(false);
      setLastRaceReward(null);
      raceRewardedRef.current = false;
      engineRef.current?.stopTestRev();
      engineRef.current?.startRace();
    },
    [handleUpdateSettings]
  );

  const handleStartNewSeason = useCallback(() => {
    setCareer((prev) => startNewSeason(prev));
  }, []);

  const handleResetCareer = useCallback(() => {
    setCareer(createDefaultCareer());
    setLastRaceReward(null);
  }, []);

  return (
    <main className="relative h-full w-full overflow-hidden bg-zinc-950 select-none touch-none">
      {/* Isolated WebGL Canvas Mount Container */}
      <div ref={canvasMountRef} className="absolute inset-0 h-full w-full" />

      {/* Controller Connection Toast Notification */}
      {controllerToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-3 z-50 -translate-x-1/2 px-3"
        >
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs sm:text-sm font-semibold shadow-xl backdrop-blur-[8px] whitespace-nowrap ${
              controllerToast.connected
                ? 'border-emerald-400/50 bg-zinc-950/88 text-white'
                : 'border-white/15 bg-zinc-950/88 text-zinc-300'
            }`}
          >
            <Gamepad2
              className={`h-4 w-4 shrink-0 ${
                controllerToast.connected ? 'text-emerald-400' : 'text-zinc-400'
              }`}
            />
            <span>{controllerToast.message}</span>
          </div>
        </div>
      )}

      {/* WebGL Context Lost Fallback */}
      {contextLost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/95 p-6 text-center">
          <div className="max-w-xs rounded-xl border border-white/15 bg-zinc-900 p-5">
            <h2 className="font-display text-lg font-bold text-white">
              Contexto Gráfico Pausado
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Restaurando renderização WebGL. Aguarde um momento.
            </p>
          </div>
        </div>
      )}

      {/* Start Screen Overlay */}
      {telemetry.phase === 'menu' && (
        <StartScreen
          settings={settings}
          career={career}
          onSelectCircuit={handleSelectCircuit}
          onUpdateSettings={handleUpdateSettings}
          onStartRace={handleStartRace}
          onOpenCareer={(tab = 'car') => setCareerModalTab(tab)}
          onOpenSettings={() => setMenuSettingsOpen(true)}
          isFullscreen={isFullscreen}
          isCompactLandscape={isCompactLandscape}
          onToggleFullscreenLandscape={handleToggleFullscreenLandscape}
          gamepadStatus={gamepadStatus}
        />
      )}

      {/* Start Screen Settings Modal (GPU Tier + V10 / Custom Audio Importer) */}
      {telemetry.phase === 'menu' && menuSettingsOpen && (
        <PauseMenu
          mode="menu"
          settings={settings}
          gamepadStatus={gamepadStatus}
          gpuProfile={gpuProfile}
          customAudioStatus={customAudioStatus}
          importingAudio={importingAudio}
          audioImportError={audioImportError}
          onUpdateSettings={handleUpdateSettings}
          onImportCustomAudio={handleImportCustomAudio}
          onTestRev={handleTestRev}
          onResume={handleCloseMenuSettings}
          onRestart={handleStartRace}
          onReturnToMenu={handleCloseMenuSettings}
        />
      )}

      {/* Live Race / Countdown HUD */}
      {(telemetry.phase === 'countdown' || telemetry.phase === 'racing') && (
        <HUD
          telemetry={telemetry}
          settings={settings}
          gamepadStatus={gamepadStatus}
          isFullscreen={isFullscreen}
          isLandscape={isLandscape}
          isCompactLandscape={isCompactLandscape}
          onToggleFullscreenLandscape={handleToggleFullscreenLandscape}
          onToggleCamera={handleToggleCamera}
          onPause={handlePause}
          onTouchInput={handleTouchInput}
          onTogglePitRequest={handleTogglePitRequest}
          onSelectNextPitCompound={handleSelectNextPitCompound}
        />
      )}

      {/* Pause Settings Menu */}
      {telemetry.phase === 'paused' && (
        <PauseMenu
          mode="pause"
          settings={settings}
          gamepadStatus={gamepadStatus}
          gpuProfile={gpuProfile}
          customAudioStatus={customAudioStatus}
          importingAudio={importingAudio}
          audioImportError={audioImportError}
          onUpdateSettings={handleUpdateSettings}
          onImportCustomAudio={handleImportCustomAudio}
          onTestRev={handleTestRev}
          onResume={handleResume}
          onRestart={handleStartRace}
          onReturnToMenu={handleReturnToMenu}
        />
      )}

      {/* Finish / Podium Results */}
      {telemetry.phase === 'finished' && (
        <FinishScreen
          telemetry={telemetry}
          career={career}
          reward={lastRaceReward}
          onRestart={handleStartRace}
          onReturnToMenu={handleReturnToMenu}
          onOpenCareer={(tab = 'car') => setCareerModalTab(tab)}
        />
      )}

      {/* Career Hub Modal (Car Development, Driver Skills & World Championship) */}
      {careerModalTab !== null && (
        <CareerModal
          career={career}
          initialTab={careerModalTab}
          onClose={() => setCareerModalTab(null)}
          onUpgradeCar={handleUpgradeCar}
          onUpgradeDriver={handleUpgradeDriver}
          onRenameDriver={handleRenameDriver}
          onStartSeasonRound={handleStartSeasonRound}
          onStartNewSeason={handleStartNewSeason}
          onResetCareer={handleResetCareer}
        />
      )}
    </main>
  );
}
