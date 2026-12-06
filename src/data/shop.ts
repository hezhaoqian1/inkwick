import type { WickDefinition, WickRarity } from '../sim/cards/types';
import type { SectType, WalkerId, WeaponId, WeaponTier } from '../sim/contracts';
import type { StatModifierSet } from './walkers';

export interface ShopShelfConfig {
  readonly weapons: number;
  readonly wicks: number;
  readonly items: number;
  readonly cardPacks: number;
  readonly manuals: number;
}

export interface ShopRerollConfig {
  /** 每夜首次刷新基础价格 */
  readonly basePrice: number;
  /** 同一夜内每次额外刷新递增价格 */
  readonly incrementPerReroll: number;
  /** 每隔多少夜基础刷新价 +1 */
  readonly nightsPerBaseStep: number;
}

export interface ShopInterestConfig {
  /** 每持有多少未花墨滴产生 1 点利息 */
  readonly inkPerInterest: number;
  /** 单夜利息上限 */
  readonly maxInterest: number;
}

export interface DeckServicePricing {
  /** 加牌基础价与单局递增 */
  readonly addCardBasePrice: number;
  readonly addCardIncrement: number;
  /** 焚化（删牌）基础价与单局递增 */
  readonly incinerateBasePrice: number;
  readonly incinerateIncrement: number;
  /** 单夜最多允许焚化的次数（防止无限极速瘦身） */
  readonly incineratePerNightLimit: number;
  /** 牌库硬下限张数（低于此数禁止焚化） */
  readonly minDeckSize: number;
  /** 琉璃碎裂牌库保护阈值（牌库总张数 ≤ 此值时免疫碎裂） */
  readonly glazeShatterMinDeckProtection: number;
  /** 封蜡服务额外递增（叠加在具体蜡封基础价之上） */
  readonly applySealIncrement: number;
  /** 符牌包价格与三选一配置 */
  readonly cardPackPrice: number;
  readonly cardPackOfferCount: number;
  readonly cardPackPickCount: number;
  /** 出售已有灯芯的墨滴返还比例 */
  readonly wickSellRefundRate: number;
  /** M2 染墨（改元素）基础价、递增与单夜限次 */
  readonly dyeBasePrice: number;
  readonly dyeIncrement: number;
  readonly dyePerNightLimit: number;
  /** M2 调点（点数 ±1）基础价、递增与单夜限次 */
  readonly tuneBasePrice: number;
  readonly tuneIncrement: number;
  readonly tunePerNightLimit: number;
  /** M2 拓印（复制符牌）基础价、递增、单夜限次、牌库上限与同点同色上限 */
  readonly duplicateBasePrice: number;
  readonly duplicateIncrement: number;
  readonly duplicatePerNightLimit: number;
  readonly maxDeckSize: number;
  readonly maxCopiesPerRankElement: number;
  /** M2 秘籍卷轴包（3 选 1 升牌型诀谱）价格 */
  readonly manualPackPrice: number;
}

/**
 * 稀有属性「并蒂」(Dual-Sect) 夜市与构筑制衡常量（对齐 docs/BALANCE.md §1.3）
 */
export interface DualSectShopConfig {
  /** 槽内同时装备的「并蒂」灯芯硬上限，物理杜绝 5+3 / 5+5 核爆 */
  readonly maxEquippedDualSectWicks: number;
  /** 专属并蒂灯芯定价相对同稀有度常规灯芯的溢价区间 */
  readonly exclusivePriceMultMin: number;
  readonly exclusivePriceMultMax: number;
  /** 夜市刷新时，非并蒂元素灯芯随机获得「并蒂」词条的概率（按前期/中期/后期） */
  readonly randomAffixChanceByPhase: Readonly<{
    early: number;
    mid: number;
    late: number;
  }>;
  /** 夜市随机赋予「并蒂」词条时的售价溢价倍率 */
  readonly randomAffixPriceMult: number;
  /** 严禁生成「元素 + 杂家」或「杂家 + 杂家」并蒂 */
  readonly forbidMiscDualSect: true;
  /** 严禁生成同门双写并蒂（secondarySect !== sect） */
  readonly forbidSameSect: true;
}

export interface ShopItemDefinition {
  readonly id: string;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly price: number;
  readonly statModifiers: StatModifierSet;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly shortEffect: string;
  readonly flavor: string;
  readonly minNight?: number;
  readonly maxOwned?: number;
  readonly synergyTag?: string;
  readonly affinitySects?: readonly SectType[];
}

export type CardPackKind =
  | 'standard'
  | 'element_focused'
  | 'straight_scroll'
  | 'heavy_rank'
  | 'wax_sealed'
  | 'imperial_treasury';

export interface CardPackDefinition {
  readonly id: string;
  readonly kind: CardPackKind;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly price: number;
  readonly offerCount: number;
  readonly pickCount: number;
  readonly minNight: number;
  readonly guaranteedSeal: boolean;
  readonly synergyTag: string;
  readonly affinitySects?: readonly SectType[];
  readonly shortEffect: string;
  readonly flavor: string;
}

export type ManualPackKind =
  | 'standard'
  | 'sect_codex'
  | 'high_hand'
  | 'double_scroll'
  | 'grandmaster_tome';

export interface ManualPackDefinition {
  readonly id: string;
  readonly kind: ManualPackKind;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly price: number;
  readonly offerCount: number;
  readonly pickCount: number;
  readonly levelsPerPick: number;
  readonly guaranteedAffinityCount: number;
  readonly minNight: number;
  readonly highHandOnly?: boolean;
  readonly excludeHighCardUnlessBuild?: boolean;
  readonly synergyTag: string;
  readonly affinitySects?: readonly SectType[];
  readonly shortEffect: string;
  readonly flavor: string;
}

export type WeaponRoleKind = 'melee' | 'projectile' | 'aura' | 'orbit' | 'hazard';

export interface WeaponShopSpec {
  readonly id: WeaponId;
  readonly name: string;
  readonly basePrice: number;
  readonly roleKind: WeaponRoleKind;
  readonly roleTag: string;
  readonly baseDamage: number;
  readonly cooldownSec: number;
  readonly rangePx: number;
  readonly tierDamageScale: Readonly<Record<WeaponTier, number>>;
  readonly tierPerkByTier: Readonly<Record<WeaponTier, string>>;
  readonly shortEffect: string;
  readonly affinitySects: readonly SectType[];
  readonly flavor: string;
}

export interface WeaponShopAffinityConfig {
  /** 持有未满阶（T1–T3）同名兵刃时，该兵刃在货架的刷新权重倍率（助合成升阶并保留换装空间） */
  readonly ownedMergeAffinityMult: number;
  /** 中后期（第 6 夜起）命中已持有同名兵刃时，将货架阶位向已持有可合成阶位轻推的概率 */
  readonly matchOwnedTierBoost: number;
  /** 已装备灯芯所属门派命中兵刃 affinitySects 时的温和刷新权重倍率 */
  readonly sectAffinityMult: number;
}

export interface WeaponTierStatSummary {
  readonly weaponId: WeaponId;
  readonly tier: WeaponTier;
  readonly damage: number;
  readonly cooldownSec: number;
  readonly perk: string;
  readonly summaryText: string;
}

/** 夜市货架固定配比（总计 8 格） */
export const SHOP_SHELF_CONFIG: ShopShelfConfig = {
  weapons: 2,
  wicks: 2,
  items: 2,
  cardPacks: 1,
  manuals: 1,
};

/** 夜市刷新定价规则（N1–N2 保持 4/6/8 平缓入门；N3 起按夜阶平稳抬升基础价并加强连刷防滥刷斜率） */
export const SHOP_REROLL_CONFIG: ShopRerollConfig = {
  basePrice: 4,
  incrementPerReroll: 2,
  nightsPerBaseStep: 2,
};

/**
 * 夜市刷新分阶段递增参数（对齐 docs/BALANCE.md §17）：
 * - 第 1–2 夜：首刷 4 墨、每刷 +2 墨（4 / 6 / 8 / 10），保护前两夜精准找牌体验；
 * - 第 3–6 夜：首刷 5–6 墨、每刷 +3 墨，第 4 刷起（rerollCount >= 3）额外触发防狂刷二阶加价（步长 +2）；
 * - 第 7–13 夜：首刷 7–10 墨、每刷 +4 墨，第 4 刷起二阶加价（步长 +4）；
 * - 第 14–20 夜：首刷 10–13 墨、每刷 +6 墨，第 4 刷起二阶加价（步长 +6）。
 */
export const SHOP_REROLL_ESCALATION = {
  freeBaselineNights: 2,
  surgeThresholdRerolls: 3,
  earlyStepN3ToN6: 3,
  midStepN7ToN13: 4,
  lateStepN14Plus: 6,
  earlySurgeStep: 2,
  midSurgeStep: 4,
  lateSurgeStep: 6,
} as const;

/** 夜市墨滴利息规则：每 25 墨滴 +1，上限 +5（125 墨滴吃满） */
export const SHOP_INTEREST_CONFIG: ShopInterestConfig = {
  inkPerInterest: 25,
  maxInterest: 5,
};

/** 夜市牌组操作定价与防退化参数（按 designer 审校收紧纯色删牌控速） */
export const DECK_SERVICE_PRICING: DeckServicePricing = {
  addCardBasePrice: 10,
  addCardIncrement: 3,
  incinerateBasePrice: 16,
  incinerateIncrement: 6,
  incineratePerNightLimit: 1,
  minDeckSize: 15,
  glazeShatterMinDeckProtection: 5,
  applySealIncrement: 2,
  cardPackPrice: 14,
  cardPackOfferCount: 3,
  cardPackPickCount: 1,
  wickSellRefundRate: 0.5,
  dyeBasePrice: 12,
  dyeIncrement: 4,
  dyePerNightLimit: 1,
  tuneBasePrice: 10,
  tuneIncrement: 3,
  tunePerNightLimit: 1,
  duplicateBasePrice: 18,
  duplicateIncrement: 6,
  duplicatePerNightLimit: 1,
  maxDeckSize: 52,
  maxCopiesPerRankElement: 6,
  manualPackPrice: 16,
};

/** 稀有属性「并蒂」夜市与构筑规则常量（M0/M1 仅投放 6 个专属并蒂，随机并蒂词条暂关） */
export const DUAL_SECT_SHOP_CONFIG: DualSectShopConfig = {
  maxEquippedDualSectWicks: 2,
  exclusivePriceMultMin: 1.4,
  exclusivePriceMultMax: 1.5,
  randomAffixChanceByPhase: {
    early: 0,
    mid: 0,
    late: 0,
  },
  randomAffixPriceMult: 1.45,
  forbidMiscDualSect: true,
  forbidSameSect: true,
};

/** 灯芯货架稀有度刷新权重（按前期 1–6 夜 / 中期 7–13 夜 / 后期 14–20 夜推进） */
export const WICK_RARITY_WEIGHTS_BY_PHASE: Readonly<{
  early: Readonly<Record<WickRarity, number>>;
  mid: Readonly<Record<WickRarity, number>>;
  late: Readonly<Record<WickRarity, number>>;
}> = {
  early: { common: 66, uncommon: 26, rare: 7, legendary: 1 },
  mid: { common: 44, uncommon: 34, rare: 17, legendary: 5 },
  late: { common: 26, uncommon: 34, rare: 28, legendary: 12 },
};

/** 灯芯货架池构筑亲和与双并蒂防死槽配置 */
export interface WickShopAffinityConfig {
  /** 玩家已有 1 枚同门灯芯时，该门派灯芯刷新权重倍率 */
  readonly singleMatchMult: number;
  /** 玩家已有 ≥2 枚同门灯芯时，该门派灯芯刷新权重倍率（助 3 档/5 档构筑成型并保留转阵空间） */
  readonly multiMatchMult: number;
  /** 尚未装备灯芯时，元素特化行者本命门派的温和首夜亲和倍率 */
  readonly walkerSignatureMult: number;
  /** 已装备 2 枚「并蒂」达硬上限时，从货架候选剔除不可购买的专属并蒂防死槽 */
  readonly avoidUnbuyableTwinWhenCapped: true;
}

export const WICK_SHOP_AFFINITY_CONFIG: WickShopAffinityConfig = {
  singleMatchMult: 1.35,
  multiMatchMult: 1.65,
  walkerSignatureMult: 1.25,
  avoidUnbuyableTwinWhenCapped: true,
};

export const WALKER_SIGNATURE_SECT: Readonly<Partial<Record<WalkerId, SectType>>> = {
  book_burner: 'ember',
  frost_wanderer: 'frost',
  thunder_disciple: 'thunder',
  faceless_actor: 'shadow',
};

export const WICK_ROLE_TAGS_BY_SECT: Readonly<Record<SectType, string>> = {
  ember: '推散牌/两对',
  frost: '推同素/同顺',
  thunder: '推顺子/连锁',
  shadow: '推三条/重牌',
  misc: '杂家通用',
};

/**
 * 为灯芯生成简短中文构筑职能/推牌标签（夜市 2 秒决策提示，严禁包含英文枚举）。
 */
export function deriveWickSynergyTag(
  def: Pick<
    WickDefinition,
    'id' | 'sect' | 'secondarySect' | 'scoringRules' | 'ruleModifiers' | 'eventHooks'
  >,
): string {
  if (
    def.id === 'wick_night_peddler' ||
    (def.ruleModifiers?.shopPriceMult !== undefined && def.ruleModifiers.shopPriceMult < 1)
  ) {
    return '全场85折';
  }
  if (def.secondarySect !== undefined && def.secondarySect !== def.sect) {
    return '双门融合';
  }
  if (def.ruleModifiers?.allCardsScore) {
    return '全牌计分';
  }
  if (
    def.ruleModifiers?.straightMinCards !== undefined ||
    def.ruleModifiers?.straightMaxGap !== undefined
  ) {
    return '改顺子规则';
  }
  if (def.ruleModifiers?.flushMinCards !== undefined) {
    return '改同素规则';
  }
  if (def.ruleModifiers?.allowPairFusion) {
    return '对子可融合';
  }

  const rules = def.scoringRules;
  if (rules && rules.length > 0) {
    if (rules.some((rule) => (rule.spellModifier?.formationKeepNodes ?? 0) > 0)) {
      return '三才留桩';
    }
    if (rules.some((rule) => rule.dynamic?.kind === 'per_enemies_inside_formation')) {
      return '三才聚阵';
    }
    if (rules.some((rule) => (rule.condition?.minFormationNodes ?? 0) > 0)) {
      return '墨阵引爆';
    }
    if (
      rules.some(
        (rule) =>
          rule.condition?.requiresFusion ||
          (rule.condition?.fusionTypes !== undefined && rule.condition.fusionTypes.length > 0),
      )
    ) {
      return '推融合';
    }
    const sealOnlyRule = rules.find(
      (rule) => rule.condition?.cardSeals !== undefined && rule.condition.cardSeals.length > 0,
    );
    if (sealOnlyRule?.condition?.cardSeals) {
      const seals = sealOnlyRule.condition.cardSeals;
      if (seals.length === 1 && seals[0] === 'cinnabar') {
        return '朱砂蜡封';
      }
      if (seals.length === 1 && seals[0] === 'glaze') {
        return '琉璃蜡封';
      }
      return '蜡封专精';
    }
    if (rules.some((rule) => rule.condition?.maxHandSizeAfterCast === 0)) {
      return '清手爆发';
    }
    if (rules.some((rule) => rule.dynamic?.kind === 'per_empty_wick_slot')) {
      return '空槽独立';
    }
    if (
      rules.some((rule) => {
        const handTypes = rule.condition?.handTypes;
        if (!handTypes) return false;
        return (
          handTypes.includes('straight') ||
          (handTypes.includes('straight_flush') && !handTypes.includes('flush'))
        );
      })
    ) {
      return '推顺子';
    }
    if (rules.some((rule) => rule.condition?.handTypes?.includes('flush'))) {
      return '推同素';
    }
    if (
      rules.some((rule) => {
        const handTypes = rule.condition?.handTypes;
        return Boolean(
          handTypes && handTypes.includes('two_pair') && handTypes.includes('full_house'),
        );
      })
    ) {
      return '推两对/葫芦';
    }
    if (
      rules.some((rule) =>
        rule.condition?.handTypes?.some(
          (ht) =>
            ht === 'three_of_a_kind' ||
            ht === 'full_house' ||
            ht === 'four_of_a_kind' ||
            ht === 'five_of_a_kind',
        ),
      )
    ) {
      return '推三条/重牌';
    }
    if (
      rules.some((rule) =>
        rule.condition?.handTypes?.some((ht) => ht === 'pair' || ht === 'two_pair'),
      )
    ) {
      return '推对子/两对';
    }
    const hasMultiScoringPrimaryRule = rules.some(
      (rule) =>
        (rule.condition?.minScoringCards ?? 0) >= 2 &&
        !rule.condition?.handTypes?.includes('high_card'),
    );
    if (
      rules.some(
        (rule) =>
          rule.condition?.handTypes?.includes('high_card') ||
          (rule.condition?.minNonScoringCards ?? 0) > 0 ||
          rule.dynamic?.kind === 'per_non_scoring_card',
      )
    ) {
      if (
        !hasMultiScoringPrimaryRule ||
        rules.some((rule) => rule.dynamic?.kind === 'per_non_scoring_card')
      ) {
        return '伴随弃牌';
      }
      return def.sect === 'ember' ? '烬焰增幅' : '多牌增幅';
    }
    if (rules.some((rule) => rule.phase === 'on_held_card')) {
      return '留手增益';
    }
  }

  if (def.eventHooks && def.eventHooks.length > 0) {
    return '事件联动';
  }

  return WICK_ROLE_TAGS_BY_SECT[def.sect];
}

/** 道具货架稀有度刷新权重（按前期 1–6 夜 / 中期 7–13 夜 / 后期 14–20 夜推进；单件按池容校正，前期绝品权重为 0） */
export const ITEM_RARITY_WEIGHTS_BY_PHASE: Readonly<{
  early: Readonly<Record<WickRarity, number>>;
  mid: Readonly<Record<WickRarity, number>>;
  late: Readonly<Record<WickRarity, number>>;
}> = {
  early: { common: 68, uncommon: 28, rare: 4, legendary: 0 },
  mid: { common: 36, uncommon: 34, rare: 22, legendary: 12 },
  late: { common: 18, uncommon: 26, rare: 34, legendary: 28 },
};

/** 符牌包货架稀有度刷新权重（按前期 1–6 夜 / 中期 7–13 夜 / 后期 14–20 夜推进；前期绝品权重为 0） */
export const CARD_PACK_RARITY_WEIGHTS_BY_PHASE: Readonly<{
  early: Readonly<Record<WickRarity, number>>;
  mid: Readonly<Record<WickRarity, number>>;
  late: Readonly<Record<WickRarity, number>>;
}> = {
  early: { common: 56, uncommon: 38, rare: 6, legendary: 0 },
  mid: { common: 26, uncommon: 38, rare: 26, legendary: 10 },
  late: { common: 14, uncommon: 26, rare: 36, legendary: 24 },
};

/** 秘籍卷轴货架稀有度刷新权重（按前期 1–6 夜 / 中期 7–13 夜 / 后期 14–20 夜推进；前期绝品权重为 0） */
export const MANUAL_PACK_RARITY_WEIGHTS_BY_PHASE: Readonly<{
  early: Readonly<Record<WickRarity, number>>;
  mid: Readonly<Record<WickRarity, number>>;
  late: Readonly<Record<WickRarity, number>>;
}> = {
  early: { common: 58, uncommon: 36, rare: 6, legendary: 0 },
  mid: { common: 26, uncommon: 34, rare: 30, legendary: 10 },
  late: { common: 14, uncommon: 24, rare: 36, legendary: 26 },
};

/** 计算第 night 夜、本夜已刷新 rerollCount 次时的下次刷新价格（N1–N2 保持 4/6/8；N3+ 按夜阶与连刷次数递增） */
export function getShopRerollPrice(night: number, rerollCount: number, priceMult = 1): number {
  const safeNight = Number.isFinite(night) ? Math.max(1, Math.floor(night)) : 1;
  const safeCount = Number.isFinite(rerollCount) ? Math.max(0, Math.floor(rerollCount)) : 0;
  const safeMult = Number.isFinite(priceMult) && priceMult > 0 ? priceMult : 1;

  if (safeNight <= SHOP_REROLL_ESCALATION.freeBaselineNights) {
    const raw = SHOP_REROLL_CONFIG.basePrice + safeCount * SHOP_REROLL_CONFIG.incrementPerReroll;
    return Math.max(1, Math.round(raw * safeMult));
  }

  const base =
    SHOP_REROLL_CONFIG.basePrice +
    Math.floor((safeNight - 1) / SHOP_REROLL_CONFIG.nightsPerBaseStep);
  const linearStep =
    safeNight <= 6
      ? SHOP_REROLL_ESCALATION.earlyStepN3ToN6
      : safeNight <= 13
        ? SHOP_REROLL_ESCALATION.midStepN7ToN13
        : SHOP_REROLL_ESCALATION.lateStepN14Plus;
  const surgeStep =
    safeNight <= 6
      ? SHOP_REROLL_ESCALATION.earlySurgeStep
      : safeNight <= 13
        ? SHOP_REROLL_ESCALATION.midSurgeStep
        : SHOP_REROLL_ESCALATION.lateSurgeStep;
  const extraBeyondThreshold = Math.max(
    0,
    safeCount - (SHOP_REROLL_ESCALATION.surgeThresholdRerolls - 1),
  );
  const quadraticSurge = ((extraBeyondThreshold * (extraBeyondThreshold + 1)) / 2) * surgeStep;
  const raw = base + safeCount * linearStep + quadraticSurge;
  return Math.max(1, Math.round(raw * safeMult));
}

/** 计算夜末结算利息（可选 maxInterestOverride 支持每日异象「惜墨守财」上限 +2 等规则） */
export function calculateShopInterest(
  currentInk: number,
  maxInterestOverride?: number,
): number {
  if (currentInk <= 0) return 0;
  const maxCap =
    maxInterestOverride !== undefined && Number.isFinite(maxInterestOverride)
      ? Math.max(0, Math.floor(maxInterestOverride))
      : SHOP_INTEREST_CONFIG.maxInterest;
  return Math.min(maxCap, Math.floor(currentInk / SHOP_INTEREST_CONFIG.inkPerInterest));
}

/**
 * 32 个原创水墨夜市属性道具（10 凡品 / 10 良品 / 8 珍品 / 4 绝品）：
 * - 严格对齐 src/sim/contracts.ts `PlayerStats` 全部 13 项属性及单位
 *   （`damagePct` / `attackSpeed` / `range` / `drawSpeed` 为 1.0 起步倍率增量；`dodge` / `critChance` 为 0..1 比例）
 * - 清晰的正负取舍 + `minNight` 阶段解锁 + `maxOwned` 限持防堆叠 + `affinitySects` 构筑亲和，服务 2 秒一眼看懂的夜市决策。
 */
export const SHOP_ITEMS: readonly ShopItemDefinition[] = [
  // =========================================================================
  // 凡品 (common) — 10 件
  // =========================================================================
  {
    id: 'xuan_paper_vest',
    name: '宣纸夹袄',
    rarity: 'common',
    price: 12,
    statModifiers: { maxHp: 24, armor: 3, moveSpeedPct: -0.04 },
    pros: ['+24 最大生命', '+3 护甲'],
    cons: ['-4% 移速'],
    shortEffect: '厚实保命，步履略沉',
    flavor: '“千层生宣浆洗缝就，刀剪难穿，只是沾露后沉了些。”',
    maxOwned: 4,
    synergyTag: '厚甲保命',
    affinitySects: ['ember', 'frost'],
  },
  {
    id: 'cinnabar_tea',
    name: '朱砂安神茶',
    rarity: 'common',
    price: 14,
    statModifiers: { hpRegen: 3, maxHp: 15 },
    pros: ['+3 生命回复/秒', '+15 最大生命'],
    cons: [],
    shortEffect: '稳健续航与气血',
    flavor: '“茶摊老叟半夜现煎，喝罢手不抖，出牌也稳。”',
    maxOwned: 3,
    synergyTag: '稳健续航',
    affinitySects: ['ember', 'misc'],
  },
  {
    id: 'bamboo_sandals',
    name: '青竹草履',
    rarity: 'common',
    price: 12,
    statModifiers: { moveSpeedPct: 0.12, dodge: 0.06, armor: -1 },
    pros: ['+12% 移速', '+6% 闪避'],
    cons: ['-1 护甲'],
    shortEffect: '轻身走位，护甲略薄',
    flavor: '“湿青竹篾编得贴脚，踩墨水不滑。”',
    maxOwned: 4,
    synergyTag: '轻身走位',
    affinitySects: ['thunder', 'shadow'],
  },
  {
    id: 'wolf_hair_tip',
    name: '狼毫笔尖',
    rarity: 'common',
    price: 15,
    statModifiers: { damagePct: 0.12, critChance: 0.05 },
    pros: ['+12% 伤害', '+5% 暴击'],
    cons: [],
    shortEffect: '锋利增伤并提暴击',
    flavor: '“只取冬狼脊毫三钱，落笔见骨。”',
    synergyTag: '锋利增伤',
    affinitySects: ['ember', 'shadow'],
  },
  {
    id: 'brass_abacus',
    name: '响铜算盘',
    rarity: 'common',
    price: 14,
    statModifiers: { attackSpeed: 0.14, range: -0.05 },
    pros: ['+14% 攻速'],
    cons: ['-5% 射程'],
    shortEffect: '快节奏输出，射程微缩',
    flavor: '“珠落如雨，算得越快，下手越紧。”',
    synergyTag: '疾速连击',
    affinitySects: ['ember', 'thunder'],
  },
  {
    id: 'watchman_lantern',
    name: '更夫长挑灯',
    rarity: 'common',
    price: 13,
    statModifiers: { range: 0.18, pickupRangePct: 0.2 },
    pros: ['+18% 射程', '+20% 拾取范围'],
    cons: [],
    shortEffect: '照亮远敌与散落墨滴',
    flavor: '“灯挑高三尺，巷尾的墨灵与铜钱一览无余。”',
    synergyTag: '远程拾墨',
    affinitySects: ['frost', 'thunder'],
  },
  {
    id: 'ink_magnet_stone',
    name: '吸墨青砚',
    rarity: 'common',
    price: 12,
    statModifiers: { pickupRangePct: 0.35, luck: 6 },
    pros: ['+35% 拾取范围', '+6 幸运'],
    cons: [],
    shortEffect: '大范围吸墨并增幸运',
    flavor: '“旧石砚池自生吸力，满地碎墨顺流归槽。”',
    synergyTag: '奇遇经济',
    affinitySects: ['misc'],
  },
  {
    id: 'swift_page_turner',
    name: '翻书指环',
    rarity: 'common',
    price: 15,
    statModifiers: { drawSpeed: 0.15, maxHp: -6 },
    pros: ['+15% 摸牌速度'],
    cons: ['-6 最大生命'],
    shortEffect: '加速摸牌轮转',
    flavor: '“细铜指套滑过宣纸边，连翻三页不停顿。”',
    synergyTag: '速摸轮转',
    affinitySects: ['thunder', 'frost'],
  },
  {
    id: 'folding_fan_sleeve',
    name: '折扇锦囊',
    rarity: 'common',
    price: 13,
    statModifiers: { handLimit: 1, drawSpeed: -0.05 },
    pros: ['+1 手牌上限'],
    cons: ['-5% 摸牌速度'],
    shortEffect: '多藏一符凑大牌，摸牌略缓',
    flavor: '“竹骨素扇暗缝双层锦囊，多留一张关键符牌，展开时自有章法。”',
    minNight: 1,
    maxOwned: 1,
    synergyTag: '大牌蓄手',
    affinitySects: ['frost', 'thunder', 'misc'],
  },
  {
    id: 'copper_dice_cup',
    name: '黄铜骰盅',
    rarity: 'common',
    price: 14,
    statModifiers: { luck: 10, critChance: 0.04, attackSpeed: -0.06 },
    pros: ['+10 幸运', '+4% 暴击'],
    cons: ['-6% 攻速'],
    shortEffect: '舍兵刃速换奇运与暴击',
    flavor: '“铜盅敲桌三响，赌的是长夜里那一分偏财运。”',
    minNight: 1,
    synergyTag: '奇遇经济',
    affinitySects: ['shadow', 'misc'],
  },

  // =========================================================================
  // 良品 (uncommon) — 10 件
  // =========================================================================
  {
    id: 'jade_dice',
    name: '青玉暗骰',
    rarity: 'uncommon',
    price: 20,
    statModifiers: { luck: 15, critChance: 0.08, armor: -2 },
    pros: ['+15 幸运', '+8% 暴击'],
    cons: ['-2 护甲'],
    shortEffect: '高幸运高暴击，身板变脆',
    flavor: '“青玉雕就六面暗点，赌局越险越爱出彩。”',
    synergyTag: '高运暴击',
    affinitySects: ['shadow', 'misc'],
  },
  {
    id: 'paper_crane_charm',
    name: '折纸青鹤',
    rarity: 'uncommon',
    price: 19,
    statModifiers: { dodge: 0.12, moveSpeedPct: 0.1, maxHp: -12 },
    pros: ['+12% 闪避', '+10% 移速'],
    cons: ['-12 最大生命'],
    shortEffect: '高机动高闪避，减血量',
    flavor: '“薄纸折成双翼悬于腰间，风一吹便能滑出包围。”',
    maxOwned: 3,
    synergyTag: '轻身闪避',
    affinitySects: ['shadow', 'thunder'],
  },
  {
    id: 'heavy_inkstone',
    name: '端溪镇纸',
    rarity: 'uncommon',
    price: 22,
    statModifiers: { armor: 6, damagePct: 0.2, moveSpeedPct: -0.1 },
    pros: ['+6 护甲', '+20% 伤害'],
    cons: ['-10% 移速'],
    shortEffect: '重甲重击，代价是慢步',
    flavor: '“三斤端溪黑石压住宣角，任狂风骤雨纹丝不动。”',
    maxOwned: 3,
    synergyTag: '重甲强击',
    affinitySects: ['ember', 'frost'],
  },
  {
    id: 'double_sleeve',
    name: '广袖暗袋',
    rarity: 'uncommon',
    price: 24,
    statModifiers: { handLimit: 1, drawSpeed: 0.08, attackSpeed: -0.06 },
    pros: ['+1 手牌上限', '+8% 摸牌速度'],
    cons: ['-6% 攻速'],
    shortEffect: '扩充手牌更易凑大牌型',
    flavor: '“袍袖宽大可多藏一符，只是挥刃时略嫌牵扯。”',
    maxOwned: 1,
    synergyTag: '大牌蓄手',
    affinitySects: ['frost', 'thunder', 'misc'],
  },
  {
    id: 'ember_incense',
    name: '焦尾沉香',
    rarity: 'uncommon',
    price: 21,
    statModifiers: { attackSpeed: 0.18, damagePct: 0.12, hpRegen: -2 },
    pros: ['+18% 攻速', '+12% 伤害'],
    cons: ['-2 生命回复/秒'],
    shortEffect: '激进双攻增益，削弱回复',
    flavor: '“闻之神思如电、杀意暴涨，久嗅却伤肺腑。”',
    synergyTag: '烈焰双攻',
    affinitySects: ['ember'],
  },
  {
    id: 'frost_jade_bracelet',
    name: '寒玉手钏',
    rarity: 'uncommon',
    price: 21,
    statModifiers: { handLimit: 1, armor: 3, moveSpeedPct: -0.06 },
    pros: ['+1 手牌上限', '+3 护甲'],
    cons: ['-6% 移速'],
    shortEffect: '蓄手护体兼得，步履微寒',
    flavor: '“寒玉浸井水三年方成钏，握符愈稳，唯霜气沁腕令步履稍缓。”',
    minNight: 2,
    maxOwned: 1,
    synergyTag: '同素蓄手',
    affinitySects: ['frost'],
  },
  {
    id: 'thunder_drum_mallet',
    name: '惊雷鼓槌',
    rarity: 'uncommon',
    price: 22,
    statModifiers: { drawSpeed: 0.18, range: 0.15, attackSpeed: -0.08 },
    pros: ['+18% 摸牌速度', '+15% 射程'],
    cons: ['-8% 攻速'],
    shortEffect: '急鼓催牌引雷，兵刃出招略缓',
    flavor: '“枣木雷击槌落鼓如骤雨，催得符牌连番翻涌，腾不出手再疾舞兵刃。”',
    minNight: 3,
    synergyTag: '连号速转',
    affinitySects: ['thunder'],
  },
  {
    id: 'shadow_needle_case',
    name: '暗影针匣',
    rarity: 'uncommon',
    price: 23,
    statModifiers: { critChance: 0.14, damagePct: 0.12, moveSpeedPct: -0.06 },
    pros: ['+14% 暴击', '+12% 伤害'],
    cons: ['-6% 移速'],
    shortEffect: '藏锋暗匣提暴增伤，缓步瞄准',
    flavor: '“乌木暗匣藏九枚细银针，须凝神稳步方能挑中要害。”',
    minNight: 3,
    synergyTag: '重牌暴击',
    affinitySects: ['shadow'],
  },
  {
    id: 'cinder_brazier_pot',
    name: '炭火暖炉',
    rarity: 'uncommon',
    price: 20,
    statModifiers: { maxHp: 24, hpRegen: 2, damagePct: 0.15, dodge: -0.06 },
    pros: ['+24 最大生命', '+2 生命回复/秒', '+15% 伤害'],
    cons: ['-6% 闪避'],
    shortEffect: '烘血回气硬扛增伤，难轻身避锋',
    flavor: '“手炉里红炭长燃不熄，护得心脉滚烫，提在掌心便不愿再躲闪。”',
    minNight: 2,
    maxOwned: 2,
    synergyTag: '灼烧硬扛',
    affinitySects: ['ember'],
  },
  {
    id: 'silk_ink_pouch',
    name: '云锦墨囊',
    rarity: 'uncommon',
    price: 19,
    statModifiers: { pickupRangePct: 0.4, luck: 12, hpRegen: 3, attackSpeed: -0.06 },
    pros: ['+40% 拾取范围', '+12 幸运', '+3 生命回复/秒'],
    cons: ['-6% 攻速'],
    shortEffect: '收墨增运兼回血，出手略缓',
    flavor: '“云锦织袋能敛十步碎墨，囊中熏药温润养气，只是垂腰略碍挥刃。”',
    minNight: 2,
    maxOwned: 3,
    synergyTag: '奇遇经济',
    affinitySects: ['misc'],
  },

  // =========================================================================
  // 珍品 (rare) — 8 件
  // =========================================================================
  {
    id: 'moonlight_mirror',
    name: '素面铜镜',
    rarity: 'rare',
    price: 30,
    statModifiers: { critChance: 0.15, range: 0.2, luck: 10, moveSpeedPct: -0.1 },
    pros: ['+15% 暴击', '+20% 射程', '+10 幸运'],
    cons: ['-10% 移速'],
    shortEffect: '远程狙杀暴击核心件',
    flavor: '“古镜照月亦照破绽，持镜者须凝神缓步。”',
    minNight: 5,
    maxOwned: 2,
    synergyTag: '远程狙暴',
    affinitySects: ['shadow', 'thunder'],
  },
  {
    id: 'soul_lantern_oil',
    name: '长明灯油',
    rarity: 'rare',
    price: 32,
    statModifiers: { maxHp: 45, hpRegen: 4, armor: 4, damagePct: -0.08 },
    pros: ['+45 最大生命', '+4 生命回复/秒', '+4 护甲'],
    cons: ['-8% 伤害'],
    shortEffect: '铁壁长续航，输出略降',
    flavor: '“古刹秘存灯油，燃尽一夜犹有余温护体。”',
    minNight: 5,
    maxOwned: 2,
    synergyTag: '铁壁续航',
    affinitySects: ['ember', 'frost', 'misc'],
  },
  {
    id: 'ghost_scroll_case',
    name: '百纳卷筒',
    rarity: 'rare',
    price: 34,
    statModifiers: { handLimit: 2, drawSpeed: 0.2, maxHp: -15, dodge: -0.04 },
    pros: ['+2 手牌上限', '+20% 摸牌速度'],
    cons: ['-15 最大生命', '-4% 闪避'],
    shortEffect: '牌局引擎顶配，身板极脆',
    flavor: '“背负一筒百卷符纸，满手好牌随取随打，却再难轻身避锋。”',
    minNight: 6,
    maxOwned: 1,
    synergyTag: '大牌引擎',
    affinitySects: ['frost', 'thunder', 'misc'],
  },
  {
    id: 'vermilion_seal_box',
    name: '朱红印泥匣',
    rarity: 'rare',
    price: 31,
    statModifiers: { damagePct: 0.28, critChance: 0.1, range: 0.12, moveSpeedPct: -0.08 },
    pros: ['+28% 伤害', '+10% 暴击', '+12% 射程'],
    cons: ['-8% 移速'],
    shortEffect: '朱印落纸猛烈增伤，沉稳缓步',
    flavor: '“百年朱砂捣成赤泥，钤印之处火烈锋锐，唯携匣沉重行步略缓。”',
    minNight: 5,
    maxOwned: 2,
    synergyTag: '爆燃增伤',
    affinitySects: ['ember', 'shadow'],
  },
  {
    id: 'glazed_hourglass',
    name: '琉璃漏刻',
    rarity: 'rare',
    price: 33,
    statModifiers: { drawSpeed: 0.28, handLimit: 1, hpRegen: 2, attackSpeed: -0.12 },
    pros: ['+28% 摸牌速度', '+1 手牌上限', '+2 生命回复/秒'],
    cons: ['-12% 攻速'],
    shortEffect: '极速翻牌扩手兼调息，舍兵刃攻速',
    flavor: '“琉璃盏中墨沙逆流，令牌局节拍骤疾，专精法术而不恃兵刃。”',
    minNight: 6,
    maxOwned: 1,
    synergyTag: '大牌引擎',
    affinitySects: ['thunder', 'frost', 'misc'],
  },
  {
    id: 'tortoise_ink_armor',
    name: '玄龟墨甲',
    rarity: 'rare',
    price: 32,
    statModifiers: { armor: 7, maxHp: 30, hpRegen: 3, moveSpeedPct: -0.12 },
    pros: ['+7 护甲', '+30 最大生命', '+3 生命回复/秒'],
    cons: ['-12% 移速'],
    shortEffect: '重甲高血缓步镇场，屹立难撼',
    flavor: '“以黑漆浸革叠作龟纹护心，刀箭俱折，唯有踏步如负青石。”',
    minNight: 6,
    maxOwned: 2,
    synergyTag: '铁壁护体',
    affinitySects: ['ember', 'frost'],
  },
  {
    id: 'phantom_opera_mask',
    name: '戏台幽面',
    rarity: 'rare',
    price: 30,
    statModifiers: { dodge: 0.16, critChance: 0.12, moveSpeedPct: 0.12, maxHp: -10 },
    pros: ['+16% 闪避', '+12% 暴击', '+12% 移速'],
    cons: ['-10 最大生命'],
    shortEffect: '幽影步法高闪高暴，脆身走钢丝',
    flavor: '“旧戏班遗落的素漆花脸，戴之身如纸影难捉，却稍忌硬吃重击。”',
    minNight: 5,
    maxOwned: 2,
    synergyTag: '闪避暴击',
    affinitySects: ['shadow', 'thunder'],
  },
  {
    id: 'golden_scale_steelyard',
    name: '金星戥子',
    rarity: 'rare',
    price: 29,
    statModifiers: { luck: 25, pickupRangePct: 0.45, drawSpeed: 0.12, damagePct: -0.06 },
    pros: ['+25 幸运', '+45% 拾取范围', '+12% 摸牌速度'],
    cons: ['-6% 伤害'],
    shortEffect: '极高幸运与吸墨轮转，略降直伤',
    flavor: '“象牙杆嵌金星称量墨钱，毫厘不差，总能替掌柜称出意外奇珍。”',
    minNight: 5,
    maxOwned: 1,
    synergyTag: '奇遇经济',
    affinitySects: ['misc'],
  },

  // =========================================================================
  // 绝品 (legendary) — 4 件（唯一持有，第 9–10 夜起现世）
  // =========================================================================
  {
    id: 'celestial_script_casket',
    name: '天书金匣',
    rarity: 'legendary',
    price: 46,
    statModifiers: { handLimit: 2, drawSpeed: 0.3, luck: 15, attackSpeed: -0.1, moveSpeedPct: -0.06 },
    pros: ['+2 手牌上限', '+30% 摸牌速度', '+15 幸运'],
    cons: ['-10% 攻速', '-6% 移速'],
    shortEffect: '终极扩手速摸与奇运，舍兵刃速与轻步',
    flavor: '“金丝楠匣藏半卷无字天书，开匣则满手妙符生风，唯重逾千钧。”',
    minNight: 9,
    maxOwned: 1,
    synergyTag: '终极大牌引擎',
    affinitySects: ['frost', 'thunder', 'misc'],
  },
  {
    id: 'crimson_alchemy_furnace',
    name: '百劫丹炉',
    rarity: 'legendary',
    price: 44,
    statModifiers: { damagePct: 0.38, attackSpeed: 0.12, critChance: 0.18, maxHp: -14 },
    pros: ['+38% 伤害', '+12% 攻速', '+18% 暴击'],
    cons: ['-14 最大生命'],
    shortEffect: '烈焰暴击焚城丹炉，以血催火',
    flavor: '“炉火历百劫不熄，丹气所过万符炽燃，唯炉温灼人难久安身。”',
    minNight: 9,
    maxOwned: 1,
    synergyTag: '焚城极限爆发',
    affinitySects: ['ember'],
  },
  {
    id: 'jade_heart_pitcher',
    name: '冰心玉壶',
    rarity: 'legendary',
    price: 45,
    statModifiers: { maxHp: 48, hpRegen: 5, armor: 6, dodge: 0.06, damagePct: -0.08, attackSpeed: -0.06 },
    pros: ['+48 最大生命', '+5 生命回复/秒', '+6 护甲', '+6% 闪避'],
    cons: ['-8% 伤害', '-6% 攻速'],
    shortEffect: '终夜铁壁四维防御，以守代攻',
    flavor: '“一片冰心镇于素玉壶中，长夜百邪难侵，唯出招沉静收了锋芒。”',
    minNight: 9,
    maxOwned: 1,
    synergyTag: '终夜铁壁长明',
    affinitySects: ['frost', 'ember', 'misc'],
  },
  {
    id: 'impermanence_mirror',
    name: '无常玄镜',
    rarity: 'legendary',
    price: 48,
    statModifiers: { critChance: 0.25, range: 0.28, dodge: 0.12, luck: 18, maxHp: -14 },
    pros: ['+25% 暴击', '+28% 射程', '+12% 闪避', '+18 幸运'],
    cons: ['-14 最大生命'],
    shortEffect: '超远暴击狙杀绝品，轻血走锋刃',
    flavor: '“黑白无常照魂古镜，映出敌人一切死穴，却也映薄了持镜者的气血。”',
    minNight: 10,
    maxOwned: 1,
    synergyTag: '绝品暴击狙杀',
    affinitySects: ['shadow', 'thunder'],
  },
];

export const SHOP_ITEMS_BY_ID: Readonly<Record<string, ShopItemDefinition>> = Object.fromEntries(
  SHOP_ITEMS.map((item) => [item.id, item]),
);

/**
 * 6 种原创水墨夜市符牌包（1 凡品 / 3 良品 / 1 珍品 / 1 绝品）：
 * - 按 `minNight` 阶梯解锁（第 1 夜仅常规包；第 2–3 夜解锁定向流派包；第 5 夜解锁必带蜡封珍品；第 9 夜解锁 4 选 2 绝品珍藏匣）
 * - 服务同元素、顺子、三条/葫芦、封蜡质变与终局双选塑牌五类构筑路径。
 */
export const CARD_PACK_CATALOG: readonly CardPackDefinition[] = [
  {
    id: 'pack_standard',
    kind: 'standard',
    name: '夜市符牌包',
    rarity: 'common',
    price: DECK_SERVICE_PRICING.cardPackPrice,
    offerCount: 3,
    pickCount: 1,
    minNight: 1,
    guaranteedSeal: false,
    synergyTag: '均衡补牌',
    shortEffect: '开启后从 3 张符牌中任选 1 张加入牌组（首张契合门派主元素）',
    flavor: '“夜巷货郎用粗麻绳捆就的散符袋，常有顺手之牌暗藏其间。”',
  },
  {
    id: 'pack_element_focused',
    kind: 'element_focused',
    name: '单色灵墨包',
    rarity: 'uncommon',
    price: 18,
    offerCount: 3,
    pickCount: 1,
    minNight: 2,
    guaranteedSeal: false,
    synergyTag: '同素纯色',
    affinitySects: ['frost', 'ember'],
    shortEffect: '3 张同主元素异点符牌任选 1 张，直推同元素牌型',
    flavor: '“墨坊掌柜按单色灵墨分匣封存，拆开满眼皆为一脉灵光。”',
  },
  {
    id: 'pack_straight_scroll',
    kind: 'straight_scroll',
    name: '连号行云包',
    rarity: 'uncommon',
    price: 18,
    offerCount: 3,
    pickCount: 1,
    minNight: 2,
    guaranteedSeal: false,
    synergyTag: '连号顺子',
    affinitySects: ['thunder', 'frost'],
    shortEffect: '3 张连续点数符牌任选 1 张，精准补齐顺子缺口',
    flavor: '“三符依序题写如行云流水，最擅替残缺顺子补全断桥。”',
  },
  {
    id: 'pack_heavy_rank',
    kind: 'heavy_rank',
    name: '重影叠点包',
    rarity: 'uncommon',
    price: 19,
    offerCount: 3,
    pickCount: 1,
    minNight: 3,
    guaranteedSeal: false,
    synergyTag: '重牌三条',
    affinitySects: ['shadow', 'misc'],
    shortEffect: '3 张同点数高频符牌任选 1 张，直推三条与葫芦',
    flavor: '“戏班刻板反复叠印同一孤点，墨影重重，三条葫芦信手拈来。”',
  },
  {
    id: 'pack_wax_sealed',
    kind: 'wax_sealed',
    name: '御赐蜡封匣',
    rarity: 'rare',
    price: 26,
    offerCount: 4,
    pickCount: 1,
    minNight: 5,
    guaranteedSeal: true,
    synergyTag: '必带蜡封',
    affinitySects: ['ember', 'frost', 'thunder', 'shadow', 'misc'],
    shortEffect: '4 张必带蜡封符牌任选 1 张，全面拔高牌组质地',
    flavor: '“漆木小匣内衬红绸，所藏四符俱钤金蜡朱砂或琉璃墨印。”',
  },
  {
    id: 'pack_imperial_treasury',
    kind: 'imperial_treasury',
    name: '墨阁珍藏匣',
    rarity: 'legendary',
    price: 38,
    offerCount: 4,
    pickCount: 2,
    minNight: 9,
    guaranteedSeal: true,
    synergyTag: '绝品双选封蜡',
    affinitySects: ['ember', 'frost', 'thunder', 'shadow', 'misc'],
    shortEffect: '绝品 4 选 2 且全带蜡封（2 张契合主元素），终局塑牌核心',
    flavor: '“传自旧朝秘阁的鎏金紫檀匣，开匣双收绝品蜡封，一锤定终局。”',
  },
];

export const CARD_PACKS_BY_ID: Readonly<Record<string, CardPackDefinition>> = Object.fromEntries(
  CARD_PACK_CATALOG.map((pack) => [pack.id, pack]),
);

/**
 * 5 种原创水墨夜市秘籍卷轴（1 凡品 / 1 良品 / 2 珍品 / 1 绝品）：
 * - 按 `minNight` 阶梯解锁（第 1 夜仅常规秘籍卷轴；第 2 夜解锁本门秘传卷；第 5–6 夜解锁大牌秘典与双卷并修册；第 9 夜解锁 4 选 2 直升 2 级宗师孤本）
 * - 服务均衡研习、门派双亲和专精、大牌直冲 +2 级、双线并修与终局宗师孤本五类诀谱升级节奏。
 */
export const MANUAL_PACK_CATALOG: readonly ManualPackDefinition[] = [
  {
    id: 'manual_standard',
    kind: 'standard',
    name: '秘籍卷轴',
    rarity: 'common',
    price: DECK_SERVICE_PRICING.manualPackPrice,
    offerCount: 3,
    pickCount: 1,
    levelsPerPick: 1,
    guaranteedAffinityCount: 1,
    minNight: 1,
    synergyTag: '均衡研习',
    shortEffect: '开启后从 3 本不重复诀谱中任选 1 本升 1 级（含 1 本构筑亲和）',
    flavor: '“素纸装订的夜市抄本，墨迹犹湿，总有一卷恰合灯下路数。”',
  },
  {
    id: 'manual_sect_codex',
    kind: 'sect_codex',
    name: '本门秘传卷',
    rarity: 'uncommon',
    price: 22,
    offerCount: 3,
    pickCount: 1,
    levelsPerPick: 1,
    guaranteedAffinityCount: 2,
    minNight: 2,
    excludeHighCardUnlessBuild: true,
    synergyTag: '门派专精',
    affinitySects: ['ember', 'frost', 'thunder', 'shadow', 'misc'],
    shortEffect: '3 本不重复诀谱任选 1 本升 1 级（含 2 本门派/构筑亲和诀谱）',
    flavor: '“以门中旧印封缄的真传残卷，展开便是本脉拿手牌路的心法。”',
  },
  {
    id: 'manual_high_hand',
    kind: 'high_hand',
    name: '大牌秘典',
    rarity: 'rare',
    price: 28,
    offerCount: 3,
    pickCount: 1,
    levelsPerPick: 2,
    guaranteedAffinityCount: 1,
    minNight: 5,
    highHandOnly: true,
    synergyTag: '大牌直冲 +2级',
    affinitySects: ['frost', 'thunder', 'shadow'],
    shortEffect: '3 选 1 直升 2 级，仅出三条及以上大牌诀谱（不含单牌/对子/两对）',
    flavor: '“朱笔圈去琐碎散招，唯录三条以上的惊世大局，一朝悟透便进两重。”',
  },
  {
    id: 'manual_double_scroll',
    kind: 'double_scroll',
    name: '双卷并修册',
    rarity: 'rare',
    price: 30,
    offerCount: 4,
    pickCount: 2,
    levelsPerPick: 1,
    guaranteedAffinityCount: 2,
    minNight: 6,
    excludeHighCardUnlessBuild: true,
    synergyTag: '双诀并进',
    affinitySects: ['ember', 'frost', 'thunder', 'shadow', 'misc'],
    shortEffect: '4 本不重复诀谱任选 2 本各升 1 级（含 2 本构筑亲和），双线并修',
    flavor: '“左右双轴合装一匣，一纸攻主路、一纸补奇招，双诀齐飞互为犄角。”',
  },
  {
    id: 'manual_grandmaster_tome',
    kind: 'grandmaster_tome',
    name: '宗师孤本',
    rarity: 'legendary',
    price: 44,
    offerCount: 4,
    pickCount: 2,
    levelsPerPick: 2,
    guaranteedAffinityCount: 2,
    minNight: 9,
    excludeHighCardUnlessBuild: true,
    synergyTag: '绝品宗师 +2级',
    affinitySects: ['ember', 'frost', 'thunder', 'shadow', 'misc'],
    shortEffect: '绝品 4 选 2 且每本直升 2 级（含 2 本构筑亲和），终夜冲榜孤本',
    flavor: '“前朝执灯宗师临终手书的孤本墨卷，一夜连破四重关窍，直指终夜之巅。”',
  },
];

export const MANUAL_PACKS_BY_ID: Readonly<Record<string, ManualPackDefinition>> = Object.fromEntries(
  MANUAL_PACK_CATALOG.map((pack) => [pack.id, pack]),
);

/** 兵刃货架池合成/门派亲和配置（温和倾斜已持有未满阶武器与构筑契合兵刃，保留完整 8 武器换装空间） */
export const WEAPON_SHOP_AFFINITY_CONFIG: WeaponShopAffinityConfig = {
  ownedMergeAffinityMult: 1.55,
  matchOwnedTierBoost: 0.25,
  sectAffinityMult: 1.2,
};

/**
 * 8 件原创水墨兵刃夜市规格（与 src/sim/combat/stats.ts WEAPON_DEFS T1→T4 数值 100% 对齐）：
 * - 服务夜市 2 秒决策：中文战术职能标签、阶位质变词条、单发伤害/冷却/射程与门派构筑亲和。
 */
export const SHOP_WEAPON_SPECS: readonly WeaponShopSpec[] = [
  {
    id: 'brush_edge',
    name: '笔锋',
    basePrice: 12,
    roleKind: 'melee',
    roleTag: '近战横扫',
    baseDamage: 18,
    cooldownSec: 0.55,
    rangePx: 125,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 },
    tierPerkByTier: {
      1: '120° 弧扫击退',
      2: '120° 重扫击退',
      3: '高伤近身清围',
      4: '极阶横扫镇场',
    },
    shortEffect: '近战水墨横扫，击退近身墨灵',
    affinitySects: ['frost', 'shadow'],
    flavor: '“狼毫蘸浓墨挥成半月弧光，近身墨灵触之即退。”',
  },
  {
    id: 'talisman_dart',
    name: '符镖',
    basePrice: 12,
    roleKind: 'projectile',
    roleTag: '远程连射',
    baseDamage: 11,
    cooldownSec: 0.34,
    rangePx: 460,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 1.85, 4: 2.4 },
    tierPerkByTier: {
      1: '单镖高速索敌',
      2: '单镖高伤连射',
      3: '双镖齐发索敌',
      4: '三连镖暴雨连射',
    },
    shortEffect: '高速连射符纸飞镖，锁定最近目标',
    affinitySects: ['thunder', 'shadow'],
    flavor: '“裁黄纸折作棱镖，指尖轻弹便如骤雨追影索敌。”',
  },
  {
    id: 'lantern_flame',
    name: '灯火',
    basePrice: 14,
    roleKind: 'projectile',
    roleTag: '烬系爆燃',
    baseDamage: 20,
    cooldownSec: 1.05,
    rangePx: 420,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.15, 4: 3.1 },
    tierPerkByTier: {
      1: '78范围爆燃灼烧',
      2: '88范围炽焰灼烧',
      3: '98范围烈火爆燃',
      4: '112大范围焚烧',
    },
    shortEffect: '抛出纸灯火球，附带持续灼烧',
    affinitySects: ['ember'],
    flavor: '“长夜纸灯一点余火，抛落之处烈焰翻涌，焚尽纸魅。”',
  },
  {
    id: 'ink_bolt',
    name: '墨弹',
    basePrice: 13,
    roleKind: 'projectile',
    roleTag: '穿透清线',
    baseDamage: 16,
    cooldownSec: 0.72,
    rangePx: 560,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 2.1, 4: 3.0 },
    tierPerkByTier: {
      1: '穿透 3 敌',
      2: '穿透 4 敌',
      3: '穿透 5 敌',
      4: '穿透 6 敌清线',
    },
    shortEffect: '穿透直线墨弹，清理纵列敌群',
    affinitySects: ['thunder', 'frost'],
    flavor: '“凝松烟浓墨为锋矢，一箭贯列，纵阵敌群无所阻滞。”',
  },
  {
    id: 'bronze_bell',
    name: '铜铃',
    basePrice: 15,
    roleKind: 'aura',
    roleTag: '震波强退',
    baseDamage: 22,
    cooldownSec: 2.0,
    rangePx: 175,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 },
    tierPerkByTier: {
      1: '175环震强退',
      2: '192环震强退',
      3: '210广域震退',
      4: '230全屏震波',
    },
    shortEffect: '周期震荡音波，大范围击退周身敌人',
    affinitySects: ['frost', 'misc'],
    flavor: '“更夫旧传青铜镇魂铃，一响波纹荡开，百鬼退避三尺。”',
  },
  {
    id: 'paper_umbrella',
    name: '纸伞',
    basePrice: 16,
    roleKind: 'orbit',
    roleTag: '环绕弹反',
    baseDamage: 14,
    cooldownSec: 0.35,
    rangePx: 78,
    tierDamageScale: { 1: 1.0, 2: 1.4, 3: 1.95, 4: 2.7 },
    tierPerkByTier: {
      1: '1 伞环绕弹反',
      2: '2 伞双旋弹反',
      3: '2 伞扩环疾旋',
      4: '3 伞铁壁护体',
    },
    shortEffect: '旋伞格挡并反弹敌方弹幕',
    affinitySects: ['frost', 'misc'],
    flavor: '“桐油竹骨素面伞绕身疾转，漫天飞矢皆被借力奉还。”',
  },
  {
    id: 'abacus_bead',
    name: '算盘珠',
    basePrice: 15,
    roleKind: 'projectile',
    roleTag: '连锁弹射',
    baseDamage: 15,
    cooldownSec: 0.68,
    rangePx: 460,
    tierDamageScale: { 1: 1.0, 2: 1.45, 3: 2.05, 4: 2.85 },
    tierPerkByTier: {
      1: '3 连弹射高暴',
      2: '4 连弹射高暴',
      3: '5 连弹射高暴',
      4: '7 连弹射暴杀',
    },
    shortEffect: '高机动弹射铜珠，在敌群间连续反弹',
    affinitySects: ['thunder', 'shadow', 'misc'],
    flavor: '“夜市账房老铜珠，弹指间连点众敌命门，毫厘不爽。”',
  },
  {
    id: 'incense_burner',
    name: '香炉',
    basePrice: 14,
    roleKind: 'hazard',
    roleTag: '烬系缓速',
    baseDamage: 8,
    cooldownSec: 2.6,
    rangePx: 360,
    tierDamageScale: { 1: 1.0, 2: 1.5, 3: 2.15, 4: 3.0 },
    tierPerkByTier: {
      1: '88烟阵35%缓速',
      2: '98烟阵35%缓速',
      3: '108烟阵持续灼',
      4: '120大阵缓速灼',
    },
    shortEffect: '落炉凝烟，持续减速并灼伤区域敌人',
    affinitySects: ['ember', 'frost'],
    flavor: '“三足铁炉落处青烟弥漫，陷阵墨灵步履维艰，寸寸受炙。”',
  },
];

export const SHOP_WEAPON_SPECS_BY_ID: Readonly<Record<WeaponId, WeaponShopSpec>> =
  Object.fromEntries(SHOP_WEAPON_SPECS.map((spec) => [spec.id, spec])) as Readonly<
    Record<WeaponId, WeaponShopSpec>
  >;

/**
 * 格式化指定兵刃与阶位的夜市数值摘要（与战斗层 baseDamage × tierDamageScale 精确一致）。
 */
export function formatWeaponTierStatSummary(
  weaponId: WeaponId,
  tier: WeaponTier,
): WeaponTierStatSummary {
  const spec = SHOP_WEAPON_SPECS_BY_ID[weaponId];
  const damage = Math.round(spec.baseDamage * spec.tierDamageScale[tier]);
  const cooldownSec = spec.cooldownSec;
  const perk = spec.tierPerkByTier[tier];
  return {
    weaponId,
    tier,
    damage,
    cooldownSec,
    perk,
    summaryText: `${damage} 伤 · ${cooldownSec}s · ${perk}`,
  };
}
