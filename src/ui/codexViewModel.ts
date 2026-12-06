import {
  CARD_PACK_CATALOG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  ELEMENT_ORDER,
  EXCLUSIVE_WICKS,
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
  resolveEffectiveManualLevel,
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
  ALL_ARENA_MAP_IDS,
  ALL_ENEMY_AFFIXES,
  ARENA_MAPS,
  DEFAULT_ARENA_MAP_ID,
  DUAL_AFFIX_ELITE_MIN_NIGHT,
  ENEMY_DEFS,
  FOLDING_FAN_ELITE_MIN_NIGHT,
  FOLDING_FAN_TELEGRAPH_SEC,
  FROST_GLAZE_SPEED_MULT,
  INK_FROG_LEAP_SEC,
  INK_FROG_TELEGRAPH_SEC,
  INKSTONE_SLAM_TELEGRAPH_SEC,
  INK_SEA_LORD_EXPOSE_DAMAGE_MULT,
  INK_SEA_LORD_EXPOSE_DURATION_SEC,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_INSET_P3,
  INK_SEA_LORD_KILL_INK_DROPS,
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_MAX_PHASES,
  INK_SEA_LORD_NAME_ZH,
  INK_SEA_LORD_NIGHT,
  INK_SEA_LORD_PHASE2_HP_FRAC,
  INK_SEA_LORD_PHASE3_HP_FRAC,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  INK_SEAL_COLLAPSE_BOUNDARY_R,
  INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT,
  INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC,
  INK_SEAL_COLLAPSE_TELEGRAPH_SEC,
  INK_WELLSPRING_NIGHTS,
  INK_WELLSPRING_SPAWN_TIME_SEC,
  LAMP_HIGH_VARIANT_MIN_TIER,
  LANTERN_GHOST_COUNTER_BLAST_BURN_SEC,
  LANTERN_GHOST_COUNTER_BLAST_HP_FRAC,
  LANTERN_GHOST_FUSE_SEC,
  MIDGAME_BREAKER_DURATION_SEC,
  MIDGAME_BREAKER_VULN_MULT,
  MIDGAME_CLEARER_BUFF_SEC,
  MIDGAME_CLEARER_MOVE_MULT,
  MIDGAME_COUNTERPLAY_MIN_NIGHT,
  MIDGAME_DUAL_LANTERN_NIGHTS,
  MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC,
  NIGHT1_LANTERN_SPAWN_TIMES_SEC,
  PAPER_JUDGE_EXPOSE_DAMAGE_MULT,
  PAPER_JUDGE_EXPOSE_DURATION_SEC,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_KILL_INK_DROPS,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_MAX_PHASES,
  PAPER_JUDGE_NAME_ZH,
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_PHASE2_HP_FRAC,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS,
  PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC,
  PAPER_KITE_ELITE_MIN_NIGHT,
  PAPER_KITE_TELEGRAPH_SEC,
  REFLECT_SILENCE_DURATION_SEC,
  SHADOW_UMBRELLA_SHIELD_HALF_RAD,
  SHALLOW_INK_SPEED_MULT,
  THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC,
  THOUSAND_LANTERNS_CAROUSEL_TELEGRAPH_SEC,
  THOUSAND_LANTERNS_CAROUSEL_WAVES,
  THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT,
  THOUSAND_LANTERNS_EXPOSE_DURATION_SEC,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_KILL_INK_DROPS,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_MAX_PHASES,
  THOUSAND_LANTERNS_NAME_ZH,
  THOUSAND_LANTERNS_NIGHT,
  THOUSAND_LANTERNS_PHASE2_HP_FRAC,
  THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
  WATCHMAN_GONG_TELEGRAPH_SEC,
  getNightWaveSpec,
  isFlyingEnemyKind,
  resolveLampBossModifiers,
} from '../sim/combat';
import {
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ArenaMapId,
  type BossId,
  type ElementType,
  type EnemyAffix,
  type EnemyId,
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
  getCumulativeLampTierModifiers,
  type AchievementCategory,
  type AchievementDefinition,
  type LifetimeStats,
} from '../sim/meta';
import { getArenaMapAccentColor } from './metaUiViewModel';
import { UI_THEME } from './styles';

export type CodexTabId =
  | 'hands'
  | 'elements'
  | 'sects_seals'
  | 'wicks'
  | 'market'
  | 'bosses_arenas'
  | 'achievements';
export type WickCodexPoolFilter = 'all' | 'm1' | 'dual' | 'exclusive';
export type BossCodexLampBand = 'standard' | 'high_lamp' | 'eternal_night';
export type EnemyCodexRoleFilter = 'all' | 'melee_rush' | 'ranged_air' | 'special_support';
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
  readonly ownLevel?: number;
  readonly inheritedFrom?: HandType | null;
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

export type ElementalStatusId = 'burn' | 'slow' | 'frozen' | 'contagious_burn';

export interface ElementalStatusCodexEntry {
  readonly id: ElementalStatusId;
  readonly name: string;
  readonly tag: string;
  readonly accentColor: string;
  readonly sourcesSummary: string;
  readonly mechanicsSummary: string;
  readonly synergyTip: string;
}

export interface FusionCodexEntry extends FusionMeta {
  readonly elementNames: readonly [string, string];
  readonly exclusiveDualWickId: string | null;
  readonly exclusiveDualWickName: string | null;
}

export interface ElementAndFusionCodex {
  readonly elements: readonly ElementMeta[];
  readonly fusions: readonly FusionCodexEntry[];
  readonly fusionRuleSummary: string;
  readonly elementalStatuses: readonly ElementalStatusCodexEntry[];
  readonly statusCoexistenceRule: string;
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
  readonly exclusiveCount: number;
}

export interface BossCodexEntry {
  readonly id: BossId;
  readonly name: string;
  readonly night: number;
  readonly eveNight: number;
  readonly phases: number;
  readonly phaseThresholdsText: string;
  readonly baseMaxHp: number;
  readonly scaledMaxHp: number;
  readonly singleCastCapDamage: number;
  readonly singleHitCapPct: number;
  readonly killInkDrops: number;
  readonly exposeWindowText: string;
  readonly regularPatterns: readonly string[];
  readonly highLampVariantTitle: string;
  readonly highLampVariantDetail: string;
  readonly highLampActive: boolean;
  readonly prepAdvice: string;
  readonly accentColor: string;
}

export interface ArenaMapCodexEntry {
  readonly id: ArenaMapId;
  readonly name: string;
  readonly subtitle: string;
  readonly dimensionsLabel: string;
  readonly tags: readonly string[];
  readonly ruleSummary: string;
  readonly tacticalTip: string;
  readonly accentColor: string;
  readonly isDefault: boolean;
}

export interface ArenaMilestoneMechanicEntry {
  readonly id: string;
  readonly name: string;
  readonly nightsLabel: string;
  readonly accentColor: string;
  readonly summary: string;
}

export interface EnemyCodexEntry {
  readonly id: EnemyId;
  readonly name: string;
  readonly debutNight: number;
  readonly debutLabel: string;
  readonly roleCategory: Exclude<EnemyCodexRoleFilter, 'all'>;
  readonly roleTag: string;
  readonly isFlying: boolean;
  readonly terrainTag: string | null;
  readonly baseHp: number;
  readonly baseSpeed: number;
  readonly scaledSpeed: number;
  readonly speedScaled: boolean;
  readonly baseContactDamage: number;
  readonly inkDropRangeLabel: string;
  readonly knockbackResistPct: number;
  readonly behaviorSummary: string;
  readonly counterplayTip: string;
  readonly accentColor: string;
  readonly isNewRoster: boolean;
}

export interface EliteAffixCodexEntry {
  readonly id: EnemyAffix;
  readonly name: string;
  readonly headGlyph: string;
  readonly shortBadge: string;
  readonly effectSummary: string;
  readonly counterplayTip: string;
  readonly accentColor: string;
}

export interface BossAndArenaCodexResult {
  readonly lampBand: BossCodexLampBand;
  readonly previewLampTier: number;
  readonly lampBandTitle: string;
  readonly lampBandSummary: string;
  readonly bossHpMult: number;
  readonly bossDamageMult: number;
  readonly bossAttackRateMult: number;
  readonly bossPhase3SpeedMult: number;
  readonly highLampActive: boolean;
  readonly enemyMoveSpeedMult: number;
  readonly enemyProjectileSpeedMult: number;
  readonly enemyHpNightGrowthFactor: number;
  readonly dualAffixEliteRatePct: number;
  readonly enemyLampScalingSummary: string;
  readonly eliteFirstNight: number;
  readonly standardDualAffixFirstNight: number;
  readonly eliteRuleSummary: string;
  readonly bosses: readonly BossCodexEntry[];
  readonly arenas: readonly ArenaMapCodexEntry[];
  readonly mechanics: readonly ArenaMilestoneMechanicEntry[];
  readonly enemies: readonly EnemyCodexEntry[];
  readonly eliteAffixes: readonly EliteAffixCodexEntry[];
  readonly totalMajorEntries: number;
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
    const resolved = resolveEffectiveManualLevel(handType, manualLevels);
    const level = resolved.effectiveLevel;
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
      const parts: string[] = [`范围 1张${aoe1}×→3张${aoe3}×`];
      const chain1 = m1.chainBonus ?? 0;
      if (chain1 !== 0) {
        parts.push(`1张雷${chain1 > 0 ? `+${chain1}` : chain1}跳`);
      }
      const ls1 = Math.round((m1.lifestealBonus ?? 0) * 100);
      if (ls1 !== 0) {
        parts.push(`1张影吸${ls1 > 0 ? `+${ls1}` : ls1}%`);
      }
      spellFeelBadgeText = parts.join(' · ');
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
      ...(resolved.inheritedFrom !== null
        ? { ownLevel: resolved.ownLevel, inheritedFrom: resolved.inheritedFrom }
        : {}),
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

export const ALL_ELEMENTAL_STATUS_IDS: readonly ElementalStatusId[] = [
  'burn',
  'slow',
  'frozen',
  'contagious_burn',
];

const ELEMENTAL_STATUS_CODEX_METADATA: Readonly<
  Record<ElementalStatusId, Omit<ElementalStatusCodexEntry, 'id'>>
> = {
  burn: {
    name: '灼烧',
    tag: '每 0.25s 跳伤 · 不触反弹',
    accentColor: '#D9822B',
    sourcesSummary: '烬法、蒸汽爆、雷火劫、冥烬、灯笼鬼反爆与「灯火」兵刃',
    mechanicsSummary:
      '每 0.25s 结算一次持续火伤，重复施加保留更高秒伤与更长剩余时间；对「坚韧」精英受 0.75× 减伤，且跳伤不触发「反弹」精英回射墨矢。',
    synergyTip:
      '可与寒霜减速并存；5 烬基石引爆未完灼烧 65% 剩余伤害（最多按 3.0s 计）并附带 115px 亡语爆燃。',
  },
  slow: {
    name: '寒霜减速',
    tag: '移速 0.45×–0.70× · 可与灼烧共存',
    accentColor: '#6FB8E0',
    sourcesSummary:
      '霜法 / 寒影缚 / 霜雷破（55% 减速 3.5s）、蒸汽爆（50% 减速 3.0s）与清街灯 / 香炉 / 墨阵暂缚',
    mechanicsSummary:
      '按「取更强减速系数 + 取更长持续时间」叠加，显著压低近战突进与墨蛙落地后的追击压迫，且与灼烧完全共存不互吞。',
    synergyTip:
      '冰火「蒸汽爆」可同时挂减速与灼烧，既拉扯身位又持续压血。',
  },
  frozen: {
    name: '冰封',
    tag: '完全定身 · 首领单次上限 0.35s',
    accentColor: '#8EE0F0',
    sourcesSummary: '霜法（1.6s）、寒影缚（2.0s）、霜雷破主目标（1.8s / 溅射 0.75s）',
    mechanicsSummary:
      '令普通与精英墨灵彻底停步无法近身；为防无限控杀，三大首领单次冰封硬封顶 0.35s；命中冰封目标可吃满霜系碎冰增伤。',
    synergyTip:
      '5 霜基石命中冰封目标触发 45% 碎冰溅射（125px）并顺带冰封周边 1.1s；蒸汽爆命中冰封目标会融冰增伤并转挂减速+灼烧。',
  },
  contagious_burn: {
    name: '冥烬传染鬼火',
    tag: '阵亡传染 130px 最多 3 敌',
    accentColor: '#A67BD4',
    sourcesSummary: '双元素融合「烬 + 影 → 冥烬」专属施加',
    mechanicsSummary:
      '为目标打上可传染鬼火烙印（即使一击秒杀非首领载体亦会触发）；阵亡时向周围 130px 内最多 3 名存活墨灵传染 2.5s、75% 原秒伤的普通灼烧。',
    synergyTip:
      '被传染的次级目标不会二次传染（防无限滚雪球），最适合先点杀残血前排引燃整片墨潮。',
  },
};

/** 2. 构建 4 大元素、6 大双元素融合技与 4 大战地异常状态图鉴（自动反查关联的专属并蒂灯芯 ID 与名称） */
export function buildElementAndFusionCodex(): ElementAndFusionCodex {
  const dualWickByFusion = new Map<FusionType, { readonly id: string; readonly name: string }>();
  for (const wick of DUAL_SECT_WICKS) {
    if (!wick.secondarySect || wick.sect === 'misc' || wick.secondarySect === 'misc') continue;
    const fusion = resolveFusionType(wick.sect, wick.secondarySect);
    if (fusion) {
      dualWickByFusion.set(fusion, { id: wick.id, name: wick.name });
    }
  }

  return {
    elements: ELEMENT_ORDER.map((el) => ELEMENT_META[el]),
    fusions: FUSION_ORDER.map((fusionId) => {
      const meta = FUSION_META[fusionId];
      const dual = dualWickByFusion.get(fusionId) ?? null;
      return {
        ...meta,
        elementNames: [ELEMENT_META[meta.elements[0]].name, ELEMENT_META[meta.elements[1]].name],
        exclusiveDualWickId: dual?.id ?? null,
        exclusiveDualWickName: dual?.name ?? null,
      };
    }),
    fusionRuleSummary:
      '成牌中任意两种元素各至少 2 张（双元 ≥ 2）时触发唯一融合技；装备杂家规则灯芯「双引」后，对子 1+1 亦可解锁融合。',
    elementalStatuses: ALL_ELEMENTAL_STATUS_IDS.map((id) => ({
      id,
      ...ELEMENTAL_STATUS_CODEX_METADATA[id],
    })),
    statusCoexistenceRule:
      '【战地异常与基石联动】寒霜减速与灼烧可共存不互吞；影法与含影融合自带 8% 法术吸血（5 影基石溢爆按 1:1.5 至高额外 +1.5× 暴伤，封顶 3.25×）；5 雷基石允许电链反复回弹（单跳 0.78× 衰减）。',
  };
}

/** 格式化门派的 M2 招牌牌型专精纯中文文案（供图鉴与构筑速查 2 秒速读） */
export function formatSectSignatureHands(sect: SectCatalogEntry): string {
  const bonus = sect.tiers[0]?.handTypeBonus;
  if (!bonus) return '全牌型';
  const names = bonus.handTypes.map((ht) => HAND_BASE_STATS[ht].name);
  if (bonus.requiresFusion) {
    names.push('2+2常规融合');
  }
  return names.join(' / ');
}

/** 统计包含该门派（含并蒂副门派与专属）的全部灯芯总数（单源驱动图鉴门派卡跳转计数） */
export function getSectWickCount(sectId: SectType): number {
  return WICKS.filter((w) => w.sect === sectId || w.secondarySect === sectId).length;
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

/** 4. 按池子（全部 43 / 初阶常驻 10 / 6 专属并蒂 / 3 行者专属）、门派（含并蒂副门派）与关键字筛选灯芯图鉴 */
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
    pool === 'm1'
      ? M1_WICKS
      : pool === 'dual'
        ? DUAL_SECT_WICKS
        : pool === 'exclusive'
          ? EXCLUSIVE_WICKS
          : WICKS;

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
    exclusiveCount: EXCLUSIVE_WICKS.length,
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
  /** 可选图鉴内直达目标 ID（灯芯 ID 或兵刃 ID，供成就页一键跳转并高亮） */
  readonly targetId?: string;
  /** 可选灯芯图鉴筛选池（多并蒂解锁直达 `'dual'`，单灯芯直达 `'all'`） */
  readonly targetPool?: WickCodexPoolFilter;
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
        targetId: weaponId,
      });
    }
  }
  if (ach.reward.wicks && ach.reward.wicks.length > 0) {
    const names = ach.reward.wicks.map((id) => WICKS_BY_ID[id]?.name ?? id);
    if (names.length === 1) {
      badges.push({
        kind: 'wick',
        label: `解锁灯芯 · ${names[0]}`,
        targetId: ach.reward.wicks[0],
        targetPool: 'all',
      });
    } else {
      badges.push({
        kind: 'wick',
        label: `解锁 ${names.length} 枚并蒂灯芯`,
        detailTitle: names.join(' / '),
        targetPool: 'dual',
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

/** 构建 Tab #7「成就与卷宗 (15)」视图模型（100% 单一真相源自 `src/sim/meta/achievements.ts`） */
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

const SHADOW_UMBRELLA_SHIELD_DEG = Math.round(
  (SHADOW_UMBRELLA_SHIELD_HALF_RAD * 2 * 180) / Math.PI,
);

const ENEMY_CODEX_METADATA: Readonly<
  Record<
    EnemyId,
    {
      readonly roleCategory: Exclude<EnemyCodexRoleFilter, 'all'>;
      readonly roleTag: string;
      readonly accentColor: string;
      readonly isNewRoster: boolean;
      readonly behaviorSummary: string;
      readonly counterplayTip: string;
    }
  >
> = {
  ink_spirit: {
    roleCategory: 'melee_rush',
    roleTag: '近战基础',
    accentColor: '#B8AC97',
    isNewRoster: false,
    behaviorSummary: '直追压近的常规夜域墨潮，初夜前段（0–35%）安全教学窗内唯一常驻目标。',
    counterplayTip: '靠基础兵刃与任意成牌清场收墨，顺手试炼牌型手感与灯芯触发顺序。',
  },
  ink_frog: {
    roleCategory: 'melee_rush',
    roleTag: '两栖跃扑',
    accentColor: '#52C4A8',
    isNewRoster: true,
    behaviorSummary: `近中距蹲伏锁角 ${INK_FROG_TELEGRAPH_SEC}s 后高速跃扑 ${INK_FROG_LEAP_SEC}s；跃扑无视浅滩/霜径等地面地形，撞墙或灯柱/寒竹等场内掩体即时收招硬直。`,
    counterplayTip: '见朱红虚线即横移侧闪或借灯柱/寒竹等掩体截停，趁落定后硬直空档稳健收割。',
  },
  crow_flock: {
    roleCategory: 'ranged_air',
    roleTag: '浮空俯冲',
    accentColor: '#7B9AB8',
    isNewRoster: false,
    behaviorSummary: '结队高速逼近，锁角蓄力后沿直线猛扑；全程浮空无视浅滩/霜径等地面地形，撞灯柱/寒竹等场内掩体即时停顿。',
    counterplayTip: '切勿直线倒退，横切闪过扑线或绕灯柱/寒竹等掩体打断冲势，范围法术可成群清扫。',
  },
  paper_kite: {
    roleCategory: 'ranged_air',
    roleTag: '浮空单镖',
    accentColor: '#6EA8C8',
    isNewRoster: false,
    behaviorSummary: `中远距悬停蓄力 ${PAPER_KITE_TELEGRAPH_SEC}s 后发射高速朱红墨矢（第 ${PAPER_KITE_ELITE_MIN_NIGHT} 夜起精英三向扇弹齐射）；全程浮空无视浅滩/霜径等地面地形。`,
    counterplayTip: '见悬停蓄力闪光即横移变向，善用灯柱/寒竹等掩体挡镖并斜向切近优先点清。',
  },
  folding_fan: {
    roleCategory: 'ranged_air',
    roleTag: '浮空扇镖',
    accentColor: '#52C4A8',
    isNewRoster: true,
    behaviorSummary: `中距弧形绕行，${FOLDING_FAN_TELEGRAPH_SEC}s 开扇蓄力（前半追踪、后半锁角）后齐射 3 连缓速扇镖（第 ${FOLDING_FAN_ELITE_MIN_NIGHT} 夜起精英扩至 5 连），全程浮空无视浅滩/霜径等地面地形。`,
    counterplayTip: '趁开扇后半锁角瞬间微步横切穿出镖缝，或贴灯柱/寒竹等掩体截停整排扇镖。',
  },
  talisman_doll: {
    roleCategory: 'melee_rush',
    roleTag: '亡语分裂',
    accentColor: UI_THEME.lanternWarm,
    isNewRoster: false,
    behaviorSummary: '阵亡时向四周散射分裂为 2 只高速小符纸（精英分裂 3 只，子体不二次分裂）。',
    counterplayTip: '尽量在范围法术或三才墨阵中成片收割，避免零散残血小纸人贴脸蹭伤。',
  },
  lantern_ghost: {
    roleCategory: 'special_support',
    roleTag: '引信爆裂',
    accentColor: '#D9A72B',
    isNewRoster: false,
    behaviorSummary: `贴近后点燃 ${LANTERN_GHOST_FUSE_SEC}s 引信缓行膨胀，读条结束自爆高伤（自爆无墨滴）；第 ${MIDGAME_COUNTERPLAY_MIN_NIGHT} 夜起引信期被击杀可触发反爆友伤（${Math.round(LANTERN_GHOST_COUNTER_BLAST_HP_FRAC * 100)}% 血爆裂 + ${LANTERN_GHOST_COUNTER_BLAST_BURN_SEC}s 灼烧）且更易被击退。`,
    counterplayTip: '切勿放任贴脸引爆；中后期在怪群中故意点杀引信灯笼鬼，借反爆顺势清场！',
  },
  shadow_umbrella: {
    roleCategory: 'special_support',
    roleTag: '正面格挡',
    accentColor: '#9A6BB8',
    isNewRoster: false,
    behaviorSummary: `展开 ${SHADOW_UMBRELLA_SHIELD_DEG}° 正面墨伞大幅减免定向兵刃伤害（正面减伤 70%），转身速度受限；受「破军灯」破甲后伞盾裂开、正面可直伤。`,
    counterplayTip: '冲刺绕背集火，或直接以范围法术 / 「破军灯」破甲令伞盾裂开、正面直伤速杀。',
  },
  inkstone_golem: {
    roleCategory: 'special_support',
    roleTag: '重甲震地',
    accentColor: '#C79858',
    isNewRoster: false,
    behaviorSummary: `厚血重甲且高达 ${Math.round(ENEMY_DEFS.inkstone_golem.knockbackResist * 100)}% 抗击退，近身原地停步蓄力 ${INKSTONE_SLAM_TELEGRAPH_SEC}s（地面浮现预警圈与四向裂纹）后释放大范围高伤震地。`,
    counterplayTip: '见地面震荡预警圈与四向裂纹立即抽身，留高倍率成牌或借易伤窗集中斩杀。',
  },
  night_watchman: {
    roleCategory: 'special_support',
    roleTag: '敲锣提速',
    accentColor: '#B59B6B',
    isNewRoster: false,
    behaviorSummary: `游走于中距辅助位，周期性举锣蓄力 ${WATCHMAN_GONG_TELEGRAPH_SEC}s 展开半径 240 的大范围加速锣预警区，敲响后大幅加快周遭墨灵移速（+45%）。`,
    counterplayTip: '见其举锣亮起大范围加速锣预警区即优先点杀，防止成群提速墨灵合围压缩走位空间。',
  },
};

function resolveEnemyDebutNight(id: EnemyId): number {
  for (let night = 1; night <= MAX_NIGHTS; night++) {
    const spec = getNightWaveSpec(night);
    if (spec.enemyPool.some((entry) => entry.kind === id)) {
      return night;
    }
  }
  return 1;
}

function resolveEliteFirstNight(): number {
  for (let night = 1; night <= MAX_NIGHTS; night++) {
    if (getNightWaveSpec(night).eliteChance > 0) {
      return night;
    }
  }
  return 4;
}

function resolveStandardDualAffixFirstNight(): number {
  for (let night = 1; night <= MAX_NIGHTS; night++) {
    if (getNightWaveSpec(night).maxAffixes >= 2) {
      return night;
    }
  }
  return 8;
}

const ELITE_AFFIX_CODEX_METADATA: Readonly<
  Record<
    EnemyAffix,
    {
      readonly name: string;
      readonly headGlyph: string;
      readonly shortBadge: string;
      readonly effectSummary: string;
      readonly counterplayTip: string;
      readonly accentColor: string;
    }
  >
> = {
  swift: {
    name: '疾行',
    headGlyph: '疾',
    shortBadge: '移速 ×1.40 · 冷却 -25%',
    effectSummary: '移速额外提高 40%，且突进、震地、敲锣、扇镖等技能冷却缩短 25%。',
    counterplayTip: '优先以霜系减速/冻结控场，或借曲水浅滩与石柱拉扯风筝，避免被贴身追击。',
    accentColor: '#6EA8C8',
  },
  resilient: {
    name: '坚韧',
    headGlyph: '韧',
    shortBadge: '血量 ×1.80 · 非暴减伤 25%',
    effectSummary: '生命额外提高 80%，非暴击直接伤害与灼烧减免 25%，且抗击退额外 +45%（上限 95%）。',
    counterplayTip: '暴击伤害与「破军灯」破甲（×1.25 易伤）均可穿透 25% 坚韧直伤减免，靠暴击或破军灯速破！',
    accentColor: '#C79858',
  },
  splitting: {
    name: '分裂',
    headGlyph: '裂',
    shortBadge: '阵亡分裂 2 小体',
    effectSummary: '阵亡时分裂出 2 只同种小体（保留 40% 最大生命、1.15× 移速、0.75× 触伤），子体不再二次分裂。',
    counterplayTip: '留好范围法术或三才墨阵一并清收，避免贴脸斩杀后被分裂小体瞬间夹击。',
    accentColor: '#52C4A8',
  },
  reflecting: {
    name: '反弹',
    headGlyph: '反',
    shortBadge: `每 3 弹反镖 · 成牌沉默 ${REFLECT_SILENCE_DURATION_SEC}s`,
    effectSummary: `每承受 3 次我方弹幕命中（冷却 1.5s）即回射 1 枚高速墨矢；第 ${MIDGAME_COUNTERPLAY_MIN_NIGHT} 夜起命中任意成牌法术沉默反弹 ${REFLECT_SILENCE_DURATION_SEC}s（头标「反✕」），「破军灯」亦可破反 ${MIDGAME_BREAKER_DURATION_SEC}s。`,
    counterplayTip: `切忌仅靠高频小镖盲射硬吃反镖！第 ${MIDGAME_COUNTERPLAY_MIN_NIGHT} 夜起先甩「对子」等成牌沉默反弹再集火，或借曲水石柱挡反镖。`,
    accentColor: '#9A6BB8',
  },
};

/**
 * 按职责分类筛选夜域墨灵图鉴条目（默认 'all' 返回全 10 种）。
 */
export function filterEnemyCodexEntries(
  enemies: readonly EnemyCodexEntry[],
  roleFilter: EnemyCodexRoleFilter = 'all',
): readonly EnemyCodexEntry[] {
  if (roleFilter === 'all') {
    return enemies;
  }
  return enemies.filter((entry) => entry.roleCategory === roleFilter);
}

const BOSS_LAMP_BAND_PRESETS: Readonly<
  Record<
    BossCodexLampBand,
    {
      readonly previewLampTier: number;
      readonly title: string;
    }
  >
> = {
  standard: { previewLampTier: 1, title: '灯阶 1–6 · 常规试炼' },
  high_lamp: { previewLampTier: LAMP_HIGH_VARIANT_MIN_TIER, title: '灯阶 7–9 · 高灯变招' },
  eternal_night: { previewLampTier: MAX_LAMP_TIER, title: '灯阶 10 · 墨海永夜' },
};

/**
 * 7. 构建「首领与斗场」速查图鉴（100% 单源复用 src/sim/combat 首领/地形/符灯常量与灯阶修正）：
 * - 支持切换灯阶 1–6 / 7–9 / 10 实时换算三大首领血量、单发 35% 伤害上限与高灯变体真招激活态；
 * - 汇总全斗场地形规则（单源适配 ALL_ARENA_MAP_IDS / ARENA_MAPS）与局内三大符灯机制。
 */
export function buildBossAndArenaCodex(
  lampBand: BossCodexLampBand = 'standard',
): BossAndArenaCodexResult {
  const safeBand: BossCodexLampBand =
    lampBand === 'high_lamp' || lampBand === 'eternal_night' ? lampBand : 'standard';
  const preset = BOSS_LAMP_BAND_PRESETS[safeBand];
  const lampMods = getCumulativeLampTierModifiers(preset.previewLampTier);
  const resolvedBoss = resolveLampBossModifiers(
    preset.previewLampTier,
    lampMods.bossHpMult,
    lampMods.bossDamageMult,
  );
  const hpMult = resolvedBoss.bossHpMult;
  const dmgMult = resolvedBoss.bossDamageMult;
  const atkRateMult = lampMods.bossAttackRateMult;
  const p3SpeedMult = lampMods.bossPhase3SpeedMult;
  const highLampActive = resolvedBoss.bossHighLampVariant;

  const formatMult = (m: number): string => `×${Number(m.toFixed(2))}`;
  const summaryParts = [
    `首领血量 ${formatMult(hpMult)}`,
    `首领伤害 ${formatMult(dmgMult)}`,
  ];
  if (atkRateMult > 1) {
    summaryParts.push(`攻势提速 +${Math.round((atkRateMult - 1) * 100)}%`);
  }
  if (p3SpeedMult > 1) {
    summaryParts.push(`三阶吞噬 +${Math.round((p3SpeedMult - 1) * 100)}%`);
  }
  summaryParts.push(
    highLampActive
      ? `第 ${LAMP_HIGH_VARIANT_MIN_TIER} 阶起解锁全部三大高灯变体真招`
      : `常规招式（升至灯阶 ${LAMP_HIGH_VARIANT_MIN_TIER} 起解锁高灯变体真招）`,
  );

  const makeBoss = (spec: {
    readonly id: BossId;
    readonly name: string;
    readonly night: number;
    readonly phases: number;
    readonly phaseThresholdsText: string;
    readonly baseMaxHp: number;
    readonly singleHitCapFrac: number;
    readonly killInkDrops: number;
    readonly exposeWindowText: string;
    readonly regularPatterns: readonly string[];
    readonly highLampVariantTitle: string;
    readonly highLampVariantDetail: string;
    readonly prepAdvice: string;
    readonly accentColor: string;
  }): BossCodexEntry => {
    const scaledMaxHp = Math.round(spec.baseMaxHp * hpMult);
    const singleCastCapDamage = Math.max(1, Math.floor(scaledMaxHp * spec.singleHitCapFrac));
    return {
      id: spec.id,
      name: spec.name,
      night: spec.night,
      eveNight: Math.max(1, spec.night - 1),
      phases: spec.phases,
      phaseThresholdsText: spec.phaseThresholdsText,
      baseMaxHp: spec.baseMaxHp,
      scaledMaxHp,
      singleCastCapDamage,
      singleHitCapPct: Math.round(spec.singleHitCapFrac * 100),
      killInkDrops: spec.killInkDrops,
      exposeWindowText: spec.exposeWindowText,
      regularPatterns: spec.regularPatterns,
      highLampVariantTitle: spec.highLampVariantTitle,
      highLampVariantDetail: spec.highLampVariantDetail,
      highLampActive,
      prepAdvice: spec.prepAdvice,
      accentColor: spec.accentColor,
    };
  };

  const bosses: BossCodexEntry[] = [
    makeBoss({
      id: PAPER_JUDGE_ID,
      name: PAPER_JUDGE_NAME_ZH,
      night: PAPER_JUDGE_NIGHT,
      phases: PAPER_JUDGE_MAX_PHASES,
      phaseThresholdsText: `${Math.round(PAPER_JUDGE_PHASE2_HP_FRAC * 100)}% 血入二阶`,
      baseMaxHp: PAPER_JUDGE_MAX_HP,
      singleHitCapFrac: PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
      killInkDrops: PAPER_JUDGE_KILL_INK_DROPS,
      exposeWindowText: `${PAPER_JUDGE_EXPOSE_DURATION_SEC}s · ${formatMult(PAPER_JUDGE_EXPOSE_DAMAGE_MULT)} 易伤`,
      regularPatterns: [
        '扇形弹幕齐射（二阶强化为 9 矢双波）',
        '墨判裁决环封位与召唤墨灵护卫',
      ],
      highLampVariantTitle: '二阶真招 · 朱笔勾决',
      highLampVariantDetail: `${PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC}s 追踪定线后十字齐射阶梯速墨矢，随后在行者脚下延迟 ${PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC}s 引爆半径 ${PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS} 墨印；侧闪切出十字线并走离脚下印圈，趁收招破防窗口反击。`,
      prepAdvice: `第 ${PAPER_JUDGE_NIGHT - 1} 夜夜市查看「战力估测条」，配齐基础筹/倍灯芯与 T2 兵刃即可稳压阶段。`,
      accentColor: UI_THEME.lanternWarm,
    }),
    makeBoss({
      id: THOUSAND_LANTERNS_ID,
      name: THOUSAND_LANTERNS_NAME_ZH,
      night: THOUSAND_LANTERNS_NIGHT,
      phases: THOUSAND_LANTERNS_MAX_PHASES,
      phaseThresholdsText: `${Math.round(THOUSAND_LANTERNS_PHASE2_HP_FRAC * 100)}% 血入二阶`,
      baseMaxHp: THOUSAND_LANTERNS_MAX_HP,
      singleHitCapFrac: THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
      killInkDrops: THOUSAND_LANTERNS_KILL_INK_DROPS,
      exposeWindowText: highLampActive
        ? `常规 ${THOUSAND_LANTERNS_EXPOSE_DURATION_SEC}s / 真招 ${THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC}s · ${formatMult(THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT)} 易伤`
        : `${THOUSAND_LANTERNS_EXPOSE_DURATION_SEC}s · ${formatMult(THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT)} 易伤`,
      regularPatterns: [
        '四座环绕灯柱交叉光束与烬印灼区封位',
        '二阶追加环幕齐射与灯笼鬼/纸鸢护卫',
      ],
      highLampVariantTitle: '二阶真招 · 走马轮灯',
      highLampVariantDetail: `${THOUSAND_LANTERNS_CAROUSEL_TELEGRAPH_SEC}s 预警后四灯柱连续 ${THOUSAND_LANTERNS_CAROUSEL_WAVES} 波旋扫齐射，随后四柱反转旋向并开 ${THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC}s 破防窗；顺柱旋向绕行，趁露绽瞬间倾泻乘算成牌。`,
      prepAdvice: `第 ${THOUSAND_LANTERNS_NIGHT - 1} 夜夜市务必配齐「×倍率」灯芯并置于「+倍」右侧，借破防窗两轮成牌速压二阶。`,
      accentColor: '#9A6BB8',
    }),
    makeBoss({
      id: INK_SEA_LORD_ID,
      name: INK_SEA_LORD_NAME_ZH,
      night: INK_SEA_LORD_NIGHT,
      phases: INK_SEA_LORD_MAX_PHASES,
      phaseThresholdsText: `${Math.round(INK_SEA_LORD_PHASE2_HP_FRAC * 100)}% / ${Math.round(INK_SEA_LORD_PHASE3_HP_FRAC * 100)}% 三阶段`,
      baseMaxHp: INK_SEA_LORD_MAX_HP,
      singleHitCapFrac: INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
      killInkDrops: INK_SEA_LORD_KILL_INK_DROPS,
      exposeWindowText: highLampActive
        ? `常规 ${INK_SEA_LORD_EXPOSE_DURATION_SEC}s (${formatMult(INK_SEA_LORD_EXPOSE_DAMAGE_MULT)}) / 真招 ${INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC}s (${formatMult(INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT)})`
        : `${INK_SEA_LORD_EXPOSE_DURATION_SEC}s · ${formatMult(INK_SEA_LORD_EXPOSE_DAMAGE_MULT)} 易伤`,
      regularPatterns: [
        `墨海蚀岸逐阶缩圈（三阶安全框内缩 ${INK_SEA_LORD_INSET_P3}）`,
        '深渊触须十字斩、墨潮涌区与二/三阶漩涡弹幕',
      ],
      highLampVariantTitle: '三阶真招 · 墨印裂界',
      highLampVariantDetail: `${INK_SEAL_COLLAPSE_TELEGRAPH_SEC}s 预警交替判定内圈（半径 ${INK_SEAL_COLLAPSE_BOUNDARY_R}）或外环安全区并伴四隅缓速墨球，躲入安全区即可趁收招 ${INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC}s 的 ${formatMult(INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT)} 强化破防猛攻！`,
      prepAdvice: `第 ${INK_SEA_LORD_NIGHT - 1} 夜夜市兼顾 3–4 次硬扛容错与摸牌周转，单发触及 ${Math.round(INK_SEA_LORD_SINGLE_HIT_CAP_FRAC * 100)}% 上限时靠高频成牌连打稳斩。`,
      accentColor: '#52C4A8',
    }),
  ];

  const shallowPct = Math.round(SHALLOW_INK_SPEED_MULT * 100);
  const frostPct = Math.round(FROST_GLAZE_SPEED_MULT * 100);
  const arenas: ArenaMapCodexEntry[] = ALL_ARENA_MAP_IDS.map((id) => {
    const meta = ARENA_MAPS[id];
    const isDefault = id === DEFAULT_ARENA_MAP_ID;
    const isWindingPavilion = id === 'winding_pavilion';
    const obstacles = meta.config.obstacles ?? [];
    const terrainZones = meta.config.terrainZones ?? [];
    const pillarCount = obstacles.length;

    let ruleSummary: string;
    let tacticalTip: string;
    if (isDefault) {
      ruleSummary =
        '四方无遮拦宣纸庭院，走位与弹幕轨迹完全直观透明；全部每日挑战均固定于本场公平竞速。';
      tacticalTip = '适合全流派大开大合绕圈风筝与大范围清场，无视地形阻隔。';
    } else if (isWindingPavilion) {
      ruleSummary = `宽画卷格局内置 ${pillarCount} 座八角雕石灯柱（顺滑绕行并截停敌方弹幕，我方弹幕与法术无阻）与南北曲水浅滩（地面涉水移速 ${shallowPct}%，冲刺、中央干爽石桥、浮空敌与首领不受限）。`;
      tacticalTip = '借石柱天然挡掉纸鸢/判官弹幕，绕中央石桥卡口极利阵图师布设三才墨阵。';
    } else if (id === 'bamboo_grove') {
      ruleSummary = `竹影寒庭格局内置 ${pillarCount} 簇六向寒竹掩体（顺滑绕行并截停敌方弹幕，我方弹幕与法术无阻）与外环 ${terrainZones.length} 条霜径加速带（地面踏霜移速 ${frostPct}%，冲刺、浮空敌与首领不受限）。`;
      tacticalTip =
        '借六簇寒竹切线遮挡纸鸢/判官直线弹幕，贴外环霜径提速风筝拉扯怪潮或快速拉开阵图师三才桩距。';
    } else {
      const blockingCount = obstacles.filter((o) => o.blocksEnemyProjectiles).length;
      const featureParts: string[] = [];
      if (pillarCount > 0) {
        featureParts.push(
          blockingCount > 0
            ? `内置 ${pillarCount} 处场内掩体（可顺滑绕行并截停敌方弹幕，我方弹幕与法术无阻）`
            : `内置 ${pillarCount} 处场内地形阻隔（可顺滑绕行规避追击）`,
        );
      }
      if (terrainZones.length > 0) {
        const finiteMults = terrainZones
          .map((z) => z.speedMult)
          .filter((m) => Number.isFinite(m));
        const minSpeedMult = finiteMults.length > 0 ? Math.min(...finiteMults) : 1;
        const maxSpeedMult = finiteMults.length > 0 ? Math.max(...finiteMults) : 1;
        if (minSpeedMult < 1 && maxSpeedMult <= 1) {
          featureParts.push(
            `${terrainZones.length} 处地形缓行区（地面移速 ${Math.round(minSpeedMult * 100)}%，冲刺、浮空敌与首领不受限）`,
          );
        } else if (maxSpeedMult > 1 && minSpeedMult >= 1) {
          featureParts.push(
            `${terrainZones.length} 处地形增速区（地面移速 ${Math.round(maxSpeedMult * 100)}%）`,
          );
        } else {
          featureParts.push(`${terrainZones.length} 处特色地形区域`);
        }
      }
      const tagSummary = meta.tagsZh
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
        .join(' / ');
      ruleSummary =
        featureParts.length > 0
          ? `${meta.subtitleZh}；${featureParts.join('，')}。`
          : tagSummary.length > 0
            ? `${meta.subtitleZh}（格局特征：${tagSummary}）。`
            : `${meta.subtitleZh}。`;

      const featureTags = meta.tagsZh
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !t.includes('×'))
        .slice(0, 2);
      if (blockingCount > 0 && terrainZones.length > 0) {
        tacticalTip = '善用场内掩体挡掉远程弹幕，并结合地形分区拉扯怪潮节奏与走位路径。';
      } else if (blockingCount > 0) {
        tacticalTip = '善用场内掩体截停远程弹幕，贴掩体绕行拉扯近战墨潮并稳抓出牌时机。';
      } else if (terrainZones.length > 0) {
        tacticalTip = '留意地面特殊地形区移速变化，善用纸灯冲刺跨越并借地形风筝追兵。';
      } else {
        tacticalTip = `结合本场「${featureTags.length > 0 ? featureTags.join('、') : meta.nameZh}」格局特征灵活走位清场。`;
      }
    }

    return {
      id,
      name: meta.nameZh,
      subtitle: meta.subtitleZh,
      dimensionsLabel: `${meta.config.width}×${meta.config.height}`,
      tags: meta.tagsZh,
      ruleSummary,
      tacticalTip,
      accentColor: getArenaMapAccentColor(id),
      isDefault,
    };
  });

  const clearerPct = Math.round((MIDGAME_CLEARER_MOVE_MULT - 1) * 100);
  const mechanics: ArenaMilestoneMechanicEntry[] = [
    {
      id: 'night1_lantern',
      name: '初夜指引纸灯',
      nightsLabel: `第 1 夜（${NIGHT1_LANTERN_SPAWN_TIMES_SEC.map((s) => `${s}s`).join(' / ')}）`,
      accentColor: UI_THEME.lanternWarm,
      summary: '站圈蓄能或近距出成牌即可引爆清场冲击波、补摸 1 牌并额外掉落墨滴，助新手稳过首夜并充实首店启动资金。',
    },
    {
      id: 'ink_wellspring',
      name: '聚墨阵眼',
      nightsLabel: `第 ${INK_WELLSPRING_NIGHTS.join('/')} 夜（${INK_WELLSPRING_SPAWN_TIME_SEC}s）`,
      accentColor: '#52C4A8',
      summary: '中后期里程碑夜刷出聚墨阵眼，蓄满或近距出成牌激活即炸散周遭墨灵并爆出丰厚墨滴补足构筑资金。',
    },
    {
      id: 'midgame_dual_lanterns',
      name: '中夜互斥双符灯',
      nightsLabel: `第 ${MIDGAME_DUAL_LANTERN_NIGHTS.join('/')} 夜（${MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC}s）`,
      accentColor: '#9A6BB8',
      summary: `站圈或冲刺穿圈点亮（破军灯亦可近距出成牌），点一消一按需择一：「破军灯」施 ${formatMult(MIDGAME_BREAKER_VULN_MULT)} 破甲易伤、破盾并沉默反弹（首领免疫）；「清街灯」清弹幕减速、回满冲刺并享 ${MIDGAME_CLEARER_BUFF_SEC}s 移速/摸牌 +${clearerPct}%。`,
    },
  ];

  const eliteFirstNight = resolveEliteFirstNight();
  const standardDualAffixFirstNight = resolveStandardDualAffixFirstNight();

  const enemyMoveSpeedMult = lampMods.enemyMoveSpeedMult;
  const enemyProjectileSpeedMult = lampMods.enemyProjectileSpeedMult;
  const enemyHpNightGrowthFactor = lampMods.enemyHpNightGrowthFactor;
  const dualAffixEliteRatePct = Math.round(lampMods.dualAffixEliteRate * 100);
  const enemyScalingParts = [
    safeBand === 'high_lamp'
      ? `每夜血量 ×${enemyHpNightGrowthFactor.toFixed(2)}（9 阶起 ×1.40）`
      : `每夜血量 ×${enemyHpNightGrowthFactor.toFixed(2)}`,
    enemyMoveSpeedMult > 1
      ? `敌速 +${Math.round((enemyMoveSpeedMult - 1) * 100)}%`
      : '移速 ×1.00（5 阶起 +10%）',
  ];
  if (enemyProjectileSpeedMult > 1) {
    enemyScalingParts.push(`弹速 +${Math.round((enemyProjectileSpeedMult - 1) * 100)}%`);
  }
  enemyScalingParts.push(
    dualAffixEliteRatePct > 0
      ? `第 ${DUAL_AFFIX_ELITE_MIN_NIGHT} 夜起双词缀保底 ${dualAffixEliteRatePct}%`
      : `第 ${standardDualAffixFirstNight} 夜起现双词缀精英`,
  );
  const enemyLampScalingSummary = `${preset.previewLampTier} 阶${safeBand === 'standard' ? '基准' : safeBand === 'high_lamp' ? '高灯' : '永夜'}：${enemyScalingParts.join(' · ')}`;

  const enemies: EnemyCodexEntry[] = (Object.keys(ENEMY_CODEX_METADATA) as EnemyId[])
    .map((id, orderIndex) => {
    const def = ENEMY_DEFS[id];
    const meta = ENEMY_CODEX_METADATA[id];
    const debutNight = resolveEnemyDebutNight(id);
    const isFlying = isFlyingEnemyKind(id);
    const terrainTag = isFlying
      ? '浮空 · 无视地形'
      : id === 'ink_frog'
        ? '跃扑无视地形'
        : null;
    const inkDropRangeLabel =
      def.inkMin === def.inkMax ? `${def.inkMin} 墨` : `${def.inkMin}–${def.inkMax} 墨`;
    return {
      orderIndex,
      entry: {
        id,
        name: def.nameZh,
        debutNight,
        debutLabel: `第 ${debutNight} 夜登场`,
        roleCategory: meta.roleCategory,
        roleTag: meta.roleTag,
        isFlying,
        terrainTag,
        baseHp: def.baseHp,
        baseSpeed: def.baseSpeed,
        scaledSpeed: Math.round(def.baseSpeed * enemyMoveSpeedMult),
        speedScaled: enemyMoveSpeedMult > 1,
        baseContactDamage: def.baseContactDamage,
        inkDropRangeLabel,
        knockbackResistPct: Math.round(def.knockbackResist * 100),
        behaviorSummary: meta.behaviorSummary,
        counterplayTip: meta.counterplayTip,
        accentColor: meta.accentColor,
        isNewRoster: meta.isNewRoster,
      } satisfies EnemyCodexEntry,
    };
  })
    .sort((a, b) => a.entry.debutNight - b.entry.debutNight || a.orderIndex - b.orderIndex)
    .map((x) => x.entry);

  const eliteRateBonusPct = Math.round(lampMods.eliteSpawnRateDelta * 100);
  const eliteRuleSummary =
    dualAffixEliteRatePct > 0
      ? `全夜精英率 +${eliteRateBonusPct}% · 第 ${DUAL_AFFIX_ELITE_MIN_NIGHT} 夜起双词缀保底 ${dualAffixEliteRatePct}%（第 ${standardDualAffixFirstNight} 夜起随夜递增）`
      : `常规第 ${eliteFirstNight} 夜起出精英、第 ${standardDualAffixFirstNight} 夜起现双词缀（灯阶 2 起全夜精英率 +10%，灯阶 ${LAMP_HIGH_VARIANT_MIN_TIER} 起第 ${DUAL_AFFIX_ELITE_MIN_NIGHT} 夜即保底双词缀）`;

  const eliteAffixes: EliteAffixCodexEntry[] = ALL_ENEMY_AFFIXES.map((id) => {
    const meta = ELITE_AFFIX_CODEX_METADATA[id];
    return {
      id,
      name: meta.name,
      headGlyph: meta.headGlyph,
      shortBadge: meta.shortBadge,
      effectSummary: meta.effectSummary,
      counterplayTip: meta.counterplayTip,
      accentColor: meta.accentColor,
    };
  });

  return {
    lampBand: safeBand,
    previewLampTier: preset.previewLampTier,
    lampBandTitle: preset.title,
    lampBandSummary: summaryParts.join(' · '),
    bossHpMult: hpMult,
    bossDamageMult: dmgMult,
    bossAttackRateMult: atkRateMult,
    bossPhase3SpeedMult: p3SpeedMult,
    highLampActive,
    enemyMoveSpeedMult,
    enemyProjectileSpeedMult,
    enemyHpNightGrowthFactor,
    dualAffixEliteRatePct,
    enemyLampScalingSummary,
    eliteFirstNight,
    standardDualAffixFirstNight,
    eliteRuleSummary,
    bosses,
    arenas,
    mechanics,
    enemies,
    eliteAffixes,
    totalMajorEntries: bosses.length + arenas.length,
  };
}
