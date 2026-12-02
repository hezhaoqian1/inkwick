import {
  applySealToCard,
  createStarterDeck,
  DEFAULT_DRAW_INTERVAL,
  NIGHT1_TUTORIAL_OPENING_CARD_IDS,
} from '../cards';
import type { HandBaseStats } from '../cards';
import type { Card, HandType, WalkerId, WeaponId, WickState } from '../contracts';
import { hashSeed, SeededRng } from '../core/rng';
import { createInitialShopPlayer } from '../shop';
import type { ShopConfig, ShopPlayerSnapshot, ShopWickPoolMode } from '../shop';
import {
  DEFAULT_STARTER_DECK_ID,
  isValidStarterDeckId,
  type StarterDeckId,
} from '../../data/decks';
import { HAND_BASE_STATS } from '../../data/hands';
import {
  applyStatModifiers,
  BASE_PLAYER_STATS,
  WALKERS_BY_ID,
  type StatModifierSet,
} from '../../data/walkers';
import { WICKS_BY_ID } from '../../data/wicks';
import { getUnlockedPools, recordRunResult } from './achievements';
import { computeDailyScore, generateDailyChallenge, recordDailyAttempt } from './dailyChallenge';
import {
  clampLampTier,
  createWetInkJunkCards,
  getCumulativeLampTierModifiers,
} from './lampTiers';
import { saveMetaSave } from './saveStore';
import type {
  CumulativeLampTierModifiers,
  DailyChallengeConfig,
  DailyRecord,
  LampTierLevel,
  MetaSaveData,
  RunSummaryInput,
  StorageLike,
  UnlockedPools,
} from './types';

export interface RunSessionInitInput {
  readonly walkerId?: WalkerId;
  /** 可选起始牌组 ID（默认 `'standard_40'`；每日挑战固定 `'standard_40'`，未解锁时安全回退 `'standard_40'`） */
  readonly starterDeckId?: StarterDeckId;
  readonly lampTier?: number;
  readonly seed?: string | number;
  readonly isDailyChallenge?: boolean;
  /** 每日挑战 UTC 日期键 YYYY-MM-DD（当 isDailyChallenge === true 时必填） */
  readonly dateKey?: string;
  readonly save: MetaSaveData;
  readonly wickPoolMode?: ShopWickPoolMode;
  /** 供无头平衡模拟器一键全解锁 */
  readonly unlockAllOverride?: boolean;
  /** 可选显式开关第一夜教学起手牌序；未传时对标准 1 阶全新档（totalRuns === 0 且非 unlockAllOverride）自动开启 */
  readonly tutorialOpening?: boolean;
}

export interface RunSessionSetup {
  readonly isDailyChallenge: boolean;
  readonly dailyConfig: DailyChallengeConfig | null;
  readonly walkerId: WalkerId;
  readonly starterDeckId: StarterDeckId;
  readonly lampTier: LampTierLevel;
  readonly lampModifiers: CumulativeLampTierModifiers;
  readonly runSeed: number;
  readonly initialDeck: readonly Card[];
  /** 是否启用第一夜新玩家教学起手牌序（保证可自然凑出对子与顺子各一次，第 2 夜起恢复正常随机） */
  readonly isNight1TutorialDeck: boolean;
  /** 若启用第一夜教学起手牌序，提供钉在抽牌堆顶部的 12 张牌 ID（供 CardEngine / CombatSim 直接透传） */
  readonly night1OpeningCardIds?: readonly string[];
  readonly initialPlayer: ShopPlayerSnapshot;
  readonly shopConfig: ShopConfig;
  /** 来自灯阶与每日异象的外部夜市物价倍率（可叠乘在行者/商灯物价倍率之上） */
  readonly metaShopPriceMult: number;
  /** 本局生效的牌组焚化硬下限（默认 15，灯阶 8 起 18） */
  readonly minDeckSize: number;
  /** 每日异象「赤月焚纸」等规则赋予的全局牌型基础倍率附加（默认 0） */
  readonly allHandBaseMultBonus: number;
  /**
   * 本局生效的十牌型基础属性表（已将 `allHandBaseMultBonus` 叠加至各牌型 `baseMult`）。
   * 调用方传入 `CardEngine` 时直接用 `handStatsTable: setup.handStatsTable` 即可生效（无需再重复传 `allHandBaseMultBonus`）。
   */
  readonly handStatsTable: Readonly<Record<HandType, HandBaseStats>>;
  /** 每日异象「惜墨守财」等规则覆盖的夜末利息上限（标准模式为 undefined，沿用默认 +5） */
  readonly maxInterestOverride?: number;
  /**
   * 含灯阶 9「沉墨滞笔」(`+0.25s`) 后的基准摸牌周期（秒）。
   * 注意：`initialPlayer.stats.drawSpeed` 与 `extraStatModifiers` 已按 `2.2 / (2.2 + bonus)` 折算该减速，
   * 供默认以 `2.2s` 基准周期运行的 `CardEngine`/`CombatSim` 直接生效且买道具不洗白，请勿重复叠加。
   */
  readonly baseDrawIntervalSec: number;
  readonly unlockedPools: UnlockedPools;
}

export interface FinalizeRunResult {
  readonly save: MetaSaveData;
  readonly newlyUnlockedAchievements: readonly string[];
  readonly newlyUnlockedWalkers: readonly WalkerId[];
  readonly newlyUnlockedWicks: readonly string[];
  readonly newlyUnlockedWeapons: readonly WeaponId[];
  readonly newlyUnlockedDecks: readonly StarterDeckId[];
  readonly newMaxClearedTier: number | null;
  readonly dailyScore: number | null;
  readonly dailyRecord: DailyRecord | null;
  readonly isDailyFirstRun: boolean;
  readonly isDailyNewBest: boolean;
  readonly savedToStorage: boolean;
  readonly saveError?: string;
}

/**
 * 纯确定性开局配置编排器：
 * - 统一整合标准/种子开局与每日挑战（自动应用当日行者、灯阶、非临时赐福灯芯与异象修正）；
 * - 生成初始牌组（含灯阶 10 的 2 张异点湿墨废牌与琉璃夜会开局封蜡）；
 * - 生成应用行者 + 灯阶 1–10 + 每日异象累计属性修正后的初始 `ShopPlayerSnapshot`；
 * - 按局外解锁池（或 `unlockAllOverride`）构造夜市 `ShopConfig`。
 */
export function createRunSessionSetup(input: RunSessionInitInput): RunSessionSetup {
  const isDailyChallenge = input.isDailyChallenge === true;
  let dailyConfig: DailyChallengeConfig | null = null;
  let walkerId: WalkerId;
  let lampTier: LampTierLevel;
  let runSeed: number;

  if (isDailyChallenge) {
    if (!input.dateKey) {
      throw new Error('createRunSessionSetup: dateKey is required when isDailyChallenge is true');
    }
    dailyConfig = generateDailyChallenge(input.dateKey);
    walkerId = dailyConfig.walkerId;
    lampTier = dailyConfig.lampTier;
    runSeed = dailyConfig.runSeed;
  } else {
    walkerId = input.walkerId ?? 'lantern_bearer';
    lampTier = clampLampTier(input.lampTier ?? 1);
    runSeed = hashSeed(input.seed ?? 'inkwick_standard_seed');
  }

  const lampModifiers = getCumulativeLampTierModifiers(lampTier);
  const anomalyMods = dailyConfig?.anomaly.modifiers ?? {};
  const unlockedPools = getUnlockedPools(input.save, {
    unlockAllOverride: input.unlockAllOverride,
  });

  // 1. 判定有效起始牌组并构造初始牌组（每日挑战固定 standard_40 保公平，未解锁牌组自动回退 standard_40）
  const requestedDeckId: StarterDeckId = isValidStarterDeckId(input.starterDeckId)
    ? input.starterDeckId
    : DEFAULT_STARTER_DECK_ID;
  const starterDeckId: StarterDeckId =
    !isDailyChallenge && unlockedPools.decks.has(requestedDeckId)
      ? requestedDeckId
      : DEFAULT_STARTER_DECK_ID;

  let deck: Card[] = createStarterDeck(starterDeckId);
  if (lampModifiers.startingWetInkCards > 0) {
    deck = [...deck, ...createWetInkJunkCards(lampModifiers.startingWetInkCards)];
  }
  const startingGlazeCards = Number(anomalyMods.startingGlazeCards ?? 0);
  if (startingGlazeCards > 0) {
    const glazeRng = new SeededRng(`inkwick_daily_glaze:${runSeed}`);
    const candidateIds = glazeRng.shuffle(deck.map((c) => c.id)).slice(0, startingGlazeCards);
    for (const cardId of candidateIds) {
      deck = applySealToCard(deck, cardId, 'glaze').deck;
    }
  }

  // 2. 构造初始玩家快照（基准属性 + 行者修正 + 灯阶 1–10 修正 + 每日异象修正）
  const startingInk = Number(anomalyMods.startingInkBonus ?? 0);
  const basePlayer = createInitialShopPlayer(walkerId, startingInk);
  const walkerDef = WALKERS_BY_ID[walkerId];

  const extraStatModifiers: StatModifierSet[] = [];

  // 灯阶 4 生命 -15%、灯阶 6 手牌上限 -1、灯阶 9 摸牌间隔 +0.25s（按 2.2s 基准折算为 drawSpeed 修正并存入 extraStatModifiers 防买道具洗白）
  const baseDrawIntervalSec = Number(
    (DEFAULT_DRAW_INTERVAL + Math.max(0, lampModifiers.drawIntervalBonusSec)).toFixed(4),
  );
  const lampDrawSpeedDelta =
    lampModifiers.drawIntervalBonusSec > 0
      ? Number(
          (
            DEFAULT_DRAW_INTERVAL /
              (DEFAULT_DRAW_INTERVAL + lampModifiers.drawIntervalBonusSec) -
            1
          ).toFixed(4),
        )
      : 0;
  const lampStatMod: StatModifierSet = {
    ...(lampModifiers.playerMaxHpMult !== 1
      ? { maxHpPct: Number((lampModifiers.playerMaxHpMult - 1).toFixed(4)) }
      : {}),
    ...(lampModifiers.handLimitDelta !== 0 ? { handLimit: lampModifiers.handLimitDelta } : {}),
    ...(lampDrawSpeedDelta !== 0 ? { drawSpeed: lampDrawSpeedDelta } : {}),
  };
  if (Object.keys(lampStatMod).length > 0) {
    extraStatModifiers.push(lampStatMod);
  }

  // 每日异象属性修正（如急墨催卷、赤月焚纸）
  if (dailyConfig) {
    const anomalyHandDelta = Number(anomalyMods.handLimitDelta ?? 0);
    const anomalyHpMult = Number(anomalyMods.playerMaxHpMult ?? 1);
    const anomalyDrawIntervalMult = Number(anomalyMods.drawIntervalMult ?? 1);
    const anomalyStatMod: StatModifierSet = {
      ...(anomalyHandDelta !== 0 ? { handLimit: anomalyHandDelta } : {}),
      ...(anomalyHpMult !== 1
        ? { maxHpPct: Number((anomalyHpMult - 1).toFixed(4)) }
        : {}),
      ...(anomalyDrawIntervalMult !== 1 && anomalyDrawIntervalMult > 0
        ? { drawSpeed: Number((1 / anomalyDrawIntervalMult - 1).toFixed(4)) }
        : {}),
    };
    if (Object.keys(anomalyStatMod).length > 0) {
      extraStatModifiers.push(anomalyStatMod);
    }
  }

  const resolvedStats = applyStatModifiers(BASE_PLAYER_STATS, [
    walkerDef.statModifiers,
    ...extraStatModifiers,
  ]);

  // 3. 每日挑战起始非临时赐福灯芯注入
  const initialWicks: WickState[] = [];
  if (dailyConfig) {
    const blessingDef = WICKS_BY_ID[dailyConfig.blessingWickId];
    if (blessingDef) {
      initialWicks.push({
        id: blessingDef.id,
        sect: blessingDef.sect,
        ...(blessingDef.secondarySect && blessingDef.secondarySect !== blessingDef.sect
          ? { secondarySect: blessingDef.secondarySect }
          : {}),
        stacks: 0,
        temporary: false,
      });
    }
  }

  const initialPlayer: ShopPlayerSnapshot = {
    ...basePlayer,
    stats: resolvedStats,
    wicks: initialWicks,
    deck,
    ...(extraStatModifiers.length > 0 ? { extraStatModifiers } : {}),
  };

  // 4. 构造夜市配置（unlockedPools 已在步骤 1 解析供起始牌组解锁校验复用）
  const rawAnomalyShopMult = Number(anomalyMods.shopPriceMult ?? 1);
  const anomalyShopMult =
    Number.isFinite(rawAnomalyShopMult) && rawAnomalyShopMult > 0 ? rawAnomalyShopMult : 1;
  const metaShopPriceMult = Number((lampModifiers.shopPriceMult * anomalyShopMult).toFixed(4));
  const incineratePriceMult = lampModifiers.incineratePriceMult;
  const minDeckSize = lampModifiers.minDeckSize;
  const guaranteedFirstWickTwin = anomalyMods.guaranteedFirstWickTwin === true;
  const rawMaxInterestOverride = anomalyMods.maxInterestOverride;
  const maxInterestOverride =
    typeof rawMaxInterestOverride === 'number' &&
    Number.isFinite(rawMaxInterestOverride) &&
    rawMaxInterestOverride >= 0
      ? Math.floor(rawMaxInterestOverride)
      : undefined;
  const rawAllHandBaseMultBonus = Number(anomalyMods.allHandBaseMultBonus ?? 0);
  const allHandBaseMultBonus =
    Number.isFinite(rawAllHandBaseMultBonus) && rawAllHandBaseMultBonus > 0
      ? Math.floor(rawAllHandBaseMultBonus)
      : 0;

  const handStatsTable: Readonly<Record<HandType, HandBaseStats>> =
    allHandBaseMultBonus > 0
      ? (Object.fromEntries(
          (Object.keys(HAND_BASE_STATS) as HandType[]).map((ht) => {
            const base = HAND_BASE_STATS[ht];
            return [ht, { ...base, baseMult: base.baseMult + allHandBaseMultBonus }];
          }),
        ) as unknown as Record<HandType, HandBaseStats>)
      : HAND_BASE_STATS;

  const shopConfig: ShopConfig = {
    wickPoolMode: input.wickPoolMode ?? 'full',
    unlockedWickIds: unlockedPools.wicks,
    unlockedWeaponIds: unlockedPools.weapons,
    externalPriceMult: metaShopPriceMult,
    incineratePriceMult,
    minDeckSize,
    lampTier,
    ...(lampModifiers.bossHpMult !== 1 ? { bossHpMult: lampModifiers.bossHpMult } : {}),
    ...(guaranteedFirstWickTwin ? { guaranteedFirstWickTwin: true } : {}),
    ...(maxInterestOverride !== undefined ? { maxInterestOverride } : {}),
    ...(allHandBaseMultBonus > 0 ? { allHandBaseMultBonus } : {}),
  };

  const isNight1TutorialDeck =
    !isDailyChallenge &&
    starterDeckId === DEFAULT_STARTER_DECK_ID &&
    lampTier === 1 &&
    (input.tutorialOpening ??
      (input.save.lifetimeStats.totalRuns === 0 && input.unlockAllOverride !== true));
  const night1OpeningCardIds = isNight1TutorialDeck
    ? NIGHT1_TUTORIAL_OPENING_CARD_IDS
    : undefined;

  return {
    isDailyChallenge,
    dailyConfig,
    walkerId,
    starterDeckId,
    lampTier,
    lampModifiers,
    runSeed,
    initialDeck: deck,
    isNight1TutorialDeck,
    ...(night1OpeningCardIds ? { night1OpeningCardIds } : {}),
    initialPlayer,
    shopConfig,
    metaShopPriceMult,
    minDeckSize,
    allHandBaseMultBonus,
    handStatsTable,
    ...(maxInterestOverride !== undefined ? { maxInterestOverride } : {}),
    baseDrawIntervalSec,
    unlockedPools,
  };
}

/**
 * 单局结束一站式局外结算（供 RunResultUI 直接渲染与落盘）：
 * 1. 累加生涯统计、判定 14 项成就解锁并发放奖励、推进标准模式灯阶（每日挑战不跳级）；
 * 2. 若为每日挑战，计算确定性得分并双轨记录首局正式分与重玩最高分；
 * 3. 安全持久化到 `storage`（遇 QuotaExceededError 绝不抛错）。
 */
export function finalizeRunWithMeta(
  save: MetaSaveData,
  runSummary: RunSummaryInput,
  storage: StorageLike | null,
  nowIso = '2026-01-01T00:00:00.000Z',
): FinalizeRunResult {
  const runOutcome = recordRunResult(save, runSummary, nowIso);
  let nextSave = runOutcome.save;

  let dailyScore: number | null = null;
  let dailyRecord: DailyRecord | null = null;
  let isDailyFirstRun = false;
  let isDailyNewBest = false;

  if (runSummary.isDailyChallenge && runSummary.dailyDateKey) {
    dailyScore = computeDailyScore({
      victory: runSummary.victory,
      nightsCleared: runSummary.nightsCleared,
      lampTier: runSummary.lampTier,
      kills: runSummary.kills,
      highestSingleScore: runSummary.highestSingleScore,
      finalInkDrops: runSummary.finalInkDrops ?? 0,
      remainingHpPct: runSummary.remainingHpPct ?? 0,
    });
    const dailyRes = recordDailyAttempt(
      nextSave,
      runSummary.dailyDateKey,
      dailyScore,
      runSummary.victory,
      nowIso,
    );
    nextSave = dailyRes.save;
    dailyRecord = dailyRes.record;
    isDailyFirstRun = dailyRes.isFirstRun;
    isDailyNewBest = dailyRes.isNewBest;
  }

  const persistRes = storage ? saveMetaSave(storage, nextSave) : { ok: false };

  return {
    save: nextSave,
    newlyUnlockedAchievements: runOutcome.newlyUnlockedAchievements,
    newlyUnlockedWalkers: runOutcome.newlyUnlockedWalkers,
    newlyUnlockedWicks: runOutcome.newlyUnlockedWicks,
    newlyUnlockedWeapons: runOutcome.newlyUnlockedWeapons,
    newlyUnlockedDecks: runOutcome.newlyUnlockedDecks,
    newMaxClearedTier: runOutcome.newMaxClearedTier,
    dailyScore,
    dailyRecord,
    isDailyFirstRun,
    isDailyNewBest,
    savedToStorage: persistRes.ok,
    ...(!persistRes.ok && 'error' in persistRes && persistRes.error
      ? { saveError: persistRes.error }
      : {}),
  };
}
