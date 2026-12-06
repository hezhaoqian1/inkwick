import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { PALETTE, type SimEvent } from '../src/sim/contracts';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';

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
import { ArenaScene, hasHandDockThreat } from '../src/scenes/ArenaScene';

interface FillStyleCall {
  color: number;
  alpha: number;
}

interface LineStyleCall {
  width: number;
  color: number;
  alpha: number;
}

interface FillRectCall {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

interface FillTriangleBatch {
  color: number;
  alpha: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  count: number;
}

interface RecordedGraphics {
  fillStyles: FillStyleCall[];
  lineStyles: LineStyleCall[];
  fillRects: FillRectCall[];
  fillTriangleBatches: FillTriangleBatch[];
}

interface RecordedImage {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  visible: boolean;
  alpha: number;
  tint: number;
  isTinted: boolean;
  tintFill: boolean;
  texture: { key: string };
}

interface CameraBoundsCall {
  x: number;
  y: number;
  width: number;
  height: number;
  bottomMargin: number;
}

function rgbLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function makeFluentProxy<T extends Record<string, unknown>>(base: T): T {
  const proxy = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (
        typeof prop === 'string' &&
        (prop.startsWith('set') ||
          prop.startsWith('clear') ||
          prop === 'destroy' ||
          prop === 'add')
      ) {
        return () => proxy;
      }
      return undefined;
    },
  });
  return proxy;
}

function createStubScene(arenaHeight = DEFAULT_ARENA_CONFIG.height) {
  const texturesMap = new Set<string>();
  const boundsCalls: CameraBoundsCall[] = [];

  const cam = {
    width: 1280,
    height: 720,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    worldView: {
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
      left: 0,
      right: 1280,
      top: 0,
      bottom: 720,
    },
    setBounds(x: number, y: number, width: number, height: number) {
      boundsCalls.push({
        x,
        y,
        width,
        height,
        bottomMargin: y + height - arenaHeight - 28,
      });
    },
    setScroll(x: number, y: number) {
      this.scrollX = x;
      this.scrollY = y;
      this.worldView.x = x;
      this.worldView.y = y;
      this.worldView.left = x;
      this.worldView.right = x + this.width;
      this.worldView.top = y;
      this.worldView.bottom = y + this.height;
    },
    centerOn() {},
    setBackgroundColor() {},
    setZoom(z: number) {
      this.zoom = z;
    },
  };

  const makeGraphics = () => {
    let curFillColor = 0;
    let curFillAlpha = 1;
    let activeTriBatch: FillTriangleBatch | null = null;
    const fillStyles: FillStyleCall[] = [];
    const lineStyles: LineStyleCall[] = [];
    const fillRects: FillRectCall[] = [];
    const fillTriangleBatches: FillTriangleBatch[] = [];

    return makeFluentProxy({
      visible: true,
      fillStyles,
      lineStyles,
      fillRects,
      fillTriangleBatches,
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      clear() {
        fillStyles.length = 0;
        lineStyles.length = 0;
        fillRects.length = 0;
        fillTriangleBatches.length = 0;
        activeTriBatch = null;
        return this;
      },
      lineStyle(width: number, color: number, alpha = 1) {
        lineStyles.push({ width, color, alpha });
        return this;
      },
      fillStyle(color: number, alpha = 1) {
        curFillColor = color;
        curFillAlpha = alpha;
        activeTriBatch = null;
        fillStyles.push({ color, alpha });
        return this;
      },
      beginPath() {
        return this;
      },
      moveTo() {
        return this;
      },
      lineTo() {
        return this;
      },
      closePath() {
        return this;
      },
      strokePath() {
        return this;
      },
      fillPath() {
        return this;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fillRects.push({ x, y, w, h, color: curFillColor, alpha: curFillAlpha });
        return this;
      },
      strokeRect() {
        return this;
      },
      fillRoundedRect() {
        return this;
      },
      strokeRoundedRect() {
        return this;
      },
      fillCircle() {
        return this;
      },
      strokeCircle() {
        return this;
      },
      fillEllipse() {
        return this;
      },
      strokeEllipse() {
        return this;
      },
      fillPoints() {
        return this;
      },
      strokePoints() {
        return this;
      },
      fillTriangle(
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        x2: number,
        y2: number,
      ) {
        if (!activeTriBatch) {
          activeTriBatch = {
            color: curFillColor,
            alpha: curFillAlpha,
            minX: Infinity,
            maxX: -Infinity,
            minY: Infinity,
            maxY: -Infinity,
            count: 0,
          };
          fillTriangleBatches.push(activeTriBatch);
        }
        activeTriBatch.minX = Math.min(activeTriBatch.minX, x0, x1, x2);
        activeTriBatch.maxX = Math.max(activeTriBatch.maxX, x0, x1, x2);
        activeTriBatch.minY = Math.min(activeTriBatch.minY, y0, y1, y2);
        activeTriBatch.maxY = Math.max(activeTriBatch.maxY, y0, y1, y2);
        activeTriBatch.count += 1;
        return this;
      },
      strokeTriangle() {
        return this;
      },
      arc() {
        return this;
      },
      lineBetween() {
        return this;
      },
    });
  };

  const makeImage = (texKey = '') =>
    makeFluentProxy({
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      visible: true,
      alpha: 1,
      tint: 0xffffff,
      isTinted: false,
      tintFill: false,
      texture: { key: texKey },
      setTexture(k: string) {
        this.texture = { key: k };
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setScale(x: number, y?: number) {
        this.scaleX = x;
        this.scaleY = y ?? x;
        return this;
      },
      setRotation(r: number) {
        this.rotation = r;
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setTint(color: number) {
        this.tint = color;
        this.isTinted = true;
        this.tintFill = false;
        return this;
      },
      setTintFill(color: number) {
        this.tint = color;
        this.isTinted = true;
        this.tintFill = true;
        return this;
      },
      clearTint() {
        this.tint = 0xffffff;
        this.isTinted = false;
        this.tintFill = false;
        return this;
      },
    });

  const makeText = (initText = '', initStyle?: Record<string, unknown>) =>
    makeFluentProxy({
      x: 0,
      y: 0,
      originX: 0.5,
      originY: 0.5,
      text: initText,
      width: Math.max(40, initText.length * 14),
      height: 24,
      visible: true,
      alpha: 1,
      style: {
        color: typeof initStyle?.color === 'string' ? initStyle.color : '#222222',
        stroke: typeof initStyle?.stroke === 'string' ? initStyle.stroke : '#000000',
        strokeThickness:
          typeof initStyle?.strokeThickness === 'number'
            ? initStyle.strokeThickness
            : 2,
        fontSize:
          typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setOrigin(ox = 0.5, oy = ox) {
        this.originX = ox;
        this.originY = oy;
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setText(s: string) {
        this.text = s;
        this.width = Math.max(40, s.length * 14);
        return this;
      },
      setColor(c: string) {
        (this.style as Record<string, unknown>).color = c;
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
    });

  const makeContainer = () =>
    makeFluentProxy({
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      list: [],
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setAlpha(a: number) {
        this.alpha = a;
        return this;
      },
    });

  const scene = {
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
    textures: {
      exists: (k: string) => texturesMap.has(k),
      createCanvas: () => null,
      remove: (k: string) => {
        texturesMap.delete(k);
      },
      addCanvas: (k: string) => {
        texturesMap.add(k);
      },
      generate: (k: string) => {
        texturesMap.add(k);
      },
    },
    add: {
      graphics: makeGraphics,
      image: (_x: number, _y: number, k?: string) => makeImage(k ?? ''),
      tileSprite: (_x: number, _y: number, _w: number, _h: number, k?: string) =>
        makeImage(k ?? ''),
      rectangle: () => makeImage(''),
      text: (_x: number, _y: number, t: string, s?: Record<string, unknown>) =>
        makeText(t, s),
      container: makeContainer,
    },
  };

  return { scene: scene as unknown as Phaser.Scene, cam, boundsCalls };
}

describe('[CORE-02 P1] Boss hurt-flash silhouette preservation & N20 south Ink Sea / HandUI readability', () => {
  it('Paper Judge hurt-flash uses multiplicative warm tint (no tintFill whiteout) while preserving squash-stretch > 1.04', () => {
    const { scene } = createStubScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({
      seed: 'core02-paper-judge-flash',
      night: 7,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('paper_judge', 800, 600);
    const baseSnap = sim.getSnapshot();
    renderer.resetTransientVfx(800, 600);

    // 1) Normal hitFlashTimer = 0.08
    const normalFlashSnap: CombatSnapshot = {
      ...baseSnap,
      night: 7,
      phase: 'combat',
      player: { ...baseSnap.player, x: 800, y: 660 },
      enemies: [{ ...bossEntity, x: 800, y: 600, hitFlashTimer: 0.08, frozenTimer: 0 }],
      boss: baseSnap.boss
        ? { ...baseSnap.boss, phaseTransitionTimer: 0, exposeTimer: 0 }
        : null,
    };

    renderer.render(normalFlashSnap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      bossBodySprite: RecordedImage;
      bossBrushSprite: RecordedImage;
      bossTabletSprite: RecordedImage;
    };

    for (const part of [
      internal.bossBodySprite,
      internal.bossBrushSprite,
      internal.bossTabletSprite,
    ]) {
      expect(part.visible).toBe(true);
      expect(part.tintFill).toBe(false);
      expect(part.isTinted).toBe(true);
      expect(part.tint).not.toBe(0xffffff);
    }
    expect(internal.bossBodySprite.scaleX / internal.bossBodySprite.scaleY).toBeGreaterThan(
      1.04,
    );

    // 2) Heavy expose punish flash must also avoid setTintFill whiteout
    const exposedBoss = baseSnap.boss
      ? {
          ...baseSnap.boss,
          phaseTransitionTimer: 0,
          exposeTimer: 0.65,
          exposeDuration: 0.9,
        }
      : null;
    const heavyHitEvents: SimEvent[] = [
      {
        type: 'damage_dealt',
        tick: 120,
        enemyId: bossEntity.id,
        x: 800,
        y: 600,
        amount: Math.round(bossEntity.maxHp * 0.16),
        crit: true,
        element: 'ember',
        isSpell: true,
      },
    ];
    renderer.onSimEvents(heavyHitEvents, exposedBoss);
    renderer.render(
      {
        ...normalFlashSnap,
        boss: exposedBoss,
      },
      1 / 60,
      [],
      null,
    );

    for (const part of [
      internal.bossBodySprite,
      internal.bossBrushSprite,
      internal.bossTabletSprite,
    ]) {
      expect(part.tintFill).toBe(false);
      expect(part.isTinted).toBe(true);
      expect(part.tint).not.toBe(0xffffff);
    }
    expect(internal.bossBodySprite.scaleX / internal.bossBodySprite.scaleY).toBeGreaterThan(
      1.04,
    );

    renderer.destroy();
  });

  it('Thousand Lantern Pavilion (N14) hurt-flash retains dark struck-bronze/charcoal body fill with warm rim highlight', () => {
    const whiteoutColors = new Set([0xfffaf0, 0xfff3d6, 0xffffff]);
    const { scene } = createStubScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({
      seed: 'core02-pavilion-flash',
      night: 14,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('thousand_lantern_pavilion', 800, 600);
    const baseSnap = sim.getSnapshot();
    renderer.resetTransientVfx(800, 600);

    const flashSnap: CombatSnapshot = {
      ...baseSnap,
      night: 14,
      phase: 'combat',
      player: { ...baseSnap.player, x: 800, y: 660 },
      enemies: [{ ...bossEntity, x: 800, y: 600, hitFlashTimer: 0.08, frozenTimer: 0 }],
      boss: baseSnap.boss
        ? { ...baseSnap.boss, phaseTransitionTimer: 0, exposeTimer: 0 }
        : null,
    };
    renderer.render(flashSnap, 1 / 60, [], null);

    const { bossPavilionGraphics } = renderer as unknown as {
      bossPavilionGraphics: RecordedGraphics;
    };

    const bodyChamberRects = bossPavilionGraphics.fillRects.filter((r) => r.w >= 50);
    expect(bodyChamberRects.length).toBeGreaterThanOrEqual(3);
    for (const rect of bodyChamberRects) {
      expect(whiteoutColors.has(rect.color)).toBe(false);
      expect(rgbLuminance(rect.color)).toBeLessThan(120);
    }
    expect(
      bossPavilionGraphics.fillStyles.some((f) => whiteoutColors.has(f.color)),
    ).toBe(false);
    expect(
      bossPavilionGraphics.lineStyles.some((l) => l.color === PALETTE.lanternWarm),
    ).toBe(true);

    renderer.destroy();
  });

  it('Ink Sea Lord (N20) hurt-flash retains dark struck-bronze/charcoal vortex core fill with warm rim highlight', () => {
    const whiteoutColors = new Set([0xfffaf0, 0xfff3d6, 0xffffff]);
    const { scene } = createStubScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({
      seed: 'core02-ink-sea-lord-flash',
      night: 20,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('ink_sea_lord', 800, 600);
    const baseSnap = sim.getSnapshot();
    renderer.resetTransientVfx(800, 600);

    const flashSnap: CombatSnapshot = {
      ...baseSnap,
      night: 20,
      phase: 'combat',
      player: { ...baseSnap.player, x: 800, y: 660 },
      enemies: [{ ...bossEntity, x: 800, y: 600, hitFlashTimer: 0.08, frozenTimer: 0 }],
      boss: baseSnap.boss
        ? {
            ...baseSnap.boss,
            phase: 2,
            phaseTransitionTimer: 0,
            exposeTimer: 0,
            inkSeaInset: 110,
            inkSeaTargetInset: 110,
          }
        : null,
    };
    // Advance past 0.55s ink-sea emergence animation so Boss is at full combat scale (entScale === 1)
    for (let i = 0; i < 8; i++) {
      renderer.render(flashSnap, 0.1, [], null);
    }

    const { bossInkSeaGraphics } = renderer as unknown as {
      bossInkSeaGraphics: RecordedGraphics;
    };

    const coreBatches = bossInkSeaGraphics.fillTriangleBatches.filter(
      (b) => b.maxX - b.minX >= bossEntity.radius * 1.4,
    );
    expect(coreBatches.length).toBeGreaterThanOrEqual(1);
    for (const batch of coreBatches) {
      expect(whiteoutColors.has(batch.color)).toBe(false);
      expect(rgbLuminance(batch.color)).toBeLessThan(120);
    }
    expect(
      bossInkSeaGraphics.fillStyles.some((f) => whiteoutColors.has(f.color)),
    ).toBe(false);
    expect(
      bossInkSeaGraphics.lineStyles.some((l) => l.color === PALETTE.lanternWarm),
    ).toBe(true);

    renderer.destroy();
  });

  it('Night 20 shrinks effective south camera margin when inkSeaInset=185 (keeping player above HandUI dock) and restores 216px when inkSeaInset=0', () => {
    const { scene, cam, boundsCalls } = createStubScene(DEFAULT_ARENA_CONFIG.height);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    // (a) Night 20 Phase 3 with inkSeaInset = 185 and player near south sanctuary edge
    const simN20 = new CombatSim({
      seed: 'core02-n20-south-cam',
      night: 20,
      startingWeapons: [],
    });
    const bossN20 = simN20.spawnBoss('ink_sea_lord', 800, 860);
    const baseN20 = simN20.getSnapshot();
    const southPlayerY = DEFAULT_ARENA_CONFIG.height - 185 - 40; // 975
    renderer.resetTransientVfx(800, southPlayerY);

    const n20Snap: CombatSnapshot = {
      ...baseN20,
      night: 20,
      phase: 'combat',
      player: { ...baseN20.player, x: 800, y: southPlayerY },
      enemies: [{ ...bossN20, x: 800, y: 860, bossPhase: 3 }],
      boss: baseN20.boss
        ? {
            ...baseN20.boss,
            bossId: 'ink_sea_lord',
            phase: 3,
            phaseTransitionTimer: 0,
            inkSeaInset: 185,
            inkSeaTargetInset: 185,
          }
        : null,
    };

    for (let i = 0; i < 45; i++) {
      renderer.render(n20Snap, 1 / 60, [], null);
    }

    expect(boundsCalls.length).toBeGreaterThan(0);
    const n20Bounds = boundsCalls[boundsCalls.length - 1]!;
    // Effective bottom margin shrinks from 216 down to <= 60 (e.g. Math.max(24, 216 - 185) = 31)
    expect(n20Bounds.bottomMargin).toBeLessThanOrEqual(60);
    expect(n20Bounds.bottomMargin).toBeGreaterThanOrEqual(16);

    // Camera scroll must not expose a 185px pitch-black void shelf below arena.height
    const voidBelowArenaPx = cam.scrollY + cam.height - DEFAULT_ARENA_CONFIG.height;
    expect(voidBelowArenaPx).toBeLessThanOrEqual(60);

    // Player near the south sanctuary edge still clears the bottom HandUI dock (y <= 504)
    const playerScreenY = southPlayerY - cam.scrollY;
    expect(playerScreenY + n20Snap.player.radius).toBeLessThanOrEqual(504);

    // (b) When inkSeaInset = 0 (Night 7 / Night 11), effective bottom margin remains 216px (REPRO-4 clearance)
    const simN11 = new CombatSim({
      seed: 'core02-n11-south-cam',
      night: 11,
      startingWeapons: [],
    });
    const baseN11 = simN11.getSnapshot();
    const southWallPlayerY =
      DEFAULT_ARENA_CONFIG.height -
      DEFAULT_ARENA_CONFIG.wallInset -
      baseN11.player.radius; // 1136
    renderer.resetTransientVfx(800, southWallPlayerY);

    const n11Snap: CombatSnapshot = {
      ...baseN11,
      night: 11,
      phase: 'combat',
      player: { ...baseN11.player, x: 800, y: southWallPlayerY },
      enemies: [],
      boss: null,
    };
    for (let i = 0; i < 30; i++) {
      renderer.render(n11Snap, 1 / 60, [], null);
    }

    const n11Bounds = boundsCalls[boundsCalls.length - 1]!;
    expect(n11Bounds.bottomMargin).toBe(216);
    expect(southWallPlayerY - cam.scrollY + n11Snap.player.radius).toBeLessThanOrEqual(
      504,
    );

    // Night 7 Boss (inkSeaInset = 0 / undefined) also keeps full 216px south margin
    const simN7 = new CombatSim({
      seed: 'core02-n7-south-cam',
      night: 7,
      startingWeapons: [],
    });
    const bossN7 = simN7.spawnBoss('paper_judge', 800, 600);
    const baseN7 = simN7.getSnapshot();
    renderer.resetTransientVfx(800, southWallPlayerY);
    renderer.render(
      {
        ...baseN7,
        night: 7,
        phase: 'combat',
        player: { ...baseN7.player, x: 800, y: southWallPlayerY },
        enemies: [{ ...bossN7, x: 800, y: 600 }],
      },
      1 / 60,
      [],
      null,
    );
    const n7Bounds = boundsCalls[boundsCalls.length - 1]!;
    expect(n7Bounds.bottomMargin).toBe(216);

    renderer.destroy();
  });

  it('Night 20 south Ink Sea band deeper than safeMaxY + 42 (behind HandUI dock) uses attenuated alpha <= 0.35', () => {
    const { scene } = createStubScene(DEFAULT_ARENA_CONFIG.height);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({
      seed: 'core02-n20-south-sea-alpha',
      night: 20,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('ink_sea_lord', 800, 600);
    const baseSnap = sim.getSnapshot();
    const inset = 185;
    const wi = DEFAULT_ARENA_CONFIG.wallInset;
    const innerW = DEFAULT_ARENA_CONFIG.width - wi * 2;
    const safeMaxY = DEFAULT_ARENA_CONFIG.height - wi - inset; // 967
    renderer.resetTransientVfx(800, DEFAULT_ARENA_CONFIG.height - inset - 40);

    const snap: CombatSnapshot = {
      ...baseSnap,
      night: 20,
      phase: 'combat',
      player: {
        ...baseSnap.player,
        x: 800,
        y: DEFAULT_ARENA_CONFIG.height - inset - 40,
      },
      enemies: [{ ...bossEntity, x: 800, y: 600, bossPhase: 3 }],
      boss: baseSnap.boss
        ? {
            ...baseSnap.boss,
            bossId: 'ink_sea_lord',
            phase: 3,
            phaseTransitionTimer: 0,
            inkSeaInset: inset,
            inkSeaTargetInset: inset,
          }
        : null,
    };

    renderer.render(snap, 1 / 60, [], null);

    const { hazardGraphics } = renderer as unknown as {
      hazardGraphics: RecordedGraphics;
    };

    const wideInkSeaRects = hazardGraphics.fillRects.filter(
      (r) => r.color === PALETTE.nightInk && r.w >= innerW * 0.8,
    );
    const topShoreRects = wideInkSeaRects.filter(
      (r) => r.y <= wi + 10 && r.y + r.h >= wi + 10,
    );
    expect(topShoreRects.length).toBeGreaterThan(0);
    const topBandAlpha = Math.max(...topShoreRects.map((r) => r.alpha));
    expect(topBandAlpha).toBeGreaterThan(0.5);

    const deepSouthRects = wideInkSeaRects.filter(
      (r) => r.y + r.h > safeMaxY + 42 && r.y < DEFAULT_ARENA_CONFIG.height - wi,
    );
    expect(deepSouthRects.length).toBeGreaterThan(0);
    for (const r of deepSouthRects) {
      expect(r.alpha).toBeLessThanOrEqual(0.35);
      expect(r.alpha).toBeLessThan(topBandAlpha);
    }

    renderer.destroy();
  });

  it('Night 20 bottom endgame-pressure vignette strip is attenuated relative to top and side strips', () => {
    const { scene } = createStubScene(DEFAULT_ARENA_CONFIG.height);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({
      seed: 'core02-n20-bottom-vignette',
      night: 20,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('ink_sea_lord', 800, 600);
    const baseSnap = sim.getSnapshot();
    const inset = 185;
    renderer.resetTransientVfx(800, DEFAULT_ARENA_CONFIG.height - inset - 40);

    const snap: CombatSnapshot = {
      ...baseSnap,
      night: 20,
      phase: 'combat',
      player: {
        ...baseSnap.player,
        x: 800,
        y: DEFAULT_ARENA_CONFIG.height - inset - 40,
      },
      enemies: [{ ...bossEntity, x: 800, y: 600, bossPhase: 3 }],
      boss: baseSnap.boss
        ? {
            ...baseSnap.boss,
            bossId: 'ink_sea_lord',
            phase: 3,
            phaseTransitionTimer: 0,
            inkSeaInset: inset,
            inkSeaTargetInset: inset,
          }
        : null,
    };

    renderer.render(snap, 1 / 60, [], null);

    const { endgamePressureGraphics } = renderer as unknown as {
      endgamePressureGraphics: RecordedGraphics;
    };

    const pressureInkRects = endgamePressureGraphics.fillRects.filter(
      (r) => r.color === PALETTE.nightInk,
    );
    const topVignetteRects = pressureInkRects.filter(
      (r) => r.x === 0 && r.y === 0 && r.w === 1280 && r.h < 360,
    );
    const bottomVignetteRects = pressureInkRects.filter(
      (r) => r.x === 0 && r.y >= 360 && r.w === 1280 && r.y + r.h >= 719,
    );
    const leftSideVignetteRects = pressureInkRects.filter(
      (r) => r.x === 0 && r.w < 640 && r.h > 280,
    );

    const topAlphaSum = topVignetteRects.reduce((sum, r) => sum + r.alpha, 0);
    const bottomAlphaSum = bottomVignetteRects.reduce((sum, r) => sum + r.alpha, 0);
    const sideAlphaSum = leftSideVignetteRects.reduce((sum, r) => sum + r.alpha, 0);

    expect(topAlphaSum).toBeGreaterThan(0.05);
    expect(sideAlphaSum).toBeGreaterThan(0.05);
    expect(bottomAlphaSum).toBeLessThan(topAlphaSum * 0.75);
    expect(bottomAlphaSum).toBeLessThan(sideAlphaSum * 0.75);

    renderer.destroy();
  });

  it('hasHandDockThreat & ArenaScene.syncHandThreatOcclusion use exact segment-vs-AABB intersection for Boss aimLines', () => {
    const sim = new CombatSim({
      seed: 'core02-aimline-segment-aabb',
      night: 20,
      startingWeapons: [],
    });
    const bossEntity = sim.spawnBoss('ink_sea_lord', 200, 260);
    const baseSnap = sim.getSnapshot();

    // Hand Dock screen/world rect (cam at scroll 0,0, zoom 1): x in [340..940], y in [504..720]
    // Diagonal aimLine (50, 620) -> (520, 320):
    //   - Bounding box is [50..520, 320..620], which overlaps [340..940, 504..720]
    //   - Yet the actual segment passes > 58px ABOVE-LEFT of (340, 504) (and > 33px clear of +18px padded corner (322, 486))
    const makeAimSnap = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): CombatSnapshot => ({
      ...baseSnap,
      night: 20,
      phase: 'combat',
      player: { ...baseSnap.player, x: 640, y: 280 },
      enemies: [{ ...bossEntity, x: 200, y: 260, radius: 62 }],
      projectiles: [],
      night1Lantern: null,
      inkWellspring: null,
      midgameDualLanterns: null,
      boss: baseSnap.boss
        ? {
            ...baseSnap.boss,
            bossId: 'ink_sea_lord',
            inkSeaInset: 0,
            inkSeaTargetInset: 0,
            zones: [],
            pillars: undefined,
            aimLines: [{ x1, y1, x2, y2, progress: 0.7 }],
          }
        : null,
    });

    const missAboveLeftSnap = makeAimSnap(50, 620, 520, 320);
    const missAboveRightSnap = makeAimSnap(760, 320, 1230, 620);
    const crossingDockSnap = makeAimSnap(240, 660, 700, 440); // crosses (470, 550) inside dock

    // 1) Direct unit assertions on hasHandDockThreat
    expect(
      hasHandDockThreat(missAboveLeftSnap, 340, 940, 504, 720, DEFAULT_ARENA_CONFIG),
    ).toBe(false);
    expect(
      hasHandDockThreat(missAboveRightSnap, 340, 940, 504, 720, DEFAULT_ARENA_CONFIG),
    ).toBe(false);
    expect(
      hasHandDockThreat(crossingDockSnap, 340, 940, 504, 720, DEFAULT_ARENA_CONFIG),
    ).toBe(true);

    // 2) ArenaScene.syncHandThreatOcclusion integration check with real 1280x720 viewport & dock rect
    const arenaScene = new ArenaScene();
    const setThreatOccludedSpy = vi.fn();
    const sceneInternal = arenaScene as unknown as {
      cameras: {
        main: {
          width: number;
          height: number;
          scrollX: number;
          scrollY: number;
          zoom: number;
        };
      };
      sim: { arena: typeof DEFAULT_ARENA_CONFIG };
      combatOverlay: { hand: { setThreatOccluded: (occluded: boolean) => void } };
      handThreatOccluded: boolean;
      syncHandThreatOcclusion: (
        snap: CombatSnapshot,
        measuredCanvasRect?: DOMRect | null,
        measuredDockRect?: DOMRect | null,
      ) => void;
    };
    sceneInternal.cameras = {
      main: { width: 1280, height: 720, scrollX: 0, scrollY: 0, zoom: 1 },
    };
    sceneInternal.sim = { arena: DEFAULT_ARENA_CONFIG };
    sceneInternal.combatOverlay = {
      hand: { setThreatOccluded: setThreatOccludedSpy },
    };
    sceneInternal.handThreatOccluded = false;

    const canvasRect = {
      left: 0,
      top: 0,
      right: 1280,
      bottom: 720,
      width: 1280,
      height: 720,
    } as DOMRect;
    const dockRect = {
      left: 340,
      top: 504,
      right: 940,
      bottom: 720,
      width: 600,
      height: 216,
    } as DOMRect;

    sceneInternal.syncHandThreatOcclusion(missAboveLeftSnap, canvasRect, dockRect);
    expect(sceneInternal.handThreatOccluded).toBe(false);
    expect(setThreatOccludedSpy).not.toHaveBeenCalledWith(true);

    sceneInternal.syncHandThreatOcclusion(crossingDockSnap, canvasRect, dockRect);
    expect(sceneInternal.handThreatOccluded).toBe(true);
    expect(setThreatOccludedSpy).toHaveBeenCalledWith(true);
  });
});
