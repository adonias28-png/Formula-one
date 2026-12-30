import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  Gauge,
  Sparkles,
  Maximize2,
  Minimize2,
  Smartphone,
  Gamepad2,
  SlidersHorizontal,
  Minus,
  Plus,
  Flag,
  MapPin,
  Home,
  Settings,
  Cpu,
  Upload,
  Zap,
  X,
  CheckCircle2,
  AlertCircle,
  Wrench,
  Sun,
  Sunset,
  Cloud,
  CloudRain,
} from 'lucide-react';
import {
  CareerProfile,
  CarSetupConfig,
  CircuitId,
  CONSTRUCTOR_TEAMS,
  CustomAudioStatus,
  GamepadStatus,
  GameSettings,
  getConstructorById,
  GpuProfile,
  GraphicsTier,
  HudTelemetry,
  MobileControlScheme,
  PaintFinish,
  QualityPreset,
  RaceRewardSummary,
  SessionMode,
  TIRE_COMPOUNDS,
  TireCompound,
  WeatherPreset,
} from '../game/types';
import {
  SEASON_CALENDAR,
  computeCarOverall,
  getNextSeasonRoundIndex,
} from '../game/career';
import { CIRCUITS, getCircuitById } from '../game/circuits';
import { WEATHER_PRESET_LIST, WEATHER_PRESETS } from '../game/weather';
import { formatOrdinal, formatRaceTime } from './HUD';
import { CountryFlag, TrackPreview3D } from './TrackPreview3D';

const LAP_PRESETS = [3, 5, 10, 15, 20] as const;
const COMPOUND_LIST: TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];

const FINISH_LABEL: Record<PaintFinish, string> = {
  gloss: 'Brilhante',
  matte: 'Fosco',
  metallic: 'Metálico',
};

const WEATHER_ICON: Record<WeatherPreset, React.FC<{ className?: string }>> = {
  midday: Sun,
  golden: Sunset,
  overcast: Cloud,
  rain: CloudRain,
};

const QUALITY_OPTIONS: { id: QualityPreset; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'low', label: 'Baixo' },
  { id: 'high', label: 'Alto' },
  { id: 'ultra', label: 'Ultra' },
];

const TIER_LABEL: Record<GraphicsTier, { name: string; color: string }> = {
  low: { name: 'Nível 1 · Baixo', color: 'text-amber-400' },
  high: { name: 'Nível 2 · Alto', color: 'text-sky-400' },
  ultra: { name: 'Nível 3 · Ultra', color: 'text-emerald-400' },
};

interface StartScreenProps {
  settings: GameSettings;
  career: CareerProfile;
  onSelectCircuit: (id: CircuitId) => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onStartRace: () => void;
  onOpenCareer: (tab?: 'car' | 'driver' | 'championship') => void;
  onOpenSettings: () => void;
  isFullscreen: boolean;
  isCompactLandscape: boolean;
  onToggleFullscreenLandscape: () => void;
  gamepadStatus: GamepadStatus;
}

type StartDrawerId = 'garage' | 'track' | 'race' | null;
type TrackTabId = 'gp' | 'real3d';

export const StartScreen: React.FC<StartScreenProps> = ({
  settings,
  career,
  onSelectCircuit,
  onUpdateSettings,
  onStartRace,
  onOpenCareer,
  onOpenSettings,
  isFullscreen,
  isCompactLandscape,
  onToggleFullscreenLandscape,
  gamepadStatus,
}) => {
  const [activeDrawer, setActiveDrawer] = useState<StartDrawerId>(null);
  const [trackTab, setTrackTab] = useState<TrackTabId>(() =>
    getCircuitById(settings.circuitId).isReal3DGlb ? 'real3d' : 'gp'
  );

  const activeCircuit = getCircuitById(settings.circuitId);
  const gpCircuits = CIRCUITS.filter((c) => !c.isReal3DGlb);
  const real3DCircuits = CIRCUITS.filter((c) => c.isReal3DGlb);
  const activeConstructor = getConstructorById(settings.constructorId);
  const activeWeather = WEATHER_PRESETS[settings.weather];
  const activeCompound = TIRE_COMPOUNDS[settings.startingCompound];
  const carOvr = computeCarOverall(career);
  const nextRoundIdx = getNextSeasonRoundIndex(career);
  const nextRoundCircuitId =
    nextRoundIdx !== null ? SEASON_CALENDAR[nextRoundIdx] : null;
  const isSeasonRoundSelected =
    nextRoundCircuitId !== null && settings.circuitId === nextRoundCircuitId;

  useEffect(() => {
    if (!activeDrawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveDrawer(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDrawer]);

  const toggleDrawer = (id: Exclude<StartDrawerId, null>) => {
    setActiveDrawer((prev) => (prev === id ? null : id));
  };

  const adjustLaps = (delta: number) => {
    const next = Math.max(1, Math.min(30, settings.totalLaps + delta));
    onUpdateSettings({ totalLaps: next });
  };

  const handleSelectWeather = (preset: WeatherPreset) => {
    const currentSpec = TIRE_COMPOUNDS[settings.startingCompound];
    if (preset === 'rain' && !currentSpec.isWetTire) {
      onUpdateSettings({ weather: preset, startingCompound: 'inter' });
    } else if (preset !== 'rain' && currentSpec.isWetTire) {
      onUpdateSettings({ weather: preset, startingCompound: 'medium' });
    } else {
      onUpdateSettings({ weather: preset });
    }
  };

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-20 flex flex-col justify-between ${
        isCompactLandscape ? 'px-3 py-2' : 'px-3.5 py-3 sm:px-6 sm:py-4'
      }`}
    >
      {/* 1. MINIMAL TOP BAR: Compact APEX GP Wordmark (Left) + Small Icon Buttons (Right) */}
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 shrink-0">
          <h1
            className={`font-display font-bold italic tracking-tight text-white leading-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] whitespace-nowrap ${
              isCompactLandscape ? 'text-xl' : 'text-2xl sm:text-3xl'
            }`}
          >
            APEX <span className="text-red-500">GP</span>
          </h1>
          {gamepadStatus.connected && (
            <span
              title={`${gamepadStatus.name} conectado`}
              className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 drop-shadow-[0_1px_6px_rgba(0,0,0,0.85)] whitespace-nowrap"
            >
              <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
              <span>Controle</span>
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveDrawer(null);
              onOpenCareer('car');
            }}
            aria-label="Abrir Carreira"
            title="Carreira"
            className={`flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/35 bg-zinc-950/82 text-xs font-semibold text-white transition-colors hover:bg-zinc-900 active:scale-95 whitespace-nowrap ${
              isCompactLandscape ? 'h-9 px-2.5' : 'h-10 px-3'
            }`}
          >
            <Trophy className="h-4 w-4 text-amber-400 shrink-0" />
            <span className="hidden sm:inline">Carreira</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveDrawer(null);
              onOpenSettings();
            }}
            aria-label="Abrir Configurações"
            title="Configurações"
            className={`flex items-center justify-center rounded-xl border border-white/14 bg-zinc-950/82 text-zinc-200 transition-colors hover:bg-zinc-900 hover:text-white active:scale-95 ${
              isCompactLandscape ? 'h-9 w-9' : 'h-10 w-10'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreenLandscape}
            aria-label={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
            title={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
            className={`flex items-center justify-center rounded-xl border border-white/14 bg-zinc-950/82 text-zinc-200 transition-colors hover:bg-zinc-900 hover:text-white active:scale-95 ${
              isCompactLandscape ? 'h-9 w-9' : 'h-10 w-10'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4 shrink-0" />
            ) : (
              <Maximize2 className="h-4 w-4 text-red-400 shrink-0" />
            )}
          </button>
        </div>
      </header>

      {/* 2. UNOBSTRUCTED 3D CENTER (Open for full F1 car hero showcase + touch/mouse horizontal drag orbit) */}
      <div className="pointer-events-none flex-1" />

      {/* 3. COMPACT BOTTOM NAVIGATION BAR */}
      <div
        className={`pointer-events-auto mx-auto flex w-full flex-col ${
          isCompactLandscape ? 'max-w-md gap-1.5' : 'max-w-lg gap-2'
        }`}
      >
        {/* Slim Semi-Transparent Current Selection Summary Strip */}
        <div className="mx-auto flex max-w-full items-center gap-2 rounded-full border border-white/12 bg-zinc-950/78 px-3.5 py-1.5 text-[11px] sm:text-xs text-zinc-200 shadow-lg">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0 ring-1 ring-white/25"
            style={{ backgroundColor: activeConstructor.cssColor }}
          />
          <span className="truncate font-medium tabular-nums">
            <span className="font-semibold text-white">{activeConstructor.shortName}</span>
            <span className="mx-1.5 text-zinc-500">·</span>
            <span>{activeCircuit.id === 'spa' ? 'Spa' : activeCircuit.name}</span>
            <span className="mx-1.5 text-zinc-500">·</span>
            <span>
              {settings.totalLaps} {settings.totalLaps === 1 ? 'Volta' : 'Voltas'}
            </span>
            <span className="mx-1.5 text-zinc-500">·</span>
            <span>{activeWeather.shortName}</span>
          </span>
        </div>

        {/* 3 Clean Menu Buttons Side-by-Side */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => toggleDrawer('garage')}
            aria-expanded={activeDrawer === 'garage'}
            className={`flex items-center justify-center gap-1.5 rounded-xl border font-display text-xs sm:text-sm font-bold tracking-wider transition-all active:scale-95 whitespace-nowrap ${
              isCompactLandscape ? 'min-h-[38px] px-2' : 'min-h-[44px] px-3'
            } ${
              activeDrawer === 'garage'
                ? 'border-white/50 bg-zinc-900 text-white shadow-lg'
                : 'border-white/14 bg-zinc-950/86 text-zinc-100 hover:border-white/30 hover:bg-zinc-900'
            }`}
          >
            <Wrench className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-zinc-300 shrink-0" />
            <span>GARAGEM</span>
          </button>

          <button
            type="button"
            onClick={() => toggleDrawer('track')}
            aria-expanded={activeDrawer === 'track'}
            className={`flex items-center justify-center gap-1.5 rounded-xl border font-display text-xs sm:text-sm font-bold tracking-wider transition-all active:scale-95 whitespace-nowrap ${
              isCompactLandscape ? 'min-h-[38px] px-2' : 'min-h-[44px] px-3'
            } ${
              activeDrawer === 'track'
                ? 'border-white/50 bg-zinc-900 text-white shadow-lg'
                : 'border-white/14 bg-zinc-950/86 text-zinc-100 hover:border-white/30 hover:bg-zinc-900'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-red-400 shrink-0" />
            <span>PISTA</span>
          </button>

          <button
            type="button"
            onClick={() => toggleDrawer('race')}
            aria-expanded={activeDrawer === 'race'}
            className={`flex items-center justify-center gap-1.5 rounded-xl border font-display text-xs sm:text-sm font-bold tracking-wider transition-all active:scale-95 whitespace-nowrap ${
              isCompactLandscape ? 'min-h-[38px] px-2' : 'min-h-[44px] px-3'
            } ${
              activeDrawer === 'race'
                ? 'border-white/50 bg-zinc-900 text-white shadow-lg'
                : 'border-white/14 bg-zinc-950/86 text-zinc-100 hover:border-white/30 hover:bg-zinc-900'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-sky-400 shrink-0" />
            <span>CORRIDA</span>
          </button>
        </div>

        {/* Single Bold START GRAND PRIX Primary Action Button */}
        <button
          type="button"
          onClick={() => {
            setActiveDrawer(null);
            onStartRace();
          }}
          className={`flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 font-display font-bold tracking-wider text-white shadow-[0_6px_22px_rgba(220,38,38,0.42)] transition-all hover:bg-red-500 active:scale-[0.98] whitespace-nowrap ${
            isCompactLandscape ? 'min-h-[40px] text-sm' : 'min-h-[48px] text-base sm:text-lg'
          }`}
        >
          <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current shrink-0" />
          <span>START GRAND PRIX</span>
        </button>
      </div>

      {/* 4. COLLAPSIBLE SLIDE-UP MENU DRAWERS (One at a time; tap outside or press OK to close) */}
      {activeDrawer !== null && (
        <div
          className={`pointer-events-auto fixed inset-0 z-30 flex items-end justify-center p-2.5 sm:p-4 transition-opacity duration-200 ${
            activeDrawer === 'garage' ? 'bg-black/20' : 'bg-black/45'
          }`}
          onClick={() => setActiveDrawer(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              activeDrawer === 'garage'
                ? 'Garagem — Equipes F1'
                : activeDrawer === 'track'
                  ? 'Seleção de Pista'
                  : 'Configuração da Corrida'
            }
            onClick={(e) => e.stopPropagation()}
            className="animate-drawer-up flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/14 bg-zinc-950/95 text-white shadow-2xl"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold tracking-wide text-white truncate">
                  {activeDrawer === 'garage'
                    ? 'Garagem · Construtores F1'
                    : activeDrawer === 'track'
                      ? 'Circuitos do Calendário'
                      : 'Setup da Corrida'}
                </h2>
                <p className="text-[11px] text-zinc-400 truncate">
                  {activeDrawer === 'garage'
                    ? `${activeConstructor.name} · ${activeConstructor.chassisCode} #${activeConstructor.carNumber} · OVR ${carOvr}`
                    : activeDrawer === 'track'
                      ? `${activeCircuit.countryName} · ${activeCircuit.cityName}`
                      : `${settings.totalLaps} Voltas · ${activeWeather.name} · Pneu ${activeCompound.name}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDrawer(null)}
                className="flex min-h-[36px] items-center justify-center rounded-lg bg-red-600 px-4 font-display text-xs font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:scale-95 shrink-0"
              >
                OK
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5">
              {/* DRAWER 1: GARAGEM (6 F1 Constructor Teams — Live 3D Car Update Behind Drawer) */}
              {activeDrawer === 'garage' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {CONSTRUCTOR_TEAMS.map((team) => {
                      const selected = team.id === settings.constructorId;
                      return (
                        <button
                          key={team.id}
                          type="button"
                          onClick={() => onUpdateSettings({ constructorId: team.id })}
                          aria-pressed={selected}
                          className={`relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-3 py-2.5 text-left transition-all active:scale-95 ${
                            selected
                              ? 'border-white/60 bg-zinc-900 text-white shadow-md'
                              : 'border-white/10 bg-zinc-900/55 text-zinc-300 hover:border-white/25 hover:bg-zinc-900'
                          }`}
                        >
                          <div className="flex flex-col gap-0.5 shrink-0">
                            <span
                              className="h-4 w-3 rounded-t-[3px]"
                              style={{ backgroundColor: team.cssColor }}
                            />
                            <span
                              className="h-2 w-3 rounded-b-[3px]"
                              style={{ backgroundColor: team.accentCss }}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-display text-xs sm:text-sm font-bold leading-tight truncate">
                              {team.shortName}
                            </div>
                            <div className="mt-0.5 font-telemetry text-[10px] text-zinc-400 leading-tight truncate">
                              {team.chassisCode} · {FINISH_LABEL[team.finish]}
                            </div>
                          </div>
                          {selected && (
                            <span
                              className="absolute inset-x-0 bottom-0 h-[2px]"
                              style={{ backgroundColor: team.cssColor }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-zinc-400">
                    <span>
                      Origem: <strong className="text-zinc-200">{activeConstructor.origin}</strong>
                    </span>
                    <span>
                      Patrocínio: <strong className="text-zinc-200">{activeConstructor.sponsor}</strong>
                    </span>
                    <span>
                      Pintura: <strong className="text-zinc-200">{FINISH_LABEL[activeConstructor.finish]}</strong>
                    </span>
                  </div>

                  {/* Engineering Car Setup Section */}
                  <div className="border-t border-white/10 pt-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-display text-xs font-bold tracking-wider text-amber-300 uppercase">
                        Engenharia · Setup do Carro
                      </span>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            {
                              label: 'Vel. Máx',
                              preset: { frontWing: 3, rearWing: 3, brakeBias: 56, diffLock: 82, rideHeight: 4 },
                            },
                            {
                              label: 'Equil.',
                              preset: { frontWing: 6, rearWing: 6, brakeBias: 57, diffLock: 75, rideHeight: 5 },
                            },
                            {
                              label: 'Downforce',
                              preset: { frontWing: 10, rearWing: 10, brakeBias: 58, diffLock: 68, rideHeight: 3 },
                            },
                          ] as { label: string; preset: CarSetupConfig }[]
                        ).map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => onUpdateSettings({ carSetup: p.preset })}
                            className="rounded-md border border-white/15 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-zinc-800 active:scale-95"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
                      {(
                        [
                          { key: 'frontWing', label: 'Asa Dianteira', min: 1, max: 11, unit: '' },
                          { key: 'rearWing', label: 'Asa Traseira', min: 1, max: 11, unit: '' },
                          { key: 'brakeBias', label: 'Balanço de Freio', min: 50, max: 62, unit: '%' },
                          { key: 'diffLock', label: 'Diferencial', min: 50, max: 100, unit: '%' },
                          { key: 'rideHeight', label: 'Altura do Assoalho', min: 1, max: 11, unit: '' },
                        ] as const
                      ).map((sl) => (
                        <div key={sl.key} className="space-y-0.5">
                          <div className="flex justify-between">
                            <span className="text-zinc-300">{sl.label}</span>
                            <span className="font-telemetry font-bold text-white">
                              {settings.carSetup[sl.key]}{sl.unit}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={sl.min}
                            max={sl.max}
                            step={1}
                            value={settings.carSetup[sl.key]}
                            onChange={(e) =>
                              onUpdateSettings({
                                carSetup: {
                                  ...settings.carSetup,
                                  [sl.key]: parseInt(e.target.value, 10),
                                },
                              })
                            }
                            className="h-1.5 w-full cursor-pointer appearance-none rounded bg-zinc-800 accent-amber-400"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* DRAWER 2: PISTA (GP Circuits + 9 Real 3D .GLB Scanned Tracks!) */}
              {activeDrawer === 'track' && (
                <div className="space-y-3">
                  {/* Category Switcher */}
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-zinc-900 p-1">
                    <button
                      type="button"
                      onClick={() => setTrackTab('gp')}
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors whitespace-nowrap ${
                        trackTab === 'gp'
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Grand Prix F1 ({gpCircuits.length} · IA + DRS)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrackTab('real3d')}
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors whitespace-nowrap ${
                        trackTab === 'real3d'
                          ? 'bg-sky-600 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Pistas 3D Reais ({real3DCircuits.length} · .GLB)
                    </button>
                  </div>

                  <div className={`grid gap-1.5 ${trackTab === 'gp' ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-3'}`}>
                    {(trackTab === 'gp' ? gpCircuits : real3DCircuits).map((c) => {
                      const selected = c.id === settings.circuitId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onSelectCircuit(c.id)}
                          aria-pressed={selected}
                          className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-all active:scale-95 ${
                            selected
                              ? c.isReal3DGlb
                                ? 'border-sky-400/90 bg-sky-600/20 text-white'
                                : 'border-red-500/90 bg-red-600/20 text-white'
                              : 'border-white/10 bg-zinc-900/65 text-zinc-300 hover:border-white/25 hover:bg-zinc-900'
                          }`}
                        >
                          <CountryFlag
                            code={c.countryCode}
                            className="w-6 h-4 rounded-[2px] ring-1 ring-white/15 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-display text-xs font-bold leading-tight truncate">
                              {c.id === 'spa' ? 'Spa' : c.name}
                            </div>
                            <div className="text-[10px] text-zinc-400 leading-tight truncate">
                              {c.isReal3DGlb ? `${c.countryName} · ${c.glbSizeMb}` : c.countryName}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Circuit Animated 3D Preview & Telemetry */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center rounded-xl border border-white/10 bg-zinc-900/70 p-3">
                    <div className="relative sm:col-span-6 h-[130px] sm:h-[145px] w-full">
                      <TrackPreview3D
                        circuit={activeCircuit}
                        accentColor={activeConstructor.cssColor}
                        className="h-full w-full"
                      />
                      <div className="pointer-events-none absolute bottom-0.5 right-0.5 flex items-center gap-1.5 text-[9px] font-telemetry font-bold tracking-wider uppercase">
                        <span className="text-sky-400">S1</span>
                        <span className="text-amber-400">S2</span>
                        <span className="text-fuchsia-400">S3</span>
                        <span className="text-emerald-400">· DRS</span>
                      </div>
                    </div>

                    <div className="sm:col-span-6 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <CountryFlag
                            code={activeCircuit.countryCode}
                            className="w-8 h-5 rounded-[3px] ring-1 ring-white/20 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-display text-base font-bold text-white leading-tight truncate">
                              {activeCircuit.name}
                            </div>
                            <div className="text-[11px] text-zinc-400 truncate">
                              {activeCircuit.countryName} · {activeCircuit.cityName}
                            </div>
                          </div>
                        </div>
                        {isSeasonRoundSelected && nextRoundIdx !== null && (
                          <span className="shrink-0 font-telemetry text-[10px] font-bold text-amber-300">
                            Etapa {nextRoundIdx + 1}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 border-y border-white/10 py-2 font-telemetry tabular-nums">
                        <div>
                          <div className="text-[10px] text-zinc-400">Extensão</div>
                          <div className="text-xs sm:text-sm font-bold text-white">
                            {activeCircuit.realLengthKm}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-400">Curvas</div>
                          <div className="text-xs sm:text-sm font-bold text-white">
                            {activeCircuit.cornersCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-zinc-400">Tipo</div>
                          <div className="text-xs sm:text-sm font-bold text-zinc-200 truncate">
                            {activeCircuit.isStreetCircuit ? 'Urbano' : 'Autódromo'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-zinc-400">Dificuldade</span>
                        <div className="flex items-center gap-2">
                          <div className="flex items-center gap-0.5" aria-hidden="true">
                            {[1, 2, 3, 4, 5].map((lvl) => (
                              <span
                                key={lvl}
                                className={`h-1.5 w-3.5 rounded-[2px] ${
                                  lvl <= activeCircuit.difficulty
                                    ? activeCircuit.difficulty >= 5
                                      ? 'bg-red-500'
                                      : activeCircuit.difficulty >= 4
                                        ? 'bg-amber-400'
                                        : 'bg-emerald-400'
                                    : 'bg-zinc-800'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="font-telemetry text-xs font-bold text-zinc-100">
                            {activeCircuit.difficultyLabel}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* DRAWER 3: CORRIDA (Session Format, Laps, Weather & Tire Compound) */}
              {activeDrawer === 'race' && (
                <div className="space-y-4">
                  {/* Session Mode Selector */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-zinc-200">Formato da Sessão</span>
                    <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-zinc-900 p-1">
                      {(
                        [
                          { id: 'race', label: 'Corrida Direta' },
                          { id: 'qualifying_race', label: 'Quali + GP' },
                          { id: 'timetrial', label: 'Treino + Ghost' },
                        ] as { id: SessionMode; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onUpdateSettings({ sessionMode: m.id })}
                          className={`min-h-[34px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                            settings.sessionMode === m.id
                              ? 'bg-red-600 text-white'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Laps Selector */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-zinc-200">
                        <Flag className="h-3.5 w-3.5 text-red-400 shrink-0" />
                        <span>Distância da Corrida (Voltas)</span>
                      </span>
                      <span className="font-telemetry text-xs font-bold text-white tabular-nums">
                        {settings.totalLaps} {settings.totalLaps === 1 ? 'Volta' : 'Voltas'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-1 items-center gap-1 rounded-xl border border-white/10 bg-zinc-900 p-1">
                        {LAP_PRESETS.map((laps) => (
                          <button
                            key={laps}
                            type="button"
                            onClick={() => onUpdateSettings({ totalLaps: laps })}
                            className={`flex-1 min-h-[36px] rounded-lg font-telemetry text-xs font-bold transition-colors ${
                              settings.totalLaps === laps
                                ? 'bg-red-600 text-white'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {laps}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-zinc-900 p-1">
                        <button
                          type="button"
                          onClick={() => adjustLaps(-1)}
                          aria-label="Diminuir Voltas"
                          className="flex h-[36px] w-[36px] items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 active:scale-95"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[28px] text-center font-telemetry text-xs font-bold text-white tabular-nums">
                          {settings.totalLaps}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustLaps(1)}
                          aria-label="Aumentar Voltas"
                          className="flex h-[36px] w-[36px] items-center justify-center rounded-lg text-zinc-300 hover:bg-zinc-800 active:scale-95"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Weather Selector */}
                  <div className="border-t border-white/10 pt-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-zinc-200">Clima e Horário</span>
                      <span className="text-[11px] text-zinc-400">{activeWeather.name}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {WEATHER_PRESET_LIST.map((w) => {
                        const Icon = WEATHER_ICON[w.id];
                        const active = settings.weather === w.id;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => handleSelectWeather(w.id)}
                            aria-pressed={active}
                            className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-all active:scale-95 whitespace-nowrap ${
                              active
                                ? w.id === 'rain'
                                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                  : w.id === 'golden'
                                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                    : 'border-red-500 bg-red-600/25 text-white'
                                : 'border-white/10 bg-zinc-900 text-zinc-400 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span>{w.shortName}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-zinc-400">{activeWeather.description}</p>
                  </div>

                  {/* Tire Compound Selector */}
                  <div className="border-t border-white/10 pt-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-zinc-200">Composto de Pneu Inicial</span>
                      <span className="text-[11px] text-zinc-400">{activeCompound.name}</span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {COMPOUND_LIST.map((comp) => {
                        const spec = TIRE_COMPOUNDS[comp];
                        const active = settings.startingCompound === comp;
                        const recommendedWet = settings.weather === 'rain' && spec.isWetTire;
                        return (
                          <button
                            key={comp}
                            type="button"
                            onClick={() => onUpdateSettings({ startingCompound: comp })}
                            aria-pressed={active}
                            title={`Pneu ${spec.name}`}
                            className={`flex min-h-[42px] flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-xl border px-2 py-1.5 text-xs font-bold transition-all active:scale-95 whitespace-nowrap ${
                              active
                                ? 'border-white/55 bg-zinc-800 text-white'
                                : recommendedWet
                                  ? 'border-sky-400/40 bg-sky-950/35 text-sky-200 hover:border-sky-300'
                                  : 'border-white/10 bg-zinc-900 text-zinc-400 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: spec.cssColor }}
                            />
                            <span>{spec.short}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface PauseMenuProps {
  mode?: 'pause' | 'menu';
  settings: GameSettings;
  gamepadStatus: GamepadStatus;
  gpuProfile: GpuProfile | null;
  customAudioStatus: CustomAudioStatus;
  importingAudio: boolean;
  audioImportError: string | null;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onImportCustomAudio: (files: File | File[]) => void;
  onTestRev: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnToMenu: () => void;
}

const CONTROL_SCHEMES: {
  id: MobileControlScheme;
  label: string;
  desc: string;
}[] = [
  {
    id: 'buttons',
    label: 'Botões',
    desc: 'Anéis circulares deslizáveis à esquerda para direção + Freio e DRS à direita.',
  },
  {
    id: 'tilt',
    label: 'Giroscópio',
    desc: 'Vire inclinando o celular (giroscópio) com zona morta suave e sensibilidade ajustável.',
  },
  {
    id: 'split',
    label: 'Toque Lateral',
    desc: 'Toque na metade esquerda da tela para virar à esquerda e na metade direita para virar à direita.',
  },
];

export const PauseMenu: React.FC<PauseMenuProps> = ({
  mode = 'pause',
  settings,
  gamepadStatus,
  gpuProfile,
  customAudioStatus,
  importingAudio,
  audioImportError,
  onUpdateSettings,
  onImportCustomAudio,
  onTestRev,
  onResume,
  onRestart,
  onReturnToMenu,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSchemeInfo =
    CONTROL_SCHEMES.find((s) => s.id === settings.controlScheme) ?? CONTROL_SCHEMES[0];

  const activeTierInfo = gpuProfile ? TIER_LABEL[gpuProfile.activeTier] : null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 1) {
      onImportCustomAudio(files[0]);
    } else if (files.length > 1) {
      onImportCustomAudio(files);
    }
    // Reset value so selecting the same file again still triggers onChange
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/74 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-2xl border border-white/14 bg-zinc-950 text-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
              {mode === 'menu' ? 'Configurações do Simulador' : 'Corrida Pausada'}
            </h2>
            <p className="text-xs text-zinc-400">
              Motor gráfico GPU adaptativo, áudio V10 19.000 RPM e controles.
            </p>
          </div>
          {mode === 'menu' && (
            <button
              type="button"
              onClick={onResume}
              aria-label="Fechar Configurações"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Scrollable Settings Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* 0. WEATHER & TIME-OF-DAY LIGHTING PRESET */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sun className="h-4 w-4 text-amber-400 shrink-0" />
                <span>Clima e Iluminação</span>
              </div>
              <span className="text-[11px] font-medium text-zinc-400">
                {WEATHER_PRESETS[settings.weather].name}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {WEATHER_PRESET_LIST.map((w) => {
                const Icon = WEATHER_ICON[w.id];
                const active = settings.weather === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onUpdateSettings({ weather: w.id })}
                    aria-pressed={active}
                    className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-all active:scale-95 whitespace-nowrap ${
                      active
                        ? w.id === 'rain'
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : w.id === 'golden'
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : 'border-red-500 bg-red-600/25 text-white'
                        : 'border-white/10 bg-zinc-900 text-zinc-400 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{w.shortName}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {WEATHER_PRESETS[settings.weather].description}
            </p>
          </div>

          {/* 1. ADAPTIVE GPU GRAPHICS ENGINE */}
          <div className="border-t border-white/10 pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-red-400 shrink-0" />
                <span>Gráficos Adaptativos (GPU)</span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10">
                {QUALITY_OPTIONS.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onUpdateSettings({ quality: q.id })}
                    className={`min-h-[32px] rounded-md px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      settings.quality === q.id
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>

            {gpuProfile && activeTierInfo && (
              <div className="rounded-xl border border-white/10 bg-zinc-900/90 px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200 min-w-0">
                    <Cpu className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                    <span className="truncate">{gpuProfile.shortName}</span>
                  </span>
                  <span className={`font-telemetry text-[11px] font-bold shrink-0 ${activeTierInfo.color}`}>
                    {activeTierInfo.name}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-zinc-400 font-telemetry">
                  <span>
                    {gpuProfile.cores} Núcleos · DPR {gpuProfile.effectiveDpr.toFixed(2)}x
                    {settings.quality === 'auto' ? ' (Auto)' : ' (Manual)'}
                  </span>
                  {gpuProfile.dynamicScaled ? (
                    <span className="text-amber-400 font-semibold">
                      Escala Dinâmica FPS ativa
                    </span>
                  ) : (
                    <span>
                      {settings.quality === 'auto'
                        ? 'Ajuste automático < 48 FPS'
                        : `Detectado: ${TIER_LABEL[gpuProfile.detectedTier].name}`}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. SCREAMING F1 V10 AUDIO ENGINE + CUSTOM MP3/WAV IMPORTER */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                {settings.soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-red-400 shrink-0" />
                ) : (
                  <VolumeX className="h-4 w-4 text-zinc-400 shrink-0" />
                )}
                <span>Áudio do Motor F1</span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ soundEnabled: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors ${
                    settings.soundEnabled
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Lig.
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ soundEnabled: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors ${
                    !settings.soundEnabled
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Desl.
                </button>
              </div>
            </div>

            {/* Source Selector: Real F1 Audio + Broadcast Presets (V10 / V8 / V6 Hybrid) + Custom Pack */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">Preset de Motor / Fonte</span>
                <span className="text-[10px] font-telemetry uppercase tracking-wider text-zinc-400">
                  {settings.audioSource === 'real_f1'
                    ? 'Áudio F1 Real · Velocidade'
                    : '3 Camadas RPM'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 rounded-lg bg-zinc-900 p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ audioSource: 'real_f1' })}
                  className={`min-h-[32px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.audioSource === 'real_f1'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  F1 Real
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ audioSource: 'v10' })}
                  className={`min-h-[32px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.audioSource === 'v10'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  V10 19k
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ audioSource: 'v8' })}
                  className={`min-h-[32px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.audioSource === 'v8'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  V8 18k
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ audioSource: 'v6_hybrid' })}
                  className={`min-h-[32px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.audioSource === 'v6_hybrid'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  V6 Hybrid
                </button>
                <button
                  type="button"
                  disabled={!customAudioStatus.loaded}
                  onClick={() => onUpdateSettings({ audioSource: 'custom' })}
                  className={`min-h-[32px] rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.audioSource === 'custom'
                      ? 'bg-red-600 text-white'
                      : customAudioStatus.loaded
                        ? 'text-zinc-400 hover:text-white'
                        : 'text-zinc-600 cursor-not-allowed'
                  }`}
                >
                  Importado
                </button>
              </div>
            </div>

            {/* Hidden File Input (Single or Multi-File Pack) + Import & Test Rev Buttons */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.ogg,.m4a"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={importingAudio}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:bg-zinc-800 active:scale-95 disabled:opacity-60"
              >
                <Upload className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span className="truncate">
                  {importingAudio ? 'Processando...' : 'Importar Som / Pack (.mp3/.wav)'}
                </span>
              </button>

              <button
                type="button"
                onClick={onTestRev}
                className="flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-600/20 px-3 py-2 text-xs font-semibold text-red-200 transition-colors hover:bg-red-600/35 active:scale-95"
              >
                <Zap className="h-3.5 w-3.5 text-red-400 shrink-0" />
                <span>
                  {settings.audioSource === 'real_f1'
                    ? 'Testar Motor F1 Real'
                    : settings.audioSource === 'v6_hybrid'
                      ? 'Testar Giro (13.500 RPM)'
                      : settings.audioSource === 'v8'
                        ? 'Testar Giro (18.000 RPM)'
                        : 'Testar Giro (19.000 RPM)'}
                </span>
              </button>
            </div>

            {audioImportError ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-950/40 px-2.5 py-1.5 text-[11px] text-red-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{audioImportError}</span>
              </div>
            ) : customAudioStatus.loaded && settings.audioSource === 'custom' ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-950/30 px-2.5 py-1.5 text-[11px] text-emerald-300">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate font-medium">{customAudioStatus.fileName}</span>
                </span>
                <span className="font-telemetry text-[10px] text-emerald-200/80 shrink-0">
                  {customAudioStatus.durationSec.toFixed(1)}s · {customAudioStatus.modeLabel || 'Auto-Modulado'}
                </span>
              </div>
            ) : settings.audioSource === 'real_f1' ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-950/30 px-2.5 py-1.5 text-[11px] text-emerald-300">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate font-medium">Motor F1 Real integrado (ativo nos carros)</span>
                </span>
                <span className="font-telemetry text-[10px] text-emerald-200/80 shrink-0">
                  3 Zonas · Acelera c/ Velocidade
                </span>
              </div>
            ) : (
              <p className="text-[11px] text-zinc-400 leading-relaxed">
                Áudio em 3 camadas sincronizado com a velocidade e giro do motor, com corte de marcha, backfire, vento binaural, zebra e pneus.
              </p>
            )}
          </div>

          {/* 3. THROTTLE & MOBILE CONTROLS */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-zinc-200">
                <Gauge className="h-4 w-4 text-zinc-400 shrink-0" />
                <span>Aceleração</span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ autoThrottle: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.autoThrottle
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ autoThrottle: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !settings.autoThrottle
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Manual
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-xs sm:text-sm font-medium text-zinc-200">
                  Transmissão
                </span>
                <span className="text-[11px] text-zinc-400">
                  Manual: Q/E (teclado), LB/RB (controle) ou borboletas − / +
                </span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ transmission: 'auto' })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.transmission === 'auto'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ transmission: 'manual' })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.transmission === 'manual'
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Manual
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-xs sm:text-sm font-medium text-zinc-200">
                  Controle de Tração (TC)
                </span>
                <span className="text-[11px] text-zinc-400">
                  Desligado (Pro) libera sobresterço de potência nas saídas de curva
                </span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10 shrink-0">
                {(
                  [
                    { id: 'off', label: 'Desl.' },
                    { id: 'low', label: 'Médio' },
                    { id: 'full', label: 'Total' },
                  ] as const
                ).map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    onClick={() => onUpdateSettings({ tractionAssist: tc.id })}
                    className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      settings.tractionAssist === tc.id
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tc.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-xs sm:text-sm font-medium text-zinc-200">
                  Retrovisor Virtual 3D
                </span>
                <span className="text-[11px] text-zinc-400">
                  Espelho ao vivo no topo em modo Halo / T-Cam (paisagem)
                </span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ virtualMirror: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.virtualMirror
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Lig.
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ virtualMirror: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !settings.virtualMirror
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Desl.
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-xs sm:text-sm font-medium text-zinc-200">
                  Mãos no Volante
                </span>
                <span className="text-[11px] text-zinc-400">
                  Ocultar mãos dá visão limpa estilo iRacing / ACC no cockpit
                </span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showDriverHands: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !settings.showDriverHands
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Oculto
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showDriverHands: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.showDriverHands
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Visível
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-xs sm:text-sm font-medium text-zinc-200">
                  Traçado Ideal 3D (Zonas de Frenagem)
                </span>
                <span className="text-[11px] text-zinc-400">
                  Verde (aceleração), Amarelo (entrada) e Vermelho (frenagem)
                </span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showRacingLine: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.showRacingLine
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Ativo
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ showRacingLine: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    !settings.showRacingLine
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Oculto
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Smartphone className="h-4 w-4 text-red-400 shrink-0" />
                <span>Controles Mobile</span>
              </div>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10">
                {CONTROL_SCHEMES.map((scheme) => (
                  <button
                    key={scheme.id}
                    type="button"
                    onClick={() => onUpdateSettings({ controlScheme: scheme.id })}
                    className={`min-h-[32px] rounded-md px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      settings.controlScheme === scheme.id
                        ? 'bg-red-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {scheme.label}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              {activeSchemeInfo.desc}
            </p>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-200">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Sensibilidade da Direção (Giroscópio e Controle)</span>
                </span>
                <span className="font-telemetry font-bold text-red-400">
                  {settings.steeringSensitivity.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={2.0}
                step={0.05}
                value={settings.steeringSensitivity}
                onChange={(e) =>
                  onUpdateSettings({
                    steeringSensitivity: parseFloat(e.target.value),
                  })
                }
                aria-label="Sensibilidade da Direção"
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-red-500"
              />
              <div className="flex justify-between text-[10px] text-zinc-500 font-telemetry">
                <span>0.5x Suave</span>
                <span>1.0x Padrão</span>
                <span>2.0x Rápida</span>
              </div>
            </div>
          </div>

          {/* 4. GAMEPAD / CONTROLLER */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Gamepad2 className="h-4 w-4 text-sky-400 shrink-0" />
                <span>Controle / Gamepad</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium">
                {gamepadStatus.connected ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    <span className="text-emerald-400 truncate max-w-[180px]">
                      {gamepadStatus.name}
                    </span>
                  </>
                ) : (
                  <span className="text-zinc-500">Desconectado</span>
                )}
              </div>
            </div>

            <div className="text-[11px] text-zinc-400 leading-relaxed">
              {gamepadStatus.connected ? (
                <span>
                  Analógico / Setas Virar · RT Acel. · LT / X Freio · A / RB DRS · Y Câmera · Start Pausar
                </span>
              ) : (
                <span>
                  Conecte um controle Bluetooth ou USB-C (GameSir, Backbone, Xbox, PlayStation) e pressione qualquer botão.
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-xs sm:text-sm font-medium text-zinc-200">
                Ocultar Controles de Toque com Gamepad
              </span>
              <div className="flex rounded-lg bg-zinc-900 p-1 border border-white/10">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ autoHideTouchOnGamepad: true })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors ${
                    settings.autoHideTouchOnGamepad
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Sim
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ autoHideTouchOnGamepad: false })}
                  className={`min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors ${
                    !settings.autoHideTouchOnGamepad
                      ? 'bg-red-600 text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Não
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Bottom Action Bar */}
        {mode === 'menu' ? (
          <div className="border-t border-white/10 px-5 py-3.5">
            <button
              type="button"
              onClick={onResume}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 font-display text-base font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:scale-95"
            >
              <span>Salvar e Voltar</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 border-t border-white/10 px-5 py-3.5">
            <button
              type="button"
              onClick={onReturnToMenu}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3 py-2.5 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 active:scale-95"
            >
              <Home className="h-4 w-4" />
              <span>Circuitos</span>
            </button>

            <button
              type="button"
              onClick={onRestart}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3 py-2.5 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 active:scale-95"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Reiniciar</span>
            </button>

            <button
              type="button"
              onClick={onResume}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 py-2.5 font-display text-sm sm:text-base font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:scale-95"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Continuar</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface FinishScreenProps {
  telemetry: HudTelemetry;
  career: CareerProfile;
  reward: RaceRewardSummary | null;
  onRestart: () => void;
  onStartFromQuali?: () => void;
  onReturnToMenu: () => void;
  onOpenCareer: (tab?: 'car' | 'driver' | 'championship') => void;
}

export const FinishScreen: React.FC<FinishScreenProps> = ({
  telemetry,
  career,
  reward,
  onRestart,
  onStartFromQuali,
  onReturnToMenu,
  onOpenCareer,
}) => {
  const pos = formatOrdinal(telemetry.position);
  const isPodium = telemetry.position <= 3;

  const podiumColor =
    telemetry.position === 1
      ? 'text-amber-400'
      : telemetry.position === 2
        ? 'text-zinc-200'
        : telemetry.position === 3
          ? 'text-amber-600'
          : 'text-white';

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/78 p-4">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-2xl border border-white/14 bg-zinc-950 p-5 sm:p-6 text-white shadow-2xl">
        {/* Result Headline */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div>
            <span className="text-xs font-medium text-zinc-400">
              {telemetry.circuitName} · {isPodium ? 'Pódio Conquistado' : 'Bandeirada Final'} ·{' '}
              {telemetry.totalLaps} {telemetry.totalLaps === 1 ? 'Volta' : 'Voltas'}
            </span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={`font-display text-4xl font-bold leading-none ${podiumColor}`}>
                {pos.num}
                <span className="text-xl">{pos.suffix}</span>
              </span>
              <span className="font-display text-lg font-semibold text-zinc-300">
                Lugar
              </span>
            </div>
          </div>
          {isPodium && <Trophy className={`h-10 w-10 ${podiumColor}`} />}
        </div>

        {/* Key Race Metrics */}
        <div className="mt-3 grid grid-cols-2 gap-3 border-b border-white/10 pb-3 text-xs">
          <div>
            <div className="text-zinc-400">Tempo Total</div>
            <div className="mt-0.5 font-telemetry text-base font-bold text-white tabular-nums">
              {formatRaceTime(telemetry.raceTimeMs)}
            </div>
          </div>
          <div>
            <div className="text-zinc-400">Melhor Volta</div>
            <div className="mt-0.5 font-telemetry text-base font-bold text-emerald-400 tabular-nums">
              {telemetry.bestLapMs ? formatRaceTime(telemetry.bestLapMs) : '--:--.--'}
            </div>
          </div>
        </div>

        {/* Career Rewards Summary */}
        {reward && (
          <div className="mt-3 border-b border-white/10 pb-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-telemetry tabular-nums">
              <span className="font-sans font-semibold text-zinc-300">
                Recompensas da Carreira
              </span>
              <div className="flex items-center gap-2.5">
                <span className="font-bold text-amber-400">
                  +CR {reward.creditsEarned.toLocaleString('pt-BR')}
                </span>
                <span className="text-zinc-600">·</span>
                <span className="font-bold text-sky-400">+{reward.xpEarned} XP</span>
                {reward.countedForSeason && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="font-bold text-emerald-400">
                      +{reward.championshipPointsEarned} pts (Etapa {reward.seasonRoundNumber})
                    </span>
                  </>
                )}
              </div>
            </div>

            {reward.leveledUp && (
              <div className="text-xs font-semibold text-sky-300">
                Subiu para o Nível {reward.newLevel} (+{reward.skillPointsGained}{' '}
                {reward.skillPointsGained === 1
                  ? 'Ponto de Habilidade'
                  : 'Pontos de Habilidade'}
                )
              </div>
            )}

            {reward.seasonChampion && (
              <div className="text-xs font-semibold text-amber-300">
                Campeão Mundial da Temporada {career.seasonNumber}! Bônus de +CR 4.000 incluído.
              </div>
            )}
          </div>
        )}

        {/* Classification Standings Table */}
        <div className="mt-3 flex-1 overflow-y-auto pr-1">
          <div className="space-y-1">
            {telemetry.standings.map((driver) => {
              const comp = TIRE_COMPOUNDS[driver.tireCompound];
              return (
                <div
                  key={driver.id}
                  className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                    driver.isPlayer
                      ? 'bg-red-600/25 border border-red-500/40 text-white'
                      : 'bg-zinc-900/70 text-zinc-300'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-4 font-telemetry font-bold text-zinc-400 tabular-nums">
                      {driver.position}
                    </span>
                    <span
                      className="h-3 w-1 rounded-xs shrink-0"
                      style={{ backgroundColor: driver.color }}
                    />
                    <span className="font-semibold truncate">
                      {driver.isPlayer ? career.driverName : driver.name}
                    </span>
                    <span
                      className="flex h-4 w-4 items-center justify-center rounded-full border text-[9px] font-bold shrink-0"
                      style={{ borderColor: comp.cssColor, color: comp.cssColor }}
                      title={comp.name}
                    >
                      {comp.short}
                    </span>
                  </div>
                  <span className="font-telemetry text-[11px] font-medium text-zinc-400 tabular-nums shrink-0 ml-2 flex items-center gap-1.5">
                    {telemetry.sessionFastestLapDriverId === driver.id && (
                      <span className="rounded bg-fuchsia-500/25 px-1 py-0.5 text-[9px] font-bold text-fuchsia-300">
                        VMR
                      </span>
                    )}
                    {driver.timePenaltySec > 0 && (
                      <span className="rounded bg-red-500/25 px-1 py-0.5 text-[9px] font-bold text-red-300">
                        +{driver.timePenaltySec}s PEN
                      </span>
                    )}
                    <span>
                      {driver.position === 1
                        ? 'VENCEDOR'
                        : `+${driver.gapSeconds.toFixed(2)}s`}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        {telemetry.qualiCompleted && telemetry.isQualifying && onStartFromQuali ? (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onReturnToMenu}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3 py-2 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 active:scale-95 whitespace-nowrap"
            >
              <Home className="h-4 w-4 shrink-0" />
              <span>Circuitos</span>
            </button>
            <button
              type="button"
              onClick={onStartFromQuali}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 font-display text-xs sm:text-sm font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:scale-95 whitespace-nowrap"
            >
              <Flag className="h-4 w-4 shrink-0" />
              <span>
                LARGAR NO GRID (P{telemetry.qualiGridPosition ?? telemetry.position})
              </span>
            </button>
          </div>
        ) : (
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onReturnToMenu}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3 py-2 text-xs sm:text-sm font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 active:scale-95 whitespace-nowrap"
          >
            <Home className="h-4 w-4 shrink-0" />
            <span>Circuitos</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenCareer(reward?.leveledUp ? 'driver' : 'car')}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs sm:text-sm font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 active:scale-95 whitespace-nowrap"
          >
            <Wrench className="h-4 w-4 shrink-0" />
            <span>Evoluir</span>
          </button>

          <button
            type="button"
            onClick={onRestart}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 font-display text-sm sm:text-base font-bold tracking-wider text-white transition-colors hover:bg-red-500 active:scale-95 whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            <span>Revanche</span>
          </button>
        </div>
        )}
      </div>
    </div>
  );
};
