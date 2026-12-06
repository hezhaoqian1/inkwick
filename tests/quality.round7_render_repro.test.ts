import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
  type EnemyEntity,
} from '../src/sim/combat';
import { ELEMENT_COLORS, ELEMENT_HEX, type SimEvent } from '../src/sim/contracts';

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

interface StrokeStyleRecord {
  width: number;
  color: number;
  alpha: number;
}

interface FillStyleRecord {
  color: number;
  alpha: number;
}

interface StrokePathRecord extends StrokeStyleRecord {
  points: Array<{ x: number; y: number }>;
}

interface LineSegmentRecord extends StrokeStyleRecord {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface FillTriangleRecord extends FillStyleRecord {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
}

interface SpyGraphics {
  depth: number;
  visible: boolean;
  strokePaths: StrokePathRecord[];
  lineBetweens: LineSegmentRecord[];
  fillTriangles: FillTriangleRecord[];
  clear(): SpyGraphics;
}

interface StubSprite {
  x: number;
  y: number;
  alpha: number;
  depth: number;
  visible: boolean;
  isTinted: boolean;
  tint: number | undefined;
}

interface StubText {
  x: number;
  y: number;
  originX: number;
  originY: number;
  text: string;
  visible: boolean;
  alpha: number;
  style: {
    color: string;
    stroke: string;
    strokeThickness: number;
    fontSize: string;
  };
}

interface StubFloatingNumber {
  active: boolean;
  enemyId: number;
  accumulatedAmount: number;
  isMajor: boolean;
  isCrit: boolean;
  baseAlpha: number;
  baseScale: number;
  lastColor: string;
  textDirty: boolean;
  textFlushCooldown: number;
  text: StubText;
}

const VIEW_W = 1280;
const VIEW_H = 720;
const HAND_DOCK_HEIGHT_PX = 216;
const DOCK_TOP_Y = VIEW_H - HAND_DOCK_HEIGHT_PX; // 504

function makeFluentProxy<T extends Record<string, unknown>>(base: T): T {
  const proxy = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (
        typeof prop === 'string' &&
        (prop.startsWith('set') || prop.startsWith('clear') || prop === 'destroy' || prop === 'add')
      ) {
        return () => proxy;
      }
      return undefined;
    },
  });
  return proxy;
}

function createSpyScene(scrollX = 0, scrollY = 0) {
  const texturesMap = new Set<string>();
  const cam = {
    width: VIEW_W,
    height: VIEW_H,
    scrollX,
    scrollY,
    zoom: 1,
    worldView: {
      x: scrollX,
      y: scrollY,
      width: VIEW_W,
      height: VIEW_H,
      left: scrollX,
      right: scrollX + VIEW_W,
      top: scrollY,
      bottom: scrollY + VIEW_H,
    },
    setBounds() {},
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
    let activeStroke: StrokeStyleRecord = { width: 1, color: 0, alpha: 1 };
    let activeFill: FillStyleRecord = { color: 0, alpha: 1 };
    let currentPath: Array<{ x: number; y: number }> = [];

    const strokePaths: StrokePathRecord[] = [];
    const lineBetweens: LineSegmentRecord[] = [];
    const fillTriangles: FillTriangleRecord[] = [];

    const base = {
      depth: 0,
      visible: true,
      strokePaths,
      lineBetweens,
      fillTriangles,
      setDepth(d: number) {
        this.depth = d;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      clear() {
        strokePaths.length = 0;
        lineBetweens.length = 0;
        fillTriangles.length = 0;
        currentPath = [];
        return this;
      },
      lineStyle(width = 1, color = 0, alpha = 1) {
        activeStroke = { width, color, alpha };
        return this;
      },
      fillStyle(color = 0, alpha = 1) {
        activeFill = { color, alpha };
        return this;
      },
      beginPath() {
        currentPath = [];
        return this;
      },
      moveTo(x: number, y: number) {
        currentPath.push({ x, y });
        return this;
      },
      lineTo(x: number, y: number) {
        currentPath.push({ x, y });
        return this;
      },
      closePath() {
        return this;
      },
      strokePath() {
        if (currentPath.length > 0) {
          strokePaths.push({
            width: activeStroke.width,
            color: activeStroke.color,
            alpha: activeStroke.alpha,
            points: currentPath.slice(),
          });
        }
        return this;
      },
      strokePoints(points: ReadonlyArray<{ x: number; y: number }>) {
        if (points && points.length > 0) {
          strokePaths.push({
            width: activeStroke.width,
            color: activeStroke.color,
            alpha: activeStroke.alpha,
            points: points.map((p) => ({ x: p.x, y: p.y })),
          });
        }
        return this;
      },
      lineBetween(x1: number, y1: number, x2: number, y2: number) {
        lineBetweens.push({
          width: activeStroke.width,
          color: activeStroke.color,
          alpha: activeStroke.alpha,
          x1,
          y1,
          x2,
          y2,
        });
        return this;
      },
      fillTriangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
        fillTriangles.push({
          color: activeFill.color,
          alpha: activeFill.alpha,
          x1,
          y1,
          x2,
          y2,
          x3,
          y3,
        });
        return this;
      },
      fillPath() {
        return this;
      },
      fillRect() {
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
      strokeTriangle() {
        return this;
      },
      arc() {
        return this;
      },
    };
    return makeFluentProxy(base);
  };

  const makeImage = (texKey = '') =>
    makeFluentProxy({
      x: 0,
      y: 0,
      depth: 0,
      visible: true,
      alpha: 1,
      isTinted: false,
      tint: undefined as number | undefined,
      texture: { key: texKey },
      setTexture(k: string) {
        this.texture = { key: k };
        return this;
      },
      setDepth(d: number) {
        this.depth = d;
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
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
      setTint(c: number) {
        this.isTinted = true;
        this.tint = c;
        return this;
      },
      setTintFill(c: number) {
        this.isTinted = true;
        this.tint = c;
        return this;
      },
      clearTint() {
        this.isTinted = false;
        this.tint = undefined;
        return this;
      },
    });

  const makeText = (initText = '', initStyle?: Record<string, unknown>) =>
    makeFluentProxy({
      x: 0,
      y: 0,
      depth: 0,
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
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
        fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setOrigin(ox = 0.5, oy = ox) {
        this.originX = ox;
        this.originY = oy;
        return this;
      },
      setDepth(d: number) {
        this.depth = d;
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
        this.style.color = c;
        return this;
      },
      setStroke(s: string, thickness?: number) {
        this.style.stroke = s;
        if (thickness !== undefined) {
          this.style.strokeThickness = thickness;
        }
        return this;
      },
      updateText() {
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
      list: [] as unknown[],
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
    scale: { width: VIEW_W, height: VIEW_H },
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
      tileSprite: (_x: number, _y: number, _w: number, _h: number, k?: string) => makeImage(k ?? ''),
      rectangle: () => makeImage(''),
      text: (_x: number, _y: number, t: string, s?: Record<string, unknown>) => makeText(t, s),
      container: makeContainer,
    },
  };

  return { scene: scene as unknown as Phaser.Scene, cam };
}

function makeNonBossEnemy(
  id: number,
  x: number,
  y: number,
  overrides: Partial<EnemyEntity> = {},
): EnemyEntity {
  return {
    id,
    kind: 'ink_spirit',
    x,
    y,
    vx: 0,
    vy: 0,
    knockVx: 0,
    knockVy: 0,
    radius: 16,
    hp: 100,
    maxHp: 100,
    speed: 70,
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
    wobblePhase: id * 0.25,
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
    isBoss: false,
    ...overrides,
  };
}

function createBareRenderer(scrollX = 0, scrollY = 0) {
  const { scene, cam } = createSpyScene(scrollX, scrollY);
  const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
  renderer.setGraphicsQuality('high');
  renderer.setShakeScale(0);
  renderer.setCornerHudVisible(false);
  renderer.setHandHudVisible(false);
  renderer.setWickHudVisible(false);
  return { renderer, cam };
}

function makeCombatSnapshot(
  baseSnap: CombatSnapshot,
  overrides: Partial<CombatSnapshot>,
): CombatSnapshot {
  return {
    ...baseSnap,
    phase: 'combat',
    nightTimeRemaining: baseSnap.nightDurationSec - 15,
    slashes: [],
    shockwaves: [],
    spellEffects: [],
    orbitals: [],
    projectiles: [],
    drops: [],
    ...overrides,
  };
}

function isTriangleNearPoint(tri: FillTriangleRecord, px: number, py: number, maxDist: number): boolean {
  return (
    Math.hypot(tri.x1 - px, tri.y1 - py) <= maxDist &&
    Math.hypot(tri.x2 - px, tri.y2 - py) <= maxDist &&
    Math.hypot(tri.x3 - px, tri.y3 - py) <= maxDist
  );
}

function isFrostDiamondCenteredNear(
  path: StrokePathRecord,
  cx: number,
  cy: number,
  tolerance = 4,
): boolean {
  if (path.color !== ELEMENT_COLORS.frost || path.points.length < 4) {
    return false;
  }
  let sumX = 0;
  let sumY = 0;
  for (const pt of path.points) {
    sumX += pt.x;
    sumY += pt.y;
  }
  const meanX = sumX / path.points.length;
  const meanY = sumY / path.points.length;
  return Math.hypot(meanX - cx, meanY - cy) <= tolerance;
}

describe('Round 7 Rendering Audit Reproduction Tests ([R7-02], [R7-03], [R7-04], [R7-06])', () => {
  it('[R7-02 P1] dense-swarm coalescing must not downgrade a non-crit Frost direct spell into a tiny dim orange Burn DoT', () => {
    const { renderer } = createBareRenderer(160, 240);
    const sim = new CombatSim({ seed: 'r702-swarm-dot-coalesce', night: 18, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();

    // 60 live non-boss enemies so lastSwarmEnemyCount === 60 (>= 45 dense-swarm threshold)
    const swarmEnemies: EnemyEntity[] = [
      makeNonBossEnemy(100, 640, 360),
      makeNonBossEnemy(101, 652, 365),
    ];
    for (let i = 2; i < 60; i++) {
      const k = i - 2;
      swarmEnemies.push(
        makeNonBossEnemy(100 + i, 240 + (k % 10) * 110, 260 + Math.floor(k / 10) * 95),
      );
    }

    const swarmSnap = makeCombatSnapshot(baseSnap, {
      night: 18,
      player: { ...baseSnap.player, x: 800, y: 544, hp: baseSnap.player.maxHp },
      enemies: swarmEnemies,
    });

    // Prime lastSwarmEnemyCount = 60 and enemyRadii
    renderer.resetTransientVfx(800, 544);
    renderer.render(swarmSnap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      floatingNumbers: StubFloatingNumber[];
    };

    // 1) Emit tiny Burn DoT (amount: 12 avoids >= 60 swarm <12 suppression) at (640, 360)
    const burnDotEvent: SimEvent = {
      type: 'damage_dealt',
      tick: 1,
      enemyId: 100,
      x: 640,
      y: 360,
      amount: 12,
      crit: false,
      element: 'ember',
      isDot: true,
    };
    renderer.onSimEvents([burnDotEvent], null);

    const spawnedDot = internal.floatingNumbers.find((fn) => fn.active && fn.enemyId === 100);
    expect(spawnedDot).toBeDefined();
    expect(spawnedDot?.baseAlpha).toBe(0.72);

    // 2) Advance 0.05s (3 frames @ 60Hz), then emit a large non-crit Frost direct spell 13px away at (652, 365)
    for (let f = 0; f < 3; f++) {
      renderer.render(swarmSnap, 1 / 60, [], null);
    }

    const frostSpellEvent: SimEvent = {
      type: 'damage_dealt',
      tick: 4,
      enemyId: 101,
      x: 652,
      y: 365,
      amount: 850,
      crit: false,
      element: 'frost',
      isSpell: true,
    };
    renderer.onSimEvents([frostSpellEvent], null);

    // 3) Advance >= 0.12s (8 frames @ 1/60s = 0.133s, below render's 0.1s dt clamp) so deferred flush completes
    for (let f = 0; f < 8; f++) {
      renderer.render(swarmSnap, 1 / 60, [], null);
    }

    const spellPopup = internal.floatingNumbers.find(
      (fn) => fn.active && fn.enemyId >= 0 && fn.accumulatedAmount >= 850,
    );
    expect(spellPopup).toBeDefined();
    expect(spellPopup!.accumulatedAmount === 850 || spellPopup!.accumulatedAmount === 862).toBe(
      true,
    );
    expect(spellPopup!.textDirty).toBe(false);
    expect(spellPopup!.text.text).toBe(`${spellPopup!.accumulatedAmount}`);

    // Must retain full direct-spell prominence and Frost hue (never dim 0.72 / tiny 0.752 / Burn orange #D96B27)
    expect(spellPopup!.baseAlpha).toBe(1);
    expect(spellPopup!.isMajor).toBe(true);
    expect(spellPopup!.baseScale).toBeGreaterThanOrEqual(0.94);
    expect(spellPopup!.lastColor).toBe(ELEMENT_HEX.frost);
    expect(spellPopup!.text.style.color).toBe(ELEMENT_HEX.frost);

    renderer.destroy();
  });

  it('[R7-03 P1] south bossOffscreen arrowhead tip clears the 216px HandUI dock and bossExposeLabel clears the south stamp', () => {
    const { renderer, cam } = createBareRenderer(160, 0);
    const sim = new CombatSim({ seed: 'r703-south-offscreen-expose', night: 7, startingWeapons: [] });
    const boss = sim.spawnBoss('paper_judge', 800, 630);
    const baseSnap = sim.getSnapshot();
    expect(baseSnap.boss).not.toBeNull();

    // Player north so camera sits at exact scrollX = 160, scrollY = 0 (CAMERA_PLAYER_OFFSET_Y = 56 -> 304 + 56 - 360 = 0)
    renderer.resetTransientVfx(800, 304);

    const southOffscreenSnap = makeCombatSnapshot(baseSnap, {
      night: 7,
      wicks: [],
      player: { ...baseSnap.player, x: 800, y: 304 },
      enemies: [{ ...boss, x: 800, y: 630, radius: 56 }],
      boss: {
        ...baseSnap.boss!,
        phaseTransitionTimer: 0,
        exposeTimer: 0.7,
        exposeDuration: 0.9,
      },
    });
    renderer.render(southOffscreenSnap, 0, [], null);

    const internal = renderer as unknown as {
      bossOffscreenVisible: boolean;
      bossOffscreenPosY: number;
      bossExposeLabel: StubText;
    };

    expect(cam.scrollY).toBe(0);
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.originY).toBe(1);

    // Charging arrowhead tip reaches posY + 27 (24 + 3 pulse): must stay strictly above dockTop (504), not 531
    expect(internal.bossOffscreenPosY + 27).toBeLessThanOrEqual(DOCK_TOP_Y);

    // bossExposeLabel bottom (originY = 1) must clear the south offscreen stamp/24px halo with zero overlap
    const exposeBottomScreenY = internal.bossExposeLabel.y - cam.scrollY;
    expect(exposeBottomScreenY).toBeLessThanOrEqual(internal.bossOffscreenPosY - 24);

    renderer.destroy();
  });

  it('[R7-03 P1] N20 ink_sea_lord inner_safe bossSealZoneLabel clears the 216px HandUI dock and south bossOffscreen stamp', () => {
    const { renderer, cam } = createBareRenderer(160, 0);
    const sim = new CombatSim({ seed: 'r703-south-seal-zone', night: 20, startingWeapons: [] });
    const boss = sim.spawnBoss('paper_judge', 800, 620);
    const baseSnap = sim.getSnapshot();
    expect(baseSnap.boss).not.toBeNull();

    renderer.resetTransientVfx(800, 304);

    const sealBossBase = {
      ...baseSnap.boss!,
      bossId: 'ink_sea_lord' as const,
      phase: 3,
      maxPhases: 3,
      phaseTransitionTimer: 0,
      exposeTimer: 0,
      exposeDuration: 0,
      attackKind: 'ink_seal_collapse' as const,
      attackTelegraphProgress: 0.45,
      ringSafeMode: 'inner_safe' as const,
      ringSafeBoundaryRadius: 148,
      isHighLampVariant: true,
      inkSeaInset: 0,
    };

    // (a) South offscreen Boss at screenY = 620 -> bossOffscreenVisible = true and inner_safe raw Y = 588
    const southOffscreenSealSnap = makeCombatSnapshot(baseSnap, {
      night: 20,
      wicks: [],
      player: { ...baseSnap.player, x: 800, y: 304 },
      enemies: [{ ...boss, kind: 'ink_sea_lord', x: 800, y: 620, radius: 62 }],
      boss: sealBossBase,
    });
    renderer.render(southOffscreenSealSnap, 0, [], null);

    const internal = renderer as unknown as {
      bossOffscreenVisible: boolean;
      bossOffscreenPosY: number;
      bossPointerVisible: boolean;
      bossSealZoneLabel: StubText;
    };

    expect(cam.scrollY).toBe(0);
    expect(internal.bossOffscreenVisible).toBe(true);
    expect(internal.bossSealZoneLabel.visible).toBe(true);
    expect(internal.bossSealZoneLabel.originY).toBe(0.5);

    const sealBottomWithOffscreen = internal.bossSealZoneLabel.y - cam.scrollY + 11;
    expect(sealBottomWithOffscreen).toBeLessThanOrEqual(DOCK_TOP_Y);
    expect(sealBottomWithOffscreen).toBeLessThanOrEqual(internal.bossOffscreenPosY - 24);

    // (b) Even when Boss is centered on-screen (no south offscreen stamp/pointer), label bottom (originY = 0.5) must stay <= 504
    const centeredBossSealSnap = makeCombatSnapshot(baseSnap, {
      night: 20,
      wicks: [],
      player: { ...baseSnap.player, x: 800, y: 304 },
      enemies: [{ ...boss, kind: 'ink_sea_lord', x: 800, y: 420, radius: 62 }],
      boss: sealBossBase,
    });
    renderer.render(centeredBossSealSnap, 0, [], null);

    expect(cam.scrollY).toBe(0);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossPointerVisible).toBe(false);
    expect(internal.bossSealZoneLabel.visible).toBe(true);
    const sealBottomBase = internal.bossSealZoneLabel.y - cam.scrollY + 11;
    expect(sealBottomBase).toBeLessThanOrEqual(DOCK_TOP_Y);

    renderer.destroy();
  });

  it('[R7-03 P1] south on-screen HUD-occluded bossPointer downward arrowhead tip stays <= 504 (above 216px HandUI dock)', () => {
    const { renderer, cam } = createBareRenderer(160, 0);
    const sim = new CombatSim({ seed: 'r703-south-boss-pointer', night: 7, startingWeapons: [] });
    const boss = sim.spawnBoss('paper_judge', 800, 580);
    const baseSnap = sim.getSnapshot();
    expect(baseSnap.boss).not.toBeNull();

    renderer.resetTransientVfx(800, 304);

    // screenY = 580 triggers bossPointerVisible (580 > 720 - 172 = 548) without triggering bossOffscreen (580 <= 720 - 108 = 612)
    const southOccludedSnap = makeCombatSnapshot(baseSnap, {
      night: 7,
      wicks: [],
      player: { ...baseSnap.player, x: 800, y: 304 },
      enemies: [{ ...boss, x: 800, y: 580, radius: 56 }],
      boss: {
        ...baseSnap.boss!,
        phaseTransitionTimer: 0,
      },
    });
    renderer.render(southOccludedSnap, 0, [], null);

    const internal = renderer as unknown as {
      bossOffscreenVisible: boolean;
      bossPointerVisible: boolean;
      bossPointerPosY: number;
      bossPointerGraphics: SpyGraphics;
    };

    expect(cam.scrollY).toBe(0);
    expect(internal.bossOffscreenVisible).toBe(false);
    expect(internal.bossPointerVisible).toBe(true);

    let maxRenderedTipY = Number.NEGATIVE_INFINITY;
    for (const tri of internal.bossPointerGraphics.fillTriangles) {
      maxRenderedTipY = Math.max(maxRenderedTipY, tri.y1, tri.y2, tri.y3);
    }
    for (const seg of internal.bossPointerGraphics.lineBetweens) {
      maxRenderedTipY = Math.max(maxRenderedTipY, seg.y1, seg.y2);
    }

    expect(maxRenderedTipY).toBeGreaterThan(internal.bossPointerPosY);
    // Outermost downward chevron + diamond tip (currently 504 + 18 + 3.8 = 525.8) must stay strictly <= 504
    expect(maxRenderedTipY).toBeLessThanOrEqual(DOCK_TOP_Y);

    renderer.destroy();
  });

  it('[R7-04 P2] syncPlayer hurt-blink uses same-frame nearbyPlayerEnemyCount on the very first frame after resetTransientVfx()', () => {
    const { renderer } = createBareRenderer(160, 240);
    const sim = new CombatSim({ seed: 'r704-same-frame-hurt-alpha', night: 12, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const px = 800;
    const py = 544;

    // Clear previous-frame nearbyPlayerEnemyCount to 0 immediately before the single rendered frame
    renderer.resetTransientVfx(px, py);

    const internal = renderer as unknown as {
      nearbyPlayerEnemyCount: number;
      playerSprite: StubSprite;
    };
    expect(internal.nearbyPlayerEnemyCount).toBe(0);

    // 5 live non-boss enemies within 100px of the player (radius = 72px <= 140px threshold)
    const nearbyEnemies: EnemyEntity[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      nearbyEnemies.push(
        makeNonBossEnemy(200 + i, px + Math.cos(a) * 72, py + Math.sin(a) * 72),
      );
    }

    const firstHurtFrameSnap = makeCombatSnapshot(baseSnap, {
      night: 12,
      player: {
        ...baseSnap.player,
        x: px,
        y: py,
        hp: baseSnap.player.maxHp,
        dashActiveTimer: 0,
        hurtTimer: 0.14,
      },
      enemies: nearbyEnemies,
    });

    // Fresh renderer has renderTime = 0 -> after dt = 1/60, Math.floor((1/60) * 26) === 0 (even => blinkOn === true)
    renderer.render(firstHurtFrameSnap, 1 / 60, [], null);

    expect(internal.playerSprite.isTinted).toBe(true);
    expect(internal.nearbyPlayerEnemyCount).toBe(5);
    // Must apply crowded hurt-blink floor (0.72 >= 0.70) on THIS VERY FIRST FRAME instead of stale 0.5
    expect(internal.playerSprite.alpha).toBeGreaterThanOrEqual(0.7);

    renderer.destroy();
  });

  it('[R7-06 P2] caps regular non-boss armorBreakTimer triangles (<= 240) and isFrozen diamond strokes (<= 40) under 120 visible enemies on high quality', () => {
    const { renderer } = createBareRenderer(160, 240);
    const sim = new CombatSim({ seed: 'r706-swarm-status-cap', night: 16, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();

    // Camera viewport is [160, 1440] x [240, 960]; arrange all 120 enemies strictly inside viewport
    renderer.resetTransientVfx(800, 544);
    const enemies: EnemyEntity[] = [];
    for (let i = 0; i < 120; i++) {
      const col = i % 15;
      const row = Math.floor(i / 15);
      enemies.push(
        makeNonBossEnemy(1 + i, 220 + col * 80, 300 + row * 80, {
          elite: false,
          frozenTimer: 1.5,
          armorBreakTimer: 2.0,
        }),
      );
    }

    const snap = makeCombatSnapshot(baseSnap, {
      night: 16,
      player: { ...baseSnap.player, x: 800, y: 544, hp: baseSnap.player.maxHp },
      enemies,
    });
    renderer.render(snap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      hpBarGraphics: SpyGraphics;
    };
    const frozenDiamondStrokes = internal.hpBarGraphics.strokePaths.filter(
      (p) => p.color === ELEMENT_COLORS.frost && p.points.length >= 4,
    );

    // Currently draws 120 * 6 = 720 armorBreak triangles and 120 isFrozen diamond strokes with zero cap
    expect(internal.hpBarGraphics.fillTriangles.length).toBeLessThanOrEqual(40 * 6);
    expect(frozenDiamondStrokes.length).toBeLessThanOrEqual(40);
    expect(internal.hpBarGraphics.strokePaths.length).toBeLessThanOrEqual(40);

    renderer.destroy();
  });

  it('[R7-06 P2] keeps elite enemies exempt from armorBreakTimer and isFrozen caps even after 60 regular enemies precede them', () => {
    const { renderer } = createBareRenderer(160, 240);
    const sim = new CombatSim({ seed: 'r706-elite-exempt', night: 16, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();

    // Camera viewport is [160, 1440] x [240, 960]
    renderer.resetTransientVfx(800, 544);

    // 60 preceding regular enemies in [220..1100] x [290..610]
    const enemies: EnemyEntity[] = [];
    for (let i = 0; i < 60; i++) {
      const col = i % 12;
      const row = Math.floor(i / 12);
      enemies.push(
        makeNonBossEnemy(1 + i, 220 + col * 80, 290 + row * 80, {
          elite: false,
          frozenTimer: 1.5,
          armorBreakTimer: 2.0,
        }),
      );
    }

    // 2 trailing elites strictly separated at y = 820 (> 200px south of all regular enemies)
    const elites: EnemyEntity[] = [
      makeNonBossEnemy(901, 1240, 820, {
        elite: true,
        affixes: ['resilient'],
        radius: 22,
        hp: 240,
        maxHp: 240,
        frozenTimer: 1.5,
        armorBreakTimer: 2.0,
      }),
      makeNonBossEnemy(902, 1360, 820, {
        elite: true,
        affixes: ['resilient'],
        radius: 22,
        hp: 240,
        maxHp: 240,
        frozenTimer: 1.5,
        armorBreakTimer: 2.0,
      }),
    ];
    enemies.push(...elites);

    const snap = makeCombatSnapshot(baseSnap, {
      night: 16,
      player: { ...baseSnap.player, x: 800, y: 544, hp: baseSnap.player.maxHp },
      enemies,
    });
    renderer.render(snap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      hpBarGraphics: SpyGraphics;
    };

    // Every trailing elite must still render its frozen crystal diamond AND armor-break shoulder sigil
    for (const elite of elites) {
      const hasFrozenDiamond = internal.hpBarGraphics.strokePaths.some((p) =>
        isFrostDiamondCenteredNear(p, elite.x, elite.y),
      );
      expect(hasFrozenDiamond).toBe(true);

      const sigilX = elite.x + elite.radius + 7;
      const sigilY = elite.y - 4;
      const sigilTriangles = internal.hpBarGraphics.fillTriangles.filter((tri) =>
        isTriangleNearPoint(tri, sigilX, sigilY, 10),
      );
      const hasFractureSlash = internal.hpBarGraphics.lineBetweens.some((seg) => {
        const mx = (seg.x1 + seg.x2) * 0.5;
        const my = (seg.y1 + seg.y2) * 0.5;
        return Math.hypot(mx - sigilX, my - sigilY) <= 4;
      });
      expect(sigilTriangles.length).toBeGreaterThanOrEqual(2);
      expect(hasFractureSlash).toBe(true);
    }

    // Meanwhile the 60 preceding regular enemies remain capped (currently 360 triangles & 60 strokes)
    const regularTriangles = internal.hpBarGraphics.fillTriangles.filter(
      (tri) => !elites.some((el) => isTriangleNearPoint(tri, el.x + el.radius + 7, el.y - 4, 10)),
    );
    const regularFrozenStrokes = internal.hpBarGraphics.strokePaths.filter(
      (p) =>
        p.color === ELEMENT_COLORS.frost &&
        p.points.length >= 4 &&
        !elites.some((el) => isFrostDiamondCenteredNear(p, el.x, el.y)),
    );
    expect(regularTriangles.length).toBeLessThanOrEqual(40 * 6);
    expect(regularFrozenStrokes.length).toBeLessThanOrEqual(40);

    renderer.destroy();
  });
});
