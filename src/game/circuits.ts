import * as THREE from 'three';
import { CircuitId, MinimapPoint } from './types';

export type CountryCode = 'BR' | 'IT' | 'BE' | 'MC' | 'GB';

export interface CircuitDefinition {
  id: CircuitId;
  name: string;
  country: string;
  countryCode: CountryCode;
  countryName: string;
  cityName: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  difficultyLabel: string;
  shortDesc: string;
  realLengthKm: string;
  cornersCount: number;
  accentCss: string;
  curbColors: string[];
  trackHalfWidth: number;
  runoffExtraWidth: number;
  isStreetCircuit: boolean; // Monaco: concrete/Armco walls, zero grass runoffs
  pitSide: 1 | -1; // +1 = track right (+X), -1 = track left (-X)
  drsZones: [number, number][]; // normalized t ranges
  controlPoints: [number, number, number][];
  /** Precomputed normalized SVG preview path for Start Screen selector */
  previewPath: MinimapPoint[];
}

function buildPreviewPath(points: [number, number, number][]): MinimapPoint[] {
  const vecs = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(vecs, true, 'catmullrom', 0.45);
  const sampleCount = 72;
  const pts: THREE.Vector3[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < sampleCount; i++) {
    const p = curve.getPointAt(i / sampleCount);
    pts.push(p);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const maxSpan = Math.max(spanX, spanZ);
  const pad = 12;
  const usable = 100 - pad * 2;
  const offX = pad + (((maxSpan - spanX) * 0.5) / maxSpan) * usable;
  const offY = pad + (((maxSpan - spanZ) * 0.5) / maxSpan) * usable;

  return pts.map((p) => ({
    x: Number((offX + ((maxX - p.x) / maxSpan) * usable).toFixed(1)),
    y: Number((offY + ((maxZ - p.z) / maxSpan) * usable).toFixed(1)),
  }));
}

// =============================================================================
// 1. INTERLAGOS (São Paulo, Brazil) — Counter-Clockwise, Senna S, Curva do Sol,
//    Reta Oposta, fast sweeping infield, green/yellow/white Brazilian curbs
// =============================================================================
const INTERLAGOS_POINTS: [number, number, number][] = [
  // Reta dos Boxes (Main Straight along +Z, flat y=0 for pit lane & grid)
  [0, 0, -145],
  [0, 0, 0],
  [0, 0, 145],
  // Senna S (Left -> Right downhill)
  [22, -2.5, 222],
  [78, -6.5, 248],
  [120, -8.5, 208],
  // Curva do Sol sweeping left onto Reta Oposta
  [185, -8.5, 242],
  [262, -7.5, 198],
  // Reta Oposta (long fast back straight)
  [310, -5.5, 65],
  [318, -4.5, -115],
  // Descida do Lago (double left)
  [258, -6.5, -205],
  [185, -7.0, -172],
  // Fast sweeping technical infield (Ferradura -> Laranjinha -> Pinheirinho -> Bico de Pato)
  [162, -6.0, -88],
  [208, -5.0, -12],
  [168, -5.5, 62],
  [104, -6.0, 22],
  [116, -5.5, -85],
  [75, -4.0, -178],
  // Junção -> Subida dos Boxes onto Main Straight
  [18, -2.5, -236],
  [-24, -1.0, -198],
];

// =============================================================================
// 2. MONZA (Italy) — Temple of Speed, ultra-long straights, heavy-braking
//    chicanes (Variante del Rettifilo, Roggia, Ascari), Curva Parabolica
// =============================================================================
const MONZA_POINTS: [number, number, number][] = [
  // Ultra-long Main Straight (+Z, y=0)
  [0, 0, -175],
  [0, 0, 15],
  [0, 0, 205],
  // Variante del Rettifilo (heavy braking chicane)
  [-24, 0, 268],
  [-58, 0, 248],
  [-82, 0, 286],
  // Curva Grande (ultra-fast sweeping right)
  [-175, 0, 272],
  [-246, 0, 188],
  // Variante della Roggia -> Lesmo 1 & Lesmo 2
  [-258, 0, 102],
  [-302, 0, 62],
  [-348, 0, 8],
  [-338, 0, -96],
  [-264, 0, -142],
  // Serraglio Straight -> Variante Ascari
  [-222, 0, -214],
  [-258, 0, -268],
  [-212, 0, -310],
  [-136, 0, -280],
  // Back Straight -> Curva Parabolica onto Main Straight
  [-68, 0, -296],
  [-14, 0, -278],
  [18, 0, -228],
];

// =============================================================================
// 3. SPA-FRANCORCHAMPS (Belgium) — La Source, dramatic Eau Rouge / Raidillon
//    elevation climb (+23m!), Kemmel Straight, Pouhon, Blanchimont & Bus Stop
// =============================================================================
const SPA_POINTS: [number, number, number][] = [
  // Start/Finish Main Straight (+Z, flat y=0 for pit complex)
  [0, 0, -148],
  [0, 0, 5],
  [0, 0, 150],
  // La Source Hairpin
  [-26, -1.0, 212],
  [-82, -2.5, 222],
  // Eau Rouge Dip -> Iconic Raidillon Steep Climb (+23m elevation!)
  [-148, -4.5, 206],
  [-198, 9.5, 174],
  [-248, 22.0, 194],
  // Kemmel Straight (high-altitude flat-out DRS straight)
  [-326, 23.0, 128],
  [-388, 22.0, 8],
  [-402, 20.0, -118],
  // Les Combes -> Rivage -> Fast sweeping Pouhon downhill
  [-356, 16.0, -204],
  [-296, 13.0, -172],
  [-318, 9.0, -92],
  [-242, 6.0, -64],
  [-222, 4.0, -178],
  // Stavelot -> Blanchimont -> Bus Stop Chicane
  [-152, 2.0, -264],
  [-74, 1.0, -292],
  [-18, 0.2, -246],
  [-42, 0.0, -206],
  [-10, 0.0, -182],
];

// =============================================================================
// 4. MONACO (Monte Carlo) — Tight street circuit, Sainte Dévote, Casino climb,
//    Fairmont Hairpin, Tunnel sweeper, Swimming Pool Chicane & Rascasse
// =============================================================================
const MONACO_POINTS: [number, number, number][] = [
  // Boulevard Albert 1er Main Straight (+Z, y=0)
  [0, 0, -135],
  [0, 0, 0],
  [0, 0, 135],
  // Sainte Dévote -> Beau Rivage climb -> Casino Square
  [-22, 1.5, 185],
  [-68, 5.0, 196],
  [-136, 10.5, 176],
  [-196, 12.0, 130],
  [-222, 10.5, 64],
  // Mirabeau -> Iconic Fairmont Hairpin
  [-184, 6.5, 16],
  [-226, 3.5, -20],
  [-182, 2.0, -56],
  // Portier -> Fast Coastal Tunnel Sweeper -> Nouvelle Chicane
  [-234, 0.8, -112],
  [-214, 0.0, -186],
  [-148, 0.0, -220],
  [-130, 0.0, -186],
  [-104, 0.0, -210],
  // Tabac -> Swimming Pool Chicane -> La Rascasse -> Anthony Noghès
  [-62, 0.0, -228],
  [-42, 0.0, -192],
  [-14, 0.0, -216],
  [22, 0.0, -212],
  [24, 0.0, -168],
];

// =============================================================================
// 5. SILVERSTONE (UK) — Wide flat runoffs, Abbey, Wellington Straight, Copse,
//    Maggotts-Becketts-Chapel fast sweepers, Hangar Straight, Stowe & Club
// =============================================================================
const SILVERSTONE_POINTS: [number, number, number][] = [
  // Hamilton Straight (+Z, y=0)
  [0, 0, -155],
  [0, 0, 0],
  [0, 0, 155],
  // Abbey -> Farm -> Village -> The Loop -> Aintree
  [-32, 0, 234],
  [-96, 0, 252],
  [-138, 0, 202],
  [-108, 0, 156],
  [-158, 0, 132],
  // Wellington Straight -> Brooklands -> Luffield -> Copse
  [-258, 0, 146],
  [-338, 0, 102],
  [-322, 0, 24],
  [-266, 0, -16],
  [-332, 0, -86],
  // Maggotts -> Becketts -> Chapel (iconic high-speed flowing S-curves)
  [-308, 0, -156],
  [-356, 0, -216],
  [-294, 0, -266],
  // Hangar Straight (flat-out DRS straight)
  [-198, 0, -296],
  [-96, 0, -290],
  // Stowe -> Vale -> Club onto Hamilton Straight
  [-28, 0, -264],
  [-6, 0, -216],
  [18, 0, -190],
];

export const CIRCUITS: CircuitDefinition[] = [
  {
    id: 'interlagos',
    name: 'Interlagos',
    country: 'São Paulo, Brasil',
    countryCode: 'BR',
    countryName: 'Brasil',
    cityName: 'São Paulo',
    difficulty: 3,
    difficultyLabel: 'Técnica',
    shortDesc: 'Anti-horário · S do Senna e miolo rápido',
    realLengthKm: '4.309 km',
    cornersCount: 15,
    accentCss: '#22c55e',
    curbColors: ['#16a34a', '#facc15', '#f1f5f9'],
    trackHalfWidth: 7.8,
    runoffExtraWidth: 7.5,
    isStreetCircuit: false,
    pitSide: 1,
    drsZones: [
      [0.01, 0.13],
      [0.34, 0.48],
    ],
    controlPoints: INTERLAGOS_POINTS,
    previewPath: buildPreviewPath(INTERLAGOS_POINTS),
  },
  {
    id: 'monza',
    name: 'Monza',
    country: 'Monza, Itália',
    countryCode: 'IT',
    countryName: 'Itália',
    cityName: 'Monza',
    difficulty: 2,
    difficultyLabel: 'Alta Velocidade',
    shortDesc: 'Templo da Velocidade · Retas longas, Ascari e Parabolica',
    realLengthKm: '5.793 km',
    cornersCount: 11,
    accentCss: '#ef4444',
    curbColors: ['#dc2626', '#f1f5f9'],
    trackHalfWidth: 8.0,
    runoffExtraWidth: 8.0,
    isStreetCircuit: false,
    pitSide: -1,
    drsZones: [
      [0.01, 0.16],
      [0.64, 0.78],
    ],
    controlPoints: MONZA_POINTS,
    previewPath: buildPreviewPath(MONZA_POINTS),
  },
  {
    id: 'spa',
    name: 'Spa-Francorchamps',
    country: 'Stavelot, Bélgica',
    countryCode: 'BE',
    countryName: 'Bélgica',
    cityName: 'Stavelot',
    difficulty: 4,
    difficultyLabel: 'Desafiadora',
    shortDesc: 'Subida da Eau Rouge · Reta Kemmel e floresta das Ardenas',
    realLengthKm: '7.004 km',
    cornersCount: 19,
    accentCss: '#eab308',
    curbColors: ['#dc2626', '#facc15'],
    trackHalfWidth: 8.0,
    runoffExtraWidth: 8.0,
    isStreetCircuit: false,
    pitSide: -1,
    drsZones: [
      [0.01, 0.12],
      [0.30, 0.46],
    ],
    controlPoints: SPA_POINTS,
    previewPath: buildPreviewPath(SPA_POINTS),
  },
  {
    id: 'monaco',
    name: 'Mônaco',
    country: 'Monte Carlo, Mônaco',
    countryCode: 'MC',
    countryName: 'Mônaco',
    cityName: 'Monte Carlo',
    difficulty: 5,
    difficultyLabel: 'Extrema',
    shortDesc: 'Circuito de rua · Hairpin, marina e guardrails próximos',
    realLengthKm: '3.337 km',
    cornersCount: 19,
    accentCss: '#0ea5e9',
    curbColors: ['#dc2626', '#f1f5f9'],
    trackHalfWidth: 6.4,
    runoffExtraWidth: 2.2,
    isStreetCircuit: true,
    pitSide: -1,
    drsZones: [
      [0.01, 0.12],
      [0.54, 0.66],
    ],
    controlPoints: MONACO_POINTS,
    previewPath: buildPreviewPath(MONACO_POINTS),
  },
  {
    id: 'silverstone',
    name: 'Silverstone',
    country: 'Silverstone, Reino Unido',
    countryCode: 'GB',
    countryName: 'Reino Unido',
    cityName: 'Silverstone',
    difficulty: 4,
    difficultyLabel: 'Alta Carga Aero',
    shortDesc: 'Maggotts-Becketts · Curvas de alta e áreas amplas',
    realLengthKm: '5.891 km',
    cornersCount: 18,
    accentCss: '#a855f7',
    curbColors: ['#1e293b', '#f1f5f9'],
    trackHalfWidth: 8.4,
    runoffExtraWidth: 9.2,
    isStreetCircuit: false,
    pitSide: -1,
    drsZones: [
      [0.01, 0.12],
      [0.72, 0.86],
    ],
    controlPoints: SILVERSTONE_POINTS,
    previewPath: buildPreviewPath(SILVERSTONE_POINTS),
  },
];

export function getCircuitById(id: CircuitId): CircuitDefinition {
  return CIRCUITS.find((c) => c.id === id) ?? CIRCUITS[0];
}
