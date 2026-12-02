import type { WalkerId, WeaponId } from '../contracts';
import {
  ALL_STARTER_DECK_IDS,
  INITIAL_UNLOCKED_DECKS,
  type StarterDeckId,
} from '../../data/decks';
import { WALKERS } from '../../data/walkers';
import { DUAL_SECT_WICKS, WICKS } from '../../data/wicks';

export { ALL_STARTER_DECK_IDS, INITIAL_UNLOCKED_DECKS };
import { clampLampTier } from './lampTiers';
import type {
  AchievementDefinition,
  LifetimeStats,
  MetaSaveData,
  RunSummaryInput,
  UnlockedPools,
} from './types';

export const ALL_WALKER_IDS: readonly WalkerId[] = WALKERS.map((w) => w.id);

export const ALL_WEAPON_IDS: readonly WeaponId[] = [
  'brush_edge',
  'talisman_dart',
  'lantern_flame',
  'ink_bolt',
  'bronze_bell',
  'paper_umbrella',
  'abacus_bead',
  'incense_burner',
] as const;

export const ALL_WICK_IDS: readonly string[] = WICKS.map((w) => w.id);

/** 初始解锁行者（1 名：提灯人） */
export const INITIAL_UNLOCKED_WALKERS: readonly WalkerId[] = ['lantern_bearer'] as const;

/** 初始解锁基础武器（6 把；算盘珠与香炉由早期里程碑成就解锁） */
export const INITIAL_UNLOCKED_WEAPONS: readonly WeaponId[] = [
  'brush_edge',
  'talisman_dart',
  'lantern_flame',
  'ink_bolt',
  'bronze_bell',
  'paper_umbrella',
] as const;

/** 需通过「首次元素融合」解锁的后 3 个专属并蒂灯芯 */
export const FUSION_UNLOCKABLE_DUAL_WICKS: readonly string[] = DUAL_SECT_WICKS.slice(3).map(
  (w) => w.id,
);

/** 需通过专属成就解锁的 5 个传说灯芯 */
export const LEGENDARY_UNLOCKABLE_WICKS: readonly string[] = WICKS.filter(
  (w) => w.unlockCondition !== undefined,
).map((w) => w.id);

const LOCKED_AT_START_WICK_SET = new Set<string>([
  ...FUSION_UNLOCKABLE_DUAL_WICKS,
  ...LEGENDARY_UNLOCKABLE_WICKS,
]);

/** 初始解锁灯芯（32 通用 + 3 阵图师专属 = 35 个；专属灯芯由 exclusiveWalkerIds 天然隔离，既有 6 行者不可见） */
export const INITIAL_UNLOCKED_WICKS: readonly string[] = WICKS.filter(
  (w) => !LOCKED_AT_START_WICK_SET.has(w.id),
).map((w) => w.id);

/**
 * 15 项核心局外成就（严格对齐 walkers.ts / wicks.ts / BALANCE.md §7.2，补齐 N7/N14/N20 三段 Boss 行者线）。
 */
export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  {
    id: 'ach_first_fusion',
    name: '二气相合',
    description: '首次施放出任意双元素融合法术。',
    category: 'milestone',
    reward: {
      weapons: ['abacus_bead'],
      wicks: FUSION_UNLOCKABLE_DUAL_WICKS,
    },
    check: (run, lifetime) => run.fusionsTriggered >= 1 || lifetime.totalFusionsTriggered >= 1,
  },
  {
    id: 'ach_survive_night_5',
    name: '五更不灭',
    description: '单局存活并通过第 5 夜。',
    category: 'milestone',
    reward: {
      weapons: ['incense_burner'],
      decks: ['wax_sealed_32'],
    },
    check: (run) => run.nightsCleared >= 5 || run.victory,
  },
  {
    id: 'ach_cast_15_ember_hands',
    name: '赤卷焚心',
    description: '单局累计施放 15 次主元素为烬的牌型。',
    category: 'walker',
    reward: {
      walkers: ['book_burner'],
    },
    check: (run) => run.emberPrimaryCasts >= 15,
  },
  {
    id: 'ach_freeze_100_enemies',
    name: '寒江锁潮',
    description: '累计冻结 100 名敌人（跨局累计）。',
    category: 'walker',
    reward: {
      walkers: ['frost_wanderer'],
    },
    check: (_run, lifetime) => lifetime.totalFrozenEnemies >= 100,
  },
  {
    id: 'ach_thunder_chain_6',
    name: '裂铃惊霄',
    description: '单次雷法术触发至少 6 次连锁弹跳。',
    category: 'walker',
    reward: {
      walkers: ['thunder_disciple'],
    },
    check: (run) => run.maxThunderChain >= 6,
  },
  {
    id: 'ach_defeat_night_7_boss',
    name: '墨判伏诛',
    description: '以任意行者击败第 7 夜 Boss「纸面判官」。',
    category: 'walker',
    reward: {
      walkers: ['faceless_actor'],
    },
    check: (run) =>
      Boolean(run.bossDefeatedNights?.includes(7)) || run.nightsCleared >= 7 || run.victory,
  },
  {
    id: 'ach_defeat_night_14_boss',
    name: '千灯熄尽',
    description: '以任意行者击败第 14 夜 Boss「千灯阁」。',
    category: 'walker',
    reward: {
      walkers: ['formation_master'],
    },
    check: (run) =>
      Boolean(run.bossDefeatedNights?.includes(14)) || run.nightsCleared >= 14 || run.victory,
  },
  {
    id: 'ach_burn_12_cards',
    name: '万卷成灰',
    description: '单局内累计燃尽至少 12 张符牌。',
    category: 'wick',
    reward: {
      wicks: ['wick_crimson_lotus'],
    },
    check: (run) => run.cardsBurned >= 12,
  },
  {
    id: 'ach_hold_4_frost',
    name: '袖藏寒霜',
    description: '单次施放时手中同时保留至少 4 张霜牌。',
    category: 'wick',
    reward: {
      wicks: ['wick_eternal_rime'],
    },
    check: (run) => run.maxFrostHeldOnCast >= 4,
  },
  {
    id: 'ach_cast_8_straights',
    name: '行云八连',
    description: '单局内累计施放 8 次顺子或同元素顺子。',
    category: 'wick',
    reward: {
      wicks: ['wick_heaven_drum'],
    },
    check: (run) => run.straightCasts >= 8,
  },
  {
    id: 'ach_crit_80_run',
    name: '影刃百绝',
    description: '单局累计触发 80 次暴击。',
    category: 'wick',
    reward: {
      wicks: ['wick_faceless_wick'],
    },
    check: (run) => run.critsTriggered >= 80,
  },
  {
    id: 'ach_4_sects_win_night',
    name: '百家同辉',
    description: '同时装备至少 4 个不同门派的灯芯赢得一夜。',
    category: 'wick',
    reward: {
      wicks: ['wick_hundred_schools'],
    },
    check: (run) => run.maxDistinctSectsOnNightWin >= 4,
  },
  {
    id: 'ach_clear_night_20',
    name: '长夜破晓',
    description: '以任意行者活过第 20 夜通关。',
    category: 'walker',
    reward: {
      walkers: ['gambler'],
    },
    check: (run) => run.victory && run.nightsCleared >= 20,
  },
  {
    id: 'ach_score_100k',
    name: '一局十万墨',
    description: '单次施放法术计分达到 100,000 分。',
    category: 'mastery',
    reward: {},
    check: (run, lifetime) =>
      run.highestSingleScore >= 100_000 || lifetime.highestSingleScore >= 100_000,
  },
  {
    id: 'ach_clear_tier_10',
    name: '墨海登极',
    description: '以任意行者通关灯阶 10「墨海永夜」。',
    category: 'mastery',
    reward: {},
    check: (run) => run.victory && clampLampTier(run.lampTier) >= 10,
  },
];

export const ACHIEVEMENTS_BY_ID: Readonly<Record<string, AchievementDefinition>> =
  Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));

export interface RecordRunResultOutput {
  readonly save: MetaSaveData;
  readonly newlyUnlockedAchievements: readonly string[];
  readonly newlyUnlockedWalkers: readonly WalkerId[];
  readonly newlyUnlockedWeapons: readonly WeaponId[];
  readonly newlyUnlockedWicks: readonly string[];
  readonly newlyUnlockedDecks: readonly StarterDeckId[];
  /** 若本局通关刷新了该行者的最高通关灯阶，返回新灯阶；否则为 null */
  readonly newMaxClearedTier: number | null;
}

function nonNegativeInt(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/**
 * 纯函数记录一次单局结算：
 * 1. 累加跨局 `lifetimeStats`（含跨局累计冻结数）；
 * 2. 判定所有尚未解锁的成就并发放行者 / 武器 / 灯芯解锁奖励；
 * 3. 若本局胜利，自动推进对应行者的 `maxClearedTierByWalker` 解锁下一灯阶。
 */
export function recordRunResult(
  save: MetaSaveData,
  run: RunSummaryInput,
  nowIso = '2026-01-01T00:00:00.000Z',
): RecordRunResultOutput {
  const prevStats = save.lifetimeStats;
  const nextLifetime: LifetimeStats = {
    totalRuns: prevStats.totalRuns + 1,
    totalVictories: prevStats.totalVictories + (run.victory ? 1 : 0),
    totalNightsCleared: prevStats.totalNightsCleared + nonNegativeInt(run.nightsCleared),
    totalKills: prevStats.totalKills + nonNegativeInt(run.kills),
    totalFrozenEnemies: prevStats.totalFrozenEnemies + nonNegativeInt(run.frozenEnemies),
    totalCardsCast: prevStats.totalCardsCast + nonNegativeInt(run.cardsCast),
    totalFusionsTriggered:
      prevStats.totalFusionsTriggered + nonNegativeInt(run.fusionsTriggered),
    totalCardsBurned: prevStats.totalCardsBurned + nonNegativeInt(run.cardsBurned),
    highestSingleScore: Math.max(
      prevStats.highestSingleScore,
      nonNegativeInt(run.highestSingleScore),
    ),
    highestNightReached: Math.max(
      prevStats.highestNightReached,
      nonNegativeInt(run.nightReached),
    ),
  };

  const achievementSet = new Set<string>(save.unlockedAchievements);
  const walkerSet = new Set<WalkerId>(save.unlockedWalkers);
  const weaponSet = new Set<WeaponId>(save.unlockedWeapons);
  const wickSet = new Set<string>(save.unlockedWicks);
  const deckSet = new Set<StarterDeckId>(save.unlockedDecks ?? INITIAL_UNLOCKED_DECKS);

  const newlyUnlockedAchievements: string[] = [];
  const newlyUnlockedWalkers: WalkerId[] = [];
  const newlyUnlockedWeapons: WeaponId[] = [];
  const newlyUnlockedWicks: string[] = [];
  const newlyUnlockedDecks: StarterDeckId[] = [];

  for (let i = 0; i < ACHIEVEMENTS.length; i++) {
    const ach = ACHIEVEMENTS[i]!;
    if (achievementSet.has(ach.id)) {
      continue;
    }
    if (!ach.check(run, nextLifetime)) {
      continue;
    }

    achievementSet.add(ach.id);
    newlyUnlockedAchievements.push(ach.id);

    if (ach.reward.walkers) {
      for (const w of ach.reward.walkers) {
        if (!walkerSet.has(w)) {
          walkerSet.add(w);
          newlyUnlockedWalkers.push(w);
        }
      }
    }
    if (ach.reward.weapons) {
      for (const wp of ach.reward.weapons) {
        if (!weaponSet.has(wp)) {
          weaponSet.add(wp);
          newlyUnlockedWeapons.push(wp);
        }
      }
    }
    if (ach.reward.wicks) {
      for (const wk of ach.reward.wicks) {
        if (!wickSet.has(wk)) {
          wickSet.add(wk);
          newlyUnlockedWicks.push(wk);
        }
      }
    }
    if (ach.reward.decks) {
      for (const dk of ach.reward.decks) {
        if (!deckSet.has(dk)) {
          deckSet.add(dk);
          newlyUnlockedDecks.push(dk);
        }
      }
    }
  }

  const prevClearedTier = save.maxClearedTierByWalker[run.walkerId] ?? 0;
  const runTier = clampLampTier(run.lampTier);
  let newMaxClearedTier: number | null = null;
  let nextClearedMap = save.maxClearedTierByWalker;

  // 每日挑战通关不推进标准模式的行者灯阶进度（防止周末每日挑战跳过灯阶 1–4）
  if (run.victory && !run.isDailyChallenge && runTier > prevClearedTier) {
    newMaxClearedTier = runTier;
    nextClearedMap = {
      ...save.maxClearedTierByWalker,
      [run.walkerId]: runTier,
    };
  }

  const nextSave: MetaSaveData = {
    ...save,
    updatedAt: nowIso,
    unlockedWalkers: Array.from(walkerSet),
    unlockedWeapons: Array.from(weaponSet),
    unlockedWicks: Array.from(wickSet),
    unlockedDecks: Array.from(deckSet),
    unlockedAchievements: Array.from(achievementSet),
    maxClearedTierByWalker: nextClearedMap,
    lifetimeStats: nextLifetime,
  };

  return {
    save: nextSave,
    newlyUnlockedAchievements,
    newlyUnlockedWalkers,
    newlyUnlockedWeapons,
    newlyUnlockedWicks,
    newlyUnlockedDecks,
    newMaxClearedTier,
  };
}

/**
 * 获取当前可用解锁池（供选人、夜市货架与无头平衡模拟器调用）。
 * 传入 `{ unlockAllOverride: true }` 时返回全量 6 行者 / 8 武器 / 40 灯芯 / 全部起始牌组。
 */
export function getUnlockedPools(
  save: MetaSaveData,
  options?: { readonly unlockAllOverride?: boolean },
): UnlockedPools {
  if (options?.unlockAllOverride) {
    return {
      walkers: new Set<WalkerId>(ALL_WALKER_IDS),
      weapons: new Set<WeaponId>(ALL_WEAPON_IDS),
      wicks: new Set<string>(ALL_WICK_IDS),
      decks: new Set<StarterDeckId>(ALL_STARTER_DECK_IDS),
    };
  }

  return {
    walkers: new Set<WalkerId>(save.unlockedWalkers),
    weapons: new Set<WeaponId>(save.unlockedWeapons),
    wicks: new Set<string>(save.unlockedWicks),
    decks: new Set<StarterDeckId>(save.unlockedDecks ?? INITIAL_UNLOCKED_DECKS),
  };
}
