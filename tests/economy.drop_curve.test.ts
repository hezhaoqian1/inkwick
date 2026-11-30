import { describe, expect, it } from 'vitest';
import {
  CombatSim,
  getEnemyInkDropKeepWeight,
  getEnemyInkDropSoftParams,
  getInkWellspringBonusInkDrops,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_KILL_INK_DROPS,
  INK_SEA_LORD_NIGHT,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_KILL_INK_DROPS,
  PAPER_JUDGE_NIGHT,
  THOUSAND_LANTERNS_ID,
  THOUSAND_LANTERNS_KILL_INK_DROPS,
  THOUSAND_LANTERNS_NIGHT,
} from '../src/sim/combat';
import type { InputFrame } from '../src/sim/contracts';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function killExactEnemy(
  sim: CombatSim,
  opts: { inkMin: number; inkMax: number; elite?: boolean; x?: number; y?: number },
): number {
  const snap = sim.getSnapshot();
  const px = opts.x ?? snap.arena.wallInset + 70;
  const py = opts.y ?? snap.arena.wallInset + 70;
  const enemy = sim.spawnEnemy('ink_spirit', px, py, opts.elite === true);
  enemy.hp = 1;
  enemy.maxHp = 1;
  enemy.inkMin = opts.inkMin;
  enemy.inkMax = opts.inkMax;

  const dropsBefore = sim.getSnapshot().drops.length;
  const inkBefore = sim.getSnapshot().inkDrops;
  sim.spawnProjectile({
    owner: 'player',
    weaponId: 'ink_bolt',
    x: enemy.x,
    y: enemy.y,
    vx: 0,
    vy: 0,
    radius: 18,
    damage: 999,
    pierceLeft: 99,
    bouncesLeft: 0,
    lifetime: 0.3,
    maxLifetime: 0.3,
    knockback: 0,
    critChance: 0,
    critMult: 1,
  });
  sim.step(IDLE);
  sim.events.drain();
  expect(enemy.hp).toBeLessThanOrEqual(0);
  const after = sim.getSnapshot();
  return (after.drops.length - dropsBefore) + (after.inkDrops - inkBefore);
}

describe('BALANCE.md §17.4 — N3–N19 Non-Boss Ink Drop Soft-Budget Attenuation', () => {
  it('keeps Nights 1–2 100% exempt (keepWeight === 1, exact 1:1 drops with zero attenuation)', () => {
    for (const night of [1, 2]) {
      for (const spawned of [0, 50, 100, 300, 1000]) {
        expect(getEnemyInkDropKeepWeight(night, spawned)).toBe(1);
      }

      const sim = new CombatSim({
        seed: `econ-n${night}-exempt`,
        night,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();

      // Kill 120 mobs worth 2 ink each (= 240 raw ink) far from pickup radius -> exact 240 drops on N1 & N2
      let totalGained = 0;
      for (let i = 0; i < 120; i++) {
        totalGained += killExactEnemy(sim, { inkMin: 2, inkMax: 2 });
      }
      expect(totalGained).toBe(240);
    }
  });

  it('exempts Boss kill bounties (35 / 80 / 200) and Ink Wellspring bursts (12..22) 100% even after heavy mob throttling', () => {
    // 1) All 3 Bosses award full 35 / 80 / 200 bounty drops even after 300+ raw mob ink already saturated throttling
    const bossCases = [
      { night: PAPER_JUDGE_NIGHT, id: PAPER_JUDGE_ID, expectedDrops: PAPER_JUDGE_KILL_INK_DROPS },
      { night: THOUSAND_LANTERNS_NIGHT, id: THOUSAND_LANTERNS_ID, expectedDrops: THOUSAND_LANTERNS_KILL_INK_DROPS },
      { night: INK_SEA_LORD_NIGHT, id: INK_SEA_LORD_ID, expectedDrops: INK_SEA_LORD_KILL_INK_DROPS },
    ] as const;

    for (const bc of bossCases) {
      const sim = new CombatSim({
        seed: `econ-boss-exempt-n${bc.night}`,
        night: bc.night,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();

      // Saturate non-Boss throttle with 400 raw ink drops first
      for (let i = 0; i < 100; i++) {
        killExactEnemy(sim, { inkMin: 4, inkMax: 4 });
      }

      const snapBeforeBoss = sim.getSnapshot();
      const existingBoss = snapBeforeBoss.enemies.find((e) => e.isBoss && e.hp > 0);
      const boss =
        existingBoss ??
        sim.spawnBoss(bc.id, snapBeforeBoss.player.x + 240, snapBeforeBoss.player.y);
      // Mark phase locks spent and set 1 HP so a single direct hit kills the Boss cleanly
      boss.bossPhaseLockUsed = true;
      boss.bossPhase3LockUsed = true;
      boss.hp = 1;
      // Clear any phase-transition timer if Boss was already active
      const bossRt = (sim as unknown as { bossRuntime: { phaseTransitionTimer: number } }).bossRuntime;
      bossRt.phaseTransitionTimer = 0;

      const dropsBefore = sim.getSnapshot().drops.length;
      const inkBefore = sim.getSnapshot().inkDrops;
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: boss.x,
        y: boss.y,
        vx: 0,
        vy: 0,
        radius: 22,
        damage: 500,
        pierceLeft: 99,
        bouncesLeft: 0,
        lifetime: 0.3,
        maxLifetime: 0.3,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      sim.step(IDLE);
      sim.events.drain();
      expect(boss.hp).toBe(0);
      const after = sim.getSnapshot();
      expect(after.boss).toBeNull();
      const gained = (after.drops.length - dropsBefore) + (after.inkDrops - inkBefore);
      expect(gained).toBeGreaterThanOrEqual(bc.expectedDrops);
      expect(gained).toBeLessThanOrEqual(bc.expectedDrops + 2);
    }

    // 2) Ink Wellspring on Night 5 (+12) and Night 18 (+22) awards full unthrottled ink even after 400 raw mob ink
    for (const night of [5, 18]) {
      const sim = new CombatSim({
        seed: `econ-wellspring-exempt-n${night}`,
        night,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, moveSpeed: 360 },
      });
      sim.events.drain();

      // Saturate mob throttling before t=18s
      for (let i = 0; i < 100; i++) {
        killExactEnemy(sim, { inkMin: 4, inkMax: 4 });
      }

      // Advance to t >= 18s for Ink Wellspring spawn
      for (let t = 0; t < 60 * 19; t++) {
        if (sim.getSnapshot().inkWellspring !== null) break;
        sim.step(IDLE);
        sim.events.drain();
      }
      const ws = sim.getSnapshot().inkWellspring!;
      expect(ws).not.toBeNull();

      // Walk into wellspring and measure exact drops gained on the ignition tick
      let wellspringGained = 0;
      for (let t = 0; t < 200; t++) {
        const before = sim.getSnapshot();
        const dx = ws.x - before.player.x;
        const dy = ws.y - before.player.y;
        const d = Math.hypot(dx, dy);
        const prevKills = before.killsThisNight;
        const prevTotal = before.drops.length + before.inkDrops;
        sim.step(d > 8 ? { moveX: dx / d, moveY: dy / d, dash: false } : IDLE);
        sim.events.drain();
        const after = sim.getSnapshot();
        if (after.inkWellspringsLit === 1) {
          // Account for any incidental enemies killed by the wellspring AoE burst (>= exact bonus drops)
          expect(after.killsThisNight).toBeGreaterThanOrEqual(prevKills);
          wellspringGained = (after.drops.length + after.inkDrops) - prevTotal;
          break;
        }
      }
      expect(wellspringGained).toBeGreaterThanOrEqual(getInkWellspringBonusInkDrops(night));
    }
  });

  it('compresses N3/N6/N10/N15/N19 raw mob income into BALANCE.md §17.4 target bands, preserves strict monotonicity, and guarantees >= 1 drop on every elite kill', () => {
    // 1) Verify smooth monotonic soft-budget parameters & spawned-ink target bands across milestone nights
    // (accounting for ~20% natural uncollected ground drops in live combat -> net collected N3~125, N6~165, N10~200, N15~235, N19~252)
    const bands: readonly { night: number; rawInk: number; minTarget: number; maxTarget: number }[] = [
      { night: 3, rawInk: 220, minTarget: 140, maxTarget: 175 },
      { night: 6, rawInk: 480, minTarget: 180, maxTarget: 220 },
      { night: 10, rawInk: 660, minTarget: 200, maxTarget: 245 },
      { night: 15, rawInk: 920, minTarget: 225, maxTarget: 270 },
      { night: 19, rawInk: 960, minTarget: 235, maxTarget: 285 },
    ];

    for (const b of bands) {
      const params = getEnemyInkDropSoftParams(b.night);
      expect(params.minWeight).toBeCloseTo(0.03, 5);
      expect(getEnemyInkDropKeepWeight(b.night, 0)).toBe(1);
      expect(getEnemyInkDropKeepWeight(b.night, params.softStart)).toBe(1);
      expect(getEnemyInkDropKeepWeight(b.night, 9999)).toBeCloseTo(params.minWeight, 5);

      const sim = new CombatSim({
        seed: `econ-band-n${b.night}`,
        night: b.night,
        nightDurationSec: 180,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();

      const kills = Math.floor(b.rawInk / 2);
      let gainedAtHalf = 0;
      let gainedTotal = 0;
      for (let i = 0; i < kills; i++) {
        gainedTotal += killExactEnemy(sim, { inkMin: 2, inkMax: 2 });
        if (i === Math.floor(kills / 2) - 1) {
          gainedAtHalf = gainedTotal;
        }
      }
      expect(gainedTotal).toBeGreaterThanOrEqual(b.minTarget);
      expect(gainedTotal).toBeLessThanOrEqual(b.maxTarget);
      // Strict monotonicity: killing more enemies ALWAYS yields strictly more ink
      expect(gainedTotal).toBeGreaterThan(gainedAtHalf);

      // Even at extreme late-night saturation, killing 30 more mobs still strictly increases income
      let extraGained = 0;
      for (let i = 0; i < 30; i++) {
        extraGained += killExactEnemy(sim, { inkMin: 2, inkMax: 2 });
      }
      expect(extraGained).toBeGreaterThanOrEqual(2);
    }

    // 2) Elite floor guarantee: killing an elite on N19 even at deep saturation ALWAYS yields >= 1 ink drop
    const simElite = new CombatSim({
      seed: 'econ-elite-floor-n19',
      night: 19,
      nightDurationSec: 180,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    simElite.events.drain();

    // Push well past soft budget into minWeight = 0.04 regime
    for (let i = 0; i < 300; i++) {
      killExactEnemy(simElite, { inkMin: 4, inkMax: 4 });
    }
    for (let eIdx = 0; eIdx < 5; eIdx++) {
      const eliteDrops = killExactEnemy(simElite, { inkMin: 2, inkMax: 2, elite: true });
      expect(eliteDrops).toBeGreaterThanOrEqual(1);
    }
  });

  it('maintains 100% bit-identical state hashes across independent runs and cleanly resets throttle state on reset()/startNextNight()', () => {
    const runN6 = () => {
      const sim = new CombatSim({
        seed: 'econ-det-n6',
        night: 6,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();
      let gained = 0;
      for (let i = 0; i < 80; i++) {
        gained += killExactEnemy(sim, { inkMin: 3, inkMax: 5, elite: i % 15 === 0 });
      }
      return { sim, gained, hash: sim.getStateHash() };
    };

    const runA = runN6();
    const runB = runN6();
    expect(runA.gained).toBe(runB.gained);
    expect(runA.hash).toBe(runB.hash);
    expect(runA.sim.getSnapshot().drops.length).toBe(runB.sim.getSnapshot().drops.length);

    // startNextNight() resets throttle accumulators -> first mob on Night 7 gets full 1:1 drops again
    runA.sim.startNextNight();
    runA.sim.events.drain();
    const firstKillNextNight = killExactEnemy(runA.sim, { inkMin: 5, inkMax: 5 });
    expect(firstKillNextNight).toBe(5);

    // reset() restores identical initial state and reproduces identical hash when re-run
    runA.sim.reset('econ-det-n6');
    runA.sim.events.drain();
    let reRunGained = 0;
    for (let i = 0; i < 80; i++) {
      reRunGained += killExactEnemy(runA.sim, { inkMin: 3, inkMax: 5, elite: i % 15 === 0 });
    }
    expect(reRunGained).toBe(runB.gained);
    expect(runA.sim.getStateHash()).toBe(runB.hash);
  });
});
