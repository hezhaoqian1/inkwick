import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT, type ScoreBreakdown } from '../src/sim/contracts';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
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
  type BossStateSnapshot,
  type EnemyEntity,
  type ShockwaveEffect,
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
import { SynthAudio } from '../src/audio/SynthAudio';
import { buildSimRunnerLampRunModifiers } from '../tools/sim/simRunner';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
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

  it('Commit 1 MINOR guardrails: Paper Judge kill clears pending seal with zero post-death damage, Pavilion carousel & Ink Sea collapse pause while frozen, and tiny-arena collapse orbs stay inside walls', () => {
    // (a) Night 7 Paper Judge killed during delayed vermilion seal countdown -> seal clears immediately, 0 post-death damage
    const simJudge = new CombatSim({
      seed: 'minor-n7-kill-clear-seal',
      night: 7,
      startingWeapons: [],
      startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
      runModifiers: { bossHighLampVariant: true, bossDamageMult: 1.2 },
    });
    const judge = simJudge.spawnBoss(PAPER_JUDGE_ID, 800, 420);
    forceBossToPhase2(simJudge, judge);
    judge.bossPatternIdx = 3;
    judge.aiTimer = 0.02;
    const pJudge = (simJudge as any).player as { x: number; y: number; invulnTimer: number };
    pJudge.x = 800;
    pJudge.y = 660;
    for (let t = 0; t < 80; t++) {
      simJudge.step(IDLE);
      if ((simJudge.getSnapshot().boss?.zones?.length ?? 0) === 1) break;
    }
    expect(simJudge.getSnapshot().boss!.zones).toHaveLength(1);
    const sealCenter = { ...simJudge.getSnapshot().boss!.zones![0] };
    // Kill Paper Judge while the delayed seal is still ticking
    judge.hp = 10;
    hitBoss(simJudge, judge, 500);
    expect(simJudge.getSnapshot().boss).toBeNull();
    expect((simJudge as any).bossRuntime.verdictSealTimer).toBe(0);
    expect((simJudge as any).bossRuntime.verdictZones).toHaveLength(0);

    // Stand directly on top of the old seal center for 80 ticks (with zero i-frames) -> 0 post-death damage!
    pJudge.x = sealCenter.x;
    pJudge.y = sealCenter.y;
    pJudge.invulnTimer = 0;
    const hpAfterKill = simJudge.getSnapshot().player.hp;
    for (let t = 0; t < 80; t++) {
      pJudge.invulnTimer = 0;
      simJudge.step(IDLE);
    }
    expect(simJudge.getSnapshot().player.hp).toBe(hpAfterKill);

    // (b1) Night 14 Thousand Lantern Pavilion frozen between carousel waves pauses wave timer & does not fire Wave 2 early
    const simPav = new CombatSim({
      seed: 'minor-n14-freeze-carousel',
      night: 14,
      startingWeapons: [],
      startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
      runModifiers: { bossHighLampVariant: true },
    });
    const pav = simPav.spawnBoss(THOUSAND_LANTERNS_ID, 1080, 560);
    forceBossToPhase2(simPav, pav);
    pav.bossPatternIdx = 2;
    pav.aiTimer = 0.02;
    // Advance until Wave 1 fires and Waves 2-3 are pending
    for (let t = 0; t < 90; t++) {
      simPav.step(IDLE);
      if ((simPav as any).lanternCarouselWavesRemaining === 2) break;
    }
    expect((simPav as any).lanternCarouselWavesRemaining).toBe(2);
    const timerBeforeFreeze = (simPav as any).lanternCarouselWaveTimer as number;
    const projCountBeforeFreeze = simPav.getSnapshot().projectiles.length;
    for (let t = 0; t < 15; t++) {
      pav.frozenTimer = 0.3;
      simPav.step(IDLE);
    }
    expect((simPav as any).lanternCarouselWavesRemaining).toBe(2);
    expect((simPav as any).lanternCarouselWaveTimer).toBe(timerBeforeFreeze);
    expect(simPav.getSnapshot().projectiles.length).toBeLessThanOrEqual(projCountBeforeFreeze);

    // (b2) Night 20 Ink Sea Lord frozen during ink_seal_collapse windup pauses telegraph progress & does not detonate
    const simSea = new CombatSim({
      seed: 'minor-n20-freeze-collapse',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 9999, armor: 0, dodge: 0, hpRegen: 0 },
      runModifiers: { bossHighLampVariant: true },
    });
    const sea = simSea.spawnBoss(INK_SEA_LORD_ID, 1085, 560);
    forceInkSeaToPhase3(simSea, sea);
    sea.bossPatternIdx = 1;
    sea.aiState = 'chase';
    sea.aiTimer = 0.02;
    for (let t = 0; t < 20; t++) {
      simSea.step(IDLE);
      if (simSea.getSnapshot().boss?.attackKind === 'ink_seal_collapse') break;
    }
    expect(simSea.getSnapshot().boss!.attackKind).toBe('ink_seal_collapse');
    simSea.step(IDLE);
    const progBeforeSeaFreeze = simSea.getSnapshot().boss!.attackTelegraphProgress;
    for (let t = 0; t < 20; t++) {
      sea.frozenTimer = 0.3;
      simSea.step(IDLE);
    }
    expect(simSea.getSnapshot().boss!.attackKind).toBe('ink_seal_collapse');
    expect(simSea.getSnapshot().boss!.attackTelegraphProgress).toBe(progBeforeSeaFreeze);

    // (c) Tiny-arena fireInkSealCollapseOrbs clamps orb spawns strictly inside [wallInset + 4, size - wallInset - 4]
    const tinySim = new CombatSim({
      seed: 'minor-n20-tiny-arena',
      night: 20,
      arena: { width: 120, height: 120, wallInset: 48 },
      startingWeapons: [],
      startingStats: { maxHp: 9999 },
      runModifiers: { bossHighLampVariant: true },
    });
    tinySim.spawnBoss(INK_SEA_LORD_ID, 60, 60);
    (tinySim as any).fireInkSealCollapseOrbs();
    const tinyOrbs = tinySim.getSnapshot().projectiles.filter((pr) => pr.owner === 'enemy');
    expect(tinyOrbs).toHaveLength(4);
    for (const orb of tinyOrbs) {
      expect(orb.x).toBeGreaterThanOrEqual(48 + 4);
      expect(orb.x).toBeLessThanOrEqual(120 - 48 - 4);
      expect(orb.y).toBeGreaterThanOrEqual(48 + 4);
      expect(orb.y).toBeLessThanOrEqual(120 - 48 - 4);
    }
  });
});

interface StubGraphicsRec {
  depth: number;
  visible: boolean;
  clearCount: number;
  lineColors: number[];
  fillColors: number[];
  strokeRectWidths: number[];
  ops: {
    lineBetween: number;
    strokePath: number;
    fillPath: number;
    strokeCircle: number;
    fillCircle: number;
    fillEllipse: number;
    fillRoundedRect: number;
    fillTriangle: number;
  };
  resetCounters(): void;
}

interface StubTextRec {
  x: number;
  y: number;
  text: string;
  color: string;
  width: number;
  visible: boolean;
  alpha: number;
}

function createRendererStubScene(width = 1280, height = 720) {
  const texts: StubTextRec[] = [];

  const makeGraphics = (): StubGraphicsRec & Record<string, unknown> => ({
    depth: 0,
    visible: true,
    clearCount: 0,
    lineColors: [],
    fillColors: [],
    strokeRectWidths: [],
    ops: {
      lineBetween: 0,
      strokePath: 0,
      fillPath: 0,
      strokeCircle: 0,
      fillCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
      fillTriangle: 0,
    },
    resetCounters() {
      this.clearCount = 0;
      this.lineColors.length = 0;
      this.fillColors.length = 0;
      this.strokeRectWidths.length = 0;
      this.ops.lineBetween = 0;
      this.ops.strokePath = 0;
      this.ops.fillPath = 0;
      this.ops.strokeCircle = 0;
      this.ops.fillCircle = 0;
      this.ops.fillEllipse = 0;
      this.ops.fillRoundedRect = 0;
      this.ops.fillTriangle = 0;
    },
    setDepth(d: number) {
      this.depth = d;
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setAlpha() {
      return this;
    },
    clear() {
      this.clearCount += 1;
      this.strokeRectWidths.length = 0;
      return this;
    },
    fillStyle(color: number) {
      this.fillColors.push(color);
      return this;
    },
    lineStyle(_w: number, color: number) {
      this.lineColors.push(color);
      return this;
    },
    fillRect() {
      return this;
    },
    strokeRect(_x: number, _y: number, w: number) {
      this.strokeRectWidths.push(w);
      return this;
    },
    fillRoundedRect() {
      this.ops.fillRoundedRect += 1;
      return this;
    },
    strokeRoundedRect() {
      return this;
    },
    fillCircle() {
      this.ops.fillCircle += 1;
      return this;
    },
    strokeCircle() {
      this.ops.strokeCircle += 1;
      return this;
    },
    fillEllipse() {
      this.ops.fillEllipse += 1;
      return this;
    },
    strokeEllipse() {
      return this;
    },
    fillTriangle() {
      this.ops.fillTriangle += 1;
      return this;
    },
    lineBetween() {
      this.ops.lineBetween += 1;
      return this;
    },
    beginPath() {
      return this;
    },
    moveTo() {
      return this;
    },
    lineTo() {
      return this;
    },
    arc() {
      return this;
    },
    closePath() {
      return this;
    },
    strokePath() {
      this.ops.strokePath += 1;
      return this;
    },
    fillPath() {
      this.ops.fillPath += 1;
      return this;
    },
    destroy: vi.fn(),
  });

  const makeImage = () => ({
    x: 800,
    y: 600,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    rotation: 0,
    tint: 0xffffff,
    visible: true,
    texture: { key: 'player_lantern' },
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScale(sx: number, sy?: number) {
      this.scaleX = sx;
      this.scaleY = sy ?? sx;
      return this;
    },
    setAlpha(a: number) {
      this.alpha = a;
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setDisplaySize() {
      return this;
    },
    setTint(c: number) {
      this.tint = c;
      return this;
    },
    setTintFill(c: number) {
      this.tint = c;
      return this;
    },
    clearTint() {
      return this;
    },
    setBlendMode() {
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setRotation(r: number) {
      this.rotation = r;
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setTexture(k: string) {
      this.texture = { key: k };
      return this;
    },
    destroy: vi.fn(),
  });

  const makeText = () => {
    const rec: StubTextRec & Record<string, unknown> = {
      x: 0,
      y: 0,
      text: '',
      color: '',
      width: 40,
      visible: true,
      alpha: 1,
      setOrigin() {
        return this;
      },
      setDepth() {
        return this;
      },
      setScrollFactor() {
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setText(t: string) {
        this.text = t;
        return this;
      },
      setColor(c: string) {
        this.color = c;
        return this;
      },
      setFontSize() {
        return this;
      },
      setFontFamily() {
        return this;
      },
      setStroke() {
        return this;
      },
      updateText() {
        return this;
      },
      setScale() {
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
      destroy: vi.fn(),
    };
    texts.push(rec);
    return rec;
  };

  const makeContainer = () => ({
    x: 0,
    y: 0,
    visible: true,
    setScrollFactor() {
      return this;
    },
    setDepth() {
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setRotation() {
      return this;
    },
    setY(ny: number) {
      this.y = ny;
      return this;
    },
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    add() {
      return this;
    },
    destroy: vi.fn(),
  });

  const scene = {
    scale: { width, height },
    cameras: {
      main: {
        width,
        height,
        zoom: 1,
        scrollX: 160,
        scrollY: 240,
        setBounds: vi.fn(),
        setZoom: vi.fn(),
        centerOn: vi.fn(),
        setScroll: vi.fn(),
      },
    },
    textures: { exists: () => true },
    add: {
      rectangle: () => makeImage(),
      tileSprite: () => makeImage(),
      graphics: () => makeGraphics(),
      image: () => makeImage(),
      text: () => makeText(),
      container: () => makeContainer(),
    },
  };

  return { scene: scene as unknown as import('phaser').Scene, texts };
}

function createStrictFiniteAudioContext(initialTime = 1.0) {
  let oscCreated = 0;
  let noiseCreated = 0;

  const assertFiniteNonNegTime = (t: number, label: string) => {
    if (!Number.isFinite(t) || t < 0) {
      throw new Error(`Non-finite or negative WebAudio time in ${label}: ${t}`);
    }
  };
  const makeParam = (name: string) => ({
    value: 1,
    setValueAtTime(val: number, t: number) {
      if (!Number.isFinite(val)) throw new Error(`Non-finite value in ${name}.setValueAtTime`);
      assertFiniteNonNegTime(t, `${name}.setValueAtTime`);
    },
    linearRampToValueAtTime(val: number, t: number) {
      if (!Number.isFinite(val)) throw new Error(`Non-finite value in ${name}.linearRamp`);
      assertFiniteNonNegTime(t, `${name}.linearRamp`);
    },
    exponentialRampToValueAtTime(val: number, t: number) {
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error(`Invalid exponentialRamp value in ${name}: ${val}`);
      }
      assertFiniteNonNegTime(t, `${name}.exponentialRamp`);
    },
  });

  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: initialTime,
    sampleRate: 44100,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createBuffer: (_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createGain: () => ({
      gain: makeParam('gain'),
      connect: vi.fn(),
    }),
    createBiquadFilter: () => ({
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam('filter.freq'),
      Q: makeParam('filter.Q'),
      connect: vi.fn(),
    }),
    createOscillator: () => {
      oscCreated += 1;
      return {
        type: 'sine' as OscillatorType,
        frequency: makeParam('osc.freq'),
        connect: vi.fn(),
        start(t?: number) {
          if (t !== undefined) assertFiniteNonNegTime(t, 'osc.start');
        },
        stop(t?: number) {
          if (t !== undefined) assertFiniteNonNegTime(t, 'osc.stop');
        },
      };
    },
    createBufferSource: () => {
      noiseCreated += 1;
      return {
        buffer: null as unknown,
        connect: vi.fn(),
        start(t?: number, offset?: number, dur?: number) {
          if (t !== undefined) assertFiniteNonNegTime(t, 'src.start');
          if (offset !== undefined && (!Number.isFinite(offset) || offset < 0)) {
            throw new Error(`Invalid src.start offset: ${offset}`);
          }
          if (dur !== undefined && (!Number.isFinite(dur) || dur <= 0)) {
            throw new Error(`Invalid src.start duration: ${dur}`);
          }
        },
        stop(t?: number) {
          if (t !== undefined) assertFiniteNonNegTime(t, 'src.stop');
        },
      };
    },
  };

  return {
    ctx,
    getOscCount: () => oscCreated,
    getNoiseCount: () => noiseCreated,
    resetCounts: () => {
      oscCreated = 0;
      noiseCreated = 0;
    },
  };
}

describe('Lamp 7+ High-Lamp Boss Visuals, Banners & Procedural Audio (Commit 2)', () => {
  it('renders N7/N14/N20 high-lamp telegraphs, banners, HUD labels & shockwaves with zero earcut, intact guardrails & full reduceScreenMotion compliance', () => {
    const { scene } = createRendererStubScene(1280, 720);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      hazardGraphics: StubGraphicsRec;
      fxGraphics: StubGraphicsRec;
      bossHudBarGraphics: StubGraphicsRec;
      bossHudTitleText: StubTextRec;
      bossPhaseBannerGraphics: StubGraphicsRec;
      bossPhaseBannerTitleText: StubTextRec;
      bossPhaseBannerSubText: StubTextRec;
      bossExposeLabel: StubTextRec;
      bossSealZoneLabel: StubTextRec;
      pavilionSpinFlipTimer: number;
      trauma: number;
      camKickX: number;
      camKickY: number;
      hitstopTimer: number;
    };

    // --- 1) Night 7 Paper Judge high-lamp HUD, Phase-2 banner, ink_verdict_cross, delayed seal & boss_verdict_cross shockwave ---
    const sim7 = new CombatSim({
      seed: 'render-hl-n7',
      night: 7,
      startingWeapons: [],
      startingStats: { maxHp: 50000 },
      runModifiers: { bossHighLampVariant: true },
    });
    const judge = sim7.spawnBoss(PAPER_JUDGE_ID, 800, 480);
    const snap7 = sim7.getSnapshot();
    const baseJudgeBoss = snap7.boss!;
    // Advance past entrance ripples so entrance fillCircle does not taint zero-earcut check
    for (let i = 0; i < 35; i++) {
      renderer.render({ ...snap7, enemies: [judge], projectiles: [], hazards: [] }, 1 / 60);
    }

    // 1a) High-lamp Phase-2 transition banner shows 「二相 · 朱笔勾决」 (vs Lamp 1 「二阶 · 判官提笔」)
    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          phaseTransitionTimer: 0.5,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossPhaseBannerTitleText.text).toBe('「二相 · 朱笔勾决」');
    expect(internal.bossHudTitleText.text).toContain('纸面判官');
    expect(internal.bossHudTitleText.text).toContain('高灯');
    // Default stub width (40) preserves minimum 332px P2 banner frame width
    expect(Math.max(...internal.bossPhaseBannerGraphics.strokeRectWidths)).toBe(332);

    // Wide subtitle measurement (>= 380px) auto-expands banner frame to >= measuredW + 40 (no text overflow)
    internal.bossPhaseBannerSubText.width = 380;
    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          phaseTransitionTimer: 0.5,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(Math.max(...internal.bossPhaseBannerGraphics.strokeRectWidths)).toBeGreaterThanOrEqual(
      380 + 40,
    );
    internal.bossPhaseBannerSubText.width = 40;

    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          phaseTransitionTimer: 0.5,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
          isHighLampVariant: undefined,
        },
      },
      1 / 60,
    );
    expect(internal.bossPhaseBannerTitleText.text).toBe('「二阶 · 判官提笔」');

    // 1b) ink_verdict_cross tracking (<55%) & locked (>=55%): ZERO fillCircle / fillPath / fillEllipse / fillRoundedRect / fillTriangle on hazardGraphics!
    const crossAimLines = [0, 1, 2, 3].map((k) => {
      const a = k * Math.PI * 0.5;
      return {
        x1: judge.x + Math.cos(a) * 66,
        y1: judge.y + Math.sin(a) * 66,
        x2: judge.x + Math.cos(a) * 606,
        y2: judge.y + Math.sin(a) * 606,
        progress: 0.3,
      };
    });
    internal.hazardGraphics.resetCounters();
    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          attackKind: 'ink_verdict_cross',
          attackTelegraphProgress: 0.3,
          aimLines: crossAimLines,
          zones: [],
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThan(20);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    // Paper Judge retains exactly 1 guarded ground-shadow fillEllipse (boss.paper_judge triangleTips===6 guardrail); ink_verdict_cross adds 0!
    expect(internal.hazardGraphics.ops.fillEllipse).toBe(1);
    expect(internal.hazardGraphics.ops.fillRoundedRect).toBe(0);
    expect(internal.hazardGraphics.ops.fillTriangle).toBe(0);

    // Locked (>= 55%) + delayed seal zone + boss_verdict_cross shockwave
    internal.hazardGraphics.resetCounters();
    internal.fxGraphics.resetCounters();
    const verdictCrossSw: ShockwaveEffect = {
      id: 9001,
      kind: 'boss_verdict_cross',
      x: judge.x,
      y: judge.y,
      radius: 185,
      timer: 0.3,
      duration: 0.45,
    };
    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        shockwaves: [verdictCrossSw],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          attackKind: 'ink_verdict_cross',
          attackTelegraphProgress: 0.8,
          aimLines: crossAimLines.map((ln) => ({ ...ln, progress: 0.8 })),
          zones: [{ x: 800, y: 600, radius: 115, progress: 0.65, active: false }],
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    expect(internal.hazardGraphics.ops.fillEllipse).toBe(1);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.fillPath).toBe(0);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(8);
    expect(internal.trauma).toBeGreaterThanOrEqual(0.24);

    // Delayed vermilion seal active residual flash (0.22s): zero earcut
    internal.hazardGraphics.resetCounters();
    renderer.render(
      {
        ...snap7,
        enemies: [judge],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseJudgeBoss,
          phase: 2,
          attackKind: 'none',
          aimLines: [],
          zones: [{ x: 800, y: 600, radius: 115, progress: 0.7, active: true }],
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    expect(internal.hazardGraphics.ops.fillEllipse).toBe(1);

    // --- 2) Night 14 Thousand Lantern Pavilion high-lamp banner, carousel_sweep & pillarSpinDir flip ---
    const sim14 = new CombatSim({
      seed: 'render-hl-n14',
      night: 14,
      startingWeapons: [],
      startingStats: { maxHp: 50000 },
      runModifiers: { bossHighLampVariant: true },
    });
    const pav = sim14.spawnBoss(THOUSAND_LANTERNS_ID, 800, 560);
    const snap14 = sim14.getSnapshot();
    const basePavBoss = snap14.boss!;
    for (let i = 0; i < 35; i++) {
      renderer.render({ ...snap14, enemies: [pav], projectiles: [], hazards: [] }, 1 / 60);
    }

    renderer.render(
      {
        ...snap14,
        enemies: [pav],
        projectiles: [],
        hazards: [],
        boss: {
          ...basePavBoss,
          phase: 2,
          phaseTransitionTimer: 0.7,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossPhaseBannerTitleText.text).toBe('「二相 · 走马轮灯」');
    expect(internal.bossHudTitleText.text).toContain('千灯阁');
    expect(internal.bossHudTitleText.text).toContain('高灯');

    internal.hazardGraphics.resetCounters();
    const carouselAimLines = basePavBoss.pillars!.map((pil) => ({
      x1: pil.x,
      y1: pil.y,
      x2: pil.x + 260,
      y2: pil.y + 180,
      progress: 0.65,
    }));
    renderer.render(
      {
        ...snap14,
        enemies: [pav],
        projectiles: [],
        hazards: [],
        boss: {
          ...basePavBoss,
          phase: 2,
          attackKind: 'lantern_carousel_sweep',
          attackTelegraphProgress: 0.65,
          aimLines: carouselAimLines,
          pillarSpinDir: 1,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThan(20);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);

    // Flip pillarSpinDir +1 -> -1 triggers warm-gold spin-flip pulse timer
    renderer.render(
      {
        ...snap14,
        enemies: [pav],
        projectiles: [],
        hazards: [],
        boss: {
          ...basePavBoss,
          phase: 2,
          attackKind: 'none',
          aimLines: [],
          pillarSpinDir: -1,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.pavilionSpinFlipTimer).toBeGreaterThan(0.35);

    // --- 3) Night 20 Ink Sea Lord high-lamp HUD (triangleOps===2!), Phase-3 banner, inner/outer safe rings, labels & 1.25x expose ---
    const sim20 = new CombatSim({
      seed: 'render-hl-n20',
      night: 20,
      startingWeapons: [],
      startingStats: { maxHp: 50000 },
      runModifiers: { bossHighLampVariant: true },
    });
    const sea = sim20.spawnBoss(INK_SEA_LORD_ID, 800, 560);
    const snap20 = sim20.getSnapshot();
    const baseSeaBoss = snap20.boss!;
    for (let i = 0; i < 40; i++) {
      renderer.render({ ...snap20, enemies: [sea], projectiles: [], hazards: [] }, 1 / 60);
    }

    internal.bossHudBarGraphics.resetCounters();
    renderer.render(
      {
        ...snap20,
        enemies: [sea],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseSeaBoss,
          phase: 3,
          phaseTransitionTimer: 0.8,
          attackKind: 'phase_transition',
          attackTelegraphProgress: 0.4,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossPhaseBannerTitleText.text).toBe('「三相 · 墨印裂界」');
    expect(internal.bossHudTitleText.text).toContain('墨海之主');
    expect(internal.bossHudTitleText.text).toContain('高灯');
    // Guardrail: 3-phase Boss HP bar still renders EXACTLY 2 phase divider triangles!
    expect(internal.bossHudBarGraphics.ops.fillTriangle).toBe(2);

    // inner_safe ring + 「内眼安全」 label + zero earcut
    internal.hazardGraphics.resetCounters();
    renderer.render(
      {
        ...snap20,
        enemies: [sea],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseSeaBoss,
          phase: 3,
          attackKind: 'ink_seal_collapse',
          attackTelegraphProgress: 0.6,
          ringSafeMode: 'inner_safe',
          ringSafeBoundaryRadius: 148,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossSealZoneLabel.visible).toBe(true);
    expect(internal.bossSealZoneLabel.text).toBe('「内眼安全」');
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    expect(internal.hazardGraphics.ops.fillEllipse).toBe(0);
    expect(internal.hazardGraphics.ops.fillRoundedRect).toBe(0);

    // outer_safe ring + 「外廊安全」 label
    internal.hazardGraphics.resetCounters();
    renderer.render(
      {
        ...snap20,
        enemies: [sea],
        projectiles: [],
        hazards: [],
        boss: {
          ...baseSeaBoss,
          phase: 3,
          attackKind: 'ink_seal_collapse',
          attackTelegraphProgress: 0.7,
          ringSafeMode: 'outer_safe',
          ringSafeBoundaryRadius: 148,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossSealZoneLabel.visible).toBe(true);
    expect(internal.bossSealZoneLabel.text).toBe('「外廊安全」');
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);

    // Post-collapse expose: 「墨印反噬 · 易伤+25%」, bossSealZoneLabel hides immediately, boss_seal_collapse wave draws cleanly
    internal.fxGraphics.resetCounters();
    const sealCollapseSw: ShockwaveEffect = {
      id: 9002,
      kind: 'boss_seal_collapse',
      x: 800,
      y: 600,
      radius: 148,
      timer: 0.35,
      duration: 0.5,
    };
    renderer.render(
      {
        ...snap20,
        enemies: [sea],
        projectiles: [],
        hazards: [],
        shockwaves: [sealCollapseSw],
        boss: {
          ...baseSeaBoss,
          phase: 3,
          attackKind: 'none',
          exposeTimer: 0.9,
          exposeDuration: 1.05,
          exposeDamageMult: 1.25,
          isHighLampVariant: true,
        },
      },
      1 / 60,
    );
    expect(internal.bossSealZoneLabel.visible).toBe(false);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.text).toBe('「墨印反噬 · 易伤+25%」');
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.fillPath).toBe(0);

    // --- 4) reduceScreenMotion & screenShakeScale === 0 strictly suppress trauma / kick / hitstop ---
    for (const mode of ['reduceMotion', 'zeroShake'] as const) {
      renderer.resetTransientVfx(800, 600);
      renderer.setReduceScreenMotion(mode === 'reduceMotion');
      renderer.setShakeScale(mode === 'zeroShake' ? 0 : 1);
      renderer.render(
        {
          ...snap20,
          enemies: [sea],
          projectiles: [],
          hazards: [],
          shockwaves: [
            { ...verdictCrossSw, id: mode === 'reduceMotion' ? 9101 : 9201 },
            { ...sealCollapseSw, id: mode === 'reduceMotion' ? 9102 : 9202 },
          ],
          boss: { ...baseSeaBoss, phase: 3, isHighLampVariant: true },
        },
        1 / 60,
      );
      expect(internal.trauma).toBe(0);
      expect(internal.camKickX).toBe(0);
      expect(internal.camKickY).toBe(0);
      expect(internal.hitstopTimer).toBe(0);
    }

    renderer.destroy();
  });

  it('SynthAudio plays all 3 high-lamp Boss cues & shockwaves with strict finite WebAudio validation and blocks negative/NaN currentTime cleanly', () => {
    const strict = createStrictFiniteAudioContext(1.0);
    const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = function MockAudioContext() {
      return strict.ctx;
    };

    try {
      const audio = new SynthAudio();
      audio.unlock();

      const makeBaseBoss = (
        bossId: BossStateSnapshot['bossId'],
        overrides: Partial<BossStateSnapshot> = {},
      ): BossStateSnapshot => ({
        enemyId: bossId === 'paper_judge' ? 101 : bossId === 'thousand_lantern_pavilion' ? 202 : 303,
        bossId,
        nameZh: bossId,
        hp: 5000,
        maxHp: 10000,
        phase: bossId === 'ink_sea_lord' ? 3 : 2,
        maxPhases: bossId === 'ink_sea_lord' ? 3 : 2,
        phaseTransitionTimer: 0,
        attackKind: 'none',
        attackTelegraphProgress: 0,
        aimLines: [],
        isHighLampVariant: true,
        ...overrides,
      });

      // 1) Night 7 Paper Judge: ink_verdict_cross 55% lock click + cross release + boss_verdict_cross wave
      audio.handleBossState(makeBaseBoss('paper_judge'), 'combat');
      strict.ctx.currentTime = 2.0;
      strict.resetCounts();
      audio.handleBossState(
        makeBaseBoss('paper_judge', {
          attackKind: 'ink_verdict_cross',
          attackTelegraphProgress: 0.3,
        }),
        'combat',
      );
      expect(strict.getOscCount()).toBe(0); // < 55% no lock click yet
      strict.ctx.currentTime = 2.5;
      audio.handleBossState(
        makeBaseBoss('paper_judge', {
          attackKind: 'ink_verdict_cross',
          attackTelegraphProgress: 0.6,
        }),
        'combat',
      );
      expect(strict.getOscCount()).toBeGreaterThan(0); // 55% lock click fired

      strict.ctx.currentTime = 3.2;
      strict.resetCounts();
      audio.handleBossState(
        makeBaseBoss('paper_judge', { attackKind: 'none', exposeTimer: 0 }),
        'combat',
      );
      expect(strict.getOscCount()).toBeGreaterThan(0); // playPaperJudgeVerdictCross fired on release
      expect(strict.getNoiseCount()).toBeGreaterThan(0);

      // Shockwave boss_verdict_cross triggers cleanly when called independently
      strict.ctx.currentTime = 4.0;
      strict.resetCounts();
      audio.handleShockwaves([
        {
          id: 501,
          kind: 'boss_verdict_cross',
          x: 800,
          y: 500,
          radius: 185,
          timer: 0.45,
          duration: 0.45,
        },
      ]);
      expect(strict.getOscCount()).toBeGreaterThan(0);

      // 2) Night 14 Thousand Lantern Pavilion: lantern_carousel_sweep windup + pillarSpinDir flip (+1 -> -1) + suppresses 165px gong
      strict.ctx.currentTime = 5.0;
      audio.handleBossState(makeBaseBoss('thousand_lantern_pavilion', { pillarSpinDir: 1 }), 'combat');
      strict.ctx.currentTime = 6.0;
      strict.resetCounts();
      audio.handleBossState(
        makeBaseBoss('thousand_lantern_pavilion', {
          attackKind: 'lantern_carousel_sweep',
          attackTelegraphProgress: 0.1,
          pillarSpinDir: 1,
        }),
        'combat',
      );
      expect(strict.getOscCount()).toBe(4); // 4-note wind-chime spin
      expect(strict.getNoiseCount()).toBe(1);

      strict.ctx.currentTime = 7.0;
      strict.resetCounts();
      audio.handleBossState(
        makeBaseBoss('thousand_lantern_pavilion', {
          attackKind: 'none',
          aimLines: [],
          pillarSpinDir: -1,
        }),
        'combat',
      );
      expect(strict.getOscCount()).toBe(3); // 3-partial reverse bronze bell
      // Matching 165px gong_pulse right after spin reverse is suppressed (no double gong!)
      strict.resetCounts();
      audio.handleShockwaves([
        {
          id: 502,
          kind: 'gong_pulse',
          x: 800,
          y: 560,
          radius: 165,
          timer: 0.45,
          duration: 0.45,
        },
      ]);
      expect(strict.getOscCount()).toBe(0);

      // New Pavilion enemyId whose first observed frame starts at pillarSpinDir === -1 records silently without false-firing playPavilionSpinReverse; subsequent flip to +1 fires once
      const spinRevSpy = vi.spyOn(audio, 'playPavilionSpinReverse');
      strict.ctx.currentTime = 7.4;
      audio.handleBossState(
        makeBaseBoss('thousand_lantern_pavilion', {
          enemyId: 299,
          attackKind: 'none',
          pillarSpinDir: -1,
        }),
        'combat',
      );
      expect(spinRevSpy).toHaveBeenCalledTimes(0);
      strict.ctx.currentTime = 7.7;
      audio.handleBossState(
        makeBaseBoss('thousand_lantern_pavilion', {
          enemyId: 299,
          attackKind: 'none',
          pillarSpinDir: 1,
        }),
        'combat',
      );
      expect(spinRevSpy).toHaveBeenCalledTimes(1);
      spinRevSpy.mockRestore();

      // 3) Night 20 Ink Sea Lord: ink_seal_collapse windup (inner_safe & outer_safe) + boss_seal_collapse detonation
      strict.ctx.currentTime = 8.0;
      audio.handleBossState(makeBaseBoss('ink_sea_lord'), 'combat');
      strict.ctx.currentTime = 9.0;
      strict.resetCounts();
      audio.handleBossState(
        makeBaseBoss('ink_sea_lord', {
          attackKind: 'ink_seal_collapse',
          ringSafeMode: 'inner_safe',
          ringSafeBoundaryRadius: 148,
        }),
        'combat',
      );
      expect(strict.getOscCount()).toBe(2);

      strict.ctx.currentTime = 10.2;
      strict.resetCounts();
      audio.handleShockwaves([
        {
          id: 503,
          kind: 'boss_seal_collapse',
          x: 800,
          y: 600,
          radius: 148,
          timer: 0.5,
          duration: 0.5,
        },
      ]);
      expect(strict.getOscCount()).toBe(4); // sub-impact + 3-partial abyssal bell
      expect(strict.getNoiseCount()).toBe(1);

      // 4) Negative & NaN currentTime safety across new cues AND unified score/spell/keystone guards
      const sampleBreakdown: ScoreBreakdown = {
        handType: 'flush',
        playedCardIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
        scoringCardIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
        baseChips: 35,
        baseMult: 4,
        finalChips: 120,
        finalMult: 8,
        finalScore: 960,
        primaryElement: 'ember',
        fusionType: null,
        steps: [],
        retriggerCount: 0,
        shatteredCardIds: [],
        returnedCardIds: [],
        bonusDrawCount: 0,
        inkDropDelta: 0,
        spellModifiers: { emberDetonateKeystone: true },
      };
      for (const badTime of [-1, Number.NaN, Number.NEGATIVE_INFINITY]) {
        strict.ctx.currentTime = badTime;
        strict.resetCounts();
        expect(() => audio.playPaperJudgeVerdictCross()).not.toThrow();
        expect(() => audio.playPavilionCarouselSweep()).not.toThrow();
        expect(() => audio.playPavilionSpinReverse()).not.toThrow();
        expect(() => audio.playInkSeaSealWindup(true)).not.toThrow();
        expect(() => audio.playInkSeaSealCollapse()).not.toThrow();
        expect(() => audio.playScoreStep(2)).not.toThrow();
        expect(() =>
          audio.playScoreBurst(960, false, {
            handType: 'flush',
            primaryElement: 'ember',
            synergyLevel: 2,
            keystone: 'ember_detonate',
          }),
        ).not.toThrow();
        expect(() => audio.playSpellCast(sampleBreakdown)).not.toThrow();
        expect(strict.getOscCount()).toBe(0);
        expect(strict.getNoiseCount()).toBe(0);
      }

      // 5) resetTransient cleanly clears high-lamp cooldowns & trackers
      audio.resetTransient();
      strict.ctx.currentTime = 11.0;
      strict.resetCounts();
      audio.playPaperJudgeVerdictCross();
      audio.playPavilionCarouselSweep();
      audio.playPavilionSpinReverse();
      audio.playInkSeaSealWindup(true);
      audio.playInkSeaSealCollapse();
      expect(strict.getOscCount()).toBeGreaterThan(10);

      audio.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
    }
  });
});
