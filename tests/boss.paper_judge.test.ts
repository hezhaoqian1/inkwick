import { describe, expect, it } from 'vitest';
import {
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type InputFrame,
  type ScoreBreakdown,
  type SimEvent,
  type WeaponInstance,
} from '../src/sim/contracts';
import {
  CombatSim,
  getNightDurationSec,
  getNightWaveSpec,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_KILL_INK_DROPS,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_NAME_ZH,
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_PHASE2_HP_FRAC,
  PAPER_JUDGE_PHASE_TRANSITION_SEC,
  PAPER_JUDGE_RADIUS,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_SPAWN_TICK,
  PAPER_JUDGE_VICTORY_BUFFER_SEC,
} from '../src/sim/combat';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function makeWeapon(
  id: WeaponInstance['id'],
  tier: WeaponInstance['tier'] = 1,
): WeaponInstance {
  return { id, tier, cooldownRemaining: 0 };
}

function makeCard(id: string, element: ElementType, rank: number): Card {
  return { id, element, rank, seal: 'none' };
}

function makeBreakdown(overrides: Partial<ScoreBreakdown> = {}): ScoreBreakdown {
  return {
    handType: 'pair',
    playedCardIds: ['b1', 'b2'],
    scoringCardIds: ['b1', 'b2'],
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

function createMockSpellEngine(initialBreakdown: ScoreBreakdown) {
  let nextBreakdown = initialBreakdown;
  let cooldown = 0;
  let hand: Card[] = [
    makeCard('b1', 'ember', 10),
    makeCard('b2', 'frost', 10),
    makeCard('b3', 'thunder', 9),
    makeCard('b4', 'shadow', 9),
    makeCard('b5', 'ember', 8),
  ];

  const engine: CardEnginePort = {
    getHand: () => hand,
    getDrawPileCount: () => 30,
    getDiscardPileCount: () => 0,
    getCastCooldownRemaining: () => cooldown,
    getDrawProgress: () => 0,
    tick: (dt) => {
      cooldown = Math.max(0, cooldown - dt);
      return {};
    },
    drawCards: () => ({ drawn: [], burnedOut: [] }),
    cast: (indices, _ctx: CardCastContext) => {
      if (cooldown > 0 || indices.length === 0) return null;
      cooldown = 1.0;
      return nextBreakdown;
    },
  };

  return {
    engine,
    setNextBreakdown(bd: ScoreBreakdown) {
      nextBreakdown = bd;
    },
    setCooldown(sec: number) {
      cooldown = sec;
    },
  };
}

function stepAndCollect(
  sim: CombatSim,
  ticks: number,
  input: InputFrame = IDLE,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(input);
    events.push(...sim.events.drain());
  }
  return events;
}

describe('M2a Night 7 Multi-Part Boss — Paper Judge (纸面判官)', () => {
  it('auto-spawns Paper Judge on Night 7 tick 30 with 60s duration, skips placeholder vanguards, and stays null on Night 1', () => {
    // 1) Non-Boss night (Night 1) never spawns a Boss
    const simN1 = new CombatSim({
      seed: 'boss-n1-none',
      night: 1,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
    });
    stepAndCollect(simN1, 60);
    expect(simN1.getSnapshot().boss).toBeNull();
    expect(simN1.getSnapshot().enemies.some((e) => e.isBoss === true)).toBe(false);

    // 2) Night 7 starts with 60s Boss duration & wave spec bound to paper_judge
    expect(getNightDurationSec(PAPER_JUDGE_NIGHT)).toBe(60);
    expect(getNightWaveSpec(PAPER_JUDGE_NIGHT).bossId).toBe(PAPER_JUDGE_ID);

    const simN7 = new CombatSim({
      seed: 'boss-n7-spawn',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 10_000 },
    });
    const startEv = simN7.events.drain().find((e) => e.type === 'night_started');
    expect(startEv).toBeDefined();
    if (startEv?.type === 'night_started') {
      expect(startEv.night).toBe(7);
      expect(startEv.durationSec).toBe(60);
      expect(startEv.isBossNight).toBe(true);
    }

    // Ticks 1..29: Boss has not entered yet
    stepAndCollect(simN7, PAPER_JUDGE_SPAWN_TICK - 1);
    expect(simN7.getSnapshot().boss).toBeNull();

    // Tick 30 (0.5s @ 60Hz): Paper Judge enters cleanly
    stepAndCollect(simN7, 1);
    const snap30 = simN7.getSnapshot();
    expect(snap30.boss).not.toBeNull();
    expect(snap30.boss!.bossId).toBe(PAPER_JUDGE_ID);
    expect(snap30.boss!.nameZh).toBe(PAPER_JUDGE_NAME_ZH);
    expect(snap30.boss!.hp).toBe(PAPER_JUDGE_MAX_HP);
    expect(snap30.boss!.maxHp).toBe(PAPER_JUDGE_MAX_HP);
    expect(snap30.boss!.phase).toBe(1);
    expect(snap30.boss!.maxPhases).toBe(2);
    expect(snap30.boss!.phaseTransitionTimer).toBe(0);

    const bossEntity = snap30.enemies.find((e) => e.id === snap30.boss!.enemyId);
    expect(bossEntity).toBeDefined();
    expect(bossEntity!.kind).toBe(PAPER_JUDGE_ID);
    expect(bossEntity!.isBoss).toBe(true);
    expect(bossEntity!.elite).toBe(true);
    expect(bossEntity!.radius).toBe(PAPER_JUDGE_RADIUS);

    // Advance past 25% progress (15s = 900 ticks, past Night 7 placeholder vanguard triggerProgress 0.22)
    // Verify Night 7 skips placeholder vanguard spawns while Paper Judge owns the night
    stepAndCollect(simN7, 930);
    expect(simN7.getSnapshot().enemies.some((e) => e.isVanguard === true)).toBe(false);
    expect(simN7.getSnapshot().boss?.bossId).toBe(PAPER_JUDGE_ID);
  });

  it('caps single-hit damage at 35%, locks first <=50% breach at 6750 with Phase 2 event, and blocks damage & freeze/slow during 0.8s transition', () => {
    const mock = createMockSpellEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        finalScore: 50_000, // Enormous burst well above 13,500 maxHp (zero DoT interference)
      }),
    );
    const sim = new CombatSim({
      seed: 'boss-n7-phase-lock',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 10_000, critChance: 0, damagePct: 1.0 },
      cardEngine: mock.engine,
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x + 110, p.y);
    const singleHitCap = Math.floor(
      PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
    );
    const phase2Floor = Math.ceil(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_PHASE2_HP_FRAC);
    expect(singleHitCap).toBe(4725);
    expect(phase2Floor).toBe(6750);

    // 1) Massive single hit on full HP is strictly capped at 35% (4725) -> 8775 HP left, still Phase 1
    const hit1Events = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const bossDmg1 = hit1Events.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === boss.id,
    );
    expect(bossDmg1).toHaveLength(1);
    expect(bossDmg1[0].amount).toBeLessThanOrEqual(singleHitCap);
    expect(bossDmg1[0].amount).toBe(singleHitCap);
    expect(boss.hp).toBe(PAPER_JUDGE_MAX_HP - singleHitCap);
    expect(sim.getSnapshot().boss!.phase).toBe(1);
    expect(hit1Events.some((e) => e.type === 'boss_phase_changed')).toBe(false);

    // 2) Second huge hit crosses <= 50%: MUST lock HP at exactly 6750 and emit boss_phase_changed(phase: 2)
    mock.setCooldown(0);
    const hit2Events = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    const phaseEvs = hit2Events.filter(
      (e): e is Extract<SimEvent, { type: 'boss_phase_changed' }> =>
        e.type === 'boss_phase_changed',
    );
    expect(phaseEvs).toHaveLength(1);
    expect(phaseEvs[0].bossId).toBe(PAPER_JUDGE_ID);
    expect(phaseEvs[0].phase).toBe(2);
    expect(boss.hp).toBe(phase2Floor);
    expect(sim.getSnapshot().boss!.phase).toBe(2);
    expect(sim.getSnapshot().boss!.attackKind).toBe('phase_transition');
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBeGreaterThan(0);
    expect(
      sim.getSnapshot().shockwaves.some((sw) => sw.kind === 'boss_phase_burst'),
    ).toBe(true);

    // 3) During 0.8s transition window: Boss is completely invulnerable to damage AND immune to spell freeze/slow
    mock.setCooldown(0);
    mock.setNextBreakdown(
      makeBreakdown({
        primaryElement: 'frost',
        finalScore: 50_000,
      }),
    );
    // Also spawn a direct high-damage player projectile overlapping the Boss
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 12,
      damage: 4000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    const invulnEvents = stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    expect(
      invulnEvents.filter(
        (e) => e.type === 'damage_dealt' && e.enemyId === boss.id,
      ),
    ).toHaveLength(0);
    expect(boss.hp).toBe(phase2Floor);
    expect(boss.frozenTimer).toBe(0);
    expect(boss.slowTimer).toBe(0);

    // Step through remaining transition ticks (48 total ticks = 0.8s)
    const remainingTicks = Math.ceil(PAPER_JUDGE_PHASE_TRANSITION_SEC * 60);
    stepAndCollect(sim, remainingTicks);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // 4) Post-transition hit deals damage again (still capped at 35% = 4725 -> cannot one-shot 6750 -> 0)
    mock.setCooldown(0);
    mock.setNextBreakdown(
      makeBreakdown({ primaryElement: 'thunder', finalScore: 50_000 }),
    );
    stepAndCollect(sim, 1, {
      moveX: 0,
      moveY: 0,
      dash: false,
      castIndices: [0, 1],
    });
    expect(boss.hp).toBe(phase2Floor - singleHitCap);
  });

  it('cycles all Phase 1 & Phase 2 signature attacks and allows paper_umbrella to parry Boss fan bullets', () => {
    // --- A) Phase 1 full 3-move cycle: fan_barrage (7) -> summon_minions (3) -> ink_verdict_ring ---
    const simP1 = new CombatSim({
      seed: 'boss-n7-p1-cycle',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, moveSpeed: 240 },
    });
    simP1.events.drain();
    const p1 = simP1.getSnapshot().player;
    const bossP1 = simP1.spawnBoss(PAPER_JUDGE_ID, p1.x, p1.y - 250);

    let sawP1AimLines7 = false;
    let sawP1Fan7 = false;
    let sawP1Summon3 = false;
    let sawP1VerdictRing = false;

    for (let t = 0; t < 720; t++) {
      const prevAttack = simP1.getSnapshot().boss?.attackKind ?? 'none';
      const prevEnemyBullets = simP1
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      const prevEscorts = simP1
        .getSnapshot()
        .enemies.filter((e) => !e.isBoss).length;

      simP1.step(IDLE);
      simP1.events.drain();

      const snap = simP1.getSnapshot();
      const bSnap = snap.boss;
      if (!bSnap) break;

      if (bSnap.attackKind === 'fan_barrage' && bSnap.aimLines.length === 7) {
        sawP1AimLines7 = true;
      }

      const curEnemyBullets = snap.projectiles.filter(
        (pr) => pr.owner === 'enemy',
      ).length;
      if (
        prevAttack === 'fan_barrage' &&
        bSnap.attackKind === 'none' &&
        curEnemyBullets - prevEnemyBullets >= 7
      ) {
        sawP1Fan7 = true;
      }

      const curEscorts = snap.enemies.filter((e) => !e.isBoss).length;
      if (
        prevAttack === 'summon_minions' &&
        bSnap.attackKind === 'none' &&
        curEscorts - prevEscorts >= 3
      ) {
        sawP1Summon3 = true;
      }

      if (
        prevAttack === 'ink_verdict_ring' &&
        bSnap.attackKind === 'none' &&
        snap.shockwaves.some((sw) => sw.kind === 'boss_verdict_ring')
      ) {
        sawP1VerdictRing = true;
        break;
      }

      // Keep Boss firmly in Phase 1 during P1 pattern verification
      expect(bossP1.bossPhase).toBe(1);
    }

    expect(sawP1AimLines7).toBe(true);
    expect(sawP1Fan7).toBe(true);
    expect(sawP1Summon3).toBe(true);
    expect(sawP1VerdictRing).toBe(true);

    // --- B) paper_umbrella parries & reflects Boss fan_barrage danger bullet ---
    const simParry = new CombatSim({
      seed: 'boss-n7-parry',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [makeWeapon('paper_umbrella', 4)], // 3 orbiting umbrellas cleanly intercept fan wave
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simParry.events.drain();
    const pp = simParry.getSnapshot().player;
    simParry.spawnBoss(PAPER_JUDGE_ID, pp.x, pp.y - 220);

    let sawBossBulletParried = false;
    for (let t = 0; t < 240; t++) {
      simParry.step(IDLE);
      const evs = simParry.events.drain();
      const snap = simParry.getSnapshot();
      const reflected = snap.projectiles.some(
        (pr) =>
          pr.owner === 'player' &&
          pr.reflected === true &&
          pr.weaponId === 'paper_umbrella',
      );
      const firedUmbrella = evs.some(
        (e) => e.type === 'weapon_fired' && e.weaponId === 'paper_umbrella',
      );
      if (reflected || firedUmbrella) {
        sawBossBulletParried = true;
        break;
      }
    }
    expect(sawBossBulletParried).toBe(true);

    // --- C) Phase 2 upgraded cycle: 9-bullet double wave, shadow_umbrella summon, 6 radial verdict bolts ---
    const simP2 = new CombatSim({
      seed: 'boss-n7-p2-cycle',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP2.events.drain();
    const p2 = simP2.getSnapshot().player;
    const bossP2 = simP2.spawnBoss(PAPER_JUDGE_ID, p2.x, p2.y - 260);

    // Push Boss cleanly into Phase 2 via two high-damage player projectiles (using real resolveBossIncomingDamage)
    for (let h = 0; h < 2; h++) {
      simP2.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: bossP2.x,
        y: bossP2.y,
        vx: 0,
        vy: 0,
        radius: 12,
        damage: 9000,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      simP2.step(IDLE);
      simP2.events.drain();
    }
    expect(simP2.getSnapshot().boss!.phase).toBe(2);

    // Wait out 0.8s Phase 2 transition
    stepAndCollect(simP2, 52);
    expect(simP2.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    let sawP2AimLines9 = false;
    let sawP2Wave1Nine = false;
    let sawP2Wave2Nine = false;
    let p2Wave1Tick = -1;
    let sawP2ShadowUmbrellaSummon = false;
    let sawP2VerdictRingAndRadial6 = false;

    for (let t = 0; t < 660; t++) {
      const prevSnap = simP2.getSnapshot();
      const prevAttack = prevSnap.boss?.attackKind ?? 'none';
      const prevEnemyBullets = prevSnap.projectiles.filter(
        (pr) => pr.owner === 'enemy',
      ).length;
      const prevShadowUmbrellas = prevSnap.enemies.filter(
        (e) => e.kind === 'shadow_umbrella',
      ).length;

      simP2.step(IDLE);
      simP2.events.drain();

      const snap = simP2.getSnapshot();
      const bSnap = snap.boss;
      if (!bSnap) break;

      if (bSnap.attackKind === 'fan_barrage' && bSnap.aimLines.length === 9) {
        sawP2AimLines9 = true;
      }

      const curEnemyBullets = snap.projectiles.filter(
        (pr) => pr.owner === 'enemy',
      ).length;
      const bulletDelta = curEnemyBullets - prevEnemyBullets;

      if (
        prevAttack === 'fan_barrage' &&
        bSnap.attackKind === 'none' &&
        bulletDelta >= 9
      ) {
        sawP2Wave1Nine = true;
        p2Wave1Tick = t;
      } else if (
        sawP2Wave1Nine &&
        !sawP2Wave2Nine &&
        t > p2Wave1Tick &&
        t - p2Wave1Tick <= 25 &&
        bulletDelta >= 9
      ) {
        sawP2Wave2Nine = true;
      }

      const curShadowUmbrellas = snap.enemies.filter(
        (e) => e.kind === 'shadow_umbrella',
      ).length;
      if (
        prevAttack === 'summon_minions' &&
        bSnap.attackKind === 'none' &&
        curShadowUmbrellas > prevShadowUmbrellas
      ) {
        sawP2ShadowUmbrellaSummon = true;
      }

      if (
        prevAttack === 'ink_verdict_ring' &&
        bSnap.attackKind === 'none' &&
        snap.shockwaves.some(
          (sw) => sw.kind === 'boss_verdict_ring' && sw.radius >= 200,
        ) &&
        bulletDelta >= 6
      ) {
        sawP2VerdictRingAndRadial6 = true;
        break;
      }
    }

    expect(sawP2AimLines9).toBe(true);
    expect(sawP2Wave1Nine).toBe(true);
    expect(sawP2Wave2Nine).toBe(true);
    expect(sawP2ShadowUmbrellaSummon).toBe(true);
    expect(sawP2VerdictRingAndRadial6).toBe(true);
  });

  it('awards 35 magnetized ink drops on Paper Judge kill, emits enemy_killed, and transitions cleanly to shop after 1.0s buffer', () => {
    const sim = new CombatSim({
      seed: 'boss-n7-kill-bounty',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 60,
      startingWeapons: [],
      startingStats: { maxHp: 10_000, critChance: 0, pickupRange: 95 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    // Place Boss far outside normal 95px pickupRange to verify forced victory magnetization
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x + 280, p.y);
    boss.bossPhase = 2;
    boss.bossPhaseLockUsed = true;
    boss.hp = 120;

    // Spawn a hostile enemy bullet to verify Boss defeat clears hostile bullets during loot vacuum
    sim.spawnProjectile({
      owner: 'enemy',
      x: p.x + 140,
      y: p.y,
      vx: -200,
      vy: 0,
      radius: 7,
      damage: 15,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      maxLifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    // Deliver lethal hit on Boss
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 12,
      damage: 500,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    const killTickEvents = stepAndCollect(sim, 1);
    const bossKillEv = killTickEvents.find(
      (e): e is Extract<SimEvent, { type: 'enemy_killed' }> =>
        e.type === 'enemy_killed' && e.kind === PAPER_JUDGE_ID,
    );
    expect(bossKillEv).toBeDefined();
    expect(bossKillEv!.elite).toBe(true);

    const postKillSnap = sim.getSnapshot();
    expect(postKillSnap.boss).toBeNull();
    expect(postKillSnap.phase).toBe('combat'); // Still in 1.0s victory loot buffer
    expect(
      postKillSnap.projectiles.filter((pr) => pr.owner === 'enemy'),
    ).toHaveLength(0);
    expect(postKillSnap.drops).toHaveLength(PAPER_JUDGE_KILL_INK_DROPS);
    expect(postKillSnap.drops.every((d) => d.magnetized === true)).toBe(true);

    // Step through 1.0s victory buffer (60 ticks) -> enters shop with full 35 bounty + interest credited
    const bufferTicks = Math.ceil(PAPER_JUDGE_VICTORY_BUFFER_SEC * 60) + 2;
    const bufferEvents = stepAndCollect(sim, bufferTicks);
    const finalSnap = sim.getSnapshot();

    expect(finalSnap.phase).toBe('shop');
    expect(finalSnap.drops).toHaveLength(0);
    expect(bufferEvents.some((e) => e.type === 'night_cleared')).toBe(true);
    // 35 bounty ink drops + 1 interest (floor(35 / 25) = 1) = 36 total inkDrops
    expect(finalSnap.inkDrops).toBe(
      PAPER_JUDGE_KILL_INK_DROPS + finalSnap.lastInterestEarned,
    );
    expect(finalSnap.inkDrops).toBeGreaterThanOrEqual(PAPER_JUDGE_KILL_INK_DROPS);
  });

  it('remains 100% bit-identical across two independent 600-tick Night 7 Boss runs (spawn, attacks & Phase 2 transition)', () => {
    const createBossRun = () =>
      new CombatSim({
        seed: 'boss-n7-determinism-600',
        night: PAPER_JUDGE_NIGHT,
        startingStats: { maxHp: 5000, damagePct: 18, critChance: 0.2 },
        startingWeapons: [
          makeWeapon('brush_edge', 3),
          makeWeapon('talisman_dart', 4),
          makeWeapon('paper_umbrella', 2),
          makeWeapon('abacus_bead', 3),
          makeWeapon('lantern_flame', 3),
        ],
      });

    const simA = createBossRun();
    const simB = createBossRun();
    expect(simA.events.drain()).toEqual(simB.events.drain());
    expect(simA.getStateHash()).toBe(simB.getStateHash());

    let sawBossActive = false;
    let sawBossPhase2 = false;

    for (let tick = 0; tick < 600; tick++) {
      const phase = Math.floor(tick / 50) % 4;
      const moveX = phase === 0 ? 1 : phase === 2 ? -1 : 0;
      const moveY = phase === 1 ? -1 : phase === 3 ? 1 : 0;
      const dash = tick % 95 === 20;
      const castIndices =
        tick % 110 === 55 && simA.getCardState().hand.length >= 2
          ? [0, 1]
          : undefined;
      const frame: InputFrame = { moveX, moveY, dash, castIndices };

      simA.step(frame);
      simB.step(frame);

      const evA = simA.events.drain();
      const evB = simB.events.drain();
      expect(evA).toEqual(evB);

      const bossA = simA.getSnapshot().boss;
      if (bossA) {
        sawBossActive = true;
        if (bossA.phase === 2) sawBossPhase2 = true;
      }

      if (tick % 60 === 59) {
        expect(simA.getStateHash()).toBe(simB.getStateHash());
      }
    }

    expect(sawBossActive).toBe(true);
    expect(sawBossPhase2).toBe(true);
    expect(simA.getStateHash()).toBe(simB.getStateHash());
    expect(simA.getSnapshot().boss).toEqual(simB.getSnapshot().boss);
    expect(simA.getSnapshot().killsThisNight).toBe(
      simB.getSnapshot().killsThisNight,
    );
  });
});
