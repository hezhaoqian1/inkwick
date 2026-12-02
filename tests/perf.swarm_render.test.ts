import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_NIGHT,
  type CombatSnapshot,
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
import { shouldSyncCombatOverlayThisFrame } from '../src/scenes/ArenaScene';

interface PerfGraphicsOps {
  strokeCircle: number;
  arc: number;
  fillCircle: number;
  fillEllipse: number;
  fillRoundedRect: number;
  fillPath: number;
  fillTriangle: number;
  fillRect: number;
  lineBetween: number;
  beginPath: number;
  moveTo: number;
  lineTo: number;
  closePath: number;
  strokePath: number;
  cmdBufferInts: number;
}

interface PerfStubGraphics {
  ops: PerfGraphicsOps;
  visible: boolean;
  depth: number;
  clearCount: number;
  generateTexture?: (key: string, width: number, height: number) => PerfStubGraphics;
  clear(): PerfStubGraphics;
  setDepth(d: number): PerfStubGraphics;
  setScrollFactor(): PerfStubGraphics;
  setVisible(v: boolean): PerfStubGraphics;
  setAlpha(): PerfStubGraphics;
  setPosition(): PerfStubGraphics;
  fillStyle(): PerfStubGraphics;
  lineStyle(): PerfStubGraphics;
  fillRect(): PerfStubGraphics;
  strokeRect(): PerfStubGraphics;
  fillRoundedRect(): PerfStubGraphics;
  strokeRoundedRect(): PerfStubGraphics;
  fillCircle(): PerfStubGraphics;
  strokeCircle(): PerfStubGraphics;
  fillEllipse(): PerfStubGraphics;
  strokeEllipse(): PerfStubGraphics;
  fillTriangle(): PerfStubGraphics;
  strokeTriangle(): PerfStubGraphics;
  lineBetween(): PerfStubGraphics;
  beginPath(): PerfStubGraphics;
  moveTo(x?: number, y?: number): PerfStubGraphics;
  lineTo(x?: number, y?: number): PerfStubGraphics;
  arc(): PerfStubGraphics;
  closePath(): PerfStubGraphics;
  strokePath(): PerfStubGraphics;
  fillPath(): PerfStubGraphics;
  destroy(): void;
}

function createPerfStubScene(options?: {
  enableGenerateTexture?: boolean;
  sharedTextures?: Set<string>;
}) {
  const enableBake = options?.enableGenerateTexture === true;
  const textureSet = options?.sharedTextures ?? new Set<string>();
  const bakedTextureCalls: Array<{ key: string; w: number; h: number }> = [];
  const createdImages: Array<{
    x: number;
    y: number;
    originX: number;
    originY: number;
    depth: number;
    key: string;
    destroyed: boolean;
  }> = [];

  const makeGraphics = (): PerfStubGraphics => {
    const ops: PerfGraphicsOps = {
      strokeCircle: 0,
      arc: 0,
      fillCircle: 0,
      fillEllipse: 0,
      fillRoundedRect: 0,
      fillPath: 0,
      fillTriangle: 0,
      fillRect: 0,
      lineBetween: 0,
      beginPath: 0,
      moveTo: 0,
      lineTo: 0,
      closePath: 0,
      strokePath: 0,
      cmdBufferInts: 0,
    };
    const g: PerfStubGraphics = {
      ops,
      visible: true,
      depth: 0,
      clearCount: 0,
      ...(enableBake
        ? {
            generateTexture(key: string, w: number, h: number) {
              bakedTextureCalls.push({ key, w, h });
              textureSet.add(key);
              return g;
            },
          }
        : {}),
      clear() {
        g.clearCount += 1;
        ops.strokeCircle = 0;
        ops.arc = 0;
        ops.fillCircle = 0;
        ops.fillEllipse = 0;
        ops.fillRoundedRect = 0;
        ops.fillPath = 0;
        ops.fillTriangle = 0;
        ops.fillRect = 0;
        ops.lineBetween = 0;
        ops.beginPath = 0;
        ops.moveTo = 0;
        ops.lineTo = 0;
        ops.closePath = 0;
        ops.strokePath = 0;
        ops.cmdBufferInts = 0;
        return g;
      },
      setDepth(d: number) { g.depth = d; return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      setAlpha() { return g; },
      setPosition() { return g; },
      fillStyle() { ops.cmdBufferInts += 3; return g; },
      lineStyle() { ops.cmdBufferInts += 4; return g; },
      fillRect() { ops.fillRect += 1; ops.cmdBufferInts += 5; return g; },
      strokeRect() { ops.cmdBufferInts += 18; return g; },
      fillRoundedRect() { ops.fillRoundedRect += 1; ops.cmdBufferInts += 40; return g; },
      strokeRoundedRect() { ops.cmdBufferInts += 40; return g; },
      fillCircle() { ops.fillCircle += 1; ops.cmdBufferInts += 100; return g; },
      strokeCircle() { ops.strokeCircle += 1; ops.cmdBufferInts += 102; return g; },
      fillEllipse() { ops.fillEllipse += 1; ops.cmdBufferInts += 100; return g; },
      strokeEllipse() { ops.cmdBufferInts += 102; return g; },
      fillTriangle() { ops.fillTriangle += 1; ops.cmdBufferInts += 7; return g; },
      strokeTriangle() { ops.cmdBufferInts += 15; return g; },
      lineBetween() { ops.lineBetween += 1; ops.cmdBufferInts += 9; return g; },
      beginPath() { ops.beginPath += 1; ops.cmdBufferInts += 1; return g; },
      moveTo(x = 0, y = 0) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        ops.moveTo += 1;
        ops.cmdBufferInts += 3;
        return g;
      },
      lineTo(x = 0, y = 0) {
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        ops.lineTo += 1;
        ops.cmdBufferInts += 3;
        return g;
      },
      arc() { ops.arc += 1; ops.cmdBufferInts += 100; return g; },
      closePath() { ops.closePath += 1; ops.cmdBufferInts += 1; return g; },
      strokePath() { ops.strokePath += 1; ops.cmdBufferInts += 1; return g; },
      fillPath() { ops.fillPath += 1; ops.cmdBufferInts += 1; return g; },
      destroy() {},
    };
    return g;
  };

  let totalTextUploads = 0;
  const makeText = (_x: number, _y: number, initialText: string) => {
    const t = {
      text: initialText,
      style: { color: '#000', stroke: '#fff', strokeThickness: 2 },
      visible: true,
      depth: 0,
      x: 0,
      y: 0,
      width: 40,
      height: 16,
      uploadCount: 0,
      setText(next: string) {
        t.text = next;
        t.uploadCount += 1;
        totalTextUploads += 1;
        return t;
      },
      setColor() { return t; },
      setOrigin() { return t; },
      setDepth(d: number) { t.depth = d; return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(nx: number, ny: number) { t.x = nx; t.y = ny; return t; },
      setScale() { return t; },
      setAlpha() { return t; },
      setFontSize() { return t; },
      setFontFamily() { return t; },
      setStroke() { return t; },
      updateText() {
        t.uploadCount += 1;
        totalTextUploads += 1;
        return t;
      },
      setStyle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() {},
    };
    return t;
  };

  const makeImage = (x: number, y: number, key: string) => {
    const rec = { x, y, originX: 0.5, originY: 0.5, depth: 0, key, destroyed: false };
    createdImages.push(rec);
    const img = {
      x,
      y,
      visible: true,
      isTinted: false,
      texture: { key },
      setTexture(k: string) { img.texture.key = k; rec.key = k; return img; },
      setOrigin(ox = 0.5, oy?: number) { rec.originX = ox; rec.originY = oy ?? ox; return img; },
      setDepth(d: number) { rec.depth = d; return img; },
      setScrollFactor() { return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; rec.x = nx; rec.y = ny; return img; },
      setScale() { return img; },
      setDisplaySize() { return img; },
      setRotation() { return img; },
      setAlpha() { return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      setFlipX() { return img; },
      setBlendMode() { return img; },
      setSize() { return img; },
      setFillStyle() { return img; },
      setStrokeStyle() { return img; },
      destroy() { rec.destroyed = true; },
    };
    return img;
  };

  const makeContainer = () => {
    const c = {
      visible: true,
      add() { return c; },
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition() { return c; },
      setRotation() { return c; },
      setY() { return c; },
      setAlpha() { return c; },
      setScale() { return c; },
      destroy() {},
    };
    return c;
  };

  const mainCam = {
    width: 1280,
    height: 720,
    zoom: 1,
    scrollX: 160,
    scrollY: 240,
    setBounds() {},
    setZoom() {},
    centerOn() {},
    setScroll(x: number, y: number) {
      mainCam.scrollX = x;
      mainCam.scrollY = y;
    },
  };

  const scene = {
    cameras: { main: mainCam },
    scale: { width: 1280, height: 720 },
    textures: {
      exists: (k: string) =>
        enableBake && k.startsWith('courtyard_arch_') ? textureSet.has(k) : true,
    },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string) => makeText(x, y, txt),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      container: () => makeContainer(),
    },
  };

  return {
    scene,
    mainCam,
    bakedTextureCalls,
    createdImages,
    getTotalTextUploads: () => totalTextUploads,
    resetTextUploads: () => { totalTextUploads = 0; },
  };
}

function buildSwarmEnemies(count = 110): EnemyEntity[] {
  const list: EnemyEntity[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % 11;
    const row = Math.floor(i / 11);
    const x = 320 + col * 86;
    const y = 340 + row * 48;
    const isWatchman = i < 12;
    const isUmbrella = i >= 12 && i < 24;
    const isLanternGhost = i >= 24 && i < 32;
    const isElite = i >= 32 && i < 40;
    const isReflectingElite = isElite && i < 36;
    const kind = isWatchman
      ? 'night_watchman'
      : isUmbrella
        ? 'shadow_umbrella'
        : isLanternGhost
          ? 'lantern_ghost'
          : 'ink_spirit';
    list.push({
      id: 1000 + i,
      kind,
      x,
      y,
      vx: 65,
      vy: 30,
      knockVx: 0,
      knockVy: 0,
      radius: isElite ? 22 : 16,
      hp: 40,
      maxHp: 100,
      speed: 72,
      contactDamage: 8,
      elite: isElite,
      affixes: isReflectingElite ? ['reflecting'] : isElite ? ['swift'] : [],
      hitFlashTimer: 0,
      burnTimer: i < 64 ? 2.5 : 0,
      burnDps: i < 64 ? 10 : 0,
      burnTickAccum: 0,
      contagiousBurn: false,
      frozenTimer: 0,
      slowTimer: 0,
      slowFactor: 1,
      hasteTimer: i < 88 ? 2.0 : 0,
      wobblePhase: i * 0.3,
      inkMin: 1,
      inkMax: 2,
      attackCooldown: 0,
      facingAngle: 0.4,
      aiState: isLanternGhost ? 'fuse' : isWatchman && i < 6 ? 'telegraph' : 'chase',
      aiTimer: 0.35,
      telegraphRadius: isLanternGhost ? 84 : isWatchman ? 240 : 0,
      chargeDirX: 1,
      chargeDirY: 0,
      isSplitChild: false,
      reflectHitCount: isReflectingElite ? (i % 3) : 0,
      reflectCooldown: 0,
      reflectSilenceTimer: isReflectingElite && i === 35 ? 1.5 : 0,
      isBoss: false,
    });
  }
  return list;
}

describe('Swarm 80+ Render Performance Optimization', () => {
  it('eliminates strokeCircle/arc fallbacks and keeps fxGraphics, hazardGraphics & hpBarGraphics command counts tightly bounded under 110 mixed swarm enemies across high/medium/low', () => {
    const sim = new CombatSim({ seed: 'perf-swarm-110', night: 18, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const swarm = buildSwarmEnemies(110);

    const runTier = (quality: 'high' | 'medium' | 'low') => {
      const { scene } = createPerfStubScene();
      const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
      renderer.setGraphicsQuality(quality);
      const internal = renderer as unknown as {
        fxGraphics: PerfStubGraphics;
        hazardGraphics: PerfStubGraphics;
        hpBarGraphics: PerfStubGraphics;
        hurtRingTimer: number;
        hurtRingDuration: number;
        bossImpactRingTimer: number;
        bossImpactRingDuration: number;
        bossImpactRingX: number;
        bossImpactRingY: number;
        bossImpactRingMaxRadius: number;
        bossImpactRingIsExpose: boolean;
        spawnImpactSpark: (
          kind: 'hit' | 'spell' | 'crit' | 'kill' | 'heal',
          x: number,
          y: number,
          angle: number,
          color: number,
          isHeavy: boolean,
        ) => void;
      };

      const snap: CombatSnapshot = {
        ...baseSnap,
        night: 18,
        player: { ...baseSnap.player, x: 800, y: 600 },
        enemies: swarm,
        orbitals: [
          { id: 1, weaponIndex: 0, weaponId: 'paper_umbrella', weaponTier: 4, tier: 4, x: 880, y: 600, radius: 14, orbitRadius: 80, angle: 0.2, angularSpeed: 3.2, damage: 24, knockback: 90 },
          { id: 2, weaponIndex: 0, weaponId: 'paper_umbrella', weaponTier: 3, tier: 3, x: 720, y: 600, radius: 14, orbitRadius: 80, angle: 2.3, angularSpeed: 3.2, damage: 20, knockback: 90 },
          { id: 3, weaponIndex: 0, weaponId: 'paper_umbrella', weaponTier: 2, tier: 2, x: 800, y: 680, radius: 14, orbitRadius: 80, angle: 4.4, angularSpeed: 3.2, damage: 16, knockback: 90 },
        ],
      };

      // Populate 60 on-screen impact sparks + 12 off-screen sparks + active hurtRing & bossImpactRing
      for (let i = 0; i < 60; i++) {
        const kind = i < 6 ? 'crit' : i < 12 ? 'kill' : i < 16 ? 'heal' : i < 24 ? 'spell' : 'hit';
        internal.spawnImpactSpark(kind, 420 + (i % 10) * 70, 360 + Math.floor(i / 10) * 60, i * 0.4, 0xf2b35b, i < 8);
      }
      for (let i = 0; i < 12; i++) {
        internal.spawnImpactSpark('hit', -400, -400, 0, 0x1a1714, false);
      }
      internal.hurtRingDuration = 0.25;
      internal.hurtRingTimer = 0.15;
      internal.bossImpactRingDuration = 0.3;
      internal.bossImpactRingTimer = 0.2;
      internal.bossImpactRingX = 800;
      internal.bossImpactRingY = 520;
      internal.bossImpactRingMaxRadius = 100;
      internal.bossImpactRingIsExpose = true;

      renderer.resetTransientVfx(800, 600);
      // Re-seed sparks & rings right after resetTransientVfx so camera is anchored cleanly at (800, 600)
      for (let i = 0; i < 60; i++) {
        const kind = i < 6 ? 'crit' : i < 12 ? 'kill' : i < 16 ? 'heal' : i < 24 ? 'spell' : 'hit';
        internal.spawnImpactSpark(kind, 420 + (i % 10) * 70, 360 + Math.floor(i / 10) * 60, i * 0.4, 0xf2b35b, i < 8);
      }
      for (let i = 0; i < 12; i++) {
        internal.spawnImpactSpark('hit', -400, -400, 0, 0x1a1714, false);
      }
      internal.hurtRingDuration = 0.25;
      internal.hurtRingTimer = 0.15;
      internal.bossImpactRingDuration = 0.3;
      internal.bossImpactRingTimer = 0.2;
      internal.bossImpactRingX = 800;
      internal.bossImpactRingY = 520;
      internal.bossImpactRingMaxRadius = 100;
      internal.bossImpactRingIsExpose = true;

      renderer.render(snap, 1 / 60);

      const metrics = {
        fx: { ...internal.fxGraphics.ops },
        hazard: { ...internal.hazardGraphics.ops },
        hp: { ...internal.hpBarGraphics.ops },
      };
      renderer.destroy();
      return metrics;
    };

    const hi = runTier('high');
    const mid = runTier('medium');
    const lo = runTier('low');

    for (const m of [hi, mid, lo]) {
      // Zero 32-segment strokeCircle / arc fallbacks & zero earcut across all 3 hot dynamic layers
      for (const layer of [m.fx, m.hazard, m.hp]) {
        expect(layer.strokeCircle).toBe(0);
        expect(layer.arc).toBe(0);
        expect(layer.fillCircle).toBe(0);
        expect(layer.fillEllipse).toBe(0);
        expect(layer.fillRoundedRect).toBe(0);
        expect(layer.fillPath).toBe(0);
      }
      // Burning sparks use compact fillRect instead of 2-triangle fillDiamondFast -> 0 triangles on hpBarGraphics
      expect(m.hp.fillTriangle).toBe(0);
      // Still draws crisp rings/arcs & HP bars (never accidentally turned blank)
      expect(m.fx.strokePath).toBeGreaterThan(8);
      expect(m.hazard.strokePath).toBeGreaterThan(20);
      expect(m.hp.fillRect).toBeGreaterThan(100);
    }

    // Strict command-buffer reductions compared to pre-optimization (fx 6,974 / hazard 4,953 live / ~11,500 synthetic / hp 4,776)
    expect(hi.fx.cmdBufferInts).toBeLessThan(2000);
    expect(mid.fx.cmdBufferInts).toBeLessThan(hi.fx.cmdBufferInts);
    expect(lo.fx.cmdBufferInts).toBeLessThan(mid.fx.cmdBufferInts);
    expect(lo.fx.cmdBufferInts).toBeLessThan(900);

    expect(hi.hazard.cmdBufferInts).toBeLessThan(3800);
    expect(mid.hazard.cmdBufferInts).toBeLessThan(hi.hazard.cmdBufferInts);
    expect(lo.hazard.cmdBufferInts).toBeLessThan(mid.hazard.cmdBufferInts);
    expect(lo.hazard.cmdBufferInts).toBeLessThan(2000);

    // Compact 2-rect/1-rect swarm HP bars + fillRect burn sparks keep hpBarGraphics well below pre-opt 4,776
    expect(hi.hp.cmdBufferInts).toBeLessThan(2600);
    expect(mid.hp.cmdBufferInts).toBeLessThan(hi.hp.cmdBufferInts);
    expect(lo.hp.cmdBufferInts).toBeLessThan(mid.hp.cmdBufferInts);
  });

  it('guards drawArcFast cleanly against non-finite inputs, tiny radii, zero spans & low segments', () => {
    const { scene } = createPerfStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const internal = renderer as unknown as {
      fxGraphics: PerfStubGraphics;
      drawArcFast: (
        g: PerfStubGraphics,
        cx: number,
        cy: number,
        r: number,
        startAngle: number,
        endAngle: number,
        segments?: number,
      ) => void;
    };
    const g = internal.fxGraphics;
    g.clear();

    // Invalid inputs -> zero draw commands
    internal.drawArcFast(g, Number.NaN, 100, 30, 0, 1.5, 6);
    internal.drawArcFast(g, 100, Number.POSITIVE_INFINITY, 30, 0, 1.5, 6);
    internal.drawArcFast(g, 100, 100, 0.05, 0, 1.5, 6);
    internal.drawArcFast(g, 100, 100, Number.NaN, 0, 1.5, 6);
    internal.drawArcFast(g, 100, 100, 30, 1.0, 1.0, 6);
    internal.drawArcFast(g, 100, 100, 30, 0, Number.NaN, 6);
    internal.drawArcFast(g, 100, 100, 30, 0, 1.5, Number.NaN);
    expect(g.ops.beginPath).toBe(0);
    expect(g.ops.strokePath).toBe(0);

    // Valid 6-segment arc -> exact 1 beginPath + 1 moveTo + 6 lineTo + 1 strokePath, 0 Phaser g.arc()
    internal.drawArcFast(g, 200, 200, 40, -1.0, 1.0, 6);
    expect(g.ops.arc).toBe(0);
    expect(g.ops.beginPath).toBe(1);
    expect(g.ops.moveTo).toBe(1);
    expect(g.ops.lineTo).toBe(6);
    expect(g.ops.strokePath).toBe(1);

    // Segments < 2 safely clamps to 2
    g.clear();
    internal.drawArcFast(g, 200, 200, 40, 0, 1.2, 0);
    expect(g.ops.lineTo).toBe(2);
    expect(g.ops.strokePath).toBe(1);

    renderer.destroy();
  });

  it('bakes static courtyardGraphics to a single cached texture when generateTexture is available, reuses it across instances without VRAM leak, and destroys cleanly', () => {
    const sharedTextures = new Set<string>();

    // First instance: generates texture once, mounts depth-2 origin(0,0) image, clears & hides courtyardGraphics
    const s1 = createPerfStubScene({ enableGenerateTexture: true, sharedTextures });
    const r1 = new ArenaRenderer(s1.scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const int1 = r1 as unknown as {
      courtyardGraphics: PerfStubGraphics;
      courtyardBakedImage: unknown;
    };
    expect(s1.bakedTextureCalls).toEqual([
      { key: 'courtyard_arch_1600x1200_48', w: 1600, h: 1200 },
    ]);
    expect(int1.courtyardGraphics.visible).toBe(false);
    expect(int1.courtyardGraphics.ops.cmdBufferInts).toBe(0);
    expect(int1.courtyardBakedImage).not.toBeNull();
    const bakedImg1 = s1.createdImages.find((img) => img.key === 'courtyard_arch_1600x1200_48');
    expect(bakedImg1).toBeDefined();
    expect(bakedImg1!.x).toBe(0);
    expect(bakedImg1!.y).toBe(0);
    expect(bakedImg1!.originX).toBe(0);
    expect(bakedImg1!.originY).toBe(0);
    expect(bakedImg1!.depth).toBe(2);

    r1.destroy();
    expect(bakedImg1!.destroyed).toBe(true);
    expect(int1.courtyardBakedImage).toBeNull();

    // Second instance sharing textures: reuses cached texture key WITHOUT re-calling generateTexture!
    const s2 = createPerfStubScene({ enableGenerateTexture: true, sharedTextures });
    const r2 = new ArenaRenderer(s2.scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    const int2 = r2 as unknown as {
      courtyardGraphics: PerfStubGraphics;
      courtyardBakedImage: unknown;
    };
    expect(s2.bakedTextureCalls.length).toBe(0);
    expect(int2.courtyardGraphics.visible).toBe(false);
    expect(int2.courtyardGraphics.ops.cmdBufferInts).toBe(0);
    expect(int2.courtyardBakedImage).not.toBeNull();
    r2.destroy();

    // Headless environment without generateTexture: falls back cleanly to courtyardGraphics
    const sFallback = createPerfStubScene({ enableGenerateTexture: false });
    const rFallback = new ArenaRenderer(
      sFallback.scene as unknown as Phaser.Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const intFallback = rFallback as unknown as {
      courtyardGraphics: PerfStubGraphics;
      courtyardBakedImage: unknown;
    };
    expect(intFallback.courtyardBakedImage).toBeNull();
    expect(intFallback.courtyardGraphics.visible).toBe(true);
    expect(intFallback.courtyardGraphics.ops.cmdBufferInts).toBeGreaterThan(0);
    rFallback.destroy();
  });

  it('throttles batch non-crit swarm floating texts when activeFloatingCount >= 16 while preserving crits, Boss hits, existing-target merges, heal & dash cues', () => {
    const runBatchCheck = (quality: 'high' | 'medium' | 'low', expectedNonCritCap: number) => {
      const stub = createPerfStubScene();
      const renderer = new ArenaRenderer(
        stub.scene as unknown as Phaser.Scene,
        DEFAULT_ARENA_CONFIG,
      );
      renderer.setGraphicsQuality(quality);

      const sim = new CombatSim({
        seed: `perf-text-${quality}`,
        night: PAPER_JUDGE_NIGHT,
        startingWeapons: [],
        startingStats: { maxHp: 50_000 },
      });
      const boss = sim.spawnBoss(PAPER_JUDGE_ID, 800, 460);
      const snapWithBoss = sim.getSnapshot();

      // Seed 18 active non-major floating texts (enemyId 1..18) so activeFloatingCount >= 16
      const seedEvents: SimEvent[] = [];
      for (let i = 1; i <= 18; i++) {
        seedEvents.push({
          type: 'damage_dealt',
          tick: 1,
          enemyId: i,
          x: 600 + i * 10,
          y: 500,
          amount: 12,
          crit: false,
          isSpell: quality === 'low', // ensures active slots exist even on low quality
        });
      }
      renderer.onSimEvents(seedEvents, snapWithBoss.boss);
      stub.resetTextUploads();

      // Now fire a 60-mob non-crit AoE spell hit batch (IDs 100..159) + 2 crits (IDs 200, 201) + 1 Boss hit
      const batch: SimEvent[] = [];
      for (let i = 0; i < 60; i++) {
        batch.push({
          type: 'damage_dealt',
          tick: 2,
          enemyId: 100 + i,
          x: 500 + (i % 10) * 40,
          y: 480 + Math.floor(i / 10) * 30,
          amount: 45,
          crit: false,
          isSpell: true,
          element: 'ember',
        });
      }
      batch.push(
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: 200,
          x: 720,
          y: 520,
          amount: 180,
          crit: true,
          isSpell: true,
          element: 'thunder',
        },
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: 201,
          x: 760,
          y: 520,
          amount: 195,
          crit: true,
          isSpell: false,
        },
        {
          type: 'damage_dealt',
          tick: 2,
          enemyId: boss.id,
          x: boss.x,
          y: boss.y,
          amount: 140,
          crit: false,
          isSpell: true,
          element: 'frost',
        },
      );

      renderer.onSimEvents(batch, snapWithBoss.boss);
      const uploads = stub.getTotalTextUploads();
      // Exact cap: expectedNonCritCap non-crit swarm hits + 2 crits + 1 Boss hit!
      expect(uploads).toBe(expectedNonCritCap + 3);

      // Verify heal & empty-dash cue are NEVER throttled
      stub.resetTextUploads();
      renderer.showPlayerHeal(800, 600, 15);
      renderer.showDashRechargingCue(800, 600);
      expect(stub.getTotalTextUploads()).toBe(2);

      // Verify existing mergeable target (high/medium) still merges even when batch non-crit budget is saturated
      if (quality !== 'low') {
        const internal = renderer as unknown as {
          floatingNumbers: Array<{ active: boolean; enemyId: number; accumulatedAmount: number; isMajor: boolean }>;
        };
        const existingTarget = internal.floatingNumbers.find((f) => f.active && !f.isMajor && f.enemyId === 1);
        expect(existingTarget).toBeDefined();
        const beforeAmt = existingTarget!.accumulatedAmount;
        const mergeBatch: SimEvent[] = [];
        for (let i = 0; i < 12; i++) {
          mergeBatch.push({
            type: 'damage_dealt',
            tick: 3,
            enemyId: 300 + i,
            x: 620,
            y: 520,
            amount: 20,
            crit: false,
            isSpell: false,
          });
        }
        // Append hit on existing target enemyId=1 AFTER budget is already exhausted -> must still merge!
        mergeBatch.push({
          type: 'damage_dealt',
          tick: 3,
          enemyId: 1,
          x: 610,
          y: 500,
          amount: 33,
          crit: false,
          isSpell: false,
        });
        renderer.onSimEvents(mergeBatch, snapWithBoss.boss);
        expect(existingTarget!.accumulatedAmount).toBe(beforeAmt + 33);
      }

      renderer.destroy();
    };

    runBatchCheck('high', 5);
    runBatchCheck('medium', 3);
    runBatchCheck('low', 2);
  });

  it('bounds dense 15-shockwave chain bursts with zero g.arc fallbacks and keeps adaptive combat overlay sync 0ms-responsive on discrete changes', () => {
    const { scene } = createPerfStubScene();
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, DEFAULT_ARENA_CONFIG);
    renderer.setGraphicsQuality('high');
    const sim = new CombatSim({ seed: 'perf-shock-15', night: 18, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const shockwaves: CombatSnapshot['shockwaves'] = Array.from({ length: 15 }, (_, i) => ({
      id: 500 + i,
      kind: i < 9 ? 'lantern_counter_blast' : i < 11 ? 'reflect_silenced' : i < 13 ? 'dual_lantern_clearer' : 'inkstone_slam',
      x: 520 + (i % 5) * 140,
      y: 440 + Math.floor(i / 5) * 120,
      radius: 95,
      timer: 0.16,
      duration: 0.32,
      weaponTier: 3,
    }));
    renderer.render({ ...baseSnap, night: 18, shockwaves }, 1 / 60);
    const fxOps = (renderer as unknown as { fxGraphics: PerfStubGraphics }).fxGraphics.ops;
    expect(fxOps.arc).toBe(0);
    expect(fxOps.strokeCircle).toBe(0);
    expect(fxOps.fillCircle).toBe(0);
    expect(fxOps.cmdBufferInts).toBeLessThan(2600);
    renderer.destroy();

    // Adaptive overlay sync gate: immediate flush on any discrete/forced/modal/dirty change, throttled on steady-state swarm frames
    const steadySwarm = {
      force: false,
      inActiveCombat: true,
      buildDrawerOpen: false,
      replaying: false,
      elapsedSinceLastSyncSec: 0.016,
      enemyCount: 110,
      discreteChanged: false,
      rectsDirty: false,
    };
    expect(shouldSyncCombatOverlayThisFrame(steadySwarm)).toBe(false);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, elapsedSinceLastSyncSec: 0.075 })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, enemyCount: 12, elapsedSinceLastSyncSec: 0.034 })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, discreteChanged: true })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, rectsDirty: true })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, force: true })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, buildDrawerOpen: true })).toBe(true);
    expect(shouldSyncCombatOverlayThisFrame({ ...steadySwarm, elapsedSinceLastSyncSec: Number.NaN })).toBe(false);
  });
});
