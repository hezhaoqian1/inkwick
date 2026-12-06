/**
 * 《墨烛牌局》(Inkwick) 纯 TS 确定性卡牌与构筑平衡蒙特卡洛探针
 *
 * 零 Phaser / DOM / Window / Math.random() 依赖，全部通过 SeededRng 确定性复现。
 * 用于验证：
 * 1. 单夜实时出牌节奏（openingDrawCount = 0 vs 4，每夜 6–10 次出牌与燃尽 < 25% 红线）
 * 2. 第 1 / 7 / 14 / 20 夜乘算曲线（对照斗场组 Boss HP 锚点）
 * 3. M1 10 核心 & 全 40 灯芯单槽等效提升倍数（自动标出超模 >4.0× / 过弱 <1.08× 异常）
 * 4. 5 纯门 vs 3+3 (1 并蒂) vs 3+2+2 (2 并蒂) 第 20 夜终局防膨胀横评
 * 5. 牌局决策张力与参数矩阵扫描（起手牌数 × 摸牌间隔 × 手牌上限 × 3 策略 + 冷却/燃尽敏感性）
 * 6. M2 构筑驱动牌型分化验收套件（5 构筑路线 × 10 夜含完整夜市闭环机器人蒙特卡洛）
 * 7. 10 夜急躁型 vs 耐心型总伤拉差与前 3 夜存活探针（验证 `handPowerMult` 威能阶梯与保底 1 倍机制）
 */

import { HAND_BASE_STATS } from '../../data/hands';
import { SECTS } from '../../data/sects';
import { ELEMENT_META, FUSION_META, resolveFusionType } from '../../data/spells';
import { WICKS, WICKS_BY_ID } from '../../data/wicks';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  type Card,
  type CardCastContext,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type Rng,
  type WalkerId,
  type WaxSealType,
  type WickState,
} from '../contracts';
import { SeededRng } from '../core/rng';
import {
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
} from '../combat';
import { createCardEngine, DEFAULT_OPENING_DRAW_COUNT } from './cardEngine';
import { createInitialDeck, DEFAULT_DRAW_INTERVAL, removeCardsFromDeck } from './deck';
import { collectHandEvalOptions, evaluateHand } from './handEvaluator';
import { resolveHandPowerMult, scoreHand } from './scoring';
import type { HandEvalOptions, WickDefinition } from './types';
import {
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  buyTuneCardRank,
  createInitialShopPlayer,
  getCurrentRerollPrice,
  MAX_SAME_ELEMENT_RANK_COPIES,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  sellWickInShop,
  settleNightEndEconomy,
  skipCardPack,
  skipManualPack,
  toggleLockSlot,
} from '../shop/shopEngine';
import type { ShopPlayerSnapshot, ShopShelfItem, ShopState } from '../shop/types';

export type RhythmBotStrategy = 'fast_pair' | 'greedy_big' | 'balanced';

export interface NightRhythmOptions {
  readonly nights?: number;
  readonly durationSec?: number;
  readonly openingDrawCount?: number;
  readonly drawSpeed?: number;
  readonly handLimit?: number;
  readonly walkerId?: WalkerId;
  readonly strategy?: RhythmBotStrategy;
  readonly dt?: number;
  readonly seed?: string | number;
}

export interface NightRhythmSummary {
  readonly strategy: RhythmBotStrategy;
  readonly durationSec: number;
  readonly openingDrawCount: number;
  readonly drawSpeed: number;
  readonly handLimit: number;
  readonly nightsSimulated: number;
  readonly avgCastsPerNight: number;
  readonly avgDrawnPerNight: number;
  readonly avgBurnedPerNight: number;
  /** 满手溢出燃尽占总摸牌（含起手）之比，红线 < 0.25 */
  readonly burnoutRate: number;
  readonly avgFirstCastTimeSec: number;
  readonly avgScorePerCast: number;
  readonly avgTotalNightScore: number;
  readonly fusionRate: number;
  readonly handTypeDistribution: Readonly<Record<HandType, number>>;
}

export interface WickPowerEntry {
  readonly id: string;
  readonly name: string;
  readonly sect: string;
  readonly secondarySect: string | null;
  readonly rarity: string;
  readonly inM1: boolean;
  readonly price: number;
  readonly baselineAvgEffectiveDamage: number;
  readonly withWickAvgEffectiveDamage: number;
  /** 单槽等效伤害提升倍数（含额外施放与法术特效折算） */
  readonly liftRatio: number;
  readonly roleTag: 'scoring' | 'rule_changer' | 'utility_or_economy';
  readonly flag: 'overpowered' | 'underpowered' | 'ok' | 'utility';
  readonly note: string;
}

export interface NightProgressionCheckpoint {
  readonly night: number;
  readonly label: string;
  readonly wickIds: readonly string[];
  readonly bossHpAnchor: number | null;
  readonly normalMobHpAnchor: number;
  readonly avgSingleCastScore: number;
  readonly maxSingleCastScore: number;
  readonly castsToKillBoss: number | null;
}

export interface DualSectArchetypeBenchmark {
  readonly id:
    | 'pure_5_ember'
    | 'dual_3_3_steam_celadon'
    | 'dual_3_3_steam_winter_ink'
    | 'dual_3_2_2_double_twin';
  readonly name: string;
  readonly wickIds: readonly string[];
  readonly activeSects: readonly string[];
  readonly avgSingleCastScore: number;
  readonly maxSingleCastScore: number;
  readonly ratioVsPure5: number;
  readonly note: string;
}

export interface WickPowerScanReport {
  readonly seed: string | number;
  readonly nightCheckpoints: readonly NightProgressionCheckpoint[];
  readonly dualSectComparison: readonly DualSectArchetypeBenchmark[];
  readonly m1CoreEntries: readonly WickPowerEntry[];
  readonly allWickEntries: readonly WickPowerEntry[];
  readonly overpoweredWickIds: readonly string[];
  readonly underpoweredWickIds: readonly string[];
}

export interface FullBalanceReport {
  readonly rhythmMatrix: readonly NightRhythmSummary[];
  readonly powerScan: WickPowerScanReport;
}

export const OVERPOWERED_LIFT_THRESHOLD = 4.0;
export const UNDERPOWERED_LIFT_THRESHOLD = 1.08;

function makeUniformManualLevels(level: number): ManualLevelMap {
  return {
    high_card: level,
    pair: level,
    two_pair: level,
    three_of_a_kind: level,
    straight: level,
    flush: level,
    full_house: level,
    four_of_a_kind: level,
    straight_flush: level,
    five_of_a_kind: level,
  };
}

function emptyHandRecord(): Record<HandType, number> {
  return {
    high_card: 0,
    pair: 0,
    two_pair: 0,
    three_of_a_kind: 0,
    straight: 0,
    flush: 0,
    full_house: 0,
    four_of_a_kind: 0,
    straight_flush: 0,
    five_of_a_kind: 0,
  };
}

interface CandidateHand {
  readonly handType: HandType;
  readonly indices: readonly number[];
  readonly priority: number;
}

const HAND_PRIORITY: Readonly<Record<HandType, number>> = {
  high_card: 0,
  pair: 1,
  two_pair: 2,
  three_of_a_kind: 3,
  flush: 4,
  straight: 5,
  full_house: 6,
  four_of_a_kind: 7,
  straight_flush: 8,
  five_of_a_kind: 9,
};

/**
 * 极速 O(N) 启发式选牌器（无需暴力枚举 218 种组合），准确找出当前手牌中的最高牌型。
 */
function findBestCandidateInHand(hand: readonly Card[]): CandidateHand | null {
  if (hand.length === 0) return null;

  const byRank: number[][] = Array.from({ length: 11 }, () => []);
  const byElement: Record<ElementType, number[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };

  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    byRank[c.rank]!.push(i);
    byElement[c.element].push(i);
  }

  // 1. 五条
  for (let r = 10; r >= 1; r--) {
    if (byRank[r]!.length >= 5) {
      return { handType: 'five_of_a_kind', indices: byRank[r]!.slice(0, 5), priority: 9 };
    }
  }

  // 2. 同元素顺子
  for (const el of ELEMENTS) {
    const idxs = byElement[el];
    if (idxs.length < 5) continue;
    const elByRank: number[] = Array(11).fill(-1);
    for (const idx of idxs) {
      const r = hand[idx]!.rank;
      if (elByRank[r] === -1) elByRank[r] = idx;
    }
    for (let high = 10; high >= 5; high--) {
      if (
        elByRank[high] !== -1 &&
        elByRank[high - 1] !== -1 &&
        elByRank[high - 2] !== -1 &&
        elByRank[high - 3] !== -1 &&
        elByRank[high - 4] !== -1
      ) {
        const picked = [
          elByRank[high - 4]!,
          elByRank[high - 3]!,
          elByRank[high - 2]!,
          elByRank[high - 1]!,
          elByRank[high]!,
        ].sort((a, b) => a - b);
        return { handType: 'straight_flush', indices: picked, priority: 8 };
      }
    }
  }

  // 3. 四条
  for (let r = 10; r >= 1; r--) {
    if (byRank[r]!.length >= 4) {
      return { handType: 'four_of_a_kind', indices: byRank[r]!.slice(0, 4), priority: 7 };
    }
  }

  // 4. 葫芦
  let bestTripleRank = 0;
  const pairRanks: number[] = [];
  for (let r = 10; r >= 1; r--) {
    const len = byRank[r]!.length;
    if (len >= 3 && bestTripleRank === 0) {
      bestTripleRank = r;
    } else if (len >= 2) {
      pairRanks.push(r);
    }
  }
  if (bestTripleRank > 0 && pairRanks.length > 0) {
    const picked = [
      ...byRank[bestTripleRank]!.slice(0, 3),
      ...byRank[pairRanks[0]!]!.slice(0, 2),
    ].sort((a, b) => a - b);
    return { handType: 'full_house', indices: picked, priority: 6 };
  }

  // 5. 顺子（优先于同元素因为基础分更高）
  for (let high = 10; high >= 5; high--) {
    if (
      byRank[high]!.length > 0 &&
      byRank[high - 1]!.length > 0 &&
      byRank[high - 2]!.length > 0 &&
      byRank[high - 3]!.length > 0 &&
      byRank[high - 4]!.length > 0
    ) {
      const picked = [
        byRank[high - 4]![0]!,
        byRank[high - 3]![0]!,
        byRank[high - 2]![0]!,
        byRank[high - 1]![0]!,
        byRank[high]![0]!,
      ].sort((a, b) => a - b);
      return { handType: 'straight', indices: picked, priority: 5 };
    }
  }

  // 6. 同元素
  let bestFlushIndices: number[] | null = null;
  let bestFlushSum = -1;
  for (const el of ELEMENTS) {
    const idxs = byElement[el];
    if (idxs.length >= 5) {
      const sorted = idxs.slice().sort((a, b) => hand[b]!.rank - hand[a]!.rank).slice(0, 5);
      const sum = sorted.reduce((acc, i) => acc + hand[i]!.rank, 0);
      if (sum > bestFlushSum) {
        bestFlushSum = sum;
        bestFlushIndices = sorted.sort((a, b) => a - b);
      }
    }
  }
  if (bestFlushIndices) {
    return { handType: 'flush', indices: bestFlushIndices, priority: 4 };
  }

  // 7. 三条
  if (bestTripleRank > 0) {
    return { handType: 'three_of_a_kind', indices: byRank[bestTripleRank]!.slice(0, 3), priority: 3 };
  }

  // 8. 两对
  if (pairRanks.length >= 2) {
    const picked = [
      ...byRank[pairRanks[0]!]!.slice(0, 2),
      ...byRank[pairRanks[1]!]!.slice(0, 2),
    ].sort((a, b) => a - b);
    return { handType: 'two_pair', indices: picked, priority: 2 };
  }

  // 9. 对子
  if (pairRanks.length === 1) {
    return { handType: 'pair', indices: byRank[pairRanks[0]!]!.slice(0, 2), priority: 1 };
  }

  // 10. 散牌（取最高点数）
  let bestIdx = 0;
  for (let i = 1; i < hand.length; i++) {
    if (hand[i]!.rank > hand[bestIdx]!.rank) {
      bestIdx = i;
    }
  }
  return { handType: 'high_card', indices: [bestIdx], priority: 0 };
}

/** 伴随弃置辅助：手牌逼近满手时附带丢掉最旧的 1–2 张非成牌清手防燃尽 */
function padWithOldestJunk(
  handLength: number,
  scoringIndices: readonly number[],
  maxTotal: number,
): number[] {
  const chosen = new Set(scoringIndices);
  for (let i = 0; i < handLength && chosen.size < maxTotal; i++) {
    if (!chosen.has(i)) {
      chosen.add(i);
    }
  }
  return Array.from(chosen).sort((a, b) => a - b);
}

function chooseCastIndicesForBot(
  hand: readonly Card[],
  strategy: RhythmBotStrategy,
  handLimit: number,
  timeSinceLastCast: number,
): number[] | null {
  const best = findBestCandidateInHand(hand);
  if (!best) return null;

  switch (strategy) {
    case 'fast_pair': {
      // 有对子及以上立刻出；手牌 >= 7 或超过 6s 未出手时打高点散牌（快手清牌）
      if (best.priority >= HAND_PRIORITY.pair) {
        return best.indices.slice();
      }
      if (hand.length >= handLimit - 1) {
        return padWithOldestJunk(hand.length, best.indices, Math.min(3, hand.length));
      }
      if (hand.length >= 3 && timeSinceLastCast >= 6) {
        return best.indices.slice();
      }
      return null;
    }

    case 'greedy_big': {
      // 尽量攒顺子/同元素/葫芦/四条及以上；手牌已满 8 张才被迫出次优或清废牌
      if (best.priority >= HAND_PRIORITY.flush) {
        return best.indices.slice();
      }
      if (hand.length >= handLimit) {
        if (best.priority >= HAND_PRIORITY.pair) {
          return padWithOldestJunk(hand.length, best.indices, Math.min(4, hand.length));
        }
        return padWithOldestJunk(hand.length, best.indices, Math.min(3, hand.length));
      }
      return null;
    }

    case 'balanced': {
      // 两对/三条/大牌立出；对子在手牌>=4 或 5s 未出手时出；手牌>=7 主动携废牌清手
      if (best.priority >= HAND_PRIORITY.two_pair) {
        return best.indices.slice();
      }
      if (best.priority === HAND_PRIORITY.pair && (hand.length >= 4 || timeSinceLastCast >= 5)) {
        const total = hand.length >= handLimit - 1 ? Math.min(4, hand.length) : 2;
        return padWithOldestJunk(hand.length, best.indices, total);
      }
      if (hand.length >= handLimit - 1) {
        return padWithOldestJunk(hand.length, best.indices, Math.min(3, hand.length));
      }
      return null;
    }
  }
}

/**
 * 1. 单夜实时出牌节奏蒙特卡洛模拟器（验证 S1 起手牌数、每夜 6–10 次出牌与燃尽 < 25% 红线）。
 */
export function simulateNightCardRhythm(options: NightRhythmOptions = {}): NightRhythmSummary {
  const nights = Math.max(1, Math.floor(options.nights ?? 200));
  const durationSec = Math.max(5, options.durationSec ?? 45);
  const openingDrawCount = Math.max(0, Math.floor(options.openingDrawCount ?? 0));
  const drawSpeed = options.drawSpeed ?? 1.0;
  const handLimit = Math.max(1, Math.floor(options.handLimit ?? 8));
  const walkerId = options.walkerId ?? 'lantern_bearer';
  const strategy = options.strategy ?? 'balanced';
  const dt = options.dt ?? 0.25;
  const rng = new SeededRng(
    options.seed ?? `rhythm:${strategy}:${durationSec}:${openingDrawCount}:${walkerId}`,
  );

  const manualLevels = makeUniformManualLevels(1);
  const handCounts = emptyHandRecord();

  let totalCasts = 0;
  let totalDrawn = 0;
  let totalBurned = 0;
  let totalFirstCastTime = 0;
  let nightsWithCast = 0;
  let totalScore = 0;
  let totalFusions = 0;

  const stepsPerNight = Math.round(durationSec / dt);

  for (let n = 0; n < nights; n++) {
    const engine = createCardEngine({
      rng,
      walkerId,
      openingDrawCount,
      handStatsTable: HAND_BASE_STATS,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
    });
    const startRes = engine.startNight(1, walkerId, rng, {
      handLimit,
      openingDrawCount,
    });
    totalDrawn += startRes.drawn.length;

    let elapsed = 0;
    let timeSinceLastCast = 0;
    let firstCastRecorded = false;

    for (let step = 0; step < stepsPerNight; step++) {
      // 检查是否施放（先检查 0 秒起手是否就能打，再推进 dt）
      if (engine.getCastCooldownRemaining() <= 0 && engine.getHand().length > 0) {
        const chosen = chooseCastIndicesForBot(
          engine.getHand(),
          strategy,
          handLimit,
          timeSinceLastCast,
        );
        if (chosen && chosen.length > 0) {
          const breakdown = engine.cast(
            chosen,
            {
              night: 1,
              inkDrops: 20,
              killsThisRun: 10,
              walkerId,
              wicks: [],
              manualLevels,
              frozenTargetCount: 0,
            },
            rng,
          );
          if (breakdown) {
            totalCasts += 1;
            totalScore += breakdown.finalScore;
            handCounts[breakdown.handType] += 1;
            if (breakdown.fusionType !== null) {
              totalFusions += 1;
            }
            if (!firstCastRecorded) {
              totalFirstCastTime += elapsed;
              nightsWithCast += 1;
              firstCastRecorded = true;
            }
            timeSinceLastCast = 0;
            if (breakdown.bonusDrawCount > 0) {
              const follow = engine.drawCards(breakdown.bonusDrawCount, handLimit, rng);
              totalDrawn += follow.drawn.length;
              totalBurned += follow.burnedOut.length;
            }
          }
        }
      }

      const tickRes = engine.tick(dt, drawSpeed, handLimit, rng);
      elapsed += dt;
      timeSinceLastCast += dt;
      if (tickRes.drawn) totalDrawn += 1;
      if (tickRes.burnedOut) totalBurned += 1;
    }
  }

  const distribution = emptyHandRecord();
  for (const ht of HAND_TYPES_ASCENDING) {
    distribution[ht] = totalCasts > 0 ? Number((handCounts[ht] / totalCasts).toFixed(4)) : 0;
  }

  return {
    strategy,
    durationSec,
    openingDrawCount,
    drawSpeed,
    handLimit,
    nightsSimulated: nights,
    avgCastsPerNight: Number((totalCasts / nights).toFixed(2)),
    avgDrawnPerNight: Number((totalDrawn / nights).toFixed(2)),
    avgBurnedPerNight: Number((totalBurned / nights).toFixed(2)),
    burnoutRate: totalDrawn > 0 ? Number((totalBurned / totalDrawn).toFixed(4)) : 0,
    avgFirstCastTimeSec:
      nightsWithCast > 0 ? Number((totalFirstCastTime / nightsWithCast).toFixed(2)) : durationSec,
    avgScorePerCast: totalCasts > 0 ? Math.round(totalScore / totalCasts) : 0,
    avgTotalNightScore: Math.round(totalScore / nights),
    fusionRate: totalCasts > 0 ? Number((totalFusions / totalCasts).toFixed(4)) : 0,
    handTypeDistribution: distribution,
  };
}

// ============================================================================
// 2. 1–20 夜乘算曲线、全 40 灯芯单槽强弱扫描与并蒂防膨胀横评
// ============================================================================

function makeSampleCard(
  id: string,
  element: ElementType,
  rank: number,
  seal: WaxSealType = 'none',
): Card {
  return { id, element, rank, seal };
}

interface SampleHandScenario {
  readonly played: readonly Card[];
  readonly held: readonly Card[];
  readonly handSizeBeforeCast?: number;
}

const FUSION_ELEMENTS_BY_TYPE: Readonly<Record<FusionType, readonly [ElementType, ElementType]>> = {
  ember_frost: ['ember', 'frost'],
  ember_thunder: ['ember', 'thunder'],
  ember_shadow: ['ember', 'shadow'],
  frost_thunder: ['frost', 'thunder'],
  frost_shadow: ['frost', 'shadow'],
  thunder_shadow: ['thunder', 'shadow'],
};

/**
 * 为指定灯芯构造贴合其机制的适配样本牌组（确保每个灯芯在其正常构筑环境下公平受测）。
 */
function buildTailoredScenariosForWick(def: WickDefinition): readonly SampleHandScenario[] {
  const rules = def.scoringRules ?? [];
  const mods = def.ruleModifiers;

  // 提前解析通用条件与手牌上限后置裁剪器，确保规则改写、专属融合与条件规则全分支统一受控，
  // 彻底杜绝「低手牌 + 同素/顺子/融合/偶点/伴弃」或「maxHandSizeAfterCast > 0」复合条件逃逸扫描
  const requiredSeal = rules.find((r) => r.condition?.cardSeals?.length)?.condition?.cardSeals?.[0];
  const requiredHands = rules.find((r) => r.condition?.handTypes?.length)?.condition?.handTypes;
  const requiredRanks = rules.find((r) => r.condition?.cardRanks?.length)?.condition?.cardRanks;
  const requiredParity = rules.find((r) => r.condition?.cardParity !== undefined)?.condition?.cardParity;
  const minNonScoring = rules.reduce(
    (acc, r) => Math.max(acc, r.condition?.minNonScoringCards ?? 0),
    0,
  );
  const maxAfterRule = rules.find((r) => r.condition?.maxHandSizeAfterCast !== undefined);
  const maxBeforeRule = rules.find((r) => r.condition?.maxHandSizeBeforeCast !== undefined);
  const maxAfter =
    maxAfterRule?.condition?.maxHandSizeAfterCast !== undefined
      ? Math.max(0, Math.floor(maxAfterRule.condition.maxHandSizeAfterCast))
      : undefined;
  const maxBefore =
    maxBeforeRule?.condition?.maxHandSizeBeforeCast !== undefined
      ? Math.max(1, Math.floor(maxBeforeRule.condition.maxHandSizeBeforeCast))
      : undefined;
  const minScoring = rules.reduce(
    (acc, r) => Math.max(acc, r.condition?.minScoringCards ?? 0),
    0,
  );

  const el: ElementType = def.sect === 'misc' ? 'ember' : def.sect;
  const altEl: ElementType = el === 'ember' ? 'frost' : 'ember';
  const seal: WaxSealType = requiredSeal ?? 'none';
  const parityRanks: readonly [number, number, number] =
    requiredParity === 'even' ? [4, 6, 8] : [5, 7, 9];

  const applyHandSizeConstraints = (
    rawScenarios: readonly SampleHandScenario[],
  ): readonly SampleHandScenario[] => {
    if (maxAfter === undefined && maxBefore === undefined) {
      return rawScenarios;
    }
    const filtered: SampleHandScenario[] = [];
    for (const sc of rawScenarios) {
      if (maxBefore !== undefined && sc.played.length > maxBefore) {
        continue;
      }
      const allowedHeldByAfter = maxAfter ?? sc.held.length;
      const allowedHeldByBefore =
        maxBefore !== undefined ? Math.max(0, maxBefore - sc.played.length) : sc.held.length;
      const targetHeldLen = Math.min(sc.held.length, allowedHeldByAfter, allowedHeldByBefore);
      const trimmedHeld = sc.held.slice(0, targetHeldLen);
      filtered.push({
        played: sc.played,
        held: trimmedHeld,
        handSizeBeforeCast: sc.played.length + trimmedHeld.length,
      });
    }
    if (filtered.length > 0) {
      return filtered;
    }
    // 兜底：若所有默认样本 played 均超过 maxBefore，构造严格 <= maxBefore 且满足 minScoring 的低手牌样本
    const limit = maxBefore ?? 2;
    if (limit === 1) {
      return [
        {
          played: [makeSampleCard('lh_hc1', el, parityRanks[2], seal)],
          held: [],
          handSizeBeforeCast: 1,
        },
      ];
    }
    const fallback: SampleHandScenario[] = [];
    if (minScoring <= 2 && limit >= 2) {
      const heldLen = Math.min(maxAfter ?? 2, limit - 2);
      fallback.push({
        played: [
          makeSampleCard('lh_p1', el, parityRanks[1], seal),
          makeSampleCard('lh_p2', el, parityRanks[1], seal === 'none' ? 'none' : seal),
        ],
        held: Array.from({ length: heldLen }, (_, i) =>
          makeSampleCard(`lh_hp_${i}`, i % 2 === 0 ? el : altEl, parityRanks[i % 3]),
        ),
        handSizeBeforeCast: 2 + heldLen,
      });
    }
    if (minScoring <= 3 && limit >= 3) {
      const heldLen = Math.min(maxAfter ?? 1, limit - 3);
      fallback.push({
        played: [
          makeSampleCard('lh_t1', el, parityRanks[2], seal),
          makeSampleCard('lh_t2', el, parityRanks[2]),
          makeSampleCard('lh_t3', altEl, parityRanks[2]),
        ],
        held: Array.from({ length: heldLen }, (_, i) =>
          makeSampleCard(`lh_ht_${i}`, altEl, parityRanks[i % 3]),
        ),
        handSizeBeforeCast: 3 + heldLen,
      });
    }
    return fallback.length > 0 ? fallback : rawScenarios;
  };

  // 1. 若有规则改变型修正，构造「触发升档样本 + 常规手牌」混合集，反映实战平均收益而非极端 100% 触发
  if (mods?.straightMinCards && mods.straightMinCards <= 4) {
    const scenarios: SampleHandScenario[] = [
      {
        played: [
          makeSampleCard('s1', 'thunder', 4),
          makeSampleCard('s2', 'frost', 5),
          makeSampleCard('s3', 'ember', 6),
          makeSampleCard('s4', 'shadow', 7),
          makeSampleCard('s5', 'thunder', 10),
        ],
        held: [makeSampleCard('h1', 'thunder', 2)],
      },
      {
        played: [makeSampleCard('s6', 'ember', 6), makeSampleCard('s7', 'frost', 6)],
        held: [makeSampleCard('h2', 'thunder', 4)],
      },
      {
        played: [
          makeSampleCard('s8', 'ember', 4),
          makeSampleCard('s9', 'frost', 5),
          makeSampleCard('s10', 'thunder', 6),
          makeSampleCard('s11', 'shadow', 7),
          makeSampleCard('s12', 'ember', 8),
        ],
        held: [makeSampleCard('h3', 'frost', 2)],
      },
    ];
    if (maxBefore !== undefined && maxBefore === 4) {
      scenarios.push({
        played: [
          makeSampleCard('s4_1', 'thunder', 4),
          makeSampleCard('s4_2', 'frost', 5),
          makeSampleCard('s4_3', 'ember', 6),
          makeSampleCard('s4_4', 'shadow', 7),
        ],
        held: [],
      });
    }
    return applyHandSizeConstraints(scenarios);
  }
  if (mods?.straightMaxGap && mods.straightMaxGap >= 1) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('g1', 'ember', 1),
          makeSampleCard('g2', 'frost', 3),
          makeSampleCard('g3', 'thunder', 5),
          makeSampleCard('g4', 'shadow', 7),
          makeSampleCard('g5', 'ember', 9),
        ],
        held: [makeSampleCard('h1', 'frost', 4)],
      },
      {
        played: [
          makeSampleCard('g6', 'ember', 5),
          makeSampleCard('g7', 'frost', 5),
          makeSampleCard('g8', 'thunder', 8),
          makeSampleCard('g9', 'shadow', 8),
        ],
        held: [makeSampleCard('h2', 'ember', 2)],
      },
      {
        played: [
          makeSampleCard('g10', 'ember', 3),
          makeSampleCard('g11', 'frost', 4),
          makeSampleCard('g12', 'thunder', 5),
          makeSampleCard('g13', 'shadow', 6),
          makeSampleCard('g14', 'ember', 7),
        ],
        held: [makeSampleCard('h3', 'shadow', 9)],
      },
    ]);
  }
  if (mods?.flushMinCards && mods.flushMinCards <= 4) {
    const scenarios: SampleHandScenario[] = [
      {
        played: [
          makeSampleCard('f1', 'frost', 2),
          makeSampleCard('f2', 'frost', 5),
          makeSampleCard('f3', 'frost', 8),
          makeSampleCard('f4', 'frost', 10),
          makeSampleCard('f5', 'ember', 3),
        ],
        held: [makeSampleCard('h1', 'frost', 6)],
      },
      {
        played: [
          makeSampleCard('f6', 'frost', 4),
          makeSampleCard('f7', 'frost', 4),
          makeSampleCard('f8', 'frost', 9),
          makeSampleCard('f9', 'ember', 9),
        ],
        held: [makeSampleCard('h2', 'frost', 7)],
      },
      {
        played: [
          makeSampleCard('f10', 'frost', 1),
          makeSampleCard('f11', 'frost', 3),
          makeSampleCard('f12', 'frost', 6),
          makeSampleCard('f13', 'frost', 8),
          makeSampleCard('f14', 'frost', 10),
        ],
        held: [makeSampleCard('h3', 'frost', 2)],
      },
    ];
    if (maxBefore !== undefined && maxBefore === 4) {
      scenarios.push({
        played: [
          makeSampleCard('f4_1', 'frost', 2),
          makeSampleCard('f4_2', 'frost', 5),
          makeSampleCard('f4_3', 'frost', 8),
          makeSampleCard('f4_4', 'frost', 10),
        ],
        held: [],
      });
    }
    return applyHandSizeConstraints(scenarios);
  }
  if (mods?.allowPairFusion) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('pf1', 'ember', 7),
          makeSampleCard('pf2', 'frost', 7),
        ],
        held: [makeSampleCard('h1', 'thunder', 4)],
      },
      {
        played: [
          makeSampleCard('pf3', 'thunder', 9),
          makeSampleCard('pf4', 'shadow', 9),
        ],
        held: [makeSampleCard('h2', 'ember', 5)],
      },
    ]);
  }
  if (mods?.allCardsScore) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('as1', 'ember', 6),
          makeSampleCard('as2', 'frost', 6),
          makeSampleCard('as3', 'thunder', 9, 'gold_wax'),
          makeSampleCard('as4', 'shadow', 10, 'cinnabar'),
          makeSampleCard('as5', 'ember', 8),
        ],
        held: [makeSampleCard('h1', 'frost', 2)],
      },
    ]);
  }

  // 2. 专属融合条件（6 个专属并蒂灯芯等；若另含 requiresFusion: false 保底规则，追加非融合样本以完整纳入强弱扫描）
  const boundFusion = rules.find((r) => r.condition?.fusionTypes?.length)?.condition?.fusionTypes?.[0];
  if (boundFusion) {
    const [e1, e2] = FUSION_ELEMENTS_BY_TYPE[boundFusion];
    const hasNonFusionFloor = rules.some((r) => r.condition?.requiresFusion === false);
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('fu1', e1, 6),
          makeSampleCard('fu2', e2, 6),
          makeSampleCard('fu3', e1, 9),
          makeSampleCard('fu4', e2, 9),
        ],
        held: [makeSampleCard('h1', e1, 3), makeSampleCard('h2', e2, 4)],
      },
      {
        played: [
          makeSampleCard('fu5', e1, 8),
          makeSampleCard('fu6', e1, 8),
          makeSampleCard('fu7', e2, 8),
          makeSampleCard('fu8', e2, 5),
          makeSampleCard('fu9', e1, 5),
        ],
        held: [makeSampleCard('h3', e2, 2)],
      },
      ...(hasNonFusionFloor
        ? [
            {
              played: [makeSampleCard('nf1', e1, 7), makeSampleCard('nf2', e1, 7)],
              held: [makeSampleCard('nf_h1', e2, 4)],
            },
            {
              played: [
                makeSampleCard('nf3', e1, 2),
                makeSampleCard('nf4', e1, 5),
                makeSampleCard('nf5', e1, 7),
                makeSampleCard('nf6', e1, 9),
                makeSampleCard('nf7', e1, 10),
              ],
              held: [makeSampleCard('nf_h2', e2, 4)],
            },
          ]
        : []),
    ]);
  }

  // 3. 特定牌型/条件（按牌面/点数/牌型/伴弃/奇偶构造基础样本，再统一施加手牌上限后置裁剪）
  if (maxAfter === 0 && !requiredHands && !requiredRanks && minNonScoring === 0) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('ss1', el, parityRanks[1], seal),
          makeSampleCard('ss2', el, parityRanks[1]),
        ],
        held: [],
      },
      {
        played: [
          makeSampleCard('ss3', el, parityRanks[0], seal),
          makeSampleCard('ss4', altEl, parityRanks[0]),
          makeSampleCard('ss5', 'thunder', parityRanks[2]),
          makeSampleCard('ss6', 'shadow', parityRanks[2]),
        ],
        held: [],
      },
    ]);
  }

  // 若灯芯指定了特定点数（如暗针 1–3 点），使用该点数池构造适配牌型
  if (requiredRanks && requiredRanks.length > 0) {
    const r0 = requiredRanks[0]!;
    const r1 = requiredRanks[Math.min(1, requiredRanks.length - 1)]!;
    const r2 = requiredRanks[Math.min(2, requiredRanks.length - 1)]!;
    return applyHandSizeConstraints([
      {
        played: [makeSampleCard('rk1', el, r0, seal), makeSampleCard('rk2', el, r0)],
        held: [makeSampleCard('h1', el, r1)],
      },
      {
        played: [
          makeSampleCard('rk3', el, r0, seal),
          makeSampleCard('rk4', altEl, r0),
          makeSampleCard('rk5', el, r1),
          makeSampleCard('rk6', altEl, r1),
        ],
        held: [makeSampleCard('h2', el, r2)],
      },
      {
        played: [
          makeSampleCard('rk7', el, r2, seal),
          makeSampleCard('rk8', el, r2),
          makeSampleCard('rk9', altEl, r2),
        ],
        held: [makeSampleCard('h3', el, r0)],
      },
    ]);
  }

  // 仅当灯芯所有计分规则均强制要求 minNonScoringCards >= 2 时才切换到纯伴弃样本
  // （如燃灰窑同时含无条件的 per_burned_this_night 主规则，留在通用混合池中避免以 100% 散牌低分母扭曲单槽比值；
  //  注：此设计边界仅面向纯伴弃灯芯，不覆盖「常驻规则 + 伴弃爆伤规则」混合件的极限伴弃情景）
  const allRulesRequireNonScoring =
    rules.length > 0 && rules.every((r) => (r.condition?.minNonScoringCards ?? 0) >= 2);
  if (allRulesRequireNonScoring) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('ns1', el, parityRanks[2], seal),
          makeSampleCard('ns2', altEl, 2),
          makeSampleCard('ns3', 'thunder', 4),
          makeSampleCard('ns4', 'shadow', 6),
        ],
        held: [makeSampleCard('ns_h1', el, 3)],
      },
      {
        played: [
          makeSampleCard('ns5', el, parityRanks[1], seal),
          makeSampleCard('ns6', altEl, parityRanks[1]),
          makeSampleCard('ns7', 'thunder', 1),
          makeSampleCard('ns8', 'shadow', 3),
          makeSampleCard('ns9', el, 10),
        ],
        held: [],
      },
    ]);
  }

  if (requiredHands?.includes('straight') || requiredHands?.includes('straight_flush')) {
    const hasNonStraightFloor = rules.some(
      (r) =>
        r.condition?.excludeHandTypes?.includes('straight') ||
        r.condition?.excludeHandTypes?.includes('straight_flush'),
    );
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('st1', el, 4, seal),
          makeSampleCard('st2', el, 5),
          makeSampleCard('st3', altEl, 6),
          makeSampleCard('st4', el, 7),
          makeSampleCard('st5', altEl, 8),
        ],
        held: [makeSampleCard('h1', el, 9), makeSampleCard('h2', el, 3)],
      },
      ...(hasNonStraightFloor
        ? [
            {
              played: [makeSampleCard('ns_p1', el, 7, seal), makeSampleCard('ns_p2', el, 7)],
              held: [makeSampleCard('ns_h1', el, 4), makeSampleCard('ns_h2', altEl, 8)],
            },
            {
              played: [
                makeSampleCard('ns_t1', el, 8, seal),
                makeSampleCard('ns_t2', el, 8),
                makeSampleCard('ns_t3', altEl, 8),
              ],
              held: [makeSampleCard('ns_h3', el, 3), makeSampleCard('ns_h4', altEl, 5)],
            },
          ]
        : []),
    ]);
  }

  if (requiredHands?.includes('flush')) {
    return applyHandSizeConstraints([
      {
        played: [
          makeSampleCard('fl1', el, 2, seal),
          makeSampleCard('fl2', el, 5, seal),
          makeSampleCard('fl3', el, 7),
          makeSampleCard('fl4', el, 9),
          makeSampleCard('fl5', el, 10),
        ],
        held: [makeSampleCard('h1', el, 4), makeSampleCard('h2', el, 6)],
      },
    ]);
  }

  // 4. 通用门派适配样本（对子 + 两对融合 + 三条，兼顾奇偶点数与留手牌，再经手牌上限后置裁剪）
  return applyHandSizeConstraints([
    {
      played: [
        makeSampleCard('p1', el, parityRanks[1], seal),
        makeSampleCard('p2', el, parityRanks[1], seal === 'none' ? 'none' : seal),
      ],
      held: [
        makeSampleCard('h1', el, 3),
        makeSampleCard('h2', el, 5),
        makeSampleCard('h3', altEl, 8),
      ],
    },
    {
      played: [
        makeSampleCard('tp1', el, parityRanks[0], seal),
        makeSampleCard('tp2', altEl, parityRanks[0]),
        makeSampleCard('tp3', el, parityRanks[2], seal),
        makeSampleCard('tp4', altEl, parityRanks[2]),
      ],
      held: [
        makeSampleCard('h4', el, 4),
        makeSampleCard('h5', el, 6),
        makeSampleCard('h6', 'thunder', 7),
      ],
    },
    {
      played: [
        makeSampleCard('tr1', el, parityRanks[2], seal),
        makeSampleCard('tr2', el, parityRanks[2]),
        makeSampleCard('tr3', altEl, parityRanks[2]),
      ],
      held: [
        makeSampleCard('h7', el, 2),
        makeSampleCard('h8', el, 8),
        makeSampleCard('h9', el, 10),
      ],
    },
  ]);
}

/** 与 CombatSim 保持单一真相的法术计分→伤害折算系数与法术暴击倍率 */
const SPELL_SCORE_DAMAGE_SCALE = 0.55;
const SPELL_CRIT_MULT = 1.75;

/** 估算一次施放在实战中的等效期望伤害（包含额外施放次数与法术特效折算） */
export function estimateEffectiveCombatDamage(
  scoreResult: ReturnType<typeof scoreHand>,
): number {
  let effective = scoreResult.finalScore * (1 + scoreResult.extraCasts);
  const mod = scoreResult.spellModifiers;
  // 冻结增伤按适配冻结流 70% 覆盖率折算
  if (mod.frozenTargetDamageMult > 1) {
    effective *= 1 + (mod.frozenTargetDamageMult - 1) * 0.7;
  }
  // 暴击率提升按真实 SPELL_CRIT_MULT (1.75x) 暴伤期望折算
  if (mod.critChanceBonus > 0) {
    effective *= 1 + mod.critChanceBonus * (SPELL_CRIT_MULT - 1);
  }
  // 范围与灼烧/连锁按适度战斗等效折算（保守避免虚高）
  if (mod.burnDurationBonus > 0) {
    effective *= 1 + Math.min(0.35, mod.burnDurationBonus * 0.08);
  }
  if (mod.chainBonus > 0) {
    effective *= 1 + Math.min(0.6, mod.chainBonus * 0.18);
  }
  if (mod.aoeRadiusMult > 1) {
    effective *= 1 + Math.min(0.35, (mod.aoeRadiusMult - 1) * 0.5);
  }
  return effective;
}

/** 为成长型灯芯赋予第 10 夜中期的合理预期层数（全部由真实 eventHooks 参数驱动，过滤非堆叠型钩子） */
export function estimateMidGameStacks(def: WickDefinition): number {
  let totalStacks = 0;
  for (const hook of def.eventHooks ?? []) {
    if (hook.effect !== 'gain_stack_every_n' && hook.effect !== 'gain_stack') continue;
    const rawEvery = hook.effect === 'gain_stack' ? 1 : Number(hook.params?.every ?? 1);
    const every = Number.isFinite(rawEvery) ? Math.max(1, rawEvery) : 1;
    const rawGain = Number(hook.params?.stacks ?? 1);
    const gain = Number.isFinite(rawGain) ? Math.max(1, rawGain) : 1;
    if (hook.event === 'on_kill') totalStacks += Math.round(600 / every) * gain; // ~600 击杀按真实 every 折算
    else if (hook.event === 'on_burn') totalStacks += Math.round(15 / every) * gain; // 前 10 夜累计燃尽 ~15 张
    else if (hook.event === 'on_crit') totalStacks += Math.round(120 / every) * gain; // 前 10 夜 ~120 次法术暴击
    else if (hook.event === 'on_chain') totalStacks += Math.round(100 / every) * gain; // 前 10 夜 ~100 次雷连锁（CardEngine.cast 实时自闭环驱动）
    else if (hook.event === 'on_cast') totalStacks += Math.round(48 / every) * gain; // 前 10 夜 ~48 次合资格法术施放（CardEngine.cast 自闭环驱动）
    else if (hook.event === 'on_formation_detonate') totalStacks += Math.round(10 / every) * gain; // 前 10 夜 ~10 次墨阵引爆叠层
  }
  return totalStacks;
}

function isPureUtilityOrEconomyWick(def: WickDefinition): boolean {
  const rules = def.scoringRules ?? [];
  if (rules.length > 0) return false;
  if (def.ruleModifiers?.shopPriceMult && def.ruleModifiers.shopPriceMult < 1) return true;
  if (
    def.ruleModifiers &&
    (def.ruleModifiers.drawIntervalMult !== undefined ||
      def.ruleModifiers.castCooldownDelta !== undefined ||
      def.ruleModifiers.maxHandSizeDelta !== undefined) &&
    def.ruleModifiers.straightMinCards === undefined &&
    def.ruleModifiers.flushMinCards === undefined &&
    def.ruleModifiers.straightMaxGap === undefined &&
    !def.ruleModifiers.allCardsScore &&
    !def.ruleModifiers.allowPairFusion
  ) {
    return true;
  }
  if ((def.eventHooks ?? []).length > 0) return true;
  return false;
}

/**
 * 2. 1–20 夜乘算曲线、全 43 灯芯强弱扫描与并蒂防膨胀横评。
 */
export function runWickPowerScan(
  seed: string | number = 'inkwick-power-scan-v1',
  wickList: readonly WickDefinition[] = WICKS,
): WickPowerScanReport {
  const catalog: Record<string, WickDefinition> = { ...WICKS_BY_ID };
  for (const w of wickList) {
    catalog[w.id] = w;
  }
  const standardDeck = createInitialDeck();
  const midLevels = makeUniformManualLevels(4);

  // --- A. 逐个扫描全部灯芯单槽 liftRatio ---
  const allWickEntries: WickPowerEntry[] = [];
  const overpoweredWickIds: string[] = [];
  const underpoweredWickIds: string[] = [];

  for (let i = 0; i < wickList.length; i++) {
    const def = wickList[i]!;
    const scenarios = buildTailoredScenariosForWick(def);
    const wickState: WickState = {
      id: def.id,
      sect: def.sect,
      ...(def.secondarySect ? { secondarySect: def.secondarySect } : {}),
      stacks: estimateMidGameStacks(def),
    };

    // 基准背景：1 个中立筹码灯芯 + 1 个中立倍率灯芯，避免 1 倍率起手导致小加倍率显得虚高
    const bgWicks: WickState[] = [
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
    ];
    // 若当前测的就是背景灯芯本身，改用空背景
    const baseWicks = def.id === 'wick_cinnabar_furnace' ? [] : bgWicks;
    const withWicks = [...baseWicks, wickState];

    const evalOptsBase = collectHandEvalOptions(baseWicks, catalog);
    const evalOptsWith = collectHandEvalOptions(withWicks, catalog);

    let baseSum = 0;
    let withSum = 0;

    // [RT5-P1-3 & RT6-P2-2] 消除非法矛盾场景 (nightNumber=9, isBossNight=true)：常规扫描采用合法非首领奇夜 (9, false)；
    // 对含 nightParity 或 isBossNight 条件的灯芯，按 20 夜真实分布拆分 4 档（9 常规奇夜 / 8 常规偶夜 / 1 奇数首领夜 N7 / 2 偶数首领夜 N14&N20）加权，奇偶各占 50%。
    const usesNightCondition = Boolean(
      def.scoringRules?.some(
        (r) => r.condition?.nightParity !== undefined || r.condition?.isBossNight !== undefined,
      ),
    );
    const nightProfiles: readonly {
      readonly nightNumber: number;
      readonly isBossNight: boolean;
      readonly weight: number;
    }[] = usesNightCondition
      ? [
          { nightNumber: 9, isBossNight: false, weight: 9 / 20 },
          { nightNumber: 10, isBossNight: false, weight: 8 / 20 },
          { nightNumber: 7, isBossNight: true, weight: 1 / 20 },
          { nightNumber: 14, isBossNight: true, weight: 2 / 20 },
        ]
      : [{ nightNumber: 9, isBossNight: false, weight: 1 }];

    for (let s = 0; s < scenarios.length; s++) {
      const sc = scenarios[s]!;
      const evalBase = evaluateHand(sc.played, evalOptsBase);
      const evalWith = evaluateHand(sc.played, evalOptsWith);

      const isFormationWick = Boolean(def.exclusiveWalkerIds?.includes('formation_master'));
      for (let p = 0; p < nightProfiles.length; p++) {
        const profile = nightProfiles[p]!;
        const commonCtx = {
          handLevels: midLevels,
          handStatsTable: HAND_BASE_STATS,
          wickCatalog: catalog,
          heldCards: sc.held,
          handSizeBeforeCast: sc.handSizeBeforeCast ?? sc.played.length + sc.held.length,
          inkDrops: 120,
          burnedThisNight: 4,
          dashesRecently: 2,
          thunderChainsContext: 4,
          missingHpPct: 35,
          nightNumber: profile.nightNumber,
          isBossNight: profile.isBossNight,
          ...(isFormationWick
            ? {
                walkerId: 'formation_master' as const,
                activeFormationNodes: 3,
                enemiesInsideFormation: 4,
              }
            : {}),
          deckCards: standardDeck,
          totalDeckSize: 40,
        };

        const rngSuffix = `${def.id}:${s}:${profile.nightNumber}:${profile.isBossNight ? 1 : 0}`;
        const rBase = scoreHand(evalBase, {
          ...commonCtx,
          wicks: baseWicks,
          rng: new SeededRng(`${seed}:base:${rngSuffix}`),
        });
        const rWith = scoreHand(evalWith, {
          ...commonCtx,
          wicks: withWicks,
          rng: new SeededRng(`${seed}:with:${rngSuffix}`),
        });

        baseSum += estimateEffectiveCombatDamage(rBase) * profile.weight;
        withSum += estimateEffectiveCombatDamage(rWith) * profile.weight;
      }
    }

    const baseAvg = baseSum / scenarios.length;
    const withAvg = withSum / scenarios.length;
    const liftRatio = baseAvg > 0 ? Number((withAvg / baseAvg).toFixed(3)) : 1;

    const utility = isPureUtilityOrEconomyWick(def);
    const roleTag: WickPowerEntry['roleTag'] = utility
      ? 'utility_or_economy'
      : def.ruleModifiers
        ? 'rule_changer'
        : 'scoring';

    let flag: WickPowerEntry['flag'] = 'ok';
    let note = '正常区间';
    if (utility) {
      flag = 'utility';
      note = '经济/过牌/事件型战术件（非直接面板增伤）';
    } else if (liftRatio > OVERPOWERED_LIFT_THRESHOLD) {
      flag = 'overpowered';
      note = `单槽等效提升 ${liftRatio}× 超过 ${OVERPOWERED_LIFT_THRESHOLD}× 阈值`;
      overpoweredWickIds.push(def.id);
    } else if (liftRatio < UNDERPOWERED_LIFT_THRESHOLD) {
      flag = 'underpowered';
      note = `单槽等效提升 ${liftRatio}× 低于 ${UNDERPOWERED_LIFT_THRESHOLD}× 阈值`;
      underpoweredWickIds.push(def.id);
    }

    allWickEntries.push({
      id: def.id,
      name: def.name,
      sect: def.sect,
      secondarySect: def.secondarySect ?? null,
      rarity: def.rarity,
      inM1: def.inM1 === true,
      price: def.price,
      baselineAvgEffectiveDamage: Math.round(baseAvg),
      withWickAvgEffectiveDamage: Math.round(withAvg),
      liftRatio,
      roleTag,
      flag,
      note,
    });
  }

  const m1CoreEntries = allWickEntries.filter((e) => e.inM1);

  // --- B. 第 1 / 7 / 14（中位 + 高胡）/ 20 夜乘算成长曲线（对照斗场组 Boss HP 锚点） ---
  const checkpointConfigs: readonly {
    readonly night: number;
    readonly label: string;
    readonly bossHpAnchor: number | null;
    readonly bossSingleHitCapFrac: number | null;
    readonly normalMobHpAnchor: number;
    readonly manualLevel: number;
    readonly wicks: readonly WickState[];
    readonly hands: readonly (readonly Card[])[];
    readonly held: readonly Card[];
    readonly inkDrops: number;
  }[] = [
    {
      night: 1,
      label: '第 1 夜（起手裸牌/1 普通灯芯）',
      bossHpAnchor: null,
      bossSingleHitCapFrac: null,
      normalMobHpAnchor: 32,
      manualLevel: 1,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
      hands: [
        [makeSampleCard('n1_1', 'ember', 6), makeSampleCard('n1_2', 'frost', 6)],
        [makeSampleCard('n1_3', 'ember', 8), makeSampleCard('n1_4', 'ember', 8)],
      ],
      held: [makeSampleCard('n1_h', 'thunder', 3)],
      inkDrops: 15,
    },
    {
      night: 7,
      label: '第 7 夜（Boss 纸面判官 · 3 灯芯 + 2 门派）',
      bossHpAnchor: PAPER_JUDGE_MAX_HP,
      bossSingleHitCapFrac: PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
      normalMobHpAnchor: 220,
      manualLevel: 3,
      wicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ],
      hands: [
        [
          makeSampleCard('n7_1', 'ember', 8, 'gold_wax'),
          makeSampleCard('n7_2', 'ember', 8, 'cinnabar'),
          makeSampleCard('n7_3', 'ember', 8),
        ],
        [
          makeSampleCard('n7_4', 'ember', 5, 'gold_wax'),
          makeSampleCard('n7_5', 'ember', 5),
          makeSampleCard('n7_6', 'ember', 9, 'cinnabar'),
          makeSampleCard('n7_7', 'frost', 9),
        ],
      ],
      held: [makeSampleCard('n7_h', 'frost', 4)],
      inkDrops: 80,
    },
    {
      night: 14,
      label: '第 14 夜（中位常规 · 非空手 / 1 琉璃 + 1 常规蜡封）',
      bossHpAnchor: THOUSAND_LANTERNS_MAX_HP,
      bossSingleHitCapFrac: THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
      normalMobHpAnchor: 2_100,
      manualLevel: 6,
      wicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 15 },
      ],
      hands: [
        [
          makeSampleCard('n14m_1', 'ember', 8, 'cinnabar'),
          makeSampleCard('n14m_2', 'ember', 8, 'glaze'),
          makeSampleCard('n14m_3', 'ember', 8),
          makeSampleCard('n14m_4', 'ember', 5),
          makeSampleCard('n14m_5', 'ember', 5),
        ],
      ],
      held: [makeSampleCard('n14m_h1', 'frost', 4), makeSampleCard('n14m_h2', 'thunder', 6)],
      inkDrops: 120,
    },
    {
      night: 14,
      label: '第 14 夜（高胡天花板 · 断弦清手 + 2 琉璃葫芦）',
      bossHpAnchor: THOUSAND_LANTERNS_MAX_HP,
      bossSingleHitCapFrac: THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
      normalMobHpAnchor: 2_100,
      manualLevel: 6,
      wicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 18 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
      ],
      hands: [
        [
          makeSampleCard('n14_1', 'ember', 9, 'gold_wax'),
          makeSampleCard('n14_2', 'ember', 9, 'cinnabar'),
          makeSampleCard('n14_3', 'ember', 9, 'glaze'),
          makeSampleCard('n14_4', 'ember', 7, 'cinnabar'),
          makeSampleCard('n14_5', 'ember', 7, 'glaze'),
        ],
      ],
      held: [],
      inkDrops: 150,
    },
    {
      night: 20,
      label: '第 20 夜（Boss 墨海之主 · 5 纯烬满配终局）',
      bossHpAnchor: INK_SEA_LORD_MAX_HP,
      bossSingleHitCapFrac: INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
      normalMobHpAnchor: 14_500,
      manualLevel: 10,
      wicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 35 },
      ],
      hands: [
        [
          makeSampleCard('n20_1', 'ember', 10, 'cinnabar'),
          makeSampleCard('n20_2', 'ember', 9, 'cinnabar'),
          makeSampleCard('n20_3', 'ember', 8, 'glaze'),
          makeSampleCard('n20_4', 'ember', 7, 'glaze'),
          makeSampleCard('n20_5', 'ember', 6, 'glaze'),
        ],
      ],
      held: [makeSampleCard('n20_h', 'ember', 3)],
      inkDrops: 200,
    },
  ];

  // 运行时断言检查点中所有灯芯 ID 均存在于 catalog（永绝幽灵 ID）
  const assertAllWicksExist = (wicks: readonly WickState[], scope: string): void => {
    for (const w of wicks) {
      if (!catalog[w.id]) {
        throw new Error(`runWickPowerScan(${scope}): unknown wick id "${w.id}"`);
      }
    }
  };

  const nightCheckpoints: NightProgressionCheckpoint[] = checkpointConfigs.map((cp, idx) => {
    assertAllWicksExist(cp.wicks, cp.label);
    const scores = cp.hands.map((h, hIdx) => {
      const ev = evaluateHand(h);
      const res = scoreHand(ev, {
        handLevels: makeUniformManualLevels(cp.manualLevel),
        handStatsTable: HAND_BASE_STATS,
        wicks: cp.wicks,
        wickCatalog: catalog,
        sectCatalog: SECTS,
        heldCards: cp.held,
        handSizeBeforeCast: h.length + cp.held.length,
        inkDrops: cp.inkDrops,
        burnedThisNight: 6,
        missingHpPct: 30,
        nightNumber: cp.night,
        isBossNight: cp.bossHpAnchor !== null,
        deckCards: standardDeck,
        totalDeckSize: 40,
        rng: new SeededRng(`${seed}:cp:${idx}:${hIdx}`),
      });
      return res.finalScore;
    });
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    const max = Math.max(...scores);
    const singleHitCapFrac = cp.bossSingleHitCapFrac ?? PAPER_JUDGE_SINGLE_HIT_CAP_FRAC;
    const cappedBossDamage =
      cp.bossHpAnchor !== null && avg > 0
        ? Math.min(cp.bossHpAnchor * singleHitCapFrac, avg * SPELL_SCORE_DAMAGE_SCALE)
        : 0;
    return {
      night: cp.night,
      label: cp.label,
      wickIds: cp.wicks.map((w) => w.id),
      bossHpAnchor: cp.bossHpAnchor,
      normalMobHpAnchor: cp.normalMobHpAnchor,
      avgSingleCastScore: avg,
      maxSingleCastScore: max,
      castsToKillBoss:
        cp.bossHpAnchor !== null && cappedBossDamage > 0
          ? Number((cp.bossHpAnchor / cappedBossDamage).toFixed(1))
          : null,
    };
  });

  // --- C. 第 20 夜 5 纯门 vs 3+3 (青瓷脆 / 寒砚对照) vs 3+2+2 (2 并蒂) 防膨胀横评 ---
  const endgameLevels = makeUniformManualLevels(10);
  const pureEmberHands: readonly (readonly Card[])[] = [
    // 纯烬同元素 / 纯烬葫芦（带同等 2 朱砂 + 3 琉璃蜡封配置，保证公平对照）
    [
      makeSampleCard('pe1', 'ember', 10, 'cinnabar'),
      makeSampleCard('pe2', 'ember', 9, 'cinnabar'),
      makeSampleCard('pe3', 'ember', 7, 'glaze'),
      makeSampleCard('pe4', 'ember', 5, 'glaze'),
      makeSampleCard('pe5', 'ember', 3, 'glaze'),
    ],
    [
      makeSampleCard('pe6', 'ember', 9, 'cinnabar'),
      makeSampleCard('pe7', 'ember', 9, 'cinnabar'),
      makeSampleCard('pe8', 'ember', 9, 'glaze'),
      makeSampleCard('pe9', 'ember', 7, 'glaze'),
      makeSampleCard('pe10', 'ember', 7, 'glaze'),
    ],
  ];

  const steamFusionHands: readonly (readonly Card[])[] = [
    // 烬+霜 3+2 葫芦（触发蒸汽爆，同等 2 朱砂 + 3 琉璃蜡封配置）
    [
      makeSampleCard('sf1', 'ember', 9, 'cinnabar'),
      makeSampleCard('sf2', 'ember', 9, 'cinnabar'),
      makeSampleCard('sf3', 'frost', 9, 'glaze'),
      makeSampleCard('sf4', 'frost', 7, 'glaze'),
      makeSampleCard('sf5', 'ember', 7, 'glaze'),
    ],
    // 烬+霜 3+2 顺子（触发蒸汽爆）
    [
      makeSampleCard('sf6', 'ember', 6, 'cinnabar'),
      makeSampleCard('sf7', 'ember', 7, 'cinnabar'),
      makeSampleCard('sf8', 'frost', 8, 'glaze'),
      makeSampleCard('sf9', 'frost', 9, 'glaze'),
      makeSampleCard('sf10', 'ember', 10, 'glaze'),
    ],
  ];

  const archetypes: readonly {
    readonly id: DualSectArchetypeBenchmark['id'];
    readonly name: string;
    readonly wicks: readonly WickState[];
    readonly hands: readonly (readonly Card[])[];
    readonly held: readonly Card[];
    readonly note: string;
  }[] = [
    {
      id: 'pure_5_ember',
      name: '5 纯烬门（燃灰窑满编）',
      wicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 30 },
      ],
      hands: pureEmberHands,
      held: [makeSampleCard('he1', 'ember', 4)],
      note: '吃满 5 烬终极共鸣 (+14倍 ×2.1) + 燃灰窑(6燃尽 +12倍) + 红莲灯芯(×2.8)',
    },
    {
      id: 'dual_3_3_steam_winter_ink',
      name: '3烬 + 3霜 融合流（1 并蒂 + 寒砚常规）',
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      ],
      hands: steamFusionHands,
      held: [makeSampleCard('hf1', 'frost', 3), makeSampleCard('hf2', 'frost', 5)],
      note: '激活 3烬+3霜双共鸣 + 寒砚筹码流（对照组：检验不含青瓷脆时的常规 3+3）',
    },
    {
      id: 'dual_3_3_steam_celadon',
      name: '3烬 + 3霜 融合流（1 并蒂 + 青瓷脆琉璃）',
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      ],
      hands: steamFusionHands,
      held: [makeSampleCard('hf1', 'frost', 3), makeSampleCard('hf2', 'frost', 5)],
      note: (() => {
        const mult = catalog['wick_celadon_glaze']?.scoringRules?.[0]?.mulMult ?? 1.15;
        const cubed = Number((mult ** 3).toFixed(2));
        return `3张琉璃叠加青瓷脆(×${mult}³=×${cubed})，检验高风险琉璃构筑相对纯 5 门区间`;
      })(),
    },
    {
      id: 'dual_3_2_2_double_twin',
      name: '3烬 + 2霜 + 2雷（2 专属并蒂 + 青瓷脆）',
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      ],
      hands: steamFusionHands,
      held: [makeSampleCard('hf3', 'frost', 4)],
      note: 'boundElement 拦截未含雷成牌的 2雷白嫖，且双并蒂互斥绑定不叠乘',
    },
  ];

  let pure5Avg = 1;
  const rawArchetypeResults = archetypes.map((arch, aIdx) => {
    assertAllWicksExist(arch.wicks, arch.name);
    const scores: number[] = [];
    let lastActiveSects: string[] = [];
    for (let hIdx = 0; hIdx < arch.hands.length; hIdx++) {
      const ev = evaluateHand(arch.hands[hIdx]!);
      const res = scoreHand(ev, {
        handLevels: endgameLevels,
        handStatsTable: HAND_BASE_STATS,
        wicks: arch.wicks,
        wickCatalog: catalog,
        sectCatalog: SECTS,
        heldCards: arch.held,
        inkDrops: 200,
        burnedThisNight: 6,
        thunderChainsContext: 4,
        nightNumber: 20,
        isBossNight: true,
        deckCards: standardDeck,
        totalDeckSize: 40,
        rng: new SeededRng(`${seed}:arch:${aIdx}:${hIdx}`),
      });
      scores.push(res.finalScore);
      lastActiveSects = res.activeSectBonuses.map(
        (b) => `${b.sectId}:${b.tier.requiredCount}`,
      );
    }
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    const max = Math.max(...scores);
    if (arch.id === 'pure_5_ember') {
      pure5Avg = Math.max(1, avg);
    }
    return {
      id: arch.id,
      name: arch.name,
      wickIds: arch.wicks.map((w) => w.id),
      activeSects: lastActiveSects,
      avgSingleCastScore: avg,
      maxSingleCastScore: max,
      note: arch.note,
    };
  });

  const dualSectComparison: DualSectArchetypeBenchmark[] = rawArchetypeResults.map((r) => ({
    ...r,
    ratioVsPure5: Number((r.avgSingleCastScore / pure5Avg).toFixed(2)),
  }));

  return {
    seed,
    nightCheckpoints,
    dualSectComparison,
    m1CoreEntries,
    allWickEntries,
    overpoweredWickIds,
    underpoweredWickIds,
  };
}

/**
 * 3. 一键执行完整平衡蒙特卡洛套件（节奏矩阵 + 乘算曲线与 40 灯芯强弱扫描）。
 */
export function runFullBalanceAnalysis(
  seed: string | number = 'inkwick-balance-report-v1',
  nightsPerScenario = 200,
): FullBalanceReport {
  const strategies: readonly RhythmBotStrategy[] = ['fast_pair', 'greedy_big', 'balanced'];
  const openings = [0, 4] as const;
  const durations = [45, 60] as const;

  const rhythmMatrix: NightRhythmSummary[] = [];
  for (const durationSec of durations) {
    for (const openingDrawCount of openings) {
      for (const strategy of strategies) {
        rhythmMatrix.push(
          simulateNightCardRhythm({
            nights: nightsPerScenario,
            durationSec,
            openingDrawCount,
            strategy,
            seed: `${seed}:${durationSec}:${openingDrawCount}:${strategy}`,
          }),
        );
      }
    }
  }

  const powerScan = runWickPowerScan(seed);

  return {
    rhythmMatrix,
    powerScan,
  };
}

/**
 * 4. 将完整蒙特卡洛探针报告渲染为可直接贴入 `docs/BALANCE.md` 的 Markdown 表格。
 */
export function formatBalanceReportMarkdown(report: FullBalanceReport): string {
  const lines: string[] = [];

  lines.push('# 《墨烛牌局》蒙特卡洛平衡探针报告');
  lines.push('');
  lines.push('## 1. 单夜实时出牌节奏（openingDrawCount = 0 vs 4）');
  lines.push('');
  lines.push(
    '| 时长 | 起手牌 | 策略 | 均出牌/夜 (目标 6–10) | 溢出燃尽率 (目标 <25%) | 首发出牌(s) | 融合率 | 均单发分 |',
  );
  lines.push('|---:|---:|---|---:|---:|---:|---:|---:|');
  for (const r of report.rhythmMatrix) {
    lines.push(
      `| ${r.durationSec}s | ${r.openingDrawCount} | ${r.strategy} | ${r.avgCastsPerNight.toFixed(2)} | ${(r.burnoutRate * 100).toFixed(1)}% | ${r.avgFirstCastTimeSec.toFixed(2)}s | ${(r.fusionRate * 100).toFixed(1)}% | ${r.avgScorePerCast} |`,
    );
  }

  lines.push('');
  lines.push('## 2. 第 1 / 7 / 14 / 20 夜乘算曲线与 Boss 锚点对照');
  lines.push('');
  lines.push('| 夜数 | 阶段构筑 | 普怪 HP | Boss HP | 均单发分 | 最高单发分 | 击杀 Boss 发数 |');
  lines.push('|---:|---|---:|---:|---:|---:|---:|');
  for (const cp of report.powerScan.nightCheckpoints) {
    lines.push(
      `| 第 ${cp.night} 夜 | ${cp.label} | ${cp.normalMobHpAnchor} | ${cp.bossHpAnchor ?? '—'} | ${cp.avgSingleCastScore.toLocaleString('en-US')} | ${cp.maxSingleCastScore.toLocaleString('en-US')} | ${cp.castsToKillBoss ?? '—'} |`,
    );
  }

  lines.push('');
  lines.push('## 3. 第 20 夜终局横评：5 纯门 vs 3+3 (1 并蒂) vs 3+2+2 (2 并蒂)');
  lines.push('');
  lines.push('| 构筑 | 实际生效门派 | 均单发分 | 最高单发分 | 相对 5 纯门比值 | 说明 |');
  lines.push('|---|---|---:|---:|---:|---|');
  for (const arch of report.powerScan.dualSectComparison) {
    lines.push(
      `| ${arch.name} | ${arch.activeSects.join(', ') || '无'} | ${arch.avgSingleCastScore.toLocaleString('en-US')} | ${arch.maxSingleCastScore.toLocaleString('en-US')} | ${arch.ratioVsPure5.toFixed(2)}× | ${arch.note} |`,
    );
  }

  lines.push('');
  lines.push('## 4. M1 核心 10 灯芯单槽等效提升倍数（liftRatio）');
  lines.push('');
  lines.push('| 灯芯 | ID | 门派 | 稀有度 | 价格 | 单槽提升 | 类型 | 判定 |');
  lines.push('|---|---|---|---|---:|---:|---|---|');
  for (const e of report.powerScan.m1CoreEntries) {
    lines.push(
      `| ${e.name} | \`${e.id}\` | ${e.sect} | ${e.rarity} | ${e.price} | ${e.liftRatio.toFixed(2)}× | ${e.roleTag} | ${e.flag} |`,
    );
  }

  lines.push('');
  lines.push('## 5. 全 40 灯芯异常告警摘要');
  lines.push('');
  lines.push(
    `- 超模告警 (lift > ${OVERPOWERED_LIFT_THRESHOLD}×)：${report.powerScan.overpoweredWickIds.length > 0 ? report.powerScan.overpoweredWickIds.join(', ') : '无'}`,
  );
  lines.push(
    `- 偏弱告警 (非工具类 lift < ${UNDERPOWERED_LIFT_THRESHOLD}×)：${report.powerScan.underpoweredWickIds.length > 0 ? report.powerScan.underpoweredWickIds.join(', ') : '无'}`,
  );

  return lines.join('\n');
}

// ============================================================================
// 5. 牌局决策张力与参数矩阵扫描器（起手牌数 × 摸牌间隔 × 手牌上限 × 3 策略）
// ============================================================================

export type DecisionTensionStrategy = 'panic_cast' | 'cast_pair_now' | 'wait_one_more';

export type BurnoutRuleMode = 'burn_oldest' | 'pause_draw_at_limit';

export interface DecisionTensionOptions {
  /** 每个 (起手 × 摸牌间隔 × 手牌上限 × 策略) 单元模拟夜数，默认 300 */
  readonly nightsPerCell?: number;
  /** 单夜时长（秒），默认 45（第 1–10 夜实战节奏基准） */
  readonly durationSec?: number;
  /** 施放冷却（秒），默认 1.0 */
  readonly castCooldownSec?: number;
  /** 轴 1：开局起手张数，默认 [0, 4, 5] */
  readonly openingDrawCounts?: readonly number[];
  /** 轴 2：摸牌间隔（秒），默认 [1.8, 2.0, 2.2, 2.5] */
  readonly drawIntervalsSec?: readonly number[];
  /** 轴 3：手牌上限，默认 [7, 8, 9] */
  readonly handLimits?: readonly number[];
  /** 燃尽规则模式：burn_oldest（现行满手烧最旧牌）或 pause_draw_at_limit（满手暂停摸牌） */
  readonly burnoutRule?: BurnoutRuleMode;
  /** 是否启用实时走位躲避窗口 + 选牌操作耗时模型（三策略同源同随机流），默认 true */
  readonly enableCombatAttentionModel?: boolean;
  /** 是否附加冷却与燃尽规则敏感性探针，默认 true */
  readonly includeSensitivityProbe?: boolean;
  /** 随机种子 */
  readonly seed?: string | number;
}

export interface HandSizeProbabilityRow {
  readonly handSize: number;
  readonly highCardOnlyRate: number;
  readonly pairPlusRate: number;
  readonly twoPairPlusRate: number;
  readonly straightOrFlushPlusRate: number;
  readonly fusionAvailableRate: number;
}

export interface DecisionTensionRow {
  readonly openingDrawCount: number;
  readonly drawIntervalSec: number;
  readonly handLimit: number;
  readonly castCooldownSec: number;
  readonly burnoutRule: BurnoutRuleMode;
  readonly strategy: DecisionTensionStrategy;
  readonly nightsSimulated: number;
  readonly highCardRate: number;
  readonly pairPlusRate: number;
  readonly bigHandRate: number;
  readonly fusionRate: number;
  readonly avgCastsPerNight: number;
  readonly avgDrawnPerNight: number;
  readonly avgBurnedPerNight: number;
  /** 溢出燃尽占总摸牌（含起手牌）之比，红线 < 0.25 */
  readonly burnoutRate: number;
  /** 时间加权稳态平均手牌数 */
  readonly avgSteadyHandSize: number;
  readonly avgFirstCastTimeSec: number;
  readonly avgScorePerCast: number;
  readonly avgTotalNightScore: number;
  /** 计入 ELEMENT_META / FUSION_META 法术系数后的单夜等效总伤 */
  readonly avgEffectiveNightDamage: number;
  /** 单夜等效每秒法术伤害（avgEffectiveNightDamage / durationSec） */
  readonly avgEffectiveDps: number;
}

export interface DecisionTensionComparison {
  readonly openingDrawCount: number;
  readonly drawIntervalSec: number;
  readonly handLimit: number;
  readonly panicCast: DecisionTensionRow;
  readonly castPairNow: DecisionTensionRow;
  readonly waitOneMore: DecisionTensionRow;
  /** wait_one_more / cast_pair_now 单夜等效总伤比（>1 表示蓄力有正向收益） */
  readonly waitVsPairDamageRatio: number;
  /** wait_one_more - cast_pair_now 燃尽率差值（>0 表示蓄力伴随真实燃尽风险） */
  readonly waitVsPairBurnoutDelta: number;
  /** wait_one_more - cast_pair_now 大牌占比（两对+）增量 */
  readonly waitVsPairBigHandGain: number;
  /** wait_one_more - cast_pair_now 均单夜出牌数变化 */
  readonly waitVsPairCastDelta: number;
  /** 是否同时满足所有手感红线与决策张力甜点 */
  readonly meetsGuardrails: boolean;
  /** 0–100 综合甜点评分（用于排序推荐最优参数） */
  readonly tensionScore: number;
}

export interface CooldownBurnoutSensitivityRow {
  readonly label: string;
  readonly castCooldownSec: number;
  readonly burnoutRule: BurnoutRuleMode;
  readonly castPairNow: DecisionTensionRow;
  readonly waitOneMore: DecisionTensionRow;
  readonly waitVsPairDamageRatio: number;
  readonly waitVsPairBurnoutDelta: number;
}

export interface DecisionTensionReport {
  readonly seed: string | number;
  readonly durationSec: number;
  readonly nightsPerCell: number;
  readonly handSizeProbabilities: readonly HandSizeProbabilityRow[];
  readonly rows: readonly DecisionTensionRow[];
  readonly comparisons: readonly DecisionTensionComparison[];
  readonly recommendedConfigs: readonly DecisionTensionComparison[];
  readonly sensitivityAnchor: {
    readonly openingDrawCount: number;
    readonly drawIntervalSec: number;
    readonly handLimit: number;
  } | null;
  readonly cooldownAndBurnoutSensitivity: readonly CooldownBurnoutSensitivityRow[];
}

const DEFAULT_OPENING_DRAWS: readonly number[] = [0, 4, 5];
const DEFAULT_DRAW_INTERVALS: readonly number[] = [1.8, 2.0, 2.2, 2.5];
const DEFAULT_HAND_LIMITS: readonly number[] = [7, 8, 9];
const TENSION_STRATEGIES: readonly DecisionTensionStrategy[] = [
  'panic_cast',
  'cast_pair_now',
  'wait_one_more',
];
const EVENT_EPS = 1e-9;
/** 急打保命型超时保底阈值（秒），与模拟主循环共用同一常量避免浮点边界偏差 */
const PANIC_TIMEOUT_SEC = 2.2;

// 复用零分配暂存桶，避免 32,400 夜蒙特卡洛热循环中数百万次短生命周期数组分配
const SCRATCH_BY_RANK: number[][] = Array.from({ length: 11 }, () => []);
const SCRATCH_BY_ELEMENT: Record<ElementType, number[]> = {
  ember: [],
  frost: [],
  thunder: [],
  shadow: [],
};
const SCRATCH_PAIR_RANKS: number[] = [];
const SCRATCH_EL_BY_RANK: number[] = Array(11).fill(-1);

function roundNum(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * 检查一组索引对应的成牌是否能触发默认双元融合（≥2 种元素各至少 2 张）。
 */
function indicesTriggerFusion(hand: readonly Card[], indices: readonly number[]): boolean {
  let ember = 0;
  let frost = 0;
  let thunder = 0;
  let shadow = 0;
  for (let i = 0; i < indices.length; i++) {
    const el = hand[indices[i]!]!.element;
    if (el === 'ember') ember += 1;
    else if (el === 'frost') frost += 1;
    else if (el === 'thunder') thunder += 1;
    else shadow += 1;
  }
  let qualifying = 0;
  if (ember >= 2) qualifying += 1;
  if (frost >= 2) qualifying += 1;
  if (thunder >= 2) qualifying += 1;
  if (shadow >= 2) qualifying += 1;
  return qualifying >= 2;
}

/**
 * 融合感知版 O(N) 最高牌型候选选择器：
 * 在保持与 `findBestCandidateInHand` 同等速度的前提下，于两对 / 顺子 / 葫芦存在多种选法时优先选取可触发双元融合的组合。
 */
function findBestCandidateFusionAware(hand: readonly Card[]): CandidateHand | null {
  const n = hand.length;
  if (n === 0) return null;

  const byRank = SCRATCH_BY_RANK;
  for (let r = 1; r <= 10; r++) {
    byRank[r]!.length = 0;
  }
  const byElement = SCRATCH_BY_ELEMENT;
  byElement.ember.length = 0;
  byElement.frost.length = 0;
  byElement.thunder.length = 0;
  byElement.shadow.length = 0;

  for (let i = 0; i < n; i++) {
    const c = hand[i]!;
    byRank[c.rank]!.push(i);
    byElement[c.element].push(i);
  }

  // 1. 五条
  for (let r = 10; r >= 1; r--) {
    if (byRank[r]!.length >= 5) {
      return { handType: 'five_of_a_kind', indices: byRank[r]!.slice(0, 5), priority: 9 };
    }
  }

  // 2. 同元素顺子
  for (const el of ELEMENTS) {
    const idxs = byElement[el];
    if (idxs.length < 5) continue;
    const elByRank = SCRATCH_EL_BY_RANK;
    for (let r = 1; r <= 10; r++) elByRank[r] = -1;
    for (const idx of idxs) {
      const r = hand[idx]!.rank;
      if (elByRank[r] === -1) elByRank[r] = idx;
    }
    for (let high = 10; high >= 5; high--) {
      if (
        elByRank[high] !== -1 &&
        elByRank[high - 1] !== -1 &&
        elByRank[high - 2] !== -1 &&
        elByRank[high - 3] !== -1 &&
        elByRank[high - 4] !== -1
      ) {
        const picked = [
          elByRank[high - 4]!,
          elByRank[high - 3]!,
          elByRank[high - 2]!,
          elByRank[high - 1]!,
          elByRank[high]!,
        ].sort((a, b) => a - b);
        return { handType: 'straight_flush', indices: picked, priority: 8 };
      }
    }
  }

  // 3. 四条
  for (let r = 10; r >= 1; r--) {
    if (byRank[r]!.length >= 4) {
      return { handType: 'four_of_a_kind', indices: byRank[r]!.slice(0, 4), priority: 7 };
    }
  }

  // 4. 葫芦（有多个对子可选时优先挑能与三条构成 2+2 融合的对子）
  let bestTripleRank = 0;
  const pairRanks = SCRATCH_PAIR_RANKS;
  pairRanks.length = 0;
  for (let r = 10; r >= 1; r--) {
    const len = byRank[r]!.length;
    if (len >= 3 && bestTripleRank === 0) {
      bestTripleRank = r;
    } else if (len >= 2) {
      pairRanks.push(r);
    }
  }
  if (bestTripleRank > 0 && pairRanks.length > 0) {
    const triple = byRank[bestTripleRank]!.slice(0, 3);
    let chosenPair = byRank[pairRanks[0]!]!.slice(0, 2);
    for (let i = 0; i < pairRanks.length; i++) {
      const candPair = byRank[pairRanks[i]!]!.slice(0, 2);
      if (indicesTriggerFusion(hand, [...triple, ...candPair])) {
        chosenPair = candPair;
        break;
      }
    }
    const picked = [...triple, ...chosenPair].sort((a, b) => a - b);
    return { handType: 'full_house', indices: picked, priority: 6 };
  }

  // 5. 顺子（点数窗口内有多张同点牌时贪心选可促成双元 2+2 融合的花色）
  for (let high = 10; high >= 5; high--) {
    if (
      byRank[high]!.length > 0 &&
      byRank[high - 1]!.length > 0 &&
      byRank[high - 2]!.length > 0 &&
      byRank[high - 3]!.length > 0 &&
      byRank[high - 4]!.length > 0
    ) {
      const slots = [
        byRank[high - 4]!,
        byRank[high - 3]!,
        byRank[high - 2]!,
        byRank[high - 1]!,
        byRank[high]!,
      ];
      // 先统计 5 个点数位上的元素可用频次，优先选择高频元素促成 2+2 融合
      const elFreq: Record<ElementType, number> = {
        ember: 0,
        frost: 0,
        thunder: 0,
        shadow: 0,
      };
      for (let s = 0; s < 5; s++) {
        for (let j = 0; j < slots[s]!.length; j++) {
          elFreq[hand[slots[s]![j]!]!.element] += 1;
        }
      }
      const picked: number[] = [];
      const chosenCounts: Record<ElementType, number> = {
        ember: 0,
        frost: 0,
        thunder: 0,
        shadow: 0,
      };
      for (let s = 0; s < 5; s++) {
        const candidates = slots[s]!;
        let bestIdx = candidates[0]!;
        let bestWeight = -1;
        for (let j = 0; j < candidates.length; j++) {
          const idx = candidates[j]!;
          const el = hand[idx]!.element;
          // 恰好把某元素凑到第 2 张权值最高
          const weight =
            chosenCounts[el] === 1 ? 100 + elFreq[el] : chosenCounts[el] === 0 ? 10 + elFreq[el] : 1;
          if (weight > bestWeight) {
            bestWeight = weight;
            bestIdx = idx;
          }
        }
        picked.push(bestIdx);
        chosenCounts[hand[bestIdx]!.element] += 1;
      }
      picked.sort((a, b) => a - b);
      return { handType: 'straight', indices: picked, priority: 5 };
    }
  }

  // 6. 同元素
  let bestFlushIndices: number[] | null = null;
  let bestFlushSum = -1;
  for (const el of ELEMENTS) {
    const idxs = byElement[el];
    if (idxs.length >= 5) {
      const sorted = idxs.slice().sort((a, b) => hand[b]!.rank - hand[a]!.rank).slice(0, 5);
      let sum = 0;
      for (let i = 0; i < sorted.length; i++) {
        sum += hand[sorted[i]!]!.rank;
      }
      if (sum > bestFlushSum) {
        bestFlushSum = sum;
        bestFlushIndices = sorted.sort((a, b) => a - b);
      }
    }
  }
  if (bestFlushIndices) {
    return { handType: 'flush', indices: bestFlushIndices, priority: 4 };
  }

  // 7. 三条
  if (bestTripleRank > 0) {
    return { handType: 'three_of_a_kind', indices: byRank[bestTripleRank]!.slice(0, 3), priority: 3 };
  }

  // 8. 两对（若手牌有 ≥3 对，优先选取触发双元融合的两对）
  if (pairRanks.length >= 2) {
    let bestPicked = [
      ...byRank[pairRanks[0]!]!.slice(0, 2),
      ...byRank[pairRanks[1]!]!.slice(0, 2),
    ].sort((a, b) => a - b);
    if (pairRanks.length >= 3 && !indicesTriggerFusion(hand, bestPicked)) {
      outer: for (let i = 0; i < pairRanks.length; i++) {
        for (let j = i + 1; j < pairRanks.length; j++) {
          const cand = [
            ...byRank[pairRanks[i]!]!.slice(0, 2),
            ...byRank[pairRanks[j]!]!.slice(0, 2),
          ].sort((a, b) => a - b);
          if (indicesTriggerFusion(hand, cand)) {
            bestPicked = cand;
            break outer;
          }
        }
      }
    }
    return { handType: 'two_pair', indices: bestPicked, priority: 2 };
  }

  // 9. 对子
  if (pairRanks.length === 1) {
    return { handType: 'pair', indices: byRank[pairRanks[0]!]!.slice(0, 2), priority: 1 };
  }

  // 10. 散牌
  let bestIdx = 0;
  for (let i = 1; i < n; i++) {
    if (hand[i]!.rank > hand[bestIdx]!.rank) {
      bestIdx = i;
    }
  }
  return { handType: 'high_card', indices: [bestIdx], priority: 0 };
}

/**
 * 判断手牌是否处于「差一张凑大牌」的听牌态（4 张同元素 或 5 点连续窗口内已有 4 个不同点数）。
 */
function hasFourToBigDraw(hand: readonly Card[]): boolean {
  let ember = 0;
  let frost = 0;
  let thunder = 0;
  let shadow = 0;
  let rankMask = 0;

  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    rankMask |= 1 << c.rank;
    if (c.element === 'ember') ember += 1;
    else if (c.element === 'frost') frost += 1;
    else if (c.element === 'thunder') thunder += 1;
    else shadow += 1;
  }

  if (ember >= 4 || frost >= 4 || thunder >= 4 || shadow >= 4) {
    return true;
  }

  // 6 段顺子窗口 [1..5] 到 [6..10]
  for (let low = 1; low <= 6; low++) {
    let present = 0;
    for (let r = low; r < low + 5; r++) {
      if ((rankMask & (1 << r)) !== 0) {
        present += 1;
      }
    }
    if (present >= 4) {
      return true;
    }
  }

  return false;
}

function getSelectionLatencySec(cardCount: number, strategy: DecisionTensionStrategy): number {
  if (strategy === 'panic_cast') {
    return cardCount <= 1 ? 0.25 : 0.4;
  }
  if (cardCount <= 1) return 0.35;
  if (cardCount === 2) return 0.5;
  if (cardCount === 3) return 0.65;
  return 0.85;
}

interface TensionCastChoice {
  readonly handType: HandType;
  readonly scoringIndices: readonly number[];
  readonly removeIndices: readonly number[];
}

function padOldestJunkFast(
  handLength: number,
  scoringIdx: number,
  maxTotal: number,
): number[] {
  const out: number[] = [scoringIdx];
  for (let i = 0; i < handLength && out.length < maxTotal; i++) {
    if (i !== scoringIdx) {
      out.push(i);
    }
  }
  out.sort((a, b) => a - b);
  return out;
}

function chooseDecisionTensionChoice(
  hand: readonly Card[],
  strategy: DecisionTensionStrategy,
  handLimit: number,
  timeSinceLastCast: number,
  inDangerWindow: boolean,
): TensionCastChoice | null {
  const best = findBestCandidateFusionAware(hand);
  if (!best) return null;

  switch (strategy) {
    case 'panic_cast': {
      // 模拟斗场当前 KiteBot / AggressiveBot（高压急打）：
      // 有对子立打；一旦敌人近身（inDangerWindow）或超过 2.2s 未施放或满手，即便散牌也立刻出手保命
      if (best.priority >= HAND_PRIORITY.pair) {
        return { handType: best.handType, scoringIndices: best.indices, removeIndices: best.indices };
      }
      if (inDangerWindow || timeSinceLastCast >= PANIC_TIMEOUT_SEC - EVENT_EPS || hand.length >= handLimit) {
        return { handType: best.handType, scoringIndices: best.indices, removeIndices: best.indices };
      }
      return null;
    }

    case 'cast_pair_now': {
      // 守纪律对子即打型：绝不主动打散牌，有对子及以上立刻出；仅在满手卡死时携废牌清手 3 张
      if (best.priority >= HAND_PRIORITY.pair) {
        return { handType: best.handType, scoringIndices: best.indices, removeIndices: best.indices };
      }
      if (hand.length >= handLimit) {
        return {
          handType: 'high_card',
          scoringIndices: best.indices,
          removeIndices: padOldestJunkFast(hand.length, best.indices[0]!, Math.min(3, hand.length)),
        };
      }
      return null;
    }

    case 'wait_one_more': {
      // 再等一张蓄力型：两对/三条/大牌立出；
      // 若仅持对子且剩余空位 >= 2 则蓄力等牌；若仅剩 1 空位但正听 4 张同元素/顺子则冒险赌最后一张；
      // 到达临界满手或无听牌且仅剩 1 空位时果断打出
      if (best.priority >= HAND_PRIORITY.two_pair) {
        return { handType: best.handType, scoringIndices: best.indices, removeIndices: best.indices };
      }
      if (best.priority === HAND_PRIORITY.pair) {
        const freeSlots = handLimit - hand.length;
        if (freeSlots >= 2) {
          return null;
        }
        if (freeSlots === 1 && hasFourToBigDraw(hand)) {
          return null;
        }
        return { handType: best.handType, scoringIndices: best.indices, removeIndices: best.indices };
      }
      if (hand.length >= handLimit) {
        return {
          handType: 'high_card',
          scoringIndices: best.indices,
          removeIndices: padOldestJunkFast(hand.length, best.indices[0]!, Math.min(3, hand.length)),
        };
      }
      return null;
    }
  }
}

/**
 * 零分配快速单发结算（与 `evaluateHand` + `scoreHand` 0灯芯/Lv1 严格数学等价）：
 * 计算成牌总分、是否触发双元融合与法术等效倍率。
 */
function scoreChoiceFast(
  hand: readonly Card[],
  choice: TensionCastChoice,
): { castScore: number; effectiveDamage: number; hasFusion: boolean } {
  const scoring = choice.scoringIndices;
  let rankSum = 0;

  let cEmber = 0;
  let cFrost = 0;
  let cThunder = 0;
  let cShadow = 0;
  let sEmber = 0;
  let sFrost = 0;
  let sThunder = 0;
  let sShadow = 0;
  let fEmber = 99;
  let fFrost = 99;
  let fThunder = 99;
  let fShadow = 99;

  for (let i = 0; i < scoring.length; i++) {
    const card = hand[scoring[i]!]!;
    rankSum += card.rank;
    const el = card.element;
    if (el === 'ember') {
      cEmber += 1;
      sEmber += card.rank;
      if (fEmber === 99) fEmber = i;
    } else if (el === 'frost') {
      cFrost += 1;
      sFrost += card.rank;
      if (fFrost === 99) fFrost = i;
    } else if (el === 'thunder') {
      cThunder += 1;
      sThunder += card.rank;
      if (fThunder === 99) fThunder = i;
    } else {
      cShadow += 1;
      sShadow += card.rank;
      if (fShadow === 99) fShadow = i;
    }
  }

  // 判定默认 2+2 双元素融合（最多 2 种元素 >= 2，因为成牌最多 5 张）
  let fusionElA: ElementType | null = null;
  let fusionElB: ElementType | null = null;
  if (cEmber >= 2) fusionElA = 'ember';
  if (cFrost >= 2) {
    if (!fusionElA) fusionElA = 'frost';
    else fusionElB = 'frost';
  }
  if (cThunder >= 2) {
    if (!fusionElA) fusionElA = 'thunder';
    else fusionElB = 'thunder';
  }
  if (cShadow >= 2) {
    if (!fusionElA) fusionElA = 'shadow';
    else fusionElB = 'shadow';
  }

  const stats = HAND_BASE_STATS[choice.handType];
  const powerMult = resolveHandPowerMult(
    choice.handType,
    choice.removeIndices.length,
    stats.handPowerMult,
  );
  const effectiveMult = Math.max(1, stats.baseMult * powerMult);
  const castScore = Math.round((stats.baseChips + rankSum) * effectiveMult);

  if (fusionElA && fusionElB) {
    const fusion = resolveFusionType(fusionElA, fusionElB)!;
    const spellMult = FUSION_META[fusion].spellMultiplier;
    return { castScore, effectiveDamage: castScore * spellMult, hasFusion: true };
  }

  // 单元素主元素判定：先比出现张数，再比点数之和，再比最靠左出现位置
  let primary: ElementType = 'ember';
  let bestCount = cEmber;
  let bestSum = sEmber;
  let bestFirst = fEmber;

  if (
    cFrost > bestCount ||
    (cFrost === bestCount &&
      (sFrost > bestSum || (sFrost === bestSum && fFrost < bestFirst)))
  ) {
    primary = 'frost';
    bestCount = cFrost;
    bestSum = sFrost;
    bestFirst = fFrost;
  }
  if (
    cThunder > bestCount ||
    (cThunder === bestCount &&
      (sThunder > bestSum || (sThunder === bestSum && fThunder < bestFirst)))
  ) {
    primary = 'thunder';
    bestCount = cThunder;
    bestSum = sThunder;
    bestFirst = fThunder;
  }
  if (
    cShadow > bestCount ||
    (cShadow === bestCount &&
      (sShadow > bestSum || (sShadow === bestSum && fShadow < bestFirst)))
  ) {
    primary = 'shadow';
  }

  const spellMult = ELEMENT_META[primary].spellMultiplier;
  return { castScore, effectiveDamage: castScore * spellMult, hasFusion: false };
}

/**
 * 统计标准 40 张牌组在手牌数 1..9 时的成牌概率阶梯（纯确定性蒙特卡洛，用于直观解释散牌成因）。
 */
export function computeHandSizeProbabilities(
  samplesPerSize = 2500,
  seed: string | number = 'inkwick-hand-size-probs-v1',
): HandSizeProbabilityRow[] {
  const baseDeck = createInitialDeck();
  const rng = new SeededRng(seed);
  const rows: HandSizeProbabilityRow[] = [];

  for (let handSize = 1; handSize <= 9; handSize++) {
    let highOnly = 0;
    let pairPlus = 0;
    let twoPairPlus = 0;
    let straightOrFlushPlus = 0;
    let fusionAvail = 0;

    for (let s = 0; s < samplesPerSize; s++) {
      // Partial Fisher-Yates 只洗前 handSize 张，极速 O(handSize)
      const deck = baseDeck.slice();
      const hand: Card[] = [];
      for (let i = 0; i < handSize; i++) {
        const j = rng.nextInt(i, deck.length - 1);
        const tmp = deck[i]!;
        deck[i] = deck[j]!;
        deck[j] = tmp;
        hand.push(deck[i]!);
      }

      const best = findBestCandidateFusionAware(hand)!;
      if (best.priority === HAND_PRIORITY.high_card) {
        highOnly += 1;
      } else {
        pairPlus += 1;
      }
      if (best.priority >= HAND_PRIORITY.two_pair) {
        twoPairPlus += 1;
      }
      if (best.priority >= HAND_PRIORITY.flush) {
        straightOrFlushPlus += 1;
      }
      if (best.indices.length >= 4 && indicesTriggerFusion(hand, best.indices)) {
        fusionAvail += 1;
      }
    }

    rows.push({
      handSize,
      highCardOnlyRate: roundNum(highOnly / samplesPerSize),
      pairPlusRate: roundNum(pairPlus / samplesPerSize),
      twoPairPlusRate: roundNum(twoPairPlus / samplesPerSize),
      straightOrFlushPlusRate: roundNum(straightOrFlushPlus / samplesPerSize),
      fusionAvailableRate: roundNum(fusionAvail / samplesPerSize),
    });
  }

  return rows;
}

interface SimulateCellParams {
  readonly nights: number;
  readonly durationSec: number;
  readonly openingDrawCount: number;
  readonly drawIntervalSec: number;
  readonly handLimit: number;
  readonly castCooldownSec: number;
  readonly burnoutRule: BurnoutRuleMode;
  readonly strategy: DecisionTensionStrategy;
  readonly enableCombatAttentionModel: boolean;
  readonly cellSeed: string;
}

/**
 * 精确连续事件驱动单单元蒙特卡洛模拟器（零时间步离散误差，支持配对种子消除策略对比方差）。
 */
function simulateDecisionTensionCell(params: SimulateCellParams): DecisionTensionRow {
  const {
    nights,
    durationSec,
    openingDrawCount,
    drawIntervalSec,
    handLimit,
    castCooldownSec,
    burnoutRule,
    strategy,
    enableCombatAttentionModel,
    cellSeed,
  } = params;

  const baseDeck = createInitialDeck();
  // 预生成每夜配对整数种子（跳过 64,800 次字符串哈希，同时三策略共享 100% 相同发牌与高压躲避流）
  const seedGen = new SeededRng(cellSeed);
  const deckSeeds = new Uint32Array(nights);
  const combatSeeds = new Uint32Array(nights);
  for (let i = 0; i < nights; i++) {
    deckSeeds[i] = seedGen.nextInt(1, 0x7fffffff);
    combatSeeds[i] = seedGen.nextInt(1, 0x7fffffff);
  }

  let totalCasts = 0;
  let totalHighCards = 0;
  let totalPairPlus = 0;
  let totalBigHands = 0;
  let totalFusions = 0;
  let totalDrawn = 0;
  let totalBurned = 0;
  let totalSteadyHandArea = 0;
  let totalFirstCastTime = 0;
  let nightsWithCast = 0;
  let totalScore = 0;
  let totalEffectiveDamage = 0;

  const drawPile: Card[] = [];
  const discardPile: Card[] = [];
  const hand: Card[] = [];

  for (let n = 0; n < nights; n++) {
    const deckRng = new SeededRng(deckSeeds[n]!);
    const combatRng = new SeededRng(combatSeeds[n]!);

    drawPile.length = 0;
    discardPile.length = 0;
    hand.length = 0;
    for (let i = 0; i < baseDeck.length; i++) {
      drawPile.push(baseDeck[i]!);
    }
    deckRng.shuffle(drawPile);

    const drawOneCard = (): void => {
      if (drawPile.length === 0) {
        if (discardPile.length === 0) return;
        for (let i = 0; i < discardPile.length; i++) {
          drawPile.push(discardPile[i]!);
        }
        discardPile.length = 0;
        deckRng.shuffle(drawPile);
      }
      if (hand.length >= handLimit) {
        const burned = hand.shift()!;
        discardPile.push(burned);
        totalBurned += 1;
      }
      const next = drawPile.pop()!;
      hand.push(next);
      totalDrawn += 1;
    };

    const initialDraw = Math.min(openingDrawCount, handLimit);
    for (let i = 0; i < initialDraw; i++) {
      drawOneCard();
    }

    let t = 0;
    let drawRemaining = drawIntervalSec;
    let castCooldownRemaining = 0;
    let timeSinceLastCast = 0;
    let firstCastRecorded = false;

    let busyRemaining = 0;
    let nextBusyIn = enableCombatAttentionModel ? combatRng.nextFloat(1.8, 3.8) : Infinity;

    let selectPending = false;
    let selectRemaining = 0;

    const commitChoice = (choice: TensionCastChoice): void => {
      const scored = scoreChoiceFast(hand, choice);
      const rem = choice.removeIndices;
      for (let i = rem.length - 1; i >= 0; i--) {
        const idx = rem[i]!;
        discardPile.push(hand[idx]!);
        hand.splice(idx, 1);
      }

      totalCasts += 1;
      totalScore += scored.castScore;
      totalEffectiveDamage += scored.effectiveDamage;
      if (choice.handType === 'high_card') {
        totalHighCards += 1;
      } else {
        totalPairPlus += 1;
      }
      if (HAND_PRIORITY[choice.handType] >= HAND_PRIORITY.two_pair) {
        totalBigHands += 1;
      }
      if (scored.hasFusion) {
        totalFusions += 1;
      }
      if (!firstCastRecorded) {
        firstCastRecorded = true;
        totalFirstCastTime += t;
        nightsWithCast += 1;
      }

      castCooldownRemaining = castCooldownSec;
      timeSinceLastCast = 0;
    };

    let guard = 0;
    while (t < durationSec - EVENT_EPS && guard < 2500) {
      guard += 1;

      const isUrgent = busyRemaining > EVENT_EPS;
      const canOperateHand = strategy === 'panic_cast' || !isUrgent;

      // 若被走位躲避窗口打断，取消未完成的多卡选牌
      if (!canOperateHand && selectPending) {
        selectPending = false;
        selectRemaining = 0;
      }

      // 若冷却已好且允许操作且尚未进入选牌读条，检查是否要发起施放
      if (!selectPending && castCooldownRemaining <= EVENT_EPS && canOperateHand && hand.length > 0) {
        const wanted = chooseDecisionTensionChoice(
          hand,
          strategy,
          handLimit,
          timeSinceLastCast,
          isUrgent,
        );
        if (wanted) {
          const latency = enableCombatAttentionModel
            ? getSelectionLatencySec(wanted.removeIndices.length, strategy)
            : 0;
          if (latency <= EVENT_EPS) {
            commitChoice(wanted);
            continue;
          } else {
            selectPending = true;
            selectRemaining = latency;
          }
        }
      }

      // 计算下一个最近离散事件的时间步长
      const drawPaused = burnoutRule === 'pause_draw_at_limit' && hand.length >= handLimit;
      let dt = durationSec - t;
      if (!drawPaused && drawRemaining < dt) dt = drawRemaining;
      if (castCooldownRemaining > EVENT_EPS && castCooldownRemaining < dt) {
        dt = castCooldownRemaining;
      }
      if (selectPending && selectRemaining < dt) dt = selectRemaining;
      if (enableCombatAttentionModel) {
        if (busyRemaining > EVENT_EPS && busyRemaining < dt) {
          dt = busyRemaining;
        } else if (busyRemaining <= EVENT_EPS && nextBusyIn < dt) {
          dt = nextBusyIn;
        }
      }
      // panic_cast 的超时保底触发点（减 EVENT_EPS 杜绝 IEEE-754 1 ULP 浮点活锁）
      if (
        strategy === 'panic_cast' &&
        !selectPending &&
        castCooldownRemaining <= EVENT_EPS &&
        hand.length > 0 &&
        timeSinceLastCast < PANIC_TIMEOUT_SEC - EVENT_EPS
      ) {
        const toPanic = PANIC_TIMEOUT_SEC - timeSinceLastCast;
        if (toPanic < dt) dt = toPanic;
      }

      if (dt < EVENT_EPS) {
        dt = 0;
      }

      // 推进时钟与稳态手牌面积积分
      if (dt > 0) {
        totalSteadyHandArea += hand.length * dt;
        t += dt;
        timeSinceLastCast += dt;
        if (!drawPaused) {
          drawRemaining = Math.max(0, drawRemaining - dt);
        }
        if (castCooldownRemaining > 0) {
          castCooldownRemaining = Math.max(0, castCooldownRemaining - dt);
        }
        if (selectPending) {
          selectRemaining = Math.max(0, selectRemaining - dt);
        }
        if (enableCombatAttentionModel) {
          if (busyRemaining > EVENT_EPS) {
            busyRemaining = Math.max(0, busyRemaining - dt);
            if (busyRemaining <= EVENT_EPS) {
              busyRemaining = 0;
              nextBusyIn = combatRng.nextFloat(3.6, 6.2);
            }
          } else {
            nextBusyIn = Math.max(0, nextBusyIn - dt);
            if (nextBusyIn <= EVENT_EPS) {
              nextBusyIn = 0;
              busyRemaining = combatRng.nextFloat(1.4, 2.3);
            }
          }
        }
      }

      if (t >= durationSec - EVENT_EPS) {
        break;
      }

      // 事件 1：摸牌到达（先结算摸牌与满手燃尽）
      if (!drawPaused && drawRemaining <= EVENT_EPS) {
        drawOneCard();
        drawRemaining = drawIntervalSec;
      }

      // 事件 2：选牌完成 -> 实时复检手牌并施放
      const stillCanOperate = strategy === 'panic_cast' || busyRemaining <= EVENT_EPS;
      if (selectPending && selectRemaining <= EVENT_EPS) {
        selectPending = false;
        selectRemaining = 0;
        if (stillCanOperate && castCooldownRemaining <= EVENT_EPS && hand.length > 0) {
          const fresh = chooseDecisionTensionChoice(
            hand,
            strategy,
            handLimit,
            timeSinceLastCast,
            busyRemaining > EVENT_EPS,
          );
          if (fresh && fresh.removeIndices.length > 0) {
            commitChoice(fresh);
          }
        }
      }
    }
  }

  return {
    openingDrawCount,
    drawIntervalSec,
    handLimit,
    castCooldownSec,
    burnoutRule,
    strategy,
    nightsSimulated: nights,
    highCardRate: totalCasts > 0 ? roundNum(totalHighCards / totalCasts) : 0,
    pairPlusRate: totalCasts > 0 ? roundNum(totalPairPlus / totalCasts) : 0,
    bigHandRate: totalCasts > 0 ? roundNum(totalBigHands / totalCasts) : 0,
    fusionRate: totalCasts > 0 ? roundNum(totalFusions / totalCasts) : 0,
    avgCastsPerNight: roundNum(totalCasts / nights, 2),
    avgDrawnPerNight: roundNum(totalDrawn / nights, 2),
    avgBurnedPerNight: roundNum(totalBurned / nights, 2),
    burnoutRate: totalDrawn > 0 ? roundNum(totalBurned / totalDrawn) : 0,
    avgSteadyHandSize: roundNum(totalSteadyHandArea / (nights * durationSec), 2),
    avgFirstCastTimeSec:
      nightsWithCast > 0 ? roundNum(totalFirstCastTime / nightsWithCast, 2) : durationSec,
    avgScorePerCast: totalCasts > 0 ? Math.round(totalScore / totalCasts) : 0,
    avgTotalNightScore: Math.round(totalScore / nights),
    avgEffectiveNightDamage: Math.round(totalEffectiveDamage / nights),
    avgEffectiveDps: roundNum(totalEffectiveDamage / (nights * durationSec), 2),
  };
}

function buildComparisonGroup(
  openingDrawCount: number,
  drawIntervalSec: number,
  handLimit: number,
  panicCast: DecisionTensionRow,
  castPairNow: DecisionTensionRow,
  waitOneMore: DecisionTensionRow,
): DecisionTensionComparison {
  const waitVsPairDamageRatio =
    castPairNow.avgEffectiveNightDamage > 0
      ? roundNum(waitOneMore.avgEffectiveNightDamage / castPairNow.avgEffectiveNightDamage, 3)
      : 1;
  const waitVsPairBurnoutDelta = roundNum(waitOneMore.burnoutRate - castPairNow.burnoutRate, 4);
  const waitVsPairBigHandGain = roundNum(waitOneMore.bigHandRate - castPairNow.bigHandRate, 4);
  const waitVsPairCastDelta = roundNum(
    waitOneMore.avgCastsPerNight - castPairNow.avgCastsPerNight,
    2,
  );

  // 红线判定：45s 最短首夜口径允许蓄力流 5.5–10.5 次、即打流 6.0–10.5 次（对应中后期 50–60s 夜 6–10 次红线），
  // 燃尽 < 25%、稳健玩家对子率 >= 85%、蓄力具备真实伤害收益 (1.08×–1.45×) 且以更低出牌频率 (-1.0次以上) + 更高燃尽风险 (>0) 为代价、起手不拖沓
  const meetsGuardrails =
    castPairNow.avgCastsPerNight >= 6.0 &&
    castPairNow.avgCastsPerNight <= 10.5 &&
    waitOneMore.avgCastsPerNight >= 5.5 &&
    waitOneMore.avgCastsPerNight <= 10.5 &&
    castPairNow.burnoutRate < 0.25 &&
    waitOneMore.burnoutRate < 0.25 &&
    castPairNow.pairPlusRate >= 0.85 &&
    waitOneMore.pairPlusRate >= 0.85 &&
    waitVsPairDamageRatio >= 1.08 &&
    waitVsPairDamageRatio <= 1.45 &&
    waitVsPairBurnoutDelta > 0 &&
    waitVsPairCastDelta <= -1.0 &&
    castPairNow.avgFirstCastTimeSec <= 3.5;

  // 甜点评分（0–100）：综合出牌节奏、对子率、蓄力收益甜点（~1.22×）、大牌与节奏张力（出牌数差 -2~-3.5 次 + 燃尽风险递增）、首发出牌响应
  const castCenterScore =
    25 *
    Math.max(
      0,
      1 -
        (Math.abs(castPairNow.avgCastsPerNight - 8.8) +
          Math.abs(waitOneMore.avgCastsPerNight - 6.3)) /
          5,
    );
  const pairRateScore =
    20 *
    Math.max(
      0,
      Math.min(1, ((castPairNow.pairPlusRate + waitOneMore.pairPlusRate) * 0.5 - 0.8) / 0.2),
    );
  const damageTensionScore =
    25 * Math.max(0, 1 - Math.abs(waitVsPairDamageRatio - 1.24) / 0.3);
  const riskTradeoffScore =
    waitOneMore.burnoutRate >= 0.25
      ? 0
      : 15 *
          Math.max(0, Math.min(1, waitVsPairBurnoutDelta / 0.012)) *
          Math.max(0, 1 - Math.max(0, waitOneMore.burnoutRate - 0.18) / 0.07) +
        5 * Math.max(0, Math.min(1, waitVsPairBigHandGain / 0.55));
  const tempoScore =
    10 * Math.max(0, 1 - Math.max(0, castPairNow.avgFirstCastTimeSec - 1.0) / 3.5);

  const tensionScore = roundNum(
    castCenterScore + pairRateScore + damageTensionScore + riskTradeoffScore + tempoScore,
    1,
  );

  return {
    openingDrawCount,
    drawIntervalSec,
    handLimit,
    panicCast,
    castPairNow,
    waitOneMore,
    waitVsPairDamageRatio,
    waitVsPairBurnoutDelta,
    waitVsPairBigHandGain,
    waitVsPairCastDelta,
    meetsGuardrails,
    tensionScore,
  };
}

/**
 * 5. 牌局决策张力与参数矩阵扫描器：
 * 精确扫描 `openingDrawCount × drawIntervalSec × handLimit × 3 strategies`（默认 3×4×3×3 = 108 单元 × 300 夜），
 * 并输出标准 40 张牌库手牌数成牌率阶梯，以及冷却与燃尽规则敏感性对照。
 */
export function runDecisionTensionMatrix(
  options: DecisionTensionOptions = {},
): DecisionTensionReport {
  const nightsPerCell = Math.max(10, Math.floor(options.nightsPerCell ?? 300));
  const durationSec = Math.max(10, options.durationSec ?? 45);
  const castCooldownSec = Math.max(0.25, options.castCooldownSec ?? 1.0);
  const openingDrawCounts = options.openingDrawCounts ?? DEFAULT_OPENING_DRAWS;
  const drawIntervalsSec = options.drawIntervalsSec ?? DEFAULT_DRAW_INTERVALS;
  const handLimits = options.handLimits ?? DEFAULT_HAND_LIMITS;
  const burnoutRule = options.burnoutRule ?? 'burn_oldest';
  const enableCombatAttentionModel = options.enableCombatAttentionModel ?? true;
  const includeSensitivityProbe = options.includeSensitivityProbe ?? true;
  const seed = options.seed ?? 'inkwick-decision-tension-v1';

  const handSizeProbabilities = computeHandSizeProbabilities(2500, `${seed}:hand-probs`);
  const rows: DecisionTensionRow[] = [];
  const comparisons: DecisionTensionComparison[] = [];

  for (let oi = 0; oi < openingDrawCounts.length; oi++) {
    const openingDrawCount = openingDrawCounts[oi]!;
    for (let di = 0; di < drawIntervalsSec.length; di++) {
      const drawIntervalSec = drawIntervalsSec[di]!;
      for (let hi = 0; hi < handLimits.length; hi++) {
        const handLimit = handLimits[hi]!;
        const cellSeed = `${seed}:o${openingDrawCount}:d${drawIntervalSec}:h${handLimit}`;

        const byStrategy: Partial<Record<DecisionTensionStrategy, DecisionTensionRow>> = {};
        for (let si = 0; si < TENSION_STRATEGIES.length; si++) {
          const strategy = TENSION_STRATEGIES[si]!;
          const row = simulateDecisionTensionCell({
            nights: nightsPerCell,
            durationSec,
            openingDrawCount,
            drawIntervalSec,
            handLimit,
            castCooldownSec,
            burnoutRule,
            strategy,
            enableCombatAttentionModel,
            cellSeed,
          });
          rows.push(row);
          byStrategy[strategy] = row;
        }

        comparisons.push(
          buildComparisonGroup(
            openingDrawCount,
            drawIntervalSec,
            handLimit,
            byStrategy.panic_cast!,
            byStrategy.cast_pair_now!,
            byStrategy.wait_one_more!,
          ),
        );
      }
    }
  }

  const recommendedConfigs = comparisons
    .filter((c) => c.meetsGuardrails)
    .sort((a, b) => b.tensionScore - a.tensionScore)
    .slice(0, 6);

  const sensitivityAnchor =
    recommendedConfigs[0] ??
    comparisons.slice().sort((a, b) => b.tensionScore - a.tensionScore)[0];

  const cooldownAndBurnoutSensitivity: CooldownBurnoutSensitivityRow[] = [];
  if (includeSensitivityProbe && sensitivityAnchor) {
    const probeConfigs: readonly {
      label: string;
      castCooldownSec: number;
      burnoutRule: BurnoutRuleMode;
    }[] = [
      { label: 'CD=0.6s / 燃尽最旧牌', castCooldownSec: 0.6, burnoutRule: 'burn_oldest' },
      { label: 'CD=1.0s / 燃尽最旧牌 (基线)', castCooldownSec: 1.0, burnoutRule: 'burn_oldest' },
      { label: 'CD=1.2s / 燃尽最旧牌', castCooldownSec: 1.2, burnoutRule: 'burn_oldest' },
      { label: 'CD=1.5s / 燃尽最旧牌', castCooldownSec: 1.5, burnoutRule: 'burn_oldest' },
      {
        label: 'CD=1.0s / 满手暂停摸牌 (无燃尽)',
        castCooldownSec: 1.0,
        burnoutRule: 'pause_draw_at_limit',
      },
    ];

    for (let i = 0; i < probeConfigs.length; i++) {
      const cfg = probeConfigs[i]!;
      const probeSeed = `${seed}:sens:o${sensitivityAnchor.openingDrawCount}:d${sensitivityAnchor.drawIntervalSec}:h${sensitivityAnchor.handLimit}`;
      const castPairNow = simulateDecisionTensionCell({
        nights: nightsPerCell,
        durationSec,
        openingDrawCount: sensitivityAnchor.openingDrawCount,
        drawIntervalSec: sensitivityAnchor.drawIntervalSec,
        handLimit: sensitivityAnchor.handLimit,
        castCooldownSec: cfg.castCooldownSec,
        burnoutRule: cfg.burnoutRule,
        strategy: 'cast_pair_now',
        enableCombatAttentionModel,
        cellSeed: probeSeed,
      });
      const waitOneMore = simulateDecisionTensionCell({
        nights: nightsPerCell,
        durationSec,
        openingDrawCount: sensitivityAnchor.openingDrawCount,
        drawIntervalSec: sensitivityAnchor.drawIntervalSec,
        handLimit: sensitivityAnchor.handLimit,
        castCooldownSec: cfg.castCooldownSec,
        burnoutRule: cfg.burnoutRule,
        strategy: 'wait_one_more',
        enableCombatAttentionModel,
        cellSeed: probeSeed,
      });

      cooldownAndBurnoutSensitivity.push({
        label: cfg.label,
        castCooldownSec: cfg.castCooldownSec,
        burnoutRule: cfg.burnoutRule,
        castPairNow,
        waitOneMore,
        waitVsPairDamageRatio:
          castPairNow.avgEffectiveNightDamage > 0
            ? roundNum(waitOneMore.avgEffectiveNightDamage / castPairNow.avgEffectiveNightDamage, 3)
            : 1,
        waitVsPairBurnoutDelta: roundNum(waitOneMore.burnoutRate - castPairNow.burnoutRate, 4),
      });
    }
  }

  return {
    seed,
    durationSec,
    nightsPerCell,
    handSizeProbabilities,
    rows,
    comparisons,
    recommendedConfigs,
    sensitivityAnchor: sensitivityAnchor
      ? {
          openingDrawCount: sensitivityAnchor.openingDrawCount,
          drawIntervalSec: sensitivityAnchor.drawIntervalSec,
          handLimit: sensitivityAnchor.handLimit,
        }
      : null,
    cooldownAndBurnoutSensitivity,
  };
}

/**
 * 6. 将牌局决策张力与参数矩阵报告渲染为 Markdown 表格。
 */
export function formatDecisionTensionMarkdown(report: DecisionTensionReport): string {
  const lines: string[] = [];
  const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

  lines.push(
    `# 《墨烛牌局》牌局决策张力与参数矩阵报告（${report.durationSec}s 夜 × ${report.nightsPerCell} 夜/单元）`,
  );
  lines.push('');
  lines.push('## 1. 标准 40 张牌库按手牌数成牌概率阶梯');
  lines.push('');
  lines.push('| 手牌数 | 仅散牌率 | 对子+成牌率 | 两对+大牌率 | 同素/顺子+率 | 可触发双元融合率 |');
  lines.push('|---:|---:|---:|---:|---:|---:|');
  for (const p of report.handSizeProbabilities) {
    lines.push(
      `| ${p.handSize} 张 | ${pct(p.highCardOnlyRate)} | ${pct(p.pairPlusRate)} | ${pct(p.twoPairPlusRate)} | ${pct(p.straightOrFlushPlusRate)} | ${pct(p.fusionAvailableRate)} |`,
    );
  }

  lines.push('');
  lines.push('## 2. 甜点推荐 Top 参数组合（满足 6–10 施放 / <25% 燃尽 / 对子率≥85% / 蓄力正张力）');
  lines.push('');
  lines.push(
    '| 排名 | 起手 | 摸牌间隔 | 上限 | 甜点分 | 对子即打(对子+/大牌/次数/燃尽/首发) | 再等一张(对子+/大牌/融合/次数/燃尽/稳态手牌) | 蓄力/即打总伤比 | 蓄力燃尽增量 | 急打散牌率 |',
  );
  lines.push('|---:|---:|---:|---:|---:|---|---|---:|---:|---:|');
  for (let i = 0; i < report.recommendedConfigs.length; i++) {
    const c = report.recommendedConfigs[i]!;
    const p = c.castPairNow;
    const w = c.waitOneMore;
    lines.push(
      `| #${i + 1} | ${c.openingDrawCount} | ${c.drawIntervalSec.toFixed(1)}s | ${c.handLimit} | ${c.tensionScore.toFixed(1)} | ${pct(p.pairPlusRate)} / ${pct(p.bigHandRate)} / ${p.avgCastsPerNight.toFixed(1)}次 / ${pct(p.burnoutRate)} / ${p.avgFirstCastTimeSec.toFixed(1)}s | ${pct(w.pairPlusRate)} / ${pct(w.bigHandRate)} / ${pct(w.fusionRate)} / ${w.avgCastsPerNight.toFixed(1)}次 / ${pct(w.burnoutRate)} / ${w.avgSteadyHandSize.toFixed(1)}张 | **${c.waitVsPairDamageRatio.toFixed(2)}×** | +${pct(c.waitVsPairBurnoutDelta)} | ${pct(c.panicCast.highCardRate)} |`,
    );
  }

  lines.push('');
  lines.push('## 3. 全量参数矩阵对比（36 组参数 × 3 策略）');
  lines.push('');
  lines.push(
    '| 起手 | 间隔 | 上限 | 达标 | 急打(散牌/次数/DPS) | 对子即打(散牌/大牌/融合/次数/燃尽/手牌/DPS) | 再等一张(散牌/大牌/融合/次数/燃尽/手牌/DPS) | 蓄力/即打伤比 | 燃尽增量 |',
  );
  lines.push('|---:|---:|---:|:---:|---|---|---|---:|---:|');
  for (const c of report.comparisons) {
    const k = c.panicCast;
    const p = c.castPairNow;
    const w = c.waitOneMore;
    const mark = c.meetsGuardrails ? '✅' : '—';
    lines.push(
      `| ${c.openingDrawCount} | ${c.drawIntervalSec.toFixed(1)}s | ${c.handLimit} | ${mark} | ${pct(k.highCardRate)} / ${k.avgCastsPerNight.toFixed(1)} / ${k.avgEffectiveDps.toFixed(1)} | ${pct(p.highCardRate)} / ${pct(p.bigHandRate)} / ${pct(p.fusionRate)} / ${p.avgCastsPerNight.toFixed(1)} / ${pct(p.burnoutRate)} / ${p.avgSteadyHandSize.toFixed(1)} / ${p.avgEffectiveDps.toFixed(1)} | ${pct(w.highCardRate)} / ${pct(w.bigHandRate)} / ${pct(w.fusionRate)} / ${w.avgCastsPerNight.toFixed(1)} / ${pct(w.burnoutRate)} / ${w.avgSteadyHandSize.toFixed(1)} / ${w.avgEffectiveDps.toFixed(1)} | ${c.waitVsPairDamageRatio.toFixed(2)}× | ${c.waitVsPairBurnoutDelta >= 0 ? '+' : ''}${pct(c.waitVsPairBurnoutDelta)} |`,
    );
  }

  if (report.cooldownAndBurnoutSensitivity.length > 0) {
    const anchor = report.sensitivityAnchor ?? report.recommendedConfigs[0] ?? report.comparisons[0];
    lines.push('');
    lines.push(
      `## 4. 施放冷却与燃尽规则敏感性对照（基准：起手 ${anchor?.openingDrawCount} / 间隔 ${anchor?.drawIntervalSec.toFixed(1)}s / 上限 ${anchor?.handLimit}）`,
    );
    lines.push('');
    lines.push(
      '| 变体 | 对子即打(次数/燃尽/大牌/DPS) | 再等一张(次数/燃尽/大牌/融合/DPS) | 蓄力/即打伤比 | 燃尽增量 |',
    );
    lines.push('|---|---|---|---:|---:|');
    for (const s of report.cooldownAndBurnoutSensitivity) {
      const p = s.castPairNow;
      const w = s.waitOneMore;
      lines.push(
        `| ${s.label} | ${p.avgCastsPerNight.toFixed(1)} / ${pct(p.burnoutRate)} / ${pct(p.bigHandRate)} / ${p.avgEffectiveDps.toFixed(1)} | ${w.avgCastsPerNight.toFixed(1)} / ${pct(w.burnoutRate)} / ${pct(w.bigHandRate)} / ${pct(w.fusionRate)} / ${w.avgEffectiveDps.toFixed(1)} | ${s.waitVsPairDamageRatio.toFixed(2)}× | ${s.waitVsPairBurnoutDelta >= 0 ? '+' : ''}${pct(s.waitVsPairBurnoutDelta)} |`,
      );
    }
  }

  return lines.join('\n');
}

// ============================================================================
// 6. M2 构筑驱动牌型分化验收套件（5 构筑路线 × 10 夜完整夜市+战斗闭环）
// ============================================================================

export type BuildArchetypeId =
  | 'frost_flush'
  | 'thunder_straight'
  | 'shadow_heavy_rank'
  | 'ember_frost_fusion'
  | 'ember_high_card_cycle';

export interface BuildDifferentiationOptions {
  /** 每条构筑路线模拟局数（默认 40；单测可传 20 控制耗时） */
  readonly runsPerArchetype?: number;
  /** 每局模拟夜数（默认 10） */
  readonly nightsPerRun?: number;
  /** 成型期起始夜（默认 6，即第 6–10 夜） */
  readonly matureStartNight?: number;
  /** 随机种子 */
  readonly seed?: string | number;
}

export interface BuildArchetypeMetrics {
  readonly id: BuildArchetypeId;
  readonly name: string;
  readonly walkerId: WalkerId;
  readonly runsSimulated: number;
  readonly fullRunHandDist: Readonly<Record<HandType, number>>;
  readonly matureHandDist: Readonly<Record<HandType, number>>;
  /** 成型期主力牌型占比（验收硬指标 >= 40%） */
  readonly matureSignatureRate: number;
  readonly signatureLabel: string;
  readonly matureTopHandType: HandType;
  readonly matureFusionRate: number;
  readonly matureAvgPlayedCardsPerCast: number;
  readonly matureAvgCastsPerNight: number;
  readonly matureBurnoutRate: number;
  /** 第 10 夜均单夜等效伤害（含 extraCasts 与 ELEMENT_META / FUSION_META 法术倍率） */
  readonly night10AvgEffectiveDamage: number;
  /** 相对 5 路线第 10 夜中位数伤害之比（健康区间 0.55×–1.85×） */
  readonly night10RatioVsMedian: number;
  /** 第 10 夜平均主力诀谱等级 */
  readonly night10AvgSignatureManualLevel: number;
  /** 第 10 夜平均成型牌组张数 */
  readonly night10AvgDeckSize: number;
  /** 第 10 夜最常装备的前 4 个灯芯 ID */
  readonly topEquippedWickIds: readonly string[];
  readonly passedSignatureGoal: boolean;
}

export interface BuildDifferentiationReport {
  readonly seed: string | number;
  readonly runsPerArchetype: number;
  readonly nightsPerRun: number;
  readonly matureStartNight: number;
  readonly archetypes: readonly BuildArchetypeMetrics[];
  readonly crossBuildFullRunHandDist: Readonly<Record<HandType, number>>;
  readonly crossBuildMatureHandDist: Readonly<Record<HandType, number>>;
  readonly maxCrossBuildFullRunShare: number;
  readonly maxCrossBuildFullRunHandType: HandType;
  readonly maxCrossBuildMatureShare: number;
  readonly maxCrossBuildMatureHandType: HandType;
  readonly night10MedianDamage: number;
  readonly guardrails: {
    readonly allArchetypesPassedSignature: boolean;
    readonly noMonopolyFullRun: boolean;
    readonly noMonopolyMature: boolean;
    readonly healthyNight10PowerSpread: boolean;
    readonly allPassed: boolean;
    readonly failures: readonly string[];
  };
}

interface BuildArchetypeBlueprint {
  readonly id: BuildArchetypeId;
  readonly name: string;
  readonly walkerId: WalkerId;
  readonly signatureLabel: string;
  readonly signatureHandTypes: readonly HandType[];
  readonly primaryManual: HandType;
  readonly manualPriority: readonly HandType[];
  /** 核心目标灯芯（按优先级降序，均经 WICKS_BY_ID 校验） */
  readonly primaryWicks: readonly string[];
  /** 次级过渡/补位灯芯 */
  readonly secondaryWicks: readonly string[];
  /** 互斥反协同灯芯对（避免买到互相抵消的组合，如燃灰窑与泼墨全收） */
  readonly antiSynergyWickIds?: readonly string[];
}

export const BUILD_ARCHETYPE_BLUEPRINTS: readonly BuildArchetypeBlueprint[] = [
  {
    id: 'frost_flush',
    name: '霜釉同素流',
    walkerId: 'frost_wanderer',
    signatureLabel: '同元素(含同素顺)',
    signatureHandTypes: ['flush', 'straight_flush'],
    primaryManual: 'flush',
    manualPriority: ['flush', 'straight_flush', 'full_house', 'three_of_a_kind', 'two_pair'],
    primaryWicks: [
      'wick_snow_bridge',
      'wick_winter_ink',
      'wick_ice_crack',
      'wick_frozen_sleeve',
      'wick_eternal_rime',
    ],
    secondaryWicks: ['wick_celadon_glaze', 'wick_night_peddler', 'wick_miser_lamp'],
  },
  {
    id: 'thunder_straight',
    name: '惊雷顺子流',
    walkerId: 'thunder_disciple',
    signatureLabel: '顺子(含同素顺)',
    signatureHandTypes: ['straight', 'straight_flush'],
    primaryManual: 'straight',
    manualPriority: ['straight', 'straight_flush', 'full_house', 'three_of_a_kind', 'two_pair'],
    primaryWicks: [
      'wick_step_lightning',
      'wick_sky_bridge',
      'wick_heaven_drum',
      'wick_copper_bell',
      'wick_quick_draw',
    ],
    secondaryWicks: ['wick_thunder_roar', 'wick_coil_lantern', 'wick_night_peddler'],
  },
  {
    id: 'shadow_heavy_rank',
    name: '影刻重牌流',
    walkerId: 'faceless_actor',
    signatureLabel: '三条/葫芦/四条/五条',
    signatureHandTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
    primaryManual: 'three_of_a_kind',
    manualPriority: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind', 'two_pair'],
    primaryWicks: [
      'wick_ghost_needle',
      'wick_paper_mask',
      'wick_boss_shears',
      'wick_night_walker',
      'wick_shadow_follow',
    ],
    secondaryWicks: ['wick_faceless_wick', 'wick_miser_lamp', 'wick_gleaner'],
  },
  {
    id: 'ember_frost_fusion',
    name: '并蒂融合两对流',
    walkerId: 'lantern_bearer',
    signatureLabel: '两对/葫芦 + 融合',
    signatureHandTypes: ['two_pair', 'full_house'],
    primaryManual: 'two_pair',
    manualPriority: ['two_pair', 'full_house', 'three_of_a_kind', 'flush', 'pair'],
    primaryWicks: [
      'wick_dual_ember_frost',
      'wick_double_echo',
      'wick_remnant_ember',
      'wick_winter_ink',
      'wick_twin_channel',
    ],
    secondaryWicks: [
      'wick_miser_lamp',
      'wick_night_peddler',
      'wick_frozen_sleeve',
      'wick_cinnabar_furnace',
      'wick_gleaner',
    ],
  },
  {
    id: 'ember_high_card_cycle',
    name: '孤烛伴随换牌流',
    walkerId: 'book_burner',
    signatureLabel: '散牌(伴弃≥3.2张)',
    signatureHandTypes: ['high_card'],
    primaryManual: 'high_card',
    manualPriority: ['high_card', 'two_pair', 'three_of_a_kind', 'full_house', 'pair'],
    primaryWicks: [
      'wick_ash_kiln',
      'wick_remnant_ember',
      'wick_cinnabar_furnace',
      'wick_crimson_lotus',
      'wick_scorch_seal',
    ],
    secondaryWicks: ['wick_snapped_string', 'wick_miser_lamp', 'wick_gleaner', 'wick_night_peddler'],
    // 泼墨全收(allCardsScore=true)会清空 nonScoringCards，与燃灰窑/墨封伴随弃置路线互斥
    antiSynergyWickIds: ['wick_all_in_ink'],
  },
];

const WICK_SORT_ORDER_BY_CATEGORY: Readonly<Record<string, number>> = {
  chips: 0,
  add_mult: 1,
  economy: 2,
  scaling: 3,
  rule_changer: 4,
  conditional: 5,
  mul_mult: 6,
};

function getBuildNightDurationSec(night: number): number {
  if (night <= 1) return 45;
  return Math.min(60, 45 + Math.floor((night - 1) * 0.8));
}

function getWickPriorityRank(blueprint: BuildArchetypeBlueprint, wickId: string): number {
  const pIdx = blueprint.primaryWicks.indexOf(wickId);
  if (pIdx !== -1) return pIdx;
  const sIdx = blueprint.secondaryWicks.indexOf(wickId);
  if (sIdx !== -1) return 20 + sIdx;
  return 999;
}

/** 将玩家灯芯按 +筹码/+倍率靠左、×倍率靠右重排（调用真实 reorderWicks） */
function optimizeWickOrder(player: ShopPlayerSnapshot): ShopPlayerSnapshot {
  let cur = player;
  for (let i = 0; i < cur.wicks.length; i++) {
    let bestIdx = i;
    let bestKey = 99;
    for (let j = i; j < cur.wicks.length; j++) {
      const def = WICKS_BY_ID[cur.wicks[j]!.id];
      const key = def ? (WICK_SORT_ORDER_BY_CATEGORY[def.category] ?? 4) : 4;
      if (key < bestKey) {
        bestKey = key;
        bestIdx = j;
      }
    }
    if (bestIdx !== i) {
      const res = reorderWicks(cur, bestIdx, i);
      if (res.ok) cur = res.player;
    }
  }
  return cur;
}

/**
 * 寻找一组顺子（支持 straightMinCards=4 与 straightMaxGap=1），可优先包含指定元素或触发融合。
 */
function findRuleAwareStraight(
  hand: readonly Card[],
  minLen: number,
  maxGap: number,
  preferElement?: ElementType,
  preferFusion?: boolean,
): number[] | null {
  const byRank: number[][] = Array.from({ length: 11 }, () => []);
  for (let i = 0; i < hand.length; i++) {
    byRank[hand[i]!.rank]!.push(i);
  }
  const presentRanks: number[] = [];
  for (let r = 1; r <= 10; r++) {
    if (byRank[r]!.length > 0) presentRanks.push(r);
  }
  if (presentRanks.length < minLen) return null;

  const maxStep = 1 + maxGap;
  let bestRanks: number[] | null = null;
  let chain: number[] = [presentRanks[0]!];
  const considerChain = (ch: readonly number[]): void => {
    if (ch.length < minLen) return;
    // 取高点数窗口（长度 min(5, ch.length)）
    const takeLen = Math.min(5, ch.length);
    const slice = ch.slice(ch.length - takeLen);
    if (
      bestRanks === null ||
      slice.length > bestRanks.length ||
      (slice.length === bestRanks.length && slice[slice.length - 1]! > bestRanks[bestRanks.length - 1]!)
    ) {
      bestRanks = slice;
    }
  };

  for (let i = 1; i < presentRanks.length; i++) {
    if (presentRanks[i]! - presentRanks[i - 1]! <= maxStep) {
      chain.push(presentRanks[i]!);
    } else {
      considerChain(chain);
      chain = [presentRanks[i]!];
    }
  }
  considerChain(chain);
  const chosenRanks = bestRanks as number[] | null;
  if (!chosenRanks) return null;

  const picked: number[] = [];
  const elCounts: Record<ElementType, number> = { ember: 0, frost: 0, thunder: 0, shadow: 0 };
  for (let i = 0; i < chosenRanks.length; i++) {
    const cands = byRank[chosenRanks[i]!]!;
    let bestIdx = cands[0]!;
    let bestW = -1;
    for (let j = 0; j < cands.length; j++) {
      const idx = cands[j]!;
      const card = hand[idx]!;
      let w = card.seal !== 'none' ? 10 : 0;
      if (preferElement && card.element === preferElement) w += 50;
      if (preferFusion) {
        if (elCounts[card.element] === 1) w += 40;
        else if (card.element === 'ember' || card.element === 'frost') w += 20;
      }
      if (w > bestW) {
        bestW = w;
        bestIdx = idx;
      }
    }
    picked.push(bestIdx);
    elCounts[hand[bestIdx]!.element] += 1;
  }
  return picked.sort((a, b) => a - b);
}

/**
 * 构建 4–5 张「伴随弃置散牌」候选（优先留最高点烬牌计分 + 尽量塞满 ink_seal 与低点杂牌，且严格不误凑对子/顺子/同素）。
 */
function buildCompanionHighCardCandidate(
  hand: readonly Card[],
  evalOpts: HandEvalOptions,
  targetSize: number,
): number[] | null {
  if (hand.length === 0) return null;
  const maxSize = Math.min(5, targetSize, hand.length);

  // 1. 先选主计分牌：优先高点烬牌（享焚书生 2× 筹码与烬门共鸣），其次最高点
  let leadIdx = 0;
  let bestLeadScore = -1;
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    const score =
      c.rank * 10 +
      (c.element === 'ember' ? 35 : 0) +
      (c.seal === 'cinnabar' || c.seal === 'glaze' || c.seal === 'gold_wax' ? 25 : 0) -
      (c.seal === 'ink_seal' ? 40 : 0);
    if (score > bestLeadScore) {
      bestLeadScore = score;
      leadIdx = i;
    }
  }

  // 2. 其余牌按伴随弃置价值排序：ink_seal 最高优先，其次低点数非烬杂牌
  const others: number[] = [];
  for (let i = 0; i < hand.length; i++) {
    if (i !== leadIdx) others.push(i);
  }
  others.sort((a, b) => {
    const ca = hand[a]!;
    const cb = hand[b]!;
    const wa = (ca.seal === 'ink_seal' ? 100 : 0) - ca.rank * 3 - (ca.element === 'ember' ? 4 : 0);
    const wb = (cb.seal === 'ink_seal' ? 100 : 0) - cb.rank * 3 - (cb.element === 'ember' ? 4 : 0);
    return wb - wa;
  });

  const chosen: number[] = [leadIdx];
  const usedRanks = new Set<number>([hand[leadIdx]!.rank]);
  for (let i = 0; i < others.length && chosen.length < maxSize; i++) {
    const idx = others[i]!;
    const c = hand[idx]!;
    if (usedRanks.has(c.rank)) continue;
    const trial = [...chosen, idx].sort((a, b) => a - b);
    const trialCards = trial.map((k) => hand[k]!);
    if (evaluateHand(trialCards, evalOpts).handType === 'high_card') {
      chosen.push(idx);
      usedRanks.add(c.rank);
    }
  }

  return chosen.sort((a, b) => a - b);
}

/**
 * 为当前手牌生成构筑感知的高质量候选出牌集合（10–16 个不重复合法子集），供真实 scoreHand 评估。
 */
function generateBuildCandidates(
  hand: readonly Card[],
  evalOpts: HandEvalOptions,
  archetypeId: BuildArchetypeId,
): number[][] {
  const n = hand.length;
  if (n === 0) return [];

  const seen = new Set<string>();
  const out: number[][] = [];
  const pushUnique = (indices: readonly number[] | null | undefined): void => {
    if (!indices || indices.length === 0 || indices.length > 5) return;
    const sorted = indices.slice().sort((a, b) => a - b);
    const key = sorted.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(sorted);
    }
  };

  const byRank: number[][] = Array.from({ length: 11 }, () => []);
  const byElement: Record<ElementType, number[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };
  for (let i = 0; i < n; i++) {
    const c = hand[i]!;
    byRank[c.rank]!.push(i);
    byElement[c.element].push(i);
  }

  const flushMin = evalOpts.flushMinCards ?? 5;
  const straightMin = evalOpts.straightMinCards ?? 5;
  const straightGap = evalOpts.straightMaxGap ?? 0;

  // 1. 规则感知同元素（各元素分别尝试，确保霜门优先找到霜同素）
  for (let e = 0; e < ELEMENTS.length; e++) {
    const el = ELEMENTS[e]!;
    const idxs = byElement[el];
    if (idxs.length >= flushMin) {
      const sortedByVal = idxs
        .slice()
        .sort((a, b) => {
          const ca = hand[a]!;
          const cb = hand[b]!;
          return cb.rank + (cb.seal !== 'none' ? 8 : 0) - (ca.rank + (ca.seal !== 'none' ? 8 : 0));
        });
      // 既尝试 5 张满编同素，也尝试 flushMin 张（如断桥雪 4 张同素可多留 1 张霜在手触发藏霜袖/玄冰魄！）
      if (sortedByVal.length >= 5) {
        pushUnique(sortedByVal.slice(0, 5));
      }
      if (flushMin < 5) {
        pushUnique(sortedByVal.slice(0, flushMin));
      }
    }
  }

  // 2. 规则感知顺子（支持 4 张顺 & 跳 1 点顺，并分别尝试雷优先与融合优先）
  pushUnique(
    findRuleAwareStraight(
      hand,
      straightMin,
      straightGap,
      archetypeId === 'thunder_straight' ? 'thunder' : undefined,
      archetypeId === 'ember_frost_fusion',
    ),
  );
  if (straightMin === 4) {
    // 若同时能凑 5 张顺也加入对比
    pushUnique(findRuleAwareStraight(hand, 5, straightGap, 'thunder', false));
  }

  // 3. 重牌系：五条 / 四条 / 葫芦 / 三条
  const tripleRanks: number[] = [];
  const pairRanks: number[] = [];
  for (let r = 10; r >= 1; r--) {
    const len = byRank[r]!.length;
    if (len >= 5) pushUnique(byRank[r]!.slice(0, 5));
    if (len >= 4) pushUnique(byRank[r]!.slice(0, 4));
    if (len >= 3) {
      tripleRanks.push(r);
      pushUnique(byRank[r]!.slice(0, 3));
    } else if (len >= 2) {
      pairRanks.push(r);
    }
  }
  // 葫芦候选（覆盖全部三条+对子组合中的最佳，含融合优先与核心小点优先）
  for (let ti = 0; ti < Math.min(2, tripleRanks.length); ti++) {
    const tRank = tripleRanks[ti]!;
    const tCards = byRank[tRank]!.slice(0, 3);
    const otherPairSources = [
      ...pairRanks,
      ...tripleRanks.filter((r) => r !== tRank),
    ];
    for (let pi = 0; pi < Math.min(3, otherPairSources.length); pi++) {
      const pCards = byRank[otherPairSources[pi]!]!.slice(0, 2);
      pushUnique([...tCards, ...pCards]);
    }
  }

  // 4. 两对候选（显式枚举所有对子及同点多卡组合，确保不漏掉任何可触发 2+2 双元融合的两对！）
  const allPairGroups = [...pairRanks, ...tripleRanks];
  if (allPairGroups.length >= 2) {
    let fusionTwoPairPushed = false;
    const pairSubsetsOf = (arr: readonly number[]): number[][] => {
      const res: number[][] = [];
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) {
          res.push([arr[a]!, arr[b]!]);
        }
      }
      return res;
    };
    for (let i = 0; i < allPairGroups.length; i++) {
      const sub1 = pairSubsetsOf(byRank[allPairGroups[i]!]!);
      for (let j = i + 1; j < allPairGroups.length; j++) {
        const sub2 = pairSubsetsOf(byRank[allPairGroups[j]!]!);
        let pushedForPairRanks = false;
        for (let a = 0; a < sub1.length; a++) {
          for (let b = 0; b < sub2.length; b++) {
            const cand = [...sub1[a]!, ...sub2[b]!];
            if (indicesTriggerFusion(hand, cand)) {
              pushUnique(cand);
              fusionTwoPairPushed = true;
              pushedForPairRanks = true;
              break;
            }
          }
          if (pushedForPairRanks) break;
        }
        if (!pushedForPairRanks && !fusionTwoPairPushed && out.length < 18) {
          pushUnique([...sub1[0]!, ...sub2[0]!]);
        }
      }
    }
  }

  // 5. 常规最高候选 + 对子候选
  const defaultBest = findBestCandidateFusionAware(hand);
  if (defaultBest) {
    pushUnique(defaultBest.indices);
  }
  if (allPairGroups.length >= 1) {
    const topGroup = byRank[allPairGroups[0]!]!;
    const topPair = topGroup.slice(0, 2);
    pushUnique(topPair);
    if (evalOpts.allowPairFusion) {
      // 双引生效时优先尝试异色对子触发 1+1 融合
      for (let g = 0; g < allPairGroups.length; g++) {
        const grp = byRank[allPairGroups[g]!]!;
        for (let a = 0; a < grp.length; a++) {
          for (let b = a + 1; b < grp.length; b++) {
            if (hand[grp[a]!]!.element !== hand[grp[b]!]!.element) {
              pushUnique([grp[a]!, grp[b]!]);
              g = allPairGroups.length;
              a = grp.length;
              break;
            }
          }
        }
      }
    }
    // 烬门对子/两对伴随弃置候选（若手上有 ink_seal 或多余杂牌）
    if (archetypeId === 'ember_high_card_cycle' && n >= 4) {
      pushUnique(padWithOldestJunk(n, topPair, Math.min(5, n)));
    }
  }

  // 6. 伴随弃置散牌候选（4–5 张与单张高牌）
  pushUnique(buildCompanionHighCardCandidate(hand, evalOpts, 5));
  if (n >= 4) {
    pushUnique(buildCompanionHighCardCandidate(hand, evalOpts, 4));
  }
  let maxRankIdx = 0;
  for (let i = 1; i < n; i++) {
    if (hand[i]!.rank > hand[maxRankIdx]!.rank) maxRankIdx = i;
  }
  pushUnique([maxRankIdx]);

  return out;
}

/**
 * 满手临界时，按构筑保留核心组件并丢弃 2–3 张废牌以加速过牌循环。
 */
function buildCorePreservingCycleCast(
  hand: readonly Card[],
  archetypeId: BuildArchetypeId,
  evalOpts: HandEvalOptions,
): number[] | null {
  const n = hand.length;
  if (n === 0) return null;

  const keep = new Set<number>();
  if (archetypeId === 'frost_flush') {
    for (let i = 0; i < n; i++) {
      if (hand[i]!.element === 'frost') keep.add(i);
    }
  } else if (archetypeId === 'thunder_straight') {
    // 保留处于最长连续/跳点窗口内的不重复点数（每个点数保留 1 张，优先雷牌）
    const byRank: number[][] = Array.from({ length: 11 }, () => []);
    for (let i = 0; i < n; i++) byRank[hand[i]!.rank]!.push(i);
    const maxStep = 1 + (evalOpts.straightMaxGap ?? 0);
    const ranks: number[] = [];
    for (let r = 1; r <= 10; r++) if (byRank[r]!.length > 0) ranks.push(r);
    let bestChain: number[] = [];
    let cur: number[] = ranks.length > 0 ? [ranks[0]!] : [];
    for (let i = 1; i < ranks.length; i++) {
      if (ranks[i]! - ranks[i - 1]! <= maxStep) cur.push(ranks[i]!);
      else {
        if (cur.length > bestChain.length) bestChain = cur;
        cur = [ranks[i]!];
      }
    }
    if (cur.length > bestChain.length) bestChain = cur;
    for (let i = 0; i < bestChain.length; i++) {
      const idxs = byRank[bestChain[i]!]!;
      const thunderIdx = idxs.find((k) => hand[k]!.element === 'thunder');
      keep.add(thunderIdx ?? idxs[0]!);
    }
  } else if (archetypeId === 'shadow_heavy_rank') {
    // 保留所有已成对子与核心点数 2/3
    const rankCnt: number[] = Array(11).fill(0);
    for (let i = 0; i < n; i++) rankCnt[hand[i]!.rank]! += 1;
    for (let i = 0; i < n; i++) {
      const r = hand[i]!.rank;
      if (rankCnt[r]! >= 2 || r === 2 || r === 3) keep.add(i);
    }
  } else if (archetypeId === 'ember_frost_fusion') {
    // 保留已成对子（优先烬/霜对）并优先弃置雷/影杂牌加速凑双色两对/葫芦
    const rankCnt: number[] = Array(11).fill(0);
    for (let i = 0; i < n; i++) rankCnt[hand[i]!.rank]! += 1;
    for (let i = 0; i < n; i++) {
      const c = hand[i]!;
      if (rankCnt[c.rank]! >= 2) keep.add(i);
    }
    const discardables: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!keep.has(i) && (hand[i]!.element === 'thunder' || hand[i]!.element === 'shadow')) {
        discardables.push(i);
      }
    }
    for (let i = 0; i < n; i++) {
      if (!keep.has(i) && hand[i]!.element !== 'thunder' && hand[i]!.element !== 'shadow') {
        discardables.push(i);
      }
    }
    if (discardables.length === 0) return null;
    return discardables.slice(0, Math.min(4, discardables.length));
  } else {
    return buildCompanionHighCardCandidate(hand, evalOpts, Math.min(5, n));
  }

  const discardables: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!keep.has(i)) discardables.push(i);
  }
  if (discardables.length === 0) return null;
  // 一次清 2–4 张废牌（最多 4 张，防把核心牌全清空）
  return discardables.slice(0, Math.min(4, discardables.length));
}

function isListeningForArchetype(
  hand: readonly Card[],
  blueprint: BuildArchetypeBlueprint,
  evalOpts: HandEvalOptions,
): boolean {
  const n = hand.length;
  switch (blueprint.id) {
    case 'frost_flush': {
      const flushMin = evalOpts.flushMinCards ?? 5;
      let frostCount = 0;
      for (let i = 0; i < n; i++) {
        if (hand[i]!.element === 'frost') frostCount += 1;
      }
      return frostCount >= flushMin - 2;
    }
    case 'thunder_straight': {
      const straightMin = evalOpts.straightMinCards ?? 5;
      const maxStep = 1 + (evalOpts.straightMaxGap ?? 0);
      const mask: boolean[] = Array(11).fill(false);
      for (let i = 0; i < n; i++) mask[hand[i]!.rank] = true;
      let longest = 0;
      let cur = 0;
      let prev = -99;
      for (let r = 1; r <= 10; r++) {
        if (!mask[r]) continue;
        if (r - prev <= maxStep) cur += 1;
        else cur = 1;
        prev = r;
        if (cur > longest) longest = cur;
      }
      return longest >= straightMin - 1;
    }
    case 'shadow_heavy_rank': {
      const counts: number[] = Array(11).fill(0);
      for (let i = 0; i < n; i++) counts[hand[i]!.rank]! += 1;
      for (let r = 1; r <= 10; r++) {
        if (counts[r]! >= 2) return true;
      }
      return false;
    }
    case 'ember_frost_fusion': {
      const counts: number[] = Array(11).fill(0);
      for (let i = 0; i < n; i++) counts[hand[i]!.rank]! += 1;
      let pairs = 0;
      for (let r = 1; r <= 10; r++) if (counts[r]! >= 2) pairs += 1;
      return pairs >= 1;
    }
    case 'ember_high_card_cycle': {
      // 凑满 4–5 张牌打伴随弃置散牌
      return n < 5;
    }
  }
}

const PREVIEW_SILENT_RNG: Rng = {
  next: () => 0.999999,
  nextInt: (min) => Math.ceil(min),
  nextFloat: (min) => min,
  chance: () => false,
  pick: <T>(arr: readonly T[]) => arr[0]!,
  shuffle: <T>(arr: T[]) => arr,
  getState: () => 1,
  setState: () => {},
};

function chooseCombatCastForArchetype(
  hand: readonly Card[],
  handLimit: number,
  blueprint: BuildArchetypeBlueprint,
  evalOpts: HandEvalOptions,
  player: ShopPlayerSnapshot,
  night: number,
  burnedThisNight: number,
  dashesRecently: number,
  thunderChainsContext: number,
  frozenTargetCount: number,
): number[] | null {
  if (hand.length === 0) return null;

  const candidates = generateBuildCandidates(hand, evalOpts, blueprint.id);
  if (candidates.length === 0) return null;

  let bestAny: { indices: number[]; handType: HandType; ev: number; isSig: boolean } | null = null;
  let bestSig: { indices: number[]; handType: HandType; ev: number } | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const indices = candidates[i]!;
    const idxSet = new Set(indices);
    const played: Card[] = [];
    const held: Card[] = [];
    for (let k = 0; k < hand.length; k++) {
      if (idxSet.has(k)) played.push(hand[k]!);
      else held.push(hand[k]!);
    }

    const evaluation = evaluateHand(played, evalOpts);
    const res = scoreHand(evaluation, {
      handLevels: player.manualLevels,
      handStatsTable: HAND_BASE_STATS,
      wicks: player.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: handLimit,
      heldCards: held,
      handSizeBeforeCast: hand.length,
      totalDeckSize: player.deck.length,
      deckCards: player.deck,
      walkerId: player.walkerId,
      inkDrops: player.inkDrops,
      burnedThisNight,
      dashesRecently,
      thunderChainsContext,
      frozenTargetCount,
      nightNumber: night,
      isBossNight: night === 7 || night === 14 || night === 20,
      rng: PREVIEW_SILENT_RNG,
    });

    const spellMult = res.fusionType
      ? FUSION_META[res.fusionType].spellMultiplier
      : ELEMENT_META[res.primaryElement].spellMultiplier;
    const freezeBoost =
      frozenTargetCount > 0 ? Math.min(1.6, 1 + (res.spellModifiers.frozenTargetDamageMult - 1) * 0.4) : 1;
    // 等效收益 = 真实计分 × (1 + 重放次数) × 法术倍率 × 冻伤折算 + 墨封补摸收益
    let ev = res.finalScore * (1 + res.extraCasts) * spellMult * freezeBoost;
    if (res.bonusDrawCount > 0) {
      ev *= 1 + res.bonusDrawCount * 0.12;
    }

    const isSig =
      blueprint.signatureHandTypes.includes(res.handType) &&
      (blueprint.id !== 'ember_high_card_cycle' || played.length >= 4) &&
      (blueprint.id !== 'ember_frost_fusion' ||
        res.fusionType !== null ||
        hand.length >= handLimit - 1);

    if (!bestAny || ev > bestAny.ev) {
      bestAny = { indices, handType: res.handType, ev, isSig };
    }
    if (isSig && (!bestSig || ev > bestSig.ev)) {
      bestSig = { indices, handType: res.handType, ev };
    }
  }

  if (!bestAny) return null;

  const freeSlots = handLimit - hand.length;

  // [BUG-SIM-5OAK] 影刻重牌流手中已握四条、尚未满手（freeSlots >= 2）且牌库该点数总数 >= 8（仍有 >= 4 张待摸）时，
  // 耐心多看 1–2 张摸牌搏五条（不拖累三条常规节奏，且留有 >= 2 空位防溢出燃尽）
  if (
    blueprint.id === 'shadow_heavy_rank' &&
    freeSlots >= 2 &&
    bestAny.handType !== 'five_of_a_kind'
  ) {
    const handRankCounts: number[] = Array(11).fill(0);
    for (let i = 0; i < hand.length; i++) {
      handRankCounts[hand[i]!.rank]! += 1;
    }
    for (let r = 1; r <= 10; r++) {
      if (handRankCounts[r] === 4 && countDeckRankCopies(player.deck, r) >= 8) {
        return null;
      }
    }
  }

  // 1. 若当前手牌已凑出本构筑主力牌型，且其收益具竞争力（或直接就是最高 EV），立即打出！
  if (bestSig && bestSig.ev >= bestAny.ev * 0.82) {
    return bestSig.indices;
  }

  // 2. 若手牌出现超高自然牌型（葫芦/四条/同素顺/五条）且收益显著碾压，果断打出
  if (HAND_PRIORITY[bestAny.handType] >= HAND_PRIORITY.full_house) {
    return bestAny.indices;
  }

  // 3. 若手牌尚未达到上限（freeSlots >= 1），继续蓄力等待下一张摸牌凑主力牌型（不提前拆核打弱牌！）
  if (freeSlots >= 1) {
    // 孤烛流只要已有 4+ 张即可打高 EV，不必非等满手；其余构筑若未听牌且仅剩 1 空位也可打高 EV 两对+
    if (blueprint.id === 'ember_high_card_cycle' && hand.length >= 4) {
      return bestAny.indices;
    }
    if (isListeningForArchetype(hand, blueprint, evalOpts)) {
      return null;
    }
    // 霜流/顺子流/重牌流/两对流在有 >= 2 空位时耐心蓄力，避免 5–6 张手牌匆忙打散牌/单对子
    if (freeSlots >= 2) {
      return null;
    }
    // 仅剩 1 空位且完全无听牌线索：允许打两对/三条，否则再看最后 1 张（第 8 张）
    if (
      blueprint.id !== 'frost_flush' &&
      blueprint.id !== 'thunder_straight' &&
      HAND_PRIORITY[bestAny.handType] >= HAND_PRIORITY.three_of_a_kind
    ) {
      return bestAny.indices;
    }
    return null;
  }

  // 4. 到达满手临界（hand.length >= handLimit）仍未凑出主力牌型：
  // 霜流/顺子流/重牌流优先保留核心组件并弃 2–3 张废牌换牌（不拆半成品）；若无废牌则打最高 EV 牌型
  if (
    blueprint.id === 'frost_flush' ||
    blueprint.id === 'thunder_straight' ||
    blueprint.id === 'shadow_heavy_rank'
  ) {
    const cycleCast = buildCorePreservingCycleCast(hand, blueprint.id, evalOpts);
    if (cycleCast && cycleCast.length >= 2) {
      // 若循环弃牌全是低价值散牌而手中已有较高 EV（如对子+非核牌），仅在保核张数足够有希望凑大牌时才弃废牌
      if (isListeningForArchetype(hand, blueprint, evalOpts)) {
        return cycleCast;
      }
    }
  }
  return bestAny.indices;
}

function countDeckCopies(deck: readonly Card[], element: ElementType, rank: number): number {
  let count = 0;
  for (let i = 0; i < deck.length; i++) {
    const c = deck[i]!;
    if (c.element === element && c.rank === rank) {
      count += 1;
    }
  }
  return count;
}

function countDeckRankCopies(deck: readonly Card[], rank: number): number {
  let count = 0;
  for (let i = 0; i < deck.length; i++) {
    if (deck[i]!.rank === rank) {
      count += 1;
    }
  }
  return count;
}

/**
 * 夜市机器人：严格通过真实 shopEngine API 执行买灯芯、开秘籍卷轴、改牌服务（染/调/复/焚/封蜡）、刷店与跨夜锁槽。
 */
function runShopNightForArchetype(
  night: number,
  playerIn: ShopPlayerSnapshot,
  prevLocked: readonly ShopShelfItem[],
  blueprint: BuildArchetypeBlueprint,
  rng: Rng,
): { readonly player: ShopPlayerSnapshot; readonly lockedForNextNight: readonly ShopShelfItem[] } {
  let player = playerIn;
  let shop: ShopState = openNightShop(night, player, prevLocked, rng, { wickPoolMode: 'full' });

  const hasAntiSynergy = (wickId: string): boolean => {
    if (!blueprint.antiSynergyWickIds) return false;
    return blueprint.antiSynergyWickIds.includes(wickId);
  };

  // Helper：扫描当前货架上符合构筑清单的灯芯（优先核心，满槽时可卖掉低优先级过渡灯芯换核心）
  const buyWishlistedWicksOnShelf = (): void => {
    for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
      const slot = shop.slots[slotIdx];
      if (!slot || slot.sold || slot.category !== 'wick') continue;
      if (hasAntiSynergy(slot.wickId)) continue;
      const priority = getWickPriorityRank(blueprint, slot.wickId);
      if (priority >= 999) continue;

      // 满槽时若新灯芯优先级高于已装备最弱灯芯，先卖旧换新
      if (player.wicks.length >= player.maxWickSlots) {
        let worstIdx = -1;
        let worstRank = priority;
        for (let w = 0; w < player.wicks.length; w++) {
          const r = getWickPriorityRank(blueprint, player.wicks[w]!.id);
          if (r > worstRank) {
            worstRank = r;
            worstIdx = w;
          }
        }
        if (worstIdx !== -1) {
          const sellRes = sellWickInShop(shop, player, worstIdx);
          if (sellRes.ok) {
            shop = sellRes.state;
            player = sellRes.player;
          }
        }
      }

      if (player.inkDrops >= slot.price && player.wicks.length < player.maxWickSlots) {
        const res = buyShelfItem(shop, player, slotIdx, rng, { wickPoolMode: 'full' });
        if (res.ok) {
          shop = res.state;
          player = optimizeWickOrder(res.player);
        }
      } else if (priority < 5 && !slot.locked) {
        // 买不起的核心灯芯立刻锁定，防止后续刷新把核心引擎刷没！
        shop = toggleLockSlot(shop, slotIdx);
      }
    }
  };

  // 1. 首轮扫描心愿单灯芯（买得起立刻买，买不起的核心灯芯先锁定）
  buyWishlistedWicksOnShelf();

  // 2. 若货架上已锁着买不起的高价核心灯芯（如 40 墨并蒂·冰火盏 / 28 墨双响），记录攒钱阈值，防止服务把钱花光下夜仍买不起
  let reservedInkForLockedCore = 0;
  for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
    const slot = shop.slots[slotIdx];
    if (slot && !slot.sold && slot.locked && slot.category === 'wick') {
      reservedInkForLockedCore = Math.max(reservedInkForLockedCore, Math.max(0, slot.price - 36));
    }
  }

  // 3. 每夜优先购买 7 号位「秘籍卷轴（3 选 1 诀谱包）」定向拉高核心牌型等级
  const manualSlot = shop.slots[7];
  if (
    manualSlot &&
    !manualSlot.sold &&
    player.inkDrops >= manualSlot.price + reservedInkForLockedCore
  ) {
    const buyM = buyShelfItem(shop, player, 7, rng, { wickPoolMode: 'full' });
    if (buyM.ok && buyM.state.pendingManualPack) {
      shop = buyM.state;
      player = buyM.player;
      let pickGuard = 0;
      while (shop.pendingManualPack && pickGuard < 4) {
        pickGuard += 1;
        const choices = shop.pendingManualPack.choices;
        let bestChoiceIdx = 0;
        let bestRank = 999;
        for (let i = 0; i < choices.length; i++) {
          const r = blueprint.manualPriority.indexOf(choices[i]!);
          const effRank = r === -1 ? 500 : r;
          if (effRank < bestRank) {
            bestRank = effRank;
            bestChoiceIdx = i;
          }
        }
        const picked = pickManualFromPack(shop, player, bestChoiceIdx);
        if (picked.ok) {
          shop = picked.state;
          player = picked.player;
        } else {
          const skipped = skipManualPack(shop, player);
          if (skipped.ok) {
            shop = skipped.state;
            player = skipped.player;
          }
          break;
        }
      }
    }
  }

  // 4. 在花光余墨做可选服务前，若仍缺少前 2 名核心改规则/引擎灯芯（如断桥雪 / 步雷诀 / 跳电弧 / 冰火盏 / 双响 / 燃灰窑），
  // 主动刷新 1–2 次寻找关键核心灯芯（已锁定的买不起核心会自动保留不被刷掉）
  const missingKeyEnabler =
    !player.wicks.some((w) => w.id === blueprint.primaryWicks[0]) &&
    (blueprint.id !== 'thunder_straight' ||
      !player.wicks.some((w) => w.id === blueprint.primaryWicks[1])) &&
    (blueprint.id !== 'ember_frost_fusion' ||
      !player.wicks.some((w) => w.id === blueprint.primaryWicks[1]));
  if (missingKeyEnabler && reservedInkForLockedCore === 0) {
    const reserveAfterReroll = blueprint.id === 'ember_frost_fusion' ? 28 : 24;
    for (let rr = 0; rr < 2; rr++) {
      const rrCost = getCurrentRerollPrice(shop);
      if (player.inkDrops < rrCost + reserveAfterReroll) break;
      const rrRes = rerollShop(shop, player, rng, { wickPoolMode: 'full' });
      if (!rrRes.ok) break;
      shop = rrRes.state;
      player = rrRes.player;
      buyWishlistedWicksOnShelf();
      if (player.wicks.some((w) => w.id === blueprint.primaryWicks[0])) break;
    }
  }

  // 5. 按构筑执行每夜专属牌组雕琢（染色 / 调点 / 复制 / 焚化 / 封蜡 / 符牌包）
  switch (blueprint.id) {
    case 'frost_flush': {
      // 染 1 张非霜高点牌 -> 霜（避开已达 6 份上限的同元素同点数目标）
      const dyeTarget = player.deck
        .filter(
          (c) =>
            c.element !== 'frost' &&
            countDeckCopies(player.deck, 'frost', c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        )
        .sort((a, b) => b.rank - a.rank)[0];
      if (dyeTarget) {
        const r = buyDyeCardElement(shop, player, dyeTarget.id, 'frost');
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 焚化 1 张非霜低点牌（控制牌组 >= 20）
      if (player.deck.length > 20) {
        const incTarget = player.deck
          .filter((c) => c.element !== 'frost')
          .sort((a, b) => a.rank - b.rank)[0];
        if (incTarget) {
          const r = buyIncinerateCard(shop, player, incTarget.id);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      // 若有余墨且已找到断桥雪或中后期，开符牌包挑未达上限的霜牌
      const packSlot = shop.slots[6];
      if (packSlot && !packSlot.sold && player.inkDrops >= packSlot.price + 20) {
        const openP = buyShelfItem(shop, player, 6, rng, { wickPoolMode: 'full' });
        if (openP.ok && openP.state.pendingCardPack) {
          shop = openP.state;
          player = openP.player;
          let cardGuard = 0;
          while (shop.pendingCardPack && cardGuard < 4) {
            cardGuard += 1;
            const frostIdx = shop.pendingCardPack.choices.findIndex(
              (c) =>
                c.element === 'frost' &&
                countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
            );
            const res =
              frostIdx !== -1
                ? pickCardFromPack(shop, player, frostIdx)
                : skipCardPack(shop, player);
            if (res.ok) {
              shop = res.state;
              player = res.player;
            } else {
              const skipped = skipCardPack(shop, player);
              if (skipped.ok) {
                shop = skipped.state;
                player = skipped.player;
              }
              break;
            }
          }
        }
      }
      break;
    }

    case 'thunder_straight': {
      // 调点：优先把 2 -> 3 与 9 -> 8 一步收束入 3–8 核心顺子带，其次把 1 -> 2 / 10 -> 9（避开目标已满 6 份）
      const rank2 = player.deck.find(
        (c) =>
          c.rank === 2 &&
          countDeckCopies(player.deck, c.element, 3) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      const rank9 = player.deck.find(
        (c) =>
          c.rank === 9 &&
          countDeckCopies(player.deck, c.element, 8) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      const rank1 = player.deck.find(
        (c) =>
          c.rank === 1 &&
          countDeckCopies(player.deck, c.element, 2) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      const rank10 = player.deck.find(
        (c) =>
          c.rank === 10 &&
          countDeckCopies(player.deck, c.element, 9) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      if (rank2) {
        const r = buyTuneCardRank(shop, player, rank2.id, 1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      } else if (rank9) {
        const r = buyTuneCardRank(shop, player, rank9.id, -1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      } else if (rank1) {
        const r = buyTuneCardRank(shop, player, rank1.id, 1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      } else if (rank10) {
        const r = buyTuneCardRank(shop, player, rank10.id, -1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 焚化极端边缘点数 1 或 10（离核心带最远，直接删掉压缩牌库）
      if (player.deck.length > 22) {
        const incTarget =
          player.deck.find((c) => (c.rank === 1 || c.rank === 10) && c.element !== 'thunder') ??
          player.deck.find((c) => c.rank === 1 || c.rank === 10);
        if (incTarget) {
          const r = buyIncinerateCard(shop, player, incTarget.id);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      // 染核心带 3..8 的非雷牌 -> 雷（保障顺子几乎必含雷触发雷门共鸣，避开已满 6 份目标）
      const thunderCount = player.deck.filter((c) => c.element === 'thunder').length;
      if (thunderCount < 16) {
        const dyeTarget = player.deck.find(
          (c) =>
            c.element !== 'thunder' &&
            c.rank >= 3 &&
            c.rank <= 8 &&
            countDeckCopies(player.deck, 'thunder', c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        );
        if (dyeTarget) {
          const r = buyDyeCardElement(shop, player, dyeTarget.id, 'thunder');
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      break;
    }

    case 'shadow_heavy_rank': {
      // 若 6 号位刷出「重牌符牌包」且余墨充裕，先低价开包挑未满 6 份的核心点 2/3 或最高密度点数牌
      const packSlot = shop.slots[6];
      if (
        packSlot &&
        !packSlot.sold &&
        packSlot.category === 'card_pack' &&
        packSlot.packKind === 'heavy_rank' &&
        player.inkDrops >= packSlot.price + Math.max(16, reservedInkForLockedCore)
      ) {
        const openP = buyShelfItem(shop, player, 6, rng, { wickPoolMode: 'full' });
        if (openP.ok && openP.state.pendingCardPack) {
          shop = openP.state;
          player = openP.player;
          let cardGuard = 0;
          while (shop.pendingCardPack && cardGuard < 4) {
            cardGuard += 1;
            const choices = shop.pendingCardPack.choices;
            let bestIdx = -1;
            let bestScore = -1;
            for (let ci = 0; ci < choices.length; ci++) {
              const c = choices[ci]!;
              if (
                countDeckCopies(player.deck, c.element, c.rank) >= MAX_SAME_ELEMENT_RANK_COPIES
              ) {
                continue;
              }
              const rankCount = countDeckRankCopies(player.deck, c.rank);
              const score =
                (c.rank === 2 ? 1200 : c.rank === 3 ? 1000 : 0) +
                rankCount * 20 +
                (c.element === 'shadow' ? 10 : 0) +
                (c.seal !== 'none' ? 5 : 0);
              if (score > bestScore) {
                bestScore = score;
                bestIdx = ci;
              }
            }
            const res =
              bestIdx !== -1
                ? pickCardFromPack(shop, player, bestIdx)
                : skipCardPack(shop, player);
            if (res.ok) {
              shop = res.state;
              player = res.player;
            } else {
              const skipped = skipCardPack(shop, player);
              if (skipped.ok) {
                shop = skipped.state;
                player = skipped.player;
              }
              break;
            }
          }
        }
      }
      // 牌组偏厚（> 40 张）时先焚化 1 张高点杂牌（5..10 非影优先），避免只复不删导致牌库膨胀稀释四/五条密度
      let incineratedThisNight = false;
      if (player.deck.length > 40) {
        const incTarget =
          player.deck.find((c) => c.rank >= 5 && c.element !== 'shadow') ??
          player.deck.find((c) => c.rank >= 5);
        if (incTarget) {
          const r = buyIncinerateCard(shop, player, incTarget.id);
          if (r.ok) {
            shop = r.state;
            player = r.player;
            incineratedThisNight = true;
          }
        }
      }
      // 集中复制主重牌点 2（影 2 满 6 份后切其余元素 2，再切影 3 / 其余 3），单牌面均严守 < 6 硬上限
      const dupTarget =
        player.deck.find(
          (c) =>
            c.element === 'shadow' &&
            c.rank === 2 &&
            countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        ) ??
        player.deck.find(
          (c) =>
            c.rank === 2 &&
            countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        ) ??
        player.deck.find(
          (c) =>
            c.element === 'shadow' &&
            c.rank === 3 &&
            countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        ) ??
        player.deck.find(
          (c) =>
            c.rank === 3 &&
            countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        );
      if (dupTarget) {
        const r = buyDuplicateCard(shop, player, dupTarget.id, rng);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 调点：把 1 -> 2 或 4 -> 3，向核心重牌点数汇聚（跳过目标已达 6 份的牌面）
      const r1 = player.deck.find(
        (c) =>
          c.rank === 1 &&
          countDeckCopies(player.deck, c.element, 2) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      const r4 = player.deck.find(
        (c) =>
          c.rank === 4 &&
          countDeckCopies(player.deck, c.element, 3) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      if (r1) {
        const r = buyTuneCardRank(shop, player, r1.id, 1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      } else if (r4) {
        const r = buyTuneCardRank(shop, player, r4.id, -1);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 染核心点 2/3 非影牌 -> 影（避开目标已满 6 份）
      const dyeTarget = player.deck.find(
        (c) =>
          c.element !== 'shadow' &&
          (c.rank === 2 || c.rank === 3) &&
          countDeckCopies(player.deck, 'shadow', c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      if (dyeTarget) {
        const r = buyDyeCardElement(shop, player, dyeTarget.id, 'shadow');
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 若尚未使用本夜焚化且牌库 > 22 张，继续清理远离核心点的高点杂牌（5..10 非影优先）
      if (!incineratedThisNight && player.deck.length > 22) {
        const incTarget =
          player.deck.find((c) => c.rank >= 5 && c.element !== 'shadow') ??
          player.deck.find((c) => c.rank >= 5);
        if (incTarget) {
          const r = buyIncinerateCard(shop, player, incTarget.id);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      break;
    }

    case 'ember_frost_fusion': {
      // 染雷/影牌为烬或霜中较稀缺者，提纯 50/50 烬霜双色牌库（避开目标已满 6 份）
      const emberCnt = player.deck.filter((c) => c.element === 'ember').length;
      const frostCnt = player.deck.filter((c) => c.element === 'frost').length;
      const targetEl: ElementType = emberCnt <= frostCnt ? 'ember' : 'frost';
      const dyeTarget = player.deck.find(
        (c) =>
          (c.element === 'thunder' || c.element === 'shadow') &&
          countDeckCopies(player.deck, targetEl, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
      );
      if (dyeTarget) {
        const r = buyDyeCardElement(shop, player, dyeTarget.id, targetEl);
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      // 焚化雷/影杂牌（保留锁定核心灯芯的预留墨滴）
      if (player.deck.length > 22 && player.inkDrops >= reservedInkForLockedCore + 16) {
        const incTarget = player.deck.find(
          (c) => c.element === 'thunder' || c.element === 'shadow',
        );
        if (incTarget) {
          const r = buyIncinerateCard(shop, player, incTarget.id);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      // 余墨充裕且已装核心并蒂/双响或无锁定核心时，优先调点向 4–8 核心带收敛，并复制中段烬/霜牌增加两对与融合密度
      if (player.inkDrops >= Math.max(36, reservedInkForLockedCore + 22)) {
        const edgeLow = player.deck.find(
          (c) =>
            (c.element === 'ember' || c.element === 'frost') &&
            (c.rank === 1 || c.rank === 2) &&
            countDeckCopies(player.deck, c.element, c.rank + 1) < MAX_SAME_ELEMENT_RANK_COPIES,
        );
        const edgeHigh = player.deck.find(
          (c) =>
            (c.element === 'ember' || c.element === 'frost') &&
            (c.rank === 10 || c.rank === 9) &&
            countDeckCopies(player.deck, c.element, c.rank - 1) < MAX_SAME_ELEMENT_RANK_COPIES,
        );
        if (edgeLow) {
          const r = buyTuneCardRank(shop, player, edgeLow.id, 1);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        } else if (edgeHigh) {
          const r = buyTuneCardRank(shop, player, edgeHigh.id, -1);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      if (player.inkDrops >= Math.max(40, reservedInkForLockedCore + 24)) {
        const dupTarget = player.deck.find(
          (c) =>
            c.element === targetEl &&
            c.rank >= 5 &&
            c.rank <= 9 &&
            countDeckCopies(player.deck, c.element, c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        );
        if (dupTarget) {
          const r = buyDuplicateCard(shop, player, dupTarget.id, rng);
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      break;
    }

    case 'ember_high_card_cycle': {
      // 优先给低点杂牌盖「墨封」实现伴随弃置墨爆 + 免费补摸循环，给高点烬牌盖「朱砂」
      const inkSealCount = player.deck.filter((c) => c.seal === 'ink_seal').length;
      if (inkSealCount < 6) {
        const sealTarget = player.deck
          .filter((c) => c.seal === 'none' && c.rank <= 5)
          .sort((a, b) => a.rank - b.rank)[0];
        if (sealTarget) {
          const r = buyApplyWaxSeal(shop, player, sealTarget.id, 'ink_seal');
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      } else {
        const cinTarget = player.deck
          .filter((c) => c.seal === 'none' && c.element === 'ember' && c.rank >= 8)
          .sort((a, b) => b.rank - a.rank)[0];
        if (cinTarget) {
          const r = buyApplyWaxSeal(shop, player, cinTarget.id, 'cinnabar');
          if (r.ok) {
            shop = r.state;
            player = r.player;
          }
        }
      }
      // 染高点非烬牌 -> 烬（吃满焚书生 2× 筹码与余烬，避开目标已满 6 份）
      const dyeTarget = player.deck
        .filter(
          (c) =>
            c.element !== 'ember' &&
            c.rank >= 7 &&
            countDeckCopies(player.deck, 'ember', c.rank) < MAX_SAME_ELEMENT_RANK_COPIES,
        )
        .sort((a, b) => b.rank - a.rank)[0];
      if (dyeTarget) {
        const r = buyDyeCardElement(shop, player, dyeTarget.id, 'ember');
        if (r.ok) {
          shop = r.state;
          player = r.player;
        }
      }
      break;
    }
  }

  // 6. 刷店寻找未齐核心灯芯（最多 2 次刷新，保留基础资金避免空囊）
  const maxRerolls = player.wicks.length < 4 ? 2 : 1;
  for (let rr = 0; rr < maxRerolls; rr++) {
    const hasCoreWick = player.wicks.some((w) => w.id === blueprint.primaryWicks[0]);
    if (player.wicks.length >= 5 && hasCoreWick) break;
    const rrCost = getCurrentRerollPrice(shop);
    if (player.inkDrops < rrCost + 18) break;
    const rrRes = rerollShop(shop, player, rng, { wickPoolMode: 'full' });
    if (!rrRes.ok) break;
    shop = rrRes.state;
    player = rrRes.player;
    buyWishlistedWicksOnShelf();
  }

  // 7. 若货架上刷出了买不起且尚未锁定的核心灯芯，锁定带到下一夜！
  for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
    const slot = shop.slots[slotIdx];
    if (
      slot &&
      !slot.sold &&
      !slot.locked &&
      slot.category === 'wick' &&
      !hasAntiSynergy(slot.wickId) &&
      getWickPriorityRank(blueprint, slot.wickId) < 5
    ) {
      shop = toggleLockSlot(shop, slotIdx);
    }
  }

  return {
    player: optimizeWickOrder(player),
    lockedForNextNight: shop.slots,
  };
}

/**
 * 6. M2 构筑驱动牌型分化验收套件：
 * 5 条构筑路线 × 10 夜完整含夜市闭环蒙特卡洛（全部真实 CardEngine + 真实 ShopEngine + 真实经济），
 * 验证各路线成型期（第 6–10 夜）主力牌型占比 >= 40%、无单一牌型垄断（<= 60%）与第 10 夜强度均衡（0.55×–1.85×）。
 */
export function runBuildDifferentiationSuite(
  options: BuildDifferentiationOptions = {},
): BuildDifferentiationReport {
  const runsPerArchetype = Math.max(5, Math.floor(options.runsPerArchetype ?? 40));
  const nightsPerRun = Math.max(6, Math.floor(options.nightsPerRun ?? 10));
  const matureStartNight = Math.max(
    1,
    Math.min(nightsPerRun, Math.floor(options.matureStartNight ?? 6)),
  );
  const seed = options.seed ?? 'inkwick-m2-build-diff-v1';

  // 防回归校验：所有路线心愿单灯芯必须真实存在于 WICKS_BY_ID
  for (const bp of BUILD_ARCHETYPE_BLUEPRINTS) {
    for (const id of [...bp.primaryWicks, ...bp.secondaryWicks, ...(bp.antiSynergyWickIds ?? [])]) {
      if (!WICKS_BY_ID[id]) {
        throw new Error(`runBuildDifferentiationSuite: unknown wick id "${id}" in "${bp.id}"`);
      }
    }
  }

  interface RawArchetypeAccum {
    readonly blueprint: BuildArchetypeBlueprint;
    readonly fullHandCounts: Record<HandType, number>;
    readonly matureHandCounts: Record<HandType, number>;
    fullCasts: number;
    matureCasts: number;
    matureFusions: number;
    maturePlayedCards: number;
    matureDrawn: number;
    matureBurned: number;
    matureNightsCount: number;
    night10DamageSum: number;
    night10ManualLevelSum: number;
    night10DeckSizeSum: number;
    readonly wickFreq: Map<string, number>;
  }

  const rawResults: RawArchetypeAccum[] = [];

  for (let bi = 0; bi < BUILD_ARCHETYPE_BLUEPRINTS.length; bi++) {
    const bp = BUILD_ARCHETYPE_BLUEPRINTS[bi]!;
    const acc: RawArchetypeAccum = {
      blueprint: bp,
      fullHandCounts: emptyHandRecord(),
      matureHandCounts: emptyHandRecord(),
      fullCasts: 0,
      matureCasts: 0,
      matureFusions: 0,
      maturePlayedCards: 0,
      matureDrawn: 0,
      matureBurned: 0,
      matureNightsCount: 0,
      night10DamageSum: 0,
      night10ManualLevelSum: 0,
      night10DeckSizeSum: 0,
      wickFreq: new Map<string, number>(),
    };

    for (let runIdx = 0; runIdx < runsPerArchetype; runIdx++) {
      const rng = new SeededRng(`${seed}:${bp.id}:run:${runIdx}`);
      let player: ShopPlayerSnapshot = {
        ...createInitialShopPlayer(bp.walkerId, 0),
        weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      };
      let lockedSlots: readonly ShopShelfItem[] = [];
      let killsThisRun = 0;

      const engine = createCardEngine({
        deck: player.deck,
        rng,
        walkerId: bp.walkerId,
        openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
        config: { drawInterval: DEFAULT_DRAW_INTERVAL },
        handStatsTable: HAND_BASE_STATS,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
      });

      for (let night = 1; night <= nightsPerRun; night++) {
        engine.setEquippedWicks(player.wicks);
        const startRes = engine.startNight(night, player.walkerId, rng, {
          deck: player.deck,
          handLimit: player.stats.handLimit,
          openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
        });

        const isMature = night >= matureStartNight;
        if (isMature) {
          acc.matureNightsCount += 1;
          acc.matureDrawn += startRes.drawn.length;
        }

        const evalOpts = collectHandEvalOptions(player.wicks, WICKS_BY_ID);
        const passiveHandDelta = player.wicks.reduce(
          (sum, w) => sum + (WICKS_BY_ID[w.id]?.ruleModifiers?.maxHandSizeDelta ?? 0),
          0,
        );
        const effectiveHandLimit = Math.max(1, player.stats.handLimit + passiveHandDelta);
        const durationSec = getBuildNightDurationSec(night);
        const dt = 0.2;
        const totalSteps = Math.round(durationSec / dt);

        let nightEffectiveDamage = 0;
        let nightBonusInk = 0;
        let burnedThisNight = 0;
        let recentDashSteps = 0;
        let handDirty = true;

        for (let step = 0; step < totalSteps; step++) {
          // 模拟约每 4.4s 一次常规走位冲刺（驱动夜行摸牌 & 步雷诀冲刺增伤）
          if (step > 0 && step % 22 === 0) {
            recentDashSteps = 15; // 3.0s 窗口
            const dashRes = engine.onCombatEvent(
              { type: 'player_dashed', tick: step, x: 0, y: 0, dirX: 1, dirY: 0 },
              player.stats.handLimit,
              rng,
            );
            if (isMature) {
              acc.matureDrawn += dashRes.drawn.length;
              acc.matureBurned += dashRes.burnedOut.length;
            }
            burnedThisNight += dashRes.burnedOut.length;
            if (dashRes.drawn.length > 0 || dashRes.burnedOut.length > 0) {
              handDirty = true;
            }
          } else if (recentDashSteps > 0) {
            recentDashSteps -= 1;
          }

          if (
            handDirty &&
            engine.getCastCooldownRemaining() <= 0 &&
            engine.getHand().length > 0
          ) {
            handDirty = false;
            const thunderChainsContext = bp.id === 'thunder_straight' ? 3 : 0;
            const frozenTargetCount = bp.id === 'frost_flush' ? 2 : 0;
            const chosen = chooseCombatCastForArchetype(
              engine.getHand(),
              effectiveHandLimit,
              bp,
              evalOpts,
              player,
              night,
              burnedThisNight,
              recentDashSteps > 0 ? 1 : 0,
              thunderChainsContext,
              frozenTargetCount,
            );
            if (chosen && chosen.length > 0) {
              const castCtx: CardCastContext = {
                night,
                inkDrops: player.inkDrops,
                killsThisRun,
                walkerId: player.walkerId,
                wicks: player.wicks,
                manualLevels: player.manualLevels,
                frozenTargetCount,
                dashesRecently: recentDashSteps > 0 ? 1 : 0,
                thunderChainsContext,
              };
              const breakdown = engine.cast(chosen, castCtx, rng);
              if (breakdown) {
                handDirty = true;
                const spellMult = breakdown.fusionType
                  ? FUSION_META[breakdown.fusionType].spellMultiplier
                  : ELEMENT_META[breakdown.primaryElement].spellMultiplier;
                const freezeBoost =
                  frozenTargetCount > 0
                    ? Math.min(
                        1.6,
                        1 + (breakdown.spellModifiers.frozenTargetDamageMult - 1) * 0.4,
                      )
                    : 1;
                const critChance = Math.min(
                  0.95,
                  player.stats.critChance + breakdown.spellModifiers.critChanceBonus,
                );
                const critExpectedMult = 1 + critChance * 0.75;
                const castDamage =
                  breakdown.finalScore *
                  (1 + breakdown.retriggerCount) *
                  spellMult *
                  freezeBoost *
                  critExpectedMult;

                nightEffectiveDamage += castDamage;
                nightBonusInk += breakdown.inkDropDelta;

                acc.fullCasts += 1;
                acc.fullHandCounts[breakdown.handType] += 1;
                if (isMature) {
                  acc.matureCasts += 1;
                  acc.matureHandCounts[breakdown.handType] += 1;
                  acc.maturePlayedCards += breakdown.playedCardIds.length;
                  if (breakdown.fusionType !== null) {
                    acc.matureFusions += 1;
                  }
                }

                // 单一所有权补摸（墨封伴随弃置等）
                if (breakdown.bonusDrawCount > 0) {
                  const bonusRes = engine.drawCards(
                    breakdown.bonusDrawCount,
                    player.stats.handLimit,
                    rng,
                  );
                  if (isMature) {
                    acc.matureDrawn += bonusRes.drawn.length;
                    acc.matureBurned += bonusRes.burnedOut.length;
                  }
                  burnedThisNight += bonusRes.burnedOut.length;
                }

                // 模拟法术击杀与法术暴击事件（驱动拾遗 / 影随 / 无面灯芯）
                for (let k = 0; k < 4; k++) {
                  killsThisRun += 1;
                  engine.onCombatEvent(
                    {
                      type: 'enemy_killed',
                      tick: step,
                      enemyId: killsThisRun,
                      kind: 'ink_spirit',
                      elite: false,
                      x: 0,
                      y: 0,
                    },
                    player.stats.handLimit,
                    rng,
                  );
                }
                if (rng.chance(critChance)) {
                  const critRes = engine.onCombatEvent(
                    {
                      type: 'damage_dealt',
                      tick: step,
                      enemyId: 1,
                      x: 0,
                      y: 0,
                      amount: Math.round(castDamage),
                      crit: true,
                      element: breakdown.primaryElement,
                      isSpell: true,
                    },
                    player.stats.handLimit,
                    rng,
                  );
                  if (isMature) {
                    acc.matureDrawn += critRes.drawn.length;
                    acc.matureBurned += critRes.burnedOut.length;
                  }
                }
              }
            }
          }

          const prevCd = engine.getCastCooldownRemaining();
          const tickRes = engine.tick(dt, player.stats.drawSpeed, player.stats.handLimit, rng);
          if (tickRes.drawn) {
            handDirty = true;
            if (isMature) acc.matureDrawn += 1;
          }
          if (tickRes.burnedOut) {
            handDirty = true;
            burnedThisNight += 1;
            if (isMature) acc.matureBurned += 1;
            engine.onCombatEvent(
              { type: 'card_burned_out', tick: step, card: tickRes.burnedOut },
              player.stats.handLimit,
              rng,
            );
          }
          if (prevCd > 0 && engine.getCastCooldownRemaining() <= 0) {
            handDirty = true;
          }
        }

        // 夜末结算：移除碎裂琉璃牌 + 同步成长层数 + 透传 player.wicks 给 settleNightEndEconomy 结算灯芯夜末收益与利息
        const shatteredIds = engine.getDestroyedPile().map((c) => c.id);
        if (shatteredIds.length > 0) {
          player = { ...player, deck: removeCardsFromDeck(player.deck, shatteredIds) };
        }
        player = { ...player, wicks: engine.getEquippedWicks() };

        if (night === nightsPerRun) {
          acc.night10DamageSum += nightEffectiveDamage;
          acc.night10ManualLevelSum += player.manualLevels[bp.primaryManual] ?? 1;
          acc.night10DeckSizeSum += player.deck.length;
          for (let w = 0; w < player.wicks.length; w++) {
            const wid = player.wicks[w]!.id;
            acc.wickFreq.set(wid, (acc.wickFreq.get(wid) ?? 0) + 1);
          }
        } else {
          const dropInk = 38 + night * 4 + nightBonusInk;
          const settlement = settleNightEndEconomy(
            player.inkDrops + dropInk,
            night,
            player.walkerId,
            player.wicks,
          );
          player = { ...player, inkDrops: settlement.inkAfter };

          const shopOutcome = runShopNightForArchetype(night, player, lockedSlots, bp, rng);
          player = shopOutcome.player;
          lockedSlots = shopOutcome.lockedForNextNight;
        }
      }
    }

    rawResults.push(acc);
  }

  // 计算第 10 夜 5 路线伤害中位数
  const night10Damages = rawResults
    .map((r) => Math.round(r.night10DamageSum / runsPerArchetype))
    .sort((a, b) => a - b);
  const mid = Math.floor(night10Damages.length / 2);
  const night10MedianDamage =
    night10Damages.length % 2 === 1
      ? night10Damages[mid]!
      : Math.round((night10Damages[mid - 1]! + night10Damages[mid]!) / 2);

  const normalizeDist = (counts: Record<HandType, number>, total: number): Record<HandType, number> => {
    const out = emptyHandRecord();
    for (const ht of HAND_TYPES_ASCENDING) {
      out[ht] = total > 0 ? roundNum(counts[ht] / total) : 0;
    }
    return out;
  };

  const archetypes: BuildArchetypeMetrics[] = rawResults.map((acc) => {
    const bp = acc.blueprint;
    const fullRunHandDist = normalizeDist(acc.fullHandCounts, acc.fullCasts);
    const matureHandDist = normalizeDist(acc.matureHandCounts, acc.matureCasts);

    let matureSigCount = 0;
    for (const ht of bp.signatureHandTypes) {
      matureSigCount += acc.matureHandCounts[ht];
    }
    const matureSignatureRate = acc.matureCasts > 0 ? roundNum(matureSigCount / acc.matureCasts) : 0;

    let matureTopHandType: HandType = 'high_card';
    let topShare = -1;
    for (const ht of HAND_TYPES_ASCENDING) {
      if (matureHandDist[ht] > topShare) {
        topShare = matureHandDist[ht];
        matureTopHandType = ht;
      }
    }

    const matureFusionRate = acc.matureCasts > 0 ? roundNum(acc.matureFusions / acc.matureCasts) : 0;
    const matureAvgPlayedCardsPerCast =
      acc.matureCasts > 0 ? roundNum(acc.maturePlayedCards / acc.matureCasts, 2) : 0;
    const matureAvgCastsPerNight =
      acc.matureNightsCount > 0 ? roundNum(acc.matureCasts / acc.matureNightsCount, 2) : 0;
    const matureBurnoutRate =
      acc.matureDrawn > 0 ? roundNum(acc.matureBurned / acc.matureDrawn) : 0;
    const night10AvgEffectiveDamage = Math.round(acc.night10DamageSum / runsPerArchetype);
    const night10RatioVsMedian =
      night10MedianDamage > 0 ? roundNum(night10AvgEffectiveDamage / night10MedianDamage, 2) : 1;

    const topEquippedWickIds = Array.from(acc.wickFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([id]) => id);

    // 严格按制作人与 designer 验收红线判定各路线是否达标
    let passedSignatureGoal = false;
    switch (bp.id) {
      case 'frost_flush':
        passedSignatureGoal =
          matureHandDist.flush >= 0.4 && matureTopHandType === 'flush';
        break;
      case 'thunder_straight':
        passedSignatureGoal =
          matureHandDist.straight >= 0.4 && matureTopHandType === 'straight';
        break;
      case 'shadow_heavy_rank':
        passedSignatureGoal =
          matureSignatureRate >= 0.4 && matureSignatureRate > matureHandDist.pair;
        break;
      case 'ember_frost_fusion':
        passedSignatureGoal = matureSignatureRate >= 0.4 && matureFusionRate >= 0.25;
        break;
      case 'ember_high_card_cycle':
        passedSignatureGoal =
          matureHandDist.high_card >= 0.4 && matureAvgPlayedCardsPerCast >= 3.2;
        break;
    }

    return {
      id: bp.id,
      name: bp.name,
      walkerId: bp.walkerId,
      runsSimulated: runsPerArchetype,
      fullRunHandDist,
      matureHandDist,
      matureSignatureRate,
      signatureLabel: bp.signatureLabel,
      matureTopHandType,
      matureFusionRate,
      matureAvgPlayedCardsPerCast,
      matureAvgCastsPerNight,
      matureBurnoutRate,
      night10AvgEffectiveDamage,
      night10RatioVsMedian,
      night10AvgSignatureManualLevel: roundNum(acc.night10ManualLevelSum / runsPerArchetype, 2),
      night10AvgDeckSize: roundNum(acc.night10DeckSizeSum / runsPerArchetype, 1),
      topEquippedWickIds,
      passedSignatureGoal,
    };
  });

  // 5 路线跨构筑均值分布
  const crossBuildFullRunHandDist = emptyHandRecord();
  const crossBuildMatureHandDist = emptyHandRecord();
  for (const ht of HAND_TYPES_ASCENDING) {
    let sumFull = 0;
    let sumMature = 0;
    for (const a of archetypes) {
      sumFull += a.fullRunHandDist[ht];
      sumMature += a.matureHandDist[ht];
    }
    crossBuildFullRunHandDist[ht] = roundNum(sumFull / archetypes.length);
    crossBuildMatureHandDist[ht] = roundNum(sumMature / archetypes.length);
  }

  let maxCrossBuildFullRunShare = 0;
  let maxCrossBuildFullRunHandType: HandType = 'high_card';
  let maxCrossBuildMatureShare = 0;
  let maxCrossBuildMatureHandType: HandType = 'high_card';
  for (const ht of HAND_TYPES_ASCENDING) {
    if (crossBuildFullRunHandDist[ht] > maxCrossBuildFullRunShare) {
      maxCrossBuildFullRunShare = crossBuildFullRunHandDist[ht];
      maxCrossBuildFullRunHandType = ht;
    }
    if (crossBuildMatureHandDist[ht] > maxCrossBuildMatureShare) {
      maxCrossBuildMatureShare = crossBuildMatureHandDist[ht];
      maxCrossBuildMatureHandType = ht;
    }
  }

  const failures: string[] = [];
  for (const a of archetypes) {
    if (!a.passedSignatureGoal) {
      failures.push(
        `${a.name} (${a.id}) 未达主力分化红线：主力占比 ${(a.matureSignatureRate * 100).toFixed(1)}%, top=${a.matureTopHandType}, fusion=${(a.matureFusionRate * 100).toFixed(1)}%, avgCards=${a.matureAvgPlayedCardsPerCast}`,
      );
    }
    if (a.night10RatioVsMedian < 0.55 || a.night10RatioVsMedian > 1.85) {
      failures.push(
        `${a.name} (${a.id}) 第${nightsPerRun}夜强度越界：${a.night10RatioVsMedian.toFixed(2)}× (需 0.55×–1.85×)`,
      );
    }
  }
  if (maxCrossBuildFullRunShare > 0.6) {
    failures.push(
      `全期跨构筑单一牌型垄断：${maxCrossBuildFullRunHandType} 占 ${(maxCrossBuildFullRunShare * 100).toFixed(1)}% (> 60%)`,
    );
  }
  if (maxCrossBuildMatureShare > 0.6) {
    failures.push(
      `成型期跨构筑单一牌型垄断：${maxCrossBuildMatureHandType} 占 ${(maxCrossBuildMatureShare * 100).toFixed(1)}% (> 60%)`,
    );
  }

  const allArchetypesPassedSignature = archetypes.every((a) => a.passedSignatureGoal);
  const noMonopolyFullRun = maxCrossBuildFullRunShare <= 0.6;
  const noMonopolyMature = maxCrossBuildMatureShare <= 0.6;
  const healthyNight10PowerSpread = archetypes.every(
    (a) => a.night10RatioVsMedian >= 0.55 && a.night10RatioVsMedian <= 1.85,
  );

  return {
    seed,
    runsPerArchetype,
    nightsPerRun,
    matureStartNight,
    archetypes,
    crossBuildFullRunHandDist,
    crossBuildMatureHandDist,
    maxCrossBuildFullRunShare,
    maxCrossBuildFullRunHandType,
    maxCrossBuildMatureShare,
    maxCrossBuildMatureHandType,
    night10MedianDamage,
    guardrails: {
      allArchetypesPassedSignature,
      noMonopolyFullRun,
      noMonopolyMature,
      healthyNight10PowerSpread,
      allPassed:
        allArchetypesPassedSignature &&
        noMonopolyFullRun &&
        noMonopolyMature &&
        healthyNight10PowerSpread,
      failures,
    },
  };
}

/**
 * 将 M2 构筑驱动牌型分化验收报告格式化为 Markdown 表格（可直接贴入 `docs/BALANCE.md` §11）。
 */
export function formatBuildDifferentiationMarkdown(report: BuildDifferentiationReport): string {
  const lines: string[] = [];
  const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

  lines.push(
    `# 《墨烛牌局》M2 构筑驱动牌型分化验收报告（5 路线 × ${report.nightsPerRun} 夜 × ${report.runsPerArchetype} 局/路线）`,
  );
  lines.push('');
  lines.push(`## 1. 各路线成型期（第 ${report.matureStartNight}–${report.nightsPerRun} 夜）主力牌型分化与第 ${report.nightsPerRun} 夜强度`);
  lines.push('');
  lines.push(
    `| 构筑路线 | 行者 | 达标 | 主力指标 | 主力占比 | #1 牌型 | 对子占比 | 融合率 | 均张/发 | 均发/夜 | 燃尽率 | 第${report.nightsPerRun}夜均伤 | 相对中位 | 主诀Lv | 牌组张 |`,
  );
  lines.push('|---|---|:---:|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const a of report.archetypes) {
    lines.push(
      `| ${a.name} | \`${a.walkerId}\` | ${a.passedSignatureGoal ? '✅' : '❌'} | ${a.signatureLabel} | **${pct(a.matureSignatureRate)}** | \`${a.matureTopHandType}\` | ${pct(a.matureHandDist.pair)} | ${pct(a.matureFusionRate)} | ${a.matureAvgPlayedCardsPerCast.toFixed(2)} | ${a.matureAvgCastsPerNight.toFixed(1)} | ${pct(a.matureBurnoutRate)} | ${a.night10AvgEffectiveDamage.toLocaleString('en-US')} | ${a.night10RatioVsMedian.toFixed(2)}× | Lv.${a.night10AvgSignatureManualLevel.toFixed(1)} | ${a.night10AvgDeckSize.toFixed(1)} |`,
    );
  }

  lines.push('');
  lines.push(`## 2. 成型期（第 ${report.matureStartNight}–${report.nightsPerRun} 夜）各路线详细牌型分布`);
  lines.push('');
  lines.push(
    '| 构筑路线 | 散牌 | 对子 | 两对 | 三条 | 顺子 | 同素 | 葫芦 | 四条 | 同顺 | 五条 | 常见核心灯芯 |',
  );
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|');
  for (const a of report.archetypes) {
    const d = a.matureHandDist;
    lines.push(
      `| ${a.name} | ${pct(d.high_card)} | ${pct(d.pair)} | ${pct(d.two_pair)} | ${pct(d.three_of_a_kind)} | ${pct(d.straight)} | ${pct(d.flush)} | ${pct(d.full_house)} | ${pct(d.four_of_a_kind)} | ${pct(d.straight_flush)} | ${pct(d.five_of_a_kind)} | ${a.topEquippedWickIds.map((id) => `\`${id}\``).join(', ')} |`,
    );
  }

  lines.push('');
  lines.push('## 3. 跨构筑均值反垄断校验（红线：单一牌型 ≤ 60%，成型期目标 < 35%）');
  lines.push('');
  lines.push('| 统计口径 | 散牌 | 对子 | 两对 | 三条 | 顺子 | 同素 | 葫芦 | 四条+ | 单一最高占比 | 判定 |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|');
  const df = report.crossBuildFullRunHandDist;
  const dm = report.crossBuildMatureHandDist;
  lines.push(
    `| 全期（1–${report.nightsPerRun}夜） | ${pct(df.high_card)} | ${pct(df.pair)} | ${pct(df.two_pair)} | ${pct(df.three_of_a_kind)} | ${pct(df.straight)} | ${pct(df.flush)} | ${pct(df.full_house)} | ${pct(df.four_of_a_kind + df.straight_flush + df.five_of_a_kind)} | \`${report.maxCrossBuildFullRunHandType}\` ${pct(report.maxCrossBuildFullRunShare)} | ${report.guardrails.noMonopolyFullRun ? '✅' : '❌'} |`,
  );
  lines.push(
    `| 成型期（${report.matureStartNight}–${report.nightsPerRun}夜） | ${pct(dm.high_card)} | ${pct(dm.pair)} | ${pct(dm.two_pair)} | ${pct(dm.three_of_a_kind)} | ${pct(dm.straight)} | ${pct(dm.flush)} | ${pct(dm.full_house)} | ${pct(dm.four_of_a_kind + dm.straight_flush + dm.five_of_a_kind)} | \`${report.maxCrossBuildMatureHandType}\` ${pct(report.maxCrossBuildMatureShare)} | ${report.guardrails.noMonopolyMature ? '✅' : '❌'} |`,
  );

  lines.push('');
  lines.push('## 4. 总验收结论');
  lines.push('');
  lines.push(`- 全部红线通过：${report.guardrails.allPassed ? '✅ PASS' : '❌ NEEDS TUNING'}`);
  if (report.guardrails.failures.length > 0) {
    for (const f of report.guardrails.failures) {
      lines.push(`- ⚠️ ${f}`);
    }
  }

  return lines.join('\n');
}

// ============================================================================
// 7. 10 夜急躁型 vs 耐心型总伤拉差与前 3 夜存活探针（handPowerMult 验收）
// ============================================================================

export type ImpatientPatientStyle = 'impatient' | 'patient';

export interface ImpatientVsPatientOptions {
  /** 模拟局数（默认 40） */
  readonly runs?: number;
  /** 模拟夜数（默认 10） */
  readonly nights?: number;
  /** 对照斗场武器 10 夜累计总伤档位（默认 [25_000, 35_000, 45_000]） */
  readonly weaponDamageBenchmarks?: readonly number[];
  /** 行者（默认 'lantern_bearer'） */
  readonly walkerId?: WalkerId;
  /** 确定性种子 */
  readonly seed?: string | number;
}

export interface ImpatientVsPatientNightRow {
  readonly night: number;
  readonly durationSec: number;
  readonly impatientAvgSpellDamage: number;
  readonly patientAvgSpellDamage: number;
  readonly spellRatio: number;
  readonly impatientAvgCasts: number;
  readonly patientAvgCasts: number;
  readonly impatientHighCardRate: number;
  readonly patientHighCardRate: number;
  readonly impatientBigHandRate: number;
  readonly patientBigHandRate: number;
  readonly patientFusionRate: number;
  readonly impatientAvgCardsPerCast: number;
  readonly patientAvgCardsPerCast: number;
  readonly patientBurnoutRate: number;
}

export interface ImpatientVsPatientWeaponSpreadRow {
  readonly weaponTotalDamage: number;
  readonly impatientTotalDamage: number;
  readonly patientTotalDamage: number;
  readonly totalDamageRatio: number;
  readonly meetsRedline: boolean;
}

export interface ImpatientVsPatientReport {
  readonly seed: string | number;
  readonly walkerId: WalkerId;
  readonly runsSimulated: number;
  readonly nightsSimulated: number;
  readonly generalistWickWishlist: readonly string[];
  readonly nightRows: readonly ImpatientVsPatientNightRow[];
  readonly earlyNights: {
    readonly night1ImpatientSpellDamage: number;
    readonly night1PatientSpellDamage: number;
    readonly night1To3ImpatientSpellDamage: number;
    readonly night1To3PatientSpellDamage: number;
    readonly night1To3SpellRatio: number;
    readonly night1ImpatientAvgCasts: number;
  };
  readonly cumulativeImpatientSpellDamage: number;
  readonly cumulativePatientSpellDamage: number;
  readonly pureSpellRatio: number;
  readonly weaponSpread: readonly ImpatientVsPatientWeaponSpreadRow[];
  readonly summary: {
    readonly impatientHighCardRate: number;
    readonly patientHighCardRate: number;
    readonly impatientBigHandRate: number;
    readonly patientBigHandRate: number;
    readonly impatientAvgCastsPerNight: number;
    readonly patientAvgCastsPerNight: number;
    readonly impatientAvgCardsPerCast: number;
    readonly patientAvgCardsPerCast: number;
    readonly patientBurnoutRate: number;
    readonly impatientNight10AvgWicks: number;
    readonly patientNight10AvgWicks: number;
  };
  readonly guardrails: {
    /** 10 夜累计纯法术比值 >= 2.5× */
    readonly pureSpellRatioPassed: boolean;
    /** 全部武器总伤档位（25k/35k/45k）含武器总伤比值 >= 1.60× */
    readonly weaponInclusiveRatioPassed: boolean;
    /** 急躁型第 1–3 夜存活不崩盘（第 1 夜纯法术均伤 >= 300，前 3 夜累计 >= 1,400） */
    readonly earlySurvivalPassed: boolean;
    readonly allPassed: boolean;
    readonly failures: readonly string[];
  };
}

/**
 * 急躁型与耐心型完全共享的通用泛用灯芯心愿单（不偏向任何单一特化牌型，全部经 WICKS_BY_ID 校验）。
 */
export const GENERALIST_WICK_WISHLIST: readonly string[] = [
  'wick_hundred_schools',
  'wick_boss_shears',
  'wick_faceless_wick',
  'wick_double_echo',
  'wick_miser_lamp',
  'wick_gleaner',
  'wick_remnant_ember',
  'wick_winter_ink',
  'wick_paper_mask',
  'wick_ghost_needle',
  'wick_cinnabar_furnace',
  'wick_reverse_paper',
  'wick_frozen_sleeve',
  'wick_step_lightning',
  'wick_quick_draw',
  'wick_night_walker',
  'wick_night_peddler',
  'wick_eternal_rime',
];

const IMPATIENT_MANUAL_PRIORITY: readonly HandType[] = [
  'high_card',
  'pair',
  'two_pair',
  'three_of_a_kind',
  'full_house',
  'flush',
  'straight',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
];

const PATIENT_MANUAL_PRIORITY: readonly HandType[] = [
  'full_house',
  'straight',
  'flush',
  'three_of_a_kind',
  'two_pair',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
  'pair',
  'high_card',
];

function generatePatientGeneralistCandidates(
  hand: readonly Card[],
  evalOpts: HandEvalOptions,
): number[][] {
  const n = hand.length;
  if (n === 0) return [];
  const out: number[][] = [];
  const seen = new Set<string>();
  const pushUnique = (indices: readonly number[] | null): void => {
    if (!indices || indices.length === 0 || indices.length > 5) return;
    const sorted = indices.slice().sort((a, b) => a - b);
    const key = sorted.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      out.push(sorted);
    }
  };

  const byRank: number[][] = Array.from({ length: 11 }, () => []);
  const byElement: Record<ElementType, number[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };
  for (let i = 0; i < n; i++) {
    const c = hand[i]!;
    byRank[c.rank]!.push(i);
    byElement[c.element].push(i);
  }

  const flushMin = evalOpts.flushMinCards ?? 5;
  const straightMin = evalOpts.straightMinCards ?? 5;
  const straightGap = evalOpts.straightMaxGap ?? 0;

  for (let e = 0; e < ELEMENTS.length; e++) {
    const idxs = byElement[ELEMENTS[e]!];
    if (idxs.length >= flushMin) {
      const sortedByVal = idxs
        .slice()
        .sort((a, b) => hand[b]!.rank - hand[a]!.rank);
      if (sortedByVal.length >= 5) pushUnique(sortedByVal.slice(0, 5));
      if (flushMin < 5) pushUnique(sortedByVal.slice(0, flushMin));
    }
  }

  pushUnique(findRuleAwareStraight(hand, straightMin, straightGap, undefined, true));
  pushUnique(findRuleAwareStraight(hand, straightMin, straightGap, undefined, false));
  if (straightMin === 4) {
    pushUnique(findRuleAwareStraight(hand, 5, straightGap, undefined, false));
  }

  const tripleRanks: number[] = [];
  const pairRanks: number[] = [];
  for (let r = 10; r >= 1; r--) {
    const len = byRank[r]!.length;
    if (len >= 5) pushUnique(byRank[r]!.slice(0, 5));
    if (len >= 4) pushUnique(byRank[r]!.slice(0, 4));
    if (len >= 3) {
      tripleRanks.push(r);
      pushUnique(byRank[r]!.slice(0, 3));
    } else if (len >= 2) {
      pairRanks.push(r);
    }
  }
  for (let ti = 0; ti < Math.min(2, tripleRanks.length); ti++) {
    const tRank = tripleRanks[ti]!;
    const tCards = byRank[tRank]!.slice(0, 3);
    const otherPairSources = [...pairRanks, ...tripleRanks.filter((r) => r !== tRank)];
    for (let pi = 0; pi < Math.min(3, otherPairSources.length); pi++) {
      pushUnique([...tCards, ...byRank[otherPairSources[pi]!]!.slice(0, 2)]);
    }
  }

  const allPairGroups = [...pairRanks, ...tripleRanks];
  if (allPairGroups.length >= 2) {
    const pairSubsetsOf = (arr: readonly number[]): number[][] => {
      const res: number[][] = [];
      for (let a = 0; a < arr.length; a++) {
        for (let b = a + 1; b < arr.length; b++) {
          res.push([arr[a]!, arr[b]!]);
        }
      }
      return res;
    };
    for (let i = 0; i < Math.min(3, allPairGroups.length); i++) {
      const sub1 = pairSubsetsOf(byRank[allPairGroups[i]!]!);
      for (let j = i + 1; j < Math.min(4, allPairGroups.length); j++) {
        const sub2 = pairSubsetsOf(byRank[allPairGroups[j]!]!);
        let pushedFusion = false;
        for (let a = 0; a < sub1.length && !pushedFusion; a++) {
          for (let b = 0; b < sub2.length && !pushedFusion; b++) {
            const cand = [...sub1[a]!, ...sub2[b]!];
            if (indicesTriggerFusion(hand, cand)) {
              pushUnique(cand);
              pushedFusion = true;
            }
          }
        }
        if (!pushedFusion) {
          pushUnique([...sub1[0]!, ...sub2[0]!]);
        }
      }
    }
  }

  const defaultBest = findBestCandidateFusionAware(hand);
  if (defaultBest) pushUnique(defaultBest.indices);
  if (allPairGroups.length >= 1) {
    pushUnique(byRank[allPairGroups[0]!]!.slice(0, 2));
  }

  let maxRankIdx = 0;
  for (let i = 1; i < n; i++) {
    if (hand[i]!.rank > hand[maxRankIdx]!.rank) maxRankIdx = i;
  }
  pushUnique([maxRankIdx]);
  if (n >= 3) {
    pushUnique(padOldestJunkFast(n, maxRankIdx, Math.min(3, n)));
  }

  return out;
}

function chooseImpatientOrPatientCast(
  style: ImpatientPatientStyle,
  hand: readonly Card[],
  handLimit: number,
  evalOpts: HandEvalOptions,
  player: ShopPlayerSnapshot,
  night: number,
  burnedThisNight: number,
  dashesRecently: number,
): number[] | null {
  if (hand.length === 0) return null;

  if (style === 'impatient') {
    // 急躁型：冷却一好立刻出当前能打的最佳即时牌；无对子直接打最高点数单张散牌，绝不等待蓄力
    const best = findBestCandidateFusionAware(hand);
    if (!best) return null;
    if (best.priority >= HAND_PRIORITY.pair) {
      return best.indices.slice();
    }
    return [best.indices[0]!];
  }

  // 耐心型：用真实 scoreHand 评估全部合法候选，绝不主动打 1 张散牌，有空位时蓄力凑大牌
  const candidates = generatePatientGeneralistCandidates(hand, evalOpts);
  if (candidates.length === 0) return null;

  let bestAny: {
    indices: number[];
    handType: HandType;
    priority: number;
    hasFusion: boolean;
    ev: number;
  } | null = null;

  for (let i = 0; i < candidates.length; i++) {
    const indices = candidates[i]!;
    const idxSet = new Set(indices);
    const played: Card[] = [];
    const held: Card[] = [];
    for (let k = 0; k < hand.length; k++) {
      if (idxSet.has(k)) played.push(hand[k]!);
      else held.push(hand[k]!);
    }

    const evaluation = evaluateHand(played, evalOpts);
    const res = scoreHand(evaluation, {
      handLevels: player.manualLevels,
      handStatsTable: HAND_BASE_STATS,
      wicks: player.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: handLimit,
      heldCards: held,
      handSizeBeforeCast: hand.length,
      totalDeckSize: player.deck.length,
      deckCards: player.deck,
      walkerId: player.walkerId,
      inkDrops: player.inkDrops,
      burnedThisNight,
      dashesRecently,
      thunderChainsContext: 0,
      frozenTargetCount: 0,
      nightNumber: night,
      isBossNight: night === 7 || night === 14 || night === 20,
      rng: PREVIEW_SILENT_RNG,
    });

    const spellMult = res.fusionType
      ? FUSION_META[res.fusionType].spellMultiplier
      : ELEMENT_META[res.primaryElement].spellMultiplier;
    const ev = res.finalScore * (1 + res.extraCasts) * spellMult;

    if (!bestAny || ev > bestAny.ev) {
      bestAny = {
        indices,
        handType: res.handType,
        priority: HAND_PRIORITY[res.handType],
        hasFusion: res.fusionType !== null,
        ev,
      };
    }
  }

  if (!bestAny) return null;

  const freeSlots = handLimit - hand.length;

  // 三条 / 同素 / 顺子 / 葫芦 / 四条 / 同顺 / 五条：直接出手
  if (bestAny.priority >= HAND_PRIORITY.three_of_a_kind) {
    return bestAny.indices;
  }
  // 两对：触发融合或剩余空位 <= 1 时果断出手，否则再看 1–2 张搏葫芦/同素/顺子
  if (bestAny.handType === 'two_pair') {
    if (bestAny.hasFusion || freeSlots <= 1) {
      return bestAny.indices;
    }
    return null;
  }
  // 单对子：剩余空位 >= 2 耐心蓄力；剩 1 空位若正听 4 张大牌也赌最后一张，否则果断出对子避免燃尽
  if (bestAny.handType === 'pair') {
    if (freeSlots >= 2) return null;
    if (freeSlots === 1 && hasFourToBigDraw(hand)) return null;
    return bestAny.indices;
  }
  // 散牌：绝不主动打 1 张散牌；仅满手卡死时携 2 张最旧杂牌清手 3 张（吃 0.65× 而非 0.30×）
  if (hand.length >= handLimit) {
    let maxRankIdx = 0;
    for (let i = 1; i < hand.length; i++) {
      if (hand[i]!.rank > hand[maxRankIdx]!.rank) maxRankIdx = i;
    }
    return padOldestJunkFast(hand.length, maxRankIdx, Math.min(3, hand.length));
  }
  return null;
}

function runGeneralistShopNight(
  night: number,
  playerIn: ShopPlayerSnapshot,
  prevLocked: readonly ShopShelfItem[],
  style: ImpatientPatientStyle,
  rng: Rng,
): { readonly player: ShopPlayerSnapshot; readonly lockedForNextNight: readonly ShopShelfItem[] } {
  let player = playerIn;
  let shop: ShopState = openNightShop(night, player, prevLocked, rng, { wickPoolMode: 'full' });
  const manualPriority =
    style === 'impatient' ? IMPATIENT_MANUAL_PRIORITY : PATIENT_MANUAL_PRIORITY;

  const getRank = (wickId: string): number => {
    const idx = GENERALIST_WICK_WISHLIST.indexOf(wickId);
    return idx === -1 ? 999 : idx;
  };

  const buyWishlistedWicks = (): void => {
    for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
      const slot = shop.slots[slotIdx];
      if (!slot || slot.sold || slot.category !== 'wick') continue;
      const priority = getRank(slot.wickId);
      if (priority >= 999) continue;

      if (player.wicks.length >= player.maxWickSlots) {
        let worstIdx = -1;
        let worstRank = priority;
        for (let w = 0; w < player.wicks.length; w++) {
          const r = getRank(player.wicks[w]!.id);
          if (r > worstRank) {
            worstRank = r;
            worstIdx = w;
          }
        }
        if (worstIdx !== -1) {
          const sellRes = sellWickInShop(shop, player, worstIdx);
          if (sellRes.ok) {
            shop = sellRes.state;
            player = sellRes.player;
          }
        }
      }

      if (player.inkDrops >= slot.price && player.wicks.length < player.maxWickSlots) {
        const res = buyShelfItem(shop, player, slotIdx, rng, { wickPoolMode: 'full' });
        if (res.ok) {
          shop = res.state;
          player = optimizeWickOrder(res.player);
        }
      } else if (priority < 6 && !slot.locked) {
        shop = toggleLockSlot(shop, slotIdx);
      }
    }
  };

  // 1. 优先买通用泛用灯芯
  buyWishlistedWicks();

  // 2. 计算已锁定高价灯芯的预留墨滴
  let reservedInk = 0;
  for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
    const slot = shop.slots[slotIdx];
    if (slot && !slot.sold && slot.locked && slot.category === 'wick') {
      reservedInk = Math.max(reservedInk, Math.max(0, slot.price - 36));
    }
  }

  // 3. 每夜买 7 号位「秘籍卷轴」并按流派选诀谱
  const manualSlot = shop.slots[7];
  if (manualSlot && !manualSlot.sold && player.inkDrops >= manualSlot.price + reservedInk) {
    const buyM = buyShelfItem(shop, player, 7, rng, { wickPoolMode: 'full' });
    if (buyM.ok && buyM.state.pendingManualPack) {
      shop = buyM.state;
      player = buyM.player;
      let pickGuard = 0;
      while (shop.pendingManualPack && pickGuard < 4) {
        pickGuard += 1;
        const choices = shop.pendingManualPack.choices;
        let bestChoiceIdx = 0;
        let bestRank = 999;
        for (let i = 0; i < choices.length; i++) {
          const r = manualPriority.indexOf(choices[i]!);
          const effRank = r === -1 ? 500 : r;
          if (effRank < bestRank) {
            bestRank = effRank;
            bestChoiceIdx = i;
          }
        }
        const picked = pickManualFromPack(shop, player, bestChoiceIdx);
        if (picked.ok) {
          shop = picked.state;
          player = picked.player;
        } else {
          const skipped = skipManualPack(shop, player);
          if (skipped.ok) {
            shop = skipped.state;
            player = skipped.player;
          }
          break;
        }
      }
    }
  }

  // 4. 若灯芯槽未满且资金充裕，最多刷新 2 次搜寻泛用灯芯
  const maxRerolls = player.wicks.length < 5 ? 2 : 1;
  for (let rr = 0; rr < maxRerolls; rr++) {
    if (player.wicks.length >= 5) break;
    const rrCost = getCurrentRerollPrice(shop);
    if (player.inkDrops < rrCost + Math.max(22, reservedInk + 16)) break;
    const rrRes = rerollShop(shop, player, rng, { wickPoolMode: 'full' });
    if (!rrRes.ok) break;
    shop = rrRes.state;
    player = rrRes.player;
    buyWishlistedWicks();
  }

  // 5. 若仍有富余墨滴，给牌组最高点无蜡封牌加 1 枚朱砂蜡封（双方完全一致的通用提升）
  if (player.inkDrops >= reservedInk + 26) {
    const sealTarget = player.deck
      .filter((c) => c.seal === 'none')
      .sort((a, b) => b.rank - a.rank)[0];
    if (sealTarget) {
      const r = buyApplyWaxSeal(shop, player, sealTarget.id, 'cinnabar');
      if (r.ok) {
        shop = r.state;
        player = r.player;
      }
    }
  }

  // 6. 锁定买不起的高优先级泛用灯芯带入下夜
  for (let slotIdx = 2; slotIdx <= 3; slotIdx++) {
    const slot = shop.slots[slotIdx];
    if (
      slot &&
      !slot.sold &&
      !slot.locked &&
      slot.category === 'wick' &&
      getRank(slot.wickId) < 6
    ) {
      shop = toggleLockSlot(shop, slotIdx);
    }
  }

  return {
    player: optimizeWickOrder(player),
    lockedForNextNight: shop.slots,
  };
}

/**
 * 7. 10 夜急躁型 vs 耐心型总伤拉差与前 3 夜存活探针：
 * 配对随机种子 + 真实 CardEngine (`openingDrawCount=5`, `drawInterval=2.2s`, `handLimit=8`, `castCooldown=1.0s`)
 * + 真实 ShopEngine + 共享通用泛用灯芯池，验证 `handPowerMult`（及散牌保底 1 倍）：
 * - 急躁型第 1–3 夜不崩盘；
 * - 10 夜累计纯法术比值 >= 2.5×；
 * - 折算斗场武器伤害 W ∈ {25k, 35k, 45k} 后 10 夜总伤比值均 >= 1.60×。
 */
export function runImpatientVsPatientSuite(
  options: ImpatientVsPatientOptions = {},
): ImpatientVsPatientReport {
  const runs = Math.max(5, Math.floor(options.runs ?? 40));
  const nights = Math.max(3, Math.floor(options.nights ?? 10));
  const walkerId: WalkerId = options.walkerId ?? 'lantern_bearer';
  const weaponBenchmarks = options.weaponDamageBenchmarks ?? [25_000, 35_000, 45_000];
  const seed = options.seed ?? 'inkwick-impatient-vs-patient-v1';

  for (const wid of GENERALIST_WICK_WISHLIST) {
    if (!WICKS_BY_ID[wid]) {
      throw new Error(`runImpatientVsPatientSuite: unknown generalist wick id "${wid}"`);
    }
  }

  interface NightAccum {
    spellDamage: number;
    casts: number;
    highCards: number;
    bigHands: number;
    fusions: number;
    playedCards: number;
    drawn: number;
    burned: number;
  }

  const makeAccums = (): NightAccum[] =>
    Array.from({ length: nights }, () => ({
      spellDamage: 0,
      casts: 0,
      highCards: 0,
      bigHands: 0,
      fusions: 0,
      playedCards: 0,
      drawn: 0,
      burned: 0,
    }));

  const impAcc = makeAccums();
  const patAcc = makeAccums();
  let impNight10WicksSum = 0;
  let patNight10WicksSum = 0;

  const simulateStyleRun = (style: ImpatientPatientStyle, runIdx: number): void => {
    const accs = style === 'impatient' ? impAcc : patAcc;
    let player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer(walkerId, 0),
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    let lockedSlots: readonly ShopShelfItem[] = [];
    let killsThisRun = 0;

    const initRng = new SeededRng(`${seed}:run:${runIdx}:init`);
    const engine = createCardEngine({
      deck: player.deck,
      rng: initRng,
      walkerId,
      openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
      config: { drawInterval: DEFAULT_DRAW_INTERVAL },
      handStatsTable: HAND_BASE_STATS,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
    });

    for (let night = 1; night <= nights; night++) {
      // 配对种子：同局同夜双方共享 100% 相同的洗牌与发牌起点及初始货架
      const combatRng = new SeededRng(`${seed}:run:${runIdx}:night:${night}:combat`);
      const shopRng = new SeededRng(`${seed}:run:${runIdx}:night:${night}:shop`);
      const acc = accs[night - 1]!;

      engine.setEquippedWicks(player.wicks);
      const startRes = engine.startNight(night, player.walkerId, combatRng, {
        deck: player.deck,
        handLimit: player.stats.handLimit,
        openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
      });
      acc.drawn += startRes.drawn.length;

      const evalOpts = collectHandEvalOptions(player.wicks, WICKS_BY_ID);
      const passiveHandDelta = player.wicks.reduce(
        (sum, w) => sum + (WICKS_BY_ID[w.id]?.ruleModifiers?.maxHandSizeDelta ?? 0),
        0,
      );
      const effectiveHandLimit = Math.max(1, player.stats.handLimit + passiveHandDelta);
      const durationSec = getBuildNightDurationSec(night);
      const dt = 0.2;
      const totalSteps = Math.round(durationSec / dt);

      let nightBonusInk = 0;
      let burnedThisNight = 0;
      let recentDashSteps = 0;
      let handDirty = true;

      for (let step = 0; step < totalSteps; step++) {
        if (step > 0 && step % 22 === 0) {
          recentDashSteps = 15;
          const dashRes = engine.onCombatEvent(
            { type: 'player_dashed', tick: step, x: 0, y: 0, dirX: 1, dirY: 0 },
            player.stats.handLimit,
            combatRng,
          );
          acc.drawn += dashRes.drawn.length;
          acc.burned += dashRes.burnedOut.length;
          burnedThisNight += dashRes.burnedOut.length;
          if (dashRes.drawn.length > 0 || dashRes.burnedOut.length > 0) {
            handDirty = true;
          }
        } else if (recentDashSteps > 0) {
          recentDashSteps -= 1;
        }

        if (
          handDirty &&
          engine.getCastCooldownRemaining() <= 0 &&
          engine.getHand().length > 0
        ) {
          handDirty = false;
          const chosen = chooseImpatientOrPatientCast(
            style,
            engine.getHand(),
            effectiveHandLimit,
            evalOpts,
            player,
            night,
            burnedThisNight,
            recentDashSteps > 0 ? 1 : 0,
          );
          if (chosen && chosen.length > 0) {
            const castCtx: CardCastContext = {
              night,
              inkDrops: player.inkDrops,
              killsThisRun,
              walkerId: player.walkerId,
              wicks: player.wicks,
              manualLevels: player.manualLevels,
              frozenTargetCount: 0,
              dashesRecently: recentDashSteps > 0 ? 1 : 0,
              thunderChainsContext: 0,
            };
            const breakdown = engine.cast(chosen, castCtx, combatRng);
            if (breakdown) {
              handDirty = true;
              const spellMult = breakdown.fusionType
                ? FUSION_META[breakdown.fusionType].spellMultiplier
                : ELEMENT_META[breakdown.primaryElement].spellMultiplier;
              const critChance = Math.min(
                0.95,
                player.stats.critChance + breakdown.spellModifiers.critChanceBonus,
              );
              const critExpectedMult = 1 + critChance * 0.75;
              const castDamage =
                breakdown.finalScore *
                (1 + breakdown.retriggerCount) *
                spellMult *
                critExpectedMult;

              acc.spellDamage += castDamage;
              acc.casts += 1;
              acc.playedCards += breakdown.playedCardIds.length;
              if (breakdown.handType === 'high_card') acc.highCards += 1;
              if (HAND_PRIORITY[breakdown.handType] >= HAND_PRIORITY.two_pair) {
                acc.bigHands += 1;
              }
              if (breakdown.fusionType !== null) acc.fusions += 1;
              nightBonusInk += breakdown.inkDropDelta;

              if (breakdown.bonusDrawCount > 0) {
                const bonusRes = engine.drawCards(
                  breakdown.bonusDrawCount,
                  player.stats.handLimit,
                  combatRng,
                );
                acc.drawn += bonusRes.drawn.length;
                acc.burned += bonusRes.burnedOut.length;
                burnedThisNight += bonusRes.burnedOut.length;
              }

              // 同等基础击杀节奏（按夜推进而非按出牌次数偏袒任一方）
              if (combatRng.chance(critChance)) {
                const critRes = engine.onCombatEvent(
                  {
                    type: 'damage_dealt',
                    tick: step,
                    enemyId: 1,
                    x: 0,
                    y: 0,
                    amount: Math.round(castDamage),
                    crit: true,
                    element: breakdown.primaryElement,
                    isSpell: true,
                  },
                  player.stats.handLimit,
                  combatRng,
                );
                acc.drawn += critRes.drawn.length;
                acc.burned += critRes.burnedOut.length;
              }
            }
          }
        }

        // 每 1.5s 固定节奏推进 1 次常规清怪击杀（对急躁型与耐心型完全对等，不按点击频率白送拾遗层数）
        if (step > 0 && step % 8 === 0) {
          killsThisRun += 1;
          engine.onCombatEvent(
            {
              type: 'enemy_killed',
              tick: step,
              enemyId: killsThisRun,
              kind: 'ink_spirit',
              elite: false,
              x: 0,
              y: 0,
            },
            player.stats.handLimit,
            combatRng,
          );
        }

        const prevCd = engine.getCastCooldownRemaining();
        const tickRes = engine.tick(dt, player.stats.drawSpeed, player.stats.handLimit, combatRng);
        if (tickRes.drawn) {
          handDirty = true;
          acc.drawn += 1;
        }
        if (tickRes.burnedOut) {
          handDirty = true;
          burnedThisNight += 1;
          acc.burned += 1;
          engine.onCombatEvent(
            { type: 'card_burned_out', tick: step, card: tickRes.burnedOut },
            player.stats.handLimit,
            combatRng,
          );
        }
        if (prevCd > 0 && engine.getCastCooldownRemaining() <= 0) {
          handDirty = true;
        }
      }

      const shatteredIds = engine.getDestroyedPile().map((c) => c.id);
      if (shatteredIds.length > 0) {
        player = { ...player, deck: removeCardsFromDeck(player.deck, shatteredIds) };
      }
      player = { ...player, wicks: engine.getEquippedWicks() };

      if (night === nights) {
        if (style === 'impatient') impNight10WicksSum += player.wicks.length;
        else patNight10WicksSum += player.wicks.length;
      } else {
        const dropInk = 38 + night * 4 + nightBonusInk;
        const settlement = settleNightEndEconomy(
          player.inkDrops + dropInk,
          night,
          player.walkerId,
          player.wicks,
        );
        player = { ...player, inkDrops: settlement.inkAfter };

        const shopOut = runGeneralistShopNight(night, player, lockedSlots, style, shopRng);
        player = shopOut.player;
        lockedSlots = shopOut.lockedForNextNight;
      }
    }
  };

  for (let runIdx = 0; runIdx < runs; runIdx++) {
    simulateStyleRun('impatient', runIdx);
    simulateStyleRun('patient', runIdx);
  }

  const nightRows: ImpatientVsPatientNightRow[] = [];
  let cumImpDmg = 0;
  let cumPatDmg = 0;
  let earlyImpDmg = 0;
  let earlyPatDmg = 0;

  let totImpCasts = 0;
  let totPatCasts = 0;
  let totImpHigh = 0;
  let totPatHigh = 0;
  let totImpBig = 0;
  let totPatBig = 0;
  let totImpCards = 0;
  let totPatCards = 0;
  let totPatDrawn = 0;
  let totPatBurned = 0;

  for (let n = 0; n < nights; n++) {
    const nightNum = n + 1;
    const ia = impAcc[n]!;
    const pa = patAcc[n]!;

    const impAvgDmg = Math.round(ia.spellDamage / runs);
    const patAvgDmg = Math.round(pa.spellDamage / runs);
    cumImpDmg += impAvgDmg;
    cumPatDmg += patAvgDmg;
    if (nightNum <= 3) {
      earlyImpDmg += impAvgDmg;
      earlyPatDmg += patAvgDmg;
    }

    totImpCasts += ia.casts;
    totPatCasts += pa.casts;
    totImpHigh += ia.highCards;
    totPatHigh += pa.highCards;
    totImpBig += ia.bigHands;
    totPatBig += pa.bigHands;
    totImpCards += ia.playedCards;
    totPatCards += pa.playedCards;
    totPatDrawn += pa.drawn;
    totPatBurned += pa.burned;

    nightRows.push({
      night: nightNum,
      durationSec: getBuildNightDurationSec(nightNum),
      impatientAvgSpellDamage: impAvgDmg,
      patientAvgSpellDamage: patAvgDmg,
      spellRatio: impAvgDmg > 0 ? roundNum(patAvgDmg / impAvgDmg, 2) : 0,
      impatientAvgCasts: roundNum(ia.casts / runs, 2),
      patientAvgCasts: roundNum(pa.casts / runs, 2),
      impatientHighCardRate: ia.casts > 0 ? roundNum(ia.highCards / ia.casts) : 0,
      patientHighCardRate: pa.casts > 0 ? roundNum(pa.highCards / pa.casts) : 0,
      impatientBigHandRate: ia.casts > 0 ? roundNum(ia.bigHands / ia.casts) : 0,
      patientBigHandRate: pa.casts > 0 ? roundNum(pa.bigHands / pa.casts) : 0,
      patientFusionRate: pa.casts > 0 ? roundNum(pa.fusions / pa.casts) : 0,
      impatientAvgCardsPerCast: ia.casts > 0 ? roundNum(ia.playedCards / ia.casts, 2) : 0,
      patientAvgCardsPerCast: pa.casts > 0 ? roundNum(pa.playedCards / pa.casts, 2) : 0,
      patientBurnoutRate: pa.drawn > 0 ? roundNum(pa.burned / pa.drawn) : 0,
    });
  }

  const pureSpellRatio = cumImpDmg > 0 ? roundNum(cumPatDmg / cumImpDmg, 2) : 0;
  const weaponSpread: ImpatientVsPatientWeaponSpreadRow[] = weaponBenchmarks.map((w) => {
    const impTotal = cumImpDmg + w;
    const patTotal = cumPatDmg + w;
    const ratio = impTotal > 0 ? roundNum(patTotal / impTotal, 2) : 0;
    return {
      weaponTotalDamage: w,
      impatientTotalDamage: impTotal,
      patientTotalDamage: patTotal,
      totalDamageRatio: ratio,
      meetsRedline: ratio >= 1.6,
    };
  });

  const night1Row = nightRows[0]!;
  const earlySurvivalPassed =
    night1Row.impatientAvgSpellDamage >= 300 && earlyImpDmg >= 1400;
  const pureSpellRatioPassed = pureSpellRatio >= 2.5;
  const weaponInclusiveRatioPassed = weaponSpread.every((row) => row.meetsRedline);

  const failures: string[] = [];
  if (!pureSpellRatioPassed) {
    failures.push(`10 夜累计纯法术比值 ${pureSpellRatio.toFixed(2)}× < 2.50× 红线`);
  }
  for (const row of weaponSpread) {
    if (!row.meetsRedline) {
      failures.push(
        `武器总伤 W=${row.weaponTotalDamage.toLocaleString('en-US')} 时总伤比值 ${row.totalDamageRatio.toFixed(2)}× < 1.60× 红线`,
      );
    }
  }
  if (!earlySurvivalPassed) {
    failures.push(
      `急躁型前 3 夜法术伤过低：第 1 夜 ${night1Row.impatientAvgSpellDamage}（需 >=300），第 1–3 夜累计 ${earlyImpDmg}（需 >=1400）`,
    );
  }

  return {
    seed,
    walkerId,
    runsSimulated: runs,
    nightsSimulated: nights,
    generalistWickWishlist: GENERALIST_WICK_WISHLIST,
    nightRows,
    earlyNights: {
      night1ImpatientSpellDamage: night1Row.impatientAvgSpellDamage,
      night1PatientSpellDamage: night1Row.patientAvgSpellDamage,
      night1To3ImpatientSpellDamage: earlyImpDmg,
      night1To3PatientSpellDamage: earlyPatDmg,
      night1To3SpellRatio: earlyImpDmg > 0 ? roundNum(earlyPatDmg / earlyImpDmg, 2) : 0,
      night1ImpatientAvgCasts: night1Row.impatientAvgCasts,
    },
    cumulativeImpatientSpellDamage: cumImpDmg,
    cumulativePatientSpellDamage: cumPatDmg,
    pureSpellRatio,
    weaponSpread,
    summary: {
      impatientHighCardRate: totImpCasts > 0 ? roundNum(totImpHigh / totImpCasts) : 0,
      patientHighCardRate: totPatCasts > 0 ? roundNum(totPatHigh / totPatCasts) : 0,
      impatientBigHandRate: totImpCasts > 0 ? roundNum(totImpBig / totImpCasts) : 0,
      patientBigHandRate: totPatCasts > 0 ? roundNum(totPatBig / totPatCasts) : 0,
      impatientAvgCastsPerNight: roundNum(totImpCasts / (runs * nights), 2),
      patientAvgCastsPerNight: roundNum(totPatCasts / (runs * nights), 2),
      impatientAvgCardsPerCast: totImpCasts > 0 ? roundNum(totImpCards / totImpCasts, 2) : 0,
      patientAvgCardsPerCast: totPatCasts > 0 ? roundNum(totPatCards / totPatCasts, 2) : 0,
      patientBurnoutRate: totPatDrawn > 0 ? roundNum(totPatBurned / totPatDrawn) : 0,
      impatientNight10AvgWicks: roundNum(impNight10WicksSum / runs, 2),
      patientNight10AvgWicks: roundNum(patNight10WicksSum / runs, 2),
    },
    guardrails: {
      pureSpellRatioPassed,
      weaponInclusiveRatioPassed,
      earlySurvivalPassed,
      allPassed: pureSpellRatioPassed && weaponInclusiveRatioPassed && earlySurvivalPassed,
      failures,
    },
  };
}

/**
 * 将 10 夜急躁型 vs 耐心型总伤拉差探针结果格式化为 Markdown 表格。
 */
export function formatImpatientVsPatientMarkdown(report: ImpatientVsPatientReport): string {
  const lines: string[] = [];
  const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

  lines.push(
    `# 《墨烛牌局》10 夜急躁型 vs 耐心型总伤拉差与前 3 夜存活探针（\`${report.walkerId}\` × ${report.nightsSimulated} 夜 × ${report.runsSimulated} 局配对种子）`,
  );
  lines.push('');
  lines.push('## 1. 逐夜法术总伤与出牌行为对照');
  lines.push('');
  lines.push(
    '| 夜数 | 时长 | 急躁均法术伤 | 耐心均法术伤 | 逐夜法术比 | 急躁发/夜 | 耐心发/夜 | 急躁散牌率 | 耐心大牌率 | 耐心融合率 | 急躁均张 | 耐心均张 | 耐心燃尽率 |',
  );
  lines.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of report.nightRows) {
    lines.push(
      `| N${r.night} | ${r.durationSec}s | ${r.impatientAvgSpellDamage.toLocaleString('en-US')} | ${r.patientAvgSpellDamage.toLocaleString('en-US')} | **${r.spellRatio.toFixed(2)}×** | ${r.impatientAvgCasts.toFixed(1)} | ${r.patientAvgCasts.toFixed(1)} | ${pct(r.impatientHighCardRate)} | ${pct(r.patientBigHandRate)} | ${pct(r.patientFusionRate)} | ${r.impatientAvgCardsPerCast.toFixed(2)} | ${r.patientAvgCardsPerCast.toFixed(2)} | ${pct(r.patientBurnoutRate)} |`,
    );
  }

  lines.push('');
  lines.push('## 2. 10 夜累计总伤折算（含不同斗场武器总伤 W 档位，红线 ≥ 1.60×）');
  lines.push('');
  lines.push(
    `- **10 夜累计纯法术**：急躁型 **${report.cumulativeImpatientSpellDamage.toLocaleString('en-US')}** vs 耐心型 **${report.cumulativePatientSpellDamage.toLocaleString('en-US')}** → 纯法术比值 **${report.pureSpellRatio.toFixed(2)}×**（红线 ≥ 2.50×：${report.guardrails.pureSpellRatioPassed ? '✅' : '❌'}）`,
  );
  lines.push(
    `- **第 1–3 夜急躁型存活**：第 1 夜纯法术 **${report.earlyNights.night1ImpatientSpellDamage.toLocaleString('en-US')}**（${report.earlyNights.night1ImpatientAvgCasts.toFixed(1)} 发），前 3 夜累计 **${report.earlyNights.night1To3ImpatientSpellDamage.toLocaleString('en-US')}** vs 耐心型 **${report.earlyNights.night1To3PatientSpellDamage.toLocaleString('en-US')}**（比值 ${report.earlyNights.night1To3SpellRatio.toFixed(2)}×，保底 1 倍生效：${report.guardrails.earlySurvivalPassed ? '✅' : '❌'}）`,
  );
  lines.push(
    `- **全 10 夜行为摘要**：急躁散牌率 ${pct(report.summary.impatientHighCardRate)}（均 ${report.summary.impatientAvgCardsPerCast.toFixed(2)} 张/发，第10夜均 ${report.summary.impatientNight10AvgWicks.toFixed(1)} 灯芯）vs 耐心大牌率 ${pct(report.summary.patientBigHandRate)}（散牌 ${pct(report.summary.patientHighCardRate)}，均 ${report.summary.patientAvgCardsPerCast.toFixed(2)} 张/发，燃尽 ${pct(report.summary.patientBurnoutRate)}，第10夜均 ${report.summary.patientNight10AvgWicks.toFixed(1)} 灯芯）`,
  );
  lines.push('');
  lines.push('| 斗场武器10夜总伤 W | 急躁型综合总伤 | 耐心型综合总伤 | 综合总伤比值 | 红线 (≥1.60×) |');
  lines.push('|---:|---:|---:|---:|:---:|');
  for (const row of report.weaponSpread) {
    lines.push(
      `| ${row.weaponTotalDamage.toLocaleString('en-US')} | ${row.impatientTotalDamage.toLocaleString('en-US')} | ${row.patientTotalDamage.toLocaleString('en-US')} | **${row.totalDamageRatio.toFixed(2)}×** | ${row.meetsRedline ? '✅' : '❌'} |`,
    );
  }

  lines.push('');
  lines.push(`- 全部红线判定：${report.guardrails.allPassed ? '✅ PASS' : '❌ NEEDS TUNING'}`);
  for (const f of report.guardrails.failures) {
    lines.push(`- ⚠️ ${f}`);
  }

  return lines.join('\n');
}
