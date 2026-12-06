import { describe, expect, it } from 'vitest';
import {
  type EnemyId,
  type InputFrame,
  type SimEvent,
  type WeaponInstance,
} from '../src/sim/contracts';
import { SeededRng } from '../src/sim/core';
import {
  CombatSim,
  ENEMY_DEFS,
  ENEMY_HP_NIGHT_BASE,
  getEnemyDamageScale,
  getEnemyHpScale,
  getNightWaveSpec,
  INCENSE_SLOW_FACTOR,
  isBossNightNumber,
  PAPER_UMBRELLA_SPEC_BY_TIER,
  pickWaveSpawnBatch,
  TALISMAN_DART_COUNT_BY_TIER,
  WEAPON_DEFS,
} from '../src/sim/combat';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function makeWeapon(
  id: WeaponInstance['id'],
  tier: WeaponInstance['tier'] = 1,
): WeaponInstance {
  return { id, tier, cooldownRemaining: 0 };
}

function stepAndCollect(
  sim: CombatSim,
  ticks: number,
  input: InputFrame = IDLE,
): SimEvent[] {
  const collected: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    sim.step(input);
    collected.push(...sim.events.drain());
  }
  return collected;
}

describe('M1.2 Weapon Merging & All 8 Weapons', () => {
  it('cascades addOrMergeWeapon T1→T4, enforces maxWeaponSlots, and syncs paper_umbrella orbitals', () => {
    const sim = new CombatSim({
      seed: 'm12-weapon-merge',
      startingWeapons: [makeWeapon('brush_edge', 1)],
    });

    // T1 + T1 -> T2
    const r1 = sim.addOrMergeWeapon('brush_edge', 1);
    expect(r1).toEqual({ ok: true, merged: true, tier: 2 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(1);
    expect(sim.getSnapshot().player.weapons[0].tier).toBe(2);

    // Add T1 (occupies slot 2), then T1 -> cascades T1+T1->T2 and T2+T2->T3
    const r2 = sim.addOrMergeWeapon('brush_edge', 1);
    expect(r2).toEqual({ ok: true, merged: false, tier: 1 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(2);

    const r3 = sim.addOrMergeWeapon('brush_edge', 1);
    expect(r3).toEqual({ ok: true, merged: true, tier: 3 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(1);
    expect(sim.getSnapshot().player.weapons[0].tier).toBe(3);

    // T3 + T3 -> T4 cap; adding another T4 occupies slot 2 (does not exceed T4)
    const r4 = sim.addOrMergeWeapon('brush_edge', 3);
    expect(r4).toEqual({ ok: true, merged: true, tier: 4 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(1);
    expect(sim.getSnapshot().player.weapons[0].tier).toBe(4);

    const r5 = sim.addOrMergeWeapon('brush_edge', 4);
    expect(r5).toEqual({ ok: true, merged: false, tier: 4 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(2);

    // Paper umbrella syncs orbital count across tiers (T1=1, T2=2, T4=3)
    const u1 = sim.addOrMergeWeapon('paper_umbrella', 1);
    expect(u1).toEqual({ ok: true, merged: false, tier: 1 });
    expect(sim.getSnapshot().orbitals).toHaveLength(
      PAPER_UMBRELLA_SPEC_BY_TIER[1].count,
    );

    const u2 = sim.addOrMergeWeapon('paper_umbrella', 1);
    expect(u2).toEqual({ ok: true, merged: true, tier: 2 });
    expect(sim.getSnapshot().orbitals).toHaveLength(
      PAPER_UMBRELLA_SPEC_BY_TIER[2].count,
    );

    // Fill remaining 3 slots (total 6/6)
    expect(sim.addOrMergeWeapon('talisman_dart', 1).ok).toBe(true);
    expect(sim.addOrMergeWeapon('ink_bolt', 1).ok).toBe(true);
    expect(sim.addOrMergeWeapon('bronze_bell', 1).ok).toBe(true);
    expect(sim.getSnapshot().player.weapons).toHaveLength(6);

    // Adding a brand new non-matching weapon when full fails cleanly
    const rejected = sim.addOrMergeWeapon('lantern_flame', 1);
    expect(rejected).toEqual({ ok: false, merged: false, tier: 1 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(6);

    // Merging a matching weapon when slots are full still succeeds!
    const fullMerge = sim.addOrMergeWeapon('talisman_dart', 1);
    expect(fullMerge).toEqual({ ok: true, merged: true, tier: 2 });
    expect(sim.getSnapshot().player.weapons).toHaveLength(6);
  });

  it('brush_edge (笔锋) slashes enemies in melee arc with knockback and isSpell=false', () => {
    const sim = new CombatSim({
      seed: 'm12-brush',
      startingWeapons: [makeWeapon('brush_edge', 1)],
      startingStats: { critChance: 0, damagePct: 1.0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const target = sim.spawnEnemy('ink_spirit', p.x + 80, p.y, false);
    target.hp = 200;
    target.maxHp = 200;

    const events = stepAndCollect(sim, 1);
    const fired = events.filter(
      (e) => e.type === 'weapon_fired' && e.weaponId === 'brush_edge',
    );
    const dmg = events.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === target.id,
    );

    expect(fired).toHaveLength(1);
    expect(dmg).toHaveLength(1);
    expect(dmg[0].amount).toBe(WEAPON_DEFS.brush_edge.baseDamage);
    expect(dmg[0].isSpell).toBe(false);
    expect(target.knockVx).toBeGreaterThan(100);
    expect(sim.getSnapshot().slashes.length).toBeGreaterThanOrEqual(1);
  });

  it('talisman_dart (符镖) fires 1/2/3 fan darts at T1/T3/T4 and hits enemies', () => {
    for (const tier of [1, 3, 4] as const) {
      const sim = new CombatSim({
        seed: `m12-dart-t${tier}`,
        startingWeapons: [makeWeapon('talisman_dart', tier)],
        startingStats: { critChance: 0, maxHp: 1000 },
      });
      sim.events.drain();

      const p = sim.getSnapshot().player;
      const target = sim.spawnEnemy('ink_spirit', p.x + 220, p.y, false);
      target.hp = 500;
      target.maxHp = 500;

      sim.step(IDLE);
      const darts = sim
        .getSnapshot()
        .projectiles.filter(
          (pr) => pr.owner === 'player' && pr.weaponId === 'talisman_dart',
        );
      expect(darts).toHaveLength(TALISMAN_DART_COUNT_BY_TIER[tier]);

      const events = stepAndCollect(sim, 25);
      const hits = events.filter(
        (e) => e.type === 'damage_dealt' && e.enemyId === target.id,
      );
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(target.hp).toBeLessThan(500);
    }
  });

  it('lantern_flame (灯火) detonates in ember AoE shockwave and applies ticking burn DoT', () => {
    const sim = new CombatSim({
      seed: 'm12-lantern-flame',
      startingWeapons: [makeWeapon('lantern_flame', 1)],
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x + 150, p.y + 24, false);
    e1.hp = 500;
    e1.maxHp = 500;
    e2.hp = 500;
    e2.maxHp = 500;

    let sawBlastShockwave = false;
    let detonationTick = -1;
    for (let t = 0; t < 40; t++) {
      sim.step(IDLE);
      if (
        sim
          .getSnapshot()
          .shockwaves.some((sw) => sw.kind === 'ember_blast')
      ) {
        sawBlastShockwave = true;
        detonationTick = t;
        break;
      }
    }

    expect(sawBlastShockwave).toBe(true);
    expect(detonationTick).toBeGreaterThanOrEqual(0);
    // Both clustered targets took AoE explosion damage and caught fire
    expect(e1.hp).toBeLessThan(500);
    expect(e2.hp).toBeLessThan(500);
    expect(e1.burnTimer).toBeGreaterThan(2.0);
    expect(e2.burnTimer).toBeGreaterThan(2.0);

    // Prevent a second shot so we isolate burn DoT ticks cleanly
    sim.getSnapshot().player.weapons[0].cooldownRemaining = 99;
    sim.events.drain();
    const hpAfterBlast = e1.hp;

    // Burn ticks every 0.25s; stepping 70 ticks (> 1.15s) guarantees >= 2 burn ticks
    const dotEvents = stepAndCollect(sim, 70);
    const burnHits = dotEvents.filter(
      (e) =>
        e.type === 'damage_dealt' &&
        e.enemyId === e1.id &&
        e.element === 'ember',
    );
    expect(burnHits.length).toBeGreaterThanOrEqual(2);
    expect(e1.hp).toBeLessThan(hpAfterBlast);
  });

  it('ink_bolt (墨弹) pierces through multiple aligned enemies in a single shot', () => {
    const sim = new CombatSim({
      seed: 'm12-ink-bolt',
      startingWeapons: [makeWeapon('ink_bolt', 1)], // T1 pierceLeft = 3 -> hits up to 4 targets
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const line = [90, 145, 200, 255].map((dx) => {
      const e = sim.spawnEnemy('ink_spirit', p.x + dx, p.y, false);
      e.hp = 500;
      e.maxHp = 500;
      e.speed = 0; // Keep targets aligned so single bolt travels through all 4
      return e;
    });

    // Tick 1 fires 1 bolt; freeze weapon cooldown afterward so ONLY 1 bolt exists
    sim.step(IDLE);
    sim.getSnapshot().player.weapons[0].cooldownRemaining = 99;

    const events = stepAndCollect(sim, 30);
    const hitEnemyIds = new Set(
      events
        .filter((e) => e.type === 'damage_dealt')
        .map((e) => (e.type === 'damage_dealt' ? e.enemyId : -1)),
    );

    const piercedCount = line.filter((e) => hitEnemyIds.has(e.id)).length;
    expect(piercedCount).toBeGreaterThanOrEqual(3);
  });

  it('bronze_bell (铜铃) emits 360° knockback shockwave hitting enemies on opposite sides', () => {
    const sim = new CombatSim({
      seed: 'm12-bronze-bell',
      startingWeapons: [makeWeapon('bronze_bell', 1)],
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const east = sim.spawnEnemy('ink_spirit', p.x + 110, p.y, false);
    const west = sim.spawnEnemy('ink_spirit', p.x - 110, p.y, false);
    east.hp = 300;
    west.hp = 300;

    const events = stepAndCollect(sim, 1);
    expect(
      events.some(
        (e) => e.type === 'weapon_fired' && e.weaponId === 'bronze_bell',
      ),
    ).toBe(true);
    expect(
      sim.getSnapshot().shockwaves.some((sw) => sw.kind === 'bronze_bell'),
    ).toBe(true);
    expect(east.hp).toBe(300 - WEAPON_DEFS.bronze_bell.baseDamage);
    expect(west.hp).toBe(300 - WEAPON_DEFS.bronze_bell.baseDamage);
    expect(east.knockVx).toBeGreaterThan(250);
    expect(west.knockVx).toBeLessThan(-250);
  });

  it('paper_umbrella (纸伞) deals orbital contact damage AND parries/reflects enemy bullets into player counter-shots', () => {
    const sim = new CombatSim({
      seed: 'm12-paper-umbrella',
      startingWeapons: [makeWeapon('paper_umbrella', 1)],
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const orb0 = sim.getSnapshot().orbitals[0];
    expect(orb0).toBeDefined();

    // 1) Orbital contact damage on an enemy standing on its orbit ring
    const orbTarget = sim.spawnEnemy('ink_spirit', p.x + 78, p.y, false);
    orbTarget.hp = 400;
    orbTarget.maxHp = 400;
    orbTarget.speed = 0;

    const orbitEvents = stepAndCollect(sim, 30);
    const contactHits = orbitEvents.filter(
      (e) => e.type === 'damage_dealt' && e.enemyId === orbTarget.id,
    );
    expect(contactHits.length).toBeGreaterThanOrEqual(1);
    expect(orbTarget.hp).toBeLessThan(400);

    // Move contact target far away so reflected bullet cleanly aims at sniper
    orbTarget.hp = 0;
    sim.step(IDLE);
    sim.events.drain();

    // 2) Signature parry & reflection of incoming enemy projectile
    const sniper = sim.spawnEnemy('paper_kite', p.x + 260, p.y, {
      aiTimerOverride: 99,
    });
    sniper.hp = 300;
    sniper.maxHp = 300;
    sniper.speed = 0;

    // Predict umbrella position after 1 tick of angular rotation so enemy bullet overlaps parry radius cleanly
    const orbNow = sim.getSnapshot().orbitals[0];
    const nextAngle = orbNow.angle + orbNow.angularSpeed * (1 / 60);
    const orbNextX = p.x + Math.cos(nextAngle) * orbNow.orbitRadius;
    const orbNextY = p.y + Math.sin(nextAngle) * orbNow.orbitRadius;

    const incoming = sim.spawnProjectile({
      owner: 'enemy',
      x: orbNextX,
      y: orbNextY,
      vx: -260,
      vy: 0,
      radius: 7,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 2.0,
      maxLifetime: 2.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    const parryEvents = stepAndCollect(sim, 1);
    expect(incoming.owner).toBe('player');
    expect(incoming.reflected).toBe(true);
    expect(incoming.weaponId).toBe('paper_umbrella');
    expect(Math.hypot(incoming.vx, incoming.vy)).toBeGreaterThanOrEqual(380);
    expect(incoming.damage).toBeGreaterThanOrEqual(14);
    expect(
      parryEvents.some(
        (e) => e.type === 'weapon_fired' && e.weaponId === 'paper_umbrella',
      ),
    ).toBe(true);

    // Reflected shot homes onto sniper and deals high counter damage
    const followEvents = stepAndCollect(sim, 50);
    const sniperHits = followEvents.filter(
      (e) => e.type === 'damage_dealt' && e.enemyId === sniper.id,
    );
    expect(sniperHits.length).toBeGreaterThanOrEqual(1);
    expect(sniper.hp).toBeLessThan(300);
  });

  it('abacus_bead (算盘珠) ricochets across multiple non-collinear enemies', () => {
    const sim = new CombatSim({
      seed: 'm12-abacus-bead',
      startingWeapons: [makeWeapon('abacus_bead', 1)], // T1 = 3 bounces (up to 4 hits)
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const coords: Array<[number, number]> = [
      [p.x + 95, p.y],
      [p.x + 150, p.y - 95],
      [p.x + 225, p.y + 15],
      [p.x + 285, p.y - 85],
    ];
    const targets = coords.map(([x, y]) => {
      const e = sim.spawnEnemy('ink_spirit', x, y, false);
      e.hp = 500;
      e.maxHp = 500;
      e.speed = 0;
      return e;
    });

    // Fire exactly one bead, then lock cooldown so only this single bead bounces
    sim.step(IDLE);
    sim.getSnapshot().player.weapons[0].cooldownRemaining = 99;

    const events = stepAndCollect(sim, 60);
    const hitIds = new Set(
      events
        .filter((e) => e.type === 'damage_dealt')
        .map((e) => (e.type === 'damage_dealt' ? e.enemyId : -1)),
    );
    const distinctHit = targets.filter((t) => hitIds.has(t.id)).length;
    expect(distinctHit).toBeGreaterThanOrEqual(3);
  });

  it('incense_burner (香炉) deploys smoke hazard that slows enemies (35%) and ticks ember damage', () => {
    const sim = new CombatSim({
      seed: 'm12-incense-burner',
      startingWeapons: [makeWeapon('incense_burner', 1)],
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const target = sim.spawnEnemy('ink_spirit', p.x + 140, p.y, false);
    target.hp = 500;
    target.maxHp = 500;
    target.speed = 0; // Keep inside smoke zone to observe repeated ticks

    // Tick 1 drops hazard & triggers immediate initial damage tick + slow
    const tick1Events = stepAndCollect(sim, 1);
    expect(
      sim.getSnapshot().hazards.some((h) => h.kind === 'incense_smoke'),
    ).toBe(true);
    expect(target.slowTimer).toBeGreaterThan(0);
    expect(target.slowFactor).toBeCloseTo(INCENSE_SLOW_FACTOR, 5);

    // Freeze weapon cooldown and step 75 ticks (1.25s -> 3 more ticks @ 0.4s interval)
    sim.getSnapshot().player.weapons[0].cooldownRemaining = 99;
    const moreEvents = stepAndCollect(sim, 75);
    const allSmokeHits = [...tick1Events, ...moreEvents].filter(
      (e) =>
        e.type === 'damage_dealt' &&
        e.enemyId === target.id &&
        e.element === 'ember',
    );
    expect(allSmokeHits.length).toBeGreaterThanOrEqual(3);
    expect(target.hp).toBe(500 - allSmokeHits.length * WEAPON_DEFS.incense_burner.baseDamage);
  });
});

describe('M1.2 All 8 Enemies Tactical AI & Mechanics', () => {
  it('paper_kite (纸鸢) telegraphs then fires an enemy vermilion projectile that damages the player', () => {
    const sim = new CombatSim({
      seed: 'm12-paper-kite',
      startingWeapons: [],
      startingStats: { maxHp: 200, dodge: 0, armor: 0 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const kite = sim.spawnEnemy('paper_kite', p.x + 280, p.y, {
      aiTimerOverride: 0.02,
    });

    let sawTelegraph = false;
    let sawEnemyProjectile = false;
    let sawPlayerHit = false;
    for (let t = 0; t < 150; t++) {
      sim.step(IDLE);
      if (kite.aiState === 'telegraph') sawTelegraph = true;
      if (sim.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')) {
        sawEnemyProjectile = true;
      }
      const evs = sim.events.drain();
      if (evs.some((e) => e.type === 'player_damaged')) {
        sawPlayerHit = true;
        break;
      }
    }

    expect(sawTelegraph).toBe(true);
    expect(sawEnemyProjectile).toBe(true);
    expect(sawPlayerHit).toBe(true);
    expect(sim.getSnapshot().player.hp).toBeLessThan(200);
  });

  it('lantern_ghost (灯笼鬼) enters 0.75s fuse detonation and early kill cleanly aborts the explosion', () => {
    // Case A: Uninterrupted fuse detonates lantern_blast, hurts player, self-destructs with 0 kill credit
    const simDetonate = new CombatSim({
      seed: 'm12-lantern-detonate',
      startingWeapons: [],
      startingStats: { maxHp: 200, dodge: 0, armor: 0 },
    });
    simDetonate.events.drain();

    const p1 = simDetonate.getSnapshot().player;
    const ghostA = simDetonate.spawnEnemy('lantern_ghost', p1.x + 82, p1.y);

    let sawFuse = false;
    let sawBlast = false;
    for (let t = 0; t < 60; t++) {
      simDetonate.step(IDLE);
      if (ghostA.aiState === 'fuse') {
        sawFuse = true;
        expect(ghostA.telegraphRadius).toBeGreaterThan(80);
      }
      if (
        simDetonate
          .getSnapshot()
          .shockwaves.some((sw) => sw.kind === 'lantern_blast')
      ) {
        sawBlast = true;
        break;
      }
    }

    expect(sawFuse).toBe(true);
    expect(sawBlast).toBe(true);
    expect(simDetonate.getSnapshot().player.hp).toBe(
      200 - Math.round(ENEMY_DEFS.lantern_ghost.baseContactDamage * 2.2),
    );
    expect(simDetonate.getSnapshot().killsThisNight).toBe(0);

    // Case B: Killing lantern_ghost during its fuse aborts explosion (0 player dmg, 1 kill credit)
    const simAbort = new CombatSim({
      seed: 'm12-lantern-abort',
      startingWeapons: [],
      startingStats: { maxHp: 200, dodge: 0, armor: 0, critChance: 0 },
    });
    simAbort.events.drain();

    const p2 = simAbort.getSnapshot().player;
    const ghostB = simAbort.spawnEnemy('lantern_ghost', p2.x + 82, p2.y);

    // Step 5 ticks so it enters 'fuse' cleanly
    stepAndCollect(simAbort, 5);
    expect(ghostB.aiState).toBe('fuse');

    // Equip brush_edge T4 (base 18 * 3.2 = 58 > 28 HP) to kill it immediately before fuse finishes
    simAbort.addOrMergeWeapon('brush_edge', 4);
    stepAndCollect(simAbort, 50);

    expect(simAbort.getSnapshot().killsThisNight).toBeGreaterThanOrEqual(1);
    expect(simAbort.getSnapshot().player.hp).toBe(200);
    expect(
      simAbort
        .getSnapshot()
        .shockwaves.some((sw) => sw.kind === 'lantern_blast'),
    ).toBe(false);

    // Case C (regression): Lethal lantern_ghost detonation ends run in defeat AND leaves zero hp <= 0 entities
    const simLethal = new CombatSim({
      seed: 'm12-lantern-lethal',
      startingWeapons: [],
      startingStats: { maxHp: 20, dodge: 0, armor: 0 },
    });
    simLethal.events.drain();
    const p3 = simLethal.getSnapshot().player;
    simLethal.spawnEnemy('lantern_ghost', p3.x + 82, p3.y);

    for (let t = 0; t < 60; t++) {
      simLethal.step(IDLE);
      if (simLethal.getSnapshot().phase === 'defeat') break;
    }

    const lethalSnap = simLethal.getSnapshot();
    expect(lethalSnap.phase).toBe('defeat');
    expect(lethalSnap.player.hp).toBe(0);
    expect(lethalSnap.enemies.some((e) => e.hp <= 0)).toBe(false);
  });

  it('shadow_umbrella (影伞) blocks 70% of directional frontal hits while taking 100% from rear & AoE', () => {
    // 1) Frontal directional hit (shield faces player at angle PI) -> 30% damage
    const simFront = new CombatSim({
      seed: 'm12-umbrella-front',
      startingWeapons: [makeWeapon('brush_edge', 1)],
      startingStats: { critChance: 0, damagePct: 1.0, maxHp: 1000 },
    });
    simFront.events.drain();
    const pf = simFront.getSnapshot().player;
    const frontUmbrella = simFront.spawnEnemy('shadow_umbrella', pf.x + 85, pf.y, {
      facingAngle: Math.PI, // Directly facing player
    });
    const evFront = stepAndCollect(simFront, 1);
    const dmgFront = evFront.find(
      (e) => e.type === 'damage_dealt' && e.enemyId === frontUmbrella.id,
    );
    expect(dmgFront?.type).toBe('damage_dealt');
    if (dmgFront?.type === 'damage_dealt') {
      expect(dmgFront.amount).toBe(Math.round(WEAPON_DEFS.brush_edge.baseDamage * 0.3));
    }

    // 2) Rear directional hit (umbrella faces AWAY from player at angle 0) -> 100% damage
    const simRear = new CombatSim({
      seed: 'm12-umbrella-rear',
      startingWeapons: [makeWeapon('brush_edge', 1)],
      startingStats: { critChance: 0, damagePct: 1.0, maxHp: 1000 },
    });
    simRear.events.drain();
    const pr = simRear.getSnapshot().player;
    const rearUmbrella = simRear.spawnEnemy('shadow_umbrella', pr.x + 85, pr.y, {
      facingAngle: 0, // Facing away from player
    });
    const evRear = stepAndCollect(simRear, 1);
    const dmgRear = evRear.find(
      (e) => e.type === 'damage_dealt' && e.enemyId === rearUmbrella.id,
    );
    expect(dmgRear?.type).toBe('damage_dealt');
    if (dmgRear?.type === 'damage_dealt') {
      expect(dmgRear.amount).toBe(WEAPON_DEFS.brush_edge.baseDamage);
    }

    // 3) Omnidirectional AoE (bronze_bell) against frontal shield -> bypasses shield (100% damage)
    const simAoe = new CombatSim({
      seed: 'm12-umbrella-aoe',
      startingWeapons: [makeWeapon('bronze_bell', 1)],
      startingStats: { critChance: 0, damagePct: 1.0, maxHp: 1000 },
    });
    simAoe.events.drain();
    const pa = simAoe.getSnapshot().player;
    const aoeUmbrella = simAoe.spawnEnemy('shadow_umbrella', pa.x + 85, pa.y, {
      facingAngle: Math.PI, // Facing player, yet omnidirectional AoE bypasses shield
    });
    const evAoe = stepAndCollect(simAoe, 1);
    const dmgAoe = evAoe.find(
      (e) => e.type === 'damage_dealt' && e.enemyId === aoeUmbrella.id,
    );
    expect(dmgAoe?.type).toBe('damage_dealt');
    if (dmgAoe?.type === 'damage_dealt') {
      expect(dmgAoe.amount).toBe(WEAPON_DEFS.bronze_bell.baseDamage);
    }
  });

  it('crow_flock (群鸦) telegraphs into >2x speed charge dive and spawns in V-formations', () => {
    const sim = new CombatSim({
      seed: 'm12-crow-dive',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const crow = sim.spawnEnemy('crow_flock', p.x + 230, p.y, {
      aiTimerOverride: 0.02,
    });

    let sawTelegraph = false;
    let maxChargeSpeed = 0;
    for (let t = 0; t < 45; t++) {
      sim.step(IDLE);
      if (crow.aiState === 'telegraph') sawTelegraph = true;
      if (crow.aiState === 'charge') {
        maxChargeSpeed = Math.max(maxChargeSpeed, Math.hypot(crow.vx, crow.vy));
      }
    }

    expect(sawTelegraph).toBe(true);
    expect(maxChargeSpeed).toBeGreaterThan(crow.speed * 2.0);

    // Wave director spawns crow_flock as V-formations (3..5 crows)
    const spec = getNightWaveSpec(1);
    const rng = new SeededRng('m12-crow-v-formation');
    let sawFormation = false;
    for (let i = 0; i < 60; i++) {
      const batch = pickWaveSpawnBatch(spec, 0.7, 0, rng);
      if (batch && batch.kind === 'crow_flock') {
        expect(batch.isFormation).toBe(true);
        expect(batch.count).toBeGreaterThanOrEqual(3);
        expect(batch.count).toBeLessThanOrEqual(5);
        sawFormation = true;
        break;
      }
    }
    expect(sawFormation).toBe(true);
  });

  it('inkstone_golem (砚台怪) resists 85% knockback and delivers 135px slam shockwave', () => {
    // 1) Knockback resistance comparison vs ink_spirit
    const simKb = new CombatSim({
      seed: 'm12-golem-kb',
      startingWeapons: [makeWeapon('bronze_bell', 1)],
      startingStats: { critChance: 0, maxHp: 1000 },
    });
    simKb.events.drain();
    const pk = simKb.getSnapshot().player;
    const golemKb = simKb.spawnEnemy('inkstone_golem', pk.x + 100, pk.y, {
      aiTimerOverride: 99,
    });
    const spiritKb = simKb.spawnEnemy('ink_spirit', pk.x - 100, pk.y);
    spiritKb.hp = 500;
    simKb.step(IDLE);

    // Bronze bell applies 420 kb: golem resists 85% (~63 -> decayed once), spirit resists 0% (~420)
    expect(Math.abs(golemKb.knockVx)).toBeLessThan(Math.abs(spiritKb.knockVx) * 0.25);

    // 2) Heavy slam telegraph -> 135px inkstone_slam shockwave damaging player
    const simSlam = new CombatSim({
      seed: 'm12-golem-slam',
      startingWeapons: [],
      startingStats: { maxHp: 200, dodge: 0, armor: 0 },
    });
    simSlam.events.drain();
    const ps = simSlam.getSnapshot().player;
    const golem = simSlam.spawnEnemy('inkstone_golem', ps.x + 115, ps.y, {
      aiTimerOverride: 0.02,
    });

    let sawTelegraph = false;
    let sawSlam = false;
    for (let t = 0; t < 80; t++) {
      simSlam.step(IDLE);
      if (golem.aiState === 'telegraph') {
        sawTelegraph = true;
        expect(golem.telegraphRadius).toBe(135);
      }
      if (
        simSlam
          .getSnapshot()
          .shockwaves.some((sw) => sw.kind === 'inkstone_slam')
      ) {
        sawSlam = true;
        break;
      }
    }

    expect(sawTelegraph).toBe(true);
    expect(sawSlam).toBe(true);
    expect(simSlam.getSnapshot().player.hp).toBe(
      200 - Math.round(ENEMY_DEFS.inkstone_golem.baseContactDamage * 1.5),
    );
  });

  it('talisman_doll (符纸人) splits into 2 normal / 3 elite non-recursive children on death', () => {
    // 1) Normal talisman_doll -> 2 split children; killing children spawns 0 more
    const simNormal = new CombatSim({
      seed: 'm12-doll-normal',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    simNormal.events.drain();
    const pn = simNormal.getSnapshot().player;
    const doll = simNormal.spawnEnemy('talisman_doll', pn.x + 120, pn.y, false);
    doll.hp = 0; // Kill via death processing
    simNormal.step(IDLE);

    const childrenNormal = simNormal
      .getSnapshot()
      .enemies.filter((e) => e.kind === 'talisman_doll' && e.isSplitChild);
    expect(childrenNormal).toHaveLength(2);

    // Kill both children -> no grandchildren!
    for (const c of childrenNormal) c.hp = 0;
    simNormal.step(IDLE);
    expect(
      simNormal.getSnapshot().enemies.filter((e) => e.kind === 'talisman_doll'),
    ).toHaveLength(0);

    // 2) Elite talisman_doll -> 3 split children; killing children spawns 0 more
    const simElite = new CombatSim({
      seed: 'm12-doll-elite',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    simElite.events.drain();
    const pe = simElite.getSnapshot().player;
    const eliteDoll = simElite.spawnEnemy('talisman_doll', pe.x + 120, pe.y, {
      elite: true,
    });
    eliteDoll.hp = 0;
    simElite.step(IDLE);

    const childrenElite = simElite
      .getSnapshot()
      .enemies.filter((e) => e.kind === 'talisman_doll' && e.isSplitChild);
    expect(childrenElite).toHaveLength(3);

    for (const c of childrenElite) c.hp = 0;
    simElite.step(IDLE);
    expect(
      simElite.getSnapshot().enemies.filter((e) => e.kind === 'talisman_doll'),
    ).toHaveLength(0);
  });

  it('night_watchman (更夫) rings 240px gong aura granting nearby allies hasteTimer & +45% speed', () => {
    const sim = new CombatSim({
      seed: 'm12-watchman',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const watchman = sim.spawnEnemy('night_watchman', p.x + 230, p.y, {
      aiTimerOverride: 0.02,
    });
    const nearAlly = sim.spawnEnemy('ink_spirit', p.x + 310, p.y); // 80px from watchman (inside 240px)
    const farAlly = sim.spawnEnemy('ink_spirit', p.x - 320, p.y); // 550px from watchman (outside 240px)

    let sawGong = false;
    for (let t = 0; t < 60; t++) {
      sim.step(IDLE);
      if (sim.getSnapshot().shockwaves.some((sw) => sw.kind === 'gong_pulse')) {
        sawGong = true;
        break;
      }
    }

    expect(sawGong).toBe(true);
    expect(watchman.hasteTimer).toBeGreaterThan(2.0);
    expect(nearAlly.hasteTimer).toBeGreaterThan(2.0);
    expect(farAlly.hasteTimer).toBe(0);

    // Next tick: hasted nearAlly moves ~1.45x faster than unhasted farAlly
    sim.step(IDLE);
    const nearSpeed = Math.hypot(nearAlly.vx, nearAlly.vy);
    const farSpeed = Math.hypot(farAlly.vx, farAlly.vy);
    expect(nearSpeed).toBeGreaterThan(farSpeed * 1.3);
  });
});

describe('M1.2 All 4 Elite Affixes (swift / resilient / splitting / reflecting)', () => {
  it('swift (迅疾) increases movement speed by 1.4x and reduces ability cooldowns by 0.75x', () => {
    const sim = new CombatSim({
      seed: 'm12-affix-swift',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    const p = sim.getSnapshot().player;
    const plain = sim.spawnEnemy('ink_spirit', p.x + 200, p.y, { elite: true });
    const swift = sim.spawnEnemy('ink_spirit', p.x - 200, p.y, {
      elite: true,
      affixes: ['swift'],
    });
    expect(swift.speed).toBeCloseTo(plain.speed * 1.4, 5);

    // Check crow_flock initial cooldown scaling (0.2s * 0.75 = 0.15s)
    const plainCrow = sim.spawnEnemy('crow_flock', p.x + 300, p.y, { elite: true });
    const swiftCrow = sim.spawnEnemy('crow_flock', p.x - 300, p.y, {
      elite: true,
      affixes: ['swift'],
    });
    expect(swiftCrow.aiTimer).toBeCloseTo(plainCrow.aiTimer * 0.75, 5);
  });

  it('resilient (坚韧) grants 1.8x HP, 25% non-crit damage reduction (bypassed by crits), and +0.45 knockback resist', () => {
    const simNonCrit = new CombatSim({
      seed: 'm12-affix-resilient-nocrit',
      startingWeapons: [makeWeapon('brush_edge', 1)],
      startingStats: { critChance: 0, damagePct: 1.0, maxHp: 1000 },
    });
    simNonCrit.events.drain();
    const p1 = simNonCrit.getSnapshot().player;
    const plain = simNonCrit.spawnEnemy('ink_spirit', p1.x + 300, p1.y, {
      elite: true,
    });
    const resilient = simNonCrit.spawnEnemy('ink_spirit', p1.x + 80, p1.y, {
      elite: true,
      affixes: ['resilient'],
    });
    expect(resilient.maxHp).toBe(Math.round(ENEMY_DEFS.ink_spirit.baseHp * 2.4 * 1.8));
    expect(resilient.maxHp).toBeGreaterThan(plain.maxHp * 1.7);

    const evNoCrit = stepAndCollect(simNonCrit, 1);
    const dmgNoCrit = evNoCrit.find(
      (e) => e.type === 'damage_dealt' && e.enemyId === resilient.id,
    );
    expect(dmgNoCrit?.type).toBe('damage_dealt');
    if (dmgNoCrit?.type === 'damage_dealt') {
      expect(dmgNoCrit.crit).toBe(false);
      expect(dmgNoCrit.amount).toBe(Math.round(WEAPON_DEFS.brush_edge.baseDamage * 0.75));
    }
    // Knockback resist +0.45 -> 290 * 0.55 = 159.5 (decayed once) < 200
    expect(resilient.knockVx).toBeLessThan(180);

    // Guaranteed critical hit bypasses resilient's 25% non-crit damage reduction
    const simCrit = new CombatSim({
      seed: 'm12-affix-resilient-crit',
      startingWeapons: [makeWeapon('brush_edge', 1)],
      startingStats: { critChance: 1.0, damagePct: 1.0, maxHp: 1000 },
    });
    simCrit.events.drain();
    const p2 = simCrit.getSnapshot().player;
    const resilientCrit = simCrit.spawnEnemy('ink_spirit', p2.x + 80, p2.y, {
      elite: true,
      affixes: ['resilient'],
    });
    const evCrit = stepAndCollect(simCrit, 1);
    const dmgCrit = evCrit.find(
      (e) => e.type === 'damage_dealt' && e.enemyId === resilientCrit.id,
    );
    expect(dmgCrit?.type).toBe('damage_dealt');
    if (dmgCrit?.type === 'damage_dealt') {
      expect(dmgCrit.crit).toBe(true);
      expect(dmgCrit.amount).toBe(
        Math.round(WEAPON_DEFS.brush_edge.baseDamage * WEAPON_DEFS.brush_edge.critMult),
      );
    }
  });

  it('splitting (分裂) splits an elite into 2 non-recursive isSplitChild copies on death', () => {
    const sim = new CombatSim({
      seed: 'm12-affix-splitting',
      startingWeapons: [],
      startingStats: { maxHp: 1000 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const splitter = sim.spawnEnemy('ink_spirit', p.x + 150, p.y, {
      elite: true,
      affixes: ['splitting'],
    });
    splitter.hp = 0;
    sim.step(IDLE);

    const children = sim
      .getSnapshot()
      .enemies.filter((e) => e.kind === 'ink_spirit' && e.isSplitChild);
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(child.affixes).toEqual([]);
      child.hp = 0;
    }

    sim.step(IDLE);
    expect(
      sim.getSnapshot().enemies.filter((e) => e.isSplitChild),
    ).toHaveLength(0);
  });

  it('reflecting (反噬) counter-fires an enemy projectile on every 3rd non-reflected projectile hit and ignores reflected shots', () => {
    const sim = new CombatSim({
      seed: 'm12-affix-reflecting',
      startingWeapons: [],
      startingStats: { maxHp: 1000, critChance: 0 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const reflector = sim.spawnEnemy('inkstone_golem', p.x + 220, p.y, {
      elite: true,
      affixes: ['reflecting'],
      aiTimerOverride: 99,
    });
    reflector.hp = 1000;
    reflector.maxHp = 1000;
    reflector.speed = 0;

    // 1) A reflected player projectile (e.g. from paper_umbrella) must NOT increment reflectHitCount
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'paper_umbrella',
      reflected: true,
      x: reflector.x - 10,
      y: reflector.y,
      vx: 400,
      vy: 0,
      radius: 7,
      damage: 20,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 1.0,
      maxLifetime: 1.0,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE);
    expect(reflector.reflectHitCount).toBe(0);
    expect(
      sim.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy'),
    ).toHaveLength(0);

    // 2) Fire 3 standard non-reflected player projectiles -> 3rd hit triggers counter bullet!
    for (let i = 0; i < 3; i++) {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'talisman_dart',
        x: reflector.x - 10,
        y: reflector.y,
        vx: 450,
        vy: 0,
        radius: 6,
        damage: 11,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 1.0,
        maxLifetime: 1.0,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
    }
    sim.step(IDLE);

    const counterBullets = sim
      .getSnapshot()
      .projectiles.filter((pr) => pr.owner === 'enemy');
    expect(counterBullets).toHaveLength(1);
    expect(counterBullets[0].vx).toBeLessThan(0); // Headed left toward player
    expect(reflector.reflectHitCount).toBe(0);
    expect(reflector.reflectCooldown).toBeGreaterThan(0);
  });
});

describe('M1.2 20-Night Wave Director & Multi-System Determinism', () => {
  it('scales enemy HP exponentially by 1.38^(night - 1) across Nights 1..20', () => {
    expect(ENEMY_HP_NIGHT_BASE).toBe(1.38);
    for (const night of [1, 5, 7, 14, 20]) {
      const expectedScale = Math.pow(1.38, night - 1);
      expect(getEnemyHpScale(night)).toBeCloseTo(expectedScale, 8);

      const sim = new CombatSim({
        seed: `m12-scale-n${night}`,
        night,
        startingWeapons: [],
      });
      const spirit = sim.spawnEnemy('ink_spirit', 800, 500, false);
      expect(spirit.maxHp).toBe(
        Math.round(ENEMY_DEFS.ink_spirit.baseHp * expectedScale),
      );
    }
  });

  it('progressively unlocks all 10 enemy species by Night 6 and flags Boss Nights 7, 14, 20 with Vanguards', () => {
    const allExpected: EnemyId[] = [
      'ink_spirit',
      'ink_frog',
      'crow_flock',
      'paper_kite',
      'folding_fan',
      'talisman_doll',
      'lantern_ghost',
      'shadow_umbrella',
      'inkstone_golem',
      'night_watchman',
    ];

    const poolAt = (n: number) =>
      new Set(getNightWaveSpec(n).enemyPool.map((e) => e.kind));

    expect(poolAt(1)).toEqual(new Set(['ink_spirit', 'ink_frog', 'crow_flock']));
    expect(poolAt(2).has('paper_kite')).toBe(true);
    expect(poolAt(2).has('folding_fan')).toBe(true);
    expect(poolAt(3).has('talisman_doll')).toBe(true);
    expect(poolAt(3).has('lantern_ghost')).toBe(true);
    expect(poolAt(4).has('shadow_umbrella')).toBe(true);
    expect(getNightWaveSpec(4).eliteChance).toBeGreaterThan(0);
    expect(poolAt(5).has('inkstone_golem')).toBe(true);

    const night6Pool = poolAt(6);
    expect(night6Pool.size).toBe(10);
    for (const id of allExpected) {
      expect(night6Pool.has(id)).toBe(true);
    }

    // Boss nights strictly on 7, 14, 20
    for (let n = 1; n <= 20; n++) {
      const expectedBoss = n === 7 || n === 14 || n === 20;
      expect(isBossNightNumber(n)).toBe(expectedBoss);
      const spec = getNightWaveSpec(n);
      expect(spec.isBossNight).toBe(expectedBoss);
      if (expectedBoss) {
        expect(spec.vanguards.length).toBeGreaterThanOrEqual(1);
      } else {
        expect(spec.vanguards).toHaveLength(0);
      }
    }

    // CombatSim night_started event matches isBossNight flag
    const simN6 = new CombatSim({ seed: 'm12-n6-ev', night: 6 });
    const evN6 = simN6.events.drain().find((e) => e.type === 'night_started');
    expect(evN6?.type === 'night_started' && evN6.isBossNight).toBe(false);

    const simN7 = new CombatSim({ seed: 'm12-n7-ev', night: 7 });
    const evN7 = simN7.events.drain().find((e) => e.type === 'night_started');
    expect(evN7?.type === 'night_started' && evN7.isBossNight).toBe(true);
  });

  it('paces Night 2 in three smooth segments (ink_spirit opening -> paper_kite mid -> 3-crow V-flock) between Night 1 and Night 3', () => {
    const spec1 = getNightWaveSpec(1);
    const spec2 = getNightWaveSpec(2);
    const spec3 = getNightWaveSpec(3);

    // Monotonic cadence bridge: Night 1 (slowest) -> Night 2 -> Night 3 (fastest)
    expect(spec2.spawnIntervalStart).toBeLessThan(spec1.spawnIntervalStart);
    expect(spec2.spawnIntervalStart).toBeGreaterThan(spec3.spawnIntervalStart);
    expect(spec2.spawnIntervalEnd).toBeLessThan(spec1.spawnIntervalEnd);
    expect(spec2.spawnIntervalEnd).toBeGreaterThan(spec3.spawnIntervalEnd);
    expect(spec2.maxActiveEnemies).toBeLessThanOrEqual(96);
    expect(spec2.maxActiveEnemies).toBeGreaterThanOrEqual(72);
    expect(spec2.eliteChance).toBe(0);

    // Early segment (p = 0.10): strictly ink_spirit only so newcomers can safely practice n2_cast
    const rngEarly = new SeededRng('m12-n2-early');
    for (let i = 0; i < 60; i++) {
      const batch = pickWaveSpawnBatch(spec2, 0.1, 0, rngEarly);
      expect(batch).not.toBeNull();
      expect(batch!.kind).toBe('ink_spirit');
      expect(batch!.count).toBe(1);
    }

    // Mid segment (p = 0.26): paper_kite joins, crow_flock still gated out
    const rngMid = new SeededRng('m12-n2-mid');
    const midKinds = new Set<EnemyId>();
    for (let i = 0; i < 120; i++) {
      const batch = pickWaveSpawnBatch(spec2, 0.26, 0, rngMid);
      expect(batch).not.toBeNull();
      midKinds.add(batch!.kind);
      expect(batch!.count).toBeLessThanOrEqual(3);
    }
    expect(midKinds.has('ink_spirit')).toBe(true);
    expect(midKinds.has('paper_kite')).toBe(true);
    expect(midKinds.has('crow_flock')).toBe(false);

    // Late segment (p = 0.65): crow_flock joins in cohesive 3-bird V-formations (never 4 on Night 2)
    const rngLate = new SeededRng('m12-n2-late');
    const lateKinds = new Set<EnemyId>();
    let crowBatches = 0;
    for (let i = 0; i < 160; i++) {
      const batch = pickWaveSpawnBatch(spec2, 0.65, 0, rngLate);
      expect(batch).not.toBeNull();
      lateKinds.add(batch!.kind);
      if (batch!.kind === 'crow_flock') {
        crowBatches += 1;
        expect(batch!.isFormation).toBe(true);
        expect(batch!.count).toBe(3);
      }
    }
    expect(lateKinds).toEqual(
      new Set(['ink_spirit', 'paper_kite', 'ink_frog', 'crow_flock', 'folding_fan']),
    );
    expect(crowBatches).toBeGreaterThan(5);
  });

  it('paces Night 3 in three smooth segments (0–18% opener -> 18–24% crow_flock -> >=24% lantern_ghost) protecting the 10.5s n3_wicks window', () => {
    const spec2 = getNightWaveSpec(2);
    const spec3 = getNightWaveSpec(3);
    const spec4 = getNightWaveSpec(4);

    // Smooth monotonic transition between Night 2 and Night 4
    expect(spec3.maxActiveEnemies).toBe(124);
    expect(spec3.spawnIntervalStart).toBe(0.72);
    expect(spec3.spawnIntervalEnd).toBe(0.26);
    expect(spec3.minPackSize).toBe(2);
    expect(spec3.maxPackSize).toBe(4);
    expect(spec3.eliteChance).toBe(0);
    expect(spec3.spawnIntervalStart).toBeLessThan(spec2.spawnIntervalStart);
    expect(spec3.spawnIntervalStart).toBeGreaterThan(spec4.spawnIntervalStart);
    expect(spec3.spawnIntervalEnd).toBeLessThan(spec2.spawnIntervalEnd);
    expect(spec3.spawnIntervalEnd).toBeGreaterThan(spec4.spawnIntervalEnd);
    expect(spec3.maxActiveEnemies).toBeGreaterThan(spec2.maxActiveEnemies);
    expect(spec3.maxActiveEnemies).toBeLessThan(spec4.maxActiveEnemies);

    // Total enemy pool weights sum strictly to 100 and lantern_ghost gate (0.24) clears the 10.5s n3_wicks window
    const weightSum = spec3.enemyPool.reduce((sum, entry) => sum + entry.weight, 0);
    expect(weightSum).toBe(100);
    expect(0.24 * spec3.durationSec).toBeGreaterThanOrEqual(10.5);

    // Segment 1 (0%–18%): ink_spirit / paper_kite / talisman_doll / ink_frog only (NO crow_flock, NO folding_fan, NO lantern_ghost)
    const rngEarly = new SeededRng('m12-n3-early');
    const earlyKinds = new Set<EnemyId>();
    for (let i = 0; i < 160; i++) {
      const p = i % 2 === 0 ? 0.0 : 0.17;
      const batch = pickWaveSpawnBatch(spec3, p, 0, rngEarly);
      expect(batch).not.toBeNull();
      earlyKinds.add(batch!.kind);
    }
    expect(earlyKinds.has('crow_flock')).toBe(false);
    expect(earlyKinds.has('folding_fan')).toBe(false);
    expect(earlyKinds.has('lantern_ghost')).toBe(false);
    expect(earlyKinds).toEqual(
      new Set(['ink_spirit', 'paper_kite', 'talisman_doll', 'ink_frog']),
    );

    // Segment 2 (18%–24%): crow_flock enters while lantern_ghost stays gated out
    const rngMid = new SeededRng('m12-n3-mid');
    const midKinds = new Set<EnemyId>();
    for (let i = 0; i < 180; i++) {
      const p = i % 2 === 0 ? 0.18 : 0.23;
      const batch = pickWaveSpawnBatch(spec3, p, 0, rngMid);
      expect(batch).not.toBeNull();
      midKinds.add(batch!.kind);
    }
    expect(midKinds.has('crow_flock')).toBe(true);
    expect(midKinds.has('lantern_ghost')).toBe(false);

    // Segment 3 (>= 24%): lantern_ghost joins the full 7-species Night 3 roster
    const rngLate = new SeededRng('m12-n3-late');
    const lateKinds = new Set<EnemyId>();
    for (let i = 0; i < 200; i++) {
      const p = i % 2 === 0 ? 0.24 : 0.65;
      const batch = pickWaveSpawnBatch(spec3, p, 0, rngLate);
      expect(batch).not.toBeNull();
      lateKinds.add(batch!.kind);
    }
    expect(lateKinds.has('lantern_ghost')).toBe(true);
    expect(lateKinds).toEqual(
      new Set([
        'ink_spirit',
        'paper_kite',
        'talisman_doll',
        'ink_frog',
        'crow_flock',
        'folding_fan',
        'lantern_ghost',
      ]),
    );
  });

  it('produces bit-identical state hashes & event streams across two independent complex M1.2 runs', () => {
    const createComplexSim = () => {
      const sim = new CombatSim({
        seed: 'm12-determinism-master',
        night: 6,
        startingStats: { maxHp: 500, critChance: 0.25 },
        startingWeapons: [
          makeWeapon('brush_edge', 2),
          makeWeapon('talisman_dart', 3),
          makeWeapon('lantern_flame', 2),
          makeWeapon('paper_umbrella', 2),
          makeWeapon('abacus_bead', 2),
          makeWeapon('incense_burner', 1),
        ],
      });
      const p = sim.getSnapshot().player;
      sim.spawnEnemy('paper_kite', p.x + 260, p.y - 40, {
        elite: true,
        affixes: ['swift'],
      });
      sim.spawnEnemy('shadow_umbrella', p.x - 180, p.y + 70, {
        elite: true,
        affixes: ['resilient'],
      });
      sim.spawnEnemy('talisman_doll', p.x + 140, p.y + 120, {
        elite: true,
        affixes: ['splitting'],
      });
      sim.spawnEnemy('inkstone_golem', p.x - 160, p.y - 140, {
        elite: true,
        affixes: ['reflecting'],
      });
      sim.spawnEnemy('night_watchman', p.x + 210, p.y + 160);
      sim.spawnEnemy('lantern_ghost', p.x - 120, p.y - 90);
      sim.spawnEnemy('crow_flock', p.x + 190, p.y - 160);
      return sim;
    };

    const simA = createComplexSim();
    const simB = createComplexSim();

    const eventsA: SimEvent[] = simA.events.drain();
    const eventsB: SimEvent[] = simB.events.drain();
    expect(eventsA).toEqual(eventsB);
    expect(simA.getStateHash()).toBe(simB.getStateHash());

    for (let tick = 0; tick < 600; tick++) {
      const phase = Math.floor(tick / 45) % 4;
      const moveX = phase === 0 ? 1 : phase === 2 ? -1 : 0;
      const moveY = phase === 1 ? 1 : phase === 3 ? -1 : 0;
      const dash = tick % 90 === 15;
      const castIndices =
        tick % 120 === 60 && simA.getCardState().hand.length >= 2
          ? [0, 1]
          : undefined;
      const frame: InputFrame = { moveX, moveY, dash, castIndices };

      simA.step(frame);
      simB.step(frame);

      const evA = simA.events.drain();
      const evB = simB.events.drain();
      expect(evA).toEqual(evB);

      if (tick % 60 === 59) {
        expect(simA.getStateHash()).toBe(simB.getStateHash());
      }
    }

    expect(simA.getStateHash()).toBe(simB.getStateHash());
    expect(simA.getSnapshot().killsThisNight).toBe(
      simB.getSnapshot().killsThisNight,
    );
    expect(simA.getSnapshot().player.hp).toBe(simB.getSnapshot().player.hp);
    expect(simA.getSnapshot().inkDrops).toBe(simB.getSnapshot().inkDrops);
  });

  it('smooths the N4–N6 mid-game damage and wave escalation monotonically while keeping N1–N3 baseline and N20 endgame cap intact', () => {
    // 1) N1–N3 baseline strictly preserved; smooth S-ramp across N4–N10; N20 endgame cap = 2.55
    expect(getEnemyDamageScale(1)).toBe(1.0);
    expect(getEnemyDamageScale(2)).toBe(1.22);
    expect(getEnemyDamageScale(3)).toBe(1.42);
    expect(getEnemyDamageScale(4)).toBe(1.48);
    expect(getEnemyDamageScale(5)).toBe(1.54);
    expect(getEnemyDamageScale(6)).toBe(1.62);
    expect(getEnemyDamageScale(10)).toBe(2.02);
    expect(getEnemyDamageScale(20)).toBe(2.55);

    for (let n = 1; n < 20; n++) {
      expect(getEnemyDamageScale(n + 1)).toBeGreaterThanOrEqual(
        getEnemyDamageScale(n),
      );
    }

    // 2) Smooth monotonic N3 < N4 < N5 < N6 < N8 wave pacing & exact weight sums = 100
    const s3 = getNightWaveSpec(3);
    const s4 = getNightWaveSpec(4);
    const s5 = getNightWaveSpec(5);
    const s6 = getNightWaveSpec(6);
    const s8 = getNightWaveSpec(8);

    expect(s3.maxActiveEnemies).toBeLessThan(s4.maxActiveEnemies);
    expect(s4.maxActiveEnemies).toBeLessThan(s5.maxActiveEnemies);
    expect(s5.maxActiveEnemies).toBeLessThan(s6.maxActiveEnemies);
    expect(s6.maxActiveEnemies).toBeLessThan(s8.maxActiveEnemies);

    expect(s3.spawnIntervalStart).toBeGreaterThan(s4.spawnIntervalStart);
    expect(s4.spawnIntervalStart).toBeGreaterThan(s5.spawnIntervalStart);
    expect(s5.spawnIntervalStart).toBeGreaterThan(s6.spawnIntervalStart);
    expect(s6.spawnIntervalStart).toBeGreaterThan(s8.spawnIntervalStart);

    expect(s3.eliteChance).toBeLessThan(s4.eliteChance);
    expect(s4.eliteChance).toBeLessThan(s5.eliteChance);
    expect(s5.eliteChance).toBeLessThan(s6.eliteChance);
    expect(s6.eliteChance).toBeLessThan(s8.eliteChance);

    // Pack size stays 2-4 through Night 5 (deferring 3-5 jump to Night 6)
    expect(s4.minPackSize).toBe(2);
    expect(s4.maxPackSize).toBe(4);
    expect(s5.minPackSize).toBe(2);
    expect(s5.maxPackSize).toBe(4);
    expect(s6.minPackSize).toBe(3);
    expect(s6.maxPackSize).toBe(5);

    // Standard Lamp 1-6 dual-affix elites unlock at Night 9 (1-night post-N7 breather on Night 8);
    // Night 20 Boss escort & Lamp 7+ dualAffixEliteRate (from Night 5) remain intact.
    const s9 = getNightWaveSpec(9);
    const s20 = getNightWaveSpec(20);
    expect(s8.maxAffixes).toBe(1);
    expect(s9.maxAffixes).toBe(2);
    expect(s20.maxAffixes).toBe(2);

    for (const s of [s4, s5, s6]) {
      const weightSum = s.enemyPool.reduce((acc, e) => acc + e.weight, 0);
      expect(weightSum).toBe(100);
    }
  });
});
