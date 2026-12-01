import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  isMidgameDualLanternNight,
  MIDGAME_BREAKER_CHARGE_SEC,
  MIDGAME_BREAKER_DURATION_SEC,
  MIDGAME_BREAKER_KNOCKBACK,
  MIDGAME_BREAKER_RADIUS_PX,
  MIDGAME_BREAKER_VULN_MULT,
  MIDGAME_CLEARER_BUFF_SEC,
  MIDGAME_CLEARER_CHARGE_SEC,
  MIDGAME_CLEARER_DRAW_MULT,
  MIDGAME_CLEARER_KNOCKBACK,
  MIDGAME_CLEARER_MOVE_MULT,
  MIDGAME_CLEARER_RADIUS_PX,
  MIDGAME_CLEARER_SLOW_MULT,
  MIDGAME_CLEARER_SLOW_SEC,
  MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
  MIDGAME_DUAL_LANTERN_DECAY_RATE,
  MIDGAME_DUAL_LANTERN_DURATION_SEC,
  MIDGAME_DUAL_LANTERN_NIGHTS,
  MIDGAME_DUAL_LANTERN_RADIUS_PX,
  MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC,
  PAPER_JUDGE_ID,
  type CombatSnapshot,
  type ShockwaveEffect,
} from '../src/sim/combat';
import {
  FIXED_DT,
  type Card,
  type ElementType,
  type InputFrame,
} from '../src/sim/contracts';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
} from '../src/sim/core';
import { SynthAudio } from '../src/audio/SynthAudio';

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
import { hasHandDockThreat } from '../src/scenes/ArenaScene';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function makeCard(id: string, element: ElementType, rank: number): Card {
  return { id, element, rank: rank as Card['rank'], seal: 'none' };
}

function makeFixedDeck(cards: readonly Card[]): Card[] {
  const out: Card[] = [];
  for (let i = 0; i < 40; i++) {
    const src = cards[i % cards.length];
    out.push({ ...src, id: `${src.id}_${i}` });
  }
  return out;
}

function advanceToDualLanternSpawn(sim: CombatSim): void {
  const targetTicks = Math.round(MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC / FIXED_DT) + 5;
  for (let t = 0; t < targetTicks; t++) {
    sim.step(IDLE);
    sim.events.drain();
    if (sim.getSnapshot().midgameDualLanterns?.active.length === 2) {
      return;
    }
  }
}

function teleportPlayer(sim: CombatSim, x: number, y: number): void {
  const internal = sim as unknown as { player: { x: number; y: number } };
  internal.player.x = x;
  internal.player.y = y;
}

function clearNonBossEnemies(sim: CombatSim): void {
  const internal = sim as unknown as { enemies: Array<{ isBoss?: boolean; hp: number }> };
  internal.enemies.length = 0;
}

function clearAllProjectiles(sim: CombatSim): void {
  const internal = sim as unknown as { projectiles: unknown[] };
  internal.projectiles.length = 0;
}

function createStrictFiniteAudioContext(initialTime = 1.0) {
  let oscCount = 0;
  let noiseCount = 0;
  const assertFinite = (v: number, label: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error(`Non-finite WebAudio value for ${label}: ${String(v)}`);
    }
  };
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime(v: number, t: number) {
      assertFinite(v, 'setValueAtTime.v');
      assertFinite(t, 'setValueAtTime.t');
    },
    linearRampToValueAtTime(v: number, t: number) {
      assertFinite(v, 'linearRamp.v');
      assertFinite(t, 'linearRamp.t');
    },
    exponentialRampToValueAtTime(v: number, t: number) {
      assertFinite(v, 'expRamp.v');
      assertFinite(t, 'expRamp.t');
      if (v <= 0) {
        throw new Error(`exponentialRampToValueAtTime requires > 0, got ${v}`);
      }
    },
    setTargetAtTime(v: number, t: number, tc: number) {
      assertFinite(v, 'setTarget.v');
      assertFinite(t, 'setTarget.t');
      assertFinite(tc, 'setTarget.tc');
    },
  });

  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: initialTime,
    sampleRate: 44100,
    destination: {},
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createGain: () => ({
      gain: makeParam(1),
      connect() {},
    }),
    createOscillator: () => {
      oscCount += 1;
      return {
        type: 'sine' as OscillatorType,
        frequency: makeParam(440),
        connect() {},
        start(t?: number) {
          if (t !== undefined) assertFinite(t, 'osc.start');
        },
        stop(t?: number) {
          if (t !== undefined) assertFinite(t, 'osc.stop');
        },
      };
    },
    createBiquadFilter: () => ({
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam(1000),
      Q: makeParam(1),
      connect() {},
    }),
    createBuffer: (_ch: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createBufferSource: () => {
      noiseCount += 1;
      return {
        buffer: null,
        connect() {},
        start(t?: number, off?: number, dur?: number) {
          if (t !== undefined) assertFinite(t, 'noise.start.t');
          if (off !== undefined) assertFinite(off, 'noise.start.off');
          if (dur !== undefined) assertFinite(dur, 'noise.start.dur');
        },
        stop(t?: number) {
          if (t !== undefined) assertFinite(t, 'noise.stop');
        },
      };
    },
  };

  return {
    ctx,
    getOscCount: () => oscCount,
    getNoiseCount: () => noiseCount,
    resetCounts: () => {
      oscCount = 0;
      noiseCount = 0;
    },
  };
}

interface StubGraphicsOps {
  fillCircle: number;
  fillEllipse: number;
  fillRoundedRect: number;
  fillPath: number;
  fillTriangle: number;
  lineBetween: number;
  strokePath: number;
}

function createRendererMockScene() {
  const makeGraphics = () => {
    const ops: StubGraphicsOps = {
      fillCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
      fillPath: 0,
      fillTriangle: 0,
      lineBetween: 0,
      strokePath: 0,
    };
    const g = {
      ops,
      visible: true,
      resetCounters() {
        ops.fillCircle = 0;
        ops.fillEllipse = 0;
        ops.fillRoundedRect = 0;
        ops.fillPath = 0;
        ops.fillTriangle = 0;
        ops.lineBetween = 0;
        ops.strokePath = 0;
      },
      clear() { g.resetCounters(); return g; },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
      lineStyle() { return g; },
      fillRect() { return g; },
      strokeRect() { return g; },
      fillRoundedRect() { ops.fillRoundedRect += 1; return g; },
      strokeRoundedRect() { return g; },
      fillCircle() { ops.fillCircle += 1; return g; },
      strokeCircle() { return g; },
      fillEllipse() { ops.fillEllipse += 1; return g; },
      strokeEllipse() { return g; },
      fillTriangle() { ops.fillTriangle += 1; return g; },
      lineBetween() { ops.lineBetween += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { ops.strokePath += 1; return g; },
      fillPath() { ops.fillPath += 1; return g; },
      destroy() {},
    };
    return g;
  };

  const makeText = (_x: number, _y: number, initialText: string, style?: { color?: string }) => {
    const t = {
      text: initialText,
      visible: true,
      color: style?.color ?? '#000000',
      width: 40,
      height: 16,
      x: 0,
      y: 0,
      alpha: 1,
      setText(next: string) { t.text = next; return t; },
      setColor(c: string) { t.color = c; return t; },
      setOrigin() { return t; },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(x: number, y: number) { t.x = x; t.y = y; return t; },
      setScale() { return t; },
      setAlpha(a: number) { t.alpha = a; return t; },
      setFontSize() { return t; },
      setFontFamily() { return t; },
      setStroke() { return t; },
      updateText() { return t; },
      setStyle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() {},
    };
    return t;
  };

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      visible: true,
      isTinted: false,
      texture: { key },
      setTexture(k: string) { img.texture.key = k; return img; },
      setOrigin() { return img; },
      setDepth() { return img; },
      setScrollFactor() { return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setScale() { return img; },
      setDisplaySize() { return img; },
      setRotation() { return img; },
      setAlpha() { return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      setFlipX() { return img; },
      setBlendMode() { return img; },
      setSize() { return img; },
      setFillStyle() { return img; },
      setStrokeStyle() { return img; },
      destroy() {},
    };
    return img;
  };

  const makeContainer = () => {
    const c = {
      visible: true,
      add() { return c; },
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition() { return c; },
      setRotation() { return c; },
      setY() { return c; },
      setAlpha() { return c; },
      setScale() { return c; },
      destroy() {},
    };
    return c;
  };

  const scene = {
    cameras: {
      main: {
        width: 1280,
        height: 720,
        zoom: 1,
        scrollX: 160,
        scrollY: 240,
        setBounds() {},
        setZoom() {},
        centerOn() {},
        setScroll() {},
      },
    },
    scale: { width: 1280, height: 720 },
    textures: { exists: () => true },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string, st?: { color?: string }) => makeText(x, y, txt, st),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      container: () => makeContainer(),
    },
  };

  return { scene };
}

describe('Stage 2 Plan A: N8/N10/N11/N13 Midgame Mutually-Exclusive Dual Talisman Lanterns', () => {
  it('exports single-source-of-truth constants and preserves 100% zero-drift on non-[8,10,11,13] nights', () => {
    expect([...MIDGAME_DUAL_LANTERN_NIGHTS]).toEqual([8, 10, 11, 13]);
    expect(MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC).toBe(23.0);
    expect(MIDGAME_DUAL_LANTERN_DURATION_SEC).toBe(16.0);
    expect(MIDGAME_DUAL_LANTERN_RADIUS_PX).toBe(96);
    expect(MIDGAME_DUAL_LANTERN_CAST_RANGE_PX).toBe(180);
    expect(MIDGAME_BREAKER_CHARGE_SEC).toBe(1.0);
    expect(MIDGAME_CLEARER_CHARGE_SEC).toBe(0.9);
    expect(MIDGAME_DUAL_LANTERN_DECAY_RATE).toBe(0.45);
    expect(MIDGAME_BREAKER_RADIUS_PX).toBe(300);
    expect(MIDGAME_BREAKER_DURATION_SEC).toBe(6.0);
    expect(MIDGAME_BREAKER_VULN_MULT).toBe(1.25);
    expect(MIDGAME_BREAKER_KNOCKBACK).toBe(180);
    expect(MIDGAME_CLEARER_RADIUS_PX).toBe(340);
    expect(MIDGAME_CLEARER_KNOCKBACK).toBe(360);
    expect(MIDGAME_CLEARER_SLOW_SEC).toBe(1.5);
    expect(MIDGAME_CLEARER_SLOW_MULT).toBe(0.6);
    expect(MIDGAME_CLEARER_BUFF_SEC).toBe(3.5);
    expect(MIDGAME_CLEARER_MOVE_MULT).toBe(1.22);
    expect(MIDGAME_CLEARER_DRAW_MULT).toBe(1.22);

    for (let n = 1; n <= 20; n++) {
      expect(isMidgameDualLanternNight(n)).toBe([8, 10, 11, 13].includes(n));
    }

    // Non-dual-lantern nights (N1, N7, N9, N12, N14): never spawn dual lanterns past t=25s, deterministic hash
    for (const night of [1, 7, 9, 12, 14]) {
      const run = () => {
        const sim = new CombatSim({
          seed: `dual-inert-n${night}`,
          night,
          nightDurationSec: 60,
          startingWeapons: [],
          startingStats: { maxHp: 50_000 },
        });
        for (let t = 0; t < 60 * 25; t++) {
          sim.step(IDLE);
          sim.events.drain();
        }
        expect(sim.getSnapshot().midgameDualLanterns).toBeNull();
        expect(
          sim.getSnapshot().shockwaves.some(
            (s) => s.kind === 'dual_lantern_breaker' || s.kind === 'dual_lantern_clearer',
          ),
        ).toBe(false);
        return sim.getStateHash();
      };
      expect(run()).toBe(run());
    }
  });

  it('spawns mutually-exclusive pair at t=23s on N8/N10/N11/N13 with >= 260px separation & wall bounds, and expires cleanly with 0 ink drops', () => {
    for (const night of [8, 10, 11, 13]) {
      const sim = new CombatSim({
        seed: `dual-spawn-n${night}`,
        night,
        nightDurationSec: 90,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });

      // Before t=23s -> null
      const preTicks = Math.round(MIDGAME_DUAL_LANTERN_SPAWN_TIME_SEC / FIXED_DT) - 1;
      for (let t = 0; t < preTicks; t++) {
        sim.step(IDLE);
        sim.events.drain();
      }
      expect(sim.getSnapshot().midgameDualLanterns).toBeNull();

      // At t=23s -> spawns both breaker & clearer
      sim.step(IDLE);
      sim.events.drain();
      const snap = sim.getSnapshot();
      const dual = snap.midgameDualLanterns!;
      expect(dual).not.toBeNull();
      expect(dual.active).toHaveLength(2);
      const breaker = dual.active.find((n) => n.kind === 'breaker')!;
      const clearer = dual.active.find((n) => n.kind === 'clearer')!;
      expect(breaker).toBeDefined();
      expect(clearer).toBeDefined();

      const sep = Math.hypot(breaker.x - clearer.x, breaker.y - clearer.y);
      expect(sep).toBeGreaterThanOrEqual(260 - 1e-3);

      const minX = snap.arena.wallInset + 150;
      const maxX = snap.arena.width - snap.arena.wallInset - 150;
      const minY = snap.arena.wallInset + 150;
      const maxY = snap.arena.height - snap.arena.wallInset - 220;
      for (const node of dual.active) {
        expect(node.x).toBeGreaterThanOrEqual(minX - 1e-3);
        expect(node.x).toBeLessThanOrEqual(maxX + 1e-3);
        expect(node.y).toBeGreaterThanOrEqual(minY - 1e-3);
        expect(node.y).toBeLessThanOrEqual(maxY + 1e-3);
        expect(node.radius).toBe(MIDGAME_DUAL_LANTERN_RADIUS_PX);
      }
    }

    // Extreme corner spawn still guarantees separation >= 260px & timeout expiration has 0 penalty / 0 ink drops
    const cornerSim = new CombatSim({
      seed: 'dual-corner-timeout',
      night: 8,
      nightDurationSec: 90,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    teleportPlayer(cornerSim, 64, 64);
    advanceToDualLanternSpawn(cornerSim);
    const spawned = cornerSim.getSnapshot().midgameDualLanterns!;
    expect(spawned.active).toHaveLength(2);
    expect(
      Math.hypot(
        spawned.active[0].x - spawned.active[1].x,
        spawned.active[0].y - spawned.active[1].y,
      ),
    ).toBeGreaterThanOrEqual(260 - 1e-3);

    // Move far away and let 16s duration expire cleanly
    teleportPlayer(cornerSim, 64, 64);
    clearNonBossEnemies(cornerSim);
    clearAllProjectiles(cornerSim);
    const inkBefore = cornerSim.getSnapshot().inkDrops;
    const hpBefore = cornerSim.getSnapshot().player.hp;
    for (let t = 0; t < 60 * 17; t++) {
      clearNonBossEnemies(cornerSim);
      clearAllProjectiles(cornerSim);
      cornerSim.step(IDLE);
      cornerSim.events.drain();
    }
    const afterExp = cornerSim.getSnapshot();
    expect(afterExp.midgameDualLanterns).toBeNull();
    expect(afterExp.inkDrops).toBe(inkBefore);
    expect(afterExp.player.hp).toBe(hpBefore);
  });

  it('enforces strict mutual exclusion across all 3 ignition paths (stand charge/decay, dash-through instant, and made-hand cast on Breaker ONLY)', () => {
    // Path 1: Stand charge -> decay when leaving -> finish charging Clearer extinguishes Breaker immediately
    {
      const sim = new CombatSim({
        seed: 'dual-path1-stand',
        night: 10,
        nightDurationSec: 90,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      advanceToDualLanternSpawn(sim);
      clearNonBossEnemies(sim);
      const clearer = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'clearer')!;
      const cx = clearer.x;
      const cy = clearer.y;

      // Stand inside for 0.45s -> charges up
      teleportPlayer(sim, cx, cy);
      for (let t = 0; t < 27; t++) {
        clearNonBossEnemies(sim);
        sim.step(IDLE);
        sim.events.drain();
      }
      const midCharge = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'clearer')!.chargeSec;
      expect(midCharge).toBeCloseTo(0.45, 2);

      // Step outside for 0.5s -> decays by ~0.225s
      teleportPlayer(sim, cx + 220, cy);
      for (let t = 0; t < 30; t++) {
        clearNonBossEnemies(sim);
        sim.step(IDLE);
        sim.events.drain();
      }
      const decayedCharge = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'clearer')!.chargeSec;
      expect(decayedCharge).toBeCloseTo(midCharge - 0.5 * MIDGAME_DUAL_LANTERN_DECAY_RATE, 2);

      // Step back inside until >= 0.9s -> ignites clearer, both vanish!
      teleportPlayer(sim, cx, cy);
      for (let t = 0; t < 50; t++) {
        clearNonBossEnemies(sim);
        sim.step(IDLE);
        sim.events.drain();
        if (sim.getSnapshot().midgameDualLanterns?.litKind !== null) break;
      }
      const res = sim.getSnapshot().midgameDualLanterns!;
      expect(res.litKind).toBe('clearer');
      expect(res.active).toHaveLength(0);
    }

    // Path 2: Dash-through instant ignition (1 dash tick into Breaker lights it immediately!)
    {
      const sim = new CombatSim({
        seed: 'dual-path2-dash',
        night: 11,
        nightDurationSec: 90,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      advanceToDualLanternSpawn(sim);
      clearNonBossEnemies(sim);
      const breaker = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'breaker')!;
      // Place player just outside stand radius and dash directly into Breaker
      teleportPlayer(sim, breaker.x - (breaker.radius + 35), breaker.y);
      let litTicks = 0;
      for (let t = 0; t < 12; t++) {
        clearNonBossEnemies(sim);
        sim.step({ moveX: 1, moveY: 0, dash: t === 0 });
        sim.events.drain();
        litTicks = t + 1;
        if (sim.getSnapshot().midgameDualLanterns?.litKind === 'breaker') break;
      }
      expect(litTicks).toBeLessThanOrEqual(8);
      expect(sim.getSnapshot().midgameDualLanterns?.litKind).toBe('breaker');
      expect(sim.getSnapshot().midgameDualLanterns?.active).toHaveLength(0);
    }

    // Path 3: Made-hand spell within 180px ignites Breaker ONLY (high_card fails; pair on Clearer fails!)
    {
      const mixedDeck = makeFixedDeck([
        makeCard('f2', 'frost', 2),
        makeCard('f5a', 'frost', 5),
        makeCard('f5b', 'frost', 5),
        makeCard('f8', 'frost', 8),
      ]);
      const sim = new CombatSim({
        seed: 'dual-path3-cast',
        night: 13,
        nightDurationSec: 90,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, damagePct: 0 },
        startingDeck: mixedDeck,
      });
      advanceToDualLanternSpawn(sim);
      clearNonBossEnemies(sim);
      const dual0 = sim.getSnapshot().midgameDualLanterns!;
      const breaker = dual0.active.find((n) => n.kind === 'breaker')!;
      const clearer = dual0.active.find((n) => n.kind === 'clearer')!;

      // A) Standing 140px from Clearer (<= 180px, outside 96px stand ring): casting a pair MUST NOT ignite Clearer
      teleportPlayer(sim, clearer.x + 140, clearer.y);
      const hand1 = sim.getSnapshot().cards.hand;
      let pairIdx1: number[] | null = null;
      for (let i = 0; i < hand1.length && !pairIdx1; i++) {
        for (let j = i + 1; j < hand1.length; j++) {
          if (hand1[i].rank === hand1[j].rank) {
            pairIdx1 = [i, j];
            break;
          }
        }
      }
      expect(pairIdx1).not.toBeNull();
      sim.step({ ...IDLE, castIndices: pairIdx1! });
      sim.events.drain();
      expect(sim.getSnapshot().midgameDualLanterns?.litKind).toBeNull();
      expect(sim.getSnapshot().midgameDualLanterns?.active).toHaveLength(2);

      // Wait cast cooldown
      for (let t = 0; t < 45; t++) {
        clearNonBossEnemies(sim);
        sim.step(IDLE);
        sim.events.drain();
      }

      // B) Standing 140px from Breaker: casting high_card MUST NOT ignite Breaker
      teleportPlayer(sim, breaker.x + 140, breaker.y);
      sim.step({ ...IDLE, castIndices: [0] });
      sim.events.drain();
      expect(sim.getSnapshot().midgameDualLanterns?.litKind).toBeNull();

      // Wait cast cooldown
      for (let t = 0; t < 45; t++) {
        clearNonBossEnemies(sim);
        sim.step(IDLE);
        sim.events.drain();
      }

      // C) Casting a pair within 180px of Breaker INSTANTLY ignites Breaker & extinguishes Clearer!
      const hand2 = sim.getSnapshot().cards.hand;
      let pairIdx2: number[] | null = null;
      for (let i = 0; i < hand2.length && !pairIdx2; i++) {
        for (let j = i + 1; j < hand2.length; j++) {
          if (hand2[i].rank === hand2[j].rank) {
            pairIdx2 = [i, j];
            break;
          }
        }
      }
      expect(pairIdx2).not.toBeNull();
      sim.step({ ...IDLE, castIndices: pairIdx2! });
      sim.events.drain();
      expect(sim.getSnapshot().midgameDualLanterns?.litKind).toBe('breaker');
      expect(sim.getSnapshot().midgameDualLanterns?.active).toHaveLength(0);
    }
  });

  it('Breaker Lantern applies 6s armor-break (bypasses shadow_umbrella shield & resilient reduction, +25% dmg), silences reflecting elites for 6s, spares Boss, and drops 0 extra ink', () => {
    const sim = new CombatSim({
      seed: 'dual-breaker-fx',
      night: 8,
      nightDurationSec: 90,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    advanceToDualLanternSpawn(sim);
    clearNonBossEnemies(sim);

    const breaker = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'breaker')!;
    const bx = breaker.x;
    const by = breaker.y;

    // 1) Shadow Umbrella facing directly toward player/breaker
    const umbrella = sim.spawnEnemy('shadow_umbrella', bx + 90, by, {
      hpMult: 20,
      facingAngle: Math.PI, // facing left toward player!
    });
    // 2) Resilient + Reflecting dual-affix elite inside 300px
    const elite = sim.spawnEnemy('ink_spirit', bx + 120, by + 30, {
      elite: true,
      affixes: ['resilient', 'reflecting'],
      hpMult: 20,
    });
    elite.reflectHitCount = 2;
    // 3) Boss inside 300px -> must take ZERO damage & ZERO armorBreakTimer
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, bx - 80, by);
    const bossHpBefore = boss.hp;

    const dropsBefore = sim.getSnapshot().drops.length;
    const inkBefore = sim.getSnapshot().inkDrops;

    // Dash directly into Breaker from the left to ignite immediately
    teleportPlayer(sim, bx - 40, by);
    sim.step({ moveX: 1, moveY: 0, dash: true });
    sim.events.drain();

    const snapAfter = sim.getSnapshot();
    expect(snapAfter.midgameDualLanterns?.litKind).toBe('breaker');
    expect(snapAfter.shockwaves.some((s) => s.kind === 'dual_lantern_breaker')).toBe(true);

    // Zero extra ink drops!
    expect(snapAfter.drops.length).toBe(dropsBefore);
    expect(snapAfter.inkDrops).toBe(inkBefore);

    // Boss untouched
    expect(boss.hp).toBe(bossHpBefore);
    expect(boss.armorBreakTimer).toBeUndefined();

    // Umbrella & Elite got 6s armor break, outward knockback away from player (+x), and elite reflecting silenced 6s
    expect(umbrella.armorBreakTimer).toBeCloseTo(MIDGAME_BREAKER_DURATION_SEC, 2);
    expect(umbrella.knockVx).toBeGreaterThan(20);
    expect(elite.armorBreakTimer).toBeCloseTo(MIDGAME_BREAKER_DURATION_SEC, 2);
    expect(elite.reflectSilenceTimer).toBeCloseTo(MIDGAME_BREAKER_DURATION_SEC, 2);
    expect(elite.reflectHitCount).toBe(0);

    // Verify frontal directional hit on Shadow Umbrella bypasses 0.30x shield AND gets 1.25x vulnerability (100 -> 125!)
    const umbHpBeforeHit = umbrella.hp;
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: umbrella.x - 10,
      y: umbrella.y,
      vx: 100,
      vy: 0,
      radius: 20,
      damage: 100,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.3,
      maxLifetime: 0.3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    // Verify non-crit hit on Resilient elite bypasses 0.75x reduction AND gets 1.25x vulnerability (100 -> 125!)
    const eliteHpBeforeHit = elite.hp;
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: elite.x,
      y: elite.y,
      vx: 0,
      vy: 0,
      radius: 20,
      damage: 100,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.3,
      maxLifetime: 0.3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE);
    sim.events.drain();

    expect(umbHpBeforeHit - umbrella.hp).toBe(125);
    expect(eliteHpBeforeHit - elite.hp).toBe(125);
  });

  it('Clearer Lantern sweeps enemy bullets (sparing player bullets), applies 360 knockback + 40% slow with 0 dmg, refills dashes, grants 3.5s +22% speed & draw buff, and drops 0 ink', () => {
    const sim = new CombatSim({
      seed: 'dual-clearer-fx',
      night: 8,
      nightDurationSec: 90,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, moveSpeed: 200, drawSpeed: 1.0 },
    });
    advanceToDualLanternSpawn(sim);
    clearNonBossEnemies(sim);
    clearAllProjectiles(sim);

    const clearer = sim.getSnapshot().midgameDualLanterns!.active.find((n) => n.kind === 'clearer')!;
    const cx = clearer.x;
    const cy = clearer.y;

    // Drain player dash charges down to 1, then dash into clearer (which brings it to 0 before clearer refills to 2!)
    const internalPlayer = (sim as unknown as { player: { dashCharges: number; maxDashCharges: number } }).player;
    internalPlayer.dashCharges = 1;

    // Spawn enemy bullet inside 340px (must clear), enemy bullet outside 340px (must survive), player bullet inside 340px (must survive!)
    sim.spawnProjectile({
      owner: 'enemy',
      x: cx + 100,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.spawnProjectile({
      owner: 'enemy',
      x: cx + 420,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: cx + 60,
      y: cy + 80,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 10,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 3,
      maxLifetime: 3,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });

    // Spawn mob inside 340px (must take 0 dmg, outward knockback away from player, 1.5s 0.6x slow) + Boss inside 340px (immune)
    const mob = sim.spawnEnemy('ink_spirit', cx + 110, cy, { hpMult: 10 });
    const mobHpBefore = mob.hp;
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, cx - 100, cy);
    const bossHpBefore = boss.hp;

    const dropsBefore = sim.getSnapshot().drops.length;
    const inkBefore = sim.getSnapshot().inkDrops;

    // Dash into Clearer from left
    teleportPlayer(sim, cx - 30, cy);
    sim.step({ moveX: 1, moveY: 0, dash: true });
    sim.events.drain();

    const snap = sim.getSnapshot();
    expect(snap.midgameDualLanterns?.litKind).toBe('clearer');
    expect(snap.midgameDualLanterns?.clearerBuffRemaining).toBeCloseTo(MIDGAME_CLEARER_BUFF_SEC, 2);
    expect(snap.shockwaves.some((s) => s.kind === 'dual_lantern_clearer')).toBe(true);

    // 0 extra ink drops!
    expect(snap.drops.length).toBe(dropsBefore);
    expect(snap.inkDrops).toBe(inkBefore);

    // Enemy bullet inside 340px cleared; enemy bullet at 420px & player bullet inside 340px preserved!
    const remainingEnemyProjs = snap.projectiles.filter((pr) => pr.owner === 'enemy');
    const remainingPlayerProjs = snap.projectiles.filter((pr) => pr.owner === 'player');
    expect(remainingEnemyProjs).toHaveLength(1);
    expect(Math.hypot(remainingEnemyProjs[0].x - cx, remainingEnemyProjs[0].y - cy)).toBeGreaterThan(340);
    expect(remainingPlayerProjs).toHaveLength(1);

    // Mob took 0 dmg, strong outward knockback (+x), and 40% slow for 1.5s; Boss immune
    expect(mob.hp).toBe(mobHpBefore);
    expect(mob.knockVx).toBeGreaterThan(100);
    expect(mob.slowTimer).toBeCloseTo(MIDGAME_CLEARER_SLOW_SEC, 2);
    expect(mob.slowFactor).toBeCloseTo(MIDGAME_CLEARER_SLOW_MULT, 4);
    expect(boss.hp).toBe(bossHpBefore);
    expect(boss.slowTimer).toBe(0);

    // Dash charges refilled to full (2/2)!
    expect(snap.player.dashCharges).toBe(snap.player.maxDashCharges);
    expect(snap.player.dashRechargeTimer).toBe(0);

    // Wait for dash active burst to finish (~10 ticks), then measure moveSpeed === 200 * 1.22 = 244 and boosted drawProgress!
    for (let t = 0; t < 12; t++) {
      clearNonBossEnemies(sim);
      sim.step(IDLE);
      sim.events.drain();
    }
    const drawProgBefore = sim.getSnapshot().cards.drawProgress;
    sim.step({ moveX: 1, moveY: 0, dash: false });
    sim.events.drain();
    const buffedSnap = sim.getSnapshot();
    expect(buffedSnap.player.vx).toBeCloseTo(200 * MIDGAME_CLEARER_MOVE_MULT, 2);
    const drawDeltaBuffed = buffedSnap.cards.drawProgress - drawProgBefore;

    // Advance past 3.5s buff expiry -> move speed & draw progress return to 1.0x baseline
    for (let t = 0; t < 220; t++) {
      clearNonBossEnemies(sim);
      sim.step(IDLE);
      sim.events.drain();
    }
    expect(sim.getSnapshot().midgameDualLanterns?.clearerBuffRemaining ?? 0).toBe(0);
    const drawProgBaseBefore = sim.getSnapshot().cards.drawProgress;
    sim.step({ moveX: 1, moveY: 0, dash: false });
    sim.events.drain();
    const baseSnap = sim.getSnapshot();
    expect(baseSnap.player.vx).toBeCloseTo(200, 2);
    const drawDeltaBase = baseSnap.cards.drawProgress - drawProgBaseBefore;
    if (drawDeltaBase > 0 && drawDeltaBuffed > 0) {
      expect(drawDeltaBuffed / drawDeltaBase).toBeCloseTo(MIDGAME_CLEARER_DRAW_MULT, 2);
    }
  });

  it('reproduces bit-identical Replay stateHash, renders with zero earcut & HUD-safe offscreen clamping, integrates hasHandZoneThreat, and guards SynthAudio', () => {
    // 1) Replay determinism on Night 8 with dual lantern spawn & ignition
    const setup = {
      night: 8,
      startingWeapons: [] as [],
      startingStats: { maxHp: 50_000, moveSpeed: 300 },
    };
    const rec = new ReplayRecorder('dual-replay-n8', 'lantern_bearer', setup);
    const simLive = new CombatSim({ seed: 'dual-replay-n8', ...setup });
    let targetX: number | null = null;
    let targetY: number | null = null;
    const totalTicks = 60 * 27;
    for (let t = 0; t < totalTicks; t++) {
      const snap = simLive.getSnapshot();
      let inp: InputFrame = IDLE;
      if (snap.midgameDualLanterns && snap.midgameDualLanterns.active.length === 2) {
        const b = snap.midgameDualLanterns.active.find((n) => n.kind === 'breaker')!;
        targetX = b.x;
        targetY = b.y;
      }
      if (targetX !== null && targetY !== null && snap.midgameDualLanterns?.litKind === null) {
        const dx = targetX - snap.player.x;
        const dy = targetY - snap.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) {
          inp = { moveX: dx / d, moveY: dy / d, dash: d < 180 };
        }
      }
      rec.record(t, inp);
      simLive.step(inp);
      simLive.events.drain();
    }
    expect(simLive.getSnapshot().midgameDualLanterns?.litKind).toBe('breaker');
    const liveHash = simLive.getStateHash();

    const parsed = parseReplay(serializeReplay(rec.snapshot()));
    const player = new ReplayPlayer(parsed);
    const simReplay = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      night: parsed.initialSetup?.night,
      startingWeapons: parsed.initialSetup?.startingWeapons,
      startingStats: parsed.initialSetup?.startingStats,
    });
    for (let t = 0; t < totalTicks; t++) {
      simReplay.step(player.getInputForTick(t));
      simReplay.events.drain();
    }
    expect(simReplay.getStateHash()).toBe(liveHash);

    // 2) ArenaRenderer zero-earcut rendering (in-view, off-screen HUD-safe arrows, armorBreak sigil, clearer halo, shockwaves & cleanup)
    const { scene } = createRendererMockScene();
    const simR = new CombatSim({
      seed: 'dual-render-n8',
      night: 8,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const baseSnap = simR.getSnapshot();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, baseSnap.arena);
    const internal = renderer as unknown as {
      hazardGraphics: { ops: StubGraphicsOps };
      hpBarGraphics: { ops: StubGraphicsOps };
      fxGraphics: { ops: StubGraphicsOps };
      dualLanternOffscreenGraphics: { ops: StubGraphicsOps };
      dualLanternBreakerLabel: { text: string; visible: boolean; x: number; y: number };
      dualLanternClearerLabel: { text: string; visible: boolean; x: number; y: number };
    };

    const brokenMob = simR.spawnEnemy('ink_spirit', 860, 600, { hpMult: 10 });
    brokenMob.armorBreakTimer = 4.5;

    // 2a) In-view dual lanterns + armor-broken enemy + clearer buff halo + both shockwaves -> ZERO earcut
    const inViewSnap: CombatSnapshot = {
      ...simR.getSnapshot(),
      night: 8,
      enemies: [brokenMob],
      hazards: [],
      midgameDualLanterns: {
        active: [
          {
            kind: 'breaker',
            x: 680,
            y: 560,
            radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
            timeRemaining: 12,
            maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
            chargeSec: 0.4,
            chargeRequired: MIDGAME_BREAKER_CHARGE_SEC,
            playerInside: false,
          },
          {
            kind: 'clearer',
            x: 1020,
            y: 560,
            radius: MIDGAME_DUAL_LANTERN_RADIUS_PX,
            timeRemaining: 12,
            maxDuration: MIDGAME_DUAL_LANTERN_DURATION_SEC,
            chargeSec: 0.2,
            chargeRequired: MIDGAME_CLEARER_CHARGE_SEC,
            playerInside: false,
          },
        ],
        litKind: null,
        clearerBuffRemaining: 2.5,
      },
      shockwaves: [
        { id: 9501, kind: 'dual_lantern_breaker', x: 680, y: 560, radius: 300, timer: 0.3, duration: 0.48, element: 'ember' },
        { id: 9502, kind: 'dual_lantern_clearer', x: 1020, y: 560, radius: 340, timer: 0.3, duration: 0.48, element: 'frost' },
      ],
    };
    renderer.render(inViewSnap, 1 / 60);
    for (const g of [internal.hazardGraphics, internal.hpBarGraphics, internal.fxGraphics, internal.dualLanternOffscreenGraphics]) {
      expect(g.ops.fillCircle).toBe(0);
      expect(g.ops.fillEllipse).toBe(0);
      expect(g.ops.fillRoundedRect).toBe(0);
      expect(g.ops.fillPath).toBe(0);
    }
    expect(internal.dualLanternBreakerLabel.visible).toBe(true);
    expect(internal.dualLanternBreakerLabel.text).toContain('破军灯');
    expect(internal.dualLanternClearerLabel.visible).toBe(true);
    expect(internal.dualLanternClearerLabel.text).toContain('清街灯');

    // 2b) Off-screen dual lanterns -> edge-clamped labels & offscreen chevron arrows with zero earcut
    const offscreenSnap: CombatSnapshot = {
      ...inViewSnap,
      shockwaves: [],
      midgameDualLanterns: {
        active: [
          { ...inViewSnap.midgameDualLanterns!.active[0], x: 50, y: 50 },
          { ...inViewSnap.midgameDualLanterns!.active[1], x: 1550, y: 1120 },
        ],
        litKind: null,
        clearerBuffRemaining: 0,
      },
    };
    renderer.render(offscreenSnap, 1 / 60);
    expect(internal.dualLanternBreakerLabel.visible).toBe(true);
    expect(internal.dualLanternBreakerLabel.text).toBe('破军灯');
    expect(internal.dualLanternClearerLabel.visible).toBe(true);
    expect(internal.dualLanternClearerLabel.text).toBe('清街灯');
    expect(internal.dualLanternOffscreenGraphics.ops.lineBetween).toBeGreaterThanOrEqual(8);
    expect(internal.dualLanternOffscreenGraphics.ops.fillCircle).toBe(0);
    // Labels clamped safely within 720p HUD bounds (avoiding top HUD & bottom hand dock)
    expect(internal.dualLanternBreakerLabel.y).toBeGreaterThanOrEqual(112);
    expect(internal.dualLanternClearerLabel.y).toBeLessThanOrEqual(720 - 186);

    // 2c) Extinguished dual lanterns -> labels hide immediately & offscreen graphics cleared
    renderer.render({ ...offscreenSnap, midgameDualLanterns: null }, 1 / 60);
    expect(internal.dualLanternBreakerLabel.visible).toBe(false);
    expect(internal.dualLanternClearerLabel.visible).toBe(false);
    expect(internal.dualLanternOffscreenGraphics.ops.lineBetween).toBe(0);
    renderer.destroy();

    // 3) ArenaScene.hasHandDockThreat detects bottom-dock overlap with active dual lantern
    const handDockTestSnap: CombatSnapshot = { ...inViewSnap, enemies: [] };
    expect(hasHandDockThreat(handDockTestSnap, 600, 760, 500, 620)).toBe(true);
    expect(hasHandDockThreat(handDockTestSnap, 100, 200, 100, 200)).toBe(false);

    // 4) SynthAudio playDualLanternBreaker & playDualLanternClearer finite params, 0.16s throttle & negative/NaN guard
    const strict = createStrictFiniteAudioContext(1.0);
    const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = function MockAudioContext() {
      return strict.ctx;
    };
    try {
      const audio = new SynthAudio();
      audio.unlock();

      strict.resetCounts();
      audio.playDualLanternBreaker();
      expect(strict.getOscCount()).toBe(3);
      expect(strict.getNoiseCount()).toBe(1);

      strict.ctx.currentTime = 1.1; // < 0.16s throttled
      strict.resetCounts();
      audio.playDualLanternBreaker();
      expect(strict.getOscCount()).toBe(0);

      strict.ctx.currentTime = 2.0;
      strict.resetCounts();
      audio.playDualLanternClearer();
      expect(strict.getOscCount()).toBe(3);
      expect(strict.getNoiseCount()).toBe(1);

      strict.ctx.currentTime = 2.08; // < 0.16s throttled
      strict.resetCounts();
      audio.playDualLanternClearer();
      expect(strict.getOscCount()).toBe(0);

      // handleShockwaves dispatch once per ID
      strict.ctx.currentTime = 3.0;
      strict.resetCounts();
      const sws: ShockwaveEffect[] = [
        { id: 9801, kind: 'dual_lantern_breaker', x: 500, y: 500, radius: 300, timer: 0.48, duration: 0.48 },
        { id: 9802, kind: 'dual_lantern_clearer', x: 900, y: 500, radius: 340, timer: 0.48, duration: 0.48 },
      ];
      audio.handleShockwaves(sws);
      expect(strict.getOscCount()).toBe(6);
      expect(strict.getNoiseCount()).toBe(2);

      strict.ctx.currentTime = 3.6;
      strict.resetCounts();
      audio.handleShockwaves(sws);
      expect(strict.getOscCount()).toBe(0);

      for (const badTime of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        strict.ctx.currentTime = badTime;
        strict.resetCounts();
        audio.playDualLanternBreaker();
        audio.playDualLanternClearer();
        expect(strict.getOscCount()).toBe(0);
        expect(strict.getNoiseCount()).toBe(0);
      }
      audio.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
    }
  });
});
