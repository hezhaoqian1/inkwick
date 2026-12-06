import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import {
  CombatSim,
  DEFAULT_ARENA_CONFIG,
  type CombatSnapshot,
} from '../src/sim/combat';
import { FIXED_DT } from '../src/sim/contracts';
import { ReplayPlayer, type ReplayRecording } from '../src/sim/core/replay';

let capturedOverlayHandCallbacks: {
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
      readonly hand = {
        clearSelection: vi.fn(),
        setThreatOccluded: vi.fn(),
      };
      readonly hud = {
        isBuildDrawerOpen: () => false,
        setBuildDrawerOpen: vi.fn(),
      };
      readonly scoreAnim = {
        clear: vi.fn(),
      };
      constructor(opts: { hand?: typeof capturedOverlayHandCallbacks }) {
        capturedOverlayHandCallbacks = opts?.hand ?? null;
      }
      mount() {}
      update() {}
      destroy() {}
    },
    OnboardingSlipUI: class MockOnboardingSlipUI {
      mount() {}
      update() {}
      destroy() {}
    },
  };
});

import { ArenaRenderer } from '../src/render/ArenaRenderer';
import { ArenaScene } from '../src/scenes/ArenaScene';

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
        strokeThickness: typeof initStyle?.strokeThickness === 'number' ? initStyle.strokeThickness : 2,
        fontSize: typeof initStyle?.fontSize === 'string' ? initStyle.fontSize : '14px',
      },
      setOrigin(ox = 0.5, oy = ox) { this.originX = ox; this.originY = oy; return this; },
      setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
      setText(s: string) { this.text = s; this.width = Math.max(40, s.length * 14); return this; },
      setColor(c: string) { (this.style as Record<string, unknown>).color = c; return this; },
      setAlpha(a: number) { this.alpha = a; return this; },
      setVisible(v: boolean) { this.visible = v; return this; },
    });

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

  return { scene: scene as unknown as Phaser.Scene, cam };
}

function buildShopSceneStub() {
  const sim = new CombatSim({ seed: 'r4-scene-stub' });
  const simInternal = sim as unknown as { nightTimeRemaining: number };
  simInternal.nightTimeRemaining = FIXED_DT * 0.5;
  sim.step({ moveX: 0, moveY: 0, dash: false });
  expect(sim.getPhase()).toBe('shop');

  const scene = new ArenaScene();
  const s = scene as unknown as Record<string, unknown>;
  const openNightMarketSpy = vi.fn(() => {
    s.shopUI = { mocked: true };
  });
  const renderAndSyncSpy = vi.fn();

  s.sim = sim;
  s.clock = { advance: vi.fn(), reset: vi.fn() };
  s.recorder = { record: vi.fn(), recordNextNight: vi.fn(), reset: vi.fn() };
  s.lastObservedPhase = 'shop';
  s.uiRoot = {} as HTMLElement;
  s.shopUI = null;
  s.walkerSelectUI = null;
  s.runResultUI = null;
  s.settingsModalUI = null;
  s.codexModalUI = null;
  s.buildDrawerOpen = false;
  s.combatOverlay = null;
  s.replayPlayer = null;
  s.shopOpenDelayTimer = 0.42;
  s.suppressCardSelectAudio = false;
  s.selectedCardIds = [];
  s.pendingOverlayCastIds = [];
  s.emptyDashFeedbackCooldown = 0;
  s.phaseLockoutTimer = 0;
  s.pendingDash = false;
  s.pendingCast = false;
  s.pendingCastDeferred = false;
  s.pendingShopAdvance = false;
  s.pendingConfirm = false;
  s.pendingReset = false;
  s.pendingReplayToggle = false;
  s.arenaRenderer = {
    consumeHitstop: (dt: number) => dt,
    isMotionReduced: () => false,
    render: vi.fn(),
  };
  s.audio = {
    unlock: vi.fn(),
    playCardSelect: vi.fn(),
    playActionUnavailable: vi.fn(),
    playNightStart: vi.fn(),
    resetTransient: vi.fn(),
  };
  s.renderAndSyncFrame = renderAndSyncSpy;
  s.openNightMarket = openNightMarketSpy;
  s.openRunResult = vi.fn();
  s.closeNightMarket = vi.fn();

  return { scene, sim, s, openNightMarketSpy, renderAndSyncSpy };
}

describe('Round 4 Read-Only Quality Audit Reproduction Tests ([R4-01] .. [R4-07])', () => {
  it('[R4-01 P1] shopOpenDelayTimer dawn window blocks F9 replay hijack, never opens ShopUI over open Settings/Codex, and freezes visualDt while auxModalOpen', () => {
    const { scene, s, openNightMarketSpy, renderAndSyncSpy } = buildShopSceneStub();

    // 1. F9 during active 0.42s dawn window MUST NOT arm pendingReplayToggle
    const preventDefault = vi.fn();
    (s.handleKeyDown as (ev: KeyboardEvent) => void)({
      code: 'F9',
      repeat: false,
      preventDefault,
      target: null,
    } as unknown as KeyboardEvent);
    expect(s.pendingReplayToggle).toBe(false);

    // 2. While Settings modal is open and shopOpenDelayTimer > 0, visualDt passed to renderAndSyncFrame must be 0
    s.settingsModalUI = { isOpen: () => true, close: vi.fn() };
    s.shopOpenDelayTimer = 0.42;
    renderAndSyncSpy.mockClear();
    scene.update(1000, 100);
    expect(openNightMarketSpy).not.toHaveBeenCalled();
    expect(renderAndSyncSpy).toHaveBeenCalledTimes(1);
    expect(renderAndSyncSpy.mock.calls[0][1]).toBe(0);

    // 3. Even if shopOpenDelayTimer is already 0 while Settings modal is open, openNightMarket MUST NOT stack over Settings
    s.shopOpenDelayTimer = 0;
    scene.update(1100, 16);
    expect(openNightMarketSpy).not.toHaveBeenCalled();

    // Closing Settings allows Night Market to open on the next frame
    s.settingsModalUI = { isOpen: () => false, close: vi.fn() };
    scene.update(1200, 16);
    expect(openNightMarketSpy).toHaveBeenCalledTimes(1);
  });

  it('[R4-02 P1] clampCalloutToHudSafeViewport clears active depth-36 nightBannerContainer so world callouts are never hidden behind the opening 2.4s night banner', () => {
    const { scene, cam } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);

    const sim = new CombatSim({ seed: 'r402-night-banner', night: 7, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    const snap: CombatSnapshot = {
      ...baseSnap,
      night: 7,
      phase: 'combat',
      nightTimeRemaining: baseSnap.nightDurationSec - 1.0,
      wicks: [{ id: 'w1', defId: 'wick_ember_echo', slotIndex: 0 } as unknown as CombatSnapshot['wicks'][number]],
      boss: {
        kind: 'paper_judge',
        name: '纸面判官',
        hp: 4000,
        maxHp: 4000,
        phase: 1,
        maxPhase: 2,
        x: 640,
        y: 360,
        radius: 36,
        exposedTimer: 0,
      } as unknown as NonNullable<CombatSnapshot['boss']>,
    };

    renderer.render(snap, 1 / 60);
    const internal = renderer as unknown as {
      nightBannerContainer: { visible: boolean; y: number };
      floatingNumbers: Array<{ active: boolean; y: number; text: { text: string } }>;
    };
    expect(internal.nightBannerContainer.visible).toBe(true);
    const bannerBottomY = internal.nightBannerContainer.y + 28;

    renderer.showDashRechargingCue(cam.scrollX + 640, cam.scrollY + 120);
    const cue = internal.floatingNumbers.find((f) => f.active && f.text.text === '冲刺充能中');
    expect(cue).toBeDefined();
    expect(cue!.y - cam.scrollY).toBeGreaterThanOrEqual(bannerBottomY + 8);

    renderer.destroy();
  });

  it('[R4-03 P1] HandUI.onSelectionChange calls audio.unlock() before playCardSelect() so first direct-combat key select is never swallowed', () => {
    capturedOverlayHandCallbacks = null;
    const sim = new CombatSim({ seed: 'r403-unlock-order' });
    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    const callOrder: string[] = [];

    s.sim = sim;
    s.uiRoot = { querySelector: () => null } as unknown as HTMLElement;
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
    s.overlaySelectedCount = 0;
    s.dockRectDirty = false;
    s.cleanedUp = false;
    s.arenaRenderer = {
      setCornerHudVisible: vi.fn(),
      setHandHudVisible: vi.fn(),
      setWickHudVisible: vi.fn(),
      setExternalScoreAnimActive: vi.fn(),
      setExternalShopActive: vi.fn(),
      setExternalResultActive: vi.fn(),
    };
    s.audio = {
      unlock: vi.fn(() => { callOrder.push('unlock'); }),
      playCardSelect: vi.fn(() => { callOrder.push('playCardSelect'); }),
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
    const handCb = capturedOverlayHandCallbacks as {
      onSelectionChange?: (
        indices: readonly number[],
        preview: { handType: string; isFusion: boolean } | null,
      ) => void;
    } | null;
    expect(handCb?.onSelectionChange).toBeTypeOf('function');
    handCb!.onSelectionChange!([0], { handType: 'high_card', isFusion: false });
    expect(callOrder).toEqual(['unlock', 'playCardSelect']);
  });

  it('[R4-04 P2] resetLiveRun() plays playNightStart() matching its visual night_started ignition halo (unless explicitly suppressed)', () => {
    const sim = new CombatSim({ seed: 'r404-reset-night-start', startingWeapons: [] });
    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    const playNightStart = vi.fn();

    s.sim = sim;
    s.seed = 'r404-reset-night-start';
    s.activeShopConfig = {};
    s.lockedShopSlots = [];
    s.nightStartShopCheckpoints = new Map();
    s.clock = { reset: vi.fn() };
    s.recorder = { reset: vi.fn(), recordNextNight: vi.fn() };
    s.replayPlayer = null;
    s.shopUI = null;
    s.walkerSelectUI = null;
    s.runResultUI = null;
    s.settingsModalUI = null;
    s.codexModalUI = null;
    s.combatOverlay = null;
    s.arenaRenderer = {
      setArena: vi.fn(),
      setReplayMode: vi.fn(),
      resetTransientVfx: vi.fn(),
      render: vi.fn(),
    };
    s.audio = {
      resetTransient: vi.fn(),
      playNightStart,
      handleEvents: vi.fn(),
      handleShockwaves: vi.fn(),
      handleEarlyEnemiesAndTerrain: vi.fn(),
      handleEliteAffixFeedback: vi.fn(),
      handleMidLateEnemyTells: vi.fn(),
      updateBgm: vi.fn(),
    };
    s.onboardingGuide = {
      resetForNewRun: vi.fn(),
      isActive: () => false,
      isCompleted: () => false,
    };
    s.buildCurrentRunShopConfig = () => ({});
    s.closeAuxModals = vi.fn();
    s.closeNightMarket = vi.fn();
    s.closeRunResult = vi.fn();
    s.closeBuildDrawerSilently = vi.fn();
    s.resetHandDockOcclusion = vi.fn();
    s.applyBuildPausePillTop = vi.fn();
    s.clearPendingInputs = vi.fn();
    s.clearOverlayHandSelectionSilently = vi.fn();
    s.resetLowHpWarningTrackers = vi.fn();
    s.resetRunFirstEncounterCues = vi.fn();
    s.resetOnboardingNightTrackers = vi.fn();
    s.syncModalKeyboardCapture = vi.fn();
    s.recordNightStartShopCheckpoint = vi.fn();
    s.drainAndDispatchEvents = () => sim.getSnapshot();
    s.syncOnboarding = vi.fn();
    s.syncCombatOverlay = vi.fn();
    s.updateDebugPanel = vi.fn();

    (s.resetLiveRun as () => void).call(scene);
    expect(playNightStart).toHaveBeenCalledTimes(1);
    expect(playNightStart).toHaveBeenCalledWith(1, false);
  });

  it('[R4-05 P2] updateReplayFrame() preserves night_started ignition halo on multi-night replay transitions (resetTransientVfx before drainAndDispatchEvents)', () => {
    const sim = new CombatSim({ seed: 'r405-replay-halo', startingWeapons: [] });
    const simInternal = sim as unknown as { nightTimeRemaining: number };
    simInternal.nightTimeRemaining = FIXED_DT * 0.5;
    sim.step({ moveX: 0, moveY: 0, dash: false });
    expect(sim.getPhase()).toBe('shop');
    const shopTick = sim.getTick();

    const { scene: stubScene } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(stubScene, DEFAULT_ARENA_CONFIG);

    const replayData: ReplayRecording = {
      version: 1,
      seed: 'r405-replay-halo',
      walkerId: sim.getSnapshot().player.walkerId,
      totalTicks: shopTick + 10,
      entries: [],
      nextNightTicks: [shopTick],
    };
    const player = new ReplayPlayer(replayData);

    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    s.sim = sim;
    s.replayPlayer = player;
    s.clock = {
      advance: (_dt: number, stepFn: () => void) => stepFn(),
      reset: vi.fn(),
    };
    s.arenaRenderer = renderer;
    s.audio = {
      resetTransient: vi.fn(),
      handleEvents: vi.fn(),
      handleShockwaves: vi.fn(),
      handleEarlyEnemiesAndTerrain: vi.fn(),
      handleEliteAffixFeedback: vi.fn(),
      handleMidLateEnemyTells: vi.fn(),
      updateBgm: vi.fn(),
    };
    s.combatOverlay = null;
    s.resetLowHpWarningTrackers = vi.fn();
    s.renderAndSyncFrame = vi.fn();
    s.finishReplay = vi.fn();
    s.drainAndDispatchEvents = () => {
      const evs = sim.events.drain();
      renderer.onSimEvents(evs);
      return sim.getSnapshot();
    };

    (s.updateReplayFrame as (dt: number) => void).call(scene, 1 / 60);
    expect(sim.getSnapshot().night).toBe(2);
    const rInternal = renderer as unknown as { nightStartIgniteTimer: number };
    expect(rInternal.nightStartIgniteTimer).toBeGreaterThan(0);

    renderer.destroy();
  });

  it('[R4-06 P2] syncMidgameDualLanternLabels clears full 320px top-right HUD width (no 52px blind spot at 0 wicks)', () => {
    const { scene, cam } = createStubScene(0, 0);
    const renderer = new ArenaRenderer(scene, DEFAULT_ARENA_CONFIG);
    renderer.setCornerHudVisible(false);
    renderer.setHandHudVisible(false);
    renderer.setWickHudVisible(false);
    renderer.setBossHudTopY(null);

    const sim = new CombatSim({ seed: 'r406-dual-lantern-tr', night: 8, startingWeapons: [] });
    const baseSnap = sim.getSnapshot();
    // Prime camera to settle around player (640, 420)
    const primeSnap: CombatSnapshot = {
      ...baseSnap,
      night: 8,
      phase: 'combat',
      wicks: [],
      player: { ...baseSnap.player, x: 640, y: 420 },
    };
    for (let i = 0; i < 6; i++) {
      renderer.render(primeSnap, 1 / 60);
    }

    // Place breaker lantern at screen (820, 235), radius=96, 0 wicks:
    // label width ~364px => right edge ~1002 enters .iw-hud-tr (x >= 960 = 1280-320)
    // yet <= 1012 (old 1280-268). sy - 96 - 24 = 115 sits in the [112, 124) blind zone!
    const snap: CombatSnapshot = {
      ...primeSnap,
      midgameDualLanterns: {
        active: [
          {
            kind: 'breaker',
            x: cam.scrollX + 820,
            y: cam.scrollY + 235,
            radius: 96,
            timeRemaining: 11,
            maxDuration: 14,
            chargeSec: 0,
            chargeRequired: 1.25,
            playerInside: false,
          },
        ],
        litKind: null,
        clearerBuffRemaining: 0,
      },
    };

    renderer.render(snap, 1 / 60);
    const internal = renderer as unknown as {
      dualLanternBreakerLabel: { visible: boolean; x: number; y: number; originY: number; width: number };
    };
    const lbl = internal.dualLanternBreakerLabel;
    expect(lbl.visible).toBe(true);
    // dualLanternBreakerLabel uses scrollFactor(0) (screen coords directly)
    const screenTopY = lbl.y - lbl.originY * 22;
    expect(screenTopY).toBeGreaterThanOrEqual(124);

    renderer.destroy();
  });

  it('[R4-07 P2] syncCombatOverlay does not burn 60Hz combatOverlay.update() calls while hidden in shop or paused with BuildDrawer open', () => {
    const sim = new CombatSim({ seed: 'r407-overlay-idle' });
    const simInternal = sim as unknown as { nightTimeRemaining: number };
    simInternal.nightTimeRemaining = FIXED_DT * 0.5;
    sim.step({ moveX: 0, moveY: 0, dash: false });
    const shopSnap = sim.getSnapshot();
    expect(shopSnap.phase).toBe('shop');

    const scene = new ArenaScene();
    const s = scene as unknown as Record<string, unknown>;
    const updateSpy = vi.fn();

    s.sim = sim;
    s.replayPlayer = null;
    s.walkerSelectUI = null;
    s.shopUI = { mocked: true };
    s.runResultUI = null;
    s.settingsModalUI = null;
    s.codexModalUI = null;
    s.onboardingHandHidden = false;
    s.onboardingWickBarHidden = false;
    s.overlaySelectedCount = 0;
    s.viewportRectsDirty = false;
    s.dockRectDirty = false;
    s.wickRectDirty = false;
    s.dockRevealSettleTimer = 0;
    s.combatLayerHidden = false;
    s.lastAppliedOnboardingTopPx = null;
    s.arenaRenderer = {
      setBossHudTopY: vi.fn(),
      setWickBarHidden: vi.fn(),
      setOnboardingSlipVisible: vi.fn(),
    };
    s.combatOverlay = {
      update: updateSpy,
      hud: { isBuildDrawerOpen: () => false },
      hand: { setThreatOccluded: vi.fn(), clearSelection: vi.fn() },
    };
    s.syncCombatLayerVisibility = (hide: boolean) => { s.combatLayerHidden = hide; };
    s.syncBuildPausePill = vi.fn();
    s.getNight1TutorialGuidance = () => null;
    s.resetHandDockOcclusion = vi.fn();

    for (let i = 0; i < 61; i++) {
      (s.syncCombatOverlay as (snap: CombatSnapshot, dt?: number) => void).call(scene, shopSnap, 1 / 60);
    }
    expect(updateSpy).toHaveBeenCalledTimes(1);

    const combatSim = new CombatSim({ seed: 'r407-drawer-paused' });
    const combatSnap = combatSim.getSnapshot();
    s.sim = combatSim;
    s.shopUI = null;
    s.combatLayerHidden = false;
    s.combatOverlay = {
      update: updateSpy,
      hud: { isBuildDrawerOpen: () => true },
      hand: { setThreatOccluded: vi.fn(), clearSelection: vi.fn() },
    };
    updateSpy.mockClear();
    for (let i = 0; i < 61; i++) {
      (s.syncCombatOverlay as (snap: CombatSnapshot, dt?: number) => void).call(scene, combatSnap, 1 / 60);
    }
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // [R4-07b] Mid-combat Settings/Codex modal pause (inActiveCombat=false, shouldHideCombatLayer=false, buildDrawerOpen=false)
    s.combatOverlay = {
      update: updateSpy,
      hud: { isBuildDrawerOpen: () => false },
      hand: { setThreatOccluded: vi.fn(), clearSelection: vi.fn() },
    };
    s.settingsModalUI = { isOpen: () => true };
    updateSpy.mockClear();
    for (let i = 0; i < 61; i++) {
      (s.syncCombatOverlay as (snap: CombatSnapshot, dt?: number) => void).call(scene, combatSnap, 1 / 60);
    }
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // Closing Settings immediately flushes interactive: true on the next frame (discreteChanged === true)
    s.settingsModalUI = { isOpen: () => false };
    (s.syncCombatOverlay as (snap: CombatSnapshot, dt?: number) => void).call(scene, combatSnap, 1 / 60);
    expect(updateSpy).toHaveBeenCalledTimes(2);
  });
});
