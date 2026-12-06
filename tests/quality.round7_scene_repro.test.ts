import { afterEach, describe, expect, it, vi } from 'vitest';
import { CombatSim, type CombatSnapshot } from '../src/sim/combat';
import { FIXED_DT, type GamePhase } from '../src/sim/contracts';
import { ReplayRecorder, type ReplayRecording } from '../src/sim/core';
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
import { InkwickCombatOverlay } from '../src/ui';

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
// Minimal Fake DOM & Ordered Event Registry (Node environment, zero jsdom)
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

interface FakeDispatchEvent {
  readonly type: string;
  readonly target: unknown;
  defaultPrevented: boolean;
  immediatePropagationStopped: boolean;
  propagationStopped: boolean;
  readonly preventDefault: ReturnType<typeof vi.fn>;
  readonly stopImmediatePropagation: ReturnType<typeof vi.fn>;
  readonly stopPropagation: ReturnType<typeof vi.fn>;
}

interface FakeKeyboardEvent extends FakeDispatchEvent {
  readonly key: string;
  readonly code: string;
  readonly repeat: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

function makeFakeEvent(type: string, target: unknown): FakeDispatchEvent {
  const ev: FakeDispatchEvent = {
    type,
    target,
    defaultPrevented: false,
    immediatePropagationStopped: false,
    propagationStopped: false,
    preventDefault: vi.fn(() => {
      ev.defaultPrevented = true;
    }),
    stopImmediatePropagation: vi.fn(() => {
      ev.immediatePropagationStopped = true;
      ev.propagationStopped = true;
    }),
    stopPropagation: vi.fn(() => {
      ev.propagationStopped = true;
    }),
  };
  return ev;
}

function makeKeyboardEvent(
  key: string,
  code: string,
  target: unknown,
  overrides: Partial<Pick<FakeKeyboardEvent, 'repeat' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'>> = {},
): FakeKeyboardEvent {
  const base = makeFakeEvent('keydown', target);
  return Object.assign(base, {
    key,
    code,
    repeat: overrides.repeat ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    altKey: overrides.altKey ?? false,
    metaKey: overrides.metaKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
  });
}

interface RegisteredListener {
  readonly type: string;
  readonly listener: unknown;
  readonly capture: boolean;
  readonly once: boolean;
}

function normalizeCapture(options?: boolean | AddEventListenerOptions | EventListenerOptions): boolean {
  if (typeof options === 'boolean') return options;
  return Boolean(options?.capture);
}

function normalizeOnce(options?: boolean | AddEventListenerOptions): boolean {
  if (typeof options === 'boolean' || !options) return false;
  return Boolean(options.once);
}

function invokeListener(listener: unknown, event: FakeDispatchEvent): void {
  if (typeof listener === 'function') {
    (listener as (ev: FakeDispatchEvent) => void)(event);
  } else if (
    listener !== null &&
    typeof listener === 'object' &&
    'handleEvent' in listener &&
    typeof (listener as { handleEvent: unknown }).handleEvent === 'function'
  ) {
    (listener as { handleEvent: (ev: FakeDispatchEvent) => void }).handleEvent(event);
  }
}

class EventListenerRegistry {
  private readonly entries: RegisteredListener[] = [];

  add(type: string, listener: unknown, options?: boolean | AddEventListenerOptions): void {
    if (listener === null || listener === undefined) return;
    const capture = normalizeCapture(options);
    const exists = this.entries.some(
      (entry) => entry.type === type && entry.listener === listener && entry.capture === capture,
    );
    if (exists) return;
    this.entries.push({
      type,
      listener,
      capture,
      once: normalizeOnce(options),
    });
  }

  remove(type: string, listener: unknown, options?: boolean | EventListenerOptions): void {
    if (listener === null || listener === undefined) return;
    const capture = normalizeCapture(options);
    const idx = this.entries.findIndex(
      (entry) => entry.type === type && entry.listener === listener && entry.capture === capture,
    );
    if (idx >= 0) {
      this.entries.splice(idx, 1);
    }
  }

  getExecutionOrder(type: string): readonly RegisteredListener[] {
    return [
      ...this.entries.filter((entry) => entry.type === type && entry.capture),
      ...this.entries.filter((entry) => entry.type === type && !entry.capture),
    ];
  }

  count(type: string): number {
    let total = 0;
    for (const entry of this.entries) {
      if (entry.type === type) total += 1;
    }
    return total;
  }

  dispatch(type: string, event: FakeDispatchEvent): void {
    const ordered = this.getExecutionOrder(type);
    for (const entry of ordered) {
      if (event.immediatePropagationStopped) {
        break;
      }
      if (entry.once) {
        this.remove(entry.type, entry.listener, entry.capture);
      }
      invokeListener(entry.listener, event);
    }
  }
}

class FakeWindow {
  readonly localStorage: ReturnType<typeof createMemoryStorage>;
  private readonly registry = new EventListenerRegistry();

  constructor(storage?: ReturnType<typeof createMemoryStorage>) {
    this.localStorage = storage ?? createMemoryStorage();
  }

  setTimeout(fn: () => void, ms?: number): ReturnType<typeof globalThis.setTimeout> {
    return globalThis.setTimeout(fn, ms);
  }

  clearTimeout(id: ReturnType<typeof globalThis.setTimeout>): void {
    globalThis.clearTimeout(id);
  }

  addEventListener(
    type: string,
    listener: unknown,
    options?: boolean | AddEventListenerOptions,
  ): void {
    this.registry.add(type, listener, options);
  }

  removeEventListener(
    type: string,
    listener: unknown,
    options?: boolean | EventListenerOptions,
  ): void {
    this.registry.remove(type, listener, options);
  }

  getExecutionOrder(type: string): readonly RegisteredListener[] {
    return this.registry.getExecutionOrder(type);
  }

  listenerCount(type: string): number {
    return this.registry.count(type);
  }

  dispatch(type: string, event: FakeDispatchEvent): void {
    this.registry.dispatch(type, event);
  }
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
  isContentEditable = false;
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

  closest(_selector: string): FakeElement | null {
    return null;
  }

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
  readonly defaultView: FakeWindow;
  visibilityState: 'visible' | 'hidden' = 'visible';
  private readonly idMap = new Map<string, FakeElement>();
  private readonly registry = new EventListenerRegistry();

  constructor(win: FakeWindow) {
    this.defaultView = win;
    this.documentElement = new FakeElement(this, 'html');
    this.head = new FakeElement(this, 'head');
    this.body = new FakeElement(this, 'body');
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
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

  addEventListener(
    type: string,
    listener: unknown,
    options?: boolean | AddEventListenerOptions,
  ): void {
    this.registry.add(type, listener, options);
  }

  removeEventListener(
    type: string,
    listener: unknown,
    options?: boolean | EventListenerOptions,
  ): void {
    this.registry.remove(type, listener, options);
  }
}

function createFakeUiFixture(
  storage?: ReturnType<typeof createMemoryStorage>,
  preMountCombatLayer = true,
) {
  const win = new FakeWindow(storage);
  const doc = new FakeDocument(win);
  const uiRoot = doc.createElement('div');
  uiRoot.id = 'ui-root';
  doc.body.appendChild(uiRoot);

  let combatLayerEl: FakeElement | null = null;
  let handDockEl: FakeElement | null = null;
  let wickZoneEl: FakeElement | null = null;
  if (preMountCombatLayer) {
    combatLayerEl = doc.createElement('div');
    combatLayerEl.className = 'iw-layer';
    uiRoot.appendChild(combatLayerEl);

    handDockEl = doc.createElement('div');
    handDockEl.className = 'iw-hand-dock';
    handDockEl.setRect(makeRect(220, 520, 840, 188));
    combatLayerEl.appendChild(handDockEl);

    wickZoneEl = doc.createElement('div');
    wickZoneEl.className = 'iw-wick-zone iw-wick-bar';
    wickZoneEl.setRect(makeRect(410, 12, 460, 88));
    combatLayerEl.appendChild(wickZoneEl);
  }

  const canvasEl = doc.createElement('canvas');
  canvasEl.setRect(makeRect(0, 0, 1280, 720));
  doc.body.appendChild(canvasEl);

  return { win, doc, body: doc.body, uiRoot, combatLayerEl, handDockEl, wickZoneEl, canvasEl };
}

// ---------------------------------------------------------------------------
// ArenaScene Test Harness Builder
// ---------------------------------------------------------------------------

function createControllableSim(options: {
  seed: string;
  initialPhase?: GamePhase;
  night?: number;
  initialTick?: number;
}) {
  const realSim = new CombatSim({ seed: options.seed });
  realSim.events.drain();
  let phase: GamePhase = options.initialPhase ?? 'combat';
  let night = options.night ?? 1;
  let tick = options.initialTick ?? realSim.getTick();
  let elapsedSec = 24.5;
  const nightTimeRemaining = 20.5;

  return {
    arena: realSim.arena,
    events: realSim.events,
    getPhase: () => phase,
    setPhase: (next: GamePhase) => {
      phase = next;
    },
    getTick: () => tick,
    step: () => {
      tick += 1;
      elapsedSec += FIXED_DT;
    },
    reset: (seed?: string) => {
      realSim.reset(seed ?? options.seed);
      realSim.events.drain();
      phase = realSim.getPhase();
      night = realSim.getSnapshot().night;
      tick = realSim.getTick();
      elapsedSec = 0;
    },
    startNextNight: () => {
      if (realSim.getPhase() === 'shop') {
        realSim.startNextNight();
        realSim.events.drain();
      }
      phase = 'combat';
      night += 1;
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
  };
}

function buildArenaSceneHarness(options: {
  seed?: string;
  initialPhase?: GamePhase;
  night?: number;
  initialTick?: number;
  storage?: ReturnType<typeof createMemoryStorage>;
  preMountCombatLayer?: boolean;
} = {}) {
  const seed = options.seed ?? 'r7-scene-repro-seed';
  const storage = options.storage ?? createMemoryStorage();
  const preMount = options.preMountCombatLayer ?? true;
  const dom = createFakeUiFixture(storage, preMount);
  const sim = createControllableSim({
    seed,
    initialPhase: options.initialPhase ?? 'combat',
    night: options.night ?? 1,
    initialTick: options.initialTick,
  });

  const scene = new ArenaScene();
  const s = scene as unknown as Record<string, unknown>;

  const setReplayModeSpy = vi.fn();
  const setBgmTabHiddenSpy = vi.fn();
  const playCardSelectSpy = vi.fn();
  const clearSelectionSpy = vi.fn(() => {
    if (s.suppressCardSelectAudio !== true && sim.getPhase() === 'combat') {
      playCardSelectSpy(0, false, true);
    }
  });

  s.sim = sim;
  s.currentSeed = seed;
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
  s.events = { on: vi.fn(), off: vi.fn(), once: vi.fn() };
  s.input = {
    keyboard: null,
    mouse: { disableContextMenu: vi.fn() },
    on: vi.fn(),
    off: vi.fn(),
  };
  s.scale = { on: vi.fn(), off: vi.fn() };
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
  s.combatLayerHidden = preMount ? false : null;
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
  s.onboardingGuide = new OnboardingGuideController({ enabled: false });
  s.onboardingSlipUI = null;
  s.tutorialUrlOverride = false;
  s.firstEncounterCuesEnabledForRun = false;
  s.lastObservedPhase = options.initialPhase ?? 'combat';
  s.shopOpenDelayTimer = 0;
  s.phaseLockoutTimer = 0;
  s.cleanedUp = false;
  s.runMetaFinalized = false;
  s.isDebugOverrideRun = false;

  s.combatOverlay = preMount
    ? {
        update: vi.fn(),
        clearHandSelection: clearSelectionSpy,
        hud: {
          isBuildDrawerOpen: () => false,
          toggleBuildDrawer: vi.fn(),
        },
        hand: {
          clearSelection: clearSelectionSpy,
          setThreatOccluded: vi.fn(),
        },
        scoreAnim: {
          clear: vi.fn(),
        },
        destroy: vi.fn(),
      }
    : null;

  s.arenaRenderer = {
    consumeHitstop: (dt: number) => dt,
    isMotionReduced: () => false,
    render: vi.fn(),
    setOnboardingSlipVisible: vi.fn(),
    setWickBarHidden: vi.fn(),
    setNightBannerSuppressed: vi.fn(),
    setBossHudTopY: vi.fn(),
    resetFirstEncounterCues: vi.fn(),
    showFirstEncounterCue: vi.fn(() => false),
    isWorldPointInCameraView: () => true,
    setArena: vi.fn(),
    setReplayMode: setReplayModeSpy,
    resetTransientVfx: vi.fn(),
    setCornerHudVisible: vi.fn(),
    setHandHudVisible: vi.fn(),
    setWickHudVisible: vi.fn(),
    setExternalScoreAnimActive: vi.fn(),
    setExternalShopActive: vi.fn(),
    setExternalResultActive: vi.fn(),
    setMuted: vi.fn(),
    destroy: vi.fn(),
  };

  s.audio = {
    syncBgmState: vi.fn(),
    setBgmTabHidden: setBgmTabHiddenSpy,
    setExternalScoreAudio: vi.fn(),
    resetTransient: vi.fn(),
    unlock: vi.fn(),
    playNightStart: vi.fn(),
    playActionUnavailable: vi.fn(),
    playCardSelect: playCardSelectSpy,
    toggleMute: vi.fn(() => false),
    destroy: vi.fn(),
  };

  s.debugOverlay = {
    isVisible: () => false,
    toggle: vi.fn(),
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
    setReplayModeSpy,
    setBgmTabHiddenSpy,
    playCardSelectSpy,
    clearSelectionSpy,
  };
}

function stubOverlayMountWithDownstreamListeners() {
  const hudKeydownSpy = vi.fn();
  const handKeydownSpy = vi.fn();
  const handContextMenuSpy = vi.fn();

  const hudKeydownListener = (event: KeyboardEvent): void => {
    hudKeydownSpy(event);
  };
  const handKeydownListener = (event: KeyboardEvent): void => {
    handKeydownSpy(event);
  };
  const handContextMenuListener = (event: MouseEvent): void => {
    handContextMenuSpy(event);
  };

  let mountedLayer: HTMLElement | null = null;
  let mountedView: (Window & typeof globalThis) | null = null;

  vi.spyOn(InkwickCombatOverlay.prototype, 'mount').mockImplementation(
    (container: HTMLElement) => {
      const doc = container.ownerDocument;
      const layer = doc.createElement('div');
      layer.className = 'iw-layer';
      const handDock = doc.createElement('div');
      handDock.className = 'iw-hand-dock';
      const wickZone = doc.createElement('div');
      wickZone.className = 'iw-wick-zone iw-wick-bar';
      layer.appendChild(handDock);
      layer.appendChild(wickZone);
      container.appendChild(layer);
      mountedLayer = layer;

      const view = doc.defaultView;
      mountedView = view;
      if (view) {
        view.addEventListener('keydown', hudKeydownListener);
        view.addEventListener('keydown', handKeydownListener);
        view.addEventListener('contextmenu', handContextMenuListener);
      }
    },
  );

  vi.spyOn(InkwickCombatOverlay.prototype, 'update').mockImplementation(() => undefined);

  vi.spyOn(InkwickCombatOverlay.prototype, 'destroy').mockImplementation(() => {
    if (mountedView) {
      mountedView.removeEventListener('keydown', hudKeydownListener);
      mountedView.removeEventListener('keydown', handKeydownListener);
      mountedView.removeEventListener('contextmenu', handContextMenuListener);
      mountedView = null;
    }
    mountedLayer?.remove();
    mountedLayer = null;
  });

  return {
    hudKeydownSpy,
    handKeydownSpy,
    handContextMenuSpy,
    hudKeydownListener,
    handKeydownListener,
    handContextMenuListener,
  };
}

interface ArenaSceneInternals {
  mountExternalUiOverlay(): void;
  setupInput(): void;
  registerWindowHooks(): void;
  syncCombatOverlay(snap: CombatSnapshot, frameDt?: number): void;
  advanceToNextNightDirect(): void;
  handleKeyDown(event: KeyboardEvent): void;
  handleVisibilityChange(): void;
  openRunResult(snap: CombatSnapshot): void;
  startReplay(recording: ReplayRecording, expectedHash: number | null): boolean;
  cleanup(): void;
}

function asInternals(scene: ArenaScene): ArenaSceneInternals {
  return scene as unknown as ArenaSceneInternals;
}

const BLOCKED_HOTKEYS: ReadonlyArray<readonly [key: string, code: string]> = [
  ['Tab', 'Tab'],
  ['1', 'Digit1'],
  ['9', 'Digit9'],
  ['0', 'Digit0'],
  ['-', 'Minus'],
  ['=', 'Equal'],
  ['e', 'KeyE'],
  ['E', 'KeyE'],
  ['q', 'KeyQ'],
  ['Q', 'KeyQ'],
];

// ---------------------------------------------------------------------------
// [R7-01 P1] Hidden combatOverlay input gate & ghost selection clear
// ---------------------------------------------------------------------------

describe('[R7-01 P1] Hidden combatOverlay input gate & ghost selection clear', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('blocks Tab, 1, 9, 0, -, =, e, E, q, Q and contextmenu via stopImmediatePropagation() without preventDefault() when combatLayerHidden === true, while allowing Escape and form-field targets', () => {
    const { scene, s, sim, dom } = buildArenaSceneHarness({
      seed: 'r701-gate-hotkeys',
      initialPhase: 'combat',
      preMountCombatLayer: false,
    });
    vi.stubGlobal('window', dom.win);
    vi.stubGlobal('document', dom.doc);

    const stub = stubOverlayMountWithDownstreamListeners();
    const internals = asInternals(scene);
    internals.mountExternalUiOverlay();

    // Establish baseline active-combat sync, then transition to Shop (hidden combat layer)
    internals.syncCombatOverlay(sim.getSnapshot());
    expect(s.combatLayerHidden).toBe(false);

    sim.setPhase('shop');
    s.shopUI = { destroy: vi.fn() };
    internals.syncCombatOverlay(sim.getSnapshot());
    expect(s.combatLayerHidden).toBe(true);
    expect((s.combatLayerEl as FakeElement).classList.contains(COMBAT_HUD_HIDDEN_CLASS)).toBe(true);

    // Every combat overlay hotkey is stopped via stopImmediatePropagation() WITHOUT preventDefault()
    for (const [key, code] of BLOCKED_HOTKEYS) {
      stub.hudKeydownSpy.mockClear();
      stub.handKeydownSpy.mockClear();
      const ev = makeKeyboardEvent(key, code, dom.body);
      dom.win.dispatch('keydown', ev);

      expect(ev.immediatePropagationStopped, `key "${key}" must be gated`).toBe(true);
      expect(ev.stopImmediatePropagation).toHaveBeenCalledTimes(1);
      expect(ev.defaultPrevented, `key "${key}" must not call preventDefault()`).toBe(false);
      expect(stub.hudKeydownSpy).not.toHaveBeenCalled();
      expect(stub.handKeydownSpy).not.toHaveBeenCalled();
    }

    // Global contextmenu is also stopped via stopImmediatePropagation() WITHOUT preventDefault()
    stub.handContextMenuSpy.mockClear();
    const ctxEv = makeFakeEvent('contextmenu', dom.body);
    dom.win.dispatch('contextmenu', ctxEv);
    expect(ctxEv.immediatePropagationStopped).toBe(true);
    expect(ctxEv.stopImmediatePropagation).toHaveBeenCalledTimes(1);
    expect(ctxEv.defaultPrevented).toBe(false);
    expect(stub.handContextMenuSpy).not.toHaveBeenCalled();

    // Escape MUST pass through so ShopUI / CodexModalUI / SettingsModalUI Esc close keeps working
    stub.hudKeydownSpy.mockClear();
    stub.handKeydownSpy.mockClear();
    const escEv = makeKeyboardEvent('Escape', 'Escape', dom.body);
    dom.win.dispatch('keydown', escEv);
    expect(escEv.immediatePropagationStopped).toBe(false);
    expect(escEv.defaultPrevented).toBe(false);
    expect(stub.hudKeydownSpy).toHaveBeenCalledTimes(1);
    expect(stub.handKeydownSpy).toHaveBeenCalledTimes(1);

    // Events targeting INPUT / TEXTAREA / SELECT MUST NOT be blocked
    for (const tag of ['input', 'textarea', 'select'] as const) {
      const fieldEl = dom.doc.createElement(tag);
      for (const [key, code] of [
        ['Tab', 'Tab'],
        ['1', 'Digit1'],
        ['e', 'KeyE'],
        ['q', 'KeyQ'],
      ] as const) {
        stub.hudKeydownSpy.mockClear();
        stub.handKeydownSpy.mockClear();
        const fieldKeyEv = makeKeyboardEvent(key, code, fieldEl);
        dom.win.dispatch('keydown', fieldKeyEv);

        expect(
          fieldKeyEv.immediatePropagationStopped,
          `${fieldEl.tagName} key "${key}" must not be blocked`,
        ).toBe(false);
        expect(fieldKeyEv.defaultPrevented).toBe(false);
        expect(stub.hudKeydownSpy).toHaveBeenCalledTimes(1);
        expect(stub.handKeydownSpy).toHaveBeenCalledTimes(1);
      }

      stub.handContextMenuSpy.mockClear();
      const fieldCtxEv = makeFakeEvent('contextmenu', fieldEl);
      dom.win.dispatch('contextmenu', fieldCtxEv);
      expect(fieldCtxEv.immediatePropagationStopped).toBe(false);
      expect(fieldCtxEv.defaultPrevented).toBe(false);
      expect(stub.handContextMenuSpy).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    {
      label: '0.42s dawn window (phase=shop, shopUI=null)',
      phase: 'shop' as GamePhase,
      setup: (s: Record<string, unknown>) => {
        s.shopUI = null;
        s.shopOpenDelayTimer = 0.42;
      },
    },
    {
      label: 'RunResult (victory)',
      phase: 'victory' as GamePhase,
      setup: (s: Record<string, unknown>) => {
        s.runResultUI = { destroy: vi.fn() };
      },
    },
    {
      label: 'RunResult (defeat)',
      phase: 'defeat' as GamePhase,
      setup: (s: Record<string, unknown>) => {
        s.runResultUI = { destroy: vi.fn() };
      },
    },
    {
      label: 'post-run WalkerSelect (phase=defeat)',
      phase: 'defeat' as GamePhase,
      setup: (s: Record<string, unknown>) => {
        s.walkerSelectUI = { destroy: vi.fn() };
      },
    },
    {
      label: 'WalkerSelect over combat phase',
      phase: 'combat' as GamePhase,
      setup: (s: Record<string, unknown>) => {
        s.walkerSelectUI = { destroy: vi.fn() };
      },
    },
  ])(
    'gates Tab/1/e/q/contextmenu during $label and restores normal pass-through when combatLayerHidden flips back to false',
    ({ phase, setup }) => {
      const { scene, s, sim, dom } = buildArenaSceneHarness({
        seed: `r701-state-${phase}`,
        initialPhase: 'combat',
        preMountCombatLayer: false,
      });
      vi.stubGlobal('window', dom.win);
      vi.stubGlobal('document', dom.doc);

      const stub = stubOverlayMountWithDownstreamListeners();
      const internals = asInternals(scene);
      internals.mountExternalUiOverlay();
      internals.syncCombatOverlay(sim.getSnapshot());

      // Enter hidden state
      sim.setPhase(phase);
      setup(s);
      internals.syncCombatOverlay(sim.getSnapshot());
      expect(s.combatLayerHidden).toBe(true);

      for (const [key, code] of [
        ['Tab', 'Tab'],
        ['1', 'Digit1'],
        ['e', 'KeyE'],
        ['q', 'KeyQ'],
      ] as const) {
        stub.hudKeydownSpy.mockClear();
        stub.handKeydownSpy.mockClear();
        const ev = makeKeyboardEvent(key, code, dom.body);
        dom.win.dispatch('keydown', ev);
        expect(ev.immediatePropagationStopped).toBe(true);
        expect(ev.defaultPrevented).toBe(false);
        expect(stub.hudKeydownSpy).not.toHaveBeenCalled();
        expect(stub.handKeydownSpy).not.toHaveBeenCalled();
      }

      stub.handContextMenuSpy.mockClear();
      const hiddenCtx = makeFakeEvent('contextmenu', dom.body);
      dom.win.dispatch('contextmenu', hiddenCtx);
      expect(hiddenCtx.immediatePropagationStopped).toBe(true);
      expect(hiddenCtx.defaultPrevented).toBe(false);
      expect(stub.handContextMenuSpy).not.toHaveBeenCalled();

      // Return to active combat -> combatLayerHidden === false -> events pass through normally
      sim.setPhase('combat');
      s.shopUI = null;
      s.runResultUI = null;
      s.walkerSelectUI = null;
      s.shopOpenDelayTimer = 0;
      internals.syncCombatOverlay(sim.getSnapshot());
      expect(s.combatLayerHidden).toBe(false);

      for (const [key, code] of [
        ['Tab', 'Tab'],
        ['1', 'Digit1'],
        ['e', 'KeyE'],
        ['q', 'KeyQ'],
      ] as const) {
        stub.hudKeydownSpy.mockClear();
        stub.handKeydownSpy.mockClear();
        const ev = makeKeyboardEvent(key, code, dom.body);
        dom.win.dispatch('keydown', ev);
        expect(ev.immediatePropagationStopped).toBe(false);
        expect(ev.defaultPrevented).toBe(false);
        expect(stub.hudKeydownSpy).toHaveBeenCalledTimes(1);
        expect(stub.handKeydownSpy).toHaveBeenCalledTimes(1);
      }

      stub.handContextMenuSpy.mockClear();
      const activeCtx = makeFakeEvent('contextmenu', dom.body);
      dom.win.dispatch('contextmenu', activeCtx);
      expect(activeCtx.immediatePropagationStopped).toBe(false);
      expect(activeCtx.defaultPrevented).toBe(false);
      expect(stub.handContextMenuSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('registers hidden-combat gate listeners ahead of overlay.mount() downstream listeners and removes them in cleanup()', () => {
    const { scene, dom } = buildArenaSceneHarness({
      seed: 'r701-listener-lifecycle',
      initialPhase: 'combat',
      preMountCombatLayer: false,
    });
    vi.stubGlobal('window', dom.win);
    vi.stubGlobal('document', dom.doc);

    const stub = stubOverlayMountWithDownstreamListeners();
    const internals = asInternals(scene);
    internals.mountExternalUiOverlay();

    const keydownOrder = dom.win.getExecutionOrder('keydown');
    const hudIdx = keydownOrder.findIndex((entry) => entry.listener === stub.hudKeydownListener);
    const handIdx = keydownOrder.findIndex((entry) => entry.listener === stub.handKeydownListener);
    expect(hudIdx).toBeGreaterThanOrEqual(0);
    expect(handIdx).toBeGreaterThanOrEqual(0);

    const gateKeydownIdx = keydownOrder.findIndex(
      (entry) =>
        entry.listener !== stub.hudKeydownListener &&
        entry.listener !== stub.handKeydownListener,
    );
    expect(gateKeydownIdx).toBeGreaterThanOrEqual(0);
    expect(gateKeydownIdx).toBeLessThan(Math.min(hudIdx, handIdx));

    const ctxOrder = dom.win.getExecutionOrder('contextmenu');
    const handCtxIdx = ctxOrder.findIndex(
      (entry) => entry.listener === stub.handContextMenuListener,
    );
    expect(handCtxIdx).toBeGreaterThanOrEqual(0);

    const gateCtxIdx = ctxOrder.findIndex(
      (entry) => entry.listener !== stub.handContextMenuListener,
    );
    expect(gateCtxIdx).toBeGreaterThanOrEqual(0);
    expect(gateCtxIdx).toBeLessThan(handCtxIdx);

    // cleanup() unregisters both gate listeners (and overlay.destroy() removes downstream stub listeners)
    internals.cleanup();
    expect(dom.win.listenerCount('keydown')).toBe(0);
    expect(dom.win.listenerCount('contextmenu')).toBe(0);
  });

  it('advanceToNextNightDirect() clears stale overlay hand selection silently and resets overlaySelectedCount to 0', () => {
    const { scene, s, sim, clearSelectionSpy, playCardSelectSpy } = buildArenaSceneHarness({
      seed: 'r701-advance-night-clear-selection',
      initialPhase: 'shop',
      night: 1,
    });

    s.overlaySelectedCount = 3;
    s.selectedCardIds = ['stale-card-1', 'stale-card-2'];
    s.pendingOverlayCastIds = ['stale-card-1', 'stale-card-2'];

    asInternals(scene).advanceToNextNightDirect();

    expect(sim.getPhase()).toBe('combat');
    expect(sim.getSnapshot().night).toBe(2);
    expect(clearSelectionSpy).toHaveBeenCalledTimes(1);
    expect(s.overlaySelectedCount).toBe(0);
    expect(s.selectedCardIds).toEqual([]);
    expect(s.pendingOverlayCastIds).toEqual([]);
    expect(playCardSelectSpy).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// [R7-05 P2] 1-frame RunResult F9 replay meta-loss guard & meta save flush
// ---------------------------------------------------------------------------

describe('[R7-05 P2] 1-frame RunResult F9 replay meta-loss guard & deferred meta save flush', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['victory', 'defeat'] as const)(
    'rejects F9 in handleKeyDown during the 1-frame %s gap (runResultUI === null, uiRoot !== null) so pendingReplayToggle stays false',
    (targetPhase) => {
      const { scene, s, dom } = buildArenaSceneHarness({
        seed: `r705-f9-gap-${targetPhase}`,
        initialPhase: targetPhase,
        night: targetPhase === 'victory' ? 20 : 3,
      });
      s.runResultUI = null;
      s.uiRoot = dom.uiRoot;
      s.replayPlayer = null;
      s.shopOpenDelayTimer = 0;
      s.pendingReplayToggle = false;

      const f9Event = makeKeyboardEvent('F9', 'F9', dom.body);
      asInternals(scene).handleKeyDown(f9Event as unknown as KeyboardEvent);

      expect(s.pendingReplayToggle).toBe(false);
    },
  );

  it.each(['victory', 'defeat'] as const)(
    'prioritizes openRunResult (or drops pendingReplayToggle) on Frame T+1 %s update() when pendingReplayToggle was queued before the lethal tick so finalizeRunWithMeta() is not skipped',
    (targetPhase) => {
      vi.useFakeTimers();
      const seed = `r705-prequeued-f9-${targetPhase}`;
      const storage = createMemoryStorage();
      const { scene, s, dom } = buildArenaSceneHarness({
        seed,
        initialPhase: targetPhase,
        night: targetPhase === 'victory' ? 20 : 3,
        initialTick: 10,
        storage,
      });
      vi.stubGlobal('window', dom.win);
      vi.stubGlobal('document', dom.doc);

      const recorder = new ReplayRecorder(seed, 'lantern_bearer');
      for (let t = 1; t <= 10; t++) {
        recorder.record(t, { moveX: 0, moveY: 0, dash: false });
      }
      s.recorder = recorder;
      s.runResultUI = null;
      s.uiRoot = dom.uiRoot;
      s.replayPlayer = null;
      s.runMetaFinalized = false;
      s.isDebugOverrideRun = false;
      s.pendingReplayToggle = true;

      const openRunResultSpy = vi.spyOn(
        scene as unknown as { openRunResult: (snap: CombatSnapshot) => void },
        'openRunResult',
      );

      scene.update(1016, 16);

      expect(openRunResultSpy).toHaveBeenCalledTimes(1);
      expect(s.runMetaFinalized).toBe(true);
      expect((s.metaSave as MetaSaveData).lifetimeStats.totalRuns).toBe(1);
      expect((s.metaSave as MetaSaveData).lifetimeStats.totalVictories).toBe(
        targetPhase === 'victory' ? 1 : 0,
      );
      expect(s.pendingReplayToggle).toBe(false);
    },
  );

  it('startReplay() flushes pendingMetaSaveToFlush (inkwick_meta_save_v1) synchronously to storage before starting replay with zero duplicate write', () => {
    vi.useFakeTimers();
    const seed = 'r705-start-replay-flush';
    const storage = createMemoryStorage();
    const callOrder: string[] = [];
    const originalSetItem = storage.setItem.bind(storage);
    const setItemSpy = vi
      .spyOn(storage, 'setItem')
      .mockImplementation((key: string, value: string) => {
        if (key === META_SAVE_KEY) {
          callOrder.push('meta_save');
        }
        originalSetItem(key, value);
      });

    const { scene, s, sim, dom, setReplayModeSpy } = buildArenaSceneHarness({
      seed,
      initialPhase: 'victory',
      night: 20,
      storage,
    });
    setReplayModeSpy.mockImplementation(() => {
      callOrder.push('replay_mode');
    });
    vi.stubGlobal('window', dom.win);
    vi.stubGlobal('document', dom.doc);

    const internals = asInternals(scene);
    internals.openRunResult(sim.getSnapshot());
    expect(s.pendingMetaSaveToFlush).not.toBeNull();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

    const recording: ReplayRecording = {
      version: 1,
      seed,
      walkerId: 'lantern_bearer',
      totalTicks: 5,
      entries: [{ tick: 1, moveX: 0, moveY: 0 }],
    };
    const started = internals.startReplay(recording, null);
    expect(started).toBe(true);

    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
    expect(callOrder.indexOf('meta_save')).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf('meta_save')).toBeLessThan(callOrder.indexOf('replay_mode'));
    expect(s.pendingMetaSaveToFlush).toBeNull();

    const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveData;
    expect(persisted.lifetimeStats.totalRuns).toBe(1);
    expect(persisted.lifetimeStats.totalVictories).toBe(1);

    vi.runAllTimers();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
  });

  it('handleVisibilityChange flushes pendingMetaSaveToFlush synchronously when document.visibilityState becomes hidden (and not while visible)', () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const setItemSpy = vi.spyOn(storage, 'setItem');

    const { scene, s, sim, dom, setBgmTabHiddenSpy } = buildArenaSceneHarness({
      seed: 'r705-visibilitychange-flush',
      initialPhase: 'defeat',
      night: 4,
      storage,
    });
    vi.stubGlobal('window', dom.win);
    vi.stubGlobal('document', dom.doc);

    const internals = asInternals(scene);
    internals.openRunResult(sim.getSnapshot());
    expect(s.pendingMetaSaveToFlush).not.toBeNull();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

    // While still visible, deferred save stays queued
    dom.doc.visibilityState = 'visible';
    internals.handleVisibilityChange();
    expect(setBgmTabHiddenSpy).toHaveBeenLastCalledWith(false);
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

    // Transitioning to hidden flushes synchronously before tab suspension/discard
    dom.doc.visibilityState = 'hidden';
    internals.handleVisibilityChange();
    expect(setBgmTabHiddenSpy).toHaveBeenLastCalledWith(true);
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
    expect(s.pendingMetaSaveToFlush).toBeNull();

    const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveData;
    expect(persisted.lifetimeStats.totalRuns).toBe(1);

    vi.runAllTimers();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
  });

  it('window pagehide listener flushes pendingMetaSaveToFlush synchronously and cleanup() unregisters the pagehide listener', () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    const setItemSpy = vi.spyOn(storage, 'setItem');

    const { scene, s, sim, dom } = buildArenaSceneHarness({
      seed: 'r705-pagehide-flush',
      initialPhase: 'defeat',
      night: 5,
      storage,
      preMountCombatLayer: false,
    });
    vi.stubGlobal('window', dom.win);
    vi.stubGlobal('document', dom.doc);

    stubOverlayMountWithDownstreamListeners();
    const internals = asInternals(scene);
    internals.mountExternalUiOverlay();
    internals.setupInput();
    internals.registerWindowHooks();

    expect(dom.win.listenerCount('pagehide')).toBeGreaterThanOrEqual(1);

    internals.openRunResult(sim.getSnapshot());
    expect(s.pendingMetaSaveToFlush).not.toBeNull();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(0);

    dom.win.dispatch('pagehide', makeFakeEvent('pagehide', dom.doc));

    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);
    expect(s.pendingMetaSaveToFlush).toBeNull();

    const persisted = JSON.parse(storage.getItem(META_SAVE_KEY)!) as MetaSaveData;
    expect(persisted.lifetimeStats.totalRuns).toBe(1);

    vi.runAllTimers();
    expect(setItemSpy.mock.calls.filter(([k]) => k === META_SAVE_KEY)).toHaveLength(1);

    internals.cleanup();
    expect(dom.win.listenerCount('pagehide')).toBe(0);
  });
});
