import { describe, expect, it } from 'vitest';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyIncinerateCard,
  buyShelfItem,
  canLeaveShop,
  computeNightInterest,
  createInitialShopPlayer,
  getAddCardPrice,
  getApplySealPrice,
  getCurrentRerollPrice,
  getIncineratePrice,
  getWeaponSellRefund,
  openNightShop,
  pickCardFromPack,
  reorderWicks,
  rerollShop,
  sellWeapon,
  sellWick,
  sellWickInShop,
  settleNightEndEconomy,
  SHELF_SLOT_CATEGORIES,
  skipCardPack,
  syncShopPriceMult,
  toggleLockSlot,
  tryAddOrMergeWeapon,
} from '../../src/sim/shop';
import type { ShopPlayerSnapshot, ShopState, WeaponShelfItem, WickShelfItem } from '../../src/sim/shop';
import type { WeaponInstance, WickState } from '../../src/sim/contracts';
import { DECK_SERVICE_PRICING, DUAL_SECT_SHOP_CONFIG, SHOP_SHELF_CONFIG } from '../../src/data/shop';
import { PLAYER_STAT_BOUNDS } from '../../src/data/walkers';
import { DUAL_SECT_WICKS, M1_WICKS, WICKS_BY_ID } from '../../src/data/wicks';
import { SeededRng } from '../../src/sim/core/rng';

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

    // 买诀谱槽 7：对应牌型等级从 1 升至 2
    const manualSlot = boughtItem.state.slots[7]!;
    expect(manualSlot.category).toBe('manual');
    const boughtManual = buyShelfItem(boughtItem.state, boughtItem.player, 7, rng);
    expect(boughtManual.ok).toBe(true);
    if (!boughtManual.ok || manualSlot.category !== 'manual') return;
    expect(boughtManual.player.manualLevels[manualSlot.handType]).toBe(2);

    // 买符牌包槽 6 -> 进入 pendingCardPack (3 选 1)
    const boughtPack = buyShelfItem(boughtManual.state, boughtManual.player, 6, rng);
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
      inkAfter: 104,
    });

    // 无面伶持有 100 墨滴：先流失 ceil(100 * 0.03) = 3 -> 剩 97 -> 计息 floor(97 / 25) = 3 -> 结余 100
    const facelessSettle = settleNightEndEconomy(100, 3, 'faceless_actor');
    expect(facelessSettle).toEqual({
      night: 3,
      inkBefore: 100,
      walkerInkLoss: 3,
      interestEarned: 3,
      inkAfter: 100,
    });

    // 防低存款逃税：无面伶持有 10 墨滴（<= 33）仍至少扣 1 墨滴；0 墨滴扣 0
    expect(settleNightEndEconomy(10, 3, 'faceless_actor')).toEqual({
      night: 3,
      inkBefore: 10,
      walkerInkLoss: 1,
      interestEarned: 0,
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
