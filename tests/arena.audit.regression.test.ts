import { describe, expect, it, vi } from 'vitest';
import {
  DUAL_SECT_SHOP_CONFIG,
  HAND_BASE_STATS,
  SECTS,
  WICKS_BY_ID,
} from '../src/data';
import {
  MAX_WICK_SLOTS,
  PALETTE_HEX,
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type InputFrame,
  type ScoreBreakdown,
  type SimEvent,
  type SpellModifiers,
  type WalkerId,
  type WickState,
} from '../src/sim/contracts';
import {
  CardEngine,
  countTwinWicks,
  createInitialDeck,
  MAX_COMBAT_EVENT_CASCADE_DEPTH,
} from '../src/sim/cards';
import type { WickDefinition } from '../src/sim/cards/types';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  serializeReplay,
} from '../src/sim/core';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  PAPER_JUDGE_ID,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_RADIUS,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  SpatialHash,
  type SpatialItem,
} from '../src/sim/combat';
import { createInitialShopPlayer, openNightShop } from '../src/sim/shop';
import { runGreedyNightShop } from '../tools/sim/bot';
import { SynthAudio } from '../src/audio/SynthAudio';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

vi.mock('../src/render/InkTextures', () => ({
  TEXTURE_KEYS: {
    RICE_PAPER: 'rice_paper',
    ARENA_VIGNETTE: 'arena_vignette',
    VIEWPORT_VIGNETTE: 'viewport_vignette',
    PLAYER_LANTERN: 'player_lantern',
    LANTERN_GLOW: 'lantern_glow',
    BOSS_PAPER_JUDGE_BODY: 'boss_body',
    BOSS_PAPER_JUDGE_TABLET: 'boss_tablet',
    BOSS_PAPER_JUDGE_BRUSH: 'boss_brush',
    INK_DROP: 'ink_drop',
    INK_STAIN: 'ink_stain',
    INK_SPLAT: 'ink_splat',
    WEAPON_PAPER_UMBRELLA: 'paper_umbrella',
    PROJ_ENEMY_DANGER: 'proj_enemy',
    PROJ_REFLECTED: 'proj_reflected',
    PROJ_TALISMAN_DART: 'proj_dart',
    PROJ_LANTERN_FLAME: 'proj_flame',
    PROJ_INK_BOLT: 'proj_bolt',
    PROJ_ABACUS_BEAD: 'proj_bead',
  },
  ENEMY_VISUAL_SPECS: {
    ink_spirit: { key: 'ink_spirit', refRadius: 17, originX: 0.5, originY: 0.5, rotateMode: 'move' },
    paper_kite: { key: 'paper_kite', refRadius: 17, originX: 0.5, originY: 0.5, rotateMode: 'facing' },
    lantern_ghost: { key: 'lantern_ghost', refRadius: 16, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    shadow_umbrella: { key: 'shadow_umbrella', refRadius: 20, originX: 0.5, originY: 0.5, rotateMode: 'facing' },
    crow_flock: { key: 'crow_flock', refRadius: 13, originX: 0.5, originY: 0.5, rotateMode: 'move' },
    inkstone_golem: { key: 'inkstone_golem', refRadius: 30, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    talisman_doll: { key: 'talisman_doll', refRadius: 16, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
    night_watchman: { key: 'night_watchman', refRadius: 19, originX: 0.5, originY: 0.5, rotateMode: 'upright' },
  },
  generateInkTextures: () => {},
}));

import { ArenaRenderer } from '../src/render/ArenaRenderer';
import {
  computeObservedSpellLifestealHeal,
  resolveCastDispatchAction,
} from '../src/scenes/ArenaScene';

const IDLE: InputFrame = { moveX: 0, moveY: 0, dash: false };

function makeCard(
  id: string,
  element: ElementType,
  rank: number,
  seal: Card['seal'] = 'none',
): Card {
  return { id, element, rank, seal };
}

function makeBreakdown(overrides: Partial<ScoreBreakdown> = {}): ScoreBreakdown {
  return {
    handType: 'pair',
    playedCardIds: ['c1', 'c2'],
    scoringCardIds: ['c1', 'c2'],
    baseChips: 20,
    baseMult: 2,
    finalChips: 40,
    finalMult: 2,
    finalScore: 80,
    primaryElement: 'ember',
    fusionType: null,
    steps: [],
    retriggerCount: 0,
    shatteredCardIds: [],
    returnedCardIds: [],
    bonusDrawCount: 0,
    inkDropDelta: 0,
    ...overrides,
  };
}

// --- Minimal Instrumented Phaser Scene Stub for Deep ArenaRenderer Testing ---

interface StubText {
  x: number;
  y: number;
  depth: number;
  text: string;
  visible: boolean;
  alpha: number;
  scaleX: number;
  scaleY: number;
  width: number;
  style: {
    color: string;
    stroke: string;
    strokeThickness: number;
    fontFamily?: string;
    fontSize?: string;
  };
  uploadCount: number;
  setText(v: string): StubText;
  setColor(c: string): StubText;
  setStroke(c: string, t: number): StubText;
  updateText(): StubText;
  setFontFamily(f: string): StubText;
  setFontSize(s: number | string): StubText;
  setOrigin(): StubText;
  setDepth(d: number): StubText;
  setScrollFactor(): StubText;
  setVisible(v: boolean): StubText;
  setPosition(x: number, y: number): StubText;
  setScale(sx: number, sy?: number): StubText;
  setAlpha(a: number): StubText;
  destroy(): void;
}

interface StubGraphics {
  clearCount: number;
  depth: number;
  visible: boolean;
  strokeCircles: Array<{ x: number; y: number; r: number }>;
  fillCircles: Array<{ x: number; y: number; r: number }>;
  fillTriangles: Array<{ x1: number; y1: number; x2: number; y2: number; x3: number; y3: number }>;
  fillRectCount: number;
  lineBetweenCount: number;
  strokePathCount: number;
  clear(): StubGraphics;
  setDepth(d?: number): StubGraphics;
  setScrollFactor(): StubGraphics;
  setVisible(v: boolean): StubGraphics;
  fillStyle(): StubGraphics;
  fillRect(): StubGraphics;
  fillRoundedRect(): StubGraphics;
  fillCircle(x?: number, y?: number, r?: number): StubGraphics;
  fillEllipse(): StubGraphics;
  fillTriangle(x1?: number, y1?: number, x2?: number, y2?: number, x3?: number, y3?: number): StubGraphics;
  lineStyle(): StubGraphics;
  strokeRect(): StubGraphics;
  strokeRoundedRect(): StubGraphics;
  strokeCircle(x?: number, y?: number, r?: number): StubGraphics;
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

function createStubPhaserScene(width = 1280, height = 720) {
  const texts: StubText[] = [];
  const graphicsList: StubGraphics[] = [];
  const images: Array<{
    x: number;
    y: number;
    depth: number;
    visible: boolean;
    alpha: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
    tint: number;
    isTinted: boolean;
    tintFill: boolean;
    clearTintCount: number;
    texture: { key: string };
  }> = [];
  const cameraBoundsCalls: Array<{ x: number; y: number; w: number; h: number }> = [];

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
      clearTintCount: 0,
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
      setTint(t: number) { img.tint = t; img.isTinted = true; img.tintFill = false; return img; },
      setTintFill(t: number) { img.tint = t; img.isTinted = true; img.tintFill = true; return img; },
      clearTint() { img.tint = 0xffffff; img.isTinted = false; img.tintFill = false; img.clearTintCount += 1; return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    images.push(img);
    return img;
  };

  const makeGraphics = (): StubGraphics => {
    const g: StubGraphics = {
      clearCount: 0,
      depth: 0,
      visible: true,
      strokeCircles: [],
      fillCircles: [],
      fillTriangles: [],
      fillRectCount: 0,
      lineBetweenCount: 0,
      strokePathCount: 0,
      clear() {
        g.clearCount += 1;
        g.strokeCircles.length = 0;
        g.fillCircles.length = 0;
        g.fillTriangles.length = 0;
        g.fillRectCount = 0;
        g.lineBetweenCount = 0;
        g.strokePathCount = 0;
        return g;
      },
      setDepth(d?: number) { if (typeof d === 'number') g.depth = d; return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle() { return g; },
      fillRect() { g.fillRectCount += 1; return g; },
      fillRoundedRect() { return g; },
      fillCircle(x = 0, y = 0, r = 0) { g.fillCircles.push({ x, y, r }); return g; },
      fillEllipse() { return g; },
      fillTriangle(x1 = 0, y1 = 0, x2 = 0, y2 = 0, x3 = 0, y3 = 0) {
        g.fillTriangles.push({ x1, y1, x2, y2, x3, y3 });
        return g;
      },
      lineStyle() { return g; },
      strokeRect() { return g; },
      strokeRoundedRect() { return g; },
      strokeCircle(x = 0, y = 0, r = 0) { g.strokeCircles.push({ x, y, r }); return g; },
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

  const makeText = (
    x: number,
    y: number,
    text: string,
    style: { color?: string; stroke?: string; strokeThickness?: number } = {},
  ): StubText => {
    const t: StubText = {
      x,
      y,
      depth: 0,
      text,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      width: text.length * 10,
      style: {
        color: style.color ?? '#000000',
        stroke: style.stroke ?? '#ffffff',
        strokeThickness: style.strokeThickness ?? 0,
      },
      uploadCount: 0,
      setText(v: string) {
        t.text = v;
        t.width = v.length * 10;
        t.uploadCount += 1;
        return t;
      },
      setColor(c: string) {
        t.style.color = c;
        t.uploadCount += 1;
        return t;
      },
      setStroke(c: string, th: number) {
        t.style.stroke = c;
        t.style.strokeThickness = th;
        t.uploadCount += 1;
        return t;
      },
      updateText() {
        t.uploadCount += 1;
        return t;
      },
      setFontFamily(f: string) { t.style.fontFamily = f; return t; },
      setFontSize(s: number | string) { t.style.fontSize = String(s); return t; },
      setOrigin() { return t; },
      setDepth(d: number) { t.depth = d; return t; },
      setScrollFactor() { return t; },
      setVisible(v: boolean) { t.visible = v; return t; },
      setPosition(nx: number, ny: number) { t.x = nx; t.y = ny; return t; },
      setScale(sx: number, sy?: number) { t.scaleX = sx; t.scaleY = sy ?? sx; return t; },
      setAlpha(a: number) { t.alpha = a; return t; },
      destroy() {},
    };
    texts.push(t);
    return t;
  };

  const makeContainer = (x: number, y: number, children: unknown[] = []) => {
    const c = {
      x,
      y,
      visible: true,
      children: [...children],
      setScrollFactor() { return c; },
      setDepth() { return c; },
      setVisible(v: boolean) { c.visible = v; return c; },
      setPosition(nx: number, ny: number) { c.x = nx; c.y = ny; return c; },
      setRotation() { return c; },
      setY(ny: number) { c.y = ny; return c; },
      add(items: unknown[]) { c.children.push(...items); return c; },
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
    setBounds(x: number, y: number, w: number, h: number) {
      cameraBoundsCalls.push({ x, y, w, h });
      return mainCam;
    },
  };

  const scene = {
    scale: { width, height },
    cameras: { main: mainCam },
    add: {
      rectangle: (x: number, y: number) => makeImage(x, y, 'rect'),
      tileSprite: (x: number, y: number, _w: number, _h: number, k: string) => makeImage(x, y, k),
      image: (x: number, y: number, k: string) => makeImage(x, y, k),
      graphics: () => makeGraphics(),
      text: (x: number, y: number, txt: string, st?: { color?: string; stroke?: string; strokeThickness?: number }) =>
        makeText(x, y, txt, st),
      container: (x: number, y: number, ch?: unknown[]) => makeContainer(x, y, ch),
    },
  };

  return { scene, texts, graphicsList, images, cameraBoundsCalls, mainCam };
}

// =========================================================================
// 1. bot.ts runGreedyNightShop pendingManualPack regression
// =========================================================================

describe('Audit Regression 1: bot.ts runGreedyNightShop manual scroll pack unpacking', () => {
  it('buys manual scroll packs and unpacks pendingManualPack via pickManualFromPack (raising manualLevels)', () => {
    for (const policy of ['patient', 'impatient'] as const) {
      const basePlayer = createInitialShopPlayer('lantern_bearer', 260);
      // Fill weapon & wick slots so the bot buys & unpacks the shelf manual pack reliably
      const primedPlayer = {
        ...basePlayer,
        weapons: [
          { id: 'brush_edge' as const, tier: 4 as const, cooldownRemaining: 0 },
          { id: 'talisman_dart' as const, tier: 4 as const, cooldownRemaining: 0 },
          { id: 'lantern_flame' as const, tier: 4 as const, cooldownRemaining: 0 },
          { id: 'ink_bolt' as const, tier: 4 as const, cooldownRemaining: 0 },
          { id: 'bronze_bell' as const, tier: 4 as const, cooldownRemaining: 0 },
          { id: 'paper_umbrella' as const, tier: 4 as const, cooldownRemaining: 0 },
        ],
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember' as const, stacks: 0 },
          { id: 'wick_winter_ink', sect: 'frost' as const, stacks: 0 },
          { id: 'wick_thunder_roar', sect: 'thunder' as const, stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow' as const, stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc' as const, stacks: 0 },
        ],
      };

      const levelSumBefore = Object.values(primedPlayer.manualLevels).reduce(
        (sum, lv) => sum + lv,
        0,
      );
      const rng = new SeededRng(`bot-manual-pack-${policy}`);
      const res = runGreedyNightShop(2, primedPlayer, policy, rng, {
        wickPoolMode: 'full',
      });

      const levelSumAfter = Object.values(res.player.manualLevels).reduce(
        (sum, lv) => sum + lv,
        0,
      );

      expect(res.manualsBought).toBeGreaterThanOrEqual(1);
      expect(levelSumAfter).toBe(levelSumBefore + res.manualsBought);
      expect(res.inkSpent).toBeGreaterThan(0);
    }
  });
});

// =========================================================================
// 2. CombatSim: Burn DoT isDot, non-crit event filtering, Cards Team hooks & stat clamping
// =========================================================================

describe('Audit Regression 2: CombatSim Burn DoT, non-crit filtering, Cards Team hooks & stat clamping', () => {
  it('emits isDot: true strictly on Burn DoT damage_dealt and skips cardEngine.onCombatEvent on non-crit damage', () => {
    const receivedCombatEvents: SimEvent[] = [];
    let nextBreakdown = makeBreakdown({ primaryElement: 'ember', finalScore: 100 });
    let cd = 0;
    const hand: Card[] = [
      makeCard('e1', 'ember', 8),
      makeCard('e2', 'ember', 8),
    ];

    const spyEngine: CardEnginePort = {
      getHand: () => hand,
      getDrawPileCount: () => 20,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => cd,
      getDrawProgress: () => 0,
      tick: (dt) => {
        cd = Math.max(0, cd - dt);
        return {};
      },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: (indices) => {
        if (cd > 0 || indices.length === 0) return null;
        cd = 1.0;
        return nextBreakdown;
      },
      onCombatEvent: (ev) => {
        receivedCombatEvents.push(ev);
        return { drawn: [], burnedOut: [], returnedCardIds: [], wickTriggers: [] };
      },
    };

    // 1) Non-crit spell hit + subsequent Burn DoT ticks:
    const sim = new CombatSim({
      seed: 'audit-dot-filter',
      startingWeapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      startingStats: { maxHp: 5000, critChance: 0 },
      cardEngine: spyEngine,
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const target = sim.spawnEnemy('inkstone_golem', p.x + 80, p.y, false);
    target.hp = 5000;
    target.maxHp = 5000;

    // Tick 1: cast Ember spell (direct hit + applies burn) AND brush_edge swings (non-crit)
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const tick1Dmg = sim.events
      .drain()
      .filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt',
      );
    expect(tick1Dmg.length).toBeGreaterThanOrEqual(2);
    expect(tick1Dmg.some((e) => e.isSpell === true && e.isDot !== true)).toBe(true);
    expect(tick1Dmg.some((e) => e.isSpell === false && e.isDot !== true)).toBe(true);

    // Advance 20 ticks (> 0.25s burn tick interval) to trigger Burn DoT
    const dotEvents: Array<Extract<SimEvent, { type: 'damage_dealt' }>> = [];
    for (let t = 0; t < 20; t++) {
      sim.step(IDLE);
      for (const ev of sim.events.drain()) {
        if (ev.type === 'damage_dealt' && ev.isDot === true) {
          dotEvents.push(ev);
        }
      }
    }

    expect(dotEvents.length).toBeGreaterThanOrEqual(1);
    for (const d of dotEvents) {
      expect(d.isDot).toBe(true);
      expect(d.isSpell).toBe(true);
      expect(d.element).toBe('ember');
      expect(d.crit).toBe(false);
    }

    // Zero non-crit damage_dealt events (weapon, direct spell, or Burn DoT) were forwarded to cardEngine.onCombatEvent!
    expect(
      receivedCombatEvents.filter((e) => e.type === 'damage_dealt'),
    ).toHaveLength(0);

    // 2) Guaranteed crit hit MUST still forward damage_dealt(crit: true) to cardEngine.onCombatEvent
    const simCrit = new CombatSim({
      seed: 'audit-crit-forward',
      startingWeapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      startingStats: { maxHp: 5000, critChance: 1 },
      cardEngine: spyEngine,
    });
    simCrit.events.drain();
    receivedCombatEvents.length = 0;
    const pc = simCrit.getSnapshot().player;
    const critDummy = simCrit.spawnEnemy('inkstone_golem', pc.x + 70, pc.y, false);
    critDummy.hp = 5000;
    simCrit.step(IDLE);
    simCrit.events.drain();

    const forwardedCrits = receivedCombatEvents.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt',
    );
    expect(forwardedCrits.length).toBeGreaterThanOrEqual(1);
    expect(forwardedCrits.every((e) => e.crit === true)).toBe(true);
  });

  it('persists wick_coil_lantern stacks from cast() into CombatSim wicks & getShopPlayerSnapshot()', () => {
    const thunderDeck: Card[] = Array.from({ length: 24 }, (_, idx) =>
      makeCard(`th_${idx}`, 'thunder', (idx % 10) + 1),
    );
    const engineRng = new SeededRng('coil-lantern-deck');
    const engine = new CardEngine({
      deck: thunderDeck,
      rng: engineRng,
      walkerId: 'thunder_disciple',
      openingDrawCount: 6,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });

    const sim = new CombatSim({
      seed: 'coil-lantern-persist',
      walkerId: 'thunder_disciple', // +2 derived chains on first cast
      openingDrawCount: 6,
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0 },
      startingWicks: [{ id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 }],
      cardEngine: engine,
    });
    engine.setEquippedWicks(sim.getWicks());
    sim.events.drain();

    const p = sim.getSnapshot().player;
    for (let i = 0; i < 6; i++) {
      const e = sim.spawnEnemy('inkstone_golem', p.x + 80 + i * 25, p.y, false);
      e.hp = 50_000;
      e.maxHp = 50_000;
    }

    // Cast 1: thunder_disciple (+2 walker bonus -> 5 chains) -> counter=5; spell lands 5 hops -> recentThunderChains=5
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getSnapshot().cards.castsThisNight).toBe(1);
    expect(sim.getRecentThunderChains()).toBe(5);
    expect(sim.getWicks()[0]?.stacks).toBe(0);

    // Wait out 1.0s cast cooldown (62 ticks)
    for (let t = 0; t < 62; t++) sim.step(IDLE);

    // Cast 2: +5 chains -> counter=10 (>= 10) -> wick_coil_lantern stacks MUST increment to 1 and sync!
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getSnapshot().cards.castsThisNight).toBe(2);
    expect(sim.getRecentThunderChains()).toBe(5);
    expect(sim.getWicks()[0]?.stacks).toBe(1);
    expect(sim.getSnapshot().wicks[0]?.stacks).toBe(1);

    // Persist through Shop snapshot -> applyShopSnapshot -> startNextNight
    const shopSnap = sim.getShopPlayerSnapshot();
    expect(shopSnap.wicks[0]?.stacks).toBe(1);
    sim.applyShopSnapshot(shopSnap);
    sim.startNextNight();
    expect(sim.getWicks()[0]?.stacks).toBe(1);
  });

  it('consumes CardCombatEventResult.inkDelta from forwardCombatEventToCards (e.g. celadon shatter +25 ink)', () => {
    const spyEngine: CardEnginePort = {
      getHand: () => [makeCard('c1', 'ember', 5)],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => null,
      onCombatEvent: (ev) => ({
        drawn: [],
        burnedOut: [],
        returnedCardIds: [],
        wickTriggers: [],
        inkDelta: ev.type === 'player_dashed' ? 25 : 0,
      }),
    };
    const sim = new CombatSim({
      seed: 'ink-delta-event-hook',
      startingWeapons: [],
      cardEngine: spyEngine,
    });
    expect(sim.getSnapshot().inkDrops).toBe(0);
    sim.step({ moveX: 1, moveY: 0, dash: true });
    expect(sim.getSnapshot().inkDrops).toBe(25);
  });

  it('awards wick_night_peddler +8 ink at night end via settleNightEndEconomy', () => {
    const runNightEnd = (wicks: WickState[]) => {
      const sim = new CombatSim({
        seed: 'night-peddler-econ',
        nightDurationSec: 0.1,
        startingWeapons: [],
        startingStats: { maxHp: 5000 },
        startingWicks: wicks,
      });
      for (let t = 0; t < 15 && sim.getSnapshot().phase === 'combat'; t++) {
        sim.step(IDLE);
      }
      return sim.getSnapshot();
    };

    const baseline = runNightEnd([]);
    const withPeddler = runNightEnd([
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
    ]);

    expect(baseline.phase).toBe('shop');
    expect(withPeddler.phase).toBe('shop');
    expect(withPeddler.inkDrops - baseline.inkDrops).toBe(8);
  });

  it('passes missingHpPct (0..100 scale) into CardCastContext so a per_missing_hp_pct wick scores higher at low HP', () => {
    const customWick: WickDefinition = {
      id: 'wick_test_blood_flame',
      name: '残血灯',
      sect: 'ember',
      rarity: 'rare',
      category: 'add_mult',
      price: 20,
      shortEffect: '每损10%生命 +3 倍率',
      description: '测试用残血灯芯',
      flavor: '',
      scoringRules: [
        {
          phase: 'on_score',
          dynamic: {
            kind: 'per_missing_hp_pct',
            perPct: 10,
            addMult: 3,
          },
        },
      ],
    };
    const customCatalog: Readonly<Record<string, WickDefinition>> = {
      ...WICKS_BY_ID,
      [customWick.id]: customWick,
    };

    const makePairSim = (seed: string) => {
      const deck: Card[] = Array.from({ length: 16 }, (_, idx) =>
        makeCard(`bf_${idx}`, 'ember', 5),
      );
      const engine = new CardEngine({
        deck,
        rng: new SeededRng(`${seed}-cards`),
        openingDrawCount: 4,
        wickCatalog: customCatalog,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const sim = new CombatSim({
        seed,
        startingWeapons: [],
        startingStats: { maxHp: 100, armor: 0, dodge: 0, critChance: 0 },
        startingWicks: [{ id: customWick.id, sect: 'ember', stacks: 0 }],
        cardEngine: engine,
      });
      engine.setEquippedWicks(sim.getWicks());
      return sim;
    };

    // 1) Full HP (0% missing): preview & cast score at baseline
    const fullHpSim = makePairSim('missing-hp-test');
    const fullPreview = fullHpSim.previewCast([0, 1]);
    expect(fullPreview).not.toBeNull();

    // 2) Take 50 damage (50% missing -> 50 / 10 = 5 units -> +15 mult!)
    const lowHpSim = makePairSim('missing-hp-test');
    const p = lowHpSim.getSnapshot().player;
    const hitter = lowHpSim.spawnEnemy('ink_spirit', p.x, p.y, false);
    hitter.contactDamage = 50;
    lowHpSim.step(IDLE);
    expect(lowHpSim.getSnapshot().player.hp).toBe(50);

    const lowPreview = lowHpSim.previewCast([0, 1]);
    expect(lowPreview).not.toBeNull();
    // 50% missing HP / 10% per unit = 5 units -> +15 mult before pair's 1.1x handPowerMult:
    // full HP = 2 * 1.1 = 2.2; 50% HP = (2 + 15) * 1.1 = 18.7
    const lowWickStep = lowPreview!.steps.find((s) => s.sourceId === customWick.id);
    expect(lowWickStep?.multDelta).toBe(15);
    expect(fullPreview!.steps.find((s) => s.sourceId === customWick.id)).toBeUndefined();
    expect(lowPreview!.finalMult).toBeCloseTo(18.7, 4);
    expect(lowPreview!.finalScore).toBeGreaterThan(fullPreview!.finalScore);

    // Verify actual cast also receives missingHpPct === 50 (0..100 scale)
    lowHpSim.events.drain();
    lowHpSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const castEv = lowHpSim.events
      .drain()
      .find(
        (e): e is Extract<SimEvent, { type: 'spell_cast' }> =>
          e.type === 'spell_cast',
      );
    expect(castEv).toBeDefined();
    expect(castEv!.breakdown.finalScore).toBe(lowPreview!.finalScore);

    // Also inspect raw CardCastContext.missingHpPct directly via spy engine
    const capturedCtx: CardCastContext[] = [];
    const ctxSpy: CardEnginePort = {
      getHand: () => [makeCard('k1', 'ember', 5)],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: (_idx, ctx) => {
        capturedCtx.push(ctx);
        return makeBreakdown();
      },
    };
    const spySim = new CombatSim({
      seed: 'ctx-missing-hp',
      startingWeapons: [],
      startingStats: { maxHp: 200, armor: 0, dodge: 0 },
      cardEngine: ctxSpy,
    });
    const sp = spySim.getSnapshot().player;
    const e = spySim.spawnEnemy('ink_spirit', sp.x, sp.y, false);
    e.contactDamage = 80; // 80 / 200 = 40% missing
    spySim.step(IDLE);
    spySim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0] });
    expect(capturedCtx).toHaveLength(1);
    expect(capturedCtx[0]!.missingHpPct).toBeCloseTo(40, 5);
  });

  it('caches getDeck() in O(1) across unchanged ticks and clamps negative defensive/mobility stats safely', () => {
    const sim = new CombatSim({
      seed: 'cache-and-clamp',
      startingWeapons: [{ id: 'talisman_dart', tier: 1, cooldownRemaining: 0 }],
      startingStats: {
        maxHp: 5000,
        moveSpeed: -200,
        pickupRange: -300,
        attackSpeed: -5,
        critChance: -2,
        dodge: 0.99,
      },
    });

    // O(1) deck cache returns identical array reference while no card draw/cast occurs
    const deckRef1 = sim.getDeck();
    sim.step({ moveX: 1, moveY: 0, dash: false });
    const deckRef2 = sim.getDeck();
    expect(deckRef2).toBe(deckRef1);

    // Negative moveSpeed clamped >= 40 (player moves RIGHT, never reversed!)
    const startX = sim.getSnapshot().player.x;
    for (let t = 0; t < 30; t++) {
      sim.step({ moveX: 1, moveY: 0, dash: false });
    }
    expect(sim.getSnapshot().player.x).toBeGreaterThan(startX + 18);

    // Negative pickupRange (-300) clamped >= 16 so (-300)^2 NEVER turns into a 300px magnet!
    const p = sim.getSnapshot().player;
    const farEnemy = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    sim.spawnProjectile({
      owner: 'player',
      x: farEnemy.x,
      y: farEnemy.y,
      vx: 0,
      vy: 0,
      radius: 25,
      damage: 500,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.1,
      maxLifetime: 0.1,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    sim.step(IDLE);
    expect(sim.getSnapshot().drops.length).toBeGreaterThan(0);
    expect(sim.getSnapshot().drops.every((d) => !d.magnetized)).toBe(true);

    // Negative attackSpeed clamped >= 0.1 -> weapon fires with finite positive cooldown
    sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
    sim.step(IDLE);
    const cd = sim.getSnapshot().player.weapons[0]!.cooldownRemaining;
    expect(Number.isFinite(cd)).toBe(true);
    expect(cd).toBeGreaterThan(0);

    // Casting invalidates deck cache cleanly
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0] });
    expect(sim.getDeck()).not.toBe(deckRef1);
  });

  it('evicts oldest player projectile first at 300-projectile cap instead of deleting Boss bullets', () => {
    const sim = new CombatSim({
      seed: 'proj-cap-boss-safe',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 50_000 },
    });
    const p = sim.getSnapshot().player;
    sim.spawnBoss(PAPER_JUDGE_ID, p.x, p.y - 240);

    // Wait until Boss fires its first fan_barrage (7 Boss enemy bullets tracked in bossProjectileIds)
    for (let t = 0; t < 180; t++) {
      sim.step(IDLE);
      if (sim.getSnapshot().projectiles.some((pr) => pr.owner === 'enemy')) {
        break;
      }
    }
    const bossBulletIds = sim
      .getSnapshot()
      .projectiles.filter((pr) => pr.owner === 'enemy')
      .map((pr) => pr.id);
    expect(bossBulletIds.length).toBeGreaterThanOrEqual(7);

    // Flood 305 player projectiles on top of Boss bullets (exceeding 300 cap)
    for (let i = 0; i < 305; i++) {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'talisman_dart',
        x: p.x - 200,
        y: p.y,
        vx: 0,
        vy: 0,
        radius: 5,
        damage: 10,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 5,
        maxLifetime: 5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
    }

    const remainingIds = new Set(sim.getSnapshot().projectiles.map((pr) => pr.id));
    expect(sim.getSnapshot().projectiles.length).toBe(300);
    for (const id of bossBulletIds) {
      expect(remainingIds.has(id)).toBe(true);
    }
  });
});

// =========================================================================
// 3. CombatSim.getStateHash() sensitivity & determinism
// =========================================================================

describe('Audit Regression 3: CombatSim.getStateHash() full-state sensitivity & determinism', () => {
  it('stays bit-identical across identical runs while detecting card, wick, manual, stat & status mutations', () => {
    const baseA = new CombatSim({ seed: 'hash-sense-1', startingWeapons: [] });
    const baseB = new CombatSim({ seed: 'hash-sense-1', startingWeapons: [] });
    for (let t = 0; t < 60; t++) {
      baseA.step(IDLE);
      baseB.step(IDLE);
    }
    expect(baseA.getStateHash()).toBe(baseB.getStateHash());

    const baseHash = baseA.getStateHash();

    // 1) Mutate hand card element, rank, and seal individually
    const makeWithDeckMutation = (mutate: (deck: Card[]) => void) => {
      const deck = createInitialDeck().map((c) => ({ ...c }));
      mutate(deck);
      const eng = new CardEngine({
        deck,
        rng: new SeededRng('hash-deck-test'),
        openingDrawCount: 5,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      return new CombatSim({
        seed: 'hash-deck-sim',
        startingWeapons: [],
        cardEngine: eng,
      });
    };

    const simClean = makeWithDeckMutation(() => {});
    const cleanHash = simClean.getStateHash();
    const firstHandId = simClean.getCardState().hand[0]!.id;
    const firstDrawId = (simClean.getCardEngine() as CardEngine).getState().drawPile[0]!.id;

    const simDiffElement = makeWithDeckMutation((deck) => {
      const c = deck.find((x) => x.id === firstHandId)!;
      c.element = c.element === 'ember' ? 'frost' : 'ember';
    });
    const simDiffRank = makeWithDeckMutation((deck) => {
      const c = deck.find((x) => x.id === firstHandId)!;
      c.rank = c.rank === 10 ? 1 : c.rank + 1;
    });
    const simDiffSeal = makeWithDeckMutation((deck) => {
      const c = deck.find((x) => x.id === firstHandId)!;
      c.seal = 'gold_wax';
    });
    const simDiffDrawPile = makeWithDeckMutation((deck) => {
      const c = deck.find((x) => x.id === firstDrawId)!;
      c.seal = 'cinnabar';
    });

    expect(simDiffElement.getStateHash()).not.toBe(cleanHash);
    expect(simDiffRank.getStateHash()).not.toBe(cleanHash);
    expect(simDiffSeal.getStateHash()).not.toBe(cleanHash);
    expect(simDiffDrawPile.getStateHash()).not.toBe(cleanHash);

    // 2) Wick stacks change
    const simWick0 = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingWicks: [{ id: 'wick_gleaner', sect: 'misc', stacks: 0 }],
    });
    const simWick3 = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingWicks: [{ id: 'wick_gleaner', sect: 'misc', stacks: 3 }],
    });
    expect(simWick0.getStateHash()).not.toBe(simWick3.getStateHash());

    // 3) manualLevels change
    const simMan1 = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingManualLevels: { pair: 1 },
    });
    const simMan4 = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingManualLevels: { pair: 4 },
    });
    expect(simMan1.getStateHash()).not.toBe(simMan4.getStateHash());

    // 4) player.stats change (even stats like armor / luck not directly affecting x/y/hp at tick 0)
    const simStatBase = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingStats: { armor: 0, luck: 0 },
    });
    const simStatArmor = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingStats: { armor: 12, luck: 0 },
    });
    const simStatLuck = new CombatSim({
      seed: 'hash-sense-1',
      startingWeapons: [],
      startingStats: { armor: 0, luck: 8 },
    });
    expect(simStatArmor.getStateHash()).not.toBe(simStatBase.getStateHash());
    expect(simStatLuck.getStateHash()).not.toBe(simStatBase.getStateHash());

    // 5) Enemy status timers change
    const p = baseA.getSnapshot().player;
    const en = baseA.spawnEnemy('ink_spirit', p.x + 250, p.y, false);
    const hPreStatus = baseA.getStateHash();
    expect(hPreStatus).not.toBe(baseHash);
    en.frozenTimer = 1.2;
    expect(baseA.getStateHash()).not.toBe(hPreStatus);
  });
});

// =========================================================================
// 4. bosses.ts: Phase 2 Wave 2 frozen pause & staggered aimLines preservation
// =========================================================================

describe('Audit Regression 4: Paper Judge Phase 2 Wave 2 freeze pause & staggered aimLines', () => {
  it('pauses Wave 2 firing while frozen, preserves staggered Wave 2 aimLines between Wave 1 and Wave 2, and reuses aimLine objects in place', () => {
    const sim = new CombatSim({
      seed: 'boss-p2-wave2-freeze',
      night: PAPER_JUDGE_NIGHT,
      nightDurationSec: 120,
      startingWeapons: [],
      startingStats: { maxHp: 50_000, critChance: 0 },
    });
    sim.events.drain();
    const p = sim.getSnapshot().player;
    const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x, p.y - 260);

    // Push Boss cleanly into Phase 2 via two high-damage hits & wait out transition
    for (let h = 0; h < 2; h++) {
      sim.spawnProjectile({
        owner: 'player',
        weaponId: 'ink_bolt',
        x: boss.x,
        y: boss.y,
        vx: 0,
        vy: 0,
        radius: 12,
        damage: 9000,
        pierceLeft: 0,
        bouncesLeft: 0,
        lifetime: 0.5,
        maxLifetime: 0.5,
        knockback: 0,
        critChance: 0,
        critMult: 1,
      });
      sim.step(IDLE);
      sim.events.drain();
    }
    for (let t = 0; t < 55; t++) {
      sim.step(IDLE);
      sim.events.drain();
    }
    expect(sim.getSnapshot().boss!.phase).toBe(2);
    expect(sim.getSnapshot().boss!.phaseTransitionTimer).toBe(0);

    // Step until fan_barrage telegraph starts, verify in-place object reuse across ticks
    let firstAimLineRef: unknown = null;
    let wave1Angle = 0;
    let wave1Fired = false;

    for (let t = 0; t < 160; t++) {
      const prevAttack = sim.getSnapshot().boss?.attackKind ?? 'none';
      const prevBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;

      sim.step(IDLE);
      sim.events.drain();

      const bSnap = sim.getSnapshot().boss!;
      if (bSnap.attackKind === 'fan_barrage' && bSnap.aimLines.length === 9) {
        if (firstAimLineRef === null) {
          firstAimLineRef = bSnap.aimLines[0];
        } else {
          // Same object reference mutated in place (zero per-tick allocation!)
          expect(bSnap.aimLines[0]).toBe(firstAimLineRef);
        }
        const mid = bSnap.aimLines[4]!;
        wave1Angle = Math.atan2(mid.y2 - mid.y1, mid.x2 - mid.x1);
      }

      const curBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (
        prevAttack === 'fan_barrage' &&
        bSnap.attackKind === 'none' &&
        curBullets - prevBullets >= 9
      ) {
        wave1Fired = true;
        break;
      }
    }

    expect(wave1Fired).toBe(true);

    // Immediately after Wave 1 fires: staggered Wave 2 aimLines (9 lines!) MUST remain active and shifted!
    const afterWave1Boss = sim.getSnapshot().boss!;
    expect(afterWave1Boss.aimLines).toHaveLength(9);
    const wave2Mid = afterWave1Boss.aimLines[4]!;
    const wave2Angle = Math.atan2(wave2Mid.y2 - wave2Mid.y1, wave2Mid.x2 - wave2Mid.x1);
    expect(Math.abs(wave2Angle - wave1Angle)).toBeGreaterThan(0.05);

    const bulletsBeforeFreeze = sim
      .getSnapshot()
      .projectiles.filter((pr) => pr.owner === 'enemy').length;

    // Freeze the Boss for 22 ticks (0.367s > 0.30s Wave 2 delay) by refreshing frozenTimer each tick:
    // Wave 2 MUST NOT fire while Boss is frozen!
    for (let t = 0; t < 22; t++) {
      boss.frozenTimer = 0.35;
      sim.step(IDLE);
      sim.events.drain();
      const curBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      expect(curBullets).toBeLessThanOrEqual(bulletsBeforeFreeze);
      expect(sim.getSnapshot().boss!.aimLines).toHaveLength(9);
    }

    // Clear freeze -> Wave 2 fires ~0.30s (18 ticks) later and clears aimLines immediately!
    boss.frozenTimer = 0;
    let wave2Fired = false;
    for (let t = 0; t < 28; t++) {
      const prevBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      sim.step(IDLE);
      sim.events.drain();
      const curBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      if (curBullets - prevBullets >= 9) {
        wave2Fired = true;
        expect(sim.getSnapshot().boss!.aimLines).toHaveLength(0);
        break;
      }
    }
    expect(wave2Fired).toBe(true);
  });
});

// =========================================================================
// 5. ArenaRenderer: Hitstop duty cycle, Burn DoT vs Physical damage numbers,
//    0.35s merging, trauma cap, single GPU upload, Boss HUD dirty check & camera bounds
// =========================================================================

describe('Audit Regression 5: ArenaRenderer hitstop, trauma cap, damage numbers, GPU uploads & Boss HUD', () => {
  it('does not decrement hitstop cooldowns during freeze, caps duty cycle well below 20%, and skips trash/non-crit hitstop', () => {
    const { scene } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    // 1) Ordinary trash kill and non-crit weapon hit trigger ZERO hitstop
    renderer.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 1,
        enemyId: 10,
        x: 500,
        y: 500,
        amount: 18,
        crit: false,
        isSpell: false,
      },
      {
        type: 'enemy_killed',
        tick: 1,
        enemyId: 10,
        kind: 'ink_spirit',
        x: 500,
        y: 500,
        elite: false,
      },
    ]);
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6);

    // 2) Heavy hitstop freeze (0.055s): cooldown MUST NOT tick down during freeze frames!
    renderer.triggerHitstop(0.055, true);
    expect(renderer.consumeHitstop(0.02)).toBe(0);
    expect(renderer.consumeHitstop(0.02)).toBe(0);
    // Remaining freeze = 0.015s -> passing 0.02s leaves 0.005s live time (cooldown now 0.445s)
    expect(renderer.consumeHitstop(0.02)).toBeCloseTo(0.005, 6);

    // Immediately trying to re-trigger during cooldown (after only 0.40s live time < 0.45s) MUST be ignored!
    expect(renderer.consumeHitstop(0.40)).toBeCloseTo(0.40, 6);
    renderer.triggerHitstop(0.055, true);
    expect(renderer.consumeHitstop(0.016)).toBeCloseTo(0.016, 6); // still blocked (0.405s < 0.45s)!

    // After passing remaining cooldown (>= 0.45s live time), heavy hitstop works again
    expect(renderer.consumeHitstop(0.06)).toBeCloseTo(0.06, 6);
    renderer.triggerHitstop(0.04, true);
    expect(renderer.consumeHitstop(0.016)).toBe(0);

    // 3) Sustained 3-second continuous crit storm at 60Hz: duty cycle MUST stay <= 15% (never ~49%!)
    const { scene: scene2 } = createStubPhaserScene();
    const renderer2 = new ArenaRenderer(
      scene2 as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    let frozenSec = 0;
    const totalFrames = 180; // 3.0s @ 60Hz
    const frameDt = 1 / 60;
    for (let f = 0; f < totalFrames; f++) {
      renderer2.onSimEvents([
        {
          type: 'damage_dealt',
          tick: f + 1,
          enemyId: 99,
          x: 600,
          y: 600,
          amount: 120,
          crit: true,
          isSpell: false,
        },
      ]);
      const liveDt = renderer2.consumeHitstop(frameDt);
      frozenSec += frameDt - liveDt;
    }
    const dutyCycle = frozenSec / (totalFrames * frameDt);
    expect(dutyCycle).toBeGreaterThan(0.04);
    expect(dutyCycle).toBeLessThan(0.15);
  });

  it('merges same-target non-crit hits within 0.35s, suppresses Burn DoT <= 4 with 0 trauma, and never swallows physical <= 4 hits', () => {
    const { scene, texts } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const sim = new CombatSim({ seed: 'renderer-dmg-test', startingWeapons: [] });
    const snap = sim.getSnapshot();

    const getVisibleFloating = () =>
      texts.filter((t) => t.depth === 18 && t.visible);

    // 1) Non-DoT low-damage physical hit (amount = 3, e.g. T1 dart vs shielded shadow_umbrella):
    // MUST pop immediately in Ink Black (#1A1714), NEVER swallowed or tinted Ember orange!
    renderer.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 1,
        enemyId: 101,
        x: 500,
        y: 500,
        amount: 3,
        crit: false,
        isSpell: false,
      },
    ]);
    let popups = getVisibleFloating();
    expect(popups).toHaveLength(1);
    expect(popups[0]!.text).toBe('3');
    expect(popups[0]!.style.color).toBe(PALETTE_HEX.inkBlack);
    expect(popups[0]!.alpha).toBeCloseTo(1.0, 5);
    // Single GPU upload for text + style update!
    expect(popups[0]!.uploadCount).toBe(1);

    // 2) Same-target non-crit hit within 0.35s merges into the SAME popup (3 + 4 = 7)
    renderer.render(snap, 0.15, [], null);
    renderer.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 10,
        enemyId: 101,
        x: 502,
        y: 500,
        amount: 4,
        crit: false,
        isSpell: false,
      },
    ]);
    popups = getVisibleFloating();
    expect(popups).toHaveLength(1);
    expect(popups[0]!.text).toBe('7');

    // 3) Burn DoT (isDot: true, amount = 2) on another enemy:
    // MUST add 0 trauma, suppress until >= 5, then emit ONE soft scorched-orange (#D96B27) popup!
    const { scene: sceneDot, texts: dotTexts } = createStubPhaserScene();
    const rendererDot = new ArenaRenderer(
      sceneDot as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const getDotPopups = () =>
      dotTexts.filter((t) => t.depth === 18 && t.visible);

    rendererDot.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 20,
        enemyId: 202,
        x: 700,
        y: 500,
        amount: 2,
        crit: false,
        element: 'ember',
        isSpell: true,
        isDot: true,
      },
    ]);
    expect(getDotPopups()).toHaveLength(0); // Suppressed (< 5)
    // Verify 0 camera trauma from Burn DoT
    expect((rendererDot as unknown as { trauma: number }).trauma).toBe(0);

    // Also verify Burn DoT (isDot: true) on the EXACT SAME tick as an Ember spell_cast is STILL
    // classified as Burn DoT (isDirectSpell = false, suppressed < 5, adds 0 extra trauma)!
    rendererDot.onSimEvents([
      {
        type: 'spell_cast',
        tick: 25,
        breakdown: makeBreakdown({ primaryElement: 'ember', finalScore: 100 }),
      },
    ]);
    const traumaAfterSpellCast = (rendererDot as unknown as { trauma: number }).trauma;
    rendererDot.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 25,
        enemyId: 203,
        x: 710,
        y: 500,
        amount: 2,
        crit: false,
        element: 'ember',
        isSpell: true,
        isDot: true,
      },
    ]);
    expect(getDotPopups()).toHaveLength(0); // Still suppressed even on Ember spell_cast tick!
    expect((rendererDot as unknown as { trauma: number }).trauma).toBe(traumaAfterSpellCast);

    // Reset trauma to 0 before checking second Burn DoT flush tick adds 0 trauma
    (rendererDot as unknown as { trauma: number }).trauma = 0;

    // Second Burn DoT tick (+3 -> total 5 >= DOT_SUPPRESS_THRESHOLD): pops softly in #D96B27, alpha 0.72, 0 trauma!
    rendererDot.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 35,
        enemyId: 202,
        x: 700,
        y: 500,
        amount: 3,
        crit: false,
        element: 'ember',
        isSpell: true,
        isDot: true,
      },
    ]);
    const flushedDot = getDotPopups();
    expect(flushedDot).toHaveLength(1);
    expect(flushedDot[0]!.text).toBe('5');
    expect(flushedDot[0]!.style.color).toBe('#D96B27');
    expect(flushedDot[0]!.alpha).toBeCloseTo(0.72, 4);
    expect(flushedDot[0]!.uploadCount).toBe(1); // Single GPU upload even when text, color, AND strokeThickness changed!
    expect((rendererDot as unknown as { trauma: number }).trauma).toBe(0);

    // 4) Batch trauma cap <= 0.35 for non-boss bursts, uncapped for Boss climax
    const burstEvents: SimEvent[] = Array.from({ length: 25 }, (_, i) => ({
      type: 'damage_dealt',
      tick: 50,
      enemyId: 300 + i,
      x: 400 + i * 5,
      y: 400,
      amount: 30,
      crit: false,
      isSpell: false,
    }));
    rendererDot.onSimEvents(burstEvents);
    expect((rendererDot as unknown as { trauma: number }).trauma).toBeCloseTo(0.35, 5);

    const { scene: sceneBoss } = createStubPhaserScene();
    const rendererBoss = new ArenaRenderer(
      sceneBoss as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    rendererBoss.onSimEvents([
      { type: 'boss_phase_changed', tick: 60, bossId: PAPER_JUDGE_ID, phase: 2 },
    ]);
    expect((rendererBoss as unknown as { trauma: number }).trauma).toBeGreaterThan(0.5);
  });

  it('dirty-checks Boss HUD bar graphics, respects setBossHudTopY clamping, and expands camera top margin +44 when Boss is active', () => {
    const { scene, cameraBoundsCalls } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    // Initial camera bounds use raised CAMERA_TOP_MARGIN_PX = 108 (-28 - 108 = -136)
    expect(cameraBoundsCalls[0]?.y).toBe(-136);

    const sim = new CombatSim({
      seed: 'boss-hud-dirty-check',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
    });
    sim.spawnBoss(PAPER_JUDGE_ID);
    const bossSnap = sim.getSnapshot();

    // Custom measured top-Y (clamped to [104, 180])
    renderer.setBossHudTopY(156);
    renderer.render(bossSnap, 1 / 60, [], null);

    // Camera bounds dynamically expanded by +44 (-28 - 152 = -180)
    expect(cameraBoundsCalls[cameraBoundsCalls.length - 1]?.y).toBe(-180);

    const bossHudContainer = (renderer as unknown as { bossHudContainer: { y: number } })
      .bossHudContainer;
    expect(bossHudContainer.y).toBe(156);

    // Clamp bounds check: > 180 clamps to 180, < 104 clamps to 104
    renderer.setBossHudTopY(240);
    renderer.render(bossSnap, 1 / 60, [], null);
    expect(bossHudContainer.y).toBe(180);
    renderer.setBossHudTopY(40);
    renderer.render(bossSnap, 1 / 60, [], null);
    expect(bossHudContainer.y).toBe(104);

    // Dirty check: steady Boss HP across 10 render frames does NOT repeatedly clear/redraw bossHudBarGraphics!
    const bossBarGraphics = (
      renderer as unknown as { bossHudBarGraphics: StubGraphics }
    ).bossHudBarGraphics;
    const clearsAfterFirst = bossBarGraphics.clearCount;
    for (let f = 0; f < 10; f++) {
      renderer.render(bossSnap, 1 / 60, [], null);
    }
    expect(bossBarGraphics.clearCount).toBe(clearsAfterFirst);
  });
});

// =========================================================================
// 6. SynthAudio: Burn DoT silence, crit rate limiting & critical cue bypass
// =========================================================================

describe('Audit Regression 6: SynthAudio Burn DoT silence, crit rate limit & priority cue bypass', () => {
  function createStubAudioContext() {
    let now = 1.0;
    let oscStarts = 0;

    const makeParam = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
      setTargetAtTime: () => {},
    });

    const ctx = {
      state: 'running',
      sampleRate: 44100,
      destination: {},
      get currentTime() {
        return now;
      },
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect: () => {} }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        Q: makeParam(),
        frequency: makeParam(),
        connect: () => {},
      }),
      createOscillator: () => ({
        type: 'sine',
        frequency: makeParam(),
        connect: () => {},
        start: () => {
          oscStarts += 1;
        },
        stop: () => {},
      }),
      createBuffer: (_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      }),
      createBufferSource: () => ({
        buffer: null,
        connect: () => {},
        start: () => {},
        stop: () => {},
      }),
    };

    return {
      ctx,
      advance(sec: number) {
        now += sec;
      },
      getOscStarts() {
        return oscStarts;
      },
      resetOscStarts() {
        oscStarts = 0;
      },
    };
  }

  it('ignores Burn DoT events, rate-limits dense crits (>= 0.055s), and never drops Boss phase gong or player hurt', () => {
    const stub = createStubAudioContext();
    const prevAudioCtx = (globalThis as Record<string, unknown>).AudioContext;
    (globalThis as Record<string, unknown>).AudioContext = function () {
      return stub.ctx;
    };

    try {
      const audio = new SynthAudio();
      audio.unlock();

      // 1) Burn DoT events produce ZERO hit oscillators
      audio.handleEvents([
        {
          type: 'damage_dealt',
          tick: 1,
          enemyId: 1,
          x: 0,
          y: 0,
          amount: 4,
          crit: false,
          element: 'ember',
          isSpell: true,
          isDot: true,
        },
      ]);
      expect(stub.getOscStarts()).toBe(0);

      // 2) Rapid crits within 0.055s are rate-limited cleanly
      audio.playHit(true);
      const afterFirstCrit = stub.getOscStarts();
      expect(afterFirstCrit).toBeGreaterThan(0);

      stub.advance(0.02); // < 0.055s -> rate-limited!
      audio.playHit(true);
      expect(stub.getOscStarts()).toBe(afterFirstCrit);

      stub.advance(0.04); // total 0.06s >= 0.055s -> plays again!
      audio.playHit(true);
      expect(stub.getOscStarts()).toBeGreaterThan(afterFirstCrit);

      // 3) Saturate voice pool with 25 active voices: playBossPhaseGong & playPlayerHurt MUST still play!
      const voiceEndTimes = (
        audio as unknown as { voiceEndTimes: number[] }
      ).voiceEndTimes;
      voiceEndTimes.length = 0;
      for (let i = 0; i < 25; i++) {
        voiceEndTimes.push(stub.ctx.currentTime + 2.0);
      }

      stub.resetOscStarts();
      audio.playPlayerHurt();
      const afterHurt = stub.getOscStarts();
      expect(afterHurt).toBeGreaterThan(0);
      expect(voiceEndTimes.length).toBe(26); // Voice expiry tracked cleanly

      audio.playBossPhaseGong();
      expect(stub.getOscStarts()).toBeGreaterThan(afterHurt);
      expect(voiceEndTimes.length).toBe(27);

      audio.destroy();
    } finally {
      if (prevAudioCtx === undefined) {
        delete (globalThis as Record<string, unknown>).AudioContext;
      } else {
        (globalThis as Record<string, unknown>).AudioContext = prevAudioCtx;
      }
    }
  });
});

// =========================================================================
// 7. SpatialHash: Large-item bucket determinism & query correctness
// =========================================================================

describe('Audit Regression 7: SpatialHash large-item bucket determinism & correctness', () => {
  it('separates large items (56px Boss) from normal enemies (16px), bounds grid maxItemRadius, and keeps queries 100% deterministic', () => {
    const hashA = new SpatialHash<SpatialItem>(96);
    const hashB = new SpatialHash<SpatialItem>(96);

    const boss: SpatialItem = { id: 1, x: 300, y: 300, radius: PAPER_JUDGE_RADIUS }; // 56 > 24 -> largeItems
    const nearA: SpatialItem = { id: 2, x: 365, y: 300, radius: 16 }; // dist from (360,300) = 5
    const nearB: SpatialItem = { id: 3, x: 355, y: 300, radius: 16 }; // dist from (360,300) = 5 (tie!)
    const farEnemy: SpatialItem = { id: 4, x: 900, y: 900, radius: 16 };

    for (const item of [boss, nearA, nearB, farEnemy]) {
      hashA.insert(item);
      hashB.insert(item);
    }

    // Normal grid maxItemRadius stays tightly bounded at 16 (NOT inflated to 56 by the Boss!)
    expect((hashA as unknown as { maxItemRadius: number }).maxItemRadius).toBe(16);
    expect((hashA as unknown as { largeItems: SpatialItem[] }).largeItems).toHaveLength(1);

    // Circle query at (360, 300) radius 10: hits Boss (dist 60 <= 10 + 56 = 66), nearA (dist 5), nearB (dist 5); misses farEnemy!
    const outA: SpatialItem[] = [];
    const outB: SpatialItem[] = [];
    hashA.queryCircle(360, 300, 10, outA, true);
    hashB.queryCircle(360, 300, 10, outB, true);

    expect(outA.map((i) => i.id)).toEqual(outB.map((i) => i.id));
    expect(new Set(outA.map((i) => i.id))).toEqual(new Set([1, 2, 3]));
    expect(outA).toHaveLength(3); // Zero duplicates!

    // includeItemRadius = false excludes Boss (center dist 60 > 10)
    const centerOnly = hashA.queryCircle(360, 300, 10, [], false);
    expect(centerOnly.map((i) => i.id).sort((a, b) => a - b)).toEqual([2, 3]);

    // Deterministic tie-breaking in queryNearest: nearA (id 2) wins tie with nearB (id 3)
    const nearestTie = hashA.queryNearest(360, 300, 50, true);
    expect(nearestTie?.id).toBe(2);

    // queryNearest finds the 56px Boss when querying near its outer rim (dist 58, maxRadius 5 -> 5 + 56 = 61)
    const nearestBoss = hashA.queryNearest(242, 300, 5, true);
    expect(nearestBoss?.id).toBe(1);

    // Negative radius edge case matches nothing (no negative^2 false positive!)
    expect(hashA.queryCircle(300, 300, -100, [], false)).toHaveLength(0);
    expect(hashA.queryNearest(300, 300, -100, false)).toBeNull();

    // clear() empties both grid and largeItems cleanly
    hashA.clear();
    expect(hashA.queryCircle(300, 300, 1000, [], true)).toHaveLength(0);
    expect((hashA as unknown as { largeItems: SpatialItem[] }).largeItems).toHaveLength(0);
  });
});

// =========================================================================
// 8. CardEngine <-> CombatSim Contract Alignment: Unified Cascade Depth & Lossless tick()
// =========================================================================

describe('Audit Regression 8: Unified cascade depth & lossless CardEngine.tick() alignment', () => {
  it('aligns forwardCombatEventToCards depth ceiling with cardEngine.getMaxCascadeDepth() (including 0, 1, 2, 3, and clamped/NaN values)', () => {
    const runMockCascade = (reportedDepth: number | undefined): number => {
      let calls = 0;
      let tickFired = false;
      const mockEngine: CardEnginePort = {
        getHand: () => [],
        getDrawPileCount: () => 20,
        getDiscardPileCount: () => 0,
        getCastCooldownRemaining: () => 0,
        getDrawProgress: () => 0,
        tick: () => {
          if (tickFired) return {};
          tickFired = true;
          return { burnedOut: makeCard('burn_root', 'ember', 1) };
        },
        drawCards: () => ({ drawn: [], burnedOut: [] }),
        cast: () => null,
        ...(reportedDepth !== undefined
          ? { getMaxCascadeDepth: () => reportedDepth }
          : {}),
        onCombatEvent: () => {
          calls += 1;
          return {
            drawn: [],
            burnedOut: [makeCard(`burn_c${calls}`, 'ember', (calls % 10) + 1)],
            returnedCardIds: [],
            wickTriggers: [],
          };
        },
      };

      const sim = new CombatSim({
        seed: `cascade-depth-${String(reportedDepth)}`,
        startingWeapons: [],
        cardEngine: mockEngine,
      });
      sim.events.drain();
      sim.step(IDLE);
      return calls;
    };

    // depth = 0 root event always runs; re-forwarding allows up to clamped maxCascadeDepth hops (total 1 + clampedDepth)
    expect(runMockCascade(0)).toBe(1);
    expect(runMockCascade(-5)).toBe(1);
    expect(runMockCascade(1)).toBe(2);
    expect(runMockCascade(1.9)).toBe(2);
    expect(runMockCascade(2)).toBe(3);
    expect(runMockCascade(3)).toBe(4);
    // Out-of-range / non-finite values clamp safely to MAX_COMBAT_EVENT_CASCADE_DEPTH (3 -> 1 root + 3 hops = 4)
    expect(runMockCascade(999)).toBe(MAX_COMBAT_EVENT_CASCADE_DEPTH + 1);
    expect(runMockCascade(Number.POSITIVE_INFINITY)).toBe(
      MAX_COMBAT_EVENT_CASCADE_DEPTH + 1,
    );
    expect(runMockCascade(Number.NEGATIVE_INFINITY)).toBe(
      MAX_COMBAT_EVENT_CASCADE_DEPTH + 1,
    );
    expect(runMockCascade(Number.NaN)).toBe(MAX_COMBAT_EVENT_CASCADE_DEPTH + 1);
    expect(runMockCascade(undefined)).toBe(MAX_COMBAT_EVENT_CASCADE_DEPTH + 1);

    // player_dashed root event on stateless mock also maps 0/1/2/3 -> 1/2/3/4 (1 root dash + N burn re-forwards)
    const runMockDash = (reportedDepth: number): string[] => {
      const seen: string[] = [];
      const mockEngine: CardEnginePort = {
        getHand: () => [],
        getDrawPileCount: () => 20,
        getDiscardPileCount: () => 0,
        getCastCooldownRemaining: () => 0,
        getDrawProgress: () => 0,
        tick: () => ({}),
        drawCards: () => ({ drawn: [], burnedOut: [] }),
        cast: () => null,
        getMaxCascadeDepth: () => reportedDepth,
        onCombatEvent: (ev) => {
          seen.push(ev.type);
          return {
            drawn: [],
            burnedOut: [makeCard(`dash_b${seen.length}`, 'ember', 1)],
            returnedCardIds: [],
            wickTriggers: [],
          };
        },
      };
      const sim = new CombatSim({
        seed: `cascade-dash-${reportedDepth}`,
        startingWeapons: [],
        cardEngine: mockEngine,
      });
      sim.events.drain();
      sim.step({ moveX: 1, moveY: 0, dash: true });
      return seen;
    };
    expect(runMockDash(0)).toEqual(['player_dashed']);
    expect(runMockDash(1)).toEqual(['player_dashed', 'card_burned_out']);
    expect(runMockDash(2)).toEqual([
      'player_dashed',
      'card_burned_out',
      'card_burned_out',
    ]);
    expect(runMockDash(3)).toEqual([
      'player_dashed',
      'card_burned_out',
      'card_burned_out',
      'card_burned_out',
    ]);
  });

  it('respects real CardEngine maxCascadeDepth (0/1/2/3) end-to-end inside CombatSim and never leaks dedup counts on maxCascadeDepth=1 multi-burn', () => {
    const burnCascadeWick: WickDefinition = {
      id: 'wick_test_burn_draw',
      name: '余烬续签',
      sect: 'ember',
      rarity: 'rare',
      category: 'add_mult',
      price: 20,
      shortEffect: '燃尽补摸 1 张',
      description: '测试用：燃尽时补摸 1 张牌',
      flavor: '',
      scoringRules: [],
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 1 } }],
    };

    const runRealCascade = (maxCascadeDepth: number) => {
      const deck: Card[] = Array.from({ length: 24 }, (_, idx) =>
        makeCard(`c_${idx}`, 'ember', (idx % 10) + 1),
      );
      const engine = new CardEngine({
        deck,
        rng: new SeededRng(`real-cascade-${maxCascadeDepth}`),
        config: { maxHandSize: 4, drawInterval: 99, castCooldown: 1 },
        openingDrawCount: 4,
        maxCascadeDepth,
        wickCatalog: {
          ...WICKS_BY_ID,
          [burnCascadeWick.id]: burnCascadeWick,
        },
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const wicks: WickState[] = [
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: burnCascadeWick.id, sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      ];
      engine.setEquippedWicks(wicks);

      const sim = new CombatSim({
        seed: `sim-real-cascade-${maxCascadeDepth}`,
        openingDrawCount: 4,
        startingWeapons: [],
        startingStats: { maxHp: 5000, handLimit: 4 },
        startingWicks: wicks,
        cardEngine: engine,
      });
      sim.events.drain();

      sim.step({ moveX: 1, moveY: 0, dash: true });
      const evs = sim.events.drain();
      const burned = evs.filter((e) => e.type === 'card_burned_out');
      const drawn = evs.filter((e) => e.type === 'card_drawn');
      const lotusStacks =
        sim.getWicks().find((w) => w.id === 'wick_crimson_lotus')?.stacks ?? 0;
      return {
        burnedCount: burned.length,
        drawnCount: drawn.length,
        lotusStacks,
      };
    };

    // maxCascadeDepth=0: only dash's initial 1 draw + 1 burn; zero on_burn draw cascades; crimson_lotus still gets +1!
    const r0 = runRealCascade(0);
    expect(r0.drawnCount).toBe(1);
    expect(r0.burnedCount).toBe(1);
    expect(r0.lotusStacks).toBe(1);

    // maxCascadeDepth=1: dash (1) + 1 cascade wave (1) = 2 draws & 2 burns
    const r1 = runRealCascade(1);
    expect(r1.drawnCount).toBe(2);
    expect(r1.burnedCount).toBe(2);
    expect(r1.lotusStacks).toBe(2);

    // maxCascadeDepth=2: dash (1) + 2 cascade waves (2) = 3 draws & 3 burns
    const r2 = runRealCascade(2);
    expect(r2.drawnCount).toBe(3);
    expect(r2.burnedCount).toBe(3);
    expect(r2.lotusStacks).toBe(3);

    // maxCascadeDepth=3: dash (1) + 3 cascade waves (3) = 4 draws & 4 burns
    const r3 = runRealCascade(3);
    expect(r3.drawnCount).toBe(4);
    expect(r3.burnedCount).toBe(4);
    expect(r3.lotusStacks).toBe(4);

    // Regression against `depth >= maxDepth` off-by-1 bug:
    // Under maxCascadeDepth=1, shrinking handLimit 4 -> 1 in a 5-card deck triggers 4 FIFO burns in 1 tick;
    // depth=1 MUST re-forward to drain CardEngine.internalBurnedCardCounts so zero real burns are swallowed!
    const smallDeck: Card[] = Array.from({ length: 5 }, (_, idx) =>
      makeCard(`k_${idx}`, 'ember', (idx % 10) + 1),
    );
    const shrinkEngine = new CardEngine({
      deck: smallDeck,
      rng: new SeededRng('shrink-depth1-nodrop'),
      config: { maxHandSize: 4, drawInterval: 0.01, castCooldown: 1 },
      openingDrawCount: 4,
      maxCascadeDepth: 1,
      wickCatalog: {
        ...WICKS_BY_ID,
        [burnCascadeWick.id]: burnCascadeWick,
      },
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const shrinkWicks: WickState[] = [
      { id: burnCascadeWick.id, sect: 'ember', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ];
    shrinkEngine.setEquippedWicks(shrinkWicks);
    const shrinkSim = new CombatSim({
      seed: 'shrink-depth1-sim',
      openingDrawCount: 4,
      startingWeapons: [],
      startingStats: { maxHp: 5000, handLimit: 4 },
      startingWicks: shrinkWicks,
      cardEngine: shrinkEngine,
    });
    shrinkSim.events.drain();
    (shrinkSim as unknown as { player: { stats: { handLimit: number } } }).player.stats.handLimit = 1;
    shrinkSim.step(IDLE);
    const shrinkBurned = shrinkSim.events
      .drain()
      .filter((e) => e.type === 'card_burned_out');
    const shrinkLotus =
      shrinkSim.getWicks().find((w) => w.id === 'wick_crimson_lotus')?.stacks ?? 0;
    expect(shrinkBurned.length).toBeGreaterThanOrEqual(8);
    expect(shrinkLotus).toBe(shrinkBurned.length);
  });

  it('consumes lossless CardEngine.tick() burnedOutCards & drawnCards in order and preserves legacy singular fallback', () => {
    // 1) Real CardEngine multi-burn when handLimit shrinks mid-night (7 -> 4 = 4 FIFO burns + 1 draw in 1 tick)
    const deck: Card[] = Array.from({ length: 20 }, (_, idx) =>
      makeCard(`shrink_${idx}`, 'ember', (idx % 10) + 1),
    );
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('lossless-tick-shrink'),
      config: { maxHandSize: 7, drawInterval: 0.01, castCooldown: 1 },
      openingDrawCount: 7,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const wicks: WickState[] = [{ id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 }];
    engine.setEquippedWicks(wicks);

    const sim = new CombatSim({
      seed: 'lossless-tick-sim',
      openingDrawCount: 7,
      startingWeapons: [],
      startingStats: { maxHp: 5000, handLimit: 7 },
      startingWicks: wicks,
      cardEngine: engine,
    });
    const initialHandIds = engine.getHand().map((c) => c.id);
    expect(initialHandIds).toHaveLength(7);
    sim.events.drain();

    // Simulate mid-night hand limit reduction from 7 to 4 before next tick draw (draws 1 -> 8 cards -> burns 4 oldest FIFO!)
    (sim as unknown as { player: { stats: { handLimit: number } } }).player.stats.handLimit = 4;
    sim.step(IDLE);
    const evs = sim.events.drain();

    const burnedEvents = evs.filter(
      (e): e is Extract<SimEvent, { type: 'card_burned_out' }> =>
        e.type === 'card_burned_out',
    );
    const drawnEvents = evs.filter(
      (e): e is Extract<SimEvent, { type: 'card_drawn' }> =>
        e.type === 'card_drawn',
    );
    expect(burnedEvents.map((e) => e.card.id)).toEqual(initialHandIds.slice(0, 4));
    expect(drawnEvents).toHaveLength(1);
    // All 4 FIFO burns forwarded to wick_crimson_lotus (+4 stacks, zero dropped burns!)
    expect(sim.getWicks()[0]?.stacks).toBe(4);

    // 2) Mock returning lossless drawnCards + burnedOutCards AND legacy singular-only fallback
    let mode: 'array' | 'legacy' = 'array';
    const d1 = makeCard('d_1', 'frost', 2);
    const d2 = makeCard('d_2', 'frost', 3);
    const b1 = makeCard('b_1', 'shadow', 4);
    const b2 = makeCard('b_2', 'shadow', 5);
    const legD = makeCard('leg_d', 'thunder', 6);
    const legB = makeCard('leg_b', 'thunder', 7);
    const forwardedBurns: string[] = [];

    const dualMock: CardEnginePort = {
      getHand: () => [d1, d2],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () =>
        mode === 'array'
          ? { drawn: d2, burnedOut: b2, drawnCards: [d1, d2], burnedOutCards: [b1, b2] }
          : { drawn: legD, burnedOut: legB },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => null,
      onCombatEvent: (ev) => {
        if (ev.type === 'card_burned_out') forwardedBurns.push(ev.card.id);
        return { drawn: [], burnedOut: [], returnedCardIds: [], wickTriggers: [] };
      },
    };

    const simMock = new CombatSim({
      seed: 'lossless-tick-mock',
      startingWeapons: [],
      cardEngine: dualMock,
    });
    simMock.events.drain();

    // Array mode: emits & forwards ALL 2 burns + 2 draws in order
    simMock.step(IDLE);
    const arrEvs = simMock.events.drain();
    expect(
      arrEvs
        .filter((e): e is Extract<SimEvent, { type: 'card_burned_out' }> => e.type === 'card_burned_out')
        .map((e) => e.card.id),
    ).toEqual(['b_1', 'b_2']);
    expect(
      arrEvs
        .filter((e): e is Extract<SimEvent, { type: 'card_drawn' }> => e.type === 'card_drawn')
        .map((e) => e.card.id),
    ).toEqual(['d_1', 'd_2']);
    expect(forwardedBurns).toEqual(['b_1', 'b_2']);

    // Legacy singular fallback mode: still emits & forwards singular burn + draw
    mode = 'legacy';
    forwardedBurns.length = 0;
    simMock.step(IDLE);
    const legEvs = simMock.events.drain();
    expect(
      legEvs
        .filter((e): e is Extract<SimEvent, { type: 'card_burned_out' }> => e.type === 'card_burned_out')
        .map((e) => e.card.id),
    ).toEqual(['leg_b']);
    expect(
      legEvs
        .filter((e): e is Extract<SimEvent, { type: 'card_drawn' }> => e.type === 'card_drawn')
        .map((e) => e.card.id),
    ).toEqual(['leg_d']);
    expect(forwardedBurns).toEqual(['leg_b']);
  });
});

// =========================================================================
// 9. Wax Seal Overflow Pulse: ink_seal full-hand burnout 35 AoE ink burst
// =========================================================================

describe('Audit Regression 9: ink_seal full-hand overflow burnout 35 AoE ink burst', () => {
  it('deals 35 * damagePct omnidirectional AoE damage, emits ink_seal_pulse shockwave, kills low-HP enemies same tick, and skips non-ink_seal cards', () => {
    const inkCard: Card = { ...makeCard('ink_0', 'shadow', 7), seal: 'ink_seal' };
    const plainCard: Card = { ...makeCard('plain_0', 'ember', 4), seal: 'none' };
    let burnQueue: Card[] = [plainCard, inkCard];

    const mockEngine: CardEnginePort = {
      getHand: () => [],
      getDrawPileCount: () => 20,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () => {
        const next = burnQueue.shift();
        return next ? { burnedOut: next, burnedOutCards: [next] } : {};
      },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => null,
    };

    const sim = new CombatSim({
      seed: 'ink-seal-overflow-basic',
      startingWeapons: [],
      startingStats: { maxHp: 5000, damagePct: 1.2 },
      cardEngine: mockEngine,
    });
    sim.events.drain();

    const p = sim.getSnapshot().player;
    const nearTank = sim.spawnEnemy('inkstone_golem', p.x + 110, p.y, false);
    nearTank.hp = 200;
    nearTank.maxHp = 200;
    const nearTrash = sim.spawnEnemy('ink_spirit', p.x - 95, p.y, false);
    nearTrash.hp = 30; // <= 35 * 1.2 = 42 -> must die in the same tick!
    nearTrash.maxHp = 30;
    const farEnemy = sim.spawnEnemy('inkstone_golem', p.x + 360, p.y, false);
    farEnemy.hp = 200;
    farEnemy.maxHp = 200;

    // Tick 1: plainCard overflows -> zero pulse damage, zero ink_seal_pulse shockwave
    sim.step(IDLE);
    const plainEvs = sim.events.drain();
    expect(plainEvs.filter((e) => e.type === 'card_burned_out')).toHaveLength(1);
    expect(plainEvs.filter((e) => e.type === 'damage_dealt')).toHaveLength(0);
    expect(sim.getSnapshot().shockwaves.filter((s) => s.kind === 'ink_seal_pulse')).toHaveLength(0);
    expect(nearTank.hp).toBe(200);
    expect(nearTrash.hp).toBe(30);
    expect(farEnemy.hp).toBe(200);

    // Tick 2: inkCard (seal: 'ink_seal') overflows -> 35 * 1.2 = 42 AoE damage within 180px!
    sim.step(IDLE);
    const inkEvs = sim.events.drain();
    const dmgEvs = inkEvs.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> => e.type === 'damage_dealt',
    );
    expect(dmgEvs).toHaveLength(2);
    for (const d of dmgEvs) {
      expect(d.amount).toBeCloseTo(42, 5);
      expect(d.isSpell).toBe(true);
      expect(d.element).toBe('shadow');
      expect(d.crit).toBe(false);
    }
    expect(nearTank.hp).toBeCloseTo(158, 5);
    expect(farEnemy.hp).toBe(200); // Out of 180px pulse radius
    // nearTrash died in the exact same tick via processEnemyDeaths()
    expect(sim.getSnapshot().killsThisRun).toBe(1);
    expect(
      inkEvs.filter((e) => e.type === 'enemy_killed'),
    ).toHaveLength(1);
    const pulses = sim.getSnapshot().shockwaves.filter((s) => s.kind === 'ink_seal_pulse');
    expect(pulses).toHaveLength(1);
    expect(pulses[0]?.radius).toBe(180);
    expect(pulses[0]?.element).toBe('shadow');
  });

  it('fires ink_seal overflow pulse for every burned ink_seal card in multi-burn ticks and exactly once on player_dashed full-hand overflow', () => {
    // 1) Multi-burn tick (2 ink_seal cards burned in 1 tick via burnedOutCards): 2 pulses = 70 damage, dead enemy not double-hit
    const b1: Card = { ...makeCard('mb_1', 'ember', 5), seal: 'ink_seal' };
    const b2: Card = { ...makeCard('mb_2', 'frost', 6), seal: 'ink_seal' };
    let fired = false;
    const multiMock: CardEnginePort = {
      getHand: () => [],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => 0,
      getDrawProgress: () => 0,
      tick: () => {
        if (fired) return {};
        fired = true;
        return { burnedOut: b2, burnedOutCards: [b1, b2] };
      },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => null,
    };
    const simMulti = new CombatSim({
      seed: 'ink-seal-multi-burn',
      startingWeapons: [],
      startingStats: { maxHp: 5000, damagePct: 1.0 },
      cardEngine: multiMock,
    });
    simMulti.events.drain();
    const pm = simMulti.getSnapshot().player;
    const tank = simMulti.spawnEnemy('inkstone_golem', pm.x + 80, pm.y, false);
    tank.hp = 200;
    tank.maxHp = 200;
    const fragile = simMulti.spawnEnemy('ink_spirit', pm.x - 80, pm.y, false);
    fragile.hp = 25; // Dies on pulse #1 -> MUST NOT be hit again by pulse #2!
    fragile.maxHp = 25;

    simMulti.step(IDLE);
    const multiEvs = simMulti.events.drain();
    const tankHits = multiEvs.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === tank.id,
    );
    const fragileHits = multiEvs.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === fragile.id,
    );
    expect(tankHits).toHaveLength(2);
    expect(tank.hp).toBeCloseTo(130, 5); // 200 - 35 - 35
    expect(fragileHits).toHaveLength(1);
    expect(simMulti.getSnapshot().killsThisRun).toBe(1);
    expect(
      simMulti.getSnapshot().shockwaves.filter((s) => s.kind === 'ink_seal_pulse'),
    ).toHaveLength(2);

    // 2) Real CardEngine player_dashed full-hand overflow of an ink_seal card -> fires EXACTLY ONCE (zero double-pulse)
    const deck: Card[] = Array.from({ length: 16 }, (_, idx) => ({
      ...makeCard(`dash_ink_${idx}`, 'thunder', (idx % 10) + 1),
      seal: 'ink_seal' as const,
    }));
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('dash-ink-seal-once'),
      config: { maxHandSize: 4, drawInterval: 99, castCooldown: 1 },
      openingDrawCount: 4,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const wicks: WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ];
    engine.setEquippedWicks(wicks);

    const simDash = new CombatSim({
      seed: 'dash-ink-seal-sim',
      openingDrawCount: 4,
      startingWeapons: [],
      startingStats: { maxHp: 5000, handLimit: 4, damagePct: 1.0 },
      startingWicks: wicks,
      cardEngine: engine,
    });
    simDash.events.drain();
    const pd = simDash.getSnapshot().player;
    const dummy = simDash.spawnEnemy('inkstone_golem', pd.x + 100, pd.y, false);
    dummy.hp = 200;
    dummy.maxHp = 200;

    simDash.step({ moveX: 1, moveY: 0, dash: true });
    const dashEvs = simDash.events.drain();
    const dashDmg = dashEvs.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === dummy.id,
    );
    expect(dashDmg).toHaveLength(1);
    expect(dashDmg[0]?.amount).toBeCloseTo(35, 5);
    expect(dummy.hp).toBeCloseTo(165, 5);
    expect(
      simDash.getSnapshot().shockwaves.filter((s) => s.kind === 'ink_seal_pulse'),
    ).toHaveLength(1);
    expect(
      simDash.getWicks().find((w) => w.id === 'wick_crimson_lotus')?.stacks,
    ).toBe(1);
  });
});

// =========================================================================
// 10. Cross-Element frozenTargetDamageMult across all non-frost spell branches
// =========================================================================

describe('Audit Regression 10: Cross-element frozenTargetDamageMult consumption across all spell branches', () => {
  it('applies frozenTargetDamageMult (1.5x) to frozen targets while keeping unfrozen targets at 1.0x across ember, thunder, shadow, ember_shadow, thunder_shadow & ember_thunder', () => {
    const cases: Array<{
      label: string;
      primaryElement: ElementType;
      fusionType: ScoreBreakdown['fusionType'];
    }> = [
      { label: 'ember', primaryElement: 'ember', fusionType: null },
      { label: 'thunder', primaryElement: 'thunder', fusionType: null },
      { label: 'shadow', primaryElement: 'shadow', fusionType: null },
      { label: 'ember_shadow', primaryElement: 'ember', fusionType: 'ember_shadow' },
      { label: 'thunder_shadow', primaryElement: 'thunder', fusionType: 'thunder_shadow' },
      { label: 'ember_thunder', primaryElement: 'ember', fusionType: 'ember_thunder' },
    ];

    for (const tc of cases) {
      const breakdown: ScoreBreakdown = {
        handType: 'pair',
        primaryElement: tc.primaryElement,
        fusionType: tc.fusionType,
        playedCardIds: ['c1', 'c2'],
        scoringCardIds: ['c1', 'c2'],
        baseChips: 100,
        baseMult: 2,
        steps: [],
        finalChips: 100,
        finalMult: 2,
        finalScore: 200,
        retriggerCount: 0,
        bonusDrawCount: 0,
        shatteredCardIds: [],
        returnedCardIds: [],
        inkDropDelta: 0,
        spellModifiers: {
          frozenTargetDamageMult: 1.5,
          critChanceBonus: -10, // Guarantee deterministic non-crit across shadow branches
        },
      };

      let castDone = false;
      const stubEngine: CardEnginePort = {
        getHand: () => [makeCard('c1', tc.primaryElement, 5), makeCard('c2', tc.primaryElement, 5)],
        getDrawPileCount: () => 10,
        getDiscardPileCount: () => 0,
        getCastCooldownRemaining: () => (castDone ? 1 : 0),
        getDrawProgress: () => 0,
        tick: () => ({}),
        drawCards: () => ({ drawn: [], burnedOut: [] }),
        cast: () => {
          castDone = true;
          return breakdown;
        },
      };

      const sim = new CombatSim({
        seed: `cross-frozen-${tc.label}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stubEngine,
      });
      sim.events.drain();

      const p = sim.getSnapshot().player;
      const frozenTarget = sim.spawnEnemy('inkstone_golem', p.x + 90, p.y, false);
      frozenTarget.hp = 5000;
      frozenTarget.maxHp = 5000;
      frozenTarget.frozenTimer = 3.0;

      const normalTarget = sim.spawnEnemy('inkstone_golem', p.x + 125, p.y, false);
      normalTarget.hp = 5000;
      normalTarget.maxHp = 5000;
      normalTarget.frozenTimer = 0;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const frozenDmg = evs
        .filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.enemyId === frozenTarget.id && e.isDot !== true,
        )
        .reduce((acc, e) => acc + e.amount, 0);
      const normalDmg = evs
        .filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.enemyId === normalTarget.id && e.isDot !== true,
        )
        .reduce((acc, e) => acc + e.amount, 0);

      expect(frozenDmg, `${tc.label} frozenDmg`).toBeGreaterThan(0);
      expect(normalDmg, `${tc.label} normalDmg`).toBeGreaterThan(0);
      // Both direct hits and ember_thunder splash must scale frozen target by 1.5x over unfrozen target!
      expect(frozenDmg / normalDmg, `${tc.label} ratio`).toBeCloseTo(1.5, 1);
    }
  });

  it('applies wick_ice_crack (1.5x frozen damage) on a real CardEngine mixed Ember+Frost hand whose primaryElement is ember', () => {
    const deck: Card[] = [
      makeCard('e8a', 'ember', 8),
      makeCard('e8b', 'ember', 8),
      makeCard('f8c', 'frost', 8),
      makeCard('t2', 'thunder', 2),
      makeCard('s3', 'shadow', 3),
    ];
    const engine = new CardEngine({
      deck,
      rng: new SeededRng('ice-crack-cross-el'),
      config: { maxHandSize: 8, drawInterval: 99, castCooldown: 1 },
      openingDrawCount: 5,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const wicks: WickState[] = [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }];
    engine.setEquippedWicks(wicks);

    const sim = new CombatSim({
      seed: 'ice-crack-cross-sim',
      openingDrawCount: 5,
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      startingWicks: wicks,
      cardEngine: engine,
    });
    sim.events.drain();

    // Find the 3 rank-8 cards (2 ember + 1 frost -> three_of_a_kind, primaryElement='ember', fusionType=null, contains frost -> wick_ice_crack activates 1.5x!)
    const hand = sim.getCardState().hand;
    const rank8Indices = hand
      .map((c, idx) => (c.rank === 8 ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(rank8Indices).toHaveLength(3);

    const p = sim.getSnapshot().player;
    const frozenGolem = sim.spawnEnemy('inkstone_golem', p.x + 85, p.y, false);
    frozenGolem.hp = 5000;
    frozenGolem.maxHp = 5000;
    frozenGolem.frozenTimer = 3.0;

    const dryGolem = sim.spawnEnemy('inkstone_golem', p.x + 110, p.y, false);
    dryGolem.hp = 5000;
    dryGolem.maxHp = 5000;
    dryGolem.frozenTimer = 0;

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: rank8Indices });
    const evs = sim.events.drain();
    const castEv = evs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(castEv?.breakdown.primaryElement).toBe('ember');
    expect(castEv?.breakdown.fusionType).toBeNull();
    expect(castEv?.breakdown.spellModifiers?.frozenTargetDamageMult).toBeCloseTo(1.5, 5);

    const frozenHit = evs.find(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === frozenGolem.id && e.isDot !== true,
    );
    const dryHit = evs.find(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.enemyId === dryGolem.id && e.isDot !== true,
    );
    expect(frozenHit?.amount).toBeGreaterThan(0);
    expect(dryHit?.amount).toBeGreaterThan(0);
    expect((frozenHit!.amount) / (dryHit!.amount)).toBeCloseTo(1.5, 1);
  });
});

// =========================================================================
// 11. Gambler nightStartRandomTempWick lifecycle & Replay determinism
// =========================================================================

describe('Audit Regression 11: Gambler night-start random temporary wick & night-end cleanup', () => {
  it('grants 1 deterministic temporary wick to gambler on night start, applies passive ruleModifiers from tick 0, syncs reset(), and leaves all 5 non-gambler walkers untouched', () => {
    const nonGamblers: readonly WalkerId[] = [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
    ];
    for (const walkerId of nonGamblers) {
      const sim = new CombatSim({
        seed: `non-gambler-${walkerId}`,
        walkerId,
        startingWeapons: [],
      });
      expect(sim.getWicks()).toHaveLength(0);
      sim.startNextNight();
      expect(sim.getWicks()).toHaveLength(0);
    }

    const simA = new CombatSim({
      seed: 'gambler-n1-seed',
      walkerId: 'gambler',
      startingWeapons: [],
    });
    const simB = new CombatSim({
      seed: 'gambler-n1-seed',
      walkerId: 'gambler',
      startingWeapons: [],
    });

    const wicksA = simA.getWicks();
    expect(wicksA).toHaveLength(1);
    const temp = wicksA[0]!;
    expect(temp.temporary).toBe(true);
    expect(temp.stacks).toBe(0);
    const def = WICKS_BY_ID[temp.id];
    expect(def).toBeDefined();
    expect(temp.sect).toBe(def!.sect);
    expect(temp.secondarySect).toBe(def!.secondarySect);

    // Deterministic across fresh construction, cross-night shop mutation, and reset()
    expect(simB.getWicks()).toEqual(wicksA);
    expect(simB.getStateHash()).toBe(simA.getStateHash());

    const shopSnap = simA.getShopPlayerSnapshot();
    simA.applyShopSnapshot({
      ...shopSnap,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    });
    simA.startNextNight();
    simA.step({ moveX: 1, moveY: 0, dash: false });
    simA.reset('gambler-n1-seed');
    expect(simA.getWicks()).toEqual(wicksA);
    expect(simA.getStateHash()).toBe(simB.getStateHash());

    // Passive ruleModifiers on temporary wicks apply from tick 0 and revert on shop entry
    const rimeSim = new CombatSim({
      seed: 'gambler-rime-rule',
      walkerId: 'gambler',
      nightDurationSec: 0.25,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
      startingWicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0, temporary: true }],
    });
    expect(rimeSim.getEffectiveHandLimit()).toBe(9);
    for (let t = 0; t < 40 && rimeSim.getPhase() === 'combat'; t++) {
      rimeSim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(rimeSim.getPhase()).toBe('shop');
    expect(rimeSim.getEffectiveHandLimit()).toBe(8);

    // Effective hand limit MUST clamp cleanly to <= 12 (both snapshot AND actual CardEngine draws/burnouts)
    // even when high handLimit stacks with wick_eternal_rime (+1)
    const clampedHandSim = new CombatSim({
      seed: 'hand-limit-clamp-12',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
      startingStats: { maxHp: 5000, handLimit: 12, drawSpeed: 2.0 },
      startingWicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
    });
    expect(clampedHandSim.getEffectiveHandLimit()).toBe(12);
    let maxHandSeen = clampedHandSim.getSnapshot().cards.hand.length;
    let sawBurnoutAt12 = false;
    for (let t = 0; t < 60 * 14; t++) {
      clampedHandSim.step({ moveX: 0, moveY: 0, dash: false });
      const evs = clampedHandSim.events.drain();
      const curHand = clampedHandSim.getSnapshot().cards.hand.length;
      if (curHand > maxHandSeen) maxHandSeen = curHand;
      if (evs.some((e) => e.type === 'card_burned_out')) {
        sawBurnoutAt12 = true;
      }
    }
    expect(maxHandSeen).toBe(12);
    expect(sawBurnoutAt12).toBe(true);
    expect(clampedHandSim.getSnapshot().cards.handLimit).toBe(12);

    const quickSim = new CombatSim({
      seed: 'gambler-quick-rule',
      walkerId: 'gambler',
      nightDurationSec: 0.25,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
      startingWicks: [{ id: 'wick_quick_draw', sect: 'thunder', stacks: 0, temporary: true }],
    });
    expect(quickSim.getCastCooldownTotal()).toBeCloseTo(0.75, 5);
    for (let t = 0; t < 40 && quickSim.getPhase() === 'combat'; t++) {
      quickSim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(quickSim.getPhase()).toBe('shop');
    expect(quickSim.getCastCooldownTotal()).toBeCloseTo(1.0, 5);

    // State hash distinguishes permanent vs temporary flag on identical wick ID
    const permSim = new CombatSim({
      seed: 'gambler-hash-flag',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
      startingWicks: [{ id: temp.id, sect: temp.sect, ...(temp.secondarySect ? { secondarySect: temp.secondarySect } : {}), stacks: 0 }],
    });
    const tempFlagSim = new CombatSim({
      seed: 'gambler-hash-flag',
      walkerId: 'lantern_bearer',
      startingWeapons: [],
      startingWicks: [{ id: temp.id, sect: temp.sect, ...(temp.secondarySect ? { secondarySect: temp.secondarySect } : {}), stacks: 0, temporary: true }],
    });
    expect(tempFlagSim.getStateHash()).not.toBe(permSim.getStateHash());
  });

  it('enforces dual-sect 2-wick hard cap (including B3 catalog lookup), settles night-end economy before shop expiry, keeps temp wick on Night 20 victory, and never overflows 5 slots', () => {
    // Dual-sect hard cap (explicit secondarySect + B3 omitted secondarySect) across 200 seeds
    const twoTwinsExplicit: WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
    ];
    const twoTwinsB3Omitted: WickState[] = [
      { id: 'wick_dual_ember_frost', sect: 'ember', stacks: 0 },
      { id: 'wick_dual_frost_thunder', sect: 'frost', stacks: 0 },
    ];
    for (let i = 0; i < 200; i++) {
      const simExplicit = new CombatSim({
        seed: `twin-cap-${i}`,
        walkerId: 'gambler',
        startingWeapons: [],
        startingWicks: twoTwinsExplicit,
      });
      expect(simExplicit.getWicks()).toHaveLength(3);
      expect(countTwinWicks(simExplicit.getWicks(), WICKS_BY_ID)).toBeLessThanOrEqual(
        DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks,
      );
      expect(simExplicit.getWicks()[2]!.temporary).toBe(true);
    }
    for (let i = 0; i < 60; i++) {
      const simB3 = new CombatSim({
        seed: `twin-cap-${i}`,
        walkerId: 'gambler',
        startingWeapons: [],
        startingWicks: twoTwinsB3Omitted,
      });
      expect(simB3.getWicks()).toHaveLength(3);
      expect(countTwinWicks(simB3.getWicks(), WICKS_BY_ID)).toBeLessThanOrEqual(
        DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks,
      );
    }

    // Inject temporary wick_night_peddler on Night 1:
    // (1) explicit temporary wick is preserved (no double-grant),
    // (2) +8 ink settles at night end,
    // (3) temp wick expires before entering shop (does not discount shop or clog slots),
    // (4) startNextNight() rolls a fresh temporary wick avoiding owned permanent IDs.
    const sim = new CombatSim({
      seed: 'gambler-lifecycle-seed',
      walkerId: 'gambler',
      nightDurationSec: 0.5,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
      startingWicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 2 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0, temporary: true },
      ],
    });
    expect(sim.getWicks()).toHaveLength(2);
    expect(sim.getWicks()[1]!.temporary).toBe(true);

    for (let t = 0; t < 60 && sim.getPhase() === 'combat'; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(sim.getPhase()).toBe('shop');
    expect(sim.getSnapshot().inkDrops).toBeGreaterThanOrEqual(8);
    expect(sim.getWicks()).toEqual([
      { id: 'wick_winter_ink', sect: 'frost', stacks: 2 },
    ]);
    const shopSnap = sim.getShopPlayerSnapshot();
    expect(shopSnap.wicks).toHaveLength(1);
    const shopState = openNightShop(1, shopSnap, [], new SeededRng('gambler-shop-check'));
    expect(shopState.priceMult).toBeCloseTo(1.15, 5);

    sim.startNextNight();
    expect(sim.getPhase()).toBe('combat');
    const n2Wicks = sim.getWicks();
    expect(n2Wicks).toHaveLength(2);
    expect(n2Wicks[0]).toEqual({ id: 'wick_winter_ink', sect: 'frost', stacks: 2 });
    expect(n2Wicks[1]!.temporary).toBe(true);
    expect(n2Wicks[1]!.id).not.toBe('wick_winter_ink');
    expect(WICKS_BY_ID[n2Wicks[1]!.id]).toBeDefined();

    // Night 20 victory keeps temporary wick visible for RunResultUI AND still settles +8 ink
    const n20Sim = new CombatSim({
      seed: 'gambler-n20-victory',
      walkerId: 'gambler',
      night: 20,
      nightDurationSec: 0.25,
      startingWeapons: [],
      startingStats: { maxHp: 50000 },
      startingWicks: [
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0, temporary: true },
      ],
    });
    for (let t = 0; t < 40 && n20Sim.getPhase() === 'combat'; t++) {
      n20Sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    expect(n20Sim.getPhase()).toBe('victory');
    expect(n20Sim.getSnapshot().inkDrops).toBeGreaterThanOrEqual(8);
    expect(n20Sim.getWicks()).toEqual([
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0, temporary: true },
    ]);

    // Never overflows MAX_WICK_SLOTS (5) when player owns 5 permanent wicks
    const fullPermanent: WickState[] = [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ];
    const fullSim = new CombatSim({
      seed: 'gambler-full-slots',
      walkerId: 'gambler',
      nightDurationSec: 0.5,
      startingWeapons: [],
      startingStats: { maxHp: 5000 },
      startingWicks: fullPermanent,
    });
    expect(fullSim.getWicks()).toHaveLength(MAX_WICK_SLOTS);
    expect(fullSim.getWicks().some((w) => w.temporary)).toBe(false);

    for (let t = 0; t < 60 && fullSim.getPhase() === 'combat'; t++) {
      fullSim.step({ moveX: 0, moveY: 0, dash: false });
    }
    fullSim.startNextNight();
    expect(fullSim.getWicks()).toHaveLength(MAX_WICK_SLOTS);
    expect(fullSim.getWicks().some((w) => w.temporary)).toBe(false);
  });

  it('maintains 100% bit-identical Replay determinism across JSON round-trip, real casts, Shop -> Night 2, and F9 reset() path for gambler', () => {
    const seed = 'gambler-replay-n1-n2';
    const recorder = new ReplayRecorder(seed, 'gambler', {
      startingStats: { maxHp: 5000 },
      startingWeapons: [],
    });
    const live = new CombatSim({
      seed,
      walkerId: 'gambler',
      nightDurationSec: 0.5,
      startingStats: { maxHp: 5000 },
      startingWeapons: [],
    });

    const n1TempId = live.getWicks()[0]?.id;
    expect(n1TempId).toBeDefined();

    // Cast on tick 1 (verifying CardEngine.cast preserves temporary: true on this.wicks) then finish Night 1
    let n1CastDone = false;
    while (live.getPhase() === 'combat' && live.getTick() < 90) {
      const inp: InputFrame = !n1CastDone
        ? { moveX: 1, moveY: 0, dash: false, castIndices: [0, 1] }
        : { moveX: 1, moveY: 0, dash: false };
      n1CastDone = true;
      recorder.record(live.getTick() + 1, inp);
      live.step(inp);
      if (live.getPhase() === 'combat') {
        expect(live.getWicks()[0]!.temporary).toBe(true);
      }
    }
    expect(live.getPhase()).toBe('shop');
    expect(live.getWicks()).toHaveLength(0);

    const shopSnap = live.getShopPlayerSnapshot();
    const updatedShopSnap = {
      ...shopSnap,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost' as const, stacks: 0 }],
    };
    live.applyShopSnapshot(updatedShopSnap);
    recorder.recordNextNight(live.getTick(), updatedShopSnap);
    live.startNextNight();
    expect(live.getWicks()).toHaveLength(2);
    expect(live.getWicks()[1]!.temporary).toBe(true);

    // Run 30 ticks into Night 2 including a Night 2 cast
    for (let i = 0; i < 30; i++) {
      const inp: InputFrame =
        i === 0
          ? { moveX: 0, moveY: 1, dash: false, castIndices: [0, 1] }
          : { moveX: 0, moveY: 1, dash: false };
      recorder.record(live.getTick() + 1, inp);
      live.step(inp);
    }
    expect(live.getWicks()[1]!.temporary).toBe(true);
    const liveHash = live.getStateHash();
    const liveWicks = live.getWicks().map((w) => ({ ...w }));

    // JSON round-trip + fresh-instance replay
    const rec = parseReplay(serializeReplay(recorder.snapshot()));
    const runReplayOn = (target: CombatSim): void => {
      const player = new ReplayPlayer(rec);
      while (!player.isComplete(target.getTick())) {
        if (target.getPhase() === 'shop') {
          const tr = player.consumeNightTransition(target.getTick());
          if (tr.advance) {
            if (tr.shopSnapshot) target.applyShopSnapshot(tr.shopSnapshot);
            target.startNextNight();
          }
        }
        const nextTick = target.getTick() + 1;
        target.step(player.getInputForTick(nextTick));
      }
    };

    const freshReplay = new CombatSim({
      seed: rec.seed,
      walkerId: rec.walkerId,
      nightDurationSec: 0.5,
      startingStats: rec.initialSetup?.startingStats,
      startingWeapons: rec.initialSetup?.startingWeapons,
    });
    expect(freshReplay.getWicks()[0]?.id).toBe(n1TempId);
    runReplayOn(freshReplay);
    expect(freshReplay.getWicks()).toEqual(liveWicks);
    expect(freshReplay.getStateHash()).toBe(liveHash);

    // F9 reset() path replay on the mutated live instance
    live.reset(rec.seed);
    expect(live.getWicks()[0]?.id).toBe(n1TempId);
    runReplayOn(live);
    expect(live.getWicks()).toEqual(liveWicks);
    expect(live.getStateHash()).toBe(liveHash);
  });
});

// =========================================================================
// 12. Unified lifestealBonus consumption across all 10 spell branches
// =========================================================================

describe('Audit Regression 12: Unified lifestealBonus consumption across all 10 spell branches', () => {
  interface SpellBranchSpec {
    readonly label: string;
    readonly primaryElement: ElementType;
    readonly fusionType: ScoreBreakdown['fusionType'];
  }

  const NON_SHADOW_BRANCHES: readonly SpellBranchSpec[] = [
    { label: 'ember', primaryElement: 'ember', fusionType: null },
    { label: 'frost', primaryElement: 'frost', fusionType: null },
    { label: 'thunder', primaryElement: 'thunder', fusionType: null },
    { label: 'ember_frost', primaryElement: 'ember', fusionType: 'ember_frost' },
    { label: 'ember_thunder', primaryElement: 'ember', fusionType: 'ember_thunder' },
    { label: 'frost_thunder', primaryElement: 'frost', fusionType: 'frost_thunder' },
  ];

  const SHADOW_BRANCHES: readonly SpellBranchSpec[] = [
    { label: 'shadow', primaryElement: 'shadow', fusionType: null },
    { label: 'ember_shadow', primaryElement: 'ember', fusionType: 'ember_shadow' },
    { label: 'frost_shadow', primaryElement: 'frost', fusionType: 'frost_shadow' },
    { label: 'thunder_shadow', primaryElement: 'thunder', fusionType: 'thunder_shadow' },
  ];

  const ALL_REAL_NON_SHADOW_HANDS: ReadonlyArray<{
    readonly label: string;
    readonly expectedElement: ElementType;
    readonly expectedFusion: ScoreBreakdown['fusionType'];
    readonly cards: readonly Card[];
    readonly castIndices: readonly number[];
  }> = [
    {
      label: 'ember',
      expectedElement: 'ember',
      expectedFusion: null,
      cards: [makeCard('re1', 'ember', 10), makeCard('re2', 'ember', 10)],
      castIndices: [0, 1],
    },
    {
      label: 'frost',
      expectedElement: 'frost',
      expectedFusion: null,
      cards: [makeCard('rf1', 'frost', 10), makeCard('rf2', 'frost', 10)],
      castIndices: [0, 1],
    },
    {
      label: 'thunder',
      expectedElement: 'thunder',
      expectedFusion: null,
      cards: [makeCard('rt1', 'thunder', 10), makeCard('rt2', 'thunder', 10)],
      castIndices: [0, 1],
    },
    {
      label: 'ember_frost',
      expectedElement: 'ember',
      expectedFusion: 'ember_frost',
      cards: [
        makeCard('ref1', 'ember', 10),
        makeCard('ref2', 'ember', 10),
        makeCard('ref3', 'frost', 8),
        makeCard('ref4', 'frost', 8),
      ],
      castIndices: [0, 1, 2, 3],
    },
    {
      label: 'ember_thunder',
      expectedElement: 'ember',
      expectedFusion: 'ember_thunder',
      cards: [
        makeCard('ret1', 'ember', 10),
        makeCard('ret2', 'ember', 10),
        makeCard('ret3', 'thunder', 8),
        makeCard('ret4', 'thunder', 8),
      ],
      castIndices: [0, 1, 2, 3],
    },
    {
      label: 'frost_thunder',
      expectedElement: 'frost',
      expectedFusion: 'frost_thunder',
      cards: [
        makeCard('rft1', 'frost', 10),
        makeCard('rft2', 'frost', 10),
        makeCard('rft3', 'thunder', 8),
        makeCard('rft4', 'thunder', 8),
      ],
      castIndices: [0, 1, 2, 3],
    },
  ];

  function createStubBranchSim(
    seed: string,
    branch: SpellBranchSpec,
    opts: {
      handType?: ScoreBreakdown['handType'];
      finalScore?: number;
      retriggerCount?: number;
      spellModifiers?: ScoreBreakdown['spellModifiers'];
      maxHp?: number;
      damagePct?: number;
    } = {},
  ): CombatSim {
    const breakdown = makeBreakdown({
      handType: opts.handType ?? 'pair',
      primaryElement: branch.primaryElement,
      fusionType: branch.fusionType,
      finalChips: 100,
      finalMult: 2,
      finalScore: opts.finalScore ?? 1200,
      retriggerCount: opts.retriggerCount ?? 0,
      spellModifiers: opts.spellModifiers,
    });
    let castDone = false;
    const stubEngine: CardEnginePort = {
      getHand: () => [
        makeCard('s0', branch.primaryElement, 8),
        makeCard('s1', branch.primaryElement, 8),
      ],
      getDrawPileCount: () => 10,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => (castDone ? 1 : 0),
      getDrawProgress: () => 0,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => {
        if (castDone) return null;
        castDone = true;
        return breakdown;
      },
    };
    const sim = new CombatSim({
      seed,
      startingWeapons: [],
      startingStats: {
        maxHp: opts.maxHp ?? 1000,
        armor: 0,
        dodge: 0,
        critChance: 0,
        damagePct: opts.damagePct ?? 1.0,
      },
      cardEngine: stubEngine,
    });
    sim.events.drain();
    return sim;
  }

  function createRealEngineSim(
    seed: string,
    cards: readonly Card[],
    wicks: WickState[],
    opts: { maxHp?: number; damagePct?: number } = {},
  ): CombatSim {
    const deck = cards.map((c) => ({ ...c }));
    const engine = new CardEngine({
      deck,
      rng: new SeededRng(`${seed}-cards`),
      config: { maxHandSize: 8, drawInterval: 99, castCooldown: 1 },
      openingDrawCount: deck.length,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    engine.setEquippedWicks(wicks);
    const sim = new CombatSim({
      seed,
      openingDrawCount: deck.length,
      startingWeapons: [],
      startingStats: {
        maxHp: opts.maxHp ?? 1000,
        armor: 0,
        dodge: 0,
        critChance: 0,
        damagePct: opts.damagePct ?? 5.0,
      },
      startingWicks: wicks,
      cardEngine: engine,
    });
    sim.events.drain();
    return sim;
  }

  function woundPlayerCleanly(sim: CombatSim, hpLoss: number): number {
    const p = sim.getSnapshot().player;
    const attacker = sim.spawnEnemy('ink_spirit', p.x, p.y, false);
    attacker.contactDamage = hpLoss;
    sim.step(IDLE);
    attacker.hp = 0;
    sim.step(IDLE);
    sim.events.drain();
    return sim.getSnapshot().player.hp;
  }

  function spawnTargetCluster(sim: CombatSim, hp = 50_000): void {
    const p = sim.getSnapshot().player;
    const offsets: ReadonlyArray<readonly [number, number]> = [
      [80, 0],
      [140, 0],
      [140, 55],
    ];
    for (const [dx, dy] of offsets) {
      const e = sim.spawnEnemy('inkstone_golem', p.x + dx, p.y + dy, false);
      e.hp = hp;
      e.maxHp = hp;
    }
  }

  function sumDirectSpellDamage(events: readonly SimEvent[]): number {
    return events
      .filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.isSpell === true && e.isDot !== true,
      )
      .reduce((acc, e) => acc + e.amount, 0);
  }

  it('guards bare non-shadow spells (all 6 branches, high_card/pair/retrigger & real CardEngine pairs/fusions) at strictly 0 heal when no lifesteal source is equipped', () => {
    // 1) Stubbed checks across all 6 non-shadow branches for high_card, pair + retrigger, with undefined or 0 lifestealBonus
    const variants: ReadonlyArray<{
      name: string;
      handType: ScoreBreakdown['handType'];
      retriggerCount: number;
      spellModifiers: ScoreBreakdown['spellModifiers'];
    }> = [
      { name: 'high_card_undef', handType: 'high_card', retriggerCount: 0, spellModifiers: undefined },
      { name: 'pair_retrigger_zero', handType: 'pair', retriggerCount: 1, spellModifiers: { lifestealBonus: 0 } },
    ];

    for (const branch of NON_SHADOW_BRANCHES) {
      for (const variant of variants) {
        const sim = createStubBranchSim(`ls12-bare-${branch.label}-${variant.name}`, branch, {
          handType: variant.handType,
          finalScore: 1500,
          retriggerCount: variant.retriggerCount,
          spellModifiers: variant.spellModifiers,
          maxHp: 1000,
        });
        const woundedHp = woundPlayerCleanly(sim, 400);
        expect(woundedHp).toBe(600);
        spawnTargetCluster(sim);

        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
        const directDmg = sumDirectSpellDamage(sim.events.drain());
        expect(directDmg, `${branch.label}/${variant.name} directDmg`).toBeGreaterThan(0);
        expect(sim.getSnapshot().player.hp, `${branch.label}/${variant.name} hp`).toBe(600);
      }
    }

    // 2) Real CardEngine bare pairs & fusions (no wicks): confirms resolveHandSpellModifiers writes 0 lifestealBonus and player HP never increases
    for (const spec of ALL_REAL_NON_SHADOW_HANDS) {
      const sim = createRealEngineSim(`ls12-real-bare-${spec.label}`, spec.cards, []);
      const woundedHp = woundPlayerCleanly(sim, 400);
      expect(woundedHp).toBe(600);
      spawnTargetCluster(sim);

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [...spec.castIndices] });
      const evs = sim.events.drain();
      const castEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
      );
      expect(castEv?.breakdown.primaryElement, `${spec.label} element`).toBe(spec.expectedElement);
      expect(castEv?.breakdown.fusionType, `${spec.label} fusion`).toBe(spec.expectedFusion);
      expect(castEv?.breakdown.spellModifiers?.lifestealBonus ?? 0, `${spec.label} bare bonus`).toBe(0);
      expect(sumDirectSpellDamage(evs), `${spec.label} bare dmg`).toBeGreaterThan(0);
      expect(sim.getSnapshot().player.hp, `${spec.label} bare hp`).toBe(600);
    }

    // 3) Real CardEngine bare 1-card non-shadow high_card & bare retriggered non-shadow two_pair (wick_double_echo, no lifesteal)
    const bareSoloSim = createRealEngineSim('ls12-real-bare-solo-ember', [makeCard('bse1', 'ember', 10)], []);
    expect(woundPlayerCleanly(bareSoloSim, 400)).toBe(600);
    spawnTargetCluster(bareSoloSim);
    bareSoloSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0] });
    const bareSoloEvs = bareSoloSim.events.drain();
    const bareSoloCast = bareSoloEvs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(bareSoloCast?.breakdown.handType).toBe('high_card');
    expect(bareSoloCast?.breakdown.spellModifiers?.lifestealBonus ?? 0).toBe(0);
    expect(sumDirectSpellDamage(bareSoloEvs)).toBeGreaterThan(0);
    expect(bareSoloSim.getSnapshot().player.hp).toBe(600);

    const bareEchoSim = createRealEngineSim(
      'ls12-real-bare-echo-two-pair',
      ALL_REAL_NON_SHADOW_HANDS[3]!.cards, // ember_frost two_pair
      [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
    );
    expect(woundPlayerCleanly(bareEchoSim, 400)).toBe(600);
    spawnTargetCluster(bareEchoSim);
    bareEchoSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1, 2, 3] });
    const bareEchoEvs = bareEchoSim.events.drain();
    const bareEchoCast = bareEchoEvs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(bareEchoCast?.breakdown.retriggerCount).toBeGreaterThanOrEqual(1);
    expect(bareEchoCast?.breakdown.spellModifiers?.lifestealBonus ?? 0).toBe(0);
    expect(sumDirectSpellDamage(bareEchoEvs)).toBeGreaterThan(0);
    expect(bareEchoSim.getSnapshot().player.hp).toBe(600);
  });

  it('heals wounded player across all 6 non-shadow branches via lifestealBonus & real wick_faceless_wick / Shadow resonance, includes ember_thunder splash, excludes Burn DoT, and caps at 15% maxHp', () => {
    const rate = 0.04;
    const maxHp = 1000;
    const woundedStart = 600;

    // 1) Exact formula round(min(maxHp * 0.15, directSpellDmg * lifestealRate)) across all 6 non-shadow branches
    for (const branch of NON_SHADOW_BRANCHES) {
      const sim = createStubBranchSim(`ls12-cross-${branch.label}`, branch, {
        finalScore: 400,
        spellModifiers: { lifestealBonus: rate, critChanceBonus: -10 },
        maxHp,
      });
      expect(woundPlayerCleanly(sim, maxHp - woundedStart)).toBe(woundedStart);
      spawnTargetCluster(sim);

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const directDmg = sumDirectSpellDamage(evs);
      expect(directDmg, `${branch.label} directDmg`).toBeGreaterThan(0);

      const expectedHeal = Math.round(Math.min(maxHp * 0.15, directDmg * rate));
      expect(expectedHeal, `${branch.label} expectedHeal`).toBeGreaterThan(0);
      expect(expectedHeal, `${branch.label} below cap`).toBeLessThan(maxHp * 0.15);
      expect(sim.getSnapshot().player.hp, `${branch.label} exact heal`).toBe(
        woundedStart + expectedHeal,
      );

      // Verify ember_thunder includes BOTH main thunder chain AND ember splash hits, AND Burn DoT ticks never heal
      if (branch.fusionType === 'ember_thunder') {
        const directEvs = evs.filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.isSpell === true && e.isDot !== true,
        );
        const thunderChainDmg = directEvs
          .filter((e) => e.element === 'thunder')
          .reduce((acc, e) => acc + e.amount, 0);
        const emberSplashDmg = directEvs
          .filter((e) => e.element === 'ember')
          .reduce((acc, e) => acc + e.amount, 0);
        expect(thunderChainDmg).toBeGreaterThan(0);
        expect(emberSplashDmg).toBeGreaterThan(0);
        expect(thunderChainDmg + emberSplashDmg).toBe(directDmg);
        // Heal strictly exceeds chain-only lifesteal, proving splash damage entered totalLifestealDamage
        expect(expectedHeal).toBeGreaterThan(Math.round(thunderChainDmg * rate));
      }

      if (
        branch.primaryElement === 'ember' ||
        branch.fusionType === 'ember_frost' ||
        branch.fusionType === 'ember_thunder'
      ) {
        const hpAfterDirect = sim.getSnapshot().player.hp;
        const dotEvents: Array<Extract<SimEvent, { type: 'damage_dealt' }>> = [];
        let playerDamagedDuringDot = false;
        for (let t = 0; t < 20; t++) {
          sim.step(IDLE);
          for (const ev of sim.events.drain()) {
            if (ev.type === 'damage_dealt' && ev.isDot === true) {
              dotEvents.push(ev);
            } else if (ev.type === 'player_damaged') {
              playerDamagedDuringDot = true;
            }
          }
        }
        expect(playerDamagedDuringDot, `${branch.label} no masking contact damage during DoT`).toBe(
          false,
        );
        expect(dotEvents.length, `${branch.label} burn DoT fired`).toBeGreaterThanOrEqual(1);
        expect(sim.getSnapshot().player.hp, `${branch.label} burn DoT must not heal`).toBe(
          hpAfterDirect,
        );
      }
    }

    // 2) Single-cast 15% maxHp hard cap (even with massive score + retrigger) across all 6 non-shadow branches
    for (const branch of NON_SHADOW_BRANCHES) {
      const capSim = createStubBranchSim(`ls12-cap-${branch.label}`, branch, {
        finalScore: 50_000,
        retriggerCount: 1,
        spellModifiers: { lifestealBonus: 0.2, critChanceBonus: -10 },
        maxHp: 1000,
      });
      expect(woundPlayerCleanly(capSim, 500)).toBe(500);
      spawnTargetCluster(capSim, 200_000);

      capSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const directDmg = sumDirectSpellDamage(capSim.events.drain());
      expect(directDmg * 0.2).toBeGreaterThan(150);
      expect(capSim.getSnapshot().player.hp, `${branch.label} 15% cap`).toBe(650);
    }

    // Full-HP & near-full-HP overheal clamp guard on non-shadow lifesteal
    const fullHpSim = createStubBranchSim('ls12-full-hp-guard', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 400,
      spellModifiers: { lifestealBonus: 0.1, critChanceBonus: -10 },
      maxHp: 1000,
    });
    spawnTargetCluster(fullHpSim);
    fullHpSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(fullHpSim.getSnapshot().player.hp).toBe(1000);

    const nearFullSim = createStubBranchSim('ls12-near-full-clamp', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 400,
      spellModifiers: { lifestealBonus: 0.1, critChanceBonus: -10 },
      maxHp: 1000,
    });
    expect(woundPlayerCleanly(nearFullSim, 3)).toBe(997);
    spawnTargetCluster(nearFullSim);
    nearFullSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(nearFullSim.getSnapshot().player.hp).toBe(1000);

    // Empty-air cast (no enemies hit -> totalLifestealDamage === 0) never heals even with high lifestealBonus
    const emptyAirSim = createStubBranchSim('ls12-empty-air', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 1000,
      spellModifiers: { lifestealBonus: 0.5, critChanceBonus: -10 },
      maxHp: 1000,
    });
    expect(woundPlayerCleanly(emptyAirSim, 400)).toBe(600);
    emptyAirSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sumDirectSpellDamage(emptyAirSim.events.drain())).toBe(0);
    expect(emptyAirSim.getSnapshot().player.hp).toBe(600);

    // Uncapped retrigger sums direct damage across ALL triggers before applying lifestealRate
    const singleTrigSim = createStubBranchSim('ls12-retrig-1x', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 200,
      retriggerCount: 0,
      spellModifiers: { lifestealBonus: 0.04, critChanceBonus: -10 },
      maxHp: 1000,
    });
    const doubleTrigSim = createStubBranchSim('ls12-retrig-2x', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 200,
      retriggerCount: 1,
      spellModifiers: { lifestealBonus: 0.04, critChanceBonus: -10 },
      maxHp: 1000,
    });
    expect(woundPlayerCleanly(singleTrigSim, 400)).toBe(600);
    expect(woundPlayerCleanly(doubleTrigSim, 400)).toBe(600);
    spawnTargetCluster(singleTrigSim);
    spawnTargetCluster(doubleTrigSim);
    singleTrigSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    doubleTrigSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg1x = sumDirectSpellDamage(singleTrigSim.events.drain());
    const dmg2x = sumDirectSpellDamage(doubleTrigSim.events.drain());
    expect(dmg2x).toBe(dmg1x * 2);
    const heal1x = singleTrigSim.getSnapshot().player.hp - 600;
    const heal2x = doubleTrigSim.getSnapshot().player.hp - 600;
    expect(heal1x).toBe(Math.round(dmg1x * 0.04));
    expect(heal2x).toBe(Math.round(dmg2x * 0.04));
    expect(heal2x).toBeGreaterThan(heal1x);

    // 3) Real CardEngine.cast pipeline with wick_faceless_wick (+4% lifesteal) across all 6 non-shadow branches
    const facelessWick: WickState[] = [{ id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 }];
    for (const spec of ALL_REAL_NON_SHADOW_HANDS) {
      const sim = createRealEngineSim(`ls12-real-faceless-${spec.label}`, spec.cards, facelessWick, {
        maxHp: 1000,
        damagePct: 2.0,
      });
      expect(woundPlayerCleanly(sim, 400)).toBe(600);
      spawnTargetCluster(sim);

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [...spec.castIndices] });
      const evs = sim.events.drain();
      const castEv = evs.find(
        (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
      );
      expect(castEv?.breakdown.primaryElement, `${spec.label} element`).toBe(spec.expectedElement);
      expect(castEv?.breakdown.fusionType, `${spec.label} fusion`).toBe(spec.expectedFusion);
      expect(castEv?.breakdown.spellModifiers?.lifestealBonus, `${spec.label} faceless bonus`).toBeCloseTo(
        0.04,
        5,
      );
      const directDmg = sumDirectSpellDamage(evs);
      const expectedHeal = Math.round(Math.min(150, directDmg * 0.04));
      expect(expectedHeal, `${spec.label} faceless heal > 0`).toBeGreaterThan(0);
      expect(expectedHeal, `${spec.label} faceless below cap`).toBeLessThan(150);
      expect(sim.getSnapshot().player.hp, `${spec.label} faceless hp`).toBe(600 + expectedHeal);
    }

    // 4) Real CardEngine.cast pipeline with Shadow 2-sect resonance (+2% lifesteal) on a mixed non-shadow Ember three_of_a_kind (2 Ember + 1 Shadow)
    const shadow2ResonanceWicks: WickState[] = [
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
    ];
    const mixedTripletCards: Card[] = [
      makeCard('mt1', 'ember', 5),
      makeCard('mt2', 'ember', 5),
      makeCard('mt3', 'shadow', 5),
    ];
    const resSim = createRealEngineSim('ls12-real-shadow2-ember', mixedTripletCards, shadow2ResonanceWicks, {
      maxHp: 1000,
      damagePct: 1.0,
    });
    expect(woundPlayerCleanly(resSim, 400)).toBe(600);
    spawnTargetCluster(resSim);

    resSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1, 2] });
    const resEvs = resSim.events.drain();
    const resCast = resEvs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(resCast?.breakdown.primaryElement).toBe('ember');
    expect(resCast?.breakdown.fusionType).toBeNull();
    expect(resCast?.breakdown.spellModifiers?.lifestealBonus).toBeCloseTo(0.02, 5);
    const resDirectDmg = sumDirectSpellDamage(resEvs);
    const resExpectedHeal = Math.round(Math.min(150, resDirectDmg * 0.02));
    expect(resExpectedHeal).toBeGreaterThan(0);
    expect(resExpectedHeal).toBeLessThan(150);
    expect(resSim.getSnapshot().player.hp).toBe(600 + resExpectedHeal);

    // 5) Boss Phase-2 lock & transition invulnerability: lifesteal uses actual appliedDamage (never uncapped proposed damage, and 0 heal when invulnerable)
    const bossLockSim = createStubBranchSim('ls12-boss-p2-lock-cap', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 2000,
      retriggerCount: 1,
      spellModifiers: { lifestealBonus: 0.04, critChanceBonus: -10 },
      maxHp: 1000,
    });
    expect(woundPlayerCleanly(bossLockSim, 400)).toBe(600);
    const bp = bossLockSim.getSnapshot().player;
    const boss = bossLockSim.spawnBoss(PAPER_JUDGE_ID, bp.x + 120, bp.y);
    boss.maxHp = 1000;
    boss.hp = 600; // Phase-2 floor = 500 -> trigger 0 applies 100 & enters invulnerability; trigger 1 deals 0
    bossLockSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const bossLockEvs = bossLockSim.events.drain();
    const bossAppliedDmg = sumDirectSpellDamage(bossLockEvs);
    expect(bossAppliedDmg).toBe(100);
    expect(bossLockSim.getSnapshot().boss?.phase).toBe(2);
    expect(bossLockSim.getSnapshot().boss?.phaseTransitionTimer).toBeGreaterThan(0);
    expect(bossLockSim.getSnapshot().player.hp).toBe(600 + Math.round(100 * 0.04));

    // Pure invulnerable Boss cast (phaseTransitionTimer > 0): appliedDamage === 0 -> strictly 0 heal
    const bossInvulnSim = createStubBranchSim('ls12-boss-invuln-zero', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 2000,
      spellModifiers: { lifestealBonus: 0.1, critChanceBonus: -10 },
      maxHp: 1000,
    });
    expect(woundPlayerCleanly(bossInvulnSim, 400)).toBe(600);
    const bip = bossInvulnSim.getSnapshot().player;
    const invulnBoss = bossInvulnSim.spawnBoss(PAPER_JUDGE_ID, bip.x + 120, bip.y);
    invulnBoss.maxHp = 1000;
    invulnBoss.hp = 550;
    // Push Boss into Phase 2 transition invulnerability first via a single player projectile
    bossInvulnSim.spawnProjectile({
      owner: 'player',
      weaponId: 'ink_bolt',
      x: invulnBoss.x,
      y: invulnBoss.y,
      vx: 0,
      vy: 0,
      radius: 12,
      damage: 200,
      pierceLeft: 0,
      bouncesLeft: 0,
      lifetime: 0.5,
      maxLifetime: 0.5,
      knockback: 0,
      critChance: 0,
      critMult: 1,
    });
    bossInvulnSim.step(IDLE);
    bossInvulnSim.events.drain();
    expect(bossInvulnSim.getSnapshot().boss?.phaseTransitionTimer).toBeGreaterThan(0);
    const hpBeforeInvulnCast = bossInvulnSim.getSnapshot().player.hp;
    bossInvulnSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sumDirectSpellDamage(bossInvulnSim.events.drain())).toBe(0);
    expect(bossInvulnSim.getSnapshot().player.hp).toBe(hpBeforeInvulnCast);

    // 6) Dead-player guard (p.hp <= 0): spell landing never resurrects a 0-HP player
    const deadPlayerSim = createStubBranchSim('ls12-dead-player-guard', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 1000,
      spellModifiers: { lifestealBonus: 0.1, critChanceBonus: -10 },
      maxHp: 1000,
    });
    spawnTargetCluster(deadPlayerSim);
    (deadPlayerSim as unknown as { player: { hp: number } }).player.hp = 0;
    deadPlayerSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sumDirectSpellDamage(deadPlayerSim.events.drain())).toBeGreaterThan(0);
    expect(deadPlayerSim.getSnapshot().player.hp).toBe(0);
  });

  it('preserves all 4 shadow branches (0.08 + lifestealBonus, solo -0.06 -> 0.02), clamps negative -0.5 without self-damage, and sanitizes NaN/±Infinity to 0', () => {
    const maxHp = 1000;
    const woundedStart = 600;

    // 1) All 4 shadow branches: baseline (0.08), boosted (+0.04 -> 0.12), solo high_card (-0.06 -> 0.02), extreme negative (-0.5 -> 0, no self-damage)
    for (const branch of SHADOW_BRANCHES) {
      const rateCases: ReadonlyArray<{ bonus: number | undefined; expectedRate: number; tag: string }> = [
        { bonus: undefined, expectedRate: 0.08, tag: 'base' },
        { bonus: 0.04, expectedRate: 0.12, tag: 'boosted' },
        { bonus: -0.06, expectedRate: 0.02, tag: 'solo_penalty' },
        { bonus: -0.5, expectedRate: 0, tag: 'deep_negative' },
      ];

      const healedByTag: Record<string, number> = {};
      for (const rc of rateCases) {
        const sim = createStubBranchSim(`ls12-shadow-${branch.label}-${rc.tag}`, branch, {
          finalScore: 400,
          spellModifiers: {
            critChanceBonus: -10, // disable crit variance for exact rate formula verification
            ...(rc.bonus !== undefined ? { lifestealBonus: rc.bonus } : {}),
          },
          maxHp,
        });
        expect(woundPlayerCleanly(sim, maxHp - woundedStart)).toBe(woundedStart);
        spawnTargetCluster(sim);

        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
        const directDmg = sumDirectSpellDamage(sim.events.drain());
        expect(directDmg, `${branch.label}/${rc.tag} directDmg`).toBeGreaterThan(0);

        const expectedHeal =
          rc.expectedRate > 0
            ? Math.round(Math.min(maxHp * 0.15, directDmg * rc.expectedRate))
            : 0;
        if (rc.expectedRate > 0) {
          expect(expectedHeal, `${branch.label}/${rc.tag} heal > 0`).toBeGreaterThan(0);
          expect(expectedHeal, `${branch.label}/${rc.tag} below cap`).toBeLessThan(maxHp * 0.15);
        }
        expect(sim.getSnapshot().player.hp, `${branch.label}/${rc.tag} hp`).toBe(
          woundedStart + expectedHeal,
        );
        healedByTag[rc.tag] = expectedHeal;
      }
      expect(healedByTag.boosted).toBeGreaterThan(healedByTag.base!);
      expect(healedByTag.base).toBeGreaterThan(healedByTag.solo_penalty!);
      expect(healedByTag.solo_penalty).toBeGreaterThan(0);
      expect(healedByTag.deep_negative).toBe(0);
    }

    // 2) Real CardEngine single-card shadow high_card keeps 0.08 - 0.06 = 0.02 lifesteal rate
    const soloShadowSim = createRealEngineSim(
      'ls12-real-shadow-solo',
      [makeCard('ss1', 'shadow', 10)],
      [],
      { maxHp: 1000, damagePct: 12.0 },
    );
    expect(woundPlayerCleanly(soloShadowSim, 400)).toBe(600);
    spawnTargetCluster(soloShadowSim);

    soloShadowSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0] });
    const soloEvs = soloShadowSim.events.drain();
    const soloCast = soloEvs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(soloCast?.breakdown.handType).toBe('high_card');
    expect(soloCast?.breakdown.primaryElement).toBe('shadow');
    expect(soloCast?.breakdown.spellModifiers?.lifestealBonus).toBeCloseTo(-0.06, 5);
    const soloDirectDmg = sumDirectSpellDamage(soloEvs);
    const soloExpectedHeal = Math.round(Math.min(150, soloDirectDmg * 0.02));
    expect(soloExpectedHeal).toBeGreaterThan(0);
    expect(soloExpectedHeal).toBeLessThan(150);
    expect(soloShadowSim.getSnapshot().player.hp).toBe(600 + soloExpectedHeal);

    // 3) Negative (-0.5) & non-finite (NaN / +Infinity / -Infinity) sanitization across all 10 branches
    const badValues: ReadonlyArray<{ label: string; value: number }> = [
      { label: 'neg05', value: -0.5 },
      { label: 'nan', value: Number.NaN },
      { label: 'posInf', value: Number.POSITIVE_INFINITY },
      { label: 'negInf', value: Number.NEGATIVE_INFINITY },
    ];

    for (const branch of NON_SHADOW_BRANCHES) {
      const refSeed = `ls12-bad-nonshadow-ref-${branch.label}`;
      const refSim = createStubBranchSim(refSeed, branch, {
        finalScore: 1200,
        spellModifiers: { lifestealBonus: 0, critChanceBonus: -10 },
        maxHp,
      });
      expect(woundPlayerCleanly(refSim, maxHp - woundedStart)).toBe(woundedStart);
      spawnTargetCluster(refSim);
      refSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const refHash = refSim.getStateHash();
      const refRng = refSim.rng.getState();

      for (const bad of badValues) {
        const sim = createStubBranchSim(refSeed, branch, {
          finalScore: 1200,
          spellModifiers: { lifestealBonus: bad.value, critChanceBonus: -10 },
          maxHp,
        });
        expect(woundPlayerCleanly(sim, maxHp - woundedStart)).toBe(woundedStart);
        spawnTargetCluster(sim);

        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
        expect(sumDirectSpellDamage(sim.events.drain())).toBeGreaterThan(0);
        const hp = sim.getSnapshot().player.hp;
        expect(Number.isFinite(hp), `${branch.label}/${bad.label} finite hp`).toBe(true);
        expect(hp, `${branch.label}/${bad.label} strictly 0 heal`).toBe(woundedStart);
        expect(sim.getStateHash(), `${branch.label}/${bad.label} hash matches 0`).toBe(refHash);
        expect(sim.rng.getState(), `${branch.label}/${bad.label} rng matches 0`).toBe(refRng);
      }
    }

    const nonFiniteValues: ReadonlyArray<{ label: string; value: number }> = [
      { label: 'nan', value: Number.NaN },
      { label: 'posInf', value: Number.POSITIVE_INFINITY },
      { label: 'negInf', value: Number.NEGATIVE_INFINITY },
    ];
    for (const branch of SHADOW_BRANCHES) {
      const refSim = createStubBranchSim(`ls12-bad-shadow-ref-${branch.label}`, branch, {
        finalScore: 600,
        spellModifiers: { lifestealBonus: 0, critChanceBonus: -10 },
        maxHp,
      });
      expect(woundPlayerCleanly(refSim, maxHp - woundedStart)).toBe(woundedStart);
      spawnTargetCluster(refSim);
      refSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const refHp = refSim.getSnapshot().player.hp;
      const refHash = refSim.getStateHash();
      expect(refHp).toBeGreaterThan(woundedStart);

      for (const bad of nonFiniteValues) {
        const sim = createStubBranchSim(`ls12-bad-shadow-ref-${branch.label}`, branch, {
          finalScore: 600,
          spellModifiers: { lifestealBonus: bad.value, critChanceBonus: -10 },
          maxHp,
        });
        expect(woundPlayerCleanly(sim, maxHp - woundedStart)).toBe(woundedStart);
        spawnTargetCluster(sim);
        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
        expect(sim.getSnapshot().player.hp, `${branch.label}/${bad.label} fallback 0.08`).toBe(refHp);
        expect(sim.getStateHash(), `${branch.label}/${bad.label} hash matches 0`).toBe(refHash);
      }
    }

    // 4) Boundary & runtime defense: shadow exact -0.08 zero boundary, finite Number.MAX_VALUE cap, and omitted fusionType (undefined) shadow fallback consistency
    const zeroBoundShadowSim = createStubBranchSim('ls12-shadow-neg008', SHADOW_BRANCHES[0]!, {
      finalScore: 600,
      spellModifiers: { lifestealBonus: -0.08, critChanceBonus: -10 },
      maxHp,
    });
    expect(woundPlayerCleanly(zeroBoundShadowSim, maxHp - woundedStart)).toBe(woundedStart);
    spawnTargetCluster(zeroBoundShadowSim);
    zeroBoundShadowSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sumDirectSpellDamage(zeroBoundShadowSim.events.drain())).toBeGreaterThan(0);
    expect(zeroBoundShadowSim.getSnapshot().player.hp).toBe(woundedStart);

    const hugeFiniteSim = createStubBranchSim('ls12-huge-finite-ls', NON_SHADOW_BRANCHES[0]!, {
      finalScore: 400,
      spellModifiers: { lifestealBonus: Number.MAX_VALUE, critChanceBonus: -10 },
      maxHp,
    });
    expect(woundPlayerCleanly(hugeFiniteSim, maxHp - woundedStart)).toBe(woundedStart);
    spawnTargetCluster(hugeFiniteSim);
    hugeFiniteSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(Number.isFinite(hugeFiniteSim.getSnapshot().player.hp)).toBe(true);
    expect(hugeFiniteSim.getSnapshot().player.hp).toBe(woundedStart + 150);

    const undefFusionRefSim = createStubBranchSim('ls12-undef-fusion-shadow', SHADOW_BRANCHES[0]!, {
      finalScore: 600,
      spellModifiers: { lifestealBonus: 0, critChanceBonus: -10 },
      maxHp,
    });
    const undefFusionShadowSim = createStubBranchSim(
      'ls12-undef-fusion-shadow',
      {
        label: 'shadow_undef_fusion',
        primaryElement: 'shadow',
        fusionType: undefined as unknown as null,
      },
      {
        finalScore: 600,
        spellModifiers: { lifestealBonus: 0, critChanceBonus: -10 },
        maxHp,
      },
    );
    expect(woundPlayerCleanly(undefFusionRefSim, maxHp - woundedStart)).toBe(woundedStart);
    expect(woundPlayerCleanly(undefFusionShadowSim, maxHp - woundedStart)).toBe(woundedStart);
    spawnTargetCluster(undefFusionRefSim);
    spawnTargetCluster(undefFusionShadowSim);
    undefFusionRefSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    undefFusionShadowSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(undefFusionShadowSim.getSnapshot().player.hp).toBeGreaterThan(woundedStart);
    expect(undefFusionShadowSim.getSnapshot().player.hp).toBe(
      undefFusionRefSim.getSnapshot().player.hp,
    );
  });

  it('preserves baseline stateHash & zero extra RNG consumption across all 6 non-shadow branches and maintains bit-identical Replay determinism with wick_faceless_wick cross-element lifesteal', () => {
    // 1) Zero extra RNG consumption & baseline hash identity across all 6 non-shadow branches
    for (const branch of NON_SHADOW_BRANCHES) {
      const seed = `ls12-det-${branch.label}`;
      const simOmitted = createStubBranchSim(seed, branch, {
        finalScore: 1200,
        spellModifiers: { critChanceBonus: 0 },
        maxHp: 1000,
      });
      const simZero = createStubBranchSim(seed, branch, {
        finalScore: 1200,
        spellModifiers: { critChanceBonus: 0, lifestealBonus: 0 },
        maxHp: 1000,
      });
      const simHealed = createStubBranchSim(seed, branch, {
        finalScore: 1200,
        spellModifiers: { critChanceBonus: 0, lifestealBonus: 0.04 },
        maxHp: 1000,
      });

      for (const sim of [simOmitted, simZero, simHealed]) {
        expect(woundPlayerCleanly(sim, 400)).toBe(600);
        spawnTargetCluster(sim);
        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      }

      // lifestealBonus = 0 matches omitted baseline bit-for-bit
      expect(simZero.getStateHash(), `${branch.label} zero vs omitted hash`).toBe(
        simOmitted.getStateHash(),
      );
      expect(simZero.rng.getState(), `${branch.label} zero vs omitted rng`).toBe(
        simOmitted.rng.getState(),
      );
      expect(simZero.getSnapshot().player.hp).toBe(600);

      // Even when cross-element lifesteal actually heals HP, RNG state is strictly identical (0 extra RNG calls)
      expect(simHealed.rng.getState(), `${branch.label} healed consumes 0 extra RNG`).toBe(
        simOmitted.rng.getState(),
      );
      expect(simHealed.getSnapshot().player.hp, `${branch.label} healed hp > 600`).toBeGreaterThan(
        600,
      );
    }

    // 2) Full ReplayRecorder -> serializeReplay -> parseReplay -> ReplayPlayer determinism with live wick_faceless_wick cross-element lifesteal
    const seed = 'ls12-faceless-replay-seed';
    const walkerId: WalkerId = 'book_burner';
    const initialSetup = {
      startingStats: { maxHp: 500, armor: 0, dodge: 0, critChance: 0, damagePct: 6.0 },
      startingWeapons: [],
      startingWicks: [{ id: 'wick_faceless_wick', sect: 'shadow' as const, stacks: 0 }],
    };

    const recorder = new ReplayRecorder(seed, walkerId, initialSetup);
    const live = new CombatSim({
      seed,
      walkerId,
      startingStats: initialSetup.startingStats,
      startingWeapons: initialSetup.startingWeapons,
      startingWicks: initialSetup.startingWicks,
    });
    live.events.drain();

    let crossElementHealCount = 0;
    let exactFormulaHealCount = 0;
    let totalCrossElementHealed = 0;
    const totalTicks = 420;

    for (let tick = 1; tick <= totalTicks; tick++) {
      const snap = live.getSnapshot();
      const cardState = live.getCardState();

      // Move toward nearest enemy when full HP so the player gets wounded naturally, then cast non-shadow cards when wounded & enemy is in spell range
      let moveX = 0;
      let moveY = 0;
      let nearestDist = Number.POSITIVE_INFINITY;
      if (snap.enemies.length > 0) {
        let best = snap.enemies[0]!;
        for (const e of snap.enemies) {
          const d = Math.hypot(e.x - snap.player.x, e.y - snap.player.y);
          if (d < nearestDist) {
            nearestDist = d;
            best = e;
          }
        }
        if (snap.player.hp >= snap.player.maxHp) {
          const dx = best.x - snap.player.x;
          const dy = best.y - snap.player.y;
          const len = Math.hypot(dx, dy) || 1;
          moveX = dx / len;
          moveY = dy / len;
        }
      }

      let castIndices: number[] | undefined;
      if (
        snap.player.hp < snap.player.maxHp &&
        snap.player.hp > 0 &&
        cardState.castCooldownRemaining <= 0 &&
        nearestDist <= 220
      ) {
        const nonShadowIdx = cardState.hand
          .map((c, idx) => (c.element !== 'shadow' ? idx : -1))
          .filter((idx) => idx >= 0);
        if (nonShadowIdx.length > 0) {
          const candidate = nonShadowIdx.slice(0, Math.min(3, nonShadowIdx.length));
          const preview = live.previewCast(candidate);
          const isNonShadowSpell =
            preview !== null &&
            preview.fusionType !== 'ember_shadow' &&
            preview.fusionType !== 'frost_shadow' &&
            preview.fusionType !== 'thunder_shadow' &&
            !(preview.fusionType === null && preview.primaryElement === 'shadow');
          if (isNonShadowSpell) {
            castIndices = candidate;
          }
        }
      }

      const hpBefore = snap.player.hp;
      const frame: InputFrame = castIndices
        ? { moveX, moveY, dash: false, castIndices }
        : { moveX, moveY, dash: false };
      recorder.record(tick, frame);
      live.step(frame);

      const evs = live.events.drain();
      const hpAfter = live.getSnapshot().player.hp;
      if (castIndices && hpAfter > hpBefore) {
        const castEv = evs.find(
          (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
        );
        expect(castEv).toBeDefined();
        const b = castEv!.breakdown;
        expect(
          b.fusionType !== 'ember_shadow' &&
            b.fusionType !== 'frost_shadow' &&
            b.fusionType !== 'thunder_shadow' &&
            !(b.fusionType === null && b.primaryElement === 'shadow'),
        ).toBe(true);
        expect(b.spellModifiers?.lifestealBonus).toBeCloseTo(0.04, 5);
        const tookDamageThisTick = evs.some((e) => e.type === 'player_damaged');
        if (!tookDamageThisTick) {
          const directDmg = sumDirectSpellDamage(evs);
          const expectedHeal = Math.min(
            snap.player.maxHp - hpBefore,
            Math.round(Math.min(snap.player.maxHp * 0.15, directDmg * 0.04)),
          );
          expect(hpAfter - hpBefore).toBe(expectedHeal);
          exactFormulaHealCount += 1;
        }
        crossElementHealCount += 1;
        totalCrossElementHealed += hpAfter - hpBefore;
      }
    }

    // Confirm the recorded live session genuinely executed cross-element lifesteal healing via wick_faceless_wick
    expect(crossElementHealCount).toBeGreaterThanOrEqual(1);
    expect(exactFormulaHealCount).toBeGreaterThanOrEqual(1);
    expect(totalCrossElementHealed).toBeGreaterThan(0);

    const liveHash = live.getStateHash();
    const liveRngState = live.rng.getState();
    const liveHp = live.getSnapshot().player.hp;
    const liveCasts = live.getCardState().castsThisRun;

    // JSON round-trip + fresh-instance ReplayPlayer verification
    const rec = parseReplay(serializeReplay(recorder.snapshot()));
    const runRecordedReplay = (sim: CombatSim): void => {
      const player = new ReplayPlayer(rec);
      for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
        sim.step(player.getInputForTick(tick));
      }
    };

    const replaySim = new CombatSim({
      seed: rec.seed,
      walkerId: rec.walkerId,
      startingStats: rec.initialSetup?.startingStats,
      startingWeapons: rec.initialSetup?.startingWeapons,
      startingWicks: rec.initialSetup?.startingWicks,
    });
    runRecordedReplay(replaySim);
    expect(replaySim.getStateHash()).toBe(liveHash);
    expect(replaySim.rng.getState()).toBe(liveRngState);
    expect(replaySim.getSnapshot().player.hp).toBe(liveHp);
    expect(replaySim.getCardState().castsThisRun).toBe(liveCasts);

    // reset() path replay verification on the live instance
    live.reset(rec.seed);
    runRecordedReplay(live);
    expect(live.getStateHash()).toBe(liveHash);
    expect(live.rng.getState()).toBe(liveRngState);
    expect(live.getSnapshot().player.hp).toBe(liveHp);
  });
});

// =========================================================================
// 13. frost_thunder (霜雷破) per-hop frost splash, anti-self-freeze guard,
//     lifesteal accumulation, retrigger isolation & deterministic replay
// =========================================================================

describe('Audit Regression 13: frost_thunder (霜雷破) per-hop frost splash, anti-self-freeze guard, lifesteal & replay determinism', () => {
  function createFrostThunderStubSim(
    seed: string,
    opts: {
      finalScore?: number;
      retriggerCount?: number;
      spellModifiers?: ScoreBreakdown['spellModifiers'];
      maxHp?: number;
      damagePct?: number;
    } = {},
  ): CombatSim {
    const breakdown = makeBreakdown({
      handType: 'two_pair',
      primaryElement: 'frost',
      fusionType: 'frost_thunder',
      finalChips: 100,
      finalMult: 4,
      finalScore: opts.finalScore ?? 400,
      retriggerCount: opts.retriggerCount ?? 0,
      spellModifiers: opts.spellModifiers,
    });
    let castDone = false;
    const stubEngine: CardEnginePort = {
      getHand: () => [
        makeCard('ft0', 'frost', 8),
        makeCard('ft1', 'frost', 8),
        makeCard('ft2', 'thunder', 6),
        makeCard('ft3', 'thunder', 6),
      ],
      getDrawPileCount: () => 12,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => (castDone ? 1 : 0),
      getDrawProgress: () => 0,
      tick: () => ({}),
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: () => {
        if (castDone) return null;
        castDone = true;
        return breakdown;
      },
    };
    const sim = new CombatSim({
      seed,
      startingWeapons: [],
      startingStats: {
        maxHp: opts.maxHp ?? 1000,
        armor: 0,
        dodge: 0,
        critChance: 0,
        damagePct: opts.damagePct ?? 1.0,
      },
      cardEngine: stubEngine,
    });
    sim.events.drain();
    return sim;
  }

  function createRealFrostThunderSim(
    seed: string,
    wicks: WickState[],
    opts: { maxHp?: number; damagePct?: number } = {},
  ): CombatSim {
    const deck: Card[] = [
      makeCard('rft0', 'frost', 10),
      makeCard('rft1', 'frost', 10),
      makeCard('rft2', 'thunder', 8),
      makeCard('rft3', 'thunder', 8),
    ];
    const engine = new CardEngine({
      deck,
      rng: new SeededRng(`${seed}-cards`),
      config: { maxHandSize: 8, drawInterval: 99, castCooldown: 1 },
      openingDrawCount: deck.length,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    engine.setEquippedWicks(wicks);
    const sim = new CombatSim({
      seed,
      openingDrawCount: deck.length,
      startingWeapons: [],
      startingStats: {
        maxHp: opts.maxHp ?? 1000,
        armor: 0,
        dodge: 0,
        critChance: 0,
        damagePct: opts.damagePct ?? 2.0,
      },
      startingWicks: wicks,
      cardEngine: engine,
    });
    sim.events.drain();
    return sim;
  }

  function woundPlayerCleanly(sim: CombatSim, hpLoss: number): number {
    const p = sim.getSnapshot().player;
    const attacker = sim.spawnEnemy('ink_spirit', p.x, p.y, false);
    attacker.contactDamage = hpLoss;
    sim.step(IDLE);
    attacker.hp = 0;
    sim.step(IDLE);
    sim.events.drain();
    return sim.getSnapshot().player.hp;
  }

  function getDirectSpellDamageEvents(
    events: readonly SimEvent[],
  ): Array<Extract<SimEvent, { type: 'damage_dealt' }>> {
    return events.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
        e.type === 'damage_dealt' && e.isSpell === true && e.isDot !== true,
    );
  }

  function getDeferredFreezeBuf(sim: CombatSim): unknown[] {
    return (sim as unknown as { deferredFrostSplashFreezeBuf: unknown[] })
      .deferredFrostSplashFreezeBuf;
  }

  it('prevents same-cast self-freeze shatter exploit on Hop 2/3 primary targets & shared bystanders, handles splash-kills & aoeRadiusMult, and aligns ArenaRenderer frost web radius 1:1 with hopRadius', () => {
    const frozenMult = 1.4;
    // baseDamage = 400 * 0.55 * 1.35 = 297 (exact integer)
    const expectedBase = Math.round(400 * 0.55 * 1.35);
    const expectedSplash = Math.round(400 * 0.55 * 1.35 * 0.45);
    const expectedFrozenSplash = Math.round(400 * 0.55 * 1.35 * 0.45 * 1.35 * frozenMult);
    const forbiddenSelfFrozenPrimary = Math.round(400 * 0.55 * 1.35 * 1.35 * frozenMult);

    // 1) Core anti-self-freeze regression: e1 at p.x+90, e2 at p.x+170 (80px < 107px effective splash reach)
    const sim = createFrostThunderStubSim('ft13-anti-self-freeze', {
      finalScore: 400,
      spellModifiers: { frozenTargetDamageMult: frozenMult, critChanceBonus: -10 },
    });
    const p = sim.getSnapshot().player;
    const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
    const e2 = sim.spawnEnemy('ink_spirit', p.x + 170, p.y, false);
    e1.hp = e1.maxHp = 5000;
    e2.hp = e2.maxHp = 5000;
    expect(e1.frozenTimer).toBe(0);
    expect(e2.frozenTimer).toBe(0);

    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg = getDirectSpellDamageEvents(sim.events.drain());

    // Exact event sequence:
    // [0] Hop 1 chain -> e1 (unfrozen base)
    // [1] Hop 1 splash -> e2 (unfrozen 0.45x; freeze MUST be deferred!)
    // [2] Hop 2 chain -> e2 (MUST settle as unfrozen base, never 1.35 * frozenMult!)
    // [3] Hop 2 splash -> e1 (e1 was frozen by Hop 1 main strike)
    expect(dmg).toHaveLength(4);
    expect(dmg[0]!.enemyId).toBe(e1.id);
    expect(dmg[0]!.amount).toBe(expectedBase);
    expect(dmg[1]!.enemyId).toBe(e2.id);
    expect(dmg[1]!.amount).toBe(expectedSplash);
    expect(dmg[2]!.enemyId).toBe(e2.id);
    expect(dmg[2]!.amount).toBe(expectedBase);
    expect(dmg[2]!.amount).not.toBe(forbiddenSelfFrozenPrimary);
    expect(dmg[3]!.enemyId).toBe(e1.id);
    expect(dmg[3]!.amount).toBe(expectedFrozenSplash);

    // After cast completes, both primary targets are frozen & slowed and buffer is empty
    expect(e1.frozenTimer).toBeGreaterThan(1.7);
    expect(e2.frozenTimer).toBeGreaterThan(1.7);
    expect(e1.slowTimer).toBeGreaterThan(3.4);
    expect(e2.slowTimer).toBeGreaterThan(3.4);
    expect(getDeferredFreezeBuf(sim)).toHaveLength(0);
    expect(sim.getSnapshot().spellEffects[0]!.radius).toBe(90);

    // 2) 3-hop tight chain + shared non-chained bystander: neither Hop 2/3 primary nor shared bystander self-freezes mid-chain
    const sim3 = createFrostThunderStubSim('ft13-anti-self-freeze-3hop', {
      finalScore: 400,
      spellModifiers: { frozenTargetDamageMult: frozenMult, critChanceBonus: -10 },
    });
    const p3 = sim3.getSnapshot().player;
    const h1 = sim3.spawnEnemy('ink_spirit', p3.x + 90, p3.y, false);
    const h2 = sim3.spawnEnemy('ink_spirit', p3.x + 170, p3.y, false);
    const h3 = sim3.spawnEnemy('ink_spirit', p3.x + 250, p3.y, false);
    // bystander is 103.1px from h2 (<= 107px) and 65px from h3 (<= 107px), further than h3 from h2 (80px) so never chained
    const sharedBy = sim3.spawnEnemy('ink_spirit', p3.x + 250, p3.y + 65, false);
    for (const e of [h1, h2, h3, sharedBy]) {
      e.hp = e.maxHp = 5000;
    }

    sim3.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const dmg3 = getDirectSpellDamageEvents(sim3.events.drain());
    const byHits = dmg3.filter((e) => e.enemyId === sharedBy.id);
    // Both Hop 2 splash and Hop 3 splash hit sharedBy at unfrozen 0.45x (Hop 2 did NOT pre-freeze sharedBy!)
    expect(byHits).toHaveLength(2);
    expect(byHits[0]!.amount).toBe(expectedSplash);
    expect(byHits[1]!.amount).toBe(expectedSplash);
    // Hop 3 primary hit on h3 is also unfrozen base (Hop 2 splash did NOT pre-freeze h3!)
    const h3Hits = dmg3.filter((e) => e.enemyId === h3.id);
    expect(h3Hits).toHaveLength(2); // Hop 2 splash + Hop 3 primary
    expect(h3Hits[0]!.amount).toBe(expectedSplash);
    expect(h3Hits[1]!.amount).toBe(expectedBase);
    // Deferred 0.75s freeze applied to sharedBy once chain completes
    expect(sharedBy.frozenTimer).toBeGreaterThan(0.7);
    expect(sharedBy.frozenTimer).toBeLessThan(0.76);
    expect(sharedBy.slowTimer).toBeGreaterThan(2.9);
    expect(sharedBy.slowTimer).toBeLessThan(3.05);
    expect(getDeferredFreezeBuf(sim3)).toHaveLength(0);

    // 3) Splash-kill guard: Hop 1 splash killing e2 skips e2 in Hop 2 and leaves no dead entry frozen/buffered
    const simKill = createFrostThunderStubSim('ft13-splash-kill-guard', {
      finalScore: 400,
      spellModifiers: { frozenTargetDamageMult: frozenMult, critChanceBonus: -10 },
    });
    const pk = simKill.getSnapshot().player;
    const k1 = simKill.spawnEnemy('ink_spirit', pk.x + 90, pk.y, false);
    const k2 = simKill.spawnEnemy('ink_spirit', pk.x + 170, pk.y, false);
    const k3 = simKill.spawnEnemy('ink_spirit', pk.x + 250, pk.y, false);
    k1.hp = k1.maxHp = 5000;
    k2.hp = k2.maxHp = 10; // dies to Hop 1 splash
    k3.hp = k3.maxHp = 5000;

    simKill.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const kDmg = getDirectSpellDamageEvents(simKill.events.drain());
    expect(k2.hp).toBeLessThanOrEqual(0);
    expect(k2.frozenTimer).toBe(0);
    const k3Hits = kDmg.filter((e) => e.enemyId === k3.id);
    expect(k3Hits).toHaveLength(1);
    expect(k3Hits[0]!.amount).toBe(expectedBase);
    expect(getDeferredFreezeBuf(simKill)).toHaveLength(0);

    // 4) aoeRadiusMult scales hopRadius (90 * aoeMult) and VFX radius 1:1
    const simBaseAoe = createFrostThunderStubSim('ft13-aoe-1x', {
      finalScore: 400,
      spellModifiers: { aoeRadiusMult: 1.0, critChanceBonus: -10 },
    });
    const pa1 = simBaseAoe.getSnapshot().player;
    const a1Main = simBaseAoe.spawnEnemy('ink_spirit', pa1.x + 90, pa1.y, false);
    const a1Mid = simBaseAoe.spawnEnemy('ink_spirit', pa1.x + 230, pa1.y, false);
    const a1End = simBaseAoe.spawnEnemy('ink_spirit', pa1.x + 370, pa1.y, false);
    // 130px beside final hop a1End: outside 90+17=107px (1.0x), inside 135+17=152px (1.5x)
    const a1Far = simBaseAoe.spawnEnemy('ink_spirit', pa1.x + 370, pa1.y + 130, false);
    for (const e of [a1Main, a1Mid, a1End, a1Far]) {
      e.hp = e.maxHp = 5000;
    }
    simBaseAoe.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(a1Far.hp).toBe(5000);
    expect(a1Far.frozenTimer).toBe(0);
    expect(simBaseAoe.getSnapshot().spellEffects[0]!.radius).toBe(90);

    const simBigAoe = createFrostThunderStubSim('ft13-aoe-15x', {
      finalScore: 400,
      spellModifiers: { aoeRadiusMult: 1.5, critChanceBonus: -10 },
    });
    const pa2 = simBigAoe.getSnapshot().player;
    const b1Main = simBigAoe.spawnEnemy('ink_spirit', pa2.x + 90, pa2.y, false);
    const b1Mid = simBigAoe.spawnEnemy('ink_spirit', pa2.x + 250, pa2.y, false);
    const b1End = simBigAoe.spawnEnemy('ink_spirit', pa2.x + 410, pa2.y, false);
    const b1Far = simBigAoe.spawnEnemy('ink_spirit', pa2.x + 410, pa2.y + 130, false);
    for (const e of [b1Main, b1Mid, b1End, b1Far]) {
      e.hp = e.maxHp = 5000;
    }
    simBigAoe.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(b1Far.hp).toBe(5000 - expectedSplash);
    expect(b1Far.frozenTimer).toBeGreaterThan(0.7);
    expect(b1Far.frozenTimer).toBeLessThan(0.76);
    expect(simBigAoe.getSnapshot().spellEffects[0]!.radius).toBe(135);

    // 5) ArenaRenderer draws frost_thunder per-hop frost web at 1:1 hopR (matching hopRadius, not hopR * 0.85)
    const { scene } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const frostWebRadii: number[] = [];
    const drawFrostWebOrig = (
      renderer as unknown as {
        drawFrostWeb: (
          g: unknown,
          cx: number,
          cy: number,
          maxR: number,
          t: number,
          fade: number,
          seed: number,
        ) => void;
      }
    ).drawFrostWeb.bind(renderer);
    vi.spyOn(
      renderer as unknown as { drawFrostWeb: (...args: unknown[]) => void },
      'drawFrostWeb',
    ).mockImplementation((...args: unknown[]) => {
      frostWebRadii.push(args[3] as number);
      drawFrostWebOrig(
        args[0],
        args[1] as number,
        args[2] as number,
        args[3] as number,
        args[4] as number,
        args[5] as number,
        args[6] as number,
      );
    });
    const renderSnap = simBigAoe.getSnapshot();
    // Set timer = duration * 0.5 -> t = 0.5, fade = 0.5^1.35 > 0.01; drawFrostWeb receives exact 1:1 fx.radius (135)
    renderSnap.spellEffects[0]!.timer = renderSnap.spellEffects[0]!.duration * 0.5;
    renderer.render(renderSnap, 0.016);
    const expectedHopR = 135;
    expect(frostWebRadii).toHaveLength(3);
    for (const r of frostWebRadii) {
      expect(r).toBeCloseTo(expectedHopR, 5);
      expect(r).not.toBeCloseTo(expectedHopR * 0.85, 2);
    }
  });

  it('accumulates frost_thunder splash damage into lifesteal (stub + real wick_faceless_wick) and isolates deferred freeze across retriggerCount: 1 & reset()', () => {
    const rate = 0.04;
    const maxHp = 1000;
    const woundedStart = 600;

    // 1) Compare chain-only vs chain + 2 bystanders: splash direct damage MUST increase lifesteal heal
    const simChainOnly = createFrostThunderStubSim('ft13-ls-chain-only', {
      finalScore: 400,
      spellModifiers: { lifestealBonus: rate, critChanceBonus: -10 },
      maxHp,
    });
    const simWithSplash = createFrostThunderStubSim('ft13-ls-with-splash', {
      finalScore: 400,
      spellModifiers: { lifestealBonus: rate, critChanceBonus: -10 },
      maxHp,
    });
    expect(woundPlayerCleanly(simChainOnly, maxHp - woundedStart)).toBe(woundedStart);
    expect(woundPlayerCleanly(simWithSplash, maxHp - woundedStart)).toBe(woundedStart);

    for (const [sim, addBystanders] of [
      [simChainOnly, false],
      [simWithSplash, true],
    ] as const) {
      const p = sim.getSnapshot().player;
      const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
      const e2 = sim.spawnEnemy('ink_spirit', p.x + 230, p.y, false);
      const e3 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y, false);
      e1.hp = e1.maxHp = 5000;
      e2.hp = e2.maxHp = 5000;
      e3.hp = e3.maxHp = 5000;
      if (addBystanders) {
        const b1 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y + 65, false);
        const b2 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y - 65, false);
        b1.hp = b1.maxHp = 5000;
        b2.hp = b2.maxHp = 5000;
      }
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    }

    const chainOnlyDmg = getDirectSpellDamageEvents(simChainOnly.events.drain()).reduce(
      (acc, e) => acc + e.amount,
      0,
    );
    const withSplashDmg = getDirectSpellDamageEvents(simWithSplash.events.drain()).reduce(
      (acc, e) => acc + e.amount,
      0,
    );
    expect(withSplashDmg).toBeGreaterThan(chainOnlyDmg);
    const chainOnlyHeal = simChainOnly.getSnapshot().player.hp - woundedStart;
    const withSplashHeal = simWithSplash.getSnapshot().player.hp - woundedStart;
    expect(chainOnlyHeal).toBe(Math.round(chainOnlyDmg * rate));
    expect(withSplashHeal).toBe(Math.round(withSplashDmg * rate));
    expect(withSplashHeal).toBeGreaterThan(chainOnlyHeal);

    // 2) Real CardEngine + wick_faceless_wick (+4% lifesteal) includes frost_thunder splash damage
    // Note: real two_pair grants chainBonus=+1 (4 hops) & aoeRadiusMult>1, so space 4 chain targets 180px apart
    // and place 2 pure bystanders 65px beside final hop re4.
    const facelessWick: WickState[] = [{ id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 }];
    const realSim = createRealFrostThunderSim('ft13-real-faceless', facelessWick, {
      maxHp,
      damagePct: 1.0,
    });
    expect(woundPlayerCleanly(realSim, maxHp - woundedStart)).toBe(woundedStart);
    const rp = realSim.getSnapshot().player;
    const re1 = realSim.spawnEnemy('ink_spirit', rp.x + 90, rp.y, false);
    const re2 = realSim.spawnEnemy('ink_spirit', rp.x + 270, rp.y, false);
    const re3 = realSim.spawnEnemy('ink_spirit', rp.x + 450, rp.y, false);
    const re4 = realSim.spawnEnemy('ink_spirit', rp.x + 630, rp.y, false);
    const rb1 = realSim.spawnEnemy('ink_spirit', rp.x + 630, rp.y + 65, false);
    const rb2 = realSim.spawnEnemy('ink_spirit', rp.x + 630, rp.y - 65, false);
    for (const e of [re1, re2, re3, re4, rb1, rb2]) {
      e.hp = e.maxHp = 50_000;
    }

    realSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1, 2, 3] });
    const realEvs = realSim.events.drain();
    const realCast = realEvs.find(
      (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
    );
    expect(realCast?.breakdown.fusionType).toBe('frost_thunder');
    expect(realCast?.breakdown.spellModifiers?.lifestealBonus).toBeCloseTo(0.04, 5);

    const realDmgEvs = getDirectSpellDamageEvents(realEvs);
    expect(realDmgEvs).toHaveLength(6); // 4 chained hops + 2 pure bystanders splashed by re4
    const chainSum = realDmgEvs
      .filter(
        (e) =>
          e.enemyId === re1.id ||
          e.enemyId === re2.id ||
          e.enemyId === re3.id ||
          e.enemyId === re4.id,
      )
      .reduce((acc, e) => acc + e.amount, 0);
    const splashSum = realDmgEvs
      .filter((e) => e.enemyId === rb1.id || e.enemyId === rb2.id)
      .reduce((acc, e) => acc + e.amount, 0);
    expect(splashSum).toBeGreaterThan(0);
    expect(rb1.frozenTimer).toBeGreaterThan(0.7);
    expect(rb1.frozenTimer).toBeLessThan(0.76);
    expect(rb2.frozenTimer).toBeGreaterThan(0.7);
    expect(rb2.frozenTimer).toBeLessThan(0.76);
    const expectedRealHeal = Math.round(Math.min(maxHp * 0.15, (chainSum + splashSum) * 0.04));
    expect(expectedRealHeal).toBeLessThan(maxHp * 0.15);
    expect(expectedRealHeal).toBeGreaterThan(Math.round(chainSum * 0.04));
    expect(realSim.getSnapshot().player.hp).toBe(woundedStart + expectedRealHeal);
    expect(getDeferredFreezeBuf(realSim)).toHaveLength(0);

    // 3) Retrigger isolation (retriggerCount: 1): Trigger 1 consumes Trigger 0's deferred 0.75s freeze for 1.35 * frozenMult shatter and leaves buffer empty
    const frozenMult = 1.25;
    const retrigSim = createFrostThunderStubSim('ft13-retrigger-isolation', {
      finalScore: 400,
      retriggerCount: 1,
      spellModifiers: {
        frozenTargetDamageMult: frozenMult,
        lifestealBonus: rate,
        critChanceBonus: -10,
      },
      maxHp,
    });
    expect(woundPlayerCleanly(retrigSim, maxHp - woundedStart)).toBe(woundedStart);
    const tp = retrigSim.getSnapshot().player;
    const te1 = retrigSim.spawnEnemy('ink_spirit', tp.x + 90, tp.y, false);
    const te2 = retrigSim.spawnEnemy('ink_spirit', tp.x + 230, tp.y, false);
    const te3 = retrigSim.spawnEnemy('ink_spirit', tp.x + 370, tp.y, false);
    const tBy = retrigSim.spawnEnemy('ink_spirit', tp.x + 370, tp.y + 65, false);
    for (const e of [te1, te2, te3, tBy]) {
      e.hp = e.maxHp = 50_000;
    }

    retrigSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const retrigDmgEvs = getDirectSpellDamageEvents(retrigSim.events.drain());
    expect(retrigDmgEvs).toHaveLength(8); // 2 triggers * (3 primary + 1 bystander)

    const tByHits = retrigDmgEvs.filter((e) => e.enemyId === tBy.id);
    expect(tByHits).toHaveLength(2);
    const expectedTrig0Splash = Math.round(400 * 0.55 * 1.35 * 0.45);
    const expectedTrig1Splash = Math.round(400 * 0.55 * 1.35 * 0.45 * 1.35 * frozenMult);
    expect(tByHits[0]!.amount).toBe(expectedTrig0Splash);
    expect(tByHits[1]!.amount).toBe(expectedTrig1Splash);
    expect(tByHits[1]!.amount / tByHits[0]!.amount).toBeCloseTo(1.35 * frozenMult, 2);

    // Bystander still only received 0.75s splash freeze (never promoted to 1.8s primary freeze)
    expect(tBy.frozenTimer).toBeGreaterThan(0.7);
    expect(tBy.frozenTimer).toBeLessThan(0.76);
    expect(te1.frozenTimer).toBeGreaterThan(1.7);

    // Exact total lifesteal across both triggers (chain + splash)
    const totalRetrigDmg = retrigDmgEvs.reduce((acc, e) => acc + e.amount, 0);
    const expectedRetrigHeal = Math.round(Math.min(maxHp * 0.15, totalRetrigDmg * rate));
    expect(retrigSim.getSnapshot().player.hp).toBe(woundedStart + expectedRetrigHeal);

    const retrigVfx = retrigSim.getSnapshot().spellEffects;
    expect(retrigVfx).toHaveLength(2);
    expect(retrigVfx.every((v) => v.fusionType === 'frost_thunder' && v.radius === 90)).toBe(true);
    expect(getDeferredFreezeBuf(retrigSim)).toHaveLength(0);

    // 4) reset() clears deferredFrostSplashFreezeBuf unconditionally (no stale references across runs)
    getDeferredFreezeBuf(retrigSim).push(tBy);
    expect(getDeferredFreezeBuf(retrigSim)).toHaveLength(1);
    retrigSim.reset('ft13-retrigger-isolation');
    expect(getDeferredFreezeBuf(retrigSim)).toHaveLength(0);
  });

  it('maintains bit-identical Replay determinism across JSON round-trip and reset() during live frost_thunder frost splash combat', () => {
    const seed = 'ft13-frost-splash-replay-seed';
    const walkerId: WalkerId = 'book_burner';
    const initialSetup = {
      startingStats: {
        maxHp: 600,
        armor: 0,
        dodge: 0,
        critChance: 0,
        handLimit: 8,
        drawSpeed: 2.2,
        damagePct: 1.5,
      },
      startingWeapons: [],
      startingWicks: [
        { id: 'wick_twin_channel', sect: 'misc' as const, stacks: 0 },
        { id: 'wick_faceless_wick', sect: 'shadow' as const, stacks: 0 },
      ],
    };

    const recorder = new ReplayRecorder(seed, walkerId, initialSetup);
    const live = new CombatSim({
      seed,
      walkerId,
      startingStats: initialSetup.startingStats,
      startingWeapons: initialSetup.startingWeapons,
      startingWicks: initialSetup.startingWicks,
    });
    live.events.drain();

    const findFrostThunderIndices = (sim: CombatSim): number[] | undefined => {
      const hand = sim.getCardState().hand;
      // 1) Try any 2-card frost+thunder same-rank pair (enabled by wick_twin_channel)
      for (let i = 0; i < hand.length; i++) {
        for (let j = i + 1; j < hand.length; j++) {
          const a = hand[i]!;
          const b = hand[j]!;
          if (
            a.rank === b.rank &&
            ((a.element === 'frost' && b.element === 'thunder') ||
              (a.element === 'thunder' && b.element === 'frost'))
          ) {
            const candidate = [i, j];
            if (sim.previewCast(candidate)?.fusionType === 'frost_thunder') {
              return candidate;
            }
          }
        }
      }
      // 2) Try 4-card frost+thunder two-pair
      const frostByRank = new Map<number, number[]>();
      const thunderByRank = new Map<number, number[]>();
      for (let i = 0; i < hand.length; i++) {
        const c = hand[i]!;
        if (c.element === 'frost') {
          const list = frostByRank.get(c.rank) ?? [];
          list.push(i);
          frostByRank.set(c.rank, list);
        } else if (c.element === 'thunder') {
          const list = thunderByRank.get(c.rank) ?? [];
          list.push(i);
          thunderByRank.set(c.rank, list);
        }
      }
      for (const fIdx of frostByRank.values()) {
        if (fIdx.length < 2) continue;
        for (const tIdx of thunderByRank.values()) {
          if (tIdx.length < 2) continue;
          const candidate = [fIdx[0]!, fIdx[1]!, tIdx[0]!, tIdx[1]!].sort((a, b) => a - b);
          if (sim.previewCast(candidate)?.fusionType === 'frost_thunder') {
            return candidate;
          }
        }
      }
      return undefined;
    };

    const hasClusteredPairInChainRange = (
      snap: ReturnType<CombatSim['getSnapshot']>,
    ): boolean => {
      const near = snap.enemies.filter(
        (e) => e.hp > 0 && Math.hypot(e.x - snap.player.x, e.y - snap.player.y) <= 320,
      );
      if (near.length < 2) return false;
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          const a = near[i]!;
          const b = near[j]!;
          if (Math.hypot(a.x - b.x, a.y - b.y) <= 90 + Math.min(a.radius, b.radius)) {
            return true;
          }
        }
      }
      return false;
    };

    let frostThunderCastCount = 0;
    let frostThunderSplashCastCount = 0;
    let totalFrostSplashExtraHits = 0;
    const totalTicks = 540;

    for (let tick = 1; tick <= totalTicks; tick++) {
      const snap = live.getSnapshot();
      const cardState = live.getCardState();

      // Stand steady / gently herd near enemies so naturally spawned waves cluster within hopRadius
      let moveX = 0;
      let moveY = 0;
      if (snap.enemies.length > 0 && snap.player.hp > snap.player.maxHp * 0.4) {
        let nearest = snap.enemies[0]!;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const e of snap.enemies) {
          const d = Math.hypot(e.x - snap.player.x, e.y - snap.player.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = e;
          }
        }
        if (bestDist > 130) {
          const dx = nearest.x - snap.player.x;
          const dy = nearest.y - snap.player.y;
          const len = Math.hypot(dx, dy) || 1;
          moveX = dx / len;
          moveY = dy / len;
        }
      }

      let castIndices: number[] | undefined;
      if (snap.player.hp > 0 && cardState.castCooldownRemaining <= 0) {
        const ftIndices = findFrostThunderIndices(live);
        if (ftIndices && hasClusteredPairInChainRange(snap)) {
          castIndices = ftIndices;
        } else if (cardState.hand.length >= 6) {
          // Cycle non-frost/thunder cards to draw frost+thunder combos naturally
          const dumpIdx = cardState.hand
            .map((c, idx) => (c.element === 'ember' || c.element === 'shadow' ? idx : -1))
            .filter((idx) => idx >= 0);
          if (dumpIdx.length > 0) {
            castIndices = [dumpIdx[0]!];
          }
        }
      }

      const frame: InputFrame = castIndices
        ? { moveX, moveY, dash: false, castIndices }
        : { moveX, moveY, dash: false };
      recorder.record(tick, frame);
      live.step(frame);

      const evs = live.events.drain();
      if (castIndices) {
        const castEv = evs.find(
          (e): e is Extract<SimEvent, { type: 'spell_cast' }> => e.type === 'spell_cast',
        );
        if (castEv?.breakdown.fusionType === 'frost_thunder') {
          frostThunderCastCount += 1;
          const dmgEvs = getDirectSpellDamageEvents(evs);
          const vfxList = live.getSnapshot().spellEffects;
          const latestVfx = vfxList[vfxList.length - 1]!;
          expect(latestVfx.fusionType).toBe('frost_thunder');
          expect(latestVfx.radius).toBeCloseTo(
            90 * (castEv.breakdown.spellModifiers?.aoeRadiusMult ?? 1),
            5,
          );
          const primaryHops = Math.max(0, latestVfx.chainPoints.length - 1);
          if (dmgEvs.length > primaryHops) {
            frostThunderSplashCastCount += 1;
            totalFrostSplashExtraHits += dmgEvs.length - primaryHops;
          }
        }
      }
    }

    // Confirm the recorded live session genuinely executed frost_thunder with per-hop frost splash hits
    expect(frostThunderCastCount).toBeGreaterThanOrEqual(1);
    expect(frostThunderSplashCastCount).toBeGreaterThanOrEqual(1);
    expect(totalFrostSplashExtraHits).toBeGreaterThanOrEqual(1);
    expect(getDeferredFreezeBuf(live)).toHaveLength(0);

    const liveHash = live.getStateHash();
    const liveRngState = live.rng.getState();
    const liveHp = live.getSnapshot().player.hp;
    const liveCasts = live.getCardState().castsThisRun;
    const liveKills = live.getSnapshot().killsThisRun;

    const rec = parseReplay(serializeReplay(recorder.snapshot()));
    const runRecordedReplay = (sim: CombatSim): void => {
      const player = new ReplayPlayer(rec);
      for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
        sim.step(player.getInputForTick(tick));
      }
    };

    // Fresh CombatSim replay after JSON round-trip
    const replaySim = new CombatSim({
      seed: rec.seed,
      walkerId: rec.walkerId,
      startingStats: rec.initialSetup?.startingStats,
      startingWeapons: rec.initialSetup?.startingWeapons,
      startingWicks: rec.initialSetup?.startingWicks,
    });
    runRecordedReplay(replaySim);
    expect(replaySim.getStateHash()).toBe(liveHash);
    expect(replaySim.rng.getState()).toBe(liveRngState);
    expect(replaySim.getSnapshot().player.hp).toBe(liveHp);
    expect(replaySim.getCardState().castsThisRun).toBe(liveCasts);
    expect(replaySim.getSnapshot().killsThisRun).toBe(liveKills);
    expect(getDeferredFreezeBuf(replaySim)).toHaveLength(0);

    // reset() replay on the live instance
    live.reset(rec.seed);
    runRecordedReplay(live);
    expect(live.getStateHash()).toBe(liveHash);
    expect(live.rng.getState()).toBe(liveRngState);
    expect(live.getSnapshot().player.hp).toBe(liveHp);
    expect(live.getCardState().castsThisRun).toBe(liveCasts);
    expect(live.getSnapshot().killsThisRun).toBe(liveKills);
    expect(getDeferredFreezeBuf(live)).toHaveLength(0);
  });

  it('guards shared-buffer re-entrancy on crit ink_seal overflow, sanitizes invalid aoeRadiusMult, and handles post-chain deaths, dead-struck splash, chipsPerChain, Boss caps/invulnerability, deterministic id order, and empty-air casts', () => {
    const expectedBase = Math.round(400 * 0.55 * 1.35); // 297
    const expectedSplash = Math.round(400 * 0.55 * 1.35 * 0.45); // 134

    // 1) Re-entrancy guard: crit on Hop 3 bystander b1 triggering an ink_seal overflow pulse MUST NOT clobber frost_thunder's splashHits buffer
    {
      let castDone = false;
      let pulseTriggered = false;
      let b1Id = -1;
      const breakdown = makeBreakdown({
        handType: 'two_pair',
        primaryElement: 'frost',
        fusionType: 'frost_thunder',
        finalChips: 100,
        finalMult: 4,
        finalScore: 400,
        spellModifiers: { critChanceBonus: 1.0 },
      });
      const reentrantEngine: CardEnginePort = {
        getHand: () => [
          makeCard('re0', 'frost', 8),
          makeCard('re1', 'frost', 8),
          makeCard('re2', 'thunder', 6),
          makeCard('re3', 'thunder', 6),
        ],
        getDrawPileCount: () => 10,
        getDiscardPileCount: () => 0,
        getCastCooldownRemaining: () => (castDone ? 1 : 0),
        getDrawProgress: () => 0,
        tick: () => ({}),
        drawCards: () => ({ drawn: [], burnedOut: [] }),
        cast: () => {
          if (castDone) return null;
          castDone = true;
          return breakdown;
        },
        onCombatEvent: (event) => {
          if (
            !pulseTriggered &&
            event.type === 'damage_dealt' &&
            event.crit === true &&
            event.enemyId === b1Id
          ) {
            pulseTriggered = true;
            return {
              drawn: [],
              burnedOut: [makeCard('ink_burn_crit', 'ember', 9, 'ink_seal')],
              returnedCardIds: [],
              wickTriggers: [],
            };
          }
          return { drawn: [], burnedOut: [], returnedCardIds: [], wickTriggers: [] };
        },
      };
      const sim = new CombatSim({
        seed: 'ft13-reentrancy-sorted-live-buf',
        startingWeapons: [],
        startingStats: { maxHp: 1000, armor: 0, dodge: 0, critChance: 1.0, damagePct: 1.0 },
        cardEngine: reentrantEngine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const e1 = sim.spawnEnemy('ink_spirit', p.x + 60, p.y, false);
      const e2 = sim.spawnEnemy('ink_spirit', p.x + 200, p.y, false);
      const e3 = sim.spawnEnemy('ink_spirit', p.x + 340, p.y, false);
      const b1 = sim.spawnEnemy('ink_spirit', p.x + 340, p.y + 55, false);
      const b2 = sim.spawnEnemy('ink_spirit', p.x + 340, p.y - 55, false);
      const b3 = sim.spawnEnemy('ink_spirit', p.x + 395, p.y, false);
      const pGuard = sim.spawnEnemy('ink_spirit', p.x - 100, p.y, false);
      b1Id = b1.id;
      for (const e of [e1, e2, e3, b1, b2, b3, pGuard]) {
        e.hp = e.maxHp = 5000;
      }

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      expect(pulseTriggered).toBe(true);
      const frostDmg = getDirectSpellDamageEvents(evs).filter((e) => e.element === 'frost');
      // All 3 chained hops + all 3 Hop-3 bystanders MUST receive frost hits despite mid-loop ink_seal pulse
      expect(frostDmg.map((e) => e.enemyId)).toEqual([e1.id, e2.id, e3.id, b1.id, b2.id, b3.id]);
      for (const b of [b1, b2, b3]) {
        expect(b.slowTimer).toBeGreaterThan(2.9);
        expect(b.frozenTimer).toBeGreaterThan(0.7);
        expect(b.frozenTimer).toBeLessThan(0.76);
      }
      // pGuard near player took ONLY the ember ink_seal pulse, never out-of-range frost splash
      expect(pGuard.frozenTimer).toBe(0);
      expect(pGuard.slowTimer).toBe(0);
      expect(getDeferredFreezeBuf(sim)).toHaveLength(0);
    }

    // 2) Unsanitized aoeRadiusMult (NaN, 0, -1.5, ±Infinity) MUST fall back to 1.0 (hopRadius = 90, finite VFX, no SpatialHash hang)
    for (const badAoe of [
      Number.NaN,
      0,
      -1.5,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const sim = createFrostThunderStubSim(`ft13-bad-aoe-${String(badAoe)}`, {
        finalScore: 400,
        spellModifiers: { aoeRadiusMult: badAoe, critChanceBonus: -10 },
      });
      const p = sim.getSnapshot().player;
      const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
      const e2 = sim.spawnEnemy('ink_spirit', p.x + 230, p.y, false);
      const e3 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y, false);
      const by = sim.spawnEnemy('ink_spirit', p.x + 370, p.y + 65, false);
      for (const e of [e1, e2, e3, by]) {
        e.hp = e.maxHp = 5000;
      }
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      expect(by.hp).toBe(5000 - expectedSplash);
      expect(by.frozenTimer).toBeGreaterThan(0.7);
      expect(sim.getSnapshot().spellEffects[0]!.radius).toBe(90);
    }

    // 3) Post-chain t.hp > 0 guard: target survives Hop 1 splash (buffered) then dies on Hop 2 primary
    {
      const sim = createFrostThunderStubSim('ft13-post-chain-dead-guard', {
        finalScore: 400,
        spellModifiers: { critChanceBonus: -10 },
      });
      const p = sim.getSnapshot().player;
      const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
      const e2 = sim.spawnEnemy('ink_spirit', p.x + 170, p.y, false);
      e1.hp = e1.maxHp = 5000;
      e2.hp = e2.maxHp = 200; // survives 134 Hop-1 splash (66 HP left -> pushed into buffer), dies to 297 Hop-2 primary
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      expect(e2.hp).toBeLessThanOrEqual(0);
      expect(e2.frozenTimer).toBe(0);
      expect(getDeferredFreezeBuf(sim)).toHaveLength(0);
    }

    // 4) Dead struck target on Hop 1 STILL splashes adjacent live bystander without freezing dead struck
    {
      const sim = createFrostThunderStubSim('ft13-dead-struck-still-splashes', {
        finalScore: 400,
        spellModifiers: { critChanceBonus: -10 },
      });
      const p = sim.getSnapshot().player;
      const d1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
      const d2 = sim.spawnEnemy('ink_spirit', p.x + 170, p.y, false); // 80px from d1 -> Hop 2
      const d3 = sim.spawnEnemy('ink_spirit', p.x + 250, p.y, false); // 80px from d2 -> Hop 3
      // 95px from d1 (> 80px so never chained before d2; <= 107px splash reach; 124.2px from d2 so ONLY Hop 1 splashes db)
      const db = sim.spawnEnemy('ink_spirit', p.x + 90, p.y + 95, false);
      d1.hp = d1.maxHp = 10; // dies immediately on Hop 1 primary hit
      d2.hp = d2.maxHp = 5000;
      d3.hp = d3.maxHp = 5000;
      db.hp = db.maxHp = 5000;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      expect(d1.hp).toBeLessThanOrEqual(0);
      expect(d1.frozenTimer).toBe(0);
      expect(d1.slowTimer).toBe(0);
      expect(db.hp).toBe(5000 - expectedSplash);
      expect(db.slowTimer).toBeGreaterThan(2.9);
      expect(db.frozenTimer).toBeGreaterThan(0.7);
      expect(db.frozenTimer).toBeLessThan(0.76);
    }

    // 5) chipsPerChain > 0 scales baseHopDmg into per-hop splash without double-multiplying primary freeze
    {
      const sim = createFrostThunderStubSim('ft13-chips-per-chain-splash', {
        finalScore: 400,
        spellModifiers: {
          chipsPerChain: 50, // finalChips=100 => Hop 0: 1.0x, Hop 1: 1.5x, Hop 2: 2.0x
          frozenTargetDamageMult: 1.3,
          critChanceBonus: -10,
        },
      });
      const p = sim.getSnapshot().player;
      const e1 = sim.spawnEnemy('ink_spirit', p.x + 90, p.y, false);
      const e2 = sim.spawnEnemy('ink_spirit', p.x + 230, p.y, false);
      const e3 = sim.spawnEnemy('ink_spirit', p.x + 370, p.y, false);
      const by = sim.spawnEnemy('ink_spirit', p.x + 370, p.y + 65, false);
      for (const e of [e1, e2, e3, by]) {
        e.hp = e.maxHp = 5000;
      }
      e3.frozenTimer = 1.5; // pre-frozen Hop 3 primary MUST NOT inflate bystander's baseHopDmg

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const dmg = getDirectSpellDamageEvents(sim.events.drain());
      const d1 = dmg.find((e) => e.enemyId === e1.id)!;
      const d3 = dmg.find((e) => e.enemyId === e3.id)!;
      const dBy = dmg.find((e) => e.enemyId === by.id)!;
      expect(d1.amount).toBe(expectedBase);
      expect(d3.amount).toBe(Math.round(400 * 0.55 * 1.35 * 2.0 * 1.35 * 1.3));
      expect(dBy.amount).toBe(Math.round(400 * 0.55 * 1.35 * 2.0 * 0.45));
    }

    // 6) Paper Judge Boss splash: active Phase 1 caps deferred freeze at 0.35s; Phase 2 transition is immune to damage, slow, freeze & lifesteal
    {
      const rate = 0.05;
      const makeBossSim = (seed: string) => {
        let castDone = false;
        const bd = makeBreakdown({
          handType: 'two_pair',
          primaryElement: 'frost',
          fusionType: 'frost_thunder',
          finalChips: 100,
          finalMult: 4,
          finalScore: 400,
          spellModifiers: { lifestealBonus: rate, critChanceBonus: -10 },
        });
        const engine: CardEnginePort = {
          getHand: () => [makeCard('bf0', 'frost', 8), makeCard('bf1', 'thunder', 8)],
          getDrawPileCount: () => 10,
          getDiscardPileCount: () => 0,
          getCastCooldownRemaining: () => (castDone ? 1 : 0),
          getDrawProgress: () => 0,
          tick: () => ({}),
          drawCards: () => ({ drawn: [], burnedOut: [] }),
          cast: () => {
            if (castDone) return null;
            castDone = true;
            return bd;
          },
        };
        const sim = new CombatSim({
          seed,
          night: PAPER_JUDGE_NIGHT,
          startingWeapons: [],
          startingStats: { maxHp: 1000, armor: 0, dodge: 0, critChance: 0, damagePct: 1.0 },
          cardEngine: engine,
        });
        sim.events.drain();
        return sim;
      };

      // 6a) Active Phase 1 Boss splashed by Hop 3 -> 0.45x dmg, 3.0s slow, deferred freeze capped at 0.35s (NOT 0.75s)
      const simP1 = makeBossSim('ft13-boss-p1-splash-cap');
      const p1 = simP1.getSnapshot().player;
      const e1 = simP1.spawnEnemy('ink_spirit', p1.x + 90, p1.y, false);
      const e2 = simP1.spawnEnemy('ink_spirit', p1.x + 230, p1.y, false);
      const e3 = simP1.spawnEnemy('ink_spirit', p1.x + 370, p1.y, false);
      // Boss is 100px below e3 (< 90 + PAPER_JUDGE_RADIUS) and > 140px from e2 so strictly splashed by Hop 3
      const boss1 = simP1.spawnBoss(PAPER_JUDGE_ID, p1.x + 370, p1.y + 100);
      const boss1StartHp = boss1.hp;
      for (const e of [e1, e2, e3]) e.hp = e.maxHp = 5000;

      simP1.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      expect(boss1.hp).toBe(boss1StartHp - expectedSplash);
      expect(boss1.slowTimer).toBeGreaterThan(2.9);
      expect(boss1.frozenTimer).toBeGreaterThan(0.3);
      expect(boss1.frozenTimer).toBeLessThanOrEqual(0.35);

      // 6b) Splash crossing Boss 50% HP locks Phase 2 cleanly with 0 frozenTimer / 0 slowTimer
      const simTrigP2 = makeBossSim('ft13-boss-splash-triggers-p2');
      const p2 = simTrigP2.getSnapshot().player;
      const t1 = simTrigP2.spawnEnemy('ink_spirit', p2.x + 90, p2.y, false);
      const t2 = simTrigP2.spawnEnemy('ink_spirit', p2.x + 230, p2.y, false);
      const t3 = simTrigP2.spawnEnemy('ink_spirit', p2.x + 370, p2.y, false);
      const boss2 = simTrigP2.spawnBoss(PAPER_JUDGE_ID, p2.x + 370, p2.y + 100);
      const phase2Floor = Math.ceil(boss2.maxHp * 0.5);
      boss2.hp = phase2Floor + 10;
      for (const e of [t1, t2, t3]) e.hp = e.maxHp = 5000;

      simTrigP2.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      expect(boss2.hp).toBe(phase2Floor);
      expect(boss2.bossPhase).toBe(2);
      expect(boss2.frozenTimer).toBe(0);
      expect(boss2.slowTimer).toBe(0);

      // 6c) Boss already in Phase 2 transition invulnerability takes 0 splash dmg, 0 status, 0 lifesteal
      const simInvuln = makeBossSim('ft13-boss-p2-invuln-splash');
      expect(woundPlayerCleanly(simInvuln, 400)).toBe(600);
      const p3 = simInvuln.getSnapshot().player;
      const i1 = simInvuln.spawnEnemy('ink_spirit', p3.x + 90, p3.y, false);
      const i2 = simInvuln.spawnEnemy('ink_spirit', p3.x + 230, p3.y, false);
      const i3 = simInvuln.spawnEnemy('ink_spirit', p3.x + 370, p3.y, false);
      const boss3 = simInvuln.spawnBoss(PAPER_JUDGE_ID, p3.x + 370, p3.y + 100);
      for (const e of [i1, i2, i3]) e.hp = e.maxHp = 5000;
      const bossRt = (
        simInvuln as unknown as { bossRuntime: { enemyId: number; phaseTransitionTimer: number } }
      ).bossRuntime;
      bossRt.enemyId = boss3.id;
      bossRt.phaseTransitionTimer = 0.8;
      const invulnHpBefore = boss3.hp;

      simInvuln.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const invulnDmg = getDirectSpellDamageEvents(simInvuln.events.drain());
      expect(invulnDmg.some((e) => e.enemyId === boss3.id)).toBe(false);
      expect(boss3.hp).toBe(invulnHpBefore);
      expect(boss3.frozenTimer).toBe(0);
      expect(boss3.slowTimer).toBe(0);
      // Lifesteal ONLY reflects the 3 primary chain hits (never phantom Boss splash damage)
      expect(simInvuln.getSnapshot().player.hp).toBe(600 + Math.round(expectedBase * 3 * rate));
      expect(PAPER_JUDGE_RADIUS).toBeGreaterThan(0);
    }

    // 7) Deterministic enemy.id splash ordering (lower id hit first even if further away) + empty-air VFX & ArenaRenderer
    {
      const simOrd = createFrostThunderStubSim('ft13-splash-id-order', {
        finalScore: 400,
        spellModifiers: { critChanceBonus: -10 },
      });
      const po = simOrd.getSnapshot().player;
      const oe1 = simOrd.spawnEnemy('ink_spirit', po.x + 90, po.y, false);
      const oe2 = simOrd.spawnEnemy('ink_spirit', po.x + 230, po.y, false);
      const oe3 = simOrd.spawnEnemy('ink_spirit', po.x + 370, po.y, false);
      const farFirst = simOrd.spawnEnemy('ink_spirit', po.x + 370, po.y + 90, false); // lower id, further
      const closeSecond = simOrd.spawnEnemy('ink_spirit', po.x + 370, po.y - 25, false); // higher id, closer
      for (const e of [oe1, oe2, oe3, farFirst, closeSecond]) e.hp = e.maxHp = 5000;

      simOrd.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const ordDmg = getDirectSpellDamageEvents(simOrd.events.drain());
      expect(ordDmg.map((e) => e.enemyId)).toEqual([
        oe1.id,
        oe2.id,
        oe3.id,
        farFirst.id,
        closeSecond.id,
      ]);

      // Empty-air cast (0 enemies)
      const simAir = createFrostThunderStubSim('ft13-empty-air', {
        finalScore: 400,
        spellModifiers: { aoeRadiusMult: 1.25 },
      });
      simAir.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const airSnap = simAir.getSnapshot();
      expect(airSnap.spellEffects).toHaveLength(1);
      expect(airSnap.spellEffects[0]!.fusionType).toBe('frost_thunder');
      expect(airSnap.spellEffects[0]!.radius).toBeCloseTo(90 * 1.25, 5);
      expect(airSnap.spellEffects[0]!.chainPoints).toHaveLength(2);
      expect(getDeferredFreezeBuf(simAir)).toHaveLength(0);

      const { scene } = createStubPhaserScene();
      const renderer = new ArenaRenderer(
        scene as unknown as import('phaser').Scene,
        DEFAULT_ARENA_CONFIG,
      );
      const airRadii: number[] = [];
      vi.spyOn(
        renderer as unknown as { drawFrostWeb: (...args: unknown[]) => void },
        'drawFrostWeb',
      ).mockImplementation((...args: unknown[]) => {
        airRadii.push(args[3] as number);
      });
      airSnap.spellEffects[0]!.timer = airSnap.spellEffects[0]!.duration * 0.5;
      renderer.render(airSnap, 0.016);
      expect(airRadii).toHaveLength(1);
      expect(Number.isFinite(airRadii[0])).toBe(true);
      expect(airRadii[0]).toBeCloseTo(90 * 1.25, 5);
    }
  });
});

// =========================================================================
// 14. Combat Feel & Hit Feedback: frost_thunder/ember_thunder 1:1 VFX radius,
//     two-tier hitstop priority, tactile enemy/boss hit-flash & squash-stretch,
//     viewport frustum culling, pooled calligraphic impact sparks, directional
//     camera kick, spell lifesteal heal popup, and layered impact audio
// =========================================================================

describe('Audit Regression 14: Combat feel, hit feedback, VFX 1:1 radius, hitstop tiers, frustum culling & impact audio', () => {
  it('draws frost_thunder and ember_thunder per-hop VFX at true single-eased 1:1 radius (no double time shrinkage)', () => {
    const { scene, graphicsList } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const fxGraphics = graphicsList.find((g) => g.depth === 15);
    expect(fxGraphics).toBeDefined();

    const sim = new CombatSim({ seed: 'feel14-vfx-scale', startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const px = baseSnap.player.x;
    const py = baseSnap.player.y;

    // 1) frost_thunder hop radius = 90 at t = 0.5 -> single easeOut = 1 - 0.5^2 = 0.75
    // Expected outer frost ring radius = 90 * (0.28 + 0.72 * 0.75) = 73.8px (buggy double-scale was 49.815px)
    const frostSnap = {
      ...baseSnap,
      spellEffects: [
        {
          id: 101,
          element: 'thunder' as const,
          fusionType: 'frost_thunder' as const,
          handType: 'pair' as const,
          finalChips: 80,
          finalMult: 4,
          finalScore: 320,
          x: px + 140,
          y: py,
          targetX: px + 140,
          targetY: py,
          radius: 90,
          timer: 0.25,
          duration: 0.5,
          chainPoints: [
            { x: px, y: py },
            { x: px + 140, y: py },
          ],
        },
      ],
    };
    renderer.render(frostSnap, 0.016);
    const frostCx = px + 140;
    const frostCy = py;
    const maxFrostCircle = Math.max(
      0,
      ...fxGraphics!.strokeCircles.map((c) => c.r),
      ...fxGraphics!.fillTriangles.map((tr) =>
        Math.max(
          Math.hypot(tr.x1 - frostCx, tr.y1 - frostCy),
          Math.hypot(tr.x2 - frostCx, tr.y2 - frostCy),
          Math.hypot(tr.x3 - frostCx, tr.y3 - frostCy),
        ),
      ),
    );
    expect(maxFrostCircle).toBeCloseTo(90 * (0.28 + 0.72 * 0.75), 2);

    // 2) ember_thunder hop radius = 110 at t = 0.5 -> single easeOut outer wash = 110 * 0.82 * 0.94 = 84.788px
    const emberSnap = {
      ...baseSnap,
      spellEffects: [
        {
          id: 102,
          element: 'ember' as const,
          fusionType: 'ember_thunder' as const,
          handType: 'pair' as const,
          finalChips: 80,
          finalMult: 4,
          finalScore: 320,
          x: px + 140,
          y: py,
          targetX: px + 140,
          targetY: py,
          radius: 110,
          timer: 0.25,
          duration: 0.5,
          chainPoints: [
            { x: px, y: py },
            { x: px + 140, y: py },
          ],
        },
      ],
    };
    renderer.render(emberSnap, 0.016);
    const emberCx = px + 140;
    const emberCy = py;
    const maxEmberCircle = Math.max(
      0,
      ...fxGraphics!.fillCircles.map((c) => c.r),
      ...fxGraphics!.fillTriangles.map((tr) =>
        Math.max(
          Math.hypot(tr.x1 - emberCx, tr.y1 - emberCy),
          Math.hypot(tr.x2 - emberCx, tr.y2 - emberCy),
          Math.hypot(tr.x3 - emberCx, tr.y3 - emberCy),
        ),
      ),
    );
    expect(maxEmberCircle).toBeGreaterThanOrEqual(84);
  });

  it('separates light crit/multi-kill hitstop from heavy fusion/elite hitstop so crits never steal fusion freeze frames', () => {
    const { scene } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );

    // 1) A weapon crit triggers light hitstop (<= 0.035s) and MUST NOT lock out a fusion cast 50ms later
    renderer.onSimEvents([
      {
        type: 'damage_dealt',
        tick: 1,
        enemyId: 1,
        x: 620,
        y: 500,
        amount: 45,
        crit: true,
        isSpell: false,
      },
    ]);
    // Consume the crit's light hitstop (~0.03s) + 0.05s live time (< heavy 0.45s cooldown)
    const afterCrit = renderer.consumeHitstop(0.08);
    expect(afterCrit).toBeGreaterThan(0.035);
    expect(afterCrit).toBeLessThan(0.065);

    // Now cast a frost_thunder fusion spell: heavy 0.055s hitstop MUST trigger cleanly!
    renderer.onSimEvents([
      {
        type: 'spell_cast',
        tick: 5,
        breakdown: makeBreakdown({
          primaryElement: 'thunder',
          fusionType: 'frost_thunder',
          finalScore: 320,
        }),
      },
    ]);
    expect(renderer.consumeHitstop(0.05)).toBe(0);
    expect(renderer.consumeHitstop(0.01)).toBeCloseTo(0.005, 5);

    // 2) Multi-kill burst (>= 3 non-elite kills in one batch) triggers light hitstop cleanly
    const { scene: s2 } = createStubPhaserScene();
    const r2 = new ArenaRenderer(
      s2 as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    r2.onSimEvents([
      { type: 'enemy_killed', tick: 10, enemyId: 11, kind: 'ink_spirit', x: 640, y: 500, elite: false },
      { type: 'enemy_killed', tick: 10, enemyId: 12, kind: 'ink_spirit', x: 660, y: 510, elite: false },
      { type: 'enemy_killed', tick: 10, enemyId: 13, kind: 'ink_spirit', x: 680, y: 490, elite: false },
    ]);
    expect(r2.consumeHitstop(0.02)).toBe(0);
  });

  it('shows crisp multi-frame white hit-flash & squash-stretch on direct hits (not Burn DoT) and frustum-culls off-screen enemies', () => {
    const { scene, graphicsList, images } = createStubPhaserScene(1280, 720);
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const hpBarGraphics = graphicsList.find((g) => g.depth === 11);
    const hazardGraphics = graphicsList.find((g) => g.depth === 5.5);
    expect(hpBarGraphics).toBeDefined();
    expect(hazardGraphics).toBeDefined();

    const sim = new CombatSim({ seed: 'feel14-flash-cull', startingWeapons: [] });
    const p = sim.getSnapshot().player;
    const directHitEnemy = sim.spawnEnemy('ink_spirit', p.x + 120, p.y, false);
    const burnDotEnemy = sim.spawnEnemy('ink_spirit', p.x - 120, p.y, false);
    const idleEnemy = sim.spawnEnemy('ink_spirit', p.x, p.y - 120, false);

    // Direct hit at frame 2-3 (hitFlashTimer = 0.075 < old 0.088 threshold!)
    directHitEnemy.hitFlashTimer = 0.075;
    // Burn DoT sets hitFlashTimer = 0.05 -> must NOT white-flash or direct-squash
    burnDotEnemy.hitFlashTimer = 0.05;
    burnDotEnemy.burnTimer = 2.0;
    idleEnemy.hitFlashTimer = 0;

    renderer.render(sim.getSnapshot(), 0.016);

    const enemySprites = (
      renderer as unknown as {
        enemySprites: Map<
          number,
          { scaleX: number; scaleY: number; tintFill: boolean; tint: number; clearTintCount: number }
        >;
      }
    ).enemySprites;

    const hitSpr = enemySprites.get(directHitEnemy.id)!;
    const dotSpr = enemySprites.get(burnDotEnemy.id)!;
    const idleSpr = enemySprites.get(idleEnemy.id)!;

    expect(hitSpr.tintFill).toBe(true);
    expect(hitSpr.tint).toBe(0xffffff);
    // Elastic squash-stretch: noticeably wider than tall during direct impact
    expect(hitSpr.scaleX / hitSpr.scaleY).toBeGreaterThan(1.12);

    // Burn DoT enemy must NOT receive white tintFill
    expect(dotSpr.tintFill).toBe(false);

    // Untinted idle enemy must NOT call redundant clearTint() on steady frames
    const clearsBefore = idleSpr.clearTintCount;
    renderer.render(sim.getSnapshot(), 0.016);
    expect(idleSpr.clearTintCount).toBe(clearsBefore);

    // Viewport frustum culling: 120 off-screen damaged burning elite enemies at (60, 60)
    const simCull = new CombatSim({ seed: 'feel14-cull-only', startingWeapons: [] });
    const { scene: cullScene, graphicsList: cullGraphics, images: cullImages } =
      createStubPhaserScene(1280, 720);
    const cullRenderer = new ArenaRenderer(
      cullScene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const cullHpG = cullGraphics.find((g) => g.depth === 11)!;
    const cullHazG = cullGraphics.find((g) => g.depth === 5.5)!;
    for (let i = 0; i < 120; i++) {
      const e = simCull.spawnEnemy('ink_spirit', 60 + (i % 5) * 4, 60 + Math.floor(i / 5) * 2, true);
      e.hp = Math.max(1, e.maxHp - 10);
      e.burnTimer = 3.0;
    }
    // Render 2 frames so camera bounds & scroll settle on center (1200, 900)
    cullRenderer.render(simCull.getSnapshot(), 0.016);
    cullRenderer.render(simCull.getSnapshot(), 0.016);
    expect(cullHpG.fillCircles.length).toBe(0);
    expect(cullHpG.fillRectCount).toBe(0);
    expect(cullHazG.strokeCircles.length).toBe(0);
    expect(cullImages.length).toBeGreaterThan(0);
    expect(images.length).toBeGreaterThan(0);

    // Boss (paper_judge) at hitFlashTimer = 0.075 also flashes white and applies tactile squash-stretch
    const simBoss = new CombatSim({ seed: 'feel14-boss-flash', night: PAPER_JUDGE_NIGHT, startingWeapons: [] });
    const bp = simBoss.getSnapshot().player;
    const boss = simBoss.spawnBoss(PAPER_JUDGE_ID, bp.x + 150, bp.y);
    boss.hitFlashTimer = 0.075;
    const { scene: bossScene } = createStubPhaserScene(1280, 720);
    const bossRenderer = new ArenaRenderer(
      bossScene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    bossRenderer.render(simBoss.getSnapshot(), 0.016);
    const bossBody = (
      bossRenderer as unknown as {
        bossBodySprite: {
          tintFill: boolean;
          isTinted: boolean;
          tint: number;
          scaleX: number;
          scaleY: number;
        };
      }
    ).bossBodySprite;
    expect(bossBody.tintFill).toBe(false);
    expect(bossBody.isTinted).toBe(true);
    expect(bossBody.tint).not.toBe(0xffffff);
    expect(bossBody.scaleX / bossBody.scaleY).toBeGreaterThan(1.04);
  });

  it('spawns pooled calligraphic impact sparks, respects zero-shake camera kick, and renders jade spell-heal popups', () => {
    const { scene, graphicsList, texts, mainCam } = createStubPhaserScene();
    const renderer = new ArenaRenderer(
      scene as unknown as import('phaser').Scene,
      DEFAULT_ARENA_CONFIG,
    );
    const fxGraphics = graphicsList.find((g) => g.depth === 15)!;
    const sim = new CombatSim({ seed: 'feel14-sparks-heal', startingWeapons: [] });
    const snap = sim.getSnapshot();
    const px = snap.player.x;
    const py = snap.player.y;

    // Render one clean baseline frame
    renderer.render(snap, 0.016);
    const baseLines = fxGraphics.lineBetweenCount;
    const baseRings = fxGraphics.strokePathCount;

    // Emit direct hit, crit, and enemy kill events
    renderer.onSimEvents([
      { type: 'damage_dealt', tick: 1, enemyId: 1, x: px + 100, y: py, amount: 24, crit: false, isSpell: false },
      { type: 'damage_dealt', tick: 1, enemyId: 2, x: px + 130, y: py - 20, amount: 96, crit: true, isSpell: true, element: 'frost' },
      { type: 'enemy_killed', tick: 1, enemyId: 2, kind: 'ink_spirit', x: px + 130, y: py - 20, elite: false },
    ]);
    renderer.render(snap, 0.016);

    // Calligraphic impact sparks must draw visible hit-slashes & fast-polygon rings on fxGraphics (zero 32-seg strokeCircle)
    expect(fxGraphics.lineBetweenCount).toBeGreaterThan(baseLines + 2);
    expect(fxGraphics.strokePathCount).toBeGreaterThan(baseRings);
    expect(fxGraphics.strokeCircles.length).toBe(0);

    // resetTransientVfx clears all pooled impact sparks cleanly
    renderer.resetTransientVfx(px, py);
    renderer.render(snap, 0.016);
    expect(fxGraphics.strokePathCount).toBe(baseRings);

    // Accessibility zero-shake: setShakeScale(0) suppresses both trauma AND directional camera kick
    renderer.setShakeScale(0);
    renderer.render(snap, 0.016);
    const scrollXZero = mainCam.scrollX;
    const scrollYZero = mainCam.scrollY;
    renderer.onSimEvents([
      {
        type: 'spell_cast',
        tick: 2,
        breakdown: makeBreakdown({ primaryElement: 'ember', fusionType: 'ember_frost', finalScore: 500 }),
      },
      { type: 'player_damaged', tick: 2, amount: 12, dodged: false, hpAfter: 88 },
    ]);
    renderer.render(snap, 0.016);
    expect(mainCam.scrollX).toBeCloseTo(scrollXZero, 5);
    expect(mainCam.scrollY).toBeCloseTo(scrollYZero, 5);

    // Spell lifesteal jade "+14" floating heal popup
    const healApi = renderer as unknown as {
      showPlayerHeal?: (x: number, y: number, amount: number) => void;
    };
    expect(typeof healApi.showPlayerHeal).toBe('function');
    healApi.showPlayerHeal!(px, py, 14);
    const healPopup = texts.find((t) => t.visible && t.text === '+14');
    expect(healPopup).toBeDefined();
    expect(healPopup!.style.color).toBe('#1B7A4A');
    expect(healPopup!.x).toBeGreaterThanOrEqual(px + 14);
  });

  it('wires ink_seal_pulse shockwave audio, elemental spell-impact audio, multi-kill resonance, and spell heal chime safely', () => {
    const audio = new SynthAudio();
    const typedAudio = audio as unknown as {
      playInkSealPulse?: () => void;
      playSpellImpact?: (element: ElementType, hitCount: number, crit: boolean) => void;
      playSpellHeal?: () => void;
      playEnemyKill: (killCount?: number) => void;
    };

    expect(typeof typedAudio.playInkSealPulse).toBe('function');
    expect(typeof typedAudio.playSpellImpact).toBe('function');
    expect(typeof typedAudio.playSpellHeal).toBe('function');

    const inkPulseSpy = vi.spyOn(typedAudio, 'playInkSealPulse' as never);
    const spellImpactSpy = vi.spyOn(typedAudio, 'playSpellImpact' as never);
    const killSpy = vi.spyOn(typedAudio, 'playEnemyKill');

    audio.handleShockwaves([
      { id: 77, kind: 'ink_seal_pulse', x: 500, y: 500, radius: 180, timer: 0.36, duration: 0.36 },
    ]);
    expect(inkPulseSpy).toHaveBeenCalledTimes(1);

    audio.handleEvents([
      {
        type: 'damage_dealt',
        tick: 1,
        enemyId: 1,
        x: 520,
        y: 500,
        amount: 60,
        crit: false,
        isSpell: true,
        element: 'frost',
      },
      { type: 'enemy_killed', tick: 1, enemyId: 1, kind: 'ink_spirit', x: 520, y: 500, elite: false },
      { type: 'enemy_killed', tick: 1, enemyId: 2, kind: 'ink_spirit', x: 540, y: 500, elite: false },
      { type: 'enemy_killed', tick: 1, enemyId: 3, kind: 'ink_spirit', x: 560, y: 500, elite: false },
    ]);
    expect(spellImpactSpy).toHaveBeenCalledTimes(1);
    expect(spellImpactSpy).toHaveBeenCalledWith('frost', 1, false);
    expect(killSpy).toHaveBeenCalledWith(3);

    expect(() => typedAudio.playSpellHeal!()).not.toThrow();
  });

  it('defers sub-1ms residual cast cooldowns safely and infers spell lifesteal without hpRegen or ink_seal_pulse false positives', () => {
    // 1) Cooldown dispatch decision: defer (0, 0.001], dispatch <= 0, drop > 0.001 or hidden hand
    expect(resolveCastDispatchAction(false, 0)).toBe('dispatch');
    expect(resolveCastDispatchAction(false, 0.0005)).toBe('defer');
    expect(resolveCastDispatchAction(false, 0.001)).toBe('defer');
    expect(resolveCastDispatchAction(false, 0.002)).toBe('drop');
    expect(resolveCastDispatchAction(true, 0)).toBe('drop');
    expect(resolveCastDispatchAction(true, 0.0005)).toBe('drop');

    // 2) Non-lifesteal ember spell + passive hpRegen (+1) -> MUST return 0 (no false positive!)
    expect(
      computeObservedSpellLifestealHeal(
        [
          { type: 'spell_cast', tick: 10, breakdown: makeBreakdown({ primaryElement: 'ember', fusionType: null }) },
          { type: 'damage_dealt', tick: 10, enemyId: 1, x: 100, y: 100, amount: 120, crit: false, isSpell: true, element: 'ember' },
        ],
        80,
        81,
        100,
      ),
    ).toBe(0);

    // 3) Empty-air shadow cast (0 hits) + passive hpRegen (+1) -> MUST return 0!
    expect(
      computeObservedSpellLifestealHeal(
        [{ type: 'spell_cast', tick: 12, breakdown: makeBreakdown({ primaryElement: 'shadow', fusionType: null }) }],
        80,
        81,
        100,
      ),
    ).toBe(0);

    // 4) ink_seal_pulse overflow damage during shadow cast + hpRegen (+1) -> MUST exclude pulse and return 0!
    expect(
      computeObservedSpellLifestealHeal(
        [
          { type: 'spell_cast', tick: 15, breakdown: makeBreakdown({ primaryElement: 'shadow', fusionType: null }) },
          { type: 'card_burned_out', tick: 15, card: makeCard('c-ink', 'ember', 5, 'ink_seal') },
          { type: 'damage_dealt', tick: 15, enemyId: 1, x: 100, y: 100, amount: 35, crit: false, isSpell: true, element: 'ember' },
        ],
        80,
        81,
        100,
      ),
    ).toBe(0);

    // 5) Real lifesteal (+4) + concurrent passive hpRegen (+1 = observed +5) -> capped at exact +4!
    expect(
      computeObservedSpellLifestealHeal(
        [
          {
            type: 'spell_cast',
            tick: 20,
            breakdown: makeBreakdown({
              primaryElement: 'frost',
              fusionType: null,
              spellModifiers: { lifestealBonus: 0.04 },
            }),
          },
          { type: 'damage_dealt', tick: 20, enemyId: 1, x: 100, y: 100, amount: 100, crit: false, isSpell: true, element: 'frost' },
        ],
        80,
        85,
        100,
      ),
    ).toBe(4);

    // 6) Real lifesteal (+8) with simultaneous player_damaged (-5 -> net +3 HP) -> recovers exact +8!
    expect(
      computeObservedSpellLifestealHeal(
        [
          { type: 'player_damaged', tick: 25, amount: 5, dodged: false, hpAfter: 75 },
          { type: 'spell_cast', tick: 25, breakdown: makeBreakdown({ primaryElement: 'shadow', fusionType: null }) },
          { type: 'damage_dealt', tick: 25, enemyId: 1, x: 100, y: 100, amount: 100, crit: false, isSpell: true, element: 'shadow' },
        ],
        80,
        83,
        100,
      ),
    ).toBe(8);

    // 7) Full HP (100/100) -> observedGain === 0 -> returns 0 (no misleading heal popup at full HP!)
    expect(
      computeObservedSpellLifestealHeal(
        [
          { type: 'spell_cast', tick: 30, breakdown: makeBreakdown({ primaryElement: 'shadow', fusionType: null }) },
          { type: 'damage_dealt', tick: 30, enemyId: 1, x: 100, y: 100, amount: 200, crit: false, isSpell: true, element: 'shadow' },
        ],
        100,
        100,
        100,
      ),
    ).toBe(0);

    // 8) 15% maxHp lifesteal cap respected even with huge damage
    expect(
      computeObservedSpellLifestealHeal(
        [
          { type: 'spell_cast', tick: 35, breakdown: makeBreakdown({ primaryElement: 'shadow', fusionType: null }) },
          { type: 'damage_dealt', tick: 35, enemyId: 1, x: 100, y: 100, amount: 5000, crit: false, isSpell: true, element: 'shadow' },
        ],
        50,
        66,
        100,
      ),
    ).toBe(15);
  });
});

// =========================================================================
// 15. SpatialHash 500-enemy perf threshold + bounds clamping, aoeRadiusMult cap & thunder retrigger whiff guard
// =========================================================================

describe('Audit Regression 15: SpatialHash threshold/clamping, aoeRadiusMult upper cap & thunder retrigger recentThunderChains guard', () => {
  it('keeps 30px inkstone golems & 25px elite shadow umbrellas in grid cells (only 56px Boss in largeItems) and completes 450_000px queryCircle in < 20ms', () => {
    const hash = new SpatialHash<SpatialItem>(96);
    const items: SpatialItem[] = [];

    // 100 inkstone golems (r=30)
    for (let i = 0; i < 100; i++) {
      items.push({
        id: i + 1,
        x: 100 + (i % 20) * 70,
        y: 120 + Math.floor(i / 20) * 180,
        radius: 30,
      });
    }
    // 30 elite shadow umbrellas (r=25)
    for (let i = 0; i < 30; i++) {
      items.push({
        id: 101 + i,
        x: 150 + (i % 10) * 130,
        y: 200 + Math.floor(i / 10) * 300,
        radius: 25,
      });
    }
    // 1 Boss (r=56)
    items.push({
      id: 999,
      x: 1200,
      y: 900,
      radius: PAPER_JUDGE_RADIUS,
    });

    for (const item of items) {
      hash.insert(item);
    }

    const largeItems = (hash as unknown as { largeItems: SpatialItem[] }).largeItems;
    const maxItemRadius = (hash as unknown as { maxItemRadius: number }).maxItemRadius;
    expect(largeItems).toHaveLength(1);
    expect(largeItems[0]?.id).toBe(999);
    expect(maxItemRadius).toBe(30);

    // Extreme radius query (450_000px) must clamp to occupied cell envelope / activeBuckets and return in < 20ms
    const out: SpatialItem[] = [];
    const t0 = performance.now();
    hash.queryCircle(1200, 900, 450_000, out, true);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(20);
    expect(out).toHaveLength(131);
    expect(new Set(out.map((it) => it.id)).size).toBe(131);

    // queryNearest with huge radius is also fast and exact (finds Boss at (1200, 900))
    const t1 = performance.now();
    const nearest = hash.queryNearest(1200, 900, 450_000, true);
    const nearestElapsedMs = performance.now() - t1;
    expect(nearestElapsedMs).toBeLessThan(20);
    expect(nearest?.id).toBe(999);

    // Non-overlapping query far outside occupied bounds returns empty cleanly
    expect(hash.queryCircle(-5000, -5000, 100, [], true)).toHaveLength(0);
  });

  it('caps external aoeRadiusMult (5000 & 1e308) to 6x in executeSpellLanding() for frost_thunder', () => {
    for (const extremeMult of [5000, 1e308]) {
      let cd = 0;
      const stubEngine: CardEnginePort = {
        getHand: () => [makeCard('f1', 'frost', 7), makeCard('t1', 'thunder', 7)],
        getDrawPileCount: () => 20,
        getDiscardPileCount: () => 0,
        getCastCooldownRemaining: () => cd,
        getDrawProgress: () => 0,
        tick: (dt) => {
          cd = Math.max(0, cd - dt);
          return {};
        },
        drawCards: () => ({ drawn: [], burnedOut: [] }),
        cast: (indices) => {
          if (cd > 0 || indices.length === 0) return null;
          cd = 1.0;
          return makeBreakdown({
            primaryElement: 'thunder',
            fusionType: 'frost_thunder',
            finalScore: 100,
            spellModifiers: { aoeRadiusMult: extremeMult },
          });
        },
      };

      const sim = new CombatSim({
        seed: `aoe-cap-${extremeMult}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0 },
        cardEngine: stubEngine,
      });
      const p = sim.getSnapshot().player;
      const dummy = sim.spawnEnemy('inkstone_golem', p.x + 80, p.y, false);
      dummy.hp = 5000;
      dummy.maxHp = 5000;

      const t0 = performance.now();
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(50);
      const effects = sim.getSnapshot().spellEffects;
      expect(effects).toHaveLength(1);
      expect(effects[0]!.radius).toBeLessThanOrEqual(90 * 6);
      expect(effects[0]!.radius).toBe(90 * 6);
    }
  });

  it('preserves recentThunderChains when retriggerCount=1 thunder chain wipes the board on trigger 1 and whiffs trigger 2', () => {
    let cd = 0;
    const stubEngine: CardEnginePort = {
      getHand: () => [makeCard('t1', 'thunder', 9), makeCard('t2', 'thunder', 9)],
      getDrawPileCount: () => 20,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => cd,
      getDrawProgress: () => 0,
      tick: (dt) => {
        cd = Math.max(0, cd - dt);
        return {};
      },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: (indices) => {
        if (cd > 0 || indices.length === 0) return null;
        cd = 1.0;
        return makeBreakdown({
          primaryElement: 'thunder',
          fusionType: null,
          finalScore: 600,
          retriggerCount: 1,
        });
      },
    };

    const sim = new CombatSim({
      seed: 'thunder-retrigger-whiff-guard',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 2.0 },
      cardEngine: stubEngine,
    });
    const p = sim.getSnapshot().player;
    for (let i = 0; i < 3; i++) {
      const e = sim.spawnEnemy('ink_spirit', p.x + 80 + i * 35, p.y, false);
      e.hp = 1;
      e.maxHp = 1;
    }

    // Trigger 1 chains all 3 enemies and kills them (hopsExecuted = 3);
    // Trigger 2 finds zero live enemies and whiffs (hopsExecuted = 0) -> MUST NOT zero out recentThunderChains!
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getSnapshot().enemies).toHaveLength(0);
    expect(sim.getSnapshot().killsThisNight).toBe(3);
    expect(sim.getSnapshot().spellEffects).toHaveLength(2);
    expect(sim.getRecentThunderChains()).toBe(3);

    // Wait for cooldown to clear, then cast thunder into a completely empty arena (0 live enemies):
    // a standalone empty-air thunder cast MUST reset recentThunderChains back to 0!
    for (let t = 0; t < 62; t++) {
      sim.step({ moveX: 0, moveY: 0, dash: false });
    }
    sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(sim.getRecentThunderChains()).toBe(0);
  });
});

// =========================================================================
// 16. Tier-5 Sect Keystones: 5-Ember / 5-Frost / 5-Thunder / 5-Shadow
// =========================================================================

describe('Audit Regression 16: Tier-5 sect keystones (5-Ember detonate, 5-Frost shatter, 5-Thunder bounce, 5-Shadow overcrit)', () => {
  function createKeystoneStubEngine(
    initialBreakdown: ScoreBreakdown,
    handCards?: Card[],
  ) {
    let cd = 0;
    let nextBreakdown = initialBreakdown;
    const hand = handCards ?? [
      makeCard('k1', initialBreakdown.primaryElement, 8),
      makeCard('k2', initialBreakdown.primaryElement, 8),
      makeCard('k3', 'frost', 7),
      makeCard('k4', 'thunder', 7),
      makeCard('k5', 'shadow', 7),
    ];
    const engine: CardEnginePort = {
      getHand: () => hand,
      getDrawPileCount: () => 20,
      getDiscardPileCount: () => 0,
      getCastCooldownRemaining: () => cd,
      getDrawProgress: () => 0,
      tick: (dt) => {
        cd = Math.max(0, cd - dt);
        return {};
      },
      drawCards: () => ({ drawn: [], burnedOut: [] }),
      cast: (indices) => {
        if (cd > 0 || indices.length === 0) return null;
        cd = 1.0;
        return nextBreakdown;
      },
    };
    return {
      engine,
      setBreakdown(bd: ScoreBreakdown) {
        nextBreakdown = bd;
      },
      resetCooldown() {
        cd = 0;
      },
    };
  }

  it('5-Ember (emberDetonateKeystone): detonates pre-existing burn on ember spells (+Boss 35% cap & lifesteal), triggers non-recursive death blast, clears mark on burn expiry, and hashes deterministically', () => {
    // 1) Immediate stack detonate: burnDps=40, burnTimer=2.5 -> bonus = 40 * 2.5 * 0.65 = 65; burnTimer=10 -> capped at 3.0s -> 78
    const runStackDetonate = (
      keystone: boolean,
      burnTimer: number,
      element: ElementType = 'ember',
      fusionType: ScoreBreakdown['fusionType'] = null,
      lifestealBonus = 0,
    ) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: element,
          fusionType,
          finalScore: 100,
          spellModifiers: {
            emberDetonateKeystone: keystone,
            critChanceBonus: -10,
            lifestealBonus,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-ember-det-${keystone}-${burnTimer}-${element}-${fusionType}`,
        startingWeapons: [],
        startingStats: { maxHp: 1000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      (sim as unknown as { player: { hp: number } }).player.hp = 500;
      const target = sim.spawnEnemy('inkstone_golem', p.x + 90, p.y, false);
      target.hp = 5000;
      target.maxHp = 5000;
      target.burnTimer = burnTimer;
      target.burnDps = 40;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const spellHits = evs.filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.enemyId === target.id && e.isDot !== true,
      );
      return {
        sim,
        target,
        spellHits,
        totalSpellDmg: spellHits.reduce((sum, e) => sum + e.amount, 0),
        hpAfter: sim.getSnapshot().player.hp,
      };
    };

    const offEmber = runStackDetonate(false, 2.5, 'ember', null, 0.2);
    const onEmber = runStackDetonate(true, 2.5, 'ember', null, 0.2);
    expect(onEmber.spellHits.length).toBe(offEmber.spellHits.length + 1);
    expect(onEmber.totalSpellDmg - offEmber.totalSpellDmg).toBe(65);
    // Detonate damage feeds into totalLifestealDamage -> heals +13 more HP at 20% lifesteal
    expect(onEmber.hpAfter - offEmber.hpAfter).toBe(13);

    // Burn duration cap at 3.0s: burnTimer=10.0 yields 40 * 3.0 * 0.65 = 78 (not 260)
    const onCapped = runStackDetonate(true, 10.0, 'ember', null, 0);
    expect(onCapped.totalSpellDmg - offEmber.totalSpellDmg).toBe(78);

    // Works across all 3 ember fusions (ember_frost, ember_thunder, ember_shadow)
    for (const fusion of ['ember_frost', 'ember_thunder', 'ember_shadow'] as const) {
      const fOff = runStackDetonate(false, 2.0, 'ember', fusion, 0);
      const fOn = runStackDetonate(true, 2.0, 'ember', fusion, 0);
      expect(fOn.totalSpellDmg - fOff.totalSpellDmg, fusion).toBe(Math.round(40 * 2.0 * 0.65));
    }

    // Non-ember spell (frost) MUST NOT trigger emberDetonateKeystone
    const frostOff = runStackDetonate(false, 2.5, 'frost', null, 0);
    const frostOn = runStackDetonate(true, 2.5, 'frost', null, 0);
    expect(frostOn.totalSpellDmg).toBe(frostOff.totalSpellDmg);

    // Burning Boss: stack detonate applies AND total single-cast Boss damage stays <= 35% maxHp
    const bossCap = Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC);
    const bossStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'ember',
        fusionType: null,
        finalScore: 50_000,
        spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10 },
      }),
    );
    const bossSim = new CombatSim({
      seed: 'k5-ember-boss-cap',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: bossStub.engine,
    });
    bossSim.events.drain();
    const bp = bossSim.getSnapshot().player;
    const boss = bossSim.spawnBoss(PAPER_JUDGE_ID, bp.x + 100, bp.y);
    boss.burnTimer = 3.0;
    boss.burnDps = 2000;
    bossSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(PAPER_JUDGE_MAX_HP - boss.hp).toBeLessThanOrEqual(bossCap);
    expect(boss.bossPhase).toBe(1);

    // 2) Death residual flame AoE + hard anti-recursion lock (no chain detonation!)
    // Layout: player at (800, 600), A at (890, 600) [anchorX=890, hp=10, dies to ember cast],
    // B at (990, 600) [dist from A = 100 <= 115 & <= 175 -> marked emberDetonateOnDeath, survives cast (~58 dmg) at ~12hp, KILLED by A's 90-dmg residual blast!],
    // C at (1095, 600) [dist from A = 205 > 175 + 16 (outside main cast & A's blast), dist from B = 105 <= 115 + 16 (inside B's radius if B recursively detonated!)].
    const chainStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'ember',
        fusionType: null,
        finalScore: 100, // baseDamage = 100 * 0.55 * 1.05 = 57.75 -> ~58 dmg
        spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10, aoeRadiusMult: 1.0 },
      }),
    );
    const chainSim = new CombatSim({
      seed: 'k5-ember-no-chain-recursion',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: chainStub.engine,
    });
    chainSim.events.drain();
    const cp = chainSim.getSnapshot().player;
    const enemyA = chainSim.spawnEnemy('ink_spirit', cp.x + 90, cp.y, false);
    enemyA.hp = 10;
    enemyA.maxHp = 200; // blast damage >= max(24, min(90, 220)) = 90!
    const enemyB = chainSim.spawnEnemy('ink_spirit', cp.x + 190, cp.y, false);
    enemyB.hp = 70; // survives ~58 main hit at ~12 HP (and gets marked!), then dies to A's 90-dmg residual blast!
    enemyB.maxHp = 200;
    const enemyC = chainSim.spawnEnemy('ink_spirit', cp.x + 295, cp.y, false);
    enemyC.hp = 300;
    enemyC.maxHp = 300;

    chainSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const chainSnap = chainSim.getSnapshot();
    const chainEvs = chainSim.events.drain();

    // Both A and B died on this tick (A from cast, B from A's residual blast), while C MUST take 0 damage!
    expect(chainSnap.killsThisRun).toBe(2);
    expect(enemyC.hp).toBe(300);
    expect(
      chainEvs.filter((e) => e.type === 'damage_dealt' && e.enemyId === enemyC.id),
    ).toHaveLength(0);
    // Exactly 2 ember spellEffects: 1 main cast + 1 residual blast from A (ZERO secondary blast from B!)
    const emberVfx = chainSnap.spellEffects.filter((fx) => fx.element === 'ember');
    expect(emberVfx).toHaveLength(2);
    expect(emberVfx.some((fx) => fx.radius === 115)).toBe(true);

    // 2b) Residual ember blast NEVER tags an unmarked surviving bystander with emberDetonateOnDeath
    const tagStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'ember',
        fusionType: null,
        finalScore: 40,
        spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10, aoeRadiusMult: 1.0 },
      }),
    );
    const tagSim = new CombatSim({
      seed: 'k5-ember-blast-no-retag',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: tagStub.engine,
    });
    tagSim.events.drain();
    const tp = tagSim.getSnapshot().player;
    const srcA = tagSim.spawnEnemy('ink_spirit', tp.x + 90, tp.y, false);
    srcA.hp = 300;
    srcA.maxHp = 300;
    // Mark srcA only
    tagSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    tagSim.events.drain();
    // Spawn unmarked victim B2 (within 115px of srcA, survives blast) & far bystander C2 (within 115px of B2)
    const victimB2 = tagSim.spawnEnemy('ink_spirit', srcA.x + 90, srcA.y, false);
    victimB2.hp = 500;
    victimB2.maxHp = 500;
    const farC2 = tagSim.spawnEnemy('ink_spirit', victimB2.x + 90, victimB2.y, false);
    farC2.hp = 500;
    farC2.maxHp = 500;
    // Kill marked srcA while burning -> blasts victimB2 (damages it, MUST NOT tag it!)
    srcA.hp = 0;
    tagSim.step(IDLE);
    expect(victimB2.hp).toBeLessThan(500);
    expect(farC2.hp).toBe(500);
    // Now kill victimB2 -> MUST NOT trigger any residual ember detonation onto farC2!
    victimB2.hp = 0;
    tagSim.step(IDLE);
    expect(farC2.hp).toBe(500);

    // 3) Burn expiry clears emberDetonateOnDeath mark & stateHash distinguishes marked vs unmarked
    const expStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'ember',
        fusionType: null,
        finalScore: 40,
        spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10 },
      }),
    );
    const expSim = new CombatSim({
      seed: 'k5-ember-burn-expiry',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: expStub.engine,
    });
    expSim.events.drain();
    const ep = expSim.getSnapshot().player;
    const carrier = expSim.spawnEnemy('inkstone_golem', ep.x + 90, ep.y, false);
    carrier.hp = 500;
    carrier.maxHp = 500;
    const bystander = expSim.spawnEnemy('inkstone_golem', ep.x + 150, ep.y, false);
    bystander.hp = 500;
    bystander.maxHp = 500;

    // Cast 5-Ember (marks carrier), shorten carrier.burnTimer so it expires cleanly on next tick
    expSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expSim.events.drain();
    carrier.burnTimer = 0.01;
    bystander.burnTimer = 0;
    expSim.step(IDLE);
    expect(carrier.burnTimer).toBe(0);
    expect(carrier.hp).toBeGreaterThan(0);

    // Now kill carrier after burn expired -> MUST NOT trigger residual ember blast on bystander!
    const bystanderHpBefore = bystander.hp;
    carrier.hp = 0;
    expSim.step(IDLE);
    expect(bystander.hp).toBe(bystanderHpBefore);

    // StateHash distinguishes marked vs unmarked enemies & reset() clears all marks
    const hashSimA = new CombatSim({
      seed: 'k5-ember-hash',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0 },
      cardEngine: createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          finalScore: 40,
          spellModifiers: { emberDetonateKeystone: false, critChanceBonus: -10 },
        }),
      ).engine,
    });
    const hashSimB = new CombatSim({
      seed: 'k5-ember-hash',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0 },
      cardEngine: createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          finalScore: 40,
          spellModifiers: { emberDetonateKeystone: true, critChanceBonus: -10 },
        }),
      ).engine,
    });
    const hpA = hashSimA.getSnapshot().player;
    const hpB = hashSimB.getSnapshot().player;
    const ea = hashSimA.spawnEnemy('inkstone_golem', hpA.x + 90, hpA.y, false);
    const eb = hashSimB.spawnEnemy('inkstone_golem', hpB.x + 90, hpB.y, false);
    ea.hp = 500;
    ea.maxHp = 500;
    eb.hp = 500;
    eb.maxHp = 500;
    hashSimA.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    hashSimB.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    // Identical damage/HP/burn (neither was pre-burning), ONLY difference is emberDetonateOnDeath mark!
    expect(ea.hp).toBe(eb.hp);
    expect(hashSimB.getStateHash()).not.toBe(hashSimA.getStateHash());

    hashSimB.reset('k5-ember-hash');
    hashSimA.reset('k5-ember-hash');
    expect(hashSimB.getStateHash()).toBe(hashSimA.getStateHash());
  });

  it('5-Frost (frostShatterKeystone): shatters pre-frozen targets into 0.45x splash + deferred 1.1s re-freeze, prevents recursion/same-cast self-shatter, and enforces Boss caps', () => {
    // 1) Main frost AoE (r=215) hits pre-frozen A at +170px.
    //    Unfrozen B at +270px (100px from A <= 125, outside 215+17=232 main AoE) takes 0.45x shatter splash + 1.1s re-freeze.
    //    Pre-frozen C at +270px, y+20 (also hit ONLY by A's shatter splash) MUST NOT recursively shatter onto D at +380px!
    const runFrostShatter = (keystone: boolean) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'frost',
          fusionType: null,
          finalScore: 200,
          spellModifiers: {
            frostShatterKeystone: keystone,
            critChanceBonus: -10,
            lifestealBonus: 0.2,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-frost-shatter-${keystone}`,
        startingWeapons: [],
        startingStats: { maxHp: 1000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      (sim as unknown as { player: { hp: number } }).player.hp = 500;
      const p = sim.getSnapshot().player;

      const enemyA = sim.spawnEnemy('ink_spirit', p.x + 170, p.y, false);
      enemyA.hp = 2000;
      enemyA.maxHp = 2000;
      enemyA.frozenTimer = 2.0;

      const enemyB = sim.spawnEnemy('ink_spirit', p.x + 275, p.y - 15, false);
      enemyB.hp = 2000;
      enemyB.maxHp = 2000;
      enemyB.frozenTimer = 0;

      const enemyC = sim.spawnEnemy('ink_spirit', p.x + 275, p.y + 15, false);
      enemyC.hp = 2000;
      enemyC.maxHp = 2000;
      enemyC.frozenTimer = 2.0;

      const enemyD = sim.spawnEnemy('ink_spirit', p.x + 380, p.y + 15, false);
      enemyD.hp = 2000;
      enemyD.maxHp = 2000;
      enemyD.frozenTimer = 0;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const dmgTo = (id: number) =>
        evs
          .filter(
            (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
              e.type === 'damage_dealt' && e.enemyId === id,
          )
          .reduce((sum, e) => sum + e.amount, 0);

      return {
        dmgA: dmgTo(enemyA.id),
        dmgB: dmgTo(enemyB.id),
        dmgC: dmgTo(enemyC.id),
        dmgD: dmgTo(enemyD.id),
        enemyB,
        enemyD,
        hpAfter: sim.getSnapshot().player.hp,
      };
    };

    const off = runFrostShatter(false);
    const on = runFrostShatter(true);

    expect(off.dmgA).toBeGreaterThan(0);
    expect(off.dmgB).toBe(0);
    expect(off.dmgC).toBe(0);
    expect(off.dmgD).toBe(0);

    // With 5-Frost ON: B and C take 0.45x of A's dealt damage; B is re-frozen ~1.1s; C does NOT recursively shatter onto D!
    expect(on.dmgA).toBe(off.dmgA);
    expect(on.dmgB).toBe(Math.max(1, Math.round(on.dmgA * 0.45)));
    expect(on.dmgC).toBe(Math.max(1, Math.round(on.dmgA * 0.45)));
    expect(on.dmgD).toBe(0);
    expect(on.enemyB.frozenTimer).toBeGreaterThan(1.0);
    expect(on.enemyB.frozenTimer).toBeLessThanOrEqual(1.1);
    expect(on.enemyD.frozenTimer).toBe(0);
    // Shatter splash damage feeds totalLifestealDamage -> heals player strictly more
    expect(on.hpAfter).toBeGreaterThan(off.hpAfter);

    // 2) Same-cast self-freeze prevention & once-per-cast cap under retriggerCount: 1
    const retriggerStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'frost',
        fusionType: null,
        finalScore: 200,
        retriggerCount: 1,
        spellModifiers: { frostShatterKeystone: true, critChanceBonus: -10 },
      }),
    );
    const rtSim = new CombatSim({
      seed: 'k5-frost-retrigger-guard',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: retriggerStub.engine,
    });
    rtSim.events.drain();
    const rp = rtSim.getSnapshot().player;
    // Unfrozen E at -170px, neighbor F at -275px -> Trigger 0 freezes E, Trigger 1 hits E -> MUST NOT shatter onto F!
    const unfrozenE = rtSim.spawnEnemy('ink_spirit', rp.x - 170, rp.y, false);
    unfrozenE.hp = 2000;
    unfrozenE.maxHp = 2000;
    unfrozenE.frozenTimer = 0;
    const neighborF = rtSim.spawnEnemy('ink_spirit', rp.x - 275, rp.y, false);
    neighborF.hp = 2000;
    neighborF.maxHp = 2000;

    // Pre-frozen G at +170px, neighbor H at +275px -> G shatters AT MOST ONCE across both triggers!
    const preFrozenG = rtSim.spawnEnemy('ink_spirit', rp.x + 170, rp.y, false);
    preFrozenG.hp = 2000;
    preFrozenG.maxHp = 2000;
    preFrozenG.frozenTimer = 2.0;
    const neighborH = rtSim.spawnEnemy('ink_spirit', rp.x + 275, rp.y, false);
    neighborH.hp = 2000;
    neighborH.maxHp = 2000;

    rtSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const rtEvs = rtSim.events.drain();
    const hitsOnF = rtEvs.filter(
      (e) => e.type === 'damage_dealt' && e.enemyId === neighborF.id,
    );
    const hitsOnH = rtEvs.filter(
      (e) => e.type === 'damage_dealt' && e.enemyId === neighborH.id,
    );
    expect(hitsOnF).toHaveLength(0);
    expect(neighborF.frozenTimer).toBe(0);
    expect(hitsOnH).toHaveLength(1);
    expect(neighborH.frozenTimer).toBeGreaterThan(1.0);

    // 3) Boss freeze cap (<= 0.35s) & Boss 35% single-cast damage guardrail when Boss is adjacent to multiple pre-frozen mobs
    const bossCap = Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC);
    const bossStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'frost',
        fusionType: null,
        finalScore: 50_000,
        spellModifiers: { frostShatterKeystone: true, critChanceBonus: -10 },
      }),
    );
    const bossSim = new CombatSim({
      seed: 'k5-frost-boss-guard',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: bossStub.engine,
    });
    bossSim.events.drain();
    const bp = bossSim.getSnapshot().player;
    const boss = bossSim.spawnBoss(PAPER_JUDGE_ID, bp.x + 150, bp.y);
    for (let k = 0; k < 3; k++) {
      const m = bossSim.spawnEnemy('inkstone_golem', bp.x + 110, bp.y + (k - 1) * 30, false);
      m.hp = 50_000;
      m.maxHp = 50_000;
      m.frozenTimer = 2.0;
    }
    bossSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(PAPER_JUDGE_MAX_HP - boss.hp).toBeLessThanOrEqual(bossCap);
    expect(boss.frozenTimer).toBeLessThanOrEqual(0.35);

    // 4) All 3 frost fusions (ember_frost, frost_thunder, frost_shadow) trigger shatter; non-frost (ember) does NOT
    for (const tc of [
      { el: 'ember' as ElementType, fusion: 'ember_frost' as const, shouldShatter: true },
      { el: 'thunder' as ElementType, fusion: 'frost_thunder' as const, shouldShatter: true },
      { el: 'shadow' as ElementType, fusion: 'frost_shadow' as const, shouldShatter: true },
      { el: 'ember' as ElementType, fusion: null, shouldShatter: false },
    ]) {
      const st = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: tc.el,
          fusionType: tc.fusion,
          finalScore: 150,
          spellModifiers: { frostShatterKeystone: true, critChanceBonus: -10 },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-frost-branch-${tc.el}-${tc.fusion}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: st.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const src = sim.spawnEnemy('ink_spirit', p.x + 160, p.y, false);
      src.hp = 2000;
      src.maxHp = 2000;
      src.frozenTimer = 2.0;
      // Place farB at +265px (105px from src -> inside 125px shatter, outside 215px/230px AoE/90px hopRadius!)
      // Wait: for ember_frost (anchor=src at +160, radius=230), place farB at +270 relative to src? No, ember_frost centers on anchor!
      // Instead check src.x + 100 for frost_shadow/frost_thunder, and for ember_frost verify shatter extra frost VFX!
      const farB = sim.spawnEnemy(
        'ink_spirit',
        tc.fusion === 'ember_frost' ? p.x + 260 : p.x + 270,
        p.y,
        false,
      );
      farB.hp = 2000;
      farB.maxHp = 2000;
      farB.frozenTimer = 0;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const snap = sim.getSnapshot();
      const shatterFrostVfx = snap.spellEffects.filter(
        (fx) => fx.element === 'frost' && fx.fusionType === null && fx.radius === 125,
      );
      if (tc.shouldShatter) {
        expect(shatterFrostVfx.length, `${tc.el}/${tc.fusion}`).toBeGreaterThanOrEqual(1);
        expect(farB.frozenTimer, `${tc.el}/${tc.fusion} freeze`).toBeGreaterThan(1.0);
      } else {
        expect(shatterFrostVfx.length, `${tc.el}/${tc.fusion}`).toBe(0);
        expect(farB.frozenTimer, `${tc.el}/${tc.fusion} freeze`).toBe(0);
      }
    }
  });

  it('5-Thunder (thunderBounceKeystone): ping-pongs across 2 foes, self-rebounces on lone Boss across all 4 thunder branches with 0.78x decay & chainCount cap, and enforces Boss 35% single-cast ceiling', () => {
    // 1) 2-enemy ping-pong with maxHops = 6 (3 base + 3 chainBonus)
    const pairStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        fusionType: null,
        finalScore: 200,
        spellModifiers: {
          thunderBounceKeystone: true,
          chainBonus: 3,
          critChanceBonus: -10,
        },
      }),
    );
    const pairSim = new CombatSim({
      seed: 'k5-thunder-pair-pingpong',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: pairStub.engine,
    });
    pairSim.events.drain();
    const pp = pairSim.getSnapshot().player;
    const foeA = pairSim.spawnEnemy('inkstone_golem', pp.x + 90, pp.y, false);
    foeA.hp = 5000;
    foeA.maxHp = 5000;
    const foeB = pairSim.spawnEnemy('inkstone_golem', pp.x + 190, pp.y, false);
    foeB.hp = 5000;
    foeB.maxHp = 5000;

    pairSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const pairEvs = pairSim.events.drain();
    const pairHits = pairEvs.filter(
      (e): e is Extract<SimEvent, { type: 'damage_dealt' }> => e.type === 'damage_dealt',
    );
    expect(pairHits).toHaveLength(6);
    expect(pairHits.map((h) => h.enemyId)).toEqual([
      foeA.id,
      foeB.id,
      foeA.id,
      foeB.id,
      foeA.id,
      foeB.id,
    ]);
    // 0.78x progressive bounce attenuation on rebound hops (hop 2 = 0.78x of hop 0, hop 3 = 0.78^2x)
    expect(pairHits[1]!.amount).toBe(pairHits[0]!.amount);
    expect(pairHits[2]!.amount).toBe(Math.max(1, Math.round(pairHits[0]!.amount * 0.78)));
    expect(pairHits[3]!.amount).toBe(Math.max(1, Math.round(pairHits[0]!.amount * 0.78 * 0.78)));
    expect(pairSim.getRecentThunderChains()).toBe(6);
    expect(pairSim.getSnapshot().spellEffects[0]!.chainPoints).toHaveLength(7);

    // 2) Lone Boss across ALL 4 thunder branches: moderate score bounces maxHops times with visible arc points
    for (const tc of [
      { el: 'thunder' as ElementType, fusion: null },
      { el: 'ember' as ElementType, fusion: 'ember_thunder' as const },
      { el: 'frost' as ElementType, fusion: 'frost_thunder' as const },
      { el: 'shadow' as ElementType, fusion: 'thunder_shadow' as const },
    ]) {
      const runLoneBoss = (bounce: boolean) => {
        const st = createKeystoneStubEngine(
          makeBreakdown({
            primaryElement: tc.el,
            fusionType: tc.fusion,
            finalScore: 400,
            spellModifiers: {
              thunderBounceKeystone: bounce,
              chainBonus: 3, // maxHops = 6
              critChanceBonus: -10,
            },
          }),
        );
        const sim = new CombatSim({
          seed: `k5-thunder-boss-${tc.fusion ?? tc.el}-${bounce}`,
          night: PAPER_JUDGE_NIGHT,
          startingWeapons: [],
          startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
          cardEngine: st.engine,
        });
        sim.events.drain();
        const p = sim.getSnapshot().player;
        const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x + 150, p.y);
        sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
        const evs = sim.events.drain();
        const bossHits = evs.filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.enemyId === boss.id && e.isDot !== true,
        );
        return {
          hits: bossHits.length,
          hpLost: PAPER_JUDGE_MAX_HP - boss.hp,
          chainPoints: sim.getSnapshot().spellEffects[0]!.chainPoints,
          recentChains: sim.getRecentThunderChains(),
        };
      };

      const bOff = runLoneBoss(false);
      const bOn = runLoneBoss(true);
      expect(bOff.hits, `${tc.fusion ?? tc.el} off`).toBe(1);
      expect(bOn.hits, `${tc.fusion ?? tc.el} on`).toBe(6);
      expect(bOn.hpLost, `${tc.fusion ?? tc.el} dmg`).toBeGreaterThan(bOff.hpLost * 2.5);
      expect(bOn.recentChains, `${tc.fusion ?? tc.el} chains`).toBe(6);
      expect(bOn.chainPoints, `${tc.fusion ?? tc.el} pts`).toHaveLength(7);
      // Every consecutive chain segment has dist >= 1px so renderer draws visible rebound arcs!
      for (let i = 0; i < bOn.chainPoints.length - 1; i++) {
        const a = bOn.chainPoints[i]!;
        const b = bOn.chainPoints[i + 1]!;
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(1);
      }
    }

    // 3) Extreme burst on lone Boss (Phase 1 full HP AND Phase 2 6750 HP): strictly <= 35% maxHp per single cast!
    const bossCap = Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC);
    const nukeStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        fusionType: null,
        finalScore: 50_000,
        retriggerCount: 1,
        spellModifiers: {
          thunderBounceKeystone: true,
          chainBonus: 5, // 8 hops x 2 triggers = 16 strikes attempted!
          critChanceBonus: -10,
        },
      }),
    );
    const nukeSim = new CombatSim({
      seed: 'k5-thunder-boss-35pct-guard',
      night: PAPER_JUDGE_NIGHT,
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
      cardEngine: nukeStub.engine,
    });
    nukeSim.events.drain();
    const np = nukeSim.getSnapshot().player;
    const boss = nukeSim.spawnBoss(PAPER_JUDGE_ID, np.x + 140, np.y);

    // Phase 1 cast: cannot exceed 4725 damage or trigger Phase 2 in 1 cast
    nukeSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(PAPER_JUDGE_MAX_HP - boss.hp).toBe(bossCap);
    expect(boss.bossPhase).toBe(1);

    // Simulate Phase 2 at 6750 HP: another huge 8-hop bounce cast CANNOT one-shot Boss!
    boss.bossPhase = 2;
    boss.bossPhaseLockUsed = true;
    boss.hp = 6750;
    nukeStub.resetCooldown();
    nukeSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(6750 - boss.hp).toBe(bossCap);
    expect(boss.hp).toBe(6750 - bossCap);

    // 4) Fragile lone enemy dies on Hop 0 -> breaks cleanly at 1 hop (never strikes dead target!)
    const fragileStub = createKeystoneStubEngine(
      makeBreakdown({
        primaryElement: 'thunder',
        finalScore: 500,
        spellModifiers: { thunderBounceKeystone: true, chainBonus: 5, critChanceBonus: -10 },
      }),
    );
    const fragileSim = new CombatSim({
      seed: 'k5-thunder-dead-break',
      startingWeapons: [],
      startingStats: { maxHp: 5000, critChance: 0 },
      cardEngine: fragileStub.engine,
    });
    fragileSim.events.drain();
    const fp = fragileSim.getSnapshot().player;
    const bug = fragileSim.spawnEnemy('ink_spirit', fp.x + 100, fp.y, false);
    bug.hp = 1;
    bug.maxHp = 1;
    fragileSim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    const bugHits = fragileSim.events
      .drain()
      .filter((e) => e.type === 'damage_dealt' && e.enemyId === bug.id);
    expect(bugHits).toHaveLength(1);
    expect(fragileSim.getRecentThunderChains()).toBe(1);
  });

  it('5-Shadow (shadowOvercritKeystone): converts raw crit overflow >1.0 at 1:1.5 into extra crit mult before clamping, caps overflow at 1.0 (3.25x max), and guards NaN/Infinity', () => {
    const runCritCast = (opts: {
      element: ElementType;
      fusion: ScoreBreakdown['fusionType'];
      statCrit: number;
      critBonus: number;
      keystone: boolean;
    }) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: opts.element,
          fusionType: opts.fusion,
          finalScore: 200,
          spellModifiers: {
            shadowOvercritKeystone: opts.keystone,
            critChanceBonus: opts.critBonus,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-shadow-${opts.element}-${opts.fusion}-${opts.statCrit}-${opts.critBonus}-${opts.keystone}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: opts.statCrit, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const golem = sim.spawnEnemy('inkstone_golem', p.x + 90, p.y, false);
      golem.hp = 5000;
      golem.maxHp = 5000;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const hit = evs.find(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.enemyId === golem.id && e.isDot !== true,
      );
      return { hit, golemHp: golem.hp };
    };

    // 1) All 4 shadow branches (+0.25 built-in, +0.30 for thunder_shadow): rawCrit = 1.40 -> overflow = 0.40 -> mult = 1.75 + 0.60 = 2.35
    const branches: Array<{ el: ElementType; fusion: ScoreBreakdown['fusionType']; builtin: number }> = [
      { el: 'shadow', fusion: null, builtin: 0.25 },
      { el: 'ember', fusion: 'ember_shadow', builtin: 0.25 },
      { el: 'frost', fusion: 'frost_shadow', builtin: 0.25 },
      { el: 'thunder', fusion: 'thunder_shadow', builtin: 0.3 },
      { el: 'ember', fusion: null, builtin: 0 },
    ];

    for (const br of branches) {
      const statCrit = 0.6;
      const critBonus = 1.4 - statCrit - br.builtin; // Exact rawCritChance = 1.40
      const baseCrit = runCritCast({
        element: br.el,
        fusion: br.fusion,
        statCrit,
        critBonus,
        keystone: false,
      });
      const overCrit = runCritCast({
        element: br.el,
        fusion: br.fusion,
        statCrit,
        critBonus,
        keystone: true,
      });

      expect(baseCrit.hit?.crit, `${br.fusion ?? br.el} base crit`).toBe(true);
      expect(overCrit.hit?.crit, `${br.fusion ?? br.el} over crit`).toBe(true);
      expect(overCrit.hit!.amount / baseCrit.hit!.amount, `${br.fusion ?? br.el} ratio`).toBeCloseTo(
        (1.75 + 0.4 * 1.5) / 1.75,
        2,
      );
    }

    // 2) Overflow hard cap at 1.0 (§18.1 guardrail: rawCrit = 3.0 & 5.0 yield identical damage to rawCrit = 2.0 -> mult = 1.75 + 1.5 = 3.25)
    const base100 = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.75,
      critBonus: 0,
      keystone: false,
    });
    const atCap2 = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.75,
      critBonus: 1.0, // raw = 2.0 -> overflow = 1.0 -> mult = 3.25
      keystone: true,
    });
    const aboveCap3 = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.75,
      critBonus: 2.0, // raw = 3.0 -> capped at overflow = 1.0
      keystone: true,
    });
    const aboveCap5 = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.75,
      critBonus: 4.0, // raw = 5.0 -> capped at overflow = 1.0
      keystone: true,
    });
    expect(aboveCap3.hit!.amount).toBe(atCap2.hit!.amount);
    expect(aboveCap5.hit!.amount).toBe(atCap2.hit!.amount);
    expect(atCap2.hit!.amount / base100.hit!.amount).toBeCloseTo(
      (1.75 + 1.0 * 1.5) / 1.75,
      2,
    );

    // 3) rawCrit <= 1.0 with keystone ON behaves identically to keystone OFF
    const subOff = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.5,
      critBonus: 0.25, // raw = 1.0
      keystone: false,
    });
    const subOn = runCritCast({
      element: 'shadow',
      fusion: null,
      statCrit: 0.5,
      critBonus: 0.25, // raw = 1.0
      keystone: true,
    });
    expect(subOn.hit!.amount).toBe(subOff.hit!.amount);

    // 4) NaN / Infinity / -Infinity sanitization (zero NaN/Infinity damage or HP poisoning!)
    for (const poison of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const resBonus = runCritCast({
        element: 'shadow',
        fusion: null,
        statCrit: 0.5,
        critBonus: poison,
        keystone: true,
      });
      expect(Number.isFinite(resBonus.hit!.amount)).toBe(true);
      expect(Number.isFinite(resBonus.golemHp)).toBe(true);
      expect(resBonus.hit!.crit).toBe(false);

      const resStat = runCritCast({
        element: 'shadow',
        fusion: null,
        statCrit: poison,
        critBonus: 0.5,
        keystone: true,
      });
      expect(Number.isFinite(resStat.hit!.amount)).toBe(true);
      expect(Number.isFinite(resStat.golemHp)).toBe(true);
      expect(resStat.hit!.crit).toBe(false);
    }
  });

  it('preserves zero RNG/stateHash drift when all 4 keystones are undefined/false and stays 100% deterministic across replay & reset() when enabled', () => {
    // 1) Baseline invariance: undefined keystones === explicit false keystones (bit-identical hash, RNG & events)
    const runBaseline = (explicitFalse: boolean) => {
      const mods: SpellModifiers = explicitFalse
        ? {
            aoeRadiusMult: 1.0,
            emberDetonateKeystone: false,
            frostShatterKeystone: false,
            thunderBounceKeystone: false,
            shadowOvercritKeystone: false,
          }
        : { aoeRadiusMult: 1.0 };

      const casts: ScoreBreakdown[] = [
        makeBreakdown({ primaryElement: 'ember', fusionType: null, finalScore: 90, spellModifiers: mods }),
        makeBreakdown({ primaryElement: 'frost', fusionType: null, finalScore: 90, spellModifiers: mods }),
        makeBreakdown({ primaryElement: 'thunder', fusionType: null, finalScore: 90, spellModifiers: mods }),
        makeBreakdown({ primaryElement: 'shadow', fusionType: null, finalScore: 90, spellModifiers: mods }),
      ];
      let idx = 0;
      const stub = createKeystoneStubEngine(casts[0]!);
      const sim = new CombatSim({
        seed: 'k5-baseline-zero-drift',
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0.25, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      const events: SimEvent[] = [...sim.events.drain()];
      const p = sim.getSnapshot().player;
      for (let k = 0; k < 4; k++) {
        const e = sim.spawnEnemy('inkstone_golem', p.x + 80 + k * 25, p.y + (k % 2 === 0 ? 20 : -20), false);
        e.hp = 1200;
        e.maxHp = 1200;
      }
      for (let t = 0; t < 240; t++) {
        const doCast = t % 65 === 5 && idx < casts.length;
        if (doCast) {
          stub.setBreakdown(casts[idx++]!);
        }
        sim.step({
          moveX: t < 120 ? 0.2 : -0.2,
          moveY: 0,
          dash: false,
          ...(doCast ? { castIndices: [0, 1] } : {}),
        });
        events.push(...sim.events.drain());
      }
      return { hash: sim.getStateHash(), rng: sim.rng.getState(), events };
    };

    const baseUndef = runBaseline(false);
    const baseFalse = runBaseline(true);
    expect(baseFalse.hash).toBe(baseUndef.hash);
    expect(baseFalse.rng).toBe(baseUndef.rng);
    // All combat/damage/kill/draw events match bit-for-bit (excluding raw spellModifiers echo on spell_cast)
    expect(baseFalse.events.filter((e) => e.type !== 'spell_cast')).toEqual(
      baseUndef.events.filter((e) => e.type !== 'spell_cast'),
    );

    // 2) Full 4-keystone determinism across independent instances AND sim.reset()
    const allKeystones: SpellModifiers = {
      emberDetonateKeystone: true,
      frostShatterKeystone: true,
      thunderBounceKeystone: true,
      shadowOvercritKeystone: true,
      chainBonus: 3,
      critChanceBonus: 1.2,
      aoeRadiusMult: 1.2,
    };
    const buildAllKeystoneRun = () => {
      const casts: ScoreBreakdown[] = [
        makeBreakdown({ primaryElement: 'ember', fusionType: 'ember_frost', finalScore: 160, spellModifiers: allKeystones }),
        makeBreakdown({ primaryElement: 'frost', fusionType: 'frost_thunder', finalScore: 160, spellModifiers: allKeystones }),
        makeBreakdown({ primaryElement: 'thunder', fusionType: 'thunder_shadow', finalScore: 160, spellModifiers: allKeystones }),
        makeBreakdown({ primaryElement: 'ember', fusionType: 'ember_shadow', finalScore: 160, spellModifiers: allKeystones }),
      ];
      let castIdx = 0;
      const stub = createKeystoneStubEngine(casts[0]!);
      const sim = new CombatSim({
        seed: 'k5-all-determinism',
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0.4, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      const runSequence = () => {
        castIdx = 0;
        stub.resetCooldown();
        const evs: SimEvent[] = [...sim.events.drain()];
        const p = sim.getSnapshot().player;
        for (let k = 0; k < 5; k++) {
          const e = sim.spawnEnemy('ink_spirit', p.x + 80 + k * 30, p.y + (k % 2 === 0 ? 15 : -15), false);
          e.hp = k === 0 ? 40 : 1200;
          e.maxHp = 1200;
          if (k === 1) e.frozenTimer = 2.0;
          if (k === 2) {
            e.burnTimer = 2.5;
            e.burnDps = 35;
          }
        }
        for (let t = 0; t < 260; t++) {
          const doCast = t % 65 === 5 && castIdx < casts.length;
          if (doCast) {
            stub.setBreakdown(casts[castIdx++]!);
          }
          sim.step({
            moveX: 0,
            moveY: 0,
            dash: false,
            ...(doCast ? { castIndices: [0, 1] } : {}),
          });
          evs.push(...sim.events.drain());
        }
        return { hash: sim.getStateHash(), rng: sim.rng.getState(), evs };
      };
      return { sim, runSequence };
    };

    const runA = buildAllKeystoneRun();
    const runB = buildAllKeystoneRun();
    const resA = runA.runSequence();
    const resB = runB.runSequence();
    expect(resA.hash).toBe(resB.hash);
    expect(resA.rng).toBe(resB.rng);
    expect(resA.evs).toEqual(resB.evs);

    // Reset simA and re-run -> MUST match bit-for-bit!
    runA.sim.reset('k5-all-determinism');
    const resReset = runA.runSequence();
    expect(resReset.hash).toBe(resA.hash);
    expect(resReset.rng).toBe(resA.rng);
    expect(resReset.evs).toEqual(resA.evs);
  });

  it('P1-1: shares a single per-tick 35% Boss damage budget across spell cast + same-tick 5-Ember death detonations (never one-shots Phase 2 Paper Judge)', () => {
    const bossCap = Math.floor(PAPER_JUDGE_MAX_HP * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC);
    expect(bossCap).toBe(4725);

    const runBossCrowdNuke = (phase2Start: boolean) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          fusionType: null,
          finalScore: 50_000,
          spellModifiers: {
            emberDetonateKeystone: true,
            critChanceBonus: -10,
            aoeRadiusMult: 1.0,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-p1-boss-crowd-${phase2Start}`,
        night: PAPER_JUDGE_NIGHT,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const boss = sim.spawnBoss(PAPER_JUDGE_ID, p.x + 110, p.y);
      if (phase2Start) {
        boss.bossPhase = 2;
        boss.bossPhaseLockUsed = true;
        boss.hp = 6750;
      }
      const startHp = boss.hp;

      // Spawn 12 killable mobs tightly around the Boss (each has 220 blast damage -> 2640 total extra if uncapped!)
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2;
        const m = sim.spawnEnemy(
          'ink_spirit',
          boss.x + Math.cos(angle) * 55,
          boss.y + Math.sin(angle) * 55,
          false,
        );
        m.hp = 10;
        m.maxHp = 600; // 0.45 * 600 = 270 -> clamped at 220 per blast
      }

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const snap = sim.getSnapshot();
      return { sim, stub, boss, startHp, hpLost: startHp - boss.hp, snap };
    };

    // 1) Phase 1 full HP (13500) + 12 exploding mobs: total drop in same tick <= 4725 and stays Phase 1!
    const p1 = runBossCrowdNuke(false);
    expect(p1.snap.killsThisRun).toBe(12);
    expect(p1.hpLost).toBeLessThanOrEqual(bossCap);
    expect(p1.boss.hp).toBe(PAPER_JUDGE_MAX_HP - bossCap);
    expect(p1.boss.bossPhase).toBe(1);

    // 2) Phase 2 (6750 HP) + 12 exploding mobs: total drop <= 4725 (2025 HP left) — MUST NEVER one-shot Boss!
    const p2 = runBossCrowdNuke(true);
    expect(p2.snap.killsThisRun).toBe(12);
    expect(p2.hpLost).toBeLessThanOrEqual(bossCap);
    expect(p2.boss.hp).toBe(6750 - bossCap);
    expect(p2.snap.boss).not.toBeNull();

    // 3) Next tick resets the per-tick Boss spell budget cleanly so subsequent cast deals normal damage
    p2.stub.resetCooldown();
    p2.sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
    expect(p2.boss.hp).toBe(0);
  });

  it('P1-2: snapshots pre-cast burn for 5-Ember so unburned foes never self-detonate same cast and pre-burning foes detonate at most once per cast', () => {
    // 1) Unburned pack hit by ember_thunder (3 hops + splash): ZERO self-ignite stack detonate in same cast
    const runUnburnedEmberThunder = (keystone: boolean) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          fusionType: 'ember_thunder',
          finalScore: 120,
          spellModifiers: {
            emberDetonateKeystone: keystone,
            critChanceBonus: -10,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-p1-ember-thunder-unburned-${keystone}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      for (let i = 0; i < 3; i++) {
        const g = sim.spawnEnemy('inkstone_golem', p.x + 80 + i * 35, p.y, false);
        g.hp = 5000;
        g.maxHp = 5000;
        g.burnTimer = 0;
        g.burnDps = 0;
      }
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const hits = sim.events
        .drain()
        .filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.isDot !== true,
        );
      return {
        hitCount: hits.length,
        totalDmg: hits.reduce((sum, h) => sum + h.amount, 0),
      };
    };

    const etOff = runUnburnedEmberThunder(false);
    const etOn = runUnburnedEmberThunder(true);
    expect(etOn.hitCount).toBe(etOff.hitCount);
    expect(etOn.totalDmg).toBe(etOff.totalDmg);

    // 2) Unburned foe hit by ember with retriggerCount: 1 -> ZERO self-ignite detonate on Trigger 1
    const runRetriggerEmber = (keystone: boolean, preBurnTimer: number) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          fusionType: null,
          finalScore: 120,
          retriggerCount: 1,
          spellModifiers: {
            emberDetonateKeystone: keystone,
            critChanceBonus: -10,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-p1-ember-retrigger-${keystone}-${preBurnTimer}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      const g = sim.spawnEnemy('inkstone_golem', p.x + 90, p.y, false);
      g.hp = 5000;
      g.maxHp = 5000;
      g.burnTimer = preBurnTimer;
      g.burnDps = preBurnTimer > 0 ? 40 : 0;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const hits = sim.events
        .drain()
        .filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.enemyId === g.id && e.isDot !== true,
        );
      return {
        hitCount: hits.length,
        totalDmg: hits.reduce((sum, h) => sum + h.amount, 0),
      };
    };

    const rtUnburnedOff = runRetriggerEmber(false, 0);
    const rtUnburnedOn = runRetriggerEmber(true, 0);
    expect(rtUnburnedOn.hitCount).toBe(rtUnburnedOff.hitCount);
    expect(rtUnburnedOn.totalDmg).toBe(rtUnburnedOff.totalDmg);

    // 3) Pre-burning foe hit by retriggerCount: 1 -> detonates EXACTLY ONCE (+65 dmg, +1 hit)
    const rtBurnedOff = runRetriggerEmber(false, 2.5);
    const rtBurnedOn = runRetriggerEmber(true, 2.5);
    expect(rtBurnedOn.hitCount - rtBurnedOff.hitCount).toBe(1);
    expect(rtBurnedOn.totalDmg - rtBurnedOff.totalDmg).toBe(Math.round(40 * 2.5 * 0.65));

    // 4) Two pre-burning clustered foes hit by 5-hop bouncing ember_thunder -> EACH detonates AT MOST ONCE (+2 hits, +104 dmg)
    const runPreBurnedEmberThunder = (keystone: boolean) => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          fusionType: 'ember_thunder',
          finalScore: 100,
          spellModifiers: {
            emberDetonateKeystone: keystone,
            thunderBounceKeystone: true,
            chainBonus: 2, // 5 hops bouncing back and forth across the 2 golems!
            critChanceBonus: -10,
          },
        }),
      );
      const sim = new CombatSim({
        seed: `k5-p1-ember-thunder-dedup-${keystone}`,
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      for (let i = 0; i < 2; i++) {
        const g = sim.spawnEnemy('inkstone_golem', p.x + 85 + i * 40, p.y, false);
        g.hp = 5000;
        g.maxHp = 5000;
        g.burnTimer = 2.0;
        g.burnDps = 40;
      }
      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const hits = sim.events
        .drain()
        .filter(
          (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
            e.type === 'damage_dealt' && e.isDot !== true,
        );
      return {
        hitCount: hits.length,
        totalDmg: hits.reduce((sum, h) => sum + h.amount, 0),
      };
    };

    const dedupOff = runPreBurnedEmberThunder(false);
    const dedupOn = runPreBurnedEmberThunder(true);
    expect(dedupOn.hitCount - dedupOff.hitCount).toBe(2);
    expect(dedupOn.totalDmg - dedupOff.totalDmg).toBe(2 * Math.round(40 * 2.0 * 0.65));
  });

  it('P1-3: caps secondary keystone spellEffects at <= 8 per burst for both 20-mob 5-Frost shatter and 20-mob 5-Ember death blast while preserving 100% full damage & freeze', () => {
    // 1) 20 pre-frozen mobs shatter simultaneously -> ALL 20 shatter hits + 1.1s re-freeze apply, secondary VFX strictly <= 8!
    const runFrostSwarm = () => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'frost',
          fusionType: null,
          finalScore: 100,
          spellModifiers: {
            frostShatterKeystone: true,
            critChanceBonus: -10,
            aoeRadiusMult: 1.0,
          },
        }),
      );
      const sim = new CombatSim({
        seed: 'k5-p1-frost-vfx-cap-20',
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      for (let i = 0; i < 20; i++) {
        const m = sim.spawnEnemy(
          'ink_spirit',
          p.x + 150 + (i % 5) * 4,
          p.y + (Math.floor(i / 5) - 2) * 4,
          false,
        );
        m.hp = 2000;
        m.maxHp = 2000;
        m.frozenTimer = 2.0;
      }
      // Tank bystander outside player's 215 + 30 = 245px main frost AoE, inside all 20 mobs' 125 + 30 = 155px shatter radius!
      const tank = sim.spawnEnemy('inkstone_golem', p.x + 260, p.y, false);
      tank.hp = 50_000;
      tank.maxHp = 50_000;
      tank.frozenTimer = 0;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const tankHits = evs.filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.enemyId === tank.id,
      );
      const secondaryFrostVfx = sim
        .getSnapshot()
        .spellEffects.filter((fx) => fx.element === 'frost' && fx.radius === 125);
      return {
        tankHitCount: tankHits.length,
        tankFrozenTimer: tank.frozenTimer,
        secondaryVfxCount: secondaryFrostVfx.length,
        secondaryVfxCoords: secondaryFrostVfx.map((fx) => ({ id: fx.id, x: fx.x, y: fx.y })),
        hash: sim.getStateHash(),
      };
    };

    const frostA = runFrostSwarm();
    const frostB = runFrostSwarm();
    expect(frostA.tankHitCount).toBe(20);
    expect(frostA.tankFrozenTimer).toBeGreaterThan(1.0);
    expect(frostA.secondaryVfxCount).toBeGreaterThan(0);
    expect(frostA.secondaryVfxCount).toBeLessThanOrEqual(8);
    expect(frostA.secondaryVfxCount).toBe(8);
    expect(frostB.hash).toBe(frostA.hash);
    expect(frostB.secondaryVfxCoords).toEqual(frostA.secondaryVfxCoords);

    // 2) 20 marked mobs die simultaneously in same tick -> ALL 20 residual blasts deal full damage, secondary VFX strictly <= 8!
    const runEmberSwarm = () => {
      const stub = createKeystoneStubEngine(
        makeBreakdown({
          primaryElement: 'ember',
          fusionType: null,
          finalScore: 100,
          spellModifiers: {
            emberDetonateKeystone: true,
            critChanceBonus: -10,
            aoeRadiusMult: 1.0,
          },
        }),
      );
      const sim = new CombatSim({
        seed: 'k5-p1-ember-vfx-cap-20',
        startingWeapons: [],
        startingStats: { maxHp: 5000, critChance: 0, damagePct: 1.0 },
        cardEngine: stub.engine,
      });
      sim.events.drain();
      const p = sim.getSnapshot().player;
      for (let i = 0; i < 20; i++) {
        const m = sim.spawnEnemy(
          'ink_spirit',
          p.x + 90 + (i % 5) * 4,
          p.y + (Math.floor(i / 5) - 2) * 4,
          false,
        );
        m.hp = 10;
        m.maxHp = 200; // Each residual blast deals 90 dmg
      }
      // Tank bystander within 115 + 30 = 145px of all 20 dying mobs (also hit once by main ember cast)
      const tank = sim.spawnEnemy('inkstone_golem', p.x + 195, p.y, false);
      tank.hp = 50_000;
      tank.maxHp = 50_000;

      sim.step({ moveX: 0, moveY: 0, dash: false, castIndices: [0, 1] });
      const evs = sim.events.drain();
      const tankHits = evs.filter(
        (e): e is Extract<SimEvent, { type: 'damage_dealt' }> =>
          e.type === 'damage_dealt' && e.enemyId === tank.id && e.isDot !== true,
      );
      const residualHits = tankHits.filter((h) => h.amount === 90);
      const secondaryEmberVfx = sim
        .getSnapshot()
        .spellEffects.filter((fx) => fx.element === 'ember' && fx.radius === 115);
      return {
        kills: sim.getSnapshot().killsThisRun,
        residualHitCount: residualHits.length,
        secondaryVfxCount: secondaryEmberVfx.length,
        secondaryVfxCoords: secondaryEmberVfx.map((fx) => ({ id: fx.id, x: fx.x, y: fx.y })),
        hash: sim.getStateHash(),
      };
    };

    const emberA = runEmberSwarm();
    const emberB = runEmberSwarm();
    expect(emberA.kills).toBe(20);
    expect(emberA.residualHitCount).toBe(20);
    expect(emberA.secondaryVfxCount).toBeGreaterThan(0);
    expect(emberA.secondaryVfxCount).toBeLessThanOrEqual(8);
    expect(emberA.secondaryVfxCount).toBe(8);
    expect(emberB.hash).toBe(emberA.hash);
    expect(emberB.secondaryVfxCoords).toEqual(emberA.secondaryVfxCoords);
  });

  it('4-Axis Audit Regression: quantizes lantern charge text uploads, stabilizes Boss Night banner Y, resets externalBossHudTopY, and avoids onboarding slip / viewport edge clipping', () => {
    const { scene, mainCam } = createStubPhaserScene(1280, 720);
    const renderer = new ArenaRenderer(scene as unknown as Phaser.Scene, {
      width: 1600,
      height: 1200,
      wallInset: 48,
    });
    const internal = renderer as unknown as {
      night1LanternLabel: StubText;
      nightBannerContainer: { x: number; y: number; visible: boolean };
      externalBossHudTopY: number | null;
    };

    // 1) Quantized lantern charge text: 66 charging frames must upload <= 6 times (NOT 66x 60Hz Hi-DPI uploads!)
    const baseSim = new CombatSim({
      seed: 'audit-4axis-n1-charge',
      walkerId: 'lantern_bearer',
      startingStats: { maxHp: 999, hpRegen: 20 },
    });
    for (let i = 0; i < 60 * 11 + 1; i++) baseSim.step({ moveX: 0, moveY: 0, dash: false });
    const n1Snap = baseSim.getSnapshot();
    expect(n1Snap.night1Lantern).not.toBeNull();
    const baseUploads = internal.night1LanternLabel.uploadCount;
    for (let step = 0; step < 66; step++) {
      const fakeSnap = {
        ...n1Snap,
        night1Lantern: {
          ...n1Snap.night1Lantern!,
          playerInside: true,
          chargeSec: (step / 66) * 1.1,
          chargeRequired: 1.1,
        },
      };
      renderer.render(fakeSnap, 1 / 60);
    }
    const chargeUploads = internal.night1LanternLabel.uploadCount - baseUploads;
    expect(chargeUploads).toBeGreaterThanOrEqual(1);
    expect(chargeUploads).toBeLessThanOrEqual(6);

    // 2) Distinct in-cast-range vs far-outside copy + onboardingSlipVisible top-flip + horizontal clamping
    renderer.setOnboardingSlipVisible(true);
    renderer.setBossHudTopY(134);
    const leftEdgeTopSnap = {
      ...n1Snap,
      player: { ...n1Snap.player, x: 400, y: 400 },
      night1Lantern: {
        ...n1Snap.night1Lantern!,
        x: mainCam.scrollX + 30,
        y: mainCam.scrollY + 150,
        radius: 104,
        playerInside: false,
        chargeSec: 0,
      },
    };
    renderer.render(leftEdgeTopSnap, 1 / 60);
    expect(internal.night1LanternLabel.text).toContain('靠近入阵或圈边出成牌');
    // Clamped horizontally inside [scrollX + 132, scrollX + width - 132] and flipped below ring
    expect(internal.night1LanternLabel.x).toBeGreaterThanOrEqual(mainCam.scrollX + 132);
    expect(internal.night1LanternLabel.y).toBeGreaterThan(leftEdgeTopSnap.night1Lantern.y);

    const castRangeSnap = {
      ...leftEdgeTopSnap,
      player: {
        ...leftEdgeTopSnap.player,
        x: leftEdgeTopSnap.night1Lantern.x + 140,
        y: leftEdgeTopSnap.night1Lantern.y,
      },
    };
    renderer.render(castRangeSnap, 1 / 60);
    expect(internal.night1LanternLabel.text).toContain('圈边出成牌瞬点');

    // Top-right corner HUD protection even when empty Night 1 wick bar is hidden
    renderer.setBossHudTopY(null);
    renderer.setWickBarHidden(true);
    renderer.setOnboardingSlipVisible(true);
    const rightCornerTopSnap = {
      ...n1Snap,
      player: { ...n1Snap.player, x: mainCam.scrollX + 900, y: mainCam.scrollY + 340 },
      night1Lantern: {
        ...n1Snap.night1Lantern!,
        x: mainCam.scrollX + mainCam.width - 210,
        y: mainCam.scrollY + 200,
        radius: 104,
        playerInside: false,
        chargeSec: 0,
      },
    };
    renderer.render(rightCornerTopSnap, 1 / 60);
    expect(internal.night1LanternLabel.y).toBeGreaterThan(rightCornerTopSnap.night1Lantern.y);
    renderer.setWickBarHidden(false);
    renderer.setBossHudTopY(134);

    // 3) resetTransientVfx() clears stale externalBossHudTopY across nights/runs
    expect(internal.externalBossHudTopY).toBe(134);
    renderer.resetTransientVfx(800, 600);
    expect(internal.externalBossHudTopY).toBeNull();

    // 4) Boss Night 7 banner reserves Boss HP bar height from frame 0 -> 0px jump at tick 30 boss spawn!
    renderer.setOnboardingSlipVisible(false);
    renderer.setNightBannerSuppressed(false);
    renderer.setBossHudTopY(140);
    const bossSim = new CombatSim({
      seed: 'audit-4axis-n7-boss-banner',
      walkerId: 'lantern_bearer',
      night: 7,
      startingStats: { maxHp: 999, hpRegen: 20 },
    });
    for (let i = 0; i < 20; i++) bossSim.step({ moveX: 0, moveY: 0, dash: false });
    const preBossSnap = bossSim.getSnapshot();
    expect(preBossSnap.boss).toBeNull();
    renderer.render(preBossSnap, 1 / 60);
    const yBeforeBossSpawn = internal.nightBannerContainer.y;
    expect(internal.nightBannerContainer.visible).toBe(true);

    for (let i = 0; i < 16; i++) bossSim.step({ moveX: 0, moveY: 0, dash: false });
    const postBossSnap = bossSim.getSnapshot();
    expect(postBossSnap.boss).not.toBeNull();
    renderer.render(postBossSnap, 1 / 60);
    const yAfterBossSpawn = internal.nightBannerContainer.y;
    expect(internal.nightBannerContainer.visible).toBe(true);
    // Both pre-spawn and post-spawn at alpha=1 sit at exact same Y (0px jump!)
    expect(Math.abs(yAfterBossSpawn - yBeforeBossSpawn)).toBeLessThan(0.5);

    renderer.destroy();
  });
});
