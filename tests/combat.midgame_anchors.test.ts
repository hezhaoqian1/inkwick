import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  INK_WELLSPRING_CAST_RANGE_PX,
  MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
  type InkWellspringState,
  type MidgameDualLanternSnapshot,
} from '../src/sim/combat';
import { ELEMENT_COLORS, PALETTE } from '../src/sim/contracts';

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
    const lineColors: number[] = [];
    const fillColors: number[] = [];
    const g = {
      ops,
      lineColors,
      fillColors,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        lineColors.length = 0;
        fillColors.length = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle(color: number) { fillColors.push(color); return g; },
      lineStyle(_w: number, color: number) { lineColors.push(color); return g; },
      fillRect() { ops.fillRect += 1; return g; },
      strokeRect() { ops.strokeRect += 1; return g; },
      fillRoundedRect() { ops.fillRect += 1; return g; },
      strokeRoundedRect() { ops.strokeRect += 1; return g; },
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
  const makeDisplayObj = (initStyle?: { color?: string; stroke?: string; strokeThickness?: number }) => {
    const styleObj = {
      color: initStyle?.color ?? '',
      stroke: initStyle?.stroke ?? '',
      strokeThickness: initStyle?.strokeThickness ?? 0,
      fontSize: '',
      setStroke(s: string) { styleObj.stroke = s; return styleObj; },
      setFontSize(f: string) { styleObj.fontSize = f; return styleObj; },
      update() { return styleObj; },
    };
    const obj = {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      visible: true,
      alpha: 1,
      text: '',
      style: styleObj,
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
      setText(t: string) { obj.text = t; return obj; },
      setColor(c: string) { styleObj.color = c; return obj; },
      setStyle() { return obj; },
      setBackgroundColor() { return obj; },
      setFontSize() { return obj; },
      setStrokeStyle() { return obj; },
      setStroke() { return obj; },
      setFillStyle() { return obj; },
      setPadding() { return obj; },
      setShadow() { return obj; },
      setWordWrapWidth() { return obj; },
      setFlipX() { return obj; },
      setFlipY() { return obj; },
      setAngle() { return obj; },
      setActive() { return obj; },
      setInteractive() { return obj; },
      updateText() { return obj; },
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
        text: (_x?: number, _y?: number, _t?: string, style?: { color?: string; stroke?: string; strokeThickness?: number }) =>
          makeDisplayObj(style),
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
        get: () => ({ getSourceImage: () => ({ width: 32, height: 32 }) }),
      },
      scale: { width: 1280, height: 720 },
      cameras: {
        main: {
          width: 1280,
          height: 720,
          scrollX: 0,
          scrollY: 0,
          zoom: 1,
          setBounds() {},
          centerOn() {},
          setScroll() {},
          setZoom() {},
          setBackgroundColor() {},
          setViewport() {},
        },
      },
    } as unknown as Phaser.Scene,
  };
}

interface OscRecord {
  type: OscillatorType;
  freqSets: Array<{ value: number; time: number }>;
  startAt: number | null;
  stopAt: number | null;
}

function createFakeAudioEnv() {
  let currentTime = 3.0;
  const oscillators: OscRecord[] = [];
  const ctx = {
    state: 'running',
    get currentTime() { return currentTime; },
    set currentTime(v: number) { currentTime = v; },
    sampleRate: 44100,
    destination: {},
    createOscillator() {
      const rec: OscRecord = { type: 'sine', freqSets: [], startAt: null, stopAt: null };
      oscillators.push(rec);
      return {
        get type() { return rec.type; },
        set type(t: OscillatorType) { rec.type = t; },
        frequency: {
          setValueAtTime(value: number, time: number) { rec.freqSets.push({ value, time }); },
          exponentialRampToValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
        start(t = 0) { rec.startAt = t; },
        stop(t = 0) { rec.stopAt = t; },
      };
    },
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} },
        connect() {},
      };
    },
    createBiquadFilter() {
      return { type: 'lowpass', Q: { setValueAtTime() {} }, frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    },
    createBufferSource() {
      return { buffer: null, connect() {}, start() {}, stop() {} };
    },
    close: () => Promise.resolve(),
    resume: () => Promise.resolve(),
  };

  const audio = new SynthAudio();
  const internal = audio as unknown as { ctx: unknown; masterGain: unknown };
  internal.ctx = ctx;
  internal.masterGain = { gain: { value: 0.35 }, connect() {} };

  return {
    audio,
    oscillators,
    setTime(t: number) { currentTime = t; },
    clear() { oscillators.length = 0; },
  };
}

describe('Midgame Milestone Anchors (N4–N8): Wellspring/Breaker Tethers, N4 Cues & Spawn Chimes', () => {
  it('draws zero-earcut, zero-fillTriangle pine-jade tether for N5 Ink Wellspring inside cast range across high/low/reduced-motion', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'wellspring-tether-v1', night: 5, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const baseSnap = sim.getSnapshot();
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number>; lineColors: number[] };
      };
      const wellspring: InkWellspringState = {
        x: 780,
        y: 540,
        radius: 108,
        timeRemaining: 11.0,
        maxDuration: 14.0,
        chargeSec: 0,
        chargeRequired: 1.35,
        playerInside: false,
        bonusInkDrops: 12,
        litCount: 0,
      };

      const snapFar = {
        ...baseSnap,
        enemies: [],
        hazards: [],
        player: { ...baseSnap.player, x: 780 + INK_WELLSPRING_CAST_RANGE_PX + 60, y: 540 },
        inkWellspring: wellspring,
      };
      renderer.render(snapFar, 0.016, [], null);
      const farOps = { ...internal.hazardGraphics.ops };

      const snapInCast = {
        ...snapFar,
        player: { ...baseSnap.player, x: 780 + INK_WELLSPRING_CAST_RANGE_PX - 35, y: 540 },
      };
      renderer.render(snapInCast, 0.016, [], null);
      const highOps = { ...internal.hazardGraphics.ops };
      expect(highOps.lineBetween).toBe(farOps.lineBetween + 7);
      // Far frame draws directional pointer triangle (+1); entering cast range adds ZERO fillTriangles
      expect(highOps.fillTriangle).toBeLessThanOrEqual(farOps.fillTriangle);
      expect(highOps.fillPath).toBe(0);
      expect(highOps.arc).toBe(farOps.arc);
      expect(internal.hazardGraphics.lineColors).toContain(0x2f8f76);
      expect(internal.hazardGraphics.lineColors).toContain(PALETTE.lanternWarm);
      expect(internal.hazardGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);

      renderer.setGraphicsQuality('low');
      renderer.render(snapFar, 0.016, [], null);
      const farLowOps = { ...internal.hazardGraphics.ops };
      renderer.render(snapInCast, 0.016, [], null);
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farLowOps.lineBetween + 3);
      expect(internal.hazardGraphics.ops.fillTriangle).toBeLessThanOrEqual(farLowOps.fillTriangle);

      // Reduced motion: stays clean & zero-earcut/zero-fillTriangle
      renderer.setGraphicsQuality('high');
      renderer.setReduceScreenMotion(true);
      renderer.render(snapFar, 0.016, [], null);
      const farReducedOps = { ...internal.hazardGraphics.ops };
      renderer.render(snapInCast, 0.016, [], null);
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farReducedOps.lineBetween + 7);
      expect(internal.hazardGraphics.ops.fillTriangle).toBeLessThanOrEqual(farReducedOps.fillTriangle);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
    } finally {
      renderer.destroy();
    }
  });

  it('draws zero-earcut warm-gold tether for N8 Breaker Lantern ONLY (never Clearer Lantern) and fires N4 shadow_umbrella / first_elite cues', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'dual-tether-v1', night: 8, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const baseSnap = sim.getSnapshot();
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number>; lineColors: number[] };
        floatingNumbers: Array<{ active: boolean; text: { text: string; style: { color?: string; stroke?: string } } }>;
      };

      const dual: MidgameDualLanternSnapshot = {
        active: [
          {
            kind: 'breaker',
            x: 560,
            y: 540,
            radius: 96,
            timeRemaining: 10.0,
            maxDuration: 14.0,
            chargeSec: 0,
            chargeRequired: 1.25,
            playerInside: false,
          },
          {
            kind: 'clearer',
            x: 1040,
            y: 540,
            radius: 96,
            timeRemaining: 10.0,
            maxDuration: 14.0,
            chargeSec: 0,
            chargeRequired: 1.25,
            playerInside: false,
          },
        ],
        litKind: null,
        clearerBuffRemaining: 0,
      };

      // Far from both lanterns
      const snapFar = {
        ...baseSnap,
        enemies: [],
        hazards: [],
        player: { ...baseSnap.player, x: 800, y: 200 },
        midgameDualLanterns: dual,
      };
      renderer.render(snapFar, 0.016, [], null);
      const farOps = { ...internal.hazardGraphics.ops };

      // Near Clearer (140px away): Clearer is dash-through only -> 0 tether lines added!
      renderer.render(
        { ...snapFar, player: { ...baseSnap.player, x: 1040 - 140, y: 540 } },
        0.016,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farOps.lineBetween);

      // Near Breaker (within MIDGAME_DUAL_LANTERN_CAST_RANGE_PX): +7 tether lines, zero fillTriangle/fillPath
      renderer.render(
        { ...snapFar, player: { ...baseSnap.player, x: 560 + MIDGAME_DUAL_LANTERN_CAST_RANGE_PX - 35, y: 540 } },
        0.016,
        [],
        null,
      );
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farOps.lineBetween + 7);
      expect(internal.hazardGraphics.ops.fillTriangle).toBe(farOps.fillTriangle);
      expect(internal.hazardGraphics.ops.fillPath).toBe(0);
      expect(internal.hazardGraphics.lineColors).toContain(0xc98a22);
      expect(internal.hazardGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);

      // N4 first-encounter cues: shadow_umbrella & first_elite (one-shot, non-red, bypasses showDamageNumbers)
      renderer.setShowDamageNumbers(false);
      expect(renderer.showFirstEncounterCue('shadow_umbrella', 600, 500)).toBe(true);
      expect(renderer.showFirstEncounterCue('shadow_umbrella', 600, 500)).toBe(false);
      expect(renderer.showFirstEncounterCue('first_elite', 900, 500)).toBe(true);
      expect(renderer.showFirstEncounterCue('first_elite', 900, 500)).toBe(false);
      const labels = internal.floatingNumbers.filter((f) => f.active).map((f) => f.text.text);
      expect(labels).toContain('影伞正挡 · 绕背或法术破盾');
      expect(labels).toContain('精英现身 · 留心词缀机制');
      for (const fn of internal.floatingNumbers.filter((f) => f.active)) {
        expect((fn.text.style.color ?? '').toLowerCase()).not.toBe('#c8412d');
        expect(fn.text.style.stroke).toBe('#F8F4EA');
      }

      // resetTransientVfx() preserves bitmask across night transitions; resetFirstEncounterCues() re-arms for new run
      renderer.resetTransientVfx(baseSnap.player.x, baseSnap.player.y);
      expect(renderer.showFirstEncounterCue('shadow_umbrella', 600, 500)).toBe(false);
      expect(renderer.showFirstEncounterCue('first_elite', 900, 500)).toBe(false);
      renderer.resetFirstEncounterCues();
      expect(renderer.showFirstEncounterCue('shadow_umbrella', 600, 500)).toBe(true);
      expect(renderer.showFirstEncounterCue('first_elite', 900, 500)).toBe(true);
    } finally {
      renderer.destroy();
    }
  });

  it('plays D-pentatonic Wellspring & Dual Lantern spawn bells with 0.45s rate limits, NaN guards, valid start<stop, and resetTransient() re-arm', () => {
    const env = createFakeAudioEnv();
    try {
      env.audio.playWellspringSpawn();
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(659.25, 1);
      expect(env.oscillators[1]!.freqSets[0]?.value).toBeCloseTo(987.77, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // Rate-limited within 0.45s
      env.clear();
      env.setTime(3.2);
      env.audio.playWellspringSpawn();
      expect(env.oscillators.length).toBe(0);

      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(587.33, 1);
      expect(env.oscillators[1]!.freqSets[0]?.value).toBeCloseTo(880.0, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      env.clear();
      env.setTime(3.4);
      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(0);

      // resetTransient() clears both cooldowns immediately
      env.audio.resetTransient();
      env.audio.playWellspringSpawn();
      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(4);

      // Voice-pool priority lane: plays through 14 regular voices, suppresses at priority ceiling (18) WITHOUT burning cooldown
      env.audio.resetTransient();
      env.clear();
      env.setTime(5.0);
      const audioInternal = env.audio as unknown as { voiceEndTimes: number[] };
      audioInternal.voiceEndTimes = Array.from({ length: 18 }, () => 5.04);
      env.audio.playWellspringSpawn();
      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(0);
      // 0.05s later (voices expired, well within 0.45s rate limit) -> both fire immediately because priority cap did not burn cooldown
      env.setTime(5.05);
      env.audio.playWellspringSpawn();
      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(4);

      // Non-finite / negative clock safely no-ops
      env.clear();
      env.setTime(Number.NaN);
      env.audio.playWellspringSpawn();
      env.audio.playDualLanternSpawn();
      env.setTime(-1);
      env.audio.playDualLanternSpawn();
      expect(env.oscillators.length).toBe(0);
    } finally {
      env.audio.destroy();
    }
  });
});
