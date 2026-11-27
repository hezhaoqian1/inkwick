/**
 * 《墨烛牌局》(Inkwick) 纯 TS 确定性卡牌与构筑平衡蒙特卡洛探针
 *
 * 零 Phaser / DOM / Window / Math.random() 依赖，全部通过 SeededRng 确定性复现。
 * 用于验证：
 * 1. 单夜实时出牌节奏（openingDrawCount = 0 vs 4，每夜 6–10 次出牌与燃尽 < 25% 红线）
 * 2. 第 1 / 7 / 14 / 20 夜乘算曲线（对照斗场组 Boss HP 锚点）
 * 3. M1 10 核心 & 全 40 灯芯单槽等效提升倍数（自动标出超模 >4.0× / 过弱 <1.08× 异常）
 * 4. 5 纯门 vs 3+3 (1 并蒂) vs 3+2+2 (2 并蒂) 第 20 夜终局防膨胀横评
 */

import { HAND_BASE_STATS } from '../../data/hands';
import { SECTS } from '../../data/sects';
import { WICKS, WICKS_BY_ID } from '../../data/wicks';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  type Card,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type WalkerId,
  type WaxSealType,
  type WickState,
} from '../contracts';
import { SeededRng } from '../core/rng';
import { createCardEngine } from './cardEngine';
import { createInitialDeck } from './deck';
import { collectHandEvalOptions, evaluateHand } from './handEvaluator';
import { scoreHand } from './scoring';
import type { WickDefinition } from './types';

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

  // 1. 若有规则改变型修正，构造「触发升档样本 + 常规手牌」混合集，反映实战平均收益而非极端 100% 触发
  if (mods?.straightMinCards && mods.straightMinCards <= 4) {
    return [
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
  }
  if (mods?.straightMaxGap && mods.straightMaxGap >= 1) {
    return [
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
    ];
  }
  if (mods?.flushMinCards && mods.flushMinCards <= 4) {
    return [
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
  }
  if (mods?.allowPairFusion) {
    return [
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
    ];
  }
  if (mods?.allCardsScore) {
    return [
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
    ];
  }

  // 2. 专属融合条件（6 个专属并蒂灯芯等）
  const boundFusion = rules.find((r) => r.condition?.fusionTypes?.length)?.condition?.fusionTypes?.[0];
  if (boundFusion) {
    const [e1, e2] = FUSION_ELEMENTS_BY_TYPE[boundFusion];
    return [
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
    ];
  }

  // 3. 特定牌型/条件（断弦清空手牌、蜡封重触发、顺子、奇数牌等）
  const hasEmptyAfter = rules.some((r) => r.condition?.maxHandSizeAfterCast === 0);
  if (hasEmptyAfter) {
    return [
      {
        played: [
          makeSampleCard('ss1', 'ember', 8),
          makeSampleCard('ss2', 'ember', 8),
        ],
        held: [],
        handSizeBeforeCast: 2,
      },
      {
        played: [
          makeSampleCard('ss3', 'ember', 5),
          makeSampleCard('ss4', 'frost', 5),
          makeSampleCard('ss5', 'thunder', 9),
          makeSampleCard('ss6', 'shadow', 9),
        ],
        held: [],
        handSizeBeforeCast: 4,
      },
    ];
  }

  const requiredSeal = rules.find((r) => r.condition?.cardSeals?.length)?.condition?.cardSeals?.[0];
  const requiredHands = rules.find((r) => r.condition?.handTypes?.length)?.condition?.handTypes;
  const requiredRanks = rules.find((r) => r.condition?.cardRanks?.length)?.condition?.cardRanks;
  const el: ElementType = def.sect === 'misc' ? 'ember' : def.sect;
  const altEl: ElementType = el === 'ember' ? 'frost' : 'ember';
  const seal: WaxSealType = requiredSeal ?? 'none';

  // 若灯芯指定了特定点数（如暗针 1–3 点），使用该点数池构造适配牌型
  if (requiredRanks && requiredRanks.length > 0) {
    const r0 = requiredRanks[0]!;
    const r1 = requiredRanks[Math.min(1, requiredRanks.length - 1)]!;
    const r2 = requiredRanks[Math.min(2, requiredRanks.length - 1)]!;
    return [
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
    ];
  }

  if (requiredHands?.includes('straight') || requiredHands?.includes('straight_flush')) {
    return [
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
    ];
  }

  if (requiredHands?.includes('flush')) {
    return [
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
    ];
  }

  // 4. 通用门派适配样本（对子 + 两对融合 + 三条 + 顺子，兼顾奇偶点数与留手牌）
  return [
    {
      played: [
        makeSampleCard('p1', el, 7, seal),
        makeSampleCard('p2', el, 7, seal === 'none' ? 'none' : seal),
      ],
      held: [
        makeSampleCard('h1', el, 3),
        makeSampleCard('h2', el, 5),
        makeSampleCard('h3', altEl, 8),
      ],
    },
    {
      played: [
        makeSampleCard('tp1', el, 5, seal),
        makeSampleCard('tp2', altEl, 5),
        makeSampleCard('tp3', el, 9, seal),
        makeSampleCard('tp4', altEl, 9),
      ],
      held: [
        makeSampleCard('h4', el, 4),
        makeSampleCard('h5', el, 6),
        makeSampleCard('h6', 'thunder', 7),
      ],
    },
    {
      played: [
        makeSampleCard('tr1', el, 9, seal),
        makeSampleCard('tr2', el, 9),
        makeSampleCard('tr3', altEl, 9),
      ],
      held: [
        makeSampleCard('h7', el, 2),
        makeSampleCard('h8', el, 8),
        makeSampleCard('h9', el, 10),
      ],
    },
  ];
}

/** 估算一次施放在实战中的等效期望伤害（包含额外施放次数与法术特效折算） */
function estimateEffectiveCombatDamage(
  scoreResult: ReturnType<typeof scoreHand>,
): number {
  let effective = scoreResult.finalScore * (1 + scoreResult.extraCasts);
  const mod = scoreResult.spellModifiers;
  // 冻结增伤按适配冻结流 70% 覆盖率折算
  if (mod.frozenTargetDamageMult > 1) {
    effective *= 1 + (mod.frozenTargetDamageMult - 1) * 0.7;
  }
  // 暴击率提升按 2.0x 暴伤期望折算
  if (mod.critChanceBonus > 0) {
    effective *= 1 + mod.critChanceBonus;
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

/** 为成长型灯芯赋予第 10 夜中期的合理预期层数 */
function estimateMidGameStacks(def: WickDefinition): number {
  const hook = def.eventHooks?.[0];
  if (!hook) return 0;
  if (hook.event === 'on_kill') return 12; // ~600 击杀 / 50 = 12 层
  if (hook.event === 'on_burn') return 15; // 前 10 夜累计燃尽 ~15 张
  if (hook.event === 'on_crit') return 10; // 前 10 夜 ~120 次法术暴击 / 12 = 10 层
  if (hook.event === 'on_chain') return 10; // ~100 次连锁 / 10 = 10 层
  return 0;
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
 * 2. 1–20 夜乘算曲线、全 40 灯芯强弱扫描与并蒂防膨胀横评。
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

    for (let s = 0; s < scenarios.length; s++) {
      const sc = scenarios[s]!;
      const evalBase = evaluateHand(sc.played, evalOptsBase);
      const evalWith = evaluateHand(sc.played, evalOptsWith);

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
        nightNumber: 9, // 奇数夜（让奇夜/偶夜类灯芯公平触发）
        isBossNight: true,
        deckCards: standardDeck,
        totalDeckSize: 40,
      };

      const rBase = scoreHand(evalBase, {
        ...commonCtx,
        wicks: baseWicks,
        rng: new SeededRng(`${seed}:base:${def.id}:${s}`),
      });
      const rWith = scoreHand(evalWith, {
        ...commonCtx,
        wicks: withWicks,
        rng: new SeededRng(`${seed}:with:${def.id}:${s}`),
      });

      baseSum += estimateEffectiveCombatDamage(rBase);
      withSum += estimateEffectiveCombatDamage(rWith);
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
      bossHpAnchor: 5_000,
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
      bossHpAnchor: 80_000,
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
      bossHpAnchor: 80_000,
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
      bossHpAnchor: 950_000,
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
    return {
      night: cp.night,
      label: cp.label,
      wickIds: cp.wicks.map((w) => w.id),
      bossHpAnchor: cp.bossHpAnchor,
      normalMobHpAnchor: cp.normalMobHpAnchor,
      avgSingleCastScore: avg,
      maxSingleCastScore: max,
      castsToKillBoss:
        cp.bossHpAnchor !== null && avg > 0
          ? Number((cp.bossHpAnchor / avg).toFixed(1))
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
      note: '3张琉璃叠加青瓷脆(×1.25³=×1.95)，检验高风险琉璃构筑是否拉破纯 5 门',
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
