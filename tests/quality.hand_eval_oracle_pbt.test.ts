import { describe, expect, it } from 'vitest';
import { SeededRng } from '../src/sim/core';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  type Card,
  type CardEnginePort,
  type ElementType,
  type FusionType,
  type HandType,
  type Rng,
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

const PREVIEW_NO_SHATTER_RNG: Rng = {
  next: () => 0.999999,
  nextInt: (min: number) => Math.ceil(min),
  nextFloat: (min: number) => min,
  chance: () => false,
  pick: <T>(items: readonly T[]): T => items[0]!,
  shuffle: <T>(items: T[]): T[] => items,
  getState: () => 0,
  setState: () => {},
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
  readonly nonScoringIndices: readonly number[];
  readonly primaryElement: ElementType;
  readonly fusionType: FusionType | null;
  readonly isPairFusion: boolean;
  readonly elementCounts: Readonly<Record<ElementType, number>>;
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

  const pickBestSubset = (
    pred: (sub: readonly number[]) => boolean,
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
  const scoringSet = new Set(scoringIndices);
  const nonScoringIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!scoringSet.has(i)) nonScoringIndices.push(i);
  }
  const scoringCards = scoringIndices.map((i) => playedCards[i]!);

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
  let isPairFusion = false;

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
    isPairFusion = true;
  } else {
    const maxCnt = Math.max(...ELEMENTS.map((e) => counts[e]));
    const tops = ELEMENTS.filter((e) => counts[e] === maxCnt);
    primaryElement = pickPrimary(tops);
  }

  return {
    handType,
    baseScoringIndices: baseScoring,
    scoringIndices,
    nonScoringIndices,
    primaryElement,
    fusionType,
    isPairFusion,
    elementCounts: counts,
  };
}

function createCardFactory(prefix: string) {
  let seq = 1;
  const makeCard = (
    rank: number,
    element: ElementType,
    seal: WaxSealType = 'none',
  ): Card => ({ id: `${prefix}_${seq++}`, rank, element, seal });

  const randomCard = (
    rng: SeededRng,
    opts?: { elements?: readonly ElementType[]; ranks?: readonly number[] },
  ): Card => {
    const els = opts?.elements ?? ELEMENTS;
    const ranks = opts?.ranks ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const el = els[rng.nextInt(0, els.length - 1)]!;
    const rank = ranks[rng.nextInt(0, ranks.length - 1)]!;
    const seal = rng.chance(0.25) ? SEALS[rng.nextInt(1, SEALS.length - 1)]! : 'none';
    return makeCard(rank, el, seal);
  };

  return { makeCard, randomCard };
}

function makeWick(id: string, stacks = 0): WickState {
  const def = WICKS_BY_ID[id];
  if (!def) throw new Error(`Unknown wick id in PBT fixture: ${id}`);
  return { id, sect: def.sect, stacks };
}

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

/**
 * Returns true if the cast contains a shorter-than-cast straight (e.g. 4-card straight inside 5 cards)
 * where a rank appears with multiple distinct elements — in that specific shape, `findBestStraightIndices`
 * intentionally chooses the leftmost occurrence per rank, so permuting cards can legitimately change which
 * element joins the scoring straight (and therefore `fusionType`).
 */
function hasOrderSensitiveDuplicateRankStraight(
  cards: readonly Card[],
  ev: ReturnType<typeof evaluateHand>,
  opts: HandEvalOptions,
): boolean {
  if (opts.allCardsScore === true) return false;
  if (ev.handType !== 'straight' || ev.scoringCards.length >= cards.length) return false;
  const elByRank = new Map<number, Set<ElementType>>();
  for (const c of cards) {
    const s = elByRank.get(c.rank) ?? new Set<ElementType>();
    s.add(c.element);
    elByRank.set(c.rank, s);
  }
  for (const set of elByRank.values()) {
    if (set.size > 1) return true;
  }
  return false;
}

const HAND_TIER: Readonly<Record<HandType, number>> = Object.fromEntries(
  HAND_TYPES_ASCENDING.map((h, i) => [h, i]),
) as Record<HandType, number>;

describe('Property-Based Brute-Force Oracle for Hand Evaluation & High-Tier Detection', () => {
  it('matches independent brute-force oracle across 10,000 random 1-5 card hands & all 32 HandEvalOptions combinations', () => {
    const rng = new SeededRng('oracle-pbt-10k-20261207');
    const { makeCard, randomCard } = createCardFactory('t1');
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
      const mode = t % 5;
      const cards: Card[] = [];
      if (mode === 0) {
        for (let i = 0; i < len; i++) cards.push(randomCard(rng));
      } else if (mode === 1) {
        const r1 = rng.nextInt(1, 10);
        const r2 = rng.nextInt(1, 10);
        for (let i = 0; i < len; i++) cards.push(randomCard(rng, { ranks: [r1, r2] }));
      } else if (mode === 2) {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const el2 = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < len; i++) {
          cards.push(randomCard(rng, { elements: i < len - 1 ? [el] : [el, el2] }));
        }
      } else if (mode === 3) {
        const base = rng.nextInt(1, 6);
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < len; i++) {
          const r = Math.min(10, base + i + (rng.chance(0.2) ? 1 : 0));
          const cardEl = rng.chance(0.8) ? el : ELEMENTS[rng.nextInt(0, 3)]!;
          cards.push(makeCard(r, cardEl));
        }
        for (let i = cards.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [cards[i], cards[j]] = [cards[j]!, cards[i]!];
        }
      } else {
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

      expect(
        actual.handType,
        `seed-case#${t} opts=${JSON.stringify(opts)} cards=${JSON.stringify(cards.map((c) => `${c.element[0]}${c.rank}`))}`,
      ).toBe(expected.handType);
      expect(actual.scoringCards.map((c) => c.id), `scoring mismatch case#${t}`).toEqual(
        expected.scoringIndices.map((i) => cards[i]!.id),
      );
      expect(actual.nonScoringCards.map((c) => c.id), `nonScoring mismatch case#${t}`).toEqual(
        expected.nonScoringIndices.map((i) => cards[i]!.id),
      );
      expect(actual.primaryElement, `primaryElement mismatch case#${t}`).toBe(expected.primaryElement);
      expect(actual.fusionType, `fusionType mismatch case#${t}`).toBe(expected.fusionType);
      const actualIsPairFusion =
        actual.spell.mode === 'fusion' ? actual.spell.isPairFusion === true : false;
      expect(actualIsPairFusion, `isPairFusion mismatch case#${t}`).toBe(expected.isPairFusion);
      expect(actual.elementCounts, `elementCounts mismatch case#${t}`).toEqual(expected.elementCounts);
    }

    expect(checks).toBe(10_000);
    for (const ht of HAND_TYPES_ASCENDING) {
      expect(seenTypes.has(ht), `missing coverage for ${ht}`).toBe(true);
    }
  });

  it('enforces permutation invariance and explicit high-tier dominance across 1,000 targeted high-tier hands', () => {
    const rng = new SeededRng('oracle-perm-invariance-20261207');
    const { makeCard, randomCard } = createCardFactory('t2');
    const ruleSets: HandEvalOptions[] = [
      {},
      { flushMinCards: 4 },
      { straightMinCards: 4 },
      { straightMinCards: 4, flushMinCards: 4 },
      { straightMaxGap: 1 },
      { straightMinCards: 4, flushMinCards: 4, straightMaxGap: 1 },
      { allCardsScore: true, allowPairFusion: true },
    ];

    // Explicit high-tier dominance assertions across overlapping multi-pattern casts
    const fiveSameEl = [1, 2, 3, 4, 5].map(() => makeCard(7, 'frost'));
    expect(evaluateHand(fiveSameEl, { flushMinCards: 4 }).handType).toBe('five_of_a_kind');

    const fourSameElPlusKicker = [
      makeCard(6, 'frost'),
      makeCard(6, 'frost'),
      makeCard(6, 'frost'),
      makeCard(6, 'frost'),
      makeCard(2, 'frost'),
    ];
    expect(evaluateHand(fourSameElPlusKicker, { flushMinCards: 4 }).handType).toBe('four_of_a_kind');

    const sfAndFlushAndStraight = [
      makeCard(2, 'thunder'),
      makeCard(3, 'thunder'),
      makeCard(4, 'thunder'),
      makeCard(5, 'thunder'),
      makeCard(9, 'ember'),
    ];
    expect(
      evaluateHand(sfAndFlushAndStraight, { flushMinCards: 4, straightMinCards: 4 }).handType,
    ).toBe('straight_flush');

    const fullHouseSameEl = [
      makeCard(5, 'shadow'),
      makeCard(5, 'shadow'),
      makeCard(5, 'shadow'),
      makeCard(9, 'shadow'),
      makeCard(9, 'shadow'),
    ];
    expect(evaluateHand(fullHouseSameEl, { flushMinCards: 4 }).handType).toBe('full_house');

    for (let t = 0; t < 1_000; t++) {
      const cards: Card[] = [];
      const kind = t % 4;
      if (kind === 0) {
        const r = rng.nextInt(1, 10);
        for (let i = 0; i < 5; i++) cards.push(randomCard(rng, { ranks: [r] }));
      } else if (kind === 1) {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const start = rng.nextInt(1, 6);
        for (let i = 0; i < 4; i++) cards.push(makeCard(start + i, el));
        cards.push(rng.chance(0.5) ? makeCard(start + 4, el) : randomCard(rng));
      } else if (kind === 2) {
        const r = rng.nextInt(1, 10);
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 4; i++) {
          cards.push(makeCard(r, rng.chance(0.4) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
        cards.push(makeCard((r % 10) + 1, el));
      } else {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 5; i++) {
          cards.push(makeCard(rng.nextInt(1, 10), rng.chance(0.85) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
      }

      const opts = ruleSets[t % ruleSets.length]!;
      const base = evaluateHand(cards, opts);
      const fusionOrderSensitive = hasOrderSensitiveDuplicateRankStraight(cards, base, opts);

      for (let s = 0; s < 3; s++) {
        const perm = cards.slice();
        for (let i = perm.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [perm[i], perm[j]] = [perm[j]!, perm[i]!];
        }
        const res = evaluateHand(perm, opts);
        expect(res.handType).toBe(base.handType);
        expect(res.scoringCards.length).toBe(base.scoringCards.length);
        if (!fusionOrderSensitive) {
          expect(res.fusionType).toBe(base.fusionType);
        }
      }
    }
  });

  it('verifies selectOptimalCastIndices (bot) NEVER misses a five_of_a_kind, straight_flush, four_of_a_kind, or flush across 6-9 card hands vs brute-force C(n,1..5)', () => {
    const rng = new SeededRng('oracle-bot-9card-20261207');
    const { makeCard, randomCard } = createCardFactory('t3');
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
      const n = rng.nextInt(6, 9);
      const hand: Card[] = [];
      const bias = t % 4;
      if (bias === 0) {
        const rA = rng.nextInt(1, 10);
        const copies = t % 8 === 0 ? 5 : 4;
        for (let i = 0; i < copies; i++) hand.push(randomCard(rng, { ranks: [rA] }));
        for (let i = copies; i < n; i++) hand.push(randomCard(rng));
        for (let i = hand.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [hand[i], hand[j]] = [hand[j]!, hand[i]!];
        }
      } else if (bias === 1) {
        const el = ELEMENTS[rng.nextInt(0, 3)]!;
        const start = rng.nextInt(1, 5);
        for (let i = 0; i < n; i++) {
          const r = rng.chance(0.75) ? Math.min(10, start + (i % 6)) : rng.nextInt(1, 10);
          hand.push(makeCard(r, rng.chance(0.8) ? el : ELEMENTS[rng.nextInt(0, 3)]!));
        }
      } else if (bias === 2) {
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

      const botIdx = selectOptimalCastIndices(hand, n, 'high_card', true, opts);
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

  it('verifies UI Hand Recommendations (n <= 8 exact DFS) NEVER miss optimal high-tier hands vs brute-force C(n,1..5)', () => {
    const rng = new SeededRng('oracle-ui-cue-20261207');
    const { makeCard, randomCard } = createCardFactory('t4');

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
          rng: PREVIEW_NO_SHATTER_RNG,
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
        rng: PREVIEW_NO_SHATTER_RNG,
      });
      const cueEffDmg = cueScore.spellDamage * (1 + cueScore.extraCasts);

      const bestType = HAND_TYPES_ASCENDING[bestTier]!;
      if (bestType === 'five_of_a_kind') starter5 += 1;
      if (bestType === 'straight_flush') starterSF += 1;
      if (bestType === 'four_of_a_kind') starter4 += 1;
      if (bestType === 'flush') starterFl += 1;

      expect(
        cueEffDmg,
        `starter cue missed optimal clean hand#${t}: cue=${cueEval.handType}(dmg=${cueEffDmg}) vs oracle bestCleanDmg=${bestCleanDamage} (bestTier=${bestType})`,
      ).toBe(bestCleanDamage);
    }

    expect(starter5).toBeGreaterThan(25);
    expect(starterSF).toBeGreaterThan(25);
    expect(starter4).toBeGreaterThan(25);
    expect(starterFl).toBeGreaterThan(25);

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
          makeWick('wick_snow_bridge'),
          makeWick('wick_winter_ink', 10),
          makeWick('wick_step_lightning'),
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
          makeWick('wick_ghost_needle'),
          makeWick('wick_paper_mask'),
          makeWick('wick_shadow_follow'),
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
          makeWick('wick_sky_bridge'),
          makeWick('wick_step_lightning'),
          makeWick('wick_snow_bridge'),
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

  it('verifies 300 seeded 9-card exact-DFS hands + 10-card fixed-heuristic repros NEVER miss optimal damage vs exhaustive C(n,1..5)', () => {
    const rng = new SeededRng('oracle-9card-300-guardrail-20261207');
    const { makeCard, randomCard } = createCardFactory('t5');

    const largeHandWickSets: Array<{ name: string; wicks: WickState[]; manuals: Partial<Record<HandType, number>> }> = [
      { name: 'starter_0wick_9card', wicks: [], manuals: {} },
      {
        name: 'frost_4card_flush_9card',
        wicks: [
          makeWick('wick_snow_bridge'),
          makeWick('wick_winter_ink'),
          makeWick('wick_ice_crack'),
          makeWick('wick_frozen_sleeve'),
          makeWick('wick_celadon_glaze'),
        ],
        manuals: { flush: 12 },
      },
      {
        name: 'thunder_4card_gap_9card',
        wicks: [makeWick('wick_step_lightning'), makeWick('wick_sky_bridge')],
        manuals: { straight: 10 },
      },
      {
        name: 'combo_sf_4card_gap_9card',
        wicks: [makeWick('wick_snow_bridge'), makeWick('wick_step_lightning'), makeWick('wick_sky_bridge')],
        manuals: { flush: 8, straight: 8 },
      },
      {
        name: 'shadow_5oak_9card',
        wicks: [makeWick('wick_ghost_needle'), makeWick('wick_paper_mask')],
        manuals: { three_of_a_kind: 12 },
      },
    ];

    let checkedStarter = 0;
    let checked5oaK = 0;
    let checkedSF = 0;
    let checkedFrostFlush = 0;
    let checkedThunderStraight = 0;
    const missesOn9Card: string[] = [];

    for (let t = 0; t < 300; t++) {
      const ws = largeHandWickSets[t % largeHandWickSets.length]!;
      // Un-aliased 5x5 full Cartesian sweep: 12 hands per (archetype, generator) cell = 300 total
      const gen = Math.floor(t / largeHandWickSets.length) % 5;
      const evalOpts = collectHandEvalOptions(ws.wicks, WICKS_BY_ID);
      const hand: Card[] = [];

      if (gen === 0) {
        // 5-6 copies of same rank hidden inside 9 cards (tests 2+2+1 fusion 5oaK & seal choices)
        const r = rng.nextInt(1, 10);
        const copies = t % 2 === 0 ? 6 : 5;
        for (let i = 0; i < copies; i++) hand.push(randomCard(rng, { ranks: [r] }));
        for (let i = copies; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 1) {
        // Distinct 5-card straight flush (gapped when straightMaxGap >= 1)
        const el = ws.name.includes('frost') || ws.name.includes('combo')
          ? 'frost'
          : ws.name.includes('thunder')
            ? 'thunder'
            : ELEMENTS[rng.nextInt(0, 3)]!;
        const start = evalOpts.straightMaxGap ? rng.nextInt(1, 5) : rng.nextInt(1, 6);
        const sfRanks = evalOpts.straightMaxGap
          ? [start, start + 1, start + 3, start + 4, start + 5]
          : [start, start + 1, start + 2, start + 3, start + 4];
        for (const r of sfRanks) hand.push(makeCard(r, el));
        for (let i = 5; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 2) {
        // 4oaK + same-element flush overlap inside 9 cards (stresses flush vs 4oaK downgrade!)
        const r = rng.nextInt(1, 10);
        const el = ws.name.includes('frost') ? 'frost' : ELEMENTS[rng.nextInt(0, 3)]!;
        for (let i = 0; i < 4; i++) {
          hand.push(makeCard(r, rng.chance(0.75) ? el : ELEMENTS[rng.nextInt(0, 3)]!, rng.chance(0.3) ? 'cinnabar' : 'none'));
        }
        hand.push(makeCard((r % 10) + 1, el));
        hand.push(makeCard(((r + 2) % 10) + 1, el));
        for (let i = 6; i < 9; i++) hand.push(randomCard(rng));
      } else if (gen === 3) {
        // Distinct-rank Flush hidden inside 9 cards
        const el = ws.name.includes('frost')
          ? 'frost'
          : ws.name.includes('thunder')
            ? 'thunder'
            : ELEMENTS[rng.nextInt(0, 3)]!;
        const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = rng.nextInt(0, i);
          [pool[i], pool[j]] = [pool[j]!, pool[i]!];
        }
        for (let i = 0; i < 5; i++) hand.push(makeCard(pool[i]!, el));
        for (let i = 5; i < 9; i++) hand.push(randomCard(rng));
      } else {
        for (let i = 0; i < 9; i++) hand.push(randomCard(rng));
      }

      for (let i = hand.length - 1; i > 0; i--) {
        const j = rng.nextInt(0, i);
        [hand[i], hand[j]] = [hand[j]!, hand[i]!];
      }

      const subs = enumerateAllSubsetsOfHand(hand, evalOpts);
      const calcEffectiveDamage = (
        ev: ReturnType<typeof evaluateHand>,
        playedIds: ReadonlySet<string>,
      ): number => {
        const spellCoeff =
          ev.fusionType !== null
            ? FUSION_META[ev.fusionType].spellMultiplier
            : ELEMENT_META[ev.primaryElement].spellMultiplier;
        const sc = scoreHand(ev, {
          wicks: ws.wicks,
          wickCatalog: WICKS_BY_ID,
          sectCatalog: SECTS,
          handLevels: ws.manuals,
          handStatsTable: HAND_BASE_STATS,
          heldCards: hand.filter((c) => !playedIds.has(c.id)),
          handSizeBeforeCast: hand.length,
          spellCoefficient: spellCoeff,
          rng: PREVIEW_NO_SHATTER_RNG,
        });
        return sc.spellDamage * (1 + sc.extraCasts);
      };

      if (ws.wicks.length === 0) {
        checkedStarter += 1;
        let bestCleanDmg = -1;
        let bestType: HandType = 'high_card';
        for (const s of subs) {
          if (s.evalRes.nonScoringCards.length > 0 || s.evalRes.handType === 'high_card') continue;
          const playedIds = new Set(s.indices.map((i) => hand[i]!.id));
          const dmg = calcEffectiveDamage(s.evalRes, playedIds);
          if (dmg > bestCleanDmg) {
            bestCleanDmg = dmg;
            bestType = s.evalRes.handType;
          }
        }
        const cue = computeStarterReadyHandCue(hand, { walkerId: 'lantern_bearer', manualLevels: ws.manuals });
        if (bestCleanDmg > 0) {
          if (!cue) {
            missesOn9Card.push(`9card#${t} (${ws.name}, gen=${gen}) returned null vs ${bestType}(${bestCleanDmg})`);
          } else {
            const cueEval = evaluateHand(
              cue.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!),
              evalOpts,
            );
            const cueDmg = calcEffectiveDamage(cueEval, new Set(cue.recommendedCardIds));
            if (cueDmg < bestCleanDmg) {
              missesOn9Card.push(
                `9card#${t} (${ws.name}, gen=${gen}): got ${cueEval.handType}(${cueDmg}) vs oracle ${bestType}(${bestCleanDmg})`,
              );
            }
          }
        }
      } else {
        const cue = computeBuildReadyHandCue(hand, ws.wicks, WICKS_BY_ID, SECTS, { manualLevels: ws.manuals });
        const cueDmg = cue
          ? calcEffectiveDamage(
              evaluateHand(
                cue.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!),
                evalOpts,
              ),
              new Set(cue.recommendedCardIds),
            )
          : -1;

        let best5oaKDmg = -1;
        let bestFrostSFDmg = -1;
        let bestFrostFlushDmg = -1;
        let bestThunderStraightDmg = -1;
        for (const s of subs) {
          if (s.evalRes.nonScoringCards.length > 0) continue;
          const playedIds = new Set(s.indices.map((i) => hand[i]!.id));
          if (s.evalRes.handType === 'five_of_a_kind') {
            const d = calcEffectiveDamage(s.evalRes, playedIds);
            if (d > best5oaKDmg) best5oaKDmg = d;
          }
          if (s.evalRes.handType === 'straight_flush' && s.evalRes.primaryElement === 'frost') {
            const d = calcEffectiveDamage(s.evalRes, playedIds);
            if (d > bestFrostSFDmg) bestFrostSFDmg = d;
          }
          if (s.evalRes.handType === 'flush' && s.evalRes.primaryElement === 'frost') {
            const d = calcEffectiveDamage(s.evalRes, playedIds);
            if (d > bestFrostFlushDmg) bestFrostFlushDmg = d;
          }
          if (
            (s.evalRes.handType === 'straight' || s.evalRes.handType === 'straight_flush') &&
            s.evalRes.scoringCards.some((c) => c.element === 'thunder')
          ) {
            const d = calcEffectiveDamage(s.evalRes, playedIds);
            if (d > bestThunderStraightDmg) bestThunderStraightDmg = d;
          }
        }

        if (best5oaKDmg > 0 && ws.name === 'shadow_5oak_9card') {
          checked5oaK += 1;
          if (!cue || cueDmg < best5oaKDmg) {
            missesOn9Card.push(
              `9card#${t} (${ws.name}, gen=${gen}): missed 5oaK dmg=${best5oaKDmg}, got ${cue?.handType ?? 'null'}(${cueDmg})`,
            );
          }
        }
        if (bestFrostSFDmg > 0 && (ws.name.includes('frost') || ws.name.includes('combo'))) {
          checkedSF += 1;
          if (!cue || cueDmg < bestFrostSFDmg) {
            missesOn9Card.push(
              `9card#${t} (${ws.name}, gen=${gen}): missed Frost SF dmg=${bestFrostSFDmg}, got ${cue?.handType ?? 'null'}(${cueDmg})`,
            );
          }
        }
        if (bestFrostFlushDmg > 0 && ws.name === 'frost_4card_flush_9card') {
          checkedFrostFlush += 1;
          if (!cue || cueDmg < bestFrostFlushDmg) {
            missesOn9Card.push(
              `9card#${t} (${ws.name}, gen=${gen}): missed Frost Flush dmg=${bestFrostFlushDmg}, got ${cue?.handType ?? 'null'}(${cueDmg})`,
            );
          }
        }
        if (bestThunderStraightDmg > 0 && ws.name === 'thunder_4card_gap_9card') {
          checkedThunderStraight += 1;
          if (!cue || cueDmg < bestThunderStraightDmg) {
            missesOn9Card.push(
              `9card#${t} (${ws.name}, gen=${gen}): missed Thunder straight/SF dmg=${bestThunderStraightDmg}, got ${cue?.handType ?? 'null'}(${cueDmg})`,
            );
          }
        }
      }
    }

    expect(checkedStarter).toBe(60);
    expect(checked5oaK).toBeGreaterThanOrEqual(12);
    expect(checkedSF).toBeGreaterThanOrEqual(20);
    expect(checkedFrostFlush).toBeGreaterThanOrEqual(20);
    expect(checkedThunderStraight).toBeGreaterThanOrEqual(20);
    expect(missesOn9Card, `300-hand 9-card exact-DFS guardrail misses:\n${missesOn9Card.join('\n')}`).toEqual([]);

    // Explicit regression locks for the 3 minimal repro hands at BOTH n=9 (exact DFS) and n=10 (fixed heuristic)!
    const parseHand = (tokens: readonly string[]): Card[] =>
      tokens.map((tok) => {
        const [cardPart, sealPart] = tok.split(':');
        const elMap: Record<string, ElementType> = { e: 'ember', f: 'frost', t: 'thunder', s: 'shadow' };
        return makeCard(Number(cardPart!.slice(1)), elMap[cardPart![0]!]!, (sealPart as WaxSealType) ?? 'none');
      });

    // Repro A (caseIdx 60): 6 Frost cards with 4x f6 — must find Frost Flush (never null!) at both n=9 and n=10
    const frost5Wicks = largeHandWickSets[1]!.wicks;
    for (const tokens of [
      ['f1:none', 'f6:ink_seal', 't1:none', 't10:none', 'f6:none', 'f6:cinnabar', 'f3:none', 'f6:none', 't6:gold_wax'],
      ['f1:none', 'f6:ink_seal', 't1:none', 't10:none', 'f6:none', 'f6:cinnabar', 'f3:none', 'f6:none', 't6:gold_wax', 'e2:none'],
    ]) {
      const hand = parseHand(tokens);
      const cue = computeBuildReadyHandCue(hand, frost5Wicks, WICKS_BY_ID, SECTS, { manualLevels: { flush: 12 } });
      expect(cue, `repro A (n=${hand.length}) must not return null`).not.toBeNull();
      expect(cue!.handType).toBe('flush');
    }

    // Repro B (caseIdx 41): 6x rank-8 shadow 5oaK — must pick 2+2+1 fusion 5oaK at both n=9 and n=10
    const shadowWicks = largeHandWickSets[4]!.wicks;
    for (const tokens of [
      ['f8:none', 'e8:none', 'e7:none', 's8:none', 'e2:cinnabar', 'e7:none', 'f8:none', 't8:gold_wax', 't8:none'],
      ['f8:none', 'e8:none', 'e7:none', 's8:none', 'e2:cinnabar', 'e7:none', 'f8:none', 't8:gold_wax', 't8:none', 'e1:none'],
    ]) {
      const hand = parseHand(tokens);
      const evalOpts = collectHandEvalOptions(shadowWicks, WICKS_BY_ID);
      const subs = enumerateAllSubsetsOfHand(hand, evalOpts);
      let bestDmg = -1;
      for (const s of subs) {
        if (s.evalRes.nonScoringCards.length > 0 || s.evalRes.handType !== 'five_of_a_kind') continue;
        const playedIds = new Set(s.indices.map((i) => hand[i]!.id));
        const coeff = s.evalRes.fusionType ? FUSION_META[s.evalRes.fusionType].spellMultiplier : ELEMENT_META[s.evalRes.primaryElement].spellMultiplier;
        const sc = scoreHand(s.evalRes, {
          wicks: shadowWicks,
          wickCatalog: WICKS_BY_ID,
          sectCatalog: SECTS,
          handLevels: { three_of_a_kind: 12 },
          handStatsTable: HAND_BASE_STATS,
          heldCards: hand.filter((c) => !playedIds.has(c.id)),
          handSizeBeforeCast: hand.length,
          spellCoefficient: coeff,
          rng: PREVIEW_NO_SHATTER_RNG,
        });
        bestDmg = Math.max(bestDmg, sc.spellDamage * (1 + sc.extraCasts));
      }
      const cue = computeBuildReadyHandCue(hand, shadowWicks, WICKS_BY_ID, SECTS, { manualLevels: { three_of_a_kind: 12 } });
      expect(cue).not.toBeNull();
      const cueEval = evaluateHand(cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!), evalOpts);
      const cueCoeff = cueEval.fusionType ? FUSION_META[cueEval.fusionType].spellMultiplier : ELEMENT_META[cueEval.primaryElement].spellMultiplier;
      const cueSc = scoreHand(cueEval, {
        wicks: shadowWicks,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handLevels: { three_of_a_kind: 12 },
        handStatsTable: HAND_BASE_STATS,
        heldCards: hand.filter((c) => !cue!.recommendedCardIds.includes(c.id)),
        handSizeBeforeCast: hand.length,
        spellCoefficient: cueCoeff,
        rng: PREVIEW_NO_SHATTER_RNG,
      });
      expect(cueSc.spellDamage * (1 + cueSc.extraCasts), `repro B (n=${hand.length}) missed 2+2+1 fusion 5oaK`).toBe(bestDmg);
    }

    // Repro C (caseIdx 126): 0-wick starter 6x rank-9 — must pick 2xe9 + 2xf9 + s9:glaze fusion 5oaK at both n=9 and n=10
    for (const tokens of [
      ['s6:none', 't9:none', 'e9:none', 's9:glaze', 'e9:cinnabar', 'e10:none', 'f9:cinnabar', 't1:gold_wax', 'f9:none'],
      ['s6:none', 't9:none', 'e9:none', 's9:glaze', 'e9:cinnabar', 'e10:none', 'f9:cinnabar', 't1:gold_wax', 'f9:none', 't2:none'],
    ]) {
      const hand = parseHand(tokens);
      const subs = enumerateAllSubsetsOfHand(hand);
      let bestDmg = -1;
      for (const s of subs) {
        if (s.evalRes.nonScoringCards.length > 0 || s.evalRes.handType === 'high_card') continue;
        const playedIds = new Set(s.indices.map((i) => hand[i]!.id));
        const coeff = s.evalRes.fusionType ? FUSION_META[s.evalRes.fusionType].spellMultiplier : ELEMENT_META[s.evalRes.primaryElement].spellMultiplier;
        const sc = scoreHand(s.evalRes, {
          wicks: [],
          wickCatalog: WICKS_BY_ID,
          handLevels: {},
          handStatsTable: HAND_BASE_STATS,
          heldCards: hand.filter((c) => !playedIds.has(c.id)),
          handSizeBeforeCast: hand.length,
          spellCoefficient: coeff,
          rng: PREVIEW_NO_SHATTER_RNG,
        });
        bestDmg = Math.max(bestDmg, sc.spellDamage * (1 + sc.extraCasts));
      }
      const cue = computeStarterReadyHandCue(hand, { walkerId: 'lantern_bearer', manualLevels: {} });
      expect(cue).not.toBeNull();
      const cueEval = evaluateHand(cue!.recommendedCardIds.map((id) => hand.find((c) => c.id === id)!));
      const cueCoeff = cueEval.fusionType ? FUSION_META[cueEval.fusionType].spellMultiplier : ELEMENT_META[cueEval.primaryElement].spellMultiplier;
      const cueSc = scoreHand(cueEval, {
        wicks: [],
        wickCatalog: WICKS_BY_ID,
        handLevels: {},
        handStatsTable: HAND_BASE_STATS,
        heldCards: hand.filter((c) => !cue!.recommendedCardIds.includes(c.id)),
        handSizeBeforeCast: hand.length,
        spellCoefficient: cueCoeff,
        rng: PREVIEW_NO_SHATTER_RNG,
      });
      expect(cueSc.spellDamage * (1 + cueSc.extraCasts), `repro C (n=${hand.length}) missed 2+2+1 glaze fusion 5oaK`).toBe(bestDmg);
    }
  });

  it('verifies CombatSim.previewCast matches scoreHand 1:1 on BOTH normal and fallback paths (with ruleModifiers, superset inheritance, allHandBaseMultBonus, wax seals & zero side effects)', () => {
    const { makeCard } = createCardFactory('t6');

    // 1) Normal CardEngine path: craft an 8-card startingDeck and deal all 8 cards into opening hand
    const normalDeck: Card[] = [
      makeCard(7, 'shadow', 'cinnabar'),
      makeCard(7, 'shadow', 'glaze'),
      makeCard(7, 'frost', 'gold_wax'),
      makeCard(7, 'ember'),
      makeCard(7, 'thunder'),
      makeCard(3, 'frost', 'cinnabar'),
      makeCard(4, 'frost'),
      makeCard(5, 'frost'),
    ];
    const normalWicks: WickState[] = [
      makeWick('wick_ghost_needle'),
      makeWick('wick_paper_mask'),
    ];
    const normalManuals: Partial<Record<HandType, number>> = {
      three_of_a_kind: 12,
      flush: 10,
      five_of_a_kind: 1,
      straight_flush: 1,
    };
    const normalSim = new CombatSim({
      seed: 'oracle-combatsim-preview-normal',
      night: 10,
      startingDeck: normalDeck,
      openingDrawCount: 8,
      startingWicks: normalWicks,
      startingManualLevels: normalManuals,
      runModifiers: { allHandBaseMultBonus: 1 },
    });

    const normalHand = normalSim.getSnapshot().cards.hand;
    expect(normalHand.length).toBe(8);
    // Verify all 5 crafted rank-7 cards are actually in hand!
    const fiveIndices = normalHand
      .map((c, idx) => (c.rank === 7 ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(fiveIndices.length).toBe(5);

    const normalHashBefore = normalSim.getStateHash();
    const normalPreview = normalSim.previewCast(fiveIndices);
    const normalHashAfter = normalSim.getStateHash();
    expect(normalHashAfter).toBe(normalHashBefore);
    expect(normalPreview).not.toBeNull();

    const normalSelected = fiveIndices.map((i) => normalHand[i]!);
    const normalHeld = normalHand.filter((_, i) => !fiveIndices.includes(i));
    const normalEval = evaluateHand(normalSelected, collectHandEvalOptions(normalWicks, WICKS_BY_ID));
    const normalExpected = scoreHand(normalEval, {
      handLevels: normalManuals,
      handStatsTable: HAND_BASE_STATS,
      allHandBaseMultBonus: 1,
      wicks: normalWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: normalSim.getEffectiveHandLimit(),
      heldCards: normalHeld,
      handSizeBeforeCast: normalHand.length,
      totalDeckSize: normalDeck.length,
      deckCards: normalHand,
      walkerId: normalSim.getSnapshot().player.walkerId,
      inkDrops: normalSim.getSnapshot().inkDrops,
      burnedThisNight: 0,
      dashesRecently: 0,
      thunderChainsContext: 0,
      frozenTargetCount: 0,
      missingHpPct: 0,
      nightNumber: 10,
      isBossNight: false,
      rng: PREVIEW_NO_SHATTER_RNG,
    });

    expect(normalPreview!.handType).toBe('five_of_a_kind');
    expect(normalPreview!.baseChips).toBe(normalExpected.baseChips);
    expect(normalPreview!.baseMult).toBe(normalExpected.baseMult);
    expect(normalPreview!.finalChips).toBe(normalExpected.finalChips);
    expect(normalPreview!.finalMult).toBe(normalExpected.finalMult);
    expect(normalPreview!.finalScore).toBe(normalExpected.finalScore);
    expect(normalPreview!.scoringCardIds).toEqual(normalExpected.scoringCardIds);
    expect(normalPreview!.shatteredCardIds).toEqual([]);

    // 2) Fallback path (strictly typed CardEnginePort mock without optional preview())
    const fallbackHand: Card[] = [
      makeCard(2, 'frost', 'gold_wax'),
      makeCard(3, 'frost', 'cinnabar'),
      makeCard(4, 'frost', 'glaze'),
      makeCard(5, 'frost'),
      makeCard(7, 'shadow', 'cinnabar'),
      makeCard(7, 'ember', 'glaze'),
      makeCard(7, 'frost'),
      makeCard(7, 'thunder'),
      makeCard(7, 'shadow', 'ink_seal'),
    ];
    const mockEngine: CardEnginePort = {
      getHand: () => fallbackHand,
      getDrawPileCount: () => 20,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0.5,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => null,
    };
    const fallbackWicks: WickState[] = [
      makeWick('wick_snow_bridge'),
      makeWick('wick_step_lightning'),
    ];
    const fallbackManuals: Partial<Record<HandType, number>> = {
      three_of_a_kind: 12,
      flush: 10,
      five_of_a_kind: 1,
      straight_flush: 1,
    };
    const fallbackSim = new CombatSim({
      seed: 'oracle-combatsim-fallback',
      night: 10,
      cardEngine: mockEngine,
      startingWicks: fallbackWicks,
      startingManualLevels: fallbackManuals,
      runModifiers: { allHandBaseMultBonus: 1 },
    });

    const fbHashBefore = fallbackSim.getStateHash();

    // 2a) 4-card Frost SF (indices 0..3): ruleModifiers + Lv.10 flush inheritance + wax seals + allHandBaseMultBonus (+1 exactly once!)
    const sfPreview = fallbackSim.previewCast([0, 1, 2, 3]);
    expect(sfPreview).not.toBeNull();
    const sfEval = evaluateHand(
      [0, 1, 2, 3].map((i) => fallbackHand[i]!),
      collectHandEvalOptions(fallbackWicks, WICKS_BY_ID),
    );
    const sfExpected = scoreHand(sfEval, {
      handLevels: fallbackManuals,
      handStatsTable: HAND_BASE_STATS,
      allHandBaseMultBonus: 1,
      wicks: fallbackWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: fallbackSim.getEffectiveHandLimit(),
      heldCards: fallbackHand.slice(4),
      handSizeBeforeCast: fallbackHand.length,
      totalDeckSize: fallbackHand.length + 20,
      walkerId: fallbackSim.getSnapshot().player.walkerId,
      inkDrops: fallbackSim.getSnapshot().inkDrops,
      burnedThisNight: 0,
      dashesRecently: 0,
      thunderChainsContext: 0,
      frozenTargetCount: 0,
      missingHpPct: 0,
      nightNumber: 10,
      isBossNight: false,
      rng: PREVIEW_NO_SHATTER_RNG,
    });
    expect(sfPreview!.handType).toBe('straight_flush');
    expect(sfPreview!.baseChips).toBe(sfExpected.baseChips);
    // Verify allHandBaseMultBonus (+1) applied ONCE (not 0, not +2!)
    expect(sfPreview!.baseMult).toBe(
      HAND_BASE_STATS.straight_flush.baseMult + 1 + (10 - 1) * HAND_BASE_STATS.straight_flush.multPerLevel,
    );
    expect(sfPreview!.baseMult).toBe(sfExpected.baseMult);
    expect(sfPreview!.finalChips).toBe(sfExpected.finalChips);
    expect(sfPreview!.finalMult).toBe(sfExpected.finalMult);
    expect(sfPreview!.finalScore).toBe(sfExpected.finalScore);
    expect(sfPreview!.scoringCardIds).toEqual(sfExpected.scoringCardIds);
    expect(sfPreview!.shatteredCardIds).toEqual([]);

    // 2b) 5oaK (indices 4..8): Lv.12 inheritance + 2.2x handPowerMult + fusion + seals
    const fivePreview = fallbackSim.previewCast([4, 5, 6, 7, 8]);
    expect(fivePreview).not.toBeNull();
    const fiveEval = evaluateHand(
      [4, 5, 6, 7, 8].map((i) => fallbackHand[i]!),
      collectHandEvalOptions(fallbackWicks, WICKS_BY_ID),
    );
    const fiveExpected = scoreHand(fiveEval, {
      handLevels: fallbackManuals,
      handStatsTable: HAND_BASE_STATS,
      allHandBaseMultBonus: 1,
      wicks: fallbackWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      maxHandSize: fallbackSim.getEffectiveHandLimit(),
      heldCards: fallbackHand.slice(0, 4),
      handSizeBeforeCast: fallbackHand.length,
      totalDeckSize: fallbackHand.length + 20,
      walkerId: fallbackSim.getSnapshot().player.walkerId,
      inkDrops: fallbackSim.getSnapshot().inkDrops,
      burnedThisNight: 0,
      dashesRecently: 0,
      thunderChainsContext: 0,
      frozenTargetCount: 0,
      missingHpPct: 0,
      nightNumber: 10,
      isBossNight: false,
      rng: PREVIEW_NO_SHATTER_RNG,
    });
    expect(fivePreview!.handType).toBe('five_of_a_kind');
    expect(fivePreview!.finalChips).toBe(fiveExpected.finalChips);
    expect(fivePreview!.finalMult).toBe(fiveExpected.finalMult);
    expect(fivePreview!.finalScore).toBe(fiveExpected.finalScore);

    // 2c) Invalid index guards & zero side effects
    expect(fallbackSim.previewCast([])).toBeNull();
    expect(fallbackSim.previewCast([0, 0])).toBeNull();
    expect(fallbackSim.previewCast([-1])).toBeNull();
    expect(fallbackSim.previewCast([99])).toBeNull();
    expect(fallbackSim.previewCast([1.5])).toBeNull();
    expect(fallbackSim.previewCast([Number.NaN])).toBeNull();
    expect(fallbackSim.previewCast([0, 1, 2, 3, 4, 5])).toBeNull();
    expect(fallbackSim.getStateHash()).toBe(fbHashBefore);

    // 2d) Empty wicks fallback (4 Frost cards without snow_bridge => high_card, not straight_flush)
    const emptyWickSim = new CombatSim({
      seed: 'oracle-combatsim-fallback-empty',
      night: 1,
      cardEngine: mockEngine,
      startingWicks: [],
    });
    const noWickPreview = emptyWickSim.previewCast([0, 1, 2, 3]);
    expect(noWickPreview).not.toBeNull();
    expect(noWickPreview!.handType).toBe('high_card');
  });
});
