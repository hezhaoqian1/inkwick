import {
  DUAL_SECT_SHOP_CONFIG,
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  isWickAllowedForWalker,
  SECTS,
  WALKERS_BY_ID,
  WICKS,
  WICKS_BY_ID,
  type StatModifierSet,
} from '../../data';
import {
  CardEngine,
  collectHandEvalOptions,
  countTwinWicks,
  createInitialDeck,
  DEFAULT_DRAW_INTERVAL,
  DEFAULT_OPENING_DRAW_COUNT,
  evaluateHand,
  evaluateInkSealBurn,
  MAX_COMBAT_EVENT_CASCADE_DEPTH,
  MAX_SPELL_AOE_RADIUS_MULT,
  scoreHand,
  type HandBaseStats,
} from '../cards';
import {
  FIXED_DT,
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  MAX_NIGHTS,
  MAX_WICK_SLOTS,
  type BossId,
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type EnemyAffix,
  type EnemyId,
  type GamePhase,
  type HandType,
  type InputFrame,
  type ManualLevelMap,
  type PlayerStats,
  type Rng,
  type ScoreBreakdown,
  type SimEvent,
  type Vec2,
  type WalkerId,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../contracts';
import { SeededRng, SimEventBus } from '../core';
import { settleNightEndEconomy, type ShopPlayerSnapshot } from '../shop';
import { SpatialHash } from './spatialHash';
import {
  findSafePointClearOfObstacles,
  getArenaMapConfig,
  getTerrainMoveSpeedMult,
  hitsBlockingObstacle,
  isFlyingEnemyKind,
  resolveCircleObstacleCollision,
  segmentIntersectsBlockingObstacle,
} from './arenaMaps';
import {
  accumulateFormationWalk,
  computeFormationCentroid,
  computeFormationDetonateDamageMult,
  consumeFormationNodesOnDetonate,
  countEnemiesInFormation,
  createFormationState,
  DEFAULT_FORMATION_CONFIG,
  isEnemyHitByFormation,
  mixFormationStateHash,
  resetFormationState,
  shouldHandDetonateFormation,
  tickFormationNodes,
  tryPlaceFormationNode,
  type FormationNode,
  type FormationState,
} from './formation';
import {
  ABACUS_BEAD_BOUNCE_RANGE_PX,
  ABACUS_BEAD_BOUNCES_BY_TIER,
  BRONZE_BELL_RADIUS_BY_TIER,
  computeMitigatedDamage,
  createBasePlayerStats,
  createStarterWeapons,
  DASH_DURATION_SEC,
  DASH_INVULN_SEC,
  DASH_MAX_CHARGES,
  DASH_RECHARGE_SEC,
  DASH_SPEED,
  DODGE_CAP,
  ENEMY_HP_NIGHT_BASE,
  getEnemyDamageScale,
  getEnemyDef,
  getEnemyHpScale,
  getEnemySpeedScale,
  getNightDurationSec,
  getWeaponDef,
  HURT_FLASH_SEC,
  HURT_INVULN_SEC,
  INCENSE_DURATION_SEC,
  INCENSE_RADIUS_BY_TIER,
  INCENSE_SLOW_FACTOR,
  INCENSE_TICK_INTERVAL_SEC,
  INK_BOLT_PIERCE_BY_TIER,
  LANTERN_FLAME_AOE_BY_TIER,
  MAX_EFFECTIVE_DRAW_SPEED,
  PAPER_UMBRELLA_SPEC_BY_TIER,
  PLAYER_RADIUS,
  SLASH_EFFECT_DURATION_SEC,
  TALISMAN_DART_COUNT_BY_TIER,
} from './stats';
import {
  type ArenaConfig,
  type BossAttackKind,
  type BossStateSnapshot,
  type BossTelemetryLine,
  type CardStateSnapshot,
  type CombatRunModifiers,
  type CombatSimOptions,
  type CombatSnapshot,
  type EnemyAiState,
  type EnemyEntity,
  type FormationDetonationEffect,
  type HazardEntity,
  type InkDropEntity,
  type InkWellspringState,
  type MidgameDualLanternKind,
  type MidgameDualLanternNodeState,
  type MidgameDualLanternSnapshot,
  type Night1LanternState,
  type OrbitalEntity,
  type PlayerState,
  type ProjectileEntity,
  type ShockwaveEffect,
  type ShockwaveKind,
  type SlashEffect,
  type SpawnEnemyOptions,
  type SpellVisualEffect,
} from './types';
import {
  getNightWaveSpec,
  isBossNightNumber,
  MAX_ACTIVE_ENEMIES,
  pickWaveSpawnBatch,
  type WaveSpawnModifiers,
} from './waves';
import {
  buildBossSnapshotInto,
  createEmptyBossRuntime,
  createEmptyBossSnapshotCache,
  createPaperJudgeEntity,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_KNOCKBACK_RESIST,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_SPAWN_TICK,
  PAPER_JUDGE_VICTORY_BUFFER_SEC,
  resetBossRuntime,
  resolveBossIncomingDamage,
  stepPaperJudgeBoss,
  type BossRuntimeState,
  type MutableBossStateSnapshot,
} from './bosses';

const TWO_PI = Math.PI * 2;
const TIMER_EPS = 1e-6;
const KNOCKBACK_DECAY = Math.exp(-12 * FIXED_DT);
const DROP_POP_FRICTION = Math.exp(-7 * FIXED_DT);
const MIN_SPAWN_DIST_PX = 330;
const IDEAL_SPAWN_MIN_PX = 420;
const IDEAL_SPAWN_MAX_PX = 620;
const RECENT_DASH_WINDOW_TICKS = 180; // 3.0s @ 60Hz

/** Pure zero-side-effect preview RNG matching CardEngine.preview (no RNG consumption, no glaze shatter). */
const PREVIEW_FALLBACK_RNG: Rng = {
  next: () => 0.999999,
  nextInt: (min: number) => Math.ceil(min),
  nextFloat: (min: number) => min,
  chance: () => false,
  pick: <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('PREVIEW_FALLBACK_RNG.pick: empty array');
    }
    return items[0]!;
  },
  shuffle: <T>(items: T[]): T[] => items,
  getState: () => 0,
  setState: () => {},
};
const BURN_TICK_INTERVAL_SEC = 0.25;
const SPELL_SCORE_DAMAGE_SCALE = 0.55;
const SPELL_CRIT_MULT = 1.75;
const EMPTY_BOSS_AIM_LINES: readonly BossTelemetryLine[] = [];
const EMBER_KEYSTONE_DETONATE_MAX_TIME_SEC = 3.0;
const EMBER_KEYSTONE_DETONATE_RATIO = 0.65;
const EMBER_KEYSTONE_DEATH_RADIUS_BASE = 115;
const EMBER_KEYSTONE_DEATH_DMG_MIN = 24;
const EMBER_KEYSTONE_DEATH_DMG_MAX = 220;
const FROST_KEYSTONE_SHATTER_RADIUS_BASE = 125;
const FROST_KEYSTONE_SHATTER_DMG_RATIO = 0.45;
const FROST_KEYSTONE_SHATTER_FREEZE_SEC = 1.1;
const THUNDER_KEYSTONE_BOUNCE_DECAY = 0.78;
const SHADOW_KEYSTONE_OVERCRIT_RATIO = 1.5;
const SHADOW_KEYSTONE_OVERCRIT_MAX_OVERFLOW = 1.0;
const MAX_KEYSTONE_SECONDARY_VFX = 8;
const MAX_ACTIVE_HAZARDS = 12;
const MAX_ACTIVE_PROJECTILES = 300;
const ORBITAL_HIT_COOLDOWN_SEC = 0.35;
const INK_SEAL_PULSE_RADIUS_PX = 180;
const INK_SEAL_PULSE_KNOCKBACK = 95;
const INK_SEAL_PULSE_DURATION_SEC = 0.36;

/** Shadow Umbrella frontal shield half-angle: 130° cone => ±65° = 1.134464 rad */
export const SHADOW_UMBRELLA_SHIELD_HALF_RAD = (65 * Math.PI) / 180;
const SHADOW_UMBRELLA_TURN_RATE = 2.6; // rad/s so player can dash behind it
const SHADOW_UMBRELLA_SHIELD_DAMAGE_MULT = 0.3;

const LANTERN_GHOST_FUSE_TRIGGER_DIST = 95;
export const LANTERN_GHOST_FUSE_SEC = 0.75;
const LANTERN_GHOST_BLAST_RADIUS = 108;

export const PAPER_KITE_TELEGRAPH_SEC = 0.45;
export const PAPER_KITE_ELITE_MIN_NIGHT = 4;
export const PAPER_KITE_ELITE_SPREAD_RAD = 0.24;

const CROW_TELEGRAPH_RANGE = 290;
const CROW_TELEGRAPH_SEC = 0.35;
const CROW_CHARGE_SEC = 0.85;
const CROW_CHARGE_SPEED_MULT = 2.15;
const CROW_COOLDOWN_SEC = 1.1;

const INK_FROG_TRIGGER_RANGE = 275;
export const INK_FROG_TELEGRAPH_SEC = 0.62;
export const INK_FROG_LEAP_SEC = 0.28;
const INK_FROG_LEAP_SPEED_MULT = 3.25;
const INK_FROG_COOLDOWN_SEC = 0.78;

export const FOLDING_FAN_TELEGRAPH_SEC = 0.7;
const FOLDING_FAN_COOLDOWN_SEC = 3.2;
export const FOLDING_FAN_SPREAD_RAD = 0.28;
export const FOLDING_FAN_ELITE_SPREAD_RAD = 0.22;
export const FOLDING_FAN_ELITE_MIN_NIGHT = 4;

const INKSTONE_SLAM_TRIGGER_RANGE = 190;
export const INKSTONE_SLAM_TELEGRAPH_SEC = 0.85;
const INKSTONE_SLAM_RADIUS = 135;
const INKSTONE_SLAM_COOLDOWN_SEC = 4.0;

const WATCHMAN_GONG_COOLDOWN_SEC = 3.5;
export const WATCHMAN_GONG_TELEGRAPH_SEC = 0.35;
const WATCHMAN_GONG_RADIUS = 240;
const WATCHMAN_HASTE_DURATION_SEC = 2.6;
const WATCHMAN_HASTE_SPEED_MULT = 1.45;

const REFLECTING_HIT_THRESHOLD = 3;
const REFLECTING_COOLDOWN_SEC = 1.5;

// --- Midgame Tactical Counterplay (N8+): Reflecting Silence + Lantern Ghost Friendly-Fire Blast ---
export const MIDGAME_COUNTERPLAY_MIN_NIGHT = 8;
export const REFLECT_SILENCE_DURATION_SEC = 3.5;
export const LANTERN_GHOST_COUNTER_BLAST_RADIUS = 135;
export const LANTERN_GHOST_COUNTER_BLAST_HP_FRAC = 0.72;
export const LANTERN_GHOST_COUNTER_BLAST_KNOCKBACK = 240;
export const LANTERN_GHOST_COUNTER_BLAST_BURN_SEC = 1.8;
export const LANTERN_GHOST_FUSE_KNOCKBACK_MULT = 1.35;

// --- M2b Night 14 Multi-Phase Arena-Hazard Boss: Thousand Lantern Pavilion (千灯阁) ---

export const THOUSAND_LANTERNS_ID = 'thousand_lantern_pavilion' as const;
export const THOUSAND_LANTERNS_NAME_ZH = '千灯阁';
export const THOUSAND_LANTERNS_NIGHT = 14;
export const THOUSAND_LANTERNS_MAX_HP = 80000;
export const THOUSAND_LANTERNS_MAX_PHASES = 2;
export const THOUSAND_LANTERNS_RADIUS = 64;
export const THOUSAND_LANTERNS_KNOCKBACK_RESIST = 0.98;
export const THOUSAND_LANTERNS_BASE_SPEED = 86;
export const THOUSAND_LANTERNS_CONTACT_DAMAGE = 28;
export const THOUSAND_LANTERNS_PHASE2_HP_FRAC = 0.5;
export const THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC = 0.35;
export const THOUSAND_LANTERNS_PHASE_TRANSITION_SEC = 1.25;
export const THOUSAND_LANTERNS_PHASE_PUSH_RADIUS = 265;
export const THOUSAND_LANTERNS_SPAWN_TICK = 30;
export const THOUSAND_LANTERNS_SPAWN_X_OFFSET = 280;
export const THOUSAND_LANTERNS_SPAWN_Y = 560;
export const THOUSAND_LANTERNS_KILL_INK_DROPS = 120;
export const THOUSAND_LANTERNS_VICTORY_BUFFER_SEC = 1.5;
export const THOUSAND_LANTERNS_MAX_ESCORT_MINIONS = 18;
export const THOUSAND_LANTERNS_CINDER_ZONE_RADIUS = 125;
export const THOUSAND_LANTERNS_EXPOSE_DURATION_SEC = 0.9;
export const THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT = 1.2;
const LANTERN_SUMMON_MIN_PLAYER_DIST_PX = 72;

const LANTERN_P1_PATTERNS: readonly BossAttackKind[] = [
  'lantern_crossbeams',
  'lantern_cinder_zones',
  'summon_minions',
] as const;

const LANTERN_P2_PATTERNS: readonly BossAttackKind[] = [
  'lantern_crossbeams',
  'lantern_cinder_zones',
  'lantern_ring_salvo',
  'summon_minions',
] as const;

const LANTERN_P2_HIGH_LAMP_PATTERNS: readonly BossAttackKind[] = [
  'lantern_crossbeams',
  'lantern_cinder_zones',
  'lantern_carousel_sweep',
  'lantern_ring_salvo',
  'summon_minions',
] as const;

export const THOUSAND_LANTERNS_CAROUSEL_TELEGRAPH_SEC = 1.0;
export const THOUSAND_LANTERNS_CAROUSEL_WAVES = 3;
export const THOUSAND_LANTERNS_CAROUSEL_WAVE_INTERVAL_SEC = 0.28;
export const THOUSAND_LANTERNS_CAROUSEL_ANGLE_STEP_RAD = 0.314;
export const THOUSAND_LANTERNS_CAROUSEL_LINE_LEN = 620;
export const THOUSAND_LANTERNS_CAROUSEL_BULLET_SPEED = 320;
export const THOUSAND_LANTERNS_CAROUSEL_BULLET_DMG = 21;
export const THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC = 0.95;

const LANTERN_INITIAL_DELAY_SEC = 1.0;
const LANTERN_POST_TRANSITION_DELAY_SEC = 0.65;
const LANTERN_IDLE_COOLDOWN_P1_SEC = 1.45;
const LANTERN_IDLE_COOLDOWN_P2_SEC = 1.15;

const LANTERN_PILLAR_COUNT = 4;
const LANTERN_PILLAR_INITIAL_ANGLE = Math.PI * 0.25;
const LANTERN_PILLAR_ORBIT_SPEED_P1 = 0.18;
const LANTERN_PILLAR_ORBIT_SPEED_P2 = 0.34;

const LANTERN_CROSSBEAM_TELEGRAPH_P1_SEC = 1.05;
const LANTERN_CROSSBEAM_TELEGRAPH_P2_SEC = 0.95;
const LANTERN_CROSSBEAM_WAVE2_DELAY_SEC = 0.42;
const LANTERN_CROSSBEAM_WAVE2_SPREAD_RAD = 0.28;
const LANTERN_CROSSBEAM_LINE_LEN = 1120;
const LANTERN_CROSSBEAM_STREAK_COUNT = 3;
const LANTERN_CROSSBEAM_SPEED_P1 = 440;
const LANTERN_CROSSBEAM_SPEED_P2 = 490;
const LANTERN_CROSSBEAM_SPEED_STEP = 55;
const LANTERN_CROSSBEAM_DMG_P1 = 22;
const LANTERN_CROSSBEAM_DMG_P2 = 24;

const LANTERN_CINDER_TELEGRAPH_P1_SEC = 1.15;
const LANTERN_CINDER_TELEGRAPH_P2_SEC = 1.05;
const LANTERN_CINDER_RESIDUAL_SEC = 0.35;
const LANTERN_CINDER_DMG_P1 = 26;
const LANTERN_CINDER_DMG_P2 = 32;
const LANTERN_CINDER_P1_FLANK_DIST = 230;
const LANTERN_CINDER_P2_PETAL_DIST = 295;

const LANTERN_SUMMON_TELEGRAPH_P1_SEC = 0.75;
const LANTERN_SUMMON_TELEGRAPH_P2_SEC = 0.65;
const LANTERN_SUMMON_SEAL_RADIUS = 104;
const LANTERN_SUMMON_ROSTER: readonly EnemyId[] = [
  'lantern_ghost',
  'paper_kite',
  'lantern_ghost',
] as const;

const LANTERN_RING_TELEGRAPH_SEC = 0.8;
const LANTERN_RING_BULLET_COUNT = 10;
const LANTERN_RING_BULLET_SPEED = 255;
const LANTERN_RING_BULLET_DMG = 22;
const LANTERN_RING_WAVE2_DELAY_SEC = 0.34;

// --- M2c Night 20 Three-Phase Endgame Boss: Ink Sea Lord (墨海之主) ---

export const INK_SEA_LORD_ID = 'ink_sea_lord' as const;
export const INK_SEA_LORD_NAME_ZH = '墨海之主';
export const INK_SEA_LORD_NIGHT = 20;
export const INK_SEA_LORD_MAX_HP = 600_000;
export const INK_SEA_LORD_MAX_PHASES = 3;
export const INK_SEA_LORD_PHASE2_HP_FRAC = 2 / 3;
export const INK_SEA_LORD_PHASE3_HP_FRAC = 1 / 3;
export const INK_SEA_LORD_SINGLE_HIT_CAP_FRAC = 0.35;
export const INK_SEA_LORD_RADIUS = 72;
export const INK_SEA_LORD_KNOCKBACK_RESIST = 0.99;
export const INK_SEA_LORD_BASE_SPEED = 92;
export const INK_SEA_LORD_PHASE2_SPEED = 100;
export const INK_SEA_LORD_PHASE3_SPEED = 108;
export const INK_SEA_LORD_CONTACT_DAMAGE = 34;
export const INK_SEA_LORD_SPAWN_X_OFFSET = 285;
export const INK_SEA_LORD_SPAWN_Y = 560;
export const INK_SEA_LORD_PHASE_TRANSITION_SEC = 1.35;
export const INK_SEA_LORD_PHASE_PUSH_RADIUS = 285;
export const INK_SEA_LORD_SPAWN_TICK = 30;
export const INK_SEA_LORD_KILL_INK_DROPS = 200;
export const INK_SEA_LORD_VICTORY_BUFFER_SEC = 1.5;
export const INK_SEA_LORD_MAX_ESCORT_MINIONS = 16;
export const INK_SEA_LORD_TIDE_ZONE_RADIUS = 130;
export const INK_SEA_LORD_INSET_P1 = 90;
export const INK_SEA_LORD_INSET_P2 = 185;
export const INK_SEA_LORD_INSET_P3 = 270;
export const INK_SEA_LORD_EROSION_INTERVAL_SEC = 0.65;
export const INK_SEA_OVERTIME_COLLAPSE_SPEED_PX_SEC = 34;
export const INK_SEA_OVERTIME_EROSION_INTERVAL_SEC = 0.5;
export const INK_SEA_OVERTIME_BASE_HP_FRAC = 0.1;
export const INK_SEA_OVERTIME_RAMP_HP_FRAC_PER_SEC = 0.015;
export const INK_SEA_LORD_EXPOSE_DURATION_SEC = 1.0;
export const INK_SEA_LORD_EXPOSE_DAMAGE_MULT = 1.2;
export const INK_SEA_LORD_TRANSITION_RESCUE_SPEED = 110;
const INK_SUMMON_MIN_PLAYER_DIST_PX = 72;

const INK_SEA_P1_PATTERNS: readonly BossAttackKind[] = [
  'abyss_tendril_cross',
  'ink_tide_surge',
  'summon_minions',
] as const;

const INK_SEA_P2_PATTERNS: readonly BossAttackKind[] = [
  'abyss_tendril_cross',
  'ink_tide_surge',
  'ink_vortex_barrage',
  'summon_minions',
] as const;

const INK_SEA_P3_PATTERNS: readonly BossAttackKind[] = [
  'ink_tide_surge',
  'ink_vortex_barrage',
  'abyss_tendril_cross',
  'summon_minions',
] as const;

const INK_SEA_P3_HIGH_LAMP_PATTERNS: readonly BossAttackKind[] = [
  'ink_tide_surge',
  'ink_seal_collapse',
  'ink_vortex_barrage',
  'abyss_tendril_cross',
  'summon_minions',
] as const;

export const INK_SEAL_COLLAPSE_TELEGRAPH_SEC = 1.05;
export const INK_SEAL_COLLAPSE_BOUNDARY_R = 148;
export const INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX = 8;
export const INK_SEAL_COLLAPSE_DAMAGE = 30;
export const INK_SEAL_COLLAPSE_ORB_SPEED = 195;
export const INK_SEAL_COLLAPSE_ORB_RADIUS = 12;
export const INK_SEAL_COLLAPSE_ORB_DAMAGE = 22;
export const INK_SEAL_COLLAPSE_ORB_LIFETIME_SEC = 3.8;
export const INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC = 1.05;
export const INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT = 1.25;
const INK_SEAL_COLLAPSE_RESIDUAL_SEC = 0.32;
const INK_SEAL_COLLAPSE_CORNER_OFFSET_PX = 36;

const INK_SEA_INITIAL_DELAY_SEC = 0.95;
const INK_SEA_POST_TRANSITION_DELAY_SEC = 0.6;
const INK_SEA_IDLE_COOLDOWN_P1_SEC = 1.4;
const INK_SEA_IDLE_COOLDOWN_P2_SEC = 1.2;
const INK_SEA_IDLE_COOLDOWN_P3_SEC = 1.0;

const INK_SEA_ADVANCE_SPEED_PX_SEC = 75;
const INK_SEA_EROSION_DMG_P1 = 18;
const INK_SEA_EROSION_DMG_P2 = 22;
const INK_SEA_EROSION_DMG_P3 = 26;
const INK_SEA_INWARD_PUSH_SPEED = 42;

const INK_CROSS_TELEGRAPH_P1_SEC = 1.0;
const INK_CROSS_TELEGRAPH_P2_SEC = 0.95;
const INK_CROSS_TELEGRAPH_P3_SEC = 0.9;
const INK_CROSS_TRACK_LOCK_PROGRESS = 0.55;
const INK_CROSS_LINE_LEN = 1140;
const INK_CROSS_WAVE2_DELAY_SEC = 0.42;
const INK_CROSS_WAVE2_SPREAD_RAD = 0.24;
const INK_CROSS_STREAK_COUNT = 2;
const INK_CROSS_SPEED_P1 = 440;
const INK_CROSS_SPEED_P2 = 475;
const INK_CROSS_SPEED_P3 = 505;
const INK_CROSS_SPEED_STEP = 52;
const INK_CROSS_DMG_P1 = 22;
const INK_CROSS_DMG_P2 = 25;
const INK_CROSS_DMG_P3 = 28;

const INK_SURGE_TELEGRAPH_P1_SEC = 1.1;
const INK_SURGE_TELEGRAPH_P2_SEC = 1.05;
const INK_SURGE_TELEGRAPH_P3_SEC = 1.0;
const INK_SURGE_RESIDUAL_SEC = 0.38;
const INK_SURGE_DMG_P1 = 26;
const INK_SURGE_DMG_P2 = 30;
const INK_SURGE_DMG_P3 = 34;
const INK_SURGE_P1_FLANK_DIST = 235;
const INK_SURGE_P2_TRI_DIST = 255;
const INK_SURGE_P3_RING_DIST = 265;

const INK_VORTEX_TELEGRAPH_P2_SEC = 0.78;
const INK_VORTEX_TELEGRAPH_P3_SEC = 0.72;
const INK_VORTEX_BULLET_COUNT = 12;
const INK_VORTEX_SPEED_P2 = 250;
const INK_VORTEX_SPEED_P3 = 268;
const INK_VORTEX_DMG_P2 = 22;
const INK_VORTEX_DMG_P3 = 25;
const INK_VORTEX_WAVE_DELAY_P2_SEC = 0.34;
const INK_VORTEX_WAVE_DELAY_P3_SEC = 0.3;

const INK_SUMMON_TELEGRAPH_P1_SEC = 0.72;
const INK_SUMMON_TELEGRAPH_P2_SEC = 0.66;
const INK_SUMMON_TELEGRAPH_P3_SEC = 0.6;
const INK_SUMMON_SEAL_RADIUS = 112;
const INK_SUMMON_ROSTER: readonly EnemyId[] = [
  'shadow_umbrella',
  'lantern_ghost',
  'night_watchman',
] as const;

export const NIGHT1_LANTERN_SPAWN_TIMES_SEC: readonly number[] = [11.0, 27.0] as const;
export const NIGHT1_LANTERN_DURATION_SEC = 12.0;
export const NIGHT1_LANTERN_RADIUS_PX = 104;
export const NIGHT1_LANTERN_CAST_RANGE_PX = 185;
export const NIGHT1_LANTERN_CHARGE_SEC = 1.1;
export const NIGHT1_LANTERN_CHARGE_DECAY_RATE = 0.45;
export const NIGHT1_LANTERN_BURST_RADIUS_PX = 240;
export const NIGHT1_LANTERN_BURST_DAMAGE = 52;
export const NIGHT1_LANTERN_BURST_KNOCKBACK = 240;
export const NIGHT1_LANTERN_BONUS_INK_DROPS = 6;

interface MutableNight1Lantern {
  index: number;
  x: number;
  y: number;
  radius: number;
  timeRemaining: number;
  maxDuration: number;
  chargeSec: number;
  chargeRequired: number;
  playerInside: boolean;
}

export const INK_WELLSPRING_NIGHTS: readonly number[] = [5, 9, 12, 16, 18] as const;
export const INK_WELLSPRING_SPAWN_TIME_SEC = 18.0;
export const INK_WELLSPRING_DURATION_SEC = 14.0;
export const INK_WELLSPRING_RADIUS_PX = 110;
export const INK_WELLSPRING_CAST_RANGE_PX = 195;
export const INK_WELLSPRING_CHARGE_SEC = 1.3;
export const INK_WELLSPRING_CHARGE_DECAY_RATE = 0.45;
export const INK_WELLSPRING_BURST_RADIUS_PX = 260;
export const INK_WELLSPRING_BURST_KNOCKBACK = 250;
export const INK_WELLSPRING_MIN_DIST_PX = 210;
export const INK_WELLSPRING_MAX_DIST_PX = 350;
export const INK_WELLSPRING_WALL_MARGIN_PX = 150;
export const INK_WELLSPRING_SOUTH_WALL_MARGIN_PX = 220;
const INK_WELLSPRING_VIEWPORT_HALF_Y_PX = 220;

export function isInkWellspringNight(night: number): boolean {
  for (let i = 0; i < INK_WELLSPRING_NIGHTS.length; i++) {
    if (INK_WELLSPRING_NIGHTS[i] === night) return true;
  }
  return false;
}

export function getInkWellspringBurstDamage(night: number): number {
  return Math.round(52 * getEnemyHpScale(night));
}

export function getInkWellspringBonusInkDrops(night: number): number {
  return 10 + Math.floor(night / 3) * 2;
}

// --- Stage 2 Plan A: Midgame Mutually-Exclusive Dual Talisman Lanterns (N8 / N10 / N11 / N13) ---
export const MIDGAME_DUAL_LANTERN_NIGHTS: readonly number[] = [8, 10, 11, 13];
export const MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC = 23.0;
export const MIDGAME_DUAL_LANTERN_DURATION_SEC = 16.0;
export const MIDGAME_DUAL_LANTERN_RADIUS_PX = 96;
export const MIDGAME_DUAL_LANTERN_CAST_RANGE_PX = 180;
export const MIDGAME_BREAKER_CHARGE_SEC = 1.0;
export const MIDGAME_CLEARER_CHARGE_SEC = 0.9;
export const MIDGAME_DUAL_LANTERN_DECAY_RATE = 0.45;
export const MIDGAME_BREAKER_RADIUS_PX = 300;
export const MIDGAME_BREAKER_DURATION_SEC = 6.0;
export const MIDGAME_BREAKER_VULN_MULT = 1.25;
export const MIDGAME_BREAKER_KNOCKBACK = 180;
export const MIDGAME_CLEARER_RADIUS_PX = 340;
export const MIDGAME_CLEARER_KNOCKBACK = 360;
export const MIDGAME_CLEARER_SLOW_SEC = 1.5;
export const MIDGAME_CLEARER_SLOW_MULT = 0.6;
export const MIDGAME_CLEARER_BUFF_SEC = 3.5;
export const MIDGAME_CLEARER_MOVE_MULT = 1.22;
export const MIDGAME_CLEARER_DRAW_MULT = 1.22;

const MIDGAME_DUAL_LANTERN_MIN_DIST_PX = 205;
const MIDGAME_DUAL_LANTERN_MAX_DIST_PX = 310;
const MIDGAME_DUAL_LANTERN_WALL_MARGIN_PX = 150;
const MIDGAME_DUAL_LANTERN_SOUTH_WALL_MARGIN_PX = 220;
const MIDGAME_DUAL_LANTERN_VIEWPORT_HALF_Y_PX = 210;
const MIDGAME_DUAL_LANTERN_MIN_PAIR_SEP_PX = 260;

export function isMidgameDualLanternNight(night: number): boolean {
  for (let i = 0; i < MIDGAME_DUAL_LANTERN_NIGHTS.length; i++) {
    if (MIDGAME_DUAL_LANTERN_NIGHTS[i] === night) return true;
  }
  return false;
}

export interface EnemyInkDropSoftParams {
  readonly softStart: number;
  readonly halfScale: number;
  readonly minWeight: number;
}

/**
 * Smooth soft-budget ink-drop attenuation parameters for Nights 3+ (BALANCE.md §17.4).
 * Nights 1-2 are 100% exempt (`keepWeight === 1`) to preserve early-night feel & replay hashes.
 */
export function getEnemyInkDropSoftParams(night: number): EnemyInkDropSoftParams {
  const step = Math.min(16, Math.max(0, night - 3));
  return {
    softStart: 102 + step * 1.5,
    halfScale: 38 + step * 0.2,
    minWeight: 0.03,
  };
}

/**
 * Per-drop keep weight in `[minWeight, 1]` for non-Boss enemy ink drops.
 * Integrates to `u(r) = softStart + halfScale * ln(1 + (r - softStart) / halfScale)`,
 * compressing N3-N19 raw mob ink drops into BALANCE.md §17.4 targets while staying
 * strictly monotonic with kill count.
 */
export function getEnemyInkDropKeepWeight(
  night: number,
  spawnedThisNight: number,
): number {
  if (night <= 2) return 1;
  const { softStart, halfScale, minWeight } = getEnemyInkDropSoftParams(night);
  if (spawnedThisNight <= softStart) return 1;
  const weight = Math.exp(-(spawnedThisNight - softStart) / halfScale);
  return weight > minWeight ? weight : minWeight;
}

interface MutableInkWellspring {
  x: number;
  y: number;
  radius: number;
  timeRemaining: number;
  maxDuration: number;
  chargeSec: number;
  chargeRequired: number;
  playerInside: boolean;
  bonusInkDrops: number;
}

interface MutableMidgameDualLanternNode {
  kind: MidgameDualLanternKind;
  x: number;
  y: number;
  radius: number;
  timeRemaining: number;
  maxDuration: number;
  chargeSec: number;
  chargeRequired: number;
  playerInside: boolean;
}

interface MutableBossLanternPillar {
  x: number;
  y: number;
  lit: boolean;
  chargeProgress: number;
}

interface MutableBossTelemetryZone {
  x: number;
  y: number;
  radius: number;
  progress: number;
  active: boolean;
}

interface DamageEnemyOpts {
  readonly crit: boolean;
  readonly element?: ElementType;
  readonly isSpell: boolean;
  readonly directional: boolean;
  readonly fromX: number;
  readonly fromY: number;
  readonly knockback: number;
  readonly fromProjectile?: boolean;
  readonly isReflectedProjectile?: boolean;
  readonly suppressReflecting?: boolean;
}

interface PendingSplitSpawn {
  readonly kind: EnemyId;
  readonly x: number;
  readonly y: number;
  readonly count: number;
  readonly parentMaxHp: number;
  readonly hpFrac: number;
  readonly radius: number;
  readonly speedMult: number;
  readonly contactDmgMult: number;
  readonly scatterSpeed: number;
}

interface EmberDetonateMark {
  radius: number;
  damage: number;
}

interface PendingEmberDetonation {
  readonly sourceId: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damage: number;
}

interface PendingFrostShatter {
  readonly sourceId: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly damage: number;
}

interface PendingLanternCounterBlast {
  readonly sourceId: number;
  readonly x: number;
  readonly y: number;
  readonly damage: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function tickDownTimer(value: number, dt: number): number {
  const next = value - dt;
  return next <= TIMER_EPS ? 0 : next;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= TWO_PI;
  while (a < -Math.PI) a += TWO_PI;
  return a;
}

function fnvMixInt32(hash: number, value: number): number {
  let h = hash;
  const v = value | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 24) & 0xff;
  h = Math.imul(h, 0x01000193);
  return h;
}

function fnvMixString(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  return h;
}

function fnvMixCard(hash: number, card: Card): number {
  let h = fnvMixString(hash, card.id);
  h = fnvMixString(h, card.element);
  h = fnvMixInt32(h, card.rank);
  h = fnvMixString(h, card.seal);
  return h;
}

const isLiveEnemy = (e: EnemyEntity): boolean => e.hp > 0;
const compareEnemyById = (a: EnemyEntity, b: EnemyEntity): number => a.id - b.id;

function clampCritChance(v: number): number {
  return Number.isFinite(v) ? clamp(v, 0, 1) : 0;
}

function resolveSpellCritParams(
  rawCritChance: number,
  overcritKeystone: boolean,
): { readonly effectiveCritChance: number; readonly critMult: number } {
  if (!Number.isFinite(rawCritChance)) {
    return { effectiveCritChance: 0, critMult: SPELL_CRIT_MULT };
  }
  const effectiveCritChance = clamp(rawCritChance, 0, 1);
  if (!overcritKeystone || rawCritChance <= 1) {
    return { effectiveCritChance, critMult: SPELL_CRIT_MULT };
  }
  const overflow = Math.min(
    SHADOW_KEYSTONE_OVERCRIT_MAX_OVERFLOW,
    Math.max(0, rawCritChance - 1.0),
  );
  return {
    effectiveCritChance: 1,
    critMult: SPELL_CRIT_MULT + overflow * SHADOW_KEYSTONE_OVERCRIT_RATIO,
  };
}

function shouldEmitCappedKeystoneVfx(
  index: number,
  total: number,
  cap: number,
): boolean {
  if (total <= cap) return true;
  return (
    Math.floor(((index + 1) * cap) / total) > Math.floor((index * cap) / total)
  );
}

function clampDamagePct(v: number): number {
  return Number.isFinite(v) ? Math.max(0.1, v) : 1.0;
}

function clampAttackSpeed(v: number): number {
  return Number.isFinite(v) ? Math.max(0.1, v) : 1.0;
}

function clampMoveSpeed(v: number): number {
  return Number.isFinite(v) ? Math.max(40, v) : 240;
}

function clampPickupRange(v: number): number {
  return Number.isFinite(v) ? Math.max(16, v) : 95;
}

function phaseToCode(phase: GamePhase): number {
  switch (phase) {
    case 'combat':
      return 1;
    case 'shop':
      return 2;
    case 'victory':
      return 3;
    case 'defeat':
      return 4;
  }
}

function aiStateToCode(state: EnemyAiState): number {
  switch (state) {
    case 'chase':
      return 1;
    case 'telegraph':
      return 2;
    case 'charge':
      return 3;
    case 'fuse':
      return 4;
    case 'cooldown':
      return 5;
  }
}

function createDefaultManualLevels(
  overrides?: Partial<ManualLevelMap>,
): ManualLevelMap {
  return {
    high_card: 1,
    pair: 1,
    two_pair: 1,
    three_of_a_kind: 1,
    straight: 1,
    flush: 1,
    full_house: 1,
    four_of_a_kind: 1,
    straight_flush: 1,
    five_of_a_kind: 1,
    ...overrides,
  };
}

interface ResolvedCombatRunModifiers {
  readonly eliteSpawnRateDelta: number;
  readonly dualAffixEliteRate: number;
  readonly enemyMoveSpeedMult: number;
  readonly enemyProjectileSpeedMult: number;
  readonly enemyHpNightGrowthFactor: number;
  readonly eliteInkDropMult: number;
  readonly bossHpMult: number;
  readonly bossDamageMult: number;
  readonly bossAttackRateMult: number;
  readonly bossPhase3SpeedMult: number;
  readonly bossHighLampVariant: boolean;
  readonly allHandBaseMultBonus: number;
  readonly maxInterestOverride: number | undefined;
}

function resolveCombatRunModifiers(
  raw?: CombatRunModifiers,
): ResolvedCombatRunModifiers {
  const posMult = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 1;
  const nonNeg = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  const hpGrowth =
    typeof raw?.enemyHpNightGrowthFactor === 'number' &&
    Number.isFinite(raw.enemyHpNightGrowthFactor) &&
    raw.enemyHpNightGrowthFactor > 0
      ? raw.enemyHpNightGrowthFactor
      : ENEMY_HP_NIGHT_BASE;
  const maxInterestOverride =
    typeof raw?.maxInterestOverride === 'number' &&
    Number.isFinite(raw.maxInterestOverride) &&
    raw.maxInterestOverride >= 0
      ? Math.floor(raw.maxInterestOverride)
      : undefined;
  return {
    eliteSpawnRateDelta: nonNeg(raw?.eliteSpawnRateDelta),
    dualAffixEliteRate: clamp(nonNeg(raw?.dualAffixEliteRate), 0, 1),
    enemyMoveSpeedMult: posMult(raw?.enemyMoveSpeedMult),
    enemyProjectileSpeedMult: posMult(raw?.enemyProjectileSpeedMult),
    enemyHpNightGrowthFactor: hpGrowth,
    eliteInkDropMult: posMult(raw?.eliteInkDropMult),
    bossHpMult: posMult(raw?.bossHpMult),
    bossDamageMult: posMult(raw?.bossDamageMult),
    bossAttackRateMult: posMult(raw?.bossAttackRateMult),
    bossPhase3SpeedMult: posMult(raw?.bossPhase3SpeedMult),
    bossHighLampVariant: raw?.bossHighLampVariant === true,
    allHandBaseMultBonus: Math.floor(nonNeg(raw?.allHandBaseMultBonus)),
    maxInterestOverride,
  };
}

function buildEffectiveHandStatsTable(
  allHandBaseMultBonus: number,
): Readonly<Record<HandType, HandBaseStats>> {
  if (allHandBaseMultBonus <= 0) {
    return HAND_BASE_STATS;
  }
  const table: Partial<Record<HandType, HandBaseStats>> = {};
  for (let i = 0; i < HAND_TYPES_ASCENDING.length; i++) {
    const ht = HAND_TYPES_ASCENDING[i];
    const base = HAND_BASE_STATS[ht];
    table[ht] = {
      ...base,
      baseMult: base.baseMult + allHandBaseMultBonus,
    };
  }
  return table as Readonly<Record<HandType, HandBaseStats>>;
}

export class CombatSim {
  readonly events: SimEventBus;
  readonly rng: SeededRng;
  readonly arena: ArenaConfig;

  private tick = 0;
  private phase: GamePhase = 'combat';
  private night: number;
  private nightDurationSec: number;
  private nightTimeRemaining: number;
  private inkDrops = 0;
  private lastInterestEarned = 0;
  private killsThisNight = 0;
  private killsThisRun = 0;
  private castsThisNight = 0;
  private castsThisRun = 0;

  private nextEntityId = 1;
  private swingToggle: 1 | -1 = 1;
  private spawnTimer = 0.45;
  private spawnedVanguardMask = 0;
  private nightElapsedTicks = 0;
  private bossSpawnedThisNight = false;
  private bossKillClearTimer = 0;
  private readonly bossRuntime: BossRuntimeState = createEmptyBossRuntime();
  // Night 14 Thousand Lantern Pavilion (千灯阁) deterministic arena-hazard state (zero-GC reused pools)
  private lanternPillarAngle = LANTERN_PILLAR_INITIAL_ANGLE;
  private lanternPillarSpinDir: 1 | -1 = 1;
  private lanternPillarPairToggle = 0;
  private lanternCrossbeamTargetX = 0;
  private lanternCrossbeamTargetY = 0;
  private lanternCrossbeamWave2Timer = 0;
  private lanternCrossbeamWave2Offset = 0;
  private lanternRingWave2Timer = 0;
  private lanternRingWave2Angle = 0;
  private lanternCarouselWavesRemaining = 0;
  private lanternCarouselWaveTimer = 0;
  private lanternCarouselWaveIndex = 0;
  private lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
  private readonly lanternPillarPool: MutableBossLanternPillar[] = Array.from(
    { length: LANTERN_PILLAR_COUNT },
    () => ({ x: 0, y: 0, lit: false, chargeProgress: 0 }),
  );
  private readonly lanternPillars: MutableBossLanternPillar[] = [];
  private readonly lanternZonePool: MutableBossTelemetryZone[] = [];
  private readonly lanternZones: MutableBossTelemetryZone[] = [];
  private readonly lanternZoneTimers: number[] = [];
  private readonly lanternZoneTotals: number[] = [];
  // Night 20 Ink Sea Lord (墨海之主) deterministic encroaching-arena & 3-phase attack state (zero-GC reused pools)
  private inkSeaInset = 0;
  private inkSeaTargetInset = 0;
  private inkSeaTickAccum = 0;
  private inkSeaOvertimeSec = 0;
  private inkSeaEdgeToggle = 0;
  private inkCrossTargetX = 0;
  private inkCrossTargetY = 0;
  private inkCrossWave2Timer = 0;
  private inkCrossWave2Offset = 0;
  private inkVortexWavesRemaining = 0;
  private inkVortexWaveTimer = 0;
  private inkVortexWaveAngle = 0;
  private inkSealCollapseCounter = 0;
  private inkSealSafeMode: 'inner_safe' | 'outer_safe' | undefined = undefined;
  private inkSealResidualTimer = 0;
  private inkSealExposeBonusActive = false;
  private inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
  private readonly inkSeaZonePool: MutableBossTelemetryZone[] = [];
  private readonly inkSeaZones: MutableBossTelemetryZone[] = [];
  private readonly inkSeaZoneTimers: number[] = [];
  private readonly bossSnapshotCaches: readonly [
    MutableBossStateSnapshot,
    MutableBossStateSnapshot,
  ] = [createEmptyBossSnapshotCache(), createEmptyBossSnapshotCache()];
  private night1Lantern: MutableNight1Lantern | null = null;
  private readonly night1LanternSnapshotCache: MutableNight1Lantern & { litCount: number } = {
    index: 0,
    x: 0,
    y: 0,
    radius: NIGHT1_LANTERN_RADIUS_PX,
    timeRemaining: 0,
    maxDuration: NIGHT1_LANTERN_DURATION_SEC,
    chargeSec: 0,
    chargeRequired: NIGHT1_LANTERN_CHARGE_SEC,
    playerInside: false,
    litCount: 0,
  };
  private night1LanternSpawnMask = 0;
  private night1LanternsLit = 0;
  private inkWellspring: MutableInkWellspring | null = null;
  private readonly inkWellspringSnapshotCache: MutableInkWellspring & { litCount: number } = {
    x: 0,
    y: 0,
    radius: INK_WELLSPRING_RADIUS_PX,
    timeRemaining: 0,
    maxDuration: INK_WELLSPRING_DURATION_SEC,
    chargeSec: 0,
    chargeRequired: INK_WELLSPRING_CHARGE_SEC,
    playerInside: false,
    bonusInkDrops: 0,
    litCount: 0,
  };
  private inkWellspringSpawned = false;
  private inkWellspringsLit = 0;
  private readonly dualLanternNodes: MutableMidgameDualLanternNode[] = [];
  private dualLanternSpawned = false;
  private dualLanternLitKind: MidgameDualLanternKind | null = null;
  private clearerBuffTimer = 0;
  private dashedThisTick = false;
  private readonly dualLanternSnapshotNodesCache: [
    MutableMidgameDualLanternNode,
    MutableMidgameDualLanternNode,
  ] = [
    {
      kind: 'breaker',
      x: 0,
      y: 0,
      radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
      timeRemaining: 0,
      maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
      chargeSec: 0,
      chargeRequired: MIDGAME_BREAKER_CHARGE_SEC,
      playerInside: false,
    },
    {
      kind: 'clearer',
      x: 0,
      y: 0,
      radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
      timeRemaining: 0,
      maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
      chargeSec: 0,
      chargeRequired: MIDGAME_CLEARER_CHARGE_SEC,
      playerInside: false,
    },
  ];
  private readonly dualLanternEmptyActiveCache: readonly MidgameDualLanternNodeState[] = [];
  private readonly dualLanternSnapshotCache: {
    active: readonly MidgameDualLanternNodeState[];
    litKind: MidgameDualLanternKind | null;
    clearerBuffRemaining: number;
  } = {
    active: this.dualLanternEmptyActiveCache,
    litKind: null,
    clearerBuffRemaining: 0,
  };
  private enemyInkDropsSpawnedThisNight = 0;
  private enemyInkDropCarry = 0;
  private readonly inkSeaZoneTotals: number[] = [];
  private recentThunderChains = 0;
  private readonly dashHistoryTicks: number[] = [];

  private readonly initialSeed: string | number;
  private readonly initialNight: number;
  private readonly initialWalkerId: WalkerId;
  private readonly initialStatsOverrides?: Partial<PlayerStats>;
  private readonly initialWeapons?: readonly WeaponInstance[];
  private readonly initialWicks?: readonly WickState[];
  private readonly initialManualLevels?: Partial<ManualLevelMap>;
  private readonly initialDeck?: readonly Card[];
  private readonly initialNight1OpeningCardIds?: readonly string[];
  private readonly initialPauseAutoDraw: boolean;
  private autoDrawPaused = false;
  private readonly initialInk: number;
  private readonly initialExtraStatModifiers?: readonly StatModifierSet[];
  private readonly resolvedRunModifiers: ResolvedCombatRunModifiers;
  private readonly waveSpawnModifiers?: WaveSpawnModifiers;
  private readonly resolvedHandStatsTable: Readonly<Record<HandType, HandBaseStats>>;
  private readonly initialNightDurationOverride?: number;
  private readonly openingDrawCount: number;
  private readonly externalCardEngine: boolean;

  private player: PlayerState;
  private cardEngine: CardEnginePort;
  private wicks: WickState[];
  private manualLevels: ManualLevelMap;
  private masterDeck: Card[] = [];
  private deckModifiedByShop = false;
  private cachedDeck: Card[] = [];
  private deckCacheDirty = true;
  private cachedDeckDrawRef: readonly Card[] | null = null;
  private cachedDeckHandRef: readonly Card[] | null = null;
  private cachedDeckDiscardRef: readonly Card[] | null = null;
  private ownedItemIds: string[] = [];
  private extraStatModifiers?: StatModifierSet[];
  private totalAddCardCount = 0;
  private totalIncinerateCount = 0;
  private totalApplySealCount = 0;
  private dyeCountThisRun = 0;
  private tuneCountThisRun = 0;
  private duplicateCountThisRun = 0;
  private nextCardSeq = 1;
  private maxWeaponSlots: number;

  private readonly enemies: EnemyEntity[] = [];
  private readonly projectiles: ProjectileEntity[] = [];
  private readonly bossProjectileIds = new Set<number>();
  private updatingProjectiles = false;
  private pendingClearEnemyProjectiles = false;
  private readonly slashes: SlashEffect[] = [];
  private readonly shockwaves: ShockwaveEffect[] = [];
  private readonly orbitals: OrbitalEntity[] = [];
  private readonly orbitalHitMaps = new Map<number, Map<number, number>>();
  private readonly hazards: HazardEntity[] = [];
  private readonly spellEffects: SpellVisualEffect[] = [];
  private readonly drops: InkDropEntity[] = [];

  // Reused scratch buffers to keep hot loops zero-allocation
  private readonly enemyHash = new SpatialHash<EnemyEntity>(96);
  private readonly queryBuf: EnemyEntity[] = [];
  private readonly sortedLiveBuf: EnemyEntity[] = [];
  private readonly inkSealPulseBuf: EnemyEntity[] = [];
  private readonly sepBuf: EnemyEntity[] = [];
  private readonly splitScratch: PendingSplitSpawn[] = [];
  private readonly deferredFrostSplashFreezeBuf: EnemyEntity[] = [];
  private readonly emberDetonateMarks = new Map<number, EmberDetonateMark>();
  private readonly preCastBurnMarks = new Map<
    number,
    { readonly timer: number; readonly dps: number }
  >();
  private readonly emberDetonatedIds = new Set<number>();
  private readonly pendingEmberDetonations: PendingEmberDetonation[] = [];
  private readonly emberDetonateBuf: EnemyEntity[] = [];
  private readonly pendingLanternCounterBlasts: PendingLanternCounterBlast[] = [];
  private readonly lanternCounterBlastBuf: EnemyEntity[] = [];
  private readonly preCastFrozenIds = new Set<number>();
  private readonly frostShatteredIds = new Set<number>();
  private readonly pendingFrostShatters: PendingFrostShatter[] = [];
  private readonly frostShatterQueryBuf: EnemyEntity[] = [];
  private readonly deferredKeystoneFrostFreezeBuf: EnemyEntity[] = [];
  private activeSpellCastBossCapActive = false;
  private readonly activeSpellCastBossDamage = new Map<number, number>();
  private readonly chainVisitedIds = new Set<number>();
  private chainLastHitId = -1;
  /** Walker #7 「阵图师」 deterministic Ink Array runtime state (strictly idle for all 6 other walkers) */
  private readonly formationState: FormationState = createFormationState();
  private readonly formationNodesSnapshotCache: Array<{
    id: number;
    x: number;
    y: number;
    ttl: number;
    maxTtl: number;
  }> = [];
  private readonly formationDetonations: FormationDetonationEffect[] = [];
  private readonly formationHitBuf: EnemyEntity[] = [];
  private nextFormationDetonationId = 1;
  private readonly isLiveUnvisitedEnemy = (e: EnemyEntity): boolean =>
    e.hp > 0 && !this.chainVisitedIds.has(e.id);
  private readonly isLiveNotLastChainEnemy = (e: EnemyEntity): boolean =>
    e.hp > 0 && e.id !== this.chainLastHitId;
  private readonly reflectedProjBuf: Array<{
    x: number;
    y: number;
    damage: number;
  }> = [];
  private readonly bossStepCallbacks = {
    spawnEnemyBullet: (
      x: number,
      y: number,
      vx: number,
      vy: number,
      radius: number,
      damage: number,
      lifetime: number,
    ) => {
      const proj = this.spawnProjectile({
        owner: 'enemy',
        x,
        y,
        vx,
        vy,
        radius,
        damage: this.scaleBossDamage(damage),
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime,
        maxLifetime: lifetime,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      this.bossProjectileIds.add(proj.id);
    },
    spawnEscortMinion: (kind: EnemyId, x: number, y: number) => {
      this.spawnEnemy(kind, x, y, { elite: false });
    },
    getEscortMinionCount: () => {
      let count = 0;
      for (let i = 0; i < this.enemies.length; i++) {
        const en = this.enemies[i];
        if (!en.isBoss && en.hp > 0) count += 1;
      }
      return count;
    },
    pushShockwave: (
      kind: ShockwaveKind,
      x: number,
      y: number,
      radius: number,
      duration: number,
    ) => {
      this.pushShockwave(kind, x, y, radius, duration);
    },
    damagePlayer: (rawDamage: number) =>
      this.applyDamageToPlayer(this.scaleBossDamage(rawDamage)),
  };

  constructor(options: CombatSimOptions = {}, eventBus?: SimEventBus) {
    this.events = eventBus ?? new SimEventBus();
    this.initialSeed = options.seed ?? 'inkwick-m0';
    this.rng = new SeededRng(this.initialSeed);
    const baseArena = getArenaMapConfig(options.arenaMapId ?? options.arena?.id);
    this.arena = {
      ...(baseArena.id !== undefined ? { id: baseArena.id } : {}),
      width: options.arena?.width ?? baseArena.width,
      height: options.arena?.height ?? baseArena.height,
      wallInset: options.arena?.wallInset ?? baseArena.wallInset,
      ...(options.arena?.obstacles !== undefined
        ? { obstacles: options.arena.obstacles }
        : baseArena.obstacles
          ? { obstacles: baseArena.obstacles }
          : {}),
      ...(options.arena?.terrainZones !== undefined
        ? { terrainZones: options.arena.terrainZones }
        : baseArena.terrainZones
          ? { terrainZones: baseArena.terrainZones }
          : {}),
      ...(options.arena?.bridges !== undefined
        ? { bridges: options.arena.bridges }
        : baseArena.bridges
          ? { bridges: baseArena.bridges }
          : {}),
    };

    this.initialWalkerId = options.walkerId ?? 'lantern_bearer';
    this.initialStatsOverrides = options.startingStats
      ? { ...options.startingStats }
      : undefined;
    this.initialWeapons = options.startingWeapons
      ? options.startingWeapons.map((w) => ({ ...w }))
      : undefined;
    this.initialWicks = options.startingWicks
      ? options.startingWicks.map((w) => ({ ...w }))
      : undefined;
    this.initialManualLevels = options.startingManualLevels
      ? { ...options.startingManualLevels }
      : undefined;
    this.initialDeck = options.startingDeck
      ? options.startingDeck.map((c) => ({ ...c }))
      : undefined;
    this.initialNight1OpeningCardIds =
      options.night1OpeningCardIds && options.night1OpeningCardIds.length > 0
        ? options.night1OpeningCardIds.slice()
        : undefined;
    this.initialPauseAutoDraw = options.pauseAutoDrawInitially === true;
    this.autoDrawPaused = this.initialPauseAutoDraw;
    this.initialInk =
      typeof options.startingInk === 'number' &&
      Number.isFinite(options.startingInk) &&
      options.startingInk > 0
        ? Math.floor(options.startingInk)
        : 0;
    this.initialExtraStatModifiers =
      options.extraStatModifiers && options.extraStatModifiers.length > 0
        ? options.extraStatModifiers.map((m) => ({ ...m }))
        : undefined;
    this.resolvedRunModifiers = resolveCombatRunModifiers(options.runModifiers);
    this.waveSpawnModifiers =
      this.resolvedRunModifiers.eliteSpawnRateDelta > 0 ||
      this.resolvedRunModifiers.dualAffixEliteRate > 0
        ? {
            eliteSpawnRateDelta: this.resolvedRunModifiers.eliteSpawnRateDelta,
            dualAffixEliteRate: this.resolvedRunModifiers.dualAffixEliteRate,
          }
        : undefined;
    this.resolvedHandStatsTable = buildEffectiveHandStatsTable(
      this.resolvedRunModifiers.allHandBaseMultBonus,
    );
    this.initialNightDurationOverride = options.nightDurationSec;
    this.openingDrawCount = Math.max(
      0,
      Math.floor(options.openingDrawCount ?? DEFAULT_OPENING_DRAW_COUNT),
    );

    const rawNight = options.night ?? 1;
    this.initialNight = Math.max(
      1,
      Math.min(MAX_NIGHTS, Number.isFinite(rawNight) ? Math.floor(rawNight) : 1),
    );
    this.night = this.initialNight;
    this.nightDurationSec =
      this.initialNightDurationOverride ?? getNightDurationSec(this.initialNight);
    this.nightTimeRemaining = this.nightDurationSec;
    this.inkDrops = this.initialInk;

    this.wicks = this.createInitialWicks();
    this.manualLevels = createDefaultManualLevels(this.initialManualLevels);
    this.maxWeaponSlots = WALKERS_BY_ID[this.initialWalkerId]?.weaponSlots ?? 6;
    this.masterDeck = this.initialDeck
      ? this.initialDeck.map((c) => ({ ...c }))
      : createInitialDeck();
    this.extraStatModifiers = this.initialExtraStatModifiers
      ? this.initialExtraStatModifiers.map((m) => ({ ...m }))
      : undefined;
    this.player = this.createInitialPlayer();
    this.grantNightStartTemporaryWick();
    this.syncOrbitals();

    if (options.cardEngine) {
      this.externalCardEngine = true;
      this.cardEngine = options.cardEngine;
    } else {
      this.externalCardEngine = false;
      this.cardEngine = this.createDefaultCardEngine();
    }

    this.initCardsForNight(false);
    this.emitNightStarted();
  }

  private createDefaultCardEngine(): CardEngine {
    const engine = new CardEngine({
      deck: this.masterDeck,
      rng: this.rng,
      walkerId: this.player.walkerId,
      config: { drawInterval: DEFAULT_DRAW_INTERVAL },
      openingDrawCount: this.openingDrawCount,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: this.resolvedHandStatsTable,
      ...(this.initialNight1OpeningCardIds
        ? { night1TutorialOpeningCardIds: this.initialNight1OpeningCardIds }
        : {}),
    });
    engine.setEquippedWicks(this.wicks);
    return engine;
  }

  private getEffectiveEnemyHpScale(night: number): number {
    const factor = this.resolvedRunModifiers.enemyHpNightGrowthFactor;
    if (factor === ENEMY_HP_NIGHT_BASE) {
      return getEnemyHpScale(night);
    }
    return Math.pow(factor, Math.max(0, night - 1));
  }

  /** Global base-multiplier bonus applied to all 10 hand types (e.g. Daily 赤月焚纸 +1). */
  getAllHandBaseMultBonus(): number {
    return this.resolvedRunModifiers.allHandBaseMultBonus;
  }

  /** Optional night-end deposit interest cap override (e.g. Daily 惜墨守财 = 2). */
  getMaxInterestOverride(): number | undefined {
    return this.resolvedRunModifiers.maxInterestOverride;
  }

  /** Whether automatic timed card draws are currently paused (e.g., Night-1 onboarding hidden-hand window). */
  isAutoDrawPaused(): boolean {
    return this.autoDrawPaused;
  }

  /** Pause or resume timed automatic card draws without affecting opening hand or manual casts. */
  setAutoDrawPaused(paused: boolean): void {
    this.autoDrawPaused = paused;
  }

  /** Active run-level difficulty & anomaly modifiers. */
  getRunModifiers(): Readonly<CombatRunModifiers> {
    return {
      eliteSpawnRateDelta: this.resolvedRunModifiers.eliteSpawnRateDelta,
      dualAffixEliteRate: this.resolvedRunModifiers.dualAffixEliteRate,
      enemyMoveSpeedMult: this.resolvedRunModifiers.enemyMoveSpeedMult,
      enemyProjectileSpeedMult: this.resolvedRunModifiers.enemyProjectileSpeedMult,
      enemyHpNightGrowthFactor: this.resolvedRunModifiers.enemyHpNightGrowthFactor,
      eliteInkDropMult: this.resolvedRunModifiers.eliteInkDropMult,
      bossHpMult: this.resolvedRunModifiers.bossHpMult,
      bossDamageMult: this.resolvedRunModifiers.bossDamageMult,
      bossAttackRateMult: this.resolvedRunModifiers.bossAttackRateMult,
      bossPhase3SpeedMult: this.resolvedRunModifiers.bossPhase3SpeedMult,
      ...(this.resolvedRunModifiers.bossHighLampVariant
        ? { bossHighLampVariant: true }
        : {}),
      allHandBaseMultBonus: this.resolvedRunModifiers.allHandBaseMultBonus,
      ...(this.resolvedRunModifiers.maxInterestOverride !== undefined
        ? { maxInterestOverride: this.resolvedRunModifiers.maxInterestOverride }
        : {}),
    };
  }

  private scaleBossDamage(rawDamage: number): number {
    const mult = this.resolvedRunModifiers.bossDamageMult;
    return mult === 1 ? rawDamage : Math.max(1, Math.round(rawDamage * mult));
  }

  private createInitialWicks(): WickState[] {
    return this.initialWicks ? this.initialWicks.map((w) => ({ ...w })) : [];
  }

  private stripTemporaryWicks(): boolean {
    let hasTemp = false;
    for (let i = 0; i < this.wicks.length; i++) {
      if (this.wicks[i].temporary) {
        hasTemp = true;
        break;
      }
    }
    if (!hasTemp) return false;
    this.wicks = this.wicks.filter((w) => !w.temporary);
    if (this.cardEngine instanceof CardEngine) {
      this.cardEngine.setEquippedWicks(this.wicks);
    }
    return true;
  }

  private grantNightStartTemporaryWick(): void {
    if (!WALKERS_BY_ID[this.player.walkerId]?.nightStartRandomTempWick) {
      return;
    }
    if (this.wicks.length >= MAX_WICK_SLOTS || WICKS.length === 0) {
      return;
    }
    // Preserve an explicitly injected temporary wick (e.g. ReplayInitialSetup or unit test)
    for (let i = 0; i < this.wicks.length; i++) {
      if (this.wicks[i].temporary) {
        return;
      }
    }

    const twinCapReached =
      countTwinWicks(this.wicks, WICKS_BY_ID) >=
      DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks;

    let candidateCount = 0;
    for (let i = 0; i < WICKS.length; i++) {
      const candidate = WICKS[i];
      if (!isWickAllowedForWalker(candidate, this.player.walkerId)) continue;
      const isDual =
        candidate.secondarySect !== undefined &&
        candidate.secondarySect !== candidate.sect;
      if (twinCapReached && isDual) continue;
      let owned = false;
      for (let j = 0; j < this.wicks.length; j++) {
        if (this.wicks[j].id === candidate.id) {
          owned = true;
          break;
        }
      }
      if (!owned) candidateCount += 1;
    }

    if (candidateCount === 0) {
      return;
    }

    const pool =
      candidateCount === WICKS.length
        ? WICKS
        : WICKS.filter((w) => {
            if (!isWickAllowedForWalker(w, this.player.walkerId)) return false;
            const isDual =
              w.secondarySect !== undefined && w.secondarySect !== w.sect;
            if (twinCapReached && isDual) return false;
            return !this.wicks.some((eq) => eq.id === w.id);
          });
    const picked = this.rng.pick(pool);
    if (!picked) return;

    this.wicks.push({
      id: picked.id,
      sect: picked.sect,
      ...(picked.secondarySect && picked.secondarySect !== picked.sect
        ? { secondarySect: picked.secondarySect }
        : {}),
      stacks: 0,
      temporary: true,
    });
  }

  private createInitialPlayer(): PlayerState {
    const stats = createBasePlayerStats(this.initialStatsOverrides);
    const maxHp = Math.max(
      1,
      Math.round(Number.isFinite(stats.maxHp) ? stats.maxHp : 100),
    );
    const weapons: WeaponInstance[] = this.initialWeapons
      ? this.initialWeapons.map((w) => ({ ...w }))
      : createStarterWeapons();

    return {
      x: this.arena.width * 0.5,
      y: this.arena.height * 0.5,
      vx: 0,
      vy: 0,
      radius: PLAYER_RADIUS,
      facingX: 1,
      facingY: 0,
      hp: maxHp,
      maxHp,
      dashCharges: DASH_MAX_CHARGES,
      maxDashCharges: DASH_MAX_CHARGES,
      dashRechargeTimer: 0,
      dashRechargeTime: DASH_RECHARGE_SEC,
      dashActiveTimer: 0,
      dashDirX: 1,
      dashDirY: 0,
      invulnTimer: 0,
      hurtTimer: 0,
      regenCarry: 0,
      walkerId: this.initialWalkerId,
      stats,
      weapons,
    };
  }

  private initCardsForNight(reshuffleDeck: boolean): void {
    this.deckCacheDirty = true;

    if (this.cardEngine instanceof CardEngine) {
      this.cardEngine.setEquippedWicks(this.wicks);
      const handLimit = this.getCardEngineBaseHandLimit();
      const startOptions = {
        ...(reshuffleDeck && this.deckModifiedByShop ? { deck: this.masterDeck } : {}),
        handLimit,
        openingDrawCount: this.openingDrawCount,
      };
      const startRes = this.cardEngine.startNight(
        this.night,
        this.player.walkerId,
        this.rng,
        startOptions,
      );
      this.deckModifiedByShop = false;
      if (startRes.drawn.length > 0) {
        const handSize = this.cardEngine.getHand().length;
        for (let i = 0; i < startRes.drawn.length; i++) {
          this.events.emit({
            type: 'card_drawn',
            tick: this.tick,
            card: startRes.drawn[i],
            handSize,
          });
        }
      }
      return;
    }

    if (this.cardEngine.startNight) {
      const startRes = this.cardEngine.startNight(
        this.night,
        this.player.walkerId,
        this.rng,
      );
      if (startRes.drawn.length > 0) {
        const handSize = this.cardEngine.getHand().length;
        for (let i = 0; i < startRes.drawn.length; i++) {
          this.events.emit({
            type: 'card_drawn',
            tick: this.tick,
            card: startRes.drawn[i],
            handSize,
          });
        }
      }
    }

    // For external custom CardEnginePort mocks: preserve pre-populated hands; top up only if empty
    if (!this.externalCardEngine || this.cardEngine.getHand().length === 0) {
      const handLimit = this.getCardEngineBaseHandLimit();
      const targetStartHand = Math.min(this.openingDrawCount, handLimit);
      const need = targetStartHand - this.cardEngine.getHand().length;
      if (need > 0) {
        const res = this.cardEngine.drawCards(need, handLimit, this.rng);
        this.emitCardDrawResults(res.drawn, res.burnedOut);
      }
    }
  }

  private emitNightStarted(): void {
    this.events.emit({
      type: 'night_started',
      tick: this.tick,
      night: this.night,
      durationSec: this.nightDurationSec,
      isBossNight: isBossNightNumber(this.night),
    });
  }

  private triggerInkSealOverflowPulse(card: Card): void {
    if (card.seal !== 'ink_seal' || this.phase !== 'combat') {
      return;
    }
    const effect = evaluateInkSealBurn(card, 'overflow_burn');
    if (!effect || !effect.triggered) {
      return;
    }
    if (effect.bonusInkDrops > 0) {
      this.inkDrops = Math.max(0, this.inkDrops + effect.bonusInkDrops);
    }
    if (!(effect.pulseDamage > 0)) {
      return;
    }
    const p = this.player;
    const rawDmg = effect.pulseDamage * clampDamagePct(p.stats.damagePct);
    if (this.enemies.length > 0) {
      const hits = this.querySortedLiveEnemies(
        p.x,
        p.y,
        INK_SEAL_PULSE_RADIUS_PX,
        this.inkSealPulseBuf,
      );
      try {
        for (let i = 0; i < hits.length; i++) {
          this.applyDamageToEnemy(hits[i], rawDmg, {
            crit: false,
            element: effect.element,
            isSpell: true,
            directional: false,
            fromX: p.x,
            fromY: p.y,
            knockback: INK_SEAL_PULSE_KNOCKBACK,
          });
        }
      } finally {
        this.inkSealPulseBuf.length = 0;
      }
    }
    this.pushShockwave(
      'ink_seal_pulse',
      p.x,
      p.y,
      INK_SEAL_PULSE_RADIUS_PX,
      INK_SEAL_PULSE_DURATION_SEC,
      effect.element,
    );
  }

  private handleCardBurnedOut(card: Card, eventDepth: number): void {
    const burnEv: SimEvent = {
      type: 'card_burned_out',
      tick: this.tick,
      card,
    };
    this.events.emit(burnEv);
    this.triggerInkSealOverflowPulse(card);
    this.forwardCombatEventToCards(burnEv, eventDepth);
  }

  private emitCardDrawResults(
    drawn: readonly Card[],
    burnedOut: readonly Card[],
    eventDepth = 0,
  ): void {
    for (let i = 0; i < burnedOut.length; i++) {
      this.handleCardBurnedOut(burnedOut[i], eventDepth);
    }
    const handSize = this.cardEngine.getHand().length;
    for (let i = 0; i < drawn.length; i++) {
      this.events.emit({
        type: 'card_drawn',
        tick: this.tick,
        card: drawn[i],
        handSize,
      });
    }
  }

  private resolveMaxCascadeDepth(): number {
    const raw = this.cardEngine.getMaxCascadeDepth?.();
    if (raw === undefined || !Number.isFinite(raw)) {
      return MAX_COMBAT_EVENT_CASCADE_DEPTH;
    }
    return Math.max(
      0,
      Math.min(MAX_COMBAT_EVENT_CASCADE_DEPTH, Math.floor(raw)),
    );
  }

  private forwardCombatEventToCards(event: SimEvent, depth = 0): void {
    if (
      !this.cardEngine.onCombatEvent ||
      (depth > 0 && depth > this.resolveMaxCascadeDepth())
    ) {
      return;
    }
    const handLimit = this.getCardEngineBaseHandLimit();
    const res = this.cardEngine.onCombatEvent(event, handLimit, this.rng);
    if (
      res.drawn.length > 0 ||
      res.burnedOut.length > 0 ||
      res.returnedCardIds.length > 0
    ) {
      this.deckCacheDirty = true;
    }
    if (res.updatedWickStacks) {
      this.wicks = res.updatedWickStacks.map((w) => ({ ...w }));
    }
    if (res.inkDelta && res.inkDelta !== 0) {
      this.inkDrops = Math.max(0, this.inkDrops + res.inkDelta);
    }
    this.emitCardDrawResults(res.drawn, res.burnedOut, depth + 1);
    for (let i = 0; i < res.wickTriggers.length; i++) {
      const wt = res.wickTriggers[i];
      this.events.emit({
        type: 'wick_triggered',
        tick: this.tick,
        wickId: wt.wickId,
        trigger: wt.trigger,
      });
    }
  }

  /** Advance simulation by exactly one deterministic 60Hz tick. */
  step(input: InputFrame): void {
    if (this.phase !== 'combat') {
      return;
    }

    if (this.activeSpellCastBossDamage.size > 0) {
      this.activeSpellCastBossDamage.clear();
    }

    const dt = FIXED_DT;
    this.tick += 1;
    this.nightElapsedTicks += 1;

    this.pruneRecentDashes();
    this.updatePlayerTimers(dt);
    this.updateSpawning(dt);
    this.rebuildEnemyHash();

    // Resolve cast BEFORE auto-draw & movement so input.castIndices matches start-of-tick hand
    // and clutch casts free hand space right before auto-draw burnout.
    if (input.castIndices && input.castIndices.length > 0) {
      this.tryCastSpell(input.castIndices);
    }

    this.updateCardDeckTick(dt);
    this.updatePlayerMovement(input, dt);

    // Orbitals update before projectiles so paper_umbrella parries incoming enemy bullets cleanly
    this.updateOrbitals(dt);
    this.updateWeapons(dt);
    this.updateHazards(dt);
    this.updateProjectiles(dt);
    if (this.phase !== 'combat') {
      return;
    }

    this.updateEnemyBurnDot(dt);
    this.processEnemyDeaths();
    const hadSelfDestruct = this.updateEnemies(dt);
    if (this.arena.obstacles && this.arena.obstacles.length > 0) {
      // Guard player position after Boss phase pushes / Ink Sea inward nudges
      resolveCircleObstacleCollision(this.player, this.player.radius, this.arena);
    }
    if (hadSelfDestruct) {
      this.processEnemyDeaths();
    }

    // Player may have died from contact, slam, or detonation damage
    if (this.phase !== 'combat') {
      return;
    }

    if (this.night === 1) {
      this.updateNight1Lantern(dt);
    } else if (isInkWellspringNight(this.night)) {
      this.updateInkWellspring(dt);
    } else if (isMidgameDualLanternNight(this.night)) {
      this.updateMidgameDualLanterns(dt);
    }

    this.tickDownTimedList(this.slashes, dt);
    this.tickDownTimedList(this.shockwaves, dt);
    this.tickDownTimedList(this.spellEffects, dt);
    if (this.formationDetonations.length > 0) {
      this.tickDownTimedList(this.formationDetonations, dt);
    }
    this.updateDrops(dt);
    this.updateNightTimer(dt);
  }

  /**
   * Add a weapon to player's arsenal or cascade-merge matching (id, tier) up to T4,
   * respecting maxWeaponSlots.
   */
  addOrMergeWeapon(
    id: WeaponId,
    tier: WeaponTier = 1,
  ): { readonly ok: boolean; readonly merged: boolean; readonly tier: WeaponTier } {
    const weapons = this.player.weapons;
    let currentTier: WeaponTier = tier;
    let merged = false;

    const working = weapons.map((w) => ({ ...w }));
    while (currentTier < 4) {
      const idx = working.findIndex(
        (w) => w.id === id && w.tier === currentTier,
      );
      if (idx === -1) break;
      working.splice(idx, 1);
      currentTier = (currentTier + 1) as WeaponTier;
      merged = true;
    }

    if (!merged && working.length >= this.maxWeaponSlots) {
      return { ok: false, merged: false, tier };
    }

    working.push({ id, tier: currentTier, cooldownRemaining: 0 });
    this.player.weapons = working;
    this.syncOrbitals();
    return { ok: true, merged, tier: currentTier };
  }

  /**
   * Transition from shop/intermission into the next night.
   * Restores player HP, dash charges, centers player, reshuffles deck & draws opening hand.
   */
  startNextNight(): void {
    if (this.night >= MAX_NIGHTS) {
      return;
    }

    this.night += 1;
    this.phase = 'combat';
    this.nightDurationSec = getNightDurationSec(this.night);
    this.nightTimeRemaining = this.nightDurationSec;
    this.killsThisNight = 0;
    this.castsThisNight = 0;
    this.lastInterestEarned = 0;
    this.spawnTimer = 0.45;
    this.spawnedVanguardMask = 0;
    this.nightElapsedTicks = 0;
    this.autoDrawPaused = false;
    this.bossSpawnedThisNight = false;
    this.bossKillClearTimer = 0;
    resetBossRuntime(this.bossRuntime);
    this.resetLanternBossState();
    this.resetInkSeaBossState();
    this.resetBossSnapshotCaches();
    this.resetNight1LanternState();
    this.resetInkWellspringState();
    this.resetMidgameDualLanternState();
    this.enemyInkDropsSpawnedThisNight = 0;
    this.enemyInkDropCarry = 0;
    this.recentThunderChains = 0;
    this.dashHistoryTicks.length = 0;
    this.dashedThisTick = false;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.bossProjectileIds.clear();
    this.updatingProjectiles = false;
    this.pendingClearEnemyProjectiles = false;
    this.slashes.length = 0;
    this.shockwaves.length = 0;
    this.hazards.length = 0;
    this.spellEffects.length = 0;
    this.drops.length = 0;
    this.reflectedProjBuf.length = 0;
    this.splitScratch.length = 0;
    this.inkSealPulseBuf.length = 0;
    this.deferredFrostSplashFreezeBuf.length = 0;
    this.emberDetonateMarks.clear();
    this.preCastBurnMarks.clear();
    this.emberDetonatedIds.clear();
    this.pendingEmberDetonations.length = 0;
    this.emberDetonateBuf.length = 0;
    this.pendingLanternCounterBlasts.length = 0;
    this.lanternCounterBlastBuf.length = 0;
    this.preCastFrozenIds.clear();
    this.frostShatteredIds.clear();
    this.pendingFrostShatters.length = 0;
    this.frostShatterQueryBuf.length = 0;
    this.deferredKeystoneFrostFreezeBuf.length = 0;
    this.activeSpellCastBossCapActive = false;
    this.activeSpellCastBossDamage.clear();
    this.chainVisitedIds.clear();
    this.chainLastHitId = -1;
    resetFormationState(this.formationState);
    this.formationNodesSnapshotCache.length = 0;
    this.formationDetonations.length = 0;
    this.formationHitBuf.length = 0;
    this.nextFormationDetonationId = 1;
    this.enemyHash.clear();
    this.deckCacheDirty = true;
    this.cachedDeckDrawRef = null;
    this.cachedDeckHandRef = null;
    this.cachedDeckDiscardRef = null;

    const p = this.player;
    p.x = this.arena.width * 0.5;
    p.y = this.arena.height * 0.5;
    p.vx = 0;
    p.vy = 0;
    p.maxHp = Math.max(
      1,
      Math.round(Number.isFinite(p.stats.maxHp) ? p.stats.maxHp : 100),
    );
    p.hp = p.maxHp;
    p.dashCharges = p.maxDashCharges;
    p.dashRechargeTimer = 0;
    p.dashActiveTimer = 0;
    p.invulnTimer = 0;
    p.hurtTimer = 0;
    p.regenCarry = 0;
    for (let i = 0; i < p.weapons.length; i++) {
      p.weapons[i].cooldownRemaining = 0;
    }

    this.stripTemporaryWicks();
    this.grantNightStartTemporaryWick();
    this.syncOrbitals();
    this.initCardsForNight(true);
    this.emitNightStarted();
  }

  /** Reset the entire run to its initial night with the original or provided seed. */
  reset(seed?: string | number): void {
    const nextRng = new SeededRng(seed ?? this.initialSeed);
    this.rng.setState(nextRng.getState());

    this.tick = 0;
    this.phase = 'combat';
    this.night = this.initialNight;
    this.nightDurationSec =
      this.initialNightDurationOverride ?? getNightDurationSec(this.initialNight);
    this.nightTimeRemaining = this.nightDurationSec;
    this.inkDrops = this.initialInk;
    this.lastInterestEarned = 0;
    this.killsThisNight = 0;
    this.killsThisRun = 0;
    this.castsThisNight = 0;
    this.castsThisRun = 0;
    this.nextEntityId = 1;
    this.swingToggle = 1;
    this.spawnTimer = 0.45;
    this.spawnedVanguardMask = 0;
    this.nightElapsedTicks = 0;
    this.autoDrawPaused = this.initialPauseAutoDraw;
    this.bossSpawnedThisNight = false;
    this.bossKillClearTimer = 0;
    resetBossRuntime(this.bossRuntime);
    this.resetLanternBossState();
    this.resetInkSeaBossState();
    this.resetBossSnapshotCaches();
    this.resetNight1LanternState();
    this.resetInkWellspringState();
    this.resetMidgameDualLanternState();
    this.enemyInkDropsSpawnedThisNight = 0;
    this.enemyInkDropCarry = 0;
    this.recentThunderChains = 0;
    this.dashHistoryTicks.length = 0;
    this.dashedThisTick = false;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.bossProjectileIds.clear();
    this.updatingProjectiles = false;
    this.pendingClearEnemyProjectiles = false;
    this.slashes.length = 0;
    this.shockwaves.length = 0;
    this.orbitals.length = 0;
    this.orbitalHitMaps.clear();
    this.hazards.length = 0;
    this.spellEffects.length = 0;
    this.drops.length = 0;
    this.reflectedProjBuf.length = 0;
    this.splitScratch.length = 0;
    this.inkSealPulseBuf.length = 0;
    this.deferredFrostSplashFreezeBuf.length = 0;
    this.emberDetonateMarks.clear();
    this.preCastBurnMarks.clear();
    this.emberDetonatedIds.clear();
    this.pendingEmberDetonations.length = 0;
    this.emberDetonateBuf.length = 0;
    this.pendingLanternCounterBlasts.length = 0;
    this.lanternCounterBlastBuf.length = 0;
    this.preCastFrozenIds.clear();
    this.frostShatteredIds.clear();
    this.pendingFrostShatters.length = 0;
    this.frostShatterQueryBuf.length = 0;
    this.deferredKeystoneFrostFreezeBuf.length = 0;
    this.activeSpellCastBossCapActive = false;
    this.activeSpellCastBossDamage.clear();
    this.chainVisitedIds.clear();
    this.chainLastHitId = -1;
    resetFormationState(this.formationState);
    this.formationNodesSnapshotCache.length = 0;
    this.formationDetonations.length = 0;
    this.formationHitBuf.length = 0;
    this.nextFormationDetonationId = 1;
    this.enemyHash.clear();
    this.events.clear();

    this.wicks = this.createInitialWicks();
    this.manualLevels = createDefaultManualLevels(this.initialManualLevels);
    this.maxWeaponSlots = WALKERS_BY_ID[this.initialWalkerId]?.weaponSlots ?? 6;
    this.masterDeck = this.initialDeck
      ? this.initialDeck.map((c) => ({ ...c }))
      : createInitialDeck();
    this.deckModifiedByShop = false;
    this.deckCacheDirty = true;
    this.cachedDeckDrawRef = null;
    this.cachedDeckHandRef = null;
    this.cachedDeckDiscardRef = null;
    this.ownedItemIds = [];
    this.extraStatModifiers = this.initialExtraStatModifiers
      ? this.initialExtraStatModifiers.map((m) => ({ ...m }))
      : undefined;
    this.totalAddCardCount = 0;
    this.totalIncinerateCount = 0;
    this.totalApplySealCount = 0;
    this.dyeCountThisRun = 0;
    this.tuneCountThisRun = 0;
    this.duplicateCountThisRun = 0;
    this.nextCardSeq = 1;
    this.player = this.createInitialPlayer();
    this.grantNightStartTemporaryWick();
    this.syncOrbitals();

    if (!this.externalCardEngine) {
      this.cardEngine = this.createDefaultCardEngine();
      this.initCardsForNight(false);
    } else {
      this.initCardsForNight(true);
    }

    this.emitNightStarted();
  }

  /**
   * Directly spawn an enemy at (x, y) — supports both legacy boolean `elite` and rich
   * `SpawnEnemyOptions` (elite, affixes, split children, vanguard scaling) for wave director & tests.
   */
  spawnEnemy(
    kind: EnemyId,
    x: number,
    y: number,
    eliteOrOpts: boolean | SpawnEnemyOptions = false,
  ): EnemyEntity {
    const opts: SpawnEnemyOptions =
      typeof eliteOrOpts === 'boolean' ? { elite: eliteOrOpts } : eliteOrOpts;
    const elite = opts.elite === true;
    const isSplitChild = opts.isSplitChild === true;
    const affixes: EnemyAffix[] = opts.affixes ? [...opts.affixes] : [];

    const hasSwift = affixes.includes('swift');
    const hasResilient = affixes.includes('resilient');

    const def = getEnemyDef(kind);
    const hpScale =
      this.getEffectiveEnemyHpScale(this.night) *
      (elite ? 2.4 : 1) *
      (hasResilient ? 1.8 : 1) *
      (opts.hpMult ?? 1);
    const moveSpeedMod = this.resolvedRunModifiers.enemyMoveSpeedMult;
    const speedScale =
      (getEnemySpeedScale(this.night) + (elite ? 0.08 : 0)) *
      (hasSwift ? 1.4 : 1) *
      (opts.speedMult ?? 1) *
      moveSpeedMod;
    const maxHp = Math.max(1, Math.round(def.baseHp * hpScale));

    const radius =
      opts.radiusOverride ?? (elite ? Math.round(def.radius * 1.25) : def.radius);
    const minX = this.arena.wallInset + radius;
    const maxX = this.arena.width - this.arena.wallInset - radius;
    const minY = this.arena.wallInset + radius;
    const maxY = this.arena.height - this.arena.wallInset - radius;
    let clampedX = clamp(x, minX, maxX);
    let clampedY = clamp(y, minY, maxY);
    if (this.arena.obstacles && this.arena.obstacles.length > 0) {
      const safe = findSafePointClearOfObstacles(clampedX, clampedY, radius, this.arena);
      clampedX = safe.x;
      clampedY = safe.y;
    }

    const facingAngle =
      opts.facingAngle ??
      Math.atan2(this.player.y - clampedY, this.player.x - clampedX);

    const cdMult = hasSwift ? 0.75 : 1.0;
    const kiteDelayScale = this.night <= 1 ? 1.0 : Math.max(0.55, 1 - (this.night - 1) * 0.05);
    let initialAiTimer = 0;
    if (opts.aiTimerOverride !== undefined) {
      initialAiTimer = opts.aiTimerOverride;
    } else if (kind === 'paper_kite') {
      initialAiTimer = this.rng.nextFloat(1.3, 2.1) * kiteDelayScale * cdMult;
    } else if (kind === 'inkstone_golem') {
      initialAiTimer = this.rng.nextFloat(1.4, 2.2) * cdMult;
    } else if (kind === 'night_watchman') {
      initialAiTimer = this.rng.nextFloat(1.0, 1.7) * cdMult;
    } else if (kind === 'crow_flock') {
      initialAiTimer = 0.2 * cdMult;
    } else if (kind === 'ink_frog') {
      initialAiTimer = this.rng.nextFloat(0.45, 0.95) * cdMult;
    } else if (kind === 'folding_fan') {
      initialAiTimer = this.rng.nextFloat(1.3, 2.1) * kiteDelayScale * cdMult;
    }

    const eliteDmgMult = elite && this.night > 1 ? 1.25 : 1.0;
    const contactDamage = Math.max(
      1,
      Math.round(
        def.baseContactDamage *
          getEnemyDamageScale(this.night) *
          eliteDmgMult *
          (opts.contactDamageMult ?? 1),
      ),
    );

    const isVanguard = opts.isVanguard === true;
    const entity: EnemyEntity = {
      id: this.nextEntityId++,
      kind,
      x: clampedX,
      y: clampedY,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius,
      hp: maxHp,
      maxHp,
      speed: def.baseSpeed * speedScale,
      contactDamage,
      elite,
      affixes,
      hitFlashTimer: 0,
      slowTimer: 0,
      slowFactor: 1.0,
      frozenTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTickAccum: 0,
      contagiousBurn: false,
      wobblePhase: this.rng.nextFloat(0, TWO_PI),
      inkMin: isSplitChild ? 0 : elite ? def.inkMin * 2 : def.inkMin,
      inkMax: isSplitChild ? 1 : elite ? def.inkMax * 3 : def.inkMax,
      attackCooldown: 0,
      facingAngle,
      aiState: 'chase',
      aiTimer: initialAiTimer,
      telegraphRadius: 0,
      chargeDirX: Math.cos(facingAngle),
      chargeDirY: Math.sin(facingAngle),
      hasteTimer: 0,
      isSplitChild,
      reflectHitCount: 0,
      reflectCooldown: 0,
      ...(isVanguard ? { isVanguard: true, barrageCooldown: 2.0 } : {}),
    };

    this.enemies.push(entity);
    return entity;
  }

  /**
   * Spawn a dedicated multi-phase Boss entity (Night 7 Paper Judge, Night 14 Thousand Lantern Pavilion, or Night 20 Ink Sea Lord).
   * Binds `bossRuntime` to the spawned Boss and marks the night's Boss as active.
   */
  spawnBoss(
    bossId: BossId = PAPER_JUDGE_ID,
    x?: number,
    y?: number,
  ): EnemyEntity {
    const isInkSeaBoss = bossId === INK_SEA_LORD_ID;
    const isLanternBoss = bossId === THOUSAND_LANTERNS_ID;
    const entity = isInkSeaBoss
      ? this.createInkSeaLordEntity(this.nextEntityId++, x, y)
      : isLanternBoss
        ? this.createThousandLanternsEntity(this.nextEntityId++, x, y)
        : createPaperJudgeEntity(
            this.nextEntityId++,
            this.arena,
            this.player,
            x,
            y,
          );
    if (this.resolvedRunModifiers.bossHpMult !== 1) {
      const scaledMaxHp = Math.max(
        1,
        Math.round(entity.maxHp * this.resolvedRunModifiers.bossHpMult),
      );
      entity.maxHp = scaledMaxHp;
      entity.hp = scaledMaxHp;
    }
    if (this.resolvedRunModifiers.bossDamageMult !== 1) {
      entity.contactDamage = this.scaleBossDamage(entity.contactDamage);
    }
    resetBossRuntime(this.bossRuntime);
    this.resetLanternBossState();
    this.resetInkSeaBossState();
    this.bossRuntime.enemyId = entity.id;
    this.bossRuntime.bossId = bossId;
    if (isLanternBoss) {
      this.initLanternPillars();
    } else if (isInkSeaBoss) {
      this.inkSeaInset = 0;
      this.inkSeaTargetInset = this.clampInkSeaTargetInset(INK_SEA_LORD_INSET_P1);
    }
    this.bossSpawnedThisNight = true;
    this.enemies.push(entity);
    return entity;
  }

  private findActiveBoss(): EnemyEntity | null {
    if (this.bossRuntime.enemyId < 0) return null;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.id === this.bossRuntime.enemyId && e.isBoss && e.hp > 0) {
        return e;
      }
    }
    return null;
  }

  /** Spawn a projectile (ranged player weapons & enemy vermilion danger bullets; hard-capped at 300). */
  spawnProjectile(
    params: Omit<ProjectileEntity, 'id' | 'hitIds'>,
  ): ProjectileEntity {
    if (this.projectiles.length >= MAX_ACTIVE_PROJECTILES) {
      let evictIdx = -1;
      let fallbackNonBossIdx = -1;
      for (let i = 0; i < this.projectiles.length; i++) {
        const pr = this.projectiles[i];
        if (pr.owner === 'player') {
          evictIdx = i;
          break;
        }
        if (fallbackNonBossIdx === -1 && !this.bossProjectileIds.has(pr.id)) {
          fallbackNonBossIdx = i;
        }
      }
      if (evictIdx === -1) {
        evictIdx = fallbackNonBossIdx !== -1 ? fallbackNonBossIdx : 0;
      }
      const evicted = this.projectiles.splice(evictIdx, 1)[0];
      if (evicted) {
        this.bossProjectileIds.delete(evicted.id);
      }
    }
    const enemyProjSpeedMult =
      params.owner === 'enemy'
        ? this.resolvedRunModifiers.enemyProjectileSpeedMult
        : 1;
    const proj: ProjectileEntity = {
      ...params,
      ...(enemyProjSpeedMult !== 1
        ? {
            vx: params.vx * enemyProjSpeedMult,
            vy: params.vy * enemyProjSpeedMult,
          }
        : {}),
      id: this.nextEntityId++,
      hitIds: [],
    };
    this.projectiles.push(proj);
    return proj;
  }

  /** Direct read/integration accessor to the underlying deterministic CardEnginePort. */
  getCardEngine(): CardEnginePort {
    return this.cardEngine;
  }

  /** O(1) zero-allocation combat phase accessor for 60Hz scene & replay loops. */
  getPhase(): GamePhase {
    return this.phase;
  }

  /** O(1) zero-allocation simulation tick accessor for 60Hz scene & replay loops. */
  getTick(): number {
    return this.tick;
  }

  /** Read-only snapshot of live card/hand/draw/cooldown state for HUD & UI overlays. */
  getCardState(): CardStateSnapshot {
    return {
      hand: this.cardEngine.getHand(),
      drawPileCount: this.cardEngine.getDrawPileCount(),
      discardPileCount: this.cardEngine.getDiscardPileCount(),
      castCooldownRemaining: this.cardEngine.getCastCooldownRemaining(),
      drawProgress: this.cardEngine.getDrawProgress(),
      handLimit: this.getEffectiveHandLimit(),
      castsThisNight: this.castsThisNight,
      castsThisRun: this.castsThisRun,
    };
  }

  /** Current surviving deck cards (reflecting shop edits & shattered glaze removals; O(1) cached between deck changes). */
  getDeck(): readonly Card[] {
    if (!this.deckModifiedByShop && this.cardEngine instanceof CardEngine) {
      const st = this.cardEngine.getState();
      if (
        this.deckCacheDirty ||
        st.drawPile !== this.cachedDeckDrawRef ||
        st.hand !== this.cachedDeckHandRef ||
        st.discardPile !== this.cachedDeckDiscardRef
      ) {
        this.cachedDeck = [...st.drawPile, ...st.hand, ...st.discardPile];
        this.cachedDeckDrawRef = st.drawPile;
        this.cachedDeckHandRef = st.hand;
        this.cachedDeckDiscardRef = st.discardPile;
        this.deckCacheDirty = false;
      }
      return this.cachedDeck;
    }
    return this.masterDeck;
  }

  getWicks(): readonly WickState[] {
    return this.wicks;
  }

  getManualLevels(): Readonly<ManualLevelMap> {
    return this.manualLevels;
  }

  getBurnedThisNight(): number {
    return this.cardEngine instanceof CardEngine
      ? this.cardEngine.getState().burnedCountThisNight
      : 0;
  }

  getDashesRecently(): number {
    return this.dashHistoryTicks.length;
  }

  getRecentThunderChains(): number {
    return this.recentThunderChains;
  }

  getFrozenTargetCount(): number {
    let count = 0;
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.frozenTimer > 0 && e.hp > 0) {
        count += 1;
      }
    }
    return count;
  }

  getCastCooldownTotal(): number {
    return this.cardEngine instanceof CardEngine
      ? this.cardEngine.getPassiveRuleModifiers().effectiveCastCooldown
      : 1.0;
  }

  private getCardEngineBaseHandLimit(): number {
    const base = Math.max(1, Math.floor(this.player.stats.handLimit));
    if (this.cardEngine instanceof CardEngine) {
      const delta = this.cardEngine.getPassiveRuleModifiers().maxHandSizeDelta;
      const clampedEffective = Math.min(12, Math.max(1, base + delta));
      return Math.max(1, clampedEffective - delta);
    }
    return Math.min(12, base);
  }

  getEffectiveHandLimit(): number {
    const base = Math.max(1, Math.floor(this.player.stats.handLimit));
    const delta =
      this.cardEngine instanceof CardEngine
        ? this.cardEngine.getPassiveRuleModifiers().maxHandSizeDelta
        : 0;
    return Math.min(12, Math.max(1, base + delta));
  }

  /** O(1) zero-allocation readonly view of Night Market item IDs owned in this run (for Tab drawer & RunResult). */
  getOwnedItemIds(): readonly string[] {
    return this.ownedItemIds;
  }

  /** Build a pure immutable snapshot of player build state for the Night Market ShopEngine. */
  getShopPlayerSnapshot(): ShopPlayerSnapshot {
    return {
      walkerId: this.player.walkerId,
      inkDrops: this.inkDrops,
      stats: { ...this.player.stats },
      weapons: this.player.weapons.map((w) => ({ ...w })),
      maxWeaponSlots: this.maxWeaponSlots,
      wicks: this.wicks.map((w) => ({ ...w })),
      maxWickSlots: MAX_WICK_SLOTS,
      deck: this.getDeck().map((c) => ({ ...c })),
      manualLevels: { ...this.manualLevels },
      ownedItemIds: [...this.ownedItemIds],
      ...(this.extraStatModifiers
        ? { extraStatModifiers: this.extraStatModifiers.map((m) => ({ ...m })) }
        : {}),
      totalAddCardCount: this.totalAddCardCount,
      totalIncinerateCount: this.totalIncinerateCount,
      totalApplySealCount: this.totalApplySealCount,
      dyeCountThisRun: this.dyeCountThisRun,
      tuneCountThisRun: this.tuneCountThisRun,
      duplicateCountThisRun: this.duplicateCountThisRun,
      nextCardSeq: this.nextCardSeq,
    };
  }

  /** Apply Night Market purchases/merges/seals/wick reordering back into CombatSim before startNextNight(). */
  applyShopSnapshot(shopPlayer: ShopPlayerSnapshot): void {
    this.inkDrops = Math.max(0, Math.floor(shopPlayer.inkDrops));
    this.player.stats = { ...shopPlayer.stats };
    this.player.maxHp = Math.max(
      1,
      Math.round(Number.isFinite(shopPlayer.stats.maxHp) ? shopPlayer.stats.maxHp : 100),
    );
    this.player.hp = clamp(this.player.hp, 1, this.player.maxHp);
    this.maxWeaponSlots = Math.max(1, Math.floor(shopPlayer.maxWeaponSlots));
    this.player.weapons = shopPlayer.weapons.map((w) => ({
      id: w.id,
      tier: w.tier,
      cooldownRemaining: 0,
    }));
    this.wicks = shopPlayer.wicks.slice(0, MAX_WICK_SLOTS).map((w) => ({ ...w }));
    this.manualLevels = { ...shopPlayer.manualLevels };
    this.masterDeck = shopPlayer.deck.map((c) => ({ ...c }));
    this.deckModifiedByShop = true;
    this.deckCacheDirty = true;
    this.cachedDeckDrawRef = null;
    this.cachedDeckHandRef = null;
    this.cachedDeckDiscardRef = null;
    this.ownedItemIds = shopPlayer.ownedItemIds ? [...shopPlayer.ownedItemIds] : [];
    this.extraStatModifiers = shopPlayer.extraStatModifiers
      ? shopPlayer.extraStatModifiers.map((m) => ({ ...m }))
      : undefined;
    this.totalAddCardCount = shopPlayer.totalAddCardCount ?? this.totalAddCardCount;
    this.totalIncinerateCount =
      shopPlayer.totalIncinerateCount ?? this.totalIncinerateCount;
    this.totalApplySealCount =
      shopPlayer.totalApplySealCount ?? this.totalApplySealCount;
    this.dyeCountThisRun = shopPlayer.dyeCountThisRun ?? this.dyeCountThisRun;
    this.tuneCountThisRun = shopPlayer.tuneCountThisRun ?? this.tuneCountThisRun;
    this.duplicateCountThisRun =
      shopPlayer.duplicateCountThisRun ?? this.duplicateCountThisRun;
    this.nextCardSeq = shopPlayer.nextCardSeq ?? this.nextCardSeq;

    this.syncOrbitals();
    if (this.cardEngine instanceof CardEngine) {
      this.cardEngine.setEquippedWicks(this.wicks);
    }
  }

  /** Pure zero-side-effect cast preview for live bottom-hand UI. */
  previewCast(indices: readonly number[]): ScoreBreakdown | null {
    if (indices.length === 0 || indices.length > MAX_CAST_CARDS) return null;
    const ctx = this.buildCardCastContext();
    if (this.cardEngine.preview) {
      return this.cardEngine.preview(indices, ctx);
    }

    // Fallback pure evaluation for custom CardEnginePort mocks without preview()
    const hand = this.cardEngine.getHand();
    const seen = new Set<number>();
    const selected: Card[] = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length || seen.has(idx)) {
        return null;
      }
      seen.add(idx);
      selected.push(hand[idx]);
    }
    if (selected.length === 0) return null;

    const heldCards: Card[] = [];
    for (let i = 0; i < hand.length; i++) {
      if (!seen.has(i)) {
        heldCards.push(hand[i]);
      }
    }

    const evalOpts = collectHandEvalOptions(this.wicks, WICKS_BY_ID);
    const evalRes = evaluateHand(selected, evalOpts);
    const totalDeckSize =
      hand.length +
      this.cardEngine.getDrawPileCount() +
      this.cardEngine.getDiscardPileCount();
    const result = scoreHand(evalRes, {
      handLevels: ctx.manualLevels,
      handStatsTable: this.resolvedHandStatsTable,
      wicks: ctx.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: this.getEffectiveHandLimit(),
      heldCards,
      handSizeBeforeCast: hand.length,
      totalDeckSize,
      walkerId: ctx.walkerId,
      inkDrops: ctx.inkDrops,
      burnedThisNight: this.getBurnedThisNight(),
      dashesRecently: ctx.dashesRecently,
      thunderChainsContext: ctx.thunderChainsContext,
      frozenTargetCount: ctx.frozenTargetCount,
      missingHpPct: ctx.missingHpPct ?? 0,
      nightNumber: ctx.night,
      isBossNight: isBossNightNumber(ctx.night),
      activeFormationNodes: ctx.activeFormationNodes,
      enemiesInsideFormation: ctx.enemiesInsideFormation,
      rng: PREVIEW_FALLBACK_RNG,
    });

    return {
      handType: result.handType,
      playedCardIds: result.playedCardIds,
      scoringCardIds: result.scoringCardIds,
      baseChips: result.baseChips,
      baseMult: result.baseMult,
      finalChips: result.finalChips,
      finalMult: result.finalMult,
      finalScore: result.finalScore,
      primaryElement: result.primaryElement,
      fusionType: result.fusionType,
      steps: result.steps,
      retriggerCount: result.retriggerCount,
      shatteredCardIds: result.shatteredCardIds,
      returnedCardIds: result.returnedCardIds,
      bonusDrawCount: result.bonusDrawCount,
      inkDropDelta: result.inkDropDelta,
      ...(result.spellModifiers ? { spellModifiers: result.spellModifiers } : {}),
    };
  }

  /** Active Ink Array stakes for Walker #7 「阵图师」 (always empty for all other walkers). */
  getFormationNodes(): readonly FormationNode[] {
    return this.formationState.nodes;
  }

  /** Alive enemies currently inside or on the envelope of the active Ink Array (0 when empty). */
  getFormationEnemyCount(): number {
    return countEnemiesInFormation(this.enemies, this.formationState.nodes);
  }

  private isFormationMaster(): boolean {
    return this.player.walkerId === 'formation_master';
  }

  getSnapshot(): CombatSnapshot {
    const hasFormNodes = this.formationState.nodes.length > 0;
    const hasFormDets = this.formationDetonations.length > 0;
    return {
      tick: this.tick,
      elapsedSec: this.tick * FIXED_DT,
      phase: this.phase,
      night: this.night,
      nightDurationSec: this.nightDurationSec,
      nightTimeRemaining: this.nightTimeRemaining,
      inkDrops: this.inkDrops,
      lastInterestEarned: this.lastInterestEarned,
      killsThisNight: this.killsThisNight,
      killsThisRun: this.killsThisRun,
      arena: this.arena,
      player: this.player,
      enemies: this.enemies,
      projectiles: this.projectiles,
      slashes: this.slashes,
      shockwaves: this.shockwaves,
      orbitals: this.orbitals,
      hazards: this.hazards,
      spellEffects: this.spellEffects,
      drops: this.drops,
      cards: this.getCardState(),
      wicks: this.wicks,
      boss: this.buildActiveBossSnapshot(),
      night1Lantern: this.buildNight1LanternSnapshot(),
      night1LanternsLit: this.night1LanternsLit,
      inkWellspring: this.buildInkWellspringSnapshot(),
      inkWellspringsLit: this.inkWellspringsLit,
      midgameDualLanterns: this.buildMidgameDualLanternSnapshot(),
      ...(hasFormNodes
        ? {
            formationNodes: this.syncFormationNodesSnapshotCache(),
            formationEnemyCount: countEnemiesInFormation(
              this.enemies,
              this.formationState.nodes,
            ),
          }
        : {}),
      ...(hasFormDets ? { formationDetonations: this.formationDetonations } : {}),
    };
  }

  private syncFormationNodesSnapshotCache(): readonly FormationNode[] {
    const src = this.formationState.nodes;
    const dst = this.formationNodesSnapshotCache;
    for (let i = 0; i < src.length; i++) {
      const n = src[i]!;
      const slot = dst[i];
      if (slot) {
        slot.id = n.id;
        slot.x = n.x;
        slot.y = n.y;
        slot.ttl = n.ttl;
        slot.maxTtl = n.maxTtl;
      } else {
        dst.push({ id: n.id, x: n.x, y: n.y, ttl: n.ttl, maxTtl: n.maxTtl });
      }
    }
    dst.length = src.length;
    return dst;
  }

  private buildMidgameDualLanternSnapshot(): MidgameDualLanternSnapshot | null {
    const activeCount = this.dualLanternNodes.length;
    if (
      activeCount === 0 &&
      this.dualLanternLitKind === null &&
      this.clearerBuffTimer <= 0
    ) {
      return null;
    }
    const out = this.dualLanternSnapshotCache;
    if (activeCount === 2) {
      for (let i = 0; i < 2; i++) {
        const src = this.dualLanternNodes[i];
        const dst = this.dualLanternSnapshotNodesCache[i];
        dst.kind = src.kind;
        dst.x = src.x;
        dst.y = src.y;
        dst.radius = src.radius;
        dst.timeRemaining = src.timeRemaining;
        dst.maxDuration = src.maxDuration;
        dst.chargeSec = src.chargeSec;
        dst.chargeRequired = src.chargeRequired;
        dst.playerInside = src.playerInside;
      }
      out.active = this.dualLanternSnapshotNodesCache;
    } else {
      out.active = this.dualLanternEmptyActiveCache;
    }
    out.litKind = this.dualLanternLitKind;
    out.clearerBuffRemaining = this.clearerBuffTimer;
    return out;
  }

  private buildNight1LanternSnapshot(): Night1LanternState | null {
    const nl = this.night1Lantern;
    if (!nl) return null;
    const out = this.night1LanternSnapshotCache;
    out.index = nl.index;
    out.x = nl.x;
    out.y = nl.y;
    out.radius = nl.radius;
    out.timeRemaining = nl.timeRemaining;
    out.maxDuration = nl.maxDuration;
    out.chargeSec = nl.chargeSec;
    out.chargeRequired = nl.chargeRequired;
    out.playerInside = nl.playerInside;
    out.litCount = this.night1LanternsLit;
    return out;
  }

  private buildInkWellspringSnapshot(): InkWellspringState | null {
    const ws = this.inkWellspring;
    if (!ws) return null;
    const out = this.inkWellspringSnapshotCache;
    out.x = ws.x;
    out.y = ws.y;
    out.radius = ws.radius;
    out.timeRemaining = ws.timeRemaining;
    out.maxDuration = ws.maxDuration;
    out.chargeSec = ws.chargeSec;
    out.chargeRequired = ws.chargeRequired;
    out.playerInside = ws.playerInside;
    out.bonusInkDrops = ws.bonusInkDrops;
    out.litCount = this.inkWellspringsLit;
    return out;
  }

  private resetBossSnapshotCaches(): void {
    for (let i = 0; i < this.bossSnapshotCaches.length; i++) {
      const slot = this.bossSnapshotCaches[i];
      slot.enemyId = -1;
      slot.bossId = PAPER_JUDGE_ID;
      slot.nameZh = '';
      slot.hp = 0;
      slot.maxHp = 0;
      slot.phase = 1;
      slot.maxPhases = 1;
      slot.phaseTransitionTimer = 0;
      slot.attackKind = 'none';
      slot.attackTelegraphProgress = 0;
      slot.aimLines = EMPTY_BOSS_AIM_LINES;
      slot.pillars = undefined;
      slot.zones = undefined;
      slot.inkSeaInset = undefined;
      slot.inkSeaTargetInset = undefined;
      slot.exposeTimer = undefined;
      slot.exposeDuration = undefined;
      slot.isHighLampVariant = undefined;
      slot.pillarSpinDir = undefined;
      slot.ringSafeMode = undefined;
      slot.ringSafeBoundaryRadius = undefined;
      slot.exposeDamageMult = undefined;
    }
  }

  private buildActiveBossSnapshot(): BossStateSnapshot | null {
    const boss = this.findActiveBoss();
    if (!boss) return null;
    const isHighLamp = this.resolvedRunModifiers.bossHighLampVariant;
    const out = this.bossSnapshotCaches[this.tick & 1];
    if (boss.kind === INK_SEA_LORD_ID) {
      out.enemyId = boss.id;
      out.bossId = INK_SEA_LORD_ID;
      out.nameZh = INK_SEA_LORD_NAME_ZH;
      out.hp = boss.hp;
      out.maxHp = boss.maxHp;
      out.phase = boss.bossPhase ?? 1;
      out.maxPhases = INK_SEA_LORD_MAX_PHASES;
      out.phaseTransitionTimer = this.bossRuntime.phaseTransitionTimer;
      out.attackKind = this.bossRuntime.attackKind;
      out.attackTelegraphProgress = this.bossRuntime.attackTelegraphProgress;
      out.aimLines = this.bossRuntime.aimLines;
      out.pillars = undefined;
      out.zones = this.inkSeaZones;
      out.inkSeaInset = this.inkSeaInset;
      out.inkSeaTargetInset = this.inkSeaTargetInset;
      out.exposeTimer = this.bossRuntime.exposeTimer;
      out.pillarSpinDir = undefined;
      if (!isHighLamp) {
        out.exposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
        out.isHighLampVariant = undefined;
        out.ringSafeMode = undefined;
        out.ringSafeBoundaryRadius = undefined;
        out.exposeDamageMult = undefined;
      } else {
        const exposeSealRing =
          (this.bossRuntime.attackKind === 'ink_seal_collapse' ||
            this.inkSealResidualTimer > 0) &&
          this.inkSealSafeMode !== undefined;
        out.exposeDuration = this.inkSeaExposeDuration;
        out.isHighLampVariant = true;
        out.ringSafeMode = exposeSealRing ? this.inkSealSafeMode : undefined;
        out.ringSafeBoundaryRadius = exposeSealRing
          ? INK_SEAL_COLLAPSE_BOUNDARY_R
          : undefined;
        out.exposeDamageMult = this.inkSealExposeBonusActive
          ? INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT
          : INK_SEA_LORD_EXPOSE_DAMAGE_MULT;
      }
      return out;
    }
    if (boss.kind === THOUSAND_LANTERNS_ID) {
      out.enemyId = boss.id;
      out.bossId = THOUSAND_LANTERNS_ID;
      out.nameZh = THOUSAND_LANTERNS_NAME_ZH;
      out.hp = boss.hp;
      out.maxHp = boss.maxHp;
      out.phase = boss.bossPhase ?? 1;
      out.maxPhases = THOUSAND_LANTERNS_MAX_PHASES;
      out.phaseTransitionTimer = this.bossRuntime.phaseTransitionTimer;
      out.attackKind = this.bossRuntime.attackKind;
      out.attackTelegraphProgress = this.bossRuntime.attackTelegraphProgress;
      out.aimLines = this.bossRuntime.aimLines;
      out.pillars = this.lanternPillars;
      out.zones = this.lanternZones;
      out.inkSeaInset = undefined;
      out.inkSeaTargetInset = undefined;
      out.exposeTimer = this.bossRuntime.exposeTimer;
      out.ringSafeMode = undefined;
      out.ringSafeBoundaryRadius = undefined;
      if (!isHighLamp) {
        out.exposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
        out.isHighLampVariant = undefined;
        out.pillarSpinDir = undefined;
        out.exposeDamageMult = undefined;
      } else {
        out.exposeDuration = this.lanternExposeDuration;
        out.isHighLampVariant = true;
        out.pillarSpinDir = this.lanternPillarSpinDir;
        out.exposeDamageMult = THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT;
      }
      return out;
    }
    return buildBossSnapshotInto(boss, this.bossRuntime, isHighLamp, out);
  }

  /**
   * Deterministic 32-bit FNV-1a hash of core simulation state for replay verification.
   */
  getStateHash(): number {
    let h = 0x811c9dc5;

    h = fnvMixInt32(h, this.tick);
    h = fnvMixInt32(h, this.nightElapsedTicks);
    h = fnvMixInt32(h, phaseToCode(this.phase));
    h = fnvMixInt32(h, this.night);
    if (this.arena.id && this.arena.id !== 'courtyard') {
      for (let ci = 0; ci < this.arena.id.length; ci++) {
        h = fnvMixInt32(h, this.arena.id.charCodeAt(ci));
      }
    }
    h = fnvMixInt32(h, this.nextEntityId);
    h = fnvMixInt32(h, this.swingToggle === 1 ? 1 : 0);
    h = fnvMixInt32(h, this.recentThunderChains);
    h = fnvMixInt32(h, Math.round(this.spawnTimer * 1000));
    h = fnvMixInt32(h, this.spawnedVanguardMask);
    if (this.bossSpawnedThisNight || this.bossKillClearTimer > 0) {
      h = fnvMixInt32(h, this.bossSpawnedThisNight ? 1 : 0);
      h = fnvMixInt32(h, Math.round(this.bossKillClearTimer * 100));
    }
    if (
      this.night1Lantern !== null ||
      this.night1LanternSpawnMask !== 0 ||
      this.night1LanternsLit !== 0
    ) {
      h = fnvMixInt32(h, this.night1LanternSpawnMask);
      h = fnvMixInt32(h, this.night1LanternsLit);
      if (this.night1Lantern !== null) {
        const nl = this.night1Lantern;
        h = fnvMixInt32(h, nl.index);
        h = fnvMixInt32(h, Math.round(nl.x * 100));
        h = fnvMixInt32(h, Math.round(nl.y * 100));
        h = fnvMixInt32(h, Math.round(nl.timeRemaining * 1000));
        h = fnvMixInt32(h, Math.round(nl.chargeSec * 1000));
        h = fnvMixInt32(h, nl.playerInside ? 1 : 0);
      } else {
        h = fnvMixInt32(h, 0);
      }
    }
    if (
      this.inkWellspring !== null ||
      this.inkWellspringSpawned ||
      this.inkWellspringsLit !== 0
    ) {
      h = fnvMixInt32(h, this.inkWellspringSpawned ? 1 : 0);
      h = fnvMixInt32(h, this.inkWellspringsLit);
      if (this.inkWellspring !== null) {
        const ws = this.inkWellspring;
        h = fnvMixInt32(h, Math.round(ws.x * 100));
        h = fnvMixInt32(h, Math.round(ws.y * 100));
        h = fnvMixInt32(h, Math.round(ws.timeRemaining * 1000));
        h = fnvMixInt32(h, Math.round(ws.chargeSec * 1000));
        h = fnvMixInt32(h, ws.playerInside ? 1 : 0);
        h = fnvMixInt32(h, ws.bonusInkDrops);
      } else {
        h = fnvMixInt32(h, 0);
      }
    }
    if (
      this.dualLanternSpawned ||
      this.dualLanternLitKind !== null ||
      this.clearerBuffTimer > 0 ||
      this.dualLanternNodes.length > 0
    ) {
      h = fnvMixInt32(h, this.dualLanternSpawned ? 1 : 0);
      h = fnvMixInt32(
        h,
        this.dualLanternLitKind === 'breaker'
          ? 1
          : this.dualLanternLitKind === 'clearer'
            ? 2
            : 0,
      );
      h = fnvMixInt32(h, Math.round(this.clearerBuffTimer * 1000));
      h = fnvMixInt32(h, this.dualLanternNodes.length);
      for (let i = 0; i < this.dualLanternNodes.length; i++) {
        const dn = this.dualLanternNodes[i];
        h = fnvMixInt32(h, dn.kind === 'breaker' ? 1 : 2);
        h = fnvMixInt32(h, Math.round(dn.x * 100));
        h = fnvMixInt32(h, Math.round(dn.y * 100));
        h = fnvMixInt32(h, Math.round(dn.timeRemaining * 1000));
        h = fnvMixInt32(h, Math.round(dn.chargeSec * 1000));
        h = fnvMixInt32(h, dn.playerInside ? 1 : 0);
      }
    }
    if (
      this.enemyInkDropsSpawnedThisNight !== 0 ||
      this.enemyInkDropCarry > 0
    ) {
      h = fnvMixInt32(h, this.enemyInkDropsSpawnedThisNight);
      h = fnvMixInt32(h, Math.round(this.enemyInkDropCarry * 10000));
    }
    h = mixFormationStateHash(h, this.formationState);
    h = fnvMixInt32(h, Math.round(this.nightTimeRemaining * 100));
    if (this.autoDrawPaused) {
      h = fnvMixInt32(h, 0x51a7);
    }
    h = fnvMixInt32(h, this.rng.getState());

    const p = this.player;
    h = fnvMixInt32(h, Math.round(p.x * 100));
    h = fnvMixInt32(h, Math.round(p.y * 100));
    h = fnvMixInt32(h, Math.round(p.facingX * 1000));
    h = fnvMixInt32(h, Math.round(p.facingY * 1000));
    h = fnvMixInt32(h, Math.round(p.hp * 100));
    h = fnvMixInt32(h, Math.round(p.maxHp * 100));
    h = fnvMixInt32(h, Math.round(p.invulnTimer * 1000));
    h = fnvMixInt32(h, Math.round(p.regenCarry * 10000));
    h = fnvMixInt32(h, p.dashCharges);
    h = fnvMixInt32(h, Math.round(p.dashRechargeTimer * 100));
    h = fnvMixInt32(h, Math.round(p.dashActiveTimer * 100));
    h = fnvMixInt32(h, this.dashHistoryTicks.length);
    for (let i = 0; i < this.dashHistoryTicks.length; i++) {
      h = fnvMixInt32(h, this.dashHistoryTicks[i]);
    }
    h = fnvMixInt32(h, this.inkDrops);
    h = fnvMixInt32(h, this.killsThisRun);

    // Persistent Night Market progression counters
    h = fnvMixInt32(h, this.ownedItemIds.length);
    for (let i = 0; i < this.ownedItemIds.length; i++) {
      h = fnvMixInt32(h, this.ownedItemIds[i].length);
      h = fnvMixString(h, this.ownedItemIds[i]);
    }
    h = fnvMixInt32(h, this.totalAddCardCount);
    h = fnvMixInt32(h, this.totalIncinerateCount);
    h = fnvMixInt32(h, this.totalApplySealCount);
    h = fnvMixInt32(h, this.dyeCountThisRun);
    h = fnvMixInt32(h, this.tuneCountThisRun);
    h = fnvMixInt32(h, this.duplicateCountThisRun);
    h = fnvMixInt32(h, this.nextCardSeq);

    // All 13 player stats
    const st = p.stats;
    h = fnvMixInt32(h, Math.round(st.maxHp * 100));
    h = fnvMixInt32(h, Math.round(st.hpRegen * 10000));
    h = fnvMixInt32(h, Math.round(st.armor * 100));
    h = fnvMixInt32(h, Math.round(st.dodge * 10000));
    h = fnvMixInt32(h, Math.round(st.moveSpeed * 100));
    h = fnvMixInt32(h, Math.round(st.damagePct * 10000));
    h = fnvMixInt32(h, Math.round(st.attackSpeed * 10000));
    h = fnvMixInt32(h, Math.round(st.range * 10000));
    h = fnvMixInt32(h, Math.round(st.critChance * 10000));
    h = fnvMixInt32(h, Math.round(st.luck * 100));
    h = fnvMixInt32(h, Math.round(st.pickupRange * 100));
    h = fnvMixInt32(h, Math.round(st.drawSpeed * 10000));
    h = fnvMixInt32(h, Math.round(st.handLimit * 100));

    // Equipped weapons
    h = fnvMixInt32(h, p.weapons.length);
    for (let i = 0; i < p.weapons.length; i++) {
      const w = p.weapons[i];
      h = fnvMixString(h, w.id);
      h = fnvMixInt32(h, w.tier);
      h = fnvMixInt32(h, Math.round(w.cooldownRemaining * 1000));
    }

    // Equipped wicks & stack progression
    h = fnvMixInt32(h, this.wicks.length);
    for (let i = 0; i < this.wicks.length; i++) {
      const wk = this.wicks[i];
      h = fnvMixString(h, wk.id);
      h = fnvMixInt32(h, wk.stacks);
      h = fnvMixString(h, wk.secondarySect ?? '');
      h = fnvMixInt32(h, wk.temporary ? 1 : 0);
    }

    // Hand manual levels (canonical ascending hand-type order)
    for (let i = 0; i < HAND_TYPES_ASCENDING.length; i++) {
      h = fnvMixInt32(h, this.manualLevels[HAND_TYPES_ASCENDING[i]] ?? 1);
    }

    // Card engine state (hand + drawPile + discardPile card metadata)
    const hand = this.cardEngine.getHand();
    h = fnvMixInt32(h, this.castsThisRun);
    h = fnvMixInt32(h, hand.length);
    h = fnvMixInt32(h, this.cardEngine.getDrawPileCount());
    h = fnvMixInt32(h, this.cardEngine.getDiscardPileCount());
    h = fnvMixInt32(
      h,
      Math.round(this.cardEngine.getCastCooldownRemaining() * 100),
    );
    h = fnvMixInt32(h, Math.round(this.cardEngine.getDrawProgress() * 1000));
    for (let i = 0; i < hand.length; i++) {
      h = fnvMixCard(h, hand[i]);
    }
    if (this.cardEngine instanceof CardEngine) {
      const deckState = this.cardEngine.getState();
      for (let i = 0; i < deckState.drawPile.length; i++) {
        h = fnvMixCard(h, deckState.drawPile[i]);
      }
      for (let i = 0; i < deckState.discardPile.length; i++) {
        h = fnvMixCard(h, deckState.discardPile[i]);
      }
    }
    const ce = this.cardEngine as { getDeterminismHash?: () => number };
    if (typeof ce.getDeterminismHash === 'function') {
      h = fnvMixInt32(h, ce.getDeterminismHash() >>> 0);
    }

    h = fnvMixInt32(h, this.enemies.length);
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      h = fnvMixInt32(h, e.id);
      h = fnvMixString(h, e.kind);
      h = fnvMixInt32(h, e.elite ? 1 : 0);
      h = fnvMixInt32(h, e.affixes.length);
      for (let a = 0; a < e.affixes.length; a++) {
        h = fnvMixInt32(h, e.affixes[a].length);
        h = fnvMixString(h, e.affixes[a]);
      }
      h = fnvMixInt32(h, Math.round(e.x * 100));
      h = fnvMixInt32(h, Math.round(e.y * 100));
      h = fnvMixInt32(h, Math.round(e.hp * 100));
      h = fnvMixInt32(h, aiStateToCode(e.aiState));
      h = fnvMixInt32(h, Math.round(e.aiTimer * 100));
      h = fnvMixInt32(h, Math.round(e.facingAngle * 100));
      h = fnvMixInt32(h, Math.round(e.hasteTimer * 100));
      h = fnvMixInt32(h, Math.round(e.slowTimer * 100));
      h = fnvMixInt32(h, Math.round(e.slowFactor * 1000));
      h = fnvMixInt32(h, Math.round(e.frozenTimer * 100));
      h = fnvMixInt32(h, Math.round(e.burnTimer * 100));
      h = fnvMixInt32(h, Math.round(e.burnDps * 100));
      h = fnvMixInt32(h, Math.round(e.burnTickAccum * 1000));
      h = fnvMixInt32(h, e.contagiousBurn ? 1 : 0);
      h = fnvMixInt32(h, Math.round(e.knockVx * 100));
      h = fnvMixInt32(h, Math.round(e.knockVy * 100));
      h = fnvMixInt32(h, Math.round(e.telegraphRadius * 100));
      h = fnvMixInt32(h, Math.round(e.chargeDirX * 1000));
      h = fnvMixInt32(h, Math.round(e.chargeDirY * 1000));
      h = fnvMixInt32(h, e.reflectHitCount);
      h = fnvMixInt32(h, Math.round(e.reflectCooldown * 1000));
      if (e.reflectSilenceTimer !== undefined && e.reflectSilenceTimer > 0) {
        h = fnvMixInt32(h, Math.round(e.reflectSilenceTimer * 1000));
      }
      if (e.armorBreakTimer !== undefined && e.armorBreakTimer > 0) {
        h = fnvMixInt32(h, Math.round(e.armorBreakTimer * 1000));
      }
      if (e.isVanguard) {
        h = fnvMixInt32(h, 1);
        h = fnvMixInt32(h, Math.round((e.barrageCooldown ?? 0) * 100));
      }
      if (e.isBoss) {
        h = fnvMixInt32(h, e.bossPhase ?? 0);
        h = fnvMixInt32(h, e.bossPatternIdx ?? 0);
        h = fnvMixInt32(h, e.bossPhaseLockUsed ? 1 : 0);
        h = fnvMixInt32(h, Math.round((e.bossAnimTime ?? 0) * 100));
        h = fnvMixString(h, this.bossRuntime.attackKind);
        h = fnvMixInt32(h, Math.round(this.bossRuntime.lockedAimAngle * 1000));
        h = fnvMixInt32(h, Math.round(this.bossRuntime.phaseTransitionTimer * 100));
        h = fnvMixInt32(h, Math.round(this.bossRuntime.secondWaveTimer * 100));
        h = fnvMixInt32(h, this.bossRuntime.secondWaveCount);
        h = fnvMixInt32(h, Math.round(this.bossRuntime.secondWaveAngle * 1000));
        h = fnvMixInt32(h, this.bossRuntime.aimLines.length);
        if (e.kind === PAPER_JUDGE_ID) {
          h = fnvMixInt32(h, Math.round(this.bossRuntime.exposeTimer * 1000));
          if (this.resolvedRunModifiers.bossHighLampVariant) {
            h = fnvMixInt32(h, Math.round(this.bossRuntime.verdictSealTimer * 1000));
            h = fnvMixInt32(h, Math.round(this.bossRuntime.verdictSealResidualTimer * 1000));
            h = fnvMixInt32(h, Math.round(this.bossRuntime.verdictSealX * 100));
            h = fnvMixInt32(h, Math.round(this.bossRuntime.verdictSealY * 100));
            h = fnvMixInt32(h, this.bossRuntime.verdictSealActive ? 1 : 0);
            h = fnvMixInt32(h, this.bossRuntime.verdictZones.length);
          }
        }
        if (e.kind === THOUSAND_LANTERNS_ID) {
          h = fnvMixInt32(h, Math.round(this.bossRuntime.exposeTimer * 1000));
          h = fnvMixInt32(h, Math.round(this.lanternPillarAngle * 1000));
          h = fnvMixInt32(h, this.lanternPillarPairToggle);
          h = fnvMixInt32(h, Math.round(this.lanternCrossbeamTargetX * 100));
          h = fnvMixInt32(h, Math.round(this.lanternCrossbeamTargetY * 100));
          h = fnvMixInt32(h, Math.round(this.lanternCrossbeamWave2Timer * 1000));
          h = fnvMixInt32(h, Math.round(this.lanternCrossbeamWave2Offset * 1000));
          h = fnvMixInt32(h, Math.round(this.lanternRingWave2Timer * 1000));
          h = fnvMixInt32(h, Math.round(this.lanternRingWave2Angle * 1000));
          h = fnvMixInt32(h, this.lanternPillars.length);
          for (let pi = 0; pi < this.lanternPillars.length; pi++) {
            const pil = this.lanternPillars[pi];
            h = fnvMixInt32(h, Math.round(pil.x * 100));
            h = fnvMixInt32(h, Math.round(pil.y * 100));
            h = fnvMixInt32(h, pil.lit ? 1 : 0);
            h = fnvMixInt32(h, Math.round(pil.chargeProgress * 1000));
          }
          h = fnvMixInt32(h, this.lanternZones.length);
          for (let zi = 0; zi < this.lanternZones.length; zi++) {
            const z = this.lanternZones[zi];
            h = fnvMixInt32(h, Math.round(z.x * 100));
            h = fnvMixInt32(h, Math.round(z.y * 100));
            h = fnvMixInt32(h, Math.round(z.radius * 10));
            h = fnvMixInt32(h, Math.round(z.progress * 1000));
            h = fnvMixInt32(h, z.active ? 1 : 0);
            h = fnvMixInt32(h, Math.round((this.lanternZoneTimers[zi] ?? 0) * 1000));
          }
          if (this.resolvedRunModifiers.bossHighLampVariant) {
            h = fnvMixInt32(h, this.lanternPillarSpinDir === 1 ? 1 : -1);
            h = fnvMixInt32(h, this.lanternCarouselWavesRemaining);
            h = fnvMixInt32(h, Math.round(this.lanternCarouselWaveTimer * 1000));
            h = fnvMixInt32(h, this.lanternCarouselWaveIndex);
            h = fnvMixInt32(h, Math.round(this.lanternExposeDuration * 1000));
          }
        } else if (e.kind === INK_SEA_LORD_ID) {
          h = fnvMixInt32(h, e.bossPhase3LockUsed ? 1 : 0);
          h = fnvMixInt32(h, Math.round(this.bossRuntime.exposeTimer * 1000));
          h = fnvMixInt32(h, Math.round(this.inkSeaInset * 100));
          h = fnvMixInt32(h, Math.round(this.inkSeaTargetInset * 100));
          h = fnvMixInt32(h, Math.round(this.inkSeaTickAccum * 1000));
          if (this.inkSeaOvertimeSec > 0) {
            h = fnvMixInt32(h, Math.round(this.inkSeaOvertimeSec * 1000));
          }
          h = fnvMixInt32(h, this.inkSeaEdgeToggle);
          h = fnvMixInt32(h, Math.round(this.inkCrossTargetX * 100));
          h = fnvMixInt32(h, Math.round(this.inkCrossTargetY * 100));
          h = fnvMixInt32(h, Math.round(this.inkCrossWave2Timer * 1000));
          h = fnvMixInt32(h, Math.round(this.inkCrossWave2Offset * 1000));
          h = fnvMixInt32(h, this.inkVortexWavesRemaining);
          h = fnvMixInt32(h, Math.round(this.inkVortexWaveTimer * 1000));
          h = fnvMixInt32(h, Math.round(this.inkVortexWaveAngle * 1000));
          for (let ai = 0; ai < this.bossRuntime.aimLines.length; ai++) {
            const ln = this.bossRuntime.aimLines[ai];
            h = fnvMixInt32(h, Math.round(ln.x1 * 10));
            h = fnvMixInt32(h, Math.round(ln.y1 * 10));
            h = fnvMixInt32(h, Math.round(ln.x2 * 10));
            h = fnvMixInt32(h, Math.round(ln.y2 * 10));
            h = fnvMixInt32(h, Math.round(ln.progress * 1000));
          }
          h = fnvMixInt32(h, this.inkSeaZones.length);
          for (let zi = 0; zi < this.inkSeaZones.length; zi++) {
            const z = this.inkSeaZones[zi];
            h = fnvMixInt32(h, Math.round(z.x * 100));
            h = fnvMixInt32(h, Math.round(z.y * 100));
            h = fnvMixInt32(h, Math.round(z.radius * 10));
            h = fnvMixInt32(h, Math.round(z.progress * 1000));
            h = fnvMixInt32(h, z.active ? 1 : 0);
            h = fnvMixInt32(h, Math.round((this.inkSeaZoneTimers[zi] ?? 0) * 1000));
          }
          if (this.resolvedRunModifiers.bossHighLampVariant) {
            h = fnvMixInt32(h, this.inkSealCollapseCounter);
            h = fnvMixInt32(
              h,
              this.inkSealSafeMode === 'inner_safe'
                ? 1
                : this.inkSealSafeMode === 'outer_safe'
                  ? 2
                  : 0,
            );
            h = fnvMixInt32(h, Math.round(this.inkSealResidualTimer * 1000));
            h = fnvMixInt32(h, this.inkSealExposeBonusActive ? 1 : 0);
            h = fnvMixInt32(h, Math.round(this.inkSeaExposeDuration * 1000));
          }
        }
      }
    }

    if (this.emberDetonateMarks.size > 0) {
      const markedIds = Array.from(this.emberDetonateMarks.keys()).sort(
        (a, b) => a - b,
      );
      h = fnvMixInt32(h, markedIds.length);
      for (let i = 0; i < markedIds.length; i++) {
        const eid = markedIds[i];
        const mark = this.emberDetonateMarks.get(eid)!;
        h = fnvMixInt32(h, eid);
        h = fnvMixInt32(h, Math.round(mark.radius * 10));
        h = fnvMixInt32(h, Math.round(mark.damage * 100));
      }
    }

    h = fnvMixInt32(h, this.projectiles.length);
    for (let i = 0; i < this.projectiles.length; i++) {
      const proj = this.projectiles[i];
      h = fnvMixInt32(h, proj.id);
      h = fnvMixInt32(h, proj.owner === 'player' ? 1 : 2);
      h = fnvMixInt32(h, Math.round(proj.x * 100));
      h = fnvMixInt32(h, Math.round(proj.y * 100));
      h = fnvMixInt32(h, proj.bouncesLeft);
      h = fnvMixInt32(h, proj.pierceLeft);
    }

    h = fnvMixInt32(h, this.orbitals.length);
    for (let i = 0; i < this.orbitals.length; i++) {
      const orb = this.orbitals[i];
      h = fnvMixInt32(h, orb.id);
      h = fnvMixInt32(h, Math.round(orb.angle * 1000));
    }

    if (this.orbitalHitMaps.size === 0) {
      h = fnvMixInt32(h, 0);
    } else {
      const orbIds = Array.from(this.orbitalHitMaps.keys()).sort((a, b) => a - b);
      h = fnvMixInt32(h, orbIds.length);
      for (let i = 0; i < orbIds.length; i++) {
        const orbId = orbIds[i];
        h = fnvMixInt32(h, orbId);
        const hitMap = this.orbitalHitMaps.get(orbId);
        if (!hitMap || hitMap.size === 0) {
          h = fnvMixInt32(h, 0);
        } else {
          const enemyIds = Array.from(hitMap.keys()).sort((a, b) => a - b);
          h = fnvMixInt32(h, enemyIds.length);
          for (let j = 0; j < enemyIds.length; j++) {
            const enemyId = enemyIds[j];
            h = fnvMixInt32(h, enemyId);
            h = fnvMixInt32(h, Math.round((hitMap.get(enemyId) ?? 0) * 1000));
          }
        }
      }
    }

    h = fnvMixInt32(h, this.hazards.length);
    for (let i = 0; i < this.hazards.length; i++) {
      const hz = this.hazards[i];
      h = fnvMixInt32(h, hz.id);
      h = fnvMixInt32(h, Math.round(hz.timer * 100));
    }

    h = fnvMixInt32(h, this.shockwaves.length);
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      h = fnvMixInt32(h, sw.id);
      h = fnvMixInt32(h, Math.round(sw.timer * 100));
    }

    h = fnvMixInt32(h, this.drops.length);
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      h = fnvMixInt32(h, d.id);
      h = fnvMixInt32(h, Math.round(d.x * 100));
      h = fnvMixInt32(h, Math.round(d.y * 100));
      h = fnvMixInt32(h, d.value);
    }

    return h >>> 0;
  }

  // --- Internal Step Subsystems ---

  private pruneRecentDashes(): void {
    const list = this.dashHistoryTicks;
    if (list.length === 0) return;
    const cutoff = this.tick - RECENT_DASH_WINDOW_TICKS;
    if (list[0] >= cutoff) return;
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i] >= cutoff) {
        list[write++] = list[i];
      }
    }
    list.length = write;
  }

  private updateCardDeckTick(dt: number): void {
    const handLimit = this.getCardEngineBaseHandLimit();
    // When autoDrawPaused (e.g. Night-1 onboarding hidden hand), pass drawSpeed=0 so castCooldownRemaining,
    // dashExpiryTimers & hookCooldowns continue ticking normally while timed draws stay completely frozen.
    const rawDrawSpeed =
      this.clearerBuffTimer > 0
        ? this.player.stats.drawSpeed * MIDGAME_CLEARER_DRAW_MULT
        : this.player.stats.drawSpeed;
    const effectiveDrawSpeed = this.autoDrawPaused
      ? 0
      : clamp(
          rawDrawSpeed,
          0.1,
          MAX_EFFECTIVE_DRAW_SPEED,
        );
    const res = this.cardEngine.tick(
      dt,
      effectiveDrawSpeed,
      handLimit,
      this.rng,
    );
    const burnedCards = res.burnedOutCards;
    const drawnCards = res.drawnCards;
    const hasBurnedArray = burnedCards !== undefined && burnedCards.length > 0;
    const hasDrawnArray = drawnCards !== undefined && drawnCards.length > 0;
    if (!hasBurnedArray && !res.burnedOut && !hasDrawnArray && !res.drawn) {
      return;
    }
    this.deckCacheDirty = true;
    if (hasBurnedArray) {
      for (let i = 0; i < burnedCards.length; i++) {
        this.handleCardBurnedOut(burnedCards[i], 0);
      }
    } else if (res.burnedOut) {
      this.handleCardBurnedOut(res.burnedOut, 0);
    }
    if (hasDrawnArray) {
      const handSize = this.cardEngine.getHand().length;
      for (let i = 0; i < drawnCards.length; i++) {
        this.events.emit({
          type: 'card_drawn',
          tick: this.tick,
          card: drawnCards[i],
          handSize,
        });
      }
    } else if (res.drawn) {
      this.events.emit({
        type: 'card_drawn',
        tick: this.tick,
        card: res.drawn,
        handSize: this.cardEngine.getHand().length,
      });
    }
  }

  private buildCardCastContext(): CardCastContext {
    const p = this.player;
    const missingHpPct =
      p.maxHp > 0 ? clamp((1 - p.hp / p.maxHp) * 100, 0, 100) : 0;
    const activeFormationNodes = this.formationState.nodes.length;
    return {
      night: this.night,
      inkDrops: this.inkDrops,
      killsThisRun: this.killsThisRun,
      walkerId: p.walkerId,
      wicks: this.wicks,
      manualLevels: this.manualLevels,
      frozenTargetCount: this.getFrozenTargetCount(),
      dashesRecently: this.dashHistoryTicks.length,
      thunderChainsContext: this.recentThunderChains,
      missingHpPct,
      ...(activeFormationNodes > 0
        ? {
            activeFormationNodes,
            enemiesInsideFormation: countEnemiesInFormation(
              this.enemies,
              this.formationState.nodes,
            ),
          }
        : {}),
    };
  }

  private tryCastSpell(indices: readonly number[]): void {
    const ctx = this.buildCardCastContext();
    const breakdown = this.cardEngine.cast(indices, ctx, this.rng);
    if (!breakdown) return;

    this.deckCacheDirty = true;
    if (this.cardEngine instanceof CardEngine) {
      this.wicks = this.cardEngine.getEquippedWicks().map((w) => ({ ...w }));
    }

    this.castsThisNight += 1;
    this.castsThisRun += 1;

    this.events.emit({
      type: 'spell_cast',
      tick: this.tick,
      breakdown,
    });

    if (breakdown.inkDropDelta !== 0) {
      this.inkDrops = Math.max(0, this.inkDrops + breakdown.inkDropDelta);
    }

    // Single-owner draw contract: CombatSim performs bonus draws & emits events once
    if (breakdown.bonusDrawCount > 0) {
      const handLimit = this.getCardEngineBaseHandLimit();
      const drawnRes = this.cardEngine.drawCards(
        breakdown.bonusDrawCount,
        handLimit,
        this.rng,
      );
      this.deckCacheDirty = true;
      this.emitCardDrawResults(drawnRes.drawn, drawnRes.burnedOut);
    }

    this.executeSpellLanding(breakdown);

    // Night 1 dedicated mechanic (Path B): casting any real poker hand (pair+) near a Guiding Lantern instantly ignites it
    if (
      this.night === 1 &&
      this.night1Lantern !== null &&
      breakdown.handType !== 'high_card'
    ) {
      const dx = this.player.x - this.night1Lantern.x;
      const dy = this.player.y - this.night1Lantern.y;
      if (dx * dx + dy * dy <= NIGHT1_LANTERN_CAST_RANGE_PX * NIGHT1_LANTERN_CAST_RANGE_PX) {
        this.igniteNight1Lantern();
      }
    }

    // Mid/late milestone mechanic (Path B): casting any non-high-card hand within 195px instantly ignites the Ink Wellspring
    if (
      this.inkWellspring !== null &&
      breakdown.handType !== 'high_card'
    ) {
      const dx = this.player.x - this.inkWellspring.x;
      const dy = this.player.y - this.inkWellspring.y;
      if (dx * dx + dy * dy <= INK_WELLSPRING_CAST_RANGE_PX * INK_WELLSPRING_CAST_RANGE_PX) {
        this.igniteInkWellspring();
      }
    }

    // Midgame dual lanterns (Path 3 — Breaker ONLY): casting any made hand (pair+) within 180px instantly ignites the Breaker Lantern
    if (
      this.dualLanternNodes.length > 0 &&
      breakdown.handType !== 'high_card'
    ) {
      const castRangeSq =
        MIDGAME_DUAL_LANTERN_CAST_RANGE_PX * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX;
      for (let i = 0; i < this.dualLanternNodes.length; i++) {
        const node = this.dualLanternNodes[i];
        if (node.kind !== 'breaker') continue;
        const dx = this.player.x - node.x;
        const dy = this.player.y - node.y;
        if (dx * dx + dy * dy <= castRangeSq) {
          this.igniteMidgameDualLantern('breaker');
          break;
        }
      }
    }
  }

  private executeSpellLanding(breakdown: ScoreBreakdown): void {
    const p = this.player;
    const mods = breakdown.spellModifiers;
    const rawAoeMult = mods?.aoeRadiusMult;
    const aoeMult =
      rawAoeMult !== undefined && Number.isFinite(rawAoeMult) && rawAoeMult > 0
        ? Math.min(MAX_SPELL_AOE_RADIUS_MULT, rawAoeMult)
        : 1.0;
    const rawFrozenMult = mods?.frozenTargetDamageMult;
    const frozenMult =
      rawFrozenMult !== undefined &&
      Number.isFinite(rawFrozenMult) &&
      rawFrozenMult > 0
        ? rawFrozenMult
        : 1.0;
    const chainBonus =
      (mods?.chainBonus ?? 0) + (WALKERS_BY_ID[p.walkerId]?.thunderChainBonus ?? 0);
    const burnBonus = mods?.burnDurationBonus ?? 0;
    const critBonus = mods?.critChanceBonus ?? 0;
    const rawLifestealBonus = mods?.lifestealBonus;
    const lifestealBonus =
      rawLifestealBonus !== undefined && Number.isFinite(rawLifestealBonus)
        ? rawLifestealBonus
        : 0;
    const chipsPerChain = mods?.chipsPerChain ?? 0;
    const emberDetonateKeystone = mods?.emberDetonateKeystone === true;
    const frostShatterKeystone = mods?.frostShatterKeystone === true;
    const thunderBounceKeystone = mods?.thunderBounceKeystone === true;
    const shadowOvercritKeystone = mods?.shadowOvercritKeystone === true;

    const fusion = breakdown.fusionType;
    const element = breakdown.primaryElement;
    const includesEmberSpell =
      fusion === 'ember_frost' ||
      fusion === 'ember_thunder' ||
      fusion === 'ember_shadow' ||
      (!fusion && element === 'ember');
    const includesFrostSpell =
      fusion === 'ember_frost' ||
      fusion === 'frost_thunder' ||
      fusion === 'frost_shadow' ||
      (!fusion && element === 'frost');
    const includesShadowSpell =
      fusion === 'ember_shadow' ||
      fusion === 'frost_shadow' ||
      fusion === 'thunder_shadow' ||
      (!fusion && element === 'shadow');
    const emberDetonateActive = emberDetonateKeystone && includesEmberSpell;
    const frostShatterActive = frostShatterKeystone && includesFrostSpell;
    const lifestealRate = Math.max(
      0,
      (includesShadowSpell ? 0.08 : 0) + lifestealBonus,
    );

    const metaMult = fusion
      ? FUSION_META[fusion].spellMultiplier
      : ELEMENT_META[element].spellMultiplier;
    const baseDamage =
      breakdown.finalScore *
      SPELL_SCORE_DAMAGE_SCALE *
      metaMult *
      clampDamagePct(p.stats.damagePct);

    const triggers = 1 + Math.max(0, breakdown.retriggerCount);
    const isMadeHandSpell = breakdown.handType !== 'high_card';
    // Capture enclosed formation targets BEFORE the main spell lands so overkilling
    // encircled enemies with the primary cast still credits `formation_detonated` & 八卦走马灯!
    const preCastFormationEnemies =
      this.isFormationMaster() &&
      isMadeHandSpell &&
      this.formationState.nodes.length > 0
        ? countEnemiesInFormation(this.enemies, this.formationState.nodes)
        : 0;
    let totalLifestealDamage = 0;
    let maxThunderHopsThisCast = -1;

    this.activeSpellCastBossCapActive = true;
    this.preCastBurnMarks.clear();
    this.emberDetonatedIds.clear();
    this.preCastFrozenIds.clear();
    this.frostShatteredIds.clear();
    this.pendingFrostShatters.length = 0;
    this.deferredKeystoneFrostFreezeBuf.length = 0;
    if (emberDetonateActive || frostShatterActive) {
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.hp <= 0) continue;
        if (emberDetonateActive && e.burnTimer > 0 && e.burnDps > 0) {
          this.preCastBurnMarks.set(e.id, {
            timer: e.burnTimer,
            dps: e.burnDps,
          });
        }
        if (frostShatterActive && e.frozenTimer > 0) {
          this.preCastFrozenIds.add(e.id);
        }
      }
    }

    try {
      for (let trig = 0; trig < triggers; trig++) {
        const nearest = this.enemyHash.queryNearest(
          p.x,
          p.y,
          460,
          true,
          isLiveEnemy,
        );
        const anchorX = nearest
          ? nearest.x
          : clamp(
              p.x + p.facingX * 125,
              this.arena.wallInset + 20,
              this.arena.width - this.arena.wallInset - 20,
            );
        const anchorY = nearest
          ? nearest.y
          : clamp(
              p.y + p.facingY * 125,
              this.arena.wallInset + 20,
              this.arena.height - this.arena.wallInset - 20,
            );

        if (fusion === 'ember_frost') {
          const radius = 230 * aoeMult;
          const appliedBurnDps = Math.max(4, baseDamage * 0.24);
          const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const isFrozen = e.frozenTimer > 0;
            const preBurnDps = e.burnDps;
            const mult = isFrozen ? 1.5 * frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              p.stats.critChance + critBonus,
              'ember',
              anchorX,
              anchorY,
              340,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
            if (frostShatterActive && dealt > 0) {
              this.tryQueueFrostShatter(e, dealt, aoeMult);
            }
            if (emberDetonateActive && dealt > 0 && e.hp > 0) {
              totalLifestealDamage += this.triggerEmberBurnDetonate(
                e,
                anchorX,
                anchorY,
                isMadeHandSpell,
              );
            }
            if (isFrozen) {
              e.frozenTimer = 0;
            }
            this.applySlowToEnemy(e, 3.0, 0.5);
            this.applyBurnToEnemy(
              e,
              2.5 + burnBonus,
              appliedBurnDps,
              false,
            );
            if (emberDetonateActive) {
              this.markEmberDetonateOnDeath(e, aoeMult, preBurnDps, appliedBurnDps);
            }
          }
          this.pushSpellVisual(
            breakdown,
            anchorX,
            anchorY,
            anchorX,
            anchorY,
            radius,
            [],
            0.58,
          );
        } else if (fusion === 'ember_thunder') {
          const maxHops = 3 + chainBonus;
          const hopRadius = 110 * aoeMult;
          const chain = this.runThunderChain(
            maxHops,
            280,
            baseDamage * 0.9,
            p.stats.critChance + critBonus,
            chipsPerChain,
            breakdown.finalChips,
            'thunder',
            (struck, baseHopDmg, hopDealt) => {
              const appliedBurnDps = Math.max(4, baseHopDmg * 0.25);
              if (emberDetonateActive) {
                const struckPreBurnDps = struck.burnDps;
                if (hopDealt > 0 && struck.hp > 0) {
                  totalLifestealDamage += this.triggerEmberBurnDetonate(
                    struck,
                    struck.x,
                    struck.y,
                    isMadeHandSpell,
                  );
                }
                this.applyBurnToEnemy(
                  struck,
                  3.0 + burnBonus,
                  appliedBurnDps,
                  false,
                );
                this.markEmberDetonateOnDeath(
                  struck,
                  aoeMult,
                  struckPreBurnDps,
                  appliedBurnDps,
                );
              }
              const blastHits = this.querySortedLiveEnemies(
                struck.x,
                struck.y,
                hopRadius,
              );
              for (let b = 0; b < blastHits.length; b++) {
                const target = blastHits[b];
                let preBurnDps = 0;
                if (target.id !== struck.id) {
                  preBurnDps = target.burnDps;
                  const splashMult = target.frozenTimer > 0 ? frozenMult : 1.0;
                  const dealt = this.dealSpellDamage(
                    target,
                    baseHopDmg * 0.55 * splashMult,
                    p.stats.critChance + critBonus,
                    'ember',
                    struck.x,
                    struck.y,
                    180,
                    shadowOvercritKeystone,
                    isMadeHandSpell,
                  );
                  totalLifestealDamage += dealt;
                  if (emberDetonateActive && dealt > 0 && target.hp > 0) {
                    totalLifestealDamage += this.triggerEmberBurnDetonate(
                      target,
                      struck.x,
                      struck.y,
                      isMadeHandSpell,
                    );
                  }
                }
                this.applyBurnToEnemy(
                  target,
                  3.0 + burnBonus,
                  appliedBurnDps,
                  false,
                );
                if (emberDetonateActive && target.id !== struck.id) {
                  this.markEmberDetonateOnDeath(
                    target,
                    aoeMult,
                    preBurnDps,
                    appliedBurnDps,
                  );
                }
              }
            },
            frozenMult,
            thunderBounceKeystone,
            shadowOvercritKeystone,
            isMadeHandSpell,
          );
          totalLifestealDamage += chain.totalDamage;
          if (chain.hopsExecuted > maxThunderHopsThisCast) {
            maxThunderHopsThisCast = chain.hopsExecuted;
            this.recentThunderChains = maxThunderHopsThisCast;
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            chain.lastX,
            chain.lastY,
            hopRadius,
            chain.points,
            0.52,
          );
        } else if (fusion === 'ember_shadow') {
          const radius = 185 * aoeMult;
          const rawCritChance = p.stats.critChance + 0.25 + critBonus;
          const appliedBurnDps = Math.max(5, baseDamage * 0.3);
          const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const preBurnDps = e.burnDps;
            const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              rawCritChance,
              'ember',
              anchorX,
              anchorY,
              210,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
            if (emberDetonateActive && dealt > 0 && e.hp > 0) {
              totalLifestealDamage += this.triggerEmberBurnDetonate(
                e,
                anchorX,
                anchorY,
                isMadeHandSpell,
              );
            }
            this.applyBurnToEnemy(
              e,
              3.5 + burnBonus,
              appliedBurnDps,
              true,
            );
            if (emberDetonateActive) {
              this.markEmberDetonateOnDeath(e, aoeMult, preBurnDps, appliedBurnDps);
            }
          }
          this.pushSpellVisual(
            breakdown,
            anchorX,
            anchorY,
            anchorX,
            anchorY,
            radius,
            [],
            0.56,
          );
        } else if (fusion === 'frost_thunder') {
          const maxHops = 3 + chainBonus;
          const hopRadius = 90 * aoeMult;
          this.deferredFrostSplashFreezeBuf.length = 0;
          let chain: {
            points: Vec2[];
            totalDamage: number;
            lastX: number;
            lastY: number;
            hopsExecuted: number;
          };
          try {
            chain = this.runThunderChain(
              maxHops,
              280,
              baseDamage,
              p.stats.critChance + critBonus,
              chipsPerChain,
              breakdown.finalChips,
              'frost',
              (struck, baseHopDmg, hopDealt) => {
                if (frostShatterActive && hopDealt > 0) {
                  this.tryQueueFrostShatter(struck, hopDealt, aoeMult);
                }
                this.applySlowToEnemy(struck, 3.5, 0.45);
                this.applyFreezeToEnemy(struck, 1.8);
                const splashHits = this.querySortedLiveEnemies(
                  struck.x,
                  struck.y,
                  hopRadius,
                );
                for (let s = 0; s < splashHits.length; s++) {
                  const target = splashHits[s];
                  if (target.id === struck.id || target.hp <= 0) continue;
                  const splashMult = target.frozenTimer > 0 ? 1.35 * frozenMult : 1.0;
                  const dealt = this.dealSpellDamage(
                    target,
                    baseHopDmg * 0.45 * splashMult,
                    p.stats.critChance + critBonus,
                    'frost',
                    struck.x,
                    struck.y,
                    110,
                    shadowOvercritKeystone,
                    isMadeHandSpell,
                  );
                  totalLifestealDamage += dealt;
                  if (frostShatterActive && dealt > 0) {
                    this.tryQueueFrostShatter(target, dealt, aoeMult);
                  }
                  this.applySlowToEnemy(target, 3.0, 0.45);
                  if (target.hp > 0) {
                    this.deferredFrostSplashFreezeBuf.push(target);
                  }
                }
              },
              1.35 * frozenMult,
              thunderBounceKeystone,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            for (let i = 0; i < this.deferredFrostSplashFreezeBuf.length; i++) {
              const t = this.deferredFrostSplashFreezeBuf[i];
              if (t.hp > 0) {
                this.applyFreezeToEnemy(t, 0.75);
              }
            }
          } finally {
            this.deferredFrostSplashFreezeBuf.length = 0;
          }
          totalLifestealDamage += chain.totalDamage;
          if (chain.hopsExecuted > maxThunderHopsThisCast) {
            maxThunderHopsThisCast = chain.hopsExecuted;
            this.recentThunderChains = maxThunderHopsThisCast;
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            chain.lastX,
            chain.lastY,
            hopRadius,
            chain.points,
            0.52,
          );
        } else if (fusion === 'frost_shadow') {
          const radius = 215 * aoeMult;
          const rawCritChance = p.stats.critChance + 0.25 + critBonus;
          const hits = this.querySortedLiveEnemies(p.x, p.y, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              rawCritChance,
              'shadow',
              p.x,
              p.y,
              190,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
            if (frostShatterActive && dealt > 0) {
              this.tryQueueFrostShatter(e, dealt, aoeMult);
            }
            this.applySlowToEnemy(e, 3.5, 0.45);
            this.applyFreezeToEnemy(e, 2.0);
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            anchorX,
            anchorY,
            radius,
            [],
            0.58,
          );
        } else if (fusion === 'thunder_shadow') {
          const maxHops = 3 + chainBonus;
          const rawCritChance = p.stats.critChance + 0.3 + critBonus;
          const chain = this.runThunderChain(
            maxHops,
            300,
            baseDamage,
            rawCritChance,
            chipsPerChain,
            breakdown.finalChips,
            'shadow',
            undefined,
            frozenMult,
            thunderBounceKeystone,
            shadowOvercritKeystone,
            isMadeHandSpell,
          );
          totalLifestealDamage += chain.totalDamage;
          if (chain.hopsExecuted > maxThunderHopsThisCast) {
            maxThunderHopsThisCast = chain.hopsExecuted;
            this.recentThunderChains = maxThunderHopsThisCast;
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            chain.lastX,
            chain.lastY,
            110,
            chain.points,
            0.5,
          );
        } else if (element === 'ember') {
          const radius = 175 * aoeMult;
          const appliedBurnDps = Math.max(4, baseDamage * 0.28);
          const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const preBurnDps = e.burnDps;
            const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              p.stats.critChance + critBonus,
              'ember',
              anchorX,
              anchorY,
              220,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
            if (emberDetonateActive && dealt > 0 && e.hp > 0) {
              totalLifestealDamage += this.triggerEmberBurnDetonate(
                e,
                anchorX,
                anchorY,
                isMadeHandSpell,
              );
            }
            this.applyBurnToEnemy(
              e,
              3.0 + burnBonus,
              appliedBurnDps,
              false,
            );
            if (emberDetonateActive) {
              this.markEmberDetonateOnDeath(e, aoeMult, preBurnDps, appliedBurnDps);
            }
          }
          this.pushSpellVisual(
            breakdown,
            anchorX,
            anchorY,
            anchorX,
            anchorY,
            radius,
            [],
            0.54,
          );
        } else if (element === 'frost') {
          const radius = 215 * aoeMult;
          const hits = this.querySortedLiveEnemies(p.x, p.y, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              p.stats.critChance + critBonus,
              'frost',
              p.x,
              p.y,
              170,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
            if (frostShatterActive && dealt > 0) {
              this.tryQueueFrostShatter(e, dealt, aoeMult);
            }
            this.applySlowToEnemy(e, 3.5, 0.45);
            this.applyFreezeToEnemy(e, 1.6);
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            anchorX,
            anchorY,
            radius,
            [],
            0.58,
          );
        } else if (element === 'thunder') {
          const maxHops = 3 + chainBonus;
          const chain = this.runThunderChain(
            maxHops,
            280,
            baseDamage,
            p.stats.critChance + critBonus,
            chipsPerChain,
            breakdown.finalChips,
            'thunder',
            undefined,
            frozenMult,
            thunderBounceKeystone,
            shadowOvercritKeystone,
            isMadeHandSpell,
          );
          totalLifestealDamage += chain.totalDamage;
          if (chain.hopsExecuted > maxThunderHopsThisCast) {
            maxThunderHopsThisCast = chain.hopsExecuted;
            this.recentThunderChains = maxThunderHopsThisCast;
          }
          this.pushSpellVisual(
            breakdown,
            p.x,
            p.y,
            chain.lastX,
            chain.lastY,
            100,
            chain.points,
            0.48,
          );
        } else {
          const radius = 165 * aoeMult;
          const rawCritChance = p.stats.critChance + 0.25 + critBonus;
          const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
          for (let i = 0; i < hits.length; i++) {
            const e = hits[i];
            const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
            const dealt = this.dealSpellDamage(
              e,
              baseDamage * mult,
              rawCritChance,
              'shadow',
              anchorX,
              anchorY,
              210,
              shadowOvercritKeystone,
              isMadeHandSpell,
            );
            totalLifestealDamage += dealt;
          }
          this.pushSpellVisual(
            breakdown,
            anchorX,
            anchorY,
            anchorX,
            anchorY,
            radius,
            [],
            0.52,
          );
        }
      }

      if (this.pendingFrostShatters.length > 0) {
        totalLifestealDamage += this.resolvePendingFrostShatters(isMadeHandSpell);
      }

      if (
        this.isFormationMaster() &&
        shouldHandDetonateFormation(breakdown.handType) &&
        this.formationState.nodes.length > 0
      ) {
        totalLifestealDamage += this.detonateFormationArray(
          breakdown,
          baseDamage,
          p.stats.critChance + critBonus,
          frozenMult,
          shadowOvercritKeystone,
          preCastFormationEnemies,
        );
      }
    } finally {
      this.activeSpellCastBossCapActive = false;
      this.preCastBurnMarks.clear();
      this.emberDetonatedIds.clear();
      this.preCastFrozenIds.clear();
      this.frostShatteredIds.clear();
      this.pendingFrostShatters.length = 0;
      this.frostShatterQueryBuf.length = 0;
      this.deferredKeystoneFrostFreezeBuf.length = 0;
    }

    if (totalLifestealDamage > 0 && lifestealRate > 0 && p.hp > 0 && p.hp < p.maxHp) {
      const maxHeal = p.maxHp * 0.15;
      const heal = Math.round(Math.min(maxHeal, totalLifestealDamage * lifestealRate));
      if (heal > 0) {
        p.hp = Math.min(p.maxHp, p.hp + heal);
      }
    }
  }

  /**
   * Detonate active Ink Array stakes for Walker #7 「阵图师」 on made-hand casts.
   * Executes inside `activeSpellCastBossCapActive = true` so Boss single-cast damage
   * strictly shares the existing 35% cap across main spell + array follow-up.
   */
  private detonateFormationArray(
    breakdown: ScoreBreakdown,
    baseDamage: number,
    critChance: number,
    frozenMult: number,
    shadowOvercritKeystone: boolean,
    preCastFormationEnemies = 0,
  ): number {
    const nodes = this.formationState.nodes;
    const nodeCount = nodes.length;
    if (nodeCount <= 0) return 0;

    const bonusMult = breakdown.spellModifiers?.formationDetonateBonusMult ?? 0;
    const keepNodes = breakdown.spellModifiers?.formationKeepNodes ?? 0;
    const detMult = computeFormationDetonateDamageMult(nodeCount, bonusMult);
    if (detMult <= 0) return 0;

    const centroid = computeFormationCentroid(nodes);
    const hits = this.formationHitBuf;
    hits.length = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!(e.hp > 0)) continue;
      if (isEnemyHitByFormation(e.x, e.y, e.radius, nodes)) {
        hits.push(e);
      }
    }
    if (hits.length > 1) {
      hits.sort(compareEnemyById);
    }

    // Consume stakes BEFORE applying damage (re-entrancy safe)
    const { detonatedNodes } = consumeFormationNodesOnDetonate(
      this.formationState,
      keepNodes,
    );

    let totalDealt = 0;
    let enemiesHit = 0;
    const elem = breakdown.primaryElement;
    try {
      for (let i = 0; i < hits.length; i++) {
        const e = hits[i];
        if (!(e.hp > 0)) continue;
        const fMult = e.frozenTimer > 0 ? frozenMult : 1.0;
        const dealt = this.dealSpellDamage(
          e,
          baseDamage * detMult * fMult,
          critChance,
          elem,
          centroid.x,
          centroid.y,
          nodeCount >= 2 ? 240 : 160,
          shadowOvercritKeystone,
          true,
        );
        if (dealt > 0) {
          totalDealt += dealt;
          enemiesHit += 1;
          if (nodeCount >= 2 && e.hp > 0) {
            // 「墨阵暂缚」: 2+ stake detonation briefly binds surviving targets (30% slow = 0.70x speed)
            this.applySlowToEnemy(e, nodeCount >= 3 ? 1.8 : 1.2, 0.7);
          }
        }
      }
    } finally {
      hits.length = 0;
    }

    const effectiveEnemiesHit = Math.max(enemiesHit, preCastFormationEnemies);

    if (this.formationDetonations.length >= 6) {
      this.formationDetonations.shift();
    }
    this.formationDetonations.push({
      id: this.nextFormationDetonationId++,
      nodes: detonatedNodes.map((n) => ({ x: n.x, y: n.y })),
      centroidX: centroid.x,
      centroidY: centroid.y,
      element: elem,
      enemiesHit: effectiveEnemiesHit,
      timer: 0.42,
      duration: 0.42,
    });

    const detEv: SimEvent = {
      type: 'formation_detonated',
      tick: this.tick,
      nodeCount,
      enemiesHit: effectiveEnemiesHit,
      x: centroid.x,
      y: centroid.y,
      element: elem,
    };
    this.events.emit(detEv);
    this.forwardCombatEventToCards(detEv);

    return totalDealt;
  }

  private querySortedLiveEnemies(
    x: number,
    y: number,
    radius: number,
    buf: EnemyEntity[] = this.sortedLiveBuf,
  ): EnemyEntity[] {
    const out = this.enemyHash.queryCircle(x, y, radius, buf, true);
    let write = 0;
    for (let i = 0; i < out.length; i++) {
      const e = out[i];
      if (e.hp > 0) {
        out[write++] = e;
      }
    }
    out.length = write;
    if (write > 1) {
      out.sort(compareEnemyById);
    }
    return out;
  }

  /**
   * Unified damage pipeline handling:
   * - shadow_umbrella 130° frontal directional shield (70% reduction => 0.30x; bypassed by flanking & non-directional AoE/spells)
   * - resilient elite affix (non-crit damage ×0.75, +0.45 knockback resist)
   * - reflecting elite affix (counter-fires enemy projectile every 3 player projectile hits)
   */
  private applyDamageToEnemy(
    enemy: EnemyEntity,
    rawDamage: number,
    opts: DamageEnemyOpts,
  ): number {
    if (enemy.hp <= 0) return 0;

    let dmg = rawDamage;
    const isArmorBroken =
      !enemy.isBoss &&
      enemy.armorBreakTimer !== undefined &&
      enemy.armorBreakTimer > 0;

    // 1. Shadow Umbrella frontal 130° shield blocks directional hits from its front cone (bypassed when armor-broken)
    if (!isArmorBroken && opts.directional && enemy.kind === 'shadow_umbrella') {
      const incomingAngle = Math.atan2(opts.fromY - enemy.y, opts.fromX - enemy.x);
      const diff = Math.abs(normalizeAngle(incomingAngle - enemy.facingAngle));
      if (diff <= SHADOW_UMBRELLA_SHIELD_HALF_RAD) {
        dmg *= SHADOW_UMBRELLA_SHIELD_DAMAGE_MULT;
      }
    }

    // 2. Resilient elite affix reduces non-critical incoming damage by 25% (bypassed when armor-broken)
    const hasAffixes = enemy.affixes.length > 0;
    const isResilient = hasAffixes && enemy.affixes.includes('resilient');
    if (!isArmorBroken && !opts.crit && isResilient) {
      dmg *= 0.75;
    }

    // 2a. Breaker Lantern armor-break vulnerability (+25% damage on non-Boss targets)
    if (isArmorBroken) {
      dmg *= MIDGAME_BREAKER_VULN_MULT;
    }

    let amount: number;
    let triggeredBossPhase = 0;
    if (enemy.isBoss) {
      let bossBudgetCap: number | undefined;
      if (this.activeSpellCastBossCapActive) {
        const capFrac =
          enemy.kind === INK_SEA_LORD_ID
            ? INK_SEA_LORD_SINGLE_HIT_CAP_FRAC
            : enemy.kind === THOUSAND_LANTERNS_ID
              ? THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC
              : PAPER_JUDGE_SINGLE_HIT_CAP_FRAC;
        const singleCastCap = Math.max(1, Math.floor(enemy.maxHp * capFrac));
        const dealtSoFar = this.activeSpellCastBossDamage.get(enemy.id) ?? 0;
        const remainingBudget = singleCastCap - dealtSoFar;
        if (remainingBudget <= 0) {
          return 0;
        }
        bossBudgetCap = remainingBudget;
      }
      const bossRes = this.resolveActiveBossIncomingDamage(enemy, dmg, bossBudgetCap);
      if (bossRes.appliedDamage === 0 && bossRes.triggeredPhase === 0) {
        return 0;
      }
      amount = bossRes.appliedDamage;
      triggeredBossPhase = bossRes.triggeredPhase;
      if (this.activeSpellCastBossCapActive && amount > 0) {
        const prevDealt = this.activeSpellCastBossDamage.get(enemy.id) ?? 0;
        this.activeSpellCastBossDamage.set(enemy.id, prevDealt + amount);
      }
    } else {
      amount = Math.max(1, Math.round(dmg));
      enemy.hp -= amount;
    }
    enemy.hitFlashTimer = 0.11;

    if (opts.knockback > 0) {
      const resist = enemy.isBoss
        ? enemy.kind === INK_SEA_LORD_ID
          ? INK_SEA_LORD_KNOCKBACK_RESIST
          : enemy.kind === THOUSAND_LANTERNS_ID
            ? THOUSAND_LANTERNS_KNOCKBACK_RESIST
            : PAPER_JUDGE_KNOCKBACK_RESIST
        : clamp(
            getEnemyDef(enemy.kind as EnemyId).knockbackResist +
              (isResilient ? 0.45 : 0),
            0,
            0.95,
          );
      let strength = opts.knockback * (1 - resist);
      if (
        this.night >= MIDGAME_COUNTERPLAY_MIN_NIGHT &&
        enemy.kind === 'lantern_ghost' &&
        enemy.aiState === 'fuse' &&
        !enemy.isBoss
      ) {
        strength *= LANTERN_GHOST_FUSE_KNOCKBACK_MULT;
      }
      if (strength > 0) {
        const dx = enemy.x - opts.fromX;
        const dy = enemy.y - opts.fromY;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 1e-4 ? dx / dist : this.player.facingX;
        const ny = dist > 1e-4 ? dy / dist : this.player.facingY;
        enemy.knockVx += nx * strength;
        enemy.knockVy += ny * strength;
      }
    }

    if (amount > 0) {
      const dmgEv: SimEvent = {
        type: 'damage_dealt',
        tick: this.tick,
        enemyId: enemy.id,
        x: enemy.x,
        y: enemy.y,
        amount,
        crit: opts.crit,
        element: opts.element,
        isSpell: opts.isSpell,
      };
      this.events.emit(dmgEv);
      if (opts.crit) {
        this.forwardCombatEventToCards(dmgEv);
      }
    }

    if (triggeredBossPhase > 0) {
      this.emitBossPhaseChanged(enemy, triggeredBossPhase);
    }

    // 2b. Midgame counterplay (N8+): made-hand spells silence reflecting elites for 3.5s
    if (
      this.night >= MIDGAME_COUNTERPLAY_MIN_NIGHT &&
      opts.suppressReflecting === true &&
      !enemy.isBoss &&
      enemy.hp > 0 &&
      hasAffixes &&
      enemy.affixes.includes('reflecting')
    ) {
      const wasSilenced = (enemy.reflectSilenceTimer ?? 0) > 0;
      enemy.reflectSilenceTimer = REFLECT_SILENCE_DURATION_SEC;
      enemy.reflectHitCount = 0;
      if (!wasSilenced) {
        this.pushShockwave(
          'reflect_silenced',
          enemy.x,
          enemy.y,
          enemy.radius + 36,
          0.34,
          opts.element,
        );
      }
    }

    // 3. Reflecting elite affix: every 3rd player projectile hit fires a counter bullet at player
    if (
      opts.fromProjectile &&
      !opts.isReflectedProjectile &&
      hasAffixes &&
      enemy.hp > 0 &&
      !(enemy.reflectSilenceTimer !== undefined && enemy.reflectSilenceTimer > 0) &&
      enemy.affixes.includes('reflecting')
    ) {
      enemy.reflectHitCount += 1;
      if (
        enemy.reflectHitCount >= REFLECTING_HIT_THRESHOLD &&
        enemy.reflectCooldown <= 0
      ) {
        enemy.reflectHitCount = 0;
        enemy.reflectCooldown = REFLECTING_COOLDOWN_SEC;
        this.reflectedProjBuf.push({
          x: enemy.x,
          y: enemy.y,
          damage: Math.max(8, Math.round(enemy.contactDamage * 0.95)),
        });
      }
    }

    return amount;
  }

  private flushReflectedProjectiles(): void {
    if (this.reflectedProjBuf.length === 0) return;
    if (this.phase !== 'combat') {
      this.reflectedProjBuf.length = 0;
      return;
    }
    const p = this.player;
    for (let i = 0; i < this.reflectedProjBuf.length; i++) {
      const item = this.reflectedProjBuf[i];
      const dx = p.x - item.x;
      const dy = p.y - item.y;
      const dist = Math.hypot(dx, dy);
      const nx = dist > 1e-4 ? dx / dist : 1;
      const ny = dist > 1e-4 ? dy / dist : 0;
      const speed = 275;
      this.spawnProjectile({
        owner: 'enemy',
        x: item.x,
        y: item.y,
        vx: nx * speed,
        vy: ny * speed,
        radius: 7,
        damage: item.damage,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 2.2,
        maxLifetime: 2.2,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
    }
    this.reflectedProjBuf.length = 0;
  }

  private dealSpellDamage(
    enemy: EnemyEntity,
    rawDamage: number,
    critChance: number,
    element: ElementType,
    fromX: number,
    fromY: number,
    knockback: number,
    overcritKeystone = false,
    suppressReflecting = false,
  ): number {
    if (enemy.hp <= 0) return 0;
    const critParams = resolveSpellCritParams(critChance, overcritKeystone);
    const crit = this.rng.chance(critParams.effectiveCritChance);
    const scaled = rawDamage * (crit ? critParams.critMult : 1);
    // Spells are AoE / chain arcane effects that pierce shadow_umbrella's physical frontal shield
    return this.applyDamageToEnemy(enemy, scaled, {
      crit,
      element,
      isSpell: true,
      directional: false,
      fromX,
      fromY,
      knockback,
      suppressReflecting,
    });
  }

  private triggerEmberBurnDetonate(
    enemy: EnemyEntity,
    fromX: number,
    fromY: number,
    suppressReflecting = false,
  ): number {
    if (enemy.hp <= 0 || this.emberDetonatedIds.has(enemy.id)) {
      return 0;
    }
    const preBurn = this.preCastBurnMarks.get(enemy.id);
    if (!preBurn || preBurn.timer <= 0 || preBurn.dps <= 0) {
      return 0;
    }
    this.emberDetonatedIds.add(enemy.id);
    const detonateRaw =
      preBurn.dps *
      Math.min(preBurn.timer, EMBER_KEYSTONE_DETONATE_MAX_TIME_SEC) *
      EMBER_KEYSTONE_DETONATE_RATIO;
    if (!Number.isFinite(detonateRaw) || detonateRaw <= 0) {
      return 0;
    }
    return this.applyDamageToEnemy(enemy, detonateRaw, {
      crit: false,
      element: 'ember',
      isSpell: true,
      directional: false,
      fromX,
      fromY,
      knockback: 0,
      suppressReflecting,
    });
  }

  private markEmberDetonateOnDeath(
    enemy: EnemyEntity,
    aoeMult: number,
    preBurnDps: number,
    appliedBurnDps: number,
  ): void {
    if (enemy.isBoss || (enemy.hp > 0 && enemy.burnTimer <= 0)) return;
    const blastRadius = EMBER_KEYSTONE_DEATH_RADIUS_BASE * aoeMult;
    const burnStrength = Math.max(preBurnDps, enemy.burnDps, appliedBurnDps) * 1.25;
    const blastDamage = clamp(
      Math.max(enemy.maxHp * 0.45, burnStrength),
      EMBER_KEYSTONE_DEATH_DMG_MIN,
      EMBER_KEYSTONE_DEATH_DMG_MAX,
    );
    const existing = this.emberDetonateMarks.get(enemy.id);
    if (existing) {
      existing.radius = Math.min(
        EMBER_KEYSTONE_DEATH_RADIUS_BASE * MAX_SPELL_AOE_RADIUS_MULT,
        Math.max(existing.radius, blastRadius),
      );
      existing.damage = clamp(
        Math.max(existing.damage, blastDamage),
        EMBER_KEYSTONE_DEATH_DMG_MIN,
        EMBER_KEYSTONE_DEATH_DMG_MAX,
      );
    } else {
      this.emberDetonateMarks.set(enemy.id, {
        radius: blastRadius,
        damage: blastDamage,
      });
    }
  }

  private tryQueueFrostShatter(
    enemy: EnemyEntity,
    hitDamage: number,
    aoeMult: number,
  ): void {
    if (
      hitDamage <= 0 ||
      !this.preCastFrozenIds.has(enemy.id) ||
      this.frostShatteredIds.has(enemy.id)
    ) {
      return;
    }
    this.frostShatteredIds.add(enemy.id);
    const shatterDamage = hitDamage * FROST_KEYSTONE_SHATTER_DMG_RATIO;
    if (!Number.isFinite(shatterDamage) || shatterDamage <= 0) {
      return;
    }
    this.pendingFrostShatters.push({
      sourceId: enemy.id,
      x: enemy.x,
      y: enemy.y,
      radius: FROST_KEYSTONE_SHATTER_RADIUS_BASE * aoeMult,
      damage: shatterDamage,
    });
  }

  private resolvePendingFrostShatters(suppressReflecting = false): number {
    let totalDealt = 0;
    const shatters = this.pendingFrostShatters;
    if (shatters.length > 1) {
      shatters.sort((a, b) => a.sourceId - b.sourceId);
    }
    this.deferredKeystoneFrostFreezeBuf.length = 0;
    for (let i = 0; i < shatters.length; i++) {
      const sh = shatters[i];
      const hits = this.querySortedLiveEnemies(
        sh.x,
        sh.y,
        sh.radius,
        this.frostShatterQueryBuf,
      );
      for (let j = 0; j < hits.length; j++) {
        const target = hits[j];
        if (target.id === sh.sourceId || target.hp <= 0) continue;
        // Single-layer anti-recursion lock: shatter splash directly deals spell damage and never queues shatter
        const dealt = this.applyDamageToEnemy(target, sh.damage, {
          crit: false,
          element: 'frost',
          isSpell: true,
          directional: false,
          fromX: sh.x,
          fromY: sh.y,
          knockback: 90,
          suppressReflecting,
        });
        totalDealt += dealt;
        if (target.hp > 0) {
          this.deferredKeystoneFrostFreezeBuf.push(target);
        }
      }
      if (
        shouldEmitCappedKeystoneVfx(i, shatters.length, MAX_KEYSTONE_SECONDARY_VFX)
      ) {
        this.spellEffects.push({
          id: this.nextEntityId++,
          element: 'frost',
          fusionType: null,
          handType: 'high_card',
          finalChips: Math.round(sh.damage),
          finalMult: 1,
          finalScore: Math.round(sh.damage),
          x: sh.x,
          y: sh.y,
          targetX: sh.x,
          targetY: sh.y,
          radius: sh.radius,
          chainPoints: [],
          timer: 0.44,
          duration: 0.44,
        });
      }
    }
    const toFreeze = this.deferredKeystoneFrostFreezeBuf;
    if (toFreeze.length > 1) {
      toFreeze.sort(compareEnemyById);
    }
    for (let i = 0; i < toFreeze.length; i++) {
      const t = toFreeze[i];
      if (t.hp > 0) {
        this.applyFreezeToEnemy(t, FROST_KEYSTONE_SHATTER_FREEZE_SEC);
      }
    }
    toFreeze.length = 0;
    this.frostShatterQueryBuf.length = 0;
    shatters.length = 0;
    return totalDealt;
  }

  private canApplyStatusToEnemy(enemy: EnemyEntity): boolean {
    if (enemy.hp <= 0) return false;
    if (
      enemy.isBoss &&
      enemy.id === this.bossRuntime.enemyId &&
      this.bossRuntime.phaseTransitionTimer > 0
    ) {
      return false;
    }
    return true;
  }

  private applySlowToEnemy(
    enemy: EnemyEntity,
    durationSec: number,
    factor: number,
  ): void {
    if (!this.canApplyStatusToEnemy(enemy)) return;
    enemy.slowTimer = Math.max(enemy.slowTimer, durationSec);
    enemy.slowFactor = Math.min(enemy.slowFactor, factor);
  }

  private applyFreezeToEnemy(enemy: EnemyEntity, durationSec: number): void {
    if (!this.canApplyStatusToEnemy(enemy)) return;
    const capped = enemy.isBoss ? Math.min(durationSec, 0.35) : durationSec;
    enemy.frozenTimer = Math.max(enemy.frozenTimer, capped);
  }

  private applyBurnToEnemy(
    enemy: EnemyEntity,
    durationSec: number,
    dps: number,
    contagious: boolean,
  ): void {
    // Allow contagious ember_shadow burn to tag a just-slain non-boss carrier so processEnemyDeaths() spreads it
    const allowSlainContagious = contagious && !enemy.isBoss;
    if (!allowSlainContagious && !this.canApplyStatusToEnemy(enemy)) return;
    if (
      enemy.isBoss &&
      enemy.id === this.bossRuntime.enemyId &&
      this.bossRuntime.phaseTransitionTimer > 0
    ) {
      return;
    }
    enemy.burnTimer = Math.max(enemy.burnTimer, durationSec);
    enemy.burnDps = Math.max(enemy.burnDps, dps);
    if (contagious) {
      enemy.contagiousBurn = true;
    }
  }

  private runThunderChain(
    maxHops: number,
    hopRange: number,
    baseDamage: number,
    critChance: number,
    chipsPerChain: number,
    finalChips: number,
    element: ElementType,
    onEachHit?: (enemy: EnemyEntity, baseHopDmg: number, hopDealt: number) => void,
    frozenBonusMult = 1.0,
    allowBounce = false,
    overcritKeystone = false,
    suppressReflecting = false,
  ): {
    points: Vec2[];
    totalDamage: number;
    lastX: number;
    lastY: number;
    hopsExecuted: number;
  } {
    const p = this.player;
    const points: Vec2[] = [{ x: p.x, y: p.y }];
    this.chainVisitedIds.clear();
    this.chainLastHitId = -1;

    const safeMaxHops = Number.isFinite(maxHops)
      ? Math.max(0, Math.min(64, Math.floor(maxHops)))
      : 0;

    let curX = p.x;
    let curY = p.y;
    let totalDamage = 0;
    let hopsExecuted = 0;
    let lastHitId = -1;
    let lastHitEnemy: EnemyEntity | null = null;
    let bounceCount = 0;
    let bounceMult = 1.0;

    for (let hop = 0; hop < safeMaxHops; hop++) {
      const searchR = hop === 0 ? Math.max(360, hopRange) : hopRange;
      let target = this.enemyHash.queryNearest(
        curX,
        curY,
        searchR,
        true,
        this.isLiveUnvisitedEnemy,
      );
      let isBounceHop = false;
      let isSelfRebounce = false;

      if (!target && allowBounce && hopsExecuted > 0) {
        this.chainLastHitId = lastHitId;
        target = this.enemyHash.queryNearest(
          curX,
          curY,
          searchR,
          true,
          this.isLiveNotLastChainEnemy,
        );
        if (target) {
          isBounceHop = true;
        } else if (lastHitEnemy && lastHitEnemy.hp > 0) {
          target = lastHitEnemy;
          isBounceHop = true;
          isSelfRebounce = true;
        }
      }
      if (!target) break;

      if (isBounceHop) {
        bounceCount += 1;
        bounceMult *= THUNDER_KEYSTONE_BOUNCE_DECAY;
      }

      this.chainVisitedIds.add(target.id);
      lastHitId = target.id;
      lastHitEnemy = target;

      if (isSelfRebounce) {
        const arcR = Math.min(28, Math.max(12, target.radius * 0.55));
        const arcAngle = bounceCount * 2.0943951;
        points.push({
          x: target.x + Math.cos(arcAngle) * arcR,
          y: target.y + Math.sin(arcAngle) * arcR,
        });
      } else {
        points.push({ x: target.x, y: target.y });
      }

      const chainScale =
        chipsPerChain > 0
          ? 1 + (hop * chipsPerChain) / Math.max(1, finalChips)
          : 1;
      const baseHopDmg = baseDamage * chainScale * bounceMult;
      const frozenScale = target.frozenTimer > 0 ? frozenBonusMult : 1.0;
      const hopDmg = baseHopDmg * frozenScale;

      const dealt = this.dealSpellDamage(
        target,
        hopDmg,
        critChance,
        element,
        curX,
        curY,
        140,
        overcritKeystone,
        suppressReflecting,
      );
      totalDamage += dealt;
      if (onEachHit) {
        onEachHit(target, baseHopDmg, dealt);
      }

      curX = target.x;
      curY = target.y;
      hopsExecuted += 1;
    }

    this.chainLastHitId = -1;

    if (points.length === 1) {
      const endX = clamp(
        p.x + p.facingX * 190,
        this.arena.wallInset + 20,
        this.arena.width - this.arena.wallInset - 20,
      );
      const endY = clamp(
        p.y + p.facingY * 190,
        this.arena.wallInset + 20,
        this.arena.height - this.arena.wallInset - 20,
      );
      points.push({ x: endX, y: endY });
      curX = endX;
      curY = endY;
    }

    return { points, totalDamage, lastX: curX, lastY: curY, hopsExecuted };
  }

  private pushSpellVisual(
    breakdown: ScoreBreakdown,
    x: number,
    y: number,
    targetX: number,
    targetY: number,
    radius: number,
    chainPoints: Vec2[],
    duration: number,
  ): void {
    this.spellEffects.push({
      id: this.nextEntityId++,
      element: breakdown.primaryElement,
      fusionType: breakdown.fusionType,
      handType: breakdown.handType,
      finalChips: breakdown.finalChips,
      finalMult: breakdown.finalMult,
      finalScore: breakdown.finalScore,
      x,
      y,
      targetX,
      targetY,
      radius,
      chainPoints,
      timer: duration,
      duration,
    });
  }

  private pushShockwave(
    kind: ShockwaveKind,
    x: number,
    y: number,
    radius: number,
    duration: number,
    element?: ElementType,
    weaponTier?: WeaponTier,
  ): void {
    this.shockwaves.push({
      id: this.nextEntityId++,
      kind,
      x,
      y,
      radius,
      timer: duration,
      duration,
      element,
      ...(weaponTier !== undefined ? { weaponTier } : {}),
    });
  }

  private emitBossPhaseChanged(boss: EnemyEntity, phase: number): void {
    const isInkSea = boss.kind === INK_SEA_LORD_ID;
    const isLantern = boss.kind === THOUSAND_LANTERNS_ID;
    this.pushShockwave(
      'boss_phase_burst',
      boss.x,
      boss.y,
      isInkSea
        ? INK_SEA_LORD_PHASE_PUSH_RADIUS
        : isLantern
          ? THOUSAND_LANTERNS_PHASE_PUSH_RADIUS
          : 240,
      isInkSea ? 0.92 : isLantern ? 0.85 : 0.65,
    );
    const phaseEv: SimEvent = {
      type: 'boss_phase_changed',
      tick: this.tick,
      bossId: this.bossRuntime.bossId,
      phase,
    };
    this.events.emit(phaseEv);
    this.forwardCombatEventToCards(phaseEv);
  }

  private updateEnemyBurnDot(dt: number): void {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.burnTimer <= 0 || e.hp <= 0) continue;

      e.burnTimer = tickDownTimer(e.burnTimer, dt);
      e.burnTickAccum += dt;
      const burnEnded = e.burnTimer === 0;

      if (e.burnTickAccum + TIMER_EPS >= BURN_TICK_INTERVAL_SEC || burnEnded) {
        const elapsed = e.burnTickAccum;
        e.burnTickAccum = 0;
        if (e.burnDps > 0 && elapsed > 0) {
          const raw = e.burnDps * elapsed;
          const scaledRaw =
            e.affixes.length > 0 && e.affixes.includes('resilient')
              ? raw * 0.75
              : raw;
          let amount = 0;
          let triggeredBossPhase = 0;
          if (e.isBoss) {
            const bossRes = this.resolveActiveBossIncomingDamage(e, scaledRaw);
            amount = bossRes.appliedDamage;
            triggeredBossPhase = bossRes.triggeredPhase;
          } else {
            amount = Math.max(1, Math.round(scaledRaw));
            e.hp -= amount;
          }
          if (amount > 0) {
            e.hitFlashTimer = Math.max(e.hitFlashTimer, 0.05);
            const ev: SimEvent = {
              type: 'damage_dealt',
              tick: this.tick,
              enemyId: e.id,
              x: e.x,
              y: e.y,
              amount,
              crit: false,
              element: 'ember',
              isSpell: true,
              isDot: true,
            };
            this.events.emit(ev);
          }
          if (triggeredBossPhase > 0) {
            this.emitBossPhaseChanged(e, triggeredBossPhase);
          }
        }
        if (burnEnded && e.hp > 0) {
          e.burnDps = 0;
          e.contagiousBurn = false;
          if (this.emberDetonateMarks.size > 0) {
            this.emberDetonateMarks.delete(e.id);
          }
        }
      }
    }
  }

  private updatePlayerTimers(dt: number): void {
    const p = this.player;
    if (p.invulnTimer > 0) {
      p.invulnTimer = tickDownTimer(p.invulnTimer, dt);
    }
    if (p.hurtTimer > 0) {
      p.hurtTimer = tickDownTimer(p.hurtTimer, dt);
    }

    if (p.dashCharges < p.maxDashCharges) {
      p.dashRechargeTimer += dt;
      while (
        p.dashRechargeTimer + TIMER_EPS >= p.dashRechargeTime &&
        p.dashCharges < p.maxDashCharges
      ) {
        p.dashRechargeTimer -= p.dashRechargeTime;
        if (p.dashRechargeTimer <= TIMER_EPS) {
          p.dashRechargeTimer = 0;
        }
        p.dashCharges += 1;
      }
      if (p.dashCharges >= p.maxDashCharges) {
        p.dashRechargeTimer = 0;
      }
    }

    if (p.stats.hpRegen > 0 && p.hp > 0 && p.hp < p.maxHp) {
      p.regenCarry += p.stats.hpRegen * dt;
      if (p.regenCarry >= 1) {
        const heal = Math.floor(p.regenCarry);
        p.regenCarry -= heal;
        p.hp = Math.min(p.maxHp, p.hp + heal);
      }
    }

    if (this.formationState.nodes.length > 0) {
      tickFormationNodes(this.formationState, dt);
    }
  }

  private updatePlayerMovement(input: InputFrame, dt: number): void {
    const p = this.player;
    let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
    let my = Number.isFinite(input.moveY) ? input.moveY : 0;

    const lenSq = mx * mx + my * my;
    let hasMoveInput = false;
    let normX = 0;
    let normY = 0;

    if (lenSq > 1e-6) {
      hasMoveInput = true;
      const len = Math.sqrt(lenSq);
      normX = mx / len;
      normY = my / len;
      if (len > 1) {
        mx = normX;
        my = normY;
      }
      p.facingX = normX;
      p.facingY = normY;
    } else {
      mx = 0;
      my = 0;
    }

    // Edge-triggered dash
    if (input.dash && p.dashActiveTimer <= 0 && p.dashCharges > 0) {
      p.dashCharges -= 1;
      p.dashActiveTimer = DASH_DURATION_SEC;
      p.invulnTimer = Math.max(p.invulnTimer, DASH_INVULN_SEC);

      const dirX = hasMoveInput ? normX : p.facingX;
      const dirY = hasMoveInput ? normY : p.facingY;
      const dLen = Math.hypot(dirX, dirY);
      p.dashDirX = dLen > 1e-6 ? dirX / dLen : 1;
      p.dashDirY = dLen > 1e-6 ? dirY / dLen : 0;
      p.facingX = p.dashDirX;
      p.facingY = p.dashDirY;

      this.dashHistoryTicks.push(this.tick);
      const dashEv: SimEvent = {
        type: 'player_dashed',
        tick: this.tick,
        x: p.x,
        y: p.y,
        dirX: p.dashDirX,
        dirY: p.dashDirY,
      };
      this.events.emit(dashEv);
      this.forwardCombatEventToCards(dashEv);
      if (this.isFormationMaster()) {
        tryPlaceFormationNode(
          this.formationState,
          p.x,
          p.y,
          DEFAULT_FORMATION_CONFIG,
          true,
        );
      }
    }

    const prevX = p.x;
    const prevY = p.y;
    if (p.dashActiveTimer > 0) {
      this.dashedThisTick = true;
      p.dashActiveTimer = tickDownTimer(p.dashActiveTimer, dt);
      p.vx = p.dashDirX * DASH_SPEED;
      p.vy = p.dashDirY * DASH_SPEED;
    } else {
      this.dashedThisTick = false;
      const baseMoveSpeed = clampMoveSpeed(p.stats.moveSpeed);
      const terrainMult = getTerrainMoveSpeedMult(p.x, p.y, this.arena);
      const effMoveSpeed =
        (this.clearerBuffTimer > 0
          ? baseMoveSpeed * MIDGAME_CLEARER_MOVE_MULT
          : baseMoveSpeed) * terrainMult;
      p.vx = mx * effMoveSpeed;
      p.vy = my * effMoveSpeed;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    const minX = this.arena.wallInset + p.radius;
    const maxX = this.arena.width - this.arena.wallInset - p.radius;
    const minY = this.arena.wallInset + p.radius;
    const maxY = this.arena.height - this.arena.wallInset - p.radius;

    p.x = clamp(p.x, minX, maxX);
    p.y = clamp(p.y, minY, maxY);
    resolveCircleObstacleCollision(p, p.radius, this.arena);

    if (this.isFormationMaster() && !this.dashedThisTick) {
      accumulateFormationWalk(
        this.formationState,
        p.x - prevX,
        p.y - prevY,
        p.x,
        p.y,
        DEFAULT_FORMATION_CONFIG,
      );
    }
  }

  private updateSpawning(dt: number): void {
    if (this.bossKillClearTimer > 0) {
      return;
    }

    const spec = getNightWaveSpec(this.night);
    let progress = -1;

    // 1. Dedicated Multi-Phase Boss (Night 7 Paper Judge / Night 14 Thousand Lantern Pavilion / Night 20 Ink Sea Lord)
    if (spec.bossId) {
      const bossSpawnTick =
        spec.bossId === INK_SEA_LORD_ID
          ? INK_SEA_LORD_SPAWN_TICK
          : spec.bossId === THOUSAND_LANTERNS_ID
            ? THOUSAND_LANTERNS_SPAWN_TICK
            : PAPER_JUDGE_SPAWN_TICK;
      if (
        !this.bossSpawnedThisNight &&
        this.nightElapsedTicks >= bossSpawnTick
      ) {
        this.spawnBoss(spec.bossId);
      }
    } else if (
      spec.vanguards.length > 0 &&
      this.spawnedVanguardMask !== (1 << spec.vanguards.length) - 1
    ) {
      progress =
        this.nightDurationSec > 0
          ? clamp(1 - this.nightTimeRemaining / this.nightDurationSec, 0, 1)
          : 1;
      for (let v = 0; v < spec.vanguards.length; v++) {
        const bit = 1 << v;
        if ((this.spawnedVanguardMask & bit) !== 0) continue;
        const vanguard = spec.vanguards[v];
        if (
          progress >= vanguard.triggerProgress &&
          this.enemies.length < MAX_ACTIVE_ENEMIES
        ) {
          this.spawnedVanguardMask |= bit;
          const anchor = this.pickSafeSpawnPoint();
          this.spawnEnemy(vanguard.kind, anchor.x, anchor.y, {
            elite: true,
            isVanguard: true,
            affixes: vanguard.affixes,
            hpMult: vanguard.hpMult,
          });
        }
      }
    }

    // 2. Rhythmic wave packs via Wave Director
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;

    if (progress < 0) {
      progress =
        this.nightDurationSec > 0
          ? clamp(1 - this.nightTimeRemaining / this.nightDurationSec, 0, 1)
          : 1;
    }

    const batch = pickWaveSpawnBatch(
      spec,
      progress,
      this.enemies.length,
      this.rng,
      this.waveSpawnModifiers,
    );
    if (!batch) {
      this.spawnTimer = 0.25;
      return;
    }

    this.spawnTimer = batch.nextIntervalSec;
    const anchor = this.pickSafeSpawnPoint();

    if (batch.isFormation && batch.kind === 'crow_flock') {
      // Spawn cohesive 3-5 bird V-formation pointing toward player, trailing away so all birds stay safe-distance
      const p = this.player;
      const toOutX = anchor.x - p.x;
      const toOutY = anchor.y - p.y;
      const outDist = Math.hypot(toOutX, toOutY);
      const backX = outDist > 1e-4 ? toOutX / outDist : 1;
      const backY = outDist > 1e-4 ? toOutY / outDist : 0;
      const perpX = -backY;
      const perpY = backX;

      for (let i = 0; i < batch.count; i++) {
        let sx = anchor.x;
        let sy = anchor.y;
        if (i > 0) {
          const rank = Math.ceil(i / 2);
          const side = i % 2 === 1 ? 1 : -1;
          sx = anchor.x + backX * (rank * 22) + perpX * (side * rank * 24);
          sy = anchor.y + backY * (rank * 22) + perpY * (side * rank * 24);
        }
        this.spawnEnemy('crow_flock', sx, sy, {
          elite: false,
          aiTimerOverride: 0.22 + i * 0.04,
        });
      }
      return;
    }

    for (let i = 0; i < batch.count; i++) {
      const jitterAngle = this.rng.nextFloat(0, TWO_PI);
      const jitterRadius = i === 0 ? 0 : this.rng.nextFloat(22, 54);
      const sx = anchor.x + Math.cos(jitterAngle) * jitterRadius;
      const sy = anchor.y + Math.sin(jitterAngle) * jitterRadius;
      this.spawnEnemy(batch.kind, sx, sy, {
        elite: batch.elite,
        affixes: batch.affixes,
      });
    }
  }

  private pickSafeSpawnPoint(): { x: number; y: number } {
    const pad = this.arena.wallInset + 22;
    const minX = pad;
    const maxX = this.arena.width - pad;
    const minY = pad;
    const maxY = this.arena.height - pad;
    const px = this.player.x;
    const py = this.player.y;

    for (let attempt = 0; attempt < 10; attempt++) {
      const useEdge = attempt >= 5;
      let x: number;
      let y: number;

      if (!useEdge) {
        const angle = this.rng.nextFloat(0, TWO_PI);
        const dist = this.rng.nextFloat(IDEAL_SPAWN_MIN_PX, IDEAL_SPAWN_MAX_PX);
        x = clamp(px + Math.cos(angle) * dist, minX, maxX);
        y = clamp(py + Math.sin(angle) * dist, minY, maxY);
      } else {
        const side = this.rng.nextInt(0, 3);
        if (side === 0) {
          x = this.rng.nextFloat(minX, maxX);
          y = minY;
        } else if (side === 1) {
          x = maxX;
          y = this.rng.nextFloat(minY, maxY);
        } else if (side === 2) {
          x = this.rng.nextFloat(minX, maxX);
          y = maxY;
        } else {
          x = minX;
          y = this.rng.nextFloat(minY, maxY);
        }
      }

      const dx = x - px;
      const dy = y - py;
      if (dx * dx + dy * dy >= MIN_SPAWN_DIST_PX * MIN_SPAWN_DIST_PX) {
        return { x, y };
      }
    }

    return {
      x: px < this.arena.width * 0.5 ? maxX : minX,
      y: py < this.arena.height * 0.5 ? maxY : minY,
    };
  }

  private rebuildEnemyHash(): void {
    this.enemyHash.clear();
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      this.enemyHash.insert(list[i]);
    }
  }

  // --- Orbiting Paper Umbrellas (paper_umbrella) ---

  private syncOrbitals(): void {
    this.orbitals.length = 0;
    this.orbitalHitMaps.clear();

    const p = this.player;
    const weapons = p.weapons;
    const rangeScale = clamp(p.stats.range, 0.5, 2.2);
    const damagePct = clampDamagePct(p.stats.damagePct);

    for (let wIdx = 0; wIdx < weapons.length; wIdx++) {
      const w = weapons[wIdx];
      if (w.id !== 'paper_umbrella') continue;

      const def = getWeaponDef('paper_umbrella');
      const spec = PAPER_UMBRELLA_SPEC_BY_TIER[w.tier];
      const baseDmg = def.baseDamage * def.tierDamageScale[w.tier] * damagePct;
      const orbitR = spec.orbitRadius * rangeScale;
      const phaseOffset = wIdx * 0.65;

      for (let k = 0; k < spec.count; k++) {
        const angle = (phaseOffset + (k / spec.count) * TWO_PI) % TWO_PI;
        const id = this.nextEntityId++;
        this.orbitals.push({
          id,
          weaponIndex: wIdx,
          weaponId: 'paper_umbrella',
          tier: w.tier,
          weaponTier: w.tier,
          angle,
          orbitRadius: spec.orbitRadius,
          angularSpeed: spec.angularSpeed,
          x: p.x + Math.cos(angle) * orbitR,
          y: p.y + Math.sin(angle) * orbitR,
          radius: spec.orbiterRadius,
          damage: baseDmg,
          knockback: def.knockback,
        });
        this.orbitalHitMaps.set(id, new Map<number, number>());
      }
    }
  }

  private updateOrbitals(dt: number): void {
    if (this.orbitals.length === 0) return;

    const p = this.player;
    const def = getWeaponDef('paper_umbrella');
    const rangeScale = clamp(p.stats.range, 0.5, 2.2);
    const atkSpeedScale = clampAttackSpeed(p.stats.attackSpeed);
    const damagePct = clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);

    let hasEnemyProj = false;
    for (let k = 0; k < this.projectiles.length; k++) {
      if (this.projectiles[k].owner === 'enemy') {
        hasEnemyProj = true;
        break;
      }
    }

    for (let i = 0; i < this.orbitals.length; i++) {
      const orb = this.orbitals[i];
      orb.angle = (orb.angle + orb.angularSpeed * atkSpeedScale * dt) % TWO_PI;
      const r = orb.orbitRadius * rangeScale;
      orb.x = p.x + Math.cos(orb.angle) * r;
      orb.y = p.y + Math.sin(orb.angle) * r;

      const tierScale = def.tierDamageScale[orb.tier];
      const currentDmg = def.baseDamage * tierScale * damagePct;
      orb.damage = currentDmg;

      // Decay per-enemy hit cooldowns for this umbrella
      let hitMap = this.orbitalHitMaps.get(orb.id);
      if (!hitMap) {
        hitMap = new Map<number, number>();
        this.orbitalHitMaps.set(orb.id, hitMap);
      }
      if (hitMap.size > 0) {
        for (const [enemyId, cd] of hitMap) {
          const nextCd = tickDownTimer(cd, dt);
          if (nextCd === 0) {
            hitMap.delete(enemyId);
          } else {
            hitMap.set(enemyId, nextCd);
          }
        }
      }

      // 1. Contact damage against enemies (with 0.35s per-enemy cooldown)
      const candidates = this.enemyHash.queryCircle(
        orb.x,
        orb.y,
        orb.radius,
        this.queryBuf,
        true,
      );
      if (candidates.length > 1) {
        candidates.sort(compareEnemyById);
      }
      for (let j = 0; j < candidates.length; j++) {
        const e = candidates[j];
        if (e.hp <= 0 || (hitMap.size > 0 && hitMap.has(e.id))) continue;

        hitMap.set(e.id, ORBITAL_HIT_COOLDOWN_SEC);
        const crit = this.rng.chance(critChance);
        const raw = currentDmg * (crit ? def.critMult : 1);
        this.applyDamageToEnemy(e, raw, {
          crit,
          element: def.element,
          isSpell: false,
          directional: true,
          fromX: orb.x,
          fromY: orb.y,
          knockback: orb.knockback,
        });
      }

      // 2. Signature mechanic: parry & reflect enemy danger projectiles into high-damage counter shots!
      if (!hasEnemyProj) continue;
      for (let k = 0; k < this.projectiles.length; k++) {
        const proj = this.projectiles[k];
        if (proj.owner !== 'enemy') continue;
        const dx = proj.x - orb.x;
        const dy = proj.y - orb.y;
        const parryR = orb.radius + proj.radius + 4;
        if (dx * dx + dy * dy > parryR * parryR) continue;

        const baseSpeed = Math.hypot(proj.vx, proj.vy);
        const counterSpeed = Math.max(380, baseSpeed * 1.35);

        const target = this.enemyHash.queryNearest(
          proj.x,
          proj.y,
          460,
          true,
          isLiveEnemy,
        );
        let dirX: number;
        let dirY: number;
        if (target) {
          const tx = target.x - proj.x;
          const ty = target.y - proj.y;
          const td = Math.hypot(tx, ty);
          dirX = td > 1e-4 ? tx / td : -proj.vx / Math.max(1, baseSpeed);
          dirY = td > 1e-4 ? ty / td : -proj.vy / Math.max(1, baseSpeed);
        } else if (baseSpeed > 1e-4) {
          dirX = -proj.vx / baseSpeed;
          dirY = -proj.vy / baseSpeed;
        } else {
          dirX = Math.cos(orb.angle);
          dirY = Math.sin(orb.angle);
        }

        if (this.bossProjectileIds.size > 0) {
          this.bossProjectileIds.delete(proj.id);
        }
        proj.owner = 'player';
        proj.weaponId = 'paper_umbrella';
        proj.reflected = true;
        proj.vx = dirX * counterSpeed;
        proj.vy = dirY * counterSpeed;
        proj.damage = Math.max(
          14,
          Math.round(def.baseDamage * tierScale * 1.45 * damagePct),
        );
        proj.lifetime = 1.6;
        proj.maxLifetime = 1.6;
        proj.pierceLeft = 1;
        proj.knockback = 180;
        proj.critChance = critChance;
        proj.critMult = def.critMult;
        proj.hitIds.length = 0;

        this.events.emit({
          type: 'weapon_fired',
          tick: this.tick,
          weaponId: 'paper_umbrella',
          x: orb.x,
          y: orb.y,
          targetX: proj.x + dirX * 120,
          targetY: proj.y + dirY * 120,
        });
      }
    }
  }

  // --- All 8 Active Weapons ---

  private updateWeapons(dt: number): void {
    const p = this.player;
    const weapons = p.weapons;
    const rangeMult = Math.max(0.25, p.stats.range);
    const atkSpeed = clampAttackSpeed(p.stats.attackSpeed);

    for (let i = 0; i < weapons.length; i++) {
      const weapon = weapons[i];
      const def = getWeaponDef(weapon.id);
      if (def.kind === 'orbit') continue;

      if (weapon.cooldownRemaining > 0) {
        weapon.cooldownRemaining = tickDownTimer(weapon.cooldownRemaining, dt);
        if (weapon.cooldownRemaining > 0) continue;
      }

      const effectiveRange =
        weapon.id === 'bronze_bell'
          ? BRONZE_BELL_RADIUS_BY_TIER[weapon.tier] * rangeMult
          : def.rangePx * rangeMult;
      const target = this.enemyHash.queryNearest(
        p.x,
        p.y,
        effectiveRange,
        true,
        isLiveEnemy,
      );
      if (!target) continue;

      switch (weapon.id) {
        case 'bronze_bell':
          this.fireBronzeBell(weapon, effectiveRange);
          break;
        case 'brush_edge':
          this.fireMeleeArc(weapon, target, effectiveRange);
          break;
        case 'talisman_dart':
          this.fireTalismanDart(weapon, target, effectiveRange);
          break;
        case 'lantern_flame':
          this.fireLanternFlame(weapon, target, effectiveRange);
          break;
        case 'ink_bolt':
          this.fireInkBolt(weapon, target, effectiveRange);
          break;
        case 'abacus_bead':
          this.fireAbacusBead(weapon, target, effectiveRange);
          break;
        case 'incense_burner':
          this.fireIncenseBurner(weapon, target, rangeMult);
          break;
        default:
          this.fireMeleeArc(weapon, target, effectiveRange);
          break;
      }

      weapon.cooldownRemaining = def.cooldownSec / atkSpeed;
    }
  }

  private fireMeleeArc(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef(weapon.id);
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const arcRad = (def.arcDeg * Math.PI) / 180;
    const halfArc = arcRad * 0.5;

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: weapon.id,
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    const candidates = this.enemyHash.queryCircle(
      p.x,
      p.y,
      effectiveRange,
      this.queryBuf,
      true,
    );

    if (candidates.length > 1) {
      candidates.sort(compareEnemyById);
    }

    const tierScale = def.tierDamageScale[weapon.tier];
    const damagePct = clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);
    let hadCrit = false;

    for (let i = 0; i < candidates.length; i++) {
      const e = candidates[i];
      if (e.hp <= 0) continue;

      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const dist = Math.hypot(dx, dy);

      const closeEnoughForAutoHit = dist <= p.radius + e.radius + 8;
      if (!closeEnoughForAutoHit) {
        const angleToEnemy = Math.atan2(dy, dx);
        const anglePad = Math.asin(Math.min(1, e.radius / Math.max(1, dist)));
        const delta = Math.abs(normalizeAngle(angleToEnemy - aimAngle));
        if (delta > halfArc + anglePad) {
          continue;
        }
      }

      const crit = this.rng.chance(critChance);
      if (crit) hadCrit = true;

      const rawDmg =
        def.baseDamage *
        tierScale *
        damagePct *
        (crit ? def.critMult : 1);

      this.applyDamageToEnemy(e, rawDmg, {
        crit,
        element: def.element,
        isSpell: false,
        directional: true,
        fromX: p.x,
        fromY: p.y,
        knockback: def.knockback,
      });
    }

    this.slashes.push({
      id: this.nextEntityId++,
      weaponId: weapon.id,
      weaponTier: weapon.tier,
      x: p.x,
      y: p.y,
      angle: aimAngle,
      arcRad,
      radius: effectiveRange,
      timer: SLASH_EFFECT_DURATION_SEC,
      duration: SLASH_EFFECT_DURATION_SEC,
      swingDir: this.swingToggle,
      element: def.element,
      hadCrit,
    });
    this.swingToggle = this.swingToggle === 1 ? -1 : 1;
  }

  private fireTalismanDart(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef('talisman_dart');
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const speed = def.projectileSpeed ?? 620;
    const lifetime = Math.max(0.25, effectiveRange / speed);
    const count = TALISMAN_DART_COUNT_BY_TIER[weapon.tier];
    const spreadStep = count === 2 ? 0.11 : 0.13; // ~6.3° / 7.5° crisp fan
    const dmg =
      def.baseDamage * def.tierDamageScale[weapon.tier] * clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'talisman_dart',
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    for (let i = 0; i < count; i++) {
      const offset = count > 1 ? (i - (count - 1) * 0.5) * spreadStep : 0;
      const a = aimAngle + offset;
      this.spawnProjectile({
        owner: 'player',
        weaponId: 'talisman_dart',
        weaponTier: weapon.tier,
        x: p.x + Math.cos(a) * (p.radius + 4),
        y: p.y + Math.sin(a) * (p.radius + 4),
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        radius: def.projectileRadius ?? 6,
        damage: dmg,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime,
        maxLifetime: lifetime,
        knockback: def.knockback,
        critChance,
        critMult: def.critMult,
      });
    }
  }

  private fireLanternFlame(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef('lantern_flame');
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const speed = def.projectileSpeed ?? 330;
    const lifetime = Math.max(0.3, effectiveRange / speed);
    const dmg =
      def.baseDamage * def.tierDamageScale[weapon.tier] * clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);
    const explodeRadius =
      LANTERN_FLAME_AOE_BY_TIER[weapon.tier] * clamp(p.stats.range, 0.5, 2.0);

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'lantern_flame',
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    this.spawnProjectile({
      owner: 'player',
      weaponId: 'lantern_flame',
      weaponTier: weapon.tier,
      x: p.x + Math.cos(aimAngle) * (p.radius + 6),
      y: p.y + Math.sin(aimAngle) * (p.radius + 6),
      vx: Math.cos(aimAngle) * speed,
      vy: Math.sin(aimAngle) * speed,
      radius: def.projectileRadius ?? 10,
      damage: dmg,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime,
      maxLifetime: lifetime,
      knockback: def.knockback,
      critChance,
      critMult: def.critMult,
      element: 'ember',
      explodeRadius,
      burnDuration: 3.0,
      burnDps: Math.max(4, dmg * 0.28),
    });
  }

  private fireInkBolt(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef('ink_bolt');
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const speed = def.projectileSpeed ?? 680;
    const lifetime = Math.max(0.35, effectiveRange / speed);
    const dmg =
      def.baseDamage * def.tierDamageScale[weapon.tier] * clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);
    const pierceLeft = INK_BOLT_PIERCE_BY_TIER[weapon.tier];

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'ink_bolt',
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    this.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      weaponTier: weapon.tier,
      x: p.x + Math.cos(aimAngle) * (p.radius + 5),
      y: p.y + Math.sin(aimAngle) * (p.radius + 5),
      vx: Math.cos(aimAngle) * speed,
      vy: Math.sin(aimAngle) * speed,
      radius: def.projectileRadius ?? 7,
      damage: dmg,
      pierceLeft,
      bouncesLeft: 0,
      lifetime,
      maxLifetime: lifetime,
      knockback: def.knockback,
      critChance,
      critMult: def.critMult,
    });
  }

  private fireBronzeBell(weapon: WeaponInstance, effectiveRadius: number): void {
    const p = this.player;
    const def = getWeaponDef('bronze_bell');
    const tierScale = def.tierDamageScale[weapon.tier];
    const damagePct = clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'bronze_bell',
      x: p.x,
      y: p.y,
      targetX: p.x,
      targetY: p.y,
    });

    const hits = this.querySortedLiveEnemies(p.x, p.y, effectiveRadius);
    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      const crit = this.rng.chance(critChance);
      const rawDmg =
        def.baseDamage *
        tierScale *
        damagePct *
        (crit ? def.critMult : 1);
      // Sonic shockwave is omnidirectional AoE — bypasses shadow_umbrella frontal shield
      this.applyDamageToEnemy(e, rawDmg, {
        crit,
        element: def.element,
        isSpell: false,
        directional: false,
        fromX: p.x,
        fromY: p.y,
        knockback: def.knockback,
      });
    }

    this.pushShockwave(
      'bronze_bell',
      p.x,
      p.y,
      effectiveRadius,
      0.36,
      undefined,
      weapon.tier,
    );
  }

  private fireAbacusBead(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef('abacus_bead');
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const speed = def.projectileSpeed ?? 560;
    const lifetime = Math.max(0.45, effectiveRange / speed);
    const dmg =
      def.baseDamage * def.tierDamageScale[weapon.tier] * clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);
    const bouncesLeft = ABACUS_BEAD_BOUNCES_BY_TIER[weapon.tier];

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'abacus_bead',
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    this.spawnProjectile({
      owner: 'player',
      weaponId: 'abacus_bead',
      weaponTier: weapon.tier,
      x: p.x + Math.cos(aimAngle) * (p.radius + 5),
      y: p.y + Math.sin(aimAngle) * (p.radius + 5),
      vx: Math.cos(aimAngle) * speed,
      vy: Math.sin(aimAngle) * speed,
      radius: def.projectileRadius ?? 7,
      damage: dmg,
      pierceLeft: 0,
      bouncesLeft,
      bounceRange: ABACUS_BEAD_BOUNCE_RANGE_PX,
      lifetime,
      maxLifetime: lifetime,
      knockback: def.knockback,
      critChance,
      critMult: def.critMult,
    });
  }

  private fireIncenseBurner(
    weapon: WeaponInstance,
    target: EnemyEntity,
    rangeMult: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef('incense_burner');
    const smokeRadius =
      INCENSE_RADIUS_BY_TIER[weapon.tier] * clamp(rangeMult, 0.4, 2.0);
    const dmgPerTick =
      def.baseDamage * def.tierDamageScale[weapon.tier] * clampDamagePct(p.stats.damagePct);
    const critChance = clampCritChance(p.stats.critChance);

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: 'incense_burner',
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    if (this.hazards.length >= MAX_ACTIVE_HAZARDS) {
      this.hazards.shift();
    }

    this.hazards.push({
      id: this.nextEntityId++,
      kind: 'incense_smoke',
      weaponId: 'incense_burner',
      weaponTier: weapon.tier,
      x: clamp(
        target.x,
        this.arena.wallInset + 20,
        this.arena.width - this.arena.wallInset - 20,
      ),
      y: clamp(
        target.y,
        this.arena.wallInset + 20,
        this.arena.height - this.arena.wallInset - 20,
      ),
      radius: smokeRadius,
      timer: INCENSE_DURATION_SEC,
      duration: INCENSE_DURATION_SEC,
      tickInterval: INCENSE_TICK_INTERVAL_SEC,
      tickAccum: INCENSE_TICK_INTERVAL_SEC, // Trigger initial smoke burn immediately on drop
      damagePerTick: dmgPerTick,
      slowFactor: INCENSE_SLOW_FACTOR,
      critChance,
      critMult: def.critMult,
      element: 'ember',
    });
  }

  private updateHazards(dt: number): void {
    const list = this.hazards;
    if (list.length === 0) return;

    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      h.timer = tickDownTimer(h.timer, dt);
      h.tickAccum += dt;

      const doDamageTick = h.tickAccum + TIMER_EPS >= h.tickInterval;
      if (doDamageTick) {
        h.tickAccum = Math.max(0, h.tickAccum - h.tickInterval);
      }

      const candidates = this.enemyHash.queryCircle(
        h.x,
        h.y,
        h.radius,
        this.queryBuf,
        true,
      );
      if (doDamageTick && candidates.length > 1) {
        candidates.sort(compareEnemyById);
      }

      const effCritChance = doDamageTick ? clampCritChance(h.critChance) : 0;

      for (let j = 0; j < candidates.length; j++) {
        const e = candidates[j];
        if (e.hp <= 0) continue;

        // Continuous 35% smoke slow while standing inside the incense field
        this.applySlowToEnemy(e, 0.25, h.slowFactor);

        if (doDamageTick) {
          const crit = this.rng.chance(effCritChance);
          const raw = h.damagePerTick * (crit ? h.critMult : 1);
          // Incense smoke is omnidirectional AoE — bypasses shadow_umbrella frontal shield
          this.applyDamageToEnemy(e, raw, {
            crit,
            element: h.element,
            isSpell: false,
            directional: false,
            fromX: h.x,
            fromY: h.y,
            knockback: 0,
          });
        }
      }

      if (h.timer > 0) {
        list[write++] = h;
      }
    }
    list.length = write;
  }

  private detonateLanternFlame(proj: ProjectileEntity): void {
    const radius = proj.explodeRadius ?? 78;
    const hits = this.querySortedLiveEnemies(proj.x, proj.y, radius);
    const burnDur = proj.burnDuration ?? 3.0;
    const burnDps = proj.burnDps ?? Math.max(4, proj.damage * 0.28);

    for (let i = 0; i < hits.length; i++) {
      const e = hits[i];
      const crit = this.rng.chance(clampCritChance(proj.critChance));
      const raw = proj.damage * (crit ? proj.critMult : 1);
      // Fireball explosion is omnidirectional AoE — bypasses shadow_umbrella shield
      this.applyDamageToEnemy(e, raw, {
        crit,
        element: 'ember',
        isSpell: false,
        directional: false,
        fromX: proj.x,
        fromY: proj.y,
        knockback: proj.knockback,
        fromProjectile: true,
        isReflectedProjectile: proj.reflected,
      });
      this.applyBurnToEnemy(e, burnDur, burnDps, false);
    }

    this.pushShockwave(
      'ember_blast',
      proj.x,
      proj.y,
      radius,
      0.32,
      'ember',
      proj.weaponTier,
    );
  }

  /**
   * Redirect an abacus_bead projectile to the nearest unhit live enemy within bounceRange
   * (falling back to nearest other live enemy for 2-enemy ping-pong).
   */
  private tryRicochetProjectile(
    proj: ProjectileEntity,
    currentEnemy: EnemyEntity,
  ): boolean {
    if (proj.bouncesLeft <= 0 || !proj.bounceRange) return false;

    const searchR = proj.bounceRange;
    const candidates = this.enemyHash.queryCircle(
      currentEnemy.x,
      currentEnemy.y,
      searchR,
      this.queryBuf,
      true,
    );

    let bestUnhit: EnemyEntity | null = null;
    let bestUnhitDistSq = Infinity;
    let bestAnyOther: EnemyEntity | null = null;
    let bestAnyOtherDistSq = Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (cand.hp <= 0 || cand.id === currentEnemy.id) continue;
      const dx = cand.x - currentEnemy.x;
      const dy = cand.y - currentEnemy.y;
      const dSq = dx * dx + dy * dy;

      const alreadyHit = proj.hitIds.includes(cand.id);
      if (!alreadyHit) {
        if (
          dSq < bestUnhitDistSq ||
          (dSq === bestUnhitDistSq && bestUnhit && cand.id < bestUnhit.id)
        ) {
          bestUnhitDistSq = dSq;
          bestUnhit = cand;
        }
      }
      if (
        dSq < bestAnyOtherDistSq ||
        (dSq === bestAnyOtherDistSq && bestAnyOther && cand.id < bestAnyOther.id)
      ) {
        bestAnyOtherDistSq = dSq;
        bestAnyOther = cand;
      }
    }

    const nextTarget = bestUnhit ?? bestAnyOther;
    if (!nextTarget) return false;

    // If bouncing back to an already-hit enemy (e.g. 2-enemy duel), allow re-hitting it while locking currentEnemy
    if (!bestUnhit) {
      proj.hitIds.length = 0;
      proj.hitIds.push(currentEnemy.id);
    }

    const speed = Math.max(360, Math.hypot(proj.vx, proj.vy));
    const dx = nextTarget.x - proj.x;
    const dy = nextTarget.y - proj.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1e-4) {
      proj.vx = (dx / dist) * speed;
      proj.vy = (dy / dist) * speed;
    }

    proj.bouncesLeft -= 1;
    proj.lifetime = Math.max(proj.lifetime, 0.75);
    return true;
  }

  private updateProjectiles(dt: number): void {
    const list = this.projectiles;
    if (list.length === 0) return;

    const minX = this.arena.wallInset;
    const maxX = this.arena.width - this.arena.wallInset;
    const minY = this.arena.wallInset;
    const maxY = this.arena.height - this.arena.wallInset;
    const p = this.player;
    let canHitPlayer = p.invulnTimer <= 0 && this.phase === 'combat';

    let write = 0;
    this.updatingProjectiles = true;
    try {
      for (let i = 0; i < list.length; i++) {
        const proj = list[i];
        proj.lifetime -= dt;

        let expired = proj.lifetime <= 0;
        if (!expired) {
          const prevProjX = proj.x;
          const prevProjY = proj.y;
          proj.x += proj.vx * dt;
          proj.y += proj.vy * dt;

          if (proj.x < minX || proj.x > maxX) {
            if (proj.bouncesLeft > 0) {
              proj.vx = -proj.vx;
              proj.x = clamp(proj.x, minX, maxX);
              proj.bouncesLeft -= 1;
            } else {
              expired = true;
            }
          }
          if (!expired && (proj.y < minY || proj.y > maxY)) {
            if (proj.bouncesLeft > 0) {
              proj.vy = -proj.vy;
              proj.y = clamp(proj.y, minY, maxY);
              proj.bouncesLeft -= 1;
            } else {
              expired = true;
            }
          }
          if (
            !expired &&
            proj.owner === 'enemy' &&
            this.arena.obstacles &&
            this.arena.obstacles.length > 0
          ) {
            const hitObs = segmentIntersectsBlockingObstacle(
              prevProjX,
              prevProjY,
              proj.x,
              proj.y,
              proj.radius,
              this.arena,
            );
            if (hitObs) {
              expired = true;
              this.pushShockwave('pillar_block', proj.x, proj.y, 26, 0.22);
            }
          }
        }

        if (expired) {
          if (this.bossProjectileIds.size > 0) {
            this.bossProjectileIds.delete(proj.id);
          }
          // lantern_flame explodes at max range or wall impact even without a direct enemy hit
          if (proj.owner === 'player' && proj.explodeRadius && proj.explodeRadius > 0) {
            this.detonateLanternFlame(proj);
          }
          continue;
        }

        if (proj.owner === 'player') {
          const hits = this.enemyHash.queryCircle(
            proj.x,
            proj.y,
            proj.radius,
            this.queryBuf,
            true,
          );
          if (hits.length > 1) {
            hits.sort(compareEnemyById);
          }
          for (let j = 0; j < hits.length; j++) {
            const e = hits[j];
            if (e.hp <= 0 || (proj.hitIds.length > 0 && proj.hitIds.includes(e.id))) continue;

            // Lantern Flame detonates immediately on first hit (handles damage + burn + shockwave)
            if (proj.explodeRadius && proj.explodeRadius > 0) {
              this.detonateLanternFlame(proj);
              expired = true;
              break;
            }

            proj.hitIds.push(e.id);
            const crit = this.rng.chance(clampCritChance(proj.critChance));
            const rawDmg = proj.damage * (crit ? proj.critMult : 1);

            // Determine incoming origin behind projectile velocity so directional shield angle is exact
            const spd = Math.hypot(proj.vx, proj.vy);
            const fromX = spd > 1e-4 ? e.x - (proj.vx / spd) * 40 : proj.x;
            const fromY = spd > 1e-4 ? e.y - (proj.vy / spd) * 40 : proj.y;

            this.applyDamageToEnemy(e, rawDmg, {
              crit,
              element: proj.element,
              isSpell: false,
              directional: true,
              fromX,
              fromY,
              knockback: proj.knockback,
              fromProjectile: true,
              isReflectedProjectile: proj.reflected,
            });

            // Abacus bead ricochets deterministically to next nearby enemy
            if (proj.bounceRange && proj.bouncesLeft > 0) {
              if (this.tryRicochetProjectile(proj, e)) {
                break;
              }
              expired = true;
              break;
            }

            if (proj.pierceLeft > 0) {
              proj.pierceLeft -= 1;
            } else {
              expired = true;
              break;
            }
          }
        } else if (canHitPlayer) {
          const dx = proj.x - p.x;
          const dy = proj.y - p.y;
          const hitR = proj.radius + p.radius - 2;
          if (dx * dx + dy * dy <= hitR * hitR) {
            this.applyDamageToPlayer(proj.damage);
            canHitPlayer = p.invulnTimer <= 0 && this.phase === 'combat';
            expired = true;
          }
        }

        if (!expired) {
          list[write++] = proj;
        } else if (this.bossProjectileIds.size > 0) {
          this.bossProjectileIds.delete(proj.id);
        }
      }
      list.length = write;
    } finally {
      this.updatingProjectiles = false;
    }

    // Flush any counter-shots queued by reflecting elites during this tick
    this.flushReflectedProjectiles();

    // Deferred sweep if a Boss transition or kill cleared enemy bullets mid-iteration
    if (this.pendingClearEnemyProjectiles) {
      this.pendingClearEnemyProjectiles = false;
      this.clearHostileEnemyProjectiles();
    }
  }

  private processEnemyDeaths(allowEmberDetonate = true): void {
    const list = this.enemies;
    if (allowEmberDetonate) {
      this.splitScratch.length = 0;
      this.pendingEmberDetonations.length = 0;
      this.pendingLanternCounterBlasts.length = 0;
    }
    let write = 0;

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp > 0) {
        list[write++] = e;
        continue;
      }

      const emberMark =
        this.emberDetonateMarks.size > 0
          ? this.emberDetonateMarks.get(e.id)
          : undefined;
      if (emberMark !== undefined) {
        this.emberDetonateMarks.delete(e.id);
      }

      // Self-destructed lantern_ghost does not grant kill credit, ink drops, death splits, or residual ember blasts
      if (e.selfDestructed) {
        continue;
      }

      this.killsThisNight += 1;
      this.killsThisRun += 1;

      // Queue 5-Ember keystone residual death detonation (non-boss only, strictly disabled on secondary pass!)
      if (allowEmberDetonate && emberMark !== undefined && !e.isBoss) {
        this.pendingEmberDetonations.push({
          sourceId: e.id,
          x: e.x,
          y: e.y,
          radius: emberMark.radius,
          damage: emberMark.damage,
        });
      }

      // Queue N8+ fusing lantern_ghost friendly-fire counter blast (strictly disabled on secondary pass!)
      if (
        allowEmberDetonate &&
        this.night >= MIDGAME_COUNTERPLAY_MIN_NIGHT &&
        e.kind === 'lantern_ghost' &&
        e.aiState === 'fuse' &&
        !e.isBoss
      ) {
        this.pendingLanternCounterBlasts.push({
          sourceId: e.id,
          x: e.x,
          y: e.y,
          damage: Math.max(
            1,
            Math.round(e.maxHp * LANTERN_GHOST_COUNTER_BLAST_HP_FRAC),
          ),
        });
      }

      // Spread contagious burn (ember_shadow 冥烬) to nearby live enemies
      if (e.contagiousBurn && e.burnDps > 0) {
        const nearby = this.querySortedLiveEnemies(e.x, e.y, 130);
        const spreadCap = Math.min(3, nearby.length);
        for (let s = 0; s < spreadCap; s++) {
          this.applyBurnToEnemy(nearby[s], 2.5, e.burnDps * 0.75, false);
        }
      }

      // Queue death-splits (only when !isSplitChild to prevent infinite recursion!)
      if (!e.isSplitChild) {
        if (e.kind === 'talisman_doll') {
          this.splitScratch.push({
            kind: 'talisman_doll',
            x: e.x,
            y: e.y,
            count: e.elite ? 3 : 2,
            parentMaxHp: e.maxHp,
            hpFrac: 0.38,
            radius: 11,
            speedMult: 1.35,
            contactDmgMult: 0.7,
            scatterSpeed: 210,
          });
        } else if (e.affixes.length > 0 && e.affixes.includes('splitting')) {
          this.splitScratch.push({
            kind: e.kind as EnemyId,
            x: e.x,
            y: e.y,
            count: 2,
            parentMaxHp: e.maxHp,
            hpFrac: 0.4,
            radius: Math.max(10, Math.round(e.radius * 0.72)),
            speedMult: 1.15,
            contactDmgMult: 0.75,
            scatterSpeed: 195,
          });
        }
      }

      const rawDropCount =
        e.inkMax > 0 ? this.rng.nextInt(e.inkMin, e.inkMax) : 0;
      let dropCount = rawDropCount;
      // N3+ non-Boss enemy ink drops use deterministic soft-budget attenuation (BALANCE.md §17.4);
      // N1-N2, Boss kill bounties (e.isBoss), and Ink Wellspring drops are 100% exempt.
      if (this.night >= 3 && !e.isBoss && rawDropCount > 0) {
        let throttledCount = 0;
        let spawned = this.enemyInkDropsSpawnedThisNight;
        for (let r = 0; r < rawDropCount; r++) {
          this.enemyInkDropCarry += getEnemyInkDropKeepWeight(this.night, spawned);
          if (this.enemyInkDropCarry >= 1 - 1e-9) {
            this.enemyInkDropCarry = Math.max(0, this.enemyInkDropCarry - 1);
            throttledCount += 1;
            spawned += 1;
          }
        }
        // Elite floor guarantee: killing an elite with ink drops always yields at least 1 drop
        if (e.elite && throttledCount === 0) {
          throttledCount = 1;
          spawned += 1;
          this.enemyInkDropCarry = Math.max(0, this.enemyInkDropCarry - 0.5);
        }
        this.enemyInkDropsSpawnedThisNight = spawned;
        dropCount = throttledCount;
      }
      if (
        e.elite &&
        !e.isBoss &&
        dropCount > 0 &&
        this.resolvedRunModifiers.eliteInkDropMult !== 1
      ) {
        dropCount = Math.max(
          1,
          Math.round(dropCount * this.resolvedRunModifiers.eliteInkDropMult),
        );
      }
      for (let d = 0; d < dropCount; d++) {
        const angle = e.isBoss
          ? (d / Math.max(1, dropCount)) * TWO_PI + this.rng.nextFloat(-0.08, 0.08)
          : this.rng.nextFloat(0, TWO_PI);
        const popSpeed = e.isBoss
          ? this.rng.nextFloat(120, 230)
          : this.rng.nextFloat(45, 115);
        this.drops.push({
          id: this.nextEntityId++,
          x: e.x,
          y: e.y,
          vx: Math.cos(angle) * popSpeed,
          vy: Math.sin(angle) * popSpeed,
          value: 1,
          magnetized: e.isBoss === true,
          age: 0,
        });
      }

      if (e.isBoss && e.id === this.bossRuntime.enemyId) {
        const victoryBufferSec =
          e.kind === INK_SEA_LORD_ID
            ? INK_SEA_LORD_VICTORY_BUFFER_SEC
            : e.kind === THOUSAND_LANTERNS_ID
              ? THOUSAND_LANTERNS_VICTORY_BUFFER_SEC
              : PAPER_JUDGE_VICTORY_BUFFER_SEC;
        resetBossRuntime(this.bossRuntime);
        this.resetLanternBossState();
        this.resetInkSeaBossState();
        this.bossKillClearTimer = victoryBufferSec;
        this.player.invulnTimer = Math.max(
          this.player.invulnTimer,
          victoryBufferSec,
        );
        // Magnetize ALL drops in the arena so the player never loses Boss spoils
        for (let di = 0; di < this.drops.length; di++) {
          this.drops[di].magnetized = true;
        }
        // Clear hostile enemy bullets so player cannot die unfairly during victory loot vacuum
        this.clearHostileEnemyProjectiles();
      }

      const killEv: SimEvent = {
        type: 'enemy_killed',
        tick: this.tick,
        enemyId: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        elite: e.elite,
      };
      this.events.emit(killEv);
      this.forwardCombatEventToCards(killEv);
    }

    list.length = write;

    // Resolve queued 5-Ember death residual flame AoEs with strict single-layer anti-recursion lock
    // and shared per-tick 35% Boss single-cast guardrail budget.
    if (allowEmberDetonate && this.pendingEmberDetonations.length > 0) {
      let anyKilledByDetonation = false;
      const prevBossCapActive = this.activeSpellCastBossCapActive;
      this.activeSpellCastBossCapActive = true;
      try {
        const dets = this.pendingEmberDetonations;
        if (dets.length > 1) {
          dets.sort((a, b) => a.sourceId - b.sourceId);
        }
        this.rebuildEnemyHash();
        for (let i = 0; i < dets.length; i++) {
          const det = dets[i];
          const hits = this.querySortedLiveEnemies(
            det.x,
            det.y,
            det.radius,
            this.emberDetonateBuf,
          );
          for (let j = 0; j < hits.length; j++) {
            const target = hits[j];
            if (target.hp <= 0) continue;
            // Residual detonation NEVER tags victims with emberDetonateOnDeath and NEVER chains!
            this.applyDamageToEnemy(target, det.damage, {
              crit: false,
              element: 'ember',
              isSpell: true,
              directional: false,
              fromX: det.x,
              fromY: det.y,
              knockback: 140,
            });
            if (target.hp <= 0) {
              if (this.emberDetonateMarks.size > 0) {
                this.emberDetonateMarks.delete(target.id);
              }
              anyKilledByDetonation = true;
            }
          }
          if (
            shouldEmitCappedKeystoneVfx(i, dets.length, MAX_KEYSTONE_SECONDARY_VFX)
          ) {
            this.spellEffects.push({
              id: this.nextEntityId++,
              element: 'ember',
              fusionType: null,
              handType: 'high_card',
              finalChips: Math.round(det.damage),
              finalMult: 1,
              finalScore: Math.round(det.damage),
              x: det.x,
              y: det.y,
              targetX: det.x,
              targetY: det.y,
              radius: det.radius,
              chainPoints: [],
              timer: 0.42,
              duration: 0.42,
            });
          }
        }
      } finally {
        this.activeSpellCastBossCapActive = prevBossCapActive;
        this.pendingEmberDetonations.length = 0;
        this.emberDetonateBuf.length = 0;
      }
      if (anyKilledByDetonation) {
        this.processEnemyDeaths(false);
      }
    }

    // Resolve queued N8+ fusing lantern_ghost friendly-fire counter blasts (strictly single-layer, zero player/Boss damage)
    if (allowEmberDetonate && this.pendingLanternCounterBlasts.length > 0) {
      let anyKilledByCounterBlast = false;
      try {
        const blasts = this.pendingLanternCounterBlasts;
        if (blasts.length > 1) {
          blasts.sort((a, b) => a.sourceId - b.sourceId);
        }
        this.rebuildEnemyHash();
        for (let i = 0; i < blasts.length; i++) {
          const blast = blasts[i];
          this.pushShockwave(
            'lantern_counter_blast',
            blast.x,
            blast.y,
            LANTERN_GHOST_COUNTER_BLAST_RADIUS,
            0.42,
            'ember',
          );
          const burnDps = Math.max(4, Math.round(blast.damage * 0.18));
          const hits = this.querySortedLiveEnemies(
            blast.x,
            blast.y,
            LANTERN_GHOST_COUNTER_BLAST_RADIUS,
            this.lanternCounterBlastBuf,
          );
          for (let j = 0; j < hits.length; j++) {
            const target = hits[j];
            if (target.hp <= 0 || target.isBoss) continue;
            this.applyDamageToEnemy(target, blast.damage, {
              crit: false,
              isSpell: false,
              directional: false,
              // Push caught enemies radially away from the player (never slamming nearby mobs into the player!)
              fromX: this.player.x,
              fromY: this.player.y,
              knockback: LANTERN_GHOST_COUNTER_BLAST_KNOCKBACK,
              element: 'ember',
            });
            if (target.hp > 0) {
              this.applyBurnToEnemy(
                target,
                LANTERN_GHOST_COUNTER_BLAST_BURN_SEC,
                burnDps,
                false,
              );
            } else {
              // Counter-blast flame cauterizes talisman_doll / splitting death-splits so clearing clutter never backfires
              target.isSplitChild = true;
              if (this.emberDetonateMarks.size > 0) {
                this.emberDetonateMarks.delete(target.id);
              }
              anyKilledByCounterBlast = true;
            }
          }
        }
      } finally {
        this.pendingLanternCounterBlasts.length = 0;
        this.lanternCounterBlastBuf.length = 0;
      }
      if (anyKilledByCounterBlast) {
        this.processEnemyDeaths(false);
      }
    }

    // Spawn queued split children safely after compacting enemies array (outer pass only)
    if (allowEmberDetonate && this.splitScratch.length > 0) {
      for (let s = 0; s < this.splitScratch.length; s++) {
        const sp = this.splitScratch[s];
        const baseAngle = Math.atan2(this.player.y - sp.y, this.player.x - sp.x) + Math.PI * 0.5;
        const def = getEnemyDef(sp.kind);
        const nightBaseHp = def.baseHp * this.getEffectiveEnemyHpScale(this.night);
        const desiredHp = Math.max(1, Math.round(sp.parentMaxHp * sp.hpFrac));
        const hpMult = nightBaseHp > 0 ? desiredHp / nightBaseHp : sp.hpFrac;

        for (let k = 0; k < sp.count && this.enemies.length < MAX_ACTIVE_ENEMIES; k++) {
          const spreadAngle =
            sp.count === 2
              ? baseAngle + k * Math.PI
              : baseAngle + (k / sp.count) * TWO_PI;
          const offsetX = Math.cos(spreadAngle) * 16;
          const offsetY = Math.sin(spreadAngle) * 16;
          const child = this.spawnEnemy(sp.kind, sp.x + offsetX, sp.y + offsetY, {
            elite: false,
            isSplitChild: true,
            hpMult,
            speedMult: sp.speedMult,
            radiusOverride: sp.radius,
            contactDamageMult: sp.contactDmgMult,
          });
          child.knockVx = Math.cos(spreadAngle) * sp.scatterSpeed;
          child.knockVy = Math.sin(spreadAngle) * sp.scatterSpeed;
        }
      }
      this.splitScratch.length = 0;
      this.rebuildEnemyHash();
    }
  }

  /** Returns true if any enemy self-destructed during this update pass. */
  private updateEnemies(dt: number): boolean {
    const list = this.enemies;
    const p = this.player;
    const minWall = this.arena.wallInset;
    const maxWallX = this.arena.width - this.arena.wallInset;
    const maxWallY = this.arena.height - this.arena.wallInset;
    const activeBossId = this.bossRuntime.enemyId;
    let hadSelfDestruct = false;

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0) continue;

      if (e.hitFlashTimer > 0) e.hitFlashTimer = tickDownTimer(e.hitFlashTimer, dt);
      if (e.slowTimer > 0) {
        e.slowTimer = tickDownTimer(e.slowTimer, dt);
        if (e.slowTimer === 0) {
          e.slowFactor = 1.0;
        }
      }
      if (e.frozenTimer > 0) {
        if (e.isBoss && e.frozenTimer > 0.35) {
          e.frozenTimer = 0.35;
        }
        e.frozenTimer = tickDownTimer(e.frozenTimer, dt);
      }
      if (e.attackCooldown > 0) e.attackCooldown = tickDownTimer(e.attackCooldown, dt);
      if (e.hasteTimer > 0) e.hasteTimer = tickDownTimer(e.hasteTimer, dt);
      if (e.reflectCooldown > 0) e.reflectCooldown = tickDownTimer(e.reflectCooldown, dt);
      if (e.reflectSilenceTimer && e.reflectSilenceTimer > 0) {
        e.reflectSilenceTimer = tickDownTimer(e.reflectSilenceTimer, dt);
      }
      if (e.armorBreakTimer && e.armorBreakTimer > 0) {
        e.armorBreakTimer = tickDownTimer(e.armorBreakTimer, dt);
      }
      if (e.barrageCooldown && e.barrageCooldown > 0) {
        e.barrageCooldown = tickDownTimer(e.barrageCooldown, dt);
      }

      const isFrozen = e.frozenTimer > 0;
      const isActiveBoss = e.isBoss === true && e.id === activeBossId;

      let moveVx = 0;
      let moveVy = 0;

      if (isActiveBoss) {
        const slowFactor = e.slowTimer > 0 ? e.slowFactor : 1.0;
        const hasteFactor = e.hasteTimer > 0 ? WATCHMAN_HASTE_SPEED_MULT : 1.0;
        const bossPhase3Boost =
          e.bossPhase === 3 ? this.resolvedRunModifiers.bossPhase3SpeedMult : 1;
        const effSpeed = e.speed * slowFactor * hasteFactor * bossPhase3Boost;
        const bossDt =
          dt * this.resolvedRunModifiers.bossAttackRateMult * bossPhase3Boost;
        const bossStep =
          e.kind === INK_SEA_LORD_ID
            ? this.stepInkSeaLordBoss(e, effSpeed, isFrozen, bossDt, dt)
            : e.kind === THOUSAND_LANTERNS_ID
              ? this.stepThousandLanternsBoss(e, effSpeed, isFrozen, bossDt, dt)
              : stepPaperJudgeBoss(
                  e,
                  this.bossRuntime,
                  p,
                  this.arena,
                  effSpeed,
                  isFrozen,
                  bossDt,
                  this.bossStepCallbacks,
                  dt,
                  this.resolvedRunModifiers.bossHighLampVariant,
                );
        if (bossStep.playerDied) {
          return hadSelfDestruct;
        }
        moveVx = bossStep.moveVx;
        moveVy = bossStep.moveVy;
      } else if (!isFrozen) {
        const toPx = p.x - e.x;
        const toPy = p.y - e.y;
        const distToPlayer = Math.hypot(toPx, toPy);
        const dirToPlayerX = distToPlayer > 1e-4 ? toPx / distToPlayer : 1;
        const dirToPlayerY = distToPlayer > 1e-4 ? toPy / distToPlayer : 0;
        const angleToPlayer = Math.atan2(dirToPlayerY, dirToPlayerX);
        const slowFactor = e.slowTimer > 0 ? e.slowFactor : 1.0;
        const hasteFactor = e.hasteTimer > 0 ? WATCHMAN_HASTE_SPEED_MULT : 1.0;
        const terrainMult = getTerrainMoveSpeedMult(e.x, e.y, this.arena, {
          isFlying:
            isFlyingEnemyKind(e.kind) ||
            (e.kind === 'ink_frog' && e.aiState === 'charge'),
          isBoss: e.isBoss === true,
        });
        const effSpeed = e.speed * slowFactor * hasteFactor * terrainMult;
        // Boss-Night Vanguard Commanders periodically unleash a 5-bullet aimed danger fan
        if (
          e.isVanguard &&
          e.barrageCooldown === 0 &&
          distToPlayer <= 560
        ) {
          const fanCount = 5;
          const spreadRad = 0.24; // ~13.7° between adjacent bullets
          const bSpeed = Math.min(350, 260 + (this.night - 1) * 5);
          const bDmg = Math.max(10, Math.round(e.contactDamage * 0.85));
          for (let b = 0; b < fanCount; b++) {
            const a = angleToPlayer + (b - 2) * spreadRad;
            this.spawnProjectile({
              owner: 'enemy',
              x: e.x + Math.cos(a) * (e.radius + 5),
              y: e.y + Math.sin(a) * (e.radius + 5),
              vx: Math.cos(a) * bSpeed,
              vy: Math.sin(a) * bSpeed,
              radius: 7.5,
              damage: bDmg,
              pierceLeft: 0,
              bouncesLeft: 0,
              lifetime: 2.5,
              maxLifetime: 2.5,
              knockback: 0,
              critChance: 0,
              critMult: 1,
            });
          }
          const cdMult =
            e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
          e.barrageCooldown = Math.max(
            2.4,
            (3.2 - (this.night - 7) * 0.06) * cdMult,
          );
        }

        switch (e.kind) {
          case 'paper_kite': {
            e.facingAngle = angleToPlayer;
            if (e.aiState === 'telegraph') {
              // Brief hover telegraph before firing vermilion danger bullet(s)
              moveVx = dirToPlayerX * effSpeed * 0.1;
              moveVy = dirToPlayerY * effSpeed * 0.1;
              e.chargeDirX = dirToPlayerX;
              e.chargeDirY = dirToPlayerY;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                const bulletSpeed =
                  this.night <= 1 ? 260 : Math.min(350, 260 + (this.night - 1) * 9);
                const dmg = Math.max(6, Math.round(e.contactDamage * 1.05));
                const baseAim = Math.atan2(e.chargeDirY, e.chargeDirX);
                const shotCount = e.elite && this.night >= PAPER_KITE_ELITE_MIN_NIGHT ? 3 : 1;
                const spreadStep = PAPER_KITE_ELITE_SPREAD_RAD; // ~13.7° elite fan
                for (let s = 0; s < shotCount; s++) {
                  const a =
                    shotCount > 1
                      ? baseAim + (s - (shotCount - 1) * 0.5) * spreadStep
                      : baseAim;
                  const sx = Math.cos(a);
                  const sy = Math.sin(a);
                  this.spawnProjectile({
                    owner: 'enemy',
                    x: e.x + sx * (e.radius + 4),
                    y: e.y + sy * (e.radius + 4),
                    vx: sx * bulletSpeed,
                    vy: sy * bulletSpeed,
                    radius: 7,
                    damage: dmg,
                    pierceLeft: 0,
                    bouncesLeft: 0,
                    lifetime: 2.4,
                    maxLifetime: 2.4,
                    knockback: 0,
                    critChance: 0,
                    critMult: 1,
                  });
                }
                const kiteBaseCd =
                  this.night <= 1 ? 2.6 : Math.max(1.55, 2.6 - (this.night - 1) * 0.11);
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'chase';
                e.aiTimer = kiteBaseCd * cdMult;
              }
            } else {
              // Maintain 260-340px mid-range harassment band
              if (distToPlayer > 340) {
                moveVx = dirToPlayerX * effSpeed;
                moveVy = dirToPlayerY * effSpeed;
              } else if (distToPlayer < 240) {
                moveVx = -dirToPlayerX * effSpeed * 0.85;
                moveVy = -dirToPlayerY * effSpeed * 0.85;
              } else {
                const strafeDir = e.id % 2 === 0 ? 1 : -1;
                moveVx = -dirToPlayerY * effSpeed * 0.45 * strafeDir;
                moveVy = dirToPlayerX * effSpeed * 0.45 * strafeDir;
              }
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
                if (e.aiTimer > 0) break;
              }
              if (distToPlayer <= 480) {
                e.aiState = 'telegraph';
                e.aiTimer = PAPER_KITE_TELEGRAPH_SEC;
                e.chargeDirX = dirToPlayerX;
                e.chargeDirY = dirToPlayerY;
              }
            }
            break;
          }

          case 'lantern_ghost': {
            e.facingAngle = angleToPlayer;
            if (e.aiState === 'fuse') {
              // Swelling fuse: creeps slowly, detonates at 0 unless killed first!
              e.telegraphRadius = LANTERN_GHOST_BLAST_RADIUS;
              moveVx = dirToPlayerX * effSpeed * 0.25;
              moveVy = dirToPlayerY * effSpeed * 0.25;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                this.pushShockwave(
                  'lantern_blast',
                  e.x,
                  e.y,
                  LANTERN_GHOST_BLAST_RADIUS,
                  0.38,
                  'ember',
                );
                const blastR = LANTERN_GHOST_BLAST_RADIUS + p.radius;
                const died =
                  distToPlayer <= blastR &&
                  this.applyDamageToPlayer(Math.round(e.contactDamage * 2.2));
                e.selfDestructed = true;
                e.hp = 0;
                hadSelfDestruct = true;
                if (died) return true;
                continue;
              }
            } else {
              moveVx = dirToPlayerX * effSpeed;
              moveVy = dirToPlayerY * effSpeed;
              if (distToPlayer <= LANTERN_GHOST_FUSE_TRIGGER_DIST) {
                e.aiState = 'fuse';
                e.aiTimer = LANTERN_GHOST_FUSE_SEC;
                e.telegraphRadius = LANTERN_GHOST_BLAST_RADIUS;
              }
            }
            break;
          }

          case 'shadow_umbrella': {
            // Limited turn speed lets agile players dash behind its 130° front shield!
            const angleDiff = normalizeAngle(angleToPlayer - e.facingAngle);
            const maxTurn = SHADOW_UMBRELLA_TURN_RATE * dt;
            e.facingAngle = normalizeAngle(
              e.facingAngle + clamp(angleDiff, -maxTurn, maxTurn),
            );
            moveVx = dirToPlayerX * effSpeed;
            moveVy = dirToPlayerY * effSpeed;
            break;
          }

          case 'crow_flock': {
            if (e.aiState === 'telegraph') {
              moveVx = e.chargeDirX * effSpeed * 0.1;
              moveVy = e.chargeDirY * effSpeed * 0.1;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                e.aiState = 'charge';
                e.aiTimer = CROW_CHARGE_SEC;
              }
            } else if (e.aiState === 'charge') {
              const diveSpeed = effSpeed * CROW_CHARGE_SPEED_MULT;
              moveVx = e.chargeDirX * diveSpeed;
              moveVy = e.chargeDirY * diveSpeed;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              const nextX = e.x + moveVx * dt;
              const nextY = e.y + moveVy * dt;
              const hitWall =
                nextX <= minWall + e.radius + 1 ||
                nextX >= maxWallX - e.radius - 1 ||
                nextY <= minWall + e.radius + 1 ||
                nextY >= maxWallY - e.radius - 1;
              const hitObstacle =
                hitsBlockingObstacle(nextX, nextY, e.radius, this.arena) !== null;
              if (e.aiTimer === 0 || hitWall || hitObstacle) {
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'cooldown';
                e.aiTimer = CROW_COOLDOWN_SEC * cdMult;
              }
            } else if (e.aiState === 'cooldown') {
              e.facingAngle = angleToPlayer;
              moveVx = dirToPlayerX * effSpeed * 0.72;
              moveVy = dirToPlayerY * effSpeed * 0.72;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'chase';
                e.aiTimer = 0.25 * cdMult;
              }
            } else {
              e.facingAngle = angleToPlayer;
              moveVx = dirToPlayerX * effSpeed;
              moveVy = dirToPlayerY * effSpeed;
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
                if (e.aiTimer > 0) break;
              }
              if (distToPlayer <= CROW_TELEGRAPH_RANGE) {
                e.aiState = 'telegraph';
                e.aiTimer = CROW_TELEGRAPH_SEC;
                e.chargeDirX = dirToPlayerX;
                e.chargeDirY = dirToPlayerY;
                e.facingAngle = angleToPlayer;
              }
            }
            break;
          }

          case 'inkstone_golem': {
            e.facingAngle = angleToPlayer;
            if (e.aiState === 'telegraph') {
              // Heavy slam wind-up: stationary with clear 135px warning ring
              e.telegraphRadius = INKSTONE_SLAM_RADIUS;
              moveVx = 0;
              moveVy = 0;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                this.pushShockwave(
                  'inkstone_slam',
                  e.x,
                  e.y,
                  INKSTONE_SLAM_RADIUS,
                  0.42,
                );
                if (distToPlayer <= INKSTONE_SLAM_RADIUS + p.radius) {
                  const died = this.applyDamageToPlayer(
                    Math.round(e.contactDamage * 1.5),
                  );
                  if (died) return hadSelfDestruct;
                }
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'chase';
                e.aiTimer = INKSTONE_SLAM_COOLDOWN_SEC * cdMult;
                e.telegraphRadius = 0;
              }
            } else {
              moveVx = dirToPlayerX * effSpeed;
              moveVy = dirToPlayerY * effSpeed;
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
                if (e.aiTimer > 0) break;
              }
              if (distToPlayer <= INKSTONE_SLAM_TRIGGER_RANGE) {
                e.aiState = 'telegraph';
                e.aiTimer = INKSTONE_SLAM_TELEGRAPH_SEC;
                e.telegraphRadius = INKSTONE_SLAM_RADIUS;
              }
            }
            break;
          }

          case 'night_watchman': {
            e.facingAngle = angleToPlayer;
            if (e.aiState === 'telegraph') {
              // Raising watchman gong before ringing haste aura
              e.telegraphRadius = WATCHMAN_GONG_RADIUS;
              moveVx = dirToPlayerX * effSpeed * 0.15;
              moveVy = dirToPlayerY * effSpeed * 0.15;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                this.pushShockwave(
                  'gong_pulse',
                  e.x,
                  e.y,
                  WATCHMAN_GONG_RADIUS,
                  0.45,
                );
                const allies = this.enemyHash.queryCircle(
                  e.x,
                  e.y,
                  WATCHMAN_GONG_RADIUS,
                  this.queryBuf,
                  true,
                );
                for (let a = 0; a < allies.length; a++) {
                  const ally = allies[a];
                  if (ally.hp > 0) {
                    ally.hasteTimer = Math.max(
                      ally.hasteTimer,
                      WATCHMAN_HASTE_DURATION_SEC,
                    );
                  }
                }
                e.aiState = 'chase';
                const watchmanCd =
                  this.night <= 1
                    ? WATCHMAN_GONG_COOLDOWN_SEC
                    : Math.max(2.6, WATCHMAN_GONG_COOLDOWN_SEC - (this.night - 1) * 0.06);
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiTimer = watchmanCd * cdMult;
                e.telegraphRadius = 0;
              }
            } else {
              // Maintain 200-270px mid-range support spacing
              if (distToPlayer > 270) {
                moveVx = dirToPlayerX * effSpeed;
                moveVy = dirToPlayerY * effSpeed;
              } else if (distToPlayer < 185) {
                moveVx = -dirToPlayerX * effSpeed * 0.8;
                moveVy = -dirToPlayerY * effSpeed * 0.8;
              } else {
                const strafeDir = e.id % 2 === 0 ? 1 : -1;
                moveVx = -dirToPlayerY * effSpeed * 0.35 * strafeDir;
                moveVy = dirToPlayerX * effSpeed * 0.35 * strafeDir;
              }
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
                if (e.aiTimer > 0) break;
              }
              e.aiState = 'telegraph';
              e.aiTimer = WATCHMAN_GONG_TELEGRAPH_SEC;
              e.telegraphRadius = WATCHMAN_GONG_RADIUS;
            }
            break;
          }

          case 'ink_frog': {
            // Ink Frog (墨蛙): rhythmic stalk -> 0.62s crouch telegraph -> 0.28s locked amphibious leap -> 0.78s recovery
            if (e.aiState === 'telegraph') {
              moveVx = e.chargeDirX * effSpeed * 0.08;
              moveVy = e.chargeDirY * effSpeed * 0.08;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                e.aiState = 'charge';
                e.aiTimer = INK_FROG_LEAP_SEC;
              }
            } else if (e.aiState === 'charge') {
              const leapSpeed = effSpeed * INK_FROG_LEAP_SPEED_MULT;
              moveVx = e.chargeDirX * leapSpeed;
              moveVy = e.chargeDirY * leapSpeed;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              const nextX = e.x + moveVx * dt;
              const nextY = e.y + moveVy * dt;
              const hitWall =
                nextX <= minWall + e.radius + 1 ||
                nextX >= maxWallX - e.radius - 1 ||
                nextY <= minWall + e.radius + 1 ||
                nextY >= maxWallY - e.radius - 1;
              const hitObstacle =
                hitsBlockingObstacle(nextX, nextY, e.radius, this.arena) !== null;
              if (e.aiTimer === 0 || hitWall || hitObstacle) {
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'cooldown';
                e.aiTimer = INK_FROG_COOLDOWN_SEC * cdMult;
              }
            } else if (e.aiState === 'cooldown') {
              e.facingAngle = angleToPlayer;
              moveVx = dirToPlayerX * effSpeed * 0.22;
              moveVy = dirToPlayerY * effSpeed * 0.22;
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                e.aiState = 'chase';
                e.aiTimer = 0.35 * cdMult;
              }
            } else {
              e.facingAngle = angleToPlayer;
              if (distToPlayer > 1e-4) {
                moveVx = dirToPlayerX * effSpeed;
                moveVy = dirToPlayerY * effSpeed;
              }
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
              }
              if (
                e.aiTimer === 0 &&
                distToPlayer <= INK_FROG_TRIGGER_RANGE &&
                distToPlayer >= 48
              ) {
                e.aiState = 'telegraph';
                e.aiTimer = INK_FROG_TELEGRAPH_SEC;
                e.chargeDirX = dirToPlayerX;
                e.chargeDirY = dirToPlayerY;
                e.facingAngle = angleToPlayer;
              }
            }
            break;
          }

          case 'folding_fan': {
            // Folding Fan Puppet (折扇傀): arc-strafe at mid-range -> 0.70s open-fan windup -> 3-dart spread fan
            if (e.aiState === 'telegraph') {
              moveVx = dirToPlayerX * effSpeed * 0.12;
              moveVy = dirToPlayerY * effSpeed * 0.12;
              // Track during first 55% of windup, then lock aim cleanly for final 45% dodge window
              if (e.aiTimer > FOLDING_FAN_TELEGRAPH_SEC * 0.45) {
                e.chargeDirX = dirToPlayerX;
                e.chargeDirY = dirToPlayerY;
                e.facingAngle = angleToPlayer;
              }
              e.aiTimer = tickDownTimer(e.aiTimer, dt);
              if (e.aiTimer === 0) {
                const bulletSpeed = Math.min(255, 190 + Math.max(0, this.night - 1) * 4.5);
                const dmg = Math.max(4, Math.round(e.contactDamage * 0.65));
                const baseAim = Math.atan2(e.chargeDirY, e.chargeDirX);
                const shotCount =
                  e.elite && this.night >= FOLDING_FAN_ELITE_MIN_NIGHT ? 5 : 3;
                const spreadStep =
                  shotCount >= 5
                    ? FOLDING_FAN_ELITE_SPREAD_RAD
                    : FOLDING_FAN_SPREAD_RAD;
                for (let s = 0; s < shotCount; s++) {
                  const a = baseAim + (s - (shotCount - 1) * 0.5) * spreadStep;
                  const sx = Math.cos(a);
                  const sy = Math.sin(a);
                  this.spawnProjectile({
                    owner: 'enemy',
                    x: e.x + sx * (e.radius + 5),
                    y: e.y + sy * (e.radius + 5),
                    vx: sx * bulletSpeed,
                    vy: sy * bulletSpeed,
                    radius: 6.5,
                    damage: dmg,
                    pierceLeft: 0,
                    bouncesLeft: 0,
                    lifetime: 1.9,
                    maxLifetime: 1.9,
                    knockback: 0,
                    critChance: 0,
                    critMult: 1,
                  });
                }
                const cdMult =
                  e.affixes.length > 0 && e.affixes.includes('swift') ? 0.75 : 1.0;
                const fanCd =
                  this.night <= 2
                    ? FOLDING_FAN_COOLDOWN_SEC
                    : Math.max(2.35, FOLDING_FAN_COOLDOWN_SEC - (this.night - 2) * 0.05);
                e.aiState = 'chase';
                e.aiTimer = fanCd * cdMult;
              }
            } else {
              e.facingAngle = angleToPlayer;
              const orbitDir = e.id % 2 === 0 ? 1 : -1;
              if (distToPlayer > 330) {
                moveVx = dirToPlayerX * effSpeed * 0.88 - dirToPlayerY * effSpeed * 0.35 * orbitDir;
                moveVy = dirToPlayerY * effSpeed * 0.88 + dirToPlayerX * effSpeed * 0.35 * orbitDir;
              } else if (distToPlayer < 215) {
                moveVx = -dirToPlayerX * effSpeed * 0.7 - dirToPlayerY * effSpeed * 0.45 * orbitDir;
                moveVy = -dirToPlayerY * effSpeed * 0.7 + dirToPlayerX * effSpeed * 0.45 * orbitDir;
              } else {
                moveVx = -dirToPlayerY * effSpeed * 0.58 * orbitDir;
                moveVy = dirToPlayerX * effSpeed * 0.58 * orbitDir;
              }
              if (e.aiTimer > 0) {
                e.aiTimer = tickDownTimer(e.aiTimer, dt);
              }
              if (e.aiTimer === 0 && distToPlayer <= 420) {
                e.aiState = 'telegraph';
                e.aiTimer = FOLDING_FAN_TELEGRAPH_SEC;
                e.chargeDirX = dirToPlayerX;
                e.chargeDirY = dirToPlayerY;
              }
            }
            break;
          }

          default: {
            // ink_spirit & talisman_doll: direct relentless pursuit
            e.facingAngle = angleToPlayer;
            if (distToPlayer > 1e-4) {
              moveVx = dirToPlayerX * effSpeed;
              moveVy = dirToPlayerY * effSpeed;
            }
            break;
          }
        }
      }

      // Soft separation using spatial hash (reduced for Boss & diving crow flocks)
      let sepX = 0;
      let sepY = 0;
      const neighbors = this.enemyHash.queryCircle(
        e.x,
        e.y,
        e.radius + 4,
        this.sepBuf,
        true,
      );
      for (let j = 0; j < neighbors.length; j++) {
        const other = neighbors[j];
        if (other.id === e.id || other.hp <= 0) continue;
        const dx = e.x - other.x;
        const dy = e.y - other.y;
        const dSq = dx * dx + dy * dy;
        const minDist = e.radius + other.radius + 4;
        if (dSq < minDist * minDist) {
          if (dSq > 1e-4) {
            const d = Math.sqrt(dSq);
            const push = (minDist - d) / minDist;
            sepX += (dx / d) * push;
            sepY += (dy / d) * push;
          } else {
            const angle = (e.id % 12) * (TWO_PI / 12);
            sepX += Math.cos(angle) * 0.5;
            sepY += Math.sin(angle) * 0.5;
          }
        }
      }

      if (sepX !== 0 || sepY !== 0) {
        const sepStrength = e.isBoss
          ? 15
          : isFrozen
            ? 45
            : (e.kind === 'crow_flock' || e.kind === 'ink_frog') && e.aiState === 'charge'
              ? 55
              : 135;
        e.vx = moveVx + sepX * sepStrength + e.knockVx;
        e.vy = moveVy + sepY * sepStrength + e.knockVy;
      } else {
        e.vx = moveVx + e.knockVx;
        e.vy = moveVy + e.knockVy;
      }

      if (e.knockVx !== 0 || e.knockVy !== 0) {
        e.knockVx *= KNOCKBACK_DECAY;
        e.knockVy *= KNOCKBACK_DECAY;
        if (Math.abs(e.knockVx) < 1) e.knockVx = 0;
        if (Math.abs(e.knockVy) < 1) e.knockVy = 0;
      }

      e.x = clamp(e.x + e.vx * dt, minWall + e.radius, maxWallX - e.radius);
      e.y = clamp(e.y + e.vy * dt, minWall + e.radius, maxWallY - e.radius);
      if (!e.isBoss && this.arena.obstacles && this.arena.obstacles.length > 0) {
        resolveCircleObstacleCollision(e, e.radius, this.arena);
      }

      // Contact damage check (fast-skipped while player is invuln, enemy on cooldown, or Boss transitioning)
      if (
        p.invulnTimer <= 0 &&
        e.attackCooldown <= 0 &&
        !(isActiveBoss && this.bossRuntime.phaseTransitionTimer > 0)
      ) {
        const cdx = p.x - e.x;
        const cdy = p.y - e.y;
        const contactR = p.radius + e.radius - 2;
        if (cdx * cdx + cdy * cdy <= contactR * contactR) {
          e.attackCooldown = 0.4;
          const died = this.applyDamageToPlayer(e.contactDamage);
          const cdist = Math.hypot(cdx, cdy);
          if (cdist > 1e-4) {
            const kbResist = e.isBoss
              ? e.kind === INK_SEA_LORD_ID
                ? INK_SEA_LORD_KNOCKBACK_RESIST
                : e.kind === THOUSAND_LANTERNS_ID
                  ? THOUSAND_LANTERNS_KNOCKBACK_RESIST
                  : PAPER_JUDGE_KNOCKBACK_RESIST
              : getEnemyDef(e.kind as EnemyId).knockbackResist;
            const bounce = 140 * (1 - kbResist * 0.6);
            e.knockVx -= (cdx / cdist) * bounce;
            e.knockVy -= (cdy / cdist) * bounce;
          }
          if (died) {
            return hadSelfDestruct;
          }
        }
      }
    }

    return hadSelfDestruct;
  }

  /** Returns true if player died from this hit. */
  private applyDamageToPlayer(rawDamage: number): boolean {
    const p = this.player;
    if (p.invulnTimer > 0 || this.phase !== 'combat') {
      return false;
    }

    const dodgeChance = clamp(
      Number.isFinite(p.stats.dodge) ? p.stats.dodge : 0,
      0,
      DODGE_CAP,
    );
    if (dodgeChance > 0 && this.rng.chance(dodgeChance)) {
      p.invulnTimer = 0.2;
      this.events.emit({
        type: 'player_damaged',
        tick: this.tick,
        amount: 0,
        dodged: true,
        hpAfter: p.hp,
      });
      return false;
    }

    const amount = computeMitigatedDamage(rawDamage, p.stats.armor);
    p.hp = Math.max(0, p.hp - amount);
    p.invulnTimer = HURT_INVULN_SEC;
    p.hurtTimer = HURT_FLASH_SEC;

    this.events.emit({
      type: 'player_damaged',
      tick: this.tick,
      amount,
      dodged: false,
      hpAfter: p.hp,
    });

    if (p.hp <= 0) {
      this.phase = 'defeat';
      this.events.emit({
        type: 'player_died',
        tick: this.tick,
        night: this.night,
      });
      return true;
    }

    return false;
  }

  private tickDownTimedList(list: { timer: number }[], dt: number): void {
    if (list.length === 0) return;
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      item.timer -= dt;
      if (item.timer > 0) {
        list[write++] = item;
      }
    }
    list.length = write;
  }

  private updateDrops(dt: number): void {
    const list = this.drops;
    if (list.length === 0) return;

    const p = this.player;
    const effPickupRange = clampPickupRange(p.stats.pickupRange);
    const pickupRangeSq = effPickupRange * effPickupRange;
    const collectR = p.radius + 12;
    const collectRSq = collectR * collectR;
    const minX = this.arena.wallInset + 8;
    const maxX = this.arena.width - this.arena.wallInset - 8;
    const minY = this.arena.wallInset + 8;
    const maxY = this.arena.height - this.arena.wallInset - 8;
    const fastVacuum = this.bossKillClearTimer > 0;
    const pullBlend = Math.min(1, dt * (fastVacuum ? 22 : 14));

    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      d.age += dt;

      const dx = p.x - d.x;
      const dy = p.y - d.y;
      const distSq = dx * dx + dy * dy;

      if (!d.magnetized && distSq <= pickupRangeSq) {
        d.magnetized = true;
      }

      if (d.magnetized && distSq > 1e-4) {
        const dist = Math.sqrt(distSq);
        const pullSpeed = fastVacuum ? 820 : Math.min(540, 260 + d.age * 220);
        const targetVx = (dx / dist) * pullSpeed;
        const targetVy = (dy / dist) * pullSpeed;
        d.vx += (targetVx - d.vx) * pullBlend;
        d.vy += (targetVy - d.vy) * pullBlend;
      } else {
        d.vx *= DROP_POP_FRICTION;
        d.vy *= DROP_POP_FRICTION;
      }

      d.x = clamp(d.x + d.vx * dt, minX, maxX);
      d.y = clamp(d.y + d.vy * dt, minY, maxY);
      if (!d.magnetized && this.arena.obstacles && this.arena.obstacles.length > 0) {
        resolveCircleObstacleCollision(d, 8, this.arena);
      }

      const ndx = p.x - d.x;
      const ndy = p.y - d.y;
      if (ndx * ndx + ndy * ndy <= collectRSq) {
        this.inkDrops += d.value;
        this.events.emit({
          type: 'ink_collected',
          tick: this.tick,
          amount: d.value,
          totalInk: this.inkDrops,
        });
        continue;
      }

      list[write++] = d;
    }
    list.length = write;
  }

  private collectAllRemainingDrops(): void {
    const list = this.drops;
    if (list.length === 0) return;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      this.inkDrops += d.value;
      this.events.emit({
        type: 'ink_collected',
        tick: this.tick,
        amount: d.value,
        totalInk: this.inkDrops,
      });
    }
    list.length = 0;
  }

  private completeNight(): void {
    const settlement = settleNightEndEconomy(
      this.inkDrops,
      this.night,
      this.player.walkerId,
      this.wicks,
      WICKS_BY_ID,
      this.resolvedRunModifiers.maxInterestOverride,
    );
    this.inkDrops = settlement.inkAfter;
    this.lastInterestEarned = settlement.interestEarned;

    this.phase = this.night >= MAX_NIGHTS ? 'victory' : 'shop';
    if (this.phase === 'shop') {
      this.stripTemporaryWicks();
    }
    this.events.emit({
      type: 'night_cleared',
      tick: this.tick,
      night: this.night,
      interestEarned: settlement.interestEarned,
    });
  }

  // --- Night 14 Multi-Phase Arena-Hazard Boss: Thousand Lantern Pavilion (千灯阁) ---

  private resetNight1LanternState(): void {
    this.night1Lantern = null;
    this.night1LanternSpawnMask = 0;
    this.night1LanternsLit = 0;
  }

  private updateNight1Lantern(dt: number): void {
    const elapsedSec = this.nightElapsedTicks * FIXED_DT;

    if (this.night1Lantern === null) {
      for (let i = 0; i < NIGHT1_LANTERN_SPAWN_TIMES_SEC.length; i++) {
        const bit = 1 << i;
        if ((this.night1LanternSpawnMask & bit) !== 0) continue;
        if (elapsedSec < NIGHT1_LANTERN_SPAWN_TIMES_SEC[i]) continue;

        this.night1LanternSpawnMask |= bit;
        const minX = this.arena.wallInset + 170;
        const maxX = Math.max(minX, this.arena.width - this.arena.wallInset - 170);
        const minY = this.arena.wallInset + 165;
        const maxY = Math.max(minY, this.arena.height - this.arena.wallInset - 220);

        const ang = this.rng.nextFloat(0, TWO_PI);
        let lx = clamp(this.player.x + Math.cos(ang) * 225, minX, maxX);
        let ly = clamp(this.player.y + Math.sin(ang) * 225, minY, maxY);

        // If wall clamping left the lantern too close to the player, place toward courtyard center
        if (Math.hypot(lx - this.player.x, ly - this.player.y) < 120) {
          const cx = this.arena.width * 0.5;
          const cy = this.arena.height * 0.5;
          const toCx = cx - this.player.x;
          const toCy = cy - this.player.y;
          const toLen = Math.hypot(toCx, toCy);
          if (toLen > 1) {
            lx = clamp(this.player.x + (toCx / toLen) * 225, minX, maxX);
            ly = clamp(this.player.y + (toCy / toLen) * 225, minY, maxY);
          } else {
            lx = clamp(cx + 225, minX, maxX);
            ly = clamp(cy, minY, maxY);
          }
        }

        if (this.arena.obstacles && this.arena.obstacles.length > 0) {
          const safeL = findSafePointClearOfObstacles(
            lx,
            ly,
            NIGHT1_LANTERN_RADIUS_PX * 0.45,
            this.arena,
            { minX, maxX, minY, maxY },
          );
          lx = safeL.x;
          ly = safeL.y;
        }

        this.night1Lantern = {
          index: i + 1,
          x: lx,
          y: ly,
          radius: NIGHT1_LANTERN_RADIUS_PX,
          timeRemaining: NIGHT1_LANTERN_DURATION_SEC,
          maxDuration: NIGHT1_LANTERN_DURATION_SEC,
          chargeSec: 0,
          chargeRequired: NIGHT1_LANTERN_CHARGE_SEC,
          playerInside: false,
        };
        break;
      }
      return;
    }

    const lantern = this.night1Lantern;
    lantern.timeRemaining = Math.max(0, lantern.timeRemaining - dt);
    const dx = this.player.x - lantern.x;
    const dy = this.player.y - lantern.y;
    // Include 60% of player body radius so stepping visibly across the warm-gold rim counts as inside
    const standRadius = lantern.radius + this.player.radius * 0.6;
    const inside = dx * dx + dy * dy <= standRadius * standRadius;
    lantern.playerInside = inside;

    if (inside) {
      lantern.chargeSec = Math.min(lantern.chargeRequired, lantern.chargeSec + dt);
      if (lantern.chargeSec >= lantern.chargeRequired) {
        this.igniteNight1Lantern();
        return;
      }
    } else if (lantern.chargeSec > 0) {
      lantern.chargeSec = Math.max(
        0,
        lantern.chargeSec - dt * NIGHT1_LANTERN_CHARGE_DECAY_RATE,
      );
    }

    if (lantern.timeRemaining <= 0) {
      this.night1Lantern = null;
    }
  }

  private igniteNight1Lantern(): void {
    const lantern = this.night1Lantern;
    if (!lantern) return;
    const lx = lantern.x;
    const ly = lantern.y;
    this.night1Lantern = null;
    this.night1LanternsLit += 1;

    this.pushShockwave(
      'guiding_lantern_burst',
      lx,
      ly,
      NIGHT1_LANTERN_BURST_RADIUS_PX,
      0.48,
    );

    const burstRadiusSq = NIGHT1_LANTERN_BURST_RADIUS_PX * NIGHT1_LANTERN_BURST_RADIUS_PX;
    let damagedAny = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hp <= 0) continue;
      const dx = e.x - lx;
      const dy = e.y - ly;
      const maxD = NIGHT1_LANTERN_BURST_RADIUS_PX + e.radius;
      if (dx * dx + dy * dy <= maxD * maxD || dx * dx + dy * dy <= burstRadiusSq) {
        this.applyDamageToEnemy(e, NIGHT1_LANTERN_BURST_DAMAGE, {
          crit: false,
          isSpell: false,
          directional: true,
          fromX: lx,
          fromY: ly,
          knockback: NIGHT1_LANTERN_BURST_KNOCKBACK,
        });
        damagedAny = true;
      }
    }
    if (damagedAny) {
      this.processEnemyDeaths();
    }

    const minX = this.arena.wallInset + 22;
    const maxX = Math.max(minX, this.arena.width - this.arena.wallInset - 22);
    const minY = this.arena.wallInset + 22;
    const maxY = Math.max(minY, this.arena.height - this.arena.wallInset - 22);
    for (let i = 0; i < NIGHT1_LANTERN_BONUS_INK_DROPS; i++) {
      const a = (i / NIGHT1_LANTERN_BONUS_INK_DROPS) * TWO_PI;
      this.drops.push({
        id: this.nextEntityId++,
        x: clamp(lx + Math.cos(a) * 44, minX, maxX),
        y: clamp(ly + Math.sin(a) * 44, minY, maxY),
        vx: Math.cos(a) * 90,
        vy: Math.sin(a) * 90,
        value: 1,
        magnetized: true,
        age: 0,
      });
    }

    // Grant 1 bonus card draw only when hand has open space (zero accidental burnout)
    const effectiveLimit = this.getEffectiveHandLimit();
    if (this.cardEngine.getHand().length < effectiveLimit) {
      const drawnRes = this.cardEngine.drawCards(
        1,
        this.getCardEngineBaseHandLimit(),
        this.rng,
      );
      this.deckCacheDirty = true;
      this.emitCardDrawResults(drawnRes.drawn, drawnRes.burnedOut);
    }
  }

  private resetInkWellspringState(): void {
    this.inkWellspring = null;
    this.inkWellspringSpawned = false;
    this.inkWellspringsLit = 0;
  }

  private updateInkWellspring(dt: number): void {
    const elapsedSec = this.nightElapsedTicks * FIXED_DT;

    if (this.inkWellspring === null) {
      if (this.inkWellspringSpawned || elapsedSec < INK_WELLSPRING_SPAWN_TIME_SEC) {
        return;
      }
      this.inkWellspringSpawned = true;

      const minX = this.arena.wallInset + INK_WELLSPRING_WALL_MARGIN_PX;
      const maxX = Math.max(minX, this.arena.width - this.arena.wallInset - INK_WELLSPRING_WALL_MARGIN_PX);
      const minY = this.arena.wallInset + INK_WELLSPRING_WALL_MARGIN_PX;
      const maxY = Math.max(minY, this.arena.height - this.arena.wallInset - INK_WELLSPRING_SOUTH_WALL_MARGIN_PX);

      const baseAng = this.rng.nextFloat(0, TWO_PI);
      const targetDist = this.rng.nextFloat(INK_WELLSPRING_MIN_DIST_PX, INK_WELLSPRING_MAX_DIST_PX);

      let bestX = clamp(this.player.x + Math.cos(baseAng) * targetDist, minX, maxX);
      let bestY = clamp(this.player.y + Math.sin(baseAng) * targetDist, minY, maxY);
      let bestScore = Number.POSITIVE_INFINITY;

      // Deterministic 12-spoke search (zero extra RNG rolls) ensuring [210, 350]px from player,
      // >= 150px/220px wall clearance, and preferring the clean 720p vertical play band (|dy| <= 220px).
      for (let k = 0; k < 12; k++) {
        const a = baseAng + (k / 12) * TWO_PI;
        const cx = clamp(this.player.x + Math.cos(a) * targetDist, minX, maxX);
        const cy = clamp(this.player.y + Math.sin(a) * targetDist, minY, maxY);
        const d = Math.hypot(cx - this.player.x, cy - this.player.y);
        const rangeErr =
          d < INK_WELLSPRING_MIN_DIST_PX
            ? INK_WELLSPRING_MIN_DIST_PX - d
            : d > INK_WELLSPRING_MAX_DIST_PX
              ? d - INK_WELLSPRING_MAX_DIST_PX
              : 0;
        const yBandErr = Math.max(0, Math.abs(cy - this.player.y) - INK_WELLSPRING_VIEWPORT_HALF_Y_PX);
        const score = rangeErr * 1000 + yBandErr;
        if (score < bestScore) {
          bestScore = score;
          bestX = cx;
          bestY = cy;
          if (score === 0) break;
        }
      }

      if (bestScore > 0) {
        const centerX = this.arena.width * 0.5;
        const centerY = this.arena.height * 0.5;
        const toCx = centerX - this.player.x;
        const toCy = centerY - this.player.y;
        const toLen = Math.hypot(toCx, toCy);
        if (toLen > 1) {
          const fx = clamp(this.player.x + (toCx / toLen) * targetDist, minX, maxX);
          const fy = clamp(this.player.y + (toCy / toLen) * targetDist, minY, maxY);
          const fd = Math.hypot(fx - this.player.x, fy - this.player.y);
          const fRangeErr =
            fd < INK_WELLSPRING_MIN_DIST_PX
              ? INK_WELLSPRING_MIN_DIST_PX - fd
              : fd > INK_WELLSPRING_MAX_DIST_PX
                ? fd - INK_WELLSPRING_MAX_DIST_PX
                : 0;
          const fYBandErr = Math.max(0, Math.abs(fy - this.player.y) - INK_WELLSPRING_VIEWPORT_HALF_Y_PX);
          const fScore = fRangeErr * 1000 + fYBandErr;
          if (fScore < bestScore) {
            bestX = fx;
            bestY = fy;
          }
        }
      }

      if (this.arena.obstacles && this.arena.obstacles.length > 0) {
        const safeWs = findSafePointClearOfObstacles(
          bestX,
          bestY,
          INK_WELLSPRING_RADIUS_PX * 0.45,
          this.arena,
          { minX, maxX, minY, maxY },
        );
        bestX = safeWs.x;
        bestY = safeWs.y;
      }

      this.inkWellspring = {
        x: bestX,
        y: bestY,
        radius: INK_WELLSPRING_RADIUS_PX,
        timeRemaining: INK_WELLSPRING_DURATION_SEC,
        maxDuration: INK_WELLSPRING_DURATION_SEC,
        chargeSec: 0,
        chargeRequired: INK_WELLSPRING_CHARGE_SEC,
        playerInside: false,
        bonusInkDrops: getInkWellspringBonusInkDrops(this.night),
      };
      return;
    }

    const ws = this.inkWellspring;
    ws.timeRemaining = Math.max(0, ws.timeRemaining - dt);
    const dx = this.player.x - ws.x;
    const dy = this.player.y - ws.y;
    // Include 60% of player body radius so stepping visibly across the jade-gold rim counts as inside
    const standRadius = ws.radius + this.player.radius * 0.6;
    const inside = dx * dx + dy * dy <= standRadius * standRadius;
    ws.playerInside = inside;

    if (inside) {
      ws.chargeSec = Math.min(ws.chargeRequired, ws.chargeSec + dt);
      if (ws.chargeSec >= ws.chargeRequired) {
        this.igniteInkWellspring();
        return;
      }
    } else if (ws.chargeSec > 0) {
      ws.chargeSec = Math.max(
        0,
        ws.chargeSec - dt * INK_WELLSPRING_CHARGE_DECAY_RATE,
      );
    }

    if (ws.timeRemaining <= 0) {
      this.inkWellspring = null;
    }
  }

  private igniteInkWellspring(): void {
    const ws = this.inkWellspring;
    if (!ws) return;
    const wx = ws.x;
    const wy = ws.y;
    const dropCount = ws.bonusInkDrops;
    this.inkWellspring = null;
    this.inkWellspringsLit += 1;

    this.pushShockwave(
      'ink_wellspring_burst',
      wx,
      wy,
      INK_WELLSPRING_BURST_RADIUS_PX,
      0.52,
    );

    const burstDamage = getInkWellspringBurstDamage(this.night);
    const burstRadiusSq = INK_WELLSPRING_BURST_RADIUS_PX * INK_WELLSPRING_BURST_RADIUS_PX;
    let damagedAny = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hp <= 0) continue;
      const dx = e.x - wx;
      const dy = e.y - wy;
      const maxD = INK_WELLSPRING_BURST_RADIUS_PX + e.radius;
      if (dx * dx + dy * dy <= maxD * maxD || dx * dx + dy * dy <= burstRadiusSq) {
        this.applyDamageToEnemy(e, burstDamage, {
          crit: false,
          isSpell: false,
          directional: false,
          fromX: wx,
          fromY: wy,
          knockback: INK_WELLSPRING_BURST_KNOCKBACK,
        });
        damagedAny = true;
      }
    }
    if (damagedAny) {
      this.processEnemyDeaths();
    }

    const minX = this.arena.wallInset + 22;
    const maxX = Math.max(minX, this.arena.width - this.arena.wallInset - 22);
    const minY = this.arena.wallInset + 22;
    const maxY = Math.max(minY, this.arena.height - this.arena.wallInset - 22);
    for (let i = 0; i < dropCount; i++) {
      const a = (i / dropCount) * TWO_PI;
      const ringR = i % 2 === 0 ? 48 : 34;
      const speed = i % 2 === 0 ? 96 : 74;
      this.drops.push({
        id: this.nextEntityId++,
        x: clamp(wx + Math.cos(a) * ringR, minX, maxX),
        y: clamp(wy + Math.sin(a) * ringR, minY, maxY),
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        value: 1,
        magnetized: true,
        age: 0,
      });
    }

    // Grant 1 bonus card draw only when hand has open space (never triggers accidental burnout)
    const effectiveLimit = this.getEffectiveHandLimit();
    if (this.cardEngine.getHand().length < effectiveLimit) {
      const drawnRes = this.cardEngine.drawCards(
        1,
        this.getCardEngineBaseHandLimit(),
        this.rng,
      );
      this.deckCacheDirty = true;
      this.emitCardDrawResults(drawnRes.drawn, drawnRes.burnedOut);
    }
  }

  private resetMidgameDualLanternState(): void {
    this.dualLanternNodes.length = 0;
    this.dualLanternSpawned = false;
    this.dualLanternLitKind = null;
    this.clearerBuffTimer = 0;
    this.dashedThisTick = false;
  }

  private updateMidgameDualLanterns(dt: number): void {
    if (this.clearerBuffTimer > 0) {
      this.clearerBuffTimer = tickDownTimer(this.clearerBuffTimer, dt);
    }

    const elapsedSec = this.nightElapsedTicks * FIXED_DT;
    if (this.dualLanternNodes.length === 0) {
      if (this.dualLanternSpawned || elapsedSec < MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC) {
        return;
      }
      this.dualLanternSpawned = true;

      const minX = this.arena.wallInset + MIDGAME_DUAL_LANTERN_WALL_MARGIN_PX;
      const maxX = Math.max(
        minX,
        this.arena.width - this.arena.wallInset - MIDGAME_DUAL_LANTERN_WALL_MARGIN_PX,
      );
      const minY = this.arena.wallInset + MIDGAME_DUAL_LANTERN_WALL_MARGIN_PX;
      const maxY = Math.max(
        minY,
        this.arena.height - this.arena.wallInset - MIDGAME_DUAL_LANTERN_SOUTH_WALL_MARGIN_PX,
      );

      // Exactly 2 deterministic RNG rolls shared across both mutually-exclusive lanterns
      const baseAng = this.rng.nextFloat(0, TWO_PI);
      const targetDist = this.rng.nextFloat(
        MIDGAME_DUAL_LANTERN_MIN_DIST_PX,
        MIDGAME_DUAL_LANTERN_MAX_DIST_PX,
      );

      // 1) Breaker Lantern (朱砂破军灯): 12-spoke search matching InkWellspring 720p viewport band
      let breakerX = clamp(this.player.x + Math.cos(baseAng) * targetDist, minX, maxX);
      let breakerY = clamp(this.player.y + Math.sin(baseAng) * targetDist, minY, maxY);
      let bestBreakerScore = Number.POSITIVE_INFINITY;
      for (let k = 0; k < 12; k++) {
        const a = baseAng + (k / 12) * TWO_PI;
        const cx = clamp(this.player.x + Math.cos(a) * targetDist, minX, maxX);
        const cy = clamp(this.player.y + Math.sin(a) * targetDist, minY, maxY);
        const d = Math.hypot(cx - this.player.x, cy - this.player.y);
        const rangeErr =
          d < MIDGAME_DUAL_LANTERN_MIN_DIST_PX
            ? MIDGAME_DUAL_LANTERN_MIN_DIST_PX - d
            : d > MIDGAME_DUAL_LANTERN_MAX_DIST_PX
              ? d - MIDGAME_DUAL_LANTERN_MAX_DIST_PX
              : 0;
        const yBandErr = Math.max(
          0,
          Math.abs(cy - this.player.y) - MIDGAME_DUAL_LANTERN_VIEWPORT_HALF_Y_PX,
        );
        const score = rangeErr * 1000 + yBandErr;
        if (score < bestBreakerScore) {
          bestBreakerScore = score;
          breakerX = cx;
          breakerY = cy;
          if (score === 0) break;
        }
      }
      if (bestBreakerScore > 0) {
        const toCx = this.arena.width * 0.5 - this.player.x;
        const toCy = this.arena.height * 0.5 - this.player.y;
        const toLen = Math.hypot(toCx, toCy);
        if (toLen > 1) {
          const fx = clamp(this.player.x + (toCx / toLen) * targetDist, minX, maxX);
          const fy = clamp(this.player.y + (toCy / toLen) * targetDist, minY, maxY);
          const fd = Math.hypot(fx - this.player.x, fy - this.player.y);
          const fRangeErr =
            fd < MIDGAME_DUAL_LANTERN_MIN_DIST_PX
              ? MIDGAME_DUAL_LANTERN_MIN_DIST_PX - fd
              : fd > MIDGAME_DUAL_LANTERN_MAX_DIST_PX
                ? fd - MIDGAME_DUAL_LANTERN_MAX_DIST_PX
                : 0;
          const fYBandErr = Math.max(
            0,
            Math.abs(fy - this.player.y) - MIDGAME_DUAL_LANTERN_VIEWPORT_HALF_Y_PX,
          );
          if (fRangeErr * 1000 + fYBandErr < bestBreakerScore) {
            breakerX = fx;
            breakerY = fy;
          }
        }
      }

      const hasObstacles = Boolean(this.arena.obstacles && this.arena.obstacles.length > 0);
      const dualClearance = MIDGAME_DUAL_LANTERN_RADIUS_PX * 0.45;
      const dualBounds = { minX, maxX, minY, maxY };
      if (hasObstacles) {
        const safeB = findSafePointClearOfObstacles(
          breakerX,
          breakerY,
          dualClearance,
          this.arena,
          dualBounds,
        );
        breakerX = safeB.x;
        breakerY = safeB.y;
      }

      // 2) Clearer Lantern (青玉清街灯): opposite-direction 12-spoke search guaranteeing pair sep >= 260px
      const oppAng = baseAng + Math.PI;
      let clearerX = clamp(this.player.x + Math.cos(oppAng) * targetDist, minX, maxX);
      let clearerY = clamp(this.player.y + Math.sin(oppAng) * targetDist, minY, maxY);
      if (hasObstacles) {
        const safeC0 = findSafePointClearOfObstacles(
          clearerX,
          clearerY,
          dualClearance,
          this.arena,
          dualBounds,
        );
        clearerX = safeC0.x;
        clearerY = safeC0.y;
      }
      let bestClearerScore = Number.POSITIVE_INFINITY;
      const evalClearerCandidate = (rawCx: number, rawCy: number): void => {
        let cx = rawCx;
        let cy = rawCy;
        if (hasObstacles) {
          const safeC = findSafePointClearOfObstacles(
            cx,
            cy,
            dualClearance,
            this.arena,
            dualBounds,
          );
          cx = safeC.x;
          cy = safeC.y;
        }
        const pairDist = Math.hypot(cx - breakerX, cy - breakerY);
        const sepErr = Math.max(0, MIDGAME_DUAL_LANTERN_MIN_PAIR_SEP_PX - pairDist);
        const d = Math.hypot(cx - this.player.x, cy - this.player.y);
        const rangeErr =
          d < MIDGAME_DUAL_LANTERN_MIN_DIST_PX
            ? MIDGAME_DUAL_LANTERN_MIN_DIST_PX - d
            : d > MIDGAME_DUAL_LANTERN_MAX_DIST_PX
              ? d - MIDGAME_DUAL_LANTERN_MAX_DIST_PX
              : 0;
        const yBandErr = Math.max(
          0,
          Math.abs(cy - this.player.y) - MIDGAME_DUAL_LANTERN_VIEWPORT_HALF_Y_PX,
        );
        const score = sepErr * 100_000 + rangeErr * 1000 + yBandErr;
        if (score < bestClearerScore) {
          bestClearerScore = score;
          clearerX = cx;
          clearerY = cy;
        }
      };

      for (let k = 0; k < 12; k++) {
        const a = oppAng + (k / 12) * TWO_PI;
        evalClearerCandidate(
          clamp(this.player.x + Math.cos(a) * targetDist, minX, maxX),
          clamp(this.player.y + Math.sin(a) * targetDist, minY, maxY),
        );
        if (bestClearerScore === 0) break;
      }
      if (
        Math.hypot(clearerX - breakerX, clearerY - breakerY) <
        MIDGAME_DUAL_LANTERN_MIN_PAIR_SEP_PX
      ) {
        // Extreme corner fallback: step >= 280px away from Breaker inside legal wall bounds
        for (let k = 0; k < 12; k++) {
          const a = oppAng + (k / 12) * TWO_PI;
          evalClearerCandidate(
            clamp(breakerX + Math.cos(a) * 280, minX, maxX),
            clamp(breakerY + Math.sin(a) * 280, minY, maxY),
          );
        }
      }

      this.dualLanternNodes.push(
        {
          kind: 'breaker',
          x: breakerX,
          y: breakerY,
          radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
          timeRemaining: MIDGAME_DUAL_LANTERN_DURATION_SEC,
          maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
          chargeSec: 0,
          chargeRequired: MIDGAME_BREAKER_CHARGE_SEC,
          playerInside: false,
        },
        {
          kind: 'clearer',
          x: clearerX,
          y: clearerY,
          radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
          timeRemaining: MIDGAME_DUAL_LANTERN_DURATION_SEC,
          maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
          chargeSec: 0,
          chargeRequired: MIDGAME_CLEARER_CHARGE_SEC,
          playerInside: false,
        },
      );
      return;
    }

    const isDashingNow = this.player.dashActiveTimer > 0 || this.dashedThisTick;
    let dashChosenKind: MidgameDualLanternKind | null = null;
    let dashChosenDistSq = Number.POSITIVE_INFINITY;
    let chargeReadyKind: MidgameDualLanternKind | null = null;
    let chargeReadyDistSq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.dualLanternNodes.length; i++) {
      const node = this.dualLanternNodes[i];
      node.timeRemaining = Math.max(0, node.timeRemaining - dt);
      const dx = this.player.x - node.x;
      const dy = this.player.y - node.y;
      const distSq = dx * dx + dy * dy;
      const standRadius = node.radius + this.player.radius * 0.6;
      const inside = distSq <= standRadius * standRadius;
      node.playerInside = inside;

      if (inside) {
        if (isDashingNow && distSq < dashChosenDistSq) {
          dashChosenDistSq = distSq;
          dashChosenKind = node.kind;
        }
        node.chargeSec = Math.min(node.chargeRequired, node.chargeSec + dt);
        if (node.chargeSec >= node.chargeRequired && distSq < chargeReadyDistSq) {
          chargeReadyDistSq = distSq;
          chargeReadyKind = node.kind;
        }
      } else if (node.chargeSec > 0) {
        node.chargeSec = Math.max(
          0,
          node.chargeSec - dt * MIDGAME_DUAL_LANTERN_DECAY_RATE,
        );
      }
    }

    if (dashChosenKind !== null) {
      this.igniteMidgameDualLantern(dashChosenKind);
      return;
    }
    if (chargeReadyKind !== null) {
      this.igniteMidgameDualLantern(chargeReadyKind);
      return;
    }

    if (this.dualLanternNodes[0].timeRemaining <= 0) {
      this.dualLanternNodes.length = 0;
    }
  }

  private igniteMidgameDualLantern(kind: MidgameDualLanternKind): void {
    let lx = this.player.x;
    let ly = this.player.y;
    let found = false;
    for (let i = 0; i < this.dualLanternNodes.length; i++) {
      if (this.dualLanternNodes[i].kind === kind) {
        lx = this.dualLanternNodes[i].x;
        ly = this.dualLanternNodes[i].y;
        found = true;
        break;
      }
    }
    if (!found) return;

    // Strictly mutually exclusive: lighting one immediately extinguishes both
    this.dualLanternNodes.length = 0;
    this.dualLanternLitKind = kind;

    if (kind === 'breaker') {
      this.pushShockwave(
        'dual_lantern_breaker',
        lx,
        ly,
        MIDGAME_BREAKER_RADIUS_PX,
        0.48,
        'ember',
      );
      const starterDmg = Math.max(1, Math.round(32 * getEnemyHpScale(this.night)));
      let damagedAny = false;
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.hp <= 0 || e.isBoss) continue;
        const dx = e.x - lx;
        const dy = e.y - ly;
        const maxD = MIDGAME_BREAKER_RADIUS_PX + e.radius;
        if (dx * dx + dy * dy <= maxD * maxD) {
          e.armorBreakTimer = MIDGAME_BREAKER_DURATION_SEC;
          if (e.affixes.length > 0 && e.affixes.includes('reflecting')) {
            e.reflectSilenceTimer = Math.max(
              e.reflectSilenceTimer ?? 0,
              MIDGAME_BREAKER_DURATION_SEC,
            );
            e.reflectHitCount = 0;
          }
          this.applyDamageToEnemy(e, starterDmg, {
            crit: false,
            isSpell: false,
            directional: false,
            fromX: this.player.x,
            fromY: this.player.y,
            knockback: MIDGAME_BREAKER_KNOCKBACK,
            element: 'ember',
          });
          damagedAny = true;
        }
      }
      if (damagedAny) {
        this.processEnemyDeaths();
      }
      return;
    }

    // Clearer Lantern (青玉清街灯): enemy bullet sweep + 360px outward knockback + 40% slow + full dash refill + 3.5s wind buff
    this.pushShockwave(
      'dual_lantern_clearer',
      lx,
      ly,
      MIDGAME_CLEARER_RADIUS_PX,
      0.48,
      'frost',
    );

    const clearR2 = MIDGAME_CLEARER_RADIUS_PX * MIDGAME_CLEARER_RADIUS_PX;
    if (this.updatingProjectiles) {
      for (let pi = 0; pi < this.projectiles.length; pi++) {
        const pr = this.projectiles[pi];
        if (pr.owner !== 'enemy') continue;
        const dx = pr.x - lx;
        const dy = pr.y - ly;
        if (dx * dx + dy * dy <= clearR2) {
          pr.lifetime = 0;
          this.bossProjectileIds.delete(pr.id);
        }
      }
    } else {
      let write = 0;
      for (let pi = 0; pi < this.projectiles.length; pi++) {
        const pr = this.projectiles[pi];
        if (pr.owner === 'enemy') {
          const dx = pr.x - lx;
          const dy = pr.y - ly;
          if (dx * dx + dy * dy <= clearR2) {
            this.bossProjectileIds.delete(pr.id);
            continue;
          }
        }
        this.projectiles[write++] = pr;
      }
      this.projectiles.length = write;
    }

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hp <= 0 || e.isBoss) continue;
      const dx = e.x - lx;
      const dy = e.y - ly;
      const maxD = MIDGAME_CLEARER_RADIUS_PX + e.radius;
      if (dx * dx + dy * dy <= maxD * maxD) {
        const isResilient = e.affixes.length > 0 && e.affixes.includes('resilient');
        const resist = clamp(
          getEnemyDef(e.kind as EnemyId).knockbackResist + (isResilient ? 0.45 : 0),
          0,
          0.95,
        );
        const strength = MIDGAME_CLEARER_KNOCKBACK * (1 - resist);
        if (strength > 0) {
          const kx = e.x - this.player.x;
          const ky = e.y - this.player.y;
          const kd = Math.hypot(kx, ky);
          const nx = kd > 1e-4 ? kx / kd : this.player.facingX;
          const ny = kd > 1e-4 ? ky / kd : this.player.facingY;
          e.knockVx += nx * strength;
          e.knockVy += ny * strength;
        }
        this.applySlowToEnemy(e, MIDGAME_CLEARER_SLOW_SEC, MIDGAME_CLEARER_SLOW_MULT);
      }
    }

    this.player.dashCharges = this.player.maxDashCharges;
    this.player.dashRechargeTimer = 0;
    this.clearerBuffTimer = MIDGAME_CLEARER_BUFF_SEC;
  }

  private resetLanternBossState(): void {
    this.lanternPillarAngle = LANTERN_PILLAR_INITIAL_ANGLE;
    this.lanternPillarSpinDir = 1;
    this.lanternPillarPairToggle = 0;
    this.lanternCrossbeamTargetX = this.arena.width * 0.5;
    this.lanternCrossbeamTargetY = this.arena.height * 0.5;
    this.lanternCrossbeamWave2Timer = 0;
    this.lanternCrossbeamWave2Offset = 0;
    this.lanternRingWave2Timer = 0;
    this.lanternRingWave2Angle = 0;
    this.lanternCarouselWavesRemaining = 0;
    this.lanternCarouselWaveTimer = 0;
    this.lanternCarouselWaveIndex = 0;
    this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
    this.lanternPillars.length = 0;
    this.lanternZones.length = 0;
    this.lanternZoneTimers.length = 0;
    this.lanternZoneTotals.length = 0;
    for (let i = 0; i < this.lanternPillarPool.length; i++) {
      const pil = this.lanternPillarPool[i];
      pil.x = 0;
      pil.y = 0;
      pil.lit = false;
      pil.chargeProgress = 0;
    }
  }

  private clearLanternAttackTransientState(igniteAllPillars: boolean): void {
    this.lanternCrossbeamWave2Timer = 0;
    this.lanternCrossbeamWave2Offset = 0;
    this.lanternRingWave2Timer = 0;
    this.lanternRingWave2Angle = 0;
    this.lanternCarouselWavesRemaining = 0;
    this.lanternCarouselWaveTimer = 0;
    this.lanternCarouselWaveIndex = 0;
    this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
    this.lanternZones.length = 0;
    this.lanternZoneTimers.length = 0;
    this.lanternZoneTotals.length = 0;
    this.bossRuntime.exposeTimer = 0;
    if (igniteAllPillars) {
      for (let i = 0; i < this.lanternPillars.length; i++) {
        this.lanternPillars[i].lit = true;
        this.lanternPillars[i].chargeProgress = 0;
      }
    }
  }

  private initLanternPillars(): void {
    this.lanternPillars.length = 0;
    for (let i = 0; i < LANTERN_PILLAR_COUNT; i++) {
      const pil = this.lanternPillarPool[i];
      pil.lit = i % 2 === 0;
      pil.chargeProgress = pil.lit ? 0.2 : 0;
      this.lanternPillars.push(pil);
    }
    this.updateLanternPillarPositions();
  }

  private updateLanternPillarPositions(): void {
    const cx = this.arena.width * 0.5;
    const cy = this.arena.height * 0.5;
    const rx = Math.max(
      120,
      Math.min(this.arena.width * 0.34, cx - this.arena.wallInset - 90),
    );
    const ry = Math.max(
      120,
      Math.min(this.arena.height * 0.34, cy - this.arena.wallInset - 90),
    );
    for (let i = 0; i < this.lanternPillars.length; i++) {
      const a = this.lanternPillarAngle + i * (Math.PI * 0.5);
      const pil = this.lanternPillars[i];
      pil.x = cx + Math.cos(a) * rx;
      pil.y = cy + Math.sin(a) * ry;
    }
  }

  private createThousandLanternsEntity(
    id: number,
    xOverride?: number,
    yOverride?: number,
  ): EnemyEntity {
    const minX = this.arena.wallInset + THOUSAND_LANTERNS_RADIUS;
    const maxX = this.arena.width - this.arena.wallInset - THOUSAND_LANTERNS_RADIUS;
    const minY = this.arena.wallInset + THOUSAND_LANTERNS_RADIUS;
    const maxY = this.arena.height - this.arena.wallInset - THOUSAND_LANTERNS_RADIUS;
    const x = clamp(
      xOverride ?? this.arena.width * 0.5 + THOUSAND_LANTERNS_SPAWN_X_OFFSET,
      minX,
      maxX,
    );
    const y = clamp(yOverride ?? THOUSAND_LANTERNS_SPAWN_Y, minY, maxY);
    const facingAngle = Math.atan2(this.player.y - y, this.player.x - x);

    return {
      id,
      kind: THOUSAND_LANTERNS_ID,
      x,
      y,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius: THOUSAND_LANTERNS_RADIUS,
      hp: THOUSAND_LANTERNS_MAX_HP,
      maxHp: THOUSAND_LANTERNS_MAX_HP,
      speed: THOUSAND_LANTERNS_BASE_SPEED,
      contactDamage: THOUSAND_LANTERNS_CONTACT_DAMAGE,
      elite: true,
      affixes: [],
      hitFlashTimer: 0,
      slowTimer: 0,
      slowFactor: 1.0,
      frozenTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTickAccum: 0,
      contagiousBurn: false,
      wobblePhase: 0,
      inkMin: THOUSAND_LANTERNS_KILL_INK_DROPS,
      inkMax: THOUSAND_LANTERNS_KILL_INK_DROPS,
      attackCooldown: 0,
      facingAngle,
      aiState: 'chase',
      aiTimer: LANTERN_INITIAL_DELAY_SEC,
      telegraphRadius: 0,
      chargeDirX: Math.cos(facingAngle),
      chargeDirY: Math.sin(facingAngle),
      hasteTimer: 0,
      isSplitChild: false,
      reflectHitCount: 0,
      reflectCooldown: 0,
      isBoss: true,
      bossPhase: 1,
      bossPatternIdx: 0,
      bossPhaseLockUsed: false,
      bossAnimTime: 0,
    };
  }

  private resolveActiveBossIncomingDamage(
    boss: EnemyEntity,
    proposedDamage: number,
    maxDamageOverride?: number,
  ): { readonly appliedDamage: number; readonly triggeredPhase: number } {
    if (boss.kind === INK_SEA_LORD_ID) {
      const rt = this.bossRuntime;
      if (boss.hp <= 0 || !Number.isFinite(proposedDamage) || proposedDamage <= 0) {
        return { appliedDamage: 0, triggeredPhase: 0 };
      }
      if (rt.enemyId === boss.id && rt.phaseTransitionTimer > 0) {
        return { appliedDamage: 0, triggeredPhase: 0 };
      }

      const singleHitCap = Math.max(
        1,
        Math.floor(boss.maxHp * INK_SEA_LORD_SINGLE_HIT_CAP_FRAC),
      );
      const hardCap =
        maxDamageOverride !== undefined
          ? Math.max(0, Math.min(singleHitCap, maxDamageOverride))
          : singleHitCap;
      if (hardCap <= 0) {
        return { appliedDamage: 0, triggeredPhase: 0 };
      }
      const isExposed =
        rt.enemyId === boss.id &&
        rt.phaseTransitionTimer <= 0 &&
        rt.exposeTimer > 0;
      const exposeMult = this.inkSealExposeBonusActive
        ? INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT
        : INK_SEA_LORD_EXPOSE_DAMAGE_MULT;
      const amplifiedDamage = isExposed
        ? proposedDamage * exposeMult
        : proposedDamage;
      const cappedDamage = Math.min(
        Math.max(1, Math.round(amplifiedDamage)),
        hardCap,
      );

      const phase2Floor = Math.round(boss.maxHp * INK_SEA_LORD_PHASE2_HP_FRAC);
      if (!boss.bossPhaseLockUsed && boss.hp - cappedDamage <= phase2Floor) {
        const applied = Math.max(0, boss.hp - phase2Floor);
        boss.hp = phase2Floor;
        boss.bossPhaseLockUsed = true;
        boss.bossPhase = 2;
        boss.speed = INK_SEA_LORD_PHASE2_SPEED;
        boss.bossPatternIdx = 0;
        boss.aiState = 'telegraph';
        boss.aiTimer = INK_SEA_LORD_PHASE_TRANSITION_SEC;
        boss.telegraphRadius = 0;
        boss.frozenTimer = 0;
        boss.slowTimer = 0;
        boss.slowFactor = 1.0;

        if (rt.enemyId === boss.id) {
          rt.phaseTransitionTimer = INK_SEA_LORD_PHASE_TRANSITION_SEC;
          rt.attackKind = 'phase_transition';
          rt.attackTelegraphTotal = INK_SEA_LORD_PHASE_TRANSITION_SEC;
          rt.attackTelegraphProgress = 0;
          rt.secondWaveTimer = 0;
          rt.secondWaveCount = 0;
          rt.exposeTimer = 0;
          rt.aimLines.length = 0;
          this.clearInkSeaAttackTransientState();
          this.clearHostileEnemyProjectiles();
          this.inkSeaTargetInset = Math.max(
            this.inkSeaTargetInset,
            this.clampInkSeaTargetInset(INK_SEA_LORD_INSET_P2),
          );
        }

        return { appliedDamage: applied, triggeredPhase: 2 };
      }

      const phase3Floor = Math.round(boss.maxHp * INK_SEA_LORD_PHASE3_HP_FRAC);
      if (
        boss.bossPhaseLockUsed &&
        !boss.bossPhase3LockUsed &&
        boss.hp - cappedDamage <= phase3Floor
      ) {
        const applied = Math.max(0, boss.hp - phase3Floor);
        boss.hp = phase3Floor;
        boss.bossPhase3LockUsed = true;
        boss.bossPhase = 3;
        boss.speed = INK_SEA_LORD_PHASE3_SPEED;
        boss.bossPatternIdx = 0;
        boss.aiState = 'telegraph';
        boss.aiTimer = INK_SEA_LORD_PHASE_TRANSITION_SEC;
        boss.telegraphRadius = 0;
        boss.frozenTimer = 0;
        boss.slowTimer = 0;
        boss.slowFactor = 1.0;

        if (rt.enemyId === boss.id) {
          rt.phaseTransitionTimer = INK_SEA_LORD_PHASE_TRANSITION_SEC;
          rt.attackKind = 'phase_transition';
          rt.attackTelegraphTotal = INK_SEA_LORD_PHASE_TRANSITION_SEC;
          rt.attackTelegraphProgress = 0;
          rt.secondWaveTimer = 0;
          rt.secondWaveCount = 0;
          rt.exposeTimer = 0;
          rt.aimLines.length = 0;
          this.clearInkSeaAttackTransientState();
          this.clearHostileEnemyProjectiles();
          this.inkSeaTargetInset = Math.max(
            this.inkSeaTargetInset,
            this.clampInkSeaTargetInset(INK_SEA_LORD_INSET_P3),
          );
        }

        return { appliedDamage: applied, triggeredPhase: 3 };
      }

      boss.hp = Math.max(0, boss.hp - cappedDamage);
      return { appliedDamage: cappedDamage, triggeredPhase: 0 };
    }

    if (boss.kind !== THOUSAND_LANTERNS_ID) {
      const res = resolveBossIncomingDamage(
        boss,
        this.bossRuntime,
        proposedDamage,
        maxDamageOverride,
      );
      if (res.triggeredPhase2) {
        this.clearHostileEnemyProjectiles();
      }
      return {
        appliedDamage: res.appliedDamage,
        triggeredPhase: res.triggeredPhase2 ? 2 : 0,
      };
    }
    const rt = this.bossRuntime;
    if (boss.hp <= 0 || !Number.isFinite(proposedDamage) || proposedDamage <= 0) {
      return { appliedDamage: 0, triggeredPhase: 0 };
    }
    if (rt.enemyId === boss.id && rt.phaseTransitionTimer > 0) {
      return { appliedDamage: 0, triggeredPhase: 0 };
    }

    const singleHitCap = Math.max(
      1,
      Math.floor(boss.maxHp * THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC),
    );
    const hardCap =
      maxDamageOverride !== undefined
        ? Math.max(0, Math.min(singleHitCap, maxDamageOverride))
        : singleHitCap;
    if (hardCap <= 0) {
      return { appliedDamage: 0, triggeredPhase: 0 };
    }
    const isExposed =
      rt.enemyId === boss.id &&
      rt.phaseTransitionTimer <= 0 &&
      rt.exposeTimer > 0;
    const amplifiedDamage = isExposed
      ? proposedDamage * THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT
      : proposedDamage;
    const cappedDamage = Math.min(
      Math.max(1, Math.round(amplifiedDamage)),
      hardCap,
    );

    const phase2Floor = Math.ceil(boss.maxHp * THOUSAND_LANTERNS_PHASE2_HP_FRAC);
    if (!boss.bossPhaseLockUsed && boss.hp - cappedDamage <= phase2Floor) {
      const applied = Math.max(0, boss.hp - phase2Floor);
      boss.hp = phase2Floor;
      boss.bossPhaseLockUsed = true;
      boss.bossPhase = 2;
      boss.bossPatternIdx = 0;
      boss.aiState = 'telegraph';
      boss.aiTimer = THOUSAND_LANTERNS_PHASE_TRANSITION_SEC;
      boss.telegraphRadius = 0;
      boss.frozenTimer = 0;
      boss.slowTimer = 0;
      boss.slowFactor = 1.0;

      if (rt.enemyId === boss.id) {
        rt.phaseTransitionTimer = THOUSAND_LANTERNS_PHASE_TRANSITION_SEC;
        rt.attackKind = 'phase_transition';
        rt.attackTelegraphTotal = THOUSAND_LANTERNS_PHASE_TRANSITION_SEC;
        rt.attackTelegraphProgress = 0;
        rt.secondWaveTimer = 0;
        rt.secondWaveCount = 0;
        rt.exposeTimer = 0;
        rt.aimLines.length = 0;
        this.clearLanternAttackTransientState(true);
        this.clearHostileEnemyProjectiles();
      }

      return { appliedDamage: applied, triggeredPhase: 2 };
    }

    boss.hp = Math.max(0, boss.hp - cappedDamage);
    return { appliedDamage: cappedDamage, triggeredPhase: 0 };
  }

  private updateActiveLanternResidualZones(dt: number): void {
    const zones = this.lanternZones;
    if (zones.length === 0) return;

    let write = 0;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z.active) {
        zones[write] = z;
        this.lanternZoneTimers[write] = this.lanternZoneTimers[i];
        this.lanternZoneTotals[write] = this.lanternZoneTotals[i];
        write += 1;
        continue;
      }
      const nextTimer = tickDownTimer(this.lanternZoneTimers[i], dt);
      if (nextTimer > 0) {
        const total = Math.max(0.05, this.lanternZoneTotals[i]);
        z.progress = clamp(nextTimer / total, 0, 1);
        zones[write] = z;
        this.lanternZoneTimers[write] = nextTimer;
        this.lanternZoneTotals[write] = total;
        write += 1;
      }
    }
    zones.length = write;
    this.lanternZoneTimers.length = write;
    this.lanternZoneTotals.length = write;
  }

  private stepThousandLanternsBoss(
    boss: EnemyEntity,
    effSpeed: number,
    isFrozen: boolean,
    dt: number,
    realDt: number = dt,
  ): { readonly moveVx: number; readonly moveVy: number; readonly playerDied: boolean } {
    const rt = this.bossRuntime;
    const p = this.player;
    boss.bossAnimTime = (boss.bossAnimTime ?? 0) + dt;

    const toPx = p.x - boss.x;
    const toPy = p.y - boss.y;
    const distToPlayer = Math.hypot(toPx, toPy);
    const dirToPlayerX = distToPlayer > 1e-4 ? toPx / distToPlayer : 0;
    const dirToPlayerY = distToPlayer > 1e-4 ? toPy / distToPlayer : 1;
    const angleToPlayer = Math.atan2(dirToPlayerY, dirToPlayerX);
    boss.facingAngle = angleToPlayer;

    const phase = boss.bossPhase ?? 1;
    const isPhase2 = phase >= 2;

    // 1. Invulnerable Phase 2 Transition Shockwave (1.25s real time, all 4 pillars ignite & push player outward)
    if (rt.phaseTransitionTimer > 0) {
      rt.phaseTransitionTimer = tickDownTimer(rt.phaseTransitionTimer, realDt);
      rt.attackKind = 'phase_transition';
      const transProg = clamp(
        1 - rt.phaseTransitionTimer / THOUSAND_LANTERNS_PHASE_TRANSITION_SEC,
        0,
        1,
      );
      rt.attackTelegraphProgress = transProg;
      boss.telegraphRadius = 0;
      rt.aimLines.length = 0;
      this.lanternZones.length = 0;
      this.lanternZoneTimers.length = 0;
      this.lanternZoneTotals.length = 0;

      for (let i = 0; i < this.lanternPillars.length; i++) {
        this.lanternPillars[i].lit = true;
        this.lanternPillars[i].chargeProgress = transProg;
      }

      if (distToPlayer < THOUSAND_LANTERNS_PHASE_PUSH_RADIUS) {
        const pushSpeed = 360;
        const minX = this.arena.wallInset + p.radius;
        const maxX = this.arena.width - this.arena.wallInset - p.radius;
        const minY = this.arena.wallInset + p.radius;
        const maxY = this.arena.height - this.arena.wallInset - p.radius;
        p.x = clamp(p.x + dirToPlayerX * pushSpeed * realDt, minX, maxX);
        p.y = clamp(p.y + dirToPlayerY * pushSpeed * realDt, minY, maxY);
      }

      if (rt.phaseTransitionTimer === 0) {
        boss.aiState = 'chase';
        boss.aiTimer = LANTERN_POST_TRANSITION_DELAY_SEC;
        rt.attackKind = 'none';
        rt.attackTelegraphTotal = 0;
        rt.attackTelegraphProgress = 0;
        rt.exposeTimer = 0;
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = 0.35;
        }
      }

      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // Visual-only residual scorched flame decay (never affects telegraphing zones)
    this.updateActiveLanternResidualZones(realDt);

    // Strict freeze guardrail: pauses movement, pillar rotation, telegraphs, Phase 2 staggered waves & exposeTimer while preserving aimLines!
    if (isFrozen) {
      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // 2. Symmetrical 4-pillar courtyard orbit (paused while crossbeam aimLines are active so corridors stay fair!)
    const lockPillars =
      rt.attackKind === 'lantern_crossbeams' || this.lanternCrossbeamWave2Timer > 0;
    if (!lockPillars) {
      const orbitSpeed = isPhase2
        ? LANTERN_PILLAR_ORBIT_SPEED_P2
        : LANTERN_PILLAR_ORBIT_SPEED_P1;
      if (this.lanternPillarSpinDir === 1) {
        this.lanternPillarAngle = (this.lanternPillarAngle + orbitSpeed * dt) % TWO_PI;
      } else {
        let nextAngle = (this.lanternPillarAngle - orbitSpeed * dt) % TWO_PI;
        if (nextAngle < 0) nextAngle += TWO_PI;
        this.lanternPillarAngle = nextAngle;
      }
      this.updateLanternPillarPositions();
    }

    // 3. Phase 2 staggered Crossbeam Wave 2 (paused during freeze above, preserves aimLines until release!)
    if (this.lanternCrossbeamWave2Timer > 0) {
      this.lanternCrossbeamWave2Timer = tickDownTimer(
        this.lanternCrossbeamWave2Timer,
        dt,
      );
      if (this.lanternCrossbeamWave2Timer === 0) {
        this.fireLanternCrossbeamWave(true, this.lanternCrossbeamWave2Offset);
        rt.aimLines.length = 0;
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = 0.15;
        }
        // Phase 2 lantern_crossbeams opens 0.90s 「灯熄露绽」 ONLY after Wave 2 completes
        rt.exposeTimer = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
        this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
        if (boss.aiState === 'chase') {
          boss.aiTimer = Math.max(
            tickDownTimer(boss.aiTimer, dt),
            THOUSAND_LANTERNS_EXPOSE_DURATION_SEC + 0.12,
          );
        }
        return { moveVx: 0, moveVy: 0, playerDied: false };
      } else {
        const w2Prog = clamp(
          1 - this.lanternCrossbeamWave2Timer / LANTERN_CROSSBEAM_WAVE2_DELAY_SEC,
          0,
          1,
        );
        this.rebuildLanternCrossbeamAimLines(
          w2Prog,
          this.lanternCrossbeamWave2Offset,
        );
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = w2Prog;
        }
      }
    }

    // 4. Phase 2 staggered Ring Salvo Wave 2
    if (this.lanternRingWave2Timer > 0) {
      this.lanternRingWave2Timer = tickDownTimer(this.lanternRingWave2Timer, dt);
      if (this.lanternRingWave2Timer === 0) {
        this.fireLanternRingSalvo(boss, this.lanternRingWave2Angle);
        // Phase 2 lantern_ring_salvo opens 0.90s 「灯熄露绽」 ONLY after Wave 2 completes
        rt.exposeTimer = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
        this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = 0.15;
        }
        if (boss.aiState === 'chase') {
          boss.aiTimer = Math.max(
            tickDownTimer(boss.aiTimer, dt),
            THOUSAND_LANTERNS_EXPOSE_DURATION_SEC + 0.12,
          );
        }
        return { moveVx: 0, moveVy: 0, playerDied: false };
      }
    }

    // 4a. Lamp 7+ Phase 2 staggered Carousel Sweep Waves 2 & 3 -> auto-reverse pillar spin + 0.95s 「灯熄露绽」
    if (
      this.lanternCarouselWaveTimer > 0 &&
      this.lanternCarouselWavesRemaining > 0
    ) {
      this.lanternCarouselWaveTimer = tickDownTimer(
        this.lanternCarouselWaveTimer,
        dt,
      );
      if (this.lanternCarouselWaveTimer === 0) {
        this.fireLanternCarouselWave(this.lanternCarouselWaveIndex);
        this.lanternCarouselWaveIndex += 1;
        this.lanternCarouselWavesRemaining -= 1;
        if (this.lanternCarouselWavesRemaining > 0) {
          this.lanternCarouselWaveTimer =
            THOUSAND_LANTERNS_CAROUSEL_WAVE_INTERVAL_SEC;
          this.rebuildLanternCarouselAimLines(0, this.lanternCarouselWaveIndex);
          for (let i = 0; i < this.lanternPillars.length; i++) {
            this.lanternPillars[i].lit = true;
            this.lanternPillars[i].chargeProgress = 0;
          }
        } else {
          rt.aimLines.length = 0;
          this.lanternPillarSpinDir = this.lanternPillarSpinDir === 1 ? -1 : 1;
          this.pushShockwave('gong_pulse', boss.x, boss.y, 165, 0.45);
          rt.exposeTimer = THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC;
          this.lanternExposeDuration =
            THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC;
          for (let i = 0; i < this.lanternPillars.length; i++) {
            this.lanternPillars[i].lit = true;
            this.lanternPillars[i].chargeProgress = 0.15;
          }
          if (boss.aiState === 'chase') {
            boss.aiTimer = Math.max(
              tickDownTimer(boss.aiTimer, dt),
              THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC + 0.12,
            );
          }
          return { moveVx: 0, moveVy: 0, playerDied: false };
        }
      } else {
        const waveProg = clamp(
          1 -
            this.lanternCarouselWaveTimer /
              THOUSAND_LANTERNS_CAROUSEL_WAVE_INTERVAL_SEC,
          0,
          1,
        );
        this.rebuildLanternCarouselAimLines(
          waveProg,
          this.lanternCarouselWaveIndex,
        );
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = waveProg;
        }
      }
    }

    // 4b. 「灯熄露绽」 counter-attack vulnerable opening (rooted stationary, paused during freeze above; realDt preserves window & 0.12s recovery gap at Lamp 7-10)
    if (rt.exposeTimer > 0) {
      rt.exposeTimer = tickDownTimer(rt.exposeTimer, realDt);
      if (rt.exposeTimer === 0) {
        this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
      }
      if (boss.aiState === 'chase' && boss.aiTimer > 0) {
        boss.aiTimer = tickDownTimer(boss.aiTimer, realDt);
      }
      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // 5. Telegraphing & Executing active Pavilion mechanism move
    if (boss.aiState === 'telegraph') {
      boss.aiTimer = tickDownTimer(boss.aiTimer, dt);
      const total = Math.max(0.05, rt.attackTelegraphTotal);
      const progress = clamp(1 - boss.aiTimer / total, 0, 1);
      rt.attackTelegraphProgress = progress;

      const moveVx = dirToPlayerX * effSpeed * 0.35;
      const moveVy = dirToPlayerY * effSpeed * 0.35;

      switch (rt.attackKind) {
        case 'lantern_crossbeams': {
          // Track player during first 60% of windup, then lock beam corridors solid
          if (progress < 0.6) {
            this.lanternCrossbeamTargetX = p.x;
            this.lanternCrossbeamTargetY = p.y;
          }
          for (let i = 0; i < this.lanternPillars.length; i++) {
            this.lanternPillars[i].lit = true;
            this.lanternPillars[i].chargeProgress = progress;
          }
          this.rebuildLanternCrossbeamAimLines(progress, 0);

          if (boss.aiTimer === 0) {
            this.fireLanternCrossbeamWave(isPhase2, 0);
            if (isPhase2) {
              this.lanternCrossbeamWave2Timer = LANTERN_CROSSBEAM_WAVE2_DELAY_SEC;
              this.lanternCrossbeamWave2Offset =
                (this.lanternPillarPairToggle === 0 ? 1 : -1) *
                LANTERN_CROSSBEAM_WAVE2_SPREAD_RAD;
              this.rebuildLanternCrossbeamAimLines(
                0,
                this.lanternCrossbeamWave2Offset,
              );
            }
            this.lanternPillarPairToggle = (this.lanternPillarPairToggle + 1) & 1;
            this.finishThousandLanternsMove(boss, isPhase2);
            // Phase 1 opens 0.90s 「灯熄露绽」 right after Wave 1; Phase 2 waits until Wave 2 completes
            if (!isPhase2) {
              rt.exposeTimer = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
              this.lanternExposeDuration = THOUSAND_LANTERNS_EXPOSE_DURATION_SEC;
            }
          }
          return { moveVx, moveVy, playerDied: false };
        }

        case 'lantern_cinder_zones': {
          for (let i = 0; i < this.lanternZones.length; i++) {
            if (!this.lanternZones[i].active) {
              this.lanternZones[i].progress = progress;
            }
          }
          for (let i = 0; i < this.lanternPillars.length; i++) {
            const pil = this.lanternPillars[i];
            pil.lit = isPhase2 || i % 2 === this.lanternPillarPairToggle;
            pil.chargeProgress = pil.lit ? 0.25 + progress * 0.75 : 0;
          }

          let playerDied = false;
          if (boss.aiTimer === 0) {
            let hitPlayerThisBurst = false;
            const zoneDmg = isPhase2 ? LANTERN_CINDER_DMG_P2 : LANTERN_CINDER_DMG_P1;
            for (let i = 0; i < this.lanternZones.length; i++) {
              const z = this.lanternZones[i];
              this.pushShockwave('lantern_cinder_burst', z.x, z.y, z.radius, 0.42, 'ember');
              if (!hitPlayerThisBurst) {
                const dist = Math.hypot(p.x - z.x, p.y - z.y);
                // Tightened fair hitbox matching Paper Judge & Ink Sea Lord: stepping cleanly outside the red circle is 100% safe
                if (dist <= z.radius + p.radius * 0.45) {
                  hitPlayerThisBurst = true;
                  playerDied = this.applyDamageToPlayer(
                    this.scaleBossDamage(zoneDmg),
                  );
                }
              }
              z.active = true;
              z.progress = 1;
              this.lanternZoneTimers[i] = LANTERN_CINDER_RESIDUAL_SEC;
              this.lanternZoneTotals[i] = LANTERN_CINDER_RESIDUAL_SEC;
            }
            this.finishThousandLanternsMove(boss, isPhase2);
          }
          return { moveVx, moveVy, playerDied };
        }

        case 'summon_minions': {
          boss.telegraphRadius = LANTERN_SUMMON_SEAL_RADIUS;
          for (let i = 0; i < this.lanternPillars.length; i++) {
            const pil = this.lanternPillars[i];
            pil.lit = isPhase2 || i % 2 === this.lanternPillarPairToggle;
            pil.chargeProgress = pil.lit ? 0.2 + progress * 0.65 : 0;
          }
          if (boss.aiTimer === 0) {
            const roster = LANTERN_SUMMON_ROSTER;
            const activeEscorts = this.bossStepCallbacks.getEscortMinionCount();
            const slotsLeft = Math.max(
              0,
              THOUSAND_LANTERNS_MAX_ESCORT_MINIONS - activeEscorts,
            );
            const toSpawn = Math.min(roster.length, slotsLeft);
            const minX = this.arena.wallInset + 28;
            const maxX = Math.max(minX, this.arena.width - this.arena.wallInset - 28);
            const minY = this.arena.wallInset + 28;
            const maxY = Math.max(minY, this.arena.height - this.arena.wallInset - 28);
            for (let m = 0; m < toSpawn; m++) {
              const offsetAngle =
                angleToPlayer +
                Math.PI * 0.5 +
                ((m - (toSpawn - 1) * 0.5) / Math.max(1, toSpawn)) * Math.PI * 1.1;
              let sx = clamp(
                boss.x + Math.cos(offsetAngle) * (boss.radius + 46),
                minX,
                maxX,
              );
              let sy = clamp(
                boss.y + Math.sin(offsetAngle) * (boss.radius + 46),
                minY,
                maxY,
              );
              // Deterministic anti-point-blank mirror to boss's far side if < 72px from player (zero RNG)
              if (Math.hypot(sx - p.x, sy - p.y) < LANTERN_SUMMON_MIN_PLAYER_DIST_PX) {
                const mirrorAngle = offsetAngle + Math.PI;
                sx = clamp(
                  boss.x + Math.cos(mirrorAngle) * (boss.radius + 46),
                  minX,
                  maxX,
                );
                sy = clamp(
                  boss.y + Math.sin(mirrorAngle) * (boss.radius + 46),
                  minY,
                  maxY,
                );
                if (Math.hypot(sx - p.x, sy - p.y) < LANTERN_SUMMON_MIN_PLAYER_DIST_PX) {
                  const awayX = this.arena.width * 0.5 - p.x;
                  const awayY = this.arena.height * 0.5 - p.y;
                  const awayLen = Math.hypot(awayX, awayY);
                  const nx = awayLen > 1e-4 ? awayX / awayLen : 1;
                  const ny = awayLen > 1e-4 ? awayY / awayLen : 0;
                  sx = clamp(
                    p.x + nx * (LANTERN_SUMMON_MIN_PLAYER_DIST_PX + 12),
                    minX,
                    maxX,
                  );
                  sy = clamp(
                    p.y + ny * (LANTERN_SUMMON_MIN_PLAYER_DIST_PX + 12),
                    minY,
                    maxY,
                  );
                }
              }
              this.bossStepCallbacks.spawnEscortMinion(roster[m], sx, sy);
            }
            this.pushShockwave('gong_pulse', boss.x, boss.y, 145, 0.45);
            this.finishThousandLanternsMove(boss, isPhase2);
          }
          return { moveVx, moveVy, playerDied: false };
        }

        case 'lantern_ring_salvo': {
          boss.telegraphRadius = 115;
          for (let i = 0; i < this.lanternPillars.length; i++) {
            this.lanternPillars[i].lit = true;
            this.lanternPillars[i].chargeProgress = 0.35 + progress * 0.65;
          }
          if (boss.aiTimer === 0) {
            const baseA = angleToPlayer;
            this.fireLanternRingSalvo(boss, baseA);
            this.pushShockwave('boss_verdict_ring', boss.x, boss.y, 132, 0.42);
            this.lanternRingWave2Timer = LANTERN_RING_WAVE2_DELAY_SEC;
            this.lanternRingWave2Angle =
              baseA + Math.PI / LANTERN_RING_BULLET_COUNT;
            this.finishThousandLanternsMove(boss, isPhase2);
          }
          return { moveVx, moveVy, playerDied: false };
        }

        case 'lantern_carousel_sweep': {
          for (let i = 0; i < this.lanternPillars.length; i++) {
            this.lanternPillars[i].lit = true;
            this.lanternPillars[i].chargeProgress = progress;
          }
          this.rebuildLanternCarouselAimLines(progress, 0);

          if (boss.aiTimer === 0) {
            this.fireLanternCarouselWave(0);
            this.lanternCarouselWavesRemaining =
              THOUSAND_LANTERNS_CAROUSEL_WAVES - 1;
            this.lanternCarouselWaveIndex = 1;
            this.lanternCarouselWaveTimer =
              THOUSAND_LANTERNS_CAROUSEL_WAVE_INTERVAL_SEC;
            this.rebuildLanternCarouselAimLines(0, 1);
            this.finishThousandLanternsMove(boss, isPhase2);
          }
          return { moveVx, moveVy, playerDied: false };
        }

        default:
          this.finishThousandLanternsMove(boss, isPhase2);
          return { moveVx, moveVy, playerDied: false };
      }
    }

    // 6. Active courtyard pressure drift (holds tense 175..255px mid-range so Boss stays engaged & readable)
    let moveVx = 0;
    let moveVy = 0;
    if (distToPlayer > 255) {
      moveVx = dirToPlayerX * effSpeed;
      moveVy = dirToPlayerY * effSpeed;
    } else if (distToPlayer < 170) {
      moveVx = -dirToPlayerX * effSpeed * 0.45;
      moveVy = -dirToPlayerY * effSpeed * 0.45;
    } else {
      const strafeSign = Math.sin((boss.bossAnimTime ?? 0) * 0.65) >= 0 ? 1 : -1;
      moveVx = -dirToPlayerY * effSpeed * 0.68 * strafeSign;
      moveVy = dirToPlayerX * effSpeed * 0.68 * strafeSign;
    }

    if (
      this.lanternCrossbeamWave2Timer <= 0 &&
      this.lanternCarouselWavesRemaining <= 0
    ) {
      for (let i = 0; i < this.lanternPillars.length; i++) {
        const pil = this.lanternPillars[i];
        pil.lit = isPhase2 || i % 2 === this.lanternPillarPairToggle;
        pil.chargeProgress = isPhase2 ? 0.35 : pil.lit ? 0.2 : 0;
      }
    }

    if (boss.aiTimer > 0) {
      boss.aiTimer = tickDownTimer(boss.aiTimer, dt);
      if (boss.aiTimer > 0) {
        return { moveVx, moveVy, playerDied: false };
      }
    }
    this.startNextThousandLanternsMove(boss, angleToPlayer, isPhase2);

    return { moveVx, moveVy, playerDied: false };
  }

  private startNextThousandLanternsMove(
    boss: EnemyEntity,
    angleToPlayer: number,
    isPhase2: boolean,
  ): void {
    const rt = this.bossRuntime;
    const order = isPhase2
      ? this.resolvedRunModifiers.bossHighLampVariant
        ? LANTERN_P2_HIGH_LAMP_PATTERNS
        : LANTERN_P2_PATTERNS
      : LANTERN_P1_PATTERNS;
    const idx = (boss.bossPatternIdx ?? 0) % order.length;
    const move = order[idx];
    boss.bossPatternIdx = (idx + 1) % order.length;

    boss.aiState = 'telegraph';
    rt.attackKind = move;
    rt.attackTelegraphProgress = 0;
    rt.lockedAimAngle = angleToPlayer;
    if (
      this.lanternCrossbeamWave2Timer <= 0 &&
      this.lanternCarouselWavesRemaining <= 0
    ) {
      rt.aimLines.length = 0;
    }

    let dur: number;
    switch (move) {
      case 'lantern_crossbeams': {
        dur = isPhase2
          ? LANTERN_CROSSBEAM_TELEGRAPH_P2_SEC
          : LANTERN_CROSSBEAM_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = 0;
        this.lanternCrossbeamWave2Timer = 0;
        this.lanternCrossbeamTargetX = this.player.x;
        this.lanternCrossbeamTargetY = this.player.y;
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = 0;
        }
        this.rebuildLanternCrossbeamAimLines(0, 0);
        break;
      }
      case 'lantern_cinder_zones': {
        dur = isPhase2
          ? LANTERN_CINDER_TELEGRAPH_P2_SEC
          : LANTERN_CINDER_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = 0;
        this.spawnLanternCinderZones(boss, isPhase2, dur);
        break;
      }
      case 'lantern_ring_salvo': {
        dur = LANTERN_RING_TELEGRAPH_SEC;
        boss.telegraphRadius = 115;
        break;
      }
      case 'lantern_carousel_sweep': {
        dur = THOUSAND_LANTERNS_CAROUSEL_TELEGRAPH_SEC;
        boss.telegraphRadius = 0;
        this.lanternCarouselWavesRemaining = 0;
        this.lanternCarouselWaveTimer = 0;
        this.lanternCarouselWaveIndex = 0;
        for (let i = 0; i < this.lanternPillars.length; i++) {
          this.lanternPillars[i].lit = true;
          this.lanternPillars[i].chargeProgress = 0;
        }
        this.rebuildLanternCarouselAimLines(0, 0);
        break;
      }
      default: {
        dur = isPhase2
          ? LANTERN_SUMMON_TELEGRAPH_P2_SEC
          : LANTERN_SUMMON_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = LANTERN_SUMMON_SEAL_RADIUS;
        break;
      }
    }

    boss.aiTimer = dur;
    rt.attackTelegraphTotal = dur;
  }

  private finishThousandLanternsMove(boss: EnemyEntity, isPhase2: boolean): void {
    const rt = this.bossRuntime;
    boss.aiState = 'chase';
    boss.aiTimer = isPhase2
      ? LANTERN_IDLE_COOLDOWN_P2_SEC
      : LANTERN_IDLE_COOLDOWN_P1_SEC;
    boss.telegraphRadius = 0;
    rt.attackKind = 'none';
    rt.attackTelegraphTotal = 0;
    rt.attackTelegraphProgress = 0;
    if (
      this.lanternCrossbeamWave2Timer <= 0 &&
      this.lanternCarouselWavesRemaining <= 0
    ) {
      rt.aimLines.length = 0;
    }
  }

  private rebuildLanternCrossbeamAimLines(
    progress: number,
    staggerOffsetRad: number,
  ): void {
    const out = this.bossRuntime.aimLines;
    const count = this.lanternPillars.length;
    for (let i = 0; i < count; i++) {
      const pil = this.lanternPillars[i];
      const baseAngle = Math.atan2(
        this.lanternCrossbeamTargetY - pil.y,
        this.lanternCrossbeamTargetX - pil.x,
      );
      const a =
        staggerOffsetRad !== 0
          ? baseAngle + (i % 2 === 0 ? staggerOffsetRad : -staggerOffsetRad)
          : baseAngle;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const x1 = pil.x;
      const y1 = pil.y;
      const x2 = x1 + cos * LANTERN_CROSSBEAM_LINE_LEN;
      const y2 = y1 + sin * LANTERN_CROSSBEAM_LINE_LEN;
      if (i < out.length) {
        const line = out[i];
        line.x1 = x1;
        line.y1 = y1;
        line.x2 = x2;
        line.y2 = y2;
        line.progress = progress;
      } else {
        out.push({ x1, y1, x2, y2, progress });
      }
    }
    out.length = count;
  }

  private fireLanternCrossbeamWave(
    isPhase2: boolean,
    staggerOffsetRad: number,
  ): void {
    const baseSpeed = isPhase2
      ? LANTERN_CROSSBEAM_SPEED_P2
      : LANTERN_CROSSBEAM_SPEED_P1;
    const dmg = isPhase2 ? LANTERN_CROSSBEAM_DMG_P2 : LANTERN_CROSSBEAM_DMG_P1;
    for (let i = 0; i < this.lanternPillars.length; i++) {
      const pil = this.lanternPillars[i];
      const baseAngle = Math.atan2(
        this.lanternCrossbeamTargetY - pil.y,
        this.lanternCrossbeamTargetX - pil.x,
      );
      const a =
        staggerOffsetRad !== 0
          ? baseAngle + (i % 2 === 0 ? staggerOffsetRad : -staggerOffsetRad)
          : baseAngle;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      for (let s = 0; s < LANTERN_CROSSBEAM_STREAK_COUNT; s++) {
        const spd = baseSpeed + s * LANTERN_CROSSBEAM_SPEED_STEP;
        this.bossStepCallbacks.spawnEnemyBullet(
          pil.x + cos * (14 + s * 10),
          pil.y + sin * (14 + s * 10),
          cos * spd,
          sin * spd,
          8,
          dmg,
          2.8,
        );
      }
    }
  }

  private spawnLanternCinderZones(
    boss: EnemyEntity,
    isPhase2: boolean,
    telegraphSec: number,
  ): void {
    const p = this.player;
    const pad = this.arena.wallInset + 88;
    const minX = pad;
    const maxX = this.arena.width - pad;
    const minY = pad;
    const maxY = this.arena.height - pad;
    const radius = THOUSAND_LANTERNS_CINDER_ZONE_RADIUS;

    const count = isPhase2 ? 5 : 3;
    while (this.lanternZonePool.length < count) {
      this.lanternZonePool.push({
        x: 0,
        y: 0,
        radius,
        progress: 0,
        active: false,
      });
    }

    const writeZone = (idx: number, x: number, y: number): void => {
      const z = this.lanternZonePool[idx];
      z.x = clamp(x, minX, maxX);
      z.y = clamp(y, minY, maxY);
      z.radius = radius;
      z.progress = 0;
      z.active = false;
      this.lanternZones[idx] = z;
      this.lanternZoneTimers[idx] = telegraphSec;
      this.lanternZoneTotals[idx] = telegraphSec;
    };

    // Zone 0 always anchors directly under the player to force movement or dash timing
    writeZone(0, p.x, p.y);

    if (isPhase2) {
      // 5-zone Plum Blossom formation (梅花阵): center + 4 petals leaving wide safe dash corridors
      const baseA = this.lanternPillarAngle;
      for (let k = 0; k < 4; k++) {
        const a = baseA + k * (Math.PI * 0.5);
        writeZone(
          k + 1,
          p.x + Math.cos(a) * LANTERN_CINDER_P2_PETAL_DIST,
          p.y + Math.sin(a) * LANTERN_CINDER_P2_PETAL_DIST,
        );
      }
    } else {
      // 3-zone Phase 1 corridor trap: under player + two symmetric flanking zones
      const pSpd = Math.hypot(p.vx, p.vy);
      const refAngle =
        pSpd > 10
          ? Math.atan2(p.vy, p.vx)
          : Math.atan2(p.y - boss.y, p.x - boss.x);
      writeZone(
        1,
        p.x + Math.cos(refAngle + 1.1) * LANTERN_CINDER_P1_FLANK_DIST,
        p.y + Math.sin(refAngle + 1.1) * LANTERN_CINDER_P1_FLANK_DIST,
      );
      writeZone(
        2,
        p.x + Math.cos(refAngle - 1.1) * LANTERN_CINDER_P1_FLANK_DIST,
        p.y + Math.sin(refAngle - 1.1) * LANTERN_CINDER_P1_FLANK_DIST,
      );
    }

    this.lanternZones.length = count;
    this.lanternZoneTimers.length = count;
    this.lanternZoneTotals.length = count;
  }

  private fireLanternRingSalvo(boss: EnemyEntity, baseAngle: number): void {
    const spawnR = boss.radius + 10;
    for (let k = 0; k < LANTERN_RING_BULLET_COUNT; k++) {
      const a = baseAngle + (k / LANTERN_RING_BULLET_COUNT) * TWO_PI;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      this.bossStepCallbacks.spawnEnemyBullet(
        boss.x + cos * spawnR,
        boss.y + sin * spawnR,
        cos * LANTERN_RING_BULLET_SPEED,
        sin * LANTERN_RING_BULLET_SPEED,
        8,
        LANTERN_RING_BULLET_DMG,
        3.2,
      );
    }
  }

  private rebuildLanternCarouselAimLines(
    progress: number,
    waveIdx: number,
  ): void {
    const out = this.bossRuntime.aimLines;
    const count = this.lanternPillars.length;
    const spinDir = this.lanternPillarSpinDir;
    const tangentOffset =
      spinDir *
      (Math.PI * 0.5 + waveIdx * THOUSAND_LANTERNS_CAROUSEL_ANGLE_STEP_RAD);
    for (let i = 0; i < count; i++) {
      const pil = this.lanternPillars[i];
      const pillarAngle = this.lanternPillarAngle + i * (Math.PI * 0.5);
      const a = pillarAngle + tangentOffset;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const x1 = pil.x;
      const y1 = pil.y;
      const x2 = x1 + cos * THOUSAND_LANTERNS_CAROUSEL_LINE_LEN;
      const y2 = y1 + sin * THOUSAND_LANTERNS_CAROUSEL_LINE_LEN;
      if (i < out.length) {
        const line = out[i];
        line.x1 = x1;
        line.y1 = y1;
        line.x2 = x2;
        line.y2 = y2;
        line.progress = progress;
      } else {
        out.push({ x1, y1, x2, y2, progress });
      }
    }
    out.length = count;
  }

  private fireLanternCarouselWave(waveIdx: number): void {
    const spinDir = this.lanternPillarSpinDir;
    const tangentOffset =
      spinDir *
      (Math.PI * 0.5 + waveIdx * THOUSAND_LANTERNS_CAROUSEL_ANGLE_STEP_RAD);
    for (let i = 0; i < this.lanternPillars.length; i++) {
      const pil = this.lanternPillars[i];
      const pillarAngle = this.lanternPillarAngle + i * (Math.PI * 0.5);
      const a = pillarAngle + tangentOffset;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      this.bossStepCallbacks.spawnEnemyBullet(
        pil.x + cos * 14,
        pil.y + sin * 14,
        cos * THOUSAND_LANTERNS_CAROUSEL_BULLET_SPEED,
        sin * THOUSAND_LANTERNS_CAROUSEL_BULLET_SPEED,
        7.5,
        THOUSAND_LANTERNS_CAROUSEL_BULLET_DMG,
        3.0,
      );
    }
  }

  // --- Night 20 Three-Phase Endgame Boss: Ink Sea Lord (墨海之主) ---

  private resetInkSeaBossState(): void {
    this.inkSeaInset = 0;
    this.inkSeaTargetInset = 0;
    this.inkSeaTickAccum = 0;
    this.inkSeaOvertimeSec = 0;
    this.inkSeaEdgeToggle = 0;
    this.inkCrossTargetX = this.arena.width * 0.5;
    this.inkCrossTargetY = this.arena.height * 0.5;
    this.inkCrossWave2Timer = 0;
    this.inkCrossWave2Offset = 0;
    this.inkVortexWavesRemaining = 0;
    this.inkVortexWaveTimer = 0;
    this.inkVortexWaveAngle = 0;
    this.inkSealCollapseCounter = 0;
    this.inkSealSafeMode = undefined;
    this.inkSealResidualTimer = 0;
    this.inkSealExposeBonusActive = false;
    this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
    this.inkSeaZones.length = 0;
    this.inkSeaZoneTimers.length = 0;
    this.inkSeaZoneTotals.length = 0;
  }

  private clearHostileEnemyProjectiles(): void {
    this.bossProjectileIds.clear();
    if (this.updatingProjectiles) {
      // Safe mid-iteration sweep: expire unvisited enemy bullets immediately and defer compaction until loop end
      for (let pi = 0; pi < this.projectiles.length; pi++) {
        if (this.projectiles[pi].owner === 'enemy') {
          this.projectiles[pi].lifetime = 0;
        }
      }
      this.pendingClearEnemyProjectiles = true;
      return;
    }
    let pWrite = 0;
    for (let pi = 0; pi < this.projectiles.length; pi++) {
      if (this.projectiles[pi].owner !== 'enemy') {
        this.projectiles[pWrite++] = this.projectiles[pi];
      }
    }
    this.projectiles.length = pWrite;
  }

  private clearInkSeaAttackTransientState(): void {
    this.inkCrossWave2Timer = 0;
    this.inkCrossWave2Offset = 0;
    this.inkVortexWavesRemaining = 0;
    this.inkVortexWaveTimer = 0;
    this.inkVortexWaveAngle = 0;
    this.inkSealSafeMode = undefined;
    this.inkSealResidualTimer = 0;
    this.inkSealExposeBonusActive = false;
    this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
    this.inkSeaZones.length = 0;
    this.inkSeaZoneTimers.length = 0;
    this.inkSeaZoneTotals.length = 0;
    this.bossRuntime.exposeTimer = 0;
  }

  private clampInkSeaTargetInset(desiredInset: number): number {
    const maxSafeInsetX = Math.max(
      0,
      (this.arena.width - this.arena.wallInset * 2 - 220) * 0.5,
    );
    const maxSafeInsetY = Math.max(
      0,
      (this.arena.height - this.arena.wallInset * 2 - 220) * 0.5,
    );
    let maxObstacleInsetX = maxSafeInsetX;
    let maxObstacleInsetY = maxSafeInsetY;
    const obstacles = this.arena.obstacles;
    if (obstacles && obstacles.length > 0) {
      // Preserve a full walkable outer corridor (>= player diameter + 28px = 60px) around solid pillars
      // so Phase 3 Ink Sea encroachment never wedges players between a stone pillar and lethal erosion.
      const minOuterCorridor = PLAYER_RADIUS * 2 + 28;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i]!;
        const northClear = obs.y - obs.radius - minOuterCorridor - this.arena.wallInset;
        const southClear =
          this.arena.height -
          this.arena.wallInset -
          (obs.y + obs.radius + minOuterCorridor);
        const westClear = obs.x - obs.radius - minOuterCorridor - this.arena.wallInset;
        const eastClear =
          this.arena.width -
          this.arena.wallInset -
          (obs.x + obs.radius + minOuterCorridor);
        maxObstacleInsetY = Math.min(maxObstacleInsetY, northClear, southClear);
        maxObstacleInsetX = Math.min(maxObstacleInsetX, westClear, eastClear);
      }
    }
    const hardCap = Math.min(
      INK_SEA_LORD_INSET_P3,
      maxSafeInsetX,
      maxSafeInsetY,
      maxObstacleInsetX,
      maxObstacleInsetY,
    );
    return clamp(desiredInset, 0, Math.max(0, hardCap));
  }

  private createInkSeaLordEntity(
    id: number,
    xOverride?: number,
    yOverride?: number,
  ): EnemyEntity {
    const minX = this.arena.wallInset + INK_SEA_LORD_RADIUS;
    const maxX = this.arena.width - this.arena.wallInset - INK_SEA_LORD_RADIUS;
    const minY = this.arena.wallInset + INK_SEA_LORD_RADIUS;
    const maxY = this.arena.height - this.arena.wallInset - INK_SEA_LORD_RADIUS;
    const x = clamp(
      xOverride ?? this.arena.width * 0.5 + INK_SEA_LORD_SPAWN_X_OFFSET,
      minX,
      maxX,
    );
    const y = clamp(yOverride ?? INK_SEA_LORD_SPAWN_Y, minY, maxY);
    const facingAngle = Math.atan2(this.player.y - y, this.player.x - x);

    return {
      id,
      kind: INK_SEA_LORD_ID,
      x,
      y,
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius: INK_SEA_LORD_RADIUS,
      hp: INK_SEA_LORD_MAX_HP,
      maxHp: INK_SEA_LORD_MAX_HP,
      speed: INK_SEA_LORD_BASE_SPEED,
      contactDamage: INK_SEA_LORD_CONTACT_DAMAGE,
      elite: true,
      affixes: [],
      hitFlashTimer: 0,
      slowTimer: 0,
      slowFactor: 1.0,
      frozenTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTickAccum: 0,
      contagiousBurn: false,
      wobblePhase: 0,
      inkMin: INK_SEA_LORD_KILL_INK_DROPS,
      inkMax: INK_SEA_LORD_KILL_INK_DROPS,
      attackCooldown: 0,
      facingAngle,
      aiState: 'chase',
      aiTimer: INK_SEA_INITIAL_DELAY_SEC,
      telegraphRadius: 0,
      chargeDirX: Math.cos(facingAngle),
      chargeDirY: Math.sin(facingAngle),
      hasteTimer: 0,
      isSplitChild: false,
      reflectHitCount: 0,
      reflectCooldown: 0,
      isBoss: true,
      bossPhase: 1,
      bossPatternIdx: 0,
      bossPhaseLockUsed: false,
      bossPhase3LockUsed: false,
      bossAnimTime: 0,
    };
  }

  private advanceInkSeaInset(dt: number): void {
    const target = this.inkSeaTargetInset;
    const advanceSpeed =
      this.inkSeaOvertimeSec > 0
        ? Math.min(INK_SEA_ADVANCE_SPEED_PX_SEC, INK_SEA_OVERTIME_COLLAPSE_SPEED_PX_SEC)
        : INK_SEA_ADVANCE_SPEED_PX_SEC;
    if (this.inkSeaInset < target) {
      this.inkSeaInset = Math.min(
        target,
        this.inkSeaInset + advanceSpeed * dt,
      );
    } else if (this.inkSeaInset > target) {
      this.inkSeaInset = Math.max(
        target,
        this.inkSeaInset - INK_SEA_ADVANCE_SPEED_PX_SEC * 2 * dt,
      );
    }
  }

  private updateInkSeaBoundaryInteraction(phase: number, dt: number): boolean {
    const safeMinX = this.arena.wallInset + this.inkSeaInset;
    const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset;
    const safeMinY = this.arena.wallInset + this.inkSeaInset;
    const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset;
    const p = this.player;
    const inInkSea =
      this.inkSeaInset > 1 &&
      (p.x < safeMinX || p.x > safeMaxX || p.y < safeMinY || p.y > safeMaxY);

    if (!inInkSea) {
      this.inkSeaTickAccum = 0;
      return false;
    }

    // Gentle inward nudge toward courtyard center to warn player out of the ink sea
    if (p.dashActiveTimer <= 0) {
      const cx = this.arena.width * 0.5;
      const cy = this.arena.height * 0.5;
      const toCx = cx - p.x;
      const toCy = cy - p.y;
      const cDist = Math.hypot(toCx, toCy);
      if (cDist > 1e-4) {
        const minX = this.arena.wallInset + p.radius;
        const maxX = this.arena.width - this.arena.wallInset - p.radius;
        const minY = this.arena.wallInset + p.radius;
        const maxY = this.arena.height - this.arena.wallInset - p.radius;
        p.x = clamp(
          p.x + (toCx / cDist) * INK_SEA_INWARD_PUSH_SPEED * dt,
          minX,
          maxX,
        );
        p.y = clamp(
          p.y + (toCy / cDist) * INK_SEA_INWARD_PUSH_SPEED * dt,
          minY,
          maxY,
        );
      }
    }

    this.inkSeaTickAccum += dt;
    const isOvertime = this.inkSeaOvertimeSec > 0;
    const tickInterval = isOvertime
      ? INK_SEA_OVERTIME_EROSION_INTERVAL_SEC
      : INK_SEA_LORD_EROSION_INTERVAL_SEC;
    if (this.inkSeaTickAccum + TIMER_EPS >= tickInterval) {
      this.inkSeaTickAccum -= tickInterval;
      if (this.inkSeaTickAccum <= TIMER_EPS) {
        this.inkSeaTickAccum = 0;
      }
      if (isOvertime) {
        if (this.phase !== 'combat') return false;
        // Sudden-death overtime ink-sea collapse: bypasses armor/dodge/regen stalling once player is swallowed,
        // while keeping the shrinking center sanctuary 100% safe for clutch boss finishes.
        const baseScaled = this.scaleBossDamage(INK_SEA_EROSION_DMG_P3);
        const pctDmg = Math.ceil(
          p.maxHp *
            (INK_SEA_OVERTIME_BASE_HP_FRAC +
              this.inkSeaOvertimeSec * INK_SEA_OVERTIME_RAMP_HP_FRAC_PER_SEC),
        );
        const collapseAmt = Math.max(1, baseScaled, pctDmg);
        p.hp = Math.max(0, p.hp - collapseAmt);
        p.hurtTimer = HURT_FLASH_SEC;
        this.events.emit({
          type: 'player_damaged',
          tick: this.tick,
          amount: collapseAmt,
          dodged: false,
          hpAfter: p.hp,
        });
        if (p.hp <= 0) {
          this.phase = 'defeat';
          this.events.emit({
            type: 'player_died',
            tick: this.tick,
            night: this.night,
          });
          return true;
        }
        return false;
      }
      const erosionDmg =
        phase >= 3
          ? INK_SEA_EROSION_DMG_P3
          : phase === 2
            ? INK_SEA_EROSION_DMG_P2
            : INK_SEA_EROSION_DMG_P1;
      return this.applyDamageToPlayer(this.scaleBossDamage(erosionDmg));
    }
    return false;
  }

  private updateActiveInkSeaResidualZones(dt: number): void {
    const zones = this.inkSeaZones;
    if (zones.length === 0) return;

    let write = 0;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z.active) {
        zones[write] = z;
        this.inkSeaZoneTimers[write] = this.inkSeaZoneTimers[i];
        this.inkSeaZoneTotals[write] = this.inkSeaZoneTotals[i];
        write += 1;
        continue;
      }
      const nextTimer = tickDownTimer(this.inkSeaZoneTimers[i], dt);
      if (nextTimer > 0) {
        const total = Math.max(0.05, this.inkSeaZoneTotals[i]);
        z.progress = clamp(nextTimer / total, 0, 1);
        zones[write] = z;
        this.inkSeaZoneTimers[write] = nextTimer;
        this.inkSeaZoneTotals[write] = total;
        write += 1;
      }
    }
    zones.length = write;
    this.inkSeaZoneTimers.length = write;
    this.inkSeaZoneTotals.length = write;
  }

  private stepInkSeaLordBoss(
    boss: EnemyEntity,
    effSpeed: number,
    isFrozen: boolean,
    dt: number,
    realDt: number = dt,
  ): { readonly moveVx: number; readonly moveVy: number; readonly playerDied: boolean } {
    const rt = this.bossRuntime;
    const p = this.player;
    boss.bossAnimTime = (boss.bossAnimTime ?? 0) + dt;

    const toPx = p.x - boss.x;
    const toPy = p.y - boss.y;
    const distToPlayer = Math.hypot(toPx, toPy);
    const dirToPlayerX = distToPlayer > 1e-4 ? toPx / distToPlayer : 0;
    const dirToPlayerY = distToPlayer > 1e-4 ? toPy / distToPlayer : 1;
    const angleToPlayer = Math.atan2(dirToPlayerY, dirToPlayerX);
    boss.facingAngle = angleToPlayer;

    const phase = boss.bossPhase ?? 1;
    const isPhase2OrMore = phase >= 2;
    const isPhase3 = phase >= 3;

    // 1. Invulnerable Phase 2 / Phase 3 Transition Shockwave (1.35s real time, smoothly advances ink sea without eroding player)
    if (rt.phaseTransitionTimer > 0) {
      rt.phaseTransitionTimer = tickDownTimer(rt.phaseTransitionTimer, realDt);
      rt.attackKind = 'phase_transition';
      rt.attackTelegraphProgress = clamp(
        1 - rt.phaseTransitionTimer / INK_SEA_LORD_PHASE_TRANSITION_SEC,
        0,
        1,
      );
      boss.telegraphRadius = 0;
      rt.aimLines.length = 0;
      this.inkSeaZones.length = 0;
      this.inkSeaZoneTimers.length = 0;
      this.inkSeaZoneTotals.length = 0;
      this.inkSeaTickAccum = 0;
      this.inkSealSafeMode = undefined;
      this.inkSealResidualTimer = 0;
      this.inkSealExposeBonusActive = false;
      this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;

      this.advanceInkSeaInset(this.inkSeaOvertimeSec > 0 ? realDt : dt);

      const outerMinX = this.arena.wallInset + p.radius;
      const outerMaxX = this.arena.width - this.arena.wallInset - p.radius;
      const outerMinY = this.arena.wallInset + p.radius;
      const outerMaxY = this.arena.height - this.arena.wallInset - p.radius;
      const safeMinX = this.arena.wallInset + this.inkSeaInset + p.radius;
      const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset - p.radius;
      const safeMinY = this.arena.wallInset + this.inkSeaInset + p.radius;
      const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset - p.radius;
      const hasSafeX = safeMinX <= safeMaxX;
      const hasSafeY = safeMinY <= safeMaxY;

      if (distToPlayer < INK_SEA_LORD_PHASE_PUSH_RADIUS) {
        const pushSpeed = 380;
        // Clamp push inside active safe ink-sea sanctuary (union with current pos so already-outside players never teleport or get pushed deeper)
        const pushMinX = hasSafeX ? Math.max(outerMinX, Math.min(safeMinX, p.x)) : outerMinX;
        const pushMaxX = hasSafeX ? Math.min(outerMaxX, Math.max(safeMaxX, p.x)) : outerMaxX;
        const pushMinY = hasSafeY ? Math.max(outerMinY, Math.min(safeMinY, p.y)) : outerMinY;
        const pushMaxY = hasSafeY ? Math.min(outerMaxY, Math.max(safeMaxY, p.y)) : outerMaxY;
        p.x = clamp(p.x + dirToPlayerX * pushSpeed * realDt, pushMinX, pushMaxX);
        p.y = clamp(p.y + dirToPlayerY * pushSpeed * realDt, pushMinY, pushMaxY);
      }

      // Axis-aware gentle inward tide-rescue pull (0 erosion) so players caught on edges or sanctuary corners
      // are always guided cleanly back inside the advancing ink-sea safe box (including Lamp 7-10 accelerated encroachment)
      const needX = hasSafeX
        ? p.x < safeMinX
          ? safeMinX - p.x
          : p.x > safeMaxX
            ? safeMaxX - p.x
            : 0
        : 0;
      const needY = hasSafeY
        ? p.y < safeMinY
          ? safeMinY - p.y
          : p.y > safeMaxY
            ? safeMaxY - p.y
            : 0
        : 0;
      const needLen = Math.hypot(needX, needY);
      if (needLen > 1e-4) {
        const dtRatio = realDt > 1e-5 ? dt / realDt : 1;
        const rescueSpeed = Math.max(
          INK_SEA_LORD_TRANSITION_RESCUE_SPEED,
          INK_SEA_ADVANCE_SPEED_PX_SEC * Math.SQRT2 * dtRatio + 8,
        );
        const step = Math.min(needLen, rescueSpeed * realDt);
        p.x += (needX / needLen) * step;
        p.y += (needY / needLen) * step;
      }

      if (rt.phaseTransitionTimer === 0) {
        boss.aiState = 'chase';
        boss.aiTimer = INK_SEA_POST_TRANSITION_DELAY_SEC;
        rt.attackKind = 'none';
        rt.attackTelegraphTotal = 0;
        rt.attackTelegraphProgress = 0;
        rt.exposeTimer = 0;
      }

      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // Visual-only residual ink-surge zone fade, ink-seal collapse residual fade, & arena ink-sea boundary encroachment / erosion
    this.updateActiveInkSeaResidualZones(realDt);
    if (this.inkSealResidualTimer > 0) {
      this.inkSealResidualTimer = tickDownTimer(this.inkSealResidualTimer, realDt);
      if (this.inkSealResidualTimer === 0 && rt.attackKind !== 'ink_seal_collapse') {
        this.inkSealSafeMode = undefined;
      }
    }
    this.advanceInkSeaInset(this.inkSeaOvertimeSec > 0 ? realDt : dt);
    if (this.updateInkSeaBoundaryInteraction(phase, realDt)) {
      return { moveVx: 0, moveVy: 0, playerDied: true };
    }

    // Strict freeze guardrail: pauses movement, telegraphs, staggered cross Wave 2, vortex Waves 2/3 & exposeTimer while preserving aimLines!
    if (isFrozen) {
      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // 2. Phase 2 & 3 staggered Abyss Tendril Cross Wave 2 (strictly paused during freeze above!)
    if (this.inkCrossWave2Timer > 0) {
      this.inkCrossWave2Timer = tickDownTimer(this.inkCrossWave2Timer, dt);
      if (this.inkCrossWave2Timer === 0) {
        this.fireInkCrossWave(boss, phase, this.inkCrossWave2Offset);
        if (rt.attackKind !== 'abyss_tendril_cross') {
          rt.aimLines.length = 0;
        }
        // Phase 2/3 abyss_tendril_cross opens 1.00s 「潮汐竭力」 ONLY after Wave 2 completes
        rt.exposeTimer = INK_SEA_LORD_EXPOSE_DURATION_SEC;
        this.inkSealExposeBonusActive = false;
        this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
        if (boss.aiState === 'chase') {
          boss.aiTimer = Math.max(
            tickDownTimer(boss.aiTimer, dt),
            INK_SEA_LORD_EXPOSE_DURATION_SEC + 0.12,
          );
        }
        return { moveVx: 0, moveVy: 0, playerDied: false };
      } else {
        const w2Prog = clamp(
          1 - this.inkCrossWave2Timer / INK_CROSS_WAVE2_DELAY_SEC,
          0,
          1,
        );
        this.rebuildInkCrossAimLines(
          boss,
          phase,
          w2Prog,
          this.inkCrossWave2Offset,
        );
      }
    }

    // 3. Phase 2 (Wave 2) & Phase 3 (Waves 2 & 3) staggered Ink Vortex Barrage (strictly paused during freeze above!)
    if (this.inkVortexWaveTimer > 0 && this.inkVortexWavesRemaining > 0) {
      this.inkVortexWaveTimer = tickDownTimer(this.inkVortexWaveTimer, dt);
      if (this.inkVortexWaveTimer === 0) {
        this.fireInkVortexWave(boss, this.inkVortexWaveAngle, isPhase3);
        this.inkVortexWavesRemaining -= 1;
        if (this.inkVortexWavesRemaining > 0) {
          this.inkVortexWaveAngle += Math.PI / INK_VORTEX_BULLET_COUNT;
          this.inkVortexWaveTimer = isPhase3
            ? INK_VORTEX_WAVE_DELAY_P3_SEC
            : INK_VORTEX_WAVE_DELAY_P2_SEC;
        } else {
          // Final staggered vortex wave opens 1.00s 「潮汐竭力」 counter-attack window
          rt.exposeTimer = INK_SEA_LORD_EXPOSE_DURATION_SEC;
          this.inkSealExposeBonusActive = false;
          this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
          if (boss.aiState === 'chase') {
            boss.aiTimer = Math.max(
              tickDownTimer(boss.aiTimer, dt),
              INK_SEA_LORD_EXPOSE_DURATION_SEC + 0.12,
            );
          }
          return { moveVx: 0, moveVy: 0, playerDied: false };
        }
      }
    }

    // 3b. 「潮汐竭力 / 墨印反噬」 counter-attack vulnerable opening (rooted stationary, paused during freeze above; realDt preserves window & 0.12s recovery gap at Lamp 7-10)
    if (rt.exposeTimer > 0) {
      rt.exposeTimer = tickDownTimer(rt.exposeTimer, realDt);
      if (rt.exposeTimer === 0) {
        this.inkSealExposeBonusActive = false;
        this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
      }
      if (boss.aiState === 'chase' && boss.aiTimer > 0) {
        boss.aiTimer = tickDownTimer(boss.aiTimer, realDt);
      }
      return { moveVx: 0, moveVy: 0, playerDied: false };
    }

    // 4. Telegraphing & Executing active Ink Sea Lord move
    if (boss.aiState === 'telegraph') {
      boss.aiTimer = tickDownTimer(boss.aiTimer, dt);
      const total = Math.max(0.05, rt.attackTelegraphTotal);
      const progress = clamp(1 - boss.aiTimer / total, 0, 1);
      rt.attackTelegraphProgress = progress;

      const moveVx = dirToPlayerX * effSpeed * 0.32;
      const moveVy = dirToPlayerY * effSpeed * 0.32;

      switch (rt.attackKind) {
        case 'abyss_tendril_cross': {
          // Track player during first 55% of windup, then lock aim rays solid for crisp last 45% evasion
          if (progress < INK_CROSS_TRACK_LOCK_PROGRESS) {
            this.inkCrossTargetX = p.x;
            this.inkCrossTargetY = p.y;
          }
          this.rebuildInkCrossAimLines(boss, phase, progress, 0);

          if (boss.aiTimer === 0) {
            this.fireInkCrossWave(boss, phase, 0);
            if (isPhase2OrMore) {
              this.inkCrossWave2Timer = INK_CROSS_WAVE2_DELAY_SEC;
              this.inkCrossWave2Offset =
                (this.inkSeaEdgeToggle === 0 ? 1 : -1) *
                INK_CROSS_WAVE2_SPREAD_RAD;
              this.rebuildInkCrossAimLines(
                boss,
                phase,
                0,
                this.inkCrossWave2Offset,
              );
            }
            this.inkSeaEdgeToggle = (this.inkSeaEdgeToggle + 1) & 1;
            this.finishInkSeaLordMove(boss, phase);
            // Phase 1 opens 1.00s 「潮汐竭力」 right after Wave 1; Phase 2/3 wait until Wave 2 completes
            if (!isPhase2OrMore) {
              rt.exposeTimer = INK_SEA_LORD_EXPOSE_DURATION_SEC;
              this.inkSealExposeBonusActive = false;
              this.inkSeaExposeDuration = INK_SEA_LORD_EXPOSE_DURATION_SEC;
            }
          }
          return { moveVx, moveVy, playerDied: false };
        }

        case 'ink_tide_surge': {
          for (let i = 0; i < this.inkSeaZones.length; i++) {
            if (!this.inkSeaZones[i].active) {
              this.inkSeaZones[i].progress = progress;
            }
          }

          let playerDied = false;
          if (boss.aiTimer === 0) {
            let hitPlayerThisBurst = false;
            const zoneDmg = isPhase3
              ? INK_SURGE_DMG_P3
              : isPhase2OrMore
                ? INK_SURGE_DMG_P2
                : INK_SURGE_DMG_P1;
            for (let i = 0; i < this.inkSeaZones.length; i++) {
              const z = this.inkSeaZones[i];
              this.pushShockwave('ink_tide_surge', z.x, z.y, z.radius, 0.44);
              if (!hitPlayerThisBurst) {
                const dist = Math.hypot(p.x - z.x, p.y - z.y);
                // Tightened fair hitbox matching Paper Judge's verdict rim: stepping cleanly outside the red circle is 100% safe
                if (dist <= z.radius + p.radius * 0.45) {
                  hitPlayerThisBurst = true;
                  playerDied = this.applyDamageToPlayer(
                    this.scaleBossDamage(zoneDmg),
                  );
                }
              }
              z.active = true;
              z.progress = 1;
              this.inkSeaZoneTimers[i] = INK_SURGE_RESIDUAL_SEC;
              this.inkSeaZoneTotals[i] = INK_SURGE_RESIDUAL_SEC;
            }
            this.finishInkSeaLordMove(boss, phase);
          }
          return { moveVx, moveVy, playerDied };
        }

        case 'ink_vortex_barrage': {
          boss.telegraphRadius = 128;
          if (boss.aiTimer === 0) {
            const baseA = angleToPlayer;
            this.fireInkVortexWave(boss, baseA, isPhase3);
            this.pushShockwave('boss_verdict_ring', boss.x, boss.y, 142, 0.42);
            this.inkVortexWavesRemaining = isPhase3 ? 2 : 1;
            this.inkVortexWaveTimer = isPhase3
              ? INK_VORTEX_WAVE_DELAY_P3_SEC
              : INK_VORTEX_WAVE_DELAY_P2_SEC;
            this.inkVortexWaveAngle = baseA + Math.PI / INK_VORTEX_BULLET_COUNT;
            this.finishInkSeaLordMove(boss, phase);
          }
          return { moveVx, moveVy, playerDied: false };
        }

        case 'ink_seal_collapse': {
          let playerDied = false;
          if (boss.aiTimer === 0) {
            const cx = this.arena.width * 0.5;
            const cy = this.arena.height * 0.5;
            const distToCenter = Math.hypot(p.x - cx, p.y - cy);
            const safeMode =
              this.inkSealSafeMode ??
              ((this.inkSealCollapseCounter & 1) === 0
                ? 'inner_safe'
                : 'outer_safe');
            const isDanger =
              safeMode === 'inner_safe'
                ? distToCenter >
                  INK_SEAL_COLLAPSE_BOUNDARY_R +
                    INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX
                : distToCenter <
                  INK_SEAL_COLLAPSE_BOUNDARY_R -
                    INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX;
            if (isDanger) {
              playerDied = this.applyDamageToPlayer(
                this.scaleBossDamage(INK_SEAL_COLLAPSE_DAMAGE),
              );
            }
            this.fireInkSealCollapseOrbs();
            this.pushShockwave(
              'boss_seal_collapse',
              cx,
              cy,
              INK_SEAL_COLLAPSE_BOUNDARY_R,
              0.5,
            );
            this.inkSealCollapseCounter += 1;
            this.inkSealSafeMode = safeMode;
            this.inkSealResidualTimer = INK_SEAL_COLLAPSE_RESIDUAL_SEC;
            this.finishInkSeaLordMove(boss, phase);
            rt.exposeTimer = INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC;
            this.inkSealExposeBonusActive = true;
            this.inkSeaExposeDuration = INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC;
            boss.aiTimer = Math.max(
              boss.aiTimer,
              INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC + 0.12,
            );
          }
          return { moveVx, moveVy, playerDied };
        }

        case 'summon_minions': {
          boss.telegraphRadius = INK_SUMMON_SEAL_RADIUS;
          if (boss.aiTimer === 0) {
            const roster = INK_SUMMON_ROSTER;
            const activeEscorts = this.bossStepCallbacks.getEscortMinionCount();
            const slotsLeft = Math.max(
              0,
              INK_SEA_LORD_MAX_ESCORT_MINIONS - activeEscorts,
            );
            const toSpawn = Math.min(roster.length, slotsLeft);
            const safeMinX = this.arena.wallInset + this.inkSeaInset + 24;
            const safeMaxX =
              this.arena.width - this.arena.wallInset - this.inkSeaInset - 24;
            const safeMinY = this.arena.wallInset + this.inkSeaInset + 24;
            const safeMaxY =
              this.arena.height - this.arena.wallInset - this.inkSeaInset - 24;
            const validX = safeMinX <= safeMaxX;
            const validY = safeMinY <= safeMaxY;
            for (let m = 0; m < toSpawn; m++) {
              const offsetAngle =
                angleToPlayer +
                Math.PI * 0.5 +
                ((m - (toSpawn - 1) * 0.5) / Math.max(1, toSpawn)) * Math.PI * 1.1;
              const rawX = boss.x + Math.cos(offsetAngle) * (boss.radius + 48);
              const rawY = boss.y + Math.sin(offsetAngle) * (boss.radius + 48);
              let sx = validX
                ? clamp(rawX, safeMinX, safeMaxX)
                : this.arena.width * 0.5;
              let sy = validY
                ? clamp(rawY, safeMinY, safeMaxY)
                : this.arena.height * 0.5;
              // Deterministic anti-point-blank mirror to boss's far side if < 72px from player (zero RNG)
              if (Math.hypot(sx - p.x, sy - p.y) < INK_SUMMON_MIN_PLAYER_DIST_PX) {
                const mirrorAngle = offsetAngle + Math.PI;
                const mRawX = boss.x + Math.cos(mirrorAngle) * (boss.radius + 48);
                const mRawY = boss.y + Math.sin(mirrorAngle) * (boss.radius + 48);
                sx = validX
                  ? clamp(mRawX, safeMinX, safeMaxX)
                  : this.arena.width * 0.5;
                sy = validY
                  ? clamp(mRawY, safeMinY, safeMaxY)
                  : this.arena.height * 0.5;
                if (Math.hypot(sx - p.x, sy - p.y) < INK_SUMMON_MIN_PLAYER_DIST_PX) {
                  const awayX = this.arena.width * 0.5 - p.x;
                  const awayY = this.arena.height * 0.5 - p.y;
                  const awayLen = Math.hypot(awayX, awayY);
                  const nx = awayLen > 1e-4 ? awayX / awayLen : 1;
                  const ny = awayLen > 1e-4 ? awayY / awayLen : 0;
                  const fbX = p.x + nx * (INK_SUMMON_MIN_PLAYER_DIST_PX + 12);
                  const fbY = p.y + ny * (INK_SUMMON_MIN_PLAYER_DIST_PX + 12);
                  sx = validX
                    ? clamp(fbX, safeMinX, safeMaxX)
                    : this.arena.width * 0.5;
                  sy = validY
                    ? clamp(fbY, safeMinY, safeMaxY)
                    : this.arena.height * 0.5;
                }
              }
              this.bossStepCallbacks.spawnEscortMinion(roster[m], sx, sy);
            }
            this.pushShockwave('gong_pulse', boss.x, boss.y, 155, 0.45);
            this.finishInkSeaLordMove(boss, phase);
          }
          return { moveVx, moveVy, playerDied: false };
        }

        default:
          this.finishInkSeaLordMove(boss, phase);
          return { moveVx, moveVy, playerDied: false };
      }
    }

    // 5. Oppressive mid-close engagement drift (holds 185..275px range — never runs away!)
    let moveVx = 0;
    let moveVy = 0;
    if (distToPlayer > 275) {
      moveVx = dirToPlayerX * effSpeed;
      moveVy = dirToPlayerY * effSpeed;
    } else if (distToPlayer < 185) {
      moveVx = -dirToPlayerX * effSpeed * 0.42;
      moveVy = -dirToPlayerY * effSpeed * 0.42;
    } else {
      const strafeSign = Math.sin((boss.bossAnimTime ?? 0) * 0.72) >= 0 ? 1 : -1;
      moveVx = -dirToPlayerY * effSpeed * 0.68 * strafeSign;
      moveVy = dirToPlayerX * effSpeed * 0.68 * strafeSign;
    }

    if (boss.aiTimer > 0) {
      boss.aiTimer = tickDownTimer(boss.aiTimer, dt);
      if (boss.aiTimer > 0) {
        return { moveVx, moveVy, playerDied: false };
      }
    }
    this.startNextInkSeaLordMove(boss, angleToPlayer, phase);

    return { moveVx, moveVy, playerDied: false };
  }

  private startNextInkSeaLordMove(
    boss: EnemyEntity,
    angleToPlayer: number,
    phase: number,
  ): void {
    const rt = this.bossRuntime;
    const order =
      phase >= 3
        ? this.resolvedRunModifiers.bossHighLampVariant
          ? INK_SEA_P3_HIGH_LAMP_PATTERNS
          : INK_SEA_P3_PATTERNS
        : phase === 2
          ? INK_SEA_P2_PATTERNS
          : INK_SEA_P1_PATTERNS;
    const idx = (boss.bossPatternIdx ?? 0) % order.length;
    const move = order[idx];
    boss.bossPatternIdx = (idx + 1) % order.length;

    boss.aiState = 'telegraph';
    rt.attackKind = move;
    rt.attackTelegraphProgress = 0;
    rt.lockedAimAngle = angleToPlayer;
    if (this.inkCrossWave2Timer <= 0) {
      rt.aimLines.length = 0;
    }

    let dur: number;
    switch (move) {
      case 'abyss_tendril_cross': {
        dur =
          phase >= 3
            ? INK_CROSS_TELEGRAPH_P3_SEC
            : phase === 2
              ? INK_CROSS_TELEGRAPH_P2_SEC
              : INK_CROSS_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = 0;
        this.inkCrossWave2Timer = 0;
        this.inkCrossTargetX = this.player.x;
        this.inkCrossTargetY = this.player.y;
        this.rebuildInkCrossAimLines(boss, phase, 0, 0);
        break;
      }
      case 'ink_tide_surge': {
        dur =
          phase >= 3
            ? INK_SURGE_TELEGRAPH_P3_SEC
            : phase === 2
              ? INK_SURGE_TELEGRAPH_P2_SEC
              : INK_SURGE_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = 0;
        this.spawnInkTideSurgeZones(boss, phase, dur);
        break;
      }
      case 'ink_vortex_barrage': {
        dur = phase >= 3 ? INK_VORTEX_TELEGRAPH_P3_SEC : INK_VORTEX_TELEGRAPH_P2_SEC;
        boss.telegraphRadius = 128;
        break;
      }
      case 'ink_seal_collapse': {
        dur = INK_SEAL_COLLAPSE_TELEGRAPH_SEC;
        boss.telegraphRadius = 0;
        this.inkSealSafeMode =
          (this.inkSealCollapseCounter & 1) === 0 ? 'inner_safe' : 'outer_safe';
        this.inkSealResidualTimer = 0;
        break;
      }
      default: {
        dur =
          phase >= 3
            ? INK_SUMMON_TELEGRAPH_P3_SEC
            : phase === 2
              ? INK_SUMMON_TELEGRAPH_P2_SEC
              : INK_SUMMON_TELEGRAPH_P1_SEC;
        boss.telegraphRadius = INK_SUMMON_SEAL_RADIUS;
        break;
      }
    }

    boss.aiTimer = dur;
    rt.attackTelegraphTotal = dur;
  }

  private finishInkSeaLordMove(boss: EnemyEntity, phase: number): void {
    const rt = this.bossRuntime;
    boss.aiState = 'chase';
    boss.aiTimer =
      phase >= 3
        ? INK_SEA_IDLE_COOLDOWN_P3_SEC
        : phase === 2
          ? INK_SEA_IDLE_COOLDOWN_P2_SEC
          : INK_SEA_IDLE_COOLDOWN_P1_SEC;
    boss.telegraphRadius = 0;
    rt.attackKind = 'none';
    rt.attackTelegraphTotal = 0;
    rt.attackTelegraphProgress = 0;
    if (this.inkCrossWave2Timer <= 0) {
      rt.aimLines.length = 0;
    }
  }

  private rebuildInkCrossAimLines(
    boss: EnemyEntity,
    phase: number,
    progress: number,
    staggerOffsetRad: number,
  ): void {
    const out = this.bossRuntime.aimLines;
    const count = phase >= 2 ? 6 : 4;
    const safeMinX = this.arena.wallInset + this.inkSeaInset;
    const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset;
    const safeMinY = this.arena.wallInset + this.inkSeaInset;
    const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset;
    const cx = this.arena.width * 0.5;
    const cy = this.arena.height * 0.5;
    const tx = this.inkCrossTargetX;
    const ty = this.inkCrossTargetY;
    const clampedTx =
      safeMinX + 48 <= safeMaxX - 48
        ? clamp(tx, safeMinX + 48, safeMaxX - 48)
        : cx;
    const clampedTy =
      safeMinY + 48 <= safeMaxY - 48
        ? clamp(ty, safeMinY + 48, safeMaxY - 48)
        : cy;

    const toTx = tx - boss.x;
    const toTy = ty - boss.y;
    const toDist = Math.hypot(toTx, toTy);
    const fwdX = toDist > 1e-4 ? toTx / toDist : 0;
    const fwdY = toDist > 1e-4 ? toTy / toDist : 1;
    const perpX = -fwdY;
    const perpY = fwdX;

    for (let i = 0; i < count; i++) {
      let ox: number;
      let oy: number;
      let extraAngle = 0;
      if (i === 0) {
        ox = boss.x + perpX * 44;
        oy = boss.y + perpY * 44;
        extraAngle = count === 4 ? -0.14 : -0.16;
      } else if (i === 1) {
        ox = boss.x - perpX * 44;
        oy = boss.y - perpY * 44;
        extraAngle = count === 4 ? 0.14 : 0.16;
      } else if (count === 4) {
        if (this.inkSeaEdgeToggle === 0) {
          ox = i === 2 ? safeMinX : safeMaxX;
          oy = clampedTy;
        } else {
          ox = clampedTx;
          oy = i === 2 ? safeMinY : safeMaxY;
        }
      } else if (i === 2) {
        ox = safeMinX;
        oy = clampedTy;
      } else if (i === 3) {
        ox = safeMaxX;
        oy = clampedTy;
      } else if (i === 4) {
        ox = clampedTx;
        oy = safeMinY;
      } else {
        ox = clampedTx;
        oy = safeMaxY;
      }

      let dx = tx - ox;
      let dy = ty - oy;
      if (dx * dx + dy * dy <= 1e-4) {
        dx = cx - ox;
        dy = cy - oy;
      }
      const baseAngle = Math.atan2(dy, dx) + extraAngle;
      const a =
        staggerOffsetRad !== 0
          ? baseAngle + (i % 2 === 0 ? staggerOffsetRad : -staggerOffsetRad)
          : baseAngle;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const x2 = ox + cos * INK_CROSS_LINE_LEN;
      const y2 = oy + sin * INK_CROSS_LINE_LEN;

      if (i < out.length) {
        const line = out[i];
        line.x1 = ox;
        line.y1 = oy;
        line.x2 = x2;
        line.y2 = y2;
        line.progress = progress;
      } else {
        out.push({ x1: ox, y1: oy, x2, y2, progress });
      }
    }
    out.length = count;
  }

  private fireInkCrossWave(
    boss: EnemyEntity,
    phase: number,
    staggerOffsetRad: number,
  ): void {
    const count = phase >= 2 ? 6 : 4;
    const baseSpeed =
      phase >= 3
        ? INK_CROSS_SPEED_P3
        : phase === 2
          ? INK_CROSS_SPEED_P2
          : INK_CROSS_SPEED_P1;
    const dmg =
      phase >= 3
        ? INK_CROSS_DMG_P3
        : phase === 2
          ? INK_CROSS_DMG_P2
          : INK_CROSS_DMG_P1;

    const safeMinX = this.arena.wallInset + this.inkSeaInset;
    const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset;
    const safeMinY = this.arena.wallInset + this.inkSeaInset;
    const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset;
    const wallMinX = this.arena.wallInset + 4;
    const wallMaxX = this.arena.width - this.arena.wallInset - 4;
    const wallMinY = this.arena.wallInset + 4;
    const wallMaxY = this.arena.height - this.arena.wallInset - 4;
    const cx = this.arena.width * 0.5;
    const cy = this.arena.height * 0.5;
    const tx = this.inkCrossTargetX;
    const ty = this.inkCrossTargetY;
    const clampedTx =
      safeMinX + 48 <= safeMaxX - 48
        ? clamp(tx, safeMinX + 48, safeMaxX - 48)
        : cx;
    const clampedTy =
      safeMinY + 48 <= safeMaxY - 48
        ? clamp(ty, safeMinY + 48, safeMaxY - 48)
        : cy;

    const toTx = tx - boss.x;
    const toTy = ty - boss.y;
    const toDist = Math.hypot(toTx, toTy);
    const fwdX = toDist > 1e-4 ? toTx / toDist : 0;
    const fwdY = toDist > 1e-4 ? toTy / toDist : 1;
    const perpX = -fwdY;
    const perpY = fwdX;

    for (let i = 0; i < count; i++) {
      let ox: number;
      let oy: number;
      let extraAngle = 0;
      if (i === 0) {
        ox = boss.x + perpX * 44;
        oy = boss.y + perpY * 44;
        extraAngle = count === 4 ? -0.14 : -0.16;
      } else if (i === 1) {
        ox = boss.x - perpX * 44;
        oy = boss.y - perpY * 44;
        extraAngle = count === 4 ? 0.14 : 0.16;
      } else if (count === 4) {
        if (this.inkSeaEdgeToggle === 0) {
          ox = i === 2 ? safeMinX : safeMaxX;
          oy = clampedTy;
        } else {
          ox = clampedTx;
          oy = i === 2 ? safeMinY : safeMaxY;
        }
      } else if (i === 2) {
        ox = safeMinX;
        oy = clampedTy;
      } else if (i === 3) {
        ox = safeMaxX;
        oy = clampedTy;
      } else if (i === 4) {
        ox = clampedTx;
        oy = safeMinY;
      } else {
        ox = clampedTx;
        oy = safeMaxY;
      }

      let dx = tx - ox;
      let dy = ty - oy;
      if (dx * dx + dy * dy <= 1e-4) {
        dx = cx - ox;
        dy = cy - oy;
      }
      const baseAngle = Math.atan2(dy, dx) + extraAngle;
      const a =
        staggerOffsetRad !== 0
          ? baseAngle + (i % 2 === 0 ? staggerOffsetRad : -staggerOffsetRad)
          : baseAngle;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      for (let s = 0; s < INK_CROSS_STREAK_COUNT; s++) {
        const spd = baseSpeed + s * INK_CROSS_SPEED_STEP;
        const bx = clamp(ox + cos * (14 + s * 12), wallMinX, wallMaxX);
        const by = clamp(oy + sin * (14 + s * 12), wallMinY, wallMaxY);
        this.bossStepCallbacks.spawnEnemyBullet(
          bx,
          by,
          cos * spd,
          sin * spd,
          8,
          dmg,
          2.9,
        );
      }
    }
  }

  private spawnInkTideSurgeZones(
    boss: EnemyEntity,
    phase: number,
    telegraphSec: number,
  ): void {
    const p = this.player;
    const safeMinX = this.arena.wallInset + this.inkSeaInset;
    const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset;
    const safeMinY = this.arena.wallInset + this.inkSeaInset;
    const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset;
    const margin = 56;
    const minX =
      safeMinX + margin <= safeMaxX - margin
        ? safeMinX + margin
        : this.arena.width * 0.5;
    const maxX =
      safeMinX + margin <= safeMaxX - margin
        ? safeMaxX - margin
        : this.arena.width * 0.5;
    const minY =
      safeMinY + margin <= safeMaxY - margin
        ? safeMinY + margin
        : this.arena.height * 0.5;
    const maxY =
      safeMinY + margin <= safeMaxY - margin
        ? safeMaxY - margin
        : this.arena.height * 0.5;

    const radius = INK_SEA_LORD_TIDE_ZONE_RADIUS;
    const count = phase >= 3 ? 5 : phase === 2 ? 4 : 3;

    while (this.inkSeaZonePool.length < count) {
      this.inkSeaZonePool.push({
        x: 0,
        y: 0,
        radius,
        progress: 0,
        active: false,
      });
    }

    const writeZone = (idx: number, x: number, y: number): void => {
      const z = this.inkSeaZonePool[idx];
      z.x = clamp(x, minX, maxX);
      z.y = clamp(y, minY, maxY);
      z.radius = radius;
      z.progress = 0;
      z.active = false;
      this.inkSeaZones[idx] = z;
      this.inkSeaZoneTimers[idx] = telegraphSec;
      this.inkSeaZoneTotals[idx] = telegraphSec;
    };

    // Zone 0 anchors near player inside safe zone to demand movement or dash timing
    writeZone(0, p.x, p.y);

    const pSpd = Math.hypot(p.vx, p.vy);
    const refAngle =
      pSpd > 10
        ? Math.atan2(p.vy, p.vx)
        : Math.atan2(p.y - boss.y, p.x - boss.x);

    if (phase >= 3) {
      // Phase 3: 5 encircling surge zones (center + 4 diagonal-staggered surround leaving clean dash lanes)
      const baseA = refAngle + Math.PI * 0.25;
      for (let k = 0; k < 4; k++) {
        const a = baseA + k * (Math.PI * 0.5);
        writeZone(
          k + 1,
          p.x + Math.cos(a) * INK_SURGE_P3_RING_DIST,
          p.y + Math.sin(a) * INK_SURGE_P3_RING_DIST,
        );
      }
    } else if (phase === 2) {
      // Phase 2: 4 staggered surge zones (center + 3 equilateral triangle nodes)
      const baseA = refAngle + 0.35;
      for (let k = 0; k < 3; k++) {
        const a = baseA + k * (TWO_PI / 3);
        writeZone(
          k + 1,
          p.x + Math.cos(a) * INK_SURGE_P2_TRI_DIST,
          p.y + Math.sin(a) * INK_SURGE_P2_TRI_DIST,
        );
      }
    } else {
      // Phase 1: 3 surge zones (center + 2 symmetric flanking corridors)
      writeZone(
        1,
        p.x + Math.cos(refAngle + 1.12) * INK_SURGE_P1_FLANK_DIST,
        p.y + Math.sin(refAngle + 1.12) * INK_SURGE_P1_FLANK_DIST,
      );
      writeZone(
        2,
        p.x + Math.cos(refAngle - 1.12) * INK_SURGE_P1_FLANK_DIST,
        p.y + Math.sin(refAngle - 1.12) * INK_SURGE_P1_FLANK_DIST,
      );
    }

    this.inkSeaZones.length = count;
    this.inkSeaZoneTimers.length = count;
    this.inkSeaZoneTotals.length = count;
  }

  private fireInkVortexWave(
    boss: EnemyEntity,
    baseAngle: number,
    isPhase3: boolean,
  ): void {
    const spawnR = boss.radius + 10;
    const baseSpeed = isPhase3 ? INK_VORTEX_SPEED_P3 : INK_VORTEX_SPEED_P2;
    const dmg = isPhase3 ? INK_VORTEX_DMG_P3 : INK_VORTEX_DMG_P2;
    for (let k = 0; k < INK_VORTEX_BULLET_COUNT; k++) {
      const a = baseAngle + (k / INK_VORTEX_BULLET_COUNT) * TWO_PI;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // Alternating inner/outer helix speed creates a readable double-spiral barrage
      const speed = k % 2 === 1 ? baseSpeed * 1.14 : baseSpeed;
      this.bossStepCallbacks.spawnEnemyBullet(
        boss.x + cos * spawnR,
        boss.y + sin * spawnR,
        cos * speed,
        sin * speed,
        8,
        dmg,
        3.4,
      );
    }
  }

  private fireInkSealCollapseOrbs(): void {
    const cx = this.arena.width * 0.5;
    const cy = this.arena.height * 0.5;
    const safeMinX = this.arena.wallInset + this.inkSeaInset;
    const safeMaxX = this.arena.width - this.arena.wallInset - this.inkSeaInset;
    const safeMinY = this.arena.wallInset + this.inkSeaInset;
    const safeMaxY = this.arena.height - this.arena.wallInset - this.inkSeaInset;
    const wallMinX = this.arena.wallInset + 4;
    const wallMaxX = Math.max(wallMinX, this.arena.width - this.arena.wallInset - 4);
    const wallMinY = this.arena.wallInset + 4;
    const wallMaxY = Math.max(wallMinY, this.arena.height - this.arena.wallInset - 4);
    const xL = clamp(
      safeMinX + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX < cx
        ? safeMinX + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX
        : cx - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX,
      wallMinX,
      wallMaxX,
    );
    const xR = clamp(
      safeMaxX - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX > cx
        ? safeMaxX - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX
        : cx + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX,
      wallMinX,
      wallMaxX,
    );
    const yT = clamp(
      safeMinY + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX < cy
        ? safeMinY + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX
        : cy - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX,
      wallMinY,
      wallMaxY,
    );
    const yB = clamp(
      safeMaxY - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX > cy
        ? safeMaxY - INK_SEAL_COLLAPSE_CORNER_OFFSET_PX
        : cy + INK_SEAL_COLLAPSE_CORNER_OFFSET_PX,
      wallMinY,
      wallMaxY,
    );

    for (let k = 0; k < 4; k++) {
      const ox = (k & 1) === 0 ? xL : xR;
      const oy = k < 2 ? yT : yB;
      const dx = cx - ox;
      const dy = cy - oy;
      const len = Math.hypot(dx, dy);
      const nx = len > 1e-4 ? dx / len : 1;
      const ny = len > 1e-4 ? dy / len : 0;
      this.bossStepCallbacks.spawnEnemyBullet(
        ox,
        oy,
        nx * INK_SEAL_COLLAPSE_ORB_SPEED,
        ny * INK_SEAL_COLLAPSE_ORB_SPEED,
        INK_SEAL_COLLAPSE_ORB_RADIUS,
        INK_SEAL_COLLAPSE_ORB_DAMAGE,
        INK_SEAL_COLLAPSE_ORB_LIFETIME_SEC,
      );
    }
  }

  private hasAliveInkSeaLord(): boolean {
    const bossId = this.bossRuntime.enemyId;
    if (bossId < 0) return false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.id === bossId && e.isBoss && e.kind === INK_SEA_LORD_ID && e.hp > 0) {
        return true;
      }
    }
    return false;
  }

  private updateNightTimer(dt: number): void {
    if (this.bossKillClearTimer > 0) {
      this.bossKillClearTimer = tickDownTimer(this.bossKillClearTimer, dt);
      if (this.bossKillClearTimer === 0) {
        // Ensure zero Boss drops are ever lost on early victory transition
        this.collectAllRemainingDrops();
        this.completeNight();
        return;
      }
    }

    this.nightTimeRemaining = tickDownTimer(this.nightTimeRemaining, dt);
    if (this.nightTimeRemaining > 0) return;
    // Preserve full 1.5s Ink Sea Lord loot-vacuum & receding-tide climax on overtime clutch kills
    if (this.night >= MAX_NIGHTS && this.bossKillClearTimer > 0) return;

    // Night 20 mandatory final-boss kill ([BAL-03]): never grant a free timeout victory
    // while Ink Sea Lord is still alive. Enter sudden-death ink-sea collapse overtime instead.
    if (
      this.night >= MAX_NIGHTS &&
      this.bossKillClearTimer <= 0 &&
      this.hasAliveInkSeaLord()
    ) {
      this.inkSeaOvertimeSec += dt;
      const collapseInset =
        Math.min(this.arena.width, this.arena.height) * 0.5 -
        this.arena.wallInset +
        40;
      if (this.inkSeaTargetInset < collapseInset) {
        this.inkSeaTargetInset = collapseInset;
      }
      return;
    }

    if (this.bossKillClearTimer > 0) {
      this.bossKillClearTimer = 0;
      this.collectAllRemainingDrops();
    }
    this.completeNight();
  }
}
