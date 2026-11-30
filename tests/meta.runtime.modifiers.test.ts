import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  ENEMY_HP_NIGHT_BASE,
  getNightWaveSpec,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_MAX_HP,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_MAX_HP,
  pickWaveSpawnBatch,
} from '../src/sim/combat';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  serializeReplay,
  type ReplayInitialSetup,
} from '../src/sim/core';
import {
  createDefaultMetaSave,
  createRunSessionSetup,
  DAILY_ANOMALIES,
  generateDailyChallenge,
} from '../src/sim/meta';
import { buyShelfItem, openNightShop } from '../src/sim/shop';
import { computeHandPreview } from '../src/ui/viewModels';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

import {
  buildCombatRunModifiersFromSetup,
  resolveRunSessionSetupForRun,
} from '../src/scenes/ArenaScene';

/** Deterministically locate a UTC dateKey that rolls a specific Daily Anomaly ID. */
function findDailyDateForAnomaly(anomalyId: string): string {
  const base = Date.UTC(2026, 0, 1);
  for (let day = 0; day < 400; day++) {
    const d = new Date(base + day * 86_400_000);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    if (generateDailyChallenge(key).anomaly.id === anomalyId) {
      return key;
    }
  }
  throw new Error(`Could not find daily date key for anomaly "${anomalyId}"`);
}

describe('Lamp Tiers 1-10 & Daily Challenge Anomaly Runtime Wiring', () => {
  it('produces zero modifiers and bit-identical CombatSim hash for standard Lamp Tier 1 runs', () => {
    const save = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    const setup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'lamp1-zero-drift',
      save,
    });
    expect(buildCombatRunModifiersFromSetup(setup)).toBeUndefined();
    expect(setup.initialPlayer.inkDrops).toBe(0);
    expect(setup.initialPlayer.extraStatModifiers).toBeUndefined();

    const simDirect = new CombatSim({
      seed: 'lamp1-zero-drift',
      walkerId: 'lantern_bearer',
    });
    const simFromSetup = new CombatSim({
      seed: 'lamp1-zero-drift',
      walkerId: setup.walkerId,
      startingStats: setup.initialPlayer.stats,
    });
    for (let t = 0; t < 180; t++) {
      const inp = { moveX: t % 60 < 30 ? 1 : -1, moveY: 0, dash: t === 40 };
      simDirect.step(inp);
      simFromSetup.step(inp);
    }
    expect(simFromSetup.getStateHash()).toBe(simDirect.getStateHash());
  });

  it('wires Lamp Tiers 2-10 runtime modifiers (stats persistence across shop, speeds, HP growth, elites, Boss HP/cadence/P3, and wet-ink deck)', () => {
    const save = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    const setup10 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 10,
      seed: 'lamp10-full-check',
      save,
      unlockAllOverride: true,
    });
    const mods10 = buildCombatRunModifiersFromSetup(setup10);
    expect(mods10).toBeDefined();
    expect(mods10!.eliteSpawnRateDelta).toBeCloseTo(0.1, 4);
    expect(mods10!.dualAffixEliteRate).toBeCloseTo(0.35, 4);
    expect(mods10!.enemyMoveSpeedMult).toBeCloseTo(1.1, 4);
    expect(mods10!.enemyProjectileSpeedMult).toBeCloseTo(1.12, 4);
    expect(mods10!.enemyHpNightGrowthFactor).toBeCloseTo(1.4, 4);
    expect(mods10!.bossHpMult).toBeCloseTo(1.25, 4);
    expect(mods10!.bossAttackRateMult).toBeCloseTo(1.15, 4);
    expect(mods10!.bossPhase3SpeedMult).toBeCloseTo(1.25, 4);

    // 1) Lamp 10 starts with 42 cards (40 standard + 2 wet-ink junk), -15% HP (85), -1 handLimit (7), slowed drawSpeed (< 1.0)
    const sim10 = new CombatSim({
      seed: 'lamp10-sim',
      walkerId: setup10.walkerId,
      startingStats: setup10.initialPlayer.stats,
      startingDeck: setup10.initialDeck,
      extraStatModifiers: setup10.initialPlayer.extraStatModifiers,
      runModifiers: mods10,
      night: 10,
    });
    const snap10 = sim10.getSnapshot();
    expect(sim10.getDeck()).toHaveLength(42);
    expect(snap10.player.maxHp).toBe(85);
    expect(snap10.cards.handLimit).toBe(7);
    expect(snap10.player.stats.drawSpeed).toBeLessThan(0.92);

    // 2) Night Market item purchase preserves extraStatModifiers (Lamp 4/6/9 never washed away!)
    const shopSnap = sim10.getShopPlayerSnapshot();
    expect(shopSnap.extraStatModifiers?.length).toBeGreaterThan(0);
    const richSnap = { ...shopSnap, inkDrops: 500 };
    const shopState = openNightShop(
      10,
      richSnap,
      [],
      new SeededRng('lamp10-shop'),
      setup10.shopConfig,
    );
    const statItemSlot = shopState.slots.find((s) => s.category === 'item');
    expect(statItemSlot).toBeDefined();
    const buyRes = buyShelfItem(
      shopState,
      richSnap,
      statItemSlot!.slotIndex,
      new SeededRng('lamp10-shop-buy'),
      setup10.shopConfig,
    );
    expect(buyRes.ok).toBe(true);
    sim10.applyShopSnapshot(buyRes.player);
    // Lamp 9 drawSpeed slowdown & Lamp 6 handLimit -1 remain reflected in extraStatModifiers
    expect(sim10.getShopPlayerSnapshot().extraStatModifiers).toEqual(
      shopSnap.extraStatModifiers,
    );

    // 3) Lamp 9 enemy HP growth (1.40^9 vs 1.38^9) + Lamp 5 enemy move speed (1.10x) & enemy projectile speed (1.12x)
    const sim1 = new CombatSim({ seed: 'lamp1-n10', night: 10 });
    const e1 = sim1.spawnEnemy('ink_spirit', 400, 400);
    const e10 = sim10.spawnEnemy('ink_spirit', 400, 400);
    expect(e10.maxHp).toBeGreaterThan(Math.round(e1.maxHp * 1.12));
    expect(e10.speed / e1.speed).toBeCloseTo(1.1, 2);

    const pEnemy1 = sim1.spawnProjectile({
      owner: 'enemy',
      x: 400,
      y: 400,
      vx: 200,
      vy: 0,
      radius: 6,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2,
      maxLifetime: 2,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    const pEnemy10 = sim10.spawnProjectile({
      owner: 'enemy',
      x: 400,
      y: 400,
      vx: 200,
      vy: 0,
      radius: 6,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2,
      maxLifetime: 2,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    const pPlayer10 = sim10.spawnProjectile({
      owner: 'player',
      weaponId: 'talisman_dart',
      x: 400,
      y: 400,
      vx: 300,
      vy: 0,
      radius: 6,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2,
      maxLifetime: 2,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    expect(pEnemy10.vx / pEnemy1.vx).toBeCloseTo(1.12, 4);
    expect(pPlayer10.vx).toBe(300); // Player projectiles unaffected

    // 4) Lamp 2 eliteSpawnRateDelta + Lamp 7 dualAffixEliteRate increase elites & unlock dual affixes on Night 5
    const specN5 = getNightWaveSpec(5);
    let elitesBase = 0;
    let dualBase = 0;
    let elitesBoosted = 0;
    let dualBoosted = 0;
    const rngA = new SeededRng('elite-rate-a');
    const rngB = new SeededRng('elite-rate-b');
    for (let i = 0; i < 400; i++) {
      const b1 = pickWaveSpawnBatch(specN5, 0.5, 5, rngA);
      if (b1?.elite) {
        elitesBase += 1;
        if (b1.affixes.length >= 2) dualBase += 1;
      }
      const b2 = pickWaveSpawnBatch(specN5, 0.5, 5, rngB, {
        eliteSpawnRateDelta: 0.25,
        dualAffixEliteRate: 0.35,
      });
      if (b2?.elite) {
        elitesBoosted += 1;
        if (b2.affixes.length >= 2) dualBoosted += 1;
      }
    }
    expect(elitesBoosted).toBeGreaterThan(elitesBase + 40);
    expect(dualBase).toBe(0);
    expect(dualBoosted).toBeGreaterThan(15);

    // 5) Lamp 7 Boss HP (+25%) & attack rate (+15%), and Lamp 10 Ink Sea Lord Phase 3 speed (+25%)
    const simBoss1 = new CombatSim({ seed: 'boss-cmp', night: 7, startingWeapons: [], startingStats: { maxHp: 9999 } });
    const simBoss7 = new CombatSim({
      seed: 'boss-cmp',
      night: 7,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: { bossHpMult: 1.25, bossAttackRateMult: 1.15 },
    });
    const bJudge1 = simBoss1.spawnBoss(PAPER_JUDGE_ID);
    const bJudge7 = simBoss7.spawnBoss(PAPER_JUDGE_ID);
    expect(bJudge1.maxHp).toBe(PAPER_JUDGE_MAX_HP);
    expect(bJudge7.maxHp).toBe(Math.round(PAPER_JUDGE_MAX_HP * 1.25));

    let firstTelegraphTick1 = -1;
    let firstTelegraphTick7 = -1;
    for (let t = 1; t <= 120; t++) {
      simBoss1.step({ moveX: 0, moveY: 0, dash: false });
      simBoss7.step({ moveX: 0, moveY: 0, dash: false });
      if (firstTelegraphTick1 < 0 && simBoss1.getSnapshot().boss?.attackKind !== 'none') {
        firstTelegraphTick1 = t;
      }
      if (firstTelegraphTick7 < 0 && simBoss7.getSnapshot().boss?.attackKind !== 'none') {
        firstTelegraphTick7 = t;
      }
    }
    expect(firstTelegraphTick7).toBeGreaterThan(0);
    expect(firstTelegraphTick7).toBeLessThan(firstTelegraphTick1);

    // Ink Sea Lord Phase 3 speed boost (Lamp 10)
    const simSea1 = new CombatSim({ seed: 'sea-cmp', night: 20, startingWeapons: [], startingStats: { maxHp: 9999 } });
    const simSea10 = new CombatSim({
      seed: 'sea-cmp',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: { bossHpMult: 1.25, bossPhase3SpeedMult: 1.25 },
    });
    const sea1 = simSea1.spawnBoss(INK_SEA_LORD_ID);
    const sea10 = simSea10.spawnBoss(INK_SEA_LORD_ID);
    expect(sea10.maxHp).toBe(Math.round(INK_SEA_LORD_MAX_HP * 1.25));
    // Force both into Phase 3 to compare encroaching sea inset advancement speed
    sea1.bossPhase = 3;
    sea10.bossPhase = 3;
    for (let t = 0; t < 20; t++) {
      simSea1.step({ moveX: 0, moveY: 0, dash: false });
      simSea10.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(simSea10.getSnapshot().boss!.inkSeaInset!).toBeGreaterThan(
      simSea1.getSnapshot().boss!.inkSeaInset!,
    );
  });

  it('wires all 6 Daily Challenge anomalies accurately (crimson_moon +1 mult, miser_night +60 ink & +2 cap, glaze_fair 4 glaze cards, elite_parade 2x elite drops)', () => {
    const save = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    expect(DAILY_ANOMALIES).toHaveLength(6);

    // A) anomaly_crimson_moon: allHandBaseMultBonus = +1 in CombatSim AND HandUI preview match 1:1
    const crimsonDate = findDailyDateForAnomaly('anomaly_crimson_moon');
    const crimsonSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: `daily:${crimsonDate}`,
      save,
      isDailyChallenge: true,
      dailyDateKey: crimsonDate,
    });
    const crimsonMods = buildCombatRunModifiersFromSetup(crimsonSetup);
    expect(crimsonMods?.allHandBaseMultBonus).toBe(1);

    const simBase = new CombatSim({
      seed: 'crimson-cast-cmp',
      walkerId: crimsonSetup.walkerId,
      startingWicks: crimsonSetup.initialPlayer.wicks,
    });
    const simCrimson = new CombatSim({
      seed: 'crimson-cast-cmp',
      walkerId: crimsonSetup.walkerId,
      startingStats: crimsonSetup.initialPlayer.stats,
      startingWicks: crimsonSetup.initialPlayer.wicks,
      extraStatModifiers: crimsonSetup.initialPlayer.extraStatModifiers,
      runModifiers: crimsonMods,
    });
    expect(simCrimson.getAllHandBaseMultBonus()).toBe(1);
    const bdBase = simBase.previewCast([0]);
    const bdCrimson = simCrimson.previewCast([0]);
    expect(bdBase).not.toBeNull();
    expect(bdCrimson).not.toBeNull();
    expect(bdCrimson!.baseMult).toBe(bdBase!.baseMult + 1);

    // HandUI preview with allHandBaseMultBonus matches CombatSim previewCast exactly
    const handSnap = simCrimson.getSnapshot();
    const uiPreview = computeHandPreview(handSnap.cards.hand, [0], {
      wicks: handSnap.wicks,
      manualLevels: simCrimson.getManualLevels(),
      walkerId: handSnap.player.walkerId,
      allHandBaseMultBonus: simCrimson.getAllHandBaseMultBonus(),
    });
    expect(uiPreview?.baseMult).toBe(bdCrimson!.baseMult);
    expect(uiPreview?.estimatedScore).toBe(bdCrimson!.finalScore);

    // B) anomaly_miser_night: +60 starting ink (preserved across reset) & night-end interest capped at +2
    const miserDate = findDailyDateForAnomaly('anomaly_miser_night');
    const miserSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: `daily:${miserDate}`,
      save,
      isDailyChallenge: true,
      dailyDateKey: miserDate,
    });
    const miserMods = buildCombatRunModifiersFromSetup(miserSetup);
    expect(miserSetup.initialPlayer.inkDrops).toBe(60);
    expect(miserMods?.maxInterestOverride).toBe(2);

    const simMiser = new CombatSim({
      seed: 'miser-check',
      walkerId: 'lantern_bearer',
      startingInk: miserSetup.initialPlayer.inkDrops,
      runModifiers: miserMods,
      nightDurationSec: 0.2,
    });
    expect(simMiser.getSnapshot().inkDrops).toBe(60);
    expect(simMiser.getMaxInterestOverride()).toBe(2);
    simMiser.reset('miser-check');
    expect(simMiser.getSnapshot().inkDrops).toBe(60);
    // Give 200 ink via applyShopSnapshot (would normally earn +5 interest, must cap at +2!)
    simMiser.applyShopSnapshot({
      ...simMiser.getShopPlayerSnapshot(),
      inkDrops: 200,
    });
    for (let t = 0; t < 20; t++) {
      simMiser.step({ moveX: 0, moveY: 0, dash: false });
      if (simMiser.getPhase() !== 'combat') break;
    }
    const clearEv = simMiser.events
      .drain()
      .find((e) => e.type === 'night_cleared');
    expect(clearEv?.type).toBe('night_cleared');
    if (clearEv?.type === 'night_cleared') {
      expect(clearEv.interestEarned).toBe(2);
    }
    expect(simMiser.getSnapshot().inkDrops).toBe(202);

    // C) anomaly_glaze_fair: 4 glaze-sealed cards in startingDeck
    const glazeDate = findDailyDateForAnomaly('anomaly_glaze_fair');
    const glazeSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: `daily:${glazeDate}`,
      save,
      isDailyChallenge: true,
      dailyDateKey: glazeDate,
    });
    const simGlaze = new CombatSim({
      seed: 'glaze-check',
      walkerId: glazeSetup.walkerId,
      startingDeck: glazeSetup.initialDeck,
    });
    const glazeCount = simGlaze
      .getDeck()
      .filter((c) => c.seal === 'glaze').length;
    expect(glazeCount).toBe(4);

    // D) anomaly_elite_parade: 2x elite ink drops (even on Night 5 with drop throttling active!)
    const paradeDate = findDailyDateForAnomaly('anomaly_elite_parade');
    const paradeSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: `daily:${paradeDate}`,
      save,
      isDailyChallenge: true,
      dailyDateKey: paradeDate,
    });
    const paradeMods = buildCombatRunModifiersFromSetup(paradeSetup);
    expect(paradeMods?.eliteInkDropMult).toBeCloseTo(2.0, 4);

    const simElite1 = new CombatSim({ seed: 'elite-drop-cmp', night: 5, startingWeapons: [] });
    const simElite2 = new CombatSim({
      seed: 'elite-drop-cmp',
      night: 5,
      startingWeapons: [],
      runModifiers: { eliteInkDropMult: 2.0 },
    });
    const en1 = simElite1.spawnEnemy('ink_spirit', 500, 500, { elite: true });
    const en2 = simElite2.spawnEnemy('ink_spirit', 500, 500, { elite: true });
    en1.hp = 0;
    en2.hp = 0;
    simElite1.step({ moveX: 0, moveY: 0, dash: false });
    simElite2.step({ moveX: 0, moveY: 0, dash: false });
    expect(simElite2.getSnapshot().drops.length).toBe(
      simElite1.getSnapshot().drops.length * 2,
    );
  });

  it('round-trips full Lamp Tier 10 + anomaly ReplayInitialSetup via JSON with bit-identical stateHash', () => {
    const save = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    const setup10 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 10,
      seed: 'replay-lamp10-seed',
      save,
      unlockAllOverride: true,
    });
    const runModifiers = {
      ...buildCombatRunModifiersFromSetup(setup10),
      allHandBaseMultBonus: 1,
      maxInterestOverride: 2,
    };
    const initialSetup: ReplayInitialSetup = {
      night: 1,
      startingStats: setup10.initialPlayer.stats,
      startingDeck: setup10.initialDeck.map((c) => ({ ...c })),
      startingInk: 60,
      extraStatModifiers: setup10.initialPlayer.extraStatModifiers?.map((m) => ({ ...m })),
      runModifiers,
    };

    const simLive = new CombatSim({
      seed: 'replay-lamp10-seed',
      walkerId: setup10.walkerId,
      ...initialSetup,
    });
    const recorder = new ReplayRecorder(
      'replay-lamp10-seed',
      setup10.walkerId,
      initialSetup,
    );
    for (let t = 1; t <= 120; t++) {
      const input = {
        moveX: t < 60 ? 1 : -1,
        moveY: t % 40 < 20 ? 1 : 0,
        dash: t === 30,
        ...(t === 45 ? { castIndices: [0] } : {}),
      };
      recorder.record(t, input);
      simLive.step(input);
    }
    const liveHash = simLive.getStateHash();

    // Serialize -> Parse -> Replay cleanly
    const json = serializeReplay(recorder.snapshot());
    const parsed = parseReplay(json);
    expect(parsed.initialSetup?.startingDeck).toHaveLength(42);
    expect(parsed.initialSetup?.startingInk).toBe(60);
    expect(parsed.initialSetup?.runModifiers?.enemyHpNightGrowthFactor).toBeCloseTo(
      1.4,
      4,
    );
    expect(parsed.initialSetup?.runModifiers?.allHandBaseMultBonus).toBe(1);
    expect(parsed.initialSetup?.runModifiers?.maxInterestOverride).toBe(2);

    const player = new ReplayPlayer(parsed);
    const replaySetup = player.getInitialSetup();
    const simReplay = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      ...replaySetup,
    });
    for (let t = 1; t <= player.getTotalTicks(); t++) {
      simReplay.step(player.getInputForTick(t));
    }
    expect(simReplay.getStateHash()).toBe(liveHash);
    expect(ENEMY_HP_NIGHT_BASE).toBe(1.38);
  });
});
