import { describe, expect, it } from 'vitest';
import { SeededRng } from '../src/sim/core';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  type Card,
  type ElementType,
  type FusionType,
  type HandType,
  type WaxSealType,
  type WickState,
} from '../src/sim/contracts';
import {
  collectHandEvalOptions,
  evaluateHand,
  scoreHand,
  type HandEvalOptions,
} from '../src/sim/cards';
import { ELEMENT_META, FUSION_META, HAND_BASE_STATS, SECTS, WICKS_BY_ID } from '../src/data';
import { CombatSim } from '../src/sim/combat';
import { selectOptimalCastIndices } from '../tools/sim/bot';
import {
  computeBuildReadyHandCue,
  computeStarterReadyHandCue,
} from '../src/ui/viewModels';

const SEALS: readonly WaxSealType[] = ['none', 'gold_wax', 'cinnabar', 'glaze', 'ink_seal'];
const ELEMENT_ORDER: Readonly<Record<ElementType, number>> = {
  ember: 0,
  frost: 1,
  thunder: 2,
  shadow: 3,
};

/**
 * 100% independent brute-force reference oracle for 1..5 played cards.
 * Enumerates EVERY non-empty subset S ⊆ {0..n-1} (1..(2^n - 1)) directly from
 * first-principles game rules without sharing any implementation helper with handEvaluator.ts.
 */
interface BruteForceEvalResult {
  readonly handType: HandType;
  readonly baseScoringIndices: readonly number[];
  readonly scoringIndices: readonly number[];
  readonly primaryElement: ElementType;
  readonly fusionType: FusionType | null;
}

function bruteForceEvaluateHand(
  playedCards: readonly Card[],
  options?: HandEvalOptions,
): BruteForceEvalResult {
  const n = playedCards.length;
  const straightMin = Math.max(2, Math.floor(options?.straightMinCards ?? 5));
  const flushMin = Math.max(2, Math.floor(options?.flushMinCards ?? 5));
  const maxGap = Math.max(0, Math.floor(options?.straightMaxGap ?? 0));
  const allCardsScore = options?.allCardsScore === true;
  const allowPairFusion = options?.allowPairFusion === true;

  // Enumerate all non-empty subsets of indices [0..n-1]
  const allSubsets: number[][] = [];
  const totalMasks = 1 << n;
  for (let mask = 1; mask < totalMasks; mask++) {
    const sub: number[] = [];
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) sub.push(i);
    }
    allSubsets.push(sub);
  }

  const maxRankOf = (sub: readonly number[]): number => {
    let m = 0;
    for (const idx of sub) {
      if (playedCards[idx]!.rank > m) m = playedCards[idx]!.rank;
    }
    return m;
  };

  const isAllSameRank = (sub: readonly number[]): boolean => {
    const r0 = playedCards[sub[0]!]!.rank;
    return sub.every((idx) => playedCards[idx]!.rank === r0);
  };

  const isAllSameElement = (sub: readonly number[]): boolean => {
    const e0 = playedCards[sub[0]!]!.element;
    return sub.every((idx) => playedCards[idx]!.element === e0);
  };

  const isStrictValidStraightSubset = (sub: readonly number[]): boolean => {
    if (sub.length < straightMin) return false;
    const ranks = sub.map((idx) => playedCards[idx]!.rank).sort((a, b) => a - b);
    for (let i = 1; i < ranks.length; i++) {
      const diff = ranks[i]! - ranks[i - 1]!;
      if (diff < 1 || diff > 1 + maxGap) return false;
    }
    return true;
  };

  // Pick optimal subset for a predicate by: longest -> highest maxRank -> lexicographically earliest indices
  // (matches findBestStraightIndices: leftmost index per rank, longest chain, highest topRank).
  const pickBestSubset = (
    pred: (sub: readonly number[]) => boolean,
    compareExtra?: (a: readonly number[], b: readonly number[]) => number,
  ): number[] | null => {
    let best: number[] | null = null;
    for (const sub of allSubsets) {
      if (!pred(sub)) continue;
      if (best === null) {
        best = sub;
        continue;
      }
      if (sub.length !== best.length) {
        if (sub.length > best.length) best = sub;
        continue;
      }
      const ma = maxRankOf(sub);
      const mb = maxRankOf(best);
      if (ma !== mb) {
        if (ma > mb) best = sub;
        continue;
      }
      if (compareExtra) {
        const cmp = compareExtra(sub, best);
        if (cmp !== 0) {
          if (cmp > 0) best = sub;
          continue;
        }
      }
      // Prefer leftmost original card indices (same rank -> smaller index)
      let aEarlier = false;
      for (let i = 0; i < sub.length; i++) {
        if (sub[i]! !== best[i]!) {
          aEarlier = sub[i]! < best[i]!;
          break;
        }
      }
      if (aEarlier) best = sub;
    }
    return best;
  };

  const isFullHouse = (sub: readonly number[]): boolean => {
    if (sub.length !== 5) return false;
    const cnt = new Map<number, number>();
    for (const idx of sub) {
      const r = playedCards[idx]!.rank;
      cnt.set(r, (cnt.get(r) ?? 0) + 1);
    }
    const vals = [...cnt.values()].sort((a, b) => a - b);
    return vals.length === 2 && vals[0] === 2 && vals[1] === 3;
  };

  const isTwoPair = (sub: readonly number[]): boolean => {
    if (sub.length !== 4) return false;
    const cnt = new Map<number, number>();
    for (const idx of sub) {
      const r = playedCards[idx]!.rank;
      cnt.set(r, (cnt.get(r) ?? 0) + 1);
    }
    const vals = [...cnt.values()].sort((a, b) => a - b);
    return vals.length === 2 && vals[0] === 2 && vals[1] === 2;
  };

  let handType: HandType;
  let baseScoring: number[];

  const five = pickBestSubset((s) => s.length === 5 && isAllSameRank(s));
  const sf = pickBestSubset(
    (s) =>
      s.length >= flushMin &&
      isAllSameElement(s) &&
      isStrictValidStraightSubset(s),
  );
  const four = pickBestSubset((s) => s.length === 4 && isAllSameRank(s));
  const fh = pickBestSubset(isFullHouse);
  const straight = pickBestSubset(isStrictValidStraightSubset);
  const flush = pickBestSubset((s) => s.length >= flushMin && isAllSameElement(s));
  const three = pickBestSubset((s) => s.length === 3 && isAllSameRank(s));
  const twoPair = pickBestSubset(isTwoPair);
  const pair = pickBestSubset((s) => s.length === 2 && isAllSameRank(s));
  const high = pickBestSubset((s) => s.length === 1)!;

  // Priority per handEvaluator.ts:
  // five_of_a_kind > straight_flush > four_of_a_kind > full_house > straight > flush > three > two_pair > pair > high_card
  if (five) {
    handType = 'five_of_a_kind';
    baseScoring = five;
  } else if (sf) {
    handType = 'straight_flush';
    baseScoring = sf;
  } else if (four) {
    handType = 'four_of_a_kind';
    baseScoring = four;
  } else if (fh) {
    handType = 'full_house';
    baseScoring = fh;
  } else if (straight) {
    handType = 'straight';
    baseScoring = straight;
  } else if (flush) {
    handType = 'flush';
    baseScoring = flush;
  } else if (three) {
    handType = 'three_of_a_kind';
    baseScoring = three;
  } else if (twoPair) {
    handType = 'two_pair';
    baseScoring = twoPair;
  } else if (pair) {
    handType = 'pair';
    baseScoring = pair;
  } else {
    handType = 'high_card';
    baseScoring = high;
  }

  const scoringIndices = allCardsScore
    ? Array.from({ length: n }, (_, i) => i)
    : baseScoring;
  const scoringCards = scoringIndices.map((i) => playedCards[i]!);

  // Independent spell/fusion resolution
  const counts: Record<ElementType, number> = { ember: 0, frost: 0, thunder: 0, shadow: 0 };
  const rankSums: Record<ElementType, number> = { ember: 0, frost: 0, thunder: 0, shadow: 0 };
  const firstIdx: Record<ElementType, number> = { ember: 99, frost: 99, thunder: 99, shadow: 99 };
  scoringCards.forEach((c, idx) => {
    counts[c.element] += 1;
    rankSums[c.element] += c.rank;
    if (firstIdx[c.element] === 99) firstIdx[c.element] = idx;
  });

  const pickPrimary = (cands: readonly ElementType[]): ElementType => {
    return cands.slice().sort((a, b) => {
      if (rankSums[b] !== rankSums[a]) return rankSums[b] - rankSums[a];
      return firstIdx[a] - firstIdx[b];
    })[0]!;
  };

  const fusionEls = ELEMENTS.filter((e) => counts[e] >= 2);
  let fusionType: FusionType | null = null;
  let primaryElement: ElementType;

  if (fusionEls.length === 2) {
    const ordered = fusionEls.slice().sort((a, b) => ELEMENT_ORDER[a] - ELEMENT_ORDER[b]);
    fusionType = `${ordered[0]}_${ordered[1]}` as FusionType;
    primaryElement = pickPrimary(ordered);
  } else if (
    allowPairFusion &&
    handType === 'pair' &&
    baseScoring.length === 2 &&
    playedCards[baseScoring[0]!]!.rank === playedCards[baseScoring[1]!]!.rank &&
    playedCards[baseScoring[0]!]!.element !== playedCards[baseScoring[1]!]!.element
  ) {
    const pairEls = [
      playedCards[baseScoring[0]!]!.element,
      playedCards[baseScoring[1]!]!.element,
    ].sort((a, b) => ELEMENT_ORDER[a] - ELEMENT_ORDER[b]);
    fusionType = `${pairEls[0]}_${pairEls[1]}` as FusionType;
    primaryElement = pickPrimary(pairEls);
  } else {
    const maxCnt = Math.max(...ELEMENTS.map((e) => counts[e]));
    const tops = ELEMENTS.filter((e) => counts[e] === maxCnt);
    primaryElement = pickPrimary(tops);
  }

  return {
    handType,
    baseScoringIndices: baseScoring,
    scoringIndices,
    primaryElement,
    fusionType,
  };
}

let cardSeq = 1;
function makeCard(
  rank: number,
  element: ElementType,
  seal: WaxSealType = 'none',
): Card {
  return { id: `pbt_${cardSeq++}`, rank, element, seal };
}

function randomCard(rng: SeededRng, opts?: { elements?: readonly ElementType[]; ranks?: readonly number[] }): Card {
  const els = opts?.elements ?? ELEMENTS;
  const ranks = opts?.ranks ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const el = els[rng.nextInt(0, els.length - 1)]!;
  const rank = ranks[rng.nextInt(0, ranks.length - 1)]!;
  const seal = rng.chance(0.25) ? SEALS[rng.nextInt(1, SEALS.length - 1)]! : 'none';
  return makeCard(rank, el, seal);
}

/**
 * Exhaustive C(n, 1..min(5, n)) brute-force enumerator over a full hand (up to 9 cards).
 */
function enumerateAllSubsetsOfHand(
  hand: readonly Card[],
  evalOpts?: HandEvalOptions,
): Array<{ indices: number[]; evalRes: ReturnType<typeof evaluateHand> }> {
  const out: Array<{ indices: number[]; evalRes: ReturnType<typeof evaluateHand> }> = [];
  const n = hand.length;
  const maxPick = Math.min(MAX_CAST_CARDS, n);
  const chosen: number[] = [];

  const dfs = (start: number, targetLen: number) => {
    if (chosen.length === targetLen) {
      const cards = chosen.map((i) => hand[i]!);
      out.push({ indices: chosen.slice(), evalRes: evaluateHand(cards, evalOpts) });
      return;
    }
    for (let i = start; i <= n - (targetLen - chosen.length); i++) {
      chosen.push(i);
      dfs(i + 1, targetLen);
      chosen.pop();
    }
  };

  for (let len = 1; len <= maxPick; len++) {
    dfs(0, len);
  }
  return out;
}

const HAND_TIER: Readonly<Record<HandType, number>> = Object.fromEntries(
  HAND_TYPES_ASCENDING.map((h, i) => [h, i]),
) as Record<HandType, number>;

describe('Property-Based Brute-Force Oracle for Hand Evaluation & High-Tier Detection', () => {
  it('matches independent brute-force oracle across 10,000 random 1-5 card hands & all 32 HandEvalOptions combinations', () => {
    const rng = new SeededRng('oracle-pbt-10k-20261207');
    const optionCombos: HandEvalOptions[] = [];
    for (const straightMinCards of [5, 4]) {
      for (const flushMinCards of [5, 4]) {
        for (const straightMaxGap of [0, 1]) {
          for (const allCardsScore of [false, true]) {
            for (const allowPairFusion of [false, true]) {
              optionCombos.push({
                straightMinCards,
                flushMinCards,
                straightMaxGap,
                allCardsScore,
                allowPairFusion,
              });
            }
          }
        }
      }
    }

    const seenTypes = new Set<HandType>();
    let checks = 0;

    for (let t = 0; t < 10_000; t++) {
      const len = rng.nextInt(1, 5);
      // Mix uniform random hands with skewed element/rank pools so high-tier hands fire often
      const mode = t % 5;
      const cards: Card[] = [];
      if (mode === 0) {
        // Pure uniform random
        for (let i = 0; i < len; i++) cards.push(randomCard(rng));
      } else if (mode === 1) {
        // Concentrated ranks (boosts 5oaK / 4oaK / FH / 3oaK)
        const r1 = rng.nextInt(1, 10);
        const r2 = rng.nextInt(1, 10);
        for (let i = 0; i < len; i++) cards.push(randomCard(rng, { ranks: [r1, r2] }));
      } else if (mode === 2) {
        // Concentrated element (boosts flush / straight_flush)
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const el2 = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < len; i++) {
          cards.push(randomCard(rng, { elements: i < len - 1 ? [el] : [el, el2] }));
        }
      } else if (mode === 3) {
        // Consecutive/gapped ranks with 1-2 elements (boosts straight / straight_flush)
        const base = rng.nextInt(1, 6);
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < len; i++) {
          const r = Math.min(10, base + i + (rng.chance(0.2) ? 1 : 0));
          const cardEl = rng.chance(0.8) ? el : ELEMENTS[rng.nextInt(0, 3)]!;
          cards.push(makeCard(r, cardEl));
        }
        // Shuffle to destroy sorted order
        for (let i = cards.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [cards[i], cards[j]] = [cards[j]!, cards[i]!];
        }
      } else {
        // Guaranteed 5oaK / 4oaK / SF adversarial generator
        const subMode = t % 3;
        if (subMode === 0 && len === 5) {
          const r = rng.nextInt(1, 10);
          for (let i = 0; i < 5; i++) cards.push(randomCard(rng, { ranks: [r] }));
        } else if (subMode === 1 && len >= 4) {
          const el = ELEMENTS[rng.nextInt(0, 3)]!;
          const start = rng.nextInt(1, 6);
          for (let i = 0; i < len; i++) {
            cards.push(makeCard(Math.min(10, start + i), i < 4 ? el : ELEMENTS[rng.nextInt(0, 3)]!));
          }
        } else {
          for (let i = 0; i < len; i++) cards.push(randomCard(rng, { ranks: [2, 3, 4, 5, 6] }));
        }
      }

      const opts = optionCombos[t % optionCombos.length]!;
      const actual = evaluateHand(cards, opts);
      const expected = bruteForceEvaluateHand(cards, opts);
      seenTypes.add(actual.handType);
      checks += 1;

      expect(actual.handType, `seed-case#${t} opts=${JSON.stringify(opts)} cards=${JSON.stringify(cards.map((c) => `${c.element[0]}${c.rank}`))}`).toBe(
        expected.handType,
      );
      const actualScoringIds = actual.scoringCards.map((c) => c.id);
      const expectedScoringIds = expected.scoringIndices.map((i) => cards[i]!.id);
      expect(actualScoringIds, `scoring mismatch case#${t}`).toEqual(expectedScoringIds);
      expect(actual.primaryElement, `primaryElement mismatch case#${t}`).toBe(expected.primaryElement);
      expect(actual.fusionType, `fusionType mismatch case#${t}`).toBe(expected.fusionType);
    }

    expect(checks).toBe(10_000);
    // Confirm all 10 hand types (including five_of_a_kind, straight_flush, four_of_a_kind, flush) were exercised
    for (const ht of HAND_TYPES_ASCENDING) {
      expect(seenTypes.has(ht), `missing coverage for ${ht}`).toBe(true);
    }
  });

  it('enforces permutation invariance and high-tier dominance across 1,000 targeted high-tier hands', () => {
    const rng = new SeededRng('oracle-perm-invariance-20261207');
    const ruleSets: HandEvalOptions[] = [
      {},
      { flushMinCards: 4 },
      { straightMinCards: 4 },
      { straightMinCards: 4, flushMinCards: 4 },
      { straightMaxGap: 1 },
      { straightMinCards: 4, flushMinCards: 4, straightMaxGap: 1 },
      { allCardsScore: true, allowPairFusion: true },
    ];

    for (let t = 0; t < 1_000; t++) {
      const cards: Card[] = [];
      const kind = t % 4;
      if (kind === 0) {
        // 5oaK (mixed or single element)
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 5; i++) cards.push(randomCard(rng, { ranks: [r] }));
      } else if (kind === 1) {
        // Straight flush (with occasional 5th duplicate/kicker card)
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const start = rng.nextInt(1, 6);
        for (let i = 0; i < 4; i++) cards.push(makeCard(start + i, el));
        cards.push(rng.chance(0.5) ? makeCard(start + 4, el) : randomCard(rng));
      } else if (kind === 2) {
        // 4oaK + kicker (including same-element flush overlap!)
        const r = rng.nextInt(1, 10);
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 4; i++) {
          cards.push(makeCard(r, rng.chance(0.4) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
        cards.push(makeCard((r % 10) + 1, el));
      } else {
        // Flush vs straight / full house overlap
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 5; i++) {
          cards.push(makeCard(rng.nextInt(1, 10), rng.chance(0.85) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
      }

      const opts = ruleSets[t % ruleSets.length]!;
      const base = evaluateHand(cards, opts);

      // Shuffle 3 times and assert handType, scoring count, and fusionType are 100% invariant
      for (let s = 0; s < 3; s++) {
        const perm = cards.slice();
        for (let i = perm.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [perm[i], perm[j]] = [perm[j]!, perm[i]!];
        }
        const res = evaluateHand(perm, opts);
        expect(res.handType).toBe(base.handType);
        expect(res.scoringCards.length).toBe(base.scoringCards.length);
        expect(res.fusionType).toBe(base.fusionType);
      }
    }
  });

  it('verifies selectOptimalCastIndices (bot) NEVER misses a five_of_a_kind, straight_flush, four_of_a_kind, or flush vs brute-force C(n,1..5)', () => {
    const rng = new SeededRng('oracle-bot-8card-20261207');
    const ruleSets: HandEvalOptions[] = [
      {},
      { flushMinCards: 4 },
      { straightMinCards: 4 },
      { straightMinCards: 4, flushMinCards: 4 },
      { straightMaxGap: 1 },
    ];

    let found5oaK = 0;
    let foundSF = 0;
    let found4oaK = 0;
    let foundFlush = 0;

    for (let t = 0; t < 400; t++) {
      const n = rng.nextInt(6, 8);
      const hand: Card[] = [];
      const bias = t % 4;
      if (bias === 0) {
        // Guaranteed 5oaK / 4oaK inside 6-8 card hands
        const rA = rng.nextInt(1, 10);
        const copies = t % 8 === 0 ? 5 : 4;
        for (let i = 0; i < copies; i++) hand.push(randomCard(rng, { ranks: [rA] }));
        for (let i = copies; i < n; i++) hand.push(randomCard(rng));
        for (let i = hand.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [hand[i], hand[j]] = [hand[j]!, hand[i]!];
        }
      } else if (bias === 1) {
        // Heavy single-element sequential pool (generates straight_flush & flush)
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const start = rng.nextInt(1, 5);
        for (let i = 0; i < n; i++) {
          const r = rng.chance(0.75) ? Math.min(10, start + (i % 6)) : rng.nextInt(1, 10);
          hand.push(makeCard(r, rng.chance(0.8) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
      } else if (bias === 2) {
        // Pure single element (flush / SF)
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < n; i++) hand.push(randomCard(rng, { elements: [el] }));
      } else {
        for (let i = 0; i < n; i++) hand.push(randomCard(rng));
      }

      const opts = ruleSets[t % ruleSets.length]!;
      const allSubs = enumerateAllSubsetsOfHand(hand, opts);
      let oracleBestTier = -1;
      for (const s of allSubs) {
        const tier = HAND_TIER[s.evalRes.handType];
        if (tier > oracleBestTier) oracleBestTier = tier;
      }
      const oracleBestType = HAND_TYPES_ASCENDING[oracleBestTier]!;
      if (oracleBestType === 'five_of_a_kind') found5oaK += 1;
      if (oracleBestType === 'straight_flush') foundSF += 1;
      if (oracleBestType === 'four_of_a_kind') found4oaK += 1;
      if (oracleBestType === 'flush') foundFlush += 1;

      const botIdx = selectOptimalCastIndices(hand, 8, 'high_card', true, opts);
      expect(botIdx).toBeDefined();
      const botEval = evaluateHand(botIdx!.map((i) => hand[i]!), opts);
      expect(
        HAND_TIER[botEval.handType],
        `bot downgraded hand#${t}: oracle=${oracleBestType}, bot=${botEval.handType}, opts=${JSON.stringify(opts)}`,
      ).toBe(oracleBestTier);
    }

    expect(found5oaK).toBeGreaterThan(20);
    expect(foundSF).toBeGreaterThan(20);
    expect(found4oaK).toBeGreaterThan(20);
    expect(foundFlush).toBeGreaterThan(20);
  });

  it('verifies UI Hand Recommendations (computeStarterReadyHandCue & computeBuildReadyHandCue) NEVER miss five_of_a_kind / straight_flush / four_of_a_kind / flush vs brute-force C(n,1..5)', () => {
    const rng = new SeededRng('oracle-ui-cue-20261207');

    // 1) Starter 0-wick cue across 200 high-tier hands
    let starter5 = 0;
    let starterSF = 0;
    let starter4 = 0;
    let starterFl = 0;
    for (let t = 0; t < 200; t++) {
      const hand: Card[] = [];
      const bias = t % 4;
      if (bias === 0) {
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 5; i++) hand.push(randomCard(rng, { ranks: [r] }));
        for (let i = 0; i < 3; i++) hand.push(randomCard(rng));
      } else if (bias === 1) {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const s = rng.nextInt(1, 6);
        for (let i = 0; i < 5; i++) hand.push(makeCard(s + i, el));
        for (let i = 0; i < 3; i++) hand.push(randomCard(rng));
      } else if (bias === 2) {
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 4; i++) hand.push(randomCard(rng, { ranks: [r] }));
        for (let i = 0; i < 4; i++) hand.push(randomCard(rng, { ranks: [((r) % 10) + 1, ((r + 1) % 10) + 1] }));
      } else {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 5; i++) hand.push(makeCard(rng.nextInt(1, 10), el));
        for (let i = 0; i < 3; i++) hand.push(randomCard(rng));
      }

      // Shuffle hand
      for (let i = hand.length - 1; i > 0; i--) {
        const j = rng.nextInt(0, i);
        [hand[i], hand[j]] = [hand[j]!, hand[i]!];
      }

      const subs = enumerateAllSubsetsOfHand(hand);
      let bestCleanDamage = -1;
      let bestTier = -1;
      for (const s of subs) {
        const tier = HAND_TIER[s.evalRes.handType];
        if (tier > bestTier) bestTier = tier;
        // Starter cue intentionally recommends clean hands without non-scoring companion kickers
        if (s.evalRes.nonScoringCards.length > 0) continue;
        const spellCoeff =
          s.evalRes.fusionType !== null
            ? FUSION_META[s.evalRes.fusionType].spellMultiplier
            : ELEMENT_META[s.evalRes.primaryElement].spellMultiplier;
        const sc = scoreHand(s.evalRes, {
          wicks: [],
          wickCatalog: WICKS_BY_ID,
          handLevels: {},
          handStatsTable: HAND_BASE_STATS,
          heldCards: hand.filter((_, idx) => !s.indices.includes(idx)),
          handSizeBeforeCast: hand.length,
          spellCoefficient: spellCoeff,
          rng: new SeededRng('pbt-oracle-score'),
        });
        const effDmg = sc.spellDamage * (1 + sc.extraCasts);
        if (effDmg > bestCleanDamage) bestCleanDamage = effDmg;
      }

      const cue = computeStarterReadyHandCue(hand, {
        walkerId: 'lantern_bearer',
        manualLevels: {},
      });
      expect(cue).not.toBeNull();
      const recCards = cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!);
      expect(recCards.every(Boolean)).toBe(true);
      const cueEval = evaluateHand(recCards);
      const cueCoeff =
        cueEval.fusionType !== null
          ? FUSION_META[cueEval.fusionType].spellMultiplier
          : ELEMENT_META[cueEval.primaryElement].spellMultiplier;
      const cueScore = scoreHand(cueEval, {
        wicks: [],
        wickCatalog: WICKS_BY_ID,
        handLevels: {},
        handStatsTable: HAND_BASE_STATS,
        heldCards: hand.filter((c) => !cue!.recommendedCardIds.includes(c.id)),
        handSizeBeforeCast: hand.length,
        spellCoefficient: cueCoeff,
        rng: new SeededRng('pbt-oracle-score'),
      });
      const cueEffDmg = cueScore.spellDamage * (1 + cueScore.extraCasts);

      const bestType = HAND_TYPES_ASCENDING[bestTier]!;
      if (bestType === 'five_of_a_kind') starter5 += 1;
      if (bestType === 'straight_flush') starterSF += 1;
      if (bestType === 'four_of_a_kind') starter4 += 1;
      if (bestType === 'flush') starterFl += 1;

      // Starter cue must match brute-force maximum effective spellDamage among clean C(n,1..5) subsets
      expect(
        cueEffDmg,
        `starter cue missed optimal clean hand#${t}: cue=${cueEval.handType}(dmg=${cueEffDmg}) vs oracle bestCleanDmg=${bestCleanDamage} (bestTier=${bestType})`,
      ).toBe(bestCleanDamage);
    }

    expect(starter5).toBeGreaterThan(25);
    expect(starterSF).toBeGreaterThan(25);
    expect(starter4).toBeGreaterThan(25);
    expect(starterFl).toBeGreaterThan(25);

    // 2) Build-targeted cue across 3 high-tier build setups (Frost 4-card flush, Thunder 4-card gap straight, Shadow 5oaK/4oaK)
    const buildCases: Array<{
      name: string;
      wicks: WickState[];
      manuals: Partial<Record<HandType, number>>;
      makeHand: () => Card[];
      expectedMinTypes: readonly HandType[];
    }> = [
      {
        name: 'frost_sf_and_flush_4card',
        wicks: [
          { id: 'wick_snow_bridge', stacks: 0 },
          { id: 'wick_winter_ink', stacks: 10 },
          { id: 'wick_step_lightning', stacks: 0 },
        ],
        manuals: { flush: 12 },
        makeHand: () => {
          const s = rng.nextInt(1, 7);
          return [
            makeCard(s, 'frost'),
            makeCard(s + 1, 'frost'),
            makeCard(s + 2, 'frost'),
            makeCard(s + 3, 'frost'),
            randomCard(rng, { elements: ['ember', 'shadow'] }),
            randomCard(rng, { elements: ['ember', 'thunder'] }),
            randomCard(rng),
          ];
        },
        expectedMinTypes: ['straight_flush', 'five_of_a_kind'],
      },
      {
        name: 'shadow_5oak_with_3oak_manual_inheritance',
        wicks: [
          { id: 'wick_ghost_needle', stacks: 0 },
          { id: 'wick_paper_mask', stacks: 0 },
          { id: 'wick_shadow_follow', stacks: 0 },
        ],
        manuals: { three_of_a_kind: 14 },
        makeHand: () => {
          const r = rng.nextInt(1, 10);
          return [
            makeCard(r, 'shadow'),
            makeCard(r, 'shadow'),
            makeCard(r, 'ember'),
            makeCard(r, 'frost'),
            makeCard(r, 'thunder'),
            makeCard((r % 10) + 1, 'shadow'),
            makeCard(((r + 1) % 10) + 1, 'shadow'),
          ];
        },
        expectedMinTypes: ['five_of_a_kind'],
      },
      {
        name: 'thunder_gap_sf',
        wicks: [
          { id: 'wick_sky_bridge', stacks: 0 },
          { id: 'wick_step_lightning', stacks: 0 },
          { id: 'wick_snow_bridge', stacks: 0 },
        ],
        manuals: { straight: 10 },
        makeHand: () => [
          makeCard(2, 'thunder'),
          makeCard(4, 'thunder'),
          makeCard(5, 'thunder'),
          makeCard(7, 'thunder'),
          makeCard(1, 'ember'),
          makeCard(10, 'shadow'),
        ],
        expectedMinTypes: ['straight_flush', 'five_of_a_kind'],
      },
    ];

    for (const bc of buildCases) {
      const evalOpts = collectHandEvalOptions(bc.wicks, WICKS_BY_ID);
      for (let i = 0; i < 30; i++) {
        const hand = bc.makeHand();
        // Shuffle hand
        for (let k = hand.length - 1; k > 0; k--) {
          const j = rng.nextInt(0, k);
          [hand[k], hand[j]] = [hand[j]!, hand[k]!];
        }
        const cue = computeBuildReadyHandCue(hand, bc.wicks, WICKS_BY_ID, SECTS, {
          manualLevels: bc.manuals,
        });
        expect(cue, `build cue returned null for ${bc.name}#${i}`).not.toBeNull();
        const recCards = cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!);
        expect(recCards.every(Boolean)).toBe(true);
        const cueEval = evaluateHand(recCards, evalOpts);
        expect(
          bc.expectedMinTypes,
          `${bc.name}#${i} missed high-tier hand: got ${cueEval.handType}`,
        ).toContain(cueEval.handType);
      }
    }
  });

  it('verifies 9-card scanStructuredHandCandidates NEVER misses 5oaK / straight_flush / high-tier hands vs exhaustive C(9,1..5)', () => {
    const rng = new SeededRng('oracle-9card-scan-20261207');
    // 9-card hand (hand.length > 8 => exercises scanStructuredHandCandidates O(N) path!)
    // Exhaustive C(9, 1..5) = 381 subsets brute-force oracle across 150 seeded 9-card hands
    // with high-tier generators & rule-changing wicks!
    const largeHandWickSets: Array<{ name: string; wicks: WickState[] }> = [
      { name: 'starter_0wick_9card', wicks: [] },
      { name: 'frost_4card_flush_9card', wicks: [{ id: 'wick_snow_bridge', stacks: 0 }, { id: 'wick_winter_ink', stacks: 0 }] },
      { name: 'thunder_4card_gap_9card', wicks: [{ id: 'wick_step_lightning', stacks: 0 }, { id: 'wick_sky_bridge', stacks: 0 }] },
      { name: 'combo_sf_4card_gap_9card', wicks: [{ id: 'wick_snow_bridge', stacks: 0 }, { id: 'wick_step_lightning', stacks: 0 }, { id: 'wick_sky_bridge', stacks: 0 }] },
      { name: 'shadow_5oak_9card', wicks: [{ id: 'wick_ghost_needle', stacks: 0 }, { id: 'wick_paper_mask', stacks: 0 }] },
    ];
    let missesOn9Card: string[] = [];
    for (let t = 0; t < 150; t++) {
      const ws = largeHandWickSets[t % largeHandWickSets.length]!;
      const evalOpts = collectHandEvalOptions(ws.wicks, WICKS_BY_ID);
      const hand: Card[] = [];
      const gen = t % 5;
      if (gen === 0) {
        // 5oaK hidden inside 9 cards
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 5; i++) hand.push(randomCard(rng, { ranks: [r] }));
        for (let i = 5; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 1) {
        // Straight flush (possibly gapped) hidden inside 9 cards
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const start = rng.nextInt(1, 5);
        for (let i = 0; i < 4; i++) hand.push(makeCard(Math.min(10, start + i + (i >= 2 && evalOpts.straightMaxGap ? 1 : 0)), el));
        hand.push(makeCard(Math.min(10, start + 4), el));
        for (let i = 5; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 2) {
        // 4oaK hidden inside 9 cards
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 4; i++) hand.push(randomCard(rng, { ranks: [r] }));
        for (let i = 4; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 3) {
        // Flush hidden inside 9 cards
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 5; i++) hand.push(makeCard(rng.nextInt(1, 10), el));
        for (let i = 5; i < 9; i++) hand.push(randomCard(rng));
      } else {
        for (let i = 0; i < 9; i++) hand.push(randomCard(rng));
      }
      // Shuffle 9-card hand
      for (let i = hand.length - 1; i > 0; i--) {
        const j = rng.nextInt(0, i);
        [hand[i], hand[j]] = [hand[j]!, hand[i]!];
      }

      if (ws.wicks.length === 0) {
        const subs = enumerateAllSubsetsOfHand(hand, evalOpts);
        let bestCleanDmg = -1;
        let bestType: HandType = 'high_card';
        for (const s of subs) {
          if (s.evalRes.nonScoringCards.length > 0 || s.evalRes.handType === 'high_card') continue;
          const spellCoeff =
            s.evalRes.fusionType !== null
              ? FUSION_META[s.evalRes.fusionType].spellMultiplier
              : ELEMENT_META[s.evalRes.primaryElement].spellMultiplier;
          const sc = scoreHand(s.evalRes, {
            wicks: [],
            wickCatalog: WICKS_BY_ID,
            handLevels: {},
            handStatsTable: HAND_BASE_STATS,
            heldCards: hand.filter((_, idx) => !s.indices.includes(idx)),
            handSizeBeforeCast: hand.length,
            spellCoefficient: spellCoeff,
            rng: new SeededRng('pbt-9card'),
          });
          const dmg = sc.spellDamage * (1 + sc.extraCasts);
          if (dmg > bestCleanDmg) {
            bestCleanDmg = dmg;
            bestType = s.evalRes.handType;
          }
        }
        const cue = computeStarterReadyHandCue(hand, { walkerId: 'lantern_bearer', manualLevels: {} });
        if (bestCleanDmg > 0) {
          if (!cue) {
            missesOn9Card.push(`9card#${t} (${ws.name}) returned null vs ${bestType}(${bestCleanDmg})`);
          } else {
            const cueEval = evaluateHand(cue.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!), evalOpts);
            const cueCoeff =
              cueEval.fusionType !== null
                ? FUSION_META[cueEval.fusionType].spellMultiplier
                : ELEMENT_META[cueEval.primaryElement].spellMultiplier;
            const cueSc = scoreHand(cueEval, {
              wicks: [],
              wickCatalog: WICKS_BY_ID,
              handLevels: {},
              handStatsTable: HAND_BASE_STATS,
              heldCards: hand.filter((c) => !cue.recommendedCardIds.includes(c.id)),
              handSizeBeforeCast: hand.length,
              spellCoefficient: cueCoeff,
              rng: new SeededRng('pbt-9card'),
            });
            const cueDmg = cueSc.spellDamage * (1 + cueSc.extraCasts);
            if (HAND_TIER[cueEval.handType] < HAND_TIER[bestType] && cueDmg < bestCleanDmg) {
              missesOn9Card.push(
                `9card#${t} (${ws.name}): got ${cueEval.handType}(${cueDmg}) vs oracle ${bestType}(${bestCleanDmg})`,
              );
            }
          }
        }
      } else {
        // Verify 9-card build-ready cue never returns null when a matching high-tier hand exists
        const cue = computeBuildReadyHandCue(hand, ws.wicks, WICKS_BY_ID, SECTS, { manualLevels: {} });
        const subs = enumerateAllSubsetsOfHand(hand, evalOpts);
        const has5 = subs.some((s) => s.evalRes.handType === 'five_of_a_kind');
        const hasSF = subs.some((s) => s.evalRes.handType === 'straight_flush');
        if (has5 && ws.name === 'shadow_5oak_9card' && (!cue || cue.handType !== 'five_of_a_kind')) {
          missesOn9Card.push(`9card#${t} (${ws.name}): missed 5oaK, got ${cue?.handType ?? 'null'}`);
        }
        if (hasSF && (ws.name.includes('frost') || ws.name.includes('combo')) && (!cue || (cue.handType !== 'straight_flush' && cue.handType !== 'five_of_a_kind'))) {
          missesOn9Card.push(`9card#${t} (${ws.name}): missed SF, got ${cue?.handType ?? 'null'}`);
        }
      }
    }
    expect(missesOn9Card, `9-card scanStructuredHandCandidates misses:\n${missesOn9Card.join('\n')}`).toEqual([]);
  });

  it('verifies CombatSim.previewCast matches scoreHand + superset manual inheritance on high-tier casts', () => {
    const sim = new CombatSim({ seed: 'oracle-combatsim-preview', night: 10 });
    const baseShop = sim.getShopPlayerSnapshot();
    const deck: Card[] = [
      makeCard(7, 'shadow', 'cinnabar'),
      makeCard(7, 'shadow'),
      makeCard(7, 'frost'),
      makeCard(7, 'ember'),
      makeCard(7, 'thunder'),
      makeCard(2, 'frost'),
      makeCard(3, 'frost'),
      makeCard(4, 'frost'),
      makeCard(5, 'frost'),
      makeCard(6, 'frost'),
    ];
    sim.applyShopSnapshot({
      ...baseShop,
      deck,
      wicks: [
        { id: 'wick_ghost_needle', stacks: 0 },
        { id: 'wick_paper_mask', stacks: 0 },
      ],
      manualLevels: {
        ...baseShop.manualLevels,
        three_of_a_kind: 12,
        flush: 10,
        five_of_a_kind: 1,
        straight_flush: 1,
      },
    });
    sim.step({ moveX: 0, moveY: 0, dash: false });
    const hand = sim.getSnapshot().cards.hand;
    const allSubs = enumerateAllSubsetsOfHand(hand);
    for (const sub of allSubs.slice(0, 60)) {
      const preview = sim.previewCast(sub.indices);
      expect(preview).not.toBeNull();
      expect(preview!.handType).toBe(sub.evalRes.handType);
      expect(preview!.fusionType).toBe(sub.evalRes.fusionType);
      expect(preview!.primaryElement).toBe(sub.evalRes.primaryElement);
    }

    // Also test CombatSim.previewCast fallback path (custom CardEnginePort without preview())
    // verifying it respects BOTH wick ruleModifiers (4-card flush/straight) AND superset manual inheritance!
    const fallbackHand: Card[] = [
      makeCard(2, 'frost'),
      makeCard(3, 'frost'),
      makeCard(4, 'frost'),
      makeCard(5, 'frost'),
      makeCard(7, 'shadow'),
      makeCard(7, 'ember'),
      makeCard(7, 'frost'),
      makeCard(7, 'thunder'),
      makeCard(7, 'shadow'),
    ];
    const mockEngine = {
      getHand: () => fallbackHand,
      getDeckSize: () => 20,
      getDiscardSize: () => 0,
      getDrawTimer: () => 1,
      getDrawInterval: () => 2,
      getCastCooldownRemaining: () => 0,
      getBurnedThisNight: () => 0,
      getHandLimit: () => 9,
      step: () => [],
      cast: () => null,
      resetForNight: () => {},
      getStateHash: () => 0,
    };
    const fallbackSim = new CombatSim({
      seed: 'oracle-combatsim-fallback',
      night: 10,
      cardEngine: mockEngine as unknown as ConstructorParameters<typeof CombatSim>[0]['cardEngine'],
    });
    const fbShop = fallbackSim.getShopPlayerSnapshot();
    fallbackSim.applyShopSnapshot({
      ...fbShop,
      wicks: [
        { id: 'wick_snow_bridge', stacks: 0 },
        { id: 'wick_step_lightning', stacks: 0 },
      ],
      manualLevels: {
        ...fbShop.manualLevels,
        three_of_a_kind: 12,
        flush: 10,
        five_of_a_kind: 1,
        straight_flush: 1,
      },
    });
    // 4-card Frost straight flush (indices 0..3) must recognize straight_flush AND inherit Lv.10 from flush!
    const sfPreview = fallbackSim.previewCast([0, 1, 2, 3]);
    expect(sfPreview).not.toBeNull();
    expect(sfPreview!.handType).toBe('straight_flush');
    const sfStats = HAND_BASE_STATS.straight_flush;
    expect(sfPreview!.baseChips).toBe(sfStats.baseChips + (10 - 1) * sfStats.chipsPerLevel);
    expect(sfPreview!.baseMult).toBe(sfStats.baseMult + (10 - 1) * sfStats.multPerLevel);

    // 5oaK (indices 4..8) must inherit Lv.12 from three_of_a_kind!
    const fivePreview = fallbackSim.previewCast([4, 5, 6, 7, 8]);
    expect(fivePreview).not.toBeNull();
    expect(fivePreview!.handType).toBe('five_of_a_kind');
    const fiveStats = HAND_BASE_STATS.five_of_a_kind;
    expect(fivePreview!.baseChips).toBe(fiveStats.baseChips + (12 - 1) * fiveStats.chipsPerLevel);
    expect(fivePreview!.baseMult).toBe(fiveStats.baseMult + (12 - 1) * fiveStats.multPerLevel);
  });
});
