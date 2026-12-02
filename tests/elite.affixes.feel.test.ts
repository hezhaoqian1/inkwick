import { describe, expect, it, vi } from 'vitest';
import { SynthAudio } from '../src/audio';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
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
      fillTriangle: 0,
      strokePath: 0,
      fillPath: 0,
      fillCircle: 0,
      strokeCircle: 0,
      arc: 0,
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
      },
      scale: { width: 1280, height: 720 },
      cameras: {
        main: {
          width: 1280,
          height: 720,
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

describe('Elite Affix Battlefield Visual & Audio Readability (Resilient / Splitting / Swift)', () => {
  it('renders distinct zero-earcut tells for resilient (intact & armor-broken), splitting (!isSplitChild), and swift elites with low-quality caps', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const ops = (renderer as unknown as { hazardGraphics: { ops: Record<string, number> } })
        .hazardGraphics.ops;

      const sim = new CombatSim({ seed: 'affix-visual-v1', night: 8, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const dryPlayer = { ...baseSnap.player, x: 800, y: 600 };

      // 1) Plain elite without affixes -> 2 crown strokePaths (ink outer + gold inner on high), 0 fillTriangle/lineBetween
      const plainElite = sim.spawnEnemy('ink_spirit', 740, 600, { elite: true, affixes: [] });
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [plainElite] }, 1 / 60, [], null);
      const plainStrokes = ops.strokePath;
      expect(plainStrokes).toBe(2);
      expect(ops.fillTriangle).toBe(0);
      expect(ops.lineBetween).toBe(0);

      // 2) Resilient elite (intact): +4 outer iron arcs + 4 inner bevel arcs = +8 strokePaths (total 10), zero earcut
      const resElite = sim.spawnEnemy('ink_spirit', 760, 600, { elite: true, affixes: ['resilient'] });
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [resElite] }, 1 / 60, [], null);
      expect(ops.strokePath).toBe(plainStrokes + 8);
      expect(ops.fillCircle).toBe(0);
      expect(ops.strokeCircle).toBe(0);
      expect(ops.arc).toBe(0);

      // 2b) Resilient elite (armor-broken by Breaker Lantern): fractures to 4 outer golden arcs (+4 strokePaths)
      resElite.armorBreakTimer = 4.0;
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [resElite] }, 1 / 60, [], null);
      expect(ops.strokePath).toBe(plainStrokes + 4);

      // 3) Splitting elite (!isSplitChild): draws 2 × 6-gon beads (8 triangles), 2 core glints, 2 tethers
      const splitElite = sim.spawnEnemy('ink_spirit', 820, 600, { elite: true, affixes: ['splitting'] });
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [splitElite] }, 1 / 60, [], null);
      expect(ops.fillTriangle).toBe(8);
      expect(ops.fillRect).toBe(2);
      expect(ops.lineBetween).toBe(2);

      // 3b) Split child (isSplitChild = true): draws 0 twin beads (1:1 with CombatSim no-recursive-split rule)
      splitElite.isSplitChild = true;
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [splitElite] }, 1 / 60, [], null);
      expect(ops.fillTriangle).toBe(0);
      expect(ops.fillRect).toBe(0);
      expect(ops.lineBetween).toBe(0);

      // 4) Swift elite: draws 2 trailing chevrons (4 lineBetween segments) on high quality
      const swiftElite = sim.spawnEnemy('ink_spirit', 860, 600, { elite: true, affixes: ['swift'] });
      swiftElite.vx = 120;
      swiftElite.vy = 0;
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: [swiftElite] }, 1 / 60, [], null);
      expect(ops.lineBetween).toBe(4);
      expect(ops.fillCircle).toBe(0);
      expect(ops.arc).toBe(0);

      // 5) Low-quality cap: 10 swift elites cap ornaments at 4 (4 × 1 chevron × 2 lines = 8 lineBetween)
      renderer.setGraphicsQuality('low');
      const manySwifts = Array.from({ length: 10 }, (_, idx) => {
        const sw = sim.spawnEnemy('ink_spirit', 700 + idx * 24, 580, {
          elite: true,
          affixes: ['swift'],
        });
        sw.vx = 120;
        sw.vy = 0;
        return sw;
      });
      renderer.render({ ...baseSnap, player: dryPlayer, enemies: manySwifts }, 1 / 60, [], null);
      expect(ops.lineBetween).toBe(8);
      expect(ops.fillCircle).toBe(0);
      expect(ops.strokeCircle).toBe(0);
      expect(ops.arc).toBe(0);
    } finally {
      renderer.destroy();
    }
  });

  it('triggers rate-limited Resilient armor clink & Splitting death pop SFX with non-vacuous resetTransient()', () => {
    let mockNow = 2.0;
    let oscCount = 0;
    let noiseCount = 0;
    const expValues: number[] = [];

    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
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
        return { type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} };
      }
      createBufferSource() {
        noiseCount += 1;
        return { buffer: null, connect() {}, start() {}, stop() {} };
      }
    }

    const gObj = globalThis as unknown as { AudioContext?: unknown };
    const prevCtx = gObj.AudioContext;
    gObj.AudioContext = MockAudioContext;
    let audio: SynthAudio | null = null;

    try {
      audio = new SynthAudio();
      audio.unlock();

      const sim = new CombatSim({ seed: 'affix-audio-v1', night: 8, startingWeapons: [] });
      const res = sim.spawnEnemy('ink_spirit', 640, 560, { elite: true, affixes: ['resilient'] });
      const split = sim.spawnEnemy('ink_spirit', 740, 560, { elite: true, affixes: ['splitting'] });
      const splitChild = sim.spawnEnemy('ink_spirit', 780, 560, {
        elite: false,
        affixes: ['splitting'],
      });
      splitChild.isSplitChild = true;

      const enemies = sim.getSnapshot().enemies;

      // Seed active trackers on first tick with no events -> 0 SFX
      audio.handleEliteAffixFeedback([], enemies, 'combat');
      expect(oscCount).toBe(0);
      expect(noiseCount).toBe(0);

      // 1) Non-crit direct hit on intact resilient elite -> +2 oscs (iron + glint)
      const hitRes: SimEvent = {
        type: 'damage_dealt',
        tick: 1,
        enemyId: res.id,
        x: res.x,
        y: res.y,
        amount: 12,
        crit: false,
      };
      audio.handleEliteAffixFeedback([hitRes], enemies, 'combat');
      expect(oscCount).toBe(2);

      // Rate-limited within 0.16s window
      mockNow += 0.05;
      audio.handleEliteAffixFeedback([hitRes], enemies, 'combat');
      expect(oscCount).toBe(2);

      // Crit hit or DoT tick or armor-broken resilient elite emits 0 armor clinks
      mockNow += 0.25;
      audio.handleEliteAffixFeedback([{ ...hitRes, crit: true }], enemies, 'combat');
      audio.handleEliteAffixFeedback([{ ...hitRes, isDot: true }], enemies, 'combat');
      res.armorBreakTimer = 3.0;
      audio.handleEliteAffixFeedback([hitRes], sim.getSnapshot().enemies, 'combat');
      expect(oscCount).toBe(2);
      res.armorBreakTimer = 0;

      // 2) Killing a tracked !isSplitChild splitting elite -> +2 oscs (dual pop) + 1 noise
      mockNow += 0.25;
      const killSplit: SimEvent = {
        type: 'enemy_killed',
        tick: 2,
        enemyId: split.id,
        kind: 'ink_spirit',
        x: split.x,
        y: split.y,
        elite: true,
      };
      // Refresh trackers with split still alive first, then kill it on the next frame
      audio.handleEliteAffixFeedback([], sim.getSnapshot().enemies, 'combat');
      const remainingAfterKill = sim.getSnapshot().enemies.filter((e) => e.id !== split.id);
      audio.handleEliteAffixFeedback([killSplit], remainingAfterKill, 'combat');
      expect(oscCount).toBe(4);
      expect(noiseCount).toBe(1);

      // Killing an isSplitChild does NOT trigger split pop
      mockNow += 0.25;
      const killChild: SimEvent = {
        type: 'enemy_killed',
        tick: 3,
        enemyId: splitChild.id,
        kind: 'ink_spirit',
        x: splitChild.x,
        y: splitChild.y,
        elite: false,
      };
      audio.handleEliteAffixFeedback([killChild], [res], 'combat');
      expect(oscCount).toBe(4);

      // 3) Non-vacuous resetTransient(): trigger resilient clink now, then resetTransient() + +0.02s (< 0.16s!)
      // Proves lastResilientArmorClinkAt reset AND trackedSplittingEliteIds cleared!
      const freshSplit = sim.spawnEnemy('ink_spirit', 820, 560, { elite: true, affixes: ['splitting'] });
      mockNow += 0.25;
      audio.handleEliteAffixFeedback([hitRes], [res, freshSplit], 'combat');
      expect(oscCount).toBe(6); // resilient clink fired at mockNow; freshSplit now tracked
      // Reset without advancing past rate limit
      audio.resetTransient();
      mockNow += 0.02;
      // Killing freshSplit after resetTransient must NOT fire (tracker cleared), while hitting live res MUST fire (timestamp cleared)!
      audio.handleEliteAffixFeedback(
        [
          {
            type: 'enemy_killed',
            tick: 4,
            enemyId: freshSplit.id,
            kind: 'ink_spirit',
            x: freshSplit.x,
            y: freshSplit.y,
            elite: true,
          },
          hitRes,
        ],
        [res],
        'combat',
      );
      expect(oscCount).toBe(8); // +2 from resilient clink ONLY, +0 from cleared freshSplit!
      expect(noiseCount).toBe(1); // proves playEliteSplitPop (which spawns noise) did NOT fire!

      // Non-combat phase stays silent
      mockNow += 0.3;
      audio.handleEliteAffixFeedback([hitRes], [res], 'shop');
      expect(oscCount).toBe(8);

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
