import type {
  EnemyAffix,
  EnemyId,
  PlayerStats,
  WeaponId,
  WeaponInstance,
  WeaponTier,
} from '../contracts';
import type { EnemyDef, WeaponDef } from './types';

export const PLAYER_RADIUS = 16;

export const DASH_MAX_CHARGES = 2;
export const DASH_RECHARGE_SEC = 1.2;
export const DASH_DURATION_SEC = 0.15;
export const DASH_INVULN_SEC = 0.15;
export const DASH_SPEED = 680;

export const HURT_INVULN_SEC = 0.4;
export const HURT_FLASH_SEC = 0.32;
/** Aligned with PLAYER_STAT_BOUNDS.maxDodge (0.60) per BALANCE.md §4.1 */
export const DODGE_CAP = 0.60;

/** Effective drawSpeed hard ceiling per BALANCE.md §9.2 */
export const MAX_EFFECTIVE_DRAW_SPEED = 2.0;

/** Exponential per-night enemy HP multiplier: ×1.38^(night - 1) */
export const ENEMY_HP_NIGHT_BASE = 1.38;

export const SLASH_EFFECT_DURATION_SEC = 0.22;
export const NIGHT_1_DURATION_SEC = 45;
export const INTEREST_DIVISOR = 25;
export const MAX_INTEREST_PER_NIGHT = 5;

export const ALL_ENEMY_AFFIXES: readonly EnemyAffix[] = [
  'swift',
  'resilient',
  'splitting',
  'reflecting',
] as const;

/**
 * Default Lantern Bearer (提灯人) base stats.
 */
export const DEFAULT_PLAYER_STATS: Readonly<PlayerStats> = {
  maxHp: 100,
  hpRegen: 0,
  armor: 0,
  dodge: 0,
  moveSpeed: 240,
  damagePct: 1.0,
  attackSpeed: 1.0,
  range: 1.0,
  critChance: 0.05,
  luck: 0,
  pickupRange: 95,
  drawSpeed: 1.0,
  handLimit: 8,
};

export function createBasePlayerStats(overrides?: Partial<PlayerStats>): PlayerStats {
  return {
    ...DEFAULT_PLAYER_STATS,
    ...overrides,
  };
}

export function createStarterWeapons(): WeaponInstance[] {
  return [
    {
      id: 'brush_edge',
      tier: 1,
      cooldownRemaining: 0,
    },
  ];
}

/**
 * Complete M1.2 definitions for all 8 original ink-wash weapons (100% aligned with SHOP_WEAPON_CATALOG).
 */
export const WEAPON_DEFS: Readonly<Record<WeaponId, WeaponDef>> = {
  brush_edge: {
    id: 'brush_edge',
    nameZh: '笔锋',
    nameEn: 'Brush Edge',
    kind: 'melee_arc',
    baseDamage: 18,
    cooldownSec: 0.55,
    rangePx: 125,
    arcDeg: 120,
    knockback: 290,
    critMult: 1.75,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 },
  },
  talisman_dart: {
    id: 'talisman_dart',
    nameZh: '符镖',
    nameEn: 'Talisman Dart',
    kind: 'projectile',
    baseDamage: 11,
    cooldownSec: 0.34,
    rangePx: 460,
    arcDeg: 0,
    knockback: 95,
    critMult: 1.75,
    projectileSpeed: 620,
    projectileRadius: 6,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 1.85, 4: 2.4 },
  },
  lantern_flame: {
    id: 'lantern_flame',
    nameZh: '灯火',
    nameEn: 'Lantern Flame',
    kind: 'projectile',
    baseDamage: 20,
    cooldownSec: 1.05,
    rangePx: 420,
    arcDeg: 0,
    knockback: 185,
    critMult: 1.75,
    projectileSpeed: 330,
    projectileRadius: 10,
    element: 'ember',
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.15, 4: 3.1 },
  },
  ink_bolt: {
    id: 'ink_bolt',
    nameZh: '墨弹',
    nameEn: 'Ink Bolt',
    kind: 'projectile',
    baseDamage: 16,
    cooldownSec: 0.72,
    rangePx: 560,
    arcDeg: 0,
    knockback: 135,
    critMult: 1.8,
    projectileSpeed: 680,
    projectileRadius: 7,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 2.1, 4: 3.0 },
  },
  bronze_bell: {
    id: 'bronze_bell',
    nameZh: '铜铃',
    nameEn: 'Bronze Bell',
    kind: 'aura',
    baseDamage: 22,
    cooldownSec: 2.0,
    rangePx: 175,
    arcDeg: 360,
    knockback: 420,
    critMult: 1.65,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 },
  },
  paper_umbrella: {
    id: 'paper_umbrella',
    nameZh: '纸伞',
    nameEn: 'Paper Umbrella',
    kind: 'orbit',
    baseDamage: 14,
    cooldownSec: 0.35,
    rangePx: 78,
    arcDeg: 360,
    knockback: 175,
    critMult: 1.65,
    tierDamageScale: { 1: 1.0, 2: 1.4, 3: 1.95, 4: 2.7 },
  },
  abacus_bead: {
    id: 'abacus_bead',
    nameZh: '算盘珠',
    nameEn: 'Abacus Bead',
    kind: 'projectile',
    baseDamage: 15,
    cooldownSec: 0.68,
    rangePx: 460,
    arcDeg: 0,
    knockback: 110,
    critMult: 1.85,
    projectileSpeed: 560,
    projectileRadius: 7,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 2.05, 4: 2.85 },
  },
  incense_burner: {
    id: 'incense_burner',
    nameZh: '香炉',
    nameEn: 'Incense Burner',
    kind: 'hazard',
    baseDamage: 8,
    cooldownSec: 2.6,
    rangePx: 360,
    arcDeg: 360,
    knockback: 0,
    critMult: 1.5,
    element: 'ember',
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.15, 4: 3.0 },
  },
};

/** Per-tier behavioral parameters for weapons with distinct T1→T4 progression. */
export const TALISMAN_DART_COUNT_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 1,
  2: 1,
  3: 2,
  4: 3,
};

export const LANTERN_FLAME_AOE_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 78,
  2: 88,
  3: 98,
  4: 112,
};

export const INK_BOLT_PIERCE_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 3,
  2: 4,
  3: 5,
  4: 6,
};

export const BRONZE_BELL_RADIUS_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 175,
  2: 192,
  3: 210,
  4: 230,
};

export interface UmbrellaOrbitSpec {
  readonly count: number;
  readonly orbitRadius: number;
  readonly angularSpeed: number;
  readonly orbiterRadius: number;
}

export const PAPER_UMBRELLA_SPEC_BY_TIER: Readonly<Record<WeaponTier, UmbrellaOrbitSpec>> = {
  1: { count: 1, orbitRadius: 78, angularSpeed: 3.2, orbiterRadius: 19 },
  2: { count: 2, orbitRadius: 84, angularSpeed: 3.6, orbiterRadius: 20 },
  3: { count: 2, orbitRadius: 98, angularSpeed: 4.3, orbiterRadius: 22 },
  4: { count: 3, orbitRadius: 106, angularSpeed: 4.8, orbiterRadius: 23 },
};

export const ABACUS_BEAD_BOUNCES_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 3,
  2: 4,
  3: 5,
  4: 7,
};

export const ABACUS_BEAD_BOUNCE_RANGE_PX = 280;

export const INCENSE_RADIUS_BY_TIER: Readonly<Record<WeaponTier, number>> = {
  1: 88,
  2: 98,
  3: 108,
  4: 120,
};

export const INCENSE_DURATION_SEC = 4.0;
export const INCENSE_TICK_INTERVAL_SEC = 0.4;
export const INCENSE_SLOW_FACTOR = 0.65; // 35% slow

/**
 * Complete M1.2 definitions for all 8 distinct tactical ink-wash enemies.
 */
export const ENEMY_DEFS: Readonly<Record<EnemyId, EnemyDef>> = {
  ink_spirit: {
    id: 'ink_spirit',
    nameZh: '墨灵',
    nameEn: 'Ink Spirit',
    radius: 17,
    baseHp: 32,
    baseSpeed: 96,
    baseContactDamage: 10,
    inkMin: 1,
    inkMax: 2,
    knockbackResist: 0,
  },
  paper_kite: {
    id: 'paper_kite',
    nameZh: '纸鸢',
    nameEn: 'Paper Kite',
    radius: 17,
    baseHp: 24,
    baseSpeed: 88,
    baseContactDamage: 8,
    inkMin: 1,
    inkMax: 3,
    knockbackResist: 0.1,
  },
  lantern_ghost: {
    id: 'lantern_ghost',
    nameZh: '灯笼鬼',
    nameEn: 'Lantern Ghost',
    radius: 16,
    baseHp: 28,
    baseSpeed: 112,
    baseContactDamage: 10,
    inkMin: 2,
    inkMax: 3,
    knockbackResist: 0.15,
  },
  shadow_umbrella: {
    id: 'shadow_umbrella',
    nameZh: '影伞',
    nameEn: 'Shadow Umbrella',
    radius: 20,
    baseHp: 46,
    baseSpeed: 78,
    baseContactDamage: 12,
    inkMin: 2,
    inkMax: 4,
    knockbackResist: 0.35,
  },
  crow_flock: {
    id: 'crow_flock',
    nameZh: '群鸦',
    nameEn: 'Crow Flock',
    radius: 13,
    baseHp: 15,
    baseSpeed: 145,
    baseContactDamage: 9,
    inkMin: 1,
    inkMax: 1,
    knockbackResist: 0,
  },
  inkstone_golem: {
    id: 'inkstone_golem',
    nameZh: '砚台怪',
    nameEn: 'Inkstone Golem',
    radius: 30,
    baseHp: 90,
    baseSpeed: 56,
    baseContactDamage: 16,
    inkMin: 4,
    inkMax: 6,
    knockbackResist: 0.85,
  },
  talisman_doll: {
    id: 'talisman_doll',
    nameZh: '符纸人',
    nameEn: 'Talisman Doll',
    radius: 16,
    baseHp: 34,
    baseSpeed: 84,
    baseContactDamage: 10,
    inkMin: 1,
    inkMax: 2,
    knockbackResist: 0.1,
  },
  night_watchman: {
    id: 'night_watchman',
    nameZh: '更夫',
    nameEn: 'Night Watchman',
    radius: 19,
    baseHp: 44,
    baseSpeed: 74,
    baseContactDamage: 11,
    inkMin: 2,
    inkMax: 4,
    knockbackResist: 0.25,
  },
  ink_frog: {
    id: 'ink_frog',
    nameZh: '墨蛙',
    nameEn: 'Ink Frog',
    radius: 16,
    baseHp: 26,
    baseSpeed: 64,
    baseContactDamage: 9,
    inkMin: 1,
    inkMax: 2,
    knockbackResist: 0.05,
  },
  folding_fan: {
    id: 'folding_fan',
    nameZh: '折扇傀',
    nameEn: 'Folding Fan',
    radius: 18,
    baseHp: 30,
    baseSpeed: 82,
    baseContactDamage: 9,
    inkMin: 2,
    inkMax: 3,
    knockbackResist: 0.12,
  },
};

export function getWeaponDef(id: WeaponId): WeaponDef {
  return WEAPON_DEFS[id] ?? WEAPON_DEFS.brush_edge;
}

export function getEnemyDef(id: EnemyId): EnemyDef {
  return ENEMY_DEFS[id] ?? ENEMY_DEFS.ink_spirit;
}

/** Exponential per-night HP scaling: 1.38^(night - 1). */
export function getEnemyHpScale(night: number): number {
  return Math.pow(ENEMY_HP_NIGHT_BASE, Math.max(0, Math.floor(night) - 1));
}

/**
 * Per-night enemy damage scaling (contact, projectiles, detonations, slams):
 * - Night 1–3: exact 1.00x -> 1.22x -> 1.42x (preserves M0/M1 onboarding & early balance baseline)
 * - Nights 4–10: smooth mid-game ramp (1.48x -> 1.54x -> 1.62x -> 1.72x -> 1.82x -> 1.92x -> 2.02x)
 *   eliminating the premature N4–N6 damage cliff under the tightened §17.4 economy
 * - Nights 11–20: steady late scaling (2.07x -> 2.55x) preserving endgame kiting pressure
 */
export function getEnemyDamageScale(night: number): number {
  const n = Math.max(0, Math.floor(night) - 1);
  if (n === 0) return 1.0;
  if (n === 1) return 1.22;
  if (n === 2) return 1.42;
  if (n === 3) return 1.48;
  if (n === 4) return 1.54;
  if (n === 5) return 1.62;
  if (n <= 9) {
    // N7 (1.72) -> N8 (1.82) -> N9 (1.92) -> N10 (2.02)
    return Number((1.62 + (n - 5) * 0.1).toFixed(4));
  }
  return Math.min(2.55, Number((2.02 + (n - 9) * 0.053).toFixed(4)));
}

/**
 * Per-night enemy movement speed scaling:
 * - Night 1: exact 1.00x
 * - Nights 2–20: +2.2%/night capped at 1.34x (N5 1.09x -> N10 1.20x -> N17+ 1.34x)
 *   preserving crisp kiting feel all the way to Night 20
 */
export function getEnemySpeedScale(night: number): number {
  const n = Math.max(0, Math.floor(night) - 1);
  if (n === 0) return 1.0;
  return 1 + Math.min(0.34, n * 0.022);
}

/**
 * Night duration curve: Night 1 is 45s, Night 7 Boss Fight is 60s, scaling up toward 60s in late nights.
 */
export function getNightDurationSec(night: number): number {
  if (night <= 1) return NIGHT_1_DURATION_SEC;
  if (night === 7) return 60;
  return Math.min(60, NIGHT_1_DURATION_SEC + Math.floor((night - 1) * 0.8));
}

/**
 * Smooth armor mitigation: armor = 0 -> 1.0x damage, positive armor reduces damage with diminishing returns.
 */
export function computeMitigatedDamage(rawDamage: number, armor: number): number {
  const factor =
    armor >= 0
      ? 15 / (15 + armor)
      : 1 + Math.min(1, Math.abs(armor) / 15);
  return Math.max(1, Math.round(rawDamage * factor));
}
