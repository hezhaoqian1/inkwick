import {
  BASE_PLAYER_STATS,
  CARD_PACKS_BY_ID,
  DECK_SERVICE_PRICING,
  DUAL_SECT_SHOP_CONFIG,
  ELEMENT_META,
  HAND_BASE_STATS,
  MANUAL_PACKS_BY_ID,
  PLAYER_STAT_BOUNDS,
  SECTS,
  SHOP_ITEMS_BY_ID,
  SHOP_WEAPON_SPECS_BY_ID,
  WALKERS_BY_ID,
  WAX_SEALS,
  WICKS_BY_ID,
  applyStatModifiers,
  deriveWickSynergyTag,
  formatWeaponTierStatSummary,
  type ShopItemDefinition,
  type StatModifierSet,
} from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import { countEquippedSects, countTwinWicks } from '../sim/cards/scoring';
import type { ActiveWaxSeal, WickDefinition, WickRarity } from '../sim/cards/types';
import {
  ELEMENTS,
  type Card,
  type ElementType,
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
  getAddCardPrice,
  getApplySealPrice,
  getDuplicateCardPrice,
  getDyeCardPrice,
  getIncineratePrice,
  getTuneCardRankPrice,
  getWeaponSellRefund,
  resolveExternalPriceMult,
  resolveMinDeckSize,
  tryAddOrMergeWeapon,
} from '../sim/shop/shopEngine';
import type {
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
import { deriveBuildTargetProfile } from './viewModels';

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
  /** 若该货架项与玩家现有灯芯/牌组存在核心机制互斥（如泼墨全收↔燃灰窑/墨封牌组），标记为 true */
  readonly hasConflict?: boolean;
  readonly ownedBadge?: string;
}

export interface ManualPackChoiceViewModel {
  readonly choiceIndex: number;
  readonly handType: HandType;
  readonly handName: string;
  readonly manualName: string;
  readonly description: string;
  readonly currentLevel: number;
  readonly nextLevel: number;
  readonly levelsPerPick?: number;
  readonly currentChips: number;
  readonly currentMult: number;
  readonly nextChips: number;
  readonly nextMult: number;
  readonly chipsPerLevel: number;
  readonly multPerLevel: number;
  readonly growthText: string;
  /** 该牌型是否命中当前已装灯芯/门派构筑的主力牌型 */
  readonly isBuildCore?: boolean;
  /** 命中的构筑短标（供悬停说明） */
  readonly buildBadge?: string;
}

export interface DeckOverviewViewModel {
  readonly totalCards: number;
  readonly sortedCards: readonly Card[];
  readonly elementCounts: Readonly<Record<ElementType, number>>;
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

  for (let i = 0; i < candidateSects.length; i++) {
    const sect = candidateSects[i]!;
    const sectEntry = SECTS[sect];
    const beforeCount = equippedCounts[sect];
    const afterCount = beforeCount + 1;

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
    detailNote,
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
    let ownedBadge: string | undefined;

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
        synergyMatched =
          !item.sold &&
          (preview.isMerge || Boolean(spec.affinitySects?.some((s) => equippedSects.has(s))));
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
        hasConflict = wickConflict;
        synergyTag =
          item.sold || alreadyEquipped
            ? fallbackTag
            : (preview.conflictBadgeLabel ?? preview.badgeLabel ?? fallbackTag);
        synergyMatched =
          !item.sold &&
          !alreadyEquipped &&
          !wickConflict &&
          (preview.unlockedTiers.length > 0 ||
            preview.sectDeltas.some((d) => d.beforeCount > 0) ||
            preview.instantDiscountNote !== null ||
            item.wickId === 'wick_night_peddler');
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
        synergyMatched = Boolean(
          itemDef?.affinitySects && itemDef.affinitySects.some((sect) => equippedSects.has(sect)),
        );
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
        synergyMatched = Boolean(
          affinitySects &&
            affinitySects.length >= 1 &&
            affinitySects.length <= 4 &&
            affinitySects.some((sect) => equippedSects.has(sect)),
        );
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
        if (affinitySects && affinitySects.length >= 1 && affinitySects.length <= 4) {
          synergyMatched = affinitySects.some((sect) => equippedSects.has(sect));
        } else if (packKind === 'sect_codex') {
          synergyMatched = player.wicks.length >= 1;
        } else {
          synergyMatched = false;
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
      ...(ownedBadge !== undefined ? { ownedBadge } : {}),
    };
  });
}

/**
 * 构建秘籍卷轴浮层展示数据（100% 纯中文牌型名与实时等级数值跃迁，支持多选与多级直冲，
 * 并基于 `deriveBuildTargetProfile(wicks)` 标出当前构筑主力牌型）。
 */
export function buildManualPackChoicesViewModel(
  pending: PendingManualPack,
  manualLevels: Readonly<Partial<ManualLevelMap>>,
  wicks?: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): readonly ManualPackChoiceViewModel[] {
  const levelsPerPick = Math.max(1, Math.floor(pending.levelsPerPick ?? 1));
  const buildProfile =
    wicks && wicks.length > 0 ? deriveBuildTargetProfile(wicks, wickCatalog) : null;
  const coreHandSet = buildProfile ? new Set(buildProfile.targetHandTypes) : null;

  return pending.choices.map((handType, choiceIndex) => {
    const base = HAND_BASE_STATS[handType];
    const currentLevel = Math.max(1, Math.floor(manualLevels[handType] ?? 1));
    const nextLevel = currentLevel + levelsPerPick;
    const currentChips = base.baseChips + (currentLevel - 1) * base.chipsPerLevel;
    const currentMult = base.baseMult + (currentLevel - 1) * base.multPerLevel;
    const deltaChips = base.chipsPerLevel * levelsPerPick;
    const deltaMult = base.multPerLevel * levelsPerPick;
    const nextChips = currentChips + deltaChips;
    const nextMult = currentMult + deltaMult;
    const growthText =
      levelsPerPick > 1
        ? `+${deltaChips} 筹码 / +${deltaMult} 倍率（+${levelsPerPick} 级）`
        : `+${deltaChips} 筹码 / +${deltaMult} 倍率`;
    const isBuildCore = Boolean(coreHandSet?.has(handType));

    return {
      choiceIndex,
      handType,
      handName: base.name,
      manualName: base.manualName,
      description: base.description,
      currentLevel,
      nextLevel,
      levelsPerPick,
      currentChips,
      currentMult,
      nextChips,
      nextMult,
      chipsPerLevel: base.chipsPerLevel,
      multPerLevel: base.multPerLevel,
      growthText,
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
    const sig = `${card.element}:${card.rank}`;
    cardCopyCounts[sig] = (cardCopyCounts[sig] ?? 0) + 1;
    if (card.seal === 'none') {
      unsealedCount += 1;
    } else {
      sealCounts[card.seal] += 1;
    }
  }

  const sortedCards = [...player.deck].sort((a, b) => {
    const elDiff = ELEMENT_RANK_ORDER[a.element] - ELEMENT_RANK_ORDER[b.element];
    if (elDiff !== 0) return elDiff;
    if (b.rank !== a.rank) return b.rank - a.rank;
    return a.id.localeCompare(b.id);
  });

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
  const armorDrPct = Math.round(computeHyperbolicArmorReduction(stats.armor) * 100);
  const dodgePct = Math.round(stats.dodge * 100);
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
      valueText: `${stats.hpRegen >= 0 ? '+' : ''}${Number(stats.hpRegen.toFixed(1))}/s`,
      tone:
        stats.hpRegen > BASE_PLAYER_STATS.hpRegen
          ? 'positive'
          : stats.hpRegen < BASE_PLAYER_STATS.hpRegen
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'armor',
      label: '护甲',
      valueText:
        stats.armor > 0
          ? `${Math.round(stats.armor)} (减伤${armorDrPct}%)`
          : stats.armor < 0
            ? `${Math.round(stats.armor)} (承伤+${Math.round(Math.min(1, Math.abs(stats.armor) / 15) * 100)}%)`
            : `${Math.round(stats.armor)}`,
      tone:
        stats.armor > BASE_PLAYER_STATS.armor
          ? 'positive'
          : stats.armor < BASE_PLAYER_STATS.armor
            ? 'negative'
            : 'neutral',
    },
    {
      key: 'dodge',
      label: '闪避',
      valueText: stats.dodge >= 0.6 ? `${dodgePct}% (顶)` : `${dodgePct}%`,
      tone: stats.dodge >= 0.6 ? 'capped' : stats.dodge > BASE_PLAYER_STATS.dodge ? 'positive' : 'neutral',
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

export interface FirstShopGuidance {
  readonly stage: FirstShopGuideStage;
  readonly completed: boolean;
  readonly wickDone: boolean;
  readonly powerDone: boolean;
  readonly readyForNight2: boolean;
  readonly stepLabel: string;
  readonly hintText: string;
  readonly deckColHint: string;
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
      hintText: '当前余墨已妥善整备（留满 25 墨可吃战后利息），点右上角「继续出战：第 2 夜 →」！',
      deckColHint,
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
        ? `已装首枚灯芯（右栏可拖拽调顺位）！左栏同名兵刃可合成 T${chosen.mergePreviewTier}，也可留满 25 墨吃战后利息`
        : chosen.item.category === 'wick'
          ? chosen.synergyMatched
            ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！左栏带「荐」灯芯可凑同门共鸣，也可留满 25 墨吃息'
            : '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添左栏带「荐」标的灯芯扩充联动，或留满 25 墨吃息'
          : chosen.item.category === 'manual' || chosen.item.category === 'card_pack'
            ? '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可购左栏带「荐」标的秘籍/符牌包强化构筑，或留满 25 墨吃息'
            : '已装首枚灯芯（右栏可拖拽左→右调触发顺位）！余墨可再添 1 件带「荐」标的兵刃/器物，或留满 25 墨吃息';

    return {
      stage: 'buy_power',
      completed: false,
      wickDone: true,
      powerDone: false,
      readyForNight2: false,
      stepLabel: '初入夜市 · 2/3',
      hintText,
      deckColHint,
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
    recommendedSlotIndices: [],
    recommendedBadgeBySlot: {},
    highlightNextBtn: true,
  };
}
