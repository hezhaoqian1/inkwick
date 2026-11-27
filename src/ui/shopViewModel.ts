import {
  BASE_PLAYER_STATS,
  DECK_SERVICE_PRICING,
  DUAL_SECT_SHOP_CONFIG,
  ELEMENT_META,
  HAND_BASE_STATS,
  SECTS,
  SHOP_ITEMS_BY_ID,
  WICKS_BY_ID,
} from '../data';
import { countTwinWicks } from '../sim/cards/scoring';
import type { ActiveWaxSeal, WickDefinition } from '../sim/cards/types';
import {
  ELEMENTS,
  type Card,
  type ElementType,
  type PlayerStats,
  type WeaponInstance,
  type WeaponTier,
} from '../sim/contracts';
import {
  SHOP_WEAPON_CATALOG,
  getAddCardPrice,
  getApplySealPrice,
  getIncineratePrice,
  tryAddOrMergeWeapon,
} from '../sim/shop/shopEngine';
import type {
  ShopPlayerSnapshot,
  ShopShelfItem,
  ShopState,
  ShopWeaponEntry,
} from '../sim/shop/types';
import { getSectColor, UI_THEME } from './styles';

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
}

export interface DeckOverviewViewModel {
  readonly totalCards: number;
  readonly sortedCards: readonly Card[];
  readonly elementCounts: Readonly<Record<ElementType, number>>;
  readonly sealCounts: Readonly<Record<ActiveWaxSeal, number>>;
  readonly unsealedCount: number;
  readonly addCardPrice: number;
  readonly incineratePrice: number;
  readonly incinerateRemainingThisNight: number;
  readonly incinerateMaxPerNight: number;
  readonly minDeckSize: number;
  readonly canIncinerate: boolean;
  readonly incinerateDisabledReason: string | null;
  readonly sealPrices: Readonly<Record<ActiveWaxSeal, number>>;
}

export interface StatDisplayEntry {
  readonly key: keyof PlayerStats;
  readonly label: string;
  readonly valueText: string;
  readonly tone: 'positive' | 'negative' | 'capped' | 'neutral';
}

const ELEMENT_RANK_ORDER: Readonly<Record<ElementType, number>> = {
  ember: 0,
  frost: 1,
  thunder: 2,
  shadow: 3,
};

const RARITY_CN: Readonly<Record<WickDefinition['rarity'], string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

/**
 * 双曲线护甲等效减伤比例：`armor / (15 + armor)`（如 5 甲 = 25%，15 甲 = 50%）
 */
export function computeHyperbolicArmorReduction(armor: number): number {
  if (armor <= 0) return 0;
  return armor / (15 + armor);
}

const WEAPON_TIER_PRICE_MULT: Readonly<Record<WeaponTier, number>> = {
  1: 1,
  2: 2,
  3: 3.6,
  4: 6,
};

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

/** 计算单个已装备武器卖出返还墨滴（对齐 shopEngine.sellWeapon 公式） */
export function computeWeaponSellRefund(
  weapon: Pick<WeaponInstance, 'id' | 'tier'>,
  weaponCatalog: readonly ShopWeaponEntry[] = SHOP_WEAPON_CATALOG,
): { readonly refund: number; readonly label: string } {
  const def = weaponCatalog.find((w) => w.id === weapon.id);
  const basePrice = def?.basePrice ?? 12;
  const refund = Math.max(1, Math.floor(basePrice * WEAPON_TIER_PRICE_MULT[weapon.tier] * 0.5));
  return { refund, label: `卖+${refund}墨` };
}

/**
 * 格式化 8 格货架商品视图模型：
 * - 精准预判武器 T1→T4 级联合成升阶
 * - 精准预判灯芯 5 槽上限、重名限制与「并蒂」2 件硬上限，并产出可读原因
 */
export function buildShopShelfViewModels(
  state: ShopState,
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): readonly ShelfCardViewModel[] {
  const hasPendingPack = state.pendingCardPack !== null;
  const equippedWickIds = new Set(player.wicks.map((w) => w.id));
  const currentTwinCount = countTwinWicks(player.wicks, wickCatalog);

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

    if (item.sold) {
      disabledReason = '已售罄';
    } else if (hasPendingPack) {
      disabledReason = '请先完成符牌包选牌';
    } else if (!canAfford) {
      disabledReason = `墨滴不足（差 ${item.price - player.inkDrops}）`;
    }

    switch (item.category) {
      case 'weapon': {
        categoryLabel = '武器';
        subtitle = `T${item.tier} 兵刃`;
        accentColor = UI_THEME.lanternWarm;
        const mergeCheck = tryAddOrMergeWeapon(
          player.weapons,
          { id: item.weaponId, tier: item.tier, cooldownRemaining: 0 },
          player.maxWeaponSlots,
        );
        if (mergeCheck.ok && mergeCheck.merged) {
          mergePreviewTier = mergeCheck.resultingTier;
        }
        if (!disabledReason && !mergeCheck.ok) {
          disabledReason = `武器 ${player.maxWeaponSlots} 槽已满`;
        }
        break;
      }

      case 'wick': {
        categoryLabel = '灯芯';
        accentColor = getSectColor(item.sect);
        if (item.secondarySect) {
          secondaryAccentColor = getSectColor(item.secondarySect);
          subtitle = `并蒂 · ${SECTS[item.sect].name.slice(0, 1)}+${SECTS[item.secondarySect].name.slice(0, 1)} · ${RARITY_CN[item.rarity]}`;
        } else {
          subtitle = `${SECTS[item.sect].name} · ${RARITY_CN[item.rarity]}`;
        }

        if (!disabledReason) {
          if (equippedWickIds.has(item.wickId)) {
            disabledReason = '已装备同名灯芯';
          } else if (player.wicks.length >= player.maxWickSlots) {
            disabledReason = `灯芯 ${player.maxWickSlots} 槽已满`;
          } else if (item.isTwin && currentTwinCount >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks) {
            disabledReason = `并蒂已达上限 (${currentTwinCount}/${DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks})`;
          }
        }
        break;
      }

      case 'item': {
        categoryLabel = '道具';
        subtitle = `${RARITY_CN[item.rarity]}器物`;
        accentColor = UI_THEME.elements.frost;
        const itemDef = SHOP_ITEMS_BY_ID[item.itemId];
        if (itemDef) {
          pros = itemDef.pros;
          cons = itemDef.cons;
        }
        break;
      }

      case 'card_pack': {
        categoryLabel = '符牌包';
        subtitle = `${item.offerCount} 选 ${item.pickCount}`;
        accentColor = UI_THEME.elements.shadow;
        break;
      }

      case 'manual': {
        categoryLabel = '诀谱';
        const curLv = player.manualLevels[item.handType] ?? 1;
        const handMeta = HAND_BASE_STATS[item.handType];
        subtitle = `${handMeta.name} Lv.${curLv} → Lv.${curLv + 1}`;
        accentColor = UI_THEME.elements.thunder;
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
    };
  });
}

/**
 * 构建中栏牌组排序、元素与蜡封统计、牌组服务定价与可用态视图模型。
 */
export function buildDeckOverviewViewModel(
  state: ShopState,
  player: ShopPlayerSnapshot,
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
  let unsealedCount = 0;

  for (const card of player.deck) {
    elementCounts[card.element] += 1;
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

  const addCardPrice = getAddCardPrice(state);
  const incineratePrice = getIncineratePrice(state);
  const incinerateMaxPerNight = DECK_SERVICE_PRICING.incineratePerNightLimit;
  const incinerateRemainingThisNight = Math.max(
    0,
    incinerateMaxPerNight - state.incinerateCountThisNight,
  );
  const minDeckSize = DECK_SERVICE_PRICING.minDeckSize;

  let incinerateDisabledReason: string | null = null;
  if (state.pendingCardPack !== null) {
    incinerateDisabledReason = '请先处理符牌包';
  } else if (incinerateRemainingThisNight <= 0) {
    incinerateDisabledReason = `本夜焚化次数已用尽 (0/${incinerateMaxPerNight})`;
  } else if (player.deck.length <= minDeckSize) {
    incinerateDisabledReason = `牌组达最低保护下限 (${minDeckSize}张)`;
  } else if (player.inkDrops < incineratePrice) {
    incinerateDisabledReason = `墨滴不足（需 ${incineratePrice}）`;
  }

  const sealPrices: Record<ActiveWaxSeal, number> = {
    gold_wax: getApplySealPrice(state, 'gold_wax'),
    cinnabar: getApplySealPrice(state, 'cinnabar'),
    glaze: getApplySealPrice(state, 'glaze'),
    ink_seal: getApplySealPrice(state, 'ink_seal'),
  };

  return {
    totalCards: player.deck.length,
    sortedCards,
    elementCounts,
    sealCounts,
    unsealedCount,
    addCardPrice,
    incineratePrice,
    incinerateRemainingThisNight,
    incinerateMaxPerNight,
    minDeckSize,
    canIncinerate: incinerateDisabledReason === null,
    incinerateDisabledReason,
    sealPrices,
  };
}

/**
 * 格式化全部 13 项 `PlayerStats` 供 2 秒速览表展示：
 * - 倍率类（damagePct/attackSpeed/range/drawSpeed）格式化为百分比（如 115%）
 * - 护甲同步展示双曲线等效减伤百分比 `armor / (15 + armor)`
 * - 闪避与暴击清晰提示硬上限
 */
export function formatPlayerStatsView(stats: PlayerStats): readonly StatDisplayEntry[] {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const armorDrPct = Math.round(computeHyperbolicArmorReduction(stats.armor) * 100);
  const dodgePct = Math.round(stats.dodge * 100);
  const critPct = Math.round(stats.critChance * 100);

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
      valueText: stats.armor > 0 ? `${Math.round(stats.armor)} (减伤${armorDrPct}%)` : `${Math.round(stats.armor)}`,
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
      valueText: stats.drawSpeed >= 3 ? `${pct(stats.drawSpeed)} (顶)` : pct(stats.drawSpeed),
      tone:
        stats.drawSpeed >= 3
          ? 'capped'
          : stats.drawSpeed > BASE_PLAYER_STATS.drawSpeed
            ? 'positive'
            : stats.drawSpeed < BASE_PLAYER_STATS.drawSpeed
              ? 'negative'
              : 'neutral',
    },
    {
      key: 'handLimit',
      label: '手牌上限',
      valueText: `${Math.round(stats.handLimit)} 张`,
      tone:
        stats.handLimit > BASE_PLAYER_STATS.handLimit
          ? 'positive'
          : stats.handLimit < BASE_PLAYER_STATS.handLimit
            ? 'negative'
            : 'neutral',
    },
  ];
}

/** 快捷导出元素中文统计摘要（如 `烬10 霜10 雷10 影10`） */
export function formatElementCountSummary(counts: Readonly<Record<ElementType, number>>): string {
  return ELEMENTS.map((el) => `${ELEMENT_META[el].name}${counts[el]}`).join(' ');
}
