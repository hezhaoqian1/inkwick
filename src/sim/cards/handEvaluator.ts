import {
  Card,
  ELEMENTS,
  ElementType,
  FusionType,
  HandEvalOptions,
  HandEvaluation,
  HandType,
  MAX_CAST_CARDS,
  SpellKind,
  WickDefinition,
  WickState,
} from './types';

/** 元素在 contracts.ts FusionType 中的规范顺序索引 */
const ELEMENT_ORDER_INDEX: Readonly<Record<ElementType, number>> = {
  ember: 0,
  frost: 1,
  thunder: 2,
  shadow: 3,
};

const FUSION_BY_PAIR: Readonly<Record<string, FusionType>> = {
  ember_frost: 'ember_frost',
  ember_thunder: 'ember_thunder',
  ember_shadow: 'ember_shadow',
  frost_thunder: 'frost_thunder',
  frost_shadow: 'frost_shadow',
  thunder_shadow: 'thunder_shadow',
};

function orderFusionElements(
  a: ElementType,
  b: ElementType,
): readonly [ElementType, ElementType] {
  return ELEMENT_ORDER_INDEX[a] < ELEMENT_ORDER_INDEX[b] ? [a, b] : [b, a];
}

function toFusionType(a: ElementType, b: ElementType): {
  readonly fusion: FusionType;
  readonly elements: readonly [ElementType, ElementType];
} {
  const elements = orderFusionElements(a, b);
  const key = `${elements[0]}_${elements[1]}`;
  const fusion = FUSION_BY_PAIR[key];
  if (!fusion) {
    throw new Error(`toFusionType: invalid element pair (${a}, ${b})`);
  }
  return { fusion, elements };
}

interface ElementStats {
  readonly counts: Record<ElementType, number>;
  readonly rankSums: Record<ElementType, number>;
  readonly firstIndex: Record<ElementType, number>;
}

function analyzeElements(cards: readonly Card[]): ElementStats {
  const counts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  const rankSums: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  const firstIndex: Record<ElementType, number> = {
    ember: -1,
    frost: -1,
    thunder: -1,
    shadow: -1,
  };

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!;
    const el = card.element;
    counts[el] += 1;
    rankSums[el] += card.rank;
    if (firstIndex[el] === -1) {
      firstIndex[el] = i;
    }
  }

  return { counts, rankSums, firstIndex };
}

/**
 * 在候选元素列表中按 designer 裁决选择主元素：
 * 先比较点数之和（更高者胜），点数之和相同时取玩家选牌最靠左者（firstIndex 更小）。
 */
function pickPrimaryElement(
  candidates: readonly ElementType[],
  stats: ElementStats,
): ElementType {
  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i]!;
    const candSum = stats.rankSums[cand];
    const bestSum = stats.rankSums[best];
    if (candSum > bestSum) {
      best = cand;
    } else if (candSum === bestSum && stats.firstIndex[cand] < stats.firstIndex[best]) {
      best = cand;
    }
  }
  return best;
}

/**
 * 在指定下标子集中寻找最优顺子（按最长优先、同长取最高点数、同点数取最靠左的牌）。
 * 返回排序后的原始下标数组（保持玩家原选牌从左到右顺序）。
 */
function findBestStraightIndices(
  playedCards: readonly Card[],
  subsetIndices: readonly number[],
  minCards: number,
  maxGap: number,
): number[] | null {
  if (subsetIndices.length < minCards) {
    return null;
  }

  // 下标 1..10 存放对应点数在 subsetIndices 中最靠左的原始下标，-1 表示未出现
  const firstIndexByRank = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  for (let i = 0; i < subsetIndices.length; i++) {
    const idx = subsetIndices[i]!;
    const rank = playedCards[idx]!.rank;
    if (firstIndexByRank[rank] === -1) {
      firstIndexByRank[rank] = idx;
    }
  }

  const maxStep = 1 + maxGap;
  let bestRanks: number[] = [];
  let bestLen = 0;
  let bestTopRank = -1;

  let currentRanks: number[] = [];
  let prevRank = -1;

  const evaluateCurrentChain = (): void => {
    const len = currentRanks.length;
    if (len < minCards) {
      return;
    }
    const topRank = currentRanks[len - 1]!;
    if (len > bestLen || (len === bestLen && topRank > bestTopRank)) {
      bestLen = len;
      bestTopRank = topRank;
      bestRanks = currentRanks.slice();
    }
  };

  for (let r = 1; r <= 10; r++) {
    if (firstIndexByRank[r] !== -1) {
      if (prevRank !== -1 && r - prevRank <= maxStep) {
        currentRanks.push(r);
      } else {
        evaluateCurrentChain();
        currentRanks = [r];
      }
      prevRank = r;
    }
  }
  evaluateCurrentChain();

  if (bestLen === 0) {
    return null;
  }

  const result: number[] = [];
  for (let i = 0; i < bestRanks.length; i++) {
    result.push(firstIndexByRank[bestRanks[i]!]!);
  }
  result.sort((a, b) => a - b);
  return result;
}

function maxRankOfIndices(playedCards: readonly Card[], indices: readonly number[]): number {
  let maxRank = 0;
  for (let i = 0; i < indices.length; i++) {
    const r = playedCards[indices[i]!]!.rank;
    if (r > maxRank) {
      maxRank = r;
    }
  }
  return maxRank;
}

function isBetterSubset(
  playedCards: readonly Card[],
  candidate: readonly number[],
  currentBest: readonly number[] | null,
): boolean {
  if (currentBest === null) {
    return true;
  }
  if (candidate.length !== currentBest.length) {
    return candidate.length > currentBest.length;
  }
  const candMax = maxRankOfIndices(playedCards, candidate);
  const bestMax = maxRankOfIndices(playedCards, currentBest);
  if (candMax !== bestMax) {
    return candMax > bestMax;
  }
  return candidate[0]! < currentBest[0]!;
}

/**
 * 根据计分牌解析主元素与元素融合（严格遵循 designer 裁决）：
 *
 * 1. 元素融合：双元各 >= 2 张（count(e1) >= 2 && count(e2) >= 2）；
 *    5 张上限下天然唯一无平局。若开启 allowPairFusion，则 1+1（2 张计分牌各 1 张不同元素）亦可融合。
 * 2. 主元素（primaryElement）：
 *    - 融合时：在融合的两元素中比较点数之和更高者，同点之和取选牌最左者。
 *    - 非融合时：取张数最多者；并列最多时先比较点数之和更高者，再按选牌最左者（绝不偏袒固定枚举顺序）。
 */
export function resolveSpellKind(
  scoringCards: readonly Card[],
  options?: Pick<HandEvalOptions, 'allowPairFusion'>,
  handType?: HandType,
  baseScoringCards?: readonly Card[],
): SpellKind {
  if (scoringCards.length === 0) {
    throw new Error('resolveSpellKind: scoringCards must contain at least 1 card');
  }

  const stats = analyzeElements(scoringCards);

  // 1. 常规融合检测：双元各 >= 2 张（5 张上限内至多 2 个元素满足）
  const qualifiedForFusion: ElementType[] = [];
  for (let i = 0; i < ELEMENTS.length; i++) {
    const el = ELEMENTS[i]!;
    if (stats.counts[el] >= 2) {
      qualifiedForFusion.push(el);
    }
  }

  if (qualifiedForFusion.length === 2) {
    const { fusion, elements } = toFusionType(qualifiedForFusion[0]!, qualifiedForFusion[1]!);
    const primaryElement = pickPrimaryElement(elements, stats);
    return {
      mode: 'fusion',
      fusion,
      elements,
      primaryElement,
    };
  }

  // 2. 专属灯芯规则：对子两张核心成牌同点数异元素时允许 1+1 触发融合
  // （兼容「双引」+「泼墨全收」带伴随杂牌场景：以未扩充的 baseScoringCards 校验对子两张，同时防止非对子散牌误触融合）
  if (options?.allowPairFusion && (handType === undefined || handType === 'pair')) {
    const pairCards =
      baseScoringCards && baseScoringCards.length === 2 ? baseScoringCards : scoringCards;
    if (pairCards.length === 2) {
      const c0 = pairCards[0]!;
      const c1 = pairCards[1]!;
      if (c0.rank === c1.rank && c0.element !== c1.element) {
        const { fusion, elements } = toFusionType(c0.element, c1.element);
        const primaryElement = pickPrimaryElement(elements, stats);
        return {
          mode: 'fusion',
          fusion,
          elements,
          primaryElement,
          isPairFusion: true,
        };
      }
    }
  }

  // 3. 单元素：取张数最多者，平局比点数之和 -> 最左
  let maxCount = 0;
  for (let i = 0; i < ELEMENTS.length; i++) {
    const c = stats.counts[ELEMENTS[i]!];
    if (c > maxCount) {
      maxCount = c;
    }
  }

  const topElements: ElementType[] = [];
  for (let i = 0; i < ELEMENTS.length; i++) {
    const el = ELEMENTS[i]!;
    if (stats.counts[el] === maxCount) {
      topElements.push(el);
    }
  }

  const primaryElement =
    topElements.length === 1 ? topElements[0]! : pickPrimaryElement(topElements, stats);
  return {
    mode: 'single',
    element: primaryElement,
  };
}

/**
 * 汇总已装备灯芯中的牌型判定规则修正项（用于传入 evaluateHand）。
 */
export function collectHandEvalOptions(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): HandEvalOptions {
  let straightMinCards: number | undefined;
  let flushMinCards: number | undefined;
  let straightMaxGap: number | undefined;
  let allCardsScore = false;
  let allowPairFusion = false;

  for (let i = 0; i < wicks.length; i++) {
    const def = wickCatalog[wicks[i]!.id];
    const mod = def?.ruleModifiers;
    if (!mod) {
      continue;
    }
    if (mod.straightMinCards !== undefined) {
      straightMinCards =
        straightMinCards === undefined
          ? mod.straightMinCards
          : Math.min(straightMinCards, mod.straightMinCards);
    }
    if (mod.flushMinCards !== undefined) {
      flushMinCards =
        flushMinCards === undefined
          ? mod.flushMinCards
          : Math.min(flushMinCards, mod.flushMinCards);
    }
    if (mod.straightMaxGap !== undefined) {
      straightMaxGap =
        straightMaxGap === undefined
          ? mod.straightMaxGap
          : Math.max(straightMaxGap, mod.straightMaxGap);
    }
    if (mod.allCardsScore) {
      allCardsScore = true;
    }
    if (mod.allowPairFusion) {
      allowPairFusion = true;
    }
  }

  return {
    ...(straightMinCards !== undefined ? { straightMinCards } : {}),
    ...(flushMinCards !== undefined ? { flushMinCards } : {}),
    ...(straightMaxGap !== undefined ? { straightMaxGap } : {}),
    ...(allCardsScore ? { allCardsScore: true } : {}),
    ...(allowPairFusion ? { allowPairFusion: true } : {}),
  };
}

/**
 * 判定 1–5 张符牌的牌型、计分牌集合、主元素与元素融合。
 *
 * 牌型优先级从高到低：
 * five_of_a_kind > straight_flush > four_of_a_kind > full_house >
 * straight > flush > three_of_a_kind > two_pair > pair > high_card
 */
export function evaluateHand(
  playedCards: readonly Card[],
  options?: HandEvalOptions,
): HandEvaluation {
  const n = playedCards.length;
  if (n < 1 || n > MAX_CAST_CARDS) {
    throw new Error(`evaluateHand: expected 1 to ${MAX_CAST_CARDS} cards, received ${n}`);
  }

  const straightMinCards = Math.max(2, Math.floor(options?.straightMinCards ?? 5));
  const flushMinCards = Math.max(2, Math.floor(options?.flushMinCards ?? 5));
  const straightMaxGap = Math.max(0, Math.floor(options?.straightMaxGap ?? 0));
  const allCardsScore = options?.allCardsScore === true;

  // 按点数统计（1..10）与按元素分组（保留原始左到右下标）
  const rankCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const indicesByElement: Record<ElementType, number[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };
  const allIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    const card = playedCards[i]!;
    if (!Number.isInteger(card.rank) || card.rank < 1 || card.rank > 10) {
      throw new RangeError(
        `evaluateHand: card "${card.id}" has invalid rank ${card.rank} (expected integer 1..10)`,
      );
    }
    rankCounts[card.rank]! += 1;
    indicesByElement[card.element].push(i);
    allIndices.push(i);
  }

  let fiveRank = 0;
  let fourRank = 0;
  let threeRank = 0;
  const pairRanks: number[] = [];

  for (let r = 10; r >= 1; r--) {
    const c = rankCounts[r]!;
    if (c === 5) {
      fiveRank = r;
    } else if (c === 4) {
      fourRank = r;
    } else if (c === 3) {
      threeRank = r;
    } else if (c === 2) {
      pairRanks.push(r);
    }
  }

  // 检查同元素顺子 & 同元素
  let bestStraightFlushIndices: number[] | null = null;
  let bestFlushIndices: number[] | null = null;

  for (let e = 0; e < ELEMENTS.length; e++) {
    const elemIndices = indicesByElement[ELEMENTS[e]!];
    if (elemIndices.length >= flushMinCards) {
      if (isBetterSubset(playedCards, elemIndices, bestFlushIndices)) {
        bestFlushIndices = elemIndices;
      }
      const sfStraight = findBestStraightIndices(
        playedCards,
        elemIndices,
        straightMinCards,
        straightMaxGap,
      );
      if (sfStraight !== null && sfStraight.length >= flushMinCards) {
        if (isBetterSubset(playedCards, sfStraight, bestStraightFlushIndices)) {
          bestStraightFlushIndices = sfStraight;
        }
      }
    }
  }

  let handType: HandType;
  let scoringIndices: number[];

  if (fiveRank > 0) {
    handType = 'five_of_a_kind';
    scoringIndices = allIndices;
  } else if (bestStraightFlushIndices !== null) {
    handType = 'straight_flush';
    scoringIndices = bestStraightFlushIndices;
  } else if (fourRank > 0) {
    handType = 'four_of_a_kind';
    scoringIndices = [];
    for (let i = 0; i < n; i++) {
      if (playedCards[i]!.rank === fourRank) {
        scoringIndices.push(i);
      }
    }
  } else if (threeRank > 0 && pairRanks.length > 0) {
    handType = 'full_house';
    scoringIndices = allIndices;
  } else {
    const straightIndices = findBestStraightIndices(
      playedCards,
      allIndices,
      straightMinCards,
      straightMaxGap,
    );
    if (straightIndices !== null) {
      handType = 'straight';
      scoringIndices = straightIndices;
    } else if (bestFlushIndices !== null) {
      handType = 'flush';
      scoringIndices = bestFlushIndices;
    } else if (threeRank > 0) {
      handType = 'three_of_a_kind';
      scoringIndices = [];
      for (let i = 0; i < n; i++) {
        if (playedCards[i]!.rank === threeRank) {
          scoringIndices.push(i);
        }
      }
    } else if (pairRanks.length === 2) {
      handType = 'two_pair';
      const p1 = pairRanks[0]!;
      const p2 = pairRanks[1]!;
      scoringIndices = [];
      for (let i = 0; i < n; i++) {
        const r = playedCards[i]!.rank;
        if (r === p1 || r === p2) {
          scoringIndices.push(i);
        }
      }
    } else if (pairRanks.length === 1) {
      handType = 'pair';
      const p = pairRanks[0]!;
      scoringIndices = [];
      for (let i = 0; i < n; i++) {
        if (playedCards[i]!.rank === p) {
          scoringIndices.push(i);
        }
      }
    } else {
      handType = 'high_card';
      let bestIdx = 0;
      for (let i = 1; i < n; i++) {
        if (playedCards[i]!.rank > playedCards[bestIdx]!.rank) {
          bestIdx = i;
        }
      }
      scoringIndices = [bestIdx];
    }
  }

  const baseScoringCards: Card[] = [];
  const isBaseScoring = [false, false, false, false, false];
  for (let i = 0; i < scoringIndices.length; i++) {
    isBaseScoring[scoringIndices[i]!] = true;
  }
  for (let i = 0; i < n; i++) {
    if (isBaseScoring[i]) {
      baseScoringCards.push(playedCards[i]!);
    }
  }

  let scoringCards: Card[];
  let nonScoringCards: Card[];

  if (allCardsScore) {
    scoringCards = playedCards.slice();
    nonScoringCards = [];
  } else {
    scoringCards = baseScoringCards;
    nonScoringCards = [];
    for (let i = 0; i < n; i++) {
      if (!isBaseScoring[i]) {
        nonScoringCards.push(playedCards[i]!);
      }
    }
  }

  const stats = analyzeElements(scoringCards);
  const spell = resolveSpellKind(scoringCards, options, handType, baseScoringCards);
  const primaryElement = spell.mode === 'single' ? spell.element : spell.primaryElement;
  const fusionType = spell.mode === 'fusion' ? spell.fusion : null;

  return {
    handType,
    playedCards: playedCards.slice(),
    scoringCards,
    nonScoringCards,
    primaryElement,
    fusionType,
    spell,
    elementCounts: stats.counts,
  };
}
