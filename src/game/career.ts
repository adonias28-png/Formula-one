import {
  CareerPerformanceBonuses,
  CareerProfile,
  CarUpgradeKey,
  CircuitId,
  DriverSkillKey,
  HudTelemetry,
  RaceRewardSummary,
  TEAM_LIVERIES,
} from './types';

const CAREER_STORAGE_KEY = 'apex_gp_career_v1';

export const MAX_UPGRADE_LEVEL = 5;
export const MAX_DRIVER_LEVEL = 25;

export const SEASON_CALENDAR: CircuitId[] = [
  'interlagos',
  'monza',
  'spa',
  'monaco',
  'silverstone',
];

export const F1_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4] as const;

export interface CarUpgradeCatalogItem {
  key: CarUpgradeKey;
  name: string;
  shortTag: string;
  description: string;
  effectPerLevel: string;
  costs: [number, number, number, number]; // cost for L2, L3, L4, L5
}

export const CAR_UPGRADE_CATALOG: CarUpgradeCatalogItem[] = [
  {
    key: 'engine',
    name: 'Motor V10',
    shortTag: 'Potência',
    description: 'Mais velocidade máxima nas retas e arrancada mais explosiva.',
    effectPerLevel: '+2,5% Vel. Máx · +3,5% Acel.',
    costs: [1200, 2200, 3600, 5400],
  },
  {
    key: 'aero',
    name: 'Aerodinâmica',
    shortTag: 'Downforce',
    description: 'Mais aderência em curvas de alta e ganho extra ao abrir o DRS.',
    effectPerLevel: '+3,2% Curva · +5,5% DRS',
    costs: [1100, 2000, 3300, 5000],
  },
  {
    key: 'brakes',
    name: 'Freios de Carbono',
    shortTag: 'Frenagem',
    description: 'Permite frear mais tarde na entrada de chicanes e grampos.',
    effectPerLevel: '+4,0% Potência de Frenagem',
    costs: [900, 1700, 2800, 4200],
  },
  {
    key: 'chassis',
    name: 'Chassi e Suspensão',
    shortTag: 'Estabilidade',
    description: 'Reduz o desgaste dos pneus e melhora estabilidade sobre zebras.',
    effectPerLevel: '-5,5% Desgaste · +Estabilidade',
    costs: [1000, 1850, 3100, 4700],
  },
  {
    key: 'ers',
    name: 'ERS e Equipe de Box',
    shortTag: 'Eficiência',
    description: 'Menor consumo de combustível, recarga de DRS e pit stops mais rápidos.',
    effectPerLevel: '-5% Comb. · -0,18s Box · +7% DRS',
    costs: [950, 1750, 2950, 4500],
  },
];

export interface DriverSkillCatalogItem {
  key: DriverSkillKey;
  name: string;
  description: string;
  effectPerLevel: string;
  creditCosts: [number, number, number, number]; // alternative CR training cost if no SP
}

export const DRIVER_SKILL_CATALOG: DriverSkillCatalogItem[] = [
  {
    key: 'reflexes',
    name: 'Reflexos e Largada',
    description: 'Resposta de direção mais afiada e melhor tração em saídas de curva.',
    effectPerLevel: '+5% Resposta de Direção',
    creditCosts: [1000, 1900, 3100, 4600],
  },
  {
    key: 'tireManagement',
    name: 'Gestão de Pneus',
    description: 'Preserva a borracha em stints longos mantendo ritmo forte no fim.',
    effectPerLevel: '-4,5% Desgaste de Pneus',
    creditCosts: [1000, 1900, 3100, 4600],
  },
  {
    key: 'overtaking',
    name: 'Vácuo e Ultrapassagem',
    description: 'Aproveita melhor o vácuo atrás dos rivais e carrega DRS mais rápido.',
    effectPerLevel: '+9% Ganho de Vácuo · +DRS',
    creditCosts: [1100, 2000, 3300, 4900],
  },
  {
    key: 'racecraft',
    name: 'Consistência e Foco',
    description: 'Aumenta premiação em CR e XP e reduz perda ao passar pela grama.',
    effectPerLevel: '+8% CR/XP · +Aderência Fora',
    creditCosts: [950, 1800, 3000, 4400],
  },
];

export function createInitialSeasonPoints(): Record<string, number> {
  const pts: Record<string, number> = {};
  for (const team of TEAM_LIVERIES) {
    pts[team.id] = 0;
  }
  return pts;
}

export function createDefaultCareer(): CareerProfile {
  return {
    driverName: 'Piloto Apex',
    level: 1,
    xp: 0,
    credits: 2400,
    skillPoints: 1,
    carUpgrades: {
      engine: 1,
      aero: 1,
      brakes: 1,
      chassis: 1,
      ers: 1,
    },
    driverSkills: {
      reflexes: 1,
      tireManagement: 1,
      overtaking: 1,
      racecraft: 1,
    },
    seasonNumber: 1,
    seasonPoints: createInitialSeasonPoints(),
    seasonResults: [],
    stats: {
      racesCompleted: 0,
      wins: 0,
      podiums: 0,
      championships: 0,
      totalPoints: 0,
      bestFinish: null,
    },
  };
}

function clampLvl(val: unknown): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 1;
  return Math.max(1, Math.min(MAX_UPGRADE_LEVEL, Math.round(val)));
}

export function loadCareerProfile(): CareerProfile {
  const fallback = createDefaultCareer();
  try {
    const raw = localStorage.getItem(CAREER_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CareerProfile>;

    const seasonPoints = createInitialSeasonPoints();
    if (parsed.seasonPoints && typeof parsed.seasonPoints === 'object') {
      for (const team of TEAM_LIVERIES) {
        const p = parsed.seasonPoints[team.id];
        if (typeof p === 'number' && Number.isFinite(p) && p >= 0) {
          seasonPoints[team.id] = Math.round(p);
        }
      }
    }

    return {
      driverName:
        typeof parsed.driverName === 'string' && parsed.driverName.trim().length > 0
          ? parsed.driverName.trim().slice(0, 22)
          : fallback.driverName,
      level:
        typeof parsed.level === 'number' && Number.isFinite(parsed.level)
          ? Math.max(1, Math.min(MAX_DRIVER_LEVEL, Math.round(parsed.level)))
          : 1,
      xp:
        typeof parsed.xp === 'number' && Number.isFinite(parsed.xp) && parsed.xp >= 0
          ? Math.round(parsed.xp)
          : 0,
      credits:
        typeof parsed.credits === 'number' &&
        Number.isFinite(parsed.credits) &&
        parsed.credits >= 0
          ? Math.round(parsed.credits)
          : fallback.credits,
      skillPoints:
        typeof parsed.skillPoints === 'number' &&
        Number.isFinite(parsed.skillPoints) &&
        parsed.skillPoints >= 0
          ? Math.round(parsed.skillPoints)
          : fallback.skillPoints,
      carUpgrades: {
        engine: clampLvl(parsed.carUpgrades?.engine),
        aero: clampLvl(parsed.carUpgrades?.aero),
        brakes: clampLvl(parsed.carUpgrades?.brakes),
        chassis: clampLvl(parsed.carUpgrades?.chassis),
        ers: clampLvl(parsed.carUpgrades?.ers),
      },
      driverSkills: {
        reflexes: clampLvl(parsed.driverSkills?.reflexes),
        tireManagement: clampLvl(parsed.driverSkills?.tireManagement),
        overtaking: clampLvl(parsed.driverSkills?.overtaking),
        racecraft: clampLvl(parsed.driverSkills?.racecraft),
      },
      seasonNumber:
        typeof parsed.seasonNumber === 'number' && parsed.seasonNumber >= 1
          ? Math.round(parsed.seasonNumber)
          : 1,
      seasonPoints,
      seasonResults: Array.isArray(parsed.seasonResults)
        ? parsed.seasonResults.slice(0, SEASON_CALENDAR.length)
        : [],
      stats: {
        racesCompleted: Math.max(0, Math.round(parsed.stats?.racesCompleted ?? 0)),
        wins: Math.max(0, Math.round(parsed.stats?.wins ?? 0)),
        podiums: Math.max(0, Math.round(parsed.stats?.podiums ?? 0)),
        championships: Math.max(0, Math.round(parsed.stats?.championships ?? 0)),
        totalPoints: Math.max(0, Math.round(parsed.stats?.totalPoints ?? 0)),
        bestFinish:
          typeof parsed.stats?.bestFinish === 'number' &&
          parsed.stats.bestFinish >= 1 &&
          parsed.stats.bestFinish <= 8
            ? parsed.stats.bestFinish
            : null,
      },
    };
  } catch {
    return fallback;
  }
}

export function saveCareerProfile(profile: CareerProfile): void {
  try {
    localStorage.setItem(CAREER_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

/** XP required to advance from `level` to `level + 1` */
export function getXpForNextLevel(level: number): number {
  return Math.round(500 + (level - 1) * 220);
}

/** Overall Car Performance Rating (64..99) derived directly from the 5 car upgrade levels */
export function computeCarOverall(profile: CareerProfile): number {
  const { engine, aero, brakes, chassis, ers } = profile.carUpgrades;
  const totalLevels = engine + aero + brakes + chassis + ers; // 5..25
  return Math.round(64 + ((totalLevels - 5) / 20) * 35);
}

/** Overall Driver Rating (62..99) derived directly from skills + driver level */
export function computeDriverOverall(profile: CareerProfile): number {
  const { reflexes, tireManagement, overtaking, racecraft } = profile.driverSkills;
  const skillSum = reflexes + tireManagement + overtaking + racecraft; // 4..20
  const skillPart = ((skillSum - 4) / 16) * 29;
  const expPart = ((Math.min(profile.level, MAX_DRIVER_LEVEL) - 1) / (MAX_DRIVER_LEVEL - 1)) * 8;
  return Math.round(62 + skillPart + expPart);
}

/** Next uncompleted round index (0..4) in the current championship season, or null if season finished */
export function getNextSeasonRoundIndex(profile: CareerProfile): number | null {
  if (profile.seasonResults.length >= SEASON_CALENDAR.length) return null;
  return profile.seasonResults.length;
}

/** Computes real physics & race strategy multipliers from Car Upgrades & Driver Skills */
export function computeCareerBonuses(profile: CareerProfile): CareerPerformanceBonuses {
  const e = profile.carUpgrades.engine - 1; // 0..4
  const a = profile.carUpgrades.aero - 1; // 0..4
  const b = profile.carUpgrades.brakes - 1; // 0..4
  const c = profile.carUpgrades.chassis - 1; // 0..4
  const r = profile.carUpgrades.ers - 1; // 0..4

  const ref = profile.driverSkills.reflexes - 1; // 0..4
  const tm = profile.driverSkills.tireManagement - 1; // 0..4
  const ov = profile.driverSkills.overtaking - 1; // 0..4
  const rc = profile.driverSkills.racecraft - 1; // 0..4

  return {
    topSpeedMult: 1 + e * 0.025, // up to +10%
    accelMult: 1 + e * 0.035 + ref * 0.015, // up to +20%
    brakeMult: 1 + b * 0.04, // up to +16%
    gripMult: 1 + a * 0.032 + c * 0.01, // up to +16.8%
    slideReductionMult: Math.max(0.74, 1 - a * 0.04 - c * 0.025),
    steerResponseMult: 1 + ref * 0.05, // up to +20%
    drsBoostMult: 1 + a * 0.055 + ov * 0.03, // up to +34%
    drsChargeMult: 1 + r * 0.07 + ov * 0.04, // up to +44%
    slipstreamMult: 1 + ov * 0.09, // up to +36%
    tireWearMult: Math.max(0.6, 1 - c * 0.055 - tm * 0.045), // up to -40% combined
    fuelBurnMult: Math.max(0.78, 1 - r * 0.05), // up to -20%
    offTrackGripBonus: rc * 0.025 + c * 0.015,
    pitDurationReductionSec: r * 0.18, // up to -0.72s faster pit stops
    rewardMult: 1 + rc * 0.08, // up to +32% CR & XP
  };
}

export function getCarUpgradeCost(profile: CareerProfile, key: CarUpgradeKey): number | null {
  const current = profile.carUpgrades[key];
  if (current >= MAX_UPGRADE_LEVEL) return null;
  const item = CAR_UPGRADE_CATALOG.find((u) => u.key === key);
  return item ? item.costs[current - 1] : null;
}

export function getDriverSkillCreditCost(
  profile: CareerProfile,
  key: DriverSkillKey
): number | null {
  const current = profile.driverSkills[key];
  if (current >= MAX_UPGRADE_LEVEL) return null;
  const item = DRIVER_SKILL_CATALOG.find((s) => s.key === key);
  return item ? item.creditCosts[current - 1] : null;
}

export function purchaseCarUpgrade(
  profile: CareerProfile,
  key: CarUpgradeKey
): CareerProfile {
  const cost = getCarUpgradeCost(profile, key);
  if (cost === null || profile.credits < cost) return profile;
  return {
    ...profile,
    credits: profile.credits - cost,
    carUpgrades: {
      ...profile.carUpgrades,
      [key]: profile.carUpgrades[key] + 1,
    },
  };
}

export function upgradeDriverSkill(
  profile: CareerProfile,
  key: DriverSkillKey,
  useSkillPoint: boolean
): CareerProfile {
  const current = profile.driverSkills[key];
  if (current >= MAX_UPGRADE_LEVEL) return profile;

  if (useSkillPoint) {
    if (profile.skillPoints < 1) return profile;
    return {
      ...profile,
      skillPoints: profile.skillPoints - 1,
      driverSkills: {
        ...profile.driverSkills,
        [key]: current + 1,
      },
    };
  }

  const cost = getDriverSkillCreditCost(profile, key);
  if (cost === null || profile.credits < cost) return profile;
  return {
    ...profile,
    credits: profile.credits - cost,
    driverSkills: {
      ...profile.driverSkills,
      [key]: current + 1,
    },
  };
}

export function startNewSeason(profile: CareerProfile): CareerProfile {
  return {
    ...profile,
    seasonNumber: profile.seasonNumber + 1,
    seasonPoints: createInitialSeasonPoints(),
    seasonResults: [],
  };
}

/**
 * Processes a finished race, awarding Credits, XP, Level-ups (+SP), Career Stats,
 * and Championship Season points if the race matches the next round on the calendar.
 */
export function applyRaceFinishToCareer(
  profile: CareerProfile,
  telemetry: HudTelemetry
): { nextProfile: CareerProfile; reward: RaceRewardSummary } {
  const bonuses = computeCareerBonuses(profile);
  const pos = Math.max(1, Math.min(8, telemetry.position));
  const f1Pts = F1_POINTS_TABLE[pos - 1] ?? 0;

  // Lap distance multiplier: longer races award bigger purses
  const lapMult = 0.78 + Math.min(telemetry.totalLaps, 20) * 0.065;
  const posCredits = [1800, 1350, 1050, 820, 660, 520, 420, 340][pos - 1] ?? 340;
  const posXp = [480, 380, 310, 250, 210, 175, 145, 120][pos - 1] ?? 120;

  // Award Fastest Lap bonus only if the player set the absolute fastest lap among all 8 cars
  const fastestLapBonus =
    pos <= 8 &&
    telemetry.bestLapMs !== null &&
    telemetry.sessionFastestLapDriverId === 'player';
  const creditsEarned = Math.round(
    (posCredits + (fastestLapBonus ? 250 : 0)) * lapMult * bonuses.rewardMult
  );
  const xpEarned = Math.round(
    (posXp + (fastestLapBonus ? 85 : 0)) * lapMult * bonuses.rewardMult
  );

  // Level-up loop
  let level = profile.level;
  let xp = profile.xp + xpEarned;
  let skillPoints = profile.skillPoints;
  let skillPointsGained = 0;

  while (level < MAX_DRIVER_LEVEL) {
    const needed = getXpForNextLevel(level);
    if (xp >= needed) {
      xp -= needed;
      level += 1;
      skillPoints += 1;
      skillPointsGained += 1;
    } else {
      break;
    }
  }

  // Check if this race counts as the next Championship Season round
  const nextRoundIdx = getNextSeasonRoundIndex(profile);
  const countedForSeason =
    nextRoundIdx !== null && SEASON_CALENDAR[nextRoundIdx] === telemetry.circuitId;

  const nextSeasonPoints = { ...profile.seasonPoints };
  const nextSeasonResults = [...profile.seasonResults];
  let championshipPointsEarned = 0;
  let seasonCompleted = false;
  let seasonChampion = false;

  if (countedForSeason && nextRoundIdx !== null) {
    const playerPts = f1Pts + (fastestLapBonus ? 1 : 0);
    championshipPointsEarned = playerPts;

    for (const driver of telemetry.standings) {
      const basePts = F1_POINTS_TABLE[driver.position - 1] ?? 0;
      const bonus = driver.isPlayer && fastestLapBonus ? 1 : 0;
      nextSeasonPoints[driver.id] = (nextSeasonPoints[driver.id] ?? 0) + basePts + bonus;
    }

    nextSeasonResults.push({
      roundIndex: nextRoundIdx,
      circuitId: telemetry.circuitId,
      playerPosition: pos,
      pointsEarned: playerPts,
      fastestLap: fastestLapBonus,
      raceTimeMs: telemetry.raceTimeMs,
    });

    if (nextSeasonResults.length >= SEASON_CALENDAR.length) {
      seasonCompleted = true;
      const playerTotal = nextSeasonPoints['player'] ?? 0;
      const maxOther = Math.max(
        ...Object.entries(nextSeasonPoints)
          .filter(([id]) => id !== 'player')
          .map(([, pts]) => pts)
      );
      seasonChampion = playerTotal >= maxOther;
    }
  }

  const championBonusCredits = seasonChampion ? 4000 : 0;

  const nextProfile: CareerProfile = {
    ...profile,
    level,
    xp,
    credits: profile.credits + creditsEarned + championBonusCredits,
    skillPoints,
    seasonPoints: nextSeasonPoints,
    seasonResults: nextSeasonResults,
    stats: {
      racesCompleted: profile.stats.racesCompleted + 1,
      wins: profile.stats.wins + (pos === 1 ? 1 : 0),
      podiums: profile.stats.podiums + (pos <= 3 ? 1 : 0),
      championships: profile.stats.championships + (seasonChampion ? 1 : 0),
      totalPoints: profile.stats.totalPoints + championshipPointsEarned,
      bestFinish:
        profile.stats.bestFinish === null
          ? pos
          : Math.min(profile.stats.bestFinish, pos),
    },
  };

  return {
    nextProfile,
    reward: {
      position: pos,
      circuitId: telemetry.circuitId,
      circuitName: telemetry.circuitName,
      creditsEarned: creditsEarned + championBonusCredits,
      xpEarned,
      championshipPointsEarned,
      fastestLapBonus,
      leveledUp: level > profile.level,
      newLevel: level,
      skillPointsGained,
      countedForSeason,
      seasonRoundNumber: countedForSeason && nextRoundIdx !== null ? nextRoundIdx + 1 : null,
      seasonCompleted,
      seasonChampion,
    },
  };
}
