import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

vi.mock('../src/render/InkTextures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/InkTextures')>();
  return {
    ...actual,
    generateInkTextures: () => {},
  };
});

import { ArenaRenderer, type GraphicsQuality } from '../src/render';
import { normalizeGraphicsQuality } from '../src/scenes/ArenaScene';
import { CombatSim, DEFAULT_ARENA_CONFIG } from '../src/sim/combat';
import type { ScoreBreakdown } from '../src/sim/contracts';
import {
  createDefaultMetaSave,
  DEFAULT_META_SETTINGS,
  loadMetaSave,
  META_SAVE_KEY,
  saveMetaSave,
} from '../src/sim/meta';

const INK_SEA_LORD_ID = 'ink_sea_lord' as const;
const INK_SEA_LORD_NIGHT = 20;

function makeStubScene(width = 1280, height = 720) {
  const texts: Array<{
    text: string;
    visible: boolean;
    x: number;
    y: number;
    setText(t: string): unknown;
  }> = [];
  const graphicsList: Array<{
    depth: number;
    fillTriangleCount: number;
    lineBetweenCount: number;
    strokePathCount: number;
    fillCircleCount: number;
  }> = [];

  const makeGraphics = () => {
    const g = {
      depth: 0,
      visible: true,
      fillTriangleCount: 0,
      lineBetweenCount: 0,
      strokePathCount: 0,
      fillCircleCount: 0,
      clear() {
        g.fillTriangleCount = 0;
        g.lineBetweenCount = 0;
        g.strokePathCount = 0;
        g.fillCircleCount = 0;
        return g;
      },
      setDepth(d?: number) {
        if (typeof d === 'number') g.depth = d;
        return g;
      },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle() { return g; },
      fillRect() { return g; },
      fillRoundedRect() { return g; },
      fillCircle() { g.fillCircleCount += 1; return g; },
      fillEllipse() { return g; },
      fillTriangle() { g.fillTriangleCount += 1; return g; },
      lineStyle() { return g; },
      strokeRect() { return g; },
      strokeRoundedRect() { return g; },
      strokeCircle() { return g; },
      strokeEllipse() { return g; },
      strokeTriangle() { return g; },
      lineBetween() { g.lineBetweenCount += 1; return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { g.strokePathCount += 1; return g; },
      fillPath() { return g; },
      destroy() {},
    };
    graphicsList.push(g);
    return g;
  };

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
      isTinted: false,
      texture: { key },
      setOrigin() { return img; },
      setDepth(d?: number) { if (typeof d === 'number') img.depth = d; return img; },
      setBlendMode() { return img; },
      setScale(sx: number, sy?: number) { img.scaleX = sx; img.scaleY = sy ?? sx; return img; },
      setAlpha(a: number) { img.alpha = a; return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setDisplaySize() { return img; },
      setScrollFactor() { return img; },
      setPosition(nx: number, ny: number) { img.x = nx; img.y = ny; return img; },
      setRotation(r: number) { img.rotation = r; return img; },
      setTint() { img.isTinted = true; return img; },
      setTintFill() { img.isTinted = true; return img; },
      clearTint() { img.isTinted = false; return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    return img;
  };

  const makeText = (x: number, y: number, text: string) => {
    const obj = {
      x,
      y,
      text,
      visible: true,
      alpha: 1,
      width: text.length * 10,
      style: { color: '', stroke: '', strokeThickness: 0 },
      setOrigin() { return obj; },
      setDepth() { return obj; },
      setScrollFactor() { return obj; },
      setVisible(v: boolean) { obj.visible = v; return obj; },
      setPosition(nx: number, ny: number) { obj.x = nx; obj.y = ny; return obj; },
      setScale() { return obj; },
      setAlpha(a: number) { obj.alpha = a; return obj; },
      setText(next: string) { obj.text = next; obj.width = next.length * 10; return obj; },
      setColor() { return obj; },
      setStroke() { return obj; },
      setFontSize() { return obj; },
      setFontFamily() { return obj; },
      updateText() { return obj; },
      destroy() {},
    };
    texts.push(obj);
    return obj;
  };

  const makeContainer = (x = 0, y = 0) => {
    const c = {
      x,
      y,
      visible: true,
      add() { return c; },
      setScrollFactor() { return c; },
      setDepth() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition(nx: number, ny: number) { c.x = nx; c.y = ny; return c; },
      setRotation() { return c; },
      destroy() {},
    };
    return c;
  };

  const mainCam = {
    width,
    height,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    setBackgroundColor() {},
    setBounds() {},
  };

  const makeRect = () => {
    const r = {
      setDepth() { return r; },
      setScrollFactor() { return r; },
      setVisible() { return r; },
      setAlpha() { return r; },
      setPosition() { return r; },
      setDisplaySize() { return r; },
      setOrigin() { return r; },
      destroy() {},
    };
    return r;
  };

  const scene = {
    scale: { width, height },
    cameras: { main: mainCam },
    textures: { exists: () => true },
    add: {
      graphics: makeGraphics,
      image: makeImage,
      text: makeText,
      container: makeContainer,
      rectangle: makeRect,
      tileSprite: makeRect,
    },
  };

  return { scene, texts, graphicsList, mainCam };
}

function makeSpellBreakdown(): ScoreBreakdown {
  return {
    handType: 'straight',
    playedCardIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
    scoringCardIds: ['c1', 'c2', 'c3', 'c4', 'c5'],
    baseChips: 60,
    baseMult: 5,
    primaryElement: 'thunder',
    fusionType: 'ember_frost',
    finalChips: 180,
    finalMult: 12,
    finalScore: 2160,
    retriggerCount: 0,
    bonusDrawCount: 0,
    inkDropDelta: 0,
    steps: [],
    shatteredCardIds: [],
    returnedCardIds: [],
  };
}

describe('Settings: Reduced Screen Motion (减少屏幕震动) & Low-Spec Graphics Quality Tiers', () => {
  it('suppresses hitstop, trauma, camera kick, and Boss HUD shake when reduceScreenMotion is enabled or shakeScale is 0', () => {
    const { scene, mainCam } = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    const sim = new CombatSim({
      seed: 'motion-reduce-n20',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [{ id: 'brush_edge', tier: 4, cooldownRemaining: 0 }],
    });
    const baseSnap = sim.getSnapshot();
    const boss = sim.spawnBoss(INK_SEA_LORD_ID, baseSnap.player.x + 120, baseSnap.player.y);
    boss.bossPhase = 2;

    // 1. Default mode: Boss heavy climax triggers real hitstop & trauma
    renderer.triggerHitstop(0.08, true, true);
    renderer.addTrauma(0.6);
    expect(renderer.consumeHitstop(0.04)).toBe(0);

    // 2. Enabling reduceScreenMotion immediately clears in-flight hitstop, trauma & camera kick
    renderer.setReduceScreenMotion(true);
    expect(renderer.getReduceScreenMotion()).toBe(true);
    expect(renderer.isMotionReduced()).toBe(true);
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6);

    // Settle camera baseline
    renderer.render(sim.getSnapshot(), 0.016);
    const camX0 = mainCam.scrollX;
    const camY0 = mainCam.scrollY;

    // Fire heavy fusion cast + boss phase change + boss expose heavy hit + player hurt
    renderer.onSimEvents(
      [
        { type: 'spell_cast', tick: 10, breakdown: makeSpellBreakdown() },
        {
          type: 'boss_phase_changed',
          tick: 10,
          bossId: INK_SEA_LORD_ID,
          phase: 3,
        },
        {
          type: 'damage_dealt',
          tick: 10,
          enemyId: boss.id,
          x: boss.x,
          y: boss.y,
          amount: Math.round(boss.maxHp * 0.25),
          crit: true,
          isSpell: true,
          element: 'ember',
        },
        { type: 'player_damaged', tick: 10, amount: 12, dodged: false, hpAfter: 88 },
      ],
      sim.getSnapshot().boss,
    );

    // Zero hitstop freeze frames!
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6);

    // Zero camera trauma shake or directional kick!
    renderer.render(sim.getSnapshot(), 0.016);
    expect(mainCam.scrollX).toBeCloseTo(camX0, 5);
    expect(mainCam.scrollY).toBeCloseTo(camY0, 5);

    // Boss HUD bar container stays strictly centered (zero horizontal shake!)
    const internal = renderer as unknown as {
      bossHudContainer: { x: number };
      bossHudBaseX: number;
      bossHudShakeTimer: number;
    };
    expect(internal.bossHudShakeTimer).toBe(0);
    expect(internal.bossHudContainer.x).toBe(internal.bossHudBaseX);

    // 3. Re-enabling motion restores hitstop; setting shakeScale(0) also activates isMotionReduced()
    renderer.setReduceScreenMotion(false);
    expect(renderer.isMotionReduced()).toBe(false);
    renderer.triggerHitstop(0.06, true, true);
    expect(renderer.consumeHitstop(0.03)).toBe(0);

    renderer.setShakeScale(0);
    expect(renderer.isMotionReduced()).toBe(true);
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6);
    renderer.triggerHitstop(0.06, true, true);
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6);
  });

  it('throttles floor stains, afterimages, particles, and non-major damage numbers on low quality while preserving crits & zero-earcut Boss rendering', () => {
    const { scene } = makeStubScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    const internal = renderer as unknown as {
      activeFloorStainCount: number;
      activeSplatCount: number;
      activeFloatingCount: number;
      activeImpactSparkCount: number;
    };

    const sim = new CombatSim({
      seed: 'quality-tier-check',
      night: INK_SEA_LORD_NIGHT,
      startingWeapons: [
        { id: 'brush_edge', tier: 4, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 4, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 4, cooldownRemaining: 0 },
        { id: 'incense_burner', tier: 4, cooldownRemaining: 0 },
      ],
    });
    const snap = sim.getSnapshot();
    sim.spawnBoss(INK_SEA_LORD_ID, snap.player.x + 110, snap.player.y);

    // High quality spawns stains, splats, non-major hits, and hit sparks
    expect(renderer.getGraphicsQuality()).toBe('high');
    renderer.onSimEvents([
      { type: 'damage_dealt', tick: 1, enemyId: 99, x: snap.player.x + 80, y: snap.player.y, amount: 18, crit: false, isSpell: false },
      { type: 'enemy_killed', tick: 1, enemyId: 99, kind: 'ink_spirit', x: snap.player.x + 80, y: snap.player.y, elite: false },
    ]);
    expect(internal.activeFloorStainCount).toBeGreaterThan(0);
    expect(internal.activeSplatCount).toBeGreaterThan(0);
    expect(internal.activeFloatingCount).toBeGreaterThan(0);

    // Switching to low immediately clears active floor stains & suppresses non-major popups / stains
    renderer.setGraphicsQuality('low');
    expect(renderer.getGraphicsQuality()).toBe('low');
    expect(internal.activeFloorStainCount).toBe(0);
    renderer.resetTransientVfx(snap.player.x, snap.player.y);

    renderer.onSimEvents([
      { type: 'damage_dealt', tick: 2, enemyId: 100, x: snap.player.x + 90, y: snap.player.y, amount: 18, crit: false, isSpell: false },
      { type: 'enemy_killed', tick: 2, enemyId: 100, kind: 'ink_spirit', x: snap.player.x + 90, y: snap.player.y, elite: false },
    ]);
    expect(internal.activeFloorStainCount).toBe(0);
    expect(internal.activeFloatingCount).toBe(0); // non-major weapon hit suppressed on low!

    // Major crit hits STILL display floating damage numbers & crit sparks on low!
    renderer.onSimEvents([
      { type: 'damage_dealt', tick: 3, enemyId: 101, x: snap.player.x + 90, y: snap.player.y, amount: 420, crit: true, isSpell: true, element: 'thunder' },
    ]);
    expect(internal.activeFloatingCount).toBe(1);
    expect(internal.activeImpactSparkCount).toBeGreaterThan(0);

    // Zero-earcut verification: Ink Sea Lord boss graphics uses direct fillTriangle fan, ZERO fillCircle calls!
    const bossInkSeaG = (
      renderer as unknown as {
        bossInkSeaGraphics: { fillCircleCount: number; fillTriangleCount: number };
      }
    ).bossInkSeaGraphics;
    expect(bossInkSeaG).toBeDefined();
    renderer.render(sim.getSnapshot(), 0.016);
    expect(bossInkSeaG.fillCircleCount).toBe(0);
    expect(bossInkSeaG.fillTriangleCount).toBeGreaterThan(20);

    // Pure quality normalizer sanitizes unknown values cleanly
    const tiers: GraphicsQuality[] = ['high', 'medium', 'low'];
    for (const q of tiers) {
      expect(normalizeGraphicsQuality(q)).toBe(q);
    }
    expect(normalizeGraphicsQuality('LOW')).toBe('low');
    expect(normalizeGraphicsQuality('invalid')).toBe('high');
    expect(normalizeGraphicsQuality(undefined)).toBe('high');
  });

  it('persists and sanitizes native MetaSave graphicsQuality & reduceScreenMotion settings cleanly', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };

    const initial = loadMetaSave(storage);
    expect(initial.data.settings.graphicsQuality).toBe(DEFAULT_META_SETTINGS.graphicsQuality);
    expect(initial.data.settings.reduceScreenMotion).toBe(DEFAULT_META_SETTINGS.reduceScreenMotion);

    const base = createDefaultMetaSave();
    const updated = {
      ...base,
      settings: {
        ...base.settings,
        graphicsQuality: 'low' as const,
        reduceScreenMotion: true,
      },
    };
    expect(saveMetaSave(storage, updated).ok).toBe(true);
    expect(store.has(META_SAVE_KEY)).toBe(true);

    const reloaded = loadMetaSave(storage);
    expect(reloaded.data.settings.graphicsQuality).toBe('low');
    expect(reloaded.data.settings.reduceScreenMotion).toBe(true);

    // Corrupted storage falls back safely to defaults
    store.set(META_SAVE_KEY, '{bad-json');
    const recovered = loadMetaSave(storage);
    expect(recovered.recoveredFromCorruption).toBe(true);
    expect(recovered.data.settings.graphicsQuality).toBe(DEFAULT_META_SETTINGS.graphicsQuality);
    expect(recovered.data.settings.reduceScreenMotion).toBe(DEFAULT_META_SETTINGS.reduceScreenMotion);
  });
});
