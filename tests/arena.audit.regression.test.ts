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
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_RADIUS,
  SpatialHash,
  type SpatialItem,
} from '../src/sim/combat';
import { createInitialShopPlayer, openNightShop } from '../src/sim/shop';
import { runGreedyNightShop } from '../tools/sim/bot';
import { SynthAudio } from '../src/audio/SynthAudio';

vi.mock('phaser', () => ({
  default: {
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
  visible: boolean;
  clear(): StubGraphics;
  setDepth(): StubGraphics;
  setScrollFactor(): StubGraphics;
  setVisible(v: boolean): StubGraphics;
  fillStyle(): StubGraphics;
  fillRect(): StubGraphics;
  fillRoundedRect(): StubGraphics;
  fillCircle(): StubGraphics;
  fillEllipse(): StubGraphics;
  fillTriangle(): StubGraphics;
  lineStyle(): StubGraphics;
  strokeRect(): StubGraphics;
  strokeRoundedRect(): StubGraphics;
  strokeCircle(): StubGraphics;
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
  const cameraBoundsCalls: Array<{ x: number; y: number; w: number; h: number }> = [];

  const makeImage = (x: number, y: number, key: string) => {
    const img = {
      x,
      y,
      visible: true,
      alpha: 1,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      tint: 0xffffff,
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
      setTint(t: number) { img.tint = t; return img; },
      setTintFill(t: number) { img.tint = t; return img; },
      clearTint() { img.tint = 0xffffff; return img; },
      setTexture(k: string) { img.texture = { key: k }; return img; },
      destroy() {},
    };
    return img;
  };

  const makeGraphics = (): StubGraphics => {
    const g: StubGraphics = {
      clearCount: 0,
      visible: true,
      clear() { g.clearCount += 1; return g; },
      setDepth() { return g; },
      setScrollFactor() { return g; },
      setVisible(v: boolean) { g.visible = v; return g; },
      fillStyle() { return g; },
      fillRect() { return g; },
      fillRoundedRect() { return g; },
      fillCircle() { return g; },
      fillEllipse() { return g; },
      fillTriangle() { return g; },
      lineStyle() { return g; },
      strokeRect() { return g; },
      strokeRoundedRect() { return g; },
      strokeCircle() { return g; },
      lineBetween() { return g; },
      beginPath() { return g; },
      moveTo() { return g; },
      lineTo() { return g; },
      arc() { return g; },
      closePath() { return g; },
      strokePath() { return g; },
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

  return { scene, texts, graphicsList, cameraBoundsCalls, mainCam };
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

    // Freeze the Boss for 20 ticks (0.333s > 0.24s Wave 2 delay) by refreshing frozenTimer each tick:
    // Wave 2 MUST NOT fire while Boss is frozen!
    for (let t = 0; t < 20; t++) {
      boss.frozenTimer = 0.35;
      sim.step(IDLE);
      sim.events.drain();
      const curBullets = sim
        .getSnapshot()
        .projectiles.filter((pr) => pr.owner === 'enemy').length;
      expect(curBullets).toBeLessThanOrEqual(bulletsBeforeFreeze);
      expect(sim.getSnapshot().boss!.aimLines).toHaveLength(9);
    }

    // Clear freeze -> Wave 2 fires ~0.24s (14-16 ticks) later and clears aimLines immediately!
    boss.frozenTimer = 0;
    let wave2Fired = false;
    for (let t = 0; t < 25; t++) {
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
