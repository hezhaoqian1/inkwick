import type { EnemyId, PlayerStats, WeaponId, WeaponInstance } from '../contracts';
import type { EnemyDef, WeaponDef } from './types';

export const PLAYER_RADIUS = 16;

export const DASH_MAX_CHARGES = 2;
export const DASH_RECHARGE_SEC = 1.2;
export const DASH_DURATION_SEC = 0.15;
export const DASH_INVULN_SEC = 0.15;
export const DASH_SPEED = 680;

export const HURT_INVULN_SEC = 0.4;
export const HURT_FLASH_SEC = 0.32;
export const DODGE_CAP = 0.65;

export const SLASH_EFFECT_DURATION_SEC = 0.16;
export const NIGHT_1_DURATION_SEC = 45;
export const INTEREST_DIVISOR = 25;
export const MAX_INTEREST_PER_NIGHT = 5;

/**
 * Default Lantern Bearer (提灯人) base stats for M0.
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
 * M0 weapon definitions (extensible to all 8 weapons in M1).
 */
export const WEAPON_DEFS: Partial<Record<WeaponId, WeaponDef>> & {
  readonly brush_edge: WeaponDef;
} = {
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
    tierDamageScale: {
      1: 1.0,
      2: 1.5,
      3: 2.2,
      4: 3.2,
    },
  },
};

/**
 * M0 enemy definitions (extensible to all 8 enemies in M1).
 */
export const ENEMY_DEFS: Partial<Record<EnemyId, EnemyDef>> & {
  readonly ink_spirit: EnemyDef;
} = {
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
};

export function getWeaponDef(id: WeaponId): WeaponDef {
  return WEAPON_DEFS[id] ?? WEAPON_DEFS.brush_edge;
}

export function getEnemyDef(id: EnemyId): EnemyDef {
  return ENEMY_DEFS[id] ?? ENEMY_DEFS.ink_spirit;
}

/**
 * Night duration curve: Night 1 is 45s, scaling up toward 60s in late nights.
 */
export function getNightDurationSec(night: number): number {
  if (night <= 1) return NIGHT_1_DURATION_SEC;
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
