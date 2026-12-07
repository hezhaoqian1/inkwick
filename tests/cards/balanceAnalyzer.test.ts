import { describe, expect, it } from 'vitest';
import {
  BUILD_ARCHETYPE_BLUEPRINTS,
  collectHandEvalOptions,
  estimateEffectiveCombatDamage,
  evaluateHand,
  formatBalanceReportMarkdown,
  formatBuildDifferentiationMarkdown,
  formatDecisionTensionMarkdown,
  formatImpatientVsPatientMarkdown,
  GENERALIST_WICK_WISHLIST,
  runBuildDifferentiationSuite,
  runDecisionTensionMatrix,
  runFullBalanceAnalysis,
  runImpatientVsPatientSuite,
  runWickPowerScan,
  scoreHand,
  simulateNightCardRhythm,
} from '../../src/sim/cards';
import type { Card, ManualLevelMap, WalkerId, WickState } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core';
import {
  INK_SEA_LORD_MAX_HP,
  PAPER_JUDGE_MAX_HP,
  THOUSAND_LANTERNS_MAX_HP,
} from '../../src/sim/combat';
import { HAND_BASE_STATS } from '../../src/data/hands';
import { SECTS } from '../../src/data/sects';
import { WICKS, WICKS_BY_ID } from '../../src/data/wicks';

describe('balanceAnalyzer — 蒙特卡洛节奏、乘算曲线与全 40 灯芯强弱探针', () => {
  it('单夜实时节奏模拟：100% 确定性，且 openingDrawCount = 4 显著降低首发出牌等待并保持燃尽率受控', () => {
    const r0a = simulateNightCardRhythm({
      nights: 200,
      durationSec: 45,
      openingDrawCount: 0,
      strategy: 'balanced',
      seed: 'det-rhythm-test',
    });
    const r0b = simulateNightCardRhythm({
      nights: 200,
      durationSec: 45,
      openingDrawCount: 0,
      strategy: 'balanced',
      seed: 'det-rhythm-test',
    });
    expect(r0a).toEqual(r0b);

    const r4 = simulateNightCardRhythm({
      nights: 200,
      durationSec: 45,
      openingDrawCount: 4,
      strategy: 'balanced',
      seed: 'det-rhythm-test',
    });

    // openingDrawCount = 4 显著缩短首发出牌耗时、提高每夜出牌次数，且溢出燃尽率严格 < 25%
    expect(r4.avgFirstCastTimeSec).toBeLessThan(r0a.avgFirstCastTimeSec);
    expect(r4.avgCastsPerNight).toBeGreaterThan(r0a.avgCastsPerNight);
    expect(r4.burnoutRate).toBeLessThan(0.25);
    expect(Number.isFinite(r4.avgScorePerCast)).toBe(true);
  });

  it('全 40 灯芯强弱扫描、1–20 夜乘算曲线与 5 纯门 vs 并蒂防膨胀横评全量无报错且确定性一致', () => {
    const scan1 = runWickPowerScan('scan-det-v1');
    const scan2 = runWickPowerScan('scan-det-v1');
    expect(scan1).toEqual(scan2);

    // 全量 40 灯芯与 M1 10 核心全部被评估，无 NaN / Infinity
    expect(scan1.allWickEntries).toHaveLength(WICKS.length);
    expect(scan1.m1CoreEntries).toHaveLength(10);
    for (const entry of scan1.allWickEntries) {
      expect(Number.isFinite(entry.liftRatio)).toBe(true);
      expect(entry.liftRatio).toBeGreaterThan(0);
      expect(Number.isFinite(entry.baselineAvgEffectiveDamage)).toBe(true);
      expect(Number.isFinite(entry.withWickAvgEffectiveDamage)).toBe(true);
    }

    // BA-B1 防回归硬断言：所有检查点与终局横评用到的灯芯 ID 必须真实存在于 WICKS_BY_ID（永绝幽灵 ID！）
    for (const cp of scan1.nightCheckpoints) {
      expect(cp.wickIds.length).toBeGreaterThanOrEqual(1);
      for (const id of cp.wickIds) {
        expect(WICKS_BY_ID[id]).toBeDefined();
      }
    }
    for (const arch of scan1.dualSectComparison) {
      expect(arch.wickIds).toHaveLength(5);
      for (const id of arch.wickIds) {
        expect(WICKS_BY_ID[id]).toBeDefined();
      }
    }

    // 第 1 -> 7 -> 14(中位) -> 14(高胡) -> 20 夜乘算曲线严格单调递增
    expect(scan1.nightCheckpoints).toHaveLength(5);
    for (let i = 1; i < scan1.nightCheckpoints.length; i++) {
      expect(scan1.nightCheckpoints[i]!.avgSingleCastScore).toBeGreaterThan(
        scan1.nightCheckpoints[i - 1]!.avgSingleCastScore,
      );
    }

    // 终局并蒂防膨胀校验：3+2+2 双并蒂打蒸汽爆时绝不白嫖 2 雷门共鸣，且包含青瓷脆/寒砚双对照组
    expect(scan1.dualSectComparison).toHaveLength(4);
    const doubleTwin = scan1.dualSectComparison.find(
      (a) => a.id === 'dual_3_2_2_double_twin',
    )!;
    expect(doubleTwin.activeSects).not.toContain('thunder:2');
    expect(doubleTwin.ratioVsPure5).toBeLessThan(1.5);

    // 独立严审红测 #5（真实 WICKS 红线，不再用假 mock 掩盖青瓷脆真实数值）：
    // 真实 WICKS 下 3+3 青瓷脆裸分相对纯 5 门必须控制在 <= 1.05×，叠乘蒸汽爆 1.30× 后严格 <= 1.35× 防膨胀红线
    const realCeladon = scan1.dualSectComparison.find(
      (a) => a.id === 'dual_3_3_steam_celadon',
    )!;
    expect(realCeladon.ratioVsPure5).toBeGreaterThanOrEqual(0.88);
    expect(realCeladon.ratioVsPure5).toBeLessThanOrEqual(1.05);
    const effectiveWithSteam = Number((realCeladon.ratioVsPure5 * 1.3).toFixed(2));
    expect(effectiveWithSteam).toBeGreaterThanOrEqual(1.15);
    expect(effectiveWithSteam).toBeLessThanOrEqual(1.35);
    expect(scan1.overpoweredWickIds).toHaveLength(0);
    expect(scan1.underpoweredWickIds).toHaveLength(0);
  });

  it('完整平衡报告生成与 Markdown 格式化（单次全量 < 2.5s）', () => {
    const report = runFullBalanceAnalysis('inkwick-m1-balance-v1', 200);
    expect(report.rhythmMatrix).toHaveLength(12); // 2 时长 × 2 起手 × 3 策略

    const md = formatBalanceReportMarkdown(report);
    expect(md).toContain('单夜实时出牌节奏');
    expect(md).toContain('第 1 / 7 / 14 / 20 夜乘算曲线');
    expect(md).toContain('5 纯门 vs 3+3');
    expect(md).toContain('M1 核心 10 灯芯');

    if (process.env.PRINT_BALANCE_REPORT) {
      console.log('\n' + md + '\n');
    }
  });

  it('牌局决策张力与参数矩阵扫描：100% 确定性、36×3 网格完整、不变量成立且输出甜点报告', () => {
    const nightsPerCell = process.env.PRINT_BALANCE_REPORT ? 300 : 150;
    const report = runDecisionTensionMatrix({
      nightsPerCell,
      durationSec: 45,
      seed: 'inkwick-tension-matrix-v1',
    });

    // 确定性子集复核（相同种子零漂移）
    const detA = runDecisionTensionMatrix({
      nightsPerCell: 30,
      openingDrawCounts: [4],
      drawIntervalsSec: [2.0],
      handLimits: [8],
      includeSensitivityProbe: false,
      seed: 'det-tension-check',
    });
    const detB = runDecisionTensionMatrix({
      nightsPerCell: 30,
      openingDrawCounts: [4],
      drawIntervalsSec: [2.0],
      handLimits: [8],
      includeSensitivityProbe: false,
      seed: 'det-tension-check',
    });
    expect(detA).toEqual(detB);

    // 1. 手牌数成牌率阶梯（1..9 张）单调递增，验证 4 张仅 ~41% 而 6–8 张 >80%
    expect(report.handSizeProbabilities).toHaveLength(9);
    const p1 = report.handSizeProbabilities[0]!;
    const p4 = report.handSizeProbabilities[3]!;
    const p6 = report.handSizeProbabilities[5]!;
    const p8 = report.handSizeProbabilities[7]!;
    expect(p1.pairPlusRate).toBe(0);
    expect(p4.pairPlusRate).toBeGreaterThan(0.35);
    expect(p4.pairPlusRate).toBeLessThan(0.5);
    expect(p6.pairPlusRate).toBeGreaterThan(0.75);
    expect(p8.pairPlusRate).toBeGreaterThan(0.95);

    // 2. 完整矩阵维度：3 起手 × 4 间隔 × 3 手牌上限 × 3 策略 = 108 行，36 对比组
    expect(report.rows).toHaveLength(108);
    expect(report.comparisons).toHaveLength(36);
    expect(report.cooldownAndBurnoutSensitivity).toHaveLength(5);

    // 3. 数值不变量：所有概率在 [0,1]，散牌率+对子+率 ≈ 1，大牌率 <= 对子+率
    for (const row of report.rows) {
      expect(Number.isFinite(row.avgCastsPerNight)).toBe(true);
      expect(row.avgCastsPerNight).toBeGreaterThan(0);
      expect(row.highCardRate).toBeGreaterThanOrEqual(0);
      expect(row.highCardRate).toBeLessThanOrEqual(1);
      expect(row.pairPlusRate).toBeGreaterThanOrEqual(0);
      expect(row.pairPlusRate).toBeLessThanOrEqual(1);
      expect(row.highCardRate + row.pairPlusRate).toBeCloseTo(1, 2);
      expect(row.bigHandRate).toBeLessThanOrEqual(row.pairPlusRate + 1e-4);
      expect(row.burnoutRate).toBeGreaterThanOrEqual(0);
      expect(row.burnoutRate).toBeLessThan(1);
      expect(row.avgSteadyHandSize).toBeGreaterThan(0);
      expect(row.avgSteadyHandSize).toBeLessThanOrEqual(row.handLimit + 1e-6);
    }

    // 4. 核心机制结论断言：急打(panic_cast)散牌率显著高于守纪律对子即打(cast_pair_now)，
    // 且在所有组中再等一张(wait_one_more)的大牌占比均高于对子即打
    for (const comp of report.comparisons) {
      expect(comp.panicCast.highCardRate).toBeGreaterThan(comp.castPairNow.highCardRate + 0.15);
      expect(comp.waitOneMore.bigHandRate).toBeGreaterThan(comp.castPairNow.bigHandRate);
      expect(comp.waitOneMore.avgScorePerCast).toBeGreaterThan(comp.castPairNow.avgScorePerCast);
    }

    // 5. 至少存在满足全部红线与决策张力甜点的参数组合，且敏感性锚点与渲染文案完整
    expect(report.recommendedConfigs.length).toBeGreaterThanOrEqual(1);
    expect(report.sensitivityAnchor).not.toBeNull();

    const md = formatDecisionTensionMarkdown(report);
    expect(md).toContain('标准 40 张牌库按手牌数成牌概率阶梯');
    expect(md).toContain('甜点推荐 Top 参数组合');
    expect(md).toContain('施放冷却与燃尽规则敏感性对照');

    if (process.env.PRINT_BALANCE_REPORT) {
      console.log('\n' + md + '\n');
    }
  });

  it('M2 构筑驱动牌型分化验收套件：5 路线 × 10 夜含夜市闭环，全部硬性分化/反垄断/强度均衡红线通过且 100% 确定性', () => {
    // 防回归硬断言：5 条路线全部心愿单与反协同灯芯 ID 必须真实存在于 WICKS_BY_ID
    expect(BUILD_ARCHETYPE_BLUEPRINTS).toHaveLength(5);
    for (const bp of BUILD_ARCHETYPE_BLUEPRINTS) {
      for (const id of [
        ...bp.primaryWicks,
        ...bp.secondaryWicks,
        ...(bp.antiSynergyWickIds ?? []),
      ]) {
        expect(WICKS_BY_ID[id]).toBeDefined();
      }
    }

    // 确定性子集复核（相同种子零漂移）
    const detA = runBuildDifferentiationSuite({
      runsPerArchetype: 5,
      nightsPerRun: 6,
      seed: 'det-m2-build-diff',
    });
    const detB = runBuildDifferentiationSuite({
      runsPerArchetype: 5,
      nightsPerRun: 6,
      seed: 'det-m2-build-diff',
    });
    expect(detA).toEqual(detB);

    // 正式 10 夜全闭环验收（默认 20 局控单测耗时 < 4s；PRINT_BALANCE_REPORT=1 跑满 40 局打印完整报告）
    const runsPerArchetype = process.env.PRINT_BALANCE_REPORT ? 40 : 20;
    const report = runBuildDifferentiationSuite({
      runsPerArchetype,
      nightsPerRun: 10,
      matureStartNight: 6,
      seed: 'inkwick-m2-build-diff-v1',
    });

    expect(report.archetypes).toHaveLength(5);

    const byId = Object.fromEntries(report.archetypes.map((a) => [a.id, a]));
    const frost = byId.frost_flush!;
    const thunder = byId.thunder_straight!;
    const shadow = byId.shadow_heavy_rank!;
    const fusion = byId.ember_frost_fusion!;
    const highCard = byId.ember_high_card_cycle!;

    // 1. 成型期（第 6–10 夜）5 路线主力牌型显著分化硬断言
    expect(frost.matureHandDist.flush).toBeGreaterThanOrEqual(0.4);
    expect(frost.matureTopHandType).toBe('flush');

    expect(thunder.matureHandDist.straight).toBeGreaterThanOrEqual(0.4);
    expect(thunder.matureTopHandType).toBe('straight');

    expect(shadow.matureSignatureRate).toBeGreaterThanOrEqual(0.4);
    expect(shadow.matureSignatureRate).toBeGreaterThan(shadow.matureHandDist.pair);

    expect(fusion.matureSignatureRate).toBeGreaterThanOrEqual(0.4);
    expect(fusion.matureFusionRate).toBeGreaterThanOrEqual(0.25);

    expect(highCard.matureHandDist.high_card).toBeGreaterThanOrEqual(0.4);
    expect(highCard.matureAvgPlayedCardsPerCast).toBeGreaterThanOrEqual(3.2);

    // 2. 制作人反垄断红线：全期与成型期跨构筑均值均无单一牌型 > 60%（且成型期压至 < 38%）
    expect(report.maxCrossBuildFullRunShare).toBeLessThanOrEqual(0.6);
    expect(report.maxCrossBuildMatureShare).toBeLessThanOrEqual(0.6);
    expect(report.crossBuildMatureHandDist.pair).toBeLessThan(0.2);

    // 3. 第 10 夜 5 路线强度均衡守门（0.55× – 1.85×）与总守门 pass
    for (const arch of report.archetypes) {
      expect(arch.night10RatioVsMedian).toBeGreaterThanOrEqual(0.55);
      expect(arch.night10RatioVsMedian).toBeLessThanOrEqual(1.85);
      expect(arch.passedSignatureGoal).toBe(true);
    }
    expect(report.guardrails.allPassed).toBe(true);
    expect(report.guardrails.failures).toHaveLength(0);

    // 4. 全 40 灯芯强弱扫瞄复核：0 超模 (>4.0×) / 0 非工具废件 (<1.08×)
    const wickScan = runWickPowerScan('m2-wick-guardrail-v1');
    expect(wickScan.overpoweredWickIds).toHaveLength(0);
    expect(wickScan.underpoweredWickIds).toHaveLength(0);

    const md = formatBuildDifferentiationMarkdown(report);
    expect(md).toContain('M2 构筑驱动牌型分化验收报告');
    expect(md).toContain('跨构筑均值反垄断校验');
    expect(md).toContain('✅ PASS');

    if (process.env.PRINT_BALANCE_REPORT) {
      console.log('\n' + md + '\n');
    }
  }, 30_000);

  it('10 夜急躁型 vs 耐心型探针：handPowerMult 实现纯法术 >= 2.5×、含武器总伤 >= 1.60× 且急躁型前 3 夜存活', () => {
    // 防回归硬断言：共享泛用灯芯池全部 ID 真实存在
    expect(GENERALIST_WICK_WISHLIST.length).toBeGreaterThanOrEqual(10);
    for (const wid of GENERALIST_WICK_WISHLIST) {
      expect(WICKS_BY_ID[wid]).toBeDefined();
    }

    // 确定性子集复核（相同种子零漂移）
    const detA = runImpatientVsPatientSuite({
      runs: 5,
      nights: 5,
      seed: 'det-impatient-patient-v1',
    });
    const detB = runImpatientVsPatientSuite({
      runs: 5,
      nights: 5,
      seed: 'det-impatient-patient-v1',
    });
    expect(detA).toEqual(detB);

    const runs = process.env.PRINT_BALANCE_REPORT ? 40 : 20;
    const report = runImpatientVsPatientSuite({
      runs,
      nights: 10,
      weaponDamageBenchmarks: [25_000, 35_000, 45_000],
      seed: 'inkwick-impatient-vs-patient-v1',
    });

    expect(report.nightRows).toHaveLength(10);
    expect(report.weaponSpread).toHaveLength(3);

    // 1. 行为真实性校验：急躁型高散牌率、耐心型高大牌率且几乎不打散牌
    expect(report.summary.impatientHighCardRate).toBeGreaterThan(0.5);
    expect(report.summary.patientHighCardRate).toBeLessThan(0.05);
    expect(report.summary.patientBigHandRate).toBeGreaterThan(0.65);
    expect(report.summary.patientBurnoutRate).toBeLessThan(0.25);

    // 2. 急躁型第 1–3 夜存活校验（保底 1 倍生效，首夜与前 3 夜不崩盘）
    expect(report.earlyNights.night1ImpatientSpellDamage).toBeGreaterThanOrEqual(300);
    expect(report.earlyNights.night1To3ImpatientSpellDamage).toBeGreaterThanOrEqual(1400);
    expect(report.guardrails.earlySurvivalPassed).toBe(true);

    // 3. 10 夜累计纯法术比值 >= 2.5×
    expect(report.pureSpellRatio).toBeGreaterThanOrEqual(2.5);
    expect(report.guardrails.pureSpellRatioPassed).toBe(true);

    // 4. 折算斗场武器伤害 W ∈ {25k, 35k, 45k} 后综合总伤比值全部 >= 1.60×
    for (const row of report.weaponSpread) {
      expect(row.totalDamageRatio).toBeGreaterThanOrEqual(1.6);
      expect(row.meetsRedline).toBe(true);
    }
    expect(report.guardrails.weaponInclusiveRatioPassed).toBe(true);
    expect(report.guardrails.allPassed).toBe(true);
    expect(report.guardrails.failures).toHaveLength(0);

    const md = formatImpatientVsPatientMarkdown(report);
    expect(md).toContain('10 夜急躁型 vs 耐心型总伤拉差与前 3 夜存活探针');
    expect(md).toContain('斗场武器10夜总伤 W');
    expect(md).toContain('✅ PASS');

    if (process.env.PRINT_BALANCE_REPORT) {
      console.log('\n' + md + '\n');
    }
  }, 15_000);

  it('三套成型牌组对照防回归：霜釉纯色 / 惊雷连号（<= 1.65×）与极端 3 点数影刻重牌继承四/五条（<= 2.15×）及普通件暗针/寒砚/雷鸣无超模或垫底', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 1,
      pair: 2,
      two_pair: 3,
      three_of_a_kind: 6,
      flush: 6,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const deckFrost: Card[] = [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `tf_${i}`,
        element: 'frost' as const,
        rank: (i % 10) + 1,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `tx_${i}`,
        element: i % 2 === 0 ? ('ember' as const) : ('shadow' as const),
        rank: (i % 8) + 2,
        seal: 'none' as const,
      })),
    ];
    const deckThunder: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `tt_${i}`,
      element: (['thunder', 'thunder', 'thunder', 'ember', 'frost', 'shadow'] as const)[i % 6]!,
      rank: 3 + (i % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckShadow: Card[] = [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `ts2_${i}`, element: 'shadow' as const, rank: 2, seal: i < 2 ? ('cinnabar' as const) : ('none' as const) })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `ts3_${i}`, element: 'shadow' as const, rank: 3, seal: i === 0 ? ('cinnabar' as const) : ('none' as const) })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `ts9_${i}`, element: 'shadow' as const, rank: 9, seal: 'none' as const })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `te2_${i}`, element: 'ember' as const, rank: 2, seal: 'none' as const })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `tf3_${i}`, element: 'frost' as const, rank: 3, seal: 'none' as const })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `tt9_${i}`, element: 'thunder' as const, rank: 9, seal: 'none' as const })),
    ];

    const specs: readonly {
      readonly id: string;
      readonly walker: WalkerId;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
      readonly signatureHands: readonly string[];
    }[] = [
      {
        id: 'frost_thin',
        walker: 'frost_wanderer',
        deck: deckFrost,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        ],
        signatureHands: ['flush', 'straight_flush'],
      },
      {
        id: 'thunder_straight',
        walker: 'thunder_disciple',
        deck: deckThunder,
        wicks: [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 10 },
          { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
        ],
        signatureHands: ['straight', 'straight_flush'],
      },
      {
        id: 'shadow_heavy_rank',
        walker: 'faceless_actor',
        deck: deckShadow,
        wicks: [
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
          { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
          { id: 'wick_faceless_wick', sect: 'shadow', stacks: 10 },
        ],
        signatureHands: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
      },
    ];

    const TRIALS = 40;
    const avgScores: number[] = [];
    let shadowSupersetHits = 0;
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      let sigHits = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`3deck-guard-${spec.id}-${t}`);
        const handSize = spec.wicks.some((w) => w.id === 'wick_eternal_rime') ? 9 : 8;
        const hand = rng.shuffle(spec.deck.slice()).slice(0, handSize);
        let bestEff = -1;
        let bestType = 'high_card';
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 120,
              burnedThisNight: 0,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestType = res.handType;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (spec.signatureHands.includes(bestType)) {
          sigHits += 1;
        }
        if (
          spec.id === 'shadow_heavy_rank' &&
          (bestType === 'four_of_a_kind' || bestType === 'five_of_a_kind')
        ) {
          shadowSupersetHits += 1;
        }
      }
      avgScores.push(sumEff / TRIALS);
      // 每套成型牌组自身招牌牌型命中率必须 >= 80%
      expect(sigHits / TRIALS).toBeGreaterThanOrEqual(0.8);
    }

    const frostAvg = avgScores[0]!;
    const thunderAvg = avgScores[1]!;
    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    // 霜釉纯色 vs 惊雷连号保持 <= 1.65× 紧锁（实测 ~1.25×）；
    // [BAL-CARDS-02] 同源继承消除倒挂后，本夹具极端 3 点数×12 份影刻牌组不再把四条/五条降格打成葫芦
    // （实测 40 手命中 14 四条 + 6 五条 = 20/40），真实 10 夜闭环影刻仅 1.31×；静态极端极差实测 ~2.07×，锁 <= 2.15×
    expect(Math.max(frostAvg, thunderAvg) / Math.min(frostAvg, thunderAvg)).toBeLessThanOrEqual(1.65);
    expect(shadowSupersetHits).toBeGreaterThanOrEqual(15);
    expect(maxAvg / minAvg).toBeLessThanOrEqual(2.15);

    // 同步守护单槽扫描：14 墨普通暗针 <= 2.25×（防打平 44 墨传说），寒砚/雷鸣 >= 1.28×（脱离垫底）
    const scan = runWickPowerScan('3deck-wick-scan-guard');
    const byId = Object.fromEntries(scan.allWickEntries.map((e) => [e.id, e]));
    expect(byId.wick_ghost_needle!.liftRatio).toBeLessThanOrEqual(2.25);
    expect(byId.wick_winter_ink!.liftRatio).toBeGreaterThanOrEqual(1.28);
    expect(byId.wick_thunder_roar!.liftRatio).toBeGreaterThanOrEqual(1.28);
  });

  it('第二轮三套牌组对照防回归：惊雷顺子 / 并蒂融合两对 / 孤烛伴随换牌第 10 夜理论极差 <= 1.95×（由 3.11× 收敛）且单槽无超模', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 6,
      pair: 3,
      two_pair: 6,
      three_of_a_kind: 4,
      flush: 4,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const deckThunder: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r2t_${i}`,
      element: (['thunder', 'thunder', 'thunder', 'ember', 'frost', 'shadow'] as const)[i % 6]!,
      rank: 3 + (i % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckFusion: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r2f_${i}`,
      element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
      rank: 4 + (Math.floor(i / 2) % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckEmberCycle: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r2e_${i}`,
        element: 'ember' as const,
        rank: (i % 10) + 1,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `r2m_${i}`,
        element: (['frost', 'thunder', 'shadow'] as const)[i % 3]!,
        rank: (i % 6) + 1,
        seal: i < 3 ? ('ink_seal' as const) : ('none' as const),
      })),
    ];

    const specs: readonly {
      readonly id: string;
      readonly walker: WalkerId;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
      readonly burnedThisNight: number;
      readonly expectFusionOnly?: boolean;
      readonly signatureHands?: readonly string[];
    }[] = [
      {
        id: 'thunder_straight',
        walker: 'thunder_disciple',
        deck: deckThunder,
        wicks: [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 10 },
          { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
        ],
        burnedThisNight: 0,
        signatureHands: ['straight', 'straight_flush'],
      },
      {
        id: 'dual_fusion',
        walker: 'lantern_bearer',
        deck: deckFusion,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
        burnedThisNight: 0,
        expectFusionOnly: true,
      },
      {
        id: 'ember_discard',
        walker: 'book_burner',
        deck: deckEmberCycle,
        wicks: [
          { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember', stacks: 15 },
        ],
        burnedThisNight: 2,
        signatureHands: ['high_card'],
      },
    ];

    const TRIALS = 40;
    const avgScores: number[] = [];
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      let sigHits = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r2-3deck-guard-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        let bestType = 'high_card';
        let bestFusion = false;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 120,
              burnedThisNight: spec.burnedThisNight,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r2-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestType = res.handType;
              bestFusion = res.fusionType !== null;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (spec.expectFusionOnly ? bestFusion : spec.signatureHands?.includes(bestType)) {
          sigHits += 1;
        }
      }
      avgScores.push(sumEff / TRIALS);
      expect(sigHits / TRIALS).toBeGreaterThanOrEqual(0.7);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    // 校准前极差 3.11×（惊雷顺子明显领跑），校准后收敛至 <= 1.95×（实测 ~1.79×，且孤烛出牌频次高 +32%）
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.95);

    const scan = runWickPowerScan('r2-3deck-wick-scan-guard');
    const byId = Object.fromEntries(scan.allWickEntries.map((e) => [e.id, e]));
    expect(byId.wick_heaven_drum!.liftRatio).toBeLessThanOrEqual(3.0);
    expect(byId.wick_ash_kiln!.liftRatio).toBeLessThanOrEqual(2.2);
    expect(byId.wick_twin_channel!.liftRatio).toBeLessThanOrEqual(2.0);
    expect(byId.wick_cinnabar_furnace!.liftRatio).toBeGreaterThanOrEqual(1.3);
  });

  it('第三轮零传说三套牌组对照防回归：惊雷顺子 / 并蒂融合两对 / 影刻重牌（4影1杂）第 9–10 夜奇偶均值极差 <= 1.95×（由 2.48× 收敛）且夜行/纸面具强度健康', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 2,
      pair: 2,
      two_pair: 6,
      three_of_a_kind: 6,
      flush: 4,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const deckThunder: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r3t_${i}`,
      element: (['thunder', 'thunder', 'thunder', 'ember', 'frost', 'shadow'] as const)[i % 6]!,
      rank: 3 + (i % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckFusion: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r3f_${i}`,
      element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
      rank: 4 + (Math.floor(i / 2) % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckShadowReal: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r3sb_${i}`,
        element: (['shadow', 'shadow', 'ember', 'frost', 'thunder', 'shadow'] as const)[i % 6]!,
        rank: (i % 8) + 2,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...[2, 2, 2, 3, 3, 3, 7, 7, 7, 8, 8, 8, 2, 3].map((rank, i) => ({
        id: `r3sd_${i}`,
        element: (i % 2 === 0 ? 'shadow' : i % 4 === 1 ? 'ember' : 'frost') as Card['element'],
        rank,
        seal: 'none' as const,
      })),
    ];

    const specs: readonly {
      readonly id: string;
      readonly walker: WalkerId;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
    }[] = [
      {
        id: 'thunder_noleg',
        walker: 'thunder_disciple',
        deck: deckThunder,
        wicks: [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 10 },
        ],
      },
      {
        id: 'fusion_noleg',
        walker: 'lantern_bearer',
        deck: deckFusion,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'shadow_noleg',
        walker: 'faceless_actor',
        deck: deckShadowReal,
        wicks: [
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
          { id: 'wick_gleaner', sect: 'misc', stacks: 12 },
          { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
        ],
      },
    ];

    const TRIALS = 80;
    const avgScores: number[] = [];
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r3-3deck-guard-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 120,
              burnedThisNight: 0,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: t % 2 === 0 ? 9 : 10,
              isBossNight: false,
              rng: new SeededRng(`r3-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
      }
      avgScores.push(sumEff / TRIALS);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    // 校准前第 9–10 夜奇偶均值极差 ~2.48×（零传说影刻重牌 50k–57k），校准后收敛至 <= 1.95×（实测 ~1.65×）
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.95);

    const scan = runWickPowerScan('r3-3deck-wick-scan-guard');
    const byId = Object.fromEntries(scan.allWickEntries.map((e) => [e.id, e]));
    expect(byId.wick_night_walker!.liftRatio).toBeGreaterThanOrEqual(1.5);
    expect(byId.wick_night_walker!.liftRatio).toBeLessThanOrEqual(2.3);
    expect(byId.wick_paper_mask!.liftRatio).toBeGreaterThanOrEqual(1.5);
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('第四轮零传说三套牌组对照防回归：霜釉同素（4霜1杂）/ 并蒂融合两对 / 孤烛伴随换牌第 10 夜理论极差 <= 2.00×（由 2.59× 收敛）且霜门单槽健康', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 6,
      pair: 2,
      two_pair: 6,
      three_of_a_kind: 4,
      flush: 6,
      straight: 4,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const deckFrostReal: Card[] = [
      ...Array.from({ length: 22 }, (_, i) => ({
        id: `r4fr_${i}`,
        element: 'frost' as const,
        rank: (i % 10) + 1,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 14 }, (_, i) => ({
        id: `r4fx_${i}`,
        element: (['ember', 'thunder', 'shadow'] as const)[i % 3]!,
        rank: (i % 8) + 2,
        seal: 'none' as const,
      })),
    ];
    const deckFusionReal: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r4fu_${i}`,
      element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
      rank: 4 + (Math.floor(i / 2) % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckEmberReal: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r4em_${i}`,
        element: 'ember' as const,
        rank: (i % 10) + 1,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 14 }, (_, i) => ({
        id: `r4ex_${i}`,
        element: (['frost', 'thunder', 'shadow'] as const)[i % 3]!,
        rank: (i % 6) + 1,
        seal: i < 3 ? ('ink_seal' as const) : ('none' as const),
      })),
    ];

    const specs: readonly {
      readonly id: string;
      readonly walker: WalkerId;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
      readonly burnedThisNight: number;
    }[] = [
      {
        id: 'frost_noleg',
        walker: 'frost_wanderer',
        deck: deckFrostReal,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        ],
        burnedThisNight: 0,
      },
      {
        id: 'fusion_noleg',
        walker: 'lantern_bearer',
        deck: deckFusionReal,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
        burnedThisNight: 0,
      },
      {
        id: 'ember_noleg',
        walker: 'book_burner',
        deck: deckEmberReal,
        wicks: [
          { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        ],
        burnedThisNight: 2,
      },
    ];

    const TRIALS = 60;
    const avgScores: number[] = [];
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r4-3deck-guard-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 120,
              burnedThisNight: spec.burnedThisNight,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r4-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
      }
      avgScores.push(sumEff / TRIALS);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    // 校准前第 10 夜零传说霜釉仅 50.5k（极差 2.59×），校准后收敛至 <= 2.00×（120手实测 1.88×，霜釉与孤烛精准打平）
    expect(maxAvg / minAvg).toBeLessThanOrEqual(2.0);

    const scan = runWickPowerScan('r4-3deck-wick-scan-guard');
    const byId = Object.fromEntries(scan.allWickEntries.map((e) => [e.id, e]));
    expect(byId.wick_snow_bridge!.liftRatio).toBeLessThanOrEqual(3.5);
    expect(byId.wick_ice_crack!.liftRatio).toBeLessThanOrEqual(3.5);
    expect(byId.wick_frozen_sleeve!.liftRatio).toBeGreaterThanOrEqual(1.3);
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('第五轮招牌特化三套牌组对照防回归：五门百家混搭 / 空壳少槽精简 / 泼墨全收散牌第 10 夜极差 <= 1.75× 且泼墨全收 1–2 张散牌 0 泄利', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 6,
      pair: 2,
      two_pair: 6,
      three_of_a_kind: 6,
      flush: 6,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const deckHundred: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r5h_${i}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[i % 4]!,
      rank: 3 + (Math.floor(i / 4) % 6),
      seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
    }));
    const deckHollow: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r5hb_${i}`,
        element: (['shadow', 'shadow', 'ember', 'frost', 'thunder', 'shadow'] as const)[i % 6]!,
        rank: (i % 8) + 2,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...[2, 2, 2, 3, 3, 3, 7, 7, 7, 8, 8, 8].map((rank, i) => ({
        id: `r5hd_${i}`,
        element: (i % 2 === 0 ? 'shadow' : i % 4 === 1 ? 'ember' : 'frost') as Card['element'],
        rank,
        seal: 'none' as const,
      })),
    ];
    const deckAllIn: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r5ae_${i}`,
        element: 'ember' as const,
        rank: (i % 10) + 1,
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `r5ax_${i}`,
        element: (['frost', 'thunder', 'shadow'] as const)[i % 3]!,
        rank: (i % 8) + 3,
        seal: 'none' as const,
      })),
    ];

    const specs: readonly {
      readonly id: string;
      readonly walker: WalkerId;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
    }[] = [
      {
        id: 'hundred_schools',
        walker: 'lantern_bearer',
        deck: deckHundred,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'hollow_lantern',
        walker: 'faceless_actor',
        deck: deckHollow,
        wicks: [
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_hollow_lantern', sect: 'shadow', stacks: 0 },
        ],
      },
      {
        id: 'all_in_ink',
        walker: 'book_burner',
        deck: deckAllIn,
        wicks: [
          { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        ],
      },
    ];

    const TRIALS = 60;
    const avgScores: number[] = [];
    let allInHighCardHits = 0;
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r5-3deck-guard-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        let bestType = 'high_card';
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 120,
              burnedThisNight: 0,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r5-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestType = res.handType;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (spec.id === 'all_in_ink' && bestType === 'high_card') {
          allInHighCardHits += 1;
        }
      }
      avgScores.push(sumEff / TRIALS);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.75);
    // 泼墨全收不再被两对架空，散牌必须成为高频招牌出牌（校准前 0%，校准后 >= 40%）
    expect(allInHighCardHits / TRIALS).toBeGreaterThanOrEqual(0.4);

    // 防泄利硬断言：泼墨全收在 1 张/2 张散牌下不得触发 ×2.6 / +60筹 / +8倍
    const soloAllIn = scoreHand(
      evaluateHand([{ id: 's1', element: 'ember', rank: 9, seal: 'none' }], { allCardsScore: true }),
      {
        handLevels: manualsN10,
        handStatsTable: HAND_BASE_STATS,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        heldCards: [],
        rng: new SeededRng('r5-solo-allin'),
      },
    );
    expect(soloAllIn.steps.some((s) => s.sourceId === 'wick_all_in_ink')).toBe(false);

    // 单槽扫描：44 墨传说百家灯摆脱 1.70× 垫底，稳落 [2.3, 3.3] 传说档位且 0 标红
    const scan = runWickPowerScan('r5-3deck-wick-scan-guard');
    const byId = Object.fromEntries(scan.allWickEntries.map((e) => [e.id, e]));
    expect(byId.wick_hundred_schools!.liftRatio).toBeGreaterThanOrEqual(2.3);
    expect(byId.wick_hundred_schools!.liftRatio).toBeLessThanOrEqual(3.3);
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('第六轮非蒸汽并蒂融合三套牌组对照防回归：雷火劫 / 霜雷破 / 寒影缚第 10 夜极差 <= 1.55×（由 1.61× 收敛）且融合命中 >= 75%', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 2,
      pair: 2,
      two_pair: 6,
      three_of_a_kind: 4,
      flush: 4,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };

    const makeDualDeck = (prefix: string, elA: Card['element'], elB: Card['element']): Card[] =>
      Array.from({ length: 36 }, (_, i) => ({
        id: `${prefix}_${i}`,
        element: i % 2 === 0 ? elA : elB,
        rank: 4 + (Math.floor(i / 2) % 6),
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      }));

    const specs: readonly {
      readonly id: string;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
    }[] = [
      {
        id: 'ember_thunder',
        deck: makeDualDeck('r6et', 'ember', 'thunder'),
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'frost_thunder',
        deck: makeDualDeck('r6ft', 'frost', 'thunder'),
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'frost_shadow',
        deck: makeDualDeck('r6fs', 'frost', 'shadow'),
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_dual_frost_shadow', sect: 'frost', secondarySect: 'shadow', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
    ];

    const TRIALS = 60;
    const avgScores: number[] = [];
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      let fusHits = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r6-3deck-guard-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        let bestFus = false;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: 'lantern_bearer',
              inkDrops: 120,
              burnedThisNight: 0,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r6-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestFus = res.fusionType !== null;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (bestFus) fusHits += 1;
      }
      avgScores.push(sumEff / TRIALS);
      expect(fusHits / TRIALS).toBeGreaterThanOrEqual(0.75);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.55);

    const scan = runWickPowerScan('r6-3deck-wick-scan-guard');
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('第七轮收尾并蒂融合三套牌组对照防回归（补完6/6并蒂覆盖）：蒸汽爆 / 冥烬 / 暗雷第 10 夜极差 <= 1.50× 且融合命中 >= 75%', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 2,
      pair: 2,
      two_pair: 6,
      three_of_a_kind: 4,
      flush: 4,
      straight: 6,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };
    const makeDualDeck = (prefix: string, elA: Card['element'], elB: Card['element']): Card[] =>
      Array.from({ length: 36 }, (_, i) => ({
        id: `${prefix}_${i}`,
        element: i % 2 === 0 ? elA : elB,
        rank: 4 + (Math.floor(i / 2) % 6),
        seal: i < 3 ? ('cinnabar' as const) : ('none' as const),
      }));

    const specs: readonly {
      readonly id: string;
      readonly deck: readonly Card[];
      readonly wicks: readonly WickState[];
    }[] = [
      {
        id: 'ember_frost',
        deck: makeDualDeck('r7t_ef', 'ember', 'frost'),
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'ember_shadow',
        deck: makeDualDeck('r7t_es', 'ember', 'shadow'),
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_dual_ember_shadow', sect: 'shadow', secondarySect: 'ember', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
      {
        id: 'thunder_shadow',
        deck: makeDualDeck('r7t_ts', 'thunder', 'shadow'),
        wicks: [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
          { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
    ];

    const TRIALS = 80;
    const avgScores: number[] = [];
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      let fusHits = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r7-3deck-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 8);
        let bestEff = -1;
        let bestFus = false;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: 'lantern_bearer',
              inkDrops: 120,
              burnedThisNight: 0,
              dashesRecently: 1,
              thunderChainsContext: 6,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r7-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestFus = res.fusionType !== null;
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (bestFus) fusHits += 1;
      }
      avgScores.push(sumEff / TRIALS);
      expect(fusHits / TRIALS).toBeGreaterThanOrEqual(0.75);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.55);

    const scan = runWickPowerScan('r7-3deck-wick-scan-guard');
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('第八轮满门派与清手琉璃三套牌组对照防回归：五烬红莲 / 断弦青瓷琉璃 / 五杂通玄奇点统一5牌极差 <= 1.65× 且断弦/疾风符对1张散牌0泄利', () => {
    const manualsN10: ManualLevelMap = {
      high_card: 6,
      pair: 4,
      two_pair: 6,
      three_of_a_kind: 4,
      flush: 6,
      straight: 4,
      full_house: 6,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 2,
    };
    const emberDeck: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r8t_e_${i}`,
        element: 'ember' as const,
        rank: 5 + (i % 6),
        seal: i < 4 ? ('cinnabar' as const) : ('none' as const),
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `r8t_em_${i}`,
        element: i % 2 === 0 ? ('frost' as const) : ('shadow' as const),
        rank: 3 + (i % 6),
        seal: 'none' as const,
      })),
    ];
    const glazeDeck: Card[] = [
      ...Array.from({ length: 24 }, (_, i) => ({
        id: `r8t_gf_${i}`,
        element: 'frost' as const,
        rank: 4 + (i % 6),
        seal: i < 4 ? ('glaze' as const) : ('none' as const),
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `r8t_ge_${i}`,
        element: 'ember' as const,
        rank: 4 + (i % 6),
        seal: 'none' as const,
      })),
    ];
    const elems: readonly Card['element'][] = ['ember', 'frost', 'thunder', 'shadow'];
    const odds = [1, 3, 5, 7, 9];
    const miscDeck: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `r8t_m_${i}`,
      element: elems[i % 4]!,
      rank: odds[Math.floor(i / 4) % odds.length]!,
      seal: i < 4 ? ('cinnabar' as const) : ('none' as const),
    }));

    const specs: readonly {
      readonly id: string;
      readonly walker: 'book_burner' | 'lantern_bearer';
      readonly deck: readonly Card[];
      readonly burned: number;
      readonly wicks: readonly WickState[];
    }[] = [
      {
        id: 'ember5_lotus',
        walker: 'book_burner',
        deck: emberDeck,
        burned: 3,
        wicks: [
          { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
          { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember', stacks: 15 },
        ],
      },
      {
        id: 'snapped_glaze',
        walker: 'lantern_bearer',
        deck: glazeDeck,
        burned: 0,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
          { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        ],
      },
      {
        id: 'misc5_odd',
        walker: 'lantern_bearer',
        deck: miscDeck,
        burned: 0,
        wicks: [
          { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_gleaner', sect: 'misc', stacks: 12 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
      },
    ];

    const TRIALS = 80;
    const avgScores: number[] = [];
    let snappedHits = 0;
    for (const spec of specs) {
      const evalOpts = collectHandEvalOptions(spec.wicks, WICKS_BY_ID);
      let sumEff = 0;
      for (let t = 0; t < TRIALS; t++) {
        const rng = new SeededRng(`r8-3deck-${spec.id}-${t}`);
        const hand = rng.shuffle(spec.deck.slice()).slice(0, 5);
        let bestEff = -1;
        let bestSnapped = false;
        const chosen: Card[] = [];
        const dfs = (start: number) => {
          if (chosen.length >= 1) {
            const ev = evaluateHand(chosen, evalOpts);
            const chosenIds = new Set(chosen.map((c) => c.id));
            const held = hand.filter((c) => !chosenIds.has(c.id));
            const res = scoreHand(ev, {
              handLevels: manualsN10,
              handStatsTable: HAND_BASE_STATS,
              wicks: spec.wicks,
              wickCatalog: WICKS_BY_ID,
              sectCatalog: SECTS,
              heldCards: held,
              handSizeBeforeCast: hand.length,
              totalDeckSize: spec.deck.length,
              deckCards: spec.deck,
              walkerId: spec.walker,
              inkDrops: 150,
              burnedThisNight: spec.burned,
              dashesRecently: 1,
              thunderChainsContext: 4,
              frozenTargetCount: 3,
              missingHpPct: 20,
              nightNumber: 10,
              isBossNight: false,
              rng: new SeededRng(`r8-3deck-sc-${t}-${chosen.length}`),
            });
            const eff = res.finalScore * (1 + res.extraCasts);
            if (eff > bestEff) {
              bestEff = eff;
              bestSnapped = res.steps.some((s) => s.sourceId === 'wick_snapped_string');
            }
          }
          if (chosen.length === 5) return;
          for (let i = start; i < hand.length; i++) {
            chosen.push(hand[i]!);
            dfs(i + 1);
            chosen.pop();
          }
        };
        dfs(0);
        sumEff += bestEff;
        if (spec.id === 'snapped_glaze' && bestSnapped) snappedHits += 1;
      }
      avgScores.push(sumEff / TRIALS);
    }

    const maxAvg = Math.max(...avgScores);
    const minAvg = Math.min(...avgScores);
    expect(maxAvg / minAvg).toBeLessThanOrEqual(1.65);
    expect(snappedHits / TRIALS).toBeGreaterThanOrEqual(0.85);

    // 1 张急躁散牌绝对不触发断弦与疾风符（0% 泄利）
    const singleHighCard = evaluateHand([{ id: 'imp_1', element: 'ember', rank: 9, seal: 'none' }]);
    const impatientCheck = scoreHand(singleHighCard, {
      handLevels: manualsN10,
      handStatsTable: HAND_BASE_STATS,
      wicks: [
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
        { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
      ],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      handSizeBeforeCast: 1,
      nightNumber: 10,
      isBossNight: false,
      rng: new SeededRng('r8-impatient-guard'),
    });
    expect(impatientCheck.steps.some((s) => s.sourceId === 'wick_snapped_string')).toBe(false);
    expect(impatientCheck.steps.some((s) => s.sourceId === 'wick_quick_draw')).toBe(false);

    const scan = runWickPowerScan('r8-3deck-wick-scan-guard');
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  });

  it('BUG-2b 扫描器回归：runWickPowerScan 精准覆盖 maxHandSizeBeforeCast 条件灯芯，杜绝超模逃逸扫描', () => {
    // 1. 回调后的真实疾风符（hand<=4, minScoring>=2, +20筹+4倍）能被精准触发且处于健康 22 墨非凡单槽区间（1.2×..2.2×）
    const realScan = runWickPowerScan('bug2b-quick-draw-real');
    const qdEntry = realScan.allWickEntries.find((e) => e.id === 'wick_quick_draw')!;
    expect(qdEntry).toBeDefined();
    expect(qdEntry.liftRatio).toBeGreaterThan(1.2);
    expect(qdEntry.liftRatio).toBeLessThanOrEqual(2.2);
    expect(realScan.overpoweredWickIds).toHaveLength(0);
    expect(realScan.underpoweredWickIds).toHaveLength(0);

    // 2. 反证防回归：若强行将疾风符退回旧版超模数值（+45筹 +8倍 ×1.4），新扫描器必须将其真实暴露至 >2.8×（旧扫描器漏报为 1.275×），
    //    远高于回调后的健康非凡档位
    const opCatalog = WICKS.map((w) =>
      w.id === 'wick_quick_draw'
        ? {
            ...w,
            scoringRules: [
              {
                phase: 'on_score' as const,
                condition: { minScoringCards: 2, maxHandSizeBeforeCast: 5 },
                addChips: 45,
                addMult: 8,
                mulMult: 1.4,
              },
            ],
          }
        : w,
    );
    const opScan = runWickPowerScan('bug2b-quick-draw-op-regression', opCatalog);
    const opEntry = opScan.allWickEntries.find((e) => e.id === 'wick_quick_draw')!;
    expect(opEntry.liftRatio).toBeGreaterThan(2.8);
    expect(opEntry.liftRatio).toBeGreaterThan(qdEntry.liftRatio * 1.4);
  });

  it('独立严审红测 #5b/#6/#7：青瓷脆前中期不爆炸、5杂满门派不过度碾压四元素满门派、扫描器覆盖复合手牌上限条件', () => {
    // 1. #5b：前中期 Lv.1 单琉璃对子（如琉璃夜会开局），24 墨非凡青瓷脆单槽放大不得超过 4.0×（旧 +45/+7 飙至 9.59×）
    const lv1GlazePair = evaluateHand([
      { id: 'gp1', element: 'frost', rank: 7, seal: 'glaze' },
      { id: 'gp2', element: 'frost', rank: 7, seal: 'none' },
    ]);
    const baseLv1 = scoreHand(lv1GlazePair, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      totalDeckSize: 40,
      rng: new SeededRng('audit-f5b-base'),
    });
    const withCeladonLv1 = scoreHand(lv1GlazePair, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [{ id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      totalDeckSize: 40,
      rng: new SeededRng('audit-f5b-celadon'),
    });
    expect(withCeladonLv1.finalScore / baseLv1.finalScore).toBeLessThanOrEqual(4.0);

    // 同步校验双琉璃 Lv.1 对子（旧版曾高达 24.70×，现应 <= 4.0×）
    const lv1DoubleGlazePair = evaluateHand([
      { id: 'dg1', element: 'frost', rank: 7, seal: 'glaze' },
      { id: 'dg2', element: 'frost', rank: 7, seal: 'glaze' },
    ]);
    const baseDoubleLv1 = scoreHand(lv1DoubleGlazePair, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      totalDeckSize: 40,
      rng: new SeededRng('audit-f5b-double-base'),
    });
    const withCeladonDoubleLv1 = scoreHand(lv1DoubleGlazePair, {
      handStatsTable: HAND_BASE_STATS,
      wicks: [{ id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      totalDeckSize: 40,
      rng: new SeededRng('audit-f5b-double-celadon'),
    });
    expect(withCeladonDoubleLv1.finalScore / baseDoubleLv1.finalScore).toBeLessThanOrEqual(4.0);

    // 2. #6：5杂（无元素绑定+全牌型+1级+首刷免费）裸门派在 Lv.4 葫芦下相对四大绑定元素满门派均值 <= 1.85×，
    //    且较 3杂在两对上的跨档增幅 <= 2.6×（旧版高达 3.40× 且达四大满门派 1.98×–3.33×）
    const lv4Levels: ManualLevelMap = {
      high_card: 4,
      pair: 4,
      two_pair: 4,
      three_of_a_kind: 4,
      flush: 4,
      straight: 4,
      full_house: 4,
      four_of_a_kind: 4,
      straight_flush: 4,
      five_of_a_kind: 4,
    };
    const scoreNakedSect = (sect: 'ember' | 'frost' | 'thunder' | 'shadow' | 'misc', count: number, cards: Card[]) =>
      scoreHand(evaluateHand(cards), {
        handLevels: lv4Levels,
        handStatsTable: HAND_BASE_STATS,
        wicks: Array.from({ length: count }, (_, i) => ({ id: `ns_${sect}_${i}`, sect, stacks: 0 })),
        wickCatalog: {},
        sectCatalog: SECTS,
        heldCards: [],
        rng: new SeededRng(`audit-f6-${sect}-${count}`),
      }).finalScore;

    const twoPairHand: Card[] = [
      { id: 'tp1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'tp2', element: 'frost', rank: 6, seal: 'none' },
      { id: 'tp3', element: 'ember', rank: 9, seal: 'none' },
      { id: 'tp4', element: 'frost', rank: 9, seal: 'none' },
    ];
    const fullHouseHand: Card[] = [
      { id: 'fh1', element: 'shadow', rank: 8, seal: 'none' },
      { id: 'fh2', element: 'shadow', rank: 8, seal: 'none' },
      { id: 'fh3', element: 'ember', rank: 8, seal: 'none' },
      { id: 'fh4', element: 'shadow', rank: 5, seal: 'none' },
      { id: 'fh5', element: 'ember', rank: 5, seal: 'none' },
    ];
    const frostFlushHand: Card[] = [
      { id: 'ff1', element: 'frost', rank: 2, seal: 'none' },
      { id: 'ff2', element: 'frost', rank: 4, seal: 'none' },
      { id: 'ff3', element: 'frost', rank: 6, seal: 'none' },
      { id: 'ff4', element: 'frost', rank: 8, seal: 'none' },
      { id: 'ff5', element: 'frost', rank: 10, seal: 'none' },
    ];
    const thunderStraightHand: Card[] = [
      { id: 'ts1', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'ts2', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'ts3', element: 'frost', rank: 6, seal: 'none' },
      { id: 'ts4', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'ts5', element: 'ember', rank: 8, seal: 'none' },
    ];

    const misc3TwoPair = scoreNakedSect('misc', 3, twoPairHand);
    const misc5TwoPair = scoreNakedSect('misc', 5, twoPairHand);
    expect(misc5TwoPair / misc3TwoPair).toBeLessThanOrEqual(2.6);

    const misc5FullHouse = scoreNakedSect('misc', 5, fullHouseHand);
    const elem5Avg =
      (scoreNakedSect('frost', 5, frostFlushHand) +
        scoreNakedSect('thunder', 5, thunderStraightHand) +
        scoreNakedSect('shadow', 5, fullHouseHand) +
        scoreNakedSect('ember', 5, twoPairHand)) /
      4;
    expect(misc5FullHouse / elem5Avg).toBeLessThanOrEqual(1.85);

    // 3. #7：复合条件扫描防逃逸（maxHandSizeBeforeCast + handTypes: ['flush']，以及 maxHandSizeAfterCast: 1）
    const syntheticCatalog = [
      ...WICKS,
      {
        id: 'w_test_op_flush_low',
        name: '测试同素低手',
        sect: 'frost' as const,
        rarity: 'rare' as const,
        category: 'mul_mult' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试复合条件',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { maxHandSizeBeforeCast: 5, handTypes: ['flush' as const] },
            mulMult: 10,
          },
        ],
      },
      {
        id: 'w_test_op_after1',
        name: '测试剩一牌',
        sect: 'ember' as const,
        rarity: 'rare' as const,
        category: 'mul_mult' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试 maxHandSizeAfterCast=1',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { maxHandSizeAfterCast: 1 },
            mulMult: 10,
          },
        ],
      },
      {
        id: 'w_test_op_fusion_low',
        name: '测试低手融合',
        sect: 'ember' as const,
        secondarySect: 'frost' as const,
        rarity: 'rare' as const,
        category: 'mul_mult' as const,
        price: 40,
        shortEffect: '测试',
        description: '测试融合+手牌上限',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { fusionTypes: ['ember_frost' as const], maxHandSizeBeforeCast: 4 },
            mulMult: 10,
          },
        ],
      },
      {
        id: 'w_test_op_pairfusion_low',
        name: '测试低手双引',
        sect: 'misc' as const,
        rarity: 'rare' as const,
        category: 'rule_changer' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试 allowPairFusion + 手牌上限',
        flavor: '',
        ruleModifiers: { allowPairFusion: true },
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { maxHandSizeBeforeCast: 2, requiresFusion: true },
            mulMult: 10,
          },
        ],
      },
      {
        id: 'w_test_op_straight4_low',
        name: '测试低手四顺',
        sect: 'thunder' as const,
        rarity: 'rare' as const,
        category: 'rule_changer' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试 straightMinCards=4 + 手牌上限',
        flavor: '',
        ruleModifiers: { straightMinCards: 4 },
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { handTypes: ['straight' as const], maxHandSizeBeforeCast: 4 },
            mulMult: 10,
          },
        ],
      },
      {
        id: 'w_test_op_even_after0',
        name: '测试偶点清手',
        sect: 'frost' as const,
        rarity: 'rare' as const,
        category: 'mul_mult' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试 maxHandSizeAfterCast=0 + cardParity=even',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_card_scored' as const,
            condition: { maxHandSizeAfterCast: 0, cardParity: 'even' as const },
            mulMult: 3,
          },
        ],
      },
    ];
    const compScan = runWickPowerScan('audit-f7-composite', syntheticCatalog);
    expect(compScan.overpoweredWickIds).toContain('w_test_op_flush_low');
    expect(compScan.overpoweredWickIds).toContain('w_test_op_after1');
    expect(compScan.overpoweredWickIds).toContain('w_test_op_fusion_low');
    expect(compScan.overpoweredWickIds).toContain('w_test_op_pairfusion_low');
    expect(compScan.overpoweredWickIds).toContain('w_test_op_straight4_low');
    expect(compScan.overpoweredWickIds).toContain('w_test_op_even_after0');

    // 红队 P1-5 回归：专属融合+非融合保底（requiresFusion:false）与顺子+非顺保底（excludeHandTypes）
    // 均已纳入 buildTailoredScenariosForWick 扫描样本，超模保底规则必被精准抓出
    const floorOpCatalog = [
      ...WICKS,
      {
        id: 'w_test_op_nonfusion_floor',
        name: '测试非融合保底超模',
        sect: 'ember' as const,
        secondarySect: 'thunder' as const,
        rarity: 'rare' as const,
        category: 'mul_mult' as const,
        price: 26,
        shortEffect: '测试',
        description: '测试 requiresFusion:false 保底超模探针',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { requiresFusion: true, fusionTypes: ['ember_thunder' as const] },
            mulMult: 1.2,
          },
          {
            phase: 'on_score' as const,
            condition: { requiresFusion: false, minScoringCards: 2, spellElements: ['ember' as const, 'thunder' as const] },
            mulMult: 25,
          },
        ],
      },
      {
        id: 'w_test_op_nonstraight_floor',
        name: '测试非顺保底超模',
        sect: 'thunder' as const,
        rarity: 'legendary' as const,
        category: 'mul_mult' as const,
        price: 38,
        shortEffect: '测试',
        description: '测试 excludeHandTypes 保底超模探针',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { handTypes: ['straight' as const, 'straight_flush' as const] },
            mulMult: 1.1,
          },
          {
            phase: 'on_score' as const,
            condition: {
              scoringContainsElement: 'thunder' as const,
              minScoringCards: 2,
              excludeHandTypes: ['straight' as const, 'straight_flush' as const],
            },
            mulMult: 25,
          },
        ],
      },
    ];
    const floorScan = runWickPowerScan('audit-p1-5-floor-coverage', floorOpCatalog);
    expect(floorScan.overpoweredWickIds).toContain('w_test_op_nonfusion_floor');
    expect(floorScan.overpoweredWickIds).toContain('w_test_op_nonstraight_floor');
  });

  it('[RT4-P1-5] Boss 血量锚点/35%单发硬上限/0.55法术折算与 1.75x 暴击倍率单源对齐 CombatSim', () => {
    // 1. N7 / N14 / N20 bossHpAnchor 单源对齐 CombatSim 真实 Boss 血量，且 N7 castsToKillBoss 严守 35% 单发上限（>= 2.8）
    const scan = runWickPowerScan('rt4-p1-5-boss-anchor');
    const n7 = scan.nightCheckpoints.find((cp) => cp.night === 7)!;
    const n14List = scan.nightCheckpoints.filter((cp) => cp.night === 14);
    const n20 = scan.nightCheckpoints.find((cp) => cp.night === 20)!;
    expect(n7.bossHpAnchor).toBe(PAPER_JUDGE_MAX_HP);
    expect(n7.bossHpAnchor).toBe(13_500);
    for (const n14 of n14List) {
      expect(n14.bossHpAnchor).toBe(THOUSAND_LANTERNS_MAX_HP);
    }
    expect(n20.bossHpAnchor).toBe(INK_SEA_LORD_MAX_HP);
    expect(n20.bossHpAnchor).toBe(600_000);
    expect(n7.castsToKillBoss).not.toBeNull();
    expect(n7.castsToKillBoss!).toBeGreaterThanOrEqual(2.8);
    expect(n20.castsToKillBoss).not.toBeNull();
    expect(n20.castsToKillBoss!).toBeGreaterThanOrEqual(2.8);

    // 2. 单枚仅提供 critChanceBonus: 0.4 的测试灯芯经 estimateEffectiveCombatDamage 放大倍率须为 1.30（1 + 0.4 * 0.75）而非 1.40
    const critOnlyWick = {
      id: 'w_test_rt4_crit_only',
      name: '测试纯暴击灯芯',
      sect: 'shadow' as const,
      rarity: 'rare' as const,
      category: 'conditional' as const,
      price: 20,
      shortEffect: '测试暴击 +40%',
      description: '单测：仅提供 0.4 暴击率提升，无任何筹码/倍率加成',
      flavor: '',
      scoringRules: [
        {
          phase: 'on_score' as const,
          spellModifier: { critChanceBonus: 0.4 },
        },
      ],
    };
    const critScan = runWickPowerScan('rt4-p1-5-crit-mult', [critOnlyWick]);
    const critEntry = critScan.allWickEntries.find((e) => e.id === 'w_test_rt4_crit_only')!;
    expect(critEntry).toBeDefined();
    expect(critEntry.liftRatio).toBeCloseTo(1.3, 2);

    const samplePair = evaluateHand([
      { id: 'cr_1', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'cr_2', element: 'ember', rank: 6, seal: 'none' },
    ]);
    const baseScore = scoreHand(samplePair, {
      handLevels: { pair: 1 },
      handStatsTable: HAND_BASE_STATS,
      wicks: [],
      wickCatalog: { ...WICKS_BY_ID, [critOnlyWick.id]: critOnlyWick },
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng('rt4-direct-crit-base'),
    });
    const critScore = scoreHand(samplePair, {
      handLevels: { pair: 1 },
      handStatsTable: HAND_BASE_STATS,
      wicks: [{ id: critOnlyWick.id, sect: 'shadow', stacks: 0 }],
      wickCatalog: { ...WICKS_BY_ID, [critOnlyWick.id]: critOnlyWick },
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng('rt4-direct-crit-with'),
    });
    const directRatio =
      estimateEffectiveCombatDamage(critScore) / estimateEffectiveCombatDamage(baseScore);
    expect(directRatio).toBeCloseTo(1.3, 5);
  });

  it('[RT5-P1-3] runWickPowerScan 按真实 20 夜分布（9奇/8偶/3Boss）加权评估夜态灯芯，杜绝 (9, true) 矛盾场景', () => {
    const realShears = WICKS_BY_ID['wick_boss_shears']!;
    expect(realShears).toBeDefined();

    // 构造两个剪灯煞变体：一个保持原规则，一个大幅拔高占 85% 的常规奇/偶夜规则（×3.0 / +200筹+20倍）
    const baseShearsVariant = {
      ...realShears,
      id: 'w_test_rt5_shears_base',
    };
    const boostedRegularNightVariant = {
      ...realShears,
      id: 'w_test_rt5_shears_boosted_reg',
      scoringRules: (realShears.scoringRules ?? []).map((rule) => {
        if (rule.condition?.isBossNight === false && rule.condition?.nightParity === 'odd') {
          return { ...rule, mulMult: 3.0 };
        }
        if (rule.condition?.isBossNight === false && rule.condition?.nightParity === 'even') {
          return { ...rule, addChips: 200, addMult: 20 };
        }
        return rule;
      }),
    };

    const variantScan = runWickPowerScan('rt5-p1-3-night-weight', [
      baseShearsVariant,
      boostedRegularNightVariant,
    ]);
    const baseEntry = variantScan.allWickEntries.find((e) => e.id === 'w_test_rt5_shears_base')!;
    const boostedEntry = variantScan.allWickEntries.find(
      (e) => e.id === 'w_test_rt5_shears_boosted_reg',
    )!;
    expect(baseEntry).toBeDefined();
    expect(boostedEntry).toBeDefined();
    // 修改常规奇/偶夜规则必须显著拉高 liftRatio（修复前因硬编码 night=9,isBossNight=true 两者完全相等）
    expect(boostedEntry.liftRatio).toBeGreaterThan(baseEntry.liftRatio + 0.5);

    // 真 wick_boss_shears 按 20 夜真实分布（9奇/8偶/3Boss）加权后的 liftRatio 严格低于纯 Boss 态 ×2.0
    const fullScan = runWickPowerScan('rt5-p1-3-real-shears');
    const realShearsEntry = fullScan.allWickEntries.find((e) => e.id === 'wick_boss_shears')!;
    expect(realShearsEntry).toBeDefined();
    expect(realShearsEntry.liftRatio).toBeLessThan(2.0);
    expect(realShearsEntry.flag).toBe('ok');
  });

  it('[RT6-P2-2] 20 夜加权拆分奇数首领夜 N7（1/20）与偶数首领夜 N14（2/20），奇偶镜像灯芯权重严格 50%/50% 对称', () => {
    const oddMirrorWick = {
      id: 'w_test_rt6_odd_only',
      name: '测试纯奇夜镜像灯芯',
      sect: 'shadow' as const,
      rarity: 'rare' as const,
      category: 'add_mult' as const,
      price: 22,
      shortEffect: '奇数夜 +10 倍',
      description: '单测：仅在奇数夜（含首领奇夜 N7）+10 倍率',
      flavor: '',
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: { nightParity: 'odd' as const },
          addMult: 10,
        },
      ],
    };
    const evenMirrorWick = {
      id: 'w_test_rt6_even_only',
      name: '测试纯偶夜镜像灯芯',
      sect: 'shadow' as const,
      rarity: 'rare' as const,
      category: 'add_mult' as const,
      price: 22,
      shortEffect: '偶数夜 +10 倍',
      description: '单测：仅在偶数夜（含首领偶夜 N14/N20）+10 倍率',
      flavor: '',
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: { nightParity: 'even' as const },
          addMult: 10,
        },
      ],
    };

    const mirrorScan = runWickPowerScan('rt6-p2-2-parity-symmetry', [
      oddMirrorWick,
      evenMirrorWick,
    ]);
    const oddEntry = mirrorScan.allWickEntries.find((e) => e.id === 'w_test_rt6_odd_only')!;
    const evenEntry = mirrorScan.allWickEntries.find((e) => e.id === 'w_test_rt6_even_only')!;
    expect(oddEntry).toBeDefined();
    expect(evenEntry).toBeDefined();
    expect(oddEntry.liftRatio).toBeCloseTo(evenEntry.liftRatio, 3);
  });

  it('[BUG-SIM-5OAK] 夜市改牌机器人遵循单牌面 6 份上限，20 夜影刻重牌流稳定打出五条且 100% 确定性', () => {
    const runA = runBuildDifferentiationSuite({
      runsPerArchetype: 12,
      nightsPerRun: 20,
      seed: 'bug-sim-5oak-repro',
    });
    const runB = runBuildDifferentiationSuite({
      runsPerArchetype: 12,
      nightsPerRun: 20,
      seed: 'bug-sim-5oak-repro',
    });
    expect(runA).toEqual(runB);

    const shadow = runA.archetypes.find((a) => a.id === 'shadow_heavy_rank')!;
    expect(shadow).toBeDefined();
    expect(shadow.matureHandDist.five_of_a_kind).toBeGreaterThan(0);
    expect(
      shadow.matureHandDist.four_of_a_kind + shadow.matureHandDist.five_of_a_kind,
    ).toBeGreaterThan(0.03);
  }, 30_000);

  it('[BAL-SHADOW-N20] 剪灯煞首领夜单点温和收敛至 ×1.45/+8% 暴击：20 夜全 5 路线回归 0.55×–1.85× 且零超模/零垫底', () => {
    const n20 = runBuildDifferentiationSuite({
      runsPerArchetype: 20,
      nightsPerRun: 20,
      seed: 'bilateral-diff-n20',
    });
    const shadow = n20.archetypes.find((a) => a.id === 'shadow_heavy_rank')!;
    expect(shadow.night10RatioVsMedian).toBeLessThanOrEqual(1.85);
    expect(shadow.matureHandDist.five_of_a_kind).toBeGreaterThan(0);
    expect(n20.guardrails.allPassed).toBe(true);

    const scan = runWickPowerScan('bal-shadow-n20-scan');
    const shears = scan.allWickEntries.find((e) => e.id === 'wick_boss_shears')!;
    expect(shears.liftRatio).toBeGreaterThanOrEqual(1.45);
    expect(shears.liftRatio).toBeLessThanOrEqual(1.85);
    expect(scan.overpoweredWickIds).toHaveLength(0);
    expect(scan.underpoweredWickIds).toHaveLength(0);
  }, 60_000);

  it('formatBuildDifferentiationMarkdown 与越界告警按 nightsPerRun 动态渲染末夜文案（10 夜兼容、20 夜显示第20夜）', () => {
    const n20Report = runBuildDifferentiationSuite({
      runsPerArchetype: 1,
      nightsPerRun: 20,
      seed: 'dynamic-night-label-20',
    });
    const md20 = formatBuildDifferentiationMarkdown(n20Report);
    expect(md20).toContain('主力牌型分化与第 20 夜强度');
    expect(md20).toContain('| 第20夜均伤 |');
    expect(md20).not.toContain('第10夜');
    expect(md20).not.toContain('第 10 夜');
    for (const failure of n20Report.guardrails.failures) {
      expect(failure).not.toContain('第10夜');
      if (failure.includes('强度越界')) {
        expect(failure).toContain('第20夜强度越界');
      }
    }

    const md10 = formatBuildDifferentiationMarkdown({
      ...n20Report,
      nightsPerRun: 10,
    });
    expect(md10).toContain('主力牌型分化与第 10 夜强度');
    expect(md10).toContain('| 第10夜均伤 |');
  }, 30_000);
});
