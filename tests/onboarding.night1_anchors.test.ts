import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  NIGHT1_LANTERN_CAST_RANGE_PX,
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
  const spawnedTexts: Array<{
    text: string;
    color: string;
    visible: boolean;
    x: number;
    y: number;
  }> = [];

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

  const makeDisplayObj = (isText = false) => {
    const rec = isText
      ? { text: '', color: '', visible: false, x: 0, y: 0 }
      : null;
    if (rec) spawnedTexts.push(rec);
    const styleObj = {
      get color() { return rec ? rec.color : ''; },
      set color(c: string) { if (rec) rec.color = c; },
      stroke: '',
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
      style: styleObj,
      texture: { key: '' },
      setDepth() { return obj; },
      setOrigin() { return obj; },
      setScrollFactor() { return obj; },
      setVisible(v: boolean) {
        obj.visible = v;
        if (rec) rec.visible = v;
        return obj;
      },
      setAlpha(a: number) { obj.alpha = a; return obj; },
      setPosition(x: number, y: number) {
        obj.x = x;
        obj.y = y;
        if (rec) {
          rec.x = x;
          rec.y = y;
        }
        return obj;
      },
      setSize() { return obj; },
      setDisplaySize() { return obj; },
      setScale() { return obj; },
      setRotation() { return obj; },
      setTint() { return obj; },
      setTintFill() { return obj; },
      clearTint() { return obj; },
      setBlendMode() { return obj; },
      setTexture(k?: string) { if (typeof k === 'string') obj.texture.key = k; return obj; },
      setText(t: string) {
        if (rec) rec.text = t;
        return obj;
      },
      setColor(c: string) {
        if (rec) rec.color = c;
        return obj;
      },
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
      on() { return obj; },
      off() { return obj; },
      add() { return obj; },
      getBounds() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; },
      destroy() {},
    };
    return obj;
  };

  return {
    spawnedTexts,
    scene: {
      add: {
        graphics: () => makeGraphics(),
        image: () => makeDisplayObj(false),
        rectangle: () => makeDisplayObj(false),
        tileSprite: () => makeDisplayObj(false),
        text: () => makeDisplayObj(true),
        container: () => makeDisplayObj(false),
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
  freqExpRamps: Array<{ value: number; time: number }>;
  startAt: number | null;
  stopAt: number | null;
}

function createFakeAudioEnv() {
  let currentTime = 2.0;
  const oscillators: OscRecord[] = [];

  const ctx = {
    state: 'running',
    get currentTime() {
      return currentTime;
    },
    set currentTime(v: number) {
      currentTime = v;
    },
    sampleRate: 44100,
    destination: {},
    createOscillator() {
      const rec: OscRecord = {
        type: 'sine',
        freqSets: [],
        freqExpRamps: [],
        startAt: null,
        stopAt: null,
      };
      oscillators.push(rec);
      return {
        get type() { return rec.type; },
        set type(t: OscillatorType) { rec.type = t; },
        frequency: {
          setValueAtTime(value: number, time: number) { rec.freqSets.push({ value, time }); },
          exponentialRampToValueAtTime(value: number, time: number) { rec.freqExpRamps.push({ value, time }); },
          linearRampToValueAtTime() {},
        },
        connect() {},
        start(t = 0) { rec.startAt = t; },
        stop(t = 0) { rec.stopAt = t; },
      };
    },
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          setTargetAtTime() {},
        },
        connect() {},
      };
    },
    createBiquadFilter() {
      return {
        type: 'lowpass',
        Q: { setValueAtTime() {} },
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
        connect() {},
      };
    },
    createBufferSource() {
      return { buffer: null, connect() {}, start() {}, stop() {} };
    },
    close: () => Promise.resolve(),
    resume: () => Promise.resolve(),
  };

  const audio = new SynthAudio();
  const internal = audio as unknown as {
    ctx: unknown;
    masterGain: unknown;
    noiseBuffer: unknown;
  };
  internal.ctx = ctx;
  internal.masterGain = { gain: { value: 0.35 }, connect() {} };
  internal.noiseBuffer = { length: 22050 };

  return {
    audio,
    oscillators,
    setTime(t: number) {
      currentTime = t;
    },
    clear() {
      oscillators.length = 0;
    },
  };
}

describe('Block 1 — Night 1 onboarding visual & audio anchors', () => {
  it('spawns §7-safe non-red hand-ready cue bypassing showDamageNumbers, enforces cooldown & non-finite guards, and resets cleanly', () => {
    const { scene, spawnedTexts } = createStubScene();
    const sim = new CombatSim({ seed: 'n1-hand-cue-v1', night: 1, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const snap = sim.getSnapshot();
      renderer.setShowDamageNumbers(false);

      // Non-finite coords safely no-op without consuming cooldown
      renderer.showHandReadyCue(Number.NaN, 400);
      renderer.showHandReadyCue(400, Number.POSITIVE_INFINITY);
      expect(spawnedTexts.filter((t) => t.text === '符牌展开 · 凑对施法').length).toBe(0);

      // Valid cue spawns even with showDamageNumbers=false, non-red color
      renderer.showHandReadyCue(600, 480);
      const activeCues = () =>
        spawnedTexts.filter((t) => t.visible && t.text === '符牌展开 · 凑对施法');
      expect(activeCues().length).toBe(1);
      expect(activeCues()[0]!.color.toLowerCase()).not.toBe('#c8412d');

      // Cooldown prevents duplicate spam on immediate repeat
      renderer.showHandReadyCue(600, 480);
      expect(activeCues().length).toBe(1);

      // Multi-frame render decay (> 0.6s) re-arms handReadyCueCooldown naturally
      for (let i = 0; i < 14; i++) {
        renderer.render(snap, 0.05, [], null);
      }
      renderer.showHandReadyCue(600, 480);
      expect(activeCues().length).toBeGreaterThanOrEqual(1);

      // resetTransientVfx() resets cooldown cleanly
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.showHandReadyCue(600, 480);
      expect(activeCues().length).toBe(1);
    } finally {
      renderer.destroy();
    }
  });

  it('draws zero-earcut, zero-fillTriangle warm-gold spirit tether on hazardGraphics when inside Night 1 Guiding Lantern 185px cast range', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'n1-tether-v1', night: 1, startingWeapons: [] });
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const baseSnap = sim.getSnapshot();
      const internal = renderer as unknown as {
        hazardGraphics: {
          ops: Record<string, number>;
          lineColors: number[];
          fillColors: number[];
        };
      };

      const lantern = {
        index: 1,
        x: 760,
        y: 520,
        radius: 104,
        timeRemaining: 10.0,
        maxDuration: 12.0,
        chargeSec: 0,
        chargeRequired: 1.1,
        playerInside: false,
        litCount: 0,
      };

      // 1) Player outside NIGHT1_LANTERN_CAST_RANGE_PX -> baseline hazard ops (no tether)
      const snapFar = {
        ...baseSnap,
        enemies: [],
        hazards: [],
        player: { ...baseSnap.player, x: 760 + NIGHT1_LANTERN_CAST_RANGE_PX + 55, y: 520 },
        night1Lantern: lantern,
      };
      renderer.render(snapFar, 0.016, [], null);
      const farOps = { ...internal.hazardGraphics.ops };

      // 2) Player inside NIGHT1_LANTERN_CAST_RANGE_PX -> 5 dashed gold segments + 2 cross-spark ticks (+7 lineBetween), ZERO fillTriangle/fillPath/arc!
      const snapInCast = {
        ...snapFar,
        player: { ...baseSnap.player, x: 760 + NIGHT1_LANTERN_CAST_RANGE_PX - 40, y: 520 },
      };
      renderer.render(snapInCast, 0.016, [], null);
      const highOps = { ...internal.hazardGraphics.ops };
      expect(highOps.lineBetween).toBe(farOps.lineBetween + 7);
      expect(highOps.fillTriangle).toBe(farOps.fillTriangle);
      expect(highOps.fillPath).toBe(0);
      expect(highOps.arc).toBe(farOps.arc);
      expect(internal.hazardGraphics.lineColors).toContain(0xc98a22);
      expect(internal.hazardGraphics.lineColors).toContain(PALETTE.lanternWarm);
      expect(internal.hazardGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);

      // 3) Low graphics quality degrades cleanly to 3 dashed segments (+3 lineBetween over far-low)
      renderer.setGraphicsQuality('low');
      renderer.render(snapFar, 0.016, [], null);
      const farLowOps = { ...internal.hazardGraphics.ops };
      renderer.render(snapInCast, 0.016, [], null);
      const lowOps = { ...internal.hazardGraphics.ops };
      expect(lowOps.lineBetween).toBe(farLowOps.lineBetween + 3);
      expect(lowOps.fillTriangle).toBe(farLowOps.fillTriangle);
      renderer.setGraphicsQuality('high');

      // 3b) Reduced motion keeps static tether segments + 2 steady midpoint ticks (+7, zero fillTriangle)
      renderer.setReduceScreenMotion(true);
      renderer.render(snapInCast, 0.016, [], null);
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farOps.lineBetween + 7);
      expect(internal.hazardGraphics.ops.fillTriangle).toBe(farOps.fillTriangle);
      renderer.setReduceScreenMotion(false);

      // 4) Player standing right on top of lantern core (dist = 10px <= radius + 14) skips collapsed tether cleanly
      const snapCore = {
        ...snapFar,
        player: { ...baseSnap.player, x: 770, y: 520 },
      };
      renderer.render(snapCore, 0.016, [], null);
      expect(internal.hazardGraphics.ops.lineBetween).toBe(farOps.lineBetween);
    } finally {
      renderer.destroy();
    }
  });

  it('plays D-pentatonic Night 1 onboarding chimes with rate limits, NaN guards, valid start<stop, and resetTransient() re-arm', () => {
    const env = createFakeAudioEnv();
    try {
      // 1) playHandRevealChime: D5 587.33Hz + A5 880Hz
      env.audio.playHandRevealChime();
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(587.33, 1);
      expect(env.oscillators[1]!.freqSets[0]?.value).toBeCloseTo(880, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // Rate-limited within 0.45s
      env.clear();
      env.setTime(2.2);
      env.audio.playHandRevealChime();
      expect(env.oscillators.length).toBe(0);

      // 2) playGuidingLanternSpawn: F#5 739.99Hz triangle + D6 1174.66Hz sine
      env.audio.playGuidingLanternSpawn();
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0]!.type).toBe('triangle');
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(739.99, 1);
      expect(env.oscillators[1]!.freqSets[0]?.value).toBeCloseTo(1174.66, 1);
      for (const o of env.oscillators) expect(o.startAt!).toBeLessThan(o.stopAt!);

      // Rate-limited within 0.45s
      env.clear();
      env.setTime(2.35);
      env.audio.playGuidingLanternSpawn();
      expect(env.oscillators.length).toBe(0);

      // 3) playLanternCastRangeCue: 880 -> 1174.66Hz sine + 0.45s rate limit
      env.audio.playLanternCastRangeCue();
      expect(env.oscillators.length).toBe(1);
      expect(env.oscillators[0]!.freqSets[0]?.value).toBeCloseTo(880, 1);
      expect(env.oscillators[0]!.freqExpRamps[0]?.value).toBeCloseTo(1174.66, 1);
      expect(env.oscillators[0]!.startAt!).toBeLessThan(env.oscillators[0]!.stopAt!);
      env.clear();
      env.setTime(2.5);
      env.audio.playLanternCastRangeCue();
      expect(env.oscillators.length).toBe(0);

      // resetTransient() clears all 3 cooldowns immediately
      env.clear();
      env.audio.resetTransient();
      env.audio.playHandRevealChime();
      env.audio.playGuidingLanternSpawn();
      env.audio.playLanternCastRangeCue();
      expect(env.oscillators.length).toBe(5);

      // NaN / negative currentTime safely no-ops
      env.clear();
      env.setTime(Number.NaN);
      env.audio.playHandRevealChime();
      env.audio.playGuidingLanternSpawn();
      env.audio.playLanternCastRangeCue();
      env.setTime(-1);
      env.audio.playHandRevealChime();
      expect(env.oscillators.length).toBe(0);
    } finally {
      env.audio.destroy();
    }
  });
});
