import { describe, expect, it } from 'vitest';
import {
  countTwinWicks,
  createCardEngine,
  DEFAULT_OPENING_DRAW_COUNT,
  removeCardsFromDeck,
} from '../../src/sim/cards';
import {
  buyApplyWaxSeal,
  buyIncinerateCard,
  buyShelfItem,
  canLeaveShop,
  getCurrentRerollPrice,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  sellWick,
  settleNightEndEconomy,
  toggleLockSlot,
} from '../../src/sim/shop';
import type { ShopPlayerSnapshot, ShopShelfItem, ShopState } from '../../src/sim/shop';
import {
  createDefaultMetaSave,
  createMemoryStorage,
  createRunSessionSetup,
  finalizeRunWithMeta,
  getMaxSelectableLampTier,
  loadMetaSave,
} from '../../src/sim/meta';
import type { RunSummaryInput } from '../../src/sim/meta';
import type { CardCastContext, WickState } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core/rng';
import { HAND_BASE_STATS } from '../../src/data/hands';
import { SECTS } from '../../src/data/sects';
import { WICKS_BY_ID } from '../../src/data/wicks';

/** 在手牌中快速挑选一对同点数牌，若无则打最高点数单张 */
function pickSimplePlayableIndices(hand: readonly { readonly rank: number }[]): number[] {
  const byRank = new Map<number, number[]>();
  for (let i = 0; i < hand.length; i++) {
    const r = hand[i]!.rank;
    const list = byRank.get(r) ?? [];
    list.push(i);
    byRank.set(r, list);
  }
  for (let r = 10; r >= 1; r--) {
    const list = byRank.get(r);
    if (list && list.length >= 2) {
      return list.slice(0, Math.min(4, list.length));
    }
  }
  let best = 0;
  for (let i = 1; i < hand.length; i++) {
    if (hand[i]!.rank > hand[best]!.rank) best = i;
  }
  return [best];
}

/** 运行一次完整的 20 夜端到端确定性局（牌局 + 夜市 + 局外持久化） */
function simulateFull20NightStandardRun(seed: string) {
  const storage = createMemoryStorage();
  const initialSave = createDefaultMetaSave('2026-11-27T00:00:00.000Z');
  const setup = createRunSessionSetup({
    walkerId: 'lantern_bearer',
    lampTier: 1,
    seed,
    save: initialSave,
    wickPoolMode: 'full',
  });

  const rng = new SeededRng(setup.runSeed);
  let player: ShopPlayerSnapshot = {
    ...setup.initialPlayer,
    // 起手配备 1 把 T1 笔锋 + 2 个事件闭环灯芯（夜行 + 拾遗），完整演练战斗事件与成长层数
    weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    wicks: [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ],
  };

  const engine = createCardEngine({
    deck: player.deck,
    rng,
    walkerId: setup.walkerId,
    openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
    handStatsTable: HAND_BASE_STATS,
    wickCatalog: WICKS_BY_ID,
    sectCatalog: SECTS,
  });
  engine.setEquippedWicks(player.wicks);

  let totalKills = 0;
  let totalCardsCast = 0;
  let totalEmberPrimaryCasts = 0;
  let totalFusions = 0;
  let totalCardsBurned = 0;
  let totalCrits = 0;
  let highestSingleScore = 0;
  let weaponMergedToT2 = false;
  let lockedCarryoverVerified = false;
  let packOpenedAndPicked = false;
  let wickReordered = false;

  let carriedLockedSlots: readonly ShopShelfItem[] = [];
  let expectedCarriedSlotId: string | null = null;

  for (let night = 1; night <= 20; night++) {
    // 1. 夜晚开始（按定稿常量发 DEFAULT_OPENING_DRAW_COUNT = 5 张起手牌）
    const startRes = engine.startNight(night, player.walkerId, rng, {
      deck: player.deck,
      handLimit: player.stats.handLimit,
      openingDrawCount: DEFAULT_OPENING_DRAW_COUNT,
    });
    expect(startRes.drawn).toHaveLength(DEFAULT_OPENING_DRAW_COUNT);
    expect(engine.getHand()).toHaveLength(DEFAULT_OPENING_DRAW_COUNT);

    // 2. 战斗阶段：推进实时计时器 + 预览/施放 + 战斗事件闭环（冲刺/击杀/暴击）
    let castsThisNight = 0;
    for (let step = 0; step < 36; step++) {
      // 每夜第 3 步触发一次冲刺 -> 驱动夜行摸 1 张牌
      if (step === 3) {
        const dashEv = engine.onCombatEvent(
          { type: 'player_dashed', tick: step, x: 0, y: 0, dirX: 1, dirY: 0 },
          player.stats.handLimit,
          rng,
        );
        expect(dashEv.wickTriggers).toContainEqual({
          wickId: 'wick_night_walker',
          trigger: 'on_dash',
        });
        totalCardsBurned += dashEv.burnedOut.length;
      }

      // 每夜模拟 3 次击杀（20 夜累计 60 杀 -> 必触发拾遗 50 杀 stacks +1）
      if (step < 3) {
        totalKills += 1;
        const killEv = engine.onCombatEvent(
          {
            type: 'enemy_killed',
            tick: night * 100 + step,
            enemyId: totalKills,
            kind: 'ink_spirit',
            x: 0,
            y: 0,
            elite: false,
          },
          player.stats.handLimit,
          rng,
        );
        player = { ...player, wicks: killEv.updatedWickStacks };
      }

      // 尝试施放（预览必须与正式 cast 筹码/倍率一致）
      if (engine.getCastCooldownRemaining() <= 0 && engine.getHand().length >= 2) {
        const indices = pickSimplePlayableIndices(engine.getHand());
        const castCtx: CardCastContext = {
          night,
          inkDrops: player.inkDrops,
          killsThisRun: totalKills,
          walkerId: player.walkerId,
          wicks: player.wicks,
          manualLevels: player.manualLevels,
          frozenTargetCount: 0,
        };
        const preview = engine.preview(indices, castCtx);
        expect(preview).not.toBeNull();

        const breakdown = engine.cast(indices, castCtx, rng);
        expect(breakdown).not.toBeNull();
        expect(breakdown!.finalScore).toBe(preview!.finalScore);
        expect(Number.isFinite(breakdown!.finalScore)).toBe(true);

        castsThisNight += 1;
        totalCardsCast += 1;
        if (breakdown!.primaryElement === 'ember') totalEmberPrimaryCasts += 1;
        if (breakdown!.fusionType !== null) totalFusions += 1;
        if (breakdown!.finalScore > highestSingleScore) {
          highestSingleScore = breakdown!.finalScore;
        }

        // 单一责任人契约：由调用方统一执行 bonusDrawCount 追摸
        if (breakdown!.bonusDrawCount > 0) {
          const follow = engine.drawCards(breakdown!.bonusDrawCount, player.stats.handLimit, rng);
          totalCardsBurned += follow.burnedOut.length;
        }

        // 模拟一次法术暴击事件 -> 触发影随判定
        totalCrits += 1;
        engine.onCombatEvent(
          {
            type: 'damage_dealt',
            tick: night * 100 + step,
            enemyId: 1,
            x: 0,
            y: 0,
            amount: breakdown!.finalScore,
            crit: true,
            element: breakdown!.primaryElement,
            isSpell: true,
          },
          player.stats.handLimit,
          rng,
        );
      }

      const tickRes = engine.tick(0.5, player.stats.drawSpeed, player.stats.handLimit, rng);
      if (tickRes.burnedOut) {
        totalCardsBurned += 1;
      }
    }
    expect(castsThisNight).toBeGreaterThanOrEqual(3);

    // 同步本夜碎裂的琉璃牌出主牌组，并同步内部成长灯芯层数
    const shatteredIds = engine.getDestroyedPile().map((c) => c.id);
    if (shatteredIds.length > 0) {
      player = { ...player, deck: removeCardsFromDeck(player.deck, shatteredIds) };
    }
    player = { ...player, wicks: engine.getEquippedWicks() };

    // 3. 夜末经济结算（模拟本夜掉落墨滴 + 利息结算）
    const nightDropInk = 30 + night * 3;
    const settlement = settleNightEndEconomy(
      player.inkDrops + nightDropInk,
      night,
      player.walkerId,
    );
    player = { ...player, inkDrops: settlement.inkAfter };

    // 4. 夜市阶段（前 19 夜进入夜市消费，第 20 夜直接结算通关）
    if (night < 20) {
      let shop = openNightShop(night, player, carriedLockedSlots, rng, setup.shopConfig);
      expect(shop.slots).toHaveLength(8);

      // 第 2 夜校验第 1 夜锁定的诀谱成功跨夜带入槽 7
      if (night === 2 && expectedCarriedSlotId !== null) {
        expect(shop.slots[7]!.id).toBe(expectedCarriedSlotId);
        expect(shop.slots[7]!.locked).toBe(false);
        lockedCarryoverVerified = true;
      }

      // 第 1 夜：放入 1 把 T1 笔锋测试合成升阶 T2，并锁定诀谱带到第 2 夜
      if (night === 1) {
        const patchedSlots = shop.slots.slice();
        patchedSlots[0] = {
          slotIndex: 0,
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
        const buyWeapon = buyShelfItem({ ...shop, slots: patchedSlots }, player, 0, rng, setup.shopConfig);
        expect(buyWeapon.ok).toBe(true);
        if (buyWeapon.ok) {
          expect(buyWeapon.mergedToTier).toBe(2);
          weaponMergedToT2 = true;
          shop = buyWeapon.state;
          player = buyWeapon.player;
        }
        shop = toggleLockSlot(shop, 7);
        expectedCarriedSlotId = shop.slots[7]!.id;
        carriedLockedSlots = shop.slots;
      } else {
        carriedLockedSlots = [];
      }

      // 第 2 夜：买秘籍卷轴（3 选 1 诀谱包）+ 封琉璃蜡封 + 焚化 1 张杂牌
      if (night === 2) {
        const buyManual = buyShelfItem(shop, player, 7, rng, setup.shopConfig);
        if (buyManual.ok) {
          expect(buyManual.state.pendingManualPack).not.toBeNull();
          expect(canLeaveShop(buyManual.state)).toBe(false);
          const pickedManual = pickManualFromPack(buyManual.state, buyManual.player, 0);
          expect(pickedManual.ok).toBe(true);
          if (pickedManual.ok) {
            expect(canLeaveShop(pickedManual.state)).toBe(true);
            shop = pickedManual.state;
            player = pickedManual.player;
          }
        }
        const sealRes = buyApplyWaxSeal(shop, player, player.deck[0]!.id, 'glaze', setup.shopConfig);
        expect(sealRes.ok).toBe(true);
        if (sealRes.ok) {
          shop = sealRes.state;
          player = sealRes.player;
        }
        const incRes = buyIncinerateCard(shop, player, player.deck[player.deck.length - 1]!.id, setup.shopConfig);
        expect(incRes.ok).toBe(true);
        if (incRes.ok) {
          shop = incRes.state;
          player = incRes.player;
        }
        // 同夜第 2 次焚化必被拦截
        const inc2 = buyIncinerateCard(shop, player, player.deck[player.deck.length - 1]!.id, setup.shopConfig);
        expect(inc2.ok).toBe(false);
      }

      // 第 3 夜：开启符牌包 3 选 1，校验 canLeaveShop === false -> 选牌后恢复 true
      if (night === 3) {
        const buyPack = buyShelfItem(shop, player, 6, rng, setup.shopConfig);
        expect(buyPack.ok).toBe(true);
        if (buyPack.ok) {
          expect(canLeaveShop(buyPack.state)).toBe(false);
          const picked = pickCardFromPack(buyPack.state, buyPack.player, 0);
          expect(picked.ok).toBe(true);
          if (picked.ok) {
            expect(canLeaveShop(picked.state)).toBe(true);
            shop = picked.state;
            player = picked.player;
            packOpenedAndPicked = true;
          }
        }
      }

      // 第 4–10 夜：逢有空位顺手买 1 个灯芯并在满 4+ 灯芯时拖拽重排
      if (night >= 4 && player.wicks.length < player.maxWickSlots) {
        const buyWick = buyShelfItem(shop, player, 2, rng, setup.shopConfig);
        if (buyWick.ok) {
          shop = buyWick.state;
          player = buyWick.player;
        }
      }
      if (!wickReordered && player.wicks.length >= 4) {
        const reordered = reorderWicks(player, player.wicks.length - 1, 0);
        expect(reordered.ok).toBe(true);
        if (reordered.ok) {
          player = reordered.player;
          wickReordered = true;
        }
      }

      // 不变量校验：5 槽上限、最多 2 并蒂、牌组不跌破最小下限
      expect(player.wicks.length).toBeLessThanOrEqual(5);
      expect(countTwinWicks(player.wicks, WICKS_BY_ID)).toBeLessThanOrEqual(2);
      expect(player.deck.length).toBeGreaterThanOrEqual(setup.minDeckSize);
      engine.setEquippedWicks(player.wicks);
    }
  }

  expect(weaponMergedToT2).toBe(true);
  expect(lockedCarryoverVerified).toBe(true);
  expect(packOpenedAndPicked).toBe(true);
  expect(wickReordered).toBe(true);
  // 验证拾遗 60 杀跨夜持久保留至少 1 层
  const gleaner = player.wicks.find((w) => w.id === 'wick_gleaner');
  expect(gleaner).toBeDefined();
  expect(gleaner!.stacks).toBeGreaterThanOrEqual(1);

  // 5. 局末局外结算与存档落盘
  const summary: RunSummaryInput = {
    walkerId: player.walkerId,
    lampTier: setup.lampTier,
    victory: true,
    nightReached: 20,
    nightsCleared: 20,
    bossDefeatedNights: [7, 14, 20],
    kills: totalKills,
    frozenEnemies: 20,
    cardsCast: totalCardsCast,
    emberPrimaryCasts: totalEmberPrimaryCasts,
    fusionsTriggered: totalFusions,
    maxThunderChain: 2,
    cardsBurned: totalCardsBurned,
    maxFrostHeldOnCast: 2,
    straightCasts: 0,
    critsTriggered: totalCrits,
    maxDistinctSectsOnNightWin: 2,
    highestSingleScore,
    finalInkDrops: player.inkDrops,
    remainingHpPct: 0.8,
  };

  const finalized = finalizeRunWithMeta(
    initialSave,
    summary,
    storage,
    '2026-11-27T01:00:00.000Z',
  );
  expect(finalized.savedToStorage).toBe(true);
  expect(finalized.newMaxClearedTier).toBe(1);
  expect(getMaxSelectableLampTier(finalized.save, 'lantern_bearer')).toBe(2);
  expect(finalized.newlyUnlockedAchievements).toEqual(
    expect.arrayContaining(['ach_survive_night_5', 'ach_defeat_night_7_boss', 'ach_clear_night_20']),
  );
  expect(finalized.newlyUnlockedWalkers).toEqual(
    expect.arrayContaining(['faceless_actor', 'gambler']),
  );
  expect(loadMetaSave(storage).data).toEqual(finalized.save);

  return {
    highestSingleScore,
    finalInk: player.inkDrops,
    deckSize: player.deck.length,
    gleanerStacks: gleaner!.stacks,
    save: finalized.save,
  };
}

describe('fullRunFlow — 20 夜端到端模拟、全 6 行者、灯阶 10 与每日挑战闭环', () => {
  it('完整 20 夜标准通关流程 100% 确定性复现（牌局 + 夜市 + 局外存档闭环）', () => {
    const r1 = simulateFull20NightStandardRun('e2e-20-night-seed');
    const r2 = simulateFull20NightStandardRun('e2e-20-night-seed');
    expect(r1).toEqual(r2);
    expect(r1.highestSingleScore).toBeGreaterThan(0);
  });

  it('覆盖全部 6 位行者核心机制（焚书生 / 寒江客 / 雷公徒 / 无面伶 / 赌客 / 提灯人）', () => {
    const save = createDefaultMetaSave();

    // 1. 提灯人：6 武器槽，100 HP，1.0 物价
    const bearer = createRunSessionSetup({ walkerId: 'lantern_bearer', save, seed: 'w-bearer' });
    expect(bearer.initialPlayer.maxWeaponSlots).toBe(6);
    expect(bearer.initialPlayer.stats.maxHp).toBe(100);

    // 2. 焚书生方案 A：初始最大生命 -15 (85 HP，后续加血不打折)、+8% 伤倍，烬牌成牌筹码翻倍 (×2) 在 CardEngine.cast 真实生效
    const burner = createRunSessionSetup({ walkerId: 'book_burner', save, seed: 'w-burner' });
    expect(burner.initialPlayer.stats.maxHp).toBe(85);
    expect(burner.initialPlayer.stats.damagePct).toBeCloseTo(1.08, 4);
    const burnerDeck = [{ id: 'e10', element: 'ember' as const, rank: 10, seal: 'none' as const }];
    const bRng = new SeededRng('burner-cast');
    const bEngine = createCardEngine({
      deck: burnerDeck,
      rng: bRng,
      walkerId: 'book_burner',
      handStatsTable: HAND_BASE_STATS,
    });
    bEngine.drawCards(1, 8, bRng);
    const bCast = bEngine.cast(
      [0],
      {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'book_burner',
        wicks: [],
        manualLevels: burner.initialPlayer.manualLevels,
        frozenTargetCount: 0,
      },
      bRng,
    );
    // high_card 基础 8 + 烬10 (+10) + 焚书生翻倍 (+10) = 28 筹码
    expect(bCast!.finalChips).toBe(28);

    // 3. 寒江客：移速 -10% (216)，openingDrawCount: 4 时起手实得 4 + 2 霜 = 6 张（至少 2 霜）
    const frost = createRunSessionSetup({ walkerId: 'frost_wanderer', save, seed: 'w-frost' });
    expect(frost.initialPlayer.stats.moveSpeed).toBe(216);
    const fRng = new SeededRng('frost-open');
    const fEngine = createCardEngine({ deck: frost.initialDeck, rng: fRng, walkerId: 'frost_wanderer' });
    const fStart = fEngine.startNight(1, 'frost_wanderer', fRng, { openingDrawCount: 4 });
    expect(fStart.drawn).toHaveLength(6);
    expect(fEngine.getHand().filter((c) => c.element === 'frost').length).toBeGreaterThanOrEqual(2);

    // 4. 雷公徒：4 武器槽硬上限，满槽禁买不同武器但允许同名 T1->T2 合成
    const thunder = createRunSessionSetup({ walkerId: 'thunder_disciple', save, seed: 'w-thunder' });
    expect(thunder.initialPlayer.maxWeaponSlots).toBe(4);
    const thunderFull: ShopPlayerSnapshot = {
      ...thunder.initialPlayer,
      inkDrops: 200,
      weapons: [
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const tRng = new SeededRng('t-shop');
    const tShopBase = openNightShop(1, thunderFull, [], tRng);
    const tSlots = tShopBase.slots.slice();
    tSlots[0] = {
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
    tSlots[1] = {
      slotIndex: 1,
      category: 'weapon',
      id: 'weapon_ink_bolt_t1',
      weaponId: 'ink_bolt',
      tier: 1,
      name: '墨弹',
      basePrice: 13,
      price: 13,
      locked: false,
      sold: false,
      shortEffect: '',
    };
    const tShop: ShopState = { ...tShopBase, slots: tSlots };
    const tFail = buyShelfItem(tShop, thunderFull, 0, tRng);
    expect(tFail.ok).toBe(false);
    if (!tFail.ok) expect(tFail.error).toBe('WEAPON_SLOTS_FULL');
    const tMerge = buyShelfItem(tShop, thunderFull, 1, tRng);
    expect(tMerge.ok).toBe(true);
    if (tMerge.ok) expect(tMerge.mergedToTier).toBe(2);

    // 5. 无面伶：影牌权重 ×2 + 夜末 3% 向上取整扣费（15 墨滴必扣 1 墨防逃税）
    const facelessLoss = settleNightEndEconomy(15, 2, 'faceless_actor');
    expect(facelessLoss.walkerInkLoss).toBe(1);
    expect(facelessLoss.inkAfter).toBe(14);
    const flRng = new SeededRng('faceless-e2e');
    let shadowDraws = 0;
    for (let i = 0; i < 400; i++) {
      const flEng = createCardEngine({ rng: flRng, walkerId: 'faceless_actor' });
      flEng.startNight(1, 'faceless_actor', flRng);
      if (flEng.drawCards(1, 8, flRng).drawn[0]!.element === 'shadow') shadowDraws += 1;
    }
    expect(shadowDraws / 400).toBeGreaterThan(0.32);

    // 6. 赌客：夜市 +15% 物价 + 临时灯芯卖出返还 0 墨防套现
    const gambler = createRunSessionSetup({ walkerId: 'gambler', save, seed: 'w-gambler' });
    const gShop = openNightShop(1, gambler.initialPlayer, [], new SeededRng('g-shop'));
    expect(gShop.priceMult).toBe(1.15);
    expect(getCurrentRerollPrice(gShop)).toBe(Math.round(4 * 1.15));
    const tempWick: WickState = { id: 'wick_remnant_ember', sect: 'ember', stacks: 0, temporary: true };
    const sellTemp = sellWick({ ...gambler.initialPlayer, wicks: [tempWick] }, 0);
    expect(sellTemp.ok).toBe(true);
    if (sellTemp.ok) expect(sellTemp.refund).toBe(0);
  });

  it('灯阶 10（湿墨废牌 + 买道具不洗白 maxHp=85/handLimit=7 + 达标解锁）与 UTC 每日挑战（不跳灯阶 + 双轨计分）', () => {
    const storage = createMemoryStorage();
    const save0 = createDefaultMetaSave();

    // --- 灯阶 10 端到端 ---
    const t10Setup = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 10,
      seed: 'tier10-e2e',
      save: save0,
    });
    expect(t10Setup.initialDeck).toHaveLength(42);
    expect(t10Setup.initialDeck.slice(40).map((c) => c.rank)).toEqual([1, 2]);
    expect(t10Setup.initialPlayer.stats.maxHp).toBe(85);
    expect(t10Setup.initialPlayer.stats.handLimit).toBe(7);

    // 灯阶 10 牌局手牌上限严格 7 张
    const t10Rng = new SeededRng(t10Setup.runSeed);
    const t10Engine = createCardEngine({ deck: t10Setup.initialDeck, rng: t10Rng });
    t10Engine.startNight(1, 'lantern_bearer', t10Rng, {
      handLimit: t10Setup.initialPlayer.stats.handLimit,
      openingDrawCount: 4,
    });
    t10Engine.drawCards(10, t10Setup.initialPlayer.stats.handLimit, t10Rng);
    expect(t10Engine.getHand()).toHaveLength(7);

    // 进夜市买青竹草履后，maxHp=85 与 handLimit=7 严守不洗白
    const richT10 = { ...t10Setup.initialPlayer, inkDrops: 200 };
    const shopBase = openNightShop(1, richT10, [], t10Rng, t10Setup.shopConfig);
    const slots = shopBase.slots.slice();
    slots[4] = {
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
    const bought = buyShelfItem({ ...shopBase, slots }, richT10, 4, t10Rng, t10Setup.shopConfig);
    expect(bought.ok).toBe(true);
    if (bought.ok) {
      expect(bought.player.stats.maxHp).toBe(85);
      expect(bought.player.stats.handLimit).toBe(7);
    }

    // --- UTC 周末每日挑战端到端：不跳标准模式灯阶 + 首局锁定 & 重玩最高分双轨 ---
    const dailySetup = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: '2026-11-28', // 周六 -> 灯阶 4–5
      save: save0,
    });
    expect(dailySetup.dailyConfig!.isWeekend).toBe(true);
    expect([4, 5]).toContain(dailySetup.lampTier);
    expect(dailySetup.initialPlayer.wicks).toHaveLength(1);
    expect(dailySetup.initialPlayer.wicks[0]!.temporary).toBe(false);

    const dailyRun1 = finalizeRunWithMeta(
      save0,
      {
        walkerId: dailySetup.walkerId,
        lampTier: dailySetup.lampTier,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        bossDefeatedNights: [7, 14, 20],
        kills: 900,
        frozenEnemies: 10,
        cardsCast: 120,
        emberPrimaryCasts: 10,
        fusionsTriggered: 3,
        maxThunderChain: 2,
        cardsBurned: 2,
        maxFrostHeldOnCast: 1,
        straightCasts: 2,
        critsTriggered: 20,
        maxDistinctSectsOnNightWin: 2,
        highestSingleScore: 60_000,
        finalInkDrops: 50,
        remainingHpPct: 0.5,
        isDailyChallenge: true,
        dailyDateKey: '2026-11-28',
      },
      storage,
      '2026-11-28T08:00:00.000Z',
    );
    expect(dailyRun1.newMaxClearedTier).toBeNull();
    expect(dailyRun1.save.maxClearedTierByWalker[dailySetup.walkerId]).toBe(0);
    expect(dailyRun1.isDailyFirstRun).toBe(true);

    const dailyRun2 = finalizeRunWithMeta(
      dailyRun1.save,
      {
        walkerId: dailySetup.walkerId,
        lampTier: dailySetup.lampTier,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        bossDefeatedNights: [7, 14, 20],
        kills: 1500,
        frozenEnemies: 10,
        cardsCast: 140,
        emberPrimaryCasts: 10,
        fusionsTriggered: 5,
        maxThunderChain: 2,
        cardsBurned: 2,
        maxFrostHeldOnCast: 1,
        straightCasts: 2,
        critsTriggered: 30,
        maxDistinctSectsOnNightWin: 2,
        highestSingleScore: 150_000,
        finalInkDrops: 120,
        remainingHpPct: 0.9,
        isDailyChallenge: true,
        dailyDateKey: '2026-11-28',
      },
      storage,
      '2026-11-28T09:00:00.000Z',
    );
    expect(dailyRun2.dailyRecord!.firstRunScore).toBe(dailyRun1.dailyScore);
    expect(dailyRun2.dailyRecord!.bestScore).toBe(dailyRun2.dailyScore);
    expect(dailyRun2.dailyRecord!.bestScore).toBeGreaterThan(dailyRun2.dailyRecord!.firstRunScore);
    expect(dailyRun2.dailyRecord!.attempts).toBe(2);
  });
});
