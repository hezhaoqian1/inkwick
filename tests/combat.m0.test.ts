import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIXED_DT, type InputFrame, type SimEvent } from '../src/sim/contracts';
import {
  CombatSim,
  computeMitigatedDamage,
  DASH_DURATION_SEC,
  DASH_INVULN_SEC,
  DASH_MAX_CHARGES,
  DASH_RECHARGE_SEC,
  DASH_SPEED,
  DEFAULT_ARENA_CONFIG,
  DEFAULT_PLAYER_STATS,
  DODGE_CAP,
  ENEMY_DEFS,
  HURT_INVULN_SEC,
  INTEREST_DIVISOR,
  MAX_INTEREST_PER_NIGHT,
  NIGHT_1_DURATION_SEC,
  PLAYER_RADIUS,
  WEAPON_DEFS,
} from '../src/sim/combat';

const IDLE_INPUT: InputFrame = { moveX: 0, moveY: 0, dash: false };

function stepTicks(sim: CombatSim, ticks: number, input: InputFrame = IDLE_INPUT): void {
  for (let i = 0; i < ticks; i++) {
    sim.step(input);
  }
}

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Strip JS/TS comments while preserving string and template literals so imports like
 * `import 'phaser'` remain visible while doc comments like `ZERO Phaser imports` do not false-positive.
 */
function stripCommentsPreserveStrings(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (_match, literal: string | undefined) => (literal !== undefined ? literal : ''),
  );
}

/**
 * Helper to grant at least `targetInk` drops cleanly through CombatSim's public API
 * by killing ink_spirit enemies directly on top of the player with a piercing projectile.
 */
function farmInkDrops(sim: CombatSim, targetInk: number): number {
  let guard = 0;
  while (sim.getSnapshot().inkDrops < targetInk && guard < 300) {
    const snap = sim.getSnapshot();
    const need = Math.min(20, Math.max(1, Math.ceil((targetInk - snap.inkDrops) / 1.5)));
    for (let i = 0; i < need; i++) {
      sim.spawnEnemy('ink_spirit', snap.player.x, snap.player.y, false);
    }
    sim.spawnProjectile({
      owner: 'player',
      x: snap.player.x,
      y: snap.player.y,
      vx: 0,
      vy: 0,
      radius: 40,
      damage: 999,
      pierceLeft: 999,
      bouncesLeft: 0,
      lifetime: 0.1,
      maxLifetime: 0.1,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE_INPUT);
    sim.events.drain();
    guard += 1;
  }
  return sim.getSnapshot().inkDrops;
}

describe('Architectural purity guard (src/sim)', () => {
  it('contains zero references to phaser, Math.random, Date.now, performance.now, window., or document.', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const simRoot = resolve(here, '../src/sim');
    const files = collectTsFiles(simRoot);

    expect(files.length).toBeGreaterThanOrEqual(5);

    const codeForbidden: ReadonlyArray<{ label: string; pattern: RegExp }> = [
      { label: 'phaser', pattern: /phaser/i },
      { label: 'Math.random', pattern: /\bMath\.random\b/ },
      { label: 'Date.now', pattern: /\bDate\.now\b/ },
      { label: 'performance.now', pattern: /\bperformance\.now\b/ },
      { label: 'window.', pattern: /\bwindow\./ },
      { label: 'document.', pattern: /\bdocument\./ },
    ];

    const rawForbidden: ReadonlyArray<{ label: string; pattern: RegExp }> = [
      { label: 'phaser (lowercase)', pattern: /phaser/ },
      { label: 'Math.random', pattern: /Math\.random/ },
      { label: 'Date.now', pattern: /Date\.now/ },
      { label: 'performance.now', pattern: /performance\.now/ },
      { label: 'window.', pattern: /window\./ },
      { label: 'document.', pattern: /document\./ },
    ];

    const violations: string[] = [];
    for (const file of files) {
      const raw = readFileSync(file, 'utf8');
      const code = stripCommentsPreserveStrings(raw);
      const rel = relative(simRoot, file);

      for (const rule of codeForbidden) {
        if (rule.pattern.test(code)) {
          violations.push(`${rel}: forbidden token "${rule.label}" in code`);
        }
      }
      for (const rule of rawForbidden) {
        if (rule.pattern.test(raw)) {
          violations.push(`${rel}: forbidden token "${rule.label}" in file`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('M0 Movement & Arena Boundaries', () => {
  it('moves along cardinal directions at exact 240 px/s', () => {
    const directions: ReadonlyArray<{ dx: number; dy: number }> = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 },
    ];

    for (const { dx, dy } of directions) {
      const sim = new CombatSim({ seed: 'move-cardinal', startingWeapons: [] });
      const startX = sim.getSnapshot().player.x;
      const startY = sim.getSnapshot().player.y;

      // 60 ticks = 1.0s
      stepTicks(sim, 60, { moveX: dx, moveY: dy, dash: false });
      const p = sim.getSnapshot().player;

      expect(p.x - startX).toBeCloseTo(dx * DEFAULT_PLAYER_STATS.moveSpeed, 6);
      expect(p.y - startY).toBeCloseTo(dy * DEFAULT_PLAYER_STATS.moveSpeed, 6);
      expect(Math.hypot(p.vx, p.vy)).toBeCloseTo(240, 6);
    }
  });

  it('normalizes diagonal movement so speed matches cardinal 240 px/s (not sqrt(2)x)', () => {
    const diagonals: ReadonlyArray<{ dx: number; dy: number }> = [
      { dx: 1, dy: 1 },
      { dx: -1, dy: 1 },
      { dx: 1, dy: -1 },
      { dx: -1, dy: -1 },
    ];

    for (const { dx, dy } of diagonals) {
      const sim = new CombatSim({ seed: 'move-diag', startingWeapons: [] });
      const startX = sim.getSnapshot().player.x;
      const startY = sim.getSnapshot().player.y;

      stepTicks(sim, 60, { moveX: dx, moveY: dy, dash: false });
      const p = sim.getSnapshot().player;
      const dist = Math.hypot(p.x - startX, p.y - startY);

      expect(Math.hypot(p.vx, p.vy)).toBeCloseTo(240, 6);
      expect(dist).toBeCloseTo(240, 5);
      expect(dist).toBeLessThan(240 * Math.SQRT2 - 50);
      expect(p.x - startX).toBeCloseTo((dx * 240) / Math.SQRT2, 5);
      expect(p.y - startY).toBeCloseTo((dy * 240) / Math.SQRT2, 5);
    }
  });

  it('clamps player position strictly at wallInset + player.radius on all four edges', () => {
    const minX = DEFAULT_ARENA_CONFIG.wallInset + PLAYER_RADIUS;
    const maxX = DEFAULT_ARENA_CONFIG.width - DEFAULT_ARENA_CONFIG.wallInset - PLAYER_RADIUS;
    const minY = DEFAULT_ARENA_CONFIG.wallInset + PLAYER_RADIUS;
    const maxY = DEFAULT_ARENA_CONFIG.height - DEFAULT_ARENA_CONFIG.wallInset - PLAYER_RADIUS;

    const cases: ReadonlyArray<{ input: InputFrame; check: (x: number, y: number) => void }> = [
      {
        input: { moveX: -1, moveY: 0, dash: false },
        check: (x) => expect(x).toBe(minX),
      },
      {
        input: { moveX: 1, moveY: 0, dash: false },
        check: (x) => expect(x).toBe(maxX),
      },
      {
        input: { moveX: 0, moveY: -1, dash: false },
        check: (_, y) => expect(y).toBe(minY),
      },
      {
        input: { moveX: 0, moveY: 1, dash: false },
        check: (_, y) => expect(y).toBe(maxY),
      },
    ];

    for (const c of cases) {
      const sim = new CombatSim({
        seed: 'bounds',
        startingWeapons: [],
        startingStats: { maxHp: 10_000, moveSpeed: 1000 },
      });
      // 120 ticks @ 1000 px/s = 2000px > half arena (800px), guaranteed to hit wall
      stepTicks(sim, 120, c.input);
      // Also dash directly into the wall
      sim.step({ ...c.input, dash: true });
      stepTicks(sim, 12, c.input);

      const p = sim.getSnapshot().player;
      c.check(p.x, p.y);
      expect(p.x).toBeGreaterThanOrEqual(minX);
      expect(p.x).toBeLessThanOrEqual(maxX);
      expect(p.y).toBeGreaterThanOrEqual(minY);
      expect(p.y).toBeLessThanOrEqual(maxY);
    }
  });
});

describe('M0 Dash Mechanics', () => {
  it('starts with 2 charges, consumes 1 on dash, emits player_dashed, applies burst speed & i-frames', () => {
    const sim = new CombatSim({ seed: 'dash-core', startingWeapons: [] });
    sim.events.drain(); // clear night_started

    expect(sim.getSnapshot().player.dashCharges).toBe(DASH_MAX_CHARGES);
    expect(sim.getSnapshot().player.maxDashCharges).toBe(2);

    const startX = sim.getSnapshot().player.x;
    const startY = sim.getSnapshot().player.y;

    // Place an enemy right along the dash path to test i-frames
    sim.spawnEnemy('ink_spirit', startX + 20, startY, false);

    sim.step({ moveX: 1, moveY: 0, dash: true });

    const snap1 = sim.getSnapshot();
    expect(snap1.player.dashCharges).toBe(1);
    expect(Math.hypot(snap1.player.vx, snap1.player.vy)).toBeCloseTo(DASH_SPEED, 6);
    expect(snap1.player.x).toBeCloseTo(startX + DASH_SPEED * FIXED_DT, 6);
    expect(snap1.player.invulnTimer).toBeCloseTo(DASH_INVULN_SEC, 6);
    expect(snap1.player.hp).toBe(snap1.player.maxHp);

    const events1 = sim.events.drain();
    const dashEvents = events1.filter((e) => e.type === 'player_dashed');
    expect(dashEvents).toHaveLength(1);
    expect(dashEvents[0]).toMatchObject({
      type: 'player_dashed',
      tick: 1,
      x: startX,
      y: startY,
      dirX: 1,
      dirY: 0,
    });
    expect(events1.filter((e) => e.type === 'player_damaged')).toHaveLength(0);

    // During remaining ticks of 0.15s dash (ticks 2..9), keep an enemy directly on top of player:
    // contact damage MUST be prevented by dash i-frames, and second dash press mid-dash must be ignored.
    const activeTicks = Math.round(DASH_DURATION_SEC / FIXED_DT); // 9 ticks
    for (let t = 2; t <= activeTicks; t++) {
      const cur = sim.getSnapshot().player;
      sim.spawnEnemy('ink_spirit', cur.x, cur.y, false);
      sim.step({ moveX: 1, moveY: 0, dash: t === 3 });
      expect(sim.getSnapshot().player.hp).toBe(snap1.player.maxHp);
      expect(sim.getSnapshot().player.dashCharges).toBe(1); // mid-dash press ignored
    }

    const midEvents = sim.events.drain();
    expect(midEvents.filter((e) => e.type === 'player_damaged')).toHaveLength(0);
    expect(midEvents.filter((e) => e.type === 'player_dashed')).toHaveLength(0);
  });

  it('defaults dash direction to facing direction when no directional key is held', () => {
    const sim = new CombatSim({ seed: 'dash-facing', startingWeapons: [] });
    sim.events.drain();

    // Default initial facing is (1, 0)
    sim.step({ moveX: 0, moveY: 0, dash: true });
    let dashed = sim.events.drain().filter((e) => e.type === 'player_dashed');
    expect(dashed).toHaveLength(1);
    expect(dashed[0]).toMatchObject({ dirX: 1, dirY: 0 });

    // Wait for dash to finish, move strictly upward so facing becomes (0, -1)
    stepTicks(sim, 15, IDLE_INPUT);
    stepTicks(sim, 3, { moveX: 0, moveY: -1, dash: false });
    expect(sim.getSnapshot().player.facingX).toBeCloseTo(0, 6);
    expect(sim.getSnapshot().player.facingY).toBeCloseTo(-1, 6);
    sim.events.drain();

    // Release directional keys and press dash -> must dash along (0, -1)
    sim.step({ moveX: 0, moveY: 0, dash: true });
    dashed = sim.events.drain().filter((e) => e.type === 'player_dashed');
    expect(dashed).toHaveLength(1);
    expect(dashed[0]).toMatchObject({ dirX: 0, dirY: -1 });
    expect(sim.getSnapshot().player.vy).toBeCloseTo(-DASH_SPEED, 6);
  });

  it('recharges dash charges at 1.2s per charge back to max 2 and blocks dashing at 0 charges', () => {
    const sim = new CombatSim({
      seed: 'dash-recharge',
      startingWeapons: [],
      startingStats: { maxHp: 10_000 },
    });
    sim.events.drain();

    const rechargeTicks = Math.round(DASH_RECHARGE_SEC / FIXED_DT); // 72 ticks

    // Consume charge 1
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.getSnapshot().player.dashCharges).toBe(1);

    // Wait 71 ticks: not yet recharged
    stepTicks(sim, rechargeTicks - 1, IDLE_INPUT);
    expect(sim.getSnapshot().player.dashCharges).toBe(1);

    // Tick 72 after dash: recharged back to 2
    sim.step(IDLE_INPUT);
    expect(sim.getSnapshot().player.dashCharges).toBe(2);
    expect(sim.getSnapshot().player.dashRechargeTimer).toBe(0);

    // Now consume both charges back-to-back
    sim.step({ moveX: 1, moveY: 0, dash: true }); // charges = 1
    stepTicks(sim, 12, IDLE_INPUT); // let active dash end cleanly
    sim.step({ moveX: 1, moveY: 0, dash: true }); // charges = 0
    expect(sim.getSnapshot().player.dashCharges).toBe(0);

    // Wait for dash burst to end, then attempt a 3rd dash while at 0 charges -> ignored
    stepTicks(sim, 12, IDLE_INPUT);
    sim.events.drain();
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.events.drain().filter((e) => e.type === 'player_dashed')).toHaveLength(0);

    // Advance enough ticks to finish recharging both charges (total >= 144 ticks from first dash)
    stepTicks(sim, rechargeTicks * 2, IDLE_INPUT);
    expect(sim.getSnapshot().player.dashCharges).toBe(2);
    expect(sim.getSnapshot().player.dashRechargeTimer).toBe(0);
  });

  it('ends active dash burst and dash i-frames after exactly 0.15s (9 ticks @ 60Hz)', () => {
    const sim = new CombatSim({ seed: 'dash-exact-9-ticks', startingWeapons: [] });
    const startX = sim.getSnapshot().player.x;
    const expectedTicks = Math.round(DASH_DURATION_SEC / FIXED_DT); // 9

    // Tick 1: initiate dash right
    sim.step({ moveX: 1, moveY: 0, dash: true });
    // Ticks 2..9: remaining 8 ticks of 0.15s dash
    stepTicks(sim, expectedTicks - 1, IDLE_INPUT);

    expect(sim.getSnapshot().player.x).toBeCloseTo(startX + DASH_SPEED * DASH_DURATION_SEC, 5);
    expect(sim.getSnapshot().player.dashActiveTimer).toBe(0);

    // Tick 10 (after 0.15s has elapsed): player should no longer be dashing or dash-invulnerable
    const posAfter9 = sim.getSnapshot().player.x;
    sim.spawnEnemy('ink_spirit', posAfter9, sim.getSnapshot().player.y, false);
    sim.events.drain();
    sim.step(IDLE_INPUT);

    expect(sim.getSnapshot().player.vx).toBe(0);
    expect(sim.getSnapshot().player.x).toBeCloseTo(posAfter9, 6);
    expect(sim.getSnapshot().player.invulnTimer).toBeGreaterThanOrEqual(0);
    // Contact damage should now land because 0.15s dash i-frames expired
    const damaged = sim.events.drain().filter((e) => e.type === 'player_damaged');
    expect(damaged).toHaveLength(1);
  });
});

describe('M0 Auto-Aim Brush Edge Weapon', () => {
  it('targets nearest enemy in range and does not fire when all enemies are out of range', () => {
    const sim = new CombatSim({
      seed: 'weapon-range',
      startingStats: { critChance: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const brushRange = WEAPON_DEFS.brush_edge.rangePx; // 125
    const spiritR = ENEMY_DEFS.ink_spirit.radius; // 17

    // Enemy strictly beyond effectiveRange + enemy.radius (142px)
    sim.spawnEnemy('ink_spirit', p.x + brushRange + spiritR + 20, p.y, false);
    sim.step(IDLE_INPUT);
    expect(sim.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(0);

    // Add two enemies within range: one at +110px (farther) and one at -70px (nearer)
    sim.spawnEnemy('ink_spirit', p.x + 110, p.y, false);
    const nearer = sim.spawnEnemy('ink_spirit', p.x - 70, p.y, false);
    const nearerStartX = nearer.x;
    const nearerStartY = nearer.y;

    sim.step(IDLE_INPUT);
    const events = sim.events.drain();
    const fired = events.filter((e) => e.type === 'weapon_fired');
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({
      type: 'weapon_fired',
      weaponId: 'brush_edge',
      targetX: nearerStartX,
      targetY: nearerStartY,
    });
  });

  it('sweeps 120° arc hitting multiple frontal enemies, misses behind, and applies knockback', () => {
    const sim = new CombatSim({
      seed: 'weapon-arc',
      startingStats: { critChance: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;

    // Nearest enemy directly to the right (0°): establishes aimAngle = 0
    const center = sim.spawnEnemy('ink_spirit', p.x + 70, p.y, false);
    // Two more enemies at +40° and -40° (inside 120° = ±60° arc)
    const upper = sim.spawnEnemy(
      'ink_spirit',
      p.x + Math.cos((40 * Math.PI) / 180) * 90,
      p.y + Math.sin((40 * Math.PI) / 180) * 90,
      false,
    );
    const lower = sim.spawnEnemy(
      'ink_spirit',
      p.x + Math.cos((-40 * Math.PI) / 180) * 90,
      p.y + Math.sin((-40 * Math.PI) / 180) * 90,
      false,
    );
    // Enemy behind player (180°, dist = 85 > p.radius + e.radius + 8 = 41): MUST NOT be hit
    const behind = sim.spawnEnemy('ink_spirit', p.x - 85, p.y, false);
    const centerStartX = center.x;

    sim.step(IDLE_INPUT);
    const events = sim.events.drain();

    const firedIdx = events.findIndex((e) => e.type === 'weapon_fired');
    const dmgEvents = events.filter((e) => e.type === 'damage_dealt');
    expect(firedIdx).toBeGreaterThanOrEqual(0);
    expect(dmgEvents).toHaveLength(3);

    const hitIds = dmgEvents.map((e) => e.enemyId).sort((a, b) => a - b);
    expect(hitIds).toEqual([center.id, upper.id, lower.id].sort((a, b) => a - b));

    // All three front enemies took 18 base damage; behind enemy untouched
    const baseHp = ENEMY_DEFS.ink_spirit.baseHp;
    const baseDmg = WEAPON_DEFS.brush_edge.baseDamage;
    expect(center.hp).toBe(baseHp - baseDmg);
    expect(upper.hp).toBe(baseHp - baseDmg);
    expect(lower.hp).toBe(baseHp - baseDmg);
    expect(behind.hp).toBe(baseHp);

    // Knockback pushed center enemy away from player (+x direction)
    expect(center.knockVx).toBeGreaterThan(0);
    expect(center.x).toBeGreaterThan(centerStartX);
  });

  it('respects cooldown, scales by weapon tier, and rolls crits deterministically with RNG', () => {
    // 1) Cooldown enforcement (no firing during cooldown window, fires again after)
    const simCd = new CombatSim({
      seed: 'weapon-cd',
      startingStats: { critChance: 0, maxHp: 10_000 },
    });
    simCd.events.drain();
    const p = simCd.getSnapshot().player;
    const target = simCd.spawnEnemy('ink_spirit', p.x + 80, p.y, false);
    target.hp = 1000;
    target.maxHp = 1000;

    simCd.step(IDLE_INPUT);
    expect(simCd.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(1);

    // During ticks 2..33 (0.533s < 0.55s), weapon must NOT fire
    const cdTicks = Math.round(WEAPON_DEFS.brush_edge.cooldownSec / FIXED_DT); // 33
    stepTicks(simCd, cdTicks - 1, IDLE_INPUT);
    expect(simCd.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(0);

    // Within a couple ticks after cooldown, weapon fires again
    stepTicks(simCd, 3, IDLE_INPUT);
    expect(simCd.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(1);

    // 2) Guaranteed crit (critChance = 1) vs zero crit (critChance = 0) & Tier 2 scaling
    const simCrit = new CombatSim({
      seed: 'weapon-crit-1',
      startingStats: { critChance: 1 },
      startingWeapons: [{ id: 'brush_edge', tier: 2, cooldownRemaining: 0 }],
    });
    simCrit.events.drain();
    const pc = simCrit.getSnapshot().player;
    simCrit.spawnEnemy('ink_spirit', pc.x + 60, pc.y, false);
    simCrit.step(IDLE_INPUT);
    const critDmg = simCrit.events.drain().filter((e) => e.type === 'damage_dealt');
    expect(critDmg).toHaveLength(1);
    expect(critDmg[0].crit).toBe(true);
    // 18 * 1.5 (T2) * 1.75 (critMult) = 47.25 -> 47
    expect(critDmg[0].amount).toBe(
      Math.round(
        WEAPON_DEFS.brush_edge.baseDamage *
          WEAPON_DEFS.brush_edge.tierDamageScale[2] *
          WEAPON_DEFS.brush_edge.critMult,
      ),
    );

    // 3) Probabilistic crit (critChance = 0.5) is identical across two same-seed runs
    const runCritTrace = (seed: string): boolean[] => {
      const s = new CombatSim({ seed, startingStats: { critChance: 0.5 } });
      s.events.drain();
      const sp = s.getSnapshot().player;
      for (let i = 0; i < 12; i++) {
        const e = s.spawnEnemy('ink_spirit', sp.x + 55 + i * 2, sp.y, false);
        e.hp = 500;
      }
      s.step(IDLE_INPUT);
      return s.events
        .drain()
        .filter((ev) => ev.type === 'damage_dealt')
        .map((ev) => ev.crit);
    };

    const traceA = runCritTrace('crit-determinism');
    const traceB = runCritTrace('crit-determinism');
    expect(traceA).toHaveLength(12);
    expect(traceA).toEqual(traceB);
    expect(traceA.some((c) => c)).toBe(true);
    expect(traceA.some((c) => !c)).toBe(true);
  });

  it('fires brush_edge again on exact cooldown tick (+33 ticks = 0.55s @ 60Hz)', () => {
    const sim = new CombatSim({
      seed: 'weapon-exact-cd',
      startingStats: { critChance: 0, maxHp: 10_000 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const dummy = sim.spawnEnemy('ink_spirit', p.x + 80, p.y, false);
    dummy.hp = 1000;

    // Tick 1: fires and sets cooldownRemaining = 0.55
    sim.step(IDLE_INPUT);
    expect(sim.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(1);

    // 32 ticks later (tick 33): still on cooldown
    stepTicks(sim, 32, IDLE_INPUT);
    expect(sim.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(0);

    // 33rd tick after fire (tick 34, exact +0.55s elapsed): must fire again
    sim.step(IDLE_INPUT);
    expect(sim.events.drain().filter((e) => e.type === 'weapon_fired')).toHaveLength(1);
  });
});

describe('M0 Enemy (ink_spirit), Contact Mitigation & Ink Drops', () => {
  it('spawns ink_spirit safely away from player even when player stands near a corner', () => {
    const sim = new CombatSim({
      seed: 'safe-spawn',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, moveSpeed: 1000 },
    });

    // Move player into top-left corner
    stepTicks(sim, 90, { moveX: -1, moveY: -1, dash: false });
    const seenIds = new Set<number>(sim.getSnapshot().enemies.map((e) => e.id));
    let observedSpawns = 0;

    // Observe newly spawned enemies over next 10 seconds
    for (let t = 0; t < 600; t++) {
      sim.step(IDLE_INPUT);
      const snap = sim.getSnapshot();
      for (const e of snap.enemies) {
        if (!seenIds.has(e.id)) {
          seenIds.add(e.id);
          observedSpawns += 1;
          const dist = Math.hypot(e.x - snap.player.x, e.y - snap.player.y);
          // Anchor is >= 330px; pack jitter is at most 54px -> always >= 276px away
          expect(dist).toBeGreaterThanOrEqual(270);
        }
      }
    }
    expect(observedSpawns).toBeGreaterThanOrEqual(8);
  });

  it('chases player and separates overlapping enemies via spatial hash', () => {
    // 1) Chase test
    const chaseSim = new CombatSim({ seed: 'enemy-chase', startingWeapons: [] });
    const cp = chaseSim.getSnapshot().player;
    const chaser = chaseSim.spawnEnemy('ink_spirit', cp.x + 300, cp.y, false);
    const startDist = Math.hypot(chaser.x - cp.x, chaser.y - cp.y);

    stepTicks(chaseSim, 30, IDLE_INPUT); // 0.5s @ 96 px/s = 48px closer
    const endDist = Math.hypot(chaser.x - cp.x, chaser.y - cp.y);
    expect(endDist).toBeLessThan(startDist);
    expect(startDist - endDist).toBeCloseTo(ENEMY_DEFS.ink_spirit.baseSpeed * 0.5, 1);

    // 2) Exact-stack separation test via spatial hash
    const sepSim = new CombatSim({ seed: 'enemy-sep', startingWeapons: [] });
    const sp = sepSim.getSnapshot().player;
    const e1 = sepSim.spawnEnemy('ink_spirit', sp.x + 350, sp.y, false);
    const e2 = sepSim.spawnEnemy('ink_spirit', sp.x + 350, sp.y, false);
    expect(Math.hypot(e1.x - e2.x, e1.y - e2.y)).toBe(0);

    stepTicks(sepSim, 10, IDLE_INPUT);
    const distAfter = Math.hypot(e1.x - e2.x, e1.y - e2.y);
    expect(distAfter).toBeGreaterThan(5);
  });

  it('applies contact damage mitigated by armor, evaded by dodge (with cap), and blocked by hurt invuln', () => {
    const rawContact = ENEMY_DEFS.ink_spirit.baseContactDamage; // 10

    // 1) Armor mitigation
    const simArmor0 = new CombatSim({
      seed: 'dmg-armor-0',
      startingWeapons: [],
      startingStats: { armor: 0, dodge: 0 },
    });
    simArmor0.events.drain();
    const p0 = simArmor0.getSnapshot().player;
    simArmor0.spawnEnemy('ink_spirit', p0.x, p0.y, false);
    simArmor0.step(IDLE_INPUT);
    expect(simArmor0.getSnapshot().player.hp).toBe(100 - rawContact);

    const simArmor15 = new CombatSim({
      seed: 'dmg-armor-15',
      startingWeapons: [],
      startingStats: { armor: 15, dodge: 0 },
    });
    simArmor15.events.drain();
    const p15 = simArmor15.getSnapshot().player;
    simArmor15.spawnEnemy('ink_spirit', p15.x, p15.y, false);
    simArmor15.step(IDLE_INPUT);
    const expectedMitigated = computeMitigatedDamage(rawContact, 15);
    expect(expectedMitigated).toBe(5);
    expect(simArmor15.getSnapshot().player.hp).toBe(100 - expectedMitigated);

    // Extreme armor still takes min 1 damage
    const simArmorHuge = new CombatSim({
      seed: 'dmg-armor-huge',
      startingWeapons: [],
      startingStats: { armor: 1000, dodge: 0 },
    });
    const ph = simArmorHuge.getSnapshot().player;
    simArmorHuge.spawnEnemy('ink_spirit', ph.x, ph.y, false);
    simArmorHuge.step(IDLE_INPUT);
    expect(simArmorHuge.getSnapshot().player.hp).toBe(99);

    // 2) Dodge evasion + DODGE_CAP enforcement (even dodge: 1.0 caps at 0.65)
    const simDodge = new CombatSim({
      seed: 'dmg-dodge-test',
      startingWeapons: [],
      startingStats: { maxHp: 10_000, dodge: 1.0 },
    });
    simDodge.events.drain();
    const pd = simDodge.getSnapshot().player;
    simDodge.spawnEnemy('ink_spirit', pd.x, pd.y, false);
    let dodgedCount = 0;
    let hitCount = 0;
    for (let t = 0; t < 1200; t++) {
      simDodge.step(IDLE_INPUT);
      const evs = simDodge.events.drain().filter((e) => e.type === 'player_damaged');
      for (const ev of evs) {
        if (ev.dodged) {
          expect(ev.amount).toBe(0);
          dodgedCount += 1;
        } else {
          expect(ev.amount).toBe(rawContact);
          hitCount += 1;
        }
      }
    }
    expect(DODGE_CAP).toBe(0.65);
    expect(dodgedCount + hitCount).toBeGreaterThanOrEqual(40);
    expect(dodgedCount).toBeGreaterThan(0);
    expect(hitCount).toBeGreaterThan(0);

    // 3) Hurt invulnerability (0.4s) blocks subsequent hits immediately after taking damage
    const simInvuln = new CombatSim({
      seed: 'dmg-hurt-invuln',
      startingWeapons: [],
      startingStats: { armor: 0, dodge: 0 },
    });
    simInvuln.events.drain();
    const pi = simInvuln.getSnapshot().player;
    simInvuln.spawnEnemy('ink_spirit', pi.x, pi.y, false);
    simInvuln.step(IDLE_INPUT);
    expect(simInvuln.getSnapshot().player.hp).toBe(90);
    expect(simInvuln.getSnapshot().player.invulnTimer).toBeCloseTo(HURT_INVULN_SEC, 6);
    simInvuln.events.drain();

    // Spawn fresh overlapping enemies every tick during the 0.4s window (23 ticks)
    const hurtTicks = Math.round(HURT_INVULN_SEC / FIXED_DT); // 24
    for (let t = 1; t < hurtTicks; t++) {
      simInvuln.spawnEnemy('ink_spirit', pi.x, pi.y, false);
      simInvuln.step(IDLE_INPUT);
    }
    expect(simInvuln.getSnapshot().player.hp).toBe(90);
    expect(simInvuln.events.drain().filter((e) => e.type === 'player_damaged')).toHaveLength(0);

    // Once hurt invuln expires, player can be damaged again
    stepTicks(simInvuln, 3, IDLE_INPUT);
    expect(simInvuln.getSnapshot().player.hp).toBeLessThan(90);
  });

  it('expires hurt invulnerability after exactly 0.4s (24 ticks @ 60Hz)', () => {
    const sim = new CombatSim({
      seed: 'hurt-exact-24',
      startingWeapons: [],
      startingStats: { armor: 0, dodge: 0 },
    });
    const p = sim.getSnapshot().player;

    // Tick 1: take contact hit -> invulnTimer = 0.4
    sim.spawnEnemy('ink_spirit', p.x, p.y, false);
    sim.step(IDLE_INPUT);
    expect(sim.getSnapshot().player.hp).toBe(90);

    // Ticks 2..24 (23 ticks): still invulnerable
    stepTicks(sim, 23, IDLE_INPUT);
    expect(sim.getSnapshot().player.hp).toBe(90);

    // Tick 25 (24th decrement = exact 0.4s elapsed): invuln expired so fresh contact lands immediately
    sim.spawnEnemy('ink_spirit', p.x, p.y, false);
    sim.events.drain();
    sim.step(IDLE_INPUT);
    expect(sim.getSnapshot().player.hp).toBe(80);
    expect(sim.events.drain().filter((e) => e.type === 'player_damaged')).toHaveLength(1);
    expect(sim.getSnapshot().player.invulnTimer).toBeCloseTo(HURT_INVULN_SEC, 6);
  });

  it('spawns ink drops on enemy death, emits enemy_killed, and magnetizes/collects within pickupRange', () => {
    const sim = new CombatSim({
      seed: 'drops-pickup',
      startingWeapons: [],
      startingStats: { pickupRange: 95 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;

    // 1) Kill an enemy OUTSIDE pickupRange (250px away): drops stay unmagnetized & uncollected
    const farEnemy = sim.spawnEnemy('ink_spirit', p.x + 250, p.y, false);
    sim.spawnProjectile({
      owner: 'player',
      x: farEnemy.x,
      y: farEnemy.y,
      vx: 0,
      vy: 0,
      radius: 25,
      damage: 200,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.1,
      maxLifetime: 0.1,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE_INPUT);

    const killEvents = sim.events.drain().filter((e) => e.type === 'enemy_killed');
    expect(killEvents).toHaveLength(1);
    expect(killEvents[0]).toMatchObject({
      type: 'enemy_killed',
      enemyId: farEnemy.id,
      kind: 'ink_spirit',
      elite: false,
    });
    expect(sim.getSnapshot().killsThisNight).toBe(1);
    expect(sim.getSnapshot().killsThisRun).toBe(1);

    const spawnedDrops = sim.getSnapshot().drops.length;
    expect(spawnedDrops).toBeGreaterThanOrEqual(ENEMY_DEFS.ink_spirit.inkMin);
    expect(spawnedDrops).toBeLessThanOrEqual(ENEMY_DEFS.ink_spirit.inkMax);
    expect(sim.getSnapshot().drops.every((d) => !d.magnetized)).toBe(true);
    expect(sim.getSnapshot().inkDrops).toBe(0);

    // 2) Move player right toward the drops until within pickupRange (95px) -> magnetizes & collects
    let sawMagnetized = false;
    const collectedEvents: SimEvent[] = [];
    for (let t = 0; t < 120; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
      if (sim.getSnapshot().drops.some((d) => d.magnetized)) {
        sawMagnetized = true;
      }
      collectedEvents.push(
        ...sim.events.drain().filter((e) => e.type === 'ink_collected'),
      );
      if (sim.getSnapshot().inkDrops === spawnedDrops) {
        break;
      }
    }

    expect(sawMagnetized).toBe(true);
    expect(sim.getSnapshot().inkDrops).toBe(spawnedDrops);
    expect(sim.getSnapshot().drops).toHaveLength(0);
    expect(collectedEvents).toHaveLength(spawnedDrops);
    expect(collectedEvents[collectedEvents.length - 1]).toMatchObject({
      type: 'ink_collected',
      totalInk: spawnedDrops,
    });
  });
});

describe('M0 Night Progression, Interest & Defeat', () => {
  it('transitions to shop after Night 1, grants interest min(5, floor(inkDrops / 25)), and advances via startNextNight()', () => {
    const testInterestCase = (seed: string, targetInk: number, expectedInterest: number) => {
      const sim = new CombatSim({
        seed,
        startingWeapons: [],
        startingStats: { maxHp: 100_000 },
      });
      sim.events.drain();

      const inkBefore = targetInk > 0 ? farmInkDrops(sim, targetInk) : 0;
      const expected = Math.min(MAX_INTEREST_PER_NIGHT, Math.floor(inkBefore / INTEREST_DIVISOR));
      expect(expected).toBe(expectedInterest);

      // Survive until phase leaves combat (Night 1 = 45s)
      let safety = 0;
      const clearedEvents: SimEvent[] = [];
      while (sim.getSnapshot().phase === 'combat' && safety < 2800) {
        sim.step(IDLE_INPUT);
        clearedEvents.push(...sim.events.drain().filter((e) => e.type === 'night_cleared'));
        safety += 1;
      }

      const shopSnap = sim.getSnapshot();
      expect(shopSnap.phase).toBe('shop');
      expect(shopSnap.lastInterestEarned).toBe(expected);
      expect(shopSnap.inkDrops).toBe(inkBefore + expected);
      expect(clearedEvents).toHaveLength(1);
      expect(clearedEvents[0]).toMatchObject({
        type: 'night_cleared',
        night: 1,
        interestEarned: expected,
      });

      // Stepping during shop phase must be a complete no-op
      const tickAtShop = shopSnap.tick;
      sim.step({ moveX: 1, moveY: 0, dash: true });
      expect(sim.getSnapshot().tick).toBe(tickAtShop);

      return sim;
    };

    // Case 1: 0 ink -> 0 interest
    testInterestCase('night1-int-0', 0, 0);
    // Case 2: >= 25 ink (< 50) -> +1 interest
    const simMid = testInterestCase('night1-int-1', 25, 1);
    // Case 3: >= 150 ink -> capped at +5 interest
    testInterestCase('night1-int-cap', 150, 5);

    // Advance to Night 2 via startNextNight()
    const inkCarried = simMid.getSnapshot().inkDrops;
    const totalKillsCarried = simMid.getSnapshot().killsThisRun;
    simMid.events.drain();

    simMid.startNextNight();
    const n2 = simMid.getSnapshot();
    expect(n2.night).toBe(2);
    expect(n2.phase).toBe('combat');
    expect(n2.inkDrops).toBe(inkCarried);
    expect(n2.killsThisRun).toBe(totalKillsCarried);
    expect(n2.killsThisNight).toBe(0);
    expect(n2.player.hp).toBe(n2.player.maxHp);
    expect(n2.player.dashCharges).toBe(DASH_MAX_CHARGES);
    expect(n2.player.x).toBe(DEFAULT_ARENA_CONFIG.width * 0.5);
    expect(n2.player.y).toBe(DEFAULT_ARENA_CONFIG.height * 0.5);
    expect(n2.enemies).toHaveLength(0);
    expect(n2.drops).toHaveLength(0);

    const startedEvents = simMid.events.drain().filter((e) => e.type === 'night_started');
    expect(startedEvents).toHaveLength(1);
    expect(startedEvents[0]).toMatchObject({ type: 'night_started', night: 2 });
  });

  it('completes Night 1 on exact tick 2700 (45s @ 60Hz)', () => {
    const sim = new CombatSim({
      seed: 'night1-exact-2700',
      startingWeapons: [],
      startingStats: { maxHp: 100_000 },
    });
    const exactNight1Ticks = Math.round(NIGHT_1_DURATION_SEC / FIXED_DT); // 2700
    expect(exactNight1Ticks).toBe(2700);

    stepTicks(sim, exactNight1Ticks, IDLE_INPUT);

    const snap = sim.getSnapshot();
    expect(snap.tick).toBe(2700);
    expect(snap.elapsedSec).toBeCloseTo(45, 6);
    expect(snap.nightTimeRemaining).toBe(0);
    expect(snap.phase).toBe('shop');
  });

  it('sets phase to defeat and emits player_died upon lethal damage', () => {
    const sim = new CombatSim({
      seed: 'player-defeat',
      startingWeapons: [],
      startingStats: { maxHp: 10, armor: 0, dodge: 0 },
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    sim.spawnEnemy('ink_spirit', p.x, p.y, false); // contactDamage = 10 -> lethal
    sim.step(IDLE_INPUT);

    const snap = sim.getSnapshot();
    expect(snap.player.hp).toBe(0);
    expect(snap.phase).toBe('defeat');

    const died = sim.events.drain().filter((e) => e.type === 'player_died');
    expect(died).toHaveLength(1);
    expect(died[0]).toMatchObject({
      type: 'player_died',
      tick: 1,
      night: 1,
    });

    // Subsequent step() calls must be no-ops after defeat
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.getSnapshot().tick).toBe(1);
    expect(sim.getSnapshot().phase).toBe('defeat');
  });
});
