import { describe, expect, it } from 'vitest';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  buyTuneCardRank,
  canLeaveShop,
  computeNightInterest,
  computeShopPriceMult,
  countOwnedItem,
  createInitialShopPlayer,
  getAddCardPrice,
  getApplySealPrice,
  getCurrentRerollPrice,
  getDuplicateCardPrice,
  getDyeCardPrice,
  getIncineratePrice,
  getShopPhaseInfo,
  getTuneCardRankPrice,
  getWeaponSellRefund,
  MANUAL_PACK_BASE_PRICE,
  MAX_DECK_SIZE,
  MAX_SAME_ELEMENT_RANK_COPIES,
  MIN_DECK_SIZE,
  MIN_SAFE_DECK_SIZE,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  sellWeapon,
  sellWeaponInShop,
  sellWick,
  sellWickInShop,
  settleNightEndEconomy,
  SHELF_SLOT_CATEGORIES,
  SHOP_WEAPON_CATALOG,
  skipCardPack,
  skipManualPack,
  syncShopPriceMult,
  toggleLockSlot,
  tryAddOrMergeWeapon,
} from '../../src/sim/shop';
import { HAND_TYPES_ASCENDING, type Card, type HandType, type ManualLevelMap } from '../../src/sim/contracts';
import type {
  CardPackShelfItem,
  ManualShelfItem,
  ShopPlayerSnapshot,
  ShopState,
  StatItemShelfItem,
  WeaponShelfItem,
  WickShelfItem,
} from '../../src/sim/shop';
import type { WeaponInstance, WickState } from '../../src/sim/contracts';
import {
  CARD_PACKS_BY_ID,
  DECK_SERVICE_PRICING,
  deriveWickSynergyTag,
  DUAL_SECT_SHOP_CONFIG,
  MANUAL_PACK_CATALOG,
  MANUAL_PACKS_BY_ID,
  SHOP_ITEMS_BY_ID,
  SHOP_SHELF_CONFIG,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  WEAPON_SHOP_AFFINITY_CONFIG,
} from '../../src/data/shop';
import type { WickDefinition, WickRarity } from '../../src/sim/cards/types';
import { HAND_BASE_STATS, MAX_MANUAL_LEVEL } from '../../src/data/hands';
import { PLAYER_STAT_BOUNDS } from '../../src/data/walkers';
import { DUAL_SECT_WICKS, M1_WICKS, WICKS_BY_ID } from '../../src/data/wicks';
import { SeededRng } from '../../src/sim/core/rng';
import {
  buildDeckOverviewViewModel,
  computeFirstShopGuidance,
  getDeckCardActionEligibility,
  previewWickPurchaseResonance,
} from '../../src/ui/shopViewModel';
import { ShopUI } from '../../src/ui/ShopUI';

describe('shop — 确定性开店、8 槽配比与 m1_core / full 灯芯池', () => {
  it('相同种子生成完全一致的 8 槽货架（武器×2、灯芯×2、道具×2、符牌包×1、诀谱×1）', () => {
    const player = createInitialShopPlayer('lantern_bearer', 100);
    const s1 = openNightShop(1, player, [], new SeededRng('night-1-seed'));
    const s2 = openNightShop(1, player, [], new SeededRng('night-1-seed'));

    expect(s1).toEqual(s2);
    expect(s1.slots).toHaveLength(8);
    expect(s1.slots.map((s) => s.category)).toEqual(SHELF_SLOT_CATEGORIES);

    const counts = {
      weapons: s1.slots.filter((s) => s.category === 'weapon').length,
      wicks: s1.slots.filter((s) => s.category === 'wick').length,
      items: s1.slots.filter((s) => s.category === 'item').length,
      cardPacks: s1.slots.filter((s) => s.category === 'card_pack').length,
      manuals: s1.slots.filter((s) => s.category === 'manual').length,
    };
    expect(counts).toEqual(SHOP_SHELF_CONFIG);

    // 同架不重名（武器/灯芯/道具）
    const wickSlots = s1.slots.filter((s): s is WickShelfItem => s.category === 'wick');
    expect(wickSlots[0]!.wickId).not.toBe(wickSlots[1]!.wickId);
    const weaponSlots = s1.slots.filter((s): s is WeaponShelfItem => s.category === 'weapon');
    expect(weaponSlots[0]!.weaponId).not.toBe(weaponSlots[1]!.weaponId);
  });

  it('m1_core 模式只从 10 个核心灯芯池抽取，full 模式可刷出全量 40 灯芯且排除已装备灯芯', () => {
    const m1Ids = new Set(M1_WICKS.map((w) => w.id));
    expect(m1Ids.size).toBe(10);

    const equipped: WickState = { id: M1_WICKS[0]!.id, sect: M1_WICKS[0]!.sect, stacks: 0 };
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 200),
      wicks: [equipped],
    };

    const rngM1 = new SeededRng('m1-pool-check');
    for (let i = 0; i < 40; i++) {
      const shop = openNightShop(5, player, [], rngM1, { wickPoolMode: 'm1_core' });
      const wicks = shop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
      for (const w of wicks) {
        expect(m1Ids.has(w.wickId)).toBe(true);
        expect(w.wickId).not.toBe(equipped.id);
      }
    }

    const rngFull = new SeededRng('full-pool-check');
    let sawNonM1 = false;
    for (let i = 0; i < 30; i++) {
      const shop = openNightShop(10, player, [], rngFull, { wickPoolMode: 'full' });
      const wicks = shop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
      for (const w of wicks) {
        expect(w.wickId).not.toBe(equipped.id);
        if (!m1Ids.has(w.wickId)) {
          sawNonM1 = true;
        }
      }
    }
    expect(sawNonM1).toBe(true);
  });
});

describe('shop — 锁定跨夜保留与刷新递增价格', () => {
  it('锁定槽位在当夜刷新中保留且维持锁标，在跨夜开店时带入对应槽位', () => {
    const rng = new SeededRng('lock-and-reroll');
    const player = createInitialShopPlayer('lantern_bearer', 100);
    let shop = openNightShop(1, player, [], rng);

    // 锁定第 2 格（第 1 个灯芯）与第 7 格（诀谱）
    shop = toggleLockSlot(shop, 2);
    shop = toggleLockSlot(shop, 7);
    expect(shop.slots[2]!.locked).toBe(true);
    expect(shop.slots[7]!.locked).toBe(true);
    const lockedWick = shop.slots[2]!;
    const lockedManual = shop.slots[7]!;

    // 第 1 次刷新（第 1 夜基础 4 墨滴）
    expect(getCurrentRerollPrice(shop)).toBe(4);
    const r1 = rerollShop(shop, player, rng);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.cost).toBe(4);
    expect(r1.player.inkDrops).toBe(96);
    expect(r1.state.slots[2]!.id).toBe(lockedWick.id);
    expect(r1.state.slots[2]!.locked).toBe(true);
    expect(r1.state.slots[7]!.id).toBe(lockedManual.id);
    expect(r1.state.slots[7]!.locked).toBe(true);

    // 第 2 次刷新递增 +2 -> 6 墨滴；第 3 次 -> 8 墨滴
    expect(getCurrentRerollPrice(r1.state)).toBe(6);
    const r2 = rerollShop(r1.state, r1.player, rng);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.cost).toBe(6);
    expect(getCurrentRerollPrice(r2.state)).toBe(8);

    // 墨滴不足拦截
    const poorPlayer: ShopPlayerSnapshot = { ...r2.player, inkDrops: 3 };
    const rFail = rerollShop(r2.state, poorPlayer, rng);
    expect(rFail.ok).toBe(false);
    if (!rFail.ok) {
      expect(rFail.error).toBe('INSUFFICIENT_INK');
    }

    // 跨夜进入第 2 夜：保留锁定槽位到原位，并兑现重置锁标
    const night2Shop = openNightShop(2, r2.player, r2.state.slots, rng);
    expect(night2Shop.slots[2]!.id).toBe(lockedWick.id);
    expect(night2Shop.slots[2]!.locked).toBe(false);
    expect(night2Shop.slots[7]!.id).toBe(lockedManual.id);
    expect(night2Shop.rerollCount).toBe(0);
  });
});

describe('shop — 武器 T1→T4 满槽合成与雷公徒 4 槽上限', () => {
  it('雷公徒限制 4 武器槽；满槽时同名同阶仍可购买并级联合成升阶至 T4', () => {
    const thunderPlayer = createInitialShopPlayer('thunder_disciple', 500);
    expect(thunderPlayer.maxWeaponSlots).toBe(4);

    // 先填满 4 个槽位：笔锋 T1、符镖 T1、灯火 T1、墨弹 T1
    const fullWeapons: WeaponInstance[] = [
      { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
      { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
      { id: 'lantern_flame', tier: 1, cooldownRemaining: 0 },
      { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
    ];

    // 满槽买不同武器 -> 拦截 WEAPON_SLOTS_FULL
    const rng = new SeededRng('weapon-merge');
    const baseShop = openNightShop(1, thunderPlayer, [], rng);
    const customSlots = baseShop.slots.slice();
    customSlots[0] = {
      slotIndex: 0,
      category: 'weapon',
      id: 'weapon_bronze_bell_t1',
      weaponId: 'bronze_bell',
      tier: 1,
      name: '铜铃',
      basePrice: 15,
      price: 15,
      locked: false,
      sold: false,
      shortEffect: '',
    };
    customSlots[1] = {
      slotIndex: 1,
      category: 'weapon',
      id: 'weapon_brush_edge_t1',
      weaponId: 'brush_edge',
      tier: 1,
      name: '笔锋',
      basePrice: 12,
      price: 12,
      locked: false,
      sold: false,
      shortEffect: '',
    };
    const shop: ShopState = { ...baseShop, slots: customSlots };
    const fullPlayer: ShopPlayerSnapshot = { ...thunderPlayer, weapons: fullWeapons };

    const failNew = buyShelfItem(shop, fullPlayer, 0, rng);
    expect(failNew.ok).toBe(false);
    if (!failNew.ok) {
      expect(failNew.error).toBe('WEAPON_SLOTS_FULL');
    }

    // 满槽买同名 T1 笔锋 -> 允许购买并合成为 T2 笔锋（槽位仍为 4）
    const okMerge = buyShelfItem(shop, fullPlayer, 1, rng);
    expect(okMerge.ok).toBe(true);
    if (!okMerge.ok) return;
    expect(okMerge.mergedToTier).toBe(2);
    expect(okMerge.player.weapons).toHaveLength(4);
    expect(okMerge.player.weapons.find((w) => w.id === 'brush_edge')?.tier).toBe(2);

    // 验证纯函数 tryAddOrMergeWeapon 级联合成：已有 T1 + T2 + T3 笔锋，再买 T1 一步级联合至 T4！
    const cascade = tryAddOrMergeWeapon(
      [
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
      ],
      { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
      4,
    );
    expect(cascade.ok).toBe(true);
    if (cascade.ok) {
      expect(cascade.merged).toBe(true);
      expect(cascade.resultingTier).toBe(4);
      expect(cascade.weapons).toHaveLength(2);
      expect(cascade.weapons.find((w) => w.id === 'brush_edge')?.tier).toBe(4);
    }
  });
});

describe('shop — 灯芯 5 槽上限、双并蒂红线、出售（临时 0 返还）与拖拽重排', () => {
  it('硬拦截：5 槽上限、禁止重复同名、最多装备 2 个并蒂灯芯', () => {
    const rng = new SeededRng('wick-limits');
    const twins = DUAL_SECT_WICKS.slice(0, 3);
    expect(twins).toHaveLength(3);
    expect(DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks).toBe(2);

    // 先给玩家装好 2 个并蒂灯芯
    const playerWith2Twins: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: twins[0]!.id, sect: twins[0]!.sect, secondarySect: twins[0]!.secondarySect, stacks: 0 },
        { id: twins[1]!.id, sect: twins[1]!.sect, secondarySect: twins[1]!.secondarySect, stacks: 0 },
      ],
    };

    const baseShop = openNightShop(10, playerWith2Twins, [], rng);
    const slots = baseShop.slots.slice();
    // 槽 2 放第 3 个并蒂灯芯 -> 必须被 DUAL_SECT_LIMIT_REACHED 拦截
    slots[2] = {
      slotIndex: 2,
      category: 'wick',
      id: twins[2]!.id,
      wickId: twins[2]!.id,
      sect: twins[2]!.sect,
      secondarySect: twins[2]!.secondarySect,
      rarity: twins[2]!.rarity,
      isTwin: true,
      name: twins[2]!.name,
      basePrice: twins[2]!.price,
      price: twins[2]!.price,
      locked: false,
      sold: false,
      shortEffect: twins[2]!.shortEffect,
    };
    // 槽 3 放已装备同名灯芯 -> 必须被 DUPLICATE_WICK 拦截
    slots[3] = {
      slotIndex: 3,
      category: 'wick',
      id: twins[0]!.id,
      wickId: twins[0]!.id,
      sect: twins[0]!.sect,
      secondarySect: twins[0]!.secondarySect,
      rarity: twins[0]!.rarity,
      isTwin: true,
      name: twins[0]!.name,
      basePrice: twins[0]!.price,
      price: twins[0]!.price,
      locked: false,
      sold: false,
      shortEffect: twins[0]!.shortEffect,
    };
    const shop: ShopState = { ...baseShop, slots };

    const twinFail = buyShelfItem(shop, playerWith2Twins, 2, rng);
    expect(twinFail.ok).toBe(false);
    if (!twinFail.ok) expect(twinFail.error).toBe('DUAL_SECT_LIMIT_REACHED');

    const dupFail = buyShelfItem(shop, playerWith2Twins, 3, rng);
    expect(dupFail.ok).toBe(false);
    if (!dupFail.ok) expect(dupFail.error).toBe('DUPLICATE_WICK');

    // 5 槽已满时拦截购买普通灯芯
    const fullWicks: WickState[] = M1_WICKS.slice(0, 5).map((w) => ({
      id: w.id,
      sect: w.sect,
      stacks: 0,
    }));
    const fullWickPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: fullWicks,
    };
    const sixthWick = M1_WICKS[5]!;
    const slotsFull = baseShop.slots.slice();
    slotsFull[2] = {
      slotIndex: 2,
      category: 'wick',
      id: sixthWick.id,
      wickId: sixthWick.id,
      sect: sixthWick.sect,
      rarity: sixthWick.rarity,
      isTwin: false,
      name: sixthWick.name,
      basePrice: sixthWick.price,
      price: sixthWick.price,
      locked: false,
      sold: false,
      shortEffect: sixthWick.shortEffect,
    };
    const fullFail = buyShelfItem({ ...baseShop, slots: slotsFull }, fullWickPlayer, 2, rng);
    expect(fullFail.ok).toBe(false);
    if (!fullFail.ok) expect(fullFail.error).toBe('WICK_SLOTS_FULL');
  });

  it('sellWick 返还 50% 墨滴（临时灯芯返 0 防套现）且 reorderWicks 无副作用调整触发顺序', () => {
    const w0 = M1_WICKS[0]!;
    const w1 = M1_WICKS[1]!;
    const w2 = M1_WICKS[2]!;
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('gambler', 50),
      wicks: [
        { id: w0.id, sect: w0.sect, stacks: 0 },
        { id: w1.id, sect: w1.sect, stacks: 0, temporary: true },
        { id: w2.id, sect: w2.sect, stacks: 0 },
      ],
    };

    // 越界重排返回纯中文报错（不含英文参数键）且保持原状态不变
    const outOfBounds = reorderWicks(player, -1, 99);
    expect(outOfBounds.ok).toBe(false);
    if (!outOfBounds.ok) {
      expect(outOfBounds.error).toBe('INVALID_WICK_INDEX');
      expect(outOfBounds.reason).not.toMatch(/[a-zA-Z]/);
      expect(outOfBounds.player).toBe(player);
    }

    // 拖拽重排：把槽 2 拖到槽 0
    const reordered = reorderWicks(player, 2, 0);
    expect(reordered.ok).toBe(true);
    if (!reordered.ok) return;
    expect(reordered.player.wicks.map((w) => w.id)).toEqual([w2.id, w0.id, w1.id]);

    // 卖普通灯芯 w2 -> 返 50% 墨滴
    const soldNormal = sellWick(reordered.player, 0);
    expect(soldNormal.ok).toBe(true);
    if (!soldNormal.ok) return;
    const expectedRefund = Math.floor(
      WICKS_BY_ID[w2.id]!.price * DECK_SERVICE_PRICING.wickSellRefundRate,
    );
    expect(soldNormal.refund).toBe(expectedRefund);
    expect(soldNormal.player.inkDrops).toBe(50 + expectedRefund);

    // 卖临时灯芯 w1（目前在索引 1）-> 返 0 墨滴
    const soldTemp = sellWick(soldNormal.player, 1);
    expect(soldTemp.ok).toBe(true);
    if (!soldTemp.ok) return;
    expect(soldTemp.refund).toBe(0);
    expect(soldTemp.player.inkDrops).toBe(soldNormal.player.inkDrops);
    expect(soldTemp.player.wicks).toHaveLength(1);
  });
});

describe('shop — 道具属性边界、符牌包 3 选 1、诀谱升级与赌客 +15% 物价', () => {
  it('购买道具应用 applyStatModifiers 边界、购买诀谱升级牌型、符牌包 3 选 1 / 跳过完整流程', () => {
    const rng = new SeededRng('items-pack-manual');
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        dodge: 0.58, // 接近 0.6 上限
      },
    };
    let shop = openNightShop(4, player, [], rng);

    // 买道具槽 4：验证购买成功且 dodge 严格受 PLAYER_STAT_BOUNDS.maxDodge 钳位
    const boughtItem = buyShelfItem(shop, player, 4, rng);
    expect(boughtItem.ok).toBe(true);
    if (!boughtItem.ok) return;
    expect(boughtItem.player.stats.dodge).toBeLessThanOrEqual(PLAYER_STAT_BOUNDS.maxDodge);

    // 买秘籍卷轴槽 7（3 选 1 诀谱包）：进入 pendingManualPack -> 选第 1 本升至 Lv.2
    const manualSlot = boughtItem.state.slots[7]!;
    expect(manualSlot.category).toBe('manual');
    if (manualSlot.category === 'manual') {
      expect(manualSlot.basePrice).toBe(MANUAL_PACKS_BY_ID[manualSlot.packId!]!.price);
    }
    const boughtManual = buyShelfItem(boughtItem.state, boughtItem.player, 7, rng);
    expect(boughtManual.ok).toBe(true);
    if (!boughtManual.ok || manualSlot.category !== 'manual') return;
    expect(boughtManual.state.pendingManualPack).not.toBeNull();
    expect(boughtManual.state.pendingManualPack!.choices).toHaveLength(3);
    expect(new Set(boughtManual.state.pendingManualPack!.choices).size).toBe(3);
    expect(canLeaveShop(boughtManual.state)).toBe(false);

    // 未选完秘籍卷轴时禁止刷新或购买其他槽位
    const blockedByManual = rerollShop(boughtManual.state, boughtManual.player, rng);
    expect(blockedByManual.ok).toBe(false);
    if (!blockedByManual.ok) expect(blockedByManual.error).toBe('PENDING_MANUAL_PACK');

    const pickedManual = pickManualFromPack(boughtManual.state, boughtManual.player, 0);
    expect(pickedManual.ok).toBe(true);
    if (!pickedManual.ok) return;
    expect(pickedManual.state.pendingManualPack).toBeNull();
    expect(canLeaveShop(pickedManual.state)).toBe(true);
    expect(pickedManual.newLevel).toBe(2);
    expect(pickedManual.player.manualLevels[pickedManual.handType]).toBe(2);

    // 买符牌包槽 6 -> 进入 pendingCardPack (3 选 1)
    const boughtPack = buyShelfItem(pickedManual.state, pickedManual.player, 6, rng);
    expect(boughtPack.ok).toBe(true);
    if (!boughtPack.ok) return;
    expect(boughtPack.state.pendingCardPack).not.toBeNull();
    expect(boughtPack.state.pendingCardPack!.choices).toHaveLength(3);

    // 未选完符牌包时禁止刷新或再买其他货架
    const blockedReroll = rerollShop(boughtPack.state, boughtPack.player, rng);
    expect(blockedReroll.ok).toBe(false);
    if (!blockedReroll.ok) expect(blockedReroll.error).toBe('PENDING_CARD_PACK');

    // 选第 2 张入牌组
    const picked = pickCardFromPack(boughtPack.state, boughtPack.player, 1);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.state.pendingCardPack).toBeNull();
    expect(picked.player.deck).toHaveLength(41);
    expect(picked.player.deck.some((c) => c.id === picked.pickedCard.id)).toBe(true);

    // 跳过流程测试
    const refreshed = rerollShop(picked.state, picked.player, rng);
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    const pack2 = buyShelfItem(refreshed.state, refreshed.player, 6, rng);
    expect(pack2.ok).toBe(true);
    if (!pack2.ok) return;
    const skipped = skipCardPack(pack2.state, pack2.player);
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.state.pendingCardPack).toBeNull();
    expect(skipped.player.deck).toHaveLength(41);
  });

  it('赌客（gambler）所有货架、刷新与牌组服务统一上涨 15%', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 200);
    const gamblerPlayer = createInitialShopPlayer('gambler', 200);

    const sBase = openNightShop(1, basePlayer, [], new SeededRng('price-mult'));
    const sGambler = openNightShop(1, gamblerPlayer, [], new SeededRng('price-mult'));

    expect(sBase.priceMult).toBe(1);
    expect(sGambler.priceMult).toBe(1.15);

    for (let i = 0; i < 8; i++) {
      expect(sGambler.slots[i]!.price).toBe(
        Math.round(sBase.slots[i]!.basePrice * 1.15),
      );
    }
    expect(getCurrentRerollPrice(sGambler)).toBe(Math.round(4 * 1.15)); // 5
    expect(getAddCardPrice(sGambler)).toBe(Math.round(10 * 1.15)); // 12
    expect(getIncineratePrice(sGambler)).toBe(Math.round(16 * 1.15)); // 18
    expect(getApplySealPrice(sGambler, 'glaze')).toBe(Math.round(18 * 1.15)); // 21
  });
});

describe('shop — 牌组服务（加牌 / 焚化限次与15张下限 / 封蜡）与夜末利息结算', () => {
  it('焚化严格执行：每夜限 1 次、跨夜递增价、牌组硬下限 >= 15 张', () => {
    const rng = new SeededRng('deck-services');
    let player = createInitialShopPlayer('lantern_bearer', 500);
    let shop = openNightShop(1, player, [], rng);

    // 第 1 次焚化：16 墨滴，成功
    expect(getIncineratePrice(shop)).toBe(16);
    const inc1 = buyIncinerateCard(shop, player, player.deck[0]!.id);
    expect(inc1.ok).toBe(true);
    if (!inc1.ok) return;
    expect(inc1.cost).toBe(16);
    expect(inc1.player.deck).toHaveLength(39);
    expect(inc1.state.incinerateCountThisNight).toBe(1);
    expect(inc1.state.totalIncinerateCount).toBe(1);

    // 同一夜第 2 次焚化 -> 被 INCINERATE_NIGHT_LIMIT_REACHED 拦截
    const incSameNight = buyIncinerateCard(inc1.state, inc1.player, inc1.player.deck[0]!.id);
    expect(incSameNight.ok).toBe(false);
    if (!incSameNight.ok) {
      expect(incSameNight.error).toBe('INCINERATE_NIGHT_LIMIT_REACHED');
    }

    // 进入第 2 夜：每夜计数重置，但总焚化计数延续 -> 价格涨至 16 + 6 = 22 墨滴
    const shopNight2 = openNightShop(2, inc1.player, [], rng);
    expect(getIncineratePrice(shopNight2)).toBe(22);

    // 当牌组仅剩 15 张时，严禁继续焚化（MIN_DECK_SIZE_REACHED）
    const minDeckPlayer: ShopPlayerSnapshot = {
      ...inc1.player,
      deck: inc1.player.deck.slice(0, DECK_SERVICE_PRICING.minDeckSize),
    };
    const incMinFail = buyIncinerateCard(shopNight2, minDeckPlayer, minDeckPlayer.deck[0]!.id);
    expect(incMinFail.ok).toBe(false);
    if (!incMinFail.ok) {
      expect(incMinFail.error).toBe('MIN_DECK_SIZE_REACHED');
    }
  });

  it('加牌与封蜡（含蜡封覆盖）逐次递增价格且不可变更新牌组', () => {
    const rng = new SeededRng('add-and-seal');
    const player = createInitialShopPlayer('lantern_bearer', 300);
    const shop = openNightShop(2, player, [], rng);

    // 加牌：10 -> 13
    const add1 = buyAddCard(shop, player, rng);
    expect(add1.ok).toBe(true);
    if (!add1.ok) return;
    expect(add1.cost).toBe(10);
    expect(add1.player.deck).toHaveLength(41);
    expect(getAddCardPrice(add1.state)).toBe(13);

    // 给第一张牌上金蜡（14 墨滴），再覆盖为琉璃（18 + 2 = 20 墨滴）
    const targetId = add1.player.deck[0]!.id;
    const seal1 = buyApplyWaxSeal(add1.state, add1.player, targetId, 'gold_wax');
    expect(seal1.ok).toBe(true);
    if (!seal1.ok) return;
    expect(seal1.cost).toBe(14);
    expect(seal1.updatedCard.seal).toBe('gold_wax');

    const seal2 = buyApplyWaxSeal(seal1.state, seal1.player, targetId, 'glaze');
    expect(seal2.ok).toBe(true);
    if (!seal2.ok) return;
    expect(seal2.cost).toBe(20);
    expect(seal2.updatedCard.seal).toBe('glaze');
    expect(seal2.player.deck.find((c) => c.id === targetId)!.seal).toBe('glaze');
    // 原 player 未被修改
    expect(player.deck[0]!.seal).toBe('none');
  });

  it('夜末利息每 25 墨滴 +1（上限 +5），且无面伶先流失 3% 墨滴再计息', () => {
    expect(computeNightInterest(0)).toBe(0);
    expect(computeNightInterest(24)).toBe(0);
    expect(computeNightInterest(25)).toBe(1);
    expect(computeNightInterest(124)).toBe(4);
    expect(computeNightInterest(125)).toBe(5);
    expect(computeNightInterest(999)).toBe(5);

    const normalSettle = settleNightEndEconomy(100, 3, 'lantern_bearer');
    expect(normalSettle).toEqual({
      night: 3,
      inkBefore: 100,
      walkerInkLoss: 0,
      interestEarned: 4,
      wickBonusInk: 0,
      inkAfter: 104,
    });

    // 装备「夜市商灯」(wick_night_peddler) 时，夜末自动触发 on_night_end +8 墨滴
    const peddlerSettle = settleNightEndEconomy(100, 3, 'lantern_bearer', [
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
    ]);
    expect(peddlerSettle).toEqual({
      night: 3,
      inkBefore: 100,
      walkerInkLoss: 0,
      interestEarned: 4,
      wickBonusInk: 8,
      inkAfter: 112,
    });

    // 无面伶持有 100 墨滴：先流失 ceil(100 * 0.03) = 3 -> 剩 97 -> 计息 floor(97 / 25) = 3 -> 结余 100
    const facelessSettle = settleNightEndEconomy(100, 3, 'faceless_actor');
    expect(facelessSettle).toEqual({
      night: 3,
      inkBefore: 100,
      walkerInkLoss: 3,
      interestEarned: 3,
      wickBonusInk: 0,
      inkAfter: 100,
    });

    // 防低存款逃税：无面伶持有 10 墨滴（<= 33）仍至少扣 1 墨滴；0 墨滴扣 0
    expect(settleNightEndEconomy(10, 3, 'faceless_actor')).toEqual({
      night: 3,
      inkBefore: 10,
      walkerInkLoss: 1,
      interestEarned: 0,
      wickBonusInk: 0,
      inkAfter: 9,
    });
    expect(settleNightEndEconomy(0, 3, 'faceless_actor').walkerInkLoss).toBe(0);
  });
});

describe('shop — designer 审校红线 (B1 商灯实时调价 / B2 卖武器 / B3 目录并蒂 / B4 点数校验 / 纯重算与离开保护)', () => {
  it('B1：买/卖「夜市商灯」(wick_night_peddler) 当夜实时重算所有未售货架与服务价，杜绝卖灯白嫖折扣', () => {
    const rng = new SeededRng('peddler-live-price');
    const peddlerDef = WICKS_BY_ID['wick_night_peddler']!;
    expect(peddlerDef).toBeDefined();

    const player = createInitialShopPlayer('lantern_bearer', 200);
    const baseShop = openNightShop(1, player, [], rng);
    const slots = baseShop.slots.slice();
    slots[2] = {
      slotIndex: 2,
      category: 'wick',
      id: peddlerDef.id,
      wickId: peddlerDef.id,
      sect: peddlerDef.sect,
      rarity: peddlerDef.rarity,
      isTwin: false,
      name: peddlerDef.name,
      basePrice: peddlerDef.price,
      price: peddlerDef.price,
      locked: false,
      sold: false,
      shortEffect: peddlerDef.shortEffect,
    };
    const shop: ShopState = { ...baseShop, slots };

    const originalSlot0Price = shop.slots[0]!.price;
    const originalAddCardPrice = getAddCardPrice(shop);

    // 买下夜市商灯 -> 当夜 priceMult 立刻变为 0.85，未售货架槽 0 与加牌价同步八五折！
    const bought = buyShelfItem(shop, player, 2, rng);
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    expect(bought.state.priceMult).toBe(0.85);
    expect(bought.state.slots[0]!.price).toBe(
      Math.max(1, Math.round(bought.state.slots[0]!.basePrice * 0.85)),
    );
    expect(getAddCardPrice(bought.state)).toBe(Math.max(1, Math.round(originalAddCardPrice * 0.85)));

    // 立刻在夜市卖掉商灯 -> 当夜 priceMult 立即恢复 1.0，货架槽 0 与加牌价立刻恢复原价！
    const sold = sellWickInShop(bought.state, bought.player, 0);
    expect(sold.ok).toBe(true);
    if (!sold.ok) return;
    expect(sold.state.priceMult).toBe(1);
    expect(sold.state.slots[0]!.price).toBe(originalSlot0Price);
    expect(getAddCardPrice(sold.state)).toBe(originalAddCardPrice);

    // 即使外部绕过 sellWickInShop 直接 syncShopPriceMult 也能正确对齐
    expect(syncShopPriceMult(bought.state, sold.player).priceMult).toBe(1);
  });

  it('B2：sellWeapon 返还对应阶数 50% 墨滴解满槽死锁，且严禁卖出最后一把武器', () => {
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 20),
      weapons: [
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 }, // basePrice=12, T2 mult=2 -> 24 * 0.5 = 12
        { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 }, // basePrice=15 -> floor(7.5)=7
      ],
    };

    expect(getWeaponSellRefund('brush_edge', 2)).toBe(12);
    expect(getWeaponSellRefund('bronze_bell', 1)).toBe(7);

    const sellFirst = sellWeapon(player, 0);
    expect(sellFirst.ok).toBe(true);
    if (!sellFirst.ok) return;
    expect(sellFirst.refund).toBe(getWeaponSellRefund('brush_edge', 2));
    expect(sellFirst.player.inkDrops).toBe(32);
    expect(sellFirst.player.weapons).toHaveLength(1);

    // 仅剩最后 1 把武器 -> 严禁卖出
    const sellLast = sellWeapon(sellFirst.player, 0);
    expect(sellLast.ok).toBe(false);
    if (!sellLast.ok) {
      expect(sellLast.error).toBe('CANNOT_SELL_LAST_WEAPON');
    }
  });

  it('B3 & B4：目录级并蒂计数拦截 + buyAddCard 点数 1..10 校验 + canLeaveShop + 道具基准纯重算', () => {
    const rng = new SeededRng('b3-b4-checks');
    const twins = DUAL_SECT_WICKS.slice(0, 3);

    // B3：故意不写 WickState.secondarySect，验证 buyShelfItem 查目录仍能识别已装备 2 个并蒂并拦截第 3 个
    const playerImplicitTwins: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: twins[0]!.id, sect: twins[0]!.sect, stacks: 0 },
        { id: twins[1]!.id, sect: twins[1]!.sect, stacks: 0 },
      ],
    };
    const shop = openNightShop(10, playerImplicitTwins, [], rng);
    const slots = shop.slots.slice();
    slots[2] = {
      slotIndex: 2,
      category: 'wick',
      id: twins[2]!.id,
      wickId: twins[2]!.id,
      sect: twins[2]!.sect,
      secondarySect: twins[2]!.secondarySect,
      rarity: twins[2]!.rarity,
      isTwin: true,
      name: twins[2]!.name,
      basePrice: twins[2]!.price,
      price: twins[2]!.price,
      locked: false,
      sold: false,
      shortEffect: twins[2]!.shortEffect,
    };
    const b3Fail = buyShelfItem({ ...shop, slots }, playerImplicitTwins, 2, rng);
    expect(b3Fail.ok).toBe(false);
    if (!b3Fail.ok) expect(b3Fail.error).toBe('DUAL_SECT_LIMIT_REACHED');

    // B4：buyAddCard 非法点数 (0 / 11 / 5.5) 返回 INVALID_CARD_RANK
    for (const badRank of [0, 11, 5.5, -3]) {
      const bad = buyAddCard(shop, playerImplicitTwins, rng, { element: 'ember', rank: badRank });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.error).toBe('INVALID_CARD_RANK');
    }

    // canLeaveShop：未开包 true，开包未选 false，跳过后恢复 true
    expect(canLeaveShop(shop)).toBe(true);
    const openedPack = buyShelfItem(shop, playerImplicitTwins, 6, rng);
    expect(openedPack.ok).toBe(true);
    if (!openedPack.ok) return;
    expect(canLeaveShop(openedPack.state)).toBe(false);
    const afterSkip = skipCardPack(openedPack.state, openedPack.player);
    expect(afterSkip.ok).toBe(true);
    if (!afterSkip.ok) return;
    expect(canLeaveShop(afterSkip.state)).toBe(true);

    // 道具纯重算验证（ownedItemIds 防百分比复利）：两件「青竹草履」(+12% moveSpeedPct)
    // 纯重算：240 * (1 + 0.12 + 0.12) = 298（而非复利 240 * 1.12 * 1.12 = 301）
    const pBase = createInitialShopPlayer('lantern_bearer', 300);
    const itemSlots = shop.slots.slice();
    itemSlots[4] = {
      slotIndex: 4,
      category: 'item',
      id: 'bamboo_sandals',
      itemId: 'bamboo_sandals',
      rarity: 'common',
      name: '青竹草履',
      basePrice: 12,
      price: 12,
      locked: false,
      sold: false,
      shortEffect: '',
    };
    itemSlots[5] = { ...itemSlots[4], slotIndex: 5 };
    const sItem: ShopState = { ...shop, slots: itemSlots };
    const buy1 = buyShelfItem(sItem, pBase, 4, rng);
    expect(buy1.ok).toBe(true);
    if (!buy1.ok) return;
    const buy2 = buyShelfItem(buy1.state, buy1.player, 5, rng);
    expect(buy2.ok).toBe(true);
    if (!buy2.ok) return;
    expect(buy2.player.ownedItemIds).toEqual(['bamboo_sandals', 'bamboo_sandals']);
    expect(buy2.player.stats.moveSpeed).toBe(Math.round(240 * 1.24)); // 298，非复利 301
  });
});

describe('shop — M2 秘籍卷轴 3 选 1 亲和、符牌包主元素亲和与三项改牌服务', () => {
  it('秘籍卷轴 3 选 1：保底 1 本构筑亲和诀谱、3 本互不重复、支持跳过且锁定 canLeaveShop', () => {
    // 装备霜门灯芯 + 将 flush 升到 Lv.4 -> 亲和候选必命中同元素/同素顺
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 300),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
      manualLevels: {
        ...createInitialShopPlayer('lantern_bearer', 300).manualLevels,
        flush: 4,
      },
    };

    const rng = new SeededRng('m2-manual-pack-affinity');
    let flushHitCount = 0;
    const trials = 60;
    for (let i = 0; i < trials; i++) {
      const shop = openNightShop(5, frostPlayer, [], rng);
      const opened = buyShelfItem(shop, frostPlayer, 7, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;
      const choices = opened.state.pendingManualPack!.choices;
      expect(choices).toHaveLength(3);
      expect(new Set(choices).size).toBe(3);
      // 第 1 本由构筑亲和产出：霜门 + Lv.4 同素时必落在 flush / straight_flush 中
      expect(['flush', 'straight_flush']).toContain(choices[0]);
      if (choices.includes('flush')) {
        flushHitCount += 1;
      }
    }
    expect(flushHitCount).toBeGreaterThanOrEqual(45);

    // 验证 skipManualPack 恢复 canLeaveShop === true 且不修改诀谱等级
    const s0 = openNightShop(2, frostPlayer, [], new SeededRng('m2-manual-skip'));
    const o0 = buyShelfItem(s0, frostPlayer, 7, new SeededRng('m2-manual-skip-buy'));
    expect(o0.ok).toBe(true);
    if (!o0.ok) return;
    expect(canLeaveShop(o0.state)).toBe(false);
    // 越界选项拦截
    const badPick = pickManualFromPack(o0.state, o0.player, 5);
    expect(badPick.ok).toBe(false);
    if (!badPick.ok) expect(badPick.error).toBe('INVALID_PACK_CHOICE');
    const skipped = skipManualPack(o0.state, o0.player);
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(canLeaveShop(skipped.state)).toBe(true);
    expect(skipped.player.manualLevels).toEqual(frostPlayer.manualLevels);
  });

  it('符牌包 3 选 1：第 1 张按已装备非杂家灯芯主元素温和亲和（显著高于 25% 均匀基线）', () => {
    const thunderPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 5000),
      wicks: [
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      ],
    };

    const rng = new SeededRng('m2-card-pack-affinity');
    let slot0Thunder = 0;
    const trials = 200;
    for (let i = 0; i < trials; i++) {
      const shop = openNightShop(3, thunderPlayer, [], rng);
      const res = buyShelfItem(shop, thunderPlayer, 6, rng);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      if (res.state.pendingCardPack!.choices[0]!.element === 'thunder') {
        slot0Thunder += 1;
      }
    }
    // 预期 ~66.25%（55% + 45%*25%），远高于 25% 均匀分布，且非 100% 硬锁
    expect(slot0Thunder).toBeGreaterThan(100);
    expect(slot0Thunder).toBeLessThan(175);
  });

  it('三项改牌服务（染色 / 调点 / 复制）：递增价、每夜限 1 次、边界护栏（同色 / 1..10 / ≤52 张 / 同素同点 ≤6）与赌客物价', () => {
    const rng = new SeededRng('m2-deck-sculpt');
    let player = createInitialShopPlayer('lantern_bearer', 1000);
    // 先给 card_ember_1 盖上金蜡，验证三项服务均完整保留蜡封
    let shop = openNightShop(1, player, [], rng);
    const sealed = buyApplyWaxSeal(shop, player, 'card_ember_1', 'gold_wax');
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    shop = sealed.state;
    player = sealed.player;

    // 1. 染色（12 -> 16）：禁止染成当前元素；每夜限 1 次；跨夜递增
    expect(getDyeCardPrice(shop)).toBe(12);
    const sameElFail = buyDyeCardElement(shop, player, 'card_ember_1', 'ember');
    expect(sameElFail.ok).toBe(false);
    if (!sameElFail.ok) expect(sameElFail.error).toBe('SAME_ELEMENT');

    const dye1 = buyDyeCardElement(shop, player, 'card_ember_1', 'frost');
    expect(dye1.ok).toBe(true);
    if (!dye1.ok) return;
    expect(dye1.cost).toBe(12);
    expect(dye1.updatedCard).toEqual({
      id: 'card_ember_1',
      element: 'frost',
      rank: 1,
      seal: 'gold_wax',
    });
    expect(dye1.state.dyeCountThisNight).toBe(1);
    expect(dye1.player.dyeCountThisRun).toBe(1);
    expect(getDyeCardPrice(dye1.state)).toBe(16);

    const dyeSameNightFail = buyDyeCardElement(dye1.state, dye1.player, 'card_ember_2', 'frost');
    expect(dyeSameNightFail.ok).toBe(false);
    if (!dyeSameNightFail.ok) expect(dyeSameNightFail.error).toBe('DYE_NIGHT_LIMIT_REACHED');

    // 2. 调点（10 -> 13）：严限 1..10；每夜限 1 次；保留元素与蜡封
    shop = dye1.state;
    player = dye1.player;
    expect(getTuneCardRankPrice(shop)).toBe(10);
    const lowFail = buyTuneCardRank(shop, player, 'card_ember_1', -1);
    expect(lowFail.ok).toBe(false);
    if (!lowFail.ok) expect(lowFail.error).toBe('RANK_OUT_OF_RANGE');
    const highFail = buyTuneCardRank(shop, player, 'card_ember_10', 1);
    expect(highFail.ok).toBe(false);
    if (!highFail.ok) expect(highFail.error).toBe('RANK_OUT_OF_RANGE');

    const tune1 = buyTuneCardRank(shop, player, 'card_ember_1', 1);
    expect(tune1.ok).toBe(true);
    if (!tune1.ok) return;
    expect(tune1.cost).toBe(10);
    expect(tune1.updatedCard).toEqual({
      id: 'card_ember_1',
      element: 'frost',
      rank: 2,
      seal: 'gold_wax',
    });
    expect(tune1.state.tuneCountThisNight).toBe(1);
    expect(tune1.player.tuneCountThisRun).toBe(1);
    expect(getTuneCardRankPrice(tune1.state)).toBe(13);

    const tuneSameNightFail = buyTuneCardRank(tune1.state, tune1.player, 'card_ember_2', 1);
    expect(tuneSameNightFail.ok).toBe(false);
    if (!tuneSameNightFail.ok) expect(tuneSameNightFail.error).toBe('TUNE_NIGHT_LIMIT_REACHED');

    // 3. 复制（18 -> 24）：保留元素/点数/蜡封；每夜限 1 次；跨夜递增
    shop = tune1.state;
    player = tune1.player;
    expect(getDuplicateCardPrice(shop)).toBe(18);
    const dup1 = buyDuplicateCard(shop, player, 'card_ember_1', rng);
    expect(dup1.ok).toBe(true);
    if (!dup1.ok) return;
    expect(dup1.cost).toBe(18);
    expect(dup1.duplicatedCard.id).not.toBe('card_ember_1');
    expect(dup1.duplicatedCard.element).toBe('frost');
    expect(dup1.duplicatedCard.rank).toBe(2);
    expect(dup1.duplicatedCard.seal).toBe('gold_wax');
    expect(dup1.player.deck).toHaveLength(41);
    expect(dup1.state.duplicateCountThisNight).toBe(1);
    expect(dup1.player.duplicateCountThisRun).toBe(1);
    expect(getDuplicateCardPrice(dup1.state)).toBe(24);

    const dupSameNightFail = buyDuplicateCard(dup1.state, dup1.player, 'card_ember_2', rng);
    expect(dupSameNightFail.ok).toBe(false);
    if (!dupSameNightFail.ok) expect(dupSameNightFail.error).toBe('DUPLICATE_NIGHT_LIMIT_REACHED');

    // 4. 跨夜重置单夜计数，但整局递增价格延续（16 / 13 / 24）
    const night2Shop = openNightShop(2, dup1.player, [], rng);
    expect(night2Shop.dyeCountThisNight).toBe(0);
    expect(night2Shop.tuneCountThisNight).toBe(0);
    expect(night2Shop.duplicateCountThisNight).toBe(0);
    expect(getDyeCardPrice(night2Shop)).toBe(16);
    expect(getTuneCardRankPrice(night2Shop)).toBe(13);
    expect(getDuplicateCardPrice(night2Shop)).toBe(24);

    // 5. 复制硬上限护栏：同元素同点数 <= 6；总牌组 <= 52
    const sixCopiesDeck = [
      ...Array.from({ length: MAX_SAME_ELEMENT_RANK_COPIES }, (_, idx) => ({
        id: `dup_e9_${idx}`,
        element: 'ember' as const,
        rank: 9,
        seal: 'none' as const,
      })),
      ...player.deck.slice(0, 20),
    ];
    const pSixCopies: ShopPlayerSnapshot = { ...player, deck: sixCopiesDeck };
    const sSixCopies = openNightShop(3, pSixCopies, [], rng);
    const copyLimitFail = buyDuplicateCard(sSixCopies, pSixCopies, 'dup_e9_0', rng);
    expect(copyLimitFail.ok).toBe(false);
    if (!copyLimitFail.ok) expect(copyLimitFail.error).toBe('CARD_COPY_LIMIT_REACHED');

    const fullDeck52 = Array.from({ length: MAX_DECK_SIZE }, (_, idx) => ({
      id: `full_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: (idx % 10) + 1,
      seal: 'none' as const,
    }));
    const pFull52: ShopPlayerSnapshot = { ...player, deck: fullDeck52 };
    const sFull52 = openNightShop(4, pFull52, [], rng);
    const deckLimitFail = buyDuplicateCard(sFull52, pFull52, 'full_0', rng);
    expect(deckLimitFail.ok).toBe(false);
    if (!deckLimitFail.ok) expect(deckLimitFail.error).toBe('MAX_DECK_SIZE_REACHED');

    // 6. 赌客 +15% 物价同步作用于秘籍卷轴与三项改牌服务
    const gambler = createInitialShopPlayer('gambler', 500);
    const sGambler = openNightShop(1, gambler, [], rng);
    expect(sGambler.slots[7]!.price).toBe(Math.round(MANUAL_PACK_BASE_PRICE * 1.15)); // 18
    expect(getDyeCardPrice(sGambler)).toBe(Math.round(12 * 1.15)); // 14
    expect(getTuneCardRankPrice(sGambler)).toBe(Math.round(10 * 1.15)); // 12
    expect(getDuplicateCardPrice(sGambler)).toBe(Math.round(18 * 1.15)); // 21
  });

  it('P0-1 5 杂基石首刷免费 + P1-2 MAX_DECK_SIZE(52) 全入口封堵 + P2-1 错误文案纯中文无英文枚举外露', () => {
    const rng = new SeededRng('audit-p0-p1-p2-shop');

    // 1. 5 杂基石「墨海通玄」：每夜首次刷新 0 墨滴（兼容 1 参 UI 查询与 2 参查询），第 2 次恢复正常递增价
    const fiveMiscPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 0), // 故意设 0 墨滴验证免费首刷可执行！
      wicks: [
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
        { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      ],
    };
    const miscShop = openNightShop(3, fiveMiscPlayer, [], rng);
    expect(getCurrentRerollPrice(miscShop)).toBe(0);
    expect(getCurrentRerollPrice(miscShop, fiveMiscPlayer)).toBe(0);

    const freeReroll = rerollShop(miscShop, fiveMiscPlayer, rng);
    expect(freeReroll.ok).toBe(true);
    if (freeReroll.ok) {
      expect(freeReroll.cost).toBe(0);
      expect(freeReroll.player.inkDrops).toBe(0);
      expect(freeReroll.state.rerollCount).toBe(1);
      // 第 2 次刷新恢复收费且 0 墨滴无法再刷
      expect(getCurrentRerollPrice(freeReroll.state, freeReroll.player)).toBeGreaterThan(0);
      const secondReroll = rerollShop(freeReroll.state, freeReroll.player, rng);
      expect(secondReroll.ok).toBe(false);
    }

    // 卖掉 1 枚杂家灯芯跌破 5 杂后，当夜立即失去首刷免费
    const soldMisc = sellWickInShop(miscShop, fiveMiscPlayer, 0);
    expect(soldMisc.ok).toBe(true);
    if (soldMisc.ok) {
      expect(getCurrentRerollPrice(soldMisc.state)).toBeGreaterThan(0);
      expect(getCurrentRerollPrice(soldMisc.state, soldMisc.player)).toBeGreaterThan(0);
    }

    // 2. P1-2：MAX_DECK_SIZE (52) 全入口封堵（buyAddCard / buyShelfItem card_pack / pickCardFromPack）
    const fullDeck52 = Array.from({ length: MAX_DECK_SIZE }, (_, idx) => ({
      id: `deck52_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: (idx % 10) + 1,
      seal: 'none' as const,
    }));
    const fullPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      deck: fullDeck52,
    };
    const fullShop = openNightShop(5, fullPlayer, [], rng);

    const addFail = buyAddCard(fullShop, fullPlayer, rng);
    expect(addFail.ok).toBe(false);
    if (!addFail.ok) {
      expect(addFail.error).toBe('MAX_DECK_SIZE_REACHED');
      expect(addFail.reason).toBe('牌组已达上限（52/52），无法继续加牌');
    }

    const packFail = buyShelfItem(fullShop, fullPlayer, 6, rng);
    expect(packFail.ok).toBe(false);
    if (!packFail.ok) {
      expect(packFail.error).toBe('MAX_DECK_SIZE_REACHED');
      expect(packFail.reason).toBe('牌组已达上限（52/52），无法继续加牌');
      expect(packFail.player.inkDrops).toBe(500); // 未扣费
    }

    // 51 张买符牌包后若牌组已达 52 张（例如被额外塞满），pickCardFromPack 也必须拦截
    const shopWithPendingPack = {
      ...fullShop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        choices: [{ id: 'pack_extra_1', element: 'ember' as const, rank: 8, seal: 'none' as const }],
        remainingPicks: 1,
      },
    };
    const pickFail = pickCardFromPack(shopWithPendingPack, fullPlayer, 0);
    expect(pickFail.ok).toBe(false);
    if (!pickFail.ok) {
      expect(pickFail.error).toBe('MAX_DECK_SIZE_REACHED');
      expect(pickFail.reason).toBe('牌组已达上限（52/52），无法继续加牌');
    }

    // 3. P2-1：错误文案 100% 纯中文，严禁裸露 ember/frost/thunder/shadow 或原始 cardId
    const basePlayer = createInitialShopPlayer('lantern_bearer', 500);
    const baseShop = openNightShop(2, basePlayer, [], rng);
    const emberCard = basePlayer.deck.find((c) => c.element === 'ember')!;
    const sameElementFail = buyDyeCardElement(baseShop, basePlayer, emberCard.id, 'ember');
    expect(sameElementFail.ok).toBe(false);
    if (!sameElementFail.ok) {
      expect(sameElementFail.reason).toContain('烬');
      expect(sameElementFail.reason).not.toMatch(/ember|frost|thunder|shadow|card_/i);
    }

    const missingCardFail = buyDyeCardElement(baseShop, basePlayer, 'card_nonexistent_999', 'frost');
    expect(missingCardFail.ok).toBe(false);
    if (!missingCardFail.ok) {
      expect(missingCardFail.reason).not.toMatch(/card_nonexistent/i);
    }

    const sixCopiesPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: [
        ...Array.from({ length: MAX_SAME_ELEMENT_RANK_COPIES }, (_, i) => ({
          id: `copy_f7_${i}`,
          element: 'frost' as const,
          rank: 7,
          seal: 'none' as const,
        })),
        ...basePlayer.deck.slice(0, 20),
      ],
    };
    const copyShop = openNightShop(2, sixCopiesPlayer, [], rng);
    const dupLimitFail = buyDuplicateCard(copyShop, sixCopiesPlayer, 'copy_f7_0', rng);
    expect(dupLimitFail.ok).toBe(false);
    if (!dupLimitFail.ok) {
      expect(dupLimitFail.reason).toContain('霜 7');
      expect(dupLimitFail.reason).not.toMatch(/ember|frost|thunder|shadow|copy_f7/i);
    }
  });

  it('审计复现 3.6：buyApplyWaxSeal 禁止对已带相同蜡封的符牌重复付费覆盖，仅允许覆盖不同蜡封', () => {
    const rng = new SeededRng('audit-3-6-same-seal');
    const player0 = createInitialShopPlayer('lantern_bearer', 200);
    const shop0 = openNightShop(1, player0, [], rng);
    const cardId = player0.deck[0]!.id;

    const firstSeal = buyApplyWaxSeal(shop0, player0, cardId, 'gold_wax');
    expect(firstSeal.ok).toBe(true);
    if (!firstSeal.ok) return;

    const inkAfterFirst = firstSeal.player.inkDrops;
    const countAfterFirst = firstSeal.state.totalApplySealCount;

    // 重复施加相同蜡封 gold_wax -> 必须拦截（0 扣墨、不涨价、复用既有错误码保持 ArenaScene 穷尽映射兼容）
    const sameSealFail = buyApplyWaxSeal(firstSeal.state, firstSeal.player, cardId, 'gold_wax');
    expect(sameSealFail.ok).toBe(false);
    if (!sameSealFail.ok) {
      expect(sameSealFail.error).toBe('ALREADY_SOLD');
      expect(sameSealFail.reason).toContain('金蜡');
      expect(sameSealFail.player.inkDrops).toBe(inkAfterFirst);
      expect(sameSealFail.state.totalApplySealCount).toBe(countAfterFirst);
    }

    // 覆盖为不同蜡封 cinnabar 仍正常成功
    const diffSeal = buyApplyWaxSeal(firstSeal.state, firstSeal.player, cardId, 'cinnabar');
    expect(diffSeal.ok).toBe(true);
    if (diffSeal.ok) {
      expect(diffSeal.updatedCard.seal).toBe('cinnabar');
    }
  });

  it('平衡漏洞封堵：同元素同点数 6 张副本上限全入口生效（染墨/调点±1/指定加牌/符牌包选牌均不得绕过堆出 7+ 张五条逃课）', () => {
    const rng = new SeededRng('balance-6-copy-cap-all-entries');
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const cappedDeck: Card[] = [
      // 影 10 已满 6 张，影 8 已满 6 张
      ...Array.from({ length: MAX_SAME_ELEMENT_RANK_COPIES }, (_, i) => ({
        id: `cap_s10_${i}`,
        element: 'shadow' as const,
        rank: 10,
        seal: 'none' as const,
      })),
      ...Array.from({ length: MAX_SAME_ELEMENT_RANK_COPIES }, (_, i) => ({
        id: `cap_s8_${i}`,
        element: 'shadow' as const,
        rank: 8,
        seal: 'none' as const,
      })),
      { id: 'probe_e10', element: 'ember', rank: 10, seal: 'none' },
      { id: 'probe_s9', element: 'shadow', rank: 9, seal: 'none' },
      { id: 'probe_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'probe_t3', element: 'thunder', rank: 3, seal: 'none' },
    ];
    const player: ShopPlayerSnapshot = { ...base, deck: cappedDeck };
    const shop = openNightShop(4, player, [], rng);

    // 1. 染墨绕过拦截：将 烬 10 染成 影 10 必须被 CARD_COPY_LIMIT_REACHED 拒绝（0 扣墨、不耗次）；染成未满上限的 霜 10 仍放行
    const dyeBlocked = buyDyeCardElement(shop, player, 'probe_e10', 'shadow');
    expect(dyeBlocked.ok).toBe(false);
    if (!dyeBlocked.ok) {
      expect(dyeBlocked.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(dyeBlocked.reason).toContain('影 10');
      expect(dyeBlocked.reason).not.toMatch(/shadow|ember|probe_/i);
      expect(dyeBlocked.player.inkDrops).toBe(500);
      expect(dyeBlocked.state.dyeCountThisNight).toBe(0);
    }
    const dyeAllowed = buyDyeCardElement(shop, player, 'probe_e10', 'frost');
    expect(dyeAllowed.ok).toBe(true);

    // 2. 调点绕过拦截：影 9 +1 变 影 10 与 -1 变 影 8 均必须拦截；霜 5 +1 变 霜 6 仍正常放行
    const tuneUpBlocked = buyTuneCardRank(shop, player, 'probe_s9', 1);
    expect(tuneUpBlocked.ok).toBe(false);
    if (!tuneUpBlocked.ok) {
      expect(tuneUpBlocked.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(tuneUpBlocked.reason).toContain('影 10');
      expect(tuneUpBlocked.player.inkDrops).toBe(500);
      expect(tuneUpBlocked.state.tuneCountThisNight).toBe(0);
    }
    const tuneDownBlocked = buyTuneCardRank(shop, player, 'probe_s9', -1);
    expect(tuneDownBlocked.ok).toBe(false);
    if (!tuneDownBlocked.ok) {
      expect(tuneDownBlocked.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(tuneDownBlocked.reason).toContain('影 8');
      expect(tuneDownBlocked.player.inkDrops).toBe(500);
    }
    const tuneAllowed = buyTuneCardRank(shop, player, 'probe_f5', 1);
    expect(tuneAllowed.ok).toBe(true);

    // 3. 指定加牌绕过拦截：显式添加 影 10 必须拦截；随机加牌绝不产出第 7 张已满签名牌
    const addExplicitBlocked = buyAddCard(shop, player, rng, { element: 'shadow', rank: 10 });
    expect(addExplicitBlocked.ok).toBe(false);
    if (!addExplicitBlocked.ok) {
      expect(addExplicitBlocked.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(addExplicitBlocked.player.inkDrops).toBe(500);
    }
    // 构造全影牌 1..10 中仅 10 满 6 张、其余未满，连买多次随机加牌绝不让影 10 超过 6 张
    let curState = shop;
    let curPlayer = { ...player, inkDrops: 2000 };
    for (let i = 0; i < 12; i++) {
      const added = buyAddCard(curState, curPlayer, rng);
      expect(added.ok).toBe(true);
      if (added.ok) {
        curState = added.state;
        curPlayer = added.player;
      }
    }
    expect(curPlayer.deck.filter((c) => c.element === 'shadow' && c.rank === 10)).toHaveLength(
      MAX_SAME_ELEMENT_RANK_COPIES,
    );
    expect(curPlayer.deck.filter((c) => c.element === 'shadow' && c.rank === 8)).toHaveLength(
      MAX_SAME_ELEMENT_RANK_COPIES,
    );

    // 4. 符牌包防线：pendingCardPack 含已满签名牌时 pickCardFromPack 必须拦截，且新开符牌包不吐出已满签名候选
    const packWithCappedChoice = {
      ...shop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        choices: [{ id: 'pack_s10_over', element: 'shadow' as const, rank: 10, seal: 'none' as const }],
        remainingPicks: 1,
      },
    };
    const pickBlocked = pickCardFromPack(packWithCappedChoice, player, 0);
    expect(pickBlocked.ok).toBe(false);
    if (!pickBlocked.ok) {
      expect(pickBlocked.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(pickBlocked.reason).toContain('影 10');
    }

    // 装备影门灯芯拉高影亲和后多次开符牌包，绝不生成已满 6 张的 影 10 或 影 8
    const shadowAffinityPlayer: ShopPlayerSnapshot = {
      ...player,
      inkDrops: 1000,
      wicks: [{ id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 }],
    };
    for (let trial = 0; trial < 10; trial++) {
      const sPack = openNightShop(4 + trial, shadowAffinityPlayer, [], rng);
      const buyPack = buyShelfItem(sPack, shadowAffinityPlayer, 6, rng);
      expect(buyPack.ok).toBe(true);
      if (buyPack.ok && buyPack.state.pendingCardPack) {
        for (const ch of buyPack.state.pendingCardPack.choices) {
          expect(ch.element === 'shadow' && (ch.rank === 10 || ch.rank === 8)).toBe(false);
        }
      }
    }
  });
});

describe('shop — [BUG-5] externalPriceMult / incineratePriceMult / minDeckSize 贯通与默认回退', () => {
  it('externalPriceMult 叠乘行者与灯芯物价倍率，统一作用于 8 格货架/刷新/全部牌组服务且跨操作不丢失', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 500);
    const gamblerWithPeddler: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('gambler', 500),
      wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
    };

    // computeShopPriceMult 支持 ShopConfig 与数值两种传参，合法有限正数叠乘，非法值安全回退 1
    expect(computeShopPriceMult(basePlayer)).toBe(1);
    expect(computeShopPriceMult(basePlayer, WICKS_BY_ID, { externalPriceMult: 1.1 })).toBe(1.1);
    expect(computeShopPriceMult(basePlayer, WICKS_BY_ID, 1.25)).toBe(1.25);
    expect(
      computeShopPriceMult(gamblerWithPeddler, WICKS_BY_ID, { externalPriceMult: 1.1 }),
    ).toBe(Number((1.15 * 0.85 * 1.1).toFixed(4)));
    for (const bad of [0, -1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(computeShopPriceMult(basePlayer, WICKS_BY_ID, { externalPriceMult: bad })).toBe(1);
    }

    // 同一随机种子对比默认 vs externalPriceMult: 1.1
    const sBase = openNightShop(1, basePlayer, [], new SeededRng('bug5-ext-mult'));
    const sTier3 = openNightShop(1, basePlayer, [], new SeededRng('bug5-ext-mult'), {
      externalPriceMult: 1.1,
    });

    expect(sBase.priceMult).toBe(1);
    expect(sBase.externalPriceMult).toBe(1);
    expect(sBase.incineratePriceMult).toBe(1);
    expect(sBase.minDeckSize).toBe(MIN_DECK_SIZE);

    expect(sTier3.priceMult).toBe(1.1);
    expect(sTier3.externalPriceMult).toBe(1.1);
    for (let i = 0; i < 8; i++) {
      expect(sTier3.slots[i]!.price).toBe(Math.max(1, Math.round(sBase.slots[i]!.basePrice * 1.1)));
    }
    // 刷新（第 1 夜首刷 4->4、二刷 6->7）与全部牌组服务价格一致按 1.1× 抬升
    expect(getCurrentRerollPrice(sTier3)).toBe(Math.round(4 * 1.1));
    expect(getCurrentRerollPrice({ ...sTier3, rerollCount: 1 })).toBe(Math.round(6 * 1.1));
    expect(getAddCardPrice(sTier3)).toBe(Math.round(10 * 1.1)); // 11
    expect(getIncineratePrice(sTier3)).toBe(Math.round(16 * 1.1)); // 18
    expect(getApplySealPrice(sTier3, 'gold_wax')).toBe(Math.round(14 * 1.1)); // 15
    expect(getDyeCardPrice(sTier3)).toBe(Math.round(12 * 1.1)); // 13
    expect(getTuneCardRankPrice(sTier3)).toBe(Math.round(10 * 1.1)); // 11
    expect(getDuplicateCardPrice(sTier3)).toBe(Math.round(18 * 1.1)); // 20

    // 跨夜锁定保留槽从 basePrice 重算，绝不二次复利
    const locked = toggleLockSlot(sTier3, 0);
    const nextNight = openNightShop(2, basePlayer, locked.slots, new SeededRng('bug5-ext-n2'), {
      externalPriceMult: 1.1,
    });
    expect(nextNight.slots[0]!.basePrice).toBe(sTier3.slots[0]!.basePrice);
    expect(nextNight.slots[0]!.price).toBe(Math.max(1, Math.round(sTier3.slots[0]!.basePrice * 1.1)));

    // 在带 externalPriceMult: 1.1 的商店内买/卖商灯（即使后续调用不传 config），externalPriceMult 依然持久生效
    const peddlerDef = WICKS_BY_ID['wick_night_peddler']!;
    const slotsWithPeddler = sTier3.slots.slice();
    slotsWithPeddler[2] = {
      slotIndex: 2,
      category: 'wick',
      id: peddlerDef.id,
      wickId: peddlerDef.id,
      sect: peddlerDef.sect,
      rarity: peddlerDef.rarity,
      isTwin: false,
      name: peddlerDef.name,
      basePrice: peddlerDef.price,
      price: Math.max(1, Math.round(peddlerDef.price * 1.1)),
      locked: false,
      sold: false,
      shortEffect: peddlerDef.shortEffect,
    };
    const boughtPeddler = buyShelfItem(
      { ...sTier3, slots: slotsWithPeddler },
      basePlayer,
      2,
      new SeededRng('bug5-peddler'),
    );
    expect(boughtPeddler.ok).toBe(true);
    if (!boughtPeddler.ok) return;
    expect(boughtPeddler.state.externalPriceMult).toBe(1.1);
    expect(boughtPeddler.state.priceMult).toBe(Number((0.85 * 1.1).toFixed(4))); // 0.935

    const soldPeddler = sellWickInShop(boughtPeddler.state, boughtPeddler.player, 0);
    expect(soldPeddler.ok).toBe(true);
    if (!soldPeddler.ok) return;
    expect(soldPeddler.state.externalPriceMult).toBe(1.1);
    expect(soldPeddler.state.priceMult).toBe(1.1);
  });

  it('incineratePriceMult 叠乘焚化定价并同步生效于 getIncineratePrice / buyIncinerateCard / UI 视图模型', () => {
    const rng = new SeededRng('bug5-inc-mult');
    const player = createInitialShopPlayer('lantern_bearer', 200);

    // 仅开启 incineratePriceMult: 1.3 -> 16 * 1.3 = 20.8 -> 21
    const shopIncOnly = openNightShop(1, player, [], rng, { incineratePriceMult: 1.3 });
    expect(shopIncOnly.incineratePriceMult).toBe(1.3);
    expect(getIncineratePrice(shopIncOnly)).toBe(21);

    // 叠加 externalPriceMult: 1.1 与 incineratePriceMult: 1.3 -> 16 * 1.1 * 1.3 = 22.88 -> 23
    const shopTier8 = openNightShop(1, player, [], rng, {
      externalPriceMult: 1.1,
      incineratePriceMult: 1.3,
    });
    expect(getIncineratePrice(shopTier8)).toBe(23);

    // 精确边界：22 墨滴必须被 INSUFFICIENT_INK 拦截，23 墨滴精确成交且不传 config 也扣 23 墨
    const poorPlayer: ShopPlayerSnapshot = { ...player, inkDrops: 22 };
    const failPoor = buyIncinerateCard(shopTier8, poorPlayer, poorPlayer.deck[0]!.id);
    expect(failPoor.ok).toBe(false);
    if (!failPoor.ok) {
      expect(failPoor.error).toBe('INSUFFICIENT_INK');
      expect(failPoor.reason).toContain('23');
    }

    const exactPlayer: ShopPlayerSnapshot = { ...player, inkDrops: 23 };
    const vmExact = buildDeckOverviewViewModel(shopTier8, exactPlayer);
    expect(vmExact.incineratePrice).toBe(23);
    expect(vmExact.canIncinerate).toBe(true);

    const okInc = buyIncinerateCard(shopTier8, exactPlayer, exactPlayer.deck[0]!.id);
    expect(okInc.ok).toBe(true);
    if (!okInc.ok) return;
    expect(okInc.cost).toBe(23);
    expect(okInc.player.inkDrops).toBe(0);
    // 第 2 次焚化（raw=22）：22 * 1.1 * 1.3 = 31.46 -> 31
    expect(getIncineratePrice(okInc.state)).toBe(31);

    // 非法 incineratePriceMult 安全回退 1
    for (const bad of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const sBad = openNightShop(1, player, [], rng, { incineratePriceMult: bad });
      expect(sBad.incineratePriceMult).toBe(1);
      expect(getIncineratePrice(sBad)).toBe(16);
    }
  });

  it('minDeckSize 控制引擎与 UI 焚化下限，支持可选覆盖，且对非法值与过低值执行安全回退/钳位', () => {
    const rng = new SeededRng('bug5-min-deck');
    const base = createInitialShopPlayer('lantern_bearer', 300);
    const deck19 = base.deck.slice(0, 19);
    const player19: ShopPlayerSnapshot = { ...base, deck: deck19 };

    // minDeckSize: 18 -> 19 张可焚至 18 张，18 张即被拒（不传 config 亦遵循 state.minDeckSize）
    const shop18 = openNightShop(1, player19, [], rng, { minDeckSize: 18 });
    expect(shop18.minDeckSize).toBe(18);

    const vm19 = buildDeckOverviewViewModel(shop18, player19);
    expect(vm19.minDeckSize).toBe(18);
    expect(vm19.canIncinerate).toBe(true);

    const burnedTo18 = buyIncinerateCard(shop18, player19, deck19[0]!.id);
    expect(burnedTo18.ok).toBe(true);
    if (!burnedTo18.ok) return;
    expect(burnedTo18.player.deck).toHaveLength(18);

    // 下一夜重置每夜限次后，18 张牌仍被 MIN_DECK_SIZE_REACHED 拦截，且 UI 视图与单牌可选性 100% 同步
    const shop18Night2 = openNightShop(2, burnedTo18.player, [], rng, { minDeckSize: 18 });
    const blocked18 = buyIncinerateCard(shop18Night2, burnedTo18.player, burnedTo18.player.deck[0]!.id);
    expect(blocked18.ok).toBe(false);
    if (!blocked18.ok) {
      expect(blocked18.error).toBe('MIN_DECK_SIZE_REACHED');
      expect(blocked18.reason).toContain('18 张');
    }

    const vm18 = buildDeckOverviewViewModel(shop18Night2, burnedTo18.player);
    expect(vm18.minDeckSize).toBe(18);
    expect(vm18.canIncinerate).toBe(false);
    expect(vm18.incinerateDisabledReason).toBe('牌组达最低保护下限 (18张)');
    expect(getDeckCardActionEligibility(burnedTo18.player.deck[0]!, 'incinerate', vm18)).toEqual({
      eligible: false,
      reason: '牌组达最低保护下限 (18张)',
    });

    // buildDeckOverviewViewModel 可选参数覆盖（数值与 ShopConfig 两种写法）
    const defaultShop = openNightShop(2, player19, [], rng);
    const vmOverrideNum = buildDeckOverviewViewModel(defaultShop, player19, 20);
    expect(vmOverrideNum.minDeckSize).toBe(20);
    expect(vmOverrideNum.canIncinerate).toBe(false);
    expect(vmOverrideNum.incinerateDisabledReason).toBe('牌组达最低保护下限 (20张)');

    const vmOverrideCfg = buildDeckOverviewViewModel(defaultShop, player19, {
      minDeckSize: 18,
      incineratePriceMult: 1.3,
    });
    expect(vmOverrideCfg.minDeckSize).toBe(18);
    expect(vmOverrideCfg.incineratePrice).toBe(21);
    expect(vmOverrideCfg.canIncinerate).toBe(true);

    // 非法 minDeckSize（0 / 负数 / 小数 / NaN / Infinity）安全回退默认 MIN_DECK_SIZE(15)
    for (const badMin of [0, -5, 18.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const sBad = openNightShop(1, base, [], rng, { minDeckSize: badMin });
      expect(sBad.minDeckSize).toBe(MIN_DECK_SIZE);
    }

    // 过低正整数（如 2）钳位至安全下界 MIN_SAFE_DECK_SIZE(5)
    const shopLowFloor = openNightShop(1, base, [], rng, { minDeckSize: 2 });
    expect(shopLowFloor.minDeckSize).toBe(MIN_SAFE_DECK_SIZE);
    const player5: ShopPlayerSnapshot = { ...base, deck: base.deck.slice(0, MIN_SAFE_DECK_SIZE) };
    const blocked5 = buyIncinerateCard(shopLowFloor, player5, player5.deck[0]!.id);
    expect(blocked5.ok).toBe(false);
    if (!blocked5.ok) {
      expect(blocked5.error).toBe('MIN_DECK_SIZE_REACHED');
      expect(blocked5.reason).toContain(`${MIN_SAFE_DECK_SIZE} 张`);
    }

    // 兼容旧版未带可选字段的 ShopState：安全回退 1 / 1 / 15
    const legacyState: ShopState = {
      ...defaultShop,
      externalPriceMult: undefined,
      incineratePriceMult: undefined,
      minDeckSize: undefined,
    };
    const player15: ShopPlayerSnapshot = { ...base, deck: base.deck.slice(0, MIN_DECK_SIZE) };
    const legacyVm = buildDeckOverviewViewModel(legacyState, player15);
    expect(legacyVm.minDeckSize).toBe(MIN_DECK_SIZE);
    expect(legacyVm.incineratePrice).toBe(16);
    expect(legacyVm.canIncinerate).toBe(false);
    const legacyBlocked = buyIncinerateCard(legacyState, player15, player15.deck[0]!.id);
    expect(legacyBlocked.ok).toBe(false);
    if (!legacyBlocked.ok) expect(legacyBlocked.error).toBe('MIN_DECK_SIZE_REACHED');
  });
});

describe('shop — 32 道具池阶段解锁 (minNight)、稀有度权重、限持 (maxOwned) 与门派亲和', () => {
  it('第 1–4 夜严守 minNight 与绝品封锁（含高幸运），第 14+ 夜解锁绝品且正幸运抬升珍品/绝品出现率', () => {
    expect(getShopPhaseInfo(1)).toEqual({
      phase: 'early',
      label: '初夜货架',
      poolSummary: '凡/良品为主，第 5 夜初现珍品',
    });
    expect(getShopPhaseInfo(6).phase).toBe('early');
    expect(getShopPhaseInfo(7)).toEqual({
      phase: 'mid',
      label: '中夜秘市',
      poolSummary: '珍品高率，第 9 夜解锁绝品器物',
    });
    expect(getShopPhaseInfo(13).phase).toBe('mid');
    expect(getShopPhaseInfo(14)).toEqual({
      phase: 'late',
      label: '终夜藏珍',
      poolSummary: '珍品与绝品器物高概率现世',
    });
    expect(getShopPhaseInfo(20).phase).toBe('late');

    // 第 1–4 夜：即便携带 +50 幸运，绝不刷出 minNight > night 的道具，也绝不刷出 legendary
    const luckyEarlyPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        luck: 50,
      },
    };
    const earlyRng = new SeededRng('item-early-gating');
    for (let night = 1; night <= 4; night++) {
      for (let trial = 0; trial < 40; trial++) {
        const shop = openNightShop(night, luckyEarlyPlayer, [], earlyRng);
        const items = shop.slots.filter((s): s is StatItemShelfItem => s.category === 'item');
        expect(items).toHaveLength(2);
        for (const slot of items) {
          const def = SHOP_ITEMS_BY_ID[slot.itemId]!;
          expect(def).toBeDefined();
          expect(def.minNight ?? 1).toBeLessThanOrEqual(night);
          expect(slot.rarity).not.toBe('legendary');
        }
      }
    }

    // 第 14+ 夜：正常刷出绝品，且高幸运（+60）显著抬升珍品+绝品总比例
    const baseLatePlayer = createInitialShopPlayer('lantern_bearer', 500);
    const highLuckLatePlayer: ShopPlayerSnapshot = {
      ...baseLatePlayer,
      stats: { ...baseLatePlayer.stats, luck: 60 },
    };
    const rngBase = new SeededRng('item-late-luck-base');
    const rngLucky = new SeededRng('item-late-luck-high');
    let baseHighTier = 0;
    let baseLegendaries = 0;
    let luckyHighTier = 0;
    let luckyLegendaries = 0;
    const trials = 300;

    for (let i = 0; i < trials; i++) {
      const sBase = openNightShop(14, baseLatePlayer, [], rngBase);
      for (const slot of sBase.slots) {
        if (slot.category !== 'item') continue;
        if (slot.rarity === 'rare' || slot.rarity === 'legendary') baseHighTier += 1;
        if (slot.rarity === 'legendary') baseLegendaries += 1;
      }

      const sLucky = openNightShop(14, highLuckLatePlayer, [], rngLucky);
      for (const slot of sLucky.slots) {
        if (slot.category !== 'item') continue;
        if (slot.rarity === 'rare' || slot.rarity === 'legendary') luckyHighTier += 1;
        if (slot.rarity === 'legendary') luckyLegendaries += 1;
      }
    }

    expect(baseLegendaries).toBeGreaterThan(0);
    expect(luckyLegendaries).toBeGreaterThan(0);
    expect(luckyHighTier).toBeGreaterThan(baseHighTier);
  });

  it('maxOwned 唯一与多件限持：达上限后退出刷新池、买槽拦截 ALREADY_SOLD 且零副作用，兼容零权小目录回退', () => {
    expect(countOwnedItem({ ownedItemIds: undefined }, 'celestial_script_casket')).toBe(0);
    expect(countOwnedItem({ ownedItemIds: ['bamboo_sandals', 'bamboo_sandals'] }, 'bamboo_sandals')).toBe(2);

    const casketDef = SHOP_ITEMS_BY_ID['celestial_script_casket']!;
    expect(casketDef.maxOwned).toBe(1);

    const rng = new SeededRng('item-max-owned');
    const ownerPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      ownedItemIds: ['celestial_script_casket'],
    };

    // 持有唯一器物后，后续终夜刷新池不再出现该道具
    for (let i = 0; i < 150; i++) {
      const shop = openNightShop(15, ownerPlayer, [], rng);
      for (const slot of shop.slots) {
        if (slot.category === 'item') {
          expect(slot.itemId).not.toBe('celestial_script_casket');
        }
      }
    }

    // 即便该唯一器物已被锁定在货架上，buyShelfItem 也必须返回 ALREADY_SOLD 且不扣墨、不改属性/槽位
    const baseShop = openNightShop(15, ownerPlayer, [], rng);
    const lockedSlots = baseShop.slots.slice();
    lockedSlots[4] = {
      slotIndex: 4,
      category: 'item',
      id: casketDef.id,
      itemId: casketDef.id,
      rarity: casketDef.rarity,
      synergyTag: casketDef.synergyTag,
      maxOwned: casketDef.maxOwned,
      name: casketDef.name,
      basePrice: casketDef.price,
      price: casketDef.price,
      locked: true,
      sold: false,
      shortEffect: casketDef.shortEffect,
    };
    const lockedShop: ShopState = { ...baseShop, slots: lockedSlots };

    const blockedUnique = buyShelfItem(lockedShop, ownerPlayer, 4, rng);
    expect(blockedUnique.ok).toBe(false);
    if (!blockedUnique.ok) {
      expect(blockedUnique.error).toBe('ALREADY_SOLD');
      expect(blockedUnique.reason).toContain('唯一器物');
      expect(blockedUnique.reason).toContain(casketDef.name);
      expect(blockedUnique.player.inkDrops).toBe(500);
      expect(blockedUnique.player.stats).toEqual(ownerPlayer.stats);
      expect(blockedUnique.player.ownedItemIds).toEqual(['celestial_script_casket']);
      expect(blockedUnique.state.slots[4]!.sold).toBe(false);
      expect(blockedUnique.state.slots[4]!.locked).toBe(true);
    }

    // 跨夜开店时，若已持有达到 maxOwned 的锁定道具必须自动剔除重抽，不残留死槽
    const carriedShop = openNightShop(16, ownerPlayer, [lockedSlots[4]!], rng);
    const carriedSlot4 = carriedShop.slots[4]!;
    expect(carriedSlot4.category).toBe('item');
    if (carriedSlot4.category === 'item') {
      expect(carriedSlot4.itemId).not.toBe('celestial_script_casket');
    }

    // maxOwned: 2 道具（玄龟墨甲）：允许买满 2 件，第 3 件被拦截并提示（2/2）
    const armorDef = SHOP_ITEMS_BY_ID['tortoise_ink_armor']!;
    expect(armorDef.maxOwned).toBe(2);
    const makeArmorSlot = (slotIndex: number): StatItemShelfItem => ({
      slotIndex,
      category: 'item',
      id: armorDef.id,
      itemId: armorDef.id,
      rarity: armorDef.rarity,
      synergyTag: armorDef.synergyTag,
      maxOwned: armorDef.maxOwned,
      name: armorDef.name,
      basePrice: armorDef.price,
      price: armorDef.price,
      locked: false,
      sold: false,
      shortEffect: armorDef.shortEffect,
    });
    const freshPlayer = createInitialShopPlayer('lantern_bearer', 300);
    const sMultiBase = openNightShop(6, freshPlayer, [], rng);
    const sMulti1: ShopState = {
      ...sMultiBase,
      slots: sMultiBase.slots.map((s, idx) => (idx === 4 || idx === 5 ? makeArmorSlot(idx) : s)),
    };
    const b1 = buyShelfItem(sMulti1, freshPlayer, 4, rng);
    expect(b1.ok).toBe(true);
    if (!b1.ok) return;
    expect(countOwnedItem(b1.player, armorDef.id)).toBe(1);

    const b2 = buyShelfItem(b1.state, b1.player, 5, rng);
    expect(b2.ok).toBe(true);
    if (!b2.ok) return;
    expect(countOwnedItem(b2.player, armorDef.id)).toBe(2);

    const sMulti3: ShopState = {
      ...b2.state,
      slots: b2.state.slots.map((s, idx) => (idx === 4 ? makeArmorSlot(4) : s)),
    };
    const b3 = buyShelfItem(sMulti3, b2.player, 4, rng);
    expect(b3.ok).toBe(false);
    if (!b3.ok) {
      expect(b3.error).toBe('ALREADY_SOLD');
      expect(b3.reason).toContain('（2/2）');
      expect(b3.player.inkDrops).toBe(b2.player.inkDrops);
      expect(b3.player.stats).toEqual(b2.player.stats);
    }

    // 小目录仅含 1 件第 1 夜凡品 + 1 件第 9 夜绝品：第 1 夜两个道具槽均严守 minNight，绝不越界偷跑绝品
    const mixedTinyCatalog = [
      SHOP_ITEMS_BY_ID['xuan_paper_vest']!,
      SHOP_ITEMS_BY_ID['celestial_script_casket']!,
    ];
    const mixedShop = openNightShop(1, freshPlayer, [], rng, { itemCatalog: mixedTinyCatalog });
    for (const slot of mixedShop.slots) {
      if (slot.category === 'item') {
        expect(slot.itemId).toBe('xuan_paper_vest');
      }
    }

    // 零权重自定义小目录（仅 2 件绝品在第 1 夜）：均匀随机回退，绝不恒定卡死在索引 0
    const tinyCatalog = [
      SHOP_ITEMS_BY_ID['celestial_script_casket']!,
      SHOP_ITEMS_BY_ID['crimson_alchemy_furnace']!,
    ];
    const seenFirstSlot = new Set<string>();
    const tinyRng = new SeededRng('zero-weight-uniform-fallback');
    for (let i = 0; i < 30; i++) {
      const tinyShop = openNightShop(1, freshPlayer, [], tinyRng, { itemCatalog: tinyCatalog });
      const slot4 = tinyShop.slots[4]!;
      expect(slot4.category).toBe('item');
      if (slot4.category === 'item') {
        seenFirstSlot.add(slot4.itemId);
      }
    }
    expect(seenFirstSlot.size).toBe(2);
  });

  it('门派构筑亲和：装备 3 枚霜门灯芯较 3 枚烬门灯芯显著提高霜亲和道具刷新频次', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };
    const emberPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ],
    };

    const isPureFrostAffinity = (itemId: string): boolean => {
      const sects = SHOP_ITEMS_BY_ID[itemId]?.affinitySects ?? [];
      return sects.includes('frost') && !sects.includes('ember');
    };
    const isPureEmberAffinity = (itemId: string): boolean => {
      const sects = SHOP_ITEMS_BY_ID[itemId]?.affinitySects ?? [];
      return sects.includes('ember') && !sects.includes('frost');
    };

    const rngFrost = new SeededRng('item-affinity-frost');
    const rngEmber = new SeededRng('item-affinity-ember');
    let frostItemsForFrostBuild = 0;
    let frostItemsForEmberBuild = 0;
    let emberItemsForEmberBuild = 0;
    let emberItemsForFrostBuild = 0;

    for (let i = 0; i < 400; i++) {
      const sFrost = openNightShop(10, frostPlayer, [], rngFrost);
      for (const slot of sFrost.slots) {
        if (slot.category !== 'item') continue;
        if (isPureFrostAffinity(slot.itemId)) frostItemsForFrostBuild += 1;
        if (isPureEmberAffinity(slot.itemId)) emberItemsForFrostBuild += 1;
      }

      const sEmber = openNightShop(10, emberPlayer, [], rngEmber);
      for (const slot of sEmber.slots) {
        if (slot.category !== 'item') continue;
        if (isPureFrostAffinity(slot.itemId)) frostItemsForEmberBuild += 1;
        if (isPureEmberAffinity(slot.itemId)) emberItemsForEmberBuild += 1;
      }
    }

    expect(frostItemsForFrostBuild).toBeGreaterThan(frostItemsForEmberBuild + 30);
    expect(emberItemsForEmberBuild).toBeGreaterThan(emberItemsForFrostBuild + 30);
  });

  it('确定性开店：相同种子与玩家快照产出完全一致的 8 槽货架，且道具槽透传 synergyTag 与 maxOwned', () => {
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 300),
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };

    const s1 = openNightShop(12, player, [], new SeededRng('item-determinism-n12'));
    const s2 = openNightShop(12, player, [], new SeededRng('item-determinism-n12'));
    expect(s1).toEqual(s2);
    expect(s1.slots).toHaveLength(8);

    // 验证透传字段与目录严格对齐，并确认能观测到带 maxOwned 的槽位
    const probeRng = new SeededRng('item-metadata-passthrough');
    let sawMaxOwned = false;
    for (let i = 0; i < 40; i++) {
      const s = openNightShop(14, player, [], probeRng);
      const itemSlots = s.slots.filter((slot): slot is StatItemShelfItem => slot.category === 'item');
      expect(itemSlots).toHaveLength(2);
      for (const slot of itemSlots) {
        const def = SHOP_ITEMS_BY_ID[slot.itemId]!;
        expect(slot.synergyTag).toBe(def.synergyTag);
        expect(slot.maxOwned).toBe(def.maxOwned);
        if (slot.maxOwned !== undefined) {
          sawMaxOwned = true;
        }
      }
    }
    expect(sawMaxOwned).toBe(true);
  });
});

describe('shop — 夜市第 2 类：6 种符牌包池（阶段解锁 / 流派定向生牌 / 必带蜡封 / 4 选 2 绝品与满牌保护）', () => {
  const makePackSlot = (packId: keyof typeof CARD_PACKS_BY_ID, slotIndex = 6): CardPackShelfItem => {
    const def = CARD_PACKS_BY_ID[packId]!;
    return {
      slotIndex,
      category: 'card_pack',
      id: def.id === 'pack_standard' ? 'shop_card_pack' : def.id,
      packId: def.id,
      packKind: def.kind,
      rarity: def.rarity,
      synergyTag: def.synergyTag,
      guaranteedSeal: def.guaranteedSeal,
      name: def.name,
      basePrice: def.price,
      price: def.price,
      locked: false,
      sold: false,
      offerCount: def.offerCount,
      pickCount: def.pickCount,
      shortEffect: def.shortEffect,
    };
  };

  it('阶段解锁 (minNight)：第 1 夜必刷常规夜市符牌包，第 5 夜解锁御赐蜡封匣，第 9+ 夜解锁绝品 4 选 2 墨阁珍藏匣', () => {
    const luckyPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        luck: 40,
      },
    };

    // 第 1 夜：即便携带 +40 幸运，仅 pack_standard (minNight=1) 解锁，且兼容旧 id 'shop_card_pack'
    const rngN1 = new SeededRng('card-pack-gating-n1');
    for (let i = 0; i < 40; i++) {
      const shop = openNightShop(1, luckyPlayer, [], rngN1);
      const packSlot = shop.slots[6] as CardPackShelfItem;
      expect(packSlot.category).toBe('card_pack');
      expect(packSlot.id).toBe('shop_card_pack');
      expect(packSlot.packId).toBe('pack_standard');
      expect(packSlot.packKind).toBe('standard');
      expect(packSlot.rarity).toBe('common');
      expect(packSlot.offerCount).toBe(3);
      expect(packSlot.pickCount).toBe(1);
    }

    // 第 4 夜：严禁刷出 minNight >= 5 的御赐蜡封匣或绝品墨阁珍藏匣
    const rngN4 = new SeededRng('card-pack-gating-n4');
    const seenN4 = new Set<string>();
    for (let i = 0; i < 120; i++) {
      const shop = openNightShop(4, luckyPlayer, [], rngN4);
      const packSlot = shop.slots[6] as CardPackShelfItem;
      const def = CARD_PACKS_BY_ID[packSlot.packId!]!;
      expect(def.minNight).toBeLessThanOrEqual(4);
      expect(packSlot.packId).not.toBe('pack_wax_sealed');
      expect(packSlot.packId).not.toBe('pack_imperial_treasury');
      seenN4.add(packSlot.packId!);
    }
    expect(seenN4.has('pack_element_focused')).toBe(true);
    expect(seenN4.has('pack_straight_scroll')).toBe(true);
    expect(seenN4.has('pack_heavy_rank')).toBe(true);

    // 第 5 夜：解锁御赐蜡封匣 (rare, 4选1)，仍封锁绝品墨阁珍藏匣 (minNight=9, early legendary=0)
    const rngN5 = new SeededRng('card-pack-gating-n5');
    let sawWaxSealedN5 = false;
    for (let i = 0; i < 200; i++) {
      const shop = openNightShop(5, luckyPlayer, [], rngN5);
      const packSlot = shop.slots[6] as CardPackShelfItem;
      expect(packSlot.packId).not.toBe('pack_imperial_treasury');
      if (packSlot.packId === 'pack_wax_sealed') {
        sawWaxSealedN5 = true;
        expect(packSlot.offerCount).toBe(4);
        expect(packSlot.pickCount).toBe(1);
        expect(packSlot.guaranteedSeal).toBe(true);
      }
    }
    expect(sawWaxSealedN5).toBe(true);

    // 第 9+ 夜：解锁绝品墨阁珍藏匣 (legendary, 4选2)
    const rngN9 = new SeededRng('card-pack-gating-n9');
    let sawImperialN9 = false;
    for (let i = 0; i < 200; i++) {
      const shop = openNightShop(9, luckyPlayer, [], rngN9);
      const packSlot = shop.slots[6] as CardPackShelfItem;
      if (packSlot.packId === 'pack_imperial_treasury') {
        sawImperialN9 = true;
        expect(packSlot.rarity).toBe('legendary');
        expect(packSlot.offerCount).toBe(4);
        expect(packSlot.pickCount).toBe(2);
        expect(packSlot.guaranteedSeal).toBe(true);
      }
    }
    expect(sawImperialN9).toBe(true);
  });

  it('单色灵墨包 (element_focused)：3 张全部统一为已装备霜门灯芯主元素，且 3 张点数互异', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const rng = new SeededRng('pack-element-focused-frost');

    for (let trial = 0; trial < 30; trial++) {
      const baseShop = openNightShop(4, frostPlayer, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 6 ? makePackSlot('pack_element_focused') : s)),
      };
      const opened = buyShelfItem(shop, frostPlayer, 6, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingCardPack!;
      expect(pending.packId).toBe('pack_element_focused');
      expect(pending.packName).toBe('单色灵墨包');
      expect(pending.packTag).toBe('同素纯色');
      expect(pending.remainingPicks).toBe(1);
      expect(pending.choices).toHaveLength(3);

      const elements = new Set(pending.choices.map((c) => c.element));
      const ranks = new Set(pending.choices.map((c) => c.rank));
      const ids = new Set(pending.choices.map((c) => c.id));
      expect(elements.size).toBe(1);
      expect(elements.has('frost')).toBe(true);
      expect(ranks.size).toBe(3);
      expect(ids.size).toBe(3);
    }
  });

  it('连号行云包 (straight_scroll)：生成 3 张连续点数 (r, r+1, r+2)，偏向补齐牌组缺口且首张契合主元素', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    // 移除牌组里全部 4/5/6 点牌制造明显顺子缺口，装备雷门灯芯检验首张元素亲和
    const gapDeck = base.deck.filter((c) => c.rank !== 4 && c.rank !== 5 && c.rank !== 6);
    const thunderPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: gapDeck,
      wicks: [{ id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 }],
    };

    const rng = new SeededRng('pack-straight-scroll');
    let hitGapWindow = 0;
    const trials = 60;
    for (let trial = 0; trial < trials; trial++) {
      const baseShop = openNightShop(4, thunderPlayer, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 6 ? makePackSlot('pack_straight_scroll') : s)),
      };
      const opened = buyShelfItem(shop, thunderPlayer, 6, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingCardPack!;
      expect(pending.packId).toBe('pack_straight_scroll');
      expect(pending.choices).toHaveLength(3);

      const ranks = pending.choices.map((c) => c.rank);
      expect(ranks[0]).toBeGreaterThanOrEqual(1);
      expect(ranks[0]).toBeLessThanOrEqual(8);
      expect(ranks[1]).toBe(ranks[0]! + 1);
      expect(ranks[2]).toBe(ranks[0]! + 2);
      expect(pending.choices[0]!.element).toBe('thunder');

      if (ranks[0] === 4) {
        hitGapWindow += 1;
      }
    }
    // 缺口窗口 [4,5,6] 权重显著高于其余窗口（均匀仅约 60/8 = 7.5 次）
    expect(hitGapWindow).toBeGreaterThanOrEqual(15);
  });

  it('重影叠点包 (heavy_rank)：锁定牌组高频点数生成 3 张异元素同点牌，且严守同色同点 6 张上限', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    // 构造高频点数 7：影 7 已满 6 张上限 + 烬 7 2 张（总计 8 张为全场最高），其余点数各仅 2 张
    const heavyDeck: Card[] = [
      ...Array.from({ length: MAX_SAME_ELEMENT_RANK_COPIES }, (_, i) => ({
        id: `heavy_s7_${i}`,
        element: 'shadow' as const,
        rank: 7,
        seal: 'none' as const,
      })),
      { id: 'heavy_e7_0', element: 'ember', rank: 7, seal: 'none' },
      { id: 'heavy_e7_1', element: 'ember', rank: 7, seal: 'none' },
      ...base.deck.filter((c) => c.rank !== 7).slice(0, 18),
    ];
    const shadowPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: heavyDeck,
      wicks: [{ id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 }],
    };

    const rng = new SeededRng('pack-heavy-rank-cap');
    for (let trial = 0; trial < 25; trial++) {
      const baseShop = openNightShop(5, shadowPlayer, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 6 ? makePackSlot('pack_heavy_rank') : s)),
      };
      const opened = buyShelfItem(shop, shadowPlayer, 6, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingCardPack!;
      expect(pending.packId).toBe('pack_heavy_rank');
      expect(pending.choices).toHaveLength(3);

      // 3 张均为高频点数 7、元素互不相同，且绝不生成已满 6 张上限的 shadow 7
      for (const card of pending.choices) {
        expect(card.rank).toBe(7);
        expect(card.element).not.toBe('shadow');
      }
      expect(new Set(pending.choices.map((c) => c.element)).size).toBe(3);
    }
  });

  it('御赐蜡封匣 (wax_sealed)：生成 4 张全部必带有效蜡封的符牌，且首张契合主元素', () => {
    const emberPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    };
    const rng = new SeededRng('pack-wax-sealed');

    for (let trial = 0; trial < 25; trial++) {
      const baseShop = openNightShop(6, emberPlayer, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 6 ? makePackSlot('pack_wax_sealed') : s)),
      };
      const opened = buyShelfItem(shop, emberPlayer, 6, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingCardPack!;
      expect(pending.packId).toBe('pack_wax_sealed');
      expect(pending.packName).toBe('御赐蜡封匣');
      expect(pending.packTag).toBe('必带蜡封');
      expect(pending.remainingPicks).toBe(1);
      expect(pending.choices).toHaveLength(4);
      expect(pending.choices[0]!.element).toBe('ember');
      for (const card of pending.choices) {
        expect(card.seal).not.toBe('none');
      }
    }
  });

  it('墨阁珍藏匣 (imperial_treasury)：4 选 2 全带蜡封（前 2 张契合主元素），连选 2 张后收口，且 51/52 牌组选完第 1 张自动收口防死锁', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };
    const rng = new SeededRng('pack-imperial-treasury');

    const baseShop = openNightShop(12, frostPlayer, [], rng);
    const shop: ShopState = {
      ...baseShop,
      slots: baseShop.slots.map((s, idx) => (idx === 6 ? makePackSlot('pack_imperial_treasury') : s)),
    };

    const opened = buyShelfItem(shop, frostPlayer, 6, rng);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const pending0 = opened.state.pendingCardPack!;
    expect(pending0.packId).toBe('pack_imperial_treasury');
    expect(pending0.packName).toBe('墨阁珍藏匣');
    expect(pending0.packTag).toBe('绝品双选封蜡');
    expect(pending0.choices).toHaveLength(4);
    expect(pending0.remainingPicks).toBe(2);
    expect(pending0.choices[0]!.element).toBe('frost');
    expect(pending0.choices[1]!.element).toBe('frost');
    expect(pending0.choices[0]!.rank).not.toBe(pending0.choices[1]!.rank);
    for (const card of pending0.choices) {
      expect(card.seal).not.toBe('none');
    }
    expect(canLeaveShop(opened.state)).toBe(false);

    // 选第 1 张：remainingPicks 2 → 1，剩余 3 张候选，仍禁止离开商店
    const pick1 = pickCardFromPack(opened.state, opened.player, 0);
    expect(pick1.ok).toBe(true);
    if (!pick1.ok) return;
    expect(pick1.player.deck).toHaveLength(41);
    expect(pick1.state.pendingCardPack).not.toBeNull();
    expect(pick1.state.pendingCardPack!.remainingPicks).toBe(1);
    expect(pick1.state.pendingCardPack!.choices).toHaveLength(3);
    expect(pick1.state.pendingCardPack!.choices.some((c) => c.id === pick1.pickedCard.id)).toBe(false);
    expect(canLeaveShop(pick1.state)).toBe(false);

    // 选第 2 张：remainingPicks 1 → null，两张互异入库，允许离开商店
    const pick2 = pickCardFromPack(pick1.state, pick1.player, 0);
    expect(pick2.ok).toBe(true);
    if (!pick2.ok) return;
    expect(pick2.player.deck).toHaveLength(42);
    expect(pick2.pickedCard.id).not.toBe(pick1.pickedCard.id);
    expect(pick2.state.pendingCardPack).toBeNull();
    expect(canLeaveShop(pick2.state)).toBe(true);

    // 51/52 牌组购买 4 选 2 墨阁珍藏匣：remainingPicks 自动钳位为 1，选第 1 张后牌组达 52/52 并干净收口
    const deck51: Card[] = Array.from({ length: MAX_DECK_SIZE - 1 }, (_, idx) => ({
      id: `deck51_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: (idx % 10) + 1,
      seal: 'none' as const,
    }));
    const player51: ShopPlayerSnapshot = {
      ...frostPlayer,
      deck: deck51,
    };
    const opened51 = buyShelfItem(shop, player51, 6, rng);
    expect(opened51.ok).toBe(true);
    if (!opened51.ok) return;
    expect(opened51.state.pendingCardPack!.choices).toHaveLength(4);
    expect(opened51.state.pendingCardPack!.remainingPicks).toBe(1);

    const picked51 = pickCardFromPack(opened51.state, opened51.player, 0);
    expect(picked51.ok).toBe(true);
    if (!picked51.ok) return;
    expect(picked51.player.deck).toHaveLength(MAX_DECK_SIZE);
    expect(picked51.state.pendingCardPack).toBeNull();
    expect(canLeaveShop(picked51.state)).toBe(true);

    // 防御兜底：即便外部传入 remainingPicks=2 的待选包且当前 51/52，选完第 1 张满 52 时 pickCardFromPack 也自动收口为 null
    const syntheticPendingState: ShopState = {
      ...shop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        choices: [
          { id: 'syn_1', element: 'frost', rank: 9, seal: 'gold_wax' },
          { id: 'syn_2', element: 'ember', rank: 9, seal: 'cinnabar' },
        ],
        remainingPicks: 2,
        packId: 'pack_imperial_treasury',
        packName: '墨阁珍藏匣',
        packTag: '绝品双选封蜡',
      },
    };
    const pickedSynthetic = pickCardFromPack(syntheticPendingState, player51, 0);
    expect(pickedSynthetic.ok).toBe(true);
    if (!pickedSynthetic.ok) return;
    expect(pickedSynthetic.player.deck).toHaveLength(MAX_DECK_SIZE);
    expect(pickedSynthetic.state.pendingCardPack).toBeNull();
    expect(canLeaveShop(pickedSynthetic.state)).toBe(true);
  });

  it('流派符牌包门派亲和：装备霜门灯芯较影门灯芯更常刷出单色灵墨包，影门灯芯更常刷出重影叠点包', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const shadowPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ],
    };

    const rngFrost = new SeededRng('card-pack-affinity-frost');
    const rngShadow = new SeededRng('card-pack-affinity-shadow');
    let frostElemPack = 0;
    let shadowElemPack = 0;
    let shadowHeavyPack = 0;
    let frostHeavyPack = 0;
    const trials = 800;

    for (let i = 0; i < trials; i++) {
      const sFrost = openNightShop(4, frostPlayer, [], rngFrost);
      const pFrost = sFrost.slots[6] as CardPackShelfItem;
      if (pFrost.packId === 'pack_element_focused') frostElemPack += 1;
      if (pFrost.packId === 'pack_heavy_rank') frostHeavyPack += 1;

      const sShadow = openNightShop(4, shadowPlayer, [], rngShadow);
      const pShadow = sShadow.slots[6] as CardPackShelfItem;
      if (pShadow.packId === 'pack_element_focused') shadowElemPack += 1;
      if (pShadow.packId === 'pack_heavy_rank') shadowHeavyPack += 1;
    }

    expect(frostElemPack).toBeGreaterThan(shadowElemPack + 30);
    expect(shadowHeavyPack).toBeGreaterThan(frostHeavyPack + 30);

    // 跨夜锁定珍品/绝品符牌包完整保留元数据，且自定义零权目录均匀回退
    const lockedTreasury = { ...makePackSlot('pack_imperial_treasury'), locked: true };
    const carried = openNightShop(10, frostPlayer, [lockedTreasury], new SeededRng('pack-lock-carry'));
    const carriedSlot6 = carried.slots[6] as CardPackShelfItem;
    expect(carriedSlot6.packId).toBe('pack_imperial_treasury');
    expect(carriedSlot6.packKind).toBe('imperial_treasury');
    expect(carriedSlot6.offerCount).toBe(4);
    expect(carriedSlot6.pickCount).toBe(2);
    expect(carriedSlot6.locked).toBe(false);

    const zeroWeightPacks = [
      { ...CARD_PACKS_BY_ID.pack_imperial_treasury!, id: 'pack_leg_a', minNight: 1 },
      { ...CARD_PACKS_BY_ID.pack_imperial_treasury!, id: 'pack_leg_b', minNight: 1 },
    ];
    const seenFallback = new Set<string>();
    const fallbackRng = new SeededRng('pack-zero-weight-fallback');
    for (let i = 0; i < 30; i++) {
      const sFallback = openNightShop(1, frostPlayer, [], fallbackRng, {
        cardPackCatalog: zeroWeightPacks,
      });
      seenFallback.add((sFallback.slots[6] as CardPackShelfItem).packId!);
    }
    expect(seenFallback.size).toBe(2);
  });
});

describe('shop — 夜市第 3 类：5 种秘籍卷轴池（第 1 夜快路径 / 阶段解锁 / 大牌 +2 级 / 门派双亲和 / 4 选 2 双卷与宗师孤本）', () => {
  const makeManualSlot = (
    packId: keyof typeof MANUAL_PACKS_BY_ID,
    slotIndex = 7,
  ): ManualShelfItem => {
    const def = MANUAL_PACKS_BY_ID[packId]!;
    return {
      slotIndex,
      category: 'manual',
      id: def.id === 'manual_standard' ? 'shop_manual_pack' : def.id,
      packId: def.id,
      packKind: def.kind,
      rarity: def.rarity,
      levelsPerPick: def.levelsPerPick,
      synergyTag: def.synergyTag,
      handType: 'flush',
      manualName: def.name,
      name: def.name,
      basePrice: def.price,
      price: def.price,
      locked: false,
      sold: false,
      offerCount: def.offerCount,
      pickCount: def.pickCount,
      shortEffect: def.shortEffect,
    };
  };

  it('第 1 夜快路径：严格仅刷常规秘籍卷轴（16 墨 / 3 选 1 / +1 级 / 旧 id 兼容），且零额外 RNG 消耗', () => {
    const luckyPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        luck: 50,
      },
    };

    const rngFresh = new SeededRng('manual-n1-fast-path');
    const sFresh = openNightShop(1, luckyPlayer, [], rngFresh);
    expect((sFresh.slots[7] as ManualShelfItem).packId).toBe('manual_standard');
    const rngAfterFresh = rngFresh.next();

    // 预锁第 7 槽跳过 generateManualSlot，对比剩余 RNG 流完全一致，证明第 1 夜 1 候选快路径消耗 0 次 RNG
    const rngPreserved = new SeededRng('manual-n1-fast-path');
    const lockedManual = { ...makeManualSlot('manual_standard'), locked: true };
    openNightShop(1, luckyPlayer, [lockedManual], rngPreserved);
    const rngAfterPreserved = rngPreserved.next();
    expect(rngAfterFresh).toBe(rngAfterPreserved);

    const rngProbe = new SeededRng('manual-n1-repeat');
    for (let i = 0; i < 40; i++) {
      const shop = openNightShop(1, luckyPlayer, [], rngProbe);
      const manualSlot = shop.slots[7] as ManualShelfItem;
      expect(manualSlot.category).toBe('manual');
      expect(manualSlot.id).toBe('shop_manual_pack');
      expect(manualSlot.packId).toBe('manual_standard');
      expect(manualSlot.packKind).toBe('standard');
      expect(manualSlot.rarity).toBe('common');
      expect(manualSlot.basePrice).toBe(MANUAL_PACK_BASE_PRICE);
      expect(manualSlot.offerCount).toBe(3);
      expect(manualSlot.pickCount).toBe(1);
      expect(manualSlot.levelsPerPick).toBe(1);
      expect(manualSlot.synergyTag).toBe('均衡研习');
    }
  });

  it('阶段解锁 (minNight)：第 1–4 夜禁珍/绝品，第 5–8 夜解锁大牌秘典与双卷并修册（禁宗师孤本），第 9+ 夜解锁宗师孤本', () => {
    const luckyPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        luck: 50,
      },
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };

    // 第 1–4 夜：严禁 rare / legendary
    const rngEarly = new SeededRng('manual-gating-n1-4');
    const seenN2To4 = new Set<string>();
    for (let night = 1; night <= 4; night++) {
      for (let i = 0; i < 40; i++) {
        const shop = openNightShop(night, luckyPlayer, [], rngEarly);
        const slot = shop.slots[7] as ManualShelfItem;
        const def = MANUAL_PACKS_BY_ID[slot.packId!]!;
        expect(def.minNight).toBeLessThanOrEqual(night);
        expect(slot.rarity).not.toBe('rare');
        expect(slot.rarity).not.toBe('legendary');
        if (night >= 2) {
          seenN2To4.add(slot.packId!);
        }
      }
    }
    expect(seenN2To4.has('manual_standard')).toBe(true);
    expect(seenN2To4.has('manual_sect_codex')).toBe(true);

    // 第 5–8 夜：解锁大牌秘典 (minNight=5) 与双卷并修册 (minNight=6)，绝不出现宗师孤本 (minNight=9)
    const rngMid = new SeededRng('manual-gating-n5-8');
    let sawHighHand = false;
    let sawDoubleScroll = false;
    for (let night = 5; night <= 8; night++) {
      for (let i = 0; i < 80; i++) {
        const shop = openNightShop(night, luckyPlayer, [], rngMid);
        const slot = shop.slots[7] as ManualShelfItem;
        const def = MANUAL_PACKS_BY_ID[slot.packId!]!;
        expect(def.minNight).toBeLessThanOrEqual(night);
        expect(slot.packId).not.toBe('manual_grandmaster_tome');
        if (night === 5) {
          expect(slot.packId).not.toBe('manual_double_scroll');
        }
        if (slot.packId === 'manual_high_hand') {
          sawHighHand = true;
          expect(slot.levelsPerPick).toBe(2);
          expect(slot.offerCount).toBe(3);
          expect(slot.pickCount).toBe(1);
        }
        if (slot.packId === 'manual_double_scroll') {
          sawDoubleScroll = true;
          expect(slot.levelsPerPick).toBe(1);
          expect(slot.offerCount).toBe(4);
          expect(slot.pickCount).toBe(2);
        }
      }
    }
    expect(sawHighHand).toBe(true);
    expect(sawDoubleScroll).toBe(true);

    // 第 9+ 夜：解锁绝品宗师孤本 (4 选 2, +2 级)
    const rngLate = new SeededRng('manual-gating-n9-plus');
    let sawGrandmaster = false;
    for (let i = 0; i < 200; i++) {
      const shop = openNightShop(9, luckyPlayer, [], rngLate);
      const slot = shop.slots[7] as ManualShelfItem;
      if (slot.packId === 'manual_grandmaster_tome') {
        sawGrandmaster = true;
        expect(slot.rarity).toBe('legendary');
        expect(slot.offerCount).toBe(4);
        expect(slot.pickCount).toBe(2);
        expect(slot.levelsPerPick).toBe(2);
      }
    }
    expect(sawGrandmaster).toBe(true);
  });

  it('大牌秘典 (manual_high_hand)：60 种子绝不出现单牌/对子/两对，选定后直升 +2 级并收口', () => {
    const lowHands = new Set(['high_card', 'pair', 'two_pair']);
    // 故意装备会推高 high_card/two_pair 亲和的烬门灯芯，验证大牌秘典依然严格滤除低牌型
    const emberPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ],
      manualLevels: {
        ...createInitialShopPlayer('lantern_bearer', 500).manualLevels,
        high_card: 4,
        pair: 3,
      },
    };

    for (let seedIdx = 0; seedIdx < 60; seedIdx++) {
      const rng = new SeededRng(`manual-high-hand-${seedIdx}`);
      const baseShop = openNightShop(7, emberPlayer, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 7 ? makeManualSlot('manual_high_hand') : s)),
      };
      const opened = buyShelfItem(shop, emberPlayer, 7, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingManualPack!;
      expect(pending.packId).toBe('manual_high_hand');
      expect(pending.packName).toBe('大牌秘典');
      expect(pending.packTag).toBe('大牌直冲 +2级');
      expect(pending.remainingPicks).toBe(1);
      expect(pending.levelsPerPick).toBe(2);
      expect(pending.choices).toHaveLength(3);
      expect(new Set(pending.choices).size).toBe(3);
      for (const ht of pending.choices) {
        expect(lowHands.has(ht)).toBe(false);
      }

      const targetHand = pending.choices[0]!;
      const prevLevel = opened.player.manualLevels[targetHand] ?? 1;
      const picked = pickManualFromPack(opened.state, opened.player, 0);
      expect(picked.ok).toBe(true);
      if (!picked.ok) return;
      expect(picked.handType).toBe(targetHand);
      expect(picked.newLevel).toBe(prevLevel + 2);
      expect(picked.player.manualLevels[targetHand]).toBe(prevLevel + 2);
      expect(picked.state.pendingManualPack).toBeNull();
      expect(canLeaveShop(picked.state)).toBe(true);
    }
  });

  it('本门秘传卷 (manual_sect_codex)：提供 2 本不重复构筑亲和诀谱，非散牌构筑排除单牌，散牌构筑放行单牌', () => {
    // 霜门双芯：构筑亲和池为 ['flush', 'straight_flush']，共 2 个亲和牌型 -> 前 2 项必全部命中且互不重复，且 60 次绝不出现 high_card
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const rngFrost = new SeededRng('manual-sect-codex-frost');
    for (let i = 0; i < 60; i++) {
      const baseShop = openNightShop(4, frostPlayer, [], rngFrost);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 7 ? makeManualSlot('manual_sect_codex') : s)),
      };
      const opened = buyShelfItem(shop, frostPlayer, 7, rngFrost);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending = opened.state.pendingManualPack!;
      expect(pending.packId).toBe('manual_sect_codex');
      expect(pending.packName).toBe('本门秘传卷');
      expect(pending.packTag).toBe('门派专精');
      expect(pending.choices).toHaveLength(3);
      expect(new Set(pending.choices).size).toBe(3);
      // 2 本保底亲和：前两项必须分别是 flush 与 straight_flush
      expect(new Set([pending.choices[0], pending.choices[1]])).toEqual(
        new Set(['flush', 'straight_flush']),
      );
      expect(pending.choices).not.toContain('high_card');
    }

    // 散牌构筑路径 A：high_card 诀谱等级 >= 2 -> 允许刷出 high_card
    const highCardLvPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      manualLevels: {
        ...createInitialShopPlayer('lantern_bearer', 500).manualLevels,
        high_card: 2,
      },
    };
    let sawHighCardByLevel = false;
    const rngLv = new SeededRng('manual-sect-codex-hc-level');
    for (let i = 0; i < 30; i++) {
      const baseShop = openNightShop(4, highCardLvPlayer, [], rngLv);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 7 ? makeManualSlot('manual_sect_codex') : s)),
      };
      const opened = buyShelfItem(shop, highCardLvPlayer, 7, rngLv);
      expect(opened.ok).toBe(true);
      if (opened.ok && opened.state.pendingManualPack!.choices.includes('high_card')) {
        sawHighCardByLevel = true;
      }
    }
    expect(sawHighCardByLevel).toBe(true);

    // 散牌构筑路径 B：装备泼墨全收 (allCardsScore) 或燃灰窑 (per_non_scoring_card / high_card) -> 允许刷出 high_card
    for (const wickId of ['wick_all_in_ink', 'wick_ash_kiln'] as const) {
      const hcWickPlayer: ShopPlayerSnapshot = {
        ...createInitialShopPlayer('lantern_bearer', 500),
        wicks: [{ id: wickId, sect: wickId === 'wick_ash_kiln' ? 'ember' : 'misc', stacks: 0 }],
      };
      let sawHighCardByWick = false;
      const rngWick = new SeededRng(`manual-sect-codex-${wickId}`);
      for (let i = 0; i < 30; i++) {
        const baseShop = openNightShop(4, hcWickPlayer, [], rngWick);
        const shop: ShopState = {
          ...baseShop,
          slots: baseShop.slots.map((s, idx) => (idx === 7 ? makeManualSlot('manual_sect_codex') : s)),
        };
        const opened = buyShelfItem(shop, hcWickPlayer, 7, rngWick);
        expect(opened.ok).toBe(true);
        if (opened.ok && opened.state.pendingManualPack!.choices.includes('high_card')) {
          sawHighCardByWick = true;
        }
      }
      expect(sawHighCardByWick).toBe(true);
    }
  });

  it('双卷并修册 (4选2 +1级) 与宗师孤本 (4选2 +2级)：二连选流程、canLeaveShop 锁定、选 1 本后跳过保留第 1 次升级', () => {
    const cases: readonly {
      readonly packId: 'manual_double_scroll' | 'manual_grandmaster_tome';
      readonly expectedLevelsPerPick: number;
      readonly expectedName: string;
      readonly expectedTag: string;
    }[] = [
      {
        packId: 'manual_double_scroll',
        expectedLevelsPerPick: 1,
        expectedName: '双卷并修册',
        expectedTag: '双诀并进',
      },
      {
        packId: 'manual_grandmaster_tome',
        expectedLevelsPerPick: 2,
        expectedName: '宗师孤本',
        expectedTag: '绝品宗师 +2级',
      },
    ];

    for (const tc of cases) {
      const player: ShopPlayerSnapshot = {
        ...createInitialShopPlayer('lantern_bearer', 500),
        wicks: [
          { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
        ],
      };
      const rng = new SeededRng(`manual-multi-pick-${tc.packId}`);
      const baseShop = openNightShop(10, player, [], rng);
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 7 ? makeManualSlot(tc.packId) : s)),
      };

      // 购买开启：remainingPicks=2, 4 本不重复诀谱，禁止离开商店
      const opened = buyShelfItem(shop, player, 7, rng);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const pending0 = opened.state.pendingManualPack!;
      expect(pending0.packId).toBe(tc.packId);
      expect(pending0.packName).toBe(tc.expectedName);
      expect(pending0.packTag).toBe(tc.expectedTag);
      expect(pending0.remainingPicks).toBe(2);
      expect(pending0.levelsPerPick).toBe(tc.expectedLevelsPerPick);
      expect(pending0.choices).toHaveLength(4);
      expect(new Set(pending0.choices).size).toBe(4);
      expect(canLeaveShop(opened.state)).toBe(false);

      // 第 1 次选择：从候选移除已选牌型，remainingPicks 2 -> 1，升级 +1/+2，仍锁定离开与刷新
      const firstHand = pending0.choices[1]!;
      const pick1 = pickManualFromPack(opened.state, opened.player, 1);
      expect(pick1.ok).toBe(true);
      if (!pick1.ok) return;
      expect(pick1.handType).toBe(firstHand);
      expect(pick1.newLevel).toBe(1 + tc.expectedLevelsPerPick);
      expect(pick1.player.manualLevels[firstHand]).toBe(1 + tc.expectedLevelsPerPick);
      expect(pick1.state.pendingManualPack).not.toBeNull();
      expect(pick1.state.pendingManualPack!.remainingPicks).toBe(1);
      expect(pick1.state.pendingManualPack!.choices).toHaveLength(3);
      expect(pick1.state.pendingManualPack!.choices).not.toContain(firstHand);
      expect(canLeaveShop(pick1.state)).toBe(false);

      const blockedReroll = rerollShop(pick1.state, pick1.player, rng);
      expect(blockedReroll.ok).toBe(false);
      if (!blockedReroll.ok) expect(blockedReroll.error).toBe('PENDING_MANUAL_PACK');

      // 分支 A：第 1 次选择后跳过 -> 干净退出且保留第 1 本升级，不修改其余牌型
      const skippedAfterFirst = skipManualPack(pick1.state, pick1.player);
      expect(skippedAfterFirst.ok).toBe(true);
      if (!skippedAfterFirst.ok) return;
      expect(skippedAfterFirst.state.pendingManualPack).toBeNull();
      expect(canLeaveShop(skippedAfterFirst.state)).toBe(true);
      expect(skippedAfterFirst.player.manualLevels[firstHand]).toBe(1 + tc.expectedLevelsPerPick);

      // 分支 B：完成第 2 次选择 -> 升级第 2 本不重复牌型 +1/+2，pendingManualPack 收口为 null，允许离开商店
      const secondHand = pick1.state.pendingManualPack!.choices[0]!;
      expect(secondHand).not.toBe(firstHand);
      const pick2 = pickManualFromPack(pick1.state, pick1.player, 0);
      expect(pick2.ok).toBe(true);
      if (!pick2.ok) return;
      expect(pick2.handType).toBe(secondHand);
      expect(pick2.newLevel).toBe(1 + tc.expectedLevelsPerPick);
      expect(pick2.player.manualLevels[firstHand]).toBe(1 + tc.expectedLevelsPerPick);
      expect(pick2.player.manualLevels[secondHand]).toBe(1 + tc.expectedLevelsPerPick);
      expect(pick2.state.pendingManualPack).toBeNull();
      expect(canLeaveShop(pick2.state)).toBe(true);
    }
  });

  it('自定义零权 manualPackCatalog 均匀回退、跨夜锁定保留元数据与同种子确定性', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };

    // 1. 零权重自定义目录（2 本 legendary 在第 1 夜权重均为 0）：均匀回退不崩溃且不恒卡索引 0
    const zeroWeightManuals = [
      { ...MANUAL_PACKS_BY_ID.manual_grandmaster_tome!, id: 'manual_leg_a', minNight: 1 },
      { ...MANUAL_PACKS_BY_ID.manual_grandmaster_tome!, id: 'manual_leg_b', minNight: 1 },
    ];
    const seenFallback = new Set<string>();
    const fallbackRng = new SeededRng('manual-zero-weight-fallback');
    for (let i = 0; i < 30; i++) {
      const sFallback = openNightShop(1, frostPlayer, [], fallbackRng, {
        manualPackCatalog: zeroWeightManuals,
      });
      seenFallback.add((sFallback.slots[7] as ManualShelfItem).packId!);
    }
    expect(seenFallback.size).toBe(2);

    // 空目录安全回退至默认 MANUAL_PACK_CATALOG
    const sEmptyFallback = openNightShop(1, frostPlayer, [], new SeededRng('manual-empty-catalog'), {
      manualPackCatalog: [],
    });
    expect(MANUAL_PACK_CATALOG).toHaveLength(5);
    expect((sEmptyFallback.slots[7] as ManualShelfItem).packId).toBe('manual_standard');

    // 2. 跨夜锁定高阶卷轴完整保留元数据
    const lockedTome = { ...makeManualSlot('manual_grandmaster_tome'), locked: true };
    const carried = openNightShop(10, frostPlayer, [lockedTome], new SeededRng('manual-lock-carry'));
    const carriedSlot7 = carried.slots[7] as ManualShelfItem;
    expect(carriedSlot7.packId).toBe('manual_grandmaster_tome');
    expect(carriedSlot7.packKind).toBe('grandmaster_tome');
    expect(carriedSlot7.rarity).toBe('legendary');
    expect(carriedSlot7.offerCount).toBe(4);
    expect(carriedSlot7.pickCount).toBe(2);
    expect(carriedSlot7.levelsPerPick).toBe(2);
    expect(carriedSlot7.synergyTag).toBe('绝品宗师 +2级');
    expect(carriedSlot7.locked).toBe(false);

    // 3. 相同种子开店 + 买卷轴 + 选诀谱完全确定性
    const rngA = new SeededRng('manual-determinism-n10');
    const rngB = new SeededRng('manual-determinism-n10');
    const shopA = openNightShop(10, frostPlayer, [], rngA);
    const shopB = openNightShop(10, frostPlayer, [], rngB);
    expect(shopA).toEqual(shopB);

    const buyA = buyShelfItem(shopA, frostPlayer, 7, rngA);
    const buyB = buyShelfItem(shopB, frostPlayer, 7, rngB);
    expect(buyA).toEqual(buyB);
  });
});

describe('shop — 夜市第 4 类：灯芯货架池（职能标签 / 双并蒂防死槽 / 构筑与行者亲和 / 确定性回退）', () => {
  it('每个生成的灯芯槽均带纯中文 synergyTag（与目录推导一致），跨夜保留锁定灯芯亦维持或补齐标签', () => {
    const player = createInitialShopPlayer('lantern_bearer', 500);
    const rng = new SeededRng('wick-synergy-tags');

    for (const mode of ['m1_core', 'full'] as const) {
      for (const night of [1, 8, 15]) {
        for (let trial = 0; trial < 20; trial++) {
          const shop = openNightShop(night, player, [], rng, { wickPoolMode: mode });
          const wickSlots = shop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
          expect(wickSlots).toHaveLength(2);
          for (const slot of wickSlots) {
            const def = WICKS_BY_ID[slot.wickId]!;
            expect(def).toBeDefined();
            expect(slot.synergyTag).toBe(deriveWickSynergyTag(def));
            expect(slot.synergyTag && slot.synergyTag.trim().length > 0).toBe(true);
            expect(slot.synergyTag).not.toMatch(/[a-zA-Z]/);
          }
        }
      }
    }

    // 跨夜锁定不带 synergyTag 的旧存档灯芯槽时自动补齐标签
    const peddler = WICKS_BY_ID.wick_night_peddler!;
    const legacyLockedWick: WickShelfItem = {
      slotIndex: 2,
      category: 'wick',
      id: peddler.id,
      wickId: peddler.id,
      sect: peddler.sect,
      rarity: peddler.rarity,
      isTwin: false,
      name: peddler.name,
      basePrice: peddler.price,
      price: peddler.price,
      locked: true,
      sold: false,
      shortEffect: peddler.shortEffect,
    };
    const nextShop = openNightShop(3, player, [legacyLockedWick], new SeededRng('wick-legacy-tag'));
    const carried = nextShop.slots[2] as WickShelfItem;
    expect(carried.wickId).toBe('wick_night_peddler');
    expect(carried.synergyTag).toBe('全场85折');
    expect(carried.locked).toBe(false);
  });

  it('双并蒂防死槽：已装备 2 枚并蒂时，150 次终夜开店与刷新绝不刷出第 3 枚并蒂，且自动剔除已锁定的第 3 枚并蒂', () => {
    const twins = DUAL_SECT_WICKS.slice(0, 3);
    expect(twins).toHaveLength(3);

    // 故意省略第 2 枚的 WickState.secondarySect，验证通过 wickLookup 依然识别满 2 枚并蒂
    const cappedPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 5000),
      wicks: [
        { id: twins[0]!.id, sect: twins[0]!.sect, secondarySect: twins[0]!.secondarySect, stacks: 0 },
        { id: twins[1]!.id, sect: twins[1]!.sect, stacks: 0 },
      ],
    };

    const rngOpen = new SeededRng('wick-twin-cap-open');
    for (let i = 0; i < 150; i++) {
      const shop = openNightShop(15, cappedPlayer, [], rngOpen, { wickPoolMode: 'full' });
      const wickSlots = shop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
      expect(wickSlots).toHaveLength(2);
      for (const slot of wickSlots) {
        expect(slot.isTwin).toBe(false);
        expect(slot.secondarySect).toBeUndefined();
        expect(WICKS_BY_ID[slot.wickId]?.secondarySect).toBeUndefined();
      }
    }

    // 连续刷新 150 次同样绝不刷出第 3 枚并蒂
    const rngReroll = new SeededRng('wick-twin-cap-reroll');
    let state = openNightShop(15, cappedPlayer, [], rngReroll, { wickPoolMode: 'full' });
    let curPlayer: ShopPlayerSnapshot = { ...cappedPlayer, inkDrops: 999999 };
    for (let i = 0; i < 150; i++) {
      const rerolled = rerollShop(state, curPlayer, rngReroll, { wickPoolMode: 'full' });
      expect(rerolled.ok).toBe(true);
      if (!rerolled.ok) return;
      state = rerolled.state;
      curPlayer = { ...rerolled.player, inkDrops: 999999 };
      const wickSlots = state.slots.filter((s): s is WickShelfItem => s.category === 'wick');
      for (const slot of wickSlots) {
        expect(slot.isTwin).toBe(false);
        expect(slot.secondarySect).toBeUndefined();
      }
    }

    // 对照：仅装备 1 枚并蒂时，终夜仍可正常刷出第 2 枚并蒂
    const oneTwinPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: twins[0]!.id, sect: twins[0]!.sect, secondarySect: twins[0]!.secondarySect, stacks: 0 },
      ],
    };
    const rngOneTwin = new SeededRng('wick-one-twin-allowed');
    let sawSecondTwin = false;
    for (let i = 0; i < 120; i++) {
      const shop = openNightShop(15, oneTwinPlayer, [], rngOneTwin, { wickPoolMode: 'full' });
      const wickSlots = shop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
      if (wickSlots.some((w) => w.isTwin)) {
        sawSecondTwin = true;
        break;
      }
    }
    expect(sawSecondTwin).toBe(true);

    // 已锁定的第 3 枚并蒂在跨夜开店与当夜刷新时均被自动剔除，不留死槽
    const thirdTwin = twins[2]!;
    const lockedThirdTwin: WickShelfItem = {
      slotIndex: 2,
      category: 'wick',
      id: thirdTwin.id,
      wickId: thirdTwin.id,
      sect: thirdTwin.sect,
      secondarySect: thirdTwin.secondarySect,
      rarity: thirdTwin.rarity,
      isTwin: true,
      synergyTag: deriveWickSynergyTag(thirdTwin),
      name: thirdTwin.name,
      basePrice: thirdTwin.price,
      price: thirdTwin.price,
      locked: true,
      sold: false,
      shortEffect: thirdTwin.shortEffect,
    };

    const nextNight = openNightShop(
      16,
      cappedPlayer,
      [lockedThirdTwin],
      new SeededRng('wick-strip-locked-twin-night'),
      { wickPoolMode: 'full' },
    );
    const nextSlot2 = nextNight.slots[2] as WickShelfItem;
    expect(nextSlot2.wickId).not.toBe(thirdTwin.id);
    expect(nextSlot2.isTwin).toBe(false);

    const rerollBase = openNightShop(15, cappedPlayer, [], new SeededRng('wick-strip-locked-twin-reroll-base'));
    const shopWithLockedTwin: ShopState = {
      ...rerollBase,
      slots: rerollBase.slots.map((s, idx) => (idx === 2 ? lockedThirdTwin : s)),
    };
    const rerollStripped = rerollShop(
      shopWithLockedTwin,
      cappedPlayer,
      new SeededRng('wick-strip-locked-twin-reroll'),
      { wickPoolMode: 'full' },
    );
    expect(rerollStripped.ok).toBe(true);
    if (!rerollStripped.ok) return;
    const rerolledSlot2 = rerollStripped.state.slots[2] as WickShelfItem;
    expect(rerolledSlot2.wickId).not.toBe(thirdTwin.id);
    expect(rerolledSlot2.isTwin).toBe(false);
    expect(rerolledSlot2.locked).toBe(false);

    // 当夜刷新同样剔除已装备同名灯芯的锁定槽位（防止重名死槽）
    const equippedWickDef = WICKS_BY_ID[twins[0]!.id]!;
    const lockedDuplicateWick: WickShelfItem = {
      slotIndex: 3,
      category: 'wick',
      id: equippedWickDef.id,
      wickId: equippedWickDef.id,
      sect: equippedWickDef.sect,
      secondarySect: equippedWickDef.secondarySect,
      rarity: equippedWickDef.rarity,
      isTwin: true,
      synergyTag: deriveWickSynergyTag(equippedWickDef),
      name: equippedWickDef.name,
      basePrice: equippedWickDef.price,
      price: equippedWickDef.price,
      locked: true,
      sold: false,
      shortEffect: equippedWickDef.shortEffect,
    };
    const nonTwinPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    };
    const winterDef = WICKS_BY_ID.wick_winter_ink!;
    const lockedDupPlain: WickShelfItem = {
      slotIndex: 3,
      category: 'wick',
      id: winterDef.id,
      wickId: winterDef.id,
      sect: winterDef.sect,
      rarity: winterDef.rarity,
      isTwin: false,
      synergyTag: deriveWickSynergyTag(winterDef),
      name: winterDef.name,
      basePrice: winterDef.price,
      price: winterDef.price,
      locked: true,
      sold: false,
      shortEffect: winterDef.shortEffect,
    };
    const rerollDupBase = openNightShop(10, nonTwinPlayer, [], new SeededRng('wick-strip-dup-base'));
    const rerollDupRes = rerollShop(
      {
        ...rerollDupBase,
        slots: rerollDupBase.slots.map((s, idx) => (idx === 3 ? lockedDupPlain : s)),
      },
      nonTwinPlayer,
      new SeededRng('wick-strip-dup-reroll'),
      { wickPoolMode: 'full' },
    );
    expect(rerollDupRes.ok).toBe(true);
    if (!rerollDupRes.ok) return;
    expect((rerollDupRes.state.slots[3] as WickShelfItem).wickId).not.toBe('wick_winter_ink');
    expect(rerollDupRes.state.slots[3]!.locked).toBe(false);
    // 并蒂满上限时若自定义目录仅剩并蒂候选，亦安全回退不崩溃
    const twinOnlyShop = openNightShop(
      15,
      cappedPlayer,
      [lockedDuplicateWick],
      new SeededRng('wick-twin-only-fallback'),
      { wickCatalog: DUAL_SECT_WICKS },
    );
    expect(twinOnlyShop.slots[2]!.category).toBe('wick');
    expect(twinOnlyShop.slots[3]!.category).toBe('wick');
    expect((twinOnlyShop.slots[3] as WickShelfItem).wickId).not.toBe(twins[0]!.id);
  });

  it('构筑亲和与首夜行者亲和：3 霜构筑显著多刷霜芯（同时保留转阵空间）；首夜 0 芯时霜行者多刷霜芯、焚书生多刷烬芯', () => {
    const frostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };
    const thunderPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      ],
    };

    const hasSect = (slot: WickShelfItem, sect: 'ember' | 'frost' | 'thunder' | 'shadow'): boolean =>
      slot.sect === sect || slot.secondarySect === sect;

    // 对比双方均未装备的同批霜门/雷门候选（排除已装备槽位造成的池容偏差与跨门并蒂）
    const sharedFrostIds = new Set([
      'wick_frozen_sleeve',
      'wick_celadon_glaze',
      'wick_dual_frost_shadow',
      'wick_eternal_rime',
      'wick_dual_ember_frost',
    ]);
    const sharedThunderIds = new Set([
      'wick_sky_bridge',
      'wick_quick_draw',
      'wick_coil_lantern',
      'wick_dual_thunder_shadow',
      'wick_heaven_drum',
      'wick_dual_ember_thunder',
    ]);

    const rngFrost = new SeededRng('wick-affinity-frost-n8');
    const rngThunder = new SeededRng('wick-affinity-thunder-n8');
    let sharedFrostForFrost = 0;
    let sharedFrostForThunder = 0;
    let sharedThunderForThunder = 0;
    let sharedThunderForFrost = 0;
    let nonFrostHitsForFrost = 0;
    const trials = 300;

    for (let i = 0; i < trials; i++) {
      const sFrost = openNightShop(8, frostPlayer, [], rngFrost, { wickPoolMode: 'full' });
      for (const slot of sFrost.slots) {
        if (slot.category !== 'wick') continue;
        if (sharedFrostIds.has(slot.wickId)) sharedFrostForFrost += 1;
        if (sharedThunderIds.has(slot.wickId)) sharedThunderForFrost += 1;
        if (!hasSect(slot, 'frost')) nonFrostHitsForFrost += 1;
      }

      const sThunder = openNightShop(8, thunderPlayer, [], rngThunder, { wickPoolMode: 'full' });
      for (const slot of sThunder.slots) {
        if (slot.category !== 'wick') continue;
        if (sharedFrostIds.has(slot.wickId)) sharedFrostForThunder += 1;
        if (sharedThunderIds.has(slot.wickId)) sharedThunderForThunder += 1;
      }
    }

    expect(sharedFrostForFrost).toBeGreaterThan(sharedFrostForThunder + 20);
    expect(sharedThunderForThunder).toBeGreaterThan(sharedThunderForFrost + 20);
    // 温和亲和保留转阵空间：非霜门灯芯仍占多数
    expect(nonFrostHitsForFrost).toBeGreaterThan(200);

    // 装备 2 枚高稀有度霜芯（触发 multiMatchMult 1.65 且仅移出极少低权池容）对比 2 枚雷芯，全量霜芯总命中率显著跃升
    const highTierFrostPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_shadow', sect: 'frost', secondarySect: 'shadow', stacks: 0 },
      ],
    };
    const highTierThunderPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
        { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      ],
    };
    const rngTotalFrost = new SeededRng('wick-affinity-total-frost-n8');
    const rngTotalThunder = new SeededRng('wick-affinity-total-thunder-n8');
    let totalFrostForFrostBuild = 0;
    let totalFrostForThunderBuild = 0;
    for (let i = 0; i < trials; i++) {
      const sF = openNightShop(8, highTierFrostPlayer, [], rngTotalFrost, { wickPoolMode: 'full' });
      for (const slot of sF.slots) {
        if (slot.category === 'wick' && hasSect(slot, 'frost')) totalFrostForFrostBuild += 1;
      }
      const sT = openNightShop(8, highTierThunderPlayer, [], rngTotalThunder, {
        wickPoolMode: 'full',
      });
      for (const slot of sT.slots) {
        if (slot.category === 'wick' && hasSect(slot, 'frost')) totalFrostForThunderBuild += 1;
      }
    }
    expect(totalFrostForFrostBuild).toBeGreaterThan(totalFrostForThunderBuild + 20);

    // 首夜 0 灯芯行者本命亲和：frost_wanderer 多刷霜芯，book_burner 多刷烬芯
    const frostWalker = createInitialShopPlayer('frost_wanderer', 100);
    const emberWalker = createInitialShopPlayer('book_burner', 100);
    const rngWalkerFrost = new SeededRng('wick-walker-sig-frost');
    const rngWalkerEmber = new SeededRng('wick-walker-sig-ember');
    let frostWalkerFrostWicks = 0;
    let emberWalkerFrostWicks = 0;
    let emberWalkerEmberWicks = 0;
    let frostWalkerEmberWicks = 0;
    const n1Trials = 400;

    for (let i = 0; i < n1Trials; i++) {
      const sFW = openNightShop(1, frostWalker, [], rngWalkerFrost, { wickPoolMode: 'full' });
      for (const slot of sFW.slots) {
        if (slot.category !== 'wick') continue;
        if (hasSect(slot, 'frost')) frostWalkerFrostWicks += 1;
        if (hasSect(slot, 'ember')) frostWalkerEmberWicks += 1;
      }

      const sEW = openNightShop(1, emberWalker, [], rngWalkerEmber, { wickPoolMode: 'full' });
      for (const slot of sEW.slots) {
        if (slot.category !== 'wick') continue;
        if (hasSect(slot, 'frost')) emberWalkerFrostWicks += 1;
        if (hasSect(slot, 'ember')) emberWalkerEmberWicks += 1;
      }
    }

    expect(frostWalkerFrostWicks).toBeGreaterThan(emberWalkerFrostWicks + 15);
    expect(emberWalkerEmberWicks).toBeGreaterThan(frostWalkerEmberWicks + 15);
  });

  it('零权自定义 wickCatalog 安全均匀回退、空目录回退默认池，且同种子开店与刷新严格确定性', () => {
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('frost_wanderer', 500),
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };

    // 1. 零权重自定义灯芯目录（非法稀有度使基础权重归 0）：均匀随机回退不崩溃且不恒卡索引 0
    const zeroWeightCatalog: WickDefinition[] = [
      {
        ...WICKS_BY_ID.wick_winter_ink!,
        id: 'wick_zero_a',
        name: '零权甲',
        rarity: 'unknown_zero_tier' as unknown as WickRarity,
      },
      {
        ...WICKS_BY_ID.wick_thunder_roar!,
        id: 'wick_zero_b',
        name: '零权乙',
        rarity: 'unknown_zero_tier' as unknown as WickRarity,
      },
      {
        ...WICKS_BY_ID.wick_miser_lamp!,
        id: 'wick_zero_c',
        name: '零权丙',
        rarity: 'unknown_zero_tier' as unknown as WickRarity,
      },
    ];
    const seenSlot2 = new Set<string>();
    const fallbackRng = new SeededRng('wick-zero-weight-fallback');
    for (let i = 0; i < 40; i++) {
      const shop = openNightShop(5, player, [], fallbackRng, {
        wickCatalog: zeroWeightCatalog,
      });
      const slot2 = shop.slots[2] as WickShelfItem;
      const slot3 = shop.slots[3] as WickShelfItem;
      expect(slot2.category).toBe('wick');
      expect(slot3.category).toBe('wick');
      expect(slot2.wickId).not.toBe(slot3.wickId);
      expect(slot2.synergyTag && slot2.synergyTag.length > 0).toBe(true);
      seenSlot2.add(slot2.wickId);
    }
    expect(seenSlot2.size).toBeGreaterThanOrEqual(2);

    // 2. 空自定义 wickCatalog 安全回退默认灯芯池
    const emptyFallbackShop = openNightShop(5, player, [], new SeededRng('wick-empty-catalog'), {
      wickCatalog: [],
    });
    expect(emptyFallbackShop.slots[2]!.category).toBe('wick');
    expect(emptyFallbackShop.slots[3]!.category).toBe('wick');

    // 3. 相同种子开店 + 刷新 100% 确定性
    const rngA = new SeededRng('wick-determinism-n10');
    const rngB = new SeededRng('wick-determinism-n10');
    const sA = openNightShop(10, player, [], rngA, { wickPoolMode: 'full' });
    const sB = openNightShop(10, player, [], rngB, { wickPoolMode: 'full' });
    expect(sA).toEqual(sB);

    const rA = rerollShop(sA, player, rngA, { wickPoolMode: 'full' });
    const rB = rerollShop(sB, player, rngB, { wickPoolMode: 'full' });
    expect(rA).toEqual(rB);
  });
});

describe('shop — 夜市第 5 类：兵刃货架池（职能与阶位词条 / 合成与门派亲和 / 中后期阶位轻推 / 确定性回退）', () => {
  it('每个生成的兵刃槽均带纯中文 roleTag 与 tierPerk，且跨夜保留无标签旧存档兵刃槽时自动补齐', () => {
    expect(SHOP_WEAPON_CATALOG).toHaveLength(SHOP_WEAPON_SPECS.length);
    for (const spec of SHOP_WEAPON_SPECS) {
      const entry = SHOP_WEAPON_CATALOG.find((w) => w.id === spec.id);
      expect(entry).toEqual({
        id: spec.id,
        name: spec.name,
        basePrice: spec.basePrice,
        shortEffect: spec.shortEffect,
        roleTag: spec.roleTag,
        affinitySects: spec.affinitySects,
      });
    }

    const player = createInitialShopPlayer('lantern_bearer', 500);
    const rng = new SeededRng('weapon-tags-and-perks');
    for (const night of [1, 8, 15]) {
      for (let trial = 0; trial < 25; trial++) {
        const shop = openNightShop(night, player, [], rng);
        const weaponSlots = shop.slots.filter((s): s is WeaponShelfItem => s.category === 'weapon');
        expect(weaponSlots).toHaveLength(2);
        expect(weaponSlots[0]!.weaponId).not.toBe(weaponSlots[1]!.weaponId);
        for (const slot of weaponSlots) {
          const spec = SHOP_WEAPON_SPECS_BY_ID[slot.weaponId];
          expect(spec).toBeDefined();
          expect(slot.roleTag).toBe(spec.roleTag);
          expect(slot.tierPerk).toBe(spec.tierPerkByTier[slot.tier]);
          expect(slot.roleTag && slot.roleTag.trim().length > 0).toBe(true);
          expect(slot.tierPerk && slot.tierPerk.trim().length > 0).toBe(true);
          expect(slot.roleTag).not.toMatch(/[a-zA-Z]{2,}/);
          expect(slot.tierPerk).not.toMatch(/[a-zA-Z]{2,}/);
        }
      }
    }

    // 跨夜保留旧存档锁定兵刃槽（缺失 roleTag / tierPerk）时自动从 SHOP_WEAPON_SPECS_BY_ID 补齐
    const legacyLockedWeapon: WeaponShelfItem = {
      slotIndex: 0,
      category: 'weapon',
      id: 'weapon_paper_umbrella_t2',
      weaponId: 'paper_umbrella',
      tier: 2,
      name: '纸伞 · T2',
      basePrice: 32,
      price: 32,
      locked: true,
      sold: false,
      shortEffect: SHOP_WEAPON_SPECS_BY_ID.paper_umbrella.shortEffect,
    };
    const nextShop = openNightShop(
      9,
      player,
      [legacyLockedWeapon],
      new SeededRng('weapon-legacy-backfill'),
    );
    const carried = nextShop.slots[0] as WeaponShelfItem;
    expect(carried.weaponId).toBe('paper_umbrella');
    expect(carried.tier).toBe(2);
    expect(carried.roleTag).toBe('环绕弹反');
    expect(carried.tierPerk).toBe('2 伞双旋弹反');
    expect(carried.locked).toBe(false);
  });

  it('合成亲和权重：持有笔锋 T1 在 300 次第 4 夜开店中显著抬升笔锋出现率（对比持有灯火 T1），同时 8 把兵刃全部可见', () => {
    expect(WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult).toBe(1.55);
    expect(WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult).toBe(1.2);

    const brushPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    const lanternPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      weapons: [{ id: 'lantern_flame', tier: 1, cooldownRemaining: 0 }],
    };

    const rngBrush = new SeededRng('weapon-merge-affinity-brush-n4');
    const rngLantern = new SeededRng('weapon-merge-affinity-lantern-n4');
    const seenWithBrush = new Set<string>();
    const seenWithLantern = new Set<string>();
    let brushHitsForBrushOwner = 0;
    let brushHitsForLanternOwner = 0;
    let lanternHitsForLanternOwner = 0;
    let lanternHitsForBrushOwner = 0;
    const trials = 300;

    for (let i = 0; i < trials; i++) {
      const sBrush = openNightShop(4, brushPlayer, [], rngBrush);
      for (const slot of sBrush.slots) {
        if (slot.category !== 'weapon') continue;
        seenWithBrush.add(slot.weaponId);
        if (slot.weaponId === 'brush_edge') brushHitsForBrushOwner += 1;
        if (slot.weaponId === 'lantern_flame') lanternHitsForBrushOwner += 1;
      }

      const sLantern = openNightShop(4, lanternPlayer, [], rngLantern);
      for (const slot of sLantern.slots) {
        if (slot.category !== 'weapon') continue;
        seenWithLantern.add(slot.weaponId);
        if (slot.weaponId === 'brush_edge') brushHitsForLanternOwner += 1;
        if (slot.weaponId === 'lantern_flame') lanternHitsForLanternOwner += 1;
      }
    }

    expect(brushHitsForBrushOwner).toBeGreaterThan(brushHitsForLanternOwner + 15);
    expect(lanternHitsForLanternOwner).toBeGreaterThan(lanternHitsForBrushOwner + 15);
    // 温和合成亲和保留完整换装空间：8 把兵刃均会出现
    expect(seenWithBrush.size).toBe(8);
    expect(seenWithLantern.size).toBe(8);

    // 门派亲和温和加权：装备烬门灯芯抬升灯火/香炉出现率，对比装备雷门灯芯
    const emberWickPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    };
    const thunderWickPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [{ id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 }],
    };
    const rngEmberSect = new SeededRng('weapon-sect-affinity-ember');
    const rngThunderSect = new SeededRng('weapon-sect-affinity-thunder');
    let emberWeaponHitsForEmber = 0;
    let emberWeaponHitsForThunder = 0;
    for (let i = 0; i < 400; i++) {
      const sE = openNightShop(4, emberWickPlayer, [], rngEmberSect);
      for (const slot of sE.slots) {
        if (
          slot.category === 'weapon' &&
          (slot.weaponId === 'lantern_flame' || slot.weaponId === 'incense_burner')
        ) {
          emberWeaponHitsForEmber += 1;
        }
      }
      const sT = openNightShop(4, thunderWickPlayer, [], rngThunderSect);
      for (const slot of sT.slots) {
        if (
          slot.category === 'weapon' &&
          (slot.weaponId === 'lantern_flame' || slot.weaponId === 'incense_burner')
        ) {
          emberWeaponHitsForThunder += 1;
        }
      }
    }
    expect(emberWeaponHitsForEmber).toBeGreaterThan(emberWeaponHitsForThunder + 15);
  });

  it('中后期阶位合成轻推：第 8 夜持有符镖 T2 显著抬升符镖 T2 率；1–5 夜永不出 T2/T3，6–12 夜永不出 T3', () => {
    // 1. 第 1–5 夜：即便持有 T2/T3 兵刃也绝不刷出 T2 或 T3
    const earlyRichPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      stats: {
        ...createInitialShopPlayer('lantern_bearer', 500).stats,
        luck: 50,
      },
      weapons: [
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
      ],
    };
    const rngEarly = new SeededRng('weapon-tier-early-lock');
    for (let night = 1; night <= 5; night++) {
      for (let i = 0; i < 40; i++) {
        const shop = openNightShop(night, earlyRichPlayer, [], rngEarly);
        for (const slot of shop.slots) {
          if (slot.category === 'weapon') {
            expect(slot.tier).toBe(1);
          }
        }
      }
    }

    // 2. 第 6–12 夜：即便持有 T3 兵刃也绝不刷出 T3
    const rngMidCap = new SeededRng('weapon-tier-mid-cap');
    for (let night = 6; night <= 12; night++) {
      for (let i = 0; i < 40; i++) {
        const shop = openNightShop(night, earlyRichPlayer, [], rngMidCap);
        for (const slot of shop.slots) {
          if (slot.category === 'weapon') {
            expect(slot.tier).toBeLessThanOrEqual(2);
          }
        }
      }
    }

    // 3. 第 8 夜对比：持有符镖 T2 vs 无武器，符镖货架刷出 T2 比例显著抬升
    const noWeaponPlayer = createInitialShopPlayer('lantern_bearer', 500);
    const dartT2Player: ShopPlayerSnapshot = {
      ...noWeaponPlayer,
      weapons: [{ id: 'talisman_dart', tier: 2, cooldownRemaining: 0 }],
    };
    const singleDartConfig = {
      weaponCatalog: SHOP_WEAPON_CATALOG.filter((w) => w.id === 'talisman_dart'),
    };
    const rngNoOwned = new SeededRng('weapon-tier-n8-none');
    const rngDartT2 = new SeededRng('weapon-tier-n8-dart-t2');
    let t2WithoutOwned = 0;
    let t2WithOwned = 0;
    const n8Trials = 300;
    for (let i = 0; i < n8Trials; i++) {
      const sNone = openNightShop(8, noWeaponPlayer, [], rngNoOwned, singleDartConfig);
      for (const slot of sNone.slots) {
        if (slot.category === 'weapon') {
          expect(slot.tier).toBeLessThanOrEqual(2);
          if (slot.tier === 2) t2WithoutOwned += 1;
        }
      }

      const sOwned = openNightShop(8, dartT2Player, [], rngDartT2, singleDartConfig);
      for (const slot of sOwned.slots) {
        if (slot.category === 'weapon') {
          expect(slot.tier).toBeLessThanOrEqual(2);
          if (slot.tier === 2) t2WithOwned += 1;
        }
      }
    }
    expect(t2WithOwned).toBeGreaterThan(t2WithoutOwned + 60);

    // 4. 第 14 夜对比：持有符镖 T3 时，T3 出现率显著高于无武器
    const dartT3Player: ShopPlayerSnapshot = {
      ...noWeaponPlayer,
      weapons: [{ id: 'talisman_dart', tier: 3, cooldownRemaining: 0 }],
    };
    const rngN14None = new SeededRng('weapon-tier-n14-none');
    const rngN14T3 = new SeededRng('weapon-tier-n14-dart-t3');
    let t3WithoutOwned = 0;
    let t3WithOwned = 0;
    for (let i = 0; i < 300; i++) {
      const sNone = openNightShop(14, noWeaponPlayer, [], rngN14None, singleDartConfig);
      for (const slot of sNone.slots) {
        if (slot.category === 'weapon') {
          expect(slot.tier).toBeLessThanOrEqual(3);
          if (slot.tier === 3) t3WithoutOwned += 1;
        }
      }
      const sOwned = openNightShop(14, dartT3Player, [], rngN14T3, singleDartConfig);
      for (const slot of sOwned.slots) {
        if (slot.category === 'weapon') {
          expect(slot.tier).toBeLessThanOrEqual(3);
          if (slot.tier === 3) t3WithOwned += 1;
        }
      }
    }
    expect(t3WithOwned).toBeGreaterThan(t3WithoutOwned + 60);
  });

  it('空 weaponCatalog: [] 安全回退默认 8 武器目录，且同种子开店与刷新严格确定性', () => {
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      weapons: [{ id: 'brush_edge', tier: 2, cooldownRemaining: 0 }],
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };

    const emptyFallback = openNightShop(8, player, [], new SeededRng('weapon-empty-catalog'), {
      weaponCatalog: [],
    });
    const weaponSlots = emptyFallback.slots.filter(
      (s): s is WeaponShelfItem => s.category === 'weapon',
    );
    expect(weaponSlots).toHaveLength(2);
    expect(weaponSlots[0]!.weaponId).not.toBe(weaponSlots[1]!.weaponId);
    for (const slot of weaponSlots) {
      const spec = SHOP_WEAPON_SPECS_BY_ID[slot.weaponId];
      expect(spec).toBeDefined();
      expect(slot.roleTag).toBe(spec.roleTag);
      expect(slot.tierPerk).toBe(spec.tierPerkByTier[slot.tier]);
    }

    // 同种子 openNightShop + rerollShop 100% 确定性
    const rngA = new SeededRng('weapon-determinism-n10');
    const rngB = new SeededRng('weapon-determinism-n10');
    const sA = openNightShop(10, player, [], rngA);
    const sB = openNightShop(10, player, [], rngB);
    expect(sA).toEqual(sB);

    const rA = rerollShop(sA, player, rngA);
    const rB = rerollShop(sB, player, rngB);
    expect(rA).toEqual(rB);
  });

  it('[P2-1 严审回归] 待选符牌包/秘籍卷轴期间，sellWickInShop 与 sellWeaponInShop 均受 guardNoPendingPack 门禁拦截', () => {
    const rng = new SeededRng('p2-1-pending-sell-guard');
    const player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 300),
      wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
      weapons: [
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const opened = openNightShop(4, player, [], rng);

    // 1. 开启符牌包（槽 6）-> 挂起 pendingCardPack
    const boughtCardPack = buyShelfItem(opened, player, 6, rng);
    expect(boughtCardPack.ok).toBe(true);
    if (!boughtCardPack.ok) return;
    expect(boughtCardPack.state.pendingCardPack).not.toBeNull();

    const blockedWickCard = sellWickInShop(boughtCardPack.state, boughtCardPack.player, 0);
    expect(blockedWickCard.ok).toBe(false);
    if (!blockedWickCard.ok) {
      expect(blockedWickCard.error).toBe('PENDING_CARD_PACK');
      expect(blockedWickCard.player.wicks).toHaveLength(1);
      expect(blockedWickCard.player.inkDrops).toBe(boughtCardPack.player.inkDrops);
    }

    const blockedWeaponCard = sellWeaponInShop(boughtCardPack.state, boughtCardPack.player, 0);
    expect(blockedWeaponCard.ok).toBe(false);
    if (!blockedWeaponCard.ok) {
      expect(blockedWeaponCard.error).toBe('PENDING_CARD_PACK');
      expect(blockedWeaponCard.player.weapons).toHaveLength(2);
    }

    // 跳过符牌包后，再开秘籍卷轴（槽 7）-> 挂起 pendingManualPack
    const afterSkipCard = skipCardPack(boughtCardPack.state, boughtCardPack.player);
    expect(afterSkipCard.ok).toBe(true);
    if (!afterSkipCard.ok) return;

    const boughtManualPack = buyShelfItem(afterSkipCard.state, afterSkipCard.player, 7, rng);
    expect(boughtManualPack.ok).toBe(true);
    if (!boughtManualPack.ok) return;
    expect(boughtManualPack.state.pendingManualPack).not.toBeNull();

    const blockedWickManual = sellWickInShop(boughtManualPack.state, boughtManualPack.player, 0);
    expect(blockedWickManual.ok).toBe(false);
    if (!blockedWickManual.ok) {
      expect(blockedWickManual.error).toBe('PENDING_MANUAL_PACK');
    }

    const blockedWeaponManual = sellWeaponInShop(
      boughtManualPack.state,
      boughtManualPack.player,
      0,
    );
    expect(blockedWeaponManual.ok).toBe(false);
    if (!blockedWeaponManual.ok) {
      expect(blockedWeaponManual.error).toBe('PENDING_MANUAL_PACK');
    }

    // 跳过秘籍卷轴后，恢复正常卖出
    const afterSkipManual = skipManualPack(boughtManualPack.state, boughtManualPack.player);
    expect(afterSkipManual.ok).toBe(true);
    if (!afterSkipManual.ok) return;

    const soldWick = sellWickInShop(afterSkipManual.state, afterSkipManual.player, 0);
    expect(soldWick.ok).toBe(true);
    if (!soldWick.ok) return;
    expect(soldWick.player.wicks).toHaveLength(0);

    const soldWeapon = sellWeaponInShop(soldWick.state, soldWick.player, 0);
    expect(soldWeapon.ok).toBe(true);
    if (!soldWeapon.ok) return;
    expect(soldWeapon.player.weapons).toHaveLength(1);
  });

  it('N3–N19 分阶段刷新递增曲线：N1–N2 保持 4/6/8、N3+ 夜阶抬升与第 4 刷二阶加速，且 5 杂首刷免费与商灯折扣正常叠加', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 2000);
    const s1 = openNightShop(1, basePlayer, [], new SeededRng('rr-curve-1'));
    const s2 = openNightShop(2, basePlayer, [], new SeededRng('rr-curve-2'));
    const s10 = openNightShop(10, basePlayer, [], new SeededRng('rr-curve-10'));
    const s19 = openNightShop(19, basePlayer, [], new SeededRng('rr-curve-19'));

    expect(getCurrentRerollPrice(s1)).toBe(4);
    expect(getCurrentRerollPrice(s2)).toBe(4);
    expect(getCurrentRerollPrice({ ...s1, rerollCount: 2 })).toBe(8);
    expect(getCurrentRerollPrice(s10)).toBe(8);
    expect(getCurrentRerollPrice({ ...s10, rerollCount: 3 })).toBe(24);
    expect(getCurrentRerollPrice(s19)).toBe(13);
    expect(getCurrentRerollPrice({ ...s19, rerollCount: 3 })).toBe(37);
    expect(getCurrentRerollPrice({ ...s19, rerollCount: 4 })).toBe(55);

    // 真实连续 5 次刷新递增扣费
    let curState = s19;
    let curPlayer = basePlayer;
    const rng = new SeededRng('rr-5-times-n19');
    const paidCosts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const rr = rerollShop(curState, curPlayer, rng);
      expect(rr.ok).toBe(true);
      if (!rr.ok) return;
      paidCosts.push(rr.cost);
      curState = rr.state;
      curPlayer = rr.player;
    }
    expect(paidCosts).toEqual([13, 19, 25, 37, 55]);

    // 5 杂共鸣第 19 夜首刷免费省 13 墨，第 2 刷仍按 19 墨起算（无夜市商灯时）
    const fiveMiscPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ],
    };
    const s19Misc = openNightShop(19, fiveMiscPlayer, [], new SeededRng('rr-misc-19'));
    expect(getCurrentRerollPrice(s19Misc, fiveMiscPlayer)).toBe(0);
    expect(getCurrentRerollPrice({ ...s19Misc, rerollCount: 1 }, fiveMiscPlayer)).toBe(19);

    // 装备夜市商灯（0.85×）叠加第 19 夜刷新曲线：首刷 11 墨、第 2 刷 16 墨（5 杂+商灯仍首刷 0 墨、第 2 刷 16 墨）
    const peddlerPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
    };
    const s19Peddler = openNightShop(19, peddlerPlayer, [], new SeededRng('rr-peddler-19'));
    expect(getCurrentRerollPrice(s19Peddler, peddlerPlayer)).toBe(Math.round(13 * 0.85)); // 11
    expect(getCurrentRerollPrice({ ...s19Peddler, rerollCount: 1 }, peddlerPlayer)).toBe(
      Math.round(19 * 0.85),
    ); // 16
  });

  it('并蒂融合两对构筑夜市亲和回归：余烬/朱砂炉不误判散牌流、双卷并修册获对等亲和、双元素配齐拉升并蒂/双响刷新', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const dualFusionPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ],
    };

    // 1. 本门秘传卷（excludeHighCardUnlessBuild: true）：持有余烬+寒砚+双引+双响时绝不误判为散牌流，不塞入 high_card，且高频命中 two_pair/full_house
    const codexDef = MANUAL_PACKS_BY_ID.manual_sect_codex!;
    let twoPairOrFullHouseHits = 0;
    const rngCodex = new SeededRng('dual-fusion-codex-regression');
    for (let i = 0; i < 60; i++) {
      const baseShop = openNightShop(6, dualFusionPlayer, [], rngCodex);
      const forcedCodex: ManualShelfItem = {
        slotIndex: 7,
        category: 'manual',
        id: codexDef.id,
        packId: codexDef.id,
        packKind: codexDef.kind,
        rarity: codexDef.rarity,
        levelsPerPick: codexDef.levelsPerPick,
        synergyTag: codexDef.synergyTag,
        handType: 'two_pair',
        manualName: codexDef.name,
        name: codexDef.name,
        basePrice: codexDef.price,
        price: codexDef.price,
        locked: false,
        sold: false,
        offerCount: codexDef.offerCount,
        pickCount: codexDef.pickCount,
        shortEffect: codexDef.shortEffect,
      };
      const shop: ShopState = {
        ...baseShop,
        slots: baseShop.slots.map((s, idx) => (idx === 7 ? forcedCodex : s)),
      };
      const opened = buyShelfItem(shop, dualFusionPlayer, 7, rngCodex);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;
      const choices = opened.state.pendingManualPack!.choices;
      expect(choices).not.toContain('high_card');
      if (choices.includes('two_pair') || choices.includes('full_house')) {
        twoPairOrFullHouseHits += 1;
      }
    }
    expect(twoPairOrFullHouseHits).toBeGreaterThanOrEqual(55);

    // 2. 第 7 夜卷轴池：并蒂两对流刷出「双卷并修册」频次显著高于不含两对的「大牌秘典」
    let doubleScrollCount = 0;
    let highHandCount = 0;
    const rngPack = new SeededRng('dual-fusion-pack-mix');
    for (let i = 0; i < 300; i++) {
      const s = openNightShop(7, dualFusionPlayer, [], rngPack);
      const m = s.slots[7] as ManualShelfItem;
      if (m.packKind === 'double_scroll') doubleScrollCount += 1;
      if (m.packKind === 'high_hand') highHandCount += 1;
    }
    expect(doubleScrollCount).toBeGreaterThan(highHandCount);

    // 3. 持有烬+霜双元素灯芯时，契合的「并蒂·冰火盏」与「双响」在灯芯货架上获得显著高于无关流派的刷新率
    const emberFrostPairPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const pureShadowPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ],
    };
    let fusionTwinAndEchoHits = 0;
    let shadowTwinAndEchoHits = 0;
    const rngWickA = new SeededRng('dual-fusion-wick-affinity');
    const rngWickB = new SeededRng('dual-fusion-wick-affinity');
    for (let i = 0; i < 400; i++) {
      const sA = openNightShop(7, emberFrostPairPlayer, [], rngWickA, { wickPoolMode: 'full' });
      const sB = openNightShop(7, pureShadowPlayer, [], rngWickB, { wickPoolMode: 'full' });
      for (const idx of [2, 3]) {
        const wA = sA.slots[idx]!;
        if (
          wA.category === 'wick' &&
          (wA.wickId === 'wick_dual_ember_frost' || wA.wickId === 'wick_double_echo')
        ) {
          fusionTwinAndEchoHits += 1;
        }
        const wB = sB.slots[idx]!;
        if (
          wB.category === 'wick' &&
          (wB.wickId === 'wick_dual_ember_frost' || wB.wickId === 'wick_double_echo')
        ) {
          shadowTwinAndEchoHits += 1;
        }
      }
    }
    expect(fusionTwinAndEchoHits).toBeGreaterThan(shadowTwinAndEchoHits);
  });
});

describe('shop — Track A：前两夜灯芯 minNight 门禁、Shop 2 共鸣桥接与信息清晰度回归', () => {
  const SEAL_GATED_WICK_IDS = new Set([
    'wick_scorch_seal',
    'wick_celadon_glaze',
  ]);
  const SHOP1_GATED_WICK_IDS = new Set([
    'wick_scorch_seal',
    'wick_celadon_glaze',
    'wick_dual_ember_frost',
    'wick_dual_ember_thunder',
    'wick_dual_frost_thunder',
    'wick_dual_frost_shadow',
    'wick_dual_ember_shadow',
    'wick_dual_thunder_shadow',
    'wick_snapped_string',
    'wick_all_in_ink',
  ]);

  it('第 1–2 夜门禁：第 1 夜 200 种子零刷出蜡封/并蒂/断弦/泼墨全收，第 2 夜仍拦截零触发蜡封；持有对应蜡封或开启保底并蒂可提前放行，小目录安全回退', () => {
    for (const id of SEAL_GATED_WICK_IDS) {
      expect(WICKS_BY_ID[id]?.minNight).toBe(3);
    }
    for (const id of SHOP1_GATED_WICK_IDS) {
      if (!SEAL_GATED_WICK_IDS.has(id)) {
        expect(WICKS_BY_ID[id]?.minNight).toBe(2);
      }
    }

    const base = createInitialShopPlayer('lantern_bearer', 500);
    const luckyStarter: ShopPlayerSnapshot = {
      ...base,
      stats: { ...base.stats, luck: 50 },
    };

    // 1. 初始无蜡封牌组：第 1 夜 200 种子严禁刷出全部 10 枚早期门禁灯芯；第 2 夜继续严禁刷出 2 枚零触发蜡封专属灯芯
    for (let seed = 0; seed < 200; seed++) {
      const shopN1 = openNightShop(
        1,
        luckyStarter,
        [],
        new SeededRng(`n1-early-gate-${seed}`),
        { wickPoolMode: 'full' },
      );
      for (const slot of shopN1.slots) {
        if (slot.category === 'wick') {
          expect(SHOP1_GATED_WICK_IDS.has(slot.wickId)).toBe(false);
        }
      }

      const shopN2 = openNightShop(
        2,
        luckyStarter,
        [],
        new SeededRng(`n2-early-gate-${seed}`),
        { wickPoolMode: 'full' },
      );
      for (const slot of shopN2.slots) {
        if (slot.category === 'wick') {
          expect(SEAL_GATED_WICK_IDS.has(slot.wickId)).toBe(false);
        }
      }
    }

    // 2. 第 3 夜起正常解锁蜡封专属等全部门禁灯芯
    let sawSealGatedOnNight3 = false;
    const rngN3 = new SeededRng('n3-early-gate-unlock');
    for (let i = 0; i < 200; i++) {
      const shop = openNightShop(3, luckyStarter, [], rngN3, { wickPoolMode: 'full' });
      for (const slot of shop.slots) {
        if (slot.category === 'wick' && SEAL_GATED_WICK_IDS.has(slot.wickId)) {
          sawSealGatedOnNight3 = true;
        }
      }
    }
    expect(sawSealGatedOnNight3).toBe(true);

    // 3. 蜡封提前放行：牌组含朱砂蜡封 -> 第 1 夜可刷出烙印，但其余首夜门禁灯芯仍受拦截
    const cinnabarPlayer: ShopPlayerSnapshot = {
      ...luckyStarter,
      deck: luckyStarter.deck.map((c, idx) =>
        idx === 0 ? { ...c, seal: 'cinnabar' as const } : c,
      ),
    };
    let sawScorchSealEarly = false;
    const rngCinnabar = new SeededRng('n1-cinnabar-bypass');
    for (let i = 0; i < 250; i++) {
      const shop = openNightShop(1, cinnabarPlayer, [], rngCinnabar, { wickPoolMode: 'full' });
      for (const slot of shop.slots) {
        if (slot.category !== 'wick') continue;
        if (slot.wickId === 'wick_scorch_seal') {
          sawScorchSealEarly = true;
        } else {
          expect(SHOP1_GATED_WICK_IDS.has(slot.wickId)).toBe(false);
        }
      }
    }
    expect(sawScorchSealEarly).toBe(true);

    // 牌组含琉璃蜡封 -> 第 2 夜可刷出青瓷脆，但烙印仍受门禁拦截
    const glazePlayer: ShopPlayerSnapshot = {
      ...luckyStarter,
      deck: luckyStarter.deck.map((c, idx) =>
        idx === 0 ? { ...c, seal: 'glaze' as const } : c,
      ),
    };
    let sawCeladonGlazeEarly = false;
    const rngGlaze = new SeededRng('n2-glaze-bypass');
    for (let i = 0; i < 250; i++) {
      const shop = openNightShop(2, glazePlayer, [], rngGlaze, { wickPoolMode: 'full' });
      for (const slot of shop.slots) {
        if (slot.category !== 'wick') continue;
        if (slot.wickId === 'wick_celadon_glaze') {
          sawCeladonGlazeEarly = true;
        } else {
          expect(SEAL_GATED_WICK_IDS.has(slot.wickId)).toBe(false);
        }
      }
    }
    expect(sawCeladonGlazeEarly).toBe(true);

    // 4. 每日异象保底并蒂提前放行：第 1 夜开启 guaranteedFirstWickTwin 时，首灯芯槽必现专属并蒂
    const rngTwin = new SeededRng('n1-guaranteed-twin-bypass');
    for (let i = 0; i < 20; i++) {
      const shop = openNightShop(1, luckyStarter, [], rngTwin, {
        wickPoolMode: 'full',
        guaranteedFirstWickTwin: true,
      });
      const firstWick = shop.slots.find((s) => s.category === 'wick') as WickShelfItem;
      expect(firstWick.isTwin).toBe(true);
      expect(firstWick.secondarySect).toBeDefined();
    }

    // 5. 极小自定义目录仅含 minNight=3 灯芯时安全回退不崩溃
    const tinyGatedCatalog = [WICKS_BY_ID.wick_snapped_string!, WICKS_BY_ID.wick_all_in_ink!];
    const tinyShop = openNightShop(1, luckyStarter, [], new SeededRng('tiny-gated-fallback'), {
      wickCatalog: tinyGatedCatalog,
    });
    const tinyWicks = tinyShop.slots.filter((s): s is WickShelfItem => s.category === 'wick');
    expect(tinyWicks).toHaveLength(2);
    expect(new Set(tinyWicks.map((w) => w.wickId))).toEqual(
      new Set(['wick_snapped_string', 'wick_all_in_ink']),
    );
  });

  it('第 2 夜 0 灯芯防陷阱门禁：无灯芯时不刷本门秘传卷与单色灵墨包；装备 1 枚灯芯后正常开放，极小目录安全回退', () => {
    const wicklessPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [],
    };
    const oneWickPlayer: ShopPlayerSnapshot = {
      ...wicklessPlayer,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    };

    // 0 灯芯第 2 夜跑 200 次：绝不出现 manual_sect_codex 与 pack_element_focused
    for (let i = 0; i < 200; i++) {
      const shop = openNightShop(2, wicklessPlayer, [], new SeededRng(`n2-wickless-${i}`));
      const cardPack = shop.slots[6] as CardPackShelfItem;
      const manual = shop.slots[7] as ManualShelfItem;
      expect(cardPack.packId).not.toBe('pack_element_focused');
      expect(manual.packId).not.toBe('manual_sect_codex');
    }

    // 持有 1 枚灯芯第 2 夜：两类定向包均可正常刷出
    let sawElementPack = false;
    let sawSectCodex = false;
    const rngWithWick = new SeededRng('n2-with-wick-packs');
    for (let i = 0; i < 150; i++) {
      const shop = openNightShop(2, oneWickPlayer, [], rngWithWick);
      const cardPack = shop.slots[6] as CardPackShelfItem;
      const manual = shop.slots[7] as ManualShelfItem;
      if (cardPack.packId === 'pack_element_focused') sawElementPack = true;
      if (manual.packId === 'manual_sect_codex') sawSectCodex = true;
    }
    expect(sawElementPack).toBe(true);
    expect(sawSectCodex).toBe(true);

    // 极小自定义目录仅含被拦截包时安全回退
    const fallbackShop = openNightShop(2, wicklessPlayer, [], new SeededRng('n2-wickless-tiny'), {
      cardPackCatalog: [CARD_PACKS_BY_ID.pack_element_focused!],
      manualPackCatalog: [MANUAL_PACKS_BY_ID.manual_sect_codex!],
    });
    expect((fallbackShop.slots[6] as CardPackShelfItem).packId).toBe('pack_element_focused');
    expect((fallbackShop.slots[7] as ManualShelfItem).packId).toBe('manual_sect_codex');
  });

  it('第 2 夜单灯芯 2-门派共鸣桥接：单芯同门自然命中率抬升至约 50% 区间，且第 3 夜保持原 1.35× 亲和不变', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const singleWickSamples: readonly { readonly id: string; readonly sect: 'ember' | 'frost' | 'thunder' | 'shadow' | 'misc' }[] = [
      { id: 'wick_remnant_ember', sect: 'ember' },
      { id: 'wick_winter_ink', sect: 'frost' },
      { id: 'wick_thunder_roar', sect: 'thunder' },
      { id: 'wick_ghost_needle', sect: 'shadow' },
      { id: 'wick_reverse_paper', sect: 'misc' },
    ];

    const trialsPerSect = 200;
    let shop2Hits = 0;
    let shop2NeutralHits = 0;
    let shop3Hits = 0;

    for (const sample of singleWickSamples) {
      const oneWickPlayer: ShopPlayerSnapshot = {
        ...base,
        wicks: [{ id: sample.id, sect: sample.sect, stacks: 0 }],
      };
      const rngN2 = new SeededRng(`n2-bridge-${sample.sect}`);
      const rngNeutral = new SeededRng(`n2-neutral-${sample.sect}`);
      const rngN3 = new SeededRng(`n3-baseline-${sample.sect}`);

      for (let i = 0; i < trialsPerSect; i++) {
        const s2 = openNightShop(2, oneWickPlayer, [], rngN2, { wickPoolMode: 'full' });
        const wicks2 = s2.slots.filter((s): s is WickShelfItem => s.category === 'wick');
        if (wicks2.some((w) => w.sect === sample.sect || w.secondarySect === sample.sect)) {
          shop2Hits += 1;
        }

        const sNeutral = openNightShop(2, base, [], rngNeutral, { wickPoolMode: 'full' });
        const wicksNeutral = sNeutral.slots.filter((s): s is WickShelfItem => s.category === 'wick');
        if (
          wicksNeutral.some(
            (w) =>
              w.wickId !== sample.id &&
              (w.sect === sample.sect || w.secondarySect === sample.sect),
          )
        ) {
          shop2NeutralHits += 1;
        }

        const s3 = openNightShop(3, oneWickPlayer, [], rngN3, { wickPoolMode: 'full' });
        const wicks3 = s3.slots.filter((s): s is WickShelfItem => s.category === 'wick');
        if (wicks3.some((w) => w.sect === sample.sect || w.secondarySect === sample.sect)) {
          shop3Hits += 1;
        }
      }
    }

    const totalTrials = singleWickSamples.length * trialsPerSect;
    const shop2Rate = shop2Hits / totalTrials;
    const neutralRate = shop2NeutralHits / totalTrials;
    const shop3Rate = shop3Hits / totalTrials;

    // Shop 2 自然同门 2-共鸣率落在 ~45%-65% 健康桥接区间，显著高于无芯中性与第 3 夜 1.35× 常规亲和
    expect(shop2Rate).toBeGreaterThanOrEqual(0.45);
    expect(shop2Rate).toBeLessThanOrEqual(0.65);
    expect(shop2Rate).toBeGreaterThan(neutralRate + 0.14);
    expect(shop2Rate).toBeGreaterThan(shop3Rate + 0.08);
  });

  it('deriveWickSynergyTag 精准修正误标：双响/余烬/朱砂炉/烙印/青瓷脆/断弦/空壳灯全量纯中文无误导', () => {
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_double_echo!)).toBe('推两对/葫芦');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_remnant_ember!)).toBe('烬焰增幅');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_cinnabar_furnace!)).toBe('烬焰增幅');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_scorch_seal!)).toBe('朱砂蜡封');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_celadon_glaze!)).toBe('琉璃蜡封');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_snapped_string!)).toBe('清手爆发');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_hollow_lantern!)).toBe('空槽独立');
  });

  it('previewWickPurchaseResonance 绝不覆写灯芯本体说明，且 computeFirstShopGuidance 过滤零触发蜡封灯芯', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);

    // 1. 激活 2 霜共鸣时：detailNote 同时保留灯芯本体 description 与共鸣激活说明
    const oneFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    };
    const frozenSleeve = WICKS_BY_ID.wick_frozen_sleeve!;
    const unlock2Frost = previewWickPurchaseResonance(oneFrostPlayer, {
      wickId: frozenSleeve.id,
      name: frozenSleeve.name,
      sect: frozenSleeve.sect,
      isTwin: false,
    });
    expect(unlock2Frost.unlockedTiers).toHaveLength(1);
    expect(unlock2Frost.detailNote).toContain(frozenSleeve.description);
    expect(unlock2Frost.detailNote).toContain('2霜 · 凝露封街');

    // 2. 夜市商灯（85折）：detailNote 同时保留本体 description 与即时折扣说明
    const peddler = WICKS_BY_ID.wick_night_peddler!;
    const peddlerPreview = previewWickPurchaseResonance(base, {
      wickId: peddler.id,
      name: peddler.name,
      sect: peddler.sect,
      isTwin: false,
    });
    expect(peddlerPreview.detailNote).toContain(peddler.description);
    expect(peddlerPreview.detailNote).toContain('购后本夜剩余货架立刻享 85 折');

    // 3. computeFirstShopGuidance 纵深防御：即使货架被注入零触发烙印/青瓷脆，也不会被标为「荐 · 首选灯芯」
    const n1Player: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 60,
      wicks: [],
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    const rawShop = openNightShop(1, n1Player, [], new SeededRng('n1-dead-seal-guard'));
    const scorchDef = WICKS_BY_ID.wick_scorch_seal!;
    const celadonDef = WICKS_BY_ID.wick_celadon_glaze!;
    const injectedShop: ShopState = {
      ...rawShop,
      slots: rawShop.slots.map((s, idx) => {
        if (idx === 2) {
          return {
            slotIndex: 2,
            category: 'wick' as const,
            id: scorchDef.id,
            wickId: scorchDef.id,
            sect: scorchDef.sect,
            rarity: scorchDef.rarity,
            isTwin: false,
            synergyTag: deriveWickSynergyTag(scorchDef),
            name: scorchDef.name,
            basePrice: scorchDef.price,
            price: scorchDef.price,
            locked: false,
            sold: false,
            shortEffect: scorchDef.shortEffect,
          };
        }
        if (idx === 3) {
          return {
            slotIndex: 3,
            category: 'wick' as const,
            id: celadonDef.id,
            wickId: celadonDef.id,
            sect: celadonDef.sect,
            rarity: celadonDef.rarity,
            isTwin: false,
            synergyTag: deriveWickSynergyTag(celadonDef),
            name: celadonDef.name,
            basePrice: celadonDef.price,
            price: celadonDef.price,
            locked: false,
            sold: false,
            shortEffect: celadonDef.shortEffect,
          };
        }
        return s;
      }),
    };
    const gNoSeal = computeFirstShopGuidance(injectedShop, n1Player)!;
    expect(gNoSeal.recommendedSlotIndices).not.toContain(2);
    expect(gNoSeal.recommendedSlotIndices).not.toContain(3);

    // 牌组含朱砂蜡封后：仅推荐槽 2（烙印），槽 3（青瓷脆）仍不推荐
    const withCinnabarPlayer: ShopPlayerSnapshot = {
      ...n1Player,
      deck: n1Player.deck.map((c, idx) => (idx === 0 ? { ...c, seal: 'cinnabar' as const } : c)),
    };
    const gWithCinnabar = computeFirstShopGuidance(injectedShop, withCinnabarPlayer)!;
    expect(gWithCinnabar.stage).toBe('buy_wick');
    expect(gWithCinnabar.recommendedSlotIndices).toEqual([2]);
    expect(gWithCinnabar.recommendedBadgeBySlot[2]).toBe('荐 · 首选灯芯');
  });

  it('ShopUI 清晰度增强：灯芯短效悬停展示完整 description、首夜指引期中栏挂 is-n1-deferred、右栏诀谱格挂牌型数值与说明 title', () => {
    type Listener = (ev: Record<string, unknown>) => void;
    class ClarityMockEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: ClarityMockEl[] = [];
      ownerDocument: ClarityMockDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: ClarityMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: ClarityMockEl): ClarityMockEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: ClarityMockEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: ClarityMockEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): ClarityMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): ClarityMockEl[] {
        const out: ClarityMockEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
    }
    class ClarityMockDoc {
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      };
      head: ClarityMockEl;
      private byId = new Map<string, ClarityMockEl>();
      constructor() {
        this.head = new ClarityMockEl(this, 'head');
      }
      getElementById(id: string): ClarityMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ClarityMockEl {
        const el = new ClarityMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const base = createInitialShopPlayer('lantern_bearer', 60);
    const n1Player: ShopPlayerSnapshot = {
      ...base,
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      manualLevels: { ...base.manualLevels, two_pair: 2 },
    };
    const n1Shop = openNightShop(1, n1Player, [], new SeededRng('shop-ui-clarity-n1'), {
      wickPoolMode: 'full',
    });

    const doc = new ClarityMockDoc();
    const root = new ClarityMockEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(n1Shop, n1Player, { showFirstShopGuide: true });

      // 1. 左栏灯芯卡片 effectEl.title 展示完整 description
      const firstWickSlot = n1Shop.slots[2] as WickShelfItem;
      const shelfCards = root.findAllByClass('iw-shelf-card');
      const wickEffectEl = shelfCards[2]!.findByClass('iw-shelf-effect')!;
      expect(wickEffectEl.title).toBe(WICKS_BY_ID[firstWickSlot.wickId]!.description);

      // 2. 首夜未完成指引期间，中栏 .iw-deck-services 挂 is-n1-deferred；点击收起后立刻移除
      const deckServices = root.findByClass('iw-deck-services')!;
      expect(deckServices.classList.contains('is-n1-deferred')).toBe(true);

      // 3. 右栏诀谱格挂完整 title（含牌型名、等级、实时筹码×倍率×牌型威能与基分、牌型说明）
      const manualCells = root.findAllByClass('iw-manual-cell');
      const twoPairCell = manualCells.find((el) => el.dataset.handType === 'two_pair')!;
      const twoPairMeta = HAND_BASE_STATS.two_pair;
      const twoPairChips = twoPairMeta.baseChips + twoPairMeta.chipsPerLevel;
      const twoPairMult = twoPairMeta.baseMult + twoPairMeta.multPerLevel;
      const twoPairBaseScore = Math.round(twoPairChips * Math.max(1, twoPairMult * twoPairMeta.handPowerMult));
      expect(twoPairCell.title).toBe(
        `两对 Lv.2 · 基础 ${twoPairChips}筹 × ${twoPairMult}倍 × ${twoPairMeta.handPowerMult}威能（基分 ${twoPairBaseScore}） ｜ ${twoPairMeta.description}`,
      );
      const fullHouseCell = manualCells.find((el) => el.dataset.handType === 'full_house')!;
      const fullHouseMeta = HAND_BASE_STATS.full_house;
      const fullHouseBaseScore = Math.round(
        fullHouseMeta.baseChips * Math.max(1, fullHouseMeta.baseMult * fullHouseMeta.handPowerMult),
      );
      expect(fullHouseCell.title).toBe(
        `葫芦 Lv.1 · 基础 ${fullHouseMeta.baseChips}筹 × ${fullHouseMeta.baseMult}倍 × ${fullHouseMeta.handPowerMult}威能（基分 ${fullHouseBaseScore}） ｜ ${fullHouseMeta.description}`,
      );

      // 点击「收起 ×」后 is-n1-deferred 移除
      root.findByClass('iw-shop-guide-dismiss')!.click();
      expect(root.findByClass('iw-deck-services')!.classList.contains('is-n1-deferred')).toBe(false);

      // 第 2 夜不挂 is-n1-deferred
      const n2Shop = openNightShop(2, n1Player, [], new SeededRng('shop-ui-clarity-n2'), {
        wickPoolMode: 'full',
      });
      ui.update(n2Shop, n1Player);
      expect(root.findByClass('iw-deck-services')!.classList.contains('is-n1-deferred')).toBe(false);
    } finally {
      ui.destroy();
    }
  });
});

describe('[BAL-CARDS-03] 单牌型诀谱上限 MAX_MANUAL_LEVEL = 15 与满级自动转推副牌型', () => {
  function makeAllManualLevels(lv: number, overrides?: Partial<ManualLevelMap>): ManualLevelMap {
    const out = {} as Record<HandType, number>;
    for (const ht of HAND_TYPES_ASCENDING) {
      out[ht] = lv;
    }
    if (overrides) {
      for (const [k, v] of Object.entries(overrides)) {
        if (v !== undefined) {
          out[k as HandType] = v;
        }
      }
    }
    return out as ManualLevelMap;
  }

  function injectManualSlot(state: ShopState, packId: string): ShopState {
    const def = MANUAL_PACKS_BY_ID[packId]!;
    const slot: ManualShelfItem = {
      slotIndex: 7,
      category: 'manual',
      id: def.id === 'manual_standard' ? 'shop_manual_pack' : def.id,
      packId: def.id,
      packKind: def.kind,
      rarity: def.rarity,
      levelsPerPick: def.levelsPerPick,
      synergyTag: def.synergyTag,
      handType: 'flush',
      manualName: def.name,
      name: def.name,
      basePrice: def.price,
      price: def.price,
      locked: false,
      sold: false,
      offerCount: def.offerCount,
      pickCount: def.pickCount,
      shortEffect: def.shortEffect,
    };
    const slots = state.slots.slice();
    slots[7] = slot;
    return { ...state, slots };
  }

  it('flush 满 Lv.15 时连开 30 次各类秘籍包绝不再出现 flush，且自动转推副牌型', () => {
    expect(MAX_MANUAL_LEVEL).toBe(15);
    const base = createInitialShopPlayer('frost_wanderer', 5000);
    const frostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_broken_bridge_snow', sect: 'frost', stacks: 0 },
        { id: 'wick_frost_mirror', sect: 'frost', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        flush: 15,
        straight: 6,
      },
    };
    const packIds = [
      'manual_standard',
      'manual_sect_codex',
      'manual_high_hand',
      'manual_double_scroll',
      'manual_grandmaster_tome',
    ] as const;

    for (const packId of packIds) {
      let secondaryRedirectHits = 0;
      const baseShop = injectManualSlot(
        openNightShop(12, frostPlayer, [], new SeededRng(`bal03-init-${packId}`)),
        packId,
      );
      for (let i = 0; i < 30; i++) {
        const res = buyShelfItem(baseShop, frostPlayer, 7, new SeededRng(`bal03-roll-${packId}-${i}`));
        expect(res.ok).toBe(true);
        if (!res.ok) continue;
        const pending = res.state.pendingManualPack!;
        expect(pending.choices).not.toContain('flush');
        expect(new Set(pending.choices).size).toBe(pending.choices.length);
        expect(pending.choices.length).toBe(MANUAL_PACKS_BY_ID[packId]!.offerCount);
        if (pending.choices.includes('straight') || pending.choices.includes('straight_flush')) {
          secondaryRedirectHits += 1;
        }
      }
      // 亲和保底自动转推未满级副牌型（straight 最高未满级 / straight_flush 冰霜亲和）
      expect(secondaryRedirectHits).toBe(30);
    }
  });

  it('满级排除后仍优先满足 highHandOnly 与 excludeHighCardUnlessBuild，绝不塞回 Lv.15 牌型', () => {
    const base = createInitialShopPlayer('lantern_bearer', 5000);
    // 1. highHandOnly（3 选 1）仅剩 2 个未满级大牌（flush / straight），其余 5 个大牌均 Lv.15
    const highPartialPlayer: ShopPlayerSnapshot = {
      ...base,
      manualLevels: makeAllManualLevels(15, {
        flush: 8,
        straight: 4,
        high_card: 1,
        pair: 1,
        two_pair: 1,
      }),
    };
    const highShop = injectManualSlot(
      openNightShop(12, highPartialPlayer, [], new SeededRng('bal03-high-init')),
      'manual_high_hand',
    );
    for (let i = 0; i < 20; i++) {
      const res = buyShelfItem(highShop, highPartialPlayer, 7, new SeededRng(`bal03-high-${i}`));
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      const choices = res.state.pendingManualPack!.choices;
      expect(choices).toHaveLength(3);
      expect(choices).toContain('flush');
      expect(choices).toContain('straight');
      for (const ht of choices) {
        expect(highPartialPlayer.manualLevels[ht]).toBeLessThan(15);
      }
    }

    // 2. excludeHighCardUnlessBuild（4 选 2）仅剩 2 个非散牌未满级 + high_card 未满级
    const exHighCardPlayer: ShopPlayerSnapshot = {
      ...base,
      manualLevels: makeAllManualLevels(15, {
        pair: 3,
        two_pair: 5,
        high_card: 1,
      }),
    };
    const gmShop = injectManualSlot(
      openNightShop(12, exHighCardPlayer, [], new SeededRng('bal03-gm-init')),
      'manual_grandmaster_tome',
    );
    const gmRes = buyShelfItem(gmShop, exHighCardPlayer, 7, new SeededRng('bal03-gm-1'));
    expect(gmRes.ok).toBe(true);
    if (gmRes.ok) {
      const pending = gmRes.state.pendingManualPack!;
      expect(pending.choices).toHaveLength(3);
      expect(new Set(pending.choices)).toEqual(new Set(['pair', 'two_pair', 'high_card']));
      expect(pending.remainingPicks).toBe(2);
    }
  });

  it('flush: 14 选 +2 级 manual_high_hand 精准夹取至 Lv.15，且已满 Lv.15 禁止升级', () => {
    const base = createInitialShopPlayer('frost_wanderer', 500);
    const lv14Player: ShopPlayerSnapshot = {
      ...base,
      manualLevels: { ...base.manualLevels, flush: 14 },
    };
    const shop = openNightShop(10, lv14Player, [], new SeededRng('bal03-cap-14'));
    const pendingState: ShopState = {
      ...shop,
      pendingManualPack: {
        slotIndex: 7,
        choices: ['flush', 'straight', 'full_house'],
        remainingPicks: 1,
        levelsPerPick: 2,
        packId: 'manual_high_hand',
        packName: '大牌秘典',
      },
    };
    const picked = pickManualFromPack(pendingState, lv14Player, 0);
    expect(picked.ok).toBe(true);
    if (picked.ok) {
      expect(picked.handType).toBe('flush');
      expect(picked.newLevel).toBe(15);
      expect(picked.player.manualLevels.flush).toBe(15);
      expect(picked.state.pendingManualPack).toBeNull();
    }

    // 人为构造含已满 Lv.15 的 pendingManualPack 时拒绝升级且不空耗选择
    const lv15Player: ShopPlayerSnapshot = {
      ...base,
      manualLevels: { ...base.manualLevels, flush: 15 },
    };
    const blockedState: ShopState = {
      ...shop,
      pendingManualPack: {
        slotIndex: 7,
        choices: ['flush', 'straight'],
        remainingPicks: 1,
        levelsPerPick: 2,
        packId: 'manual_high_hand',
        packName: '大牌秘典',
      },
    };
    const blocked = pickManualFromPack(blockedState, lv15Player, 0);
    expect(blocked.ok).toBe(false);
    expect(blocked.player.manualLevels.flush).toBe(15);
    expect(blocked.state.pendingManualPack?.remainingPicks).toBe(1);
    expect(blocked.state.pendingManualPack?.choices).toEqual(['flush', 'straight']);
  });

  it('仅剩 1 本未满级时开 manual_grandmaster_tome（4 选 2）安全收敛为 1 选 1', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const oneLeftPlayer: ShopPlayerSnapshot = {
      ...base,
      manualLevels: makeAllManualLevels(15, { two_pair: 14 }),
    };
    const shop = injectManualSlot(
      openNightShop(12, oneLeftPlayer, [], new SeededRng('bal03-one-left')),
      'manual_grandmaster_tome',
    );
    const bought = buyShelfItem(shop, oneLeftPlayer, 7, new SeededRng('bal03-one-left-buy'));
    expect(bought.ok).toBe(true);
    if (bought.ok) {
      const pending = bought.state.pendingManualPack!;
      expect(pending.choices).toEqual(['two_pair']);
      expect(pending.remainingPicks).toBe(1);
      expect(pending.levelsPerPick).toBe(2);

      const picked = pickManualFromPack(bought.state, bought.player, 0);
      expect(picked.ok).toBe(true);
      if (picked.ok) {
        expect(picked.newLevel).toBe(15);
        expect(picked.player.manualLevels.two_pair).toBe(15);
        expect(picked.state.pendingManualPack).toBeNull();
      }
    }

    // [Q3-P1-1] 其余 9 牌型全满 Lv.15（含 three_of_a_kind/four_of_a_kind=15）时，five_of_a_kind 已永久继承满级 Lv.15，拒绝扣费开包
    const onlyFiveLeft: ShopPlayerSnapshot = {
      ...base,
      manualLevels: makeAllManualLevels(15, { five_of_a_kind: 1 }),
    };
    const n5Shop = injectManualSlot(
      openNightShop(5, onlyFiveLeft, [], new SeededRng('bal03-five-left')),
      'manual_grandmaster_tome',
    );
    const n5Bought = buyShelfItem(n5Shop, onlyFiveLeft, 7, new SeededRng('bal03-five-left-buy'));
    expect(n5Bought.ok).toBe(false);
    if (!n5Bought.ok) {
      expect(n5Bought.error).toBe('INVALID_PACK_CHOICE');
      expect(n5Bought.reason).toBe('全部诀谱已满 Lv.15');
    }
    expect(n5Bought.player.inkDrops).toBe(onlyFiveLeft.inkDrops);
    expect(n5Bought.state.pendingManualPack).toBeNull();
  });

  it('全 10 牌型均 Lv.15 时 buyShelfItem 拒绝扣费并返回明确中文原因', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const allMaxPlayer: ShopPlayerSnapshot = {
      ...base,
      manualLevels: makeAllManualLevels(15),
    };
    const shop = injectManualSlot(
      openNightShop(12, allMaxPlayer, [], new SeededRng('bal03-all-max')),
      'manual_grandmaster_tome',
    );
    const res = buyShelfItem(shop, allMaxPlayer, 7, new SeededRng('bal03-all-max-buy'));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('全部诀谱已满 Lv.15');
    }
    expect(res.player.inkDrops).toBe(500);
    expect(res.state.slots[7]!.sold).toBe(false);
    expect(res.state.pendingManualPack).toBeNull();

    // [RT8-P2-2] 全 10 满级且墨滴不足时，buyShelfItem 仍优先返回「全部诀谱已满 Lv.15」而非 INSUFFICIENT_INK
    const brokeAllMaxPlayer = { ...allMaxPlayer, inkDrops: 0 };
    const brokeRes = buyShelfItem(shop, brokeAllMaxPlayer, 7, new SeededRng('bal03-all-max-broke'));
    expect(brokeRes.ok).toBe(false);
    if (!brokeRes.ok) {
      expect(brokeRes.error).toBe('INVALID_PACK_CHOICE');
      expect(brokeRes.reason).toBe('全部诀谱已满 Lv.15');
    }
    expect(brokeRes.player.inkDrops).toBe(0);
    expect(brokeRes.state.pendingManualPack).toBeNull();
  });

  it('[BAL-CARDS-03][RT8-P2-1] 分层补齐时亲和权重基于合并候选池，primary 无亲和时不误烧 remainingAffinity', () => {
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const stratPlayer = {
      ...base,
      wicks: [],
      manualLevels: {
        high_card: 1,
        pair: 5,
        two_pair: 1,
        three_of_a_kind: 15,
        straight: 15,
        flush: 3,
        full_house: 1,
        four_of_a_kind: 15,
        straight_flush: 15,
        five_of_a_kind: 15,
      },
    };
    for (let i = 0; i < 30; i++) {
      const shop = injectManualSlot(
        openNightShop(10, stratPlayer, [], new SeededRng(`rt8-p2-1-shop-${i}`)),
        'manual_high_hand',
      );
      const res = buyShelfItem(shop, stratPlayer, 7, new SeededRng(`rt8-p2-1-buy-${i}`));
      expect(res.ok).toBe(true);
      const choices = res.state.pendingManualPack!.choices;
      expect(choices).toHaveLength(3);
      expect(choices).toContain('flush');
      expect(choices).toContain('full_house');
      // 合并候选池最高级为 pair(Lv.5)，primaryPool 不应误消耗保底亲和，100% 保底命中 pair
      expect(choices).toContain('pair');
    }
  });

  it('[Q3-P1-1] 同源继承永久满级（flush/three_of_a_kind=15）自动排除子牌型，且 7 非子牌型满级即拦截买包', () => {
    const base = createInitialShopPlayer('frost_wanderer', 5000);

    // 1. 霜门 flush=15、straight_flush 自身 Lv.1（但永久继承 Lv.15）：买大牌秘典 30 次绝不塞入 flush 或 straight_flush
    const frostInheritedMax: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        flush: 15,
        straight_flush: 1,
        full_house: 5,
      },
    };
    const frostShop = injectManualSlot(
      openNightShop(12, frostInheritedMax, [], new SeededRng('q3-p1-1-frost-shop')),
      'manual_high_hand',
    );
    for (let i = 0; i < 30; i++) {
      const res = buyShelfItem(frostShop, frostInheritedMax, 7, new SeededRng(`q3-p1-1-frost-${i}`));
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      const choices = res.state.pendingManualPack!.choices;
      expect(choices).not.toContain('flush');
      expect(choices).not.toContain('straight_flush');
    }

    // 2. 影门 three_of_a_kind=15、four_of_a_kind/five_of_a_kind 自身 Lv.1（均永久继承 Lv.15）：绝不塞入三/四/五条
    const shadowInheritedMax: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        three_of_a_kind: 15,
        four_of_a_kind: 1,
        five_of_a_kind: 1,
        full_house: 5,
      },
    };
    const shadowShop = injectManualSlot(
      openNightShop(12, shadowInheritedMax, [], new SeededRng('q3-p1-1-shadow-shop')),
      'manual_high_hand',
    );
    for (let i = 0; i < 30; i++) {
      const res = buyShelfItem(shadowShop, shadowInheritedMax, 7, new SeededRng(`q3-p1-1-shadow-${i}`));
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      const choices = res.state.pendingManualPack!.choices;
      expect(choices).not.toContain('three_of_a_kind');
      expect(choices).not.toContain('four_of_a_kind');
      expect(choices).not.toContain('five_of_a_kind');
    }

    // 3. 7 本非子牌型全满 Lv.15、仅余 3 本已永久继承满级 Lv.15 的子牌型：buyShelfItem 必须直接拒绝扣费
    const sevenParentsMaxed: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 500,
      manualLevels: {
        high_card: 15,
        pair: 15,
        two_pair: 15,
        three_of_a_kind: 15,
        flush: 15,
        straight: 15,
        full_house: 15,
        four_of_a_kind: 1,
        straight_flush: 1,
        five_of_a_kind: 1,
      },
    };
    const blockedShop = injectManualSlot(
      openNightShop(12, sevenParentsMaxed, [], new SeededRng('q3-p1-1-all7-shop')),
      'manual_high_hand',
    );
    const blockedRes = buyShelfItem(blockedShop, sevenParentsMaxed, 7, new SeededRng('q3-p1-1-all7-buy'));
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) {
      expect(blockedRes.error).toBe('INVALID_PACK_CHOICE');
      expect(blockedRes.reason).toBe('全部诀谱已满 Lv.15');
    }
    expect(blockedRes.player.inkDrops).toBe(500);
    expect(blockedRes.state.slots[7]!.sold).toBe(false);
    expect(blockedRes.state.pendingManualPack).toBeNull();
  });
});
