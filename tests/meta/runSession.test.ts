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
import { buyShelfItem, openNightShop } from '../../src/sim/shop';
import type { ShopState } from '../../src/sim/shop';
import { SeededRng } from '../../src/sim/core/rng';
import { WICKS_BY_ID } from '../../src/data/wicks';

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

    // 夜市 shopConfig 严格继承初始解锁池（32 灯芯 / 6 武器）
    expect(setup.shopConfig.unlockedWickIds!.size).toBe(32);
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
    expect(simSetup.shopConfig.unlockedWickIds!.size).toBe(40);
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
});
