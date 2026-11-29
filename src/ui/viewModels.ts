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
  readonly frozenTargetCount?: number;
  /** 玩家已损失生命百分比（量纲 0..100，如损血一半传 50；与 ScoringContext.missingHpPct 一致） */
  readonly missingHpPct?: number;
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
  /** 散牌孤符力微乘算后是否触发保底 1× */
  readonly isHandPowerFloored: boolean;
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
    effectiveMaxHand = Math.max(1, Math.floor(ctx.effectiveMaxHandSize));
  } else {
    const passiveMods = collectPassiveRuleModifiers(wicks, wickCatalog);
    effectiveMaxHand = Math.max(
      1,
      ctx.maxHandSize !== undefined && Number.isFinite(ctx.maxHandSize)
        ? Math.floor(ctx.maxHandSize) + passiveMods.maxHandSizeDelta
        : Math.max(DEFAULT_HAND_LIMIT + passiveMods.maxHandSizeDelta, hand.length),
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
    thunderChainsContext: ctx.thunderChainsContext,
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
  const powerStep = scoringResult.steps.find((s) => s.sourceId === powerStepId);
  const handPowerMult = powerStep?.xMult ?? 1;
  const isHandPowerFloored = Boolean(powerStep && powerStep.label.includes('保底1倍'));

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

  if (sortMode === 'rank') {
    indexed.sort((a, b) => {
      if (b.card.rank !== a.card.rank) return b.card.rank - a.card.rank;
      const elDiff = ELEMENT_SORT_ORDER[a.card.element] - ELEMENT_SORT_ORDER[b.card.element];
      return elDiff !== 0 ? elDiff : a.handIndex - b.handIndex;
    });
  } else if (sortMode === 'element') {
    indexed.sort((a, b) => {
      const elDiff = ELEMENT_SORT_ORDER[a.card.element] - ELEMENT_SORT_ORDER[b.card.element];
      if (elDiff !== 0) return elDiff;
      if (b.card.rank !== a.card.rank) return b.card.rank - a.card.rank;
      return a.handIndex - b.handIndex;
    });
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
