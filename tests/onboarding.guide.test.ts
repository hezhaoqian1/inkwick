import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    BlendModes: {
      ADD: 1,
    },
  },
}));

import {
  computeUiRootViewportTransform,
  createWickLayoutFingerprint,
  formatShopErrorMessage,
  planOverlayRectMeasurements,
  resolveDeferredOverlayCastIndices,
  resolveNightShopConfigForRun,
  resolveReplayCancelShopState,
  shouldPauseCombatForOverlay,
  shouldResetOnboardingOnReplayCancel,
  syncWickLayoutFingerprint,
} from '../src/scenes/ArenaScene';
import { CombatSim } from '../src/sim/combat';
import { SeededRng } from '../src/sim/core';
import {
  createDefaultMetaSave,
  createRunSessionSetup,
  formatUtcDateKey,
} from '../src/sim/meta';
import {
  buyAddCard,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyTuneCardRank,
  createInitialShopPlayer,
  getAddCardPrice,
  getCurrentRerollPrice,
  getIncineratePrice,
  openNightShop,
  pickCardFromPack,
  rerollShop,
  type ShopPlayerSnapshot,
} from '../src/sim/shop';
import {
  COMBAT_HUD_HIDDEN_CLASS,
  ONBOARDING_HAND_HIDDEN_CLASS,
  ONBOARDING_HAND_MANAGED_CLASS,
  ONBOARDING_STORAGE_KEY,
  ONBOARDING_STYLE_ELEMENT_ID,
  ONBOARDING_WICKS_HIDDEN_CLASS,
  OnboardingGuideController,
  OnboardingSlipUI,
  injectOnboardingStyles,
  readOnboardingCompleted,
  resolveOnboardingEnabled,
  writeOnboardingCompleted,
  type OnboardingStorageLike,
  type OnboardingUpdateContext,
} from '../src/scenes/OnboardingGuide';

function createMemoryStorage(initial: Record<string, string> = {}): OnboardingStorageLike & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

function makeCtx(
  overrides: Partial<OnboardingUpdateContext> = {},
): OnboardingUpdateContext {
  return {
    phase: 'combat',
    night: 1,
    nightElapsedSec: 0,
    dt: 0,
    playerMovedDist: 0,
    dashedCount: 0,
    castsThisNight: 0,
    lastCastHandType: null,
    hasWicks: false,
    modalOpen: false,
    replaying: false,
    ...overrides,
  };
}

// --- Lightweight pure-Node DOM harness for OnboardingSlipUI tests ---

interface FakeTextNode {
  readonly nodeType: 3;
  textContent: string;
}

class FakeClassList {
  private readonly set = new Set<string>();
  mutationCount = 0;

  setFromString(raw: string): void {
    this.set.clear();
    for (const token of raw.split(/\s+/)) {
      if (token.length > 0) this.set.add(token);
    }
  }

  toString(): string {
    return Array.from(this.set).join(' ');
  }

  contains(token: string): boolean {
    return this.set.has(token);
  }

  add(...tokens: string[]): void {
    for (const token of tokens) {
      if (!this.set.has(token)) {
        this.set.add(token);
        this.mutationCount += 1;
      }
    }
  }

  remove(...tokens: string[]): void {
    for (const token of tokens) {
      if (this.set.delete(token)) {
        this.mutationCount += 1;
      }
    }
  }

  toggle(token: string, force?: boolean): boolean {
    const next = force === undefined ? !this.set.has(token) : force;
    if (next) {
      this.add(token);
    } else {
      this.remove(token);
    }
    return next;
  }
}

class FakeElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly ownerDocument: FakeDocument;
  readonly classList = new FakeClassList();
  readonly attributes = new Map<string, string>();
  readonly children: (FakeElement | FakeTextNode)[] = [];
  readonly listeners = new Map<
    string,
    ((e: { stopPropagation: () => void; preventDefault: () => void }) => void)[]
  >();
  parentNode: FakeElement | null = null;
  id = '';
  type = '';
  tabIndex = 0;
  blurCount = 0;
  styleOpacityReads = 0;
  styleOpacityWrites = 0;
  private _opacity = '';
  readonly style: { opacity: string };

  private _textContent = '';
  textWriteCount = 0;
  attrWriteCount = 0;
  replaceChildrenCount = 0;

  constructor(doc: FakeDocument, tag: string) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
    const self = this;
    this.style = {
      get opacity(): string {
        self.styleOpacityReads += 1;
        return self._opacity;
      },
      set opacity(v: string) {
        self.styleOpacityWrites += 1;
        self._opacity = v;
      },
    };
  }

  get innerHTML(): string {
    throw new Error('innerHTML read is forbidden in OnboardingSlipUI');
  }

  set innerHTML(_value: string) {
    throw new Error('innerHTML write is forbidden in OnboardingSlipUI');
  }

  get className(): string {
    return this.classList.toString();
  }

  set className(value: string) {
    this.classList.setFromString(value);
  }

  get textContent(): string {
    if (this.children.length > 0) {
      return this.children.map((c) => c.textContent).join('');
    }
    return this._textContent;
  }

  set textContent(value: string) {
    this.textWriteCount += 1;
    this.children.length = 0;
    this._textContent = value;
  }

  setAttribute(name: string, value: string): void {
    this.attrWriteCount += 1;
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild<T extends FakeElement | FakeTextNode>(child: T): T {
    if (child.nodeType === 1) {
      if (child.parentNode) {
        child.remove();
      }
      child.parentNode = this;
    }
    this.children.push(child);
    return child;
  }

  insertBefore<T extends FakeElement | FakeTextNode>(
    child: T,
    ref: FakeElement | FakeTextNode | null,
  ): T {
    if (child.nodeType === 1 && child.parentNode) {
      child.remove();
    }
    if (child.nodeType === 1) {
      child.parentNode = this;
    }
    if (!ref) {
      this.children.push(child);
      return child;
    }
    const idx = this.children.indexOf(ref);
    if (idx < 0) {
      this.children.push(child);
    } else {
      this.children.splice(idx, 0, child);
    }
    return child;
  }

  querySelector(selector: string): FakeElement | null {
    if (selector.startsWith('.')) {
      return this.findByClass(selector.slice(1));
    }
    return null;
  }

  append(...nodes: (FakeElement | FakeTextNode)[]): void {
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  replaceChildren(...nodes: (FakeElement | FakeTextNode)[]): void {
    this.replaceChildrenCount += 1;
    for (const c of this.children) {
      if (c.nodeType === 1) c.parentNode = null;
    }
    this.children.length = 0;
    this._textContent = '';
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
  }

  blur(): void {
    this.blurCount += 1;
  }

  addEventListener(
    event: string,
    handler: (e: { stopPropagation: () => void; preventDefault: () => void }) => void,
  ): void {
    const list = this.listeners.get(event) ?? [];
    list.push(handler);
    this.listeners.set(event, list);
  }

  dispatch(event: string): { stopped: boolean; prevented: boolean } {
    let stopped = false;
    let prevented = false;
    const fakeEvent = {
      stopPropagation: () => {
        stopped = true;
      },
      preventDefault: () => {
        prevented = true;
      },
    };
    for (const fn of this.listeners.get(event) ?? []) {
      fn(fakeEvent);
    }
    return { stopped, prevented };
  }

  findById(id: string): FakeElement | null {
    if (this.id === id) return this;
    for (const child of this.children) {
      if (child.nodeType === 1) {
        const found = child.findById(id);
        if (found) return found;
      }
    }
    return null;
  }

  findByClass(cls: string): FakeElement | null {
    if (this.classList.contains(cls)) return this;
    for (const child of this.children) {
      if (child.nodeType === 1) {
        const found = child.findByClass(cls);
        if (found) return found;
      }
    }
    return null;
  }

  collectMutationTotal(): number {
    let total =
      this.classList.mutationCount +
      this.textWriteCount +
      this.attrWriteCount +
      this.replaceChildrenCount;
    for (const child of this.children) {
      if (child.nodeType === 1) {
        total += child.collectMutationTotal();
      }
    }
    return total;
  }
}

class FakeDocument {
  readonly documentElement: FakeElement;
  readonly head: FakeElement;
  readonly body: FakeElement;

  constructor() {
    this.documentElement = new FakeElement(this, 'html');
    this.head = new FakeElement(this, 'head');
    this.body = new FakeElement(this, 'body');
    this.documentElement.append(this.head, this.body);
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  createTextNode(text: string): FakeTextNode {
    return { nodeType: 3, textContent: text };
  }

  getElementById(id: string): FakeElement | null {
    return this.documentElement.findById(id);
  }
}

// =========================================================================
// 1. Storage & Activation Rules
// =========================================================================

describe('Onboarding storage & activation resolution', () => {
  it('enables for fresh newcomers without direct combat params and disables once completed', () => {
    const storage = createMemoryStorage();
    expect(
      resolveOnboardingEnabled({
        urlSearch: '',
        storage,
        hasDirectCombatParams: false,
      }),
    ).toBe(true);

    expect(writeOnboardingCompleted(storage, true)).toBe(true);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBe('{"completed":true}');
    expect(readOnboardingCompleted(storage)).toBe(true);

    expect(
      resolveOnboardingEnabled({
        urlSearch: '',
        storage,
        hasDirectCombatParams: false,
      }),
    ).toBe(false);
  });

  it('respects hasDirectCombatParams unless explicitly overridden by ?tutorial', () => {
    const freshStorage = createMemoryStorage();
    const completedStorage = createMemoryStorage({
      [ONBOARDING_STORAGE_KEY]: JSON.stringify({ completed: true }),
    });

    // Direct combat params disable onboarding by default
    expect(
      resolveOnboardingEnabled({
        urlSearch: '?seed=test&night=1',
        storage: freshStorage,
        hasDirectCombatParams: true,
      }),
    ).toBe(false);

    // ?tutorial=1 / ?tutorial=true ALWAYS enable (even with completed=true & direct combat params)
    for (const search of [
      '?tutorial=1',
      '?tutorial=true',
      '?seed=abc&tutorial=TRUE',
      'tutorial=1',
      '?tutorial=%20true%20',
    ]) {
      expect(
        resolveOnboardingEnabled({
          urlSearch: search,
          storage: completedStorage,
          hasDirectCombatParams: true,
        }),
      ).toBe(true);
    }

    // ?tutorial=0 / ?tutorial=false ALWAYS disable (even for fresh newcomer)
    for (const search of ['?tutorial=0', '?tutorial=false', '?tutorial=FALSE', 'tutorial=0']) {
      expect(
        resolveOnboardingEnabled({
          urlSearch: search,
          storage: freshStorage,
          hasDirectCombatParams: false,
        }),
      ).toBe(false);
    }

    // Unknown tutorial value falls back to default rule
    expect(
      resolveOnboardingEnabled({
        urlSearch: '?tutorial=maybe',
        storage: freshStorage,
        hasDirectCombatParams: false,
      }),
    ).toBe(true);
  });

  it('safely tolerates malformed JSON, wrong types, missing storage, and throwing storage', () => {
    expect(readOnboardingCompleted(null)).toBe(false);
    expect(readOnboardingCompleted(undefined)).toBe(false);
    expect(writeOnboardingCompleted(null, true)).toBe(false);

    for (const badPayload of [
      '{not-json',
      'null',
      '[]',
      '"true"',
      '{"completed":"true"}',
      '{"completed":1}',
      '{"completed":false}',
    ]) {
      const storage = createMemoryStorage({ [ONBOARDING_STORAGE_KEY]: badPayload });
      expect(readOnboardingCompleted(storage)).toBe(false);
    }

    const throwingStorage: OnboardingStorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(readOnboardingCompleted(throwingStorage)).toBe(false);
    expect(writeOnboardingCompleted(throwingStorage, true)).toBe(false);
    expect(
      resolveOnboardingEnabled({
        urlSearch: '',
        storage: throwingStorage,
        hasDirectCombatParams: false,
      }),
    ).toBe(true);
  });
});

// =========================================================================
// 2. Full 3-Night Progressive State Machine
// =========================================================================

describe('OnboardingGuideController 3-night progression', () => {
  it('progresses smoothly across Night 1 -> Shop 1 -> Night 2 -> Shop 2 -> Night 3 and persists completion', () => {
    const storage = createMemoryStorage();
    const ctrl = new OnboardingGuideController({ enabled: true, storage });

    // --- Night 1: n1_move ---
    let view = ctrl.update(makeCtx({ night: 1, phase: 'combat', nightElapsedSec: 0, dt: 0 }));
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_move');
    expect(view.tag).toBe('初夜 · 身法');
    expect(view.text).toContain('WASD');
    expect(view.placement).toBe('combat-top');
    expect(view.hideHandDock).toBe(true);
    expect(view.handJustRevealed).toBe(false);
    expect(view.offsetForWicks).toBe(false);

    // Moving >= 65px early must wait until stageAge >= 2.2s
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 2.1, dt: 2.1, playerMovedDist: 120 }),
    );
    expect(view.stage).toBe('n1_move');
    expect(view.hideHandDock).toBe(true);

    // Reaching stageAge >= 2.2s advances to n1_dash
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 2.2, dt: 0.1, playerMovedDist: 120 }),
    );
    expect(view.stage).toBe('n1_dash');
    expect(view.tag).toBe('初夜 · 冲刺');
    expect(view.text).toContain('Space');
    expect(view.hideHandDock).toBe(true);
    expect(view.handJustRevealed).toBe(false);

    // Dashing before nightElapsedSec >= 5.2s keeps hand hidden
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 5.1, dt: 2.9, playerMovedDist: 200, dashedCount: 1 }),
    );
    expect(view.stage).toBe('n1_dash');
    expect(view.hideHandDock).toBe(true);
    expect(view.handJustRevealed).toBe(false);

    // Crossing nightElapsedSec >= 5.2s (with dashedCount > 0 and stageAge >= 1.8) reveals hand BEFORE 8/8 burnout!
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 5.2, dt: 0.1, playerMovedDist: 210, dashedCount: 1 }),
    );
    expect(view.stage).toBe('n1_hand_reveal');
    expect(view.tag).toBe('初夜 · 符牌初现');
    expect(view.text).toContain('1–8');
    expect(view.text).toContain('E');
    expect(view.visible).toBe(true);
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(true);

    // Next frame: handJustRevealed is strictly single-frame edge pulse
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 8.6, dt: 0.1, dashedCount: 1, castsThisNight: 0 }),
    );
    expect(view.stage).toBe('n1_hand_reveal');
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(false);

    // Casting a card in Night 1 immediately fades n1_hand_reveal
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 10.0,
        dt: 1.4,
        dashedCount: 1,
        castsThisNight: 1,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);
    expect(view.completed).toBe(false);

    // Remains hidden for the rest of Night 1 combat (does not loop)
    view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 25.0, dt: 15.0, castsThisNight: 2 }));
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();

    // --- Night 1 -> Night 2 Shop ---
    view = ctrl.update(makeCtx({ phase: 'shop', night: 1, dt: 0.5 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_shop');
    expect(view.tag).toBe('初入夜市');
    expect(view.placement).toBe('shop-bottom');
    expect(view.offsetForWicks).toBe(false);
    expect(view.text).toContain('右上角');

    // --- Night 2 Combat: n2_cast -> n2_feedback (made hand) ---
    view = ctrl.update(makeCtx({ phase: 'combat', night: 2, nightElapsedSec: 0, dt: 0.1 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n2_cast');
    expect(view.tag).toBe('次夜 · 出牌施法');
    expect(view.text).toContain('凑对子伤害更高');
    expect(view.placement).toBe('combat-top');
    expect(view.hideHandDock).toBe(false);

    // Casting a pair triggers positive feedback
    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        nightElapsedSec: 3.0,
        dt: 2.9,
        castsThisNight: 1,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.stage).toBe('n2_feedback');
    expect(view.tag).toBe('成牌增威');
    expect(view.text).toBe('漂亮！成牌威力远胜散牌；满 8 张手牌时最左牌会燃尽');

    // Still visible at 7.4s, auto-fades at 7.5s
    view = ctrl.update(
      makeCtx({ phase: 'combat', night: 2, nightElapsedSec: 10.4, dt: 7.4, castsThisNight: 1, lastCastHandType: 'pair' }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n2_feedback');

    view = ctrl.update(
      makeCtx({ phase: 'combat', night: 2, nightElapsedSec: 10.5, dt: 0.1, castsThisNight: 1, lastCastHandType: 'pair' }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.active).toBe(true);

    // --- Night 2 -> Night 3 Shop ---
    view = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.5 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n2_shop_wicks');
    expect(view.tag).toBe('二夜夜市 · 灯芯与改牌');
    expect(view.text).toContain('2 / 3 / 5');
    expect(view.placement).toBe('shop-bottom');

    // --- Night 3 Combat: n3_wicks adapts copy when wick bar is empty vs equipped ---
    const viewEmptyWicks = ctrl.update(
      makeCtx({ phase: 'combat', night: 3, nightElapsedSec: 0, dt: 0.05, hasWicks: false }),
    );
    expect(viewEmptyWicks.visible).toBe(true);
    expect(viewEmptyWicks.stage).toBe('n3_wicks');
    expect(viewEmptyWicks.tag).toBe('三夜 · 夜市灯芯');
    expect(viewEmptyWicks.text).toContain('空');
    expect(viewEmptyWicks.text).toContain('夜市');
    expect(viewEmptyWicks.offsetForWicks).toBe(false);

    // With wicks equipped -> standard left-to-right trigger copy & offsetForWicks: true
    view = ctrl.update(
      makeCtx({ phase: 'combat', night: 3, nightElapsedSec: 0.05, dt: 0.05, hasWicks: true }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n3_wicks');
    expect(view.tag).toBe('三夜 · 灯芯联动');
    expect(view.text).toContain('从左到右');
    expect(view.placement).toBe('combat-top');
    expect(view.offsetForWicks).toBe(true);
    expect(view.completed).toBe(false);

    // Still visible at 10.4s
    view = ctrl.update(
      makeCtx({ phase: 'combat', night: 3, nightElapsedSec: 10.4, dt: 10.3, hasWicks: true }),
    );
    expect(view.visible).toBe(true);
    expect(view.completed).toBe(false);

    // Completes cleanly at 10.5s and persists completion
    view = ctrl.update(
      makeCtx({ phase: 'combat', night: 3, nightElapsedSec: 10.5, dt: 0.1, hasWicks: true }),
    );
    expect(view.active).toBe(false);
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.completed).toBe(true);
    expect(readOnboardingCompleted(storage)).toBe(true);
  });

  it('handles 60Hz fixed-step passive/timeout fallbacks across Night 1 and Night 2', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });
    const dt = 1 / 60;
    let elapsed = 0;

    // Step Night 1 with ZERO movement, ZERO dashes, ZERO casts
    const stagesSeen: string[] = [];
    let revealFrames = 0;

    for (let tick = 0; tick < 60 * 24; tick++) {
      const view = ctrl.update(
        makeCtx({
          phase: 'combat',
          night: 1,
          nightElapsedSec: elapsed,
          dt,
        }),
      );
      if (view.stage && stagesSeen[stagesSeen.length - 1] !== view.stage) {
        stagesSeen.push(view.stage);
      }
      if (view.handJustRevealed) {
        revealFrames += 1;
        // Must reveal at ~9.5s timeout (pre-late-burnout)
        expect(elapsed).toBeGreaterThanOrEqual(9.45);
        expect(elapsed).toBeLessThanOrEqual(9.6);
      }
      elapsed += dt;
    }

    expect(stagesSeen).toEqual(['n1_move', 'n1_dash', 'n1_hand_reveal']);
    expect(revealFrames).toBe(1);
    expect(ctrl.getViewState().visible).toBe(false);
    expect(ctrl.getViewState().hideHandDock).toBe(false);

    // Night 2: passive player never casts -> times out at 16.0s into tip feedback, fades 7.5s later
    let n2Elapsed = 0;
    let enteredFeedbackAt: number | null = null;
    let fadedAt: number | null = null;

    for (let tick = 0; tick < 60 * 26; tick++) {
      const view = ctrl.update(
        makeCtx({
          phase: 'combat',
          night: 2,
          nightElapsedSec: n2Elapsed,
          dt,
          castsThisNight: 0,
          lastCastHandType: null,
        }),
      );
      if (view.stage === 'n2_feedback' && enteredFeedbackAt === null) {
        enteredFeedbackAt = n2Elapsed;
        expect(view.tag).toBe('凑牌诀窍');
        expect(view.text).toContain('凑对子');
        expect(view.text).toContain('顺手换牌');
      }
      if (enteredFeedbackAt !== null && !view.visible && fadedAt === null) {
        fadedAt = n2Elapsed;
      }
      n2Elapsed += dt;
    }

    expect(enteredFeedbackAt).not.toBeNull();
    expect(enteredFeedbackAt!).toBeGreaterThanOrEqual(15.95);
    expect(enteredFeedbackAt!).toBeLessThanOrEqual(16.05);
    expect(fadedAt).not.toBeNull();
    expect(fadedAt! - enteredFeedbackAt!).toBeGreaterThanOrEqual(7.45);
    expect(fadedAt! - enteredFeedbackAt!).toBeLessThanOrEqual(7.55);
  });

  it('enforces n1_dash stageAge >= 1.8s gate even when nightElapsedSec >= 5.2s', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Timeout n1_move at 5.0s -> enters n1_dash at stageAge = 0
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    let view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 5.0, dt: 5.0 }));
    expect(view.stage).toBe('n1_dash');

    // Player dashes at 6.1s (nightElapsedSec >= 5.2, but stageAge is only 1.1 < 1.8)
    view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 6.1, dt: 1.1, dashedCount: 1 }));
    expect(view.stage).toBe('n1_dash');
    expect(view.hideHandDock).toBe(true);

    // At 6.8s (stageAge = 1.8, nightElapsedSec = 6.8 >= 5.2) -> reveals hand!
    view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 6.8, dt: 0.7, dashedCount: 1 }));
    expect(view.stage).toBe('n1_hand_reveal');
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(true);
  });

  it('handles Night 2 high_card tip and upgrades feedback once a made hand is cast', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    ctrl.update(makeCtx({ phase: 'combat', night: 2, dt: 0.5 }));
    let view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 1,
        lastCastHandType: 'high_card',
      }),
    );
    expect(view.stage).toBe('n2_feedback');
    expect(view.tag).toBe('凑牌诀窍');
    expect(view.text).toBe('挑 2 张同点凑对子，牌散多选杂牌顺手换牌；满 8 张最左燃尽');

    // Casting a made hand while feedback is visible upgrades to praise, never downgrades back
    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 2,
        lastCastHandType: 'straight',
      }),
    );
    expect(view.tag).toBe('成牌增威');

    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 3,
        lastCastHandType: 'high_card',
      }),
    );
    expect(view.tag).toBe('成牌增威');
  });

  it('hides cleanly during modalOpen and replaying without advancing stage timers', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    let view = ctrl.update(makeCtx({ night: 1, dt: 1.0, playerMovedDist: 0 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_move');

    // Modal open for 60s must hide slip and NOT expire n1_move
    view = ctrl.update(makeCtx({ night: 1, dt: 60.0, modalOpen: true }));
    expect(view.visible).toBe(false);
    expect(view.hideHandDock).toBe(true);

    // Replaying for 60s must hide slip, NOT expire n1_move, and NOT hide hand dock
    view = ctrl.update(makeCtx({ night: 1, dt: 60.0, replaying: true }));
    expect(view.visible).toBe(false);
    expect(view.hideHandDock).toBe(false);

    // Resuming live combat resumes n1_move with timer intact (stageAge = 1.0 + 1.0 = 2.0 < 7.5)
    view = ctrl.update(makeCtx({ night: 1, dt: 1.0, modalOpen: false, replaying: false }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_move');
    expect(view.hideHandDock).toBe(true);
  });

  it('handles dismissCurrent, dismissAll (with hidden hand release), defeat, night >= 4, and resetForNewRun', () => {
    const storage = createMemoryStorage();
    const ctrl = new OnboardingGuideController({ enabled: true, storage });

    // Start Night 1: n1_move hides hand dock
    let view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0.5, dt: 0.5 }));
    expect(view.stage).toBe('n1_move');
    expect(view.hideHandDock).toBe(true);

    // dismissCurrent hides n1_move slip immediately, but progression still reveals hand on schedule
    ctrl.dismissCurrent();
    expect(ctrl.getViewState().visible).toBe(false);
    view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 1.0, dt: 0.5 }));
    expect(view.visible).toBe(false);
    expect(view.hideHandDock).toBe(true);

    // Advancing to n1_dash shows the next stage normally
    view = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 7.5, dt: 6.5 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_dash');

    // Defeat in Night 1 hides slip WITHOUT marking completed; resetForNewRun restarts from n1_move
    view = ctrl.update(makeCtx({ phase: 'defeat', night: 1, dt: 0.5 }));
    expect(view.visible).toBe(false);
    expect(view.completed).toBe(false);
    expect(readOnboardingCompleted(storage)).toBe(false);

    ctrl.resetForNewRun();
    view = ctrl.update(makeCtx({ phase: 'combat', night: 1, nightElapsedSec: 0, dt: 0.1 }));
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_move');
    expect(view.hideHandDock).toBe(true);

    // dismissAll while hand is hidden MUST emit single-frame handJustRevealed: true so scene unlocks hand!
    ctrl.dismissAll();
    expect(ctrl.isCompleted()).toBe(true);
    expect(readOnboardingCompleted(storage)).toBe(true);

    view = ctrl.update(makeCtx({ phase: 'combat', night: 1, nightElapsedSec: 1.0, dt: 0.9 }));
    expect(view.active).toBe(false);
    expect(view.visible).toBe(false);
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(true);
    expect(view.completed).toBe(true);

    // Next update must clear the one-frame reveal pulse
    view = ctrl.update(makeCtx({ phase: 'combat', night: 1, nightElapsedSec: 1.1, dt: 0.1 }));
    expect(view.handJustRevealed).toBe(false);

    // resetForNewRun() without explicit override stays completed
    ctrl.resetForNewRun();
    view = ctrl.update(makeCtx({ phase: 'combat', night: 1, nightElapsedSec: 0, dt: 0.1 }));
    expect(view.active).toBe(false);
    expect(view.completed).toBe(true);

    // resetForNewRun(true) explicitly restarts onboarding (e.g. ?tutorial=1)
    ctrl.resetForNewRun(true);
    view = ctrl.update(makeCtx({ phase: 'combat', night: 1, nightElapsedSec: 0, dt: 0.1 }));
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_move');

    // Entering Night 4 directly marks completed = true and releases hidden hand
    const storage2 = createMemoryStorage();
    const ctrl2 = new OnboardingGuideController({ enabled: true, storage: storage2 });
    ctrl2.update(makeCtx({ phase: 'combat', night: 1, dt: 0.1 }));
    const n4View = ctrl2.update(makeCtx({ phase: 'combat', night: 4, dt: 0.1 }));
    expect(n4View.active).toBe(false);
    expect(n4View.completed).toBe(true);
    expect(n4View.hideHandDock).toBe(false);
    expect(n4View.handJustRevealed).toBe(true);
    expect(readOnboardingCompleted(storage2)).toBe(true);
  });

  it('guards against negative/NaN inputs, throwing storage on completion, victory, night 3 shop, and n3 dismissCurrent', () => {
    const disabled = new OnboardingGuideController({ enabled: false });
    const vDisabled = disabled.update(makeCtx({ night: 1, dt: 1.0 }));
    expect(vDisabled.active).toBe(false);
    expect(vDisabled.visible).toBe(false);
    expect(vDisabled.hideHandDock).toBe(false);
    expect(vDisabled.handJustRevealed).toBe(false);

    const throwingStorage: OnboardingStorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const active = new OnboardingGuideController({
      enabled: true,
      storage: throwingStorage,
    });
    const vBad = active.update(
      makeCtx({
        night: 1,
        dt: Number.NaN,
        nightElapsedSec: -10,
        playerMovedDist: Number.POSITIVE_INFINITY,
        dashedCount: -3,
        castsThisNight: Number.NaN,
      }),
    );
    expect(vBad.visible).toBe(true);
    expect(vBad.stage).toBe('n1_move');
    expect(vBad.hideHandDock).toBe(true);

    // Reaching Night 3 and dismissing current completes cleanly without throwing on storage error
    const vN3 = active.update(makeCtx({ phase: 'combat', night: 3, dt: 0.2, hasWicks: false }));
    expect(vN3.stage).toBe('n3_wicks');
    expect(vN3.offsetForWicks).toBe(false);
    expect(vN3.handJustRevealed).toBe(true);

    expect(() => active.dismissCurrent()).not.toThrow();
    expect(active.isCompleted()).toBe(true);
    expect(active.isActive()).toBe(false);
    expect(active.getViewState().visible).toBe(false);

    // Entering Night 3 shop or victory also completes onboarding and persists
    const storageN3Shop = createMemoryStorage();
    const ctrlShop3 = new OnboardingGuideController({ enabled: true, storage: storageN3Shop });
    const vShop3 = ctrlShop3.update(makeCtx({ phase: 'shop', night: 3, dt: 0.1 }));
    expect(vShop3.completed).toBe(true);
    expect(vShop3.active).toBe(false);
    expect(readOnboardingCompleted(storageN3Shop)).toBe(true);

    const storageVic = createMemoryStorage();
    const ctrlVic = new OnboardingGuideController({ enabled: true, storage: storageVic });
    const vVic = ctrlVic.update(makeCtx({ phase: 'victory', night: 20, dt: 0.1 }));
    expect(vVic.completed).toBe(true);
    expect(vVic.active).toBe(false);
    expect(readOnboardingCompleted(storageVic)).toBe(true);
  });

  it('does not falsely praise in Night 2 when castsThisNight === 0 despite stale lastCastHandType from Night 1', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Enter Night 2 with stale lastCastHandType: 'pair' carried over from Night 1, but 0 casts in Night 2
    let view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 0.1,
        castsThisNight: 0,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.stage).toBe('n2_cast');

    // Timing out at 16.0s with castsThisNight === 0 MUST show tip copy, NOT made-hand praise
    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 16.0,
        castsThisNight: 0,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.stage).toBe('n2_feedback');
    expect(view.tag).toBe('凑牌诀窍');
    expect(view.text).toContain('凑对子');
    expect(view.text).toContain('顺手换牌');

    // Staying at castsThisNight === 0 during n2_feedback must STILL not upgrade to praise
    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 0,
        lastCastHandType: 'full_house',
      }),
    );
    expect(view.tag).toBe('凑牌诀窍');

    // Once the player actually casts a made hand in Night 2 (castsThisNight >= 1), praise activates
    view = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 1,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.tag).toBe('成牌增威');
  });

  it('protects storage on disabled dismissAll, ignores dismissCurrent while hidden, tracks modalOpen hand hide, and guards invalid night', () => {
    // 1. Disabled controller calling dismissAll() must NOT write completed=true to storage
    const freshStorage = createMemoryStorage();
    const disabledCtrl = new OnboardingGuideController({
      enabled: false,
      storage: freshStorage,
    });
    disabledCtrl.dismissAll();
    expect(readOnboardingCompleted(freshStorage)).toBe(false);
    expect(disabledCtrl.isCompleted()).toBe(false);

    // 2. dismissCurrent() while slip is hidden by modalOpen/replaying must NOT dismiss or complete n3_wicks
    const modalStorage = createMemoryStorage();
    const ctrlModal = new OnboardingGuideController({ enabled: true, storage: modalStorage });
    ctrlModal.update(makeCtx({ phase: 'combat', night: 3, dt: 0.1 }));
    expect(ctrlModal.getViewState().stage).toBe('n3_wicks');
    expect(ctrlModal.getViewState().visible).toBe(true);

    ctrlModal.update(makeCtx({ phase: 'combat', night: 3, dt: 0.5, modalOpen: true }));
    expect(ctrlModal.getViewState().visible).toBe(false);
    ctrlModal.dismissCurrent();
    expect(ctrlModal.isCompleted()).toBe(false);
    expect(readOnboardingCompleted(modalStorage)).toBe(false);

    const resumedN3 = ctrlModal.update(
      makeCtx({ phase: 'combat', night: 3, dt: 0.1, modalOpen: false }),
    );
    expect(resumedN3.visible).toBe(true);
    expect(resumedN3.stage).toBe('n3_wicks');

    // 3. Starting Night 1 behind WalkerSelectUI (modalOpen: true) hides hand dock and records wasHandHidden,
    //    so dismissAll() still releases the hidden hand with single-frame handJustRevealed: true
    const ctrlEarlyModal = new OnboardingGuideController({ enabled: true });
    const vBehindModal = ctrlEarlyModal.update(
      makeCtx({ phase: 'combat', night: 1, dt: 0.1, modalOpen: true }),
    );
    expect(vBehindModal.visible).toBe(false);
    expect(vBehindModal.hideHandDock).toBe(true);

    ctrlEarlyModal.dismissAll();
    const vAfterDismiss = ctrlEarlyModal.update(
      makeCtx({ phase: 'combat', night: 1, dt: 0.1, modalOpen: false }),
    );
    expect(vAfterDismiss.active).toBe(false);
    expect(vAfterDismiss.hideHandDock).toBe(false);
    expect(vAfterDismiss.handJustRevealed).toBe(true);

    // 4. Invalid night (0, -2, NaN, Infinity, fractional 1.5/2.5) hides stale stage cleanly and releases hidden hand
    const ctrlInvalidNight = new OnboardingGuideController({ enabled: true });
    const vN1 = ctrlInvalidNight.update(makeCtx({ phase: 'combat', night: 1, dt: 0.1 }));
    expect(vN1.visible).toBe(true);
    expect(vN1.hideHandDock).toBe(true);

    for (const badNight of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 2.5]) {
      const vBadNight = ctrlInvalidNight.update(
        makeCtx({ phase: 'combat', night: badNight, dt: 0.1 }),
      );
      expect(vBadNight.visible).toBe(false);
      expect(vBadNight.stage).toBeNull();
      expect(vBadNight.hideHandDock).toBe(false);
    }

    // 5. Fractional night (e.g. night: 1.5) directly after hidden Night 1 must NOT pin n1_move and MUST release hidden hand
    const ctrlFractionalNight = new OnboardingGuideController({ enabled: true });
    const vFracN1 = ctrlFractionalNight.update(makeCtx({ phase: 'combat', night: 1, dt: 0.1 }));
    expect(vFracN1.visible).toBe(true);
    expect(vFracN1.stage).toBe('n1_move');
    expect(vFracN1.hideHandDock).toBe(true);

    const vFracInvalid = ctrlFractionalNight.update(
      makeCtx({ phase: 'combat', night: 1.5, dt: 0.1 }),
    );
    expect(vFracInvalid.active).toBe(true);
    expect(vFracInvalid.visible).toBe(false);
    expect(vFracInvalid.stage).toBeNull();
    expect(vFracInvalid.hideHandDock).toBe(false);
    expect(vFracInvalid.handJustRevealed).toBe(true);
    expect(vFracInvalid.completed).toBe(false);

    // 6. Disabling for a foreign/daily run via resetForNewRun(false) must NOT write completed to storage,
    //    allowing a subsequent standard run to resume onboarding cleanly
    const dailyStorage = createMemoryStorage();
    const ctrlDailySwitch = new OnboardingGuideController({
      enabled: true,
      storage: dailyStorage,
    });
    ctrlDailySwitch.resetForNewRun(false);
    const vDailyN5 = ctrlDailySwitch.update(makeCtx({ phase: 'combat', night: 5, dt: 0.1 }));
    expect(vDailyN5.active).toBe(false);
    expect(vDailyN5.completed).toBe(false);
    expect(ctrlDailySwitch.isCompleted()).toBe(false);
    expect(readOnboardingCompleted(dailyStorage)).toBe(false);

    ctrlDailySwitch.resetForNewRun(true);
    const vStandardN1 = ctrlDailySwitch.update(makeCtx({ phase: 'combat', night: 1, dt: 0.1 }));
    expect(vStandardN1.active).toBe(true);
    expect(vStandardN1.stage).toBe('n1_move');
    expect(vStandardN1.hideHandDock).toBe(true);
  });

  it('keeps advancing Night 1 timers and unlocks hand dock on schedule at 9.5s when slipSuppressed hides the slip (Tab build drawer)', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });
    const dt = 1 / 60;
    let elapsed = 0;
    let revealFrames = 0;
    let revealElapsed = -1;

    // Simulate Tab build drawer staying open for the first 10.0s of Night 1 (non-pausing overlay)
    for (let tick = 0; tick < Math.round(60 * 10.0); tick++) {
      const view = ctrl.update(
        makeCtx({
          phase: 'combat',
          night: 1,
          nightElapsedSec: elapsed,
          dt,
          modalOpen: false,
          slipSuppressed: true,
        }),
      );
      expect(view.visible).toBe(false);
      if (elapsed < 9.45) {
        expect(view.hideHandDock).toBe(true);
      }
      if (view.handJustRevealed) {
        revealFrames += 1;
        revealElapsed = elapsed;
        expect(view.hideHandDock).toBe(false);
      }
      elapsed += dt;
    }

    expect(revealFrames).toBe(1);
    expect(revealElapsed).toBeGreaterThanOrEqual(9.45);
    expect(revealElapsed).toBeLessThanOrEqual(9.6);
    expect(ctrl.getViewState().hideHandDock).toBe(false);

    // dismissCurrent() while slip is suppressed must be safely ignored
    ctrl.dismissCurrent();

    // Closing the Tab drawer immediately reveals the in-progress n1_hand_reveal slip
    const resumed = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 1,
        nightElapsedSec: elapsed,
        dt: 0,
        modalOpen: false,
        slipSuppressed: false,
      }),
    );
    expect(resumed.visible).toBe(true);
    expect(resumed.stage).toBe('n1_hand_reveal');
    expect(resumed.hideHandDock).toBe(false);
    expect(resumed.handJustRevealed).toBe(false);

    // Active movement + dash with slipSuppressed still advances n1_move -> n1_dash -> hand reveal at 5.2s
    const ctrlActive = new OnboardingGuideController({ enabled: true });
    ctrlActive.update(
      makeCtx({ night: 1, nightElapsedSec: 0, dt: 0, slipSuppressed: true }),
    );
    const vDashSuppressed = ctrlActive.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 2.5,
        dt: 2.5,
        playerMovedDist: 100,
        slipSuppressed: true,
      }),
    );
    expect(vDashSuppressed.visible).toBe(false);
    expect(vDashSuppressed.hideHandDock).toBe(true);

    const vRevealSuppressed = ctrlActive.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 5.2,
        dt: 2.7,
        playerMovedDist: 200,
        dashedCount: 1,
        slipSuppressed: true,
      }),
    );
    expect(vRevealSuppressed.visible).toBe(false);
    expect(vRevealSuppressed.hideHandDock).toBe(false);
    expect(vRevealSuppressed.handJustRevealed).toBe(true);
  });

  it('triggers n1_lantern at 11s even after early cast finishes n1_hand_reveal, without re-hiding hand dock', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Early Night 1 before hand reveal: even if night1LanternActive were true, must NOT jump ahead or leak lantern tip
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    let view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 2.0,
        dt: 2.0,
        playerMovedDist: 100,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.stage).toBe('n1_move');
    expect(view.hideHandDock).toBe(true);

    // Move -> dash -> hand reveal at 5.2s -> early cast at 7.0s finishes n1_hand_reveal (n1CombatDone = true)
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 2.2, dt: 0.2, playerMovedDist: 120 }));
    view = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 5.2, dt: 3.0, playerMovedDist: 200, dashedCount: 1 }),
    );
    expect(view.stage).toBe('n1_hand_reveal');
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(true);

    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 7.0,
        dt: 1.8,
        dashedCount: 1,
        castsThisNight: 1,
        lastCastHandType: 'pair',
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);

    // At 11.0s the first Night 1 Guiding Lantern spawns -> n1_lantern pops immediately, hand stays revealed
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 4.0,
        dashedCount: 1,
        castsThisNight: 1,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern');
    expect(view.tag).toBe('初夜 · 引灯阵');
    expect(view.text).toBe(
      '暖金引灯阵亮起！进圈蓄力或圈边出成牌，瞬点清场并获墨滴与补牌',
    );
    expect(view.placement).toBe('combat-top');
    expect(view.hideHandDock).toBe(false);
    expect(view.handJustRevealed).toBe(false);

    // Also verify passive path: if n1_hand_reveal is still visible at 11.0s, lantern cleanly supersedes it
    // without looping back to n1_move once the lantern ends.
    const passive = new OnboardingGuideController({ enabled: true });
    passive.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    const passiveReveal = passive.update(
      makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }),
    );
    expect(passiveReveal.stage).toBe('n1_hand_reveal');
    expect(passiveReveal.handJustRevealed).toBe(true);

    const passiveLantern = passive.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 1.5,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(passiveLantern.stage).toBe('n1_lantern');
    expect(passiveLantern.hideHandDock).toBe(false);
    // Passive newcomer who hasn't cast yet retains 1–8 / E hotkey guidance inside n1_lantern
    expect(passiveLantern.text).toContain('1–8');
    expect(passiveLantern.text).toContain('E');

    // F9 replay cancel late in Night 1 when both lanterns (litCount >= 2) were already lit
    // must settle silently without falsely promising "本夜还将再亮一盏引灯"
    const lateCancel = new OnboardingGuideController({ enabled: true });
    lateCancel.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    lateCancel.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    const lateView = lateCancel.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 32.0,
        dt: 0.016,
        night1LanternActive: false,
        night1LanternLitCount: 2,
      }),
    );
    expect(lateView.stage).not.toBe('n1_lantern_lit');
    expect(lateView.visible).toBe(false);
  });

  it('transitions to n1_lantern_lit on night1LanternLitCount >= 1, auto-hides at 3.8s, and handles dismissCurrent/resetForNewRun', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Reach hand reveal -> lantern active
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    let view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 1.5,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.stage).toBe('n1_lantern');

    // Invalid litCount (NaN / negative) must NOT falsely trigger celebration
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.5,
        dt: 0.5,
        night1LanternActive: true,
        night1LanternLitCount: Number.NaN,
      }),
    );
    expect(view.stage).toBe('n1_lantern');

    // Ignition: snap.night1Lantern becomes null (active: false) while litCount increments to 1
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 13.0,
        dt: 1.5,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern_lit');
    expect(view.tag).toBe('引灯点亮');
    expect(view.text).toBe(
      '漂亮！引灯爆发已清场并获墨滴与补牌，本夜还将再亮一盏引灯',
    );
    expect(view.placement).toBe('combat-top');
    expect(view.hideHandDock).toBe(false);

    // Still visible at 3.7s, auto-hides at exact 3.8s
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 16.7,
        dt: 3.7,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern_lit');

    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 16.8,
        dt: 0.1,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);

    // Second lantern spawning & being lit must NOT re-trigger either n1_lantern or n1_lantern_lit
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 27.0,
        dt: 10.2,
        night1LanternActive: true,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();

    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 29.0,
        dt: 2.0,
        night1LanternActive: false,
        night1LanternLitCount: 2,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();

    // resetForNewRun() clears n1LanternShown / n1LanternCelebrated so a fresh run guides again
    ctrl.resetForNewRun();
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 1.5,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.stage).toBe('n1_lantern');

    // dismissCurrent() hides n1_lantern immediately and never re-shows it while active
    ctrl.dismissCurrent();
    expect(ctrl.getViewState().visible).toBe(false);
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 12.0,
        dt: 1.0,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();

    // First ignition during Night 1 combat still triggers n1_lantern_lit, and dismissCurrent() hides it permanently
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 13.0,
        dt: 1.0,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern_lit');

    ctrl.dismissCurrent();
    expect(ctrl.getViewState().visible).toBe(false);
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 14.0,
        dt: 1.0,
        night1LanternActive: false,
        night1LanternLitCount: 2,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
  });

  it('smoothly hides n1_lantern when the first lantern expires unlit and never disturbs on the second lantern', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    let view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 1.5,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern');

    // Still active at 22.0s -> keeps showing
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 22.0,
        dt: 11.0,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.visible).toBe(true);
    expect(view.stage).toBe('n1_lantern');

    // First lantern times out unlit at 23.0s -> smooth hide, zero negative feedback, hand remains visible
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 23.0,
        dt: 1.0,
        night1LanternActive: false,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.active).toBe(true);
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);

    // Second lantern spawns at 27.0s -> must NOT re-trigger n1_lantern
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 27.0,
        dt: 4.0,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);

    // Igniting the 2nd (final) lantern after lantern #1 expired unlit MUST NOT pop n1_lantern_lit
    // (otherwise it would disturb combat on lantern #2 AND falsely claim "本夜还将再亮一盏引灯")
    view = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 29.0,
        dt: 2.0,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(view.visible).toBe(false);
    expect(view.stage).toBeNull();
    expect(view.hideHandDock).toBe(false);

    // Same guarantee when player dismissed n1_lantern before lantern #1 expired unlit
    const dismissedThenExpired = new OnboardingGuideController({ enabled: true });
    dismissedThenExpired.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    dismissedThenExpired.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    expect(
      dismissedThenExpired.update(
        makeCtx({
          night: 1,
          nightElapsedSec: 11.0,
          dt: 1.5,
          night1LanternActive: true,
          night1LanternLitCount: 0,
        }),
      ).stage,
    ).toBe('n1_lantern');
    dismissedThenExpired.dismissCurrent();
    // Lantern #1 expires unlit at 23.0s
    dismissedThenExpired.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 23.0,
        dt: 12.0,
        night1LanternActive: false,
        night1LanternLitCount: 0,
      }),
    );
    // Lantern #2 spawns & is ignited at 29.0s -> must stay silent
    const afterLantern2Lit = dismissedThenExpired.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 29.0,
        dt: 6.0,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    expect(afterLantern2Lit.visible).toBe(false);
    expect(afterLantern2Lit.stage).toBeNull();

    // Passing lantern flags on Nights 2/3 must NEVER leak n1_lantern / n1_lantern_lit outside Night 1
    const ctrlN2 = new OnboardingGuideController({ enabled: true });
    const vN2 = ctrlN2.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        nightElapsedSec: 12.0,
        dt: 0.1,
        night1LanternActive: true,
        night1LanternLitCount: 1,
      }),
    );
    expect(vN2.stage).toBe('n2_cast');
  });

  it('integrates end-to-end with real CombatSim Night 1 Guiding Lantern snapshots (stand-charge ignition & unlit expiry -> lantern #2)', () => {
    const dt = 1 / 60;

    // Scenario A: real CombatSim Night 1 -> lantern #1 spawns at 11s -> stand-charge ignites -> n1_lantern_lit holds 3.8s -> lantern #2 stays silent
    const simA = new CombatSim({
      seed: 'onboarding-lantern-e2e-ignite',
      startingStats: { maxHp: 999, hpRegen: 20, moveSpeed: 320 },
      startingWeapons: [],
    });
    const ctrlA = new OnboardingGuideController({ enabled: true });
    let movedDistA = 0;
    let lastXA = simA.getSnapshot().player.x;
    let lastYA = simA.getSnapshot().player.y;
    let enteredLanternAt: number | null = null;
    let enteredLitAt: number | null = null;
    let litHiddenAt: number | null = null;
    let sawLantern2Stage: string | null = null;

    for (let tick = 0; tick < 60 * 35; tick++) {
      const preSnap = simA.getSnapshot();
      let moveX = 0;
      let moveY = 0;
      if (preSnap.night1Lantern) {
        const dx = preSnap.night1Lantern.x - preSnap.player.x;
        const dy = preSnap.night1Lantern.y - preSnap.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) {
          moveX = dx / d;
          moveY = dy / d;
        }
      }
      simA.step({ moveX, moveY, dash: false });
      const snap = simA.getSnapshot();
      movedDistA += Math.hypot(snap.player.x - lastXA, snap.player.y - lastYA);
      lastXA = snap.player.x;
      lastYA = snap.player.y;
      const elapsedSec = Math.max(0, snap.nightDurationSec - snap.nightTimeRemaining);

      const view = ctrlA.update(
        makeCtx({
          phase: snap.phase,
          night: snap.night,
          nightElapsedSec: elapsedSec,
          dt,
          playerMovedDist: movedDistA,
          castsThisNight: snap.cards.castsThisNight,
          hasWicks: snap.wicks.length > 0,
          night1LanternActive: snap.night1Lantern !== null,
          night1LanternLitCount: snap.night1LanternsLit,
        }),
      );

      if (view.stage === 'n1_lantern' && enteredLanternAt === null) {
        enteredLanternAt = elapsedSec;
        expect(view.hideHandDock).toBe(false);
      }
      if (view.stage === 'n1_lantern_lit' && enteredLitAt === null) {
        enteredLitAt = elapsedSec;
        expect(snap.night1Lantern).toBeNull();
        expect(snap.night1LanternsLit).toBe(1);
      }
      if (enteredLitAt !== null && !view.visible && litHiddenAt === null) {
        litHiddenAt = elapsedSec;
      }
      if (elapsedSec >= 27.0 && view.visible) {
        sawLantern2Stage = view.stage;
      }
    }

    expect(simA.getSnapshot().night1LanternsLit).toBe(2);
    expect(enteredLanternAt).not.toBeNull();
    expect(enteredLanternAt!).toBeGreaterThanOrEqual(10.95);
    expect(enteredLanternAt!).toBeLessThanOrEqual(11.1);
    expect(enteredLitAt).not.toBeNull();
    expect(litHiddenAt).not.toBeNull();
    expect(litHiddenAt! - enteredLitAt!).toBeGreaterThanOrEqual(3.75);
    expect(litHiddenAt! - enteredLitAt!).toBeLessThanOrEqual(3.85);
    expect(sawLantern2Stage).toBeNull();

    // Scenario B: real CombatSim Night 1 -> ignore lantern #1 until unlit timeout at 23s -> ignite lantern #2 at 27s+ -> zero disturbance / no false promise
    const simB = new CombatSim({
      seed: 'onboarding-lantern-e2e-timeout',
      startingStats: { maxHp: 999, hpRegen: 20, moveSpeed: 320 },
      startingWeapons: [],
    });
    const ctrlB = new OnboardingGuideController({ enabled: true });
    let sawLantern1B = false;
    let hidOnTimeoutB = false;
    let sawDisturbanceAfterTimeoutB = false;

    for (let tick = 0; tick < 60 * 35; tick++) {
      const preSnap = simB.getSnapshot();
      let moveX = 0;
      let moveY = 0;
      // Only walk into lantern #2 (index === 2); leave lantern #1 to expire unlit
      if (preSnap.night1Lantern && preSnap.night1Lantern.index === 2) {
        const dx = preSnap.night1Lantern.x - preSnap.player.x;
        const dy = preSnap.night1Lantern.y - preSnap.player.y;
        const d = Math.hypot(dx, dy);
        if (d > 8) {
          moveX = dx / d;
          moveY = dy / d;
        }
      }
      simB.step({ moveX, moveY, dash: false });
      const snap = simB.getSnapshot();
      const elapsedSec = Math.max(0, snap.nightDurationSec - snap.nightTimeRemaining);

      const view = ctrlB.update(
        makeCtx({
          phase: snap.phase,
          night: snap.night,
          nightElapsedSec: elapsedSec,
          dt,
          castsThisNight: snap.cards.castsThisNight,
          hasWicks: snap.wicks.length > 0,
          night1LanternActive: snap.night1Lantern !== null,
          night1LanternLitCount: snap.night1LanternsLit,
        }),
      );

      if (view.stage === 'n1_lantern') {
        sawLantern1B = true;
      } else if (sawLantern1B && !hidOnTimeoutB && !view.visible) {
        hidOnTimeoutB = true;
      } else if (hidOnTimeoutB && view.visible) {
        sawDisturbanceAfterTimeoutB = true;
      }
    }

    expect(simB.getSnapshot().night1LanternsLit).toBe(1);
    expect(sawLantern1B).toBe(true);
    expect(hidOnTimeoutB).toBe(true);
    expect(sawDisturbanceAfterTimeoutB).toBe(false);
  });
});

// =========================================================================
// 3. DOM Xuan-Paper Slip Renderer (OnboardingSlipUI)
// =========================================================================

describe('OnboardingSlipUI DOM rendering, safety, dirty-checking & hand-dock integration', () => {
  it('injects stylesheet idempotently, uses zero .innerHTML, and obeys Xuan-paper + no-red-glow rules', () => {
    const sourceCode = readFileSync(
      resolve(process.cwd(), 'src/scenes/OnboardingGuide.ts'),
      'utf8',
    );
    expect(sourceCode).not.toMatch(/\.innerHTML\b/);

    const doc = new FakeDocument();
    const uiRoot = doc.createElement('div');
    doc.body.appendChild(uiRoot);

    const ui = new OnboardingSlipUI();
    ui.mount(uiRoot as unknown as HTMLElement);
    injectOnboardingStyles(doc as unknown as Document);

    // Style tag injected strictly once
    const styleTags = doc.head.children.filter(
      (n) => n.nodeType === 1 && n.id === ONBOARDING_STYLE_ELEMENT_ID,
    );
    expect(styleTags).toHaveLength(1);

    const css = (styleTags[0] as FakeElement).textContent;
    expect(css).toContain('#F3ECDD');
    expect(css).toContain('#EAE0CB');
    expect(css).toContain('#1A1714');
    expect(css).toContain('#C8412D');
    expect(css).toContain('pointer-events: none');
    expect(css).toContain('.iw-onboarding-slip.is-visible .iw-onboarding-dismiss');
    expect(css).toContain('pointer-events: auto');
    expect(css).toContain('top: 110px');
    expect(css).toContain('top: 14px');
    expect(css).toContain('top: var(--iw-onboarding-top, 130px);');
    expect(css).toContain(`.${ONBOARDING_WICKS_HIDDEN_CLASS}`);
    expect(css).toContain(`.${COMBAT_HUD_HIDDEN_CLASS}`);
    expect(css).toContain('.iw-build-pause-pill');
    expect(css).toContain('.iw-walker-welcome-strip');
    expect(css).toContain('.iw-onboarding-slip.is-shop.is-shop-docked');
    expect(css).not.toContain('100vw');
    expect(css).toContain('z-index: 44');
    // Shop slip uses compact two-row right-column width constraint so it never covers center deck cards at 1280x720
    expect(css).toContain('flex-wrap: wrap');
    expect(css).toContain('max(240px, calc((100% - 60px) * 0.315))');
    // Slip must not transition transform (prevents horizontal -50% -> 0 swoosh between combat and shop)
    expect(css).not.toMatch(/\.iw-onboarding-slip\s*\{[^}]*transform\s+\d+ms/);
    expect(css).toContain(`.${ONBOARDING_HAND_HIDDEN_CLASS}`);
    expect(css).toContain('visibility: hidden');
    expect(css).toContain('translate(-50%, 150px)');
    // Managed hand dock transition MUST use !important to beat ArenaScene's inline dock.style.transition
    expect(css).toMatch(
      new RegExp(
        `\\.iw-hand-dock\\.${ONBOARDING_HAND_MANAGED_CLASS}[\\s\\S]*?opacity 140ms ease[\\s\\S]*?transform 380ms[\\s\\S]*?!important`,
      ),
    );
    // Never use red-glow danger shadow on decorative UI
    expect(css).not.toMatch(/rgba\(\s*200,\s*65,\s*45/);

    ui.destroy();
    expect(uiRoot.children).toHaveLength(0);
  });

  it('renders keycaps as <kbd> without false matches, dirty-checks 60Hz updates, and fires onDismissAll', () => {
    const doc = new FakeDocument();
    const uiRoot = doc.createElement('div');
    doc.body.appendChild(uiRoot);

    const onDismissAll = vi.fn();
    const ui = new OnboardingSlipUI({ onDismissAll });
    ui.mount(uiRoot as unknown as HTMLElement);

    const ctrl = new OnboardingGuideController({ enabled: true });
    const root = ui.getRootElement() as unknown as FakeElement;
    const textEl = root.findByClass('iw-onboarding-text')!;
    const dismissBtn = ui.getDismissButton() as unknown as FakeElement;

    // Stage 1: n1_move -> renders WASD as <kbd>
    const vMove = ctrl.update(makeCtx({ night: 1, dt: 0 }));
    ui.update(vMove);

    expect(root.classList.contains('is-visible')).toBe(true);
    expect(root.classList.contains('is-combat')).toBe(true);
    expect(root.classList.contains('is-offset-wicks')).toBe(false);
    expect(root.getAttribute('data-stage')).toBe('n1_move');
    expect(textEl.textContent).toBe(vMove.text);

    const kbdsMove = textEl.children
      .filter((c): c is FakeElement => c.nodeType === 1 && c.tagName === 'KBD')
      .map((k) => k.textContent);
    expect(kbdsMove).toEqual(['WASD']);

    // 120 identical 60Hz updates MUST perform ZERO DOM mutations
    const baselineMutations = root.collectMutationTotal();
    for (let i = 0; i < 120; i++) {
      ui.update(vMove);
    }
    expect(root.collectMutationTotal()).toBe(baselineMutations);

    // Stage 2: n1_dash -> renders Space as <kbd>
    const vDash = ctrl.update(
      makeCtx({ night: 1, nightElapsedSec: 2.5, dt: 2.5, playerMovedDist: 80 }),
    );
    ui.update(vDash);
    const kbdsDash = textEl.children
      .filter((c): c is FakeElement => c.nodeType === 1 && c.tagName === 'KBD')
      .map((k) => k.textContent);
    expect(kbdsDash).toEqual(['Space']);

    // Stage: n2_cast -> renders both 1–8 and E as <kbd>
    const vN2 = ctrl.update(makeCtx({ phase: 'combat', night: 2, dt: 0.1, hasWicks: true }));
    ui.update(vN2);
    expect(root.classList.contains('is-offset-wicks')).toBe(true);
    const kbdsN2 = textEl.children
      .filter((c): c is FakeElement => c.nodeType === 1 && c.tagName === 'KBD')
      .map((k) => k.textContent);
    expect(kbdsN2).toEqual(['1–8', 'E']);

    // Stage: n2_shop_wicks -> switches placement to is-shop, numbers 2/3/5 are NOT false-matched as <kbd>
    const vShop2 = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.1 }));
    ui.update(vShop2);
    expect(root.classList.contains('is-shop')).toBe(true);
    expect(root.classList.contains('is-combat')).toBe(false);
    expect(root.classList.contains('is-offset-wicks')).toBe(false);
    const kbdsShop2 = textEl.children.filter(
      (c): c is FakeElement => c.nodeType === 1 && c.tagName === 'KBD',
    );
    expect(kbdsShop2).toHaveLength(0);

    // Dismiss button must not trap Space-dash focus, prevents focus on pointerdown, stops propagation, and blurs on click
    expect(dismissBtn.tabIndex).toBe(-1);
    const pdResult = dismissBtn.dispatch('pointerdown');
    expect(pdResult.stopped).toBe(true);
    expect(pdResult.prevented).toBe(true);
    const clickResult = dismissBtn.dispatch('click');
    expect(clickResult.stopped).toBe(true);
    expect(dismissBtn.blurCount).toBe(1);
    expect(onDismissAll).toHaveBeenCalledTimes(1);

    // Keycap boundary check: ASCII 1-8 matches while digits inside 11–80 do NOT false-match
    ui.update({
      ...vN2,
      text: '按 1-8 选牌，数值范围 11–80 不应误判',
    });
    const kbdsBoundary = textEl.children
      .filter((c): c is FakeElement => c.nodeType === 1 && c.tagName === 'KBD')
      .map((k) => k.textContent);
    expect(kbdsBoundary).toEqual(['1-8']);
    expect(textEl.textContent).toBe('按 1-8 选牌，数值范围 11–80 不应误判');

    // Restore shop view before hiding to verify fade-out text preservation
    ui.update(vShop2);

    // Hiding removes is-visible and sets aria-hidden="true" while preserving text for fade-out
    ctrl.dismissAll();
    const vHidden = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.1 }));
    ui.update(vHidden);
    expect(root.classList.contains('is-visible')).toBe(false);
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(textEl.textContent).toBe(vShop2.text);

    // Repeated hidden updates also perform ZERO DOM mutations
    const hiddenBaseline = root.collectMutationTotal();
    for (let i = 0; i < 60; i++) {
      ui.update(vHidden);
    }
    expect(root.collectMutationTotal()).toBe(hiddenBaseline);

    ui.destroy();
  });

  it('hides/reveals .iw-hand-dock via CSS class without ever touching dock.style.opacity', () => {
    const doc = new FakeDocument();
    const handDock = doc.createElement('div');
    handDock.className = 'iw-hand-dock is-threat-occluded';
    handDock.style.opacity = '0.30';
    // Reset counters after initial threat-occlusion setup
    handDock.styleOpacityReads = 0;
    handDock.styleOpacityWrites = 0;

    const ui = new OnboardingSlipUI();

    // Veteran/disabled path: applyHandDockVisibility(dock, false) on an unhidden dock does ZERO DOM mutations
    const veteranDoc = new FakeDocument();
    const veteranDock = veteranDoc.createElement('div');
    veteranDock.className = 'iw-hand-dock';
    const vetUi = new OnboardingSlipUI();
    vetUi.applyHandDockVisibility(veteranDock as unknown as HTMLElement, false);
    expect(veteranDock.classList.mutationCount).toBe(0);
    expect(veteranDock.classList.contains(ONBOARDING_HAND_MANAGED_CLASS)).toBe(false);
    expect(veteranDoc.getElementById(ONBOARDING_STYLE_ELEMENT_ID)).toBeNull();
    vetUi.destroy();

    ui.applyHandDockVisibility(handDock as unknown as HTMLElement, true);
    expect(handDock.classList.contains(ONBOARDING_HAND_MANAGED_CLASS)).toBe(true);
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(true);
    expect(handDock.styleOpacityReads).toBe(0);
    expect(handDock.styleOpacityWrites).toBe(0);

    // Repeated identical calls do zero class mutations
    const mutAfterHide = handDock.classList.mutationCount;
    for (let i = 0; i < 60; i++) {
      ui.applyHandDockVisibility(handDock as unknown as HTMLElement, true);
    }
    expect(handDock.classList.mutationCount).toBe(mutAfterHide);

    // Reveal removes hidden class, still zero opacity writes
    ui.applyHandDockVisibility(handDock as unknown as HTMLElement, false);
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(false);
    expect(handDock.styleOpacityReads).toBe(0);
    expect(handDock.styleOpacityWrites).toBe(0);

    // Re-hide then switch handDockEl (e.g. overlay remount): old dock MUST be released cleanly
    ui.applyHandDockVisibility(handDock as unknown as HTMLElement, true);
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(true);

    const handDock2 = doc.createElement('div');
    handDock2.className = 'iw-hand-dock';
    ui.applyHandDockVisibility(handDock2 as unknown as HTMLElement, true);
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(false);
    expect(handDock2.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(true);

    // Passing null releases tracked dock cleanly
    ui.applyHandDockVisibility(null, false);
    expect(handDock2.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(false);

    // Re-hide then destroy(): destroy MUST release hand dock so it is never left hidden
    ui.applyHandDockVisibility(handDock as unknown as HTMLElement, true);
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(true);
    ui.destroy();
    expect(handDock.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)).toBe(false);
    expect(handDock.classList.contains(ONBOARDING_HAND_MANAGED_CLASS)).toBe(false);
    expect(handDock.styleOpacityWrites).toBe(0);

    // Remounting replaces previous slip cleanly without leaking duplicate DOM nodes
    const uiRoot = doc.createElement('div');
    doc.body.appendChild(uiRoot);
    ui.mount(uiRoot as unknown as HTMLElement);
    ui.mount(uiRoot as unknown as HTMLElement);
    expect(uiRoot.children).toHaveLength(1);
    ui.destroy();
    expect(uiRoot.children).toHaveLength(0);
  });

  it('toggles .is-lantern on n1_lantern/n1_lantern_lit with flat warm-gold CSS (zero glow) and validates updated Night 1-3 copy', () => {
    const doc = new FakeDocument();
    const uiRoot = doc.createElement('div');
    doc.body.appendChild(uiRoot);

    const ui = new OnboardingSlipUI();
    ui.mount(uiRoot as unknown as HTMLElement);
    const root = ui.getRootElement() as unknown as FakeElement;
    const tagEl = root.findByClass('iw-onboarding-tag')!;
    const textEl = root.findByClass('iw-onboarding-text')!;

    // Verify CSS switches 4px left accent to flat #F2B35B on .is-lantern with zero red/gold outer glow
    const styleTag = doc.getElementById(ONBOARDING_STYLE_ELEMENT_ID)!;
    const css = styleTag.textContent;
    expect(css).toMatch(
      /\.iw-onboarding-slip\.is-lantern\s+\.iw-onboarding-accent\s*\{[^}]*background:\s*#F2B35B;/,
    );
    expect(css).not.toMatch(/rgba\(\s*200,\s*65,\s*45/);
    expect(css).not.toMatch(/rgba\(\s*242,\s*179,\s*91/);
    expect(css).not.toMatch(/\.is-lantern[^}]*box-shadow/);

    const ctrl = new OnboardingGuideController({ enabled: true });

    // Non-lantern stage must NOT carry .is-lantern
    const vMove = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    ui.update(vMove);
    expect(root.classList.contains('is-lantern')).toBe(false);

    // Reveal hand -> trigger n1_lantern -> .is-lantern mounts cleanly
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }));
    const vLantern = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.0,
        dt: 1.5,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    ui.update(vLantern);
    expect(root.classList.contains('is-visible')).toBe(true);
    expect(root.classList.contains('is-combat')).toBe(true);
    expect(root.classList.contains('is-lantern')).toBe(true);
    expect(root.getAttribute('data-stage')).toBe('n1_lantern');
    expect(tagEl.textContent).toBe('初夜 · 引灯阵');
    expect(textEl.textContent).toContain('暖金引灯阵');
    expect(textEl.textContent).toContain('蓄力');
    expect(textEl.textContent).toContain('成牌');
    expect(textEl.textContent).toContain('1–8');
    expect(textEl.textContent).toContain('E');
    expect(
      textEl.children
        .filter((el) => 'tagName' in el && el.tagName === 'KBD')
        .map((el) => el.textContent),
    ).toEqual(['1–8', 'E']);

    // 60Hz steady-state update during n1_lantern performs ZERO DOM mutations
    const lanternBaseline = root.collectMutationTotal();
    for (let i = 0; i < 60; i++) {
      ui.update(vLantern);
    }
    expect(root.collectMutationTotal()).toBe(lanternBaseline);

    // Night 1 with a starting temporary wick keeps both .is-lantern and .is-offset-wicks active
    const vLanternWithWick = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 11.5,
        dt: 0.5,
        hasWicks: true,
        night1LanternActive: true,
        night1LanternLitCount: 0,
      }),
    );
    ui.update(vLanternWithWick);
    expect(root.classList.contains('is-lantern')).toBe(true);
    expect(root.classList.contains('is-offset-wicks')).toBe(true);

    // Transition to n1_lantern_lit keeps .is-lantern active
    const vLit = ctrl.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 13.0,
        dt: 2.0,
        night1LanternActive: false,
        night1LanternLitCount: 1,
      }),
    );
    ui.update(vLit);
    expect(root.classList.contains('is-lantern')).toBe(true);
    expect(root.getAttribute('data-stage')).toBe('n1_lantern_lit');
    expect(tagEl.textContent).toBe('引灯点亮');
    expect(textEl.textContent).toContain('引灯爆发');
    expect(textEl.textContent).toContain('再亮一盏引灯');

    // Switching away to n1_shop removes .is-lantern and shows updated 5/5 Night Market copy
    const vShop1 = ctrl.update(makeCtx({ phase: 'shop', night: 1, dt: 0.5 }));
    ui.update(vShop1);
    expect(root.classList.contains('is-lantern')).toBe(false);
    expect(root.classList.contains('is-shop')).toBe(true);
    expect(tagEl.textContent).toBe('初入夜市');
    expect(textEl.textContent).toBe(
      '过夜已自动回满生命！用墨滴在左栏添置兵刃（同名自动升阶合成）、器物或灯芯；整备好后点右上角「继续出战」',
    );

    // Night 2 feedback tip copy reflects companion discard / card-swap + 8-card burnout
    ctrl.update(makeCtx({ phase: 'combat', night: 2, dt: 0.2 }));
    const vN2Tip = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 1.0,
        castsThisNight: 1,
        lastCastHandType: 'high_card',
      }),
    );
    ui.update(vN2Tip);
    expect(root.classList.contains('is-lantern')).toBe(false);
    expect(tagEl.textContent).toBe('凑牌诀窍');
    expect(textEl.textContent).toBe(
      '挑 2 张同点凑对子，牌散多选杂牌顺手换牌；满 8 张最左燃尽',
    );

    // Night 2 shop copy reflects full-HP clarity + 2/3/5 resonance + right-column drag reorder + center deck crafting
    const vShop2 = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.5 }));
    ui.update(vShop2);
    expect(root.classList.contains('is-lantern')).toBe(false);
    expect(tagEl.textContent).toBe('二夜夜市 · 灯芯与改牌');
    expect(textEl.textContent).toBe(
      '过夜自动回满生命！购入同门派灯芯凑 2 / 3 / 5 共鸣（右侧可拖拽调顺位），中栏还可焚化精简、染墨或调点塑牌',
    );

    // All updated copy must contain zero internal English identifiers or underscore field names
    // (n1_lantern keycap variant uses only the single keyboard cap 'E' alongside CJK text)
    expect(vLantern.tag).not.toMatch(/[A-Za-z_]/);
    expect(vLantern.text.replace(/\bE\b/g, '')).not.toMatch(/[A-Za-z_]/);
    for (const view of [vLit, vShop1, vN2Tip, vShop2]) {
      expect(view.tag).not.toMatch(/[A-Za-z_]/);
      expect(view.text).not.toMatch(/[A-Za-z_]/);
    }

    ui.destroy();
  });
});

// =========================================================================
// 4. #ui-root 1280x720 Scale.FIT Viewport Transform Mapping
// =========================================================================

describe('computeUiRootViewportTransform (#ui-root Scale.FIT scaling)', () => {
  it('maps 960x540, 1280x720, letterboxed ultrawide, offset parents, and rejects zero-sized rects', () => {
    // 960x540 half-HD viewport -> exact 0.75 uniform scale
    expect(
      computeUiRootViewportTransform(
        { left: 0, top: 0, width: 960, height: 540 },
        { left: 0, top: 0, width: 960, height: 540 },
      ),
    ).toEqual({
      left: 0,
      top: 0,
      scaleX: 0.75,
      scaleY: 0.75,
    });

    // 1280x720 native viewport -> exact 1:1 scale (keeps fixed containing block uniform)
    expect(
      computeUiRootViewportTransform(
        { left: 0, top: 0, width: 1280, height: 720 },
        { left: 0, top: 0, width: 1280, height: 720 },
      ),
    ).toEqual({
      left: 0,
      top: 0,
      scaleX: 1,
      scaleY: 1,
    });

    // Ultrawide 2560x1080 letterboxed -> centered 1920x1080 canvas at left=320, scale=1.5
    expect(
      computeUiRootViewportTransform(
        { left: 320, top: 0, width: 1920, height: 1080 },
        { left: 0, top: 0, width: 2560, height: 1080 },
      ),
    ).toEqual({
      left: 320,
      top: 0,
      scaleX: 1.5,
      scaleY: 1.5,
    });

    // Offset parent subtracts parentLeft / parentTop cleanly
    expect(
      computeUiRootViewportTransform(
        { left: 120, top: 56, width: 960, height: 540 },
        { left: 20, top: 16, width: 1160, height: 620 },
      ),
    ).toEqual({
      left: 100,
      top: 40,
      scaleX: 0.75,
      scaleY: 0.75,
    });

    // Invalid / hidden / zero-sized canvas rects return null cleanly
    expect(computeUiRootViewportTransform(null, null)).toBeNull();
    expect(
      computeUiRootViewportTransform({ left: 0, top: 0, width: 0, height: 540 }),
    ).toBeNull();
    expect(
      computeUiRootViewportTransform({ left: 0, top: 0, width: 960, height: 0 }),
    ).toBeNull();
  });
});

// =========================================================================
// 5. Commit 1 Audit Regression Helpers (Shop Rollback, Read-Before-Write,
//    Slide-In Guard, Same-Night Replay Onboarding Reset, Deferred Cast Burn)
// =========================================================================

describe('ArenaScene audit regression helpers', () => {
  it('rolls back shopRng, lockedShopSlots, and checkpoints accurately by night on F9 replay cancel', () => {
    const slotN2 = {
      slotIndex: 0,
      category: 'weapon' as const,
      id: 'w-brush-1',
      name: '笔锋',
      basePrice: 20,
      price: 20,
      locked: true,
      sold: false,
      shortEffect: '近战横斩',
      weaponId: 'brush_edge' as const,
      tier: 1 as const,
    };
    const slotN3 = {
      slotIndex: 1,
      category: 'weapon' as const,
      id: 'w-dart-1',
      name: '符镖',
      basePrice: 24,
      price: 24,
      locked: true,
      sold: false,
      shortEffect: '远程扇形',
      weaponId: 'talisman_dart' as const,
      tier: 1 as const,
    };

    const checkpoints = [
      { night: 1, rngState: 111, lockedSlots: [] },
      { night: 2, rngState: 222, lockedSlots: [slotN2] },
      { night: 3, rngState: 333, lockedSlots: [slotN3] },
    ];

    // Cancelling Night 3 F9 replay while playback is back in Night 1 must restore Night 1's initial RNG & empty locks
    const backToN1 = resolveReplayCancelShopState({
      liveNight: 1,
      preReplayNight: 3,
      preReplayRngState: 333,
      preReplayLockedSlots: [slotN3],
      checkpoints,
      fallbackInitialRngState: 111,
    });
    expect(backToN1.rngState).toBe(111);
    expect(backToN1.lockedSlots).toEqual([]);
    expect(backToN1.checkpoints.map((cp) => cp.night)).toEqual([1]);

    // Cancelling Night 3 F9 replay while playback is in Night 2 restores Night 2 checkpoint & truncates Night 3
    const backToN2 = resolveReplayCancelShopState({
      liveNight: 2,
      preReplayNight: 3,
      preReplayRngState: 333,
      preReplayLockedSlots: [slotN3],
      checkpoints,
      fallbackInitialRngState: 111,
    });
    expect(backToN2.rngState).toBe(222);
    expect(backToN2.lockedSlots).toEqual([slotN2]);
    expect(backToN2.lockedSlots[0]).not.toBe(slotN2);
    expect(backToN2.checkpoints.map((cp) => cp.night)).toEqual([1, 2]);

    // Cancelling in the same Night 3 restores exact pre-replay state and preserves all checkpoints
    const stayN3 = resolveReplayCancelShopState({
      liveNight: 3,
      preReplayNight: 3,
      preReplayRngState: 399,
      preReplayLockedSlots: [slotN3],
      checkpoints,
      fallbackInitialRngState: 111,
    });
    expect(stayN3.rngState).toBe(399);
    expect(stayN3.lockedSlots).toEqual([slotN3]);
    expect(stayN3.checkpoints.map((cp) => cp.night)).toEqual([1, 2, 3]);
  });

  it('enforces read-before-write scheduling, 420ms hand slide-in guard, and stack-agnostic wick layout fingerprinting', () => {
    // 1. When viewportRectsDirty is true, NEVER measure dock or wick on the same frame as #ui-root rescale
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: true,
        hasActiveBoss: true,
        hasWicks: true,
        viewportRectsDirty: true,
        dockRectDirty: true,
        wickRectDirty: true,
        hasCachedCanvasRect: false,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: true,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: false,
      measureWick: false,
    });

    // 2. During Night 1 420ms hand slide-in (dockRevealSettleTimer > 0), skip measuring .iw-hand-dock and clear cachedDockRect
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: true,
        hasActiveBoss: false,
        hasWicks: false,
        viewportRectsDirty: false,
        dockRectDirty: true,
        wickRectDirty: false,
        hasCachedCanvasRect: true,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0.25,
      }),
    ).toEqual({
      syncViewport: false,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: true,
      measureWick: false,
    });

    // 3. Once dockRevealSettleTimer settles to 0, read phase measures the settled dock once
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: true,
        hasActiveBoss: false,
        hasWicks: false,
        viewportRectsDirty: false,
        dockRectDirty: true,
        wickRectDirty: false,
        hasCachedCanvasRect: true,
        hasCachedDockRect: false,
        hasCachedWickRect: false,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: false,
      measureCanvas: false,
      measureDock: true,
      clearCachedDock: false,
      measureWick: false,
    });

    // 4. Steady-state 60Hz frame performs zero DOMRect reads
    expect(
      planOverlayRectMeasurements({
        inActiveCombat: true,
        handVisibleInCombat: true,
        hasActiveBoss: true,
        hasWicks: true,
        viewportRectsDirty: false,
        dockRectDirty: false,
        wickRectDirty: false,
        hasCachedCanvasRect: true,
        hasCachedDockRect: true,
        hasCachedWickRect: true,
        dockRevealSettleTimer: 0,
      }),
    ).toEqual({
      syncViewport: false,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: false,
      measureWick: false,
    });

    // 5. Wick layout fingerprint ignores new array refs & stack increments, triggers only on layout changes
    const fp = createWickLayoutFingerprint();
    const wicksV1 = [
      { id: 'ember_hearth', sect: 'ember' as const, stacks: 0 },
      {
        id: 'twin_lotus',
        sect: 'ember' as const,
        secondarySect: 'frost' as const,
        stacks: 2,
      },
    ];
    expect(syncWickLayoutFingerprint(fp, 3, wicksV1)).toBe(true);

    // Shallow-cloned array with updated stacks (CombatSim per-event pattern) MUST NOT mark dirty
    const wicksStacksOnly = wicksV1.map((w) => ({ ...w, stacks: w.stacks + 7 }));
    expect(wicksStacksOnly).not.toBe(wicksV1);
    expect(syncWickLayoutFingerprint(fp, 3, wicksStacksOnly)).toBe(false);

    // Reordering or adding/changing sect/id or night DOES mark dirty
    expect(syncWickLayoutFingerprint(fp, 3, [wicksV1[1], wicksV1[0]])).toBe(true);
    expect(syncWickLayoutFingerprint(fp, 3, [wicksV1[1], wicksV1[0]])).toBe(false);
    expect(syncWickLayoutFingerprint(fp, 4, [wicksV1[1], wicksV1[0]])).toBe(true);
  });

  it('resets onboarding stage on same-night earlier-tick F9 cancel during Nights 1-3 while active', () => {
    // Night 1 t=10s -> cancelled at Night 1 t=1s while active -> resets both trackers AND guide stage
    expect(
      shouldResetOnboardingOnReplayCancel({
        wasExternalReplay: false,
        liveNight: 1,
        liveTick: 60,
        preReplayNight: 1,
        preReplayTick: 600,
        onboardingActive: true,
      }),
    ).toEqual({ resetTrackers: true, resetGuide: true });

    // Inactive onboarding on same-night earlier tick does NOT force guide re-enable
    expect(
      shouldResetOnboardingOnReplayCancel({
        wasExternalReplay: false,
        liveNight: 1,
        liveTick: 60,
        preReplayNight: 1,
        preReplayTick: 600,
        onboardingActive: false,
      }),
    ).toEqual({ resetTrackers: true, resetGuide: false });

    // Night 4 same-night earlier tick does NOT reset onboarding guide
    expect(
      shouldResetOnboardingOnReplayCancel({
        wasExternalReplay: false,
        liveNight: 4,
        liveTick: 120,
        preReplayNight: 4,
        preReplayTick: 900,
        onboardingActive: true,
      }),
    ).toEqual({ resetTrackers: true, resetGuide: false });

    // Earlier night (Night 2 -> Night 1) resets both trackers and guide
    expect(
      shouldResetOnboardingOnReplayCancel({
        wasExternalReplay: false,
        liveNight: 1,
        liveTick: 60,
        preReplayNight: 2,
        preReplayTick: 2800,
        onboardingActive: true,
      }),
    ).toEqual({ resetTrackers: true, resetGuide: true });

    // Same night & same tick needs no reset
    expect(
      shouldResetOnboardingOnReplayCancel({
        wasExternalReplay: false,
        liveNight: 2,
        liveTick: 500,
        preReplayNight: 2,
        preReplayTick: 500,
        onboardingActive: true,
      }),
    ).toEqual({ resetTrackers: false, resetGuide: false });
  });

  it('aborts truncated deferred overlay casts if any selected card burned out during the 1-tick cooldown defer', () => {
    // Card c1 burned out during 1-tick defer -> abort entire cast instead of firing partial c2
    expect(
      resolveDeferredOverlayCastIndices(
        [{ id: 'c2' }, { id: 'c3' }, { id: 'c4' }],
        ['c1', 'c2'],
        true,
      ),
    ).toEqual([]);

    // Non-selected c0 burned out so c1/c2 shifted indices [1,2] -> [0,1] -> still casts intact pair!
    expect(
      resolveDeferredOverlayCastIndices(
        [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
        ['c1', 'c2'],
        true,
      ),
    ).toEqual([0, 1]);

    // Non-deferred cast preserves fallback resolution
    expect(
      resolveDeferredOverlayCastIndices(
        [{ id: 'c2' }, { id: 'c3' }],
        ['c1', 'c2'],
        false,
      ),
    ).toEqual([0]);
  });
});

// =========================================================================
// 6. ArenaScene High-Lamp ShopConfig Plumbing & Generalized Shop Error Copy
// =========================================================================

describe('ArenaScene shopConfig resolution & generalized shop error copy', () => {
  it('propagates lamp tiers 1 / 3 / 8 / 9 shopConfig (+10% prices, +30% incinerate, 18-card minDeckSize & unlocked pools) into openNightShop', () => {
    const save = createDefaultMetaSave();
    const basePlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 400),
    };

    const cfgT1 = resolveNightShopConfigForRun({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'arena-shopcfg-t1',
      save,
    });
    const cfgT3 = resolveNightShopConfigForRun({
      walkerId: 'lantern_bearer',
      lampTier: 3,
      seed: 'arena-shopcfg-t3',
      save,
    });

    expect(cfgT1.wickPoolMode).toBe('full');
    expect(cfgT1.externalPriceMult).toBe(1);
    expect(cfgT1.incineratePriceMult).toBe(1);
    expect(cfgT1.minDeckSize).toBe(15);
    expect(cfgT1.unlockedWickIds?.size).toBe(save.unlockedWicks.length);
    expect(cfgT1.unlockedWeaponIds?.size).toBe(save.unlockedWeapons.length);
    expect(cfgT1.unlockedWeaponIds?.has('abacus_bead')).toBe(false);

    expect(cfgT3.externalPriceMult).toBe(1.1);
    expect(cfgT3.incineratePriceMult).toBe(1);
    expect(cfgT3.minDeckSize).toBe(15);

    const shopT1 = openNightShop(1, basePlayer, [], new SeededRng('arena-shelf-seed'), cfgT1);
    const shopT3 = openNightShop(1, basePlayer, [], new SeededRng('arena-shelf-seed'), cfgT3);

    expect(shopT1.priceMult).toBe(1);
    expect(shopT3.priceMult).toBe(1.1);
    for (let i = 0; i < shopT1.slots.length; i++) {
      expect(shopT3.slots[i]!.price).toBe(
        Math.max(1, Math.round(shopT1.slots[i]!.basePrice * 1.1)),
      );
    }
    expect(getAddCardPrice(shopT3)).toBe(11);
    expect(getIncineratePrice(shopT3, cfgT3)).toBe(18);
    expect(getCurrentRerollPrice({ ...shopT3, rerollCount: 1 }, basePlayer, cfgT3)).toBe(7);

    // Tier 3 reroll preserves +10% pricing & unlocked pool filtering
    const rerolledT3 = rerollShop(shopT3, basePlayer, new SeededRng('arena-reroll-t3'), cfgT3);
    expect(rerolledT3.ok).toBe(true);
    if (rerolledT3.ok) {
      expect(rerolledT3.state.priceMult).toBe(1.1);
      for (const slot of rerolledT3.state.slots) {
        if (slot.category === 'weapon') {
          expect(cfgT3.unlockedWeaponIds?.has(slot.weaponId)).toBe(true);
        }
        if (slot.category === 'wick') {
          expect(cfgT3.unlockedWickIds?.has(slot.wickId)).toBe(true);
        }
      }
    }

    // Tier 3 still allows incinerating an 18-card deck down to 17 at 18 ink
    const t3Deck18: ShopPlayerSnapshot = { ...basePlayer, deck: basePlayer.deck.slice(0, 18) };
    const t3Inc = buyIncinerateCard(shopT3, t3Deck18, t3Deck18.deck[0]!.id, cfgT3);
    expect(t3Inc.ok).toBe(true);
    if (t3Inc.ok) {
      expect(t3Inc.cost).toBe(18);
      expect(t3Inc.player.deck).toHaveLength(17);
    }

    // Lamp Tiers 8 & 9: +10% shop prices + +30% incinerate (16 -> 23) + 18-card hard minDeckSize
    for (const tier of [8, 9] as const) {
      const cfgHigh = resolveNightShopConfigForRun({
        walkerId: 'lantern_bearer',
        lampTier: tier,
        seed: `arena-shopcfg-t${tier}`,
        save,
      });
      expect(cfgHigh.externalPriceMult).toBe(1.1);
      expect(cfgHigh.incineratePriceMult).toBe(1.3);
      expect(cfgHigh.minDeckSize).toBe(18);

      const shopHigh = openNightShop(
        1,
        basePlayer,
        [],
        new SeededRng('arena-shelf-seed'),
        cfgHigh,
      );
      expect(shopHigh.priceMult).toBe(1.1);
      expect(shopHigh.incineratePriceMult).toBe(1.3);
      expect(shopHigh.minDeckSize).toBe(18);
      expect(getIncineratePrice(shopHigh, cfgHigh)).toBe(23);

      // 19-card deck can incinerate once down to 18 for exact 23 ink
      const deck19Player: ShopPlayerSnapshot = {
        ...basePlayer,
        deck: basePlayer.deck.slice(0, 19),
      };
      const inc19 = buyIncinerateCard(shopHigh, deck19Player, deck19Player.deck[0]!.id, cfgHigh);
      expect(inc19.ok).toBe(true);
      if (!inc19.ok) return;
      expect(inc19.cost).toBe(23);
      expect(inc19.player.deck).toHaveLength(18);

      // Next night: 18-card deck is strictly blocked by MIN_DECK_SIZE_REACHED (18) & 2nd incinerate price is 31
      const shopHighN2 = openNightShop(
        2,
        inc19.player,
        [],
        new SeededRng(`arena-n2-t${tier}`),
        cfgHigh,
      );
      expect(getIncineratePrice(shopHighN2, cfgHigh)).toBe(31);
      const blocked18 = buyIncinerateCard(
        shopHighN2,
        inc19.player,
        inc19.player.deck[0]!.id,
        cfgHigh,
      );
      expect(blocked18.ok).toBe(false);
      if (!blocked18.ok) {
        expect(blocked18.error).toBe('MIN_DECK_SIZE_REACHED');
        expect(blocked18.reason).toContain('18 张');
      }
    }

    // Daily challenge: stacks anomaly shopPriceMult (e.g. Glaze Fair x1.15) into externalPriceMult
    let glazeDate: string | null = null;
    const startMs = Date.UTC(2026, 0, 1);
    for (let d = 0; d < 90 && !glazeDate; d++) {
      const dateKey = formatUtcDateKey(new Date(startMs + d * 86_400_000));
      const probe = createRunSessionSetup({ isDailyChallenge: true, dateKey, save });
      if (probe.dailyConfig!.anomaly.id === 'anomaly_glaze_fair') {
        glazeDate = dateKey;
      }
    }
    expect(glazeDate).not.toBeNull();
    const expectedDaily = createRunSessionSetup({
      isDailyChallenge: true,
      dateKey: glazeDate!,
      save,
    });
    const cfgDaily = resolveNightShopConfigForRun({
      walkerId: expectedDaily.walkerId,
      lampTier: expectedDaily.lampTier,
      seed: `daily-${glazeDate}`,
      save,
      isDailyChallenge: true,
      dailyDateKey: glazeDate,
    });
    expect(cfgDaily.externalPriceMult).toBe(expectedDaily.metaShopPriceMult);
    expect(cfgDaily.externalPriceMult!).toBeGreaterThan(1.1);

    // Malformed dailyDateKey falls back gracefully to standard lampTier config without throwing
    const cfgBadDaily = resolveNightShopConfigForRun({
      walkerId: 'lantern_bearer',
      lampTier: 8,
      seed: 'bad-daily-fallback',
      save,
      isDailyChallenge: true,
      dailyDateKey: 'not-a-date',
    });
    expect(cfgBadDaily.externalPriceMult).toBe(1.1);
    expect(cfgBadDaily.incineratePriceMult).toBe(1.3);
    expect(cfgBadDaily.minDeckSize).toBe(18);
  });

  it('uses generalized Chinese copy for MAX_DECK_SIZE_REACHED and CARD_COPY_LIMIT_REACHED across dye, tune, add & duplicate', () => {
    const expectedMaxDeckCopy = '牌组已达上限，无法继续增加符牌';
    const expectedCopyLimitCopy = '同元素同点数符牌副本已达上限，无法继续增加或改出更多副本';

    // Direct code & empty-reason fallbacks
    expect(formatShopErrorMessage('', 'MAX_DECK_SIZE_REACHED')).toBe(expectedMaxDeckCopy);
    expect(formatShopErrorMessage('MAX_DECK_SIZE_REACHED')).toBe(expectedMaxDeckCopy);
    expect(formatShopErrorMessage('MAX_DECK_SIZE_REACHED: deck full', 'MAX_DECK_SIZE_REACHED')).toBe(
      expectedMaxDeckCopy,
    );
    expect(formatShopErrorMessage('', 'CARD_COPY_LIMIT_REACHED')).toBe(expectedCopyLimitCopy);
    expect(formatShopErrorMessage('CARD_COPY_LIMIT_REACHED')).toBe(expectedCopyLimitCopy);

    // Real shopEngine CARD_COPY_LIMIT_REACHED errors from dye, tune, explicit add, and duplicate
    const base = createInitialShopPlayer('lantern_bearer', 500);
    const sixShadow10 = Array.from({ length: 6 }, (_, i) => ({
      id: `shadow10_${i}`,
      element: 'shadow' as const,
      rank: 10,
      seal: 'none' as const,
    }));
    const deck = [
      ...sixShadow10,
      { id: 'ember10', element: 'ember' as const, rank: 10, seal: 'none' as const },
      { id: 'shadow9', element: 'shadow' as const, rank: 9, seal: 'none' as const },
      ...base.deck.slice(0, 12),
    ];
    const player: ShopPlayerSnapshot = { ...base, deck };
    const shop = openNightShop(3, player, [], new SeededRng('arena-copy-cap-err'));

    const dyeRes = buyDyeCardElement(shop, player, 'ember10', 'shadow');
    expect(dyeRes.ok).toBe(false);
    if (!dyeRes.ok) {
      expect(dyeRes.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(formatShopErrorMessage(dyeRes.reason, dyeRes.error)).toBe(expectedCopyLimitCopy);
    }

    const tuneRes = buyTuneCardRank(shop, player, 'shadow9', 1);
    expect(tuneRes.ok).toBe(false);
    if (!tuneRes.ok) {
      expect(tuneRes.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(formatShopErrorMessage(tuneRes.reason, tuneRes.error)).toBe(expectedCopyLimitCopy);
    }

    const addRes = buyAddCard(shop, player, new SeededRng('add-cap'), {
      element: 'shadow',
      rank: 10,
    });
    expect(addRes.ok).toBe(false);
    if (!addRes.ok) {
      expect(addRes.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(formatShopErrorMessage(addRes.reason, addRes.error)).toBe(expectedCopyLimitCopy);
    }

    const dupRes = buyDuplicateCard(shop, player, 'shadow10_0', new SeededRng('dup-cap'));
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) {
      expect(dupRes.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(formatShopErrorMessage(dupRes.reason, dupRes.error)).toBe(expectedCopyLimitCopy);
    }

    const packShop = {
      ...shop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        choices: [{ id: 'pack_shadow10', element: 'shadow' as const, rank: 10, seal: 'none' as const }],
        remainingPicks: 1,
      },
    };
    const packRes = pickCardFromPack(packShop, player, 0);
    expect(packRes.ok).toBe(false);
    if (!packRes.ok) {
      expect(packRes.error).toBe('CARD_COPY_LIMIT_REACHED');
      expect(formatShopErrorMessage(packRes.reason, packRes.error)).toBe(expectedCopyLimitCopy);
    }

    // Clean Chinese detail reason from shopEngine for MAX_DECK_SIZE_REACHED passes through cleanly
    expect(
      formatShopErrorMessage('牌组已达上限（52/52），无法继续加牌', 'MAX_DECK_SIZE_REACHED'),
    ).toBe('牌组已达上限（52/52），无法继续加牌');
  });
});

// =========================================================================
// 7. New-Player UX Walkthrough Top-5 Fixes Regressions
// =========================================================================

describe('New-player N1–N3 walkthrough Top-5 UX fixes', () => {
  it('Fix #1: hides empty top wick bar on Night 1 onboarding, uses compact top placement, and aligns N1 reveal copy with auto-aim & bottom pair guide', () => {
    const doc = new FakeDocument();
    const uiRoot = doc.createElement('div');
    const wickZone = doc.createElement('div');
    wickZone.className = 'iw-wick-zone';
    uiRoot.appendChild(wickZone);
    doc.body.appendChild(uiRoot);

    const ui = new OnboardingSlipUI();
    ui.mount(uiRoot as unknown as HTMLElement);
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Night 1 combat with 0 wicks -> hideWickBar = true, slip gets .is-top-compact, wickZone hidden
    const vN1Move = ctrl.update(makeCtx({ night: 1, phase: 'combat', hasWicks: false }));
    expect(vN1Move.hideWickBar).toBe(true);
    expect(vN1Move.text).toContain('倒计时');
    expect(vN1Move.text).toContain('夜市');
    ui.update(vN1Move);
    ui.applyWickZoneVisibility(wickZone as unknown as HTMLElement, vN1Move.hideWickBar);
    const root = ui.getRootElement() as unknown as FakeElement;
    expect(root.classList.contains('is-top-compact')).toBe(true);
    expect(wickZone.classList.contains(ONBOARDING_WICKS_HIDDEN_CLASS)).toBe(true);

    // Hand reveal copy complements bottom pair prompt & explicitly explains auto-aim
    ctrl.update(makeCtx({ night: 1, nightElapsedSec: 2.5, dt: 2.5, playerMovedDist: 100, hasWicks: false }));
    const vReveal = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 6.0, dt: 3.5, dashedCount: 1, hasWicks: false }));
    expect(vReveal.stage).toBe('n1_hand_reveal');
    expect(vReveal.hideWickBar).toBe(true);
    expect(vReveal.text).toContain('自动瞄准');
    expect(vReveal.text).toContain('荐');
    expect(vReveal.text).toContain('1–8');
    expect(vReveal.text).toContain('E');

    // Even after N1 first cast hides the slip, empty wick bar stays hidden for the rest of Night 1
    const vPostCast = ctrl.update(makeCtx({ night: 1, nightElapsedSec: 8.0, dt: 2.0, castsThisNight: 1, hasWicks: false }));
    expect(vPostCast.visible).toBe(false);
    expect(vPostCast.hideWickBar).toBe(true);

    // Night 2 (or equipping a wick) immediately restores wick bar visibility
    const vN2 = ctrl.update(makeCtx({ night: 2, phase: 'combat', hasWicks: true, castsTotalRun: 5 }));
    expect(vN2.hideWickBar).toBe(false);
    ui.update(vN2);
    ui.applyWickZoneVisibility(wickZone as unknown as HTMLElement, vN2.hideWickBar);
    expect(root.classList.contains('is-top-compact')).toBe(false);
    expect(wickZone.classList.contains(ONBOARDING_WICKS_HIDDEN_CLASS)).toBe(false);

    ui.destroy();
  });

  it('Fix #2: docks Night 2 shop onboarding slip in flex flow right before .iw-shop-columns (zero stats overlap) and undocks cleanly on hide/combat', () => {
    const doc = new FakeDocument();
    const uiRoot = doc.createElement('div');
    const shopBackdrop = doc.createElement('div');
    shopBackdrop.className = 'iw-shop-backdrop';
    const topbar = doc.createElement('div');
    topbar.className = 'iw-shop-topbar';
    const cols = doc.createElement('div');
    cols.className = 'iw-shop-columns';
    shopBackdrop.append(topbar, cols);
    uiRoot.appendChild(shopBackdrop);
    doc.body.appendChild(uiRoot);

    const ui = new OnboardingSlipUI();
    ui.mount(uiRoot as unknown as HTMLElement);
    const ctrl = new OnboardingGuideController({ enabled: true });

    const vShop2 = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.2 }));
    ui.update(vShop2, shopBackdrop as unknown as HTMLElement);

    const root = ui.getRootElement() as unknown as FakeElement;
    expect(root.parentNode).toBe(shopBackdrop);
    expect(shopBackdrop.children.indexOf(root)).toBe(1); // Strictly between topbar (0) and cols (2)
    expect(root.classList.contains('is-shop-docked')).toBe(true);
    expect(vShop2.text).toContain('过夜自动回满生命');

    // Dismissing undocks back to uiRoot so hidden slip occupies 0px inside shop flex layout
    ctrl.dismissAll();
    const vHidden = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.1 }));
    ui.update(vHidden, shopBackdrop as unknown as HTMLElement);
    expect(root.parentNode).toBe(uiRoot);
    expect(root.classList.contains('is-shop-docked')).toBe(false);

    ui.destroy();
  });

  it('Fix #3: pauses live combat when [Tab] Build Drawer is open without affecting replays or shop phase', () => {
    expect(
      shouldPauseCombatForOverlay({
        walkerSelectOpen: false,
        phase: 'combat',
        settingsOpen: false,
        codexOpen: false,
        buildDrawerOpen: true,
        replaying: false,
      }),
    ).toBe(true);

    // Does NOT pause during F9 replay or inside shop
    expect(
      shouldPauseCombatForOverlay({
        walkerSelectOpen: false,
        phase: 'combat',
        settingsOpen: false,
        codexOpen: false,
        buildDrawerOpen: true,
        replaying: true,
      }),
    ).toBe(false);
    expect(
      shouldPauseCombatForOverlay({
        walkerSelectOpen: false,
        phase: 'shop',
        settingsOpen: false,
        codexOpen: false,
        buildDrawerOpen: true,
        replaying: false,
      }),
    ).toBe(false);
    expect(
      shouldPauseCombatForOverlay({
        walkerSelectOpen: false,
        phase: 'combat',
        settingsOpen: false,
        codexOpen: false,
        buildDrawerOpen: false,
        replaying: false,
      }),
    ).toBe(false);
  });

  it('Fix #5: graduates Night 2 copy to wick preview + burnout for players who already cast in Night 1, and differentiates Night 3 active sect resonance', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // Experienced N1 caster entering N2 with wicks gets wick-preview & 8-card burnout copy
    const vN2Grad = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 2,
        dt: 0.1,
        hasWicks: true,
        castsTotalRun: 8,
      }),
    );
    expect(vN2Grad.stage).toBe('n2_cast');
    expect(vN2Grad.tag).toBe('次夜 · 灯芯与燃尽');
    expect(vN2Grad.text).toContain('过夜已回满生命');
    expect(vN2Grad.text).toContain('顶部灯芯亮暗');
    expect(vN2Grad.text).toContain('满 8 张最左牌燃尽');

    // Night 3 with active sect resonance celebrates activated resonance
    const vN3Res = ctrl.update(
      makeCtx({
        phase: 'combat',
        night: 3,
        dt: 0.1,
        hasWicks: true,
        activeSectResonanceCount: 1,
      }),
    );
    expect(vN3Res.stage).toBe('n3_wicks');
    expect(vN3Res.tag).toBe('三夜 · 门派共鸣');
    expect(vN3Res.text).toContain('门派共鸣已激活');
    expect(vN3Res.text).toContain('从左到右');
  });

  it('switches n1_hand_reveal copy cleanly when hasTutorialCardBadges is false (retry run without 「荐」 badges) while preserving default copy', () => {
    const ctrlDefault = new OnboardingGuideController({ enabled: true });
    ctrlDefault.update(makeCtx({ night: 1, nightElapsedSec: 0, dt: 0 }));
    const vDefault = ctrlDefault.update(
      makeCtx({ night: 1, nightElapsedSec: 9.5, dt: 9.5 }),
    );
    expect(vDefault.stage).toBe('n1_hand_reveal');
    expect(vDefault.text).toContain('「荐」');

    const ctrlRetry = new OnboardingGuideController({ enabled: true });
    ctrlRetry.update(
      makeCtx({ night: 1, nightElapsedSec: 0, dt: 0, hasTutorialCardBadges: false }),
    );
    const vRetry = ctrlRetry.update(
      makeCtx({
        night: 1,
        nightElapsedSec: 9.5,
        dt: 9.5,
        hasTutorialCardBadges: false,
      }),
    );
    expect(vRetry.stage).toBe('n1_hand_reveal');
    expect(vRetry.tag).toBe('初夜 · 符牌初现');
    expect(vRetry.text).not.toContain('荐');
    expect(vRetry.text).toContain('自动瞄准');
    expect(vRetry.text).toContain('1–8');
    expect(vRetry.text).toContain('凑对子');
    expect(vRetry.text).toContain('E');
  });

  it('reactively upgrades Night 2 Shop slip for active 2-sect resonance and post-reorder confirmation while preserving default copy when omitted', () => {
    const ctrl = new OnboardingGuideController({ enabled: true });

    // 1) Default / omitted shop fields -> preserves locked n2_shop_wicks default copy verbatim
    const vDefault = ctrl.update(makeCtx({ phase: 'shop', night: 2, dt: 0.1 }));
    expect(vDefault.stage).toBe('n2_shop_wicks');
    expect(vDefault.tag).toBe('二夜夜市 · 灯芯与改牌');
    expect(vDefault.text).toContain('过夜自动回满生命');

    // 2) Only 1 wick or 2 wicks with 0 resonances -> stays on default copy
    const vOneWick = ctrl.update(
      makeCtx({
        phase: 'shop',
        night: 2,
        dt: 0.1,
        shopWickCount: 1,
        shopActiveResonanceCount: 0,
        shopWicksReordered: false,
      }),
    );
    expect(vOneWick.tag).toBe('二夜夜市 · 灯芯与改牌');

    const vTwoNoRes = ctrl.update(
      makeCtx({
        phase: 'shop',
        night: 2,
        dt: 0.1,
        shopWickCount: 2,
        shopActiveResonanceCount: 0,
        shopWicksReordered: false,
      }),
    );
    expect(vTwoNoRes.tag).toBe('二夜夜市 · 灯芯与改牌');

    // 3) >= 2 wicks + >= 1 active resonance -> celebrates resonance & guides right-column drag reorder
    const vRes = ctrl.update(
      makeCtx({
        phase: 'shop',
        night: 2,
        dt: 0.1,
        shopWickCount: 2,
        shopActiveResonanceCount: 1,
        shopWicksReordered: false,
      }),
    );
    expect(vRes.stage).toBe('n2_shop_wicks');
    expect(vRes.tag).toBe('二夜夜市 · 共鸣已亮');
    expect(vRes.text).toContain('门派共鸣已点亮');
    expect(vRes.text).toContain('拖拽调顺位');

    // 4) After reordering wicks (>= 2 wicks) -> confirms L->R order & directs to Night 3; selling below 2 falls back to default
    const vReordered = ctrl.update(
      makeCtx({
        phase: 'shop',
        night: 2,
        dt: 0.1,
        shopWickCount: 2,
        shopActiveResonanceCount: 1,
        shopWicksReordered: true,
      }),
    );
    expect(vReordered.stage).toBe('n2_shop_wicks');
    expect(vReordered.tag).toBe('二夜夜市 · 顺位已调');
    expect(vReordered.text).toContain('左先右后');
    expect(vReordered.text).toContain('第 3 夜');

    const vSoldDown = ctrl.update(
      makeCtx({
        phase: 'shop',
        night: 2,
        dt: 0.1,
        shopWickCount: 1,
        shopActiveResonanceCount: 0,
        shopWicksReordered: true,
      }),
    );
    expect(vSoldDown.tag).toBe('二夜夜市 · 灯芯与改牌');
  });
});
