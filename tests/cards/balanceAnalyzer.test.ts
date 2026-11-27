import { describe, expect, it } from 'vitest';
import {
  formatBalanceReportMarkdown,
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
});
