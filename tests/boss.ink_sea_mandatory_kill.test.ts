import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  INK_SEA_LORD_ID,
  INK_SEA_LORD_NIGHT,
  INK_SEA_LORD_VICTORY_BUFFER_SEC,
  PAPER_JUDGE_ID,
  THOUSAND_LANTERNS_ID,
  type BossStateSnapshot,
} from '../src/sim/combat';
import type { InputFrame } from '../src/sim/contracts';

vi.mock('phaser', () => ({
  default: {
    Scene: class MockScene {},
    BlendModes: { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3 },
    Input: { Keyboard: { KeyCodes: {} } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    AUTO: 0,
  },
}));

import { ArenaRenderer } from '../src/render/ArenaRenderer';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

describe('[BAL-03] Night 20 Ink Sea Lord mandatory kill & sudden-death ink-sea collapse', () => {
  it('does NOT grant free victory on Night 20 when timer hits 0 while Ink Sea Lord is alive', () => {
    const sim = new CombatSim({
      seed: 'bal03-no-free-win',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 2,
      startingWeapons: [],
      startingStats: { maxHp: 500, armor: 55, dodge: 0.6, hpRegen: 60 },
    });
    const p = sim.getSnapshot().player;
    sim.spawnBoss(INK_SEA_LORD_ID, p.x + 285, p.y);
    sim.events.drain();

    // Advance strictly past the 2.0s night timer (150 ticks = 2.5s)
    for (let t = 0; t < 150 && sim.getPhase() === 'combat'; t++) {
      sim.step(IDLE);
    }

    const snap = sim.getSnapshot();
    expect(snap.phase).toBe('combat');
    expect(snap.nightTimeRemaining).toBe(0);
    expect(snap.boss).not.toBeNull();
    expect(snap.boss!.hp).toBeGreaterThan(0);
  });

  it('collapses the ink sea past P3 inset during overtime and defeats even an immortal tank-stall build within finite time', () => {
    const sim = new CombatSim({
      seed: 'bal03-tank-collapse',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 1.5,
      startingWeapons: [],
      startingStats: { maxHp: 500, armor: 55, dodge: 0.6, hpRegen: 60 },
    });
    const p = sim.getSnapshot().player;
    sim.spawnBoss(INK_SEA_LORD_ID, p.x + 240, p.y);
    sim.events.drain();

    let peakInset = 0;
    let ticks = 0;
    const maxTicks = 60 * 35; // Must finish well within 35s (never infinite stall!)
    while (sim.getPhase() === 'combat' && ticks < maxTicks) {
      const snap = sim.getSnapshot();
      if (snap.boss && typeof snap.boss.inkSeaInset === 'number' && snap.boss.inkSeaInset > peakInset) {
        peakInset = snap.boss.inkSeaInset;
      }
      sim.step(IDLE);
      ticks += 1;
    }

    expect(peakInset).toBeGreaterThan(300);
    expect(sim.getPhase()).toBe('defeat');
    expect(ticks).toBeLessThan(maxTicks);
  });

  it('grants true victory when the player kills Ink Sea Lord during overtime before collapsing', () => {
    const sim = new CombatSim({
      seed: 'bal03-clutch-overtime-kill',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 1.5,
      startingWeapons: [],
      startingStats: { maxHp: 5000, armor: 20, dodge: 0, hpRegen: 0 },
    });
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, p.x + 240, p.y);
    // Enter Phase 3 with low remaining HP ready for a clutch overtime finish
    boss.bossPhase = 3;
    boss.bossPhaseLockUsed = true;
    boss.bossPhase3LockUsed = true;
    boss.hp = 500;
    sim.events.drain();

    // Cross into overtime (2.0s elapsed > 1.5s night timer)
    for (let t = 0; t < 120; t++) {
      sim.step(IDLE);
    }
    expect(sim.getPhase()).toBe('combat');
    expect(sim.getSnapshot().nightTimeRemaining).toBe(0);

    // Finish Ink Sea Lord during overtime!
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: boss.x,
      y: boss.y,
      vx: 0,
      vy: 0,
      radius: 24,
      damage: 1000,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE);
    const killEvs = sim.events.drain();
    expect(killEvs.some((e) => e.type === 'enemy_killed' && e.kind === INK_SEA_LORD_ID)).toBe(true);

    // Full 1.5s INK_SEA_LORD_VICTORY_BUFFER_SEC climax & loot-vacuum must NOT be truncated to 0 frames on overtime kills!
    expect(sim.getPhase()).toBe('combat');
    const midTicks = Math.floor(INK_SEA_LORD_VICTORY_BUFFER_SEC * 60 * 0.5);
    for (let t = 0; t < midTicks; t++) {
      sim.step(IDLE);
    }
    expect(sim.getPhase()).toBe('combat');

    // Victory loot-vacuum buffer completes cleanly into true victory once 1.5s elapses
    const remainTicks = Math.ceil(INK_SEA_LORD_VICTORY_BUFFER_SEC * 60) - midTicks + 5;
    for (let t = 0; t < remainTicks && sim.getPhase() === 'combat'; t++) {
      sim.step(IDLE);
    }
    expect(sim.getPhase()).toBe('victory');
  });

  it('guards overtime collapse damage when phase is already non-combat (no duplicate death events)', () => {
    const sim = new CombatSim({
      seed: 'bal03-phase-guard',
      night: INK_SEA_LORD_NIGHT,
      nightDurationSec: 1.0,
      startingWeapons: [],
      startingStats: { maxHp: 200, armor: 0, dodge: 0, hpRegen: 0 },
    });
    const p = sim.getSnapshot().player;
    sim.spawnBoss(INK_SEA_LORD_ID, p.x + 240, p.y);
    for (let t = 0; t < 120 && sim.getPhase() === 'combat'; t++) {
      sim.step(IDLE);
    }
    const raw = sim as unknown as {
      phase: string;
      inkSeaInset: number;
      inkSeaTickAccum: number;
      inkSeaOvertimeSec: number;
      updateInkSeaBoundaryInteraction(phase: number, dt: number): boolean;
    };
    raw.phase = 'defeat';
    raw.inkSeaInset = 592;
    raw.inkSeaOvertimeSec = 10;
    raw.inkSeaTickAccum = 0.5;
    sim.events.drain();

    const diedAgain = raw.updateInkSeaBoundaryInteraction(3, 1 / 60);
    const evs = sim.events.drain();
    expect(diedAgain).toBe(false);
    expect(evs.some((e) => e.type === 'player_damaged' || e.type === 'player_died')).toBe(false);
  });

  it('closes ArenaRenderer ink-sea boundary seamlessly to center (0.50 clamp) with no fake-safe sanctuary during overtime', () => {
    const makeRecorder = () => {
      const fills: Array<{ x: number; y: number; w: number; h: number }> = [];
      const strokes: Array<{ x: number; y: number; w: number; h: number }> = [];
      const lines: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      return {
        fills,
        strokes,
        lines,
        fillStyle() {
          return this;
        },
        lineStyle() {
          return this;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          fills.push({ x, y, w, h });
          return this;
        },
        strokeRect(x: number, y: number, w: number, h: number) {
          strokes.push({ x, y, w, h });
          return this;
        },
        lineBetween(x0: number, y0: number, x1: number, y1: number) {
          lines.push({ x0, y0, x1, y1 });
          return this;
        },
      };
    };

    const bare = Object.create(ArenaRenderer.prototype) as {
      arena: { width: number; height: number; wallInset: number };
      renderTime: number;
      graphicsQuality: 'high' | 'medium' | 'low';
      bossVictoryClimaxKind: string | null;
      bossVictoryClimaxTimer: number;
      bossVictoryClimaxDuration: number;
      bossVictoryStartInset: number;
      isMotionReduced(): boolean;
      drawInkSeaBoundary(g: ReturnType<typeof makeRecorder>, boss: BossStateSnapshot): void;
      drawRecedingInkSeaTide(g: ReturnType<typeof makeRecorder>): void;
    };
    bare.arena = { width: 1600, height: 1200, wallInset: 48 }; // innerW=1504, innerH=1104, half=552
    bare.renderTime = 1.25;
    bare.graphicsQuality = 'high';
    bare.isMotionReduced = () => false;

    const baseBoss = {
      phase: 3,
      phaseTransitionTimer: 0,
      hp: 100_000,
      maxHp: 600_000,
      inkSeaInset: 520,
      inkSeaTargetInset: 592,
    } as unknown as BossStateSnapshot;

    // 1. Mid-collapse past old 0.45 cap (496.8px): north strip must reach full 520px
    const midRec = makeRecorder();
    bare.drawInkSeaBoundary(midRec, baseBoss);
    expect(midRec.fills[0]?.h).toBeCloseTo(520, 4);
    expect(midRec.fills[1]?.y).toBeCloseTo(1200 - 48 - 520, 4);

    // 2. Full swallow (552px+): north & south strips meet at cy=600 with NO inner safe-box border
    const fullRec = makeRecorder();
    bare.drawInkSeaBoundary(fullRec, { ...baseBoss, inkSeaInset: 592, inkSeaTargetInset: 592 });
    expect(fullRec.fills[0]?.h).toBeCloseTo(552, 4);
    expect(fullRec.fills[1]?.y).toBeCloseTo(600, 4);
    expect(fullRec.strokes).toHaveLength(0);
    expect(fullRec.lines).toHaveLength(0);
    for (const r of fullRec.fills) {
      expect(Number.isFinite(r.w) && r.w >= 0).toBe(true);
      expect(Number.isFinite(r.h) && r.h >= 0).toBe(true);
    }

    // 3. Receding victory tide after clutch overtime kill at inset=530 starts at 530 (no snap back to 496.8)
    bare.bossVictoryClimaxKind = 'ink_sea_lord';
    bare.bossVictoryClimaxDuration = 1.5;
    bare.bossVictoryClimaxTimer = 1.5;
    bare.bossVictoryStartInset = 530;
    const recTide = makeRecorder();
    bare.drawRecedingInkSeaTide(recTide);
    expect(recTide.fills[0]?.h).toBeCloseTo(530, 4);
  });

  it('preserves deterministic stateHash sensitivity across overtime and bit-identical replay', () => {
    const runPair = (seed: string) => {
      const sim = new CombatSim({
        seed,
        night: INK_SEA_LORD_NIGHT,
        nightDurationSec: 1.0,
        startingWeapons: [],
        startingStats: { maxHp: 2000, armor: 10, dodge: 0, hpRegen: 0 },
      });
      const p = sim.getSnapshot().player;
      sim.spawnBoss(INK_SEA_LORD_ID, p.x + 250, p.y);
      const hashes: number[] = [];
      for (let t = 0; t < 160 && sim.getPhase() === 'combat'; t++) {
        sim.step(IDLE);
        if (t === 59 || t === 90 || t === 130) {
          hashes.push(sim.getStateHash());
        }
      }
      return hashes;
    };

    const a = runPair('bal03-det-seed');
    const b = runPair('bal03-det-seed');
    expect(a).toHaveLength(3);
    expect(a).toEqual(b);
    expect(a[1]).not.toBe(a[0]);
    expect(a[2]).not.toBe(a[1]);
  });

  it('keeps Night 7 Paper Judge and Night 14 Thousand Lantern Pavilion timer retreat intact (shop transition)', () => {
    for (const [night, bossId] of [
      [7, PAPER_JUDGE_ID],
      [14, THOUSAND_LANTERNS_ID],
    ] as const) {
      const sim = new CombatSim({
        seed: `bal03-retreat-n${night}`,
        night,
        nightDurationSec: 1.0,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, armor: 0, dodge: 0 },
      });
      const p = sim.getSnapshot().player;
      sim.spawnBoss(bossId, p.x + 280, p.y);
      for (let t = 0; t < 80 && sim.getPhase() === 'combat'; t++) {
        sim.step(IDLE);
      }
      expect(sim.getPhase()).toBe('shop');
    }
  });
});
