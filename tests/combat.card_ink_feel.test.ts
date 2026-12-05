import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
import {
  ELEMENT_COLORS,
  PALETTE,
  type Card,
  type ElementType,
  type SimEvent,
  type WaxSealType,
} from '../src/sim/contracts';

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

function makeCard(
  id: string,
  element: ElementType,
  rank = 5,
  seal: WaxSealType = 'none',
): Card {
  return { id, element, rank, seal };
}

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

interface BufferSourceRecord {
  startArgs: number[] | null;
  stopAt: number | null;
}

function createFakeAudioEnv(withNoiseBuffer = true) {
  let currentTime = 1.0;
  const oscillators: OscRecord[] = [];
  const bufferSources: BufferSourceRecord[] = [];
  const filters: Array<{ type: BiquadFilterType; freqStart: number | null; freqRamp: number | null }> = [];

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
      const rec = { type: 'lowpass' as BiquadFilterType, freqStart: null as number | null, freqRamp: null as number | null };
      filters.push(rec);
      return {
        get type() { return rec.type; },
        set type(t: BiquadFilterType) { rec.type = t; },
        Q: { setValueAtTime() {} },
        frequency: {
          setValueAtTime(v: number) { rec.freqStart = v; },
          exponentialRampToValueAtTime(v: number) { rec.freqRamp = v; },
          linearRampToValueAtTime() {},
        },
        connect() {},
      };
    },
    createBufferSource() {
      const rec: BufferSourceRecord = { startArgs: null, stopAt: null };
      bufferSources.push(rec);
      return {
        buffer: null as unknown,
        connect() {},
        start(...args: number[]) { rec.startArgs = args; },
        stop(t = 0) { rec.stopAt = t; },
      };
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
  internal.noiseBuffer = withNoiseBuffer ? { length: 22050 } : null;

  return {
    audio,
    ctx,
    oscillators,
    bufferSources,
    filters,
    setTime(t: number) {
      currentTime = t;
    },
    clear() {
      oscillators.length = 0;
      bufferSources.length = 0;
      filters.length = 0;
    },
  };
}

describe('Card draw/burn-out battlefield cues & ink-absorption lantern glow (ArenaRenderer)', () => {
  it('renders live card-draw slip glint, suppresses opening-hand deal, and obeys low quality & §7 non-danger colors', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'card-draw-vfx-v1', night: 1, startingWeapons: [] });
    sim.events.drain();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const snap = sim.getSnapshot();
      const internal = renderer as unknown as {
        diegeticGraphics: {
          ops: Record<string, number>;
          lineColors: number[];
          fillColors: number[];
        };
      };

      // Baseline idle frame
      renderer.render(snap, 0.016, [], null);
      const baseOps = { ...internal.diegeticGraphics.ops };

      // 1) Opening hand deal paired with night_started MUST stay visually silent
      const openingEvents: SimEvent[] = [
        { type: 'card_drawn', tick: 1, card: makeCard('c-open', 'ember', 4), handSize: 1 },
        { type: 'night_started', tick: 1, night: 1, durationSec: 45, isBossNight: false },
      ];
      renderer.onSimEvents(openingEvents);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect);

      // 2) Live combat card_drawn (ember card) paints parchment slip with §7-safe amber (NEVER danger vermilion 0xc8412d)
      const drawEvents: SimEvent[] = [
        { type: 'card_drawn', tick: 60, card: makeCard('c-live', 'ember', 7), handSize: 4 },
      ];
      renderer.onSimEvents(drawEvents);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect + 1);
      expect(internal.diegeticGraphics.ops.fillPath).toBe(0);
      expect(internal.diegeticGraphics.ops.fillTriangle).toBe(baseOps.fillTriangle + 2);
      expect(internal.diegeticGraphics.ops.fillCircle).toBe(0);
      expect(internal.diegeticGraphics.ops.strokeCircle).toBe(0);
      expect(internal.diegeticGraphics.ops.arc).toBe(baseOps.arc);
      expect(internal.diegeticGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);
      expect(internal.diegeticGraphics.fillColors).not.toContain(ELEMENT_COLORS.ember);
      expect(internal.diegeticGraphics.lineColors).toContain(0xd88c28);

      // 3) Low graphics quality skips the subtle draw slip cleanly
      renderer.setGraphicsQuality('low');
      renderer.onSimEvents(drawEvents);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(0);
      renderer.setGraphicsQuality('high');

      // 4) Natural multi-frame decay (ArenaRenderer clamps single dt <= 0.1s)
      for (let i = 0; i < 6; i++) {
        renderer.render(snap, 0.05, [], null);
      }
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect);
    } finally {
      renderer.destroy();
    }
  });

  it('renders distinct normal vs ink_seal card burn-out cues, preserves §7 safety, decays, and clears on resetTransientVfx()', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'card-burn-vfx-v1', night: 1, startingWeapons: [] });
    sim.events.drain();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const snap = sim.getSnapshot();
      const internal = renderer as unknown as {
        diegeticGraphics: {
          ops: Record<string, number>;
          lineColors: number[];
          fillColors: number[];
        };
      };

      renderer.render(snap, 0.016, [], null);
      const baseOps = { ...internal.diegeticGraphics.ops };

      // 1) Normal ember card burn-out + same-tick card_drawn -> burnout takes priority, zero ember red!
      renderer.onSimEvents([
        { type: 'card_drawn', tick: 100, card: makeCard('c-d', 'frost', 3), handSize: 8 },
        { type: 'card_burned_out', tick: 100, card: makeCard('c-b', 'ember', 6, 'none') },
      ]);
      renderer.render(snap, 0.016, [], null);
      const normalBurnOps = { ...internal.diegeticGraphics.ops };
      expect(normalBurnOps.strokeRect).toBe(baseOps.strokeRect + 2);
      expect(normalBurnOps.fillPath).toBe(0);
      expect(normalBurnOps.fillTriangle).toBe(baseOps.fillTriangle + 6);
      expect(normalBurnOps.arc).toBe(baseOps.arc);
      expect(internal.diegeticGraphics.lineColors).toContain(0x3a2e25);
      expect(internal.diegeticGraphics.lineColors).toContain(0xc98a22);
      expect(internal.diegeticGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);
      expect(internal.diegeticGraphics.fillColors).not.toContain(ELEMENT_COLORS.ember);

      // 2) Low quality keeps single clean charred talisman outline without ash flecks
      renderer.setGraphicsQuality('low');
      renderer.onSimEvents([
        { type: 'card_burned_out', tick: 110, card: makeCard('c-b2', 'ember', 6, 'none') },
      ]);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(1);
      renderer.setGraphicsQuality('high');

      // 3) Mixed batch [ink_seal, normal] MUST preserve empowered ink_seal teal/jade visual + expanding ring
      renderer.onSimEvents([
        { type: 'card_burned_out', tick: 120, card: makeCard('c-ink', 'ember', 8, 'ink_seal') },
        { type: 'card_burned_out', tick: 120, card: makeCard('c-norm', 'shadow', 2, 'none') },
      ]);
      renderer.render(snap, 0.016, [], null);
      const inkSealOps = { ...internal.diegeticGraphics.ops };
      expect(inkSealOps.strokeRect).toBe(baseOps.strokeRect + 2);
      expect(inkSealOps.strokePath).toBeGreaterThan(normalBurnOps.strokePath);
      expect(internal.diegeticGraphics.lineColors).toContain(0x1f6e78);
      expect(internal.diegeticGraphics.lineColors).toContain(0x68c4d4);
      expect(internal.diegeticGraphics.lineColors).not.toContain(ELEMENT_COLORS.ember);

      // 4) resetTransientVfx() clears burn-out timer immediately
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect);
      expect(internal.diegeticGraphics.ops.strokePath).toBe(baseOps.strokePath);

      // 5) Multi-frame decay (duration = 0.36s -> 8 frames @ 0.05s = 0.40s)
      renderer.onSimEvents([
        { type: 'card_burned_out', tick: 140, card: makeCard('c-dec', 'frost', 5, 'none') },
      ]);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect + 2);
      for (let i = 0; i < 8; i++) {
        renderer.render(snap, 0.05, [], null);
      }
      expect(internal.diegeticGraphics.ops.strokeRect).toBe(baseOps.strokeRect);
    } finally {
      renderer.destroy();
    }
  });

  it('renders ink-absorption lantern convergence ring, escalates streak ticks at >= 3/4, degrades on low, and resets cleanly', () => {
    const { scene } = createStubScene();
    const sim = new CombatSim({ seed: 'ink-absorb-vfx-v1', night: 1, startingWeapons: [] });
    sim.events.drain();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    try {
      const snap = sim.getSnapshot();
      const internal = renderer as unknown as {
        diegeticGraphics: {
          ops: Record<string, number>;
          lineColors: number[];
          fillColors: number[];
        };
      };

      renderer.render(snap, 0.016, [], null);
      const baseOps = { ...internal.diegeticGraphics.ops };

      // 1) Single ink_collected -> contracting antique-gold convergence ring
      renderer.onSimEvents([
        { type: 'ink_collected', tick: 20, amount: 2, totalInk: 2 },
      ]);
      renderer.render(snap, 0.016, [], null);
      const singleOps = { ...internal.diegeticGraphics.ops };
      expect(singleOps.strokePath).toBe(baseOps.strokePath + 1);
      expect(singleOps.lineBetween).toBe(baseOps.lineBetween);
      expect(internal.diegeticGraphics.lineColors).toContain(0xc98a22);
      expect(singleOps.fillPath).toBe(0);
      expect(singleOps.fillTriangle).toBe(baseOps.fillTriangle);
      expect(singleOps.arc).toBe(baseOps.arc);

      // 2) Streak >= 3 adds inner lantern-warm halo + 4 cardinal convergence ticks
      renderer.onSimEvents([
        { type: 'ink_collected', tick: 22, amount: 2, totalInk: 4 },
        { type: 'ink_collected', tick: 22, amount: 2, totalInk: 6 },
      ]);
      renderer.render(snap, 0.016, [], null);
      const streak3Ops = { ...internal.diegeticGraphics.ops };
      expect(streak3Ops.strokePath).toBe(baseOps.strokePath + 2);
      expect(streak3Ops.lineBetween).toBe(baseOps.lineBetween + 4);
      expect(internal.diegeticGraphics.lineColors).toContain(PALETTE.lanternWarm);

      // 3) Streak >= 4 adds 4 golden spirit diamond motes
      renderer.onSimEvents([
        { type: 'ink_collected', tick: 24, amount: 2, totalInk: 8 },
      ]);
      renderer.render(snap, 0.016, [], null);
      const streak4Ops = { ...internal.diegeticGraphics.ops };
      expect(streak4Ops.fillPath).toBe(0);
      expect(streak4Ops.fillTriangle).toBe(streak3Ops.fillTriangle + 8);

      // 4) Low quality skips streak halo/ticks/motes and renders only 1 contracting ring
      renderer.setGraphicsQuality('low');
      renderer.onSimEvents([
        { type: 'ink_collected', tick: 26, amount: 2, totalInk: 10 },
      ]);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.lineBetween).toBe(0);
      expect(internal.diegeticGraphics.ops.strokePath).toBe(baseOps.strokePath + 1);
      renderer.setGraphicsQuality('high');

      // 5) Streak window expires after > 0.9s of idle frames (20 frames @ 0.05s = 1.0s)
      for (let i = 0; i < 20; i++) {
        renderer.render(snap, 0.05, [], null);
      }
      expect(internal.diegeticGraphics.ops.strokePath).toBe(baseOps.strokePath);
      expect(internal.diegeticGraphics.ops.lineBetween).toBe(baseOps.lineBetween);

      // Next single pickup starts fresh at streak 1 (no cardinal ticks!)
      renderer.onSimEvents([
        { type: 'ink_collected', tick: 90, amount: 2, totalInk: 12 },
      ]);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokePath).toBe(baseOps.strokePath + 1);
      expect(internal.diegeticGraphics.ops.lineBetween).toBe(baseOps.lineBetween);

      // 6) resetTransientVfx() clears active pulse immediately
      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.render(snap, 0.016, [], null);
      expect(internal.diegeticGraphics.ops.strokePath).toBe(baseOps.strokePath);
    } finally {
      renderer.destroy();
    }
  });
});

describe('Card draw & burn-out procedural audio (SynthAudio)', () => {
  it('triggers playCardDraw for live draws, suppresses opening deal & burnout overlap, enforces rate limit & null-noise safety', () => {
    const env = createFakeAudioEnv(true);
    try {
      // 1) Opening hand deal (card_drawn + night_started) stays silent
      env.audio.handleEvents([
        { type: 'card_drawn', tick: 1, card: makeCard('c1', 'frost', 3), handSize: 1 },
        { type: 'night_started', tick: 1, night: 1, durationSec: 45, isBossNight: false },
      ]);
      expect(env.oscillators.length).toBe(0);
      expect(env.bufferSources.length).toBe(0);

      // 2) Live combat draw plays 880 -> 1174.66Hz sine slide + bandpass paper swish
      env.audio.handleEvents([
        { type: 'card_drawn', tick: 30, card: makeCard('c2', 'thunder', 5), handSize: 4 },
      ]);
      expect(env.oscillators.length).toBe(1);
      expect(env.oscillators[0].type).toBe('sine');
      expect(env.oscillators[0].freqSets[0]?.value).toBeCloseTo(880, 1);
      expect(env.oscillators[0].freqExpRamps[0]?.value).toBeCloseTo(1174.66, 1);
      expect(env.oscillators[0].startAt!).toBeLessThan(env.oscillators[0].stopAt!);
      expect(env.bufferSources.length).toBe(1);
      expect(env.bufferSources[0].startArgs![0]).toBeLessThan(env.bufferSources[0].stopAt!);
      expect(env.filters[0]?.type).toBe('bandpass');

      // 3) Rate limit (0.18s) suppresses rapid repeat
      env.clear();
      env.setTime(1.08);
      env.audio.playCardDraw();
      expect(env.oscillators.length).toBe(0);

      // 4) Re-arms after cooldown AND degrades cleanly when noiseBuffer is null
      (env.audio as unknown as { noiseBuffer: unknown }).noiseBuffer = null;
      env.setTime(1.22);
      env.audio.playCardDraw();
      expect(env.oscillators.length).toBe(1);
      expect(env.bufferSources.length).toBe(0);

      // 5) resetTransient() clears cooldown immediately at same timestamp
      env.clear();
      env.audio.resetTransient();
      env.audio.playCardDraw();
      expect(env.oscillators.length).toBe(1);

      // 6) Non-finite / negative currentTime safely no-ops
      env.clear();
      env.setTime(Number.NaN);
      env.audio.playCardDraw();
      env.setTime(-0.5);
      env.audio.playCardDraw();
      expect(env.oscillators.length).toBe(0);
    } finally {
      env.audio.destroy();
    }
  });

  it('distinguishes normal vs ink_seal card burn-out audio, prioritizes burnout over same-tick draw, and obeys rate limits', () => {
    const env = createFakeAudioEnv(true);
    try {
      // 1) Normal card_burned_out + same-tick card_drawn -> plays descending 440 -> 220Hz singe + highpass crackle (NO draw sine!)
      env.audio.handleEvents([
        { type: 'card_drawn', tick: 60, card: makeCard('c-d', 'ember', 2), handSize: 8 },
        { type: 'card_burned_out', tick: 60, card: makeCard('c-b', 'ember', 4, 'none') },
      ]);
      expect(env.oscillators.length).toBe(1);
      expect(env.oscillators[0].type).toBe('triangle');
      expect(env.oscillators[0].freqSets[0]?.value).toBeCloseTo(440, 1);
      expect(env.oscillators[0].freqExpRamps[0]?.value).toBeCloseTo(220, 1);
      expect(env.oscillators[0].startAt!).toBeLessThan(env.oscillators[0].stopAt!);
      expect(env.bufferSources.length).toBe(1);
      expect(env.filters[0]?.type).toBe('highpass');

      // 2) Rate limit (0.22s) blocks rapid repeat
      env.clear();
      env.setTime(1.1);
      env.audio.playCardBurnout(true);
      expect(env.oscillators.length).toBe(0);

      // 3) Mixed [ink_seal, normal] burn-out after cooldown -> plays ascending 293.66 -> 587.33Hz + 880 -> 1174.66Hz ink-seal shimmer
      env.setTime(1.3);
      env.audio.handleEvents([
        { type: 'card_burned_out', tick: 80, card: makeCard('c-ink', 'shadow', 9, 'ink_seal') },
        { type: 'card_burned_out', tick: 80, card: makeCard('c-n', 'frost', 3, 'none') },
      ]);
      expect(env.oscillators.length).toBe(2);
      expect(env.oscillators[0].type).toBe('triangle');
      expect(env.oscillators[0].freqSets[0]?.value).toBeCloseTo(293.66, 1);
      expect(env.oscillators[0].freqExpRamps[0]?.value).toBeCloseTo(587.33, 1);
      expect(env.oscillators[1].type).toBe('sine');
      expect(env.oscillators[1].freqSets[0]?.value).toBeCloseTo(880, 1);
      expect(env.oscillators[1].freqExpRamps[0]?.value).toBeCloseTo(1174.66, 1);
      for (const osc of env.oscillators) {
        expect(osc.startAt!).toBeLessThan(osc.stopAt!);
      }

      // 4) Null noiseBuffer fallback + NaN guard + resetTransient re-arm
      env.clear();
      (env.audio as unknown as { noiseBuffer: unknown }).noiseBuffer = null;
      env.audio.resetTransient();
      env.audio.playCardBurnout(false);
      expect(env.oscillators.length).toBe(1);
      expect(env.bufferSources.length).toBe(0);

      env.clear();
      env.setTime(Number.NaN);
      env.audio.playCardBurnout(true);
      expect(env.oscillators.length).toBe(0);
    } finally {
      env.audio.destroy();
    }
  });
});
