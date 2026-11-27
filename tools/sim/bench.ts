import { performance } from 'node:perf_hooks';
import type { InputFrame } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../../src/sim/combat';

const TARGET_ENEMIES = 500;
const TARGET_PROJECTILES = 300;
const TARGET_PLAYER_PROJECTILES = 210;
const BENCH_TICKS = 600; // 10 seconds @ 60Hz
const WARMUP_TICKS = 60;
const FRAME_BUDGET_MS = 16.67;
const IDEAL_SIM_TARGET_MS = 5.0;

function populateEntities(sim: CombatSim, rng: SeededRng): void {
  const snap = sim.getSnapshot();
  const minX = DEFAULT_ARENA_CONFIG.wallInset + 24;
  const maxX = DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - 24;
  const minY = DEFAULT_ARENA_CONFIG.wallInset + 24;
  const maxY = DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - 24;

  // Keep enemy population strictly at 500 ink_spirit
  const missingEnemies = TARGET_ENEMIES - snap.enemies.length;
  for (let i = 0; i < missingEnemies; i++) {
    const x = rng.nextFloat(minX, maxX);
    const y = rng.nextFloat(minY, maxY);
    sim.spawnEnemy('ink_spirit', x, y, false);
  }

  // Keep active projectile population strictly at 300 (mix of player & enemy projectiles)
  let playerProjCount = 0;
  for (let i = 0; i < snap.projectiles.length; i++) {
    if (snap.projectiles[i].owner === 'player') {
      playerProjCount += 1;
    }
  }

  const missingProjectiles = TARGET_PROJECTILES - snap.projectiles.length;
  for (let i = 0; i < missingProjectiles; i++) {
    const isPlayerProj = playerProjCount < TARGET_PLAYER_PROJECTILES;
    if (isPlayerProj) playerProjCount += 1;

    const angle = rng.nextFloat(0, Math.PI * 2);
    const speed = isPlayerProj ? 420 : 240;
    const x = isPlayerProj
      ? snap.player.x + Math.cos(angle) * 20
      : rng.nextFloat(minX, maxX);
    const y = isPlayerProj
      ? snap.player.y + Math.sin(angle) * 20
      : rng.nextFloat(minY, maxY);

    sim.spawnProjectile({
      owner: isPlayerProj ? 'player' : 'enemy',
      weaponId: isPlayerProj ? 'talisman_dart' : undefined,
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      radius: 6,
      damage: isPlayerProj ? 8 : 5,
      pierceLeft: isPlayerProj ? 2 : 0,
      bouncesLeft: isPlayerProj ? 2 : 1,
      lifetime: isPlayerProj ? 2.5 : 3.0,
      maxLifetime: isPlayerProj ? 2.5 : 3.0,
      knockback: isPlayerProj ? 90 : 0,
      critChance: isPlayerProj ? 0.1 : 0,
      critMult: isPlayerProj ? 1.75 : 1,
    });
  }
}

function makeBenchInput(tick: number): InputFrame {
  const angle = (tick / 60) * 1.5;
  return {
    moveX: Math.cos(angle),
    moveY: Math.sin(angle * 0.75),
    dash: tick > 0 && tick % 90 === 0,
  };
}

function percentile(sorted: Float64Array, p: number): number {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function createBenchSim(seed: string): CombatSim {
  return new CombatSim({
    seed,
    nightDurationSec: 60,
    startingStats: {
      maxHp: 1_000_000,
      armor: 5,
      dodge: 0.1,
    },
  });
}

function runBenchmark(): void {
  // 1) Warmup pass so V8 JIT optimizes hot simulation loops before sampling
  const warmupSim = createBenchSim('inkwick-bench-warmup');
  const warmupRng = new SeededRng('inkwick-bench-warmup-pop');
  for (let t = 0; t < WARMUP_TICKS; t++) {
    populateEntities(warmupSim, warmupRng);
    warmupSim.step(makeBenchInput(t));
    warmupSim.events.drain();
  }

  // 2) Measured 600-tick benchmark (500 enemies + 300 active projectiles every tick)
  const sim = createBenchSim('inkwick-bench-main');
  const popRng = new SeededRng('inkwick-bench-main-pop');
  const tickTimesMs = new Float64Array(BENCH_TICKS);

  let totalStepMs = 0;
  let sumEnemiesBefore = 0;
  let sumProjectilesBefore = 0;
  let totalEvents = 0;

  for (let t = 0; t < BENCH_TICKS; t++) {
    // Replenish outside timed step so every measured tick processes full load
    populateEntities(sim, popRng);
    const preSnap = sim.getSnapshot();
    sumEnemiesBefore += preSnap.enemies.length;
    sumProjectilesBefore += preSnap.projectiles.length;

    const input = makeBenchInput(t);
    const t0 = performance.now();
    sim.step(input);
    const dtMs = performance.now() - t0;

    tickTimesMs[t] = dtMs;
    totalStepMs += dtMs;
    totalEvents += sim.events.drain().length;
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
  const headroomStatus =
    p99Ms > FRAME_BUDGET_MS
      ? 'FAIL (p99 > 16.67ms 60Hz budget)'
      : p99Ms <= IDEAL_SIM_TARGET_MS
        ? 'PASS (within <5ms ideal sim target)'
        : 'PASS (within 16.67ms 60Hz budget, above 5ms ideal target)';

  const pad = (label: string, val: string) => `| ${label.padEnd(28)} | ${val.padStart(16)} |`;
  const sep = `+${'-'.repeat(30)}+${'-'.repeat(18)}+`;

  console.log('\nInkwick CombatSim Headless Performance Benchmark');
  console.log(
    `Load: ${TARGET_ENEMIES} ink_spirit + ${TARGET_PROJECTILES} active projectiles | ${BENCH_TICKS} ticks (10s @ 60Hz)`,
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
  console.log(pad('60Hz budget / Ideal target', `${FRAME_BUDGET_MS} / ${IDEAL_SIM_TARGET_MS} ms`));
  console.log(pad('Avg enemies / projectiles', `${avgEnemies.toFixed(0)} / ${avgProjectiles.toFixed(0)}`));
  console.log(pad('Kills / Events drained', `${finalSnap.killsThisRun} / ${totalEvents}`));
  console.log(pad('Final state hash', `0x${sim.getStateHash().toString(16)}`));
  console.log(sep);
  console.log(`Status: ${headroomStatus}\n`);

  if (finalSnap.phase !== 'combat') {
    console.error(`ERROR: Benchmark ended early in phase "${finalSnap.phase}" at tick ${finalSnap.tick}`);
    process.exitCode = 1;
    return;
  }

  if (p99Ms > FRAME_BUDGET_MS) {
    console.error(`ERROR: p99 tick (${p99Ms.toFixed(3)} ms) exceeded 60Hz budget (${FRAME_BUDGET_MS} ms)`);
    process.exitCode = 1;
  }
}

runBenchmark();
