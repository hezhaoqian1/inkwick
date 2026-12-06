import { afterEach, describe, expect, it, vi } from 'vitest';
import { CombatSim, type CombatSnapshot, type EnemyEntity } from '../src/sim/combat';
import { FIXED_DT, type GamePhase, type WickState } from '../src/sim/contracts';
import {
  createDefaultMetaSave,
  createMemoryStorage,
  META_SAVE_KEY,
  type MetaSaveData,
} from '../src/sim/meta';
import {
  COMBAT_HUD_HIDDEN_CLASS,
  OnboardingGuideController,
} from '../src/scenes/OnboardingGuide';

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

import { ArenaScene } from '../src/scenes/ArenaScene';

// ---------------------------------------------------------------------------
// Minimal Fake DOM (Node environment, zero jsdom dependency)
// ---------------------------------------------------------------------------

interface FakeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  x: number;
  y: number;
  toJSON(): Record<string, number>;
}

function makeRect(left: number, top: number, width: number, height: number): FakeRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON() {
      return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top };
    },
  };
}

class FakeClassList {
  private readonly tokens = new Set<string>();

  setFromString(raw: string): void {
    this.tokens.clear();
    for (const part of raw.split(/\s+/)) {
      if (part.length > 0) this.tokens.add(part);
    }
  }

  toString(): string {
    return Array.from(this.tokens).join(' ');
  }

  add(...cls: string[]): void {
    for (const c of cls) {
      if (c) this.tokens.add(c);
    }
  }

  remove(...cls: string[]): void {
    for (const c of cls) {
      this.tokens.delete(c);
    }
  }

  contains(cls: string): boolean {
    return this.tokens.has(cls);
  }

  toggle(cls: string, force?: boolean): boolean {
    if (force === true) {
      this.tokens.add(cls);
      return true;
    }
    if (force === false) {
      this.tokens.delete(cls);
      return false;
    }
    if (this.tokens.has(cls)) {
      this.tokens.delete(cls);
      return false;
    }
    this.tokens.add(cls);
    return true;
  }
}

class FakeElement {
  readonly tagName: string;
  readonly ownerDocument: FakeDocument;
  readonly classList = new FakeClassList();
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> & {
    setProperty: (k: string, v: string) => void;
    removeProperty: (k: string) => void;
  };
  readonly children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  offsetParent: FakeElement | null = null;
  textContent = '';
  innerHTML = '';
  title = '';
  type = '';
  readOnly = false;
  rows = 1;
  value = '';
  disabled = false;
  draggable = false;
  tabIndex = 0;
  scrollHeight = 0;
  clientHeight = 0;
  scrollTop = 0;
  private _id = '';
  private readonly attrs = new Map<string, string>();
  private rect: FakeRect;

  constructor(doc: FakeDocument, tag: string, rect = makeRect(0, 0, 1280, 720)) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    this.rect = rect;
    const props = new Map<string, string>();
    this.style = {
      setProperty(k: string, v: string) {
        props.set(k, v);
      },
      removeProperty(k: string) {
        props.delete(k);
      },
    };
  }

  get id(): string {
    return this._id;
  }

  set id(value: string) {
    if (this._id) this.ownerDocument.unregisterId(this._id, this);
    this._id = value;
    if (value) this.ownerDocument.registerId(value, this);
  }

  get className(): string {
    return this.classList.toString();
  }

  set className(value: string) {
    this.classList.setFromString(value);
  }

  get isConnected(): boolean {
    let cur: FakeElement | null = this;
    while (cur) {
      if (
        cur === this.ownerDocument.documentElement ||
        cur === this.ownerDocument.body ||
        cur === this.ownerDocument.head
      ) {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  appendChild(child: FakeElement): FakeElement {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: Array<FakeElement | string>): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.textContent += node;
      } else {
        this.appendChild(node);
      }
    }
  }

  insertBefore(child: FakeElement, ref: FakeElement | null): FakeElement {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) {
      this.children.splice(idx, 0, child);
    } else {
      this.children.push(child);
    }
    return child;
  }

  removeChild(child: FakeElement): FakeElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  remove(): void {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  replaceChildren(...nodes: Array<FakeElement | string>): void {
    for (const c of this.children) {
      c.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {}
  blur(): void {}
  select(): void {}

  setRect(rect: FakeRect): void {
    this.rect = rect;
  }

  getBoundingClientRect(): FakeRect {
    return this.rect;
  }

  querySelector(selector: string): FakeElement | null {
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    for (const child of this.children) {
      if (cls ? child.classList.contains(cls) : child.tagName === selector.toUpperCase()) {
        return child;
      }
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    const walk = (node: FakeElement): void => {
      for (const child of node.children) {
        if (cls ? child.classList.contains(cls) : child.tagName === selector.toUpperCase()) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class FakeDocument {
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;
  readonly defaultView: Record<string, unknown>;
  private readonly idMap = new Map<string, FakeElement>();

  constructor(storage?: ReturnType<typeof createMemoryStorage>) {
    this.documentElement = new FakeElement(this, 'html');
    this.head = new FakeElement(this, 'head');
    this.body = new FakeElement(this, 'body');
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.defaultView = {
      localStorage: storage ?? createMemoryStorage(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  getElementById(id: string): FakeElement | null {
    return this.idMap.get(id) ?? null;
  }

  registerId(id: string, el: FakeElement): void {
    this.idMap.set(id, el);
  }

  unregisterId(id: string, el: FakeElement): void {
    if (this.idMap.get(id) === el) {
      this.idMap.delete(id);
    }
  }
}

function createFakeUiFixture(storage?: ReturnType<typeof createMemoryStorage>) {
  const doc = new FakeDocument(storage);
  const uiRoot = doc.createElement('div');
  uiRoot.id = 'ui-root';
  doc.body.appendChild(uiRoot);

  const combatLayerEl = doc.createElement('div');
  combatLayerEl.className = 'iw-layer';
  uiRoot.appendChild(combatLayerEl);

  const handDockEl = doc.createElement('div');
  handDockEl.className = 'iw-hand-dock';
  handDockEl.setRect(makeRect(220, 520, 840, 188));
  combatLayerEl.appendChild(handDockEl);

  const wickZoneEl = doc.createElement('div');
  wickZoneEl.className = 'iw-wick-zone iw-wick-bar';
  wickZoneEl.setRect(makeRect(410, 12, 460, 88));
  combatLayerEl.appendChild(wickZoneEl);

  const canvasEl = doc.createElement('canvas');
  canvasEl.setRect(makeRect(0, 0, 1280, 720));
  doc.body.appendChild(canvasEl);

  return { doc, uiRoot, combatLayerEl, handDockEl, wickZoneEl, canvasEl };
}

// ---------------------------------------------------------------------------
// ArenaScene Test Harness Builder
// ---------------------------------------------------------------------------

function createControllableSim(options: {
  seed: string;
  initialPhase?: GamePhase;
  transitionTo?: 'victory' | 'defeat';
  night?: number;
  wicks?: WickState[];
}) {
  const realSim = new CombatSim({ seed: options.seed });
  realSim.events.drain();
  let phase: GamePhase = options.initialPhase ?? 'combat';
  let night = options.night ?? 1;
  let tick = realSim.getTick();
  let elapsedSec = 24.5;
  let nightTimeRemaining = 20.5;
  const wicks = options.wicks ?? [];

  const simProxy = {
    arena: realSim.arena,
    getPhase: () => phase,
    setPhase: (next: GamePhase) => {
      phase = next;
    },
    getTick: () => tick,
    step: () => {
      tick += 1;
      elapsedSec += FIXED_DT;
      if (options.transitionTo && phase === 'combat') {
        phase = options.transitionTo;
      }
    },
    getSnapshot: (): CombatSnapshot => {
      const base = realSim.getSnapshot();
      return {
        ...base,
        tick,
        phase,
        night,
        elapsedSec,
        nightTimeRemaining,
        wicks,
      };
    },
    getCardState: () => realSim.getCardState(),
    previewCast: (indices: readonly number[]) => realSim.previewCast(indices),
    getBurnedThisNight: () => realSim.getBurnedThisNight(),
    getManualLevels: () => realSim.getManualLevels(),
    getOwnedItemIds: () => realSim.getOwnedItemIds(),
    getAllHandBaseMultBonus: () => realSim.getAllHandBaseMultBonus(),
    getMaxInterestOverride: () => realSim.getMaxInterestOverride(),
    getCastCooldownTotal: () => realSim.getCastCooldownTotal(),
    getDashesRecently: () => realSim.getDashesRecently(),
    getRecentThunderChains: () => realSim.getRecentThunderChains(),
    getFrozenTargetCount: () => realSim.getFrozenTargetCount(),
    getDeck: () => realSim.getDeck(),
    isAutoDrawPaused: () => realSim.isAutoDrawPaused(),
    setAutoDrawPaused: (paused: boolean) => realSim.setAutoDrawPaused(paused),
    getStateHash: () => realSim.getStateHash(),
    setNight: (n: number) => {
      night = n;
    },
    setClock: (elapsed: number, remaining: number) => {
      elapsedSec = elapsed;
      nightTimeRemaining = remaining;
    },
  };

  return simProxy;
}

function buildArenaSceneHarness(options: {
  seed?: string;
  initialPhase?: GamePhase;
  transitionTo?: 'victory' | 'defeat';
  night?: number;
  wicks?: WickState[];
  onboardingEnabled?: boolean;
  storage?: ReturnType<typeof createMemoryStorage>;
} = {}) {
  const storage = options.storage ?? createMemoryStorage();
  const dom = createFakeUiFixture(storage);
  const sim = createControllableSim({
    seed: options.seed ?? 'core03-repro-seed',
    initialPhase: options.initialPhase ?? 'combat',
    transitionTo: options.transitionTo,
    night: options.night ?? 1,
    wicks: options.wicks,
  });

  const scene = new ArenaScene();
  const s = scene as unknown as Record<string, unknown>;

  const renderSpy = vi.fn();
  const overlayUpdateSpy = vi.fn();
  const shownEncounterCueKeys = new Set<string>();
  const emittedEncounterCues: string[] = [];
  const showFirstEncounterCueSpy = vi.fn((kind: string, _x: number, _y: number) => {
    if (shownEncounterCueKeys.has(kind)) {
      return false;
    }
    shownEncounterCueKeys.add(kind);
    emittedEncounterCues.push(kind);
    return true;
  });

  s.sim = sim;
  s.metaSave = createDefaultMetaSave();
  s.clock = {
    advance: (_dt: number, stepFn: () => void) => stepFn(),
    reset: vi.fn(),
  };
  s.recorder = {
    record: vi.fn(),
    recordNextNight: vi.fn(),
    recordAutoDrawResume: vi.fn(),
    getTotalTicks: () => sim.getTick(),
  };
  s.shopRng = { getState: () => 12345, setState: vi.fn() };
  s.events = { off: vi.fn(), once: vi.fn() };
  s.input = { keyboard: null, off: vi.fn() };
  s.scale = { off: vi.fn(), on: vi.fn() };
  s.cameras = {
    main: {
      width: 1280,
      height: 720,
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
    },
  };
  s.game = {
    canvas: dom.canvasEl,
    loop: { actualFps: 60 },
  };
  s.uiRoot = dom.uiRoot;
  s.combatLayerEl = dom.combatLayerEl;
  s.combatLayerHidden = false;
  s.handDockEl = dom.handDockEl;
  s.wickZoneEl = dom.wickZoneEl;
  s.buildPausePillEl = null;
  s.buildPausePillVisible = null;
  s.shopUI = null;
  s.walkerSelectUI = null;
  s.runResultUI = null;
  s.settingsModalUI = null;
  s.codexModalUI = null;
  s.replayPlayer = null;
  s.onboardingGuide = new OnboardingGuideController({
    enabled: options.onboardingEnabled ?? false,
  });
  s.onboardingSlipUI = null;
  s.tutorialUrlOverride = options.onboardingEnabled ?? false;
  s.firstEncounterCuesEnabledForRun = options.onboardingEnabled ?? false;
  s.lastObservedPhase = options.initialPhase ?? 'combat';
  s.shopOpenDelayTimer = 0;
  s.phaseLockoutTimer = 0;
  s.cleanedUp = false;
  s.runMetaFinalized = false;
  s.isDebugOverrideRun = false;

  s.combatOverlay = {
    update: overlayUpdateSpy,
    hud: {
      isBuildDrawerOpen: () => false,
      toggleBuildDrawer: vi.fn(),
    },
    hand: {
      clearSelection: vi.fn(),
      setThreatOccluded: vi.fn(),
    },
    scoreAnim: {
      clear: vi.fn(),
    },
    destroy: vi.fn(),
  };

  s.arenaRenderer = {
    consumeHitstop: (dt: number) => dt,
    isMotionReduced: () => false,
    render: renderSpy,
    setOnboardingSlipVisible: vi.fn(),
    setWickBarHidden: vi.fn(),
    setNightBannerSuppressed: vi.fn(),
    setBossHudTopY: vi.fn(),
    resetFirstEncounterCues: vi.fn(() => {
      shownEncounterCueKeys.clear();
    }),
    showFirstEncounterCue: showFirstEncounterCueSpy,
    isWorldPointInCameraView: () => true,
    setArena: vi.fn(),
    setReplayMode: vi.fn(),
    resetTransientVfx: vi.fn(),
    destroy: vi.fn(),
  };

  s.audio = {
    syncBgmState: vi.fn(),
    resetTransient: vi.fn(),
    unlock: vi.fn(),
    playNightStart: vi.fn(),
    playActionUnavailable: vi.fn(),
    playCardSelect: vi.fn(),
    destroy: vi.fn(),
  };

  s.debugOverlay = {
    isVisible: () => false,
    update: vi.fn(),
    destroy: vi.fn(),
  };

  s.readMoveAxes = () => ({ x: 0, y: 0 });
  s.drainAndDispatchEvents = () => (s.sim as CombatSim).getSnapshot();
  s.getBrowserStorage = () => storage;

  return {
    scene,
    s,
    sim,
    dom,
    storage,
    renderSpy,
    overlayUpdateSpy,
    showFirstEncounterCueSpy,
    shownEncounterCueKeys,
    emittedEncounterCues,
  };
}

function makeN3Enemy(
  id: number,
  kind: 'folding_fan' | 'talisman_doll' | 'lantern_ghost',
  overrides: Partial<EnemyEntity>,
): EnemyEntity {
  return {
    id,
    kind,
    x: 640 + id * 48,
    y: 360,
    vx: 0,
    vy: 0,
    knockVx: 0,
    knockVy: 0,
    radius: 16,
    hp: 40,
    maxHp: 40,
    speed: 95,
    contactDamage: 10,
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
    wobblePhase: 0,
    inkMin: 1,
    inkMax: 2,
    attackCooldown: 0,
    facingAngle: 0,
    aiState: 'chase',
    aiTimer: 0.5,
    telegraphRadius: 0,
    chargeDirX: 1,
    chargeDirY: 0,
    hasteTimer: 0,
    isSplitChild: false,
    reflectHitCount: 0,
    reflectCooldown: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// [CORE-03 P1] Failing Reproduction Suite (RED phase of TDD)
// ---------------------------------------------------------------------------

describe('[CORE-03 P1] RunResult frame split, idle render skip, FSL & N2-N3 cue rate-limit', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('1. 1-frame RunResult open split + idle RunResult WebGL render skip + deferred persistence', () => {
    it.each(['victory', 'defeat'] as const)(
      'splits combat -> %s across 2 frames (hides combat layer on Frame T, opens RunResult on Frame T+1) and skips WebGL render & DOM overlay updates once mounted',
      (targetPhase) => {
        const { scene, s, sim, dom, renderSpy, overlayUpdateSpy } = buildArenaSceneHarness({
          seed: `core03-split-${targetPhase}`,
          initialPhase: 'combat',
          transitionTo: targetPhase,
          night: targetPhase === 'victory' ? 20 : 3,
        });

        const openRunResultSpy = vi
          .spyOn(scene as unknown as { openRunResult: (snap: CombatSnapshot) => void }, 'openRunResult')
          .mockImplementation(() => {
            s.runResultUI = { destroy: vi.fn() };
          });
        const syncVisibilitySpy = vi.spyOn(
          scene as unknown as { syncCombatLayerVisibility: (hide: boolean) => void },
          'syncCombatLayerVisibility',
        );

        // Frame T: combat steps into victory/defeat -> hides combat layer, MUST NOT mount RunResult synchronously
        scene.update(1000, 16);

        expect(sim.getPhase()).toBe(targetPhase);
        expect(openRunResultSpy).not.toHaveBeenCalled();
        expect(s.runResultUI).toBeNull();
        expect(syncVisibilitySpy).toHaveBeenCalledWith(true);
        expect(dom.combatLayerEl.classList.contains(COMBAT_HUD_HIDDEN_CLASS)).toBe(true);

        // Frame T+1: non-combat frame mounts RunResult cleanly
        scene.update(1016, 16);

        expect(openRunResultSpy).toHaveBeenCalledTimes(1);
        expect(s.runResultUI).not.toBeNull();

        // Subsequent settled frames while opaque RunResult modal is open:
        // 0 wasted WebGL arenaRenderer.render(...) passes and 0 hidden combatOverlay.update(...) calls
        renderSpy.mockClear();
        overlayUpdateSpy.mockClear();

        for (let i = 0; i < 5; i++) {
          scene.update(1032 + i * 16, 16);
        }

        expect(renderSpy).toHaveBeenCalledTimes(0);
        expect(overlayUpdateSpy).toHaveBeenCalledTimes(0);
      },
    );

    it('skips arenaRenderer.render(...) and combatOverlay.update(...) completely on idle frames once runResultUI is mounted', () => {
      const { scene, s, renderSpy, overlayUpdateSpy } = buildArenaSceneHarness({
        seed: 'core03-idle-run-result-skip',
        initialPhase: 'victory',
        night: 20,
      });

      s.runResultUI = { destroy: vi.fn() };
      s.combatLayerHidden = true;
      s.lastOverlayPhase = 'victory';
      renderSpy.mockClear();
      overlayUpdateSpy.mockClear();

      for (let i = 0; i < 5; i++) {
        scene.update(2000 + i * 16, 16);
      }

      expect(renderSpy).toHaveBeenCalledTimes(0);
      expect(overlayUpdateSpy).toHaveBeenCalledTimes(0);
    });

    it('openRunResult defers localStorage.setItem via setTimeout(..., 0) instead of blocking modal mount', () => {
      vi.useFakeTimers();
      const storage = createMemoryStorage();
      const setItemSpy = vi.spyOn(storage, 'setItem');
      vi.stubGlobal('window', {
        localStorage: storage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });

      const { scene, s, sim } = buildArenaSceneHarness({
        seed: 'core03-deferred-save-victory',
        initialPhase: 'victory',
        night: 20,
        storage,
      });

      const snap = sim.getSnapshot();
      (scene as unknown as { openRunResult: (sn: CombatSnapshot) => void }).openRunResult(snap);

      // Modal mounted & in-memory metaSave finalized immediately, but ZERO sync localStorage.setItem inline
      expect(s.runResultUI).not.toBeNull();
      expect((s.metaSave as MetaSaveData).lifetimeStats.totalRuns).toBe(1);
      expect((s.metaSave as MetaSaveData).lifetimeStats.totalVictories).toBe(1);
      const syncMetaWrites = setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY);
      expect(syncMetaWrites).toHaveLength(0);

      // Next macrotask flushes persistence cleanly to storage
      vi.advanceTimersByTime(0);

      const flushedMetaWrites = setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY);
      expect(flushedMetaWrites).toHaveLength(1);
      const raw = storage.getItem(META_SAVE_KEY);
      expect(raw).not.toBeNull();
      const persisted = JSON.parse(raw!) as MetaSaveData;
      expect(persisted.lifetimeStats.totalRuns).toBe(1);
      expect(persisted.lifetimeStats.totalVictories).toBe(1);
    });

    it('flushes deferred RunResult meta persistence synchronously on cleanup() before timer fires (zero data loss, no duplicate write)', () => {
      vi.useFakeTimers();
      const storage = createMemoryStorage();
      const setItemSpy = vi.spyOn(storage, 'setItem');
      vi.stubGlobal('window', {
        localStorage: storage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });

      const { scene, sim } = buildArenaSceneHarness({
        seed: 'core03-flush-cleanup',
        initialPhase: 'defeat',
        night: 3,
        storage,
      });

      (scene as unknown as { openRunResult: (sn: CombatSnapshot) => void }).openRunResult(
        sim.getSnapshot(),
      );
      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

      // Unload / scene shutdown before setTimeout(..., 0) fires MUST flush synchronously
      (scene as unknown as { cleanup: () => void }).cleanup();

      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
      const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveData;
      expect(persisted.lifetimeStats.totalRuns).toBe(1);

      // Advancing timers afterward must NOT perform a duplicate write
      vi.runAllTimers();
      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
    });

    it('flushes deferred RunResult meta persistence synchronously on startRunFromSelection() before timer fires (zero data loss, no duplicate write)', () => {
      vi.useFakeTimers();
      const storage = createMemoryStorage();
      const setItemSpy = vi.spyOn(storage, 'setItem');
      vi.stubGlobal('window', {
        localStorage: storage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });

      const { scene, sim } = buildArenaSceneHarness({
        seed: 'core03-flush-restart',
        initialPhase: 'defeat',
        night: 4,
        storage,
      });

      (scene as unknown as { openRunResult: (sn: CombatSnapshot) => void }).openRunResult(
        sim.getSnapshot(),
      );
      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

      // Clicking "Play Again" immediately before timer fires MUST flush synchronously first
      (
        scene as unknown as {
          startRunFromSelection: (payload: {
            mode: 'standard';
            walkerId: 'lantern_bearer';
            starterDeckId: 'standard_40';
            lampRank: number;
            arenaMapId: 'courtyard';
            customSeed: string | null;
          }) => void;
        }
      ).startRunFromSelection({
        mode: 'standard',
        walkerId: 'lantern_bearer',
        starterDeckId: 'standard_40',
        lampRank: 1,
        arenaMapId: 'courtyard',
        customSeed: 'core03-next-run',
      });

      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
      const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveData;
      expect(persisted.lifetimeStats.totalRuns).toBe(1);

      // Advancing timers afterward must NOT write a stale duplicate
      vi.runAllTimers();
      expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
    });
  });

  describe('2. Hidden combat layer short-circuit + zero Write-Before-Read FSL on night start', () => {
    it.each(['shop', 'victory', 'defeat'] as const)(
      'short-circuits syncCombatOverlay when phase === %s (shouldHideCombatLayer === true): 0 combatOverlay.update calls and 0 dock/wick getBoundingClientRect calls',
      (hiddenPhase) => {
        const { scene, s, sim, dom, overlayUpdateSpy } = buildArenaSceneHarness({
          seed: `core03-hidden-${hiddenPhase}`,
          initialPhase: 'combat',
          night: 3,
          wicks: [{ id: 'wick_ember_core', sect: 'ember', stacks: 1, temporary: false }],
        });

        // Establish active-combat baseline before transitioning to hidden phase
        s.lastOverlayPhase = 'combat';
        s.combatLayerHidden = false;
        s.viewportRectsDirty = false;
        s.cachedCanvasRect = makeRect(0, 0, 1280, 720);
        s.dockRectDirty = true;
        s.wickRectDirty = true;

        const dockRectSpy = vi.spyOn(dom.handDockEl, 'getBoundingClientRect');
        const wickRectSpy = vi.spyOn(dom.wickZoneEl, 'getBoundingClientRect');

        sim.setPhase(hiddenPhase);
        const hiddenSnap = sim.getSnapshot();

        // Both timed frame sync (frameDt = 0.016) AND forced sync (frameDt = undefined) must short-circuit
        const syncOverlay = (
          scene as unknown as {
            syncCombatOverlay: (sn: CombatSnapshot, frameDt?: number) => void;
          }
        ).syncCombatOverlay.bind(scene);

        syncOverlay(hiddenSnap, 0.016);
        syncOverlay(hiddenSnap);

        expect(dom.combatLayerEl.classList.contains(COMBAT_HUD_HIDDEN_CLASS)).toBe(true);
        expect(overlayUpdateSpy).toHaveBeenCalledTimes(0);
        expect(dockRectSpy).toHaveBeenCalledTimes(0);
        expect(wickRectSpy).toHaveBeenCalledTimes(0);
      },
    );

    it('when combatLayerHidden flips true -> false on entering Night 3 combat (steady viewport), defers dock/wick getBoundingClientRect out of the reveal call to the next frame', () => {
      const { scene, s, sim, dom } = buildArenaSceneHarness({
        seed: 'core03-fsl-n3-steady',
        initialPhase: 'combat',
        night: 3,
        wicks: [{ id: 'wick_ember_core', sect: 'ember', stacks: 2, temporary: false }],
      });

      // Coming out of Night Market: combat layer is hidden (display: none), dock & wick rects are dirty
      dom.combatLayerEl.classList.add(COMBAT_HUD_HIDDEN_CLASS);
      s.combatLayerHidden = true;
      s.lastOverlayPhase = 'shop';
      s.viewportRectsDirty = false;
      s.cachedCanvasRect = makeRect(0, 0, 1280, 720);
      s.cachedDockRect = null;
      s.cachedWickRect = null;
      s.dockRectDirty = true;
      s.wickRectDirty = true;

      const canvasRectSpy = vi.spyOn(dom.canvasEl, 'getBoundingClientRect');
      const dockRectSpy = vi.spyOn(dom.handDockEl, 'getBoundingClientRect');
      const wickRectSpy = vi.spyOn(dom.wickZoneEl, 'getBoundingClientRect');

      const syncOverlay = (
        scene as unknown as {
          syncCombatOverlay: (sn: CombatSnapshot, frameDt?: number) => void;
        }
      ).syncCombatOverlay.bind(scene);

      const n3Snap = sim.getSnapshot();

      // Call 1 (reveal frame): toggles display: none -> block; MUST NOT synchronously call getBoundingClientRect()
      syncOverlay(n3Snap, 0.016);

      expect(dom.combatLayerEl.classList.contains(COMBAT_HUD_HIDDEN_CLASS)).toBe(false);
      expect(s.combatLayerHidden).toBe(false);
      expect(canvasRectSpy).toHaveBeenCalledTimes(0);
      expect(dockRectSpy).toHaveBeenCalledTimes(0);
      expect(wickRectSpy).toHaveBeenCalledTimes(0);

      // Call 2 (next frame, combatLayerHidden already false): pre-write read phase measures dock & wick cleanly
      syncOverlay(n3Snap, 0.016);

      expect(dockRectSpy).toHaveBeenCalledTimes(1);
      expect(wickRectSpy).toHaveBeenCalledTimes(1);
    });

    it('when combatLayerHidden flips true -> false on night start with viewportRectsDirty = true (advanceToNextNightDirect / startRunFromSelection), skips same-call getBoundingClientRect and measures on subsequent frames', () => {
      const { scene, s, sim, dom } = buildArenaSceneHarness({
        seed: 'core03-fsl-n3-dirty-viewport',
        initialPhase: 'combat',
        night: 3,
        wicks: [{ id: 'wick_ember_core', sect: 'ember', stacks: 1, temporary: false }],
      });

      // Exact state set by advanceToNextNightDirect() / startRunFromSelection() right before syncCombatOverlay(nextSnap)
      dom.combatLayerEl.classList.add(COMBAT_HUD_HIDDEN_CLASS);
      s.combatLayerHidden = true;
      s.lastOverlayPhase = 'shop';
      s.viewportRectsDirty = true;
      s.dockRectDirty = true;
      s.wickRectDirty = true;
      s.cachedCanvasRect = null;
      s.cachedDockRect = null;
      s.cachedWickRect = null;

      const canvasRectSpy = vi.spyOn(dom.canvasEl, 'getBoundingClientRect');
      const dockRectSpy = vi.spyOn(dom.handDockEl, 'getBoundingClientRect');
      const wickRectSpy = vi.spyOn(dom.wickZoneEl, 'getBoundingClientRect');

      const syncOverlay = (
        scene as unknown as {
          syncCombatOverlay: (sn: CombatSnapshot, frameDt?: number) => void;
        }
      ).syncCombatOverlay.bind(scene);

      const n3Snap = sim.getSnapshot();

      // Call 1 (forced sync right after reveal): zero getBoundingClientRect() after display: none -> block write!
      syncOverlay(n3Snap);

      expect(dom.combatLayerEl.classList.contains(COMBAT_HUD_HIDDEN_CLASS)).toBe(false);
      expect(canvasRectSpy).toHaveBeenCalledTimes(0);
      expect(dockRectSpy).toHaveBeenCalledTimes(0);
      expect(wickRectSpy).toHaveBeenCalledTimes(0);

      // Subsequent visible frames run pre-write viewport & dock/wick measurement cleanly
      syncOverlay(n3Snap, 0.016);
      syncOverlay(n3Snap, 0.016);

      expect(canvasRectSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(dockRectSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(wickRectSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('3. N2–N3 syncFirstEncounterCues rate-limiting (max 1 cue/frame + ~1.1s spacing cooldown)', () => {
    function buildNight3MultiCueSnap(elapsedSec: number, nightTimeRemaining: number): CombatSnapshot {
      const sim = new CombatSim({ seed: 'core03-n3-cues' });
      sim.events.drain();
      const base = sim.getSnapshot();
      const enemies: EnemyEntity[] = [
        makeN3Enemy(101, 'folding_fan', { aiState: 'telegraph' }),
        makeN3Enemy(102, 'talisman_doll', { isSplitChild: true }),
        makeN3Enemy(103, 'lantern_ghost', { aiState: 'fuse' }),
      ];
      return {
        ...base,
        phase: 'combat',
        night: 3,
        elapsedSec,
        nightDurationSec: 45,
        nightTimeRemaining,
        tick: Math.round(elapsedSec / FIXED_DT),
        enemies,
      };
    }

    it('calls arenaRenderer.showFirstEncounterCue at most once on a single frame even when folding_fan, talisman_doll, and lantern_ghost trigger simultaneously on Night 3', () => {
      const { scene, showFirstEncounterCueSpy, emittedEncounterCues } = buildArenaSceneHarness({
        seed: 'core03-n3-single-frame',
        initialPhase: 'combat',
        night: 3,
        onboardingEnabled: true,
      });

      const n3Snap = buildNight3MultiCueSnap(12.0, 33.0);

      (
        scene as unknown as {
          syncFirstEncounterCues: (sn: CombatSnapshot, modalOpen: boolean) => void;
        }
      ).syncFirstEncounterCues(n3Snap, false);

      expect(showFirstEncounterCueSpy).toHaveBeenCalledTimes(1);
      expect(emittedEncounterCues).toEqual(['folding_fan']);
    });

    it('respects ~1.1s spacing cooldown across subsequent frames (0.2s later stays gated; next unseen enemy fires once cooldown elapses) and resets on new run', () => {
      const {
        scene,
        showFirstEncounterCueSpy,
        shownEncounterCueKeys,
        emittedEncounterCues,
      } = buildArenaSceneHarness({
        seed: 'core03-n3-cooldown-spacing',
        initialPhase: 'combat',
        night: 3,
        onboardingEnabled: true,
      });

      const syncOnboarding = (
        scene as unknown as {
          syncOnboarding: (sn: CombatSnapshot, dt: number) => void;
        }
      ).syncOnboarding.bind(scene);

      // Frame 0 (t = 12.00s): fires 1st unseen cue only (folding_fan)
      syncOnboarding(buildNight3MultiCueSnap(12.0, 33.0), 0.016);
      expect(showFirstEncounterCueSpy).toHaveBeenCalledTimes(1);
      expect(emittedEncounterCues).toEqual(['folding_fan']);

      // +0.20s (t = 12.20s): still inside ~1.1s cooldown -> NO new cue fired
      syncOnboarding(buildNight3MultiCueSnap(12.2, 32.8), 0.2);
      expect(emittedEncounterCues).toEqual(['folding_fan']);
      expect(showFirstEncounterCueSpy).toHaveBeenCalledTimes(1);

      // +0.60s more (t = 12.80s, total +0.80s < 1.1s): still inside cooldown
      syncOnboarding(buildNight3MultiCueSnap(12.8, 32.2), 0.6);
      expect(emittedEncounterCues).toEqual(['folding_fan']);

      // +0.40s more (t = 13.20s, total +1.20s >= 1.1s): cooldown elapsed -> fires 2nd unseen cue ONLY
      syncOnboarding(buildNight3MultiCueSnap(13.2, 31.8), 0.4);
      expect(emittedEncounterCues).toEqual(['folding_fan', 'talisman_doll']);

      // +0.20s (t = 13.40s): re-armed cooldown gates 3rd unseen cue
      syncOnboarding(buildNight3MultiCueSnap(13.4, 31.6), 0.2);
      expect(emittedEncounterCues).toEqual(['folding_fan', 'talisman_doll']);

      // +1.00s more (t = 14.40s, total +1.20s >= 1.1s): fires 3rd unseen cue (lantern_ghost)
      syncOnboarding(buildNight3MultiCueSnap(14.4, 30.6), 1.0);
      expect(emittedEncounterCues).toEqual(['folding_fan', 'talisman_doll', 'lantern_ghost']);

      // Resetting for a new run clears the spacing cooldown immediately (even at smaller elapsedSec)
      (scene as unknown as { resetRunFirstEncounterCues: () => void }).resetRunFirstEncounterCues();
      shownEncounterCueKeys.clear();
      emittedEncounterCues.length = 0;

      syncOnboarding(buildNight3MultiCueSnap(0.5, 44.5), 0.016);
      expect(emittedEncounterCues).toEqual(['folding_fan']);
    });
  });
});
