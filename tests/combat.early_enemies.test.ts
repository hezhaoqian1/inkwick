import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  ENEMY_DEFS,
  isFlyingEnemyKind,
  type CombatSnapshot,
} from '../src/sim/combat';
import { ENEMY_VISUAL_SPECS, TEXTURE_KEYS } from '../src/render/InkTextures';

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
      setDepth() { return obj; },
      setOrigin() { return obj; },
      setScrollFactor() { return obj; },
      setVisible() { return obj; },
      setAlpha() { return obj; },
      setPosition() { return obj; },
      setSize() { return obj; },
      setDisplaySize() { return obj; },
      setScale() { return obj; },
      setRotation() { return obj; },
      setTint() { return obj; },
      setTintFill() { return obj; },
      clearTint() { return obj; },
      setBlendMode() { return obj; },
      setTexture() { return obj; },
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
    generatedTextures,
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
              clearRect() {},
              fillRect() {},
              strokeRect() {},
              roundRect() {},
              beginPath() {},
              closePath() {},
              moveTo() {},
              lineTo() {},
              arc() {},
              ellipse() {},
              quadraticCurveTo() {},
              bezierCurveTo() {},
              fill() {},
              stroke() {},
              clip() {},
              save() {},
              restore() {},
              translate() {},
              rotate() {},
              scale() {},
              createRadialGradient: () => ({ addColorStop() {} }),
              createLinearGradient: () => ({ addColorStop() {} }),
              setLineDash() {},
              fillText() {},
              strokeText() {},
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

describe('Early/Mid-Game New Sumi-e Enemies Block 1 — Ink Frog (墨蛙) & Folding Fan (折扇傀)', () => {
  it('defines complete stats, flying flags, and visual specs for ink_frog and folding_fan', () => {
    expect(ENEMY_DEFS.ink_frog).toMatchObject({
      id: 'ink_frog',
      nameZh: '墨蛙',
      radius: 16,
      baseHp: 26,
      baseSpeed: 64,
      baseContactDamage: 9,
    });
    expect(ENEMY_DEFS.folding_fan).toMatchObject({
      id: 'folding_fan',
      nameZh: '折扇傀',
      radius: 18,
      baseHp: 30,
      baseSpeed: 82,
      baseContactDamage: 9,
    });
    expect(isFlyingEnemyKind('folding_fan')).toBe(true);
    expect(isFlyingEnemyKind('ink_frog')).toBe(false);
    expect(ENEMY_VISUAL_SPECS.ink_frog.key).toBe(TEXTURE_KEYS.ENEMY_INK_FROG);
    expect(ENEMY_VISUAL_SPECS.folding_fan.key).toBe(TEXTURE_KEYS.ENEMY_FOLDING_FAN);
  });

  it('generates both Canvas2D textures and renders zero-earcut crouch/fan telegraphs in ArenaRenderer', () => {
    const stub = createStubScene();
    const renderer = new ArenaRenderer(stub.scene, DEFAULT_ARENA_CONFIG);

    expect(stub.generatedTextures.has(TEXTURE_KEYS.ENEMY_INK_FROG)).toBe(true);
    expect(stub.generatedTextures.has(TEXTURE_KEYS.ENEMY_FOLDING_FAN)).toBe(true);

    const sim = new CombatSim({ seed: 'early-enemies-render-v1', night: 1, startingWeapons: [] });
    const frog = sim.spawnEnemy('ink_frog', 720, 560, false);
    frog.aiState = 'telegraph';
    frog.aiTimer = 0.25;
    frog.chargeDirX = 1;
    frog.chargeDirY = 0;

    const fan = sim.spawnEnemy('folding_fan', 960, 560, false);
    fan.aiState = 'telegraph';
    fan.aiTimer = 0.3;
    fan.chargeDirX = -1;
    fan.chargeDirY = 0;

    const snap: CombatSnapshot = sim.getSnapshot();
    renderer.render(snap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      hazardGraphics: { ops: Record<string, number> };
    };
    // Frog spring ring + 3 leap dashes + Fan 3-dart spread lines drawn with zero earcut
    expect(internal.hazardGraphics.ops.strokePath).toBeGreaterThanOrEqual(1);
    expect(internal.hazardGraphics.ops.lineBetween).toBeGreaterThanOrEqual(6);
    expect(internal.hazardGraphics.ops.fillCircle).toBe(0);
    expect(internal.hazardGraphics.ops.strokeCircle).toBe(0);
    expect(internal.hazardGraphics.ops.arc).toBe(0);

    renderer.destroy();
  });
});
