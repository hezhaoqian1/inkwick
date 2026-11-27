import { MAX_NIGHTS, type EnemyAffix, type EnemyId, type Rng } from '../contracts';
import { ALL_ENEMY_AFFIXES, getNightDurationSec } from './stats';

export const MAX_ACTIVE_ENEMIES = 500;

export interface WeightedEnemyEntry {
  readonly kind: EnemyId;
  readonly weight: number;
  /** Minimum normalized night progress [0..1] before this enemy enters the pool */
  readonly minProgress?: number;
}

export interface VanguardSpawnSpec {
  readonly triggerProgress: number;
  readonly kind: EnemyId;
  readonly affixes: readonly EnemyAffix[];
  readonly hpMult: number;
}

export interface NightWaveSpec {
  readonly night: number;
  readonly isBossNight: boolean;
  readonly durationSec: number;
  readonly maxActiveEnemies: number;
  readonly spawnIntervalStart: number;
  readonly spawnIntervalEnd: number;
  readonly minPackSize: number;
  readonly maxPackSize: number;
  readonly eliteChance: number;
  readonly maxAffixes: number;
  readonly enemyPool: readonly WeightedEnemyEntry[];
  readonly vanguards: readonly VanguardSpawnSpec[];
}

export interface WaveSpawnBatch {
  readonly kind: EnemyId;
  readonly count: number;
  readonly elite: boolean;
  readonly affixes: EnemyAffix[];
  readonly isFormation: boolean;
  readonly nextIntervalSec: number;
}

export function isBossNightNumber(night: number): boolean {
  return night === 7 || night === 14 || night === 20;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Deterministic 20-night progressive Wave Director spec:
 * - Night 1: ink_spirit + late-half small crow_flock V-packs
 * - Night 2: + paper_kite (introduces enemy vermilion projectiles)
 * - Night 3: + talisman_doll, lantern_ghost
 * - Night 4: + shadow_umbrella, first single-affix elites
 * - Night 5: + inkstone_golem
 * - Night 6: + night_watchman (all 8 enemy species active prior to Boss Night 7!)
 * - Nights 7 / 14 / 20: Boss Nights with multi-affix Elite Vanguard Commanders
 * - Nights 8–20: escalating density, mixed packs & dual-affix elites (capped <= 500 active)
 */
export function getNightWaveSpec(nightInput: number): NightWaveSpec {
  const night = clamp(Math.floor(nightInput), 1, MAX_NIGHTS);
  const isBossNight = isBossNightNumber(night);
  const durationSec = getNightDurationSec(night);
  const maxActiveEnemies = Math.min(MAX_ACTIVE_ENEMIES, 100 + (night - 1) * 24);

  const pool: WeightedEnemyEntry[] = [];

  if (night === 1) {
    pool.push(
      { kind: 'ink_spirit', weight: 82 },
      { kind: 'crow_flock', weight: 18, minProgress: 0.45 },
    );
  } else if (night === 2) {
    pool.push(
      { kind: 'ink_spirit', weight: 58 },
      { kind: 'paper_kite', weight: 24 },
      { kind: 'crow_flock', weight: 18, minProgress: 0.25 },
    );
  } else if (night === 3) {
    pool.push(
      { kind: 'ink_spirit', weight: 38 },
      { kind: 'paper_kite', weight: 20 },
      { kind: 'talisman_doll', weight: 18 },
      { kind: 'lantern_ghost', weight: 14, minProgress: 0.15 },
      { kind: 'crow_flock', weight: 10, minProgress: 0.2 },
    );
  } else if (night === 4) {
    pool.push(
      { kind: 'ink_spirit', weight: 30 },
      { kind: 'paper_kite', weight: 16 },
      { kind: 'talisman_doll', weight: 16 },
      { kind: 'lantern_ghost', weight: 14 },
      { kind: 'shadow_umbrella', weight: 14 },
      { kind: 'crow_flock', weight: 10 },
    );
  } else if (night === 5) {
    pool.push(
      { kind: 'ink_spirit', weight: 25 },
      { kind: 'paper_kite', weight: 14 },
      { kind: 'talisman_doll', weight: 14 },
      { kind: 'lantern_ghost', weight: 13 },
      { kind: 'shadow_umbrella', weight: 13 },
      { kind: 'inkstone_golem', weight: 11, minProgress: 0.1 },
      { kind: 'crow_flock', weight: 10 },
    );
  } else {
    // Night 6..20: full 8-species tactical roster with gradual shift toward heavier/technical enemies
    const lateShift = clamp((night - 6) / 14, 0, 1);
    pool.push(
      { kind: 'ink_spirit', weight: Math.round(22 - lateShift * 10) },
      { kind: 'paper_kite', weight: Math.round(13 + lateShift * 2) },
      { kind: 'talisman_doll', weight: 13 },
      { kind: 'lantern_ghost', weight: Math.round(12 + lateShift * 3) },
      { kind: 'shadow_umbrella', weight: Math.round(12 + lateShift * 3) },
      { kind: 'inkstone_golem', weight: Math.round(9 + lateShift * 5) },
      { kind: 'night_watchman', weight: Math.round(9 + lateShift * 3) },
      { kind: 'crow_flock', weight: 10 },
    );
  }

  // Spawn pacing smoothly tightens from Night 1 -> Night 20
  const rateScale = 1 + (night - 1) * 0.11;
  const spawnIntervalStart = Math.max(0.32, 1.12 / rateScale);
  const spawnIntervalEnd = Math.max(0.16, 0.48 / rateScale);

  const minPackSize = night >= 12 ? 2 : 1;
  const maxPackSize = Math.min(6, 2 + Math.floor((night + 1) / 3));

  let eliteChance = 0;
  let maxAffixes = 0;
  if (night >= 4) {
    eliteChance = clamp(0.07 + (night - 4) * 0.012 + (isBossNight ? 0.04 : 0), 0.07, 0.28);
    maxAffixes = night >= 9 || isBossNight ? 2 : 1;
  }

  // Boss-night Vanguard Commanders (high-HP multi-affix placeholders until M2's 3 Bosses)
  const vanguards: VanguardSpawnSpec[] = [];
  if (night === 7) {
    vanguards.push({
      triggerProgress: 0.25,
      kind: 'inkstone_golem',
      affixes: ['resilient', 'reflecting'],
      hpMult: 2.2,
    });
  } else if (night === 14) {
    vanguards.push(
      {
        triggerProgress: 0.2,
        kind: 'shadow_umbrella',
        affixes: ['swift', 'reflecting'],
        hpMult: 2.4,
      },
      {
        triggerProgress: 0.58,
        kind: 'inkstone_golem',
        affixes: ['resilient', 'splitting'],
        hpMult: 2.5,
      },
    );
  } else if (night === 20) {
    vanguards.push(
      {
        triggerProgress: 0.15,
        kind: 'night_watchman',
        affixes: ['swift', 'reflecting'],
        hpMult: 2.5,
      },
      {
        triggerProgress: 0.45,
        kind: 'shadow_umbrella',
        affixes: ['resilient', 'reflecting'],
        hpMult: 2.7,
      },
      {
        triggerProgress: 0.72,
        kind: 'inkstone_golem',
        affixes: ['resilient', 'swift'],
        hpMult: 3.0,
      },
    );
  }

  return {
    night,
    isBossNight,
    durationSec,
    maxActiveEnemies,
    spawnIntervalStart,
    spawnIntervalEnd,
    minPackSize,
    maxPackSize,
    eliteChance,
    maxAffixes,
    enemyPool: pool,
    vanguards,
  };
}

/** Deterministically select 1..count distinct affixes appropriate for the enemy kind. */
export function rollEliteAffixes(
  kind: EnemyId,
  maxAffixes: number,
  rng: Rng,
): EnemyAffix[] {
  const targetCount = Math.max(1, Math.min(2, Math.floor(maxAffixes)));
  const available: EnemyAffix[] = [];
  for (let i = 0; i < ALL_ENEMY_AFFIXES.length; i++) {
    const a = ALL_ENEMY_AFFIXES[i];
    // talisman_doll already natively splits into 3 when elite; pick other affixes for richer variety
    if (kind === 'talisman_doll' && a === 'splitting') continue;
    available.push(a);
  }

  const picked: EnemyAffix[] = [];
  for (let i = 0; i < targetCount && available.length > 0; i++) {
    const idx = rng.nextInt(0, available.length - 1);
    picked.push(available[idx]);
    available.splice(idx, 1);
  }
  return picked;
}

/** Pick the next deterministic enemy spawn batch and inter-spawn interval for the active night. */
export function pickWaveSpawnBatch(
  spec: NightWaveSpec,
  progress: number,
  activeEnemyCount: number,
  rng: Rng,
): WaveSpawnBatch | null {
  const p = clamp(progress, 0, 1);
  const nextIntervalSec =
    spec.spawnIntervalStart + (spec.spawnIntervalEnd - spec.spawnIntervalStart) * p;

  const slotsLeft = spec.maxActiveEnemies - activeEnemyCount;
  if (slotsLeft <= 0) {
    return null;
  }

  // Weighted pick among unlocked species for current progress
  let totalWeight = 0;
  for (let i = 0; i < spec.enemyPool.length; i++) {
    const entry = spec.enemyPool[i];
    if (entry.minProgress !== undefined && p < entry.minProgress) continue;
    totalWeight += entry.weight;
  }

  let kind: EnemyId = 'ink_spirit';
  if (totalWeight > 0) {
    let roll = rng.next() * totalWeight;
    for (let i = 0; i < spec.enemyPool.length; i++) {
      const entry = spec.enemyPool[i];
      if (entry.minProgress !== undefined && p < entry.minProgress) continue;
      roll -= entry.weight;
      if (roll <= 0) {
        kind = entry.kind;
        break;
      }
    }
  }

  // Crow flocks always arrive in cohesive 3-5 bird V-formations
  if (kind === 'crow_flock') {
    const desiredFlock =
      spec.night <= 2
        ? 3
        : spec.night <= 6
          ? rng.nextInt(3, 4)
          : rng.nextInt(4, 5);
    const count = Math.min(desiredFlock, slotsLeft);
    return {
      kind,
      count,
      elite: false,
      affixes: [],
      isFormation: true,
      nextIntervalSec,
    };
  }

  // Elite roll (single high-threat elite spawns solo or with a small escort)
  const canElite = spec.eliteChance > 0 && p >= 0.12;
  if (canElite && rng.chance(spec.eliteChance)) {
    const affixCount =
      spec.maxAffixes >= 2 && rng.chance(clamp(0.25 + (spec.night - 8) * 0.05, 0.25, 0.75))
        ? 2
        : 1;
    const affixes = rollEliteAffixes(kind, affixCount, rng);
    return {
      kind,
      count: 1,
      elite: true,
      affixes,
      isFormation: false,
      nextIntervalSec,
    };
  }

  // Standard pack sizing (heavy enemies spawn in smaller packs)
  let desiredPack = spec.minPackSize;
  if (kind === 'inkstone_golem' || kind === 'night_watchman') {
    desiredPack = spec.night >= 12 && rng.chance(0.3) ? 2 : 1;
  } else {
    const extraSpan = Math.max(0, spec.maxPackSize - spec.minPackSize);
    if (extraSpan > 0 && p > 0.2 && rng.chance(0.32 + p * 0.45)) {
      desiredPack = spec.minPackSize + rng.nextInt(1, extraSpan);
    }
  }

  return {
    kind,
    count: Math.min(Math.max(1, desiredPack), slotsLeft),
    elite: false,
    affixes: [],
    isFormation: false,
    nextIntervalSec,
  };
}
