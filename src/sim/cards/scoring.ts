import {
  ActiveSectBonus,
  Card,
  DEFAULT_HAND_LIMIT,
  ElementType,
  HandBaseStats,
  HandEvaluation,
  HandType,
  InkSealBurnEffect,
  InkSealTriggerReason,
  MAX_WICK_SLOTS,
  ScoreBreakdown,
  ScoreStep,
  ScoringContext,
  ScoringResult,
  SECT_IDS,
  SectDefinition,
  SectHandTypeBonus,
  SectTierBonus,
  SectType,
  SpellModifierPatch,
  WickCondition,
  WickDefinition,
  WickDynamicScaling,
  WickScoringRule,
  WickState,
} from './types';

/** 焚书生默认烬牌筹码倍率（与 src/data/walkers.ts WALKERS_BY_ID.book_burner.emberCardChipMult 对齐） */
export const BOOK_BURNER_EMBER_CHIP_MULT = 2.0;

/** 单张计分牌最多允许额外重触发的次数（防止灯芯组合死循环） */
export const MAX_CARD_RETRIGGERS = 8;

/** 单次施放最多允许额外连放的次数（防止 on_card_scored 叠加 extraCasts 级联爆炸） */
export const MAX_SPELL_RETRIGGERS = 6;

/** 法术场域修正安全上下界（防 on_card_scored 重触发复乘爆炸与非有限毒化；所有合法 5 槽满门派构筑均在界内） */
export const MIN_SPELL_AOE_RADIUS_MULT = 0.25;
export const MAX_SPELL_AOE_RADIUS_MULT = 6;
export const MIN_FROZEN_TARGET_DAMAGE_MULT = 0.1;
export const MAX_FROZEN_TARGET_DAMAGE_MULT = 20;
export const MIN_SPELL_CHAIN_BONUS = -8;
export const MAX_SPELL_CHAIN_BONUS = 24;
export const MIN_SPELL_BURN_DURATION_BONUS = -10;
export const MAX_SPELL_BURN_DURATION_BONUS = 30;
export const MIN_SPELL_CRIT_CHANCE_BONUS = -1;
export const MAX_SPELL_CRIT_CHANCE_BONUS = 2;
export const MIN_SPELL_LIFESTEAL_BONUS = -0.5;
export const MAX_SPELL_LIFESTEAL_BONUS = 1;
export const MIN_SPELL_CHIPS_PER_CHAIN = -100;
export const MAX_SPELL_CHIPS_PER_CHAIN = 500;
export const MIN_SPELL_FORMATION_DETONATE_BONUS_MULT = 0;
export const MAX_SPELL_FORMATION_DETONATE_BONUS_MULT = 1.5;
export const MIN_SPELL_FORMATION_KEEP_NODES = 0;
export const MAX_SPELL_FORMATION_KEEP_NODES = 2;

/** 琉璃蜡封每次计分打出的碎裂概率 (1/5) */
export const GLAZE_SHATTER_CHANCE = 0.2;

/** 全牌组张数 <= 该阈值时，琉璃蜡封免疫碎裂以防牌组死锁 */
export const MIN_DECK_SIZE_FOR_GLAZE_SHATTER = 5;

/** 金蜡筹码加成 */
export const GOLD_WAX_CHIPS = 30;

/** 朱砂倍率加成 */
export const CINNABAR_MULT = 4;

/** 琉璃倍率乘算 */
export const GLAZE_MULT_FACTOR = 1.5;

/** 墨封触发墨爆附加筹码 / 脉冲基值 */
export const INK_SEAL_BURST_CHIPS = 35;

/** 墨封触发额外摸牌数 */
export const INK_SEAL_BONUS_DRAWS = 1;

/** 内置兜底牌型基础数值表（与 src/data/hands.ts 及 docs/BALANCE.md §2/§14 严格对齐；Lv.1 基值不变，M2.2 强化两对+成长斜率与终乘威能系数 0.30→2.20） */
export const DEFAULT_HAND_BASE_STATS: Readonly<Record<HandType, HandBaseStats>> = {
  high_card: { handType: 'high_card', baseChips: 8, baseMult: 1, chipsPerLevel: 12, multPerLevel: 1, handPowerMult: 0.3 },
  pair: { handType: 'pair', baseChips: 16, baseMult: 2, chipsPerLevel: 14, multPerLevel: 1, handPowerMult: 1.1 },
  two_pair: { handType: 'two_pair', baseChips: 26, baseMult: 3, chipsPerLevel: 32, multPerLevel: 3, handPowerMult: 1.48 },
  three_of_a_kind: { handType: 'three_of_a_kind', baseChips: 34, baseMult: 3, chipsPerLevel: 30, multPerLevel: 3, handPowerMult: 1.5 },
  flush: { handType: 'flush', baseChips: 38, baseMult: 4, chipsPerLevel: 32, multPerLevel: 3, handPowerMult: 1.52 },
  straight: { handType: 'straight', baseChips: 48, baseMult: 5, chipsPerLevel: 38, multPerLevel: 4, handPowerMult: 1.62 },
  full_house: { handType: 'full_house', baseChips: 62, baseMult: 6, chipsPerLevel: 40, multPerLevel: 4, handPowerMult: 1.72 },
  four_of_a_kind: { handType: 'four_of_a_kind', baseChips: 78, baseMult: 8, chipsPerLevel: 45, multPerLevel: 5, handPowerMult: 1.85 },
  straight_flush: { handType: 'straight_flush', baseChips: 105, baseMult: 10, chipsPerLevel: 55, multPerLevel: 6, handPowerMult: 2.0 },
  five_of_a_kind: { handType: 'five_of_a_kind', baseChips: 125, baseMult: 12, chipsPerLevel: 60, multPerLevel: 7, handPowerMult: 2.2 },
};

/** 散牌按打出总张数阶梯解封威能的每张增量步长（1..5 张：0.30 / 0.475 / 0.65 / 0.825 / 1.00） */
export const HIGH_CARD_POWER_STEP_PER_EXTRA_CARD = 0.175;

/** 散牌按打出总张数阶梯解封法术范围的起点与步长（1 张 0.55、2 张 0.775、3..5 张满额 1.00） */
export const HIGH_CARD_AOE_BASE = 0.55;
export const HIGH_CARD_AOE_STEP_PER_EXTRA_CARD = 0.225;

const HAND_SPELL_AOE_MULT: Readonly<Record<HandType, number>> = {
  high_card: HIGH_CARD_AOE_BASE,
  pair: 1.32,
  two_pair: 1.48,
  three_of_a_kind: 1.48,
  flush: 1.62,
  straight: 1.62,
  full_house: 1.75,
  four_of_a_kind: 1.75,
  straight_flush: 1.9,
  five_of_a_kind: 1.9,
};

const HAND_SPELL_CHAIN_BONUS: Readonly<Record<HandType, number>> = {
  high_card: 0,
  pair: 0,
  two_pair: 1,
  three_of_a_kind: 1,
  flush: 2,
  straight: 2,
  full_house: 3,
  four_of_a_kind: 3,
  straight_flush: 3,
  five_of_a_kind: 3,
};

const HAND_SPELL_LIFESTEAL_BONUS: Readonly<Record<HandType, number>> = {
  high_card: 0,
  pair: 0.05,
  two_pair: 0.08,
  three_of_a_kind: 0.08,
  flush: 0.1,
  straight: 0.1,
  full_house: 0.12,
  four_of_a_kind: 0.12,
  straight_flush: 0.14,
  five_of_a_kind: 0.14,
};

export interface ResolveHandSpellModifiersOptions {
  /**
   * 本次出牌是否属于含影法术（单元素影或含影融合）。
   * - 传入 `false` 时不写入牌型吸血增减（`HAND_SPELL_LIFESTEAL_BONUS` 与单牌 `-0.06`），
   *   避免斗场全元素消费 `lifestealBonus` 时误给裸装非影对子白送 +5%–14% 吸血，
   *   使非影法术的 `lifestealBonus` 严格仅来源于无面灯芯等通用吸血灯芯；
   * - 省略时默认 `true`（兼容图鉴展示「影吸+N%」与既有双参调用）。
   */
  readonly includesShadowSpell?: boolean;
}

/**
 * 解析本次出牌按牌型品阶赋予的战斗法术场域手感修正（第 6.5 步并入 `spellModifiers`）：
 * - 散牌：1 张单甩范围收缩至 `0.55×`（面积 30%）、雷连锁 `-1` 跳（基础 3 → 2 跳）且含影法术吸血 `-0.06`（基础 8% → 2%），
 *   防止急躁型靠高频单牌满屏白嫖冰冻/雷链/击退/回血；2 张 `0.775×`（不削链），3–5 张主动伴弃换牌即解锁完整 `1.00×` 范围；
 * - 对子及以上成牌：随牌型品阶递增法术范围（`1.32× → 1.90×`）、雷连锁跳数（两对+ `+1 → +3` 跳）与含影法术吸血加成，
 *   让“动脑凑大牌”在真实 20 夜斗场具备清晰的清怪覆盖与续航正反馈。
 */
export function resolveHandSpellModifiers(
  handType: HandType,
  playedCardCount: number,
  options?: ResolveHandSpellModifiersOptions,
): SpellModifierPatch {
  const safeCount = Math.max(1, Math.floor(playedCardCount));
  const includesShadowSpell = options?.includesShadowSpell ?? true;
  if (handType === 'high_card') {
    const extraCards = Math.max(0, safeCount - 1);
    const aoeRadiusMult = Number(
      Math.min(1, HIGH_CARD_AOE_BASE + HIGH_CARD_AOE_STEP_PER_EXTRA_CARD * extraCards).toFixed(4),
    );
    const chainBonus = safeCount === 1 ? -1 : 0;
    const lifestealBonus = includesShadowSpell && safeCount === 1 ? -0.06 : 0;
    return {
      aoeRadiusMult,
      ...(chainBonus !== 0 ? { chainBonus } : {}),
      ...(lifestealBonus !== 0 ? { lifestealBonus } : {}),
    };
  }

  const aoeRadiusMult = HAND_SPELL_AOE_MULT[handType];
  const chainBonus = HAND_SPELL_CHAIN_BONUS[handType];
  const lifestealBonus = includesShadowSpell ? HAND_SPELL_LIFESTEAL_BONUS[handType] : 0;
  return {
    aoeRadiusMult,
    ...(chainBonus !== 0 ? { chainBonus } : {}),
    ...(lifestealBonus !== 0 ? { lifestealBonus } : {}),
  };
}

/**
 * 解析本次出牌的牌型终乘威能系数（第 6.5 步）：
 * - 散牌（high_card）按本次打出总张数（含伴随弃置牌与全计牌）阶梯解封：
 *   1 张 0.30、2 张 0.475、3 张 0.65、4 张 0.825、5 张 1.00（上限 1.00）；
 * - 其余牌型直接返回配置的 handPowerMult（未传时回退 DEFAULT_HAND_BASE_STATS，兜底 1）。
 */
export function resolveHandPowerMult(
  handType: HandType,
  playedCardCount: number,
  basePowerMult?: number,
): number {
  const base = basePowerMult ?? DEFAULT_HAND_BASE_STATS[handType].handPowerMult ?? 1;
  if (handType === 'high_card') {
    const extraCards = Math.max(0, Math.floor(playedCardCount) - 1);
    return Number(Math.min(1, base + HIGH_CARD_POWER_STEP_PER_EXTRA_CARD * extraCards).toFixed(4));
  }
  return base;
}

interface MutableSpellModifiers {
  frozenTargetDamageMult: number;
  burnDurationBonus: number;
  chainBonus: number;
  critChanceBonus: number;
  lifestealBonus: number;
  aoeRadiusMult: number;
  chipsPerChain: number;
  emberDetonateKeystone?: boolean;
  frostShatterKeystone?: boolean;
  thunderBounceKeystone?: boolean;
  shadowOvercritKeystone?: boolean;
  formationDetonateBonusMult?: number;
  formationKeepNodes?: number;
}

function createDefaultSpellModifiers(): MutableSpellModifiers {
  return {
    frozenTargetDamageMult: 1,
    burnDurationBonus: 0,
    chainBonus: 0,
    critChanceBonus: 0,
    lifestealBonus: 0,
    aoeRadiusMult: 1,
    chipsPerChain: 0,
  };
}

function finiteOrZero(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

function finitePositiveMultOrOne(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 1;
}

function clampFinite(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return value > 0 ? max : min;
  }
  return Math.max(min, Math.min(max, value));
}

function mergeSpellModifier(
  target: MutableSpellModifiers,
  patch: SpellModifierPatch | undefined,
): boolean {
  if (!patch) {
    return false;
  }
  let changed = false;
  if (
    patch.frozenTargetDamageMult !== undefined &&
    Number.isFinite(patch.frozenTargetDamageMult) &&
    patch.frozenTargetDamageMult > 0 &&
    patch.frozenTargetDamageMult !== 1
  ) {
    const next = clampFinite(
      target.frozenTargetDamageMult * patch.frozenTargetDamageMult,
      MIN_FROZEN_TARGET_DAMAGE_MULT,
      MAX_FROZEN_TARGET_DAMAGE_MULT,
    );
    if (next !== target.frozenTargetDamageMult) {
      target.frozenTargetDamageMult = next;
      changed = true;
    }
  }
  if (
    patch.burnDurationBonus !== undefined &&
    Number.isFinite(patch.burnDurationBonus) &&
    patch.burnDurationBonus !== 0
  ) {
    const next = clampFinite(
      target.burnDurationBonus + patch.burnDurationBonus,
      MIN_SPELL_BURN_DURATION_BONUS,
      MAX_SPELL_BURN_DURATION_BONUS,
    );
    if (next !== target.burnDurationBonus) {
      target.burnDurationBonus = next;
      changed = true;
    }
  }
  if (
    patch.chainBonus !== undefined &&
    Number.isFinite(patch.chainBonus) &&
    patch.chainBonus !== 0
  ) {
    const next = clampFinite(
      target.chainBonus + patch.chainBonus,
      MIN_SPELL_CHAIN_BONUS,
      MAX_SPELL_CHAIN_BONUS,
    );
    if (next !== target.chainBonus) {
      target.chainBonus = next;
      changed = true;
    }
  }
  if (
    patch.critChanceBonus !== undefined &&
    Number.isFinite(patch.critChanceBonus) &&
    patch.critChanceBonus !== 0
  ) {
    const next = clampFinite(
      target.critChanceBonus + patch.critChanceBonus,
      MIN_SPELL_CRIT_CHANCE_BONUS,
      MAX_SPELL_CRIT_CHANCE_BONUS,
    );
    if (next !== target.critChanceBonus) {
      target.critChanceBonus = next;
      changed = true;
    }
  }
  if (
    patch.lifestealBonus !== undefined &&
    Number.isFinite(patch.lifestealBonus) &&
    patch.lifestealBonus !== 0
  ) {
    const next = clampFinite(
      target.lifestealBonus + patch.lifestealBonus,
      MIN_SPELL_LIFESTEAL_BONUS,
      MAX_SPELL_LIFESTEAL_BONUS,
    );
    if (next !== target.lifestealBonus) {
      target.lifestealBonus = next;
      changed = true;
    }
  }
  if (
    patch.aoeRadiusMult !== undefined &&
    Number.isFinite(patch.aoeRadiusMult) &&
    patch.aoeRadiusMult > 0 &&
    patch.aoeRadiusMult !== 1
  ) {
    const next = clampFinite(
      target.aoeRadiusMult * patch.aoeRadiusMult,
      MIN_SPELL_AOE_RADIUS_MULT,
      MAX_SPELL_AOE_RADIUS_MULT,
    );
    if (next !== target.aoeRadiusMult) {
      target.aoeRadiusMult = next;
      changed = true;
    }
  }
  if (
    patch.chipsPerChain !== undefined &&
    Number.isFinite(patch.chipsPerChain) &&
    patch.chipsPerChain !== 0
  ) {
    const next = clampFinite(
      target.chipsPerChain + patch.chipsPerChain,
      MIN_SPELL_CHIPS_PER_CHAIN,
      MAX_SPELL_CHIPS_PER_CHAIN,
    );
    if (next !== target.chipsPerChain) {
      target.chipsPerChain = next;
      changed = true;
    }
  }
  if (patch.emberDetonateKeystone === true && target.emberDetonateKeystone !== true) {
    target.emberDetonateKeystone = true;
    changed = true;
  }
  if (patch.frostShatterKeystone === true && target.frostShatterKeystone !== true) {
    target.frostShatterKeystone = true;
    changed = true;
  }
  if (patch.thunderBounceKeystone === true && target.thunderBounceKeystone !== true) {
    target.thunderBounceKeystone = true;
    changed = true;
  }
  if (patch.shadowOvercritKeystone === true && target.shadowOvercritKeystone !== true) {
    target.shadowOvercritKeystone = true;
    changed = true;
  }
  if (
    patch.formationDetonateBonusMult !== undefined &&
    Number.isFinite(patch.formationDetonateBonusMult) &&
    patch.formationDetonateBonusMult > 0
  ) {
    const prev = target.formationDetonateBonusMult ?? 0;
    const next = clampFinite(
      Number((prev + patch.formationDetonateBonusMult).toFixed(4)),
      MIN_SPELL_FORMATION_DETONATE_BONUS_MULT,
      MAX_SPELL_FORMATION_DETONATE_BONUS_MULT,
    );
    if (next !== prev) {
      target.formationDetonateBonusMult = next;
      changed = true;
    }
  }
  if (
    patch.formationKeepNodes !== undefined &&
    Number.isFinite(patch.formationKeepNodes) &&
    patch.formationKeepNodes > 0
  ) {
    const prev = target.formationKeepNodes ?? 0;
    const next = clampFinite(
      Math.floor(prev + Math.floor(patch.formationKeepNodes)),
      MIN_SPELL_FORMATION_KEEP_NODES,
      MAX_SPELL_FORMATION_KEEP_NODES,
    );
    if (next !== prev) {
      target.formationKeepNodes = next;
      changed = true;
    }
  }
  return changed;
}

/**
 * 返回某灯芯计入的去重门派列表（支持「并蒂」Dual-Sect 双门派）。
 * 红线：绝不允许 secondarySect === sect 重复计两次。
 */
export function getWickSects(
  wick: WickState,
  definition?: WickDefinition,
): readonly SectType[] {
  const primary = wick.sect;
  const secondary = wick.secondarySect ?? definition?.secondarySect;
  if (secondary !== undefined && secondary !== primary) {
    return [primary, secondary];
  }
  return [primary];
}

/**
 * 统计当前槽位中有效「并蒂」（双门派）灯芯的个数，便于夜市上限校验。
 */
export function countTwinWicks(
  wicks: readonly WickState[],
  wickCatalog?: Readonly<Record<string, WickDefinition>>,
): number {
  let count = 0;
  for (let i = 0; i < wicks.length; i++) {
    const wick = wicks[i]!;
    const def = wickCatalog?.[wick.id];
    if (getWickSects(wick, def).length === 2) {
      count += 1;
    }
  }
  return count;
}

/**
 * 统计已装备灯芯在各门派的计数（支持「并蒂」双门派同时计入，单件严格去重）。
 */
export function countEquippedSects(
  wicks: readonly WickState[],
  wickCatalog?: Readonly<Record<string, WickDefinition>>,
): Record<SectType, number> {
  const counts: Record<SectType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    misc: 0,
  };
  for (let i = 0; i < wicks.length; i++) {
    const wick = wicks[i]!;
    const def = wickCatalog?.[wick.id];
    const sects = getWickSects(wick, def);
    for (let j = 0; j < sects.length; j++) {
      counts[sects[j]!] += 1;
    }
  }
  return counts;
}

function countUniqueElements(cards: readonly Card[]): number {
  let mask = 0;
  for (let i = 0; i < cards.length; i++) {
    const el = cards[i]!.element;
    if (el === 'ember') mask |= 1;
    else if (el === 'frost') mask |= 2;
    else if (el === 'thunder') mask |= 4;
    else mask |= 8;
  }
  let count = 0;
  while (mask !== 0) {
    count += mask & 1;
    mask >>>= 1;
  }
  return count;
}

export interface DerivedContextMetrics {
  readonly handSizeBeforeCast: number;
  readonly nonScoringCardCount: number;
  readonly uniqueElementsInHand: number;
  readonly uniqueElementsScored: number;
  readonly nightNumber: number;
  readonly effectiveMaxWickSlots: number;
  readonly distinctSectCount: number;
  readonly deckElementCounts: Readonly<Record<ElementType, number>>;
  readonly heldElementCounts: Readonly<Record<ElementType, number>>;
}

function deriveMetrics(
  evaluation: HandEvaluation,
  context: ScoringContext,
  equippedDefs: readonly (WickDefinition | undefined)[],
): DerivedContextMetrics {
  const handSizeBeforeCast =
    context.handSizeBeforeCast ?? context.heldCards.length + evaluation.playedCards.length;
  const uniqueElementsInHand = countUniqueElements(context.heldCards);
  const uniqueElementsScored = countUniqueElements(evaluation.scoringCards);
  const nightNumber = context.nightNumber ?? 1;

  let extraSlots = 0;
  const sectsSeen = new Set<SectType>();
  for (let i = 0; i < context.wicks.length; i++) {
    const wick = context.wicks[i]!;
    const def = equippedDefs[i];
    // 仅统计每枚灯芯的主门派 wick.sect，防止借助并蒂副门派 3 槽白嫖「百家灯」5 门派满额倍率
    sectsSeen.add(wick.sect);
    if (def?.ruleModifiers?.extraWickSlots) {
      extraSlots += def.ruleModifiers.extraWickSlots;
    }
  }
  const effectiveMaxWickSlots = Math.max(
    0,
    (context.maxWickSlots ?? MAX_WICK_SLOTS) + extraSlots,
  );

  const deckElementCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  if (context.deckCards) {
    for (let i = 0; i < context.deckCards.length; i++) {
      deckElementCounts[context.deckCards[i]!.element] += 1;
    }
  }

  const heldElementCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  for (let i = 0; i < context.heldCards.length; i++) {
    heldElementCounts[context.heldCards[i]!.element] += 1;
  }

  return {
    handSizeBeforeCast,
    nonScoringCardCount: evaluation.nonScoringCards.length,
    uniqueElementsInHand,
    uniqueElementsScored,
    nightNumber,
    effectiveMaxWickSlots,
    distinctSectCount: sectsSeen.size,
    deckElementCounts,
    heldElementCounts,
  };
}

function matchesCondition(
  condition: WickCondition | undefined,
  evaluation: HandEvaluation,
  context: ScoringContext,
  metrics: DerivedContextMetrics,
  card?: Card,
): boolean {
  if (!condition) {
    return true;
  }

  // 卡牌维度条件
  if (condition.cardElements !== undefined) {
    if (!card || !condition.cardElements.includes(card.element)) {
      return false;
    }
  }
  if (condition.cardParity !== undefined) {
    if (!card) {
      return false;
    }
    const isOdd = card.rank % 2 === 1;
    if (condition.cardParity === 'odd' && !isOdd) {
      return false;
    }
    if (condition.cardParity === 'even' && isOdd) {
      return false;
    }
  }
  if (condition.cardRanks !== undefined) {
    if (!card || !condition.cardRanks.includes(card.rank as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10)) {
      return false;
    }
  }
  if (condition.cardHasSeal !== undefined) {
    if (!card || (card.seal !== 'none') !== condition.cardHasSeal) {
      return false;
    }
  }
  if (condition.cardSeals !== undefined) {
    if (!card || card.seal === 'none' || !condition.cardSeals.includes(card.seal)) {
      return false;
    }
  }

  // 牌型与法术维度条件
  if (condition.handTypes !== undefined) {
    if (!condition.handTypes.includes(evaluation.handType)) {
      return false;
    }
  }
  if (condition.excludeHandTypes !== undefined) {
    if (condition.excludeHandTypes.includes(evaluation.handType)) {
      return false;
    }
  }
  if (condition.spellElements !== undefined) {
    const spell = evaluation.spell;
    const matched =
      spell.mode === 'single'
        ? condition.spellElements.includes(spell.element)
        : condition.spellElements.some((el) => spell.elements.includes(el));
    if (!matched) {
      return false;
    }
  }
  if (condition.requiresFusion !== undefined) {
    if ((evaluation.fusionType !== null) !== condition.requiresFusion) {
      return false;
    }
  }
  if (condition.fusionOrigin !== undefined) {
    if (evaluation.spell.mode !== 'fusion') {
      return false;
    }
    const isPairFusion = evaluation.spell.isPairFusion === true;
    if (condition.fusionOrigin === 'pair' && !isPairFusion) {
      return false;
    }
    if (condition.fusionOrigin === 'regular' && isPairFusion) {
      return false;
    }
  }
  if (condition.fusionTypes !== undefined) {
    if (
      evaluation.fusionType === null ||
      !condition.fusionTypes.includes(evaluation.fusionType)
    ) {
      return false;
    }
  }
  if (condition.playedContainsElement !== undefined) {
    const targetEl = condition.playedContainsElement;
    if (!evaluation.playedCards.some((c) => c.element === targetEl)) {
      return false;
    }
  }
  if (condition.scoringContainsElement !== undefined) {
    if (evaluation.elementCounts[condition.scoringContainsElement] <= 0) {
      return false;
    }
  }
  if (condition.minScoringCards !== undefined) {
    if (evaluation.scoringCards.length < condition.minScoringCards) {
      return false;
    }
  }
  if (condition.maxScoringCards !== undefined) {
    if (evaluation.scoringCards.length > condition.maxScoringCards) {
      return false;
    }
  }
  if (condition.minNonScoringCards !== undefined) {
    if (evaluation.nonScoringCards.length < condition.minNonScoringCards) {
      return false;
    }
  }

  // 手牌与对局状态维度条件
  if (condition.maxHandSizeBeforeCast !== undefined) {
    if (metrics.handSizeBeforeCast > condition.maxHandSizeBeforeCast) {
      return false;
    }
  }
  if (condition.minHandSizeAfterCast !== undefined) {
    if (context.heldCards.length < condition.minHandSizeAfterCast) {
      return false;
    }
  }
  if (condition.maxHandSizeAfterCast !== undefined) {
    if (context.heldCards.length > condition.maxHandSizeAfterCast) {
      return false;
    }
  }
  if (condition.minBurnedThisNight !== undefined) {
    if ((context.burnedThisNight ?? 0) < condition.minBurnedThisNight) {
      return false;
    }
  }
  if (condition.minDashesRecently !== undefined) {
    if ((context.dashesRecently ?? 0) < condition.minDashesRecently) {
      return false;
    }
  }
  if (condition.minInkDrops !== undefined) {
    if ((context.inkDrops ?? 0) < condition.minInkDrops) {
      return false;
    }
  }
  if (condition.minUniqueElementsInHand !== undefined) {
    if (metrics.uniqueElementsInHand < condition.minUniqueElementsInHand) {
      return false;
    }
  }
  if (condition.exactUniqueElementsScored !== undefined) {
    if (metrics.uniqueElementsScored !== condition.exactUniqueElementsScored) {
      return false;
    }
  }
  if (condition.nightParity !== undefined) {
    const isOddNight = metrics.nightNumber % 2 === 1;
    if (condition.nightParity === 'odd' && !isOddNight) {
      return false;
    }
    if (condition.nightParity === 'even' && isOddNight) {
      return false;
    }
  }
  if (condition.isBossNight !== undefined) {
    if (Boolean(context.isBossNight) !== condition.isBossNight) {
      return false;
    }
  }
  if (condition.minFormationNodes !== undefined) {
    const activeNodes =
      context.activeFormationNodes !== undefined && Number.isFinite(context.activeFormationNodes)
        ? Math.max(0, Math.floor(context.activeFormationNodes))
        : 0;
    if (activeNodes < condition.minFormationNodes) {
      return false;
    }
  }

  return true;
}

interface DynamicDelta {
  readonly deltaChips: number;
  readonly deltaMult: number;
  readonly mulMult: number;
}

function capContribution(raw: number, max: number | undefined): number {
  if (!Number.isFinite(raw)) {
    return 0;
  }
  if (max === undefined || !Number.isFinite(max)) {
    return raw;
  }
  const bound = Math.max(0, max);
  return raw >= 0 ? Math.min(raw, bound) : Math.max(raw, -bound);
}

interface ResolvedActiveSectEntry {
  readonly sectId: SectType;
  readonly count: number;
  readonly sectDef: SectDefinition;
  readonly tier: SectTierBonus;
}

function resolveActiveSectEntries(
  evaluation: HandEvaluation,
  context: ScoringContext,
): ResolvedActiveSectEntry[] {
  const entries: ResolvedActiveSectEntry[] = [];
  if (!context.sectCatalog) {
    return entries;
  }
  const sectCounts = countEquippedSects(context.wicks, context.wickCatalog);
  for (let i = 0; i < SECT_IDS.length; i++) {
    const sectId = SECT_IDS[i]!;
    const count = sectCounts[sectId];
    if (count <= 0) {
      continue;
    }
    const sectDef = context.sectCatalog[sectId];
    if (!sectDef || sectDef.tiers.length === 0) {
      continue;
    }

    // 绑定元素门派校验：boundElement != null 时，仅当成牌/主元素/融合包含该元素才触发，防止纯色强插异色并蒂白嫖
    const boundElement = sectDef.boundElement;
    if (boundElement !== undefined && boundElement !== null) {
      const matchesBoundElement =
        evaluation.elementCounts[boundElement] > 0 ||
        evaluation.primaryElement === boundElement ||
        (evaluation.spell.mode === 'fusion' && evaluation.spell.elements.includes(boundElement));
      if (!matchesBoundElement) {
        continue;
      }
    }

    let bestTier: SectTierBonus | undefined;
    for (let t = 0; t < sectDef.tiers.length; t++) {
      const tier = sectDef.tiers[t]!;
      if (count >= tier.requiredCount) {
        if (!bestTier || tier.requiredCount > bestTier.requiredCount) {
          bestTier = tier;
        }
      }
    }
    if (bestTier) {
      entries.push({ sectId, count, sectDef, tier: bestTier });
    }
  }
  return entries;
}

/**
 * 推导本次雷法术（或含雷融合）的预期雷连锁跳数（纯确定性，无副作用）：
 * - 基础 3 跳 + 雷公徒(+2)
 * - + 本次条件命中的全部已装灯芯 `spellModifier.chainBonus` 之和
 * - + 本次激活且通过 `boundElement` 校验的门派共鸣 `bestTier.spellModifier?.chainBonus` 之和
 * - + 牌型品阶附带雷连锁跳数加成（`HAND_SPELL_CHAIN_BONUS`），与 `cardEngine.ts` 和 `combatSim.ts` 口径一致。
 */
export function resolveExpectedThunderChains(
  evaluation: HandEvaluation,
  context: ScoringContext,
  equippedDefs?: readonly (WickDefinition | undefined)[],
  metrics?: DerivedContextMetrics,
): number {
  const hasThunderSpell =
    evaluation.spell.mode === 'single'
      ? evaluation.spell.element === 'thunder'
      : evaluation.spell.elements.includes('thunder');
  if (!hasThunderSpell) {
    return 0;
  }

  const defs =
    equippedDefs ?? context.wicks.map((wick) => context.wickCatalog[wick.id]);
  const derivedMetrics = metrics ?? deriveMetrics(evaluation, context, defs);

  const baseChains = 3 + (context.walkerId === 'thunder_disciple' ? 2 : 0);
  let chainBonus = 0;
  const addChainBonus = (delta: number | undefined): void => {
    if (delta === undefined || !Number.isFinite(delta) || delta === 0) {
      return;
    }
    chainBonus = clampFinite(chainBonus + delta, MIN_SPELL_CHAIN_BONUS, MAX_SPELL_CHAIN_BONUS);
  };

  // 按 Phase 2 逐张牌结算口径：先统计每张计分牌由 retriggerCard 触发的重复次数（受 MAX_CARD_RETRIGGERS 饱和上限约束）
  for (let cIdx = 0; cIdx < evaluation.scoringCards.length; cIdx++) {
    const card = evaluation.scoringCards[cIdx]!;
    let extraRetriggers = 0;
    for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
      const def = defs[sIdx];
      if (!def?.scoringRules) continue;
      for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
        const rule = def.scoringRules[rIdx]!;
        if (
          rule.phase === 'on_card_scored' &&
          rule.retriggerCard !== undefined &&
          Number.isFinite(rule.retriggerCard) &&
          rule.retriggerCard > 0 &&
          matchesCondition(rule.condition, evaluation, context, derivedMetrics, card)
        ) {
          extraRetriggers = Math.min(
            MAX_CARD_RETRIGGERS,
            extraRetriggers + Math.floor(rule.retriggerCard),
          );
        }
      }
    }
    const triggerCount = 1 + extraRetriggers;
    for (let pass = 0; pass < triggerCount; pass++) {
      for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
        const def = defs[sIdx];
        if (!def?.scoringRules) continue;
        for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
          const rule = def.scoringRules[rIdx]!;
          if (
            rule.phase === 'on_card_scored' &&
            rule.spellModifier?.chainBonus !== undefined &&
            matchesCondition(rule.condition, evaluation, context, derivedMetrics, card)
          ) {
            addChainBonus(rule.spellModifier.chainBonus);
          }
        }
      }
    }
  }

  // Phase 4 (on_held_card) 与 Phase 5 (on_score)
  for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
    const def = defs[sIdx];
    if (!def?.scoringRules) {
      continue;
    }
    for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
      const rule = def.scoringRules[rIdx]!;
      if (rule.spellModifier?.chainBonus === undefined) {
        continue;
      }
      if (rule.phase === 'on_held_card') {
        const maxTrig =
          rule.maxTriggersPerCast !== undefined && Number.isFinite(rule.maxTriggersPerCast)
            ? Math.max(0, Math.floor(rule.maxTriggersPerCast))
            : Number.POSITIVE_INFINITY;
        let trigCount = 0;
        for (let hIdx = 0; hIdx < context.heldCards.length; hIdx++) {
          if (trigCount >= maxTrig) {
            break;
          }
          const heldCard = context.heldCards[hIdx]!;
          if (matchesCondition(rule.condition, evaluation, context, derivedMetrics, heldCard)) {
            trigCount += 1;
            addChainBonus(rule.spellModifier.chainBonus);
          }
        }
      } else if (rule.phase === 'on_score') {
        if (matchesCondition(rule.condition, evaluation, context, derivedMetrics)) {
          addChainBonus(rule.spellModifier.chainBonus);
        }
      }
    }
  }

  // Phase 6 激活门派共鸣
  const activeSects = resolveActiveSectEntries(evaluation, context);
  for (let i = 0; i < activeSects.length; i++) {
    addChainBonus(activeSects[i]!.tier.spellModifier?.chainBonus);
  }

  // Phase 6.5 牌型品阶附带雷连锁加成
  const handChainBonus = resolveHandSpellModifiers(
    evaluation.handType,
    evaluation.playedCards.length,
    { includesShadowSpell: false },
  ).chainBonus;
  addChainBonus(handChainBonus);

  return Math.max(1, Math.floor(baseChains + chainBonus));
}

function resolveDynamicScaling(
  dynamic: WickDynamicScaling | undefined,
  wickState: WickState,
  evaluation: HandEvaluation,
  context: ScoringContext,
  equippedDefs: readonly (WickDefinition | undefined)[],
  metrics: DerivedContextMetrics,
): DynamicDelta {
  if (!dynamic) {
    return { deltaChips: 0, deltaMult: 0, mulMult: 1 };
  }

  switch (dynamic.kind) {
    case 'per_ink_drops': {
      const per = Number.isFinite(dynamic.per) && dynamic.per > 0 ? dynamic.per : 1;
      const safeInk = finiteOrZero(context.inkDrops);
      const units = Math.floor(Math.max(0, safeInk) / per);
      const deltaChips = dynamic.addChips
        ? capContribution(units * finiteOrZero(dynamic.addChips), dynamic.max)
        : 0;
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      const mulInc = dynamic.mulMultStep
        ? capContribution(units * finiteOrZero(dynamic.mulMultStep), dynamic.max)
        : 0;
      return { deltaChips, deltaMult, mulMult: finitePositiveMultOrOne(1 + mulInc) };
    }
    case 'per_stack': {
      const units = Math.max(0, finiteOrZero(wickState.stacks));
      const deltaChips = dynamic.addChips
        ? capContribution(units * finiteOrZero(dynamic.addChips), dynamic.max)
        : 0;
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      const mulInc = dynamic.mulMultStep
        ? capContribution(units * finiteOrZero(dynamic.mulMultStep), dynamic.max)
        : 0;
      return { deltaChips, deltaMult, mulMult: finitePositiveMultOrOne(1 + mulInc) };
    }
    case 'per_burned_this_night': {
      const units = Math.max(0, finiteOrZero(context.burnedThisNight));
      const deltaChips = dynamic.addChips
        ? capContribution(units * finiteOrZero(dynamic.addChips), dynamic.max)
        : 0;
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      return { deltaChips, deltaMult, mulMult: 1 };
    }
    case 'per_element_in_deck': {
      const units = metrics.deckElementCounts[dynamic.element];
      const deltaChips = finiteOrZero(dynamic.addChips) * units;
      const deltaMult = finiteOrZero(dynamic.addMult) * units;
      return { deltaChips, deltaMult, mulMult: 1 };
    }
    case 'per_empty_wick_slot': {
      const units = Math.max(0, metrics.effectiveMaxWickSlots - context.wicks.length);
      const deltaMult = finiteOrZero(dynamic.addMult) * units;
      const mulMult = dynamic.mulMultStep
        ? finitePositiveMultOrOne(1 + units * finiteOrZero(dynamic.mulMultStep))
        : 1;
      return { deltaChips: 0, deltaMult, mulMult };
    }
    case 'per_thunder_chain': {
      const useExplicitOverride =
        context.overrideThunderChains === true &&
        context.thunderChainsContext !== undefined &&
        Number.isFinite(context.thunderChainsContext);
      const rawChains = useExplicitOverride
        ? Math.max(0, Math.floor(context.thunderChainsContext!))
        : resolveExpectedThunderChains(evaluation, context, equippedDefs, metrics);
      const units = Math.max(0, rawChains);
      const deltaChips = finiteOrZero(dynamic.addChips) * units;
      const deltaMult = finiteOrZero(dynamic.addMult) * units;
      return { deltaChips, deltaMult, mulMult: 1 };
    }
    case 'per_held_card': {
      const units =
        dynamic.element !== undefined
          ? metrics.heldElementCounts[dynamic.element]
          : context.heldCards.length;
      const deltaChips = finiteOrZero(dynamic.addChips) * units;
      const deltaMult = finiteOrZero(dynamic.addMult) * units;
      return { deltaChips, deltaMult, mulMult: 1 };
    }
    case 'per_missing_hp_pct': {
      const perPct = Number.isFinite(dynamic.perPct) && dynamic.perPct > 0 ? dynamic.perPct : 1;
      const rawPct =
        context.missingHpPct !== undefined && Number.isFinite(context.missingHpPct)
          ? context.missingHpPct
          : 0;
      const clampedPct = Math.max(0, Math.min(100, rawPct));
      const units = Math.floor(clampedPct / perPct);
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      return { deltaChips: 0, deltaMult, mulMult: 1 };
    }
    case 'per_distinct_sect': {
      const units = metrics.distinctSectCount;
      const deltaMult = finiteOrZero(dynamic.addMult) * units;
      const mulMult = dynamic.mulMultStep
        ? finitePositiveMultOrOne(1 + units * finiteOrZero(dynamic.mulMultStep))
        : 1;
      return { deltaChips: 0, deltaMult, mulMult };
    }
    case 'per_non_scoring_card': {
      const units = metrics.nonScoringCardCount;
      const deltaChips = dynamic.addChips
        ? capContribution(units * finiteOrZero(dynamic.addChips), dynamic.max)
        : 0;
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      const mulInc = dynamic.mulMultStep
        ? capContribution(units * finiteOrZero(dynamic.mulMultStep), dynamic.max)
        : 0;
      return { deltaChips, deltaMult, mulMult: finitePositiveMultOrOne(1 + mulInc) };
    }
    case 'per_enemies_inside_formation': {
      const rawEnemies = context.enemiesInsideFormation;
      const units =
        rawEnemies !== undefined && Number.isFinite(rawEnemies) && rawEnemies > 0
          ? Math.floor(rawEnemies)
          : 0;
      const deltaChips = dynamic.addChips
        ? capContribution(units * finiteOrZero(dynamic.addChips), dynamic.max)
        : 0;
      const deltaMult = dynamic.addMult
        ? capContribution(units * finiteOrZero(dynamic.addMult), dynamic.max)
        : 0;
      const mulInc = dynamic.mulMultStep
        ? capContribution(units * finiteOrZero(dynamic.mulMultStep), dynamic.max)
        : 0;
      return { deltaChips, deltaMult, mulMult: finitePositiveMultOrOne(1 + mulInc) };
    }
  }
}

const HAND_TYPE_SHORT_ZH: Readonly<Record<HandType, string>> = {
  high_card: '散牌',
  pair: '对子',
  two_pair: '两对',
  three_of_a_kind: '三条',
  straight: '顺子',
  flush: '同素',
  full_house: '葫芦',
  four_of_a_kind: '四条',
  straight_flush: '同素顺',
  five_of_a_kind: '五条',
};

const HAND_TYPE_POWER_LABEL_ZH: Readonly<Record<HandType, string>> = {
  high_card: '散牌',
  pair: '对子',
  two_pair: '两对',
  three_of_a_kind: '三条',
  straight: '顺子',
  flush: '同元素',
  full_house: '葫芦',
  four_of_a_kind: '四条',
  straight_flush: '同元素顺子',
  five_of_a_kind: '五条',
};

function matchesSectHandTypeBonus(
  bonus: SectHandTypeBonus,
  evaluation: HandEvaluation,
): boolean {
  if (
    bonus.minNonScoringCards !== undefined &&
    evaluation.nonScoringCards.length < bonus.minNonScoringCards
  ) {
    return false;
  }

  // 祭牌型门派专精（带每张伴随弃牌加筹码）：散牌至少须打出 3 张牌（正常伴随弃置 >=2 张，或泼墨全收 3..5 张全计分），
  // 防止 1 张单甩或 2 张浅层散牌白嫖 2烬/3烬/5烬 +4/+10/+20 专精倍率；两对等其他牌型不受此门槛限制
  if (
    bonus.addChipsPerNonScoringCard !== undefined &&
    bonus.addChipsPerNonScoringCard > 0 &&
    evaluation.handType === 'high_card' &&
    evaluation.playedCards.length < 3
  ) {
    return false;
  }

  const hasHandTypes = bonus.handTypes.length > 0;
  const matchesHandType = hasHandTypes && bonus.handTypes.includes(evaluation.handType);
  const hasFusion = evaluation.fusionType !== null;
  const hasQualifiedFusion =
    evaluation.spell.mode === 'fusion' &&
    evaluation.spell.isPairFusion !== true &&
    evaluation.scoringCards.length >= 4;

  if (bonus.requiresFusion === true) {
    // 杂家「两对/葫芦/≥4张常规融合」语义：指定牌型或 ≥4 张成牌触发的常规 2+2 双元融合均可命中，
    // 防止双引 1+1 异色对子融合（含叠「泼墨全收」扩充 scoringCards）白嫖杂家 ×1.35/×1.55/×1.60；若 handTypes 为空则严格要求 ≥4 张常规融合
    return hasHandTypes ? matchesHandType || hasQualifiedFusion : hasQualifiedFusion;
  }
  if (bonus.requiresFusion === false) {
    return (!hasHandTypes || matchesHandType) && !hasFusion;
  }
  return !hasHandTypes || matchesHandType;
}

function formatSectSpecialtySuffix(
  bonus: SectHandTypeBonus,
  evaluation: HandEvaluation,
): string {
  if (bonus.requiresFusion) {
    return '融合专精';
  }
  if (bonus.minNonScoringCards !== undefined && bonus.minNonScoringCards > 0) {
    return '祭牌专精';
  }
  if (bonus.handTypes.includes('flush') && !bonus.handTypes.includes('straight')) {
    return '同素专精';
  }
  if (bonus.handTypes.includes('straight') && !bonus.handTypes.includes('flush')) {
    return '顺子专精';
  }
  return `${HAND_TYPE_SHORT_ZH[evaluation.handType]}专精`;
}

/**
 * 评估带有「墨封」(ink_seal) 的牌在伴随弃置或满手溢出燃尽时触发的纯确定性效果。
 * - reason === 'unscored_discard'：作为伴随非成牌弃置，可补摸 1 张（受手牌未满上限约束）。
 * - reason === 'overflow_burn'：满手溢出燃尽，仅触发墨爆，不额外补摸牌（防链式多米诺自燃）。
 * 若该牌不含墨封，返回 null。
 */
export function evaluateInkSealBurn(
  card: Card,
  reason: InkSealTriggerReason = 'overflow_burn',
): InkSealBurnEffect | null {
  if (card.seal !== 'ink_seal') {
    return null;
  }
  return {
    triggered: true,
    reason,
    cardId: card.id,
    element: card.element,
    rank: card.rank,
    inkBurstChips: INK_SEAL_BURST_CHIPS,
    drawCards: reason === 'unscored_discard' ? INK_SEAL_BONUS_DRAWS : 0,
    pulseDamage: INK_SEAL_BURST_CHIPS,
    bonusInkDrops: 0,
  };
}

function resolveWalkerCardChipMult(
  context: ScoringContext,
): Readonly<Partial<Record<ElementType, number>>> | undefined {
  if (context.walkerCardChipMult) {
    return context.walkerCardChipMult;
  }
  if (context.walkerId === 'book_burner') {
    return { ember: BOOK_BURNER_EMBER_CHIP_MULT };
  }
  return undefined;
}

/**
 * 严格确定性、从左到右的符牌计分管线。
 *
 * 结算顺序：
 * 1. hand_base（牌型基础 + 诀谱等级）
 * 2. scoringCards 从左到右逐张结算（点数+bonusChips -> 行者元素倍率 -> 蜡封 -> on_card_scored 灯芯，支持重触发；
 *    琉璃先乘 ×1.5，再在全牌组总张数 > 5 时以 20% 概率判定碎裂并实时递减剩余牌数）
 * 3. nonScoringCards（伴随弃置牌）从左到右检查 ink_seal（墨封），触发墨爆筹码与额外摸牌
 * 4. heldCards 从左到右触发 on_held_card 灯芯
 * 5. 槽位 0..N-1 从左到右触发 on_score 灯芯
 * 6. sect_bonus（按已装备灯芯统计各门派最高激活档位，支持「并蒂」双门派且严格去重）
 * 7. 最终下界保护与得分/法术伤害计算
 */
export function scoreHand(
  evaluation: HandEvaluation,
  context: ScoringContext,
): ScoringResult {
  const statsTable = context.handStatsTable ?? DEFAULT_HAND_BASE_STATS;
  const handStats = statsTable[evaluation.handType] ?? DEFAULT_HAND_BASE_STATS[evaluation.handType];
  const equippedDefs: (WickDefinition | undefined)[] = context.wicks.map(
    (wick) => context.wickCatalog[wick.id],
  );
  // 5 杂门派基石「墨海通玄」：所有牌型临时等级 +1
  const miscKeystoneLevelBonus =
    (context.sectCatalog?.misc?.tiers.some((t) => t.requiredCount === 5) ?? false) &&
    countEquippedSects(context.wicks, context.wickCatalog).misc >= 5
      ? 1
      : 0;
  const rawLevelValue = context.handLevels?.[evaluation.handType];
  const rawLevel =
    rawLevelValue !== undefined && Number.isFinite(rawLevelValue) ? rawLevelValue : 1;
  const levelOffset = Math.max(0, Math.floor(rawLevel) - 1) + miscKeystoneLevelBonus;
  const metrics = deriveMetrics(evaluation, context, equippedDefs);
  const walkerChipMult = resolveWalkerCardChipMult(context);

  const steps: ScoreStep[] = [];
  const shatteredCardIds: string[] = [];
  const returnedCardIds: string[] = [];
  const inkSealEffects: InkSealBurnEffect[] = [];
  const spellModifiers = createDefaultSpellModifiers();
  const activeSectBonuses: ActiveSectBonus[] = [];
  let extraCasts = 0;
  let bonusDrawCount = 0;
  let inkDropDelta = 0;

  // 跟踪全牌组剩余张数以执行琉璃 <= 5 张免疫碎裂防死锁
  let remainingDeckSize: number | undefined =
    context.totalDeckSize ?? context.deckCards?.length;

  // 1. 牌型基础 + 诀谱等级 + 全局牌型基础倍率附加（如每日异象「赤月焚纸」+1）
  const allHandBaseMultBonus =
    context.allHandBaseMultBonus !== undefined && Number.isFinite(context.allHandBaseMultBonus)
      ? Math.max(0, Math.floor(context.allHandBaseMultBonus))
      : 0;
  const baseChips = handStats.baseChips + levelOffset * handStats.chipsPerLevel;
  const baseMult =
    handStats.baseMult + allHandBaseMultBonus + levelOffset * handStats.multPerLevel;
  let chips = baseChips;
  let mult = baseMult;

  steps.push({
    sourceType: 'hand_base',
    sourceId: evaluation.handType,
    label: evaluation.handType,
    chipsDelta: baseChips,
    multDelta: baseMult,
    chipsAfter: chips,
    multAfter: mult,
  });

  type WickScoreStep = ScoreStep & {
    readonly wickSlotIndex?: number;
    readonly extraCasts?: number;
  };

  const applyWickRule = (
    rule: WickScoringRule,
    wickState: WickState,
    wickDef: WickDefinition,
    slotIndex: number,
  ): void => {
    const dyn = resolveDynamicScaling(
      rule.dynamic,
      wickState,
      evaluation,
      context,
      equippedDefs,
      metrics,
    );
    const totalDeltaChips = finiteOrZero(rule.addChips) + finiteOrZero(dyn.deltaChips);
    const totalDeltaMult = finiteOrZero(rule.addMult) + finiteOrZero(dyn.deltaMult);
    const rawMulMult =
      finitePositiveMultOrOne(rule.mulMult) * finitePositiveMultOrOne(dyn.mulMult);
    const totalMulMult = Number.isFinite(rawMulMult) && rawMulMult > 0 ? rawMulMult : 1;

    let hasEffect = false;
    let grantedExtraCasts = 0;

    if (
      rule.extraCasts !== undefined &&
      Number.isFinite(rule.extraCasts) &&
      rule.extraCasts > 0
    ) {
      const addedCasts = Math.floor(rule.extraCasts);
      if (addedCasts > 0) {
        const nextCasts = Math.min(MAX_SPELL_RETRIGGERS, extraCasts + addedCasts);
        if (nextCasts > extraCasts) {
          grantedExtraCasts = nextCasts - extraCasts;
          extraCasts = nextCasts;
          hasEffect = true;
        }
      }
    }
    if (mergeSpellModifier(spellModifiers, rule.spellModifier)) {
      hasEffect = true;
    }

    const hasNumericChange =
      totalDeltaChips !== 0 || totalDeltaMult !== 0 || totalMulMult !== 1;

    if (hasNumericChange) {
      if (totalDeltaChips !== 0 && Number.isFinite(chips + totalDeltaChips)) {
        chips += totalDeltaChips;
      }
      if (totalDeltaMult !== 0 && Number.isFinite(mult + totalDeltaMult)) {
        mult += totalDeltaMult;
      }
      if (totalMulMult !== 1 && Number.isFinite(mult * totalMulMult)) {
        mult *= totalMulMult;
      }
      hasEffect = true;
    }

    if (hasEffect) {
      const wickStep: WickScoreStep = {
        sourceType: 'wick',
        sourceId: wickDef.id,
        label: wickDef.name,
        wickSlotIndex: slotIndex,
        ...(totalDeltaChips !== 0 ? { chipsDelta: totalDeltaChips } : {}),
        ...(totalDeltaMult !== 0 ? { multDelta: totalDeltaMult } : {}),
        ...(totalMulMult !== 1 ? { xMult: totalMulMult } : {}),
        ...(grantedExtraCasts > 0 ? { extraCasts: grantedExtraCasts } : {}),
        chipsAfter: chips,
        multAfter: mult,
      };
      steps.push(wickStep);
    }
  };

  // 2. scoringCards 从左到右逐张结算
  for (let cIdx = 0; cIdx < evaluation.scoringCards.length; cIdx++) {
    const card = evaluation.scoringCards[cIdx]!;

    // 先收集该牌的额外重触发次数（带安全上限防死循环，且饱和后不再记录多余空步）
    let extraRetriggers = 0;
    const retriggerWickEntries: { readonly def: WickDefinition; readonly slotIndex: number }[] = [];
    for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
      const def = equippedDefs[sIdx];
      if (!def?.scoringRules) {
        continue;
      }
      for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
        const rule = def.scoringRules[rIdx]!;
        if (
          rule.phase === 'on_card_scored' &&
          rule.retriggerCard !== undefined &&
          Number.isFinite(rule.retriggerCard) &&
          rule.retriggerCard > 0 &&
          matchesCondition(rule.condition, evaluation, context, metrics, card)
        ) {
          const added = Math.floor(rule.retriggerCard);
          if (added > 0 && extraRetriggers < MAX_CARD_RETRIGGERS) {
            const nextRetriggers = Math.min(MAX_CARD_RETRIGGERS, extraRetriggers + added);
            if (nextRetriggers > extraRetriggers) {
              extraRetriggers = nextRetriggers;
              retriggerWickEntries.push({ def, slotIndex: sIdx });
            }
          }
        }
      }
    }
    const totalTriggers = 1 + Math.min(MAX_CARD_RETRIGGERS, Math.max(0, extraRetriggers));

    for (let trigger = 0; trigger < totalTriggers; trigger++) {
      // 在首轮重触发开始前记录触发本次重触发的灯芯步（如「烙印」），供计分流水与灯芯槽位脉冲可视化
      if (trigger === 1 && retriggerWickEntries.length > 0) {
        for (let rtIdx = 0; rtIdx < retriggerWickEntries.length; rtIdx++) {
          const rtEntry = retriggerWickEntries[rtIdx]!;
          const retriggerStep: WickScoreStep = {
            sourceType: 'wick',
            sourceId: rtEntry.def.id,
            label: rtEntry.def.name,
            wickSlotIndex: rtEntry.slotIndex,
            chipsAfter: chips,
            multAfter: mult,
          };
          steps.push(retriggerStep);
        }
      }

      // 2a. 牌面点数 + 可选附加筹码
      const extraBonus = finiteOrZero(context.cardBonusChips?.[card.id]);
      const baseCardChips = card.rank + extraBonus;
      chips += baseCardChips;
      steps.push({
        sourceType: 'card',
        sourceId: card.id,
        label: `${card.element}_${card.rank}`,
        chipsDelta: baseCardChips,
        chipsAfter: chips,
        multAfter: mult,
      });

      // 2b. 行者元素筹码倍率（例如焚书生烬牌筹码翻倍 ×2）
      const elementMult = walkerChipMult?.[card.element];
      if (elementMult !== undefined && elementMult !== 1) {
        const bonus = Math.round(baseCardChips * (elementMult - 1));
        if (bonus !== 0) {
          chips += bonus;
          steps.push({
            sourceType: 'walker',
            sourceId: context.walkerId ?? `walker_${card.element}`,
            label: `walker_${card.element}`,
            chipsDelta: bonus,
            chipsAfter: chips,
            multAfter: mult,
          });
        }
      }

      // 2c. 蜡封触发（计分牌上的 ink_seal 打牌时不触发，仅在伴随弃置/燃尽时触发）
      if (card.seal === 'gold_wax') {
        chips += GOLD_WAX_CHIPS;
        steps.push({
          sourceType: 'seal',
          sourceId: 'gold_wax',
          label: 'gold_wax',
          chipsDelta: GOLD_WAX_CHIPS,
          chipsAfter: chips,
          multAfter: mult,
        });
      } else if (card.seal === 'cinnabar') {
        mult += CINNABAR_MULT;
        steps.push({
          sourceType: 'seal',
          sourceId: 'cinnabar',
          label: 'cinnabar',
          multDelta: CINNABAR_MULT,
          chipsAfter: chips,
          multAfter: mult,
        });
      } else if (card.seal === 'glaze') {
        mult *= GLAZE_MULT_FACTOR;
        steps.push({
          sourceType: 'seal',
          sourceId: 'glaze',
          label: 'glaze',
          xMult: GLAZE_MULT_FACTOR,
          chipsAfter: chips,
          multAfter: mult,
        });
      }

      // 2d. 槽位 0..N-1 中 phase === 'on_card_scored' 的灯芯规则
      for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
        const wick = context.wicks[sIdx]!;
        const def = equippedDefs[sIdx];
        if (!def?.scoringRules) {
          continue;
        }
        for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
          const rule = def.scoringRules[rIdx]!;
          if (
            rule.phase === 'on_card_scored' &&
            matchesCondition(rule.condition, evaluation, context, metrics, card)
          ) {
            applyWickRule(rule, wick, def, sIdx);
          }
        }
      }
    }

    // 琉璃碎裂判定：先乘 ×1.5 后每张计分琉璃牌判定一次；全牌组总张数 <= 5 时免疫碎裂！
    if (card.seal === 'glaze') {
      const canShatter =
        remainingDeckSize === undefined || remainingDeckSize > MIN_DECK_SIZE_FOR_GLAZE_SHATTER;
      if (canShatter && context.rng.chance(GLAZE_SHATTER_CHANCE)) {
        shatteredCardIds.push(card.id);
        if (remainingDeckSize !== undefined) {
          remainingDeckSize -= 1;
        }
        // 数据驱动 on_card_shatter 钩子（如「青瓷脆」琉璃碎裂立刻返还 +25 墨滴）
        for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
          const def = equippedDefs[sIdx];
          if (!def?.eventHooks) continue;
          for (let hIdx = 0; hIdx < def.eventHooks.length; hIdx++) {
            const hook = def.eventHooks[hIdx]!;
            if (hook.event === 'on_card_shatter' && hook.effect === 'gain_ink') {
              const rawAmount = Number(hook.params?.amount ?? 25);
              const amount = Number.isFinite(rawAmount) ? Math.max(0, Math.floor(rawAmount)) : 0;
              if (amount > 0) {
                inkDropDelta += amount;
              }
            }
          }
        }
      }
    }
  }

  // 3. nonScoringCards（伴随弃置牌）从左到右检查 ink_seal（墨封，仅在手牌未满时可补摸以防链式自燃；
  // 扣除同发中已计入 returnedCardIds 的回手牌占槽，并对 cardId 去重且排除已计分成牌，杜绝任何畸形输入引发伴弃重触发）
  const rawMaxHandSize =
    context.maxHandSize !== undefined && Number.isFinite(context.maxHandSize)
      ? context.maxHandSize
      : DEFAULT_HAND_LIMIT;
  const effectiveMaxHandSize = Math.max(1, Math.floor(rawMaxHandSize));
  let remainingHandCapacity = Math.max(
    0,
    effectiveMaxHandSize - context.heldCards.length - returnedCardIds.length,
  );
  const scoringCardIdSet = new Set<string>();
  for (let i = 0; i < evaluation.scoringCards.length; i++) {
    scoringCardIdSet.add(evaluation.scoringCards[i]!.id);
  }
  const triggeredDiscardInkSealIds = new Set<string>();

  for (let uIdx = 0; uIdx < evaluation.nonScoringCards.length; uIdx++) {
    const unscoredCard = evaluation.nonScoringCards[uIdx]!;
    if (
      scoringCardIdSet.has(unscoredCard.id) ||
      triggeredDiscardInkSealIds.has(unscoredCard.id)
    ) {
      continue;
    }
    const rawInkEffect = evaluateInkSealBurn(unscoredCard, 'unscored_discard');
    if (rawInkEffect) {
      triggeredDiscardInkSealIds.add(unscoredCard.id);
      const grantedDraws = Math.min(rawInkEffect.drawCards, remainingHandCapacity);
      remainingHandCapacity -= grantedDraws;
      const effectiveInkEffect: InkSealBurnEffect = {
        ...rawInkEffect,
        drawCards: grantedDraws,
      };
      inkSealEffects.push(effectiveInkEffect);
      bonusDrawCount += grantedDraws;
      inkDropDelta += effectiveInkEffect.bonusInkDrops;
      if (effectiveInkEffect.inkBurstChips !== 0) {
        chips += effectiveInkEffect.inkBurstChips;
        steps.push({
          sourceType: 'seal',
          sourceId: 'ink_seal',
          label: 'ink_seal',
          chipsDelta: effectiveInkEffect.inkBurstChips,
          chipsAfter: chips,
          multAfter: mult,
        });
      }
    }
  }

  // 4. 槽位 0..N-1 从左到右依次对 heldCards 触发 phase === 'on_held_card' 的灯芯规则
  //    确保左侧加法留手灯芯（如藏霜袖 +4 倍）完整结完全部留手牌后，右侧乘算留手灯芯（如玄冰魄 ×1.25）再连乘
  for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
    const wick = context.wicks[sIdx]!;
    const def = equippedDefs[sIdx];
    if (!def?.scoringRules) {
      continue;
    }
    const ruleTriggerCounts = new Array<number>(def.scoringRules.length).fill(0);
    for (let hIdx = 0; hIdx < context.heldCards.length; hIdx++) {
      const heldCard = context.heldCards[hIdx]!;
      for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
        const rule = def.scoringRules[rIdx]!;
        if (rule.phase !== 'on_held_card') {
          continue;
        }
        const maxTrig =
          rule.maxTriggersPerCast !== undefined && Number.isFinite(rule.maxTriggersPerCast)
            ? Math.max(0, Math.floor(rule.maxTriggersPerCast))
            : Number.POSITIVE_INFINITY;
        if (ruleTriggerCounts[rIdx]! >= maxTrig) {
          continue;
        }
        if (matchesCondition(rule.condition, evaluation, context, metrics, heldCard)) {
          ruleTriggerCounts[rIdx] = ruleTriggerCounts[rIdx]! + 1;
          applyWickRule(rule, wick, def, sIdx);
        }
      }
    }
  }

  // 5. 槽位 0..N-1 从左到右触发 phase === 'on_score' 的灯芯规则
  for (let sIdx = 0; sIdx < context.wicks.length; sIdx++) {
    const wick = context.wicks[sIdx]!;
    const def = equippedDefs[sIdx];
    if (!def?.scoringRules) {
      continue;
    }
    for (let rIdx = 0; rIdx < def.scoringRules.length; rIdx++) {
      const rule = def.scoringRules[rIdx]!;
      if (
        rule.phase === 'on_score' &&
        matchesCondition(rule.condition, evaluation, context, metrics)
      ) {
        applyWickRule(rule, wick, def, sIdx);
      }
    }
  }

  // 6. 门派共鸣（支持「并蒂」双门派同时计入且单件严格去重，档位数据驱动 2 / 3 / 5）
  //    两段式 Pass 保证所有激活门派的基础平加（如杂家 +3/+6/+12 倍）严格先于任意门派的乘算倍率（如影/霜/雷/烬 ×mulMult）结算，
  //    避免按固定 SECT_IDS 枚举导致 misc 永远排在乘区之后损失倍率；单门派或无平加/乘区冲突时维持单 step 语义。
  if (context.sectCatalog) {
    const activeEntries = resolveActiveSectEntries(evaluation, context);
    for (let i = 0; i < activeEntries.length; i++) {
      const entry = activeEntries[i]!;
      activeSectBonuses.push({ sectId: entry.sectId, count: entry.count, tier: entry.tier });
    }

    // 预先收集命中的招牌牌型专精，使基础门派与招牌专精在 Phase 6 遵循统一「全平加倍率严先于全乘算倍率」序
    const matchedSpecialties: {
      readonly sectId: SectType;
      readonly sectDef: SectDefinition;
      readonly bonus: SectHandTypeBonus;
      readonly specChips: number;
      readonly specMult: number;
      readonly specMulMult: number;
    }[] = [];
    for (let i = 0; i < activeEntries.length; i++) {
      const { sectId, sectDef, tier } = activeEntries[i]!;
      const handTypeBonus = tier.handTypeBonus;
      if (handTypeBonus && matchesSectHandTypeBonus(handTypeBonus, evaluation)) {
        const nonScoringCount = evaluation.nonScoringCards.length;
        const specChips =
          (handTypeBonus.addChips ?? 0) +
          (handTypeBonus.addChipsPerNonScoringCard ?? 0) * nonScoringCount;
        const specMult = handTypeBonus.addMult ?? 0;
        const specMulMult = handTypeBonus.mulMult ?? 1;
        if (specChips !== 0 || specMult !== 0 || specMulMult !== 1) {
          matchedSpecialties.push({
            sectId,
            sectDef,
            bonus: handTypeBonus,
            specChips,
            specMult,
            specMulMult,
          });
        }
      }
    }

    const hasAnyBaseMul = activeEntries.some((e) => (e.tier.mulMult ?? 1) !== 1);
    const hasAnySpecFlatMult = matchedSpecialties.some((s) => s.specMult !== 0);

    // 判定是否存在跨基础/专精的「平加倍率位于乘算倍率之后」冲突（如 3杂+2影、5烬基础×2.1+专精+20、2烬专精+4+2影×1.24）：
    // 需要拆分冲突混合项以保证 Phase 6 内全部平加倍率严格先于全部乘算倍率；无冲突单门派维持原单 step 语义。
    let seenBaseMul = false;
    let splitCombinedBaseSteps = hasAnyBaseMul && hasAnySpecFlatMult;
    if (!splitCombinedBaseSteps) {
      for (let i = 0; i < activeEntries.length; i++) {
        const t = activeEntries[i]!.tier;
        const hasFlat = (t.addMult ?? 0) !== 0;
        const hasMul = (t.mulMult ?? 1) !== 1;
        if (hasFlat && hasMul && seenBaseMul) {
          splitCombinedBaseSteps = true;
          break;
        }
        if (hasMul) {
          seenBaseMul = true;
        }
      }
    }

    let seenSpecMul = hasAnyBaseMul;
    let splitCombinedSpecSteps = false;
    for (let i = 0; i < matchedSpecialties.length; i++) {
      const s = matchedSpecialties[i]!;
      const hasFlat = s.specMult !== 0;
      const hasMul = s.specMulMult !== 1;
      if (hasFlat && hasMul && seenSpecMul) {
        splitCombinedSpecSteps = true;
        break;
      }
      if (hasMul) {
        seenSpecMul = true;
      }
    }

    // Pass 6a：先结算所有纯平加门派基础加成，以及拆分态下带平加筹码/倍率的混合门派基础部分（避免给纯乘算门派发空 step）
    const handledBaseFlatFlags: boolean[] = new Array(activeEntries.length).fill(false);
    for (let i = 0; i < activeEntries.length; i++) {
      const { sectId, sectDef, tier } = activeEntries[i]!;
      const deltaChips = tier.addChips ?? 0;
      const deltaMult = tier.addMult ?? 0;
      const mulMult = tier.mulMult ?? 1;
      const handleInPass6a =
        mulMult === 1 || (splitCombinedBaseSteps && (deltaChips !== 0 || deltaMult !== 0));

      if (handleInPass6a) {
        handledBaseFlatFlags[i] = true;
        const modChanged = mergeSpellModifier(spellModifiers, tier.spellModifier);
        if (deltaChips !== 0) {
          chips += deltaChips;
        }
        if (deltaMult !== 0) {
          mult += deltaMult;
        }
        if (deltaChips !== 0 || deltaMult !== 0 || modChanged) {
          steps.push({
            sourceType: 'sect',
            sourceId: sectId,
            label: `${sectDef.name}·${tier.label}`,
            ...(deltaChips !== 0 ? { chipsDelta: deltaChips } : {}),
            ...(deltaMult !== 0 ? { multDelta: deltaMult } : {}),
            chipsAfter: chips,
            multAfter: mult,
          });
        }
      }
    }

    // Pass 6a-续：紧接着在任何门派乘算（mulMult）之前结算所有纯平加专精与拆分态下的混合专精平加部分
    const handledSpecFlatFlags: boolean[] = new Array(matchedSpecialties.length).fill(false);
    for (let i = 0; i < matchedSpecialties.length; i++) {
      const s = matchedSpecialties[i]!;
      const handleInSpecPassA =
        s.specMulMult === 1 || (splitCombinedSpecSteps && (s.specChips !== 0 || s.specMult !== 0));
      if (handleInSpecPassA) {
        handledSpecFlatFlags[i] = true;
        if (s.specChips !== 0) chips += s.specChips;
        if (s.specMult !== 0) mult += s.specMult;
        if (s.specChips !== 0 || s.specMult !== 0) {
          steps.push({
            sourceType: 'sect',
            sourceId: `${s.sectId}_specialty`,
            label: `${s.sectDef.name}·${formatSectSpecialtySuffix(s.bonus, evaluation)}`,
            ...(s.specChips !== 0 ? { chipsDelta: s.specChips } : {}),
            ...(s.specMult !== 0 ? { multDelta: s.specMult } : {}),
            chipsAfter: chips,
            multAfter: mult,
          });
        }
      }
    }

    // Pass 6b：再结算所有带乘算倍率（mulMult !== 1）的门派基础加成；未在 Pass 6a 处理的门派在此合并其自身平加/词条与乘算为 1 step
    for (let i = 0; i < activeEntries.length; i++) {
      const { sectId, sectDef, tier } = activeEntries[i]!;
      const mulMult = tier.mulMult ?? 1;
      if (mulMult === 1) {
        continue;
      }
      if (handledBaseFlatFlags[i]) {
        mult *= mulMult;
        steps.push({
          sourceType: 'sect',
          sourceId: sectId,
          label: `${sectDef.name}·${tier.label}`,
          xMult: mulMult,
          chipsAfter: chips,
          multAfter: mult,
        });
      } else {
        const deltaChips = tier.addChips ?? 0;
        const deltaMult = tier.addMult ?? 0;
        const modChanged = mergeSpellModifier(spellModifiers, tier.spellModifier);
        if (deltaChips !== 0) {
          chips += deltaChips;
        }
        if (deltaMult !== 0) {
          mult += deltaMult;
        }
        mult *= mulMult;
        if (deltaChips !== 0 || deltaMult !== 0 || mulMult !== 1 || modChanged) {
          steps.push({
            sourceType: 'sect',
            sourceId: sectId,
            label: `${sectDef.name}·${tier.label}`,
            ...(deltaChips !== 0 ? { chipsDelta: deltaChips } : {}),
            ...(deltaMult !== 0 ? { multDelta: deltaMult } : {}),
            xMult: mulMult,
            chipsAfter: chips,
            multAfter: mult,
          });
        }
      }
    }

    // Pass 6b-续：最后结算所有带乘算倍率的门派招牌专精加成
    for (let i = 0; i < matchedSpecialties.length; i++) {
      const s = matchedSpecialties[i]!;
      if (s.specMulMult === 1) continue;
      if (handledSpecFlatFlags[i]) {
        mult *= s.specMulMult;
        steps.push({
          sourceType: 'sect',
          sourceId: `${s.sectId}_specialty`,
          label: `${s.sectDef.name}·${formatSectSpecialtySuffix(s.bonus, evaluation)}`,
          xMult: s.specMulMult,
          chipsAfter: chips,
          multAfter: mult,
        });
      } else {
        if (s.specChips !== 0) chips += s.specChips;
        if (s.specMult !== 0) mult += s.specMult;
        mult *= s.specMulMult;
        steps.push({
          sourceType: 'sect',
          sourceId: `${s.sectId}_specialty`,
          label: `${s.sectDef.name}·${formatSectSpecialtySuffix(s.bonus, evaluation)}`,
          ...(s.specChips !== 0 ? { chipsDelta: s.specChips } : {}),
          ...(s.specMult !== 0 ? { multDelta: s.specMult } : {}),
          xMult: s.specMulMult,
          chipsAfter: chips,
          multAfter: mult,
        });
      }
    }
  }

  // 6.5 牌型终乘威能系数（handPowerMult）：在 on_score 灯芯与门派共鸣之后、最终相乘之前结算，
  // 严格保底 Math.max(1, mult * handPowerMult)，确保前 1–3 夜零灯芯散牌不被压成小数仍能活下来
  const handPowerMult = resolveHandPowerMult(
    evaluation.handType,
    evaluation.playedCards.length,
    handStats.handPowerMult ?? DEFAULT_HAND_BASE_STATS[evaluation.handType].handPowerMult,
  );
  if (handPowerMult !== 1) {
    const multBeforePower = mult;
    const rawAfterPower = multBeforePower * handPowerMult;
    const nextMult = Math.max(1, rawAfterPower);
    mult = nextMult;
    let powerLabel: string;
    if (evaluation.handType === 'high_card') {
      if (nextMult === 1 && rawAfterPower < 1) {
        powerLabel =
          multBeforePower <= 1 + 1e-6
            ? '孤符力微(保底1倍)'
            : '孤符力微(削减至保底1倍)';
      } else {
        powerLabel = '孤符力微';
      }
    } else {
      powerLabel = `${HAND_TYPE_POWER_LABEL_ZH[evaluation.handType]}威能`;
    }
    steps.push({
      sourceType: 'hand_base',
      sourceId: `${evaluation.handType}_power`,
      label: powerLabel,
      xMult: handPowerMult,
      chipsAfter: chips,
      multAfter: mult,
    });
  }
  const includesShadowSpell =
    evaluation.spell.mode === 'single'
      ? evaluation.spell.element === 'shadow'
      : evaluation.spell.elements.includes('shadow');
  mergeSpellModifier(
    spellModifiers,
    resolveHandSpellModifiers(evaluation.handType, evaluation.playedCards.length, {
      includesShadowSpell,
    }),
  );

  // 7. 融合标记（供 UI 动画回放）与最终相乘收尾步（1:1 计分动画数据源）
  if (evaluation.fusionType !== null) {
    steps.push({
      sourceType: 'fusion',
      sourceId: evaluation.fusionType,
      label: evaluation.fusionType,
      chipsAfter: chips,
      multAfter: mult,
    });
  }

  const safeChips = Number.isFinite(chips) ? chips : baseChips;
  const safeMult = Number.isFinite(mult) ? mult : baseMult;
  const finalChips = Math.max(1, Math.round(safeChips));
  const finalMult = Math.max(1, Number(safeMult.toFixed(4)));
  const rawFinalScore = Math.round(finalChips * finalMult);
  const finalScore = Number.isFinite(rawFinalScore)
    ? Math.max(1, rawFinalScore)
    : Number.MAX_SAFE_INTEGER;
  const rawSpellCoeff = context.spellCoefficient;
  const spellCoefficient =
    rawSpellCoeff !== undefined && Number.isFinite(rawSpellCoeff) && rawSpellCoeff > 0
      ? rawSpellCoeff
      : 1;
  const rawSpellDamage = Math.round(finalScore * spellCoefficient);
  const spellDamage = Number.isFinite(rawSpellDamage)
    ? Math.max(1, rawSpellDamage)
    : Number.MAX_SAFE_INTEGER;

  steps.push({
    sourceType: 'status',
    sourceId: 'final_multiply',
    label: '最终相乘',
    chipsAfter: finalChips,
    multAfter: finalMult,
  });

  return {
    // ScoreBreakdown 标准字段
    handType: evaluation.handType,
    playedCardIds: evaluation.playedCards.map((c) => c.id),
    scoringCardIds: evaluation.scoringCards.map((c) => c.id),
    baseChips,
    baseMult,
    finalChips,
    finalMult,
    finalScore,
    primaryElement: evaluation.primaryElement,
    fusionType: evaluation.fusionType,
    steps,
    retriggerCount: extraCasts,
    shatteredCardIds,
    returnedCardIds,
    bonusDrawCount,
    inkDropDelta,
    // 扩展明细字段
    evaluation,
    unscoredCardIds: evaluation.nonScoringCards.map((c) => c.id),
    spellDamage,
    extraCasts,
    spellModifiers,
    activeSectBonuses,
    inkSealEffects,
  };
}

/**
 * 将一次施放的计分流水格式化为紧凑易读的纯文本（供调试日志、无头模拟器与 CLI 沙盒使用）。
 */
export function formatScoreBreakdown(result: ScoreBreakdown): string {
  const spellTag = result.fusionType
    ? `fusion:${result.fusionType} (主:${result.primaryElement})`
    : `element:${result.primaryElement}`;

  const extras: string[] = [];
  if (result.retriggerCount > 0) {
    extras.push(`额外施放+${result.retriggerCount}`);
  }
  if (result.bonusDrawCount > 0) {
    extras.push(`补摸+${result.bonusDrawCount}`);
  }
  if (result.shatteredCardIds.length > 0) {
    extras.push(`碎裂:${result.shatteredCardIds.join(',')}`);
  }
  const extraSuffix = extras.length > 0 ? ` | ${extras.join(' ')}` : '';

  const lines: string[] = [
    `[${result.handType}] ${spellTag} => ${result.finalChips} × ${result.finalMult} = ${result.finalScore}${extraSuffix}`,
  ];

  for (let i = 0; i < result.steps.length; i++) {
    const step = result.steps[i]!;
    const deltas: string[] = [];
    if (step.chipsDelta !== undefined) {
      deltas.push(`${step.chipsDelta >= 0 ? '+' : ''}${step.chipsDelta}筹`);
    }
    if (step.multDelta !== undefined) {
      deltas.push(`${step.multDelta >= 0 ? '+' : ''}${step.multDelta}倍`);
    }
    if (step.xMult !== undefined) {
      deltas.push(`×${step.xMult}倍`);
    }

    const deltaPart = deltas.length > 0 ? ` ${deltas.join(' ')}` : '';
    const tail =
      step.sourceType === 'status' && step.sourceId === 'final_multiply'
        ? ` -> ${step.chipsAfter} × ${step.multAfter} = ${result.finalScore}`
        : ` -> ${step.chipsAfter} × ${step.multAfter}`;
    lines.push(`  ${i + 1}. [${step.sourceType}] ${step.label}:${deltaPart}${tail}`);
  }

  return lines.join('\n');
}
