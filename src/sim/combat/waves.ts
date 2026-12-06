import {
  MAX_NIGHTS,
  type BossId,
  type EnemyAffix,
  type EnemyId,
  type Rng,
} from '../contracts';
import { ALL_ENEMY_AFFIXES, getNightDurationSec } from './stats';

export const MAX_ACTIVE_ENEMIES = 500;
/** BALANCE.md §20.5: Lamp 7+ dual-affix elites unlock from Night 5 onward (preserving fair N1-N4 ramp). */
export const DUAL_AFFIX_ELITE_MIN_NIGHT = 5;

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
  /** Dedicated multi-part Boss spawned on this night (supersedes placeholder Vanguards in CombatSim) */
  readonly bossId?: BossId;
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

const NIGHT_WAVE_SPEC_CACHE: Array<NightWaveSpec | undefined> = new Array(
  MAX_NIGHTS + 1,
);

/**
 * Deterministic 20-night progressive Wave Director spec (10-species calibration):
 * - Night 1: friendly onboarding (0-35% ink_spirit -> ink_frog crouch-leap -> late 3-crow V-packs)
 * - Night 2: + paper_kite crossfire & folding_fan 3-dart spread ramp
 * - Night 3: + talisman_doll & lantern_ghost (impatient spam starts bleeding out!)
 * - Night 4: + shadow_umbrella & steady elites (punishes unfocused low-tier single-target spam)
 * - Night 5: + inkstone_golem (patient builds begin feeling genuine survival pressure)
 * - Night 6: + night_watchman haste packs (full 10-species roster before Boss Night 7!)
 * - Nights 7 / 14 / 20: Boss Nights with high-HP barrage-firing Elite Vanguard Commanders
 * - Nights 8–20: tight spawn cadence, dual-affix elites (from Night 9 in Lamp 1–6) & horde scaling capped <= MAX_ACTIVE_ENEMIES (500)
 */
export function getNightWaveSpec(nightInput: number): NightWaveSpec {
  const night = Number.isFinite(nightInput)
    ? clamp(Math.floor(nightInput), 1, MAX_NIGHTS)
    : 1;
  const cached = NIGHT_WAVE_SPEC_CACHE[night];
  if (cached) {
    return cached;
  }

  const isBossNight = isBossNightNumber(night);
  const bossId: BossId | undefined =
    night === 7
      ? 'paper_judge'
      : night === 14
        ? 'thousand_lantern_pavilion'
        : night === 20
          ? 'ink_sea_lord'
          : undefined;
  const durationSec = getNightDurationSec(night);
  let maxActiveEnemies = Math.min(MAX_ACTIVE_ENEMIES, 100 + (night - 1) * 28);

  const pool: WeightedEnemyEntry[] = [];
  let spawnIntervalStart: number;
  let spawnIntervalEnd: number;
  let minPackSize: number;
  let maxPackSize: number;
  let eliteChance = 0;
  let maxAffixes = 0;

  if (night === 1) {
    // Welcoming Night 1: pure ink_spirit opening (0-35%) -> ink_frog crouch-leap -> late 3-crow V-packs
    pool.push(
      { kind: 'ink_spirit', weight: 70 },
      { kind: 'ink_frog', weight: 15, minProgress: 0.35 },
      { kind: 'crow_flock', weight: 15, minProgress: 0.45 },
    );
    spawnIntervalStart = 1.1;
    spawnIntervalEnd = 0.5;
    minPackSize = 1;
    maxPackSize = 2;
  } else if (night === 2) {
    // Segmented Night 2 onboarding-to-combat curve (45s):
    // 0%–22% (0–9.9s): ink_spirit-only opening window (1/batch through p <= 0.15) for n2_cast -> n2_feedback
    // 22%–32%: paper_kite & ink_frog enter; 32%+: crow_flock 3-packs; 42%+: folding_fan 3-dart spread puppet
    pool.push(
      { kind: 'ink_spirit', weight: 52 },
      { kind: 'paper_kite', weight: 14, minProgress: 0.22 },
      { kind: 'ink_frog', weight: 12, minProgress: 0.26 },
      { kind: 'crow_flock', weight: 12, minProgress: 0.32 },
      { kind: 'folding_fan', weight: 10, minProgress: 0.42 },
    );
    spawnIntervalStart = 0.88;
    spawnIntervalEnd = 0.38;
    minPackSize = 1;
    maxPackSize = 3;
    maxActiveEnemies = 88;
  } else if (night === 3) {
    // Segmented Night 2->3 newcomer transition (46s):
    // 0%–18%: ink_spirit + paper_kite + talisman_doll + ink_frog opener
    // 18%–24%: crow_flock & folding_fan join while lantern_ghost stays gated past 10.5s n3_wicks window
    // 24%–100%: lantern_ghost joins with 124 active enemy cap bridging Night 2 (88) -> Night 4 (152)
    pool.push(
      { kind: 'ink_spirit', weight: 25 },
      { kind: 'paper_kite', weight: 12 },
      { kind: 'talisman_doll', weight: 15 },
      { kind: 'ink_frog', weight: 11 },
      { kind: 'folding_fan', weight: 9, minProgress: 0.18 },
      { kind: 'crow_flock', weight: 12, minProgress: 0.18 },
      { kind: 'lantern_ghost', weight: 16, minProgress: 0.24 },
    );
    spawnIntervalStart = 0.72;
    spawnIntervalEnd = 0.26;
    minPackSize = 2;
    maxPackSize = 4;
    maxActiveEnemies = 124;
  } else if (night === 4) {
    // Smooth bridge from N3 (124 cap / 0% elites) into mid-game without an abrupt damage cliff
    pool.push(
      { kind: 'ink_spirit', weight: 20 },
      { kind: 'paper_kite', weight: 10 },
      { kind: 'ink_frog', weight: 10 },
      { kind: 'folding_fan', weight: 8 },
      { kind: 'lantern_ghost', weight: 14, minProgress: 0.12 },
      { kind: 'talisman_doll', weight: 12 },
      { kind: 'shadow_umbrella', weight: 14 },
      { kind: 'crow_flock', weight: 12 },
    );
    spawnIntervalStart = 0.64;
    spawnIntervalEnd = 0.24;
    minPackSize = 2;
    maxPackSize = 4;
    eliteChance = 0.09;
    maxAffixes = 1;
    maxActiveEnemies = 152;
  } else if (night === 5) {
    // Introduce inkstone_golem cleanly while deferring the 3-5 pack jump to Night 6
    pool.push(
      { kind: 'ink_spirit', weight: 18 },
      { kind: 'paper_kite', weight: 9 },
      { kind: 'ink_frog', weight: 9 },
      { kind: 'folding_fan', weight: 8 },
      { kind: 'lantern_ghost', weight: 12, minProgress: 0.08 },
      { kind: 'talisman_doll', weight: 11 },
      { kind: 'shadow_umbrella', weight: 12 },
      { kind: 'inkstone_golem', weight: 11, minProgress: 0.15 },
      { kind: 'crow_flock', weight: 10 },
    );
    spawnIntervalStart = 0.58;
    spawnIntervalEnd = 0.22;
    minPackSize = 2;
    maxPackSize = 4;
    eliteChance = 0.12;
    maxAffixes = 1;
    maxActiveEnemies = 184;
  } else if (night === 6) {
    // Full 10-species roster debuts before Night 7 Boss with measured watchman ramp
    pool.push(
      { kind: 'ink_spirit', weight: 16 },
      { kind: 'paper_kite', weight: 8 },
      { kind: 'ink_frog', weight: 8 },
      { kind: 'folding_fan', weight: 8 },
      { kind: 'talisman_doll', weight: 10 },
      { kind: 'lantern_ghost', weight: 11 },
      { kind: 'shadow_umbrella', weight: 11 },
      { kind: 'inkstone_golem', weight: 10 },
      { kind: 'night_watchman', weight: 9, minProgress: 0.15 },
      { kind: 'crow_flock', weight: 9 },
    );
    spawnIntervalStart = 0.53;
    spawnIntervalEnd = 0.21;
    minPackSize = 3;
    maxPackSize = 5;
    eliteChance = 0.14;
    maxAffixes = 1;
    maxActiveEnemies = 212;
  } else if (night === 7) {
    // Night 7 dedicated Boss Fight (纸面判官): gentle thematic escort waves (incl. folding_fan & ink_frog)
    pool.push(
      { kind: 'ink_spirit', weight: 30 },
      { kind: 'paper_kite', weight: 16 },
      { kind: 'folding_fan', weight: 14 },
      { kind: 'talisman_doll', weight: 18 },
      { kind: 'ink_frog', weight: 12 },
      { kind: 'crow_flock', weight: 10 },
    );
    spawnIntervalStart = 2.6;
    spawnIntervalEnd = 1.65;
    minPackSize = 1;
    maxPackSize = 2;
    eliteChance = 0.05;
    maxAffixes = 1;
    maxActiveEnemies = 28;
  } else if (night === 14) {
    // Night 14 dedicated Boss Fight (千灯阁): measured lantern-court escorts keep arena hazards center stage
    pool.push(
      { kind: 'lantern_ghost', weight: 28 },
      { kind: 'paper_kite', weight: 26 },
      { kind: 'ink_spirit', weight: 22 },
      { kind: 'talisman_doll', weight: 14 },
      { kind: 'shadow_umbrella', weight: 10 },
    );
    spawnIntervalStart = 2.4;
    spawnIntervalEnd = 1.5;
    minPackSize = 1;
    maxPackSize = 2;
    eliteChance = 0.08;
    maxAffixes = 1;
    maxActiveEnemies = 34;
  } else if (night === 20) {
    // Night 20 dedicated Final Boss Fight (墨海之主): measured endgame ink-court escorts keep ink-tide & 3-phase mechanics center stage
    pool.push(
      { kind: 'shadow_umbrella', weight: 24 },
      { kind: 'lantern_ghost', weight: 24 },
      { kind: 'night_watchman', weight: 18 },
      { kind: 'paper_kite', weight: 18 },
      { kind: 'ink_spirit', weight: 16 },
    );
    spawnIntervalStart = 2.25;
    spawnIntervalEnd = 1.4;
    minPackSize = 1;
    maxPackSize = 2;
    eliteChance = 0.1;
    maxAffixes = 2;
    maxActiveEnemies = 36;
  } else {
    // Nights 8..19: full 10-species tactical war with playable, kiteable late-game pressure
    const lateShift = clamp((night - 6) / 14, 0, 1);
    pool.push(
      { kind: 'ink_spirit', weight: Math.round(15 - lateShift * 4) },
      { kind: 'paper_kite', weight: Math.round(8 + lateShift * 1) },
      { kind: 'ink_frog', weight: Math.round(8 - lateShift * 2) },
      { kind: 'folding_fan', weight: Math.round(8 + lateShift * 1) },
      { kind: 'talisman_doll', weight: 10 },
      { kind: 'lantern_ghost', weight: Math.round(12 + lateShift * 2) },
      { kind: 'shadow_umbrella', weight: Math.round(11 + lateShift * 1) },
      { kind: 'inkstone_golem', weight: Math.round(9 + lateShift * 3) },
      { kind: 'night_watchman', weight: Math.round(9 + lateShift * 2) },
      { kind: 'crow_flock', weight: Math.round(10 - lateShift * 2) },
    );

    spawnIntervalStart = Math.max(0.3, 0.5 - lateShift * 0.2);
    spawnIntervalEnd = Math.max(0.15, 0.2 - lateShift * 0.05);
    minPackSize = night >= 14 ? 4 : 3;
    maxPackSize = Math.min(6, 5 + (night >= 12 ? 1 : 0));
    eliteChance = clamp(
      0.16 + (night - 6) * 0.011 + (isBossNight ? 0.03 : 0),
      0.16,
      0.32,
    );
    // Defer standard dual-affix elites 1 night (N8 -> N9) so players have a fair 1-night ramp after N7 Paper Judge
    maxAffixes = night >= 9 || isBossNight ? 2 : 1;
  }

  // Boss-night Vanguard Commanders (high-HP multi-affix barrage leaders until M2 Bosses arrive)
  const vanguards: VanguardSpawnSpec[] = [];
  if (night === 7) {
    vanguards.push(
      {
        triggerProgress: 0.22,
        kind: 'inkstone_golem',
        affixes: ['resilient', 'reflecting'],
        hpMult: 2.8,
      },
      {
        triggerProgress: 0.58,
        kind: 'shadow_umbrella',
        affixes: ['swift', 'reflecting'],
        hpMult: 2.3,
      },
    );
  } else if (night === 14) {
    vanguards.push(
      {
        triggerProgress: 0.18,
        kind: 'shadow_umbrella',
        affixes: ['swift', 'reflecting'],
        hpMult: 3.1,
      },
      {
        triggerProgress: 0.55,
        kind: 'inkstone_golem',
        affixes: ['resilient', 'splitting'],
        hpMult: 3.5,
      },
    );
  } else if (night === 20) {
    vanguards.push(
      {
        triggerProgress: 0.14,
        kind: 'night_watchman',
        affixes: ['swift', 'reflecting'],
        hpMult: 3.6,
      },
      {
        triggerProgress: 0.44,
        kind: 'shadow_umbrella',
        affixes: ['resilient', 'reflecting'],
        hpMult: 4.0,
      },
      {
        triggerProgress: 0.7,
        kind: 'inkstone_golem',
        affixes: ['resilient', 'swift'],
        hpMult: 4.5,
      },
    );
  }

  const spec: NightWaveSpec = {
    night,
    isBossNight,
    ...(bossId ? { bossId } : {}),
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
  NIGHT_WAVE_SPEC_CACHE[night] = spec;
  return spec;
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
export interface WaveSpawnModifiers {
  readonly eliteSpawnRateDelta?: number;
  readonly dualAffixEliteRate?: number;
}

export function pickWaveSpawnBatch(
  spec: NightWaveSpec,
  progress: number,
  activeEnemyCount: number,
  rng: Rng,
  modifiers?: WaveSpawnModifiers,
): WaveSpawnBatch | null {
  const p = clamp(progress, 0, 1);
  const nextIntervalSec =
    spec.spawnIntervalStart + (spec.spawnIntervalEnd - spec.spawnIntervalStart) * p;

  const slotsLeft = spec.maxActiveEnemies - activeEnemyCount;
  if (slotsLeft <= 0) {
    return null;
  }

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

  // Crow flocks always arrive in cohesive 3-5 bird V-formations (stay 3 birds through Night 2)
  if (kind === 'crow_flock') {
    const desiredFlock =
      spec.night <= 2
        ? 3
        : spec.night <= 4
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

  // Elite roll (starts reliably at Night 4+ in standard Lamp 1; Lamp 2+ / Daily 百鬼夜行 raises elite chance)
  const eliteDelta =
    modifiers?.eliteSpawnRateDelta && modifiers.eliteSpawnRateDelta > 0
      ? modifiers.eliteSpawnRateDelta
      : 0;
  const dualMinRate =
    spec.night >= DUAL_AFFIX_ELITE_MIN_NIGHT &&
    modifiers?.dualAffixEliteRate &&
    modifiers.dualAffixEliteRate > 0
      ? clamp(modifiers.dualAffixEliteRate, 0, 1)
      : 0;
  const effectiveEliteChance =
    eliteDelta > 0
      ? clamp(spec.eliteChance + eliteDelta, 0, 0.85)
      : spec.eliteChance;
  const canElite = effectiveEliteChance > 0 && p >= 0.08;
  if (canElite && rng.chance(effectiveEliteChance)) {
    const baseDualChance =
      spec.maxAffixes >= 2
        ? clamp(0.32 + (spec.night - 7) * 0.05, 0.32, 0.85)
        : 0;
    const effectiveDualChance =
      dualMinRate > 0 ? Math.max(baseDualChance, dualMinRate) : baseDualChance;
    const affixCount =
      effectiveDualChance > 0 && rng.chance(effectiveDualChance) ? 2 : 1;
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

  let desiredPack = spec.minPackSize;
  if (kind === 'inkstone_golem' || kind === 'night_watchman') {
    desiredPack = spec.night >= 9 && rng.chance(0.4) ? 2 : 1;
  } else {
    const extraSpan = Math.max(0, spec.maxPackSize - spec.minPackSize);
    if (extraSpan > 0 && p > 0.15 && rng.chance(0.38 + p * 0.48)) {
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
