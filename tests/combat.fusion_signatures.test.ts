import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type SpellVisualEffect,
} from '../src/sim/combat';
import {
  PALETTE,
  type FusionType,
  type ScoreBreakdown,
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

const ALL_FUSIONS: readonly FusionType[] = [
  'ember_frost',
  'ember_thunder',
  'ember_shadow',
  'frost_thunder',
  'frost_shadow',
  'thunder_shadow',
];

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
    const strokeColors: number[] = [];
    const fillColors: number[] = [];
    const g = {
      ops,
      strokeColors,
      fillColors,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        strokeColors.length = 0;
        fillColors.length = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle(color: number) { fillColors.push(color); return g; },
      lineStyle(_w: number, color: number) { strokeColors.push(color); return g; },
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

interface MockOscLog {
  type: OscillatorType;
  freqs: number[];
  starts: number;
  stops: number;
  startWhen: number;
  stopWhen: number;
}

interface MockNoiseLog {
  startWhen: number;
  stopWhen: number;
}

function createMockAudioContext() {
  let currentTime = 4.0;
  const oscLogs: MockOscLog[] = [];
  const noiseLogs: MockNoiseLog[] = [];
  let noiseStarts = 0;
  let noiseStops = 0;
  const expValues: number[] = [];
  const allTimes: number[] = [];

  const makeParam = (onFreq?: (v: number) => void) => ({
    value: 0,
    setValueAtTime(v: number, t: number) {
      allTimes.push(t);
      if (onFreq) onFreq(v);
    },
    linearRampToValueAtTime(_v: number, t: number) {
      allTimes.push(t);
    },
    exponentialRampToValueAtTime(v: number, t: number) {
      allTimes.push(t);
      expValues.push(v);
      if (onFreq) onFreq(v);
    },
    setTargetAtTime(_v: number, t: number) {
      allTimes.push(t);
    },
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
    createBufferSource: () => {
      const nLog: MockNoiseLog = { startWhen: Number.NaN, stopWhen: Number.NaN };
      noiseLogs.push(nLog);
      return {
        buffer: null,
        connect() {},
        start(when = currentTime) {
          noiseStarts += 1;
          nLog.startWhen = when;
          allTimes.push(when);
        },
        stop(when = currentTime) {
          noiseStops += 1;
          nLog.stopWhen = when;
          allTimes.push(when);
        },
      };
    },
    createOscillator: () => {
      const log: MockOscLog = {
        type: 'sine',
        freqs: [],
        starts: 0,
        stops: 0,
        startWhen: Number.NaN,
        stopWhen: Number.NaN,
      };
      oscLogs.push(log);
      return {
        get type() { return log.type; },
        set type(v: OscillatorType) { log.type = v; },
        frequency: makeParam((hz) => log.freqs.push(hz)),
        connect() {},
        start(when = currentTime) {
          log.starts += 1;
          log.startWhen = when;
          allTimes.push(when);
        },
        stop(when = currentTime) {
          log.stops += 1;
          log.stopWhen = when;
          allTimes.push(when);
        },
      };
    },
  };

  return {
    ctx: ctx as unknown as AudioContext,
    setTime(t: number) { currentTime = t; },
    oscLogs,
    noiseLogs,
    get noiseStarts() { return noiseStarts; },
    get noiseStops() { return noiseStops; },
    expValues,
    allTimes,
    clearLogs() {
      oscLogs.length = 0;
      noiseLogs.length = 0;
      noiseStarts = 0;
      noiseStops = 0;
      expValues.length = 0;
      allTimes.length = 0;
    },
  };
}

function makeFusionEffect(fusionType: FusionType | null, id = 10): SpellVisualEffect {
  const isThunder =
    fusionType === 'ember_thunder' ||
    fusionType === 'frost_thunder' ||
    fusionType === 'thunder_shadow' ||
    fusionType === null;
  return {
    id,
    element:
      fusionType === 'ember_frost' || fusionType === 'ember_shadow'
        ? 'ember'
        : fusionType === 'frost_shadow'
          ? 'frost'
          : 'thunder',
    fusionType,
    handType: 'two_pair',
    finalChips: 120,
    finalMult: 12,
    finalScore: 1440,
    x: 800,
    y: 600,
    targetX: 800,
    targetY: 600,
    radius: 130,
    timer: 0.34,
    duration: 0.48,
    chainPoints: isThunder
      ? [
          { x: 700, y: 600 },
          { x: 820, y: 560 },
          { x: 920, y: 620 },
          { x: 1010, y: 560 },
          { x: 1110, y: 610 }, // 4th hop exercises compact deep-hop path (> maxFullHopBursts=3)
        ]
      : [],
  };
}

function makeFusionBreakdown(fusionType: FusionType): ScoreBreakdown {
  return {
    handType: 'two_pair',
    playedCardIds: ['c1', 'c2', 'c3', 'c4'],
    scoringCardIds: ['c1', 'c2', 'c3', 'c4'],
    primaryElement: 'ember',
    fusionType,
    baseChips: 40,
    baseMult: 3,
    finalChips: 120,
    finalMult: 12,
    finalScore: 1440,
    retriggerCount: 0,
    shatteredCardIds: [],
    returnedCardIds: [],
    bonusDrawCount: 0,
    inkDropDelta: 0,
    steps: [
      {
        label: '两对',
        sourceType: 'hand_base',
        sourceId: 'two_pair',
        chipsDelta: 40,
        multDelta: 3,
        xMult: 1,
        chipsAfter: 40,
        multAfter: 3,
      },
      {
        label: '并蒂',
        sourceType: 'fusion',
        sourceId: fusionType,
        chipsDelta: 0,
        multDelta: 0,
        xMult: 1.8,
        chipsAfter: 120,
        multAfter: 12,
      },
    ],
  };
}

describe('Six Dual-Element Fusion Visual & Acoustic Signatures', () => {
  it('renders bespoke zero-earcut §7-safe overlays for all 6 fusions (including thunder_shadow hops & quality scaling)', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        fxGraphics: {
          ops: Record<string, number>;
          strokeColors: number[];
          fillColors: number[];
        };
      };
      const sim = new CombatSim({ seed: 'fusion-vfx-v1', night: 3, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const renderFx = (fx: SpellVisualEffect | null, quality: 'high' | 'low' = 'high') => {
        renderer.setGraphicsQuality(quality);
        renderer.render(
          {
            ...baseSnap,
            enemies: [],
            hazards: [],
            projectiles: [],
            spellEffects: fx ? [fx] : [],
          },
          1 / 60,
          [],
          null,
        );
        return {
          ops: { ...internal.fxGraphics.ops },
          strokeColors: [...internal.fxGraphics.strokeColors],
          fillColors: [...internal.fxGraphics.fillColors],
        };
      };

      const pureThunder = renderFx(makeFusionEffect(null, 1), 'high');

      // Overlay-exclusive tokens (none emitted by base element renderers!)
      const assertOverlayExclusive: Record<
        FusionType,
        (res: { strokeColors: number[]; fillColors: number[] }) => void
      > = {
        ember_frost: (res) => {
          expect(res.strokeColors).toContain(0x5293a0);
          expect(res.fillColors).toContain(0xf5f1e6);
        },
        ember_thunder: (res) => {
          expect(res.strokeColors).toContain(PALETTE.lanternWarm);
        },
        ember_shadow: (res) => {
          expect(res.strokeColors).toContain(PALETTE.lanternWarm);
          expect(res.fillColors).toContain(0x21152c);
          expect(res.fillColors).toContain(0xd8b8ff);
        },
        frost_thunder: (res) => {
          expect(res.fillColors).toContain(0xdff6ff);
        },
        frost_shadow: (res) => {
          expect(res.strokeColors).toContain(0x1f6e78);
        },
        thunder_shadow: (res) => {
          expect(res.strokeColors).toContain(0xd8b8ff);
        },
      };

      for (const ft of ALL_FUSIONS) {
        const hi = renderFx(makeFusionEffect(ft, 10), 'high');
        const lo = renderFx(makeFusionEffect(ft, 10), 'low');

        // Strictly zero earcut primitives on both high and low quality
        for (const res of [hi, lo]) {
          expect(res.ops.arc).toBe(0);
          expect(res.ops.fillCircle).toBe(0);
          expect(res.ops.strokeCircle).toBe(0);
          expect(res.ops.fillPath).toBe(0);
          // Strictly §7 danger-red free on all strokes
          expect(res.strokeColors).not.toContain(0xc8412d);
          expect(res.strokeColors).not.toContain(0xd96b27);
        }

        // Non-vacuous overlay-exclusive visual tokens present on high quality
        assertOverlayExclusive[ft](hi);

        // Quality scaling: low quality draws strictly fewer primitives than high quality
        const sumOps = (ops: Record<string, number>) =>
          ops.fillTriangle + ops.lineBetween + ops.strokePath;
        expect(sumOps(lo.ops)).toBeLessThan(sumOps(hi.ops));
      }

      // Non-vacuous fix verification: thunder_shadow now draws shadow + eclipse bursts at chain hops (vs pure thunder polyline)
      const darkThunder = renderFx(makeFusionEffect('thunder_shadow', 1), 'high');
      expect(darkThunder.ops.fillTriangle).toBeGreaterThan(pureThunder.ops.fillTriangle);
      expect(darkThunder.ops.strokePath).toBeGreaterThan(pureThunder.ops.strokePath);
      expect(darkThunder.ops.lineBetween).toBeGreaterThan(pureThunder.ops.lineBetween);

      // Runtime malformed & prototype-chain fusionType values never throw
      expect(() =>
        renderFx(makeFusionEffect('bogus_fusion' as unknown as FusionType, 99), 'high'),
      ).not.toThrow();
      expect(() =>
        renderFx(makeFusionEffect('toString' as unknown as FusionType, 100), 'high'),
      ).not.toThrow();
    } finally {
      renderer.destroy();
    }
  });

  it('emits 6 distinct D-pentatonic fusion acoustic stamps via playScoreBurst & playSpellCast, with safe null-noise fallback', () => {
    const prevCtor = (globalThis as { AudioContext?: unknown }).AudioContext;
    const mock = createMockAudioContext();
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockAudioCtor() {
      return mock.ctx;
    };

    const audio = new SynthAudio();
    try {
      audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1, bgmEnabled: false });
      audio.unlock();

      // Baseline generic fusion (no fusionType) keeps twin-lotus 882 + 1174.66 bells
      mock.clearLogs();
      audio.playScoreBurst(1440, true, {
        handType: 'two_pair',
        primaryElement: 'ember',
        synergyLevel: 2,
      });
      const genericOscCount = mock.oscLogs.length;
      expect(mock.oscLogs.some((o) => o.freqs.includes(882))).toBe(true);
      expect(mock.oscLogs.some((o) => o.freqs.includes(1174.66))).toBe(true);

      const expectedSignatureCheck: Record<FusionType, (logs: MockOscLog[], noise: number) => void> = {
        ember_frost: (logs, noise) => {
          expect(logs.some((o) => o.type === 'sine' && o.freqs.includes(659.25) && o.freqs.includes(293.66))).toBe(true);
          expect(noise).toBeGreaterThanOrEqual(1);
        },
        ember_thunder: (logs) => {
          expect(logs.some((o) => o.type === 'square' && o.freqs.includes(1318.51) && o.freqs.includes(587.33))).toBe(true);
          expect(logs.some((o) => o.type === 'sawtooth' && o.freqs.includes(146.83) && o.freqs.includes(73.42))).toBe(true);
        },
        ember_shadow: (logs, noise) => {
          expect(logs.some((o) => o.type === 'sine' && o.freqs.includes(446.5))).toBe(true);
          expect(noise).toBeGreaterThanOrEqual(1);
        },
        frost_thunder: (logs) => {
          expect(logs.some((o) => o.type === 'triangle' && o.freqs.includes(1479.98))).toBe(true);
          expect(logs.some((o) => o.type === 'triangle' && o.freqs.includes(1760.0))).toBe(true);
          expect(logs.some((o) => o.type === 'triangle' && o.freqs.includes(2349.32))).toBe(true);
        },
        frost_shadow: (logs) => {
          expect(logs.some((o) => o.type === 'sine' && o.freqs.includes(739.99))).toBe(true);
          expect(logs.some((o) => o.type === 'triangle' && o.freqs.includes(246.94) && o.freqs.includes(146.83))).toBe(true);
        },
        thunder_shadow: (logs) => {
          expect(logs.some((o) => o.type === 'sine' && o.freqs.includes(110.0) && o.freqs.includes(55.0))).toBe(true);
          expect(logs.some((o) => o.type === 'triangle' && o.freqs.includes(1479.98) && o.freqs.includes(739.99))).toBe(true);
        },
      };

      let t = 5.0;
      for (const ft of ALL_FUSIONS) {
        t += 1.5;
        mock.setTime(t);
        mock.clearLogs();
        audio.playScoreBurst(1440, true, {
          handType: 'two_pair',
          primaryElement: 'ember',
          fusionType: ft,
          synergyLevel: 2,
        });
        expect(mock.oscLogs.length).toBeGreaterThan(genericOscCount);
        expect(mock.oscLogs.some((o) => o.freqs.includes(882))).toBe(true);
        expect(mock.oscLogs.some((o) => o.freqs.includes(1174.66))).toBe(true);
        expectedSignatureCheck[ft](mock.oscLogs, mock.noiseStarts);

        // Node lifecycle & finite positive ramp invariants
        expect(mock.noiseStarts).toBe(mock.noiseStops);
        for (const n of mock.noiseLogs) {
          expect(Number.isFinite(n.startWhen) && Number.isFinite(n.stopWhen)).toBe(true);
          expect(n.startWhen).toBeLessThan(n.stopWhen);
        }
        for (const o of mock.oscLogs) {
          expect(o.starts).toBe(1);
          expect(o.stops).toBe(1);
          expect(Number.isFinite(o.startWhen) && Number.isFinite(o.stopWhen)).toBe(true);
          expect(o.startWhen).toBeLessThan(o.stopWhen);
        }
        for (const v of mock.expValues) {
          expect(Number.isFinite(v) && v > 0).toBe(true);
        }
        for (const tm of mock.allTimes) {
          expect(Number.isFinite(tm) && tm >= 0).toBe(true);
        }
      }

      // Direct playSpellCast() automatically forwards breakdown.fusionType
      t += 1.5;
      mock.setTime(t);
      mock.clearLogs();
      audio.playSpellCast(makeFusionBreakdown('frost_thunder'));
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(2349.32))).toBe(true);

      // Safe null noiseBuffer fallback for noise-using fusions (ember_frost & ember_shadow)
      (audio as unknown as { noiseBuffer: AudioBuffer | null }).noiseBuffer = null;
      for (const ft of ['ember_frost', 'ember_shadow'] as const) {
        t += 1.5;
        mock.setTime(t);
        mock.clearLogs();
        expect(() =>
          audio.playScoreBurst(1440, true, {
            handType: 'two_pair',
            primaryElement: 'ember',
            fusionType: ft,
            synergyLevel: 2,
          }),
        ).not.toThrow();
        expect(mock.noiseStarts).toBe(0);
        expect(mock.oscLogs.length).toBeGreaterThan(genericOscCount);
      }
    } finally {
      audio.destroy();
      (globalThis as { AudioContext?: unknown }).AudioContext = prevCtor;
    }
  });
});
