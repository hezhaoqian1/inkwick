import { describe, expect, it } from 'vitest';
import {
  CARD_PACKS_BY_ID,
  HAND_BASE_STATS,
  M1_WICKS,
  MANUAL_PACKS_BY_ID,
  SECTS,
  SHOP_ITEMS_BY_ID,
  WICKS_BY_ID,
} from '../src/data';
import { CardEngine } from '../src/sim/cards';
import { CombatSim } from '../src/sim/combat';
import type { Card, ElementType, SimEvent, WickState } from '../src/sim/contracts';
import { SeededRng, SimEventBus } from '../src/sim/core';
import { createInitialShopPlayer } from '../src/sim/shop';
import {
  BOT_POLICY_NAMES,
  createBotPolicy,
  runGreedyNightShop,
  scorePackCardChoiceForBot,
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

function makeCard(id: string, element: ElementType, rank: number): Card {
  return { id, element, rank, seal: 'none' };
}

function makeWick(wickId: string): WickState {
  const def = WICKS_BY_ID[wickId];
  if (!def) {
    throw new Error(`Unknown wickId in test: ${wickId}`);
  }
  return {
    id: def.id,
    sect: def.sect,
    ...(def.secondarySect ? { secondarySect: def.secondarySect } : {}),
    stacks: 0,
  };
}

function createControlledBotSim(
  handCards: readonly Card[],
  wicks: readonly WickState[],
  seed: string,
): {
  sim: CombatSim;
  casts: Extract<SimEvent, { type: 'spell_cast' }>[];
} {
  const bus = new SimEventBus();
  const casts: Extract<SimEvent, { type: 'spell_cast' }>[] = [];
  bus.on('spell_cast', (ev) => {
    casts.push(ev);
  });

  const cardEngine = new CardEngine({
    deck: handCards,
    rng: new SeededRng(`${seed}-deck`),
    walkerId: 'lantern_bearer',
    openingDrawCount: handCards.length,
    wickCatalog: WICKS_BY_ID,
    sectCatalog: SECTS,
    handStatsTable: HAND_BASE_STATS,
  });

  const sim = new CombatSim(
    {
      seed,
      walkerId: 'lantern_bearer',
      startingWicks: wicks,
      cardEngine,
      openingDrawCount: handCards.length,
    },
    bus,
  );
  // Place enemy at safe kiting range (> 95px) so policies evaluate casting rules cleanly
  sim.spawnEnemy('ink_spirit', sim.getSnapshot().player.x + 220, sim.getSnapshot().player.y);
  return { sim, casts };
}

describe('Headless Bot Rule-Changing Wicks (collectHandEvalOptions)', () => {
  it('recognizes and casts 4-card straight when equipped with wick_step_lightning (步雷诀)', () => {
    const hand: Card[] = [
      makeCard('c_e3', 'ember', 3),
      makeCard('c_f4', 'frost', 4),
      makeCard('c_t5', 'thunder', 5),
      makeCard('c_s6', 'shadow', 6),
      makeCard('c_e9', 'ember', 9),
      makeCard('c_f9', 'frost', 9),
    ];

    for (const policyName of ['kite', 'patient'] as const) {
      const { sim, casts } = createControlledBotSim(
        hand,
        [makeWick('wick_step_lightning')],
        `rule-step-${policyName}`,
      );
      const policy = createBotPolicy(policyName);
      const frame = policy.decide(sim);
      expect(frame.castIndices).toBeDefined();
      sim.step(frame);

      expect(casts).toHaveLength(1);
      expect(casts[0].breakdown.handType).toBe('straight');
      expect(casts[0].breakdown.playedCardIds).toHaveLength(4);
      expect(casts[0].breakdown.scoringCardIds).toHaveLength(4);
      expect([...casts[0].breakdown.playedCardIds].sort()).toEqual([
        'c_e3',
        'c_f4',
        'c_s6',
        'c_t5',
      ]);
    }
  });

  it('recognizes and casts gap-1 straight when equipped with wick_sky_bridge (跳电弧)', () => {
    const hand: Card[] = [
      makeCard('c_e1', 'ember', 1),
      makeCard('c_f3', 'frost', 3),
      makeCard('c_t5', 'thunder', 5),
      makeCard('c_s7', 'shadow', 7),
      makeCard('c_e9', 'ember', 9),
      makeCard('c_f9', 'frost', 9),
    ];

    const { sim, casts } = createControlledBotSim(
      hand,
      [makeWick('wick_sky_bridge')],
      'rule-sky-bridge',
    );
    const policy = createBotPolicy('kite');
    const frame = policy.decide(sim);
    expect(frame.castIndices).toBeDefined();
    sim.step(frame);

    expect(casts).toHaveLength(1);
    expect(casts[0].breakdown.handType).toBe('straight');
    expect(casts[0].breakdown.playedCardIds).toHaveLength(5);
    expect(casts[0].breakdown.scoringCardIds).toHaveLength(5);
  });

  it('recognizes and casts 4-card frost flush when equipped with wick_snow_bridge (断桥雪)', () => {
    const hand: Card[] = [
      makeCard('c_f1', 'frost', 1),
      makeCard('c_f4', 'frost', 4),
      makeCard('c_f7', 'frost', 7),
      makeCard('c_f10', 'frost', 10),
      makeCard('c_e2', 'ember', 2),
      makeCard('c_t2', 'thunder', 2),
    ];

    for (const policyName of ['kite', 'patient'] as const) {
      const { sim, casts } = createControlledBotSim(
        hand,
        [makeWick('wick_snow_bridge')],
        `rule-snow-${policyName}`,
      );
      const policy = createBotPolicy(policyName);
      const frame = policy.decide(sim);
      expect(frame.castIndices).toBeDefined();
      sim.step(frame);

      expect(casts).toHaveLength(1);
      expect(casts[0].breakdown.handType).toBe('flush');
      expect(casts[0].breakdown.primaryElement).toBe('frost');
      expect(casts[0].breakdown.playedCardIds).toHaveLength(4);
      expect(casts[0].breakdown.scoringCardIds).toHaveLength(4);
      expect([...casts[0].breakdown.playedCardIds].sort()).toEqual([
        'c_f1',
        'c_f10',
        'c_f4',
        'c_f7',
      ]);
    }
  });

  it('recognizes and casts 1+1 fusion pair when equipped with wick_twin_channel (双引)', () => {
    const twoCardFusionHand: Card[] = [
      makeCard('c_e6', 'ember', 6),
      makeCard('c_f6', 'frost', 6),
    ];

    for (const policyName of ['patient', 'cautious'] as const) {
      const { sim, casts } = createControlledBotSim(
        twoCardFusionHand,
        [makeWick('wick_twin_channel')],
        `rule-twin-2c-${policyName}`,
      );
      const policy = createBotPolicy(policyName);
      const frame = policy.decide(sim);
      expect(frame.castIndices).toBeDefined();
      sim.step(frame);

      expect(casts).toHaveLength(1);
      expect(casts[0].breakdown.handType).toBe('pair');
      expect(casts[0].breakdown.fusionType).toBe('ember_frost');
      expect(casts[0].breakdown.playedCardIds).toHaveLength(2);
    }

    // Negative control: same-element duplicated pair does NOT trigger fusion, so patient still holds at 4 cards
    const sameElementPairHand: Card[] = [
      makeCard('c_e6_a', 'ember', 6),
      makeCard('c_e6_b', 'ember', 6),
      makeCard('c_t2', 'thunder', 2),
      makeCard('c_s9', 'shadow', 9),
    ];
    const { sim: holdSim } = createControlledBotSim(
      sameElementPairHand,
      [makeWick('wick_twin_channel')],
      'rule-twin-same-el',
    );
    expect(createBotPolicy('patient').decide(holdSim).castIndices).toBeUndefined();
  });

  it('keeps companion cards and evaluates all-cards-score when equipped with wick_all_in_ink (泼墨全收)', () => {
    // 1) Pair + 3 high companion cards: must cast all 5 cards instead of discarding companions
    const pairWithCompanions: Card[] = [
      makeCard('c_e5', 'ember', 5),
      makeCard('c_f5', 'frost', 5),
      makeCard('c_t8', 'thunder', 8),
      makeCard('c_s9', 'shadow', 9),
      makeCard('c_e10', 'ember', 10),
    ];
    const { sim: simPair, casts: castsPair } = createControlledBotSim(
      pairWithCompanions,
      [makeWick('wick_all_in_ink')],
      'rule-all-in-pair',
    );
    const kiteFrame = createBotPolicy('kite').decide(simPair);
    expect(kiteFrame.castIndices).toHaveLength(5);
    simPair.step(kiteFrame);

    expect(castsPair).toHaveLength(1);
    expect(castsPair[0].breakdown.handType).toBe('pair');
    expect(castsPair[0].breakdown.playedCardIds).toHaveLength(5);
    expect(castsPair[0].breakdown.scoringCardIds).toHaveLength(5);

    // 2) 5 singletons forming 2+2 ember+frost fusion under allCardsScore: both impatient & patient cast all 5
    const fiveSingletonFusion: Card[] = [
      makeCard('c_e2', 'ember', 2),
      makeCard('c_f4', 'frost', 4),
      makeCard('c_f6', 'frost', 6),
      makeCard('c_s9', 'shadow', 9),
      makeCard('c_e10', 'ember', 10),
    ];
    for (const policyName of ['impatient', 'patient'] as const) {
      const { sim, casts } = createControlledBotSim(
        fiveSingletonFusion,
        [makeWick('wick_all_in_ink')],
        `rule-all-in-hc-${policyName}`,
      );
      const frame = createBotPolicy(policyName).decide(sim);
      expect(frame.castIndices).toHaveLength(5);
      sim.step(frame);

      expect(casts).toHaveLength(1);
      expect(casts[0].breakdown.handType).toBe('high_card');
      expect(casts[0].breakdown.fusionType).toBe('ember_frost');
      expect(casts[0].breakdown.playedCardIds).toHaveLength(5);
      expect(casts[0].breakdown.scoringCardIds).toHaveLength(5);
    }
  });

  it('produces bit-identical runBatchSimulation output across repeated runs with identical seed', () => {
    const batchCfg = {
      runs: 2,
      nights: 2,
      policies: BOT_POLICY_NAMES,
      seedPrefix: 'bot-rule-wick-det',
      walkerId: 'gambler' as const,
      shop: true,
      json: false,
    };

    const runA = runBatchSimulation(batchCfg);
    const runB = runBatchSimulation(batchCfg);

    expect(runA).toHaveLength(BOT_POLICY_NAMES.length);
    expect(runA.map(stripTiming)).toEqual(runB.map(stripTiming));
  });

  it('invalidates bot cast cache when equipped rule wicks change on the same policy instance', () => {
    const hand: Card[] = [
      makeCard('c_e3', 'ember', 3),
      makeCard('c_f4', 'frost', 4),
      makeCard('c_t5', 'thunder', 5),
      makeCard('c_s6', 'shadow', 6),
      makeCard('c_e9', 'ember', 9),
      makeCard('c_f9', 'frost', 9),
    ];

    const { sim } = createControlledBotSim(hand, [], 'rule-cache-invalidate');
    const policy = createBotPolicy('kite');

    // 1) Without wick_step_lightning: best hand is the 2-card pair of 9s
    const before = policy.decide(sim);
    expect(before.castIndices).toHaveLength(2);

    // 2) Equip wick_step_lightning via shop snapshot on the SAME sim & SAME hand without policy.reset()
    const shopSnap = sim.getShopPlayerSnapshot();
    sim.applyShopSnapshot({
      ...shopSnap,
      wicks: [makeWick('wick_step_lightning')],
    });

    const after = policy.decide(sim);
    expect(after.castIndices).toHaveLength(4);
  });

  it('reuses a single CombatSim instance across nights in shop mode so banked ink and run counters persist', () => {
    const inner = createBotPolicy('kite');
    const seenSims = new Set<CombatSim>();
    let night2StartSnap: ReturnType<CombatSim['getSnapshot']> | null = null;

    const spyPolicy = {
      name: inner.name,
      description: inner.description,
      reset: () => inner.reset?.(),
      decide: (sim: CombatSim) => {
        seenSims.add(sim);
        const snap = sim.getSnapshot();
        if (snap.night === 2 && night2StartSnap === null) {
          night2StartSnap = snap;
        }
        return inner.decide(sim);
      },
    };

    const summary = runPolicySimulation(spyPolicy, {
      runs: 1,
      nights: 2,
      seedPrefix: 'bot-single-instance-shop',
      walkerId: 'lantern_bearer',
      shop: true,
    });

    expect(summary.nightReachedCounts[1]).toBe(1);
    expect(seenSims.size).toBe(1);
    expect(night2StartSnap).not.toBeNull();
    expect(night2StartSnap!.killsThisRun).toBeGreaterThan(0);
    expect(night2StartSnap!.cards.castsThisRun).toBeGreaterThan(0);
    // Kite retains interest reserve in Night 1 shop, so Night 2 must start with banked ink > 0 (for wick_miser_lamp)
    expect(night2StartSnap!.inkDrops).toBeGreaterThan(0);
  });
});

describe('Headless Bot Night Market Full Pool & Deck Services (tools/sim/)', () => {
  it('draws from the full 40-wick Night Market pool by default (not stale m1_core 10-wick subset) and tracks purchased wick/item IDs', () => {
    const m1Ids = new Set(M1_WICKS.map((w) => w.id));
    const purchasedWicks = new Set<string>();
    const purchasedItems = new Set<string>();

    for (let i = 0; i < 18; i++) {
      const base = createInitialShopPlayer('lantern_bearer', 0);
      const richPlayer = { ...base, inkDrops: 120 };
      const res = runGreedyNightShop(
        8,
        richPlayer,
        'patient',
        new SeededRng(`bot-full-pool-${i}`),
      );
      for (const wid of res.wicksPurchasedIds) purchasedWicks.add(wid);
      for (const iid of res.itemsPurchasedIds) purchasedItems.add(iid);
    }

    const nonM1Count = Array.from(purchasedWicks).filter((id) => !m1Ids.has(id)).length;
    expect(nonM1Count).toBeGreaterThanOrEqual(4);
    expect(purchasedItems.size).toBeGreaterThanOrEqual(3);
  });

  it('skips a 3rd dual-sect (twin) wick cleanly at the 2-twin hard cap without aborting remaining shelf purchases', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const twinIds = Object.values(WICKS_BY_ID)
      .filter((w) => Boolean(w.secondarySect))
      .slice(0, 3);
    expect(twinIds).toHaveLength(3);

    const playerAtCap = {
      ...base,
      inkDrops: 120,
      // Intentionally omit redundant WickState.secondarySect to verify bot resolves twin count via wickLookup!
      wicks: twinIds.slice(0, 2).map((w) => ({
        id: w.id,
        sect: w.sect,
        stacks: 0,
      })),
    };

    // Shelf wick catalog contains ONLY the 3rd twin wick -> bot MUST skip it via wickLookup (not abort) and still buy weapons/items/manuals
    const res = runGreedyNightShop(
      10,
      playerAtCap,
      'patient',
      new SeededRng('bot-twin-cap-guard'),
      { wickPoolMode: 'full', wickCatalog: [twinIds[2]] },
    );

    expect(res.player.wicks).toHaveLength(2);
    expect(res.wicksAcquired).toBe(0);
    expect(res.weaponsBought + res.itemsBought + res.manualsBought).toBeGreaterThanOrEqual(2);
  });

  it('applies build-aware stat-item preference across same-rarity / custom catalog items and uses Night Market deck services deterministically', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const scrollCase = SHOP_ITEMS_BY_ID.ghost_scroll_case;
    const mirror = SHOP_ITEMS_BY_ID.moonlight_mirror;
    expect(scrollCase).toBeDefined();
    expect(mirror).toBeDefined();
    expect(scrollCase.rarity).toBe(mirror.rarity);

    // 1) Same-rarity comparison via custom itemCatalog: custom card-engine item (+2 handLimit / +20% drawSpeed)
    //    MUST beat same-rarity / same-price baseline item for patient policy (fails if statModifiers or itemCatalogMap is ignored!)
    const customCardRelic = {
      ...scrollCase,
      id: 'custom_test_hand_engine',
      name: '测试卷匣',
      price: 30,
    };
    const sameRarityPeer = {
      ...mirror,
      id: 'custom_test_peer_mirror',
      name: '测试铜镜',
      price: 30,
    };
    const itemOnlyPlayer = {
      ...base,
      inkDrops: 35,
      wicks: [
        makeWick('wick_remnant_ember'),
        makeWick('wick_cinnabar_furnace'),
        makeWick('wick_crimson_lotus'),
        makeWick('wick_ash_kiln'),
        makeWick('wick_scorch_seal'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
      ],
    };

    const itemRes = runGreedyNightShop(
      12,
      itemOnlyPlayer,
      'patient',
      new SeededRng('bot-item-synergy-1'),
      { wickPoolMode: 'full', itemCatalog: [sameRarityPeer, customCardRelic] },
    );
    expect(itemRes.itemsPurchasedIds).toEqual(['custom_test_hand_engine']);

    // 2) Surplus ink with full wicks & T4 weapons triggers deterministic deck services (wax seal / incinerate / dye)
    const richLatePlayer = { ...itemOnlyPlayer, inkDrops: 180 };
    const svcA = runGreedyNightShop(
      10,
      richLatePlayer,
      'patient',
      new SeededRng('bot-deck-svc-det'),
    );
    const svcB = runGreedyNightShop(
      10,
      richLatePlayer,
      'patient',
      new SeededRng('bot-deck-svc-det'),
    );
    expect(svcA.deckServicesUsed).toBeGreaterThanOrEqual(1);
    expect(svcA).toEqual(svcB);
  });

  it('aggregates Night Market itemPickCounts, wickPickCounts, and avgDeckServicesUsed deterministically in runPolicySimulation', () => {
    const cfg = {
      runs: 2,
      nights: 3,
      seedPrefix: 'bot-pool-telemetry',
      walkerId: 'lantern_bearer' as const,
      shop: true,
    };
    const a = runPolicySimulation(createBotPolicy('patient'), cfg);
    const b = runPolicySimulation(createBotPolicy('patient'), cfg);

    expect(stripTiming(a)).toEqual(stripTiming(b));
    expect(typeof a.avgDeckServicesUsed).toBe('number');
    expect(a.avgDeckServicesUsed).toBeGreaterThanOrEqual(0);
    expect(sumValues(a.wickPickCounts)).toBeGreaterThanOrEqual(0);
    expect(sumValues(a.itemPickCounts)).toBeGreaterThanOrEqual(0);
    expect(sumValues(a.wickPickCounts) + sumValues(a.itemPickCounts) + sumValues(a.weaponPickCounts)).toBeGreaterThan(0);

    const table = formatSummaryTable({ ...cfg, policies: ['patient'], json: false }, [a]);
    expect(table).toContain('Night Market Pool Coverage:');
  });

  it('skips maxOwned-capped relics via countOwnedItem and prioritizes a T2+ weapon merge over a legendary relic when ink only affords one', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const heavenTome = SHOP_ITEMS_BY_ID.celestial_script_casket;
    expect(heavenTome).toBeDefined();
    expect(heavenTome.rarity).toBe('legendary');
    expect(heavenTome.maxOwned).toBe(1);

    // 1) Already owning 1 celestial_script_casket (maxOwned: 1): even if custom itemCatalog only has it, bot MUST skip it cleanly (0 buys of it)
    const cappedPlayer = {
      ...base,
      inkDrops: 120,
      ownedItemIds: ['celestial_script_casket'],
    };
    const cappedRes = runGreedyNightShop(
      16,
      cappedPlayer,
      'patient',
      new SeededRng('bot-max-owned-skip'),
      { wickPoolMode: 'full', itemCatalog: [heavenTome] },
    );
    expect(cappedRes.itemsPurchasedIds).not.toContain('celestial_script_casket');
    expect(cappedRes.wicksAcquired + cappedRes.weaponsBought + cappedRes.manualsBought).toBeGreaterThanOrEqual(2);

    // 2) Legendary relic score calibrated (~80..86) below weapon merges (90+):
    //    when ink only affords EITHER a weapon merge OR the legendary relic, bot picks the weapon merge!
    const mergeContestPlayer = {
      ...base,
      inkDrops: 42,
      wicks: [
        makeWick('wick_remnant_ember'),
        makeWick('wick_cinnabar_furnace'),
        makeWick('wick_crimson_lotus'),
        makeWick('wick_ash_kiln'),
        makeWick('wick_scorch_seal'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 1 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 2 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 3 as const, cooldownRemaining: 0 },
      ],
    };
    const mergeRes = runGreedyNightShop(
      12,
      mergeContestPlayer,
      'patient',
      new SeededRng('bot-legendary-vs-merge'),
      {
        wickPoolMode: 'full',
        itemCatalog: [{ ...heavenTome, price: 38 }],
        weaponCatalog: [
          { id: 'brush_edge', name: '笔锋', basePrice: 10, shortEffect: '近战横扫' },
        ],
      },
    );
    expect(mergeRes.weaponMerges).toBeGreaterThanOrEqual(1);
    expect(mergeRes.itemsPurchasedIds).not.toContain('celestial_script_casket');
  });

  it('scores specialized sealed/4-pick-2 card packs dynamically, completes both picks, and respects weapon-merge priority', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const treasury = CARD_PACKS_BY_ID.pack_imperial_treasury;
    const waxPack = CARD_PACKS_BY_ID.pack_wax_sealed;
    expect(treasury).toBeDefined();
    expect(treasury.pickCount).toBe(2);
    expect(waxPack).toBeDefined();

    // 1) Patient player with full wicks & T4 weapons and 50 ink (leaves < 25 reserve after buying 38-ink treasury):
    //    legendary 4-pick-2 pack MUST clear the interest-reserve threshold (>= 68), record packId, and pick 2 sealed cards.
    const latePlayer = {
      ...base,
      inkDrops: 50,
      wicks: [
        makeWick('wick_snow_bridge'),
        makeWick('wick_ice_crack'),
        makeWick('wick_winter_ink'),
        makeWick('wick_frozen_sleeve'),
        makeWick('wick_eternal_rime'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
      ],
    };

    const packRes = runGreedyNightShop(
      12,
      latePlayer,
      'patient',
      new SeededRng('bot-treasury-4pick2'),
      {
        wickPoolMode: 'full',
        cardPackCatalog: [treasury],
        manualPackCatalog: [{ ...MANUAL_PACKS_BY_ID.manual_standard, price: 99 }],
        itemCatalog: [
          {
            ...SHOP_ITEMS_BY_ID.bamboo_cane,
            price: 99,
          },
        ],
      },
    );
    expect(packRes.cardPacksBought).toBe(1);
    expect(packRes.cardPacksPurchasedIds).toEqual(['pack_imperial_treasury']);
    expect(packRes.cardsAdded).toBe(2);
    expect(packRes.player.deck.length).toBe(latePlayer.deck.length + 2);
    const addedCards = packRes.player.deck.slice(latePlayer.deck.length);
    expect(addedCards.every((c) => c.seal !== 'none')).toBe(true);

    // 2) T2+ weapon merge (90+) MUST still out-prioritize legendary 4-pick-2 pack (<= 84) when ink only affords one
    const contestPlayer = {
      ...latePlayer,
      inkDrops: 42,
      weapons: [
        { id: 'brush_edge' as const, tier: 1 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 2 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 3 as const, cooldownRemaining: 0 },
      ],
    };
    const contestRes = runGreedyNightShop(
      12,
      contestPlayer,
      'patient',
      new SeededRng('bot-treasury-vs-merge'),
      {
        wickPoolMode: 'full',
        cardPackCatalog: [treasury],
        manualPackCatalog: [{ ...MANUAL_PACKS_BY_ID.manual_standard, price: 99 }],
        itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
        weaponCatalog: [
          { id: 'brush_edge', name: '笔锋', basePrice: 10, shortEffect: '近战横扫' },
        ],
      },
    );
    expect(contestRes.weaponMerges).toBeGreaterThanOrEqual(1);
    expect(contestRes.cardPacksBought).toBe(0);
  });

  it('handles 51/52 auto-close on 4-pick-2 packs and skips card packs cleanly at 52/52 without aborting shelf buys', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const treasury = CARD_PACKS_BY_ID.pack_imperial_treasury;

    // Build deterministic 51-card deck (max 2 copies per signature so picks succeed)
    const extraCards: Card[] = [];
    const elems: ElementType[] = ['ember', 'frost', 'thunder', 'shadow'];
    let idx = 0;
    while (base.deck.length + extraCards.length < 51) {
      const el = elems[idx % elems.length];
      const rank = (idx % 10) + 1;
      extraCards.push({ id: `pad_51_${idx}`, element: el, rank, seal: 'none' });
      idx += 1;
    }
    const deck51 = [...base.deck, ...extraCards];
    expect(deck51).toHaveLength(51);

    const player51 = {
      ...base,
      inkDrops: 60,
      deck: deck51,
      wicks: [
        makeWick('wick_remnant_ember'),
        makeWick('wick_cinnabar_furnace'),
        makeWick('wick_crimson_lotus'),
        makeWick('wick_ash_kiln'),
        makeWick('wick_scorch_seal'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
      ],
    };

    const res51 = runGreedyNightShop(
      12,
      player51,
      'patient',
      new SeededRng('bot-pack-51-autoclose'),
      {
        wickPoolMode: 'full',
        cardPackCatalog: [treasury],
        manualPackCatalog: [{ ...MANUAL_PACKS_BY_ID.manual_standard, price: 99 }],
        itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
      },
    );
    expect(res51.cardPacksBought).toBe(1);
    expect(res51.cardsAdded).toBe(1);
    expect(res51.player.deck).toHaveLength(52);

    // At 52/52 full deck, bot MUST skip card_pack cleanly and still purchase other shelf goods
    const player52 = {
      ...base,
      inkDrops: 120,
      deck: [...deck51, { id: 'pad_52', element: 'ember' as const, rank: 10, seal: 'none' as const }],
    };
    expect(player52.deck).toHaveLength(52);
    const res52 = runGreedyNightShop(
      12,
      player52,
      'patient',
      new SeededRng('bot-pack-52-skip'),
      {
        wickPoolMode: 'full',
        cardPackCatalog: [treasury],
      },
    );
    expect(res52.cardPacksBought).toBe(0);
    expect(res52.cardsAdded).toBe(0);
    expect(res52.wicksAcquired + res52.weaponsBought + res52.itemsBought + res52.manualsBought).toBeGreaterThanOrEqual(2);
  });

  it('tracks cardPackPickCounts deterministically in runPolicySimulation and formats distinctPacks in summary table', () => {
    const cfg = {
      runs: 2,
      nights: 3,
      seedPrefix: 'bot-pack-telemetry',
      walkerId: 'lantern_bearer' as const,
      shop: true,
    };
    const a = runPolicySimulation(createBotPolicy('patient'), cfg);
    const b = runPolicySimulation(createBotPolicy('patient'), cfg);

    expect(stripTiming(a)).toEqual(stripTiming(b));
    expect(a.cardPackPickCounts).toBeDefined();
    expect(sumValues(a.cardPackPickCounts)).toBeGreaterThanOrEqual(0);

    const table = formatSummaryTable({ ...cfg, policies: ['patient'], json: false }, [a]);
    expect(table).toContain('distinctPacks:');
  });

  it('weights dominant-element & wax-seal pack choices and avoids 6-copy signature caps', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const frostCard: Card = { id: 'p_f7', element: 'frost', rank: 7, seal: 'none' };
    const offElementCard: Card = { id: 'p_e9', element: 'ember', rank: 9, seal: 'none' };
    const sealedCard: Card = { id: 'p_t6', element: 'thunder', rank: 6, seal: 'cinnabar' };

    const frostScore = scorePackCardChoiceForBot(frostCard, base, 'frost', 'patient');
    const offScore = scorePackCardChoiceForBot(offElementCard, base, 'frost', 'patient');
    const sealedScore = scorePackCardChoiceForBot(sealedCard, base, 'frost', 'patient');

    expect(frostScore).toBeGreaterThan(offScore);
    expect(sealedScore).toBeGreaterThan(offScore);

    // Card already at MAX_SAME_ELEMENT_RANK_COPIES (6) MUST return -1 so bot falls back to next valid option
    const cappedDeck: Card[] = [
      ...base.deck.filter((c) => !(c.element === 'frost' && c.rank === 7)),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `cap_f7_${i}`,
        element: 'frost' as const,
        rank: 7,
        seal: 'none' as const,
      })),
    ];
    const cappedPlayer = { ...base, deck: cappedDeck };
    expect(scorePackCardChoiceForBot(frostCard, cappedPlayer, 'frost', 'patient')).toBe(-1);
    expect(scorePackCardChoiceForBot(offElementCard, cappedPlayer, 'frost', 'patient')).toBeGreaterThan(0);
  });

  it('scores 5 manual scroll variants dynamically, completes 4-pick-2 +2 level grandmaster tome, and respects weapon-merge priority', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const grandmaster = MANUAL_PACKS_BY_ID.manual_grandmaster_tome;
    const highHand = MANUAL_PACKS_BY_ID.manual_high_hand;
    expect(grandmaster).toBeDefined();
    expect(grandmaster.pickCount).toBe(2);
    expect(grandmaster.levelsPerPick).toBe(2);
    expect(highHand).toBeDefined();

    // 1) Patient player with full wicks & T4 weapons and 55 ink (leaves < 25 reserve after buying 44-ink grandmaster tome):
    //    legendary 4-pick-2 +2 tome MUST clear the interest-reserve threshold (>= 68), pick 2 distinct manuals (+4 total levels), and record packId.
    const latePlayer = {
      ...base,
      inkDrops: 55,
      wicks: [
        makeWick('wick_snow_bridge'),
        makeWick('wick_ice_crack'),
        makeWick('wick_winter_ink'),
        makeWick('wick_frozen_sleeve'),
        makeWick('wick_eternal_rime'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
      ],
    };

    const tomeRes = runGreedyNightShop(
      14,
      latePlayer,
      'patient',
      new SeededRng('bot-grandmaster-4pick2'),
      {
        wickPoolMode: 'full',
        manualPackCatalog: [grandmaster],
        itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
        cardPackCatalog: [{ ...CARD_PACKS_BY_ID.pack_standard, price: 99 }],
      },
    );
    expect(tomeRes.manualsBought).toBe(1);
    expect(tomeRes.manualPacksPurchasedIds).toEqual(['manual_grandmaster_tome']);
    expect(tomeRes.manualLevelsGained).toBe(4);
    const upgradedHands = Object.entries(tomeRes.player.manualLevels).filter(
      ([ht, lv]) => lv > (latePlayer.manualLevels[ht as keyof typeof latePlayer.manualLevels] ?? 1),
    );
    expect(upgradedHands).toHaveLength(2);
    expect(upgradedHands.every(([, lv]) => lv === 3)).toBe(true);

    // 2) T2+ weapon merge (90+) MUST still beat grandmaster tome (<= 86) when ink only affords one
    const contestPlayer = {
      ...latePlayer,
      inkDrops: 48,
      weapons: [
        { id: 'brush_edge' as const, tier: 1 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 2 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 3 as const, cooldownRemaining: 0 },
      ],
    };
    const contestRes = runGreedyNightShop(
      14,
      contestPlayer,
      'patient',
      new SeededRng('bot-grandmaster-vs-merge'),
      {
        wickPoolMode: 'full',
        manualPackCatalog: [grandmaster],
        itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
        cardPackCatalog: [{ ...CARD_PACKS_BY_ID.pack_standard, price: 99 }],
        weaponCatalog: [
          { id: 'brush_edge', name: '笔锋', basePrice: 10, shortEffect: '近战横扫' },
        ],
      },
    );
    expect(contestRes.weaponMerges).toBeGreaterThanOrEqual(1);
    expect(contestRes.manualsBought).toBe(0);
  });

  it('has patient buy high-hand +2 manual over interest reserve while impatient discounts highHandOnly manuals', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const highHand = MANUAL_PACKS_BY_ID.manual_high_hand;
    const lockedPlayer = {
      ...base,
      inkDrops: 40, // leaves 12 < 25 reserve after 28-ink manual_high_hand
      wicks: [
        makeWick('wick_snow_bridge'),
        makeWick('wick_ice_crack'),
        makeWick('wick_winter_ink'),
        makeWick('wick_frozen_sleeve'),
        makeWick('wick_eternal_rime'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
        { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
      ],
    };
    const shopCfg = {
      wickPoolMode: 'full' as const,
      manualPackCatalog: [highHand],
      itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
      cardPackCatalog: [{ ...CARD_PACKS_BY_ID.pack_standard, price: 99 }],
    };

    const patientRes = runGreedyNightShop(8, lockedPlayer, 'patient', new SeededRng('bot-hh-p'), shopCfg);
    const impatientRes = runGreedyNightShop(8, lockedPlayer, 'impatient', new SeededRng('bot-hh-p'), shopCfg);

    expect(patientRes.manualsBought).toBe(1);
    expect(patientRes.manualLevelsGained).toBe(2);
    expect(patientRes.manualPacksPurchasedIds).toEqual(['manual_high_hand']);
    expect(impatientRes.manualsBought).toBe(0);
  });

  it('tracks manualPackPickCounts deterministically in runPolicySimulation and formats distinctManuals in summary table', () => {
    const cfg = {
      runs: 2,
      nights: 3,
      seedPrefix: 'bot-manual-telemetry',
      walkerId: 'lantern_bearer' as const,
      shop: true,
    };
    const a = runPolicySimulation(createBotPolicy('patient'), cfg);
    const b = runPolicySimulation(createBotPolicy('patient'), cfg);

    expect(stripTiming(a)).toEqual(stripTiming(b));
    expect(a.manualPackPickCounts).toBeDefined();
    expect(sumValues(a.manualPackPickCounts)).toBeGreaterThanOrEqual(0);

    const table = formatSummaryTable({ ...cfg, policies: ['patient'], json: false }, [a]);
    expect(table).toContain('distinctManuals:');
  });

  it('prioritizes multi-step weapon cascade merges (T1+T1+T2 -> T3) over a plain T1->T2 merge when ink affords only one', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0);
    const cascadePlayer = {
      ...base,
      inkDrops: 12,
      wicks: [
        makeWick('wick_remnant_ember'),
        makeWick('wick_cinnabar_furnace'),
        makeWick('wick_crimson_lotus'),
        makeWick('wick_ash_kiln'),
        makeWick('wick_scorch_seal'),
      ],
      weapons: [
        { id: 'brush_edge' as const, tier: 1 as const, cooldownRemaining: 0 },
        { id: 'brush_edge' as const, tier: 2 as const, cooldownRemaining: 0 },
        { id: 'ink_bolt' as const, tier: 1 as const, cooldownRemaining: 0 },
      ],
    };

    // Place ink_bolt BEFORE brush_edge in a 2-weapon catalog so index tie-breaking favors ink_bolt unless cascade tier is scored higher!
    const res = runGreedyNightShop(
      3,
      cascadePlayer,
      'patient',
      new SeededRng('bot-weapon-cascade-priority'),
      {
        wickPoolMode: 'full',
        weaponCatalog: [
          { id: 'ink_bolt', name: '墨弹', basePrice: 10, shortEffect: '追踪墨弹' },
          { id: 'brush_edge', name: '笔锋', basePrice: 10, shortEffect: '近战横扫' },
        ],
        itemCatalog: [{ ...SHOP_ITEMS_BY_ID.bamboo_cane, price: 99 }],
        cardPackCatalog: [{ ...CARD_PACKS_BY_ID.pack_standard, price: 99 }],
        manualPackCatalog: [{ ...MANUAL_PACKS_BY_ID.manual_standard, price: 99 }],
      },
    );

    expect(res.weaponMerges).toBe(1);
    expect(res.weaponsPurchasedIds).toEqual(['brush_edge']);
    expect(res.player.weapons.some((w) => w.id === 'brush_edge' && w.tier === 3)).toBe(true);
  });
});
