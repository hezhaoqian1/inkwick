import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import { CombatSim, DEFAULT_ARENA_CONFIG, type ProjectileEntity } from '../src/sim/combat';
import type { SimEvent, WeaponId } from '../src/sim/contracts';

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
      strokeRect() { return g; },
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

function makeProj(
  id: number,
  owner: 'player' | 'enemy',
  x: number,
  y: number,
  radius = 6,
): ProjectileEntity {
  return {
    id,
    owner,
    x,
    y,
    vx: 200,
    vy: 0,
    radius,
    damage: 10,
    pierceLeft: 0,
    bouncesLeft: 0,
    lifetime: 1.5,
    maxLifetime: 1.5,
    knockback: 0,
    critChance: 0,
    critMult: 1,
    hitIds: [],
  };
}

describe('Near-Miss Bullet Graze Feel & 5-Weapon Muzzle VFX', () => {
  it('renders zero-earcut graze crescent glint (walk vs dash-through) and 5-weapon muzzle droplets in ArenaRenderer', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const internal = renderer as unknown as {
        diegeticGraphics: { ops: Record<string, number> };
        grazeGlintTimer: number;
        grazeGlintDashThrough: boolean;
        activeSplatCount: number;
        splatPool: unknown[];
      };

      const sim = new CombatSim({ seed: 'graze-vfx-v1', night: 2, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const player = { ...baseSnap.player, x: 800, y: 600, radius: 16, dashActiveTimer: 0, hurtTimer: 0 };

      // 1) Baseline with no enemy bullets
      renderer.render({ ...baseSnap, player, projectiles: [] }, 1 / 60, [], null);
      const baseOps = { ...internal.diegeticGraphics.ops };
      expect(internal.grazeGlintTimer).toBe(0);

      // Player projectile & far enemy projectile do NOT trigger graze
      renderer.render(
        {
          ...baseSnap,
          player,
          projectiles: [
            makeProj(1, 'player', 830, 600, 6),
            makeProj(2, 'enemy', 880, 600, 6), // dist=80 > contactR(22)+24=46
          ],
        },
        1 / 60,
        [],
        null,
      );
      expect(internal.grazeGlintTimer).toBe(0);

      // 2) Enemy bullet skimming at dist=34 (contactR=22 < 34 <= 46) triggers walk graze glint (zero earcut!)
      const grazeBullet = makeProj(10, 'enemy', 834, 600, 6);
      renderer.render({ ...baseSnap, player, projectiles: [grazeBullet] }, 1 / 60, [], null);
      expect(internal.grazeGlintTimer).toBeGreaterThan(0.2);
      expect(internal.grazeGlintDashThrough).toBe(false);
      const walkGrazeOps = { ...internal.diegeticGraphics.ops };
      expect(walkGrazeOps.strokePath).toBe(baseOps.strokePath + 1);
      expect(walkGrazeOps.lineBetween).toBe(baseOps.lineBetween + 2);
      expect(walkGrazeOps.arc).toBe(baseOps.arc);
      expect(walkGrazeOps.fillCircle + walkGrazeOps.strokeCircle).toBe(
        baseOps.fillCircle + baseOps.strokeCircle,
      );

      // Same projectile id stays edge-triggered and decays cleanly
      renderer.render({ ...baseSnap, player, projectiles: [grazeBullet] }, 0.08, [], null);
      expect(internal.grazeGlintTimer).toBeLessThan(0.16);

      // 3) Dashing through an enemy bullet inside contact radius triggers dash-through glint (+1 outer echo arc!)
      renderer.resetTransientVfx(player.x, player.y);
      expect(internal.grazeGlintTimer).toBe(0);
      const dashPlayer = { ...player, dashActiveTimer: 0.14 };
      const dashBullet = makeProj(11, 'enemy', 808, 600, 6); // dist=8 <= contactR=22
      renderer.render({ ...baseSnap, player: dashPlayer, projectiles: [dashBullet] }, 1 / 60, [], null);
      expect(internal.grazeGlintTimer).toBeGreaterThan(0.2);
      expect(internal.grazeGlintDashThrough).toBe(true);
      const dashGrazeOps = { ...internal.diegeticGraphics.ops };
      expect(dashGrazeOps.strokePath).toBe(baseOps.strokePath + 2);
      expect(dashGrazeOps.arc).toBe(baseOps.arc);

      // 4) Hurt player skips graze cleanly
      renderer.resetTransientVfx(player.x, player.y);
      renderer.render(
        {
          ...baseSnap,
          player: { ...player, hurtTimer: 0.12 },
          projectiles: [makeProj(12, 'enemy', 834, 600, 6)],
        },
        1 / 60,
        [],
        null,
      );
      expect(internal.grazeGlintTimer).toBe(0);

      // 5) Remaining 5 weapons emit pooled muzzle droplets on weapon_fired when pool has headroom
      const fiveWeapons: readonly WeaponId[] = [
        'talisman_dart',
        'lantern_flame',
        'ink_bolt',
        'abacus_bead',
        'incense_burner',
      ];
      for (const weaponId of fiveWeapons) {
        renderer.resetTransientVfx(player.x, player.y);
        expect(internal.activeSplatCount).toBe(0);
        const ev: SimEvent = {
          type: 'weapon_fired',
          tick: 1,
          weaponId,
          x: 800,
          y: 600,
          targetX: 920,
          targetY: 600,
        };
        renderer.onSimEvents([ev], null);
        expect(internal.activeSplatCount).toBeGreaterThanOrEqual(2);
      }
    } finally {
      renderer.destroy();
    }
  });

  it('triggers edge-detected, rate-limited bullet graze audio in SynthAudio with dash pitch lift & non-vacuous resetTransient()', () => {
    let mockNow = 1.0;
    let oscCount = 0;
    let noiseCount = 0;
    const starts: number[] = [];
    const stops: number[] = [];
    const oscStartHz: number[] = [];
    const expValues: number[] = [];

    const makeParam = (recordFreq = false) => ({
      value: 0,
      setValueAtTime(v: number) {
        if (recordFreq) oscStartHz.push(v);
      },
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime(v: number) {
        expValues.push(v);
      },
      setTargetAtTime() {},
    });

    class MockAudioContext {
      state: AudioContextState = 'running';
      sampleRate = 44100;
      destination = {};
      get currentTime() {
        return mockNow;
      }
      resume() { return Promise.resolve(); }
      close() { return Promise.resolve(); }
      createBuffer(_c: number, len: number) {
        return { getChannelData: () => new Float32Array(len) };
      }
      createGain() {
        return { gain: makeParam(), connect() {}, disconnect() {} };
      }
      createBiquadFilter() {
        return { type: 'bandpass', frequency: makeParam(), Q: makeParam(), connect() {}, disconnect() {} };
      }
      createOscillator() {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(true),
          connect() {},
          start(t = 0) { starts.push(t); },
          stop(t = 0) { stops.push(t); },
        };
      }
      createBufferSource() {
        noiseCount += 1;
        return {
          buffer: null,
          connect() {},
          start(t = 0) { starts.push(t); },
          stop(t = 0) { stops.push(t); },
        };
      }
    }

    const gObj = globalThis as unknown as { AudioContext?: unknown };
    const prevCtx = gObj.AudioContext;
    gObj.AudioContext = MockAudioContext;
    let audio: SynthAudio | null = null;

    try {
      audio = new SynthAudio();
      audio.unlock();

      const sim = new CombatSim({ seed: 'graze-audio-v1', night: 2, startingWeapons: [] });
      const player = { ...sim.getSnapshot().player, x: 800, y: 600, radius: 16, dashActiveTimer: 0, hurtTimer: 0 };

      // 1) Player bullet & far bullet emit 0 graze cues
      audio.handleBulletGraze(
        [makeProj(1, 'player', 832, 600), makeProj(2, 'enemy', 880, 600)],
        player,
        'combat',
      );
      expect(oscCount).toBe(0);

      // 2) Walk graze on enemy bullet -> fires 1479.98 Hz (F#6) + noise once; staying grazed does NOT re-trigger
      const b1 = makeProj(10, 'enemy', 834, 600);
      audio.handleBulletGraze([b1], player, 'combat');
      expect(oscCount).toBe(1);
      expect(noiseCount).toBe(1);
      expect(oscStartHz[0]).toBeCloseTo(1479.98, 1);

      mockNow += 0.3;
      audio.handleBulletGraze([b1], player, 'combat');
      expect(oscCount).toBe(1); // edge-triggered per proj.id

      // 3) Dash-through graze on a new enemy bullet -> fires lifted 1760 Hz (A6)
      const b2 = makeProj(11, 'enemy', 808, 600);
      audio.handleBulletGraze([b2], { ...player, dashActiveTimer: 0.14 }, 'combat');
      expect(oscCount).toBe(2);
      expect(oscStartHz[1]).toBeCloseTo(1760, 1);

      // Rate-limited within 0.18s for a 3rd bullet
      mockNow += 0.05;
      audio.handleBulletGraze([makeProj(12, 'enemy', 834, 600)], player, 'combat');
      expect(oscCount).toBe(2);

      // Hurt player or non-combat phase stays silent
      mockNow += 0.25;
      audio.handleBulletGraze([makeProj(13, 'enemy', 834, 600)], { ...player, hurtTimer: 0.1 }, 'combat');
      audio.handleBulletGraze([makeProj(14, 'enemy', 834, 600)], player, 'shop');
      expect(oscCount).toBe(2);

      // 4) Non-vacuous resetTransient(): track b5 & trigger at mockNow, verify 0 re-trigger, then resetTransient() + +0.02s (< 0.18s)
      const b5 = makeProj(15, 'enemy', 834, 600);
      mockNow += 0.25;
      audio.handleBulletGraze([b5], player, 'combat');
      expect(oscCount).toBe(3);
      audio.handleBulletGraze([b5], player, 'combat');
      expect(oscCount).toBe(3);
      audio.resetTransient();
      mockNow += 0.02;
      audio.handleBulletGraze([b5], player, 'combat');
      expect(oscCount).toBe(4); // proves BOTH seenGrazedProjectileIds AND lastBulletGrazeAt reset!

      // Works cleanly with noiseBuffer === null & rejects NaN/negative time
      (audio as unknown as { noiseBuffer: AudioBuffer | null }).noiseBuffer = null;
      mockNow += 0.25;
      const beforeNoNoise = noiseCount;
      audio.playBulletGraze(false);
      expect(oscCount).toBe(5);
      expect(noiseCount).toBe(beforeNoNoise);

      mockNow = Number.NaN;
      audio.playBulletGraze(true);
      mockNow = -1;
      audio.playBulletGraze(true);
      expect(oscCount).toBe(5);

      expect(starts.length).toBe(stops.length);
      for (let i = 0; i < starts.length; i++) {
        expect(stops[i]!).toBeGreaterThan(starts[i]!);
        expect(stops[i]! - starts[i]!).toBeLessThanOrEqual(0.13 + 1e-6);
      }
      expect(expValues.length).toBeGreaterThan(0);
      for (const v of expValues) {
        expect(Number.isFinite(v) && v > 0).toBe(true);
      }
    } finally {
      audio?.destroy();
      gObj.AudioContext = prevCtx;
    }
  });
});
