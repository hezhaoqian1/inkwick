import { describe, expect, it } from 'vitest';
import {
  CINNABAR_MULT,
  collectHandEvalOptions,
  countEquippedSects,
  countTwinWicks,
  DEFAULT_HAND_BASE_STATS,
  evaluateHand,
  evaluateInkSealBurn,
  formatScoreBreakdown,
  getWickSects,
  GLAZE_MULT_FACTOR,
  GOLD_WAX_CHIPS,
  INK_SEAL_BONUS_DRAWS,
  INK_SEAL_BURST_CHIPS,
  MAX_CARD_RETRIGGERS,
  MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
  resolveExpectedThunderChains,
  resolveHandPowerMult,
  resolveHandSpellModifiers,
  scoreHand,
} from '../../src/sim/cards';
import type {
  Card,
  ElementType,
  ManualLevelMap,
  Rank,
  ScoreBreakdown,
  SectDefinition,
  SectType,
  WaxSealType,
  WickDefinition,
  WickState,
} from '../../src/sim/cards';
import { ELEMENTS, HAND_TYPES_ASCENDING } from '../../src/sim/contracts';
import {
  HAND_BASE_STATS,
  MANUAL_INHERITANCE_PARENTS,
  resolveEffectiveManualLevel,
} from '../../src/data';
import { SECTS as REAL_SECTS } from '../../src/data/sects';
import { WICKS_BY_ID } from '../../src/data/wicks';
import { SeededRng } from '../../src/sim/core/rng';

function makeCard(
  id: string,
  element: ElementType,
  rank: Rank,
  seal: WaxSealType = 'none',
): Card {
  return { id, element, rank, seal };
}

/** 构造贴合 docs/GAME_DESIGN.md 第 5 节的原型灯芯测试目录 */
const TEST_WICK_CATALOG: Readonly<Record<string, WickDefinition>> = {
  wick_ember_remnant: {
    id: 'wick_ember_remnant',
    name: '余烬',
    sect: 'ember',
    rarity: 'common',
    category: 'add_mult',
    price: 14,
    shortEffect: '每张烬牌 +4 倍率',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardElements: ['ember'] },
        addMult: 4,
      },
    ],
  },
  wick_ice_crack: {
    id: 'wick_ice_crack',
    name: '冰裂',
    sect: 'frost',
    rarity: 'uncommon',
    category: 'conditional',
    price: 20,
    shortEffect: '含霜牌时，对冻结目标 ×1.5 伤害',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { playedContainsElement: 'frost' },
        spellModifier: { frozenTargetDamageMult: 1.5 },
      },
    ],
  },
  wick_double_echo: {
    id: 'wick_double_echo',
    name: '双响',
    sect: 'thunder',
    rarity: 'rare',
    category: 'conditional',
    price: 26,
    shortEffect: '对子类牌型额外施放一次',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['pair', 'two_pair'] },
        extraCasts: 1,
      },
    ],
  },
  wick_miser_lamp: {
    id: 'wick_miser_lamp',
    name: '守财灯',
    sect: 'misc',
    rarity: 'common',
    category: 'economy',
    price: 16,
    shortEffect: '每 10 墨滴 +1 倍率（上限 +20）',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_ink_drops',
          per: 10,
          addMult: 1,
          max: 20,
        },
      },
    ],
  },
  wick_snapped_string: {
    id: 'wick_snapped_string',
    name: '断弦',
    sect: 'ember',
    rarity: 'rare',
    category: 'mul_mult',
    price: 28,
    shortEffect: '手里只剩 1 张牌时施放，×3 倍率',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { maxHandSizeBeforeCast: 1 },
        mulMult: 3,
      },
    ],
  },
  wick_thunder_roar: {
    id: 'wick_thunder_roar',
    name: '雷鸣',
    sect: 'thunder',
    rarity: 'uncommon',
    category: 'chips',
    price: 18,
    shortEffect: '雷法术每连锁一次 +10 筹码',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { spellElements: ['thunder'] },
        dynamic: { kind: 'per_thunder_chain', addChips: 10 },
        spellModifier: { chipsPerChain: 10 },
      },
    ],
  },
  wick_gleaner: {
    id: 'wick_gleaner',
    name: '拾遗',
    sect: 'shadow',
    rarity: 'uncommon',
    category: 'scaling',
    price: 20,
    shortEffect: '每层成长 +1 倍率',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: { kind: 'per_stack', addMult: 1 },
      },
    ],
  },
  wick_reverse_paper: {
    id: 'wick_reverse_paper',
    name: '逆纸',
    sect: 'misc',
    rarity: 'common',
    category: 'chips',
    price: 14,
    shortEffect: '奇数点牌 +15 筹码，偶数点牌 -5 筹码',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardParity: 'odd' },
        addChips: 15,
      },
      {
        phase: 'on_card_scored',
        condition: { cardParity: 'even' },
        addChips: -5,
      },
    ],
  },
  wick_flat_add_mult: {
    id: 'wick_flat_add_mult',
    name: '加倍灯',
    sect: 'ember',
    rarity: 'common',
    category: 'add_mult',
    price: 12,
    shortEffect: '+10 倍率',
    description: '',
    flavor: '',
    scoringRules: [{ phase: 'on_score', addMult: 10 }],
  },
  wick_flat_mul_mult: {
    id: 'wick_flat_mul_mult',
    name: '乘倍灯',
    sect: 'shadow',
    rarity: 'rare',
    category: 'mul_mult',
    price: 28,
    shortEffect: '×2 倍率',
    description: '',
    flavor: '',
    scoringRules: [{ phase: 'on_score', mulMult: 2 }],
  },
  wick_held_frost: {
    id: 'wick_held_frost',
    name: '留寒盏',
    sect: 'frost',
    rarity: 'uncommon',
    category: 'chips',
    price: 18,
    shortEffect: '手牌中每留 1 张霜牌 +12 筹码',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_held_card',
        condition: { cardElements: ['frost'] },
        addChips: 12,
      },
    ],
  },
  wick_retrigger_wild: {
    id: 'wick_retrigger_wild',
    name: '回响轴',
    sect: 'thunder',
    rarity: 'legendary',
    category: 'conditional',
    price: 40,
    shortEffect: '每张计分牌重触发 5 次',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_card_scored',
        retriggerCard: 5,
      },
    ],
  },
  wick_empty_slot_zen: {
    id: 'wick_empty_slot_zen',
    name: '空明灯',
    sect: 'misc',
    rarity: 'rare',
    category: 'mul_mult',
    price: 24,
    shortEffect: '每个空槽位 ×0.5 倍率增量',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: { kind: 'per_empty_wick_slot', mulMultStep: 0.5 },
      },
    ],
  },
  wick_distinct_sect_banner: {
    id: 'wick_distinct_sect_banner',
    name: '百家旗',
    sect: 'misc',
    rarity: 'rare',
    category: 'scaling',
    price: 24,
    shortEffect: '每个不同门派 +3 倍率',
    description: '',
    flavor: '',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: { kind: 'per_distinct_sect', addMult: 3 },
      },
    ],
  },
};

/** 门派 2 / 3 / 5 档位配置（四元素绑定本元素，杂家 boundElement: null） */
const TEST_SECT_CATALOG: Readonly<Record<SectType, SectDefinition>> = {
  ember: {
    id: 'ember',
    name: '烬门',
    color: '#e04832',
    boundElement: 'ember',
    description: '',
    tiers: [
      { requiredCount: 2, label: '2烬', description: '', addMult: 4, spellModifier: { burnDurationBonus: 1 } },
      { requiredCount: 3, label: '3烬', description: '', addMult: 10, spellModifier: { burnDurationBonus: 2 } },
      { requiredCount: 5, label: '5烬', description: '', addMult: 16, mulMult: 1.6, spellModifier: { burnDurationBonus: 3 } },
    ],
  },
  frost: {
    id: 'frost',
    name: '霜门',
    color: '#3ba8b8',
    boundElement: 'frost',
    description: '',
    tiers: [
      { requiredCount: 2, label: '2霜', description: '', addChips: 35, spellModifier: { frozenTargetDamageMult: 1.2 } },
      { requiredCount: 3, label: '3霜', description: '', addChips: 80, spellModifier: { frozenTargetDamageMult: 1.45 } },
      { requiredCount: 5, label: '5霜', description: '', addChips: 160, mulMult: 1.4, spellModifier: { frozenTargetDamageMult: 1.85 } },
    ],
  },
  thunder: {
    id: 'thunder',
    name: '雷门',
    color: '#e5b83b',
    boundElement: 'thunder',
    description: '',
    tiers: [
      { requiredCount: 2, label: '2雷', description: '', addChips: 25, spellModifier: { chainBonus: 1 } },
      { requiredCount: 3, label: '3雷', description: '', addChips: 55, addMult: 6, spellModifier: { chainBonus: 2 } },
      { requiredCount: 5, label: '5雷', description: '', addChips: 110, mulMult: 1.5, spellModifier: { chainBonus: 4 } },
    ],
  },
  shadow: {
    id: 'shadow',
    name: '影门',
    color: '#8a4fbf',
    boundElement: 'shadow',
    description: '',
    tiers: [
      { requiredCount: 2, label: '2影', description: '', mulMult: 1.15, spellModifier: { critChanceBonus: 0.08 } },
      { requiredCount: 3, label: '3影', description: '', mulMult: 1.35, spellModifier: { critChanceBonus: 0.16 } },
      { requiredCount: 5, label: '5影', description: '', mulMult: 1.75, spellModifier: { critChanceBonus: 0.3 } },
    ],
  },
  misc: {
    id: 'misc',
    name: '杂家',
    color: '#888888',
    boundElement: null,
    description: '',
    tiers: [
      { requiredCount: 2, label: '2杂', description: '', addChips: 20, addMult: 2 },
      { requiredCount: 3, label: '3杂', description: '', addChips: 45, addMult: 5 },
      { requiredCount: 5, label: '5杂', description: '', addChips: 90, mulMult: 1.5 },
    ],
  },
};

/** 校验 steps 逐步重放与 ScoreBreakdown 最终数值 100% 一致（含最终相乘步） */
function assertStepsReplayConsistent(result: ScoreBreakdown): void {
  expect(result.steps.length).toBeGreaterThanOrEqual(2);
  expect(result.steps[0]!.sourceType).toBe('hand_base');
  const lastStep = result.steps[result.steps.length - 1]!;
  expect(lastStep.sourceType).toBe('status');
  expect(lastStep.sourceId).toBe('final_multiply');

  let c = 0;
  let m = 0;
  for (let i = 0; i < result.steps.length; i++) {
    const step = result.steps[i]!;
    if (step.sourceType === 'status' && step.sourceId === 'final_multiply') {
      const clampedChips = Math.max(1, Math.round(c));
      const clampedMult = Math.max(1, Number(m.toFixed(4)));
      expect(step.chipsAfter).toBe(clampedChips);
      expect(step.multAfter).toBe(clampedMult);
      c = clampedChips;
      m = clampedMult;
      continue;
    }

    if (step.chipsDelta !== undefined) {
      c += step.chipsDelta;
    }
    if (step.multDelta !== undefined) {
      m += step.multDelta;
    }
    if (step.xMult !== undefined) {
      m =
        step.sourceType === 'hand_base' && step.sourceId.endsWith('_power')
          ? Math.max(1, m * step.xMult)
          : m * step.xMult;
    }
    expect(Number.isFinite(step.chipsAfter)).toBe(true);
    expect(Number.isFinite(step.multAfter)).toBe(true);
    expect(step.chipsAfter).toBeCloseTo(c, 8);
    expect(step.multAfter).toBeCloseTo(m, 8);
  }

  expect(result.finalChips).toBe(c);
  expect(result.finalMult).toBe(m);
  expect(result.finalScore).toBe(
    Math.max(1, Math.round(result.finalChips * result.finalMult)),
  );
  expect(result.finalChips).toBeGreaterThanOrEqual(1);
  expect(result.finalMult).toBeGreaterThanOrEqual(1);
  expect(result.finalScore).toBeGreaterThanOrEqual(1);
}

describe('scoring — 原型灯芯、蜡封、焚书生与重触发单测', () => {
  it('余烬、逆纸、守财灯、断弦、拾遗、雷鸣、冰裂、双响 各自精确结算', () => {
    const rng = new SeededRng(42);

    // 1. 余烬（每张烬牌 +4 倍率）+ 逆纸（奇数 +15 筹，偶数 -5 筹）
    const pairCards = [
      makeCard('c1', 'ember', 5),
      makeCard('c2', 'frost', 5),
    ];
    const evalPair = evaluateHand(pairCards);
    const res1 = scoreHand(evalPair, {
      wicks: [
        { id: 'wick_ember_remnant', sect: 'ember', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      ],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng,
    });
    // pair 基础: 16 筹码, 2 倍率
    // c1 (ember 5): +5 筹, 余烬 +4 倍, 逆纸(奇) +15 筹
    // c2 (frost 5): +5 筹, 逆纸(奇) +15 筹
    // 总计: chips = 16 + 5 + 15 + 5 + 15 = 56, 终乘前 mult = 2 + 4 = 6, pair 威能 ×1.10 -> 6.6, score = 370
    expect(res1.finalChips).toBe(56);
    expect(res1.finalMult).toBeCloseTo(6.6, 4);
    expect(res1.finalScore).toBe(370);
    assertStepsReplayConsistent(res1);

    // 偶数点验证逆纸 -5 筹码
    const evenCard = [makeCard('ce', 'frost', 2)];
    const resEven = scoreHand(evaluateHand(evenCard), {
      wicks: [{ id: 'wick_reverse_paper', sect: 'misc', stacks: 0 }],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng,
    });
    // high_card: 8 筹 + 2 - 5 = 5 筹, 1 倍 -> 5
    expect(resEven.finalChips).toBe(5);
    expect(resEven.finalMult).toBe(1);
    assertStepsReplayConsistent(resEven);

    // 2. 守财灯上限 +20（持有 350 墨滴 -> 35*1 钳位到 +20）+ 断弦（剩 1 张手牌施放 ×3）
    const soloCard = [makeCard('cs', 'ember', 10)];
    const resSolo = scoreHand(evaluateHand(soloCard), {
      wicks: [
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
      ],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      handSizeBeforeCast: 1,
      inkDrops: 350,
      rng,
    });
    // chips = 8 + 10 = 18; 终乘前 mult = (1 + 20) * 3 = 63; 1张散牌 ×0.30 -> 18.9; score = Math.round(18 * 18.9) = 340
    expect(resSolo.finalChips).toBe(18);
    expect(resSolo.finalMult).toBeCloseTo(18.9, 4);
    expect(resSolo.finalScore).toBe(340);
    assertStepsReplayConsistent(resSolo);

    // 手里原本有 2 张牌只打出 1 张时，断弦不触发
    const resNotSolo = scoreHand(evaluateHand(soloCard), {
      wicks: [{ id: 'wick_snapped_string', sect: 'ember', stacks: 0 }],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [makeCard('h1', 'frost', 3)],
      rng,
    });
    expect(resNotSolo.finalMult).toBe(1);

    // 3. 拾遗（stacks=7 -> +7 倍率）+ 雷鸣（雷法术 4 次连锁 -> +40 筹码）+ 冰裂（含霜 -> frozenTargetDamageMult=1.5）+ 双响（对子 -> extraCasts=1）
    const thunderPairWithFrost = [
      makeCard('t1', 'thunder', 8),
      makeCard('t2', 'thunder', 8),
      makeCard('f1', 'frost', 2),
    ];
    const resCombo = scoreHand(evaluateHand(thunderPairWithFrost), {
      wicks: [
        { id: 'wick_gleaner', sect: 'shadow', stacks: 7 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_double_echo', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      thunderChainsContext: 4,
      overrideThunderChains: true,
      rng,
    });
    // pair 基础: 16 筹, 2 倍; 两张 8 -> +16 筹; 拾遗 +7 倍 -> 9; 雷鸣 +40 筹 -> 72; pair 威能 ×1.10 -> 9.9, score = 713
    expect(resCombo.finalChips).toBe(72);
    expect(resCombo.finalMult).toBeCloseTo(9.9, 4);
    expect(resCombo.finalScore).toBe(713);
    expect(resCombo.extraCasts).toBe(1);
    expect(resCombo.retriggerCount).toBe(1);
    expect(resCombo.spellModifiers.frozenTargetDamageMult).toBeCloseTo(1.5, 6);
    expect(resCombo.spellModifiers.chipsPerChain).toBe(10);
    assertStepsReplayConsistent(resCombo);
  });

  it('灯芯严格从左到右触发：+mult 在左、×mult 在右严格优于反序', () => {
    const ev = evaluateHand([makeCard('c1', 'ember', 10)]);
    const addWick: WickState = { id: 'wick_flat_add_mult', sect: 'ember', stacks: 0 };
    const mulWick: WickState = { id: 'wick_flat_mul_mult', sect: 'shadow', stacks: 0 };

    const leftAddRightMul = scoreHand(ev, {
      wicks: [addWick, mulWick],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng(1),
    });
    const leftMulRightAdd = scoreHand(ev, {
      wicks: [mulWick, addWick],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng(1),
    });

    // 终乘前 (1 + 10) * 2 = 22 vs (1 * 2) + 10 = 12；1张散牌 ×0.30 -> 6.6 vs 3.6
    expect(leftAddRightMul.finalMult).toBeCloseTo(6.6, 4);
    expect(leftMulRightAdd.finalMult).toBeCloseTo(3.6, 4);
    expect(leftAddRightMul.finalScore).toBeGreaterThan(leftMulRightAdd.finalScore);
    assertStepsReplayConsistent(leftAddRightMul);
    assertStepsReplayConsistent(leftMulRightAdd);
  });

  it('金蜡 (+30 筹)、朱砂 (+4 倍)、琉璃 (×1.5 倍) 与焚书生 (烬牌筹码翻倍 ×2) 精确叠加', () => {
    const cards = [
      makeCard('g1', 'ember', 8, 'gold_wax'),
      makeCard('c1', 'ember', 8, 'cinnabar'),
      makeCard('z1', 'frost', 8, 'glaze'),
    ];
    const res = scoreHand(evaluateHand(cards), {
      wicks: [],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      walkerId: 'book_burner',
      totalDeckSize: 40,
      rng: new SeededRng(77),
    });
    // three_of_a_kind 基础: 34 筹, 3 倍
    // g1 (ember 8, gold_wax): +8 筹, 焚书生 +8 筹 (×2), 金蜡 +30 筹 -> +46 筹
    // c1 (ember 8, cinnabar): +8 筹, 焚书生 +8 筹 (×2), 朱砂 +4 倍 -> +16 筹, mult=7
    // z1 (frost 8, glaze): +8 筹, 琉璃 ×1.5 -> mult = 10.5
    // total chips = 34 + 46 + 16 + 8 = 104, 终乘前 mult = 10.5, three_of_a_kind 威能 ×1.5 -> 15.75, score = Math.round(104 * 15.75) = 1638
    expect(res.finalChips).toBe(34 + 8 + 8 + GOLD_WAX_CHIPS + 8 + 8 + 8);
    expect(res.finalMult).toBeCloseTo((3 + CINNABAR_MULT) * GLAZE_MULT_FACTOR * 1.5, 4);
    expect(res.finalScore).toBe(1638);
    assertStepsReplayConsistent(res);
  });

  it('单牌重触发上限受 MAX_CARD_RETRIGGERS = 8 保护，防止死循环', () => {
    const ev = evaluateHand([makeCard('r1', 'thunder', 5)]);
    // 放 3 个各 +5 次重触发的灯芯（总计 15），必须钳位至 8（总计执行 1 + 8 = 9 次）
    const res = scoreHand(ev, {
      wicks: [
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng(3),
    });
    const cardSteps = res.steps.filter((s) => s.sourceType === 'card');
    expect(cardSteps).toHaveLength(1 + MAX_CARD_RETRIGGERS);
    expect(res.finalChips).toBe(DEFAULT_HAND_BASE_STATS.high_card.baseChips + 5 * 9);
    assertStepsReplayConsistent(res);
  });
});

describe('scoring — 琉璃防死锁（全牌组 <= 5 免疫碎裂）与墨封伴随弃置触发', () => {
  it('全牌组总张数 <= 5 时，琉璃依然享受 ×1.5 倍率但 100% 免疫碎裂', () => {
    const ev = evaluateHand([makeCard('glaze_1', 'ember', 9, 'glaze')]);
    const rng = new SeededRng(2026);
    let shatteredCount = 0;

    for (let i = 0; i < 1000; i++) {
      const res = scoreHand(ev, {
        wicks: [],
        wickCatalog: {},
        heldCards: [],
        totalDeckSize: MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
        rng,
      });
      // 琉璃步乘 ×1.5，再经 1 张散牌 ×0.30 保底至 1
      expect(res.steps.some((s) => s.sourceType === 'seal' && s.sourceId === 'glaze' && s.xMult === GLAZE_MULT_FACTOR)).toBe(true);
      expect(res.finalMult).toBe(1);
      shatteredCount += res.shatteredCardIds.length;
    }
    expect(shatteredCount).toBe(0);
  });

  it('全牌组 6 张同时打出 3 张琉璃牌时，实时递减保护确保最多碎 1 张（永不跌破 5 张）', () => {
    const ev = evaluateHand([
      makeCard('gz_1', 'ember', 6, 'glaze'),
      makeCard('gz_2', 'frost', 6, 'glaze'),
      makeCard('gz_3', 'thunder', 6, 'glaze'),
    ]);
    const rng = new SeededRng(999);
    let maxShatteredInSingleCast = 0;
    let totalShattered = 0;

    for (let i = 0; i < 500; i++) {
      const res = scoreHand(ev, {
        wicks: [],
        wickCatalog: {},
        heldCards: [],
        totalDeckSize: 6,
        rng,
      });
      if (res.shatteredCardIds.length > maxShatteredInSingleCast) {
        maxShatteredInSingleCast = res.shatteredCardIds.length;
      }
      totalShattered += res.shatteredCardIds.length;
    }

    expect(totalShattered).toBeGreaterThan(0);
    expect(maxShatteredInSingleCast).toBe(1);
  });

  it('琉璃碎裂统计概率在 10,000 次独立采样下接近 20%', () => {
    const ev = evaluateHand([makeCard('gz_stat', 'frost', 7, 'glaze')]);
    const rng = new SeededRng('glaze-stat-seed');
    const trials = 10_000;
    let shatters = 0;

    for (let i = 0; i < trials; i++) {
      const res = scoreHand(ev, {
        wicks: [],
        wickCatalog: {},
        heldCards: [],
        totalDeckSize: 40,
        rng,
      });
      shatters += res.shatteredCardIds.length;
    }

    const rate = shatters / trials;
    expect(rate).toBeGreaterThan(0.185);
    expect(rate).toBeLessThan(0.215);
  });

  it('伴随弃置牌（unscoredCards）带 ink_seal 时触发墨爆筹码与额外摸牌；计分牌带 ink_seal 不触发', () => {
    // 场景 A：对子 2 张普通牌 + 2 张带墨封的非计分伴随弃置牌
    const cardsWithUnscoredInk = [
      makeCard('p1', 'ember', 7, 'ink_seal'), // 计分牌上的墨封不触发
      makeCard('p2', 'frost', 7, 'none'),
      makeCard('u1', 'shadow', 2, 'ink_seal'), // 非计分伴随弃置牌 -> 触发墨封！
      makeCard('u2', 'thunder', 4, 'ink_seal'), // 非计分伴随弃置牌 -> 触发墨封！
    ];
    const ev = evaluateHand(cardsWithUnscoredInk);
    expect(ev.handType).toBe('pair');
    expect(ev.nonScoringCards).toHaveLength(2);

    const res = scoreHand(ev, {
      wicks: [],
      wickCatalog: {},
      heldCards: [],
      rng: new SeededRng(5),
    });

    // pair 基础 16 + p1(7) + p2(7) + 2 张伴随墨封 (35 * 2 = 70) = 100 筹码, 2 × 1.10(对子威能) = 2.2 倍
    expect(res.finalChips).toBe(16 + 7 + 7 + INK_SEAL_BURST_CHIPS * 2);
    expect(res.finalMult).toBeCloseTo(2.2, 4);
    expect(res.bonusDrawCount).toBe(INK_SEAL_BONUS_DRAWS * 2);
    expect(res.inkSealEffects).toHaveLength(2);
    expect(res.inkSealEffects.map((e) => e.cardId)).toEqual(['u1', 'u2']);
    assertStepsReplayConsistent(res);

    // 独立验证 evaluateInkSealBurn：区分伴随弃置（补摸 1 张）与满手溢出燃尽（0 补摸防链式自燃）
    expect(evaluateInkSealBurn(cardsWithUnscoredInk[1]!)).toBeNull();
    expect(evaluateInkSealBurn(cardsWithUnscoredInk[2]!, 'unscored_discard')).toMatchObject({
      triggered: true,
      reason: 'unscored_discard',
      cardId: 'u1',
      inkBurstChips: INK_SEAL_BURST_CHIPS,
      drawCards: INK_SEAL_BONUS_DRAWS,
    });
    expect(evaluateInkSealBurn(cardsWithUnscoredInk[2]!, 'overflow_burn')).toMatchObject({
      triggered: true,
      reason: 'overflow_burn',
      cardId: 'u1',
      inkBurstChips: INK_SEAL_BURST_CHIPS,
      drawCards: 0,
    });

    // 手牌只剩 1 格空位时（maxHandSize=5, heldCards=4），伴随弃置 2 张墨封牌均爆筹码但最多补摸 1 张
    const resLimitedSpace = scoreHand(ev, {
      wicks: [],
      wickCatalog: {},
      maxHandSize: 5,
      heldCards: [
        makeCard('h1', 'ember', 1),
        makeCard('h2', 'frost', 2),
        makeCard('h3', 'thunder', 3),
        makeCard('h4', 'shadow', 4),
      ],
      rng: new SeededRng(6),
    });
    expect(resLimitedSpace.finalChips).toBe(16 + 7 + 7 + INK_SEAL_BURST_CHIPS * 2);
    expect(resLimitedSpace.bonusDrawCount).toBe(1);
    expect(resLimitedSpace.inkSealEffects.map((e) => e.drawCards)).toEqual([1, 0]);
    assertStepsReplayConsistent(resLimitedSpace);
  });
});

describe('scoring — 门派 2 / 3 / 5 档位、boundElement 防白嫖与「并蒂」红线验证', () => {
  it('并蒂 + boundElement 防白嫖：纯烬牌型不触发异色霜门，含霜牌型方可同时激活 5烬 + 2霜 双共鸣', () => {
    const wicks: WickState[] = [
      { id: 'w_e1', sect: 'ember', stacks: 0 },
      { id: 'w_e2', sect: 'ember', stacks: 0 },
      { id: 'w_e3', sect: 'ember', stacks: 0 },
      { id: 'w_e4', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'w_e5', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ];

    const counts = countEquippedSects(wicks);
    expect(counts).toEqual({
      ember: 5,
      frost: 2,
      thunder: 0,
      shadow: 0,
      misc: 0,
    });
    expect(countTwinWicks(wicks)).toBe(2);

    // 1. 纯烬散牌：仅激活 5烬，boundElement='frost' 严格拦截霜门白嫖！
    const pureEmber = evaluateHand([makeCard('c1', 'ember', 10)]);
    const resPure = scoreHand(pureEmber, {
      wicks,
      wickCatalog: {},
      sectCatalog: TEST_SECT_CATALOG,
      heldCards: [],
      rng: new SeededRng(101),
    });
    expect(resPure.activeSectBonuses.map((b) => `${b.sectId}:${b.tier.requiredCount}`)).toEqual([
      'ember:5',
    ]);
    expect(resPure.finalChips).toBe(18); // 无霜门 +35 筹码
    expect(resPure.finalMult).toBeCloseTo(27.2 * 0.3, 4);
    expect(resPure.spellModifiers.frozenTargetDamageMult).toBe(1);
    assertStepsReplayConsistent(resPure);

    // 2. 含烬与霜成牌（烬+霜两对触发 ember_frost 融合）：同时激活 5烬 + 2霜！
    const steamTwoPair = evaluateHand([
      makeCard('e5', 'ember', 5),
      makeCard('f5', 'frost', 5),
      makeCard('e8', 'ember', 8),
      makeCard('f8', 'frost', 8),
    ]);
    const resDual = scoreHand(steamTwoPair, {
      wicks,
      wickCatalog: {},
      sectCatalog: TEST_SECT_CATALOG,
      heldCards: [],
      rng: new SeededRng(101),
    });
    expect(resDual.activeSectBonuses.map((b) => `${b.sectId}:${b.tier.requiredCount}`)).toEqual([
      'ember:5',
      'frost:2',
    ]);
    // two_pair 基础 26 筹, 3 倍; 牌点 5+5+8+8=26; 2霜 +35 筹 -> 87 筹; 5烬 (+16)*1.6=30.4 -> 两对威能 ×1.48 = 44.992 倍
    expect(resDual.finalChips).toBe(26 + 26 + 35);
    expect(resDual.finalMult).toBeCloseTo(30.4 * 1.48, 4);
    expect(resDual.spellModifiers.burnDurationBonus).toBe(3);
    expect(resDual.spellModifiers.frozenTargetDamageMult).toBeCloseTo(1.2, 6);
    expect(resDual.steps.some((s) => s.sourceType === 'fusion' && s.sourceId === 'ember_frost')).toBe(
      true,
    );
    assertStepsReplayConsistent(resDual);
  });

  it('精准条件补丁：fusionTypes / scoringContainsElement / maxHandSizeAfterCast / per_stack.max 硬上限', () => {
    const patchCatalog: Record<string, WickDefinition> = {
      w_steam_twin: {
        id: 'w_steam_twin',
        name: '沸霜并蒂',
        sect: 'ember',
        secondarySect: 'frost',
        rarity: 'rare',
        category: 'mul_mult',
        price: 36,
        shortEffect: '仅触发蒸汽爆(ember_frost)时 ×1.8',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { fusionTypes: ['ember_frost'] },
            mulMult: 1.8,
          },
        ],
      },
      w_strict_ice_crack: {
        id: 'w_strict_ice_crack',
        name: '严苛冰裂',
        sect: 'frost',
        rarity: 'uncommon',
        category: 'conditional',
        price: 20,
        shortEffect: '仅成牌含霜时对冻结 ×1.5',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { scoringContainsElement: 'frost' },
            spellModifier: { frozenTargetDamageMult: 1.5 },
          },
        ],
      },
      w_strict_snapped: {
        id: 'w_strict_snapped',
        name: '严苛断弦',
        sect: 'ember',
        rarity: 'rare',
        category: 'mul_mult',
        price: 28,
        shortEffect: '成牌 >= 2 张且打空手牌时 ×3',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { minScoringCards: 2, maxHandSizeAfterCast: 0 },
            mulMult: 3,
          },
        ],
      },
      w_capped_lotus: {
        id: 'w_capped_lotus',
        name: '封顶红莲',
        sect: 'ember',
        rarity: 'legendary',
        category: 'scaling',
        price: 40,
        shortEffect: '每层 +0.15×（增量上限 +2.0，总上限 ×3.0）',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            dynamic: { kind: 'per_stack', mulMultStep: 0.15, max: 2.0 },
          },
        ],
      },
    };

    // 1. fusionTypes：对 ember_thunder 不触发，对 ember_frost 触发
    const thunderEmberTwoPair = evaluateHand([
      makeCard('e4', 'ember', 4),
      makeCard('t4', 'thunder', 4),
      makeCard('e7', 'ember', 7),
      makeCard('t7', 'thunder', 7),
    ]);
    const resWrongFusion = scoreHand(thunderEmberTwoPair, {
      wicks: [{ id: 'w_steam_twin', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
      wickCatalog: patchCatalog,
      heldCards: [],
      rng: new SeededRng(1),
    });
    expect(resWrongFusion.finalMult).toBeCloseTo(3 * 1.48, 4); // two_pair 基础 3 倍 × 1.48 威能，未触发 ×1.8

    const steamTwoPair = evaluateHand([
      makeCard('e4', 'ember', 4),
      makeCard('f4', 'frost', 4),
      makeCard('e7', 'ember', 7),
      makeCard('f7', 'frost', 7),
    ]);
    const resRightFusion = scoreHand(steamTwoPair, {
      wicks: [{ id: 'w_steam_twin', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
      wickCatalog: patchCatalog,
      heldCards: [],
      rng: new SeededRng(1),
    });
    expect(resRightFusion.finalMult).toBeCloseTo(3 * 1.8 * 1.48, 4); // 3 * 1.8 * 1.48

    // 2. scoringContainsElement：伴随弃置霜牌不白嫖，成牌含霜才触发
    const pairWithUnscoredFrost = evaluateHand([
      makeCard('e5a', 'ember', 5),
      makeCard('e5b', 'ember', 5),
      makeCard('f2', 'frost', 2), // 非成牌
    ]);
    const resNoFreeload = scoreHand(pairWithUnscoredFrost, {
      wicks: [{ id: 'w_strict_ice_crack', sect: 'frost', stacks: 0 }],
      wickCatalog: patchCatalog,
      heldCards: [],
      rng: new SeededRng(2),
    });
    expect(resNoFreeload.spellModifiers.frozenTargetDamageMult).toBe(1);

    // 3. maxHandSizeAfterCast + minScoringCards：单张散牌打空不触发，2 张对子打空触发，留 1 张手牌不触发
    const soloEmpty = scoreHand(evaluateHand([makeCard('e9', 'ember', 9)]), {
      wicks: [{ id: 'w_strict_snapped', sect: 'ember', stacks: 0 }],
      wickCatalog: patchCatalog,
      heldCards: [],
      rng: new SeededRng(3),
    });
    expect(soloEmpty.finalMult).toBe(1); // 仅 1 张成牌，拦截 1+E 散牌永动

    const pairEmpty = scoreHand(
      evaluateHand([makeCard('e6', 'ember', 6), makeCard('f6', 'frost', 6)]),
      {
        wicks: [{ id: 'w_strict_snapped', sect: 'ember', stacks: 0 }],
        wickCatalog: patchCatalog,
        heldCards: [],
        rng: new SeededRng(3),
      },
    );
    expect(pairEmpty.finalMult).toBeCloseTo(2 * 3 * 1.1, 4); // 2 * 3 * 1.1 = 6.6

    const pairWithLeftover = scoreHand(
      evaluateHand([makeCard('e6', 'ember', 6), makeCard('f6', 'frost', 6)]),
      {
        wicks: [{ id: 'w_strict_snapped', sect: 'ember', stacks: 0 }],
        wickCatalog: patchCatalog,
        heldCards: [makeCard('left', 'shadow', 3)],
        rng: new SeededRng(3),
      },
    );
    expect(pairWithLeftover.finalMult).toBeCloseTo(2 * 1.1, 4); // 手牌未清空，不触发

    // 4. per_stack.max 硬上限：stacks=500 严格封顶为 1 + 2.0 = ×3.0，再经 1 张散牌 ×0.30 = 0.9 保底至 1
    const resCapped = scoreHand(evaluateHand([makeCard('e10', 'ember', 10)]), {
      wicks: [{ id: 'w_capped_lotus', sect: 'ember', stacks: 500 }],
      wickCatalog: patchCatalog,
      heldCards: [],
      rng: new SeededRng(4),
    });
    const lotusStep = resCapped.steps.find((s) => s.sourceId === 'w_capped_lotus');
    expect(lotusStep?.xMult).toBeCloseTo(3, 4);
    expect(resCapped.finalMult).toBe(1);
    assertStepsReplayConsistent(resCapped);
  });

  it('DEFAULT_HAND_BASE_STATS 与 src/data/hands.ts 数值 100% 一致，且 formatScoreBreakdown 输出可读流水', () => {
    for (const ht of HAND_TYPES_ASCENDING) {
      expect(DEFAULT_HAND_BASE_STATS[ht]).toMatchObject({
        handType: HAND_BASE_STATS[ht].handType,
        baseChips: HAND_BASE_STATS[ht].baseChips,
        baseMult: HAND_BASE_STATS[ht].baseMult,
        chipsPerLevel: HAND_BASE_STATS[ht].chipsPerLevel,
        multPerLevel: HAND_BASE_STATS[ht].multPerLevel,
      });
      if (HAND_BASE_STATS[ht].handPowerMult !== undefined) {
        expect(DEFAULT_HAND_BASE_STATS[ht].handPowerMult).toBe(HAND_BASE_STATS[ht].handPowerMult);
      }
    }

    const res = scoreHand(
      evaluateHand([makeCard('e5', 'ember', 5, 'gold_wax'), makeCard('f5', 'frost', 5, 'glaze')]),
      {
        wicks: [{ id: 'wick_ember_remnant', sect: 'ember', stacks: 0 }],
        wickCatalog: TEST_WICK_CATALOG,
        heldCards: [],
        rng: new SeededRng(77),
      },
    );
    const formatted = formatScoreBreakdown(res);
    expect(formatted).toContain('[pair]');
    expect(formatted).toContain('最终相乘');
    expect(formatted).toContain(`= ${res.finalScore}`);
    expect(formatted.split('\n').length).toBe(res.steps.length + 1);
  });

  it('防 Bug 红线：单件灯芯若 secondarySect === sect，严格去重只计 1 次，绝不计两次', () => {
    const badTwin: WickState = {
      id: 'w_bad',
      sect: 'ember',
      secondarySect: 'ember',
      stacks: 0,
    };

    expect(getWickSects(badTwin)).toEqual(['ember']);
    expect(countTwinWicks([badTwin])).toBe(0);
    expect(countEquippedSects([badTwin]).ember).toBe(1);

    // 只装 1 件自反并蒂烬灯芯，绝不能激活 2 烬门派共鸣！
    const res = scoreHand(evaluateHand([makeCard('c1', 'ember', 5)]), {
      wicks: [badTwin],
      wickCatalog: {},
      sectCatalog: TEST_SECT_CATALOG,
      heldCards: [],
      rng: new SeededRng(102),
    });
    expect(res.activeSectBonuses).toHaveLength(0);
    expect(res.finalMult).toBe(1);
  });

  it('P1-3 防白嫖：per_distinct_sect 仅统计灯芯主门派 wick.sect，禁止借并蒂 3 槽白嫖百家灯 5 门派', () => {
    // 1 件杂家灯芯带上并蒂影门 -> 仅统计主门派 misc (1 个门派，+3 倍率)，不把副门派 shadow 算作第 2 门派
    const wicks: WickState[] = [
      { id: 'wick_distinct_sect_banner', sect: 'misc', secondarySect: 'shadow', stacks: 0 },
    ];
    const res = scoreHand(evaluateHand([makeCard('c1', 'ember', 5)]), {
      wicks,
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng(103),
    });
    expect(res.finalMult).toBeCloseTo((1 + 1 * 3) * 0.3, 4);
    assertStepsReplayConsistent(res);

    // 实战「百家灯」回归：1 百家灯 (misc) + 2 互斥并蒂 (ember+frost, thunder+shadow) 只计 3 门派，必须真 5 槽异门才吃满 5 门派！
    const hundredCatalog: Readonly<Record<string, WickDefinition>> = {
      wick_hundred_schools: {
        id: 'wick_hundred_schools',
        name: '百家灯',
        sect: 'misc',
        rarity: 'legendary',
        category: 'mul_mult',
        price: 44,
        shortEffect: '5槽内每门派 +0.35×',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            dynamic: { kind: 'per_distinct_sect', mulMultStep: 0.35 },
          },
        ],
      },
    };
    const pairEv = evaluateHand([makeCard('p1', 'ember', 6), makeCard('p2', 'frost', 6)]);
    const threeSlotsTwoTwins = scoreHand(pairEv, {
      wicks: [
        { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      ],
      wickCatalog: hundredCatalog,
      heldCards: [],
      rng: new SeededRng(104),
    });
    const hsStep3 = threeSlotsTwoTwins.steps.find((s) => s.sourceId === 'wick_hundred_schools');
    expect(hsStep3?.xMult).toBeCloseTo(1 + 3 * 0.35, 6); // 仅 3 门派 (×2.05)，绝非 5 门派 (×2.75)
    assertStepsReplayConsistent(threeSlotsTwoTwins);

    const fiveDistinctPrimary = scoreHand(pairEv, {
      wicks: [
        { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
        { id: 'w_e', sect: 'ember', stacks: 0 },
        { id: 'w_f', sect: 'frost', stacks: 0 },
        { id: 'w_t', sect: 'thunder', stacks: 0 },
        { id: 'w_s', sect: 'shadow', stacks: 0 },
      ],
      wickCatalog: hundredCatalog,
      heldCards: [],
      rng: new SeededRng(104),
    });
    const hsStep5 = fiveDistinctPrimary.steps.find((s) => s.sourceId === 'wick_hundred_schools');
    expect(hsStep5?.xMult).toBeCloseTo(1 + 5 * 0.35, 6); // 真 5 门派吃满 ×2.75
    assertStepsReplayConsistent(fiveDistinctPrimary);
  });

  it('P0-1 闭环：青瓷脆 on_card_shatter 碎裂即加 +25 墨滴进 inkDropDelta；5 杂基石令全牌型临时等级 +1', () => {
    // 1. 青瓷脆 on_card_shatter：构造强制碎裂 RNG（chance -> true）验证每碎 1 张琉璃牌 inkDropDelta +25
    const celadonCatalog: Readonly<Record<string, WickDefinition>> = {
      wick_celadon_glaze: {
        id: 'wick_celadon_glaze',
        name: '青瓷脆',
        sect: 'frost',
        rarity: 'uncommon',
        category: 'economy',
        price: 24,
        shortEffect: '琉璃牌×1.15，碎裂+25墨',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_card_scored',
            condition: { cardSeals: ['glaze'] },
            mulMult: 1.15,
          },
        ],
        eventHooks: [
          {
            event: 'on_card_shatter',
            effect: 'gain_ink',
            params: { amount: 25 },
          },
        ],
      },
    };
    const alwaysShatterRng = {
      ...new SeededRng(1),
      next: () => 0,
      nextInt: (min: number) => min,
      nextFloat: (min: number) => min,
      chance: () => true,
      pick: <T>(arr: readonly T[]) => arr[0]!,
      shuffle: <T>(arr: T[]) => arr,
      getState: () => 1,
      setState: () => {},
    };
    const glazePair = evaluateHand([
      makeCard('gz1', 'frost', 7, 'glaze'),
      makeCard('gz2', 'ember', 7, 'glaze'),
    ]);
    const resShatter = scoreHand(glazePair, {
      wicks: [{ id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 }],
      wickCatalog: celadonCatalog,
      heldCards: [],
      totalDeckSize: 40,
      rng: alwaysShatterRng,
    });
    expect(resShatter.shatteredCardIds).toEqual(['gz1', 'gz2']);
    expect(resShatter.inkDropDelta).toBe(50); // 2 张琉璃碎裂 × 25 墨滴
    assertStepsReplayConsistent(resShatter);

    // 牌组 <= 5 免疫碎裂时，inkDropDelta 必须为 0
    const resSafe = scoreHand(glazePair, {
      wicks: [{ id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 }],
      wickCatalog: celadonCatalog,
      heldCards: [],
      totalDeckSize: MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
      rng: alwaysShatterRng,
    });
    expect(resSafe.shatteredCardIds).toHaveLength(0);
    expect(resSafe.inkDropDelta).toBe(0);

    // 2. 5 杂基石「墨海通玄」：5 件杂家灯芯在 scoreHand 中为任意牌型临时 +1 级
    const straightEv = evaluateHand([
      makeCard('s2', 'ember', 2),
      makeCard('s3', 'frost', 3),
      makeCard('s4', 'thunder', 4),
      makeCard('s5', 'shadow', 5),
      makeCard('s6', 'ember', 6),
    ]);
    const fourMiscWicks: WickState[] = [
      { id: 'm1', sect: 'misc', stacks: 0 },
      { id: 'm2', sect: 'misc', stacks: 0 },
      { id: 'm3', sect: 'misc', stacks: 0 },
      { id: 'm4', sect: 'misc', stacks: 0 },
    ];
    const fiveMiscWicks: WickState[] = [
      ...fourMiscWicks,
      { id: 'm5', sect: 'misc', stacks: 0 },
    ];
    const res4Misc = scoreHand(straightEv, {
      wicks: fourMiscWicks,
      wickCatalog: {},
      sectCatalog: TEST_SECT_CATALOG,
      heldCards: [],
      rng: new SeededRng(501),
    });
    const res5Misc = scoreHand(straightEv, {
      wicks: fiveMiscWicks,
      wickCatalog: {},
      sectCatalog: TEST_SECT_CATALOG,
      heldCards: [],
      rng: new SeededRng(501),
    });
    // Lv.1 straight = 48 筹 / 5 倍；5 杂 +1 级后 = (48+38=86) 筹 / (5+4=9) 倍
    expect(res4Misc.baseChips).toBe(DEFAULT_HAND_BASE_STATS.straight.baseChips);
    expect(res4Misc.baseMult).toBe(DEFAULT_HAND_BASE_STATS.straight.baseMult);
    expect(res5Misc.baseChips).toBe(
      DEFAULT_HAND_BASE_STATS.straight.baseChips + DEFAULT_HAND_BASE_STATS.straight.chipsPerLevel,
    );
    expect(res5Misc.baseMult).toBe(
      DEFAULT_HAND_BASE_STATS.straight.baseMult + DEFAULT_HAND_BASE_STATS.straight.multPerLevel,
    );
    assertStepsReplayConsistent(res5Misc);

    // P2-2 对齐 viewModels：若 sectCatalog.misc 未定义 5 档（requiredCount === 5），5 杂灯芯不触发临时 +1 级
    const sectCatalogWithoutMiscTier5: Readonly<Record<SectType, SectDefinition>> = {
      ...TEST_SECT_CATALOG,
      misc: {
        ...TEST_SECT_CATALOG.misc,
        tiers: TEST_SECT_CATALOG.misc.tiers.filter((t) => t.requiredCount !== 5),
      },
    };
    const res5MiscNoTier5 = scoreHand(straightEv, {
      wicks: fiveMiscWicks,
      wickCatalog: {},
      sectCatalog: sectCatalogWithoutMiscTier5,
      heldCards: [],
      rng: new SeededRng(501),
    });
    expect(res5MiscNoTier5.baseChips).toBe(DEFAULT_HAND_BASE_STATS.straight.baseChips);
    expect(res5MiscNoTier5.baseMult).toBe(DEFAULT_HAND_BASE_STATS.straight.baseMult);
    assertStepsReplayConsistent(res5MiscNoTier5);

    // 未传入 sectCatalog 时同样不触发 5 杂临时 +1 级，且 NaN missingHpPct 不污染最终得分
    const res5MiscNoCatalog = scoreHand(straightEv, {
      wicks: fiveMiscWicks,
      wickCatalog: {},
      heldCards: [],
      missingHpPct: Number.NaN,
      rng: new SeededRng(501),
    });
    expect(res5MiscNoCatalog.baseChips).toBe(DEFAULT_HAND_BASE_STATS.straight.baseChips);
    expect(res5MiscNoCatalog.baseMult).toBe(DEFAULT_HAND_BASE_STATS.straight.baseMult);
    expect(Number.isFinite(res5MiscNoCatalog.finalScore)).toBe(true);
    assertStepsReplayConsistent(res5MiscNoCatalog);
  });
});

describe('scoring — 3,000 局确定性随机属性测试 (Property-Based Testing)', () => {
  const SEALS: readonly WaxSealType[] = ['none', 'gold_wax', 'cinnabar', 'glaze', 'ink_seal'];
  const SECTS: readonly SectType[] = ['ember', 'frost', 'thunder', 'shadow', 'misc'];
  const WICK_IDS = Object.keys(TEST_WICK_CATALOG);

  it('3,000 组随机牌局、灯芯排列、并蒂、蜡封与诀谱等级全部满足核心不变量', () => {
    const genRng = new SeededRng('scoring-pbt-2026');

    for (let trial = 0; trial < 3000; trial++) {
      const playedCount = genRng.nextInt(1, 5);
      const playedCards: Card[] = [];
      for (let i = 0; i < playedCount; i++) {
        playedCards.push({
          id: `p_${trial}_${i}`,
          element: genRng.pick(ELEMENTS),
          rank: genRng.nextInt(1, 10) as Rank,
          seal: genRng.chance(0.45) ? genRng.pick(SEALS) : 'none',
        });
      }

      const heldCount = genRng.nextInt(0, 4);
      const heldCards: Card[] = [];
      for (let i = 0; i < heldCount; i++) {
        heldCards.push({
          id: `h_${trial}_${i}`,
          element: genRng.pick(ELEMENTS),
          rank: genRng.nextInt(1, 10) as Rank,
          seal: 'none',
        });
      }

      const wickCount = genRng.nextInt(0, 5);
      const wicks: WickState[] = [];
      for (let i = 0; i < wickCount; i++) {
        const id = genRng.pick(WICK_IDS);
        const def = TEST_WICK_CATALOG[id]!;
        const hasTwin = genRng.chance(0.25);
        wicks.push({
          id,
          sect: def.sect,
          ...(hasTwin ? { secondarySect: genRng.pick(SECTS) } : {}),
          stacks: genRng.nextInt(0, 12),
        });
      }

      const levels = {} as ManualLevelMap;
      for (const ht of HAND_TYPES_ASCENDING) {
        levels[ht] = genRng.nextInt(1, 8);
      }

      const evaluation = evaluateHand(playedCards);
      const totalDeckSize = genRng.nextInt(4, 45);
      const snapshotCards = JSON.stringify(playedCards);
      const snapshotWicks = JSON.stringify(wicks);

      const seed = trial * 7919 + 13;
      const ctx = {
        handLevels: levels,
        wicks,
        wickCatalog: TEST_WICK_CATALOG,
        sectCatalog: TEST_SECT_CATALOG,
        heldCards,
        totalDeckSize,
        inkDrops: genRng.nextInt(0, 300),
        burnedThisNight: genRng.nextInt(0, 10),
        thunderChainsContext: genRng.nextInt(0, 8),
        missingHpPct: genRng.nextInt(0, 90),
        nightNumber: genRng.nextInt(1, 20),
        isBossNight: genRng.chance(0.15),
        walkerId: genRng.chance(0.25) ? ('book_burner' as const) : ('lantern_bearer' as const),
      };

      // 不变量 1：确定性
      const r1 = scoreHand(evaluation, { ...ctx, rng: new SeededRng(seed) });
      const r2 = scoreHand(evaluation, { ...ctx, rng: new SeededRng(seed) });
      expect(r1).toEqual(r2);

      // 不变量 2：steps 逐步重放一致性 + 下界保护与有限性
      assertStepsReplayConsistent(r1);
      expect(Number.isFinite(r1.spellDamage)).toBe(true);
      expect(r1.spellDamage).toBeGreaterThanOrEqual(1);

      // 不变量 3：入参不可变
      expect(JSON.stringify(playedCards)).toBe(snapshotCards);
      expect(JSON.stringify(wicks)).toBe(snapshotWicks);

      // 不变量 4：琉璃防死锁，剩余总牌数绝不因碎裂跌破 5（当初始 >= 5）
      if (totalDeckSize <= MIN_DECK_SIZE_FOR_GLAZE_SHATTER) {
        expect(r1.shatteredCardIds).toHaveLength(0);
      } else {
        expect(totalDeckSize - r1.shatteredCardIds.length).toBeGreaterThanOrEqual(
          MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
        );
      }

      // 不变量 5：单调性（抽样每 10 局检验提升当前牌型诀谱等级 1 级绝不降分）
      if (trial % 10 === 0) {
        const higherLevels: ManualLevelMap = {
          ...levels,
          [evaluation.handType]: levels[evaluation.handType] + 1,
        };
        const rHigher = scoreHand(evaluation, {
          ...ctx,
          handLevels: higherLevels,
          rng: new SeededRng(seed),
        });
        expect(rHigher.finalScore).toBeGreaterThanOrEqual(r1.finalScore);
      }
    }
  });
});

describe('scoring — M2 门派招牌牌型专精 (handTypeBonus)、非成牌动态缩放与诀谱新斜率', () => {
  it('SectTierBonus.handTypeBonus：命中牌型/融合/非成牌条件时追加专精加成并输出中文 ScoreStep', () => {
    const m2SectCatalog: Readonly<Record<SectType, SectDefinition>> = {
      ...TEST_SECT_CATALOG,
      frost: {
        id: 'frost',
        name: '霜门',
        color: '#3E7C8C',
        boundElement: 'frost',
        description: '霜门同素专精',
        tiers: [
          {
            requiredCount: 2,
            label: '2霜',
            description: '含霜 +30 筹码；同元素再 ×1.35 倍率',
            addChips: 30,
            handTypeBonus: {
              handTypes: ['flush', 'straight_flush'],
              addChips: 20,
              mulMult: 1.35,
            },
          },
        ],
      },
      ember: {
        id: 'ember',
        name: '烬门',
        color: '#C8412D',
        boundElement: 'ember',
        description: '烬门祭牌专精',
        tiers: [
          {
            requiredCount: 2,
            label: '2烬',
            description: '含烬 +4 倍率；携带 ≥2 张非成牌时每张非成牌 +25 筹码且 +3 倍率',
            addMult: 4,
            handTypeBonus: {
              handTypes: ['high_card', 'pair', 'three_of_a_kind'],
              minNonScoringCards: 2,
              addChipsPerNonScoringCard: 25,
              addMult: 3,
            },
          },
        ],
      },
      misc: {
        id: 'misc',
        name: '杂家',
        color: '#6E6051',
        boundElement: null,
        description: '杂家两对/葫芦/双元融合专精',
        tiers: [
          {
            requiredCount: 2,
            label: '2杂',
            description: '两对/葫芦或任意双元融合时 +15 筹码 ×1.25 倍率',
            addMult: 2,
            handTypeBonus: {
              handTypes: ['two_pair', 'full_house'],
              requiresFusion: true,
              addChips: 15,
              mulMult: 1.25,
            },
          },
        ],
      },
    };

    const twoFrostWicks: WickState[] = [
      { id: 'wick_frost_glaze', sect: 'frost', stacks: 0 },
      { id: 'wick_frost_hold', sect: 'frost', stacks: 0 },
    ];
    // 1. 霜门打 5 霜同元素 -> 触发「霜门·同素专精」(+20 筹 ×1.35)
    const frostFlush = evaluateHand([
      makeCard('f1', 'frost', 1),
      makeCard('f3', 'frost', 3),
      makeCard('f5', 'frost', 5),
      makeCard('f7', 'frost', 7),
      makeCard('f9', 'frost', 9),
    ]);
    const flushRes = scoreHand(frostFlush, {
      wicks: twoFrostWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-frost-flush'),
    });
    const frostSpecStep = flushRes.steps.find((s) => s.sourceId === 'frost_specialty');
    expect(frostSpecStep).toBeDefined();
    expect(frostSpecStep!.label).toBe('霜门·同素专精');
    expect(frostSpecStep!.chipsDelta).toBe(20);
    expect(frostSpecStep!.xMult).toBe(1.35);
    assertStepsReplayConsistent(flushRes);

    // 2. 霜门打普通对子 -> 仅触发基础 2霜，不触发同素专精
    const frostPair = evaluateHand([makeCard('f6a', 'frost', 6), makeCard('e6b', 'ember', 6)]);
    const pairRes = scoreHand(frostPair, {
      wicks: twoFrostWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-frost-pair'),
    });
    expect(pairRes.steps.some((s) => s.sourceId === 'frost_specialty')).toBe(false);
    assertStepsReplayConsistent(pairRes);

    // 3. 杂家 requiresFusion: true 语义：非融合两对命中，任意 2+2 融合顺子亦命中，非融合单色对子不命中
    const twoMiscWicks: WickState[] = [
      { id: 'wick_misc_miser', sect: 'misc', stacks: 0 },
      { id: 'wick_misc_echo', sect: 'misc', stacks: 0 },
    ];
    const nonFusionTwoPair = evaluateHand([
      makeCard('e4', 'ember', 4),
      makeCard('f4', 'frost', 4),
      makeCard('t8', 'thunder', 8),
      makeCard('s8', 'shadow', 8),
    ]);
    expect(nonFusionTwoPair.fusionType).toBeNull();
    const miscTwoPairRes = scoreHand(nonFusionTwoPair, {
      wicks: twoMiscWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-misc-2p'),
    });
    expect(miscTwoPairRes.steps.some((s) => s.label === '杂家·融合专精')).toBe(true);
    assertStepsReplayConsistent(miscTwoPairRes);

    const fusionStraight = evaluateHand([
      makeCard('e2', 'ember', 2),
      makeCard('e3', 'ember', 3),
      makeCard('f4', 'frost', 4),
      makeCard('f5', 'frost', 5),
      makeCard('t6', 'thunder', 6),
    ]);
    expect(fusionStraight.handType).toBe('straight');
    expect(fusionStraight.fusionType).toBe('ember_frost');
    const miscFusionRes = scoreHand(fusionStraight, {
      wicks: twoMiscWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-misc-fusion'),
    });
    expect(miscFusionRes.steps.some((s) => s.label === '杂家·融合专精')).toBe(true);
    assertStepsReplayConsistent(miscFusionRes);

    // 4. 烬门 minNonScoringCards: 2 + addChipsPerNonScoringCard: 25（携 3 张非成牌得 +75 筹 +3 倍）
    const twoEmberWicks: WickState[] = [
      { id: 'wick_ember_remnant', sect: 'ember', stacks: 0 },
      { id: 'wick_ember_snapped', sect: 'ember', stacks: 0 },
    ];
    const pairWith3Junk = evaluateHand([
      makeCard('e8', 'ember', 8),
      makeCard('f8', 'frost', 8),
      makeCard('t1', 'thunder', 1),
      makeCard('s2', 'shadow', 2),
      makeCard('f3', 'frost', 3),
    ]);
    expect(pairWith3Junk.nonScoringCards).toHaveLength(3);
    const emberSacRes = scoreHand(pairWith3Junk, {
      wicks: twoEmberWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-ember-sac'),
    });
    const emberSpecStep = emberSacRes.steps.find((s) => s.sourceId === 'ember_specialty');
    expect(emberSpecStep).toBeDefined();
    expect(emberSpecStep!.chipsDelta).toBe(75);
    expect(emberSpecStep!.multDelta).toBe(3);
    assertStepsReplayConsistent(emberSacRes);

    // 仅携 1 张非成牌时不触发 minNonScoringCards: 2
    const pairWith1Junk = evaluateHand([
      makeCard('e8', 'ember', 8),
      makeCard('f8', 'frost', 8),
      makeCard('t1', 'thunder', 1),
    ]);
    const emberNoSacRes = scoreHand(pairWith1Junk, {
      wicks: twoEmberWicks,
      wickCatalog: TEST_WICK_CATALOG,
      sectCatalog: m2SectCatalog,
      heldCards: [],
      rng: new SeededRng('m2-ember-nosac'),
    });
    expect(emberNoSacRes.steps.some((s) => s.sourceId === 'ember_specialty')).toBe(false);
  });

  it('WickCondition.minNonScoringCards 与 per_non_scoring_card 动态缩放（含 max 封顶）精确生效', () => {
    const customCatalog: Readonly<Record<string, WickDefinition>> = {
      w_sac_burner: {
        id: 'w_sac_burner',
        name: '祭纸炉',
        sect: 'ember',
        rarity: 'uncommon',
        category: 'conditional',
        price: 18,
        shortEffect: '携带≥2张伴随弃牌时，每张非成牌+20筹/+3倍/×0.25（上限封顶）',
        description: '测试 minNonScoringCards 与 per_non_scoring_card',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { minNonScoringCards: 2 },
            dynamic: {
              kind: 'per_non_scoring_card',
              addChips: 20,
              addMult: 3,
              mulMultStep: 0.25,
              max: 50,
            },
          },
        ],
      },
      w_capped_mult: {
        id: 'w_capped_mult',
        name: '封顶焚芯',
        sect: 'ember',
        rarity: 'rare',
        category: 'conditional',
        price: 22,
        shortEffect: '每张非成牌 +4 倍率（封顶 +8）',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            dynamic: {
              kind: 'per_non_scoring_card',
              addMult: 4,
              max: 8,
            },
          },
        ],
      },
    };

    // 1 张高牌 + 3 张非成牌（共 4 张）-> 3 张非成牌：
    // addChips = min(3*20=60, 50) = 50；addMult = min(3*3=9, 50) = 9；mulMult = 1 + 3*0.25 = 1.75
    const eval3NonScoring = evaluateHand([
      makeCard('e9', 'ember', 9),
      makeCard('f1', 'frost', 1),
      makeCard('t2', 'thunder', 2),
      makeCard('s4', 'shadow', 4),
    ]);
    expect(eval3NonScoring.nonScoringCards).toHaveLength(3);

    const res = scoreHand(eval3NonScoring, {
      wicks: [
        { id: 'w_sac_burner', sect: 'ember', stacks: 0 },
        { id: 'w_capped_mult', sect: 'ember', stacks: 0 },
      ],
      wickCatalog: customCatalog,
      heldCards: [],
      rng: new SeededRng('m2-non-scoring-dyn'),
    });
    const sacStep = res.steps.find((s) => s.sourceId === 'w_sac_burner')!;
    expect(sacStep.chipsDelta).toBe(50); // 60 capped at 50
    expect(sacStep.multDelta).toBe(9);
    expect(sacStep.xMult).toBeCloseTo(1.75, 6);

    const capStep = res.steps.find((s) => s.sourceId === 'w_capped_mult')!;
    expect(capStep.multDelta).toBe(8); // 3*4=12 capped at 8
    assertStepsReplayConsistent(res);

    // 仅 1 张非成牌时 w_sac_burner 不满足 minNonScoringCards: 2，不触发
    const eval1NonScoring = evaluateHand([
      makeCard('e9', 'ember', 9),
      makeCard('f1', 'frost', 1),
    ]);
    const res1 = scoreHand(eval1NonScoring, {
      wicks: [{ id: 'w_sac_burner', sect: 'ember', stacks: 0 }],
      wickCatalog: customCatalog,
      heldCards: [],
      rng: new SeededRng('m2-non-scoring-miss'),
    });
    expect(res1.steps.some((s) => s.sourceId === 'w_sac_burner')).toBe(false);
  });

  it('DEFAULT_HAND_BASE_STATS 严守全 10 牌型 Lv.1 基值不变，并生效 M2.2 大牌分化成长斜率', () => {
    // Lv.1 基值严格不变
    expect(DEFAULT_HAND_BASE_STATS.high_card).toMatchObject({ baseChips: 8, baseMult: 1, chipsPerLevel: 12, multPerLevel: 1, handPowerMult: 0.3 });
    expect(DEFAULT_HAND_BASE_STATS.pair).toMatchObject({ baseChips: 16, baseMult: 2, chipsPerLevel: 14, multPerLevel: 1, handPowerMult: 1.1 });
    expect(DEFAULT_HAND_BASE_STATS.two_pair).toMatchObject({ baseChips: 26, baseMult: 3, chipsPerLevel: 32, multPerLevel: 3, handPowerMult: 1.48 });
    expect(DEFAULT_HAND_BASE_STATS.three_of_a_kind).toMatchObject({ baseChips: 34, baseMult: 3, chipsPerLevel: 30, multPerLevel: 3, handPowerMult: 1.5 });
    expect(DEFAULT_HAND_BASE_STATS.flush).toMatchObject({ baseChips: 38, baseMult: 4, chipsPerLevel: 32, multPerLevel: 3, handPowerMult: 1.52 });
    expect(DEFAULT_HAND_BASE_STATS.straight).toMatchObject({ baseChips: 48, baseMult: 5, chipsPerLevel: 38, multPerLevel: 4, handPowerMult: 1.62 });
    expect(DEFAULT_HAND_BASE_STATS.full_house).toMatchObject({ baseChips: 62, baseMult: 6, chipsPerLevel: 40, multPerLevel: 4, handPowerMult: 1.72 });
    expect(DEFAULT_HAND_BASE_STATS.four_of_a_kind).toMatchObject({ baseChips: 78, baseMult: 8, chipsPerLevel: 45, multPerLevel: 5, handPowerMult: 1.85 });
    expect(DEFAULT_HAND_BASE_STATS.straight_flush).toMatchObject({ baseChips: 105, baseMult: 10, chipsPerLevel: 55, multPerLevel: 6, handPowerMult: 2.0 });
    expect(DEFAULT_HAND_BASE_STATS.five_of_a_kind).toMatchObject({ baseChips: 125, baseMult: 12, chipsPerLevel: 60, multPerLevel: 7, handPowerMult: 2.2 });
  });

  it('牌型终乘威能系数 (handPowerMult)：散牌按 1..5 张阶梯解封 0.30→1.00、零灯芯保底 1 倍、其余牌型输出中文威能 ScoreStep', () => {
    // 1. resolveHandPowerMult 精确阶梯检验
    expect(resolveHandPowerMult('high_card', 1)).toBe(0.3);
    expect(resolveHandPowerMult('high_card', 2)).toBe(0.475);
    expect(resolveHandPowerMult('high_card', 3)).toBe(0.65);
    expect(resolveHandPowerMult('high_card', 4)).toBe(0.825);
    expect(resolveHandPowerMult('high_card', 5)).toBe(1.0);
    expect(resolveHandPowerMult('pair', 2)).toBe(1.1);
    expect(resolveHandPowerMult('two_pair', 4)).toBe(1.48);
    expect(resolveHandPowerMult('three_of_a_kind', 3)).toBe(1.5);
    expect(resolveHandPowerMult('flush', 5)).toBe(1.52);
    expect(resolveHandPowerMult('straight', 5)).toBe(1.62);
    expect(resolveHandPowerMult('full_house', 5)).toBe(1.72);
    expect(resolveHandPowerMult('four_of_a_kind', 4)).toBe(1.85);
    expect(resolveHandPowerMult('straight_flush', 5)).toBe(2.0);
    expect(resolveHandPowerMult('five_of_a_kind', 5)).toBe(2.2);

    // 2. 第 1–3 夜零灯芯 1 张散牌：1 × 0.30 -> 严格保底 1 倍，label 为「孤符力微(保底1倍)」
    const resEarlySolo = scoreHand(evaluateHand([makeCard('e9', 'ember', 9)]), {
      wicks: [],
      wickCatalog: {},
      heldCards: [],
      rng: new SeededRng('power-early-solo'),
    });
    const earlyStep = resEarlySolo.steps.find((s) => s.sourceId === 'high_card_power');
    expect(earlyStep).toBeDefined();
    expect(earlyStep!.sourceType).toBe('hand_base');
    expect(earlyStep!.label).toBe('孤符力微(保底1倍)');
    expect(earlyStep!.xMult).toBe(0.3);
    expect(earlyStep!.multAfter).toBe(1);
    expect(resEarlySolo.finalMult).toBe(1);
    expect(resEarlySolo.finalScore).toBe(17); // (8+9)*1 绝不被砍成 5
    assertStepsReplayConsistent(resEarlySolo);

    // 3. 中后期带加倍灯 (+10 倍) 的 1 张散牌 vs 5 张伴随弃置散牌：
    // 1 张：(1+10) * 0.30 = 3.3（label「孤符力微」）；5 张：(1+10) * 1.00 = 11（不触发削弱步）
    const resMidSolo = scoreHand(evaluateHand([makeCard('e9', 'ember', 9)]), {
      wicks: [{ id: 'wick_flat_add_mult', sect: 'ember', stacks: 0 }],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng('power-mid-solo'),
    });
    const midStep = resMidSolo.steps.find((s) => s.sourceId === 'high_card_power');
    expect(midStep!.label).toBe('孤符力微');
    expect(resMidSolo.finalMult).toBeCloseTo(3.3, 4);
    assertStepsReplayConsistent(resMidSolo);

    const resMidFiveHigh = scoreHand(
      evaluateHand([
        makeCard('e9', 'ember', 9),
        makeCard('f1', 'frost', 1),
        makeCard('t3', 'thunder', 3),
        makeCard('s5', 'shadow', 5),
        makeCard('f7', 'frost', 7),
      ]),
      {
        wicks: [{ id: 'wick_flat_add_mult', sect: 'ember', stacks: 0 }],
        wickCatalog: TEST_WICK_CATALOG,
        heldCards: [],
        rng: new SeededRng('power-mid-five-high'),
      },
    );
    expect(resMidFiveHigh.handType).toBe('high_card');
    expect(resMidFiveHigh.steps.some((s) => s.sourceId === 'high_card_power')).toBe(false);
    expect(resMidFiveHigh.finalMult).toBe(11);
    assertStepsReplayConsistent(resMidFiveHigh);

    // 4. 顺子在灯芯 + 门派之后结算 ×1.62「顺子威能」
    const resStraight = scoreHand(
      evaluateHand([
        makeCard('e3', 'ember', 3),
        makeCard('f4', 'frost', 4),
        makeCard('t5', 'thunder', 5),
        makeCard('s6', 'shadow', 6),
        makeCard('t7', 'thunder', 7),
      ]),
      {
        wicks: [{ id: 'wick_flat_add_mult', sect: 'ember', stacks: 0 }],
        wickCatalog: TEST_WICK_CATALOG,
        heldCards: [],
        rng: new SeededRng('power-straight'),
      },
    );
    const straightStep = resStraight.steps.find((s) => s.sourceId === 'straight_power');
    expect(straightStep).toBeDefined();
    expect(straightStep!.label).toBe('顺子威能');
    expect(straightStep!.xMult).toBe(1.62);
    expect(resStraight.finalMult).toBeCloseTo((5 + 10) * 1.62, 4);
    assertStepsReplayConsistent(resStraight);

    // 5. 牌型法术场域手感修正 (resolveHandSpellModifiers)：
    // - 省略元素参数（图鉴默认口径）与含影法术：1 张散牌 0.55× 范围 + -0.06 影吸，对子+ 随品阶递增 +0.05..+0.14 影吸；
    // - 非影法术 (includesShadowSpell: false)：不写入牌型吸血增减，避免斗场全元素消费 lifestealBonus 时误给裸装非影对子白送吸血，
    //   使非影法术的 lifestealBonus 严格只来源于无面灯芯等通用吸血灯芯
    expect(resolveHandSpellModifiers('high_card', 1)).toEqual({
      aoeRadiusMult: 0.55,
      chainBonus: -1,
      lifestealBonus: -0.06,
    });
    expect(resolveHandSpellModifiers('high_card', 1, { includesShadowSpell: false })).toEqual({
      aoeRadiusMult: 0.55,
      chainBonus: -1,
    });
    expect(resolveHandSpellModifiers('high_card', 2)).toEqual({ aoeRadiusMult: 0.775 });
    expect(resolveHandSpellModifiers('high_card', 3)).toEqual({ aoeRadiusMult: 1 });
    expect(resolveHandSpellModifiers('high_card', 5)).toEqual({ aoeRadiusMult: 1 });
    expect(resolveHandSpellModifiers('pair', 2)).toEqual({
      aoeRadiusMult: 1.32,
      lifestealBonus: 0.05,
    });
    expect(resolveHandSpellModifiers('pair', 2, { includesShadowSpell: false })).toEqual({
      aoeRadiusMult: 1.32,
    });
    expect(resolveHandSpellModifiers('two_pair', 4)).toEqual({
      aoeRadiusMult: 1.48,
      chainBonus: 1,
      lifestealBonus: 0.08,
    });
    expect(resolveHandSpellModifiers('two_pair', 4, { includesShadowSpell: false })).toEqual({
      aoeRadiusMult: 1.48,
      chainBonus: 1,
    });
    expect(resolveHandSpellModifiers('five_of_a_kind', 5)).toEqual({
      aoeRadiusMult: 1.9,
      chainBonus: 3,
      lifestealBonus: 0.14,
    });

    // 非影法术在 scoreHand 中不叠加牌型吸血（单烬散牌/主雷顺子均为 0）
    expect(resEarlySolo.spellModifiers.aoeRadiusMult).toBeCloseTo(0.55, 4);
    expect(resEarlySolo.spellModifiers.lifestealBonus).toBeCloseTo(0, 4);
    expect(resMidFiveHigh.spellModifiers.aoeRadiusMult).toBeCloseTo(1.0, 4);
    expect(resMidFiveHigh.spellModifiers.lifestealBonus).toBeCloseTo(0, 4);
    expect(resStraight.spellModifiers.aoeRadiusMult).toBeCloseTo(1.62, 4);
    expect(resStraight.spellModifiers.chainBonus).toBe(2);
    expect(resStraight.spellModifiers.lifestealBonus).toBeCloseTo(0, 4);

    // 含影法术（单影散牌 -0.06、单影对子 +0.05、烬影融合两对 +0.08）仍准确获得牌型影吸
    const resShadowSolo = scoreHand(evaluateHand([makeCard('s9', 'shadow', 9)]), {
      wicks: [],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng('power-shadow-solo'),
    });
    expect(resShadowSolo.spellModifiers.aoeRadiusMult).toBeCloseTo(0.55, 4);
    expect(resShadowSolo.spellModifiers.lifestealBonus).toBeCloseTo(-0.06, 4);

    const resShadowPair = scoreHand(
      evaluateHand([makeCard('s4', 'shadow', 4), makeCard('s4b', 'shadow', 4)]),
      {
        wicks: [],
        wickCatalog: TEST_WICK_CATALOG,
        heldCards: [],
        rng: new SeededRng('power-shadow-pair'),
      },
    );
    expect(resShadowPair.spellModifiers.lifestealBonus).toBeCloseTo(0.05, 4);

    const resEmberShadowTwoPair = scoreHand(
      evaluateHand([
        makeCard('e5', 'ember', 5),
        makeCard('e5b', 'ember', 5),
        makeCard('s8', 'shadow', 8),
        makeCard('s8b', 'shadow', 8),
      ]),
      {
        wicks: [],
        wickCatalog: TEST_WICK_CATALOG,
        heldCards: [],
        rng: new SeededRng('power-ember-shadow-twopair'),
      },
    );
    expect(resEmberShadowTwoPair.fusionType).toBe('ember_shadow');
    expect(resEmberShadowTwoPair.spellModifiers.lifestealBonus).toBeCloseTo(0.08, 4);

    // 跨色通用吸血灯芯（如无面灯芯 +0.04）在纯烬对子上精确保留 +0.04，绝不混入牌型 +0.05
    const resEmberPairWithFaceless = scoreHand(
      evaluateHand([makeCard('e6', 'ember', 6), makeCard('e6b', 'ember', 6)]),
      {
        wicks: [{ id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 }],
        wickCatalog: WICKS_BY_ID,
        heldCards: [],
        rng: new SeededRng('power-ember-pair-faceless'),
      },
    );
    expect(resEmberPairWithFaceless.primaryElement).toBe('ember');
    expect(resEmberPairWithFaceless.fusionType).toBeNull();
    expect(resEmberPairWithFaceless.spellModifiers.lifestealBonus).toBeCloseTo(0.04, 4);
  });

  it('烙印（retriggerCard）为每张朱砂成牌发出灯芯触发步，且达到 MAX_CARD_RETRIGGERS 饱和上限后不再发出冗余空步', () => {
    const cinnabarPair = evaluateHand([
      makeCard('c_cin', 'ember', 7, 'cinnabar'),
      makeCard('c_plain', 'ember', 7, 'none'),
    ]);
    const res = scoreHand(cinnabarPair, {
      wicks: [{ id: 'wick_scorch_seal', sect: 'ember', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('scorch-seal-step'),
    });
    const scorchSteps = res.steps.filter((s) => s.sourceId === 'wick_scorch_seal');
    expect(scorchSteps).toHaveLength(1);
    expect(scorchSteps[0]!.sourceType).toBe('wick');
    expect(scorchSteps[0]!.label).toBe('烙印');
    // 烙印步夹在朱砂牌首次计分与重触发计分之间
    const cinCardStepIndices = res.steps
      .map((s, idx) => (s.sourceType === 'card' && s.sourceId === 'c_cin' ? idx : -1))
      .filter((idx) => idx >= 0);
    const scorchIdx = res.steps.findIndex((s) => s.sourceId === 'wick_scorch_seal');
    expect(cinCardStepIndices).toHaveLength(2);
    expect(scorchIdx).toBeGreaterThan(cinCardStepIndices[0]!);
    expect(scorchIdx).toBeLessThan(cinCardStepIndices[1]!);
    assertStepsReplayConsistent(res);

    // 3 张重触发上限饱和验证：MAX_CARD_RETRIGGERS = 8，第 1 张(0→5) 与第 2 张(5→8) 生效，第 3 张饱和后不发出空步
    const singleCard = evaluateHand([makeCard('s_1', 'thunder', 6, 'none')]);
    const saturated = scoreHand(singleCard, {
      wicks: [
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
        { id: 'wick_retrigger_wild', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      rng: new SeededRng('retrigger-cap-steps'),
    });
    expect(saturated.steps.filter((s) => s.sourceId === 'wick_retrigger_wild')).toHaveLength(2);
    assertStepsReplayConsistent(saturated);
  });
});

describe('Track A 深度质检回归：BUG-1 预期雷链 / BUG-3a 烬门祭牌门槛 / BUG-4b 门派两段顺序 / BUG-4c 留手槽位顺序', () => {
  it('BUG-1：per_thunder_chain 在 thunderChainsContext 为 undefined/0 时自动推导预期雷链筹码，显式 >0 时严格保留精确值', () => {
    const thunderPair = evaluateHand([
      makeCard('tp1', 'thunder', 6),
      makeCard('tp2', 'thunder', 6),
    ]);
    const thunderStraight = evaluateHand([
      makeCard('ts1', 'thunder', 3),
      makeCard('ts2', 'thunder', 4),
      makeCard('ts3', 'ember', 5),
      makeCard('ts4', 'thunder', 6),
      makeCard('ts5', 'frost', 7),
    ]);
    // 3 雷：雷鸣(per_thunder_chain +14) + 惊蛰铃(chainBonus +1) + 盘龙电灯(凑 3雷 -> 3雷共鸣 chainBonus +2)
    const threeThunderWicks: WickState[] = [
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
    ];

    // 1. 雷公徒 + 3雷 + 惊蛰铃，对子(牌型 chainBonus=0)：基础3 + 雷公徒2 + 惊蛰铃1 + 3雷2 = 8 跳 -> 雷鸣 +112 筹码
    const basePairCtx = {
      wicks: threeThunderWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      walkerId: 'thunder_disciple' as const,
      heldCards: [],
      rng: new SeededRng('bug1-pair-undef'),
    };
    expect(resolveExpectedThunderChains(thunderPair, basePairCtx)).toBe(8);

    const resUndef = scoreHand(thunderPair, basePairCtx);
    const roarUndef = resUndef.steps.find((s) => s.sourceId === 'wick_thunder_roar');
    expect(roarUndef?.chipsDelta).toBe(8 * 14);
    assertStepsReplayConsistent(resUndef);

    // 2. thunderChainsContext: 0（首施 / 实时预览 / 空发重触发重置）与 undefined 表现 100% 一致
    const resZero = scoreHand(thunderPair, { ...basePairCtx, thunderChainsContext: 0 });
    const roarZero = resZero.steps.find((s) => s.sourceId === 'wick_thunder_roar');
    expect(roarZero?.chipsDelta).toBe(8 * 14);
    expect(resZero.finalScore).toBe(resUndef.finalScore);
    assertStepsReplayConsistent(resZero);

    // 3. 雷顺子(牌型 chainBonus=+2) 与 cardEngine/combatSim 口径完全对齐：3 + 2(雷公徒) + 1(惊蛰铃) + 2(3雷) + 2(顺子) = 10 跳 -> +140 筹码
    const straightCtx = { ...basePairCtx, thunderChainsContext: 0 };
    expect(resolveExpectedThunderChains(thunderStraight, straightCtx)).toBe(10);
    const resStraight = scoreHand(thunderStraight, straightCtx);
    expect(resStraight.spellModifiers.chainBonus).toBe(1 + 2 + 2);
    expect(resStraight.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(
      10 * 14,
    );
    assertStepsReplayConsistent(resStraight);

    // 4. [P0-1 严审修复] 默认实战口径忽略滞后历史 thunderChainsContext（0 / 1 / 10 严格一致无 0→1 断崖，单怪不污染雷顺子）：
    const resStaleBoss1 = scoreHand(thunderStraight, { ...basePairCtx, thunderChainsContext: 1 });
    const resStaleHigh10 = scoreHand(thunderPair, { ...basePairCtx, thunderChainsContext: 10 });
    expect(resStaleBoss1.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(
      10 * 14,
    );
    expect(resStaleBoss1.finalScore).toBe(resStraight.finalScore);
    expect(resStaleHigh10.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(
      8 * 14,
    );
    expect(resStaleHigh10.finalScore).toBe(resUndef.finalScore);

    // 5. 仅当显式启用 overrideThunderChains: true（沙盒滑条/单测手动模拟）时按显式值严格单调（0 / 1 / 4 跳）
    const resOverride0 = scoreHand(thunderPair, {
      ...basePairCtx,
      thunderChainsContext: 0,
      overrideThunderChains: true,
    });
    const resOverride1 = scoreHand(thunderPair, {
      ...basePairCtx,
      thunderChainsContext: 1,
      overrideThunderChains: true,
    });
    const resOverride4 = scoreHand(thunderPair, {
      ...basePairCtx,
      thunderChainsContext: 4,
      overrideThunderChains: true,
    });
    expect(resOverride0.steps.find((s) => s.sourceId === 'wick_thunder_roar')).toBeUndefined();
    expect(resOverride1.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(
      1 * 14,
    );
    expect(resOverride4.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(
      4 * 14,
    );
    expect(resOverride0.finalChips).toBeLessThan(resOverride1.finalChips);
    expect(resOverride1.finalChips).toBeLessThan(resOverride4.finalChips);
    const resLegacy4 = scoreHand(thunderPair, {
      wicks: [{ id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 }],
      wickCatalog: TEST_WICK_CATALOG,
      heldCards: [],
      thunderChainsContext: 4,
      overrideThunderChains: true,
      rng: new SeededRng('bug1-legacy4'),
    });
    expect(resLegacy4.steps.find((s) => s.sourceId === 'wick_thunder_roar')?.chipsDelta).toBe(40);
    assertStepsReplayConsistent(resLegacy4);

    // 6. [P0-2 & P1-3 回归] allHandBaseMultBonus (+1) 生效，且散牌无损保底 vs 削减触底标签清晰区分
    const soloHigh = evaluateHand([makeCard('hc_solo', 'ember', 7)]);
    const lv1Floor = scoreHand(soloHigh, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('hc-lv1-floor'),
    });
    const lv1Power = lv1Floor.steps.find((s) => s.sourceId === 'high_card_power');
    expect(lv1Power?.label).toBe('孤符力微(保底1倍)');
    expect(lv1Floor.finalMult).toBe(1);

    const crimsonFloor = scoreHand(soloHigh, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      allHandBaseMultBonus: 1,
      rng: new SeededRng('hc-crimson-floor'),
    });
    expect(crimsonFloor.baseMult).toBe(2);
    const crimsonPower = crimsonFloor.steps.find((s) => s.sourceId === 'high_card_power');
    expect(crimsonPower?.label).toBe('孤符力微(削减至保底1倍)');
    expect(crimsonFloor.finalMult).toBe(1);
    assertStepsReplayConsistent(crimsonFloor);

    const pairCrimson = scoreHand(thunderPair, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      allHandBaseMultBonus: 1,
      rng: new SeededRng('pair-crimson'),
    });
    expect(pairCrimson.baseMult).toBe(3); // pair 原 2 + 赤月焚纸 1 = 3
    assertStepsReplayConsistent(pairCrimson);
  });

  it('BUG-3a：SECTS.ember 2烬/3烬招牌专精屏蔽 1 张单甩与 2 张散牌，3 张祭牌(≥2弃牌)与两对正常触发', () => {
    const twoEmberWicks: WickState[] = [
      { id: 'w_e1', sect: 'ember', stacks: 0 },
      { id: 'w_e2', sect: 'ember', stacks: 0 },
    ];
    const threeEmberWicks: WickState[] = [
      ...twoEmberWicks,
      { id: 'w_e3', sect: 'ember', stacks: 0 },
    ];

    const solo1 = evaluateHand([makeCard('e10', 'ember', 10)]);
    const twoCardHigh = evaluateHand([makeCard('e10', 'ember', 10), makeCard('f2', 'frost', 2)]);
    const threeCardSac = evaluateHand([
      makeCard('e10', 'ember', 10),
      makeCard('f2', 'frost', 2),
      makeCard('t3', 'thunder', 3),
    ]);
    const emberTwoPair = evaluateHand([
      makeCard('e5', 'ember', 5),
      makeCard('f5', 'frost', 5),
      makeCard('e8', 'ember', 8),
      makeCard('f8', 'frost', 8),
    ]);

    for (const [label, wicks, expectedSpecMult] of [
      ['2烬', twoEmberWicks, 4],
      ['3烬', threeEmberWicks, 10],
    ] as const) {
      // 单出 1 张烬牌（0 弃牌）：绝不触发 ember_specialty
      const r1 = scoreHand(solo1, {
        wicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`bug3a-solo1-${label}`),
      });
      expect(r1.steps.some((s) => s.sourceId === 'ember_specialty')).toBe(false);
      assertStepsReplayConsistent(r1);

      // 2 张散牌（仅 1 张弃牌 < 2）：绝不触发 ember_specialty
      const r2 = scoreHand(twoCardHigh, {
        wicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`bug3a-2card-${label}`),
      });
      expect(r2.steps.some((s) => s.sourceId === 'ember_specialty')).toBe(false);
      assertStepsReplayConsistent(r2);

      // 3 张散牌（1 成牌 + 2 伴随弃牌 >= 2）：正常触发 ember_specialty (+expectedSpecMult 倍, +30 筹)
      const r3 = scoreHand(threeCardSac, {
        wicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`bug3a-3card-${label}`),
      });
      const sacStep = r3.steps.find((s) => s.sourceId === 'ember_specialty');
      expect(sacStep).toBeDefined();
      expect(sacStep!.multDelta).toBe(expectedSpecMult);
      expect(sacStep!.chipsDelta).toBe(30);
      assertStepsReplayConsistent(r3);

      // 两对（0 非成牌）：不受伴随弃牌门槛限制，正常触发 ember_specialty (+expectedSpecMult 倍)
      const rTp = scoreHand(emberTwoPair, {
        wicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`bug3a-2p-${label}`),
      });
      const tpStep = rTp.steps.find((s) => s.sourceId === 'ember_specialty');
      expect(tpStep).toBeDefined();
      expect(tpStep!.multDelta).toBe(expectedSpecMult);
      assertStepsReplayConsistent(rTp);
    }
  });

  it('BUG-4b：门派共鸣两段式结算，2杂(+3倍) 严格先于 3影(×1.35) 结算，双混合门派全平加先于全乘算', () => {
    const shadowPair = evaluateHand([
      makeCard('s7a', 'shadow', 7),
      makeCard('s7b', 'shadow', 7),
    ]);
    // 2杂(+20筹,+3倍) + 3影(×1.35)
    const wicks2Misc3Shadow: WickState[] = [
      { id: 'm1', sect: 'misc', stacks: 0 },
      { id: 'm2', sect: 'misc', stacks: 0 },
      { id: 'sh1', sect: 'shadow', stacks: 0 },
      { id: 'sh2', sect: 'shadow', stacks: 0 },
      { id: 'sh3', sect: 'shadow', stacks: 0 },
    ];
    const res = scoreHand(shadowPair, {
      wicks: wicks2Misc3Shadow,
      wickCatalog: {},
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bug4b-misc-shadow'),
    });
    const miscIdx = res.steps.findIndex((s) => s.sourceType === 'sect' && s.sourceId === 'misc');
    const shadowIdx = res.steps.findIndex(
      (s) => s.sourceType === 'sect' && s.sourceId === 'shadow',
    );
    expect(miscIdx).toBeGreaterThan(-1);
    expect(shadowIdx).toBeGreaterThan(miscIdx);
    // pair 基础 2 倍 -> 2杂 +3 = 5 -> 3影 ×1.54 = 7.7 -> 对子威能 ×1.10 = 8.47（若倒序则是 (2*1.54+3)*1.10 = 6.688）
    expect(res.finalMult).toBeCloseTo((2 + 3) * 1.54 * 1.1, 4);
    assertStepsReplayConsistent(res);

    // 3烬(+8倍, ×1.25) + 3杂(+45筹, +6倍, ×1.2) 跨门派平加+乘区并存（仅靠自定义 6 槽测试）：
    // 全平加 (2 + 8 + 6 = 16) 严格先于全乘区 (×1.25 × 1.2 = ×1.5) -> 24 -> 对子 ×1.1 = 26.4
    const emberPair = evaluateHand([makeCard('e6a', 'ember', 6), makeCard('e6b', 'ember', 6)]);
    const resBothHybrid = scoreHand(emberPair, {
      wicks: [
        { id: 'e1', sect: 'ember', stacks: 0 },
        { id: 'e2', sect: 'ember', stacks: 0 },
        { id: 'e3', sect: 'ember', stacks: 0 },
        { id: 'm1', sect: 'misc', stacks: 0 },
        { id: 'm2', sect: 'misc', stacks: 0 },
        { id: 'm3', sect: 'misc', stacks: 0 },
      ],
      wickCatalog: {},
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bug4b-both-hybrid'),
    });
    expect(resBothHybrid.finalMult).toBeCloseTo((2 + 8 + 6) * 1.25 * 1.2 * 1.1, 4);
    assertStepsReplayConsistent(resBothHybrid);

    // 合法 5 槽构筑「3杂(+45筹, +6倍, ×1.2) + 2影(×1.24)」：
    // 2影在枚举序排在3杂前，仍须保证 3杂平加(+6倍) 先于 2影(×1.24) 与 3杂(×1.2) 结算，且 2影不产生冗余空 step
    const res3Misc2Shadow = scoreHand(shadowPair, {
      wicks: [
        { id: 'm1', sect: 'misc', stacks: 0 },
        { id: 'm2', sect: 'misc', stacks: 0 },
        { id: 'm3', sect: 'misc', stacks: 0 },
        { id: 'sh1', sect: 'shadow', stacks: 0 },
        { id: 'sh2', sect: 'shadow', stacks: 0 },
      ],
      wickCatalog: {},
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bug4b-3misc-2shadow'),
    });
    const miscFlatIdx = res3Misc2Shadow.steps.findIndex(
      (s) => s.sourceType === 'sect' && s.sourceId === 'misc' && s.multDelta === 6,
    );
    const shadowMulSteps = res3Misc2Shadow.steps.filter(
      (s) => s.sourceType === 'sect' && s.sourceId === 'shadow',
    );
    const shadowMulIdx = res3Misc2Shadow.steps.findIndex(
      (s) => s.sourceType === 'sect' && s.sourceId === 'shadow' && s.xMult === 1.24,
    );
    const miscMulIdx = res3Misc2Shadow.steps.findIndex(
      (s) => s.sourceType === 'sect' && s.sourceId === 'misc' && s.xMult === 1.2,
    );
    expect(miscFlatIdx).toBeGreaterThan(-1);
    expect(shadowMulSteps).toHaveLength(1); // 2影保持单条干净乘算步，零冗余空步
    expect(shadowMulIdx).toBeGreaterThan(miscFlatIdx);
    expect(miscMulIdx).toBeGreaterThan(shadowMulIdx);
    // (2 + 6) * 1.24 * 1.2 * 1.1 = 13.0944（旧 bug 漏拆会落成 (2*1.24+6)*1.2*1.1 = 11.1936，少算 14.5%）
    expect(res3Misc2Shadow.finalMult).toBeCloseTo((2 + 6) * 1.24 * 1.2 * 1.1, 4);
    assertStepsReplayConsistent(res3Misc2Shadow);
  });

  it('BUG-4c：on_held_card 按槽位 0..N-1 外层 × heldCards 内层结算，[藏霜袖, 玄冰魄] 严格优于反序', () => {
    const pairEv = evaluateHand([makeCard('e5a', 'ember', 5), makeCard('e5b', 'ember', 5)]);
    const twoHeldFrost = [makeCard('hf1', 'frost', 4), makeCard('hf2', 'frost', 8)];

    // 藏霜袖：每留 1 霜 +4 倍；玄冰魄：每留 1 霜 ×1.25 倍
    const sleeveLeft = scoreHand(pairEv, {
      wicks: [
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      ],
      wickCatalog: WICKS_BY_ID,
      heldCards: twoHeldFrost,
      rng: new SeededRng('bug4c-order-good'),
    });
    const rimeLeft = scoreHand(pairEv, {
      wicks: [
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ],
      wickCatalog: WICKS_BY_ID,
      heldCards: twoHeldFrost,
      rng: new SeededRng('bug4c-order-bad'),
    });

    // 正序 [藏霜袖, 玄冰魄]：先完结 2 张霜牌 (+4 +4 -> 2+8=10)，再连乘 2 次 ×1.25 (=15.625)，最后对子威能 ×1.10 (=17.1875)
    expect(sleeveLeft.finalMult).toBeCloseTo((2 + 4 + 4) * 1.25 * 1.25 * 1.1, 4);
    // 反序 [玄冰魄, 藏霜袖]：先连乘 (2 * 1.25 * 1.25 = 3.125)，再加 8 (=11.125)，最后对子威能 ×1.10 (=12.2375)
    expect(rimeLeft.finalMult).toBeCloseTo((2 * 1.25 * 1.25 + 4 + 4) * 1.1, 4);
    expect(sleeveLeft.finalScore).toBeGreaterThan(rimeLeft.finalScore);

    // 验证步骤顺序：正序下所有藏霜袖步均在所有玄冰魄步之前
    const sleeveIndices = sleeveLeft.steps
      .map((s, idx) => (s.sourceId === 'wick_frozen_sleeve' ? idx : -1))
      .filter((idx) => idx >= 0);
    const rimeIndices = sleeveLeft.steps
      .map((s, idx) => (s.sourceId === 'wick_eternal_rime' ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(sleeveIndices).toHaveLength(2);
    expect(rimeIndices).toHaveLength(2);
    expect(Math.max(...sleeveIndices)).toBeLessThan(Math.min(...rimeIndices));
    assertStepsReplayConsistent(sleeveLeft);
    assertStepsReplayConsistent(rimeLeft);
  });

  it('独立严审红测 #2：resolveExpectedThunderChains() 非雷法术返回 0，含逐牌重触发与 [-8, 24] chainBonus 钳位对齐', () => {
    // 1. 非雷纯霜对子 + 雷公徒：不触发雷法术 -> 预期雷链严格为 0
    const frostPair = evaluateHand([makeCard('f5a', 'frost', 5), makeCard('f5b', 'frost', 5)]);
    const zeroChains = resolveExpectedThunderChains(frostPair, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      walkerId: 'thunder_disciple',
      rng: new SeededRng('audit-f2-non-thunder'),
    });
    expect(zeroChains).toBe(0);

    // 2. 朱砂雷牌 + 烙印(重触发+1) + 逐牌雷链(+2) + 雷鸣(+14筹/跳)：
    //    cinnabar 雷牌结算 2 次(+4) + 普通雷牌 1 次(+2) -> chainBonus = 6 -> 预期 3 + 6 = 9 跳 -> 雷鸣 +126 筹
    const customCat: Readonly<Record<string, WickDefinition>> = {
      ...WICKS_BY_ID,
      w_card_chain: {
        id: 'w_card_chain',
        name: '逐牌引雷',
        sect: 'thunder',
        rarity: 'uncommon',
        category: 'conditional',
        price: 20,
        shortEffect: '每雷牌+2跳',
        description: '测试逐牌重触发雷链',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_card_scored',
            condition: { cardElements: ['thunder'] },
            spellModifier: { chainBonus: 2 },
          },
        ],
      },
      w_huge_chain: {
        id: 'w_huge_chain',
        name: '超限引雷',
        sect: 'thunder',
        rarity: 'rare',
        category: 'conditional',
        price: 30,
        shortEffect: '雷+40跳',
        description: '测试 chainBonus 上限 24 钳位',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { spellElements: ['thunder'] },
            spellModifier: { chainBonus: 40 },
          },
        ],
      },
    };
    const thunderPair = evaluateHand([
      makeCard('t5a', 'thunder', 5, 'cinnabar'),
      makeCard('t5b', 'thunder', 5),
    ]);
    const resRetrig = scoreHand(thunderPair, {
      wicks: [
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
        { id: 'w_card_chain', sect: 'thunder', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: customCat,
      heldCards: [],
      rng: new SeededRng('audit-f2-retrig'),
    });
    expect(resRetrig.spellModifiers.chainBonus).toBe(6);
    const roarStep = resRetrig.steps.find((s) => s.sourceId === 'wick_thunder_roar');
    expect(roarStep).toBeDefined();
    expect(roarStep!.chipsDelta).toBe(9 * 14);
    assertStepsReplayConsistent(resRetrig);

    // 3. chainBonus 超出 MAX_SPELL_CHAIN_BONUS(24) 时预期雷链同样受 24 钳位（3 + 24 = 27 跳）
    const clampedChains = resolveExpectedThunderChains(thunderPair, {
      wicks: [{ id: 'w_huge_chain', sect: 'thunder', stacks: 0 }],
      wickCatalog: customCat,
      heldCards: [],
      rng: new SeededRng('audit-f2-clamp'),
    });
    expect(clampedChains).toBe(27);
  });

  it('独立严审红测 #3：Phase 6 门派专精平加倍率（如 2烬+4 / 5烬+20）严格先于基础/跨门乘算倍率结算', () => {
    // 1. 单门 5烬（基础 +14倍 ×2.1，专精两对 +20倍）打出两对（基础 3 倍，两对威能 ×1.48）：
    //    全平加先于乘区 -> (3 + 14 + 20) * 2.1 * 1.48 = 114.996
    const emberTwoPair = evaluateHand([
      makeCard('e5', 'ember', 5),
      makeCard('f5', 'frost', 5),
      makeCard('e8', 'ember', 8),
      makeCard('f8', 'frost', 8),
    ]);
    const res5Ember = scoreHand(emberTwoPair, {
      wicks: [
        { id: 'e1', sect: 'ember', stacks: 0 },
        { id: 'e2', sect: 'ember', stacks: 0 },
        { id: 'e3', sect: 'ember', stacks: 0 },
        { id: 'e4', sect: 'ember', stacks: 0 },
        { id: 'e5', sect: 'ember', stacks: 0 },
      ],
      wickCatalog: {},
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('audit-f3-5ember'),
    });
    expect(res5Ember.finalMult).toBeCloseTo((3 + 14 + 20) * 2.1 * 1.48, 4);
    assertStepsReplayConsistent(res5Ember);

    // 2. 双门 2烬（基础 +4倍，专精 +4倍）+ 2影（基础 ×1.24）打出冥烬两对：
    //    全平加先于乘区 -> (3 + 4 + 4) * 1.24 * 1.48 = 20.1872
    const esTwoPair = evaluateHand([
      makeCard('e5', 'ember', 5),
      makeCard('s5', 'shadow', 5),
      makeCard('e8', 'ember', 8),
      makeCard('s8', 'shadow', 8),
    ]);
    const res2E2S = scoreHand(esTwoPair, {
      wicks: [
        { id: 'e1', sect: 'ember', stacks: 0 },
        { id: 's1', sect: 'shadow', stacks: 0 },
        { id: 'es1', sect: 'ember', secondarySect: 'shadow', stacks: 0 },
      ],
      wickCatalog: {},
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('audit-f3-2e2s'),
    });
    expect(res2E2S.finalMult).toBeCloseTo((3 + 4 + 4) * 1.24 * 1.48, 4);
    assertStepsReplayConsistent(res2E2S);
  });

  it('5 门派终极基石接线（对齐 7ab911b SpellModifiers）：仅 5 档且满足元素绑定时精准点亮，3 档/异色/杂家零泄漏，重触发零冗余 step', () => {
    const cases: readonly {
      readonly sect: 'ember' | 'frost' | 'thunder' | 'shadow';
      readonly offElement: 'ember' | 'frost' | 'thunder' | 'shadow';
      readonly key:
        | 'emberDetonateKeystone'
        | 'frostShatterKeystone'
        | 'thunderBounceKeystone'
        | 'shadowOvercritKeystone';
    }[] = [
      { sect: 'ember', offElement: 'frost', key: 'emberDetonateKeystone' },
      { sect: 'frost', offElement: 'ember', key: 'frostShatterKeystone' },
      { sect: 'thunder', offElement: 'shadow', key: 'thunderBounceKeystone' },
      { sect: 'shadow', offElement: 'thunder', key: 'shadowOvercritKeystone' },
    ];
    const allKeys = [
      'emberDetonateKeystone',
      'frostShatterKeystone',
      'thunderBounceKeystone',
      'shadowOvercritKeystone',
    ] as const;

    for (const c of cases) {
      const fiveWicks: WickState[] = Array.from({ length: 5 }, (_, i) => ({
        id: `t5_${c.sect}_${i}`,
        sect: c.sect,
        stacks: 0,
      }));
      const threeWicks = fiveWicks.slice(0, 3);

      const matchingPair = evaluateHand([
        makeCard(`m1_${c.sect}`, c.sect, 7),
        makeCard(`m2_${c.sect}`, c.sect, 7),
      ]);
      const offPair = evaluateHand([
        makeCard(`o1_${c.sect}`, c.offElement, 7),
        makeCard(`o2_${c.sect}`, c.offElement, 7),
      ]);

      // 1. 5 档 + 本元素成牌 -> 仅对应基石为 true，其余 3 项为 undefined
      const res5 = scoreHand(matchingPair, {
        wicks: fiveWicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`t5-match-${c.sect}`),
      });
      for (const k of allKeys) {
        expect(res5.spellModifiers[k]).toBe(k === c.key ? true : undefined);
      }
      assertStepsReplayConsistent(res5);

      // 2. 3 档 + 本元素成牌 -> 全部基石为 undefined
      const res3 = scoreHand(matchingPair, {
        wicks: threeWicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`t3-match-${c.sect}`),
      });
      for (const k of allKeys) {
        expect(res3.spellModifiers[k]).toBeUndefined();
      }

      // 3. 5 档 + 异元素成牌（不满足 boundElement）-> 全部基石为 undefined，杜绝白嫖
      const resOff = scoreHand(offPair, {
        wicks: fiveWicks,
        wickCatalog: {},
        sectCatalog: REAL_SECTS,
        heldCards: [],
        rng: new SeededRng(`t5-off-${c.sect}`),
      });
      for (const k of allKeys) {
        expect(resOff.spellModifiers[k]).toBeUndefined();
      }
    }

    // 4. 逐牌重触发幂等性：仅首次 undefined -> true 记入 1 条 step，后续同开关不产生空 step
    const customCat: Record<string, WickDefinition> = {
      w_test_keystone_card: {
        id: 'w_test_keystone_card',
        name: '测试基石逐牌',
        sect: 'ember',
        rarity: 'rare',
        category: 'conditional',
        price: 30,
        shortEffect: '测试',
        description: '测试基石逐牌幂等',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_card_scored',
            spellModifier: { emberDetonateKeystone: true },
          },
        ],
      },
    };
    const resIdem = scoreHand(
      evaluateHand([makeCard('ik1', 'ember', 6), makeCard('ik2', 'ember', 6)]),
      {
        wicks: [{ id: 'w_test_keystone_card', sect: 'ember', stacks: 0 }],
        wickCatalog: customCat,
        heldCards: [],
        rng: new SeededRng('t5-idempotent'),
      },
    );
    expect(resIdem.spellModifiers.emberDetonateKeystone).toBe(true);
    expect(resIdem.steps.filter((s) => s.sourceId === 'w_test_keystone_card')).toHaveLength(1);
  });

  it('§18 稀有组合护栏：玄冰魄 on_held_card 单次施放严守 6 张上限、盘龙电灯严守 +600 筹上限，且 on_held_card chainBonus 同步受限', () => {
    const frostPair = evaluateHand([makeCard('fp1', 'frost', 9), makeCard('fp2', 'frost', 9)]);
    const held4 = Array.from({ length: 4 }, (_, i) => makeCard(`hf4_${i}`, 'frost', (i + 1) as Rank));
    const held6 = Array.from({ length: 6 }, (_, i) => makeCard(`hf6_${i}`, 'frost', (i + 1) as Rank));
    const held10 = Array.from({ length: 10 }, (_, i) =>
      makeCard(`hf10_${i}`, 'frost', ((i % 10) + 1) as Rank),
    );

    const rime4 = scoreHand(frostPair, {
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: held4,
      rng: new SeededRng('rime-cap-4'),
    });
    const rime6 = scoreHand(frostPair, {
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: held6,
      rng: new SeededRng('rime-cap-6'),
    });
    const rime10 = scoreHand(frostPair, {
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: held10,
      rng: new SeededRng('rime-cap-10'),
    });

    expect(rime4.steps.filter((s) => s.sourceId === 'wick_eternal_rime')).toHaveLength(4);
    expect(rime6.steps.filter((s) => s.sourceId === 'wick_eternal_rime')).toHaveLength(6);
    expect(rime10.steps.filter((s) => s.sourceId === 'wick_eternal_rime')).toHaveLength(6);
    expect(rime10.finalMult).toBeCloseTo(rime6.finalMult, 6);
    expect(rime10.finalScore).toBe(rime6.finalScore);
    expect(rime6.finalScore).toBeGreaterThan(rime4.finalScore);
    assertStepsReplayConsistent(rime10);

    // on_held_card chainBonus 预扫同步尊重 maxTriggersPerCast（3 张手牌受限为 2 次 chainBonus）
    const chainCapCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      w_held_chain_cap: {
        id: 'w_held_chain_cap',
        name: '限次留雷',
        sect: 'thunder',
        rarity: 'rare',
        category: 'conditional',
        price: 30,
        shortEffect: '测试',
        description: '测试 on_held_card chainBonus 上限',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_held_card',
            condition: { cardElements: ['thunder'] },
            maxTriggersPerCast: 2,
            spellModifier: { chainBonus: 1 },
          },
        ],
      },
    };
    const thunderPair = evaluateHand([makeCard('tp1', 'thunder', 5), makeCard('tp2', 'thunder', 5)]);
    const held4Thunder = Array.from({ length: 4 }, (_, i) =>
      makeCard(`ht_${i}`, 'thunder', (i + 1) as Rank),
    );
    const chainRes = scoreHand(thunderPair, {
      wicks: [
        { id: 'w_held_chain_cap', sect: 'thunder', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: chainCapCatalog,
      heldCards: held4Thunder,
      rng: new SeededRng('held-chain-cap'),
    });
    // 基础雷 3 跳 + 2 次 chainBonus（被 maxTriggersPerCast=2 拦截而非 4 次）= 5 跳 -> 雷鸣 +70 筹码
    expect(chainRes.spellModifiers.chainBonus).toBe(2);
    const roarStep = chainRes.steps.find((s) => s.sourceId === 'wick_thunder_roar');
    expect(roarStep?.chipsDelta).toBe(5 * 14);

    // 盘龙电灯 +600 筹码硬顶：50 层与 150 层提供完全相同的 +600 筹码
    const coil50 = scoreHand(thunderPair, {
      wicks: [{ id: 'wick_coil_lantern', sect: 'thunder', stacks: 50 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('coil-cap-50'),
    });
    const coil150 = scoreHand(thunderPair, {
      wicks: [{ id: 'wick_coil_lantern', sect: 'thunder', stacks: 150 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('coil-cap-150'),
    });
    expect(coil50.steps.find((s) => s.sourceId === 'wick_coil_lantern')?.chipsDelta).toBe(600);
    expect(coil150.steps.find((s) => s.sourceId === 'wick_coil_lantern')?.chipsDelta).toBe(600);
    expect(coil150.finalScore).toBe(coil50.finalScore);
    assertStepsReplayConsistent(coil150);
  });

  it('构筑分化与反乱按深化：夜行/朱砂炉/余烬阻断 1–2 张单甩、双引/杂家区隔对子与 ≥4 融合、惊蛰铃顺子专精与单雷 -1 跳', () => {
    const deckEmber10: Card[] = Array.from({ length: 10 }, (_, i) =>
      makeCard(`de_${i}`, 'ember', ((i % 9) + 1) as Rank),
    );
    const oneEmber = evaluateHand([makeCard('e9', 'ember', 9)]);
    const twoHigh = evaluateHand([makeCard('e9', 'ember', 9), makeCard('f2', 'frost', 2)]);
    const threeCompanion = evaluateHand([
      makeCard('e9', 'ember', 9),
      makeCard('f2', 'frost', 2),
      makeCard('s3', 'shadow', 3),
    ]);
    const emberPair = evaluateHand([makeCard('e6a', 'ember', 6), makeCard('e6b', 'ember', 6)]);

    // 1. 夜行：冲刺后 1 张散牌不加伤，对子+（≥2 计分牌）触发 +35/+6
    const nw1 = scoreHand(oneEmber, {
      wicks: [{ id: 'wick_night_walker', sect: 'shadow', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      dashesRecently: 2,
      heldCards: [],
      rng: new SeededRng('t2-nw-1'),
    });
    expect(nw1.steps.some((s) => s.sourceId === 'wick_night_walker')).toBe(false);
    const nwPair = scoreHand(emberPair, {
      wicks: [{ id: 'wick_night_walker', sect: 'shadow', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      dashesRecently: 2,
      heldCards: [],
      rng: new SeededRng('t2-nw-pair'),
    });
    expect(nwPair.steps.find((s) => s.sourceId === 'wick_night_walker')).toMatchObject({
      chipsDelta: 35,
      multDelta: 6,
    });

    // 2. 朱砂炉 & 余烬：1–2 张单甩 0 吃利；伴弃 ≥2 散牌精确触发（朱砂炉 +50 筹、余烬 +5 倍）；对子精确触发（朱砂炉 +50 筹、余烬每张 +4 倍）
    const emberCommons: WickState[] = [
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    ];
    for (const ev of [oneEmber, twoHigh]) {
      const r = scoreHand(ev, {
        wicks: emberCommons,
        wickCatalog: WICKS_BY_ID,
        deckCards: deckEmber10,
        heldCards: [],
        rng: new SeededRng('t2-ember-mash'),
      });
      expect(r.steps.some((s) => s.sourceId === 'wick_cinnabar_furnace')).toBe(false);
      expect(r.steps.some((s) => s.sourceId === 'wick_remnant_ember')).toBe(false);
    }
    const compRes = scoreHand(threeCompanion, {
      wicks: emberCommons,
      wickCatalog: WICKS_BY_ID,
      deckCards: deckEmber10,
      heldCards: [],
      rng: new SeededRng('t2-ember-comp'),
    });
    expect(compRes.steps.filter((s) => s.sourceId === 'wick_cinnabar_furnace')).toHaveLength(1);
    expect(compRes.steps.find((s) => s.sourceId === 'wick_cinnabar_furnace')?.chipsDelta).toBe(50);
    expect(compRes.steps.filter((s) => s.sourceId === 'wick_remnant_ember')).toHaveLength(1);
    expect(compRes.steps.find((s) => s.sourceId === 'wick_remnant_ember')?.multDelta).toBe(5);
    assertStepsReplayConsistent(compRes);

    const pairRes = scoreHand(emberPair, {
      wicks: emberCommons,
      wickCatalog: WICKS_BY_ID,
      deckCards: deckEmber10,
      heldCards: [],
      rng: new SeededRng('t2-ember-pair'),
    });
    expect(pairRes.steps.filter((s) => s.sourceId === 'wick_cinnabar_furnace')).toHaveLength(1);
    expect(pairRes.steps.filter((s) => s.sourceId === 'wick_remnant_ember')).toHaveLength(2);
    expect(pairRes.steps.find((s) => s.sourceId === 'wick_remnant_ember')?.multDelta).toBe(4);
    assertStepsReplayConsistent(pairRes);

    // 3. 双引 + 2杂：2 张异色对子融合仅吃 ×1.2 且不白嫖 2杂 ×1.35；4 张融合两对吃双引 ×1.68 + 2杂 ×1.35
    const miscFusionWicks: WickState[] = [
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    ];
    const evalOpts = collectHandEvalOptions(miscFusionWicks, WICKS_BY_ID);
    const pairFusion = evaluateHand(
      [makeCard('pf1', 'ember', 7), makeCard('pf2', 'frost', 7)],
      evalOpts,
    );
    const twoPairFusion = evaluateHand(
      [
        makeCard('tpf1', 'ember', 7),
        makeCard('tpf2', 'ember', 7),
        makeCard('tpf3', 'frost', 4),
        makeCard('tpf4', 'frost', 4),
      ],
      evalOpts,
    );
    const pfRes = scoreHand(pairFusion, {
      wicks: miscFusionWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('t2-pf'),
    });
    expect(pfRes.steps.filter((s) => s.sourceId === 'wick_twin_channel')).toHaveLength(1);
    expect(pfRes.steps.find((s) => s.sourceId === 'wick_twin_channel')?.xMult).toBe(1.2);
    expect(pfRes.steps.some((s) => s.sourceId === 'misc_specialty')).toBe(false);
    assertStepsReplayConsistent(pfRes);

    const tpfRes = scoreHand(twoPairFusion, {
      wicks: miscFusionWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('t2-tpf'),
    });
    expect(tpfRes.steps.filter((s) => s.sourceId === 'wick_twin_channel')).toHaveLength(1);
    expect(tpfRes.steps.find((s) => s.sourceId === 'wick_twin_channel')?.xMult).toBe(1.68);
    expect(tpfRes.steps.find((s) => s.sourceId === 'misc_specialty')?.xMult).toBe(1.35);
    assertStepsReplayConsistent(tpfRes);

    // 4. 惊蛰铃顺子 +18 筹 & 单张雷散牌 chainBonus -1
    const straightThunder = evaluateHand([
      makeCard('st2', 'thunder', 2),
      makeCard('st3', 'thunder', 3),
      makeCard('st4', 'thunder', 4),
      makeCard('st5', 'ember', 5),
      makeCard('st6', 'frost', 6),
    ]);
    const bellRes = scoreHand(straightThunder, {
      wicks: [{ id: 'wick_copper_bell', sect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('t2-bell'),
    });
    expect(
      bellRes.steps.some((s) => s.sourceId === 'wick_copper_bell' && s.chipsDelta === 18),
    ).toBe(true);
    const singleThunder = evaluateHand([makeCard('t9', 'thunder', 9)]);
    const singleThunderRes = scoreHand(singleThunder, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('t2-single-thunder'),
    });
    expect(singleThunderRes.spellModifiers.chainBonus).toBe(-1);
    assertStepsReplayConsistent(bellRes);
  });

  it('冷门卡定向补强互斥校验：天鼓芯 excludeHandTypes 仅非顺雷成牌触发底盘、并蒂·雷火炉非融合烬/雷保底与融合严格互斥零跨融白嫖', () => {
    // 1. 天鼓芯：非顺子含雷对子触发 +35筹 +6倍 ×1.2 +1链（不触发重放），1张雷散牌不触发，顺子仅触发重放×1.12/+2链（不叠底盘）
    const thunderPair = evaluateHand([
      makeCard('hd_t6a', 'thunder', 6),
      makeCard('hd_t6b', 'thunder', 6),
    ]);
    const hdPairRes = scoreHand(thunderPair, {
      wicks: [{ id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('hd-pair'),
    });
    const hdPairSteps = hdPairRes.steps.filter((s) => s.sourceId === 'wick_heaven_drum');
    expect(hdPairSteps).toHaveLength(1);
    expect(hdPairSteps[0]!.chipsDelta).toBe(35);
    expect(hdPairSteps[0]!.multDelta).toBe(6);
    expect(hdPairSteps[0]!.xMult).toBe(1.2);
    expect(hdPairRes.retriggerCount).toBe(0);
    expect(hdPairRes.spellModifiers.chainBonus).toBe(1);
    assertStepsReplayConsistent(hdPairRes);

    const singleThunder = evaluateHand([makeCard('hd_t9', 'thunder', 9)]);
    const hdSingleRes = scoreHand(singleThunder, {
      wicks: [{ id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('hd-single'),
    });
    expect(hdSingleRes.steps.filter((s) => s.sourceId === 'wick_heaven_drum')).toHaveLength(0);

    const thunderStraight = evaluateHand([
      makeCard('hd_s3', 'thunder', 3),
      makeCard('hd_s4', 'thunder', 4),
      makeCard('hd_s5', 'thunder', 5),
      makeCard('hd_s6', 'ember', 6),
      makeCard('hd_s7', 'frost', 7),
    ]);
    const hdStraightRes = scoreHand(thunderStraight, {
      wicks: [{ id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('hd-straight'),
    });
    const hdStraightNoWick = scoreHand(thunderStraight, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('hd-straight-base'),
    });
    const hdStraightSteps = hdStraightRes.steps.filter((s) => s.sourceId === 'wick_heaven_drum');
    expect(hdStraightSteps).toHaveLength(1);
    expect(hdStraightSteps[0]!.xMult).toBe(1.12);
    expect(hdStraightSteps[0]!.chipsDelta ?? 0).toBe(0);
    expect(hdStraightRes.retriggerCount).toBe(1);
    // 天鼓芯仅叠加顺子规则的 +2 链（不叠非顺子保底的 +1 链）
    expect(hdStraightRes.spellModifiers.chainBonus).toBe(
      hdStraightNoWick.spellModifiers.chainBonus + 2,
    );
    assertStepsReplayConsistent(hdStraightRes);

    // 2. 并蒂·雷火炉：非融合烬对子触发 +30筹 +2倍 ×1.2，单张不触发，雷火劫融合仅触发 ×1.38/+20筹/+1链，蒸汽爆跨融合零触发
    const emberPair = evaluateHand([
      makeCard('det_e5a', 'ember', 5),
      makeCard('det_e5b', 'ember', 5),
    ]);
    const detPairRes = scoreHand(emberPair, {
      wicks: [{ id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('det-pair'),
    });
    const detPairSteps = detPairRes.steps.filter((s) => s.sourceId === 'wick_dual_ember_thunder');
    expect(detPairSteps).toHaveLength(1);
    expect(detPairSteps[0]!.chipsDelta).toBe(30);
    expect(detPairSteps[0]!.multDelta).toBe(2);
    expect(detPairSteps[0]!.xMult).toBe(1.2);
    assertStepsReplayConsistent(detPairRes);

    const detSingleRes = scoreHand(evaluateHand([makeCard('det_e9', 'ember', 9)]), {
      wicks: [{ id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('det-single'),
    });
    expect(detSingleRes.steps.filter((s) => s.sourceId === 'wick_dual_ember_thunder')).toHaveLength(0);

    const emberThunderFusion = evaluateHand([
      makeCard('det_et1', 'ember', 7),
      makeCard('det_et2', 'ember', 7),
      makeCard('det_et3', 'thunder', 4),
      makeCard('det_et4', 'thunder', 4),
    ]);
    const detFusionRes = scoreHand(emberThunderFusion, {
      wicks: [{ id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('det-fusion'),
    });
    const detFusionNoWick = scoreHand(emberThunderFusion, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('det-fusion-base'),
    });
    const detFusionSteps = detFusionRes.steps.filter((s) => s.sourceId === 'wick_dual_ember_thunder');
    expect(detFusionSteps).toHaveLength(1);
    expect(detFusionSteps[0]!.xMult).toBe(1.38);
    expect(detFusionSteps[0]!.multDelta ?? 0).toBe(0);
    expect(detFusionRes.spellModifiers.chainBonus).toBe(
      detFusionNoWick.spellModifiers.chainBonus + 1,
    );
    assertStepsReplayConsistent(detFusionRes);

    const steamFusion = evaluateHand([
      makeCard('det_ef1', 'ember', 8),
      makeCard('det_ef2', 'ember', 8),
      makeCard('det_ef3', 'frost', 3),
      makeCard('det_ef4', 'frost', 3),
    ]);
    const detCrossFusionRes = scoreHand(steamFusion, {
      wicks: [{ id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      rng: new SeededRng('det-cross-fusion'),
    });
    expect(
      detCrossFusionRes.steps.filter((s) => s.sourceId === 'wick_dual_ember_thunder'),
    ).toHaveLength(0);
  });

  it('[RT5-P1-1] 双引 + 泼墨全收 1+1 异色对子融合严禁白嫖双引 ×1.68 与杂家 2/3/5 融合专精，真 2+2 融合与单挂双引均正常分档', () => {
    const twinAllInWicks: WickState[] = [
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
    ];
    const evalOpts = collectHandEvalOptions(twinAllInWicks, WICKS_BY_ID);

    // 1. 复现用例：双引 + 泼墨全收（自动 2 杂），打 4 张 [烬5, 霜5, 雷2, 影9]（仅 1 烬 + 1 霜 + 1 雷 + 1 影）
    const pairPlusTwoJunk = evaluateHand(
      [
        makeCard('rt5_e5', 'ember', 5),
        makeCard('rt5_f5', 'frost', 5),
        makeCard('rt5_t2', 'thunder', 2),
        makeCard('rt5_s9', 'shadow', 9),
      ],
      evalOpts,
    );
    expect(pairPlusTwoJunk.handType).toBe('pair');
    expect(pairPlusTwoJunk.scoringCards).toHaveLength(4);
    expect(pairPlusTwoJunk.fusionType).toBe('ember_frost');
    expect(pairPlusTwoJunk.spell.mode).toBe('fusion');
    if (pairPlusTwoJunk.spell.mode === 'fusion') {
      expect(pairPlusTwoJunk.spell.isPairFusion).toBe(true);
    }

    const pairJunkRes = scoreHand(pairPlusTwoJunk, {
      wicks: twinAllInWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('rt5-p1-1-pair-junk'),
    });
    const twinStepsJunk = pairJunkRes.steps.filter((s) => s.sourceId === 'wick_twin_channel');
    expect(twinStepsJunk).toHaveLength(1);
    expect(twinStepsJunk[0]!.xMult).toBe(1.2);
    expect(pairJunkRes.steps.some((s) => s.sourceId === 'misc_specialty')).toBe(false);
    assertStepsReplayConsistent(pairJunkRes);

    // 1b. 同手牌升级为 3 杂亦严禁白嫖 3 杂融合专精 ×1.55
    const threeMiscWicks: WickState[] = [
      ...twinAllInWicks,
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    ];
    const pairJunk3MiscRes = scoreHand(pairPlusTwoJunk, {
      wicks: threeMiscWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('rt5-p1-1-pair-junk-3misc'),
    });
    expect(pairJunk3MiscRes.steps.find((s) => s.sourceId === 'wick_twin_channel')?.xMult).toBe(1.2);
    expect(pairJunk3MiscRes.steps.some((s) => s.sourceId === 'misc_specialty')).toBe(false);
    assertStepsReplayConsistent(pairJunk3MiscRes);

    // 2. 对照组 A：同配置打 [烬5, 霜5, 烬2, 霜9]（真 2+2 常规融合）→ 正常命中双引 ×1.68 与 2 杂融合专精 ×1.35
    const regular2x2Fusion = evaluateHand(
      [
        makeCard('rt5_reg_e5', 'ember', 5),
        makeCard('rt5_reg_f5', 'frost', 5),
        makeCard('rt5_reg_e2', 'ember', 2),
        makeCard('rt5_reg_f9', 'frost', 9),
      ],
      evalOpts,
    );
    expect(regular2x2Fusion.handType).toBe('pair');
    expect(regular2x2Fusion.scoringCards).toHaveLength(4);
    expect(regular2x2Fusion.fusionType).toBe('ember_frost');
    expect(regular2x2Fusion.spell.mode).toBe('fusion');
    if (regular2x2Fusion.spell.mode === 'fusion') {
      expect(regular2x2Fusion.spell.isPairFusion).not.toBe(true);
    }

    const regularRes = scoreHand(regular2x2Fusion, {
      wicks: twinAllInWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('rt5-p1-1-regular-2x2'),
    });
    const twinStepsReg = regularRes.steps.filter((s) => s.sourceId === 'wick_twin_channel');
    expect(twinStepsReg).toHaveLength(1);
    expect(twinStepsReg[0]!.xMult).toBe(1.68);
    expect(regularRes.steps.find((s) => s.sourceId === 'misc_specialty')?.xMult).toBe(1.35);
    assertStepsReplayConsistent(regularRes);

    // 3. 对照组 B：单挂双引打 2 张 [烬5, 霜5] → isPairFusion === true，精准命中 ×1.2
    const soloTwinWicks: WickState[] = [{ id: 'wick_twin_channel', sect: 'misc', stacks: 0 }];
    const soloEvalOpts = collectHandEvalOptions(soloTwinWicks, WICKS_BY_ID);
    const soloPair = evaluateHand(
      [makeCard('rt5_solo_e5', 'ember', 5), makeCard('rt5_solo_f5', 'frost', 5)],
      soloEvalOpts,
    );
    expect(soloPair.fusionType).toBe('ember_frost');
    expect(soloPair.spell.mode).toBe('fusion');
    if (soloPair.spell.mode === 'fusion') {
      expect(soloPair.spell.isPairFusion).toBe(true);
    }

    const soloRes = scoreHand(soloPair, {
      wicks: soloTwinWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('rt5-p1-1-solo-pair'),
    });
    const twinStepsSolo = soloRes.steps.filter((s) => s.sourceId === 'wick_twin_channel');
    expect(twinStepsSolo).toHaveLength(1);
    expect(twinStepsSolo[0]!.xMult).toBe(1.2);
    assertStepsReplayConsistent(soloRes);
  });
});

describe('[BAL-CARDS-02] 同源高阶牌型诀谱保底继承', () => {
  it('scoreHand: 霜 flush Lv.12 / sf Lv.1 下同元素顺子继承 Lv.12 且严格高于同元素', () => {
    const sfEval = evaluateHand([
      makeCard('sf_f10', 'frost', 10),
      makeCard('sf_f9', 'frost', 9),
      makeCard('sf_f8', 'frost', 8),
      makeCard('sf_f7', 'frost', 7),
      makeCard('sf_f6', 'frost', 6),
    ]);
    const flushEval = evaluateHand([
      makeCard('fl_f10', 'frost', 10),
      makeCard('fl_f9', 'frost', 9),
      makeCard('fl_f8', 'frost', 8),
      makeCard('fl_f7', 'frost', 7),
      makeCard('fl_f2', 'frost', 2),
    ]);
    expect(sfEval.handType).toBe('straight_flush');
    expect(flushEval.handType).toBe('flush');

    const levels = Object.freeze({ flush: 12, straight_flush: 1 });
    const sfRes = scoreHand(sfEval, {
      handLevels: levels,
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bal-cards-02-flush-sf'),
    });
    const flushRes = scoreHand(flushEval, {
      handLevels: levels,
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bal-cards-02-flush'),
    });

    const sfStats = HAND_BASE_STATS.straight_flush;
    expect(sfRes.baseChips).toBe(sfStats.baseChips + 11 * sfStats.chipsPerLevel);
    expect(sfRes.baseMult).toBe(sfStats.baseMult + 11 * sfStats.multPerLevel);
    expect(sfRes.finalScore).toBeGreaterThan(flushRes.finalScore);
    expect(levels.straight_flush).toBe(1);
    assertStepsReplayConsistent(sfRes);
  });

  it('scoreHand: straight Lv.12 / sf Lv.1 下同元素顺子继承 Lv.12 且严格高于顺子', () => {
    const sfEval = evaluateHand([
      makeCard('sfs_t10', 'thunder', 10),
      makeCard('sfs_t9', 'thunder', 9),
      makeCard('sfs_t8', 'thunder', 8),
      makeCard('sfs_t7', 'thunder', 7),
      makeCard('sfs_t6', 'thunder', 6),
    ]);
    const stEval = evaluateHand([
      makeCard('st_t10', 'thunder', 10),
      makeCard('st_e9', 'ember', 9),
      makeCard('st_f8', 'frost', 8),
      makeCard('st_s7', 'shadow', 7),
      makeCard('st_t6', 'thunder', 6),
    ]);
    expect(sfEval.handType).toBe('straight_flush');
    expect(stEval.handType).toBe('straight');

    const levels = Object.freeze({ straight: 12, straight_flush: 1 });
    const sfRes = scoreHand(sfEval, {
      handLevels: levels,
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bal-cards-02-straight-sf'),
    });
    const stRes = scoreHand(stEval, {
      handLevels: levels,
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng('bal-cards-02-straight'),
    });

    const sfStats = HAND_BASE_STATS.straight_flush;
    expect(sfRes.baseChips).toBe(sfStats.baseChips + 11 * sfStats.chipsPerLevel);
    expect(sfRes.baseMult).toBe(sfStats.baseMult + 11 * sfStats.multPerLevel);
    expect(sfRes.finalScore).toBeGreaterThan(stRes.finalScore);
  });

  it('scoreHand: 影 3oaK Lv.14 / 4oaK Lv.1 / 5oaK Lv.1 下严格满足 five_of_a_kind > four_of_a_kind > three_of_a_kind', () => {
    const threeEval = evaluateHand([
      makeCard('s3_10a', 'shadow', 10),
      makeCard('s3_10b', 'shadow', 10),
      makeCard('s3_10c', 'shadow', 10),
    ]);
    const fourEval = evaluateHand([
      makeCard('s4_10a', 'shadow', 10),
      makeCard('s4_10b', 'shadow', 10),
      makeCard('s4_10c', 'shadow', 10),
      makeCard('s4_10d', 'shadow', 10),
    ]);
    const fiveEval = evaluateHand([
      makeCard('s5_10a', 'shadow', 10),
      makeCard('s5_10b', 'shadow', 10),
      makeCard('s5_10c', 'shadow', 10),
      makeCard('s5_10d', 'shadow', 10),
      makeCard('s5_10e', 'shadow', 10),
    ]);
    const levels = Object.freeze({
      three_of_a_kind: 14,
      four_of_a_kind: 1,
      five_of_a_kind: 1,
    });
    const mkCtx = (seed: string) => ({
      handLevels: levels,
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: REAL_SECTS,
      heldCards: [],
      rng: new SeededRng(seed),
    });

    const r3 = scoreHand(threeEval, mkCtx('bal-cards-02-3oak'));
    const r4 = scoreHand(fourEval, mkCtx('bal-cards-02-4oak'));
    const r5 = scoreHand(fiveEval, mkCtx('bal-cards-02-5oak'));

    expect(r4.baseChips).toBe(
      HAND_BASE_STATS.four_of_a_kind.baseChips + 13 * HAND_BASE_STATS.four_of_a_kind.chipsPerLevel,
    );
    expect(r5.baseChips).toBe(
      HAND_BASE_STATS.five_of_a_kind.baseChips + 13 * HAND_BASE_STATS.five_of_a_kind.chipsPerLevel,
    );
    expect(r5.finalScore).toBeGreaterThan(r4.finalScore);
    expect(r4.finalScore).toBeGreaterThan(r3.finalScore);
    expect(levels.four_of_a_kind).toBe(1);
    expect(levels.five_of_a_kind).toBe(1);
  });

  it('resolveEffectiveManualLevel: 自身等级更高时不降级、取最高父级、NaN/非法值安全清洗且不修改输入', () => {
    expect(MANUAL_INHERITANCE_PARENTS).toEqual({
      four_of_a_kind: ['three_of_a_kind'],
      five_of_a_kind: ['four_of_a_kind', 'three_of_a_kind'],
      straight_flush: ['flush', 'straight'],
    });

    // 自身等级更高或相等时不降级且 inheritedFrom 为 null
    expect(resolveEffectiveManualLevel('straight_flush', { flush: 5, straight: 8, straight_flush: 11 })).toEqual({
      ownLevel: 11,
      effectiveLevel: 11,
      inheritedFrom: null,
    });
    expect(resolveEffectiveManualLevel('straight_flush', { flush: 9, straight_flush: 9 })).toEqual({
      ownLevel: 9,
      effectiveLevel: 9,
      inheritedFrom: null,
    });

    // 多父级取最高者（同级按声明顺序 flush 优先 / four_of_a_kind 优先）
    expect(resolveEffectiveManualLevel('straight_flush', { flush: 7, straight: 12, straight_flush: 3 })).toEqual({
      ownLevel: 3,
      effectiveLevel: 12,
      inheritedFrom: 'straight',
    });
    expect(resolveEffectiveManualLevel('straight_flush', { flush: 12, straight: 12, straight_flush: 1 })).toEqual({
      ownLevel: 1,
      effectiveLevel: 12,
      inheritedFrom: 'flush',
    });
    expect(resolveEffectiveManualLevel('five_of_a_kind', { three_of_a_kind: 14, four_of_a_kind: 6, five_of_a_kind: 1 })).toEqual({
      ownLevel: 1,
      effectiveLevel: 14,
      inheritedFrom: 'three_of_a_kind',
    });
    expect(resolveEffectiveManualLevel('five_of_a_kind', { three_of_a_kind: 10, four_of_a_kind: 14, five_of_a_kind: 2 })).toEqual({
      ownLevel: 2,
      effectiveLevel: 14,
      inheritedFrom: 'four_of_a_kind',
    });

    // 非同源牌型不继承（例如 full_house 不继承 three_of_a_kind，straight 不继承 pair）
    expect(resolveEffectiveManualLevel('full_house', { three_of_a_kind: 14, pair: 10, full_house: 1 })).toEqual({
      ownLevel: 1,
      effectiveLevel: 1,
      inheritedFrom: null,
    });

    // NaN / Infinity / 负数 / 0 / 浮点安全清洗 + 严禁修改输入对象
    const dirty = Object.freeze({
      flush: Number.NaN,
      straight: Number.POSITIVE_INFINITY,
      straight_flush: -4,
      three_of_a_kind: 8.9,
      four_of_a_kind: 0,
      five_of_a_kind: 2.7,
    });
    expect(resolveEffectiveManualLevel('straight_flush', dirty)).toEqual({
      ownLevel: 1,
      effectiveLevel: 1,
      inheritedFrom: null,
    });
    expect(resolveEffectiveManualLevel('four_of_a_kind', dirty)).toEqual({
      ownLevel: 1,
      effectiveLevel: 8,
      inheritedFrom: 'three_of_a_kind',
    });
    expect(resolveEffectiveManualLevel('five_of_a_kind', dirty)).toEqual({
      ownLevel: 2,
      effectiveLevel: 8,
      inheritedFrom: 'three_of_a_kind',
    });
    expect(resolveEffectiveManualLevel('straight_flush', undefined)).toEqual({
      ownLevel: 1,
      effectiveLevel: 1,
      inheritedFrom: null,
    });
  });
});
