import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type EnemyEntity,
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
      isTinted: false,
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
      setTint() { obj.isTinted = true; return obj; },
      setTintFill() { obj.isTinted = true; return obj; },
      clearTint() { obj.isTinted = false; return obj; },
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

function createMockAudioContext() {
  let currentTime = 3.0;
  const oscLogs: MockOscLog[] = [];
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
    get currentTime() { return currentTime; },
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
    expValues,
    allTimes,
    clearLogs() {
      oscLogs.length = 0;
      expValues.length = 0;
      allTimes.length = 0;
    },
  };
}

function makeEnemy(id: number, overrides: Partial<EnemyEntity> = {}): EnemyEntity {
  return {
    id,
    kind: 'ink_spirit',
    x: 800,
    y: 520,
    vx: 0,
    vy: 0,
    knockVx: 0,
    knockVy: 0,
    radius: 18,
    hp: 100,
    maxHp: 100,
    speed: 65,
    contactDamage: 8,
    elite: false,
    affixes: [],
    hitFlashTimer: 0,
    slowTimer: 0,
    slowFactor: 1,
    frozenTimer: 0,
    burnTimer: 0,
    burnDps: 0,
    burnTickAccum: 0,
    contagiousBurn: false,
    wobblePhase: 0,
    inkMin: 1,
    inkMax: 2,
    attackCooldown: 0,
    facingAngle: 0,
    aiState: 'chase',
    aiTimer: 0,
    telegraphRadius: 0,
    chargeDirX: 0,
    chargeDirY: 0,
    hasteTimer: 0,
    isSplitChild: false,
    reflectHitCount: 0,
    reflectCooldown: 0,
    ...overrides,
  };
}

describe('Elemental Status Readability & Audio Feedback (Chill / Freeze / Burn / Contagious Nether-Ember)', () => {
  it('renders distinct zero-earcut, zero-fillTriangle, §7-safe overlays for chilled, frozen, coexisting burn+freeze, and contagious burn', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hpBarGraphics: {
          ops: Record<string, number>;
          strokeColors: number[];
          fillColors: number[];
        };
      };
      const sim = new CombatSim({ seed: 'status-vfx-v1', night: 3, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const player = { ...baseSnap.player, x: 800, y: 600 };

      const renderEnemies = (enemies: EnemyEntity[], quality: 'high' | 'low' = 'high') => {
        renderer.setGraphicsQuality(quality);
        renderer.render(
          { ...baseSnap, player, enemies, hazards: [], projectiles: [], spellEffects: [] },
          1 / 60,
          [],
          null,
        );
        return {
          ops: { ...internal.hpBarGraphics.ops },
          strokeColors: [...internal.hpBarGraphics.strokeColors],
          fillColors: [...internal.hpBarGraphics.fillColors],
        };
      };

      // 1) Baseline healthy un-afflicted enemy -> 0 overlays
      const base = renderEnemies([makeEnemy(1)], 'high');
      expect(base.ops.strokePath).toBe(0);
      expect(base.ops.lineBetween).toBe(0);
      expect(base.ops.fillRect).toBe(0);

      // 2) Frozen enemy -> frost diamond (+1 strokePath) + 4 crystal corner glints (+4 fillRect on high, +0 on low)
      const frozenHi = renderEnemies([makeEnemy(2, { frozenTimer: 1.5 })], 'high');
      expect(frozenHi.ops.strokePath).toBe(1);
      expect(frozenHi.ops.fillRect).toBe(4);
      expect(frozenHi.fillColors).toContain(0xdff6ff);
      expect(frozenHi.ops.fillTriangle + frozenHi.ops.arc + frozenHi.ops.fillCircle + frozenHi.ops.strokeCircle).toBe(0);

      const frozenLo = renderEnemies([makeEnemy(2, { frozenTimer: 1.5 })], 'low');
      expect(frozenLo.ops.strokePath).toBe(1);
      expect(frozenLo.ops.fillRect).toBe(0);

      // 3) Chilled / slowed enemy -> twin frost-rime chevrons (+2 lineBetween) + frost speck (+1 fillRect on high, +0 on low)
      const chilledHi = renderEnemies([makeEnemy(3, { slowTimer: 2.0, slowFactor: 0.6 })], 'high');
      expect(chilledHi.ops.lineBetween).toBe(2);
      expect(chilledHi.ops.fillRect).toBe(1);
      expect(chilledHi.strokeColors).toContain(ELEMENT_COLORS.frost);
      expect(chilledHi.fillColors).toContain(0xb8e6f2);
      expect(chilledHi.ops.fillTriangle + chilledHi.ops.arc).toBe(0);

      const chilledLo = renderEnemies([makeEnemy(3, { slowTimer: 2.0, slowFactor: 0.6 })], 'low');
      expect(chilledLo.ops.lineBetween).toBe(2);
      expect(chilledLo.ops.fillRect).toBe(0);

      // Low quality with >= 60 enemies skips chill chevrons completely to safeguard swarm budget
      const swarmChilled = Array.from({ length: 65 }, (_, idx) =>
        makeEnemy(100 + idx, {
          x: 650 + (idx % 10) * 30,
          y: 450 + Math.floor(idx / 10) * 30,
          slowTimer: 2.0,
          slowFactor: 0.6,
        }),
      );
      const swarmLo = renderEnemies(swarmChilled, 'low');
      expect(swarmLo.ops.lineBetween).toBe(0);

      // 4) Coexistence: Frozen + Burning renders BOTH frost crystal (1 strokePath + 4 glints) AND 2 burn sparks (total 6 fillRect)
      const frozenBurn = renderEnemies(
        [makeEnemy(4, { frozenTimer: 1.5, burnTimer: 2.0, contagiousBurn: false })],
        'high',
      );
      expect(frozenBurn.ops.strokePath).toBe(1);
      expect(frozenBurn.ops.fillRect).toBe(6);
      expect(frozenBurn.fillColors).toContain(0xdff6ff);
      expect(frozenBurn.fillColors).toContain(PALETTE.lanternWarm);
      expect(frozenBurn.strokeColors).not.toContain(0xc8412d);

      // 5) Contagious Nether-Ember burn -> violet ghost-fire sparks (0xd8b8ff, 0x7d4fb2) + violet crescent arc (+1 strokePath on high, 0 arc on low)
      const contagiousHi = renderEnemies(
        [makeEnemy(5, { burnTimer: 2.0, contagiousBurn: true })],
        'high',
      );
      expect(contagiousHi.ops.strokePath).toBe(1);
      expect(contagiousHi.strokeColors).toContain(ELEMENT_COLORS.shadow);
      expect(contagiousHi.fillColors).toContain(0xd8b8ff);
      expect(contagiousHi.fillColors).toContain(0x7d4fb2);
      expect(contagiousHi.ops.fillTriangle + contagiousHi.ops.arc).toBe(0);
      expect(contagiousHi.strokeColors).not.toContain(0xc8412d);

      const contagiousLo = renderEnemies(
        [makeEnemy(5, { burnTimer: 2.0, contagiousBurn: true })],
        'low',
      );
      expect(contagiousLo.ops.strokePath).toBe(0);
      expect(contagiousLo.ops.fillRect).toBe(1);

      // Mixed-burn non-starvation: 18 ordinary burning enemies before 1 contagious foe still renders the contagious arc
      const mixedBurnFoes: EnemyEntity[] = [
        ...Array.from({ length: 18 }, (_, idx) =>
          makeEnemy(200 + idx, {
            x: 700 + (idx % 6) * 35,
            y: 480 + Math.floor(idx / 6) * 35,
            burnTimer: 2.0,
            contagiousBurn: false,
          }),
        ),
        makeEnemy(299, { x: 800, y: 610, burnTimer: 2.0, contagiousBurn: true }),
      ];
      const mixedHi = renderEnemies(mixedBurnFoes, 'high');
      expect(mixedHi.ops.strokePath).toBe(1);
      expect(mixedHi.strokeColors).toContain(ELEMENT_COLORS.shadow);
    } finally {
      renderer.destroy();
    }
  });

  it('triggers edge-detected, rate-limited frost freeze snap & contagious burn whisper in SynthAudio with non-vacuous resetTransient()', () => {
    const prevCtor = (globalThis as { AudioContext?: unknown }).AudioContext;
    const mock = createMockAudioContext();
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockAudioCtor() {
      return mock.ctx;
    };

    const audio = new SynthAudio();
    try {
      audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1, bgmEnabled: false });
      audio.unlock();

      // Silent outside combat, on empty list, on dead foes, and on ordinary burn / slow
      audio.handleElementalStatusFeedback([makeEnemy(1, { frozenTimer: 1.5 })], 'shop');
      audio.handleElementalStatusFeedback([], 'combat');
      audio.handleElementalStatusFeedback([makeEnemy(2, { hp: 0, frozenTimer: 1.5, contagiousBurn: true, burnTimer: 2 })], 'combat');
      audio.handleElementalStatusFeedback([makeEnemy(3, { slowTimer: 2, burnTimer: 2, contagiousBurn: false })], 'combat');
      expect(mock.oscLogs.length).toBe(0);

      // 1) Newly frozen enemy triggers crystalline freeze snap (triangle 1760->1174.66 + sine 2349.32)
      const frozenEnemy = makeEnemy(10, { frozenTimer: 1.5 });
      audio.handleElementalStatusFeedback([frozenEnemy], 'combat');
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(1760) && o.freqs.includes(1174.66))).toBe(true);
      expect(mock.oscLogs.some((o) => o.type === 'sine' && o.freqs.includes(2349.32))).toBe(true);
      for (const o of mock.oscLogs) {
        expect(o.starts).toBe(1);
        expect(o.stops).toBe(1);
        expect(o.startWhen).toBeLessThan(o.stopWhen);
      }

      // Repeated frame while still frozen stays silent
      mock.clearLogs();
      mock.setTime(3.5);
      audio.handleElementalStatusFeedback([frozenEnemy], 'combat');
      expect(mock.oscLogs.length).toBe(0);

      // Thaw then re-freeze re-arms cleanly
      audio.handleElementalStatusFeedback([makeEnemy(10, { frozenTimer: 0 })], 'combat');
      mock.setTime(4.0);
      audio.handleElementalStatusFeedback([frozenEnemy], 'combat');
      expect(mock.oscLogs.length).toBe(2);

      // 2) Newly contagious-burning enemy triggers ghost-fire whisper (sine 587.33 + 593.0 detuned pair)
      mock.clearLogs();
      mock.setTime(4.5);
      const contagiousEnemy = makeEnemy(20, { burnTimer: 2.5, contagiousBurn: true });
      audio.handleElementalStatusFeedback([contagiousEnemy], 'combat');
      expect(mock.oscLogs.length).toBe(2);
      expect(mock.oscLogs.some((o) => o.type === 'sine' && o.freqs.includes(587.33) && o.freqs.includes(440))).toBe(true);
      expect(mock.oscLogs.some((o) => o.type === 'sine' && o.freqs.includes(593) && o.freqs.includes(444.5))).toBe(true);

      // Rate-limit guards suppress rapid direct re-calls (< 0.20s freeze / < 0.24s contagious)
      mock.clearLogs();
      mock.setTime(4.55);
      audio.playContagiousBurnIgnite(2);
      expect(mock.oscLogs.length).toBe(0);

      mock.setTime(5.0);
      audio.playFrostFreezeSnap(1);
      expect(mock.oscLogs.length).toBe(2);
      mock.clearLogs();
      mock.setTime(5.1);
      audio.playFrostFreezeSnap(1);
      expect(mock.oscLogs.length).toBe(0);

      // Non-vacuous resetTransient(): clears seen sets & rate-limit timestamps so same enemy re-triggers immediately
      audio.resetTransient();
      audio.handleElementalStatusFeedback([contagiousEnemy], 'combat');
      expect(mock.oscLogs.length).toBe(2);

      // Invalid time / NaN count safety for both cues
      mock.clearLogs();
      mock.setTime(Number.NaN);
      audio.playFrostFreezeSnap(Number.NaN);
      audio.playContagiousBurnIgnite(Number.NaN);
      expect(mock.oscLogs.length).toBe(0);

      mock.setTime(6.0);
      audio.playFrostFreezeSnap(Number.NaN);
      audio.playContagiousBurnIgnite(Number.NaN);
      expect(mock.oscLogs.length).toBe(4);
      for (const o of mock.oscLogs) {
        expect(o.starts).toBe(1);
        expect(o.stops).toBe(1);
        expect(o.startWhen).toBeLessThan(o.stopWhen);
      }
      for (const v of mock.expValues) {
        expect(Number.isFinite(v) && v > 0).toBe(true);
      }
      for (const tm of mock.allTimes) {
        expect(Number.isFinite(tm) && tm >= 0).toBe(true);
      }
    } finally {
      audio.destroy();
      (globalThis as { AudioContext?: unknown }).AudioContext = prevCtor;
    }
  });
});
