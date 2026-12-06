import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';

let capturedHandCallbacks: {
  onSelectionChange?: (
    indices: readonly number[],
    preview: { handType: string; isFusion: boolean } | null,
  ) => void;
} | null = null;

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

vi.mock('../src/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui')>();
  return {
    ...actual,
    InkwickCombatOverlay: class MockInkwickCombatOverlay {
      readonly hand = { clearSelection: vi.fn(), setThreatOccluded: vi.fn() };
      readonly hud = { isBuildDrawerOpen: () => false, setBuildDrawerOpen: vi.fn() };
      readonly scoreAnim = { clear: vi.fn() };
      constructor(opts: { hand?: typeof capturedHandCallbacks }) {
        capturedHandCallbacks = opts?.hand ?? null;
      }
      mount() {}
      update() {}
      destroy() {}
    },
  };
});

import { ArenaRenderer, computeEndgamePressureAtmosphere } from '../src/render/ArenaRenderer';
import { ArenaScene } from '../src/scenes/ArenaScene';

interface FakeOsc {
  type: OscillatorType;
  startFreq: number | null;
  endFreq: number | null;
}

function createFakeAudioEnv(initialTime = 1.0) {
  let currentTime = initialTime;
  const oscillators: FakeOsc[] = [];
  const ctx = {
    state: 'running' as AudioContextState,
    get currentTime() { return currentTime; },
    set currentTime(t: number) { currentTime = t; },
    destination: {},
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          cancelScheduledValues() {},
        },
        connect() { return this; },
        disconnect() {},
      };
    },
    createOscillator() {
      const rec: FakeOsc = { type: 'sine', startFreq: null, endFreq: null };
      oscillators.push(rec);
      return {
        get type() { return rec.type; },
        set type(v: OscillatorType) { rec.type = v; },
        frequency: {
          value: 440,
          setValueAtTime(v: number) {
            if (rec.startFreq === null) rec.startFreq = v;
          },
          exponentialRampToValueAtTime(v: number) {
            rec.endFreq = v;
          },
          linearRampToValueAtTime(v: number) {
            rec.endFreq = v;
          },
        },
        connect() { return this; },
        start() {},
        stop() {},
      };
    },
    close: vi.fn().mockResolvedValue(undefined),
    resume: vi.fn().mockResolvedValue(undefined),
  };

  const audio = new SynthAudio();
  const internal = audio as unknown as { ctx: unknown; masterGain: unknown; noiseBuffer: unknown };
  internal.ctx = ctx;
  internal.masterGain = ctx.createGain();
  internal.noiseBuffer = null;

  return { audio, ctx, oscillators };
}

function makeFluentProxy(base: Record<string, unknown>) {
  const proxy: Record<string, unknown> = new Proxy(base, {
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

function createStubScene(scrollX = 0, scrollY = 0) {
  const texturesMap = new Set<string>();
  const texts: Array<{ visible: boolean; text: string; y: number }> = [];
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
    setZoom(z: number) { this.zoom = z; },
  };

  const makeGraphics = () =>
    makeFluentProxy({
      clear() { return this; },
      lineStyle() { return this; },
      fillStyle() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      closePath() { return this; },
      strokePath() { return this; },
      fillPath() { return this; },
      fillRect() { return this; },
      strokeRect() { return this; },
      fillRoundedRect() { return this; },
      strokeRoundedRect() { return this; },
      fillCircle() { return this; },
      strokeCircle() { return this; },
      fillEllipse() { return this; },
      strokeEllipse() { return this; },
      fillPoints() { return this; },
      strokePoints() { return this; },
      fillTriangle() { return this; },
      strokeTriangle() { return this; },
      arc() { return this; },
      lineBetween() { return this; },
    });

  const makeImage = (texKey = '') =>
    makeFluentProxy({
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      texture: { key: texKey },
      setTexture(k: string) { this.texture = { key: k }; return this; },
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
    });

  const makeText = (initText = '', initStyle?: Record<string, unknown>) => {
    const t = makeFluentProxy({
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
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
        fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setOrigin(ox = 0.5, oy = ox) { this.originX = ox; this.originY = oy; return this; },
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setText(s: string) { this.text = s; this.width = Math.max(40, s.length * 14); return this; },
      setColor(c: string) { (this.style as Record<string, unknown>).color = c; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
    }) as unknown as { visible: boolean; text: string; y: number };
    texts.push(t);
    return t;
  };

  const makeContainer = () =>
    makeFluentProxy({
      x: 0,
      y: 0,
      visible: true,
      alpha: 1,
      list: [],
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
    });

  const scene = {
    cameras: { main: cam },
    scale: { width: 1280, height: 720 },
    textures: {
      exists: (k: string) => texturesMap.has(k),
      createCanvas: () => null,
      remove: (k: string) => { texturesMap.delete(k); },
      addCanvas: (k: string) => { texturesMap.add(k); },
      generate: (k: string) => { texturesMap.add(k); },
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

  return { scene: scene as unknown as Phaser.Scene, cam, texts };
}

describe('Round 5 Adversarial Spot-Check Audit Reproduction Tests ([R5-01] .. [R5-04])', () => {
  it('[R5-01 P1] partial card deselection (3 -> 2) plays soft downward sine cue without celebratory shimmer and ArenaScene forwards isDeselect=true', () => {
    const { audio, ctx, oscillators } = createFakeAudioEnv(1.0);

    // 1) Selecting 3rd card with made hand -> upward triangle + fifth shimmer
    audio.playCardSelect(3, true);
    expect(oscillators).toHaveLength(2);
    expect(oscillators[0].type).toBe('triangle');
    expect(oscillators[0].endFreq!).toBeGreaterThan(oscillators[0].startFreq!);

    // 2) Deselecting 3 -> 2 while remaining 2 cards still form a Pair -> 1 soft downward sine, ZERO shimmer
    ctx.currentTime = 1.2;
    oscillators.length = 0;
    (audio.playCardSelect as (c: number, m?: boolean, d?: boolean) => void)(2, true, true);
    expect(oscillators).toHaveLength(1);
    expect(oscillators[0].type).toBe('sine');
    expect(oscillators[0].endFreq!).toBeLessThan(oscillators[0].startFreq!);

    // 3) ArenaScene.hand.onSelectionChange (3 -> 2) passes isDeselect = true
    capturedHandCallbacks = null;
    const sim = new CombatSim({ seed: 'r501-scene-deselect' });
    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    const playCardSelectSpy = vi.fn();
    s.sim = sim;
    s.combatOverlay = null;
    s.onboardingSlipUI = null;
    s.replayPlayer = null;
    s.shopUI = null;
    s.walkerSelectUI = null;
    s.runResultUI = null;
    s.settingsModalUI = null;
    s.codexModalUI = null;
    s.suppressCardSelectAudio = false;
    s.pendingCast = false;
    s.overlaySelectedCount = 3; // currently 3 selected
    s.dockRectDirty = false;
    s.cleanedUp = false;
    s.selectedCardIds = [];
    s.arenaRenderer = {
      setCornerHudVisible: vi.fn(),
      setHandHudVisible: vi.fn(),
      setWickHudVisible: vi.fn(),
      setExternalScoreAnimActive: vi.fn(),
      setExternalShopActive: vi.fn(),
      setExternalResultActive: vi.fn(),
    };
    s.audio = {
      unlock: vi.fn(),
      playCardSelect: playCardSelectSpy,
      setExternalScoreAudio: vi.fn(),
    };
    s.resolveHandDockEl = vi.fn();
    s.resolveWickZoneEl = vi.fn();
    s.syncUiRootViewport = vi.fn();

    const prevDocument = globalThis.document;
    const makeFakeEl = () => ({
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      style: { setProperty: vi.fn(), removeProperty: vi.fn() },
      dataset: {} as Record<string, string>,
      classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      appendChild: vi.fn(),
      append: vi.fn(),
      remove: vi.fn(),
      querySelector: () => null,
    });
    const fakeUiRoot = makeFakeEl() as unknown as HTMLElement & { ownerDocument?: Document };
    const fakeDoc = {
      getElementById: (id: string) => (id === 'ui-root' ? fakeUiRoot : null),
      createElement: () => makeFakeEl(),
      head: { appendChild: vi.fn() },
    } as unknown as Document;
    fakeUiRoot.ownerDocument = fakeDoc;
    (globalThis as unknown as { document?: Document }).document = fakeDoc;
    try {
      (s.mountExternalUiOverlay as () => void).call(scene);
    } finally {
      (globalThis as unknown as { document?: Document }).document = prevDocument;
    }

    // Simulate 3 cards currently selected, then user deselects 1 card (3 -> 2)
    s.overlaySelectedCount = 3;
    const handCb = capturedHandCallbacks as {
      onSelectionChange?: (
        indices: readonly number[],
        preview: { handType: string; isFusion: boolean } | null,
      ) => void;
    } | null;
    handCb!.onSelectionChange!([0, 1], { handType: 'one_pair', isFusion: false });
    expect(playCardSelectSpy).toHaveBeenCalledWith(2, true, true);
  });

  it('[R5-02 P1] formation_detonated scales callout copy and trauma cleanly across nodeCount 1 vs 2 vs 3', () => {
    const { scene, texts } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);

    const runDet = (nodeCount: number) => {
      renderer.resetTransientVfx(640, 360);
      for (const t of texts) {
        t.visible = false;
        t.text = '';
      }
      renderer.onSimEvents([
        {
          type: 'formation_detonated',
          tick: 120,
          nodeCount,
          enemiesHit: 3,
          x: 640,
          y: 360,
          element: 'ember',
        },
      ]);
      const trauma = (renderer as unknown as { trauma: number }).trauma;
      const visibleTexts = texts.filter((t) => t.visible && t.text.length > 0).map((t) => t.text);
      return { trauma, visibleTexts };
    };

    const one = runDet(1);
    const two = runDet(2);
    const three = runDet(3);

    expect(one.visibleTexts).toContain('孤桩回响');
    expect(two.visibleTexts).toContain('墨弦阵爆');
    expect(three.visibleTexts).toContain('三才阵爆');
    expect(one.visibleTexts).not.toContain('三才阵爆');
    expect(two.visibleTexts).not.toContain('三才阵爆');
    expect(one.trauma).toBeLessThan(two.trauma);
    expect(two.trauma).toBeLessThan(three.trauma);

    renderer.destroy();
  });

  it('[R5-03 P1] Boss expose label & beacon labels stay strictly above 212px expanded HandDock (<= 720-216) and clear visible depth-36 NightBanner', () => {
    const { scene, cam } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'r503-boss-clearance', night: 7, startingWeapons: [] });
    const boss = sim.spawnBoss('paper_judge', 800, 660);
    const baseSnap = sim.getSnapshot();
    const fakeWick = { id: 'w1', defId: 'wick_ember_echo', slotIndex: 0 } as unknown as CombatSnapshot['wicks'][number];

    // Prime camera around player (800, 640)
    const primeSnap: CombatSnapshot = {
      ...baseSnap,
      night: 7,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 5.0,
      wicks: [fakeWick],
      player: { ...baseSnap.player, x: 800, y: 640 },
      enemies: [{ ...boss, x: 800, y: 660 }],
      boss: baseSnap.boss ? { ...baseSnap.boss, exposeTimer: 0.7, exposeDuration: 0.9 } : null,
    };
    for (let i = 0; i < 6; i++) {
      renderer.render(primeSnap, 1 / 60, [], null);
    }

    // 1) Low-viewport Boss expose label must clear 212px expanded HandDock (screen Y <= 720 - 216 = 504)
    const lowBossSnap: CombatSnapshot = {
      ...primeSnap,
      enemies: [{ ...boss, x: cam.scrollX + 640, y: cam.scrollY + 660 }],
    };
    renderer.render(lowBossSnap, 1 / 60, [], null);
    const internal = renderer as unknown as {
      bossExposeLabel: { visible: boolean; y: number };
      nightBannerContainer: { visible: boolean; y: number };
      inkWellspringLabel: { visible: boolean; y: number };
    };
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.y - cam.scrollY).toBeLessThanOrEqual(720 - 216);

    // 2) Top-center Boss expose label while depth-36 Night Opening Banner is visible (elapsed = 0.8s)
    const highBossSnap: CombatSnapshot = {
      ...primeSnap,
      nightTimeRemaining: baseSnap.nightDurationSec - 0.8,
      enemies: [{ ...boss, x: cam.scrollX + 640, y: cam.scrollY + 120 }],
    };
    renderer.render(highBossSnap, 1 / 60, [], null);
    expect(internal.nightBannerContainer.visible).toBe(true);
    expect(internal.bossExposeLabel.visible).toBe(true);
    expect(internal.bossExposeLabel.y - cam.scrollY).toBeGreaterThanOrEqual(
      internal.nightBannerContainer.y + 34,
    );

    // 3) South-edge Ink Wellspring label must also clear 212px HandDock (<= 720 - 216)
    const wsSnap: CombatSnapshot = {
      ...primeSnap,
      night: 5,
      nightTimeRemaining: baseSnap.nightDurationSec - 5.0,
      boss: null,
      enemies: [],
      inkWellspring: {
        x: cam.scrollX + 640,
        y: cam.scrollY + 670,
        radius: 90,
        timeRemaining: 12,
        maxDuration: 16,
        chargeSec: 0,
        chargeRequired: 1.2,
        playerInside: false,
        bonusInkDrops: 12,
        litCount: 0,
      },
    };
    renderer.render(wsSnap, 1 / 60, [], null);
    expect(internal.inkWellspringLabel.visible).toBe(true);
    expect(internal.inkWellspringLabel.y - cam.scrollY).toBeLessThanOrEqual(720 - 216);

    renderer.destroy();
  });

  it('[R5-04 P2] Boss snapshot reuses scratch cache, resolveShopBackdropEl caches connected DOM node, and endgame pressure avoids per-frame string/object churn', () => {
    // 1) CombatSim.getSnapshot().boss reuses preallocated scratch cache (0 heap allocs/frame)
    const sim = new CombatSim({ seed: 'r504-boss-cache', night: 7, startingWeapons: [] });
    sim.spawnBoss('paper_judge');
    const b1 = sim.getSnapshot().boss;
    const b2 = sim.getSnapshot().boss;
    expect(b1).not.toBeNull();
    expect(b2).toBe(b1);

    // 2) ArenaScene.resolveShopBackdropEl caches connected element across 60Hz frames
    const backdrop = { isConnected: true } as HTMLElement;
    const querySelector = vi.fn(() => backdrop);
    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    s.shopUI = { mocked: true };
    s.uiRoot = { querySelector };

    const el1 = (s.resolveShopBackdropEl as () => HTMLElement | null).call(scene);
    const el2 = (s.resolveShopBackdropEl as () => HTMLElement | null).call(scene);
    expect(el1).toBe(backdrop);
    expect(el2).toBe(backdrop);
    expect(querySelector).toHaveBeenCalledTimes(1);

    // 3) ArenaRenderer endgame pressure overlay uses primitive integer dirty tracking (no lastEndgamePressureKey string)
    const { scene: stubScene } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(stubScene, DEFAULT_ARENA_CONFIG);
    const rInternal = renderer as unknown as Record<string, unknown>;
    expect('lastEndgamePressureKey' in rInternal).toBe(false);
    // Pure exported computeEndgamePressureAtmosphere remains intact
    const atm = computeEndgamePressureAtmosphere(20, b1, 'combat', 1.0, false);
    expect(atm.inkFrameAlpha).toBeGreaterThanOrEqual(0);
    renderer.destroy();
  });
});
