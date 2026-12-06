import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
  type EnemyEntity,
} from '../src/sim/combat';
import { PALETTE, type SimEvent } from '../src/sim/contracts';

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

interface StrokePathRecord extends StrokeStyleRecord {
  points: Array<{ x: number; y: number }>;
}

interface LineSegmentRecord extends StrokeStyleRecord {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface EarcutCounters {
  fillPath: number;
  fillEllipse: number;
  fillCircle: number;
  strokeCircle: number;
  arc: number;
}

interface SpyGraphics {
  depth: number;
  visible: boolean;
  lineStyleCalls: StrokeStyleRecord[];
  strokePaths: StrokePathRecord[];
  lineBetweens: LineSegmentRecord[];
  earcutCounts: EarcutCounters;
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

interface StubFloatingNumber {
  active: boolean;
  enemyId: number;
  accumulatedAmount: number;
  isMajor: boolean;
  isCrit: boolean;
  textDirty: boolean;
  textFlushCooldown: number;
  text: { text: string; visible: boolean };
}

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

function createSpyScene(scrollX = 160, scrollY = 240) {
  const texturesMap = new Set<string>();
  const cam = {
    width: 1280,
    height: 720,
    scrollX,
    scrollY,
    zoom: 1,
    worldView: {
      x: scrollX,
      y: scrollY,
      width: 1280,
      height: 720,
      left: scrollX,
      right: scrollX + 1280,
      top: scrollY,
      bottom: scrollY + 720,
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
    let activeStyle: StrokeStyleRecord = { width: 1, color: 0, alpha: 1 };
    let currentPath: Array<{ x: number; y: number }> = [];

    const earcutCounts: EarcutCounters = {
      fillPath: 0,
      fillEllipse: 0,
      fillCircle: 0,
      strokeCircle: 0,
      arc: 0,
    };
    const lineStyleCalls: StrokeStyleRecord[] = [];
    const strokePaths: StrokePathRecord[] = [];
    const lineBetweens: LineSegmentRecord[] = [];

    const base = {
      depth: 0,
      visible: true,
      lineStyleCalls,
      strokePaths,
      lineBetweens,
      earcutCounts,
      setDepth(d: number) {
        this.depth = d;
        return this;
      },
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      clear() {
        lineStyleCalls.length = 0;
        strokePaths.length = 0;
        lineBetweens.length = 0;
        currentPath = [];
        earcutCounts.fillPath = 0;
        earcutCounts.fillEllipse = 0;
        earcutCounts.fillCircle = 0;
        earcutCounts.strokeCircle = 0;
        earcutCounts.arc = 0;
        return this;
      },
      lineStyle(width = 1, color = 0, alpha = 1) {
        activeStyle = { width, color, alpha };
        lineStyleCalls.push({ width, color, alpha });
        return this;
      },
      fillStyle() {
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
            width: activeStyle.width,
            color: activeStyle.color,
            alpha: activeStyle.alpha,
            points: currentPath.slice(),
          });
        }
        return this;
      },
      strokePoints(points: ReadonlyArray<{ x: number; y: number }>) {
        if (points && points.length > 0) {
          strokePaths.push({
            width: activeStyle.width,
            color: activeStyle.color,
            alpha: activeStyle.alpha,
            points: points.map((p) => ({ x: p.x, y: p.y })),
          });
        }
        return this;
      },
      lineBetween(x1: number, y1: number, x2: number, y2: number) {
        lineBetweens.push({
          width: activeStyle.width,
          color: activeStyle.color,
          alpha: activeStyle.alpha,
          x1,
          y1,
          x2,
          y2,
        });
        return this;
      },
      fillPath() {
        earcutCounts.fillPath += 1;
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
        earcutCounts.fillCircle += 1;
        return this;
      },
      strokeCircle() {
        earcutCounts.strokeCircle += 1;
        return this;
      },
      fillEllipse() {
        earcutCounts.fillEllipse += 1;
        return this;
      },
      strokeEllipse() {
        return this;
      },
      fillPoints() {
        return this;
      },
      fillTriangle() {
        return this;
      },
      strokeTriangle() {
        return this;
      },
      arc() {
        earcutCounts.arc += 1;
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
        (this.style as Record<string, unknown>).color = c;
        return this;
      },
      setStroke(s: string, thickness?: number) {
        (this.style as Record<string, unknown>).stroke = s;
        if (thickness !== undefined) {
          (this.style as Record<string, unknown>).strokeThickness = thickness;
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
      tileSprite: (_x: number, _y: number, _w: number, _h: number, k?: string) => makeImage(k ?? ''),
      rectangle: () => makeImage(''),
      text: (_x: number, _y: number, t: string, s?: Record<string, unknown>) => makeText(t, s),
      container: makeContainer,
    },
  };

  return { scene: scene as unknown as Phaser.Scene, cam };
}

function makeNonBossEnemy(id: number, x: number, y: number): EnemyEntity {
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
  };
}

const WARM_GOLD_OR_IVORY_COLORS = new Set<number>([
  0xfff6df,
  0xf0c05a,
  PALETTE.lanternWarm, // 0xf2b35b
  0xfff3d6,
  0xfff8df,
  0xf8f4ea,
  0xffe6a8,
]);

const DARK_CONTRAST_RIM_COLORS = new Set<number>([
  PALETTE.inkBlack, // 0x1a1714
  PALETTE.nightInk, // 0x15120e
]);

const DANGER_VERMILION = 0xc8412d;

function hasLocatorHaloStrokeAroundPlayer(
  fxGraphics: SpyGraphics,
  px: number,
  py: number,
  allowedColors: ReadonlySet<number>,
): boolean {
  for (const path of fxGraphics.strokePaths) {
    if (!allowedColors.has(path.color) || path.alpha < 0.35 || path.points.length < 4) {
      continue;
    }
    let sumX = 0;
    let sumY = 0;
    for (const pt of path.points) {
      sumX += pt.x;
      sumY += pt.y;
    }
    const cx = sumX / path.points.length;
    const cy = sumY / path.points.length;
    if (Math.hypot(cx - px, cy - py) > 8) continue;

    let sumR = 0;
    for (const pt of path.points) {
      sumR += Math.hypot(pt.x - px, pt.y - py);
    }
    const meanR = sumR / path.points.length;
    if (meanR >= 12 && meanR <= 56) {
      return true;
    }
  }

  let matchingSegmentsNearPlayer = 0;
  for (const seg of fxGraphics.lineBetweens) {
    if (!allowedColors.has(seg.color) || seg.alpha < 0.35) continue;
    const mx = (seg.x1 + seg.x2) * 0.5;
    const my = (seg.y1 + seg.y2) * 0.5;
    const dist = Math.hypot(mx - px, my - py);
    if (dist >= 10 && dist <= 60) {
      matchingSegmentsNearPlayer += 1;
    }
  }
  return matchingSegmentsNearPlayer >= 4;
}

function buildClusteredNearbyEnemies(px: number, py: number, count: number): EnemyEntity[] {
  const list: EnemyEntity[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const radius = i % 2 === 0 ? 54 : 88; // strictly within 110px of player
    list.push(makeNonBossEnemy(500 + i, px + Math.cos(angle) * radius, py + Math.sin(angle) * radius));
  }
  return list;
}

describe('[CORE-01 P1] High-density swarm player locator halo & damage-number coalescing', () => {
  it('draws a high-contrast zero-earcut locator halo on depth-15 fxGraphics when >= 4 enemies crowd the player, and omits it when 0 enemies are nearby', () => {
    const { scene } = createSpyScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'core01-locator-halo', night: 12, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const px = 800;
    const py = 600;

    const crowdedSnap: CombatSnapshot = {
      ...baseSnap,
      night: 12,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 15,
      player: {
        ...baseSnap.player,
        x: px,
        y: py,
        vx: 0,
        vy: 0,
        hp: baseSnap.player.maxHp,
        dashActiveTimer: 0,
        hurtTimer: 0.14,
      },
      enemies: buildClusteredNearbyEnemies(px, py, 8),
      slashes: [],
      shockwaves: [],
      spellEffects: [],
      orbitals: [],
      projectiles: [],
      drops: [],
    };

    // Render 2 frames so nearby enemy density is live regardless of sync order
    renderer.render(crowdedSnap, 1 / 60, [], null);
    renderer.render(crowdedSnap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      fxGraphics: SpyGraphics;
      playerSprite: StubSprite;
    };

    expect(internal.fxGraphics.depth).toBe(15);
    expect(internal.fxGraphics.earcutCounts).toEqual({
      fillPath: 0,
      fillEllipse: 0,
      fillCircle: 0,
      strokeCircle: 0,
      arc: 0,
    });

    // §7 safety: never draw danger vermilion (0xc8412d) on player locator halo
    const hasDangerVermilion = internal.fxGraphics.lineStyleCalls.some(
      (call) => call.color === DANGER_VERMILION,
    );
    expect(hasDangerVermilion).toBe(false);

    // High-contrast warm gold/ivory ring + dark ink rim centered on (player.x, player.y)
    expect(
      hasLocatorHaloStrokeAroundPlayer(internal.fxGraphics, px, py, WARM_GOLD_OR_IVORY_COLORS),
    ).toBe(true);
    expect(
      hasLocatorHaloStrokeAroundPlayer(internal.fxGraphics, px, py, DARK_CONTRAST_RIM_COLORS),
    ).toBe(true);

    // With 0 nearby enemies, no dense locator halo should be drawn on fxGraphics
    const clearSnap: CombatSnapshot = {
      ...crowdedSnap,
      enemies: [],
    };
    renderer.render(clearSnap, 1 / 60, [], null);
    renderer.render(clearSnap, 1 / 60, [], null);

    expect(
      hasLocatorHaloStrokeAroundPlayer(internal.fxGraphics, px, py, WARM_GOLD_OR_IVORY_COLORS),
    ).toBe(false);
    expect(
      hasLocatorHaloStrokeAroundPlayer(internal.fxGraphics, px, py, DARK_CONTRAST_RIM_COLORS),
    ).toBe(false);

    renderer.destroy();
  });

  it('keeps playerSprite.alpha >= 0.70 during hurt blink when >= 4 live non-boss enemies surround the player', () => {
    const { scene } = createSpyScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'core01-hurt-alpha', night: 12, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const px = 800;
    const py = 600;
    const crowdedEnemies = buildClusteredNearbyEnemies(px, py, 8);

    const warmupSnap: CombatSnapshot = {
      ...baseSnap,
      night: 12,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 15,
      player: {
        ...baseSnap.player,
        x: px,
        y: py,
        hp: baseSnap.player.maxHp,
        dashActiveTimer: 0,
        hurtTimer: 0,
      },
      enemies: crowdedEnemies,
      slashes: [],
      shockwaves: [],
      spellEffects: [],
      orbitals: [],
      projectiles: [],
      drops: [],
    };
    // Warm up 1 frame so nearby enemy count is computed before checking hurt blink frames
    renderer.render(warmupSnap, 1 / 60, [], null);

    const internal = renderer as unknown as { playerSprite: StubSprite };
    let minAlphaDuringHurtBlink = 1;
    let sawBlinkOnFrame = false;

    const hurtSnap: CombatSnapshot = {
      ...warmupSnap,
      player: {
        ...warmupSnap.player,
        hurtTimer: 0.14,
      },
    };

    // Advance 8 frames (0.133s), covering multiple Math.floor(renderTime * 26) % 2 === 0 blink phases
    for (let f = 0; f < 8; f++) {
      renderer.render(hurtSnap, 1 / 60, [], null);
      if (internal.playerSprite.isTinted) {
        sawBlinkOnFrame = true;
      }
      if (internal.playerSprite.alpha < minAlphaDuringHurtBlink) {
        minAlphaDuringHurtBlink = internal.playerSprite.alpha;
      }
    }

    expect(sawBlinkOnFrame).toBe(true);
    expect(minAlphaDuringHurtBlink).toBeGreaterThanOrEqual(0.7);

    renderer.destroy();
  });

  it('under >= 45 enemy swarms, caps active non-boss floating numbers <= 14, spatially coalesces clustered crits, and preserves trailing "!" after deferred flush', () => {
    const { scene } = createSpyScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setGraphicsQuality('high');
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'core01-swarm-coalesce', night: 18, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const clusterX = 860;
    const clusterY = 560;

    // 60 live non-boss enemies: IDs 100..123 clustered tightly within a 40px radius (max ~15px from center),
    // IDs 124..159 distributed across the courtyard so lastSwarmEnemyCount === 60 (>= 45)
    const swarmEnemies: EnemyEntity[] = [];
    for (let i = 0; i < 24; i++) {
      const col = i % 4;
      const row = Math.floor((i % 12) / 4);
      const ex = clusterX + (col - 1.5) * 8;
      const ey = clusterY + (row - 1) * 8;
      swarmEnemies.push(makeNonBossEnemy(100 + i, ex, ey));
    }
    for (let i = 24; i < 60; i++) {
      const k = i - 24;
      const ex = 360 + (k % 6) * 175;
      const ey = 320 + Math.floor(k / 6) * 115;
      swarmEnemies.push(makeNonBossEnemy(100 + i, ex, ey));
    }

    const swarmSnap: CombatSnapshot = {
      ...baseSnap,
      night: 18,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 20,
      player: { ...baseSnap.player, x: 800, y: 600, hp: baseSnap.player.maxHp },
      enemies: swarmEnemies,
      slashes: [],
      shockwaves: [],
      spellEffects: [],
      orbitals: [],
      projectiles: [],
      drops: [],
    };

    // Prime lastSwarmEnemyCount = 60 (>= 45)
    renderer.render(swarmSnap, 1 / 60, [], null);

    const internal = renderer as unknown as {
      floatingNumbers: StubFloatingNumber[];
    };

    const countActiveNonBossNumbers = () =>
      internal.floatingNumbers.filter((fn) => fn.active && fn.enemyId >= 0).length;

    let maxActiveClustered = 0;

    // Feed 24 clustered non-boss crits across 8 consecutive frames (3 crits/frame, enemyIds 100..123)
    for (let frame = 0; frame < 8; frame++) {
      const batch: SimEvent[] = [];
      for (let k = 0; k < 3; k++) {
        const idx = frame * 3 + k;
        const target = swarmEnemies[idx]!;
        batch.push({
          type: 'damage_dealt',
          tick: frame + 1,
          enemyId: target.id,
          x: target.x,
          y: target.y,
          amount: 246,
          crit: true,
          isSpell: true,
          element: 'thunder',
        });
      }
      renderer.onSimEvents(batch, null);
      renderer.render(swarmSnap, 1 / 60, [], null);
      maxActiveClustered = Math.max(maxActiveClustered, countActiveNonBossNumbers());
    }

    // (a) Active non-boss enemy floating numbers stay capped <= 14
    expect(maxActiveClustered).toBeLessThanOrEqual(14);

    // Advance >= 0.12s (8 frames @ 1/60s = 0.133s, avoiding render's 0.1s dt clamp) so deferred flush runs
    for (let f = 0; f < 8; f++) {
      renderer.render(swarmSnap, 1 / 60, [], null);
    }

    const activeCrits = internal.floatingNumbers.filter(
      (fn) => fn.active && fn.enemyId >= 0 && fn.isCrit,
    );
    expect(activeCrits.length).toBeGreaterThan(0);

    // (b) Clustered crits spatially coalesce (accumulatedAmount > 246) AND keep trailing "!" after deferred flush
    const coalescedCrits = activeCrits.filter((fn) => fn.accumulatedAmount > 246);
    expect(coalescedCrits.length).toBeGreaterThan(0);
    for (const fn of activeCrits) {
      expect(fn.textDirty).toBe(false);
      expect(fn.text.text).toBe(`${fn.accumulatedAmount}!`);
      expect(fn.text.text.endsWith('!')).toBe(true);
    }

    // Also verify the hard <= 14 non-boss cap holds even when 24 crits are widely spread (>= 175px apart)
    renderer.resetTransientVfx(800, 600);
    renderer.render(swarmSnap, 1 / 60, [], null);
    let maxActiveSpread = 0;
    for (let frame = 0; frame < 8; frame++) {
      const spreadBatch: SimEvent[] = [];
      for (let k = 0; k < 3; k++) {
        const spreadTarget = swarmEnemies[24 + frame * 3 + k]!;
        spreadBatch.push({
          type: 'damage_dealt',
          tick: 20 + frame,
          enemyId: spreadTarget.id,
          x: spreadTarget.x,
          y: spreadTarget.y,
          amount: 246,
          crit: true,
          isSpell: true,
          element: 'thunder',
        });
      }
      renderer.onSimEvents(spreadBatch, null);
      renderer.render(swarmSnap, 1 / 60, [], null);
      maxActiveSpread = Math.max(maxActiveSpread, countActiveNonBossNumbers());
    }
    expect(maxActiveSpread).toBeLessThanOrEqual(14);

    renderer.destroy();
  });

  it('preserves distinct non-coalesced crit popups below the 45-enemy swarm threshold', () => {
    const { scene } = createSpyScene();
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setGraphicsQuality('high');
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'core01-nonswarm-crits', night: 6, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const clusterX = 840;
    const clusterY = 560;

    // 20 active non-boss enemies (< 45 swarm threshold)
    const smallWaveEnemies: EnemyEntity[] = [];
    for (let i = 0; i < 20; i++) {
      const ex = clusterX + (i % 4) * 8;
      const ey = clusterY + Math.floor(i / 4) * 8;
      smallWaveEnemies.push(makeNonBossEnemy(100 + i, ex, ey));
    }

    const smallSnap: CombatSnapshot = {
      ...baseSnap,
      night: 6,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 15,
      player: { ...baseSnap.player, x: 800, y: 600, hp: baseSnap.player.maxHp },
      enemies: smallWaveEnemies,
      slashes: [],
      shockwaves: [],
      spellEffects: [],
      orbitals: [],
      projectiles: [],
      drops: [],
    };

    renderer.render(smallSnap, 1 / 60, [], null);

    // Feed 6 clustered crits across 2 frames (3/frame) — below 45 enemies, all 6 stay distinct
    for (let frame = 0; frame < 2; frame++) {
      const batch: SimEvent[] = [];
      for (let k = 0; k < 3; k++) {
        const target = smallWaveEnemies[frame * 3 + k]!;
        batch.push({
          type: 'damage_dealt',
          tick: frame + 1,
          enemyId: target.id,
          x: target.x,
          y: target.y,
          amount: 246,
          crit: true,
          isSpell: true,
          element: 'thunder',
        });
      }
      renderer.onSimEvents(batch, null);
      renderer.render(smallSnap, 1 / 60, [], null);
    }

    const internal = renderer as unknown as {
      floatingNumbers: StubFloatingNumber[];
    };
    const activeCrits = internal.floatingNumbers.filter(
      (fn) => fn.active && fn.enemyId >= 0 && fn.isCrit,
    );
    expect(activeCrits.length).toBe(6);
    for (const fn of activeCrits) {
      expect(fn.accumulatedAmount).toBe(246);
      expect(fn.text.text).toBe('246!');
    }

    renderer.destroy();
  });
});
