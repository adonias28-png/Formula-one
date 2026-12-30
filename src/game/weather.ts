import * as THREE from 'three';
import { WeatherPreset } from './types';

export interface WeatherLightingConfig {
  id: WeatherPreset;
  name: string;
  shortName: string;
  description: string;
  // Sun vector (normalized automatically)
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  // Renderer & Atmospheric Scattering
  exposure: number;
  fogColor: number;
  fogDensity: number;
  // Physical Sky Shader Palette
  zenithColor: number;
  midSkyColor: number;
  horizonColor: number;
  sunColor: number;
  sunIntensity: number; // HDR solar disc luminance
  mieStrength: number;
  cloudCoverage: number; // 0..1
  cloudLitColor: number;
  cloudShadowColor: number;
  groundBounceColor: number;
  // Scene Light Rig
  keyLightColor: number;
  keyLightIntensity: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  hemiIntensity: number;
  rimLightColor: number;
  rimLightIntensity: number;
  // Surface & Weather Dynamics
  wetness: number; // 0 = bone dry, 1 = soaked with puddles
  rainIntensity: number; // 0 = none, 1 = heavy rain streaks + spray + lens drops
  // Filmic Color Grade Hint
  gradeTint: [number, number, number];
  gradeContrast: number;
  gradeSaturation: number;
}

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherLightingConfig> = {
  midday: {
    id: 'midday',
    name: 'Sol Meio-Dia',
    shortName: 'Meio-Dia',
    description: 'Céu azul profundo, asfalto seco e sombras nítidas de alto contraste.',
    sunElevationDeg: 47,
    sunAzimuthDeg: 38,
    exposure: 0.92,
    fogColor: 0x9fc2df,
    fogDensity: 0.00078,
    zenithColor: 0x164c8f,
    midSkyColor: 0x457fc2,
    horizonColor: 0x9fc2df,
    sunColor: 0xfff8eb,
    sunIntensity: 3.4,
    mieStrength: 0.24,
    cloudCoverage: 0.42,
    cloudLitColor: 0xf7f9fc,
    cloudShadowColor: 0x7a8ea6,
    groundBounceColor: 0x2c3428,
    keyLightColor: 0xfff6e8,
    keyLightIntensity: 3.25,
    hemiSkyColor: 0x8ebde6,
    hemiGroundColor: 0x242a21,
    hemiIntensity: 0.56,
    rimLightColor: 0x7cb4f0,
    rimLightIntensity: 0.24,
    wetness: 0.0,
    rainIntensity: 0.0,
    gradeTint: [1.01, 1.0, 0.99],
    gradeContrast: 1.06,
    gradeSaturation: 0.98,
  },
  golden: {
    id: 'golden',
    name: 'Pôr do Sol',
    shortName: 'Pôr do Sol',
    description: 'Luz dourada baixa, horizonte âmbar e reflexos quentes cinematográficos.',
    sunElevationDeg: 11,
    sunAzimuthDeg: 62,
    exposure: 1.05,
    fogColor: 0xd49b72,
    fogDensity: 0.00108,
    zenithColor: 0x1d2b57,
    midSkyColor: 0x5c4d78,
    horizonColor: 0xe39b62,
    sunColor: 0xffb866,
    sunIntensity: 4.1,
    mieStrength: 0.62,
    cloudCoverage: 0.48,
    cloudLitColor: 0xffcfa0,
    cloudShadowColor: 0x4c415c,
    groundBounceColor: 0x3b2c22,
    keyLightColor: 0xffb46e,
    keyLightIntensity: 3.1,
    hemiSkyColor: 0x8c7ca8,
    hemiGroundColor: 0x30231a,
    hemiIntensity: 0.62,
    rimLightColor: 0xffa05c,
    rimLightIntensity: 0.36,
    wetness: 0.0,
    rainIntensity: 0.0,
    gradeTint: [1.05, 0.99, 0.93],
    gradeContrast: 1.08,
    gradeSaturation: 1.03,
  },
  overcast: {
    id: 'overcast',
    name: 'Nublado Pro',
    shortName: 'Nublado',
    description: 'Iluminação difusa de transmissão europeia, contraste limpo e céu fechado.',
    sunElevationDeg: 36,
    sunAzimuthDeg: 28,
    exposure: 1.08,
    fogColor: 0x9aa6b4,
    fogDensity: 0.00095,
    zenithColor: 0x5d6b7a,
    midSkyColor: 0x7c8a99,
    horizonColor: 0xa4b0bc,
    sunColor: 0xe4ecf5,
    sunIntensity: 1.15,
    mieStrength: 0.14,
    cloudCoverage: 0.86,
    cloudLitColor: 0xcad3dc,
    cloudShadowColor: 0x5a6573,
    groundBounceColor: 0x2a3038,
    keyLightColor: 0xdce6f2,
    keyLightIntensity: 1.2,
    hemiSkyColor: 0x8fa6c2,
    hemiGroundColor: 0x2a3038,
    hemiIntensity: 1.15,
    rimLightColor: 0x9cb4cf,
    rimLightIntensity: 0.3,
    wetness: 0.0,
    rainIntensity: 0.0,
    gradeTint: [0.99, 1.0, 1.02],
    gradeContrast: 1.04,
    gradeSaturation: 0.92,
  },
  rain: {
    id: 'rain',
    name: 'Chuva Forte',
    shortName: 'Chuva',
    description: 'Tempestade diurna estilo F1 24: céu fechado prateado, asfalto molhado brilhante e reflexos vivos.',
    sunElevationDeg: 34,
    sunAzimuthDeg: 28,
    exposure: 1.06,
    fogColor: 0x7b8b9e,
    fogDensity: 0.00072,
    zenithColor: 0x455466,
    midSkyColor: 0x647589,
    horizonColor: 0x8999ab,
    sunColor: 0xdbe7f5,
    sunIntensity: 0.55,
    mieStrength: 0.14,
    cloudCoverage: 0.88,
    cloudLitColor: 0xb6c4d4,
    cloudShadowColor: 0x526173,
    groundBounceColor: 0x2c343d,
    keyLightColor: 0xe3ecf7,
    keyLightIntensity: 1.65,
    hemiSkyColor: 0x9eb4cc,
    hemiGroundColor: 0x3b444f,
    hemiIntensity: 1.32,
    rimLightColor: 0xb4c8de,
    rimLightIntensity: 0.52,
    wetness: 1.0,
    rainIntensity: 1.0,
    gradeTint: [0.97, 1.0, 1.04],
    gradeContrast: 1.05,
    gradeSaturation: 0.96,
  },
};

export const WEATHER_PRESET_LIST: WeatherLightingConfig[] = [
  WEATHER_PRESETS.midday,
  WEATHER_PRESETS.golden,
  WEATHER_PRESETS.overcast,
  WEATHER_PRESETS.rain,
];

export function computeSunDirection(
  elevationDeg: number,
  azimuthDeg: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  const elev = THREE.MathUtils.degToRad(elevationDeg);
  const azim = THREE.MathUtils.degToRad(azimuthDeg);
  const cosE = Math.cos(elev);
  return target
    .set(Math.sin(azim) * cosE, Math.sin(elev), Math.cos(azim) * cosE)
    .normalize();
}
