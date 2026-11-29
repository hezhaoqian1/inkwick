import { describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type FusionType,
  type HandType,
  type InputFrame,
  type ScoreBreakdown,
  type SimEvent,
  type SpellModifiers,
} from '../src/sim/contracts';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
} from '../src/sim/core';
import { DEFAULT_DRAW_INTERVAL } from '../src/sim/cards';
import { CombatSim, MAX_EFFECTIVE_DRAW_SPEED } from '../src/sim/combat';
import { KiteBotPolicy, selectOptimalCastIndices } from '../tools/sim/bot';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function makeCard(
  id: string,
  element: ElementType,
  rank: number,
  seal: Card['seal'] = 'none',
): Card {
  return { id, element, rank, seal };
}

function makeBreakdown(overrides: Partial<ScoreBreakdown> = {}): ScoreBreakdown {
  return {
    handType: 'pair',
    playedCardIds: ['m1', 'm2'],
    scoringCardIds: ['m1', 'm2'],
    baseChips: 25,
    baseMult: 2,
    finalChips: 40,
    finalMult: 2,
    finalScore: 80,
    primaryElement: 'ember',
    fusionType: null,
    steps: [],
    retriggerCount: 0,
    shatteredCardIds: [],
    returnedCardIds: [],
    bonusDrawCount: 0,
    inkDropDelta: 0,
    ...overrides,
  };
}

interface MockCardEngineHandle {
  engine: CardEnginePort;
  drawCalls: Array<{ count: number; handLimit: number }>;
  castCalls: Array<{ indices: readonly number[]; ctx: CardCastContext }>;
  setHand(cards: Card[]): void;
  setCooldown(sec: number): void;
  setNextBreakdown(breakdown: ScoreBreakdown | null): void;
}

/**
 * Deterministic mock CardEnginePort allowing surgical control over hand contents,
 * cast breakdowns, elements, fusions, and spellModifiers while tracking draw/cast calls.
 */
function createMockCardEngine(
  initialHand: Card[],
  initialBreakdown: ScoreBreakdown | null = makeBreakdown(),
): MockCardEngineHandle {
  let hand = initialHand.slice();
  let drawCounter = 1;
  let cooldown = 0;
  let nextBreakdown = initialBreakdown;
  const drawCalls: Array<{ count: number; handLimit: number }> = [];
  const castCalls: Array<{ indices: readonly number[]; ctx: CardCastContext }> = [];

  const engine: CardEnginePort = {
    getHand: () => hand,
    getDrawPileCount: () => 20,
    getDiscardPileCount: () => 0,
    getCastCooldownRemaining: () => cooldown,
    getDrawProgress: () => 0,
    tick(dt) {
      if (cooldown > 0) {
        cooldown = Math.max(0, cooldown - dt);
        if (cooldown <= 1e-6) cooldown = 0;
      }
      return {};
    },
    drawCards(count, handLimit) {
      drawCalls.push({ count, handLimit });
      const drawn: Card[] = [];
      const burnedOut: Card[] = [];
      for (let i = 0; i < count; i++) {
        if (hand.length >= handLimit && hand.length > 0) {
          const burned = hand.shift()!;
          burnedOut.push(burned);
        }
        const card = makeCard(`mock_draw_${drawCounter++}`, 'ember', 5);
        hand.push(card);
        drawn.push(card);
      }
      return { drawn, burnedOut };
    },
    cast(indices, ctx) {
      castCalls.push({ indices: indices.slice(), ctx });
      if (cooldown > 0 || !nextBreakdown || indices.length === 0) {
        return null;
      }
      cooldown = 1.0;
      return nextBreakdown;
    },
  };

  return {
    engine,
    drawCalls,
    castCalls,
    setHand(cards: Card[]) {
      hand = cards.slice();
    },
    setCooldown(sec: number) {
      cooldown = sec;
    },
    setNextBreakdown(breakdown: ScoreBreakdown | null) {
      nextBreakdown = breakdown;
    },
  };
}

function createSpellSim(
  seed: string,
  breakdown: ScoreBreakdown,
  statsOverrides: Partial<CombatSim['getSnapshot'] extends () => infer S
    ? S extends { player: { stats: infer P } }
      ? P
      : never
    : never> = {},
): { sim: CombatSim; mock: MockCardEngineHandle } {
  const initialHand = [
    makeCard('h0', breakdown.primaryElement, 6),
    makeCard('h1', breakdown.primaryElement, 6),
    makeCard('h2', breakdown.primaryElement, 8),
    makeCard('h3', breakdown.primaryElement, 8),
  ];
  const mock = createMockCardEngine(initialHand, breakdown);
  const sim = new CombatSim({
    seed,
    startingWeapons: [],
    startingStats: {
      critChance: 0,
      maxHp: 100,
      damagePct: 1.0,
      ...statsOverrides,
    },
    cardEngine: mock.engine,
  });
  sim.events.drain();
  return { sim, mock };
}

/** Wound the player deterministically by taking a single contact hit from an ink_spirit (10 dmg). */
function woundPlayer(sim: CombatSim, hits = 4): void {
  for (let i = 0; i < hits; i++) {
    const p = sim.getSnapshot().player;
    const attacker = sim.spawnEnemy('ink_spirit', p.x, p.y, false);
    sim.step(IDLE);
    // Remove attacker after contact hit so it does not interfere with spell test targets
    attacker.hp = 0;
    sim.step(IDLE);
    // Wait out hurt invuln (24 ticks)
    for (let t = 0; t < 25; t++) {
      sim.step(IDLE);
    }
    sim.events.drain();
  }
}

describe('M1.1 Hand Draw, drawSpeed Scaling & Burnout', () => {
  it('draws 5 starting cards on Night 1, scales periodic auto-draw with drawSpeed (capped at 2.0), and burns oldest card at handLimit', () => {
    // 1) Initial draw of 5 cards on Night 1 start (aligned with BALANCE.md §9.2 / 5bc6ee8)
    const simBase = new CombatSim({
      seed: 'm1-draw-base',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, drawSpeed: 1.0, handLimit: 8 },
    });
    const initEvents = simBase.events.drain();
    const initDrawn = initEvents.filter((e) => e.type === 'card_drawn');

    const initCards = simBase.getCardState();
    expect(initCards.hand).toHaveLength(5);
    expect(initCards.drawPileCount).toBe(35);
    expect(initCards.discardPileCount).toBe(0);
    expect(initCards.castCooldownRemaining).toBe(0);
    expect(initCards.castsThisNight).toBe(0);
    expect(initCards.castsThisRun).toBe(0);
    expect(initDrawn).toHaveLength(5);

    // 2) Auto-draw scales with stats.drawSpeed (2.0 draws twice as fast as 1.0 over 300 ticks = 5s)
    const simFast = new CombatSim({
      seed: 'm1-draw-base',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, drawSpeed: 2.0, handLimit: 10 },
    });
    simFast.events.drain();

    // Base draw interval is 2.2s (132 ticks) at drawSpeed=1.0 -> 2 draws in 300 ticks (ticks 132, 264)
    // At drawSpeed=2.0 -> 1.1s (66 ticks) -> 4 draws in 300 ticks (ticks 66, 132, 198, 264)
    let baseDraws = 0;
    let fastDraws = 0;
    let sawMidProgress = false;

    for (let t = 0; t < 300; t++) {
      simBase.step(IDLE);
      simFast.step(IDLE);

      const prog = simBase.getCardState().drawProgress;
      expect(prog).toBeGreaterThanOrEqual(0);
      expect(prog).toBeLessThan(1);
      if (prog > 0.25 && prog < 0.75) {
        sawMidProgress = true;
      }

      baseDraws += simBase.events.drain().filter((e) => e.type === 'card_drawn').length;
      fastDraws += simFast.events.drain().filter((e) => e.type === 'card_drawn').length;
    }

    expect(sawMidProgress).toBe(true);
    expect(baseDraws).toBe(2);
    expect(fastDraws).toBe(4);
    expect(simBase.getCardState().hand).toHaveLength(7);
    expect(simFast.getCardState().hand).toHaveLength(9);

    // 3) Hand-full burnout respects MAX_EFFECTIVE_DRAW_SPEED (2.0 -> 66 ticks) and burns oldest card
    expect(MAX_EFFECTIVE_DRAW_SPEED).toBe(2.0);
    const simBurn = new CombatSim({
      seed: 'm1-burnout',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, drawSpeed: 4.0, handLimit: 5 },
    });
    simBurn.events.drain();
    const oldestCardId = simBurn.getCardState().hand[0].id;
    expect(simBurn.getCardState().hand).toHaveLength(5);

    // Even with drawSpeed=4.0, effective drawSpeed is capped at 2.0 (2.2s / 2.0 = 1.1s = 66 ticks):
    // Opening hand is already 5/5 full; ticks 1..65 produce 0 burnout, and tick 66 burns hand[0].
    const preBurnEvents: SimEvent[] = [];
    for (let t = 0; t < 65; t++) {
      simBurn.step(IDLE);
      preBurnEvents.push(...simBurn.events.drain());
    }
    expect(preBurnEvents.filter((e) => e.type === 'card_burned_out')).toHaveLength(0);

    simBurn.step(IDLE); // Tick 66: first auto-draw triggers burnout
    const burnEvents = simBurn.events.drain();
    const burnedOut = burnEvents.filter((e) => e.type === 'card_burned_out');
    expect(burnedOut).toHaveLength(1);
    expect(burnedOut[0].card.id).toBe(oldestCardId);
    expect(simBurn.getCardState().hand).toHaveLength(5);
    expect(simBurn.getCardState().hand.some((c) => c.id === oldestCardId)).toBe(false);
  });
});

describe('M1.1 Cast Mechanics, Cooldown, Economy, Single-Owner Bonus Draw & isSpell Tagging', () => {
  it('supports pure previewCast, emits spell_cast, enforces 1.0s cooldown, applies inkDropDelta, executes bonusDrawCount once, and tags isSpell', () => {
    // 1) Pure previewCast on default CardEngine has zero side effects
    const realSim = new CombatSim({
      seed: 'm1-preview-pure',
      startingWeapons: [],
    });
    realSim.events.drain();
    const hashBefore = realSim.getStateHash();
    const handBefore = realSim.getCardState().hand.map((c) => c.id);
    const preview = realSim.previewCast([0, 1]);

    expect(preview).not.toBeNull();
    expect(preview!.playedCardIds).toEqual(handBefore.slice(0, 2));
    expect(realSim.getStateHash()).toBe(hashBefore);
    expect(realSim.events.drain()).toHaveLength(0);
    expect(realSim.getCardState().castsThisRun).toBe(0);

    // 2) Cast via InputFrame.castIndices with inkDropDelta + bonusDrawCount + cooldown + isSpell tagging
    const breakdown = makeBreakdown({
      primaryElement: 'ember',
      finalScore: 100,
      inkDropDelta: 7,
      bonusDrawCount: 2,
    });
    const { sim, mock } = createSpellSim('m1-cast-contract', breakdown, {
      handLimit: 8,
    });
    // Also equip starter brush_edge so we can compare spell vs weapon isSpell flags
    const simWithWeapon = new CombatSim({
      seed: 'm1-cast-weapon-tag',
      startingStats: { critChance: 0, handLimit: 8, maxHp: 1000 },
      cardEngine: mock.engine,
    });
    simWithWeapon.events.drain();
    mock.drawCalls.length = 0;
    mock.castCalls.length = 0;

    const p = simWithWeapon.getSnapshot().player;
    const dummy = simWithWeapon.spawnEnemy('ink_spirit', p.x + 80, p.y, false);
    dummy.hp = 500;
    dummy.maxHp = 500;

    // Tick 1: castIndices triggers spell AND brush_edge auto-fires on same tick
    simWithWeapon.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const events1 = simWithWeapon.events.drain();

    const spellCastEvents = events1.filter((e) => e.type === 'spell_cast');
    expect(spellCastEvents).toHaveLength(1);
    expect(spellCastEvents[0].breakdown).toEqual(breakdown);

    // inkDropDelta (+7) applied cleanly
    expect(simWithWeapon.getSnapshot().inkDrops).toBe(7);
    expect(simWithWeapon.getCardState().castsThisNight).toBe(1);
    expect(simWithWeapon.getCardState().castsThisRun).toBe(1);

    // Single-owner bonusDrawCount: drawCards invoked EXACTLY ONCE with count=2, emitting 2 card_drawn events
    expect(mock.drawCalls).toEqual([{ count: 2, handLimit: 8 }]);
    const bonusDrawnEvents = events1.filter((e) => e.type === 'card_drawn');
    expect(bonusDrawnEvents).toHaveLength(2);
    expect(simWithWeapon.getCardState().hand).toHaveLength(6);

    // Damage tagging: spell damage has isSpell: true, weapon damage has isSpell: false
    const dmgEvents = events1.filter((e) => e.type === 'damage_dealt');
    const spellDmg = dmgEvents.filter((e) => e.isSpell === true);
    const weaponDmg = dmgEvents.filter((e) => e.isSpell === false);
    expect(spellDmg.length).toBeGreaterThanOrEqual(1);
    expect(weaponDmg.length).toBeGreaterThanOrEqual(1);

    // 3) Global 1.0s cast cooldown ticks down once on cast tick (cast runs before updateCardDeckTick)
    expect(simWithWeapon.getCardState().castCooldownRemaining).toBeCloseTo(
      1.0 - FIXED_DT,
      6,
    );

    // Attempt to cast while on cooldown (ticks 2..60 -> 59 ticks)
    for (let t = 0; t < 59; t++) {
      simWithWeapon.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    }
    expect(simWithWeapon.events.drain().filter((e) => e.type === 'spell_cast')).toHaveLength(0);
    expect(simWithWeapon.getCardState().castsThisRun).toBe(1);

    // Tick 61 (1.0s elapsed): cooldown reached 0 at end of tick 60 -> cast succeeds
    simWithWeapon.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(simWithWeapon.events.drain().filter((e) => e.type === 'spell_cast')).toHaveLength(1);
    expect(simWithWeapon.getCardState().castsThisRun).toBe(2);

    // Verify negative inkDropDelta clamps cleanly at 0 (never negative)
    mock.setCooldown(0);
    mock.setNextBreakdown(makeBreakdown({ inkDropDelta: -999 }));
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getSnapshot().inkDrops).toBe(0);
  });

  it('resolves clutch cast on an 8/8 full hand BEFORE same-tick auto-draw, casting intended cards and avoiding card 0 burnout', () => {
    const drawSpeed = 2.0; // 2.2s / 2.0 = 1.1s = 66 ticks per draw
    const sim = new CombatSim({
      seed: 'm1-clutch-cast-no-burnout',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, drawSpeed, handLimit: 8 },
    });
    sim.events.drain();

    // Advance until hand reaches full 8/8 (5 starting + 3 auto-draws = 198 ticks)
    let guard = 0;
    while (sim.getCardState().hand.length < 8 && guard < 400) {
      sim.step(IDLE);
      sim.events.drain();
      guard += 1;
    }
    expect(sim.getCardState().hand).toHaveLength(8);

    // Advance to the exact tick immediately BEFORE the next auto-draw (65/66 progress)
    const progressPerTick = (FIXED_DT * drawSpeed) / DEFAULT_DRAW_INTERVAL;
    let waitGuard = 0;
    while (1 - sim.getCardState().drawProgress > progressPerTick * 1.5 && waitGuard < 100) {
      sim.step(IDLE);
      expect(sim.events.drain().filter((e) => e.type === 'card_burned_out')).toHaveLength(0);
      waitGuard += 1;
    }

    const handBefore = sim.getCardState().hand.map((c) => c.id);
    expect(handBefore).toHaveLength(8);
    const card0Id = handBefore[0];
    const intendedCastIds = [handBefore[1], handBefore[2]];

    // Cast indices [1, 2] on the exact auto-draw tick:
    // Cast MUST run before auto-draw so [1, 2] match pre-draw hand AND hand drops 8 -> 6 -> 7 with ZERO burnout
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [1, 2] });
    const tickEvents = sim.events.drain();

    const spellCasts = tickEvents.filter((e) => e.type === 'spell_cast');
    const drawn = tickEvents.filter((e) => e.type === 'card_drawn');
    const burned = tickEvents.filter((e) => e.type === 'card_burned_out');

    expect(spellCasts).toHaveLength(1);
    expect(spellCasts[0].breakdown.playedCardIds).toEqual(intendedCastIds);
    expect(drawn).toHaveLength(1);
    expect(burned).toHaveLength(0);
    expect(sim.getCardState().hand).toHaveLength(7);
    expect(sim.getCardState().hand[0].id).toBe(card0Id);
  });
});

describe('M1.1 All 4 Primary Elements', () => {
  it('Ember (烬): lands AoE burst and ticks burn DoT over time with element="ember", isSpell=true', () => {
    const breakdown = makeBreakdown({
      primaryElement: 'ember',
      fusionType: null,
      finalScore: 100,
      spellModifiers: { burnDurationBonus: 1.0 },
    });
    const { sim } = createSpellSim('m1-ember', breakdown);
    const p = sim.getSnapshot().player;

    // Two enemies clustered within Ember AoE (175px) + one far enemy outside AoE (420px from anchor)
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x + 180, p.y + 40, false);
    const far = sim.spawnEnemy('ink_spirit', p.x - 320, p.y, false);
    e1.hp = e1.maxHp = 500;
    e2.hp = e2.maxHp = 500;
    far.hp = far.maxHp = 500;

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const castEvs = sim.events.drain();
    const initialDmg = castEvs.filter((e) => e.type === 'damage_dealt');

    expect(initialDmg).toHaveLength(2);
    expect(initialDmg.every((e) => e.element === 'ember' && e.isSpell === true)).toBe(true);
    expect(e1.hp).toBeLessThan(500);
    expect(e2.hp).toBeLessThan(500);
    expect(far.hp).toBe(500);

    // Burn duration = 3.0 + burnDurationBonus (1.0) = 4.0 (minus 1 tick of updateEnemyBurnDot)
    expect(e1.burnTimer).toBeGreaterThan(3.9);
    expect(e1.burnDps).toBeGreaterThan(0);
    expect(far.burnTimer).toBe(0);

    // SpellVisualEffect recorded cleanly
    const vfx = sim.getSnapshot().spellEffects;
    expect(vfx).toHaveLength(1);
    expect(vfx[0]).toMatchObject({ element: 'ember', fusionType: null });

    // Advance 30 ticks (0.5s = 2 burn ticks @ 0.25s interval) and confirm burn DoT ticks damage
    const hpAfterBurst = e1.hp;
    const dotEvents: SimEvent[] = [];
    for (let t = 0; t < 30; t++) {
      sim.step(IDLE);
      dotEvents.push(...sim.events.drain().filter((e) => e.type === 'damage_dealt'));
    }

    const e1Dots = dotEvents.filter((e) => e.type === 'damage_dealt' && e.enemyId === e1.id);
    expect(e1Dots.length).toBeGreaterThanOrEqual(2);
    expect(
      e1Dots.every(
        (e) => e.type === 'damage_dealt' && e.element === 'ember' && e.isSpell === true,
      ),
    ).toBe(true);
    expect(e1.hp).toBeLessThan(hpAfterBurst);
  });

  it('Frost (霜): applies wide frost wave, slowTimer & frozenTimer immobilization, and frozenTargetDamageMult bonus', () => {
    const modifiers: SpellModifiers = { frozenTargetDamageMult: 1.8 };
    const breakdown = makeBreakdown({
      primaryElement: 'frost',
      fusionType: null,
      finalScore: 100,
      spellModifiers: modifiers,
    });
    const { sim } = createSpellSim('m1-frost', breakdown);
    const p = sim.getSnapshot().player;

    const alreadyFrozen = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    const unfrozen = sim.spawnEnemy('ink_spirit', p.x - 120, p.y, false);
    alreadyFrozen.hp = alreadyFrozen.maxHp = 500;
    unfrozen.hp = unfrozen.maxHp = 500;
    alreadyFrozen.frozenTimer = 1.0;

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmgEvs = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    const dmgFrozen = dmgEvs.find((e) => e.enemyId === alreadyFrozen.id);
    const dmgUnfrozen = dmgEvs.find((e) => e.enemyId === unfrozen.id);
    expect(dmgFrozen).toBeDefined();
    expect(dmgUnfrozen).toBeDefined();
    expect(dmgFrozen!.element).toBe('frost');
    expect(dmgFrozen!.isSpell).toBe(true);
    // Already-frozen target takes ~1.8x damage via frozenTargetDamageMult
    expect(dmgFrozen!.amount / dmgUnfrozen!.amount).toBeCloseTo(1.8, 1);

    // Both enemies received slowTimer & frozenTimer
    expect(unfrozen.slowTimer).toBeGreaterThan(3.4);
    expect(unfrozen.slowFactor).toBeCloseTo(0.45, 4);
    expect(unfrozen.frozenTimer).toBeGreaterThan(1.5);

    // Immobilization check: clear knockback impulse and step 20 ticks -> frozen enemy does NOT chase player
    unfrozen.knockVx = 0;
    unfrozen.knockVy = 0;
    const frozenX = unfrozen.x;
    const frozenY = unfrozen.y;
    for (let t = 0; t < 20; t++) {
      sim.step(IDLE);
    }
    expect(unfrozen.x).toBe(frozenX);
    expect(unfrozen.y).toBe(frozenY);
  });

  it('Thunder (雷): chains lightning across 3 + chainBonus distinct enemies and records chainPoints on SpellVisualEffect', () => {
    const runThunderCase = (chainBonus: number) => {
      const breakdown = makeBreakdown({
        primaryElement: 'thunder',
        fusionType: null,
        finalScore: 100,
        spellModifiers: chainBonus > 0 ? { chainBonus } : undefined,
      });
      const { sim } = createSpellSim(`m1-thunder-${chainBonus}`, breakdown);
      const p = sim.getSnapshot().player;

      // Line of 6 enemies spaced 95px apart (well inside 280px hop range)
      const enemies = Array.from({ length: 6 }, (_, i) => {
        const e = sim.spawnEnemy('ink_spirit', p.x + 80 + i * 95, p.y, false);
        e.hp = e.maxHp = 500;
        return e;
      });

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const dmgEvs = sim.events.drain().filter((e) => e.type === 'damage_dealt');
      const vfx = sim.getSnapshot().spellEffects[0];

      return { dmgEvs, vfx, enemies };
    };

    // Default chain: 3 distinct hops -> 4 chainPoints (player + 3 targets)
    const base = runThunderCase(0);
    expect(base.dmgEvs).toHaveLength(3);
    expect(new Set(base.dmgEvs.map((e) => e.enemyId)).size).toBe(3);
    expect(base.dmgEvs.every((e) => e.element === 'thunder' && e.isSpell === true)).toBe(true);
    expect(base.vfx.element).toBe('thunder');
    expect(base.vfx.fusionType).toBeNull();
    expect(base.vfx.chainPoints).toHaveLength(4);

    // With chainBonus = 2: 5 distinct hops -> 6 chainPoints (player + 5 targets)
    const boosted = runThunderCase(2);
    expect(boosted.dmgEvs).toHaveLength(5);
    expect(new Set(boosted.dmgEvs.map((e) => e.enemyId)).size).toBe(5);
    expect(boosted.vfx.chainPoints).toHaveLength(6);
  });

  it('Shadow (影): applies +25% crit boost and heals wounded player via lifesteal capped at 15% maxHp', () => {
    // 1) Crit boost: player critChance=0.75 + Shadow +0.25 = 1.00 guaranteed crit + lifesteal heal
    const breakdown = makeBreakdown({
      primaryElement: 'shadow',
      fusionType: null,
      finalScore: 200,
    });
    const { sim } = createSpellSim('m1-shadow', breakdown, {
      critChance: 0.75,
      maxHp: 100,
    });
    woundPlayer(sim, 4); // drop HP from 100 -> 60
    const hpBeforeHeal = sim.getSnapshot().player.hp;
    expect(hpBeforeHeal).toBeLessThan(100);

    const p = sim.getSnapshot().player;
    const targets = [
      sim.spawnEnemy('ink_spirit', p.x + 80, p.y, false),
      sim.spawnEnemy('ink_spirit', p.x + 110, p.y + 20, false),
    ];
    for (const e of targets) {
      e.hp = e.maxHp = 1000;
    }

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmgEvs = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    expect(dmgEvs).toHaveLength(2);
    expect(dmgEvs.every((e) => e.element === 'shadow' && e.isSpell === true && e.crit === true)).toBe(
      true,
    );
    expect(sim.getSnapshot().player.hp).toBeGreaterThan(hpBeforeHeal);

    // 2) Lifesteal cap: massive spell score still caps single-cast heal at 15% of maxHp (15 HP on 100 maxHp)
    const hugeBreakdown = makeBreakdown({
      primaryElement: 'shadow',
      fusionType: null,
      finalScore: 50_000,
    });
    const { sim: capSim } = createSpellSim('m1-shadow-cap', hugeBreakdown, {
      critChance: 0,
      maxHp: 100,
    });
    woundPlayer(capSim, 5); // HP = 50 / 100
    const hpBeforeCapCast = capSim.getSnapshot().player.hp;
    expect(hpBeforeCapCast).toBe(50);

    const cp = capSim.getSnapshot().player;
    const hugeTarget = capSim.spawnEnemy('ink_spirit', cp.x + 80, cp.y, false);
    hugeTarget.hp = hugeTarget.maxHp = 100_000;

    capSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(capSim.getSnapshot().player.hp).toBe(hpBeforeCapCast + 15);
  });
});

describe('M1.1 All 6 Elemental Fusions', () => {
  const castFusion = (
    fusionType: FusionType,
    primaryElement: ElementType,
    finalScore = 120,
    statsOverrides: Record<string, number> = {},
  ) =>
    createSpellSim(
      `m1-fusion-${fusionType}`,
      makeBreakdown({
        handType: 'two_pair' as HandType,
        primaryElement,
        fusionType,
        finalScore,
      }),
      statsOverrides,
    );

  it('ember_frost (蒸汽爆): deals ×1.5 shatter damage on frozen targets, clears freeze, slows, burns, and records fusionType', () => {
    const { sim } = castFusion('ember_frost', 'ember');
    const p = sim.getSnapshot().player;
    const frozenTarget = sim.spawnEnemy('ink_spirit', p.x + 100, p.y, false);
    const normalTarget = sim.spawnEnemy('ink_spirit', p.x + 140, p.y, false);
    frozenTarget.hp = frozenTarget.maxHp = 1000;
    normalTarget.hp = normalTarget.maxHp = 1000;
    frozenTarget.frozenTimer = 2.0;

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    const dFrozen = dmg.find((e) => e.enemyId === frozenTarget.id)!;
    const dNormal = dmg.find((e) => e.enemyId === normalTarget.id)!;
    expect(dFrozen.amount / dNormal.amount).toBeCloseTo(1.5, 1);
    expect(frozenTarget.frozenTimer).toBe(0); // shattered!
    expect(normalTarget.slowTimer).toBeGreaterThan(2.9);
    expect(normalTarget.burnTimer).toBeGreaterThan(2.4);
    expect(sim.getSnapshot().spellEffects[0].fusionType).toBe('ember_frost');
  });

  it('ember_thunder (雷火劫): chains lightning and triggers fiery AoE splash + burn per hop', () => {
    const { sim } = castFusion('ember_thunder', 'ember');
    const p = sim.getSnapshot().player;

    const hop1 = sim.spawnEnemy('ink_spirit', p.x + 100, p.y, false);
    const hop2 = sim.spawnEnemy('ink_spirit', p.x + 250, p.y, false);
    const hop3 = sim.spawnEnemy('ink_spirit', p.x + 400, p.y, false);
    // 4th enemy right next to hop1 (within 110px hop blast radius), NOT chained as 4th hop
    const bystander = sim.spawnEnemy('ink_spirit', p.x + 100, p.y + 70, false);
    for (const e of [hop1, hop2, hop3, bystander]) {
      e.hp = e.maxHp = 1000;
    }

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    // Thunder chain hits + ember AoE splash hits
    expect(dmg.some((e) => e.element === 'thunder' && e.isSpell === true)).toBe(true);
    expect(dmg.some((e) => e.element === 'ember' && e.isSpell === true)).toBe(true);
    expect(bystander.hp).toBeLessThan(1000);
    expect(hop1.burnTimer).toBeGreaterThan(2.9);
    expect(bystander.burnTimer).toBeGreaterThan(2.9);

    const vfx = sim.getSnapshot().spellEffects[0];
    expect(vfx.fusionType).toBe('ember_thunder');
    expect(vfx.chainPoints.length).toBeGreaterThanOrEqual(4);
  });

  it('ember_shadow (冥烬): deals high-crit dark fire AoE, lifesteals, and spreads contagiousBurn on enemy death', () => {
    const { sim } = castFusion('ember_shadow', 'ember', 180, {
      critChance: 0.75,
      maxHp: 100,
    });
    woundPlayer(sim, 3); // HP = 70
    const hpBefore = sim.getSnapshot().player.hp;

    const p = sim.getSnapshot().player;
    // Dying target inside AoE (185px) + bystander outside AoE (260px from anchor) but within 130px of dying target
    const carrier = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    const healthy = sim.spawnEnemy('ink_spirit', p.x + 160, p.y, false);
    const neighbor = sim.spawnEnemy('ink_spirit', p.x + 330, p.y, false);
    carrier.hp = carrier.maxHp = 10; // will die from the spell
    healthy.hp = healthy.maxHp = 1000;
    neighbor.hp = neighbor.maxHp = 1000;

    // Place carrier within 110px of neighbor while keeping neighbor outside anchor's 185px AoE
    carrier.x = p.x + 240;
    healthy.x = p.x + 120; // nearest -> anchorX = p.x + 120, AoE reaches up to p.x + 305 (+17 radius)
    neighbor.x = p.x + 355; // outside anchor AoE (235 > 185+17), within 130px of carrier (115 <= 130)

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    expect(dmg.every((e) => e.crit === true && e.element === 'ember')).toBe(true);
    expect(healthy.contagiousBurn).toBe(true);
    expect(sim.getSnapshot().player.hp).toBeGreaterThan(hpBefore);
    // Carrier died with contagiousBurn -> spread burn to neighbor!
    expect(neighbor.burnTimer).toBeGreaterThan(2.4);
    expect(neighbor.burnDps).toBeGreaterThan(0);
    expect(sim.getSnapshot().spellEffects[0].fusionType).toBe('ember_shadow');
  });

  it('frost_thunder (霜雷破): freezes chained enemies, applies 0.45× frost splash + slow + deferred 0.75s freeze, applies ×1.35 * frozenMult shatter on pre-frozen targets without double-multiplication, and records chainPoints & hopRadius', () => {
    const { sim } = castFusion('frost_thunder', 'frost', 120);
    const p = sim.getSnapshot().player;

    // Space chained targets 140px apart (> hopRadius 90 + ink_spirit.radius 17 = 107px) to prevent cross-splash.
    // Place non-chained bystander 65px beside final hop e3 so maxHops=3 chains e1->e2->e3 and ONLY splashes bystander.
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x + 230, p.y, false);
    const e3 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y, false);
    const bystander = sim.spawnEnemy('ink_spirit', p.x + 370, p.y + 65, false);
    for (const e of [e1, e2, e3, bystander]) {
      e.hp = e.maxHp = 1000;
    }
    e2.frozenTimer = 1.0; // pre-frozen for ×1.35 shatter check

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    expect(dmg).toHaveLength(4);
    const d1 = dmg.find((e) => e.enemyId === e1.id)!;
    const d2 = dmg.find((e) => e.enemyId === e2.id)!;
    const d3 = dmg.find((e) => e.enemyId === e3.id)!;
    const dBystander = dmg.find((e) => e.enemyId === bystander.id)!;
    expect(d2.amount / d1.amount).toBeCloseTo(1.35, 1);
    expect(d3.amount).toBe(d1.amount);
    expect(dBystander.amount / d1.amount).toBeCloseTo(0.45, 2);
    expect(dBystander.element).toBe('frost');
    expect(dBystander.isSpell).toBe(true);

    // All chained targets are now frozen (1.8s) & slowed (3.5s)
    expect(e1.frozenTimer).toBeGreaterThan(1.7);
    expect(e2.frozenTimer).toBeGreaterThan(1.7);
    expect(e3.frozenTimer).toBeGreaterThan(1.7);
    expect(e1.slowTimer).toBeGreaterThan(3.4);

    // Non-primary splash bystander gets 3.0s slow & deferred 0.75s freeze
    expect(bystander.slowTimer).toBeGreaterThan(2.9);
    expect(bystander.slowTimer).toBeLessThan(3.05);
    expect(bystander.slowFactor).toBeCloseTo(0.45, 3);
    expect(bystander.frozenTimer).toBeGreaterThan(0.7);
    expect(bystander.frozenTimer).toBeLessThan(0.76);

    const vfx = sim.getSnapshot().spellEffects[0];
    expect(vfx.fusionType).toBe('frost_thunder');
    expect(vfx.radius).toBe(90);
    expect(vfx.chainPoints).toHaveLength(4);

    // Pre-frozen bystander receives 0.45 * 1.35 * frozenMult shatter (baseHopDmg is never double-multiplied by main target freeze)
    const frozenMult = 1.25;
    const { sim: simFrozen } = createSpellSim(
      'm1-fusion-frost_thunder-splash-shatter',
      makeBreakdown({
        handType: 'two_pair' as HandType,
        primaryElement: 'frost',
        fusionType: 'frost_thunder',
        finalScore: 200,
        spellModifiers: { frozenTargetDamageMult: frozenMult },
      }),
    );
    const pf = simFrozen.getSnapshot().player;
    const fe1 = simFrozen.spawnEnemy('ink_spirit', pf.x + 90, pf.y, false);
    const fe2 = simFrozen.spawnEnemy('ink_spirit', pf.x + 230, pf.y, false);
    const fe3 = simFrozen.spawnEnemy('ink_spirit', pf.x + 370, pf.y, false);
    const unfrozenBy = simFrozen.spawnEnemy('ink_spirit', pf.x + 370, pf.y + 65, false);
    const frozenBy = simFrozen.spawnEnemy('ink_spirit', pf.x + 370, pf.y - 65, false);
    for (const e of [fe1, fe2, fe3, unfrozenBy, frozenBy]) {
      e.hp = e.maxHp = 2000;
    }
    fe3.frozenTimer = 1.2; // pre-frozen primary hop 3 (must not inflate splash baseHopDmg)
    frozenBy.frozenTimer = 1.2; // pre-frozen bystander

    simFrozen.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const fDmg = simFrozen.events.drain().filter((e) => e.type === 'damage_dealt');
    expect(fDmg).toHaveLength(5);
    const fd1 = fDmg.find((e) => e.enemyId === fe1.id)!;
    const fd3 = fDmg.find((e) => e.enemyId === fe3.id)!;
    const fdUnfrozenBy = fDmg.find((e) => e.enemyId === unfrozenBy.id)!;
    const fdFrozenBy = fDmg.find((e) => e.enemyId === frozenBy.id)!;

    expect(fd3.amount / fd1.amount).toBeCloseTo(1.35 * frozenMult, 2);
    expect(fdUnfrozenBy.amount / fd1.amount).toBeCloseTo(0.45, 2);
    expect(fdFrozenBy.amount / fd1.amount).toBeCloseTo(0.45 * 1.35 * frozenMult, 2);
    expect(fdFrozenBy.amount / fdUnfrozenBy.amount).toBeCloseTo(1.35 * frozenMult, 2);
    expect(unfrozenBy.frozenTimer).toBeGreaterThan(0.7);
    expect(unfrozenBy.frozenTimer).toBeLessThan(0.76);
    // Deferred 0.75s freeze must preserve (never shorten) an already-longer 1.2s freeze on pre-frozen bystander
    expect(frozenBy.frozenTimer).toBeGreaterThan(1.15);
  });

  it('frost_shadow (寒影缚): unleashes high-crit frost nova around player with deep freeze + lifesteal', () => {
    const { sim } = castFusion('frost_shadow', 'frost', 180, {
      critChance: 0.75,
      maxHp: 100,
    });
    woundPlayer(sim, 3);
    const hpBefore = sim.getSnapshot().player.hp;

    const p = sim.getSnapshot().player;
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 130, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x - 130, p.y, false);
    e1.hp = e1.maxHp = 1000;
    e2.hp = e2.maxHp = 1000;

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    expect(dmg).toHaveLength(2);
    expect(dmg.every((e) => e.element === 'shadow' && e.crit === true && e.isSpell === true)).toBe(
      true,
    );
    expect(e1.frozenTimer).toBeGreaterThan(1.9);
    expect(e2.frozenTimer).toBeGreaterThan(1.9);
    expect(sim.getSnapshot().player.hp).toBeGreaterThan(hpBefore);
    expect(sim.getSnapshot().spellEffects[0].fusionType).toBe('frost_shadow');
  });

  it('thunder_shadow (暗雷): chains high-crit (+30%) shadow lightning with lifesteal and chainPoints', () => {
    const { sim } = castFusion('thunder_shadow', 'thunder', 180, {
      critChance: 0.7,
      maxHp: 100,
    });
    woundPlayer(sim, 3);
    const hpBefore = sim.getSnapshot().player.hp;

    const p = sim.getSnapshot().player;
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x + 200, p.y, false);
    const e3 = sim.spawnEnemy('ink_spirit', p.x + 310, p.y, false);
    for (const e of [e1, e2, e3]) {
      e.hp = e.maxHp = 1000;
    }

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = sim.events.drain().filter((e) => e.type === 'damage_dealt');

    expect(dmg).toHaveLength(3);
    // 0.70 + 0.30 = 1.00 guaranteed crit on all hops
    expect(dmg.every((e) => e.element === 'shadow' && e.crit === true && e.isSpell === true)).toBe(
      true,
    );
    expect(sim.getSnapshot().player.hp).toBeGreaterThan(hpBefore);

    const vfx = sim.getSnapshot().spellEffects[0];
    expect(vfx.fusionType).toBe('thunder_shadow');
    expect(vfx.chainPoints).toHaveLength(4);
  });
});

describe('M1.1 Spell Cast Determinism & Replay Verification', () => {
  it('records a multi-cast live run and replays via ReplayPlayer with bit-identical stateHash and castsThisRun', () => {
    const seed = 'm1-spell-replay-determinism';
    const walkerId = 'lantern_bearer' as const;
    const totalTicks = 900; // 15s @ 60Hz

    // 1) Live run with default CardEngine + periodic spell casting
    const liveSim = new CombatSim({ seed, walkerId });
    const recorder = new ReplayRecorder(seed, walkerId);
    const liveEvents: SimEvent[] = [...liveSim.events.drain()];
    const liveCheckpoints: number[] = [];

    for (let tick = 1; tick <= totalTicks; tick++) {
      const cardState = liveSim.getCardState();
      const angle = (tick / 60) * 1.2;
      const moveX = Math.round(Math.cos(angle)) || 0;
      const moveY = Math.round(Math.sin(angle)) || 0;
      const dash = tick % 100 === 0;

      let castIndices: number[] | undefined;
      if (
        cardState.castCooldownRemaining <= 0 &&
        cardState.hand.length >= 2 &&
        liveSim.getSnapshot().enemies.length > 0 &&
        tick % 75 === 0
      ) {
        castIndices = selectOptimalCastIndices(
          cardState.hand,
          cardState.handLimit,
          'high_card',
          true,
        );
      }

      const input: InputFrame = castIndices
        ? { moveX, moveY, dash, castIndices }
        : { moveX, moveY, dash };

      recorder.record(tick, input);
      liveSim.step(input);

      if (tick % 60 === 0) {
        liveEvents.push(...liveSim.events.drain());
      }
      if (tick % 300 === 0) {
        liveCheckpoints.push(liveSim.getStateHash());
      }
    }
    liveEvents.push(...liveSim.events.drain());

    const liveHash = liveSim.getStateHash();
    const liveCards = liveSim.getCardState();
    const liveSnap = liveSim.getSnapshot();
    expect(liveCards.castsThisRun).toBeGreaterThanOrEqual(4);
    expect(liveEvents.filter((e) => e.type === 'spell_cast')).toHaveLength(
      liveCards.castsThisRun,
    );

    // 2) Round-trip through serializeReplay -> parseReplay -> ReplayPlayer on a fresh CombatSim
    const parsed = parseReplay(serializeReplay(recorder.snapshot()));
    const player = new ReplayPlayer(parsed);
    const replaySim = new CombatSim({ seed: parsed.seed, walkerId: parsed.walkerId });
    const replayEvents: SimEvent[] = [...replaySim.events.drain()];
    const replayCheckpoints: number[] = [];

    for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
      replaySim.step(player.getInputForTick(tick));
      if (tick % 60 === 0) {
        replayEvents.push(...replaySim.events.drain());
      }
      if (tick % 300 === 0) {
        replayCheckpoints.push(replaySim.getStateHash());
      }
    }
    replayEvents.push(...replaySim.events.drain());

    expect(replayCheckpoints).toEqual(liveCheckpoints);
    expect(replaySim.getStateHash()).toBe(liveHash);
    expect(replaySim.getCardState().castsThisRun).toBe(liveCards.castsThisRun);
    expect(replaySim.getCardState().castsThisNight).toBe(liveCards.castsThisNight);
    expect(replaySim.getCardState().hand).toEqual(liveCards.hand);
    expect(replaySim.getSnapshot()).toEqual(liveSnap);
    expect(replayEvents).toEqual(liveEvents);
  });
});

describe('Bot Spell Selection (tools/sim/bot.ts)', () => {
  it('never pads dead-weight high cards onto Pairs, Two Pairs, Trips, or Quads', () => {
    // Pair of 7s with dead 10, 9, 3 -> must select strictly [1, 3]
    const pairHand = [
      makeCard('c0', 'ember', 10),
      makeCard('c1', 'frost', 7),
      makeCard('c2', 'thunder', 9),
      makeCard('c3', 'shadow', 7),
      makeCard('c4', 'ember', 3),
    ];
    expect(selectOptimalCastIndices(pairHand, 8, 'pair', false)).toEqual([1, 3]);

    // Two Pair (6s & 4s) with dead 10 & 9 -> must select strictly [1, 2, 3, 4]
    const twoPairHand = [
      makeCard('tp0', 'ember', 10),
      makeCard('tp1', 'frost', 6),
      makeCard('tp2', 'thunder', 6),
      makeCard('tp3', 'shadow', 4),
      makeCard('tp4', 'ember', 4),
      makeCard('tp5', 'frost', 9),
    ];
    expect(selectOptimalCastIndices(twoPairHand, 8, 'two_pair', false)).toEqual([1, 2, 3, 4]);

    // Three of a Kind (5s) with dead 10 & 9 -> must select strictly [1, 2, 3]
    const tripsHand = [
      makeCard('tr0', 'ember', 10),
      makeCard('tr1', 'frost', 5),
      makeCard('tr2', 'thunder', 5),
      makeCard('tr3', 'shadow', 5),
      makeCard('tr4', 'ember', 9),
    ];
    expect(selectOptimalCastIndices(tripsHand, 8, 'three_of_a_kind', false)).toEqual([1, 2, 3]);

    // Four of a Kind (3s) with dead 10 -> must select strictly [1, 2, 3, 4]
    const quadsHand = [
      makeCard('q0', 'ember', 10),
      makeCard('q1', 'frost', 3),
      makeCard('q2', 'thunder', 3),
      makeCard('q3', 'shadow', 3),
      makeCard('q4', 'ember', 3),
    ];
    expect(selectOptimalCastIndices(quadsHand, 8, 'four_of_a_kind', false)).toEqual([1, 2, 3, 4]);

    // Below minHandType threshold -> returns undefined unless near burnout or urgent
    const highCardOnly = [
      makeCard('hc0', 'ember', 2),
      makeCard('hc1', 'frost', 5),
      makeCard('hc2', 'thunder', 8),
    ];
    expect(selectOptimalCastIndices(highCardOnly, 8, 'pair', false)).toBeUndefined();
    expect(selectOptimalCastIndices(highCardOnly, 3, 'pair', false)).toEqual([2]);
    expect(selectOptimalCastIndices(highCardOnly, 8, 'pair', true)).toEqual([2]);
  });

  it('caches cast indices cleanly across identical hands and invalidates when hand changes or bot resets', () => {
    const initialHand = [
      makeCard('b0', 'ember', 10),
      makeCard('b1', 'frost', 7),
      makeCard('b2', 'thunder', 7),
    ];
    const mock = createMockCardEngine(initialHand, makeBreakdown());
    // Suppress automatic 4th card draw during constructor by overriding drawCards only after init
    const sim = new CombatSim({
      seed: 'bot-cache-test',
      startingWeapons: [],
      cardEngine: mock.engine,
    });
    // Reset hand back to exact 3-card pair hand and spawn an enemy safely at 220px (> 100px urgent threshold)
    mock.setHand(initialHand);
    const p = sim.getSnapshot().player;
    sim.spawnEnemy('ink_spirit', p.x + 220, p.y, false);

    const bot = new KiteBotPolicy();
    const first = bot.decide(sim);
    const second = bot.decide(sim);

    expect(first.castIndices).toEqual([1, 2]);
    // Cache hit: identical array reference reused without recomputing subsets
    expect(second.castIndices).toBe(first.castIndices);

    // Hand mutation (new better pair of 9s) invalidates cache immediately
    mock.setHand([
      makeCard('b3', 'ember', 9),
      makeCard('b4', 'frost', 9),
      makeCard('b1', 'frost', 7),
    ]);
    const third = bot.decide(sim);
    expect(third.castIndices).toEqual([0, 1]);
    expect(third.castIndices).not.toBe(first.castIndices);

    // bot.reset() clears cache so a fresh array is computed
    bot.reset();
    const afterReset = bot.decide(sim);
    expect(afterReset.castIndices).toEqual([0, 1]);
    expect(afterReset.castIndices).not.toBe(third.castIndices);
  });
});
