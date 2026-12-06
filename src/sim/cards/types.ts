/**
 * 《墨烛牌局》(Inkwick) 符牌与计分核心类型契约
 *
 * 100% 对齐并直接复用 `src/sim/contracts.ts` 的权威共享类型。
 * 纯 TypeScript 模拟层：严禁依赖 Phaser、DOM、Window 或 Math.random()。
 */

import type {
  Card,
  CardCastContext,
  CardCombatEventResult,
  CardEnginePort,
  ElementType,
  FusionType,
  HandType,
  ManualLevelMap,
  Rng,
  ScoreBreakdown,
  ScoreStep,
  SectType,
  WalkerId,
  WaxSealType,
  WickState,
  WickTrigger,
} from '../contracts';
import {
  DEFAULT_HAND_LIMIT,
  ELEMENTS,
  ELEMENT_COLORS,
  ELEMENT_HEX,
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  MAX_WICK_SLOTS,
} from '../contracts';

export type {
  Card,
  CardCastContext,
  CardCombatEventResult,
  CardEnginePort,
  ElementType,
  FusionType,
  HandType,
  ManualLevelMap,
  Rng,
  ScoreBreakdown,
  ScoreStep,
  SectType,
  WalkerId,
  WaxSealType,
  WickState,
  WickTrigger,
};

export {
  DEFAULT_HAND_LIMIT,
  ELEMENTS,
  ELEMENT_COLORS,
  ELEMENT_HEX,
  HAND_TYPES_ASCENDING,
  MAX_CAST_CARDS,
  MAX_WICK_SLOTS,
};

/** 语义别名，底层严格等同 contracts.ts 中的共享类型 */
export type Element = ElementType;
export type SectId = SectType;
export type ActiveWaxSeal = Exclude<WaxSealType, 'none'>;
export type WaxSeal = ActiveWaxSeal;

export const SECT_IDS: readonly SectType[] = [
  'ember',
  'frost',
  'thunder',
  'shadow',
  'misc',
] as const;

export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export const RANKS: readonly Rank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** 牌型从低到高的严格排序（复用 contracts.HAND_TYPES_ASCENDING） */
export const HAND_TYPE_ORDER: readonly HandType[] = HAND_TYPES_ASCENDING;

export type SpellKind =
  | { readonly mode: 'single'; readonly element: ElementType }
  | {
      readonly mode: 'fusion';
      readonly fusion: FusionType;
      readonly elements: readonly [ElementType, ElementType];
      readonly primaryElement: ElementType;
      /** true 表示由 allowPairFusion（如「双引」）触发的 1+1 异色对子融合；常规 2+2 融合省略 */
      readonly isPairFusion?: boolean;
    };

export interface HandEvalOptions {
  /** 构成顺子所需最少张数，默认 5 */
  readonly straightMinCards?: number;
  /** 构成同元素所需最少张数，默认 5 */
  readonly flushMinCards?: number;
  /** 顺子相邻牌之间允许跳过的最大空点数，默认 0（0 表示严格连续，1 表示允许跳 1 点） */
  readonly straightMaxGap?: number;
  /** 若为 true，所有打出的牌均计入 scoringCards */
  readonly allCardsScore?: boolean;
  /** 专属灯芯规则：允许 1+1（各 1 张且总计分牌为 2 张）也触发元素融合 */
  readonly allowPairFusion?: boolean;
}

export interface HandEvaluation {
  readonly handType: HandType;
  readonly playedCards: readonly Card[];
  readonly scoringCards: readonly Card[];
  readonly nonScoringCards: readonly Card[];
  /** 主元素（非融合平局与融合主元均遵循：先比点数之和，再按玩家选牌最左顺序） */
  readonly primaryElement: ElementType;
  /** 元素融合类型（默认双元各 >= 2 张触发；null 表示单元素法术） */
  readonly fusionType: FusionType | null;
  readonly spell: SpellKind;
  /** 基于 scoringCards 统计的各元素张数 */
  readonly elementCounts: Readonly<Record<ElementType, number>>;
}

export interface HandBaseStats {
  readonly handType: HandType;
  readonly baseChips: number;
  readonly baseMult: number;
  readonly chipsPerLevel: number;
  readonly multPerLevel: number;
  /** 牌型终乘威能系数（第 6.5 步结算；散牌按打出总张数 1..5 阶梯解封 0.30→1.00，保底最终倍率 >= 1） */
  readonly handPowerMult?: number;
}

export type WickRarity = 'common' | 'uncommon' | 'rare' | 'legendary';

export type WickCategory =
  | 'chips'
  | 'add_mult'
  | 'mul_mult'
  | 'conditional'
  | 'scaling'
  | 'economy'
  | 'rule_changer';

export interface WickCondition {
  readonly cardElements?: readonly ElementType[];
  readonly cardParity?: 'odd' | 'even';
  readonly cardRanks?: readonly Rank[];
  readonly cardHasSeal?: boolean;
  readonly cardSeals?: readonly ActiveWaxSeal[];
  readonly handTypes?: readonly HandType[];
  /** 排除指定牌型（供主峰/保底互斥规则分流，不污染构筑推牌画像） */
  readonly excludeHandTypes?: readonly HandType[];
  /** 主元素或融合包含任一指定元素 */
  readonly spellElements?: readonly ElementType[];
  readonly requiresFusion?: boolean;
  /** 限定融合来源：'pair' 仅匹配 1+1 对子融合（isPairFusion === true），'regular' 仅匹配常规 2+2 融合 */
  readonly fusionOrigin?: 'pair' | 'regular';
  /** 精确绑定指定融合技（供专属并蒂灯芯绑定各自单一融合技） */
  readonly fusionTypes?: readonly FusionType[];
  /** 打出牌（含非成牌）包含指定元素 */
  readonly playedContainsElement?: ElementType;
  /** 仅按成牌（scoringCards）校验是否包含指定元素（防止伴随弃置牌白嫖） */
  readonly scoringContainsElement?: ElementType;
  readonly minScoringCards?: number;
  readonly maxScoringCards?: number;
  /** 本次打出中至少包含多少张伴随非成牌（nonScoringCards.length >= minNonScoringCards） */
  readonly minNonScoringCards?: number;
  /** 施放前手牌张数上限 */
  readonly maxHandSizeBeforeCast?: number;
  readonly minHandSizeAfterCast?: number;
  /** 施放后剩余手牌张数上限（例如 0 表示施放后手牌恰好清空） */
  readonly maxHandSizeAfterCast?: number;
  readonly minBurnedThisNight?: number;
  readonly minDashesRecently?: number;
  readonly minInkDrops?: number;
  readonly minUniqueElementsInHand?: number;
  readonly exactUniqueElementsScored?: number;
  readonly nightParity?: 'odd' | 'even';
  readonly isBossNight?: boolean;
  /** 阵图师场上至少存活的墨阵桩数（如 >= 2 双桩墨弦、>= 3 三才墨阵） */
  readonly minFormationNodes?: number;
}

/** 语义别名，兼容灯芯数据表命名约定 */
export type WickTriggerCondition = WickCondition;

export type WickDynamicScaling =
  | {
      readonly kind: 'per_ink_drops';
      readonly per: number;
      readonly addChips?: number;
      readonly addMult?: number;
      readonly mulMultStep?: number;
      readonly max?: number;
    }
  | {
      readonly kind: 'per_stack';
      readonly addChips?: number;
      readonly addMult?: number;
      readonly mulMultStep?: number;
      /** 成长加成数值硬上限（addChips / addMult / mulMult 增量的封顶值） */
      readonly max?: number;
    }
  | {
      readonly kind: 'per_burned_this_night';
      readonly addChips?: number;
      readonly addMult?: number;
      readonly max?: number;
    }
  | {
      readonly kind: 'per_element_in_deck';
      readonly element: ElementType;
      readonly addChips?: number;
      readonly addMult?: number;
    }
  | {
      readonly kind: 'per_empty_wick_slot';
      readonly addMult?: number;
      readonly mulMultStep?: number;
    }
  | {
      readonly kind: 'per_thunder_chain';
      readonly addChips?: number;
      readonly addMult?: number;
    }
  | {
      readonly kind: 'per_held_card';
      readonly element?: ElementType;
      readonly addChips?: number;
      readonly addMult?: number;
    }
  | {
      readonly kind: 'per_missing_hp_pct';
      readonly perPct: number;
      readonly addMult?: number;
      readonly max?: number;
    }
  | {
      readonly kind: 'per_distinct_sect';
      readonly addMult?: number;
      readonly mulMultStep?: number;
    }
  | {
      readonly kind: 'per_non_scoring_card';
      readonly addChips?: number;
      readonly addMult?: number;
      readonly mulMultStep?: number;
      readonly max?: number;
    }
  | {
      readonly kind: 'per_enemies_inside_formation';
      readonly addChips?: number;
      readonly addMult?: number;
      readonly mulMultStep?: number;
      readonly max?: number;
    };

export interface SpellModifierPatch {
  readonly frozenTargetDamageMult?: number;
  readonly burnDurationBonus?: number;
  readonly chainBonus?: number;
  readonly critChanceBonus?: number;
  readonly lifestealBonus?: number;
  readonly aoeRadiusMult?: number;
  readonly chipsPerChain?: number;
  readonly emberDetonateKeystone?: boolean;
  readonly frostShatterKeystone?: boolean;
  readonly thunderBounceKeystone?: boolean;
  readonly shadowOvercritKeystone?: boolean;
  readonly formationDetonateBonusMult?: number;
  readonly formationKeepNodes?: number;
}

export interface WickScoringRule {
  readonly phase: 'on_card_scored' | 'on_held_card' | 'on_score';
  readonly condition?: WickCondition;
  readonly addChips?: number;
  readonly addMult?: number;
  readonly mulMult?: number;
  /** 仅用于 on_card_scored，增加该计分牌的重触发次数 */
  readonly retriggerCard?: number;
  /** 仅用于 on_held_card：单次施放内该规则最多计入的手牌张数上限（防高扩手牌指数爆炸，省略表示不限） */
  readonly maxTriggersPerCast?: number;
  /** 额外施放次数（例如双响：对子类牌型额外施放一次） */
  readonly extraCasts?: number;
  readonly dynamic?: WickDynamicScaling;
  readonly spellModifier?: SpellModifierPatch;
}

export interface WickRuleModifiers extends HandEvalOptions {
  readonly maxHandSizeDelta?: number;
  readonly drawIntervalMult?: number;
  readonly castCooldownDelta?: number;
  readonly extraWickSlots?: number;
  readonly shopPriceMult?: number;
}

export interface WickEventHook {
  readonly event:
    | 'on_dash'
    | 'on_draw'
    | 'on_burn'
    | 'on_cast'
    | 'on_crit'
    | 'on_kill'
    | 'on_chain'
    | 'on_formation_detonate'
    | 'on_night_start'
    | 'on_night_end'
    | 'on_shop_buy'
    | 'on_card_shatter';
  readonly effect: string;
  readonly params?: Readonly<Record<string, number | string | boolean>>;
}

export interface WickDefinition {
  readonly id: string;
  readonly name: string;
  readonly sect: SectType;
  /** 可选定义级「并蒂」(Dual-Sect) 副门派 */
  readonly secondarySect?: SectType;
  /** 可选专属行者白名单（仅指定行者在夜市/随机池中可见，保障既有行者零漂移与零废槽） */
  readonly exclusiveWalkerIds?: readonly WalkerId[];
  readonly rarity: WickRarity;
  readonly category: WickCategory;
  readonly price: number;
  /** 可选夜市最早现世夜数（例如第 3 夜起才解锁高门槛/蜡封专属/并蒂灯芯；省略表示第 1 夜即可刷出） */
  readonly minNight?: number;
  readonly shortEffect: string;
  readonly description: string;
  readonly flavor: string;
  readonly inM1?: boolean;
  readonly ruleModifiers?: WickRuleModifiers;
  readonly scoringRules?: readonly WickScoringRule[];
  readonly eventHooks?: readonly WickEventHook[];
  readonly unlockCondition?: string;
}

export interface SectHandTypeBonus {
  readonly handTypes: readonly HandType[];
  readonly requiresFusion?: boolean;
  readonly minNonScoringCards?: number;
  readonly addChips?: number;
  readonly addChipsPerNonScoringCard?: number;
  readonly addMult?: number;
  readonly mulMult?: number;
}

export interface SectTierBonus {
  readonly requiredCount: number;
  readonly label: string;
  readonly description: string;
  readonly addChips?: number;
  readonly addMult?: number;
  readonly mulMult?: number;
  readonly spellModifier?: SpellModifierPatch;
  readonly handTypeBonus?: SectHandTypeBonus;
}

export interface SectDefinition {
  readonly id: SectType;
  readonly name: string;
  readonly color: string;
  /**
   * 门派共鸣绑定的元素：
   * - 非 null 时，仅当成牌（scoringCards）包含该元素（或主元素/融合包含该元素）才触发加成；
   * - 为 null 或 undefined 时无元素限制（如杂家）。
   */
  readonly boundElement?: ElementType | null;
  readonly description: string;
  readonly tiers: readonly SectTierBonus[];
}

export interface SpellModifiers {
  readonly frozenTargetDamageMult: number;
  readonly burnDurationBonus: number;
  readonly chainBonus: number;
  readonly critChanceBonus: number;
  readonly lifestealBonus: number;
  readonly aoeRadiusMult: number;
  readonly chipsPerChain: number;
  readonly emberDetonateKeystone?: boolean;
  readonly frostShatterKeystone?: boolean;
  readonly thunderBounceKeystone?: boolean;
  readonly shadowOvercritKeystone?: boolean;
  readonly formationDetonateBonusMult?: number;
  readonly formationKeepNodes?: number;
}

export type InkSealTriggerReason = 'unscored_discard' | 'overflow_burn';

export interface InkSealBurnEffect {
  readonly triggered: true;
  readonly reason: InkSealTriggerReason;
  readonly cardId: string;
  readonly element: ElementType;
  readonly rank: number;
  /** 伴随弃置/燃尽墨爆附加筹码（与 seals.ts inkBurstBaseScore 对齐） */
  readonly inkBurstChips: number;
  /** 墨封触发额外摸牌数（满手溢出燃尽时固定为 0 以防链式自燃） */
  readonly drawCards: number;
  /** 燃尽时可造成的范围脉冲基础伤害 */
  readonly pulseDamage: number;
  /** 墨滴变化（默认 0，留给后续扩展） */
  readonly bonusInkDrops: number;
}

export interface ScoringContext {
  readonly handLevels?: Readonly<Partial<ManualLevelMap>>;
  readonly handStatsTable?: Readonly<Record<HandType, HandBaseStats>>;
  /** 全局牌型基础倍率附加值（如每日异象「赤月焚纸」全牌型基础倍率 +1，默认 0） */
  readonly allHandBaseMultBonus?: number;
  /** 已装备灯芯（直接复用 contracts.WickState），按槽位 0..N-1 从左到右触发 */
  readonly wicks: readonly WickState[];
  readonly wickCatalog: Readonly<Record<string, WickDefinition>>;
  readonly sectCatalog?: Readonly<Record<SectType, SectDefinition>>;
  /** 最大灯芯槽位数（默认 MAX_WICK_SLOTS = 5，会自动叠加灯芯的 extraWickSlots） */
  readonly maxWickSlots?: number;
  /** 当前手牌上限（默认 DEFAULT_HAND_LIMIT = 8，用于校验伴随弃置墨封仅在手牌未满时补摸） */
  readonly maxHandSize?: number;
  /** 施放后留在手里的牌 */
  readonly heldCards: readonly Card[];
  /** 施放前的手牌总数（若未提供则按 heldCards.length + playedCards.length 计算） */
  readonly handSizeBeforeCast?: number;
  /**
   * 当前全牌组存活总张数（用于琉璃 <= 5 张免疫碎裂防死锁）。
   * 若未显式传入但传入了 deckCards，则取 deckCards.length。
   */
  readonly totalDeckSize?: number;
  /** 可选的单牌附加永久筹码映射（cardId -> bonusChips） */
  readonly cardBonusChips?: Readonly<Record<string, number>>;
  readonly walkerId?: WalkerId;
  /** 行者元素筹码倍率（如焚书生 { ember: 2.0 }；若未传且 walkerId === 'book_burner' 自动启用） */
  readonly walkerCardChipMult?: Readonly<Partial<Record<ElementType, number>>>;
  readonly inkDrops?: number;
  readonly burnedThisNight?: number;
  readonly dashesRecently?: number;
  readonly thunderChainsContext?: number;
  /**
   * 是否允许 `thunderChainsContext` 显式覆写本次雷法术推导跳数（仅供计分沙盒/单测手动模拟，默认 false）。
   * 实战默认忽略滞后历史 `thunderChainsContext`，始终以 `resolveExpectedThunderChains` 作为唯一真相源，
   * 杜绝单怪/Boss 污染下发大牌与 `0→1` 断崖反转。
   */
  readonly overrideThunderChains?: boolean;
  readonly frozenTargetCount?: number;
  /** 已损失生命百分比，量纲为 `0..100` 百分数（例如半血为 `50`，与 `scoring.ts` `per_missing_hp_pct` 对齐） */
  readonly missingHpPct?: number;
  readonly nightNumber?: number;
  readonly isBossNight?: boolean;
  /** 阵图师当前场上存活墨阵桩数（0..3） */
  readonly activeFormationNodes?: number;
  /** 阵图师当前墨阵域/包络内敌人数量 */
  readonly enemiesInsideFormation?: number;
  readonly deckCards?: readonly Card[];
  /** 法术伤害系数，默认 1.0 */
  readonly spellCoefficient?: number;
  readonly rng: Rng;
}

export interface ActiveSectBonus {
  readonly sectId: SectType;
  readonly count: number;
  readonly tier: SectTierBonus;
}

/**
 * 计分引擎输出：完全兼容并扩展 `contracts.ScoreBreakdown`。
 */
export interface ScoringResult extends ScoreBreakdown {
  readonly evaluation: HandEvaluation;
  readonly unscoredCardIds: readonly string[];
  readonly spellDamage: number;
  readonly extraCasts: number;
  readonly spellModifiers: SpellModifiers;
  readonly activeSectBonuses: readonly ActiveSectBonus[];
  readonly inkSealEffects: readonly InkSealBurnEffect[];
}
