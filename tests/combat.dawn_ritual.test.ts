import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import { CombatSim, DEFAULT_ARENA_CONFIG, type BossStateSnapshot } from '../src/sim/combat';
import type { SimEvent } from '../src/sim/contracts';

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

function createStubScene() {
  const generatedTextures = new Set<string>();
  const makeGraphics = () => {
    const ops = {
      fillRect: 0,
      strokeRect: 0,
      lineBetween: 0,
      fillCircle: 0,
      strokeCircle: 0,
      arc: 0,
      fillTriangle: 0,
      strokePath: 0,
      fillPath: 0,
    };
    const g = {
      ops,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
      lineStyle() { return g; },
      fillRect() { ops.fillRect += 1; return g; },
      strokeRect() { ops.strokeRect += 1; return g; },
      fillRoundedRect() { ops.fillRect += 1; return g; },
      strokeRoundedRect() { return g; },
      fillCircle() { ops.fillCircle += 1; return g; },
      strokeCircle() { ops.strokeCircle += 1; return g; },
      fillEllipse() { return g; },
      strokeEllipse() { return g; },
      fillTriangle() { ops.fillTriangle += 1; return g; },
      strokeTriangle() { return g; },
      lineBetween() { ops.lineBetween += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { ops.arc += 1; return g; },
      closePath() { return g; },
      strokePath() { ops.strokePath += 1; return g; },
      fillPath() { ops.fillPath += 1; return g; },
      generateTexture(key: string) { generatedTextures.add(key); },
      destroy() {},
    };
    return g;
  };
  const makeDisplayObj = () => {
    const obj = {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      visible: true,
      alpha: 1,
      texture: { key: '' },
      setDepth() { return obj; },
      setOrigin() { return obj; },
      setScrollFactor() { return obj; },
      setVisible(v: boolean) { obj.visible = v; return obj; },
      setAlpha(a: number) { obj.alpha = a; return obj; },
      setPosition(x: number, y: number) { obj.x = x; obj.y = y; return obj; },
      setSize() { return obj; },
      setDisplaySize() { return obj; },
      setScale() { return obj; },
      setRotation() { return obj; },
      setTint() { return obj; },
      setTintFill() { return obj; },
      clearTint() { return obj; },
      setBlendMode() { return obj; },
      setTexture(k?: string) { if (typeof k === 'string') obj.texture.key = k; return obj; },
      setText() { return obj; },
      setColor() { return obj; },
      setStyle() { return obj; },
      setBackgroundColor() { return obj; },
      setFontSize() { return obj; },
      setStrokeStyle() { return obj; },
      setFillStyle() { return obj; },
      setPadding() { return obj; },
      setShadow() { return obj; },
      setWordWrapWidth() { return obj; },
      setFlipX() { return obj; },
      setFlipY() { return obj; },
      setAngle() { return obj; },
      setActive() { return obj; },
      setInteractive() { return obj; },
      on() { return obj; },
      off() { return obj; },
      add() { return obj; },
      getBounds() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
      destroy() {},
    };
    return obj;
  };
  return {
    scene: {
      add: {
        graphics: () => makeGraphics(),
        image: () => makeDisplayObj(),
        rectangle: () => makeDisplayObj(),
        tileSprite: () => makeDisplayObj(),
        text: () => makeDisplayObj(),
        container: () => makeDisplayObj(),
      },
      textures: {
        exists: (k: string) => generatedTextures.has(k),
        createCanvas: (k: string) => {
          generatedTextures.add(k);
          return {
            getContext: () => ({
              clearRect() {}, fillRect() {}, strokeRect() {}, roundRect() {},
              beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
              arc() {}, ellipse() {}, quadraticCurveTo() {}, bezierCurveTo() {},
              fill() {}, stroke() {}, clip() {}, save() {}, restore() {},
              translate() {}, rotate() {}, scale() {},
              createRadialGradient: () => ({ addColorStop() {} }),
              createLinearGradient: () => ({ addColorStop() {} }),
              setLineDash() {}, fillText() {}, strokeText() {},
            }),
            refresh() {},
          };
        },
      },
      scale: { width: 1280, height: 720 },
      cameras: {
        main: {
          width: 1280,
          height: 720,
          zoom: 1,
          scrollX: 0,
          scrollY: 0,
          setBounds() {},
          centerOn() {},
          setScroll() {},
        },
      },
    } as unknown as Phaser.Scene,
  };
}

function createMockAudioContext() {
  let currentTime = 2.0;
  let oscCount = 0;
  const oscStartHz: number[] = [];

  const makeParam = (onSet?: (v: number) => void) => ({
    value: 0,
    setValueAtTime(v: number) {
      if (onSet) onSet(v);
    },
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });

  const ctx = {
    state: 'running' as AudioContextState,
    get currentTime() {
      return currentTime;
    },
    sampleRate: 44100,
    destination: {},
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createBuffer: (_c: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createGain: () => ({ gain: makeParam(), connect() {}, disconnect() {} }),
    createBiquadFilter: () => ({
      type: 'lowpass',
      Q: makeParam(),
      frequency: makeParam(),
      connect() {},
    }),
    createBufferSource: () => ({
      buffer: null,
      connect() {},
      start() {},
      stop() {},
    }),
    createOscillator: () => {
      oscCount += 1;
      let recorded = false;
      return {
        type: 'sine',
        frequency: makeParam((hz) => {
          if (!recorded) {
            recorded = true;
            oscStartHz.push(hz);
          }
        }),
        connect() {},
        start() {},
        stop() {},
      };
    },
  };

  return {
    ctx: ctx as unknown as AudioContext,
    setTime(t: number) {
      currentTime = t;
    },
    get oscCount() {
      return oscCount;
    },
    oscStartHz,
  };
}

describe('Fifth-Watch Dawn Countdown & Night-Clear Golden Ritual', () => {
  it('fires rising D-pentatonic watchman chimes strictly once per second 5..1 in SynthAudio, guards invalid times, and resets cleanly', () => {
    const prevCtor = (globalThis as { AudioContext?: unknown }).AudioContext;
    const mock = createMockAudioContext();
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockAudioCtor() {
      return mock.ctx;
    };

    const audio = new SynthAudio();
    try {
      audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1, bgmEnabled: false });
      audio.unlock();

      // Silent outside final-5s non-Boss combat window
      audio.handleDawnCountdown(12.0, 'combat', false);
      audio.handleDawnCountdown(5.01, 'combat', false);
      audio.handleDawnCountdown(3.5, 'shop', false);
      audio.handleDawnCountdown(3.5, 'combat', true);
      audio.handleDawnCountdown(0, 'combat', false);
      audio.handleDawnCountdown(Number.NaN, 'combat', false);
      expect(mock.oscCount).toBe(0);

      // Downward second crossings 5 -> 4 -> 3 -> 2 -> 1 fire rising D-pentatonic chimes (2 oscs/tick: wood + bell)
      const expectedChimes = [587.33, 659.25, 739.99, 880.0, 1174.66];
      const samples = [4.95, 4.5, 4.1, 3.92, 3.1, 2.88, 1.95, 0.85];
      let t = 3.0;
      for (const rem of samples) {
        t += 0.35;
        mock.setTime(t);
        audio.handleDawnCountdown(rem, 'combat', false);
      }

      // Strictly 5 ticks (duplicate frames inside sec 5 and sec 4 stayed silent) = 10 oscillators
      expect(mock.oscCount).toBe(10);
      const chimeHz = mock.oscStartHz.filter((hz) => Math.abs(hz - 820) > 1);
      expect(chimeHz).toEqual(expectedChimes);

      // Rate-limit guard (< 0.25s) suppresses overly rapid direct tick calls
      mock.setTime(t + 0.1);
      audio.playDawnCountdownTick(2);
      expect(mock.oscCount).toBe(10);

      // Non-vacuous resetTransient(): clears both lastDawnCountdownSec & lastDawnTickAt immediately
      audio.resetTransient();
      audio.handleDawnCountdown(4.8, 'combat', false);
      expect(mock.oscCount).toBe(12);
      expect(mock.oscStartHz[mock.oscStartHz.length - 1]).toBe(587.33);

      // Direct non-finite secondsLeft falls back safely to 5s (587.33Hz) without NaN ramps
      mock.setTime(t + 0.5);
      audio.playDawnCountdownTick(Number.NaN);
      expect(mock.oscCount).toBe(14);
      expect(mock.oscStartHz[mock.oscStartHz.length - 1]).toBe(587.33);

      // playNightClear() rejects NaN / negative currentTime and rings bronze partials on valid time
      const beforeInvalidClear = mock.oscCount;
      mock.setTime(Number.NaN);
      audio.playNightClear();
      mock.setTime(-1);
      audio.playNightClear();
      expect(mock.oscCount).toBe(beforeInvalidClear);

      mock.setTime(t + 1.0);
      audio.playNightClear();
      expect(mock.oscCount).toBeGreaterThan(beforeInvalidClear);
    } finally {
      audio.destroy();
      (globalThis as { AudioContext?: unknown }).AudioContext = prevCtor;
    }
  });

  it('renders zero-earcut dawn perimeter shimmer (final 5s non-Boss high/medium only) and expanding night_cleared golden rings in ArenaRenderer', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number> };
        nightClearDawnTimer: number;
        activeSplatCount: number;
      };

      const sim = new CombatSim({ seed: 'dawn-ritual-v1', night: 2, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const player = { ...baseSnap.player, x: 800, y: 600 };

      // 1) Baseline combat at 12s remaining -> no dawn shimmer, no night-clear ring
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 12.0, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      const baseOps = { ...internal.hazardGraphics.ops };
      expect(internal.nightClearDawnTimer).toBe(0);

      // 2) Final 5s on non-Boss combat (high quality) -> +2 strokeRect shimmer, zero earcut
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 3.4, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      const dawnOps = { ...internal.hazardGraphics.ops };
      expect(dawnOps.strokeRect).toBe(baseOps.strokeRect + 2);
      expect(dawnOps.arc).toBe(baseOps.arc);
      expect(dawnOps.fillCircle + dawnOps.strokeCircle).toBe(
        baseOps.fillCircle + baseOps.strokeCircle,
      );

      // 3) Boss alive suppresses dawn perimeter shimmer
      const liveBoss: BossStateSnapshot = {
        enemyId: 9001,
        bossId: 'paper_judge',
        nameZh: '纸面判官',
        hp: 1000,
        maxHp: 1000,
        phase: 1,
        maxPhases: 2,
        phaseTransitionTimer: 0,
        attackKind: 'none',
        attackTelegraphProgress: 0,
        aimLines: [],
        zones: [],
        inkSeaInset: 0,
        inkSeaTargetInset: 0,
      };
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 3.4, phase: 'combat', boss: liveBoss },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokeRect).toBe(baseOps.strokeRect);

      // 4) Low quality skips dawn shimmer to preserve swarm command-buffer budget
      renderer.setGraphicsQuality('low');
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 2.2, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokeRect).toBe(baseOps.strokeRect);

      // 5) Shop phase skips dawn shimmer even on high quality
      renderer.setGraphicsQuality('high');
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 2.2, phase: 'shop', boss: null },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokeRect).toBe(baseOps.strokeRect);

      // 6) night_cleared triggers golden dawn pulse rings (+2 strokePath, +4 cardinal rays, +10 motes, zero earcut)
      renderer.resetTransientVfx(player.x, player.y);
      const splatsBefore = internal.activeSplatCount;
      const clearEvents: SimEvent[] = [
        { type: 'night_cleared', tick: 2400, night: 2, interestEarned: 0 },
      ];
      renderer.onSimEvents(clearEvents, null);
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 12.0, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      expect(internal.nightClearDawnTimer).toBeGreaterThan(0.5);
      expect(internal.activeSplatCount).toBeGreaterThanOrEqual(splatsBefore + 10);
      const pulseHighOps = { ...internal.hazardGraphics.ops };
      expect(pulseHighOps.strokePath).toBe(baseOps.strokePath + 2);
      expect(pulseHighOps.lineBetween).toBe(baseOps.lineBetween + 4);
      expect(pulseHighOps.arc).toBe(baseOps.arc);
      expect(pulseHighOps.fillCircle + pulseHighOps.strokeCircle).toBe(
        baseOps.fillCircle + baseOps.strokeCircle,
      );

      // Low quality draws 1 lightweight golden ring (+1 strokePath, +0 cardinal rays)
      renderer.setGraphicsQuality('low');
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 12.0, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      const pulseLowOps = { ...internal.hazardGraphics.ops };
      expect(pulseLowOps.strokePath).toBe(baseOps.strokePath + 1);
      expect(pulseLowOps.lineBetween).toBe(baseOps.lineBetween);

      // resetTransientVfx clears nightClearDawnTimer immediately
      renderer.setGraphicsQuality('high');
      renderer.resetTransientVfx(player.x, player.y);
      expect(internal.nightClearDawnTimer).toBe(0);
      renderer.render(
        { ...baseSnap, player, enemies: [], hazards: [], nightTimeRemaining: 12.0, phase: 'combat', boss: null },
        1 / 60,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.strokePath).toBe(baseOps.strokePath);
      expect(internal.hazardGraphics.ops.lineBetween).toBe(baseOps.lineBetween);
    } finally {
      renderer.destroy();
    }
  });
});
