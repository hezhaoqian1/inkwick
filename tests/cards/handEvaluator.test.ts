import { describe, expect, it } from 'vitest';
import {
  collectHandEvalOptions,
  createInitialDeck,
  evaluateHand,
  resolveSpellKind,
} from '../../src/sim/cards';
import type {
  Card,
  ElementType,
  FusionType,
  HandType,
  Rank,
  WaxSealType,
  WickDefinition,
} from '../../src/sim/cards';
import { HAND_TYPES_ASCENDING } from '../../src/sim/contracts';

function makeCard(
  element: ElementType,
  rank: Rank,
  suffix = '',
  seal: WaxSealType = 'none',
): Card {
  return {
    id: `test_${element}_${rank}${suffix}`,
    element,
    rank,
    seal,
  };
}

function emptyHandCounts(): Record<HandType, number> {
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

const EXPECTED_SCORING_LENGTH_STANDARD: Readonly<Record<HandType, number>> = {
  high_card: 1,
  pair: 2,
  two_pair: 4,
  three_of_a_kind: 3,
  straight: 5,
  flush: 5,
  full_house: 5,
  four_of_a_kind: 4,
  straight_flush: 5,
  five_of_a_kind: 5,
};

describe('handEvaluator — 全量 760,098 组合穷举验证', () => {
  it('标准 40 张牌组的全部 1–5 张组合精确匹配数学分布与所有结构不变量', () => {
    const deck = createInitialDeck();
    expect(deck).toHaveLength(40);

    const countsBySize: Record<number, Record<HandType, number>> = {
      1: emptyHandCounts(),
      2: emptyHandCounts(),
      3: emptyHandCounts(),
      4: emptyHandCounts(),
      5: emptyHandCounts(),
    };

    let totalCombinations = 0;

    const assertAndRecord = (cards: Card[], size: number): void => {
      totalCombinations += 1;
      const result = evaluateHand(cards);
      countsBySize[size]![result.handType] += 1;

      // 计分牌长度严格匹配牌型要求
      const expectedLen = EXPECTED_SCORING_LENGTH_STANDARD[result.handType];
      if (result.scoringCards.length !== expectedLen) {
        throw new Error(
          `Expected ${expectedLen} scoring cards for ${result.handType}, got ${result.scoringCards.length}`,
        );
      }
      if (result.scoringCards.length + result.nonScoringCards.length !== size) {
        throw new Error(`Partition length mismatch for handType=${result.handType}`);
      }

      // scoringCards 与 nonScoringCards 为 playedCards 的保序划分
      let sPtr = 0;
      let nsPtr = 0;
      for (let i = 0; i < size; i++) {
        const card = cards[i]!;
        if (sPtr < result.scoringCards.length && result.scoringCards[sPtr] === card) {
          sPtr += 1;
        } else if (
          nsPtr < result.nonScoringCards.length &&
          result.nonScoringCards[nsPtr] === card
        ) {
          nsPtr += 1;
        } else {
          throw new Error(`Card partition mismatch for handType=${result.handType}`);
        }
      }
      if (sPtr !== result.scoringCards.length || nsPtr !== result.nonScoringCards.length) {
        throw new Error(`Incomplete partition for handType=${result.handType}`);
      }

      // elementCounts 合计等于 scoringCards 长度
      const sumElements =
        result.elementCounts.ember +
        result.elementCounts.frost +
        result.elementCounts.thunder +
        result.elementCounts.shadow;
      if (sumElements !== result.scoringCards.length) {
        throw new Error(`Element count sum mismatch: ${sumElements} vs ${result.scoringCards.length}`);
      }

      // 默认规则（双元各 >= 2 张）融合不变量
      if (result.spell.mode === 'fusion') {
        const [e1, e2] = result.spell.elements;
        if (
          result.fusionType !== result.spell.fusion ||
          result.elementCounts[e1] < 2 ||
          result.elementCounts[e2] < 2 ||
          (result.primaryElement !== e1 && result.primaryElement !== e2)
        ) {
          throw new Error(`Invalid fusion invariant for ${result.fusionType}`);
        }
      } else {
        if (
          result.fusionType !== null ||
          result.primaryElement !== result.spell.element ||
          result.elementCounts[result.primaryElement] < 1
        ) {
          throw new Error(`Invalid single-element invariant for ${result.primaryElement}`);
        }
      }
    };

    const hand1: Card[] = [deck[0]!];
    const hand2: Card[] = [deck[0]!, deck[1]!];
    const hand3: Card[] = [deck[0]!, deck[1]!, deck[2]!];
    const hand4: Card[] = [deck[0]!, deck[1]!, deck[2]!, deck[3]!];
    const hand5: Card[] = [deck[0]!, deck[1]!, deck[2]!, deck[3]!, deck[4]!];

    for (let i = 0; i < 40; i++) {
      const c0 = deck[i]!;
      hand1[0] = c0;
      assertAndRecord(hand1, 1);

      hand2[0] = c0;
      hand3[0] = c0;
      hand4[0] = c0;
      hand5[0] = c0;

      for (let j = i + 1; j < 40; j++) {
        const c1 = deck[j]!;
        hand2[1] = c1;
        assertAndRecord(hand2, 2);

        hand3[1] = c1;
        hand4[1] = c1;
        hand5[1] = c1;

        for (let k = j + 1; k < 40; k++) {
          const c2 = deck[k]!;
          hand3[2] = c2;
          assertAndRecord(hand3, 3);

          hand4[2] = c2;
          hand5[2] = c2;

          for (let l = k + 1; l < 40; l++) {
            const c3 = deck[l]!;
            hand4[3] = c3;
            assertAndRecord(hand4, 4);

            hand5[3] = c3;

            for (let m = l + 1; m < 40; m++) {
              hand5[4] = deck[m]!;
              assertAndRecord(hand5, 5);
            }
          }
        }
      }
    }

    expect(totalCombinations).toBe(760_098);

    // 1 张牌：C(40,1) = 40
    expect(countsBySize[1]).toEqual({
      high_card: 40,
      pair: 0,
      two_pair: 0,
      three_of_a_kind: 0,
      straight: 0,
      flush: 0,
      full_house: 0,
      four_of_a_kind: 0,
      straight_flush: 0,
      five_of_a_kind: 0,
    });

    // 2 张牌：C(40,2) = 780
    expect(countsBySize[2]).toEqual({
      high_card: 720,
      pair: 60,
      two_pair: 0,
      three_of_a_kind: 0,
      straight: 0,
      flush: 0,
      full_house: 0,
      four_of_a_kind: 0,
      straight_flush: 0,
      five_of_a_kind: 0,
    });

    // 3 张牌：C(40,3) = 9,880
    expect(countsBySize[3]).toEqual({
      high_card: 7_680,
      pair: 2_160,
      two_pair: 0,
      three_of_a_kind: 40,
      straight: 0,
      flush: 0,
      full_house: 0,
      four_of_a_kind: 0,
      straight_flush: 0,
      five_of_a_kind: 0,
    });

    // 4 张牌：C(40,4) = 91,390
    expect(countsBySize[4]).toEqual({
      high_card: 53_760,
      pair: 34_560,
      two_pair: 1_620,
      three_of_a_kind: 1_440,
      straight: 0,
      flush: 0,
      full_house: 0,
      four_of_a_kind: 10,
      straight_flush: 0,
      five_of_a_kind: 0,
    });

    // 5 张牌：C(40,5) = 658,008
    expect(countsBySize[5]).toEqual({
      high_card: 250_920,
      pair: 322_560,
      two_pair: 51_840,
      three_of_a_kind: 23_040,
      straight: 6_120,
      flush: 984,
      full_house: 2_160,
      four_of_a_kind: 360,
      straight_flush: 24,
      five_of_a_kind: 0,
    });
  }, 30_000);
});

describe('handEvaluator — 输入校验、复制牌与特殊牌型', () => {
  it('空牌组、超过 5 张牌或非法点数抛出明确错误', () => {
    expect(() => evaluateHand([])).toThrow();
    expect(() =>
      evaluateHand([
        makeCard('ember', 1),
        makeCard('ember', 2),
        makeCard('ember', 3),
        makeCard('ember', 4),
        makeCard('ember', 5),
        makeCard('ember', 6),
      ]),
    ).toThrow();
    expect(() =>
      evaluateHand([{ id: 'bad', element: 'ember', rank: 11, seal: 'none' }]),
    ).toThrow();
    expect(() => resolveSpellKind([])).toThrow();
  });

  it('支持复制牌构成的五条（包含同元素五条仍判 five_of_a_kind）', () => {
    const mixedFive = [
      makeCard('ember', 7, '_a'),
      makeCard('frost', 7, '_b'),
      makeCard('thunder', 7, '_c'),
      makeCard('shadow', 7, '_d'),
      makeCard('ember', 7, '_e'),
    ];
    const evalMixed = evaluateHand(mixedFive);
    expect(evalMixed.handType).toBe('five_of_a_kind');
    expect(evalMixed.scoringCards).toEqual(mixedFive);
    expect(evalMixed.nonScoringCards).toEqual([]);
    expect(evalMixed.primaryElement).toBe('ember');
    expect(evalMixed.fusionType).toBeNull();

    const flushFive = [
      makeCard('frost', 10, '_1'),
      makeCard('frost', 10, '_2'),
      makeCard('frost', 10, '_3'),
      makeCard('frost', 10, '_4'),
      makeCard('frost', 10, '_5'),
    ];
    const evalFlushFive = evaluateHand(flushFive);
    expect(evalFlushFive.handType).toBe('five_of_a_kind');
    expect(evalFlushFive.scoringCards).toHaveLength(5);
    expect(evalFlushFive.primaryElement).toBe('frost');

    // 即便叠加极限短顺/短同素规则修正，同元素五条仍严格优先判为 five_of_a_kind
    const evalFlushFiveWithMods = evaluateHand(flushFive, {
      straightMinCards: 2,
      flushMinCards: 2,
      straightMaxGap: 1,
    });
    expect(evalFlushFiveWithMods.handType).toBe('five_of_a_kind');
    expect(evalFlushFiveWithMods.scoringCards).toHaveLength(5);
  });

  it('顺子不循环接 10-1（7-8-9-10-1 判散牌，且只计点数 10）', () => {
    const cards = [
      makeCard('ember', 7),
      makeCard('frost', 8),
      makeCard('thunder', 9),
      makeCard('shadow', 10),
      makeCard('ember', 1),
    ];
    const res = evaluateHand(cards);
    expect(res.handType).toBe('high_card');
    expect(res.scoringCards).toEqual([cards[3]]);
    expect(res.nonScoringCards).toHaveLength(4);
  });

  it('HAND_TYPES_ASCENDING 与 contracts.ts 严格对齐', () => {
    expect(HAND_TYPES_ASCENDING).toEqual([
      'high_card',
      'pair',
      'two_pair',
      'three_of_a_kind',
      'flush',
      'straight',
      'full_house',
      'four_of_a_kind',
      'straight_flush',
      'five_of_a_kind',
    ]);
  });
});

describe('handEvaluator — 规则改变型选项（灯芯修正）', () => {
  it('straightMinCards = 4 支持 4 张成顺，5 张连顺仍全计分，含重复点数取靠左子集', () => {
    const fourStraight = [
      makeCard('ember', 9),
      makeCard('frost', 3),
      makeCard('thunder', 4),
      makeCard('shadow', 5),
      makeCard('ember', 6),
    ];
    const res4 = evaluateHand(fourStraight, { straightMinCards: 4 });
    expect(res4.handType).toBe('straight');
    expect(res4.scoringCards).toEqual(fourStraight.slice(1));
    expect(res4.nonScoringCards).toEqual([fourStraight[0]]);

    const fiveStraight = [
      makeCard('ember', 2),
      makeCard('frost', 3),
      makeCard('thunder', 4),
      makeCard('shadow', 5),
      makeCard('ember', 6),
    ];
    const res5 = evaluateHand(fiveStraight, { straightMinCards: 4 });
    expect(res5.handType).toBe('straight');
    expect(res5.scoringCards).toEqual(fiveStraight);

    const dupStraight = [
      makeCard('frost', 5, '_left'),
      makeCard('ember', 2),
      makeCard('thunder', 3),
      makeCard('shadow', 4),
      makeCard('ember', 5, '_right'),
    ];
    const resDup = evaluateHand(dupStraight, { straightMinCards: 4 });
    expect(resDup.handType).toBe('straight');
    expect(resDup.scoringCards).toEqual([
      dupStraight[0],
      dupStraight[1],
      dupStraight[2],
      dupStraight[3],
    ]);
    expect(resDup.nonScoringCards).toEqual([dupStraight[4]]);
  });

  it('flushMinCards = 4 支持 4 张同元素，5 张同元素仍全部 5 张计分', () => {
    const fourFlush = [
      makeCard('thunder', 1),
      makeCard('ember', 9),
      makeCard('thunder', 4),
      makeCard('thunder', 7),
      makeCard('thunder', 10),
    ];
    const res4 = evaluateHand(fourFlush, { flushMinCards: 4 });
    expect(res4.handType).toBe('flush');
    expect(res4.scoringCards).toEqual([
      fourFlush[0],
      fourFlush[2],
      fourFlush[3],
      fourFlush[4],
    ]);

    const fiveFlush = [
      makeCard('shadow', 1),
      makeCard('shadow', 3),
      makeCard('shadow', 6),
      makeCard('shadow', 8),
      makeCard('shadow', 10),
    ];
    const res5 = evaluateHand(fiveFlush, { flushMinCards: 4 });
    expect(res5.handType).toBe('flush');
    expect(res5.scoringCards).toEqual(fiveFlush);
  });

  it('同时具备 straightMinCards=4 与 flushMinCards=4 时精准区分同元素顺子与交叉非共集', () => {
    const sfWithDup = [
      makeCard('frost', 5),
      makeCard('ember', 2),
      makeCard('ember', 3),
      makeCard('ember', 4),
      makeCard('ember', 5),
    ];
    const resSF = evaluateHand(sfWithDup, {
      straightMinCards: 4,
      flushMinCards: 4,
    });
    expect(resSF.handType).toBe('straight_flush');
    expect(resSF.scoringCards).toEqual(sfWithDup.slice(1));

    const crossHand = [
      makeCard('ember', 2),
      makeCard('ember', 3),
      makeCard('ember', 4),
      makeCard('frost', 5),
      makeCard('ember', 9),
    ];
    const resCross = evaluateHand(crossHand, {
      straightMinCards: 4,
      flushMinCards: 4,
    });
    // 顺子 (48×5, ×1.50) 优先级严格高于同元素 (38×4, ×1.40)，交叉非共集必须判为 4 张 straight！
    expect(resCross.handType).toBe('straight');
    expect(resCross.scoringCards).toEqual(crossHand.slice(0, 4));
  });

  it('P0-2 回归：straight 严格优先于 flush（flushMinCards=4 与 straightMinCards=4 交叉边界）', () => {
    // 1. flushMinCards: 4 下打 [霜3, 霜4, 霜5, 霜6, 烬7] -> 必须判为 5 张全计分 straight，绝不降级成 4 张 flush
    const fiveStraightWith4Frost = [
      makeCard('frost', 3),
      makeCard('frost', 4),
      makeCard('frost', 5),
      makeCard('frost', 6),
      makeCard('ember', 7),
    ];
    const res1 = evaluateHand(fiveStraightWith4Frost, { flushMinCards: 4 });
    expect(res1.handType).toBe('straight');
    expect(res1.scoringCards).toEqual(fiveStraightWith4Frost);
    expect(res1.nonScoringCards).toHaveLength(0);

    // 2. straightMinCards: 4 下打 [霜1, 霜2, 霜3, 霜4, 霜9] -> 仅 4 张连续、不足 5 张同顺，且顺子优先于同素 -> 判为 4 张 straight
    const fourStraightAllFrost = [
      makeCard('frost', 1),
      makeCard('frost', 2),
      makeCard('frost', 3),
      makeCard('frost', 4),
      makeCard('frost', 9),
    ];
    const res2 = evaluateHand(fourStraightAllFrost, { straightMinCards: 4 });
    expect(res2.handType).toBe('straight');
    expect(res2.scoringCards).toEqual(fourStraightAllFrost.slice(0, 4));
    expect(res2.nonScoringCards).toEqual([fourStraightAllFrost[4]]);
  });

  it('straightMaxGap = 1 允许相邻牌跳 1 点成顺（拒绝跳 2 点）', () => {
    const gapValid = [
      makeCard('ember', 1),
      makeCard('frost', 3),
      makeCard('thunder', 5),
      makeCard('shadow', 7),
      makeCard('ember', 9),
    ];
    expect(evaluateHand(gapValid, { straightMaxGap: 1 }).handType).toBe('straight');

    const gapTooWide = [
      makeCard('ember', 1),
      makeCard('frost', 4),
      makeCard('thunder', 5),
      makeCard('shadow', 6),
      makeCard('ember', 7),
    ];
    expect(evaluateHand(gapTooWide, { straightMaxGap: 1 }).handType).toBe('high_card');
  });

  it('allCardsScore = true 使全部打出牌进入 scoringCards 并参与融合判定', () => {
    const cards = [
      makeCard('ember', 5),
      makeCard('ember', 5, '_2'),
      makeCard('frost', 8),
      makeCard('frost', 9),
    ];
    const normal = evaluateHand(cards);
    expect(normal.handType).toBe('pair');
    expect(normal.scoringCards).toHaveLength(2);
    expect(normal.fusionType).toBeNull();

    const allScore = evaluateHand(cards, { allCardsScore: true });
    expect(allScore.handType).toBe('pair');
    expect(allScore.scoringCards).toEqual(cards);
    expect(allScore.fusionType).toBe('ember_frost');
    // 霜点数和 17 > 烬点数和 10 -> 融合主元素为 frost
    expect(allScore.primaryElement).toBe('frost');
  });

  it('collectHandEvalOptions 正确合并多个灯芯的规则修正项（含 allowPairFusion）', () => {
    const catalog: Record<string, WickDefinition> = {
      w_short_straight: {
        id: 'w_short_straight',
        name: '折尺',
        sect: 'misc',
        rarity: 'rare',
        category: 'rule_changer',
        price: 60,
        shortEffect: '4张成顺，允许跳1点',
        description: '',
        flavor: '',
        ruleModifiers: { straightMinCards: 4, straightMaxGap: 1 },
      },
      w_pair_fusion: {
        id: 'w_pair_fusion',
        name: '双生镜',
        sect: 'misc',
        rarity: 'rare',
        category: 'rule_changer',
        price: 65,
        shortEffect: '对子即可触发融合，全牌计分',
        description: '',
        flavor: '',
        ruleModifiers: { allCardsScore: true, flushMinCards: 4, allowPairFusion: true },
      },
    };
    const merged = collectHandEvalOptions(
      [
        { id: 'w_short_straight', sect: 'misc', stacks: 0 },
        { id: 'w_pair_fusion', sect: 'misc', stacks: 0 },
      ],
      catalog,
    );
    expect(merged).toEqual({
      straightMinCards: 4,
      flushMinCards: 4,
      straightMaxGap: 1,
      allCardsScore: true,
      allowPairFusion: true,
    });
  });
});

describe('handEvaluator — 融合（双元各 >= 2 张）与主元素平局裁决（designer 规则）', () => {
  const fusionPairs: readonly [ElementType, ElementType, FusionType][] = [
    ['ember', 'frost', 'ember_frost'],
    ['ember', 'thunder', 'ember_thunder'],
    ['ember', 'shadow', 'ember_shadow'],
    ['frost', 'thunder', 'frost_thunder'],
    ['frost', 'shadow', 'frost_shadow'],
    ['thunder', 'shadow', 'thunder_shadow'],
  ];

  it.each(fusionPairs)(
    '全部 6 种融合 %s + %s -> %s（2+2 两对与 3+2 葫芦、含反序输入）',
    (e1, e2, expectedFusion) => {
      // 2+2 两对，e2 的点数和更高 -> primaryElement 必须为 e2
      const twoPair = evaluateHand([
        makeCard(e1, 2),
        makeCard(e2, 2, '_b'),
        makeCard(e1, 4),
        makeCard(e2, 9),
      ]);
      // 修正：凑成两对需要两对同点数
      expect(twoPair.handType).toBe('pair'); // (2,2)

      const realTwoPair = evaluateHand([
        makeCard(e2, 8),
        makeCard(e2, 3),
        makeCard(e1, 8, '_b'),
        makeCard(e1, 3, '_b'),
      ]);
      expect(realTwoPair.handType).toBe('two_pair');
      expect(realTwoPair.fusionType).toBe(expectedFusion);
      expect(realTwoPair.spell.mode).toBe('fusion');
      if (realTwoPair.spell.mode === 'fusion') {
        expect(realTwoPair.spell.elements).toEqual([e1, e2]);
      }
      // 点数之和相等（都是 11），e2 选牌更靠左 -> primaryElement = e2（绝不偏袒枚举顺序！）
      expect(realTwoPair.primaryElement).toBe(e2);

      // 3+2 葫芦：e1 占 3 张但点数和小（1+1+1=3），e2 占 2 张但点数和大（10+10=20）
      const fullHouse = evaluateHand([
        makeCard(e1, 1, '_1'),
        makeCard(e1, 1, '_2'),
        makeCard(e1, 1, '_3'),
        makeCard(e2, 10, '_1'),
        makeCard(e2, 10, '_2'),
      ]);
      expect(fullHouse.handType).toBe('full_house');
      expect(fullHouse.fusionType).toBe(expectedFusion);
      expect(fullHouse.primaryElement).toBe(e2);
    },
  );

  it('2+2+1 顺子天然触发双元 >= 2 融合（无平局）', () => {
    const straight221 = evaluateHand([
      makeCard('shadow', 1),
      makeCard('shadow', 2),
      makeCard('thunder', 3),
      makeCard('thunder', 4),
      makeCard('ember', 10), // 只有 1 张 ember，不破坏 thunder+shadow 双元 >= 2
    ]);
    // 1,2,3,4,10 不是顺子；换成 1,2,3,4,5
    expect(straight221.handType).toBe('high_card');

    const realStraight221 = evaluateHand([
      makeCard('shadow', 1),
      makeCard('shadow', 2),
      makeCard('thunder', 3),
      makeCard('thunder', 4),
      makeCard('ember', 5),
    ]);
    expect(realStraight221.handType).toBe('straight');
    expect(realStraight221.fusionType).toBe('thunder_shadow');
    // thunder 点数和 7 > shadow 点数和 3 -> 主元素 thunder
    expect(realStraight221.primaryElement).toBe('thunder');
  });

  it('默认规则下 1+1 对子不触发融合，开启 allowPairFusion 后触发融合', () => {
    const pairCards = [makeCard('shadow', 6), makeCard('thunder', 6)];

    // 默认不融合：数量 1 vs 1，点数和 6 vs 6，shadow 在最左 -> primaryElement = shadow
    const normal = evaluateHand(pairCards);
    expect(normal.handType).toBe('pair');
    expect(normal.fusionType).toBeNull();
    expect(normal.primaryElement).toBe('shadow');

    // 开启专属灯芯 allowPairFusion：触发 thunder_shadow 融合，同点之和取最左 shadow
    const withWick = evaluateHand(pairCards, { allowPairFusion: true });
    expect(withWick.handType).toBe('pair');
    expect(withWick.fusionType).toBe('thunder_shadow');
    expect(withWick.primaryElement).toBe('shadow');

    // NIT #3：双引(allowPairFusion) + 泼墨全收(allCardsScore) 打 2 张异点异色散牌绝不误触发融合
    const highCardTwoDiff = [makeCard('ember', 3), makeCard('frost', 8)];
    const noFalseFusion = evaluateHand(highCardTwoDiff, {
      allowPairFusion: true,
      allCardsScore: true,
    });
    expect(noFalseFusion.handType).toBe('high_card');
    expect(noFalseFusion.scoringCards).toHaveLength(2);
    expect(noFalseFusion.fusionType).toBeNull();
    expect(noFalseFusion.primaryElement).toBe('frost'); // 点数之和 8 > 3
  });

  it('非融合平局（如 1+1+1 三条或顺子）严格按：点数之和优先 -> 玩家选牌最左优先（不偏袒 ember）', () => {
    // 1+1+1 三条，点数全部为 5 -> 点数和均为 5 -> 取最左选牌 shadow
    const trips = evaluateHand([
      makeCard('shadow', 5),
      makeCard('ember', 5),
      makeCard('frost', 5),
    ]);
    expect(trips.handType).toBe('three_of_a_kind');
    expect(trips.fusionType).toBeNull();
    expect(trips.primaryElement).toBe('shadow');

    // 4 张含 3 元素顺子（straightMinCards=4）：[ember 2, frost 3, thunder 4, shadow 5]
    // 各 1 张，点数之和 shadow(5) 最高 -> shadow
    const s4 = evaluateHand(
      [
        makeCard('ember', 2),
        makeCard('frost', 3),
        makeCard('thunder', 4),
        makeCard('shadow', 5),
      ],
      { straightMinCards: 4 },
    );
    expect(s4.handType).toBe('straight');
    expect(s4.fusionType).toBeNull();
    expect(s4.primaryElement).toBe('shadow');
  });

  it('M2 规则修正 straightMinCards: 4（四张顺 / 4+1 伴随弃置 / 兼容 straightMaxGap: 1 跳顺 / 同素四张顺）', () => {
    // 1. 4 张连续牌在默认规则下为散牌，开启 straightMinCards: 4 准确判为顺子
    const fourConsec = [
      makeCard('ember', 4),
      makeCard('frost', 5),
      makeCard('thunder', 6),
      makeCard('shadow', 7),
    ];
    expect(evaluateHand(fourConsec).handType).toBe('high_card');
    const straight4 = evaluateHand(fourConsec, { straightMinCards: 4 });
    expect(straight4.handType).toBe('straight');
    expect(straight4.scoringCards).toHaveLength(4);
    expect(straight4.nonScoringCards).toHaveLength(0);

    // 2. 4 张连续牌 + 1 张杂牌（共 5 张）-> 判为顺子，杂牌进入 nonScoringCards
    const junk = makeCard('ember', 10);
    const straight4PlusJunk = evaluateHand([...fourConsec, junk], { straightMinCards: 4 });
    expect(straight4PlusJunk.handType).toBe('straight');
    expect(straight4PlusJunk.scoringCards).toHaveLength(4);
    expect(straight4PlusJunk.nonScoringCards.map((c) => c.id)).toEqual([junk.id]);

    // 3. straightMinCards: 4 兼容 straightMaxGap: 1（允许相邻跳 1 点）
    const gapped4 = [
      makeCard('ember', 2),
      makeCard('frost', 4),
      makeCard('thunder', 5),
      makeCard('shadow', 7),
    ];
    expect(evaluateHand(gapped4, { straightMinCards: 4 }).handType).toBe('high_card');
    const gappedStraight = evaluateHand(gapped4, { straightMinCards: 4, straightMaxGap: 1 });
    expect(gappedStraight.handType).toBe('straight');
    expect(gappedStraight.scoringCards).toHaveLength(4);

    // 4. 同时开启 straightMinCards: 4 与 flushMinCards: 4 时，4 张同元素连续牌判为 straight_flush
    const sf4 = evaluateHand(
      [
        makeCard('thunder', 3),
        makeCard('thunder', 4),
        makeCard('thunder', 5),
        makeCard('thunder', 6),
      ],
      { straightMinCards: 4, flushMinCards: 4 },
    );
    expect(sf4.handType).toBe('straight_flush');
    expect(sf4.scoringCards).toHaveLength(4);
  });

  it('审计复现 1.3：双引 (allowPairFusion) + 泼墨全收 (allCardsScore) 对子带杂牌保留 1+1 融合，且异点散牌仍不误触融合', () => {
    const pairPlusJunk = [
      makeCard('ember', 7),
      makeCard('frost', 7),
      makeCard('shadow', 2),
    ];
    const soloTwin = evaluateHand(pairPlusJunk, { allowPairFusion: true });
    expect(soloTwin.handType).toBe('pair');
    expect(soloTwin.fusionType).toBe('ember_frost');

    const twinPlusAllIn = evaluateHand(pairPlusJunk, {
      allowPairFusion: true,
      allCardsScore: true,
    });
    expect(twinPlusAllIn.handType).toBe('pair');
    expect(twinPlusAllIn.scoringCards).toHaveLength(3);
    expect(twinPlusAllIn.fusionType).toBe('ember_frost');

    // 防误触：非对子散牌 [烬7, 霜9, 影2] 在双引 + 泼墨全收下绝不能误触融合
    const highCardOnly = evaluateHand(
      [makeCard('ember', 7), makeCard('frost', 9), makeCard('shadow', 2)],
      { allowPairFusion: true, allCardsScore: true },
    );
    expect(highCardOnly.handType).toBe('high_card');
    expect(highCardOnly.fusionType).toBeNull();
  });
});
