import { describe, expect, it } from 'vitest';
import {
  EXCLUSIVE_WICKS,
  HAND_BASE_STATS,
  SECTS,
  UNIVERSAL_WICKS,
  WALKERS_BY_ID,
  WICKS,
  WICKS_BY_ID,
  isWickAllowedForWalker,
} from '../../src/data';
import {
  createCardEngine,
  createInitialDeck,
  evaluateHand,
  scoreHand,
} from '../../src/sim/cards';
import type { Card, WalkerId, WickState } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core/rng';
import {
  createDefaultMetaSave,
  generateDailyChallenge,
  migrateMetaSave,
  recordRunResult,
} from '../../src/sim/meta';
import { createInitialShopPlayer, openNightShop } from '../../src/sim/shop';
import {
  computeBuildReadyHandCue,
  computeHandPreview,
  deriveWickPreviewStates,
  formatScoreStepBadge,
} from '../../src/ui/viewModels';
import { isWickStackCapped } from '../../src/ui/WickBarUI';

const EXISTING_SIX_WALKERS: readonly WalkerId[] = [
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
];

const EXCLUSIVE_FORMATION_IDS = new Set([
  'wick_array_stake',
  'wick_trigram_core',
  'wick_bagua_lantern',
]);

describe('Walker #7「阵图师」(formation_master) & 3 枚专属阵图灯芯完整闭环', () => {
  it('目录双轨校验与 isWickAllowedForWalker 隔离：40 通用 + 3 阵图师专属 = 43，既有 6 行者完全不可见', () => {
    expect(UNIVERSAL_WICKS).toHaveLength(40);
    expect(EXCLUSIVE_WICKS).toHaveLength(3);
    expect(WICKS).toHaveLength(43);
    expect(new Set(EXCLUSIVE_WICKS.map((w) => w.id))).toEqual(EXCLUSIVE_FORMATION_IDS);

    for (const wick of EXCLUSIVE_WICKS) {
      expect(wick.sect).toBe('misc');
      expect(wick.secondarySect).toBeUndefined();
      expect(wick.exclusiveWalkerIds).toEqual(['formation_master']);
      expect(isWickAllowedForWalker(wick, 'formation_master')).toBe(true);
      expect(isWickAllowedForWalker(wick, undefined)).toBe(false);
      for (const wid of EXISTING_SIX_WALKERS) {
        expect(isWickAllowedForWalker(wick, wid)).toBe(false);
      }
    }

    for (const wick of UNIVERSAL_WICKS) {
      expect(isWickAllowedForWalker(wick, 'formation_master')).toBe(true);
      expect(isWickAllowedForWalker(wick, undefined)).toBe(true);
    }

    const fm = WALKERS_BY_ID.formation_master;
    expect(fm.name).toBe('阵图师');
    expect(fm.weaponSlots).toBe(5);
    expect(fm.accentColor).toBe('#2E8B7A');
    expect(fm.signatureElement).toBeNull();
  });

  it('3 枚阵图灯芯精确计分与封顶护栏：散牌不引阵、双桩/三才阶梯、三才阵芯 ×1.84/+0.18 硬顶、八卦走马灯留 1 桩与 ×2.12 硬顶', () => {
    const pairCards: Card[] = [
      { id: 'c_e6', element: 'ember', rank: 6, seal: 'none' },
      { id: 'c_f6', element: 'frost', rank: 6, seal: 'none' },
    ];
    const highCards: Card[] = [{ id: 'c_e9', element: 'ember', rank: 9, seal: 'none' }];
    const pairEval = evaluateHand(pairCards);
    const highEval = evaluateHand(highCards);

    const scoreWith = (
      evalRes: ReturnType<typeof evaluateHand>,
      wicks: readonly WickState[],
      activeFormationNodes?: number,
      enemiesInsideFormation?: number,
    ) =>
      scoreHand(evalRes, {
        handStatsTable: HAND_BASE_STATS,
        wicks,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        heldCards: [],
        walkerId: 'formation_master',
        activeFormationNodes,
        enemiesInsideFormation,
        rng: new SeededRng('formation-score-test'),
      });

    // 1. 落子灯（wick_array_stake）
    const stakeWick: WickState[] = [{ id: 'wick_array_stake', sect: 'misc', stacks: 0 }];
    const basePair = scoreWith(pairEval, [], 3, 4);
    const stakeHigh3 = scoreWith(highEval, stakeWick, 3, 4);
    const baseHigh3 = scoreWith(highEval, [], 3, 4);
    expect(stakeHigh3.finalScore).toBe(baseHigh3.finalScore); // 散牌不触发

    const stakePair1 = scoreWith(pairEval, stakeWick, 1, 2);
    expect(stakePair1.finalChips).toBe(basePair.finalChips);
    expect(stakePair1.finalMult).toBe(basePair.finalMult);

    const stakePair2 = scoreWith(pairEval, stakeWick, 2, 2);
    expect(stakePair2.finalChips - basePair.finalChips).toBe(28);
    // pair 牌型终乘威能系数为 1.1×，+4 倍率折算到 finalMult 为 +4.4
    expect(stakePair2.finalMult - basePair.finalMult).toBeCloseTo(4 * 1.1, 4);

    const stakePair3 = scoreWith(pairEval, stakeWick, 3, 2);
    expect(stakePair3.finalChips - basePair.finalChips).toBe(28);
    expect(stakePair3.finalMult - basePair.finalMult).toBeCloseTo(7 * 1.1, 4);

    // 2. 三才阵芯（wick_trigram_core）
    const trigramWick: WickState[] = [{ id: 'wick_trigram_core', sect: 'misc', stacks: 0 }];
    const triPair2 = scoreWith(pairEval, trigramWick, 2, 6);
    expect(triPair2.finalMult).toBe(basePair.finalMult);
    expect(triPair2.spellModifiers.formationDetonateBonusMult).toBeUndefined();

    const triHigh3 = scoreWith(highEval, trigramWick, 3, 10);
    expect(triHigh3.finalScore).toBe(baseHigh3.finalScore);
    expect(triHigh3.spellModifiers.formationDetonateBonusMult).toBeUndefined();

    const triPair3Zero = scoreWith(pairEval, trigramWick, 3, 0);
    expect(triPair3Zero.finalMult).toBe(basePair.finalMult);
    expect(triPair3Zero.spellModifiers.formationDetonateBonusMult).toBeCloseTo(0.18, 4);

    const triPair3Four = scoreWith(pairEval, trigramWick, 3, 4);
    expect(triPair3Four.finalMult / basePair.finalMult).toBeCloseTo(1.48, 4);
    expect(triPair3Four.spellModifiers.formationDetonateBonusMult).toBeCloseTo(0.18, 4);

    const triPair3Swarm = scoreWith(pairEval, trigramWick, 3, 25);
    expect(triPair3Swarm.finalMult / basePair.finalMult).toBeCloseTo(1.84, 4); // 7 怪硬封顶 ×1.84

    // 非有限/负值输入 fail-closed 为 0
    const triPairNan = scoreWith(pairEval, trigramWick, Number.NaN, Number.POSITIVE_INFINITY);
    expect(triPairNan.finalMult).toBe(basePair.finalMult);
    expect(triPairNan.spellModifiers.formationDetonateBonusMult).toBeUndefined();

    // 3. 八卦走马灯（wick_bagua_lantern）
    const bagua0: WickState[] = [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 }];
    expect(scoreWith(pairEval, bagua0, 3, 0).spellModifiers.formationKeepNodes).toBe(1);
    expect(scoreWith(pairEval, bagua0, 2, 0).spellModifiers.formationKeepNodes).toBeUndefined();
    expect(scoreWith(highEval, bagua0, 3, 0).spellModifiers.formationKeepNodes).toBeUndefined();

    const bagua5: WickState[] = [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 5 }];
    expect(scoreWith(pairEval, bagua5, 0, 0).finalMult / basePair.finalMult).toBeCloseTo(1.4, 4);

    const bagua30: WickState[] = [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 30 }];
    expect(scoreWith(pairEval, bagua30, 0, 0).finalMult / basePair.finalMult).toBeCloseTo(2.12, 4);
    expect(isWickStackCapped(WICKS_BY_ID.wick_bagua_lantern, 13)).toBe(false);
    expect(isWickStackCapped(WICKS_BY_ID.wick_bagua_lantern, 14)).toBe(true);
  });

  it('CardEngine.onCombatEvent(formation_detonated) 叠层、门槛校验、同 tick 限 1 次与 cast/preview 上下文透传', () => {
    const rng = new SeededRng('formation-engine-test');
    const engine = createCardEngine({
      deck: createInitialDeck(),
      rng,
      walkerId: 'formation_master',
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    engine.setEquippedWicks([{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 }]);
    engine.drawCards(6, 8, rng);

    // 1 桩引爆或 0 命中均不叠层
    const rSingle = engine.onCombatEvent(
      { type: 'formation_detonated', tick: 60, nodeCount: 1, enemiesHit: 3, x: 100, y: 100 },
      8,
      rng,
    );
    expect(rSingle.wickTriggers).toHaveLength(0);
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    const rMiss = engine.onCombatEvent(
      { type: 'formation_detonated', tick: 70, nodeCount: 3, enemiesHit: 0, x: 100, y: 100 },
      8,
      rng,
    );
    expect(rMiss.wickTriggers).toHaveLength(0);
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    // >=2 桩且命中 >=1 敌：叠 +1 层；同 tick 重发被 maxPerTick=1 拦下
    const rHit1 = engine.onCombatEvent(
      { type: 'formation_detonated', tick: 120, nodeCount: 2, enemiesHit: 2, x: 100, y: 100 },
      8,
      rng,
    );
    expect(rHit1.wickTriggers).toEqual([
      { wickId: 'wick_bagua_lantern', trigger: 'on_formation_detonate' },
    ]);
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

    const rDupSameTick = engine.onCombatEvent(
      { type: 'formation_detonated', tick: 120, nodeCount: 3, enemiesHit: 4, x: 100, y: 100 },
      8,
      rng,
    );
    expect(rDupSameTick.wickTriggers).toHaveLength(0);
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

    // 新 tick 再次命中 -> 2 层，且 preview 实时透传 activeFormationNodes / enemiesInsideFormation
    const rHit2 = engine.onCombatEvent(
      { type: 'formation_detonated', tick: 240, nodeCount: 3, enemiesHit: 5, x: 100, y: 100 },
      8,
      rng,
    );
    expect(rHit2.updatedWickStacks[0]!.stacks).toBe(2);

    const hand = engine.getHand();
    let pairIdx: [number, number] | null = null;
    for (let i = 0; i < hand.length && !pairIdx; i++) {
      for (let j = i + 1; j < hand.length; j++) {
        if (hand[i]!.rank === hand[j]!.rank) {
          pairIdx = [i, j];
          break;
        }
      }
    }
    if (!pairIdx) {
      engine.drawCards(2, 8, rng);
      const h2 = engine.getHand();
      for (let i = 0; i < h2.length && !pairIdx; i++) {
        for (let j = i + 1; j < h2.length; j++) {
          if (h2[i]!.rank === h2[j]!.rank) {
            pairIdx = [i, j];
            break;
          }
        }
      }
    }
    expect(pairIdx).not.toBeNull();
    const preview = engine.preview(pairIdx!, {
      night: 4,
      inkDrops: 50,
      killsThisRun: 20,
      walkerId: 'formation_master',
      wicks: [{ id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 }],
      manualLevels: {
        high_card: 1,
        pair: 1,
        two_pair: 1,
        three_of_a_kind: 1,
        straight: 1,
        flush: 1,
        full_house: 1,
        four_of_a_kind: 1,
        straight_flush: 1,
        five_of_a_kind: 1,
      },
      frozenTargetCount: 0,
      activeFormationNodes: 3,
      enemiesInsideFormation: 4,
    });
    expect(preview).not.toBeNull();
    expect(preview!.spellModifiers?.formationKeepNodes).toBe(1);
    expect(preview!.steps.some((s) => s.sourceId === 'wick_bagua_lantern' && s.xMult === 1.16)).toBe(true);
  });

  it('ShopEngine 隔离零泄漏与阵图师亲和邂逅 + 每日挑战赐福池零错配', () => {
    // 既有 6 行者跨夜全量开店绝不刷出任何阵图师专属灯芯
    for (const wid of EXISTING_SIX_WALKERS) {
      const player = createInitialShopPlayer(wid);
      const rng = new SeededRng(`shop-isolation-${wid}`);
      for (let night = 1; night <= 10; night++) {
        const shop = openNightShop(night, player, [], rng);
        for (const slot of shop.slots) {
          if (slot.category === 'wick') {
            expect(EXCLUSIVE_FORMATION_IDS.has(slot.wickId)).toBe(false);
          }
        }
      }
    }

    // 阵图师在夜市可正常邂逅全部 3 枚专属灯芯（落子灯 N1 起、三才阵芯 N2 起、八卦走马灯 N3 起；中后期权重提升）
    const fmPlayer = createInitialShopPlayer('formation_master');
    const seenExclusive = new Set<string>();
    const fmRng = new SeededRng('shop-formation-master-pool');
    for (let i = 0; i < 300; i++) {
      const night = i < 20 ? 1 : i < 40 ? 2 : 14;
      const shop = openNightShop(night, fmPlayer, [], fmRng);
      for (const slot of shop.slots) {
        if (slot.category === 'wick' && EXCLUSIVE_FORMATION_IDS.has(slot.wickId)) {
          if (slot.wickId === 'wick_trigram_core') expect(night).toBeGreaterThanOrEqual(2);
          if (slot.wickId === 'wick_bagua_lantern') expect(night).toBeGreaterThanOrEqual(3);
          seenExclusive.add(slot.wickId);
        }
      }
    }
    expect(seenExclusive).toEqual(EXCLUSIVE_FORMATION_IDS);

    // 每日挑战 60 天连续日期均绝不给非阵图师塞入专属阵图赐福灯芯
    for (let day = 1; day <= 60; day++) {
      const dt = new Date(Date.UTC(2026, 0, day));
      const key = dt.toISOString().slice(0, 10);
      const daily = generateDailyChallenge(key);
      expect(EXCLUSIVE_FORMATION_IDS.has(daily.blessingWickId)).toBe(false);
    }
  });

  it('旧存档平滑迁移 formation_master: 0 + N14 成就「千灯熄尽」精准解锁阵图师 + UI 实时预览', () => {
    // 1. 缺 formation_master 键的旧 v1 存档无损迁移
    const legacyRaw = {
      ...createDefaultMetaSave(),
      maxClearedTierByWalker: {
        lantern_bearer: 4,
        book_burner: 2,
        frost_wanderer: 0,
        thunder_disciple: 0,
        faceless_actor: 1,
        gambler: 0,
      },
    };
    const migrated = migrateMetaSave(legacyRaw);
    expect(migrated.recoveredFromCorruption).toBe(false);
    expect(migrated.data.maxClearedTierByWalker.formation_master).toBe(0);
    expect(migrated.data.maxClearedTierByWalker.lantern_bearer).toBe(4);

    // 2. 击败第 14 夜千灯阁（即使第 15 夜败北）精准解锁 ach_defeat_night_14_boss 与阵图师
    const n14Res = recordRunResult(createDefaultMetaSave(), {
      walkerId: 'lantern_bearer',
      lampTier: 1,
      victory: false,
      nightReached: 15,
      nightsCleared: 14,
      bossDefeatedNights: [7, 14],
      kills: 400,
      frozenEnemies: 0,
      cardsCast: 80,
      fusionsTriggered: 0,
      cardsBurned: 0,
      highestSingleScore: 15000,
      emberPrimaryCasts: 0,
      maxThunderChain: 0,
      maxFrostHeldOnCast: 0,
      straightCasts: 0,
      critsTriggered: 0,
      maxDistinctSectsOnNightWin: 1,
    });
    expect(n14Res.newlyUnlockedAchievements).toContain('ach_defeat_night_14_boss');
    expect(n14Res.newlyUnlockedWalkers).toContain('formation_master');
    expect(n14Res.save.unlockedWalkers).toContain('formation_master');

    // 3. HandPreview & WickBarUI 预览精准区分「需成牌引阵」「需≥2墨桩」「需三才3桩」与激活态
    const hand: Card[] = [
      { id: 'h1', element: 'ember', rank: 5, seal: 'none' },
      { id: 'h2', element: 'frost', rank: 5, seal: 'none' },
      { id: 'h3', element: 'thunder', rank: 9, seal: 'none' },
    ];
    const formationWicks: WickState[] = [
      { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
      { id: 'wick_bagua_lantern', sect: 'misc', stacks: 3 },
    ];

    const previewHigh = computeHandPreview(hand, [2], {
      wicks: formationWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 5,
    });
    const highStates = deriveWickPreviewStates(formationWicks, previewHigh, WICKS_BY_ID);
    expect(highStates).not.toBeNull();
    expect(highStates![0]!.status).toBe('condition_unmet');
    expect(highStates![0]!.badgeText).toBe('需成牌引阵');
    expect(highStates![1]!.status).toBe('condition_unmet');
    expect(highStates![1]!.badgeText).toBe('需成牌引阵');

    const previewPair1 = computeHandPreview(hand, [0, 1], {
      wicks: formationWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 1,
      enemiesInsideFormation: 5,
    });
    const pair1States = deriveWickPreviewStates(formationWicks, previewPair1, WICKS_BY_ID);
    expect(pair1States).not.toBeNull();
    expect(pair1States![0]!.status).toBe('condition_unmet');
    expect(pair1States![0]!.badgeText).toBe('需≥2墨桩');
    expect(pair1States![1]!.status).toBe('condition_unmet');
    expect(pair1States![1]!.badgeText).toBe('需三才3桩');

    const previewPair3 = computeHandPreview(hand, [0, 1], {
      wicks: formationWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 5,
    });
    const pair3States = deriveWickPreviewStates(formationWicks, previewPair3, WICKS_BY_ID);
    expect(pair3States).not.toBeNull();
    expect(pair3States![0]!.status).toBe('will_trigger');
    expect(pair3States![1]!.status).toBe('will_trigger');
    expect(pair3States![2]!.status).toBe('will_trigger');

    // 4. P1 回归：八卦走马灯 0 层在散牌/2 桩给清晰引阵指引、3 桩成牌显「留1桩」；三才阵芯 3 桩 0 敌显「引阵+18%」
    const zeroStackWicks: WickState[] = [
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
      { id: 'wick_bagua_lantern', sect: 'misc', stacks: 0 },
    ];
    const pHigh0 = computeHandPreview(hand, [2], {
      wicks: zeroStackWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 0,
    });
    const stHigh0 = deriveWickPreviewStates(zeroStackWicks, pHigh0, WICKS_BY_ID)!;
    expect(stHigh0[1]!.status).toBe('condition_unmet');
    expect(stHigh0[1]!.badgeText).toBe('需成牌引阵');

    const pPair2Zero = computeHandPreview(hand, [0, 1], {
      wicks: zeroStackWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 2,
      enemiesInsideFormation: 4,
    });
    const stPair2Zero = deriveWickPreviewStates(zeroStackWicks, pPair2Zero, WICKS_BY_ID)!;
    expect(stPair2Zero[1]!.status).toBe('condition_unmet');
    expect(stPair2Zero[1]!.badgeText).toBe('需三才3桩');

    const pPair3Zero = computeHandPreview(hand, [0, 1], {
      wicks: zeroStackWicks,
      walkerId: 'formation_master',
      activeFormationNodes: 3,
      enemiesInsideFormation: 0,
    })!;
    const stPair3Zero = deriveWickPreviewStates(zeroStackWicks, pPair3Zero, WICKS_BY_ID)!;
    expect(stPair3Zero[0]!.status).toBe('will_trigger');
    expect(stPair3Zero[0]!.badgeText).toBe('引阵+18%');
    expect(stPair3Zero[1]!.status).toBe('will_trigger');
    expect(stPair3Zero[1]!.badgeText).toBe('留1桩');
    const trigramStep = pPair3Zero.scoringResult.steps.find((s) => s.sourceId === 'wick_trigram_core')!;
    const baguaStep = pPair3Zero.scoringResult.steps.find((s) => s.sourceId === 'wick_bagua_lantern')!;
    expect(formatScoreStepBadge(trigramStep, WICKS_BY_ID).badgeText).toBe('引阵+18%');
    expect(formatScoreStepBadge(baguaStep, WICKS_BY_ID).badgeText).toBe('留1桩');

    // 5. P1 回归：computeBuildReadyHandCue 透传 activeFormationNodes / enemiesInsideFormation，与选牌后实算 1:1 一致
    const straightHand: Card[] = [
      { id: 's4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 's5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 's6', element: 'frost', rank: 6, seal: 'none' },
      { id: 's7', element: 'ember', rank: 7, seal: 'none' },
      { id: 's8', element: 'shadow', rank: 8, seal: 'none' },
    ];
    const mixedWicks: WickState[] = [
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
    ];
    const readyCtx = {
      wicks: mixedWicks,
      walkerId: 'formation_master' as const,
      activeFormationNodes: 3,
      enemiesInsideFormation: 5,
    };
    const readyCue = computeBuildReadyHandCue(straightHand, mixedWicks, WICKS_BY_ID, SECTS, readyCtx);
    expect(readyCue).not.toBeNull();
    const recIdx = readyCue!.recommendedCardIds.map((id) => straightHand.findIndex((c) => c.id === id));
    const selectedPreview = computeHandPreview(straightHand, recIdx, readyCtx)!;
    expect(readyCue!.estimatedScore).toBe(selectedPreview.estimatedScore);
  });
});
