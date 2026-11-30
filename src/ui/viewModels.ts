import {
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  SECTS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WICKS_BY_ID,
  calculateShopInterest,
  type SectCatalogEntry,
} from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import { countEquippedSects, scoreHand } from '../sim/cards/scoring';
import {
  SECT_IDS,
  type HandEvaluation,
  type ScoringResult,
  type SectTierBonus,
  type WickDefinition,
} from '../sim/cards/types';
import {
  DEFAULT_HAND_LIMIT,
  MAX_CAST_CARDS,
  type Card,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type Rng,
  type ScoreBreakdown,
  type ScoreStep,
  type SectType,
  type WalkerId,
  type WickState,
} from '../sim/contracts';

export type HandSortMode = 'draw_order' | 'rank' | 'element';

export type CardScoreRole = 'none' | 'scoring' | 'discard_plain' | 'discard_ink_seal';

export interface SortedHandEntry {
  readonly card: Card;
  /** 在权威手牌数组（入牌序）中的下标，用于提交给 CardEnginePort.cast */
  readonly handIndex: number;
  /** 排序后的界面展示位置（0..N-1） */
  readonly displayIndex: number;
  /** 对应的快捷键数字 1..N */
  readonly hotkey: number;
  /** 当手牌达到上限时，该牌是否为最旧待燃尽牌（权威入牌序下标 0） */
  readonly isOldestBurnCandidate: boolean;
  readonly isSelected: boolean;
  readonly scoreRole: CardScoreRole;
}

export interface HandPreviewContext {
  readonly wicks?: readonly WickState[];
  readonly manualLevels?: Readonly<Partial<ManualLevelMap>>;
  readonly wickCatalog?: Readonly<Record<string, WickDefinition>>;
  readonly sectCatalog?: Readonly<Record<SectType, SectCatalogEntry>>;
  readonly walkerId?: WalkerId;
  readonly inkDrops?: number;
  readonly burnedThisNight?: number;
  readonly dashesRecently?: number;
  readonly thunderChainsContext?: number;
  /** 是否允许 thunderChainsContext 显式覆写推导雷链（默认 false，防滞后历史值污染预览） */
  readonly overrideThunderChains?: boolean;
  readonly frozenTargetCount?: number;
  /** 玩家已损失生命百分比（量纲 0..100，如损血一半传 50；与 ScoringContext.missingHpPct 一致） */
  readonly missingHpPct?: number;
  /** 全局牌型基础倍率附加值（如每日异象「赤月焚纸」+1，默认 0） */
  readonly allHandBaseMultBonus?: number;
  readonly nightNumber?: number;
  readonly isBossNight?: boolean;
  readonly deckCards?: readonly Card[];
  /** 可选基础手牌上限（未含灯芯 maxHandSizeDelta，内部会自动叠加被动修正） */
  readonly maxHandSize?: number;
  /**
   * 可选生效手牌上限（调用方若已把灯芯 maxHandSizeDelta 计入上限，如 CombatSim / HandUI，
   * 传此字段将直接使用而不再二次相加；同时提供时优先于 maxHandSize）
   */
  readonly effectiveMaxHandSize?: number;
}

export interface BetterHandHint {
  readonly handType: HandType;
  readonly handName: string;
  readonly handPowerMult: number;
  readonly isFusion: boolean;
  readonly fusionName: string | null;
  /** 凑出该牌型相比当前实际有效威能的倍率差（如 未保底 顺子 1.62 / 0.3 = 5.4；保底 1× 时 1.52 / 1.0 = 1.5） */
  readonly powerRatioVsCurrent: number;
}

export interface PreferredSectRule {
  readonly handTypes: ReadonlySet<HandType>;
  readonly prefersFusion: boolean;
  readonly boundElement: ElementType | null;
}

export type PreferredHandPreference =
  | readonly PreferredSectRule[]
  | {
      readonly handTypes: ReadonlySet<HandType>;
      readonly prefersFusion: boolean;
      readonly boundElement?: ElementType | null;
    };

export interface HandPreviewModel {
  readonly evaluation: HandEvaluation;
  readonly scoringResult: ScoringResult;
  readonly handType: HandType;
  readonly handName: string;
  readonly handShortName: string;
  readonly level: number;
  readonly baseChips: number;
  readonly baseMult: number;
  /** 经真实无副作用计分引擎结算后的完整预估筹码 / 倍率 / 分数（零心算！） */
  readonly estimatedChips: number;
  readonly estimatedMult: number;
  readonly estimatedScore: number;
  readonly estimatedSpellDamage: number;
  /** 第 6.5 步牌型终乘威能系数（1 表示无衰减/放大，<1 为孤符力微，>1 为牌型威能） */
  readonly handPowerMult: number;
  /** 散牌孤符力微乘算前本身 <=1× 而触发无损保底 1× */
  readonly isHandPowerFloored: boolean;
  /** 散牌孤符力微乘算前 >1×、经衰减后跌破 1× 并被钳制至保底 1×（如 Lv.2 2× ×0.3 -> 保底 1×） */
  readonly isHandPowerPartialFloor: boolean;
  /** 当前选牌命中的构筑专精/招牌牌型协同标签（如「霜门·同素专精 ×1.46」「断桥雪 ×1.42」） */
  readonly buildSynergyLabels: readonly string[];
  /** 当玩家乱按弱散牌且当前手牌中已有更强真实牌型可凑时给出实时指路提示 */
  readonly betterHandHint: BetterHandHint | null;
  /** 直接面向玩家的完整预估摘要，如「对子 · 筹码 32 × 倍率 4 ≈ 128」 */
  readonly previewHeadline: string;
  readonly extraCasts: number;
  readonly hasGlazeRisk: boolean;
  readonly isFusion: boolean;
  readonly primaryElement: ElementType;
  readonly fusionType: FusionType | null;
  readonly spellLabel: string;
  readonly spellShortEffect: string;
  readonly spellColor: string;
  readonly spellSecondaryColor: string;
  readonly spellCoefficient: number;
  readonly scoringCardIds: readonly string[];
  readonly nonScoringCardIds: readonly string[];
  /** 伴随弃置且带墨封的牌 ID：打出时会主动引爆墨封效果 */
  readonly inkSealDiscardCardIds: readonly string[];
}

export interface SectResonanceItem {
  readonly sectId: SectType;
  readonly name: string;
  readonly color: string;
  readonly count: number;
  readonly thresholds: readonly number[];
  readonly activeTier: SectTierBonus | null;
  readonly nextTier: SectTierBonus | null;
  readonly neededForNext: number;
  readonly isMaxed: boolean;
  /** 顶部简洁进度文案，如「烬 2/3」「霜 3/5」「雷 5/5」 */
  readonly progressLabel: string;
  /** 已激活门派的招牌推牌型短标（如「推同素」「推顺子」「推三条系」「推散/两对」「推两对/融合」） */
  readonly specialtyTag: string | null;
  /** 其中通过「并蒂」副门派贡献的件数 */
  readonly dualContributedCount: number;
}

export type ScoreStepTone = 'chips' | 'add_mult' | 'mul_mult' | 'nerf_mult' | 'neutral';

export interface ScoreAnimationStepFrame {
  readonly index: number;
  readonly step: ScoreStep;
  readonly delayMs: number;
  readonly badgeText: string;
  readonly tone: ScoreStepTone;
  /** 若该步由某已装备灯芯触发，记录其槽位索引（用于点亮 WickBarUI） */
  readonly wickSlotIndex: number | null;
  /** 递增音阶索引（供 Web Audio 五声音阶计分音高上扬） */
  readonly pitchStep: number;
}

export interface ScoreAnimationPlan {
  readonly stepDurationMs: number;
  readonly finalStampDelayMs: number;
  readonly totalDurationMs: number;
  readonly frames: readonly ScoreAnimationStepFrame[];
}

const ELEMENT_SORT_ORDER: Readonly<Record<ElementType, number>> = {
  ember: 0,
  frost: 1,
  thunder: 2,
  shadow: 3,
};

const ALL_ELEMENTS: readonly ElementType[] = ['ember', 'frost', 'thunder', 'shadow'];

const ELEMENT_PAIRS: readonly (readonly [ElementType, ElementType])[] = [
  ['ember', 'frost'],
  ['ember', 'thunder'],
  ['ember', 'shadow'],
  ['frost', 'thunder'],
  ['frost', 'shadow'],
  ['thunder', 'shadow'],
];

/**
 * 统一手牌视觉排序比较器（`draw_order` / `rank` / `element`），
 * 供 `buildSortedHandView` 与 `HandUI.getSelectedHandIndices()` 共享单一真相源。
 */
export function compareCardsForSortMode(
  aCard: Card,
  aHandIndex: number,
  bCard: Card,
  bHandIndex: number,
  sortMode: HandSortMode,
): number {
  if (sortMode === 'rank') {
    if (bCard.rank !== aCard.rank) return bCard.rank - aCard.rank;
    const elDiff = ELEMENT_SORT_ORDER[aCard.element] - ELEMENT_SORT_ORDER[bCard.element];
    return elDiff !== 0 ? elDiff : aHandIndex - bHandIndex;
  }
  if (sortMode === 'element') {
    const elDiff = ELEMENT_SORT_ORDER[aCard.element] - ELEMENT_SORT_ORDER[bCard.element];
    if (elDiff !== 0) return elDiff;
    if (bCard.rank !== aCard.rank) return bCard.rank - aCard.rank;
    return aHandIndex - bHandIndex;
  }
  return aHandIndex - bHandIndex;
}
/** 无副作用确定性预览占位 RNG（与 CardEngine.preview() 严格对齐：绝不触发琉璃碎裂或概率分支） */
function createPreviewRng(): Rng {
  return {
    next: () => 0.999999,
    nextInt: (min: number) => Math.ceil(min),
    nextFloat: (min: number) => min,
    chance: () => false,
    pick: <T>(items: readonly T[]) => items[0]!,
    shuffle: <T>(items: T[]) => items,
    getState: () => 0,
    setState: () => undefined,
  };
}

const HAND_TYPE_STRENGTH_RANK: Readonly<Record<HandType, number>> = {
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

const SIGNATURE_BUILD_WICK_IDS = new Set<string>([
  'wick_snow_bridge',
  'wick_step_lightning',
  'wick_sky_bridge',
  'wick_heaven_drum',
  'wick_all_in_ink',
  'wick_snapped_string',
  'wick_twin_channel',
  'wick_dual_ember_frost',
  'wick_dual_ember_thunder',
  'wick_dual_ember_shadow',
  'wick_dual_frost_thunder',
  'wick_dual_frost_shadow',
  'wick_dual_thunder_shadow',
]);

function extractBuildSynergyLabels(
  steps: readonly ScoreStep[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  evaluation?: HandEvaluation,
): readonly string[] {
  const sectLabels: string[] = [];
  const wickLabels: string[] = [];
  const seen = new Set<string>();
  // BUG-3a 防御守卫：任何自定义 sectCatalog 下，浅层散牌（出牌不足 3 张）均禁止亮金专精标，
  // 确保乱按 1–2 张烬牌绝不误亮「✦ 契合」，正常触发乱按警示与指路；同时保留 3–5 张伴随弃牌与泼墨全收合法散牌
  const isShallowHighCard =
    evaluation !== undefined &&
    evaluation.handType === 'high_card' &&
    evaluation.playedCards.length < 3;

  for (const step of steps) {
    if (step.sourceType === 'sect' && step.sourceId.endsWith('_specialty')) {
      if (isShallowHighCard) {
        continue;
      }
      const badge = formatScoreStepBadge(step, wickCatalog).badgeText;
      const text = `${step.label} ${badge}`;
      if (!seen.has(text)) {
        seen.add(text);
        sectLabels.push(text);
      }
      continue;
    }

    if (step.sourceType === 'wick') {
      const isAshKilnScatterPayoff =
        step.sourceId === 'wick_ash_kiln' && step.xMult !== undefined && step.xMult > 1;
      if (SIGNATURE_BUILD_WICK_IDS.has(step.sourceId) || isAshKilnScatterPayoff) {
        const badge = formatScoreStepBadge(step, wickCatalog).badgeText;
        const label = formatScoreStepLabel(step);
        const text = `${label} ${badge}`;
        if (!seen.has(text)) {
          seen.add(text);
          wickLabels.push(text);
        }
      }
    }
  }

  return [...sectLabels, ...wickLabels];
}

function collectActivePreferredHands(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
): readonly PreferredSectRule[] {
  const rules: PreferredSectRule[] = [];
  const items = computeSectResonanceView(wicks, wickCatalog, sectCatalog);
  for (const item of items) {
    const bonus = item.activeTier?.handTypeBonus;
    if (!bonus) continue;
    const handTypes = new Set<HandType>();
    for (const ht of bonus.handTypes) {
      if (ht !== 'high_card') handTypes.add(ht);
    }
    const prefersFusion = bonus.requiresFusion === true;
    if (handTypes.size === 0 && !prefersFusion) continue;
    const boundElement = sectCatalog[item.sectId]?.boundElement ?? null;
    rules.push({ handTypes, prefersFusion, boundElement });
  }
  return rules;
}

function matchesBoundElement(ev: HandEvaluation, boundElement: ElementType | null): boolean {
  if (boundElement === null) return true;
  return (
    ev.elementCounts[boundElement] > 0 ||
    ev.primaryElement === boundElement ||
    (ev.spell.mode === 'fusion' && ev.spell.elements.includes(boundElement))
  );
}

function matchesAnyPreferredRule(
  ev: HandEvaluation,
  rules: readonly PreferredSectRule[],
): boolean {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    if (!matchesBoundElement(ev, rule.boundElement)) continue;
    if (rule.handTypes.has(ev.handType) || (rule.prefersFusion && ev.fusionType !== null)) {
      return true;
    }
  }
  return false;
}

function findRankChains(
  uniqueRanks: readonly number[],
  targetLen: number,
  maxGap: number,
): number[][] {
  const chains: number[][] = [];
  if (uniqueRanks.length < targetLen || targetLen < 2) return chains;
  const stepLimit = 1 + maxGap;
  const buf: number[] = [];

  const walk = (startIdx: number): void => {
    if (buf.length === targetLen) {
      chains.push(buf.slice());
      return;
    }
    const need = targetLen - buf.length;
    const lastRank = buf.length > 0 ? buf[buf.length - 1]! : -1;
    for (let i = startIdx; i <= uniqueRanks.length - need; i++) {
      const r = uniqueRanks[i]!;
      if (lastRank !== -1 && r - lastRank > stepLimit) {
        break;
      }
      buf.push(r);
      walk(i + 1);
      buf.pop();
    }
  };

  walk(0);
  return chains;
}

function buildPairRepsForRank(
  cards: readonly Card[],
  activeBoundElements: readonly ElementType[],
): Card[][] {
  const reps: Card[][] = [];
  if (cards.length < 2) return reps;

  const byEl = new Map<ElementType, Card[]>();
  for (const c of cards) {
    const arr = byEl.get(c.element) ?? [];
    arr.push(c);
    byEl.set(c.element, arr);
  }

  const seen = new Set<string>();
  const addRep = (pair: Card[]): void => {
    const sig = `${pair[0]!.id}|${pair[1]!.id}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      reps.push(pair);
    }
  };

  addRep([cards[0]!, cards[1]!]);

  // 同元素对子代表（支撑 2+2 纯色组合融合，如 [烬,烬]+[霜,霜]）
  for (const arr of byEl.values()) {
    if (arr.length >= 2) {
      addRep([arr[0]!, arr[1]!]);
    }
  }

  // 跨元素对子代表（覆盖双引 1+1 融合、混色 2+2 融合与绑定元素偏好）
  const presentEls = [...byEl.keys()];
  for (let i = 0; i < presentEls.length; i++) {
    for (let j = i + 1; j < presentEls.length; j++) {
      addRep([byEl.get(presentEls[i]!)![0]!, byEl.get(presentEls[j]!)![0]!]);
    }
  }

  // 兜底：若存在绑定元素，确保至少有一对含该元素
  for (const be of activeBoundElements) {
    const hit = byEl.get(be)?.[0];
    if (hit) {
      const other = cards.find((c) => c.id !== hit.id);
      if (other) addRep([hit, other]);
    }
  }

  return reps;
}

function buildGroupRepsOfSize(
  cards: readonly Card[],
  size: number,
  activeBoundElements: readonly ElementType[],
): Card[][] {
  const reps: Card[][] = [];
  if (cards.length < size) return reps;

  const seen = new Set<string>();
  const addRep = (pick: Card[]): void => {
    if (pick.length !== size) return;
    const sig = pick
      .map((c) => c.id)
      .sort()
      .join('|');
    if (!seen.has(sig)) {
      seen.add(sig);
      reps.push(pick);
    }
  };

  addRep(cards.slice(0, size));

  if (cards.length > size) {
    // 优先纳入每个活跃绑定元素
    for (const be of activeBoundElements) {
      const matching = cards.filter((c) => c.element === be);
      if (matching.length > 0) {
        const rest = cards.filter((c) => c.element !== be);
        addRep([...matching, ...rest].slice(0, size));
      }
    }

    // 三条/四条/五条按元素分组，确保无绑定元素（如 2杂）时也覆盖双元素融合与多元素配比
    const byEl = new Map<ElementType, Card[]>();
    for (const c of cards) {
      const arr = byEl.get(c.element) ?? [];
      arr.push(c);
      byEl.set(c.element, arr);
    }

    if (size === 3) {
      for (const [, elCards] of byEl.entries()) {
        const rest = cards.filter((c) => c.element !== elCards[0]!.element);
        addRep([...elCards, ...rest].slice(0, 3));
      }
      for (const [e1, e2] of ELEMENT_PAIRS) {
        const a1 = byEl.get(e1) ?? [];
        const a2 = byEl.get(e2) ?? [];
        if (a1.length >= 1 && a2.length >= 1) {
          const rest = cards.filter((c) => c.element !== e1 && c.element !== e2);
          if (a1.length + a2.length >= 3) {
            const take1 = Math.min(2, a1.length);
            const take2 = 3 - take1;
            if (take2 >= 1 && a2.length >= take2) {
              addRep([...a1.slice(0, take1), ...a2.slice(0, take2)]);
            }
            if (a2.length >= 2) {
              addRep([...a1.slice(0, 1), ...a2.slice(0, 2)]);
            }
          } else if (rest.length > 0) {
            addRep([a1[0]!, a2[0]!, rest[0]!]);
          }
        }
      }
    }

    // 若能凑出 2+2 / 3+2 融合元素配比（四条/五条），构造双元素融合候选
    if (size >= 4) {
      for (const [e1, e2] of ELEMENT_PAIRS) {
        const a1 = byEl.get(e1) ?? [];
        const a2 = byEl.get(e2) ?? [];
        if (a1.length >= 2 && a2.length >= 2 && a1.length + a2.length >= size) {
          const take1 = Math.min(a1.length, size - 2);
          const take2 = size - take1;
          if (take1 >= 2 && take2 >= 2) {
            addRep([...a1.slice(0, take1), ...a2.slice(0, take2)]);
          }
        }
      }
    }
  }

  return reps;
}

/**
 * 覆盖全手牌（含扩手上限至 9–12+ 张，零盲区）的 O(N) 结构化候选生成器：
 * 按点数/元素/顺子链枚举五条、同素顺子、四条、葫芦、同素、顺子（含跳顺）、三条、两对、对子及融合变体。
 */
function scanStructuredHandCandidates(
  hand: readonly Card[],
  evalOptions: ReturnType<typeof collectHandEvalOptions>,
  activeBoundElements: readonly ElementType[],
  consider: (candidate: readonly Card[]) => void,
): void {
  const flushMin = Math.min(MAX_CAST_CARDS, Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5)));
  const straightMin = Math.min(
    MAX_CAST_CARDS,
    Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5)),
  );
  const straightMaxGap = Math.max(0, Math.floor(evalOptions.straightMaxGap ?? 0));

  const byRank = new Map<number, Card[]>();
  const byElement: Record<ElementType, Card[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };

  for (let i = 0; i < hand.length; i++) {
    const card = hand[i]!;
    const rankList = byRank.get(card.rank) ?? [];
    rankList.push(card);
    byRank.set(card.rank, rankList);
    byElement[card.element].push(card);
  }

  // 1. 按点数分组：五条 / 四条 / 三条 / 对子 / 两对 / 葫芦
  const pairRanks: number[] = [];
  const tripleRanks: number[] = [];
  const pairRepsByRank = new Map<number, Card[][]>();
  const tripleRepsByRank = new Map<number, Card[][]>();

  for (const [rank, cards] of byRank.entries()) {
    if (cards.length >= 5) {
      for (const rep of buildGroupRepsOfSize(cards, 5, activeBoundElements)) {
        consider(rep);
      }
    }
    if (cards.length >= 4) {
      for (const rep of buildGroupRepsOfSize(cards, 4, activeBoundElements)) {
        consider(rep);
      }
    }
    if (cards.length >= 3) {
      tripleRanks.push(rank);
      const tReps = buildGroupRepsOfSize(cards, 3, activeBoundElements);
      tripleRepsByRank.set(rank, tReps);
      for (const rep of tReps) {
        consider(rep);
      }
    }
    if (cards.length >= 2) {
      pairRanks.push(rank);
      const pReps = buildPairRepsForRank(cards, activeBoundElements);
      pairRepsByRank.set(rank, pReps);
      for (const rep of pReps) {
        consider(rep);
      }
    }
  }

  // 葫芦（三条 + 不同点对子）
  for (const r3 of tripleRanks) {
    const tReps = tripleRepsByRank.get(r3)!;
    for (const r2 of pairRanks) {
      if (r2 === r3) continue;
      const pReps = pairRepsByRank.get(r2)!;
      for (const t of tReps) {
        for (const p of pReps) {
          consider([...t, ...p]);
        }
      }
    }
  }

  // 两对（两组不同点对子）
  for (let i = 0; i < pairRanks.length; i++) {
    const r1 = pairRanks[i]!;
    const p1Reps = pairRepsByRank.get(r1)!;
    for (let j = i + 1; j < pairRanks.length; j++) {
      const r2 = pairRanks[j]!;
      const p2Reps = pairRepsByRank.get(r2)!;
      for (const p1 of p1Reps) {
        for (const p2 of p2Reps) {
          consider([...p1, ...p2]);
        }
      }
    }
  }

  // 2. 按元素分组：同元素 & 同元素顺子
  for (const el of ALL_ELEMENTS) {
    const elCards = byElement[el];
    if (elCards.length < flushMin) continue;

    // 同元素候选（高点优先，覆盖 flushMin 张与最多 5 张）
    const sortedEl = [...elCards].sort((a, b) => b.rank - a.rank);
    consider(sortedEl.slice(0, flushMin));
    if (sortedEl.length > flushMin) {
      consider(sortedEl.slice(0, Math.min(MAX_CAST_CARDS, sortedEl.length)));
    }

    // 同元素顺子候选（按 max(flushMin, straightMin) 直接滑窗寻找真正同素顺子链，避免杂高点补位打断顺子）
    const elByRank = new Map<number, Card>();
    for (const c of elCards) {
      if (!elByRank.has(c.rank)) elByRank.set(c.rank, c);
    }
    const elUniqueRanks = [...elByRank.keys()].sort((a, b) => a - b);
    const minSfSize = Math.max(flushMin, straightMin);
    const sfLengths =
      minSfSize < MAX_CAST_CARDS && elUniqueRanks.length >= MAX_CAST_CARDS
        ? [minSfSize, MAX_CAST_CARDS]
        : [minSfSize];
    for (const sfLen of sfLengths) {
      const sfChains = findRankChains(elUniqueRanks, sfLen, straightMaxGap);
      for (const chain of sfChains) {
        consider(chain.map((r) => elByRank.get(r)!));
      }
    }
  }

  // 3. 按去重点数滑窗：顺子 / 跳顺（含绑定元素与融合变体；与 <=8 张 DFS 同口径全跑融合候选）
  const uniqueRanks = [...byRank.keys()].sort((a, b) => a - b);
  const straightLengths =
    straightMin < MAX_CAST_CARDS && uniqueRanks.length >= MAX_CAST_CARDS
      ? [straightMin, MAX_CAST_CARDS]
      : [straightMin];

  for (const chainLen of straightLengths) {
    const chains = findRankChains(uniqueRanks, chainLen, straightMaxGap);
    for (const chain of chains) {
      // 默认代表
      consider(chain.map((r) => byRank.get(r)![0]!));

      // 绑定元素变体（确保 2 雷激活时顺子优先选中含雷牌）
      for (const be of activeBoundElements) {
        let hit = false;
        const pick = chain.map((r) => {
          const cardsAtRank = byRank.get(r)!;
          const match = cardsAtRank.find((c) => c.element === be);
          if (match) {
            hit = true;
            return match;
          }
          return cardsAtRank[0]!;
        });
        if (hit) consider(pick);
      }

      // 融合顺子变体（两阶段分配：先锁定单元素点数，再把双元素点数补给较少方，杜绝顺序贪心漏融合）
      if (chainLen >= 4) {
        for (const [e1, e2] of ELEMENT_PAIRS) {
          let c1 = 0;
          let c2 = 0;
          const pick: Card[] = new Array<Card>(chain.length);
          const dualSlots: { idx: number; m1: Card; m2: Card }[] = [];
          for (let idx = 0; idx < chain.length; idx++) {
            const cardsAtRank = byRank.get(chain[idx]!)!;
            const m1 = cardsAtRank.find((c) => c.element === e1);
            const m2 = cardsAtRank.find((c) => c.element === e2);
            if (m1 && m2) {
              dualSlots.push({ idx, m1, m2 });
            } else if (m1) {
              pick[idx] = m1;
              c1++;
            } else if (m2) {
              pick[idx] = m2;
              c2++;
            } else {
              pick[idx] = cardsAtRank[0]!;
            }
          }
          for (const slot of dualSlots) {
            if (c1 <= c2) {
              pick[slot.idx] = slot.m1;
              c1++;
            } else {
              pick[slot.idx] = slot.m2;
              c2++;
            }
          }
          if (c1 >= 2 && c2 >= 2) {
            consider(pick);
          }
        }
      }
    }
  }
}

/**
 * 在玩家乱按弱散牌（`high_card` 且 `handPowerMult < 1`）时，扫描全部手牌（<=8 张走精确 DFS，
 * 9–12+ 张走 O(N) 全覆盖结构化候选扫描，零盲区）寻找更高威能的真实成牌可凑
 * （仅对满足门派 `boundElement` 约束的招牌牌型附加优先级），让回报差一目了然。
 */
export function findBetterHandOpportunity(
  hand: readonly Card[],
  evalOptions: ReturnType<typeof collectHandEvalOptions>,
  currentHandPowerMult: number,
  preferred?: PreferredHandPreference,
  ratioDenominator?: number,
): BetterHandHint | null {
  if (hand.length < 2 || currentHandPowerMult >= 1) {
    return null;
  }

  const prefRules: readonly PreferredSectRule[] = !preferred
    ? []
    : 'handTypes' in preferred
      ? [
          {
            handTypes: preferred.handTypes,
            prefersFusion: preferred.prefersFusion,
            boundElement: preferred.boundElement ?? null,
          },
        ]
      : preferred;

  let bestEval: HandEvaluation | null = null;
  let bestPriority = currentHandPowerMult;
  let bestPower = currentHandPowerMult;
  let bestRank = 0;

  const consider = (candidate: readonly Card[]): void => {
    if (candidate.length < 2 || candidate.length > MAX_CAST_CARDS) return;
    const ev = evaluateHand(candidate, evalOptions);
    if (ev.handType === 'high_card') return;
    const power = HAND_BASE_STATS[ev.handType].handPowerMult;
    const matchesPref = matchesAnyPreferredRule(ev, prefRules);
    const priority = power + (matchesPref ? 0.35 : 0);
    const rank = HAND_TYPE_STRENGTH_RANK[ev.handType];
    const isBetter =
      bestEval === null ||
      priority > bestPriority + 1e-6 ||
      (Math.abs(priority - bestPriority) <= 1e-6 &&
        ((ev.fusionType !== null && bestEval.fusionType === null) ||
          (ev.fusionType === bestEval.fusionType && rank > bestRank)));
    if (isBetter) {
      bestEval = ev;
      bestPriority = priority;
      bestPower = power;
      bestRank = rank;
    }
  };

  if (hand.length <= 8) {
    const maxSubset = Math.min(MAX_CAST_CARDS, hand.length);
    const chosen: Card[] = [];
    const dfs = (start: number): void => {
      if (chosen.length >= 2) {
        consider(chosen);
      }
      if (chosen.length === maxSubset) return;
      for (let i = start; i < hand.length; i++) {
        chosen.push(hand[i]!);
        dfs(i + 1);
        chosen.pop();
      }
    };
    dfs(0);
  } else {
    const boundElementSet = new Set<ElementType>();
    for (const r of prefRules) {
      if (r.boundElement !== null) boundElementSet.add(r.boundElement);
    }
    scanStructuredHandCandidates(
      hand,
      evalOptions,
      [...boundElementSet],
      consider,
    );
  }

  if (!bestEval) {
    return null;
  }

  const resolved: HandEvaluation = bestEval;
  const safeCurrent = Math.max(0.1, ratioDenominator ?? currentHandPowerMult);
  return {
    handType: resolved.handType,
    handName: HAND_BASE_STATS[resolved.handType].name,
    handPowerMult: bestPower,
    isFusion: resolved.fusionType !== null,
    fusionName: resolved.fusionType ? FUSION_META[resolved.fusionType].name : null,
    powerRatioVsCurrent: Number((bestPower / safeCurrent).toFixed(1)),
  };
}

function resolveSectSpecialtyTag(activeTier: SectTierBonus | null): string | null {
  const bonus = activeTier?.handTypeBonus;
  if (!bonus) return null;
  if (bonus.requiresFusion) return '推两对/融合';
  if ((bonus.addChipsPerNonScoringCard ?? 0) > 0) return '推散/两对';
  if (bonus.handTypes.includes('flush') && !bonus.handTypes.includes('straight')) return '推同素';
  if (bonus.handTypes.includes('straight') && !bonus.handTypes.includes('flush')) return '推顺子';
  if (bonus.handTypes.includes('three_of_a_kind')) return '推三条系';
  return null;
}

/**
 * 实时完整预估分数计算（纯函数，调用真实 `evaluateHand` + `scoreHand`）：
 * 返回 `对子 · 筹码 32 × 倍率 4 ≈ 128` 等即读文案，确保动作节奏下玩家零心算。
 */
export function computeHandPreview(
  hand: readonly Card[],
  selectedHandIndices: readonly number[],
  ctx: HandPreviewContext = {},
): HandPreviewModel | null {
  if (selectedHandIndices.length === 0) {
    return null;
  }

  const wicks = ctx.wicks ?? [];
  const wickCatalog = ctx.wickCatalog ?? WICKS_BY_ID;
  const sectCatalog = ctx.sectCatalog ?? SECTS;

  const seen = new Set<number>();
  const playedCards: Card[] = [];
  for (const idx of selectedHandIndices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length || seen.has(idx)) continue;
    seen.add(idx);
    playedCards.push(hand[idx]!);
    if (playedCards.length >= MAX_CAST_CARDS) break;
  }

  if (playedCards.length === 0) {
    return null;
  }

  const heldCards = hand.filter((_, idx) => !seen.has(idx));
  let effectiveMaxHand: number;
  if (ctx.effectiveMaxHandSize !== undefined && Number.isFinite(ctx.effectiveMaxHandSize)) {
    effectiveMaxHand = Math.min(12, Math.max(1, Math.floor(ctx.effectiveMaxHandSize)));
  } else {
    const passiveMods = collectPassiveRuleModifiers(wicks, wickCatalog);
    effectiveMaxHand = Math.min(
      12,
      Math.max(
        1,
        ctx.maxHandSize !== undefined && Number.isFinite(ctx.maxHandSize)
          ? Math.floor(ctx.maxHandSize) + passiveMods.maxHandSizeDelta
          : Math.max(DEFAULT_HAND_LIMIT + passiveMods.maxHandSizeDelta, hand.length),
      ),
    );
  }
  const evalOptions = collectHandEvalOptions(wicks, wickCatalog);
  const evaluation = evaluateHand(playedCards, evalOptions);
  const handStats = HAND_BASE_STATS[evaluation.handType];
  const sectCounts = countEquippedSects(wicks, wickCatalog);
  const miscTier5Bonus =
    sectCounts.misc >= 5 &&
    (sectCatalog.misc?.tiers.some((t) => t.requiredCount === 5) ?? false)
      ? 1
      : 0;
  const level =
    Math.max(1, Math.floor(ctx.manualLevels?.[evaluation.handType] ?? 1)) + miscTier5Bonus;

  const spellCoefficient =
    evaluation.fusionType !== null
      ? FUSION_META[evaluation.fusionType].spellMultiplier
      : ELEMENT_META[evaluation.primaryElement].spellMultiplier;

  const nightNumber = ctx.nightNumber ?? 1;
  const isBossNight =
    ctx.isBossNight ?? (nightNumber === 7 || nightNumber === 14 || nightNumber === 20);

  const scoringResult = scoreHand(evaluation, {
    handLevels: ctx.manualLevels,
    handStatsTable: HAND_BASE_STATS,
    allHandBaseMultBonus: ctx.allHandBaseMultBonus,
    wicks,
    wickCatalog,
    sectCatalog,
    maxHandSize: effectiveMaxHand,
    heldCards,
    handSizeBeforeCast: hand.length,
    totalDeckSize: ctx.deckCards?.length,
    walkerId: ctx.walkerId,
    inkDrops: ctx.inkDrops,
    burnedThisNight: ctx.burnedThisNight,
    dashesRecently: ctx.dashesRecently,
    ...(ctx.overrideThunderChains === true
      ? { thunderChainsContext: ctx.thunderChainsContext, overrideThunderChains: true }
      : {}),
    frozenTargetCount: ctx.frozenTargetCount,
    missingHpPct: ctx.missingHpPct,
    nightNumber,
    isBossNight,
    deckCards: ctx.deckCards,
    spellCoefficient,
    rng: createPreviewRng(),
  });

  const baseChips = scoringResult.baseChips;
  const baseMult = scoringResult.baseMult;
  const powerStepId = `${evaluation.handType}_power`;
  const powerStepIdx = scoringResult.steps.findIndex((s) => s.sourceId === powerStepId);
  const powerStep = powerStepIdx >= 0 ? scoringResult.steps[powerStepIdx] : undefined;
  const handPowerMult = powerStep?.xMult ?? 1;
  const multBeforePower =
    powerStepIdx > 0 ? scoringResult.steps[powerStepIdx - 1]!.multAfter : baseMult;
  const effectiveCurrentPower =
    powerStep && multBeforePower > 0 ? powerStep.multAfter / multBeforePower : handPowerMult;
  const isHandPowerFloored = Boolean(
    powerStep && powerStep.label.includes('(保底1倍)') && effectiveCurrentPower >= 0.999,
  );
  const isHandPowerPartialFloor = Boolean(
    powerStep &&
      !isHandPowerFloored &&
      (powerStep.label.includes('削减至保底1倍') ||
        (handPowerMult < 1 && multBeforePower > 1 + 1e-6 && multBeforePower * handPowerMult < 1)),
  );
  const buildSynergyLabels = extractBuildSynergyLabels(
    scoringResult.steps,
    wickCatalog,
    evaluation,
  );
  const betterHandHint =
    evaluation.handType === 'high_card' && handPowerMult < 1 && buildSynergyLabels.length === 0
      ? findBetterHandOpportunity(
          hand,
          evalOptions,
          handPowerMult,
          collectActivePreferredHands(wicks, wickCatalog, sectCatalog),
          effectiveCurrentPower,
        )
      : null;

  const scoringCardIds = evaluation.scoringCards.map((c) => c.id);
  const nonScoringCardIds = evaluation.nonScoringCards.map((c) => c.id);
  const inkSealDiscardCardIds = evaluation.nonScoringCards
    .filter((c) => c.seal === 'ink_seal')
    .map((c) => c.id);
  const hasGlazeRisk = evaluation.scoringCards.some((c) => c.seal === 'glaze');

  const estimatedMultDisplay = Number(scoringResult.finalMult.toFixed(2));
  const previewHeadline = `${handStats.name} · 筹码 ${scoringResult.finalChips} × 倍率 ${estimatedMultDisplay} ≈ ${scoringResult.finalScore}`;

  if (evaluation.fusionType !== null) {
    const fusion = FUSION_META[evaluation.fusionType];
    return {
      evaluation,
      scoringResult,
      handType: evaluation.handType,
      handName: handStats.name,
      handShortName: handStats.shortName,
      level,
      baseChips,
      baseMult,
      estimatedChips: scoringResult.finalChips,
      estimatedMult: estimatedMultDisplay,
      estimatedScore: scoringResult.finalScore,
      estimatedSpellDamage: scoringResult.spellDamage,
      handPowerMult,
      isHandPowerFloored,
      isHandPowerPartialFloor,
      buildSynergyLabels,
      betterHandHint,
      previewHeadline,
      extraCasts: scoringResult.extraCasts,
      hasGlazeRisk,
      isFusion: true,
      primaryElement: evaluation.primaryElement,
      fusionType: evaluation.fusionType,
      spellLabel: `融合 · ${fusion.name}`,
      spellShortEffect: fusion.shortEffect,
      spellColor: fusion.primaryColor,
      spellSecondaryColor: fusion.secondaryColor,
      spellCoefficient,
      scoringCardIds,
      nonScoringCardIds,
      inkSealDiscardCardIds,
    };
  }

  const elementMeta = ELEMENT_META[evaluation.primaryElement];
  return {
    evaluation,
    scoringResult,
    handType: evaluation.handType,
    handName: handStats.name,
    handShortName: handStats.shortName,
    level,
    baseChips,
    baseMult,
    estimatedChips: scoringResult.finalChips,
    estimatedMult: estimatedMultDisplay,
    estimatedScore: scoringResult.finalScore,
    estimatedSpellDamage: scoringResult.spellDamage,
    handPowerMult,
    isHandPowerFloored,
    isHandPowerPartialFloor,
    buildSynergyLabels,
    betterHandHint,
    previewHeadline,
    extraCasts: scoringResult.extraCasts,
    hasGlazeRisk,
    isFusion: false,
    primaryElement: evaluation.primaryElement,
    fusionType: null,
    spellLabel: `${elementMeta.name} · ${elementMeta.spellName}`,
    spellShortEffect: elementMeta.shortEffect,
    spellColor: elementMeta.primaryColor,
    spellSecondaryColor: elementMeta.secondaryColor,
    spellCoefficient,
    scoringCardIds,
    nonScoringCardIds,
    inkSealDiscardCardIds,
  };
}

/**
 * 手牌排序并追踪「最旧待燃尽牌」（永远锚定权威入牌序下标 0）：
 * 无论玩家切到按点数还是按元素排序，最旧那张牌都准确带上 `isOldestBurnCandidate` 标识。
 */
export function buildSortedHandView(
  hand: readonly Card[],
  selectedHandIndices: readonly number[],
  sortMode: HandSortMode,
  handLimit: number,
  preview: HandPreviewModel | null,
): readonly SortedHandEntry[] {
  const selectedSet = new Set(selectedHandIndices);
  const scoringSet = new Set(preview?.scoringCardIds ?? []);
  const nonScoringSet = new Set(preview?.nonScoringCardIds ?? []);
  const inkDiscardSet = new Set(preview?.inkSealDiscardCardIds ?? []);
  const isAtOrOverLimit = hand.length >= Math.max(1, handLimit);

  const indexed = hand.map((card, handIndex) => ({ card, handIndex }));

  if (sortMode !== 'draw_order') {
    indexed.sort((a, b) =>
      compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
    );
  }

  return indexed.map(({ card, handIndex }, displayIndex) => {
    const isSelected = selectedSet.has(handIndex);
    let scoreRole: CardScoreRole = 'none';
    if (isSelected && preview) {
      if (scoringSet.has(card.id)) {
        scoreRole = 'scoring';
      } else if (inkDiscardSet.has(card.id)) {
        scoreRole = 'discard_ink_seal';
      } else if (nonScoringSet.has(card.id)) {
        scoreRole = 'discard_plain';
      }
    }

    return {
      card,
      handIndex,
      displayIndex,
      hotkey: displayIndex + 1,
      isOldestBurnCandidate: isAtOrOverLimit && handIndex === 0,
      isSelected,
      scoreRole,
    };
  });
}

/**
 * 计算 5 槽灯芯对应的门派 2 / 3 / 5 共鸣视图模型：
 * - 支持「并蒂」(Dual-Sect)：读取 `wick.secondarySect ?? def?.secondarySect`；
 * - 严格去重（严禁同门双写，严禁 misc 并蒂）与 docs/BALANCE.md §1.3 保持一致；
 * - 生成总纲风格短标如 `烬 2/3`、`霜 3/5`、`雷 5/5`。
 */
export function computeSectResonanceView(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): readonly SectResonanceItem[] {
  const counts: Record<SectType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    misc: 0,
  };
  const dualContributed: Record<SectType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    misc: 0,
  };

  for (const wick of wicks) {
    const def = wickCatalog[wick.id];
    const primary: SectType = wick.sect ?? def?.sect ?? 'misc';
    counts[primary] += 1;

    const secondary = wick.secondarySect ?? def?.secondarySect;
    if (
      secondary &&
      secondary !== primary &&
      primary !== 'misc' &&
      secondary !== 'misc'
    ) {
      counts[secondary] += 1;
      dualContributed[secondary] += 1;
    }
  }

  const items: SectResonanceItem[] = [];
  for (const sectId of SECT_IDS) {
    const count = counts[sectId];
    if (count <= 0) continue;

    const sectDef = sectCatalog[sectId];
    const sortedTiers = [...sectDef.tiers].sort((a, b) => a.requiredCount - b.requiredCount);
    const thresholds = sortedTiers.map((t) => t.requiredCount);

    let activeTier: SectTierBonus | null = null;
    let nextTier: SectTierBonus | null = null;
    for (const tier of sortedTiers) {
      if (count >= tier.requiredCount) {
        activeTier = tier;
      } else if (!nextTier) {
        nextTier = tier;
      }
    }

    const shortSectChar = sectDef.name.slice(0, 1);
    const targetCount = nextTier ? nextTier.requiredCount : thresholds[thresholds.length - 1] ?? 5;
    const progressLabel = `${shortSectChar} ${count}/${targetCount}`;

    items.push({
      sectId,
      name: sectDef.name,
      color: sectDef.color,
      count,
      thresholds,
      activeTier,
      nextTier,
      neededForNext: nextTier ? Math.max(0, nextTier.requiredCount - count) : 0,
      isMaxed: nextTier === null && activeTier !== null,
      progressLabel,
      specialtyTag: resolveSectSpecialtyTag(activeTier),
      dualContributedCount: dualContributed[sectId],
    });
  }

  items.sort((a, b) => {
    const aTier = a.activeTier?.requiredCount ?? 0;
    const bTier = b.activeTier?.requiredCount ?? 0;
    if (bTier !== aTier) return bTier - aTier;
    if (b.count !== a.count) return b.count - a.count;
    return SECT_IDS.indexOf(a.sectId) - SECT_IDS.indexOf(b.sectId);
  });

  return items;
}

const CARD_STEP_LABEL_PATTERN = /^(ember|frost|thunder|shadow)_(\d+)$/;
const WALKER_EL_LABEL_PATTERN = /^walker_(ember|frost|thunder|shadow)$/;
const ASCII_ENUM_PATTERN = /[a-zA-Z_]/;

/**
 * 将引擎原始计分步 `label` 映射为纯中文展示名（彻底杜绝 `pair`、`high_card`、`high_card_power`、`ember_8`、`glaze`、`ember_frost` 等英文枚举外露）。
 */
export function formatScoreStepLabel(step: ScoreStep): string {
  const raw = step.label;
  if (step.sourceId.endsWith('_power') || raw.endsWith('_power')) {
    if (raw.includes('保底1倍')) {
      return '孤符力微';
    }
    if (!ASCII_ENUM_PATTERN.test(raw)) {
      return raw;
    }
    const candidateHand = (
      raw.endsWith('_power')
        ? raw.slice(0, -'_power'.length)
        : step.sourceId.slice(0, -'_power'.length)
    ) as HandType;
    if (candidateHand === 'high_card') {
      return '孤符力微';
    }
    const handMeta = HAND_BASE_STATS[candidateHand];
    if (handMeta) {
      return `${handMeta.name}威能`;
    }
  }
  if (step.sourceType === 'hand_base' || raw in HAND_BASE_STATS) {
    const handMeta = HAND_BASE_STATS[raw as HandType] ?? HAND_BASE_STATS[step.sourceId as HandType];
    if (handMeta) return handMeta.name;
  }
  if (step.sourceType === 'seal' || raw in WAX_SEALS) {
    const sealMeta =
      WAX_SEALS[raw as keyof typeof WAX_SEALS] ??
      WAX_SEALS[step.sourceId as keyof typeof WAX_SEALS];
    if (sealMeta) return sealMeta.name;
  }
  if (step.sourceType === 'fusion' || raw in FUSION_META) {
    const fusionMeta =
      FUSION_META[raw as keyof typeof FUSION_META] ??
      FUSION_META[step.sourceId as keyof typeof FUSION_META];
    if (fusionMeta) return `融合·${fusionMeta.name}`;
  }
  if (step.sourceType === 'card') {
    const m = CARD_STEP_LABEL_PATTERN.exec(raw);
    if (m) {
      const el = m[1] as ElementType;
      return `${ELEMENT_META[el].name}${m[2]}`;
    }
  }
  if (step.sourceType === 'walker') {
    const walkerMeta = WALKERS_BY_ID[step.sourceId as WalkerId];
    if (walkerMeta) return walkerMeta.name;
    const m = WALKER_EL_LABEL_PATTERN.exec(raw);
    if (m) {
      const el = m[1] as ElementType;
      return `行者·${ELEMENT_META[el].name}`;
    }
  }
  return raw;
}

function formatSpellModifierBadge(mod: {
  readonly frozenTargetDamageMult?: number;
  readonly chainBonus?: number;
  readonly burnDurationBonus?: number;
  readonly critChanceBonus?: number;
  readonly lifestealBonus?: number;
  readonly aoeRadiusMult?: number;
  readonly chipsPerChain?: number;
}): string | null {
  const tokens: string[] = [];
  if (
    mod.frozenTargetDamageMult !== undefined &&
    Number.isFinite(mod.frozenTargetDamageMult) &&
    mod.frozenTargetDamageMult !== 1
  ) {
    tokens.push(`冻伤 ×${Number(mod.frozenTargetDamageMult.toFixed(2))}`);
  }
  if (mod.chainBonus !== undefined && Number.isFinite(mod.chainBonus) && mod.chainBonus > 0) {
    tokens.push(`雷+${Math.floor(mod.chainBonus)}跳`);
  }
  if (
    mod.aoeRadiusMult !== undefined &&
    Number.isFinite(mod.aoeRadiusMult) &&
    Math.abs(mod.aoeRadiusMult - 1) > 0.001
  ) {
    tokens.push(`范围 ×${Number(mod.aoeRadiusMult.toFixed(2))}`);
  }
  if (
    mod.burnDurationBonus !== undefined &&
    Number.isFinite(mod.burnDurationBonus) &&
    mod.burnDurationBonus > 0
  ) {
    tokens.push(`灼烧+${Number(mod.burnDurationBonus.toFixed(1))}秒`);
  }
  if (
    mod.chipsPerChain !== undefined &&
    Number.isFinite(mod.chipsPerChain) &&
    mod.chipsPerChain > 0
  ) {
    tokens.push(`雷链+${Math.round(mod.chipsPerChain)}筹`);
  }
  const hasCrit =
    mod.critChanceBonus !== undefined &&
    Number.isFinite(mod.critChanceBonus) &&
    mod.critChanceBonus > 0;
  const hasLifesteal =
    mod.lifestealBonus !== undefined &&
    Number.isFinite(mod.lifestealBonus) &&
    mod.lifestealBonus > 0;
  const compact = tokens.length > 0 || (hasCrit && hasLifesteal);
  if (hasCrit) {
    const pct = Math.round(mod.critChanceBonus! * 100);
    tokens.push(compact ? `暴+${pct}%` : `暴击 +${pct}%`);
  }
  if (hasLifesteal) {
    const pct = Math.round(mod.lifestealBonus! * 100);
    tokens.push(compact ? `吸+${pct}%` : `吸血 +${pct}%`);
  }
  return tokens.length > 0 ? tokens.join(' ') : null;
}

function formatNonNumericWickBadge(
  wickId: string,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): string {
  const def = wickCatalog[wickId];
  const rules = def?.scoringRules;
  if (!rules || rules.length === 0) {
    return '触发';
  }

  for (const rule of rules) {
    const hasFixedNumeric =
      (rule.addChips !== undefined && rule.addChips !== 0) ||
      (rule.addMult !== undefined && rule.addMult !== 0) ||
      (rule.mulMult !== undefined && rule.mulMult !== 1);
    if (hasFixedNumeric) continue;

    if (rule.extraCasts !== undefined && Number.isFinite(rule.extraCasts) && rule.extraCasts > 0) {
      return `连放 +${Math.floor(rule.extraCasts)}`;
    }
    if (
      rule.retriggerCard !== undefined &&
      Number.isFinite(rule.retriggerCard) &&
      rule.retriggerCard > 0
    ) {
      return `重触发 +${Math.floor(rule.retriggerCard)}`;
    }
    if (rule.spellModifier) {
      const modText = formatSpellModifierBadge(rule.spellModifier);
      if (modText) return modText;
    }
  }

  return '触发';
}

/**
 * 判断本次施放的法术在斗场中是否实际消费 `aoeRadiusMult` 范围系数：
 * - 纯单元素雷链与「暗雷」（thunder_shadow）走纯单体链弹路径、不消费 `aoeRadiusMult`；
 * - 其余单元素 AoE 与融合技均消费或可视化 `aoeRadiusMult`。
 */
export function doesSpellUseAoeRadius(
  primaryElement: ElementType,
  fusionType: FusionType | null,
): boolean {
  if (fusionType === 'thunder_shadow') {
    return false;
  }
  if (fusionType === null && primaryElement === 'thunder') {
    return false;
  }
  return true;
}

/** 格式化单步计分飞入文案与视觉色调（非数值触发步输出去重后的语义效果标，绝不重复标签名） */
export function formatScoreStepBadge(
  step: ScoreStep,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): {
  readonly badgeText: string;
  readonly tone: ScoreStepTone;
} {
  if (step.label.includes('削减至保底1倍')) {
    const formatted =
      step.xMult !== undefined ? Number(step.xMult.toFixed(3)) : 0.3;
    return { badgeText: `×${formatted}（保底 1×）`, tone: 'nerf_mult' };
  }
  if (step.label.includes('保底1倍')) {
    return { badgeText: '保底 1×', tone: 'nerf_mult' };
  }

  const parts: string[] = [];
  let tone: ScoreStepTone = 'neutral';

  if (step.chipsDelta !== undefined && step.chipsDelta !== 0) {
    parts.push(`${step.chipsDelta > 0 ? '+' : ''}${step.chipsDelta}筹`);
    tone = 'chips';
  }
  if (step.multDelta !== undefined && step.multDelta !== 0) {
    parts.push(`${step.multDelta > 0 ? '+' : ''}${step.multDelta}倍`);
    tone = 'add_mult';
  }
  if (step.xMult !== undefined && step.xMult !== 1) {
    const formatted = Number(step.xMult.toFixed(3));
    parts.push(`×${formatted}`);
    tone = step.xMult < 1 ? 'nerf_mult' : 'mul_mult';
  }

  if (parts.length === 0) {
    if (step.sourceType === 'wick') {
      return { badgeText: formatNonNumericWickBadge(step.sourceId, wickCatalog), tone: 'neutral' };
    }
    if (step.sourceType === 'fusion') {
      return { badgeText: '融合触发', tone: 'neutral' };
    }
    if (step.sourceType === 'sect') {
      return { badgeText: '共鸣触发', tone: 'neutral' };
    }
    if (step.sourceType === 'status') {
      return { badgeText: '生效', tone: 'neutral' };
    }
    return { badgeText: '触发', tone: 'neutral' };
  }
  return { badgeText: parts.join(' '), tone };
}

/**
 * 计分动画步进动态压缩算法：
 * - 步数少时每步 ~110ms，清晰展现逐项筹码/倍率飞入与音高递升；
 * - 保留所有已触发的灯芯（含双响/冰裂/烙印/纸面具等非数值触发型灯芯）与门派共鸣步，
 *   确保顶部 5 槽灯芯栏脉冲与实效 1:1 对齐；
 * - 步数多时（即使 50+ 步超长重触发链）按 `floor(index * MAX_STEPS_BUDGET_MS / count)` 均匀压缩，
 *   严格保证不变量：所有 `frame.delayMs < finalStampDelayMs <= 1030ms` 且 `totalDurationMs <= 1350ms`。
 */
export function computeScoreAnimationPlan(
  breakdown: ScoreBreakdown,
  equippedWicks: readonly WickState[] = [],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ScoreAnimationPlan {
  const MAX_TOTAL_MS = 1350;
  const FINAL_STAMP_TAIL_MS = 320;
  const MAX_STEPS_BUDGET_MS = MAX_TOTAL_MS - FINAL_STAMP_TAIL_MS; // 1030ms
  const DEFAULT_STEP_MS = 110;

  const visibleSteps = breakdown.steps.filter((s, idx) => {
    if (idx === 0 || s.sourceType === 'hand_base') return true;
    if (s.sourceType === 'wick' || s.sourceType === 'sect') return true;
    return (
      (s.chipsDelta !== undefined && s.chipsDelta !== 0) ||
      (s.multDelta !== undefined && s.multDelta !== 0) ||
      (s.xMult !== undefined && s.xMult !== 1)
    );
  });

  const count = visibleSteps.length;
  const isCompressed = count > 0 && count * DEFAULT_STEP_MS > MAX_STEPS_BUDGET_MS;
  const stepDurationMs =
    count <= 1
      ? DEFAULT_STEP_MS
      : isCompressed
        ? Math.max(1, Math.floor(MAX_STEPS_BUDGET_MS / count))
        : DEFAULT_STEP_MS;
  const finalStampDelayMs =
    count === 0
      ? 0
      : isCompressed
        ? MAX_STEPS_BUDGET_MS
        : count * DEFAULT_STEP_MS;

  const wickSlotsById = new Map<string, number[]>();
  equippedWicks.forEach((w, idx) => {
    const arr = wickSlotsById.get(w.id) ?? [];
    arr.push(idx);
    wickSlotsById.set(w.id, arr);
  });
  const wickCursor = new Map<string, number>();

  const frames: ScoreAnimationStepFrame[] = visibleSteps.map((step, index) => {
    const { badgeText, tone } = formatScoreStepBadge(step, wickCatalog);
    let wickSlotIndex: number | null = null;
    if (step.sourceType === 'wick') {
      const slots = wickSlotsById.get(step.sourceId);
      if (slots && slots.length > 0) {
        const cursor = wickCursor.get(step.sourceId) ?? 0;
        wickSlotIndex = slots[cursor % slots.length]!;
        wickCursor.set(step.sourceId, cursor + 1);
      }
    }
    const delayMs = isCompressed
      ? Math.floor((index * MAX_STEPS_BUDGET_MS) / count)
      : index * stepDurationMs;

    return {
      index,
      step,
      delayMs,
      badgeText,
      tone,
      wickSlotIndex,
      pitchStep: index,
    };
  });

  const totalDurationMs = Math.min(MAX_TOTAL_MS, finalStampDelayMs + FINAL_STAMP_TAIL_MS);

  return {
    stepDurationMs,
    finalStampDelayMs,
    totalDurationMs,
    frames,
  };
}

/** 格式化夜晚倒计时 MM:SS */
export function formatNightTimer(remainingSeconds: number): string {
  const clamped = Math.max(0, Math.ceil(remainingSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** 获取指定夜数是否为灯魇 Boss 夜及其名称 */
export function getBossNightLabel(night: number): string | null {
  if (night === 7) return '灯魇 · 纸面判官';
  if (night === 14) return '灯魇 · 千灯阁';
  if (night === 20) return '灯魇 · 墨海之主';
  return null;
}

/** 预览下夜利息墨滴 */
export function getInterestPreview(inkDrops: number): {
  readonly interest: number;
  readonly isMaxed: boolean;
} {
  const interest = calculateShopInterest(inkDrops);
  return { interest, isMaxed: interest >= 5 };
}

export type FloatingScoreTier = 'low' | 'medium' | 'high' | 'mega';

export interface FloatingScoreTierStyle {
  readonly tier: FloatingScoreTier;
  readonly fontSizePx: number;
  readonly color: string;
  readonly glowStrength: number;
  readonly displayText: string;
  readonly durationMs: number;
}

/** 玩家头顶轻量化最终总分飘字时长（严格遵循 ART_UI_DIRECTION.md §7：0.8 秒内淡出） */
export const FLOATING_SCORE_DURATION_MS = 800;

/**
 * 计算玩家头顶轻量化最终总分飘字分级样式（分数越高，字号越大、暖光越亮）：
 * - `< 100`: 22px 墨黑
 * - `100–999`: 28px 墨黑带微金暖晕
 * - `1,000–9,999`: 36px 灯火暖光 `#F2B35B`
 * - `10,000+`: 46px 炽金爆发带轻微墨印震动
 */
export function computeFloatingScoreTier(score: number): FloatingScoreTierStyle {
  const safe = Math.max(0, Math.round(Number.isFinite(score) ? score : 0));
  const formatted = safe.toLocaleString('en-US');

  if (safe >= 10_000) {
    return {
      tier: 'mega',
      fontSizePx: 46,
      color: '#FFE394',
      glowStrength: 1,
      displayText: `✦ ${formatted}`,
      durationMs: FLOATING_SCORE_DURATION_MS,
    };
  }
  if (safe >= 1_000) {
    return {
      tier: 'high',
      fontSizePx: 36,
      color: '#F2B35B',
      glowStrength: 0.8,
      displayText: `✦ ${formatted}`,
      durationMs: FLOATING_SCORE_DURATION_MS,
    };
  }
  if (safe >= 100) {
    return {
      tier: 'medium',
      fontSizePx: 28,
      color: '#1A1714',
      glowStrength: 0.45,
      displayText: formatted,
      durationMs: FLOATING_SCORE_DURATION_MS,
    };
  }
  return {
    tier: 'low',
    fontSizePx: 22,
    color: '#1A1714',
    glowStrength: 0,
    displayText: formatted,
    durationMs: FLOATING_SCORE_DURATION_MS,
  };
}

/**
 * 判断手牌区是否应进入温和下沉收敛态（`.is-idle-tucked`）：
 * - 仅当未选牌（selectedCount === 0）且未满手进入燃尽倒计时（handCount < handLimit）时收敛，
 *   释放底部斗场视野；一旦悬停、选牌或满手燃尽预警立即回弹至 100% 完整扇形展开。
 */
export function shouldTuckHandIdle(
  selectedCount: number,
  handCount: number,
  handLimit: number,
): boolean {
  return selectedCount === 0 && handCount < handLimit;
}

export interface Night1TutorialProgress {
  readonly pairCast: boolean;
  readonly straightCast: boolean;
}

export interface Night1TutorialGuidance {
  readonly targetHandType: 'pair' | 'straight' | null;
  readonly completed: boolean;
  readonly pairDone: boolean;
  readonly straightDone: boolean;
  /** 推荐高亮语义：'cast' 表示已凑齐目标牌型可立刻点选施放（挂「荐」标上抬）；'hold' 表示顺子胚胎先留牌勿弃（挂静态「留」标） */
  readonly recommendedAction: 'cast' | 'hold' | null;
  /** 推荐高亮的手牌 ID（用于手牌角标「荐」或「留」提示，不遮挡视野） */
  readonly recommendedCardIds: readonly string[];
  readonly idleTitle: string;
  readonly idleHint: string;
}

function findTutorialStraightCards(hand: readonly Card[]): Card[] | null {
  const firstCardByRank = new Map<number, Card>();
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    if (!firstCardByRank.has(c.rank)) {
      firstCardByRank.set(c.rank, c);
    }
  }
  const preferredStarts = [2, 1, 3, 4, 5, 6];
  for (let s = 0; s < preferredStarts.length; s++) {
    const start = preferredStarts[s]!;
    const windowCards: Card[] = [];
    for (let r = start; r < start + 5; r++) {
      const found = firstCardByRank.get(r);
      if (!found) break;
      windowCards.push(found);
    }
    if (windowCards.length === 5) {
      return windowCards;
    }
  }
  return null;
}

/** 第一夜教学「对子」目标判定：打出对子或任意更高同点成牌（两对/三条/葫芦/四条/五条）均视作完成，防止 3 张同点卡壳 */
export function isNight1TutorialPairSatisfied(handType: HandType): boolean {
  return (
    handType === 'pair' ||
    handType === 'two_pair' ||
    handType === 'three_of_a_kind' ||
    handType === 'full_house' ||
    handType === 'four_of_a_kind' ||
    handType === 'five_of_a_kind'
  );
}

/** 第一夜教学「顺子」目标判定：顺子与同素顺子均视作完成 */
export function isNight1TutorialStraightSatisfied(handType: HandType): boolean {
  return handType === 'straight' || handType === 'straight_flush';
}

/**
 * 第一夜教学牌组实时指引计算器（纯函数）：
 * - 优先引导玩家先凑「对子」，再自然过渡到 5 张连点「顺子」；
 * - 若玩家阶段 1 误弃拆散对子但手牌已凑齐 5 张顺子，直接提前引导施放顺子再回切补完对子，绝不卡死；
 * - 顺子未凑齐 5 张时仅以静态「留」标（recommendedAction: 'hold'）标注最长 3–4 张连号胚，避免误导新手把顺子胚当散牌扔掉。
 */
export function computeNight1TutorialGuidance(
  hand: readonly Card[],
  progress: Night1TutorialProgress,
): Night1TutorialGuidance {
  const pairDone = progress.pairCast;
  const straightDone = progress.straightCast;

  if (pairDone && straightDone) {
    return {
      targetHandType: null,
      completed: true,
      pairDone: true,
      straightDone: true,
      recommendedAction: null,
      recommendedCardIds: [],
      idleTitle: '初夜牌型已掌握',
      idleHint: '已学会【对子】与【顺子】，自由组合更大牌型吧！',
    };
  }

  // 1. 优先引导「对子」；若阶段 1 无对子但手中已凑齐 5 张顺子，直接先引导顺子防卡壳
  if (!pairDone) {
    const byRank = new Map<number, Card[]>();
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i]!;
      const list = byRank.get(c.rank);
      if (list) list.push(c);
      else byRank.set(c.rank, [c]);
    }

    let chosenRank: number | null = null;
    if ((byRank.get(6)?.length ?? 0) >= 2) {
      chosenRank = 6;
    } else {
      for (const [rank, cards] of byRank.entries()) {
        if (cards.length >= 2 && (chosenRank === null || rank > chosenRank)) {
          chosenRank = rank;
        }
      }
    }

    const stepLabel = straightDone ? '初夜牌型 · 2/2' : '初夜牌型 · 1/2';
    if (chosenRank !== null) {
      const pairCards = byRank.get(chosenRank)!.slice(0, 2);
      return {
        targetHandType: 'pair',
        completed: false,
        pairDone: false,
        straightDone,
        recommendedAction: 'cast',
        recommendedCardIds: [pairCards[0]!.id, pairCards[1]!.id],
        idleTitle: stepLabel,
        idleHint: `点选两张「${chosenRank}」（带「荐」标）凑出【对子】施放`,
      };
    }

    if (!straightDone) {
      const readyStraight = findTutorialStraightCards(hand);
      if (readyStraight) {
        const ranksText = readyStraight.map((c) => c.rank).join('-');
        return {
          targetHandType: 'straight',
          completed: false,
          pairDone: false,
          straightDone: false,
          recommendedAction: 'cast',
          recommendedCardIds: readyStraight.map((c) => c.id),
          idleTitle: '初夜牌型 · 1/2',
          idleHint: `连选「${ranksText}」5 张连点先凑【顺子】施放`,
        };
      }
    }

    return {
      targetHandType: 'pair',
      completed: false,
      pairDone: false,
      straightDone,
      recommendedAction: null,
      recommendedCardIds: [],
      idleTitle: stepLabel,
      idleHint: '等待摸牌凑齐两张同点符牌，即可组成【对子】',
    };
  }

  // 2. 引导「顺子」（按点数去重挑 5 张连续牌，优先 2-3-4-5-6 教学主线）
  const readyStraight = findTutorialStraightCards(hand);
  if (readyStraight) {
    const ranksText = readyStraight.map((c) => c.rank).join('-');
    return {
      targetHandType: 'straight',
      completed: false,
      pairDone: true,
      straightDone: false,
      recommendedAction: 'cast',
      recommendedCardIds: readyStraight.map((c) => c.id),
      idleTitle: '初夜牌型 · 2/2',
      idleHint: `连选「${ranksText}」5 张连点凑出【顺子】施放`,
    };
  }

  // 未满 5 张连点：仅以静态「留」标标出手牌中最长 3–4 张连续点数段，防止误当散牌打出
  const firstCardByRank = new Map<number, Card>();
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    if (!firstCardByRank.has(c.rank)) {
      firstCardByRank.set(c.rank, c);
    }
  }
  let bestRun: Card[] = [];
  let curRun: Card[] = [];
  for (let r = 1; r <= 10; r++) {
    const c = firstCardByRank.get(r);
    if (c) {
      curRun.push(c);
      if (curRun.length > bestRun.length) {
        bestRun = curRun.slice();
      }
    } else {
      curRun = [];
    }
  }

  const missingCount = Math.max(1, 5 - bestRun.length);
  const runText = bestRun.map((c) => c.rank).join('-');
  const hasHoldRun = bestRun.length >= 3;
  return {
    targetHandType: 'straight',
    completed: false,
    pairDone: true,
    straightDone: false,
    recommendedAction: hasHoldRun ? 'hold' : null,
    recommendedCardIds: hasHoldRun ? bestRun.map((c) => c.id) : [],
    idleTitle: '初夜牌型 · 2/2',
    idleHint: hasHoldRun
      ? `手牌已有「${runText}」${bestRun.length} 张连点（先「留」着），再等摸 ${missingCount} 张即成【顺子】`
      : '继续摸牌凑齐 5 张连续点数，即可施放高威能【顺子】',
  };
}
