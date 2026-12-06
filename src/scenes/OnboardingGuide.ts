import type { GamePhase, HandType } from '../sim/contracts';
import type { StorageLike } from '../sim/meta';

export const ONBOARDING_STORAGE_KEY = 'inkwick_onboarding_v1';
export const ONBOARDING_STYLE_ELEMENT_ID = 'inkwick-onboarding-styles';
export const ONBOARDING_HAND_HIDDEN_CLASS = 'iw-onboarding-hand-hidden';
export const ONBOARDING_HAND_MANAGED_CLASS = 'iw-onboarding-hand-managed';
export const ONBOARDING_WICKS_HIDDEN_CLASS = 'iw-onboarding-wicks-hidden';
export const COMBAT_HUD_HIDDEN_CLASS = 'iw-combat-hud-hidden';

/** Minimal storage surface needed for onboarding persistence (compatible with StorageLike & localStorage). */
export type OnboardingStorageLike = Pick<StorageLike, 'getItem' | 'setItem'>;

export type OnboardingStageId =
  | 'n1_move'
  | 'n1_dash'
  | 'n1_hand_reveal'
  | 'n1_lantern'
  | 'n1_lantern_lit'
  | 'n1_shop'
  | 'n2_cast'
  | 'n2_feedback'
  | 'n2_shop_wicks'
  | 'n3_wicks';

export type OnboardingPlacement = 'combat-top' | 'shop-bottom';

export interface ResolveOnboardingOptions {
  readonly urlSearch?: string | null;
  readonly storage?: OnboardingStorageLike | null;
  readonly hasDirectCombatParams?: boolean;
}

export interface OnboardingControllerOptions {
  readonly enabled?: boolean;
  readonly storage?: OnboardingStorageLike | null;
}

export interface OnboardingUpdateContext {
  readonly phase: GamePhase;
  readonly night: number;
  readonly nightElapsedSec: number;
  readonly dt: number;
  readonly playerMovedDist: number;
  readonly dashedCount: number;
  readonly castsThisNight: number;
  readonly lastCastHandType: HandType | null;
  readonly hasWicks: boolean;
  readonly modalOpen: boolean;
  /** Non-pausing overlay (e.g. Tab build drawer) that hides the slip while allowing timers & hand unlock to advance. */
  readonly slipSuppressed?: boolean;
  readonly replaying: boolean;
  readonly night1LanternActive?: boolean;
  readonly night1LanternLitCount?: number;
  /** Total spells cast so far across the current run (lets Night 2 graduate past redundant 1–8/E basics). */
  readonly castsTotalRun?: number;
  /** Count of activated 2/3/5 sect resonances (lets Night 3 tailor resonance vs trigger-order copy). */
  readonly activeSectResonanceCount?: number;
  /** Whether the curated Night 1 「荐」/「留」 tutorial card badges are currently displayed in HandUI (defaults true). */
  readonly hasTutorialCardBadges?: boolean;
  /** Count of equipped wicks in the Night 2 Shop (drives reactive Night 2 Shop slip copy). */
  readonly shopWickCount?: number;
  /** Count of active 2/3/5 sect resonances in the Night 2 Shop (drives reactive Night 2 Shop slip copy). */
  readonly shopActiveResonanceCount?: number;
  /** True once the player has reordered wicks inside the Night 2 Shop. */
  readonly shopWicksReordered?: boolean;
}

export interface OnboardingViewState {
  readonly active: boolean;
  readonly visible: boolean;
  readonly stage: OnboardingStageId | null;
  readonly tag: string;
  readonly text: string;
  readonly placement: OnboardingPlacement;
  readonly offsetForWicks: boolean;
  readonly hideHandDock: boolean;
  /** Hides the empty 5-slot top Wick bar during Night 1 onboarding so newcomers aren't puzzled by unlabeled empty slots. */
  readonly hideWickBar: boolean;
  readonly handJustRevealed: boolean;
  readonly completed: boolean;
}

export interface OnboardingSlipUICallbacks {
  /** Invoked when the player clicks the subtle "不再提示 ×" dismiss button on the slip. */
  readonly onDismissAll?: () => void;
}

interface StageCopy {
  readonly tag: string;
  readonly text: string;
  readonly placement: OnboardingPlacement;
}

const TIME_EPS = 1e-6;

// Progression thresholds (seconds / pixels)
const N1_MOVE_DIST_PX = 65;
const N1_MOVE_MIN_SEC = 2.2;
const N1_MOVE_TIMEOUT_SEC = 5.0;
const N1_DASH_MIN_STAGE_SEC = 1.8;
const N1_DASH_MIN_NIGHT_SEC = 5.2;
const N1_HAND_REVEAL_TIMEOUT_NIGHT_SEC = 9.5;
const N1_HAND_REVEAL_HOLD_SEC = 8.0;
const N1_LANTERN_LIT_HOLD_SEC = 3.8;
const N2_CAST_TIMEOUT_SEC = 16.0;
const N2_FEEDBACK_HOLD_SEC = 7.5;
const N3_WICKS_HOLD_SEC = 10.5;

const STAGE_COPY: Readonly<Record<Exclude<OnboardingStageId, 'n2_feedback'>, StageCopy>> = {
  n1_move: {
    tag: '初夜 · 身法',
    text: '按 WASD 或方向键移动，手执兵刃会自动挥砍近身墨灵；撑过右上倒计时即可进入夜市',
    placement: 'combat-top',
  },
  n1_dash: {
    tag: '初夜 · 冲刺',
    text: '按 Space 向移动方向冲刺，穿过怪群时短暂无敌',
    placement: 'combat-top',
  },
  n1_hand_reveal: {
    tag: '初夜 · 符牌初现',
    text: '法术自动瞄准最近敌人！照下方「荐」标按 1–8 或点选两张同点牌，按 E 或右键施放',
    placement: 'combat-top',
  },
  n1_lantern: {
    tag: '初夜 · 引灯阵',
    text: '暖金引灯阵亮起！进圈蓄力或圈边出成牌，瞬点清场并获墨滴与补牌',
    placement: 'combat-top',
  },
  n1_lantern_lit: {
    tag: '引灯点亮',
    text: '漂亮！引灯爆发已清场并获墨滴与补牌，本夜还将再亮一盏引灯',
    placement: 'combat-top',
  },
  n1_shop: {
    tag: '初入夜市',
    text: '过夜已自动回满生命！用墨滴在左栏添置兵刃（同名自动升阶合成）、器物或灯芯；整备好后点右上角「继续出战」',
    placement: 'shop-bottom',
  },
  n2_cast: {
    tag: '次夜 · 出牌施法',
    text: '过夜已回满生命！按 1–8 或点击选牌，E 或右键自动索敌出牌——凑对子伤害更高',
    placement: 'combat-top',
  },
  n2_shop_wicks: {
    tag: '二夜夜市 · 灯芯与改牌',
    text: '过夜自动回满生命！购入同门派灯芯凑 2 / 3 / 5 共鸣（右侧可拖拽调顺位），中栏还可焚化精简、染墨或调点塑牌',
    placement: 'shop-bottom',
  },
  n3_wicks: {
    tag: '三夜 · 灯芯联动',
    text: '过夜已回满生命！顶部灯芯在出牌时从左到右依次触发；每夜收官可在夜市凑 2 件同门派亮共鸣',
    placement: 'combat-top',
  },
};

const N1_LANTERN_WITH_KEYCAPS_COPY: StageCopy = {
  tag: '初夜 · 引灯阵',
  text: '暖金引灯阵亮起！进圈蓄力，或按 1–8 选成牌 E 瞬点清场',
  placement: 'combat-top',
};

const N1_HAND_REVEAL_NO_BADGES_COPY: StageCopy = {
  tag: '初夜 · 符牌初现',
  text: '法术自动瞄准最近敌人！按 1–8 或点选两张同点牌凑对子，按 E 或右键施放',
  placement: 'combat-top',
};

const N2_CAST_WICK_PREVIEW_COPY: StageCopy = {
  tag: '次夜 · 灯芯与燃尽',
  text: '过夜已回满生命！选牌时看顶部灯芯亮暗（满足条件才加伤），按 1–8 凑对子 E 自动索敌；满 8 张最左牌燃尽',
  placement: 'combat-top',
};

const N2_FEEDBACK_MADE_HAND_COPY: StageCopy = {
  tag: '成牌增威',
  text: '漂亮！成牌威力远胜散牌；满 8 张手牌时最左牌会燃尽',
  placement: 'combat-top',
};

const N2_FEEDBACK_TIP_COPY: StageCopy = {
  tag: '凑牌诀窍',
  text: '挑 2 张同点凑对子，牌散多选杂牌顺手换牌；满 8 张最左燃尽',
  placement: 'combat-top',
};

const N3_RESONANCE_ACTIVE_COPY: StageCopy = {
  tag: '三夜 · 门派共鸣',
  text: '过夜已回满生命！门派共鸣已激活，顶部灯芯从左到右依次增伤',
  placement: 'combat-top',
};

const N3_EMPTY_WICKS_COPY: StageCopy = {
  tag: '三夜 · 夜市灯芯',
  text: '过夜已回满生命！顶部灯芯槽尚空，本夜收官后可在夜市购入「灯芯」，出牌时将从左到右联动增伤',
  placement: 'combat-top',
};

const N2_SHOP_RESONANCE_READY_COPY: StageCopy = {
  tag: '二夜夜市 · 共鸣已亮',
  text: '门派共鸣已点亮！出牌时顶部灯芯从左到右依次触发——试着在右侧拖拽调顺位，把加底分灯芯放前、乘算灯芯放后',
  placement: 'shop-bottom',
};

const N2_SHOP_REORDERED_COPY: StageCopy = {
  tag: '二夜夜市 · 顺位已调',
  text: '漂亮！顺位已就绪（左先右后结算），可顺手在中栏焚化或染墨塑牌，整备好后点右上角出战第 3 夜',
  placement: 'shop-bottom',
};

const KEYCAP_TOKEN_PATTERN =
  /(?:\b(?:WASD|Space|E)\b|(?<![0-9A-Za-z])1[–-]8(?![0-9A-Za-z]))/g;

const XUAN_PAPER_GRAIN_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='0.065'/%3E%3C/svg%3E";

function clampNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

function isMadeHand(handType: HandType | null): boolean {
  return handType !== null && handType !== 'high_card';
}

const HIDDEN_VIEW_CACHE: Array<OnboardingViewState | undefined> = new Array(32);

function createHiddenView(
  active: boolean,
  completed: boolean,
  hideHandDock = false,
  handJustRevealed = false,
  hideWickBar = false,
): OnboardingViewState {
  const key =
    (active ? 1 : 0) |
    (completed ? 2 : 0) |
    (hideHandDock ? 4 : 0) |
    (handJustRevealed ? 8 : 0) |
    (hideWickBar ? 16 : 0);
  let cached = HIDDEN_VIEW_CACHE[key];
  if (cached === undefined) {
    cached = Object.freeze({
      active,
      visible: false,
      stage: null,
      tag: '',
      text: '',
      placement: 'combat-top' as const,
      offsetForWicks: false,
      hideHandDock,
      hideWickBar,
      handJustRevealed,
      completed,
    });
    HIDDEN_VIEW_CACHE[key] = cached;
  }
  return cached;
}

/** Safely reads `{ completed: boolean }` from persistent storage; never throws. */
export function readOnboardingCompleted(
  storage?: OnboardingStorageLike | null,
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return false;
    }
    return (parsed as { completed?: unknown }).completed === true;
  } catch {
    return false;
  }
}

/** Safely persists `{ completed: boolean }` to storage; returns true on success. */
export function writeOnboardingCompleted(
  storage: OnboardingStorageLike | null | undefined,
  completed: boolean,
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ completed }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves whether 3-night newcomer onboarding should run for the session:
 * - `?tutorial=1` / `?tutorial=true` => ALWAYS enabled (ignores saved completion & direct combat params).
 * - `?tutorial=0` / `?tutorial=false` => ALWAYS disabled.
 * - Otherwise => enabled iff `!hasDirectCombatParams` AND saved `completed !== true`.
 */
export function resolveOnboardingEnabled(
  options: ResolveOnboardingOptions = {},
): boolean {
  const rawSearch = options.urlSearch;
  if (typeof rawSearch === 'string' && rawSearch.length > 0) {
    try {
      const params = new URLSearchParams(rawSearch);
      const rawFlag = params.get('tutorial')?.trim().toLowerCase();
      if (rawFlag === '1' || rawFlag === 'true') {
        return true;
      }
      if (rawFlag === '0' || rawFlag === 'false') {
        return false;
      }
    } catch {
      // Fall through to default resolution when query string cannot be parsed.
    }
  }

  if (options.hasDirectCombatParams === true) {
    return false;
  }

  return !readOnboardingCompleted(options.storage);
}

/**
 * Pure, deterministic, zero-DOM state machine for Inkwick's 3-night progressive newcomer guide.
 * - Night 1: movement -> dash -> mid-night hand reveal -> Guiding Lantern prompt & ignition praise.
 * - Night 1 Shop: brief Night Market introduction (left shelf weapons/synthesis, items, wicks).
 * - Night 2: card casting ("凑对子伤害更高") -> post-cast feedback (made hand vs swap/pair tip + 8-card burnout).
 * - Night 2 Shop: Wicks + 2/3/5 sect resonance + right-column drag reorder + center deck crafting.
 * - Night 3: left-to-right wick trigger order -> auto-completes and persists completion.
 */
export class OnboardingGuideController {
  private readonly storage: OnboardingStorageLike | null;
  private enabled: boolean;
  private completed = false;
  private dismissedAll = false;

  private currentStage: OnboardingStageId | null = null;
  private stageAge = 0;
  private stageDismissed = false;

  private n1CombatDone = false;
  private n1LanternShown = false;
  private n1LanternCelebrated = false;
  private n1LanternNeedsKeycapHint = false;
  private n2CombatDone = false;
  private n2FeedbackMadeHand = false;

  private wasHandHidden = false;
  private handRevealed = false;
  private pendingHandRevealSignal = false;

  private lastView: OnboardingViewState;

  constructor(options: OnboardingControllerOptions = {}) {
    this.storage = options.storage ?? null;
    this.enabled = options.enabled ?? true;
    this.lastView = createHiddenView(this.isActive(), this.completed);
  }

  isActive(): boolean {
    return this.enabled && !this.completed && !this.dismissedAll;
  }

  isCompleted(): boolean {
    return this.completed;
  }

  getViewState(): OnboardingViewState {
    return this.lastView;
  }

  /**
   * Resets per-run onboarding stage progress for a fresh run.
   * - Passing `enabled: true` explicitly starts a fresh active tutorial run (e.g. `?tutorial=1`).
   * - Passing `enabled: false` disables onboarding for the run.
   * - Omitting `enabled` preserves `completed` (stays off once completed; restarts from Night 1 if player died early).
   */
  resetForNewRun(enabled?: boolean): void {
    if (enabled !== undefined) {
      this.enabled = enabled;
      if (enabled) {
        this.completed = false;
        this.dismissedAll = false;
      }
    }

    this.currentStage = null;
    this.stageAge = 0;
    this.stageDismissed = false;
    this.n1CombatDone = false;
    this.n1LanternShown = false;
    this.n1LanternCelebrated = false;
    this.n1LanternNeedsKeycapHint = false;
    this.n2CombatDone = false;
    this.n2FeedbackMadeHand = false;
    this.wasHandHidden = false;
    this.handRevealed = false;
    this.pendingHandRevealSignal = false;

    this.lastView = createHiddenView(this.isActive(), this.completed);
  }

  /**
   * Dismisses the currently visible slip without cancelling future stages.
   * During Night 1 pre-reveal stages (`n1_move`, `n1_dash`), the slip hides immediately while
   * progression still ensures `n1_hand_reveal` unlocks the hand dock on schedule.
   */
  dismissCurrent(): void {
    if (!this.isActive() || this.currentStage === null || !this.lastView.visible) {
      return;
    }

    if (this.currentStage === 'n3_wicks') {
      this.markCompleted();
      this.lastView = createHiddenView(false, true);
      return;
    }

    if (this.currentStage === 'n1_hand_reveal') {
      this.n1CombatDone = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      this.lastView = createHiddenView(true, false);
      return;
    }

    if (this.currentStage === 'n1_lantern') {
      this.n1CombatDone = true;
      this.n1LanternShown = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      this.lastView = createHiddenView(true, false);
      return;
    }

    if (this.currentStage === 'n1_lantern_lit') {
      this.n1CombatDone = true;
      this.n1LanternShown = true;
      this.n1LanternCelebrated = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      this.lastView = createHiddenView(true, false);
      return;
    }

    if (this.currentStage === 'n2_feedback') {
      this.n2CombatDone = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      this.lastView = createHiddenView(true, false);
      return;
    }

    this.stageDismissed = true;
    this.lastView = createHiddenView(
      true,
      false,
      this.shouldHideHandDockNow(),
      false,
    );
  }

  /**
   * Permanently dismisses onboarding for this run and persists `{ completed: true }`.
   * If invoked while Night 1's hand dock was still hidden, queues a one-frame `handJustRevealed: true`
   * signal on the next `update()` so the scene can release tutorial hand suppression immediately.
   * Safe no-op when onboarding is not active (prevents disabled/direct-combat sessions from clobbering storage).
   */
  dismissAll(): void {
    if (!this.isActive()) {
      return;
    }
    this.dismissedAll = true;
    const needsReveal = this.wasHandHidden && !this.handRevealed;
    if (needsReveal) {
      this.handRevealed = true;
      this.pendingHandRevealSignal = true;
    }
    this.markCompleted();
    this.lastView = createHiddenView(false, true, false, false);
  }

  /** Advances the onboarding state machine by one frame and returns an immutable view snapshot. */
  update(ctx: OnboardingUpdateContext): OnboardingViewState {
    // Emit queued reveal signal even if onboarding just became inactive via dismissAll().
    if (!this.isActive()) {
      const revealNow = this.consumePendingHandReveal();
      this.lastView = createHiddenView(false, this.completed, false, revealNow);
      return this.lastView;
    }

    // Hide during F9 replay without advancing timers or hiding the hand dock.
    if (ctx.replaying) {
      this.lastView = createHiddenView(true, false, false, false);
      return this.lastView;
    }

    // Hide cleanly when WalkerSelectUI / RunResultUI / modal overlays are open, without advancing timers.
    if (ctx.modalOpen) {
      const keepHandHidden =
        ctx.phase === 'combat' &&
        ctx.night === 1 &&
        !this.handRevealed &&
        !this.n1CombatDone;
      if (keepHandHidden) {
        this.wasHandHidden = true;
      }
      this.lastView = createHiddenView(true, false, keepHandHidden, false);
      return this.lastView;
    }

    // Victory completes onboarding; defeat hides without completing so newcomers keep the guide on retry.
    if (ctx.phase === 'victory') {
      const revealNow = this.releaseHiddenHandIfNeeded();
      this.markCompleted();
      this.lastView = createHiddenView(false, true, false, revealNow);
      return this.lastView;
    }

    if (ctx.phase === 'defeat') {
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      this.lastView = createHiddenView(true, false, false, false);
      return this.lastView;
    }

    // Guard invalid night values so stale stages never remain pinned on screen.
    if (!Number.isInteger(ctx.night) || ctx.night < 1) {
      const revealNow = this.releaseHiddenHandIfNeeded();
      this.lastView = createHiddenView(true, false, false, revealNow);
      return this.lastView;
    }

    // Entering Night 4+ (or clearing Night 3 into Night 3 shop) finishes 3-night onboarding.
    if (ctx.night >= 4 || (ctx.night === 3 && ctx.phase === 'shop')) {
      const revealNow = this.releaseHiddenHandIfNeeded();
      this.markCompleted();
      this.lastView = createHiddenView(false, true, false, revealNow);
      return this.lastView;
    }

    const safeDt = clampNonNegative(ctx.dt);
    const nightElapsed = clampNonNegative(ctx.nightElapsedSec);
    const movedDist = clampNonNegative(ctx.playerMovedDist);
    const dashedCount = clampNonNegative(ctx.dashedCount);
    const castsThisNight = clampNonNegative(ctx.castsThisNight);
    const night1LanternActive = ctx.night1LanternActive === true;
    const night1LanternLitCount = clampNonNegative(ctx.night1LanternLitCount ?? 0);

    let handJustRevealed = this.consumePendingHandReveal();

    if (ctx.night === 1 && ctx.phase === 'combat') {
      handJustRevealed =
        this.stepNight1Combat(
          safeDt,
          nightElapsed,
          movedDist,
          dashedCount,
          castsThisNight,
          night1LanternActive,
          night1LanternLitCount,
        ) || handJustRevealed;
    } else if (ctx.night === 1 && ctx.phase === 'shop') {
      handJustRevealed = this.releaseHiddenHandIfNeeded() || handJustRevealed;
      if (this.currentStage !== 'n1_shop') {
        this.enterStage('n1_shop');
      } else {
        this.stageAge += safeDt;
      }
    } else if (ctx.night === 2 && ctx.phase === 'combat') {
      handJustRevealed = this.releaseHiddenHandIfNeeded() || handJustRevealed;
      this.stepNight2Combat(safeDt, castsThisNight, ctx.lastCastHandType);
    } else if (ctx.night === 2 && ctx.phase === 'shop') {
      handJustRevealed = this.releaseHiddenHandIfNeeded() || handJustRevealed;
      if (this.currentStage !== 'n2_shop_wicks') {
        this.enterStage('n2_shop_wicks');
      } else {
        this.stageAge += safeDt;
      }
    } else if (ctx.night === 3 && ctx.phase === 'combat') {
      handJustRevealed = this.releaseHiddenHandIfNeeded() || handJustRevealed;
      this.stepNight3Combat(safeDt);
    }

    if (!this.isActive()) {
      this.lastView = createHiddenView(false, this.completed, false, handJustRevealed);
      return this.lastView;
    }

    const hideHandDock = this.shouldHideHandDockNow();
    if (hideHandDock) {
      this.wasHandHidden = true;
    }
    const hideWickBar = ctx.phase === 'combat' && ctx.night === 1 && !ctx.hasWicks;

    if (this.currentStage === null || this.stageDismissed) {
      this.lastView = createHiddenView(
        true,
        false,
        hideHandDock,
        handJustRevealed,
        hideWickBar,
      );
      return this.lastView;
    }

    const copy = this.resolveStageCopy(
      this.currentStage,
      ctx.hasWicks,
      clampNonNegative(ctx.castsTotalRun ?? 0),
      clampNonNegative(ctx.activeSectResonanceCount ?? 0),
      ctx.hasTutorialCardBadges !== false,
      clampNonNegative(ctx.shopWickCount ?? 0),
      clampNonNegative(ctx.shopActiveResonanceCount ?? 0),
      ctx.shopWicksReordered === true,
    );
    const offsetForWicks = copy.placement === 'combat-top' && ctx.hasWicks;

    const visibleNow = ctx.slipSuppressed !== true;
    const prev = this.lastView;
    if (
      prev.active === true &&
      prev.visible === visibleNow &&
      prev.stage === this.currentStage &&
      prev.tag === copy.tag &&
      prev.text === copy.text &&
      prev.placement === copy.placement &&
      prev.offsetForWicks === offsetForWicks &&
      prev.hideHandDock === hideHandDock &&
      prev.hideWickBar === hideWickBar &&
      prev.handJustRevealed === handJustRevealed &&
      prev.completed === false
    ) {
      return prev;
    }

    this.lastView = Object.freeze({
      active: true,
      visible: visibleNow,
      stage: this.currentStage,
      tag: copy.tag,
      text: copy.text,
      placement: copy.placement,
      offsetForWicks,
      hideHandDock,
      hideWickBar,
      handJustRevealed,
      completed: false,
    });
    return this.lastView;
  }

  private stepNight1Combat(
    dt: number,
    nightElapsedSec: number,
    playerMovedDist: number,
    dashedCount: number,
    castsThisNight: number,
    night1LanternActive: boolean,
    night1LanternLitCount: number,
  ): boolean {
    let handJustRevealed = false;

    if (!this.n1CombatDone) {
      if (
        this.currentStage !== 'n1_move' &&
        this.currentStage !== 'n1_dash' &&
        this.currentStage !== 'n1_hand_reveal'
      ) {
        this.enterStage('n1_move');
        this.wasHandHidden = true;
      }

      this.stageAge += dt;

      if (this.currentStage === 'n1_move') {
        this.wasHandHidden = true;
        if (nightElapsedSec + TIME_EPS >= N1_HAND_REVEAL_TIMEOUT_NIGHT_SEC) {
          handJustRevealed = this.transitionToHandReveal(castsThisNight);
        } else if (
          (playerMovedDist >= N1_MOVE_DIST_PX &&
            this.stageAge + TIME_EPS >= N1_MOVE_MIN_SEC) ||
          this.stageAge + TIME_EPS >= N1_MOVE_TIMEOUT_SEC
        ) {
          this.enterStage('n1_dash');
        }
      } else if (this.currentStage === 'n1_dash') {
        this.wasHandHidden = true;
        const dashReady =
          dashedCount > 0 &&
          this.stageAge + TIME_EPS >= N1_DASH_MIN_STAGE_SEC &&
          nightElapsedSec + TIME_EPS >= N1_DASH_MIN_NIGHT_SEC;
        const timedOut =
          nightElapsedSec + TIME_EPS >= N1_HAND_REVEAL_TIMEOUT_NIGHT_SEC;
        if (dashReady || timedOut) {
          handJustRevealed = this.transitionToHandReveal(castsThisNight);
        }
      } else if (this.currentStage === 'n1_hand_reveal') {
        if (
          castsThisNight > 0 ||
          this.stageAge + TIME_EPS >= N1_HAND_REVEAL_HOLD_SEC
        ) {
          this.n1CombatDone = true;
          this.currentStage = null;
          this.stageAge = 0;
          this.stageDismissed = false;
        }
      }
    }

    // Night 1 Guiding Lantern teaching stages (only after hand reveal; never re-hides hand dock).
    if (!this.handRevealed) {
      return handJustRevealed;
    }

    if (this.currentStage === 'n1_lantern_lit') {
      this.stageAge += dt;
      if (this.stageAge + TIME_EPS >= N1_LANTERN_LIT_HOLD_SEC) {
        this.currentStage = null;
        this.stageAge = 0;
        this.stageDismissed = false;
      }
      return handJustRevealed;
    }

    if (!this.n1LanternCelebrated && night1LanternLitCount >= 2) {
      // Both Night 1 lanterns are already lit (e.g. F9 replay cancel late in Night 1):
      // settle silently so we never falsely promise another lantern or leave stale Night 1 tips up.
      this.n1CombatDone = true;
      this.n1LanternShown = true;
      this.n1LanternCelebrated = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      return handJustRevealed;
    }

    if (!this.n1LanternCelebrated && night1LanternLitCount === 1) {
      this.n1CombatDone = true;
      this.n1LanternShown = true;
      this.n1LanternCelebrated = true;
      this.enterStage('n1_lantern_lit');
      return handJustRevealed;
    }

    if (this.n1LanternShown && !this.n1LanternCelebrated && !night1LanternActive) {
      // First lantern timed out unlit (even if n1_lantern was dismissed earlier):
      // hide smoothly with zero negative feedback and never disturb on lantern #2
      // (also prevents falsely promising "本夜还将再亮一盏引灯" if lantern #2 is lit later).
      this.n1LanternCelebrated = true;
      if (this.currentStage === 'n1_lantern') {
        this.currentStage = null;
        this.stageAge = 0;
        this.stageDismissed = false;
      }
      return handJustRevealed;
    }

    if (this.currentStage === 'n1_lantern') {
      this.stageAge += dt;
      return handJustRevealed;
    }

    if (!this.n1LanternShown && night1LanternActive) {
      // Carry compact 1-8 / E keycaps into n1_lantern when the player has not cast yet so
      // passive newcomers whose n1_hand_reveal appeared at 9.5s never lose hotkey instructions at 11.0s.
      this.n1CombatDone = true;
      this.n1LanternShown = true;
      this.n1LanternNeedsKeycapHint = castsThisNight === 0;
      this.enterStage('n1_lantern');
      return handJustRevealed;
    }

    if (this.n1CombatDone) {
      this.currentStage = null;
    }

    return handJustRevealed;
  }

  private transitionToHandReveal(castsThisNight: number): boolean {
    const justRevealed = !this.handRevealed;
    this.handRevealed = true;
    if (castsThisNight > 0) {
      this.n1CombatDone = true;
      this.currentStage = null;
      this.stageAge = 0;
      this.stageDismissed = false;
      return justRevealed;
    }
    this.enterStage('n1_hand_reveal');
    return justRevealed;
  }

  private stepNight2Combat(
    dt: number,
    castsThisNight: number,
    lastCastHandType: HandType | null,
  ): void {
    if (this.n2CombatDone) {
      this.currentStage = null;
      return;
    }

    if (this.currentStage !== 'n2_cast' && this.currentStage !== 'n2_feedback') {
      this.enterStage('n2_cast');
      this.n2FeedbackMadeHand = false;
    }

    this.stageAge += dt;

    if (this.currentStage === 'n2_cast') {
      if (castsThisNight > 0 || this.stageAge + TIME_EPS >= N2_CAST_TIMEOUT_SEC) {
        this.n2FeedbackMadeHand =
          castsThisNight > 0 && isMadeHand(lastCastHandType);
        this.enterStage('n2_feedback');
      }
      return;
    }

    if (this.currentStage === 'n2_feedback') {
      if (
        !this.n2FeedbackMadeHand &&
        castsThisNight > 0 &&
        isMadeHand(lastCastHandType)
      ) {
        this.n2FeedbackMadeHand = true;
      }
      if (this.stageAge + TIME_EPS >= N2_FEEDBACK_HOLD_SEC) {
        this.n2CombatDone = true;
        this.currentStage = null;
        this.stageAge = 0;
        this.stageDismissed = false;
      }
    }
  }

  private stepNight3Combat(dt: number): void {
    if (this.currentStage !== 'n3_wicks') {
      this.enterStage('n3_wicks');
    }

    this.stageAge += dt;

    if (this.stageAge + TIME_EPS >= N3_WICKS_HOLD_SEC) {
      this.markCompleted();
    }
  }

  private enterStage(stage: OnboardingStageId): void {
    this.currentStage = stage;
    this.stageAge = 0;
    this.stageDismissed = false;
  }

  private shouldHideHandDockNow(): boolean {
    return (
      !this.handRevealed &&
      (this.currentStage === 'n1_move' || this.currentStage === 'n1_dash')
    );
  }

  private releaseHiddenHandIfNeeded(): boolean {
    if (this.wasHandHidden && !this.handRevealed) {
      this.handRevealed = true;
      return true;
    }
    return false;
  }

  private consumePendingHandReveal(): boolean {
    if (!this.pendingHandRevealSignal) {
      return false;
    }
    this.pendingHandRevealSignal = false;
    return true;
  }

  private markCompleted(): void {
    this.completed = true;
    this.currentStage = null;
    this.stageAge = 0;
    this.stageDismissed = false;
    writeOnboardingCompleted(this.storage, true);
  }

  private resolveStageCopy(
    stage: OnboardingStageId,
    hasWicks: boolean,
    castsTotalRun = 0,
    activeSectResonanceCount = 0,
    hasTutorialCardBadges = true,
    shopWickCount = 0,
    shopActiveResonanceCount = 0,
    shopWicksReordered = false,
  ): StageCopy {
    if (stage === 'n1_hand_reveal' && !hasTutorialCardBadges) {
      return N1_HAND_REVEAL_NO_BADGES_COPY;
    }
    if (stage === 'n1_lantern' && this.n1LanternNeedsKeycapHint) {
      return N1_LANTERN_WITH_KEYCAPS_COPY;
    }
    if (stage === 'n2_cast' && castsTotalRun > 0 && hasWicks) {
      return N2_CAST_WICK_PREVIEW_COPY;
    }
    if (stage === 'n2_feedback') {
      return this.n2FeedbackMadeHand
        ? N2_FEEDBACK_MADE_HAND_COPY
        : N2_FEEDBACK_TIP_COPY;
    }
    if (stage === 'n2_shop_wicks') {
      if (shopWicksReordered && shopWickCount >= 2) {
        return N2_SHOP_REORDERED_COPY;
      }
      if (shopWickCount >= 2 && shopActiveResonanceCount >= 1) {
        return N2_SHOP_RESONANCE_READY_COPY;
      }
    }
    if (stage === 'n3_wicks') {
      if (!hasWicks) {
        return N3_EMPTY_WICKS_COPY;
      }
      if (activeSectResonanceCount > 0) {
        return N3_RESONANCE_ACTIVE_COPY;
      }
    }
    return STAGE_COPY[stage];
  }
}

const ONBOARDING_SLIP_CSS = `
/* =========================================================================
   《墨烛牌局》三夜渐进式宣纸新手小纸条（严守 ART_UI_DIRECTION.md §7）
   - 纯宣纸墨线（零「朱红描边 + 内发光」危险色装饰）
   - 外框全程 pointer-events: none，绝不阻断移动/出牌/夜市点击
   - 仅右侧极简「不再提示 ×」按钮启用 pointer-events: auto
   ========================================================================= */
.iw-onboarding-slip {
  position: absolute;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(640px, calc(100% - 44px));
  padding: 7px 10px 7px 14px;
  border-radius: 6px;
  background-color: #F3ECDD;
  background-image:
    url("${XUAN_PAPER_GRAIN_URI}"),
    linear-gradient(180deg, #F3ECDD 0%, #EAE0CB 100%);
  border: 1.5px solid #1A1714;
  box-shadow:
    0 4px 14px rgba(21, 18, 14, 0.22),
    inset 0 1px 0 rgba(255, 252, 245, 0.72);
  color: #1A1714;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  box-sizing: border-box;
  overflow: hidden;
  opacity: 0;
  visibility: hidden;
  transition:
    opacity 180ms ease,
    top 180ms ease,
    visibility 180ms ease;
  user-select: none;
}
.iw-onboarding-slip *,
.iw-onboarding-slip *::before,
.iw-onboarding-slip *::after {
  box-sizing: border-box;
}

/* 左侧 4px 朱砂印章色条（纯平色填充，严禁红描边或外发光） */
.iw-onboarding-accent {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 4px;
  background: #C8412D;
  pointer-events: none;
}
/* 初夜引灯阶段：左侧 4px 色条切为灯火暖金纯平色填充（严禁红/金外发光），与斗场暖金引灯阵呼应 */
.iw-onboarding-slip.is-lantern .iw-onboarding-accent {
  background: #F2B35B;
}

/* 战斗中：位于顶部灯芯栏正下方（z-index: 14 低于灯芯栏 15，悬停灯芯提示始终浮于其上） */
.iw-onboarding-slip.is-combat {
  top: 110px;
  left: 50%;
  right: auto;
  bottom: auto;
  z-index: 14;
  transform: translateX(-50%);
}
/* 初夜无灯芯且已收起空灯芯栏时贴顶居中，彻底腾出中央战场与引灯阵视野 */
.iw-onboarding-slip.is-combat.is-top-compact {
  top: 14px;
}
.iw-onboarding-slip.is-combat.is-offset-wicks {
  top: var(--iw-onboarding-top, 130px);
}
.iw-onboarding-slip.is-combat.is-visible {
  opacity: 1;
  visibility: visible;
}

/* 夜市中（独立回退定位）：紧凑两行宣纸贴条；若存在 .iw-shop-backdrop 则优先流式挂载于顶栏正下方（零遮挡三栏） */
.iw-onboarding-slip.is-shop {
  top: auto;
  left: auto;
  right: 24px;
  bottom: 18px;
  z-index: 44;
  width: min(520px, calc(100% - 44px), max(240px, calc((100% - 60px) * 0.315)));
  max-width: min(520px, calc(100% - 44px));
  flex-wrap: wrap;
  row-gap: 4px;
  column-gap: 8px;
  padding: 7px 10px 8px 14px;
  transform: none;
}
.iw-onboarding-slip.is-shop.is-shop-docked {
  position: relative;
  top: auto;
  right: auto;
  bottom: auto;
  left: auto;
  width: 100%;
  max-width: none;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  padding: 5px 12px 5px 14px;
  min-height: 32px;
  transform: none;
}
.iw-onboarding-slip.is-shop.is-visible {
  opacity: 1;
  visibility: visible;
}
.iw-onboarding-slip.is-shop .iw-onboarding-tag {
  order: 1;
}
.iw-onboarding-slip.is-shop .iw-onboarding-dismiss {
  order: 2;
  margin-left: auto;
}
.iw-onboarding-slip.is-shop .iw-onboarding-text {
  order: 3;
  flex: 1 0 100%;
  font-size: 12.5px;
}
.iw-onboarding-slip.is-shop.is-shop-docked .iw-onboarding-text {
  order: 2;
  flex: 1 1 auto;
  font-size: 12px;
}
.iw-onboarding-slip.is-shop.is-shop-docked .iw-onboarding-dismiss {
  order: 3;
  margin-left: 8px;
}

.iw-onboarding-tag {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(26, 23, 20, 0.08);
  border: 1px solid rgba(26, 23, 20, 0.28);
  color: #1A1714;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  line-height: 1.3;
  white-space: nowrap;
}

.iw-onboarding-text {
  flex: 1 1 auto;
  min-width: 0;
  color: #1A1714;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
}

.iw-onboarding-kbd {
  display: inline-block;
  padding: 0 5px;
  margin: 0 2px;
  border-radius: 3.5px;
  background: #FAF5E8;
  border: 1px solid #1A1714;
  box-shadow: 0 1px 0 #1A1714;
  color: #1A1714;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 900;
  line-height: 1.35;
  vertical-align: baseline;
  font-variant-numeric: tabular-nums;
}

.iw-onboarding-dismiss {
  flex: 0 0 auto;
  pointer-events: none;
  cursor: pointer;
  padding: 2px 7px;
  border-radius: 4px;
  background: transparent;
  border: 1px solid rgba(26, 23, 20, 0.24);
  color: #5A4F43;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.iw-onboarding-slip.is-visible .iw-onboarding-dismiss {
  pointer-events: auto;
}
.iw-onboarding-dismiss:hover {
  background: rgba(26, 23, 20, 0.08);
  border-color: rgba(26, 23, 20, 0.55);
  color: #1A1714;
}

/* 初夜前半段平滑隐藏底部手牌区：绝不触碰 dock.style.opacity（由斗场威胁透视独享）；
   使用 !important 覆盖 ArenaScene.resolveHandDockEl 的内联 transition，保留 140ms opacity 透视过渡并恢复 380ms 滑入动效 */
.iw-hand-dock.${ONBOARDING_HAND_MANAGED_CLASS} {
  transition:
    opacity 140ms ease,
    transform 380ms cubic-bezier(0.22, 1.15, 0.36, 1),
    visibility 0s linear !important;
}
.iw-hand-dock.${ONBOARDING_HAND_HIDDEN_CLASS} {
  visibility: hidden;
  transform: translate(-50%, 150px);
  pointer-events: none;
  transition: opacity 140ms ease !important;
}
.iw-hand-dock.${ONBOARDING_HAND_HIDDEN_CLASS} * {
  pointer-events: none !important;
}

/* 初夜无灯芯时收起空灯芯槽，避免新手面对五个无标题空框疑惑并腾出顶部引灯视野 */
.iw-wick-zone.${ONBOARDING_WICKS_HIDDEN_CLASS} {
  display: none !important;
}

/* 选人画面 / 夜市 / 结算期间彻底隐藏底层战斗 HUD，消除遮罩透出倒计时与底层元素残留 */
.iw-layer.${COMBAT_HUD_HIDDEN_CLASS} {
  display: none !important;
}

/* 战中按 Tab 查阅构筑速览时同步暂停战斗的轻量宣纸暂停提示条 */
.iw-build-pause-pill {
  position: absolute;
  top: var(--iw-pause-pill-top, 14px);
  left: 50%;
  transform: translateX(-50%);
  transition: top 140ms ease;
  z-index: 26;
  pointer-events: none;
  display: none;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  border-radius: 6px;
  background: #F3ECDD;
  border: 1.5px solid #1A1714;
  box-shadow: 0 4px 12px rgba(21, 18, 14, 0.28);
  color: #1A1714;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.03em;
  white-space: nowrap;
  user-select: none;
}
.iw-build-pause-pill.is-visible {
  display: flex;
}
.iw-build-pause-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #F2B35B;
  border: 1px solid #1A1714;
  flex-shrink: 0;
}

/* 新存档首屏极简三步入夜导引条（流式插于选人标题与行者网格之间，零遮挡、点开局自动移除） */
.iw-walker-welcome-strip {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  border-radius: 6px;
  background: #F3ECDD;
  border: 1.5px solid #96661C;
  color: #1A1714;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.35;
}
.iw-walker-welcome-badge {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 4px;
  background: #1A1714;
  color: #F3ECDD;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
}
.iw-walker-welcome-text {
  flex: 1 1 auto;
  min-width: 0;
  color: #1A1714;
}
`;

/** Idempotently injects `<style id="inkwick-onboarding-styles">` once per Document. */
export function injectOnboardingStyles(doc: Document = document): void {
  if (doc.getElementById(ONBOARDING_STYLE_ELEMENT_ID)) {
    return;
  }
  const style = doc.createElement('style');
  style.id = ONBOARDING_STYLE_ELEMENT_ID;
  style.textContent = ONBOARDING_SLIP_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * Pure safe DOM builder: splits body text around recognized keycap tokens (`WASD`, `Space`, `1–8`, `E`)
 * using only `createTextNode` and `<kbd>` elements (never writes raw HTML markup).
 */
function renderSlipTextWithKeycaps(
  doc: Document,
  target: HTMLElement,
  text: string,
): void {
  const nodes: Node[] = [];
  let lastIndex = 0;
  KEYCAP_TOKEN_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null = KEYCAP_TOKEN_PATTERN.exec(text);
  while (match !== null) {
    const start = match.index;
    const token = match[0];
    if (start > lastIndex) {
      nodes.push(doc.createTextNode(text.slice(lastIndex, start)));
    }
    const kbd = doc.createElement('kbd');
    kbd.className = 'iw-onboarding-kbd';
    kbd.textContent = token;
    nodes.push(kbd);

    lastIndex = start + token.length;
    match = KEYCAP_TOKEN_PATTERN.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(doc.createTextNode(text.slice(lastIndex)));
  }

  target.replaceChildren(...nodes);
}

/**
 * Xuan-paper onboarding slip renderer (pure DOM node APIs only, dirty-checked for 60Hz zero-churn updates).
 * Mounts into `#ui-root` and floats without blocking gameplay or Night Market interactions.
 */
export class OnboardingSlipUI {
  private readonly callbacks: OnboardingSlipUICallbacks;

  private homeContainerEl: HTMLElement | null = null;
  private rootEl: HTMLDivElement | null = null;
  private tagEl: HTMLSpanElement | null = null;
  private textEl: HTMLSpanElement | null = null;
  private dismissBtnEl: HTMLButtonElement | null = null;

  private lastVisible: boolean | null = null;
  private lastStage: OnboardingStageId | null = null;
  private lastIsLantern: boolean | null = null;
  private lastTag = '';
  private lastText = '';
  private lastPlacement: OnboardingPlacement | null = null;
  private lastOffsetForWicks: boolean | null = null;
  private lastTopCompact: boolean | null = null;
  private isShopDocked = false;

  private lastHandDockEl: HTMLElement | null = null;
  private lastHideHandDock: boolean | null = null;
  private lastWickZoneEl: HTMLElement | null = null;
  private lastHideWickBar: boolean | null = null;

  constructor(callbacks: OnboardingSlipUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    const doc = container.ownerDocument;
    injectOnboardingStyles(doc);

    const root = doc.createElement('div');
    root.className = 'iw-onboarding-slip is-combat';
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('aria-hidden', 'true');

    const accent = doc.createElement('span');
    accent.className = 'iw-onboarding-accent';
    accent.setAttribute('aria-hidden', 'true');

    const tag = doc.createElement('span');
    tag.className = 'iw-onboarding-tag';

    const text = doc.createElement('span');
    text.className = 'iw-onboarding-text';

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.tabIndex = -1;
    dismissBtn.className = 'iw-onboarding-dismiss';
    dismissBtn.textContent = '不再提示 ×';
    dismissBtn.setAttribute('aria-label', '关闭新手引导，不再提示');
    dismissBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault?.();
    });
    dismissBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissBtn.blur?.();
      this.callbacks.onDismissAll?.();
    });

    root.append(accent, tag, text, dismissBtn);
    container.appendChild(root);

    this.homeContainerEl = container;
    this.rootEl = root;
    this.tagEl = tag;
    this.textEl = text;
    this.dismissBtnEl = dismissBtn;

    this.lastVisible = false;
    this.lastStage = null;
    this.lastIsLantern = false;
    this.lastTag = '';
    this.lastText = '';
    this.lastPlacement = 'combat-top';
    this.lastOffsetForWicks = false;
    this.lastTopCompact = false;
    this.isShopDocked = false;
  }

  /**
   * Dirty-checked 60Hz update: performs ZERO DOM mutations when view fields are unchanged.
   * Preserves previous text during fade-out so the slip fades out smoothly without blanking.
   * When `shopBackdropEl` is provided for a visible shop slip, docks cleanly in flex flow right
   * under `.iw-shop-topbar` so all three Night Market columns remain 100% unobstructed.
   */
  update(view: OnboardingViewState, shopBackdropEl: HTMLElement | null = null): void {
    if (!this.rootEl || !this.tagEl || !this.textEl) {
      return;
    }

    if (!view.visible) {
      if (this.isShopDocked) {
        this.syncShopDock(null, false);
      }
      if (this.lastVisible !== false) {
        this.rootEl.classList.remove('is-visible');
        this.rootEl.setAttribute('aria-hidden', 'true');
        this.lastVisible = false;
      }
      return;
    }

    const shouldDockInShop =
      view.placement === 'shop-bottom' && shopBackdropEl !== null;
    this.syncShopDock(shopBackdropEl, shouldDockInShop);

    if (view.placement !== this.lastPlacement) {
      this.rootEl.classList.toggle('is-combat', view.placement === 'combat-top');
      this.rootEl.classList.toggle('is-shop', view.placement === 'shop-bottom');
      this.lastPlacement = view.placement;
    }

    const topCompact = view.placement === 'combat-top' && view.hideWickBar;
    if (topCompact !== this.lastTopCompact) {
      this.rootEl.classList.toggle('is-top-compact', topCompact);
      this.lastTopCompact = topCompact;
    }

    if (view.offsetForWicks !== this.lastOffsetForWicks) {
      this.rootEl.classList.toggle('is-offset-wicks', view.offsetForWicks);
      this.lastOffsetForWicks = view.offsetForWicks;
    }

    if (view.stage !== this.lastStage) {
      this.rootEl.setAttribute('data-stage', view.stage ?? '');
      this.lastStage = view.stage;
    }

    const isLantern =
      view.stage === 'n1_lantern' || view.stage === 'n1_lantern_lit';
    if (isLantern !== this.lastIsLantern) {
      this.rootEl.classList.toggle('is-lantern', isLantern);
      this.lastIsLantern = isLantern;
    }

    if (view.tag !== this.lastTag) {
      this.tagEl.textContent = view.tag;
      this.lastTag = view.tag;
    }

    if (view.text !== this.lastText) {
      renderSlipTextWithKeycaps(this.rootEl.ownerDocument, this.textEl, view.text);
      this.lastText = view.text;
    }

    if (this.lastVisible !== true) {
      this.rootEl.classList.add('is-visible');
      this.rootEl.setAttribute('aria-hidden', 'false');
      this.lastVisible = true;
    }
  }

  private syncShopDock(
    shopBackdropEl: HTMLElement | null,
    shouldDock: boolean,
  ): void {
    if (!this.rootEl) {
      return;
    }
    if (shouldDock && shopBackdropEl) {
      if (this.isShopDocked && this.rootEl.parentNode === shopBackdropEl) {
        return;
      }
      const colsEl =
        typeof shopBackdropEl.querySelector === 'function'
          ? shopBackdropEl.querySelector<HTMLElement>('.iw-shop-columns')
          : null;
      if (colsEl && typeof shopBackdropEl.insertBefore === 'function') {
        if (this.rootEl.parentNode !== shopBackdropEl) {
          shopBackdropEl.insertBefore(this.rootEl, colsEl);
        }
        if (!this.isShopDocked) {
          this.rootEl.classList.add('is-shop-docked');
          this.isShopDocked = true;
        }
        return;
      }
    }

    if (this.isShopDocked) {
      this.rootEl.classList.remove('is-shop-docked');
      if (this.homeContainerEl && this.rootEl.parentNode !== this.homeContainerEl) {
        this.homeContainerEl.appendChild(this.rootEl);
      }
      this.isShopDocked = false;
    }
  }

  /**
   * Smoothly hides or reveals `.iw-hand-dock` via CSS class `.iw-onboarding-hand-hidden`.
   * NEVER writes `handDockEl.style.opacity` so it never conflicts with threat occlusion.
   */
  applyHandDockVisibility(
    handDockEl: HTMLElement | null,
    hideHandDock: boolean,
  ): void {
    if (handDockEl === this.lastHandDockEl && hideHandDock === this.lastHideHandDock) {
      return;
    }

    const prevHandDockEl = this.lastHandDockEl;
    if (prevHandDockEl && prevHandDockEl !== handDockEl) {
      prevHandDockEl.classList.remove(ONBOARDING_HAND_HIDDEN_CLASS);
      prevHandDockEl.classList.remove(ONBOARDING_HAND_MANAGED_CLASS);
    }

    this.lastHandDockEl = handDockEl;
    this.lastHideHandDock = hideHandDock;

    if (!handDockEl) {
      return;
    }

    // Zero DOM churn when onboarding is disabled / never hid this hand dock
    if (
      !hideHandDock &&
      prevHandDockEl !== handDockEl &&
      !handDockEl.classList.contains(ONBOARDING_HAND_HIDDEN_CLASS)
    ) {
      return;
    }

    if (handDockEl.ownerDocument) {
      injectOnboardingStyles(handDockEl.ownerDocument);
    }
    if (hideHandDock) {
      handDockEl.classList.add(ONBOARDING_HAND_MANAGED_CLASS);
      handDockEl.classList.add(ONBOARDING_HAND_HIDDEN_CLASS);
    } else {
      handDockEl.classList.remove(ONBOARDING_HAND_HIDDEN_CLASS);
    }
  }

  /**
   * Hides the empty 5-slot `.iw-wick-zone` during Night 1 onboarding so newcomers aren't
   * greeted by 5 unlabeled empty boxes and get an unobstructed view of the Guiding Lantern.
   */
  applyWickZoneVisibility(
    wickZoneEl: HTMLElement | null,
    hideWickBar: boolean,
  ): void {
    if (wickZoneEl === this.lastWickZoneEl && hideWickBar === this.lastHideWickBar) {
      return;
    }

    const prevWickZoneEl = this.lastWickZoneEl;
    if (prevWickZoneEl && prevWickZoneEl !== wickZoneEl) {
      prevWickZoneEl.classList.remove(ONBOARDING_WICKS_HIDDEN_CLASS);
    }

    this.lastWickZoneEl = wickZoneEl;
    this.lastHideWickBar = hideWickBar;

    if (!wickZoneEl) {
      return;
    }

    if (
      !hideWickBar &&
      prevWickZoneEl !== wickZoneEl &&
      !wickZoneEl.classList.contains(ONBOARDING_WICKS_HIDDEN_CLASS)
    ) {
      return;
    }

    if (wickZoneEl.ownerDocument) {
      injectOnboardingStyles(wickZoneEl.ownerDocument);
    }
    if (hideWickBar) {
      wickZoneEl.classList.add(ONBOARDING_WICKS_HIDDEN_CLASS);
    } else {
      wickZoneEl.classList.remove(ONBOARDING_WICKS_HIDDEN_CLASS);
    }
  }

  destroy(): void {
    if (this.lastHandDockEl) {
      this.lastHandDockEl.classList.remove(ONBOARDING_HAND_HIDDEN_CLASS);
      this.lastHandDockEl.classList.remove(ONBOARDING_HAND_MANAGED_CLASS);
      this.lastHandDockEl = null;
      this.lastHideHandDock = null;
    }
    if (this.lastWickZoneEl) {
      this.lastWickZoneEl.classList.remove(ONBOARDING_WICKS_HIDDEN_CLASS);
      this.lastWickZoneEl = null;
      this.lastHideWickBar = null;
    }

    this.rootEl?.remove();
    this.homeContainerEl = null;
    this.rootEl = null;
    this.tagEl = null;
    this.textEl = null;
    this.dismissBtnEl = null;

    this.lastVisible = null;
    this.lastStage = null;
    this.lastIsLantern = null;
    this.lastTag = '';
    this.lastText = '';
    this.lastPlacement = null;
    this.lastOffsetForWicks = null;
    this.lastTopCompact = null;
    this.isShopDocked = false;
  }

  /** Exposed strictly for tests/accessibility inspection without mutating layout. */
  getRootElement(): HTMLDivElement | null {
    return this.rootEl;
  }

  /** Exposed strictly for tests to verify the dismiss button's interactive semantics. */
  getDismissButton(): HTMLButtonElement | null {
    return this.dismissBtnEl;
  }
}
