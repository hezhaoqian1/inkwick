import { describe, expect, it } from 'vitest';
import {
  createDefaultMetaSave,
  createMemoryStorage,
  createRunSessionSetup,
  finalizeRunWithMeta,
  formatUtcDateKey,
  getMaxSelectableLampTier,
  loadMetaSave,
} from '../../src/sim/meta';
import type { RunSummaryInput, StorageLike } from '../../src/sim/meta';
import {
  buyIncinerateCard,
  buyShelfItem,
  getAddCardPrice,
  getCurrentRerollPrice,
  getIncineratePrice,
  openNightShop,
} from '../../src/sim/shop';
import type { ShopPlayerSnapshot, ShopState } from '../../src/sim/shop';
import { SeededRng } from '../../src/sim/core/rng';
import {
  NIGHT1_TUTORIAL_OPENING_CARD_IDS,
  createCardEngine,
  evaluateHand,
} from '../../src/sim/cards';
import { HAND_BASE_STATS } from '../../src/data/hands';
import { calculateShopInterest } from '../../src/data/shop';
import { SECTS } from '../../src/data/sects';
import { WICKS_BY_ID } from '../../src/data/wicks';
import {
  computeNightInterest,
  rerollShop,
  settleNightEndEconomy,
} from '../../src/sim/shop';
import { buildDeckOverviewViewModel } from '../../src/ui/shopViewModel';

describe('meta/runSession — 单局开局编排器与结算闭环', () => {
  it('标准模式灯阶 10 开局：混入 2 张异点湿墨废牌、应用生命 -15% 与手牌 -1、牌组下限 18、解锁池过滤夜市', () => {
    const save = createDefaultMetaSave();
    const setup = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 10,
      seed: 'tier10-test-seed',
      save,
      wickPoolMode: 'full',
    });

    expect(setup.isDailyChallenge).toBe(false);
    expect(setup.dailyConfig).toBeNull();
    expect(setup.lampTier).toBe(10);
    expect(setup.initialDeck).toHaveLength(42);
    expect(setup.initialPlayer.deck).toHaveLength(42);

    // 最后 2 张为湿墨废牌（1 点与 2 点）
    const junk = setup.initialDeck.slice(40);
    expect(junk.map((c) => c.rank)).toEqual([1, 2]);

    // 灯阶 4 生命 -15% -> 85；灯阶 6 手牌上限 -1 -> 7；灯阶 8 最小牌组 18；灯阶 3 物价 ×1.1
    expect(setup.initialPlayer.stats.maxHp).toBe(85);
    expect(setup.initialPlayer.stats.handLimit).toBe(7);
    expect(setup.minDeckSize).toBe(18);
    expect(setup.metaShopPriceMult).toBe(1.1);
    expect(setup.initialPlayer.wicks).toHaveLength(0);

    // 夜市 shopConfig 严格继承初始解锁池（32 通用 + 3 阵图师专属 = 35 灯芯 / 6 武器；其他行者由 exclusiveWalkerIds 自动隔离）
    expect(setup.shopConfig.unlockedWickIds!.size).toBe(35);
    expect(setup.shopConfig.unlockedWeaponIds!.size).toBe(6);

    // 可直接无摩擦接入 openNightShop 生成货架，且绝不刷出未解锁灯芯或武器
    const rng = new SeededRng(setup.runSeed);
    for (let i = 0; i < 20; i++) {
      const shop = openNightShop(10, setup.initialPlayer, [], rng, setup.shopConfig);
      for (const slot of shop.slots) {
        if (slot.category === 'wick') {
          expect(setup.shopConfig.unlockedWickIds!.has(slot.wickId)).toBe(true);
        } else if (slot.category === 'weapon') {
          expect(setup.shopConfig.unlockedWeaponIds!.has(slot.weaponId)).toBe(true);
        }
      }
    }

    // unlockAllOverride 模式给无头平衡模拟器提供全量池
    const simSetup = createRunSessionSetup({
      walkerId: 'book_burner',
      lampTier: 1,
      seed: 'sim-all',
      save,
      unlockAllOverride: true,
    });
    expect(simSetup.shopConfig.unlockedWickIds!.size).toBe(43);
    expect(simSetup.shopConfig.unlockedWeaponIds!.size).toBe(8);

    // RS-B1 回归防洗白测试：灯阶 10 开局进夜市购买 bamboo_sandals（青竹草履），
    // 灯阶 4 生命 -15% (maxHp=85) 与灯阶 6 手牌上限 -1 (handLimit=7) 绝不反弹回 100 / 8！
    const richTier10Player = { ...setup.initialPlayer, inkDrops: 100 };
    const shopBase = openNightShop(1, richTier10Player, [], new SeededRng('rs-b1'), setup.shopConfig);
    const customSlots = shopBase.slots.slice();
    customSlots[4] = {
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
    const shopWithSandals: ShopState = { ...shopBase, slots: customSlots };
    const bought = buyShelfItem(
      shopWithSandals,
      richTier10Player,
      4,
      new SeededRng('rs-b1-buy'),
      setup.shopConfig,
    );
    expect(bought.ok).toBe(true);
    if (!bought.ok) return;
    expect(bought.player.stats.maxHp).toBe(85);
    expect(bought.player.stats.handLimit).toBe(7);
    expect(bought.player.stats.moveSpeed).toBe(Math.round(240 * 1.12));
  });

  it('每日挑战开局：确定性覆盖当日固定行者/灯阶/非临时赐福灯芯，并生效对应异象开局修饰', () => {
    const save = createDefaultMetaSave();

    // 扫描找一个「琉璃夜会」和一个「惜墨守财」的 UTC 日期，验证异象真实落地
    let glazeDate: string | null = null;
    let miserDate: string | null = null;
    const startMs = Date.UTC(2026, 0, 1);
    for (let d = 0; d < 90 && (!glazeDate || !miserDate); d++) {
      const dateKey = formatUtcDateKey(new Date(startMs + d * 86_400_000));
      const probe = createRunSessionSetup({ isDailyChallenge: true, dateKey, save });
      if (!glazeDate && probe.dailyConfig!.anomaly.id === 'anomaly_glaze_fair') {
        glazeDate = dateKey;
      }
      if (!miserDate && probe.dailyConfig!.anomaly.id === 'anomaly_miser_night') {
        miserDate = dateKey;
      }
    }
    expect(glazeDate).not.toBeNull();
    expect(miserDate).not.toBeNull();

    // 琉璃夜会：开局精确 4 张琉璃牌 + 1 个非临时赐福灯芯 + 确定性复现
    const sGlaze1 = createRunSessionSetup({ isDailyChallenge: true, dateKey: glazeDate!, save });
    const sGlaze2 = createRunSessionSetup({ isDailyChallenge: true, dateKey: glazeDate!, save });
    expect(sGlaze1).toEqual(sGlaze2);
    expect(sGlaze1.initialDeck.filter((c) => c.seal === 'glaze')).toHaveLength(4);
    expect(sGlaze1.initialPlayer.wicks).toHaveLength(1);
    expect(sGlaze1.initialPlayer.wicks[0]!.temporary).toBe(false);
    expect(WICKS_BY_ID[sGlaze1.initialPlayer.wicks[0]!.id]).toBeDefined();
    expect(sGlaze1.metaShopPriceMult).toBeGreaterThan(1.1);

    // 惜墨守财：开局自带 60 墨滴
    const sMiser = createRunSessionSetup({ isDailyChallenge: true, dateKey: miserDate!, save });
    expect(sMiser.initialPlayer.inkDrops).toBe(60);

    // 缺失 dateKey 抛出明确错误
    expect(() => createRunSessionSetup({ isDailyChallenge: true, save })).toThrow();
  });

  it('finalizeRunWithMeta 一站式完成成就解锁、每日双轨计分、防跳级与持久化落盘', () => {
    const storage = createMemoryStorage();
    const initialSave = createDefaultMetaSave();

    // 1. 每日挑战周末灯阶 5 通关：解锁成就、双轨记录首局正式分、但绝不推进标准模式灯阶！
    const dailyRun: RunSummaryInput = {
      walkerId: 'lantern_bearer',
      lampTier: 5,
      victory: true,
      nightReached: 20,
      nightsCleared: 20,
      bossDefeatedNights: [7, 14, 20],
      kills: 1200,
      frozenEnemies: 30,
      cardsCast: 140,
      emberPrimaryCasts: 20,
      fusionsTriggered: 5,
      maxThunderChain: 3,
      cardsBurned: 4,
      maxFrostHeldOnCast: 2,
      straightCasts: 3,
      critsTriggered: 25,
      maxDistinctSectsOnNightWin: 2,
      highestSingleScore: 85_000,
      finalInkDrops: 90,
      remainingHpPct: 0.6,
      isDailyChallenge: true,
      dailyDateKey: '2026-11-28',
    };

    const res1 = finalizeRunWithMeta(initialSave, dailyRun, storage, '2026-11-28T10:00:00.000Z');
    expect(res1.savedToStorage).toBe(true);
    expect(res1.dailyScore).toBeGreaterThan(0);
    expect(res1.isDailyFirstRun).toBe(true);
    expect(res1.isDailyNewBest).toBe(true);
    expect(res1.dailyRecord!.firstRunScore).toBe(res1.dailyScore);
    expect(res1.newMaxClearedTier).toBeNull(); // 每日挑战绝不跳级解锁标准灯阶
    expect(getMaxSelectableLampTier(res1.save, 'lantern_bearer')).toBe(1);
    expect(res1.newlyUnlockedWalkers).toEqual(
      expect.arrayContaining(['book_burner', 'faceless_actor', 'gambler']),
    );
    expect(res1.newlyUnlockedWeapons).toEqual(
      expect.arrayContaining(['abacus_bead', 'incense_burner']),
    );

    // 持久化的存档可直接重新加载，与返回对象完全一致
    const reloaded = loadMetaSave(storage);
    expect(reloaded.data).toEqual(res1.save);

    // 2. 同一日重玩拿更高分：firstRunScore 保持锁定，bestScore 刷新
    const res2 = finalizeRunWithMeta(
      res1.save,
      { ...dailyRun, kills: 1800, highestSingleScore: 200_000 },
      storage,
      '2026-11-28T11:00:00.000Z',
    );
    expect(res2.isDailyFirstRun).toBe(false);
    expect(res2.isDailyNewBest).toBe(true);
    expect(res2.dailyRecord!.firstRunScore).toBe(res1.dailyScore);
    expect(res2.dailyRecord!.bestScore).toBe(res2.dailyScore);
    expect(res2.newlyUnlockedAchievements).toContain('ach_score_100k');

    // 3. 标准模式灯阶 1 通关 + 模拟存储配额满异常：正常推进灯阶且绝不崩溃
    const failingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const res3 = finalizeRunWithMeta(
      res2.save,
      { ...dailyRun, lampTier: 1, isDailyChallenge: false, dailyDateKey: undefined },
      failingStorage,
      '2026-11-28T12:00:00.000Z',
    );
    expect(res3.newMaxClearedTier).toBe(1);
    expect(getMaxSelectableLampTier(res3.save, 'lantern_bearer')).toBe(2);
    expect(res3.dailyScore).toBeNull();
    expect(res3.savedToStorage).toBe(false);
    expect(res3.saveError).toContain('QuotaExceededError');
  });

  it('[BUG-5] 端到端贯通：灯阶 3/8/9 的 shopConfig 真实生效于夜市物价 (+10%)、焚牌加价 (+30%) 与最低牌组下限 (18 张)', () => {
    const save = createDefaultMetaSave();

    // 1. 灯阶 1 基准 vs 灯阶 3（夜市涨潮：全场物价 ×1.1，焚化倍率 ×1，最小牌组仍为 15）
    const setupT1 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'bug5-e2e-tier',
      save,
    });
    const setupT3 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 3,
      seed: 'bug5-e2e-tier',
      save,
    });

    expect(setupT1.shopConfig.externalPriceMult).toBe(1);
    expect(setupT1.shopConfig.incineratePriceMult).toBe(1);
    expect(setupT1.shopConfig.minDeckSize).toBe(15);

    expect(setupT3.metaShopPriceMult).toBe(1.1);
    expect(setupT3.minDeckSize).toBe(15);
    expect(setupT3.shopConfig.externalPriceMult).toBe(1.1);
    expect(setupT3.shopConfig.incineratePriceMult).toBe(1);
    expect(setupT3.shopConfig.minDeckSize).toBe(15);

    const richT1: ShopPlayerSnapshot = { ...setupT1.initialPlayer, inkDrops: 300 };
    const richT3: ShopPlayerSnapshot = { ...setupT3.initialPlayer, inkDrops: 300 };
    const shopT1 = openNightShop(1, richT1, [], new SeededRng('bug5-shelf-seed'), setupT1.shopConfig);
    const shopT3 = openNightShop(1, richT3, [], new SeededRng('bug5-shelf-seed'), setupT3.shopConfig);

    expect(shopT3.priceMult).toBe(1.1);
    for (let i = 0; i < 8; i++) {
      expect(shopT3.slots[i]!.price).toBe(
        Math.max(1, Math.round(shopT1.slots[i]!.basePrice * 1.1)),
      );
    }
    expect(getCurrentRerollPrice({ ...shopT3, rerollCount: 1 })).toBe(Math.round(6 * 1.1)); // 7
    expect(getAddCardPrice(shopT3)).toBe(Math.round(10 * 1.1)); // 11
    expect(getIncineratePrice(shopT3)).toBe(Math.round(16 * 1.1)); // 18

    // 灯阶 3 牌组 18 张时仍允许焚化（下限仍为 15 张）
    const t3Deck18Player: ShopPlayerSnapshot = { ...richT3, deck: richT3.deck.slice(0, 18) };
    const t3Vm18 = buildDeckOverviewViewModel(shopT3, t3Deck18Player);
    expect(t3Vm18.minDeckSize).toBe(15);
    expect(t3Vm18.incineratePrice).toBe(18);
    expect(t3Vm18.canIncinerate).toBe(true);
    const t3Inc = buyIncinerateCard(shopT3, t3Deck18Player, t3Deck18Player.deck[0]!.id, setupT3.shopConfig);
    expect(t3Inc.ok).toBe(true);
    if (t3Inc.ok) {
      expect(t3Inc.cost).toBe(18);
      expect(t3Inc.player.deck).toHaveLength(17);
    }

    // 2. 灯阶 8（严炉惜纸）与灯阶 9（沉墨滞笔）：物价 ×1.1 + 焚化额外 ×1.3 + 牌组硬下限 18 张
    for (const tier of [8, 9] as const) {
      const setupHigh = createRunSessionSetup({
        walkerId: 'lantern_bearer',
        lampTier: tier,
        seed: `bug5-e2e-tier-${tier}`,
        save,
      });
      expect(setupHigh.metaShopPriceMult).toBe(1.1);
      expect(setupHigh.minDeckSize).toBe(18);
      expect(setupHigh.shopConfig.externalPriceMult).toBe(1.1);
      expect(setupHigh.shopConfig.incineratePriceMult).toBe(1.3);
      expect(setupHigh.shopConfig.minDeckSize).toBe(18);

      const richHigh: ShopPlayerSnapshot = { ...setupHigh.initialPlayer, inkDrops: 300 };
      const shopHigh = openNightShop(
        1,
        richHigh,
        [],
        new SeededRng('bug5-shelf-seed'),
        setupHigh.shopConfig,
      );

      expect(shopHigh.priceMult).toBe(1.1);
      expect(shopHigh.incineratePriceMult).toBe(1.3);
      expect(shopHigh.minDeckSize).toBe(18);

      // 8 格商品价按 1.1× 抬升，焚牌价按 1.1 × 1.3 = 1.43× 抬升（16 -> 23）
      for (let i = 0; i < 8; i++) {
        expect(shopHigh.slots[i]!.price).toBe(
          Math.max(1, Math.round(shopT1.slots[i]!.basePrice * 1.1)),
        );
      }
      expect(getIncineratePrice(shopHigh)).toBe(Math.round(16 * 1.1 * 1.3)); // 23

      // 19 张牌允许焚至 18 张且精确扣除 23 墨
      const deck19Player: ShopPlayerSnapshot = { ...richHigh, deck: richHigh.deck.slice(0, 19) };
      const inc19 = buyIncinerateCard(
        shopHigh,
        deck19Player,
        deck19Player.deck[0]!.id,
        setupHigh.shopConfig,
      );
      expect(inc19.ok).toBe(true);
      if (!inc19.ok) return;
      expect(inc19.cost).toBe(23);
      expect(inc19.player.deck).toHaveLength(18);

      // 牌组 18 张时（下一夜重置每夜限次后）：引擎拒焚 + UI 视图模型显示 minDeckSize: 18 且不可焚
      const shopHighNight2 = openNightShop(
        2,
        inc19.player,
        [],
        new SeededRng(`bug5-n2-t${tier}`),
        setupHigh.shopConfig,
      );
      expect(getIncineratePrice(shopHighNight2)).toBe(Math.round(22 * 1.1 * 1.3)); // 31

      const blockedWithConfig = buyIncinerateCard(
        shopHighNight2,
        inc19.player,
        inc19.player.deck[0]!.id,
        setupHigh.shopConfig,
      );
      expect(blockedWithConfig.ok).toBe(false);
      if (!blockedWithConfig.ok) {
        expect(blockedWithConfig.error).toBe('MIN_DECK_SIZE_REACHED');
        expect(blockedWithConfig.reason).toContain('18 张');
      }

      // 即使调用方后续省略 config，ShopState 内保存的 minDeckSize 依然拦住 18 张焚牌
      const blockedWithoutConfig = buyIncinerateCard(
        shopHighNight2,
        inc19.player,
        inc19.player.deck[0]!.id,
      );
      expect(blockedWithoutConfig.ok).toBe(false);
      if (!blockedWithoutConfig.ok) {
        expect(blockedWithoutConfig.error).toBe('MIN_DECK_SIZE_REACHED');
      }

      const deckVm18 = buildDeckOverviewViewModel(shopHighNight2, inc19.player);
      expect(deckVm18.minDeckSize).toBe(18);
      expect(deckVm18.incineratePrice).toBe(31);
      expect(deckVm18.canIncinerate).toBe(false);
      expect(deckVm18.incinerateDisabledReason).toBe('牌组达最低保护下限 (18张)');
    }

    // 3. 每日挑战「琉璃夜会」异象（shopPriceMult ×1.15）与灯阶物价叠乘进入 shopConfig.externalPriceMult 并生效于商店
    let glazeDate: string | null = null;
    const startMs = Date.UTC(2026, 0, 1);
    for (let d = 0; d < 90 && !glazeDate; d++) {
      const dateKey = formatUtcDateKey(new Date(startMs + d * 86_400_000));
      const probe = createRunSessionSetup({ isDailyChallenge: true, dateKey, save });
      if (probe.dailyConfig!.anomaly.id === 'anomaly_glaze_fair') {
        glazeDate = dateKey;
      }
    }
    expect(glazeDate).not.toBeNull();
    const glazeSetup = createRunSessionSetup({ isDailyChallenge: true, dateKey: glazeDate!, save });
    expect(glazeSetup.shopConfig.externalPriceMult).toBe(glazeSetup.metaShopPriceMult);
    const glazeShop = openNightShop(
      1,
      { ...glazeSetup.initialPlayer, inkDrops: 300 },
      [],
      new SeededRng('bug5-glaze-shop'),
      glazeSetup.shopConfig,
    );
    expect(glazeShop.externalPriceMult).toBe(glazeSetup.metaShopPriceMult);
    for (const slot of glazeShop.slots) {
      expect(slot.price).toBe(Math.max(1, Math.round(slot.basePrice * glazeShop.priceMult)));
    }
  });

  it('[P0-2 严审回归] 每日异象「并蒂良宵 / 惜墨守财 / 赤月焚纸」与灯阶 9「沉墨滞笔」全部端到端真实生效', () => {
    const save = createDefaultMetaSave();

    // 1. 扫描定位 3 条原空转异象对应的确定性 UTC 日期
    let twinDate: string | null = null;
    let miserDate: string | null = null;
    let crimsonDate: string | null = null;
    const startMs = Date.UTC(2026, 0, 1);
    for (let d = 0; d < 120 && (!twinDate || !miserDate || !crimsonDate); d++) {
      const dateKey = formatUtcDateKey(new Date(startMs + d * 86_400_000));
      const probe = createRunSessionSetup({ isDailyChallenge: true, dateKey, save });
      const id = probe.dailyConfig!.anomaly.id;
      if (!twinDate && id === 'anomaly_twin_resonance') twinDate = dateKey;
      if (!miserDate && id === 'anomaly_miser_night') miserDate = dateKey;
      if (!crimsonDate && id === 'anomaly_crimson_moon') crimsonDate = dateKey;
    }
    expect(twinDate).not.toBeNull();
    expect(miserDate).not.toBeNull();
    expect(crimsonDate).not.toBeNull();

    // 2. 并蒂良宵：首灯芯槽（slotIndex === 2）开店与刷新均必现已解锁专属并蒂；达双并蒂上限时优雅回退不死锁
    const twinSetup = createRunSessionSetup({ isDailyChallenge: true, dateKey: twinDate!, save });
    expect(twinSetup.shopConfig.guaranteedFirstWickTwin).toBe(true);
    const twinRng = new SeededRng('p0-2-twin-shop');
    const richTwinPlayer: ShopPlayerSnapshot = {
      ...twinSetup.initialPlayer,
      inkDrops: 400,
    };
    for (let i = 0; i < 12; i++) {
      const shop = openNightShop(3, richTwinPlayer, [], twinRng, twinSetup.shopConfig);
      expect(shop.guaranteedFirstWickTwin).toBe(true);
      const firstWickSlot = shop.slots.find((s) => s.category === 'wick')!;
      expect(firstWickSlot.category).toBe('wick');
      if (firstWickSlot.category === 'wick') {
        expect(firstWickSlot.isTwin).toBe(true);
        expect(firstWickSlot.secondarySect).toBeDefined();
        expect(twinSetup.shopConfig.unlockedWickIds!.has(firstWickSlot.wickId)).toBe(true);
      }
      // 刷新时不传 config 依然从 ShopState 继承 guaranteedFirstWickTwin
      const rr = rerollShop(shop, richTwinPlayer, twinRng);
      expect(rr.ok).toBe(true);
      if (rr.ok) {
        const rrFirstWick = rr.state.slots.find((s) => s.category === 'wick')!;
        if (rrFirstWick.category === 'wick') {
          expect(rrFirstWick.isTwin).toBe(true);
        }
      }
    }
    // 玩家已满 2 枚并蒂时不再强塞不可买并蒂
    const twoTwinsPlayer: ShopPlayerSnapshot = {
      ...richTwinPlayer,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      ],
    };
    const cappedShop = openNightShop(
      4,
      twoTwinsPlayer,
      [],
      new SeededRng('p0-2-twin-capped'),
      twinSetup.shopConfig,
    );
    const cappedFirstWick = cappedShop.slots.find((s) => s.category === 'wick')!;
    if (cappedFirstWick.category === 'wick') {
      expect(cappedFirstWick.isTwin).toBe(false);
    }

    // 3. 惜墨守财：开局 +60 墨且利息上限严格降至 +2（非默认 +5），并持久化在 ShopState 上
    const miserSetup = createRunSessionSetup({ isDailyChallenge: true, dateKey: miserDate!, save });
    expect(miserSetup.initialPlayer.inkDrops).toBe(60);
    expect(miserSetup.maxInterestOverride).toBe(2);
    expect(miserSetup.shopConfig.maxInterestOverride).toBe(2);
    expect(calculateShopInterest(200, miserSetup.maxInterestOverride)).toBe(2);
    expect(computeNightInterest(200, 'lantern_bearer', miserSetup.maxInterestOverride)).toBe(2);
    const miserSettle = settleNightEndEconomy(
      200,
      3,
      'lantern_bearer',
      [],
      WICKS_BY_ID,
      miserSetup.maxInterestOverride,
    );
    expect(miserSettle.interestEarned).toBe(2);
    const miserShop = openNightShop(
      2,
      miserSetup.initialPlayer,
      [],
      new SeededRng('p0-2-miser-shop'),
      miserSetup.shopConfig,
    );
    expect(miserShop.maxInterestOverride).toBe(2);

    // 4. 赤月焚纸：allHandBaseMultBonus = +1，handStatsTable 全部 10 牌型 baseMult 均 +1，且 CardEngine 实算生效
    const crimsonSetup = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: crimsonDate!,
      save,
    });
    expect(crimsonSetup.allHandBaseMultBonus).toBe(1);
    for (const ht of Object.keys(HAND_BASE_STATS) as (keyof typeof HAND_BASE_STATS)[]) {
      expect(crimsonSetup.handStatsTable[ht].baseMult).toBe(HAND_BASE_STATS[ht].baseMult + 1);
    }
    const pairCards = [
      { id: 'cm1', element: 'ember' as const, rank: 5 as const, seal: 'none' as const },
      { id: 'cm2', element: 'frost' as const, rank: 5 as const, seal: 'none' as const },
    ];
    const cmRng = new SeededRng('p0-2-crimson-eng');
    const cmEng = createCardEngine({
      deck: pairCards,
      rng: cmRng,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: crimsonSetup.handStatsTable,
    });
    cmEng.drawCards(2, 8, cmRng);
    const cmRes = cmEng.cast(
      [0, 1],
      {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'lantern_bearer',
        wicks: [],
        manualLevels: crimsonSetup.initialPlayer.manualLevels,
        frozenTargetCount: 0,
      },
      cmRng,
    )!;
    expect(cmRes.baseMult).toBe(HAND_BASE_STATS.pair.baseMult + 1);

    // 5. 灯阶 9「沉墨滞笔」：drawIntervalBonusSec = 0.25s 折算进 initialPlayer.stats.drawSpeed 且买道具不洗白
    const tier8Setup = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 8,
      seed: 't8-draw',
      save,
    });
    const tier9Setup = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 9,
      seed: 't9-draw',
      save,
    });
    expect(tier8Setup.baseDrawIntervalSec).toBe(2.2);
    expect(tier8Setup.initialPlayer.stats.drawSpeed).toBe(1.0);
    expect(tier9Setup.baseDrawIntervalSec).toBe(2.45);
    expect(tier9Setup.initialPlayer.stats.drawSpeed).toBeCloseTo(2.2 / 2.45, 3);

    // 买道具后 extraStatModifiers 仍保留灯阶 9 摸牌减速（绝不反弹回 1.0）
    const richT9 = { ...tier9Setup.initialPlayer, inkDrops: 100 };
    const t9Shop = openNightShop(1, richT9, [], new SeededRng('t9-shop'), tier9Setup.shopConfig);
    const t9Slots = t9Shop.slots.slice();
    t9Slots[4] = {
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
    const boughtT9 = buyShelfItem(
      { ...t9Shop, slots: t9Slots },
      richT9,
      4,
      new SeededRng('t9-buy'),
      tier9Setup.shopConfig,
    );
    expect(boughtT9.ok).toBe(true);
    if (boughtT9.ok) {
      expect(boughtT9.player.stats.drawSpeed).toBeCloseTo(2.2 / 2.45, 3);
    }
    // 防未用 import 提示
    expect(evaluateHand(pairCards).handType).toBe('pair');
  });

  it('第一夜教学牌组门控：仅全新存档标准灯阶 1 自动启用，老存档/每日/高灯阶/无头模拟自动关闭并支持显式覆写', () => {
    const freshSave = createDefaultMetaSave();

    // 1. 新手首次开局（totalRuns=0, 标准模式, 灯阶 1）自动启用
    const firstRun = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'fresh-new-player',
      save: freshSave,
    });
    expect(firstRun.isNight1TutorialDeck).toBe(true);
    expect(firstRun.night1OpeningCardIds).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS);

    // 端到端喂给 CardEngine：首 5 张必为对子 6 + 顺子胚
    const rng = new SeededRng(firstRun.runSeed);
    const engine = createCardEngine({
      deck: firstRun.initialDeck,
      rng,
      openingDrawCount: 5,
      night1TutorialOpeningCardIds: firstRun.night1OpeningCardIds,
    });
    engine.startNight(1, firstRun.walkerId, rng);
    expect(engine.getHand().map((c) => c.id)).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS.slice(0, 5));

    // 2. 已有过对局的老存档（totalRuns >= 1）自动关闭
    const veteranSave = {
      ...freshSave,
      lifetimeStats: { ...freshSave.lifetimeStats, totalRuns: 1 },
    };
    const veteranRun = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'veteran-player',
      save: veteranSave,
    });
    expect(veteranRun.isNight1TutorialDeck).toBe(false);
    expect(veteranRun.night1OpeningCardIds).toBeUndefined();

    // 3. 高灯阶 (>=2)、每日挑战、unlockAllOverride（无头平衡模拟器）均自动关闭
    const tier2Run = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 2,
      seed: 't2-fresh',
      save: freshSave,
    });
    expect(tier2Run.isNight1TutorialDeck).toBe(false);
    expect(tier2Run.night1OpeningCardIds).toBeUndefined();

    const dailyRun = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: '2026-11-30',
      save: freshSave,
    });
    expect(dailyRun.isNight1TutorialDeck).toBe(false);
    expect(dailyRun.night1OpeningCardIds).toBeUndefined();

    const headlessSimRun = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'sim-run',
      save: freshSave,
      unlockAllOverride: true,
    });
    expect(headlessSimRun.isNight1TutorialDeck).toBe(false);
    expect(headlessSimRun.night1OpeningCardIds).toBeUndefined();

    // 4. 显式 tutorialOpening 开关：可为新存档关闭，也可为老存档标准灯阶 1 强制开启（每日/高灯阶仍禁开）
    const explicitOff = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'fresh-off',
      save: freshSave,
      tutorialOpening: false,
    });
    expect(explicitOff.isNight1TutorialDeck).toBe(false);

    const explicitOn = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'vet-on',
      save: veteranSave,
      tutorialOpening: true,
    });
    expect(explicitOn.isNight1TutorialDeck).toBe(true);
    expect(explicitOn.night1OpeningCardIds).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS);

    const forcedOnDaily = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: '2026-11-30',
      save: freshSave,
      tutorialOpening: true,
    });
    expect(forcedOnDaily.isNight1TutorialDeck).toBe(false);
  });

  it('第二套起始牌组「蜡印残帙」端到端：解锁态 32 张 6 蜡封、禁教学固定起手、首夜即放行蜡封灯芯、未解锁/每日强制回退标准牌组', () => {
    const freshSave = createDefaultMetaSave();

    // 1. 未解锁时请求 wax_sealed_32 -> 静默回退 standard_40
    const lockedAttempt = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      starterDeckId: 'wax_sealed_32',
      lampTier: 1,
      seed: 'deck-locked',
      save: freshSave,
    });
    expect(lockedAttempt.starterDeckId).toBe('standard_40');
    expect(lockedAttempt.initialDeck).toHaveLength(40);

    // 2. 通过第 5 夜结算 -> finalizeRunWithMeta 产出 newlyUnlockedDecks: ['wax_sealed_32'] 并持久化
    const storage = createMemoryStorage();
    const afterNight5 = finalizeRunWithMeta(
      freshSave,
      {
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: false,
        nightReached: 6,
        nightsCleared: 5,
        kills: 280,
        frozenEnemies: 0,
        cardsCast: 40,
        emberPrimaryCasts: 6,
        fusionsTriggered: 0,
        maxThunderChain: 0,
        cardsBurned: 2,
        maxFrostHeldOnCast: 0,
        straightCasts: 2,
        critsTriggered: 5,
        maxDistinctSectsOnNightWin: 2,
        highestSingleScore: 8000,
      },
      storage,
    );
    expect(afterNight5.newlyUnlockedDecks).toEqual(['wax_sealed_32']);
    expect(loadMetaSave(storage).data.unlockedDecks).toContain('wax_sealed_32');

    // 3. 已解锁后开局选 wax_sealed_32 -> 精确 32 张 6 枚四色蜡封、关闭教学手牌、灯阶 10 时为 32+2=34 张
    const waxRun = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      starterDeckId: 'wax_sealed_32',
      lampTier: 1,
      seed: 'wax-unlocked-run',
      save: afterNight5.save,
      tutorialOpening: true,
    });
    expect(waxRun.starterDeckId).toBe('wax_sealed_32');
    expect(waxRun.initialDeck).toHaveLength(32);
    expect(waxRun.initialDeck.filter((c) => c.seal !== 'none')).toHaveLength(6);
    expect(waxRun.initialDeck.every((c) => c.rank <= 8)).toBe(true);
    expect(waxRun.isNight1TutorialDeck).toBe(false);
    expect(waxRun.night1OpeningCardIds).toBeUndefined();

    // 与 Track A 联动：因开局牌组已含蜡封牌，第 1 夜夜市即放行 minNight:3 的蜡封联动灯芯（烙印 / 青瓷脆）
    let sawSealWickOnNight1 = false;
    const shopRng = new SeededRng('wax-shop-n1-probe');
    for (let i = 0; i < 60 && !sawSealWickOnNight1; i++) {
      const shop = openNightShop(1, waxRun.initialPlayer, [], shopRng, {
        ...waxRun.shopConfig,
        wickPoolMode: 'full',
      });
      if (
        shop.slots.some(
          (s) =>
            s.category === 'wick' &&
            (s.wickId === 'wick_scorch_seal' || s.wickId === 'wick_celadon_glaze'),
        )
      ) {
        sawSealWickOnNight1 = true;
      }
    }
    expect(sawSealWickOnNight1).toBe(true);

    // 灯阶 10 + 蜡印残帙：32 + 2 湿墨废牌 = 34 张
    const waxTier10 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      starterDeckId: 'wax_sealed_32',
      lampTier: 10,
      seed: 'wax-t10',
      save: afterNight5.save,
    });
    expect(waxTier10.initialDeck).toHaveLength(34);

    // 4. 每日挑战即使已解锁蜡印残帙，也强制固定使用素纸全帙保证同台公平
    const dailyRun = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: '2026-11-30',
      starterDeckId: 'wax_sealed_32',
      save: afterNight5.save,
    });
    expect(dailyRun.starterDeckId).toBe('standard_40');
    expect(dailyRun.initialDeck).toHaveLength(40);
  });
});
