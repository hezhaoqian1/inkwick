import { performance } from 'node:perf_hooks';
import type {
  EnemyAffix,
  EnemyId,
  InputFrame,
  WeaponInstance,
} from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core';
import {
  ALL_ENEMY_AFFIXES,
  CombatSim,
  DEFAULT_ARENA_CONFIG,
} from '../../src/sim/combat';

const TARGET_ENEMIES = 500;
const TARGET_PROJECTILES = 300;
const TARGET_PLAYER_PROJECTILES = 190;
const BENCH_TICKS = 600; // 10 seconds @ 60Hz
const WARMUP_TICKS = 60;
const FRAME_BUDGET_MS = 16.67;
const IDEAL_SIM_TARGET_MS = 5.0;

const ALL_BENCH_ENEMIES: readonly EnemyId[] = [
  'ink_spirit',
  'paper_kite',
  'lantern_ghost',
  'shadow_umbrella',
  'crow_flock',
  'inkstone_golem',
  'talisman_doll',
  'night_watchman',
] as const;

const BENCH_WEAPONS: readonly WeaponInstance[] = [
  { id: 'paper_umbrella', tier: 3, cooldownRemaining: 0 },
  { id: 'incense_burner', tier: 2, cooldownRemaining: 0 },
  { id: 'abacus_bead', tier: 2, cooldownRemaining: 0 },
  { id: 'bronze_bell', tier: 2, cooldownRemaining: 0 },
  { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
  { id: 'lantern_flame', tier: 2, cooldownRemaining: 0 },
] as const;

const BENCH_PLAYER_PROJ_KINDS = [
  'talisman_dart',
  'ink_bolt',
  'abacus_bead',
  'lantern_flame',
] as const;

function populateEntities(
  sim: CombatSim,
  rng: SeededRng,
  cursor: { enemyKindIdx: number; eliteIdx: number; projKindIdx: number },
): void {
  const snap = sim.getSnapshot();
  const minX = DEFAULT_ARENA_CONFIG.wallInset + 24;
  const maxX = DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - 24;
  const minY = DEFAULT_ARENA_CONFIG.wallInset + 24;
  const maxY = DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - 24;

  // 1) Maintain >= 500 active enemies evenly cycling all 8 M1.2 species + ~14% elites covering all 4 affixes
  const missingEnemies = Math.max(0, TARGET_ENEMIES - snap.enemies.length);
  for (let i = 0; i < missingEnemies; i++) {
    const kind = ALL_BENCH_ENEMIES[cursor.enemyKindIdx % ALL_BENCH_ENEMIES.length];
    cursor.enemyKindIdx += 1;

    const x = rng.nextFloat(minX, maxX);
    const y = rng.nextFloat(minY, maxY);
    // Coprime stride (% 7) guarantees all 8 species become elites evenly; independent eliteIdx cycles all 4 affixes
    const isElite = (cursor.enemyKindIdx % 7) === 0;
    let affixes: EnemyAffix[] | undefined;
    if (isElite) {
      const pickAffix = (offset: number): EnemyAffix => {
        let idx = (cursor.eliteIdx + offset) % ALL_ENEMY_AFFIXES.length;
        if (kind === 'talisman_doll' && ALL_ENEMY_AFFIXES[idx] === 'splitting') {
          idx = (idx + 1) % ALL_ENEMY_AFFIXES.length;
        }
        return ALL_ENEMY_AFFIXES[idx];
      };
      const a1 = pickAffix(0);
      const a2 = pickAffix(1);
      affixes = (cursor.eliteIdx % 3) === 0 && a1 !== a2 ? [a1, a2] : [a1];
      cursor.eliteIdx += 1;
    }

    sim.spawnEnemy(kind, x, y, isElite ? { elite: true, affixes } : false);
  }

  // 2) Maintain >= 300 active projectiles mixing multi-weapon player shots & enemy danger bullets
  let playerProjCount = 0;
  for (let i = 0; i < snap.projectiles.length; i++) {
    if (snap.projectiles[i].owner === 'player') {
      playerProjCount += 1;
    }
  }

  const missingProjectiles = Math.max(0, TARGET_PROJECTILES - snap.projectiles.length);
  for (let i = 0; i < missingProjectiles; i++) {
    const isPlayerProj = playerProjCount < TARGET_PLAYER_PROJECTILES;
    if (isPlayerProj) playerProjCount += 1;

    const angle = rng.nextFloat(0, Math.PI * 2);
    if (isPlayerProj) {
      const wId =
        BENCH_PLAYER_PROJ_KINDS[cursor.projKindIdx % BENCH_PLAYER_PROJ_KINDS.length];
      cursor.projKindIdx += 1;

      const x = snap.player.x + Math.cos(angle) * 24;
      const y = snap.player.y + Math.sin(angle) * 24;

      if (wId === 'abacus_bead') {
        sim.spawnProjectile({
          owner: 'player',
          weaponId: 'abacus_bead',
          x,
          y,
          vx: Math.cos(angle) * 520,
          vy: Math.sin(angle) * 520,
          radius: 7,
          damage: 14,
          pierceLeft: 0,
          bouncesLeft: 3,
          bounceRange: 260,
          lifetime: 1.8,
          maxLifetime: 1.8,
          knockback: 90,
          critChance: 0.15,
          critMult: 1.8,
        });
      } else if (wId === 'lantern_flame') {
        sim.spawnProjectile({
          owner: 'player',
          weaponId: 'lantern_flame',
          x,
          y,
          vx: Math.cos(angle) * 320,
          vy: Math.sin(angle) * 320,
          radius: 9,
          damage: 16,
          pierceLeft: 0,
          bouncesLeft: 0,
          lifetime: 2.0,
          maxLifetime: 2.0,
          knockback: 140,
          critChance: 0.15,
          critMult: 1.75,
          element: 'ember',
          explodeRadius: 78,
          burnDuration: 2.5,
          burnDps: 6,
        });
      } else if (wId === 'ink_bolt') {
        sim.spawnProjectile({
          owner: 'player',
          weaponId: 'ink_bolt',
          x,
          y,
          vx: Math.cos(angle) * 620,
          vy: Math.sin(angle) * 620,
          radius: 7,
          damage: 14,
          pierceLeft: 3,
          bouncesLeft: 0,
          lifetime: 1.6,
          maxLifetime: 1.6,
          knockback: 100,
          critChance: 0.15,
          critMult: 1.8,
        });
      } else {
        sim.spawnProjectile({
          owner: 'player',
          weaponId: 'talisman_dart',
          x,
          y,
          vx: Math.cos(angle) * 580,
          vy: Math.sin(angle) * 580,
          radius: 6,
          damage: 10,
          pierceLeft: 1,
          bouncesLeft: 0,
          lifetime: 1.6,
          maxLifetime: 1.6,
          knockback: 80,
          critChance: 0.15,
          critMult: 1.75,
        });
      }
    } else {
      // Enemy vermilion danger bullet (also exercises paper_umbrella orbital parry/reflection!)
      const spawnDist = rng.nextFloat(120, 460);
      const sx = Math.min(maxX, Math.max(minX, snap.player.x + Math.cos(angle) * spawnDist));
      const sy = Math.min(maxY, Math.max(minY, snap.player.y + Math.sin(angle) * spawnDist));
      const toPlayer = Math.atan2(snap.player.y - sy, snap.player.x - sx);
      const speed = 260;

      sim.spawnProjectile({
        owner: 'enemy',
        x: sx,
        y: sy,
        vx: Math.cos(toPlayer) * speed,
        vy: Math.sin(toPlayer) * speed,
        radius: 7,
        damage: 8,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 2.6,
        maxLifetime: 2.6,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
    }
  }
}

function makeBenchInput(sim: CombatSim, tick: number): InputFrame {
  const angle = (tick / 60) * 1.5;
  const handLen = sim.getCardState().hand.length;
  const shouldCast = tick > 0 && tick % 120 === 0 && handLen >= 2;
  return shouldCast
    ? {
        moveX: Math.cos(angle),
        moveY: Math.sin(angle * 0.75),
        dash: tick % 90 === 0,
        castIndices: [0, 1],
      }
    : {
        moveX: Math.cos(angle),
        moveY: Math.sin(angle * 0.75),
        dash: tick > 0 && tick % 90 === 0,
      };
}

function percentile(sorted: Float64Array, p: number): number {
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

function createBenchSim(seed: string): CombatSim {
  return new CombatSim({
    seed,
    night: 10,
    nightDurationSec: 60,
    startingWeapons: BENCH_WEAPONS.map((w) => ({ ...w })),
    startingStats: {
      maxHp: 1_000_000,
      armor: 5,
      dodge: 0.1,
      critChance: 0.2,
    },
  });
}

function runBenchmark(): void {
  // 1) Warmup pass so V8 JIT optimizes all 8 enemy AIs, orbitals, hazards, ricochets & spatial hash
  const warmupSim = createBenchSim('inkwick-m12-bench-warmup');
  const warmupRng = new SeededRng('inkwick-m12-bench-warmup-pop');
  const warmupCursor = { enemyKindIdx: 0, eliteIdx: 0, projKindIdx: 0 };
  for (let t = 0; t < WARMUP_TICKS; t++) {
    populateEntities(warmupSim, warmupRng, warmupCursor);
    warmupSim.step(makeBenchInput(warmupSim, t));
    warmupSim.events.drain();
  }

  // 2) Measured 600-tick M1.2 full mixed benchmark
  const sim = createBenchSim('inkwick-m12-bench-main');
  const popRng = new SeededRng('inkwick-m12-bench-main-pop');
  const cursor = { enemyKindIdx: 0, eliteIdx: 0, projKindIdx: 0 };
  const tickTimesMs = new Float64Array(BENCH_TICKS);

  let totalStepMs = 0;
  let sumEnemiesBefore = 0;
  let sumProjectilesBefore = 0;
  let sumHazardsBefore = 0;
  let sumOrbitalsBefore = 0;
  let totalEvents = 0;
  let umbrellaParries = 0;
  const seenSpecies = new Set<string>();
  const seenAffixes = new Set<EnemyAffix>();

  for (let t = 0; t < BENCH_TICKS; t++) {
    // Replenish outside timed step so every measured tick processes full mixed load
    populateEntities(sim, popRng, cursor);
    const preSnap = sim.getSnapshot();
    sumEnemiesBefore += preSnap.enemies.length;
    sumProjectilesBefore += preSnap.projectiles.length;
    sumHazardsBefore += preSnap.hazards.length;
    sumOrbitalsBefore += preSnap.orbitals.length;
    if (t === 0 || t === BENCH_TICKS - 1) {
      for (let i = 0; i < preSnap.enemies.length; i++) {
        const enemy = preSnap.enemies[i];
        seenSpecies.add(enemy.kind);
        for (let a = 0; a < enemy.affixes.length; a++) {
          seenAffixes.add(enemy.affixes[a]);
        }
      }
    }

    const input = makeBenchInput(sim, t);
    const t0 = performance.now();
    sim.step(input);
    const dtMs = performance.now() - t0;

    tickTimesMs[t] = dtMs;
    totalStepMs += dtMs;

    const drained = sim.events.drain();
    totalEvents += drained.length;
    for (let i = 0; i < drained.length; i++) {
      const ev = drained[i];
      if (ev.type === 'weapon_fired' && ev.weaponId === 'paper_umbrella') {
        umbrellaParries += 1;
      }
    }
  }

  const sorted = Float64Array.from(tickTimesMs).sort();
  const meanMs = totalStepMs / BENCH_TICKS;
  const p50Ms = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  const p99Ms = percentile(sorted, 99);
  const maxMs = sorted[sorted.length - 1];
  const minMs = sorted[0];

  const finalSnap = sim.getSnapshot();
  const avgEnemies = sumEnemiesBefore / BENCH_TICKS;
  const avgProjectiles = sumProjectilesBefore / BENCH_TICKS;
  const avgHazards = sumHazardsBefore / BENCH_TICKS;
  const avgOrbitals = sumOrbitalsBefore / BENCH_TICKS;
  const headroomStatus =
    p99Ms > FRAME_BUDGET_MS
      ? 'FAIL (p99 > 16.67ms 60Hz budget)'
      : p99Ms <= IDEAL_SIM_TARGET_MS
        ? 'PASS (within <5ms ideal sim target)'
        : 'PASS (within 16.67ms 60Hz budget, above 5ms ideal target)';

  const pad = (label: string, val: string) =>
    `| ${label.padEnd(30)} | ${val.padStart(18)} |`;
  const sep = `+${'-'.repeat(32)}+${'-'.repeat(20)}+`;

  console.log('\nInkwick CombatSim M1.2 Full-Roster Mixed Performance Benchmark');
  console.log(
    `Load: >=${TARGET_ENEMIES} mixed enemies (8 species + 4 affixes) + >=${TARGET_PROJECTILES} projectiles + 6 weapons | ${BENCH_TICKS} ticks (10s @ 60Hz)`,
  );
  console.log(sep);
  console.log(pad('Metric', 'Value'));
  console.log(sep);
  console.log(pad('Total sim time (600 ticks)', `${totalStepMs.toFixed(2)} ms`));
  console.log(pad('Min tick', `${minMs.toFixed(3)} ms`));
  console.log(pad('Mean tick', `${meanMs.toFixed(3)} ms`));
  console.log(pad('p50 tick', `${p50Ms.toFixed(3)} ms`));
  console.log(pad('p95 tick', `${p95Ms.toFixed(3)} ms`));
  console.log(pad('p99 tick', `${p99Ms.toFixed(3)} ms`));
  console.log(pad('Max tick', `${maxMs.toFixed(3)} ms`));
  console.log(
    pad('60Hz budget / Ideal target', `${FRAME_BUDGET_MS} / ${IDEAL_SIM_TARGET_MS} ms`),
  );
  console.log(
    pad('Avg enemies / projectiles', `${avgEnemies.toFixed(0)} / ${avgProjectiles.toFixed(0)}`),
  );
  console.log(
    pad('Avg hazards / orbitals', `${avgHazards.toFixed(1)} / ${avgOrbitals.toFixed(1)}`),
  );
  console.log(
    pad(
      'Species / Affixes / Parries',
      `${seenSpecies.size}/8 / ${seenAffixes.size}/4 / ${umbrellaParries}`,
    ),
  );
  console.log(
    pad('Kills / Events drained', `${finalSnap.killsThisRun} / ${totalEvents}`),
  );
  console.log(pad('Final state hash', `0x${sim.getStateHash().toString(16)}`));
  console.log(sep);
  console.log(`Status: ${headroomStatus}\n`);

  if (finalSnap.phase !== 'combat') {
    console.error(
      `ERROR: Benchmark ended early in phase "${finalSnap.phase}" at tick ${finalSnap.tick}`,
    );
    process.exitCode = 1;
    return;
  }

  if (seenSpecies.size < ALL_BENCH_ENEMIES.length) {
    console.error(
      `ERROR: Expected all ${ALL_BENCH_ENEMIES.length} enemy species active, saw ${seenSpecies.size}`,
    );
    process.exitCode = 1;
    return;
  }

  if (seenAffixes.size < ALL_ENEMY_AFFIXES.length) {
    console.error(
      `ERROR: Expected all ${ALL_ENEMY_AFFIXES.length} elite affixes active, saw ${seenAffixes.size}`,
    );
    process.exitCode = 1;
    return;
  }

  if (p99Ms > FRAME_BUDGET_MS) {
    console.error(
      `ERROR: p99 tick (${p99Ms.toFixed(3)} ms) exceeded 60Hz budget (${FRAME_BUDGET_MS} ms)`,
    );
    process.exitCode = 1;
  }
}

runBenchmark();
