import {
  BASE_PLAYER_STATS,
  CARD_PACKS_BY_ID,
  DECK_SERVICE_PRICING,
  DUAL_SECT_SHOP_CONFIG,
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  MANUAL_PACK_CATALOG,
  MANUAL_PACKS_BY_ID,
  MAX_MANUAL_LEVEL,
  PLAYER_STAT_BOUNDS,
  SECTS,
  SHOP_INTEREST_CONFIG,
  SHOP_ITEMS_BY_ID,
  SHOP_WEAPON_SPECS_BY_ID,
  WALKERS_BY_ID,
  WALKER_SIGNATURE_SECT,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS_BY_ID,
  applyStatModifiers,
  deriveWickSynergyTag,
  formatWeaponTierStatSummary,
  resolveEffectiveManualLevel,
  type SectCatalogEntry,
  type ShopItemDefinition,
  type StatModifierSet,
} from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import {
  countEquippedSects,
  countTwinWicks,
  resolveHandPowerMult,
  scoreHand,
} from '../sim/cards/scoring';
import type {
  ActiveWaxSeal,
  HandEvalOptions,
  WickDefinition,
  WickRarity,
  WickScoringRule,
} from '../sim/cards/types';
import {
  INK_SEA_LORD_CONTACT_DAMAGE,
  INK_SEA_LORD_MAX_HP,
  MAX_EFFECTIVE_DRAW_SPEED,
  PAPER_JUDGE_MAX_HP,
  THOUSAND_LANTERNS_MAX_HP,
  WEAPON_DEFS,
} from '../sim/combat';
import { clampLampTier, getCumulativeLampTierModifiers } from '../sim/meta/lampTiers';
import { SeededRng } from '../sim/core/rng';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  MAX_WICK_SLOTS,
  type Card,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type PlayerStats,
  type SectType,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../sim/contracts';
import {
  SHOP_WEAPON_CATALOG,
  analyzeHeavyRankCandidates,
  analyzeStraightScrollWindows,
  applyPriceMultiplier,
  computeNightInterest,
  computeShopPriceMult,
  getAddCardPrice,
  getApplySealPrice,
  getCurrentRerollPrice,
  getDuplicateCardPrice,
  getDyeCardPrice,
  getIncineratePrice,
  getTuneCardRankPrice,
  getWeaponSellRefund,
  resolveExternalPriceMult,
  resolveMinDeckSize,
  settleNightEndEconomy,
  tryAddOrMergeWeapon,
} from '../sim/shop/shopEngine';
import type {
  PendingCardPack,
  PendingManualPack,
  ShopConfig,
  ShopPlayerSnapshot,
  ShopShelfItem,
  ShopState,
  ShopWeaponEntry,
  WeaponShelfItem,
  WickShelfItem,
} from '../sim/shop/types';
import { getWickPhaseLabels } from './WickBarUI';
import { getSectColor, UI_THEME } from './styles';
import {
  computeBuildNearReadyCue,
  deriveBuildTargetDetails,
  deriveBuildTargetProfile,
  getBossNightLabel,
  matchesAnyPreferredRule,
  matchesBoundElement,
  type DerivedBuildTargetDetails,
} from './viewModels';

export type DeckServiceInteractMode =
  | 'browse'
  | 'incinerate'
  | 'apply_seal'
  | 'dye'
  | 'tune_up'
  | 'tune_down'
  | 'duplicate';

export interface ShopItemViewCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly shortEffect: string;
  readonly maxOwned?: number;
  readonly synergyTag?: string;
  readonly affinitySects?: readonly SectType[];
}

export interface OwnedItemSummaryEntry {
  readonly itemId: string;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly rarityLabel: string;
  readonly accentColor: string;
  readonly count: number;
  readonly maxOwned?: number;
  readonly synergyTag?: string;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly shortEffect: string;
}

export interface ShopPhaseBadge {
  readonly label: string;
  readonly title: string;
}

export interface ShelfCardViewModel {
  readonly item: ShopShelfItem;
  readonly categoryLabel: string;
  readonly subtitle: string;
  readonly accentColor: string;
  readonly secondaryAccentColor?: string;
  readonly canAfford: boolean;
  readonly canBuy: boolean;
  readonly disabledReason: string | null;
  /** 若购买该武器可与现有武器合成升阶，返回目标阶数 T2–T4 */
  readonly mergePreviewTier: WeaponTier | null;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly rarity?: WickRarity;
  readonly isLegendary?: boolean;
  readonly synergyTag?: string;
  readonly synergyMatched?: boolean;
  /** 若该货架项与玩家现有灯芯/牌组存在核心机制互斥（如泼墨全收↔燃灰窑/墨封牌组、满槽空壳灯），标记为 true */
  readonly hasConflict?: boolean;
  /** 面向新玩家的 1 句白话构筑配适理由（说明为什么契合当前构筑、或为何不配/需前置条件） */
  readonly fitReason?: string;
  readonly ownedBadge?: string;
}

export type ManualDeckFitTone = 'strong' | 'caution' | 'neutral';

export interface ManualPackChoiceViewModel {
  readonly choiceIndex: number;
  readonly handType: HandType;
  readonly handName: string;
  readonly manualName: string;
  readonly description: string;
  readonly currentLevel: number;
  readonly nextLevel: number;
  readonly effectiveCurrentLevel?: number;
  readonly effectiveNextLevel?: number;
  readonly inheritedFrom?: HandType | null;
  readonly levelsPerPick?: number;
  readonly actualLevelsGained?: number;
  readonly currentChips: number;
  readonly currentMult: number;
  readonly nextChips: number;
  readonly nextMult: number;
  readonly chipsPerLevel: number;
  readonly multPerLevel: number;
  readonly growthText: string;
  /** 升级前后按 scoring.ts 实时口径（含牌型终乘威能、5 杂临时 +1 级与异象倍率）计算的牌型基础分与百分比增幅 */
  readonly currentBaseScore: number;
  readonly nextBaseScore: number;
  readonly baseScoreGainPct: number;
  readonly baseScoreJumpText: string;
  /** 牌型终乘威能系数（散牌按单张 0.30 计；对子 1.10 → 五条 2.20） */
  readonly handPowerMult: number;
  /** 5 杂门派基石「墨海通玄」带来的临时牌型等级加成（0 或 1） */
  readonly tempLevelBonus: number;
  /** 每日异象（如「赤月焚纸」）附加的全局牌型基础倍率 */
  readonly baseMultBonus: number;
  /** 传入当前牌组时，基于真实牌库结构与规则灯芯给出的 1 行适性评语 */
  readonly deckFitHint?: string;
  readonly deckFitTone?: ManualDeckFitTone;
  /** 该牌型是否命中当前已装灯芯/门派构筑的主力牌型 */
  readonly isBuildCore?: boolean;
  /** 命中的构筑短标（供悬停说明） */
  readonly buildBadge?: string;
}

export interface ManualPackDeckSummary {
  readonly buildBadge: string | null;
  readonly deckSummaryText: string;
}

export type ShopDeckSortMode = 'element' | 'rank' | 'build';

export type DeckBuildTier = 'core' | 'keep' | 'filler';

export interface DeckBuildCardItem {
  readonly card: Card;
  readonly tier: DeckBuildTier;
  /** 仅用于同组排序（越高越靠前；filler 组越高越优先焚化） */
  readonly priorityScore: number;
  /** 头部最配构筑的主力牌（最多 4 张，浏览态挂暖金「契」标） */
  readonly isTopCore: boolean;
  /** 一句话白话分级理由（用于悬停提示，零英文枚举） */
  readonly reason: string;
}

export interface DeckBuildGroup {
  readonly tier: DeckBuildTier;
  readonly label: string;
  readonly badgeText: string;
  readonly items: readonly DeckBuildCardItem[];
}

export interface DeckPruneNudge {
  readonly headline: string;
  readonly detail: string;
  readonly fillerCount: number;
  readonly totalCards: number;
  readonly canAffordNow: boolean;
  readonly incineratePrice: number;
  readonly ctaLabel: string;
}

export interface DeckBuildGroupsView {
  readonly hasBuildProfile: boolean;
  readonly buildLabel: string;
  readonly groups: readonly DeckBuildGroup[];
  readonly cardMetaById: Readonly<Record<string, DeckBuildCardItem>>;
  readonly coreCount: number;
  readonly keepCount: number;
  readonly fillerCount: number;
  readonly pruneNudge: DeckPruneNudge | null;
}

export type DeckRankTone = 'peak' | 'scarce' | 'normal';

export interface DeckRankBarEntry {
  readonly rank: number;
  readonly count: number;
  readonly tone: DeckRankTone;
  readonly ratio: number;
  readonly title: string;
}

export interface DeckRankDistributionView {
  readonly entries: readonly DeckRankBarEntry[];
  readonly maxCount: number;
  readonly peakRank: number | null;
  readonly peakCount: number;
  readonly activeMaxRank: number;
  readonly summaryHint: string;
}

export interface DeckOverviewViewModel {
  readonly totalCards: number;
  readonly sortedCards: readonly Card[];
  readonly elementCounts: Readonly<Record<ElementType, number>>;
  /** 各点数（1–10）当前总张数 */
  readonly rankCounts: Readonly<Record<number, number>>;
  readonly sealCounts: Readonly<Record<ActiveWaxSeal, number>>;
  readonly unsealedCount: number;
  readonly addCardPrice: number;
  readonly canAddCard: boolean;
  readonly addCardDisabledReason: string | null;
  readonly incineratePrice: number;
  readonly incinerateRemainingThisNight: number;
  readonly incinerateMaxPerNight: number;
  readonly minDeckSize: number;
  readonly canIncinerate: boolean;
  readonly incinerateDisabledReason: string | null;
  readonly dyePrice: number;
  readonly dyeRemainingThisNight: number;
  readonly dyeMaxPerNight: number;
  readonly canDye: boolean;
  readonly dyeDisabledReason: string | null;
  readonly tunePrice: number;
  readonly tuneRemainingThisNight: number;
  readonly tuneMaxPerNight: number;
  readonly canTune: boolean;
  readonly tuneDisabledReason: string | null;
  readonly duplicatePrice: number;
  readonly duplicateRemainingThisNight: number;
  readonly duplicateMaxPerNight: number;
  readonly maxDeckSize: number;
  readonly maxCopiesPerRankElement: number;
  readonly canDuplicate: boolean;
  readonly duplicateDisabledReason: string | null;
  /** 按 `${element}:${rank}` 统计同点同色副本数，用于拓印 6 份上限校验 */
  readonly cardCopyCounts: Readonly<Record<string, number>>;
  readonly sealPrices: Readonly<Record<ActiveWaxSeal, number>>;
}

export interface StatDisplayEntry {
  readonly key: keyof PlayerStats;
  readonly label: string;
  readonly valueText: string;
  readonly tone: 'positive' | 'negative' | 'capped' | 'neutral';
}

export interface StatPreviewDelta {
  readonly key: keyof PlayerStats;
  readonly beforeText: string;
  readonly afterText: string;
  readonly direction: 'up' | 'down' | 'capped' | 'danger';
}

export interface ItemPurchasePreview {
  readonly itemId: string;
  readonly projectedStats: PlayerStats;
  readonly deltas: readonly StatPreviewDelta[];
  readonly dangerNote: string | null;
}

export interface WickSectDelta {
  readonly sect: SectType;
  readonly sectName: string;
  readonly color: string;
  readonly beforeCount: number;
  readonly afterCount: number;
  readonly unlockedTier: {
    readonly requiredCount: number;
    readonly label: string;
    readonly description: string;
  } | null;
  readonly nextTierRequired: number | null;
}

export interface WickPurchasePreview {
  readonly wickId: string;
  readonly wickName: string;
  readonly isTwin: boolean;
  readonly phaseLabels: readonly string[];
  readonly sectDeltas: readonly WickSectDelta[];
  readonly unlockedTiers: readonly {
    readonly sect: SectType;
    readonly requiredCount: number;
    readonly label: string;
    readonly description: string;
  }[];
  readonly instantDiscountNote: string | null;
  readonly badgeLabel: string | null;
  readonly summaryText: string;
  readonly detailNote: string | null;
  /** 若该灯芯与已装灯芯存在核心机制互斥（如 泼墨全收 ↔ 燃灰窑），给出明确提醒 */
  readonly conflictWarning: string | null;
  /** 货架短标互斥提示（存在互斥时覆盖正向契合角标并关闭正向高亮） */
  readonly conflictBadgeLabel: string | null;
  readonly canEquip: boolean;
  readonly blockReason: string | null;
}

interface WickConflictRule {
  readonly conflictingWickId: string;
  readonly badgeLabel: string;
  readonly warningText: string;
}

const WICK_CONFLICT_RULES: Readonly<Record<string, readonly WickConflictRule[]>> = {
  wick_all_in_ink: [
    {
      conflictingWickId: 'wick_ash_kiln',
      badgeLabel: '互斥·燃灰窑',
      warningText: '互斥提醒：已装「燃灰窑」，全牌计分会使非计分伴弃牌归零，导致燃灰窑伴弃增幅与 ×2.65 失效',
    },
  ],
  wick_ash_kiln: [
    {
      conflictingWickId: 'wick_all_in_ink',
      badgeLabel: '互斥·泼墨全收',
      warningText: '互斥提醒：已装「泼墨全收」，全牌计分会使本芯伴弃增幅与 ×2.65 失效',
    },
  ],
  wick_snapped_string: [
    {
      conflictingWickId: 'wick_eternal_rime',
      badgeLabel: '互斥·玄冰魄',
      warningText: '互斥提醒：已装「玄冰魄」需留霜牌在手，而「断弦」需空手打出才触发 ×3.0',
    },
    {
      conflictingWickId: 'wick_frozen_sleeve',
      badgeLabel: '互斥·藏霜袖',
      warningText: '互斥提醒：已装「藏霜袖」需留霜牌在手，而「断弦」需空手打出才触发 ×3.0',
    },
  ],
  wick_eternal_rime: [
    {
      conflictingWickId: 'wick_snapped_string',
      badgeLabel: '互斥·断弦',
      warningText: '互斥提醒：已装「断弦」需空手打出，与本芯留手霜牌计数相冲',
    },
  ],
  wick_frozen_sleeve: [
    {
      conflictingWickId: 'wick_snapped_string',
      badgeLabel: '互斥·断弦',
      warningText: '互斥提醒：已装「断弦」需空手打出，与本芯留手霜牌计数相冲',
    },
  ],
};

export interface WeaponPurchasePreview {
  readonly weaponId: WeaponId;
  readonly weaponName: string;
  readonly tier: WeaponTier;
  readonly roleTag: string;
  readonly isMerge: boolean;
  readonly isCascadeMerge: boolean;
  readonly resultingTier: WeaponTier;
  readonly beforeDamage: number | null;
  readonly afterDamage: number;
  readonly cooldownSec: number;
  readonly beforePerk: string | null;
  readonly afterPerk: string;
  readonly matchedSlotIndices: readonly number[];
  readonly summaryText: string;
  readonly detailNote: string;
  readonly canEquip: boolean;
  readonly blockReason: string | null;
}

export const WEAPON_TIER_ACCENT: Readonly<Record<WeaponTier, string>> = {
  1: '#BFA272',
  2: UI_THEME.elements.frost,
  3: '#9A6BB8',
  4: UI_THEME.lanternWarm,
};

export const WEAPON_TIER_RARITY: Readonly<Record<WeaponTier, WickRarity>> = {
  1: 'common',
  2: 'uncommon',
  3: 'rare',
  4: 'legendary',
};

const ELEMENT_RANK_ORDER: Readonly<Record<ElementType, number>> = {
  ember: 0,
  frost: 1,
  thunder: 2,
  shadow: 3,
};

const RARITY_CN: Readonly<Record<WickRarity, string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

const ITEM_RARITY_ACCENT: Readonly<Record<WickRarity, string>> = {
  common: '#7A8E96',
  uncommon: UI_THEME.elements.frost,
  rare: '#9A6BB8',
  legendary: UI_THEME.lanternWarm,
};

const CARD_PACK_RARITY_ACCENT: Readonly<Record<WickRarity, string>> = {
  common: UI_THEME.elements.shadow,
  uncommon: UI_THEME.elements.frost,
  rare: '#9A6BB8',
  legendary: UI_THEME.lanternWarm,
};

const MANUAL_PACK_RARITY_ACCENT: Readonly<Record<WickRarity, string>> = {
  common: UI_THEME.elements.thunder,
  uncommon: UI_THEME.elements.frost,
  rare: '#9A6BB8',
  legendary: UI_THEME.lanternWarm,
};

const RARITY_DESC_ORDER: Readonly<Record<WickRarity, number>> = {
  legendary: 0,
  rare: 1,
  uncommon: 2,
  common: 3,
};

function countOwnedItemIds(ownedItemIds: readonly string[] | undefined, itemId: string): number {
  if (!ownedItemIds || ownedItemIds.length === 0) return 0;
  let count = 0;
  for (let i = 0; i < ownedItemIds.length; i++) {
    if (ownedItemIds[i] === itemId) count += 1;
  }
  return count;
}

function formatOwnedBadge(ownedCount: number, maxOwned?: number): string | undefined {
  if (maxOwned === 1) {
    return ownedCount >= 1 ? '已持 1/1' : '唯一';
  }
  if (maxOwned !== undefined) {
    return ownedCount > 0 ? `已持 ${ownedCount}/${maxOwned}` : `限持 ${maxOwned}`;
  }
  if (ownedCount > 0) {
    return `已持 ×${ownedCount}`;
  }
  return undefined;
}

/**
 * 按当前夜数返回左栏货架阶段徽标与悬停说明（纯中文无英文枚举）：
 * - 第 1–6 夜：初夜货架 · 凡/良品
 * - 第 7–13 夜：中夜秘市 · 珍/绝品初现
 * - 第 14–20 夜：终夜藏珍 · 绝品高率
 */
export function formatShopPhaseBadge(night: number): ShopPhaseBadge {
  if (night <= 6) {
    return {
      label: '初夜货架 · 凡/良品',
      title: '第 1–6 夜以凡品/良品为主，第 5 夜初现珍品',
    };
  }
  if (night <= 13) {
    return {
      label: '中夜秘市 · 珍/绝品初现',
      title: '第 7–13 夜珍品高率，第 9 夜解锁唯一绝品器物',
    };
  }
  return {
    label: '终夜藏珍 · 绝品高率',
    title: '第 14–20 夜珍品与绝品器物高概率现世',
  };
}

/**
 * 汇总玩家已持有的夜市器物（合并同名件数，按品阶 绝品→珍品→良品→凡品 降序，同品阶按首次入手顺序）。
 */
export function buildOwnedItemsSummary(
  ownedItemIds: readonly string[] | undefined,
  itemCatalog: Readonly<Record<string, ShopItemViewCatalogEntry>> = SHOP_ITEMS_BY_ID,
): readonly OwnedItemSummaryEntry[] {
  if (!ownedItemIds || ownedItemIds.length === 0) return [];

  const grouped = new Map<string, { count: number; firstIndex: number }>();
  for (let i = 0; i < ownedItemIds.length; i++) {
    const id = ownedItemIds[i]!;
    const existing = grouped.get(id);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(id, { count: 1, firstIndex: i });
    }
  }

  const entries: { readonly entry: OwnedItemSummaryEntry; readonly firstIndex: number }[] = [];
  for (const [itemId, meta] of grouped.entries()) {
    const def = itemCatalog[itemId];
    const rarity: WickRarity = def?.rarity ?? 'common';
    entries.push({
      firstIndex: meta.firstIndex,
      entry: {
        itemId,
        name: def?.name ?? '夜市器物',
        rarity,
        rarityLabel: RARITY_CN[rarity],
        accentColor: ITEM_RARITY_ACCENT[rarity],
        count: meta.count,
        ...(def?.maxOwned !== undefined ? { maxOwned: def.maxOwned } : {}),
        ...(def?.synergyTag !== undefined ? { synergyTag: def.synergyTag } : {}),
        pros: def?.pros ?? [],
        cons: def?.cons ?? [],
        shortEffect: def?.shortEffect ?? '',
      },
    });
  }

  entries.sort((a, b) => {
    const rarityDiff = RARITY_DESC_ORDER[a.entry.rarity] - RARITY_DESC_ORDER[b.entry.rarity];
    if (rarityDiff !== 0) return rarityDiff;
    return a.firstIndex - b.firstIndex;
  });

  return entries.map((e) => e.entry);
}

/**
 * 双曲线护甲等效减伤比例：`armor / (15 + armor)`（如 5 甲 = 25%，15 甲 = 50%）
 */
export function computeHyperbolicArmorReduction(armor: number): number {
  if (armor <= 0) return 0;
  return armor / (15 + armor);
}

/** 计算单个已装备灯芯卖出返还墨滴与展示文案（临时灯芯恒返 0 墨） */
export function computeWickSellRefund(
  wick: { readonly id: string; readonly temporary?: boolean },
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): { readonly refund: number; readonly label: string } {
  if (wick.temporary) {
    return { refund: 0, label: '临时 0 墨' };
  }
  const basePrice = wickCatalog[wick.id]?.price ?? 12;
  const refund = Math.max(1, Math.floor(basePrice * DECK_SERVICE_PRICING.wickSellRefundRate));
  return { refund, label: `卖出 +${refund} 墨` };
}

/** 计算单个已装备武器卖出返还墨滴（直接复用 shopEngine.getWeaponSellRefund 单一真相源） */
export function computeWeaponSellRefund(
  weapon: Pick<WeaponInstance, 'id' | 'tier'>,
  weaponCatalog: readonly ShopWeaponEntry[] = SHOP_WEAPON_CATALOG,
): { readonly refund: number; readonly label: string } {
  const refund = getWeaponSellRefund(weapon.id, weapon.tier, weaponCatalog);
  return { refund, label: `卖+${refund}墨` };
}

/**
 * 预览购入并装备指定货架灯芯后的门派 2/3/5 共鸣激活跃迁、触发阶段标签、夜市实时折扣与槽位/重名/并蒂拦截原因。
 */
export function previewWickPurchaseResonance(
  player: ShopPlayerSnapshot,
  item: Pick<WickShelfItem, 'wickId' | 'name' | 'sect' | 'secondarySect' | 'isTwin'>,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): WickPurchasePreview {
  const wickDef = wickCatalog[item.wickId];
  const equippedCounts = countEquippedSects(player.wicks, wickCatalog);

  const rawSecondary = item.secondarySect ?? wickDef?.secondarySect;
  const effectiveSecondary =
    rawSecondary !== undefined && rawSecondary !== item.sect ? rawSecondary : undefined;
  const candidateSects: readonly SectType[] =
    effectiveSecondary !== undefined ? [item.sect, effectiveSecondary] : [item.sect];
  const isTwin = effectiveSecondary !== undefined || item.isTwin;

  const alreadyEquipped = player.wicks.some((w) => w.id === item.wickId);
  const currentTwinCount = countTwinWicks(player.wicks, wickCatalog);

  let blockReason: string | null = null;
  if (alreadyEquipped) {
    blockReason = '已装备同名灯芯';
  } else if (player.wicks.length >= player.maxWickSlots) {
    blockReason = `灯芯 ${player.maxWickSlots} 槽已满（右侧可卖旧腾槽）`;
  } else if (
    isTwin &&
    currentTwinCount >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks
  ) {
    blockReason = `并蒂已达上限 (${currentTwinCount}/${DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks})`;
  }
  const canEquip = blockReason === null;

  const sectDeltas: WickSectDelta[] = [];
  const unlockedTiers: {
    readonly sect: SectType;
    readonly requiredCount: number;
    readonly label: string;
    readonly description: string;
  }[] = [];

  const isSlotsFull = player.wicks.length >= player.maxWickSlots;
  const dualLimitReached =
    isTwin && currentTwinCount >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks;
  const requiresSwap = !alreadyEquipped && (isSlotsFull || dualLimitReached);

  let selectedAfterCounts: Record<SectType, number> | null = null;
  if (requiresSwap) {
    const addedWick: WickState = {
      id: item.wickId,
      sect: item.sect,
      ...(effectiveSecondary !== undefined ? { secondarySect: effectiveSecondary } : {}),
      stacks: 0,
    };
    const allSects: readonly SectType[] = ['ember', 'frost', 'thunder', 'shadow', 'misc'];
    let bestSlot: {
      readonly afterCounts: Record<SectType, number>;
      readonly unlockedCount: number;
      readonly maxUnlockedRequired: number;
      readonly candidateNetGain: number;
      readonly lostTierCount: number;
      readonly lostTierWeight: number;
    } | null = null;

    for (let idx = 0; idx < player.wicks.length; idx++) {
      const remainingWicks = player.wicks.filter((_, i) => i !== idx);
      if (
        isTwin &&
        countTwinWicks(remainingWicks, wickCatalog) >=
          DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks
      ) {
        continue;
      }
      const afterCounts = countEquippedSects([...remainingWicks, addedWick], wickCatalog);
      let unlockedCount = 0;
      let maxUnlockedRequired = 0;
      let candidateNetGain = 0;
      for (let c = 0; c < candidateSects.length; c++) {
        const sect = candidateSects[c]!;
        const beforeCount = equippedCounts[sect];
        const afterCount = afterCounts[sect];
        candidateNetGain += afterCount - beforeCount;
        const tiers = SECTS[sect].tiers;
        for (let t = 0; t < tiers.length; t++) {
          const req = tiers[t]!.requiredCount;
          if (beforeCount < req && afterCount >= req) {
            unlockedCount += 1;
            if (req > maxUnlockedRequired) {
              maxUnlockedRequired = req;
            }
          }
        }
      }
      let lostTierCount = 0;
      let lostTierWeight = 0;
      for (let s = 0; s < allSects.length; s++) {
        const sect = allSects[s]!;
        const beforeCount = equippedCounts[sect];
        const afterCount = afterCounts[sect];
        if (afterCount >= beforeCount) continue;
        const tiers = SECTS[sect].tiers;
        for (let t = 0; t < tiers.length; t++) {
          const req = tiers[t]!.requiredCount;
          if (beforeCount >= req && afterCount < req) {
            lostTierCount += 1;
            lostTierWeight += req;
          }
        }
      }

      if (
        bestSlot === null ||
        unlockedCount > bestSlot.unlockedCount ||
        (unlockedCount === bestSlot.unlockedCount &&
          maxUnlockedRequired > bestSlot.maxUnlockedRequired) ||
        (unlockedCount === bestSlot.unlockedCount &&
          maxUnlockedRequired === bestSlot.maxUnlockedRequired &&
          candidateNetGain > bestSlot.candidateNetGain) ||
        (unlockedCount === bestSlot.unlockedCount &&
          maxUnlockedRequired === bestSlot.maxUnlockedRequired &&
          candidateNetGain === bestSlot.candidateNetGain &&
          lostTierCount < bestSlot.lostTierCount) ||
        (unlockedCount === bestSlot.unlockedCount &&
          maxUnlockedRequired === bestSlot.maxUnlockedRequired &&
          candidateNetGain === bestSlot.candidateNetGain &&
          lostTierCount === bestSlot.lostTierCount &&
          lostTierWeight < bestSlot.lostTierWeight)
      ) {
        bestSlot = {
          afterCounts,
          unlockedCount,
          maxUnlockedRequired,
          candidateNetGain,
          lostTierCount,
          lostTierWeight,
        };
      }
    }

    selectedAfterCounts = bestSlot ? bestSlot.afterCounts : equippedCounts;
  }

  for (let i = 0; i < candidateSects.length; i++) {
    const sect = candidateSects[i]!;
    const sectEntry = SECTS[sect];
    const beforeCount = equippedCounts[sect];
    const afterCount = alreadyEquipped
      ? beforeCount
      : selectedAfterCounts !== null
        ? selectedAfterCounts[sect]
        : Math.min(player.maxWickSlots, beforeCount + 1);

    let unlockedTier: WickSectDelta['unlockedTier'] = null;
    let nextTierRequired: number | null = null;

    for (let t = 0; t < sectEntry.tiers.length; t++) {
      const tier = sectEntry.tiers[t]!;
      if (beforeCount < tier.requiredCount && afterCount >= tier.requiredCount) {
        unlockedTier = {
          requiredCount: tier.requiredCount,
          label: tier.label,
          description: tier.description,
        };
      }
      if (nextTierRequired === null && tier.requiredCount > afterCount) {
        nextTierRequired = tier.requiredCount;
      }
    }

    sectDeltas.push({
      sect,
      sectName: sectEntry.name,
      color: getSectColor(sect),
      beforeCount,
      afterCount,
      unlockedTier,
      nextTierRequired,
    });

    if (unlockedTier !== null) {
      unlockedTiers.push({
        sect,
        requiredCount: unlockedTier.requiredCount,
        label: unlockedTier.label,
        description: unlockedTier.description,
      });
    }
  }

  const shopPriceMult = wickDef?.ruleModifiers?.shopPriceMult;
  const hasShopDiscount =
    shopPriceMult !== undefined &&
    Number.isFinite(shopPriceMult) &&
    shopPriceMult > 0 &&
    shopPriceMult < 1;
  const isDiscountWick = item.wickId === 'wick_night_peddler' || hasShopDiscount;
  const discountDigits = hasShopDiscount ? Math.round(shopPriceMult * 100) : 85;

  const nightEndInkHook = wickDef?.eventHooks?.find(
    (hook) => hook.event === 'on_night_end' && hook.effect === 'gain_ink',
  );
  const nightEndInkAmount =
    typeof nightEndInkHook?.params?.amount === 'number' && nightEndInkHook.params.amount > 0
      ? nightEndInkHook.params.amount
      : item.wickId === 'wick_night_peddler'
        ? 8
        : 0;

  const instantDiscountNote =
    isDiscountWick && !alreadyEquipped
      ? nightEndInkAmount > 0
        ? `购后本夜剩余货架立刻享 ${discountDigits} 折，且每夜多得 +${nightEndInkAmount} 墨滴`
        : `购后本夜剩余货架立刻享 ${discountDigits} 折`
      : null;

  let badgeLabel: string | null = null;
  if (!alreadyEquipped) {
    if (unlockedTiers.length >= 2) {
      badgeLabel = `激活 ${unlockedTiers
        .map((u) => `${u.requiredCount}${SECTS[u.sect].name.slice(0, 1)}`)
        .join('+')}！`;
    } else if (unlockedTiers.length === 1) {
      const only = unlockedTiers[0]!;
      const shortSect = SECTS[only.sect].name.slice(0, 1);
      badgeLabel =
        only.requiredCount >= 5
          ? `满 ${only.requiredCount}${shortSect}质变！`
          : `激活 ${only.requiredCount}${shortSect}！`;
    } else if (isDiscountWick) {
      badgeLabel =
        nightEndInkAmount > 0
          ? `全场${discountDigits}折 · +${nightEndInkAmount}墨`
          : `全场${discountDigits}折`;
    }
  }

  const stepTexts = sectDeltas.map((delta) => {
    const shortSect = delta.sectName.slice(0, 1);
    if (delta.unlockedTier !== null) {
      if (delta.unlockedTier.requiredCount >= 5) {
        return `${shortSect} ${delta.beforeCount}→${delta.afterCount}（满 ${delta.unlockedTier.requiredCount}${shortSect}质变！）`;
      }
      return `${shortSect} ${delta.beforeCount}→${delta.afterCount}（激活「${delta.unlockedTier.label}」）`;
    }
    if (delta.nextTierRequired !== null) {
      const remaining = delta.nextTierRequired - delta.afterCount;
      return `${shortSect} ${delta.beforeCount}→${delta.afterCount}（距 ${delta.nextTierRequired}${shortSect} 差 ${remaining} 枚）`;
    }
    return `${shortSect} ${delta.beforeCount}→${delta.afterCount}（已满 5 档）`;
  });

  const summaryText =
    blockReason !== null
      ? `无法直接装备「${item.name}」：${blockReason}`
      : `预览装备「${item.name}」：${stepTexts.join(' · ')}`;

  const baseDesc = wickDef?.description ?? null;
  const tierSummary =
    unlockedTiers.length > 0
      ? unlockedTiers.map((u) => `${u.label}：${u.description}`).join('；')
      : null;
  const extraParts: string[] = [];
  if (!alreadyEquipped) {
    if (tierSummary !== null) {
      extraParts.push(`激活：${tierSummary}`);
    }
    if (instantDiscountNote !== null) {
      extraParts.push(instantDiscountNote);
    }
  }
  const detailNote =
    baseDesc !== null
      ? extraParts.length > 0
        ? `${baseDesc} ｜ ${extraParts.join('；')}`
        : baseDesc
      : extraParts.length > 0
        ? extraParts.join('；')
        : null;

  const conflictRules = !alreadyEquipped ? WICK_CONFLICT_RULES[item.wickId] : undefined;
  let conflictWarning: string | null = null;
  let conflictBadgeLabel: string | null = null;
  if (conflictRules) {
    for (let i = 0; i < conflictRules.length; i++) {
      const rule = conflictRules[i]!;
      if (player.wicks.some((w) => w.id === rule.conflictingWickId)) {
        conflictWarning = rule.warningText;
        conflictBadgeLabel = rule.badgeLabel;
        break;
      }
    }
  }
  if (!alreadyEquipped && conflictWarning === null && item.wickId === 'wick_all_in_ink') {
    let inkSealCount = 0;
    for (let i = 0; i < player.deck.length; i++) {
      if (player.deck[i]!.seal === 'ink_seal') {
        inkSealCount += 1;
      }
    }
    if (inkSealCount >= 2) {
      conflictBadgeLabel = '互斥·墨封牌组';
      conflictWarning = `互斥提醒：当前牌组含 ${inkSealCount} 张「墨封」，全牌计分会令主动打牌时的伴弃墨爆失效（仅剩满手燃尽可触发）`;
    }
  }
  if (
    !alreadyEquipped &&
    conflictWarning === null &&
    canEquip &&
    item.wickId === 'wick_hollow_lantern' &&
    player.wicks.length >= player.maxWickSlots - 1
  ) {
    conflictBadgeLabel = '满槽将失效';
    conflictWarning = `空槽提醒：购入后 ${player.maxWickSlots} 槽将全部占满（空槽归零），「空壳灯」倍率会降为 ×1.0，需保留空槽才能生效`;
  }

  let prerequisiteNote: string | null = null;
  if (!alreadyEquipped) {
    if (
      item.wickId === 'wick_scorch_seal' &&
      !player.deck.some((c) => c.seal === 'cinnabar')
    ) {
      prerequisiteNote = '前置提示：当前牌组 0 张朱砂牌，买后需在中栏封「朱砂」蜡封才会触发';
    } else if (
      item.wickId === 'wick_celadon_glaze' &&
      !player.deck.some((c) => c.seal === 'glaze')
    ) {
      prerequisiteNote = '前置提示：当前牌组 0 张琉璃牌，买后需在中栏封「琉璃」蜡封才会触发';
    }
  }
  const finalDetailNote =
    prerequisiteNote !== null
      ? detailNote !== null
        ? `${detailNote} ｜ ${prerequisiteNote}`
        : prerequisiteNote
      : detailNote;

  return {
    wickId: item.wickId,
    wickName: item.name,
    isTwin,
    phaseLabels: getWickPhaseLabels(wickDef),
    sectDeltas,
    unlockedTiers,
    instantDiscountNote,
    badgeLabel,
    summaryText,
    detailNote: finalDetailNote,
    conflictWarning,
    conflictBadgeLabel,
    canEquip,
    blockReason,
  };
}

/**
 * 预览购入并装备/合成指定货架兵刃后的 T1→T4 伤害与成长特性跃迁、级联合阶参与槽位下标及满槽卖旧提示。
 */
export function previewWeaponPurchase(
  player: ShopPlayerSnapshot,
  item: Pick<WeaponShelfItem, 'weaponId' | 'tier' | 'name' | 'roleTag' | 'tierPerk'>,
): WeaponPurchasePreview {
  const spec = SHOP_WEAPON_SPECS_BY_ID[item.weaponId];
  const mergeCheck = tryAddOrMergeWeapon(
    player.weapons,
    { id: item.weaponId, tier: item.tier, cooldownRemaining: 0 },
    player.maxWeaponSlots,
  );
  const isMerge = mergeCheck.ok && mergeCheck.merged;
  const isCascadeMerge = isMerge && mergeCheck.resultingTier >= item.tier + 2;
  const resultingTier: WeaponTier = isMerge ? mergeCheck.resultingTier : item.tier;

  const matchedSlotIndices: number[] = [];
  if (isMerge) {
    const used = new Set<number>();
    for (let t = item.tier; t < resultingTier; t++) {
      for (let i = 0; i < player.weapons.length; i++) {
        const wp = player.weapons[i]!;
        if (!used.has(i) && wp.id === item.weaponId && wp.tier === t) {
          used.add(i);
          matchedSlotIndices.push(i);
          break;
        }
      }
    }
  }

  const baseSummary = formatWeaponTierStatSummary(item.weaponId, item.tier);
  const afterSummary = formatWeaponTierStatSummary(item.weaponId, resultingTier);
  const beforeDamage = isMerge ? baseSummary.damage : null;
  const afterDamage = afterSummary.damage;
  const cooldownSec = afterSummary.cooldownSec;
  const beforePerk = isMerge ? baseSummary.perk : null;
  const afterPerk = afterSummary.perk;
  const canEquip = mergeCheck.ok;
  const blockReason = mergeCheck.ok ? null : `武器 ${player.maxWeaponSlots} 槽已满（右侧可卖旧腾槽）`;

  let summaryText: string;
  if (!canEquip) {
    summaryText = `无法直接装备「${spec.name}」：${blockReason}`;
  } else if (isCascadeMerge) {
    summaryText = `级联合阶「${spec.name}」T${item.tier} → T${resultingTier}：${baseSummary.damage} → ${afterSummary.damage} 伤`;
  } else if (isMerge) {
    summaryText = `合成升阶「${spec.name}」T${item.tier} → T${resultingTier}：${baseSummary.damage} → ${afterSummary.damage} 伤`;
  } else {
    summaryText = `预览装备「${spec.name} · T${item.tier}」：${afterSummary.damage} 伤 · ${afterSummary.cooldownSec}s`;
  }

  const detailNote = isMerge
    ? `成长特性：${baseSummary.perk} → ${afterSummary.perk}（冷却 ${afterSummary.cooldownSec}s）`
    : `${spec.roleTag} · ${afterSummary.perk}（${spec.shortEffect}）`;

  return {
    weaponId: item.weaponId,
    weaponName: spec.name,
    tier: item.tier,
    roleTag: item.roleTag ?? spec.roleTag,
    isMerge,
    isCascadeMerge,
    resultingTier,
    beforeDamage,
    afterDamage,
    cooldownSec,
    beforePerk,
    afterPerk,
    matchedSlotIndices,
    summaryText,
    detailNote,
    canEquip,
    blockReason,
  };
}

/**
 * 格式化 8 格货架商品视图模型：
 * - 精准预判武器 T1→T4 级联合成升阶、分阶色带、职能与特性徽标及满槽卖旧指引
 * - 精准预判灯芯 2/3/5 门派共鸣激活、触发阶段、5 槽上限、重名限制与「并蒂」2 件硬上限，并产出可读原因
 * - 精准呈现器物四品阶色带、流派契合标记、唯一/限持件数上限与禁购原因
 */
export function buildShopShelfViewModels(
  state: ShopState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  itemCatalog: Readonly<Record<string, ShopItemViewCatalogEntry>> = SHOP_ITEMS_BY_ID,
): readonly ShelfCardViewModel[] {
  const hasPendingCardPack = state.pendingCardPack !== null;
  const hasPendingManualPack = state.pendingManualPack !== null;
  const equippedSects = new Set<SectType>();
  for (let i = 0; i < player.wicks.length; i++) {
    const w = player.wicks[i]!;
    equippedSects.add(w.sect);
    const secondary = w.secondarySect ?? wickCatalog[w.id]?.secondarySect;
    if (secondary) {
      equippedSects.add(secondary);
    }
  }

  return state.slots.map((item): ShelfCardViewModel => {
    const canAfford = player.inkDrops >= item.price;
    let categoryLabel = '';
    let subtitle = '';
    let accentColor: string = UI_THEME.lanternWarm;
    let secondaryAccentColor: string | undefined;
    let mergePreviewTier: WeaponTier | null = null;
    let pros: readonly string[] = [];
    let cons: readonly string[] = [];
    let disabledReason: string | null = null;
    let rarity: WickRarity | undefined;
    let isLegendary: boolean | undefined;
    let synergyTag: string | undefined;
    let synergyMatched: boolean | undefined;
    let hasConflict: boolean | undefined;
    let fitReason: string | undefined;
    let ownedBadge: string | undefined;

    const formatSectListCn = (sects: readonly SectType[]): string =>
      sects.map((s) => SECTS[s].name).join('/');

    if (item.sold) {
      disabledReason = '已售罄';
    } else if (hasPendingCardPack) {
      disabledReason = '请先完成符牌包选牌';
    } else if (hasPendingManualPack) {
      disabledReason = '请先完成秘籍卷轴选诀';
    } else if (!canAfford) {
      disabledReason = `墨滴不足（差 ${item.price - player.inkDrops}）`;
    }

    switch (item.category) {
      case 'weapon': {
        const preview = previewWeaponPurchase(player, item);
        const spec = SHOP_WEAPON_SPECS_BY_ID[item.weaponId];
        const tierSummary = formatWeaponTierStatSummary(item.weaponId, item.tier);

        categoryLabel = '武器';
        rarity = WEAPON_TIER_RARITY[item.tier];
        isLegendary = item.tier >= 4;
        accentColor = WEAPON_TIER_ACCENT[item.tier];
        subtitle = `T${item.tier} 兵刃 · ${tierSummary.damage} 伤 · ${tierSummary.cooldownSec}s`;
        mergePreviewTier = !item.sold && preview.isMerge ? preview.resultingTier : null;
        synergyTag = item.roleTag ?? spec.roleTag;
        const matchedWeaponSects =
          spec.affinitySects?.filter((s) => equippedSects.has(s)) ?? [];
        synergyMatched =
          !item.sold && (preview.isMerge || matchedWeaponSects.length > 0);
        if (!item.sold) {
          if (preview.isMerge) {
            fitReason = `可与现有「${spec.name}」合成升至 T${preview.resultingTier}`;
          } else if (matchedWeaponSects.length > 0) {
            fitReason = `契合当前${formatSectListCn(matchedWeaponSects)}构筑节奏`;
          } else if (spec.affinitySects && spec.affinitySects.length > 0 && player.wicks.length > 0) {
            fitReason = `偏向${formatSectListCn(spec.affinitySects)}节奏，也可按需补自动火力`;
          } else {
            fitReason = `${spec.roleTag}：自动攻击稳定补输出`;
          }
        }
        ownedBadge = item.tierPerk ?? tierSummary.perk;

        if (!disabledReason && preview.blockReason) {
          disabledReason = preview.blockReason;
        }
        break;
      }

      case 'wick': {
        const wickDef = wickCatalog[item.wickId];
        const preview = previewWickPurchaseResonance(player, item, wickCatalog);

        categoryLabel = '灯芯';
        rarity = item.rarity;
        isLegendary = item.rarity === 'legendary';
        accentColor = getSectColor(item.sect);
        if (item.secondarySect) {
          secondaryAccentColor = getSectColor(item.secondarySect);
          subtitle = `并蒂 · ${SECTS[item.sect].name.slice(0, 1)}+${SECTS[item.secondarySect].name.slice(0, 1)} · ${RARITY_CN[item.rarity]}`;
        } else {
          subtitle = `${SECTS[item.sect].name} · ${RARITY_CN[item.rarity]}`;
        }

        const fallbackTag =
          item.synergyTag ?? (wickDef ? deriveWickSynergyTag(wickDef) : undefined);
        const alreadyEquipped = preview.blockReason === '已装备同名灯芯';
        const wickConflict = !item.sold && !alreadyEquipped && preview.conflictWarning !== null;
        const missingSealPrereq =
          !item.sold && !alreadyEquipped && !wickConflict
            ? item.wickId === 'wick_scorch_seal' && !player.deck.some((c) => c.seal === 'cinnabar')
              ? '当前牌组 0 张朱砂牌，买后需在中栏封「朱砂」蜡封才会触发'
              : item.wickId === 'wick_celadon_glaze' && !player.deck.some((c) => c.seal === 'glaze')
                ? '当前牌组 0 张琉璃牌，买后需在中栏封「琉璃」蜡封才会触发'
                : null
            : null;
        const effectiveSecondary = item.secondarySect ?? wickDef?.secondarySect;
        const walkerSignatureSect = WALKER_SIGNATURE_SECT[player.walkerId];
        const matchesWalkerSignature =
          walkerSignatureSect !== undefined &&
          (item.sect === walkerSignatureSect ||
            (effectiveSecondary !== undefined &&
              effectiveSecondary !== item.sect &&
              effectiveSecondary === walkerSignatureSect));
        const isExclusiveForWalker =
          wickDef?.exclusiveWalkerIds !== undefined &&
          wickDef.exclusiveWalkerIds.includes(player.walkerId);
        const isWalkerStarterAffinity =
          player.wicks.length === 0 &&
          !item.sold &&
          !alreadyEquipped &&
          !wickConflict &&
          missingSealPrereq === null &&
          (matchesWalkerSignature || isExclusiveForWalker);
        const walkerName = WALKERS_BY_ID[player.walkerId].name;
        const starterAffinityTag = isWalkerStarterAffinity ? `契合${walkerName}` : undefined;
        hasConflict = wickConflict;
        synergyTag =
          item.sold || alreadyEquipped
            ? fallbackTag
            : (preview.conflictBadgeLabel ?? preview.badgeLabel ?? starterAffinityTag ?? fallbackTag);
        synergyMatched =
          !item.sold &&
          !alreadyEquipped &&
          !wickConflict &&
          (preview.unlockedTiers.length > 0 ||
            preview.sectDeltas.some((d) => d.beforeCount > 0) ||
            preview.instantDiscountNote !== null ||
            item.wickId === 'wick_night_peddler' ||
            isWalkerStarterAffinity);
        if (!item.sold && !alreadyEquipped) {
          if (wickConflict && preview.conflictWarning) {
            fitReason = preview.conflictWarning;
          } else if (missingSealPrereq) {
            fitReason = missingSealPrereq;
          } else if (preview.unlockedTiers.length > 0) {
            fitReason = `购入即激活「${preview.unlockedTiers.map((u) => u.label).join(' + ')}」门派共鸣`;
          } else if (preview.instantDiscountNote) {
            fitReason = preview.instantDiscountNote;
          } else {
            const matchedDeltas = preview.sectDeltas.filter((d) => d.beforeCount > 0);
            if (matchedDeltas.length > 0) {
              fitReason = `推进现有${matchedDeltas.map((d) => `${d.sectName}(${d.beforeCount}→${d.afterCount})`).join('、')}共鸣进度`;
            } else if (player.wicks.length > 0) {
              const wickSects: SectType[] = item.secondarySect
                ? [item.sect, item.secondarySect]
                : [item.sect];
              fitReason =
                item.sect === 'misc' && !item.secondarySect
                  ? '通用杂家灯芯，不挑元素，可补功能或凑 2/3 杂共鸣'
                  : `属${formatSectListCn(wickSects)}，与当前已装门派不同色（可双修或留墨刷新）`;
            } else if (isWalkerStarterAffinity) {
              const walkerReason = WALKER_BUILD_ELEMENT_HINT[player.walkerId]?.reason;
              fitReason = isExclusiveForWalker
                ? player.walkerId === 'formation_master'
                  ? `契合「${walkerName}」专属落桩引阵体系，可作本局起手核心`
                  : `「${walkerName}」专属灯芯，可作本局起手核心`
                : walkerReason && walkerSignatureSect !== undefined
                  ? `${walkerReason}，可作本局${SECTS[walkerSignatureSect].name}起手核心`
                  : `契合「${walkerName}」起手方向，后续同门派可凑 2/3/5 共鸣`;
            } else {
              fitReason = `可作本局${SECTS[item.sect].name}起手核心，后续同门派可凑 2/3/5 共鸣`;
            }
          }
        }
        ownedBadge = preview.phaseLabels[0];

        if (!disabledReason && preview.blockReason) {
          disabledReason = preview.blockReason;
        }
        break;
      }

      case 'item': {
        const itemDef = itemCatalog[item.itemId];
        const effectiveMaxOwned = item.maxOwned ?? itemDef?.maxOwned;
        const ownedCount = countOwnedItemIds(player.ownedItemIds, item.itemId);

        categoryLabel = '道具';
        rarity = item.rarity;
        isLegendary = item.rarity === 'legendary';
        accentColor = ITEM_RARITY_ACCENT[item.rarity];
        subtitle =
          effectiveMaxOwned === 1
            ? `${RARITY_CN[item.rarity]} · 唯一器物`
            : `${RARITY_CN[item.rarity]}器物`;
        synergyTag = item.synergyTag ?? itemDef?.synergyTag;
        const matchedItemSects =
          itemDef?.affinitySects?.filter((sect) => equippedSects.has(sect)) ?? [];
        synergyMatched = matchedItemSects.length > 0;
        if (!item.sold) {
          if (matchedItemSects.length > 0) {
            fitReason = `契合当前${formatSectListCn(matchedItemSects)}构筑需求`;
          } else if (itemDef?.affinitySects && itemDef.affinitySects.length > 0 && player.wicks.length > 0) {
            fitReason = `偏配${formatSectListCn(itemDef.affinitySects)}，也可按面板缺口补属性`;
          } else {
            fitReason = '通用属性器物，悬停可对比右侧 13 项属性变化';
          }
        }
        ownedBadge = formatOwnedBadge(ownedCount, effectiveMaxOwned);

        if (itemDef) {
          pros = itemDef.pros;
          cons = itemDef.cons;
        }
        if (!disabledReason && effectiveMaxOwned !== undefined && ownedCount >= effectiveMaxOwned) {
          disabledReason =
            effectiveMaxOwned === 1
              ? '已持有唯一器物'
              : `已达持有上限 (${ownedCount}/${effectiveMaxOwned})`;
        }
        break;
      }

      case 'card_pack': {
        const packDef = item.packId ? CARD_PACKS_BY_ID[item.packId] : undefined;
        const packRarity: WickRarity = item.rarity ?? packDef?.rarity ?? 'common';
        const guaranteedSeal = Boolean(item.guaranteedSeal || packDef?.guaranteedSeal);
        const affinitySects = packDef?.affinitySects;

        categoryLabel = '符牌包';
        rarity = packRarity;
        isLegendary = packRarity === 'legendary';
        accentColor = CARD_PACK_RARITY_ACCENT[packRarity];
        subtitle = `${RARITY_CN[packRarity]} · ${item.offerCount} 选 ${item.pickCount}${guaranteedSeal ? '（全封蜡）' : ''}`;
        synergyTag = item.synergyTag ?? packDef?.synergyTag;
        const matchedPackSects =
          affinitySects && affinitySects.length >= 1 && affinitySects.length <= 4
            ? affinitySects.filter((sect) => equippedSects.has(sect))
            : [];
        synergyMatched = matchedPackSects.length > 0;
        const effectivePickCount = Math.max(1, Math.floor(item.pickCount ?? packDef?.pickCount ?? 1));
        const remainingDeckSlots = DECK_SERVICE_PRICING.maxDeckSize - player.deck.length;
        const capClampHint =
          !item.sold && remainingDeckSlots > 0 && effectivePickCount > remainingDeckSlots
            ? `牌库仅余 ${remainingDeckSlots} 位，本包仅可选 ${remainingDeckSlots} 张`
            : null;
        if (!item.sold) {
          if (matchedPackSects.length > 0) {
            fitReason = `偏出${formatSectListCn(matchedPackSects)}构筑所需符牌，打开后逐张标明配适理由`;
          } else if (
            affinitySects &&
            affinitySects.length >= 1 &&
            affinitySects.length <= 4 &&
            player.wicks.length > 0
          ) {
            fitReason = `偏出${formatSectListCn(affinitySects)}符牌，与当前门派不同色（怕稀释牌组可跳过）`;
          } else {
            fitReason = '开包后逐张标出构筑配适度与库内张数，不合适可跳过保精简';
          }
          if (capClampHint) {
            fitReason = `${capClampHint}；${fitReason}`;
            cons = [capClampHint];
          }
        }
        if (!disabledReason && player.deck.length >= DECK_SERVICE_PRICING.maxDeckSize) {
          disabledReason = `牌组已达上限 (${player.deck.length}/${DECK_SERVICE_PRICING.maxDeckSize})`;
        }
        break;
      }

      case 'manual': {
        const packDef = item.packId ? MANUAL_PACKS_BY_ID[item.packId] : undefined;
        const packRarity: WickRarity = item.rarity ?? packDef?.rarity ?? 'common';
        const packKind = item.packKind ?? packDef?.kind ?? 'standard';
        const offerCount = item.offerCount ?? packDef?.offerCount ?? 3;
        const pickCount = item.pickCount ?? packDef?.pickCount ?? 1;
        const levelsPerPick = Math.max(
          1,
          Math.floor(item.levelsPerPick ?? packDef?.levelsPerPick ?? 1),
        );
        const affinitySects = packDef?.affinitySects;

        categoryLabel = '秘籍卷轴';
        rarity = packRarity;
        isLegendary = packRarity === 'legendary';
        accentColor = MANUAL_PACK_RARITY_ACCENT[packRarity];
        subtitle = `${RARITY_CN[packRarity]} · ${offerCount} 选 ${pickCount}${levelsPerPick > 1 ? ` · 每本 +${levelsPerPick} 级` : ' · +1 级'}`;
        synergyTag = item.synergyTag ?? packDef?.synergyTag;
        const matchedManualSects =
          affinitySects && affinitySects.length >= 1 && affinitySects.length <= 4
            ? affinitySects.filter((sect) => equippedSects.has(sect))
            : [];
        if (matchedManualSects.length > 0) {
          synergyMatched = true;
          if (!item.sold) {
            fitReason = `含当前${formatSectListCn(matchedManualSects)}主力牌型诀谱，永久拉高牌型基分`;
          }
        } else if (packKind === 'sect_codex') {
          synergyMatched = player.wicks.length >= 1;
          if (!item.sold) {
            fitReason =
              player.wicks.length >= 1
                ? '按当前已装门派定向出卷，直升主力牌型等级'
                : '装上门派灯芯后可定向出对应主力牌型诀谱';
          }
        } else {
          synergyMatched = false;
          if (!item.sold) {
            fitReason =
              affinitySects &&
              affinitySects.length >= 1 &&
              affinitySects.length <= 4 &&
              player.wicks.length > 0
                ? `偏重${formatSectListCn(affinitySects)}牌型，打开后可对照牌库适性再选`
                : '打开后逐张标出当前构筑主力牌型与真实基础分跃迁';
          }
        }
        if (
          !item.sold &&
          !hasPendingCardPack &&
          !hasPendingManualPack &&
          areAllManualLevelsMaxed(player.manualLevels)
        ) {
          disabledReason = `全部诀谱已满 Lv.${MAX_MANUAL_LEVEL}`;
        }
        break;
      }
    }

    return {
      item,
      categoryLabel,
      subtitle,
      accentColor,
      secondaryAccentColor,
      canAfford,
      canBuy: disabledReason === null,
      disabledReason,
      mergePreviewTier,
      pros,
      cons,
      ...(rarity !== undefined ? { rarity } : {}),
      ...(isLegendary !== undefined ? { isLegendary } : {}),
      ...(synergyTag !== undefined ? { synergyTag } : {}),
      ...(synergyMatched !== undefined ? { synergyMatched } : {}),
      ...(hasConflict ? { hasConflict: true } : {}),
      ...(fitReason !== undefined ? { fitReason } : {}),
      ...(ownedBadge !== undefined ? { ownedBadge } : {}),
    };
  });
}

function computeLongestRankChain(
  counts: Readonly<Record<number, number>>,
  maxRank: number,
  maxGap: number,
  minCount: number,
): number {
  const maxStep = 1 + Math.max(0, Math.floor(maxGap));
  let best = 0;
  let cur = 0;
  let prevRank: number | null = null;
  for (let r = 1; r <= maxRank; r++) {
    if ((counts[r] ?? 0) >= minCount) {
      if (prevRank !== null && r - prevRank <= maxStep) {
        cur += 1;
      } else {
        cur = 1;
      }
      prevRank = r;
      if (cur > best) best = cur;
    }
  }
  return best;
}

/**
 * 按「按元素」或「按点数（10→1）」稳定排序中栏牌组，便于同素构筑或重牌/顺子构筑快速定位改造目标。
 */
export function sortDeckCards(cards: readonly Card[], sortMode: ShopDeckSortMode): Card[] {
  return [...cards].sort((a, b) => {
    if (sortMode === 'build') {
      const sealDiff = (b.seal !== 'none' ? 1 : 0) - (a.seal !== 'none' ? 1 : 0);
      if (sealDiff !== 0) return sealDiff;
      if (b.rank !== a.rank) return b.rank - a.rank;
      const elDiff = ELEMENT_RANK_ORDER[a.element] - ELEMENT_RANK_ORDER[b.element];
      if (elDiff !== 0) return elDiff;
      return a.id.localeCompare(b.id);
    }
    if (sortMode === 'rank') {
      if (b.rank !== a.rank) return b.rank - a.rank;
      const elDiff = ELEMENT_RANK_ORDER[a.element] - ELEMENT_RANK_ORDER[b.element];
      if (elDiff !== 0) return elDiff;
      return a.id.localeCompare(b.id);
    }
    const elDiff = ELEMENT_RANK_ORDER[a.element] - ELEMENT_RANK_ORDER[b.element];
    if (elDiff !== 0) return elDiff;
    if (b.rank !== a.rank) return b.rank - a.rank;
    return a.id.localeCompare(b.id);
  });
}

function collectEffectiveStraightThinRanks(
  rankCounts: Readonly<Record<number, number>>,
  activeMaxRank: number,
  straightMin: number,
  straightMaxGap: number,
): { readonly effectiveThinRanks: number[]; readonly solidChain: number } {
  const solidChain = computeLongestRankChain(rankCounts, activeMaxRank, straightMaxGap, 2);
  const rawThin: number[] = [];
  for (let r = 1; r <= activeMaxRank; r++) {
    if ((rankCounts[r] ?? 0) <= 1) {
      rawThin.push(r);
    }
  }
  if (straightMaxGap <= 0 || solidChain < straightMin) {
    return { effectiveThinRanks: rawThin, solidChain };
  }

  const maxStep = 1 + straightMaxGap;
  const solidRanks: number[] = [];
  for (let r = 1; r <= activeMaxRank; r++) {
    if ((rankCounts[r] ?? 0) >= 2) {
      solidRanks.push(r);
    }
  }
  const minSolid = solidRanks[0] ?? 1;
  const maxSolid = solidRanks[solidRanks.length - 1] ?? activeMaxRank;

  const chains: { readonly start: number; readonly end: number; readonly len: number }[] = [];
  let cStart = -1;
  let cPrev = -1;
  let cLen = 0;
  for (let i = 0; i < solidRanks.length; i++) {
    const r = solidRanks[i]!;
    if (cPrev !== -1 && r - cPrev <= maxStep) {
      cPrev = r;
      cLen += 1;
    } else {
      if (cLen >= straightMin) {
        chains.push({ start: cStart, end: cPrev, len: cLen });
      }
      cStart = r;
      cPrev = r;
      cLen = 1;
    }
  }
  if (cLen >= straightMin) {
    chains.push({ start: cStart, end: cPrev, len: cLen });
  }
  if (chains.length === 0) {
    return { effectiveThinRanks: rawThin, solidChain };
  }

  const effectiveThinRanks = rawThin.filter((r) => {
    for (let i = 0; i < chains.length; i++) {
      const ch = chains[i]!;
      // 链内相邻稳固点步长 <= 1+straightMaxGap，中间点被安全桥接
      if (r > ch.start && r < ch.end) {
        return false;
      }
      // 完整容跳链两翼的紧邻边点（如纯奇 1,3,5,7,9 时的 10 点，或纯偶 2,4,6,8,10 时的 1 点）
      if (r > ch.end && r - ch.end <= straightMaxGap && r > maxSolid) {
        return false;
      }
      if (r < ch.start && ch.start - r <= straightMaxGap && r < minSolid) {
        return false;
      }
    }
    return true;
  });

  return { effectiveThinRanks, solidChain };
}

/**
 * 构建中栏 10→1 点数分布直方条视图模型：
 * - 自动识别 32 张 1–8 点短卷（不把 9/10 点误报为顺子缺口）；
 * - 按当前构筑高亮堆叠主点（重牌/两对）或顺子薄弱点（顺子，兼容跳电弧容跳桥接不误报跳过点），同素/泼墨流派绝不误报缺号。
 */
export function buildDeckRankDistributionView(
  deck: readonly Card[],
  wicks?: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): DeckRankDistributionView {
  const rankCounts: Record<number, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
    10: 0,
  };
  for (let i = 0; i < deck.length; i++) {
    const r = deck[i]!.rank;
    if (r >= 1 && r <= 10) {
      rankCounts[r] = (rankCounts[r] ?? 0) + 1;
    }
  }

  let maxCount = 0;
  let peakRank: number | null = null;
  for (let r = 10; r >= 1; r--) {
    const cnt = rankCounts[r] ?? 0;
    if (cnt > maxCount) {
      maxCount = cnt;
      peakRank = r;
    }
  }

  const hasHighRanks910 = (rankCounts[9] ?? 0) > 0 || (rankCounts[10] ?? 0) > 0;
  const activeMaxRank = deck.length > 0 && !hasHighRanks910 ? 8 : 10;
  const profile = wicks && wicks.length > 0 ? deriveBuildTargetProfile(wicks, wickCatalog) : null;
  const targetSet = new Set(profile?.targetHandTypes ?? []);
  const evalOpts = wicks && wicks.length > 0 ? collectHandEvalOptions(wicks, wickCatalog) : {};
  const straightMin = evalOpts.straightMinCards ?? 5;
  const straightMaxGap = Math.max(0, Math.floor(evalOpts.straightMaxGap ?? 0));
  const isStraightFocus = targetSet.has('straight');
  const isRankStackFocus =
    !isStraightFocus &&
    (targetSet.has('three_of_a_kind') ||
      targetSet.has('four_of_a_kind') ||
      targetSet.has('five_of_a_kind') ||
      targetSet.has('full_house') ||
      targetSet.has('two_pair') ||
      profile?.requiresFusion === true);
  const suppressGapAlert =
    !isStraightFocus &&
    (targetSet.has('flush') ||
      evalOpts.allCardsScore === true ||
      profile?.prefersCompanionDiscard === true);

  const straightThinInfo =
    deck.length > 0 && isStraightFocus
      ? collectEffectiveStraightThinRanks(rankCounts, activeMaxRank, straightMin, straightMaxGap)
      : null;
  const effectiveStraightThinSet = new Set(straightThinInfo?.effectiveThinRanks ?? []);

  const entries: DeckRankBarEntry[] = [];
  const scarceRanks: number[] = [];
  let minActiveCount = Number.POSITIVE_INFINITY;

  for (let r = 10; r >= 1; r--) {
    const count = rankCounts[r] ?? 0;
    if (r <= activeMaxRank && count < minActiveCount) {
      minActiveCount = count;
    }
    const inActiveRange = r <= activeMaxRank;
    let tone: DeckRankTone = 'normal';
    let title: string;

    if (deck.length === 0) {
      title = `${r} 点 · 0 张`;
    } else if (!inActiveRange && count === 0) {
      title = `${r} 点 · 0 张（当前短卷 1–8 点范围外）`;
    } else if (isStraightFocus) {
      if (inActiveRange && effectiveStraightThinSet.has(r)) {
        tone = 'scarce';
        scarceRanks.push(r);
        title =
          count > 0
            ? `${r} 点 · ${count} 张（顺子薄弱点，建议调点补齐；点击聚焦）`
            : `${r} 点 · 0 张（顺子缺口，建议调点补齐）`;
      } else if (inActiveRange && count <= 1 && straightMaxGap > 0) {
        title =
          count > 0
            ? `${r} 点 · ${count} 张（已由容跳 ${straightMaxGap} 点规则桥接；点击聚焦）`
            : `${r} 点 · 0 张（已由容跳 ${straightMaxGap} 点规则桥接）`;
      } else if (count >= 6) {
        tone = 'peak';
        title = `${r} 点 · ${count} 张（叠点偏厚，可调点 ±1 补邻位顺子；点击聚焦）`;
      } else {
        title = `${r} 点 · ${count} 张（悬停/点击聚焦此点数）`;
      }
    } else if (isRankStackFocus) {
      if (count >= 5) {
        tone = 'peak';
        title = `${r} 点 · ${count} 张（主力叠点，优先拓印/调点凑大牌；点击聚焦）`;
      } else {
        title = `${r} 点 · ${count} 张（悬停/点击聚焦此点数）`;
      }
    } else if (suppressGapAlert) {
      if (count >= 6) {
        tone = 'peak';
        title = `${r} 点 · ${count} 张（高密度点数；点击聚焦）`;
      } else {
        title = `${r} 点 · ${count} 张（悬停/点击聚焦此点数）`;
      }
    } else {
      if (count >= 5) {
        tone = 'peak';
        title = `${r} 点 · ${count} 张（高密度叠点；点击聚焦）`;
      } else if (inActiveRange && count === 0) {
        tone = 'scarce';
        scarceRanks.push(r);
        title = `${r} 点 · 0 张（当前牌组缺少此点数）`;
      } else {
        title = `${r} 点 · ${count} 张（悬停/点击聚焦此点数）`;
      }
    }

    entries.push({
      rank: r,
      count,
      tone,
      ratio: maxCount > 0 ? Number((count / maxCount).toFixed(3)) : 0,
      title,
    });
  }

  let summaryHint = '';
  if (deck.length > 0) {
    if (isStraightFocus) {
      summaryHint =
        scarceRanks.length > 0
          ? `薄弱 ${scarceRanks.slice(0, 3).map((r) => `${r}点`).join('、')}`
          : straightMaxGap > 0 && minActiveCount <= 1
            ? `容跳${straightMaxGap}点连号齐备`
            : `1–${activeMaxRank}点齐备（最薄${minActiveCount}张）`;
    } else if (peakRank !== null && maxCount >= 5) {
      summaryHint = `主叠 ${peakRank}点×${maxCount}`;
    } else if (activeMaxRank === 8) {
      summaryHint = '短卷 1–8 点 · 点数聚焦';
    } else {
      summaryHint = '悬停/点击点数聚焦';
    }
  }

  return {
    entries,
    maxCount,
    peakRank,
    peakCount: maxCount,
    activeMaxRank,
    summaryHint,
  };
}

/**
 * 构建秘籍卷轴弹窗顶部的当前构筑与牌组概况栏（与符牌包弹窗视觉/口径统一）。
 */
export function buildManualPackDeckSummary(
  player: Pick<ShopPlayerSnapshot, 'deck' | 'wicks'>,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ManualPackDeckSummary {
  const buildProfile =
    player.wicks.length > 0 ? deriveBuildTargetProfile(player.wicks, wickCatalog) : null;
  const elCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  for (let i = 0; i < player.deck.length; i++) {
    elCounts[player.deck[i]!.element] += 1;
  }
  const rankDist = buildDeckRankDistributionView(player.deck, player.wicks, wickCatalog);
  const activeEntries = rankDist.entries.filter((e) => e.rank <= rankDist.activeMaxRank);
  const allActiveUniform =
    activeEntries.length > 0 && activeEntries.every((e) => e.count === rankDist.peakCount);
  const peakNote =
    rankDist.peakRank !== null && rankDist.peakCount > 0
      ? allActiveUniform && rankDist.peakCount < 5
        ? ` · 各点均衡 ×${rankDist.peakCount}`
        : ` · 最高叠点 ${rankDist.peakRank}点×${rankDist.peakCount}`
      : '';
  return {
    buildBadge: buildProfile?.summaryBadge ?? null,
    deckSummaryText: `当前牌组 ${player.deck.length}/${DECK_SERVICE_PRICING.maxDeckSize} 张 · ${formatElementCountSummary(elCounts)}${peakNote}`,
  };
}

function evaluateManualDeckFit(
  handType: HandType,
  deck: readonly Card[],
  evalOpts: HandEvalOptions,
  rankDist: DeckRankDistributionView,
  elementCounts: Readonly<Record<ElementType, number>>,
  elRankCounts: Readonly<Record<ElementType, Readonly<Record<number, number>>>>,
): { readonly hint: string; readonly tone: ManualDeckFitTone } {
  const total = deck.length;
  const flushMin = evalOpts.flushMinCards ?? 5;
  const straightMin = evalOpts.straightMinCards ?? 5;
  const straightMaxGap = Math.max(0, Math.floor(evalOpts.straightMaxGap ?? 0));
  const activeMaxRank = rankDist.activeMaxRank;

  const rankCounts: Record<number, number> = {};
  let ranksWith2Plus = 0;
  let ranksWith3Plus = 0;
  let ranksWith4Plus = 0;
  let multiElPairRanks = 0;
  for (let i = 0; i < rankDist.entries.length; i++) {
    const e = rankDist.entries[i]!;
    rankCounts[e.rank] = e.count;
    if (e.count >= 2) {
      ranksWith2Plus += 1;
      let distinctElsAtRank = 0;
      for (let ei = 0; ei < ELEMENTS.length; ei++) {
        if ((elRankCounts[ELEMENTS[ei]!]?.[e.rank] ?? 0) >= 1) {
          distinctElsAtRank += 1;
        }
      }
      if (distinctElsAtRank >= 2) {
        multiElPairRanks += 1;
      }
    }
    if (e.count >= 3) ranksWith3Plus += 1;
    if (e.count >= 4) ranksWith4Plus += 1;
  }

  let dominantEl: ElementType = 'ember';
  let dominantCount = -1;
  let elementsWith2Plus = 0;
  for (let i = 0; i < ELEMENTS.length; i++) {
    const el = ELEMENTS[i]!;
    const cnt = elementCounts[el];
    if (cnt >= 2) elementsWith2Plus += 1;
    if (cnt > dominantCount) {
      dominantCount = cnt;
      dominantEl = el;
    }
  }
  let tiedTopElements = 0;
  for (let i = 0; i < ELEMENTS.length; i++) {
    if (elementCounts[ELEMENTS[i]!] === dominantCount) {
      tiedTopElements += 1;
    }
  }
  const dominantPct = Math.round((dominantCount / total) * 100);
  const peakRank = rankDist.peakRank ?? 1;
  const peakCount = rankDist.peakCount;

  switch (handType) {
    case 'flush': {
      const ruleNote = flushMin < 5 ? ` · ${flushMin}张即同素` : '';
      if (dominantCount < flushMin) {
        return {
          hint: `⚠ 单色最多仅 ${dominantCount} 张（不足 ${flushMin} 张同素）`,
          tone: 'caution',
        };
      }
      if (
        tiedTopElements === 1 &&
        (dominantCount / total >= 0.4 || (flushMin <= 4 && dominantCount / total >= 0.34))
      ) {
        return {
          hint: `${ELEMENT_META[dominantEl].name}牌 ${dominantCount}/${total}（${dominantPct}%${ruleNote}）· 极易同素`,
          tone: 'strong',
        };
      }
      if (tiedTopElements > 1) {
        return {
          hint: `多色均衡（最高各 ${dominantCount}/${total}，${dominantPct}%${ruleNote}）`,
          tone: 'neutral',
        };
      }
      return {
        hint: `最高 ${ELEMENT_META[dominantEl].name}牌 ${dominantCount}/${total}（${dominantPct}%${ruleNote}）`,
        tone: 'neutral',
      };
    }
    case 'straight_flush': {
      const sfNeed = Math.max(flushMin, straightMin);
      let bestEl: ElementType = dominantEl;
      let bestChain = 0;
      let bestElCount = 0;
      for (let i = 0; i < ELEMENTS.length; i++) {
        const el = ELEMENTS[i]!;
        const chain = computeLongestRankChain(elRankCounts[el], activeMaxRank, straightMaxGap, 1);
        if (chain > bestChain || (chain === bestChain && elementCounts[el] > bestElCount)) {
          bestChain = chain;
          bestEl = el;
          bestElCount = elementCounts[el];
        }
      }
      if (bestChain < sfNeed) {
        return {
          hint: `⚠ 单色连号不足 ${sfNeed} 张（暂难凑同素顺）`,
          tone: 'caution',
        };
      }
      if (bestElCount / total >= 0.38) {
        return {
          hint: `${ELEMENT_META[bestEl].name}牌 ${bestElCount}/${total}（${Math.round((bestElCount / total) * 100)}%）· 具备同素顺底牌`,
          tone: 'strong',
        };
      }
      return {
        hint: `${ELEMENT_META[bestEl].name}牌含 ${bestChain} 连号（${sfNeed}张成同素顺）`,
        tone: 'neutral',
      };
    }
    case 'straight': {
      const presentChain = computeLongestRankChain(rankCounts, activeMaxRank, straightMaxGap, 1);
      const { effectiveThinRanks, solidChain } = collectEffectiveStraightThinRanks(
        rankCounts,
        activeMaxRank,
        straightMin,
        straightMaxGap,
      );
      const ruleTag = `${straightMin}张成顺${straightMaxGap > 0 ? `·容跳${straightMaxGap}点` : ''}`;
      if (presentChain < straightMin) {
        return {
          hint: `⚠ 连号断档（当前无法凑 ${straightMin} 张顺子）`,
          tone: 'caution',
        };
      }
      const hasEffectiveZeroGap = effectiveThinRanks.some((r) => (rankCounts[r] ?? 0) === 0);
      if (solidChain >= straightMin && !hasEffectiveZeroGap && effectiveThinRanks.length <= 1) {
        return {
          hint:
            straightMaxGap > 0 && effectiveThinRanks.length === 0
              ? `容跳连号充裕（${ruleTag}）`
              : `1–${activeMaxRank} 点连号充裕（${ruleTag}）`,
          tone: 'strong',
        };
      }
      return {
        hint: `${effectiveThinRanks.slice(0, 2).join('/')}点偏薄（${ruleTag}）`,
        tone: 'neutral',
      };
    }
    case 'five_of_a_kind': {
      if (peakCount < 5) {
        return {
          hint: `⚠ 最高 ${peakRank}点×${peakCount}（暂不足 5 张，需拓印/调点）`,
          tone: 'caution',
        };
      }
      if (peakCount >= 6) {
        return {
          hint: `主叠 ${peakRank}点×${peakCount} · 易凑五条`,
          tone: 'strong',
        };
      }
      return {
        hint: `主叠 ${peakRank}点×5（可成五条，续叠更稳）`,
        tone: 'neutral',
      };
    }
    case 'four_of_a_kind': {
      if (peakCount < 4) {
        return {
          hint: `⚠ 最高 ${peakRank}点×${peakCount}（暂不足 4 张）`,
          tone: 'caution',
        };
      }
      if (peakCount >= 6) {
        return {
          hint: `主叠 ${peakRank}点×${peakCount} · 易成四条`,
          tone: 'strong',
        };
      }
      return {
        hint: `最高 ${peakRank}点×${peakCount}（可成四条）`,
        tone: 'neutral',
      };
    }
    case 'three_of_a_kind': {
      if (peakCount < 3) {
        return {
          hint: `⚠ 最高 ${peakRank}点×${peakCount}（暂不足 3 张）`,
          tone: 'caution',
        };
      }
      if (peakCount >= 5) {
        return {
          hint: `主叠 ${peakRank}点×${peakCount} · 稳出三条`,
          tone: 'strong',
        };
      }
      return {
        hint: `最高 ${peakRank}点×${peakCount} · 常规可凑三条`,
        tone: 'neutral',
      };
    }
    case 'full_house': {
      if (ranksWith3Plus < 1 || ranksWith2Plus < 2) {
        return {
          hint: '⚠ 重牌偏散（暂难稳定凑葫芦）',
          tone: 'caution',
        };
      }
      if (peakCount >= 5 && ranksWith3Plus >= 2) {
        return {
          hint: `主叠 ${peakRank}点×${peakCount} · 易凑葫芦`,
          tone: 'strong',
        };
      }
      return {
        hint: `含 ${ranksWith3Plus} 组三张以上点数 · 可凑葫芦`,
        tone: 'neutral',
      };
    }
    case 'two_pair': {
      if (ranksWith2Plus < 2) {
        return {
          hint: '⚠ 成对点数不足 2 组',
          tone: 'caution',
        };
      }
      if (evalOpts.allowPairFusion && elementsWith2Plus >= 2) {
        return {
          hint: '已持双引 · 4 张 2+2 融合享 ×1.68',
          tone: 'strong',
        };
      }
      if (total <= 34 || ranksWith4Plus >= 2) {
        return {
          hint: `${total} 张牌库紧凑 · 高频成两对`,
          tone: 'strong',
        };
      }
      return {
        hint:
          elementsWith2Plus >= 2
            ? '常规易成两对（4 张双元素可触发融合）'
            : '常规易成两对（当前偏单色，双元素才可融合）',
        tone: 'neutral',
      };
    }
    case 'pair': {
      if (ranksWith2Plus < 1) {
        return {
          hint: '⚠ 牌库暂无重复点数',
          tone: 'caution',
        };
      }
      if (evalOpts.allowPairFusion && multiElPairRanks >= 1) {
        return {
          hint: '已持双引 · 异色对子 1+1 即可融合',
          tone: 'strong',
        };
      }
      if (total <= 34) {
        return {
          hint: `${total} 张短卷节奏快 · 稳定兜底对子`,
          tone: 'strong',
        };
      }
      return {
        hint: '全牌库高频稳健兜底牌型',
        tone: 'neutral',
      };
    }
    case 'high_card':
    default: {
      if (evalOpts.allCardsScore) {
        return {
          hint: '泼墨全收已激活 · ≥3 张散牌全计分主力',
          tone: 'strong',
        };
      }
      return {
        hint: '仅散牌兜底（主力构筑优先升成牌）',
        tone: 'neutral',
      };
    }
  }
}

function isManualLevelMaxed(
  manualLevels: Readonly<Partial<ManualLevelMap>>,
  handType: HandType,
): boolean {
  return resolveEffectiveManualLevel(handType, manualLevels).effectiveLevel >= MAX_MANUAL_LEVEL;
}

function areAllManualLevelsMaxed(
  manualLevels: Readonly<Partial<ManualLevelMap>>,
): boolean {
  return HAND_TYPES_ASCENDING.every((ht) => isManualLevelMaxed(manualLevels, ht));
}

/**
 * 构建秘籍卷轴浮层展示数据（100% 纯中文牌型名与实时等级数值跃迁，支持多选与多级直冲，
 * 并基于 `deriveBuildTargetProfile(wicks)` 与可选当前牌组 `deck` 标出构筑主力、基础分增幅及真实牌组适性）。
 */
export function buildManualPackChoicesViewModel(
  pending: PendingManualPack,
  manualLevels: Readonly<Partial<ManualLevelMap>>,
  wicks?: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  deck?: readonly Card[],
  allHandBaseMultBonus = 0,
): readonly ManualPackChoiceViewModel[] {
  const levelsPerPick = Math.max(1, Math.floor(pending.levelsPerPick ?? 1));
  const buildProfile =
    wicks && wicks.length > 0 ? deriveBuildTargetProfile(wicks, wickCatalog) : null;
  const coreHandSet = buildProfile ? new Set(buildProfile.targetHandTypes) : null;
  const hasDeck = Boolean(deck && deck.length > 0);
  const evalOpts = wicks && wicks.length > 0 ? collectHandEvalOptions(wicks, wickCatalog) : {};
  const tempLevelBonus =
    wicks && wicks.length > 0 && countEquippedSects(wicks, wickCatalog).misc >= 5 ? 1 : 0;
  const baseMultBonus =
    Number.isFinite(allHandBaseMultBonus) && allHandBaseMultBonus > 0
      ? Math.floor(allHandBaseMultBonus)
      : 0;
  const rankDist = hasDeck ? buildDeckRankDistributionView(deck!, wicks, wickCatalog) : null;
  const elementCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  const elRankCounts: Record<ElementType, Record<number, number>> = {
    ember: {},
    frost: {},
    thunder: {},
    shadow: {},
  };
  if (hasDeck) {
    for (let i = 0; i < deck!.length; i++) {
      const c = deck![i]!;
      elementCounts[c.element] += 1;
      elRankCounts[c.element][c.rank] = (elRankCounts[c.element][c.rank] ?? 0) + 1;
    }
  }

  return pending.choices.map((handType, choiceIndex) => {
    const base = HAND_BASE_STATS[handType];
    const resolvedCurrent = resolveEffectiveManualLevel(handType, manualLevels);
    const currentLevel = resolvedCurrent.ownLevel;
    const isAlreadyMaxed = currentLevel >= MAX_MANUAL_LEVEL;
    const nextLevel = isAlreadyMaxed
      ? currentLevel
      : Math.min(MAX_MANUAL_LEVEL, currentLevel + levelsPerPick);
    const actualLevelsGained = nextLevel - currentLevel;
    const willReachCap = !isAlreadyMaxed && nextLevel >= MAX_MANUAL_LEVEL;
    const isCappedPartialGain = !isAlreadyMaxed && actualLevelsGained < levelsPerPick;
    const resolvedNext = resolveEffectiveManualLevel(handType, {
      ...manualLevels,
      [handType]: nextLevel,
    });
    const effectiveCurrentLevel = resolvedCurrent.effectiveLevel;
    const effectiveNextLevel = resolvedNext.effectiveLevel;
    const effectiveCurrentOffset = effectiveCurrentLevel - 1 + tempLevelBonus;
    const effectiveNextOffset = effectiveNextLevel - 1 + tempLevelBonus;
    const currentChips = base.baseChips + effectiveCurrentOffset * base.chipsPerLevel;
    const currentMult =
      base.baseMult + baseMultBonus + effectiveCurrentOffset * base.multPerLevel;
    const nextChips = base.baseChips + effectiveNextOffset * base.chipsPerLevel;
    const nextMult =
      base.baseMult + baseMultBonus + effectiveNextOffset * base.multPerLevel;
    const deltaChips = nextChips - currentChips;
    const deltaMult = nextMult - currentMult;
    const handPowerMult = resolveHandPowerMult(handType, 1, base.handPowerMult);
    const currentBaseScore = Math.round(currentChips * Math.max(1, currentMult * handPowerMult));
    const nextBaseScore = Math.round(nextChips * Math.max(1, nextMult * handPowerMult));
    const baseScoreGainPct =
      currentBaseScore > 0
        ? Math.round(((nextBaseScore - currentBaseScore) / currentBaseScore) * 100)
        : 0;
    const powerNote =
      handType === 'high_card'
        ? ` · 单张×${handPowerMult}`
        : handPowerMult !== 1
          ? ` · ×${handPowerMult}威能`
          : '';
    const baseScoreJumpText = `基础分 ${currentBaseScore} → ${nextBaseScore}（+${baseScoreGainPct}%${powerNote}）`;
    const inheritedParent = resolvedCurrent.inheritedFrom;
    const inheritedParentName = inheritedParent !== null ? HAND_BASE_STATS[inheritedParent].name : null;
    const isInheritancePlateau =
      inheritedParentName !== null && effectiveNextLevel === effectiveCurrentLevel;
    const effectiveLevelGain = effectiveNextLevel - effectiveCurrentLevel;
    const plateauHint =
      isInheritancePlateau
        ? `已承「${inheritedParentName}」Lv.${effectiveCurrentLevel}（本卷暂不增实分）`
        : null;
    const growthText = isAlreadyMaxed
      ? `已达研习上限 Lv.${MAX_MANUAL_LEVEL}`
      : isInheritancePlateau
        ? plateauHint!
        : inheritedParentName !== null && effectiveLevelGain < actualLevelsGained
          ? `+${deltaChips} 筹码 / +${deltaMult} 倍率（已承「${inheritedParentName}」Lv.${effectiveCurrentLevel}，实增 +${effectiveLevelGain} 级${willReachCap ? '·满' : ''}）`
          : isCappedPartialGain
            ? `+${deltaChips} 筹码 / +${deltaMult} 倍率（实增 +${actualLevelsGained} 级·满）`
            : actualLevelsGained > 1
              ? `+${deltaChips} 筹码 / +${deltaMult} 倍率（+${actualLevelsGained} 级${willReachCap ? '·满' : ''}）`
              : willReachCap
                ? `+${deltaChips} 筹码 / +${deltaMult} 倍率（满）`
                : `+${deltaChips} 筹码 / +${deltaMult} 倍率`;
    const isBuildCore = Boolean(coreHandSet?.has(handType));
    const fit =
      hasDeck && rankDist
        ? evaluateManualDeckFit(handType, deck!, evalOpts, rankDist, elementCounts, elRankCounts)
        : null;
    const deckFitHint =
      plateauHint !== null
        ? fit
          ? `${plateauHint} · ${fit.hint}`
          : plateauHint
        : fit?.hint;
    const deckFitTone: ManualDeckFitTone | undefined =
      plateauHint !== null ? 'caution' : fit?.tone;

    return {
      choiceIndex,
      handType,
      handName: base.name,
      manualName: base.manualName,
      description: base.description,
      currentLevel,
      nextLevel,
      effectiveCurrentLevel,
      effectiveNextLevel,
      inheritedFrom: inheritedParent,
      levelsPerPick,
      actualLevelsGained,
      currentChips,
      currentMult,
      nextChips,
      nextMult,
      chipsPerLevel: base.chipsPerLevel,
      multPerLevel: base.multPerLevel,
      growthText,
      currentBaseScore,
      nextBaseScore,
      baseScoreGainPct,
      baseScoreJumpText,
      handPowerMult,
      tempLevelBonus,
      baseMultBonus,
      ...(deckFitHint !== undefined ? { deckFitHint, deckFitTone: deckFitTone ?? 'neutral' } : {}),
      ...(isBuildCore
        ? { isBuildCore: true, buildBadge: buildProfile!.summaryBadge }
        : {}),
    };
  });
}

/**
 * 校验中栏单张符牌在当前交互模式下的可选性（如染墨禁点同色、调点禁越界、拓印禁满 6 份）。
 */
export function getDeckCardActionEligibility(
  card: Card,
  mode: DeckServiceInteractMode,
  deckVm: DeckOverviewViewModel,
  options: { readonly dyeTargetElement?: ElementType; readonly sealTarget?: ActiveWaxSeal } = {},
): { readonly eligible: boolean; readonly reason: string | null } {
  if (mode === 'browse') {
    return { eligible: false, reason: null };
  }
  if (mode === 'incinerate') {
    return deckVm.canIncinerate
      ? { eligible: true, reason: null }
      : { eligible: false, reason: deckVm.incinerateDisabledReason };
  }
  if (mode === 'apply_seal') {
    if (options.sealTarget && card.seal === options.sealTarget) {
      return {
        eligible: false,
        reason: `已带有「${WAX_SEALS[options.sealTarget].name}」蜡封`,
      };
    }
    return { eligible: true, reason: null };
  }
  if (mode === 'dye') {
    if (!deckVm.canDye) {
      return { eligible: false, reason: deckVm.dyeDisabledReason };
    }
    const target = options.dyeTargetElement ?? 'ember';
    if (card.element === target) {
      return {
        eligible: false,
        reason: `已是${ELEMENT_META[target].name}元素，无法重复染墨`,
      };
    }
    const targetCopies = deckVm.cardCopyCounts[`${target}:${card.rank}`] ?? 0;
    if (targetCopies >= deckVm.maxCopiesPerRankElement) {
      return {
        eligible: false,
        reason: `目标「${ELEMENT_META[target].name} ${card.rank}」已达 ${deckVm.maxCopiesPerRankElement} 份上限`,
      };
    }
    return { eligible: true, reason: null };
  }
  if (mode === 'tune_up') {
    if (!deckVm.canTune) {
      return { eligible: false, reason: deckVm.tuneDisabledReason };
    }
    if (card.rank >= 10) {
      return { eligible: false, reason: '已达最高 10 点，无法 +1' };
    }
    const targetCopies = deckVm.cardCopyCounts[`${card.element}:${card.rank + 1}`] ?? 0;
    if (targetCopies >= deckVm.maxCopiesPerRankElement) {
      return {
        eligible: false,
        reason: `目标「${ELEMENT_META[card.element].name} ${card.rank + 1}」已达 ${deckVm.maxCopiesPerRankElement} 份上限`,
      };
    }
    return { eligible: true, reason: null };
  }
  if (mode === 'tune_down') {
    if (!deckVm.canTune) {
      return { eligible: false, reason: deckVm.tuneDisabledReason };
    }
    if (card.rank <= 1) {
      return { eligible: false, reason: '已达最低 1 点，无法 -1' };
    }
    const targetCopies = deckVm.cardCopyCounts[`${card.element}:${card.rank - 1}`] ?? 0;
    if (targetCopies >= deckVm.maxCopiesPerRankElement) {
      return {
        eligible: false,
        reason: `目标「${ELEMENT_META[card.element].name} ${card.rank - 1}」已达 ${deckVm.maxCopiesPerRankElement} 份上限`,
      };
    }
    return { eligible: true, reason: null };
  }
  if (mode === 'duplicate') {
    if (!deckVm.canDuplicate) {
      return { eligible: false, reason: deckVm.duplicateDisabledReason };
    }
    const copies = deckVm.cardCopyCounts[`${card.element}:${card.rank}`] ?? 0;
    if (copies >= deckVm.maxCopiesPerRankElement) {
      return {
        eligible: false,
        reason: `同点同色已达 ${deckVm.maxCopiesPerRankElement} 份上限`,
      };
    }
    return { eligible: true, reason: null };
  }
  return { eligible: false, reason: null };
}

/**
 * 构建中栏牌组排序、元素与蜡封统计、全部牌组服务（加牌/焚化/染墨/调点/拓印/封蜡）定价与可用态视图模型。
 */
export function buildDeckOverviewViewModel(
  state: ShopState,
  player: ShopPlayerSnapshot,
  options?: number | ShopConfig,
): DeckOverviewViewModel {
  const elementCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  const rankCounts: Record<number, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
    10: 0,
  };
  const sealCounts: Record<ActiveWaxSeal, number> = {
    gold_wax: 0,
    cinnabar: 0,
    glaze: 0,
    ink_seal: 0,
  };
  const cardCopyCounts: Record<string, number> = {};
  let unsealedCount = 0;

  for (const card of player.deck) {
    elementCounts[card.element] += 1;
    if (card.rank >= 1 && card.rank <= 10) {
      rankCounts[card.rank] = (rankCounts[card.rank] ?? 0) + 1;
    }
    const sig = `${card.element}:${card.rank}`;
    cardCopyCounts[sig] = (cardCopyCounts[sig] ?? 0) + 1;
    if (card.seal === 'none') {
      unsealedCount += 1;
    } else {
      sealCounts[card.seal] += 1;
    }
  }

  const sortedCards = sortDeckCards(player.deck, 'element');

  const pendingBlockReason =
    state.pendingCardPack !== null
      ? '请先处理符牌包'
      : state.pendingManualPack !== null
        ? '请先处理秘籍卷轴'
        : null;

  const configOverride: ShopConfig | undefined =
    typeof options === 'number' ? { minDeckSize: options } : options;
  const baseExternalMult = resolveExternalPriceMult(undefined, state);
  const overrideExternalMult = resolveExternalPriceMult(configOverride, state);
  const effectiveState: ShopState =
    overrideExternalMult === baseExternalMult
      ? state
      : {
          ...state,
          priceMult: Number(
            (state.priceMult * (overrideExternalMult / baseExternalMult)).toFixed(4),
          ),
          externalPriceMult: overrideExternalMult,
        };

  const maxDeckSize = DECK_SERVICE_PRICING.maxDeckSize;
  const addCardPrice = getAddCardPrice(effectiveState);
  let addCardDisabledReason: string | null = pendingBlockReason;
  if (!addCardDisabledReason) {
    if (player.deck.length >= maxDeckSize) {
      addCardDisabledReason = `牌组已达上限 (${player.deck.length}/${maxDeckSize})`;
    } else if (player.inkDrops < addCardPrice) {
      addCardDisabledReason = `墨滴不足（需 ${addCardPrice}）`;
    }
  }

  const incineratePrice = getIncineratePrice(effectiveState, configOverride);
  const incinerateMaxPerNight = DECK_SERVICE_PRICING.incineratePerNightLimit;
  const incinerateRemainingThisNight = Math.max(
    0,
    incinerateMaxPerNight - effectiveState.incinerateCountThisNight,
  );
  const minDeckSize = resolveMinDeckSize(configOverride, effectiveState);

  let incinerateDisabledReason: string | null = pendingBlockReason;
  if (!incinerateDisabledReason) {
    if (incinerateRemainingThisNight <= 0) {
      incinerateDisabledReason = `本夜焚化次数已用尽 (0/${incinerateMaxPerNight})`;
    } else if (player.deck.length <= minDeckSize) {
      incinerateDisabledReason = `牌组达最低保护下限 (${minDeckSize}张)`;
    } else if (player.inkDrops < incineratePrice) {
      incinerateDisabledReason = `墨滴不足（需 ${incineratePrice}）`;
    }
  }

  const dyePrice = getDyeCardPrice(effectiveState);
  const dyeMaxPerNight = DECK_SERVICE_PRICING.dyePerNightLimit;
  const dyeRemainingThisNight = Math.max(0, dyeMaxPerNight - effectiveState.dyeCountThisNight);
  let dyeDisabledReason: string | null = pendingBlockReason;
  if (!dyeDisabledReason) {
    if (dyeRemainingThisNight <= 0) {
      dyeDisabledReason = `本夜染墨次数已用尽 (0/${dyeMaxPerNight})`;
    } else if (player.inkDrops < dyePrice) {
      dyeDisabledReason = `墨滴不足（需 ${dyePrice}）`;
    }
  }

  const tunePrice = getTuneCardRankPrice(effectiveState);
  const tuneMaxPerNight = DECK_SERVICE_PRICING.tunePerNightLimit;
  const tuneRemainingThisNight = Math.max(0, tuneMaxPerNight - effectiveState.tuneCountThisNight);
  let tuneDisabledReason: string | null = pendingBlockReason;
  if (!tuneDisabledReason) {
    if (tuneRemainingThisNight <= 0) {
      tuneDisabledReason = `本夜调点次数已用尽 (0/${tuneMaxPerNight})`;
    } else if (player.inkDrops < tunePrice) {
      tuneDisabledReason = `墨滴不足（需 ${tunePrice}）`;
    }
  }

  const duplicatePrice = getDuplicateCardPrice(effectiveState);
  const duplicateMaxPerNight = DECK_SERVICE_PRICING.duplicatePerNightLimit;
  const duplicateRemainingThisNight = Math.max(
    0,
    duplicateMaxPerNight - effectiveState.duplicateCountThisNight,
  );
  const maxCopiesPerRankElement = DECK_SERVICE_PRICING.maxCopiesPerRankElement;
  let duplicateDisabledReason: string | null = pendingBlockReason;
  if (!duplicateDisabledReason) {
    if (duplicateRemainingThisNight <= 0) {
      duplicateDisabledReason = `本夜拓印次数已用尽 (0/${duplicateMaxPerNight})`;
    } else if (player.deck.length >= maxDeckSize) {
      duplicateDisabledReason = `牌组已达上限 (${maxDeckSize}张)`;
    } else if (player.inkDrops < duplicatePrice) {
      duplicateDisabledReason = `墨滴不足（需 ${duplicatePrice}）`;
    }
  }

  const sealPrices: Record<ActiveWaxSeal, number> = {
    gold_wax: getApplySealPrice(effectiveState, 'gold_wax'),
    cinnabar: getApplySealPrice(effectiveState, 'cinnabar'),
    glaze: getApplySealPrice(effectiveState, 'glaze'),
    ink_seal: getApplySealPrice(effectiveState, 'ink_seal'),
  };

  return {
    totalCards: player.deck.length,
    sortedCards,
    elementCounts,
    rankCounts,
    sealCounts,
    unsealedCount,
    addCardPrice,
    canAddCard: addCardDisabledReason === null,
    addCardDisabledReason,
    incineratePrice,
    incinerateRemainingThisNight,
    incinerateMaxPerNight,
    minDeckSize,
    canIncinerate: incinerateDisabledReason === null,
    incinerateDisabledReason,
    dyePrice,
    dyeRemainingThisNight,
    dyeMaxPerNight,
    canDye: dyeDisabledReason === null,
    dyeDisabledReason,
    tunePrice,
    tuneRemainingThisNight,
    tuneMaxPerNight,
    canTune: tuneDisabledReason === null,
    tuneDisabledReason,
    duplicatePrice,
    duplicateRemainingThisNight,
    duplicateMaxPerNight,
    maxDeckSize,
    maxCopiesPerRankElement,
    canDuplicate: duplicateDisabledReason === null,
    duplicateDisabledReason,
    cardCopyCounts,
    sealPrices,
  };
}

/**
 * 格式化全部 13 项 `PlayerStats` 供 2 秒速览表展示：
 * - 倍率类（damagePct/attackSpeed/range/drawSpeed）格式化为百分比（如 115%）
 * - 护甲同步展示双曲线等效减伤百分比 `armor / (15 + armor)`
 * - 闪避与暴击清晰提示硬上限
 */
export function formatPlayerStatsView(
  stats: PlayerStats,
  wicks?: readonly WickState[],
): readonly StatDisplayEntry[] {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const effectiveHpRegen = Math.min(PLAYER_STAT_BOUNDS.maxHpRegen, Number(stats.hpRegen.toFixed(1)));
  const isHpRegenCapped = stats.hpRegen >= PLAYER_STAT_BOUNDS.maxHpRegen;
  const effectiveArmor = Math.min(PLAYER_STAT_BOUNDS.maxArmor, Math.round(stats.armor));
  const isArmorCapped = stats.armor >= PLAYER_STAT_BOUNDS.maxArmor;
  const armorDrPct = Math.round(computeHyperbolicArmorReduction(effectiveArmor) * 100);
  const effectiveDodge = Math.min(PLAYER_STAT_BOUNDS.maxDodge, Math.max(0, stats.dodge));
  const dodgePct = Math.round(effectiveDodge * 100);
  const critPct = Math.round(stats.critChance * 100);
  const passiveMods =
    wicks && wicks.length > 0 ? collectPassiveRuleModifiers(wicks, WICKS_BY_ID) : null;
  const effectiveDrawSpeed = Math.min(
    PLAYER_STAT_BOUNDS.maxDrawSpeed,
    passiveMods ? stats.drawSpeed / passiveMods.drawIntervalMult : stats.drawSpeed,
  );
  const effectiveHandLimit = Math.min(
    PLAYER_STAT_BOUNDS.maxHandLimit,
    Math.max(1, Math.round(stats.handLimit + (passiveMods?.maxHandSizeDelta ?? 0))),
  );

  return [
    {
      key: 'maxHp',
      label: '最大生命',
      valueText: `${Math.round(stats.maxHp)}`,
      tone:
        stats.maxHp > BASE_PLAYER_STATS.maxHp
          ? 'positive'
          : stats.maxHp < BASE_PLAYER_STATS.maxHp
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'hpRegen',
      label: '生命回复',
      valueText: `${effectiveHpRegen >= 0 ? '+' : ''}${effectiveHpRegen}/s${isHpRegenCapped ? ' (顶)' : ''}`,
      tone:
        isHpRegenCapped
          ? 'capped'
          : stats.hpRegen > BASE_PLAYER_STATS.hpRegen
            ? 'positive'
            : stats.hpRegen < BASE_PLAYER_STATS.hpRegen
              ? 'negative'
              : 'neutral',
    },
    {
      key: 'armor',
      label: '护甲',
      valueText:
        effectiveArmor > 0
          ? `${effectiveArmor} (减伤${armorDrPct}%)${isArmorCapped ? ' (顶)' : ''}`
          : effectiveArmor < 0
            ? `${effectiveArmor} (承伤+${Math.round(Math.min(1, Math.abs(effectiveArmor) / 15) * 100)}%)`
            : `${effectiveArmor}`,
      tone:
        isArmorCapped
          ? 'capped'
          : stats.armor > BASE_PLAYER_STATS.armor
            ? 'positive'
            : stats.armor < BASE_PLAYER_STATS.armor
              ? 'negative'
              : 'neutral',
    },
    {
      key: 'dodge',
      label: '闪避',
      valueText: stats.dodge >= PLAYER_STAT_BOUNDS.maxDodge ? `${dodgePct}% (顶)` : `${dodgePct}%`,
      tone:
        stats.dodge >= PLAYER_STAT_BOUNDS.maxDodge
          ? 'capped'
          : stats.dodge > BASE_PLAYER_STATS.dodge
            ? 'positive'
            : 'neutral',
    },
    {
      key: 'moveSpeed',
      label: '移速',
      valueText: `${Math.round(stats.moveSpeed)}`,
      tone:
        stats.moveSpeed > BASE_PLAYER_STATS.moveSpeed
          ? 'positive'
          : stats.moveSpeed < BASE_PLAYER_STATS.moveSpeed
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'damagePct',
      label: '伤害倍率',
      valueText: pct(stats.damagePct),
      tone:
        stats.damagePct > BASE_PLAYER_STATS.damagePct
          ? 'positive'
          : stats.damagePct < BASE_PLAYER_STATS.damagePct
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'attackSpeed',
      label: '攻速',
      valueText: pct(stats.attackSpeed),
      tone:
        stats.attackSpeed > BASE_PLAYER_STATS.attackSpeed
          ? 'positive'
          : stats.attackSpeed < BASE_PLAYER_STATS.attackSpeed
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'range',
      label: '射程',
      valueText: pct(stats.range),
      tone:
        stats.range > BASE_PLAYER_STATS.range
          ? 'positive'
          : stats.range < BASE_PLAYER_STATS.range
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'critChance',
      label: '暴击率',
      valueText: stats.critChance >= 1 ? `${critPct}% (满)` : `${critPct}%`,
      tone:
        stats.critChance >= 1
          ? 'capped'
          : stats.critChance > BASE_PLAYER_STATS.critChance
            ? 'positive'
            : stats.critChance < BASE_PLAYER_STATS.critChance
              ? 'negative'
              : 'neutral',
    },
    {
      key: 'luck',
      label: '幸运',
      valueText: `${stats.luck >= 0 ? '+' : ''}${Math.round(stats.luck)}`,
      tone:
        stats.luck > BASE_PLAYER_STATS.luck
          ? 'positive'
          : stats.luck < BASE_PLAYER_STATS.luck
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'pickupRange',
      label: '拾取范围',
      valueText: `${Math.round(stats.pickupRange)}px`,
      tone:
        stats.pickupRange > BASE_PLAYER_STATS.pickupRange
          ? 'positive'
          : stats.pickupRange < BASE_PLAYER_STATS.pickupRange
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'drawSpeed',
      label: '摸牌速度',
      valueText:
        effectiveDrawSpeed >= PLAYER_STAT_BOUNDS.maxDrawSpeed
          ? `${pct(effectiveDrawSpeed)} (顶)`
          : pct(effectiveDrawSpeed),
      tone:
        effectiveDrawSpeed >= PLAYER_STAT_BOUNDS.maxDrawSpeed
          ? 'capped'
          : effectiveDrawSpeed > BASE_PLAYER_STATS.drawSpeed
            ? 'positive'
            : effectiveDrawSpeed < BASE_PLAYER_STATS.drawSpeed
              ? 'negative'
              : 'neutral',
    },
    {
      key: 'handLimit',
      label: '手牌上限',
      valueText:
        effectiveHandLimit >= PLAYER_STAT_BOUNDS.maxHandLimit
          ? `${effectiveHandLimit} 张 (顶)`
          : `${effectiveHandLimit} 张`,
      tone:
        effectiveHandLimit >= PLAYER_STAT_BOUNDS.maxHandLimit
          ? 'capped'
          : effectiveHandLimit > BASE_PLAYER_STATS.handLimit
            ? 'positive'
            : effectiveHandLimit < BASE_PLAYER_STATS.handLimit
              ? 'negative'
              : 'neutral',
    },
  ];
}

function isStatPositivelyModified(mod: StatModifierSet, key: keyof PlayerStats): boolean {
  switch (key) {
    case 'maxHp':
      return (mod.maxHp ?? 0) > 0 || (mod.maxHpPct ?? 0) > 0;
    case 'moveSpeed':
      return (mod.moveSpeed ?? 0) > 0 || (mod.moveSpeedPct ?? 0) > 0;
    case 'pickupRange':
      return (mod.pickupRange ?? 0) > 0 || (mod.pickupRangePct ?? 0) > 0;
    default:
      return (mod[key] ?? 0) > 0;
  }
}

/**
 * 预览购入指定夜市器物后的 13 项属性精确变化（与 `shopEngine.buyShelfItem` 同源非复利重算）：
 * - 返回所有展示值变化项，以及正向加成撞上硬上限（如手牌上限 12 / 闪避 60% / 暴击 100% / 摸牌 200%）的「已顶」提示
 * - 对低血（≤35）与负护甲（<0）标记 `danger` 并产出中文警示文案
 */
export function previewItemPurchaseStats(
  player: ShopPlayerSnapshot,
  itemId: string,
  itemCatalog: Readonly<Record<string, ShopItemDefinition>> = SHOP_ITEMS_BY_ID,
): ItemPurchasePreview | null {
  const def = itemCatalog[itemId];
  if (!def) return null;

  let projectedStats: PlayerStats;
  if (player.ownedItemIds !== undefined) {
    const walkerMods = WALKERS_BY_ID[player.walkerId].statModifiers;
    const ownedItemMods: StatModifierSet[] = [];
    for (let i = 0; i < player.ownedItemIds.length; i++) {
      const id = player.ownedItemIds[i]!;
      const ownedDef = itemCatalog[id] ?? SHOP_ITEMS_BY_ID[id];
      if (ownedDef) {
        ownedItemMods.push(ownedDef.statModifiers);
      }
    }
    projectedStats = applyStatModifiers(BASE_PLAYER_STATS, [
      walkerMods,
      ...(player.extraStatModifiers ?? []),
      ...ownedItemMods,
      def.statModifiers,
    ]);
  } else {
    projectedStats = applyStatModifiers(player.stats, [def.statModifiers]);
  }

  const beforeEntries = formatPlayerStatsView(player.stats, player.wicks);
  const afterEntries = formatPlayerStatsView(projectedStats, player.wicks);
  const afterByKey = new Map<keyof PlayerStats, StatDisplayEntry>();
  for (let i = 0; i < afterEntries.length; i++) {
    const entry = afterEntries[i]!;
    afterByKey.set(entry.key, entry);
  }

  const passiveMods =
    player.wicks.length > 0 ? collectPassiveRuleModifiers(player.wicks, WICKS_BY_ID) : null;
  const resolveEffectiveStatNum = (s: PlayerStats, key: keyof PlayerStats): number => {
    if (key === 'drawSpeed') {
      return Math.min(
        PLAYER_STAT_BOUNDS.maxDrawSpeed,
        passiveMods ? s.drawSpeed / passiveMods.drawIntervalMult : s.drawSpeed,
      );
    }
    if (key === 'handLimit') {
      return Math.min(
        PLAYER_STAT_BOUNDS.maxHandLimit,
        Math.max(1, Math.round(s.handLimit + (passiveMods?.maxHandSizeDelta ?? 0))),
      );
    }
    return s[key];
  };

  const deltas: StatPreviewDelta[] = [];
  for (let i = 0; i < beforeEntries.length; i++) {
    const before = beforeEntries[i]!;
    const after = afterByKey.get(before.key);
    if (!after) continue;

    const key = before.key;
    const beforeNum = resolveEffectiveStatNum(player.stats, key);
    const afterNum = resolveEffectiveStatNum(projectedStats, key);
    const textChanged = before.valueText !== after.valueText;
    const wastedPositiveAtCap =
      before.tone === 'capped' &&
      after.tone === 'capped' &&
      Math.abs(afterNum - beforeNum) < 1e-6 &&
      isStatPositivelyModified(def.statModifiers, key);

    if (!textChanged && !wastedPositiveAtCap) {
      continue;
    }

    let direction: StatPreviewDelta['direction'];
    if (after.tone === 'capped' && Math.abs(afterNum - beforeNum) < 1e-6) {
      direction = 'capped';
    } else if (
      (key === 'maxHp' && afterNum < beforeNum && afterNum <= 35) ||
      (key === 'armor' && afterNum < beforeNum && afterNum < 0)
    ) {
      direction = 'danger';
    } else if (afterNum > beforeNum) {
      direction = 'up';
    } else if (afterNum < beforeNum) {
      direction = 'down';
    } else {
      direction = 'capped';
    }

    const afterText =
      direction === 'capped'
        ? `${after.valueText.replace(/\s*\((顶|满)\)$/, '')}（已顶）`
        : after.valueText;

    deltas.push({
      key,
      beforeText: before.valueText,
      afterText,
      direction,
    });
  }

  let dangerNote: string | null = null;
  if (projectedStats.maxHp <= 35 && projectedStats.maxHp < player.stats.maxHp) {
    dangerNote = `购买后最大生命仅剩 ${Math.round(projectedStats.maxHp)}`;
  } else if (projectedStats.armor < 0 && projectedStats.armor < player.stats.armor) {
    dangerNote = `购买后护甲为 ${Math.round(projectedStats.armor)}，受击承伤加重`;
  }

  return {
    itemId,
    projectedStats,
    deltas,
    dangerNote,
  };
}

/** 快捷导出元素中文统计摘要（如 `烬10 霜10 雷10 影10`） */
export function formatElementCountSummary(counts: Readonly<Record<ElementType, number>>): string {
  return ELEMENTS.map((el) => `${ELEMENT_META[el].name}${counts[el]}`).join(' ');
}

export type FirstShopGuideStage = 'buy_wick' | 'buy_power' | 'resolve_pack' | 'ready';

export type FirstShopMechanicId = 'interest' | 'sell_weapon' | 'reroll';

export interface FirstShopMechanicTip {
  readonly id: FirstShopMechanicId;
  /** 短角标（利息 / 卖兵刃 / 刷新） */
  readonly label: string;
  /** 2 秒速读单行白话规则（全部数值动态对齐单一数据源） */
  readonly summary: string;
  /** 悬停补充说明 */
  readonly detail: string;
}

export interface FirstShopGuidance {
  readonly stage: FirstShopGuideStage;
  readonly completed: boolean;
  readonly wickDone: boolean;
  readonly powerDone: boolean;
  readonly readyForNight2: boolean;
  readonly stepLabel: string;
  readonly hintText: string;
  readonly deckColHint: string;
  /** 首次进店 3 项核心经济/操作速读提示（利息 / 卖兵刃 / 刷新），仅首访展示 */
  readonly mechanicTips: readonly FirstShopMechanicTip[];
  /** 左栏货架优先推荐的槽位索引（严格仅含当前可买且未售罄的槽位） */
  readonly recommendedSlotIndices: readonly number[];
  /** 每个推荐槽位对应的短标文案（如「荐 · 首选灯芯」「荐 · 合成T2」） */
  readonly recommendedBadgeBySlot: Readonly<Record<number, string>>;
  readonly highlightNextBtn: boolean;
}

export interface FirstShopGuidanceOptions {
  /** 由 ShopUI 记住本夜曾购入过非灯芯货品（例如符牌包/秘籍打开后点击跳过再刷新货架），防止刷新后指引倒退 */
  readonly powerAcquiredThisNight?: boolean;
}

/**
 * 构建首次进入夜市时的 3 条轻量经济/操作速读提示（利息、卖兵刃、刷新货架）：
 * 全部数值实时派生自 SHOP_INTEREST_CONFIG / computeNightInterest / getCurrentRerollPrice，零硬编码漂移。
 */
export function buildFirstShopMechanicTips(
  state: ShopState,
  player: ShopPlayerSnapshot,
): readonly FirstShopMechanicTip[] {
  const inkPerInterest = SHOP_INTEREST_CONFIG.inkPerInterest;
  const interestCap = computeNightInterest(10_000, player.walkerId, state.maxInterestOverride);
  const currentInterest = computeNightInterest(
    player.inkDrops,
    player.walkerId,
    state.maxInterestOverride,
  );
  const interestTip: FirstShopMechanicTip =
    interestCap <= 0
      ? {
          id: 'interest',
          label: '利息',
          summary: '本局无利息，余墨可放心花',
          detail: '当前异象或规则关闭了战后利息，可将余墨全部投入本夜构筑强化',
        }
      : {
          id: 'interest',
          label: '利息',
          summary: `每留 ${inkPerInterest} 墨下夜 +1 息（封顶 +${interestCap}，${inkPerInterest * interestCap} 墨满）`,
          detail: `当前 ${player.inkDrops} 墨预计战后息 +${currentInterest}；悬停货架或卖出按钮时，右上角会实时预览利息增减`,
        };

  const refundPct = Math.round(DECK_SERVICE_PRICING.wickSellRefundRate * 100);
  const refundWord = refundPct === 50 ? '半价' : `${refundPct}% `;
  const sellWeaponTip: FirstShopMechanicTip = {
    id: 'sell_weapon',
    label: '卖兵刃',
    summary: `右栏多余兵刃可${refundWord}卖墨（至少留 1 把，同名自动合阶）`,
    detail:
      player.weapons.length === 0
        ? `当前尚未装备兵刃；添置 2 把以上兵刃后可在右栏点「卖」${refundWord}返墨腾槽或凑整吃息（灯芯同理）`
        : player.weapons.length === 1
          ? `当前仅 1 把防身兵刃暂不可卖；添置第 2 把后可在右栏点「卖」${refundWord}返墨腾槽或凑整吃息（灯芯同理）`
          : `当前持 ${player.weapons.length} 把兵刃，可在右栏点「卖」返还${refundWord}墨滴；悬停会预警是否打断同名合成`,
  };

  const rerollPrice = getCurrentRerollPrice(state, player);
  const nextRerollPrice = getCurrentRerollPrice(
    { ...state, rerollCount: state.rerollCount + 1 },
    player,
  );
  const rerollTip: FirstShopMechanicTip = {
    id: 'reroll',
    label: '刷新',
    summary:
      rerollPrice === 0
        ? `左下首刷免费（下刷 ${nextRerollPrice} 墨，次夜回落；点「锁」留货）`
        : `左下换货本夜递增（现 ${rerollPrice}→下 ${nextRerollPrice} 墨，次夜回落；点「锁」留货）`,
    detail:
      '没刷到契合货品可点左下刷新重抽 8 格货架；同夜连刷价格渐增、次夜回落，心仪货可先点「锁」留到下夜',
  };

  return [interestTip, sellWeaponTip, rerollTip];
}

/**
 * 首次进入夜市（第 1 夜结束后、出战第 2 夜前）3 步轻量化指引计算器（纯函数）：
 * 1) 优先在左栏推荐可买的【灯芯】，建立「左→右触发 + 门派共鸣」认知，并明示中栏改牌可留待第 2 夜后；
 * 2) 装上首枚灯芯后引导再添 1 件兵刃（同名可合成 T2 优先）或器物，或留满 25 墨吃战后利息；
 * 3) 整备完成或余墨不足时清晰收口至右上角「继续出战：第 2 夜 →」；若正打开符牌包/秘籍弹窗则切为选包提示。
 * 仅在第 1 夜夜市生效，第 2 夜起恒返回 null 零打扰。
 */
export function computeFirstShopGuidance(
  state: ShopState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  options?: FirstShopGuidanceOptions,
): FirstShopGuidance | null {
  if (state.night !== 1) {
    return null;
  }

  const wickDone = player.wicks.length >= 1;
  const hasNonWickSold = state.slots.some((s) => s.sold && s.category !== 'wick');
  const hasDeckGrowth =
    player.deck.length > 40 ||
    (player.totalAddCardCount ?? 0) > 0 ||
    (player.totalIncinerateCount ?? 0) > 0;
  const hasExtraPower =
    player.weapons.length >= 2 ||
    player.weapons.some((w) => w.tier >= 2) ||
    (player.ownedItemIds?.length ?? 0) >= 1 ||
    player.wicks.length >= 2 ||
    Object.values(player.manualLevels).some((lv) => lv > 1) ||
    hasDeckGrowth;
  const powerDone =
    hasExtraPower || hasNonWickSold || Boolean(options?.powerAcquiredThisNight);

  const deckColHint = '第 1 夜可先跳过改牌，留墨买灯芯/兵刃';
  const mechanicTips = buildFirstShopMechanicTips(state, player);
  const inkPerInterest = SHOP_INTEREST_CONFIG.inkPerInterest;
  const interestCap = computeNightInterest(10_000, player.walkerId, state.maxInterestOverride);
  const fullInterestInk = inkPerInterest * interestCap;
  const isCustomInterestCap =
    interestCap > 0 && interestCap !== SHOP_INTEREST_CONFIG.maxInterest;
  const readyInterestClause =
    interestCap <= 0
      ? '本局无利息，余墨可放心花'
      : isCustomInterestCap
        ? `留满 ${inkPerInterest} 墨可吃战后利息，封顶 +${interestCap} / ${fullInterestInk} 墨满`
        : `留满 ${inkPerInterest} 墨可吃战后利息`;
  const mergeInterestSuffix =
    interestCap <= 0
      ? '本局无利息，余墨可放心投入'
      : isCustomInterestCap
        ? `也可留满 ${inkPerInterest} 墨吃战后利息（封顶 +${interestCap}，${fullInterestInk} 墨满）`
        : `也可留满 ${inkPerInterest} 墨吃战后利息`;
  const shortInterestClause =
    interestCap <= 0
      ? ''
      : isCustomInterestCap
        ? `留满 ${inkPerInterest} 墨吃息（封顶 +${interestCap}，${fullInterestInk} 墨满）`
        : `留满 ${inkPerInterest} 墨吃息`;

  // 若玩家先买了符牌包或秘籍卷轴，优先引导完成当前弹窗选牌，避免与弹窗口径打架
  if (state.pendingCardPack !== null || state.pendingManualPack !== null) {
    const isManual = state.pendingManualPack !== null;
    return {
      stage: 'resolve_pack',
      completed: false,
      wickDone,
      powerDone,
      readyForNight2: false,
      stepLabel: isManual ? '初入夜市 · 研习秘籍' : '初入夜市 · 挑选符牌',
      hintText: isManual
        ? '在当前卷轴中挑 1 个常用牌型（如对子或顺子）永久升级，也可点跳过'
        : '在当前符牌包中挑 1 张收入牌组（也可点跳过保持精简）',
      deckColHint,
      mechanicTips,
      recommendedSlotIndices: [],
      recommendedBadgeBySlot: {},
      highlightNextBtn: false,
    };
  }

  const isZeroTriggerSealWick = (wickId: string): boolean => {
    if (wickId === 'wick_scorch_seal') {
      return !player.deck.some((c) => c.seal === 'cinnabar');
    }
    if (wickId === 'wick_celadon_glaze') {
      return !player.deck.some((c) => c.seal === 'glaze');
    }
    return false;
  };

  const shelfVms = buildShopShelfViewModels(state, player, wickCatalog);
  const recommendableVms = shelfVms.filter(
    (vm) =>
      !vm.item.sold &&
      vm.canBuy &&
      !vm.hasConflict &&
      !(vm.item.category === 'wick' && isZeroTriggerSealWick(vm.item.wickId)),
  );

  // 阶段 1/3：尚未装备任何灯芯 -> 优先推荐左栏可买且无互斥的灯芯（最多高亮 2 个）
  if (!wickDone) {
    const buyableWicks = recommendableVms.filter((vm) => vm.item.category === 'wick');
    if (buyableWicks.length > 0) {
      const picked = buyableWicks.slice(0, 2);
      const badgeMap: Record<number, string> = {};
      const indices: number[] = [];
      for (let i = 0; i < picked.length; i++) {
        const idx = picked[i]!.item.slotIndex;
        indices.push(idx);
        badgeMap[idx] = '荐 · 首选灯芯';
      }
      return {
        stage: 'buy_wick',
        completed: false,
        wickDone: false,
        powerDone,
        readyForNight2: false,
        stepLabel: '初入夜市 · 1/3',
        hintText:
          '先在左栏买 1 枚带「荐」标的【灯芯】，出牌会自动叠加筹码/倍率（中栏改牌第 2 夜后再用即可）',
        deckColHint,
        mechanicTips,
        recommendedSlotIndices: indices,
        recommendedBadgeBySlot: badgeMap,
        highlightNextBtn: false,
      };
    }

    // 兜底：若第 1 夜余墨买不起灯芯（或灯芯已售空），先引导买可买兵刃/器物
    if (recommendableVms.length > 0 && !powerDone) {
      const mergeWeapon = recommendableVms.find(
        (vm) => vm.item.category === 'weapon' && vm.mergePreviewTier !== null,
      );
      const fallback =
        mergeWeapon ??
        recommendableVms.find((vm) => vm.item.category === 'weapon') ??
        recommendableVms.find((vm) => vm.item.category === 'item') ??
        recommendableVms[0]!;
      const idx = fallback.item.slotIndex;
      const badge =
        fallback.mergePreviewTier !== null
          ? `荐 · 合成T${fallback.mergePreviewTier}`
          : '荐 · 先补战力';
      return {
        stage: 'buy_power',
        completed: false,
        wickDone: false,
        powerDone: false,
        readyForNight2: false,
        stepLabel: '初入夜市 · 1/3',
        hintText: '当前余墨可先在左栏添置 1 件带「荐」标的兵刃或器物，站稳第 2 夜后再攒灯芯',
        deckColHint,
        mechanicTips,
        recommendedSlotIndices: [idx],
        recommendedBadgeBySlot: { [idx]: badge },
        highlightNextBtn: false,
      };
    }

    // 已经买过非灯芯货品或彻底买不起任何无互斥商品 -> 直接进入整备就绪
    return {
      stage: 'ready',
      completed: true,
      wickDone: false,
      powerDone,
      readyForNight2: true,
      stepLabel: '初入夜市 · 整备就绪',
      hintText: `当前余墨已妥善整备（${readyInterestClause}），点右上角「继续出战：第 2 夜 →」！`,
      deckColHint,
      mechanicTips,
      recommendedSlotIndices: [],
      recommendedBadgeBySlot: {},
      highlightNextBtn: true,
    };
  }

  // 阶段 2/3：已购首枚灯芯，若尚未添置额外战力且货架仍有无互斥可买项 -> 优先推荐同名合成兵刃 / 新兵刃 / 器物 / 共鸣灯芯
  if (!powerDone && recommendableVms.length > 0) {
    const mergeWeapon = recommendableVms.find(
      (vm) => vm.item.category === 'weapon' && vm.mergePreviewTier !== null,
    );
    const anyWeapon = recommendableVms.find((vm) => vm.item.category === 'weapon');
    const anyItem = recommendableVms.find((vm) => vm.item.category === 'item');
    const synergyWick = recommendableVms.find(
      (vm) => vm.item.category === 'wick' && vm.synergyMatched === true,
    );
    const anyManualOrPack = recommendableVms.find(
      (vm) => vm.item.category === 'manual' || vm.item.category === 'card_pack',
    );
    const chosen =
      mergeWeapon ??
      anyWeapon ??
      anyItem ??
      synergyWick ??
      anyManualOrPack ??
      recommendableVms[0]!;
    const idx = chosen.item.slotIndex;
    const badge =
      chosen.mergePreviewTier !== null
        ? `荐 · 合成T${chosen.mergePreviewTier}`
        : chosen.item.category === 'weapon'
          ? '荐 · 添兵刃'
          : chosen.item.category === 'item'
            ? '荐 · 补属性'
            : chosen.item.category === 'wick'
              ? chosen.synergyMatched
                ? '荐 · 凑共鸣'
                : '荐 · 添灯芯'
              : '荐 · 强构筑';

    const hintText =
      chosen.mergePreviewTier !== null
        ? `已装首枚灯芯（右栏可拖拽调顺位）！左栏同名兵刃可合成 T${chosen.mergePreviewTier}，${mergeInterestSuffix}`
        : chosen.item.category === 'wick'
          ? chosen.synergyMatched
            ? interestCap <= 0
              ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！左栏带「荐」灯芯可凑同门共鸣，本局无利息可放心购入'
              : `已装首枚灯芯（右栏可拖拽左→右调触发顺位）！左栏带「荐」灯芯可凑同门共鸣，也可${shortInterestClause}`
            : interestCap <= 0
              ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添左栏带「荐」标的灯芯扩充联动（本局无利息可放心花）'
              : `已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添左栏带「荐」标的灯芯扩充联动，或${shortInterestClause}`
          : chosen.item.category === 'manual' || chosen.item.category === 'card_pack'
            ? interestCap <= 0
              ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可购左栏带「荐」标的秘籍/符牌包强化构筑（本局无利息可放心花）'
              : `已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可购左栏带「荐」标的秘籍/符牌包强化构筑，或${shortInterestClause}`
            : interestCap <= 0
              ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添 1 件带「荐」标的兵刃/器物（本局无利息可放心花）'
              : `已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添 1 件带「荐」标的兵刃/器物，或${shortInterestClause}`;

    return {
      stage: 'buy_power',
      completed: false,
      wickDone: true,
      powerDone: false,
      readyForNight2: false,
      stepLabel: '初入夜市 · 2/3',
      hintText,
      deckColHint,
      mechanicTips,
      recommendedSlotIndices: [idx],
      recommendedBadgeBySlot: { [idx]: badge },
      highlightNextBtn: false,
    };
  }

  // 阶段 3/3：整备完成 -> 清晰引导点右上角出战第 2 夜
  return {
    stage: 'ready',
    completed: true,
    wickDone: true,
    powerDone: true,
    readyForNight2: true,
    stepLabel: '初入夜市 · 整备就绪',
    hintText: '首夜整备已完成！点右上角「继续出战：第 2 夜 →」体验灯芯与牌型联动威能',
    deckColHint,
    mechanicTips,
    recommendedSlotIndices: [],
    recommendedBadgeBySlot: {},
    highlightNextBtn: true,
  };
}

export type WickScoringPhaseKey = 'on_score' | 'on_held_card' | 'on_card_scored';

export interface WickReorderStep {
  readonly fromIndex: number;
  readonly toIndex: number;
}

export interface WickOrderOptimization {
  /** 存在逆序的最高优先级计分阶段 */
  readonly phase: WickScoringPhaseKey;
  /** 面向玩家的中文阶段名（总分结算 / 留手结算 / 逐牌结算） */
  readonly phaseLabel: string;
  /** 处于左侧的乘算/混合灯芯下标与名称 */
  readonly leftSlotIndex: number;
  readonly leftWickName: string;
  /** 处于右侧、应移到其左侧的加法/混合灯芯下标与名称 */
  readonly rightSlotIndex: number;
  readonly rightWickName: string;
  /** 简明中文单行建议文案 */
  readonly tipText: string;
  /** 与 `reorderWicks(player, fromIndex, toIndex)` 严格 1:1 对应的最少拖拽步数序列 */
  readonly moves: readonly WickReorderStep[];
}

const WICK_ORDER_PHASES: readonly {
  readonly phase: WickScoringPhaseKey;
  readonly label: string;
}[] = [
  { phase: 'on_score', label: '总分结算' },
  { phase: 'on_held_card', label: '留手结算' },
  { phase: 'on_card_scored', label: '逐牌结算' },
];

type WickPhaseMultTier = 0 | 1 | 2 | null;

function isScoringRuleEffectiveForShopWicks(
  rule: WickScoringRule,
  evalOptions: HandEvalOptions,
  emptySlots: number,
): boolean {
  if (rule.dynamic?.kind === 'per_empty_wick_slot' && emptySlots <= 0) {
    return false;
  }
  if (evalOptions.allCardsScore === true) {
    if ((rule.condition?.minNonScoringCards ?? 0) > 0) {
      return false;
    }
    if (rule.dynamic?.kind === 'per_non_scoring_card') {
      return false;
    }
  }
  return true;
}

function ruleProvidesAddMult(rule: WickScoringRule): boolean {
  return (
    (rule.addMult ?? 0) > 0 ||
    Boolean(rule.dynamic && 'addMult' in rule.dynamic && (rule.dynamic.addMult ?? 0) > 0)
  );
}

function ruleProvidesMulMult(rule: WickScoringRule): boolean {
  return (
    (rule.mulMult ?? 1) > 1 ||
    Boolean(rule.dynamic && 'mulMultStep' in rule.dynamic && (rule.dynamic.mulMultStep ?? 0) > 0)
  );
}

function canHandTypeTriggerFusion(handType: HandType, evalOptions: HandEvalOptions): boolean {
  if (handType === 'flush' || handType === 'straight_flush') {
    const flushMin = Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5));
    return flushMin <= 3;
  }
  if (handType === 'high_card') {
    return evalOptions.allCardsScore === true;
  }
  if (handType === 'pair') {
    return evalOptions.allowPairFusion === true || evalOptions.allCardsScore === true;
  }
  if (handType === 'three_of_a_kind') {
    return evalOptions.allCardsScore === true;
  }
  if (handType === 'straight') {
    const straightMin = Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5));
    return straightMin >= 4 || evalOptions.allCardsScore === true;
  }
  // two_pair / full_house / four_of_a_kind / five_of_a_kind 均有 >=4 张计分牌可形成 2+2 融合
  return true;
}

function maxScoringCardsForHand(handType: HandType, evalOptions: HandEvalOptions): number {
  if (evalOptions.allCardsScore === true) {
    return 5;
  }
  switch (handType) {
    case 'high_card':
      return 1;
    case 'pair':
      return 2;
    case 'three_of_a_kind':
      return 3;
    case 'two_pair':
    case 'four_of_a_kind':
      return 4;
    default:
      return 5;
  }
}

function minPlayedCardsForHand(handType: HandType, evalOptions: HandEvalOptions): number {
  const flushMin = Math.max(2, Math.floor(evalOptions.flushMinCards ?? 5));
  const straightMin = Math.max(2, Math.floor(evalOptions.straightMinCards ?? 5));
  switch (handType) {
    case 'high_card':
      return 1;
    case 'pair':
      return 2;
    case 'three_of_a_kind':
      return 3;
    case 'two_pair':
    case 'four_of_a_kind':
      return 4;
    case 'flush':
      return flushMin;
    case 'straight':
      return straightMin;
    case 'straight_flush':
      return Math.max(flushMin, straightMin);
    case 'full_house':
    case 'five_of_a_kind':
      return 5;
  }
}

function canTwoRulesCoTrigger(
  rMul: WickScoringRule,
  rAdd: WickScoringRule,
  phase: WickScoringPhaseKey,
  evalOptions: HandEvalOptions,
): boolean {
  const c1 = rMul.condition;
  const c2 = rAdd.condition;

  if (
    c1?.isBossNight !== undefined &&
    c2?.isBossNight !== undefined &&
    c1.isBossNight !== c2.isBossNight
  ) {
    return false;
  }
  if (
    c1?.nightParity !== undefined &&
    c2?.nightParity !== undefined &&
    c1.nightParity !== c2.nightParity
  ) {
    return false;
  }
  if (
    c1?.fusionOrigin !== undefined &&
    c2?.fusionOrigin !== undefined &&
    c1.fusionOrigin !== c2.fusionOrigin
  ) {
    return false;
  }

  // 牌型集合交集检查（扣除 excludeHandTypes，避免互斥峰值/保底规则误判同发）
  const set1 = c1?.handTypes ? new Set<HandType>(c1.handTypes) : new Set<HandType>(HAND_TYPES_ASCENDING);
  if (c1?.excludeHandTypes) {
    for (const excluded of c1.excludeHandTypes) {
      set1.delete(excluded);
    }
  }
  const set2 = c2?.handTypes ? new Set<HandType>(c2.handTypes) : new Set<HandType>(HAND_TYPES_ASCENDING);
  if (c2?.excludeHandTypes) {
    for (const excluded of c2.excludeHandTypes) {
      set2.delete(excluded);
    }
  }
  let commonHands = [...set1].filter((h) => set2.has(h));
  const maxHandBeforeCast = Math.min(
    c1?.maxHandSizeBeforeCast ?? Infinity,
    c2?.maxHandSizeBeforeCast ?? Infinity,
  );
  const requiredMinScoring = Math.max(c1?.minScoringCards ?? 0, c2?.minScoringCards ?? 0);
  const requiredMinNonScoring = Math.max(
    c1?.minNonScoringCards ?? 0,
    c2?.minNonScoringCards ?? 0,
  );
  const requiredMinHandAfterCast = Math.max(
    c1?.minHandSizeAfterCast ?? 0,
    c2?.minHandSizeAfterCast ?? 0,
  );
  const maxHandAfterCast = Math.min(
    c1?.maxHandSizeAfterCast ?? Infinity,
    c2?.maxHandSizeAfterCast ?? Infinity,
  );
  if (requiredMinHandAfterCast > maxHandAfterCast) {
    return false;
  }
  const effectiveMaxScoringCards = (h: HandType): number => {
    const baseMax = maxScoringCardsForHand(h, evalOptions);
    const playedCap = Number.isFinite(maxHandBeforeCast)
      ? Math.max(0, maxHandBeforeCast - requiredMinHandAfterCast - requiredMinNonScoring)
      : 5;
    return Math.min(baseMax, playedCap);
  };
  commonHands = commonHands.filter(
    (h) => Math.max(minPlayedCardsForHand(h, evalOptions), requiredMinScoring) + requiredMinNonScoring <= 5,
  );
  if (requiredMinScoring > 0) {
    commonHands = commonHands.filter(
      (h) => effectiveMaxScoringCards(h) >= requiredMinScoring,
    );
  }
  if (Number.isFinite(maxHandBeforeCast)) {
    commonHands = commonHands.filter(
      (h) =>
        Math.max(minPlayedCardsForHand(h, evalOptions), requiredMinScoring) +
          requiredMinNonScoring +
          requiredMinHandAfterCast <=
        maxHandBeforeCast,
    );
  }
  if (commonHands.length === 0) {
    return false;
  }

  // 融合类型交集、fusionOrigin 来源约束与牌型可融合性检查（requiresFusion: false 与需融合规则严格互斥）
  const f1 = c1?.fusionTypes && c1.fusionTypes.length > 0 ? new Set<FusionType>(c1.fusionTypes) : null;
  const f2 = c2?.fusionTypes && c2.fusionTypes.length > 0 ? new Set<FusionType>(c2.fusionTypes) : null;
  const requiresPairFusion = c1?.fusionOrigin === 'pair' || c2?.fusionOrigin === 'pair';
  const requiresRegularFusion = c1?.fusionOrigin === 'regular' || c2?.fusionOrigin === 'regular';
  const forbidsFusion = c1?.requiresFusion === false || c2?.requiresFusion === false;
  const requiresFusion = Boolean(
    c1?.requiresFusion === true ||
      c2?.requiresFusion === true ||
      requiresPairFusion ||
      requiresRegularFusion ||
      f1 !== null ||
      f2 !== null,
  );
  if (forbidsFusion && requiresFusion) {
    return false;
  }
  if (requiresPairFusion) {
    if (evalOptions.allowPairFusion !== true) {
      return false;
    }
    commonHands = commonHands.filter((h) => h === 'pair');
    if (commonHands.length === 0) {
      return false;
    }
  }
  if (requiresRegularFusion) {
    commonHands = commonHands.filter((h) => effectiveMaxScoringCards(h) >= 4);
    if (commonHands.length === 0) {
      return false;
    }
  }
  let allowedFusions: FusionType[] | null = null;
  if (f1 && f2) {
    allowedFusions = [...f1].filter((ft) => f2.has(ft));
    if (allowedFusions.length === 0) {
      return false;
    }
  } else if (f1) {
    allowedFusions = [...f1];
  } else if (f2) {
    allowedFusions = [...f2];
  }

  const fusableHands = requiresFusion
    ? commonHands.filter((h) => canHandTypeTriggerFusion(h, evalOptions))
    : commonHands;
  if (requiresFusion && fusableHands.length === 0) {
    return false;
  }

  // 特定融合元素与 spellElements / scoringContainsElement 兼容性检查
  if (allowedFusions !== null) {
    const sEl1 = c1?.scoringContainsElement;
    const sEl2 = c2?.scoringContainsElement;
    const hasCompatibleFusion = allowedFusions.some((ft) => {
      const pair = FUSION_META[ft]?.elements;
      if (!pair) return false;
      const pairSet = new Set<ElementType>(pair);
      if (c1?.spellElements?.length && !c1.spellElements.some((el) => pairSet.has(el))) {
        return false;
      }
      if (c2?.spellElements?.length && !c2.spellElements.some((el) => pairSet.has(el))) {
        return false;
      }
      const needExtra1 = sEl1 !== undefined && !pairSet.has(sEl1);
      const needExtra2 = sEl2 !== undefined && !pairSet.has(sEl2);
      const extraCardsNeeded =
        needExtra1 && needExtra2 ? (sEl1 === sEl2 ? 1 : 2) : needExtra1 || needExtra2 ? 1 : 0;
      if (extraCardsNeeded === 0) {
        return true;
      }
      return fusableHands.some((h) => {
        const baseFusionCards =
          !requiresRegularFusion && h === 'pair' && evalOptions.allowPairFusion ? 2 : 4;
        const maxScoringCards = effectiveMaxScoringCards(h);
        return baseFusionCards + extraCardsNeeded <= maxScoringCards;
      });
    });
    if (!hasCompatibleFusion) {
      return false;
    }
  } else if (forbidsFusion) {
    if (c1?.spellElements?.length && c2?.spellElements?.length) {
      // 非融合法术仅具单一主元素：两规则 spellElements 若无交集则不可能共发
      const s1 = new Set<ElementType>(c1.spellElements);
      if (!c2.spellElements.some((el) => s1.has(el))) {
        return false;
      }
    }
    // 若共同牌型全是 5 张纯同元素牌型（非减门同素），全成牌仅含单一元素，spellElements 与 scoringContainsElement 必须兼容
    const allPureFlush =
      evalOptions.allCardsScore !== true &&
      (evalOptions.flushMinCards ?? 5) >= 5 &&
      commonHands.every((h) => h === 'flush' || h === 'straight_flush');
    if (allPureFlush) {
      if (
        c1?.spellElements?.length &&
        c2?.scoringContainsElement &&
        !c1.spellElements.includes(c2.scoringContainsElement)
      ) {
        return false;
      }
      if (
        c2?.spellElements?.length &&
        c1?.scoringContainsElement &&
        !c2.spellElements.includes(c1.scoringContainsElement)
      ) {
        return false;
      }
      if (
        c1?.scoringContainsElement &&
        c2?.scoringContainsElement &&
        c1.scoringContainsElement !== c2.scoringContainsElement
      ) {
        return false;
      }
    }
  }

  // 逐牌阶段（on_card_scored）顺位仅在「同一张计分牌」同时命中两枚灯芯时影响乘法结果
  if (phase === 'on_card_scored') {
    if (c1?.cardElements && c2?.cardElements) {
      const s1 = new Set<ElementType>(c1.cardElements);
      if (!c2.cardElements.some((el) => s1.has(el))) {
        return false;
      }
    }
    if (c1?.cardSeals && c2?.cardSeals) {
      const s1 = new Set(c1.cardSeals);
      if (!c2.cardSeals.some((seal) => s1.has(seal))) {
        return false;
      }
    }
    if (c1?.cardRanks && c2?.cardRanks) {
      const s1 = new Set(c1.cardRanks);
      if (!c2.cardRanks.some((r) => s1.has(r))) {
        return false;
      }
    }
  }

  return true;
}

function classifyWickMultTierForPhase(
  def: WickDefinition | undefined,
  phase: WickScoringPhaseKey,
  evalOptions: HandEvalOptions,
  emptySlots: number,
): WickPhaseMultTier {
  if (!def?.scoringRules || def.scoringRules.length === 0) {
    return null;
  }
  let hasAdd = false;
  let hasMul = false;
  for (let i = 0; i < def.scoringRules.length; i++) {
    const rule = def.scoringRules[i]!;
    if (rule.phase !== phase) continue;
    if (!isScoringRuleEffectiveForShopWicks(rule, evalOptions, emptySlots)) continue;
    if (ruleProvidesAddMult(rule)) {
      hasAdd = true;
    }
    if (ruleProvidesMulMult(rule)) {
      hasMul = true;
    }
  }
  if (hasAdd && !hasMul) return 0; // 纯加法 +倍：应靠左
  if (hasAdd && hasMul) return 1; // 先加后乘混合：应居中
  if (!hasAdd && hasMul) return 2; // 纯乘法 ×倍：应靠右
  return null;
}

function hasCompatibleMulBeforeAddPair(
  leftDef: WickDefinition | undefined,
  rightDef: WickDefinition | undefined,
  phase: WickScoringPhaseKey,
  evalOptions: HandEvalOptions,
  emptySlots: number,
): boolean {
  if (!leftDef?.scoringRules || !rightDef?.scoringRules) return false;
  const leftMulRules = leftDef.scoringRules.filter(
    (r) =>
      r.phase === phase &&
      isScoringRuleEffectiveForShopWicks(r, evalOptions, emptySlots) &&
      ruleProvidesMulMult(r),
  );
  if (leftMulRules.length === 0) return false;
  const rightAddRules = rightDef.scoringRules.filter(
    (r) =>
      r.phase === phase &&
      isScoringRuleEffectiveForShopWicks(r, evalOptions, emptySlots) &&
      ruleProvidesAddMult(r),
  );
  if (rightAddRules.length === 0) return false;
  for (let i = 0; i < leftMulRules.length; i++) {
    for (let j = 0; j < rightAddRules.length; j++) {
      if (canTwoRulesCoTrigger(leftMulRules[i]!, rightAddRules[j]!, phase, evalOptions)) {
        return true;
      }
    }
  }
  return false;
}

function estimateRuleMultParams(
  rule: WickScoringRule,
  wick: WickState,
  distinctSectCount: number,
  emptySlots: number,
  minNonScoringFloor = 0,
): { readonly addMult: number; readonly mulMult: number } {
  let addMult = rule.addMult !== undefined && Number.isFinite(rule.addMult) && rule.addMult > 0 ? rule.addMult : 0;
  let mulMult = rule.mulMult !== undefined && Number.isFinite(rule.mulMult) && rule.mulMult > 0 ? rule.mulMult : 1;

  const dyn = rule.dynamic;
  if (dyn) {
    let units = 1;
    switch (dyn.kind) {
      case 'per_stack':
        units = wick.stacks > 0 ? wick.stacks : 5;
        break;
      case 'per_empty_wick_slot':
        units = Math.max(0, emptySlots);
        break;
      case 'per_distinct_sect':
        units = Math.max(1, distinctSectCount);
        break;
      case 'per_burned_this_night':
        units = 4;
        break;
      case 'per_non_scoring_card':
        units = Math.max(2, minNonScoringFloor);
        break;
      case 'per_ink_drops':
        units = 5;
        break;
      default:
        units = 1;
        break;
    }
    const dynMax = 'max' in dyn ? dyn.max : undefined;
    const cap = (raw: number): number =>
      dynMax !== undefined && Number.isFinite(dynMax) && dynMax > 0 ? Math.min(raw, dynMax) : raw;
    if ('addMult' in dyn && dyn.addMult !== undefined && dyn.addMult > 0) {
      addMult += cap(units * dyn.addMult);
    }
    if ('mulMultStep' in dyn && dyn.mulMultStep !== undefined && dyn.mulMultStep > 0) {
      mulMult *= 1 + cap(units * dyn.mulMultStep);
    }
  }

  return { addMult, mulMult };
}

/**
 * 静态蕴含判定：当同枚灯芯、同结算阶段的 `triggerRule` 触发时，`companionRule` 是否必然伴随同发。
 * - `per_non_scoring_card` 仅在 `triggerRule.condition?.minNonScoringCards >= 1` 时保证非零同发；
 * - 无条件 `companionRule` 必然同发；有条件 `companionRule` 的全部约束均须被 `triggerRule.condition` 逻辑蕴含。
 */
function doesRuleImplyCompanionRule(
  triggerRule: WickScoringRule,
  companionRule: WickScoringRule,
): boolean {
  if (triggerRule === companionRule) {
    return true;
  }
  const cT = triggerRule.condition;
  const cC = companionRule.condition;

  if (
    companionRule.dynamic?.kind === 'per_non_scoring_card' &&
    (cT?.minNonScoringCards ?? 0) < 1
  ) {
    return false;
  }

  if (!cC) {
    return true;
  }
  if (!cT) {
    return false;
  }

  const isSubset = <T>(sub: readonly T[] | undefined, sup: readonly T[] | undefined): boolean => {
    if (!sup || sup.length === 0) return true;
    if (!sub || sub.length === 0) return false;
    const supSet = new Set<T>(sup);
    return sub.every((item) => supSet.has(item));
  };

  if (cC.cardElements && !isSubset(cT.cardElements, cC.cardElements)) return false;
  if (cC.cardParity !== undefined && cT.cardParity !== cC.cardParity) return false;
  if (cC.cardRanks && !isSubset(cT.cardRanks, cC.cardRanks)) return false;
  if (cC.cardHasSeal !== undefined) {
    const tImpliesHasSeal =
      cT.cardHasSeal === true || (cT.cardSeals !== undefined && cT.cardSeals.length > 0);
    if (cC.cardHasSeal ? !tImpliesHasSeal : cT.cardHasSeal !== false) return false;
  }
  if (cC.cardSeals && !isSubset(cT.cardSeals, cC.cardSeals)) return false;

  if (cC.handTypes || cC.excludeHandTypes) {
    const setT = cT.handTypes
      ? new Set<HandType>(cT.handTypes)
      : new Set<HandType>(HAND_TYPES_ASCENDING);
    if (cT.excludeHandTypes) {
      for (const ex of cT.excludeHandTypes) setT.delete(ex);
    }
    const setC = cC.handTypes
      ? new Set<HandType>(cC.handTypes)
      : new Set<HandType>(HAND_TYPES_ASCENDING);
    if (cC.excludeHandTypes) {
      for (const ex of cC.excludeHandTypes) setC.delete(ex);
    }
    for (const h of setT) {
      if (!setC.has(h)) return false;
    }
  }

  if (cC.spellElements && !isSubset(cT.spellElements, cC.spellElements)) return false;
  if (cC.requiresFusion !== undefined) {
    const tRequiresFusion =
      cT.requiresFusion === true ||
      cT.fusionOrigin !== undefined ||
      (cT.fusionTypes !== undefined && cT.fusionTypes.length > 0);
    if (cC.requiresFusion ? !tRequiresFusion : cT.requiresFusion !== false) return false;
  }
  if (cC.fusionOrigin !== undefined && cT.fusionOrigin !== cC.fusionOrigin) return false;
  if (cC.fusionTypes && !isSubset(cT.fusionTypes, cC.fusionTypes)) return false;
  if (
    cC.playedContainsElement !== undefined &&
    cT.playedContainsElement !== cC.playedContainsElement &&
    cT.scoringContainsElement !== cC.playedContainsElement
  ) {
    return false;
  }
  if (
    cC.scoringContainsElement !== undefined &&
    cT.scoringContainsElement !== cC.scoringContainsElement
  ) {
    return false;
  }
  if (cC.minScoringCards !== undefined && (cT.minScoringCards ?? 0) < cC.minScoringCards) return false;
  if (
    cC.maxScoringCards !== undefined &&
    (cT.maxScoringCards === undefined || cT.maxScoringCards > cC.maxScoringCards)
  ) {
    return false;
  }
  if (
    cC.minNonScoringCards !== undefined &&
    (cT.minNonScoringCards ?? 0) < cC.minNonScoringCards
  ) {
    return false;
  }
  if (
    cC.maxHandSizeBeforeCast !== undefined &&
    (cT.maxHandSizeBeforeCast === undefined || cT.maxHandSizeBeforeCast > cC.maxHandSizeBeforeCast)
  ) {
    return false;
  }
  if (
    cC.minHandSizeAfterCast !== undefined &&
    (cT.minHandSizeAfterCast ?? 0) < cC.minHandSizeAfterCast
  ) {
    return false;
  }
  if (
    cC.maxHandSizeAfterCast !== undefined &&
    (cT.maxHandSizeAfterCast === undefined || cT.maxHandSizeAfterCast > cC.maxHandSizeAfterCast)
  ) {
    return false;
  }
  if (
    cC.minBurnedThisNight !== undefined &&
    (cT.minBurnedThisNight ?? 0) < cC.minBurnedThisNight
  ) {
    return false;
  }
  if (
    cC.minDashesRecently !== undefined &&
    (cT.minDashesRecently ?? 0) < cC.minDashesRecently
  ) {
    return false;
  }
  if (cC.minInkDrops !== undefined && (cT.minInkDrops ?? 0) < cC.minInkDrops) return false;
  if (
    cC.minUniqueElementsInHand !== undefined &&
    (cT.minUniqueElementsInHand ?? 0) < cC.minUniqueElementsInHand
  ) {
    return false;
  }
  if (
    cC.exactUniqueElementsScored !== undefined &&
    cT.exactUniqueElementsScored !== cC.exactUniqueElementsScored
  ) {
    return false;
  }
  if (cC.nightParity !== undefined && cT.nightParity !== cC.nightParity) return false;
  if (cC.isBossNight !== undefined && cT.isBossNight !== cC.isBossNight) return false;
  if (
    cC.minFormationNodes !== undefined &&
    (cT.minFormationNodes ?? 0) < cC.minFormationNodes
  ) {
    return false;
  }

  return true;
}

/**
 * 构造同枚灯芯在 `triggerRule` 触发时的槽内真实复合仿射 `M -> mul * M + offset`：
 * 按灯芯内部 `scoringRules` 声明顺序依次复合所有必然伴随同发规则 `M -> (M + a_i) * m_i`。
 */
function estimateComposedWickAffineForTriggerRule(
  triggerRule: WickScoringRule,
  phaseRules: readonly WickScoringRule[],
  wick: WickState,
  distinctSectCount: number,
  emptySlots: number,
): { readonly mul: number; readonly offset: number } {
  let mul = 1;
  let offset = 0;
  const minNonScoring = triggerRule.condition?.minNonScoringCards ?? 0;

  for (let i = 0; i < phaseRules.length; i++) {
    const rule = phaseRules[i]!;
    if (!doesRuleImplyCompanionRule(triggerRule, rule)) {
      continue;
    }
    const p = estimateRuleMultParams(rule, wick, distinctSectCount, emptySlots, minNonScoring);
    offset = (offset + p.addMult) * p.mulMult;
    mul *= p.mulMult;
  }

  return { mul, offset };
}

function isWickPairInvertedInPhase(
  leftWick: WickState,
  leftDef: WickDefinition | undefined,
  leftTier: 0 | 1 | 2,
  rightWick: WickState,
  rightDef: WickDefinition | undefined,
  rightTier: 0 | 1 | 2,
  phase: WickScoringPhaseKey,
  evalOptions: HandEvalOptions,
  emptySlots: number,
  distinctSectCount: number,
): boolean {
  if (leftTier < rightTier) {
    return false;
  }
  if (leftTier > rightTier) {
    return hasCompatibleMulBeforeAddPair(leftDef, rightDef, phase, evalOptions, emptySlots);
  }
  // 同为纯 +倍(0) 或纯 ×倍(2) 满足交换律；仅同为 +/×倍(1) 混合型需按槽内复合仿射 delta = cR*(mL-1) - cL*(mR-1) 判序
  if (leftTier !== 1 || !leftDef?.scoringRules || !rightDef?.scoringRules) {
    return false;
  }
  const leftRules = leftDef.scoringRules.filter(
    (r) =>
      r.phase === phase &&
      isScoringRuleEffectiveForShopWicks(r, evalOptions, emptySlots) &&
      (ruleProvidesAddMult(r) || ruleProvidesMulMult(r)),
  );
  const rightRules = rightDef.scoringRules.filter(
    (r) =>
      r.phase === phase &&
      isScoringRuleEffectiveForShopWicks(r, evalOptions, emptySlots) &&
      (ruleProvidesAddMult(r) || ruleProvidesMulMult(r)),
  );
  if (leftRules.length === 0 || rightRules.length === 0) {
    return false;
  }
  let posGain = 0;
  let negLoss = 0;
  for (let i = 0; i < leftRules.length; i++) {
    const rL = leftRules[i]!;
    const affL = estimateComposedWickAffineForTriggerRule(
      rL,
      leftRules,
      leftWick,
      distinctSectCount,
      emptySlots,
    );
    for (let j = 0; j < rightRules.length; j++) {
      const rR = rightRules[j]!;
      if (!canTwoRulesCoTrigger(rL, rR, phase, evalOptions)) {
        continue;
      }
      const affR = estimateComposedWickAffineForTriggerRule(
        rR,
        rightRules,
        rightWick,
        distinctSectCount,
        emptySlots,
      );
      const delta = affR.offset * (affL.mul - 1) - affL.offset * (affR.mul - 1);
      if (delta > 1e-6) {
        posGain += delta;
      } else if (delta < -1e-6) {
        negLoss += -delta;
      }
    }
  }
  // 帕累托严格占优：调序须在至少一条同发分支严格增伤，且对任何同发分支绝不倒退（杜绝互斥双分支灯芯给出负收益换位）
  return posGain > 1e-6 && negLoss <= 1e-6;
}

function formatWickTierShort(tier: 0 | 1 | 2): string {
  if (tier === 0) return '+倍';
  if (tier === 1) return '+/×倍';
  return '×倍';
}

function countSamePhaseOrderInversions(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  evalOptions: HandEvalOptions,
  emptySlots: number,
  distinctSectCount: number,
): number {
  let total = 0;
  for (let p = 0; p < WICK_ORDER_PHASES.length; p++) {
    const phase = WICK_ORDER_PHASES[p]!.phase;
    const defs = wicks.map((w) => wickCatalog[w.id]);
    const tiers = defs.map((def) =>
      classifyWickMultTierForPhase(def, phase, evalOptions, emptySlots),
    );
    for (let i = 0; i < tiers.length; i++) {
      const ti = tiers[i];
      if (ti === null || ti === undefined) continue;
      for (let j = i + 1; j < tiers.length; j++) {
        const tj = tiers[j];
        if (
          tj !== null &&
          tj !== undefined &&
          isWickPairInvertedInPhase(
            wicks[i]!,
            defs[i],
            ti,
            wicks[j]!,
            defs[j],
            tj,
            phase,
            evalOptions,
            emptySlots,
            distinctSectCount,
          )
        ) {
          total += 1;
        }
      }
    }
  }
  return total;
}

/**
 * 严格遵循 `scoring.ts` 三阶段从左到右结算规则与规则级同发兼容性的灯芯顺位诊断器（纯函数）：
 * - 仅在同一结算阶段（`on_score` / `on_held_card` / `on_card_scored`）内比较 `+倍`(0) < `+/×倍`(1) < `×倍`(2)，
 *   并对同为 `+/×倍` 混合型灯芯按精确仿射增伤 `aR*mR*(mL-1) - aL*mL*(mR-1)` 判序，
 *   且逐条校验有效乘算/加法规则存在真实同发出牌交集（杜绝跨阶段、互斥融合/牌型、满槽空壳灯等零增益误报）；
 * - 若存在真实增伤逆序，返回 1 句面向玩家的增伤提示与与 `reorderWicks` 严格兼容的最少移位序列。
 */
export function analyzeWickOrderOptimization(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  maxWickSlots: number = MAX_WICK_SLOTS,
): WickOrderOptimization | null {
  const safeMaxSlots = Math.max(
    1,
    Math.floor(Number.isFinite(maxWickSlots) ? maxWickSlots : MAX_WICK_SLOTS),
  );
  const clamped = wicks.slice(0, safeMaxSlots);
  if (clamped.length < 2) {
    return null;
  }

  const evalOptions = collectHandEvalOptions(clamped, wickCatalog);
  const emptySlots = Math.max(0, safeMaxSlots - clamped.length);
  const distinctSectCount = new Set(clamped.map((w) => w.sect)).size;
  const initialInversions = countSamePhaseOrderInversions(
    clamped,
    wickCatalog,
    evalOptions,
    emptySlots,
    distinctSectCount,
  );
  if (initialInversions === 0) {
    return null;
  }

  let primaryPhase: WickScoringPhaseKey = 'on_score';
  let primaryPhaseLabel = '总分结算';
  let leftIdx = -1;
  let rightIdx = -1;
  let leftTier: 0 | 1 | 2 = 2;
  let rightTier: 0 | 1 | 2 = 0;

  for (let p = 0; p < WICK_ORDER_PHASES.length; p++) {
    const { phase, label } = WICK_ORDER_PHASES[p]!;
    const defs = clamped.map((w) => wickCatalog[w.id]);
    const tiers = defs.map((def) =>
      classifyWickMultTierForPhase(def, phase, evalOptions, emptySlots),
    );
    let found = false;
    for (let i = 0; i < tiers.length && !found; i++) {
      const ti = tiers[i];
      if (ti === null || ti === undefined) continue;
      for (let j = tiers.length - 1; j > i; j--) {
        const tj = tiers[j];
        if (
          tj !== null &&
          tj !== undefined &&
          isWickPairInvertedInPhase(
            clamped[i]!,
            defs[i],
            ti,
            clamped[j]!,
            defs[j],
            tj,
            phase,
            evalOptions,
            emptySlots,
            distinctSectCount,
          )
        ) {
          primaryPhase = phase;
          primaryPhaseLabel = label;
          leftIdx = i;
          rightIdx = j;
          leftTier = ti;
          rightTier = tj;
          found = true;
          break;
        }
      }
    }
    if (found) break;
  }

  if (leftIdx < 0 || rightIdx < 0) {
    return null;
  }

  const moves: WickReorderStep[] = [];
  const working = clamped.slice();
  let curInv = initialInversions;
  const maxSteps = clamped.length * 2;

  for (let step = 0; step < maxSteps && curInv > 0; step++) {
    let bestMove: WickReorderStep | null = null;
    let bestNextInv = curInv;
    let bestDist = Number.POSITIVE_INFINITY;

    for (let from = 0; from < working.length; from++) {
      for (let to = 0; to < working.length; to++) {
        if (from === to) continue;
        const candidate = working.slice();
        const [moved] = candidate.splice(from, 1);
        candidate.splice(to, 0, moved!);
        const nextInv = countSamePhaseOrderInversions(
          candidate,
          wickCatalog,
          evalOptions,
          emptySlots,
          distinctSectCount,
        );
        const dist = Math.abs(from - to);
        if (
          nextInv < bestNextInv ||
          (nextInv === bestNextInv && nextInv < curInv && dist < bestDist)
        ) {
          bestNextInv = nextInv;
          bestDist = dist;
          bestMove = { fromIndex: from, toIndex: to };
        }
      }
    }

    if (!bestMove || bestNextInv >= curInv) {
      break;
    }
    const [moved] = working.splice(bestMove.fromIndex, 1);
    working.splice(bestMove.toIndex, 0, moved!);
    moves.push(bestMove);
    curInv = bestNextInv;
  }

  if (moves.length === 0) {
    return null;
  }

  const leftWickName = wickCatalog[clamped[leftIdx]!.id]?.name ?? clamped[leftIdx]!.id;
  const rightWickName = wickCatalog[clamped[rightIdx]!.id]?.name ?? clamped[rightIdx]!.id;
  const tipText =
    leftTier === 1 && rightTier === 1
      ? `将「${rightWickName}」(先加更优)移至「${leftWickName}」(高乘区)左侧`
      : `将「${rightWickName}」(${formatWickTierShort(rightTier)})移至「${leftWickName}」(${formatWickTierShort(leftTier)})左侧`;

  return {
    phase: primaryPhase,
    phaseLabel: primaryPhaseLabel,
    leftSlotIndex: leftIdx,
    leftWickName,
    rightSlotIndex: rightIdx,
    rightWickName,
    tipText,
    moves,
  };
}

/**
 * 严格对齐 `shopEngine.reorderWicks` 的纯函数灯芯调序应用器：
 * 按 `moves` 顺序依次执行 `splice(fromIndex, 1)` + `splice(toIndex, 0, moved)`，不修改原数组。
 */
export function applyWickOrderMoves(
  wicks: readonly WickState[],
  moves: readonly WickReorderStep[],
): WickState[] {
  const next = wicks.slice();
  for (let i = 0; i < moves.length; i++) {
    const { fromIndex, toIndex } = moves[i]!;
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex < 0 ||
      fromIndex >= next.length ||
      toIndex < 0 ||
      toIndex >= next.length ||
      fromIndex === toIndex
    ) {
      continue;
    }
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved!);
  }
  return next;
}

/**
 * 计算按 `moves` 调序后实际发生槽位变化的原始灯芯槽位下标集合（用于 ShopUI 悬停「一键优化」高亮受影响槽位）。
 */
export function getWickOrderMovedIndices(
  wicks: readonly WickState[],
  moves: readonly WickReorderStep[],
): ReadonlySet<number> {
  const tagged = wicks.map((_, idx) => idx);
  for (let i = 0; i < moves.length; i++) {
    const { fromIndex, toIndex } = moves[i]!;
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex < 0 ||
      fromIndex >= tagged.length ||
      toIndex < 0 ||
      toIndex >= tagged.length ||
      fromIndex === toIndex
    ) {
      continue;
    }
    const [moved] = tagged.splice(fromIndex, 1);
    tagged.splice(toIndex, 0, moved!);
  }
  const changed = new Set<number>();
  for (let pos = 0; pos < tagged.length; pos++) {
    const origIdx = tagged[pos]!;
    if (origIdx !== pos) {
      changed.add(origIdx);
    }
  }
  return changed;
}

export type ActiveDeckCraftMode = Exclude<DeckServiceInteractMode, 'browse'>;

export interface ShopDeckCraftGuidance {
  /** 当前构筑短标（如「霜门推同素」「雷门推顺子」「影门推三条」「并蒂推两对/融合」） */
  readonly buildBadge: string;
  /** 面向玩家的 1 行构筑向改牌策略摘要（含当前牌组元素/点数统计） */
  readonly summaryText: string;
  /** 建议优先使用的 1–2 项中栏改牌服务 */
  readonly recommendedModes: readonly ActiveDeckCraftMode[];
  /** 若当前构筑有明确招牌蜡封（如燃灰窑→墨封、青瓷脆→琉璃、烙印/泼墨全收→朱砂），高亮对应封蜡键 */
  readonly recommendedSeal: ActiveWaxSeal | null;
  /** 点击「染墨」时自动预选的构筑目标元素（取代硬编码的烬） */
  readonly defaultDyeElement: ElementType;
  /** 各改牌模式下经过 `getDeckCardActionEligibility` 严格放行的推荐目标符牌 ID（每模式最多 6 张） */
  readonly recommendedCardIdsByMode: Readonly<Record<ActiveDeckCraftMode, readonly string[]>>;
  /** 各改牌模式下每张推荐目标牌的精炼纯中文改造理由（6–14 字，键集与 recommendedCardIdsByMode 严格对齐） */
  readonly recommendedCardReasonsByMode: Readonly<
    Record<ActiveDeckCraftMode, Readonly<Record<string, string>>>
  >;
}

export interface ShopDeckCraftGuidanceOptions {
  /** 当前界面正激活的染墨目标元素（若玩家手动切换元素，按当前选中目标过滤推荐牌） */
  readonly activeDyeElement?: ElementType;
  /** 当前界面正激活的封蜡类型（用于过滤已有同印牌） */
  readonly activeSeal?: ActiveWaxSeal;
}

function isElementSect(sect: SectType | undefined): sect is ElementType {
  return sect === 'ember' || sect === 'frost' || sect === 'thunder' || sect === 'shadow';
}

function resolveFusionBuildElements(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  elementCounts: Readonly<Record<ElementType, number>>,
): readonly [ElementType, ElementType] {
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    const rules = def?.scoringRules ?? [];
    for (let r = 0; r < rules.length; r++) {
      const fts = rules[r]!.condition?.fusionTypes;
      if (fts && fts.length > 0) {
        const meta = FUSION_META[fts[0]!];
        if (meta) return meta.elements;
      }
    }
    const sec = w.secondarySect ?? def?.secondarySect;
    if (isElementSect(w.sect) && isElementSect(sec) && w.sect !== sec) {
      return [w.sect, sec];
    }
  }
  const equippedElCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    const p = w.sect ?? def?.sect;
    const s = w.secondarySect ?? def?.secondarySect;
    if (isElementSect(p)) equippedElCounts[p] += 1;
    if (isElementSect(s) && s !== p) equippedElCounts[s] += 1;
  }
  const ranked = [...ELEMENTS].sort(
    (a, b) =>
      equippedElCounts[b] - equippedElCounts[a] || elementCounts[b] - elementCounts[a],
  );
  return [ranked[0]!, ranked[1]!];
}

function resolveFlushBuildElement(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  elementCounts: Readonly<Record<ElementType, number>>,
): ElementType {
  const counts: Record<ElementType, number> = { ember: 0, frost: 0, thunder: 0, shadow: 0 };
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    const primary = w.sect ?? def?.sect;
    const secondary = w.secondarySect ?? def?.secondarySect;
    if (isElementSect(primary)) counts[primary] += 1;
    if (isElementSect(secondary) && secondary !== primary) counts[secondary] += 1;
  }
  // 霜门是同素主宗，若持有霜门灯芯直接锚定霜元素；否则按牌库占比最高元素
  if (counts.frost > 0) {
    return 'frost';
  }
  let bestEl: ElementType = 'frost';
  let bestDeckCount = -1;
  for (const el of ELEMENTS) {
    if (elementCounts[el] > bestDeckCount) {
      bestDeckCount = elementCounts[el];
      bestEl = el;
    }
  }
  return bestEl;
}

/**
 * 第 2–5 夜及中后期夜市中栏「构筑向改牌导引」（纯函数）：
 * 将 `deriveBuildTargetProfile` 与当前牌组元素/点数分布、蜡封状态和各项改牌资格联立，
 * 输出 1 行策略摘要、1–2 个优先改牌按钮、智能默认染墨元素与各模式推荐目标牌 ID。
 */
export function computeShopDeckCraftGuidance(
  state: ShopState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
  options?: ShopDeckCraftGuidanceOptions,
): ShopDeckCraftGuidance | null {
  if (player.wicks.length === 0 || player.deck.length === 0) {
    return null;
  }

  const profile = deriveBuildTargetProfile(player.wicks, wickCatalog, sectCatalog);
  if (!profile) {
    return null;
  }

  const deckVm = buildDeckOverviewViewModel(state, player);
  const cards = deckVm.sortedCards;
  const total = deckVm.totalCards;
  const elementCounts = deckVm.elementCounts;
  const wickIdSet = new Set(player.wicks.map((w) => w.id));

  const rankCounts = new Map<number, number>();
  let maxDeckRank = 8;
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i]!.rank;
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
    if (r > maxDeckRank) maxDeckRank = r;
  }

  let recommendedSeal: ActiveWaxSeal | null = null;
  if (wickIdSet.has('wick_ash_kiln')) {
    recommendedSeal = 'ink_seal';
  } else if (wickIdSet.has('wick_celadon_glaze')) {
    recommendedSeal = 'glaze';
  } else if (wickIdSet.has('wick_scorch_seal') || wickIdSet.has('wick_all_in_ink')) {
    recommendedSeal = 'cinnabar';
  }

  interface PickedCraftTargets {
    readonly ids: readonly string[];
    readonly reasons: Readonly<Record<string, string>>;
  }

  const hasAllInWick = wickIdSet.has('wick_all_in_ink');
  const pickEligibleTargets = (
    mode: ActiveDeckCraftMode,
    dyeTargetElement: ElementType,
    sealTarget: ActiveWaxSeal,
    scoreFn: (card: Card) => number,
    reasonFn: (card: Card) => string,
    limit: number,
  ): PickedCraftTargets => {
    const scored: { readonly id: string; readonly score: number; readonly reason: string }[] = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i]!;
      const eligibility = getDeckCardActionEligibility(card, mode, deckVm, {
        dyeTargetElement,
        sealTarget,
      });
      if (!eligibility.eligible) continue;
      const baseScore = scoreFn(card);
      const mutexBonus =
        mode === 'incinerate' && hasAllInWick && card.seal === 'ink_seal'
          ? 220 + (11 - card.rank)
          : 0;
      const sc = Math.max(baseScore, mutexBonus);
      if (sc <= 0) continue;
      const reason =
        mutexBonus > 0 && mutexBonus >= baseScore
          ? '墨封与泼墨冲突·焚化止损'
          : reasonFn(card);
      scored.push({ id: card.id, score: sc, reason });
    }
    scored.sort((a, b) => b.score - a.score);
    const sliced = scored.slice(0, limit);
    const ids: string[] = [];
    const reasons: Record<string, string> = {};
    for (let i = 0; i < sliced.length; i++) {
      const item = sliced[i]!;
      ids.push(item.id);
      reasons[item.id] = item.reason;
    }
    return { ids, reasons };
  };

  const packCraftTargets = (
    byMode: Readonly<Record<ActiveDeckCraftMode, PickedCraftTargets>>,
  ): Pick<ShopDeckCraftGuidance, 'recommendedCardIdsByMode' | 'recommendedCardReasonsByMode'> => ({
    recommendedCardIdsByMode: {
      incinerate: byMode.incinerate.ids,
      dye: byMode.dye.ids,
      duplicate: byMode.duplicate.ids,
      apply_seal: byMode.apply_seal.ids,
      tune_up: byMode.tune_up.ids,
      tune_down: byMode.tune_down.ids,
    },
    recommendedCardReasonsByMode: {
      incinerate: byMode.incinerate.reasons,
      dye: byMode.dye.reasons,
      duplicate: byMode.duplicate.reasons,
      apply_seal: byMode.apply_seal.reasons,
      tune_up: byMode.tune_up.reasons,
      tune_down: byMode.tune_down.reasons,
    },
  });

  const activeSealForFilter = options?.activeSeal ?? recommendedSeal ?? 'cinnabar';

  // 1. 并蒂 / 融合构筑（2+2 双元素两对融合）
  if (profile.requiresFusion) {
    const [e1, e2] = resolveFusionBuildElements(player.wicks, wickCatalog, elementCounts);
    const fusionSet = new Set<ElementType>([e1, e2]);
    const c1 = elementCounts[e1];
    const c2 = elementCounts[e2];
    const pairCount = c1 + c2;
    const pct = Math.round((pairCount / Math.max(1, total)) * 100);
    const defaultDyeElement: ElementType = c1 <= c2 ? e1 : e2;
    const dyeTarget = options?.activeDyeElement ?? defaultDyeElement;
    const n1 = ELEMENT_META[e1].name;
    const n2 = ELEMENT_META[e2].name;
    const dyeName = ELEMENT_META[defaultDyeElement].name;
    const dyeTargetName = ELEMENT_META[dyeTarget].name;

    const fusionRankMap = new Map<number, Set<ElementType>>();
    for (const c of cards) {
      if (!fusionSet.has(c.element)) continue;
      const set = fusionRankMap.get(c.rank) ?? new Set<ElementType>();
      set.add(c.element);
      fusionRankMap.set(c.rank, set);
    }

    const recommendedModes: ActiveDeckCraftMode[] =
      pct < 65 ? ['dye', 'incinerate'] : ['duplicate', 'apply_seal'];
    const summaryText =
      pct < 65
        ? `${n1}+${n2} ${pairCount}/${total}（${pct}%）· 优先「染墨→${dyeName}」或「焚化」其余异色牌`
        : `${n1}+${n2} 已达 ${pct}% · 优先「拓印」或「封蜡」双元高点核心对`;

    return {
      buildBadge: profile.summaryBadge,
      summaryText,
      recommendedModes,
      recommendedSeal,
      defaultDyeElement,
      ...packCraftTargets({
        incinerate: pickEligibleTargets(
          'incinerate',
          dyeTarget,
          activeSealForFilter,
          (c) => (!fusionSet.has(c.element) ? (c.seal === 'none' ? 100 : 20) + (11 - c.rank) : 0),
          () => '异色杂牌·焚化保双素',
          6,
        ),
        dye: pickEligibleTargets(
          'dye',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            const partnerEls = fusionRankMap.get(c.rank);
            const completesPair = partnerEls ? partnerEls.size === 1 && !partnerEls.has(dyeTarget) : false;
            if (!fusionSet.has(c.element)) {
              return (completesPair ? 140 : 100) + (c.seal === 'none' ? 15 : 0) + c.rank;
            }
            // 若牌库已全为双元且某元明显偏多，允许将偏多元素转至偏少元素平衡 2+2
            if (c.element !== dyeTarget && elementCounts[c.element] - elementCounts[dyeTarget] >= 4) {
              return 40 + c.rank;
            }
            return 0;
          },
          (c) => {
            if (!fusionSet.has(dyeTarget)) {
              return `转为${dyeTargetName}牌·调整配比`;
            }
            if (!fusionSet.has(c.element)) {
              const partnerEls = fusionRankMap.get(c.rank);
              const completesPair = partnerEls
                ? partnerEls.size === 1 && !partnerEls.has(dyeTarget)
                : false;
              return completesPair
                ? `转${dyeTargetName}成双元对·稳融合`
                : `补齐${dyeTargetName}牌·稳触发融合`;
            }
            return `平衡双元·转${dyeTargetName}稳融合`;
          },
          6,
        ),
        duplicate: pickEligibleTargets(
          'duplicate',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (!fusionSet.has(c.element)) return 0;
            const dualRankBonus = (fusionRankMap.get(c.rank)?.size ?? 0) >= 2 ? 40 : 0;
            return 50 + dualRankBonus + (c.seal !== 'none' ? 25 : 0) + c.rank;
          },
          (c) =>
            (fusionRankMap.get(c.rank)?.size ?? 0) >= 2
              ? '双元同点核心·拓印稳融合'
              : '双元主力牌·拓印增厚',
          4,
        ),
        apply_seal: pickEligibleTargets(
          'apply_seal',
          dyeTarget,
          activeSealForFilter,
          (c) =>
            fusionSet.has(c.element)
              ? (c.seal === 'none' ? 100 : 10) +
                ((fusionRankMap.get(c.rank)?.size ?? 0) >= 2 ? 30 : 0) +
                c.rank
              : 0,
          (c) =>
            (fusionRankMap.get(c.rank)?.size ?? 0) >= 2
              ? '双元高点核心·封蜡放大'
              : '双元主力牌·封蜡提伤',
          4,
        ),
        tune_up: pickEligibleTargets(
          'tune_up',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (!fusionSet.has(c.element)) return 0;
            const nextEls = fusionRankMap.get(c.rank + 1);
            return nextEls && !nextEls.has(c.element) ? 100 + c.rank : 0;
          },
          () => '升点凑双元同点·稳融合',
          4,
        ),
        tune_down: pickEligibleTargets(
          'tune_down',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (!fusionSet.has(c.element)) return 0;
            const prevEls = fusionRankMap.get(c.rank - 1);
            return prevEls && !prevEls.has(c.element) ? 100 + c.rank : 0;
          },
          () => '降点凑双元同点·稳融合',
          4,
        ),
      }),
    };
  }

  // 2. 同素构筑（霜门 / 断桥雪 / 冰裂）
  if (profile.targetHandTypes.includes('flush')) {
    const targetEl = resolveFlushBuildElement(player.wicks, wickCatalog, elementCounts);
    const dyeTarget = options?.activeDyeElement ?? targetEl;
    const elCount = elementCounts[targetEl];
    const pct = Math.round((elCount / Math.max(1, total)) * 100);
    const elName = ELEMENT_META[targetEl].name;
    const dyeTargetName = ELEMENT_META[dyeTarget].name;
    const recommendedModes: ActiveDeckCraftMode[] =
      pct < 55 ? ['dye', 'incinerate'] : ['duplicate', 'apply_seal'];
    const summaryText =
      pct < 55
        ? `${elName}牌 ${elCount}/${total}（${pct}%）· 优先「染墨→${elName}」或「焚化」异色牌提纯`
        : `${elName}牌已达 ${pct}% · 优先「拓印」或「封蜡」高点${elName}牌冲倍率`;

    return {
      buildBadge: profile.summaryBadge,
      summaryText,
      recommendedModes,
      recommendedSeal,
      defaultDyeElement: targetEl,
      ...packCraftTargets({
        incinerate: pickEligibleTargets(
          'incinerate',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.element !== targetEl ? (c.seal === 'none' ? 100 : 20) + (11 - c.rank) : 0),
          () => '异色杂牌·焚化提纯',
          6,
        ),
        dye: pickEligibleTargets(
          'dye',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.element !== dyeTarget ? (c.seal === 'none' ? 100 : 40) + c.rank : 0),
          () => `转为${dyeTargetName}牌·拉高同素率`,
          6,
        ),
        duplicate: pickEligibleTargets(
          'duplicate',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.element === targetEl ? 50 + (c.seal !== 'none' ? 35 : 0) + c.rank : 0),
          () => `核心${elName}牌·拓印增厚`,
          4,
        ),
        apply_seal: pickEligibleTargets(
          'apply_seal',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.element === targetEl ? (c.seal === 'none' ? 100 : 10) + c.rank : 0),
          () => `高点${elName}牌·封蜡放大`,
          4,
        ),
        tune_up: pickEligibleTargets(
          'tune_up',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.element === targetEl ? 60 + (11 - c.rank) : 0),
          () => `低点${elName}牌·升点补分`,
          4,
        ),
        tune_down: pickEligibleTargets(
          'tune_down',
          dyeTarget,
          activeSealForFilter,
          () => 0,
          () => '',
          4,
        ),
      }),
    };
  }

  // 3. 顺子构筑（雷门 / 步雷诀 / 跳电弧 / 天鼓芯）
  if (profile.targetHandTypes.includes('straight')) {
    const hasThunderWick = player.wicks.some((w) => {
      const def = wickCatalog[w.id];
      return w.sect === 'thunder' || w.secondarySect === 'thunder' || def?.sect === 'thunder';
    });
    const defaultDyeElement: ElementType = hasThunderWick ? 'thunder' : 'ember';
    const dyeTarget = options?.activeDyeElement ?? defaultDyeElement;
    const dyeTargetName = ELEMENT_META[dyeTarget].name;
    const thunderCount = elementCounts.thunder;
    const thunderPct = Math.round((thunderCount / Math.max(1, total)) * 100);

    const midLow = 3;
    const midHigh = Math.min(8, maxDeckRank - 1);
    let minMidCount = Number.POSITIVE_INFINITY;
    let maxRankCount = 0;
    for (let r = 1; r <= maxDeckRank; r++) {
      const cnt = rankCounts.get(r) ?? 0;
      if (cnt > maxRankCount) maxRankCount = cnt;
      if (r >= midLow && r <= midHigh && cnt < minMidCount) {
        minMidCount = cnt;
      }
    }
    const hasRankGap = maxRankCount - minMidCount >= 2;
    const tuneUpTargets = pickEligibleTargets(
      'tune_up',
      dyeTarget,
      activeSealForFilter,
      (c) => {
        const curCnt = rankCounts.get(c.rank) ?? 0;
        const nextCnt = rankCounts.get(c.rank + 1) ?? 0;
        const diff = curCnt - nextCnt;
        if (diff <= 0 && c.rank !== 1) return 0;
        return 60 + Math.max(0, diff) * 25 + (c.rank === 1 ? 30 : 0);
      },
      () => '邻近缺口·调点补顺',
      4,
    );
    const tuneDownTargets = pickEligibleTargets(
      'tune_down',
      dyeTarget,
      activeSealForFilter,
      (c) => {
        const curCnt = rankCounts.get(c.rank) ?? 0;
        const prevCnt = rankCounts.get(c.rank - 1) ?? 0;
        const diff = curCnt - prevCnt;
        if (diff <= 0 && c.rank !== maxDeckRank) return 0;
        return 60 + Math.max(0, diff) * 25 + (c.rank === maxDeckRank ? 30 : 0);
      },
      () => '邻近缺口·调点补顺',
      4,
    );
    const bestTuneMode: ActiveDeckCraftMode =
      tuneDownTargets.ids.length > tuneUpTargets.ids.length ? 'tune_down' : 'tune_up';
    const recommendedModes: ActiveDeckCraftMode[] =
      hasThunderWick && thunderPct < 35
        ? ['dye', 'incinerate']
        : hasRankGap
          ? [bestTuneMode, 'incinerate']
          : ['incinerate', 'apply_seal'];
    const summaryText =
      hasThunderWick && thunderPct < 35
        ? `雷牌 ${thunderCount}/${total}（${thunderPct}%）· 优先「染墨→雷」中段连号或「焚化」边缘冗牌`
        : hasRankGap
          ? `优先「调点${bestTuneMode === 'tune_down' ? '-1' : '+1'}」补齐 ${midLow}–${midHigh} 中段连号，或「焚化」边缘冗牌`
          : '中段连号齐整 · 优先「焚化」边缘冗牌或给中段牌「封蜡」冲分';

    return {
      buildBadge: profile.summaryBadge,
      summaryText,
      recommendedModes,
      recommendedSeal,
      defaultDyeElement,
      ...packCraftTargets({
        incinerate: pickEligibleTargets(
          'incinerate',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            const cnt = rankCounts.get(c.rank) ?? 0;
            const isEdge = c.rank === 1 || c.rank === maxDeckRank;
            const nonBound = hasThunderWick && c.element !== 'thunder' ? 35 : 0;
            const unsealed = c.seal === 'none' ? 40 : 0;
            if (!isEdge && cnt <= 3) return 0;
            return unsealed + nonBound + (isEdge ? 50 : 0) + cnt * 8;
          },
          (c) => (c.rank === 1 || c.rank === maxDeckRank ? '边缘端号·焚化聚中段' : '冗余重号·焚化清牌'),
          6,
        ),
        dye: pickEligibleTargets(
          'dye',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (c.element === dyeTarget) return 0;
            const isMid = c.rank >= midLow && c.rank <= midHigh;
            return (isMid ? 100 : 40) + (c.seal === 'none' ? 15 : 0) + c.rank;
          },
          (c) =>
            c.rank >= midLow && c.rank <= midHigh
              ? `中段连号·转${dyeTargetName}吃加成`
              : `转为${dyeTargetName}牌·增幅顺子`,
          6,
        ),
        tune_up: tuneUpTargets,
        tune_down: tuneDownTargets,
        duplicate: pickEligibleTargets(
          'duplicate',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            const isMid = c.rank >= midLow && c.rank <= midHigh;
            if (!isMid) return 0;
            const thinBonus = Math.max(0, 6 - (rankCounts.get(c.rank) ?? 0)) * 20;
            return thinBonus + (hasThunderWick && c.element === 'thunder' ? 40 : 15) + (c.seal !== 'none' ? 20 : 0);
          },
          () => '缺口关键点·拓印补顺',
          4,
        ),
        apply_seal: pickEligibleTargets(
          'apply_seal',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            const isMid = c.rank >= 4 && c.rank <= Math.min(7, maxDeckRank);
            return (
              (c.seal === 'none' ? 80 : 0) +
              (isMid ? 45 : 10) +
              (hasThunderWick && c.element === 'thunder' ? 35 : 0)
            );
          },
          (c) =>
            c.rank >= 4 && c.rank <= Math.min(7, maxDeckRank)
              ? '中段核心连号·封蜡放大'
              : '顺子关键牌·封蜡提伤',
          4,
        ),
      }),
    };
  }

  // [BUILD-UX-5] 2–3 烬激活共鸣时也会把 two_pair 写入 targetHandTypes；若明确持有伴弃/大散牌核心芯
  // 且未持有同点重牌/两对专精芯，优先直通 Branch 5 伴弃/泼墨分支，避免被 two_pair 截胡。
  const hasCompanionCoreWick =
    wickIdSet.has('wick_ash_kiln') || wickIdSet.has('wick_all_in_ink');
  const hasHeavyRankOrTwoPairSpecialistWick =
    wickIdSet.has('wick_double_echo') ||
    wickIdSet.has('wick_ghost_needle') ||
    wickIdSet.has('wick_paper_mask') ||
    wickIdSet.has('wick_boss_shears') ||
    wickIdSet.has('wick_shadow_follow');
  const prioritizeCompanionDiscard =
    profile.prefersCompanionDiscard &&
    hasCompanionCoreWick &&
    !hasHeavyRankOrTwoPairSpecialistWick;

  // 4. 三条系 / 两对葫芦构筑（影门 / 暗针 / 纸面具 / 剪灯煞 / 双响 / 单烬）
  if (
    !prioritizeCompanionDiscard &&
    (profile.targetHandTypes.includes('three_of_a_kind') ||
      profile.targetHandTypes.includes('two_pair'))
  ) {
    const isTrips = profile.targetHandTypes.includes('three_of_a_kind');
    const prefersSmallRanks = wickIdSet.has('wick_ghost_needle');
    const hasShadowWick = player.wicks.some((w) => {
      const def = wickCatalog[w.id];
      return w.sect === 'shadow' || w.secondarySect === 'shadow' || def?.sect === 'shadow';
    });
    const defaultDyeElement: ElementType = hasShadowWick ? 'shadow' : 'ember';
    const dyeTarget = options?.activeDyeElement ?? defaultDyeElement;
    const dyeTargetName = ELEMENT_META[dyeTarget].name;

    let focusRank = prefersSmallRanks ? 3 : maxDeckRank;
    let bestFocusScore = -1;
    for (let r = 1; r <= maxDeckRank; r++) {
      const cnt = rankCounts.get(r) ?? 0;
      if (cnt === 0) continue;
      const rankCards = cards.filter((c) => c.rank === r);
      const hasBoundCard = rankCards.some((c) => c.element === defaultDyeElement);
      const hasSealed = rankCards.some((c) => c.seal !== 'none');
      const smallBonus = prefersSmallRanks && r <= 3 ? 250 : 0;
      const sc = smallBonus + cnt * 40 + (hasBoundCard ? 18 : 0) + (hasSealed ? 14 : 0) + r;
      if (sc > bestFocusScore) {
        bestFocusScore = sc;
        focusRank = r;
      }
    }
    const focusCount = rankCounts.get(focusRank) ?? 0;
    const summaryText = prefersSmallRanks
      ? `暗针主攻「${focusRank}点」（现 ${focusCount} 张）· 优先「拓印」1–3 点或「焚化」大点杂牌`
      : `主攻「${focusRank}点」（现 ${focusCount} 张）· 优先「拓印」核心同点或「调点/焚化」聚拢${isTrips ? '三条' : '两对'}`;

    return {
      buildBadge: profile.summaryBadge,
      summaryText,
      recommendedModes: ['duplicate', 'incinerate'],
      recommendedSeal,
      defaultDyeElement,
      ...packCraftTargets({
        duplicate: pickEligibleTargets(
          'duplicate',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (c.rank !== focusRank && !(prefersSmallRanks && c.rank <= 3)) return 0;
            return (
              (c.rank === focusRank ? 120 : 70) +
              (c.element === defaultDyeElement ? 35 : 0) +
              (c.seal !== 'none' ? 30 : 0)
            );
          },
          () =>
            prefersSmallRanks
              ? '暗针小点主力·拓印冲重牌'
              : isTrips
                ? '主攻同点·拓印冲重牌'
                : '主攻同点·拓印稳两对',
          4,
        ),
        incinerate: pickEligibleTargets(
          'incinerate',
          dyeTarget,
          activeSealForFilter,
          (c) => {
            if (c.rank === focusRank) return 0;
            if (prefersSmallRanks && c.rank <= 3) return 0;
            const cnt = rankCounts.get(c.rank) ?? 0;
            return (
              (c.seal === 'none' ? 80 : 15) +
              (c.element !== defaultDyeElement ? 25 : 0) +
              Math.max(0, 6 - cnt) * 15 +
              (prefersSmallRanks ? c.rank : 11 - c.rank)
            );
          },
          () => '非主攻杂点·焚化提纯',
          6,
        ),
        tune_up: pickEligibleTargets(
          'tune_up',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.rank === focusRank - 1 ? 120 + (c.element === defaultDyeElement ? 30 : 0) : 0),
          () => '邻点上调成主攻点',
          4,
        ),
        tune_down: pickEligibleTargets(
          'tune_down',
          dyeTarget,
          activeSealForFilter,
          (c) => (c.rank === focusRank + 1 ? 120 + (c.element === defaultDyeElement ? 30 : 0) : 0),
          () => '邻点下调成主攻点',
          4,
        ),
        dye: pickEligibleTargets(
          'dye',
          dyeTarget,
          activeSealForFilter,
          (c) =>
            c.element !== dyeTarget && (c.rank === focusRank || (prefersSmallRanks && c.rank <= 3))
              ? 100 + (c.rank === focusRank ? 30 : 0)
              : 0,
          () => `主攻点转${dyeTargetName}·吃门派加成`,
          4,
        ),
        apply_seal: pickEligibleTargets(
          'apply_seal',
          dyeTarget,
          activeSealForFilter,
          (c) =>
            c.rank === focusRank || (prefersSmallRanks && c.rank <= 3)
              ? (c.seal === 'none' ? 100 : 10) + (c.rank === focusRank ? 30 : 0)
              : 0,
          () => '主攻核心同点·封蜡放大',
          4,
        ),
      }),
    };
  }

  // 5. 伴弃换牌 / 大散牌专精（燃灰窑 / 泼墨全收）
  if (!profile.prefersCompanionDiscard) {
    return null;
  }
  const isAllIn = wickIdSet.has('wick_all_in_ink');
  const defaultDyeElement: ElementType = 'ember';
  const dyeTarget = options?.activeDyeElement ?? defaultDyeElement;
  const dyeTargetName = ELEMENT_META[dyeTarget].name;
  const finalSeal: ActiveWaxSeal = isAllIn
    ? wickIdSet.has('wick_celadon_glaze')
      ? 'glaze'
      : 'cinnabar'
    : 'ink_seal';
  const branch5SealFilter = options?.activeSeal ?? finalSeal;
  const sealName = WAX_SEALS[finalSeal].name;
  const summaryText = isAllIn
    ? `大散牌全牌计分 · 优先给高点牌印「${sealName}」或「拓印」高点蜡封牌`
    : `伴弃增幅 · 优先给低点杂牌印「${sealName}」弃牌白嫖补摸，或「拓印」墨封牌`;

  return {
    buildBadge: profile.summaryBadge,
    summaryText,
    recommendedModes: ['apply_seal', 'duplicate'],
    recommendedSeal: finalSeal,
    defaultDyeElement,
    ...packCraftTargets({
      apply_seal: pickEligibleTargets(
        'apply_seal',
        dyeTarget,
        branch5SealFilter,
        (c) => (c.seal === 'none' ? 100 + (isAllIn ? c.rank : 11 - c.rank) : 0),
        () => (isAllIn ? '高点主力·印蜡放大' : '低点伴弃·封墨增抽'),
        6,
      ),
      duplicate: pickEligibleTargets(
        'duplicate',
        dyeTarget,
        branch5SealFilter,
        (c) =>
          (c.seal === finalSeal ? 120 : c.seal !== 'none' ? 60 : 20) +
          (isAllIn ? c.rank : 11 - c.rank),
        (c) =>
          isAllIn
            ? c.seal !== 'none'
              ? '高点蜡封主力·拓印放大'
              : '高点主力牌·拓印增厚'
            : c.seal === finalSeal
              ? '墨封伴弃牌·拓印增抽'
              : '低点伴弃牌·拓印增厚',
        4,
      ),
      incinerate: pickEligibleTargets(
        'incinerate',
        dyeTarget,
        branch5SealFilter,
        (c) => (c.seal === 'none' ? 50 + (isAllIn ? 11 - c.rank : c.rank) : 0),
        () => (isAllIn ? '低点素牌·焚化提均点' : '无封杂牌·焚化缩牌库'),
        4,
      ),
      dye: pickEligibleTargets(
        'dye',
        dyeTarget,
        branch5SealFilter,
        (c) => (c.element !== dyeTarget ? 50 + c.rank : 0),
        () => (dyeTarget === 'ember' ? '转为烬牌·吃烬门加成' : `转为${dyeTargetName}牌·统一元素`),
        4,
      ),
      tune_up: pickEligibleTargets(
        'tune_up',
        dyeTarget,
        branch5SealFilter,
        (c) => (isAllIn ? 60 + c.rank : 0),
        () => '高点主力·升点冲伤',
        4,
      ),
      tune_down: pickEligibleTargets(
        'tune_down',
        dyeTarget,
        branch5SealFilter,
        () => 0,
        () => '',
        4,
      ),
    }),
  };
}

const DECK_BUILD_TOP_CORE_LIMIT = 4;

/**
 * 中后期大牌库（第 10 夜起及全阶段「按构筑」视图）轻量理牌分类器（纯函数）：
 * - 将全部牌按当前灯芯构筑分为「✦ 构筑核心 / 常规过渡 / 可焚化杂牌」三组，并给前 4 张最配主力牌标出 `isTopCore`；
 * - 精准兼容双并蒂多色、混色副门派、蜡封专属灯芯（青瓷脆/烙印/燃灰窑）与「泼墨全收 + 墨封」互斥防踩坑；
 * - 第 10 夜起当牌库偏厚（≥42 张或含 ≥6 张可焚化杂牌）且本夜仍余焚化次数时，生成轻量「删牌时机」提示。
 */
export function buildDeckBuildGroupsView(
  state: ShopState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): DeckBuildGroupsView {
  const deckVm = buildDeckOverviewViewModel(state, player);
  const cards = deckVm.sortedCards;
  const total = deckVm.totalCards;
  const elementCounts = deckVm.elementCounts;
  const wickIdSet = new Set(player.wicks.map((w) => w.id));
  const profile =
    player.wicks.length > 0 ? deriveBuildTargetProfile(player.wicks, wickCatalog, sectCatalog) : null;
  const hasAllIn = wickIdSet.has('wick_all_in_ink');
  const hasAshKiln = wickIdSet.has('wick_ash_kiln');
  const hasCeladon = wickIdSet.has('wick_celadon_glaze');
  const hasScorch = wickIdSet.has('wick_scorch_seal');
  const hasCrimsonLotus = wickIdSet.has('wick_crimson_lotus');
  const hasReversePaper = wickIdSet.has('wick_reverse_paper');
  const hasGhostNeedle = wickIdSet.has('wick_ghost_needle');
  const hasBuildProfile = profile !== null || hasReversePaper;

  const equippedElemSects = new Set<ElementType>();
  const explicitFusionEls = new Set<ElementType>();
  for (let i = 0; i < player.wicks.length; i++) {
    const w = player.wicks[i]!;
    const def = wickCatalog[w.id];
    const p = w.sect ?? def?.sect;
    const s = w.secondarySect ?? def?.secondarySect;
    if (isElementSect(p)) equippedElemSects.add(p);
    if (isElementSect(s)) equippedElemSects.add(s);
    if (isElementSect(p) && isElementSect(s) && p !== s) {
      explicitFusionEls.add(p);
      explicitFusionEls.add(s);
    }
    const rules = def?.scoringRules ?? [];
    for (let r = 0; r < rules.length; r++) {
      const fts = rules[r]!.condition?.fusionTypes;
      if (!fts) continue;
      for (let k = 0; k < fts.length; k++) {
        const meta = FUSION_META[fts[k]!];
        if (meta) {
          explicitFusionEls.add(meta.elements[0]);
          explicitFusionEls.add(meta.elements[1]);
        }
      }
    }
  }

  const rankCounts = new Map<number, number>();
  let maxDeckRank = 8;
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i]!.rank;
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
    if (r > maxDeckRank) maxDeckRank = r;
  }

  // 预计算融合构筑成对点数与重牌构筑主攻点数
  const fusionFocusPair = profile?.requiresFusion
    ? resolveFusionBuildElements(player.wicks, wickCatalog, elementCounts)
    : null;
  const activeFusionElSet =
    explicitFusionEls.size > 0
      ? explicitFusionEls
      : fusionFocusPair
        ? new Set<ElementType>([fusionFocusPair[0], fusionFocusPair[1]])
        : new Set<ElementType>();
  const fusionRankMap = new Map<number, Set<ElementType>>();
  if (profile?.requiresFusion) {
    for (const c of cards) {
      if (!activeFusionElSet.has(c.element)) continue;
      const set = fusionRankMap.get(c.rank) ?? new Set<ElementType>();
      set.add(c.element);
      fusionRankMap.set(c.rank, set);
    }
  }

  const flushTargetEl =
    profile && !profile.requiresFusion && profile.targetHandTypes.includes('flush')
      ? resolveFlushBuildElement(player.wicks, wickCatalog, elementCounts)
      : null;

  const hasExplicitHeavyHandWick = player.wicks.some((w) => {
    const def = wickCatalog[w.id];
    return (def?.scoringRules ?? []).some((r) => {
      const hts = r.condition?.handTypes;
      return Boolean(
        hts &&
          (hts.includes('three_of_a_kind') ||
            hts.includes('two_pair') ||
            hts.includes('four_of_a_kind') ||
            hts.includes('full_house')),
      );
    });
  });

  const isTripsOrTwoPair = Boolean(
    profile &&
      !profile.requiresFusion &&
      !profile.targetHandTypes.includes('flush') &&
      !profile.targetHandTypes.includes('straight') &&
      !(hasCrimsonLotus && !hasExplicitHeavyHandWick) &&
      (profile.targetHandTypes.includes('three_of_a_kind') ||
        profile.targetHandTypes.includes('two_pair')),
  );
  const heavyDefaultEl: ElementType | null = equippedElemSects.has('shadow')
    ? 'shadow'
    : equippedElemSects.has('ember')
      ? 'ember'
      : null;
  let heavyFocusRank = hasGhostNeedle ? 3 : maxDeckRank;
  if (isTripsOrTwoPair) {
    let bestScore = -1;
    for (let r = 1; r <= maxDeckRank; r++) {
      const cnt = rankCounts.get(r) ?? 0;
      if (cnt === 0) continue;
      const rankCards = cards.filter((c) => c.rank === r);
      const hasBound = heavyDefaultEl !== null && rankCards.some((c) => c.element === heavyDefaultEl);
      const hasSealed = rankCards.some((c) => c.seal !== 'none');
      const smallBonus = hasGhostNeedle && r <= 3 ? 250 : 0;
      const sc = smallBonus + cnt * 40 + (hasBound ? 18 : 0) + (hasSealed ? 14 : 0) + r;
      if (sc > bestScore) {
        bestScore = sc;
        heavyFocusRank = r;
      }
    }
  }

  const sealBonus = (c: Card): number =>
    c.seal === 'cinnabar' ? 34 : c.seal === 'gold_wax' ? 30 : c.seal === 'glaze' ? 28 : c.seal === 'ink_seal' ? 22 : 0;

  const rawClassified: {
    readonly card: Card;
    readonly tier: DeckBuildTier;
    readonly priorityScore: number;
    readonly reason: string;
  }[] = [];

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!;
    const cnt = rankCounts.get(c.rank) ?? 1;

    // 0. 绝对互斥优先归入可焚化杂牌
    if (hasAllIn && c.seal === 'ink_seal') {
      rawClassified.push({
        card: c,
        tier: 'filler',
        priorityScore: 220 + (11 - c.rank),
        reason: '与「泼墨全收」互斥，主动出牌不触发伴弃墨爆（优先焚化）',
      });
      continue;
    }

    // 0.5 专属蜡封引擎核心卡保护（绝不误标为杂牌）
    if (hasCeladon && c.seal === 'glaze') {
      rawClassified.push({
        card: c,
        tier: 'core',
        priorityScore: 155 + c.rank,
        reason: '契合「青瓷脆」琉璃蜡封核心',
      });
      continue;
    }
    if (hasScorch && c.seal === 'cinnabar') {
      rawClassified.push({
        card: c,
        tier: 'core',
        priorityScore: 155 + c.rank,
        reason: '契合「烙印」朱砂蜡封核心',
      });
      continue;
    }
    if (hasAshKiln && !hasAllIn && c.seal === 'ink_seal') {
      rawClassified.push({
        card: c,
        tier: 'core',
        priorityScore: 150 + (11 - c.rank),
        reason: '契合「燃灰窑」墨封伴弃核心',
      });
      continue;
    }

    // 1. 融合 / 并蒂构筑
    if (profile?.requiresFusion) {
      const inFocus = activeFusionElSet.has(c.element);
      const isDualPaired = (fusionRankMap.get(c.rank)?.size ?? 0) >= 2;
      if (inFocus) {
        if (isDualPaired || c.seal !== 'none' || c.rank >= 8) {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 100 + (isDualPaired ? 45 : 0) + sealBonus(c) + c.rank,
            reason: isDualPaired
              ? '并蒂双元成对核心牌'
              : c.seal !== 'none'
                ? '融合主力色带蜡封核心'
                : '融合主力色高点核心',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 55 + c.rank,
            reason: '融合主力色，可留作配对或封蜡',
          });
        }
      } else if (explicitFusionEls.size > 0) {
        if (c.seal !== 'none') {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 45 + sealBonus(c) + c.rank,
            reason: '异色但带蜡封，建议「染墨」转为并蒂主力色',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 130 + (11 - c.rank),
            reason: '非并蒂主力元素且素纸，会稀释融合摸牌（优先焚化/染墨）',
          });
        }
      } else {
        // 泛融合（纯双引 / 2杂）不锁死元素，仅把孤点低份弱色素纸归入杂牌
        if (c.seal === 'none' && cnt <= 2 && c.rank <= 5) {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 95 + (11 - c.rank),
            reason: '孤点低份素纸牌，拖慢双元成对（可优先焚化）',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 45 + sealBonus(c) + cnt * 6 + c.rank,
            reason: '泛融合可用配对牌',
          });
        }
      }
      continue;
    }

    // 2. 同素构筑（霜门 / 断桥雪 / 玄冰魄 / 冰裂）
    if (flushTargetEl !== null) {
      const targetName = ELEMENT_META[flushTargetEl].name;
      if (c.element === flushTargetEl) {
        if (c.seal !== 'none' || c.rank >= 7) {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 105 + sealBonus(c) + c.rank,
            reason:
              c.seal !== 'none'
                ? `${targetName}同素带蜡封主力牌`
                : `${targetName}同素高点主力牌`,
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 60 + c.rank,
            reason: `${targetName}同素常规牌，维持牌库同色浓度`,
          });
        }
      } else if (equippedElemSects.has(c.element)) {
        rawClassified.push({
          card: c,
          tier: 'keep',
          priorityScore: 45 + sealBonus(c) + c.rank,
          reason: `契合副门派${ELEMENT_META[c.element].name}灯芯，暂不建议删牌`,
        });
      } else if (c.seal !== 'none') {
        rawClassified.push({
          card: c,
          tier: 'keep',
          priorityScore: 40 + sealBonus(c) + c.rank,
          reason: `异色但带蜡封，建议「染墨→${targetName}」转正`,
        });
      } else {
        rawClassified.push({
          card: c,
          tier: 'filler',
          priorityScore: 130 + (11 - c.rank),
          reason: `非${targetName}素纸杂牌，稀释同素摸牌（优先焚化/染墨）`,
        });
      }
      continue;
    }

    // 3. 顺子构筑（雷门 / 步雷诀 / 跳电弧 / 天鼓芯）
    if (profile?.targetHandTypes.includes('straight')) {
      const hasThunder = equippedElemSects.has('thunder');
      const isMid = c.rank >= 3 && c.rank <= Math.min(8, maxDeckRank - 1);
      const isEdge = c.rank === 1 || c.rank === maxDeckRank;
      const isThunderMatch = hasThunder && c.element === 'thunder';
      if (isMid && (c.seal !== 'none' || isThunderMatch || (c.rank >= 4 && c.rank <= 7 && cnt <= 4))) {
        rawClassified.push({
          card: c,
          tier: 'core',
          priorityScore:
            100 +
            sealBonus(c) +
            (isThunderMatch ? 32 : 0) +
            (c.rank >= 4 && c.rank <= 7 ? 16 : 0) +
            Math.max(0, 5 - cnt) * 8,
          reason: isThunderMatch ? '雷系中段顺子骨干核心' : '中段顺子骨干核心牌',
        });
      } else if (c.seal === 'none' && (isEdge || cnt >= 5)) {
        rawClassified.push({
          card: c,
          tier: 'filler',
          priorityScore:
            95 + (isEdge ? 40 : 0) + cnt * 8 + (hasThunder && c.element !== 'thunder' ? 24 : 0),
          reason: isEdge
            ? '顺子边缘素纸牌，难衔接中段连号（优先焚化）'
            : `「${c.rank}点」冗余素纸偏多，易卡顺子（可优先焚化）`,
        });
      } else {
        rawClassified.push({
          card: c,
          tier: 'keep',
          priorityScore: 50 + sealBonus(c) + (isMid ? 15 : 0) + c.rank,
          reason: '常规连号衔接牌',
        });
      }
      continue;
    }

    // 4. 三条 / 两对重牌构筑（影门 / 暗针 / 纸面具 / 剪灯煞 / 双响）
    if (isTripsOrTwoPair) {
      const isFocus = c.rank === heavyFocusRank;
      const isSmallCore = hasGhostNeedle && c.rank <= 3;
      const isBoundEl = heavyDefaultEl !== null && c.element === heavyDefaultEl;
      if (isFocus || isSmallCore || (cnt >= 5 && c.seal !== 'none')) {
        rawClassified.push({
          card: c,
          tier: 'core',
          priorityScore:
            105 +
            (isFocus ? 45 : 0) +
            (isSmallCore ? 35 : 0) +
            sealBonus(c) +
            (isBoundEl ? 18 : 0) +
            cnt * 5,
          reason: isSmallCore
            ? '暗针 1–3 点核心牌'
            : `主攻「${heavyFocusRank}点」重牌核心`,
        });
      } else if (
        c.seal === 'none' &&
        (hasGhostNeedle ? c.rank >= 7 : cnt <= 3 || (cnt <= 4 && c.rank <= 4))
      ) {
        rawClassified.push({
          card: c,
          tier: 'filler',
          priorityScore:
            105 +
            (hasGhostNeedle ? c.rank * 6 : (11 - c.rank) * 4) +
            Math.max(0, 5 - cnt) * 14 +
            (heavyDefaultEl !== null && !isBoundEl ? 15 : 0),
          reason: hasGhostNeedle
            ? '大点素纸杂牌，稀释 1–3 点摸牌（优先焚化）'
            : '零散低份素纸杂牌，拖慢聚对/三条（优先焚化）',
        });
      } else {
        rawClassified.push({
          card: c,
          tier: 'keep',
          priorityScore: 50 + sealBonus(c) + cnt * 8 + c.rank,
          reason: '常规过渡牌，可调点向主叠靠拢',
        });
      }
      continue;
    }

    // 5. 泼墨全收 / 红莲伴弃 / 逆纸 / 燃灰窑特化
    if (hasAllIn || hasCrimsonLotus || hasReversePaper || profile?.prefersCompanionDiscard) {
      if (hasAllIn) {
        if (c.seal !== 'none' || c.rank >= 8) {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 105 + sealBonus(c) + c.rank * 4,
            reason: '高点/蜡封大散牌全计分核心',
          });
        } else if (c.rank <= 4) {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 110 + (11 - c.rank) * 5,
            reason: '低点素纸拉低大散牌均分（可优先焚化）',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 50 + c.rank * 3,
            reason: '中段散牌，可封朱砂/金蜡提分',
          });
        }
      } else if (hasCrimsonLotus) {
        if (c.element === 'ember' || c.seal !== 'none') {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 105 + (c.element === 'ember' ? 30 : 0) + sealBonus(c) + c.rank,
            reason:
              c.element === 'ember' ? '契合「红莲灯芯」烬牌伴弃叠层' : '带蜡封高价值留用牌',
          });
        } else if (c.rank <= 5) {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 115 + (11 - c.rank) * 4,
            reason: '非烬低点素纸，不提供红莲叠层所需的烬元素（可优先焚化）',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 50 + c.rank,
            reason: '非烬高点牌，建议「染墨→烬」配合红莲',
          });
        }
      } else if (hasReversePaper) {
        const isOdd = c.rank % 2 === 1;
        if (isOdd) {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 105 + sealBonus(c) + c.rank * 3,
            reason: '契合「逆纸」奇数成牌 +36筹 +1倍',
          });
        } else if (c.seal !== 'none') {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 55 + sealBonus(c) + c.rank,
            reason: '偶数带蜡封，建议「调点±1」转为奇点',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 115 + c.rank * 3,
            reason: '偶数素纸触发「逆纸」-5筹减益（优先焚化或调点）',
          });
        }
      } else {
        if (c.seal !== 'none') {
          rawClassified.push({
            card: c,
            tier: 'core',
            priorityScore: 100 + sealBonus(c) + c.rank,
            reason: '蜡封伴弃增幅主力牌',
          });
        } else if (c.rank <= 3) {
          rawClassified.push({
            card: c,
            tier: 'filler',
            priorityScore: 95 + (11 - c.rank) * 4,
            reason: '无蜡封低点素纸，可封墨封或焚化瘦身',
          });
        } else {
          rawClassified.push({
            card: c,
            tier: 'keep',
            priorityScore: 50 + c.rank,
            reason: '常规过渡牌',
          });
        }
      }
      continue;
    }

    // 6. 无明确流派画像 / 0 灯芯兜底：封蜡核心 -> 常规素纸 -> 低点素纸
    if (c.seal !== 'none' || (player.wicks.length > 0 && c.rank >= 9)) {
      rawClassified.push({
        card: c,
        tier: 'core',
        priorityScore: 90 + sealBonus(c) + c.rank,
        reason: c.seal !== 'none' ? '已封蜡高价值符牌' : '高点数主力符牌',
      });
    } else if (c.rank <= 2) {
      rawClassified.push({
        card: c,
        tier: 'filler',
        priorityScore: 85 + (11 - c.rank) * 5,
        reason: '低点素纸牌，牌库偏厚时可优先焚化',
      });
    } else {
      rawClassified.push({
        card: c,
        tier: 'keep',
        priorityScore: 45 + c.rank,
        reason: '常规过渡牌',
      });
    }
  }

  const compareWithinGroup = (
    a: (typeof rawClassified)[number],
    b: (typeof rawClassified)[number],
  ): number => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (b.card.rank !== a.card.rank) return b.card.rank - a.card.rank;
    const elDiff = ELEMENT_RANK_ORDER[a.card.element] - ELEMENT_RANK_ORDER[b.card.element];
    if (elDiff !== 0) return elDiff;
    return a.card.id.localeCompare(b.card.id);
  };

  const coreRaw = rawClassified.filter((x) => x.tier === 'core').sort(compareWithinGroup);
  const keepRaw = rawClassified.filter((x) => x.tier === 'keep').sort(compareWithinGroup);
  const fillerRaw = rawClassified.filter((x) => x.tier === 'filler').sort(compareWithinGroup);

  const cardMetaById: Record<string, DeckBuildCardItem> = {};
  const toFinal = (
    arr: readonly (typeof rawClassified)[number][],
    markTopCore: boolean,
  ): readonly DeckBuildCardItem[] =>
    arr.map((item, idx) => {
      const entry: DeckBuildCardItem = {
        card: item.card,
        tier: item.tier,
        priorityScore: item.priorityScore,
        isTopCore: markTopCore && hasBuildProfile && idx < DECK_BUILD_TOP_CORE_LIMIT,
        reason: item.reason,
      };
      cardMetaById[item.card.id] = entry;
      return entry;
    });

  const coreItems = toFinal(coreRaw, true);
  const keepItems = toFinal(keepRaw, false);
  const fillerItems = toFinal(fillerRaw, false);

  const buildLabel = profile
    ? profile.summaryBadge
    : hasReversePaper
      ? '逆纸·奇点流'
      : '通用牌序';
  const groups: DeckBuildGroup[] = [];
  if (coreItems.length > 0) {
    groups.push({
      tier: 'core',
      label: hasBuildProfile ? '✦ 构筑核心' : '✦ 封蜡高点',
      badgeText: `${coreItems.length} 张`,
      items: coreItems,
    });
  }
  if (keepItems.length > 0) {
    groups.push({
      tier: 'keep',
      label: '常规过渡',
      badgeText: `${keepItems.length} 张`,
      items: keepItems,
    });
  }
  if (fillerItems.length > 0) {
    groups.push({
      tier: 'filler',
      label: '可焚化杂牌',
      badgeText: `${fillerItems.length} 张`,
      items: fillerItems,
    });
  }

  // 第 10 夜起「删牌时机」轻量提醒：仅在牌库偏厚（≥42 张）或杂牌 ≥6 张且本夜仍余焚化次数时出现
  let pruneNudge: DeckPruneNudge | null = null;
  if (
    state.night >= 10 &&
    total > deckVm.minDeckSize &&
    deckVm.incinerateRemainingThisNight > 0 &&
    fillerItems.length > 0 &&
    (total >= 42 || fillerItems.length >= 6)
  ) {
    const canAffordNow = deckVm.canIncinerate;
    pruneNudge = {
      headline: `第 ${state.night} 夜瘦身时机：牌库 ${total} 张（含 ${fillerItems.length} 张杂牌）`,
      detail: canAffordNow
        ? `本夜尚余焚化次数，点击即可把 ${fillerItems.length} 张稀释摸牌的杂牌置顶并直接删牌`
        : `本夜尚余焚化次数，凑够 ${deckVm.incineratePrice} 墨后可删 1 张杂牌稳住成牌率`,
      fillerCount: fillerItems.length,
      totalCards: total,
      canAffordNow,
      incineratePrice: deckVm.incineratePrice,
      ctaLabel: canAffordNow
        ? `去删杂牌 · ${deckVm.incineratePrice}墨 →`
        : `需 ${deckVm.incineratePrice}墨焚化`,
    };
  }

  return {
    hasBuildProfile,
    buildLabel,
    groups,
    cardMetaById,
    coreCount: coreItems.length,
    keepCount: keepItems.length,
    fillerCount: fillerItems.length,
    pruneNudge,
  };
}

export interface WickSellSectDrop {
  readonly sect: SectType;
  readonly sectName: string;
  readonly beforeCount: number;
  readonly afterCount: number;
  readonly lostTierLabel: string;
  readonly lostRequiredCount: number;
  readonly fallbackTierLabel: string | null;
  readonly fallbackRequiredCount: number | null;
}

export interface WickSellImpactPreview {
  readonly slotIndex: number;
  readonly wickId: string;
  readonly wickName: string;
  readonly refund: number;
  readonly isTemporary: boolean;
  readonly sectDrops: readonly WickSellSectDrop[];
  readonly lostStacks: number;
  readonly losesShopDiscount: boolean;
  /** 若该灯芯提供不可替代的规则改写（4张成同素/顺子、顺子跳点、对子融合、全牌计分或 +手牌上限） */
  readonly lostRuleNotes: readonly string[];
  /** 若余下灯芯仍含「百家灯」(per_distinct_sect) 且本次出售降低了主门派种类数 */
  readonly distinctSectDrop: { readonly before: number; readonly after: number } | null;
  /** 是否存在会造成共鸣降档 / 失去规则改写 / 清空叠层 / 折扣失效 / 百家灯降档的不可逆损失 */
  readonly hasWarning: boolean;
  readonly summaryText: string;
  readonly detailNote: string | null;
}

/**
 * 预览出售已装备灯芯后的精确影响（与 `sellWickInShop` / `scoring.ts` 规则 100% 对齐）：
 * - 精准计算单门派与并蒂双门派出售后的 2 / 3 / 5 档共鸣降档或失去；
 * - 识别永久叠层清零、夜市货架折扣立即恢复原价、以及剩余「百家灯」主门派数下降；
 * - 安全腾槽时给出明确安心提示，助力第 4–12 夜 5 槽满槽换装零误卖。
 */
export function previewWickSellImpact(
  player: ShopPlayerSnapshot,
  slotIndex: number,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): WickSellImpactPreview | null {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= player.wicks.length) {
    return null;
  }

  const wick = player.wicks[slotIndex]!;
  const def = wickCatalog[wick.id];
  const wickName = def?.name ?? wick.id;
  const refundInfo = computeWickSellRefund(wick, wickCatalog);
  const isTemporary = Boolean(wick.temporary);

  const beforeCounts = countEquippedSects(player.wicks, wickCatalog);
  const afterWicks = player.wicks.filter((_, idx) => idx !== slotIndex);
  const afterCounts = countEquippedSects(afterWicks, wickCatalog);

  const rawSecondary = wick.secondarySect ?? def?.secondarySect;
  const effectiveSecondary =
    rawSecondary !== undefined && rawSecondary !== wick.sect ? rawSecondary : undefined;
  const affectedSects: readonly SectType[] =
    effectiveSecondary !== undefined ? [wick.sect, effectiveSecondary] : [wick.sect];

  const findHighestTier = (sect: SectType, count: number) => {
    const tiers = SECTS[sect].tiers;
    let best: (typeof tiers)[number] | null = null;
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i]!;
      if (count >= t.requiredCount) {
        best = t;
      }
    }
    return best;
  };

  const sectDrops: WickSellSectDrop[] = [];
  const sectStepNotes: string[] = [];
  for (let i = 0; i < affectedSects.length; i++) {
    const sect = affectedSects[i]!;
    const sectEntry = SECTS[sect];
    const beforeCount = beforeCounts[sect];
    const afterCount = afterCounts[sect];
    const beforeTier = findHighestTier(sect, beforeCount);
    const afterTier = findHighestTier(sect, afterCount);
    const shortSect = sectEntry.name.slice(0, 1);
    sectStepNotes.push(`${shortSect} ${beforeCount}→${afterCount}`);

    if (
      beforeTier !== null &&
      (afterTier === null || afterTier.requiredCount < beforeTier.requiredCount)
    ) {
      sectDrops.push({
        sect,
        sectName: sectEntry.name,
        beforeCount,
        afterCount,
        lostTierLabel: beforeTier.label,
        lostRequiredCount: beforeTier.requiredCount,
        fallbackTierLabel: afterTier?.label ?? null,
        fallbackRequiredCount: afterTier?.requiredCount ?? null,
      });
    }
  }

  const lostStacks = Number.isFinite(wick.stacks) ? Math.max(0, Math.floor(wick.stacks)) : 0;
  const shopPriceMult = def?.ruleModifiers?.shopPriceMult;
  const losesShopDiscount =
    wick.id === 'wick_night_peddler' ||
    (shopPriceMult !== undefined &&
      Number.isFinite(shopPriceMult) &&
      shopPriceMult > 0 &&
      shopPriceMult < 1);

  const remainingHasDistinctSect = afterWicks.some((w) =>
    wickCatalog[w.id]?.scoringRules?.some((r) => r.dynamic?.kind === 'per_distinct_sect'),
  );
  let distinctSectDrop: { readonly before: number; readonly after: number } | null = null;
  if (remainingHasDistinctSect) {
    // 严格对齐 scoring.ts:483：百家灯仅统计每枚灯芯的主门派 wick.sect
    const beforeDistinct = new Set(player.wicks.map((w) => w.sect)).size;
    const afterDistinct = new Set(afterWicks.map((w) => w.sect)).size;
    if (afterDistinct < beforeDistinct) {
      distinctSectDrop = { before: beforeDistinct, after: afterDistinct };
    }
  }

  // 数据驱动检查规则改写与 +手牌上限损失（仅当剩余灯芯不再提供同类规则时预警）
  const lostRuleNotes: string[] = [];
  const rm = def?.ruleModifiers;
  if (rm) {
    const afterMods = afterWicks
      .map((w) => wickCatalog[w.id]?.ruleModifiers)
      .filter((m): m is NonNullable<typeof m> => m !== undefined);
    if (
      rm.flushMinCards !== undefined &&
      rm.flushMinCards < 5 &&
      !afterMods.some((m) => m.flushMinCards !== undefined && m.flushMinCards <= rm.flushMinCards!)
    ) {
      lostRuleNotes.push(`将失去「${rm.flushMinCards} 张成同素」规则`);
    }
    if (
      rm.straightMinCards !== undefined &&
      rm.straightMinCards < 5 &&
      !afterMods.some(
        (m) => m.straightMinCards !== undefined && m.straightMinCards <= rm.straightMinCards!,
      )
    ) {
      lostRuleNotes.push(`将失去「${rm.straightMinCards} 张成顺子」规则`);
    }
    if (
      rm.straightMaxGap !== undefined &&
      rm.straightMaxGap > 0 &&
      !afterMods.some((m) => m.straightMaxGap !== undefined && m.straightMaxGap >= rm.straightMaxGap!)
    ) {
      lostRuleNotes.push('将失去「顺子跳点」规则');
    }
    if (rm.allowPairFusion && !afterMods.some((m) => m.allowPairFusion === true)) {
      lostRuleNotes.push('将失去「对子 1+1 融合」规则');
    }
    if (rm.allCardsScore && !afterMods.some((m) => m.allCardsScore === true)) {
      lostRuleNotes.push('将失去「全牌计分」规则');
    }
    if (
      rm.maxHandSizeDelta !== undefined &&
      Number.isFinite(rm.maxHandSizeDelta) &&
      rm.maxHandSizeDelta > 0
    ) {
      lostRuleNotes.push(`手牌上限将 -${Math.floor(rm.maxHandSizeDelta)}`);
    }
  }

  const extraWarnings: string[] = [];
  if (sectDrops.some((d) => d.lostRequiredCount >= 5)) {
    extraWarnings.push('将失去 5 门派终极质变');
  }
  extraWarnings.push(...lostRuleNotes);
  if (lostStacks > 0) {
    extraWarnings.push(`将清空已叠加 ×${lostStacks} 层永久成长`);
  }
  if (losesShopDiscount) {
    extraWarnings.push('本夜剩余货架折扣将立即恢复原价');
  }
  if (distinctSectDrop !== null) {
    extraWarnings.push(
      `「百家灯」主门派数 ${distinctSectDrop.before}→${distinctSectDrop.after}`,
    );
  }

  const hasWarning =
    sectDrops.length > 0 ||
    lostRuleNotes.length > 0 ||
    lostStacks > 0 ||
    losesShopDiscount ||
    distinctSectDrop !== null;

  let summaryText: string;
  let detailParts: string[] = [];
  if (sectDrops.length > 0) {
    const dropTexts = sectDrops.map((d) =>
      d.fallbackTierLabel
        ? `「${d.lostTierLabel}」降为「${d.fallbackTierLabel}」`
        : `失去「${d.lostTierLabel}」`,
    );
    summaryText = `⚠ 出售「#${slotIndex + 1} ${wickName}」返还 +${refundInfo.refund} 墨：${dropTexts.join('，')}`;
    detailParts = [...extraWarnings];
    if (isTemporary) {
      detailParts.push('临时灯芯返还 0 墨（本夜结束后亦会消散）');
    }
  } else if (hasWarning) {
    summaryText = `⚠ 出售「#${slotIndex + 1} ${wickName}」返还 +${refundInfo.refund} 墨：${extraWarnings[0]!}`;
    detailParts = extraWarnings.slice(1);
    if (sectStepNotes.length > 0) {
      detailParts.push(`门派计数 ${sectStepNotes.join(' · ')}（未降共鸣档位）`);
    }
    if (isTemporary) {
      detailParts.push('临时灯芯返还 0 墨');
    }
  } else {
    summaryText = `出售「#${slotIndex + 1} ${wickName}」返还 +${refundInfo.refund} 墨 · 安全腾槽（不影响现有门派共鸣）`;
    if (isTemporary) {
      detailParts.push('临时灯芯返还 0 墨（本夜结束后亦会消散）');
    } else if (sectStepNotes.length > 0) {
      detailParts.push(`门派计数 ${sectStepNotes.join(' · ')}`);
    }
  }

  return {
    slotIndex,
    wickId: wick.id,
    wickName,
    refund: refundInfo.refund,
    isTemporary,
    sectDrops,
    lostStacks,
    losesShopDiscount,
    lostRuleNotes,
    distinctSectDrop,
    hasWarning,
    summaryText,
    detailNote: detailParts.length > 0 ? detailParts.join(' ｜ ') : null,
  };
}

export type CardPackFitTone = 'fit' | 'neutral' | 'caution';

export interface CardPackChoiceViewModel {
  readonly choiceIndex: number;
  readonly card: Card;
  readonly sameCopyCount: number;
  readonly maxSameCopies: number;
  readonly sameRankCount: number;
  readonly canPick: boolean;
  readonly disabledReason: string | null;
  readonly isBuildFit: boolean;
  readonly fitBadge: string | null;
  /** 面向新玩家的 3 态配适分级：契合 / 中性 / 稀释或互斥预警 */
  readonly fitTone: CardPackFitTone;
  /** 不配或互斥时的短预警徽标（如「⚠ 互斥·墨封失效」「⚠ 非主力色」），无预警时为 null */
  readonly cautionBadge: string | null;
  /** 1 句白话中文说明：为什么这张牌配/不配当前构筑（或可跳过保持牌组精简） */
  readonly fitReason: string;
  readonly deckCountText: string;
}

export interface CardPackModalViewModel {
  readonly buildBadge: string | null;
  readonly deckSummaryText: string;
  readonly choices: readonly CardPackChoiceViewModel[];
}

const WALKER_BUILD_ELEMENT_HINT: Readonly<
  Partial<Record<ShopPlayerSnapshot['walkerId'], { readonly element: ElementType; readonly reason: string }>>
> = {
  book_burner: { element: 'ember', reason: '契合「焚书生」烬牌筹码翻倍' },
  frost_wanderer: { element: 'frost', reason: '契合「寒江客」开局赠霜与霜控体系' },
  thunder_disciple: { element: 'thunder', reason: '契合「雷公徒」雷连锁 +2 跳' },
  faceless_actor: { element: 'shadow', reason: '契合「无面伶」影牌摸牌权重 ×2' },
};

/**
 * 构建符牌包（3 选 1 / 4 选 2）弹窗的构筑向选牌导引（纯函数，零改 shopEngine）：
 * - 弹窗深色遮罩遮住中栏牌组时，顶部直出当前牌组总张数与四元素占比 + 构筑短标；
 * - 逐张符牌给出 3 态分级（`fit` / `neutral` / `caution`）、徽标与 1 句白话理由（并蒂补缺 / 同素提纯 /
 *   顺子补缺连号 / 影门三条或1–3点暗针 / 逆纸单点 / 红莲叠层 / 行者本命色 / 蜡封直连 / 异色稀释与泼墨墨封互斥提醒），
 *   严守「泼墨全收不推墨封」与「6 张同名上限 / 52 张总牌上限」禁选防呆。
 */
export function buildCardPackChoicesViewModel(
  pending: PendingCardPack,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): CardPackModalViewModel {
  const maxDeckSize = DECK_SERVICE_PRICING.maxDeckSize;
  const maxSameCopies = DECK_SERVICE_PRICING.maxCopiesPerRankElement;
  const deckLength = player.deck.length;
  const deckAtCap = deckLength >= maxDeckSize;

  const elementCounts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  const rankCounts = new Map<number, number>();
  const signatureCounts = new Map<string, number>();
  let maxDeckRank = 8;

  for (let i = 0; i < deckLength; i++) {
    const c = player.deck[i]!;
    elementCounts[c.element] += 1;
    rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
    const sig = `${c.element}:${c.rank}`;
    signatureCounts.set(sig, (signatureCounts.get(sig) ?? 0) + 1);
    if (c.rank > maxDeckRank) maxDeckRank = c.rank;
  }

  let maxRankCount = 0;
  for (let r = 1; r <= maxDeckRank; r++) {
    const cnt = rankCounts.get(r) ?? 0;
    if (cnt > maxRankCount) maxRankCount = cnt;
  }

  const profile =
    player.wicks.length > 0 ? deriveBuildTargetProfile(player.wicks, wickCatalog, sectCatalog) : null;
  const wickIdSet = new Set(player.wicks.map((w) => w.id));
  const hasAllInInk = wickIdSet.has('wick_all_in_ink');
  const hasAshKiln = wickIdSet.has('wick_ash_kiln');
  const hasCeladon = wickIdSet.has('wick_celadon_glaze');
  const hasScorch = wickIdSet.has('wick_scorch_seal');
  const prefersSmallRanks = wickIdSet.has('wick_ghost_needle');
  const hasReversePaper = wickIdSet.has('wick_reverse_paper');
  const hasCrimsonLotus = wickIdSet.has('wick_crimson_lotus');

  const isFusion = Boolean(profile?.requiresFusion);
  const isFlush = !isFusion && Boolean(profile?.targetHandTypes.includes('flush'));
  const isStraight = !isFusion && !isFlush && Boolean(profile?.targetHandTypes.includes('straight'));
  const isRankFocus =
    !isFusion &&
    !isFlush &&
    !isStraight &&
    Boolean(
      profile?.targetHandTypes.some(
        (h) =>
          h === 'three_of_a_kind' ||
          h === 'full_house' ||
          h === 'four_of_a_kind' ||
          h === 'two_pair',
      ),
    );
  const isCompanion =
    !isFusion && !isFlush && !isStraight && !isRankFocus && Boolean(profile?.prefersCompanionDiscard);

  const sectCounts = countEquippedSects(player.wicks, wickCatalog);
  const explicitFusionElements = new Set<ElementType>();
  for (let i = 0; i < player.wicks.length; i++) {
    const w = player.wicks[i]!;
    const def = wickCatalog[w.id];
    const rules = def?.scoringRules;
    if (rules) {
      for (let r = 0; r < rules.length; r++) {
        const fts = rules[r]!.condition?.fusionTypes;
        if (!fts) continue;
        for (let f = 0; f < fts.length; f++) {
          const pair = FUSION_META[fts[f]!]?.elements;
          if (pair) {
            explicitFusionElements.add(pair[0]);
            explicitFusionElements.add(pair[1]);
          }
        }
      }
    }
    const s1 = w.sect ?? def?.sect;
    const s2 = w.secondarySect ?? def?.secondarySect;
    if (s1 && s1 !== 'misc' && s2 && s2 !== 'misc' && s1 !== s2) {
      explicitFusionElements.add(s1);
      explicitFusionElements.add(s2);
    }
  }
  const equippedElementSects = ELEMENTS.filter((el) => sectCounts[el] > 0);
  // 严格限定的融合元素集合：仅当显式并蒂/融合绑定覆盖 2–3 色，或已装元素门派恰好锁定 2 色时启用稀释预警；
  // 纯双引 / 2杂等泛融合构筑（可任意双色融合）或 4 色全包双并蒂绝不误报「非融合色」
  const strictFusionElements: readonly ElementType[] | null =
    explicitFusionElements.size >= 2 && explicitFusionElements.size < 4
      ? ELEMENTS.filter((el) => explicitFusionElements.has(el))
      : explicitFusionElements.size === 0 && equippedElementSects.length === 2
        ? equippedElementSects
        : null;
  const fusionTargetElements: readonly ElementType[] | null = isFusion
    ? explicitFusionElements.size >= 2
      ? ELEMENTS.filter((el) => explicitFusionElements.has(el))
      : resolveFusionBuildElements(player.wicks, wickCatalog, elementCounts)
    : null;
  const flushEl = isFlush
    ? resolveFlushBuildElement(player.wicks, wickCatalog, elementCounts)
    : null;
  const dominantBuildElement: ElementType | null = (() => {
    if (player.wicks.length === 0) return null;
    let best: ElementType | null = null;
    let bestCnt = 0;
    const seen = new Set<ElementType>();
    for (let i = 0; i < player.wicks.length; i++) {
      const w = player.wicks[i]!;
      const def = wickCatalog[w.id];
      const candidates: (SectType | undefined)[] = [
        w.sect ?? def?.sect,
        w.secondarySect ?? def?.secondarySect,
      ];
      for (let c = 0; c < candidates.length; c++) {
        const sect = candidates[c];
        if (!sect || sect === 'misc' || seen.has(sect)) continue;
        seen.add(sect);
        if (sectCounts[sect] > bestCnt) {
          bestCnt = sectCounts[sect];
          best = sect;
        }
      }
    }
    return bestCnt > 0 ? best : null;
  })();

  const choices: CardPackChoiceViewModel[] = pending.choices.map((card, choiceIndex) => {
    const sameCopyCount = signatureCounts.get(`${card.element}:${card.rank}`) ?? 0;
    const sameRankCount = rankCounts.get(card.rank) ?? 0;
    const copyAtCap = sameCopyCount >= maxSameCopies;
    const canPick = !deckAtCap && !copyAtCap;
    const disabledReason = deckAtCap
      ? `牌组已满 (${deckLength}/${maxDeckSize})`
      : copyAtCap
        ? `同牌已满 (${sameCopyCount}/${maxSameCopies})`
        : null;

    const elName = ELEMENT_META[card.element].name;
    const elCount = elementCounts[card.element];
    const deckCountText =
      isStraight || isRankFocus
        ? `库内 ${sameCopyCount}/${maxSameCopies} · ${card.rank}点共 ${sameRankCount} 张`
        : `库内 ${sameCopyCount}/${maxSameCopies} · ${elName} ${elCount} 张`;

    if (!canPick) {
      return {
        choiceIndex,
        card,
        sameCopyCount,
        maxSameCopies,
        sameRankCount,
        canPick,
        disabledReason,
        isBuildFit: false,
        fitBadge: null,
        fitTone: 'neutral',
        cautionBadge: null,
        fitReason: disabledReason ?? '暂不可选',
        deckCountText,
      };
    }

    let isBuildFit = false;
    let fitBadge: string | null = null;
    let fitTone: CardPackFitTone = 'neutral';
    let cautionBadge: string | null = null;
    let fitReason = '';

    // 0. 强机制互斥先判（泼墨全收装在身上时，主动出牌墨封伴弃失效，显式给出警示而非空白）
    if (hasAllInInk && card.seal === 'ink_seal') {
      fitTone = 'caution';
      cautionBadge = '⚠ 互斥·墨封失效';
      fitReason = '已装「泼墨全收」，主动出牌不触发伴弃墨爆';
    } else if (isFusion && fusionTargetElements && fusionTargetElements.length > 0) {
      if (fusionTargetElements.includes(card.element)) {
        let minElCount = Number.POSITIVE_INFINITY;
        let maxElCount = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < fusionTargetElements.length; i++) {
          const cnt = elementCounts[fusionTargetElements[i]!];
          if (cnt < minElCount) minElCount = cnt;
          if (cnt > maxElCount) maxElCount = cnt;
        }
        const isScarce = minElCount < maxElCount && elCount === minElCount;
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = isScarce ? `✦ 补缺 · ${elName}牌` : `✦ 契合 · ${elName}牌`;
        const fusionLabel = fusionTargetElements.map((e) => ELEMENT_META[e].name).join('+');
        fitReason = isScarce
          ? `补齐融合偏少色（${elName} ${elCount}→${elCount + 1} 张）`
          : `契合${fusionLabel}融合（${elName} ${elCount}→${elCount + 1} 张）`;
      }
    } else if (isFlush && flushEl) {
      if (card.element === flushEl) {
        isBuildFit = true;
        fitTone = 'fit';
        const hasUsefulSeal = card.seal !== 'none' && !(hasAllInInk && card.seal === 'ink_seal');
        fitBadge = hasUsefulSeal ? `✦ 契合 · ${elName}+蜡封` : `✦ 契合 · ${elName}牌`;
        fitReason = hasUsefulSeal
          ? `补强${elName}同素浓度（${elCount}→${elCount + 1} 张）并带${WAX_SEALS[card.seal as ActiveWaxSeal].name}`
          : `补强${elName}同素浓度（${elCount}→${elCount + 1} 张）`;
      }
    } else if (isStraight) {
      const isScarceRank =
        card.rank <= maxDeckRank && (sameRankCount <= 2 || maxRankCount - sameRankCount >= 2);
      if (isScarceRank && card.rank >= 2 && card.rank <= maxDeckRank - 1) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = `✦ 补缺 · ${card.rank}点连号`;
        fitReason = `填补顺子薄弱 ${card.rank} 点（${sameRankCount}→${sameRankCount + 1} 张）`;
      } else if (dominantBuildElement && card.element === dominantBuildElement) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = `✦ 契合 · ${elName}牌`;
        fitReason = `同属主力${elName}门派，更易凑顺子与共鸣`;
      }
    } else if (isRankFocus) {
      if (prefersSmallRanks && card.rank <= 3) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 1–3点暗针';
        fitReason = '触发「暗针」1–3 点成牌 +3 倍';
      } else if (maxRankCount >= 5 && sameRankCount >= maxRankCount - 1 && sameRankCount >= 5) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = `✦ 契合 · 聚${card.rank}点`;
        fitReason = `继续堆厚主点 ${card.rank} 点（${sameRankCount}→${sameRankCount + 1} 张）`;
      } else if (dominantBuildElement && card.element === dominantBuildElement) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = `✦ 契合 · ${elName}牌`;
        fitReason = `同属主力${elName}门派，兼顾门派共鸣`;
      }
    } else if (isCompanion) {
      const highRankThreshold = Math.max(7, maxDeckRank - 2);
      if (hasAllInInk) {
        if (card.seal === 'cinnabar' || card.seal === 'glaze' || card.seal === 'gold_wax') {
          isBuildFit = true;
          fitTone = 'fit';
          fitBadge = `✦ 契合 · ${WAX_SEALS[card.seal].name}`;
          fitReason = `全牌计分必吃「${WAX_SEALS[card.seal].name}」稳定触发`;
        } else if (card.seal !== 'ink_seal' && card.rank >= highRankThreshold) {
          isBuildFit = true;
          fitTone = 'fit';
          fitBadge = '✦ 契合 · 高点全收';
          fitReason = `${card.rank} 点高筹码，全牌计分吃满点数`;
        }
      } else if (card.seal === 'ink_seal') {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 墨封伴弃';
        fitReason = '伴随弃置触发墨爆 +35 筹与补摸 1 牌';
      } else if (card.element === 'ember') {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 烬牌';
        fitReason = `契合烬门体系（烬 ${elCount}→${elCount + 1} 张）`;
      }
    }

    // 专属蜡封与特化灯芯兜底直连（严守泼墨全收不推墨封）
    if (!isBuildFit && cautionBadge === null) {
      if (hasScorch && card.seal === 'cinnabar') {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 烙印朱砂';
        fitReason = '触发「烙印」朱砂成牌额外重触发 1 次';
      } else if (hasCeladon && card.seal === 'glaze') {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 青瓷琉璃';
        fitReason = '触发「青瓷脆」琉璃成牌 ×1.15 与碎牌返墨';
      } else if (hasAshKiln && !hasAllInInk && card.seal === 'ink_seal') {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 燃灰墨封';
        fitReason = '配合「燃灰窑」伴弃触发墨爆补牌';
      } else if (hasCrimsonLotus && card.element === 'ember' && !(hasAllInInk && card.seal === 'ink_seal')) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 红莲叠层';
        fitReason = '含烬施放可叠「红莲灯芯」永久倍率';
      } else if (hasReversePaper && card.rank % 2 === 1 && !(hasAllInInk && card.seal === 'ink_seal')) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 逆纸单点';
        fitReason = '触发「逆纸」单数成牌 +1 倍';
      } else if (prefersSmallRanks && card.rank <= 3 && !(hasAllInInk && card.seal === 'ink_seal')) {
        isBuildFit = true;
        fitTone = 'fit';
        fitBadge = '✦ 契合 · 1–3点暗针';
        fitReason = '触发「暗针」1–3 点成牌 +3 倍';
      }
    }

    // 无灯芯早期回退：按行者本命元素或自带高价值蜡封给出温和指引（仅设 fitTone/fitBadge/fitReason，保留 isBuildFit=false 表示尚未定型灯芯构筑）
    if (!isBuildFit && cautionBadge === null && profile === null) {
      const walkerHint = WALKER_BUILD_ELEMENT_HINT[player.walkerId];
      if (walkerHint && card.element === walkerHint.element) {
        fitTone = 'fit';
        fitBadge = `✦ 行者 · ${elName}牌`;
        fitReason = walkerHint.reason;
      } else if (card.seal !== 'none') {
        fitTone = 'fit';
        fitBadge = `✦ 带蜡封 · ${WAX_SEALS[card.seal].name}`;
        fitReason = `自带「${WAX_SEALS[card.seal].name}」即插即用，不挑门派`;
      }
    }

    // 未命中的异色/偏牌：仅当构筑存在严格主力色且该牌不属于任何已装元素门派时，提示「非主力色/非融合色」
    if (!isBuildFit && fitTone !== 'fit' && cautionBadge === null) {
      if (isFlush && flushEl && card.element !== flushEl && sectCounts[card.element] === 0) {
        fitTone = 'caution';
        cautionBadge = '⚠ 非主力色';
        fitReason = `非${ELEMENT_META[flushEl].name}主力色，入库会稀释摸牌，可跳过`;
      } else if (
        isFusion &&
        strictFusionElements !== null &&
        !strictFusionElements.includes(card.element)
      ) {
        fitTone = 'caution';
        cautionBadge = '⚠ 非融合色';
        const fusionList = strictFusionElements.map((e) => ELEMENT_META[e].name).join('/');
        fitReason = `非${fusionList}融合色，怕稀释可跳过`;
      } else if (card.seal !== 'none') {
        fitTone = 'neutral';
        fitReason = `非主力路线，但自带「${WAX_SEALS[card.seal].name}」可酌情拿`;
      } else if (profile !== null) {
        fitTone = 'neutral';
        fitReason = '非当前核心路线，不想拉厚牌组可点跳过';
      } else {
        fitTone = 'neutral';
        fitReason = '暂无门派构筑，可按手感入库或跳过保精简';
      }
    }

    return {
      choiceIndex,
      card,
      sameCopyCount,
      maxSameCopies,
      sameRankCount,
      canPick,
      disabledReason,
      isBuildFit,
      fitBadge,
      fitTone,
      cautionBadge,
      fitReason,
      deckCountText,
    };
  });

  const deckSummaryText = `当前牌组 ${deckLength}/${maxDeckSize} 张 · ${formatElementCountSummary(elementCounts)}`;
  return {
    buildBadge: profile?.summaryBadge ?? null,
    deckSummaryText,
    choices,
  };
}

export interface ShopEconomyDeltaInput {
  /** 墨滴变化量：支出为负（如 -14），卖出为正（如 +10） */
  readonly inkDelta: number;
  /** 若本次操作为购入灯芯，用于同步预演「夜市商灯」等夜末墨滴钩子 */
  readonly addWick?: WickState;
  /** 若本次操作为出售指定槽位灯芯，用于同步预演失去夜末墨滴钩子 */
  readonly removeWickSlotIndex?: number;
}

export type ShopEconomyInterestTone = 'drop' | 'boss_eve' | 'gain' | 'keep' | 'final_shop';

export interface ShopEconomyDeltaPreview {
  readonly beforeInk: number;
  readonly afterInk: number;
  readonly inkDelta: number;
  readonly beforeInterest: number;
  readonly afterInterest: number;
  readonly interestDelta: number;
  readonly interestCap: number;
  readonly beforeWickBonus: number;
  readonly afterWickBonus: number;
  readonly wickBonusDelta: number;
  readonly inkToNextTierBefore: number | null;
  readonly inkToNextTierAfter: number | null;
  readonly crossedFloorInk: number | null;
  readonly isFinalShop: boolean;
  /** 第 6 / 13 夜首领前夜（第 7 / 14 夜为首领战）：降息预演柔化为备战提示，不与下夜首领预告冲突 */
  readonly isBossEve: boolean;
  readonly tone: ShopEconomyInterestTone;
  readonly inkPreviewText: string;
  readonly interestPreviewText: string;
}

function findMinInkForInterestTier(
  targetTier: number,
  night: number,
  walkerId: ShopPlayerSnapshot['walkerId'],
  maxInterestOverride?: number,
): number {
  if (targetTier <= 0) return 0;
  const start = Math.max(1, targetTier * 25);
  const limit = start + 25;
  for (let ink = start; ink <= limit; ink++) {
    const settled = settleNightEndEconomy(
      ink,
      night,
      walkerId,
      undefined,
      WICKS_BY_ID,
      maxInterestOverride,
    );
    if (settled.interestEarned >= targetTier) {
      return ink;
    }
  }
  return start;
}

/**
 * 预演夜市任意收支（购买货架 / 刷新 / 改牌服务 / 出售灯芯与兵刃）后的墨滴与下夜战后利息变化：
 * - 直接复用权威 `settleNightEndEconomy`，100% 精准覆盖无面伶 3% 战后损耗、高灯阶利息上限与夜市商灯 +8 墨；
 * - 第 19 夜终夜决战前最后一市自动标记 `isFinalShop: true`（无需留息、绝不误报跌档警告）。
 */
export function previewShopEconomyDelta(
  state: Pick<ShopState, 'night' | 'maxInterestOverride'>,
  player: Pick<ShopPlayerSnapshot, 'inkDrops' | 'walkerId' | 'wicks'>,
  delta: ShopEconomyDeltaInput,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ShopEconomyDeltaPreview {
  const beforeInk = Number.isFinite(player.inkDrops) ? Math.max(0, Math.floor(player.inkDrops)) : 0;
  const safeDelta = Number.isFinite(delta.inkDelta) ? Math.trunc(delta.inkDelta) : 0;
  const afterInk = Math.max(0, beforeInk + safeDelta);
  const isFinalShop = state.night >= MAX_NIGHTS - 1;
  const isBossEve = !isFinalShop && getBossNightLabel(state.night + 1) !== null;

  let afterWicks: readonly WickState[] = player.wicks;
  if (
    delta.removeWickSlotIndex !== undefined &&
    Number.isInteger(delta.removeWickSlotIndex) &&
    delta.removeWickSlotIndex >= 0 &&
    delta.removeWickSlotIndex < player.wicks.length
  ) {
    afterWicks = player.wicks.filter((_, idx) => idx !== delta.removeWickSlotIndex);
  } else if (delta.addWick) {
    afterWicks = [...player.wicks, delta.addWick];
  }

  const beforeEcon = settleNightEndEconomy(
    beforeInk,
    state.night,
    player.walkerId,
    player.wicks,
    wickCatalog,
    state.maxInterestOverride,
  );
  const afterEcon = settleNightEndEconomy(
    afterInk,
    state.night,
    player.walkerId,
    afterWicks,
    wickCatalog,
    state.maxInterestOverride,
  );
  const interestCap = computeNightInterest(10_000, player.walkerId, state.maxInterestOverride);

  const inkToNextTierBefore =
    isFinalShop || beforeEcon.interestEarned >= interestCap
      ? null
      : Math.max(
          1,
          findMinInkForInterestTier(
            beforeEcon.interestEarned + 1,
            state.night,
            player.walkerId,
            state.maxInterestOverride,
          ) - beforeInk,
        );
  const inkToNextTierAfter =
    isFinalShop || afterEcon.interestEarned >= interestCap
      ? null
      : Math.max(
          1,
          findMinInkForInterestTier(
            afterEcon.interestEarned + 1,
            state.night,
            player.walkerId,
            state.maxInterestOverride,
          ) - afterInk,
        );

  const inkPreviewText = afterInk === beforeInk ? `${beforeInk} 墨滴` : `${beforeInk} → ${afterInk} 墨`;

  if (isFinalShop) {
    return {
      beforeInk,
      afterInk,
      inkDelta: afterInk - beforeInk,
      beforeInterest: beforeEcon.interestEarned,
      afterInterest: afterEcon.interestEarned,
      interestDelta: 0,
      interestCap,
      beforeWickBonus: beforeEcon.wickBonusInk,
      afterWickBonus: afterEcon.wickBonusInk,
      wickBonusDelta: 0,
      inkToNextTierBefore: null,
      inkToNextTierAfter: null,
      crossedFloorInk: null,
      isFinalShop: true,
      isBossEve: false,
      tone: 'final_shop',
      inkPreviewText,
      interestPreviewText: '终夜最后一市（免留息）',
    };
  }

  const interestDelta = afterEcon.interestEarned - beforeEcon.interestEarned;
  const wickBonusDelta = afterEcon.wickBonusInk - beforeEcon.wickBonusInk;
  const netPassiveDelta = interestDelta + wickBonusDelta;
  const crossedFloorInk =
    interestDelta < 0
      ? findMinInkForInterestTier(
          beforeEcon.interestEarned,
          state.night,
          player.walkerId,
          state.maxInterestOverride,
        )
      : null;

  // 第 6 / 13 夜首领前夜：消费降息（非出售商灯）柔化为备战提醒，避免与顶栏「下夜预告：首领」信号打架
  const isSoftenedBossEveDrop =
    isBossEve && netPassiveDelta < 0 && interestDelta < 0 && wickBonusDelta >= 0;
  const tone: ShopEconomyInterestTone = isSoftenedBossEveDrop
    ? 'boss_eve'
    : netPassiveDelta < 0
      ? 'drop'
      : netPassiveDelta > 0
        ? 'gain'
        : 'keep';

  const beforeInt = beforeEcon.interestEarned;
  const afterInt = afterEcon.interestEarned;
  const afterWickBonus = afterEcon.wickBonusInk;
  let interestPreviewText: string;
  if (interestDelta < 0 && wickBonusDelta > 0) {
    const prefix = netPassiveDelta > 0 ? '✦ ' : netPassiveDelta < 0 && !isSoftenedBossEveDrop ? '⚠ ' : '';
    interestPreviewText = `${prefix}息 +${beforeInt}→+${afterInt}·商灯+${afterWickBonus}`;
  } else if (interestDelta > 0 && wickBonusDelta < 0) {
    const prefix = netPassiveDelta < 0 ? '⚠ ' : netPassiveDelta > 0 ? '✦ ' : '';
    interestPreviewText = `${prefix}息 +${beforeInt}→+${afterInt}·失商灯-${Math.abs(wickBonusDelta)}`;
  } else if (interestDelta < 0) {
    if (isSoftenedBossEveDrop) {
      interestPreviewText = `息 +${beforeInt}→+${afterInt}（宜备战）`;
    } else {
      const floorTag = crossedFloorInk !== null ? `（破${crossedFloorInk}线）` : '';
      const wickTag = wickBonusDelta < 0 ? `·失商灯-${Math.abs(wickBonusDelta)}` : '';
      interestPreviewText = `⚠ 息 +${beforeInt}→+${afterInt}${floorTag}${wickTag}`;
    }
  } else if (interestDelta > 0) {
    const wickTag = wickBonusDelta > 0 ? `·商灯+${afterWickBonus}` : '';
    interestPreviewText = `✦ 息 +${beforeInt}→+${afterInt}（升档）${wickTag}`;
  } else if (wickBonusDelta > 0) {
    interestPreviewText =
      interestCap === 0
        ? `✦ 商灯+${afterWickBonus}（无息）`
        : `✦ 息 +${afterInt}·商灯+${afterWickBonus}`;
  } else if (wickBonusDelta < 0) {
    interestPreviewText =
      interestCap === 0
        ? `⚠ 失商灯-${Math.abs(wickBonusDelta)}（无息）`
        : `⚠ 息 +${afterInt}·失商灯-${Math.abs(wickBonusDelta)}`;
  } else if (interestCap === 0) {
    interestPreviewText = '本局无利息';
  } else if (safeDelta > 0 && inkToNextTierAfter !== null) {
    interestPreviewText = `息 +${afterInt}（差${inkToNextTierAfter}墨升档）`;
  } else {
    interestPreviewText = `息 +${afterInt}（保档）`;
  }

  return {
    beforeInk,
    afterInk,
    inkDelta: afterInk - beforeInk,
    beforeInterest: beforeEcon.interestEarned,
    afterInterest: afterEcon.interestEarned,
    interestDelta,
    interestCap,
    beforeWickBonus: beforeEcon.wickBonusInk,
    afterWickBonus: afterEcon.wickBonusInk,
    wickBonusDelta,
    inkToNextTierBefore,
    inkToNextTierAfter,
    crossedFloorInk,
    isFinalShop: false,
    isBossEve,
    tone,
    inkPreviewText,
    interestPreviewText,
  };
}

export interface WeaponSellImpactPreview {
  readonly slotIndex: number;
  readonly weaponId: WeaponId;
  readonly weaponName: string;
  readonly tier: WeaponTier;
  readonly refund: number;
  readonly canSell: boolean;
  /** 若货架正售同名兵刃且卖出当前兵刃会错过合成（含级联合阶），记录最高可合阶位 */
  readonly lostShelfMergeTier: WeaponTier | null;
  /** T3/T4 高阶兵刃出售提醒 */
  readonly isHighTier: boolean;
  readonly hasWarning: boolean;
  readonly summaryText: string;
  readonly detailNote: string;
}

/**
 * 预览出售已装备兵刃后的真实影响（直接调用 `tryAddOrMergeWeapon` 零重复实现）：
 * - 精准识别货架上未售同名兵刃的普通/级联合阶机会流失；
 * - 识别 T3/T4 高阶兵刃出售风险；
 * - 其余普通槽位明确标出「安全腾槽」。
 */
export function previewWeaponSellImpact(
  state: Pick<ShopState, 'slots'>,
  player: Pick<ShopPlayerSnapshot, 'weapons' | 'maxWeaponSlots'>,
  slotIndex: number,
): WeaponSellImpactPreview | null {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= player.weapons.length) {
    return null;
  }

  const wp = player.weapons[slotIndex]!;
  const spec = SHOP_WEAPON_SPECS_BY_ID[wp.id];
  const weaponName = spec?.name ?? wp.id;
  const refundInfo = computeWeaponSellRefund(wp);
  const canSell = player.weapons.length > 1;
  const afterWeapons = player.weapons.filter((_, idx) => idx !== slotIndex);

  let lostShelfMergeTier: WeaponTier | null = null;
  for (let i = 0; i < state.slots.length; i++) {
    const slot = state.slots[i]!;
    if (slot.category !== 'weapon' || slot.sold || slot.weaponId !== wp.id) {
      continue;
    }
    const candidate = { id: slot.weaponId, tier: slot.tier, cooldownRemaining: 0 };
    const beforeMerge = tryAddOrMergeWeapon(player.weapons, candidate, player.maxWeaponSlots);
    if (!beforeMerge.ok || !beforeMerge.merged) continue;
    const afterMerge = tryAddOrMergeWeapon(afterWeapons, candidate, player.maxWeaponSlots);
    const losesMerge =
      !afterMerge.ok || !afterMerge.merged || afterMerge.resultingTier < beforeMerge.resultingTier;
    if (
      losesMerge &&
      (lostShelfMergeTier === null || beforeMerge.resultingTier > lostShelfMergeTier)
    ) {
      lostShelfMergeTier = beforeMerge.resultingTier;
    }
  }

  const isHighTier = wp.tier >= 3;
  const hasWarning = lostShelfMergeTier !== null || isHighTier;
  const statSummary = formatWeaponTierStatSummary(wp.id, wp.tier);
  const investedT1Count = Math.pow(2, wp.tier - 1);

  let summaryText: string;
  let detailNote: string;
  if (lostShelfMergeTier !== null) {
    summaryText = `⚠ 出售 T${wp.tier}「${weaponName}」返还 +${refundInfo.refund} 墨：货架正售同名兵刃，卖出将错过合成 T${lostShelfMergeTier}！`;
    detailNote = isHighTier
      ? `高阶 T${wp.tier} 兵刃（累计合成自 ${investedT1Count} 把 T1 · ${statSummary.damage} 伤 · ${statSummary.cooldownSec}s）`
      : `当前 ${statSummary.damage} 伤 · ${statSummary.cooldownSec}s ｜ ${statSummary.perk}`;
  } else if (isHighTier) {
    summaryText = `⚠ 出售高阶 T${wp.tier}「${weaponName}」返还 +${refundInfo.refund} 墨（累计合成自 ${investedT1Count} 把 T1）`;
    detailNote = `当前 ${statSummary.damage} 伤 · ${statSummary.cooldownSec}s ｜ ${statSummary.perk}`;
  } else {
    summaryText = `出售 T${wp.tier}「${weaponName}」返还 +${refundInfo.refund} 墨 · 安全腾槽`;
    detailNote = `当前 ${statSummary.damage} 伤 · ${statSummary.cooldownSec}s`;
  }

  return {
    slotIndex,
    weaponId: wp.id,
    weaponName,
    tier: wp.tier,
    refund: refundInfo.refund,
    canSell,
    lostShelfMergeTier,
    isHighTier,
    hasWarning,
    summaryText,
    detailNote,
  };
}

export type BossReadinessTier = 'abundant' | 'viable' | 'tight' | 'underpowered';

export interface BossEveReadinessViewModel {
  /** 下夜 Boss 夜数（7 / 14 / 20） */
  readonly bossNight: 7 | 14 | 20;
  readonly bossName: string;
  readonly lampTier: number;
  readonly bossHpMult: number;
  readonly bossDamageMult: number;
  readonly bossMaxHp: number;
  readonly bossSingleCastCap: number;
  readonly tier: BossReadinessTier;
  /** 印章级纯中文定性标签：胜算充裕 / 可堪一战 / 略显吃紧 / 火力不足 */
  readonly tierLabel: string;
  /** 1 句核心战力对比摘要（用于夜市单行估测条） */
  readonly summaryText: string;
  /** 1 句当前夜市可执行补强建议 */
  readonly adviceText: string;
  /** 悬停完整明细（含口径说明、首领血线、单发上限、成牌率、兵刃与承伤） */
  readonly tooltipText: string;
  /** 典型主力牌型中文名 */
  readonly typicalHandName: string;
  /** 抽样典型单发有效首领伤（已按 35% 首领单发硬上限封顶） */
  readonly typicalSpellDamage: number;
  /** 抽样预估成牌率（0–1，非散牌占比） */
  readonly madeHandRate: number;
  /** 估算窗口期法术总伤 */
  readonly estimatedSpellWindowDamage: number;
  /** 估算窗口期兵刃持续总伤 */
  readonly estimatedWeaponWindowDamage: number;
  /** 估算窗口期总输出 / 首领总血量比值 */
  readonly damageRatio: number;
  /** 预估斩杀所需有效出牌发数 */
  readonly estimatedCastsToKill: number;
  /** 按护甲减伤与闪避折算可扛首领重击次数 */
  readonly survivableHits: number;
  readonly survivalWeak: boolean;
  /** 短标签：攻守状态胶囊 */
  readonly offensePillText: string;
  readonly defensePillText: string;
  readonly bossHpText: string;
}

interface BossEveSpec {
  readonly night: 7 | 14 | 20;
  readonly name: string;
  readonly baseHp: number;
  readonly baseHitDamage: number;
  readonly baseWindowSec: number;
  readonly expectedMinWicks: number;
  readonly requiresMulMult: boolean;
}

const BOSS_EVE_SPECS: Readonly<Record<number, BossEveSpec>> = {
  7: {
    night: 7,
    name: '纸面判官',
    baseHp: PAPER_JUDGE_MAX_HP,
    // 对齐 src/sim/combat/bosses.ts:149 VERDICT_DAMAGE_P2 = 32（首领最高单击伤害）
    baseHitDamage: 32,
    baseWindowSec: 50,
    expectedMinWicks: 2,
    requiresMulMult: false,
  },
  14: {
    night: 14,
    name: '千灯阁',
    baseHp: THOUSAND_LANTERNS_MAX_HP,
    // 对齐 src/sim/combat/combatSim.ts:345 LANTERN_CINDER_DMG_P2 = 32（首领最高单击伤害）
    baseHitDamage: 32,
    baseWindowSec: 50,
    expectedMinWicks: 3,
    requiresMulMult: true,
  },
  20: {
    night: 20,
    name: '墨海之主',
    baseHp: INK_SEA_LORD_MAX_HP,
    // 对齐 src/sim/combat/combatSim.ts:363/416 INK_SEA_LORD_CONTACT_DAMAGE = INK_SURGE_DMG_P3 = 34
    baseHitDamage: INK_SEA_LORD_CONTACT_DAMAGE,
    baseWindowSec: 52,
    expectedMinWicks: 4,
    requiresMulMult: true,
  },
};

/** 对齐 CombatSim 真实法术折算系数、暴击/超暴击、摸牌上限、阵图引爆、5 雷自弹回、香炉烟阵跳数与 Boss 单发 35% 硬上限 */
const BOSS_ESTIMATE_SPELL_DAMAGE_SCALE = 0.55;
const BOSS_ESTIMATE_SINGLE_HIT_CAP_FRAC = 0.35;
const BOSS_ESTIMATE_BASE_DRAW_INTERVAL_SEC = 2.2;
const BOSS_ESTIMATE_MAX_DRAW_SPEED = MAX_EFFECTIVE_DRAW_SPEED;
const BOSS_ESTIMATE_SPELL_CRIT_MULT = 1.75;
const BOSS_ESTIMATE_OVERCRIT_RATIO = 1.5;
const BOSS_ESTIMATE_OVERCRIT_MAX_OVERFLOW = 1.0;
const BOSS_ESTIMATE_FORMATION_DETONATE_2NODE = 0.45;
const BOSS_ESTIMATE_FORMATION_DETONATE_3NODE = 0.72;
const BOSS_ESTIMATE_FORMATION_DETONATE_CAP = 2.0;
const BOSS_ESTIMATE_THUNDER_BASE_HOPS = 3;
const BOSS_ESTIMATE_THUNDER_BOUNCE_DECAY = 0.78;
const BOSS_ESTIMATE_EMBER_THUNDER_SOLO_SCALE = 0.9;
// 对齐 combatSim.ts: INCENSE_DURATION_SEC = 4.0, INCENSE_TICK_INTERVAL_SEC = 0.4（首帧即刻出伤共 11 跳）
const BOSS_ESTIMATE_INCENSE_TICKS_PER_CAST = 11;
const BOSS_ESTIMATE_SAMPLE_COUNT = 16;

function clampFinite(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function formatCompactCnNumber(value: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(value) ? value : 0));
  if (safe >= 10_000) {
    const wan = safe / 10_000;
    const formatted = wan >= 100 ? Math.round(wan).toString() : wan.toFixed(1).replace(/\.0$/, '');
    return `${formatted}万`;
  }
  return safe.toLocaleString('en-US');
}

function hashCardSampleKey(cardId: string, sampleIndex: number, night: number): number {
  let h = (2166136261 ^ Math.imul(night + 1, 0x9e3779b1) ^ Math.imul(sampleIndex + 1, 0x85ebca6b)) >>> 0;
  for (let i = 0; i < cardId.length; i++) {
    h ^= cardId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * 牌组长度无关的顺序统计量确定性抽样（Common Random Numbers）：
 * - 每张牌在样本 `sampleIndex` 下由自身 `card.id` 计算独立均匀 32 位哈希键，取最小 `handSize` 张；
 * - 增删单张牌（符牌包 / 焚化 / 拓印）仅影响命中该牌的少数样本，彻底消除 Fisher-Yates 模数重排抖动，
 *   且与点击执行后的实时重算 100% 比特级一致。
 */
function drawDeterministicSampleHand(
  deck: readonly Card[],
  handSize: number,
  sampleIndex: number,
  night: number,
): readonly Card[] {
  const n = deck.length;
  const take = Math.min(n, Math.max(1, handSize));
  const keyed = new Array<{ readonly key: number; readonly card: Card; readonly idx: number }>(n);
  for (let i = 0; i < n; i++) {
    const card = deck[i]!;
    keyed[i] = {
      key: hashCardSampleKey(card.id, sampleIndex, night),
      card,
      idx: i,
    };
  }
  keyed.sort((a, b) =>
    a.key !== b.key
      ? a.key - b.key
      : a.card.id < b.card.id
        ? -1
        : a.card.id > b.card.id
          ? 1
          : a.idx - b.idx,
  );
  const hand: Card[] = new Array<Card>(take);
  for (let i = 0; i < take; i++) {
    hand[i] = keyed[i]!.card;
  }
  return hand;
}

function collectPreferredWickElements(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): readonly ElementType[] {
  const counts = new Map<ElementType, number>();
  const addSect = (sect: SectType | undefined): void => {
    if (sect && isElementSect(sect)) {
      counts.set(sect, (counts.get(sect) ?? 0) + 1);
    }
  };
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    addSect(w.sect);
    addSect(w.secondarySect ?? def?.secondarySect);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || ELEMENTS.indexOf(a[0]) - ELEMENTS.indexOf(b[0]))
    .map(([el]) => el);
}

function collectCandidateIndexSets(
  hand: readonly Card[],
  evalOptions: HandEvalOptions,
  preferredElements: readonly ElementType[] = [],
): readonly (readonly number[])[] {
  const len = hand.length;
  if (len === 0) return [];

  const seenMasks = new Set<number>();
  const out: number[][] = [];
  const push = (indices: number[]): void => {
    if (indices.length === 0 || indices.length > 5) return;
    let mask = 0;
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i]!;
      if (idx < 0 || idx >= len) return;
      mask |= 1 << idx;
    }
    if (mask === 0 || seenMasks.has(mask)) return;
    seenMasks.add(mask);
    out.push(indices.slice().sort((a, b) => a - b));
  };

  const sortedByRank = hand
    .map((c, idx) => ({ c, idx }))
    .sort((a, b) => b.c.rank - a.c.rank || a.idx - b.idx);

  // 1. 最高单张与最高 5 张兜底（兼顾单牌清手/散牌灯芯）
  push([sortedByRank[0]!.idx]);
  push(sortedByRank.slice(0, Math.min(5, len)).map((x) => x.idx));

  // 2. 同素候选（各元素最高牌组，含同素门槛与全素 5 张）
  const byElement = new Map<ElementType, { c: Card; idx: number }[]>();
  for (let i = 0; i < sortedByRank.length; i++) {
    const entry = sortedByRank[i]!;
    const list = byElement.get(entry.c.element);
    if (list) list.push(entry);
    else byElement.set(entry.c.element, [entry]);
  }
  const flushMin = Math.max(3, Math.min(5, evalOptions.flushMinCards ?? 5));
  for (const list of byElement.values()) {
    if (list.length >= flushMin) {
      push(list.slice(0, Math.min(5, list.length)).map((x) => x.idx));
      if (list.length > flushMin && flushMin < 5) {
        push(list.slice(0, flushMin).map((x) => x.idx));
      }
    }
  }

  // 3. 双元素融合候选（2+2 或 3+2，兼顾并蒂灯芯与双元素构筑）
  const elementLists = [...byElement.values()].sort((a, b) => b.length - a.length);
  if (elementLists.length >= 2) {
    for (let a = 0; a < Math.min(3, elementLists.length); a++) {
      for (let b = a + 1; b < Math.min(4, elementLists.length); b++) {
        const la = elementLists[a]!;
        const lb = elementLists[b]!;
        if (la.length >= 2 && lb.length >= 2) {
          const takeA = Math.min(3, la.length);
          const takeB = Math.min(5 - takeA, lb.length);
          push([
            ...la.slice(0, takeA).map((x) => x.idx),
            ...lb.slice(0, takeB).map((x) => x.idx),
          ]);
        }
      }
    }
  }

  // 4. 同点数牌型候选（对子 / 两对 / 三条 / 葫芦 / 四条 / 五条）
  const byRank = new Map<number, { c: Card; idx: number }[]>();
  for (let i = 0; i < sortedByRank.length; i++) {
    const entry = sortedByRank[i]!;
    const list = byRank.get(entry.c.rank);
    if (list) list.push(entry);
    else byRank.set(entry.c.rank, [entry]);
  }
  const activePreferredEls = preferredElements.filter((el) => byElement.has(el));
  const rankGroups = [...byRank.values()].sort(
    (a, b) => b.length - a.length || b[0]!.c.rank - a[0]!.c.rank,
  );
  if (rankGroups.length > 0 && rankGroups[0]!.length >= 2) {
    const g0 = rankGroups[0]!;
    push(g0.slice(0, Math.min(5, g0.length)).map((x) => x.idx));
    if (rankGroups.length >= 2 && rankGroups[1]!.length >= 2) {
      const g1 = rankGroups[1]!;
      // 两对或葫芦
      const take0 = Math.min(3, g0.length);
      const take1 = Math.min(5 - take0, g1.length);
      push([...g0.slice(0, take0).map((x) => x.idx), ...g1.slice(0, take1).map((x) => x.idx)]);
    }
    // 兼顾已装灯芯优先元素：防止门派/元素绑定被同点数异色牌截断或被非优先高点对子遮蔽
    if (activePreferredEls.length > 0) {
      const prefSet = new Set<ElementType>(activePreferredEls);
      const sortForPref = (group: readonly { c: Card; idx: number }[]) =>
        group
          .slice()
          .sort(
            (a, b) =>
              Number(prefSet.has(b.c.element)) - Number(prefSet.has(a.c.element)) ||
              Number(b.c.seal !== 'none') - Number(a.c.seal !== 'none') ||
              a.idx - b.idx,
          );
      const g0Pref = sortForPref(g0);
      push(g0Pref.slice(0, Math.min(5, g0Pref.length)).map((x) => x.idx));
      if (rankGroups.length >= 2 && rankGroups[1]!.length >= 2) {
        const g1Pref = sortForPref(rankGroups[1]!);
        const take0 = Math.min(3, g0Pref.length);
        const take1 = Math.min(5 - take0, g1Pref.length);
        push([
          ...g0Pref.slice(0, take0).map((x) => x.idx),
          ...g1Pref.slice(0, take1).map((x) => x.idx),
        ]);
      }
      if (!g0.some((x) => prefSet.has(x.c.element))) {
        const prefGroup = rankGroups.find(
          (g) => g.length >= 2 && g.some((x) => prefSet.has(x.c.element)),
        );
        if (prefGroup) {
          const gp = sortForPref(prefGroup);
          push(gp.slice(0, Math.min(5, gp.length)).map((x) => x.idx));
          const take0 = Math.min(3, g0.length);
          const take1 = Math.min(5 - take0, gp.length);
          push([...g0.slice(0, take0).map((x) => x.idx), ...gp.slice(0, take1).map((x) => x.idx)]);
        }
      }
    }
  }

  // 5. 顺子与同元素顺子候选（按不重复点数连续窗口扫描，兼容 4 张顺子、缺 1 顺与构筑优先元素同点优选）
  const straightMin = Math.max(3, Math.min(5, evalOptions.straightMinCards ?? 5));
  const maxGapSpan = Math.max(0, Math.floor(evalOptions.straightMaxGap ?? 0));
  const scanStraightFromEntries = (entries: readonly { rank: number; idx: number }[]): void => {
    for (let start = 0; start < entries.length; start++) {
      const picked: number[] = [entries[start]!.idx];
      let prevRank = entries[start]!.rank;
      for (let j = start + 1; j < entries.length && picked.length < 5; j++) {
        const diff = prevRank - entries[j]!.rank;
        if (diff >= 1 && diff <= 1 + maxGapSpan) {
          picked.push(entries[j]!.idx);
          prevRank = entries[j]!.rank;
        } else {
          break;
        }
      }
      if (picked.length >= straightMin) {
        push(picked);
      }
    }
  };

  const sortedRanksDesc = [...byRank.keys()].sort((a, b) => b - a);
  const uniqueRankEntries: { rank: number; idx: number }[] = [];
  for (let i = 0; i < sortedRanksDesc.length; i++) {
    const rank = sortedRanksDesc[i]!;
    const list = byRank.get(rank)!;
    // 同点数存在多张时优先带蜡封牌，提升顺子候选得分上限
    const bestEntry = list.find((item) => item.c.seal !== 'none') ?? list[0]!;
    uniqueRankEntries.push({ rank, idx: bestEntry.idx });
  }
  scanStraightFromEntries(uniqueRankEntries);

  // 单优先元素顺子扫描：同点数优先保留构筑优先元素（次优先带蜡封），防异色牌遮蔽门派共鸣/元素灯芯
  for (let p = 0; p < activePreferredEls.length; p++) {
    const prefEl = activePreferredEls[p]!;
    const prefEntries: { rank: number; idx: number }[] = [];
    for (let i = 0; i < sortedRanksDesc.length; i++) {
      const rank = sortedRanksDesc[i]!;
      const list = byRank.get(rank)!;
      const bestEntry =
        list.find((item) => item.c.element === prefEl && item.c.seal !== 'none') ??
        list.find((item) => item.c.element === prefEl) ??
        list.find((item) => item.c.seal !== 'none') ??
        list[0]!;
      prefEntries.push({ rank, idx: bestEntry.idx });
    }
    scanStraightFromEntries(prefEntries);
  }

  // 双优先元素组合顺子扫描：兼顾并蒂/双元素融合顺子（正反双序平局破拆，覆盖 2+2 双色融合顺子）
  for (let a = 0; a < activePreferredEls.length; a++) {
    for (let b = a + 1; b < activePreferredEls.length; b++) {
      const pairs: readonly [ElementType, ElementType][] = [
        [activePreferredEls[a]!, activePreferredEls[b]!],
        [activePreferredEls[b]!, activePreferredEls[a]!],
      ];
      for (let dir = 0; dir < pairs.length; dir++) {
        const [elA, elB] = pairs[dir]!;
        let countA = 0;
        let countB = 0;
        const dualEntries: { rank: number; idx: number }[] = [];
        for (let i = 0; i < sortedRanksDesc.length; i++) {
          const rank = sortedRanksDesc[i]!;
          const list = byRank.get(rank)!;
          const pickEl = (el: ElementType) =>
            list.find((item) => item.c.element === el && item.c.seal !== 'none') ??
            list.find((item) => item.c.element === el);
          const candA = pickEl(elA);
          const candB = pickEl(elB);
          let chosen: { c: Card; idx: number };
          if (candA && candB) {
            if (countA < countB) {
              chosen = candA;
            } else if (countB < countA) {
              chosen = candB;
            } else if (candB.c.seal !== 'none' && candA.c.seal === 'none') {
              chosen = candB;
            } else {
              chosen = candA;
            }
          } else {
            chosen = candA ?? candB ?? list.find((item) => item.c.seal !== 'none') ?? list[0]!;
          }
          if (chosen.c.element === elA) countA += 1;
          else if (chosen.c.element === elB) countB += 1;
          dualEntries.push({ rank, idx: chosen.idx });
        }
        scanStraightFromEntries(dualEntries);
      }
    }
  }

  // 同元素顺子专用扫描：防止同点数异色牌遮蔽同素顺子
  for (const list of byElement.values()) {
    if (list.length < straightMin) continue;
    const seenRank = new Set<number>();
    const suitEntries: { rank: number; idx: number }[] = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (seenRank.has(item.c.rank)) continue;
      seenRank.add(item.c.rank);
      suitEntries.push({ rank: item.c.rank, idx: item.idx });
    }
    if (suitEntries.length >= straightMin) {
      suitEntries.sort((a, b) => b.rank - a.rank);
      scanStraightFromEntries(suitEntries);
    }
  }

  // 6. 3–5 张异点大散牌候选（燃灰窑伴弃 / 泼墨全收高点散牌，逐张经 evaluateHand 验证合法 high_card，自动避让同素/对子/顺子）
  if (len >= 3) {
    const leadPrefSet = new Set<ElementType>(activePreferredEls);
    // 6a. 伴弃散牌最优：最高点非墨封主牌（优先构筑元素与增益蜡封）+ 最多张低点/墨封异点伴弃牌
    let leadIdx = 0;
    let bestLeadScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < len; i++) {
      const c = hand[i]!;
      const score =
        c.rank * 10 +
        (leadPrefSet.has(c.element) ? 35 : 0) +
        (c.seal === 'cinnabar' || c.seal === 'glaze' || c.seal === 'gold_wax' ? 25 : 0) -
        (c.seal === 'ink_seal' ? 40 : 0);
      if (score > bestLeadScore) {
        bestLeadScore = score;
        leadIdx = i;
      }
    }
    const companionOthers: number[] = [];
    for (let i = 0; i < len; i++) {
      if (i !== leadIdx) companionOthers.push(i);
    }
    companionOthers.sort((a, b) => {
      const ca = hand[a]!;
      const cb = hand[b]!;
      const wa =
        (ca.seal === 'ink_seal' ? 100 : 0) -
        ca.rank * 3 -
        (leadPrefSet.has(ca.element) ? 4 : 0);
      const wb =
        (cb.seal === 'ink_seal' ? 100 : 0) -
        cb.rank * 3 -
        (leadPrefSet.has(cb.element) ? 4 : 0);
      return wb - wa || a - b;
    });
    const chosenCompanion: number[] = [leadIdx];
    const usedCompanionRanks = new Set<number>([hand[leadIdx]!.rank]);
    for (let i = 0; i < companionOthers.length && chosenCompanion.length < 5; i++) {
      const idx = companionOthers[i]!;
      const c = hand[idx]!;
      if (usedCompanionRanks.has(c.rank)) continue;
      const trial = [...chosenCompanion, idx].sort((a, b) => a - b);
      if (evaluateHand(trial.map((k) => hand[k]!), evalOptions).handType === 'high_card') {
        chosenCompanion.push(idx);
        usedCompanionRanks.add(c.rank);
      }
    }
    if (chosenCompanion.length >= 3) {
      push(chosenCompanion);
    }

    // 6b. 泼墨全收高点大散牌最优：由高到低贪心挑 3–5 张异点高点牌
    const highRankOrder = sortedByRank.slice().sort((a, b) => {
      const wa =
        a.c.rank * 10 +
        (a.c.seal === 'cinnabar' || a.c.seal === 'glaze' || a.c.seal === 'gold_wax' ? 15 : 0) +
        (leadPrefSet.has(a.c.element) ? 5 : 0);
      const wb =
        b.c.rank * 10 +
        (b.c.seal === 'cinnabar' || b.c.seal === 'glaze' || b.c.seal === 'gold_wax' ? 15 : 0) +
        (leadPrefSet.has(b.c.element) ? 5 : 0);
      return wb - wa || a.idx - b.idx;
    });
    const chosenHigh: number[] = [];
    const usedHighRanks = new Set<number>();
    for (let i = 0; i < highRankOrder.length && chosenHigh.length < 5; i++) {
      const entry = highRankOrder[i]!;
      if (usedHighRanks.has(entry.c.rank)) continue;
      const trial = [...chosenHigh, entry.idx].sort((a, b) => a - b);
      if (evaluateHand(trial.map((k) => hand[k]!), evalOptions).handType === 'high_card') {
        chosenHigh.push(entry.idx);
        usedHighRanks.add(entry.c.rank);
      }
    }
    if (chosenHigh.length >= 3) {
      push(chosenHigh);
    }
  }

  return out;
}

function hasMultiplicativeWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): boolean {
  for (let i = 0; i < wicks.length; i++) {
    const def = wickCatalog[wicks[i]!.id];
    if (!def) continue;
    if (def.category === 'mul_mult') return true;
    const rules = def.scoringRules ?? [];
    for (let j = 0; j < rules.length; j++) {
      const r = rules[j]!;
      const dyn = r.dynamic;
      const hasDynamicMul =
        dyn !== undefined &&
        'mulMultStep' in dyn &&
        typeof dyn.mulMultStep === 'number' &&
        dyn.mulMultStep > 0;
      if ((r.mulMult !== undefined && r.mulMult > 1) || hasDynamicMul) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 格式化夜市顶栏高灯阶胶囊文案（灯阶 1 返回 null 保持初阶清爽；灯阶 2–10 返回精准灯阶与首领修正提示）。
 */
export function formatShopLampTierPill(lampTier?: number): {
  readonly label: string;
  readonly title: string;
  readonly isHighLamp: boolean;
} | null {
  if (lampTier === undefined || !Number.isFinite(lampTier) || Math.floor(lampTier) < 2) {
    return null;
  }
  const tier = clampLampTier(lampTier);
  const mods = getCumulativeLampTierModifiers(tier);
  const parts: string[] = [];
  if (mods.bossHpMult > 1) {
    parts.push(`首领血量 ×${mods.bossHpMult.toFixed(2)}`);
  }
  if (mods.bossDamageMult > 1) {
    parts.push(`首领伤害 ×${mods.bossDamageMult.toFixed(2)}`);
  }
  if (mods.handLimitDelta < 0) {
    parts.push(`手牌上限 ${mods.handLimitDelta}`);
  }
  if (mods.shopPriceMult > 1) {
    parts.push(`夜市物价 +${Math.round((mods.shopPriceMult - 1) * 100)}%`);
  }
  if (mods.minDeckSize > DECK_SERVICE_PRICING.minDeckSize) {
    parts.push(`牌组下限 ${mods.minDeckSize} 张`);
  }
  if (mods.drawIntervalBonusSec > 0) {
    parts.push(`摸牌 +${mods.drawIntervalBonusSec}s`);
  }
  return {
    label: `灯阶 ${tier}`,
    title:
      parts.length > 0
        ? `当前处于灯阶 ${tier}：${parts.join(' · ')}`
        : `当前处于灯阶 ${tier}`,
    isHighLamp: tier >= 7,
  };
}

/**
 * Boss 前夜（第 6 / 13 / 19 夜夜市）轻量战力估测器（纯确定性、无副作用、零 RNG 影响）：
 * - 严格复用 `evaluateHand` / `scoreHand`、`CombatSim` 法术折算系数（`0.55`）与首领 `35%` 单发扣血硬上限；
 * - 结合本局真实 `lampTier` / `bossHpMult` / `bossDamageMult`（灯阶 7 ×1.40、灯阶 10 ×1.55）与牌组结构、灯芯顺位、兵刃阶位和有效生命给出攻守两维评估与 1 句补强建议；
 * - 仅在 Boss 前夜返回结果，常规夜返回 `null` 零打扰。
 */
interface SampledSpellCastMetrics {
  readonly typicalSpellDamage: number;
  readonly madeHandRate: number;
  readonly typicalHandName: string;
  readonly estimatedSpellWindowDamage: number;
  readonly estimatedCasts: number;
}

type SampledSpellPlayerInput = Pick<
  ShopPlayerSnapshot,
  'walkerId' | 'deck' | 'maxWickSlots' | 'manualLevels' | 'stats'
> & { readonly inkDrops?: number };

/**
 * 与 `estimateBossEveReadiness` 共用的确定性 16 组 CRN 牌组抽样施法评估器：
 * 保证 Boss 前夜战力估测、槽序「一键优化」量化增幅与全夜免费增伤提示 100% 同口径零漂移。
 */
function evaluateDeterministicSampledSpellMetrics(
  player: SampledSpellPlayerInput,
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  options: {
    readonly nightNumber: number;
    readonly isBossNight: boolean;
    readonly bossSingleCastCap: number;
    readonly allHandBaseMultBonus: number;
    readonly effectiveWindowSec: number;
  },
): SampledSpellCastMetrics {
  const damagePct = clampFinite(player.stats.damagePct, 1, 0.25, 5);
  const drawSpeed = clampFinite(player.stats.drawSpeed, 1, 0.3, BOSS_ESTIMATE_MAX_DRAW_SPEED);
  const baseCritChance = clampFinite(player.stats.critChance, 0.05, 0, 1);

  const evalOptions = collectHandEvalOptions(wicks, wickCatalog);
  const passiveMods = collectPassiveRuleModifiers(wicks, wickCatalog);
  const effectiveHandLimit = Math.max(
    4,
    Math.min(
      12,
      Math.floor(clampFinite(player.stats.handLimit, 8, 4, 12)) +
        Math.trunc(passiveMods.maxHandSizeDelta ?? 0),
    ),
  );
  const sampleHandSize = Math.min(player.deck.length, effectiveHandLimit);

  if (player.deck.length === 0 || sampleHandSize <= 0) {
    return {
      typicalSpellDamage: 0,
      madeHandRate: 0,
      typicalHandName: '无牌',
      estimatedSpellWindowDamage: 0,
      estimatedCasts: 0,
    };
  }

  const sampleDamages: number[] = [];
  let totalCardsPlayed = 0;
  let madeCount = 0;
  const handTypeCounts = new Map<HandType, number>();
  const safeInkDrops = Math.max(0, Math.floor(clampFinite(player.inkDrops, 0, 0, 99999)));
  const preferredElements = collectPreferredWickElements(wicks, wickCatalog);

  for (let s = 0; s < BOSS_ESTIMATE_SAMPLE_COUNT; s++) {
    const drawnHand = drawDeterministicSampleHand(
      player.deck,
      sampleHandSize,
      s,
      options.nightNumber,
    );
    const candidates = collectCandidateIndexSets(drawnHand, evalOptions, preferredElements);
    let bestDamage = 0;
    let bestCardsLen = 1;
    let bestHandType: HandType = 'high_card';

    const formationCtx =
      player.walkerId === 'formation_master'
        ? {
            activeFormationNodes: s % 2 === 0 ? 3 : 2,
            enemiesInsideFormation: 1,
          }
        : undefined;

    for (let c = 0; c < candidates.length; c++) {
      const idxSet = candidates[c]!;
      const playedIndexSet = new Set<number>(idxSet);
      const playedCards: Card[] = [];
      const heldCards: Card[] = [];
      for (let hi = 0; hi < drawnHand.length; hi++) {
        if (playedIndexSet.has(hi)) playedCards.push(drawnHand[hi]!);
        else heldCards.push(drawnHand[hi]!);
      }
      const evalRes = evaluateHand(playedCards, evalOptions);
      const scoreRng = new SeededRng(`boss-est:${options.nightNumber}:${s}:${c}`);
      const breakdown = scoreHand(evalRes, {
        wicks,
        wickCatalog,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
        handLevels: player.manualLevels,
        allHandBaseMultBonus: options.allHandBaseMultBonus,
        maxWickSlots: player.maxWickSlots,
        maxHandSize: effectiveHandLimit,
        heldCards,
        handSizeBeforeCast: drawnHand.length,
        totalDeckSize: player.deck.length,
        deckCards: player.deck,
        nightNumber: options.nightNumber,
        isBossNight: options.isBossNight,
        walkerId: player.walkerId,
        inkDrops: safeInkDrops,
        rng: scoreRng,
        ...(formationCtx ?? {}),
      });
      const metaMult = evalRes.fusionType
        ? FUSION_META[evalRes.fusionType].spellMultiplier
        : ELEMENT_META[evalRes.primaryElement].spellMultiplier;
      // 对齐 CombatSim 真实法术暴击倍率（1.75）、影系/暗雷自带暴击与 5 影超暴击溢出封顶（<= 1.0 × 1.5）
      const shadowInnateCrit =
        evalRes.fusionType === 'thunder_shadow'
          ? 0.3
          : evalRes.fusionType === 'ember_shadow' ||
              evalRes.fusionType === 'frost_shadow' ||
              (evalRes.fusionType === null && evalRes.primaryElement === 'shadow')
            ? 0.25
            : 0;
      const rawCritChance =
        baseCritChance + shadowInnateCrit + (breakdown.spellModifiers.critChanceBonus ?? 0);
      const effectiveCritChance = clampFinite(rawCritChance, baseCritChance, 0, 1);
      const overcritOverflow =
        breakdown.spellModifiers.shadowOvercritKeystone && rawCritChance > 1
          ? Math.min(BOSS_ESTIMATE_OVERCRIT_MAX_OVERFLOW, Math.max(0, rawCritChance - 1))
          : 0;
      const spellCritMult =
        BOSS_ESTIMATE_SPELL_CRIT_MULT + overcritOverflow * BOSS_ESTIMATE_OVERCRIT_RATIO;
      const castCritMult = 1 + effectiveCritChance * (spellCritMult - 1);
      const triggers = 1 + Math.max(0, breakdown.retriggerCount);
      const spellBaseDmg =
        breakdown.finalScore * BOSS_ESTIMATE_SPELL_DAMAGE_SCALE * metaMult * damagePct;
      // 对齐 CombatSim：雷火劫主链单体 0.9×（溅射跳过主目标），5 雷基石单体首领折返自弹回（0.78^h × 递加筹码）
      const isThunderChainSpell =
        evalRes.fusionType === 'ember_thunder' ||
        evalRes.fusionType === 'frost_thunder' ||
        evalRes.fusionType === 'thunder_shadow' ||
        (evalRes.fusionType === null && evalRes.primaryElement === 'thunder');
      let singleTargetSpellScale =
        evalRes.fusionType === 'ember_thunder' ? BOSS_ESTIMATE_EMBER_THUNDER_SOLO_SCALE : 1;
      if (isThunderChainSpell && breakdown.spellModifiers.thunderBounceKeystone) {
        const walkerThunderBonus = WALKERS_BY_ID[player.walkerId]?.thunderChainBonus ?? 0;
        const maxHops = Math.max(
          1,
          Math.floor(
            BOSS_ESTIMATE_THUNDER_BASE_HOPS +
              (breakdown.spellModifiers.chainBonus ?? 0) +
              walkerThunderBonus,
          ),
        );
        const chipsPerChain = Math.max(0, breakdown.spellModifiers.chipsPerChain ?? 0);
        const finalChipsDenom = Math.max(1, breakdown.finalChips);
        let bounceTotalMult = 0;
        let bounceDecay = 1;
        for (let hop = 0; hop < maxHops; hop++) {
          if (hop > 0) bounceDecay *= BOSS_ESTIMATE_THUNDER_BOUNCE_DECAY;
          const chainScale = chipsPerChain > 0 ? 1 + (hop * chipsPerChain) / finalChipsDenom : 1;
          bounceTotalMult += chainScale * bounceDecay;
        }
        singleTargetSpellScale *= bounceTotalMult;
      }
      const singleTriggerSpellDmg = spellBaseDmg * singleTargetSpellScale * castCritMult;
      // 对齐 formation.ts / CombatSim：阵图师单次施法仅引爆一次（2 桩 0.45 / 3 桩 0.72 + 加法增益，硬封顶 2.0，
      // 不随 retrigger/雷链折返复乘，且仅吃角色暴击+灯芯暴击与 5 影超暴击，不继承影系自带暴击）
      let formationDetonateDmg = 0;
      if (
        player.walkerId === 'formation_master' &&
        evalRes.handType !== 'high_card' &&
        formationCtx !== undefined
      ) {
        const baseDet =
          formationCtx.activeFormationNodes >= 3
            ? BOSS_ESTIMATE_FORMATION_DETONATE_3NODE
            : BOSS_ESTIMATE_FORMATION_DETONATE_2NODE;
        const bonusDet = Math.max(0, breakdown.spellModifiers.formationDetonateBonusMult ?? 0);
        const formationDetonateMult = Math.min(
          BOSS_ESTIMATE_FORMATION_DETONATE_CAP,
          baseDet + bonusDet,
        );
        const rawDetCritChance =
          baseCritChance + (breakdown.spellModifiers.critChanceBonus ?? 0);
        const effectiveDetCritChance = clampFinite(rawDetCritChance, baseCritChance, 0, 1);
        const detOvercritOverflow =
          breakdown.spellModifiers.shadowOvercritKeystone && rawDetCritChance > 1
            ? Math.min(BOSS_ESTIMATE_OVERCRIT_MAX_OVERFLOW, Math.max(0, rawDetCritChance - 1))
            : 0;
        const detCritMult =
          1 +
          effectiveDetCritChance *
            (BOSS_ESTIMATE_SPELL_CRIT_MULT +
              detOvercritOverflow * BOSS_ESTIMATE_OVERCRIT_RATIO -
              1);
        formationDetonateDmg = spellBaseDmg * formationDetonateMult * detCritMult;
      }
      const totalCastDmg = singleTriggerSpellDmg * triggers + formationDetonateDmg;
      const effectiveDmg = Math.min(options.bossSingleCastCap, Math.max(0, totalCastDmg));
      if (effectiveDmg > bestDamage) {
        bestDamage = effectiveDmg;
        bestCardsLen = playedCards.length;
        bestHandType = evalRes.handType;
      }
    }

    sampleDamages.push(bestDamage);
    totalCardsPlayed += bestCardsLen;
    if (bestHandType !== 'high_card') {
      madeCount += 1;
    }
    handTypeCounts.set(bestHandType, (handTypeCounts.get(bestHandType) ?? 0) + 1);
  }

  const sortedDmg = sampleDamages.slice().sort((a, b) => a - b);
  const meanDmg = sampleDamages.reduce((acc, v) => acc + v, 0) / sampleDamages.length;
  const medianDmg =
    (sortedDmg[Math.floor((sortedDmg.length - 1) / 2)]! +
      sortedDmg[Math.ceil((sortedDmg.length - 1) / 2)]!) /
    2;
  const typicalSpellDamage = Math.round(meanDmg * 0.55 + medianDmg * 0.45);
  const madeHandRate = madeCount / BOSS_ESTIMATE_SAMPLE_COUNT;

  let topHandType: HandType = 'high_card';
  let topCount = -1;
  for (const [ht, count] of handTypeCounts.entries()) {
    if (count > topCount) {
      topCount = count;
      topHandType = ht;
    }
  }
  const typicalHandName = HAND_BASE_STATS[topHandType]?.name ?? '散牌';

  const avgCardsPlayed = Math.max(1.5, totalCardsPlayed / BOSS_ESTIMATE_SAMPLE_COUNT);
  const wickDrawIntervalMult = clampFinite(passiveMods.drawIntervalMult, 1, 0.4, 2.5);
  // 严格对齐 cardEngine.ts:917-920 复合摸速硬上限 MAX_EFFECTIVE_DRAW_SPEED = 2.0
  const effectiveDrawSpeed = Math.min(
    BOSS_ESTIMATE_MAX_DRAW_SPEED,
    drawSpeed / wickDrawIntervalMult,
  );
  const drawIntervalSec = Math.max(
    0.25,
    BOSS_ESTIMATE_BASE_DRAW_INTERVAL_SEC / effectiveDrawSpeed,
  );
  const drawSupplyCasts =
    (sampleHandSize + options.effectiveWindowSec / drawIntervalSec) / avgCardsPlayed;
  const tempoCapCasts = options.effectiveWindowSec / 2.6;
  const estimatedCasts = clampFinite(Math.min(drawSupplyCasts, tempoCapCasts), 6, 3, 22);
  const estimatedSpellWindowDamage = Math.round(meanDmg * estimatedCasts);

  return {
    typicalSpellDamage,
    madeHandRate,
    typicalHandName,
    estimatedSpellWindowDamage,
    estimatedCasts,
  };
}

function formatDamageTransitionPair(beforeDmg: number, afterDmg: number): string {
  const beforeCompact = formatCompactCnNumber(beforeDmg);
  const afterCompact = formatCompactCnNumber(afterDmg);
  if (beforeCompact === afterCompact) {
    const delta = afterDmg - beforeDmg;
    const sign = delta > 0 ? '+' : '-';
    return `${beforeDmg.toLocaleString('en-US')} → ${afterDmg.toLocaleString('en-US')} (${sign}${Math.abs(delta).toLocaleString('en-US')})`;
  }
  return `~${beforeCompact} → ~${afterCompact}`;
}

export function estimateBossEveReadiness(
  state: Pick<ShopState, 'night' | 'allHandBaseMultBonus' | 'lampTier' | 'bossHpMult'>,
  player: Pick<
    ShopPlayerSnapshot,
    'walkerId' | 'deck' | 'wicks' | 'maxWickSlots' | 'weapons' | 'manualLevels' | 'stats'
  > & { readonly inkDrops?: number },
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): BossEveReadinessViewModel | null {
  const nextNight = Math.floor(state.night) + 1;
  const spec = BOSS_EVE_SPECS[nextNight];
  if (!spec) {
    return null;
  }

  const lampTier = clampLampTier(state.lampTier ?? 1);
  const lampMods = getCumulativeLampTierModifiers(lampTier);
  const stateBossHpMult =
    state.bossHpMult !== undefined && Number.isFinite(state.bossHpMult) && state.bossHpMult > 0
      ? state.bossHpMult
      : 1;
  const bossHpMult = Number(Math.max(stateBossHpMult, lampMods.bossHpMult).toFixed(4));
  const bossDamageMult = lampMods.bossDamageMult;
  const bossMaxHp = Math.max(1, Math.round(spec.baseHp * bossHpMult));
  const bossSingleCastCap = Math.max(1, Math.floor(bossMaxHp * BOSS_ESTIMATE_SINGLE_HIT_CAP_FRAC));
  const bossHitDamage = Math.max(1, Math.round(spec.baseHitDamage * bossDamageMult));

  // 高灯阶首领攻势提速，玩家走位躲弹幕占比上升，折算略收紧的有效输出窗口
  const pressureWindowMult = lampTier >= 10 ? 0.9 : lampTier >= 7 ? 0.94 : 1;
  const effectiveWindowSec = spec.baseWindowSec * pressureWindowMult;

  const damagePct = clampFinite(player.stats.damagePct, 1, 0.25, 5);
  const attackSpeed = clampFinite(player.stats.attackSpeed, 1, 0.3, 4);
  const baseCritChance = clampFinite(player.stats.critChance, 0.05, 0, 1);
  const maxHp = Math.max(1, Math.round(clampFinite(player.stats.maxHp, 100, 1, 9999)));
  const armor = clampFinite(player.stats.armor, 0, -10, PLAYER_STAT_BOUNDS.maxArmor);
  const dodgeChance = clampFinite(player.stats.dodge, 0, 0, PLAYER_STAT_BOUNDS.maxDodge);

  // 1. 有效承伤评估（对齐 src/sim/combat/stats.ts computeMitigatedDamage）
  const armorFactor =
    armor >= 0 ? 15 / (15 + armor) : 1 + Math.min(1, Math.abs(armor) / 15);
  const mitigatedHit = Math.max(1, Math.round(bossHitDamage * armorFactor));
  const dodgeSurvivalMult = Math.min(
    1.6,
    1 / Math.max(1 - PLAYER_STAT_BOUNDS.maxDodge, 1 - dodgeChance),
  );
  const survivableHits = Math.max(1, Math.floor((maxHp / mitigatedHit) * dodgeSurvivalMult));
  const survivalWeak = survivableHits <= (lampTier >= 7 ? 3 : 2);

  // 2. 兵刃持续输出估算（按兵刃射程与类型区分对首领实际命中率）
  let totalWeaponDps = 0;
  let maxWeaponTier: WeaponTier = 1;
  for (let i = 0; i < player.weapons.length; i++) {
    const wp = player.weapons[i]!;
    if (wp.tier > maxWeaponTier) maxWeaponTier = wp.tier;
    const wSpec = SHOP_WEAPON_SPECS_BY_ID[wp.id];
    if (!wSpec) continue;
    const tierScale = wSpec.tierDamageScale[wp.tier] ?? 1;
    const weaponDef = WEAPON_DEFS[wp.id];
    const perWeaponCritMult =
      1 + baseCritChance * ((weaponDef?.critMult ?? BOSS_ESTIMATE_SPELL_CRIT_MULT) - 1);
    const multishotScale =
      wp.id === 'incense_burner'
        ? BOSS_ESTIMATE_INCENSE_TICKS_PER_CAST
        : wp.id === 'talisman_dart' && wp.tier >= 4
          ? 3
          : wp.id === 'talisman_dart' && wp.tier >= 3
            ? 2
            : wp.id === 'paper_umbrella' && wp.tier >= 4
              ? 2.1
              : wp.id === 'paper_umbrella' && wp.tier >= 2
                ? 1.5
                : 1;
    const bossUptime =
      wSpec.roleKind === 'projectile' ? 0.72 : wSpec.roleKind === 'hazard' ? 0.62 : 0.45;
    const rawDps =
      ((wSpec.baseDamage * tierScale * multishotScale) / Math.max(0.15, wSpec.cooldownSec)) *
      attackSpeed *
      damagePct *
      perWeaponCritMult *
      bossUptime;
    if (Number.isFinite(rawDps) && rawDps > 0) {
      totalWeaponDps += rawDps;
    }
  }
  const estimatedWeaponWindowDamage = Math.round(totalWeaponDps * effectiveWindowSec);

  // 3. 真实牌组确定性抽样估算核心法术单发与窗口输出（固定按 Boss 夜种子，买灯芯/调序绝对单调零抖动）
  const baseMultBonus =
    state.allHandBaseMultBonus !== undefined &&
    Number.isFinite(state.allHandBaseMultBonus) &&
    state.allHandBaseMultBonus > 0
      ? Math.floor(state.allHandBaseMultBonus)
      : 0;

  const {
    typicalSpellDamage,
    madeHandRate,
    typicalHandName,
    estimatedSpellWindowDamage,
    estimatedCasts,
  } = evaluateDeterministicSampledSpellMetrics(player, player.wicks, wickCatalog, {
    nightNumber: spec.night,
    isBossNight: true,
    bossSingleCastCap,
    allHandBaseMultBonus: baseMultBonus,
    effectiveWindowSec,
  });

  const estimatedTotalWindowDamage = estimatedSpellWindowDamage + estimatedWeaponWindowDamage;
  const damageRatio = Number((estimatedTotalWindowDamage / bossMaxHp).toFixed(2));
  const avgDmgPerCastWithWeapon =
    typicalSpellDamage +
    (estimatedCasts > 0 ? estimatedWeaponWindowDamage / estimatedCasts : estimatedWeaponWindowDamage);
  const estimatedCastsToKill =
    avgDmgPerCastWithWeapon > 0
      ? Math.min(99, Math.max(3, Math.ceil(bossMaxHp / avgDmgPerCastWithWeapon)))
      : 99;

  // 4. 综合定级（兼顾高灯阶攻守双线）
  let tier: BossReadinessTier;
  let tierLabel: string;
  if (damageRatio >= 1.3 && !survivalWeak) {
    tier = 'abundant';
    tierLabel = '胜算充裕';
  } else if (damageRatio >= 0.9) {
    tier = 'viable';
    tierLabel = '可堪一战';
  } else if (damageRatio >= 0.55) {
    tier = 'tight';
    tierLabel = '略显吃紧';
  } else {
    tier = 'underpowered';
    tierLabel = '火力不足';
  }

  // 5. 生成 1 句面向当前夜市的精准补强建议
  const hasMulMult = hasMultiplicativeWick(player.wicks, wickCatalog);
  const wickOrderOpt = analyzeWickOrderOptimization(player.wicks, wickCatalog, player.maxWickSlots);
  let adviceText: string;
  if (wickOrderOpt !== null && damageRatio < 1.3) {
    adviceText = '灯芯顺位未优，先在右栏点「一键优化」（+倍放左、×倍放右）免费提伤';
  } else if (player.wicks.length < Math.min(spec.expectedMinWicks, player.maxWickSlots)) {
    adviceText = `灯芯尚缺（${player.wicks.length}/${player.maxWickSlots}），优先补核心灯芯或凑齐 2/3 门派共鸣`;
  } else if (spec.requiresMulMult && !hasMulMult) {
    adviceText = '中后期首领缺 ×倍率 乘区，优先寻珍/绝品乘算灯芯并置右';
  } else if (madeHandRate < 0.72) {
    adviceText = `牌库杂牌偏多（成牌率 ${Math.round(madeHandRate * 100)}%），宜焚化/染墨提纯主力牌型`;
  } else if (survivalWeak) {
    adviceText =
      lampTier >= 7
        ? `高灯首领伤痛（约扛 ${survivableHits} 击），宜补器物护甲或最大生命`
        : `身板偏脆（约扛 ${survivableHits} 击），顺手补器物护甲或生命更稳`;
  } else if (damageRatio < 0.9) {
    if (spec.night === 7 && maxWeaponTier <= 1 && player.weapons.length <= 2) {
      adviceText = '优先补齐 1 枚灯芯或合成 T2 兵刃、升级主力诀谱拉高单发';
    } else {
      adviceText = '优先升主力牌型诀谱、贴红/琉璃蜡封或补乘算灯芯抬高单发';
    }
  } else if (tier === 'abundant') {
    adviceText = '输出与承伤均已压线，可补容错器物或直接迎战首领';
  } else {
    adviceText = '火力已过斩杀线，可再升 1 级主力诀谱或补护甲稳妥过关';
  }

  const bossHpText = formatCompactCnNumber(bossMaxHp);
  const lampSuffix =
    lampTier >= 7
      ? ` · 灯阶 ${lampTier}（血×${bossHpMult.toFixed(2)}）`
      : lampTier >= 2
        ? ` · 灯阶 ${lampTier}`
        : '';
  const castReadout =
    typicalSpellDamage <= 0
      ? '暂无有效牌型单发'
      : estimatedCastsToKill > 30
        ? `典型${typicalHandName}单发 ~${formatCompactCnNumber(typicalSpellDamage)}（>30 发难压线）`
        : `典型${typicalHandName}单发 ~${formatCompactCnNumber(typicalSpellDamage)}（约 ${estimatedCastsToKill} 发斩杀）`;
  const summaryText = `下夜第 ${spec.night} 夜「${spec.name}」${lampSuffix} · 血线 ${bossHpText} ｜ ${castReadout}`;
  const rawOffensePct = Math.round(damageRatio * 100);
  const offensePillText =
    rawOffensePct >= 300 ? '估测火力 300%+' : `估测火力 ${Math.max(0, rawOffensePct)}%`;
  const defensePillText = survivalWeak
    ? `承伤偏脆（约 ${survivableHits} 击）`
    : `承伤稳健（约 ${survivableHits} 击）`;

  const tooltipLines = [
    `【第 ${spec.night} 夜首领 · ${spec.name} 战前估测】`,
    `• 首领参数：灯阶 ${lampTier} · 总血量 ${bossMaxHp.toLocaleString('en-US')}（×${bossHpMult.toFixed(2)}）· 单发扣血上限 ${bossSingleCastCap.toLocaleString('en-US')}（35%）· 重击约 ${bossHitDamage} 伤`,
    `• 牌局法术：按当前 ${player.deck.length} 张牌库确定性抽样 ${BOSS_ESTIMATE_SAMPLE_COUNT} 手，主力「${typicalHandName}」，成牌率 ${Math.round(madeHandRate * 100)}%，典型单发有效首领伤约 ${typicalSpellDamage.toLocaleString('en-US')}（窗口预估 ${estimatedSpellWindowDamage.toLocaleString('en-US')}）`,
    `• 兵刃持续：${player.weapons.length} 把兵刃在首领战窗口预估贡献约 ${estimatedWeaponWindowDamage.toLocaleString('en-US')} 伤`,
    `• 生存承伤：最大生命 ${maxHp} / 护甲 ${Math.round(armor)} / 闪避 ${Math.round(dodgeChance * 100)}%，约可承受 ${survivableHits} 次首领重击`,
    `• 提示：此为按当前牌组与构筑计算的参考估测，实际战果仍受走位、发牌与临场反应影响。`,
  ];

  return {
    bossNight: spec.night,
    bossName: spec.name,
    lampTier,
    bossHpMult,
    bossDamageMult,
    bossMaxHp,
    bossSingleCastCap,
    tier,
    tierLabel,
    summaryText,
    adviceText,
    tooltipText: tooltipLines.join('\n'),
    typicalHandName,
    typicalSpellDamage,
    madeHandRate,
    estimatedSpellWindowDamage,
    estimatedWeaponWindowDamage,
    damageRatio,
    estimatedCastsToKill,
    survivableHits,
    survivalWeak,
    offensePillText,
    defensePillText,
    bossHpText,
  };
}

export type BossEveReadinessPreviewAction =
  | {
      readonly kind: 'buy_wick';
      readonly slot: Pick<
        WickShelfItem,
        'wickId' | 'name' | 'sect' | 'secondarySect' | 'isTwin' | 'price'
      > & {
        readonly basePrice?: number;
      };
    }
  | { readonly kind: 'buy_weapon'; readonly slot: Pick<WeaponShelfItem, 'weaponId' | 'tier' | 'name' | 'price'> }
  | { readonly kind: 'buy_item'; readonly itemId: string; readonly price?: number }
  | { readonly kind: 'sell_wick'; readonly slotIndex: number }
  | { readonly kind: 'sell_weapon'; readonly slotIndex: number }
  | { readonly kind: 'optimize_wick_order'; readonly optimization?: WickOrderOptimization }
  | { readonly kind: 'pick_manual'; readonly handType: HandType; readonly levelsPerPick?: number }
  | { readonly kind: 'pick_card'; readonly card: Card }
  | {
      readonly kind: 'deck_service';
      readonly mode: ActiveDeckCraftMode;
      readonly cardId: string;
      readonly price?: number;
      readonly targetElement?: ElementType;
      readonly targetSeal?: ActiveWaxSeal;
    };

export type BossEveReadinessDeltaTone = 'upgrade' | 'downgrade' | 'neutral';

export interface BossEveReadinessDeltaPreview {
  readonly actionKind: BossEveReadinessPreviewAction['kind'];
  readonly actionLabel: string;
  readonly before: BossEveReadinessViewModel;
  readonly after: BossEveReadinessViewModel;
  readonly offensePctBefore: number;
  readonly offensePctAfter: number;
  readonly offensePctDelta: number;
  readonly spellDamageDelta: number;
  readonly spellWindowDamageDelta: number;
  readonly weaponWindowDamageDelta: number;
  readonly survivableHitsDelta: number;
  readonly tierDelta: number;
  readonly tone: BossEveReadinessDeltaTone;
  readonly badgeText: string;
  readonly offensePillText: string;
  readonly defensePillText: string;
  readonly detailText: string;
}

export interface BossEvePackImpactBadge {
  readonly tone: BossEveReadinessDeltaTone;
  readonly text: string;
  readonly title: string;
}

const BOSS_READINESS_TIER_RANK: Readonly<Record<BossReadinessTier, number>> = {
  underpowered: 0,
  tight: 1,
  viable: 2,
  abundant: 3,
};

function formatOffensePctCompact(pct: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(pct) ? pct : 0));
  return safe >= 300 ? '300%+' : `${safe}%`;
}

function resolvePreviewUniqueCardId(deck: readonly Card[], baseId: string): string {
  const existing = new Set<string>();
  for (let i = 0; i < deck.length; i++) {
    existing.add(deck[i]!.id);
  }
  if (!existing.has(baseId)) return baseId;
  let suffix = 1;
  while (existing.has(`${baseId}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}_${suffix}`;
}

function countDeckSignatureCopies(
  deck: readonly Card[],
  element: ElementType,
  rank: number,
): number {
  let count = 0;
  for (let i = 0; i < deck.length; i++) {
    const c = deck[i]!;
    if (c.element === element && c.rank === rank) {
      count += 1;
    }
  }
  return count;
}

type ShopPreviewStateInput = Pick<ShopState, 'night'> &
  Partial<
    Pick<
      ShopState,
      | 'priceMult'
      | 'externalPriceMult'
      | 'allHandBaseMultBonus'
      | 'lampTier'
      | 'bossHpMult'
      | 'minDeckSize'
      | 'incinerateCountThisNight'
      | 'dyeCountThisNight'
      | 'tuneCountThisNight'
      | 'duplicateCountThisNight'
    >
  >;

export interface ProjectedPreviewActionResult {
  readonly projectedPlayer: ShopPlayerSnapshot;
  readonly actionLabel: string;
}

/**
 * 纯函数单源动作投影器：与 `shopEngine` 真实执行 100% 比特级对齐，
 * 供 `previewBossEveReadinessAction` 与 `previewShopDeckBuildHealthAction` 共同复用（零重复、零 RNG 副作用）。
 */
export function projectShopPlayerForPreviewAction(
  state: ShopPreviewStateInput,
  player: ShopPlayerSnapshot,
  action: BossEveReadinessPreviewAction,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  itemCatalog: Readonly<Record<string, ShopItemDefinition>> = SHOP_ITEMS_BY_ID,
): ProjectedPreviewActionResult | null {
  let projectedPlayer: ShopPlayerSnapshot;
  let actionLabel: string;

  if (action.kind === 'buy_wick') {
    const resPreview = previewWickPurchaseResonance(player, action.slot, wickCatalog);
    if (!resPreview.canEquip) {
      return null;
    }
    const def = wickCatalog[action.slot.wickId];
    const secondarySect = action.slot.secondarySect ?? def?.secondarySect;
    const addedWick: WickState = {
      id: action.slot.wickId,
      sect: action.slot.sect,
      ...(secondarySect !== undefined && secondarySect !== action.slot.sect
        ? { secondarySect }
        : {}),
      stacks: 0,
    };
    const spent = Math.max(0, Math.round(Number.isFinite(action.slot.price) ? action.slot.price : 0));
    projectedPlayer = {
      ...player,
      inkDrops: Math.max(0, player.inkDrops - spent),
      wicks: [...player.wicks, addedWick],
    };
    actionLabel = `预览购入「${def?.name ?? action.slot.name}」`;
  } else if (action.kind === 'buy_weapon') {
    const mergeCheck = tryAddOrMergeWeapon(
      player.weapons,
      { id: action.slot.weaponId, tier: action.slot.tier, cooldownRemaining: 0 },
      player.maxWeaponSlots,
    );
    if (!mergeCheck.ok) {
      return null;
    }
    const spec = SHOP_WEAPON_SPECS_BY_ID[action.slot.weaponId];
    const weaponName = spec?.name ?? action.slot.name;
    const spent = Math.max(0, Math.round(Number.isFinite(action.slot.price) ? action.slot.price : 0));
    projectedPlayer = {
      ...player,
      inkDrops: Math.max(0, player.inkDrops - spent),
      weapons: mergeCheck.weapons,
    };
    actionLabel = mergeCheck.merged
      ? `预览合成 T${mergeCheck.resultingTier}「${weaponName}」`
      : `预览购入 T${action.slot.tier}「${weaponName}」`;
  } else if (action.kind === 'buy_item') {
    const def = itemCatalog[action.itemId] ?? SHOP_ITEMS_BY_ID[action.itemId];
    if (!def) {
      return null;
    }
    if (def.maxOwned !== undefined && player.ownedItemIds !== undefined) {
      let owned = 0;
      for (let i = 0; i < player.ownedItemIds.length; i++) {
        if (player.ownedItemIds[i] === def.id) owned += 1;
      }
      if (owned >= def.maxOwned) {
        return null;
      }
    }
    let projectedStats: PlayerStats;
    if (player.ownedItemIds !== undefined) {
      const walkerMods = WALKERS_BY_ID[player.walkerId].statModifiers;
      const ownedItemMods: StatModifierSet[] = [];
      for (let i = 0; i < player.ownedItemIds.length; i++) {
        const id = player.ownedItemIds[i]!;
        const ownedDef = itemCatalog[id] ?? SHOP_ITEMS_BY_ID[id];
        if (ownedDef) ownedItemMods.push(ownedDef.statModifiers);
      }
      projectedStats = applyStatModifiers(BASE_PLAYER_STATS, [
        walkerMods,
        ...(player.extraStatModifiers ?? []),
        ...ownedItemMods,
        def.statModifiers,
      ]);
    } else {
      projectedStats = applyStatModifiers(player.stats, [def.statModifiers]);
    }
    const spent = Math.max(0, Math.round(Number.isFinite(action.price ?? 0) ? (action.price ?? 0) : 0));
    projectedPlayer = {
      ...player,
      inkDrops: Math.max(0, player.inkDrops - spent),
      stats: projectedStats,
      ...(player.ownedItemIds !== undefined
        ? { ownedItemIds: [...player.ownedItemIds, def.id] }
        : {}),
    };
    actionLabel = `预览购入「${def.name}」`;
  } else if (action.kind === 'sell_wick') {
    if (
      !Number.isInteger(action.slotIndex) ||
      action.slotIndex < 0 ||
      action.slotIndex >= player.wicks.length
    ) {
      return null;
    }
    const target = player.wicks[action.slotIndex]!;
    const def = wickCatalog[target.id];
    const refund = computeWickSellRefund(target, wickCatalog).refund;
    projectedPlayer = {
      ...player,
      inkDrops: player.inkDrops + refund,
      wicks: player.wicks.filter((_, idx) => idx !== action.slotIndex),
    };
    actionLabel = `预览出售「${def?.name ?? target.id}」`;
  } else if (action.kind === 'sell_weapon') {
    if (
      player.weapons.length <= 1 ||
      !Number.isInteger(action.slotIndex) ||
      action.slotIndex < 0 ||
      action.slotIndex >= player.weapons.length
    ) {
      return null;
    }
    const target = player.weapons[action.slotIndex]!;
    const spec = SHOP_WEAPON_SPECS_BY_ID[target.id];
    const refund = computeWeaponSellRefund(target).refund;
    projectedPlayer = {
      ...player,
      inkDrops: player.inkDrops + refund,
      weapons: player.weapons.filter((_, idx) => idx !== action.slotIndex),
    };
    actionLabel = `预览出售 T${target.tier}「${spec?.name ?? target.id}」`;
  } else if (action.kind === 'optimize_wick_order') {
    const opt =
      action.optimization ??
      analyzeWickOrderOptimization(player.wicks, wickCatalog, player.maxWickSlots);
    if (!opt || opt.moves.length === 0) {
      return null;
    }
    projectedPlayer = {
      ...player,
      wicks: applyWickOrderMoves(player.wicks, opt.moves),
    };
    actionLabel = '预览一键优化灯芯槽序（0 墨）';
  } else if (action.kind === 'pick_manual') {
    const levels = Math.max(
      1,
      Math.floor(Number.isFinite(action.levelsPerPick ?? 1) ? (action.levelsPerPick ?? 1) : 1),
    );
    const currentLv = resolveEffectiveManualLevel(action.handType, player.manualLevels).ownLevel;
    if (currentLv >= MAX_MANUAL_LEVEL) {
      return null;
    }
    const nextLv = Math.min(MAX_MANUAL_LEVEL, currentLv + levels);
    const actualGain = nextLv - currentLv;
    const handName = HAND_BASE_STATS[action.handType]?.name ?? action.handType;
    projectedPlayer = {
      ...player,
      manualLevels: {
        ...player.manualLevels,
        [action.handType]: nextLv,
      },
    };
    actionLabel =
      nextLv >= MAX_MANUAL_LEVEL && actualGain < levels
        ? `预览研习「${handName}」+${actualGain} 级（满）`
        : `预览研习「${handName}」+${actualGain} 级`;
  } else if (action.kind === 'pick_card') {
    if (player.deck.length >= DECK_SERVICE_PRICING.maxDeckSize) {
      return null;
    }
    if (
      countDeckSignatureCopies(player.deck, action.card.element, action.card.rank) >=
      DECK_SERVICE_PRICING.maxCopiesPerRankElement
    ) {
      return null;
    }
    const safeCard: Card = {
      ...action.card,
      id: resolvePreviewUniqueCardId(player.deck, action.card.id),
    };
    const elName = ELEMENT_META[action.card.element].name;
    const sealTag = action.card.seal !== 'none' ? `·${WAX_SEALS[action.card.seal].name}` : '';
    projectedPlayer = {
      ...player,
      deck: [...player.deck, safeCard],
    };
    actionLabel = `预览收入「${elName} ${action.card.rank}${sealTag}」`;
  } else {
    const idx = player.deck.findIndex((c) => c.id === action.cardId);
    if (idx < 0) {
      return null;
    }
    const card = player.deck[idx]!;
    const elName = ELEMENT_META[card.element].name;
    const spent = Math.max(0, Math.round(Number.isFinite(action.price ?? 0) ? (action.price ?? 0) : 0));
    const minDeckSize = Math.max(
      resolveMinDeckSize(
        undefined,
        state.minDeckSize !== undefined ? { minDeckSize: state.minDeckSize } : undefined,
      ),
      getCumulativeLampTierModifiers(clampLampTier(state.lampTier ?? 1)).minDeckSize,
    );
    let nextDeck: Card[];

    if (action.mode === 'incinerate') {
      if (
        (state.incinerateCountThisNight ?? 0) >= DECK_SERVICE_PRICING.incineratePerNightLimit ||
        player.deck.length <= minDeckSize
      ) {
        return null;
      }
      nextDeck = player.deck.filter((_, i) => i !== idx);
      actionLabel = `预览焚化「${elName} ${card.rank}」`;
    } else if (action.mode === 'apply_seal') {
      const targetSeal = action.targetSeal;
      if (!targetSeal || card.seal === targetSeal) {
        return null;
      }
      nextDeck = player.deck.map((c, i) => (i === idx ? { ...c, seal: targetSeal } : c));
      actionLabel = `预览${WAX_SEALS[targetSeal].name}封蜡「${elName} ${card.rank}」`;
    } else if (action.mode === 'dye') {
      if ((state.dyeCountThisNight ?? 0) >= DECK_SERVICE_PRICING.dyePerNightLimit) {
        return null;
      }
      const targetEl = action.targetElement;
      if (!targetEl || card.element === targetEl) {
        return null;
      }
      if (
        countDeckSignatureCopies(player.deck, targetEl, card.rank) >=
        DECK_SERVICE_PRICING.maxCopiesPerRankElement
      ) {
        return null;
      }
      nextDeck = player.deck.map((c, i) => (i === idx ? { ...c, element: targetEl } : c));
      actionLabel = `预览染墨「${elName} ${card.rank} → ${ELEMENT_META[targetEl].name} ${card.rank}」`;
    } else if (action.mode === 'tune_up' || action.mode === 'tune_down') {
      if ((state.tuneCountThisNight ?? 0) >= DECK_SERVICE_PRICING.tunePerNightLimit) {
        return null;
      }
      const nextRank = action.mode === 'tune_up' ? card.rank + 1 : card.rank - 1;
      if (nextRank < 1 || nextRank > 10) {
        return null;
      }
      if (
        countDeckSignatureCopies(player.deck, card.element, nextRank) >=
        DECK_SERVICE_PRICING.maxCopiesPerRankElement
      ) {
        return null;
      }
      nextDeck = player.deck.map((c, i) => (i === idx ? { ...c, rank: nextRank } : c));
      actionLabel = `预览调点「${elName} ${card.rank} → ${nextRank}」`;
    } else {
      if (
        (state.duplicateCountThisNight ?? 0) >= DECK_SERVICE_PRICING.duplicatePerNightLimit ||
        player.deck.length >= DECK_SERVICE_PRICING.maxDeckSize
      ) {
        return null;
      }
      if (
        countDeckSignatureCopies(player.deck, card.element, card.rank) >=
        DECK_SERVICE_PRICING.maxCopiesPerRankElement
      ) {
        return null;
      }
      const seq = player.nextCardSeq ?? 1;
      const newId = resolvePreviewUniqueCardId(player.deck, `${card.id}_dup_n${state.night}_${seq}`);
      nextDeck = [...player.deck, { ...card, id: newId }];
      actionLabel = `预览拓印「${elName} ${card.rank}」`;
    }

    projectedPlayer = {
      ...player,
      inkDrops: Math.max(0, player.inkDrops - spent),
      deck: nextDeck,
    };
  }

  return { projectedPlayer, actionLabel };
}

/**
 * Boss 前夜悬停购/售、开包（秘籍卷轴 / 符牌包）与牌组服务（焚化 / 封蜡 / 染墨 / 调点 / 拓印）战力增减预览器
 * （纯函数、无副作用、零 RNG 影响）：
 * - 在 N6 / N13 / N19 夜市即时投影操作后的 `ShopPlayerSnapshot` 并对比前后 `estimateBossEveReadiness`；
 * - 常规夜或不可执行（已达上限 / 槽位已满 / 不可出售最后兵刃）时返回 `null`，绝不误报虚构收益。
 */
export function previewBossEveReadinessAction(
  state: Pick<ShopState, 'night' | 'allHandBaseMultBonus' | 'lampTier' | 'bossHpMult'> & {
    readonly minDeckSize?: number;
    readonly incinerateCountThisNight?: number;
    readonly dyeCountThisNight?: number;
    readonly tuneCountThisNight?: number;
    readonly duplicateCountThisNight?: number;
  },
  player: ShopPlayerSnapshot,
  action: BossEveReadinessPreviewAction,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  itemCatalog: Readonly<Record<string, ShopItemDefinition>> = SHOP_ITEMS_BY_ID,
  precomputedBefore?: BossEveReadinessViewModel | null,
): BossEveReadinessDeltaPreview | null {
  const before =
    precomputedBefore !== undefined
      ? precomputedBefore
      : estimateBossEveReadiness(state, player, wickCatalog);
  if (!before) {
    return null;
  }

  const projected = projectShopPlayerForPreviewAction(state, player, action, wickCatalog, itemCatalog);
  if (!projected) {
    return null;
  }
  const { projectedPlayer, actionLabel } = projected;

  const after = estimateBossEveReadiness(state, projectedPlayer, wickCatalog);
  if (!after) {
    return null;
  }

  const offensePctBefore = Math.round(before.damageRatio * 100);
  const offensePctAfter = Math.round(after.damageRatio * 100);
  const offensePctDelta = offensePctAfter - offensePctBefore;
  const spellDamageDelta = after.typicalSpellDamage - before.typicalSpellDamage;
  const spellWindowDamageDelta =
    after.estimatedSpellWindowDamage - before.estimatedSpellWindowDamage;
  const weaponWindowDamageDelta =
    after.estimatedWeaponWindowDamage - before.estimatedWeaponWindowDamage;
  const survivableHitsDelta = after.survivableHits - before.survivableHits;
  const tierDelta =
    BOSS_READINESS_TIER_RANK[after.tier] - BOSS_READINESS_TIER_RANK[before.tier];
  const resolvedFragileSurvival =
    before.survivalWeak && !after.survivalWeak && offensePctDelta >= -3;

  let tone: BossEveReadinessDeltaTone = 'neutral';
  if (tierDelta > 0) {
    tone = 'upgrade';
  } else if (tierDelta < 0) {
    tone = 'downgrade';
  } else if (
    resolvedFragileSurvival ||
    offensePctDelta > 0 ||
    (survivableHitsDelta > 0 && offensePctDelta >= 0) ||
    (offensePctDelta === 0 &&
      survivableHitsDelta === 0 &&
      (spellDamageDelta > 0 || spellWindowDamageDelta > 0 || weaponWindowDamageDelta > 0))
  ) {
    tone = 'upgrade';
  } else if (
    offensePctDelta < 0 ||
    survivableHitsDelta < 0 ||
    spellDamageDelta < 0 ||
    spellWindowDamageDelta < 0 ||
    weaponWindowDamageDelta < 0
  ) {
    tone = 'downgrade';
  }

  const badgeText =
    tierDelta !== 0 ? `${before.tierLabel} → ${after.tierLabel}` : after.tierLabel;
  const bothOverCap = offensePctBefore >= 300 && offensePctAfter >= 300;
  const offensePillText =
    offensePctDelta !== 0
      ? bothOverCap
        ? `火力 300%+ (${offensePctDelta > 0 ? '+' : ''}${offensePctDelta}%)`
        : `火力 ${formatOffensePctCompact(offensePctBefore)} → ${formatOffensePctCompact(offensePctAfter)} (${offensePctDelta > 0 ? '+' : ''}${offensePctDelta}%)`
      : after.offensePillText;
  const defensePillText =
    survivableHitsDelta !== 0
      ? `承伤 ${before.survivableHits} → ${after.survivableHits} 击${after.survivalWeak ? '（偏脆）' : '（稳健）'}`
      : after.defensePillText;

  const deltaParts: string[] = [];
  if (spellDamageDelta !== 0) {
    deltaParts.push(`典型单发 ${formatDamageTransitionPair(before.typicalSpellDamage, after.typicalSpellDamage)}`);
  } else if (spellWindowDamageDelta !== 0) {
    const sign = spellWindowDamageDelta > 0 ? '+' : '-';
    deltaParts.push(`法术窗口 ${sign}${formatCompactCnNumber(Math.abs(spellWindowDamageDelta))}`);
  }
  if (weaponWindowDamageDelta !== 0) {
    const sign = weaponWindowDamageDelta > 0 ? '+' : '-';
    deltaParts.push(`兵刃窗口 ${sign}${formatCompactCnNumber(Math.abs(weaponWindowDamageDelta))}`);
  }
  if (survivableHitsDelta !== 0) {
    deltaParts.push(
      `承伤 ${before.survivableHits} 击 → ${after.survivableHits} 击${after.survivalWeak ? '（偏脆）' : '（稳健）'}`,
    );
  }
  const isSellAction = action.kind === 'sell_wick' || action.kind === 'sell_weapon';
  const isAtSingleCastCap =
    before.typicalSpellDamage >= Math.round(before.bossSingleCastCap * 0.98);
  const summaryDetail =
    deltaParts.length > 0
      ? deltaParts.join(' · ')
      : isSellAction
        ? offensePctDelta === 0 && spellWindowDamageDelta === 0 && isAtSingleCastCap
          ? '当前单发已触及首领 35% 扣血上限，出售暂不拉低窗口斩杀线'
          : '对下夜首领直接攻防影响微弱（请留意功能 / 经济收益流失）'
        : action.kind === 'pick_manual'
          ? isAtSingleCastCap
            ? '当前单发已触及下夜首领 35% 扣血上限（升诀仍强化后续高夜与清怪）'
            : '该牌型未命中当前主力抽样手牌，对下夜首领直接收益微弱'
          : action.kind === 'optimize_wick_order'
            ? isAtSingleCastCap
              ? before.bossNight >= 20
                ? '当前单发已触及终夜首领 35% 扣血上限（免费调序仍抬升终夜清怪爆发）'
                : '当前单发已触及下夜首领 35% 扣血上限（免费调序仍抬升清怪与后续高夜上限）'
              : '条件型灯芯在抽样主力手牌中未同时触发（免费按先加后乘排布仍有利长线爆发）'
            : action.kind === 'pick_card' || action.kind === 'deck_service'
            ? isAtSingleCastCap
              ? '当前单发已触及下夜首领 35% 扣血上限，改牌主要优化牌组稳定度与周转'
              : '对下夜首领直接输出影响平缓（主要改善牌组结构 / 成牌稳定度）'
            : '无直接首领攻防数值变动（偏功能 / 经济 / 走位增益）';
  const prefix = tone === 'downgrade' ? '⚠ ' : '';
  const detailText = `${prefix}${actionLabel}：${summaryDetail}`;

  return {
    actionKind: action.kind,
    actionLabel,
    before,
    after,
    offensePctBefore,
    offensePctAfter,
    offensePctDelta,
    spellDamageDelta,
    spellWindowDamageDelta,
    weaponWindowDamageDelta,
    survivableHitsDelta,
    tierDelta,
    tone,
    badgeText,
    offensePillText,
    defensePillText,
    detailText,
  };
}

/**
 * 将开包弹窗（秘籍卷轴 / 符牌包）的 Boss 前夜战力投影格式化为 1 行紧凑内联徽标。
 */
export function formatBossEvePackImpactBadge(
  delta: BossEveReadinessDeltaPreview | null,
  options: { readonly compact?: boolean } = {},
): BossEvePackImpactBadge | null {
  if (!delta) return null;
  const compact = options.compact === true;
  const head = compact ? '首领' : '对首领';
  const signPct = delta.offensePctDelta > 0 ? `+${delta.offensePctDelta}%` : `${delta.offensePctDelta}%`;

  let text: string;
  if (delta.tierDelta > 0) {
    text =
      !compact && delta.offensePctDelta > 0
        ? `${head} · 升至 ${delta.after.tierLabel} (${signPct})`
        : `${head} · 升至 ${delta.after.tierLabel}`;
  } else if (delta.tierDelta < 0) {
    text =
      !compact && delta.offensePctDelta < 0
        ? `⚠ ${head} · 降至 ${delta.after.tierLabel} (${signPct})`
        : `⚠ ${head} · 降至 ${delta.after.tierLabel}`;
  } else if (delta.offensePctDelta !== 0) {
    const pctLabel =
      compact && delta.offensePctDelta < 0
        ? `⚠ ${head} · 稀释 ${signPct}`
        : `${delta.offensePctDelta < 0 ? '⚠ ' : ''}${head} · 火力 ${signPct}`;
    if (!compact && delta.spellDamageDelta !== 0) {
      const sdSign = delta.spellDamageDelta > 0 ? '+' : '-';
      text = `${pctLabel} · 单发 ${sdSign}${formatCompactCnNumber(Math.abs(delta.spellDamageDelta))}`;
    } else {
      text = pctLabel;
    }
  } else if (delta.spellDamageDelta !== 0) {
    const sdSign = delta.spellDamageDelta > 0 ? '+' : '-';
    const warn = delta.spellDamageDelta < 0 ? '⚠ ' : '';
    text = `${warn}${head} · 单发 ${sdSign}${formatCompactCnNumber(Math.abs(delta.spellDamageDelta))}`;
  } else if (delta.spellWindowDamageDelta !== 0) {
    const swSign = delta.spellWindowDamageDelta > 0 ? '+' : '-';
    const warn = delta.spellWindowDamageDelta < 0 ? '⚠ ' : '';
    text = `${warn}${head} · 窗口 ${swSign}${formatCompactCnNumber(Math.abs(delta.spellWindowDamageDelta))}`;
  } else if (delta.actionKind === 'pick_manual') {
    const isAtSingleCastCap =
      delta.before.typicalSpellDamage >= Math.round(delta.before.bossSingleCastCap * 0.98);
    text = isAtSingleCastCap
      ? compact
        ? `${head} · 已触35%上限`
        : `${head} · 已触 35% 上限（备战后夜）`
      : compact
        ? `${head} · 非主力牌`
        : `${head} · 收益微弱（非主力牌型）`;
  } else {
    text = `${head} · 战力持平`;
  }

  return {
    tone: delta.tone,
    text,
    title: delta.detailText,
  };
}

export interface WickOrderGainEstimate {
  readonly beforeAvgDamage: number;
  readonly afterAvgDamage: number;
  readonly damageDelta: number;
  /** 相对于优化前的单发增幅百分比（整数，最小 0；Boss 前夜严格对齐首领 35% 上限口径） */
  readonly gainPct: number;
  /** 触及下夜首领 35% 上限时保留的非上限清怪/后夜单发增幅百分比 */
  readonly rawUncappedGainPct: number;
  readonly cappedByBossSingleHitLimit: boolean;
  readonly bossTierBefore: BossReadinessTier | null;
  readonly bossTierAfter: BossReadinessTier | null;
  readonly bossTierUpLabel: string | null;
  /** 用于 `iw-wick-order-bar` 的 1 句精炼徽标文案（null 表示不展示虚假数字，沿用常规提示） */
  readonly summaryBadge: string | null;
  /** 点击一键优化后的 Toast 量化补充文案（空串表示沿用默认提示） */
  readonly toastSuffix: string;
  readonly tooltipText: string;
}

/**
 * 量化评估「一键优化槽序」的 0 墨免费施法增幅（全夜通用）：
 * - Boss 前夜（N6/N13/N19）与 `previewBossEveReadinessAction(..., { kind: 'optimize_wick_order' })` 严格同源，绝不与顶栏战力条口径打架；
 * - 常规夜（N1–N5/N7–N12/N14–N18）复用同一确定性 16 组 CRN 牌组抽样器，零抖动量化单发法术增幅。
 */
export function estimateWickOrderGain(
  state: ShopState,
  player: ShopPlayerSnapshot,
  optimization: WickOrderOptimization | null,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  precomputedBossReadiness?: BossEveReadinessViewModel | null,
): WickOrderGainEstimate | null {
  if (!optimization || optimization.moves.length === 0 || player.deck.length === 0) {
    return null;
  }

  const baseMultBonus =
    state.allHandBaseMultBonus !== undefined &&
    Number.isFinite(state.allHandBaseMultBonus) &&
    state.allHandBaseMultBonus > 0
      ? Math.floor(state.allHandBaseMultBonus)
      : 0;
  const nextNight = Math.max(2, Math.floor(Number.isFinite(state.night) ? state.night : 1) + 1);
  const optimizedWicks = applyWickOrderMoves(player.wicks, optimization.moves);

  const bossDelta =
    BOSS_EVE_SPECS[nextNight] !== undefined
      ? previewBossEveReadinessAction(
          state,
          player,
          { kind: 'optimize_wick_order', optimization },
          wickCatalog,
          SHOP_ITEMS_BY_ID,
          precomputedBossReadiness,
        )
      : null;

  if (bossDelta) {
    const beforeDmg = bossDelta.before.typicalSpellDamage;
    const afterDmg = bossDelta.after.typicalSpellDamage;
    const isRegressive = afterDmg < beforeDmg;
    const damageDelta = isRegressive ? 0 : afterDmg - beforeDmg;
    const gainPct =
      !isRegressive && beforeDmg > 0 && damageDelta > 0
        ? Math.round((damageDelta / beforeDmg) * 100)
        : 0;
    const tierUpLabel =
      !isRegressive && bossDelta.tierDelta > 0
        ? `${bossDelta.before.tierLabel}→${bossDelta.after.tierLabel}`
        : null;
    const isAtSingleCastCap =
      !isRegressive && beforeDmg >= Math.round(bossDelta.before.bossSingleCastCap * 0.98);

    if (gainPct >= 1) {
      const pairText = formatDamageTransitionPair(beforeDmg, afterDmg);
      const tierSuffix = tierUpLabel ? ` · ${tierUpLabel}` : '';
      return {
        beforeAvgDamage: beforeDmg,
        afterAvgDamage: afterDmg,
        damageDelta,
        gainPct,
        rawUncappedGainPct: gainPct,
        cappedByBossSingleHitLimit: false,
        bossTierBefore: bossDelta.before.tier,
        bossTierAfter: bossDelta.after.tier,
        bossTierUpLabel: tierUpLabel,
        summaryBadge: `免费 +${gainPct}%${tierSuffix}`,
        toastSuffix: `（预期单发 +${gainPct}%）`,
        tooltipText: `0 墨免费调序 · 下夜首领预期单发 ${pairText}（+${gainPct}%）${tierSuffix}`,
      };
    }

    if (tierUpLabel) {
      return {
        beforeAvgDamage: beforeDmg,
        afterAvgDamage: afterDmg,
        damageDelta,
        gainPct: 0,
        rawUncappedGainPct: 0,
        cappedByBossSingleHitLimit: false,
        bossTierBefore: bossDelta.before.tier,
        bossTierAfter: bossDelta.after.tier,
        bossTierUpLabel: tierUpLabel,
        summaryBadge: `免费调序 · ${tierUpLabel}`,
        toastSuffix: `（下夜评级 ${tierUpLabel}）`,
        tooltipText: `0 墨免费调序 · 下夜首领战力评级 ${tierUpLabel}`,
      };
    }

    if (isAtSingleCastCap) {
      const rawBefore = evaluateDeterministicSampledSpellMetrics(player, player.wicks, wickCatalog, {
        nightNumber: nextNight,
        isBossNight: true,
        bossSingleCastCap: Number.POSITIVE_INFINITY,
        allHandBaseMultBonus: baseMultBonus,
        effectiveWindowSec: 45,
      });
      const rawAfter = evaluateDeterministicSampledSpellMetrics(
        player,
        optimizedWicks,
        wickCatalog,
        {
          nightNumber: nextNight,
          isBossNight: true,
          bossSingleCastCap: Number.POSITIVE_INFINITY,
          allHandBaseMultBonus: baseMultBonus,
          effectiveWindowSec: 45,
        },
      );
      const rawDelta = Math.max(0, rawAfter.typicalSpellDamage - rawBefore.typicalSpellDamage);
      const rawUncappedGainPct =
        rawBefore.typicalSpellDamage > 0 && rawDelta > 0
          ? Math.round((rawDelta / rawBefore.typicalSpellDamage) * 100)
          : 0;
      if (rawUncappedGainPct >= 1) {
        const isFinalNightEve = nextNight >= 20;
        return {
          beforeAvgDamage: beforeDmg,
          afterAvgDamage: afterDmg,
          damageDelta: 0,
          gainPct: 0,
          rawUncappedGainPct,
          cappedByBossSingleHitLimit: true,
          bossTierBefore: bossDelta.before.tier,
          bossTierAfter: bossDelta.after.tier,
          bossTierUpLabel: null,
          summaryBadge: isFinalNightEve
            ? `终夜已触35%上限 · 清怪 +${rawUncappedGainPct}%`
            : `下夜已触35%上限 · 后夜 +${rawUncappedGainPct}%`,
          toastSuffix: isFinalNightEve
            ? `（终夜清怪单发 +${rawUncappedGainPct}%）`
            : `（清怪与后夜单发 +${rawUncappedGainPct}%）`,
          tooltipText: isFinalNightEve
            ? `0 墨免费调序 · 终夜首领已触 35% 单发上限，终夜清怪预期单发 +${rawUncappedGainPct}%`
            : `0 墨免费调序 · 下夜首领已触 35% 单发上限，清怪与后续高夜预期单发 +${rawUncappedGainPct}%`,
        };
      }
    }

    return {
      beforeAvgDamage: beforeDmg,
      afterAvgDamage: afterDmg,
      damageDelta: isRegressive ? 0 : damageDelta,
      gainPct: 0,
      rawUncappedGainPct: 0,
      cappedByBossSingleHitLimit: isAtSingleCastCap,
      bossTierBefore: bossDelta.before.tier,
      bossTierAfter: bossDelta.after.tier,
      bossTierUpLabel: null,
      summaryBadge: null,
      toastSuffix: '',
      tooltipText: isRegressive
        ? '当前牌组抽样未见单发正增益，请按主打牌型自行调整灯芯顺序（0 墨免费）'
        : '按同结算阶段「+倍放左、×倍放右」自动调整灯芯顺序（0 墨免费）',
    };
  }

  const beforeRes = evaluateDeterministicSampledSpellMetrics(player, player.wicks, wickCatalog, {
    nightNumber: nextNight,
    isBossNight: false,
    bossSingleCastCap: Number.POSITIVE_INFINITY,
    allHandBaseMultBonus: baseMultBonus,
    effectiveWindowSec: 45,
  });
  const afterRes = evaluateDeterministicSampledSpellMetrics(player, optimizedWicks, wickCatalog, {
    nightNumber: nextNight,
    isBossNight: false,
    bossSingleCastCap: Number.POSITIVE_INFINITY,
    allHandBaseMultBonus: baseMultBonus,
    effectiveWindowSec: 45,
  });

  const beforeDmg = beforeRes.typicalSpellDamage;
  const afterDmg = afterRes.typicalSpellDamage;
  const isRegressive = afterDmg < beforeDmg;
  const damageDelta = isRegressive ? 0 : afterDmg - beforeDmg;
  const gainPct =
    !isRegressive && beforeDmg > 0 && damageDelta > 0
      ? Math.round((damageDelta / beforeDmg) * 100)
      : 0;

  if (gainPct >= 1) {
    const pairText = formatDamageTransitionPair(beforeDmg, afterDmg);
    return {
      beforeAvgDamage: beforeDmg,
      afterAvgDamage: afterDmg,
      damageDelta,
      gainPct,
      rawUncappedGainPct: gainPct,
      cappedByBossSingleHitLimit: false,
      bossTierBefore: null,
      bossTierAfter: null,
      bossTierUpLabel: null,
      summaryBadge: `免费 +${gainPct}%`,
      toastSuffix: `（预期单发 +${gainPct}%）`,
      tooltipText: `0 墨免费调序 · 预期单发 ${pairText}（+${gainPct}%）`,
    };
  }

  return {
    beforeAvgDamage: beforeDmg,
    afterAvgDamage: afterDmg,
    damageDelta: isRegressive ? 0 : damageDelta,
    gainPct: 0,
    rawUncappedGainPct: 0,
    cappedByBossSingleHitLimit: false,
    bossTierBefore: null,
    bossTierAfter: null,
    bossTierUpLabel: null,
    summaryBadge: null,
    toastSuffix: '',
    tooltipText: isRegressive
      ? '当前牌组抽样未见单发正增益，请按主打牌型自行调整灯芯顺序（0 墨免费）'
      : '按同结算阶段「+倍放左、×倍放右」自动调整灯芯顺序（0 墨免费）',
  };
}

export type ShopDeckHealthTier = 'strong' | 'shaping' | 'scattered';

export interface ShopDeckBuildHealth {
  readonly buildBadge: string;
  readonly targetHandLabel: string;
  readonly targetHitRatePct: number;
  readonly madeHandRatePct: number;
  readonly nearReadyRatePct?: number;
  readonly avgSmartScore: number;
  readonly avgMashScore: number;
  readonly brainVsMashRatio: number;
  readonly healthTier: ShopDeckHealthTier;
  readonly pillText: string;
  readonly ratioText: string;
  readonly tooltipText: string;
}

export interface ShopDeckBuildHealthDelta {
  readonly actionKind: BossEveReadinessPreviewAction['kind'];
  readonly before: ShopDeckBuildHealth;
  readonly after: ShopDeckBuildHealth;
  readonly hitRateDeltaPct: number;
  readonly smartScoreDelta: number;
  readonly smartScoreDeltaPct: number;
  readonly tone: 'upgrade' | 'downgrade' | 'neutral';
  readonly previewTag: string;
  readonly previewText: string;
  readonly swapTargetSlotIndex?: number;
  readonly swapTargetWickName?: string;
  readonly swapResonanceNote?: string;
}

export type PackChoiceHealthImpactTone = 'best' | 'upgrade' | 'neutral' | 'downgrade';

export interface PackChoiceBuildHealthImpact {
  readonly choiceIndex: number;
  readonly delta: ShopDeckBuildHealthDelta | null;
  readonly isBestInPack: boolean;
  readonly tone: PackChoiceHealthImpactTone;
  readonly impactText: string;
  readonly title: string;
}

export type PackChoicesBuildHealthInput =
  | {
      readonly kind: 'manual';
      readonly pack: Pick<PendingManualPack, 'choices' | 'levelsPerPick'>;
    }
  | {
      readonly kind: 'card';
      readonly pack: Pick<PendingCardPack, 'choices'>;
    };

function formatBuildHealthScore(score: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(score) ? score : 0));
  return safe >= 100_000 ? formatCompactCnNumber(safe) : safe.toLocaleString('en-US');
}

interface CompanionDiscardConstraint {
  readonly hasCompanionSource: boolean;
  readonly allowsAnyElement: boolean;
  readonly boundElements: readonly ElementType[];
}

function resolveCompanionDiscardConstraint(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  sectCatalog: Readonly<Record<SectType, SectCatalogEntry>> = SECTS,
): CompanionDiscardConstraint {
  let hasCompanionSource = false;
  let allowsAnyElement = false;
  const boundSet = new Set<ElementType>();

  // 1. 仅汇总真正触发伴弃收益的门派专精规则自身 boundElement，严禁借用其他门派规则元素
  const sectCounts = countEquippedSects(wicks, wickCatalog);
  const sectKeys: readonly SectType[] = ['ember', 'frost', 'thunder', 'shadow', 'misc'];
  for (let i = 0; i < sectKeys.length; i++) {
    const sectId = sectKeys[i]!;
    const entry = sectCatalog[sectId];
    const count = sectCounts[sectId];
    let activeTier: SectCatalogEntry['tiers'][number] | null = null;
    for (let t = 0; t < entry.tiers.length; t++) {
      const tier = entry.tiers[t]!;
      if (count >= tier.requiredCount) {
        activeTier = tier;
      }
    }
    if ((activeTier?.handTypeBonus?.addChipsPerNonScoringCard ?? 0) > 0) {
      hasCompanionSource = true;
      if (entry.boundElement === null) {
        allowsAnyElement = true;
      } else {
        boundSet.add(entry.boundElement);
      }
    }
  }

  // 2. 汇总显式触发伴弃/全牌计分的单件灯芯自身元素约束
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i]!;
    const def = wickCatalog[w.id];
    if (w.id === 'wick_all_in_ink' || def?.ruleModifiers?.allCardsScore === true) {
      hasCompanionSource = true;
      allowsAnyElement = true;
      continue;
    }
    const companionRules =
      def?.scoringRules?.filter((r) => r.dynamic?.kind === 'per_non_scoring_card') ?? [];
    if (w.id === 'wick_ash_kiln' && companionRules.length === 0) {
      hasCompanionSource = true;
      allowsAnyElement = true;
      continue;
    }
    if (companionRules.length > 0) {
      hasCompanionSource = true;
      for (let r = 0; r < companionRules.length; r++) {
        const cond = companionRules[r]!.condition;
        const ruleEls: ElementType[] = [];
        if (cond?.cardElements) ruleEls.push(...cond.cardElements);
        if (cond?.spellElements) ruleEls.push(...cond.spellElements);
        if (cond?.playedContainsElement !== undefined) ruleEls.push(cond.playedContainsElement);
        if (cond?.scoringContainsElement !== undefined) ruleEls.push(cond.scoringContainsElement);
        if (ruleEls.length === 0) {
          allowsAnyElement = true;
        } else {
          for (let e = 0; e < ruleEls.length; e++) {
            boundSet.add(ruleEls[e]!);
          }
        }
      }
    }
  }

  return {
    hasCompanionSource,
    allowsAnyElement,
    boundElements: [...boundSet],
  };
}

function matchesBuildHealthTarget(
  evalRes: ReturnType<typeof evaluateHand>,
  details: DerivedBuildTargetDetails | null,
  companionConstraint: CompanionDiscardConstraint,
): boolean {
  if (!details) {
    return evalRes.handType !== 'high_card';
  }
  if (details.rules.length > 0 && matchesAnyPreferredRule(evalRes, details.rules)) {
    return true;
  }
  if (
    details.profile.prefersCompanionDiscard &&
    evalRes.handType === 'high_card' &&
    evalRes.playedCards.length >= 3
  ) {
    if (companionConstraint.allowsAnyElement) {
      return true;
    }
    if (companionConstraint.boundElements.length > 0) {
      return companionConstraint.boundElements.some((el) => matchesBoundElement(evalRes, el));
    }
    return !companionConstraint.hasCompanionSource;
  }
  return false;
}

function abbreviateBuildHealthTargetLabel(targetHandLabel: string): string {
  const primary = targetHandLabel.split('·')[0] ?? targetHandLabel;
  switch (primary) {
    case '同元素':
      return '同素';
    case '三条系':
      return '三条';
    case '两对/融合':
      return '融合';
    case '两对/葫芦':
      return '两对';
    case '伴弃/两对':
    case '伴弃换牌':
      return '伴弃';
    case '大散牌':
      return '散牌';
    case '主力牌型':
      return '主力';
    default:
      return primary.length > 4 ? primary.slice(0, 4) : primary;
  }
}

function collectRequiredBuildBoundElements(
  details: DerivedBuildTargetDetails | null,
  companionConstraint: CompanionDiscardConstraint,
): readonly ElementType[] {
  if (!details) {
    return [];
  }
  if (details.rules.length > 0) {
    const required = new Set<ElementType>();
    for (let i = 0; i < details.rules.length; i++) {
      const rule = details.rules[i]!;
      const hasFusion = rule.fusionTypes !== undefined && rule.fusionTypes.length > 0;
      if (rule.boundElement === null && !hasFusion) {
        return [];
      }
      if (rule.boundElement !== null) {
        required.add(rule.boundElement);
      }
      if (hasFusion && rule.fusionTypes) {
        for (const ft of rule.fusionTypes) {
          const [a, b] = ft.split('_') as [ElementType, ElementType];
          if (a) required.add(a);
          if (b) required.add(b);
        }
      }
    }
    return [...required];
  }
  if (
    details.profile.prefersCompanionDiscard &&
    !companionConstraint.allowsAnyElement &&
    companionConstraint.boundElements.length > 0
  ) {
    return companionConstraint.boundElements;
  }
  return [];
}

function resolveEarlyWalkerDrawNote(walkerId: ShopPlayerSnapshot['walkerId']): string | null {
  if (walkerId === 'frost_wanderer') {
    return '注：寒江客每夜起手必摸 2 张霜牌，实际开局同素更稳';
  }
  if (walkerId === 'faceless_actor') {
    return '注：无面伶常规摸牌影牌权重 ×2';
  }
  return null;
}

/**
 * 全夜（N1–N20+）夜市「构筑成型度 & 动脑/乱按倍差实时看板」纯函数计算器：
 * - 100% 复用确定性 16 手 CRN 抽样器、`collectPreferredWickElements`、`collectCandidateIndexSets`、`evaluateHand`、`scoreHand`、`deriveBuildTargetDetails` 与 `computeBuildNearReadyCue`；
 * - 保持均匀 CRN 抽样与 `bossEveReadiness` 口径一致（不虚构寒江客全 16 手起手 2 霜），在 N1–N3 诚实呈现 1 牌听牌率与早期起步进度、N4+ 维持严格成型阈值；
 * - 同一 16 手同时计算「动脑最优出牌」与「乱按最高单张」含连放总分 `finalScore * (1 + extraCasts)`，零 RNG 副作用、全夜可用。
 */
export function computeShopDeckBuildHealth(
  state: Pick<ShopState, 'night'> &
    Partial<Pick<ShopState, 'allHandBaseMultBonus' | 'lampTier' | 'bossHpMult'>>,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ShopDeckBuildHealth | null {
  if (player.deck.length === 0) {
    return null;
  }

  const safeShopNight = Math.max(1, Math.floor(Number.isFinite(state.night) ? state.night : 1));
  const nightNumber = safeShopNight + 1;
  const isEarlyNight = safeShopNight <= 3;
  const isBossNight = BOSS_EVE_SPECS[nightNumber] !== undefined;
  const baseMultBonus =
    state.allHandBaseMultBonus !== undefined &&
    Number.isFinite(state.allHandBaseMultBonus) &&
    state.allHandBaseMultBonus > 0
      ? Math.floor(state.allHandBaseMultBonus)
      : 0;

  const evalOptions = collectHandEvalOptions(player.wicks, wickCatalog);
  const passiveMods = collectPassiveRuleModifiers(player.wicks, wickCatalog);
  const effectiveHandLimit = Math.max(
    4,
    Math.min(
      12,
      Math.floor(clampFinite(player.stats.handLimit, 8, 4, 12)) +
        Math.trunc(passiveMods.maxHandSizeDelta ?? 0),
    ),
  );
  const sampleHandSize = Math.min(player.deck.length, effectiveHandLimit);
  if (sampleHandSize <= 0) {
    return null;
  }

  const details =
    player.wicks.length > 0 ? deriveBuildTargetDetails(player.wicks, wickCatalog, SECTS) : null;
  const profile = details?.profile ?? null;
  const buildBadge = profile ? profile.summaryBadge : '通用成牌';
  const targetHandLabel = profile ? profile.targetLabel : '成牌';
  const companionConstraint = resolveCompanionDiscardConstraint(player.wicks, wickCatalog, SECTS);
  const preferredElements = collectPreferredWickElements(player.wicks, wickCatalog);
  const safeInkDrops = Math.max(0, Math.floor(clampFinite(player.inkDrops, 0, 0, 99999)));

  let totalSmartScore = 0;
  let totalMashScore = 0;
  let targetHitCount = 0;
  let madeHitCount = 0;
  let nearReadyCount = 0;

  for (let s = 0; s < BOSS_ESTIMATE_SAMPLE_COUNT; s++) {
    const drawnHand = drawDeterministicSampleHand(player.deck, sampleHandSize, s, nightNumber);
    const candidates = collectCandidateIndexSets(drawnHand, evalOptions, preferredElements);
    if (candidates.length === 0) {
      continue;
    }

    const formationCtx =
      player.walkerId === 'formation_master'
        ? {
            activeFormationNodes: s % 2 === 0 ? 3 : 2,
            enemiesInsideFormation: 1,
          }
        : undefined;

    let mashScore = 0;
    let bestScore = -1;
    let bestEvalRes: ReturnType<typeof evaluateHand> | null = null;
    let bestHitsTarget = false;

    for (let c = 0; c < candidates.length; c++) {
      const idxSet = candidates[c]!;
      const playedIndexSet = new Set<number>(idxSet);
      const playedCards: Card[] = [];
      const heldCards: Card[] = [];
      for (let hi = 0; hi < drawnHand.length; hi++) {
        if (playedIndexSet.has(hi)) playedCards.push(drawnHand[hi]!);
        else heldCards.push(drawnHand[hi]!);
      }
      const evalRes = evaluateHand(playedCards, evalOptions);
      const breakdown = scoreHand(evalRes, {
        wicks: player.wicks,
        wickCatalog,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
        handLevels: player.manualLevels,
        allHandBaseMultBonus: baseMultBonus,
        maxWickSlots: player.maxWickSlots,
        maxHandSize: effectiveHandLimit,
        heldCards,
        handSizeBeforeCast: drawnHand.length,
        totalDeckSize: player.deck.length,
        deckCards: player.deck,
        nightNumber,
        isBossNight,
        walkerId: player.walkerId,
        inkDrops: safeInkDrops,
        rng: new SeededRng(`build-health:${nightNumber}:${s}:${c}`),
        ...(formationCtx ?? {}),
      });
      const effectiveScore = breakdown.finalScore * (1 + Math.max(0, breakdown.extraCasts));
      if (c === 0) {
        mashScore = effectiveScore;
      }
      const hitsTarget = matchesBuildHealthTarget(evalRes, details, companionConstraint);
      if (
        effectiveScore > bestScore ||
        (effectiveScore === bestScore && hitsTarget && !bestHitsTarget)
      ) {
        bestScore = effectiveScore;
        bestEvalRes = evalRes;
        bestHitsTarget = hitsTarget;
      }
    }

    totalSmartScore += Math.max(0, bestScore);
    totalMashScore += Math.max(0, mashScore);
    if (bestEvalRes && bestEvalRes.handType !== 'high_card') {
      madeHitCount += 1;
    }
    const hitTarget =
      bestEvalRes !== null && matchesBuildHealthTarget(bestEvalRes, details, companionConstraint);
    if (hitTarget) {
      targetHitCount += 1;
    } else if (profile !== null && isEarlyNight) {
      const drawnCardSet = new Set<Card>(drawnHand);
      const drawPile = player.deck.filter((c) => !drawnCardSet.has(c));
      if (
        computeBuildNearReadyCue(drawnHand, player.wicks, wickCatalog, undefined, drawPile) !== null
      ) {
        nearReadyCount += 1;
      }
    }
  }

  const targetHitRatePct = Math.max(
    0,
    Math.min(100, Math.round((targetHitCount / BOSS_ESTIMATE_SAMPLE_COUNT) * 100)),
  );
  const madeHandRatePct = Math.max(
    0,
    Math.min(100, Math.round((madeHitCount / BOSS_ESTIMATE_SAMPLE_COUNT) * 100)),
  );
  const nearReadyRatePct =
    profile !== null && isEarlyNight
      ? Math.max(
          0,
          Math.min(
            100 - targetHitRatePct,
            Math.round((nearReadyCount / BOSS_ESTIMATE_SAMPLE_COUNT) * 100),
          ),
        )
      : undefined;
  const avgSmartScore = Math.round(totalSmartScore / BOSS_ESTIMATE_SAMPLE_COUNT);
  const avgMashScore = Math.round(totalMashScore / BOSS_ESTIMATE_SAMPLE_COUNT);
  const brainVsMashRatio = Number((avgSmartScore / Math.max(1, avgMashScore)).toFixed(1));

  const isZeroWickStarter = !profile && player.wicks.length === 0;
  const isEarlyLowHit = profile !== null && isEarlyNight && targetHitRatePct < 38;

  let healthTier: ShopDeckHealthTier =
    targetHitRatePct >= 65 ? 'strong' : targetHitRatePct >= 38 ? 'shaping' : 'scattered';
  let pillText = profile ? `${targetHandLabel}成型 ${targetHitRatePct}%` : `成牌率 ${targetHitRatePct}%`;
  let tierCn =
    healthTier === 'strong' ? '已成型' : healthTier === 'shaping' ? '塑形中' : '偏松散';
  const extraTooltipLines: string[] = [];

  if (isZeroWickStarter) {
    healthTier = 'shaping';
    pillText = '待定流派 · 选首芯';
    tierCn = '待定型';
  } else if (isEarlyLowHit) {
    const requiredBoundElements = collectRequiredBuildBoundElements(details, companionConstraint);
    const elementCounts = new Map<ElementType, number>();
    for (let i = 0; i < player.deck.length; i++) {
      const el = player.deck[i]!.element;
      elementCounts.set(el, (elementCounts.get(el) ?? 0) + 1);
    }
    const isViableEarlyDeck =
      madeHandRatePct >= 50 &&
      requiredBoundElements.every((el) => (elementCounts.get(el) ?? 0) >= 8);
    const effectiveNearRate = nearReadyRatePct ?? 0;
    const hasEarlyProgress =
      effectiveNearRate > 0
        ? targetHitRatePct + effectiveNearRate >= 25 || isViableEarlyDeck
        : isViableEarlyDeck;
    const shortTarget = abbreviateBuildHealthTargetLabel(targetHandLabel);

    if (hasEarlyProgress) {
      healthTier = 'shaping';
      tierCn = '起步中';
    } else {
      healthTier = 'scattered';
      tierCn = '偏松散';
    }

    if (effectiveNearRate > 0) {
      pillText = `${shortTarget} ${targetHitRatePct}% · 听牌 ${effectiveNearRate}%`;
    } else if (isViableEarlyDeck) {
      if (profile.targetHandTypes.includes('flush') && requiredBoundElements.length === 1) {
        const boundEl = requiredBoundElements[0]!;
        const boundCount = elementCounts.get(boundEl) ?? 0;
        pillText = `${shortTarget}起步 · ${ELEMENT_META[boundEl].name} ${boundCount}/${player.deck.length}`;
      } else {
        pillText = `${shortTarget}起步 ${targetHitRatePct}% · 待提纯`;
      }
    }

    extraTooltipLines.push(
      hasEarlyProgress
        ? `其中 1 牌听牌 ${nearReadyCount}/${BOSS_ESTIMATE_SAMPLE_COUNT} 手（${effectiveNearRate}%，前期属正常起步，染墨/调点/焚化即可快速拉高）`
        : `其中 1 牌听牌 ${nearReadyCount}/${BOSS_ESTIMATE_SAMPLE_COUNT} 手（${effectiveNearRate}%，当前牌库与流派核心错配，建议尽快染墨/焚化或调整灯芯）`,
    );
    const walkerDrawNote = resolveEarlyWalkerDrawNote(player.walkerId);
    if (walkerDrawNote !== null) {
      extraTooltipLines.push(walkerDrawNote);
    }
  }

  const ratioText = `主力均分 ${formatBuildHealthScore(avgSmartScore)} · 动脑 ${brainVsMashRatio.toFixed(1)}×`;

  const craftHint = isZeroWickStarter
    ? '先买首枚核心灯芯确立流派，再以焚化杂牌、染墨同色、调点连号与拓印核心牌抬高成型率'
    : !profile
      ? '先确立核心灯芯流派，再以焚化杂牌、染墨同色、调点连号与拓印核心牌抬高成型率'
      : profile.requiresFusion
        ? '保持双门元素均衡，焚化无关杂牌并拓印高点双色牌，可稳步抬高融合触发率'
        : profile.prefersCompanionDiscard
          ? '保留高点主牌与伴弃牌，配合焚化杂牌与拓印高收益牌可进一步放大动脑倍差'
          : targetHandLabel.includes('同元素')
            ? '优先染墨同色并焚化异色杂牌，可显著拉升同元素成型率与主力均分'
            : targetHandLabel.includes('顺子')
              ? '优先调点补齐中段连号缺口并焚化孤点杂牌，可显著抬高顺子成型率'
              : targetHandLabel.includes('三条')
                ? '优先拓印高点核心牌并调点叠同点，可快速提升三条系成型率与爆发'
                : '善用焚化杂牌、染墨、调点与拓印核心牌，可稳步抬升主力成型率与动脑倍差';

  const tooltipText = [
    `构筑方向：${buildBadge}（${tierCn}）`,
    `牌库 ${player.deck.length} 张 · 16 手确定性抽样命中「${targetHandLabel}」${targetHitCount}/${BOSS_ESTIMATE_SAMPLE_COUNT} 手（${targetHitRatePct}%，任意成牌率 ${madeHandRatePct}%）`,
    ...extraTooltipLines,
    `动脑主力均分 ${formatBuildHealthScore(avgSmartScore)} 对比 乱按单张均分 ${formatBuildHealthScore(avgMashScore)}（动脑强 ${brainVsMashRatio.toFixed(1)}×，含连放总分）`,
    `提纯建议：${craftHint}`,
  ].join('\n');

  return {
    buildBadge,
    targetHandLabel,
    targetHitRatePct,
    madeHandRatePct,
    ...(nearReadyRatePct !== undefined ? { nearReadyRatePct } : {}),
    avgSmartScore,
    avgMashScore,
    brainVsMashRatio,
    healthTier,
    pillText,
    ratioText,
    tooltipText,
  };
}

function resolveBuildHealthPreviewTag(action: BossEveReadinessPreviewAction): string {
  switch (action.kind) {
    case 'deck_service':
      switch (action.mode) {
        case 'dye':
          return '染墨预览';
        case 'incinerate':
          return '焚化预览';
        case 'tune_up':
        case 'tune_down':
          return '调点预览';
        case 'duplicate':
          return '拓印预览';
        case 'apply_seal':
          return '封蜡预览';
      }
    case 'buy_wick':
      return '购芯预览';
    case 'sell_wick':
      return '卖芯预览';
    case 'optimize_wick_order':
      return '调序预览';
    case 'pick_card':
    case 'pick_manual':
      return '开包预览';
    case 'buy_item':
      return '器物预览';
    case 'buy_weapon':
    case 'sell_weapon':
      return '兵刃预览';
  }
}

function summarizeWickSwapResonance(
  beforeWicks: readonly WickState[],
  afterWicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): string | undefined {
  const beforeCounts = countEquippedSects(beforeWicks, wickCatalog);
  const afterCounts = countEquippedSects(afterWicks, wickCatalog);
  const sectKeys: readonly SectType[] = ['ember', 'frost', 'thunder', 'shadow', 'misc'];
  const gained: string[] = [];
  const lost: string[] = [];

  for (let i = 0; i < sectKeys.length; i++) {
    const sect = sectKeys[i]!;
    const b = beforeCounts[sect];
    const a = afterCounts[sect];
    if (b === a) continue;
    const entry = SECTS[sect];
    const shortSect = entry.name.slice(0, 1);

    let highestBefore = 0;
    let highestAfter = 0;
    for (let t = 0; t < entry.tiers.length; t++) {
      const req = entry.tiers[t]!.requiredCount;
      if (b >= req) highestBefore = req;
      if (a >= req) highestAfter = req;
    }

    if (highestAfter > highestBefore) {
      gained.push(
        highestAfter >= 5 ? `满 ${highestAfter}${shortSect}质变` : `激活 ${highestAfter}${shortSect}`,
      );
    } else if (highestAfter < highestBefore) {
      lost.push(`失 ${highestBefore}${shortSect}`);
    }
  }

  const parts = [...gained, ...lost];
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function resolveBuildHealthDeltaTone(
  before: ShopDeckBuildHealth,
  after: ShopDeckBuildHealth,
  hitRateDeltaPct: number,
  smartScoreDelta: number,
  smartScoreDeltaPct: number,
  nearReadyDeltaPct: number = 0,
): 'upgrade' | 'downgrade' | 'neutral' {
  const sameTargetLabel = before.targetHandLabel === after.targetHandLabel;
  if (!sameTargetLabel) {
    if (smartScoreDelta > 0) return 'upgrade';
    if (smartScoreDelta < 0) return 'downgrade';
    return 'neutral';
  }
  if (
    (smartScoreDelta > 0 && hitRateDeltaPct >= 0) ||
    (hitRateDeltaPct > 0 && smartScoreDelta >= 0) ||
    smartScoreDeltaPct >= 3
  ) {
    return 'upgrade';
  }
  if (
    (smartScoreDelta < 0 && hitRateDeltaPct <= 0) ||
    (hitRateDeltaPct < 0 && smartScoreDelta <= 0) ||
    smartScoreDeltaPct <= -3
  ) {
    return 'downgrade';
  }
  if (smartScoreDelta > 0 || (smartScoreDelta === 0 && hitRateDeltaPct > 0)) {
    return 'upgrade';
  }
  if (smartScoreDelta < 0 || (smartScoreDelta === 0 && hitRateDeltaPct < 0)) {
    return 'downgrade';
  }
  if (smartScoreDelta === 0 && hitRateDeltaPct === 0 && nearReadyDeltaPct !== 0) {
    return nearReadyDeltaPct > 0 ? 'upgrade' : 'downgrade';
  }
  return 'neutral';
}

/**
 * 全夜悬停动作构筑成型度变动预览器（纯函数、无副作用、零 RNG 影响）：
 * - 复用 `projectShopPlayerForPreviewAction`（与 `shopEngine` 100% 比特级一致）；
 * - 满 5 芯槽悬停可装新灯芯时自动遍历 5 槽做「卖旧换新」最优替换对比（含双并蒂上限校验与真实换后门派共鸣增减）；
 * - `buy_weapon` / `sell_weapon` 不影响手牌计分直接返回 `null`；非法操作返回 `null`。
 */
export function previewShopDeckBuildHealthAction(
  state: ShopPreviewStateInput,
  player: ShopPlayerSnapshot,
  action: BossEveReadinessPreviewAction,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  itemCatalog: Readonly<Record<string, ShopItemDefinition>> = SHOP_ITEMS_BY_ID,
  baseHealth?: ShopDeckBuildHealth | null,
): ShopDeckBuildHealthDelta | null {
  if (action.kind === 'buy_weapon' || action.kind === 'sell_weapon') {
    return null;
  }
  if (action.kind === 'buy_item') {
    const itemDef = itemCatalog[action.itemId] ?? SHOP_ITEMS_BY_ID[action.itemId];
    if (!itemDef || (itemDef.statModifiers.handLimit ?? 0) === 0) {
      return null;
    }
  }

  const before =
    baseHealth !== undefined ? baseHealth : computeShopDeckBuildHealth(state, player, wickCatalog);
  if (!before) {
    return null;
  }

  const fmtSignedPct = (pct: number): string => (pct > 0 ? `+${pct}%` : `${pct}%`);
  const fmtScoreDeltaTag = (delta: number, pct: number): string => {
    if (pct !== 0) return fmtSignedPct(pct);
    if (delta > 0) return `+${formatBuildHealthScore(delta)}`;
    if (delta < 0) return `-${formatBuildHealthScore(Math.abs(delta))}`;
    return '0%';
  };

  // 满槽（5/5）悬停货架未持有灯芯：遍历全部可合法替换的槽位，给出最优换芯对比
  if (action.kind === 'buy_wick' && player.wicks.length >= player.maxWickSlots) {
    if (player.wicks.some((w) => w.id === action.slot.wickId)) {
      return null;
    }
    const def = wickCatalog[action.slot.wickId];
    if (
      def?.exclusiveWalkerIds !== undefined &&
      def.exclusiveWalkerIds.length > 0 &&
      !def.exclusiveWalkerIds.includes(player.walkerId)
    ) {
      return null;
    }
    const rawSecondary = action.slot.secondarySect ?? def?.secondarySect;
    const effectiveSecondary =
      rawSecondary !== undefined && rawSecondary !== action.slot.sect ? rawSecondary : undefined;
    const isCandidateTwin = effectiveSecondary !== undefined || action.slot.isTwin;
    const addedWick: WickState = {
      id: action.slot.wickId,
      sect: action.slot.sect,
      ...(effectiveSecondary !== undefined ? { secondarySect: effectiveSecondary } : {}),
      stacks: 0,
    };
    const externalPriceMult = resolveExternalPriceMult(undefined, state);
    const currentPriceMult = computeShopPriceMult(player, wickCatalog, externalPriceMult);
    const rawSlotPrice = Math.max(
      0,
      Math.round(Number.isFinite(action.slot.price) ? action.slot.price : 0),
    );
    const rawBasePrice =
      action.slot.basePrice !== undefined &&
      Number.isFinite(action.slot.basePrice) &&
      action.slot.basePrice > 0
        ? action.slot.basePrice
        : undefined;

    let bestCandidate: {
      readonly slotIndex: number;
      readonly removedWick: WickState;
      readonly nextWicks: readonly WickState[];
      readonly after: ShopDeckBuildHealth;
      readonly affordable: boolean;
      readonly shortfall: number;
    } | null = null;

    for (let idx = 0; idx < player.wicks.length; idx++) {
      const removed = player.wicks[idx]!;
      const remainingWicks = player.wicks.filter((_, i) => i !== idx);
      if (
        isCandidateTwin &&
        countTwinWicks(remainingWicks, wickCatalog) >=
          DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks
      ) {
        continue;
      }
      const nextPriceMult = computeShopPriceMult(
        { ...player, wicks: remainingWicks },
        wickCatalog,
        externalPriceMult,
      );
      let effectiveBuyPrice: number;
      if (nextPriceMult === currentPriceMult) {
        effectiveBuyPrice = rawSlotPrice;
      } else if (rawBasePrice !== undefined) {
        effectiveBuyPrice = applyPriceMultiplier(rawBasePrice, nextPriceMult);
      } else if (
        def?.price !== undefined &&
        Number.isFinite(def.price) &&
        def.price > 0 &&
        applyPriceMultiplier(def.price, currentPriceMult) === rawSlotPrice
      ) {
        effectiveBuyPrice = applyPriceMultiplier(def.price, nextPriceMult);
      } else if (currentPriceMult > 0 && rawSlotPrice > 0) {
        const inferredBase = Math.round(rawSlotPrice / currentPriceMult);
        effectiveBuyPrice = applyPriceMultiplier(inferredBase, nextPriceMult);
      } else {
        effectiveBuyPrice = rawSlotPrice;
      }
      const sellRefund = computeWickSellRefund(removed, wickCatalog).refund;
      const availableInk = player.inkDrops + sellRefund;
      const shortfall = Math.max(0, effectiveBuyPrice - availableInk);
      const affordable = shortfall === 0;
      const nextWicks: readonly WickState[] = [...remainingWicks, addedWick];
      const projectedPlayer: ShopPlayerSnapshot = {
        ...player,
        inkDrops: Math.max(0, availableInk - effectiveBuyPrice),
        wicks: nextWicks,
      };
      const after = computeShopDeckBuildHealth(state, projectedPlayer, wickCatalog);
      if (!after) continue;

      if (
        bestCandidate === null ||
        after.avgSmartScore > bestCandidate.after.avgSmartScore ||
        (after.avgSmartScore === bestCandidate.after.avgSmartScore &&
          after.targetHitRatePct > bestCandidate.after.targetHitRatePct) ||
        (after.avgSmartScore === bestCandidate.after.avgSmartScore &&
          after.targetHitRatePct === bestCandidate.after.targetHitRatePct &&
          affordable &&
          !bestCandidate.affordable)
      ) {
        bestCandidate = {
          slotIndex: idx,
          removedWick: removed,
          nextWicks,
          after,
          affordable,
          shortfall,
        };
      }
    }

    if (!bestCandidate) {
      return null;
    }

    const { after } = bestCandidate;
    const hitRateDeltaPct = after.targetHitRatePct - before.targetHitRatePct;
    const smartScoreDelta = after.avgSmartScore - before.avgSmartScore;
    const smartScoreDeltaPct =
      before.avgSmartScore > 0
        ? Math.round((smartScoreDelta / before.avgSmartScore) * 100)
        : after.avgSmartScore > 0
          ? 100
          : 0;
    const tone = resolveBuildHealthDeltaTone(
      before,
      after,
      hitRateDeltaPct,
      smartScoreDelta,
      smartScoreDeltaPct,
    );
    const slotNum = bestCandidate.slotIndex + 1;
    const targetName = wickCatalog[bestCandidate.removedWick.id]?.name ?? '灯芯';
    const swapResonanceNote = summarizeWickSwapResonance(
      player.wicks,
      bestCandidate.nextWicks,
      wickCatalog,
    );

    let previewText: string;
    if (tone === 'downgrade') {
      if (smartScoreDelta !== 0) {
        previewText = `全替均降 · 最佳替 #${slotNum} ${targetName} 仍 ${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)}`;
      } else if (hitRateDeltaPct < 0) {
        previewText = `全替均降 · 最佳替 #${slotNum} ${targetName} 成型 ${fmtSignedPct(hitRateDeltaPct)}`;
      } else {
        previewText = `全替均降 · 最佳替 #${slotNum} ${targetName}`;
      }
    } else if (smartScoreDelta !== 0) {
      previewText = `替 #${slotNum} ${targetName} → 均分 ${formatBuildHealthScore(before.avgSmartScore)}→${formatBuildHealthScore(after.avgSmartScore)} (${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)})`;
    } else if (hitRateDeltaPct !== 0) {
      previewText = `替 #${slotNum} ${targetName} → ${after.targetHandLabel} ${before.targetHitRatePct}%→${after.targetHitRatePct}% (${fmtSignedPct(hitRateDeltaPct)})`;
    } else {
      previewText = `替 #${slotNum} ${targetName} → 均分持平 (${formatBuildHealthScore(after.avgSmartScore)})`;
    }
    if (!bestCandidate.affordable) {
      previewText = `${previewText}（差 ${bestCandidate.shortfall} 墨）`;
    }

    return {
      actionKind: action.kind,
      before,
      after,
      hitRateDeltaPct,
      smartScoreDelta,
      smartScoreDeltaPct,
      tone,
      previewTag: '换芯对比',
      previewText,
      swapTargetSlotIndex: bestCandidate.slotIndex,
      swapTargetWickName: targetName,
      ...(swapResonanceNote !== undefined ? { swapResonanceNote } : {}),
    };
  }

  const projected = projectShopPlayerForPreviewAction(state, player, action, wickCatalog, itemCatalog);
  if (!projected) {
    return null;
  }

  const after = computeShopDeckBuildHealth(state, projected.projectedPlayer, wickCatalog);
  if (!after) {
    return null;
  }

  const hitRateDeltaPct = after.targetHitRatePct - before.targetHitRatePct;
  const nearReadyDeltaPct =
    before.nearReadyRatePct !== undefined && after.nearReadyRatePct !== undefined
      ? after.nearReadyRatePct - before.nearReadyRatePct
      : 0;
  const smartScoreDelta = after.avgSmartScore - before.avgSmartScore;
  const smartScoreDeltaPct =
    before.avgSmartScore > 0
      ? Math.round((smartScoreDelta / before.avgSmartScore) * 100)
      : after.avgSmartScore > 0
        ? 100
        : 0;

  const sameTargetLabel = before.targetHandLabel === after.targetHandLabel;
  const tone = resolveBuildHealthDeltaTone(
    before,
    after,
    hitRateDeltaPct,
    smartScoreDelta,
    smartScoreDeltaPct,
    nearReadyDeltaPct,
  );

  const previewTag = resolveBuildHealthPreviewTag(action);

  let previewText: string;
  const afterLeadLabel =
    after.nearReadyRatePct !== undefined && after.targetHitRatePct < 38
      ? after.pillText
      : `${after.targetHandLabel} ${after.targetHitRatePct}%`;
  if (!sameTargetLabel) {
    previewText = `${afterLeadLabel} · 均分 ${formatBuildHealthScore(before.avgSmartScore)}→${formatBuildHealthScore(after.avgSmartScore)} (${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)})（动脑 ${after.brainVsMashRatio.toFixed(1)}×）`;
  } else if (hitRateDeltaPct !== 0) {
    const scorePart =
      smartScoreDelta !== 0
        ? ` · 均分 ${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)}（动脑 ${after.brainVsMashRatio.toFixed(1)}×）`
        : ` · 动脑 ${after.brainVsMashRatio.toFixed(1)}×`;
    previewText = `${after.targetHandLabel} ${before.targetHitRatePct}%→${after.targetHitRatePct}% (${fmtSignedPct(hitRateDeltaPct)})${scorePart}`;
  } else if (nearReadyDeltaPct !== 0) {
    const scorePart =
      smartScoreDelta !== 0
        ? ` · 均分 ${formatBuildHealthScore(before.avgSmartScore)}→${formatBuildHealthScore(after.avgSmartScore)} (${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)})`
        : ` · 主力均分 ${formatBuildHealthScore(after.avgSmartScore)}`;
    previewText = `听牌 ${before.nearReadyRatePct}%→${after.nearReadyRatePct}% (${fmtSignedPct(nearReadyDeltaPct)})${scorePart}`;
  } else if (smartScoreDelta !== 0) {
    previewText = `主力均分 ${formatBuildHealthScore(before.avgSmartScore)}→${formatBuildHealthScore(after.avgSmartScore)} (${fmtScoreDeltaTag(smartScoreDelta, smartScoreDeltaPct)}) · ${afterLeadLabel}`;
  } else {
    previewText = `${afterLeadLabel} · 主力均分 ${formatBuildHealthScore(after.avgSmartScore)}（无显著变动）`;
  }

  return {
    actionKind: action.kind,
    before,
    after,
    hitRateDeltaPct,
    smartScoreDelta,
    smartScoreDeltaPct,
    tone,
    previewTag,
    previewText,
  };
}

/**
 * 常规夜秘籍卷轴与符牌包卡片级实战均分收益胶囊纯函数计算器：
 * - 对包内每个可选项用真实 `previewShopDeckBuildHealthAction` 投影当前牌库 + 灯芯的实战均分与成型率增减；
 * - 标出包内严格正向最优项（`★ 本包最优`）、次优正向项、零提升非主力陷阱项与稀释牌库降分项，零英文枚举泄漏。
 */
export function computePackChoicesBuildHealthImpacts(
  state: ShopPreviewStateInput,
  player: ShopPlayerSnapshot,
  input: PackChoicesBuildHealthInput,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  itemCatalog: Readonly<Record<string, ShopItemDefinition>> = SHOP_ITEMS_BY_ID,
  baseHealth?: ShopDeckBuildHealth | null,
): readonly (PackChoiceBuildHealthImpact | null)[] {
  const before =
    baseHealth !== undefined ? baseHealth : computeShopDeckBuildHealth(state, player, wickCatalog);
  const count = input.pack.choices.length;
  if (!before || count === 0) {
    return Array.from({ length: count }, () => null);
  }

  const deltas: (ShopDeckBuildHealthDelta | null)[] = [];
  const manualLevelsPerPick =
    input.kind === 'manual'
      ? Math.max(
          1,
          Math.floor(
            Number.isFinite(input.pack.levelsPerPick ?? 1) ? (input.pack.levelsPerPick ?? 1) : 1,
          ),
        )
      : 1;
  const manualBuildProfile =
    input.kind === 'manual' && player.wicks.length > 0
      ? deriveBuildTargetProfile(player.wicks, wickCatalog)
      : null;
  const coreManualTypes = manualBuildProfile
    ? new Set<HandType>(manualBuildProfile.targetHandTypes)
    : null;

  if (input.kind === 'manual') {
    for (let i = 0; i < count; i++) {
      const handType = input.pack.choices[i]!;
      deltas.push(
        previewShopDeckBuildHealthAction(
          state,
          player,
          { kind: 'pick_manual', handType, levelsPerPick: manualLevelsPerPick },
          wickCatalog,
          itemCatalog,
          before,
        ),
      );
    }
  } else {
    const deckAtCap = player.deck.length >= DECK_SERVICE_PRICING.maxDeckSize;
    const maxSameCopies = DECK_SERVICE_PRICING.maxCopiesPerRankElement;
    for (let i = 0; i < count; i++) {
      const card = input.pack.choices[i]!;
      const copyAtCap =
        countDeckSignatureCopies(player.deck, card.element, card.rank) >= maxSameCopies;
      if (deckAtCap || copyAtCap) {
        deltas.push(null);
        continue;
      }
      deltas.push(
        previewShopDeckBuildHealthAction(
          state,
          player,
          { kind: 'pick_card', card },
          wickCatalog,
          itemCatalog,
          before,
        ),
      );
    }
  }

  let bestIdx = -1;
  let bestSmartDelta = -Infinity;
  let bestHitDelta = -Infinity;
  for (let i = 0; i < deltas.length; i++) {
    const d = deltas[i];
    if (!d || d.tone !== 'upgrade') continue;
    if (!(d.smartScoreDelta > 0 || d.hitRateDeltaPct > 0)) continue;
    if (
      d.smartScoreDelta > bestSmartDelta ||
      (d.smartScoreDelta === bestSmartDelta && d.hitRateDeltaPct > bestHitDelta)
    ) {
      bestIdx = i;
      bestSmartDelta = d.smartScoreDelta;
      bestHitDelta = d.hitRateDeltaPct;
    }
  }

  const fmtPctOrAbs = (delta: ShopDeckBuildHealthDelta): string => {
    if (delta.smartScoreDeltaPct !== 0) {
      return delta.smartScoreDeltaPct > 0
        ? `+${delta.smartScoreDeltaPct}%`
        : `${delta.smartScoreDeltaPct}%`;
    }
    if (delta.smartScoreDelta > 0) {
      return `+${formatBuildHealthScore(delta.smartScoreDelta)}`;
    }
    if (delta.smartScoreDelta < 0) {
      return `-${formatBuildHealthScore(Math.abs(delta.smartScoreDelta))}`;
    }
    return '+0%';
  };

  const hasCoreBuild = player.wicks.length > 0;
  return deltas.map((delta, choiceIndex) => {
    if (!delta) return null;
    const isBestInPack = choiceIndex === bestIdx;
    const tone: PackChoiceHealthImpactTone = isBestInPack ? 'best' : delta.tone;
    let impactText: string;

    if (isBestInPack) {
      if (delta.smartScoreDelta > 0) {
        impactText =
          input.kind === 'manual'
            ? `★ 本包最优 · 实战均分 ${fmtPctOrAbs(delta)}`
            : `★ 本包最优 · 均分 ${fmtPctOrAbs(delta)}`;
      } else {
        impactText = `★ 本包最优 · 成型 +${delta.hitRateDeltaPct}%`;
      }
    } else if (delta.tone === 'upgrade') {
      if (delta.smartScoreDelta > 0) {
        impactText = `实战均分 ${fmtPctOrAbs(delta)}`;
      } else {
        impactText = `成型 +${delta.hitRateDeltaPct}%`;
      }
    } else if (delta.tone === 'downgrade') {
      if (input.kind === 'card') {
        if (delta.smartScoreDelta < 0) {
          impactText = `⚠ 稀释牌库 · 均分 ${fmtPctOrAbs(delta)}`;
        } else if (delta.hitRateDeltaPct < 0) {
          impactText = `⚠ 稀释牌库 · 成型 ${delta.hitRateDeltaPct}%`;
        } else {
          impactText = '⚠ 稀释牌库';
        }
      } else if (delta.smartScoreDelta < 0) {
        impactText = `实战均分 ${fmtPctOrAbs(delta)}`;
      } else {
        impactText = `成型 ${delta.hitRateDeltaPct}%`;
      }
    } else if (input.kind === 'manual') {
      const handType = input.pack.choices[choiceIndex]!;
      const resolvedBefore = resolveEffectiveManualLevel(handType, player.manualLevels);
      const nextOwnLv = Math.min(MAX_MANUAL_LEVEL, resolvedBefore.ownLevel + manualLevelsPerPick);
      const resolvedAfter = resolveEffectiveManualLevel(handType, {
        ...player.manualLevels,
        [handType]: nextOwnLv,
      });
      if (
        delta.smartScoreDelta === 0 &&
        delta.hitRateDeltaPct === 0 &&
        resolvedBefore.inheritedFrom !== null &&
        resolvedAfter.effectiveLevel === resolvedBefore.effectiveLevel
      ) {
        impactText =
          resolvedBefore.effectiveLevel >= MAX_MANUAL_LEVEL
            ? `已承满级 Lv.${MAX_MANUAL_LEVEL}`
            : '实战均分 +0%（未超继承）';
      } else if (
        delta.smartScoreDelta === 0 &&
        delta.hitRateDeltaPct === 0 &&
        coreManualTypes?.has(handType)
      ) {
        impactText = '实战均分 +0%（16手未出）';
      } else if (hasCoreBuild) {
        impactText = '实战均分 +0%（非主力）';
      } else {
        impactText = '实战均分 +0%';
      }
    } else {
      impactText = '实战均分 +0%';
    }

    const title = `${delta.previewTag}：${delta.previewText}\n${delta.after.tooltipText}`;
    return {
      choiceIndex,
      delta,
      isBestInPack,
      tone,
      impactText,
      title,
    };
  });
}

export type ShopDeckSealFilter = ActiveWaxSeal | 'none';

export type ShopDeckFilterDimension = 'element' | 'seal' | 'rank';

export interface ShopDeckFilterState {
  readonly element: ElementType | null;
  readonly seal: ShopDeckSealFilter | null;
  readonly rank: number | null;
}

export const SHOP_DECK_SEAL_FILTER_ORDER: readonly ShopDeckSealFilter[] = [
  'gold_wax',
  'cinnabar',
  'glaze',
  'ink_seal',
  'none',
];

export const SHOP_DECK_SEAL_SHORT_LABELS: Readonly<Record<ShopDeckSealFilter, string>> = {
  gold_wax: '金',
  cinnabar: '朱',
  glaze: '琉',
  ink_seal: '墨',
  none: '素',
};

export const SHOP_DECK_SEAL_FULL_LABELS: Readonly<Record<ShopDeckSealFilter, string>> = {
  gold_wax: WAX_SEALS.gold_wax.name,
  cinnabar: WAX_SEALS.cinnabar.name,
  glaze: WAX_SEALS.glaze.name,
  ink_seal: WAX_SEALS.ink_seal.name,
  none: '素纸',
};

/** 判断夜市牌组多维速筛（元素 / 蜡封 / 点数）是否至少开启了一项 */
export function hasActiveShopDeckFilter(filter: ShopDeckFilterState): boolean {
  return filter.element !== null || filter.seal !== null || filter.rank !== null;
}

/** 校验单张符牌是否满足当前夜市牌组多维速筛条件（非空维度按 AND 交集判定） */
export function matchesShopDeckCardFilter(
  card: Pick<Card, 'element' | 'seal' | 'rank'>,
  filter: ShopDeckFilterState,
): boolean {
  if (filter.element !== null && card.element !== filter.element) {
    return false;
  }
  if (filter.seal !== null && card.seal !== filter.seal) {
    return false;
  }
  if (filter.rank !== null && card.rank !== filter.rank) {
    return false;
  }
  return true;
}

/** 格式化夜市牌组多维速筛状态文案（纯中文零英文枚举；单点数筛选严格兼容既有文案口径） */
export function formatShopDeckFilterStatus(options: {
  readonly effective: ShopDeckFilterState;
  readonly pinned: ShopDeckFilterState;
  readonly hoveredDimension: ShopDeckFilterDimension | null;
  readonly matchedCount: number;
  readonly totalCards: number;
  readonly rankSummaryHint: string;
}): string {
  const { effective, pinned, hoveredDimension, matchedCount, totalCards, rankSummaryHint } = options;
  if (!hasActiveShopDeckFilter(effective)) {
    return rankSummaryHint ? `点数分布 · ${rankSummaryHint}` : '点数分布';
  }

  const isRankOnly =
    effective.element === null && effective.seal === null && effective.rank !== null;
  const isHoveringPinnedSame =
    (hoveredDimension === 'element' &&
      effective.element !== null &&
      pinned.element === effective.element) ||
    (hoveredDimension === 'seal' && effective.seal !== null && pinned.seal === effective.seal) ||
    (hoveredDimension === 'rank' && effective.rank !== null && pinned.rank === effective.rank);

  if (isRankOnly) {
    const r = effective.rank!;
    if (hoveredDimension === 'rank' && !isHoveringPinnedSame) {
      return `预览 ${r} 点（点击锁定）`;
    }
    return `已聚焦 ${r} 点（再点取消）`;
  }

  const parts: string[] = [];
  if (effective.element !== null) {
    parts.push(
      effective.seal !== null || effective.rank !== null
        ? ELEMENT_META[effective.element].name
        : `${ELEMENT_META[effective.element].name}系`,
    );
  }
  if (effective.seal !== null) {
    parts.push(SHOP_DECK_SEAL_FULL_LABELS[effective.seal]);
  }
  if (effective.rank !== null) {
    parts.push(`${effective.rank}点`);
  }
  const isMultiDim = parts.length >= 2;
  const label = parts.join('·');
  const countText = `${Math.max(0, matchedCount)}/${Math.max(0, totalCards)}张`;

  if (hoveredDimension !== null && !isHoveringPinnedSame) {
    return isMultiDim ? `预览 ${label}（${countText}）` : `预览 ${label}（${countText} · 点锁）`;
  }
  if (hoveredDimension !== null && isHoveringPinnedSame) {
    return `聚焦 ${label}（${countText} · 再点取消）`;
  }
  return isMultiDim ? `聚焦 ${label}（${countText}）` : `已聚焦 ${label}（${countText}）`;
}

export interface ShopShelfDeckSpotlight {
  readonly itemName: string;
  readonly category: 'wick' | 'card_pack';
  readonly matchedCardIds: readonly string[];
  readonly matchedCount: number;
  readonly totalCards: number;
  readonly targetLabel: string;
  readonly statusText: string;
  readonly tooltipText: string;
  readonly tone: 'synergy' | 'warn';
}

function isPositiveWickCardRule(rule: WickScoringRule): boolean {
  return (
    (rule.addChips ?? 0) > 0 ||
    (rule.addMult ?? 0) > 0 ||
    (rule.mulMult ?? 1) > 1 ||
    (rule.retriggerCard ?? 0) > 0 ||
    (rule.extraCasts ?? 0) > 0 ||
    rule.spellModifier !== undefined ||
    rule.dynamic !== undefined
  );
}

function formatCompactRankSetLabel(ranks: readonly number[]): string {
  const sorted = [...new Set(ranks)].filter((r) => r >= 1 && r <= 10).sort((a, b) => a - b);
  if (sorted.length === 0) return '特定点';
  if (sorted.length === 1) return `${sorted[0]}点`;
  const isContiguous = sorted.every((r, idx) => idx === 0 || r === sorted[idx - 1]! + 1);
  if (isContiguous && sorted.length >= 3) {
    return `${sorted[0]}–${sorted[sorted.length - 1]}点`;
  }
  return `${sorted.join('/')}点`;
}

function formatCompactRankSpanLabel(ranks: readonly number[]): string {
  const sorted = [...new Set(ranks)].filter((r) => r >= 1 && r <= 10).sort((a, b) => a - b);
  if (sorted.length === 0) return '特定点';
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    const last = spans[spans.length - 1];
    if (!last || r > last[1] + 1) {
      spans.push([r, r]);
    } else {
      last[1] = r;
    }
  }
  return `${spans.map(([lo, hi]) => (lo === hi ? `${lo}` : `${lo}–${hi}`)).join('/')}点`;
}

function resolveDominantElementsForCardPack(
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): readonly ElementType[] {
  const equippedCounts = countEquippedSects(player.wicks, wickCatalog);
  let maxWickElCount = 0;
  for (let i = 0; i < ELEMENTS.length; i++) {
    const el = ELEMENTS[i]!;
    if (equippedCounts[el] > maxWickElCount) {
      maxWickElCount = equippedCounts[el];
    }
  }
  if (maxWickElCount <= 0) {
    return [];
  }
  return ELEMENTS.filter((el) => equippedCounts[el] === maxWickElCount);
}

/**
 * 计算「夜市左栏货架 ↔ 中栏牌库实时悬停联动聚光」视图模型（100% 单源推导，零英文枚举）：
 * - 已售罄或非灯芯 / 符牌包返回 null；
 * - 灯芯按 特定蜡封强前置 → 双元素并蒂 → 单元素门派 → 杂家明确单源牌面条件 优先级聚光，
 *   对强前置蜡封灯芯在牌库 0 命中时切入 `tone: 'warn'` 提示先封蜡防买废；
 * - 符牌包按 `CARD_PACK_CATALOG` 真实 `packKind` / `guaranteedSeal` 聚光对应牌库结构，常规随机包返回 null。
 */
export function computeShopShelfDeckSpotlight(
  item: ShopShelfItem,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ShopShelfDeckSpotlight | null {
  if (item.sold) return null;
  if (item.category !== 'wick' && item.category !== 'card_pack') return null;

  const deck = player.deck;
  const totalCards = deck.length;

  if (item.category === 'wick') {
    const wickDef = wickCatalog[item.wickId];
    const rules = wickDef?.scoringRules ?? [];
    const positiveRules = rules.filter(isPositiveWickCardRule);
    const hasIndependentRuleModifier =
      wickDef?.ruleModifiers !== undefined && Object.keys(wickDef.ruleModifiers).length > 0;

    // 1. 显式依赖特定蜡封（或任意蜡封）的灯芯规则（如烙印→朱砂、青瓷脆→琉璃）
    const sealRuleSet = new Set<ActiveWaxSeal>();
    let sealRuleCount = 0;
    let anySealRuleCount = 0;
    for (let i = 0; i < positiveRules.length; i++) {
      const cond = positiveRules[i]!.condition;
      if (cond?.cardSeals && cond.cardSeals.length > 0) {
        sealRuleCount += 1;
        for (let s = 0; s < cond.cardSeals.length; s++) {
          sealRuleSet.add(cond.cardSeals[s]!);
        }
      } else if (cond?.cardHasSeal === true) {
        anySealRuleCount += 1;
      }
    }

    if (sealRuleSet.size > 0) {
      const orderedSeals = WAX_SEAL_ORDER.filter((s) => sealRuleSet.has(s));
      const matchedCardIds = deck
        .filter((card) => card.seal !== 'none' && sealRuleSet.has(card.seal))
        .map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const sealName = orderedSeals.map((s) => WAX_SEALS[s].name).join('/');
      const isStrictSealPrerequisite =
        positiveRules.length > 0 &&
        sealRuleCount === positiveRules.length &&
        !hasIndependentRuleModifier;
      const isWarn = matchedCount === 0 && isStrictSealPrerequisite;

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${sealName}蜡封牌`,
        statusText: isWarn
          ? `⚠ ${item.name}：0/${totalCards}张${sealName}（需封蜡）`
          : `货架·${item.name}：${matchedCount}/${totalCards}张${sealName}`,
        tooltipText: isWarn
          ? `注意：当前牌库尚无「${sealName}」蜡封牌（0/${totalCards} 张），购入「${item.name}」后暂时无法触发，需先在中栏为符牌施加「${sealName}」蜡封`
          : matchedCount > 0
            ? `货架「${item.name}」依赖「${sealName}」蜡封牌：当前牌库已命中 ${matchedCount}/${totalCards} 张，中栏已聚光对应符牌`
            : `货架「${item.name}」可与「${sealName}」蜡封牌联动：当前牌库尚无「${sealName}」蜡封牌（0/${totalCards} 张）`,
        tone: isWarn ? 'warn' : 'synergy',
      };
    }

    if (anySealRuleCount > 0) {
      const matchedCardIds = deck.filter((card) => card.seal !== 'none').map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const isStrictSealPrerequisite =
        positiveRules.length > 0 &&
        anySealRuleCount === positiveRules.length &&
        !hasIndependentRuleModifier;
      const isWarn = matchedCount === 0 && isStrictSealPrerequisite;

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: '蜡封符牌',
        statusText: isWarn
          ? `⚠ ${item.name}：0/${totalCards}张蜡封（需封蜡）`
          : `货架·${item.name}：${matchedCount}/${totalCards}张蜡封`,
        tooltipText: isWarn
          ? `注意：当前牌库尚无蜡封符牌（0/${totalCards} 张），购入「${item.name}」后需先在中栏为符牌施蜡才能触发`
          : `货架「${item.name}」依赖蜡封符牌：当前牌库已命中 ${matchedCount}/${totalCards} 张，中栏已聚光对应符牌`,
        tone: isWarn ? 'warn' : 'synergy',
      };
    }

    // 2. 双元素并蒂灯芯（主门与副门均为元素门派）
    const primarySect = item.sect;
    const rawSecondary = item.secondarySect ?? wickDef?.secondarySect;
    const secondarySect =
      rawSecondary !== undefined && rawSecondary !== primarySect ? rawSecondary : undefined;

    if (isElementSect(primarySect) && isElementSect(secondarySect)) {
      let c1 = 0;
      let c2 = 0;
      const matchedCardIds: string[] = [];
      for (let i = 0; i < deck.length; i++) {
        const card = deck[i]!;
        if (card.element === primarySect) {
          c1 += 1;
          matchedCardIds.push(card.id);
        } else if (card.element === secondarySect) {
          c2 += 1;
          matchedCardIds.push(card.id);
        }
      }
      const matchedCount = matchedCardIds.length;
      const el1 = ELEMENT_META[primarySect].name;
      const el2 = ELEMENT_META[secondarySect].name;

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${el1}/${el2}双系符牌`,
        statusText: `货架·${item.name}：${el1}/${el2}共${matchedCount}/${totalCards}张`,
        tooltipText: `并蒂双门「${item.name}」联动${el1}与${el2}符牌：当前牌库含${el1} ${c1} 张、${el2} ${c2} 张（共 ${matchedCount}/${totalCards} 张），中栏已聚光全部双系符牌`,
        tone: 'synergy',
      };
    }

    // 3. 显式单源牌面点数/奇偶条件优先于单元素门派兜底（如影门「暗针」定向增益 1–3 点、杂家「逆纸」定向增益奇数点）
    const paritySet = new Set<'odd' | 'even'>();
    const rankSet = new Set<number>();
    const cardElSet = new Set<ElementType>();
    let rankRuleCount = 0;
    let parityRuleCount = 0;
    for (let i = 0; i < positiveRules.length; i++) {
      const cond = positiveRules[i]!.condition;
      if (!cond) continue;
      if (cond.cardParity !== undefined) {
        parityRuleCount += 1;
        paritySet.add(cond.cardParity);
      }
      if (cond.cardRanks && cond.cardRanks.length > 0) {
        rankRuleCount += 1;
        for (let r = 0; r < cond.cardRanks.length; r++) {
          rankSet.add(cond.cardRanks[r]!);
        }
      }
      if (cond.cardElements && cond.cardElements.length > 0) {
        for (let e = 0; e < cond.cardElements.length; e++) {
          cardElSet.add(cond.cardElements[e]!);
        }
      }
    }

    if (rankSet.size > 0 && rankSet.size < 10) {
      const targetRanks = [...rankSet].sort((a, b) => a - b);
      const matchedCardIds = deck.filter((card) => rankSet.has(card.rank)).map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const rankLabel = formatCompactRankSetLabel(targetRanks);
      const isStrictRankPrerequisite =
        positiveRules.length > 0 &&
        rankRuleCount === positiveRules.length &&
        !hasIndependentRuleModifier;
      const isWarn = matchedCount === 0 && isStrictRankPrerequisite;
      const sectPrefix = isElementSect(primarySect) ? `属${SECTS[primarySect].name}且` : '';

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${rankLabel}符牌`,
        statusText: isWarn
          ? `⚠ ${item.name}：0/${totalCards}张${rankLabel}`
          : matchedCount === 0
            ? `货架·${item.name}：0/${totalCards}张${rankLabel}(余效仍发)`
            : `货架·${item.name}：${matchedCount}/${totalCards}张${rankLabel}`,
        tooltipText: isWarn
          ? `注意：「${item.name}」${sectPrefix}定向增益 ${rankLabel}成牌，当前牌库尚无 ${rankLabel}符牌（0/${totalCards} 张），购入后暂时无法触发`
          : matchedCount === 0
            ? `货架「${item.name}」${sectPrefix}含 ${rankLabel}成牌增益（当前牌库 0/${totalCards} 张），但仍可触发其余条件（如大牌型加成与门派共鸣）`
            : `货架「${item.name}」${sectPrefix}定向增益 ${rankLabel}成牌：当前牌库命中 ${matchedCount}/${totalCards} 张，中栏已聚光对应符牌`,
        tone: isWarn ? 'warn' : 'synergy',
      };
    }

    if (paritySet.size === 1) {
      const parity = paritySet.has('odd') ? 'odd' : 'even';
      const matchedCardIds = deck
        .filter((card) => (parity === 'odd' ? card.rank % 2 === 1 : card.rank % 2 === 0))
        .map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const parityShort = parity === 'odd' ? '奇数' : '偶数';
      const parityRanksText = parity === 'odd' ? '1/3/5/7/9' : '2/4/6/8/10';
      const isStrictParityPrerequisite =
        positiveRules.length > 0 &&
        parityRuleCount === positiveRules.length &&
        !hasIndependentRuleModifier;
      const isWarn = matchedCount === 0 && isStrictParityPrerequisite;
      const sectPrefix = isElementSect(primarySect) ? `属${SECTS[primarySect].name}且` : '';

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${parityShort}点牌`,
        statusText: isWarn
          ? `⚠ ${item.name}：0/${totalCards}张${parityShort}牌`
          : matchedCount === 0
            ? `货架·${item.name}：0/${totalCards}张${parityShort}(余效仍发)`
            : `货架·${item.name}：${matchedCount}/${totalCards}张${parityShort}牌`,
        tooltipText: isWarn
          ? `注意：当前牌库尚无${parityShort}点（${parityRanksText}）符牌（0/${totalCards} 张），购入「${item.name}」后暂时难以受益`
          : matchedCount === 0
            ? `货架「${item.name}」${sectPrefix}含${parityShort}点（${parityRanksText}）成牌增益（当前牌库 0/${totalCards} 张），但仍可触发其余条件`
            : `货架「${item.name}」增益${parityShort}点（${parityRanksText}）成牌：当前牌库含 ${matchedCount}/${totalCards} 张${parityShort}牌，中栏已聚光对应符牌`,
        tone: isWarn ? 'warn' : 'synergy',
      };
    }

    // 4. 单元素门派灯芯兜底
    if (isElementSect(primarySect)) {
      const matchedCardIds = deck
        .filter((card) => card.element === primarySect)
        .map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const elName = ELEMENT_META[primarySect].name;

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${elName}系符牌`,
        statusText: `货架·${item.name}：${matchedCount}/${totalCards}张${elName}牌`,
        tooltipText: `货架「${item.name}」属${SECTS[primarySect].name}：当前牌库含 ${matchedCount}/${totalCards} 张${elName}牌，中栏已聚光对应符牌`,
        tone: 'synergy',
      };
    }

    // 5. 杂家灯芯若含显式元素子集条件则聚光，纯通用规则返回 null
    if (cardElSet.size > 0 && cardElSet.size < ELEMENTS.length) {
      const orderedEls = ELEMENTS.filter((el) => cardElSet.has(el));
      const matchedCardIds = deck.filter((card) => cardElSet.has(card.element)).map((card) => card.id);
      const matchedCount = matchedCardIds.length;
      const elLabel = orderedEls.map((el) => ELEMENT_META[el].name).join('/');

      return {
        itemName: item.name,
        category: 'wick',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${elLabel}系符牌`,
        statusText: `货架·${item.name}：${matchedCount}/${totalCards}张${elLabel}牌`,
        tooltipText: `货架「${item.name}」定向增益${elLabel}符牌：当前牌库命中 ${matchedCount}/${totalCards} 张，中栏已聚光对应符牌`,
        tone: 'synergy',
      };
    }

    return null;
  }

  // 符牌包（card_pack）：严格依据 CARD_PACK_CATALOG 真实 packKind 与 guaranteedSeal 推导
  const packDef = item.packId ? CARD_PACKS_BY_ID[item.packId] : undefined;
  const packKind = item.packKind ?? packDef?.kind ?? 'standard';
  const guaranteedSeal = Boolean(
    item.guaranteedSeal ||
      packDef?.guaranteedSeal ||
      packKind === 'wax_sealed' ||
      packKind === 'imperial_treasury',
  );

  if (guaranteedSeal) {
    const matchedCardIds = deck.filter((card) => card.seal !== 'none').map((card) => card.id);
    const matchedCount = matchedCardIds.length;

    return {
      itemName: item.name,
      category: 'card_pack',
      matchedCardIds,
      matchedCount,
      totalCards,
      targetLabel: '已有蜡封牌',
      statusText: `货架·${item.name}：已有${matchedCount}/${totalCards}张蜡封`,
      tooltipText: `「${item.name}」必出带蜡封符牌（${item.offerCount} 选 ${item.pickCount}）：当前牌库已有 ${matchedCount}/${totalCards} 张蜡封牌，中栏已聚光全部已有蜡封牌`,
      tone: 'synergy',
    };
  }

  if (packKind === 'element_focused') {
    const dominantEls = resolveDominantElementsForCardPack(player, wickCatalog);
    if (dominantEls.length === 0) {
      // 无非杂家灯芯时 shopEngine 随机择一元素，避免给出虚假确定聚光
      return null;
    }
    if (dominantEls.length === 1) {
      const dominantEl = dominantEls[0]!;
      const elName = ELEMENT_META[dominantEl].name;
      const matchedCardIds = deck
        .filter((card) => card.element === dominantEl)
        .map((card) => card.id);
      const matchedCount = matchedCardIds.length;

      return {
        itemName: item.name,
        category: 'card_pack',
        matchedCardIds,
        matchedCount,
        totalCards,
        targetLabel: `${elName}系符牌`,
        statusText: `货架·${item.name}：已有${matchedCount}/${totalCards}张${elName}牌`,
        tooltipText: `「${item.name}」定向补强当前主元素符牌：当前牌库已有 ${matchedCount}/${totalCards} 张${elName}牌，开包可 ${item.offerCount} 选 ${item.pickCount} 提升同元素浓度`,
        tone: 'synergy',
      };
    }

    const elSet = new Set<ElementType>(dominantEls);
    const elLabels = dominantEls.map((el) => ELEMENT_META[el].name).join('/');
    const matchedCardIds = deck.filter((card) => elSet.has(card.element)).map((card) => card.id);
    const matchedCount = matchedCardIds.length;

    return {
      itemName: item.name,
      category: 'card_pack',
      matchedCardIds,
      matchedCount,
      totalCards,
      targetLabel: `${elLabels}并列候选牌`,
      statusText: `货架·${item.name}：${elLabels}择一(${matchedCount}张)`,
      tooltipText: `「${item.name}」在当前并列最多的元素门派（${elLabels}）中随机择一定向出牌：牌库相关符牌共 ${matchedCount}/${totalCards} 张`,
      tone: 'synergy',
    };
  }

  if (packKind === 'straight_scroll') {
    const analysis = analyzeStraightScrollWindows(deck, item.offerCount);
    if (analysis.isUniform || analysis.topWindows.length === 0) {
      return null;
    }
    const topRankSet = new Set<number>();
    for (let i = 0; i < analysis.topWindows.length; i++) {
      const start = analysis.topWindows[i]!.start;
      for (let offset = 0; offset < analysis.windowLen; offset++) {
        const r = start + offset;
        if (r >= 1 && r <= 10) {
          topRankSet.add(r);
        }
      }
    }
    if (topRankSet.size === 0 || topRankSet.size >= 10) {
      return null;
    }

    const targetRanks = [...topRankSet].sort((a, b) => a - b);
    const matchedCardIds = deck
      .filter((card) => topRankSet.has(card.rank))
      .map((card) => card.id);
    const matchedCount = matchedCardIds.length;
    const windowLabel = formatCompactRankSpanLabel(targetRanks);

    let statusText: string;
    if (matchedCount === 0) {
      const fullGap = `货架·${item.name}：高权缺口${windowLabel}(0张)`;
      const shortGap = `货架·${item.name}：缺口${windowLabel}(0张)`;
      statusText =
        fullGap.length <= 21
          ? fullGap
          : shortGap.length <= 21
            ? shortGap
            : `货架·${item.name}：高权缺口(0张)`;
    } else {
      const fullHit = `货架·${item.name}：高权${windowLabel}(${matchedCount}张)`;
      statusText =
        fullHit.length <= 21 ? fullHit : `货架·${item.name}：高权连段(${matchedCount}张)`;
    }

    return {
      itemName: item.name,
      category: 'card_pack',
      matchedCardIds,
      matchedCount,
      totalCards,
      targetLabel: `${windowLabel}连段牌`,
      statusText,
      tooltipText:
        matchedCount === 0
          ? `「${item.name}」按连号窗口权重出牌补顺子缺口：当前最高权重连段为 ${windowLabel}（牌库 0/${totalCards} 张），开包将优先补齐该缺口`
          : `「${item.name}」按连号窗口权重出牌补顺子缺口：当前最高权重连段为 ${windowLabel}（牌库已有 ${matchedCount}/${totalCards} 张），中栏已聚光对应连段符牌`,
      tone: 'synergy',
    };
  }

  if (packKind === 'heavy_rank') {
    const analysis = analyzeHeavyRankCandidates(deck, item.offerCount);
    if (
      analysis.isUniform ||
      analysis.candidateRanks.length === 0 ||
      analysis.candidateRanks.length > 3
    ) {
      return null;
    }

    const candidateSet = new Set(analysis.candidateRanks);
    const matchedCardIds = deck
      .filter((card) => candidateSet.has(card.rank))
      .map((card) => card.id);
    const matchedCount = matchedCardIds.length;
    const peakLabel = formatCompactRankSetLabel(analysis.candidateRanks);

    let statusText: string;
    if (analysis.candidateRanks.length === 1) {
      statusText = `货架·${item.name}：主点${analysis.candidateRanks[0]}共${matchedCount}/${totalCards}张`;
    } else {
      const fullMulti = `货架·${item.name}：候选${peakLabel}(${matchedCount}张)`;
      statusText =
        fullMulti.length <= 21
          ? fullMulti
          : `货架·${item.name}：候选${analysis.candidateRanks.length}点(${matchedCount}张)`;
    }

    return {
      itemName: item.name,
      category: 'card_pack',
      matchedCardIds,
      matchedCount,
      totalCards,
      targetLabel: '高频叠点牌',
      statusText,
      tooltipText: `「${item.name}」围绕当前最高未封顶点数出 ${item.offerCount} 张不同元素同点牌直推三条/葫芦（已自动排除满6份封顶点数）：当前候选 ${peakLabel}（共 ${matchedCount}/${totalCards} 张），中栏已聚光对应符牌`,
      tone: 'synergy',
    };
  }

  return null;
}

/**
 * 计算「右栏已装灯芯槽 ↔ 中栏牌库实时悬停联动聚光」视图模型：
 * 直接复用 `computeShopShelfDeckSpotlight` 单源推导，零重复逻辑，仅将文案前缀对齐为「已装· / 已装「...」」。
 */
export function computeEquippedWickDeckSpotlight(
  wick: WickState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): ShopShelfDeckSpotlight | null {
  const wickDef = wickCatalog[wick.id];
  const rawSecondary = wick.secondarySect ?? wickDef?.secondarySect;
  const effectiveSecondary =
    rawSecondary !== undefined && rawSecondary !== wick.sect ? rawSecondary : undefined;

  const syntheticItem: WickShelfItem = {
    slotIndex: -1,
    category: 'wick',
    id: `equipped_${wick.id}`,
    wickId: wick.id,
    name: wickDef?.name ?? '已装灯芯',
    sect: wick.sect,
    ...(effectiveSecondary !== undefined ? { secondarySect: effectiveSecondary } : {}),
    rarity: wickDef?.rarity ?? 'common',
    isTwin: effectiveSecondary !== undefined,
    basePrice: wickDef?.price ?? 0,
    price: wickDef?.price ?? 0,
    locked: false,
    sold: false,
    shortEffect: wickDef?.shortEffect ?? '',
  };

  const base = computeShopShelfDeckSpotlight(syntheticItem, player, wickCatalog);
  if (!base) return null;

  const statusText = base.statusText.startsWith('货架·')
    ? `已装·${base.statusText.slice('货架·'.length)}`
    : base.statusText.startsWith('⚠ ')
      ? `⚠ 已装·${base.statusText.slice('⚠ '.length)}`
      : `已装·${base.statusText}`;

  let tooltipText = base.tooltipText;
  if (tooltipText.startsWith('货架「')) {
    tooltipText = `已装「${tooltipText.slice('货架「'.length)}`;
  } else if (tooltipText.startsWith('并蒂双门「')) {
    tooltipText = `已装「${tooltipText.slice('并蒂双门「'.length)}`;
  } else if (tooltipText.startsWith(`注意：「${base.itemName}」`)) {
    tooltipText = `已装「${base.itemName}」${tooltipText.slice(`注意：「${base.itemName}」`.length)}`;
  } else if (tooltipText.startsWith('注意：')) {
    tooltipText = `已装「${base.itemName}」提示：${tooltipText.slice('注意：'.length)}`;
  } else if (!tooltipText.startsWith('已装「')) {
    tooltipText = `已装「${base.itemName}」：${tooltipText}`;
  }
  tooltipText = tooltipText
    .replace(`购入「${base.itemName}」后`, '')
    .replace('购入后', '');

  return {
    ...base,
    statusText,
    tooltipText,
  };
}

export interface ManualPackShelfHoverPreview {
  readonly packName: string;
  readonly offerCount: number;
  readonly pickCount: number;
  readonly levelsPerPick: number;
  readonly guaranteedAffinityCount: number;
  readonly eligibleHandTypes: readonly HandType[];
  readonly priorityHandTypes: readonly HandType[];
  readonly excludedHandTypes: readonly HandType[];
  readonly bannerText: string;
  readonly tooltipText: string;
}

const MANUAL_PREVIEW_HIGH_HAND_SET: ReadonlySet<HandType> = new Set<HandType>([
  'three_of_a_kind',
  'straight',
  'flush',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
]);

const MANUAL_PREVIEW_SECT_SIGNATURES: Readonly<Record<SectType, readonly HandType[]>> = {
  ember: ['high_card', 'two_pair'],
  frost: ['flush', 'straight_flush'],
  thunder: ['straight', 'straight_flush'],
  shadow: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
  misc: ['two_pair', 'full_house'],
};

const HAND_TYPE_ASC_INDEX: Readonly<Record<HandType, number>> = Object.fromEntries(
  HAND_TYPES_ASCENDING.map((ht, idx) => [ht, idx]),
) as Readonly<Record<HandType, number>>;

/** 与 `src/sim/shop/shopEngine.ts` `hasHighCardBuildAffinity` 保持 100% 一致 */
function hasManualHighCardBuildAffinity(
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): boolean {
  if ((player.manualLevels.high_card ?? 1) >= 2) {
    return true;
  }
  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickCatalog[wick.id];
    if (!def) continue;
    if (def.ruleModifiers?.allCardsScore) {
      return true;
    }
    if (def.scoringRules) {
      const hasMultiScoringPrimaryRule = def.scoringRules.some(
        (rule) =>
          (rule.condition?.minScoringCards ?? 0) >= 2 &&
          !rule.condition?.handTypes?.includes('high_card'),
      );
      for (let r = 0; r < def.scoringRules.length; r++) {
        const rule = def.scoringRules[r]!;
        const cond = rule.condition;
        if (rule.dynamic?.kind === 'per_non_scoring_card') {
          return true;
        }
        if (hasMultiScoringPrimaryRule) {
          continue;
        }
        if (cond?.handTypes?.includes('high_card')) {
          return true;
        }
        if (cond?.minNonScoringCards !== undefined && cond.minNonScoringCards > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

/** 与 `src/sim/shop/shopEngine.ts` `collectManualAffinityWeights` 保持 100% 一致 */
function collectManualAffinityWeightsForPreview(
  eligible: readonly HandType[],
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): Map<HandType, number> {
  const eligibleSet = new Set<HandType>(eligible);
  const weights = new Map<HandType, number>();
  const addWeight = (ht: HandType, delta: number): void => {
    if (!eligibleSet.has(ht) || delta <= 0) return;
    weights.set(ht, (weights.get(ht) ?? 0) + delta);
  };

  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickCatalog[wick.id];
    const isDualSectWick =
      (wick.secondarySect ?? def?.secondarySect) !== undefined &&
      (wick.secondarySect ?? def?.secondarySect) !== wick.sect;

    if (def?.scoringRules) {
      const hasMultiScoringPrimaryRule = def.scoringRules.some(
        (rule) =>
          (rule.condition?.minScoringCards ?? 0) >= 2 &&
          !rule.condition?.handTypes?.includes('high_card'),
      );
      const hasHighImpactHandRule = def.scoringRules.some(
        (rule) =>
          (rule.condition?.handTypes?.length ?? 0) > 0 &&
          ((rule.extraCasts ?? 0) > 0 || (rule.mulMult !== undefined && rule.mulMult > 1)),
      );
      for (let r = 0; r < def.scoringRules.length; r++) {
        const rule = def.scoringRules[r]!;
        const cond = rule.condition;
        if (cond?.handTypes) {
          const isConsolationPairRule =
            hasHighImpactHandRule &&
            cond.handTypes.length === 1 &&
            cond.handTypes[0] === 'pair' &&
            (rule.extraCasts ?? 0) === 0 &&
            (rule.mulMult === undefined || rule.mulMult <= 1);
          const isSecondaryHighCardBranch =
            hasMultiScoringPrimaryRule &&
            cond.handTypes.length === 1 &&
            cond.handTypes[0] === 'high_card';
          const baseRuleWeight =
            isConsolationPairRule || isSecondaryHighCardBranch
              ? 1
              : (rule.extraCasts ?? 0) > 0 || (rule.mulMult !== undefined && rule.mulMult > 1)
                ? 6
                : 5;
          for (let h = 0; h < cond.handTypes.length; h++) {
            const ht = cond.handTypes[h]!;
            const scaled =
              ht === 'five_of_a_kind' || ht === 'straight_flush'
                ? Math.min(2, baseRuleWeight)
                : ht === 'four_of_a_kind'
                  ? Math.min(3, baseRuleWeight)
                  : baseRuleWeight;
            addWeight(ht, scaled);
          }
        }
        if (cond?.requiresFusion || (cond?.fusionTypes && cond.fusionTypes.length > 0)) {
          const fusionWeight = isDualSectWick ? 6 : 4;
          addWeight('two_pair', fusionWeight);
          addWeight('full_house', fusionWeight);
        }
        if (
          rule.dynamic?.kind === 'per_non_scoring_card' ||
          (cond?.minNonScoringCards !== undefined &&
            cond.minNonScoringCards > 0 &&
            (!cond.handTypes || cond.handTypes.length === 0))
        ) {
          addWeight('high_card', 3);
          addWeight('three_of_a_kind', 3);
        }
      }
    }

    const mod = def?.ruleModifiers;
    if (mod) {
      if (mod.straightMinCards !== undefined || mod.straightMaxGap !== undefined) {
        addWeight('straight', 6);
        addWeight('straight_flush', 3);
      }
      if (mod.flushMinCards !== undefined) {
        addWeight('flush', 6);
        addWeight('straight_flush', 3);
      }
      if (mod.allowPairFusion) {
        addWeight('pair', 1);
        addWeight('two_pair', 6);
        addWeight('full_house', 4);
      }
      if (mod.allCardsScore) {
        addWeight('high_card', 3);
        addWeight('three_of_a_kind', 3);
      }
    }

    const sects: SectType[] = [wick.sect];
    const sec = wick.secondarySect ?? def?.secondarySect;
    if (sec && sec !== wick.sect) {
      sects.push(sec);
    }
    for (let s = 0; s < sects.length; s++) {
      const sectId = sects[s]!;
      const sectDef = SECTS[sectId];
      const sectHandTypes = new Set<HandType>();
      if (sectDef) {
        for (let t = 0; t < sectDef.tiers.length; t++) {
          const htb = sectDef.tiers[t]!.handTypeBonus;
          if (htb && htb.handTypes.length > 0) {
            for (let h = 0; h < htb.handTypes.length; h++) {
              sectHandTypes.add(htb.handTypes[h]!);
            }
          }
        }
      }
      if (sectHandTypes.size === 0) {
        const sigs = MANUAL_PREVIEW_SECT_SIGNATURES[sectId];
        for (let h = 0; h < sigs.length; h++) {
          sectHandTypes.add(sigs[h]!);
        }
      }
      for (const ht of sectHandTypes) {
        const baseSectWeight =
          ht === 'straight_flush' || ht === 'five_of_a_kind'
            ? 1
            : ht === 'four_of_a_kind'
              ? 2
              : 4;
        const weight = isDualSectWick ? Math.min(1, baseSectWeight) : baseSectWeight;
        addWeight(ht, weight);
      }
    }
  }

  let maxLevel = 1;
  for (let i = 0; i < eligible.length; i++) {
    const lv = player.manualLevels[eligible[i]!] ?? 1;
    if (lv > maxLevel) {
      maxLevel = lv;
    }
  }
  if (maxLevel > 1) {
    for (let i = 0; i < eligible.length; i++) {
      const ht = eligible[i]!;
      const lv = player.manualLevels[ht] ?? 1;
      if (lv === maxLevel) {
        addWeight(ht, (lv - 1) * 4);
      }
    }
  }

  return weights;
}

function formatCompactManualHandName(ht: HandType): string {
  return ht === 'straight_flush' ? '同顺' : HAND_BASE_STATS[ht].name;
}

/**
 * 预览「左栏秘籍卷轴 ↔ 右栏十牌型诀谱等级」实时候选与升阶范围（100% 对齐 `shopEngine.ts` 抽卷逻辑，零英文枚举）：
 * - 已售罄或非 `manual` 槽返回 `null`；
 * - 精准复刻 `highHandOnly`、`excludeHighCardUnlessBuild`、`guaranteedAffinityCount` 及可选 `night` 门控下的候选/亲和/排除牌型集合。
 */
export function previewManualPackShelfHover(
  item: ShopShelfItem,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  night?: number,
): ManualPackShelfHoverPreview | null {
  if (item.sold || item.category !== 'manual') {
    return null;
  }

  const packDef =
    (item.packId ? MANUAL_PACKS_BY_ID[item.packId] : undefined) ??
    (item.packKind ? MANUAL_PACK_CATALOG.find((p) => p.kind === item.packKind) : undefined) ??
    (item.id === 'shop_manual_pack'
      ? MANUAL_PACKS_BY_ID.manual_standard
      : MANUAL_PACKS_BY_ID[item.id]);

  const packName = item.name || packDef?.name || '秘籍卷轴';
  const offerCount = Math.max(1, Math.floor(item.offerCount ?? packDef?.offerCount ?? 3));
  const pickCount = Math.min(
    offerCount,
    Math.max(1, Math.floor(item.pickCount ?? packDef?.pickCount ?? 1)),
  );
  const levelsPerPick = Math.max(1, Math.floor(item.levelsPerPick ?? packDef?.levelsPerPick ?? 1));
  const guaranteedAffinityCount = Math.max(
    0,
    Math.min(offerCount, Math.floor(packDef?.guaranteedAffinityCount ?? 1)),
  );
  const highHandOnly = Boolean(packDef?.highHandOnly ?? item.packKind === 'high_hand');
  const excludeHighCardUnlessBuild = Boolean(packDef?.excludeHighCardUnlessBuild);

  const unmaxedAll = HAND_TYPES_ASCENDING.filter(
    (ht) => !isManualLevelMaxed(player.manualLevels, ht),
  );
  const maxedCount = HAND_TYPES_ASCENDING.length - unmaxedAll.length;
  if (unmaxedAll.length === 0) {
    return {
      packName,
      offerCount: 0,
      pickCount: 0,
      levelsPerPick,
      guaranteedAffinityCount: 0,
      eligibleHandTypes: [],
      priorityHandTypes: [],
      excludedHandTypes: HAND_TYPES_ASCENDING.slice(),
      bannerText: `预览「${packName}」：全部诀谱已满 Lv.${MAX_MANUAL_LEVEL}`,
      tooltipText: `「${packName}」无可研习牌型：全部 10 种诀谱已达研习上限 Lv.${MAX_MANUAL_LEVEL}`,
    };
  }

  let fiveOfAKindGated = false;
  let baseEligible: readonly HandType[] = unmaxedAll;
  if (night !== undefined) {
    const rankCounts = new Map<number, number>();
    let hasFiveSameRank = false;
    for (let i = 0; i < player.deck.length; i++) {
      const rank = player.deck[i]!.rank;
      const next = (rankCounts.get(rank) ?? 0) + 1;
      rankCounts.set(rank, next);
      if (next >= 5) {
        hasFiveSameRank = true;
      }
    }
    if (night < 10 && !hasFiveSameRank) {
      const withoutFive = unmaxedAll.filter((ht) => ht !== 'five_of_a_kind');
      if (withoutFive.length > 0) {
        fiveOfAKindGated = true;
        baseEligible = withoutFive;
      }
    }
  }

  const hasHighCardAffinity = hasManualHighCardBuildAffinity(player, wickCatalog);
  let preferredPool: readonly HandType[] = baseEligible;
  let fallbackPool: readonly HandType[] = [];
  if (highHandOnly) {
    preferredPool = baseEligible.filter((ht) => MANUAL_PREVIEW_HIGH_HAND_SET.has(ht));
    fallbackPool = baseEligible.filter((ht) => !MANUAL_PREVIEW_HIGH_HAND_SET.has(ht));
  } else if (excludeHighCardUnlessBuild && !hasHighCardAffinity) {
    preferredPool = baseEligible.filter((ht) => ht !== 'high_card');
    fallbackPool = baseEligible.filter((ht) => ht === 'high_card');
  }
  const primaryPool = preferredPool.length > 0 ? preferredPool : fallbackPool;
  const secondaryPool =
    preferredPool.length > 0 && preferredPool.length < offerCount ? fallbackPool : [];
  const eligibleHandTypes: readonly HandType[] =
    secondaryPool.length > 0 ? baseEligible : primaryPool;
  const usedPreferredFallback =
    (highHandOnly || (excludeHighCardUnlessBuild && !hasHighCardAffinity)) &&
    preferredPool.length < offerCount &&
    preferredPool.length < baseEligible.length;

  const effectiveOfferCount = Math.min(offerCount, eligibleHandTypes.length);
  const effectivePickCount = Math.min(pickCount, effectiveOfferCount);
  const effectiveGuaranteedCap = Math.min(guaranteedAffinityCount, effectiveOfferCount);

  const eligibleSet = new Set<HandType>(eligibleHandTypes);
  const excludedHandTypes = HAND_TYPES_ASCENDING.filter((ht) => !eligibleSet.has(ht));

  const affinityWeights = collectManualAffinityWeightsForPreview(
    eligibleHandTypes,
    player,
    wickCatalog,
  );
  const primaryAffinityCount = primaryPool.filter((ht) => (affinityWeights.get(ht) ?? 0) > 0).length;
  const secondaryAffinityCount = secondaryPool.filter(
    (ht) => (affinityWeights.get(ht) ?? 0) > 0,
  ).length;
  const secondarySlots = Math.max(0, effectiveOfferCount - primaryPool.length);
  const secondaryGetsAffinity =
    secondaryPool.length > 0 && secondarySlots > 0 && primaryAffinityCount < effectiveGuaranteedCap;
  const activeAffinityPool =
    secondaryPool.length === 0 || secondaryGetsAffinity ? eligibleHandTypes : primaryPool;
  const priorityHandTypes = activeAffinityPool
    .filter((ht) => (affinityWeights.get(ht) ?? 0) > 0)
    .sort((a, b) => {
      const weightDiff = (affinityWeights.get(b) ?? 0) - (affinityWeights.get(a) ?? 0);
      if (weightDiff !== 0) return weightDiff;
      return HAND_TYPE_ASC_INDEX[a] - HAND_TYPE_ASC_INDEX[b];
    });

  const effectiveGuaranteed =
    secondaryPool.length > 0
      ? Math.min(
          effectiveGuaranteedCap,
          primaryAffinityCount + Math.min(secondarySlots, secondaryAffinityCount),
        )
      : Math.min(effectiveGuaranteedCap, priorityHandTypes.length);
  const compactPriorityNames =
    priorityHandTypes.length <= 2
      ? priorityHandTypes.map(formatCompactManualHandName).join('/')
      : `${priorityHandTypes.slice(0, 2).map(formatCompactManualHandName).join('/')}等`;

  const bannerText =
    effectiveGuaranteed > 0
      ? `预览「${packName}」：${effectiveOfferCount}选${effectivePickCount}·+${levelsPerPick}级 · 保底${effectiveGuaranteed}亲和（${compactPriorityNames}）`
      : `预览「${packName}」：${effectiveOfferCount}选${effectivePickCount}·+${levelsPerPick}级 · 候选${eligibleHandTypes.length}种牌型`;

  const pickDesc =
    effectivePickCount >= 2 && levelsPerPick >= 2
      ? `双选且每本直升 +${levelsPerPick} 级`
      : effectivePickCount >= 2
        ? `任选 ${effectivePickCount} 本各升 +${levelsPerPick} 级`
        : levelsPerPick >= 2
          ? `任选 1 本直升 +${levelsPerPick} 级`
          : `任选 1 本升 +${levelsPerPick} 级`;

  const tooltipParts: string[] = [
    `「${packName}」从 ${eligibleHandTypes.length} 种候选牌型中抽出 ${effectiveOfferCount} 本不重复诀谱，${pickDesc}`,
  ];
  if (effectiveGuaranteed > 0) {
    const fullPriorityNames = priorityHandTypes.map((ht) => HAND_BASE_STATS[ht].name).join('、');
    tooltipParts.push(`保底 ${effectiveGuaranteed} 本构筑亲和诀谱（优先池：${fullPriorityNames}）`);
  } else {
    tooltipParts.push('当前无构筑亲和命中候选池，将从全部候选牌型随机抽取');
  }
  if (highHandOnly) {
    tooltipParts.push(
      usedPreferredFallback
        ? '未满级大牌不足，优先出完剩余大牌后以其他未满级牌型补足'
        : fiveOfAKindGated
          ? '仅含三条及以上大牌，排除散牌、对子、两对（五条需第 10 夜或牌库含 5 张同点解锁）'
          : '仅含三条及以上大牌，排除散牌、对子、两对',
    );
  } else if (excludeHighCardUnlessBuild) {
    if (!hasHighCardAffinity) {
      tooltipParts.push(
        usedPreferredFallback
          ? '未满级非散牌不足，优先出完后以未满级散牌补足'
          : fiveOfAKindGated
            ? '非散牌构筑时自动排除散牌（五条需第 10 夜或牌库含 5 张同点解锁）'
            : '非散牌构筑时自动排除散牌',
      );
    } else {
      tooltipParts.push(
        fiveOfAKindGated
          ? '已激活散牌构筑亲和，保留散牌入池（五条需第 10 夜或牌库含 5 张同点解锁）'
          : '已激活散牌构筑亲和，全 10 种牌型皆可入池',
      );
    }
  } else if (fiveOfAKindGated) {
    tooltipParts.push('第 10 夜或牌库集齐 5 张同点后解锁五条入池');
  } else if (maxedCount === 0) {
    tooltipParts.push('全 10 种牌型皆可入池');
  }
  if (maxedCount > 0) {
    tooltipParts.push(`已自动排除 ${maxedCount} 种满级（Lv.${MAX_MANUAL_LEVEL}）牌型并转推未满级副牌型`);
  }

  return {
    packName,
    offerCount: effectiveOfferCount,
    pickCount: effectivePickCount,
    levelsPerPick,
    guaranteedAffinityCount: effectiveGuaranteedCap,
    eligibleHandTypes,
    priorityHandTypes,
    excludedHandTypes,
    bannerText,
    tooltipText: tooltipParts.join('；'),
  };
}
