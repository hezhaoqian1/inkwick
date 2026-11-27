import { describe, expect, it } from 'vitest';
import {
  BOT_POLICY_NAMES,
  createBotPolicy,
} from '../tools/sim/bot';
import {
  formatSummaryTable,
  runBatchSimulation,
  runPolicySimulation,
  type PolicySummary,
} from '../tools/sim/simRunner';

function stripTiming(summary: PolicySummary): Omit<PolicySummary, 'msPerRun' | 'totalRuntimeMs'> {
  const { msPerRun: _ms, totalRuntimeMs: _total, ...rest } = summary;
  return rest;
}

function sumValues(record: Record<string, number>): number {
  let total = 0;
  for (const val of Object.values(record)) {
    total += val;
  }
  return total;
}

describe('Headless Bot Simulator (tools/sim/)', () => {
  it('produces bit-identical stats for identical seeds and tracks spell acceptance metrics accurately', () => {
    const cfg = {
      runs: 3,
      nights: 1,
      seedPrefix: 'bot-det-n1',
      walkerId: 'lantern_bearer' as const,
      shop: false,
    };

    const runA = runPolicySimulation(createBotPolicy('kite'), cfg);
    const runB = runPolicySimulation(createBotPolicy('kite'), cfg);

    expect(stripTiming(runA)).toEqual(stripTiming(runB));

    // Spell acceptance & distribution invariants
    expect(runA.totalCasts).toBeGreaterThan(0);
    expect(runA.avgCastsPerNight).toBeGreaterThan(0);
    expect(runA.totalDrawn).toBeGreaterThanOrEqual(cfg.runs * 4);
    expect(runA.burnoutRatio).toBeCloseTo(runA.totalBurnedOut / runA.totalDrawn, 10);
    expect(runA.burnoutRatio).toBeGreaterThanOrEqual(0);
    expect(runA.burnoutRatio).toBeLessThanOrEqual(1);
    expect(runA.highCardPct + runA.realPokerPct).toBeCloseTo(100, 6);
    expect(runA.avgSelectToCastSec).toBeGreaterThanOrEqual(0);
    expect(runA.avgSelectToCastSec).toBeLessThanOrEqual(5);
    expect(runA.avgInterCastSec).toBeGreaterThan(0);
    expect(runA.totalDamage).toBe(runA.totalSpellDamage + runA.totalWeaponDamage);
    expect(runA.avgDmgPerNight).toBeGreaterThan(0);
    expect(runA.avgSpellDmgPerNight).toBeGreaterThan(0);
    expect(sumValues(runA.handTypeCounts)).toBe(runA.totalCasts);
    expect(sumValues(runA.elementCounts)).toBe(runA.totalCasts);
  });

  it('runs all bot policies (including impatient vs patient) headlessly via runBatchSimulation', () => {
    const batch = runBatchSimulation({
      runs: 3,
      nights: 1,
      policies: BOT_POLICY_NAMES,
      seedPrefix: 'bot-all-n1',
      walkerId: 'lantern_bearer',
      shop: false,
      json: false,
    });

    expect(batch).toHaveLength(BOT_POLICY_NAMES.length);
    for (const summary of batch) {
      expect(summary.runs).toBe(3);
      expect(summary.totalCasts).toBeGreaterThan(0);
      expect(summary.avgKills).toBeGreaterThan(0);
      expect(summary.totalDamage).toBe(summary.totalSpellDamage + summary.totalWeaponDamage);
      expect(summary.avgDmgPerNight).toBeGreaterThan(0);
      expect(summary.totalDrawn).toBeGreaterThanOrEqual(3 * 4);
      expect(summary.avgSelectToCastSec).toBeGreaterThanOrEqual(0);
      expect(summary.avgInterCastSec).toBeGreaterThan(0);
      expect(sumValues(summary.handTypeCounts)).toBe(summary.totalCasts);
      expect(sumValues(summary.elementCounts)).toBe(summary.totalCasts);
      expect(summary.avgInkSpent).toBe(0);
      expect(summary.avgWicksAcquired).toBe(0);
    }

    const impatient = batch.find((s) => s.policy === 'impatient');
    const patient = batch.find((s) => s.policy === 'patient');
    expect(impatient).toBeDefined();
    expect(patient).toBeDefined();
    expect(patient!.highCardPct).toBeLessThan(50);
    expect(patient!.highCardPct).toBeLessThan(impatient!.highCardPct);

    const table = formatSummaryTable(
      {
        runs: 3,
        nights: 1,
        policies: BOT_POLICY_NAMES,
        seedPrefix: 'bot-all-n1',
        walkerId: 'lantern_bearer',
        shop: false,
        json: false,
      },
      batch,
    );
    expect(table).toContain('Dmg/N');
    expect(table).toContain('SpellDmg/N');
    expect(table).toContain('Casts/N');
    expect(table).toContain('HighCard');
    expect(table).toContain('Poker %');
    expect(table).toContain('Decide');
    expect(table).toContain('Burnout');
    expect(table).toContain('Spell Hand Distribution (% of casts):');
    expect(table).toContain('Spell Element & Fusion Distribution:');
  });

  it('handles multi-night runs cleanly both with and without between-night ShopEngine purchasing', () => {
    // 1) Multi-night WITHOUT shop
    const noShop = runPolicySimulation(createBotPolicy('kite'), {
      runs: 2,
      nights: 2,
      seedPrefix: 'bot-multi-noshop',
      walkerId: 'lantern_bearer',
      shop: false,
    });
    expect(noShop.shopEnabled).toBe(false);
    expect(noShop.nightSurvivalPct).toHaveLength(2);
    expect(noShop.avgSurvivalNight).toBeGreaterThan(1.0);
    expect(noShop.avgInkSpent).toBe(0);
    expect(noShop.avgWicksAcquired).toBe(0);
    expect(sumValues(noShop.handTypeCounts)).toBe(noShop.totalCasts);
    expect(sumValues(noShop.elementCounts)).toBe(noShop.totalCasts);

    // 2) Multi-night WITH real ShopEngine greedy pass (deterministic + spends ink + acquires upgrades)
    const shopCfg = {
      runs: 2,
      nights: 2,
      seedPrefix: 'bot-multi-shop',
      walkerId: 'lantern_bearer' as const,
      shop: true,
    };
    const withShopA = runPolicySimulation(createBotPolicy('kite'), shopCfg);
    const withShopB = runPolicySimulation(createBotPolicy('kite'), shopCfg);

    expect(stripTiming(withShopA)).toEqual(stripTiming(withShopB));
    expect(withShopA.shopEnabled).toBe(true);
    expect(withShopA.nightSurvivalPct).toHaveLength(2);
    expect(withShopA.avgSurvivalNight).toBeGreaterThan(1.0);
    expect(withShopA.avgInkSpent).toBeGreaterThan(0);
    expect(withShopA.avgShopPurchases).toBeGreaterThan(0);
    expect(sumValues(withShopA.handTypeCounts)).toBe(withShopA.totalCasts);
    expect(sumValues(withShopA.elementCounts)).toBe(withShopA.totalCasts);

    const shopTable = formatSummaryTable(
      {
        ...shopCfg,
        policies: ['kite'],
        json: false,
      },
      [withShopA],
    );
    expect(shopTable).toContain('Spent');
    expect(shopTable).toContain('Wicks');
    expect(shopTable).toContain('Night Survival Curve');
  });
});
