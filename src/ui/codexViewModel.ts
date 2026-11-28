import {
  DUAL_SECT_WICKS,
  ELEMENT_META,
  ELEMENT_ORDER,
  FUSION_META,
  FUSION_ORDER,
  HAND_BASE_STATS,
  M1_WICKS,
  SECTS,
  SECT_LIST,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS,
  resolveFusionType,
  type ElementMeta,
  type FusionMeta,
  type SectCatalogEntry,
  type WaxSealDefinition,
} from '../data';
import { resolveHandSpellModifiers } from '../sim/cards/scoring';
import type { WickDefinition } from '../sim/cards/types';
import {
  HAND_TYPES_ASCENDING,
  type ElementType,
  type FusionType,
  type HandType,
  type ManualLevelMap,
  type SectType,
} from '../sim/contracts';

export type CodexTabId = 'hands' | 'elements' | 'sects_seals' | 'wicks';
export type WickCodexPoolFilter = 'all' | 'm1' | 'dual';
export type WickCodexSectFilter = 'all' | SectType;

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
}

export interface WickCodexResult {
  readonly entries: readonly WickCodexEntry[];
  readonly totalWicks: number;
  readonly unlockedTotal: number;
  readonly m1Count: number;
  readonly dualCount: number;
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

const RARITY_CN: Readonly<Record<WickDefinition['rarity'], string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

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

/** 4. 按池子（全部 40 / M1 首批 10 / 6 专属并蒂）、门派（含并蒂副门派）与关键字筛选灯芯图鉴 */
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
      const hay = `${wick.name} ${wick.shortEffect} ${wick.description}`.toLowerCase();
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
  }));

  return {
    entries,
    totalWicks: WICKS.length,
    unlockedTotal,
    m1Count: M1_WICKS.length,
    dualCount: DUAL_SECT_WICKS.length,
  };
}
