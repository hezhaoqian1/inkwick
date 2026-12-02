import { describe, expect, it, vi } from 'vitest';
import type { WalkerId } from '../src/sim/contracts';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

import {
  ALL_WALKER_VISUAL_IDS,
  generateInkTextures,
  getWalkerTextureKey,
  getWalkerVisualStyle,
  TEXTURE_KEYS,
  WALKER_VISUAL_STYLES,
} from '../src/render/InkTextures';
import { ArenaRenderer } from '../src/render/ArenaRenderer';

const EXPECTED_WALKERS: readonly WalkerId[] = [
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
  'formation_master',
] as const;

function isDangerRedColor(hex: number): boolean {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  // Danger vermilion/crimson band reserved for enemy bullets & telegraphs (#C8412D / #E04832)
  return r >= 180 && g <= 115 && b <= 95;
}

function createNoopCanvasContext() {
  const gradient = { addColorStop() {} };
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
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
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    clip() {},
    fillText() {},
    setLineDash() {},
    createRadialGradient() {
      return gradient;
    },
    createLinearGradient() {
      return gradient;
    },
  };
}

function createStubSceneWithTextures() {
  const createdTextures = new Map<string, { w: number; h: number }>();

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      depth: 0,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      tint: 0xffffff,
      isTinted: false,
      tintFill: false,
      texture: { key },
      setOrigin() {
        return img;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') img.depth = d;
        return img;
      },
      setBlendMode() {
        return img;
      },
      setScale(sx: number, sy?: number) {
        img.scaleX = sx;
        img.scaleY = sy ?? sx;
        return img;
      },
      setAlpha(a: number) {
        img.alpha = a;
        return img;
      },
      setVisible(v: boolean) {
        img.visible = v;
        return img;
      },
      setDisplaySize() {
        return img;
      },
      setScrollFactor() {
        return img;
      },
      setPosition(nx: number, ny: number) {
        img.x = nx;
        img.y = ny;
        return img;
      },
      setRotation(r: number) {
        img.rotation = r;
        return img;
      },
      setTint(t: number) {
        img.tint = t;
        img.isTinted = true;
        img.tintFill = false;
        return img;
      },
      setTintFill(t: number) {
        img.tint = t;
        img.isTinted = true;
        img.tintFill = true;
        return img;
      },
      clearTint() {
        img.tint = 0xffffff;
        img.isTinted = false;
        img.tintFill = false;
        return img;
      },
      setTexture(k: string) {
        img.texture = { key: k };
        return img;
      },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = () => {
    const g = {
      depth: 0,
      visible: true,
      clear() {
        return g;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') g.depth = d;
        return g;
      },
      setScrollFactor() {
        return g;
      },
      setVisible(v: boolean) {
        g.visible = v;
        return g;
      },
      fillStyle() {
        return g;
      },
      fillRect() {
        return g;
      },
      fillRoundedRect() {
        return g;
      },
      fillCircle() {
        return g;
      },
      fillEllipse() {
        return g;
      },
      fillTriangle() {
        return g;
      },
      lineStyle() {
        return g;
      },
      strokeRect() {
        return g;
      },
      strokeRoundedRect() {
        return g;
      },
      strokeCircle() {
        return g;
      },
      lineBetween() {
        return g;
      },
      beginPath() {
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        return g;
      },
      arc() {
        return g;
      },
      closePath() {
        return g;
      },
      strokePath() {
        return g;
      },
      fillPath() {
        return g;
      },
      destroy() {},
    };
    return g;
  };

  const makeText = (x: number, y: number, text: string) => {
    const t = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      width: text.length * 10,
      setText(v: string) {
        t.text = v;
        return t;
      },
      setColor() {
        return t;
      },
      setStroke() {
        return t;
      },
      setFontFamily() {
        return t;
      },
      setFontSize() {
        return t;
      },
      setOrigin() {
        return t;
      },
      setDepth() {
        return t;
      },
      setScrollFactor() {
        return t;
      },
      setVisible(v: boolean) {
        t.visible = v;
        return t;
      },
      setPosition(nx: number, ny: number) {
        t.x = nx;
        t.y = ny;
        return t;
      },
      setScale() {
        return t;
      },
      setAlpha(a: number) {
        t.alpha = a;
        return t;
      },
      setResolution() {
        return t;
      },
      destroy() {},
    };
    return t;
  };

  const makeContainer = (x: number, y: number) => {
    const c = {
      x,
      y,
      visible: true,
      setScrollFactor() {
        return c;
      },
      setDepth() {
        return c;
      },
      setVisible(v: boolean) {
        c.visible = v;
        return c;
      },
      setPosition(nx: number, ny: number) {
        c.x = nx;
        c.y = ny;
        return c;
      },
      setRotation() {
        return c;
      },
      setY(ny: number) {
        c.y = ny;
        return c;
      },
      setAlpha() {
        return c;
      },
      setScale() {
        return c;
      },
      add() {
        return c;
      },
      destroy() {},
    };
    return c;
  };

  const scene = {
    scale: { width: 1280, height: 720 },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        scrollX: 0,
        scrollY: 0,
        setBounds() {},
      },
    },
    textures: {
      exists(key: string) {
        return createdTextures.has(key);
      },
      createCanvas(key: string, width: number, height: number) {
        createdTextures.set(key, { w: width, h: height });
        const ctx = createNoopCanvasContext();
        return {
          getContext: () => ctx,
          refresh() {},
        };
      },
    },
    add: {
      rectangle: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      tileSprite: () => ({
        setDepth() {
          return this;
        },
        destroy() {},
      }),
      graphics: () => makeGraphics(),
      image: (x: number, y: number, key: string) => makeImage(x, y, key),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      container: (x: number, y: number) => makeContainer(x, y),
    },
  };

  return { scene, createdTextures };
}

describe('7-Walker arena visual identity (InkTextures + ArenaRenderer)', () => {
  it('defines unique texture keys, unique visual palettes, and zero danger-red halos for all 7 WalkerIds', () => {
    expect(ALL_WALKER_VISUAL_IDS).toEqual(EXPECTED_WALKERS);

    const textureKeys = new Set<string>();
    const glowTints = new Set<number>();
    const afterimageTints = new Set<number>();
    const ambientColors = new Set<number>();
    const motifs = new Set<string>();

    for (const id of EXPECTED_WALKERS) {
      const key = getWalkerTextureKey(id);
      const style = getWalkerVisualStyle(id);

      expect(key).toBe(style.textureKey);
      expect(WALKER_VISUAL_STYLES[id]).toBe(style);
      expect(key.length).toBeGreaterThan(0);

      textureKeys.add(key);
      glowTints.add(style.glowTint);
      afterimageTints.add(style.afterimageTint);
      ambientColors.add(style.ambientColor);
      motifs.add(style.ambientMotif);

      // ART_UI_DIRECTION.md §7: zero danger red/crimson outer glows or halos on player walkers
      expect(isDangerRedColor(style.glowTint)).toBe(false);
      expect(isDangerRedColor(style.afterimageTint)).toBe(false);
      expect(isDangerRedColor(style.ambientColor)).toBe(false);
    }

    expect(textureKeys.size).toBe(7);
    expect(glowTints.size).toBe(7);
    expect(afterimageTints.size).toBe(7);
    expect(ambientColors.size).toBe(7);
    expect(motifs.size).toBe(7);

    // Lantern Bearer preserves PLAYER_LANTERN key; Book Burner uses §7-safe warm amber gold glow
    expect(getWalkerTextureKey('lantern_bearer')).toBe(TEXTURE_KEYS.PLAYER_LANTERN);
    expect(getWalkerVisualStyle('book_burner').glowTint).toBe(0xe8a656);

    // Safe runtime fallback on unexpected walker id
    expect(getWalkerTextureKey('unknown_walker' as WalkerId)).toBe(
      TEXTURE_KEYS.PLAYER_LANTERN,
    );
    expect(getWalkerVisualStyle('unknown_walker' as WalkerId).walkerId).toBe(
      'lantern_bearer',
    );
  });

  it('procedurally generates all 6 walker textures and neutral player glow idempotently', () => {
    const { scene, createdTextures } = createStubSceneWithTextures();
    generateInkTextures(scene as unknown as import('phaser').Scene);

    for (const id of EXPECTED_WALKERS) {
      const key = getWalkerTextureKey(id);
      expect(createdTextures.has(key)).toBe(true);
      expect(createdTextures.get(key)).toEqual({ w: 64, h: 64 });
    }
    expect(createdTextures.has(TEXTURE_KEYS.PLAYER_WALKER_GLOW)).toBe(true);
    expect(createdTextures.get(TEXTURE_KEYS.PLAYER_WALKER_GLOW)).toEqual({
      w: 192,
      h: 192,
    });

    const countBefore = createdTextures.size;
    generateInkTextures(scene as unknown as import('phaser').Scene);
    expect(createdTextures.size).toBe(countBefore);
  });

  it('switches ArenaRenderer player texture, glow tint, and dash afterimage style cleanly across all 6 walkers', () => {
    const { scene } = createStubSceneWithTextures();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    const internal = renderer as unknown as {
      playerSprite: { texture: { key: string } };
      playerLanternGlow: { texture: { key: string }; tint: number };
      afterimagePool: Array<{
        active: boolean;
        sprite: { texture: { key: string }; tint: number; visible: boolean };
      }>;
    };

    expect(internal.playerLanternGlow.texture.key).toBe(
      TEXTURE_KEYS.PLAYER_WALKER_GLOW,
    );

    for (const walkerId of EXPECTED_WALKERS) {
      const sim = new CombatSim({
        seed: `walker-vis-${walkerId}`,
        walkerId,
      });
      // Step with dash so an afterimage spawns using the walker's silhouette & tint
      sim.step({ moveX: 1, moveY: 0, dash: true });
      const snap = sim.getSnapshot();

      renderer.resetTransientVfx(snap.player.x, snap.player.y);
      renderer.render(snap, 1 / 60, [], null);

      const expectedStyle = getWalkerVisualStyle(walkerId);
      expect(internal.playerSprite.texture.key).toBe(expectedStyle.textureKey);
      expect(internal.playerLanternGlow.tint).toBe(expectedStyle.glowTint);

      const activeAfterimages = internal.afterimagePool.filter((a) => a.active);
      expect(activeAfterimages.length).toBeGreaterThanOrEqual(1);
      expect(activeAfterimages[0].sprite.texture.key).toBe(
        expectedStyle.textureKey,
      );
      expect(activeAfterimages[0].sprite.tint).toBe(
        expectedStyle.afterimageTint,
      );
    }

    renderer.destroy();
  });
});
