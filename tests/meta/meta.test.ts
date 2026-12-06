import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  ACHIEVEMENTS_BY_ID,
  ALL_STARTER_DECK_IDS,
  ALL_WALKER_IDS,
  ALL_WEAPON_IDS,
  ALL_WICK_IDS,
  BASE_ENEMY_HP_NIGHT_GROWTH,
  computeDailyScore,
  createDefaultMetaSave,
  createMemoryStorage,
  createWetInkJunkCards,
  CURRENT_META_SCHEMA_VERSION,
  DAILY_ANOMALIES,
  DEFAULT_META_SETTINGS,
  formatUtcDateKey,
  FUSION_UNLOCKABLE_DUAL_WICKS,
  generateDailyChallenge,
  getCumulativeLampTierModifiers,
  getLampTierConfig,
  getMaxSelectableLampTier,
  getUnlockedPools,
  INITIAL_UNLOCKED_DECKS,
  INITIAL_UNLOCKED_WALKERS,
  INITIAL_UNLOCKED_WEAPONS,
  INITIAL_UNLOCKED_WICKS,
  isUtcWeekend,
  isValidDateKey,
  LAMP_TIERS,
  LEGENDARY_UNLOCKABLE_WICKS,
  loadMetaSave,
  META_BACKUP_KEY,
  META_SAVE_KEY,
  migrateMetaSave,
  recordDailyAttempt,
  recordRunResult,
  saveMetaSave,
} from '../../src/sim/meta';
import type { RunSummaryInput, StorageLike } from '../../src/sim/meta';
import { WALKERS } from '../../src/data/walkers';
import { DUAL_SECT_WICKS, M1_WICKS, WICKS_BY_ID } from '../../src/data/wicks';

function makeBaseRun(overrides: Partial<RunSummaryInput> = {}): RunSummaryInput {
  return {
    walkerId: 'lantern_bearer',
    lampTier: 1,
    victory: false,
    nightReached: 1,
    nightsCleared: 0,
    kills: 10,
    frozenEnemies: 0,
    cardsCast: 5,
    emberPrimaryCasts: 0,
    fusionsTriggered: 0,
    maxThunderChain: 0,
    cardsBurned: 0,
    maxFrostHeldOnCast: 0,
    straightCasts: 0,
    critsTriggered: 0,
    maxDistinctSectsOnNightWin: 1,
    highestSingleScore: 100,
    ...overrides,
  };
}

describe('meta/lampTiers — 灯阶 1–10 逐阶叠加修正', () => {
  it('覆盖全部 10 阶（素纸初明 → 墨海永夜）且累计修正严格对齐 BALANCE.md §7.2', () => {
    expect(LAMP_TIERS).toHaveLength(10);
    expect(getLampTierConfig(1).name).toBe('素纸初明');
    expect(getLampTierConfig(10).name).toBe('墨海永夜');

    const t1 = getCumulativeLampTierModifiers(1);
    expect(t1).toEqual({
      tier: 1,
      eliteSpawnRateDelta: 0,
      shopPriceMult: 1,
      playerMaxHpMult: 1,
      enemyMoveSpeedMult: 1,
      enemyProjectileSpeedMult: 1,
      handLimitDelta: 0,
      dualAffixEliteRate: 0,
      dualAffixEliteMinNight: 1,
      bossHpMult: 1,
      bossDamageMult: 1,
      bossAttackRateMult: 1,
      incineratePriceMult: 1,
      minDeckSize: 15,
      drawIntervalBonusSec: 0,
      enemyHpNightGrowthFactor: BASE_ENEMY_HP_NIGHT_GROWTH,
      startingWetInkCards: 0,
      bossPhase3SpeedMult: 1,
    });

    // 灯阶 6：前 6 阶全部叠加，手牌上限 -1 (8→7)，灯阶 1–6 零变动
    const t6 = getCumulativeLampTierModifiers(6);
    expect(t6.eliteSpawnRateDelta).toBe(0.1);
    expect(t6.shopPriceMult).toBe(1.1);
    expect(t6.playerMaxHpMult).toBe(0.85);
    expect(t6.enemyMoveSpeedMult).toBe(1.1);
    expect(t6.enemyProjectileSpeedMult).toBe(1.12);
    expect(t6.handLimitDelta).toBe(-1);
    expect(t6.dualAffixEliteRate).toBe(0);
    expect(t6.dualAffixEliteMinNight).toBe(1);
    expect(t6.bossHpMult).toBe(1);
    expect(t6.bossDamageMult).toBe(1);

    // 灯阶 7（§20.5 对齐 + 高灯 Boss 变体文案同步）：第 5 夜起 35% 双词缀精英，Boss 血 +40% / 伤 +20% / 节奏 +15%
    const t7 = getCumulativeLampTierModifiers(7);
    expect(t7.dualAffixEliteRate).toBe(0.35);
    expect(t7.dualAffixEliteMinNight).toBe(5);
    expect(t7.bossHpMult).toBe(1.4);
    expect(t7.bossDamageMult).toBe(1.2);
    expect(t7.bossAttackRateMult).toBe(1.15);
    const t7Cfg = getLampTierConfig(7);
    expect(t7Cfg.shortEffect).toContain('高灯真招');
    expect(t7Cfg.description).toContain('朱笔勾决');
    expect(t7Cfg.description).toContain('走马轮灯');
    expect(t7Cfg.description).toContain('墨印裂界');

    // 灯阶 10（§20.5 对齐）：全部 10 阶累积生效，Boss 血 +55% / 伤 +35%
    const t10 = getCumulativeLampTierModifiers(10);
    expect(t10).toEqual({
      tier: 10,
      eliteSpawnRateDelta: 0.1,
      shopPriceMult: 1.1,
      playerMaxHpMult: 0.85,
      enemyMoveSpeedMult: 1.1,
      enemyProjectileSpeedMult: 1.12,
      handLimitDelta: -1,
      dualAffixEliteRate: 0.35,
      dualAffixEliteMinNight: 5,
      bossHpMult: 1.55,
      bossDamageMult: 1.35,
      bossAttackRateMult: 1.15,
      incineratePriceMult: 1.3,
      minDeckSize: 18,
      drawIntervalBonusSec: 0.25,
      enemyHpNightGrowthFactor: 1.4,
      startingWetInkCards: 2,
      bossPhase3SpeedMult: 1.25,
    });

    // 越界灯阶安全钳位
    expect(getCumulativeLampTierModifiers(-5).tier).toBe(1);
    expect(getCumulativeLampTierModifiers(99).tier).toBe(10);

    // 湿墨废牌生成器：不同低点数 [1, 2] 且异色，不白送对子或双奇数
    const junk = createWetInkJunkCards(t10.startingWetInkCards);
    expect(junk).toHaveLength(2);
    expect(junk.map((c) => c.rank)).toEqual([1, 2]);
    expect(junk[0]!.element).not.toBe(junk[1]!.element);
    expect(junk.every((c) => c.seal === 'none')).toBe(true);
    expect(new Set(junk.map((c) => c.id)).size).toBe(2);
  });
});

describe('meta/achievements — 初始解锁池、全部 14 成就、跨局冻结累计与灯阶推进', () => {
  it('默认存档精确解锁 1 行者、6 基础武器、32 灯芯（含全 10 M1 核心 + 前 3 并蒂），全部成就对齐 walkers.ts', () => {
    expect(INITIAL_UNLOCKED_WALKERS).toEqual(['lantern_bearer']);
    expect(INITIAL_UNLOCKED_WEAPONS).toHaveLength(6);
    expect(INITIAL_UNLOCKED_WICKS).toHaveLength(35);
    expect(LEGENDARY_UNLOCKABLE_WICKS).toHaveLength(5);
    expect(FUSION_UNLOCKABLE_DUAL_WICKS).toHaveLength(3);
    expect(ACHIEVEMENTS).toHaveLength(15);

    const initialWickSet = new Set(INITIAL_UNLOCKED_WICKS);
    // 全 10 个 M1 核心灯芯必在初始解锁池内
    for (const w of M1_WICKS) {
      expect(initialWickSet.has(w.id)).toBe(true);
    }
    // 前 3 个并蒂灯芯初始解锁，后 3 个并蒂初始锁定
    for (const w of DUAL_SECT_WICKS.slice(0, 3)) {
      expect(initialWickSet.has(w.id)).toBe(true);
    }
    for (const w of DUAL_SECT_WICKS.slice(3)) {
      expect(initialWickSet.has(w.id)).toBe(false);
    }
    // walkers.ts 中所有需成就解锁的行者 ID 均在 ACHIEVEMENTS_BY_ID 中精确匹配
    for (const walker of WALKERS) {
      if (walker.unlockCondition.type === 'achievement') {
        const ach = ACHIEVEMENTS_BY_ID[walker.unlockCondition.achievementId!];
        expect(ach).toBeDefined();
        expect(ach!.reward.walkers).toContain(walker.id);
      }
    }

    // unlockAllOverride 供无头平衡模拟器一键全解锁
    const defSave = createDefaultMetaSave();
    const lockedPools = getUnlockedPools(defSave);
    expect(lockedPools.walkers.size).toBe(1);
    expect(lockedPools.weapons.size).toBe(6);
    expect(lockedPools.wicks.size).toBe(35);

    const allPools = getUnlockedPools(defSave, { unlockAllOverride: true });
    expect(allPools.walkers.size).toBe(ALL_WALKER_IDS.length);
    expect(allPools.weapons.size).toBe(ALL_WEAPON_IDS.length);
    expect(allPools.wicks.size).toBe(ALL_WICK_IDS.length);
  });

  it('跨局累计冻结 100 名敌人解锁寒江客（单局未满不解锁，第 3 局累计满 100 精确解锁）', () => {
    let save = createDefaultMetaSave();

    const r1 = recordRunResult(save, makeBaseRun({ frozenEnemies: 35 }));
    expect(r1.newlyUnlockedAchievements).not.toContain('ach_freeze_100_enemies');
    expect(r1.save.lifetimeStats.totalFrozenEnemies).toBe(35);
    save = r1.save;

    const r2 = recordRunResult(save, makeBaseRun({ frozenEnemies: 40 }));
    expect(r2.newlyUnlockedAchievements).not.toContain('ach_freeze_100_enemies');
    expect(r2.save.lifetimeStats.totalFrozenEnemies).toBe(75);
    save = r2.save;

    const r3 = recordRunResult(save, makeBaseRun({ frozenEnemies: 25 }));
    expect(r3.newlyUnlockedAchievements).toContain('ach_freeze_100_enemies');
    expect(r3.newlyUnlockedWalkers).toContain('frost_wanderer');
    expect(r3.save.unlockedWalkers).toContain('frost_wanderer');
    expect(r3.save.lifetimeStats.totalFrozenEnemies).toBe(100);
  });

  it('全量验证其余 13 项成就解锁链与通关灯阶逐级推进（k -> k+1）', () => {
    let save = createDefaultMetaSave();
    expect(getMaxSelectableLampTier(save, 'lantern_bearer')).toBe(1);

    // 1. 首局触发融合 + 过 5 夜 + 15 烬牌 + 6 雷链 + 击杀第 7 夜 Boss
    const run1 = recordRunResult(
      save,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: false,
        nightReached: 8,
        nightsCleared: 7,
        bossDefeatedNights: [7],
        fusionsTriggered: 2,
        emberPrimaryCasts: 15,
        maxThunderChain: 6,
      }),
      '2026-11-27T12:00:00.000Z',
    );
    expect(run1.newlyUnlockedAchievements).toEqual(
      expect.arrayContaining([
        'ach_first_fusion',
        'ach_survive_night_5',
        'ach_cast_15_ember_hands',
        'ach_thunder_chain_6',
        'ach_defeat_night_7_boss',
      ]),
    );
    expect(run1.newlyUnlockedWeapons).toEqual(
      expect.arrayContaining(['abacus_bead', 'incense_burner']),
    );
    expect(run1.newlyUnlockedWalkers).toEqual(
      expect.arrayContaining(['book_burner', 'thunder_disciple', 'faceless_actor']),
    );
    expect(run1.newlyUnlockedWicks).toEqual(
      expect.arrayContaining([...FUSION_UNLOCKABLE_DUAL_WICKS]),
    );
    // 失败不推进灯阶
    expect(run1.newMaxClearedTier).toBeNull();
    expect(getMaxSelectableLampTier(run1.save, 'lantern_bearer')).toBe(1);
    save = run1.save;

    // 2. 通关灯阶 1（20 夜）+ 达成 5 个传说灯芯条件 + 100k 分
    const run2 = recordRunResult(
      save,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        bossDefeatedNights: [7, 14, 20],
        cardsBurned: 12,
        maxFrostHeldOnCast: 4,
        straightCasts: 8,
        critsTriggered: 80,
        maxDistinctSectsOnNightWin: 4,
        highestSingleScore: 125_000,
      }),
      '2026-11-27T13:00:00.000Z',
    );
    expect(run2.newlyUnlockedAchievements).toEqual(
      expect.arrayContaining([
        'ach_defeat_night_14_boss',
        'ach_burn_12_cards',
        'ach_hold_4_frost',
        'ach_cast_8_straights',
        'ach_crit_80_run',
        'ach_4_sects_win_night',
        'ach_clear_night_20',
        'ach_score_100k',
      ]),
    );
    expect(run2.newlyUnlockedWalkers).toEqual(
      expect.arrayContaining(['formation_master', 'gambler']),
    );
    expect(run2.newlyUnlockedWicks).toEqual(
      expect.arrayContaining([...LEGENDARY_UNLOCKABLE_WICKS]),
    );
    // 通关灯阶 1 -> 自动解锁灯阶 2（且不影响其他行者灯阶进度）
    expect(run2.newMaxClearedTier).toBe(1);
    expect(getMaxSelectableLampTier(run2.save, 'lantern_bearer')).toBe(2);
    expect(getMaxSelectableLampTier(run2.save, 'book_burner')).toBe(1);
    save = run2.save;

    // 3. 通关灯阶 10 达成 ach_clear_tier_10，灯阶钳位至 10
    const run3 = recordRunResult(
      save,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 10,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        frozenEnemies: 100,
      }),
    );
    expect(run3.newlyUnlockedAchievements).toEqual(
      expect.arrayContaining(['ach_clear_tier_10', 'ach_freeze_100_enemies']),
    );
    expect(run3.save.unlockedAchievements).toHaveLength(15);
    expect(run3.save.unlockedWalkers).toHaveLength(7);
    expect(run3.save.unlockedWeapons).toHaveLength(8);
    expect(run3.save.unlockedWicks).toHaveLength(43);
    expect(getMaxSelectableLampTier(run3.save, 'lantern_bearer')).toBe(10);

    // 防跳级红线：每日挑战周末灯阶 5 通关绝不推进标准模式该行者 maxClearedTierByWalker
    const freshSave = createDefaultMetaSave();
    const dailyWin = recordRunResult(
      freshSave,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 5,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        isDailyChallenge: true,
        dailyDateKey: '2026-11-28',
      }),
    );
    expect(dailyWin.newMaxClearedTier).toBeNull();
    expect(dailyWin.save.maxClearedTierByWalker.lantern_bearer).toBe(0);
    expect(getMaxSelectableLampTier(dailyWin.save, 'lantern_bearer')).toBe(1);
  });
});

describe('meta/saveStore — 存档迁移、字段级清洗、损坏备份与 QuotaExceededError 容错', () => {
  it('v0 旧档平滑迁移至 v1，字段级清洗保留合法进度并自动补齐成就奖励', () => {
    const legacyV0 = {
      // 缺失 schemaVersion -> 识别为 v0
      walkers: ['lantern_bearer', 'invalid_walker_id'],
      achievements: ['ach_cast_15_ember_hands', 'unknown_ach'],
      clearedTiers: { lantern_bearer: 3, book_burner: 99, frost_wanderer: -2 },
      stats: { totalRuns: 7, totalFrozenEnemies: 42, totalKills: 'corrupted_string' },
      settings: { masterVolume: 1.8, sfxVolume: -0.5, bgmEnabled: false, screenShakeScale: 'bad' },
      dailyRecords: {
        '2026-11-27': { firstRunScore: 12000, bestScore: 15000, attempts: 2, cleared: true },
        'bad-date-key': { firstRunScore: 999 },
        '2026-02-31': { firstRunScore: 8888, bestScore: 8888, attempts: 1, cleared: true },
        '2026-02-29': { firstRunScore: 7777, bestScore: 7777, attempts: 1, cleared: true },
      },
    };

    const res = migrateMetaSave(legacyV0, '2026-11-27T14:00:00.000Z');
    expect(res.migrated).toBe(true);
    expect(res.recoveredFromCorruption).toBe(false);
    expect(res.data.schemaVersion).toBe(CURRENT_META_SCHEMA_VERSION);

    // 成就 ach_cast_15_ember_hands 应自动补齐 book_burner 解锁，且非法 ID 被清洗
    expect(res.data.unlockedWalkers).toContain('lantern_bearer');
    expect(res.data.unlockedWalkers).toContain('book_burner');
    expect(res.data.unlockedWalkers).not.toContain('invalid_walker_id');

    // 灯阶钳位 0..10
    expect(res.data.maxClearedTierByWalker.lantern_bearer).toBe(3);
    expect(res.data.maxClearedTierByWalker.book_burner).toBe(10);
    expect(res.data.maxClearedTierByWalker.frost_wanderer).toBe(0);

    // 合法统计保留，损坏字段单独回退 0
    expect(res.data.lifetimeStats.totalRuns).toBe(7);
    expect(res.data.lifetimeStats.totalFrozenEnemies).toBe(42);
    expect(res.data.lifetimeStats.totalKills).toBe(0);

    // 设置钳位 [0, 1]，缺失/损坏字段自动回退默认（含新增 graphicsQuality 与 reduceScreenMotion 旧档兼容补齐）
    expect(res.data.settings).toEqual({
      masterVolume: 1,
      sfxVolume: 0,
      bgmEnabled: false,
      graphicsQuality: DEFAULT_META_SETTINGS.graphicsQuality,
      reduceScreenMotion: DEFAULT_META_SETTINGS.reduceScreenMotion,
      screenShakeScale: DEFAULT_META_SETTINGS.screenShakeScale,
      showDamageNumbers: DEFAULT_META_SETTINGS.showDamageNumbers,
    });

    // 新增画质与减少屏幕震动字段：合法值完整持久化，非法值安全回退默认
    const customSettingsSave = {
      ...createDefaultMetaSave(),
      settings: {
        ...DEFAULT_META_SETTINGS,
        graphicsQuality: 'low' as const,
        reduceScreenMotion: true,
      },
    };
    const memSettings = createMemoryStorage();
    expect(saveMetaSave(memSettings, customSettingsSave).ok).toBe(true);
    const loadedCustom = loadMetaSave(memSettings);
    expect(loadedCustom.data.settings.graphicsQuality).toBe('low');
    expect(loadedCustom.data.settings.reduceScreenMotion).toBe(true);

    const badSettingsRes = migrateMetaSave({
      ...createDefaultMetaSave(),
      settings: {
        ...DEFAULT_META_SETTINGS,
        graphicsQuality: 'ultra_invalid',
        reduceScreenMotion: 'yes',
      },
    });
    expect(badSettingsRes.data.settings.graphicsQuality).toBe('high');
    expect(badSettingsRes.data.settings.reduceScreenMotion).toBe(false);

    // 合法每日记录保留，损坏键与伪造日历日期（2026-02-31 / 2026-02-29）均被清洗
    expect(res.data.dailyRecords['2026-11-27']?.firstRunScore).toBe(12000);
    expect(res.data.dailyRecords['bad-date-key']).toBeUndefined();
    expect(res.data.dailyRecords['2026-02-31']).toBeUndefined();
    expect(res.data.dailyRecords['2026-02-29']).toBeUndefined();
  });

  it('未来更高 schemaVersion 存档绝不抛错且保留合法进度与高版本号', () => {
    const futureRaw = {
      ...createDefaultMetaSave(),
      schemaVersion: 99,
      futureExtraField: { foo: 'bar' },
      lifetimeStats: { ...createDefaultMetaSave().lifetimeStats, totalKills: 8888 },
    };

    const res = migrateMetaSave(futureRaw);
    expect(res.migrated).toBe(false);
    expect(res.recoveredFromCorruption).toBe(false);
    expect(res.data.schemaVersion).toBe(99);
    expect(res.data.lifetimeStats.totalKills).toBe(8888);
  });

  it('loadMetaSave 遇损坏 JSON 自动备份原文至 META_BACKUP_KEY 并回退默认；saveMetaSave 兜底 QuotaExceededError', () => {
    const brokenJson = '{ "schemaVersion": 1, broken:::';
    const mem = createMemoryStorage({ [META_SAVE_KEY]: brokenJson });

    const loaded = loadMetaSave(mem, '2026-11-27T15:00:00.000Z');
    expect(loaded.recoveredFromCorruption).toBe(true);
    expect(loaded.backedUpCorrupted).toBe(true);
    expect(mem.getItem(META_BACKUP_KEY)).toBe(brokenJson);
    expect(loaded.data.schemaVersion).toBe(CURRENT_META_SCHEMA_VERSION);
    expect(loaded.data.unlockedWalkers).toEqual(['lantern_bearer']);

    // 正常保存与往返加载
    const saved = saveMetaSave(mem, loaded.data);
    expect(saved.ok).toBe(true);
    const reloaded = loadMetaSave(mem);
    expect(reloaded.recoveredFromCorruption).toBe(false);
    expect(reloaded.data).toEqual(loaded.data);

    // 模拟 QuotaExceededError：写操作绝不抛错
    const quotaStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError: storage full');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };
    const writeRes = saveMetaSave(quotaStorage, loaded.data);
    expect(writeRes.ok).toBe(false);
    expect(writeRes.error).toContain('QuotaExceededError');

    // null storage 安全降级
    expect(loadMetaSave(null).data.schemaVersion).toBe(CURRENT_META_SCHEMA_VERSION);
    expect(saveMetaSave(null, loaded.data).ok).toBe(false);
  });
});

describe('meta/dailyChallenge — UTC 确定性生成、工作日/周末灯阶与双轨计分', () => {
  it('UTC 日期校验、工作日/周末灯阶区间（2–3 vs 4–5）与跨日确定性复现', () => {
    expect(formatUtcDateKey(new Date(Date.UTC(2026, 10, 27, 23, 59, 59)))).toBe('2026-11-27');
    expect(isValidDateKey('2026-11-27')).toBe(true);
    expect(isValidDateKey('2026-02-29')).toBe(false); // 2026 非闰年
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(() => generateDailyChallenge('invalid')).toThrow();

    // 2026-11-27 = 周五 (工作日), 2026-11-28 = 周六 (周末), 2026-11-29 = 周日 (周末)
    expect(isUtcWeekend('2026-11-27')).toBe(false);
    expect(isUtcWeekend('2026-11-28')).toBe(true);
    expect(isUtcWeekend('2026-11-29')).toBe(true);

    const d1 = generateDailyChallenge('2026-11-27');
    const d2 = generateDailyChallenge('2026-11-27');
    expect(d1).toEqual(d2);
    expect(d1.isWeekend).toBe(false);
    expect(d1.lampTier).toBeGreaterThanOrEqual(2);
    expect(d1.lampTier).toBeLessThanOrEqual(3);
    expect(d1.blessingWickTemporary).toBe(false);
    expect(WICKS_BY_ID[d1.blessingWickId]).toBeDefined();

    const sat = generateDailyChallenge('2026-11-28');
    expect(sat.isWeekend).toBe(true);
    expect(sat.lampTier).toBeGreaterThanOrEqual(4);
    expect(sat.lampTier).toBeLessThanOrEqual(5);
    expect(sat.runSeed).not.toBe(d1.runSeed);

    // 扫描连续 60 天：验证工作日/周末灯阶纪律、全 6 行者与多条异象可触达
    const walkersSeen = new Set<string>();
    const anomaliesSeen = new Set<string>();
    const startMs = Date.UTC(2026, 0, 1);
    for (let day = 0; day < 60; day++) {
      const key = formatUtcDateKey(new Date(startMs + day * 86_400_000));
      const cfg = generateDailyChallenge(key);
      walkersSeen.add(cfg.walkerId);
      anomaliesSeen.add(cfg.anomaly.id);
      if (cfg.isWeekend) {
        expect([4, 5]).toContain(cfg.lampTier);
      } else {
        expect([2, 3]).toContain(cfg.lampTier);
      }
    }
    expect(walkersSeen.size).toBe(ALL_WALKER_IDS.length);
    expect(anomaliesSeen.size).toBe(DAILY_ANOMALIES.length);
  });

  it('computeDailyScore 与 recordDailyAttempt 双轨记录（锁定首局正式分 + 追踪重玩最高分）', () => {
    const scoreLose = computeDailyScore({
      victory: false,
      nightsCleared: 10,
      lampTier: 3,
      kills: 400,
      highestSingleScore: 8000,
      finalInkDrops: 30,
      remainingHpPct: 0,
    });
    const scoreWin = computeDailyScore({
      victory: true,
      nightsCleared: 20,
      lampTier: 3,
      kills: 1500,
      highestSingleScore: 180_000,
      finalInkDrops: 120,
      remainingHpPct: 0.75,
    });
    expect(scoreWin).toBeGreaterThan(scoreLose);

    const save0 = createDefaultMetaSave();

    // 首局正式分锁定为 scoreLose
    const attempt1 = recordDailyAttempt(
      save0,
      '2026-11-27',
      scoreLose,
      false,
      '2026-11-27T08:00:00.000Z',
    );
    expect(attempt1.isFirstRun).toBe(true);
    expect(attempt1.isNewBest).toBe(true);
    expect(attempt1.record).toEqual({
      dateKey: '2026-11-27',
      firstRunScore: scoreLose,
      bestScore: scoreLose,
      attempts: 1,
      cleared: false,
      firstCompletedAt: '2026-11-27T08:00:00.000Z',
      lastPlayedAt: '2026-11-27T08:00:00.000Z',
    });

    // 第 2 局重玩通关拿高分 -> firstRunScore 严格保持不变，bestScore 刷新、cleared 变 true
    const attempt2 = recordDailyAttempt(
      attempt1.save,
      '2026-11-27',
      scoreWin,
      true,
      '2026-11-27T09:00:00.000Z',
    );
    expect(attempt2.isFirstRun).toBe(false);
    expect(attempt2.isNewBest).toBe(true);
    expect(attempt2.record.firstRunScore).toBe(scoreLose);
    expect(attempt2.record.bestScore).toBe(scoreWin);
    expect(attempt2.record.attempts).toBe(2);
    expect(attempt2.record.cleared).toBe(true);
    expect(attempt2.record.firstCompletedAt).toBe('2026-11-27T08:00:00.000Z');
    expect(attempt2.record.lastPlayedAt).toBe('2026-11-27T09:00:00.000Z');

    // 第 3 局重玩得分更低 -> firstRunScore 与 bestScore 均不被覆盖，cleared 保持 true
    const attempt3 = recordDailyAttempt(
      attempt2.save,
      '2026-11-27',
      1234,
      false,
      '2026-11-27T10:00:00.000Z',
    );
    expect(attempt3.isFirstRun).toBe(false);
    expect(attempt3.isNewBest).toBe(false);
    expect(attempt3.record.firstRunScore).toBe(scoreLose);
    expect(attempt3.record.bestScore).toBe(scoreWin);
    expect(attempt3.record.attempts).toBe(3);
    expect(attempt3.record.cleared).toBe(true);
  });
});

describe('meta/starterDecks — 第二套起始牌组「蜡印残帙」成就解锁与旧档回填', () => {
  it('默认仅解锁素纸全帙；达成五更不灭同时解锁香炉与蜡印残帙；旧档含该成就时自动回填', () => {
    expect(INITIAL_UNLOCKED_DECKS).toEqual(['standard_40']);
    expect(ALL_STARTER_DECK_IDS).toEqual(['standard_40', 'wax_sealed_32']);

    const fresh = createDefaultMetaSave();
    expect(fresh.unlockedDecks).toEqual(['standard_40']);
    expect(getUnlockedPools(fresh).decks.has('standard_40')).toBe(true);
    expect(getUnlockedPools(fresh).decks.has('wax_sealed_32')).toBe(false);
    expect(getUnlockedPools(fresh, { unlockAllOverride: true }).decks.has('wax_sealed_32')).toBe(true);

    // 存活并通过第 5 夜 -> 触发 ach_survive_night_5，同时解锁香炉与蜡印残帙
    const res = recordRunResult(fresh, makeBaseRun({ nightReached: 6, nightsCleared: 5 }));
    expect(res.newlyUnlockedAchievements).toContain('ach_survive_night_5');
    expect(res.newlyUnlockedWeapons).toContain('incense_burner');
    expect(res.newlyUnlockedDecks).toEqual(['wax_sealed_32']);
    expect(res.save.unlockedDecks).toEqual(['standard_40', 'wax_sealed_32']);
    expect(getUnlockedPools(res.save).decks.has('wax_sealed_32')).toBe(true);

    // 旧存档已有 ach_survive_night_5 但无 unlockedDecks 字段 -> migrateMetaSave 自动回填 wax_sealed_32 且清洗非法项
    const legacySave = {
      schemaVersion: 1,
      unlockedAchievements: ['ach_survive_night_5'],
      unlockedWalkers: ['lantern_bearer'],
      unlockedWeapons: ['brush_edge', 'incense_burner'],
      unlockedDecks: ['bogus_deck_id'],
    };
    const migrated = migrateMetaSave(legacySave);
    expect(migrated.data.unlockedDecks).toEqual(['standard_40', 'wax_sealed_32']);

    // 旧存档未达成 ach_survive_night_5 -> 仅保底 standard_40
    const legacyUnachieved = migrateMetaSave({
      schemaVersion: 1,
      unlockedAchievements: [],
    });
    expect(legacyUnachieved.data.unlockedDecks).toEqual(['standard_40']);
  });
});

describe('meta/achievements — 首领击杀成就严格校验 bossDefeatedNights（绝不因到点过夜误发）', () => {
  it('N7/N14 到点过关但未真击杀 Boss（bossDefeatedNights 为空）不得解锁墨判伏诛/千灯熄尽；仅真击杀才解锁', () => {
    const fresh = createDefaultMetaSave();

    // 复现实机 N7 剩 37% 血到点放行、N14 未击杀、乃至 N20 放行通关但 bossDefeatedNights 为空
    const timeoutPass = recordRunResult(
      fresh,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: true,
        nightReached: 20,
        nightsCleared: 20,
        bossDefeatedNights: [],
      }),
      '2026-12-06T22:22:00.000Z',
    );
    expect(timeoutPass.newlyUnlockedAchievements).not.toContain('ach_defeat_night_7_boss');
    expect(timeoutPass.newlyUnlockedAchievements).not.toContain('ach_defeat_night_14_boss');
    expect(timeoutPass.newlyUnlockedWalkers).not.toContain('faceless_actor');
    expect(timeoutPass.newlyUnlockedWalkers).not.toContain('formation_master');

    // 仅当真实击杀第 7 夜纸面判官时解锁墨判伏诛与无面伶（不误发千灯熄尽）
    const killN7 = recordRunResult(
      fresh,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: false,
        nightReached: 8,
        nightsCleared: 7,
        bossDefeatedNights: [7],
      }),
      '2026-12-06T22:25:00.000Z',
    );
    expect(killN7.newlyUnlockedAchievements).toContain('ach_defeat_night_7_boss');
    expect(killN7.newlyUnlockedAchievements).not.toContain('ach_defeat_night_14_boss');
    expect(killN7.newlyUnlockedWalkers).toContain('faceless_actor');

    // 仅当真实击杀第 14 夜千灯阁时解锁千灯熄尽与阵图师
    const killN14 = recordRunResult(
      fresh,
      makeBaseRun({
        walkerId: 'lantern_bearer',
        lampTier: 1,
        victory: false,
        nightReached: 15,
        nightsCleared: 14,
        bossDefeatedNights: [14],
      }),
      '2026-12-06T22:28:00.000Z',
    );
    expect(killN14.newlyUnlockedAchievements).toContain('ach_defeat_night_14_boss');
    expect(killN14.newlyUnlockedAchievements).not.toContain('ach_defeat_night_7_boss');
    expect(killN14.newlyUnlockedWalkers).toContain('formation_master');
  });
});
