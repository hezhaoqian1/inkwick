import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '../src/sim/contracts';
import {
  CombatSim,
  INK_SEA_LORD_EXPOSE_DAMAGE_MULT,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_PHASE2_HP_FRAC,
  INK_SEA_LORD_PHASE3_HP_FRAC,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  INK_SEAL_COLLAPSE_BOUNDARY_R,
  INK_SEAL_COLLAPSE_DAMAGE,
  INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX,
  INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT,
  INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC,
  INK_SEAL_COLLAPSE_ORB_DAMAGE,
  INK_SEAL_COLLAPSE_ORB_RADIUS,
  INK_SEAL_COLLAPSE_ORB_SPEED,
  LAMP10_BOSS_DAMAGE_MULT,
  LAMP10_BOSS_HP_MULT,
  LAMP7_BOSS_DAMAGE_MULT,
  LAMP7_BOSS_HP_MULT,
  LAMP_HIGH_VARIANT_MIN_TIER,
  PAPER_JUDGE_EXPOSE_DAMAGE_MULT,
  PAPER_JUDGE_EXPOSE_DURATION_SEC,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_VERDICT_CROSS_AIM_LINE_LEN,
  PAPER_JUDGE_VERDICT_CROSS_BULLET_DAMAGE,
  PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_DAMAGE,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS,
  PAPER_JUDGE_VERDICT_CROSS_SEAL_RESIDUAL_SEC,
  PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC,
  resolveLampBossModifiers,
  THOUSAND_LANTERNS_CAROUSEL_BULLET_DMG,
  THOUSAND_LANTERNS_CAROUSEL_BULLET_SPEED,
  THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC,
  THOUSAND_LANTERNS_CAROUSEL_LINE_LEN,
  THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT,
  THOUSAND_LANTERNS_ID,
  type EnemyEntity,
} from '../src/sim/combat';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
  type CombatRunModifiers,
  type ReplayInitialSetup,
} from '../src/sim/core';
import { createDefaultMetaSave, createRunSessionSetup } from '../src/sim/meta';
import { buildSimRunnerLampRunModifiers } from '../tools/sim/simRunner';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

import { buildCombatRunModifiersFromSetup } from '../src/scenes/ArenaScene';

const IDLE = { moveX: 0, moveY: 0, dash: false } as const;

function hitBoss(sim: CombatSim, boss: EnemyEntity, damage: number): void {
  sim.spawnProjectile({
    owner: 'player',
    weaponId: 'talisman_dart',
    x: boss.x,
    y: boss.y,
    vx: 0,
    vy: 0,
    radius: 26,
    damage,
    pierceLeft: 0,
    bouncesLeft: 0,
    lifetime: 0.5,
    maxLifetime: 0.5,
    knockback: 0,
    critChance: 0,
    critMult: 1,
  });
  sim.step(IDLE);
}

function advanceThroughTransition(sim: CombatSim, maxTicks = 180): void {
  for (let t = 0; t < maxTicks; t++) {
    const b = sim.getSnapshot().boss;
    if (!b || b.phaseTransitionTimer <= 0) break;
    sim.step(IDLE);
  }
}

function forceBossToPhase2(sim: CombatSim, boss: EnemyEntity): void {
  boss.hp = Math.ceil(boss.maxHp * 0.5) + 1;
  hitBoss(sim, boss, 500);
  expect(sim.getSnapshot().boss?.phase).toBe(2);
  advanceThroughTransition(sim);
}

function forceInkSeaToPhase3(sim: CombatSim, boss: EnemyEntity): void {
  boss.hp = Math.round(boss.maxHp * INK_SEA_LORD_PHASE2_HP_FRAC) + 1;
  hitBoss(sim, boss, 500);
  expect(sim.getSnapshot().boss?.phase).toBe(2);
  advanceThroughTransition(sim);

  boss.hp = Math.round(boss.maxHp * INK_SEA_LORD_PHASE3_HP_FRAC) + 1;
  hitBoss(sim, boss, 500);
  expect(sim.getSnapshot().boss?.phase).toBe(3);
  advanceThroughTransition(sim);
}

function normalizeAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

describe('Lamp 7+ High-Lamp Boss Mechanical Variants (Commit 1: Core Sim + Replay + Wiring)', () => {
  it('guarantees bit-identical Lamp 1-6 zero drift across all 3 Bosses and gates Lamp 7+ wiring cleanly', () => {
    expect(LAMP_HIGH_VARIANT_MIN_TIER).toBe(7);

    // 1) resolveLampBossModifiers + ArenaScene + simRunner gating for Lamp 1..10
    const save = createDefaultMetaSave('2026-12-01T00:00:00.000Z');
    for (let tier = 1; tier <= 6; tier++) {
      const m = resolveLampBossModifiers(tier, 1, 1);
      expect(m.bossHighLampVariant).toBe(false);
      expect(m.bossHpMult).toBe(1);
      expect(m.bossDamageMult).toBe(1);

      const setup = createRunSessionSetup({
        walkerId: 'lantern_bearer',
        lampTier: tier,
        seed: `gate-l${tier}`,
        save,
        unlockAllOverride: true,
      });
      expect(buildCombatRunModifiersFromSetup(setup)?.bossHighLampVariant).toBeUndefined();
      expect(buildSimRunnerLampRunModifiers(tier)?.bossHighLampVariant).toBeUndefined();
    }

    for (let tier = 7; tier <= 10; tier++) {
      const m = resolveLampBossModifiers(tier, 1, 1);
      expect(m.bossHighLampVariant).toBe(true);
      expect(m.bossHpMult).toBeCloseTo(
        tier >= 10 ? LAMP10_BOSS_HP_MULT : LAMP7_BOSS_HP_MULT,
        4,
      );
      expect(m.bossDamageMult).toBeCloseTo(
        tier >= 10 ? LAMP10_BOSS_DAMAGE_MULT : LAMP7_BOSS_DAMAGE_MULT,
        4,
      );

      const setup = createRunSessionSetup({
        walkerId: 'lantern_bearer',
        lampTier: tier,
        seed: `gate-l${tier}`,
        save,
        unlockAllOverride: true,
      });
      expect(buildCombatRunModifiersFromSetup(setup)?.bossHighLampVariant).toBe(true);
      expect(buildSimRunnerLampRunModifiers(tier)?.bossHighLampVariant).toBe(true);
    }

    // 2) Bit-identical stateHash & events across N7 (P2), N14 (P2), N20 (P3) when undefined vs false
    const cases = [
      { night: 7, bossId: PAPER_JUDGE_ID, toPhase: 2 as const },
      { night: 14, bossId: THOUSAND_LANTERNS_ID, toPhase: 2 as const },
      { night: 20, bossId: INK_SEA_LORD_ID, toPhase: 3 as const },
    ];

    for (const c of cases) {
      const simUndef = new CombatSim({
        seed: `zero-drift-n${c.night}`,
        night: c.night,
        startingWeapons: [],
        startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
      });
      const simFalse = new CombatSim({
        seed: `zero-drift-n${c.night}`,
        night: c.night,
        startingWeapons: [],
        startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
        runModifiers: { bossHighLampVariant: false },
      });

      const bUndef = simUndef.spawnBoss(c.bossId);
      const bFalse = simFalse.spawnBoss(c.bossId);

      if (c.toPhase === 3) {
        forceInkSeaToPhase3(simUndef, bUndef);
        forceInkSeaToPhase3(simFalse, bFalse);
      } else {
        forceBossToPhase2(simUndef, bUndef);
        forceBossToPhase2(simFalse, bFalse);
      }

      simUndef.events.clear();
      simFalse.events.clear();

      for (let t = 0; t < 360; t++) {
        const inp = {
          moveX: t % 120 < 60 ? 1 : -1,
          moveY: t % 90 < 45 ? 0 : 1,
          dash: t === 120,
        };
        simUndef.step(inp);
        simFalse.step(inp);

        expect(simFalse.getStateHash()).toBe(simUndef.getStateHash());

        const sU = simUndef.getSnapshot().boss!;
        const sF = simFalse.getSnapshot().boss!;
        expect(sU.isHighLampVariant).toBeUndefined();
        expect(sF.isHighLampVariant).toBeUndefined();
        expect(sU.pillarSpinDir).toBeUndefined();
        expect(sU.ringSafeMode).toBeUndefined();
        expect(sU.exposeDamageMult).toBeUndefined();
        expect(sU.attackKind).not.toBe('ink_verdict_cross');
        expect(sU.attackKind).not.toBe('lantern_carousel_sweep');
        expect(sU.attackKind).not.toBe('ink_seal_collapse');
      }

      expect(simFalse.events.drain()).toEqual(simUndef.events.drain());
    }
  });

  it('Night 7 Paper Judge 「朱笔勾决」: P2 high-lamp cross rays (55% track / 45% lock), 16 bolts, delayed 0.85s r=115 seal with fair hit/miss & 0.90s expose', () => {
    const dmgMult = 1.25;
    const createJudgeP2 = (seed: string, highLamp: boolean) => {
      const sim = new CombatSim({
        seed,
        night: 7,
        startingWeapons: [],
        startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0, moveSpeed: 280 },
        runModifiers: { bossHighLampVariant: highLamp, bossDamageMult: dmgMult },
      });
      const boss = sim.spawnBoss(PAPER_JUDGE_ID, 800, 500);
      return { sim, boss };
    };

    // Phase 1 never uses ink_verdict_cross even with bossHighLampVariant: true
    {
      const { sim } = createJudgeP2('n7-p1-no-cross', true);
      const seen = new Set<string>();
      for (let t = 0; t < 720; t++) {
        sim.step(IDLE);
        const k = sim.getSnapshot().boss?.attackKind;
        if (k && k !== 'none') seen.add(k);
      }
      expect(seen.has('ink_verdict_cross')).toBe(false);
    }

    // Phase 2 with bossHighLampVariant: true triggers ink_verdict_cross with full mechanics
    const { sim, boss } = createJudgeP2('n7-p2-cross-hit', true);
    forceBossToPhase2(sim, boss);
    // Jump directly to pattern index 3 (ink_verdict_cross) after verifying index 0..3 cycle includes it
    boss.bossPatternIdx = 3;
    boss.aiTimer = 0.02;
    boss.x = 800;
    boss.y = 420;
    const pRef = (sim as any).player as { x: number; y: number; hp: number; invulnTimer: number };
    pRef.x = 800;
    pRef.y = 660;

    // Enter ink_verdict_cross windup
    for (let t = 0; t < 10; t++) {
      sim.step(IDLE);
      if (sim.getSnapshot().boss?.attackKind === 'ink_verdict_cross') break;
    }
    const startSnap = sim.getSnapshot().boss!;
    expect(startSnap.attackKind).toBe('ink_verdict_cross');
    expect(startSnap.isHighLampVariant).toBe(true);
    expect(startSnap.exposeDamageMult).toBeCloseTo(PAPER_JUDGE_EXPOSE_DAMAGE_MULT, 4);
    expect(startSnap.aimLines).toHaveLength(4);

    // Check Boss rooted stationary & tracks before 55%, then locks solid after 55%
    const startBossX = boss.x;
    const startBossY = boss.y;
    let angleAtStart = Math.atan2(
      startSnap.aimLines[0].y2 - startSnap.aimLines[0].y1,
      startSnap.aimLines[0].x2 - startSnap.aimLines[0].x1,
    );
    let angleAfterTrackMove = angleAtStart;
    let lockedAngle = 0;
    let lockedObserved = false;
    let crossFired = false;
    const existingProjIds = new Set(sim.getSnapshot().projectiles.map((pr) => pr.id));

    for (let t = 0; t < 90; t++) {
      const bBefore = sim.getSnapshot().boss!;
      if (bBefore.attackKind === 'ink_verdict_cross') {
        if (bBefore.attackTelegraphProgress < 0.4) {
          // Move player right during tracking phase (< 55%)
          pRef.x = 980;
          pRef.y = 620;
        } else if (bBefore.attackTelegraphProgress >= 0.6 && !lockedObserved) {
          lockedAngle = Math.atan2(
            bBefore.aimLines[0].y2 - bBefore.aimLines[0].y1,
            bBefore.aimLines[0].x2 - bBefore.aimLines[0].x1,
          );
          // Verify all 4 cross rays are strictly orthogonal (PI/2) and 540px long
          for (let k = 0; k < 4; k++) {
            const ln = bBefore.aimLines[k];
            expect(Math.hypot(ln.x2 - ln.x1, ln.y2 - ln.y1)).toBeCloseTo(
              PAPER_JUDGE_VERDICT_CROSS_AIM_LINE_LEN,
              1,
            );
            const a = Math.atan2(ln.y2 - ln.y1, ln.x2 - ln.x1);
            expect(normalizeAngleDiff(a, lockedAngle + k * Math.PI * 0.5)).toBeLessThan(1e-4);
          }
          lockedObserved = true;
          // Teleport player far to the left during locked 45% window
          pRef.x = 560;
          pRef.y = 580;
        } else if (lockedObserved) {
          const curA = Math.atan2(
            bBefore.aimLines[0].y2 - bBefore.aimLines[0].y1,
            bBefore.aimLines[0].x2 - bBefore.aimLines[0].x1,
          );
          expect(normalizeAngleDiff(curA, lockedAngle)).toBeLessThan(1e-5);
        }
      }

      sim.step(IDLE);
      const snap = sim.getSnapshot();
      const bNow = snap.boss!;

      if (bNow.attackKind === 'ink_verdict_cross') {
        expect(boss.x).toBeCloseTo(startBossX, 4);
        expect(boss.y).toBeCloseTo(startBossY, 4);
        if (bNow.attackTelegraphProgress > 0.25 && bNow.attackTelegraphProgress < 0.5) {
          angleAfterTrackMove = Math.atan2(
            bNow.aimLines[0].y2 - bNow.aimLines[0].y1,
            bNow.aimLines[0].x2 - bNow.aimLines[0].x1,
          );
        }
      } else {
        // Fired!
        crossFired = true;
        // 16 newly spawned cross bullets (4 rays x 4 speed tiers)
        const newBullets = snap.projectiles.filter(
          (pr) => pr.owner === 'enemy' && !existingProjIds.has(pr.id),
        );
        expect(newBullets).toHaveLength(16);
        const expectedBulletDmg = Math.round(
          PAPER_JUDGE_VERDICT_CROSS_BULLET_DAMAGE * dmgMult,
        );
        const speeds = newBullets
          .map((pr) => Math.round(Math.hypot(pr.vx, pr.vy)))
          .sort((a, b) => a - b);
        for (const pr of newBullets) {
          expect(pr.damage).toBe(expectedBulletDmg);
          expect(pr.radius).toBe(7.5);
        }
        expect(speeds).toEqual([
          ...PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS,
          ...PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS,
          ...PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS,
          ...PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS,
        ].sort((a, b) => a - b));

        // Shockwave emitted
        expect(snap.shockwaves.some((sw) => sw.kind === 'boss_verdict_cross')).toBe(true);

        // Delayed vermilion seal spawned at player's position with r=115, active=false
        expect(bNow.zones).toHaveLength(1);
        const seal = bNow.zones![0];
        expect(seal.x).toBeCloseTo(560, 1);
        expect(seal.y).toBeCloseTo(580, 1);
        expect(seal.radius).toBe(PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS);
        expect(seal.active).toBe(false);

        // Expose window immediately opened at 0.90s
        expect(bNow.exposeTimer).toBeCloseTo(PAPER_JUDGE_EXPOSE_DURATION_SEC, 4);
        break;
      }
    }

    expect(crossFired).toBe(true);
    expect(lockedObserved).toBe(true);
    expect(normalizeAngleDiff(angleAfterTrackMove, angleAtStart)).toBeGreaterThan(0.15);

    // Stay INSIDE the vermilion seal during exposeTimer -> must detonate at 0.85s (not stall!) & deal 28 * dmgMult
    // Clear cross bullets so only the seal can hit player
    (sim as any).clearHostileEnemyProjectiles();
    pRef.invulnTimer = 0;
    const hpBeforeSeal = sim.getSnapshot().player.hp;
    let sealDetonatedTick = -1;
    for (let t = 1; t <= 70; t++) {
      sim.step(IDLE);
      const b = sim.getSnapshot().boss!;
      if (b.zones && b.zones.length === 1 && b.zones[0].active) {
        sealDetonatedTick = t;
        break;
      }
    }
    expect(sealDetonatedTick).toBeGreaterThan(0);
    expect(sealDetonatedTick * FIXED_DT).toBeCloseTo(
      PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC,
      1,
    );
    expect(sim.getSnapshot().player.hp).toBe(
      hpBeforeSeal - Math.round(PAPER_JUDGE_VERDICT_CROSS_SEAL_DAMAGE * dmgMult),
    );
    // Residual glow remains active for ~0.22s then clears cleanly
    const residualTicks = Math.round(PAPER_JUDGE_VERDICT_CROSS_SEAL_RESIDUAL_SEC / FIXED_DT);
    for (let t = 0; t < residualTicks + 4; t++) {
      sim.step(IDLE);
    }
    expect(sim.getSnapshot().boss!.zones).toHaveLength(0);

    // Standing cleanly OUTSIDE the vermilion seal -> 100% 0 damage; freeze pauses seal timer
    const { sim: simSafe, boss: bossSafe } = createJudgeP2('n7-p2-cross-safe', true);
    forceBossToPhase2(simSafe, bossSafe);
    bossSafe.bossPatternIdx = 3;
    bossSafe.aiTimer = 0.02;
    const pSafe = (simSafe as any).player as { x: number; y: number; invulnTimer: number };
    pSafe.x = 800;
    pSafe.y = 650;
    for (let t = 0; t < Math.ceil(PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC / FIXED_DT) + 10; t++) {
      simSafe.step(IDLE);
      if ((simSafe.getSnapshot().boss?.zones?.length ?? 0) === 1) break;
    }
    expect(simSafe.getSnapshot().boss!.zones).toHaveLength(1);
    const sealPos = { ...simSafe.getSnapshot().boss!.zones![0] };
    (simSafe as any).clearHostileEnemyProjectiles();
    // Freeze boss briefly -> seal countdown pauses (progress does not advance while frozen)
    bossSafe.frozenTimer = 0.2;
    const progBeforeFreeze = simSafe.getSnapshot().boss!.zones![0].progress;
    simSafe.step(IDLE);
    expect(simSafe.getSnapshot().boss!.zones![0].progress).toBe(progBeforeFreeze);
    bossSafe.frozenTimer = 0;

    // Move player cleanly outside r=115 + player.radius * 0.45
    pSafe.x = sealPos.x + PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS + 30;
    pSafe.y = sealPos.y;
    pSafe.invulnTimer = 0;
    const hpSafeBefore = simSafe.getSnapshot().player.hp;
    for (let t = 0; t < 75; t++) {
      simSafe.step(IDLE);
      if (simSafe.getSnapshot().boss?.zones?.[0]?.active) break;
    }
    expect(simSafe.getSnapshot().boss!.zones![0].active).toBe(true);
    expect(simSafe.getSnapshot().player.hp).toBe(hpSafeBefore);
  });

  it('Night 14 Thousand Lantern Pavilion 「走马轮灯 + 自动逆旋」: 3x4 tangent windmill waves, auto-flip spinDir +1 -> -1 -> +1, reverse orbit & 0.95s real-time expose', () => {
    const dmgMult = 1.2;
    const sim = new CombatSim({
      seed: 'n14-carousel-check',
      night: 14,
      startingWeapons: [],
      startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
      runModifiers: {
        bossHighLampVariant: true,
        bossDamageMult: dmgMult,
        bossAttackRateMult: 1.15,
      },
    });
    const boss = sim.spawnBoss(THOUSAND_LANTERNS_ID, 1080, 560);
    expect(sim.getSnapshot().boss?.isHighLampVariant).toBe(true);
    expect(sim.getSnapshot().boss?.pillarSpinDir).toBe(1);

    forceBossToPhase2(sim, boss);
    // Pattern order P2 high lamp: [crossbeams, cinder, carousel_sweep, ring_salvo, summon]
    boss.bossPatternIdx = 2;
    boss.aiTimer = 0.02;

    // Wait for lantern_carousel_sweep telegraph
    for (let t = 0; t < 15; t++) {
      sim.step(IDLE);
      if (sim.getSnapshot().boss?.attackKind === 'lantern_carousel_sweep') break;
    }
    const teleSnap = sim.getSnapshot().boss!;
    expect(teleSnap.attackKind).toBe('lantern_carousel_sweep');
    expect(teleSnap.pillarSpinDir).toBe(1);
    expect(teleSnap.aimLines).toHaveLength(4);
    for (const ln of teleSnap.aimLines) {
      expect(Math.hypot(ln.x2 - ln.x1, ln.y2 - ln.y1)).toBeCloseTo(
        THOUSAND_LANTERNS_CAROUSEL_LINE_LEN,
        1,
      );
    }
    for (const pil of teleSnap.pillars!) {
      expect(pil.lit).toBe(true);
    }

    // Step through windup + all 3 waves; track distinct wave fire ticks and bullet specs
    const seenIds = new Set(sim.getSnapshot().projectiles.map((pr) => pr.id));
    const waveCounts: number[] = [];
    const expectedDmg = Math.round(THOUSAND_LANTERNS_CAROUSEL_BULLET_DMG * dmgMult);
    let sawReverseGong = false;
    let sawExposeStart = false;

    for (let t = 0; t < 200; t++) {
      sim.step(IDLE);
      const snap = sim.getSnapshot();
      const newlySpawned = snap.projectiles.filter(
        (pr) => pr.owner === 'enemy' && !seenIds.has(pr.id),
      );
      if (newlySpawned.length > 0) {
        waveCounts.push(newlySpawned.length);
        for (const pr of newlySpawned) {
          seenIds.add(pr.id);
          expect(pr.damage).toBe(expectedDmg);
          expect(pr.radius).toBe(7.5);
          expect(Math.hypot(pr.vx, pr.vy)).toBeCloseTo(
            THOUSAND_LANTERNS_CAROUSEL_BULLET_SPEED,
            1,
          );
        }
      }
      const b = snap.boss!;
      if (b.pillarSpinDir === -1) {
        sawReverseGong = snap.shockwaves.some((sw) => sw.kind === 'gong_pulse');
        if ((b.exposeTimer ?? 0) > 0) {
          sawExposeStart = true;
          expect(b.exposeTimer).toBeCloseTo(
            THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC,
            3,
          );
          expect(b.exposeDuration).toBeCloseTo(
            THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC,
            3,
          );
          expect(b.exposeDamageMult).toBeCloseTo(THOUSAND_LANTERNS_EXPOSE_DAMAGE_MULT, 4);
        }
        break;
      }
    }

    expect(waveCounts).toEqual([4, 4, 4]);
    expect(sawReverseGong).toBe(true);
    expect(sawExposeStart).toBe(true);

    // Verify 0.95s expose runs on realDt (NOT compressed by bossAttackRateMult=1.15)
    let exposeTicks = 0;
    for (let t = 0; t < 100; t++) {
      const b = sim.getSnapshot().boss!;
      if ((b.exposeTimer ?? 0) <= 0) break;
      exposeTicks += 1;
      sim.step(IDLE);
    }
    expect(exposeTicks * FIXED_DT).toBeCloseTo(
      THOUSAND_LANTERNS_CAROUSEL_EXPOSE_DURATION_SEC,
      2,
    );

    // Verify pillars actually orbit in reverse (-1) direction
    const angleBefore = (sim as any).lanternPillarAngle as number;
    for (let t = 0; t < 15; t++) {
      sim.step(IDLE);
    }
    const angleAfter = (sim as any).lanternPillarAngle as number;
    const rawDelta = ((angleAfter - angleBefore + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    expect(rawDelta).toBeLessThan(-0.02);

    // Trigger a second carousel sweep -> spinDir flips cleanly back from -1 to +1
    boss.bossPatternIdx = 2;
    boss.aiState = 'chase';
    boss.aiTimer = 0.02;
    for (let t = 0; t < 240; t++) {
      sim.step(IDLE);
      if (sim.getSnapshot().boss?.pillarSpinDir === 1) break;
    }
    expect(sim.getSnapshot().boss?.pillarSpinDir).toBe(1);
  });

  it('Night 20 Ink Sea Lord 「墨印裂界」: P3 alternating inner_safe / outer_safe with 8px forgiveness, 4 corner orbs, 1.05s real-time 1.25x expose & 35% cap', () => {
    const dmgMult = 1.35;
    const createSeaP3 = (seed: string) => {
      const sim = new CombatSim({
        seed,
        night: 20,
        startingWeapons: [],
        startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
        runModifiers: {
          bossHighLampVariant: true,
          bossDamageMult: dmgMult,
          bossAttackRateMult: 1.15,
          bossPhase3SpeedMult: 1.25,
        },
      });
      const boss = sim.spawnBoss(INK_SEA_LORD_ID, 1085, 560);
      return { sim, boss };
    };

    // Phase 1 & Phase 2 never use ink_seal_collapse
    {
      const { sim, boss } = createSeaP3('n20-p1p2-no-collapse');
      for (let t = 0; t < 420; t++) {
        sim.step(IDLE);
        expect(sim.getSnapshot().boss?.attackKind).not.toBe('ink_seal_collapse');
      }
      boss.hp = Math.round(boss.maxHp * INK_SEA_LORD_PHASE2_HP_FRAC) + 1;
      hitBoss(sim, boss, 500);
      advanceThroughTransition(sim);
      for (let t = 0; t < 420; t++) {
        sim.step(IDLE);
        expect(sim.getSnapshot().boss?.attackKind).not.toBe('ink_seal_collapse');
      }
    }

    // Helper: run one ink_seal_collapse at specified player offset from center
    const runCollapseAtRadius = (
      sim: CombatSim,
      boss: EnemyEntity,
      distFromCenter: number,
    ) => {
      const cx = sim.arena.width * 0.5;
      const cy = sim.arena.height * 0.5;
      const p = (sim as any).player as { x: number; y: number; invulnTimer: number };
      boss.bossPatternIdx = 1; // ink_seal_collapse in P3 high-lamp order
      boss.aiState = 'chase';
      boss.aiTimer = 0.02;
      (sim as any).bossRuntime.exposeTimer = 0;

      for (let t = 0; t < 20; t++) {
        sim.step(IDLE);
        if (sim.getSnapshot().boss?.attackKind === 'ink_seal_collapse') break;
      }
      const tele = sim.getSnapshot().boss!;
      expect(tele.attackKind).toBe('ink_seal_collapse');
      expect(tele.ringSafeBoundaryRadius).toBe(INK_SEAL_COLLAPSE_BOUNDARY_R);
      const mode = tele.ringSafeMode!;

      const existingIds = new Set(sim.getSnapshot().projectiles.map((pr) => pr.id));
      let hpBeforeDetonate = 0;
      let fired = false;
      for (let t = 0; t < 120; t++) {
        // Keep Boss & escort/projectiles clear of the player so only ink_seal_collapse ring damage is measured
        (sim as any).clearHostileEnemyProjectiles();
        boss.x = cx - 260;
        boss.y = cy;
        p.x = cx + distFromCenter;
        p.y = cy;
        p.invulnTimer = 0;
        hpBeforeDetonate = sim.getSnapshot().player.hp;
        sim.step(IDLE);
        const snap = sim.getSnapshot();
        if (snap.boss!.attackKind !== 'ink_seal_collapse') {
          fired = true;
          const orbs = snap.projectiles.filter(
            (pr) => pr.owner === 'enemy' && !existingIds.has(pr.id),
          );
          return {
            mode,
            damageTaken: hpBeforeDetonate - snap.player.hp,
            orbs,
            snap,
          };
        }
      }
      expect(fired).toBe(true);
      throw new Error('ink_seal_collapse did not fire');
    };

    const expectedRingDmg = Math.round(INK_SEAL_COLLAPSE_DAMAGE * dmgMult);
    const expectedOrbDmg = Math.round(INK_SEAL_COLLAPSE_ORB_DAMAGE * dmgMult);

    // 1st cast: inner_safe -> standing at 148 + 7 = 155 (within 8px forgiveness) takes 0 damage
    const { sim: simA, boss: bossA } = createSeaP3('n20-collapse-safe-check');
    forceInkSeaToPhase3(simA, bossA);
    const res1 = runCollapseAtRadius(
      simA,
      bossA,
      INK_SEAL_COLLAPSE_BOUNDARY_R + INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX - 1,
    );
    expect(res1.mode).toBe('inner_safe');
    expect(res1.damageTaken).toBe(0);
    expect(res1.snap.shockwaves.some((sw) => sw.kind === 'boss_seal_collapse')).toBe(true);

    // Verify 4 corner backwash orbs heading toward arena center (cx, cy)
    expect(res1.orbs).toHaveLength(4);
    const cx = simA.arena.width * 0.5;
    const cy = simA.arena.height * 0.5;
    for (const orb of res1.orbs) {
      expect(orb.radius).toBe(INK_SEAL_COLLAPSE_ORB_RADIUS);
      expect(orb.damage).toBe(expectedOrbDmg);
      expect(Math.hypot(orb.vx, orb.vy)).toBeCloseTo(INK_SEAL_COLLAPSE_ORB_SPEED, 1);
      // Dot product of velocity with vector toward center must be ~+1
      const toCx = cx - orb.x;
      const toCy = cy - orb.y;
      const dot =
        (orb.vx * toCx + orb.vy * toCy) /
        (Math.hypot(orb.vx, orb.vy) * Math.hypot(toCx, toCy));
      expect(dot).toBeGreaterThan(0.99);
    }

    // Verify 1.05s real-time expose with 1.25x damage amplification & strict 35% cap
    expect(res1.snap.boss!.exposeTimer).toBeCloseTo(
      INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC,
      3,
    );
    expect(res1.snap.boss!.exposeDamageMult).toBeCloseTo(
      INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT,
      4,
    );
    // Test exact 1.25x incoming hit during expose
    const hpBefore125 = bossA.hp;
    hitBoss(simA, bossA, 1000);
    expect(hpBefore125 - bossA.hp).toBe(
      Math.round(1000 * INK_SEAL_COLLAPSE_EXPOSE_DAMAGE_MULT),
    );
    // Test 35% single-hit cap still strictly enforced even with 1.25x expose!
    const hpBeforeCap = bossA.hp;
    const cap = Math.floor(bossA.maxHp * INK_SEA_LORD_SINGLE_HIT_CAP_FRAC);
    bossA.hp = bossA.maxHp; // plenty of HP so boss survives cap hit
    const hpPreBig = bossA.hp;
    hitBoss(simA, bossA, bossA.maxHp * 2);
    expect(hpPreBig - bossA.hp).toBe(cap);
    bossA.hp = hpBeforeCap;

    // Count remaining realDt ticks of 1.05s expose (even under 1.15 * 1.25 = 1.4375x bossDt!)
    let exposeTicks = 2; // 2 ticks already stepped by the two hitBoss() calls above
    for (let t = 0; t < 120; t++) {
      if ((simA.getSnapshot().boss?.exposeTimer ?? 0) <= 0) break;
      exposeTicks += 1;
      simA.step(IDLE);
    }
    expect(exposeTicks * FIXED_DT).toBeCloseTo(INK_SEAL_COLLAPSE_EXPOSE_DURATION_SEC, 2);
    // After expose ends, exposeDamageMult resets to default 1.20
    expect(simA.getSnapshot().boss!.exposeDamageMult).toBeCloseTo(
      INK_SEA_LORD_EXPOSE_DAMAGE_MULT,
      4,
    );

    // 2nd cast on same Boss alternates to outer_safe: standing at 148 - 7 = 141 (within 8px forgiveness) takes 0
    const res2 = runCollapseAtRadius(
      simA,
      bossA,
      INK_SEAL_COLLAPSE_BOUNDARY_R - INK_SEAL_COLLAPSE_EDGE_FORGIVENESS_PX + 1,
    );
    expect(res2.mode).toBe('outer_safe');
    expect(res2.damageTaken).toBe(0);

    // 3rd cast alternates back to inner_safe -> standing outside (185 > 156) takes 30 * dmgMult
    const res3 = runCollapseAtRadius(simA, bossA, INK_SEAL_COLLAPSE_BOUNDARY_R + 37);
    expect(res3.mode).toBe('inner_safe');
    expect(res3.damageTaken).toBe(expectedRingDmg);

    // 4th cast alternates to outer_safe -> standing inside (80 < 140) takes 30 * dmgMult
    const res4 = runCollapseAtRadius(simA, bossA, 80);
    expect(res4.mode).toBe('outer_safe');
    expect(res4.damageTaken).toBe(expectedRingDmg);
  });

  it('round-trips Lamp 7+ high-lamp Boss fights across all 3 Bosses through Replay JSON with 100% bit-identical stateHash', () => {
    const replaySpecs: Array<{
      readonly night: number;
      readonly targetPhase: number;
      readonly expectedVariantAttack:
        | 'ink_verdict_cross'
        | 'lantern_carousel_sweep'
        | 'ink_seal_collapse';
      readonly runModifiers: CombatRunModifiers;
    }> = [
      {
        night: 7,
        targetPhase: 2,
        expectedVariantAttack: 'ink_verdict_cross',
        runModifiers: {
          bossHpMult: LAMP7_BOSS_HP_MULT,
          bossDamageMult: LAMP7_BOSS_DAMAGE_MULT,
          bossAttackRateMult: 1.15,
          bossHighLampVariant: true,
        },
      },
      {
        night: 14,
        targetPhase: 2,
        expectedVariantAttack: 'lantern_carousel_sweep',
        runModifiers: {
          bossHpMult: LAMP7_BOSS_HP_MULT,
          bossDamageMult: LAMP7_BOSS_DAMAGE_MULT,
          bossAttackRateMult: 1.15,
          bossHighLampVariant: true,
        },
      },
      {
        night: 20,
        targetPhase: 3,
        expectedVariantAttack: 'ink_seal_collapse',
        runModifiers: {
          bossHpMult: LAMP10_BOSS_HP_MULT,
          bossDamageMult: LAMP10_BOSS_DAMAGE_MULT,
          bossAttackRateMult: 1.15,
          bossPhase3SpeedMult: 1.25,
          bossHighLampVariant: true,
        },
      },
    ];

    const frostNoDotDeck = Array.from({ length: 16 }, (_, i) => ({
      id: `replay-frost-${i + 1}`,
      element: 'frost' as const,
      rank: (i % 10) + 1,
      seal: 'none' as const,
    }));

    for (const spec of replaySpecs) {
      const seed = `high-lamp-replay-n${spec.night}`;
      const initialSetup: ReplayInitialSetup = {
        night: spec.night,
        startingWeapons: [],
        startingDeck: frostNoDotDeck,
        startingStats: {
          maxHp: 99999,
          damagePct: 500000,
          drawSpeed: 3.0,
          range: 3.0,
        },
        runModifiers: spec.runModifiers,
      };

      const simLive = new CombatSim({
        seed,
        walkerId: 'lantern_bearer',
        ...initialSetup,
      });
      const recorder = new ReplayRecorder(seed, 'lantern_bearer', initialSetup);
      const liveHashes: number[] = [];
      let sawVariantAttack = false;
      let sawHighLampFlag = false;
      let postVariantTicks = 0;

      // Pure input-driven run: walk toward Boss & cast to push Boss to target phase, then strafe through its high-lamp signature move & post-move expose/seal
      for (let t = 1; t <= 2400; t++) {
        const snapBefore = simLive.getSnapshot();
        const bBefore = snapBefore.boss;
        const bossEnt = bBefore
          ? snapBefore.enemies.find((en) => en.id === bBefore.enemyId)
          : undefined;
        const inTargetPhase = bBefore !== null && bBefore.phase >= spec.targetPhase;
        const needPhasePush =
          bBefore !== null &&
          !inTargetPhase &&
          bBefore.phaseTransitionTimer <= 0 &&
          snapBefore.cards.castCooldownRemaining <= 0 &&
          snapBefore.cards.hand.length > 0;
        let moveX = t % 90 < 45 ? 1 : -1;
        let moveY = t % 60 < 30 ? 0.5 : -0.5;
        if (bossEnt && !inTargetPhase) {
          const dx = bossEnt.x - snapBefore.player.x;
          const dy = bossEnt.y - snapBefore.player.y;
          const d = Math.hypot(dx, dy);
          if (d > 80) {
            moveX = dx / d;
            moveY = dy / d;
          } else {
            moveX = 0;
            moveY = 0;
          }
        }
        const input = {
          moveX,
          moveY,
          dash: t === 110 || t === 360 || t === 720,
          ...(needPhasePush ? { castIndices: [0] } : {}),
        };
        recorder.record(t, input);
        simLive.step(input);
        liveHashes.push(simLive.getStateHash());

        const b = simLive.getSnapshot().boss;
        if (b?.isHighLampVariant) {
          sawHighLampFlag = true;
        }
        if (b?.attackKind === spec.expectedVariantAttack) {
          sawVariantAttack = true;
        }
        if (sawVariantAttack) {
          postVariantTicks += 1;
          if (postVariantTicks >= 180) {
            break;
          }
        }
      }
      expect(sawHighLampFlag, `Night ${spec.night} high-lamp flag`).toBe(true);
      expect(
        sawVariantAttack,
        `Night ${spec.night} expected ${spec.expectedVariantAttack} (phase=${simLive.getSnapshot().boss?.phase})`,
      ).toBe(true);

      const json = serializeReplay(recorder.snapshot());
      const parsed = parseReplay(json);
      expect(parsed.initialSetup?.runModifiers?.bossHighLampVariant).toBe(true);

      const player = new ReplayPlayer(parsed);
      const simReplay = new CombatSim({
        seed: parsed.seed,
        walkerId: parsed.walkerId,
        ...player.getInitialSetup(),
      });
      for (let t = 1; t <= player.getTotalTicks(); t++) {
        simReplay.step(player.getInputForTick(t));
        expect(simReplay.getStateHash()).toBe(liveHashes[t - 1]);
      }
      expect(simReplay.getStateHash()).toBe(simLive.getStateHash());
    }

    // Negative validation: parseReplay rejects non-boolean bossHighLampVariant
    const badJson = JSON.stringify({
      version: 1,
      seed: 'bad-flag',
      walkerId: 'lantern_bearer',
      totalTicks: 1,
      entries: [],
      initialSetup: {
        runModifiers: { bossHighLampVariant: 'yes' },
      },
    });
    expect(() => parseReplay(badJson)).toThrow(/bossHighLampVariant/i);
  });
});
