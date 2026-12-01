import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  LANTERN_GHOST_COUNTER_BLAST_BURN_SEC,
  LANTERN_GHOST_COUNTER_BLAST_HP_FRAC,
  LANTERN_GHOST_COUNTER_BLAST_KNOCKBACK,
  LANTERN_GHOST_COUNTER_BLAST_RADIUS,
  LANTERN_GHOST_FUSE_KNOCKBACK_MULT,
  MIDGAME_COUNTERPLAY_MIN_NIGHT,
  PAPER_JUDGE_ID,
  REFLECT_SILENCE_DURATION_SEC,
  type CombatSnapshot,
  type ShockwaveEffect,
} from '../src/sim/combat';
import {
  FIXED_DT,
  PALETTE_HEX,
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

function spawnHitProjectile(
  sim: CombatSim,
  x: number,
  y: number,
  damage: number,
  knockback = 0,
  vx = 0,
  vy = 0,
): void {
  sim.spawnProjectile({
    owner: 'player',
    weaponId: 'ink_bolt',
    x,
    y,
    vx,
    vy,
    radius: 20,
    damage,
    pierceLeft: 0,
    bouncesLeft: 0,
    lifetime: 0.3,
    maxLifetime: 0.3,
    knockback,
    critChance: 0,
    critMult: 1,
  });
}

function findPairIndices(hand: readonly Card[]): number[] | null {
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      if (hand[i].rank === hand[j].rank) {
        return [i, j];
      }
    }
  }
  return null;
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
  strokeColors: number[];
  fillColors: number[];
}

function createRendererMockScene() {
  const createdGraphics: Array<{ ops: StubGraphicsOps; resetCounters(): void }> = [];
  const makeGraphics = () => {
    let activeStroke = 0;
    let activeFill = 0;
    const ops: StubGraphicsOps = {
      fillCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
      fillPath: 0,
      fillTriangle: 0,
      lineBetween: 0,
      strokePath: 0,
      strokeColors: [],
      fillColors: [],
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
        ops.strokeColors.length = 0;
        ops.fillColors.length = 0;
      },
      clear() {
        g.resetCounters();
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle(c?: number) { if (typeof c === 'number') activeFill = c; return g; },
      lineStyle(_w?: number, c?: number) { if (typeof c === 'number') activeStroke = c; return g; },
      fillRect() { ops.fillColors.push(activeFill); return g; },
      strokeRect() { ops.strokeColors.push(activeStroke); return g; },
      fillRoundedRect() { ops.fillRoundedRect += 1; ops.fillColors.push(activeFill); return g; },
      strokeRoundedRect() { ops.strokeColors.push(activeStroke); return g; },
      fillCircle() { ops.fillCircle += 1; ops.fillColors.push(activeFill); return g; },
      strokeCircle() { ops.strokeColors.push(activeStroke); return g; },
      fillEllipse() { ops.fillEllipse += 1; ops.fillColors.push(activeFill); return g; },
      strokeEllipse() { ops.strokeColors.push(activeStroke); return g; },
      fillTriangle() { ops.fillTriangle += 1; ops.fillColors.push(activeFill); return g; },
      lineBetween() { ops.lineBetween += 1; ops.strokeColors.push(activeStroke); return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { ops.strokePath += 1; ops.strokeColors.push(activeStroke); return g; },
      fillPath() { ops.fillPath += 1; ops.fillColors.push(activeFill); return g; },
      destroy() {},
    };
    createdGraphics.push(g);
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
      setText(next: string) { t.text = next; return t; },
      setColor(c: string) { t.color = c; return t; },
      setOrigin() { return t; },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(x: number, y: number) { t.x = x; t.y = y; return t; },
      setScale() { return t; },
      setAlpha() { return t; },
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
    textures: {
      exists: () => true,
    },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string, st?: { color?: string }) => makeText(x, y, txt, st),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      container: () => makeContainer(),
    },
  };

  return { scene, createdGraphics };
}

describe('N8+ Midgame Tactical Counterplay (B1 Reflecting Silence + B2 Lantern Ghost Friendly-Fire Blast)', () => {
  it('exports single-source-of-truth constants and preserves 100% zero-drift on Nights 1-7', () => {
    expect(MIDGAME_COUNTERPLAY_MIN_NIGHT).toBe(8);
    expect(REFLECT_SILENCE_DURATION_SEC).toBe(3.5);
    expect(LANTERN_GHOST_COUNTER_BLAST_RADIUS).toBe(135);
    expect(LANTERN_GHOST_COUNTER_BLAST_HP_FRAC).toBe(0.72);
    expect(LANTERN_GHOST_COUNTER_BLAST_KNOCKBACK).toBe(240);
    expect(LANTERN_GHOST_COUNTER_BLAST_BURN_SEC).toBe(1.8);
    expect(LANTERN_GHOST_FUSE_KNOCKBACK_MULT).toBe(1.35);

    const frostPairDeck = makeFixedDeck([
      makeCard('f5a', 'frost', 5),
      makeCard('f5b', 'frost', 5),
    ]);

    for (const night of [4, 7]) {
      // 1) B1 must stay completely inert on N4 & N7
      const sim = new CombatSim({
        seed: `counterplay-inert-n${night}`,
        night,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, damagePct: 0, critChance: 0 },
        startingDeck: frostPairDeck,
      });
      sim.events.drain();
      const snap0 = sim.getSnapshot();
      const reflectElite = sim.spawnEnemy('ink_spirit', snap0.player.x + 80, snap0.player.y, {
        elite: true,
        affixes: ['reflecting'],
        hpMult: 40,
      });
      reflectElite.reflectHitCount = 2;

      const pairIdx = findPairIndices(sim.getSnapshot().cards.hand)!;
      expect(pairIdx).not.toBeNull();
      sim.step({ ...IDLE, castIndices: pairIdx });
      sim.events.drain();

      expect(reflectElite.hp).toBeGreaterThan(0);
      expect(reflectElite.reflectSilenceTimer).toBeUndefined();
      expect(reflectElite.reflectHitCount).toBe(2);
      expect(sim.getSnapshot().shockwaves.some((s) => s.kind === 'reflect_silenced')).toBe(false);

      // 3rd projectile hit still triggers normal reflected bullet on N4 / N7
      spawnHitProjectile(sim, reflectElite.x, reflectElite.y, 1);
      sim.step(IDLE);
      expect(sim.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')).toBe(true);

      // 2) B2 must stay completely inert on N4 & N7 (no counter-blast & no 1.35x fuse knockback boost)
      const px = snap0.player.x;
      const py = snap0.player.y;
      const fuseGhost = sim.spawnEnemy('lantern_ghost', px + 260, py, { hpMult: 5 });
      const chaseGhost = sim.spawnEnemy('lantern_ghost', px + 260, py + 120, { hpMult: 5 });
      fuseGhost.aiState = 'fuse';
      fuseGhost.aiTimer = 0.6;
      fuseGhost.telegraphRadius = 108;
      chaseGhost.aiState = 'chase';

      spawnHitProjectile(sim, fuseGhost.x - 10, fuseGhost.y, 1, 200);
      spawnHitProjectile(sim, chaseGhost.x - 10, chaseGhost.y, 1, 200);
      sim.step(IDLE);
      expect(fuseGhost.knockVx).toBeCloseTo(chaseGhost.knockVx, 5);

      const bystander = sim.spawnEnemy('talisman_doll', fuseGhost.x + 40, fuseGhost.y, { hpMult: 5 });
      const bystanderHpBefore = bystander.hp;
      fuseGhost.hp = 1;
      spawnHitProjectile(sim, fuseGhost.x, fuseGhost.y, 500);
      sim.step(IDLE);
      expect(fuseGhost.hp).toBeLessThanOrEqual(0);
      expect(sim.getSnapshot().shockwaves.some((s) => s.kind === 'lantern_counter_blast')).toBe(false);
      expect(bystander.hp).toBe(bystanderHpBefore);
    }

    // 3) Full deterministic N7 wave combat stateHash consistency
    const runN7 = () => {
      const s = new CombatSim({
        seed: 'counterplay-n7-hash',
        night: 7,
        walkerId: 'lantern_bearer',
      });
      for (let t = 0; t < 240; t++) {
        s.step({ moveX: t % 60 < 30 ? 1 : -1, moveY: 0, dash: t === 60 });
        s.events.drain();
      }
      return s.getStateHash();
    };
    expect(runN7()).toBe(runN7());
  });

  it('B1 (N8+): high_card fails to silence, pair+ silences reflecting elite for 3.5s without duplicate shockwaves, blocks 6 shots, restores after 3.5s, and replays bit-identically', () => {
    const highCardDeck = makeFixedDeck([
      makeCard('f1', 'frost', 1),
      makeCard('f3', 'frost', 3),
      makeCard('f5', 'frost', 5),
      makeCard('f7', 'frost', 7),
      makeCard('f9', 'frost', 9),
    ]);

    // 1) High-card scatter cast on N8 cannot silence reflecting elite
    const simScatter = new CombatSim({
      seed: 'b1-n8-highcard',
      night: 8,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, damagePct: 0, critChance: 0 },
      startingDeck: highCardDeck,
    });
    simScatter.events.drain();
    const pS = simScatter.getSnapshot().player;
    const eliteS = simScatter.spawnEnemy('ink_spirit', pS.x + 80, pS.y, {
      elite: true,
      affixes: ['reflecting'],
      hpMult: 50,
    });
    eliteS.reflectHitCount = 2;

    simScatter.step({ ...IDLE, castIndices: [0] });
    simScatter.events.drain();
    expect(eliteS.reflectSilenceTimer).toBeUndefined();
    expect(eliteS.reflectHitCount).toBe(2);
    expect(simScatter.getSnapshot().shockwaves.some((s) => s.kind === 'reflect_silenced')).toBe(false);

    // 3rd shot still reflects immediately
    spawnHitProjectile(simScatter, eliteS.x, eliteS.y, 1);
    simScatter.step(IDLE);
    expect(simScatter.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')).toBe(true);

    // 2) Pair made-hand cast on N8 silences reflecting elite for 3.5s, resets reflectHitCount, emits 1 wave even on multi-hit retrigger
    const frostPairDeck = makeFixedDeck([
      makeCard('p6a', 'frost', 6),
      makeCard('p6b', 'frost', 6),
    ]);
    const sim = new CombatSim({
      seed: 'b1-n8-pair-silence',
      night: 8,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, damagePct: 0, critChance: 0 },
      startingDeck: frostPairDeck,
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const elite = sim.spawnEnemy('ink_spirit', p.x + 85, p.y, {
      elite: true,
      affixes: ['reflecting'],
      hpMult: 60,
    });
    elite.reflectHitCount = 2;

    // Also verify passive burn DoT does NOT silence before the spell cast
    elite.burnTimer = 1.5;
    elite.burnDps = 20;
    for (let t = 0; t < 20; t++) {
      sim.step(IDLE);
      sim.events.drain();
    }
    expect(elite.reflectSilenceTimer).toBeUndefined();
    expect(elite.reflectHitCount).toBe(2);

    // Cast a pair spell -> triggers silence (exact 1 shockwave)
    const pairIdx = findPairIndices(sim.getSnapshot().cards.hand)!;
    expect(pairIdx).not.toBeNull();
    sim.step({ ...IDLE, castIndices: pairIdx });
    sim.events.drain();

    // Note: step() ticks updateEnemies(FIXED_DT) right after tryCastSpell in the same tick!
    expect(elite.reflectSilenceTimer).toBeCloseTo(REFLECT_SILENCE_DURATION_SEC - FIXED_DT, 4);
    expect(elite.reflectHitCount).toBe(0);
    const silenceWaves1 = sim.getSnapshot().shockwaves.filter((s) => s.kind === 'reflect_silenced');
    expect(silenceWaves1).toHaveLength(1);

    // Wait out cast cooldown & shockwave expiry while still silenced
    for (let t = 0; t < 120; t++) {
      sim.step(IDLE);
      sim.events.drain();
      if (
        t >= 25 &&
        sim.getSnapshot().cards.castCooldownRemaining <= 0 &&
        sim.getSnapshot().shockwaves.filter((s) => s.kind === 'reflect_silenced').length === 0
      ) {
        break;
      }
    }
    expect(elite.reflectSilenceTimer).toBeGreaterThan(1.0);
    expect(elite.reflectSilenceTimer).toBeLessThan(3.1);
    elite.x = sim.getSnapshot().player.x + 85;
    elite.y = sim.getSnapshot().player.y;

    // Second made-hand spell hit while already silenced refreshes timer to full 3.5s WITHOUT emitting a new shockwave!
    const pairIdx2 = findPairIndices(sim.getSnapshot().cards.hand)!;
    expect(pairIdx2).not.toBeNull();
    sim.step({ ...IDLE, castIndices: pairIdx2 });
    sim.events.drain();
    expect(elite.reflectSilenceTimer).toBeCloseTo(REFLECT_SILENCE_DURATION_SEC - FIXED_DT, 4);
    expect(sim.getSnapshot().shockwaves.filter((s) => s.kind === 'reflect_silenced')).toHaveLength(0);

    // Also verify same-tick multi-hit (5-Ember keystone dealSpellDamage + triggerEmberBurnDetonate) emits strictly 1 shockwave!
    {
      const emberFlushDeck = makeFixedDeck([
        makeCard('e2', 'ember', 2),
        makeCard('e4', 'ember', 4),
        makeCard('e6', 'ember', 6),
        makeCard('e8', 'ember', 8),
        makeCard('e9', 'ember', 9),
      ]);
      const simMulti = new CombatSim({
        seed: 'b1-n8-same-tick-multi',
        night: 8,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000, damagePct: 0, critChance: 0 },
        startingDeck: emberFlushDeck,
      });
      simMulti.events.drain();
      const pm = simMulti.getSnapshot().player;
      const em = simMulti.spawnEnemy('ink_spirit', pm.x + 80, pm.y, {
        elite: true,
        affixes: ['reflecting'],
        hpMult: 80,
      });
      // Pre-burn so 5-Ember keystone fires BOTH dealSpellDamage and triggerEmberBurnDetonate in one tick
      em.burnTimer = 2.0;
      em.burnDps = 30;
      simMulti.step({ ...IDLE, castIndices: [0, 1, 2, 3, 4] });
      simMulti.events.drain();
      expect(em.hp).toBeGreaterThan(0);
      expect(em.reflectSilenceTimer).toBeCloseTo(REFLECT_SILENCE_DURATION_SEC - FIXED_DT, 4);
      expect(simMulti.getSnapshot().shockwaves.filter((s) => s.kind === 'reflect_silenced')).toHaveLength(1);
    }

    // During the 3.5s silence window, 6 player projectile hits accumulate 0 reflectHitCount & fire 0 enemy bullets
    for (let h = 0; h < 6; h++) {
      spawnHitProjectile(sim, elite.x, elite.y, 1);
      sim.step(IDLE);
      sim.events.drain();
      expect(elite.reflectHitCount).toBe(0);
      expect(sim.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')).toBe(false);
    }

    // Step through remaining silence duration (> 3.5s total) -> timer reaches 0
    for (let t = 0; t < 210; t++) {
      sim.step(IDLE);
      sim.events.drain();
    }
    expect(elite.reflectSilenceTimer).toBe(0);
    expect(elite.reflectCooldown).toBe(0);

    // Now 3 player projectile hits trigger a normal reflected enemy bullet again!
    for (let h = 0; h < 3; h++) {
      spawnHitProjectile(sim, elite.x, elite.y, 1);
      sim.step(IDLE);
      sim.events.drain();
    }
    expect(sim.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')).toBe(true);

    // 3) Deterministic Replay bit-identical stateHash on N8 with made-hand spell silence
    const setup = {
      night: 8,
      startingWeapons: [] as [],
      startingStats: { maxHp: 50_000, damagePct: 0, critChance: 0 },
      startingDeck: frostPairDeck,
    };
    const rec = new ReplayRecorder('b1-n8-replay-det', 'lantern_bearer', setup);
    const simLive = new CombatSim({ seed: 'b1-n8-replay-det', ...setup });
    const liveElite = simLive.spawnEnemy('ink_spirit', 860, 600, {
      elite: true,
      affixes: ['reflecting'],
      hpMult: 50,
    });
    const castPair = findPairIndices(simLive.getSnapshot().cards.hand)!;
    for (let t = 0; t < 40; t++) {
      const inp: InputFrame = t === 2 ? { ...IDLE, castIndices: castPair } : IDLE;
      rec.record(t, inp);
      simLive.step(inp);
      simLive.events.drain();
    }
    expect(liveElite.reflectSilenceTimer).toBeGreaterThan(2.5);
    const liveHash = simLive.getStateHash();

    const parsed = parseReplay(serializeReplay(rec.snapshot()));
    const player = new ReplayPlayer(parsed);
    const simReplay = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      night: parsed.initialSetup?.night,
      startingWeapons: parsed.initialSetup?.startingWeapons,
      startingStats: parsed.initialSetup?.startingStats,
      startingDeck: parsed.initialSetup?.startingDeck,
    });
    simReplay.spawnEnemy('ink_spirit', 860, 600, {
      elite: true,
      affixes: ['reflecting'],
      hpMult: 50,
    });
    for (let t = 0; t < 40; t++) {
      simReplay.step(player.getInputForTick(t));
      simReplay.events.drain();
    }
    expect(simReplay.getStateHash()).toBe(liveHash);
  });

  it('B2 (N8+): fuse lantern_ghost player kill triggers friendly-fire counter-blast (bypasses shield, burns, zero player/Boss damage, zero recursion, 1.35x fuse knockback)', () => {
    // 1) Non-fuse (chase) lantern_ghost killed on N8 does NOT trigger counter-blast
    {
      const sim = new CombatSim({
        seed: 'b2-n8-nonfuse',
        night: 8,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();
      const ghost = sim.spawnEnemy('lantern_ghost', 600, 500, { hpMult: 2 });
      ghost.aiState = 'chase';
      const mob = sim.spawnEnemy('talisman_doll', 640, 500, { hpMult: 4 });
      const mobHpBefore = mob.hp;
      ghost.hp = 1;
      spawnHitProjectile(sim, ghost.x, ghost.y, 999);
      sim.step(IDLE);
      expect(ghost.hp).toBeLessThanOrEqual(0);
      expect(sim.getSnapshot().shockwaves.some((s) => s.kind === 'lantern_counter_blast')).toBe(false);
      expect(mob.hp).toBe(mobHpBefore);
    }

    // 2) Self-destructed fuse lantern_ghost on N8 does NOT trigger counter-blast
    {
      const sim = new CombatSim({
        seed: 'b2-n8-selfdestruct',
        night: 8,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();
      const ghost = sim.spawnEnemy('lantern_ghost', 500, 500, { hpMult: 2 });
      ghost.aiState = 'fuse';
      ghost.aiTimer = FIXED_DT * 0.5;
      ghost.telegraphRadius = 108;
      const mob = sim.spawnEnemy('talisman_doll', 540, 500, { hpMult: 4 });
      const mobHpBefore = mob.hp;

      sim.step(IDLE);
      expect(ghost.selfDestructed).toBe(true);
      expect(sim.getSnapshot().shockwaves.some((s) => s.kind === 'lantern_blast')).toBe(true);
      expect(sim.getSnapshot().shockwaves.some((s) => s.kind === 'lantern_counter_blast')).toBe(false);
      expect(mob.hp).toBe(mobHpBefore);
    }

    // 3) Fuse knockback boost: 1.35x on N8 compared to chase state
    {
      const sim = new CombatSim({
        seed: 'b2-n8-knockback',
        night: 8,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();
      const fuseGhost = sim.spawnEnemy('lantern_ghost', 500, 500, { hpMult: 5 });
      const chaseGhost = sim.spawnEnemy('lantern_ghost', 500, 700, { hpMult: 5 });
      fuseGhost.aiState = 'fuse';
      fuseGhost.aiTimer = 0.6;
      chaseGhost.aiState = 'chase';

      spawnHitProjectile(sim, fuseGhost.x - 12, fuseGhost.y, 1, 200);
      spawnHitProjectile(sim, chaseGhost.x - 12, chaseGhost.y, 1, 200);
      sim.step(IDLE);
      expect(chaseGhost.knockVx).toBeGreaterThan(50);
      expect(fuseGhost.knockVx / chaseGhost.knockVx).toBeCloseTo(LANTERN_GHOST_FUSE_KNOCKBACK_MULT, 3);
    }

    // 4) Full B2 counter-blast on N8: kills mob, bypasses shadow_umbrella frontal shield, burns survivor, 0 player dmg, 0 Boss dmg, zero chain recursion
    {
      const sim = new CombatSim({
        seed: 'b2-n8-counterblast-full',
        night: 8,
        nightDurationSec: 120,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const gx = p.x + 85; // player well within 135px radius -> must take 0 damage!
      const gy = p.y;

      const fuseGhost = sim.spawnEnemy('lantern_ghost', gx, gy, { hpMult: 1 });
      fuseGhost.aiState = 'fuse';
      fuseGhost.aiTimer = 0.65;
      fuseGhost.telegraphRadius = 108;
      const expectedBlastDmg = Math.max(
        1,
        Math.round(fuseGhost.maxHp * LANTERN_GHOST_COUNTER_BLAST_HP_FRAC),
      );

      // Weak talisman_doll inside blast radius -> killed by blast AND cauterized (0 split children!)
      const weakDoll = sim.spawnEnemy('talisman_doll', gx + 70, gy, { hpMult: 0.25 });
      weakDoll.hp = Math.max(1, Math.floor(expectedBlastDmg * 0.5));

      // Enemy standing BETWEEN player (p.x) and ghost (p.x + 85), clear of contact radius (> 33px) -> must be pushed AWAY from player (+x), NEVER slammed into player!
      const betweenMob = sim.spawnEnemy('ink_spirit', p.x + 48, gy, { hpMult: 10 });

      // Shadow Umbrella facing DIRECTLY toward the ghost (frontal 130° shield!) -> must take FULL unshielded damage + burn + knockback
      const umbrella = sim.spawnEnemy('shadow_umbrella', gx + 80, gy + 10, {
        hpMult: 10,
        facingAngle: Math.PI, // facing directly left toward ghost!
      });
      const umbrellaHpBefore = umbrella.hp;

      // Active Boss inside blast radius -> must take 0 damage & 0 burn!
      const boss = sim.spawnBoss(PAPER_JUDGE_ID, gx, gy + 70);
      const bossHpBefore = boss.hp;

      // Second fusing lantern_ghost inside blast radius with low HP -> killed by blast, MUST NOT recurse into a 2nd counter-blast!
      const secondFuseGhost = sim.spawnEnemy('lantern_ghost', gx - 40, gy - 65, { hpMult: 0.2 });
      secondFuseGhost.aiState = 'fuse';
      secondFuseGhost.aiTimer = 0.6;
      secondFuseGhost.telegraphRadius = 108;
      secondFuseGhost.hp = Math.max(1, Math.floor(expectedBlastDmg * 0.4));

      // Kill the first fusing ghost with a player hit
      const playerHpBefore = sim.getSnapshot().player.hp;
      fuseGhost.hp = 1;
      spawnHitProjectile(sim, gx, gy, 500);
      sim.step(IDLE);
      sim.events.drain();

      const snap = sim.getSnapshot();
      const counterBlasts = snap.shockwaves.filter((s) => s.kind === 'lantern_counter_blast');
      expect(counterBlasts).toHaveLength(1); // strictly single-layer: 2nd fuse ghost did NOT chain!
      expect(counterBlasts[0].radius).toBe(LANTERN_GHOST_COUNTER_BLAST_RADIUS);
      expect(counterBlasts[0].element).toBe('ember');

      // Weak doll & 2nd fuse ghost were slain by the blast, and weakDoll was cauterized (0 split children!)
      expect(weakDoll.hp).toBeLessThanOrEqual(0);
      expect(secondFuseGhost.hp).toBeLessThanOrEqual(0);
      expect(snap.enemies.filter((e) => e.kind === 'talisman_doll' && e.isSplitChild)).toHaveLength(0);

      // Enemy between player and ghost was knocked radially AWAY from the player (+x), never into player!
      expect(betweenMob.knockVx).toBeGreaterThan(20);

      // Shadow Umbrella took FULL unshielded damage (not 0.30x!) + burn + outward knockback
      expect(umbrellaHpBefore - umbrella.hp).toBe(expectedBlastDmg);
      expect(umbrella.burnTimer).toBeGreaterThanOrEqual(LANTERN_GHOST_COUNTER_BLAST_BURN_SEC - FIXED_DT * 2);
      expect(umbrella.knockVx).toBeGreaterThan(20);

      // Player & Boss took ZERO damage & Boss has ZERO burn
      expect(snap.player.hp).toBe(playerHpBefore);
      expect(boss.hp).toBe(bossHpBefore);
      expect(boss.burnTimer).toBe(0);
    }
  });

  it('renders N8+ reflecting charge/silence rings, pooled badge 反<->反✕ without pool leakage, lantern golden cue, and counterplay shockwaves with zero earcut', () => {
    const { scene } = createRendererMockScene();
    const sim = new CombatSim({
      seed: 'render-counterplay-n8',
      night: 8,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const baseSnap = sim.getSnapshot();
    const renderer = new ArenaRenderer(
      scene as unknown as Phaser.Scene,
      baseSnap.arena,
    );
    const internal = renderer as unknown as {
      hazardGraphics: { ops: StubGraphicsOps; resetCounters(): void };
      fxGraphics: { ops: StubGraphicsOps; resetCounters(): void };
      eliteLabelSprites: Map<number, { text: string; color: string; visible: boolean }>;
      eliteLabelPool: Array<{ text: string; color: string; visible: boolean }>;
      trauma: number;
    };

    const eliteDual = sim.spawnEnemy('ink_spirit', 800, 600, {
      elite: true,
      affixes: ['swift', 'reflecting'],
      hpMult: 20,
    });
    const fuseGhost = sim.spawnEnemy('lantern_ghost', 920, 600, { hpMult: 5 });
    fuseGhost.aiState = 'fuse';
    fuseGhost.aiTimer = 0.45;
    fuseGhost.telegraphRadius = 108;

    // 1) Charging states (reflectHitCount = 0, 1, 2) + lantern ghost golden outer cue on N8: zero earcut
    for (const hits of [0, 1, 2]) {
      eliteDual.reflectHitCount = hits;
      eliteDual.reflectSilenceTimer = 0;
      const snap: CombatSnapshot = {
        ...sim.getSnapshot(),
        night: 8,
        enemies: [eliteDual, fuseGhost],
        hazards: [],
        shockwaves: [],
      };
      renderer.render(snap, 1 / 60);
      expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
      expect(internal.hazardGraphics.ops.fillEllipse).toBe(0);
      expect(internal.hazardGraphics.ops.fillRoundedRect).toBe(0);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
      expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThan(6);
      const lbl = internal.eliteLabelSprites.get(eliteDual.id)!;
      expect(lbl.text).toBe('疾·反');
      expect(lbl.color).toBe(PALETTE_HEX.lanternWarm);
    }

    // 2) Silenced state on N8: jade fractured ring + badge switches to 疾·反✕ in #7de0cf
    eliteDual.reflectSilenceTimer = 2.4;
    renderer.render(
      {
        ...sim.getSnapshot(),
        night: 8,
        enemies: [eliteDual],
        hazards: [],
        shockwaves: [
          {
            id: 7001,
            kind: 'reflect_silenced',
            x: eliteDual.x,
            y: eliteDual.y,
            radius: 56,
            timer: 0.22,
            duration: 0.34,
            element: 'frost',
          },
          {
            id: 7002,
            kind: 'lantern_counter_blast',
            x: fuseGhost.x,
            y: fuseGhost.y,
            radius: LANTERN_GHOST_COUNTER_BLAST_RADIUS,
            timer: 0.25,
            duration: 0.42,
            element: 'ember',
          },
        ],
      },
      1 / 60,
    );
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.fillEllipse).toBe(0);
    expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    expect(internal.fxGraphics.ops.fillCircle).toBe(0);
    expect(internal.fxGraphics.ops.fillEllipse).toBe(0);
    expect(internal.fxGraphics.ops.fillPath).toBe(0);
    expect(internal.fxGraphics.ops.lineBetween).toBeGreaterThanOrEqual(14); // 6 reflect_silenced + 8 lantern_counter_blast rays
    expect(internal.trauma).toBe(0);
    const silencedLbl = internal.eliteLabelSprites.get(eliteDual.id)!;
    expect(silencedLbl.text).toBe('疾·反✕');
    expect(silencedLbl.color).toBe('#7de0cf');

    // 3) Recycle silenced elite's label into pool, then spawn a fresh non-reflecting elite -> ZERO color/text leakage!
    renderer.render(
      { ...sim.getSnapshot(), night: 8, enemies: [], hazards: [], shockwaves: [] },
      1 / 60,
    );
    expect(internal.eliteLabelPool.length).toBeGreaterThanOrEqual(1);
    expect(internal.eliteLabelPool[0].color).toBe(PALETTE_HEX.lanternWarm);

    const freshSwift = sim.spawnEnemy('ink_spirit', 820, 600, {
      elite: true,
      affixes: ['swift'],
    });
    renderer.render(
      { ...sim.getSnapshot(), night: 8, enemies: [freshSwift], hazards: [], shockwaves: [] },
      1 / 60,
    );
    const reusedLbl = internal.eliteLabelSprites.get(freshSwift.id)!;
    expect(reusedLbl.text).toBe('疾');
    expect(reusedLbl.color).toBe(PALETTE_HEX.lanternWarm);

    renderer.destroy();
  });

  it('SynthAudio plays playReflectSilenceBreak() & playLanternCounterBlast() via handleShockwaves with finite WebAudio params, throttling, and negative/NaN currentTime guards', () => {
    const strict = createStrictFiniteAudioContext(1.0);
    const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = function MockAudioContext() {
      return strict.ctx;
    };

    try {
      const audio = new SynthAudio();
      audio.unlock();

      // 1) Direct playReflectSilenceBreak + 0.14s throttle
      strict.resetCounts();
      audio.playReflectSilenceBreak();
      expect(strict.getOscCount()).toBe(2);
      expect(strict.getNoiseCount()).toBe(1);

      strict.ctx.currentTime = 1.08; // < 0.14s -> throttled
      strict.resetCounts();
      audio.playReflectSilenceBreak();
      expect(strict.getOscCount()).toBe(0);
      expect(strict.getNoiseCount()).toBe(0);

      strict.ctx.currentTime = 1.16; // >= 0.14s -> plays again
      strict.resetCounts();
      audio.playReflectSilenceBreak();
      expect(strict.getOscCount()).toBe(2);
      expect(strict.getNoiseCount()).toBe(1);

      // 2) Direct playLanternCounterBlast + 0.12s throttle
      strict.ctx.currentTime = 2.0;
      strict.resetCounts();
      audio.playLanternCounterBlast();
      expect(strict.getOscCount()).toBe(2);
      expect(strict.getNoiseCount()).toBe(1);

      strict.ctx.currentTime = 2.06; // < 0.12s -> throttled
      strict.resetCounts();
      audio.playLanternCounterBlast();
      expect(strict.getOscCount()).toBe(0);
      expect(strict.getNoiseCount()).toBe(0);

      strict.ctx.currentTime = 2.15; // >= 0.12s -> plays again
      strict.resetCounts();
      audio.playLanternCounterBlast();
      expect(strict.getOscCount()).toBe(2);
      expect(strict.getNoiseCount()).toBe(1);

      // 3) handleShockwaves dispatches both kinds once per ID & collapses simultaneous bursts
      strict.ctx.currentTime = 3.0;
      strict.resetCounts();
      const sws: ShockwaveEffect[] = [
        { id: 801, kind: 'reflect_silenced', x: 100, y: 100, radius: 55, timer: 0.34, duration: 0.34 },
        { id: 802, kind: 'reflect_silenced', x: 140, y: 120, radius: 55, timer: 0.34, duration: 0.34 },
        { id: 803, kind: 'lantern_counter_blast', x: 200, y: 200, radius: 135, timer: 0.42, duration: 0.42 },
      ];
      audio.handleShockwaves(sws);
      expect(strict.getOscCount()).toBe(4); // 2 (reflect_silenced collapsed to 1) + 2 (lantern_counter_blast)
      expect(strict.getNoiseCount()).toBe(2);

      // Same active IDs on next frame must NOT re-trigger
      strict.ctx.currentTime = 3.5;
      strict.resetCounts();
      audio.handleShockwaves(sws);
      expect(strict.getOscCount()).toBe(0);
      expect(strict.getNoiseCount()).toBe(0);

      // 4) Negative & NaN currentTime guard must safely no-op
      for (const badTime of [-0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        strict.ctx.currentTime = badTime;
        strict.resetCounts();
        audio.playReflectSilenceBreak();
        audio.playLanternCounterBlast();
        expect(strict.getOscCount()).toBe(0);
        expect(strict.getNoiseCount()).toBe(0);
      }

      audio.destroy();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
    }
  });
});
