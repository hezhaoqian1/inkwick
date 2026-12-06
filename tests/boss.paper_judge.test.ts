import { describe, expect, it, vi } from 'vitest';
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
  DEFAULT_ARENA_CONFIG,
  getNightDurationSec,
  getNightWaveSpec,
  PAPER_JUDGE_EXPOSE_DAMAGE_MULT,
  PAPER_JUDGE_EXPOSE_DURATION_SEC,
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
  PAPER_JUDGE_SPAWN_Y,
  PAPER_JUDGE_VICTORY_BUFFER_SEC,
  type BossStateSnapshot,
} from '../src/sim/combat';
import { SynthAudio } from '../src/audio/SynthAudio';

vi.mock('phaser', () => ({
  default: {
    BlendModes: {
      NORMAL: 0,
      ADD: 1,
      MULTIPLY: 2,
      SCREEN: 3,
    },
    Display: {
      Color: {
        GetColor: (r: number, g: number, b: number) =>
          ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff),
      },
    },
  },
}));

vi.mock('../src/render/InkTextures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/InkTextures')>();
  return {
    ...actual,
    generateInkTextures: vi.fn(),
  };
});

import { ArenaRenderer } from '../src/render/ArenaRenderer';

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
    expect(PAPER_JUDGE_SPAWN_Y).toBe(300);
    expect(bossEntity!.y).toBeGreaterThanOrEqual(PAPER_JUDGE_SPAWN_Y);
    expect(bossEntity!.y).toBeLessThan(PAPER_JUDGE_SPAWN_Y + 3);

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

interface StubGraphicsRecord {
  strokeColors: number[];
  fillColors: number[];
  lineWidths: number[];
  triangleTips: { x: number; y: number }[];
  strokeCircles: { x: number; y: number; r: number; color: number }[];
  visible: boolean;
  clear(): StubGraphicsRecord;
  setDepth(): StubGraphicsRecord;
  setScrollFactor(): StubGraphicsRecord;
  setVisible(v: boolean): StubGraphicsRecord;
  fillStyle(color?: number): StubGraphicsRecord;
  fillRect(): StubGraphicsRecord;
  fillRoundedRect(): StubGraphicsRecord;
  fillCircle(): StubGraphicsRecord;
  fillEllipse(): StubGraphicsRecord;
  fillTriangle(x1: number, y1: number): StubGraphicsRecord;
  lineStyle(w?: number, color?: number): StubGraphicsRecord;
  strokeRect(): StubGraphicsRecord;
  strokeRoundedRect(): StubGraphicsRecord;
  strokeCircle(x: number, y: number, r: number): StubGraphicsRecord;
  strokeEllipse(): StubGraphicsRecord;
  strokeTriangle(): StubGraphicsRecord;
  lineBetween(): StubGraphicsRecord;
  beginPath(): StubGraphicsRecord;
  moveTo(): StubGraphicsRecord;
  lineTo(): StubGraphicsRecord;
  arc(): StubGraphicsRecord;
  closePath(): StubGraphicsRecord;
  strokePath(): StubGraphicsRecord;
  fillPath(): StubGraphicsRecord;
  destroy(): void;
}

interface StubTextRecord {
  text: string;
  x: number;
  y: number;
  originY: number;
  uploadCount: number;
  visible: boolean;
  style: { color: string; stroke: string; strokeThickness: number };
  setText(v: string): StubTextRecord;
  updateText(): StubTextRecord;
  setColor(): StubTextRecord;
  setStroke(): StubTextRecord;
  setFontFamily(): StubTextRecord;
  setFontSize(): StubTextRecord;
  setOrigin(_ox?: number, oy?: number): StubTextRecord;
  setDepth(): StubTextRecord;
  setScrollFactor(): StubTextRecord;
  setVisible(v: boolean): StubTextRecord;
  setAlpha(): StubTextRecord;
  setPosition(nx?: number, ny?: number): StubTextRecord;
  setScale(): StubTextRecord;
  setAngle(): StubTextRecord;
  setWordWrapWidth(): StubTextRecord;
  destroy(): void;
}

function createPaperJudgeStubScene(width = 1280, height = 720) {
  const makeImage = (key = '') => {
    const img = {
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      isTinted: false,
      texture: { key },
      setOrigin() { return img; },
      setDepth() { return img; },
      setBlendMode() { return img; },
      setScale(sx: number, sy?: number) { img.scaleX = sx; img.scaleY = sy ?? sx; return img; },
      setAlpha(a: number) { img.alpha = a; return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setDisplaySize() { return img; },
      setScrollFactor() { return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setRotation(r: number) { img.rotation = r; return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = (): StubGraphicsRecord => {
    let activeLineColor = 0;
    let activeLineWidth = 1;
    let activeFillColor = 0;
    const g: StubGraphicsRecord = {
      strokeColors: [],
      fillColors: [],
      lineWidths: [],
      triangleTips: [],
      strokeCircles: [],
      visible: true,
      clear() {
        g.strokeColors.length = 0;
        g.fillColors.length = 0;
        g.lineWidths.length = 0;
        g.triangleTips.length = 0;
        g.strokeCircles.length = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle(color?: number) {
        if (typeof color === 'number') activeFillColor = color;
        return g;
      },
      fillRect() { g.fillColors.push(activeFillColor); return g; },
      fillRoundedRect() { g.fillColors.push(activeFillColor); return g; },
      fillCircle() { g.fillColors.push(activeFillColor); return g; },
      fillEllipse() { g.fillColors.push(activeFillColor); return g; },
      fillTriangle(x1: number, y1: number) {
        g.fillColors.push(activeFillColor);
        g.triangleTips.push({ x: x1, y: y1 });
        return g;
      },
      lineStyle(w?: number, color?: number) {
        if (typeof w === 'number') activeLineWidth = w;
        if (typeof color === 'number') activeLineColor = color;
        return g;
      },
      strokeRect() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      strokeRoundedRect() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      strokeCircle(x: number, y: number, r: number) {
        g.strokeColors.push(activeLineColor);
        g.lineWidths.push(activeLineWidth);
        g.strokeCircles.push({ x, y, r, color: activeLineColor });
        return g;
      },
      strokeEllipse() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      strokeTriangle() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      lineBetween() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { g.strokeColors.push(activeLineColor); g.lineWidths.push(activeLineWidth); return g; },
      fillPath() { g.fillColors.push(activeFillColor); return g; },
      destroy() {},
    };
    return g;
  };

  const makeText = (text: string): StubTextRecord => {
    const t: StubTextRecord = {
      text,
      x: 0,
      y: 0,
      originY: 0,
      uploadCount: 0,
      visible: true,
      style: { color: '#ffffff', stroke: '#1a1714', strokeThickness: 0 },
      setText(v: string) {
        t.text = v;
        t.uploadCount += 1;
        return t;
      },
      updateText() {
        t.uploadCount += 1;
        return t;
      },
      setColor() { return t; },
      setStroke() { return t; },
      setFontFamily() { return t; },
      setFontSize() { return t; },
      setOrigin(_ox?: number, oy?: number) {
        if (typeof oy === 'number') t.originY = oy;
        else if (typeof _ox === 'number') t.originY = _ox;
        return t;
      },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setAlpha() { return t; },
      setPosition(nx?: number, ny?: number) {
        if (typeof nx === 'number') t.x = nx;
        if (typeof ny === 'number') t.y = ny;
        return t;
      },
      setScale() { return t; },
      setAngle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() {},
    };
    return t;
  };

  const makeContainer = (x = 0, y = 0) => {
    const c = {
      x,
      y,
      visible: true,
      alpha: 1,
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setAlpha(a: number) { c.alpha = a; return c; },
      setPosition(nx: number, ny: number) { c.x = nx; c.y = ny; return c; },
      setRotation() { return c; },
      setX(nx: number) { c.x = nx; return c; },
      setY(ny: number) { c.y = ny; return c; },
      setScale() { return c; },
      setSize() { return c; },
      add() { return c; },
      destroy() {},
    };
    return c;
  };

  const mainCam = {
    width,
    height,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    setBounds() { return mainCam; },
    setScroll(sx: number, sy: number) { mainCam.scrollX = sx; mainCam.scrollY = sy; return mainCam; },
    setZoom(z: number) { mainCam.zoom = z; return mainCam; },
  };

  const scene = {
    scale: { width, height },
    cameras: { main: mainCam },
    textures: { exists: () => true },
    add: {
      tileSprite: () => makeImage('tile'),
      rectangle: () => ({
        setOrigin() { return this; },
        setDepth() { return this; },
        setScrollFactor() { return this; },
        setFillStyle() { return this; },
        setSize() { return this; },
        setVisible() { return this; },
        destroy() {},
      }),
      image: (_x?: number, _y?: number, k?: string) => makeImage(k),
      graphics: () => makeGraphics(),
      text: (_x: number, _y: number, txt: string) => makeText(txt),
      container: (x?: number, y?: number) => makeContainer(x, y),
    },
  };

  return { scene: scene as unknown as import('phaser').Scene, mainCam };
}

describe('Night 7 Paper Judge Audiovisual Polish (Commit A)', () => {
  it('renders P2 ink_verdict_ring 6-pellet exact radial warning arrows, zero danger-red on summon_minions, and 60% fan_barrage lock escalation + Wave 2 whip', () => {
    const { scene } = createPaperJudgeStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      hazardGraphics: StubGraphicsRecord;
      fxGraphics: StubGraphicsRecord;
      bossBrushSweepTimer: number;
      bossBrushSweepIsWave2: boolean;
      paperJudgeLockGlintTimer: number;
    };

    const sim = new CombatSim({
      seed: 'boss-n7-commit-a-telegraphs',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const baseSnap = sim.getSnapshot();
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, baseSnap.player.x, baseSnap.player.y - 220);
    const snap = sim.getSnapshot();
    const baseBoss = snap.boss!;

    // 1) Phase 2 ink_verdict_ring draws 6 exact outer radial warning arrowheads matching facingAngle + PI/6 + k*2PI/6
    boss.facingAngle = 0.4;
    boss.telegraphRadius = 205;
    const verdictSnap = {
      ...snap,
      enemies: [boss],
      projectiles: [],
      hazards: [],
      boss: {
        ...baseBoss,
        phase: 2,
        attackKind: 'ink_verdict_ring' as const,
        attackTelegraphProgress: 0.85, // also exercises final 0.18s contraction pulse
        aimLines: [],
      },
    };
    renderer.render(verdictSnap, 1 / 60);
    // Exclude zero-Earcut fillDiscFast inner-disc triangles (r <= telegraphRadius); verify the 6 outer radial warning arrowheads
    const outerArrowTips = internal.hazardGraphics.triangleTips.filter(
      (tip) => Math.hypot(tip.x - boss.x, tip.y - boss.y) > boss.telegraphRadius,
    );
    expect(outerArrowTips).toHaveLength(6);
    const expectedBase = boss.facingAngle + Math.PI / 6;
    for (let k = 0; k < 6; k++) {
      const tip = outerArrowTips[k];
      const expectedAngle = expectedBase + (k / 6) * Math.PI * 2;
      const actualAngle = Math.atan2(tip.y - boss.y, tip.x - boss.x);
      const diff = Math.abs(Math.atan2(Math.sin(actualAngle - expectedAngle), Math.cos(actualAngle - expectedAngle)));
      expect(diff).toBeLessThan(0.02);
    }

    // 2) summon_minions MUST contain ZERO danger-vermilion (0xc8412d) strokes or fills (both P1 and P2)
    // Finish entrance timer first so entrance ripples do not mix into ground counts
    for (let i = 0; i < 30; i++) {
      renderer.render(
        {
          ...snap,
          enemies: [boss],
          projectiles: [],
          hazards: [],
          boss: { ...baseBoss, phase: 2, attackKind: 'summon_minions' as const, attackTelegraphProgress: 0.6, aimLines: [] },
        },
        1 / 60,
      );
    }
    expect(internal.hazardGraphics.strokeColors.length).toBeGreaterThan(8);
    expect(internal.hazardGraphics.strokeColors).not.toContain(0xc8412d);
    expect(internal.hazardGraphics.fillColors).not.toContain(0xc8412d);

    // 3) fan_barrage < 60% vs >= 60% lock draw intensity escalation + lock glint + Phase 2 Wave 2 brush whip
    const makeAimLines = (progress: number, count = 9) =>
      Array.from({ length: count }, (_, i) => {
        const a = Math.PI * 0.5 + (i - (count - 1) * 0.5) * 0.165;
        return {
          x1: boss.x + Math.cos(a) * 66,
          y1: boss.y + Math.sin(a) * 66,
          x2: boss.x + Math.cos(a) * 526,
          y2: boss.y + Math.sin(a) * 526,
          progress,
        };
      });

    // Tracking (< 60%): no incandescent ivory core (0xfff3d6), max stroke width stays soft (< 3.0)
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseBoss,
          phase: 2,
          attackKind: 'fan_barrage' as const,
          attackTelegraphProgress: 0.25,
          aimLines: makeAimLines(0.25),
        },
      },
      1 / 60,
    );
    const trackingMaxWidth = Math.max(...internal.hazardGraphics.lineWidths);
    expect(internal.hazardGraphics.strokeColors).not.toContain(0xfff3d6);
    expect(trackingMaxWidth).toBeLessThan(3.0);

    // Locked (>= 60%): crisp double vermilion (>= 4.8px halo) + 0xfff3d6 ivory core + lock glint timer active
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseBoss,
          phase: 2,
          attackKind: 'fan_barrage' as const,
          attackTelegraphProgress: 0.72,
          aimLines: makeAimLines(0.72),
        },
      },
      1 / 60,
    );
    const lockedMaxWidth = Math.max(...internal.hazardGraphics.lineWidths);
    expect(lockedMaxWidth).toBeGreaterThan(trackingMaxWidth + 2.0);
    expect(internal.hazardGraphics.strokeColors).toContain(0xfff3d6);
    expect(internal.paperJudgeLockGlintTimer).toBeGreaterThan(0);

    // Wave 1 fires -> transitions to attackKind === 'none' with Wave 2 aimLines still present (length 9)
    // Rotate bossEntity.facingAngle away from locked aimLines (centered at Math.PI * 0.5) to prove brush sweep aligns to locked aim centerline
    boss.facingAngle = -Math.PI * 0.5;
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseBoss,
          phase: 2,
          attackKind: 'none' as const,
          attackTelegraphProgress: 0,
          aimLines: makeAimLines(0.5),
        },
      },
      1 / 60,
    );
    expect(internal.bossBrushSweepTimer).toBeGreaterThan(0);
    expect(internal.bossBrushSweepTimer).toBeLessThanOrEqual(0.16);
    expect(internal.bossBrushSweepIsWave2).toBe(false);
    const sweepAngle = (renderer as unknown as { bossBrushSweepAngle: number }).bossBrushSweepAngle;
    expect(Math.abs(Math.atan2(Math.sin(sweepAngle - Math.PI * 0.5), Math.cos(sweepAngle - Math.PI * 0.5)))).toBeLessThan(0.05);

    // Let Wave 1 0.16s sweep finish within the real 0.24s Wave 2 delay (11 frames = 0.183s < 0.24s),
    // confirming the Wave 2 backhand poise is reachable in live combat, then clear aimLines -> Wave 2 whip!
    for (let i = 0; i < 11; i++) {
      renderer.render(
        {
          ...snap,
          enemies: [boss],
          projectiles: [],
          hazards: [],
          boss: {
            ...baseBoss,
            phase: 2,
            attackKind: 'none' as const,
            attackTelegraphProgress: 0,
            aimLines: makeAimLines(0.95),
          },
        },
        1 / 60,
      );
    }
    expect(internal.bossBrushSweepTimer).toBe(0);
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseBoss,
          phase: 2,
          attackKind: 'none' as const,
          attackTelegraphProgress: 0,
          aimLines: [],
        },
      },
      1 / 60,
    );
    expect(internal.bossBrushSweepTimer).toBeGreaterThan(0.25);
    expect(internal.bossBrushSweepIsWave2).toBe(true);
    expect(internal.fxGraphics.strokeColors).toContain(0xfff3d6);

    renderer.destroy();
  });

  it('shows off-screen cinnabar compass only when Paper Judge is off-screen inside safe frame, and switches HUD title to 免伤 during phase transition', () => {
    const { scene } = createPaperJudgeStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      bossOffscreenGraphics: StubGraphicsRecord;
      bossOffscreenVisible: boolean;
      bossOffscreenPosX: number;
      bossOffscreenPosY: number;
      bossHudTitleText: StubTextRecord;
      paperJudgeEntranceTimer: number;
    };

    const sim = new CombatSim({
      seed: 'boss-n7-commit-a-compass-hud',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x + 120, p.y);
    const snap = sim.getSnapshot();
    const baseBoss = snap.boss!;

    // 1) First sighting triggers 0.42s entrance & keeps off-screen indicator hidden while Boss is on-screen
    renderer.render(snap, 1 / 60);
    expect(internal.paperJudgeEntranceTimer).toBeGreaterThan(0.35);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossOffscreenGraphics.visible).toBe(false);
    expect(internal.bossHudTitleText.text).toBe('灯魇 · 纸面判官（一阶）');

    // 2) Move Paper Judge far off-screen to the right-top -> compass appears and stays clamped inside safe box
    boss.x = p.x + 950;
    boss.y = p.y - 700;
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        boss: { ...baseBoss, attackKind: 'fan_barrage' as const, attackTelegraphProgress: 0.5 },
      },
      1 / 60,
    );
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossOffscreenGraphics.visible).toBe(true);
    expect(internal.bossOffscreenPosX).toBeGreaterThanOrEqual(44);
    expect(internal.bossOffscreenPosX).toBeLessThanOrEqual(1280 - 44);
    expect(internal.bossOffscreenPosY).toBeGreaterThanOrEqual(104 + 78);
    expect(internal.bossOffscreenPosY).toBeLessThanOrEqual(720 - 216);
    expect(internal.bossOffscreenGraphics.strokeColors).toContain(0xc8412d);

    // Direct north off-screen -> clears top Boss HUD (+78px so 27px arrowhead never hits opaque Boss bar at +47px)
    boss.x = p.x;
    boss.y = p.y - 750;
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        boss: { ...baseBoss, attackKind: 'fan_barrage' as const, attackTelegraphProgress: 0.5 },
      },
      1 / 60,
    );
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossOffscreenPosY).toBeGreaterThanOrEqual(104 + 78);

    // Direct south off-screen -> clears bottom hand dock (<= 504 so 27px arrowhead tip <= 531 < 535 hand dock)
    boss.x = p.x;
    boss.y = p.y + 750;
    renderer.render(
      {
        ...snap,
        enemies: [boss],
        boss: { ...baseBoss, attackKind: 'fan_barrage' as const, attackTelegraphProgress: 0.5 },
      },
      1 / 60,
    );
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossOffscreenPosY).toBeLessThanOrEqual(720 - 216);

    // Move back on-screen -> compass hides cleanly
    boss.x = p.x + 100;
    boss.y = p.y;
    renderer.render(snap, 1 / 60);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossOffscreenGraphics.visible).toBe(false);

    // 3) Phase transition displays 「免伤」 title with dirty-check (zero redundant uploads) & restores cleanly afterward
    const uploadsBeforeTransition = internal.bossHudTitleText.uploadCount;
    const transitionSnap = {
      ...snap,
      boss: {
        ...baseBoss,
        phase: 2,
        phaseTransitionTimer: 0.65,
        attackKind: 'phase_transition' as const,
        attackTelegraphProgress: 0.2,
      },
    };
    renderer.render(transitionSnap, 1 / 60);
    expect(internal.bossHudTitleText.text).toBe('灯魇 · 纸面判官 · 二阶觉醒（免伤）');
    expect(internal.bossHudTitleText.text).toContain('免伤');
    expect(internal.bossHudTitleText.uploadCount).toBe(uploadsBeforeTransition + 1);

    // Second frame in transition does NOT re-upload text
    renderer.render(transitionSnap, 1 / 60);
    expect(internal.bossHudTitleText.uploadCount).toBe(uploadsBeforeTransition + 1);

    // Post-transition restores standard Phase 2 title cleanly
    renderer.render(
      {
        ...snap,
        boss: {
          ...baseBoss,
          phase: 2,
          phaseTransitionTimer: 0,
          attackKind: 'none' as const,
          attackTelegraphProgress: 0,
        },
      },
      1 / 60,
    );
    expect(internal.bossHudTitleText.text).toBe('灯魇 · 纸面判官（二阶）');
    expect(internal.bossHudTitleText.text).not.toContain('免伤');

    // resetTransientVfx clears entrance & compass cleanly
    renderer.resetTransientVfx(p.x, p.y);
    expect(internal.paperJudgeEntranceTimer).toBe(0);
    expect(internal.bossOffscreenVisible).toBe(false);

    renderer.destroy();
  });

  it('edge-triggers all dedicated Paper Judge SFX cues once per event, splits boss_verdict_ring from playHeavyBlast, preserves normal Watchman gong, and resets cleanly', () => {
    const audio = new SynthAudio();
    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 10,
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({ type: 'lowpass', Q: makeParam(), frequency: makeParam(), connect() {} }),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
      createOscillator: () => ({ type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} }),
    };
    const audioInt = audio as unknown as { ctx: unknown; masterGain: unknown; noiseBuffer: unknown };
    audioInt.ctx = fakeCtx;
    audioInt.masterGain = { gain: makeParam(), connect() {} };
    audioInt.noiseBuffer = { getChannelData: () => new Float32Array(64) };

    const spyEntrance = vi.spyOn(audio, 'playBossPaperJudgeEntrance');
    const spyFanLock = vi.spyOn(audio, 'playBossFanLock');
    const spyFanWhip = vi.spyOn(audio, 'playBossFanWhip');
    const spyVerdictWindup = vi.spyOn(audio, 'playBossVerdictWindup');
    const spyVerdictSlam = vi.spyOn(audio, 'playBossVerdictSlam');
    const spySummonChant = vi.spyOn(audio, 'playBossSummonChant');
    const spyHeavyBlast = vi.spyOn(audio, 'playHeavyBlast');
    const spyWatchmanGong = vi.spyOn(audio, 'playWatchmanGong');

    const makeBossSnap = (overrides: Partial<BossStateSnapshot> = {}): BossStateSnapshot => ({
      enemyId: 700,
      bossId: 'paper_judge',
      nameZh: '纸面判官',
      hp: 10000,
      maxHp: 13500,
      phase: 2,
      maxPhases: 2,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      ...overrides,
    });

    // 1) Entrance triggers ONCE on first sighting (second idle frame does NOT re-trigger)
    audio.handleBossState(makeBossSnap(), 'combat');
    fakeCtx.currentTime += 1;
    audio.handleBossState(makeBossSnap(), 'combat');
    expect(spyEntrance).toHaveBeenCalledTimes(1);

    // 2) Fan barrage: < 60% silent, >= 60% lock click ONCE, Wave 1 fire whip(false), P2 Wave 2 fire whip(true)
    fakeCtx.currentTime += 1;
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'fan_barrage',
        attackTelegraphProgress: 0.3,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 100, progress: 0.3 }],
      }),
      'combat',
    );
    expect(spyFanLock).toHaveBeenCalledTimes(0);

    fakeCtx.currentTime += 0.2;
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'fan_barrage',
        attackTelegraphProgress: 0.62,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 100, progress: 0.62 }],
      }),
      'combat',
    );
    fakeCtx.currentTime += 0.1;
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'fan_barrage',
        attackTelegraphProgress: 0.85,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 100, progress: 0.85 }],
      }),
      'combat',
    );
    expect(spyFanLock).toHaveBeenCalledTimes(1);

    // Wave 1 fires -> attackKind becomes 'none', Wave 2 aimLines remain active
    fakeCtx.currentTime += 0.1;
    audio.handleBossState(
      makeBossSnap({
        attackKind: 'none',
        attackTelegraphProgress: 0,
        aimLines: [{ x1: 0, y1: 0, x2: 100, y2: 100, progress: 0.1 }],
      }),
      'combat',
    );
    expect(spyFanWhip).toHaveBeenCalledTimes(1);
    expect(spyFanWhip).toHaveBeenLastCalledWith(false);

    // Wave 2 fires -> aimLines drop to 0
    fakeCtx.currentTime += 0.24;
    audio.handleBossState(makeBossSnap({ attackKind: 'none', aimLines: [] }), 'combat');
    expect(spyFanWhip).toHaveBeenCalledTimes(2);
    expect(spyFanWhip).toHaveBeenLastCalledWith(true);

    // 3) Verdict windup start + dedicated boss_verdict_ring slam (NOT playHeavyBlast)
    fakeCtx.currentTime += 1;
    audio.handleBossState(makeBossSnap({ attackKind: 'ink_verdict_ring', attackTelegraphProgress: 0.1 }), 'combat');
    fakeCtx.currentTime += 0.2;
    audio.handleBossState(makeBossSnap({ attackKind: 'ink_verdict_ring', attackTelegraphProgress: 0.6 }), 'combat');
    expect(spyVerdictWindup).toHaveBeenCalledTimes(1);

    fakeCtx.currentTime += 0.5;
    audio.handleBossState(makeBossSnap({ attackKind: 'none' }), 'combat');
    audio.handleShockwaves([
      { id: 9001, kind: 'boss_verdict_ring', x: 500, y: 400, radius: 205, timer: 0.48, duration: 0.48 },
    ]);
    expect(spyVerdictSlam).toHaveBeenCalledTimes(1);
    expect(spyHeavyBlast).toHaveBeenCalledTimes(0);

    // 4) Summon minions completion plays eerie chant once & suppresses redundant Paper Judge gong_pulse;
    //    normal-night Watchman gong_pulse still triggers playWatchmanGong() cleanly!
    fakeCtx.currentTime += 1;
    audio.handleBossState(makeBossSnap({ attackKind: 'summon_minions', attackTelegraphProgress: 0.5 }), 'combat');
    fakeCtx.currentTime += 0.3;
    audio.handleBossState(makeBossSnap({ attackKind: 'none' }), 'combat');
    audio.handleShockwaves([
      { id: 9002, kind: 'gong_pulse', x: 500, y: 400, radius: 130, timer: 0.42, duration: 0.42 },
    ]);
    expect(spySummonChant).toHaveBeenCalledTimes(1);
    expect(spyWatchmanGong).toHaveBeenCalledTimes(0);

    // Normal-night gong_pulse (without Boss summon) still triggers playWatchmanGong()
    fakeCtx.currentTime += 1;
    audio.handleBossState(null, 'combat');
    audio.handleShockwaves([
      { id: 9003, kind: 'gong_pulse', x: 300, y: 300, radius: 240, timer: 0.4, duration: 0.4 },
    ]);
    expect(spyWatchmanGong).toHaveBeenCalledTimes(1);

    // Same-frame Paper Judge summon (r=130) + real Watchman gong (r=240): suppresses r=130 ONLY without swallowing real Watchman gong
    fakeCtx.currentTime += 1;
    audio.handleBossState(makeBossSnap({ attackKind: 'summon_minions', attackTelegraphProgress: 0.6 }), 'combat');
    fakeCtx.currentTime += 0.3;
    audio.handleBossState(makeBossSnap({ attackKind: 'none' }), 'combat');
    audio.handleShockwaves([
      { id: 9004, kind: 'gong_pulse', x: 500, y: 400, radius: 130, timer: 0.42, duration: 0.42 },
      { id: 9005, kind: 'gong_pulse', x: 240, y: 260, radius: 240, timer: 0.4, duration: 0.4 },
    ]);
    expect(spySummonChant).toHaveBeenCalledTimes(2);
    expect(spyWatchmanGong).toHaveBeenCalledTimes(2);

    // 5) resetTransient() cleanly resets all trackers so a fresh run triggers entrance again
    fakeCtx.currentTime += 1;
    audio.resetTransient();
    audio.handleBossState(makeBossSnap(), 'combat');
    expect(spyEntrance).toHaveBeenCalledTimes(2);

    audio.destroy();
  });
});

describe('Night 7 Paper Judge Core Feel & 「收笔露绽」 Counter-Attack Window (Commit B)', () => {
  it('opens 0.90s stationary expose window after P1 fan_barrage, ink_verdict_ring, and P2 Wave 2 (never between P2 Wave 1 & Wave 2), pauses on freeze, and amplifies damage by 1.20x without breaking caps/phase lock', () => {
    expect(PAPER_JUDGE_EXPOSE_DURATION_SEC).toBeCloseTo(0.9, 5);
    expect(PAPER_JUDGE_EXPOSE_DAMAGE_MULT).toBeCloseTo(1.2, 5);

    // --- 1) Phase 1: fan_barrage -> expose(0.90s, rooted), summon_minions -> NO expose, ink_verdict_ring -> expose(0.90s) ---
    const simP1 = new CombatSim({
      seed: 'boss-n7-commit-b-p1-expose',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP1.events.drain();
    const p1 = simP1.getSnapshot().player;
    const bossP1 = simP1.spawnBoss(PAPER_JUDGE_ID, p1.x + 360, p1.y);

    let sawFanExpose = false;
    let sawExposeStationary = false;
    let sawSummonNoExpose = false;
    let sawVerdictExpose = false;
    let sawExposeAmp120 = false;
    let sawExposeFreezePause = false;

    for (let t = 0; t < 780; t++) {
      const prevAttack = simP1.getSnapshot().boss?.attackKind ?? 'none';
      simP1.step(IDLE);
      simP1.events.drain();
      const snap = simP1.getSnapshot();
      const bSnap = snap.boss!;

      if (prevAttack === 'fan_barrage' && bSnap.attackKind === 'none') {
        expect(bSnap.exposeTimer).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 4);
        expect(bSnap.exposeDuration).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 4);
        sawFanExpose = true;

        // Verify Boss stays strictly stationary during expose window even though player is > 230px away
        const x0 = bossP1.x;
        const y0 = bossP1.y;
        simP1.step(IDLE);
        simP1.events.drain();
        expect(bossP1.x).toBeCloseTo(x0, 5);
        expect(bossP1.y).toBeCloseTo(y0, 5);
        sawExposeStationary = true;

        // Verify freeze pauses exposeTimer cleanly
        const expBeforeFreeze = simP1.getSnapshot().boss!.exposeTimer!;
        bossP1.frozenTimer = 0.25;
        simP1.step(IDLE);
        simP1.events.drain();
        expect(simP1.getSnapshot().boss!.exposeTimer).toBeCloseTo(expBeforeFreeze, 5);
        bossP1.frozenTimer = 0;
        sawExposeFreezePause = true;

        // Verify 1.20x damage amplification during expose window (1000 raw -> 1200 actual)
        const hpBefore = bossP1.hp;
        simP1.spawnProjectile({
          owner: 'player',
          weaponId: 'ink_bolt',
          x: bossP1.x,
          y: bossP1.y,
          vx: 0,
          vy: 0,
          radius: 12,
          damage: 1000,
          pierceLeft: 0,
          bouncesLeft: 0,
          lifetime: 0.5,
          maxLifetime: 0.5,
          knockback: 0,
          critChance: 0,
          critMult: 1,
        });
        simP1.step(IDLE);
        simP1.events.drain();
        expect(hpBefore - bossP1.hp).toBe(1200);
        sawExposeAmp120 = true;
      }

      if (prevAttack === 'summon_minions' && bSnap.attackKind === 'none') {
        expect(bSnap.exposeTimer ?? 0).toBe(0);
        sawSummonNoExpose = true;
      }

      if (prevAttack === 'ink_verdict_ring' && bSnap.attackKind === 'none') {
        expect(bSnap.exposeTimer).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 4);
        sawVerdictExpose = true;
        break;
      }
    }

    expect(sawFanExpose).toBe(true);
    expect(sawExposeStationary).toBe(true);
    expect(sawExposeFreezePause).toBe(true);
    expect(sawExposeAmp120).toBe(true);
    expect(sawSummonNoExpose).toBe(true);
    expect(sawVerdictExpose).toBe(true);

    // --- 2) Phase 2: fan_barrage opens expose ONLY after Wave 2 (NEVER between Wave 1 & Wave 2);
    //        35% cap & 50% Phase 2 lock clear exposeTimer immediately on transition ---
    const simP2 = new CombatSim({
      seed: 'boss-n7-commit-b-p2-expose',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    simP2.events.drain();
    const p2 = simP2.getSnapshot().player;
    const bossP2 = simP2.spawnBoss(PAPER_JUDGE_ID, p2.x, p2.y - 260);

    // Wait until P1 fan_barrage opens expose, then slam Boss with 2 huge hits -> verifies 35% cap (4725) & 50% lock clears expose!
    for (let t = 0; t < 160; t++) {
      simP2.step(IDLE);
      simP2.events.drain();
      if ((simP2.getSnapshot().boss?.exposeTimer ?? 0) > 0) break;
    }
    expect(simP2.getSnapshot().boss!.exposeTimer).toBeGreaterThan(0);

    const hpFull = bossP2.hp;
    const singleHitCap = Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC);
    const phase2Floor = Math.ceil(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_PHASE2_HP_FRAC);
    simP2.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: bossP2.x,
      y: bossP2.y,
      vx: 0,
      vy: 0,
      radius: 12,
      damage: 10_000,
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
    // Even with 1.20x expose amp, single hit is STILL capped strictly at 35% (4725)!
    expect(hpFull - bossP2.hp).toBe(singleHitCap);

    // Second hit while still exposed triggers Phase 2 lock at 6750 AND zeroes exposeTimer immediately!
    expect(simP2.getSnapshot().boss!.exposeTimer).toBeGreaterThan(0);
    simP2.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: bossP2.x,
      y: bossP2.y,
      vx: 0,
      vy: 0,
      radius: 12,
      damage: 10_000,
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
    expect(bossP2.hp).toBe(phase2Floor);
    expect(simP2.getSnapshot().boss!.phase).toBe(2);
    expect(simP2.getSnapshot().boss!.phaseTransitionTimer).toBeGreaterThan(0);
    expect(simP2.getSnapshot().boss!.exposeTimer ?? 0).toBe(0);

    // Step through Phase 2 transition + Phase 2 fan_barrage Wave 1 -> verify expose stays 0 until Wave 2 finishes!
    let sawP2Wave1ZeroExpose = false;
    let sawP2Wave2OpensExpose = false;
    for (let t = 0; t < 240; t++) {
      const prevSnap = simP2.getSnapshot().boss!;
      const prevAttackKind = prevSnap.attackKind;
      // Capture aimLines length BEFORE step() since aimLines is mutated in place (zero-GC!)
      const prevAimLen = prevSnap.aimLines.length;
      simP2.step(IDLE);
      simP2.events.drain();
      const curSnap = simP2.getSnapshot().boss!;

      if (prevAttackKind === 'fan_barrage' && curSnap.attackKind === 'none') {
        expect(curSnap.aimLines).toHaveLength(9);
        expect(curSnap.exposeTimer ?? 0).toBe(0);
        sawP2Wave1ZeroExpose = true;
      }

      if (
        prevAttackKind === 'none' &&
        prevAimLen === 9 &&
        curSnap.aimLines.length === 0
      ) {
        expect(curSnap.exposeTimer).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 4);
        sawP2Wave2OpensExpose = true;
        break;
      }
    }
    expect(sawP2Wave1ZeroExpose).toBe(true);
    expect(sawP2Wave2OpensExpose).toBe(true);

    // reset() and startNextNight() clear exposeTimer cleanly
    simP2.reset();
    expect(simP2.getSnapshot().boss).toBeNull();
  });

  it('roots Paper Judge during ink_verdict_ring windup, spares players at verdictR + 0.7*playerRadius, and clamps/mirrors summon_minions inside walls >= 72px from player', () => {
    // --- 1) ink_verdict_ring: rooted during windup & 0 damage at verdictR + player.radius * 0.7 ---
    const simV = new CombatSim({
      seed: 'boss-n7-commit-b-verdict-fair',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 5000, dodge: 0 },
    });
    simV.events.drain();
    const pv = simV.getSnapshot().player;
    const verdictR = 170;
    // Place Boss so player is at exact verdictR + player.radius * 0.7 (clearly outside the red ring, within old unfair radius!)
    const safeOffset = verdictR + pv.radius * 0.7;
    const bossV = simV.spawnBoss(PAPER_JUDGE_ID, pv.x + safeOffset, pv.y);
    bossV.bossPatternIdx = 2; // ink_verdict_ring next!

    let windupStartX = 0;
    let windupStartY = 0;
    let inVerdictWindup = false;
    let verdictDetonated = false;
    let playerHpBeforeDetonate = 0;

    for (let t = 0; t < 160; t++) {
      const prevKind = simV.getSnapshot().boss?.attackKind ?? 'none';
      if (prevKind === 'ink_verdict_ring') {
        playerHpBeforeDetonate = simV.getSnapshot().player.hp;
      }
      simV.step(IDLE);
      simV.events.drain();
      const snap = simV.getSnapshot();
      const bSnap = snap.boss!;

      if (bSnap.attackKind === 'ink_verdict_ring') {
        if (!inVerdictWindup) {
          inVerdictWindup = true;
          windupStartX = bossV.x;
          windupStartY = bossV.y;
        } else {
          // Completely rooted during ink_verdict_ring windup!
          expect(bossV.x).toBeCloseTo(windupStartX, 5);
          expect(bossV.y).toBeCloseTo(windupStartY, 5);
        }
      }

      if (prevKind === 'ink_verdict_ring' && bSnap.attackKind === 'none') {
        verdictDetonated = true;
        // Player at verdictR + 0.7*playerRadius MUST take 0 verdict damage!
        expect(snap.player.hp).toBe(playerHpBeforeDetonate);
        break;
      }
    }
    expect(inVerdictWindup).toBe(true);
    expect(verdictDetonated).toBe(true);

    // --- 2) summon_minions: strictly inside [wallInset + 28, dim - wallInset - 28] AND >= 72px from player ---
    const simS = new CombatSim({
      seed: 'boss-n7-commit-b-summon-fair',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
    });
    simS.events.drain();
    const arena = simS.getSnapshot().arena;
    // Place Boss near top-left corner wall AND stand player near its summon flank!
    const bossS = simS.spawnBoss(
      PAPER_JUDGE_ID,
      arena.wallInset + PAPER_JUDGE_RADIUS + 8,
      arena.wallInset + PAPER_JUDGE_RADIUS + 8,
    );
    bossS.bossPatternIdx = 1; // summon_minions next!
    // Move player right beside the boss's flank where unguarded minions would spawn point-blank
    const simPlayerRef = (simS as unknown as { player: { x: number; y: number } }).player;
    simPlayerRef.x = bossS.x + 85;
    simPlayerRef.y = bossS.y + 45;

    let summoned = false;
    for (let t = 0; t < 160; t++) {
      const prevKind = simS.getSnapshot().boss?.attackKind ?? 'none';
      const spawnSpy = vi.spyOn(simS, 'spawnEnemy');
      simS.step(IDLE);
      simS.events.drain();
      const snap = simS.getSnapshot();
      if (prevKind === 'summon_minions' && snap.boss?.attackKind === 'none') {
        summoned = true;
        const minWall = arena.wallInset + 28;
        // Verify exact spawn coordinates passed into spawnEnemy BEFORE same-tick separation steps them
        const summonCalls = spawnSpy.mock.calls;
        expect(summonCalls.length).toBeGreaterThanOrEqual(3);
        for (const call of summonCalls) {
          const sx = call[1];
          const sy = call[2];
          expect(sx).toBeGreaterThanOrEqual(minWall);
          expect(sx).toBeLessThanOrEqual(arena.width - minWall);
          expect(sy).toBeGreaterThanOrEqual(minWall);
          expect(sy).toBeLessThanOrEqual(arena.height - minWall);
          expect(Math.hypot(sx - snap.player.x, sy - snap.player.y)).toBeGreaterThanOrEqual(72);
        }
        spawnSpy.mockRestore();
        break;
      }
      spawnSpy.mockRestore();
    }
    expect(summoned).toBe(true);
  });

  it('renders warm-gold expose ring with zero danger-red, single-upload 「收笔露绽 · 易伤+20%」 label, bowed resting brush, and edge-triggers playBossExposeChime()', () => {
    const { scene } = createPaperJudgeStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      hazardGraphics: StubGraphicsRecord;
      bossExposeLabel: StubTextRecord;
      bossBodySprite: { y: number };
      bossBrushSprite: { y: number; rotation: number };
    };

    const sim = new CombatSim({
      seed: 'boss-n7-commit-b-render-audio',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x, p.y - 180);
    const snap = sim.getSnapshot();
    const baseBoss = snap.boss!;

    // Finish entrance timer first
    for (let i = 0; i < 30; i++) {
      renderer.render({ ...snap, enemies: [boss], projectiles: [], hazards: [] }, 1 / 60);
    }
    expect(internal.bossExposeLabel.visible).toBe(false);

    // Render exposed frame -> warm-gold cracked ring with ZERO 0xc8412d, bowed brush, and label text uploaded once!
    const exposeSnap = {
      ...snap,
      enemies: [boss],
      projectiles: [],
      hazards: [],
      boss: {
        ...baseBoss,
        attackKind: 'none' as const,
        attackTelegraphProgress: 0,
        aimLines: [],
        exposeTimer: 0.45,
        exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
      },
    };
    renderer.render(exposeSnap, 1 / 60);
    expect(internal.hazardGraphics.strokeColors.length).toBeGreaterThan(10);
    expect(internal.hazardGraphics.strokeColors).not.toContain(0xc8412d);
    expect(internal.hazardGraphics.fillColors).not.toContain(0xc8412d);
    expect(internal.hazardGraphics.strokeColors).toContain(0xfff3d6);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.text).toBe('「收笔露绽 · 易伤+20%」');
    expect(internal.bossExposeLabel.uploadCount).toBe(1);
    expect(internal.bossBrushSprite.y).toBeGreaterThan(internal.bossBodySprite.y + 15);
    expect(internal.bossBrushSprite.rotation).toBeGreaterThan(0.5);

    // Second exposed frame does NOT re-upload label text (dirty-check!)
    renderer.render(
      { ...exposeSnap, boss: { ...exposeSnap.boss, exposeTimer: 0.2 } },
      1 / 60,
    );
    expect(internal.bossExposeLabel.uploadCount).toBe(1);

    // Off-screen Paper Judge hides expose label cleanly (avoids floating conflict with off-screen compass)
    const cam = (scene as unknown as { cameras: { main: { scrollX: number; scrollY: number; width: number; height: number; zoom: number } } }).cameras.main;
    const savedX = boss.x;
    const savedY = boss.y;
    boss.x = cam.scrollX + cam.width + 420;
    boss.y = cam.scrollY + 200;
    renderer.render({ ...exposeSnap, enemies: [boss] }, 1 / 60);
    expect(internal.bossExposeLabel.visible).toBe(false);

    // Near top & bottom edges (including cam.zoom = 1.25): expose label stays strictly inside live [topSafe, bottomSafe]
    cam.zoom = 1.25;
    const invZoom = 1 / cam.zoom;
    const computeSafeBandZ = () => {
      const vt = cam.scrollY + cam.height * 0.5 * (1 - invZoom);
      return {
        viewTopZ: vt,
        topSafeZ: vt + (104 + 54) * invZoom,
        bottomSafeZ: vt + (cam.height - 190) * invZoom,
      };
    };
    const labelHeightZ = 22 * invZoom;

    // Top-edge Boss -> flips below (originY = 0), top edge >= topSafeZ & bottom edge <= bottomSafeZ
    boss.x = cam.scrollX + cam.width * 0.5;
    boss.y = computeSafeBandZ().viewTopZ + 40;
    renderer.render({ ...exposeSnap, enemies: [boss] }, 1 / 60);
    const topBand = computeSafeBandZ();
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.originY).toBe(0);
    expect(internal.bossExposeLabel.y).toBeGreaterThanOrEqual(topBand.topSafeZ - 0.1);
    expect(internal.bossExposeLabel.y + labelHeightZ).toBeLessThanOrEqual(topBand.bottomSafeZ + 0.1);

    // Bottom-edge Boss -> stays above (originY = 1), top edge >= topSafeZ & bottom edge <= bottomSafeZ
    boss.y = computeSafeBandZ().viewTopZ + cam.height * invZoom - 30;
    renderer.render({ ...exposeSnap, enemies: [boss] }, 1 / 60);
    const botBand = computeSafeBandZ();
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.originY).toBe(1);
    expect(internal.bossExposeLabel.y - labelHeightZ).toBeGreaterThanOrEqual(botBand.topSafeZ - 0.1);
    expect(internal.bossExposeLabel.y).toBeLessThanOrEqual(botBand.bottomSafeZ + 0.1);

    // Restore zoom & Boss position
    cam.zoom = 1;
    boss.x = savedX;
    boss.y = savedY;

    // Expose ends -> label hides cleanly
    renderer.render(
      { ...exposeSnap, boss: { ...exposeSnap.boss, exposeTimer: 0 } },
      1 / 60,
    );
    expect(internal.bossExposeLabel.visible).toBe(false);

    // Teardown safety
    renderer.resetTransientVfx(p.x, p.y);
    expect(internal.bossExposeLabel.visible).toBe(false);
    renderer.destroy();

    // SynthAudio playBossExposeChime rising-edge verification + resetTransient() cleanup
    const audio = new SynthAudio();
    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 30,
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({ type: 'lowpass', Q: makeParam(), frequency: makeParam(), connect() {} }),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
      createOscillator: () => ({ type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} }),
    };
    const audioInt = audio as unknown as { ctx: unknown; masterGain: unknown; noiseBuffer: unknown };
    audioInt.ctx = fakeCtx;
    audioInt.masterGain = { gain: makeParam(), connect() {} };
    audioInt.noiseBuffer = { getChannelData: () => new Float32Array(64) };

    const spyExpose = vi.spyOn(audio, 'playBossExposeChime');
    const mkBoss = (exposeTimer: number): BossStateSnapshot => ({
      enemyId: 777,
      bossId: 'paper_judge',
      nameZh: '纸面判官',
      hp: 9000,
      maxHp: 13500,
      phase: 1,
      maxPhases: 2,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      exposeTimer,
      exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
    });

    audio.handleBossState(mkBoss(0), 'combat');
    expect(spyExpose).toHaveBeenCalledTimes(0);

    // Rising edge 0 -> 0.65 triggers ONCE
    fakeCtx.currentTime += 0.5;
    audio.handleBossState(mkBoss(0.65), 'combat');
    fakeCtx.currentTime += 0.3;
    audio.handleBossState(mkBoss(0.35), 'combat');
    expect(spyExpose).toHaveBeenCalledTimes(1);

    // Dropping to 0 then opening a new window triggers again
    fakeCtx.currentTime += 0.4;
    audio.handleBossState(mkBoss(0), 'combat');
    fakeCtx.currentTime += 0.5;
    audio.handleBossState(mkBoss(0.65), 'combat');
    expect(spyExpose).toHaveBeenCalledTimes(2);

    // resetTransient() resets trackedBossExposed cleanly
    fakeCtx.currentTime += 0.5;
    audio.resetTransient();
    audio.handleBossState(mkBoss(0.65), 'combat');
    expect(spyExpose).toHaveBeenCalledTimes(3);

    audio.destroy();
  });

  it('Night 7 Paper Judge impact feel: tiered hitstop, multi-part recoil, expose-punish ring/HUD kick, Phase-2 Beat-2 tablet slam & verdict trauma', () => {
    const { scene } = createPaperJudgeStubScene(1280, 720);
    const sim = new CombatSim({
      seed: 'n7-impact-feel',
      night: 7,
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
    });
    const bossEntity = sim.spawnBoss(PAPER_JUDGE_ID);
    const renderer = new ArenaRenderer(scene, sim.arena);
    const dt = 1 / 60;
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);
    renderer.render(sim.getSnapshot(), dt, [], null);

    const internal = renderer as unknown as {
      hitstopTimer: number;
      trauma: number;
      bossHitRecoilTimer: number;
      bossHitRecoilStrength: number;
      bossImpactRingTimer: number;
      bossImpactRingIsExpose: boolean;
      bossPhaseSealRingTimer: number;
      bossHudShakeTimer: number;
      bossHudFlashTimer: number;
      bossHudPhaseBreakFlashTimer: number;
      paperJudgeTransitionSlamTriggered: boolean;
      lastBossTitleStr: string;
      bossBrushSprite: { x: number };
      bossTabletSprite: { x: number };
    };

    const mkBossSnap = (
      overrides: Partial<BossStateSnapshot> = {},
    ): BossStateSnapshot => ({
      ...sim.getSnapshot().boss!,
      ...overrides,
    });

    // 1. Normal weapon chip hit on Boss: zero hitstop spam, subtle recoil only
    renderer.onSimEvents(
      [
        {
          type: 'damage_dealt',
          tick: 1,
          enemyId: bossEntity.id,
          amount: 120,
          crit: false,
          isSpell: false,
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      mkBossSnap({ exposeTimer: 0 }),
    );
    expect(internal.hitstopTimer).toBe(0);
    expect(internal.bossHitRecoilStrength).toBeGreaterThan(0.25);
    expect(internal.bossHitRecoilStrength).toBeLessThan(0.5);

    // 2. Heavy chunk spell hit (>= 12% maxHp): heavy hitstop (>= 0.045s), impact ring & HUD kick
    renderer.onSimEvents(
      [
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: bossEntity.id,
          amount: Math.round(bossEntity.maxHp * 0.16),
          crit: false,
          isSpell: true,
          element: 'ember',
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      mkBossSnap({ exposeTimer: 0 }),
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.045);
    expect(internal.bossImpactRingTimer).toBeGreaterThan(0);
    expect(internal.bossImpactRingIsExpose).toBe(false);
    expect(internal.bossHudShakeTimer).toBeGreaterThan(0);
    expect(internal.bossHudFlashTimer).toBeGreaterThan(0);

    // 3. 「收笔露绽」 expose-window spell punish: forced >= 0.06s hitstop, golden expose ring, HUD accent & outward multi-part whiplash
    internal.hitstopTimer = 0;
    const exposedBoss = mkBossSnap({
      exposeTimer: 0.72,
      exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
    });
    renderer.onSimEvents(
      [
        {
          type: 'damage_dealt',
          tick: 3,
          enemyId: bossEntity.id,
          amount: 2200,
          crit: false,
          isSpell: true,
          element: 'thunder',
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      exposedBoss,
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.06);
    expect(internal.bossImpactRingIsExpose).toBe(true);
    expect(internal.bossHitRecoilStrength).toBeGreaterThanOrEqual(0.85);
    const snapExposed = { ...sim.getSnapshot(), boss: exposedBoss };
    renderer.render(snapExposed, dt, [], null);
    expect(internal.lastBossTitleStr).toContain('露绽易伤');

    // 4. Phase 2 two-beat choreography: Beat-1 phase break + Beat-2 tablet slam (p >= 0.52)
    internal.hitstopTimer = 0;
    internal.trauma = 0;
    internal.bossPhaseSealRingTimer = 0;
    renderer.onSimEvents(
      [{ type: 'boss_phase_changed', tick: 4, bossId: PAPER_JUDGE_ID, phase: 2 }],
      mkBossSnap({ phase: 2, phaseTransitionTimer: 0.8 }),
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.1);
    expect(internal.bossPhaseSealRingTimer).toBeGreaterThan(0);
    expect(internal.bossHudPhaseBreakFlashTimer).toBeGreaterThan(0);

    // Beat 2: tablet lifts (p=0.30 -> not slammed yet) then slams down (p=0.60 -> triggers once!)
    internal.trauma = 0;
    internal.bossPhaseSealRingTimer = 0;
    const snapP2Lift = {
      ...sim.getSnapshot(),
      boss: mkBossSnap({
        phase: 2,
        phaseTransitionTimer: 0.55,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.3,
      }),
    };
    renderer.render(snapP2Lift, dt, [], null);
    expect(internal.paperJudgeTransitionSlamTriggered).toBe(false);

    const snapP2Slam = {
      ...sim.getSnapshot(),
      boss: mkBossSnap({
        phase: 2,
        phaseTransitionTimer: 0.32,
        attackKind: 'phase_transition',
        attackTelegraphProgress: 0.6,
      }),
    };
    renderer.render(snapP2Slam, dt, [], null);
    expect(internal.paperJudgeTransitionSlamTriggered).toBe(true);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.4);
    expect(internal.bossPhaseSealRingTimer).toBeGreaterThan(0);

    // 5. Verdict Ring shockwave triggers courtyard trauma once per shockwave ID & respects shakeScale=0
    internal.trauma = 0;
    const snapVerdict = {
      ...sim.getSnapshot(),
      shockwaves: [
        {
          id: 9001,
          kind: 'boss_verdict_ring' as const,
          x: bossEntity.x,
          y: bossEntity.y,
          radius: 205,
          timer: 0.45,
          duration: 0.48,
        },
      ],
    };
    renderer.render(snapVerdict, dt, [], null);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.32);

    // With shakeScale=0, addTrauma is strictly 0
    internal.trauma = 0;
    renderer.setShakeScale(0);
    const snapVerdict2 = {
      ...snapVerdict,
      shockwaves: [{ ...snapVerdict.shockwaves[0]!, id: 9002 }],
    };
    renderer.render(snapVerdict2, dt, [], null);
    expect(internal.trauma).toBe(0);
    renderer.setShakeScale(1);

    // 6. Paper Judge kill climax: >= 0.11s forced hitstop + golden seal-shatter ring
    internal.hitstopTimer = 0;
    internal.bossPhaseSealRingTimer = 0;
    renderer.onSimEvents(
      [
        {
          type: 'enemy_killed',
          tick: 5,
          enemyId: bossEntity.id,
          kind: PAPER_JUDGE_ID,
          elite: true,
          x: bossEntity.x,
          y: bossEntity.y,
        },
      ],
      mkBossSnap({ hp: 0 }),
    );
    expect(internal.hitstopTimer).toBeGreaterThanOrEqual(0.11);
    expect(internal.bossPhaseSealRingTimer).toBeGreaterThan(0);
  });

  it('Night 7 Paper Judge impact audio: SynthAudio dispatches tiered playBossImpact, Phase-2 Beat-1/Beat-2 cues & defeat finale', () => {
    const audio = new SynthAudio();
    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 50,
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({ type: 'lowpass', Q: makeParam(), frequency: makeParam(), connect() {} }),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
      createOscillator: () => ({ type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} }),
    };
    const audioInt = audio as unknown as { ctx: unknown; masterGain: unknown; noiseBuffer: unknown };
    audioInt.ctx = fakeCtx;
    audioInt.masterGain = { gain: makeParam(), connect() {} };
    audioInt.noiseBuffer = { getChannelData: () => new Float32Array(64) };

    const spyImpact = vi.spyOn(audio, 'playBossImpact');
    const spyPhaseShift = vi.spyOn(audio, 'playBossPaperJudgePhaseShift');
    const spyTabletSlam = vi.spyOn(audio, 'playBossPaperJudgeTabletSlam');
    const spyDefeat = vi.spyOn(audio, 'playBossPaperJudgeDefeat');

    const bossBase: BossStateSnapshot = {
      enemyId: 888,
      bossId: 'paper_judge',
      nameZh: '纸面判官',
      hp: 10000,
      maxHp: 13500,
      phase: 1,
      maxPhases: 2,
      phaseTransitionTimer: 0,
      attackKind: 'none',
      attackTelegraphProgress: 0,
      aimLines: [],
      exposeTimer: 0,
      exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
    };

    // Normal -> Heavy -> Expose impact tiers
    audio.handleEvents(
      [{ type: 'damage_dealt', tick: 1, enemyId: 888, amount: 120, crit: false, isSpell: false, x: 500, y: 500 }],
      undefined,
      bossBase,
    );
    expect(spyImpact).toHaveBeenLastCalledWith('normal');

    fakeCtx.currentTime += 0.2;
    audio.handleEvents(
      [{ type: 'damage_dealt', tick: 2, enemyId: 888, amount: 2200, crit: false, isSpell: true, element: 'ember', x: 500, y: 500 }],
      undefined,
      bossBase,
    );
    expect(spyImpact).toHaveBeenLastCalledWith('heavy');

    fakeCtx.currentTime += 0.2;
    audio.handleEvents(
      [{ type: 'damage_dealt', tick: 3, enemyId: 888, amount: 1800, crit: false, isSpell: true, element: 'frost', x: 500, y: 500 }],
      undefined,
      { ...bossBase, exposeTimer: 0.7 },
    );
    expect(spyImpact).toHaveBeenLastCalledWith('expose');

    // Phase 2 Beat-1 (gavel + paper rip) and Beat-2 (tablet slam at p >= 0.52) each fire once
    fakeCtx.currentTime += 0.5;
    audio.handleBossState(bossBase, 'combat');
    audio.handleBossState(
      { ...bossBase, phase: 2, phaseTransitionTimer: 0.75, attackKind: 'phase_transition', attackTelegraphProgress: 0.1 },
      'combat',
    );
    expect(spyPhaseShift).toHaveBeenCalledTimes(1);
    expect(spyTabletSlam).toHaveBeenCalledTimes(0);

    fakeCtx.currentTime += 0.4;
    audio.handleBossState(
      { ...bossBase, phase: 2, phaseTransitionTimer: 0.35, attackKind: 'phase_transition', attackTelegraphProgress: 0.56 },
      'combat',
    );
    audio.handleBossState(
      { ...bossBase, phase: 2, phaseTransitionTimer: 0.2, attackKind: 'phase_transition', attackTelegraphProgress: 0.75 },
      'combat',
    );
    expect(spyPhaseShift).toHaveBeenCalledTimes(1);
    expect(spyTabletSlam).toHaveBeenCalledTimes(1);

    // Paper Judge defeat finale
    fakeCtx.currentTime += 0.6;
    audio.handleEvents(
      [{ type: 'enemy_killed', tick: 4, enemyId: 888, kind: PAPER_JUDGE_ID, elite: true, x: 500, y: 500 }],
      undefined,
      { ...bossBase, hp: 0 },
    );
    expect(spyDefeat).toHaveBeenCalledTimes(1);

    audio.destroy();
  });
});
