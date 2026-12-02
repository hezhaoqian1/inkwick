import {
  CARD_PACK_CATALOG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  ELEMENT_ORDER,
  FUSION_META,
  FUSION_ORDER,
  HAND_BASE_STATS,
  M1_WICKS,
  MANUAL_PACK_CATALOG,
  SECTS,
  SECT_LIST,
  SHOP_ITEMS,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  STARTER_DECKS_BY_ID,
  WALKERS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS,
  WICKS_BY_ID,
  deriveWickSynergyTag,
  formatWeaponTierStatSummary,
  resolveFusionType,
  type CardPackDefinition,
  type ElementMeta,
  type FusionMeta,
  type ManualPackDefinition,
  type SectCatalogEntry,
  type ShopItemDefinition,
  type WaxSealDefinition,
  type WeaponShopSpec,
  type WeaponTierStatSummary,
} from '../data';
import { resolveHandSpellModifiers } from '../sim/cards/scoring';
import type { WickDefinition, WickRarity } from '../sim/cards/types';
import {
  HAND_TYPES_ASCENDING,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type SectType,
  type WalkerId,
  type WeaponTier,
} from '../sim/contracts';
import {
  ACHIEVEMENTS,
  MAX_LAMP_TIER,
  type AchievementCategory,
  type AchievementDefinition,
  type LifetimeStats,
} from '../sim/meta';
import { UI_THEME } from './styles';

export type CodexTabId =
  | 'hands'
  | 'elements'
  | 'sects_seals'
  | 'wicks'
  | 'market'
  | 'achievements';
export type WickCodexPoolFilter = 'all' | 'm1' | 'dual';
export type WickCodexSectFilter = 'all' | SectType;
export type MarketCodexSection = 'all' | 'items' | 'weapons' | 'packs' | 'manuals';
export type MarketItemRarityFilter = 'all' | WickRarity;
export type AchievementCodexCategoryFilter = 'all' | AchievementCategory;

export interface CodexMiniCard {
  readonly element: ElementType;
  readonly rank: number;
  readonly isScoring: boolean;
}

export interface HandCodexEntry {
  readonly handType: HandType;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly scoringCardCount: number;
  readonly level: number;
  readonly currentChips: number;
  readonly currentMult: number;
  readonly chipsPerLevel: number;
  readonly multPerLevel: number;
  readonly handPowerMult: number;
  readonly handPowerBadgeText: string;
  readonly spellFeelBadgeText: string;
  readonly manualName: string;
  readonly manualPrice: number;
  readonly nextLevelGrowthText: string;
  readonly exampleCards: readonly CodexMiniCard[];
}

export interface FusionCodexEntry extends FusionMeta {
  readonly elementNames: readonly [string, string];
  readonly exclusiveDualWickName: string | null;
}

export interface ElementAndFusionCodex {
  readonly elements: readonly ElementMeta[];
  readonly fusions: readonly FusionCodexEntry[];
  readonly fusionRuleSummary: string;
}

export interface SectAndSealCodex {
  readonly sects: readonly SectCatalogEntry[];
  readonly dualSectRuleSummary: string;
  readonly seals: readonly WaxSealDefinition[];
}

export interface WickCodexEntry {
  readonly wick: WickDefinition;
  readonly unlocked: boolean;
  readonly primarySectName: string;
  readonly secondarySectName: string | null;
  readonly rarityLabel: string;
  readonly synergyTag: string;
}

export interface WickCodexResult {
  readonly entries: readonly WickCodexEntry[];
  readonly totalWicks: number;
  readonly unlockedTotal: number;
  readonly m1Count: number;
  readonly dualCount: number;
}

export interface ItemCodexEntry {
  readonly item: ShopItemDefinition;
  readonly rarityLabel: string;
  readonly accentColor: string;
  readonly isLegendary: boolean;
  readonly minNightLabel: string;
  readonly limitLabel: string;
  readonly affinitySectNames: readonly string[];
}

export interface WeaponCodexEntry {
  readonly spec: WeaponShopSpec;
  readonly affinitySectNames: readonly string[];
  readonly tiers: readonly WeaponTierStatSummary[];
}

export interface CardPackCodexEntry {
  readonly pack: CardPackDefinition;
  readonly rarityLabel: string;
  readonly accentColor: string;
  readonly isLegendary: boolean;
  readonly minNightLabel: string;
  readonly pickSummary: string;
  readonly affinitySectNames: readonly string[];
}

export interface ManualPackCodexEntry {
  readonly pack: ManualPackDefinition;
  readonly rarityLabel: string;
  readonly accentColor: string;
  readonly isLegendary: boolean;
  readonly minNightLabel: string;
  readonly pickSummary: string;
  readonly restrictionBadge: string | null;
  readonly affinitySectNames: readonly string[];
}

export interface NightMarketCodexResult {
  readonly items: readonly ItemCodexEntry[];
  readonly weapons: readonly WeaponCodexEntry[];
  readonly cardPacks: readonly CardPackCodexEntry[];
  readonly manualPacks: readonly ManualPackCodexEntry[];
  readonly totalItems: number;
  readonly totalWeapons: number;
  readonly totalCardPacks: number;
  readonly totalManualPacks: number;
  readonly totalEntries: number;
  readonly matchedCount: number;
  readonly phaseSummaryText: string;
}

const HAND_SCORING_CARD_COUNT: Readonly<Record<HandType, number>> = {
  high_card: 1,
  pair: 2,
  two_pair: 4,
  three_of_a_kind: 3,
  flush: 5,
  straight: 5,
  full_house: 5,
  four_of_a_kind: 4,
  straight_flush: 5,
  five_of_a_kind: 5,
};

const HAND_EXAMPLE_CARDS: Readonly<Record<HandType, readonly CodexMiniCard[]>> = {
  high_card: [
    { element: 'ember', rank: 9, isScoring: true },
    { element: 'frost', rank: 4, isScoring: false },
    { element: 'shadow', rank: 2, isScoring: false },
  ],
  pair: [
    { element: 'ember', rank: 7, isScoring: true },
    { element: 'frost', rank: 7, isScoring: true },
    { element: 'shadow', rank: 3, isScoring: false },
  ],
  two_pair: [
    { element: 'ember', rank: 8, isScoring: true },
    { element: 'ember', rank: 8, isScoring: true },
    { element: 'frost', rank: 5, isScoring: true },
    { element: 'frost', rank: 5, isScoring: true },
  ],
  three_of_a_kind: [
    { element: 'thunder', rank: 6, isScoring: true },
    { element: 'thunder', rank: 6, isScoring: true },
    { element: 'ember', rank: 6, isScoring: true },
  ],
  flush: [
    { element: 'frost', rank: 2, isScoring: true },
    { element: 'frost', rank: 4, isScoring: true },
    { element: 'frost', rank: 6, isScoring: true },
    { element: 'frost', rank: 8, isScoring: true },
    { element: 'frost', rank: 10, isScoring: true },
  ],
  straight: [
    { element: 'ember', rank: 4, isScoring: true },
    { element: 'ember', rank: 5, isScoring: true },
    { element: 'thunder', rank: 6, isScoring: true },
    { element: 'thunder', rank: 7, isScoring: true },
    { element: 'shadow', rank: 8, isScoring: true },
  ],
  full_house: [
    { element: 'thunder', rank: 9, isScoring: true },
    { element: 'thunder', rank: 9, isScoring: true },
    { element: 'thunder', rank: 9, isScoring: true },
    { element: 'shadow', rank: 4, isScoring: true },
    { element: 'shadow', rank: 4, isScoring: true },
  ],
  four_of_a_kind: [
    { element: 'ember', rank: 10, isScoring: true },
    { element: 'frost', rank: 10, isScoring: true },
    { element: 'thunder', rank: 10, isScoring: true },
    { element: 'shadow', rank: 10, isScoring: true },
  ],
  straight_flush: [
    { element: 'ember', rank: 5, isScoring: true },
    { element: 'ember', rank: 6, isScoring: true },
    { element: 'ember', rank: 7, isScoring: true },
    { element: 'ember', rank: 8, isScoring: true },
    { element: 'ember', rank: 9, isScoring: true },
  ],
  five_of_a_kind: [
    { element: 'shadow', rank: 8, isScoring: true },
    { element: 'shadow', rank: 8, isScoring: true },
    { element: 'shadow', rank: 8, isScoring: true },
    { element: 'ember', rank: 8, isScoring: true },
    { element: 'ember', rank: 8, isScoring: true },
  ],
};

const RARITY_CN: Readonly<Record<WickRarity, string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

const MARKET_RARITY_ACCENT: Readonly<Record<WickRarity, string>> = {
  common: '#7A8E96',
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

const WEAPON_TIERS: readonly WeaponTier[] = [1, 2, 3, 4];

const MARKET_PHASE_SUMMARY_TEXT =
  '夜市货架分三阶解锁：初夜货架（第 1–6 夜，凡/良品为主，第 5 夜初现珍品）→ 中夜秘市（第 7–13 夜，第 9 夜起现绝品）→ 终夜藏珍（第 14–20 夜，珍/绝品高率现世）。';

function formatMinNightLabel(minNight?: number): string {
  const n = minNight ?? 1;
  return n <= 1 ? '第 1 夜起' : `第 ${n} 夜起`;
}

function formatItemLimitLabel(maxOwned?: number): string {
  if (maxOwned === 1) return '唯一持有';
  if (maxOwned !== undefined) return `限持 ${maxOwned} 件`;
  return '不限件数';
}

function formatAffinitySectNames(affinitySects?: readonly SectType[]): readonly string[] {
  if (!affinitySects || affinitySects.length === 0) return [];
  const unique = new Set(affinitySects);
  if (unique.size >= 5) return ['全门派'];
  return [...unique].map((sect) => SECTS[sect].name);
}

/** 1. 构建 10 种牌型与诀谱图鉴条目（按从低到高严格排序并叠加当前诀谱等级） */
export function buildHandCodexEntries(
  manualLevels?: Readonly<Partial<ManualLevelMap>>,
): readonly HandCodexEntry[] {
  return HAND_TYPES_ASCENDING.map((handType) => {
    const base = HAND_BASE_STATS[handType];
    const level = Math.max(1, Math.floor(manualLevels?.[handType] ?? 1));
    const currentChips = base.baseChips + (level - 1) * base.chipsPerLevel;
    const currentMult = base.baseMult + (level - 1) * base.multPerLevel;
    const powerNumStr =
      base.handPowerMult === Math.floor(base.handPowerMult)
        ? base.handPowerMult.toFixed(1)
        : String(Number(base.handPowerMult.toFixed(2)));
    const handPowerBadgeText =
      handType === 'high_card'
        ? `威能 1张×${powerNumStr}→5张×1.0`
        : `威能 ×${powerNumStr}`;

    let spellFeelBadgeText: string;
    if (handType === 'high_card') {
      const m1 = resolveHandSpellModifiers('high_card', 1);
      const m3 = resolveHandSpellModifiers('high_card', 3);
      const aoe1 = Number((m1.aoeRadiusMult ?? 1).toFixed(2));
      const aoe3 = (m3.aoeRadiusMult ?? 1).toFixed(1);
      const ls1 = Math.round((m1.lifestealBonus ?? 0) * 100);
      spellFeelBadgeText = `范围 1张${aoe1}×→3张${aoe3}× · 1张影吸${ls1}%`;
    } else {
      const mods = resolveHandSpellModifiers(handType, HAND_SCORING_CARD_COUNT[handType]);
      const parts: string[] = [`范围 ${Number((mods.aoeRadiusMult ?? 1).toFixed(2))}×`];
      if ((mods.chainBonus ?? 0) > 0) {
        parts.push(`雷+${mods.chainBonus}跳`);
      }
      if ((mods.lifestealBonus ?? 0) > 0) {
        parts.push(`影吸+${Math.round((mods.lifestealBonus ?? 0) * 100)}%`);
      }
      spellFeelBadgeText = parts.join(' · ');
    }

    return {
      handType,
      name: base.name,
      shortName: base.shortName,
      description: base.description,
      scoringCardCount: HAND_SCORING_CARD_COUNT[handType],
      level,
      currentChips,
      currentMult,
      chipsPerLevel: base.chipsPerLevel,
      multPerLevel: base.multPerLevel,
      handPowerMult: base.handPowerMult,
      handPowerBadgeText,
      spellFeelBadgeText,
      manualName: base.manualName,
      manualPrice: base.manualPrice,
      nextLevelGrowthText: `+${base.chipsPerLevel}筹 / +${base.multPerLevel}倍`,
      exampleCards: HAND_EXAMPLE_CARDS[handType],
    };
  });
}

/** 2. 构建 4 大元素与 6 大双元素融合技图鉴（自动反查关联的专属并蒂灯芯名） */
export function buildElementAndFusionCodex(): ElementAndFusionCodex {
  const dualNameByFusion = new Map<FusionType, string>();
  for (const wick of DUAL_SECT_WICKS) {
    if (!wick.secondarySect || wick.sect === 'misc' || wick.secondarySect === 'misc') continue;
    const fusion = resolveFusionType(wick.sect, wick.secondarySect);
    if (fusion) {
      dualNameByFusion.set(fusion, wick.name);
    }
  }

  return {
    elements: ELEMENT_ORDER.map((el) => ELEMENT_META[el]),
    fusions: FUSION_ORDER.map((fusionId) => {
      const meta = FUSION_META[fusionId];
      return {
        ...meta,
        elementNames: [ELEMENT_META[meta.elements[0]].name, ELEMENT_META[meta.elements[1]].name],
        exclusiveDualWickName: dualNameByFusion.get(fusionId) ?? null,
      };
    }),
    fusionRuleSummary:
      '成牌中任意两种元素各至少 2 张（双元 ≥ 2）时触发唯一融合技；装备杂家规则灯芯「双引」后，对子 1+1 亦可解锁融合。',
  };
}

/** 格式化门派的 M2 招牌牌型专精纯中文文案（供图鉴与构筑速查 2 秒速读） */
export function formatSectSignatureHands(sect: SectCatalogEntry): string {
  const bonus = sect.tiers[0]?.handTypeBonus;
  if (!bonus) return '全牌型';
  const names = bonus.handTypes.map((ht) => HAND_BASE_STATS[ht].name);
  if (bonus.requiresFusion) {
    names.push('元素融合');
  }
  return names.join(' / ');
}

/** 3. 构建 5 大门派 2/3/5 共鸣与 4 枚蜡封图鉴 */
export function buildSectAndSealCodex(): SectAndSealCodex {
  return {
    sects: SECT_LIST,
    dualSectRuleSummary:
      '【并蒂双门派规则】带「并蒂」属性的灯芯同时计入两个互异元素门派；5 槽内最多同时装备 2 个并蒂灯芯，且严禁元素+杂家并蒂或同门双写。',
    seals: WAX_SEAL_ORDER.map((sealId) => WAX_SEALS[sealId]),
  };
}

/** 4. 按池子（全部 43 / M1 首批 10 / 6 专属并蒂）、门派（含并蒂副门派）与关键字筛选灯芯图鉴 */
export function filterWickCodexEntries(options: {
  readonly pool?: WickCodexPoolFilter;
  readonly sect?: WickCodexSectFilter;
  readonly query?: string;
  /** 若提供已解锁灯芯集合，则带有 unlockCondition 且不在集合内的灯芯标为未解锁 */
  readonly unlockedWickIds?: ReadonlySet<string>;
} = {}): WickCodexResult {
  const pool = options.pool ?? 'all';
  const sect = options.sect ?? 'all';
  const query = (options.query ?? '').trim().toLowerCase();
  const unlockedSet = options.unlockedWickIds;

  const isWickUnlocked = (wick: WickDefinition): boolean => {
    if (!unlockedSet) return true;
    return unlockedSet.has(wick.id);
  };

  let unlockedTotal = 0;
  for (const w of WICKS) {
    if (isWickUnlocked(w)) unlockedTotal += 1;
  }

  const baseList =
    pool === 'm1' ? M1_WICKS : pool === 'dual' ? DUAL_SECT_WICKS : WICKS;

  const filtered = baseList.filter((wick) => {
    if (sect !== 'all' && wick.sect !== sect && wick.secondarySect !== sect) {
      return false;
    }
    if (query.length > 0) {
      const synergyTag = deriveWickSynergyTag(wick);
      const exclusiveTags =
        wick.exclusiveWalkerIds && wick.exclusiveWalkerIds.length > 0
          ? wick.exclusiveWalkerIds
              .map((wid) => {
                const name = WALKERS_BY_ID[wid]?.name ?? '';
                return name ? `${name} ${name}专属` : '';
              })
              .join(' ')
          : '';
      const hay = `${wick.name} ${synergyTag} ${exclusiveTags} ${wick.shortEffect} ${wick.description}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const entries: WickCodexEntry[] = filtered.map((wick) => ({
    wick,
    unlocked: isWickUnlocked(wick),
    primarySectName: SECTS[wick.sect].name,
    secondarySectName: wick.secondarySect ? SECTS[wick.secondarySect].name : null,
    rarityLabel: RARITY_CN[wick.rarity],
    synergyTag: deriveWickSynergyTag(wick),
  }));

  return {
    entries,
    totalWicks: WICKS.length,
    unlockedTotal,
    m1Count: M1_WICKS.length,
    dualCount: DUAL_SECT_WICKS.length,
  };
}

/** 5. 构建「夜市图鉴」全量数据（32 属性器物 + 8 把兵刃 T1→T4 + 6 符牌包 + 5 秘籍卷轴 = 51 条） */
export function buildNightMarketCodex(options: {
  readonly section?: MarketCodexSection;
  readonly rarity?: MarketItemRarityFilter;
  readonly query?: string;
} = {}): NightMarketCodexResult {
  const section: MarketCodexSection = options.section ?? 'all';
  const rarity: MarketItemRarityFilter = options.rarity ?? 'all';
  const query = (options.query ?? '').trim().toLowerCase();

  const includeItems = section === 'all' || section === 'items';
  const includeWeapons = section === 'weapons' || (section === 'all' && rarity === 'all');
  const includeCardPacks = section === 'all' || section === 'packs';
  const includeManualPacks = section === 'all' || section === 'manuals';

  const items: ItemCodexEntry[] = includeItems
    ? SHOP_ITEMS.map((item, index) => ({ item, index }))
        .sort((a, b) => {
          const rarityDiff = RARITY_DESC_ORDER[a.item.rarity] - RARITY_DESC_ORDER[b.item.rarity];
          if (rarityDiff !== 0) return rarityDiff;
          const nightDiff = (a.item.minNight ?? 1) - (b.item.minNight ?? 1);
          if (nightDiff !== 0) return nightDiff;
          return a.index - b.index;
        })
        .map(({ item }): ItemCodexEntry => ({
          item,
          rarityLabel: RARITY_CN[item.rarity],
          accentColor: MARKET_RARITY_ACCENT[item.rarity],
          isLegendary: item.rarity === 'legendary',
          minNightLabel: formatMinNightLabel(item.minNight),
          limitLabel: formatItemLimitLabel(item.maxOwned),
          affinitySectNames: formatAffinitySectNames(item.affinitySects),
        }))
        .filter((entry) => {
          if (rarity !== 'all' && entry.item.rarity !== rarity) return false;
          if (query.length > 0) {
            const hay = [
              entry.item.name,
              entry.item.synergyTag ?? '',
              entry.item.shortEffect,
              ...entry.item.pros,
              ...entry.item.cons,
              entry.item.flavor,
              entry.rarityLabel,
              entry.minNightLabel,
              entry.limitLabel,
              ...entry.affinitySectNames,
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(query)) return false;
          }
          return true;
        })
    : [];

  const weapons: WeaponCodexEntry[] = includeWeapons
    ? SHOP_WEAPON_SPECS.map((spec): WeaponCodexEntry => ({
        spec,
        affinitySectNames: formatAffinitySectNames(spec.affinitySects),
        tiers: WEAPON_TIERS.map((tier) => formatWeaponTierStatSummary(spec.id, tier)),
      })).filter((entry) => {
        if (query.length > 0) {
          const hay = [
            entry.spec.name,
            entry.spec.roleTag,
            entry.spec.shortEffect,
            entry.spec.flavor,
            ...entry.affinitySectNames,
            ...entry.tiers.map((t) => `${t.perk} ${t.summaryText}`),
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
    : [];

  const cardPacks: CardPackCodexEntry[] = includeCardPacks
    ? CARD_PACK_CATALOG.map((pack): CardPackCodexEntry => ({
        pack,
        rarityLabel: RARITY_CN[pack.rarity],
        accentColor: MARKET_RARITY_ACCENT[pack.rarity],
        isLegendary: pack.rarity === 'legendary',
        minNightLabel: formatMinNightLabel(pack.minNight),
        pickSummary: `${pack.offerCount} 选 ${pack.pickCount}${pack.guaranteedSeal ? '（全封蜡）' : ''}`,
        affinitySectNames: formatAffinitySectNames(pack.affinitySects),
      })).filter((entry) => {
        if (rarity !== 'all' && entry.pack.rarity !== rarity) return false;
        if (query.length > 0) {
          const hay = [
            entry.pack.name,
            entry.pack.synergyTag,
            entry.pack.shortEffect,
            entry.pack.flavor,
            entry.rarityLabel,
            entry.minNightLabel,
            entry.pickSummary,
            ...entry.affinitySectNames,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
    : [];

  const manualPacks: ManualPackCodexEntry[] = includeManualPacks
    ? MANUAL_PACK_CATALOG.map((pack): ManualPackCodexEntry => ({
        pack,
        rarityLabel: RARITY_CN[pack.rarity],
        accentColor: MARKET_RARITY_ACCENT[pack.rarity],
        isLegendary: pack.rarity === 'legendary',
        minNightLabel: formatMinNightLabel(pack.minNight),
        pickSummary: `${pack.offerCount} 选 ${pack.pickCount} · ${
          pack.levelsPerPick > 1 ? `每本 +${pack.levelsPerPick} 级` : '+1 级'
        }`,
        restrictionBadge: pack.highHandOnly
          ? '仅三条及以上大牌'
          : pack.excludeHighCardUnlessBuild
            ? '非散牌构筑免散牌'
            : null,
        affinitySectNames: formatAffinitySectNames(pack.affinitySects),
      })).filter((entry) => {
        if (rarity !== 'all' && entry.pack.rarity !== rarity) return false;
        if (query.length > 0) {
          const hay = [
            entry.pack.name,
            entry.pack.synergyTag,
            entry.pack.shortEffect,
            entry.pack.flavor,
            entry.rarityLabel,
            entry.minNightLabel,
            entry.pickSummary,
            entry.restrictionBadge ?? '',
            ...entry.affinitySectNames,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
    : [];

  const totalItems = SHOP_ITEMS.length;
  const totalWeapons = SHOP_WEAPON_SPECS.length;
  const totalCardPacks = CARD_PACK_CATALOG.length;
  const totalManualPacks = MANUAL_PACK_CATALOG.length;

  return {
    items,
    weapons,
    cardPacks,
    manualPacks,
    totalItems,
    totalWeapons,
    totalCardPacks,
    totalManualPacks,
    totalEntries: totalItems + totalWeapons + totalCardPacks + totalManualPacks,
    matchedCount: items.length + weapons.length + cardPacks.length + manualPacks.length,
    phaseSummaryText: MARKET_PHASE_SUMMARY_TEXT,
  };
}

export interface AchievementProgressView {
  readonly current: number;
  readonly target: number;
  readonly ratio: number;
  readonly label: string;
}

export interface AchievementRewardBadge {
  readonly kind: 'walker' | 'weapon' | 'wick' | 'deck' | 'mastery';
  readonly label: string;
  readonly detailTitle?: string;
}

export interface AchievementCodexEntry {
  readonly achievement: AchievementDefinition;
  readonly categoryLabel: string;
  readonly accentColor: string;
  readonly unlocked: boolean;
  readonly rewards: readonly AchievementRewardBadge[];
  readonly progress: AchievementProgressView | null;
}

export interface LifetimeDossierCard {
  readonly label: string;
  readonly value: string;
  readonly note: string;
}

export interface WalkerLampProgressBadge {
  readonly walkerId: WalkerId;
  readonly name: string;
  readonly highestClearedTier: number;
  readonly statusText: string;
  readonly accentColor: string;
}

export interface AchievementCodexFilterOptions {
  readonly category?: AchievementCodexCategoryFilter;
  readonly query?: string;
  readonly unlockedAchievementIds?: ReadonlySet<string>;
  readonly lifetimeStats?: LifetimeStats;
  readonly highestClearedLampByWalker?: Readonly<Partial<Record<WalkerId, number>>>;
}

export interface AchievementCodexViewModel {
  readonly entries: readonly AchievementCodexEntry[];
  readonly totalCount: number;
  readonly matchedCount: number;
  readonly unlockedCount: number;
  readonly completionPct: number;
  readonly categoryCounts: Readonly<Record<AchievementCategory, number>>;
  readonly dossierCards: readonly LifetimeDossierCard[];
  readonly walkerLampBadges: readonly WalkerLampProgressBadge[];
}

const ACHIEVEMENT_CATEGORY_META: Readonly<
  Record<AchievementCategory, { readonly label: string; readonly accent: string }>
> = {
  milestone: { label: '里程碑', accent: '#BFA272' },
  walker: { label: '行者解锁', accent: UI_THEME.elements.frost },
  wick: { label: '灯芯解锁', accent: '#9A6BB8' },
  mastery: { label: '宗师试炼', accent: UI_THEME.lanternWarm },
};

function formatAchievementRewards(ach: AchievementDefinition): readonly AchievementRewardBadge[] {
  const badges: AchievementRewardBadge[] = [];
  if (ach.reward.walkers) {
    for (const walkerId of ach.reward.walkers) {
      const w = WALKERS_BY_ID[walkerId];
      badges.push({
        kind: 'walker',
        label: `解锁行者 · ${w?.name ?? walkerId}`,
      });
    }
  }
  if (ach.reward.weapons) {
    for (const weaponId of ach.reward.weapons) {
      const spec = SHOP_WEAPON_SPECS_BY_ID[weaponId];
      badges.push({
        kind: 'weapon',
        label: `解锁兵刃 · ${spec?.name ?? weaponId}`,
      });
    }
  }
  if (ach.reward.wicks && ach.reward.wicks.length > 0) {
    const names = ach.reward.wicks.map((id) => WICKS_BY_ID[id]?.name ?? id);
    if (names.length === 1) {
      badges.push({
        kind: 'wick',
        label: `解锁灯芯 · ${names[0]}`,
      });
    } else {
      badges.push({
        kind: 'wick',
        label: `解锁 ${names.length} 枚并蒂灯芯`,
        detailTitle: names.join(' / '),
      });
    }
  }
  if (ach.reward.decks && ach.reward.decks.length > 0) {
    for (const deckId of ach.reward.decks) {
      const deckDef = STARTER_DECKS_BY_ID[deckId];
      badges.push({
        kind: 'deck',
        label: `解锁牌组 · ${deckDef?.name ?? deckId}`,
        detailTitle: deckDef?.description,
      });
    }
  }
  if (badges.length === 0) {
    badges.push({
      kind: 'mastery',
      label: '宗师卷宗印记',
    });
  }
  return badges;
}

function buildAchievementProgress(
  achId: string,
  unlocked: boolean,
  lifetimeStats?: LifetimeStats,
): AchievementProgressView | null {
  if (!lifetimeStats) return null;
  const make = (
    rawCurrent: number,
    target: number,
    formatLabel: (cur: number, tgt: number) => string,
  ): AchievementProgressView => {
    const current = unlocked
      ? target
      : Math.max(0, Math.min(target, Math.floor(Number.isFinite(rawCurrent) ? rawCurrent : 0)));
    return {
      current,
      target,
      ratio: target > 0 ? Math.min(1, current / target) : 0,
      label: formatLabel(current, target),
    };
  };

  const makeNightProgress = (
    targetNight: number,
    pendingGoalText: string,
  ): AchievementProgressView => {
    const raw = Math.max(
      0,
      Math.floor(Number.isFinite(lifetimeStats.highestNightReached) ? lifetimeStats.highestNightReached : 0),
    );
    if (unlocked) {
      return {
        current: targetNight,
        target: targetNight,
        ratio: 1,
        label: `已通过第 ${targetNight} / ${targetNight} 夜`,
      };
    }
    if (raw >= targetNight) {
      return {
        current: targetNight,
        target: targetNight,
        ratio: Math.min(0.92, (targetNight - 0.5) / targetNight),
        label: `已抵第 ${targetNight} 夜（待${pendingGoalText}）`,
      };
    }
    return {
      current: raw,
      target: targetNight,
      ratio: targetNight > 0 ? Math.min(1, raw / targetNight) : 0,
      label: `最高抵达第 ${raw} / ${targetNight} 夜`,
    };
  };

  switch (achId) {
    case 'ach_freeze_100_enemies':
      return make(
        lifetimeStats.totalFrozenEnemies,
        100,
        (c, t) => `跨局累计冻结 ${c} / ${t}`,
      );
    case 'ach_score_100k':
      return make(
        lifetimeStats.highestSingleScore,
        100_000,
        (c, t) => `历史最高单发 ${c.toLocaleString('en-US')} / ${t.toLocaleString('en-US')}`,
      );
    case 'ach_first_fusion':
      return make(
        lifetimeStats.totalFusionsTriggered,
        1,
        (c, t) => `历史元素融合 ${c} / ${t}`,
      );
    case 'ach_survive_night_5':
      return makeNightProgress(5, '通过第 5 夜');
    case 'ach_defeat_night_7_boss':
      return makeNightProgress(7, '击败纸面判官');
    case 'ach_defeat_night_14_boss':
      return makeNightProgress(14, '击败千灯阁');
    case 'ach_clear_night_20':
      return makeNightProgress(20, '通关破晓');
    default:
      return null;
  }
}

/** 构建 Tab #6「成就与卷宗 (15)」视图模型（100% 单一真相源自 `src/sim/meta/achievements.ts`） */
export function buildAchievementCodex(
  options: AchievementCodexFilterOptions = {},
): AchievementCodexViewModel {
  const category = options.category ?? 'all';
  const query = (options.query ?? '').trim().toLowerCase();
  const unlockedSet = options.unlockedAchievementIds;

  const categoryCounts: Record<AchievementCategory, number> = {
    milestone: 0,
    walker: 0,
    wick: 0,
    mastery: 0,
  };

  let unlockedCount = 0;
  const allEntries: AchievementCodexEntry[] = ACHIEVEMENTS.map((ach) => {
    categoryCounts[ach.category] += 1;
    const unlocked = Boolean(unlockedSet?.has(ach.id));
    if (unlocked) unlockedCount += 1;
    const catMeta = ACHIEVEMENT_CATEGORY_META[ach.category];
    return {
      achievement: ach,
      categoryLabel: catMeta.label,
      accentColor: catMeta.accent,
      unlocked,
      rewards: formatAchievementRewards(ach),
      progress: buildAchievementProgress(ach.id, unlocked, options.lifetimeStats),
    };
  });

  const filtered = allEntries.filter((entry) => {
    if (category !== 'all' && entry.achievement.category !== category) {
      return false;
    }
    if (query.length > 0) {
      const hay = [
        entry.achievement.name,
        entry.achievement.description,
        entry.categoryLabel,
        ...entry.rewards.map((r) => `${r.label} ${r.detailTitle ?? ''}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const dossierCards: LifetimeDossierCard[] = options.lifetimeStats
    ? [
        {
          label: '总对局 / 通关',
          value: `${options.lifetimeStats.totalRuns} / ${options.lifetimeStats.totalVictories}`,
          note:
            options.lifetimeStats.totalRuns > 0
              ? `胜率 ${Math.round((options.lifetimeStats.totalVictories / options.lifetimeStats.totalRuns) * 100)}%`
              : '尚未入夜',
        },
        {
          label: '最高抵达夜数',
          value: `第 ${Math.max(0, Math.floor(options.lifetimeStats.highestNightReached))} 夜`,
          note: `累计度过 ${Math.max(0, Math.floor(options.lifetimeStats.totalNightsCleared))} 夜`,
        },
        {
          label: '历史最高单发',
          value: Math.max(0, Math.floor(options.lifetimeStats.highestSingleScore)).toLocaleString('en-US'),
          note: '筹码 × 倍率 历史峰值',
        },
        {
          label: '累计斩墨总数',
          value: Math.max(0, Math.floor(options.lifetimeStats.totalKills)).toLocaleString('en-US'),
          note: `累计出牌 ${Math.max(0, Math.floor(options.lifetimeStats.totalCardsCast)).toLocaleString('en-US')} 次`,
        },
        {
          label: '跨局冻结 / 融合',
          value: `${Math.max(0, Math.floor(options.lifetimeStats.totalFrozenEnemies))} / ${Math.max(0, Math.floor(options.lifetimeStats.totalFusionsTriggered))}`,
          note: `累计燃尽 ${Math.max(0, Math.floor(options.lifetimeStats.totalCardsBurned))} 张符牌`,
        },
      ]
    : [];

  const walkerLampBadges: WalkerLampProgressBadge[] = options.highestClearedLampByWalker
    ? WALKERS.map((w) => {
        const rawTier = options.highestClearedLampByWalker?.[w.id] ?? 0;
        const cleared = Math.max(0, Math.min(MAX_LAMP_TIER, Math.floor(rawTier)));
        return {
          walkerId: w.id,
          name: w.name,
          highestClearedTier: cleared,
          statusText: cleared > 0 ? `已通 ${cleared} 阶` : '未通关',
          accentColor: w.accentColor,
        };
      })
    : [];

  const totalCount = ACHIEVEMENTS.length;
  return {
    entries: filtered,
    totalCount,
    matchedCount: filtered.length,
    unlockedCount,
    completionPct: totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0,
    categoryCounts,
    dossierCards,
    walkerLampBadges,
  };
}
