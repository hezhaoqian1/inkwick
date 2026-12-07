import {
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  SECTS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WICKS_BY_ID,
  calculateShopInterest,
  resolveEffectiveManualLevel,
  resolveFusionType,
  type SectCatalogEntry,
} from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import {
  MIN_DECK_SIZE_FOR_GLAZE_SHATTER,
  countEquippedSects,
  resolveHandPowerMult,
  scoreHand,
} from '../sim/cards/scoring';
import {
  DEFAULT_FORMATION_CONFIG,
  computeFormationDetonateDamageMult,
  shouldHandDetonateFormation,
} from '../sim/combat/formation';
import {
  SECT_IDS,
  type HandEvalOptions,
  type HandEvaluation,
  type ScoringResult,
  type SectTierBonus,
  type WickDefinition,
} from '../sim/cards/types';
import {
  DEFAULT_HAND_LIMIT,
  MAX_CAST_CARDS,
  MAX_WICK_SLOTS,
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
  /** 阵图师当前场上存活墨阵桩数（0..3，供墨阵灯芯实时预览） */
  readonly activeFormationNodes?: number;
  /** 阵图师当前墨阵域/包络内敌人数量（供三才阵芯实时预览） */
  readonly enemiesInsideFormation?: number;
  readonly deckCards?: readonly Card[];
  /** 可选基础手牌上限（未含灯芯 maxHandSizeDelta，内部会自动叠加被动修正） */
  readonly maxHandSize?: number;
  /**
   * 可选生效手牌上限（调用方若已把灯芯 maxHandSizeDelta 计入上限，如 CombatSim / HandUI，
   * 传此字段将直接使用而不再二次相加；同时提供时优先于 maxHandSize）
   */
  readonly effectiveMaxHandSize?: number;
  /** 可选手牌视觉排序模式（默认 `'draw_order'`）；非 `'draw_order'` 时候选/选牌均复用 `compareCardsForSortMode` */
  readonly sortMode?: HandSortMode;
}

export interface BetterHandHint {
  readonly handType: HandType;
  readonly handName: string;
  readonly handPowerMult: number;
  readonly isFusion: boolean;
  readonly fusionName: string | null;
  /** 凑出该牌型相比当前实际有效威能的倍率差（如 未保底 顺子 1.62 / 0.3 = 5.4；保底 1× 时 1.52 / 1.0 = 1.5） */
  readonly powerRatioVsCurrent: number;
  /** 经真实无副作用计分引擎结算后的最佳候选牌型单次施放预估总分 */
  readonly estimatedBestScore?: number;
  /** 最佳候选牌型触发的额外连放次数（如天鼓芯 / 双响 +1） */
  readonly estimatedBestExtraCasts?: number;
  /** 最佳候选牌型计入额外连放后的等效总分（estimatedBestScore * (1 + estimatedBestExtraCasts)） */
  readonly estimatedBestEffectiveScore?: number;
  /** 最佳候选牌型真实等效总分（含连放）与当前选中牌等效总分的倍率差（保留 1 位小数） */
  readonly scoreRatioVsCurrent?: number;
  /** 最佳候选牌型计入额外连放后的等效法伤（spellDamage * (1 + extraCasts)） */
  readonly estimatedBestEffectiveSpellDamage?: number;
  /** 最佳候选牌型真实等效法伤（含法术系数与连放）与当前选中牌等效法伤的倍率差（保留 2 位小数） */
  readonly spellDamageRatio?: number;
  /** 最佳候选牌型生效的元素/融合法术伤害系数（如雷火劫 1.35、霜 0.95） */
  readonly recommendedSpellMultiplier?: number;
  /** 若推荐成牌含主动计分蜡封（琉璃 / 朱砂 / 金蜡），附紧凑中文标签（如「含琉璃·朱砂」「含琉璃」） */
  readonly sealHighlightLabel?: string;
  /** 可直接改选组成该更强牌型的手牌 ID 列表 */
  readonly recommendedCardIds?: readonly string[];
}

export type BetterHandOpportunity = BetterHandHint;

export interface BuildTargetProfile {
  /** 面向玩家的目标牌型简述（如「同元素」「顺子」「三条系」「两对/融合」「伴弃换牌」） */
  readonly targetLabel: string;
  /** 本构筑推荐主打的目标牌型列表（去重、按优先级排列） */
  readonly targetHandTypes: readonly HandType[];
  /** 是否明确以元素融合作为主力收益方向 */
  readonly requiresFusion: boolean;
  /** 是否明确以伴随弃牌/大散牌作为主力收益方向 */
  readonly prefersCompanionDiscard: boolean;
  /** 紧凑构筑短标（如「雷门推顺子」「霜门推同素」「推顺子」「推两对/融合」） */
  readonly summaryBadge: string;
  /** 构筑视觉强调色（取主导门派色或暖金 #F2B35B） */
  readonly accentColor: string;
}

export interface BuildReadyHandCue {
  /** 构筑短标（如「雷门推顺子」「推同素」） */
  readonly buildBadge: string;
  readonly handType: HandType;
  readonly handName: string;
  /** 若为融合构筑且该招牌大牌触发元素融合，附中文融合名 */
  readonly fusionName?: string | null;
  /** 可选动作导向短标（如第 5 流派伴弃大散牌「满5伴弃」「满5泼墨散牌」；未设置时沿用 handName） */
  readonly readyLabel?: string;
  /** 第 5 流派伴弃大散牌相对单甩 1 张最高分牌的得分倍差（保留 1 位小数） */
  readonly companionRatioVsSingle?: number;
  /** 经真实无副作用计分引擎结算后的构筑主力大牌单次施放预估总分（传入 previewCtx 时提供） */
  readonly estimatedScore?: number;
  /** 构筑主力大牌触发的额外连放次数（传入 previewCtx 时提供） */
  readonly extraCasts?: number;
  /** 构筑主力大牌计入额外连放后的等效总分（传入 previewCtx 时提供） */
  readonly estimatedEffectiveScore?: number;
  /** 若推荐成牌含主动计分蜡封（琉璃 / 朱砂 / 金蜡），附紧凑中文标签（如「含琉璃·朱砂」「含琉璃」） */
  readonly sealHighlightLabel?: string;
  /** 若当前已齐四条/同元素且手牌未满、牌库仍有 1 抽升级为五条/同元素顺子的活张，给出超集升级目标牌型 */
  readonly supersetUpgradeTarget?: 'five_of_a_kind' | 'straight_flush';
  /** 牌库余张（严格扣除当前手牌 ID）中可一步升级为五条/同元素顺子的活张数 */
  readonly supersetUpgradeOutCount?: number;
  /** 紧凑中文超集升级轻提示（如「库余 4 张可升【五条】」或「库余 2 张可升【同顺】」） */
  readonly supersetUpgradeHint?: string;
  /** 手牌中可直接点选组成该构筑主力大牌型的卡牌 ID 列表 */
  readonly recommendedCardIds: readonly string[];
}

export interface SupersetUpgradeHint {
  readonly supersetUpgradeTarget: 'five_of_a_kind' | 'straight_flush';
  readonly supersetUpgradeOutCount: number;
  readonly supersetUpgradeHint: string;
}

export interface BuildNearReadyCue {
  /** 构筑短标（如「霜门推同素」「雷门推顺子」「影门推三条系」「并蒂推两对/融合」） */
  readonly buildBadge: string;
  /** 听牌目标中文牌型名（如「同元素」「顺子」「三条」「葫芦」「两对·蒸汽爆」） */
  readonly targetHandName: string;
  /** 面向玩家的 1 句差 1 张听牌提示 */
  readonly missingSummary: string;
  /** 需要保护留下的核心听牌卡牌 ID（在手牌上标「留」） */
  readonly holdCardIds: readonly string[];
  /** 简短防乱按过牌建议 */
  readonly cycleHint: string;
  /** 当传入 deckCards 时，牌库余张（严格扣除当前手牌 ID）中可一步补齐该听牌的余张数 */
  readonly deckOutCount?: number;
  /** 确定性推荐的安全非核心过牌杂牌 ID（严格排除 holdCardIds，最多 3 张；有非琉璃杂牌时避开琉璃防碎） */
  readonly cycleCardIds: readonly string[];
  /** 听成目标牌型后的无副作用实算预期等效分（含额外连放，传入 previewCtx 时提供） */
  readonly expectedTargetScore?: number;
  /** 当前手牌直接乱按/立即出牌的基准等效分（含额外连放，传入 previewCtx 时提供） */
  readonly mashReferenceScore?: number;
  /** 听成预期等效分相对立即乱按基准分的倍差（expectedTargetScore / mashReferenceScore，保留 1 位小数） */
  readonly payoffRatioVsMash?: number;
}

export interface PreferredSectRule {
  readonly handTypes: ReadonlySet<HandType>;
  readonly prefersFusion: boolean;
  readonly boundElement: ElementType | null;
  readonly fusionTypes?: readonly FusionType[];
  /** true 表示仅常规 >=4 张 2+2 融合计入命中，排除双引 1+1 对子融合（对齐 scoring.ts 杂家门派专精） */
  readonly excludesPairFusion?: boolean;
}

export type PreferredHandPreference =
  | readonly PreferredSectRule[]
  | {
      readonly handTypes: ReadonlySet<HandType>;
      readonly prefersFusion: boolean;
      readonly boundElement?: ElementType | null;
      readonly fusionTypes?: readonly FusionType[];
    };

export interface HandFormationPreviewOptions {
  readonly walkerId?: WalkerId;
  readonly handType: HandType;
  readonly activeFormationNodes?: number;
  /** 单次主施法最终计分（引阵回响每手仅结算 1 次，不随 extraCasts 复乘） */
  readonly finalScore: number;
  /** 可选连放额外触发次数（用于计算折合总分 equivalentTotalScore 时保证引阵仅加一次，默认 0） */
  readonly extraCasts?: number;
  /** 可选引阵倍率加成（如「三才阵芯」+0.18，对齐 formation.ts / ScoringSandbox） */
  readonly bonusDetonateMult?: number;
  /** 可选三才引爆后保留桩数（如「八卦走马灯」留 1 桩，对齐 formation.ts / ScoringSandbox） */
  readonly keepNodesOnDetonate?: number;
}

export interface HandFormationPreview {
  readonly willDetonate: boolean;
  readonly activeNodes: number;
  /** 生效引阵倍率（来自 formation.ts：1/2/3 桩基线 0.28/0.45/0.72 + 灯芯加成，硬封顶 2.0） */
  readonly detonateMult: number;
  /** 基础引阵倍率（不含灯芯加成：1/2/3 桩为 0.28 / 0.45 / 0.72） */
  readonly baseDetonateMult: number;
  /** 灯芯引阵倍率加成（如「三才阵芯」+0.18；散牌或未触发为 0） */
  readonly bonusDetonateMult: number;
  /** 引爆后保留的墨阵桩数（仅 3 桩全阵且持有留桩修正如「八卦走马灯」时 > 0；散牌为 0） */
  readonly retainNodes: number;
  /** 引阵回响折算分（单次结算，绝不随 extraCasts 复乘；散牌为 0） */
  readonly echoScoreBonus: number;
  /** 含主施法（含连放）与单次引阵回响的折合总分 */
  readonly equivalentTotalScore: number;
  /** 预览条决策胶囊纯中文紧凑文案 */
  readonly badgeText: string;
  /** 悬停详述纯中文文案 */
  readonly tooltipText: string;
}

export interface HandPreviewModel {
  readonly evaluation: HandEvaluation;
  readonly scoringResult: ScoringResult;
  readonly handType: HandType;
  readonly handName: string;
  readonly handShortName: string;
  readonly level: number;
  readonly ownLevel?: number;
  readonly inheritedFrom?: HandType | null;
  readonly inheritedLevel?: number;
  /** 5 杂门派基石「墨海通玄」激活时的临时牌型等级加成（激活为 1，未激活时不设置） */
  readonly tempLevelBonus?: number;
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
  /** 当前选牌正向触发的最强已装备灯芯摘要（如「寒砚 +56筹」或「余烬 +8倍 等2枚」；无正向触发时为 null） */
  readonly triggeredWickSummary: string | null;
  /** 当玩家乱按弱散牌或未命中当前活跃构筑目标且手牌中已有更强真实牌型可凑时给出实时指路提示 */
  readonly betterHandHint: BetterHandHint | null;
  /** 存在活跃构筑画像且当前选中非乱按牌型未命中构筑目标、同时手牌中存在更高收益构筑大牌型 */
  readonly isBuildMismatch: boolean;
  /** 当前活跃构筑的目标牌型简述（如「顺子」「同元素」「三条系」「两对/融合」；无构筑倾向时为 null） */
  readonly buildTargetSummary: string | null;
  /** 若玩家选牌（散牌或非构筑对子/两对）恰好拆散了当前构筑差 1 张成型的听牌核心牌，给出被拆听牌目标名（如「同元素」「顺子」），否则为 null */
  readonly breaksNearReadyDraw?: string | null;
  /** 听牌过牌/防拆态下当前构筑差 1 张听牌仍需保护留下的核心卡牌 ID（便于过牌选杂牌时保留「留」标） */
  readonly nearReadyHoldCardIds?: readonly string[];
  /** 听牌防拆/过牌态下推荐一键改选的安全非核心杂牌 ID 列表 */
  readonly nearReadyCycleCardIds?: readonly string[];
  /** 听牌防拆/过牌态下牌库余张（已扣手牌）中可一步补齐该听牌的余张数 */
  readonly nearReadyDeckOutCount?: number;
  /** 听牌防拆态下听成目标牌型的无副作用实算预期等效分（含额外连放） */
  readonly nearReadyExpectedTargetScore?: number;
  /** 听牌防拆态下听成预期等效分相对立即乱按基准分的倍差（保留 1 位小数） */
  readonly nearReadyPayoffRatioVsMash?: number;
  /** 直接面向玩家的完整预估摘要，如「对子 · 筹码 32 × 倍率 4 ≈ 128」 */
  readonly previewHeadline: string;
  readonly extraCasts: number;
  /** 阵图师场上 ≥1 桩时的实时引阵回响 / 散牌保桩决策预估（其他 6 名行者或 0 桩恒为 null） */
  readonly formationPreview: HandFormationPreview | null;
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

export type WickSlotPreviewStatus = 'will_trigger' | 'condition_unmet' | 'passive_or_event';

export interface WickSlotPreviewState {
  readonly slotIndex: number;
  readonly wickId: string;
  readonly status: WickSlotPreviewStatus;
  readonly badgeText: string;
  readonly tone: ScoreStepTone | 'muted';
}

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
  'wick_ice_crack',
  'wick_step_lightning',
  'wick_sky_bridge',
  'wick_heaven_drum',
  'wick_ghost_needle',
  'wick_paper_mask',
  'wick_boss_shears',
  'wick_double_echo',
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

const BIG_BUILD_READY_HAND_TYPES = new Set<HandType>([
  'two_pair',
  'three_of_a_kind',
  'flush',
  'straight',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
]);

function isSignatureWickSynergyStep(
  step: ScoreStep,
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  evaluation?: HandEvaluation,
): boolean {
  if (step.sourceId === 'wick_ash_kiln') {
    return step.xMult !== undefined && step.xMult > 1;
  }
  if (!SIGNATURE_BUILD_WICK_IDS.has(step.sourceId)) {
    return false;
  }
  const def = wickCatalog[step.sourceId];
  const rules = def?.scoringRules;
  if (!rules || rules.length === 0 || !evaluation) {
    return true;
  }

  const signatureRules = rules.filter(
    (rule) =>
      rule.condition?.requiresFusion === true ||
      Boolean(rule.condition?.handTypes?.some((ht) => ht !== 'pair')),
  );
  const hasNonSignatureRules = rules.length > signatureRules.length;
  // 混合型招牌灯芯（如冰裂/暗针/纸面具/剪灯煞/天鼓芯/并蒂·雷火炉，既有保底/通用规则，又有牌型或融合专精规则）：
  // 仅当本次牌型/融合真实触发了其专精规则时才点亮「✦ 契合」，防止普通对子或单张散牌误亮专精标并屏蔽构筑纠偏。
  if (signatureRules.length > 0 && hasNonSignatureRules) {
    const matchedSigRules = signatureRules.filter((rule) => {
      const cond = rule.condition;
      if (
        cond?.handTypes &&
        cond.handTypes.length > 0 &&
        !cond.handTypes.includes(evaluation.handType)
      ) {
        return false;
      }
      if (cond?.requiresFusion === true) {
        if (evaluation.fusionType === null) {
          return false;
        }
        if (
          cond.fusionTypes &&
          cond.fusionTypes.length > 0 &&
          !cond.fusionTypes.includes(evaluation.fusionType)
        ) {
          return false;
        }
      }
      return true;
    });
    if (matchedSigRules.length === 0) {
      return false;
    }
    return matchedSigRules.some((rule) => {
      const expectsChips = rule.addChips !== undefined && rule.addChips !== 0;
      const expectsMult = rule.addMult !== undefined && rule.addMult !== 0;
      const expectsMul = rule.mulMult !== undefined && rule.mulMult !== 1;
      const expectsExtraCast = rule.extraCasts !== undefined && rule.extraCasts > 0;
      if (expectsChips || expectsMult || expectsMul) {
        const chipsOk = !expectsChips || step.chipsDelta === rule.addChips;
        const multOk = !expectsMult || step.multDelta === rule.addMult;
        const mulOk =
          !expectsMul ||
          (step.xMult !== undefined && Math.abs(step.xMult - rule.mulMult!) < 1e-6);
        return chipsOk && multOk && mulOk;
      }
      if (expectsExtraCast) {
        return (
          step.chipsDelta === undefined &&
          step.multDelta === undefined &&
          step.xMult === undefined
        );
      }
      return true;
    });
  }

  return true;
}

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
      if (isSignatureWickSynergyStep(step, wickCatalog, evaluation)) {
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

export interface DerivedBuildTargetDetails {
  readonly profile: BuildTargetProfile;
  readonly rules: readonly PreferredSectRule[];
  readonly hasActiveSectSpecialty: boolean;
}

const DEFAULT_LANTERN_GOLD = '#F2B35B';

function resolveSectTargetLabel(activeTier: SectTierBonus | null): string | null {
  const bonus = activeTier?.handTypeBonus;
  if (!bonus) return null;
  if (bonus.requiresFusion) return '两对/融合';
  if ((bonus.addChipsPerNonScoringCard ?? 0) > 0) return '伴弃/两对';
  if (bonus.handTypes.includes('flush') && !bonus.handTypes.includes('straight')) return '同元素';
  if (bonus.handTypes.includes('straight') && !bonus.handTypes.includes('flush')) return '顺子';
  if (bonus.handTypes.includes('three_of_a_kind')) return '三条系';
  return null;
}

export function deriveBuildTargetDetails(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): DerivedBuildTargetDetails | null {
  if (wicks.length === 0) {
    return null;
  }

  const targetHandTypes: HandType[] = [];
  const seenHandTypes = new Set<HandType>();
  const pushHandType = (ht: HandType): void => {
    if (!seenHandTypes.has(ht)) {
      seenHandTypes.add(ht);
      targetHandTypes.push(ht);
    }
  };

  const targetLabels: string[] = [];
  const pushTargetLabel = (label: string): void => {
    if (!targetLabels.includes(label)) {
      targetLabels.push(label);
    }
  };

  const sectBadges: string[] = [];
  const pushSectBadge = (badge: string): void => {
    if (!sectBadges.includes(badge)) {
      sectBadges.push(badge);
    }
  };

  const wickBadges: string[] = [];
  const pushWickBadge = (badge: string): void => {
    if (!wickBadges.includes(badge)) {
      wickBadges.push(badge);
    }
  };

  const rules: PreferredSectRule[] = [];
  let requiresFusion = false;
  let prefersCompanionDiscard = false;
  let accentColor: string | null = null;
  let hasActiveSectSpecialty = false;

  // 1. 优先汇总已激活的 2/3/5 门派专精
  const resonances = computeSectResonanceView(wicks, wickCatalog, sectCatalog);
  for (const item of resonances) {
    const bonus = item.activeTier?.handTypeBonus;
    if (!bonus) continue;
    hasActiveSectSpecialty = true;

    const ruleHandTypes = new Set<HandType>();
    // 烬门优先展示两对再列散牌，确保主力牌型次序清晰
    const orderedBonusHands =
      (bonus.addChipsPerNonScoringCard ?? 0) > 0
        ? [
            ...bonus.handTypes.filter((ht) => ht !== 'high_card'),
            ...bonus.handTypes.filter((ht) => ht === 'high_card'),
          ]
        : bonus.handTypes;
    for (const ht of orderedBonusHands) {
      pushHandType(ht);
      if (ht !== 'high_card') {
        ruleHandTypes.add(ht);
      }
    }

    const sectPrefersFusion = bonus.requiresFusion === true;
    if (sectPrefersFusion) {
      requiresFusion = true;
    }
    if ((bonus.addChipsPerNonScoringCard ?? 0) > 0) {
      prefersCompanionDiscard = true;
    }

    const boundElement = sectCatalog[item.sectId]?.boundElement ?? null;
    if (ruleHandTypes.size > 0 || sectPrefersFusion) {
      rules.push({
        handTypes: ruleHandTypes,
        prefersFusion: sectPrefersFusion,
        boundElement,
        ...(sectPrefersFusion ? { excludesPairFusion: true } : {}),
      });
    }

    const sectTarget = resolveSectTargetLabel(item.activeTier);
    if (sectTarget) {
      pushTargetLabel(sectTarget);
    }
    if (item.specialtyTag) {
      pushSectBadge(`${item.name}${item.specialtyTag}`);
    }
    if (accentColor === null) {
      accentColor = item.sectId === 'misc' ? DEFAULT_LANTERN_GOLD : item.color;
    }
  }

  // 2. 补充单件核心牌型 / 并蒂 / 伴弃灯芯（即使未满 2 门派共鸣也能在装第 1 枚时建立清晰构筑目标）
  for (let i = 0; i < wicks.length; i++) {
    const wick = wicks[i]!;
    const def = wickCatalog[wick.id];
    const primarySect: SectType = wick.sect ?? def?.sect ?? 'misc';
    const rawSecondary = wick.secondarySect ?? def?.secondarySect;
    const isDualSect = Boolean(
      rawSecondary &&
        rawSecondary !== primarySect &&
        primarySect !== 'misc' &&
        rawSecondary !== 'misc',
    );
    const wickColor =
      primarySect === 'misc'
        ? DEFAULT_LANTERN_GOLD
        : (sectCatalog[primarySect]?.color ?? DEFAULT_LANTERN_GOLD);

    const scoringRules = def?.scoringRules ?? [];
    const ruleMods = def?.ruleModifiers;

    // 2a. 并蒂灯芯 & 双引（融合方向）
    const fusionTypesFromRules: FusionType[] = [];
    let hasFusionRule = false;
    for (let r = 0; r < scoringRules.length; r++) {
      const cond = scoringRules[r]!.condition;
      if (cond?.requiresFusion) {
        hasFusionRule = true;
        if (cond.fusionTypes) {
          for (const ft of cond.fusionTypes) {
            if (!fusionTypesFromRules.includes(ft)) {
              fusionTypesFromRules.push(ft);
            }
          }
        }
      }
    }
    if (isDualSect || hasFusionRule || ruleMods?.allowPairFusion || wick.id === 'wick_twin_channel') {
      const onlyRegularFusionWick =
        !ruleMods?.allowPairFusion &&
        hasFusionRule &&
        scoringRules.every(
          (r) => !r.condition?.requiresFusion || r.condition.fusionOrigin === 'regular',
        );
      requiresFusion = true;
      pushHandType('two_pair');
      pushHandType('full_house');
      rules.push({
        handTypes: new Set<HandType>(),
        prefersFusion: true,
        boundElement: null,
        ...(fusionTypesFromRules.length > 0 ? { fusionTypes: fusionTypesFromRules } : {}),
        ...(onlyRegularFusionWick ? { excludesPairFusion: true } : {}),
      });
      pushTargetLabel('两对/融合');
      pushWickBadge('推两对/融合');
      if (accentColor === null) accentColor = wickColor;
    }

    // 2b. 同素方向（断桥雪 / 冰裂）
    const pushesFlush =
      wick.id === 'wick_snow_bridge' ||
      wick.id === 'wick_ice_crack' ||
      (ruleMods?.flushMinCards !== undefined && ruleMods.flushMinCards < 5) ||
      scoringRules.some(
        (rule) =>
          rule.condition?.handTypes?.includes('flush') &&
          !rule.condition.handTypes.includes('straight'),
      );
    if (pushesFlush) {
      pushHandType('flush');
      pushHandType('straight_flush');
      rules.push({
        handTypes: new Set<HandType>(['flush', 'straight_flush']),
        prefersFusion: false,
        boundElement: null,
      });
      pushTargetLabel('同元素');
      pushWickBadge('推同素');
      if (accentColor === null) accentColor = sectCatalog.frost?.color ?? wickColor;
    }

    // 2c. 顺子方向（步雷诀 / 跳电弧 / 天鼓芯）
    const pushesStraight =
      wick.id === 'wick_step_lightning' ||
      wick.id === 'wick_sky_bridge' ||
      wick.id === 'wick_heaven_drum' ||
      (ruleMods?.straightMinCards !== undefined && ruleMods.straightMinCards < 5) ||
      (ruleMods?.straightMaxGap !== undefined && ruleMods.straightMaxGap > 0) ||
      scoringRules.some(
        (rule) =>
          rule.condition?.handTypes?.includes('straight') &&
          !rule.condition.handTypes.includes('flush'),
      );
    if (pushesStraight) {
      pushHandType('straight');
      pushHandType('straight_flush');
      rules.push({
        handTypes: new Set<HandType>(['straight', 'straight_flush']),
        prefersFusion: false,
        boundElement: null,
      });
      pushTargetLabel('顺子');
      pushWickBadge('推顺子');
      if (accentColor === null) accentColor = sectCatalog.thunder?.color ?? wickColor;
    }

    // 2d. 三条系方向（暗针 / 纸面具 / 剪灯煞）
    const pushesTriples =
      wick.id === 'wick_ghost_needle' ||
      wick.id === 'wick_paper_mask' ||
      wick.id === 'wick_boss_shears' ||
      scoringRules.some((rule) => rule.condition?.handTypes?.includes('three_of_a_kind'));
    if (pushesTriples) {
      pushHandType('three_of_a_kind');
      pushHandType('full_house');
      pushHandType('four_of_a_kind');
      pushHandType('five_of_a_kind');
      rules.push({
        handTypes: new Set<HandType>([
          'three_of_a_kind',
          'full_house',
          'four_of_a_kind',
          'five_of_a_kind',
        ]),
        prefersFusion: false,
        boundElement: null,
      });
      pushTargetLabel('三条系');
      pushWickBadge('推三条系');
      if (accentColor === null) accentColor = sectCatalog.shadow?.color ?? wickColor;
    }

    // 2e. 两对/葫芦方向（双响）
    const pushesTwoPair =
      wick.id === 'wick_double_echo' ||
      scoringRules.some((rule) => rule.condition?.handTypes?.includes('two_pair'));
    if (pushesTwoPair) {
      pushHandType('two_pair');
      pushHandType('full_house');
      rules.push({
        handTypes: new Set<HandType>(['two_pair', 'full_house']),
        prefersFusion: false,
        boundElement: null,
      });
      pushTargetLabel('两对/葫芦');
      pushWickBadge('推两对/葫芦');
      if (accentColor === null) accentColor = wickColor;
    }

    // 2f. 伴弃换牌 / 大散牌专精方向（燃灰窑 / 泼墨全收；避免把带防单甩门控的常规烬芯误判为纯散牌构筑）
    const pushesCompanionDiscard =
      wick.id === 'wick_ash_kiln' ||
      wick.id === 'wick_all_in_ink' ||
      ruleMods?.allCardsScore === true ||
      scoringRules.some((rule) => rule.dynamic?.kind === 'per_non_scoring_card');
    if (pushesCompanionDiscard) {
      prefersCompanionDiscard = true;
      pushHandType('high_card');
      const isAllIn = wick.id === 'wick_all_in_ink' || ruleMods?.allCardsScore === true;
      pushTargetLabel(isAllIn ? '大散牌' : '伴弃换牌');
      pushWickBadge(isAllIn ? '推大散牌' : '推伴弃换牌');
      if (accentColor === null) accentColor = wickColor;
    }
  }

  if (targetHandTypes.length === 0 && !requiresFusion && !prefersCompanionDiscard) {
    // 3. 单芯早期门派倾向兜底（仅当 2/3/5 门派共鸣与显式牌型/并蒂/伴弃灯芯均未产出画像时启用）：
    // 统计已装备元素门派（排除杂家 misc），按主门派频次（同频取最左槽位）温和承接该门派 2 档招牌牌型。
    const elementSectCounts: Record<ElementType, number> = {
      ember: 0,
      frost: 0,
      thunder: 0,
      shadow: 0,
    };
    let dominantSect: ElementType | null = null;
    let dominantCount = 0;
    const cappedCount = Math.min(wicks.length, MAX_WICK_SLOTS);
    for (let i = 0; i < cappedCount; i++) {
      const wick = wicks[i]!;
      const def = wickCatalog[wick.id];
      const primarySect: SectType = wick.sect ?? def?.sect ?? 'misc';
      if (primarySect === 'misc') continue;
      elementSectCounts[primarySect] += 1;
      if (elementSectCounts[primarySect] > dominantCount) {
        dominantCount = elementSectCounts[primarySect];
        dominantSect = primarySect;
      }
    }

    if (dominantSect === null) {
      return null;
    }

    const sectEntry = sectCatalog[dominantSect];
    const firstTierBonus = sectEntry?.tiers[0]?.handTypeBonus;
    if (!sectEntry || !firstTierBonus) {
      return null;
    }

    // 过滤散牌，仅以正统成牌作为早期单芯温和构筑目标（避免把余烬/朱砂炉误标为散牌流）
    const gentleHandTypes = firstTierBonus.handTypes.filter((ht) => ht !== 'high_card');
    if (gentleHandTypes.length === 0) {
      return null;
    }

    const gentleLabelMap: Readonly<
      Record<ElementType, { readonly targetLabel: string; readonly summaryBadge: string }>
    > = {
      frost: { targetLabel: '同元素', summaryBadge: '霜门倾向·推同素' },
      thunder: { targetLabel: '顺子', summaryBadge: '雷门倾向·推顺子' },
      ember: { targetLabel: '两对', summaryBadge: '烬门倾向·推两对' },
      shadow: { targetLabel: '三条系', summaryBadge: '影门倾向·推三条' },
    };
    const gentleCopy = gentleLabelMap[dominantSect];

    return {
      profile: {
        targetLabel: gentleCopy.targetLabel,
        targetHandTypes: gentleHandTypes,
        requiresFusion: false,
        prefersCompanionDiscard: false,
        summaryBadge: gentleCopy.summaryBadge,
        accentColor: sectEntry.color ?? DEFAULT_LANTERN_GOLD,
      },
      rules: [
        {
          handTypes: new Set<HandType>(gentleHandTypes),
          prefersFusion: false,
          boundElement: sectEntry.boundElement ?? dominantSect,
        },
      ],
      hasActiveSectSpecialty: false,
    };
  }

  const targetLabel =
    targetLabels.length > 0 ? targetLabels.slice(0, 2).join('·') : '主力牌型';
  const hasFusionSectBadge = sectBadges.some((b) => b.includes('融合'));
  const summaryBadge =
    requiresFusion && hasFusionSectBadge && sectBadges.length >= 2
      ? '并蒂推两对/融合'
      : sectBadges.length > 0
        ? sectBadges.slice(0, 2).join('·')
        : wickBadges.length > 0
          ? wickBadges.slice(0, 2).join('·')
          : `推${targetLabel}`;

  return {
    profile: {
      targetLabel,
      targetHandTypes,
      requiresFusion,
      prefersCompanionDiscard,
      summaryBadge,
      accentColor: accentColor ?? DEFAULT_LANTERN_GOLD,
    },
    rules,
    hasActiveSectSpecialty,
  };
}

/**
 * 统一构筑画像推导（纯函数）：
 * 综合已激活 2/3/5 门派专精与单件核心牌型/并蒂/伴弃灯芯，输出当前构筑推荐主打牌型与视觉短标；
 * 若当前既无已激活门派专精又无核心牌型/并蒂灯芯，返回 `null`。
 */
export function deriveBuildTargetProfile(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): BuildTargetProfile | null {
  return deriveBuildTargetDetails(wicks, wickCatalog, sectCatalog)?.profile ?? null;
}

export function matchesBoundElement(
  ev: HandEvaluation,
  boundElement: ElementType | null,
): boolean {
  if (boundElement === null) return true;
  return (
    ev.elementCounts[boundElement] > 0 ||
    ev.primaryElement === boundElement ||
    (ev.spell.mode === 'fusion' && ev.spell.elements.includes(boundElement))
  );
}

function matchesSinglePreferredRule(ev: HandEvaluation, rule: PreferredSectRule): boolean {
  if (!matchesBoundElement(ev, rule.boundElement)) return false;
  const regularFusionEligible =
    !rule.excludesPairFusion ||
    (ev.spell.mode === 'fusion' &&
      ev.spell.isPairFusion !== true &&
      ev.scoringCards.length >= 4);
  if (rule.fusionTypes && rule.fusionTypes.length > 0) {
    return (
      ev.fusionType !== null &&
      rule.fusionTypes.includes(ev.fusionType) &&
      regularFusionEligible
    );
  }
  const fusionMatched = rule.prefersFusion && ev.fusionType !== null && regularFusionEligible;
  return rule.handTypes.has(ev.handType) || fusionMatched;
}

export function matchesAnyPreferredRule(
  ev: HandEvaluation,
  rules: readonly PreferredSectRule[],
): boolean {
  for (let i = 0; i < rules.length; i++) {
    if (matchesSinglePreferredRule(ev, rules[i]!)) {
      return true;
    }
  }
  return false;
}

function getPreferredRulePriorityBonus(
  ev: HandEvaluation,
  rules: readonly PreferredSectRule[],
): number {
  let bonus = 0;
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]!;
    if (!matchesSinglePreferredRule(ev, rule)) continue;
    // 命中门派绑定元素或专属并蒂融合技时略高于无绑定泛用规则，确保同威能下优先推荐吃满门派/并蒂的牌组
    const ruleBonus =
      rule.boundElement !== null || (rule.fusionTypes && rule.fusionTypes.length > 0)
        ? 0.36
        : 0.35;
    if (ruleBonus > bonus) {
      bonus = ruleBonus;
    }
  }
  return bonus;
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

const CANDIDATE_SEAL_PRIORITY: Readonly<Record<Card['seal'], number>> = {
  glaze: 4,
  cinnabar: 3,
  gold_wax: 2,
  ink_seal: 1,
  none: 0,
};

const SCORING_SEAL_PRIORITY: Readonly<Record<Card['seal'], number>> = {
  glaze: 3,
  cinnabar: 2,
  gold_wax: 1,
  ink_seal: 0,
  none: 0,
};

const SCORING_ACTIVE_SEAL_ORDER: readonly ('glaze' | 'cinnabar' | 'gold_wax')[] = [
  'glaze',
  'cinnabar',
  'gold_wax',
];

function buildSealHighlightLabel(scoringCards: readonly Card[]): string | undefined {
  const present: string[] = [];
  for (let i = 0; i < SCORING_ACTIVE_SEAL_ORDER.length; i++) {
    const seal = SCORING_ACTIVE_SEAL_ORDER[i]!;
    if (scoringCards.some((c) => c.seal === seal)) {
      present.push(WAX_SEALS[seal].name);
    }
  }
  return present.length > 0 ? `含${present.join('·')}` : undefined;
}

function compareCardsSealFirst(
  a: Card,
  b: Card,
  indexById: ReadonlyMap<string, number>,
): number {
  const sealDiff = CANDIDATE_SEAL_PRIORITY[b.seal] - CANDIDATE_SEAL_PRIORITY[a.seal];
  if (sealDiff !== 0) return sealDiff;
  if (b.rank !== a.rank) return b.rank - a.rank;
  return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
}

function compareCardsScoringSealFirst(
  a: Card,
  b: Card,
  indexById: ReadonlyMap<string, number>,
): number {
  const sealDiff = SCORING_SEAL_PRIORITY[b.seal] - SCORING_SEAL_PRIORITY[a.seal];
  if (sealDiff !== 0) return sealDiff;
  if (b.rank !== a.rank) return b.rank - a.rank;
  return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
}

function compareCardsRankFirst(
  a: Card,
  b: Card,
  indexById: ReadonlyMap<string, number>,
): number {
  if (b.rank !== a.rank) return b.rank - a.rank;
  const sealDiff = SCORING_SEAL_PRIORITY[b.seal] - SCORING_SEAL_PRIORITY[a.seal];
  if (sealDiff !== 0) return sealDiff;
  return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
}

function resolvePreviewEffectiveMaxHandSize(
  handLength: number,
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  ctx: HandPreviewContext,
): number {
  if (ctx.effectiveMaxHandSize !== undefined && Number.isFinite(ctx.effectiveMaxHandSize)) {
    return Math.min(12, Math.max(1, Math.floor(ctx.effectiveMaxHandSize)));
  }
  const passiveMods = collectPassiveRuleModifiers(wicks, wickCatalog);
  return Math.min(
    12,
    Math.max(
      1,
      ctx.maxHandSize !== undefined && Number.isFinite(ctx.maxHandSize)
        ? Math.floor(ctx.maxHandSize) + passiveMods.maxHandSizeDelta
        : Math.max(DEFAULT_HAND_LIMIT + passiveMods.maxHandSizeDelta, handLength),
    ),
  );
}

function createPreviewScoreEvaluator(
  hand: readonly Card[],
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
  ctx: HandPreviewContext,
): {
  readonly effectiveMaxHand: number;
  readonly scoreWithHeld: (
    targetEval: HandEvaluation,
    targetHeldCards: readonly Card[],
    targetSpellCoefficient: number,
  ) => ScoringResult;
  readonly scoreCandidate: (targetEval: HandEvaluation) => ScoringResult;
} {
  const effectiveMaxHand = resolvePreviewEffectiveMaxHandSize(hand.length, wicks, wickCatalog, ctx);
  const nightNumber = ctx.nightNumber ?? 1;
  const isBossNight =
    ctx.isBossNight ?? (nightNumber === 7 || nightNumber === 14 || nightNumber === 20);

  const scoreWithHeld = (
    targetEval: HandEvaluation,
    targetHeldCards: readonly Card[],
    targetSpellCoefficient: number,
  ): ScoringResult =>
    scoreHand(targetEval, {
      handLevels: ctx.manualLevels,
      handStatsTable: HAND_BASE_STATS,
      allHandBaseMultBonus: ctx.allHandBaseMultBonus,
      wicks,
      wickCatalog,
      sectCatalog,
      maxHandSize: effectiveMaxHand,
      heldCards: targetHeldCards,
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
      activeFormationNodes: ctx.activeFormationNodes,
      enemiesInsideFormation: ctx.enemiesInsideFormation,
      deckCards: ctx.deckCards,
      spellCoefficient: targetSpellCoefficient,
      rng: createPreviewRng(),
    });

  const scoreCandidate = (targetEval: HandEvaluation): ScoringResult => {
    const playedIds = new Set(targetEval.playedCards.map((c) => c.id));
    const heldCards = hand.filter((c) => !playedIds.has(c.id));
    const spellCoefficient =
      targetEval.fusionType !== null
        ? FUSION_META[targetEval.fusionType].spellMultiplier
        : ELEMENT_META[targetEval.primaryElement].spellMultiplier;
    return scoreWithHeld(targetEval, heldCards, spellCoefficient);
  };

  return { effectiveMaxHand, scoreWithHeld, scoreCandidate };
}

function buildPairRepsForRank(
  cards: readonly Card[],
  activeBoundElements: readonly ElementType[],
  indexById: ReadonlyMap<string, number>,
): Card[][] {
  const reps: Card[][] = [];
  if (cards.length < 2) return reps;

  const sealSorted = [...cards].sort((a, b) => compareCardsSealFirst(a, b, indexById));
  const scoringSealSorted = [...cards].sort((a, b) =>
    compareCardsScoringSealFirst(a, b, indexById),
  );

  const byEl = new Map<ElementType, Card[]>();
  for (const c of scoringSealSorted) {
    const arr = byEl.get(c.element) ?? [];
    arr.push(c);
    byEl.set(c.element, arr);
  }

  const seen = new Set<string>();
  const addRep = (pair: Card[]): void => {
    const aIdx = indexById.get(pair[0]!.id) ?? 0;
    const bIdx = indexById.get(pair[1]!.id) ?? 0;
    const ordered = aIdx <= bIdx ? [pair[0]!, pair[1]!] : [pair[1]!, pair[0]!];
    const sig = `${ordered[0]!.id}|${ordered[1]!.id}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      reps.push(ordered);
    }
  };

  addRep([cards[0]!, cards[1]!]);
  addRep([sealSorted[0]!, sealSorted[1]!]);
  addRep([scoringSealSorted[0]!, scoringSealSorted[1]!]);

  // 同元素对子代表（支撑 2+2 纯色组合融合，如 [烬,烬]+[霜,霜]，优先选蜡封牌）
  for (const arr of byEl.values()) {
    if (arr.length >= 2) {
      addRep([arr[0]!, arr[1]!]);
    }
  }

  // 跨元素对子代表（覆盖双引 1+1 融合、混色 2+2 融合与绑定元素偏好，优先选蜡封牌）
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
      const other = scoringSealSorted.find((c) => c.id !== hit.id);
      if (other) addRep([hit, other]);
    }
  }

  return reps;
}

function buildGroupRepsOfSize(
  cards: readonly Card[],
  size: number,
  activeBoundElements: readonly ElementType[],
  indexById: ReadonlyMap<string, number>,
): Card[][] {
  const reps: Card[][] = [];
  if (cards.length < size) return reps;

  const seen = new Set<string>();
  const addRep = (pick: Card[]): void => {
    if (pick.length !== size) return;
    const ordered = [...pick].sort(
      (a, b) => (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0),
    );
    const sig = ordered.map((c) => c.id).join('|');
    if (!seen.has(sig)) {
      seen.add(sig);
      reps.push(ordered);
    }
  };

  addRep(cards.slice(0, size));

  if (cards.length > size) {
    const sealSorted = [...cards].sort((a, b) => compareCardsSealFirst(a, b, indexById));
    const scoringSealSorted = [...cards].sort((a, b) =>
      compareCardsScoringSealFirst(a, b, indexById),
    );
    addRep(sealSorted.slice(0, size));
    addRep(scoringSealSorted.slice(0, size));

    // 优先纳入每个活跃绑定元素（含蜡封优先）
    for (const be of activeBoundElements) {
      const matching = scoringSealSorted.filter((c) => c.element === be);
      if (matching.length > 0) {
        const rest = scoringSealSorted.filter((c) => c.element !== be);
        addRep([...matching, ...rest].slice(0, size));
      }
    }

    // 三条/四条/五条按元素分组（每桶按蜡封优先），确保无绑定元素（如 2杂）时也覆盖双元素融合与多元素配比
    const byEl = new Map<ElementType, Card[]>();
    for (const c of scoringSealSorted) {
      const arr = byEl.get(c.element) ?? [];
      arr.push(c);
      byEl.set(c.element, arr);
    }

    if (size === 3) {
      for (const [, elCards] of byEl.entries()) {
        const rest = scoringSealSorted.filter((c) => c.element !== elCards[0]!.element);
        addRep([...elCards, ...rest].slice(0, 3));
      }
      for (const [e1, e2] of ELEMENT_PAIRS) {
        const a1 = byEl.get(e1) ?? [];
        const a2 = byEl.get(e2) ?? [];
        if (a1.length >= 1 && a2.length >= 1) {
          const rest = scoringSealSorted.filter((c) => c.element !== e1 && c.element !== e2);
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

    // 若能凑出 2+2 / 3+2 / 2+3 / 2+2+1 融合元素配比（四条/五条），构造双元素融合候选
    if (size >= 4) {
      for (const [e1, e2] of ELEMENT_PAIRS) {
        const a1 = byEl.get(e1) ?? [];
        const a2 = byEl.get(e2) ?? [];
        if (a1.length >= 2 && a2.length >= 2) {
          if (a1.length + a2.length >= size) {
            const take1 = Math.min(a1.length, size - 2);
            const take2 = size - take1;
            if (take1 >= 2 && take2 >= 2) {
              addRep([...a1.slice(0, take1), ...a2.slice(0, take2)]);
            }
            if (size === 5 && a2.length >= 3) {
              addRep([...a1.slice(0, 2), ...a2.slice(0, 3)]);
            }
          }
          // 五条补充 2+2+1 融合（两元素各 2 张 + 第 3 元素 1 张补第 5 张，含高蜡封/不同第 3 元素代表）
          if (size === 5) {
            const rest = scoringSealSorted.filter((c) => c.element !== e1 && c.element !== e2);
            if (rest.length > 0) {
              const seenThirdEl = new Set<ElementType>();
              for (const rc of rest) {
                if (!seenThirdEl.has(rc.element)) {
                  seenThirdEl.add(rc.element);
                  addRep([...a1.slice(0, 2), ...a2.slice(0, 2), rc]);
                }
              }
            }
          }
        }
      }
    }
  }

  return reps;
}

/**
 * 覆盖 10–12+ 张扩手牌（9 张及以内走精确 DFS）的 O(N) 结构化候选生成器：
 * 按点数/元素/顺子链枚举五条、同素顺子、四条、葫芦、同素、顺子（含跳顺）、三条、两对、对子及融合变体，
 * 并补充蜡封优先（琉璃 > 朱砂 > 金蜡 > 墨封 > 素纸）变体与高阶牌型降档保留子集（去重、轻量不爆炸）。
 */
function scanStructuredHandCandidates(
  hand: readonly Card[],
  evalOptions: ReturnType<typeof collectHandEvalOptions>,
  activeBoundElements: readonly ElementType[],
  consider: (candidate: readonly Card[]) => void,
  sortMode: HandSortMode = 'draw_order',
): void {
  const flushMin = Math.min(MAX_CAST_CARDS, Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5)));
  const straightMin = Math.min(
    MAX_CAST_CARDS,
    Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5)),
  );
  const straightMaxGap = Math.max(0, Math.floor(evalOptions.straightMaxGap ?? 0));

  const indexById = new Map<string, number>();
  const byRank = new Map<number, Card[]>();
  const byElement: Record<ElementType, Card[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };

  for (let i = 0; i < hand.length; i++) {
    const card = hand[i]!;
    indexById.set(card.id, i);
    const rankList = byRank.get(card.rank) ?? [];
    rankList.push(card);
    byRank.set(card.rank, rankList);
    byElement[card.element].push(card);
  }

  // 统一按当前视觉排序模式规范化并去重（与 HandUI.getSelectedHandIndices() 共享 compareCardsForSortMode），
  // 确保朱砂(+4倍)/琉璃(×1.5) 左→右结算顺序与玩家真实施放 100% 比特一致
  const seenCandidates = new Set<string>();
  const emitCandidate = (raw: readonly Card[]): void => {
    if (raw.length < 2 || raw.length > MAX_CAST_CARDS) return;
    const ordered = [...raw].sort((a, b) =>
      compareCardsForSortMode(a, indexById.get(a.id) ?? 0, b, indexById.get(b.id) ?? 0, sortMode),
    );
    const sig = ordered.map((c) => c.id).join('|');
    if (seenCandidates.has(sig)) return;
    seenCandidates.add(sig);
    consider(ordered);
  };

  // 1. 按点数分组：五条 / 四条 / 三条 / 对子 / 两对 / 葫芦（天然涵盖 5→4→3→2 降档与蜡封优先变体）
  const pairRanks: number[] = [];
  const tripleRanks: number[] = [];
  const pairRepsByRank = new Map<number, Card[][]>();
  const tripleRepsByRank = new Map<number, Card[][]>();
  const byRankSeal = new Map<number, Card[]>();
  const byRankScoringSeal = new Map<number, Card[]>();

  for (const [rank, cards] of byRank.entries()) {
    byRankSeal.set(
      rank,
      [...cards].sort((a, b) => compareCardsSealFirst(a, b, indexById)),
    );
    byRankScoringSeal.set(
      rank,
      [...cards].sort((a, b) => compareCardsScoringSealFirst(a, b, indexById)),
    );
    if (cards.length >= 5) {
      for (const rep of buildGroupRepsOfSize(cards, 5, activeBoundElements, indexById)) {
        emitCandidate(rep);
      }
    }
    if (cards.length >= 4) {
      for (const rep of buildGroupRepsOfSize(cards, 4, activeBoundElements, indexById)) {
        emitCandidate(rep);
      }
    }
    if (cards.length >= 3) {
      tripleRanks.push(rank);
      const tReps = buildGroupRepsOfSize(cards, 3, activeBoundElements, indexById);
      tripleRepsByRank.set(rank, tReps);
      for (const rep of tReps) {
        emitCandidate(rep);
      }
    }
    if (cards.length >= 2) {
      pairRanks.push(rank);
      const pReps = buildPairRepsForRank(cards, activeBoundElements, indexById);
      pairRepsByRank.set(rank, pReps);
      for (const rep of pReps) {
        emitCandidate(rep);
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
          emitCandidate([...t, ...p]);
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
          emitCandidate([...p1, ...p2]);
        }
      }
    }
  }

  // 2. 按元素分组：同元素（高点优先 + 蜡封优先 + 同顺降档普通同素） & 同元素顺子
  for (const el of ALL_ELEMENTS) {
    const elCards = byElement[el];
    if (elCards.length < flushMin) continue;

    const plainRankSorted = [...elCards].sort((a, b) => b.rank - a.rank);
    const rankSealSorted = [...elCards].sort((a, b) => compareCardsRankFirst(a, b, indexById));
    const sealSorted = [...elCards].sort((a, b) => compareCardsSealFirst(a, b, indexById));
    const scoringSealSorted = [...elCards].sort((a, b) =>
      compareCardsScoringSealFirst(a, b, indexById),
    );

    const flushSizes: number[] = [flushMin];
    const maxFlushSize = Math.min(MAX_CAST_CARDS, elCards.length);
    if (maxFlushSize > flushMin) {
      flushSizes.push(maxFlushSize);
    }

    const emitFlushWithDowngrade = (orderedPool: readonly Card[], targetLen: number): void => {
      const pick = orderedPool.slice(0, targetLen);
      emitCandidate(pick);
      if (elCards.length <= targetLen) return;

      // 高阶牌型降档保留子集：若所选落入同元素顺子 / 四条 / 五条 / 葫芦等非纯 flush 牌型，
      // 通过逐位替换与点数限频切片（禁四条、禁 3+2 葫芦）产出纯同素候选，防止高诀谱同素或霜门规则漏判
      const pickEval = evaluateHand(pick, evalOptions);
      if (pickEval.handType === 'flush') return;

      const pickIds = new Set(pick.map((c) => c.id));
      const extras: Card[] = [];
      const addExtra = (c: Card | undefined): void => {
        if (!c || pickIds.has(c.id)) return;
        if (!extras.some((x) => x.id === c.id)) extras.push(c);
      };
      addExtra(scoringSealSorted.find((c) => !pickIds.has(c.id)));
      addExtra(rankSealSorted.find((c) => !pickIds.has(c.id)));
      if (extras.length < 2) {
        for (const c of scoringSealSorted) {
          addExtra(c);
          if (extras.length >= 2) break;
        }
      }
      let emittedPureFlush = false;
      for (const extra of extras) {
        for (let pos = targetLen - 1; pos >= 0; pos--) {
          const swapped = pick.slice();
          swapped[pos] = extra;
          if (
            pickEval.handType === 'straight_flush' &&
            !emittedPureFlush &&
            evaluateHand(swapped, evalOptions).handType === 'flush'
          ) {
            emittedPureFlush = true;
          }
          emitCandidate(swapped);
        }
      }

      // [RT13-P2-3] 跳电弧（straightMaxGap = 1）下前 2 张 extras 可能仍维持跳顺导致同顺降档失败；
      // 从最小点数端与低点数端继续扫描剩余未入 pick 的同元素牌，找到首个纯同素替换即发射并停止
      if (pickEval.handType === 'straight_flush' && !emittedPureFlush) {
        const triedIds = new Set<string>(pickIds);
        for (const extra of extras) {
          triedIds.add(extra.id);
        }
        const remainingExtras = elCards
          .filter((c) => !triedIds.has(c.id))
          .sort((a, b) => {
            if (a.rank !== b.rank) return a.rank - b.rank;
            return compareCardsScoringSealFirst(a, b, indexById);
          });
        outer: for (const extra of remainingExtras) {
          for (let pos = targetLen - 1; pos >= 0; pos--) {
            const swapped = pick.slice();
            swapped[pos] = extra;
            if (evaluateHand(swapped, evalOptions).handType === 'flush') {
              emitCandidate(swapped);
              emittedPureFlush = true;
              break outer;
            }
          }
        }
      }

      // 若原选落入重牌类高阶（四条 / 五条 / 葫芦），直接按点数限频从 orderedPool 构造纯同素切片
      if (
        pickEval.handType === 'four_of_a_kind' ||
        pickEval.handType === 'five_of_a_kind' ||
        pickEval.handType === 'full_house'
      ) {
        // 策略 A：允许最多 1 组三条 + 其余点数各至多 1 张（3+1+1，彻底避开四条与 3+2 葫芦）
        const sliceTripleSingle: Card[] = [];
        const cntA = new Map<number, number>();
        let tripleRankA: number | null = null;
        for (const c of orderedPool) {
          if (sliceTripleSingle.length >= targetLen) break;
          const cur = cntA.get(c.rank) ?? 0;
          if (cur >= 3) continue;
          if (cur === 2) {
            if (tripleRankA !== null) continue;
            // 若已有另一对，则不能再成三条以免落入葫芦
            let hasOtherPair = false;
            for (const [rk, rkCnt] of cntA.entries()) {
              if (rk !== c.rank && rkCnt >= 2) {
                hasOtherPair = true;
                break;
              }
            }
            if (hasOtherPair) continue;
            tripleRankA = c.rank;
          } else if (cur === 1 && tripleRankA !== null && c.rank !== tripleRankA) {
            // 已有三条时其余点数至多取 1 张，防止凑出 3+2 葫芦
            continue;
          }
          sliceTripleSingle.push(c);
          cntA.set(c.rank, cur + 1);
        }
        if (sliceTripleSingle.length === targetLen) {
          emitCandidate(sliceTripleSingle);
        }

        // 策略 B：任意点数至多 2 张（2+2+1 / 2+1+1+1，必不落入四条/五条/葫芦）
        const sliceMaxTwo: Card[] = [];
        const cntB = new Map<number, number>();
        for (const c of orderedPool) {
          if (sliceMaxTwo.length >= targetLen) break;
          const cur = cntB.get(c.rank) ?? 0;
          if (cur >= 2) continue;
          sliceMaxTwo.push(c);
          cntB.set(c.rank, cur + 1);
        }
        if (sliceMaxTwo.length === targetLen) {
          emitCandidate(sliceMaxTwo);
        }
      }
    };

    for (const fSize of flushSizes) {
      emitFlushWithDowngrade(plainRankSorted, fSize);
      emitFlushWithDowngrade(rankSealSorted, fSize);
      emitFlushWithDowngrade(sealSorted, fSize);
      emitFlushWithDowngrade(scoringSealSorted, fSize);
    }

    // 同元素顺子候选（同点数多张时覆盖原序 + 蜡封优先变体）
    const elByRankFirst = new Map<number, Card>();
    const elByRankSeal = new Map<number, Card>();
    const elByRankScoringSeal = new Map<number, Card>();
    for (const c of elCards) {
      if (!elByRankFirst.has(c.rank)) elByRankFirst.set(c.rank, c);
    }
    for (const c of sealSorted) {
      if (!elByRankSeal.has(c.rank)) elByRankSeal.set(c.rank, c);
    }
    for (const c of scoringSealSorted) {
      if (!elByRankScoringSeal.has(c.rank)) elByRankScoringSeal.set(c.rank, c);
    }
    const elUniqueRanks = [...elByRankFirst.keys()].sort((a, b) => a - b);
    const minSfSize = Math.max(flushMin, straightMin);
    const sfLengths =
      minSfSize < MAX_CAST_CARDS && elUniqueRanks.length >= MAX_CAST_CARDS
        ? [minSfSize, MAX_CAST_CARDS]
        : [minSfSize];
    for (const sfLen of sfLengths) {
      const sfChains = findRankChains(elUniqueRanks, sfLen, straightMaxGap);
      for (const chain of sfChains) {
        emitCandidate(chain.map((r) => elByRankFirst.get(r)!));
        emitCandidate(chain.map((r) => elByRankSeal.get(r)!));
        emitCandidate(chain.map((r) => elByRankScoringSeal.get(r)!));
      }
    }
  }

  // 3. 按去重点数滑窗：顺子 / 跳顺（含蜡封优先、绑定元素、融合变体及同顺降档普通顺子）
  const uniqueRanks = [...byRank.keys()].sort((a, b) => a - b);
  const straightLengths =
    straightMin < MAX_CAST_CARDS && uniqueRanks.length >= MAX_CAST_CARDS
      ? [straightMin, MAX_CAST_CARDS]
      : [straightMin];

  const emitStraightWithDowngrade = (chain: readonly number[], pick: readonly Card[]): void => {
    emitCandidate(pick);
    if (evaluateHand(pick, evalOptions).handType !== 'straight_flush') return;
    const baseEl = pick[0]!.element;
    for (let idx = 0; idx < chain.length; idx++) {
      const alt = byRankScoringSeal.get(chain[idx]!)!.find((c) => c.element !== baseEl);
      if (alt) {
        const swapped = pick.slice();
        swapped[idx] = alt;
        emitCandidate(swapped);
        break;
      }
    }
  };

  for (const chainLen of straightLengths) {
    const chains = findRankChains(uniqueRanks, chainLen, straightMaxGap);
    for (const chain of chains) {
      // 默认代表 + 蜡封优先代表
      emitStraightWithDowngrade(
        chain,
        chain.map((r) => byRank.get(r)![0]!),
      );
      emitStraightWithDowngrade(
        chain,
        chain.map((r) => byRankSeal.get(r)![0]!),
      );
      emitStraightWithDowngrade(
        chain,
        chain.map((r) => byRankScoringSeal.get(r)![0]!),
      );

      // 绑定元素变体（确保 2 雷激活时顺子优先选中含雷牌，且优先挑带蜡封牌）
      for (const be of activeBoundElements) {
        let hit = false;
        const pick = chain.map((r) => {
          const cardsAtRank = byRankScoringSeal.get(r)!;
          const match = cardsAtRank.find((c) => c.element === be);
          if (match) {
            hit = true;
            return match;
          }
          return cardsAtRank[0]!;
        });
        if (hit) emitStraightWithDowngrade(chain, pick);
      }

      // 融合顺子变体（两阶段分配：先锁定单元素点数，再把双元素点数补给较少方，杜绝顺序贪心漏融合，且优先带蜡封牌）
      if (chainLen >= 4) {
        for (const [e1, e2] of ELEMENT_PAIRS) {
          let c1 = 0;
          let c2 = 0;
          const pick: Card[] = new Array<Card>(chain.length);
          const dualSlots: { idx: number; m1: Card; m2: Card }[] = [];
          for (let idx = 0; idx < chain.length; idx++) {
            const cardsAtRank = byRankScoringSeal.get(chain[idx]!)!;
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
            emitCandidate(pick);
          }
        }
      }
    }
  }

  // 4. [RT5-P1-2] 泼墨全收（allCardsScore）9–12 张扩手牌：枚举无对子 2+2 双元素融合候选（含高点与蜡封优先）
  if (evalOptions.allCardsScore === true) {
    const emitAllInFusion = (
      a1: readonly Card[],
      a2: readonly Card[],
      cmp: (a: Card, b: Card) => number,
    ): void => {
      const top1 = [...a1].sort(cmp);
      const top2 = [...a2].sort(cmp);
      const core4 = [top1[0]!, top1[1]!, top2[0]!, top2[1]!];
      emitCandidate(core4);
      const coreIds = new Set(core4.map((c) => c.id));
      let bestFifth: Card | null = null;
      for (let i = 0; i < hand.length; i++) {
        const cand = hand[i]!;
        if (coreIds.has(cand.id)) continue;
        if (bestFifth === null || cmp(cand, bestFifth) < 0) {
          bestFifth = cand;
        }
      }
      if (bestFifth !== null) {
        emitCandidate([...core4, bestFifth]);
      }
    };

    for (const [e1, e2] of ELEMENT_PAIRS) {
      const a1 = byElement[e1];
      const a2 = byElement[e2];
      if (a1.length < 2 || a2.length < 2) continue;
      emitAllInFusion(a1, a2, (a, b) => b.rank - a.rank);
      emitAllInFusion(a1, a2, (a, b) => compareCardsScoringSealFirst(a, b, indexById));
    }
  }
}

interface BestHandCandidate {
  readonly hint: BetterHandHint;
  readonly evaluation: HandEvaluation;
  readonly scoringResult?: ScoringResult;
}

interface FindBestHandCandidateOptions {
  /** 为 true 时仅接受命中 `preferred` 构筑目标规则的候选（用于构筑失配与空选已齐检测） */
  readonly onlyMatchingRules?: boolean;
  /** 为 true 时仅接受构筑主力大牌型（两对+/三条+/同素/顺子/葫芦/四条/同顺/五条，或融合构筑下真实融合牌型，绝不把普通散对子当大牌） */
  readonly requireBigHand?: boolean;
  /** 是否允许融合对子（如携带双引 1+1 触发真实融合）通过主力大牌筛选 */
  readonly allowFusionPair?: boolean;
  /** 允许在 `currentHandPowerMult >= 1` 时仍扫描更优候选（用于已选合法大牌时的蜡封/高诀谱实分优化） */
  readonly allowWhenPowerAtLeastOne?: boolean;
  /** 仅在提供 `scoreCandidate` 且 `onlyMatchingRules` 为 false 时生效：优先推荐命中当前构筑目标规则的候选，保证乱按提示与空选构筑提示一致 */
  readonly preferMatchingRules?: boolean;
  /** 真实无副作用计分回调：提供时按真实等效总伤（spellDamage * (1 + extraCasts)）择优；未提供时保持原有静态威能择优 100% 兼容 */
  readonly scoreCandidate?: (evaluation: HandEvaluation) => ScoringResult;
  /** 可选行者亲和元素：仅在实算分伤与规则加权完全平局时，优先选择计分牌中该元素张数更多的组合 */
  readonly affinityElement?: ElementType | null;
  /** 手牌视觉排序模式（默认 `'draw_order'`），严格复用 `compareCardsForSortMode` 排列候选牌顺序 */
  readonly sortMode?: HandSortMode;
}

function isBuildReadyBigHand(ev: HandEvaluation, allowFusionPair: boolean): boolean {
  if (BIG_BUILD_READY_HAND_TYPES.has(ev.handType)) {
    return true;
  }
  if (ev.handType === 'high_card' && ev.fusionType !== null) {
    return true;
  }
  return allowFusionPair && ev.handType === 'pair' && ev.fusionType !== null;
}

function sumScoringRanks(ev: HandEvaluation): number {
  let sum = 0;
  for (let i = 0; i < ev.scoringCards.length; i++) {
    sum += ev.scoringCards[i]!.rank;
  }
  return sum;
}

function hasSameCardIdSet(a: readonly Card[], b: readonly Card[]): boolean {
  if (a.length !== b.length) return false;
  const aIds = new Set<string>();
  for (let i = 0; i < a.length; i++) {
    aIds.add(a[i]!.id);
  }
  if (aIds.size !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (!aIds.has(b[i]!.id)) return false;
  }
  return true;
}

function findBestHandCandidate(
  hand: readonly Card[],
  evalOptions: ReturnType<typeof collectHandEvalOptions>,
  currentHandPowerMult: number,
  preferred?: PreferredHandPreference,
  ratioDenominator?: number,
  options: FindBestHandCandidateOptions = {},
): BestHandCandidate | null {
  const onlyMatchingRules = options.onlyMatchingRules === true;
  const requireBigHand = options.requireBigHand === true;
  const allowFusionPair = options.allowFusionPair === true;
  const allowWhenPowerAtLeastOne = options.allowWhenPowerAtLeastOne === true;
  const preferMatchingRules = options.preferMatchingRules === true;
  const scoreCandidate = options.scoreCandidate;
  const affinityElement = options.affinityElement ?? null;
  const sortMode: HandSortMode = options.sortMode ?? 'draw_order';

  if (
    hand.length < 2 ||
    (!onlyMatchingRules && !allowWhenPowerAtLeastOne && currentHandPowerMult >= 1)
  ) {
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
            ...(preferred.fusionTypes ? { fusionTypes: preferred.fusionTypes } : {}),
          },
        ]
      : preferred;

  if (onlyMatchingRules && prefRules.length === 0) {
    return null;
  }

  let bestEval: HandEvaluation | null = null;
  let bestScoring: ScoringResult | undefined;
  let bestEffectiveDamage = -1;
  let bestEffectiveScore = -1;
  let bestMatchedRuleTier = -1;
  let bestPrefBonus = -1;
  let bestAffinityCount = -1;
  let bestPriority = onlyMatchingRules ? -1 : currentHandPowerMult;
  let bestPower = currentHandPowerMult;
  let bestRank = 0;
  let bestRankSum = -1;

  const consider = (candidate: readonly Card[]): void => {
    if (candidate.length < 2 || candidate.length > MAX_CAST_CARDS) return;
    const ev = evaluateHand(candidate, evalOptions);
    const isAllInFusionHighCard =
      evalOptions.allCardsScore === true &&
      ev.handType === 'high_card' &&
      ev.fusionType !== null;
    if (ev.handType === 'high_card' && !isAllInFusionHighCard) return;
    if (requireBigHand && !isBuildReadyBigHand(ev, allowFusionPair)) return;

    const prefBonus = getPreferredRulePriorityBonus(ev, prefRules);
    if (onlyMatchingRules && prefBonus <= 0) return;

    const power = resolveHandPowerMult(
      ev.handType,
      ev.playedCards.length,
      HAND_BASE_STATS[ev.handType].handPowerMult,
    );
    const rank = HAND_TYPE_STRENGTH_RANK[ev.handType];
    const rankSum = sumScoringRanks(ev);
    let affinityCount = 0;
    if (affinityElement !== null) {
      for (let i = 0; i < ev.scoringCards.length; i++) {
        if (ev.scoringCards[i]!.element === affinityElement) affinityCount += 1;
      }
    }

    if (scoreCandidate) {
      // 真实算分择优仅评估纯计分成牌子集（零伴随杂牌虚增），确保 recommendedCardIds 与实算结果 1:1 精确一致
      if (ev.nonScoringCards.length > 0) return;
      const scoring = scoreCandidate(ev);
      const effectiveDamage = scoring.spellDamage * (1 + scoring.extraCasts);
      const effectiveScore = scoring.finalScore * (1 + scoring.extraCasts);
      const matchedRuleTier =
        preferMatchingRules && prefRules.length > 0 ? (prefBonus > 0 ? 1 : 0) : 0;
      const isBetter =
        bestEval === null ||
        matchedRuleTier > bestMatchedRuleTier ||
        (matchedRuleTier === bestMatchedRuleTier &&
          (effectiveDamage > bestEffectiveDamage ||
            (effectiveDamage === bestEffectiveDamage &&
              (effectiveScore > bestEffectiveScore ||
                (effectiveScore === bestEffectiveScore &&
                  (prefBonus > bestPrefBonus + 1e-6 ||
                    (Math.abs(prefBonus - bestPrefBonus) <= 1e-6 &&
                      (affinityCount > bestAffinityCount ||
                        (affinityCount === bestAffinityCount &&
                          (rankSum > bestRankSum ||
                            (rankSum === bestRankSum && rank > bestRank)))))))))));
      if (isBetter) {
        bestEval = ev;
        bestScoring = scoring;
        bestEffectiveDamage = effectiveDamage;
        bestEffectiveScore = effectiveScore;
        bestMatchedRuleTier = matchedRuleTier;
        bestPrefBonus = prefBonus;
        bestAffinityCount = affinityCount;
        bestPower = power;
        bestRank = rank;
        bestRankSum = rankSum;
      }
      return;
    }

    const priority = power + prefBonus;
    const nonScoringCount = ev.nonScoringCards.length;
    const bestNonScoringCount = bestEval ? bestEval.nonScoringCards.length : Number.POSITIVE_INFINITY;
    const isBetter =
      bestEval === null ||
      priority > bestPriority + 1e-6 ||
      (Math.abs(priority - bestPriority) <= 1e-6 &&
        ((ev.fusionType !== null && bestEval.fusionType === null) ||
          (Boolean(ev.fusionType) === Boolean(bestEval.fusionType) &&
            (rank > bestRank ||
              (rank === bestRank &&
                (nonScoringCount < bestNonScoringCount ||
                  (nonScoringCount === bestNonScoringCount &&
                    (rankSum > bestRankSum ||
                      (rankSum === bestRankSum && affinityCount > bestAffinityCount)))))))));
    if (isBetter) {
      bestEval = ev;
      bestPriority = priority;
      bestAffinityCount = affinityCount;
      bestPower = power;
      bestRank = rank;
      bestRankSum = rankSum;
    }
  };

  if (hand.length <= 9) {
    const dfsHand =
      sortMode === 'draw_order'
        ? hand
        : hand
            .map((card, handIndex) => ({ card, handIndex }))
            .sort((a, b) =>
              compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
            )
            .map((entry) => entry.card);
    const maxSubset = Math.min(MAX_CAST_CARDS, dfsHand.length);
    const chosen: Card[] = [];
    const dfs = (start: number): void => {
      if (chosen.length >= 2) {
        consider(chosen);
      }
      if (chosen.length === maxSubset) return;
      for (let i = start; i < dfsHand.length; i++) {
        chosen.push(dfsHand[i]!);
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
    if (affinityElement !== null) {
      boundElementSet.add(affinityElement);
    }
    scanStructuredHandCandidates(hand, evalOptions, [...boundElementSet], consider, sortMode);
  }

  if (!bestEval) {
    return null;
  }

  const resolved: HandEvaluation = bestEval;
  const safeCurrent = Math.max(0.1, ratioDenominator ?? currentHandPowerMult);
  const sealHighlightLabel = buildSealHighlightLabel(resolved.scoringCards);
  return {
    evaluation: resolved,
    ...(bestScoring ? { scoringResult: bestScoring } : {}),
    hint: {
      handType: resolved.handType,
      handName: HAND_BASE_STATS[resolved.handType].name,
      handPowerMult: bestPower,
      isFusion: resolved.fusionType !== null,
      fusionName: resolved.fusionType ? FUSION_META[resolved.fusionType].name : null,
      powerRatioVsCurrent: Number((bestPower / safeCurrent).toFixed(1)),
      ...(sealHighlightLabel ? { sealHighlightLabel } : {}),
      recommendedCardIds: resolved.scoringCards.map((c) => c.id),
    },
  };
}

/**
 * 在玩家乱按弱散牌（`high_card` 且 `handPowerMult < 1`）时，扫描全部手牌（<=9 张走精确 DFS，
 * 10–12+ 张走 O(N) 全覆盖结构化候选扫描，零盲区）寻找更高威能的真实成牌可凑
 * （仅对满足门派 `boundElement` 约束的招牌牌型附加优先级），让回报差一目了然。
 */
export function findBetterHandOpportunity(
  hand: readonly Card[],
  evalOptions: ReturnType<typeof collectHandEvalOptions>,
  currentHandPowerMult: number,
  preferred?: PreferredHandPreference,
  ratioDenominator?: number,
): BetterHandHint | null {
  return (
    findBestHandCandidate(
      hand,
      evalOptions,
      currentHandPowerMult,
      preferred,
      ratioDenominator,
    )?.hint ?? null
  );
}

/**
 * 战中非满手超集升级轻提示（纯函数）：
 * 仅当已传入真实 `deckCards` 且手牌未满（严禁诱使满手燃牌），
 * 且当前推荐成牌为 `four_of_a_kind`（库余同点可升【五条】）或 `flush`
 * （同元素已含 `targetLen - 1` 连号结构且库余同元素缺口牌可升【同顺】）时返回活张提示。
 */
export function computeSupersetUpgradeHint(
  hand: readonly Card[],
  resolvedHandType: HandType,
  evalOptions: HandEvalOptions,
  previewCtx?: HandPreviewContext,
  resolved?: Pick<HandEvaluation, 'primaryElement' | 'scoringCards'>,
): SupersetUpgradeHint | undefined {
  if (resolvedHandType !== 'four_of_a_kind' && resolvedHandType !== 'flush') {
    return undefined;
  }
  if (previewCtx?.deckCards === undefined) {
    return undefined;
  }
  const maxHandLimit =
    previewCtx.effectiveMaxHandSize !== undefined &&
    Number.isFinite(previewCtx.effectiveMaxHandSize)
      ? Math.min(12, Math.max(1, Math.floor(previewCtx.effectiveMaxHandSize)))
      : previewCtx.maxHandSize !== undefined && Number.isFinite(previewCtx.maxHandSize)
        ? Math.min(12, Math.max(1, Math.floor(previewCtx.maxHandSize)))
        : DEFAULT_HAND_LIMIT;
  if (hand.length >= maxHandLimit) {
    return undefined;
  }

  const handIdSet = new Set<string>();
  for (let i = 0; i < hand.length; i++) {
    handIdSet.add(hand[i]!.id);
  }
  const remainingDeck = previewCtx.deckCards.filter((c) => !handIdSet.has(c.id));
  if (remainingDeck.length === 0) {
    return undefined;
  }

  if (resolvedHandType === 'four_of_a_kind') {
    const handRankCounts = new Map<number, number>();
    for (let i = 0; i < hand.length; i++) {
      const r = hand[i]!.rank;
      handRankCounts.set(r, (handRankCounts.get(r) ?? 0) + 1);
    }

    const candidateRanks: number[] = [];
    if (resolved?.scoringCards) {
      const scoringCounts = new Map<number, number>();
      for (let i = 0; i < resolved.scoringCards.length; i++) {
        const r = resolved.scoringCards[i]!.rank;
        scoringCounts.set(r, (scoringCounts.get(r) ?? 0) + 1);
      }
      for (const [r, cnt] of scoringCounts.entries()) {
        if (cnt >= 4 && handRankCounts.get(r) === 4) {
          candidateRanks.push(r);
        }
      }
    } else {
      for (const [r, cnt] of handRankCounts.entries()) {
        if (cnt === 4) {
          candidateRanks.push(r);
        }
      }
    }
    if (candidateRanks.length === 0) {
      return undefined;
    }

    let bestOutCount = 0;
    for (let i = 0; i < candidateRanks.length; i++) {
      const targetRank = candidateRanks[i]!;
      let outCount = 0;
      for (let k = 0; k < remainingDeck.length; k++) {
        if (remainingDeck[k]!.rank === targetRank) {
          outCount += 1;
        }
      }
      if (outCount > bestOutCount) {
        bestOutCount = outCount;
      }
    }
    if (bestOutCount >= 1) {
      return {
        supersetUpgradeTarget: 'five_of_a_kind',
        supersetUpgradeOutCount: bestOutCount,
        supersetUpgradeHint: `库余 ${bestOutCount} 张可升【五条】`,
      };
    }
    return undefined;
  }

  const flushMin = Math.min(MAX_CAST_CARDS, Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5)));
  const straightMin = Math.min(
    MAX_CAST_CARDS,
    Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5)),
  );
  const maxGap = Math.max(0, Math.floor(evalOptions.straightMaxGap ?? 0));
  const targetLen = Math.min(MAX_CAST_CARDS, Math.max(flushMin, straightMin));
  const needLen = targetLen - 1;
  if (needLen < 2) {
    return undefined;
  }

  const handByEl: Record<ElementType, Card[]> = {
    ember: [],
    frost: [],
    thunder: [],
    shadow: [],
  };
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i]!;
    handByEl[c.element].push(c);
  }

  const candidateElements: ElementType[] = [];
  if (resolved) {
    const scoringElCounts: Record<ElementType, number> = {
      ember: 0,
      frost: 0,
      thunder: 0,
      shadow: 0,
    };
    for (let i = 0; i < resolved.scoringCards.length; i++) {
      scoringElCounts[resolved.scoringCards[i]!.element] += 1;
    }
    if (
      scoringElCounts[resolved.primaryElement] >= flushMin &&
      handByEl[resolved.primaryElement].length >= flushMin
    ) {
      candidateElements.push(resolved.primaryElement);
    } else {
      for (let i = 0; i < ALL_ELEMENTS.length; i++) {
        const el = ALL_ELEMENTS[i]!;
        if (scoringElCounts[el] >= flushMin && handByEl[el].length >= flushMin) {
          candidateElements.push(el);
          break;
        }
      }
    }
  } else {
    for (let i = 0; i < ALL_ELEMENTS.length; i++) {
      const el = ALL_ELEMENTS[i]!;
      if (handByEl[el].length >= flushMin) {
        candidateElements.push(el);
      }
    }
  }
  if (candidateElements.length === 0) {
    return undefined;
  }

  const maxWindowSpan = (targetLen - 1) * (1 + maxGap);
  let bestOutCount = 0;

  for (let eIdx = 0; eIdx < candidateElements.length; eIdx++) {
    const el = candidateElements[eIdx]!;
    const elCards = handByEl[el];
    const elRankSet = new Set<number>();
    for (let i = 0; i < elCards.length; i++) {
      elRankSet.add(elCards[i]!.rank);
    }
    const elUniqueRanks = [...elRankSet].sort((a, b) => a - b);
    if (elUniqueRanks.length < needLen) {
      continue;
    }
    // 守卫：若手里同元素牌已直接构成完整同顺，绝不提示再等摸同顺
    if (findRankChains(elUniqueRanks, targetLen, maxGap).length > 0) {
      continue;
    }

    const unionNeededRanks = new Set<number>();
    for (let i = 0; i <= elUniqueRanks.length - needLen; i++) {
      const slice = elUniqueRanks.slice(i, i + needLen);
      if (slice[slice.length - 1]! - slice[0]! > maxWindowSpan) {
        continue;
      }
      const needed = computeStraightNeededRanks(slice, targetLen, maxGap);
      for (const r of needed) {
        if (!elRankSet.has(r)) {
          unionNeededRanks.add(r);
        }
      }
    }
    if (unionNeededRanks.size === 0) {
      continue;
    }

    let outCount = 0;
    for (let k = 0; k < remainingDeck.length; k++) {
      const dc = remainingDeck[k]!;
      if (dc.element === el && unionNeededRanks.has(dc.rank)) {
        outCount += 1;
      }
    }
    if (outCount > bestOutCount) {
      bestOutCount = outCount;
    }
  }

  if (bestOutCount >= 1) {
    return {
      supersetUpgradeTarget: 'straight_flush',
      supersetUpgradeOutCount: bestOutCount,
      supersetUpgradeHint: `库余 ${bestOutCount} 张可升【同顺】`,
    };
  }
  return undefined;
}

function hasHigherBuildRoute(details: DerivedBuildTargetDetails): boolean {
  if (details.profile.requiresFusion) {
    return true;
  }
  for (let i = 0; i < details.rules.length; i++) {
    const r = details.rules[i]!;
    if (
      r.prefersFusion ||
      r.handTypes.has('flush') ||
      r.handTypes.has('straight') ||
      r.handTypes.has('straight_flush') ||
      r.handTypes.has('three_of_a_kind') ||
      r.handTypes.has('full_house') ||
      r.handTypes.has('four_of_a_kind') ||
      r.handTypes.has('five_of_a_kind')
    ) {
      return true;
    }
  }
  return false;
}

const TWO_PAIR_OR_HEAVY_RANK_SPECIALIST_WICK_IDS: ReadonlySet<string> = new Set([
  'wick_double_echo',
  'wick_ghost_needle',
  'wick_paper_mask',
  'wick_boss_shears',
  'wick_shadow_follow',
]);

function hasExplicitCompanionCoreWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): boolean {
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    if (
      w.id === 'wick_ash_kiln' ||
      w.id === 'wick_all_in_ink' ||
      def?.ruleModifiers?.allCardsScore === true ||
      (def?.scoringRules?.some((r) => r.dynamic?.kind === 'per_non_scoring_card') ?? false)
    ) {
      return true;
    }
  }
  return false;
}

function hasTwoPairOrHeavyRankSpecialistWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): boolean {
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    if (TWO_PAIR_OR_HEAVY_RANK_SPECIALIST_WICK_IDS.has(w.id)) {
      return true;
    }
    const def = wickCatalog[w.id];
    const scoringRules = def?.scoringRules ?? [];
    if (
      scoringRules.some(
        (rule) =>
          rule.condition?.handTypes?.includes('two_pair') ||
          rule.condition?.handTypes?.includes('three_of_a_kind'),
      )
    ) {
      return true;
    }
  }
  return false;
}

function findRuleMatchedBuildReadyCandidate(
  hand: readonly Card[],
  details: DerivedBuildTargetDetails,
  evalOptions: HandEvalOptions,
  sortMode: HandSortMode,
  candidateScorer?: (evaluation: HandEvaluation) => ScoringResult,
): BestHandCandidate | null {
  if (details.rules.length === 0) {
    return null;
  }
  return findBestHandCandidate(hand, evalOptions, 0, details.rules, 1, {
    onlyMatchingRules: true,
    requireBigHand: true,
    allowFusionPair: details.profile.requiresFusion,
    sortMode,
    ...(candidateScorer ? { scoreCandidate: candidateScorer } : {}),
  });
}

function computeCompanionDiscardReadyCue(
  hand: readonly Card[],
  wicks: readonly WickState[],
  details: DerivedBuildTargetDetails,
  evalOptions: HandEvalOptions,
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
  sortMode: HandSortMode,
  previewCtx?: HandPreviewContext,
  candidateScorer?: (evaluation: HandEvaluation) => ScoringResult,
): BuildReadyHandCue | null {
  if (!details.profile.prefersCompanionDiscard || hand.length < 4) {
    return null;
  }
  const hasExplicitCompanion = hasExplicitCompanionCoreWick(wicks, wickCatalog);
  // 若同时持有前 4 路线（同素/顺子/三条系/并蒂融合），绝不抢占其现成或差 1 张听牌提示
  if (hasHigherBuildRoute(details)) {
    if (!hasExplicitCompanion) {
      return null;
    }
    if (
      computeBuildNearReadyCue(hand, wicks, wickCatalog, sectCatalog, previewCtx?.deckCards) !==
      null
    ) {
      return null;
    }
  } else if (!hasExplicitCompanion || hasTwoPairOrHeavyRankSpecialistWick(wicks, wickCatalog)) {
    // [RT13-P1-2] 纯 2/3/5 烬（无燃灰窑/泼墨全收）或混搭两对/重牌专精芯时，若存在有效两对听牌则伴弃退让，杜绝同手牌互搏
    if (
      computeBuildNearReadyCue(hand, wicks, wickCatalog, sectCatalog, previewCtx?.deckCards) !==
      null
    ) {
      return null;
    }
  }

  const scorer =
    candidateScorer ??
    createPreviewScoreEvaluator(hand, wicks, wickCatalog, sectCatalog, previewCtx ?? {})
      .scoreCandidate;

  const isAllIn =
    evalOptions.allCardsScore === true || wicks.some((w) => w.id === 'wick_all_in_ink');

  const indexedHand = hand.map((card, handIndex) => ({ card, handIndex }));
  if (sortMode !== 'draw_order') {
    indexedHand.sort((a, b) =>
      compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
    );
  }
  const visualHand = indexedHand.map((entry) => entry.card);
  const visualIndexById = new Map<string, number>();
  for (let i = 0; i < visualHand.length; i++) {
    visualIndexById.set(visualHand[i]!.id, i);
  }

  let bestEval: HandEvaluation | null = null;
  let bestScoring: ScoringResult | null = null;
  let bestEffScore = -1;
  let bestEffDamage = -1;
  let bestNonScoringInk = -1;
  let bestWastedScoringSeals = Number.POSITIVE_INFINITY;
  let bestLen = 0;
  let bestNonScoringRankSum = Number.POSITIVE_INFINITY;
  let bestScoringRankSum = -1;

  const seenSigs = new Set<string>();
  const considerCompanion = (rawCards: readonly Card[]): void => {
    if (rawCards.length < 4 || rawCards.length > MAX_CAST_CARDS) return;
    const ordered = [...rawCards].sort(
      (a, b) => (visualIndexById.get(a.id) ?? 0) - (visualIndexById.get(b.id) ?? 0),
    );
    const sig = ordered.map((c) => c.id).join('|');
    if (seenSigs.has(sig)) return;
    seenSigs.add(sig);

    const ev = evaluateHand(ordered, evalOptions);
    if (ev.handType !== 'high_card') return;

    const scoring = scorer(ev);
    const effScore = scoring.finalScore * (1 + scoring.extraCasts);
    const effDamage = scoring.spellDamage * (1 + scoring.extraCasts);
    let nonScoringInk = 0;
    let wastedScoringSeals = 0;
    let nonScoringRankSum = 0;
    for (let i = 0; i < ev.nonScoringCards.length; i++) {
      const nc = ev.nonScoringCards[i]!;
      nonScoringRankSum += nc.rank;
      if (nc.seal === 'ink_seal') {
        nonScoringInk += 1;
      } else if (nc.seal !== 'none') {
        wastedScoringSeals += 1;
      }
    }
    const scoringRankSum = sumScoringRanks(ev);
    const len = ordered.length;

    // [RT13-P1-1] 统一以等效法伤（effDamage）为主序、等效牌面分（effScore）为次序，与 findBestHandCandidate / computeHandPreview 严格单源一致
    const isBetter =
      bestEval === null ||
      effDamage > bestEffDamage ||
      (effDamage === bestEffDamage &&
        (effScore > bestEffScore ||
          (effScore === bestEffScore &&
            (nonScoringInk > bestNonScoringInk ||
              (nonScoringInk === bestNonScoringInk &&
                (wastedScoringSeals < bestWastedScoringSeals ||
                  (wastedScoringSeals === bestWastedScoringSeals &&
                    (len > bestLen ||
                      (len === bestLen &&
                        (isAllIn
                          ? scoringRankSum > bestScoringRankSum
                          : nonScoringRankSum < bestNonScoringRankSum))))))))));
    if (isBetter) {
      bestEval = ev;
      bestScoring = scoring;
      bestEffScore = effScore;
      bestEffDamage = effDamage;
      bestNonScoringInk = nonScoringInk;
      bestWastedScoringSeals = wastedScoringSeals;
      bestLen = len;
      bestNonScoringRankSum = nonScoringRankSum;
      bestScoringRankSum = scoringRankSum;
    }
  };

  const maxTargetLen = Math.min(MAX_CAST_CARDS, visualHand.length);
  if (visualHand.length <= 9) {
    const usedRanks = [false, false, false, false, false, false, false, false, false, false, false];
    const picked: Card[] = [];
    const dfs = (start: number): void => {
      if (picked.length >= 4) {
        considerCompanion(picked);
      }
      if (picked.length === maxTargetLen) return;
      const needMin = Math.max(1, 4 - picked.length);
      for (let i = start; i <= visualHand.length - needMin; i++) {
        const card = visualHand[i]!;
        if (usedRanks[card.rank]) continue;
        usedRanks[card.rank] = true;
        picked.push(card);
        dfs(i + 1);
        picked.pop();
        usedRanks[card.rank] = false;
      }
    };
    dfs(0);
  } else if (isAllIn) {
    const byRank = new Map<number, Card[]>();
    for (let i = 0; i < visualHand.length; i++) {
      const c = visualHand[i]!;
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
    const distinctReps: Card[] = [];
    for (const cardsAtRank of byRank.values()) {
      const bestAtRank = [...cardsAtRank].sort((a, b) =>
        compareCardsScoringSealFirst(a, b, visualIndexById),
      )[0]!;
      distinctReps.push(bestAtRank);
    }
    distinctReps.sort((a, b) => compareCardsScoringSealFirst(a, b, visualIndexById));
    const pool = distinctReps.slice(0, 8);
    const picked: Card[] = [];
    const dfs = (start: number): void => {
      if (picked.length >= 4) {
        considerCompanion(picked);
      }
      if (picked.length === Math.min(MAX_CAST_CARDS, pool.length)) return;
      for (let i = start; i < pool.length; i++) {
        picked.push(pool[i]!);
        dfs(i + 1);
        picked.pop();
      }
    };
    dfs(0);
  } else {
    const bestDiscardByRank = new Map<number, Card>();
    for (let i = 0; i < visualHand.length; i++) {
      const c = visualHand[i]!;
      const prev = bestDiscardByRank.get(c.rank);
      if (
        !prev ||
        CYCLE_SEAL_PRIORITY[c.seal] < CYCLE_SEAL_PRIORITY[prev.seal] ||
        (CYCLE_SEAL_PRIORITY[c.seal] === CYCLE_SEAL_PRIORITY[prev.seal] &&
          (visualIndexById.get(c.id) ?? 0) < (visualIndexById.get(prev.id) ?? 0))
      ) {
        bestDiscardByRank.set(c.rank, c);
      }
    }
    for (let i = 0; i < visualHand.length; i++) {
      const lead = visualHand[i]!;
      const lowerReps: Card[] = [];
      for (const [r, rep] of bestDiscardByRank.entries()) {
        if (r < lead.rank) {
          lowerReps.push(rep);
        }
      }
      if (lowerReps.length < 3) continue;
      lowerReps.sort((a, b) => {
        const sealDiff = CYCLE_SEAL_PRIORITY[a.seal] - CYCLE_SEAL_PRIORITY[b.seal];
        if (sealDiff !== 0) return sealDiff;
        if (a.rank !== b.rank) return a.rank - b.rank;
        return (visualIndexById.get(a.id) ?? 0) - (visualIndexById.get(b.id) ?? 0);
      });
      const pool = lowerReps.slice(0, 7);
      const picked: Card[] = [lead];
      const dfs = (start: number): void => {
        if (picked.length >= 4) {
          considerCompanion(picked);
        }
        if (picked.length === MAX_CAST_CARDS) return;
        for (let j = start; j < pool.length; j++) {
          picked.push(pool[j]!);
          dfs(j + 1);
          picked.pop();
        }
      };
      dfs(0);
    }
  }

  if (!bestEval || !bestScoring) {
    return null;
  }

  const resolvedCompanion: HandEvaluation = bestEval;
  const resolvedScoring: ScoringResult = bestScoring;

  // 对比「仅单甩最高分单张」：必须严格更高（或带墨封伴弃白嫖补牌且分不降）
  let singleCardScore = 0;
  for (let i = 0; i < resolvedCompanion.playedCards.length; i++) {
    const singleEv = evaluateHand([resolvedCompanion.playedCards[i]!], evalOptions);
    const sRes = scorer(singleEv);
    const sEff = sRes.finalScore * (1 + sRes.extraCasts);
    if (sEff > singleCardScore) {
      singleCardScore = sEff;
    }
  }
  const beatsSingle =
    bestEffScore > singleCardScore || (bestNonScoringInk > 0 && bestEffScore >= singleCardScore);
  if (!beatsSingle) {
    return null;
  }

  // 严格校验必须高于手牌中误打的弱对子及其他非散牌成牌（同时校验等效法伤与等效牌面分），绝不倒劝弃强成牌
  const bestMadeHand = findBestHandCandidate(hand, evalOptions, 0, undefined, 1, {
    sortMode,
    scoreCandidate: scorer,
  });
  if (bestMadeHand && bestMadeHand.evaluation.handType !== 'high_card') {
    const madeScoring = bestMadeHand.scoringResult ?? scorer(bestMadeHand.evaluation);
    const madeEffScore = madeScoring.finalScore * (1 + madeScoring.extraCasts);
    const madeEffDamage = madeScoring.spellDamage * (1 + madeScoring.extraCasts);
    if (bestEffDamage <= madeEffDamage || bestEffScore <= madeEffScore) {
      return null;
    }
  }

  const cardCount = resolvedCompanion.playedCards.length;
  const readyLabel = isAllIn ? `满${cardCount}泼墨散牌` : `满${cardCount}伴弃`;
  const companionRatioVsSingle =
    singleCardScore > 0 && bestEffScore > singleCardScore
      ? Number((bestEffScore / singleCardScore).toFixed(1))
      : undefined;
  const sealHighlightLabel = buildSealHighlightLabel(resolvedCompanion.scoringCards);
  const fusionName =
    isAllIn && resolvedCompanion.fusionType !== null
      ? FUSION_META[resolvedCompanion.fusionType].name
      : null;

  return {
    buildBadge: details.profile.summaryBadge,
    handType: 'high_card',
    handName: HAND_BASE_STATS.high_card.name,
    fusionName,
    readyLabel,
    ...(companionRatioVsSingle !== undefined ? { companionRatioVsSingle } : {}),
    estimatedScore: resolvedScoring.finalScore,
    extraCasts: resolvedScoring.extraCasts,
    estimatedEffectiveScore: bestEffScore,
    ...(sealHighlightLabel ? { sealHighlightLabel } : {}),
    recommendedCardIds: resolvedCompanion.playedCards.map((c) => c.id),
  };
}

/**
 * 空选态「招牌大牌已齐」轻提示计算器（纯函数）：
 * - 优先在 `details.rules` 非空时检测构筑主力大牌型（同素 / 顺子 / 同顺 / 三条 / 葫芦 / 四条 / 五条 / 两对，或融合构筑下真实融合牌型）；
 * - 若未命中高阶规则且 `prefersCompanionDiscard` 为真（燃灰窑 / 泼墨全收伴弃流）且手牌 >= 4 张，
 *   则实算 4–5 张无对/无顺/无同素 `high_card` 伴弃组合，仅当真实胜过单甩与弱对子时返回动作引导与一键选牌。
 */
export function computeBuildReadyHandCue(
  hand: readonly Card[],
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
  previewCtx?: HandPreviewContext,
): BuildReadyHandCue | null {
  if (wicks.length === 0 || hand.length < 2) {
    return null;
  }
  const details = deriveBuildTargetDetails(wicks, wickCatalog, sectCatalog);
  if (!details || (details.rules.length === 0 && !details.profile.prefersCompanionDiscard)) {
    return null;
  }

  const evalOptions = collectHandEvalOptions(wicks, wickCatalog);
  const previewEvaluator = previewCtx
    ? createPreviewScoreEvaluator(hand, wicks, wickCatalog, sectCatalog, previewCtx)
    : undefined;
  const candidateScorer = previewEvaluator?.scoreCandidate;
  const sortMode: HandSortMode = previewCtx?.sortMode ?? 'draw_order';
  const best = findRuleMatchedBuildReadyCandidate(
    hand,
    details,
    evalOptions,
    sortMode,
    candidateScorer,
  );
  if (!best) {
    return computeCompanionDiscardReadyCue(
      hand,
      wicks,
      details,
      evalOptions,
      wickCatalog,
      sectCatalog,
      sortMode,
      previewCtx,
      candidateScorer,
    );
  }

  const resolved = best.evaluation;
  const fusionName =
    details.profile.requiresFusion && resolved.fusionType !== null
      ? FUSION_META[resolved.fusionType].name
      : null;

  let estimatedScore: number | undefined;
  let extraCasts: number | undefined;
  let estimatedEffectiveScore: number | undefined;
  if (candidateScorer) {
    const res = best.scoringResult ?? candidateScorer(resolved);
    estimatedScore = res.finalScore;
    extraCasts = res.extraCasts;
    estimatedEffectiveScore = res.finalScore * (1 + res.extraCasts);
  }

  const sealHighlightLabel = buildSealHighlightLabel(resolved.scoringCards);
  const supersetUpgrade = previewCtx
    ? computeSupersetUpgradeHint(
        hand,
        resolved.handType,
        evalOptions,
        previewEvaluator
          ? { ...previewCtx, effectiveMaxHandSize: previewEvaluator.effectiveMaxHand }
          : previewCtx,
        resolved,
      )
    : undefined;

  return {
    buildBadge: details.profile.summaryBadge,
    handType: resolved.handType,
    handName: HAND_BASE_STATS[resolved.handType].name,
    fusionName,
    ...(estimatedScore !== undefined ? { estimatedScore } : {}),
    ...(extraCasts !== undefined ? { extraCasts } : {}),
    ...(estimatedEffectiveScore !== undefined ? { estimatedEffectiveScore } : {}),
    ...(sealHighlightLabel ? { sealHighlightLabel } : {}),
    ...(supersetUpgrade ?? {}),
    recommendedCardIds: resolved.scoringCards.map((c) => c.id),
  };
}

/**
 * 0 灯芯空选态「首夜/通用成牌已齐」轻提示计算器（纯函数）：
 * - 保持 `computeBuildReadyHandCue(hand, [])` 返回 `null` 兼容既有契约；
 * - 仅评估 `hand.length >= 2` 时的真实成牌（`handType !== 'high_card'`，含对子至五条），
 *   完全复用 `findBestHandCandidate` + `createPreviewScoreEvaluator` 与 `sortMode` 视觉序；
 * - 分伤完全平局时优先计分牌中行者亲和元素（`WALKERS_BY_ID[walkerId].signatureElement`）张数更高者；
 * - `nightNumber <= 1`（或未传）标记「首夜推荐」，否则标记「通用推荐」（如中途卖光灯芯）。
 */
export function computeStarterReadyHandCue(
  hand: readonly Card[],
  previewCtx?: HandPreviewContext,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): BuildReadyHandCue | null {
  if (hand.length < 2) {
    return null;
  }

  const emptyWicks: readonly WickState[] = [];
  const evalOptions = collectHandEvalOptions(emptyWicks, wickCatalog);
  const previewEvaluator = previewCtx
    ? createPreviewScoreEvaluator(hand, emptyWicks, wickCatalog, sectCatalog, previewCtx)
    : undefined;
  const candidateScorer = previewEvaluator?.scoreCandidate;
  const sortMode: HandSortMode = previewCtx?.sortMode ?? 'draw_order';
  const affinityElement: ElementType | null = previewCtx?.walkerId
    ? (WALKERS_BY_ID[previewCtx.walkerId]?.signatureElement ?? null)
    : null;
  const best = findBestHandCandidate(hand, evalOptions, 0, undefined, 1, {
    sortMode,
    ...(affinityElement !== null ? { affinityElement } : {}),
    ...(candidateScorer ? { scoreCandidate: candidateScorer } : {}),
  });
  if (!best || best.evaluation.handType === 'high_card') {
    return null;
  }

  const resolved = best.evaluation;
  let estimatedScore: number | undefined;
  let extraCasts: number | undefined;
  let estimatedEffectiveScore: number | undefined;
  if (candidateScorer) {
    const res = best.scoringResult ?? candidateScorer(resolved);
    estimatedScore = res.finalScore;
    extraCasts = res.extraCasts;
    estimatedEffectiveScore = res.finalScore * (1 + res.extraCasts);
  }

  const sealHighlightLabel = buildSealHighlightLabel(resolved.scoringCards);
  const supersetUpgrade = previewCtx
    ? computeSupersetUpgradeHint(
        hand,
        resolved.handType,
        evalOptions,
        previewEvaluator
          ? { ...previewCtx, effectiveMaxHandSize: previewEvaluator.effectiveMaxHand }
          : previewCtx,
        resolved,
      )
    : undefined;
  const buildBadge = (previewCtx?.nightNumber ?? 1) <= 1 ? '首夜推荐' : '通用推荐';

  return {
    buildBadge,
    handType: resolved.handType,
    handName: HAND_BASE_STATS[resolved.handType].name,
    fusionName: null,
    ...(estimatedScore !== undefined ? { estimatedScore } : {}),
    ...(extraCasts !== undefined ? { extraCasts } : {}),
    ...(estimatedEffectiveScore !== undefined ? { estimatedEffectiveScore } : {}),
    ...(sealHighlightLabel ? { sealHighlightLabel } : {}),
    ...(supersetUpgrade ?? {}),
    recommendedCardIds: resolved.scoringCards.map((c) => c.id),
  };
}

const CYCLE_SEAL_PRIORITY: Readonly<Record<Card['seal'], number>> = {
  ink_seal: 0,
  none: 1,
  gold_wax: 2,
  cinnabar: 2,
  glaze: 3,
};

function computeStraightNeededRanks(
  sortedUniqueSlice: readonly number[],
  targetLen: number,
  maxGap: number,
): Set<number> {
  const needed = new Set<number>();
  if (sortedUniqueSlice.length !== targetLen - 1) return needed;
  const stepLimit = 1 + maxGap;
  const sliceSet = new Set(sortedUniqueSlice);
  for (let r = 1; r <= 10; r++) {
    if (sliceSet.has(r)) continue;
    let prev = -1;
    let inserted = false;
    let valid = true;
    for (let i = 0; i < sortedUniqueSlice.length; i++) {
      const cur = sortedUniqueSlice[i]!;
      if (!inserted && r < cur) {
        if (prev !== -1 && r - prev > stepLimit) {
          valid = false;
          break;
        }
        prev = r;
        inserted = true;
      }
      if (prev !== -1 && cur - prev > stepLimit) {
        valid = false;
        break;
      }
      prev = cur;
    }
    if (valid && !inserted && prev !== -1 && r - prev > stepLimit) {
      valid = false;
    }
    if (valid) {
      needed.add(r);
    }
  }
  return needed;
}

function selectSafeNearReadyCycleCardIds(
  hand: readonly Card[],
  holdCardIds: readonly string[],
  buildBoundElements: ReadonlySet<ElementType>,
  evalOptions?: HandEvalOptions,
): readonly string[] {
  const holdSet = new Set(holdCardIds);
  const nonHold: { readonly card: Card; readonly index: number }[] = [];
  for (let i = 0; i < hand.length; i++) {
    const card = hand[i]!;
    if (!holdSet.has(card.id)) {
      nonHold.push({ card, index: i });
    }
  }
  if (nonHold.length === 0) return [];

  // 若存在非琉璃杂牌，优先完全避开琉璃牌，避免过牌白白触发 1/5 碎裂风险
  const nonGlaze = nonHold.filter((entry) => entry.card.seal !== 'glaze');
  const pool = nonGlaze.length > 0 ? nonGlaze : nonHold;
  pool.sort((a, b) => {
    const sealDiff = CYCLE_SEAL_PRIORITY[a.card.seal] - CYCLE_SEAL_PRIORITY[b.card.seal];
    if (sealDiff !== 0) return sealDiff;
    const boundA = buildBoundElements.has(a.card.element) ? 1 : 0;
    const boundB = buildBoundElements.has(b.card.element) ? 1 : 0;
    if (boundA !== boundB) return boundA - boundB;
    if (a.card.rank !== b.card.rank) return a.card.rank - b.card.rank;
    return a.index - b.index;
  });

  const maxCount = Math.min(3, pool.length);
  const hasInkSealInPool = pool.some((entry) => entry.card.seal === 'ink_seal');

  // [RT4-P1-4] 池内含墨封且非「全牌计分」时，用真实 evaluateHand 在前 min(pool.length, 8) 张中搜索 2..maxCount 子集，
  // 严格最大化真实 nonScoringCards 中的墨封引爆张数，次优先零吞墨封（scoringInkCount 最小）、再优先满过牌与既定池序，
  // 根治全墨封顶 3 / 双同点墨封成对 / 墨封撞多张同点普通牌导致的吞墨爆。
  if (hasInkSealInPool && evalOptions?.allCardsScore !== true) {
    const searchLimit = Math.min(pool.length, 8);
    let bestCards: Card[] | null = null;
    let bestNonScoringInk = 0;
    let bestScoringInk = Number.POSITIVE_INFINITY;
    let bestLen = 0;
    let bestIndices: number[] | null = null;

    const pickedCards: Card[] = [];
    const pickedIndices: number[] = [];

    const isLexSmaller = (a: readonly number[], b: readonly number[]): boolean => {
      const len = Math.min(a.length, b.length);
      for (let i = 0; i < len; i++) {
        if (a[i]! !== b[i]!) return a[i]! < b[i]!;
      }
      return a.length < b.length;
    };

    const considerSubset = (): void => {
      const ev = evaluateHand(pickedCards, evalOptions);
      let nonScoringInk = 0;
      for (let i = 0; i < ev.nonScoringCards.length; i++) {
        if (ev.nonScoringCards[i]!.seal === 'ink_seal') nonScoringInk += 1;
      }
      if (nonScoringInk === 0) return;

      let scoringInk = 0;
      for (let i = 0; i < ev.scoringCards.length; i++) {
        if (ev.scoringCards[i]!.seal === 'ink_seal') scoringInk += 1;
      }
      const len = pickedCards.length;
      const better =
        bestCards === null ||
        nonScoringInk > bestNonScoringInk ||
        (nonScoringInk === bestNonScoringInk &&
          (scoringInk < bestScoringInk ||
            (scoringInk === bestScoringInk &&
              (len > bestLen ||
                (len === bestLen &&
                  bestIndices !== null &&
                  isLexSmaller(pickedIndices, bestIndices))))));
      if (better) {
        bestCards = pickedCards.slice();
        bestNonScoringInk = nonScoringInk;
        bestScoringInk = scoringInk;
        bestLen = len;
        bestIndices = pickedIndices.slice();
      }
    };

    const dfs = (start: number, targetLen: number): void => {
      if (pickedCards.length === targetLen) {
        considerSubset();
        return;
      }
      const need = targetLen - pickedCards.length;
      for (let i = start; i <= searchLimit - need; i++) {
        pickedCards.push(pool[i]!.card);
        pickedIndices.push(i);
        dfs(i + 1, targetLen);
        pickedCards.pop();
        pickedIndices.pop();
      }
    };

    for (let k = maxCount; k >= 2; k--) {
      dfs(0, k);
    }

    if (bestCards !== null) {
      return (bestCards as Card[]).map((c) => c.id);
    }
  }

  const chosen: Card[] = [];
  for (let i = 0; i < maxCount; i++) {
    chosen.push(pool[i]!.card);
  }
  return chosen.map((c) => c.id);
}

/**
 * 听牌保护让位判定（`isMashHighCard` 抑制与非构筑选牌拆听警报共享单一真相，数学上杜绝保核过牌↔两对/三条乒乓）：
 * 仅对非构筑的中低阶成牌让位于差 1 张听牌：
 * - 普通非融合对子；
 * - 与核心听牌 `holdSet` 相交的非融合两对或非构筑三条；
 * 四条/同素顺/五条等终极怪兽牌绝不让位，既允许推荐也绝不倒劝拆回杂牌。
 */
function shouldYieldToNearReadyDraw(
  ev: HandEvaluation,
  buildDetails: DerivedBuildTargetDetails,
  holdSet: ReadonlySet<string>,
): boolean {
  if (matchesAnyPreferredRule(ev, buildDetails.rules)) {
    return false;
  }
  if (ev.handType === 'pair' && ev.fusionType === null) {
    return true;
  }
  if (ev.handType === 'two_pair' && ev.fusionType === null) {
    return ev.scoringCards.some((c) => holdSet.has(c.id));
  }
  if (ev.handType === 'three_of_a_kind') {
    return ev.scoringCards.some((c) => holdSet.has(c.id));
  }
  return false;
}

function getFusionElementPair(ft: FusionType): readonly [ElementType, ElementType] {
  const [a, b] = ft.split('_') as [ElementType, ElementType];
  return [a, b];
}

function pickMedianRepresentativeOut(outs: readonly Card[]): Card {
  const sorted = [...outs].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const sealA = a.seal === 'none' ? 0 : 1;
    const sealB = b.seal === 'none' ? 0 : 1;
    if (sealA !== sealB) return sealA - sealB;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

function createSyntheticNearDrawCard(rank: Card['rank'], element: ElementType): Card {
  return {
    id: '__preview_near_draw__',
    element,
    rank,
    seal: 'none',
  };
}

function pickNonFlushElement(
  holdCards: readonly Card[],
  preferred?: ElementType | null,
): ElementType {
  if (preferred) {
    return preferred;
  }
  const present = new Set<ElementType>();
  for (let i = 0; i < holdCards.length; i++) {
    present.add(holdCards[i]!.element);
  }
  for (let i = 0; i < ALL_ELEMENTS.length; i++) {
    const el = ALL_ELEMENTS[i]!;
    if (!present.has(el)) {
      return el;
    }
  }
  return 'ember';
}

const SYNTHETIC_FLUSH_RANK_CANDIDATES: readonly Card['rank'][] = [
  5, 6, 4, 7, 3, 8, 2, 9, 1, 10,
];

function createSyntheticFlushDrawCard(
  holdCards: readonly Card[],
  element: ElementType,
  evalOptions: HandEvalOptions,
): Card {
  for (let i = 0; i < SYNTHETIC_FLUSH_RANK_CANDIDATES.length; i++) {
    const candidate = createSyntheticNearDrawCard(SYNTHETIC_FLUSH_RANK_CANDIDATES[i]!, element);
    if (evaluateHand([...holdCards, candidate], evalOptions).handType === 'flush') {
      return candidate;
    }
  }
  return createSyntheticNearDrawCard(5, element);
}

function createSyntheticStraightDrawCard(
  holdCards: readonly Card[],
  neededRanks: ReadonlySet<number>,
  preferredElement?: ElementType | null,
): Card {
  const sortedRanks = [...neededRanks].sort((a, b) => a - b);
  const rank = (sortedRanks[Math.floor((sortedRanks.length - 1) / 2)] ?? 5) as Card['rank'];
  const element = pickNonFlushElement(holdCards, preferredElement);
  return createSyntheticNearDrawCard(rank, element);
}

function computeNearReadyMashReferenceScore(
  hand: readonly Card[],
  details: DerivedBuildTargetDetails,
  evalOptions: HandEvalOptions,
  scoreCandidate: (evaluation: HandEvaluation) => ScoringResult,
  sortMode: HandSortMode,
): number {
  let bestMashScore = 0;
  const recordScore = (ev: HandEvaluation): void => {
    const res = scoreCandidate(ev);
    const eff = res.finalScore * (1 + res.extraCasts);
    if (eff > bestMashScore) {
      bestMashScore = eff;
    }
  };

  // 1. 单张散牌
  for (let i = 0; i < hand.length; i++) {
    recordScore(evaluateHand([hand[i]!], evalOptions));
  }

  if (hand.length < 2) {
    return bestMashScore;
  }

  // 2. [RT13-P1-3] 同步评估当前手牌中所有不满足构筑主力规则的现成成牌（对子/两对/三条/葫芦等），
  //    且当全牌计分（allCardsScore）激活时同步评估最佳 3–5 张泼墨散牌，取最高等效单发输出
  const isAllIn = evalOptions.allCardsScore === true;
  const considerSubset = (candidate: readonly Card[]): void => {
    if (candidate.length < 2 || candidate.length > MAX_CAST_CARDS) return;
    const ev = evaluateHand(candidate, evalOptions);
    if (ev.nonScoringCards.length > 0) return;
    if (ev.handType === 'high_card') {
      if (!isAllIn || candidate.length < 3) return;
    }
    if (matchesAnyPreferredRule(ev, details.rules)) return;
    recordScore(ev);
  };

  if (hand.length <= 9) {
    const dfsHand =
      sortMode === 'draw_order'
        ? hand
        : hand
            .map((card, handIndex) => ({ card, handIndex }))
            .sort((a, b) =>
              compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
            )
            .map((entry) => entry.card);
    const maxSubset = Math.min(MAX_CAST_CARDS, dfsHand.length);
    const chosen: Card[] = [];
    const dfs = (start: number): void => {
      if (chosen.length >= 2) {
        considerSubset(chosen);
      }
      if (chosen.length === maxSubset) return;
      for (let i = start; i < dfsHand.length; i++) {
        chosen.push(dfsHand[i]!);
        dfs(i + 1);
        chosen.pop();
      }
    };
    dfs(0);
  } else {
    const boundElements = new Set<ElementType>();
    for (let i = 0; i < details.rules.length; i++) {
      const be = details.rules[i]!.boundElement;
      if (be !== null) boundElements.add(be);
    }
    scanStructuredHandCandidates(
      hand,
      evalOptions,
      [...boundElements],
      considerSubset,
      sortMode,
    );
    if (isAllIn) {
      const handIndexById = new Map<string, number>();
      const byRank = new Map<number, Card[]>();
      for (let i = 0; i < hand.length; i++) {
        const c = hand[i]!;
        handIndexById.set(c.id, i);
        const arr = byRank.get(c.rank) ?? [];
        arr.push(c);
        byRank.set(c.rank, arr);
      }
      const distinctReps: Card[] = [];
      for (const cardsAtRank of byRank.values()) {
        const bestAtRank = [...cardsAtRank].sort((a, b) =>
          compareCardsScoringSealFirst(a, b, handIndexById),
        )[0]!;
        distinctReps.push(bestAtRank);
      }
      distinctReps.sort((a, b) => compareCardsScoringSealFirst(a, b, handIndexById));
      const pool = distinctReps.slice(0, 8);
      const picked: Card[] = [];
      const dfsAllIn = (start: number): void => {
        if (picked.length >= 3) {
          const ordered =
            sortMode === 'draw_order'
              ? picked
              : [...picked].sort((a, b) =>
                  compareCardsForSortMode(
                    a,
                    handIndexById.get(a.id) ?? 0,
                    b,
                    handIndexById.get(b.id) ?? 0,
                    sortMode,
                  ),
                );
          considerSubset(ordered);
        }
        if (picked.length === Math.min(MAX_CAST_CARDS, pool.length)) return;
        for (let i = start; i < pool.length; i++) {
          picked.push(pool[i]!);
          dfsAllIn(i + 1);
          picked.pop();
        }
      };
      dfsAllIn(0);
    }
  }

  return bestMashScore;
}

function attachNearReadyPayoff(
  baseCue: BuildNearReadyCue,
  hand: readonly Card[],
  holdCards: readonly Card[],
  drawCard: Card,
  details: DerivedBuildTargetDetails,
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
  evalOptions: HandEvalOptions,
  effectiveDeckCards?: readonly Card[],
  previewCtx?: HandPreviewContext,
): BuildNearReadyCue {
  if (!previewCtx) {
    return baseCue;
  }
  const sortMode: HandSortMode = previewCtx.sortMode ?? 'draw_order';
  const effectivePreviewCtx: HandPreviewContext =
    previewCtx.deckCards === undefined && effectiveDeckCards !== undefined
      ? { ...previewCtx, deckCards: effectiveDeckCards }
      : previewCtx;
  const previewEvaluator = createPreviewScoreEvaluator(
    hand,
    wicks,
    wickCatalog,
    sectCatalog,
    effectivePreviewCtx,
  );

  const handIndexById = new Map<string, number>();
  for (let i = 0; i < hand.length; i++) {
    handIndexById.set(hand[i]!.id, i);
  }
  const completedEntries = [
    ...holdCards.map((card) => ({ card, handIndex: handIndexById.get(card.id) ?? 0 })),
    { card: drawCard, handIndex: hand.length },
  ];
  completedEntries.sort((a, b) =>
    compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
  );
  const completedCards = completedEntries.map((entry) => entry.card);
  const targetEval = evaluateHand(completedCards, evalOptions);
  const targetRes = previewEvaluator.scoreCandidate(targetEval);
  const expectedTargetScore = targetRes.finalScore * (1 + targetRes.extraCasts);
  const mashReferenceScore = computeNearReadyMashReferenceScore(
    hand,
    details,
    evalOptions,
    previewEvaluator.scoreCandidate,
    sortMode,
  );
  const payoffRatioVsMash =
    mashReferenceScore > 0 && expectedTargetScore > mashReferenceScore
      ? Number((expectedTargetScore / mashReferenceScore).toFixed(1))
      : undefined;

  return {
    ...baseCue,
    expectedTargetScore,
    mashReferenceScore,
    ...(payoffRatioVsMash !== undefined ? { payoffRatioVsMash } : {}),
  };
}

/**
 * 构筑「差 1 张听牌」守牌提示计算器（纯函数，完全尊重规则改写灯芯与牌库余张死听过滤）：
 * 仅在当前构筑主力大牌尚未凑齐、但手牌已出现「差 1 张成型」的听牌结构时返回核心保留牌 ID、
 * 牌库余张听口数（传入 deckCards 时扣除当前手牌并自动过滤 0 张死听）与一键「保核过牌」杂牌列表，
 * 传入可选 `previewCtx` 时进一步无副作用实算听成预期单发分与相对立即乱按基准分的倍差，
 * 引导不同构筑留不同核心牌、甩杂牌过牌，避免乱按拆散听牌。
 */
export function computeBuildNearReadyCue(
  hand: readonly Card[],
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
  deckCards?: readonly Card[],
  previewCtx?: HandPreviewContext,
): BuildNearReadyCue | null {
  if (wicks.length === 0 || hand.length < 3) {
    return null;
  }
  const details = deriveBuildTargetDetails(wicks, wickCatalog, sectCatalog);
  if (!details || details.rules.length === 0) {
    return null;
  }

  const evalOptions = collectHandEvalOptions(wicks, wickCatalog);
  // 若主力规则大牌已经凑齐，无需听牌提示（仅校验规则主力大牌，避免与伴弃兜底互相抢占）
  if (findRuleMatchedBuildReadyCandidate(hand, details, evalOptions, 'draw_order') !== null) {
    return null;
  }

  const { profile, rules } = details;
  const effectiveDeckCards = deckCards ?? previewCtx?.deckCards;
  const handIdSet = new Set<string>(hand.map((c) => c.id));
  const remainingDeck: readonly Card[] | null =
    effectiveDeckCards !== undefined
      ? effectiveDeckCards.filter((c) => !handIdSet.has(c.id))
      : null;

  const targetFusions = new Set<FusionType>();
  for (const r of rules) {
    if (r.fusionTypes) {
      for (const ft of r.fusionTypes) targetFusions.add(ft);
    }
  }

  const pickBestCardFromList = (
    cards: readonly Card[],
    branchBoundEls: ReadonlySet<ElementType>,
  ): Card => {
    let best = cards[0]!;
    let bestWeight = -1;
    for (const c of cards) {
      const w =
        (branchBoundEls.has(c.element) ? 100 : 0) +
        (c.seal !== 'none' ? 25 : 0) +
        c.rank;
      if (w > bestWeight) {
        bestWeight = w;
        best = c;
      }
    }
    return best;
  };

  // 1. 同素构筑（霜门 / 断桥雪 / 冰裂）：差 1 张同元素牌凑同素
  if (profile.targetHandTypes.includes('flush')) {
    const flushMin = Math.min(MAX_CAST_CARDS, Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5)));
    const flushNeed = flushMin - 1;
    const flushRules = rules.filter((r) => r.handTypes.has('flush'));
    const flushAllowsAnyElement = flushRules.some((r) => r.boundElement === null);
    const flushBoundEls = new Set<ElementType>();
    for (const r of flushRules) {
      if (r.boundElement) flushBoundEls.add(r.boundElement);
    }
    if (flushRules.length > 0 && flushNeed >= 2) {
      const byEl = new Map<ElementType, Card[]>();
      for (const c of hand) {
        const arr = byEl.get(c.element) ?? [];
        arr.push(c);
        byEl.set(c.element, arr);
      }
      let bestEl: ElementType | null = null;
      let bestCards: Card[] | null = null;
      let bestOutCount: number | undefined;
      let bestScore = -1;
      for (const [el, list] of byEl.entries()) {
        if (list.length !== flushNeed) continue;
        if (!flushAllowsAnyElement && flushBoundEls.size > 0 && !flushBoundEls.has(el)) continue;
        let outCount: number | undefined;
        if (remainingDeck !== null) {
          outCount = 0;
          for (let k = 0; k < remainingDeck.length; k++) {
            if (remainingDeck[k]!.element === el) outCount += 1;
          }
          if (outCount === 0) continue;
        }
        const rankSum = list.reduce((s, c) => s + c.rank + (c.seal !== 'none' ? 5 : 0), 0);
        const score = (flushBoundEls.has(el) ? 500 : 0) + (outCount ?? 0) * 15 + rankSum;
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
          bestCards = list;
          bestOutCount = outCount;
        }
      }
      if (bestEl && bestCards) {
        const holdCardIds = bestCards.map((c) => c.id);
        const cycleBoundEls = new Set<ElementType>(flushBoundEls);
        cycleBoundEls.add(bestEl);
        const baseCue: BuildNearReadyCue = {
          buildBadge: profile.summaryBadge,
          targetHandName: '同元素',
          missingSummary: `差 1 张${ELEMENT_META[bestEl].name}牌凑【同元素】`,
          holdCardIds,
          cycleHint: '留「留」标牌，甩杂牌过牌',
          ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
          cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdCardIds, cycleBoundEls, evalOptions),
        };
        if (!previewCtx) {
          return baseCue;
        }
        const matchingOuts = remainingDeck
          ? remainingDeck.filter((dc) => dc.element === bestEl)
          : [];
        // [RT13-P2-1] 优先过滤落入纯同素的真活张，避免 [f6,f6,f6,f2] 抽 f6 意外变四条导致同素预估暴跌
        const pureFlushOuts = matchingOuts.filter(
          (dc) => evaluateHand([...bestCards, dc], evalOptions).handType === 'flush',
        );
        const representativeOuts = pureFlushOuts.length > 0 ? pureFlushOuts : matchingOuts;
        const drawCard =
          representativeOuts.length > 0
            ? pickMedianRepresentativeOut(representativeOuts)
            : createSyntheticFlushDrawCard(bestCards, bestEl, evalOptions);
        return attachNearReadyPayoff(
          baseCue,
          hand,
          bestCards,
          drawCard,
          details,
          wicks,
          wickCatalog,
          sectCatalog,
          evalOptions,
          effectiveDeckCards,
          previewCtx,
        );
      }
    }
  }

  // 2. 顺子构筑（雷门 / 步雷诀 / 跳电弧 / 天鼓芯）：差 1 张顺子牌（含卡张听牌、跳顺与按规则隔离的绑定元素）
  if (profile.targetHandTypes.includes('straight')) {
    const targetLen = Math.min(
      MAX_CAST_CARDS,
      Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5)),
    );
    const needLen = targetLen - 1;
    const maxGap = Math.max(0, Math.floor(evalOptions.straightMaxGap ?? 0));
    const maxWindowSpan = (targetLen - 1) * (1 + maxGap);
    const straightRules = rules.filter((r) => r.handTypes.has('straight'));
    const straightAllowsAnyElement = straightRules.some((r) => r.boundElement === null);
    const straightBoundEls = new Set<ElementType>();
    for (const r of straightRules) {
      if (r.boundElement) straightBoundEls.add(r.boundElement);
    }

    const byRank = new Map<number, Card[]>();
    for (const c of hand) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
    const uniqueRanks = [...byRank.keys()].sort((a, b) => a - b);
    // 守卫：若手里已凑齐完整连号顺子（仅缺门派绑定元素），绝不误报「差 1 张连号牌」与选牌提示互搏
    const hasFullRankStraight = findRankChains(uniqueRanks, targetLen, maxGap).length > 0;
    if (straightRules.length > 0 && needLen >= 2 && !hasFullRankStraight && uniqueRanks.length >= needLen) {
      let bestRanks: number[] | null = null;
      let bestNeededRanks: Set<number> | null = null;
      let bestBoundHit = 0;
      let bestRequiresBoundEl = false;
      let bestOutCount: number | undefined;
      let bestScore = -1;
      for (let i = 0; i <= uniqueRanks.length - needLen; i++) {
        const slice = uniqueRanks.slice(i, i + needLen);
        const span = slice[slice.length - 1]! - slice[0]!;
        if (span > maxWindowSpan) continue;
        const neededRanks = computeStraightNeededRanks(slice, targetLen, maxGap);
        if (neededRanks.size === 0) continue;

        const boundHit = slice.reduce(
          (acc, r) =>
            acc + (byRank.get(r)!.some((c) => straightBoundEls.has(c.element)) ? 1 : 0),
          0,
        );
        const requiresBoundElForOut =
          !straightAllowsAnyElement && straightBoundEls.size > 0 && boundHit === 0;
        let outCount: number | undefined;
        if (remainingDeck !== null) {
          outCount = 0;
          for (let k = 0; k < remainingDeck.length; k++) {
            const dc = remainingDeck[k]!;
            if (
              neededRanks.has(dc.rank) &&
              (!requiresBoundElForOut || straightBoundEls.has(dc.element))
            ) {
              outCount += 1;
            }
          }
          if (outCount === 0) continue;
        }
        const openEndedBonus = neededRanks.size >= 2 ? 40 : 0;
        const score =
          openEndedBonus + boundHit * 20 + (outCount ?? 0) * 15 + slice[slice.length - 1]!;
        if (score > bestScore) {
          bestScore = score;
          bestRanks = slice;
          bestNeededRanks = neededRanks;
          bestBoundHit = boundHit;
          bestRequiresBoundEl = requiresBoundElForOut;
          bestOutCount = outCount;
        }
      }
      if (bestRanks && bestNeededRanks) {
        const holdCards = bestRanks.map((r) =>
          pickBestCardFromList(byRank.get(r)!, straightBoundEls),
        );
        const holdIds = holdCards.map((c) => c.id);
        const needSpecificEl =
          !straightAllowsAnyElement && straightBoundEls.size > 0 && bestBoundHit === 0
            ? [...straightBoundEls][0]!
            : null;
        const baseCue: BuildNearReadyCue = {
          buildBadge: profile.summaryBadge,
          targetHandName: '顺子',
          missingSummary: needSpecificEl
            ? `差 1 张${ELEMENT_META[needSpecificEl].name}牌连号凑【顺子】`
            : '差 1 张连号牌凑【顺子】',
          holdCardIds: holdIds,
          cycleHint: '留「留」标牌，甩杂牌过牌',
          ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
          cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdIds, straightBoundEls, evalOptions),
        };
        if (!previewCtx) {
          return baseCue;
        }
        const matchingOuts = remainingDeck
          ? remainingDeck.filter(
              (dc) =>
                bestNeededRanks!.has(dc.rank) &&
                (!bestRequiresBoundEl || straightBoundEls.has(dc.element)),
            )
          : [];
        // [RT13-P2-1] 优先过滤落入纯顺子的真活张，避免 [f4,f5,f6,f7] 抽 f8 意外升同顺导致预估失真
        const pureStraightOuts = matchingOuts.filter(
          (dc) => evaluateHand([...holdCards, dc], evalOptions).handType === 'straight',
        );
        const representativeOuts = pureStraightOuts.length > 0 ? pureStraightOuts : matchingOuts;
        const drawCard =
          representativeOuts.length > 0
            ? pickMedianRepresentativeOut(representativeOuts)
            : createSyntheticStraightDrawCard(holdCards, bestNeededRanks, needSpecificEl);
        return attachNearReadyPayoff(
          baseCue,
          hand,
          holdCards,
          drawCard,
          details,
          wicks,
          wickCatalog,
          sectCatalog,
          evalOptions,
          effectiveDeckCards,
          previewCtx,
        );
      }
    }
  }

  // 3. 三条 / 葫芦 / 重牌系构筑（影门 / 暗针 / 纸面具 / 判官剪 / 双响）：按规则隔离绑定元素并剔除死听
  if (
    profile.targetHandTypes.includes('three_of_a_kind') ||
    profile.targetHandTypes.includes('full_house')
  ) {
    const byRank = new Map<number, Card[]>();
    for (const c of hand) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
    // 守卫：若手里已凑齐任意三条（仅缺门派绑定元素），绝不反向诱导去凑另一组低点对子
    const hasExistingTriple = [...byRank.values()].some((list) => list.length >= 3);

    // 3a. 葫芦听牌：仅当存在显式非融合 full_house 规则且手里已有两组对子时触发
    if (profile.targetHandTypes.includes('full_house') && !hasExistingTriple) {
      const fhRules = rules.filter((r) => r.handTypes.has('full_house'));
      const fhAllowsAnyElement = fhRules.some((r) => r.boundElement === null);
      const fhBoundEls = new Set<ElementType>();
      for (const r of fhRules) {
        if (r.boundElement) fhBoundEls.add(r.boundElement);
      }
      const pairEntries = [...byRank.entries()].filter(([, list]) => list.length === 2);
      if (fhRules.length > 0 && pairEntries.length >= 2) {
        let bestPairRanks: readonly [number, number] | null = null;
        let bestCards4: Card[] | null = null;
        let bestHasBound = false;
        let bestOutCount: number | undefined;
        let bestScore = -1;
        for (let i = 0; i < pairEntries.length; i++) {
          const [rA, listA] = pairEntries[i]!;
          for (let j = i + 1; j < pairEntries.length; j++) {
            const [rB, listB] = pairEntries[j]!;
            const cards4 = [...listA, ...listB];
            const hasBound = cards4.some((c) => fhBoundEls.has(c.element));
            const requiresBoundElForOut =
              !fhAllowsAnyElement && fhBoundEls.size > 0 && !hasBound;
            let outCount: number | undefined;
            if (remainingDeck !== null) {
              outCount = 0;
              for (let k = 0; k < remainingDeck.length; k++) {
                const dc = remainingDeck[k]!;
                if (
                  (dc.rank === rA || dc.rank === rB) &&
                  (!requiresBoundElForOut || fhBoundEls.has(dc.element))
                ) {
                  outCount += 1;
                }
              }
              if (outCount === 0) continue;
            }
            const score = (hasBound ? 200 : 0) + (outCount ?? 0) * 15 + rA + rB;
            if (score > bestScore) {
              bestScore = score;
              bestPairRanks = rA >= rB ? [rA, rB] : [rB, rA];
              bestCards4 = cards4;
              bestHasBound = hasBound;
              bestOutCount = outCount;
            }
          }
        }
        if (bestPairRanks && bestCards4) {
          const needSpecificEl =
            !fhAllowsAnyElement && fhBoundEls.size > 0 && !bestHasBound
              ? [...fhBoundEls][0]!
              : null;
          const holdCardIds = bestCards4.map((c) => c.id);
          const baseCue: BuildNearReadyCue = {
            buildBadge: profile.summaryBadge,
            targetHandName: '葫芦',
            missingSummary: needSpecificEl
              ? `差 1 张「${ELEMENT_META[needSpecificEl].name}${bestPairRanks[0]}/${bestPairRanks[1]}」凑【葫芦】`
              : `差 1 张「${bestPairRanks[0]}/${bestPairRanks[1]}点」凑【葫芦】`,
            holdCardIds,
            cycleHint: '留「留」标牌，甩杂牌过牌',
            ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
            cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdCardIds, fhBoundEls, evalOptions),
          };
          if (!previewCtx) {
            return baseCue;
          }
          const requiresBoundElForOut =
            !fhAllowsAnyElement && fhBoundEls.size > 0 && !bestHasBound;
          const matchingOuts = remainingDeck
            ? remainingDeck.filter(
                (dc) =>
                  (dc.rank === bestPairRanks![0] || dc.rank === bestPairRanks![1]) &&
                  (!requiresBoundElForOut || fhBoundEls.has(dc.element)),
              )
            : [];
          const drawCard =
            matchingOuts.length > 0
              ? pickMedianRepresentativeOut(matchingOuts)
              : createSyntheticNearDrawCard(
                  bestPairRanks[1] as Card['rank'],
                  pickNonFlushElement(bestCards4, needSpecificEl),
                );
          return attachNearReadyPayoff(
            baseCue,
            hand,
            bestCards4,
            drawCard,
            details,
            wicks,
            wickCatalog,
            sectCatalog,
            evalOptions,
            effectiveDeckCards,
            previewCtx,
          );
        }
      }
    }

    // 3b. 三条听牌：手里已有对子差 1 张同点凑三条
    if (profile.targetHandTypes.includes('three_of_a_kind') && !hasExistingTriple) {
      const tripleRules = rules.filter((r) => r.handTypes.has('three_of_a_kind'));
      const tripleAllowsAnyElement = tripleRules.some((r) => r.boundElement === null);
      const tripleBoundEls = new Set<ElementType>();
      for (const r of tripleRules) {
        if (r.boundElement) tripleBoundEls.add(r.boundElement);
      }
      let bestPairRank: number | null = null;
      let bestPairCards: Card[] | null = null;
      let bestHasBound = false;
      let bestOutCount: number | undefined;
      let bestScore = -1;
      for (const [rank, list] of byRank.entries()) {
        if (tripleRules.length === 0) break;
        if (list.length !== 2) continue;
        const hasBound = list.some((c) => tripleBoundEls.has(c.element));
        const requiresBoundElForOut =
          !tripleAllowsAnyElement && tripleBoundEls.size > 0 && !hasBound;
        let outCount: number | undefined;
        if (remainingDeck !== null) {
          outCount = 0;
          for (let k = 0; k < remainingDeck.length; k++) {
            const dc = remainingDeck[k]!;
            if (dc.rank === rank && (!requiresBoundElForOut || tripleBoundEls.has(dc.element))) {
              outCount += 1;
            }
          }
          if (outCount === 0) continue;
        }
        const score = (hasBound ? 100 : 0) + (outCount ?? 0) * 15 + rank;
        if (score > bestScore) {
          bestScore = score;
          bestPairRank = rank;
          bestPairCards = list;
          bestHasBound = hasBound;
          bestOutCount = outCount;
        }
      }
      if (bestPairRank !== null && bestPairCards) {
        const needSpecificEl =
          !tripleAllowsAnyElement && tripleBoundEls.size > 0 && !bestHasBound
            ? [...tripleBoundEls][0]!
            : null;
        const holdCardIds = bestPairCards.map((c) => c.id);
        const baseCue: BuildNearReadyCue = {
          buildBadge: profile.summaryBadge,
          targetHandName: '三条',
          missingSummary: needSpecificEl
            ? `差 1 张「${ELEMENT_META[needSpecificEl].name}${bestPairRank}」凑【三条】`
            : `差 1 张「${bestPairRank}点」凑【三条】`,
          holdCardIds,
          cycleHint: '留「留」标牌，甩杂牌过牌',
          ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
          cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdCardIds, tripleBoundEls, evalOptions),
        };
        if (!previewCtx) {
          return baseCue;
        }
        const requiresBoundElForOut =
          !tripleAllowsAnyElement && tripleBoundEls.size > 0 && !bestHasBound;
        const matchingOuts = remainingDeck
          ? remainingDeck.filter(
              (dc) =>
                dc.rank === bestPairRank &&
                (!requiresBoundElForOut || tripleBoundEls.has(dc.element)),
            )
          : [];
        const drawCard =
          matchingOuts.length > 0
            ? pickMedianRepresentativeOut(matchingOuts)
            : createSyntheticNearDrawCard(
                bestPairRank as Card['rank'],
                pickNonFlushElement(bestPairCards, needSpecificEl),
              );
        return attachNearReadyPayoff(
          baseCue,
          hand,
          bestPairCards,
          drawCard,
          details,
          wicks,
          wickCatalog,
          sectCatalog,
          evalOptions,
          effectiveDeckCards,
          previewCtx,
        );
      }
    }

    // 3c. 纯葫芦/双响构筑（不推三条）手持三条 + 单牌：补 1 张同点单牌凑葫芦
    if (
      profile.targetHandTypes.includes('full_house') &&
      !profile.targetHandTypes.includes('three_of_a_kind') &&
      hasExistingTriple
    ) {
      const fhRules = rules.filter((r) => r.handTypes.has('full_house'));
      const fhAllowsAnyElement = fhRules.some((r) => r.boundElement === null);
      const fhBoundEls = new Set<ElementType>();
      for (const r of fhRules) {
        if (r.boundElement) fhBoundEls.add(r.boundElement);
      }
      let bestTripleRank = -1;
      let bestTripleCards: Card[] | null = null;
      for (const [rank, list] of byRank.entries()) {
        if (list.length === 3 && rank > bestTripleRank) {
          bestTripleRank = rank;
          bestTripleCards = list;
        }
      }
      if (fhRules.length > 0 && bestTripleCards) {
        let bestKicker: Card | null = null;
        let bestOutCount: number | undefined;
        let bestHasBound = false;
        let bestScore = -1;
        for (const c of hand) {
          if (c.rank === bestTripleRank) continue;
          const cards4 = [...bestTripleCards, c];
          const hasBound = cards4.some((x) => fhBoundEls.has(x.element));
          const requiresBoundElForOut =
            !fhAllowsAnyElement && fhBoundEls.size > 0 && !hasBound;
          let outCount: number | undefined;
          if (remainingDeck !== null) {
            outCount = 0;
            for (let k = 0; k < remainingDeck.length; k++) {
              const dc = remainingDeck[k]!;
              if (dc.rank === c.rank && (!requiresBoundElForOut || fhBoundEls.has(dc.element))) {
                outCount += 1;
              }
            }
            if (outCount === 0) continue;
          }
          const score = (hasBound ? 100 : 0) + (outCount ?? 0) * 15 + c.rank;
          if (score > bestScore) {
            bestScore = score;
            bestKicker = c;
            bestOutCount = outCount;
            bestHasBound = hasBound;
          }
        }
        if (bestKicker) {
          const needSpecificEl =
            !fhAllowsAnyElement && fhBoundEls.size > 0 && !bestHasBound
              ? [...fhBoundEls][0]!
              : null;
          const holdCards = [...bestTripleCards, bestKicker];
          const holdCardIds = holdCards.map((c) => c.id);
          const baseCue: BuildNearReadyCue = {
            buildBadge: profile.summaryBadge,
            targetHandName: '葫芦',
            missingSummary: needSpecificEl
              ? `差 1 张「${ELEMENT_META[needSpecificEl].name}${bestKicker.rank}」凑【葫芦】`
              : `差 1 张「${bestKicker.rank}点」凑【葫芦】`,
            holdCardIds,
            cycleHint: '留「留」标牌，甩杂牌过牌',
            ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
            cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdCardIds, fhBoundEls, evalOptions),
          };
          if (!previewCtx) {
            return baseCue;
          }
          const requiresBoundElForOut =
            !fhAllowsAnyElement && fhBoundEls.size > 0 && !bestHasBound;
          const matchingOuts = remainingDeck
            ? remainingDeck.filter(
                (dc) =>
                  dc.rank === bestKicker!.rank &&
                  (!requiresBoundElForOut || fhBoundEls.has(dc.element)),
              )
            : [];
          const drawCard =
            matchingOuts.length > 0
              ? pickMedianRepresentativeOut(matchingOuts)
              : createSyntheticNearDrawCard(
                  bestKicker.rank,
                  pickNonFlushElement(holdCards, needSpecificEl),
                );
          return attachNearReadyPayoff(
            baseCue,
            hand,
            holdCards,
            drawCard,
            details,
            wicks,
            wickCatalog,
            sectCatalog,
            evalOptions,
            effectiveDeckCards,
            previewCtx,
          );
        }
      }
    }
  }

  // 4. 并蒂 / 融合构筑（2+2 双元素两对融合 / 全牌计分 2+1 融合 / 双引 1+1 对子融合）
  if (profile.requiresFusion) {
    const fusionAllowsAny = rules.some(
      (r) => r.prefersFusion && (!r.fusionTypes || r.fusionTypes.length === 0),
    );
    const byRank = new Map<number, Card[]>();
    for (const c of hand) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
    const multiRanks = [...byRank.entries()].filter(([, list]) => list.length >= 2);
    let bestHoldCards: Card[] | null = null;
    let bestHoldIds: string[] | null = null;
    let bestTargetLabel: string | null = null;
    let bestMissingRank = 0;
    let bestMissingElement: ElementType | null = null;
    let bestFusionType: FusionType | null = null;
    let bestOutCount: number | undefined;
    let bestAnyRank = false;
    let bestScore = -1;

    for (const [pairRank, rankCards] of multiRanks) {
      for (let a = 0; a < rankCards.length; a++) {
        for (let b = a + 1; b < rankCards.length; b++) {
          const c1 = rankCards[a]!;
          const c2 = rankCards[b]!;
          const sameElPair = c1.element === c2.element;

          for (const partner of hand) {
            if (partner.rank === pairRank) continue;
            let ft: FusionType | null = null;
            let neededEl: ElementType | null = null;
            if (!sameElPair) {
              // 混色对 [e1, e2] 必须搭配 partner.element ∈ {e1, e2}，补 1 张同点互补元素牌才真能凑 2+2 融合
              if (partner.element === c1.element) {
                ft = resolveFusionType(c1.element, c2.element);
                neededEl = c2.element;
              } else if (partner.element === c2.element) {
                ft = resolveFusionType(c1.element, c2.element);
                neededEl = c1.element;
              }
            } else if (partner.element !== c1.element) {
              // 同色克隆/染色对 [e1, e1] + 异色 partner(e3)：再补 1 张同色同点凑 2*e1 + 2*e3
              ft = resolveFusionType(c1.element, partner.element);
              neededEl = partner.element;
            }
            if (!ft || !neededEl) continue;
            if (!fusionAllowsAny && targetFusions.size > 0 && !targetFusions.has(ft)) continue;

            const anyRankCompletes = evalOptions.allCardsScore === true;
            if (anyRankCompletes && hand.filter((c) => c.element === neededEl).length >= 2) {
              continue;
            }
            let outCount: number | undefined;
            if (remainingDeck !== null) {
              outCount = 0;
              for (let k = 0; k < remainingDeck.length; k++) {
                const dc = remainingDeck[k]!;
                if (
                  dc.element === neededEl &&
                  (anyRankCompletes || dc.rank === partner.rank)
                ) {
                  outCount += 1;
                }
              }
              if (outCount === 0) continue;
            }

            const sealBonus =
              (c1.seal !== 'none' ? 8 : 0) +
              (c2.seal !== 'none' ? 8 : 0) +
              (partner.seal !== 'none' ? 15 : 0);
            const score =
              (targetFusions.has(ft) ? 200 : 50) +
              (!sameElPair ? 40 : 0) +
              (outCount ?? 0) * 20 +
              pairRank +
              partner.rank +
              sealBonus;
            if (score > bestScore) {
              bestScore = score;
              bestHoldCards = [c1, c2, partner];
              bestHoldIds = [c1.id, c2.id, partner.id];
              bestTargetLabel = anyRankCompletes
                ? `融合·${FUSION_META[ft].name}`
                : `两对·${FUSION_META[ft].name}`;
              bestMissingRank = partner.rank;
              bestMissingElement = neededEl;
              bestFusionType = ft;
              bestOutCount = outCount;
              bestAnyRank = anyRankCompletes;
            }
          }
        }
      }
    }

    if (bestHoldCards && bestHoldIds && bestTargetLabel && bestMissingElement && bestFusionType) {
      const fusionBoundEls = new Set<ElementType>(getFusionElementPair(bestFusionType));
      const baseCue: BuildNearReadyCue = {
        buildBadge: profile.summaryBadge,
        targetHandName: bestTargetLabel,
        missingSummary: bestAnyRank
          ? `差 1 张${ELEMENT_META[bestMissingElement].name}牌凑【${bestTargetLabel}】`
          : `差 1 张「${ELEMENT_META[bestMissingElement].name}${bestMissingRank}」凑【${bestTargetLabel}】`,
        holdCardIds: bestHoldIds,
        cycleHint: '留「留」标牌，甩杂牌过牌',
        ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
        cycleCardIds: selectSafeNearReadyCycleCardIds(hand, bestHoldIds, fusionBoundEls, evalOptions),
      };
      if (!previewCtx) {
        return baseCue;
      }
      const matchingOuts = remainingDeck
        ? remainingDeck.filter(
            (dc) =>
              dc.element === bestMissingElement && (bestAnyRank || dc.rank === bestMissingRank),
          )
        : [];
      const drawCard =
        matchingOuts.length > 0
          ? pickMedianRepresentativeOut(matchingOuts)
          : createSyntheticNearDrawCard(
              (bestAnyRank ? 5 : bestMissingRank) as Card['rank'],
              bestMissingElement,
            );
      return attachNearReadyPayoff(
        baseCue,
        hand,
        bestHoldCards,
        drawCard,
        details,
        wicks,
        wickCatalog,
        sectCatalog,
        evalOptions,
        effectiveDeckCards,
        previewCtx,
      );
    }

    // 4b. 全牌计分（泼墨全收）下 2 张 elA + 1 张 elB，补任意 1 张 elB 即可完成 2+2 融合
    if (evalOptions.allCardsScore === true) {
      const byEl = new Map<ElementType, Card[]>();
      for (const c of hand) {
        const arr = byEl.get(c.element) ?? [];
        arr.push(c);
        byEl.set(c.element, arr);
      }
      let bestAllScore = -1;
      let bestAllHoldCards: Card[] | null = null;
      let bestAllHold: string[] | null = null;
      let bestAllFt: FusionType | null = null;
      let bestAllNeededEl: ElementType | null = null;
      let bestAllOutCount: number | undefined;
      for (const [e1, e2] of ELEMENT_PAIRS) {
        const ft = resolveFusionType(e1, e2);
        if (!ft) continue;
        if (!fusionAllowsAny && targetFusions.size > 0 && !targetFusions.has(ft)) continue;
        const a1 = byEl.get(e1) ?? [];
        const a2 = byEl.get(e2) ?? [];
        // [R26-P1-2] 泼墨全收下 2+2 双元素已经凑齐融合，绝不误报差 1 张或把第 2 张核心元素牌塞入弃牌推荐
        if (a1.length >= 2 && a2.length >= 2) continue;
        const combos: readonly [readonly Card[], readonly Card[], ElementType][] = [
          [a1, a2, e2],
          [a2, a1, e1],
        ];
        for (const [major, minor, neededEl] of combos) {
          if (major.length < 2 || minor.length !== 1) continue;
          let outCount: number | undefined;
          if (remainingDeck !== null) {
            outCount = 0;
            for (let k = 0; k < remainingDeck.length; k++) {
              if (remainingDeck[k]!.element === neededEl) outCount += 1;
            }
            if (outCount === 0) continue;
          }
          const topMajor = [...major].sort((x, y) => y.rank - x.rank).slice(0, 2);
          const topMinor = [...minor].sort((x, y) => y.rank - x.rank)[0]!;
          const score =
            (targetFusions.has(ft) ? 200 : 50) +
            (outCount ?? 0) * 15 +
            topMajor[0]!.rank +
            topMajor[1]!.rank +
            topMinor.rank;
          if (score > bestAllScore) {
            bestAllScore = score;
            bestAllHoldCards = [topMajor[0]!, topMajor[1]!, topMinor];
            bestAllHold = [topMajor[0]!.id, topMajor[1]!.id, topMinor.id];
            bestAllFt = ft;
            bestAllNeededEl = neededEl;
            bestAllOutCount = outCount;
          }
        }
      }
      if (bestAllHoldCards && bestAllHold && bestAllFt && bestAllNeededEl) {
        const targetLabel = `融合·${FUSION_META[bestAllFt].name}`;
        const fusionBoundEls = new Set<ElementType>(getFusionElementPair(bestAllFt));
        const baseCue: BuildNearReadyCue = {
          buildBadge: profile.summaryBadge,
          targetHandName: targetLabel,
          missingSummary: `差 1 张${ELEMENT_META[bestAllNeededEl].name}牌凑【${targetLabel}】`,
          holdCardIds: bestAllHold,
          cycleHint: '留「留」标牌，甩杂牌过牌',
          ...(bestAllOutCount !== undefined ? { deckOutCount: bestAllOutCount } : {}),
          cycleCardIds: selectSafeNearReadyCycleCardIds(hand, bestAllHold, fusionBoundEls, evalOptions),
        };
        if (!previewCtx) {
          return baseCue;
        }
        const matchingOuts = remainingDeck
          ? remainingDeck.filter((dc) => dc.element === bestAllNeededEl)
          : [];
        const drawCard =
          matchingOuts.length > 0
            ? pickMedianRepresentativeOut(matchingOuts)
            : createSyntheticNearDrawCard(5, bestAllNeededEl);
        return attachNearReadyPayoff(
          baseCue,
          hand,
          bestAllHoldCards,
          drawCard,
          details,
          wicks,
          wickCatalog,
          sectCatalog,
          evalOptions,
          effectiveDeckCards,
          previewCtx,
        );
      }
    }

    // 4c. 双引（allowPairFusion）1+1 对子融合听牌：留 1 张核心牌等待同点异色牌
    if (evalOptions.allowPairFusion === true) {
      if (fusionAllowsAny || targetFusions.size === 0) {
        // [R26-P2-1] 单挂双引无定向融合限制时，合并全部异色同点余张（避免拆成单元素只计 1/3 听口）
        let bestAnyPairScore = -1;
        let bestAnyPairCard: Card | null = null;
        let bestAnyPairHold: string[] | null = null;
        let bestAnyPairRank = 0;
        let bestAnyPairEl: ElementType | null = null;
        let bestAnyPairOutCount: number | undefined;
        for (const c of hand) {
          let outCount: number | undefined;
          if (remainingDeck !== null) {
            outCount = 0;
            for (let k = 0; k < remainingDeck.length; k++) {
              const dc = remainingDeck[k]!;
              if (dc.rank === c.rank && dc.element !== c.element) outCount += 1;
            }
            if (outCount === 0) continue;
          }
          const score = 50 + (outCount ?? 0) * 20 + c.rank + (c.seal !== 'none' ? 10 : 0);
          if (score > bestAnyPairScore) {
            bestAnyPairScore = score;
            bestAnyPairCard = c;
            bestAnyPairHold = [c.id];
            bestAnyPairRank = c.rank;
            bestAnyPairEl = c.element;
            bestAnyPairOutCount = outCount;
          }
        }
        if (bestAnyPairCard && bestAnyPairHold && bestAnyPairEl) {
          const targetLabel = '对子·融合';
          const fusionBoundEls = new Set<ElementType>([bestAnyPairEl]);
          const baseCue: BuildNearReadyCue = {
            buildBadge: profile.summaryBadge,
            targetHandName: targetLabel,
            missingSummary: `差 1 张异色「${bestAnyPairRank}点」凑【${targetLabel}】`,
            holdCardIds: bestAnyPairHold,
            cycleHint: '留「留」标牌，甩杂牌过牌',
            ...(bestAnyPairOutCount !== undefined ? { deckOutCount: bestAnyPairOutCount } : {}),
            cycleCardIds: selectSafeNearReadyCycleCardIds(hand, bestAnyPairHold, fusionBoundEls, evalOptions),
          };
          if (!previewCtx) {
            return baseCue;
          }
          const matchingOuts = remainingDeck
            ? remainingDeck.filter(
                (dc) => dc.rank === bestAnyPairRank && dc.element !== bestAnyPairEl,
              )
            : [];
          const drawCard =
            matchingOuts.length > 0
              ? pickMedianRepresentativeOut(matchingOuts)
              : createSyntheticNearDrawCard(
                  bestAnyPairRank as Card['rank'],
                  pickNonFlushElement([bestAnyPairCard], null),
                );
          return attachNearReadyPayoff(
            baseCue,
            hand,
            [bestAnyPairCard],
            drawCard,
            details,
            wicks,
            wickCatalog,
            sectCatalog,
            evalOptions,
            effectiveDeckCards,
            previewCtx,
          );
        }
      } else {
        let bestPairScore = -1;
        let bestPairCard: Card | null = null;
        let bestPairHold: string[] | null = null;
        let bestPairFt: FusionType | null = null;
        let bestPairNeededEl: ElementType | null = null;
        let bestPairRank = 0;
        let bestPairOutCount: number | undefined;
        for (const c of hand) {
          for (const neededEl of ALL_ELEMENTS) {
            if (neededEl === c.element) continue;
            const ft = resolveFusionType(c.element, neededEl);
            if (!ft || !targetFusions.has(ft)) continue;
            let outCount: number | undefined;
            if (remainingDeck !== null) {
              outCount = 0;
              for (let k = 0; k < remainingDeck.length; k++) {
                const dc = remainingDeck[k]!;
                if (dc.element === neededEl && dc.rank === c.rank) outCount += 1;
              }
              if (outCount === 0) continue;
            }
            const score =
              (targetFusions.has(ft) ? 200 : 50) +
              (outCount ?? 0) * 20 +
              c.rank +
              (c.seal !== 'none' ? 10 : 0);
            if (score > bestPairScore) {
              bestPairScore = score;
              bestPairCard = c;
              bestPairHold = [c.id];
              bestPairFt = ft;
              bestPairNeededEl = neededEl;
              bestPairRank = c.rank;
              bestPairOutCount = outCount;
            }
          }
        }
        if (bestPairCard && bestPairHold && bestPairFt && bestPairNeededEl) {
          const targetLabel = `对子·${FUSION_META[bestPairFt].name}`;
          const fusionBoundEls = new Set<ElementType>(getFusionElementPair(bestPairFt));
          const baseCue: BuildNearReadyCue = {
            buildBadge: profile.summaryBadge,
            targetHandName: targetLabel,
            missingSummary: `差 1 张「${ELEMENT_META[bestPairNeededEl].name}${bestPairRank}」凑【${targetLabel}】`,
            holdCardIds: bestPairHold,
            cycleHint: '留「留」标牌，甩杂牌过牌',
            ...(bestPairOutCount !== undefined ? { deckOutCount: bestPairOutCount } : {}),
            cycleCardIds: selectSafeNearReadyCycleCardIds(hand, bestPairHold, fusionBoundEls, evalOptions),
          };
          if (!previewCtx) {
            return baseCue;
          }
          const matchingOuts = remainingDeck
            ? remainingDeck.filter(
                (dc) => dc.element === bestPairNeededEl && dc.rank === bestPairRank,
              )
            : [];
          const drawCard =
            matchingOuts.length > 0
              ? pickMedianRepresentativeOut(matchingOuts)
              : createSyntheticNearDrawCard(bestPairRank as Card['rank'], bestPairNeededEl);
          return attachNearReadyPayoff(
            baseCue,
            hand,
            [bestPairCard],
            drawCard,
            details,
            wicks,
            wickCatalog,
            sectCatalog,
            evalOptions,
            effectiveDeckCards,
            previewCtx,
          );
        }
      }
    }
  }

  // 5. 非融合两对构筑（余烬 / 朱砂炉 / 伴弃两对 / 双响单对听牌）：按规则隔离绑定元素并剔除死听
  // 守卫：至少 5 张手牌（留 3 张核心 + ≥2 张可甩杂牌），避免 ≤4 张短手牌时倒劝拆对子去单甩 0.3× 孤牌；
  // [RT13-P1-2] 显式伴弃核心流（燃灰窑 / 泼墨全收且无两对/重牌专精芯）下跳过两对听牌，完全让位于伴弃大散牌以杜绝点击契牌拆听互搏
  const suppressTwoPairForCompanionCore =
    hasExplicitCompanionCoreWick(wicks, wickCatalog) &&
    !hasTwoPairOrHeavyRankSpecialistWick(wicks, wickCatalog);
  if (
    !suppressTwoPairForCompanionCore &&
    !profile.requiresFusion &&
    profile.targetHandTypes.includes('two_pair') &&
    hand.length >= 5
  ) {
    const tpRules = rules.filter(
      (r) =>
        r.handTypes.has('two_pair') &&
        !r.prefersFusion &&
        (!r.fusionTypes || r.fusionTypes.length === 0),
    );
    const tpAllowsAnyElement = tpRules.some((r) => r.boundElement === null);
    const tpBoundEls = new Set<ElementType>();
    for (const r of tpRules) {
      if (r.boundElement) tpBoundEls.add(r.boundElement);
    }

    const byRank = new Map<number, Card[]>();
    for (const c of hand) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
    // 守卫：仅在无三条/四条且恰好只有 1 组对子时触发（若已有 ≥2 组对子，两对已成或仅缺绑定元素，绝不诱导再凑第 3 对）
    const hasExistingTriple = [...byRank.values()].some((list) => list.length >= 3);
    const pairEntries = [...byRank.entries()].filter(([, list]) => list.length === 2);

    if (tpRules.length > 0 && !hasExistingTriple && pairEntries.length === 1) {
      const [pairRank, pairCards] = pairEntries[0]!;
      const pairHasBound = pairCards.some((c) => tpBoundEls.has(c.element));
      let bestKicker: Card | null = null;
      let bestHasBound = false;
      let bestOutCount: number | undefined;
      let bestScore = -1;

      for (const [rank, list] of byRank.entries()) {
        if (rank === pairRank || list.length !== 1) continue;
        const kicker = list[0]!;
        const kickerIsBound = tpBoundEls.has(kicker.element);
        const hasBound = pairHasBound || kickerIsBound;
        const requiresBoundElForOut =
          !tpAllowsAnyElement && tpBoundEls.size > 0 && !hasBound;
        let outCount: number | undefined;
        if (remainingDeck !== null) {
          outCount = 0;
          for (let k = 0; k < remainingDeck.length; k++) {
            const dc = remainingDeck[k]!;
            if (dc.rank === kicker.rank && (!requiresBoundElForOut || tpBoundEls.has(dc.element))) {
              outCount += 1;
            }
          }
          if (outCount === 0) continue;
        }
        const isScoringSeal = kicker.seal !== 'none' && kicker.seal !== 'ink_seal';
        const score =
          (hasBound ? 100 : 0) +
          (kickerIsBound ? 10 : 0) +
          (outCount ?? 0) * 15 +
          (isScoringSeal ? 20 : 0) +
          kicker.rank;
        if (score > bestScore) {
          bestScore = score;
          bestKicker = kicker;
          bestHasBound = hasBound;
          bestOutCount = outCount;
        }
      }

      if (bestKicker) {
        const needSpecificEl =
          !tpAllowsAnyElement && tpBoundEls.size > 0 && !bestHasBound
            ? [...tpBoundEls][0]!
            : null;
        const holdCards = [...pairCards, bestKicker];
        const holdCardIds = holdCards.map((c) => c.id);
        const baseCue: BuildNearReadyCue = {
          buildBadge: profile.summaryBadge,
          targetHandName: '两对',
          missingSummary: needSpecificEl
            ? `差 1 张「${ELEMENT_META[needSpecificEl].name}${bestKicker.rank}」凑【两对】`
            : `差 1 张「${bestKicker.rank}点」凑【两对】`,
          holdCardIds,
          cycleHint: '留「留」标牌，甩杂牌过牌',
          ...(bestOutCount !== undefined ? { deckOutCount: bestOutCount } : {}),
          cycleCardIds: selectSafeNearReadyCycleCardIds(hand, holdCardIds, tpBoundEls, evalOptions),
        };
        if (!previewCtx) {
          return baseCue;
        }
        const requiresBoundElForOut =
          !tpAllowsAnyElement && tpBoundEls.size > 0 && !bestHasBound;
        const matchingOuts = remainingDeck
          ? remainingDeck.filter(
              (dc) =>
                dc.rank === bestKicker!.rank &&
                (!requiresBoundElForOut || tpBoundEls.has(dc.element)),
            )
          : [];
        const drawCard =
          matchingOuts.length > 0
            ? pickMedianRepresentativeOut(matchingOuts)
            : createSyntheticNearDrawCard(
                bestKicker.rank,
                pickNonFlushElement(holdCards, needSpecificEl),
              );
        return attachNearReadyPayoff(
          baseCue,
          hand,
          holdCards,
          drawCard,
          details,
          wicks,
          wickCatalog,
          sectCatalog,
          evalOptions,
          effectiveDeckCards,
          previewCtx,
        );
      }
    }
  }

  return null;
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
 * 阵图师实时引阵回响预估 & 散牌保桩决策模型（纯函数，100% 单源对齐 `formation.ts` 与 `ScoringSandbox.ts`）：
 * - 严格零漂移：仅当 `walkerId === 'formation_master'` 且场上墨阵桩数 ≥ 1（夹取至 `0..maxNodes`）时返回非空；
 *   其余 6 名行者或 0 桩一律返回 `null`。
 * - 倍率真源：1/2/3 桩基线由 `computeFormationDetonateDamageMult` 动态计算（`0.28` / `0.45` / `0.72`），
 *   成牌引爆时自动叠加 `formationDetonateBonusMult`（如「三才阵芯」`+0.18` → `+90%`）并读取 `formationKeepNodes`（如「八卦走马灯」留 1 桩）。
 * - 引阵回响每手施法仅结算 1 次，绝不随 `extraCasts` 连放复乘。
 */
export function computeHandFormationPreview(
  options: HandFormationPreviewOptions,
): HandFormationPreview | null {
  if (options.walkerId !== 'formation_master') {
    return null;
  }

  const maxNodes = Math.max(1, Math.floor(DEFAULT_FORMATION_CONFIG.maxNodes));
  const rawNodes = options.activeFormationNodes ?? 0;
  const activeNodes = Number.isFinite(rawNodes)
    ? Math.max(0, Math.min(maxNodes, Math.floor(rawNodes)))
    : 0;
  if (activeNodes < 1) {
    return null;
  }

  const willDetonate = shouldHandDetonateFormation(options.handType);
  const baseDetonateMult = Number(
    computeFormationDetonateDamageMult(activeNodes, 0, DEFAULT_FORMATION_CONFIG).toFixed(4),
  );
  const rawBonus = options.bonusDetonateMult ?? 0;
  const bonusDetonateMult =
    willDetonate && Number.isFinite(rawBonus) && rawBonus > 0
      ? Number(rawBonus.toFixed(4))
      : 0;
  const detonateMult = Number(
    computeFormationDetonateDamageMult(
      activeNodes,
      bonusDetonateMult,
      DEFAULT_FORMATION_CONFIG,
    ).toFixed(4),
  );

  const fullFormation = activeNodes >= Math.max(2, maxNodes);
  const rawKeep = options.keepNodesOnDetonate ?? 0;
  const retainNodes =
    willDetonate && fullFormation && Number.isFinite(rawKeep) && rawKeep > 0
      ? Math.min(Math.floor(rawKeep), activeNodes - 1)
      : 0;

  const safeFinalScore = Number.isFinite(options.finalScore)
    ? Math.max(0, Math.round(options.finalScore))
    : 0;
  const rawExtraCasts = options.extraCasts ?? 0;
  const extraCasts =
    Number.isFinite(rawExtraCasts) && rawExtraCasts > 0 ? Math.floor(rawExtraCasts) : 0;
  const triggers = 1 + extraCasts;
  const echoScoreBonus =
    willDetonate && detonateMult > 0 ? Math.round(safeFinalScore * detonateMult) : 0;
  const equivalentTotalScore = safeFinalScore * triggers + echoScoreBonus;

  const detonatePct = Math.round(detonateMult * 100);
  const formationName = fullFormation ? `${activeNodes} 桩「三才墨阵」` : `${activeNodes} 桩墨阵`;

  let badgeText: string;
  let tooltipText: string;

  if (willDetonate) {
    const stageLabel = fullFormation ? '三才' : `${activeNodes}桩`;
    const retainSuffix = retainNodes > 0 ? `（留${retainNodes}桩）` : '';
    badgeText = `✦ 引阵·${stageLabel} +${detonatePct}%${retainSuffix}`;

    const bonusPct = Math.round(bonusDetonateMult * 100);
    const bonusNote = bonusPct > 0 ? `（含阵芯 +${bonusPct}%）` : ' ';
    const extraCastNote =
      extraCasts > 0 ? `；引阵回响每手仅结算 1 次，不随连放 ×${triggers} 复乘` : '';
    const retainNote = retainNodes > 0 ? `；引爆后保留最新 ${retainNodes} 桩快速续阵` : '';
    tooltipText = `引爆 ${formationName}，附加 +${detonatePct}%${bonusNote}同元素范围回响（+${echoScoreBonus.toLocaleString('en-US')}，折合总分约 ${equivalentTotalScore.toLocaleString('en-US')}）${extraCastNote}${retainNote}。`;
  } else {
    badgeText = `保桩·不引阵（留${activeNodes}桩）`;
    tooltipText = `散牌不会引爆场上 ${formationName}，可安心伴弃换牌并保留全部 ${activeNodes} 桩；凑出对子及以上成牌即可引阵爆发至少 +${detonatePct}% 范围回响！`;
  }

  return {
    willDetonate,
    activeNodes,
    detonateMult,
    baseDetonateMult,
    bonusDetonateMult,
    retainNodes,
    echoScoreBonus,
    equivalentTotalScore,
    badgeText,
    tooltipText,
  };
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

  const sortMode: HandSortMode = ctx.sortMode ?? 'draw_order';
  const seen = new Set<number>();
  const playedEntries: { readonly card: Card; readonly handIndex: number }[] = [];
  for (const idx of selectedHandIndices) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length || seen.has(idx)) continue;
    seen.add(idx);
    playedEntries.push({ card: hand[idx]!, handIndex: idx });
    if (playedEntries.length >= MAX_CAST_CARDS) break;
  }

  if (playedEntries.length === 0) {
    return null;
  }

  if (sortMode !== 'draw_order') {
    playedEntries.sort((a, b) =>
      compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, sortMode),
    );
  }
  const playedCards = playedEntries.map((entry) => entry.card);

  const heldCards = hand.filter((_, idx) => !seen.has(idx));
  const evalOptions = collectHandEvalOptions(wicks, wickCatalog);
  const evaluation = evaluateHand(playedCards, evalOptions);
  const handStats = HAND_BASE_STATS[evaluation.handType];
  const sectCounts = countEquippedSects(wicks, wickCatalog);
  const miscTier5Bonus =
    sectCounts.misc >= 5 &&
    (sectCatalog.misc?.tiers.some((t) => t.requiredCount === 5) ?? false)
      ? 1
      : 0;
  const resolvedLevel = resolveEffectiveManualLevel(evaluation.handType, ctx.manualLevels);
  const level = resolvedLevel.effectiveLevel + miscTier5Bonus;
  const levelInheritanceFields = {
    ...(resolvedLevel.inheritedFrom !== null
      ? {
          ownLevel: resolvedLevel.ownLevel,
          inheritedFrom: resolvedLevel.inheritedFrom,
          inheritedLevel: resolvedLevel.effectiveLevel,
        }
      : {}),
    ...(miscTier5Bonus > 0 ? { tempLevelBonus: miscTier5Bonus } : {}),
  };

  const spellCoefficient =
    evaluation.fusionType !== null
      ? FUSION_META[evaluation.fusionType].spellMultiplier
      : ELEMENT_META[evaluation.primaryElement].spellMultiplier;

  const { scoreWithHeld, scoreCandidate } = createPreviewScoreEvaluator(
    hand,
    wicks,
    wickCatalog,
    sectCatalog,
    ctx,
  );
  const scoringResult = scoreWithHeld(evaluation, heldCards, spellCoefficient);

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
  const slotTriggers = collectSlotWickTriggerAggregates(wicks, scoringResult.steps, wickCatalog);
  const positiveSlotTriggers = slotTriggers.filter((entry) => entry.isPositive);
  const hasPositiveEquippedWickTrigger = positiveSlotTriggers.length > 0;
  let triggeredWickSummary: string | null = null;
  if (positiveSlotTriggers.length > 0) {
    let bestTrigger = positiveSlotTriggers[0]!;
    for (let i = 1; i < positiveSlotTriggers.length; i++) {
      if (positiveSlotTriggers[i]!.impactScore > bestTrigger.impactScore) {
        bestTrigger = positiveSlotTriggers[i]!;
      }
    }
    const bestName = bestTrigger.def?.name ?? bestTrigger.wick.id;
    triggeredWickSummary =
      positiveSlotTriggers.length >= 2
        ? `${bestName} ${bestTrigger.badgeText} 等${positiveSlotTriggers.length}枚`
        : `${bestName} ${bestTrigger.badgeText}`;
  }
  const buildDetails = deriveBuildTargetDetails(wicks, wickCatalog, sectCatalog);
  const buildTargetSummary = buildDetails ? buildDetails.profile.targetLabel : null;

  const isMashHighCard =
    evaluation.handType === 'high_card' && handPowerMult < 1 && buildSynergyLabels.length === 0;
  const isEarlySingleWickBuild = !buildDetails?.hasActiveSectSpecialty && wicks.length === 1;
  // [R26-P1-3] 解耦「核心构筑命中」与「单芯灰底失配豁免」：单芯通用触发豁免灰底失配，但不豁免拆听牌警报
  const hitsBuildCore =
    buildDetails !== null &&
    (buildSynergyLabels.length > 0 ||
      matchesAnyPreferredRule(evaluation, buildDetails.rules) ||
      (buildDetails.profile.prefersCompanionDiscard &&
        evaluation.handType === 'high_card' &&
        evaluation.playedCards.length >= 3));
  const hitsActiveBuild =
    hitsBuildCore ||
    (buildDetails !== null &&
      isEarlySingleWickBuild &&
      evaluation.handType !== 'high_card' &&
      hasPositiveEquippedWickTrigger);

  const currentEffectiveOutput = scoringResult.finalScore * (1 + scoringResult.extraCasts);
  const currentEffectiveDamage = scoringResult.spellDamage * (1 + scoringResult.extraCasts);

  let betterHandHint: BetterHandHint | null = null;
  let isBuildMismatch = false;
  let breaksNearReadyDraw: string | null = null;
  let nearReadyHoldCardIds: readonly string[] | undefined;
  let nearReadyCycleCardIds: readonly string[] | undefined;
  let nearReadyDeckOutCount: number | undefined;
  let nearReadyExpectedTargetScore: number | undefined;
  let nearReadyPayoffRatioVsMash: number | undefined;

  if (isMashHighCard) {
    const nearReady =
      buildDetails !== null
        ? computeBuildNearReadyCue(hand, wicks, wickCatalog, sectCatalog, ctx.deckCards, ctx)
        : null;
    const bestCand = findBestHandCandidate(
      hand,
      evalOptions,
      handPowerMult,
      buildDetails?.rules ?? [],
      effectiveCurrentPower,
      {
        preferMatchingRules: true,
        scoreCandidate,
        sortMode,
      },
    );
    const holdSet = nearReady ? new Set(nearReady.holdCardIds) : null;
    // [R26-P1-1] 对偶听牌守卫：处于构筑差 1 张听牌时，凡属于 shouldYieldToNearReadyDraw 的非构筑中低阶牌型
    // 一律不反向推荐改选，确保点击「保核过牌」后零乒乓且完整保留「✓ 保核过牌」与「留」标。
    const suppressForNearReady = Boolean(
      nearReady &&
        buildDetails &&
        bestCand &&
        holdSet !== null &&
        shouldYieldToNearReadyDraw(bestCand.evaluation, buildDetails, holdSet),
    );
    if (bestCand && !suppressForNearReady) {
      const bestScoring = bestCand.scoringResult ?? scoreCandidate(bestCand.evaluation);
      const bestEffectiveOutput = bestScoring.finalScore * (1 + bestScoring.extraCasts);
      const estimatedBestScore = bestScoring.finalScore;
      const scoreRatioVsCurrent = Number(
        (bestEffectiveOutput / Math.max(1, currentEffectiveOutput)).toFixed(1),
      );
      betterHandHint = {
        ...bestCand.hint,
        estimatedBestScore,
        estimatedBestExtraCasts: bestScoring.extraCasts,
        estimatedBestEffectiveScore: bestEffectiveOutput,
        scoreRatioVsCurrent,
      };
    }
    if (nearReady && betterHandHint === null && holdSet !== null) {
      nearReadyHoldCardIds = nearReady.holdCardIds;
      nearReadyCycleCardIds = nearReady.cycleCardIds;
      nearReadyDeckOutCount = nearReady.deckOutCount;
      nearReadyExpectedTargetScore = nearReady.expectedTargetScore;
      const mashDenom = Math.max(nearReady.mashReferenceScore ?? 0, currentEffectiveOutput);
      nearReadyPayoffRatioVsMash =
        nearReady.expectedTargetScore !== undefined &&
        mashDenom > 0 &&
        nearReady.expectedTargetScore > mashDenom
          ? Number((nearReady.expectedTargetScore / mashDenom).toFixed(1))
          : undefined;
      if (playedCards.some((c) => holdSet.has(c.id))) {
        breaksNearReadyDraw = nearReady.targetHandName;
      }
    }
  } else if (buildDetails !== null && !hitsActiveBuild && buildDetails.rules.length > 0) {
    const bestBuildCand = findBestHandCandidate(
      hand,
      evalOptions,
      handPowerMult,
      buildDetails.rules,
      effectiveCurrentPower,
      {
        onlyMatchingRules: true,
        requireBigHand: true,
        allowFusionPair: buildDetails.profile.requiresFusion,
        scoreCandidate,
        sortMode,
      },
    );
    if (bestBuildCand) {
      const bestScoring = bestBuildCand.scoringResult ?? scoreCandidate(bestBuildCand.evaluation);
      const bestEffectiveOutput = bestScoring.finalScore * (1 + bestScoring.extraCasts);
      const bestEffectiveDamage = bestScoring.spellDamage * (1 + bestScoring.extraCasts);
      if (
        bestEffectiveOutput > currentEffectiveOutput &&
        bestEffectiveDamage > currentEffectiveDamage
      ) {
        isBuildMismatch = true;
        const estimatedBestScore = bestScoring.finalScore;
        const scoreRatioVsCurrent = Number(
          (bestEffectiveOutput / Math.max(1, currentEffectiveOutput)).toFixed(1),
        );
        betterHandHint = {
          ...bestBuildCand.hint,
          estimatedBestScore,
          estimatedBestExtraCasts: bestScoring.extraCasts,
          estimatedBestEffectiveScore: bestEffectiveOutput,
          scoreRatioVsCurrent,
        };
      }
    }
  }

  // 已选合法牌（如 handPowerMult >= 1）但手里仍有实算总伤高出 >= 15% 的蜡封/高诀谱更优打法时给出优化提示
  // （严格尊重听牌防拆牌守卫 shouldYieldToNearReadyDraw，且已选最优时必为 null，零死循环/零乒乓）
  if (!isMashHighCard && betterHandHint === null && handPowerMult >= 1) {
    const bestOptCand = findBestHandCandidate(
      hand,
      evalOptions,
      0,
      buildDetails?.rules ?? [],
      effectiveCurrentPower,
      {
        allowWhenPowerAtLeastOne: true,
        scoreCandidate,
        sortMode,
      },
    );
    if (bestOptCand && !hasSameCardIdSet(bestOptCand.evaluation.playedCards, playedCards)) {
      const bestScoring = bestOptCand.scoringResult ?? scoreCandidate(bestOptCand.evaluation);
      const bestEffectiveDamage = bestScoring.spellDamage * (1 + bestScoring.extraCasts);
      if (bestEffectiveDamage * 100 >= currentEffectiveDamage * 115) {
        let suppressOptForNearReady = false;
        if (buildDetails !== null && buildDetails.rules.length > 0) {
          const nearReady = computeBuildNearReadyCue(
            hand,
            wicks,
            wickCatalog,
            sectCatalog,
            ctx.deckCards,
          );
          if (nearReady) {
            suppressOptForNearReady = shouldYieldToNearReadyDraw(
              bestOptCand.evaluation,
              buildDetails,
              new Set(nearReady.holdCardIds),
            );
          }
        }
        if (!suppressOptForNearReady) {
          const bestEffectiveOutput = bestScoring.finalScore * (1 + bestScoring.extraCasts);
          const scoreRatioVsCurrent = Number(
            (bestEffectiveOutput / Math.max(1, currentEffectiveOutput)).toFixed(1),
          );
          const spellDamageRatio = Number(
            (bestEffectiveDamage / Math.max(1, currentEffectiveDamage)).toFixed(2),
          );
          const recommendedSpellMultiplier =
            bestOptCand.evaluation.fusionType !== null
              ? FUSION_META[bestOptCand.evaluation.fusionType].spellMultiplier
              : ELEMENT_META[bestOptCand.evaluation.primaryElement].spellMultiplier;
          betterHandHint = {
            ...bestOptCand.hint,
            estimatedBestScore: bestScoring.finalScore,
            estimatedBestExtraCasts: bestScoring.extraCasts,
            estimatedBestEffectiveScore: bestEffectiveOutput,
            scoreRatioVsCurrent,
            estimatedBestEffectiveSpellDamage: bestEffectiveDamage,
            spellDamageRatio,
            recommendedSpellMultiplier,
          };
        }
      }
    }
  }

  // [R26-P1-1 & P1-3] 非构筑成牌拆听守卫（覆盖多芯与单芯早期构筑，且严格与 suppressForNearReady 对偶）
  if (
    !isMashHighCard &&
    betterHandHint === null &&
    buildDetails !== null &&
    !hitsBuildCore &&
    buildDetails.rules.length > 0
  ) {
    const nearReady = computeBuildNearReadyCue(
      hand,
      wicks,
      wickCatalog,
      sectCatalog,
      ctx.deckCards,
      ctx,
    );
    if (nearReady) {
      const holdSet = new Set(nearReady.holdCardIds);
      if (shouldYieldToNearReadyDraw(evaluation, buildDetails, holdSet)) {
        nearReadyHoldCardIds = nearReady.holdCardIds;
        nearReadyCycleCardIds = nearReady.cycleCardIds;
        nearReadyDeckOutCount = nearReady.deckOutCount;
        nearReadyExpectedTargetScore = nearReady.expectedTargetScore;
        const mashDenom = Math.max(nearReady.mashReferenceScore ?? 0, currentEffectiveOutput);
        nearReadyPayoffRatioVsMash =
          nearReady.expectedTargetScore !== undefined &&
          mashDenom > 0 &&
          nearReady.expectedTargetScore > mashDenom
            ? Number((nearReady.expectedTargetScore / mashDenom).toFixed(1))
            : undefined;
        if (playedCards.some((c) => holdSet.has(c.id))) {
          breaksNearReadyDraw = nearReady.targetHandName;
        }
      }
    }
  }

  const scoringCardIds = evaluation.scoringCards.map((c) => c.id);
  const nonScoringCardIds = evaluation.nonScoringCards.map((c) => c.id);
  const inkSealDiscardCardIds = evaluation.nonScoringCards
    .filter((c) => c.seal === 'ink_seal')
    .map((c) => c.id);
  const canGlazeShatter =
    ctx.deckCards === undefined || ctx.deckCards.length > MIN_DECK_SIZE_FOR_GLAZE_SHATTER;
  const hasGlazeRisk =
    canGlazeShatter && evaluation.scoringCards.some((c) => c.seal === 'glaze');

  const estimatedMultDisplay = Number(scoringResult.finalMult.toFixed(2));
  const extraCastHeadlineSuffix =
    scoringResult.extraCasts > 0
      ? ` ×${1 + scoringResult.extraCasts}连放（总 ≈ ${scoringResult.finalScore * (1 + scoringResult.extraCasts)}）`
      : '';
  const previewHeadline = `${handStats.name} · 筹码 ${scoringResult.finalChips} × 倍率 ${estimatedMultDisplay} ≈ ${scoringResult.finalScore}${extraCastHeadlineSuffix}`;
  const formationPreview = computeHandFormationPreview({
    walkerId: ctx.walkerId,
    handType: evaluation.handType,
    activeFormationNodes: ctx.activeFormationNodes,
    finalScore: scoringResult.finalScore,
    extraCasts: scoringResult.extraCasts,
    bonusDetonateMult: scoringResult.spellModifiers.formationDetonateBonusMult,
    keepNodesOnDetonate: scoringResult.spellModifiers.formationKeepNodes,
  });

  if (evaluation.fusionType !== null) {
    const fusion = FUSION_META[evaluation.fusionType];
    return {
      evaluation,
      scoringResult,
      handType: evaluation.handType,
      handName: handStats.name,
      handShortName: handStats.shortName,
      level,
      ...levelInheritanceFields,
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
      triggeredWickSummary,
      betterHandHint,
      isBuildMismatch,
      buildTargetSummary,
      breaksNearReadyDraw,
      ...(nearReadyHoldCardIds ? { nearReadyHoldCardIds } : {}),
      ...(nearReadyCycleCardIds ? { nearReadyCycleCardIds } : {}),
      ...(nearReadyDeckOutCount !== undefined ? { nearReadyDeckOutCount } : {}),
      ...(nearReadyExpectedTargetScore !== undefined ? { nearReadyExpectedTargetScore } : {}),
      ...(nearReadyPayoffRatioVsMash !== undefined ? { nearReadyPayoffRatioVsMash } : {}),
      previewHeadline,
      extraCasts: scoringResult.extraCasts,
      formationPreview,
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
    ...levelInheritanceFields,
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
    triggeredWickSummary,
    betterHandHint,
    isBuildMismatch,
    buildTargetSummary,
    breaksNearReadyDraw,
    ...(nearReadyHoldCardIds ? { nearReadyHoldCardIds } : {}),
    ...(nearReadyCycleCardIds ? { nearReadyCycleCardIds } : {}),
    ...(nearReadyDeckOutCount !== undefined ? { nearReadyDeckOutCount } : {}),
    ...(nearReadyExpectedTargetScore !== undefined ? { nearReadyExpectedTargetScore } : {}),
    ...(nearReadyPayoffRatioVsMash !== undefined ? { nearReadyPayoffRatioVsMash } : {}),
    previewHeadline,
    extraCasts: scoringResult.extraCasts,
    formationPreview,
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
  canOverflowDraw = true,
): readonly SortedHandEntry[] {
  const selectedSet = new Set(selectedHandIndices);
  const scoringSet = new Set(preview?.scoringCardIds ?? []);
  const nonScoringSet = new Set(preview?.nonScoringCardIds ?? []);
  const inkDiscardSet = new Set(preview?.inkSealDiscardCardIds ?? []);
  const isAtOrOverLimit = canOverflowDraw && hand.length >= Math.max(1, handLimit);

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
  readonly formationDetonateBonusMult?: number;
  readonly formationKeepNodes?: number;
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
  if (
    mod.formationKeepNodes !== undefined &&
    Number.isFinite(mod.formationKeepNodes) &&
    mod.formationKeepNodes > 0
  ) {
    tokens.push(`留${Math.floor(mod.formationKeepNodes)}桩`);
  }
  if (
    mod.formationDetonateBonusMult !== undefined &&
    Number.isFinite(mod.formationDetonateBonusMult) &&
    mod.formationDetonateBonusMult > 0
  ) {
    tokens.push(`引阵+${Math.round(mod.formationDetonateBonusMult * 100)}%`);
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

  const chipsDelta = step.chipsDelta ?? 0;
  const multDelta = step.multDelta ?? 0;
  const xMult = step.xMult ?? 1;
  const rawExtraCasts = (step as ExtendedScoreStep).extraCasts;
  const extraCasts =
    rawExtraCasts !== undefined && Number.isFinite(rawExtraCasts) && rawExtraCasts > 0
      ? Math.floor(rawExtraCasts)
      : 0;

  if (chipsDelta !== 0) {
    parts.push(`${chipsDelta > 0 ? '+' : ''}${chipsDelta}筹`);
    tone = chipsDelta < 0 ? 'nerf_mult' : 'chips';
  }
  if (multDelta !== 0) {
    parts.push(`${multDelta > 0 ? '+' : ''}${multDelta}倍`);
    tone = multDelta < 0 ? 'nerf_mult' : 'add_mult';
  }
  if (step.xMult !== undefined && xMult !== 1) {
    const formatted = Number(xMult.toFixed(3));
    parts.push(`×${formatted}`);
    tone = xMult < 1 ? 'nerf_mult' : 'mul_mult';
  }
  if (
    (chipsDelta < 0 || multDelta < 0 || xMult < 1) &&
    chipsDelta <= 0 &&
    multDelta <= 0 &&
    xMult <= 1
  ) {
    tone = 'nerf_mult';
  }

  if (extraCasts > 0) {
    if (parts.length === 0) {
      return { badgeText: `连放 +${extraCasts}`, tone: 'neutral' };
    }
    parts.unshift(`连放+${extraCasts}`);
    return { badgeText: parts.join(' '), tone };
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

interface ExtendedScoreStep extends ScoreStep {
  readonly wickSlotIndex?: number;
  readonly extraCasts?: number;
  readonly spellModifier?: unknown;
  readonly note?: string;
}

interface SlotWickTriggerAggregate {
  readonly slotIndex: number;
  readonly wick: WickState;
  readonly def: WickDefinition | undefined;
  readonly triggered: boolean;
  readonly isPositive: boolean;
  readonly badgeText: string;
  readonly tone: ScoreStepTone;
  readonly impactScore: number;
}

function formatCompactNonNumericWickBadge(
  wickId: string,
  triggerCount: number,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  stepNote?: string,
): string {
  const def = wickCatalog[wickId];
  const rules = def?.scoringRules;
  if (rules && rules.length > 0) {
    for (const rule of rules) {
      const hasFixedNumeric =
        (rule.addChips !== undefined && rule.addChips !== 0) ||
        (rule.addMult !== undefined && rule.addMult !== 0) ||
        (rule.mulMult !== undefined && rule.mulMult !== 1);
      if (hasFixedNumeric) continue;

      if (rule.extraCasts !== undefined && Number.isFinite(rule.extraCasts) && rule.extraCasts > 0) {
        return `连放+${Math.floor(rule.extraCasts)}`;
      }
      if (
        rule.retriggerCard !== undefined &&
        Number.isFinite(rule.retriggerCard) &&
        rule.retriggerCard > 0
      ) {
        return triggerCount > 1 ? `重触×${triggerCount}` : `重触发+${Math.floor(rule.retriggerCard)}`;
      }
      if (rule.spellModifier) {
        const mod = rule.spellModifier;
        if (
          mod.frozenTargetDamageMult !== undefined &&
          Number.isFinite(mod.frozenTargetDamageMult) &&
          mod.frozenTargetDamageMult !== 1
        ) {
          return `冻伤×${Number(mod.frozenTargetDamageMult.toFixed(2))}`;
        }
        if (mod.chainBonus !== undefined && Number.isFinite(mod.chainBonus) && mod.chainBonus > 0) {
          return `雷+${Math.floor(mod.chainBonus)}跳`;
        }
        if (
          mod.aoeRadiusMult !== undefined &&
          Number.isFinite(mod.aoeRadiusMult) &&
          Math.abs(mod.aoeRadiusMult - 1) > 0.001
        ) {
          return `范围×${Number(mod.aoeRadiusMult.toFixed(2))}`;
        }
        if (
          mod.burnDurationBonus !== undefined &&
          Number.isFinite(mod.burnDurationBonus) &&
          mod.burnDurationBonus > 0
        ) {
          return `灼烧+${Number(mod.burnDurationBonus.toFixed(1))}秒`;
        }
        const hasCrit =
          mod.critChanceBonus !== undefined &&
          Number.isFinite(mod.critChanceBonus) &&
          mod.critChanceBonus > 0;
        const hasLifesteal =
          mod.lifestealBonus !== undefined &&
          Number.isFinite(mod.lifestealBonus) &&
          mod.lifestealBonus > 0;
        if (hasCrit && hasLifesteal) {
          return `暴${Math.round(mod.critChanceBonus! * 100)}%吸${Math.round(mod.lifestealBonus! * 100)}%`;
        }
        if (hasCrit) {
          return `暴击+${Math.round(mod.critChanceBonus! * 100)}%`;
        }
        if (hasLifesteal) {
          return `吸血+${Math.round(mod.lifestealBonus! * 100)}%`;
        }
        if (
          mod.formationKeepNodes !== undefined &&
          Number.isFinite(mod.formationKeepNodes) &&
          mod.formationKeepNodes > 0
        ) {
          return `留${Math.floor(mod.formationKeepNodes)}桩`;
        }
        if (
          mod.formationDetonateBonusMult !== undefined &&
          Number.isFinite(mod.formationDetonateBonusMult) &&
          mod.formationDetonateBonusMult > 0
        ) {
          return `引阵+${Math.round(mod.formationDetonateBonusMult * 100)}%`;
        }
      }
    }
  }
  if (stepNote && !ASCII_ENUM_PATTERN.test(stepNote)) {
    return stepNote;
  }
  return '触发';
}

function collectSlotWickTriggerAggregates(
  wicks: readonly WickState[],
  steps: readonly ScoreStep[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): readonly SlotWickTriggerAggregate[] {
  const slotCount = Math.min(wicks.length, MAX_WICK_SLOTS);
  if (slotCount === 0) {
    return [];
  }

  const extSteps = steps as readonly ExtendedScoreStep[];
  const slotsById = new Map<string, number[]>();
  for (let i = 0; i < slotCount; i++) {
    const id = wicks[i]!.id;
    const list = slotsById.get(id) ?? [];
    list.push(i);
    slotsById.set(id, list);
  }

  const results: SlotWickTriggerAggregate[] = [];
  for (let i = 0; i < slotCount; i++) {
    const wick = wicks[i]!;
    const def = wickCatalog[wick.id];
    const explicitSteps: ExtendedScoreStep[] = [];
    const fallbackSteps: ExtendedScoreStep[] = [];

    for (let s = 0; s < extSteps.length; s++) {
      const step = extSteps[s]!;
      if (step.sourceType !== 'wick') continue;
      if (step.wickSlotIndex !== undefined) {
        if (step.wickSlotIndex === i) {
          explicitSteps.push(step);
        }
      } else if (step.sourceId === wick.id) {
        fallbackSteps.push(step);
      }
    }

    let slotSteps: ExtendedScoreStep[] = explicitSteps;
    if (fallbackSteps.length > 0) {
      const dupSlots = slotsById.get(wick.id)!;
      if (dupSlots.length === 1) {
        slotSteps = explicitSteps.length > 0 ? [...explicitSteps, ...fallbackSteps] : fallbackSteps;
      } else {
        const dupPos = dupSlots.indexOf(i);
        const partitioned =
          fallbackSteps.length >= dupSlots.length
            ? fallbackSteps.filter((_, idx) => idx % dupSlots.length === dupPos)
            : dupPos < fallbackSteps.length
              ? [fallbackSteps[dupPos]!]
              : [];
        slotSteps = explicitSteps.length > 0 ? [...explicitSteps, ...partitioned] : partitioned;
      }
    }

    const defHasNonNumericRule = Boolean(
      def?.scoringRules?.some(
        (rule) =>
          (rule.extraCasts !== undefined && rule.extraCasts > 0) ||
          (rule.retriggerCard !== undefined && rule.retriggerCard > 0) ||
          rule.spellModifier !== undefined,
      ),
    );
    const activeSteps = slotSteps.filter((step) => {
      const c = step.chipsDelta ?? 0;
      const m = step.multDelta ?? 0;
      const x = step.xMult ?? 1;
      return (
        c !== 0 ||
        m !== 0 ||
        Math.abs(x - 1) > 1e-6 ||
        (step.extraCasts !== undefined && step.extraCasts > 0) ||
        step.spellModifier !== undefined ||
        Boolean(step.note) ||
        defHasNonNumericRule
      );
    });

    if (activeSteps.length === 0) {
      results.push({
        slotIndex: i,
        wick,
        def,
        triggered: false,
        isPositive: false,
        badgeText: '',
        tone: 'neutral',
        impactScore: 0,
      });
      continue;
    }

    let totalChips = 0;
    let totalMult = 0;
    let totalXMult = 1;
    let totalExtraCasts = 0;
    let hasNonNumericStep = false;
    let firstNote: string | undefined;

    for (let k = 0; k < activeSteps.length; k++) {
      const step = activeSteps[k]!;
      const c = step.chipsDelta ?? 0;
      const m = step.multDelta ?? 0;
      const x = step.xMult ?? 1;
      totalChips += c;
      totalMult += m;
      if (Number.isFinite(x) && x > 0) {
        totalXMult *= x;
      }
      if (step.extraCasts !== undefined && Number.isFinite(step.extraCasts) && step.extraCasts > 0) {
        totalExtraCasts += Math.floor(step.extraCasts);
      }
      if (firstNote === undefined && step.note) {
        firstNote = step.note;
      }
      if (c === 0 && m === 0 && Math.abs(x - 1) <= 1e-6) {
        hasNonNumericStep = true;
      }
    }

    const hasChips = totalChips !== 0;
    const hasMult = totalMult !== 0;
    const hasXMult = Math.abs(totalXMult - 1) > 1e-6;
    const isPurelyNegative =
      (totalChips < 0 || totalMult < 0 || (hasXMult && totalXMult < 1)) &&
      totalChips <= 0 &&
      totalMult <= 0 &&
      totalXMult <= 1 &&
      totalExtraCasts === 0 &&
      !hasNonNumericStep;

    const chipPart = `${totalChips > 0 ? '+' : ''}${Math.round(totalChips)}筹`;
    const multPart = `${totalMult > 0 ? '+' : ''}${Number(totalMult.toFixed(2))}倍`;
    const xMultPart = `×${Number(totalXMult.toFixed(2))}`;

    let badgeText: string;
    let tone: ScoreStepTone;

    if (isPurelyNegative) {
      tone = 'nerf_mult';
      if (hasXMult && totalXMult < 1) {
        badgeText = xMultPart;
      } else if (hasChips && hasMult) {
        const combined = `${chipPart}${multPart}`;
        badgeText = combined.length <= 9 ? combined : multPart;
      } else if (hasMult) {
        badgeText = multPart;
      } else {
        badgeText = chipPart;
      }
    } else if (hasXMult && totalXMult > 1) {
      tone = 'mul_mult';
      badgeText = totalExtraCasts > 0 ? `连放${xMultPart}` : xMultPart;
    } else if (totalExtraCasts > 0 && (hasChips || hasMult)) {
      tone = hasMult && totalMult > 0 ? 'add_mult' : 'chips';
      badgeText = `连放+${totalExtraCasts}`;
    } else if (hasChips && hasMult) {
      tone = totalMult > 0 ? 'add_mult' : totalChips > 0 ? 'chips' : 'nerf_mult';
      const combined = `${chipPart}${multPart}`;
      badgeText = combined.length <= 9 ? combined : totalMult > 0 ? multPart : chipPart;
    } else if (hasMult) {
      tone = totalMult < 0 ? 'nerf_mult' : 'add_mult';
      badgeText = multPart;
    } else if (hasChips) {
      tone = totalChips < 0 ? 'nerf_mult' : 'chips';
      badgeText = chipPart;
    } else if (totalExtraCasts > 0) {
      tone = 'neutral';
      badgeText = `连放+${totalExtraCasts}`;
    } else {
      tone = 'neutral';
      badgeText = formatCompactNonNumericWickBadge(
        wick.id,
        activeSteps.length,
        wickCatalog,
        firstNote,
      );
    }

    const isPositive =
      !isPurelyNegative &&
      (totalChips > 0 ||
        totalMult > 0 ||
        totalXMult > 1 + 1e-6 ||
        totalExtraCasts > 0 ||
        hasNonNumericStep);

    let impactScore = 0;
    if (isPositive) {
      if (totalXMult > 1 + 1e-6) {
        impactScore = 1_000_000 + totalXMult * 10_000 * (1 + totalExtraCasts);
      } else if (totalExtraCasts > 0 || badgeText.startsWith('连放')) {
        impactScore = 900_000 + totalExtraCasts * 10_000;
      } else if (totalMult > 0) {
        impactScore = 100_000 + totalMult * 100 + Math.max(0, totalChips);
      } else if (totalChips > 0) {
        impactScore = 10_000 + totalChips;
      } else {
        impactScore = 1_000;
      }
    }

    results.push({
      slotIndex: i,
      wick,
      def,
      triggered: true,
      isPositive,
      badgeText,
      tone,
      impactScore,
    });
  }

  return results;
}

function derivePassiveOrEventWickCue(def: WickDefinition | undefined): string {
  if (!def) return '被动生效';
  const mods = def.ruleModifiers;
  if (mods?.shopPriceMult !== undefined && mods.shopPriceMult < 1) {
    return '夜市折扣';
  }
  const hooks = def.eventHooks;
  if (hooks && hooks.length > 0) {
    const first = hooks[0]!;
    if (first.event === 'on_crit') {
      return first.effect === 'return_element_card_to_hand' ? '暴击回影' : '暴击触发';
    }
    if (first.event === 'on_dash') {
      return first.effect === 'draw_cards' ? '冲刺摸牌' : '冲刺触发';
    }
    if (first.event === 'on_burn') return '燃尽触发';
    if (first.event === 'on_kill') return '击杀触发';
    if (first.event === 'on_chain') return '连锁触发';
    if (first.event === 'on_card_shatter') return '碎牌返墨';
    if (first.event === 'on_night_end') return '夜末收益';
    if (first.event === 'on_night_start') return '开夜生效';
    if (first.event === 'on_draw') return '摸牌触发';
    if (first.event === 'on_shop_buy') return '购货触发';
    if (first.event === 'on_formation_detonate') return '引阵触发';
  }
  if (mods && Object.values(mods).some((v) => v !== undefined && v !== false)) {
    return '改规生效';
  }
  return '被动生效';
}

function deriveUnmetWickCue(
  wick: WickState,
  def: WickDefinition | undefined,
  preview: HandPreviewModel,
): string {
  const rules = def?.scoringRules;
  if (!rules || rules.length === 0) {
    return '未满足条件';
  }

  // 1. 阵图师墨阵桩条件优先（含兼含 per_stack 的八卦走马灯在 0 层时给出可操作的引阵/三才指引，严控 ≤5 字防截断）
  let minRequiredFormationNodes: number | undefined;
  let requiresMadeHandForFormation = false;
  for (const rule of rules) {
    const cond = rule.condition;
    if (!cond || cond.minFormationNodes === undefined) continue;
    if (
      minRequiredFormationNodes === undefined ||
      cond.minFormationNodes < minRequiredFormationNodes
    ) {
      minRequiredFormationNodes = cond.minFormationNodes;
    }
    if (cond.excludeHandTypes?.includes('high_card')) {
      requiresMadeHandForFormation = true;
    }
  }
  if (minRequiredFormationNodes !== undefined) {
    if (requiresMadeHandForFormation && preview.handType === 'high_card') {
      return '需成牌引阵';
    }
    if (minRequiredFormationNodes >= 3) {
      return '需三才3桩';
    }
    return `需≥${minRequiredFormationNodes}墨桩`;
  }

  // 1.5 纯成长 / 经济 / 槽位 / 燃尽动态规则（无前置条件或条件已满足但计数为 0）
  const hasPerStack = rules.some((r) => r.dynamic?.kind === 'per_stack');
  if (hasPerStack && wick.stacks <= 0) {
    return '0层待叠';
  }
  const hasPerInk = rules.some((r) => r.dynamic?.kind === 'per_ink_drops');
  if (hasPerInk) {
    return '需攒余墨';
  }
  const hasPerEmptySlot = rules.some((r) => r.dynamic?.kind === 'per_empty_wick_slot');
  if (hasPerEmptySlot) {
    return '需留空灯槽';
  }
  const hasPerBurned = rules.some((r) => r.dynamic?.kind === 'per_burned_this_night');
  const hasPerNonScoring = rules.some((r) => r.dynamic?.kind === 'per_non_scoring_card');
  if (hasPerBurned && hasPerNonScoring) {
    return '需燃尽/伴弃';
  }
  if (hasPerBurned) {
    return '需本夜燃尽';
  }
  if (hasPerNonScoring) {
    return '需伴随弃牌';
  }

  const scoringCount = preview.scoringCardIds.length;
  const nonScoringCount = preview.nonScoringCardIds.length;

  // 2. 专属融合 / 双元融合条件（兼顾带非融合保底规则的专属并蒂灯芯，严控 ≤7 字防 86px 胶囊截断）
  const nonFusionRule = rules.find(
    (r) => r.condition?.requiresFusion === false && (r.condition.spellElements?.length ?? 0) > 0,
  );
  const nonFusionSpellEls = nonFusionRule?.condition?.spellElements;
  for (const rule of rules) {
    const cond = rule.condition;
    if (!cond) continue;
    if (cond.fusionTypes && cond.fusionTypes.length === 1) {
      const fusionName = FUSION_META[cond.fusionTypes[0]!].name;
      if (nonFusionSpellEls && nonFusionSpellEls.length > 0) {
        const minScoring = nonFusionRule?.condition?.minScoringCards ?? 2;
        if (
          !preview.isFusion &&
          nonFusionSpellEls.includes(preview.primaryElement) &&
          scoringCount < minScoring
        ) {
          return `需成牌≥${minScoring}`;
        }
        if (preview.isFusion) {
          return `需${fusionName}`;
        }
        const elCompact = nonFusionSpellEls.map((el) => ELEMENT_META[el].name).join('');
        const fusionShort = fusionName.length > 2 ? fusionName.slice(0, 2) : fusionName;
        return `需${elCompact}/${fusionShort}`;
      }
      return `需${fusionName}`;
    }
    if (cond.requiresFusion || (cond.fusionTypes && cond.fusionTypes.length > 1)) {
      return '需双元融合';
    }
  }

  // 3. 蜡封条件
  for (const rule of rules) {
    const cond = rule.condition;
    if (!cond) continue;
    if (cond.cardSeals && cond.cardSeals.length === 1) {
      const seal = cond.cardSeals[0]!;
      return `需${WAX_SEALS[seal].name}蜡封`;
    }
    if (cond.cardHasSeal || (cond.cardSeals && cond.cardSeals.length > 1)) {
      return '需蜡封牌';
    }
  }

  // 4. 清手 / 控手牌数 / 冲刺 / 余墨门槛（若同时要求成牌≥2且当前未满足，精准指明缺成牌而非误报已满足项）
  for (const rule of rules) {
    const cond = rule.condition;
    if (!cond) continue;
    if (cond.maxHandSizeAfterCast === 0) {
      if (cond.minScoringCards !== undefined && scoringCount < cond.minScoringCards) {
        return `需成牌≥${cond.minScoringCards}`;
      }
      return '需清手出牌';
    }
    if (cond.maxHandSizeBeforeCast !== undefined) {
      if (cond.minScoringCards !== undefined && scoringCount < cond.minScoringCards) {
        return `需成牌≥${cond.minScoringCards}`;
      }
      return `需手牌≤${cond.maxHandSizeBeforeCast}`;
    }
    if (cond.minDashesRecently !== undefined && cond.minDashesRecently > 0) {
      if (cond.handTypes && cond.handTypes.includes('straight')) {
        return cond.handTypes.includes(preview.handType) ? '需冲刺后' : '需冲刺顺子';
      }
      if (cond.minScoringCards !== undefined && scoringCount < cond.minScoringCards) {
        return '需冲刺成牌≥2';
      }
      return '需冲刺后';
    }
    if (cond.minInkDrops !== undefined && cond.minInkDrops > 0) {
      return '需攒余墨';
    }
  }

  // 5. 留手结算条件（如藏霜袖 / 玄冰魄）
  for (const rule of rules) {
    if (rule.phase !== 'on_held_card') continue;
    const els = rule.condition?.cardElements;
    if (els && els.length === 1) {
      return `需留${ELEMENT_META[els[0]!].name}在手`;
    }
    return '需留牌在手';
  }

  // 6. 混合多规则灯芯（兼顾元素/小点与牌型，如惊蛰铃 / 冰裂 / 暗针 / 纸面具）
  const hasStraightRule = rules.some(
    (r) => r.condition?.handTypes?.includes('straight') && !r.condition.handTypes.includes('flush'),
  );
  const hasFlushRule = rules.some(
    (r) => r.condition?.handTypes?.includes('flush') && !r.condition.handTypes.includes('straight'),
  );
  const hasTripleRule = rules.some((r) => r.condition?.handTypes?.includes('three_of_a_kind'));
  const hasTwoPairRule = rules.some((r) => r.condition?.handTypes?.includes('two_pair'));
  const hasPairRule = rules.some((r) => r.condition?.handTypes?.includes('pair'));
  const hasBigHighCardRule = rules.some(
    (r) => r.condition?.handTypes?.includes('high_card') && (r.condition.minScoringCards ?? 0) >= 3,
  );

  const singleElementCue = (() => {
    for (const rule of rules) {
      const cond = rule.condition;
      if (!cond) continue;
      if (cond.scoringContainsElement) return cond.scoringContainsElement;
      if (cond.cardElements && cond.cardElements.length === 1) return cond.cardElements[0]!;
      if (cond.spellElements && cond.spellElements.length === 1) return cond.spellElements[0]!;
      if (cond.playedContainsElement) return cond.playedContainsElement;
    }
    return null;
  })();

  const isSpellElementOnlyCue =
    singleElementCue !== null &&
    rules.some((r) => r.condition?.spellElements?.length === 1) &&
    !rules.some(
      (r) =>
        r.condition?.scoringContainsElement !== undefined ||
        (r.condition?.cardElements && r.condition.cardElements.length > 0) ||
        r.condition?.playedContainsElement !== undefined,
    );

  const hasSmallRanksRule = rules.some(
    (r) => r.condition?.cardRanks && r.condition.cardRanks.length > 0,
  );

  if (hasSmallRanksRule && hasTripleRule) {
    return '需小点/三条';
  }
  if (
    singleElementCue !== null &&
    (hasStraightRule || hasFlushRule || hasTripleRule) &&
    preview.evaluation.scoringCards.some((c) => c.element === singleElementCue)
  ) {
    const unmetMinScoring = rules.find(
      (r) =>
        (r.condition?.scoringContainsElement === singleElementCue ||
          r.condition?.spellElements?.includes(singleElementCue)) &&
        r.condition?.minScoringCards !== undefined &&
        scoringCount < r.condition.minScoringCards,
    )?.condition?.minScoringCards;
    if (unmetMinScoring !== undefined) {
      return `需成牌≥${unmetMinScoring}`;
    }
  }
  if (singleElementCue !== null && hasStraightRule) {
    return `需${ELEMENT_META[singleElementCue].name}/顺子`;
  }
  if (singleElementCue !== null && hasFlushRule) {
    return `需含${ELEMENT_META[singleElementCue].name}/同素`;
  }
  if (singleElementCue !== null && hasTripleRule) {
    return `需含${ELEMENT_META[singleElementCue].name}/三条`;
  }

  // 7. 单一元素 / 牌型 / 伴弃 / 奇偶条件（已满足元素但成牌张数不足时如余烬单甩[9烬]，明确提示「需成牌≥2」）
  if (singleElementCue !== null) {
    if (isSpellElementOnlyCue) {
      return `需${ELEMENT_META[singleElementCue].name}系法术`;
    }
    const alreadyHasElementScoring = preview.evaluation.scoringCards.some(
      (c) => c.element === singleElementCue,
    );
    if (alreadyHasElementScoring) {
      const unmetMinScoring = rules.find(
        (r) =>
          r.condition?.minScoringCards !== undefined &&
          scoringCount < r.condition.minScoringCards,
      )?.condition?.minScoringCards;
      if (unmetMinScoring !== undefined) {
        return `需成牌≥${unmetMinScoring}`;
      }
    }
    return `需含${ELEMENT_META[singleElementCue].name}成牌`;
  }
  if (hasBigHighCardRule) {
    return '需≥3张散牌';
  }
  if (hasStraightRule) {
    return '需顺子';
  }
  if (hasFlushRule) {
    return '需同元素';
  }
  if (hasTwoPairRule && hasPairRule) {
    return '需对子/两对';
  }
  if (hasTwoPairRule) {
    return '需两对/葫芦';
  }
  if (hasTripleRule) {
    return '需三条系';
  }
  if (hasPairRule) {
    return '需对子+';
  }

  // 7.5 牌组元素计数归零优先判定（如朱砂炉已满足成牌≥2，仅因牌组无烬牌而 +0 筹，不应误报次分支「需伴随弃牌」）
  for (const rule of rules) {
    if (rule.dynamic?.kind !== 'per_element_in_deck') continue;
    const minSc = rule.condition?.minScoringCards ?? 0;
    const minNonSc = rule.condition?.minNonScoringCards ?? 0;
    if (scoringCount >= minSc && nonScoringCount >= minNonSc) {
      return `牌组无${ELEMENT_META[rule.dynamic.element].name}牌`;
    }
  }

  for (const rule of rules) {
    const cond = rule.condition;
    if (!cond) continue;
    if (cond.minScoringCards !== undefined && scoringCount < cond.minScoringCards) {
      return `需成牌≥${cond.minScoringCards}`;
    }
    if (cond.minNonScoringCards !== undefined && nonScoringCount < cond.minNonScoringCards) {
      return '需伴随弃牌';
    }
    if (cond.cardParity === 'odd') return '需单数牌';
    if (cond.cardParity === 'even') return '需双数牌';
    if (cond.cardRanks && cond.cardRanks.length > 0) return '需特定点数';
  }

  // 8. 牌组元素计数归零兜底
  for (const rule of rules) {
    if (rule.dynamic?.kind === 'per_element_in_deck') {
      return `牌组无${ELEMENT_META[rule.dynamic.element].name}牌`;
    }
  }

  return '未满足条件';
}

/**
 * 施放前顶部 5 槽灯芯实时触发预览派生函数（纯函数，严禁英文枚举泄漏）：
 * - `preview === null`（空选态）返回 `null`，顶部槽位保持静默无角标；
 * - 选牌后逐槽判定：`will_trigger`（聚合多步净增减并高亮）/ `passive_or_event`（无计分规则灯芯静默标）/ `condition_unmet`（精准 3–7 字中文未触发缘由）。
 */
export function deriveWickPreviewStates(
  wicks: readonly WickState[],
  preview: HandPreviewModel | null,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): readonly WickSlotPreviewState[] | null {
  if (preview === null) {
    return null;
  }

  const slotCount = Math.min(wicks.length, MAX_WICK_SLOTS);
  if (slotCount === 0) {
    return [];
  }

  const aggregates = collectSlotWickTriggerAggregates(
    wicks,
    preview.scoringResult.steps,
    wickCatalog,
  );
  const states: WickSlotPreviewState[] = [];

  for (let i = 0; i < aggregates.length; i++) {
    const agg = aggregates[i]!;
    if (agg.triggered) {
      states.push({
        slotIndex: agg.slotIndex,
        wickId: agg.wick.id,
        status: 'will_trigger',
        badgeText: agg.badgeText,
        tone: agg.tone,
      });
      continue;
    }

    const hasScoringRules = Boolean(agg.def?.scoringRules && agg.def.scoringRules.length > 0);
    if (!hasScoringRules) {
      states.push({
        slotIndex: agg.slotIndex,
        wickId: agg.wick.id,
        status: 'passive_or_event',
        badgeText: derivePassiveOrEventWickCue(agg.def),
        tone: 'muted',
      });
      continue;
    }

    states.push({
      slotIndex: agg.slotIndex,
      wickId: agg.wick.id,
      status: 'condition_unmet',
      badgeText: deriveUnmetWickCue(agg.wick, agg.def, preview),
      tone: 'muted',
    });
  }

  return states;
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
    if (s.sourceType === 'wick' || s.sourceType === 'sect' || s.sourceType === 'fusion') return true;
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
      const extStep = step as ExtendedScoreStep;
      if (
        typeof extStep.wickSlotIndex === 'number' &&
        Number.isInteger(extStep.wickSlotIndex) &&
        extStep.wickSlotIndex >= 0 &&
        extStep.wickSlotIndex < equippedWicks.length
      ) {
        wickSlotIndex = extStep.wickSlotIndex;
      } else {
        const slots = wickSlotsById.get(step.sourceId);
        if (slots && slots.length > 0) {
          const cursor = wickCursor.get(step.sourceId) ?? 0;
          wickSlotIndex = slots[cursor % slots.length]!;
          wickCursor.set(step.sourceId, cursor + 1);
        }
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

export type CastBurstArchetypeKind =
  | 'dual_fusion'
  | 'thunder_straight'
  | 'frost_flush'
  | 'shadow_heavy'
  | 'ember_companion'
  | 'element_standard';

export type CastBurstShape =
  | 'dual_lotus_ring'
  | 'lightning_sigil_ring'
  | 'frost_crystal_hex'
  | 'shadow_crescent_cross'
  | 'ember_flame_halo'
  | 'ink_ripple';

export interface CastBurstVisualSpec {
  readonly kind: CastBurstArchetypeKind;
  readonly shape: CastBurstShape;
  /** 战场中央成牌爆发流派印签（纯中文，1–2 张散牌与普通对子为空串避免噪音） */
  readonly emblemLabel: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  /** 0 = 1–2张单甩散牌抑制；1 = 常规对子；2 = 中阶成牌；3 = 流派招牌/融合爆发 */
  readonly intensity: 0 | 1 | 2 | 3;
  /** 空心几何纹章逻辑像素直径（严禁使用 vw/vh） */
  readonly sizePx: number;
  /** 纹章脉冲持续时长（毫秒） */
  readonly durationMs: number;
}

const SHADOW_HEAVY_HAND_TYPES: ReadonlySet<HandType> = new Set([
  'three_of_a_kind',
  'full_house',
  'four_of_a_kind',
  'five_of_a_kind',
]);

/**
 * 成牌爆发中央流派视觉分类器（纯函数，同时供 UI 纹章脉冲与斗场 Canvas 特效共享口径）：
 * - 并蒂融合（任意双元融合）：双色并蒂莲瓣环 `dual_lotus_ring`
 * - 霜釉同素（同元素 / 霜同顺）：寒青六角冰晶雪花环 `frost_crystal_hex`
 * - 惊雷顺子（顺子 / 雷同顺）：琥珀金锯齿雷环与电弧印 `lightning_sigil_ring`
 * - 影刻重牌（三条 / 葫芦 / 四条 / 五条）：墨紫双新月与十字墨刃 `shadow_crescent_cross`
 * - 烬门伴弃 / 劫火（≥3张烬散牌或烬两对）：朱砂莲焰空心环 `ember_flame_halo`
 * - 1–2 张单甩散牌抑制为极轻 `ink_ripple`（`intensity: 0`），拉开乱按与成牌爆发的战场一眼辨识度。
 */
export function resolveCastBurstVisualSpec(
  breakdown: ScoreBreakdown,
  equippedWicks: readonly WickState[] = [],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): CastBurstVisualSpec {
  const handType = breakdown.handType;
  const handName = HAND_BASE_STATS[handType].name;
  const retriggerSuffix = breakdown.retriggerCount > 0 ? ` ×${breakdown.retriggerCount + 1}` : '';
  const elMeta = ELEMENT_META[breakdown.primaryElement];

  // 0. 1–2 张非融合散牌：极轻水墨波纹抑制，不挂流派印签
  if (
    handType === 'high_card' &&
    breakdown.playedCardIds.length <= 2 &&
    breakdown.fusionType === null
  ) {
    return {
      kind: 'element_standard',
      shape: 'ink_ripple',
      emblemLabel: '',
      primaryColor: elMeta.primaryColor,
      secondaryColor: '#5A4F43',
      intensity: 0,
      sizePx: 88,
      durationMs: 420,
    };
  }

  const hasSectCount = (targetSect: SectType): number => {
    let cnt = 0;
    for (let i = 0; i < equippedWicks.length; i++) {
      const w = equippedWicks[i]!;
      const sec = w.secondarySect ?? wickCatalog[w.id]?.secondarySect;
      if (w.sect === targetSect || sec === targetSect) cnt += 1;
    }
    return cnt;
  };
  const hasDualFusionWick = equippedWicks.some((w) => {
    const def = wickCatalog[w.id];
    const sec = w.secondarySect ?? def?.secondarySect;
    return (
      (sec !== undefined && sec !== w.sect) ||
      Boolean(def?.ruleModifiers?.allowPairFusion) ||
      w.id === 'wick_double_echo'
    );
  });

  // 1a. 纯雷门顺子构筑（≥3雷且无并蒂/双引/双响）：即便 5 张顺子顺带凑出异色融合，仍以雷门惊雷顺锯齿雷环为主视觉
  if (
    (handType === 'straight' || handType === 'straight_flush') &&
    hasSectCount('thunder') >= 3 &&
    !hasDualFusionWick
  ) {
    return {
      kind: 'thunder_straight',
      shape: 'lightning_sigil_ring',
      emblemLabel: `${handType === 'straight_flush' ? '雷门 · 贯虹同顺' : '雷门 · 惊雷顺'}${retriggerSuffix}`,
      primaryColor: ELEMENT_META.thunder.primaryColor,
      secondaryColor: '#F2B35B',
      intensity: 3,
      sizePx: 256,
      durationMs: 680,
    };
  }

  // 1b. 任意双元素融合 -> 并蒂双色莲瓣爆发环
  if (breakdown.fusionType !== null) {
    const fusion = FUSION_META[breakdown.fusionType];
    const isMajorFusion = breakdown.scoringCardIds.length >= 4 || breakdown.retriggerCount > 0;
    return {
      kind: 'dual_fusion',
      shape: 'dual_lotus_ring',
      emblemLabel: `并蒂 · ${fusion.name}${retriggerSuffix}`,
      primaryColor: fusion.primaryColor,
      secondaryColor: fusion.secondaryColor,
      intensity: isMajorFusion ? 3 : 2,
      sizePx: isMajorFusion ? 260 : 196,
      durationMs: isMajorFusion ? 680 : 560,
    };
  }

  // 2. 同元素 / 霜同顺 -> 六角冰晶雪花环
  if (
    handType === 'flush' ||
    (handType === 'straight_flush' && breakdown.primaryElement === 'frost')
  ) {
    const isFrost = breakdown.primaryElement === 'frost';
    return {
      kind: 'frost_flush',
      shape: 'frost_crystal_hex',
      emblemLabel: isFrost
        ? `${handType === 'straight_flush' ? '霜门 · 寒江同顺' : '霜门 · 永冬同素'}${retriggerSuffix}`
        : `${elMeta.name}门 · ${handName}${retriggerSuffix}`,
      primaryColor: isFrost ? ELEMENT_META.frost.primaryColor : elMeta.primaryColor,
      secondaryColor: isFrost ? '#7DD3E8' : elMeta.secondaryColor,
      intensity: 3,
      sizePx: 254,
      durationMs: 660,
    };
  }

  // 3. 顺子 / 同元素顺子 -> 锯齿雷环 + 折线电弧印
  if (handType === 'straight' || handType === 'straight_flush') {
    const isThunderAligned =
      breakdown.primaryElement === 'thunder' || hasSectCount('thunder') >= 1;
    return {
      kind: 'thunder_straight',
      shape: 'lightning_sigil_ring',
      emblemLabel: isThunderAligned
        ? `${handType === 'straight_flush' ? '雷门 · 贯虹同顺' : '雷门 · 惊雷顺'}${retriggerSuffix}`
        : `${elMeta.name}门 · ${handName}${retriggerSuffix}`,
      primaryColor: isThunderAligned ? ELEMENT_META.thunder.primaryColor : elMeta.primaryColor,
      secondaryColor: isThunderAligned ? '#F2B35B' : elMeta.secondaryColor,
      intensity: 3,
      sizePx: 256,
      durationMs: 660,
    };
  }

  // 4. 三条 / 葫芦 / 四条 / 五条 -> 影刻重牌双新月十字墨刃（若明确偏影门或主元素为影）
  if (SHADOW_HEAVY_HAND_TYPES.has(handType)) {
    const isShadowAligned =
      breakdown.primaryElement === 'shadow' || hasSectCount('shadow') >= 2;
    if (isShadowAligned) {
      return {
        kind: 'shadow_heavy',
        shape: 'shadow_crescent_cross',
        emblemLabel: `影门 · ${handName}${retriggerSuffix}`,
        primaryColor: ELEMENT_META.shadow.primaryColor,
        secondaryColor: '#C59DF2',
        intensity: 3,
        sizePx: 254,
        durationMs: 660,
      };
    }
    // 非影元素自然大重牌按主元素路由对应几何形态
    if (breakdown.primaryElement === 'frost') {
      return {
        kind: 'frost_flush',
        shape: 'frost_crystal_hex',
        emblemLabel: `霜门 · ${handName}${retriggerSuffix}`,
        primaryColor: ELEMENT_META.frost.primaryColor,
        secondaryColor: '#BFE8F0',
        intensity: 2,
        sizePx: 196,
        durationMs: 600,
      };
    }
    if (breakdown.primaryElement === 'thunder') {
      return {
        kind: 'thunder_straight',
        shape: 'lightning_sigil_ring',
        emblemLabel: `雷门 · ${handName}${retriggerSuffix}`,
        primaryColor: ELEMENT_META.thunder.primaryColor,
        secondaryColor: '#F2B35B',
        intensity: 2,
        sizePx: 196,
        durationMs: 600,
      };
    }
    return {
      kind: 'ember_companion',
      shape: 'ember_flame_halo',
      emblemLabel: `烬门 · ${handName}${retriggerSuffix}`,
      primaryColor: ELEMENT_META.ember.primaryColor,
      secondaryColor: '#F2B35B',
      intensity: 2,
      sizePx: 196,
      durationMs: 600,
    };
  }

  // 5. 烬门伴弃大散牌（≥3 张）或非融合烬两对 -> 朱砂莲焰空心环
  if (
    breakdown.primaryElement === 'ember' &&
    ((handType === 'high_card' && breakdown.playedCardIds.length >= 3) || handType === 'two_pair')
  ) {
    const isCompanion = handType === 'high_card';
    return {
      kind: 'ember_companion',
      shape: 'ember_flame_halo',
      emblemLabel: `${isCompanion ? '烬门 · 孤烛祭牌' : '烬门 · 劫火两对'}${retriggerSuffix}`,
      primaryColor: ELEMENT_META.ember.primaryColor,
      secondaryColor: '#F2B35B',
      intensity: isCompanion || breakdown.retriggerCount > 0 ? 3 : 2,
      sizePx: isCompanion || breakdown.retriggerCount > 0 ? 214 : 186,
      durationMs: 620,
    };
  }

  // 6. 非融合两对按主元素给出中阶差异化爆发形态
  if (handType === 'two_pair') {
    if (breakdown.primaryElement === 'frost') {
      return {
        kind: 'frost_flush',
        shape: 'frost_crystal_hex',
        emblemLabel: `霜门 · 两对${retriggerSuffix}`,
        primaryColor: ELEMENT_META.frost.primaryColor,
        secondaryColor: '#BFE8F0',
        intensity: 2,
        sizePx: 186,
        durationMs: 580,
      };
    }
    if (breakdown.primaryElement === 'thunder') {
      return {
        kind: 'thunder_straight',
        shape: 'lightning_sigil_ring',
        emblemLabel: `雷门 · 两对${retriggerSuffix}`,
        primaryColor: ELEMENT_META.thunder.primaryColor,
        secondaryColor: '#F2B35B',
        intensity: 2,
        sizePx: 186,
        durationMs: 580,
      };
    }
    return {
      kind: 'shadow_heavy',
      shape: 'shadow_crescent_cross',
      emblemLabel: `影门 · 两对${retriggerSuffix}`,
      primaryColor: ELEMENT_META.shadow.primaryColor,
      secondaryColor: '#D6C2EE',
      intensity: 2,
      sizePx: 186,
      durationMs: 580,
    };
  }

  // 7. 常规对子 / ≥3 张非烬散牌 -> 轻盈主元素水墨波纹
  return {
    kind: 'element_standard',
    shape: 'ink_ripple',
    emblemLabel: '',
    primaryColor: elMeta.primaryColor,
    secondaryColor: elMeta.secondaryColor,
    intensity: 1,
    sizePx: 132,
    durationMs: 480,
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

const COMBAT_CARD_ELEMENT_HINTS: Readonly<Record<ElementType, string>> = {
  ember: '烬牌 · 灼烧伤害',
  frost: '霜牌 · 冻结减速',
  thunder: '雷牌 · 弹跳连锁',
  shadow: '影牌 · 吸血续航',
};

/**
 * 构建战中手牌单张符牌的纯中文悬停解释（零英文枚举、零副作用）：
 * 依次说明元素战斗词条、蜡封效果、当前选牌计分/伴弃角色与满手燃尽后果。
 */
export function formatCombatCardTooltip(
  entry: SortedHandEntry,
  previewHandType?: HandType | null,
): string {
  const { card } = entry;
  const elMeta = ELEMENT_META[card.element];
  const parts: string[] = [
    `${elMeta.name} ${card.rank}（${COMBAT_CARD_ELEMENT_HINTS[card.element]}）`,
  ];

  if (card.seal !== 'none') {
    const sealMeta = WAX_SEALS[card.seal];
    if (sealMeta) {
      parts.push(`${sealMeta.name}：${sealMeta.shortEffect}`);
    }
  }

  if (entry.scoreRole === 'scoring') {
    parts.push(
      previewHandType === 'high_card' ? '当前参与散牌计分' : '当前参与成牌计分',
    );
  } else if (entry.scoreRole === 'discard_ink_seal') {
    parts.push('施放时伴随弃置：引爆墨爆并补 1 牌');
  } else if (entry.scoreRole === 'discard_plain') {
    parts.push('不参与计分，施放时一并伴弃换新牌');
  }

  if (entry.isOldestBurnCandidate) {
    parts.push(
      card.seal === 'ink_seal'
        ? '最旧牌：满手再摸牌将燃尽弃置并仅触发墨爆（不补牌）'
        : '最旧牌：满手再摸牌将燃尽入弃牌堆，打出牌腾位可免燃尽',
    );
  }

  return parts.join('｜');
}
