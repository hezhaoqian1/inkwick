import { describe, expect, it, vi } from 'vitest';
import { CombatSim, DEFAULT_ARENA_CONFIG, type BossStateSnapshot } from '../src/sim/combat';
import type { BossId } from '../src/sim/contracts';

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
    const rectCoords: Array<{ x: number; y: number }> = [];
    const g = {
      ops,
      rectCoords,
      visible: true,
      clear() {
        for (const k of Object.keys(ops) as Array<keyof typeof ops>) ops[k] = 0;
        rectCoords.length = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { return g; },
      lineStyle() { return g; },
      fillRect(x: number, y: number) {
        ops.fillRect += 1;
        rectCoords.push({ x, y });
        return g;
      },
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

function makeBossStub(bossId: BossId, phase = 1, hp = 1000): BossStateSnapshot {
  return {
    enemyId: 9001,
    bossId,
    nameZh:
      bossId === 'paper_judge'
        ? '纸面判官'
        : bossId === 'thousand_lantern_pavilion'
          ? '千灯鬼楼'
          : '墨海巨魁',
    hp,
    maxHp: 1000,
    phase,
    maxPhases: bossId === 'ink_sea_lord' ? 3 : 2,
    phaseTransitionTimer: 0,
    attackKind: 'none',
    attackTelegraphProgress: 0,
    aimLines: [],
    zones: [],
    inkSeaInset: 0,
    inkSeaTargetInset: 0,
  };
}

describe('Three-Boss Ambient Sumi-e Arena Atmosphere (ArenaRenderer)', () => {
  it('renders distinct zero-earcut ambient climates for Paper Judge, Thousand Lantern, and Ink Sea Lord while staying silent on normal nights, low quality, and frozen on reduceScreenMotion', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);
    try {
      const hg = (
        renderer as unknown as {
          hazardGraphics: {
            ops: Record<string, number>;
            rectCoords: Array<{ x: number; y: number }>;
          };
        }
      ).hazardGraphics;

      const sim = new CombatSim({ seed: 'boss-atmo-v1', night: 7, startingWeapons: [] });
      const baseSnap = sim.getSnapshot();
      const emptyCombat = {
        ...baseSnap,
        enemies: [],
        hazards: [],
        shockwaves: [],
        night1Lantern: null,
        inkWellspring: null,
        midgameDualLanterns: null,
        boss: null,
      };

      // 1) Normal night (boss: null) -> 0 ambient ops
      renderer.render(emptyCombat, 1 / 60, [], null);
      expect(hg.ops.fillRect).toBe(0);
      expect(hg.ops.lineBetween).toBe(0);

      // 2) Paper Judge (N7): drifting talisman slips (2 fillRect + 1 lineBetween per visible slip), zero earcut
      renderer.render(
        { ...emptyCombat, boss: makeBossStub('paper_judge', 1) },
        0.05,
        [],
        null,
      );
      expect(hg.ops.fillRect).toBeGreaterThanOrEqual(8);
      expect(hg.ops.lineBetween).toBeGreaterThanOrEqual(4);
      expect(hg.ops.fillCircle).toBe(0);
      expect(hg.ops.strokeCircle).toBe(0);
      expect(hg.ops.arc).toBe(0);

      // 3) Thousand Lantern Pavilion (N14): rising warm golden cinders
      renderer.render(
        { ...emptyCombat, boss: makeBossStub('thousand_lantern_pavilion', 2) },
        0.05,
        [],
        null,
      );
      expect(hg.ops.fillRect).toBeGreaterThanOrEqual(8);
      expect(hg.ops.lineBetween).toBeGreaterThanOrEqual(4);
      expect(hg.ops.fillCircle).toBe(0);
      expect(hg.ops.arc).toBe(0);

      // 4) Ink Sea Lord (N20): sweeping diagonal ink-wind streaks & foam flecks
      renderer.render(
        { ...emptyCombat, boss: makeBossStub('ink_sea_lord', 3) },
        0.05,
        [],
        null,
      );
      expect(hg.ops.lineBetween).toBeGreaterThanOrEqual(4);
      expect(hg.ops.fillRect).toBeGreaterThanOrEqual(2);
      expect(hg.ops.fillCircle).toBe(0);
      expect(hg.ops.arc).toBe(0);

      // 5) Reduced screen motion freezes particle positions across frames cleanly
      renderer.setReduceScreenMotion(true);
      const judgeBoss = makeBossStub('paper_judge', 1);
      renderer.render({ ...emptyCombat, boss: judgeBoss }, 0.05, [], null);
      const snapCoords1 = hg.rectCoords.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`);
      renderer.render({ ...emptyCombat, boss: judgeBoss }, 0.05, [], null);
      const snapCoords2 = hg.rectCoords.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`);
      expect(snapCoords1.length).toBeGreaterThan(0);
      expect(snapCoords2).toEqual(snapCoords1);

      // 6) Low quality skips ambient particles completely (zero perf overhead)
      renderer.setReduceScreenMotion(false);
      renderer.setGraphicsQuality('low');
      renderer.render({ ...emptyCombat, boss: judgeBoss }, 0.05, [], null);
      expect(hg.ops.fillRect).toBe(0);
      expect(hg.ops.lineBetween).toBe(0);

      // 7) Dead boss (hp = 0) skips ambient particles even on high quality
      renderer.setGraphicsQuality('high');
      renderer.render({ ...emptyCombat, boss: makeBossStub('paper_judge', 1, 0) }, 0.05, [], null);
      expect(hg.ops.fillRect).toBe(0);
      expect(hg.ops.lineBetween).toBe(0);
    } finally {
      renderer.destroy();
    }
  });
});
