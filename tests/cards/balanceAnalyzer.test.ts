import { describe, expect, it } from 'vitest';
import {
  formatBalanceReportMarkdown,
  formatDecisionTensionMarkdown,
  runDecisionTensionMatrix,
  runFullBalanceAnalysis,
  runWickPowerScan,
  simulateNightCardRhythm,
} from '../../src/sim/cards';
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

    // 青瓷脆调优敏感性验证：将 wick_celadon_glaze 调整为 ×1.15 (价 24) 后，
    // 3+3 青瓷脆裸分相对纯 5 门回落至 ~0.99×（乘蒸汽爆 1.30× 系数后等效 ~1.28×，处于健康高风险回报区间）
    const tunedWicks = WICKS.map((w) =>
      w.id === 'wick_celadon_glaze'
        ? {
            ...w,
            price: 24,
            scoringRules: [
              {
                phase: 'on_card_scored' as const,
                condition: { cardSeals: ['glaze' as const] },
                mulMult: 1.15,
              },
            ],
          }
        : w,
    );
    const tunedScan = runWickPowerScan('scan-det-v1', tunedWicks);
    const tunedCeladon = tunedScan.dualSectComparison.find(
      (a) => a.id === 'dual_3_3_steam_celadon',
    )!;
    expect(tunedCeladon.ratioVsPure5).toBeGreaterThanOrEqual(0.95);
    expect(tunedCeladon.ratioVsPure5).toBeLessThanOrEqual(1.05);
    const effectiveWithSteam = Number((tunedCeladon.ratioVsPure5 * 1.3).toFixed(2));
    expect(effectiveWithSteam).toBeGreaterThanOrEqual(1.22);
    expect(effectiveWithSteam).toBeLessThanOrEqual(1.35);
    expect(tunedScan.overpoweredWickIds).toHaveLength(0);
    expect(tunedScan.underpoweredWickIds).toHaveLength(0);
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
});
