/**
 * 《墨烛牌局》(Inkwick) 局外成长模拟层核心类型契约
 *
 * 纯 TypeScript 确定性模拟层：严禁依赖 Phaser、DOM、Window 或 Math.random()。
 * 持久化通过可注入 `StorageLike` 接口解耦，便于纯 Node / Vitest 与浏览器共用。
 */

import type { StarterDeckId } from '../../data/decks';
import type { WalkerId, WeaponId } from '../contracts';

export type { StarterDeckId };

export const CURRENT_META_SCHEMA_VERSION = 1;
export const META_SAVE_KEY = 'inkwick_meta_save_v1';
export const META_BACKUP_KEY = 'inkwick_meta_save_corrupted_backup';

export const MIN_LAMP_TIER = 1;
export const MAX_LAMP_TIER = 10;

export type LampTierLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** 抽象持久化存储接口（兼容浏览器 localStorage 与纯 Node 内存存储） */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 画质档位（高：全量特效 / 中：精简次级粒子 / 低：低配稳帧模式） */
export type GraphicsQuality = 'high' | 'medium' | 'low';

/** 玩家偏好设置（对齐 ART_UI_DIRECTION.md 视觉、性能画质与无障碍防晕动开关） */
export interface MetaSettings {
  readonly masterVolume: number;
  readonly sfxVolume: number;
  readonly bgmEnabled: boolean;
  readonly graphicsQuality: GraphicsQuality;
  readonly reduceScreenMotion: boolean;
  readonly screenShakeScale: number;
  readonly showDamageNumbers: boolean;
}

/** 跨局累计生涯统计 */
export interface LifetimeStats {
  readonly totalRuns: number;
  readonly totalVictories: number;
  readonly totalNightsCleared: number;
  readonly totalKills: number;
  /** 跨局累计冻结敌人总数（用于解锁寒江客 ach_freeze_100_enemies） */
  readonly totalFrozenEnemies: number;
  readonly totalCardsCast: number;
  readonly totalFusionsTriggered: number;
  readonly totalCardsBurned: number;
  readonly highestSingleScore: number;
  readonly highestNightReached: number;
}

/** 每日挑战双轨成绩记录（锁定首局正式分 + 追踪重玩最高分） */
export interface DailyRecord {
  readonly dateKey: string;
  readonly firstRunScore: number;
  readonly bestScore: number;
  readonly attempts: number;
  readonly cleared: boolean;
  readonly firstCompletedAt: string;
  readonly lastPlayedAt: string;
}

/** 局外持久化存档完整结构 (v1) */
export interface MetaSaveData {
  readonly schemaVersion: number;
  readonly updatedAt: string;
  readonly unlockedWalkers: readonly WalkerId[];
  readonly unlockedWeapons: readonly WeaponId[];
  readonly unlockedWicks: readonly string[];
  readonly unlockedDecks: readonly StarterDeckId[];
  readonly unlockedAchievements: readonly string[];
  /** 每名行者已通关的最高灯阶（0 表示未通灯阶 1；通关 k 后解锁 min(10, k+1)） */
  readonly maxClearedTierByWalker: Readonly<Record<WalkerId, number>>;
  readonly lifetimeStats: LifetimeStats;
  readonly dailyRecords: Readonly<Record<string, DailyRecord>>;
  readonly settings: MetaSettings;
}

/** 单一灯阶新增条目定义 */
export interface LampTierConfig {
  readonly tier: LampTierLevel;
  readonly name: string;
  readonly shortEffect: string;
  readonly description: string;
  readonly delta: {
    readonly eliteSpawnRateDelta?: number;
    readonly shopPriceMultDelta?: number;
    readonly playerMaxHpMult?: number;
    readonly enemyMoveSpeedMult?: number;
    readonly enemyProjectileSpeedMult?: number;
    readonly handLimitDelta?: number;
    readonly dualAffixEliteRate?: number;
    /** 双词缀精英起效夜数（BALANCE.md §20.5：灯阶 7 起为第 5 夜） */
    readonly dualAffixEliteMinNight?: number;
    readonly bossHpMult?: number;
    /** 灯阶 Boss 伤害倍率（BALANCE.md §20.5：灯阶 7 为 1.20，灯阶 10 累计 1.35） */
    readonly bossDamageMult?: number;
    readonly bossAttackRateMult?: number;
    readonly incineratePriceMult?: number;
    readonly minDeckSize?: number;
    readonly drawIntervalBonusSec?: number;
    readonly enemyHpNightGrowthFactor?: number;
    readonly startingWetInkCards?: number;
    readonly bossPhase3SpeedMult?: number;
  };
}

/** 截至指定灯阶（1..tier）逐阶累加后的完整生效修正表 */
export interface CumulativeLampTierModifiers {
  readonly tier: LampTierLevel;
  readonly eliteSpawnRateDelta: number;
  readonly shopPriceMult: number;
  readonly playerMaxHpMult: number;
  readonly enemyMoveSpeedMult: number;
  readonly enemyProjectileSpeedMult: number;
  readonly handLimitDelta: number;
  readonly dualAffixEliteRate: number;
  readonly dualAffixEliteMinNight: number;
  readonly bossHpMult: number;
  readonly bossDamageMult: number;
  readonly bossAttackRateMult: number;
  readonly incineratePriceMult: number;
  readonly minDeckSize: number;
  readonly drawIntervalBonusSec: number;
  readonly enemyHpNightGrowthFactor: number;
  readonly startingWetInkCards: number;
  readonly bossPhase3SpeedMult: number;
}

/** 单局结算汇报输入（用于成就判定、生涯累计与灯阶推进） */
export interface RunSummaryInput {
  readonly walkerId: WalkerId;
  readonly lampTier: number;
  readonly victory: boolean;
  readonly nightReached: number;
  readonly nightsCleared: number;
  readonly bossDefeatedNights?: readonly number[];
  readonly kills: number;
  readonly frozenEnemies: number;
  readonly cardsCast: number;
  readonly emberPrimaryCasts: number;
  readonly fusionsTriggered: number;
  readonly maxThunderChain: number;
  readonly cardsBurned: number;
  readonly maxFrostHeldOnCast: number;
  /** 本局顺子与同元素顺子累计施放次数 */
  readonly straightCasts: number;
  readonly critsTriggered: number;
  /** 单夜获胜时装备的不同门派数量峰值 */
  readonly maxDistinctSectsOnNightWin: number;
  readonly highestSingleScore: number;
  readonly finalInkDrops?: number;
  readonly remainingHpPct?: number;
  /** 是否为每日挑战局（每日挑战通关不推进该行者标准模式 maxClearedTierByWalker） */
  readonly isDailyChallenge?: boolean;
  /** 每日挑战 UTC 日期键 YYYY-MM-DD */
  readonly dailyDateKey?: string;
}

export interface AchievementUnlockReward {
  readonly walkers?: readonly WalkerId[];
  readonly weapons?: readonly WeaponId[];
  readonly wicks?: readonly string[];
  readonly decks?: readonly StarterDeckId[];
}

export type AchievementCategory = 'milestone' | 'walker' | 'wick' | 'mastery';

export interface AchievementDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly reward: AchievementUnlockReward;
  readonly check: (run: RunSummaryInput, nextLifetime: LifetimeStats) => boolean;
}

export interface UnlockedPools {
  readonly walkers: ReadonlySet<WalkerId>;
  readonly weapons: ReadonlySet<WeaponId>;
  readonly wicks: ReadonlySet<string>;
  readonly decks: ReadonlySet<StarterDeckId>;
}

export type DailyAnomalyId =
  | 'anomaly_rush_ink'
  | 'anomaly_glaze_fair'
  | 'anomaly_twin_resonance'
  | 'anomaly_miser_night'
  | 'anomaly_elite_parade'
  | 'anomaly_crimson_moon';

export interface DailyAnomalyDefinition {
  readonly id: DailyAnomalyId;
  readonly name: string;
  readonly shortEffect: string;
  readonly description: string;
  readonly modifiers: Readonly<Record<string, number | boolean>>;
}

export interface DailyChallengeConfig {
  /** UTC 日期键 YYYY-MM-DD */
  readonly dateKey: string;
  readonly isWeekend: boolean;
  /** 当日指定行者（6 选 1，无视玩家是否已解锁） */
  readonly walkerId: WalkerId;
  /** 当日指定灯阶（工作日 2–3，周末 4–5） */
  readonly lampTier: LampTierLevel;
  /** 当日起始赐福灯芯 ID（非临时） */
  readonly blessingWickId: string;
  readonly blessingWickTemporary: false;
  /** 当日异象词条 */
  readonly anomaly: DailyAnomalyDefinition;
  /** 独立确定性对局种子（供 CombatSim / CardEngine / Shop 复用） */
  readonly runSeed: number;
}

export interface DailyScoreInput {
  readonly victory: boolean;
  readonly nightsCleared: number;
  readonly lampTier: number;
  readonly kills: number;
  readonly highestSingleScore: number;
  readonly finalInkDrops: number;
  readonly remainingHpPct: number;
}
