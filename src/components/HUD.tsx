import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  Pause,
  Zap,
  Maximize2,
  Minimize2,
  Compass,
  Gamepad2,
  Fuel,
  Disc3,
  Wrench,
} from 'lucide-react';
import {
  ControlInput,
  GamepadStatus,
  GameSettings,
  HudTelemetry,
  TIRE_COMPOUNDS,
  TireCompound,
} from '../game/types';

interface HudProps {
  telemetry: HudTelemetry;
  settings: GameSettings;
  gamepadStatus: GamepadStatus;
  isFullscreen: boolean;
  isLandscape: boolean;
  isCompactLandscape: boolean;
  onToggleFullscreenLandscape: () => void;
  onToggleCamera: () => void;
  onPause: () => void;
  onTouchInput: (partial: Partial<ControlInput>) => void;
  onTogglePitRequest: () => void;
  onSelectNextPitCompound: (compound: TireCompound) => void;
}

export function formatOrdinal(n: number): { num: string; suffix: string } {
  return { num: String(n), suffix: 'º' };
}

export function formatRaceTime(ms: number): string {
  const clamped = Math.max(0, ms);
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const hundredths = Math.floor((clamped % 1000) / 10);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function formatLapMsPrecise(ms: number): string {
  const clamped = Math.max(0, ms);
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = Math.floor(clamped % 1000);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function triggerHaptic(ms = 15) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Safely ignore if blocked by browser policy
  }
}

function getOrientationAngle(): number {
  if (typeof window === 'undefined') return 0;
  if (window.screen?.orientation && typeof window.screen.orientation.angle === 'number') {
    return window.screen.orientation.angle;
  }
  const legacy = (window as unknown as { orientation?: number }).orientation;
  if (typeof legacy === 'number') return legacy;
  return window.innerWidth > window.innerHeight ? 90 : 0;
}

const RPM_SEGMENTS = 15;
const TILT_DEADZONE_DEG = 3.5;
const TILT_MAX_DEG = 26;
const COMPOUND_CHOICES: TireCompound[] = ['soft', 'medium', 'hard', 'inter', 'wet'];

export const HUD: React.FC<HudProps> = ({
  telemetry,
  settings,
  gamepadStatus,
  isFullscreen,
  isLandscape,
  isCompactLandscape,
  onToggleFullscreenLandscape,
  onToggleCamera,
  onPause,
  onTouchInput,
  onTogglePitRequest,
  onSelectNextPitCompound,
}) => {
  const steerPointerIdRef = useRef<number | null>(null);
  const steerDirectionRef = useRef<-1 | 0 | 1>(0);
  const steerPadRef = useRef<HTMLDivElement | null>(null);
  const splitPointersRef = useRef<Map<number, -1 | 1>>(new Map());

  const [steerSide, setSteerSide] = useState<-1 | 0 | 1>(0);
  const [brakeHeld, setBrakeHeld] = useState(false);
  const [gasHeld, setGasHeld] = useState(false);
  const [drsHeld, setDrsHeld] = useState(false);

  const [tiltSteerValue, setTiltSteerValue] = useState(0);
  const [needsTiltPermission, setNeedsTiltPermission] = useState(false);
  const [tiltSensorActive, setTiltSensorActive] = useState(false);

  const hideTouchControls =
    gamepadStatus.connected && settings.autoHideTouchOnGamepad;

  const updateSteerDirection = useCallback(
    (nextDir: -1 | 0 | 1, hapticOnChange = true) => {
      if (steerDirectionRef.current !== nextDir) {
        if (hapticOnChange && nextDir !== 0) {
          triggerHaptic(15);
        }
        steerDirectionRef.current = nextDir;
        setSteerSide(nextDir);
        onTouchInput({ steer: nextDir });
      }
    },
    [onTouchInput]
  );

  useEffect(() => {
    steerPointerIdRef.current = null;
    steerDirectionRef.current = 0;
    splitPointersRef.current.clear();
    setSteerSide(0);
    setBrakeHeld(false);
    setGasHeld(false);
    setDrsHeld(false);
    setTiltSteerValue(0);
    onTouchInput({ steer: 0, throttle: 0, brake: 0, drsPressed: false });
  }, [settings.controlScheme, hideTouchControls, onTouchInput]);

  // Tilt / Gyroscope Steering
  useEffect(() => {
    if (settings.controlScheme !== 'tilt' || hideTouchControls) {
      setTiltSensorActive(false);
      return;
    }

    const DoeClass = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    const requiresExplicitPerm =
      typeof DoeClass !== 'undefined' && typeof DoeClass.requestPermission === 'function';

    let receivedData = false;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      const beta = e.beta;
      const gamma = e.gamma;
      if (beta === null && gamma === null) return;

      if (!receivedData) {
        receivedData = true;
        setTiltSensorActive(true);
        setNeedsTiltPermission(false);
      }

      const angle = ((getOrientationAngle() % 360) + 360) % 360;
      let rawTiltDeg = 0;

      if (angle === 90) rawTiltDeg = beta ?? 0;
      else if (angle === 270) rawTiltDeg = -(beta ?? 0);
      else if (angle === 180) rawTiltDeg = -(gamma ?? 0);
      else rawTiltDeg = gamma ?? 0;

      const absTilt = Math.abs(rawTiltDeg);
      let normalized = 0;
      if (absTilt > TILT_DEADZONE_DEG) {
        const effective = (absTilt - TILT_DEADZONE_DEG) / (TILT_MAX_DEG - TILT_DEADZONE_DEG);
        normalized = Math.sign(rawTiltDeg) * Math.min(1, effective * settings.steeringSensitivity);
      }

      setTiltSteerValue(normalized);
      onTouchInput({ steer: normalized });
    };

    window.addEventListener('deviceorientation', handleOrientation, true);

    const checkTimer = window.setTimeout(() => {
      if (!receivedData && requiresExplicitPerm) {
        setNeedsTiltPermission(true);
      }
    }, 600);

    return () => {
      window.clearTimeout(checkTimer);
      window.removeEventListener('deviceorientation', handleOrientation, true);
      onTouchInput({ steer: 0 });
    };
  }, [settings.controlScheme, settings.steeringSensitivity, hideTouchControls, onTouchInput]);

  const handleRequestTiltPermission = async () => {
    triggerHaptic(15);
    try {
      const DoeClass = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DoeClass?.requestPermission === 'function') {
        const res = await DoeClass.requestPermission();
        if (res === 'granted') {
          setNeedsTiltPermission(false);
          setTiltSensorActive(true);
        }
      }
    } catch {
      setNeedsTiltPermission(false);
    }
  };

  // Slideable Steering Pad
  const evaluateSteerPadX = (clientX: number): -1 | 1 => {
    const el = steerPadRef.current;
    if (!el) return -1;
    const rect = el.getBoundingClientRect();
    return clientX < rect.left + rect.width * 0.5 ? -1 : 1;
  };

  const handleSteerPadDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    steerPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    updateSteerDirection(evaluateSteerPadX(e.clientX), true);
  };

  const handleSteerPadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (steerPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateSteerDirection(evaluateSteerPadX(e.clientX), true);
  };

  const handleSteerPadUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (steerPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    steerPointerIdRef.current = null;
    updateSteerDirection(0, false);
  };

  // Split-Screen Tap
  const syncSplitPointers = () => {
    let sum = 0;
    splitPointersRef.current.forEach((dir) => {
      sum += dir;
    });
    const nextDir: -1 | 0 | 1 = sum < 0 ? -1 : sum > 0 ? 1 : 0;
    updateSteerDirection(nextDir, false);
  };

  const handleSplitDown = (dir: -1 | 1) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    triggerHaptic(15);
    splitPointersRef.current.set(e.pointerId, dir);
    syncSplitPointers();
  };

  const handleSplitUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!splitPointersRef.current.has(e.pointerId)) return;
    e.preventDefault();
    splitPointersRef.current.delete(e.pointerId);
    syncSplitPointers();
  };

  const renderDrsButton = (compact = false) => {
    const sizeClass = compact ? 'h-[58px] w-[58px]' : 'h-[66px] w-[66px] sm:h-[74px] sm:w-[74px]';
    const radius = 29;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - Math.max(0, Math.min(1, telemetry.drsCharge)));
    const isActive = telemetry.drsActive || drsHeld;
    const ringColor = isActive
      ? '#34d399'
      : telemetry.drsAvailable
        ? '#38bdf8'
        : '#71717a';

    return (
      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          triggerHaptic(15);
          setDrsHeld(true);
          onTouchInput({ drsPressed: true });
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDrsHeld(false);
          onTouchInput({ drsPressed: false });
        }}
        onPointerCancel={() => {
          setDrsHeld(false);
          onTouchInput({ drsPressed: false });
        }}
        aria-label="Ativar DRS"
        className={`group relative flex flex-col items-center justify-center rounded-full transition-transform duration-100 active:scale-92 ${sizeClass} ${
          isActive
            ? 'scale-94 bg-emerald-500/90 text-zinc-950 shadow-[0_0_24px_rgba(16,185,129,0.55)]'
            : telemetry.drsAvailable
              ? 'bg-zinc-950/78 text-sky-300 shadow-[0_0_18px_rgba(56,189,248,0.3)]'
              : 'bg-zinc-950/65 text-zinc-400'
        }`}
      >
        {/* Radial DRS Charge Progress Ring */}
        <svg
          viewBox="0 0 68 68"
          className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="34"
            cy="34"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="3.2"
          />
          <circle
            cx="34"
            cy="34"
            r={radius}
            fill="none"
            stroke={ringColor}
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-all duration-100"
          />
        </svg>

        <Zap
          className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${
            isActive ? 'fill-current text-zinc-950' : ''
          }`}
        />
        <span className="mt-0.5 font-display text-[10px] sm:text-[11px] font-bold tracking-widest leading-none">
          DRS
        </span>
      </button>
    );
  };

  const renderPedalsCluster = (compact = false) => (
    <div className="pointer-events-auto flex flex-col items-end gap-2.5 touch-none select-none">
      {settings.controlScheme === 'buttons' && (
        <div className="pr-1">{renderDrsButton(compact)}</div>
      )}

      <div className="flex items-end gap-2.5">
        {/* Modern Sculpted F1 Carbon-Metal Brake Pedal */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            triggerHaptic(15);
            setBrakeHeld(true);
            onTouchInput({ brake: 1 });
          }}
          onPointerUp={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setBrakeHeld(false);
            onTouchInput({ brake: 0 });
          }}
          onPointerCancel={() => {
            setBrakeHeld(false);
            onTouchInput({ brake: 0 });
          }}
          aria-label="Freio"
          className={`relative flex flex-col items-center justify-center transition-all duration-100 ${
            compact
              ? settings.autoThrottle
                ? 'h-[78px] w-[88px]'
                : 'h-[74px] w-[68px]'
              : settings.autoThrottle
                ? 'h-[94px] w-[104px] sm:h-[104px] sm:w-[112px]'
                : 'h-[88px] w-[76px] sm:h-[96px] sm:w-[84px]'
          } ${brakeHeld ? 'scale-[0.93] translate-y-0.5' : ''}`}
        >
          {/* Sculpted Beveled Racing Brake Pedal SVG */}
          <svg
            viewBox="0 0 100 104"
            className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)]"
            aria-hidden="true"
          >
            <path
              d="M16 4 H84 L96 18 V86 L82 100 H18 L4 86 V18 Z"
              fill={brakeHeld ? 'rgba(220, 38, 38, 0.88)' : 'rgba(12, 14, 18, 0.62)'}
              stroke={brakeHeld ? 'rgba(254, 202, 202, 0.95)' : 'rgba(239, 68, 68, 0.55)'}
              strokeWidth="2.4"
            />
            {/* CNC Machined Horizontal Grip Grooves */}
            <g
              stroke={brakeHeld ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.16)'}
              strokeWidth="3"
              strokeLinecap="round"
            >
              <line x1="26" y1="22" x2="74" y2="22" />
              <line x1="22" y1="34" x2="78" y2="34" />
              <line x1="22" y1="46" x2="78" y2="46" />
            </g>
            {/* Glowing Bottom Pedal Edge Accent */}
            <line
              x1="28"
              y1="91"
              x2="72"
              y2="91"
              stroke={brakeHeld ? '#ffffff' : '#ef4444'}
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          </svg>
          <span
            className={`relative z-10 mt-6 font-display font-bold tracking-widest ${
              compact ? 'text-[10px]' : 'text-xs sm:text-sm'
            } ${brakeHeld ? 'text-white' : 'text-red-400'}`}
          >
            FREIO
          </span>
        </button>

        {/* Modern Sculpted F1 Accelerator Pedal (Manual Throttle Mode) */}
        {!settings.autoThrottle && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              triggerHaptic(15);
              setGasHeld(true);
              onTouchInput({ throttle: 1 });
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setGasHeld(false);
              onTouchInput({ throttle: 0 });
            }}
            onPointerCancel={() => {
              setGasHeld(false);
              onTouchInput({ throttle: 0 });
            }}
            aria-label="Acelerar"
            className={`relative flex flex-col items-center justify-center transition-all duration-100 ${
              compact
                ? 'h-[92px] w-[62px]'
                : 'h-[108px] w-[72px] sm:h-[120px] sm:w-[78px]'
            } ${gasHeld ? 'scale-[0.93] translate-y-0.5' : ''}`}
          >
            <svg
              viewBox="0 0 80 124"
              className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)]"
              aria-hidden="true"
            >
              <path
                d="M14 4 H66 L76 16 V108 L64 120 H16 L4 108 V16 Z"
                fill={gasHeld ? 'rgba(16, 185, 129, 0.88)' : 'rgba(12, 14, 18, 0.62)'}
                stroke={gasHeld ? 'rgba(167, 243, 208, 0.95)' : 'rgba(52, 211, 153, 0.5)'}
                strokeWidth="2.4"
              />
              {/* Machined Perforated Gas Pedal Grip Slots */}
              <g
                fill={gasHeld ? 'rgba(9,9,11,0.38)' : 'rgba(255,255,255,0.14)'}
              >
                <rect x="20" y="20" width="40" height="7" rx="3.5" />
                <rect x="20" y="34" width="40" height="7" rx="3.5" />
                <rect x="20" y="48" width="40" height="7" rx="3.5" />
                <rect x="20" y="62" width="40" height="7" rx="3.5" />
              </g>
              <line
                x1="22"
                y1="110"
                x2="58"
                y2="110"
                stroke={gasHeld ? '#09090b' : '#34d399'}
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </svg>
            <span
              className={`relative z-10 mt-10 font-display font-bold tracking-widest ${
                compact ? 'text-[10px]' : 'text-xs'
              } ${gasHeld ? 'text-zinc-950' : 'text-emerald-400'}`}
            >
              ACEL.
            </span>
          </button>
        )}
      </div>
    </div>
  );

  const pos = formatOrdinal(telemetry.position);
  const litRpmSegments = Math.round(telemetry.rpmRatio * RPM_SEGMENTS);
  const activeTireSpec = TIRE_COMPOUNDS[telemetry.tireCompound];
  const lowFuel = telemetry.fuel < 15;
  const lowTires = telemetry.tireWear < 25;
  const showPitGuideBanner =
    telemetry.phase === 'racing' &&
    telemetry.pitPhase !== 'box' &&
    !telemetry.pitLimiterActive &&
    !telemetry.limpMode &&
    (telemetry.pitRequested || telemetry.fuel < 20 || telemetry.tireWear < 30);

  const pitRemainingSec = Math.max(
    0,
    telemetry.pitStopDuration * (1 - telemetry.pitStopProgress)
  );

  const gearLabel = telemetry.gear <= 0 ? 'N' : String(telemetry.gear);
  const throttlePct = Math.round(Math.max(0, Math.min(1, telemetry.throttle)) * 100);
  const brakePct = Math.round(Math.max(0, Math.min(1, telemetry.brake)) * 100);
  const ersPct = Math.round(Math.max(0, Math.min(1, telemetry.drsCharge)) * 100);

  // Split minimap path into 3 distinct sector polylines for HD sector coloring (S1 Amber, S2 Sky, S3 Crisp White)
  const pathLen = telemetry.minimapPath.length;
  const s1End = Math.max(2, Math.floor(pathLen / 3));
  const s2End = Math.max(s1End + 1, Math.floor((pathLen * 2) / 3));
  const s1Points =
    pathLen > 2
      ? telemetry.minimapPath
          .slice(0, s1End + 1)
          .map((pt) => `${pt.x},${pt.y}`)
          .join(' ')
      : '';
  const s2Points =
    pathLen > 2
      ? telemetry.minimapPath
          .slice(s1End, s2End + 1)
          .map((pt) => `${pt.x},${pt.y}`)
          .join(' ')
      : '';
  const s3Points =
    pathLen > 2
      ? [...telemetry.minimapPath.slice(s2End), telemetry.minimapPath[0]]
          .map((pt) => `${pt.x},${pt.y}`)
          .join(' ')
      : '';
  const pitLanePoints =
    telemetry.minimapPitPath.length >= 2
      ? telemetry.minimapPitPath.map((pt) => `${pt.x},${pt.y}`).join(' ')
      : '';

  const activeAlertPill: { text: string; className: string } | null = (() => {
    if (telemetry.phase !== 'racing') return null;
    if (telemetry.wrongWay) {
      return {
        text: 'SENTIDO INVERSO',
        className: 'border-red-500/70 bg-red-950/92 text-red-200',
      };
    }
    if (telemetry.pitLimiterActive) {
      return {
        text: 'LIMITADOR DE BOX · 80 KM/H',
        className: 'border-amber-400/70 bg-zinc-950/92 text-amber-300',
      };
    }
    if (telemetry.limpMode) {
      return {
        text: isLandscape
          ? 'SEM COMBUSTÍVEL · MODO LENTO (80 KM/H) — ENTRE NO BOX'
          : 'SEM COMBUSTÍVEL · ENTRE NO BOX',
        className: 'border-red-500/80 bg-red-950/94 text-red-200',
      };
    }
    if (showPitGuideBanner) {
      return {
        text:
          telemetry.fuel < 20
            ? isLandscape
              ? 'COMBUSTÍVEL BAIXO · SIGA A LINHA VERDE DO BOX'
              : 'COMBUSTÍVEL BAIXO · BOX'
            : telemetry.tireWear < 30
              ? isLandscape
                ? 'PNEUS GASTOS · SIGA A LINHA VERDE DO BOX'
                : 'PNEUS GASTOS · BOX'
              : isLandscape
                ? 'BOX NESTA VOLTA · SIGA A LINHA VERDE'
                : 'BOX NESTA VOLTA',
        className: 'border-emerald-400/65 bg-zinc-950/92 text-emerald-300',
      };
    }
    if (telemetry.slipstream) {
      return {
        text: 'VÁCUO · SLIPSTREAM',
        className: 'border-sky-400/60 bg-zinc-950/90 text-sky-300',
      };
    }
    if (
      telemetry.weather === 'rain' &&
      !activeTireSpec.isWetTire &&
      telemetry.pitPhase !== 'box'
    ) {
      return {
        text: isLandscape
          ? 'PISTA MOLHADA · USE BOX P/ PNEUS INTER / CHUVA'
          : 'PISTA MOLHADA · PNEUS CHUVA',
        className: 'border-sky-400/65 bg-zinc-950/92 text-sky-300',
      };
    }
    if (telemetry.offTrack) {
      return {
        text: isLandscape ? 'FORA DA PISTA · GRAMA NOS PNEUS' : 'FORA DA PISTA',
        className: 'border-amber-500/55 bg-zinc-950/90 text-amber-300',
      };
    }
    if (telemetry.tireDirt > 0.25) {
      return {
        text: `PNEUS SUJOS (${Math.round(telemetry.tireDirt * 100)}%)`,
        className: 'border-lime-500/50 bg-zinc-950/88 text-lime-300',
      };
    }
    return null;
  })();

  const renderMinimapCard = (portraitCorner = false) => {
    if (pathLen <= 2) return null;
    return (
      <div
        className={`relative flex items-center gap-2 rounded-xl border border-white/14 bg-zinc-950/78 shadow-xl ${
          portraitCorner
            ? 'p-1.5'
            : isCompactLandscape
              ? 'px-2 py-1'
              : 'px-2.5 py-1.5'
        }`}
      >
        <svg
          viewBox="0 0 100 100"
          className={
            portraitCorner
              ? 'h-[68px] w-[68px]'
              : isCompactLandscape
                ? 'h-[62px] w-[62px]'
                : 'h-[78px] w-[78px] sm:h-[92px] sm:w-[92px]'
          }
          aria-label="Mapa da Pista"
        >
          {/* Dark outer track outline for maximum contrast */}
          <polygon
            points={telemetry.minimapPath.map((pt) => `${pt.x},${pt.y}`).join(' ')}
            fill="none"
            stroke="rgba(5,7,11,0.92)"
            strokeWidth="9.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Pit Lane Bypass (dashed emerald) */}
          {pitLanePoints && (
            <polyline
              points={pitLanePoints}
              fill="none"
              stroke="#34d399"
              strokeWidth="2.6"
              strokeDasharray="3.2 2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity="0.88"
            />
          )}

          {/* Sector-colored circuit path (S1 Amber, S2 Sky Blue, S3 Crisp White) */}
          <polyline
            points={s1Points}
            fill="none"
            stroke="#facc15"
            strokeWidth="4.0"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <polyline
            points={s2Points}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="4.0"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <polyline
            points={s3Points}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth="4.0"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Start/Finish Line Marker */}
          <rect
            x={telemetry.minimapStart.x - 4.2}
            y={telemetry.minimapStart.y - 1.6}
            width="8.4"
            height="3.2"
            rx="1"
            fill="#ef4444"
            stroke="#ffffff"
            strokeWidth="0.6"
          />

          {/* Live Rival Car Dots */}
          {telemetry.minimapCars
            .filter((c) => !c.isPlayer)
            .map((car) => (
              <circle
                key={car.id}
                cx={car.x}
                cy={car.y}
                r="2.9"
                fill={car.color}
                stroke="#09090b"
                strokeWidth="0.9"
              />
            ))}

          {/* Player Directional Arrow */}
          {telemetry.minimapCars
            .filter((c) => c.isPlayer)
            .map((car) => (
              <g
                key={car.id}
                transform={`translate(${car.x}, ${car.y}) rotate(${telemetry.playerHeadingDeg})`}
              >
                <circle cx="0" cy="0" r="7.2" fill="#ef4444" fillOpacity="0.28" />
                <polygon
                  points="0,-6.8 4.6,5.0 0,2.3 -4.6,5.0"
                  fill="#ffffff"
                  stroke="#ef4444"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </g>
            ))}
        </svg>

        {/* Compact Circuit & Position Readout alongside Minimap in Landscape */}
        {!portraitCorner && (
          <div className="hidden sm:flex flex-col items-start justify-center pr-1 leading-tight">
            <span className="font-display text-[10px] font-bold tracking-widest text-zinc-400 uppercase">
              {telemetry.circuitName}
            </span>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="font-display text-lg font-bold text-white tabular-nums">
                P{pos.num}
              </span>
              <span className="font-telemetry text-[10px] text-zinc-400">
                /{telemetry.totalCars}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[8px] font-display font-bold tracking-wider">
              <span className="text-amber-400">S1</span>
              <span className="text-sky-400">S2</span>
              <span className="text-zinc-200">S3</span>
              <span className="text-emerald-400">PIT</span>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* SPLIT-SCREEN TAP STEERING OVERLAY */}
      {!hideTouchControls && settings.controlScheme === 'split' && (
        <div className="fixed inset-0 z-10 flex touch-none select-none">
          <div
            onPointerDown={handleSplitDown(-1)}
            onPointerUp={handleSplitUp}
            onPointerCancel={handleSplitUp}
            aria-label="Toque no lado esquerdo para virar à esquerda"
            className={`relative flex h-full w-1/2 items-center justify-start pl-3 transition-all duration-100 ${
              steerSide === -1
                ? 'bg-gradient-to-r from-red-600/20 via-red-600/5 to-transparent'
                : 'bg-transparent'
            }`}
          >
            <div
              className={`pointer-events-none flex h-14 w-10 items-center justify-center rounded-full border transition-all duration-100 ${
                steerSide === -1
                  ? 'scale-105 border-red-400/90 bg-red-600/80 text-white shadow-[0_0_20px_rgba(239,68,68,0.5)]'
                  : 'border-white/15 bg-zinc-950/45 text-white/50'
              }`}
            >
              <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none" aria-hidden="true">
                <path
                  d="M17.5 6.5L10 14L17.5 21.5"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>
          <div
            onPointerDown={handleSplitDown(1)}
            onPointerUp={handleSplitUp}
            onPointerCancel={handleSplitUp}
            aria-label="Toque no lado direito para virar à direita"
            className={`relative flex h-full w-1/2 items-center justify-end pr-3 transition-all duration-100 ${
              steerSide === 1
                ? 'bg-gradient-to-l from-red-600/20 via-red-600/5 to-transparent'
                : 'bg-transparent'
            }`}
          >
            <div
              className={`pointer-events-none flex h-14 w-10 items-center justify-center rounded-full border transition-all duration-100 ${
                steerSide === 1
                  ? 'scale-105 border-red-400/90 bg-red-600/80 text-white shadow-[0_0_20px_rgba(239,68,68,0.5)]'
                  : 'border-white/15 bg-zinc-950/45 text-white/50'
              }`}
            >
              <svg viewBox="0 0 28 28" className="h-6 w-6" fill="none" aria-hidden="true">
                <path
                  d="M10.5 6.5L18 14L10.5 21.5"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>
        </div>
      )}

      {/* TOP-CENTER OVERLAY: Landscape Minimap + Start Lights + Pit Box Card (+ Landscape Alert Pill) */}
      <div
        className={`pointer-events-none fixed left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5 max-w-[92vw] ${
          !isLandscape
            ? 'top-[214px]'
            : isCompactLandscape
              ? 'top-1.5'
              : 'top-2.5'
        }`}
      >
        {/* In Landscape, keep the HD Translucent Minimap centered above cockpit */}
        {isLandscape && renderMinimapCard(false)}

        {/* Race Start Lights */}
        {(telemetry.phase === 'countdown' || telemetry.countdownLights === -1) && (
          <div className="pointer-events-none flex flex-col items-center gap-1 rounded-xl border border-white/15 bg-zinc-950/90 px-3.5 py-2 shadow-xl">
            <div className="flex items-center gap-2 sm:gap-2.5">
              {[1, 2, 3, 4, 5].map((idx) => {
                const isLit =
                  telemetry.countdownLights > 0 && idx <= telemetry.countdownLights;
                return (
                  <div
                    key={idx}
                    className={`h-5 w-5 sm:h-6 sm:w-6 rounded-full border-2 transition-colors duration-75 ${
                      isLit
                        ? 'border-red-300 bg-red-600 shadow-[0_0_14px_rgba(239,68,68,0.95)]'
                        : 'border-zinc-700 bg-zinc-900'
                    }`}
                  />
                );
              })}
            </div>
            <span className="font-display text-[11px] font-bold tracking-widest text-zinc-100">
              {telemetry.countdownLights === -1 ? 'LUZES APAGADAS — VAI!' : 'PREPARE-SE'}
            </span>
          </div>
        )}

        {/* Single Compact Non-Overlapping Contextual Alert Pill (Landscape top-center) */}
        {isLandscape && activeAlertPill && (
          <div
            className={`pointer-events-none rounded-md border px-2.5 py-0.5 font-display text-[10px] sm:text-[11px] font-bold tracking-wider shadow-md whitespace-nowrap ${activeAlertPill.className}`}
          >
            {activeAlertPill.text}
          </div>
        )}

        {/* PIT STOP PROGRESS & NEXT TIRE COMPOUND CARD */}
        {telemetry.phase === 'racing' && telemetry.pitPhase === 'box' && (
          <div className="pointer-events-auto w-[285px] sm:w-[330px] rounded-2xl border border-emerald-400/50 bg-zinc-950/94 p-2.5 sm:p-3 text-white shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Disc3 className="h-4 w-4 animate-spin text-emerald-400" />
                <span className="font-display text-xs sm:text-sm font-bold tracking-wider text-emerald-400">
                  {telemetry.pitStopProgress >= 0.9 ? 'LIBERADO — ACELERA!' : 'PIT STOP · REABASTECENDO'}
                </span>
              </div>
              <span className="font-telemetry text-sm sm:text-base font-bold text-white">
                {pitRemainingSec.toFixed(1)}s
              </span>
            </div>

            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full bg-emerald-400 transition-all duration-75"
                style={{ width: `${Math.round(telemetry.pitStopProgress * 100)}%` }}
              />
            </div>

            <div className="mt-1.5 flex items-center justify-between text-[10px] sm:text-[11px] text-zinc-300">
              <span>Combustível: {telemetry.fuel}%</span>
              <span>Composto: {TIRE_COMPOUNDS[telemetry.pitNextCompound].name}</span>
            </div>

            <div className="mt-2 grid grid-cols-5 gap-1">
              {COMPOUND_CHOICES.map((comp) => {
                const spec = TIRE_COMPOUNDS[comp];
                const selected = telemetry.pitNextCompound === comp;
                return (
                  <button
                    key={comp}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic(14);
                      onSelectNextPitCompound(comp);
                    }}
                    title={`Pneu ${spec.name}`}
                    className={`flex flex-col items-center rounded-xl border px-1 py-1 text-[10px] font-bold transition-all active:scale-95 ${
                      selected
                        ? 'border-white bg-zinc-800 text-white shadow-md'
                        : 'border-white/12 bg-zinc-900/90 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <span
                      className="mb-0.5 h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: spec.cssColor }}
                    />
                    <span className="truncate w-full text-center">{spec.short}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* FOREGROUND CLEAN COCKPIT HUD LAYER (Bottom-Center 100% Open for 3D Steering Wheel & Hands) */}
      <div
        className={`pointer-events-none fixed inset-0 z-20 flex flex-col justify-between ${
          isCompactLandscape ? 'px-2 py-1.5' : 'p-2.5 sm:p-4'
        }`}
      >
        {/* TOP ROW: TOP-LEFT F1 TIMING TOWER (+ Portrait Alert Pill) | TOP-RIGHT SECTOR TIMER (+ Portrait Minimap) */}
        <div className="flex items-start justify-between gap-2">
          {/* TOP-LEFT: SLEEK F1 BROADCAST TIMING TOWER */}
          <div className="flex flex-col items-start gap-1.5 max-w-[54vw]">
            <div
              className={`overflow-hidden rounded-xl border border-white/14 bg-zinc-950/82 shadow-xl ${
                isCompactLandscape
                  ? 'w-[164px]'
                  : !isLandscape
                    ? 'w-[154px]'
                    : 'w-[186px] sm:w-[214px]'
              }`}
            >
              <div className="flex items-center justify-between border-b border-white/12 bg-zinc-900/90 px-2 py-1">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="h-3 w-1 rounded-xs bg-red-600 shrink-0" />
                  <span className="font-display text-[9px] sm:text-[11px] font-bold tracking-wider text-white uppercase truncate">
                    {telemetry.circuitName}
                  </span>
                </div>
                <span className="font-telemetry text-[9px] sm:text-[11px] font-bold text-zinc-200 whitespace-nowrap shrink-0 ml-1">
                  V{telemetry.lap}/{telemetry.totalLaps}
                </span>
              </div>

              <div className="divide-y divide-white/[0.05] px-1.5 py-0.5">
                {(() => {
                  const maxVisible = isCompactLandscape ? 4 : isLandscape ? 5 : 5;
                  const rows = telemetry.standings.slice(0, maxVisible);
                  const playerRow = telemetry.standings.find((d) => d.isPlayer);
                  if (playerRow && !rows.some((r) => r.isPlayer)) {
                    rows[rows.length - 1] = playerRow;
                  }
                  return rows.map((driver) => {
                    const comp = TIRE_COMPOUNDS[driver.tireCompound];
                    return (
                      <div
                        key={driver.id}
                        className={`flex items-center justify-between px-1 py-[2px] text-[10px] sm:text-[11px] leading-tight ${
                          driver.isPlayer
                            ? 'rounded bg-red-600/32 text-white font-bold'
                            : 'text-zinc-200/90'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-3.5 text-center font-telemetry font-bold text-zinc-300 tabular-nums">
                            {driver.position}
                          </span>
                          <span
                            className="h-2.5 w-[3px] rounded-xs shrink-0"
                            style={{ backgroundColor: driver.color }}
                          />
                          <span className="font-display font-bold tracking-wider">
                            {driver.shortCode}
                          </span>
                          <span
                            className="flex h-3.5 w-3.5 items-center justify-center rounded-full border text-[8px] font-bold shrink-0"
                            style={{
                              borderColor: comp.cssColor,
                              color: comp.cssColor,
                            }}
                          >
                            {comp.short}
                          </span>
                        </div>
                        <span className="font-telemetry text-[9px] sm:text-[10px] text-zinc-300 tabular-nums shrink-0 ml-1">
                          {driver.inPit
                            ? 'BOX'
                            : driver.position === 1
                              ? 'LÍDER'
                              : `+${driver.gapSeconds.toFixed(1)}s`}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            {/* Portrait-mode Single Compact Alert Pill positioned cleanly below Leaderboard (zero overlap!) */}
            {!isLandscape && activeAlertPill && (
              <div
                className={`pointer-events-none max-w-[215px] rounded-md border px-2 py-0.5 font-display text-[9.5px] font-bold tracking-wider shadow-md leading-snug ${activeAlertPill.className}`}
              >
                {activeAlertPill.text}
              </div>
            )}
          </div>

          {/* TOP-RIGHT: UTILITY BUTTONS + S1/S2/S3 SECTOR BARS & LIVE LAP TIMER (+ Portrait Minimap below) */}
          <div className="flex flex-col items-end gap-1.5">
            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic(12);
                  onToggleFullscreenLandscape();
                }}
                aria-label={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia Paisagem'}
                className={`flex items-center justify-center rounded-lg border border-white/15 bg-zinc-950/84 text-white transition-colors hover:bg-zinc-800 active:scale-95 shrink-0 ${
                  isCompactLandscape || !isLandscape ? 'h-[32px] w-[32px]' : 'h-[36px] w-[36px]'
                }`}
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5 text-zinc-200" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5 text-zinc-200" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic(12);
                  onToggleCamera();
                }}
                aria-label="Alternar Câmera"
                className={`flex items-center gap-1 rounded-lg border border-white/15 bg-zinc-950/84 text-[11px] font-semibold text-white transition-colors hover:bg-zinc-800 active:scale-95 whitespace-nowrap shrink-0 ${
                  isCompactLandscape || !isLandscape ? 'h-[32px] px-2' : 'h-[36px] px-2.5'
                }`}
              >
                <Camera className="h-3.5 w-3.5 text-zinc-300" />
                <span className="hidden sm:inline">
                  {telemetry.cameraMode === 'chase' ? 'Externa' : 'Cockpit'}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic(12);
                  onPause();
                }}
                aria-label="Pausar Corrida"
                className={`flex items-center justify-center rounded-lg border border-white/15 bg-zinc-950/84 text-white transition-colors hover:bg-zinc-800 active:scale-95 ${
                  isCompactLandscape || !isLandscape ? 'h-[32px] w-[32px]' : 'h-[36px] w-[36px]'
                }`}
              >
                <Pause className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Broadcast S1 / S2 / S3 Sector & Live Lap Timer Box */}
            <div
              className={`rounded-xl border border-white/14 bg-zinc-950/82 shadow-xl ${
                isCompactLandscape
                  ? 'px-2.5 py-1.5 min-w-[140px]'
                  : !isLandscape
                    ? 'px-2.5 py-1.5 w-[144px]'
                    : 'px-3 py-2 min-w-[158px] sm:min-w-[180px]'
              }`}
            >
              <div className="grid grid-cols-3 gap-1.5">
                {([0, 1, 2] as const).map((idx) => {
                  const status = telemetry.sectorStatus[idx];
                  const isActive = telemetry.currentSector === idx + 1;
                  let barColor = 'bg-zinc-700/80';
                  if (status === 'purple')
                    barColor = 'bg-fuchsia-500 shadow-[0_0_8px_rgba(217,70,239,0.75)]';
                  else if (status === 'green')
                    barColor = 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]';
                  else if (status === 'yellow') barColor = 'bg-amber-400';
                  else if (isActive) barColor = 'bg-white/75';

                  return (
                    <div key={idx} className="flex flex-col items-center gap-0.5">
                      <span
                        className={`font-display text-[9px] font-bold tracking-wider ${
                          isActive ? 'text-white' : 'text-zinc-400'
                        }`}
                      >
                        S{idx + 1}
                      </span>
                      <div className={`h-1.5 w-full rounded-xs transition-colors ${barColor}`} />
                    </div>
                  );
                })}
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="font-display text-[9px] font-bold tracking-wider text-zinc-400">
                  VOLTA
                </span>
                <span
                  className={`font-telemetry font-bold tracking-tight text-white tabular-nums ${
                    isCompactLandscape || !isLandscape ? 'text-sm' : 'text-base sm:text-lg'
                  }`}
                >
                  {formatLapMsPrecise(telemetry.currentLapMs)}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2 border-t border-white/10 pt-1 mt-0.5">
                <span className="font-display text-[9px] font-bold tracking-wider text-zinc-400">
                  MELHOR
                </span>
                <span className="font-telemetry text-[10.5px] sm:text-xs font-semibold text-emerald-400 tabular-nums">
                  {telemetry.bestLapMs !== null
                    ? formatLapMsPrecise(telemetry.bestLapMs)
                    : '--:--.---'}
                </span>
              </div>
            </div>

            {/* In Portrait mode, place Minimap cleanly directly below the Top-Right Sector Timer */}
            {!isLandscape && renderMinimapCard(true)}
          </div>
        </div>

        {/* BOTTOM ROW: BOTTOM-LEFT THROTTLE & SPEED | OPEN CENTER FOR 3D STEERING WHEEL & HANDS | BOTTOM-RIGHT GEAR & TRANSMISSION */}
        <div
          className={`flex items-end justify-between gap-2 ${
            isCompactLandscape ? 'pb-0.5' : 'pb-1 sm:pb-2'
          }`}
        >
          {/* BOTTOM-LEFT CORNER: VERTICAL THROTTLE & BRAKE BARS + SPEED (KM/H) + RPM BAR (+ TOUCH STEERING) */}
          <div className="flex flex-col items-start justify-end gap-2">
            {/* Throttle, Brake, Speed & RPM Telemetry Pod */}
            <div
              className={`pointer-events-none flex items-stretch gap-2.5 rounded-xl border border-white/14 bg-zinc-950/84 shadow-2xl ${
                isCompactLandscape ? 'px-2.5 py-1.5' : 'px-3 py-2 sm:px-3.5 sm:py-2.5'
              }`}
            >
              {/* Dual Vertical Acceleration (Throttle) & Brake Pressure Bars */}
              <div className="flex items-end gap-1.5">
                {/* Brake Pressure Bar */}
                <div className="flex flex-col items-center gap-1">
                  <div
                    className={`relative w-3 sm:w-3.5 overflow-hidden rounded-sm bg-zinc-900 border border-white/10 ${
                      isCompactLandscape ? 'h-[48px]' : 'h-[60px] sm:h-[72px]'
                    }`}
                  >
                    <div
                      className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-red-600 to-rose-400 transition-all duration-50"
                      style={{ height: `${brakePct}%` }}
                    />
                  </div>
                  <span className="font-display text-[8px] font-bold tracking-wider text-red-400">
                    FR
                  </span>
                </div>

                {/* Throttle % Bar */}
                <div className="flex flex-col items-center gap-1">
                  <div
                    className={`relative w-3 sm:w-3.5 overflow-hidden rounded-sm bg-zinc-900 border border-white/10 ${
                      isCompactLandscape ? 'h-[48px]' : 'h-[60px] sm:h-[72px]'
                    }`}
                  >
                    <div
                      className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-emerald-600 to-emerald-300 transition-all duration-50"
                      style={{ height: `${throttlePct}%` }}
                    />
                  </div>
                  <span className="font-display text-[8px] font-bold tracking-wider text-emerald-400">
                    AC
                  </span>
                </div>
              </div>

              {/* Speed (KM/H) + Live RPM Bar */}
              <div
                className={`flex flex-col justify-between ${
                  isCompactLandscape ? 'w-[104px]' : 'w-[122px] sm:w-[144px]'
                }`}
              >
                <div className="flex items-baseline justify-between gap-1 leading-none">
                  <span
                    className={`font-telemetry font-bold tracking-tight text-white tabular-nums ${
                      isCompactLandscape ? 'text-2xl' : 'text-3xl sm:text-4xl'
                    }`}
                  >
                    {telemetry.speedKmh}
                  </span>
                  <span className="font-display text-[10px] font-bold tracking-widest text-zinc-400">
                    KM/H
                  </span>
                </div>

                {/* Live RPM Bar + Numeric RPM */}
                <div className="mt-1.5 flex flex-col gap-1">
                  <div className="h-2 w-full overflow-hidden rounded-xs bg-zinc-900 border border-white/10">
                    <div
                      className={`h-full transition-all duration-50 ${
                        telemetry.rpmRatio > 0.88
                          ? 'bg-gradient-to-r from-emerald-400 via-red-500 to-sky-400'
                          : telemetry.rpmRatio > 0.65
                            ? 'bg-gradient-to-r from-emerald-400 to-red-500'
                            : 'bg-emerald-400'
                      }`}
                      style={{
                        width: `${Math.round(Math.max(4, Math.min(100, telemetry.rpmRatio * 100)))}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[9px] font-telemetry text-zinc-400 tabular-nums">
                    <span className="text-zinc-200 font-semibold">
                      {telemetry.rpm.toLocaleString('pt-BR')} RPM
                    </span>
                    <span className="text-emerald-400">{throttlePct}%</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Ergonomic Touch Steering Controls (Auto-hidden when Android Gamepad connected) */}
            {!hideTouchControls && settings.controlScheme === 'buttons' && (
              <div
                ref={steerPadRef}
                onPointerDown={handleSteerPadDown}
                onPointerMove={handleSteerPadMove}
                onPointerUp={handleSteerPadUp}
                onPointerCancel={handleSteerPadUp}
                onLostPointerCapture={handleSteerPadUp}
                role="group"
                aria-label="Controles de Direção — Toque ou deslize para esquerda e direita"
                className={`pointer-events-auto relative flex items-center justify-between touch-none select-none ${
                  isCompactLandscape ? 'gap-2.5' : 'gap-3 sm:gap-3.5'
                }`}
              >
                {/* Left Precision Circular Steering Ring */}
                <div
                  className={`relative flex items-center justify-center rounded-full transition-all duration-100 ${
                    isCompactLandscape
                      ? 'h-[68px] w-[68px]'
                      : 'h-[78px] w-[78px] sm:h-[86px] sm:w-[86px]'
                  } ${
                    steerSide === -1
                      ? 'scale-[0.92] bg-red-600/85 text-white shadow-[0_0_24px_rgba(239,68,68,0.58)]'
                      : 'bg-zinc-950/62 text-white/90 shadow-[0_6px_18px_rgba(0,0,0,0.4)]'
                  }`}
                >
                  <svg
                    viewBox="0 0 88 88"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    <circle
                      cx="44"
                      cy="44"
                      r="41"
                      fill="none"
                      stroke={steerSide === -1 ? 'rgba(254,202,202,0.85)' : 'rgba(255,255,255,0.2)'}
                      strokeWidth="1.8"
                    />
                    <path
                      d="M 24 12 A 38 38 0 0 0 24 76"
                      fill="none"
                      stroke={steerSide === -1 ? '#ffffff' : '#ef4444'}
                      strokeOpacity={steerSide === -1 ? '0.95' : '0.68'}
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <svg
                    viewBox="0 0 36 36"
                    className="relative z-10 h-8 w-8 -ml-0.5"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M21 8L11 18L21 28"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M26 12.5L20.5 18L26 23.5"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeOpacity="0.48"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                {/* Right Precision Circular Steering Ring */}
                <div
                  className={`relative flex items-center justify-center rounded-full transition-all duration-100 ${
                    isCompactLandscape
                      ? 'h-[68px] w-[68px]'
                      : 'h-[78px] w-[78px] sm:h-[86px] sm:w-[86px]'
                  } ${
                    steerSide === 1
                      ? 'scale-[0.92] bg-red-600/85 text-white shadow-[0_0_24px_rgba(239,68,68,0.58)]'
                      : 'bg-zinc-950/62 text-white/90 shadow-[0_6px_18px_rgba(0,0,0,0.4)]'
                  }`}
                >
                  <svg
                    viewBox="0 0 88 88"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    <circle
                      cx="44"
                      cy="44"
                      r="41"
                      fill="none"
                      stroke={steerSide === 1 ? 'rgba(254,202,202,0.85)' : 'rgba(255,255,255,0.2)'}
                      strokeWidth="1.8"
                    />
                    <path
                      d="M 64 12 A 38 38 0 0 1 64 76"
                      fill="none"
                      stroke={steerSide === 1 ? '#ffffff' : '#ef4444'}
                      strokeOpacity={steerSide === 1 ? '0.95' : '0.68'}
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                  <svg
                    viewBox="0 0 36 36"
                    className="relative z-10 h-8 w-8 ml-0.5"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M15 8L25 18L15 28"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M10 12.5L15.5 18L10 23.5"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeOpacity="0.48"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>
            )}

            {!hideTouchControls && settings.controlScheme === 'tilt' && (
              <div className="pointer-events-auto flex items-center gap-2 touch-none select-none">
                {needsTiltPermission ? (
                  <button
                    type="button"
                    onClick={handleRequestTiltPermission}
                    className="flex min-h-[44px] items-center gap-1.5 rounded-full border border-sky-400/60 bg-sky-500/85 px-4 py-2 text-xs font-bold text-zinc-950 active:scale-95"
                  >
                    <Compass className="h-4 w-4" />
                    <span>Ativar Giroscópio</span>
                  </button>
                ) : (
                  <div className="pointer-events-none flex flex-col items-center rounded-xl border border-white/14 bg-zinc-950/75 px-3 py-1.5 w-[116px]">
                    <svg viewBox="0 0 100 32" className="h-5 w-full" aria-hidden="true">
                      <path
                        d="M 10 26 Q 50 4 90 26"
                        fill="none"
                        stroke="rgba(255,255,255,0.18)"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                      <circle
                        cx={50 + tiltSteerValue * 38}
                        cy={15 + Math.pow(tiltSteerValue, 2) * 11}
                        r="4.5"
                        fill="#38bdf8"
                        stroke="#ffffff"
                        strokeWidth="1.5"
                      />
                    </svg>
                    <div className="flex w-full items-center justify-between text-[9px] font-telemetry text-zinc-300">
                      <span className="flex items-center gap-1 font-display font-bold tracking-wider">
                        <Compass className="h-3 w-3 text-sky-400" />
                        GIRO
                      </span>
                      <span>
                        {tiltSensorActive ? `${Math.round(tiltSteerValue * 100)}%` : 'PRONTO'}
                      </span>
                    </div>
                  </div>
                )}
                {renderDrsButton(isCompactLandscape)}
              </div>
            )}

            {!hideTouchControls && settings.controlScheme === 'split' && (
              <div className="pointer-events-auto flex items-center gap-2 touch-none select-none">
                {renderDrsButton(isCompactLandscape)}
              </div>
            )}
          </div>

          {/* BOTTOM-CENTER: 100% OPEN & UNOBSTRUCTED FOR 3D BUTTERFLY STEERING WHEEL & ANIMATED HANDS */}
          <div className="pointer-events-none hidden lg:flex flex-col items-center justify-end pb-0.5">
            {gamepadStatus.connected ? (
              <div className="flex items-center gap-1.5 rounded-md bg-zinc-950/65 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300/85">
                <Gamepad2 className="h-3 w-3 text-emerald-400" />
                <span>Analógico Virar · RT Acel. · LT Freio · A/RB DRS · Y Câm.</span>
              </div>
            ) : (
              <div className="rounded-md bg-zinc-950/60 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300/80">
                A/D Virar · {settings.autoThrottle ? 'S Freio' : 'W Acel. · S Freio'} · Espaço DRS · B Box · C Câmera
              </div>
            )}
          </div>

          {/* BOTTOM-RIGHT CORNER: GEAR & TRANSMISSION CLUSTER (SHIFT LEDs · GEAR N/1-8 · DRS/ERS · FUEL/TIRE/BOX) + PEDALS */}
          <div className="flex flex-col items-end justify-end gap-2">
            {/* Gear & Transmission Telemetry Pod */}
            <div
              className={`pointer-events-auto flex flex-col gap-1.5 rounded-xl border bg-zinc-950/84 shadow-2xl ${
                lowFuel || lowTires ? 'border-red-500/60' : 'border-white/14'
              } ${isCompactLandscape ? 'w-[172px] px-2.5 py-1.5' : 'w-[196px] sm:w-[224px] px-3 py-2'}`}
            >
              {/* 15-Segment Live Shift-Light LEDs */}
              <div className="flex w-full items-center justify-between gap-[2px]">
                {Array.from({ length: RPM_SEGMENTS }).map((_, i) => {
                  const active = i < litRpmSegments;
                  let litClass = 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]';
                  if (i >= 10)
                    litClass = 'bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.85)]';
                  else if (i >= 5)
                    litClass = 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.85)]';
                  return (
                    <div
                      key={i}
                      className={`h-1.5 flex-1 rounded-[2px] ${
                        active ? litClass : 'bg-zinc-800'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Large High-Contrast Gear Indicator + DRS/ERS Status Column */}
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex flex-col items-center justify-center rounded-lg border border-white/10 bg-zinc-900/90 px-3 py-1 min-w-[54px] sm:min-w-[62px]">
                  <span className="font-display text-[8px] font-bold tracking-widest text-zinc-400 leading-none">
                    MARCHA
                  </span>
                  <span
                    className={`font-display font-bold leading-none tabular-nums mt-0.5 ${
                      telemetry.gear <= 0 ? 'text-amber-400' : 'text-white'
                    } ${isCompactLandscape ? 'text-2xl' : 'text-3xl sm:text-4xl'}`}
                  >
                    {gearLabel}
                  </span>
                </div>

                {/* DRS / ERS Status Stack */}
                <div className="flex flex-1 flex-col gap-1 min-w-0">
                  <div
                    className={`flex items-center justify-center gap-1 rounded-md border px-2 py-0.5 font-display text-[10px] font-bold tracking-widest transition-colors ${
                      telemetry.drsActive
                        ? 'border-emerald-400 bg-emerald-500/30 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                        : telemetry.drsAvailable
                          ? 'border-sky-400/75 bg-sky-500/20 text-sky-300'
                          : 'border-white/10 bg-zinc-900/90 text-zinc-400'
                    }`}
                  >
                    <Zap className="h-3 w-3 shrink-0" />
                    <span className="truncate">
                      {telemetry.drsActive
                        ? 'DRS ATIVO'
                        : telemetry.drsAvailable
                          ? 'DRS PRONTO'
                          : 'DRS'}
                    </span>
                  </div>

                  {/* ERS Energy Bar */}
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between text-[9px] font-telemetry tabular-nums">
                      <span className="font-display font-bold text-lime-300 tracking-wider">
                        ERS
                      </span>
                      <span className="text-zinc-200 font-semibold">{ersPct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-xs bg-zinc-900">
                      <div
                        className={`h-full transition-all duration-75 ${
                          telemetry.drsActive ? 'bg-emerald-400' : 'bg-lime-400'
                        }`}
                        style={{ width: `${ersPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Fuel / Tire Wear & Tactical BOX Mini-Strip */}
              <div className="flex items-center justify-between gap-1.5 border-t border-white/10 pt-1.5">
                <div
                  className={`flex items-center gap-1 ${
                    lowFuel ? 'text-red-400' : 'text-zinc-200'
                  }`}
                  title="Combustível"
                >
                  <Fuel className="h-3 w-3 shrink-0" />
                  <span className="font-telemetry text-[10px] font-bold tabular-nums">
                    {telemetry.fuel}%
                  </span>
                </div>

                <div
                  className={`flex items-center gap-1 ${
                    lowTires ? 'text-amber-400' : 'text-zinc-200'
                  }`}
                  title={`Pneu ${activeTireSpec.name}`}
                >
                  <span
                    className="flex h-4 w-4 items-center justify-center rounded-full border text-[8px] font-bold shrink-0"
                    style={{
                      borderColor: activeTireSpec.cssColor,
                      color: activeTireSpec.cssColor,
                    }}
                  >
                    {activeTireSpec.short}
                  </span>
                  <span className="font-telemetry text-[10px] font-bold tabular-nums">
                    {telemetry.tireWear}%
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic(14);
                    onTogglePitRequest();
                  }}
                  aria-pressed={telemetry.pitRequested}
                  title="Solicitar Pit Stop (linha verde do box)"
                  className={`flex min-h-[24px] items-center gap-1 rounded-md border px-2 py-0.5 font-display text-[10px] font-bold tracking-wider transition-all active:scale-95 whitespace-nowrap ${
                    telemetry.pitRequested
                      ? 'border-emerald-400 bg-emerald-500/90 text-zinc-950'
                      : 'border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                  }`}
                >
                  <Wrench className="h-2.5 w-2.5" />
                  <span>{telemetry.pitRequested ? 'IR BOX' : 'BOX'}</span>
                </button>
              </div>
            </div>

            {/* Mobile Touch Pedals Cluster */}
            {!hideTouchControls && renderPedalsCluster(isCompactLandscape)}
          </div>
        </div>
      </div>
    </>
  );
};
