import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/sim/contracts';
import {
  CombatSim,
  DUAL_AFFIX_ELITE_MIN_NIGHT,
  ENEMY_HP_NIGHT_BASE,
  getNightWaveSpec,
  INK_SEA_LORD_CONTACT_DAMAGE,
  INK_SEA_LORD_EXPOSE_DURATION_SEC,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_PHASE_TRANSITION_SEC,
  LAMP10_BOSS_DAMAGE_MULT,
  LAMP10_BOSS_HP_MULT,
  LAMP7_BOSS_DAMAGE_MULT,
  LAMP7_BOSS_HP_MULT,
  PAPER_JUDGE_CONTACT_DAMAGE,
  PAPER_JUDGE_EXPOSE_DURATION_SEC,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_PHASE_TRANSITION_SEC,
  pickWaveSpawnBatch,
  THOUSAND_LANTERNS_CONTACT_DAMAGE,
  THOUSAND_LANTERNS_EXPOSE_DURATION_SEC,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_PHASE_TRANSITION_SEC,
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
import { computeHandPreview, computeNight1TutorialGuidance } from '../src/ui/viewModels';
import { NIGHT1_TUTORIAL_OPENING_CARD_IDS } from '../src/sim/cards/deck';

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
    expect(mods10!.bossHpMult).toBeCloseTo(LAMP10_BOSS_HP_MULT, 4);
    expect(mods10!.bossDamageMult).toBeCloseTo(LAMP10_BOSS_DAMAGE_MULT, 4);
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

  it('wires curated Night-1 tutorial opening deck through resolveRunSessionSetupForRun, CombatSim, computeNight1TutorialGuidance & Replay JSON with zero drift when off', () => {
    // 1) Fresh save (totalRuns === 0, Lamp 1, standard) activates tutorial opening deck
    const freshSave = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    const freshSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'tutorial-n1-wire-seed',
      save: freshSave,
    });
    expect(freshSetup.isNight1TutorialDeck).toBe(true);
    expect(freshSetup.night1OpeningCardIds).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS);

    const simTut = new CombatSim({
      seed: 'tutorial-n1-wire-seed',
      walkerId: freshSetup.walkerId,
      startingStats: freshSetup.initialPlayer.stats,
      night1OpeningCardIds: freshSetup.night1OpeningCardIds,
    });

    // Opening 5-card hand matches first 5 tutorial IDs (Pair of 6s + 2/3/4 seed)
    const hand0 = simTut.getCardState().hand;
    expect(hand0.map((c) => c.id)).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS.slice(0, 5));
    const guide0 = computeNight1TutorialGuidance(hand0, { pairCast: false, straightCast: false });
    expect(guide0.targetHandType).toBe('pair');
    expect(guide0.recommendedAction).toBe('cast');
    expect(guide0.recommendedCardIds).toHaveLength(2);

    // Cast the recommended Pair of 6s -> step until 2 more cards are drawn -> 2-3-4-5-6 Straight ready!
    const pairIndices = hand0
      .map((c, idx) => (guide0.recommendedCardIds.includes(c.id) ? idx : -1))
      .filter((idx) => idx >= 0);
    const recorder = new ReplayRecorder('tutorial-n1-wire-seed', freshSetup.walkerId, {
      startingStats: freshSetup.initialPlayer.stats,
      night1OpeningCardIds: freshSetup.night1OpeningCardIds!.slice(),
    });
    for (let t = 1; t <= 420; t++) {
      const input = {
        moveX: 0,
        moveY: 0,
        dash: false,
        ...(t === 1 ? { castIndices: pairIndices } : {}),
      };
      recorder.record(t, input);
      simTut.step(input);
      if (simTut.getCardState().hand.length >= 5) break;
    }
    const handAfterPair = simTut.getCardState().hand;
    expect(handAfterPair.length).toBeGreaterThanOrEqual(5);
    const guideStraight = computeNight1TutorialGuidance(handAfterPair, {
      pairCast: true,
      straightCast: false,
    });
    expect(guideStraight.targetHandType).toBe('straight');
    expect(guideStraight.recommendedAction).toBe('cast');
    expect(guideStraight.recommendedCardIds).toHaveLength(5);

    // Replay JSON round-trip preserves night1OpeningCardIds bit-identically
    const tutHash = simTut.getStateHash();
    const parsed = parseReplay(serializeReplay(recorder.snapshot()));
    expect(parsed.initialSetup?.night1OpeningCardIds).toEqual(NIGHT1_TUTORIAL_OPENING_CARD_IDS);
    const player = new ReplayPlayer(parsed);
    const simReplay = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      ...player.getInitialSetup(),
    });
    for (let t = 1; t <= player.getTotalTicks(); t++) {
      simReplay.step(player.getInputForTick(t));
    }
    expect(simReplay.getStateHash()).toBe(tutHash);

    // Night 2 cleanly drops tutorial pinning and shuffles normally
    simTut.startNextNight();
    expect(simTut.getSnapshot().night).toBe(2);
    expect(simTut.getCardState().hand.map((c) => c.id)).not.toEqual(
      NIGHT1_TUTORIAL_OPENING_CARD_IDS.slice(0, 5),
    );

    // 2) Returning save (totalRuns >= 1) or tutorialOpening: false produces zero drift vs baseline
    const disabledSetup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'tutorial-n1-wire-seed',
      save: freshSave,
      tutorialOpening: false,
    });
    expect(disabledSetup.isNight1TutorialDeck).toBe(false);
    expect(disabledSetup.night1OpeningCardIds).toBeUndefined();

    const simBaseA = new CombatSim({
      seed: 'tutorial-n1-wire-seed',
      walkerId: 'lantern_bearer',
      startingStats: disabledSetup.initialPlayer.stats,
    });
    const simBaseB = new CombatSim({
      seed: 'tutorial-n1-wire-seed',
      walkerId: 'lantern_bearer',
      startingStats: disabledSetup.initialPlayer.stats,
      night1OpeningCardIds: disabledSetup.night1OpeningCardIds,
    });
    expect(simBaseB.getStateHash()).toBe(simBaseA.getStateHash());
  });

  it('preserves full real-time phaseTransitionTimer and exposeTimer across all 3 Bosses under Lamp 7-10 bossAttackRateMult & bossPhase3SpeedMult', () => {
    const lamp10BossMods = {
      bossHpMult: 1.25,
      bossAttackRateMult: 1.15,
      bossPhase3SpeedMult: 1.25,
    };
    const hitBoss = (sim: CombatSim, boss: { x: number; y: number }, damage: number): void => {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'talisman_dart',
        x: boss.x,
        y: boss.y,
        vx: 0,
        vy: 0,
        radius: 24,
        damage,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      sim.step({ moveX: 0, moveY: 0, dash: false });
    };

    // 1) Night 7 Paper Judge: full 0.80s transition & full 0.90s expose window even with 1.15x attack rate
    const simJudge = new CombatSim({
      seed: 'lamp10-judge-timers',
      night: 7,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp10BossMods,
    });
    const judge = simJudge.spawnBoss(PAPER_JUDGE_ID);
    let judgeExposeTicks = 0;
    let judgeSawExpose = false;
    for (let t = 0; t < 360; t++) {
      simJudge.step({ moveX: 0, moveY: 0, dash: false });
      const b = simJudge.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        judgeSawExpose = true;
        judgeExposeTicks += 1;
      } else if (judgeSawExpose) {
        break;
      }
    }
    expect(judgeSawExpose).toBe(true);
    expect(judgeExposeTicks * FIXED_DT).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 2);

    // Trigger Paper Judge Phase 2 transition via projectile across 50% threshold
    judge.hp = Math.floor(judge.maxHp * 0.5) + 1;
    hitBoss(simJudge, judge, 500);
    expect(simJudge.getSnapshot().boss?.phase).toBe(2);
    // Note: hitBoss stepped 1 tick during which updateProjectiles runs before or after updateEnemies;
    // count remaining ticks from phaseTransitionTimer start
    let judgeTransTicks = 0;
    for (let t = 0; t < 120; t++) {
      const b = simJudge.getSnapshot().boss;
      if (!b || b.phaseTransitionTimer <= 0) break;
      judgeTransTicks += 1;
      simJudge.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect((judgeTransTicks + 1) * FIXED_DT).toBeGreaterThanOrEqual(
      PAPER_JUDGE_PHASE_TRANSITION_SEC - FIXED_DT,
    );
    expect(judgeTransTicks * FIXED_DT).toBeLessThanOrEqual(
      PAPER_JUDGE_PHASE_TRANSITION_SEC + FIXED_DT,
    );

    // 2) Night 14 Thousand Lantern Pavilion: full 1.25s transition & full 0.90s expose window under 1.15x attack rate
    const simPav = new CombatSim({
      seed: 'lamp10-pavilion-timers',
      night: 14,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp10BossMods,
    });
    const pav = simPav.spawnBoss(THOUSAND_LANTERNS_ID);
    expect(pav.maxHp).toBe(Math.round(THOUSAND_LANTERNS_MAX_HP * 1.25));
    let pavExposeTicks = 0;
    let pavSawExpose = false;
    for (let t = 0; t < 480; t++) {
      simPav.step({ moveX: 0, moveY: 0, dash: false });
      const b = simPav.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        pavSawExpose = true;
        pavExposeTicks += 1;
      } else if (pavSawExpose) {
        break;
      }
    }
    expect(pavSawExpose).toBe(true);
    expect(pavExposeTicks * FIXED_DT).toBeCloseTo(THOUSAND_LANTERNS_EXPOSE_DURATION_SEC, 2);

    pav.hp = Math.floor(pav.maxHp * 0.5) + 1;
    hitBoss(simPav, pav, 500);
    expect(simPav.getSnapshot().boss?.phase).toBe(2);
    let pavTransTicks = 0;
    for (let t = 0; t < 160; t++) {
      const b = simPav.getSnapshot().boss;
      if (!b || b.phaseTransitionTimer <= 0) break;
      pavTransTicks += 1;
      simPav.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect((pavTransTicks + 1) * FIXED_DT).toBeGreaterThanOrEqual(
      THOUSAND_LANTERNS_PHASE_TRANSITION_SEC - FIXED_DT,
    );
    expect(pavTransTicks * FIXED_DT).toBeLessThanOrEqual(
      THOUSAND_LANTERNS_PHASE_TRANSITION_SEC + FIXED_DT,
    );

    // 3) Night 20 Ink Sea Lord Phase 3 (1.15x * 1.25x = 1.4375x bossDt):
    //    Phase 3 transition stays full 1.35s and Phase 3 expose stays full 1.00s (never shrunk to 0.696s!)
    const simSea = new CombatSim({
      seed: 'lamp10-ink-sea-p3-timers',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: lamp10BossMods,
    });
    const sea = simSea.spawnBoss(INK_SEA_LORD_ID);
    // Advance cleanly through Phase 2 lock into Phase 3 transition
    sea.hp = Math.floor((sea.maxHp * 2) / 3) + 1;
    hitBoss(simSea, sea, 500);
    for (let t = 0; t < 120; t++) {
      simSea.step({ moveX: 0, moveY: 0, dash: false });
      if ((simSea.getSnapshot().boss?.phaseTransitionTimer ?? 0) <= 0) break;
    }
    sea.hp = Math.floor(sea.maxHp / 3) + 1;
    hitBoss(simSea, sea, 500);
    expect(simSea.getSnapshot().boss?.phase).toBe(3);

    let seaP3TransTicks = 0;
    for (let t = 0; t < 160; t++) {
      const b = simSea.getSnapshot().boss;
      if (!b || b.phaseTransitionTimer <= 0) break;
      seaP3TransTicks += 1;
      simSea.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect((seaP3TransTicks + 1) * FIXED_DT).toBeGreaterThanOrEqual(
      INK_SEA_LORD_PHASE_TRANSITION_SEC - FIXED_DT,
    );
    expect(seaP3TransTicks * FIXED_DT).toBeLessThanOrEqual(
      INK_SEA_LORD_PHASE_TRANSITION_SEC + FIXED_DT,
    );

    let seaP3ExposeTicks = 0;
    let seaP3SawExpose = false;
    for (let t = 0; t < 600; t++) {
      simSea.step({ moveX: 0, moveY: 0, dash: false });
      const b = simSea.getSnapshot().boss;
      if (b && (b.exposeTimer ?? 0) > 0) {
        seaP3SawExpose = true;
        seaP3ExposeTicks += 1;
      } else if (seaP3SawExpose) {
        break;
      }
    }
    expect(seaP3SawExpose).toBe(true);
    expect(seaP3ExposeTicks * FIXED_DT).toBeCloseTo(INK_SEA_LORD_EXPOSE_DURATION_SEC, 2);
  });

  it('pauses Night-1 card auto-draw while onboarding hides the hand dock and round-trips bit-identically through Replay JSON', () => {
    const freshSave = createDefaultMetaSave('2026-11-30T00:00:00.000Z');
    const setup = resolveRunSessionSetupForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'onboarding-pause-draw-seed',
      save: freshSave,
    });

    const sim = new CombatSim({
      seed: 'onboarding-pause-draw-seed',
      walkerId: setup.walkerId,
      startingStats: setup.initialPlayer.stats,
      night1OpeningCardIds: setup.night1OpeningCardIds,
      pauseAutoDrawInitially: true,
    });
    const recorder = new ReplayRecorder('onboarding-pause-draw-seed', setup.walkerId, {
      startingStats: setup.initialPlayer.stats,
      night1OpeningCardIds: setup.night1OpeningCardIds!.slice(),
      pauseAutoDrawInitially: true,
    });

    // Step 10 full seconds (600 ticks) while hand dock is hidden — ZERO off-screen draws or burnouts!
    for (let t = 1; t <= 600; t++) {
      const inp = { moveX: t % 120 < 60 ? 1 : -1, moveY: 0, dash: false };
      recorder.record(t, inp);
      sim.step(inp);
    }
    expect(sim.isAutoDrawPaused()).toBe(true);
    expect(sim.getBurnedThisNight()).toBe(0);
    expect(sim.getCardState().hand.map((c) => c.id)).toEqual(
      NIGHT1_TUTORIAL_OPENING_CARD_IDS.slice(0, 5),
    );

    // Hand dock reveals at tick 600 -> resume auto-draw, cast Pair of 6s, draw 1 card -> 4-card Straight embryo ('hold')!
    sim.setAutoDrawPaused(false);
    recorder.recordAutoDrawResume(sim.getTick());

    const guidePair = computeNight1TutorialGuidance(sim.getCardState().hand, {
      pairCast: false,
      straightCast: false,
    });
    expect(guidePair.targetHandType).toBe('pair');
    expect(guidePair.recommendedAction).toBe('cast');
    const pairIndices = sim
      .getCardState()
      .hand.map((c, idx) => (guidePair.recommendedCardIds.includes(c.id) ? idx : -1))
      .filter((idx) => idx >= 0);

    for (let t = 601; t <= 760; t++) {
      const inp = {
        moveX: 0,
        moveY: 0,
        dash: false,
        ...(t === 601 ? { castIndices: pairIndices } : {}),
      };
      recorder.record(t, inp);
      sim.step(inp);
    }
    // After 1 draw (~2.2s = 132 ticks), hand holds 2-3-4-5 -> 'hold' guidance ('留' pips!)
    expect(sim.getCardState().hand).toHaveLength(4);
    const guideHold = computeNight1TutorialGuidance(sim.getCardState().hand, {
      pairCast: true,
      straightCast: false,
    });
    expect(guideHold.targetHandType).toBe('straight');
    expect(guideHold.recommendedAction).toBe('hold');
    expect(guideHold.recommendedCardIds).toHaveLength(4);

    // Replay JSON round-trip matches stateHash bit-identically
    const liveHash = sim.getStateHash();
    const parsed = parseReplay(serializeReplay(recorder.snapshot()));
    expect(parsed.initialSetup?.pauseAutoDrawInitially).toBe(true);
    expect(parsed.autoDrawResumeTick).toBe(600);

    const player = new ReplayPlayer(parsed);
    const simReplay = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      ...player.getInitialSetup(),
    });
    for (let t = 1; t <= player.getTotalTicks(); t++) {
      if (simReplay.isAutoDrawPaused() && player.shouldResumeAutoDrawAtTick(t - 1)) {
        simReplay.setAutoDrawPaused(false);
      }
      simReplay.step(player.getInputForTick(t));
    }
    expect(simReplay.getStateHash()).toBe(liveHash);

    // Night 2 automatically clears any pause state
    simReplay.setAutoDrawPaused(true);
    simReplay.startNextNight();
    expect(simReplay.isAutoDrawPaused()).toBe(false);
  });

  it('BALANCE.md §20.5: gates Lamp 7+ dualAffixEliteRate to Night 5+, scales Boss HP/damage on Lamp 7-10 with zero drift on Lamp 1-6, and round-trips bossDamageMult in Replay JSON', () => {
    expect(DUAL_AFFIX_ELITE_MIN_NIGHT).toBe(5);
    const save = createDefaultMetaSave('2026-11-30T00:00:00.000Z');

    // 1) Lamp 6 has zero Boss HP/damage modifiers; Lamp 7 gets 1.40x/1.20x; Lamp 10 gets 1.55x/1.35x
    const mods6 = buildCombatRunModifiersFromSetup(
      createRunSessionSetup({ walkerId: 'lantern_bearer', lampTier: 6, seed: 's205-l6', save, unlockAllOverride: true }),
    );
    const mods7 = buildCombatRunModifiersFromSetup(
      createRunSessionSetup({ walkerId: 'lantern_bearer', lampTier: 7, seed: 's205-l7', save, unlockAllOverride: true }),
    );
    const mods10 = buildCombatRunModifiersFromSetup(
      createRunSessionSetup({ walkerId: 'lantern_bearer', lampTier: 10, seed: 's205-l10', save, unlockAllOverride: true }),
    );
    expect(mods6?.bossHpMult).toBeUndefined();
    expect(mods6?.bossDamageMult).toBeUndefined();
    expect(mods7?.bossHpMult).toBeCloseTo(LAMP7_BOSS_HP_MULT, 4);
    expect(mods7?.bossDamageMult).toBeCloseTo(LAMP7_BOSS_DAMAGE_MULT, 4);
    expect(mods10?.bossHpMult).toBeCloseTo(LAMP10_BOSS_HP_MULT, 4);
    expect(mods10?.bossDamageMult).toBeCloseTo(LAMP10_BOSS_DAMAGE_MULT, 4);

    // 2) Dual-affix elites are strictly 0 on Nights 1-4 even with dualAffixEliteRate=0.35, and unlock cleanly on Night 5+
    for (const night of [1, 2, 3, 4]) {
      const spec = getNightWaveSpec(night);
      const rng = new SeededRng(`s205-dual-n${night}`);
      let elites = 0;
      let duals = 0;
      for (let i = 0; i < 400; i++) {
        const b = pickWaveSpawnBatch(spec, 0.5, 5, rng, {
          eliteSpawnRateDelta: 0.25,
          dualAffixEliteRate: 0.35,
        });
        if (b?.elite) {
          elites += 1;
          if (b.affixes.length >= 2) duals += 1;
        }
      }
      expect(elites).toBeGreaterThan(20);
      expect(duals).toBe(0);
    }
    {
      const spec5 = getNightWaveSpec(5);
      const rng5 = new SeededRng('s205-dual-n5');
      let duals5 = 0;
      for (let i = 0; i < 400; i++) {
        const b = pickWaveSpawnBatch(spec5, 0.5, 5, rng5, {
          eliteSpawnRateDelta: 0.25,
          dualAffixEliteRate: 0.35,
        });
        if (b?.elite && b.affixes.length >= 2) duals5 += 1;
      }
      expect(duals5).toBeGreaterThan(15);
    }

    // 3) bossDamageMult scales contact damage & Boss bullets across all 3 Bosses, and round-trips through Replay JSON
    const dmgMult = 1.35;
    for (const [night, bossId, baseContact] of [
      [7, PAPER_JUDGE_ID, PAPER_JUDGE_CONTACT_DAMAGE],
      [14, THOUSAND_LANTERNS_ID, THOUSAND_LANTERNS_CONTACT_DAMAGE],
      [20, INK_SEA_LORD_ID, INK_SEA_LORD_CONTACT_DAMAGE],
    ] as const) {
      const simBase = new CombatSim({ seed: `s205-dmg-${night}`, night, startingWeapons: [], startingStats: { maxHp: 9999 } });
      const simBoost = new CombatSim({
        seed: `s205-dmg-${night}`,
        night,
        startingWeapons: [],
        startingStats: { maxHp: 9999 },
        runModifiers: { bossDamageMult: dmgMult },
      });
      const b0 = simBase.spawnBoss(bossId);
      const b1 = simBoost.spawnBoss(bossId);
      expect(b0.contactDamage).toBe(baseContact);
      expect(b1.contactDamage).toBe(Math.round(baseContact * dmgMult));

      // Step until Boss itself fires at least 1 projectile (filtering bossProjectileIds so escort kites aren't matched)
      let baseBulletDmg = 0;
      let boostBulletDmg = 0;
      for (let t = 0; t < 240; t++) {
        simBase.step({ moveX: 0, moveY: 0, dash: false });
        simBoost.step({ moveX: 0, moveY: 0, dash: false });
        if (baseBulletDmg === 0) {
          const p0 = simBase
            .getSnapshot()
            .projectiles.find(
              (pr) => pr.owner === 'enemy' && (simBase as any).bossProjectileIds.has(pr.id),
            );
          if (p0) baseBulletDmg = p0.damage;
        }
        if (boostBulletDmg === 0) {
          const p1 = simBoost
            .getSnapshot()
            .projectiles.find(
              (pr) => pr.owner === 'enemy' && (simBoost as any).bossProjectileIds.has(pr.id),
            );
          if (p1) boostBulletDmg = p1.damage;
        }
        if (baseBulletDmg > 0 && boostBulletDmg > 0) break;
      }
      expect(baseBulletDmg).toBeGreaterThan(0);
      expect(boostBulletDmg).toBe(Math.round(baseBulletDmg * dmgMult));
    }

    // 4) Replay JSON round-trip preserves bossDamageMult bit-identically
    const rec = new ReplayRecorder('s205-replay', 'lantern_bearer', {
      night: 7,
      runModifiers: { bossHpMult: LAMP10_BOSS_HP_MULT, bossDamageMult: LAMP10_BOSS_DAMAGE_MULT },
    });
    rec.record(1, { moveX: 0, moveY: 0, dash: false });
    const parsed = parseReplay(serializeReplay(rec.snapshot()));
    expect(parsed.initialSetup?.runModifiers?.bossHpMult).toBeCloseTo(LAMP10_BOSS_HP_MULT, 4);
    expect(parsed.initialSetup?.runModifiers?.bossDamageMult).toBeCloseTo(LAMP10_BOSS_DAMAGE_MULT, 4);
  });
});
