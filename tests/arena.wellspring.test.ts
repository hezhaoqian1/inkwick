import { describe, expect, it, vi } from 'vitest';
import {
  CombatSim,
  INK_WELLSPRING_BURST_RADIUS_PX,
  INK_WELLSPRING_CAST_RANGE_PX,
  INK_WELLSPRING_CHARGE_DECAY_RATE,
  INK_WELLSPRING_CHARGE_SEC,
  INK_WELLSPRING_DURATION_SEC,
  INK_WELLSPRING_MAX_DIST_PX,
  INK_WELLSPRING_MIN_DIST_PX,
  INK_WELLSPRING_NIGHTS,
  INK_WELLSPRING_RADIUS_PX,
  INK_WELLSPRING_SOUTH_WALL_MARGIN_PX,
  INK_WELLSPRING_SPAWN_TIME_SEC,
  INK_WELLSPRING_WALL_MARGIN_PX,
  getEnemyHpScale,
  getInkWellspringBonusInkDrops,
  getInkWellspringBurstDamage,
  isInkWellspringNight,
} from '../src/sim/combat';
import { CardEngine } from '../src/sim/cards';
import { HAND_BASE_STATS, SECTS, WICKS_BY_ID } from '../src/data';
import { ReplayPlayer, ReplayRecorder, SeededRng } from '../src/sim/core';
import type { Card, InputFrame } from '../src/sim/contracts';
import { SynthAudio } from '../src/audio/SynthAudio';

vi.mock('phaser', () => ({
  default: {
    BlendModes: {
      NORMAL: 0,
      ADD: 1,
      MULTIPLY: 2,
      SCREEN: 3,
    },
    Display: {
      Color: {
        GetColor: (r: number, g: number, b: number) => ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff),
      },
    },
  },
}));

vi.mock('../src/render/InkTextures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/InkTextures')>();
  return {
    ...actual,
    generateInkTextures: vi.fn(),
  };
});

import { ArenaRenderer } from '../src/render/ArenaRenderer';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function stepUntil(sim: CombatSim, maxTicks: number, predicate: () => boolean): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (predicate()) return true;
    sim.step(IDLE);
  }
  return predicate();
}

function walkToward(sim: CombatSim, targetX: number, targetY: number, maxTicks: number): void {
  for (let i = 0; i < maxTicks; i++) {
    const snap = sim.getSnapshot();
    const dx = targetX - snap.player.x;
    const dy = targetY - snap.player.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 6) {
      sim.step(IDLE);
    } else {
      sim.step({ moveX: dx / dist, moveY: dy / dist, dash: false });
    }
  }
}

interface StubText {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  uploadCount: number;
  originY: number;
  destroyCalled: boolean;
  style: {
    color: string;
    stroke: string;
    strokeThickness: number;
  };
  setText(v: string): StubText;
  updateText(): StubText;
  setColor(): StubText;
  setStroke(): StubText;
  setFontFamily(): StubText;
  setFontSize(): StubText;
  setOrigin(_ox: number, oy?: number): StubText;
  setDepth(): StubText;
  setScrollFactor(): StubText;
  setVisible(v: boolean): StubText;
  setAlpha(a: number): StubText;
  setPosition(nx: number, ny: number): StubText;
  setScale(): StubText;
  setAngle(): StubText;
  setWordWrapWidth(): StubText;
  destroy(): void;
}

interface StubGraphics {
  strokeColors: number[];
  fillColors: number[];
  arcCount: number;
  lineBetweenCount: number;
  clear(): StubGraphics;
  setDepth(): StubGraphics;
  setScrollFactor(): StubGraphics;
  setVisible(): StubGraphics;
  fillStyle(color?: number): StubGraphics;
  fillRect(): StubGraphics;
  fillRoundedRect(): StubGraphics;
  fillCircle(): StubGraphics;
  fillEllipse(): StubGraphics;
  fillTriangle(): StubGraphics;
  lineStyle(_w?: number, color?: number): StubGraphics;
  strokeRect(): StubGraphics;
  strokeRoundedRect(): StubGraphics;
  strokeCircle(): StubGraphics;
  strokeEllipse(): StubGraphics;
  strokeTriangle(): StubGraphics;
  lineBetween(): StubGraphics;
  beginPath(): StubGraphics;
  moveTo(): StubGraphics;
  lineTo(): StubGraphics;
  arc(): StubGraphics;
  closePath(): StubGraphics;
  strokePath(): StubGraphics;
  fillPath(): StubGraphics;
  destroy(): void;
}

function createFakePhaserScene() {
  const graphicsList: StubGraphics[] = [];
  const textList: StubText[] = [];

  const makeImage = (key = '') => {
    const img = {
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      texture: { key },
      setOrigin() { return img; },
      setDepth() { return img; },
      setBlendMode() { return img; },
      setScale(sx: number, sy?: number) { img.scaleX = sx; img.scaleY = sy ?? sx; return img; },
      setAlpha(a: number) { img.alpha = a; return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setDisplaySize() { return img; },
      setScrollFactor() { return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setRotation(r: number) { img.rotation = r; return img; },
      setTint() { return img; },
      setTintFill() { return img; },
      clearTint() { return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = (): StubGraphics => {
    let activeLineColor = 0;
    let activeFillColor = 0;
    const g: StubGraphics = {
      strokeColors: [],
      fillColors: [],
      arcCount: 0,
      lineBetweenCount: 0,
      clear() {
        g.strokeColors.length = 0;
        g.fillColors.length = 0;
        g.arcCount = 0;
        g.lineBetweenCount = 0;
        return g;
      },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible() { return g; },
      fillStyle(color?: number) {
        if (typeof color === 'number') activeFillColor = color;
        return g;
      },
      fillRect() { g.fillColors.push(activeFillColor); return g; },
      fillRoundedRect() { g.fillColors.push(activeFillColor); return g; },
      fillCircle() { g.fillColors.push(activeFillColor); return g; },
      fillEllipse() { g.fillColors.push(activeFillColor); return g; },
      fillTriangle() { g.fillColors.push(activeFillColor); return g; },
      lineStyle(_w?: number, color?: number) {
        if (typeof color === 'number') activeLineColor = color;
        return g;
      },
      strokeRect() { g.strokeColors.push(activeLineColor); return g; },
      strokeRoundedRect() { g.strokeColors.push(activeLineColor); return g; },
      strokeCircle() { g.strokeColors.push(activeLineColor); return g; },
      strokeEllipse() { g.strokeColors.push(activeLineColor); return g; },
      strokeTriangle() { g.strokeColors.push(activeLineColor); return g; },
      lineBetween() { g.lineBetweenCount += 1; g.strokeColors.push(activeLineColor); return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { g.arcCount += 1; return g; },
      closePath() { return g; },
      strokePath() { g.strokeColors.push(activeLineColor); return g; },
      fillPath() { g.fillColors.push(activeFillColor); return g; },
      destroy() {},
    };
    graphicsList.push(g);
    return g;
  };

  const makeText = (x: number, y: number, text: string): StubText => {
    const t: StubText = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      uploadCount: 0,
      originY: 0,
      destroyCalled: false,
      style: { color: '#ffffff', stroke: '#1a1714', strokeThickness: 0 },
      setText(v: string) {
        t.text = v;
        t.uploadCount += 1;
        return t;
      },
      updateText() {
        t.uploadCount += 1;
        return t;
      },
      setColor() { return t; },
      setStroke() { return t; },
      setFontFamily() { return t; },
      setFontSize() { return t; },
      setOrigin(_ox: number, oy?: number) {
        t.originY = oy ?? _ox;
        return t;
      },
      setDepth() { return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setAlpha(a: number) { t.alpha = a; return t; },
      setPosition(nx: number, ny: number) { t.x = nx; t.y = ny; return t; },
      setScale() { return t; },
      setAngle() { return t; },
      setWordWrapWidth() { return t; },
      destroy() { t.destroyCalled = true; },
    };
    textList.push(t);
    return t;
  };

  const makeContainer = (x = 0, y = 0) => {
    const c = {
      x,
      y,
      visible: true,
      alpha: 1,
      setDepth() { return c; },
      setScrollFactor() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setAlpha(a: number) { c.alpha = a; return c; },
      setPosition(nx: number, ny: number) { c.x = nx; c.y = ny; return c; },
      setRotation() { return c; },
      setX(nx: number) { c.x = nx; return c; },
      setY(ny: number) { c.y = ny; return c; },
      setScale() { return c; },
      setSize() { return c; },
      add() { return c; },
      destroy() {},
    };
    return c;
  };

  const mainCam = {
    scrollX: 0,
    scrollY: 0,
    width: 1280,
    height: 720,
    zoom: 1,
    setBounds() { return mainCam; },
    setScroll(sx: number, sy: number) { mainCam.scrollX = sx; mainCam.scrollY = sy; return mainCam; },
    setZoom(z: number) { mainCam.zoom = z; return mainCam; },
    centerOn(cx: number, cy: number) {
      mainCam.scrollX = cx - mainCam.width * 0.5;
      mainCam.scrollY = cy - mainCam.height * 0.5;
      return mainCam;
    },
  };

  const scene = {
    scale: { width: 1280, height: 720 },
    cameras: { main: mainCam },
    textures: { exists: () => true },
    add: {
      tileSprite: () => ({
        setOrigin() { return this; },
        setDepth() { return this; },
        setTint() { return this; },
        destroy() {},
      }),
      rectangle: () => ({
        setOrigin() { return this; },
        setDepth() { return this; },
        setScrollFactor() { return this; },
        setFillStyle() { return this; },
        setSize() { return this; },
        setVisible() { return this; },
        destroy() {},
      }),
      image: (_x?: number, _y?: number, key?: string) => makeImage(key),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, text: string) => makeText(x, y, text),
      container: (x?: number, y?: number) => makeContainer(x, y),
    },
  };

  return { scene: scene as unknown as Phaser.Scene, mainCam, graphicsList, textList };
}

describe('Mid/Late Milestone Mechanic — 聚墨阵眼 (Ink Wellspring)', () => {
  it('spawns deterministically at t=18.0s ONLY on milestone nights [5, 9, 12, 16, 18] with zero drift on other nights and peaceful timeout', () => {
    expect(INK_WELLSPRING_NIGHTS).toEqual([5, 9, 12, 16, 18]);
    expect(INK_WELLSPRING_SPAWN_TIME_SEC).toBe(18.0);
    expect(INK_WELLSPRING_DURATION_SEC).toBe(14.0);
    expect(INK_WELLSPRING_RADIUS_PX).toBe(110);
    expect(INK_WELLSPRING_CAST_RANGE_PX).toBe(195);
    expect(INK_WELLSPRING_CHARGE_SEC).toBe(1.3);

    for (const night of INK_WELLSPRING_NIGHTS) {
      expect(isInkWellspringNight(night)).toBe(true);
      const sim = new CombatSim({
        seed: `wellspring-n${night}`,
        night,
        startingStats: { maxHp: 9999, hpRegen: 50 },
        startingWeapons: [],
      });

      // Dormant before 18.0s
      for (let t = 0; t < 60 * 17; t++) {
        sim.step(IDLE);
      }
      expect(sim.getSnapshot().inkWellspring).toBeNull();

      // Spawns at t >= 18.0s inside safe bounds & distance band [210, 350]
      const spawned = stepUntil(sim, 120, () => sim.getSnapshot().inkWellspring !== null);
      expect(spawned).toBe(true);
      const snap = sim.getSnapshot();
      const ws = snap.inkWellspring!;
      expect(ws.radius).toBe(INK_WELLSPRING_RADIUS_PX);
      expect(ws.maxDuration).toBe(INK_WELLSPRING_DURATION_SEC);
      expect(ws.chargeRequired).toBe(INK_WELLSPRING_CHARGE_SEC);
      expect(ws.bonusInkDrops).toBe(getInkWellspringBonusInkDrops(night));
      expect(ws.bonusInkDrops).toBe(10 + Math.floor(night / 3) * 2);
      expect(ws.litCount).toBe(0);

      const dist = Math.hypot(ws.x - snap.player.x, ws.y - snap.player.y);
      expect(dist).toBeGreaterThanOrEqual(INK_WELLSPRING_MIN_DIST_PX - 1);
      expect(dist).toBeLessThanOrEqual(INK_WELLSPRING_MAX_DIST_PX + 1);
      expect(ws.x).toBeGreaterThanOrEqual(snap.arena.wallInset + INK_WELLSPRING_WALL_MARGIN_PX - 0.1);
      expect(ws.x).toBeLessThanOrEqual(snap.arena.width - snap.arena.wallInset - INK_WELLSPRING_WALL_MARGIN_PX + 0.1);
      expect(ws.y).toBeGreaterThanOrEqual(snap.arena.wallInset + INK_WELLSPRING_WALL_MARGIN_PX - 0.1);
      expect(ws.y).toBeLessThanOrEqual(snap.arena.height - snap.arena.wallInset - INK_WELLSPRING_WALL_MARGIN_PX + 0.1);
    }

    // Timeout on Night 5 expires peacefully after 14s with ZERO burst shockwave and ZERO expiry penalty
    const simTimeout = new CombatSim({
      seed: 'wellspring-timeout-n5',
      night: 5,
      startingStats: { maxHp: 9999, hpRegen: 50 },
      startingWeapons: [],
    });
    expect(stepUntil(simTimeout, 60 * 19, () => simTimeout.getSnapshot().inkWellspring !== null)).toBe(true);
    let expired = false;
    let sawExpiryBurst = false;
    for (let t = 0; t < 60 * 15; t++) {
      const wasActive = simTimeout.getSnapshot().inkWellspring !== null;
      const beforeRem = simTimeout.getSnapshot().inkWellspring?.timeRemaining ?? 0;
      simTimeout.step(IDLE);
      if (wasActive && simTimeout.getSnapshot().inkWellspring === null) {
        expired = true;
        expect(beforeRem).toBeLessThanOrEqual(0.05);
        sawExpiryBurst = simTimeout.getSnapshot().shockwaves.some((sw) => sw.kind === 'ink_wellspring_burst');
        break;
      }
    }
    expect(expired).toBe(true);
    expect(sawExpiryBurst).toBe(false);
    expect(simTimeout.getSnapshot().inkWellspringsLit).toBe(0);

    // Non-milestone nights (N1, N2, N3, N4, N7, N14, N20) MUST NEVER spawn an Ink Wellspring
    for (const night of [1, 2, 3, 4, 7, 14, 20]) {
      expect(isInkWellspringNight(night)).toBe(false);
      const sim = new CombatSim({
        seed: `no-wellspring-n${night}`,
        night,
        startingStats: { maxHp: 9999, hpRegen: 50 },
        startingWeapons: [],
      });
      for (let t = 0; t < 60 * 22; t++) {
        sim.step(IDLE);
        expect(sim.getSnapshot().inkWellspring).toBeNull();
      }
      expect(sim.getSnapshot().inkWellspringsLit).toBe(0);
    }
  });

  it('Path A: stand-charging includes 60% player-radius forgiveness, decays outside, and ignites for scaled AoE clear, 12..22 ink drops, and safe draw without burnout', () => {
    const sim = new CombatSim({
      seed: 'wellspring-path-a-n5',
      night: 5,
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 340, drawSpeed: 0.01 },
      startingWeapons: [],
      openingDrawCount: 4,
    });

    expect(stepUntil(sim, 60 * 19, () => sim.getSnapshot().inkWellspring !== null)).toBe(true);
    const ws = sim.getSnapshot().inkWellspring!;

    // Test 60% player radius forgiveness: stand just beyond radius (110 + 0.45 * player.radius)
    const pRadius = sim.getSnapshot().player.radius;
    const forgiveDist = INK_WELLSPRING_RADIUS_PX + pRadius * 0.42;
    const dx0 = sim.getSnapshot().player.x - ws.x;
    const dy0 = sim.getSnapshot().player.y - ws.y;
    const len0 = Math.max(1, Math.hypot(dx0, dy0));
    const rimX = ws.x + (dx0 / len0) * forgiveDist;
    const rimY = ws.y + (dy0 / len0) * forgiveDist;
    walkToward(sim, rimX, rimY, 95);

    const rimSnap = sim.getSnapshot();
    expect(rimSnap.inkWellspring).not.toBeNull();
    const actualDist = Math.hypot(rimSnap.player.x - ws.x, rimSnap.player.y - ws.y);
    expect(actualDist).toBeGreaterThan(INK_WELLSPRING_RADIUS_PX - 2);
    expect(rimSnap.inkWellspring!.playerInside).toBe(true);
    const chargedBeforeStepOut = rimSnap.inkWellspring!.chargeSec;
    expect(chargedBeforeStepOut).toBeGreaterThan(0);

    // Step clearly outside -> charge decays at INK_WELLSPRING_CHARGE_DECAY_RATE (0.45/s)
    const farX = ws.x + (dx0 / len0) * (INK_WELLSPRING_RADIUS_PX + 70);
    const farY = ws.y + (dy0 / len0) * (INK_WELLSPRING_RADIUS_PX + 70);
    walkToward(sim, farX, farY, 35);
    const afterDecay = sim.getSnapshot().inkWellspring!;
    expect(afterDecay.playerInside).toBe(false);
    expect(afterDecay.chargeSec).toBeLessThan(chargedBeforeStepOut);
    expect(INK_WELLSPRING_CHARGE_DECAY_RATE).toBeCloseTo(0.45, 5);

    // Spawn two enemies near the wellspring and walk right into center to finish charging
    const e1 = sim.spawnEnemy('ink_spirit', ws.x + 55, ws.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', ws.x - 55, ws.y, false);
    expect(getInkWellspringBurstDamage(5)).toBe(Math.round(52 * getEnemyHpScale(5)));
    expect(e1.hp).toBeLessThanOrEqual(getInkWellspringBurstDamage(5));
    expect(e2.hp).toBeLessThanOrEqual(getInkWellspringBurstDamage(5));

    const dropsBefore = sim.getSnapshot().drops.length;
    const inkBefore = sim.getSnapshot().inkDrops;
    const handBefore = sim.getSnapshot().cards.hand.length;
    const killsBefore = sim.getSnapshot().killsThisNight;
    let sawBurst = false;

    for (let t = 0; t < 160; t++) {
      const s = sim.getSnapshot();
      const dx = ws.x - s.player.x;
      const dy = ws.y - s.player.y;
      const d = Math.hypot(dx, dy);
      sim.step(d > 8 ? { moveX: dx / d, moveY: dy / d, dash: false } : IDLE);
      if (sim.getSnapshot().shockwaves.some((sw) => sw.kind === 'ink_wellspring_burst')) {
        sawBurst = true;
        break;
      }
    }

    const after = sim.getSnapshot();
    expect(sawBurst).toBe(true);
    expect(after.inkWellspring).toBeNull();
    expect(after.inkWellspringsLit).toBe(1);
    expect(after.killsThisNight).toBeGreaterThanOrEqual(killsBefore + 2);
    const burstSw = after.shockwaves.find((sw) => sw.kind === 'ink_wellspring_burst')!;
    expect(burstSw.radius).toBe(INK_WELLSPRING_BURST_RADIUS_PX);
    // 12 magnetized ink drops spawned on Night 5 (still on floor or already collected)
    const gainedInkOrDrops = (after.inkDrops - inkBefore) + (after.drops.length - dropsBefore);
    expect(gainedInkOrDrops).toBeGreaterThanOrEqual(getInkWellspringBonusInkDrops(5));
    // Safe bonus draw granted without exceeding hand limit
    expect(after.cards.hand.length).toBeLessThanOrEqual(after.cards.handLimit);
    if (handBefore < after.cards.handLimit) {
      expect(after.cards.hand.length).toBeGreaterThanOrEqual(handBefore + 1);
    }

    // Verify safe-draw burnout guard when hand is ALREADY at full capacity on Night 18 (22 bonus ink drops)
    const simFull = new CombatSim({
      seed: 'wellspring-fullhand-n18',
      night: 18,
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 360 },
      startingWeapons: [],
      openingDrawCount: 7,
    });
    expect(stepUntil(simFull, 60 * 19, () => simFull.getSnapshot().inkWellspring !== null)).toBe(true);
    const ws18 = simFull.getSnapshot().inkWellspring!;
    // Ensure hand is full right before ignition
    expect(simFull.getSnapshot().cards.hand.length).toBe(simFull.getSnapshot().cards.handLimit);
    let burnedOnIgnite = false;
    for (let t = 0; t < 180; t++) {
      simFull.events.drain();
      const s = simFull.getSnapshot();
      const dx = ws18.x - s.player.x;
      const dy = ws18.y - s.player.y;
      const d = Math.hypot(dx, dy);
      simFull.step(d > 8 ? { moveX: dx / d, moveY: dy / d, dash: false } : IDLE);
      if (simFull.getSnapshot().inkWellspringsLit === 1) {
        const evs = simFull.events.drain();
        burnedOnIgnite = evs.some((e) => e.type === 'card_burned_out');
        break;
      }
    }
    expect(simFull.getSnapshot().inkWellspringsLit).toBe(1);
    expect(burnedOnIgnite).toBe(false);
    expect(getInkWellspringBonusInkDrops(18)).toBe(22);
  });

  it('Path B: casting a non-high-card hand within 195px instantly ignites the wellspring, rejecting high_card and out-of-range casts', () => {
    const deck: Card[] = [
      { id: 'w_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'w_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'w_t7', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'w_s9', element: 'shadow', rank: 9, seal: 'none' },
      { id: 'w_e9', element: 'ember', rank: 9, seal: 'none' },
      { id: 'w_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'w_t3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'w_s8', element: 'shadow', rank: 8, seal: 'none' },
    ];
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('wellspring-cast-deck'),
      walkerId: 'lantern_bearer',
      openingDrawCount: 6,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });

    const sim = new CombatSim({
      seed: 'wellspring-path-b-n9',
      night: 9,
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 340, drawSpeed: 0.01 },
      startingWeapons: [],
      cardEngine: engine,
      openingDrawCount: 6,
    });

    expect(stepUntil(sim, 60 * 19, () => sim.getSnapshot().inkWellspring !== null)).toBe(true);
    const ws = sim.getSnapshot().inkWellspring!;

    // 0) Casting a Pair while OUTSIDE 195px cast range MUST NOT ignite
    const initialDist = Math.hypot(sim.getSnapshot().player.x - ws.x, sim.getSnapshot().player.y - ws.y);
    expect(initialDist).toBeGreaterThan(INK_WELLSPRING_CAST_RANGE_PX);
    const handStart = sim.getSnapshot().cards.hand;
    const farPairIdx: number[] = [];
    for (let i = 0; i < handStart.length; i++) {
      if (handStart[i].rank === 9) farPairIdx.push(i);
    }
    if (farPairIdx.length >= 2) {
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: farPairIdx.slice(0, 2) });
      expect(sim.getSnapshot().inkWellspring).not.toBeNull();
      expect(sim.getSnapshot().inkWellspringsLit).toBe(0);
      stepUntil(sim, 60, () => sim.getSnapshot().cards.castCooldownRemaining <= 0);
    }

    // Walk into outer instant-cast ring (152px: outside 110 + 0.6*r stand zone, inside 195px cast range)
    const dx0 = sim.getSnapshot().player.x - ws.x;
    const dy0 = sim.getSnapshot().player.y - ws.y;
    const len0 = Math.max(1, Math.hypot(dx0, dy0));
    const edgeX = ws.x + (dx0 / len0) * 152;
    const edgeY = ws.y + (dy0 / len0) * 152;
    walkToward(sim, edgeX, edgeY, 120);

    const beforeCast = sim.getSnapshot();
    const dist = Math.hypot(beforeCast.player.x - ws.x, beforeCast.player.y - ws.y);
    expect(dist).toBeGreaterThan(INK_WELLSPRING_RADIUS_PX + beforeCast.player.radius * 0.6);
    expect(dist).toBeLessThanOrEqual(INK_WELLSPRING_CAST_RANGE_PX);

    // 1) Singleton high_card MUST NOT ignite
    const singletonIdx = beforeCast.cards.hand.findIndex((c) => c.rank !== 7);
    expect(singletonIdx).toBeGreaterThanOrEqual(0);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [singletonIdx] });
    expect(sim.getSnapshot().inkWellspring).not.toBeNull();
    expect(sim.getSnapshot().inkWellspringsLit).toBe(0);

    // 2) Pair of 7s within 195px MUST instantly ignite
    stepUntil(sim, 60, () => sim.getSnapshot().cards.castCooldownRemaining <= 0);
    const handNow = sim.getSnapshot().cards.hand;
    const pairIdx: number[] = [];
    for (let i = 0; i < handNow.length; i++) {
      if (handNow[i].rank === 7) pairIdx.push(i);
    }
    expect(pairIdx.length).toBeGreaterThanOrEqual(2);
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: pairIdx.slice(0, 2) });

    const afterPair = sim.getSnapshot();
    expect(afterPair.inkWellspring).toBeNull();
    expect(afterPair.inkWellspringsLit).toBe(1);
    expect(afterPair.shockwaves.some((sw) => sw.kind === 'ink_wellspring_burst')).toBe(true);
  });

  it('reuses zero-GC snapshot cache, maintains bit-identical Replay determinism, and tears down cleanly across reset/startNextNight', () => {
    const seed = 'wellspring-replay-det-n5';
    const recorder = new ReplayRecorder(seed, 'lantern_bearer', {
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 320 },
    });
    const liveSim = new CombatSim({
      seed,
      night: 5,
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 320 },
      startingWeapons: [],
    });

    let stepNum = 0;
    let hashWithActive = 0;
    let verifiedZeroGc = false;

    for (let t = 0; t < 60 * 23; t++) {
      stepNum += 1;
      const snap = liveSim.getSnapshot();
      let frame: InputFrame = IDLE;
      if (snap.inkWellspring) {
        if (!verifiedZeroGc) {
          // Zero-GC snapshot object reuse check
          const refB = liveSim.getSnapshot().inkWellspring;
          expect(refB).toBe(snap.inkWellspring);
          hashWithActive = liveSim.getStateHash();
          verifiedZeroGc = true;
        }
        const dx = snap.inkWellspring.x - snap.player.x;
        const dy = snap.inkWellspring.y - snap.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) frame = { moveX: dx / d, moveY: dy / d, dash: false };
      }
      recorder.record(stepNum, frame);
      liveSim.step(frame);
      if (liveSim.getSnapshot().inkWellspringsLit === 1) break;
    }

    expect(verifiedZeroGc).toBe(true);
    expect(liveSim.getSnapshot().inkWellspringsLit).toBe(1);
    const liveFinalHash = liveSim.getStateHash();
    expect(liveFinalHash).not.toBe(hashWithActive);

    // Replay from scratch must match bit-identically
    const player = new ReplayPlayer(recorder.snapshot());
    const replaySim = new CombatSim({
      seed,
      night: 5,
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 320 },
      startingWeapons: [],
    });
    for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
      replaySim.step(player.getInputForTick(tick));
    }
    expect(replaySim.getStateHash()).toBe(liveFinalHash);
    expect(replaySim.getSnapshot().inkWellspringsLit).toBe(1);

    // reset() restores fresh Night 5 state cleanly
    replaySim.reset();
    expect(replaySim.getSnapshot().inkWellspring).toBeNull();
    expect(replaySim.getSnapshot().inkWellspringsLit).toBe(0);

    // startNextNight() clears Night 5 wellspring state cleanly for Night 6
    liveSim.startNextNight();
    expect(liveSim.getSnapshot().night).toBe(6);
    expect(liveSim.getSnapshot().inkWellspring).toBeNull();
    expect(liveSim.getSnapshot().inkWellspringsLit).toBe(0);
  });

  it('renders Ink Wellspring with quantized label uploads (<=6), edge clamping, zero danger-red strokes, and triggers SynthAudio jade chime', () => {
    const { scene, mainCam, textList } = createFakePhaserScene();
    const renderer = new ArenaRenderer(scene, {
      width: 1200,
      height: 900,
      wallInset: 48,
    });

    const sim = new CombatSim({
      seed: 'wellspring-render-n5',
      night: 5,
      startingStats: { maxHp: 9999, hpRegen: 50 },
      startingWeapons: [],
    });
    expect(stepUntil(sim, 60 * 19, () => sim.getSnapshot().inkWellspring !== null)).toBe(true);
    const baseSnap = sim.getSnapshot();
    const baseWs = baseSnap.inkWellspring!;

    const internal = renderer as unknown as {
      inkWellspringLabel: StubText;
      hazardGraphics: StubGraphics;
      fxGraphics: StubGraphics;
    };
    expect(internal.inkWellspringLabel).toBeDefined();

    // 1) Quantized 20% charge steps across 78 frames (1.3s) -> uploadCount <= 6 & zero danger-red (0xc8412d)
    const baseUploads = internal.inkWellspringLabel.uploadCount;
    for (let step = 0; step < 78; step++) {
      const fakeSnap = {
        ...baseSnap,
        enemies: [],
        projectiles: [],
        shockwaves: [],
        slashes: [],
        spellEffects: [],
        inkWellspring: {
          ...baseWs,
          playerInside: true,
          chargeSec: (step / 78) * INK_WELLSPRING_CHARGE_SEC,
          chargeRequired: INK_WELLSPRING_CHARGE_SEC,
        },
      };
      renderer.render(fakeSnap, 1 / 60);
    }
    const chargeUploads = internal.inkWellspringLabel.uploadCount - baseUploads;
    expect(chargeUploads).toBeGreaterThanOrEqual(1);
    expect(chargeUploads).toBeLessThanOrEqual(6);
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 充能中');

    // Verify ZERO danger-vermilion (0xc8412d) strokes on Ink Wellspring ground/fx graphics
    expect(internal.hazardGraphics.strokeColors.length).toBeGreaterThan(0);
    expect(internal.hazardGraphics.strokeColors).not.toContain(0xc8412d);
    expect(internal.fxGraphics.strokeColors).not.toContain(0xc8412d);

    // 2) Edge clamping & HUD clearance + copy switch between far and inCastRange
    const topLeftSnap = {
      ...baseSnap,
      player: { ...baseSnap.player, x: 520, y: 520 },
      inkWellspring: {
        ...baseWs,
        x: mainCam.scrollX + 30,
        y: mainCam.scrollY + 145,
        playerInside: false,
        chargeSec: 0,
      },
    };
    renderer.render(topLeftSnap, 1 / 60);
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 靠近入阵或圈边出成牌');
    expect(internal.inkWellspringLabel.x).toBeGreaterThanOrEqual(mainCam.scrollX + 132);
    expect(internal.inkWellspringLabel.y).toBeGreaterThan(topLeftSnap.inkWellspring.y);

    const castRangeSnap = {
      ...topLeftSnap,
      player: {
        ...topLeftSnap.player,
        x: topLeftSnap.inkWellspring.x + 150,
        y: topLeftSnap.inkWellspring.y,
      },
    };
    renderer.render(castRangeSnap, 1 / 60);
    expect(internal.inkWellspringLabel.text).toContain('聚墨阵眼 · 圈边出成牌瞬点');

    // 3) Shockwave burst floating text shows scaled bonus ink (+12墨 on Night 5) & zero red strokes
    const burstSnap = {
      ...baseSnap,
      enemies: [],
      projectiles: [],
      slashes: [],
      spellEffects: [],
      inkWellspring: null,
      shockwaves: [
        {
          id: 777,
          kind: 'ink_wellspring_burst' as const,
          x: 600,
          y: 450,
          radius: INK_WELLSPRING_BURST_RADIUS_PX,
          timer: 0.48,
          duration: 0.52,
        },
      ],
    };
    renderer.render(burstSnap, 1 / 60);
    expect(internal.inkWellspringLabel.visible).toBe(false);
    expect(textList.some((t) => t.text.includes('聚墨奔涌 · 清场 +12墨'))).toBe(true);
    expect(internal.fxGraphics.strokeColors.length).toBeGreaterThan(0);
    expect(internal.fxGraphics.strokeColors).not.toContain(0xc8412d);

    // 4) Teardown safety
    renderer.resetTransientVfx(600, 450);
    expect(internal.inkWellspringLabel.visible).toBe(false);
    renderer.destroy();
    expect(internal.inkWellspringLabel.destroyCalled).toBe(true);

    // 5) SynthAudio triggers jade chime once per ink_wellspring_burst shockwave
    let oscCount = 0;
    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime() {},
    });
    const fakeCtx = {
      currentTime: 20,
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({ type: 'lowpass', Q: makeParam(), frequency: makeParam(), connect() {} }),
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
      createOscillator: () => {
        oscCount += 1;
        return { type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} };
      },
    };
    const audio = new SynthAudio();
    const audioInt = audio as unknown as { ctx: unknown; masterGain: unknown; noiseBuffer: unknown };
    audioInt.ctx = fakeCtx;
    audioInt.masterGain = { gain: makeParam(), connect() {} };
    audioInt.noiseBuffer = { getChannelData: () => new Float32Array(64) };

    audio.handleShockwaves([
      {
        id: 808,
        kind: 'ink_wellspring_burst',
        x: 600,
        y: 450,
        radius: INK_WELLSPRING_BURST_RADIUS_PX,
        timer: 0.5,
        duration: 0.52,
      },
    ]);
    expect(oscCount).toBeGreaterThanOrEqual(4);
    const afterFirst = oscCount;
    // Duplicate shockwave ID must NOT re-trigger
    audio.handleShockwaves([
      {
        id: 808,
        kind: 'ink_wellspring_burst',
        x: 600,
        y: 450,
        radius: INK_WELLSPRING_BURST_RADIUS_PX,
        timer: 0.4,
        duration: 0.52,
      },
    ]);
    expect(oscCount).toBe(afterFirst);
    audio.destroy();
  });

  it('Audit P1-1/P1-3/P2-5/P2-6: scales exponentially on N18 (ignores umbrella directional shield), rebuilds enemyHash on Path B splits, clamps/hides labels symmetrically, and uses chord dashes', () => {
    // 1) [P1-1] Exponential burst scaling clears N18 ink_spirit & front-facing shadow_umbrella (directional: false)
    for (const night of INK_WELLSPRING_NIGHTS) {
      expect(getInkWellspringBurstDamage(night)).toBe(Math.round(52 * getEnemyHpScale(night)));
    }
    const sim18 = new CombatSim({
      seed: 'wellspring-n18-scaling',
      night: 18,
      startingStats: { maxHp: 99999, hpRegen: 500, moveSpeed: 380 },
      startingWeapons: [],
    });
    expect(stepUntil(sim18, 60 * 19, () => sim18.getSnapshot().inkWellspring !== null)).toBe(true);
    const ws18 = sim18.getSnapshot().inkWellspring!;
    // South wall clearance aligns with 220px bottom hand-bar buffer
    expect(ws18.y).toBeLessThanOrEqual(
      sim18.getSnapshot().arena.height - sim18.getSnapshot().arena.wallInset - INK_WELLSPRING_SOUTH_WALL_MARGIN_PX + 0.1,
    );

    const n18Spirit = sim18.spawnEnemy('ink_spirit', ws18.x + 48, ws18.y, false);
    const n18Umbrella = sim18.spawnEnemy('shadow_umbrella', ws18.x - 48, ws18.y, false);
    // Face shadow_umbrella directly toward the wellspring center (angle = 0) to prove directional shield does NOT block burst
    n18Umbrella.facingAngle = 0;
    const spiritId = n18Spirit.id;
    const umbrellaId = n18Umbrella.id;

    for (let t = 0; t < 180; t++) {
      const s = sim18.getSnapshot();
      const dx = ws18.x - s.player.x;
      const dy = ws18.y - s.player.y;
      const d = Math.hypot(dx, dy);
      sim18.step(d > 8 ? { moveX: dx / d, moveY: dy / d, dash: false } : IDLE);
      if (sim18.getSnapshot().inkWellspringsLit === 1) break;
    }
    expect(sim18.getSnapshot().inkWellspringsLit).toBe(1);
    const aliveIds = new Set(sim18.getSnapshot().enemies.map((e) => e.id));
    expect(aliveIds.has(spiritId)).toBe(false);
    expect(aliveIds.has(umbrellaId)).toBe(false);

    // 2) [P2-5] Path B killing a splitting talisman_doll immediately rebuilds enemyHash in the same tick
    const deck: Card[] = [
      { id: 'sp_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'sp_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'sp_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'sp_s3', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'sp_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'sp_f5', element: 'frost', rank: 5, seal: 'none' },
    ];
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('wellspring-split-hash'),
      walkerId: 'lantern_bearer',
      openingDrawCount: 6,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const simSplit = new CombatSim({
      seed: 'wellspring-split-hash-sim',
      night: 5,
      cardEngine: engine,
      startingStats: { maxHp: 9999, hpRegen: 50, moveSpeed: 360 },
      startingWeapons: [],
      openingDrawCount: 6,
    });
    expect(stepUntil(simSplit, 60 * 19, () => simSplit.getSnapshot().inkWellspring !== null)).toBe(true);
    const wsSplit = simSplit.getSnapshot().inkWellspring!;
    // Walk within Path B cast range (150px) outside stand ring (110px)
    const dxs = simSplit.getSnapshot().player.x - wsSplit.x;
    const dys = simSplit.getSnapshot().player.y - wsSplit.y;
    const lens = Math.max(1, Math.hypot(dxs, dys));
    walkToward(simSplit, wsSplit.x + (dxs / lens) * 150, wsSplit.y + (dys / lens) * 150, 90);
    const doll = simSplit.spawnEnemy('talisman_doll', wsSplit.x + 30, wsSplit.y, false);
    const prevIds = new Set(simSplit.getSnapshot().enemies.map((e) => e.id));
    const hand = simSplit.getSnapshot().cards.hand;
    const pairIndices: number[] = [];
    for (let i = 0; i < hand.length; i++) {
      if (hand[i].rank === 7) pairIndices.push(i);
    }
    expect(pairIndices.length).toBe(2);
    simSplit.step({ moveX: 0, moveY: 0, dash: false, castIndices: pairIndices });
    expect(simSplit.getSnapshot().inkWellspringsLit).toBe(1);
    const splitChildren = simSplit
      .getSnapshot()
      .enemies.filter((e) => e.isSplitChild && e.kind === 'talisman_doll' && !prevIds.has(e.id));
    expect(splitChildren.length).toBeGreaterThanOrEqual(2);
    expect(simSplit.getSnapshot().enemies.some((e) => e.id === doll.id)).toBe(false);
    const internalHash = (
      simSplit as unknown as { enemyHash: { queryCircle(x: number, y: number, r: number): Array<{ id: number }> } }
    ).enemyHash;
    for (const child of splitChildren) {
      const found = internalHash.queryCircle(child.x, child.y, 48).some((e) => e.id === child.id);
      expect(found).toBe(true);
    }

    // 3) [P1-3 + P2-6] Symmetric Y clamping (placeBelow & !placeBelow), off-screen hide, halfPad=152, chord dashes
    const { scene, mainCam } = createFakePhaserScene();
    const renderer = new ArenaRenderer(scene, { width: 1600, height: 1200, wallInset: 48 });
    renderer.resetTransientVfx(640, 304);
    const baseSnap = sim18.getSnapshot();
    const internal = renderer as unknown as {
      inkWellspringLabel: StubText;
      hazardGraphics: StubGraphics;
    };

    // (a) North edge near top HUD (placeBelow = true) -> NEVER rides above topSafeWorldY (124px)
    renderer.render(
      {
        ...baseSnap,
        enemies: [],
        projectiles: [],
        shockwaves: [],
        slashes: [],
        spellEffects: [],
        player: { ...baseSnap.player, x: 640, y: 304 },
        inkWellspring: {
          ...ws18,
          x: 640,
          y: -10, // center just above scrollY=0, bottom rim (100) still inside viewport
          playerInside: false,
          chargeSec: 0,
        },
      },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.visible).toBe(true);
    expect(internal.inkWellspringLabel.originY).toBe(0);
    expect(internal.inkWellspringLabel.y).toBeGreaterThanOrEqual(mainCam.scrollY + 124);
    // [P2-6] 28 dashed segments rendered via lineBetween chords, NOT 28 arc() paths
    expect(internal.hazardGraphics.arcCount).toBeLessThanOrEqual(4);
    expect(internal.hazardGraphics.lineBetweenCount).toBeGreaterThanOrEqual(28);

    // (b) South edge near bottom hand dock (placeBelow = false) -> NEVER sinks below bottomSafeWorldY (720 - 178 = 542)
    renderer.render(
      {
        ...baseSnap,
        enemies: [],
        projectiles: [],
        shockwaves: [],
        slashes: [],
        spellEffects: [],
        player: { ...baseSnap.player, x: 640, y: 304 },
        inkWellspring: {
          ...ws18,
          x: mainCam.scrollX + 20, // left edge tests halfPad >= 152
          y: mainCam.scrollY + 690, // disk partially visible at bottom; y - 120 = 570 would sink behind hand bar without clamp!
          playerInside: false,
          chargeSec: 0,
        },
      },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.visible).toBe(true);
    expect(internal.inkWellspringLabel.originY).toBe(1);
    expect(internal.inkWellspringLabel.x).toBeGreaterThanOrEqual(mainCam.scrollX + 152);
    expect(internal.inkWellspringLabel.y).toBeLessThanOrEqual(mainCam.scrollY + mainCam.height - 178);

    // (c) Completely off-screen beacon disk -> hides world label cleanly
    renderer.render(
      {
        ...baseSnap,
        enemies: [],
        projectiles: [],
        shockwaves: [],
        slashes: [],
        spellEffects: [],
        player: { ...baseSnap.player, x: 640, y: 304 },
        inkWellspring: {
          ...ws18,
          x: 640,
          y: mainCam.scrollY - 220, // y + radius (-110) < scrollY -> completely offscreen north
          playerInside: false,
          chargeSec: 0,
        },
      },
      1 / 60,
    );
    expect(internal.inkWellspringLabel.visible).toBe(false);

    renderer.destroy();
  });
});
