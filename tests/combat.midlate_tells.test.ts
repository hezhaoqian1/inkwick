import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  INKSTONE_SLAM_TELEGRAPH_SEC,
  LANTERN_GHOST_FUSE_SEC,
  PAPER_KITE_ELITE_MIN_NIGHT,
  PAPER_KITE_ELITE_SPREAD_RAD,
  PAPER_KITE_TELEGRAPH_SEC,
  SHADOW_UMBRELLA_SHIELD_HALF_RAD,
  WATCHMAN_GONG_TELEGRAPH_SEC,
  type EnemyEntity,
} from '../src/sim/combat';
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
    const strokeColors: number[] = [];
    const g = {
      ops,
      strokeColors,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        strokeColors.length = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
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
      style: { color: '', stroke: '', strokeThickness: 0 },
      updateText() { return obj; },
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
    radius: 20,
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
    chargeDirX: 1,
    chargeDirY: 0,
    hasteTimer: 0,
    isSplitChild: false,
    reflectHitCount: 0,
    reflectCooldown: 0,
    ...overrides,
  };
}

describe('Mid/Late Five Tactical Enemy Visual & Audio Tells', () => {
  it('exports single-source constants and renders zero-earcut golem seismic cracks, N4+ elite kite 3-way rays, and crow dive wakes', () => {
    expect(LANTERN_GHOST_FUSE_SEC).toBe(0.75);
    expect(INKSTONE_SLAM_TELEGRAPH_SEC).toBe(0.85);
    expect(PAPER_KITE_TELEGRAPH_SEC).toBe(0.45);
    expect(PAPER_KITE_ELITE_MIN_NIGHT).toBe(4);
    expect(PAPER_KITE_ELITE_SPREAD_RAD).toBe(0.24);

    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number> };
      };
      const sim = new CombatSim({ seed: 'midlate-vfx-v1', night: 6, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const player = { ...baseSnap.player, x: 800, y: 600 };

      const renderEnemy = (e: EnemyEntity, night = 6, quality: 'high' | 'low' = 'high') => {
        renderer.setGraphicsQuality(quality);
        renderer.render(
          { ...baseSnap, night, player, enemies: [e], hazards: [], projectiles: [], spellEffects: [] },
          1 / 60,
          [],
          null,
        );
        return { ...internal.hazardGraphics.ops };
      };

      // 1) Inkstone Golem slam windup: +4 radial seismic cracks on high, 0 on low, zero earcut
      const golem = makeEnemy(1, {
        kind: 'inkstone_golem',
        radius: 28,
        aiState: 'telegraph',
        aiTimer: 0.4,
        telegraphRadius: 135,
      });
      const golemHi = renderEnemy(golem, 6, 'high');
      const golemLo = renderEnemy(golem, 6, 'low');
      expect(golemHi.lineBetween).toBe(4);
      expect(golemLo.lineBetween).toBe(0);
      expect(golemHi.arc + golemHi.fillCircle + golemHi.strokeCircle).toBe(0);

      // 2) Paper Kite aim telegraph: 1 ray on normal/N3, 3 fan rays on N4+ elite (even on low!)
      const kiteNormal = makeEnemy(2, {
        kind: 'paper_kite',
        aiState: 'telegraph',
        aiTimer: 0.2,
      });
      const kiteElite = makeEnemy(3, {
        kind: 'paper_kite',
        elite: true,
        aiState: 'telegraph',
        aiTimer: 0.2,
      });
      expect(renderEnemy(kiteNormal, 6, 'high').lineBetween).toBe(1);
      expect(renderEnemy(kiteNormal, 6, 'low').lineBetween).toBe(0);
      expect(renderEnemy(kiteElite, 3, 'high').lineBetween).toBe(1);
      const kiteEliteN4Hi = renderEnemy(kiteElite, 4, 'high');
      const kiteEliteN4Lo = renderEnemy(kiteElite, 4, 'low');
      expect(kiteEliteN4Hi.lineBetween).toBe(3);
      expect(kiteEliteN4Lo.lineBetween).toBe(3);
      expect(kiteEliteN4Hi.arc + kiteEliteN4Hi.fillCircle + kiteEliteN4Hi.strokeCircle).toBe(0);

      // 3) Crow Flock dive charge: +3 slipstream wind streaks on high, 0 on low, zero earcut
      const crowCharge = makeEnemy(4, {
        kind: 'crow_flock',
        aiState: 'charge',
        aiTimer: 0.5,
      });
      const crowHi = renderEnemy(crowCharge, 6, 'high');
      const crowLo = renderEnemy(crowCharge, 6, 'low');
      expect(crowHi.lineBetween).toBe(3);
      expect(crowLo.lineBetween).toBe(0);
      expect(crowHi.arc + crowHi.fillCircle + crowHi.strokeCircle).toBe(0);
    } finally {
      renderer.destroy();
    }
  });

  it('triggers edge-detected, rate-limited audio tells for all 5 mid/late tactical foes with null-noise fallback & resetTransient()', () => {
    const prevCtor = (globalThis as { AudioContext?: unknown }).AudioContext;
    const mock = createMockAudioContext();
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockAudioCtor() {
      return mock.ctx;
    };

    const audio = new SynthAudio();
    try {
      audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1, bgmEnabled: false });
      audio.unlock();

      const assertLifecycle = () => {
        expect(mock.noiseStarts).toBe(mock.noiseStops);
        for (const n of mock.noiseLogs) {
          expect(Number.isFinite(n.startWhen) && Number.isFinite(n.stopWhen)).toBe(true);
          expect(n.startWhen).toBeLessThan(n.stopWhen);
        }
        for (const o of mock.oscLogs) {
          expect(o.starts).toBe(1);
          expect(o.stops).toBe(1);
          expect(o.startWhen).toBeLessThan(o.stopWhen);
        }
        for (const v of mock.expValues) expect(Number.isFinite(v) && v > 0).toBe(true);
        for (const tm of mock.allTimes) expect(Number.isFinite(tm) && tm >= 0).toBe(true);
      };

      // Silent outside combat or on dead enemies
      audio.handleMidLateEnemyTells([], [makeEnemy(1, { kind: 'lantern_ghost', aiState: 'fuse' })], 'shop', 6);
      audio.handleMidLateEnemyTells([], [makeEnemy(2, { kind: 'lantern_ghost', hp: 0, aiState: 'fuse' })], 'combat', 6);
      expect(mock.oscLogs.length).toBe(0);

      // 1) Lantern Ghost fuse ignition (440 -> 880 triangle + highpass sizzle)
      const ghost = makeEnemy(10, { kind: 'lantern_ghost', aiState: 'fuse' });
      audio.handleMidLateEnemyTells([], [ghost], 'combat', 6);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(440) && o.freqs.includes(880))).toBe(true);
      expect(mock.noiseStarts).toBe(1);
      assertLifecycle();
      // Steady fuse stays silent
      mock.clearLogs();
      mock.setTime(4.5);
      audio.handleMidLateEnemyTells([], [ghost], 'combat', 6);
      expect(mock.oscLogs.length).toBe(0);

      // 2) Crow Flock dive charge (739.99 -> 440 triangle + bandpass whoosh)
      mock.clearLogs();
      mock.setTime(5.0);
      const crow = makeEnemy(20, { kind: 'crow_flock', aiState: 'charge' });
      audio.handleMidLateEnemyTells([], [crow], 'combat', 6);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(739.99) && o.freqs.includes(440))).toBe(true);
      expect(mock.noiseStarts).toBe(1);
      assertLifecycle();

      // 3) Inkstone Golem slam windup (110 -> 146.83 sine heave)
      mock.clearLogs();
      mock.setTime(5.5);
      const golem = makeEnemy(30, { kind: 'inkstone_golem', aiState: 'telegraph' });
      audio.handleMidLateEnemyTells([], [golem], 'combat', 6);
      expect(mock.oscLogs.some((o) => o.type === 'sine' && o.freqs.includes(110) && o.freqs.includes(146.83))).toBe(true);
      assertLifecycle();

      // 4) Paper Kite aim-lock: 880Hz normal vs 987.77Hz N4+ elite fan
      mock.clearLogs();
      mock.setTime(6.0);
      audio.handleMidLateEnemyTells([], [makeEnemy(40, { kind: 'paper_kite', aiState: 'telegraph' })], 'combat', 6);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(587.33) && o.freqs.includes(880))).toBe(true);
      assertLifecycle();

      mock.clearLogs();
      mock.setTime(6.5);
      audio.handleMidLateEnemyTells([], [makeEnemy(41, { kind: 'paper_kite', elite: true, aiState: 'telegraph' })], 'combat', 4);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(587.33) && o.freqs.includes(987.77))).toBe(true);
      assertLifecycle();

      // 5) Talisman Doll paper-rip split on kill (tracks non-split, non-splitting-affix dolls ONLY)
      mock.clearLogs();
      mock.setTime(7.0);
      const doll = makeEnemy(50, { kind: 'talisman_doll', isSplitChild: false, affixes: [] });
      const childDoll = makeEnemy(51, { kind: 'talisman_doll', isSplitChild: true, affixes: [] });
      const affixDoll = makeEnemy(52, { kind: 'talisman_doll', elite: true, isSplitChild: false, affixes: ['splitting'] });
      audio.handleMidLateEnemyTells([], [doll, childDoll, affixDoll], 'combat', 6);
      expect(mock.oscLogs.length).toBe(0);

      // Killing split child or splitting-affix elite does NOT double-fire playTalismanDollSplit
      const skipKills: SimEvent[] = [
        { type: 'enemy_killed', tick: 100, enemyId: 51, kind: 'talisman_doll', x: 800, y: 500, elite: false },
        { type: 'enemy_killed', tick: 100, enemyId: 52, kind: 'talisman_doll', x: 800, y: 500, elite: true },
      ];
      audio.handleMidLateEnemyTells(skipKills, [doll], 'combat', 6);
      expect(mock.oscLogs.length).toBe(0);

      // Killing tracked parent talisman_doll triggers dual clack (659.25 + 739.99) + paper rip noise
      const parentKill: SimEvent[] = [
        { type: 'enemy_killed', tick: 101, enemyId: 50, kind: 'talisman_doll', x: 800, y: 500, elite: false },
      ];
      audio.handleMidLateEnemyTells(parentKill, [], 'combat', 6);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(659.25))).toBe(true);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(739.99))).toBe(true);
      expect(mock.noiseStarts).toBe(1);
      assertLifecycle();

      // Rate-limit guard + non-vacuous resetTransient()
      mock.clearLogs();
      mock.setTime(7.05);
      audio.playTalismanDollSplit();
      expect(mock.oscLogs.length).toBe(0);
      audio.resetTransient();
      audio.handleMidLateEnemyTells([], [ghost], 'combat', 6);
      expect(mock.oscLogs.length).toBe(1);

      // Safe null noiseBuffer fallback + NaN currentTime guard
      (audio as unknown as { noiseBuffer: AudioBuffer | null }).noiseBuffer = null;
      mock.clearLogs();
      mock.setTime(Number.NaN);
      audio.playLanternGhostFuse();
      audio.playCrowDiveWhoosh();
      audio.playInkstoneWindup();
      audio.playPaperKiteDraw(true);
      audio.playTalismanDollSplit();
      expect(mock.oscLogs.length).toBe(0);

      mock.setTime(9.0);
      audio.playLanternGhostFuse();
      audio.playCrowDiveWhoosh();
      audio.playTalismanDollSplit();
      expect(mock.noiseStarts).toBe(0);
      expect(mock.oscLogs.length).toBe(4); // 1 fuse + 1 crow + 2 doll clacks
      assertLifecycle();
    } finally {
      audio.destroy();
      (globalThis as { AudioContext?: unknown }).AudioContext = prevCtor;
    }
  });

  it('completes 10/10 roster tells: shadow_umbrella frontal block flare/thump & armor-break split shield + night_watchman 240px boundary & mallet windup', () => {
    expect(SHADOW_UMBRELLA_SHIELD_HALF_RAD).toBeCloseTo((65 * Math.PI) / 180, 6);
    expect(WATCHMAN_GONG_TELEGRAPH_SEC).toBe(0.35);

    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        hazardGraphics: { ops: Record<string, number>; strokeColors: number[] };
      };
      const sim = new CombatSim({ seed: 'umbrella-watchman-v1', night: 8, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const playerFront = { ...baseSnap.player, x: 700, y: 520 };
      const playerBehind = { ...baseSnap.player, x: 900, y: 520 };

      // Umbrella at (800, 520) facing left (PI) -> playerFront at (700, 520) is dead-center inside 130° shield!
      const intactUmbrella = makeEnemy(60, {
        kind: 'shadow_umbrella',
        x: 800,
        y: 520,
        facingAngle: Math.PI,
      });

      const renderScene = (
        enemies: EnemyEntity[],
        player = playerFront,
        quality: 'high' | 'low' = 'high',
        dt = 1 / 60,
      ) => {
        renderer.setGraphicsQuality(quality);
        renderer.render(
          { ...baseSnap, night: 8, player, enemies, hazards: [], projectiles: [], spellEffects: [] },
          dt,
          [],
          null,
        );
        return {
          ops: { ...internal.hazardGraphics.ops },
          strokeColors: [...internal.hazardGraphics.strokeColors],
        };
      };

      // 1) Baseline intact umbrella (populates umbrellaFacingById): 2 arcs on high, 0 earcut
      const baseUmbrella = renderScene([intactUmbrella], playerFront, 'high');
      expect(baseUmbrella.ops.strokePath).toBe(2);
      expect(baseUmbrella.ops.arc + baseUmbrella.ops.fillCircle + baseUmbrella.ops.strokeCircle).toBe(0);

      // 2) Frontal non-spell non-dot damage triggers bronze/ivory deflection flare (+3 arcs on high, +1 on low)
      const frontalHit: SimEvent[] = [
        { type: 'damage_dealt', tick: 10, enemyId: 60, x: 800, y: 520, amount: 4, crit: false },
      ];
      renderer.onSimEvents(frontalHit, null);
      const flareHi = renderScene([intactUmbrella], playerFront, 'high');
      expect(flareHi.ops.strokePath).toBe(5);
      expect(flareHi.strokeColors).toContain(0xc98a22);
      expect(flareHi.strokeColors).toContain(0xfff3d6);
      expect(flareHi.strokeColors).toContain(0xb07218);
      expect(flareHi.ops.arc).toBe(0);

      const flareLo = renderScene([intactUmbrella], playerFront, 'low');
      expect(flareLo.ops.strokePath).toBe(2); // 1 base ink arc + 1 bronze flare arc

      // Decays cleanly after > 0.22s via syncPlayer() timer pruning (render clamps per-frame dt <= 0.05s)
      for (let f = 0; f < 5; f++) {
        renderScene([intactUmbrella], playerFront, 'high', 0.05);
      }
      expect(internal.hazardGraphics.ops.strokePath).toBe(2);

      // Re-triggered flare also clears immediately on resetTransientVfx()
      renderer.onSimEvents(frontalHit, null);
      renderer.resetTransientVfx(playerFront.x, playerFront.y);
      renderScene([intactUmbrella], playerFront, 'high'); // re-seed facing map
      expect(internal.hazardGraphics.ops.strokePath).toBe(2);

      // Spell / DoT / backstab hits do NOT trigger frontal block flare
      renderer.onSimEvents(
        [
          { type: 'damage_dealt', tick: 11, enemyId: 60, x: 800, y: 520, amount: 40, crit: false, isSpell: true },
          { type: 'damage_dealt', tick: 11, enemyId: 60, x: 800, y: 520, amount: 6, crit: false, isDot: true },
        ],
        null,
      );
      expect(renderScene([intactUmbrella], playerFront, 'high').ops.strokePath).toBe(2);

      renderScene([intactUmbrella], playerBehind, 'high');
      renderer.onSimEvents(frontalHit, null);
      expect(renderScene([intactUmbrella], playerBehind, 'high').ops.strokePath).toBe(2);

      // 3) Armor-broken umbrella renders fractured antique-gold split arcs (0xe38b3c) & does NOT flare
      const brokenUmbrella = makeEnemy(61, {
        kind: 'shadow_umbrella',
        x: 800,
        y: 520,
        facingAngle: Math.PI,
        armorBreakTimer: 3.0,
      });
      const brokenRes = renderScene([brokenUmbrella], playerFront, 'high');
      expect(brokenRes.ops.strokePath).toBe(2);
      expect(brokenRes.strokeColors).toContain(0xe38b3c);
      renderer.onSimEvents(
        [{ type: 'damage_dealt', tick: 12, enemyId: 61, x: 800, y: 520, amount: 20, crit: false }],
        null,
      );
      expect(renderScene([brokenUmbrella], playerFront, 'high').ops.strokePath).toBe(2);

      // 4) Night Watchman telegraph: full 240px bronze outer boundary + 4 cardinal ticks on high (skipped on low), 0 earcut
      const watchman = makeEnemy(70, {
        kind: 'night_watchman',
        x: 800,
        y: 520,
        aiState: 'telegraph',
        aiTimer: 0.15,
        telegraphRadius: 240,
      });
      const wmHi = renderScene([watchman], playerFront, 'high');
      expect(wmHi.ops.strokePath).toBe(3); // passive ring + expanding pulse + outer 240px boundary
      expect(wmHi.ops.lineBetween).toBe(4); // 4 cardinal resonance ticks
      expect(wmHi.ops.arc + wmHi.ops.fillCircle + wmHi.ops.strokeCircle).toBe(0);

      const wmLo = renderScene([watchman], playerFront, 'low');
      expect(wmLo.ops.strokePath).toBe(2);
      expect(wmLo.ops.lineBetween).toBe(0);
    } finally {
      renderer.destroy();
    }

    // 5) SynthAudio: Shadow Umbrella frontal block thump & Night Watchman mallet windup
    const prevCtor = (globalThis as { AudioContext?: unknown }).AudioContext;
    const mock = createMockAudioContext();
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockAudioCtor() {
      return mock.ctx;
    };
    const audio = new SynthAudio();
    try {
      audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1, bgmEnabled: false });
      audio.unlock();

      const assertLifecycle = () => {
        expect(mock.noiseStarts).toBe(mock.noiseStops);
        for (const n of mock.noiseLogs) {
          expect(n.startWhen).toBeLessThan(n.stopWhen);
        }
        for (const o of mock.oscLogs) {
          expect(o.starts).toBe(1);
          expect(o.stops).toBe(1);
          expect(o.startWhen).toBeLessThan(o.stopWhen);
        }
        for (const v of mock.expValues) expect(Number.isFinite(v) && v > 0).toBe(true);
        for (const tm of mock.allTimes) expect(Number.isFinite(tm) && tm >= 0).toBe(true);
      };

      const sim = new CombatSim({ seed: 'audio-umb-wm', night: 8, startingWeapons: [] });
      const snap = sim.getSnapshot();
      const playerFront = { ...snap.player, x: 700, y: 520 };
      const playerBehind = { ...snap.player, x: 900, y: 520 };
      const intactUmbrella = makeEnemy(60, {
        kind: 'shadow_umbrella',
        x: 800,
        y: 520,
        facingAngle: Math.PI,
      });
      const hitEv: SimEvent[] = [
        { type: 'damage_dealt', tick: 20, enemyId: 60, x: 800, y: 520, amount: 4, crit: false },
      ];

      // Backstab / armor-broken / spell / DoT stay silent
      audio.handleMidLateEnemyTells(hitEv, [intactUmbrella], 'combat', 8, playerBehind);
      audio.handleMidLateEnemyTells(
        hitEv,
        [{ ...intactUmbrella, armorBreakTimer: 2.0 }],
        'combat',
        8,
        playerFront,
      );
      audio.handleMidLateEnemyTells(
        [{ ...hitEv[0], isSpell: true } as SimEvent],
        [intactUmbrella],
        'combat',
        8,
        playerFront,
      );
      audio.handleMidLateEnemyTells(
        [{ ...hitEv[0], isDot: true } as SimEvent],
        [intactUmbrella],
        'combat',
        8,
        playerFront,
      );
      expect(mock.oscLogs.length).toBe(0);

      // Frontal directional weapon hit triggers hollow oiled-paper thump (293.66 -> 185 triangle + bandpass slap)
      audio.handleMidLateEnemyTells(hitEv, [intactUmbrella], 'combat', 8, playerFront);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(293.66) && o.freqs.includes(185))).toBe(true);
      expect(mock.noiseStarts).toBe(1);
      assertLifecycle();

      // Umbrella 0.14s rate-limit suppresses overly rapid re-trigger
      mock.clearLogs();
      mock.setTime(4.06);
      audio.playUmbrellaShieldBlock();
      expect(mock.oscLogs.length).toBe(0);

      // Night Watchman telegraph edge-triggers dual mallet tap (880 + 739.99)
      mock.clearLogs();
      mock.setTime(5.0);
      const watchman = makeEnemy(70, { kind: 'night_watchman', aiState: 'telegraph', telegraphRadius: 240 });
      audio.handleMidLateEnemyTells([], [watchman], 'combat', 8, playerFront);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(880))).toBe(true);
      expect(mock.oscLogs.some((o) => o.type === 'triangle' && o.freqs.includes(739.99))).toBe(true);
      assertLifecycle();

      // Steady telegraph stays silent; rate-limit + non-vacuous resetTransient() verified
      mock.clearLogs();
      mock.setTime(5.08);
      audio.handleMidLateEnemyTells([], [watchman], 'combat', 8, playerFront);
      audio.playWatchmanWindup();
      expect(mock.oscLogs.length).toBe(0);

      audio.resetTransient();
      audio.handleMidLateEnemyTells([], [watchman], 'combat', 8, playerFront);
      expect(mock.oscLogs.length).toBe(2);

      // Safe null noiseBuffer fallback + NaN currentTime guard
      (audio as unknown as { noiseBuffer: AudioBuffer | null }).noiseBuffer = null;
      mock.clearLogs();
      mock.setTime(Number.NaN);
      audio.playUmbrellaShieldBlock();
      audio.playWatchmanWindup();
      expect(mock.oscLogs.length).toBe(0);

      mock.setTime(7.0);
      audio.playUmbrellaShieldBlock();
      expect(mock.noiseStarts).toBe(0);
      expect(mock.oscLogs.length).toBe(1);
      assertLifecycle();
    } finally {
      audio.destroy();
      (globalThis as { AudioContext?: unknown }).AudioContext = prevCtor;
    }
  });
});
