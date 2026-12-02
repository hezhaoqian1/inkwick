/**
 * 《墨烛牌局》(Inkwick) 夜市模拟层核心类型定义
 *
 * 纯 TypeScript 确定性模拟层：严禁依赖 Phaser、DOM、Window 或 Math.random()。
 */

import type {
  Card,
  HandType,
  ManualLevelMap,
  PlayerStats,
  SectType,
  WalkerId,
  WeaponId,
  WeaponInstance,
  WeaponTier,
  WickState,
} from '../contracts';
import type { ActiveWaxSeal, WickDefinition, WickRarity } from '../cards/types';
import type {
  CardPackDefinition,
  CardPackKind,
  ManualPackDefinition,
  ManualPackKind,
  ShopItemDefinition,
} from '../../data/shop';
import type { StatModifierSet } from '../../data/walkers';

export type ShopShelfCategory = 'weapon' | 'wick' | 'item' | 'card_pack' | 'manual';

export type ShopWickPoolMode = 'm1_core' | 'full';

export interface ShopWeaponEntry {
  readonly id: WeaponId;
  readonly name: string;
  readonly basePrice: number;
  readonly shortEffect: string;
  readonly roleTag?: string;
  readonly affinitySects?: readonly SectType[];
}

interface ShopShelfItemBase {
  readonly slotIndex: number;
  readonly id: string;
  readonly name: string;
  readonly basePrice: number;
  readonly price: number;
  readonly locked: boolean;
  readonly sold: boolean;
  readonly shortEffect: string;
}

export interface WeaponShelfItem extends ShopShelfItemBase {
  readonly category: 'weapon';
  readonly weaponId: WeaponId;
  readonly tier: WeaponTier;
  readonly roleTag?: string;
  readonly tierPerk?: string;
}

export interface WickShelfItem extends ShopShelfItemBase {
  readonly category: 'wick';
  readonly wickId: string;
  readonly sect: SectType;
  readonly secondarySect?: SectType;
  readonly rarity: WickRarity;
  readonly isTwin: boolean;
  readonly synergyTag?: string;
}

export interface StatItemShelfItem extends ShopShelfItemBase {
  readonly category: 'item';
  readonly itemId: string;
  readonly rarity: WickRarity;
  readonly synergyTag?: string;
  readonly maxOwned?: number;
}

export interface CardPackShelfItem extends ShopShelfItemBase {
  readonly category: 'card_pack';
  readonly offerCount: number;
  readonly pickCount: number;
  readonly packId?: string;
  readonly packKind?: CardPackKind;
  readonly rarity?: WickRarity;
  readonly synergyTag?: string;
  readonly guaranteedSeal?: boolean;
}

export interface ManualShelfItem extends ShopShelfItemBase {
  readonly category: 'manual';
  readonly handType: HandType;
  readonly manualName: string;
  readonly offerCount?: number;
  readonly pickCount?: number;
  readonly packId?: string;
  readonly packKind?: ManualPackKind;
  readonly rarity?: WickRarity;
  readonly levelsPerPick?: number;
  readonly synergyTag?: string;
}

export type ShopShelfItem =
  | WeaponShelfItem
  | WickShelfItem
  | StatItemShelfItem
  | CardPackShelfItem
  | ManualShelfItem;

export interface PendingCardPack {
  readonly sourceSlotIndex: number;
  readonly choices: readonly Card[];
  readonly remainingPicks: number;
  readonly packId?: string;
  readonly packName?: string;
  readonly packTag?: string;
}

export interface PendingManualPack {
  readonly slotIndex: number;
  readonly choices: readonly HandType[];
  readonly remainingPicks?: number;
  readonly levelsPerPick?: number;
  readonly packId?: string;
  readonly packName?: string;
  readonly packTag?: string;
}

export interface ShopConfig {
  /** 'm1_core' 仅从 M1 10 个核心灯芯池抽取；'full' 从全部 40 灯芯抽取（默认 'full'） */
  readonly wickPoolMode?: ShopWickPoolMode;
  readonly wickCatalog?: readonly WickDefinition[];
  readonly itemCatalog?: readonly ShopItemDefinition[];
  readonly weaponCatalog?: readonly ShopWeaponEntry[];
  readonly cardPackCatalog?: readonly CardPackDefinition[];
  readonly manualPackCatalog?: readonly ManualPackDefinition[];
  /** 可选局外解锁白名单（未传表示全部可用） */
  readonly unlockedWickIds?: ReadonlySet<string>;
  readonly unlockedWeaponIds?: ReadonlySet<WeaponId>;
  /** 外部夜市物价倍率（如灯阶 3+ ×1.1、每日异象「琉璃夜会」×1.15；默认 1，仅有限正数生效） */
  readonly externalPriceMult?: number;
  /** 焚化删牌额外定价倍率（如灯阶 8+ ×1.3；默认 1，仅有限正数生效） */
  readonly incineratePriceMult?: number;
  /** 牌组焚化硬下限张数（默认 15，灯阶 8+ 为 18；仅有限正整数生效，且不低于安全下界） */
  readonly minDeckSize?: number;
  /** 每日异象「并蒂良宵」：每夜/每次刷新首个灯芯槽优先必出已解锁专属「并蒂」灯芯（达双并蒂上限或已全持有时优雅回退） */
  readonly guaranteedFirstWickTwin?: boolean;
  /** 每日异象「惜墨守财」等规则覆盖每夜存款利息上限（未传时默认采用 SHOP_INTEREST_CONFIG.maxInterest = 5） */
  readonly maxInterestOverride?: number;
  /** 每日异象「赤月焚纸」等规则赋予的全局牌型基础倍率附加（默认 0，供夜市诀谱与秘籍卷轴对齐实时算分） */
  readonly allHandBaseMultBonus?: number;
  /** 本局当前灯阶 1–10（仅只读展示与 Boss 前夜战力估测用，不影响商店随机数序列） */
  readonly lampTier?: number;
  /** 本局首领血量倍率（如灯阶 7 ×1.40、灯阶 10 ×1.55；仅用于 Boss 前夜战力估测，不影响随机数） */
  readonly bossHpMult?: number;
}

export interface ShopPlayerSnapshot {
  readonly walkerId: WalkerId;
  readonly inkDrops: number;
  readonly stats: PlayerStats;
  readonly weapons: readonly WeaponInstance[];
  readonly maxWeaponSlots: number;
  readonly wicks: readonly WickState[];
  readonly maxWickSlots: number;
  readonly deck: readonly Card[];
  readonly manualLevels: ManualLevelMap;
  /** 已购道具 ID 列表：提供时买道具按基准属性一次性纯重算，防止百分比复利与 Clamp 截断棘轮 */
  readonly ownedItemIds?: readonly string[];
  /** 来自灯阶 1–10 / 每日异象的永久附加属性修正，确保买道具重算时绝不洗白高难度减益 */
  readonly extraStatModifiers?: readonly StatModifierSet[];
  readonly totalAddCardCount?: number;
  readonly totalIncinerateCount?: number;
  readonly totalApplySealCount?: number;
  /** 整局累计染色 / 调点 / 复制次数（用于跨夜递增定价，默认 0 向后兼容） */
  readonly dyeCountThisRun?: number;
  readonly tuneCountThisRun?: number;
  readonly duplicateCountThisRun?: number;
  /** 确定性自增发牌编号，确保夜市生成的卡牌 ID 全局不冲突 */
  readonly nextCardSeq?: number;
}

export interface ShopState {
  readonly night: number;
  readonly slots: readonly ShopShelfItem[];
  readonly rerollCount: number;
  readonly incinerateCountThisNight: number;
  readonly totalIncinerateCount: number;
  readonly totalAddCardCount: number;
  readonly totalApplySealCount: number;
  readonly dyeCountThisNight: number;
  readonly tuneCountThisNight: number;
  readonly duplicateCountThisNight: number;
  readonly dyeCountThisRun: number;
  readonly tuneCountThisRun: number;
  readonly duplicateCountThisRun: number;
  readonly priceMult: number;
  /** 外部夜市物价倍率（由 openNightShop / syncShopPriceMult 解析并持久化，默认 1） */
  readonly externalPriceMult?: number;
  /** 焚化删牌额外定价倍率（由 openNightShop / syncShopPriceMult 解析并持久化，默认 1） */
  readonly incineratePriceMult?: number;
  /** 本局生效的牌组焚化硬下限张数（默认 15，灯阶 8+ 为 18） */
  readonly minDeckSize?: number;
  /** 每日异象「并蒂良宵」：首个灯芯槽必现专属并蒂（由 openNightShop / syncShopPriceMult 持久化，防 reroll 丢失） */
  readonly guaranteedFirstWickTwin?: boolean;
  /** 每日异象「惜墨守财」等规则覆盖利息上限（由 openNightShop / syncShopPriceMult 持久化，供 ShopUI / settleNightEndEconomy 读取） */
  readonly maxInterestOverride?: number;
  /** 每日异象「赤月焚纸」等规则赋予的全局牌型基础倍率附加（由 openNightShop / syncShopPriceMult 持久化，供 ShopUI / 秘籍卷轴预览对齐真实算分） */
  readonly allHandBaseMultBonus?: number;
  /** 本局当前灯阶 1–10（由 openNightShop / syncShopPriceMult 持久化，供夜市展示与 Boss 前夜战力估测对齐） */
  readonly lampTier?: number;
  /** 本局首领血量倍率（由 openNightShop / syncShopPriceMult 持久化，供 Boss 前夜战力估测使用） */
  readonly bossHpMult?: number;
  /** 5 杂门派基石「墨海通玄」：每夜首次刷新免费（由 openNightShop / syncShopPriceMult 实时同步） */
  readonly freeFirstReroll?: boolean;
  readonly pendingCardPack: PendingCardPack | null;
  readonly pendingManualPack: PendingManualPack | null;
}

export type ShopActionErrorCode =
  | 'INSUFFICIENT_INK'
  | 'INVALID_SLOT'
  | 'ALREADY_SOLD'
  | 'PENDING_CARD_PACK'
  | 'NO_PENDING_CARD_PACK'
  | 'PENDING_MANUAL_PACK'
  | 'NO_PENDING_MANUAL_PACK'
  | 'INVALID_PACK_CHOICE'
  | 'WEAPON_SLOTS_FULL'
  | 'INVALID_WEAPON_INDEX'
  | 'CANNOT_SELL_LAST_WEAPON'
  | 'WICK_SLOTS_FULL'
  | 'DUPLICATE_WICK'
  | 'DUAL_SECT_LIMIT_REACHED'
  | 'INCINERATE_NIGHT_LIMIT_REACHED'
  | 'MIN_DECK_SIZE_REACHED'
  | 'DYE_NIGHT_LIMIT_REACHED'
  | 'SAME_ELEMENT'
  | 'TUNE_NIGHT_LIMIT_REACHED'
  | 'RANK_OUT_OF_RANGE'
  | 'DUPLICATE_NIGHT_LIMIT_REACHED'
  | 'MAX_DECK_SIZE_REACHED'
  | 'CARD_COPY_LIMIT_REACHED'
  | 'CARD_NOT_FOUND'
  | 'INVALID_CARD_RANK'
  | 'INVALID_WICK_INDEX'
  | 'UNKNOWN_ITEM';

export type ShopActionResult<T extends object = object> =
  | ({
      readonly ok: true;
      readonly state: ShopState;
      readonly player: ShopPlayerSnapshot;
    } & T)
  | {
      readonly ok: false;
      readonly error: ShopActionErrorCode;
      readonly reason: string;
      readonly state: ShopState;
      readonly player: ShopPlayerSnapshot;
    };

export type PlayerWickActionResult<T extends object = object> =
  | ({
      readonly ok: true;
      readonly player: ShopPlayerSnapshot;
    } & T)
  | {
      readonly ok: false;
      readonly error: ShopActionErrorCode;
      readonly reason: string;
      readonly player: ShopPlayerSnapshot;
    };

export interface NightEconomySettlement {
  readonly night: number;
  readonly inkBefore: number;
  readonly walkerInkLoss: number;
  readonly interestEarned: number;
  readonly wickBonusInk: number;
  readonly inkAfter: number;
}

export type { ActiveWaxSeal };
