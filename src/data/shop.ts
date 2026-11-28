import type { WickRarity } from '../sim/cards/types';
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
  readonly rarity: Exclude<WickRarity, 'legendary'>;
  readonly price: number;
  readonly statModifiers: StatModifierSet;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly shortEffect: string;
  readonly flavor: string;
}

/** 夜市货架固定配比（总计 8 格） */
export const SHOP_SHELF_CONFIG: ShopShelfConfig = {
  weapons: 2,
  wicks: 2,
  items: 2,
  cardPacks: 1,
  manuals: 1,
};

/** 夜市刷新定价规则 */
export const SHOP_REROLL_CONFIG: ShopRerollConfig = {
  basePrice: 4,
  incrementPerReroll: 2,
  nightsPerBaseStep: 4,
};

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

/** 计算第 night 夜、本夜已刷新 rerollCount 次时的下次刷新价格 */
export function getShopRerollPrice(night: number, rerollCount: number, priceMult = 1): number {
  const safeNight = Math.max(1, night);
  const safeCount = Math.max(0, rerollCount);
  const base =
    SHOP_REROLL_CONFIG.basePrice +
    Math.floor((safeNight - 1) / SHOP_REROLL_CONFIG.nightsPerBaseStep);
  const raw = base + safeCount * SHOP_REROLL_CONFIG.incrementPerReroll;
  return Math.max(1, Math.round(raw * priceMult));
}

/** 计算夜末结算利息 */
export function calculateShopInterest(currentInk: number): number {
  if (currentInk <= 0) return 0;
  return Math.min(
    SHOP_INTEREST_CONFIG.maxInterest,
    Math.floor(currentInk / SHOP_INTEREST_CONFIG.inkPerInterest),
  );
}

/**
 * 16 个原创水墨夜市属性道具：
 * - 严格对齐 src/sim/contracts.ts `PlayerStats` 全部 13 项属性及单位
 *   （`damagePct` / `attackSpeed` / `range` / `drawSpeed` 为 1.0 起步倍率增量；`dodge` / `critChance` 为 0..1 比例）
 * - 大量设计清晰的正负取舍，服务 2 秒一眼看懂的构筑决策。
 */
export const SHOP_ITEMS: readonly ShopItemDefinition[] = [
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
  },
  {
    id: 'cinnabar_tea',
    name: '朱砂安神茶',
    rarity: 'common',
    price: 14,
    statModifiers: { hpRegen: 5, maxHp: 15 },
    pros: ['+5 生命回复/秒', '+15 最大生命'],
    cons: [],
    shortEffect: '稳健续航与气血',
    flavor: '“茶摊老叟半夜现煎，喝罢手不抖，出牌也稳。”',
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
  },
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
  },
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
  },
  {
    id: 'soul_lantern_oil',
    name: '长明灯油',
    rarity: 'rare',
    price: 32,
    statModifiers: { maxHp: 45, hpRegen: 7, armor: 4, damagePct: -0.08 },
    pros: ['+45 最大生命', '+7 生命回复/秒', '+4 护甲'],
    cons: ['-8% 伤害'],
    shortEffect: '铁壁长续航，输出略降',
    flavor: '“古刹秘存灯油，燃尽一夜犹有余温护体。”',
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
  },
];

export const SHOP_ITEMS_BY_ID: Readonly<Record<string, ShopItemDefinition>> = Object.fromEntries(
  SHOP_ITEMS.map((item) => [item.id, item]),
);
