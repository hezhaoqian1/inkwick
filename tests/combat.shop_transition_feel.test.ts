import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
} from '../src/sim/combat';
import { FIXED_DT } from '../src/sim/contracts';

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
import { ArenaScene } from '../src/scenes/ArenaScene';

interface FakeOscCall {
  type: OscillatorType;
  startFreq: number | null;
  rampFreqs: Array<{ value: number; time: number }>;
  startAt: number | null;
  stopAt: number | null;
}

interface FakeGainCall {
  setValues: Array<{ value: number; time: number }>;
  linearRamps: Array<{ value: number; time: number }>;
  expRamps: Array<{ value: number; time: number }>;
}

function createFakeAudioContext(initialTime = 1.0) {
  let currentTime = initialTime;
  const oscillators: FakeOscCall[] = [];
  const gains: FakeGainCall[] = [];

  const ctx = {
    state: 'running' as AudioContextState,
    get currentTime() {
      return currentTime;
    },
    set currentTime(t: number) {
      currentTime = t;
    },
    destination: {},
    createGain() {
      const rec: FakeGainCall = { setValues: [], linearRamps: [], expRamps: [] };
      gains.push(rec);
      return {
        gain: {
          value: 1,
          setValueAtTime(value: number, time: number) {
            rec.setValues.push({ value, time });
          },
          linearRampToValueAtTime(value: number, time: number) {
            rec.linearRamps.push({ value, time });
          },
          exponentialRampToValueAtTime(value: number, time: number) {
            rec.expRamps.push({ value, time });
          },
          cancelScheduledValues() {},
        },
        connect() {
          return this;
        },
        disconnect() {},
      };
    },
    createOscillator() {
      const rec: FakeOscCall = {
        type: 'sine',
        startFreq: null,
        rampFreqs: [],
        startAt: null,
        stopAt: null,
      };
      oscillators.push(rec);
      return {
        get type() {
          return rec.type;
        },
        set type(v: OscillatorType) {
          rec.type = v;
        },
        frequency: {
          value: 440,
          setValueAtTime(value: number) {
            if (rec.startFreq === null) rec.startFreq = value;
          },
          exponentialRampToValueAtTime(value: number, time: number) {
            rec.rampFreqs.push({ value, time });
          },
          linearRampToValueAtTime(value: number, time: number) {
            rec.rampFreqs.push({ value, time });
          },
        },
        connect() {
          return this;
        },
        start(when = 0) {
          rec.startAt = when;
        },
        stop(when = 0) {
          rec.stopAt = when;
        },
      };
    },
    close: vi.fn().mockResolvedValue(undefined),
    resume: vi.fn().mockResolvedValue(undefined),
  };

  const audio = new SynthAudio();
  const internal = audio as unknown as {
    ctx: unknown;
    masterGain: unknown;
    noiseBuffer: unknown;
    voiceEndTimes: number[];
    lastShopBuyAt: number;
    lastWeaponSynthAt: number;
    lastShopRerollAt: number;
    lastShopCraftAt: number;
    lastShopSellAt: number;
    lastShopUiClickAt: number;
    lastCardSelectAt: number;
    lastNightStartAt: number;
  };
  internal.ctx = ctx;
  internal.masterGain = ctx.createGain();
  internal.noiseBuffer = null; // explicitly verify null noiseBuffer safety
  gains.length = 0;

  return { audio, ctx, oscillators, gains, internal };
}

function assertValidAudioNodes(oscillators: FakeOscCall[], gains: FakeGainCall[]) {
  expect(oscillators.length).toBeGreaterThan(0);
  for (const osc of oscillators) {
    expect(Number.isFinite(osc.startAt)).toBe(true);
    expect(Number.isFinite(osc.stopAt)).toBe(true);
    expect((osc.stopAt ?? 0) > (osc.startAt ?? 0)).toBe(true);
    expect(osc.startFreq).not.toBeNull();
    expect((osc.startFreq ?? 0) > 0).toBe(true);
    for (const r of osc.rampFreqs) {
      expect(Number.isFinite(r.value) && r.value > 0).toBe(true);
      expect(Number.isFinite(r.time) && r.time >= (osc.startAt ?? 0)).toBe(true);
    }
  }
  for (const g of gains) {
    for (const s of g.setValues) {
      expect(Number.isFinite(s.value) && s.value >= 0.0001).toBe(true);
    }
    for (const l of g.linearRamps) {
      expect(Number.isFinite(l.value) && l.value > 0 && l.value <= 0.095).toBe(true);
    }
    for (const e of g.expRamps) {
      expect(Number.isFinite(e.value) && e.value >= 0.0001).toBe(true);
    }
  }
}

function makeFluentProxy(base: Record<string, unknown>) {
  const proxy: Record<string, unknown> = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (
        typeof prop === 'string' &&
        (prop.startsWith('set') || prop.startsWith('clear') || prop === 'destroy' || prop === 'add')
      ) {
        return () => proxy;
      }
      return undefined;
    },
  });
  return proxy;
}

function createTrackingStubScene() {
  const texturesMap = new Set<string>();
  const graphicsCounters = {
    earcutCalls: 0,
    strokePath: 0,
    lineBetween: 0,
    lineColors: [] as number[],
  };
  let lastLineColor = 0;

  const cam = {
    width: 1280,
    height: 720,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    worldView: {
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      left: 0,
      right: 1280,
      top: 0,
      bottom: 720,
    },
    setBounds() {},
    setScroll(x: number, y: number) {
      this.scrollX = x;
      this.scrollY = y;
      this.worldView.x = x;
      this.worldView.y = y;
      this.worldView.left = x;
      this.worldView.right = x + this.width;
      this.worldView.top = y;
      this.worldView.bottom = y + this.height;
    },
    centerOn() {},
    setBackgroundColor() {},
    setZoom(z: number) {
      this.zoom = z;
    },
  };

  const makeGraphics = (track: boolean) =>
    makeFluentProxy({
      clear() {
        return this;
      },
      lineStyle(_w: number, color?: number) {
        if (track && typeof color === 'number') {
          lastLineColor = color;
          graphicsCounters.lineColors.push(color);
        }
        return this;
      },
      fillStyle() {
        return this;
      },
      beginPath() {
        return this;
      },
      moveTo() {
        return this;
      },
      lineTo() {
        return this;
      },
      closePath() {
        return this;
      },
      strokePath() {
        if (track) graphicsCounters.strokePath += 1;
        return this;
      },
      fillPath() {
        if (track) graphicsCounters.earcutCalls += 1;
        return this;
      },
      fillRect() {
        return this;
      },
      strokeRect() {
        return this;
      },
      fillRoundedRect() {
        if (track) graphicsCounters.earcutCalls += 1;
        return this;
      },
      strokeRoundedRect() {
        return this;
      },
      fillCircle() {
        if (track) graphicsCounters.earcutCalls += 1;
        return this;
      },
      strokeCircle() {
        return this;
      },
      fillEllipse() {
        if (track) graphicsCounters.earcutCalls += 1;
        return this;
      },
      strokeEllipse() {
        return this;
      },
      fillPoints() {
        return this;
      },
      strokePoints() {
        return this;
      },
      fillTriangle() {
        return this;
      },
      strokeTriangle() {
        return this;
      },
      arc() {
        if (track) graphicsCounters.earcutCalls += 1;
        return this;
      },
      lineBetween() {
        if (track) graphicsCounters.lineBetween += 1;
        return this;
      },
      get _lastLineColor() {
        return lastLineColor;
      },
    });

  const makeImage = (texKey = '') =>
    makeFluentProxy({
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      texture: { key: texKey },
      setTexture(k: string) {
        this.texture = { key: k };
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
    });

  const makeText = (initText = '', initStyle?: Record<string, unknown>) =>
    makeFluentProxy({
      x: 0,
      y: 0,
      originX: 0.5,
      originY: 0.5,
      text: initText,
      width: Math.max(40, initText.length * 14),
      height: 24,
      visible: true,
      alpha: 1,
      style: {
        color: typeof initStyle?.color === 'string' ? initStyle.color : '#222222',
        stroke: typeof initStyle?.stroke === 'string' ? initStyle.stroke : '#000000',
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
        fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setText(t: string) {
        this.text = t;
        this.width = Math.max(40, t.length * 14);
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
      setColor(c: string) {
        (this.style as Record<string, unknown>).color = c;
        return this;
      },
    });

  let createdGraphics = 0;
  const scene = {
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
    textures: {
      exists: (k: string) => texturesMap.has(k),
      createCanvas: () => null,
      remove: (k: string) => {
        texturesMap.delete(k);
      },
      addCanvas: (k: string) => {
        texturesMap.add(k);
      },
      generate: (k: string) => {
        texturesMap.add(k);
      },
    },
    make: {
      graphics: () => ({
        ...makeGraphics(false),
        generateTexture: (k: string) => {
          texturesMap.add(k);
        },
        destroy() {},
      }),
    },
    add: {
      graphics: () => {
        createdGraphics += 1;
        return makeGraphics(true);
      },
      image: (_x: number, _y: number, k?: string) => makeImage(k ?? ''),
      tileSprite: (_x: number, _y: number, _w: number, _h: number, k?: string) =>
        makeImage(k ?? ''),
      rectangle: () => makeImage(''),
      text: (_x: number, _y: number, t: string, s?: Record<string, unknown>) =>
        makeText(t, s),
      container: () => makeFluentProxy({ x: 0, y: 0, visible: true, alpha: 1, list: [] }),
    },
  };

  return {
    scene: scene as unknown as Phaser.Scene,
    graphicsCounters,
    resetCounters() {
      graphicsCounters.earcutCalls = 0;
      graphicsCounters.strokePath = 0;
      graphicsCounters.lineBetween = 0;
      graphicsCounters.lineColors.length = 0;
    },
    getCreatedGraphics: () => createdGraphics,
  };
}

describe('Night Market / Weapon Synthesis / Card-Select / Night-Start Tactile Feel', () => {
  describe('SynthAudio 8 new D-pentatonic tactile cues', () => {
    it('playShopBuy differentiates coin clink (weapon/item/card) vs warm shimmer (wick/manual/pack) and respects cooldown', () => {
      const { audio, ctx, oscillators, gains } = createFakeAudioContext(2.0);
      audio.playShopBuy('weapon');
      expect(oscillators).toHaveLength(2);
      expect(oscillators[1].startFreq).toBeCloseTo(1174.66, 1);
      assertValidAudioNodes(oscillators, gains);

      // Cooldown < 0.07s throttles
      ctx.currentTime = 2.04;
      audio.playShopBuy('wick');
      expect(oscillators).toHaveLength(2);

      // After cooldown, warm fifth shimmer fires
      ctx.currentTime = 2.1;
      audio.playShopBuy('wick');
      expect(oscillators).toHaveLength(4);
      expect(oscillators[3].startFreq).toBeCloseTo(880.0, 1);
      expect(oscillators[3].rampFreqs[0]?.value).toBeCloseTo(1318.5, 1);
      assertValidAudioNodes(oscillators, gains);
    });

    it('playWeaponSynthesize escalates cleanly from T2 -> T3 -> T4 (T4 adds upper sparkle)', () => {
      const { audio, ctx, oscillators, gains } = createFakeAudioContext(1.0);
      audio.playWeaponSynthesize(2);
      expect(oscillators).toHaveLength(2);
      const t2Base = oscillators[0].startFreq!;

      ctx.currentTime = 1.2;
      audio.playWeaponSynthesize(3);
      expect(oscillators).toHaveLength(4);
      const t3Base = oscillators[2].startFreq!;

      ctx.currentTime = 1.4;
      audio.playWeaponSynthesize(4);
      expect(oscillators).toHaveLength(7); // 3 oscillators for T4!
      const t4Base = oscillators[4].startFreq!;
      const t4Sparkle = oscillators[6].startFreq!;

      expect(t2Base).toBeLessThan(t3Base);
      expect(t3Base).toBeLessThan(t4Base);
      expect(t4Sparkle).toBeCloseTo(2349.32, 1);
      assertValidAudioNodes(oscillators, gains);
    });

    it('playShopReroll, playShopSell, playShopUiClick and all 7 playShopCraft kinds schedule valid envelopes', () => {
      const { audio, ctx, oscillators, gains } = createFakeAudioContext(1.0);
      audio.playShopReroll();
      expect(oscillators).toHaveLength(2);

      ctx.currentTime = 1.2;
      audio.playShopSell();
      expect(oscillators).toHaveLength(4);

      const uiKinds = ['lock', 'reorder', 'skip'] as const;
      for (const k of uiKinds) {
        ctx.currentTime += 0.1;
        const before = oscillators.length;
        audio.playShopUiClick(k);
        expect(oscillators.length).toBe(before + 1);
      }

      const craftKinds = [
        'incinerate',
        'seal',
        'dye',
        'tune',
        'duplicate',
        'pack_pick',
        'manual_learn',
      ] as const;
      for (const k of craftKinds) {
        ctx.currentTime += 0.15;
        const before = oscillators.length;
        audio.playShopCraft(k);
        expect(oscillators.length).toBeGreaterThan(before);
      }

      assertValidAudioNodes(oscillators, gains);
    });

    it('playCardSelect rises monotonically across steps 1..5, adds fifth shimmer only when madeHandOrFusion && count >= 2, and softens on deselect', () => {
      const { audio, ctx, oscillators, gains } = createFakeAudioContext(1.0);
      const stepFreqs: number[] = [];

      for (let count = 1; count <= 5; count++) {
        ctx.currentTime += 0.06;
        const before = oscillators.length;
        audio.playCardSelect(count, false);
        expect(oscillators.length).toBe(before + 1);
        stepFreqs.push(oscillators[before].startFreq!);
      }
      for (let i = 1; i < stepFreqs.length; i++) {
        expect(stepFreqs[i]).toBeGreaterThan(stepFreqs[i - 1]);
      }

      // madeHandOrFusion with count=1 should NOT add shimmer
      ctx.currentTime += 0.06;
      const beforeSingle = oscillators.length;
      audio.playCardSelect(1, true);
      expect(oscillators.length).toBe(beforeSingle + 1);

      // madeHandOrFusion with count=2 adds 1.5x fifth shimmer
      ctx.currentTime += 0.06;
      const beforePair = oscillators.length;
      audio.playCardSelect(2, true);
      expect(oscillators.length).toBe(beforePair + 2);
      expect(oscillators[beforePair + 1].startFreq!).toBeCloseTo(
        oscillators[beforePair].startFreq! * 1.5,
        1,
      );

      // Deselect (count=0) plays softer falling sine at 493.88Hz
      ctx.currentTime += 0.06;
      const beforeDeselect = oscillators.length;
      audio.playCardSelect(0, false);
      expect(oscillators.length).toBe(beforeDeselect + 1);
      expect(oscillators[beforeDeselect].type).toBe('sine');
      expect(oscillators[beforeDeselect].startFreq!).toBeCloseTo(493.88, 1);

      assertValidAudioNodes(oscillators, gains);
    });

    it('playNightStart deepens into 4-oscillator temple resonance on Boss nights and honors 0.35s cooldown', () => {
      const { audio, ctx, oscillators, gains } = createFakeAudioContext(3.0);
      audio.playNightStart(2, false);
      expect(oscillators).toHaveLength(3); // woodblock + D5 + A5

      // Throttled inside 0.35s
      ctx.currentTime = 3.2;
      audio.playNightStart(7, true);
      expect(oscillators).toHaveLength(3);

      // Boss night after cooldown plays deeper D4 + A4 + A5 temple chord
      ctx.currentTime = 3.5;
      audio.playNightStart(7, true);
      expect(oscillators).toHaveLength(7); // +4 oscillators
      expect(oscillators[4].startFreq).toBeCloseTo(293.66, 1);
      assertValidAudioNodes(oscillators, gains);
    });

    it('priority voice-lane survives 14 regular voices, suppresses cleanly at 18 ceiling without burning cooldown, and resets symmetrically on resetTransient/destroy', () => {
      const { audio, ctx, oscillators, internal } = createFakeAudioContext(5.0);

      // Fill 14 regular voices (regular cap) -> priority=true cues MUST still fire!
      internal.voiceEndTimes = Array.from({ length: 14 }, () => 6.0);
      audio.playCardSelect(3, true);
      expect(oscillators.length).toBe(2);

      // Fill to 18 voices (priority ceiling) -> cue MUST be suppressed AND NOT update lastShopBuyAt
      internal.voiceEndTimes = Array.from({ length: 18 }, () => 6.0);
      audio.playShopBuy('weapon');
      expect(oscillators.length).toBe(2);
      expect(internal.lastShopBuyAt).toBe(-10);

      // Free voices at the SAME timestamp -> fires immediately because cooldown was not burned
      internal.voiceEndTimes = [];
      audio.playShopBuy('weapon');
      expect(oscillators.length).toBe(4);
      expect(internal.lastShopBuyAt).toBe(5.0);

      // NaN and negative currentTime safely no-op
      ctx.currentTime = Number.NaN;
      audio.playNightStart(1, false);
      ctx.currentTime = -1;
      audio.playShopReroll();
      expect(oscillators.length).toBe(4);

      // resetTransient resets all 8 rate-limit timestamps
      ctx.currentTime = 5.02;
      audio.playShopReroll();
      audio.playShopCraft('seal');
      audio.playShopSell();
      audio.playShopUiClick('lock');
      audio.playWeaponSynthesize(2);
      audio.playNightStart(1, false);
      audio.resetTransient();
      expect(internal.lastShopBuyAt).toBe(-10);
      expect(internal.lastWeaponSynthAt).toBe(-10);
      expect(internal.lastShopRerollAt).toBe(-10);
      expect(internal.lastShopCraftAt).toBe(-10);
      expect(internal.lastShopSellAt).toBe(-10);
      expect(internal.lastShopUiClickAt).toBe(-10);
      expect(internal.lastCardSelectAt).toBe(-10);
      expect(internal.lastNightStartAt).toBe(-10);

      // destroy also resets all 8 rate-limit timestamps
      internal.lastShopBuyAt = 5.0;
      internal.lastNightStartAt = 5.0;
      audio.destroy();
      expect(internal.lastShopBuyAt).toBe(-10);
      expect(internal.lastNightStartAt).toBe(-10);
    });
  });

  describe('ArenaRenderer zero-Earcut night_started ignition halo', () => {
    function buildRendererHarness() {
      const sim = new CombatSim({
        seed: 'shop-transition-halo-test',
      });
      // Drain initial night_started so we control emission explicitly
      sim.events.drain();
      const stub = createTrackingStubScene();
      const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
      renderer.setCornerHudVisible(false);
      renderer.setHandHudVisible(false);
      renderer.setWickHudVisible(false);
      const snap = sim.getSnapshot();
      // Prime 1 frame so baseline scene setup finishes
      renderer.render(snap, 0.016);
      stub.resetCounters();
      return { sim, stub, renderer, snap };
    }

    it('renders warm zero-Earcut halo + 4 cardinal ticks on night_started, expands outer ring on Boss night, and expires cleanly', () => {
      const { stub, renderer, snap } = buildRendererHarness();

      // Baseline frame without night_started
      renderer.render(snap, 0.016);
      const baseStrokes = stub.graphicsCounters.strokePath;
      const baseLines = stub.graphicsCounters.lineBetween;
      expect(stub.graphicsCounters.earcutCalls).toBe(0);

      // Trigger normal night_started
      stub.resetCounters();
      renderer.onSimEvents([
        {
          type: 'night_started',
          tick: snap.tick,
          night: 2,
          durationSec: 45,
          isBossNight: false,
        },
      ]);
      renderer.render(snap, 0.12);
      const normalStrokes = stub.graphicsCounters.strokePath;
      const normalLines = stub.graphicsCounters.lineBetween;
      expect(stub.graphicsCounters.earcutCalls).toBe(0);
      expect(normalStrokes).toBeGreaterThanOrEqual(baseStrokes + 2); // primary + inner warm ring
      expect(normalLines).toBeGreaterThanOrEqual(baseLines + 4); // 4 cardinal ticks
      expect(stub.graphicsCounters.lineColors).not.toContain(0xc8412d); // §7 zero danger red

      // Trigger Boss night_started -> extra antique-gold outer ring
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      stub.resetCounters();
      renderer.onSimEvents([
        {
          type: 'night_started',
          tick: snap.tick,
          night: 7,
          durationSec: 75,
          isBossNight: true,
        },
      ]);
      renderer.render(snap, 0.12);
      expect(stub.graphicsCounters.earcutCalls).toBe(0);
      expect(stub.graphicsCounters.strokePath).toBeGreaterThan(normalStrokes);
      expect(stub.graphicsCounters.lineColors).toContain(0xc89a3e);
      expect(stub.graphicsCounters.lineColors).not.toContain(0xc8412d);

      // Advance past 0.48s duration via realistic frame steps -> timer reaches 0 and halo stops drawing
      for (let i = 0; i < 12; i++) {
        renderer.render(snap, 0.045);
      }
      stub.resetCounters();
      renderer.render(snap, 0.016);
      expect(stub.graphicsCounters.strokePath).toBe(baseStrokes);
      expect(stub.graphicsCounters.lineBetween).toBe(baseLines);
    });

    it('degrades cleanly for reduced-motion (no cardinal ticks) and low graphics quality (single ring)', () => {
      const { stub, renderer, snap } = buildRendererHarness();

      renderer.render(snap, 0.016);
      const baseStrokes = stub.graphicsCounters.strokePath;
      const baseLines = stub.graphicsCounters.lineBetween;

      // Reduced motion: static halo, zero cardinal tick lines
      renderer.setReduceScreenMotion(true);
      stub.resetCounters();
      renderer.onSimEvents([
        {
          type: 'night_started',
          tick: snap.tick,
          night: 3,
          durationSec: 45,
          isBossNight: false,
        },
      ]);
      renderer.render(snap, 0.12);
      expect(stub.graphicsCounters.earcutCalls).toBe(0);
      expect(stub.graphicsCounters.strokePath).toBe(baseStrokes + 1);
      expect(stub.graphicsCounters.lineBetween).toBe(baseLines);

      // Low quality: single ring only, zero cardinal ticks even on Boss night
      renderer.setReduceScreenMotion(false);
      renderer.setGraphicsQuality('low');
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      stub.resetCounters();
      renderer.render(snap, 0.016);
      const lowBaseStrokes = stub.graphicsCounters.strokePath;
      const lowBaseLines = stub.graphicsCounters.lineBetween;

      stub.resetCounters();
      renderer.onSimEvents([
        {
          type: 'night_started',
          tick: snap.tick,
          night: 14,
          durationSec: 85,
          isBossNight: true,
        },
      ]);
      renderer.render(snap, 0.12);
      expect(stub.graphicsCounters.earcutCalls).toBe(0);
      expect(stub.graphicsCounters.strokePath).toBe(lowBaseStrokes + 1);
      expect(stub.graphicsCounters.lineBetween).toBe(lowBaseLines);
    });
  });

  describe('ArenaScene shopOpenDelayTimer & suppressCardSelectAudio wiring', () => {
    function buildMinimalSceneForTransition(reducedMotion = false) {
      const sim = new CombatSim({
        seed: 'shop-delay-scene-test',
      });
      // Advance CombatSim until 1 tick before Night 1 clears into shop
      const simInternal = sim as unknown as { nightTimeRemaining: number };
      simInternal.nightTimeRemaining = FIXED_DT * 0.5;

      const scene = new ArenaScene();
      const s = scene as unknown as Record<string, unknown>;
      const openNightMarketSpy = vi.fn(() => {
        s.shopUI = { mocked: true };
      });
      const playCardSelectSpy = vi.fn();

      s.sim = sim;
      s.clock = {
        advance: (_dt: number, stepFn: () => void) => stepFn(),
        reset: vi.fn(),
      };
      s.recorder = { record: vi.fn(), recordNextNight: vi.fn() };
      s.lastObservedPhase = 'combat';
      s.uiRoot = {} as HTMLElement;
      s.shopUI = null;
      s.walkerSelectUI = null;
      s.runResultUI = null;
      s.settingsModalUI = null;
      s.codexModalUI = null;
      s.buildDrawerOpen = false;
      s.combatOverlay = null;
      s.replayPlayer = null;
      s.shopOpenDelayTimer = 0;
      s.suppressCardSelectAudio = false;
      s.selectedCardIds = [];
      s.pendingOverlayCastIds = [];
      s.emptyDashFeedbackCooldown = 0;
      s.phaseLockoutTimer = 0;
      s.pendingDash = false;
      s.pendingCast = false;
      s.pendingCastDeferred = false;
      s.pendingShopAdvance = false;
      s.pendingConfirm = false;
      s.pendingReset = false;
      s.pendingReplayToggle = false;
      s.onboardingMovedDist = 0;
      s.onboardingLastPlayerX = sim.getSnapshot().player.x;
      s.onboardingLastPlayerY = sim.getSnapshot().player.y;
      s.arenaRenderer = {
        consumeHitstop: (dt: number) => dt,
        isMotionReduced: () => reducedMotion,
        render: vi.fn(),
      };
      s.audio = {
        playCardSelect: playCardSelectSpy,
        playActionUnavailable: vi.fn(),
        playNightStart: vi.fn(),
        unlock: vi.fn(),
      };
      s.readMoveAxes = () => ({ x: 0, y: 0 });
      s.drainAndDispatchEvents = () => sim.getSnapshot();
      s.exitCombatPhase = (nextPhase: string) => {
        s.lastObservedPhase = nextPhase;
        if (nextPhase !== 'shop') {
          s.shopOpenDelayTimer = 0;
        }
      };
      s.renderAndSyncFrame = vi.fn();
      s.openNightMarket = openNightMarketSpy;
      s.openRunResult = vi.fn();
      s.closeNightMarket = vi.fn();
      s.isSettingsModalOpen = () => false;
      s.isCodexModalOpen = () => false;
      s.isBuildDrawerOpen = () => false;

      return { scene, sim, s, openNightMarketSpy, playCardSelectSpy };
    }

    it('delays openNightMarket by 0.42s on live combat -> shop without advancing CombatSim ticks, then opens cleanly', () => {
      const { scene, sim, s, openNightMarketSpy } = buildMinimalSceneForTransition(false);

      // Frame 1: combat steps 1 tick and clears into shop -> arms 0.42s delay, does NOT open shop yet
      scene.update(1000, 16);
      expect(sim.getPhase()).toBe('shop');
      expect(s.shopOpenDelayTimer).toBeCloseTo(0.42, 4);
      expect(openNightMarketSpy).not.toHaveBeenCalled();
      const tickAtShopStart = sim.getTick();

      // Frame 2 (+200ms): still inside dawn pulse window, zero extra sim ticks
      scene.update(1200, 200);
      expect(s.shopOpenDelayTimer).toBeCloseTo(0.22, 4);
      expect(openNightMarketSpy).not.toHaveBeenCalled();
      expect(sim.getTick()).toBe(tickAtShopStart);

      // Pause while Settings modal is open -> timer does not drain
      s.isSettingsModalOpen = () => true;
      scene.update(1500, 300);
      expect(s.shopOpenDelayTimer).toBeCloseTo(0.22, 4);
      expect(openNightMarketSpy).not.toHaveBeenCalled();

      // Resume after closing Settings -> drains past 0 and opens Night Market once
      s.isSettingsModalOpen = () => false;
      scene.update(1750, 250);
      expect(s.shopOpenDelayTimer).toBe(0);
      expect(openNightMarketSpy).toHaveBeenCalledTimes(1);
      expect(sim.getTick()).toBe(tickAtShopStart);
    });

    it('shortens shopOpenDelayTimer to 0.16s when reduced motion is enabled', () => {
      const { scene, s, openNightMarketSpy } = buildMinimalSceneForTransition(true);
      scene.update(1000, 16);
      expect(s.shopOpenDelayTimer).toBeCloseTo(0.16, 4);
      expect(openNightMarketSpy).not.toHaveBeenCalled();

      scene.update(1180, 180);
      expect(s.shopOpenDelayTimer).toBe(0);
      expect(openNightMarketSpy).toHaveBeenCalledTimes(1);
    });

    it('fires playCardSelect on interactive toggleCardByIndex and suppresses during clearOverlayHandSelectionSilently', () => {
      const { sim, s, playCardSelectSpy } = buildMinimalSceneForTransition(false);
      // Reset back to active combat with full hand
      const combatSim = new CombatSim({
        seed: 'card-select-audio-test',
      });
      s.sim = combatSim;
      s.hasOpenModal = () => false;

      // Interactive select card 0 -> plays card select cue with count=1
      (s.toggleCardByIndex as (idx: number) => void).call(s, 0);
      expect(playCardSelectSpy).toHaveBeenCalledTimes(1);
      expect(playCardSelectSpy.mock.calls[0][0]).toBe(1);

      // Programmatic silent clear sets suppressCardSelectAudio around clearSelection
      let flagInsideClear = false;
      s.combatOverlay = {
        hand: {
          clearSelection: () => {
            flagInsideClear = Boolean(s.suppressCardSelectAudio);
          },
        },
      };
      (s.clearOverlayHandSelectionSilently as () => void).call(s);
      expect(flagInsideClear).toBe(true);
      expect(s.suppressCardSelectAudio).toBe(false);

      // Modal open silences toggleCardByIndex audio
      s.hasOpenModal = () => true;
      (s.toggleCardByIndex as (idx: number) => void).call(s, 1);
      expect(playCardSelectSpy).toHaveBeenCalledTimes(1);
      expect(sim.getPhase()).toBe('combat');
    });
  });
});
