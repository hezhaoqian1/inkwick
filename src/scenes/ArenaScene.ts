import Phaser from 'phaser';
import { SynthAudio, type BgmMood, type BgmSceneContext } from '../audio';
import {
  applyStatModifiers,
  BASE_PLAYER_STATS,
  DEFAULT_STARTER_DECK_ID,
  ELEMENT_META,
  HAND_BASE_STATS,
  STARTER_DECKS_BY_ID,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  type StarterDeckId,
  type StatModifierSet,
} from '../data';
import {
  ArenaRenderer,
  createLowHpFeelScratch,
  DebugOverlay,
  isValidFusionType,
  resolveCastImpactFeel,
  resolveLowHpFeelInto,
  stepLowHpAudioWarning,
  type GraphicsQuality,
  type LowHpWarningState,
  type MutableLowHpFeelSpec,
} from '../render';
import {
  FIXED_DT,
  MAX_CAST_CARDS,
  MAX_NIGHTS,
  MAX_WEAPON_SLOTS,
  MAX_WICK_SLOTS,
  type ArenaMapId,
  type Card,
  type ElementType,
  type FusionType,
  type GamePhase,
  type HandType,
  type InputFrame,
  type SimEvent,
  type WalkerId,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../sim/contracts';
import {
  CombatSim,
  DEFAULT_ARENA_MAP_ID,
  ENEMY_HP_NIGHT_BASE,
  INK_WELLSPRING_CAST_RANGE_PX,
  isValidArenaMapId,
  MIDGAME_COUNTERPLAY_MIN_NIGHT,
  MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
  NIGHT1_LANTERN_CAST_RANGE_PX,
  normalizeArenaMapId,
  resolveLampBossModifiers,
  WEAPON_DEFS,
  type CombatRunModifiers,
  type CombatSnapshot,
  type InkWellspringState,
  type MidgameDualLanternSnapshot,
  type Night1LanternState,
} from '../sim/combat';
import {
  FixedStepClock,
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  serializeReplay,
  type ReplayInitialSetup,
  type ReplayRecording,
} from '../sim/core';
import {
  ACHIEVEMENTS_BY_ID,
  createRunSessionSetup,
  finalizeRunWithMeta,
  formatUtcDateKey,
  generateDailyChallenge,
  loadMetaSave,
  saveMetaSave,
  type MetaSaveData,
  type MetaSettings,
  type RunSessionSetup,
  type StorageLike,
} from '../sim/meta';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  buyTuneCardRank,
  canLeaveShop,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  sellWeapon,
  sellWickInShop,
  SHOP_WEAPON_CATALOG,
  skipCardPack,
  skipManualPack,
  toggleLockSlot,
  type ShopActionErrorCode,
  type ShopConfig,
  type ShopPlayerSnapshot,
  type ShopShelfItem,
  type ShopState,
} from '../sim/shop';
import {
  CodexModalUI,
  computeNight1TutorialGuidance,
  InkwickCombatOverlay,
  isNight1TutorialPairSatisfied,
  isNight1TutorialStraightSatisfied,
  RunResultUI,
  sanitizeAccessibilitySettings,
  SettingsModalUI,
  ShopUI,
  WalkerSelectUI,
  type CodexTabId,
  type DailyChallengeViewInfo,
  type Night1TutorialGuidance,
  type RunResultSummary,
  type RunStartPayload,
  type RunUnlockReward,
} from '../ui';
import {
  COMBAT_HUD_HIDDEN_CLASS,
  injectOnboardingStyles,
  OnboardingGuideController,
  OnboardingSlipUI,
  readOnboardingCompleted,
  resolveOnboardingEnabled,
  type OnboardingStageId,
  type OnboardingUpdateContext,
} from './OnboardingGuide';

export interface InkwickDebugSnapshot {
  tick: number;
  phase: GamePhase;
  night: number;
  timeRemaining: number;
  hp: number;
  maxHp: number;
  playerX: number;
  playerY: number;
  dashCharges: number;
  enemyCount: number;
  projectileCount: number;
  dropCount: number;
  kills: number;
  inkDrops: number;
  handSize: number;
  selectedCount: number;
  castCooldown: number;
  castsCount: number;
  activeSlashCount: number;
  activeSpellCount: number;
  wickCount: number;
  shopOpen: boolean;
  walkerSelectOpen: boolean;
  runResultOpen: boolean;
  settingsOpen: boolean;
  codexOpen: boolean;
  handThreatOccluded: boolean;
  readonly onboardingActive: boolean;
  readonly onboardingStage: OnboardingStageId | null;
  readonly onboardingVisible: boolean;
  readonly onboardingHandHidden: boolean;
  readonly night1Lantern: Night1LanternState | null;
  readonly night1LanternsLit: number;
  readonly inkWellspring: InkWellspringState | null;
  readonly inkWellspringsLit: number;
  readonly midgameDualLanterns?: MidgameDualLanternSnapshot | null;
  graphicsQuality: GraphicsQuality;
  reduceScreenMotion: boolean;
  fps: number;
  muted: boolean;
  arenaMapId?: ArenaMapId;
  bgmMood?: BgmMood;
  bgmPlaying?: boolean;
  stateHash: number;
}

export interface ExtendedMetaSettingsPatch extends Partial<MetaSettings> {
  graphicsQuality?: GraphicsQuality;
  reduceScreenMotion?: boolean;
}

export interface InkwickSettingsSnapshot extends MetaSettings {
  graphicsQuality: GraphicsQuality;
  reduceScreenMotion: boolean;
}

export interface InkwickSettingsApi {
  get: () => InkwickSettingsSnapshot;
  apply: (patch: Readonly<ExtendedMetaSettingsPatch>, persist?: boolean) => InkwickSettingsSnapshot;
  open: () => void;
  close: () => void;
}

export interface InkwickReplayApi {
  getRecording: () => ReplayRecording;
  exportJson: () => string;
  replayJson: (json: string) => boolean;
  replayCurrent: () => boolean;
  isReplaying: () => boolean;
}

interface InkwickDebugWindow extends Window {
  __INKWICK_DEBUG__?: () => InkwickDebugSnapshot;
  __INKWICK_REPLAY__?: InkwickReplayApi;
  __INKWICK_SETTINGS__?: InkwickSettingsApi;
}

interface MoveKeys {
  w: Phaser.Input.Keyboard.Key;
  a: Phaser.Input.Keyboard.Key;
  s: Phaser.Input.Keyboard.Key;
  d: Phaser.Input.Keyboard.Key;
  up: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
}

const DEFAULT_SEED = 'inkwick-m0';
const UI_LOGICAL_WIDTH = 1280;
const UI_LOGICAL_HEIGHT = 720;
const CAST_COOLDOWN_EPSILON_SEC = 0.001;
const PHASE_LOCKOUT_SEC = 0.45;
const FIRST_ENCOUNTER_CUE_COOLDOWN_SEC = 1.1;
const HAND_DOCK_OCCLUDE_HEIGHT_PX = 216;
const HAND_DOCK_OCCLUDE_HALF_WIDTH_PX = 460;
const HAND_DOCK_THREAT_PAD_PX = 18;
const EMPTY_INDICES: readonly number[] = [];

export interface ViewportRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface UiRootViewportTransform {
  readonly left: number;
  readonly top: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/**
 * Pure mapping from Phaser Scale.FIT canvas rect (relative to `#ui-root`'s offsetParent)
 * to logical 1280x720 `#ui-root.iw-ui-scaled` positioning & scale factors.
 */
export function computeUiRootViewportTransform(
  canvasRect: ViewportRectLike | null | undefined,
  parentRect?: ViewportRectLike | null,
  logicalWidth = UI_LOGICAL_WIDTH,
  logicalHeight = UI_LOGICAL_HEIGHT,
): UiRootViewportTransform | null {
  if (
    !canvasRect ||
    !Number.isFinite(canvasRect.width) ||
    !Number.isFinite(canvasRect.height) ||
    canvasRect.width <= 0 ||
    canvasRect.height <= 0 ||
    !Number.isFinite(logicalWidth) ||
    !Number.isFinite(logicalHeight) ||
    logicalWidth <= 0 ||
    logicalHeight <= 0
  ) {
    return null;
  }
  const parentLeft =
    parentRect && Number.isFinite(parentRect.left) ? parentRect.left : 0;
  const parentTop =
    parentRect && Number.isFinite(parentRect.top) ? parentRect.top : 0;
  const left = Number.isFinite(canvasRect.left)
    ? canvasRect.left - parentLeft
    : 0;
  const top = Number.isFinite(canvasRect.top) ? canvasRect.top - parentTop : 0;
  return {
    left,
    top,
    scaleX: canvasRect.width / logicalWidth,
    scaleY: canvasRect.height / logicalHeight,
  };
}

export interface NightShopCheckpoint {
  readonly night: number;
  readonly rngState: number;
  readonly lockedSlots: readonly ShopShelfItem[];
}

export interface ResolvedReplayCancelShopState {
  readonly rngState: number | null;
  readonly lockedSlots: ShopShelfItem[];
  readonly checkpoints: NightShopCheckpoint[];
}

function cloneShopSlots(slots: readonly ShopShelfItem[]): ShopShelfItem[] {
  const out: ShopShelfItem[] = [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s) out.push({ ...s });
  }
  return out;
}

function cloneShopCheckpoints(
  checkpoints: readonly NightShopCheckpoint[],
): NightShopCheckpoint[] {
  const out: NightShopCheckpoint[] = [];
  for (let i = 0; i < checkpoints.length; i++) {
    const cp = checkpoints[i];
    out.push({
      night: cp.night,
      rngState: cp.rngState,
      lockedSlots: cloneShopSlots(cp.lockedSlots),
    });
  }
  return out;
}

function cloneShopConfig(
  config: ShopConfig | undefined,
): ShopConfig | undefined {
  if (!config) return undefined;
  return {
    ...config,
    ...(config.unlockedWickIds
      ? { unlockedWickIds: new Set(config.unlockedWickIds) }
      : {}),
    ...(config.unlockedWeaponIds
      ? { unlockedWeaponIds: new Set(config.unlockedWeaponIds) }
      : {}),
  };
}

export interface RunNightShopConfigInput {
  readonly walkerId: WalkerId;
  readonly lampTier: number;
  readonly seed: string;
  readonly save: MetaSaveData;
  readonly starterDeckId?: StarterDeckId;
  readonly isDailyChallenge?: boolean;
  readonly dailyDateKey?: string | null;
  readonly unlockAllOverride?: boolean;
  readonly tutorialOpening?: boolean;
}

/**
 * Resolve the authoritative `RunSessionSetup` for a run via `createRunSessionSetup()`:
 * propagates Lamp Tiers 1–10, Daily Challenge anomalies, initial deck/ink/wicks/extraStatModifiers,
 * Night-1 curated tutorial opening deck, and Night Market `ShopConfig` with safe fallback if `dailyDateKey` is invalid.
 */
export function resolveRunSessionSetupForRun(
  input: RunNightShopConfigInput,
): RunSessionSetup {
  const {
    walkerId,
    lampTier,
    seed,
    save,
    starterDeckId,
    isDailyChallenge = false,
    dailyDateKey = null,
    unlockAllOverride,
    tutorialOpening,
  } = input;

  if (isDailyChallenge && dailyDateKey) {
    try {
      return createRunSessionSetup({
        walkerId,
        lampTier,
        seed,
        isDailyChallenge: true,
        dateKey: dailyDateKey,
        save,
        wickPoolMode: 'full',
        ...(unlockAllOverride !== undefined ? { unlockAllOverride } : {}),
        ...(tutorialOpening !== undefined ? { tutorialOpening } : {}),
      });
    } catch {
      // Fall back to standard lamp-tier setup if dailyDateKey is malformed
    }
  }

  return createRunSessionSetup({
    walkerId,
    lampTier,
    seed,
    isDailyChallenge: false,
    save,
    wickPoolMode: 'full',
    ...(starterDeckId !== undefined ? { starterDeckId } : {}),
    ...(unlockAllOverride !== undefined ? { unlockAllOverride } : {}),
    ...(tutorialOpening !== undefined ? { tutorialOpening } : {}),
  });
}

/**
 * Extract compact non-neutral `CombatRunModifiers` from a `RunSessionSetup`
 * (returns `undefined` for standard Lamp Tier 1 runs so replay payloads remain minimal).
 */
export function buildCombatRunModifiersFromSetup(
  setup: RunSessionSetup,
): CombatRunModifiers | undefined {
  const lamp = setup.lampModifiers;
  const anomaly = setup.dailyConfig?.anomaly.modifiers ?? {};

  const rawAnomalyEliteDelta = Number(anomaly.eliteSpawnRateDelta ?? 0);
  const anomalyEliteDelta =
    Number.isFinite(rawAnomalyEliteDelta) && rawAnomalyEliteDelta > 0
      ? rawAnomalyEliteDelta
      : 0;
  const eliteSpawnRateDelta = Number(
    (lamp.eliteSpawnRateDelta + anomalyEliteDelta).toFixed(4),
  );

  const rawAnomalyMoveMult = Number(anomaly.enemyMoveSpeedMult ?? 1);
  const anomalyMoveMult =
    Number.isFinite(rawAnomalyMoveMult) && rawAnomalyMoveMult > 0
      ? rawAnomalyMoveMult
      : 1;
  const enemyMoveSpeedMult = Number(
    (lamp.enemyMoveSpeedMult * anomalyMoveMult).toFixed(4),
  );

  const rawAnomalyEliteInkMult = Number(anomaly.eliteInkDropMult ?? 1);
  const eliteInkDropMult =
    Number.isFinite(rawAnomalyEliteInkMult) && rawAnomalyEliteInkMult > 0
      ? Number(rawAnomalyEliteInkMult.toFixed(4))
      : 1;

  const mods: CombatRunModifiers = {};
  let hasAny = false;

  if (eliteSpawnRateDelta > 0) {
    mods.eliteSpawnRateDelta = eliteSpawnRateDelta;
    hasAny = true;
  }
  if (lamp.dualAffixEliteRate > 0) {
    mods.dualAffixEliteRate = lamp.dualAffixEliteRate;
    hasAny = true;
  }
  if (enemyMoveSpeedMult !== 1) {
    mods.enemyMoveSpeedMult = enemyMoveSpeedMult;
    hasAny = true;
  }
  if (lamp.enemyProjectileSpeedMult !== 1) {
    mods.enemyProjectileSpeedMult = lamp.enemyProjectileSpeedMult;
    hasAny = true;
  }
  if (lamp.enemyHpNightGrowthFactor !== ENEMY_HP_NIGHT_BASE) {
    mods.enemyHpNightGrowthFactor = lamp.enemyHpNightGrowthFactor;
    hasAny = true;
  }
  if (eliteInkDropMult !== 1) {
    mods.eliteInkDropMult = eliteInkDropMult;
    hasAny = true;
  }
  const lampBossMods = resolveLampBossModifiers(
    setup.lampTier,
    lamp.bossHpMult,
    (lamp as { readonly bossDamageMult?: number }).bossDamageMult,
  );
  if (lampBossMods.bossHpMult !== 1) {
    mods.bossHpMult = lampBossMods.bossHpMult;
    hasAny = true;
  }
  if (lampBossMods.bossDamageMult !== 1) {
    mods.bossDamageMult = lampBossMods.bossDamageMult;
    hasAny = true;
  }
  if (lampBossMods.bossHighLampVariant) {
    mods.bossHighLampVariant = true;
    hasAny = true;
  }
  if (lamp.bossAttackRateMult !== 1) {
    mods.bossAttackRateMult = lamp.bossAttackRateMult;
    hasAny = true;
  }
  if (lamp.bossPhase3SpeedMult !== 1) {
    mods.bossPhase3SpeedMult = lamp.bossPhase3SpeedMult;
    hasAny = true;
  }
  if (setup.allHandBaseMultBonus > 0) {
    mods.allHandBaseMultBonus = setup.allHandBaseMultBonus;
    hasAny = true;
  }
  if (setup.maxInterestOverride !== undefined) {
    mods.maxInterestOverride = setup.maxInterestOverride;
    hasAny = true;
  }

  return hasAny ? mods : undefined;
}

/**
 * Resolve the authoritative `ShopConfig` for a run via `createRunSessionSetup()`:
 * propagates lamp-tier shop multipliers (`externalPriceMult`, `incineratePriceMult`, `minDeckSize`),
 * daily anomaly shop price modifiers, and meta-unlocked wick/weapon pools.
 * Safely falls back to standard mode if a daily run provides a malformed/missing `dailyDateKey`.
 */
export function resolveNightShopConfigForRun(
  input: RunNightShopConfigInput,
): ShopConfig {
  return resolveRunSessionSetupForRun(input).shopConfig;
}

/**
 * Pure rollback resolver for same-run F9 replay cancellation (`cancelReplayToLive(false)`):
 * - Same night (`liveNight >= preReplayNight`): restores exact pre-replay RNG state, locked slots,
 *   and full checkpoint stack.
 * - Earlier night (`liveNight < preReplayNight`): restores the checkpoint captured at the start of
 *   `liveNight` (falling back to the latest checkpoint <= `liveNight` or `fallbackInitialRngState` + `[]`)
 *   and truncates all future checkpoints (`cp.night > liveNight`).
 */
export function resolveReplayCancelShopState(params: {
  readonly liveNight: number;
  readonly preReplayNight: number | null;
  readonly preReplayRngState: number | null;
  readonly preReplayLockedSlots: readonly ShopShelfItem[] | null;
  readonly checkpoints: readonly NightShopCheckpoint[];
  readonly fallbackInitialRngState: number;
}): ResolvedReplayCancelShopState {
  const {
    liveNight,
    preReplayNight,
    preReplayRngState,
    preReplayLockedSlots,
    checkpoints,
    fallbackInitialRngState,
  } = params;

  const stoppedEarlierNight =
    preReplayNight !== null && liveNight < preReplayNight;

  if (!stoppedEarlierNight) {
    return {
      rngState: preReplayRngState,
      lockedSlots: preReplayLockedSlots
        ? cloneShopSlots(preReplayLockedSlots)
        : [],
      checkpoints: cloneShopCheckpoints(checkpoints),
    };
  }

  const kept: NightShopCheckpoint[] = [];
  let matched: NightShopCheckpoint | null = null;
  for (let i = 0; i < checkpoints.length; i++) {
    const cp = checkpoints[i];
    if (cp.night <= liveNight) {
      const cloned: NightShopCheckpoint = {
        night: cp.night,
        rngState: cp.rngState,
        lockedSlots: cloneShopSlots(cp.lockedSlots),
      };
      kept.push(cloned);
      if (matched === null || cloned.night >= matched.night) {
        matched = cloned;
      }
    }
  }

  if (matched !== null) {
    return {
      rngState: matched.rngState,
      lockedSlots: cloneShopSlots(matched.lockedSlots),
      checkpoints: kept,
    };
  }

  return {
    rngState: fallbackInitialRngState,
    lockedSlots: [],
    checkpoints: [
      {
        night: liveNight,
        rngState: fallbackInitialRngState,
        lockedSlots: [],
      },
    ],
  };
}

export interface OverlayRectPlanInput {
  readonly inActiveCombat: boolean;
  readonly handVisibleInCombat: boolean;
  readonly hasActiveBoss: boolean;
  readonly hasWicks: boolean;
  readonly buildDrawerOpen?: boolean;
  readonly wickBarHidden?: boolean;
  readonly viewportRectsDirty: boolean;
  readonly dockRectDirty: boolean;
  readonly wickRectDirty: boolean;
  readonly hasCachedCanvasRect: boolean;
  readonly hasCachedDockRect: boolean;
  readonly hasCachedWickRect: boolean;
  readonly dockRevealSettleTimer: number;
}

export interface OverlayRectMeasurementPlan {
  readonly syncViewport: boolean;
  readonly measureCanvas: boolean;
  readonly measureDock: boolean;
  readonly clearCachedDock: boolean;
  readonly measureWick: boolean;
}

/**
 * Pure read-before-write DOMRect scheduler for `ArenaScene.syncCombatOverlay()`:
 * - Defers dock & wick measurements to the next frame whenever `viewportRectsDirty` is true so
 *   `#ui-root` transform writes NEVER cause same-frame forced synchronous layout.
 * - Skips `.iw-hand-dock` measurement and clears `cachedDockRect` while `dockRevealSettleTimer > 0`
 *   (Night 1 380ms slide-in) so off-screen intermediate rects are never cached.
 * - Steady-state 60Hz frames return all-false (0 `getBoundingClientRect()` calls).
 */
export function planOverlayRectMeasurements(
  input: OverlayRectPlanInput,
): OverlayRectMeasurementPlan {
  const needsWickRect =
    input.inActiveCombat &&
    input.wickBarHidden !== true &&
    (input.hasActiveBoss || input.hasWicks || input.buildDrawerOpen === true);
  const needsCanvasRect = input.handVisibleInCombat || needsWickRect;
  const dockSettling = input.dockRevealSettleTimer > 0;

  if (input.viewportRectsDirty) {
    return {
      syncViewport: true,
      measureCanvas: false,
      measureDock: false,
      clearCachedDock: dockSettling,
      measureWick: false,
    };
  }

  return {
    syncViewport: false,
    measureCanvas: needsCanvasRect && !input.hasCachedCanvasRect,
    measureDock:
      input.handVisibleInCombat &&
      !dockSettling &&
      (input.dockRectDirty || !input.hasCachedDockRect),
    clearCachedDock: dockSettling,
    measureWick:
      needsWickRect && (input.wickRectDirty || !input.hasCachedWickRect),
  };
}

export interface CombatOverlaySyncCadenceInput {
  readonly force: boolean;
  readonly inActiveCombat: boolean;
  readonly buildDrawerOpen: boolean;
  readonly replaying: boolean;
  readonly elapsedSinceLastSyncSec: number;
  readonly enemyCount: number;
  readonly discreteChanged: boolean;
  readonly rectsDirty: boolean;
}

/**
 * Adaptive DOM overlay sync gate for `ArenaScene.syncCombatOverlay()`:
 * - Always flushes with 0ms latency on any discrete state change (card draw/cast/burn,
 *   selection, HP/dash/phase/night/boss/modal/drawer/onboarding change, whole-second timer tick,
 *   or pending DOMRect measurement).
 * - Throttles purely continuous 60Hz bar/counter churn (progress fills, rapid swarm kills/ink)
 *   to ~13.3Hz (75ms) under dense 40+ enemy swarms and ~30Hz (33ms) in lighter waves,
 *   slashing Blink Layout/UpdateLayoutTree/Paint/Layerize overhead without touching `src/ui/*`.
 */
export function shouldSyncCombatOverlayThisFrame(
  input: CombatOverlaySyncCadenceInput,
): boolean {
  if (
    input.force ||
    !input.inActiveCombat ||
    input.buildDrawerOpen ||
    input.replaying ||
    input.discreteChanged ||
    input.rectsDirty
  ) {
    return true;
  }
  const minIntervalSec = input.enemyCount >= 40 ? 0.075 : 0.033;
  return (
    Number.isFinite(input.elapsedSinceLastSyncSec) &&
    input.elapsedSinceLastSyncSec >= minIntervalSec
  );
}

export interface BuildPausePillTopInput {
  readonly wickBarHidden: boolean;
  readonly wickBottomGameY: number | null;
  readonly hasActiveBoss: boolean;
  readonly hasWicks: boolean;
}

/**
 * Pure vertical clearance calculator for `.iw-build-pause-pill` (`--iw-pause-pill-top`)
 * when `[Tab]` opens the in-combat build drawer:
 * - Hidden top wick rack (Night 1 0-wick onboarding): returns `null` (CSS falls back to `14px`).
 * - Measured finite `wickBottomGameY > 0`: places pill `8px` below the wick rack / sect strip,
 *   plus an extra `52px` (`44px` Boss HP bar + `8px` gap) when a live Boss HP bar is active.
 * - Missing/non-finite first-frame `wickBottomGameY`: returns safe non-overlapping fallback
 *   (`190` with active Boss, `140` with wicks, `108` with 0-wick visible rack) so frame 1 never flashes at `14px`.
 */
export function computeBuildPausePillTopPx(
  input: BuildPausePillTopInput,
): number | null {
  if (input.wickBarHidden) {
    return null;
  }
  if (
    input.wickBottomGameY !== null &&
    Number.isFinite(input.wickBottomGameY) &&
    input.wickBottomGameY > 0
  ) {
    const wickClearY = input.wickBottomGameY + 8;
    if (input.hasActiveBoss) {
      // ArenaRenderer.setBossHudTopY clamps Boss HP bar top to >= 104px (height 44px)
      const bossHudTopY = Math.max(104, wickClearY);
      return Math.min(480, Math.round(bossHudTopY + 44 + 8));
    }
    return Math.min(480, Math.max(14, Math.round(wickClearY)));
  }
  if (input.hasActiveBoss) {
    return 190;
  }
  return input.hasWicks ? 140 : 108;
}

export interface WickLayoutFingerprint {
  night: number;
  count: number;
  readonly ids: (string | undefined)[];
  readonly sects: (string | undefined)[];
  readonly secondarySects: (string | undefined)[];
}

export function createWickLayoutFingerprint(): WickLayoutFingerprint {
  return {
    night: -1,
    count: -1,
    ids: new Array<string | undefined>(MAX_WICK_SLOTS),
    sects: new Array<string | undefined>(MAX_WICK_SLOTS),
    secondarySects: new Array<string | undefined>(MAX_WICK_SLOTS),
  };
}

/**
 * Zero-allocation WickBar layout change detector.
 * Compares `night`, `wicks.length`, and up to `MAX_WICK_SLOTS` (5) layout-affecting fields
 * (`id`, `sect`, `secondarySect`), intentionally ignoring `stacks` and array reference identity.
 */
export function syncWickLayoutFingerprint(
  fp: WickLayoutFingerprint,
  night: number,
  wicks: readonly WickState[],
): boolean {
  const count = wicks.length;
  const limit = count < MAX_WICK_SLOTS ? count : MAX_WICK_SLOTS;
  let changed = fp.night !== night || fp.count !== count;

  for (let i = 0; i < limit; i++) {
    const w = wicks[i];
    if (
      fp.ids[i] !== w.id ||
      fp.sects[i] !== w.sect ||
      fp.secondarySects[i] !== w.secondarySect
    ) {
      changed = true;
      fp.ids[i] = w.id;
      fp.sects[i] = w.sect;
      fp.secondarySects[i] = w.secondarySect;
    }
  }
  for (let i = limit; i < MAX_WICK_SLOTS; i++) {
    if (
      fp.ids[i] !== undefined ||
      fp.sects[i] !== undefined ||
      fp.secondarySects[i] !== undefined
    ) {
      changed = true;
      fp.ids[i] = undefined;
      fp.sects[i] = undefined;
      fp.secondarySects[i] = undefined;
    }
  }

  if (changed) {
    fp.night = night;
    fp.count = count;
  }
  return changed;
}

/**
 * Decide whether cancelling an F9 replay to live (`cancelReplayToLive(false)`) must reset
 * onboarding trackers and/or onboarding stage progress (including same-night earlier-tick cancels
 * during Nights 1-3 while onboarding is active).
 */
export function shouldResetOnboardingOnReplayCancel(params: {
  readonly wasExternalReplay: boolean;
  readonly liveNight: number;
  readonly liveTick: number;
  readonly preReplayNight: number | null;
  readonly preReplayTick: number | null;
  readonly onboardingActive: boolean;
  readonly liveAutoDrawPaused?: boolean;
}): {
  readonly resetTrackers: boolean;
  readonly resetGuide: boolean;
} {
  if (params.wasExternalReplay) {
    return { resetTrackers: true, resetGuide: true };
  }
  const stoppedEarlierNight =
    params.preReplayNight !== null && params.liveNight < params.preReplayNight;
  const stoppedEarlierTick =
    params.preReplayTick !== null && params.liveTick < params.preReplayTick;
  const resetTrackers = stoppedEarlierNight || stoppedEarlierTick;
  // Never reset Night-1 onboarding back to hidden-hand `n1_move` if timed auto-draw has already resumed,
  // otherwise `.iw-hand-dock` would re-hide while cards silently burn out off-screen.
  const blockNight1HiddenHandReset =
    params.liveNight === 1 && params.liveAutoDrawPaused === false;
  const resetGuide =
    !blockNight1HiddenHandReset &&
    (stoppedEarlierNight ||
      (stoppedEarlierTick && params.liveNight <= 3 && params.onboardingActive));
  return { resetTrackers, resetGuide };
}

/**
 * Resolve latched overlay cast card IDs into current hand indices.
 * If the cast was deferred by 1 fixed tick due to sub-1ms residual cooldown and ANY selected
 * card vanished in that tick (e.g. leftmost card burned out on full-hand draw), abort cleanly
 * (`[]`) so the player never accidentally casts a truncated partial hand.
 */
export function resolveDeferredOverlayCastIndices(
  hand: readonly { readonly id: string }[],
  pendingIds: readonly string[],
  wasDeferred: boolean,
): number[] {
  if (pendingIds.length === 0) return [];
  const indices: number[] = [];
  for (let i = 0; i < pendingIds.length; i++) {
    const idx = hand.findIndex((c) => c.id === pendingIds[i]);
    if (idx < 0) {
      if (wasDeferred) return [];
      continue;
    }
    if (!indices.includes(idx)) {
      indices.push(idx);
    }
  }
  return indices;
}

/**
 * Decide how a queued cast should be handled on the current fixed simulation tick.
 * - `dispatch`: `castCooldownRemaining <= 0` — safe to pass to `CombatSim.step()` / `CardEngine.cast()`.
 * - `defer`: `0 < castCooldownRemaining <= 0.001` — keep queued for 1 fixed tick so
 *   `updateCardDeckTick(FIXED_DT)` zeroes the sub-millisecond residual before casting
 *   (prevents swallowed casts & dirty `ReplayRecorder` entries).
 * - `drop`: hand hidden or cooldown still meaningfully active (> 0.001s) — clear pending state.
 */
export function resolveCastDispatchAction(
  onboardingHandHidden: boolean,
  castCooldownRemaining: number,
): 'dispatch' | 'defer' | 'drop' {
  if (onboardingHandHidden) return 'drop';
  if (castCooldownRemaining <= 0) return 'dispatch';
  if (castCooldownRemaining <= CAST_COOLDOWN_EPSILON_SEC) return 'defer';
  return 'drop';
}

/**
 * Pure helper: card auto-draw starts paused whenever Night-1 onboarding is active and
 * will hide `.iw-hand-dock` during `n1_move` / `n1_dash` (regardless of URL debug overrides).
 */
export function resolveInitialAutoDrawPause(
  night: number,
  onboardingEnabled: boolean,
): boolean {
  return night === 1 && onboardingEnabled;
}

/**
 * Pure helper: suppress the legacy `n1_shop` bottom-right onboarding slip when Night-1 ShopUI's
 * 3-step interactive guide strip is active so newcomers never see two conflicting shop guides,
 * while preserving Night 2's `n2_shop` 5-slot wick ordering slip.
 */
export function shouldSuppressOnboardingSlipForShopGuide(
  phase: GamePhase,
  night: number,
  firstShopGuideActive: boolean,
): boolean {
  return phase === 'shop' && night === 1 && firstShopGuideActive;
}

export interface CombatPauseOverlayInput {
  readonly walkerSelectOpen: boolean;
  readonly phase: GamePhase;
  readonly settingsOpen: boolean;
  readonly codexOpen: boolean;
  readonly buildDrawerOpen: boolean;
  readonly replaying: boolean;
}

/**
 * Determines whether live combat simulation should pause for an open overlay.
 * Includes the in-combat `[Tab]` Build Drawer (alongside Settings & Codex) so newcomers
 * can read stats/wicks/resonances safely without getting chunked mid-wave.
 */
export function shouldPauseCombatForOverlay(
  input: CombatPauseOverlayInput,
): boolean {
  if (input.walkerSelectOpen) {
    return true;
  }
  if (input.phase !== 'combat') {
    return false;
  }
  if (input.settingsOpen || input.codexOpen) {
    return true;
  }
  return !input.replaying && input.buildDrawerOpen;
}

function countActiveSectResonances(wicks: readonly WickState[]): number {
  if (wicks.length < 2) {
    return 0;
  }
  let ember = 0;
  let frost = 0;
  let thunder = 0;
  let shadow = 0;
  let misc = 0;
  for (let i = 0; i < wicks.length; i++) {
    const w = wicks[i];
    const primary = w.sect;
    if (primary === 'ember') ember += 1;
    else if (primary === 'frost') frost += 1;
    else if (primary === 'thunder') thunder += 1;
    else if (primary === 'shadow') shadow += 1;
    else if (primary === 'misc') misc += 1;

    const secondary = w.secondarySect ?? WICKS_BY_ID[w.id]?.secondarySect;
    if (secondary !== undefined && secondary !== primary) {
      if (secondary === 'ember') ember += 1;
      else if (secondary === 'frost') frost += 1;
      else if (secondary === 'thunder') thunder += 1;
      else if (secondary === 'shadow') shadow += 1;
      else if (secondary === 'misc') misc += 1;
    }
  }
  let active = 0;
  if (ember >= 2) active += 1;
  if (frost >= 2) active += 1;
  if (thunder >= 2) active += 1;
  if (shadow >= 2) active += 1;
  if (misc >= 2) active += 1;
  return active;
}

const BOSS_PILLAR_THREAT_RADIUS_UNLIT = 34;
const BOSS_PILLAR_THREAT_RADIUS_LIT = 40;

export const EMPTY_DASH_FEEDBACK_COOLDOWN_SEC = 0.38;

export interface EmptyDashFeedbackInput {
  readonly phase: string;
  readonly replaying: boolean;
  readonly dashCharges: number;
  readonly dashActiveTimer: number;
  readonly cooldownRemaining: number;
}

/**
 * Pure presentation-only gate for the "dash recharging" cue when `[Space]` is pressed
 * with 0 dash charges in live combat (never alters `CombatSim` or `ReplayRecorder` inputs).
 */
export function shouldTriggerEmptyDashFeedback(
  input: EmptyDashFeedbackInput,
): boolean {
  if (input.phase !== 'combat' || input.replaying) {
    return false;
  }
  if (
    !Number.isFinite(input.dashCharges) ||
    !Number.isFinite(input.dashActiveTimer) ||
    !Number.isFinite(input.cooldownRemaining)
  ) {
    return false;
  }
  return (
    input.dashCharges <= 0 &&
    input.dashActiveTimer <= 0 &&
    input.cooldownRemaining <= 0
  );
}

/**
 * Zero-allocation Liang-Barsky exact intersection test between closed 2D line segment
 * `(x1, y1) -> (x2, y2)` and closed axis-aligned bounding box `[minX, maxX] x [minY, maxY]`.
 * Cleanly handles degenerate zero-length segments, axis-aligned segments, inverted bounds,
 * and non-finite inputs.
 */
export function segmentIntersectsAabb(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): boolean {
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY)
  ) {
    return false;
  }
  if (minX > maxX || minY > maxY) {
    return false;
  }
  if (
    (x1 < minX && x2 < minX) ||
    (x1 > maxX && x2 > maxX) ||
    (y1 < minY && y2 < minY) ||
    (y1 > maxY && y2 > maxY)
  ) {
    return false;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return false;
  }
  if (dx === 0 && dy === 0) {
    return x1 >= minX && x1 <= maxX && y1 >= minY && y1 <= maxY;
  }

  let t0 = 0;
  let t1 = 1;

  if (dx === 0) {
    if (x1 < minX || x1 > maxX) return false;
  } else if (dx > 0) {
    const rEnter = (minX - x1) / dx;
    if (rEnter > t1) return false;
    if (rEnter > t0) t0 = rEnter;
    const rExit = (maxX - x1) / dx;
    if (rExit < t0) return false;
    if (rExit < t1) t1 = rExit;
  } else {
    const rEnter = (maxX - x1) / dx;
    if (rEnter > t1) return false;
    if (rEnter > t0) t0 = rEnter;
    const rExit = (minX - x1) / dx;
    if (rExit < t0) return false;
    if (rExit < t1) t1 = rExit;
  }

  if (dy === 0) {
    if (y1 < minY || y1 > maxY) return false;
  } else if (dy > 0) {
    const rEnter = (minY - y1) / dy;
    if (rEnter > t1) return false;
    if (rEnter > t0) t0 = rEnter;
    const rExit = (maxY - y1) / dy;
    if (rExit < t0) return false;
    if (rExit < t1) t1 = rExit;
  } else {
    const rEnter = (maxY - y1) / dy;
    if (rEnter > t1) return false;
    if (rEnter > t0) t0 = rEnter;
    const rExit = (minY - y1) / dy;
    if (rExit < t0) return false;
    if (rExit < t1) t1 = rExit;
  }

  return t0 <= t1;
}

/**
 * Zero-allocation world-space AABB threat check for `.iw-hand-dock` translucency occlusion.
 * Covers enemies (with telegraph radius), Boss aimLines (exact Liang-Barsky segment-vs-AABB),
 * Boss floor danger zones (`lantern_cinder_zones` / `ink_tide_surge`), N14 Boss lantern pillars
 * (`pillars`), hostile projectiles, Night-1/Wellspring beacons, and N8/10/11/13 Dual Talisman Lanterns.
 */
export function hasHandDockThreat(
  snap: CombatSnapshot,
  worldLeft: number,
  worldRight: number,
  worldTop: number,
  worldBottom: number,
  arena?: { readonly height: number; readonly wallInset: number },
): boolean {
  const enemies = snap.enemies;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.hp <= 0) continue;
    const r = e.telegraphRadius > e.radius ? e.telegraphRadius : e.radius;
    if (
      e.y + r >= worldTop &&
      e.y - r <= worldBottom &&
      e.x + r >= worldLeft &&
      e.x - r <= worldRight
    ) {
      return true;
    }
  }

  if (snap.boss) {
    const aimLines = snap.boss.aimLines;
    for (let i = 0; i < aimLines.length; i++) {
      const ray = aimLines[i];
      if (
        segmentIntersectsAabb(
          ray.x1,
          ray.y1,
          ray.x2,
          ray.y2,
          worldLeft,
          worldTop,
          worldRight,
          worldBottom,
        )
      ) {
        return true;
      }
    }

    const zones = snap.boss.zones;
    if (zones && zones.length > 0) {
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        const r = z.radius;
        if (
          z.y + r >= worldTop &&
          z.y - r <= worldBottom &&
          z.x + r >= worldLeft &&
          z.x - r <= worldRight
        ) {
          return true;
        }
      }
    }

    // N14 Thousand Lantern Pavilion cardinal lantern pillars (zero-alloc AABB overlap)
    const pillars = snap.boss.pillars;
    if (pillars && pillars.length > 0) {
      for (let i = 0; i < pillars.length; i++) {
        const pl = pillars[i];
        if (!Number.isFinite(pl.x) || !Number.isFinite(pl.y)) continue;
        const chargeProgress = Number.isFinite(pl.chargeProgress)
          ? pl.chargeProgress
          : 0;
        const r =
          pl.lit || chargeProgress > 0
            ? BOSS_PILLAR_THREAT_RADIUS_LIT
            : BOSS_PILLAR_THREAT_RADIUS_UNLIT;
        if (
          pl.y + r >= worldTop &&
          pl.y - r <= worldBottom &&
          pl.x + r >= worldLeft &&
          pl.x - r <= worldRight
        ) {
          return true;
        }
      }
    }

    // Southern advancing Ink Sea shoreline: dim dock when player approaches south edge hidden under hand dock,
    // without permanently dimming the hand while safely fighting in the center of the Phase-3 sanctuary.
    const inkSeaInset = snap.boss.inkSeaInset ?? 0;
    if (inkSeaInset > 0 && arena) {
      const southSeaEdgeY = arena.height - arena.wallInset - inkSeaInset;
      if (
        southSeaEdgeY >= worldTop &&
        southSeaEdgeY <= worldBottom &&
        southSeaEdgeY - snap.player.y <= 210
      ) {
        return true;
      }
    }
  }

  const projectiles = snap.projectiles;
  for (let i = 0; i < projectiles.length; i++) {
    const pr = projectiles[i];
    if (pr.owner !== 'enemy') continue;
    if (
      pr.y + pr.radius >= worldTop &&
      pr.y - pr.radius <= worldBottom &&
      pr.x + pr.radius >= worldLeft &&
      pr.x - pr.radius <= worldRight
    ) {
      return true;
    }
  }

  if (snap.night1Lantern) {
    const nl = snap.night1Lantern;
    if (
      nl.y + nl.radius >= worldTop &&
      nl.y - nl.radius <= worldBottom &&
      nl.x + nl.radius >= worldLeft &&
      nl.x - nl.radius <= worldRight
    ) {
      return true;
    }
  }

  if (snap.inkWellspring) {
    const iw = snap.inkWellspring;
    if (
      iw.y + iw.radius >= worldTop &&
      iw.y - iw.radius <= worldBottom &&
      iw.x + iw.radius >= worldLeft &&
      iw.x - iw.radius <= worldRight
    ) {
      return true;
    }
  }

  if (snap.midgameDualLanterns && snap.midgameDualLanterns.active.length > 0) {
    const active = snap.midgameDualLanterns.active;
    for (let i = 0; i < active.length; i++) {
      const dl = active[i];
      if (
        dl.y + dl.radius >= worldTop &&
        dl.y - dl.radius <= worldBottom &&
        dl.x + dl.radius >= worldLeft &&
        dl.x - dl.radius <= worldRight
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Infer exact spell-lifesteal HP gained in a drained event batch without modifying `contracts.ts`:
 * mirrors `CombatSim.executeSpellLanding()` (`lifestealRate`, 15% `maxHp` cap, excludes Burn DoT
 * and `ink_seal_pulse` overflow damage) and takes `min(expectedSpellHeal, observedNetGain)` so
 * passive `hpRegen` never triggers false-positive heal popups or inflates displayed numbers.
 */
export function computeObservedSpellLifestealHeal(
  events: readonly SimEvent[],
  prevHp: number,
  nextHp: number,
  maxHp: number,
): number {
  if (events.length === 0 || maxHp <= 0) return 0;

  let activeSpellTick = -1;
  let activeLifestealRate = 0;
  let activeSpellDmg = 0;
  let totalExpectedHeal = 0;
  let damageTaken = 0;
  let inInkSealPulse = false;
  let inkSealPulseTick = -1;
  let inkSealPulseElement: ElementType | null = null;

  const flushActiveSpell = (): void => {
    if (activeLifestealRate > 0 && activeSpellDmg > 0) {
      totalExpectedHeal += Math.round(
        Math.min(maxHp * 0.15, activeSpellDmg * activeLifestealRate),
      );
    }
    activeSpellTick = -1;
    activeLifestealRate = 0;
    activeSpellDmg = 0;
  };

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (inInkSealPulse && ev.tick !== inkSealPulseTick) {
      inInkSealPulse = false;
      inkSealPulseElement = null;
    }

    switch (ev.type) {
      case 'player_damaged':
        if (!ev.dodged) {
          damageTaken += ev.amount;
        }
        break;

      case 'card_burned_out':
        if (ev.card.seal === 'ink_seal') {
          inInkSealPulse = true;
          inkSealPulseTick = ev.tick;
          inkSealPulseElement = ev.card.element;
        }
        break;

      case 'card_drawn':
      case 'weapon_fired':
      case 'enemy_killed':
        inInkSealPulse = false;
        inkSealPulseElement = null;
        break;

      case 'spell_cast': {
        flushActiveSpell();
        inInkSealPulse = false;
        inkSealPulseElement = null;

        const b = ev.breakdown;
        const fusion = b.fusionType;
        const element = b.primaryElement;
        const rawLs = b.spellModifiers?.lifestealBonus;
        const lsBonus =
          rawLs !== undefined && Number.isFinite(rawLs) ? rawLs : 0;
        const includesShadow =
          fusion === 'ember_shadow' ||
          fusion === 'frost_shadow' ||
          fusion === 'thunder_shadow' ||
          (!fusion && element === 'shadow');
        activeLifestealRate = Math.max(0, (includesShadow ? 0.08 : 0) + lsBonus);
        activeSpellTick = ev.tick;
        activeSpellDmg = 0;
        break;
      }

      case 'damage_dealt': {
        if (ev.isDot === true || ev.isSpell !== true || ev.amount <= 0) {
          break;
        }
        if (inInkSealPulse) {
          if (!ev.crit && ev.element === inkSealPulseElement) {
            break;
          }
          inInkSealPulse = false;
          inkSealPulseElement = null;
        }
        if (activeLifestealRate > 0 && ev.tick === activeSpellTick) {
          activeSpellDmg += ev.amount;
        }
        break;
      }

      default:
        break;
    }
  }

  flushActiveSpell();
  if (totalExpectedHeal < 1) return 0;

  const observedGain = Math.max(0, Math.round(nextHp - prevHp + damageTaken));
  return Math.min(totalExpectedHeal, observedGain);
}

const SHOP_WEAPON_NAME_BY_ID: Readonly<Record<string, string>> = Object.fromEntries(
  SHOP_WEAPON_CATALOG.map((w) => [w.id, w.name]),
);

const SHOP_ERROR_ZH_BY_CODE: Readonly<Record<ShopActionErrorCode, string>> = {
  INSUFFICIENT_INK: '墨滴不足，无法完成操作',
  INVALID_SLOT: '无效的货架槽位',
  ALREADY_SOLD: '该商品已售罄',
  PENDING_CARD_PACK: '请先完成或跳过当前符牌包选择',
  NO_PENDING_CARD_PACK: '当前没有待开启的符牌包',
  PENDING_MANUAL_PACK: '请先完成或跳过当前秘籍卷轴选择',
  NO_PENDING_MANUAL_PACK: '当前没有待开启的秘籍卷轴',
  INVALID_PACK_CHOICE: '无效的选项索引',
  WEAPON_SLOTS_FULL: '兵刃栏已满且无可合成的同名同阶兵刃',
  INVALID_WEAPON_INDEX: '无效的兵刃槽位',
  CANNOT_SELL_LAST_WEAPON: '至少需保留 1 把防身兵刃，无法出售',
  WICK_SLOTS_FULL: '灯芯槽位已满',
  DUPLICATE_WICK: '已装备同名灯芯',
  DUAL_SECT_LIMIT_REACHED: '槽内「并蒂」灯芯已达上限',
  INCINERATE_NIGHT_LIMIT_REACHED: '本夜焚化次数已达上限',
  MIN_DECK_SIZE_REACHED: '牌组已达最低下限，无法继续焚化',
  DYE_NIGHT_LIMIT_REACHED: '本夜染墨次数已达上限',
  SAME_ELEMENT: '该符牌已是目标元素，无法重复染墨',
  TUNE_NIGHT_LIMIT_REACHED: '本夜调点次数已达上限',
  RANK_OUT_OF_RANGE: '调点后点数超出 1–10 范围',
  DUPLICATE_NIGHT_LIMIT_REACHED: '本夜拓印次数已达上限',
  MAX_DECK_SIZE_REACHED: '牌组已达上限，无法继续增加符牌',
  CARD_COPY_LIMIT_REACHED: '同元素同点数符牌副本已达上限，无法继续增加或改出更多副本',
  CARD_NOT_FOUND: '牌组中未找到该符牌',
  INVALID_CARD_RANK: '符牌点数必须为 1–10 整数',
  INVALID_WICK_INDEX: '无效的灯芯槽位',
  UNKNOWN_ITEM: '未知货品，无法购入',
};

/** Error codes whose raw `shopEngine` reason embeds English tokens / internal IDs and should use canonical Chinese copy. */
const SHOP_ERROR_PREFER_CANONICAL_ZH: ReadonlySet<ShopActionErrorCode> = new Set([
  'SAME_ELEMENT',
  'RANK_OUT_OF_RANGE',
  'CARD_COPY_LIMIT_REACHED',
  'CARD_NOT_FOUND',
  'INVALID_WICK_INDEX',
  'UNKNOWN_ITEM',
]);

export function formatShopErrorMessage(
  reason: string,
  errorCode?: ShopActionErrorCode,
): string {
  const trimmed = reason.trim();
  if (trimmed in SHOP_ERROR_ZH_BY_CODE) {
    return SHOP_ERROR_ZH_BY_CODE[trimmed as ShopActionErrorCode];
  }
  if (errorCode && SHOP_ERROR_PREFER_CANONICAL_ZH.has(errorCode)) {
    return SHOP_ERROR_ZH_BY_CODE[errorCode];
  }
  if (trimmed.length === 0) {
    return errorCode ? SHOP_ERROR_ZH_BY_CODE[errorCode] : '操作失败';
  }
  if (
    errorCode &&
    (/[a-z]+_[a-z0-9_]+/i.test(trimmed) || /\b[A-Z_]{3,}\b/.test(trimmed))
  ) {
    return SHOP_ERROR_ZH_BY_CODE[errorCode];
  }
  return trimmed.replace(
    /\b(ember|frost|thunder|shadow)\b/g,
    (match) => ELEMENT_META[match as ElementType]?.name ?? match,
  );
}

export function normalizeGraphicsQuality(value: unknown): GraphicsQuality {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'low' || normalized === 'medium' || normalized === 'high') {
      return normalized;
    }
  }
  return 'high';
}

function readUrlParams(): {
  seed: string;
  debug: boolean;
  showWalkerSelect: boolean;
  hasDirectCombatParams: boolean;
  tutorialOverride: boolean | null;
  qualityOverride: GraphicsQuality | null;
  reduceMotionOverride: boolean | null;
  night?: number;
  lampTier?: number;
  highLamp: boolean;
  arenaMapId?: ArenaMapId;
  startingWeapons: WeaponInstance[];
  startingWicks: WickState[];
} {
  if (typeof window === 'undefined' || !window.location) {
    return {
      seed: DEFAULT_SEED,
      debug: false,
      showWalkerSelect: false,
      hasDirectCombatParams: false,
      tutorialOverride: null,
      qualityOverride: null,
      reduceMotionOverride: null,
      highLamp: false,
      startingWeapons: [],
      startingWicks: [],
    };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const hasDirectCombatParams =
      params.has('seed') ||
      params.has('night') ||
      params.has('weapons') ||
      params.has('wicks') ||
      params.has('lampTier') ||
      params.has('highLamp') ||
      params.has('map') ||
      params.has('arenaMap');
    const rawSelect = params.get('select')?.trim().toLowerCase();
    const forceSelect = rawSelect === '1' || rawSelect === 'true';
    const disableSelect = rawSelect === '0' || rawSelect === 'false';
    const showWalkerSelect =
      forceSelect || (!disableSelect && !hasDirectCombatParams);
    const rawTutorial = params.get('tutorial')?.trim().toLowerCase();
    const tutorialOverride =
      rawTutorial === '1' || rawTutorial === 'true'
        ? true
        : rawTutorial === '0' || rawTutorial === 'false'
          ? false
          : null;
    const rawQuality = params.get('quality')?.trim().toLowerCase();
    const qualityOverride: GraphicsQuality | null =
      rawQuality === 'high' || rawQuality === 'medium' || rawQuality === 'low'
        ? rawQuality
        : null;
    const rawReduceMotion = params.get('reduceMotion')?.trim().toLowerCase();
    const reduceMotionOverride =
      rawReduceMotion === '1' || rawReduceMotion === 'true'
        ? true
        : rawReduceMotion === '0' || rawReduceMotion === 'false'
          ? false
          : null;

    const rawSeed = params.get('seed')?.trim();
    const seed = rawSeed && rawSeed.length > 0 ? rawSeed : DEFAULT_SEED;
    const rawDebug = params.get('debug')?.trim().toLowerCase();
    const debug = rawDebug === '1' || rawDebug === 'true';

    let night: number | undefined;
    const rawNight = params.get('night')?.trim();
    if (rawNight && rawNight.length > 0) {
      const parsed = Math.floor(Number(rawNight));
      if (Number.isFinite(parsed) && parsed >= 1) {
        night = Math.min(MAX_NIGHTS, parsed);
      }
    }

    let lampTier: number | undefined;
    const rawLampTier = params.get('lampTier')?.trim();
    if (rawLampTier && rawLampTier.length > 0) {
      const parsed = Math.floor(Number(rawLampTier));
      if (Number.isFinite(parsed) && parsed >= 1) {
        lampTier = Math.max(1, Math.min(10, parsed));
      }
    }
    const rawHighLamp = params.get('highLamp')?.trim().toLowerCase();
    const highLamp = rawHighLamp === '1' || rawHighLamp === 'true';

    const rawArenaMap = (params.get('map') ?? params.get('arenaMap'))?.trim();
    const arenaMapId: ArenaMapId | undefined = isValidArenaMapId(rawArenaMap)
      ? rawArenaMap
      : undefined;

    const startingWeapons: WeaponInstance[] = [];
    const rawWeapons = params.get('weapons')?.trim();
    if (rawWeapons) {
      const tokens = rawWeapons
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (let i = 0; i < tokens.length && startingWeapons.length < MAX_WEAPON_SLOTS; i++) {
        const [rawId, rawTier] = tokens[i].split(':');
        const id = rawId.trim() as WeaponId;
        if (!(id in WEAPON_DEFS)) continue;
        const parsedTier = rawTier ? Math.floor(Number(rawTier)) : 1;
        const tier: WeaponTier =
          parsedTier === 2 || parsedTier === 3 || parsedTier === 4 ? parsedTier : 1;
        startingWeapons.push({ id, tier, cooldownRemaining: 0 });
      }
    }

    const startingWicks: WickState[] = [];
    const rawWicks = params.get('wicks')?.trim();
    if (rawWicks) {
      const ids = rawWicks
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (let i = 0; i < ids.length && startingWicks.length < MAX_WICK_SLOTS; i++) {
        const def = WICKS_BY_ID[ids[i]];
        if (!def) continue;
        startingWicks.push({
          id: def.id,
          sect: def.sect,
          ...(def.secondarySect ? { secondarySect: def.secondarySect } : {}),
          stacks: 0,
        });
      }
    }

    return {
      seed,
      debug,
      showWalkerSelect,
      hasDirectCombatParams,
      tutorialOverride,
      qualityOverride,
      reduceMotionOverride,
      ...(night !== undefined ? { night } : {}),
      ...(lampTier !== undefined ? { lampTier } : {}),
      ...(arenaMapId !== undefined ? { arenaMapId } : {}),
      highLamp,
      startingWeapons,
      startingWicks,
    };
  } catch {
    return {
      seed: DEFAULT_SEED,
      debug: false,
      showWalkerSelect: false,
      hasDirectCombatParams: false,
      tutorialOverride: null,
      qualityOverride: null,
      reduceMotionOverride: null,
      highLamp: false,
      startingWeapons: [],
      startingWicks: [],
    };
  }
}

function formatHex32(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

const HIDDEN_COMBAT_GATED_KEYS: ReadonlySet<string> = new Set([
  'Tab',
  'e',
  'E',
  'q',
  'Q',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '-',
  '=',
]);

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as Partial<HTMLElement>;
  if (el.isContentEditable === true) return true;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export class ArenaScene extends Phaser.Scene {
  private sim!: CombatSim;
  private clock!: FixedStepClock;
  private arenaRenderer!: ArenaRenderer;
  private debugOverlay!: DebugOverlay;
  private audio!: SynthAudio;
  private moveKeys: MoveKeys | null = null;

  // Cards Team DOM/SVG overlays mounted onto #ui-root
  private uiRoot: HTMLElement | null = null;
  private combatOverlay: InkwickCombatOverlay | null = null;
  private walkerSelectUI: WalkerSelectUI | null = null;
  private runResultUI: RunResultUI | null = null;
  private settingsModalUI: SettingsModalUI | null = null;
  private codexModalUI: CodexModalUI | null = null;
  private handDockEl: HTMLElement | null = null;
  private wickZoneEl: HTMLElement | null = null;
  private shopBackdropEl: HTMLElement | null = null;
  private cachedCanvasRect: DOMRect | null = null;
  private cachedDockRect: DOMRect | null = null;
  private cachedWickRect: DOMRect | null = null;
  private viewportRectsDirty = true;
  private dockRectDirty = true;
  private wickRectDirty = true;
  private lastDockHandSize = -1;
  private lastDockBurnedCount = -1;
  private lastDockSelectedCount = -1;
  private lastDockOnboardingHidden: boolean | null = null;
  private overlaySelectedCount = 0;
  private dockRevealSettleTimer = 0;
  private wickLayoutFingerprint: WickLayoutFingerprint =
    createWickLayoutFingerprint();
  private lastAppliedOnboardingTopPx: number | null = null;
  private lastAppliedPausePillTopPx: number | null = null;
  private emptyDashFeedbackCooldown = 0;
  private handThreatOccluded = false;
  private overlaySyncElapsedSec = 1;
  private lastOverlayPhase: GamePhase | null = null;
  private lastOverlayNight = -1;
  private lastOverlayHandRef: readonly Card[] | null = null;
  private lastOverlayHandLen = -1;
  private lastOverlayBurned = -1;
  private lastOverlayCastReady: boolean | null = null;
  private lastOverlaySelectedCount = -1;
  private lastOverlayHpRounded = -1;
  private lastOverlayMaxHpRounded = -1;
  private lastOverlayDashCharges = -1;
  private lastOverlayWicksLen = -1;
  private lastOverlayBossActive: boolean | null = null;
  private lastOverlayFormationNodes = 0;
  private lastOverlayFormationEnemies = 0;
  private lastOverlayOnboardingHandHidden: boolean | null = null;
  private lastOverlayOnboardingWickHidden: boolean | null = null;
  private lastOverlayRemainingWholeSec = -1;
  private lastOverlayInActiveCombat: boolean | null = null;
  private lastOverlayBuildDrawerOpen: boolean | null = null;
  private lastOverlayHidden: boolean | null = null;
  private shopUI: ShopUI | null = null;
  private shopState: ShopState | null = null;
  private shopPlayer: ShopPlayerSnapshot | null = null;
  private shopRng!: SeededRng;
  private activeShopConfig: ShopConfig | undefined = undefined;
  private lockedShopSlots: ShopShelfItem[] = [];
  private nightStartShopCheckpoints: NightShopCheckpoint[] = [];
  private preReplayShopRngState: number | null = null;
  private preReplayLockedShopSlots: ShopShelfItem[] | null = null;
  private preReplayShopCheckpoints: NightShopCheckpoint[] | null = null;
  private preReplayShopConfig: ShopConfig | undefined = undefined;
  private preReplayNight: number | null = null;
  private preReplayTick: number | null = null;

  // 3-night progressive newcomer onboarding guide
  private onboardingGuide!: OnboardingGuideController;
  private onboardingSlipUI: OnboardingSlipUI | null = null;
  private tutorialUrlOverride: boolean | null = null;
  private isDirectCombatLaunch = false;
  private onboardingMovedDist = 0;
  private onboardingLastPlayerX = 0;
  private onboardingLastPlayerY = 0;
  private onboardingDashedCount = 0;
  private onboardingLastCastHandType: HandType | null = null;
  private onboardingHandHidden = false;
  private onboardingWickBarHidden = false;
  private onboardingLastLanternActive = false;
  private onboardingLastLanternInCastRange = false;
  private lastWellspringActive = false;
  private lastWellspringInCastRange = false;
  private lastDualLanternActive = false;
  private lastDualBreakerInCastRange = false;
  private firstEncounterCuesEnabledForRun = false;
  private firstEncounterCueCooldownSec = 0;
  private firstEncounterCueLastTick = -1;
  private shownN8ReflectCueThisRun = false;
  private shownN8LanternCounterCueThisRun = false;
  private onboardingN2ShopWicksReordered = false;
  private readonly onboardingCtxScratch: {
    -readonly [K in keyof OnboardingUpdateContext]: OnboardingUpdateContext[K];
  } = {
    phase: 'combat',
    night: 1,
    nightElapsedSec: 0,
    dt: 0,
    playerMovedDist: 0,
    dashedCount: 0,
    castsThisNight: 0,
    castsTotalRun: 0,
    activeSectResonanceCount: 0,
    lastCastHandType: null,
    hasWicks: false,
    modalOpen: false,
    slipSuppressed: false,
    replaying: false,
    night1LanternActive: false,
    night1LanternLitCount: 0,
    hasTutorialCardBadges: false,
    shopWickCount: undefined,
    shopActiveResonanceCount: undefined,
    shopWicksReordered: undefined,
  };
  private combatLayerEl: HTMLElement | null = null;
  private combatLayerHidden: boolean | null = null;
  private buildPausePillEl: HTMLDivElement | null = null;
  private buildPausePillVisible: boolean | null = null;
  private walkerWelcomeStripEl: HTMLDivElement | null = null;
  private isNight1TutorialDeckRun = false;
  private night1TutorialPairCast = false;
  private night1TutorialStraightCast = false;
  private night1TutorialGuidanceDismissed = false;
  private cachedTutorialGuidanceHandRef: readonly Card[] | null = null;
  private cachedTutorialGuidancePairCast = false;
  private cachedTutorialGuidanceStraightCast = false;
  private cachedTutorialGuidanceValue: Night1TutorialGuidance | null = null;
  private activeFirstShopGuide = false;
  private suppressBuildDrawerSync = false;
  private suppressCardSelectAudio = false;

  // Run session & meta progression state
  private metaSave!: MetaSaveData;
  private currentSeed = DEFAULT_SEED;
  private currentWalkerId: WalkerId = 'lantern_bearer';
  private currentArenaMapId: ArenaMapId = DEFAULT_ARENA_MAP_ID;
  private currentDeckId: StarterDeckId = DEFAULT_STARTER_DECK_ID;
  private currentLampRank = 1;
  private isDailyChallengeRun = false;
  private dailyDateKey: string | null = null;
  private runMetaFinalized = false;
  private isDebugOverrideRun = false;
  private runLaunchSeq = 0;
  private runCardsDrawn = 0;
  private runCardsBurnedOut = 0;
  private runHighestSingleScore = 0;
  private runEmberPrimaryCasts = 0;
  private runFusionsTriggered = 0;
  private runStraightCasts = 0;
  private runCritsTriggered = 0;
  private runMaxFrostHeldOnCast = 0;
  private runMaxThunderChain = 0;
  private readonly runFrozenEnemyIds = new Set<number>();
  private runBossDefeatedNights: number[] = [];
  private bgmBossDefeatedNight: number | null = null;
  private runMaxDistinctSectsOnNightWin = 0;
  private readonly audioWeaponTiersCache: Record<WeaponId, WeaponTier> = {
    brush_edge: 1,
    talisman_dart: 1,
    lantern_flame: 1,
    bronze_bell: 1,
    paper_umbrella: 1,
    ink_bolt: 1,
    incense_burner: 1,
    abacus_bead: 1,
  };

  private recorder!: ReplayRecorder;
  private replayPlayer: ReplayPlayer | null = null;
  private expectedReplayHash: number | null = null;
  private replayStatus = '';

  /** Card selection tracked by Card.id (used by Phaser fallback when #ui-root is absent). */
  private selectedCardIds: string[] = [];
  /** Card IDs latched from HandUI.onCast so hand shifts before the next tick never corrupt cast indices. */
  private pendingOverlayCastIds: string[] = [];

  /** Event-latched discrete triggers (never dropped on fast taps or high-Hz monitors). */
  private pendingDash = false;
  private pendingCast = false;
  private pendingCastDeferred = false;
  private pendingShopAdvance = false;
  private pendingConfirm = false;
  private pendingReset = false;
  private pendingReplayToggle = false;

  /** Brief input lockout after leaving combat to prevent accidental banner dismissal. */
  private phaseLockoutTimer = 0;
  /** Short dawn-celebration delay before mounting Night Market backdrop on live combat -> shop transition. */
  private shopOpenDelayTimer = 0;
  private lastObservedPhase: GamePhase = 'combat';
  private lastObservedPlayerHp = 0;
  private lastObservedTick = -1;
  private readonly lowHpFeelScratch: MutableLowHpFeelSpec =
    createLowHpFeelScratch();
  private readonly lowHpWarningState: LowHpWarningState = {
    wasLowHp: false,
    wasCritical: false,
  };
  private readonly bgmContextScratch: {
    phase: GamePhase;
    night: number;
    arenaMapId: ArenaMapId;
    walkerSelectOpen: boolean;
    shopOpen: boolean;
    bossId: BgmSceneContext['bossId'];
    bossPhase: number;
    bossAlive: boolean;
    bossDefeatedClimax: boolean;
    paused: boolean;
    lowHp: boolean;
    finalStretch: boolean;
  } = {
    phase: 'combat',
    night: 1,
    arenaMapId: DEFAULT_ARENA_MAP_ID,
    walkerSelectOpen: false,
    shopOpen: false,
    bossId: null,
    bossPhase: 1,
    bossAlive: false,
    bossDefeatedClimax: false,
    paused: false,
    lowHp: false,
    finalStretch: false,
  };
  private pendingEscSettingsTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingMetaSaveToFlush: MetaSaveData | null = null;
  private pendingMetaSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private hiddenCombatGateWin: Window | null = null;
  private pageHideListenerWin: Window | null = null;
  private cleanedUp = false;

  private readonly handleWindowPointerDown = (): void => {
    this.audio.unlock();
  };

  private readonly handleWindowPageHide = (): void => {
    this.flushPendingMetaSave();
  };

  private readonly handleHiddenCombatKeyDown = (event: KeyboardEvent): void => {
    if (this.cleanedUp || this.combatLayerHidden !== true) return;
    if (isEditableEventTarget(event.target)) return;
    if (!HIDDEN_COMBAT_GATED_KEYS.has(event.key)) return;
    event.stopImmediatePropagation();
  };

  private readonly handleHiddenCombatContextMenu = (event: MouseEvent): void => {
    if (this.cleanedUp || this.combatLayerHidden !== true) return;
    if (isEditableEventTarget(event.target)) return;
    event.stopImmediatePropagation();
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.cleanedUp) return;
    const doc =
      typeof document !== 'undefined'
        ? document
        : (this.uiRoot?.ownerDocument ?? null);
    if (!doc) return;
    const hidden = doc.visibilityState === 'hidden';
    this.audio.setBgmTabHidden(hidden);
    if (hidden) {
      this.flushPendingMetaSave();
    }
  };

  private readonly handleViewportResize = (): void => {
    if (this.cleanedUp) return;
    this.syncUiRootViewport();
    this.markViewportRectsDirty();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.audio.unlock();
    if (event.repeat) return;

    // Never hijack keystrokes when typing inside form fields (e.g. custom seed input)
    const targetTag = (event.target as HTMLElement | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') {
      return;
    }

    const code = event.code;
    if (code === 'KeyM') {
      const muted = this.audio.toggleMute();
      this.arenaRenderer.setMuted(muted);
      return;
    }

    if (code === 'F3') {
      event.preventDefault();
      this.debugOverlay.toggle();
      return;
    }

    if (
      code === 'KeyC' &&
      !this.replayPlayer &&
      this.runResultUI === null &&
      this.uiRoot !== null
    ) {
      event.preventDefault();
      if (this.isCodexModalOpen()) {
        this.closeCodexModal();
      } else {
        this.openCodexModal();
      }
      return;
    }

    if (
      code === 'KeyO' &&
      !this.replayPlayer &&
      this.runResultUI === null &&
      this.uiRoot !== null
    ) {
      event.preventDefault();
      if (this.isSettingsModalOpen()) {
        this.closeSettingsModal();
      } else {
        this.openSettingsModal();
      }
      return;
    }

    // While any DOM modal (Walker Select, Night Market, Run Result, Settings, Codex) is open, ignore F9 & combat hotkeys
    if (this.hasOpenModal()) {
      return;
    }

    // If the in-combat Build Drawer ([Tab]) is open, Escape cleanly closes it instead of stacking Settings on top,
    // and Space/Enter/F9 are suppressed while paused reading stats/wicks.
    if (
      !this.replayPlayer &&
      this.sim.getPhase() === 'combat' &&
      this.isBuildDrawerOpen()
    ) {
      if (code === 'Escape') {
        event.preventDefault();
        this.combatOverlay?.hud.toggleBuildDrawer(false);
        return;
      }
      if (
        code === 'Space' ||
        code === 'Enter' ||
        code === 'NumpadEnter' ||
        code === 'F9'
      ) {
        event.preventDefault();
        return;
      }
    }

    // Match SettingsModalUI keybind cheatsheet ("音效与无障碍设置: Esc"): open Settings cleanly in live combat,
    // deferred past current keydown dispatch so an already-mounted SettingsModalUI window listener never closes it on the same keypress.
    if (
      code === 'Escape' &&
      !this.replayPlayer &&
      this.uiRoot !== null &&
      this.sim.getPhase() === 'combat'
    ) {
      event.preventDefault();
      this.cancelPendingEscSettingsTimer();
      this.pendingEscSettingsTimer = setTimeout(() => {
        this.pendingEscSettingsTimer = null;
        if (
          !this.cleanedUp &&
          !this.hasOpenModal() &&
          !this.replayPlayer &&
          this.sim.getPhase() === 'combat'
        ) {
          this.openSettingsModal();
        }
      }, 0);
      return;
    }

    if (code === 'F9') {
      event.preventDefault();
      if (
        this.shopOpenDelayTimer > 0 ||
        (this.uiRoot !== null &&
          !this.replayPlayer &&
          this.sim.getPhase() !== 'combat')
      ) {
        return;
      }
      this.pendingReplayToggle = true;
      return;
    }

    if (code === 'Space') {
      const snap = this.sim.getSnapshot();
      const phase = snap.phase;
      if (phase === 'combat' && !this.replayPlayer) {
        this.pendingDash = true;
        if (
          shouldTriggerEmptyDashFeedback({
            phase,
            replaying: this.replayPlayer !== null,
            dashCharges: snap.player.dashCharges,
            dashActiveTimer: snap.player.dashActiveTimer,
            cooldownRemaining: this.emptyDashFeedbackCooldown,
          })
        ) {
          this.emptyDashFeedbackCooldown = EMPTY_DASH_FEEDBACK_COOLDOWN_SEC;
          this.arenaRenderer.showDashRechargingCue(
            snap.player.x,
            snap.player.y,
          );
          this.audio.playActionUnavailable();
        }
      } else if (phase === 'shop' && !this.replayPlayer) {
        this.pendingShopAdvance = true;
      }
      return;
    }

    if (code === 'Enter' || code === 'NumpadEnter') {
      this.pendingConfirm = true;
      return;
    }

    if (code === 'KeyR') {
      this.pendingReset = true;
      return;
    }

    // Combat card controls: HandUI handles 1-8, E, Q, right-click on window when mounted
    if (this.combatOverlay !== null) {
      return;
    }

    if (
      this.replayPlayer ||
      this.onboardingHandHidden ||
      this.sim.getSnapshot().phase !== 'combat'
    ) {
      return;
    }

    if (code === 'KeyE') {
      this.queueCastSelected();
      return;
    }

    if (code.startsWith('Digit')) {
      const digit = Number(code.slice(5));
      if (Number.isInteger(digit) && digit >= 1 && digit <= 8) {
        this.toggleCardByIndex(digit - 1);
      }
    }
  };

  private readonly handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
    this.audio.unlock();
    // When Cards Team's DOM HandUI / ShopUI / Meta modals are mounted, they own pointer input
    if (
      this.combatOverlay !== null ||
      this.hasOpenModal() ||
      this.onboardingHandHidden
    ) {
      return;
    }
    if (this.replayPlayer || this.sim.getSnapshot().phase !== 'combat') {
      return;
    }

    if (pointer.rightButtonDown()) {
      this.queueCastSelected();
      return;
    }

    if (pointer.leftButtonDown() && this.arenaRenderer.isHandHudVisible()) {
      const hitIdx = this.arenaRenderer.hitTestHandCard(pointer.x, pointer.y);
      if (hitIdx >= 0) {
        this.toggleCardByIndex(hitIdx);
      }
    }
  };

  constructor() {
    super({ key: 'ArenaScene' });
  }

  create(): void {
    this.flushPendingMetaSave();
    this.cleanedUp = false;
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.activeShopConfig = undefined;
    this.lockedShopSlots = [];
    this.nightStartShopCheckpoints = [];
    this.clearPreReplayBackup();
    this.resetViewportRectCache();
    this.phaseLockoutTimer = 0;
    this.shopOpenDelayTimer = 0;
    this.shopBackdropEl = null;
    this.lastObservedPhase = 'combat';
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.replayStatus = '';
    this.onboardingSlipUI = null;
    this.onboardingHandHidden = false;
    this.suppressBuildDrawerSync = false;
    this.suppressCardSelectAudio = false;
    this.resetLowHpWarningTrackers();
    this.resetRunTelemetry();

    const {
      seed,
      debug,
      showWalkerSelect,
      hasDirectCombatParams,
      tutorialOverride,
      qualityOverride,
      reduceMotionOverride,
      night,
      lampTier,
      highLamp,
      arenaMapId,
      startingWeapons,
      startingWicks,
    } = readUrlParams();
    const storage = this.getBrowserStorage();
    this.metaSave = loadMetaSave(storage, new Date().toISOString()).data;
    this.tutorialUrlOverride = tutorialOverride;
    this.isDirectCombatLaunch = hasDirectCombatParams;
    this.onboardingGuide = new OnboardingGuideController({
      enabled: resolveOnboardingEnabled({
        urlSearch:
          typeof window !== 'undefined' && window.location
            ? window.location.search
            : '',
        storage,
        hasDirectCombatParams,
      }),
      storage,
    });
    this.currentSeed = seed;
    this.currentWalkerId = 'lantern_bearer';
    this.currentArenaMapId = normalizeArenaMapId(arenaMapId);
    this.currentLampRank = lampTier ?? 1;
    this.isDailyChallengeRun = false;
    this.dailyDateKey = null;
    this.runMetaFinalized = false;
    this.isDebugOverrideRun =
      night !== undefined ||
      lampTier !== undefined ||
      highLamp ||
      startingWeapons.length > 0 ||
      startingWicks.length > 0;

    const initialWalkerDef =
      WALKERS_BY_ID[this.currentWalkerId] ?? WALKERS_BY_ID.lantern_bearer;
    let initialStartingStats = applyStatModifiers(BASE_PLAYER_STATS, [
      initialWalkerDef.statModifiers,
    ]);
    let initialExtraStatModifiers: StatModifierSet[] | undefined;
    let initialStartingDeck: Card[] | undefined;
    let initialRunModifiers: CombatRunModifiers | undefined;
    if (lampTier !== undefined && lampTier >= 2) {
      const lampDebugSetup = resolveRunSessionSetupForRun({
        walkerId: this.currentWalkerId,
        lampTier,
        seed,
        save: this.metaSave,
        unlockAllOverride: true,
        tutorialOpening: false,
      });
      initialStartingStats = lampDebugSetup.initialPlayer.stats;
      if (
        lampDebugSetup.initialPlayer.extraStatModifiers &&
        lampDebugSetup.initialPlayer.extraStatModifiers.length > 0
      ) {
        initialExtraStatModifiers = lampDebugSetup.initialPlayer.extraStatModifiers.map(
          (m) => ({ ...m }),
        );
      }
      if (lampDebugSetup.lampModifiers.startingWetInkCards > 0) {
        initialStartingDeck = lampDebugSetup.initialDeck.map((c) => ({ ...c }));
      }
      initialRunModifiers = buildCombatRunModifiersFromSetup(lampDebugSetup);
    }
    if (highLamp) {
      initialRunModifiers = {
        ...(initialRunModifiers ?? {}),
        bossHighLampVariant: true,
      };
    }
    let initialNight1OpeningCardIds: string[] | undefined;
    this.isNight1TutorialDeckRun = false;
    if (!showWalkerSelect && !this.isDebugOverrideRun) {
      const directSessionSetup = resolveRunSessionSetupForRun({
        walkerId: this.currentWalkerId,
        lampTier: this.currentLampRank,
        seed,
        save: this.metaSave,
        ...(this.tutorialUrlOverride !== null
          ? { tutorialOpening: this.tutorialUrlOverride }
          : {}),
      });
      if (
        directSessionSetup.isNight1TutorialDeck &&
        directSessionSetup.night1OpeningCardIds &&
        directSessionSetup.night1OpeningCardIds.length > 0
      ) {
        this.isNight1TutorialDeckRun = true;
        initialNight1OpeningCardIds = directSessionSetup.night1OpeningCardIds.slice();
      }
    }
    const pauseAutoDrawInitially = resolveInitialAutoDrawPause(
      night ?? 1,
      !showWalkerSelect && this.onboardingGuide.isActive(),
    );
    const initialSetup: ReplayInitialSetup = {
      startingStats: initialStartingStats,
      ...(night !== undefined ? { night } : {}),
      ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? { arenaMapId: this.currentArenaMapId }
        : {}),
      ...(startingWeapons.length > 0 ? { startingWeapons } : {}),
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
      ...(initialStartingDeck ? { startingDeck: initialStartingDeck } : {}),
      ...(initialExtraStatModifiers
        ? { extraStatModifiers: initialExtraStatModifiers }
        : {}),
      ...(initialRunModifiers ? { runModifiers: initialRunModifiers } : {}),
      ...(initialNight1OpeningCardIds
        ? { night1OpeningCardIds: initialNight1OpeningCardIds }
        : {}),
      ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
    };

    this.sim = new CombatSim({
      seed,
      walkerId: this.currentWalkerId,
      ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? { arenaMapId: this.currentArenaMapId }
        : {}),
      startingStats: initialStartingStats,
      ...(night !== undefined ? { night } : {}),
      ...(startingWeapons.length > 0 ? { startingWeapons } : {}),
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
      ...(initialStartingDeck ? { startingDeck: initialStartingDeck } : {}),
      ...(initialExtraStatModifiers
        ? { extraStatModifiers: initialExtraStatModifiers }
        : {}),
      ...(initialRunModifiers ? { runModifiers: initialRunModifiers } : {}),
      ...(initialNight1OpeningCardIds
        ? { night1OpeningCardIds: initialNight1OpeningCardIds }
        : {}),
      ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
    });
    this.clock = new FixedStepClock();
    this.recorder = new ReplayRecorder(
      seed,
      this.currentWalkerId,
      initialSetup,
    );
    this.shopRng = new SeededRng(`${seed}-shop`);
    this.activeShopConfig = this.buildCurrentRunShopConfig();
    this.recordNightStartShopCheckpoint(this.sim.getSnapshot().night);

    this.arenaRenderer = new ArenaRenderer(this, this.sim.arena);
    this.debugOverlay = new DebugOverlay(this, debug);
    this.audio = new SynthAudio();
    this.applyMetaSettings(
      {
        ...this.metaSave.settings,
        ...(qualityOverride !== null ? { graphicsQuality: qualityOverride } : {}),
        ...(reduceMotionOverride !== null
          ? { reduceScreenMotion: reduceMotionOverride }
          : {}),
      },
      false,
    );

    this.mountExternalUiOverlay();
    this.setupInput();
    this.registerWindowHooks();

    // Drain initial card_drawn / night_started events cleanly and reuse the snapshot
    const initialSnap = this.drainAndDispatchEvents();
    this.firstEncounterCuesEnabledForRun = this.onboardingGuide.isActive();
    this.resetRunFirstEncounterCues();
    this.resetOnboardingNightTrackers(initialSnap);
    this.arenaRenderer.render(initialSnap, 0, [], null);
    // Default player landing on root URL (or ?select=1): open 6-Walker selection screen first
    if (showWalkerSelect && this.uiRoot !== null) {
      this.openWalkerSelect();
    } else {
      this.syncOnboarding(initialSnap, 0);
      this.syncCombatOverlay(initialSnap);
    }
    this.syncAudioBgm(initialSnap);
    this.updateDebugPanel(initialSnap, 0);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanup, this);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(Math.max(0, deltaMs / 1000), 0.25);

    const replayToggle = this.pendingReplayToggle;
    const resetPressed = this.pendingReset;
    const confirmPressed = this.pendingConfirm;
    const shopAdvancePressed = this.pendingShopAdvance;
    this.pendingReplayToggle = false;
    this.pendingReset = false;
    this.pendingConfirm = false;
    this.pendingShopAdvance = false;

    const curPhase = this.sim.getPhase();
    const dropReplayForPendingRunResult =
      !this.replayPlayer &&
      this.uiRoot !== null &&
      (curPhase === 'victory' || curPhase === 'defeat') &&
      this.runResultUI === null;

    if (replayToggle && !dropReplayForPendingRunResult) {
      if (this.replayPlayer) {
        this.cancelReplayToLive(false);
      } else {
        this.replayCurrentRecording();
      }
    } else if (resetPressed && this.replayPlayer) {
      this.cancelReplayToLive(true);
    }

    let armedShopOpenDelayThisFrame = false;
    const currentPhase = this.sim.getPhase();
    if (this.lastObservedPhase === 'combat' && currentPhase !== 'combat') {
      this.exitCombatPhase(currentPhase);
      if (
        currentPhase === 'shop' &&
        !this.replayPlayer &&
        this.uiRoot !== null &&
        this.shopUI === null &&
        this.shopOpenDelayTimer <= 0
      ) {
        this.shopOpenDelayTimer = this.arenaRenderer?.isMotionReduced?.()
          ? 0.16
          : 0.42;
        armedShopOpenDelayThisFrame = true;
      }
    } else {
      this.lastObservedPhase = currentPhase;
    }

    // Pause simulation cleanly while Walker Selection or any in-combat auxiliary overlay (Settings / Codex / Tab Build Drawer) is open
    const auxModalOpen = this.isSettingsModalOpen() || this.isCodexModalOpen();
    const shouldPause = shouldPauseCombatForOverlay({
      walkerSelectOpen: this.walkerSelectUI !== null,
      phase: currentPhase,
      settingsOpen: this.isSettingsModalOpen(),
      codexOpen: this.isCodexModalOpen(),
      buildDrawerOpen: this.isBuildDrawerOpen(),
      replaying: this.replayPlayer !== null,
    });
    if (shouldPause) {
      this.pendingDash = false;
      this.pendingCast = false;
      this.pendingCastDeferred = false;
      this.pendingOverlayCastIds = [];
      const pausedVisualDt = this.walkerSelectUI !== null ? dt : 0;
      const pausedOnboardingDt = this.walkerSelectUI !== null ? dt : 0;
      this.renderAndSyncFrame(
        this.sim.getSnapshot(),
        pausedVisualDt,
        dt,
        pausedOnboardingDt,
        EMPTY_INDICES,
        null,
      );
      return;
    }

    if (this.replayPlayer) {
      this.updateReplayFrame(dt);
      return;
    }

    if (this.emptyDashFeedbackCooldown > 0 && Number.isFinite(dt) && dt > 0) {
      this.emptyDashFeedbackCooldown = Math.max(
        0,
        this.emptyDashFeedbackCooldown - dt,
      );
    }

    // Live combat vs non-combat phases (shop / victory / defeat)
    if (currentPhase === 'combat') {
      if (this.shopUI !== null) {
        this.closeNightMarket();
      }

      const simDt = this.arenaRenderer.consumeHitstop(dt);
      let snap: ReturnType<CombatSim['getSnapshot']>;
      if (simDt > 0) {
        const move = this.readMoveAxes();
        this.clock.advance(simDt, () => {
          if (this.sim.getPhase() !== 'combat') {
            this.pendingDash = false;
            this.pendingCast = false;
            this.pendingCastDeferred = false;
            this.pendingOverlayCastIds = [];
            return;
          }

          let castIndices: number[] | undefined;
          let preCastRuns = 0;
          let preCastHeldFrost = 0;
          if (this.pendingCast) {
            const useOverlay = this.combatOverlay !== null;
            const cardState = this.sim.getCardState();
            const action = resolveCastDispatchAction(
              this.onboardingHandHidden,
              cardState.castCooldownRemaining,
            );
            if (action === 'defer') {
              // Wait 1 fixed tick so updateCardDeckTick(FIXED_DT) clears sub-1ms residual cooldown
              this.pendingCastDeferred = true;
            } else {
              const wasDeferred = this.pendingCastDeferred;
              this.pendingCast = false;
              this.pendingCastDeferred = false;
              if (action === 'dispatch') {
                const resolved = useOverlay
                  ? resolveDeferredOverlayCastIndices(
                      cardState.hand,
                      this.pendingOverlayCastIds,
                      wasDeferred,
                    )
                  : this.resolveSelectedIndices(cardState.hand);
                if (resolved.length > 0) {
                  castIndices = resolved;
                  preCastRuns = cardState.castsThisRun;
                  preCastHeldFrost = this.countHeldFrostCards(cardState.hand, resolved);
                  if (!useOverlay) {
                    this.selectedCardIds = [];
                  }
                }
              }
              if (useOverlay) {
                this.pendingOverlayCastIds = [];
              }
            }
          }

          const hasCast = castIndices !== undefined;
          const input: InputFrame = hasCast
            ? {
                moveX: move.x,
                moveY: move.y,
                dash: this.pendingDash,
                castIndices,
              }
            : {
                moveX: move.x,
                moveY: move.y,
                dash: this.pendingDash,
              };
          // Consume discrete actions on first fixed tick so multi-substep frames never double-fire
          this.pendingDash = false;
          this.recorder.record(this.sim.getTick() + 1, input);
          this.sim.step(input);
          if (hasCast) {
            this.recordPostCastTelemetry(preCastRuns, preCastHeldFrost);
          }
        });
        snap = this.drainAndDispatchEvents();
        if (!this.replayPlayer) {
          this.onboardingMovedDist += Math.hypot(
            snap.player.x - this.onboardingLastPlayerX,
            snap.player.y - this.onboardingLastPlayerY,
          );
          this.onboardingLastPlayerX = snap.player.x;
          this.onboardingLastPlayerY = snap.player.y;
        }
        if (snap.phase !== 'combat') {
          this.exitCombatPhase(snap.phase);
          if (this.uiRoot !== null) {
            if (snap.phase === 'shop' && this.shopUI === null) {
              if (!this.replayPlayer && this.shopOpenDelayTimer <= 0) {
                this.shopOpenDelayTimer = this.arenaRenderer?.isMotionReduced?.()
                  ? 0.16
                  : 0.42;
              }
            }
          }
        }
      } else {
        snap = this.sim.getSnapshot();
      }

      const visualDt = simDt > 0 ? dt : dt * 0.35;
      const onboardingDt = simDt > 0 ? dt : 0;
      const selectedIndices =
        this.combatOverlay !== null
          ? EMPTY_INDICES
          : this.resolveSelectedIndices(snap.cards.hand);
      const preview =
        selectedIndices.length > 0 ? this.sim.previewCast(selectedIndices) : null;
      this.renderAndSyncFrame(
        snap,
        visualDt,
        dt,
        onboardingDt,
        selectedIndices,
        preview,
      );
      return;
    }

    // Non-combat phase (shop / defeat / victory)
    this.pendingDash = false;
    this.pendingCast = false;
    this.pendingCastDeferred = false;

    let snap = this.sim.getSnapshot();
    if (snap.phase === 'shop') {
      if (this.uiRoot !== null) {
        if (this.shopUI === null) {
          if (!armedShopOpenDelayThisFrame && this.shopOpenDelayTimer > 0) {
            if (!auxModalOpen) {
              this.shopOpenDelayTimer = Math.max(
                0,
                this.shopOpenDelayTimer - dt,
              );
            }
          }
          if (!auxModalOpen && this.shopOpenDelayTimer <= 0) {
            this.openNightMarket();
          }
        }
      } else if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (confirmPressed || shopAdvancePressed) {
        this.advanceToNextNightDirect();
        snap = this.sim.getSnapshot();
      }
    } else {
      if (this.shopUI !== null) {
        this.closeNightMarket();
      }
      if (this.uiRoot !== null) {
        if (
          (snap.phase === 'victory' || snap.phase === 'defeat') &&
          this.runResultUI === null
        ) {
          this.openRunResult(snap);
        }
      } else if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (resetPressed || confirmPressed) {
        this.resetLiveRun();
        snap = this.sim.getSnapshot();
      }
    }

    this.renderAndSyncFrame(
      snap,
      auxModalOpen ? 0 : dt,
      dt,
      auxModalOpen ? 0 : dt,
      EMPTY_INDICES,
      null,
    );
  }

  private cancelPendingEscSettingsTimer(): void {
    if (this.pendingEscSettingsTimer !== null) {
      clearTimeout(this.pendingEscSettingsTimer);
      this.pendingEscSettingsTimer = null;
    }
  }

  private scheduleDeferredMetaSave(save: MetaSaveData): void {
    this.pendingMetaSaveToFlush = save;
    if (this.pendingMetaSaveTimer !== null) {
      clearTimeout(this.pendingMetaSaveTimer);
      this.pendingMetaSaveTimer = null;
    }
    this.pendingMetaSaveTimer = setTimeout(() => {
      this.pendingMetaSaveTimer = null;
      this.flushPendingMetaSave();
    }, 0);
  }

  private flushPendingMetaSave(): void {
    if (this.pendingMetaSaveTimer !== null) {
      clearTimeout(this.pendingMetaSaveTimer);
      this.pendingMetaSaveTimer = null;
    }
    const pending = this.pendingMetaSaveToFlush;
    if (pending === null) {
      return;
    }
    this.pendingMetaSaveToFlush = null;
    saveMetaSave(this.getBrowserStorage(), pending);
  }

  private hasOpenModal(): boolean {
    return (
      this.shopUI !== null ||
      this.walkerSelectUI !== null ||
      this.runResultUI !== null ||
      this.isSettingsModalOpen() ||
      this.isCodexModalOpen()
    );
  }

  private isSettingsModalOpen(): boolean {
    return this.settingsModalUI !== null && this.settingsModalUI.isOpen();
  }

  private isCodexModalOpen(): boolean {
    return this.codexModalUI !== null && this.codexModalUI.isOpen();
  }

  private applyMetaSettings(
    next: Readonly<ExtendedMetaSettingsPatch>,
    persist: boolean,
  ): void {
    const prevExtended = this.metaSave.settings as ExtendedMetaSettingsPatch;
    const sanitized = sanitizeAccessibilitySettings({
      ...this.metaSave.settings,
      ...next,
    });
    const nextQuality = normalizeGraphicsQuality(
      next.graphicsQuality ??
        (sanitized as ExtendedMetaSettingsPatch).graphicsQuality ??
        prevExtended.graphicsQuality ??
        this.arenaRenderer.getGraphicsQuality(),
    );
    const rawReduceMotion =
      next.reduceScreenMotion ??
      (sanitized as ExtendedMetaSettingsPatch).reduceScreenMotion ??
      prevExtended.reduceScreenMotion ??
      this.arenaRenderer.getReduceScreenMotion();
    const nextReduceMotion = Boolean(rawReduceMotion);

    const mergedSettings = {
      ...sanitized,
      graphicsQuality: nextQuality,
      reduceScreenMotion: nextReduceMotion,
    };

    this.audio.setAudioSettings(sanitized);
    this.arenaRenderer.setShakeScale(sanitized.screenShakeScale);
    this.arenaRenderer.setReduceScreenMotion(nextReduceMotion);
    this.arenaRenderer.setGraphicsQuality(nextQuality);
    this.arenaRenderer.setShowDamageNumbers(sanitized.showDamageNumbers);
    if (!persist && this.settingsModalUI) {
      this.settingsModalUI.setSettings(mergedSettings);
    }
    if (persist) {
      if (this.pendingMetaSaveTimer !== null) {
        clearTimeout(this.pendingMetaSaveTimer);
        this.pendingMetaSaveTimer = null;
      }
      this.pendingMetaSaveToFlush = null;
      this.metaSave = {
        ...this.metaSave,
        updatedAt: new Date().toISOString(),
        settings: mergedSettings,
      };
      saveMetaSave(this.getBrowserStorage(), this.metaSave);
    }
  }

  private openSettingsModal(): void {
    if (!this.uiRoot || this.cleanedUp) return;
    this.cancelPendingEscSettingsTimer();
    this.clearPendingInputs();
    this.pendingOverlayCastIds = [];
    this.closeBuildDrawerSilently();
    if (this.sim.getPhase() === 'combat') {
      this.clock.reset();
    }
    if (!this.settingsModalUI) {
      const modal = new SettingsModalUI(this.metaSave.settings, {
        onChange: (settings) => this.applyMetaSettings(settings, true),
        onClose: () => this.onAuxModalClosed(),
      });
      modal.mount(this.uiRoot);
      this.settingsModalUI = modal;
    } else {
      this.settingsModalUI.setSettings(this.metaSave.settings);
    }
    this.settingsModalUI.open();
    if (this.isCodexModalOpen()) {
      this.closeCodexModal();
    }
    this.syncModalKeyboardCapture();
    const snap = this.sim.getSnapshot();
    this.syncOnboarding(snap, 0);
    if (
      this.walkerSelectUI === null &&
      this.shopUI === null &&
      this.runResultUI === null
    ) {
      this.syncCombatOverlay(snap);
    }
  }

  private closeSettingsModal(): void {
    if (this.settingsModalUI && this.settingsModalUI.isOpen()) {
      this.settingsModalUI.close();
    }
  }

  private openCodexModal(initialTab?: CodexTabId): void {
    if (!this.uiRoot || this.cleanedUp) return;
    this.cancelPendingEscSettingsTimer();
    this.clearPendingInputs();
    this.pendingOverlayCastIds = [];
    this.closeBuildDrawerSilently();
    if (this.sim.getPhase() === 'combat') {
      this.clock.reset();
    }
    if (!this.codexModalUI) {
      const modal = new CodexModalUI({
        onClose: () => this.onAuxModalClosed(),
      });
      modal.mount(this.uiRoot);
      this.codexModalUI = modal;
    }
    const snap = this.sim.getSnapshot();
    this.codexModalUI.update({
      manualLevels: this.shopPlayer?.manualLevels ?? this.sim.getManualLevels(),
      unlockedWickIds: new Set(this.metaSave.unlockedWicks),
      unlockedAchievementIds: new Set(this.metaSave.unlockedAchievements),
      lifetimeStats: this.metaSave.lifetimeStats,
      highestClearedLampByWalker: this.metaSave.maxClearedTierByWalker,
    });
    this.codexModalUI.open(initialTab);
    if (this.isSettingsModalOpen()) {
      this.closeSettingsModal();
    }
    this.syncModalKeyboardCapture();
    this.syncOnboarding(snap, 0);
    if (
      this.walkerSelectUI === null &&
      this.shopUI === null &&
      this.runResultUI === null
    ) {
      this.syncCombatOverlay(snap);
    }
  }

  private closeCodexModal(): void {
    if (this.codexModalUI && this.codexModalUI.isOpen()) {
      this.codexModalUI.close();
    }
  }

  private closeAuxModals(): void {
    this.cancelPendingEscSettingsTimer();
    this.closeSettingsModal();
    this.closeCodexModal();
  }

  private destroyAuxModals(): void {
    this.cancelPendingEscSettingsTimer();
    if (this.settingsModalUI) {
      this.settingsModalUI.destroy();
      this.settingsModalUI = null;
    }
    if (this.codexModalUI) {
      this.codexModalUI.destroy();
      this.codexModalUI = null;
    }
  }

  private onAuxModalClosed(): void {
    if (this.cleanedUp) return;
    this.syncModalKeyboardCapture();
    const snap = this.sim.getSnapshot();
    if (!this.hasOpenModal() && snap.phase === 'combat') {
      this.clock.reset();
    }
    this.syncOnboarding(snap, 0);
    if (!this.hasOpenModal()) {
      this.syncCombatOverlay(snap);
    }
  }

  private exitCombatPhase(nextPhase: GamePhase): void {
    this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
    if (nextPhase !== 'shop') {
      this.shopOpenDelayTimer = 0;
    }
    this.pendingDash = false;
    this.pendingCast = false;
    this.pendingCastDeferred = false;
    this.emptyDashFeedbackCooldown = 0;
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.clearOverlayHandSelectionSilently();
    this.resetHandDockOcclusion();
    this.resetLowHpWarningTrackers();
    this.bgmBossDefeatedNight = null;
    this.lastObservedPhase = nextPhase;
  }

  private resetLowHpWarningTrackers(): void {
    this.lowHpWarningState.wasLowHp = false;
    this.lowHpWarningState.wasCritical = false;
  }

  private syncLowHpAudioWarning(snap: Readonly<CombatSnapshot>): void {
    const isActiveCombat = snap.phase === 'combat' && snap.player.hp > 0;
    if (
      isActiveCombat &&
      (this.hasOpenModal() ||
        this.isBuildDrawerOpen() ||
        (this.replayPlayer !== null && this.replayPlayer.isComplete(snap.tick)))
    ) {
      return;
    }
    const lowFeel = resolveLowHpFeelInto(
      snap.player.hp,
      snap.player.maxHp,
      snap.phase,
      this.lowHpFeelScratch,
    );
    const cue = stepLowHpAudioWarning(
      this.lowHpWarningState,
      lowFeel,
      isActiveCombat,
    );
    if (cue === 'critical') {
      this.audio.playLowHpHeartbeat(true);
    } else if (cue === 'low') {
      this.audio.playLowHpHeartbeat(false);
    }
  }

  private syncAudioBgm(snap: Readonly<CombatSnapshot>): void {
    const bossAlive = Boolean(snap.boss && snap.boss.hp > 0);
    if (
      this.bgmBossDefeatedNight !== null &&
      (snap.phase !== 'combat' ||
        snap.night !== this.bgmBossDefeatedNight ||
        bossAlive)
    ) {
      this.bgmBossDefeatedNight = null;
    }
    const bossDefeatedClimax =
      snap.phase === 'combat' &&
      !bossAlive &&
      this.bgmBossDefeatedNight === snap.night;
    const lowHp =
      snap.phase === 'combat' &&
      snap.player.maxHp > 0 &&
      snap.player.hp > 0 &&
      snap.player.hp / snap.player.maxHp <= 0.3;
    const paused =
      this.isSettingsModalOpen() ||
      this.isCodexModalOpen() ||
      this.isBuildDrawerOpen();

    const finalStretch =
      snap.phase === 'combat' &&
      ((!bossAlive &&
        Number.isFinite(snap.nightTimeRemaining) &&
        snap.nightTimeRemaining > 0 &&
        snap.nightTimeRemaining <= 10) ||
        (bossAlive &&
          snap.boss !== null &&
          snap.boss.phase >= snap.boss.maxPhases &&
          Number.isFinite(snap.boss.hp) &&
          Number.isFinite(snap.boss.maxHp) &&
          snap.boss.maxHp > 0 &&
          snap.boss.hp / snap.boss.maxHp <= 0.25));

    const scratch = this.bgmContextScratch;
    scratch.phase = snap.phase;
    scratch.night = snap.night;
    scratch.arenaMapId = snap.arena.id ?? DEFAULT_ARENA_MAP_ID;
    scratch.walkerSelectOpen = this.walkerSelectUI !== null;
    scratch.shopOpen = this.shopUI !== null;
    scratch.bossId = snap.boss?.bossId ?? null;
    scratch.bossPhase = snap.boss?.phase ?? 1;
    scratch.bossAlive = bossAlive;
    scratch.bossDefeatedClimax = bossDefeatedClimax;
    scratch.paused = paused;
    scratch.lowHp = lowHp;
    scratch.finalStretch = finalStretch;
    this.audio.syncBgmState(scratch);
  }

  private renderAndSyncFrame(
    snap: ReturnType<CombatSim['getSnapshot']>,
    visualDt: number,
    dt: number,
    onboardingDt: number,
    selectedIndices: readonly number[],
    preview: ReturnType<CombatSim['previewCast']>,
  ): void {
    if (this.runResultUI !== null) {
      this.syncCombatLayerVisibility(true);
      this.syncAudioBgm(snap);
      this.updateDebugPanel(snap, dt);
      return;
    }
    // Sync onboarding BEFORE rendering so night-banner suppression & lantern top-HUD clearance apply on the exact same frame
    this.syncOnboarding(snap, onboardingDt);
    this.arenaRenderer.render(snap, visualDt, selectedIndices, preview);
    this.syncCombatOverlay(snap, dt);
    this.syncAudioBgm(snap);
    this.updateDebugPanel(snap, dt);
  }

  // --- 3-Night Progressive Newcomer Onboarding ---

  private resetOnboardingNightTrackers(
    snap: ReturnType<CombatSim['getSnapshot']>,
  ): void {
    this.onboardingMovedDist = 0;
    this.onboardingLastPlayerX = snap.player.x;
    this.onboardingLastPlayerY = snap.player.y;
    this.onboardingDashedCount = 0;
    this.onboardingLastCastHandType = null;
    this.onboardingLastLanternActive = false;
    this.onboardingLastLanternInCastRange = false;
    this.lastWellspringActive = false;
    this.lastWellspringInCastRange = false;
    this.lastDualLanternActive = false;
    this.lastDualBreakerInCastRange = false;
    this.firstEncounterCueCooldownSec = 0;
    this.firstEncounterCueLastTick = -1;
  }

  private resolveRunOnboardingEnabled(
    isDaily: boolean,
    lampRank: number,
  ): boolean {
    if (this.tutorialUrlOverride !== null) {
      return this.tutorialUrlOverride;
    }
    if (isDaily || lampRank > 1) {
      return false;
    }
    if (this.onboardingGuide.isCompleted()) {
      return false;
    }
    return !readOnboardingCompleted(this.getBrowserStorage());
  }

  private resolveCurrentRunOnboardingEnabled(): boolean {
    if (this.tutorialUrlOverride !== null) {
      return this.tutorialUrlOverride;
    }
    return (
      !this.isDirectCombatLaunch &&
      !this.isDebugOverrideRun &&
      this.resolveRunOnboardingEnabled(
        this.isDailyChallengeRun,
        this.currentLampRank,
      )
    );
  }

  private closeBuildDrawerSilently(): void {
    this.suppressBuildDrawerSync = true;
    try {
      this.combatOverlay?.hud.toggleBuildDrawer(false);
    } finally {
      this.suppressBuildDrawerSync = false;
    }
  }

  private clearOverlayHandSelectionSilently(): void {
    const prev = this.suppressCardSelectAudio;
    this.suppressCardSelectAudio = true;
    try {
      this.combatOverlay?.hand.clearSelection();
    } finally {
      this.suppressCardSelectAudio = prev;
    }
  }

  private isBuildDrawerOpen(): boolean {
    return this.combatOverlay?.hud.isBuildDrawerOpen() ?? false;
  }

  private resolveCombatLayerEl(): HTMLElement | null {
    if (this.combatLayerEl && this.combatLayerEl.isConnected) {
      return this.combatLayerEl;
    }
    this.combatLayerEl =
      this.uiRoot?.querySelector<HTMLElement>('.iw-layer') ?? null;
    return this.combatLayerEl;
  }

  private resolveShopBackdropEl(): HTMLElement | null {
    if (this.shopUI === null || !this.uiRoot) {
      this.shopBackdropEl = null;
      return null;
    }
    if (this.shopBackdropEl && this.shopBackdropEl.isConnected) {
      return this.shopBackdropEl;
    }
    this.shopBackdropEl = this.uiRoot.querySelector<HTMLElement>('.iw-shop-backdrop');
    return this.shopBackdropEl;
  }

  private syncCombatLayerVisibility(shouldHide: boolean): void {
    const layer = this.resolveCombatLayerEl();
    if (!layer) {
      this.combatLayerHidden = null;
      return;
    }
    if (this.combatLayerHidden === shouldHide) {
      return;
    }
    if (layer.ownerDocument) {
      injectOnboardingStyles(layer.ownerDocument);
    }
    layer.classList.toggle(COMBAT_HUD_HIDDEN_CLASS, shouldHide);
    this.combatLayerHidden = shouldHide;
  }

  private syncBuildPausePill(snap: ReturnType<CombatSim['getSnapshot']>): void {
    const pill = this.buildPausePillEl;
    if (!pill) {
      return;
    }
    const visible =
      snap.phase === 'combat' &&
      !this.replayPlayer &&
      !this.hasOpenModal() &&
      this.isBuildDrawerOpen();
    if (visible !== this.buildPausePillVisible) {
      pill.classList.toggle('is-visible', visible);
      pill.setAttribute('aria-hidden', visible ? 'false' : 'true');
      this.buildPausePillVisible = visible;
    }
  }

  private syncOnboarding(
    snap: ReturnType<CombatSim['getSnapshot']>,
    dt: number,
  ): void {
    const hasPendingShopPack =
      this.shopState !== null &&
      (this.shopState.pendingCardPack !== null ||
        this.shopState.pendingManualPack !== null);
    const modalOpen =
      this.walkerSelectUI !== null ||
      this.runResultUI !== null ||
      this.isSettingsModalOpen() ||
      this.isCodexModalOpen() ||
      hasPendingShopPack;
    const slipSuppressed =
      this.isBuildDrawerOpen() ||
      (snap.phase === 'shop' && this.shopOpenDelayTimer > 0) ||
      shouldSuppressOnboardingSlipForShopGuide(
        snap.phase,
        snap.night,
        this.activeFirstShopGuide,
      );

    const guideActive =
      typeof this.onboardingGuide.isActive === 'function'
        ? this.onboardingGuide.isActive()
        : true;
    const ctx =
      this.onboardingCtxScratch ??
      ({} as {
        -readonly [K in keyof OnboardingUpdateContext]: OnboardingUpdateContext[K];
      });
    ctx.phase = snap.phase;
    ctx.night = snap.night;
    ctx.nightElapsedSec = Math.max(0, snap.nightDurationSec - snap.nightTimeRemaining);
    ctx.dt = dt;
    ctx.playerMovedDist = this.onboardingMovedDist;
    ctx.dashedCount = this.onboardingDashedCount;
    ctx.castsThisNight = snap.cards.castsThisNight;
    ctx.castsTotalRun = snap.cards.castsThisRun;
    ctx.activeSectResonanceCount =
      guideActive && snap.night <= 3 ? countActiveSectResonances(snap.wicks) : 0;
    ctx.lastCastHandType = this.onboardingLastCastHandType;
    ctx.hasWicks = snap.wicks.length > 0;
    ctx.modalOpen = modalOpen;
    ctx.slipSuppressed = slipSuppressed;
    ctx.replaying = this.replayPlayer !== null;
    ctx.night1LanternActive = snap.night1Lantern !== null;
    ctx.night1LanternLitCount = snap.night1LanternsLit;
    ctx.hasTutorialCardBadges =
      this.isNight1TutorialDeckRun && !this.night1TutorialGuidanceDismissed;
    ctx.shopWickCount =
      snap.phase === 'shop' && this.shopPlayer !== null
        ? this.shopPlayer.wicks.length
        : undefined;
    ctx.shopActiveResonanceCount =
      guideActive &&
      snap.phase === 'shop' &&
      snap.night <= 3 &&
      this.shopPlayer !== null
        ? countActiveSectResonances(this.shopPlayer.wicks)
        : undefined;
    ctx.shopWicksReordered =
      snap.phase === 'shop' ? this.onboardingN2ShopWicksReordered : undefined;

    const view = this.onboardingGuide.update(ctx);

    this.onboardingHandHidden = view.hideHandDock;
    if (this.onboardingWickBarHidden !== view.hideWickBar) {
      this.onboardingWickBarHidden = view.hideWickBar;
      this.wickRectDirty = true;
    }
    if (
      !this.replayPlayer &&
      this.sim.isAutoDrawPaused() &&
      !this.onboardingHandHidden
    ) {
      this.sim.setAutoDrawPaused(false);
      this.recorder.recordAutoDrawResume(this.sim.getTick());
    }
    this.arenaRenderer?.setOnboardingSlipVisible(view.visible);
    this.arenaRenderer?.setWickBarHidden(view.hideWickBar);
    this.arenaRenderer?.setNightBannerSuppressed(
      view.visible || slipSuppressed || this.hasOpenModal(),
    );
    this.onboardingSlipUI?.update(view, this.resolveShopBackdropEl());
    this.onboardingSlipUI?.applyHandDockVisibility(
      this.resolveHandDockEl(),
      view.hideHandDock,
    );
    this.onboardingSlipUI?.applyWickZoneVisibility(
      this.resolveWickZoneEl(),
      view.hideWickBar,
    );
    this.syncBuildPausePill(snap);

    if (view.handJustRevealed) {
      this.clearOverlayHandSelectionSilently();
      this.overlaySelectedCount = 0;
      this.selectedCardIds = [];
      this.pendingOverlayCastIds = [];
      this.pendingCast = false;
      this.pendingCastDeferred = false;
      this.dockRevealSettleTimer = 0.42;
      this.cachedDockRect = null;
      this.dockRectDirty = true;
      if (
        !this.replayPlayer &&
        !modalOpen &&
        !view.completed &&
        snap.phase === 'combat' &&
        snap.night === 1
      ) {
        this.audio?.playHandRevealChime();
        this.arenaRenderer?.showHandReadyCue(snap.player.x, snap.player.y);
      }
    } else if (this.dockRevealSettleTimer > 0 && dt > 0) {
      this.dockRevealSettleTimer = Math.max(0, this.dockRevealSettleTimer - dt);
      if (this.dockRevealSettleTimer === 0) {
        this.dockRectDirty = true;
      }
    }

    // Night 1 Guiding Lantern sensory anchors: spawn bell + entering 185px cast-ignition range cue
    const rawLantern =
      snap.phase === 'combat' && snap.night === 1 && !this.replayPlayer
        ? snap.night1Lantern
        : null;
    const wasLanternActive = this.onboardingLastLanternActive;
    const lanternActiveNow = rawLantern !== null;
    if (lanternActiveNow && !wasLanternActive && !modalOpen) {
      this.audio?.playGuidingLanternSpawn();
    }
    this.onboardingLastLanternActive = lanternActiveNow;

    if (rawLantern !== null) {
      const ldx = snap.player.x - rawLantern.x;
      const ldy = snap.player.y - rawLantern.y;
      const inCastRangeNow =
        ldx * ldx + ldy * ldy <=
        NIGHT1_LANTERN_CAST_RANGE_PX * NIGHT1_LANTERN_CAST_RANGE_PX;
      if (
        wasLanternActive &&
        inCastRangeNow &&
        !this.onboardingLastLanternInCastRange &&
        !modalOpen
      ) {
        this.audio?.playLanternCastRangeCue();
      }
      this.onboardingLastLanternInCastRange = inCastRangeNow;
    } else {
      this.onboardingLastLanternInCastRange = false;
    }

    // Midgame milestone beacon sensory anchors (N5+ Ink Wellspring & N8+ Dual Talisman Lanterns)
    const rawWellspring =
      snap.phase === 'combat' && !this.replayPlayer ? snap.inkWellspring : null;
    const wasWellspringActive = this.lastWellspringActive;
    const wellspringActiveNow = rawWellspring !== null;
    if (wellspringActiveNow && !wasWellspringActive && !modalOpen) {
      this.audio?.playWellspringSpawn();
    }
    this.lastWellspringActive = wellspringActiveNow;
    if (rawWellspring !== null) {
      const wdx = snap.player.x - rawWellspring.x;
      const wdy = snap.player.y - rawWellspring.y;
      const inWellCastNow =
        wdx * wdx + wdy * wdy <=
        INK_WELLSPRING_CAST_RANGE_PX * INK_WELLSPRING_CAST_RANGE_PX;
      if (
        wasWellspringActive &&
        inWellCastNow &&
        !this.lastWellspringInCastRange &&
        !modalOpen
      ) {
        this.audio?.playLanternCastRangeCue();
      }
      this.lastWellspringInCastRange = inWellCastNow;
    } else {
      this.lastWellspringInCastRange = false;
    }

    const rawDualActive =
      snap.phase === 'combat' &&
      !this.replayPlayer &&
      snap.midgameDualLanterns &&
      snap.midgameDualLanterns.active.length > 0
        ? snap.midgameDualLanterns.active
        : null;
    const wasDualActive = this.lastDualLanternActive;
    const dualActiveNow = rawDualActive !== null;
    if (dualActiveNow && !wasDualActive && !modalOpen) {
      this.audio?.playDualLanternSpawn();
    }
    this.lastDualLanternActive = dualActiveNow;
    if (rawDualActive !== null) {
      let inBreakerCastNow = false;
      for (let i = 0; i < rawDualActive.length; i++) {
        const node = rawDualActive[i]!;
        if (node.kind !== 'breaker') continue;
        const bdx = snap.player.x - node.x;
        const bdy = snap.player.y - node.y;
        if (
          bdx * bdx + bdy * bdy <=
          MIDGAME_DUAL_LANTERN_CAST_RANGE_PX * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX
        ) {
          inBreakerCastNow = true;
          break;
        }
      }
      if (
        wasDualActive &&
        inBreakerCastNow &&
        !this.lastDualBreakerInCastRange &&
        !modalOpen
      ) {
        this.audio?.playLanternCastRangeCue();
      }
      this.lastDualBreakerInCastRange = inBreakerCastNow;
    } else {
      this.lastDualBreakerInCastRange = false;
    }

    this.syncFirstEncounterCues(snap, modalOpen, dt);
  }

  private resetRunFirstEncounterCues(): void {
    this.firstEncounterCueCooldownSec = 0;
    this.firstEncounterCueLastTick = -1;
    this.shownN8ReflectCueThisRun = false;
    this.shownN8LanternCounterCueThisRun = false;
    this.arenaRenderer?.resetFirstEncounterCues();
  }

  /**
   * Fires one-shot diegetic world threat & counterplay discovery cues:
   * - Nights 2–3 (onboarding): paper_kite, folding_fan, talisman_doll split, lantern_ghost fuse
   * - Nights 4–6 (onboarding): shadow_umbrella frontal shield & first Elite affix enemy
   * - Nights 8+ (all live runs): reflecting elite made-hand silence & fusing lantern_ghost friendly-fire blast
   */
  private syncFirstEncounterCues(
    snap: ReturnType<CombatSim['getSnapshot']>,
    modalOpen: boolean,
    dt = 0,
  ): void {
    if (snap.night >= 7 || snap.phase === 'victory') {
      this.firstEncounterCuesEnabledForRun = false;
    }
    if (
      this.replayPlayer !== null ||
      modalOpen ||
      snap.phase !== 'combat' ||
      snap.night < 2
    ) {
      return;
    }
    const renderer = this.arenaRenderer;
    if (!renderer) {
      return;
    }
    const hasViewCheck = typeof renderer.isWorldPointInCameraView === 'function';
    const enemies = snap.enemies;
    if (this.firstEncounterCuesEnabledForRun && (snap.night === 2 || snap.night === 3)) {
      if (this.firstEncounterCueCooldownSec > 0) {
        const stepSec =
          Number.isFinite(dt) && dt > 0
            ? dt
            : this.firstEncounterCueLastTick >= 0 &&
                snap.tick > this.firstEncounterCueLastTick
              ? (snap.tick - this.firstEncounterCueLastTick) * FIXED_DT
              : 0;
        if (stepSec > 0) {
          this.firstEncounterCueCooldownSec = Math.max(
            0,
            this.firstEncounterCueCooldownSec - stepSec,
          );
        }
      }
      this.firstEncounterCueLastTick = snap.tick;
      if (this.firstEncounterCueCooldownSec > 0) {
        return;
      }
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.hp <= 0) continue;
        if (hasViewCheck && !renderer.isWorldPointInCameraView(e.x, e.y, 12)) continue;
        let fired = false;
        if (e.kind === 'paper_kite' && e.aiState === 'telegraph') {
          fired = renderer.showFirstEncounterCue('paper_kite', e.x, e.y) === true;
        } else if (e.kind === 'folding_fan' && e.aiState === 'telegraph') {
          fired = renderer.showFirstEncounterCue('folding_fan', e.x, e.y) === true;
        } else if (e.kind === 'talisman_doll' && e.isSplitChild === true) {
          fired = renderer.showFirstEncounterCue('talisman_doll', e.x, e.y) === true;
        } else if (e.kind === 'lantern_ghost' && e.aiState === 'fuse') {
          fired = renderer.showFirstEncounterCue('lantern_ghost', e.x, e.y) === true;
        }
        if (fired) {
          this.firstEncounterCueCooldownSec = FIRST_ENCOUNTER_CUE_COOLDOWN_SEC;
          break;
        }
      }
    } else if (this.firstEncounterCuesEnabledForRun && snap.night >= 4 && snap.night <= 6) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.hp <= 0) continue;
        if (hasViewCheck && !renderer.isWorldPointInCameraView(e.x, e.y, 12)) continue;
        const showedUmbrella =
          e.kind === 'shadow_umbrella' &&
          renderer.showFirstEncounterCue('shadow_umbrella', e.x, e.y) === true;
        if (e.elite && !e.isBoss) {
          renderer.showFirstEncounterCue(
            'first_elite',
            e.x,
            showedUmbrella ? e.y - 26 : e.y,
          );
        }
      }
    } else if (
      snap.night >= MIDGAME_COUNTERPLAY_MIN_NIGHT &&
      (!this.shownN8ReflectCueThisRun || !this.shownN8LanternCounterCueThisRun)
    ) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.hp <= 0) continue;
        if (hasViewCheck && !renderer.isWorldPointInCameraView(e.x, e.y, 12)) continue;
        let showedReflect = false;
        if (
          !this.shownN8ReflectCueThisRun &&
          e.elite &&
          !e.isBoss &&
          e.affixes.includes('reflecting')
        ) {
          showedReflect =
            renderer.showFirstEncounterCue('reflecting_elite_n8', e.x, e.y) === true;
          if (showedReflect) {
            this.shownN8ReflectCueThisRun = true;
          }
        }
        if (
          !this.shownN8LanternCounterCueThisRun &&
          e.kind === 'lantern_ghost' &&
          e.aiState === 'fuse'
        ) {
          if (
            renderer.showFirstEncounterCue(
              'lantern_ghost_counter_n8',
              e.x,
              showedReflect ? e.y - 26 : e.y,
            ) === true
          ) {
            this.shownN8LanternCounterCueThisRun = true;
          }
        }
        if (this.shownN8ReflectCueThisRun && this.shownN8LanternCounterCueThisRun) {
          break;
        }
      }
    }
  }

  // --- Cards Team #ui-root Combat Overlay & Night Market ---

  private resetViewportRectCache(): void {
    this.cachedCanvasRect = null;
    this.cachedDockRect = null;
    this.cachedWickRect = null;
    this.viewportRectsDirty = true;
    this.dockRectDirty = true;
    this.wickRectDirty = true;
    this.lastDockHandSize = -1;
    this.lastDockBurnedCount = -1;
    this.lastDockSelectedCount = -1;
    this.lastDockOnboardingHidden = null;
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.wickLayoutFingerprint = createWickLayoutFingerprint();
    this.lastAppliedOnboardingTopPx = null;
    this.lastOverlayPhase = null;
    this.lastOverlayInActiveCombat = null;
    this.lastOverlayBuildDrawerOpen = null;
    this.lastOverlayHidden = null;
    if (this.lastAppliedPausePillTopPx !== null) {
      this.uiRoot?.style.removeProperty('--iw-pause-pill-top');
      this.lastAppliedPausePillTopPx = null;
    }
  }

  private markViewportRectsDirty(): void {
    this.viewportRectsDirty = true;
    this.dockRectDirty = true;
    this.wickRectDirty = true;
  }

  private markOverlayLayoutDirty(): void {
    if (this.cachedCanvasRect === null) {
      this.markViewportRectsDirty();
    } else {
      this.dockRectDirty = true;
      this.wickRectDirty = true;
    }
  }

  private applyUiRootViewportTransform(xform: UiRootViewportTransform): void {
    if (!this.uiRoot) return;
    this.uiRoot.classList.add('iw-ui-scaled');
    this.uiRoot.style.left = `${xform.left}px`;
    this.uiRoot.style.top = `${xform.top}px`;
    this.uiRoot.style.transform = `scale(${xform.scaleX}, ${xform.scaleY})`;
  }

  private syncUiRootViewport(): void {
    if (!this.uiRoot || !this.game?.canvas) return;
    const canvasRect = this.game.canvas.getBoundingClientRect();
    this.viewportRectsDirty = false;
    if (canvasRect.width <= 0 || canvasRect.height <= 0) {
      this.cachedCanvasRect = null;
      return;
    }
    this.cachedCanvasRect = canvasRect;
    const parentEl = this.uiRoot.offsetParent as HTMLElement | null;
    const parentRect = parentEl ? parentEl.getBoundingClientRect() : null;
    const xform = computeUiRootViewportTransform(canvasRect, parentRect);
    if (!xform) return;

    this.dockRectDirty = true;
    this.wickRectDirty = true;
    this.applyUiRootViewportTransform(xform);
  }

  private getCachedCanvasRect(): DOMRect | null {
    if (!this.viewportRectsDirty && this.cachedCanvasRect !== null) {
      return this.cachedCanvasRect;
    }
    const canvas = this.game?.canvas;
    if (!canvas) {
      this.cachedCanvasRect = null;
      this.viewportRectsDirty = false;
      return null;
    }
    this.cachedCanvasRect = canvas.getBoundingClientRect();
    this.viewportRectsDirty = false;
    return this.cachedCanvasRect;
  }

  private resolveOverlayWindow(
    root: HTMLElement | null = this.uiRoot,
  ): Window | null {
    return (
      root?.ownerDocument?.defaultView ??
      (typeof globalThis.window !== 'undefined' ? globalThis.window : null)
    );
  }

  private registerHiddenCombatInputGate(root: HTMLElement): void {
    const win = this.resolveOverlayWindow(root);
    if (!win || typeof win.addEventListener !== 'function') return;
    if (this.hiddenCombatGateWin === win) return;
    this.unregisterHiddenCombatInputGate();
    win.addEventListener('keydown', this.handleHiddenCombatKeyDown);
    win.addEventListener('contextmenu', this.handleHiddenCombatContextMenu);
    this.hiddenCombatGateWin = win;
  }

  private unregisterHiddenCombatInputGate(): void {
    const win = this.hiddenCombatGateWin ?? this.resolveOverlayWindow();
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('keydown', this.handleHiddenCombatKeyDown);
      win.removeEventListener(
        'contextmenu',
        this.handleHiddenCombatContextMenu,
      );
    }
    this.hiddenCombatGateWin = null;
  }

  private mountExternalUiOverlay(): void {
    if (typeof document === 'undefined') return;
    const uiRoot = document.getElementById('ui-root');
    if (!uiRoot) return;

    this.uiRoot = uiRoot;
    this.resetViewportRectCache();
    this.syncUiRootViewport();
    this.scale?.on('resize', this.handleViewportResize, this);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleViewportResize);
    }
    // Register hidden-combat input gate strictly BEFORE overlay.mount(uiRoot) so it intercepts ahead of HudUI/HandUI
    this.registerHiddenCombatInputGate(uiRoot);

    const overlay = new InkwickCombatOverlay({
      showCornerHud: true,
      enableScoringSandbox: false,
      hud: {
        onBuildDrawerToggle: () => {
          if (!this.suppressBuildDrawerSync && !this.cleanedUp) {
            const snap = this.sim.getSnapshot();
            if (snap.phase !== 'combat' || this.hasOpenModal()) {
              this.closeBuildDrawerSilently();
              return;
            }
            if (!this.isBuildDrawerOpen() && snap.phase === 'combat') {
              this.clock.reset();
            }
            this.input?.keyboard?.resetKeys();
            this.syncBuildPausePill(snap);
            this.syncOnboarding(snap, 0);
            this.syncCombatOverlay(snap);
          }
        },
        onOpenSettings: () => {
          if (!this.cleanedUp && !this.hasOpenModal() && !this.replayPlayer) {
            this.openSettingsModal();
          }
        },
        onOpenCodex: () => {
          if (!this.cleanedUp && !this.hasOpenModal() && !this.replayPlayer) {
            this.openCodexModal();
          }
        },
      },
      hand: {
        bindGlobalContextMenu: true,
        onCast: (indices) => this.handleOverlayCast(indices),
        onSelectionChange: (indices, preview) => {
          const prevCount = this.overlaySelectedCount;
          const nextCount = indices.length;
          if (nextCount !== prevCount) {
            this.overlaySelectedCount = nextCount;
            this.dockRectDirty = true;
          }
          if (
            !this.suppressCardSelectAudio &&
            !(nextCount === 0 && this.pendingCast) &&
            !(prevCount === 0 && nextCount === 0) &&
            !this.replayPlayer &&
            !this.hasOpenModal() &&
            !this.isBuildDrawerOpen() &&
            this.sim.getPhase() === 'combat'
          ) {
            const madeHandOrFusion = Boolean(
              preview && (preview.handType !== 'high_card' || preview.isFusion),
            );
            this.audio?.unlock();
            this.audio?.playCardSelect(nextCount, madeHandOrFusion, nextCount < prevCount);
          }
        },
      },
    });
    overlay.mount(uiRoot);
    this.combatOverlay = overlay;
    this.resolveHandDockEl();
    this.resolveWickZoneEl();

    const onboardingSlipUI = new OnboardingSlipUI({
      onDismissAll: () => {
        this.onboardingGuide.dismissAll();
        this.firstEncounterCuesEnabledForRun = false;
        this.night1TutorialGuidanceDismissed = true;
        this.cachedTutorialGuidanceHandRef = null;
        this.cachedTutorialGuidanceValue = null;
        const snap = this.sim.getSnapshot();
        this.syncOnboarding(snap, 0);
        this.syncCombatOverlay(snap);
      },
    });
    onboardingSlipUI.mount(uiRoot);
    this.onboardingSlipUI = onboardingSlipUI;

    // Lightweight Xuan-paper pause pill shown cleanly at top-center while [Tab] Build Drawer pauses combat
    const pausePill = uiRoot.ownerDocument.createElement('div');
    pausePill.className = 'iw-build-pause-pill';
    pausePill.setAttribute('role', 'status');
    pausePill.setAttribute('aria-live', 'polite');
    pausePill.setAttribute('aria-hidden', 'true');
    const pauseDot = uiRoot.ownerDocument.createElement('span');
    pauseDot.className = 'iw-build-pause-dot';
    pauseDot.setAttribute('aria-hidden', 'true');
    const pauseText = uiRoot.ownerDocument.createElement('span');
    pauseText.textContent = '已暂停 · 构筑速览中（按 Tab 或 Esc 返回战斗）';
    pausePill.append(pauseDot, pauseText);
    uiRoot.appendChild(pausePill);
    this.buildPausePillEl = pausePill;
    this.buildPausePillVisible = false;
    this.resolveCombatLayerEl();

    // Single unified UI: hide ALL Phaser interim HUDs & switch score audio to visual-synced callbacks
    this.arenaRenderer.setCornerHudVisible(false);
    this.arenaRenderer.setHandHudVisible(false);
    this.arenaRenderer.setWickHudVisible(false);
    this.arenaRenderer.setExternalScoreAnimActive(true);
    this.arenaRenderer.setExternalShopActive(true);
    this.arenaRenderer.setExternalResultActive(true);
    this.audio.setExternalScoreAudio(true);
  }

  private handleOverlayCast(indices: readonly number[]): boolean {
    this.audio.unlock();
    if (
      this.replayPlayer ||
      this.hasOpenModal() ||
      this.isBuildDrawerOpen() ||
      this.onboardingHandHidden ||
      this.pendingCast
    ) {
      return false;
    }
    const snap = this.sim.getSnapshot();
    if (snap.phase !== 'combat') return false;
    if (snap.cards.castCooldownRemaining > 0.001) return false;

    const hand = snap.cards.hand;
    const ids: string[] = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (Number.isInteger(idx) && idx >= 0 && idx < hand.length) {
        const id = hand[idx].id;
        if (!ids.includes(id)) {
          ids.push(id);
        }
      }
    }
    if (ids.length === 0) return false;

    this.pendingOverlayCastIds = ids;
    this.pendingCast = true;
    this.pendingCastDeferred = false;
    if (this.overlaySelectedCount !== 0) {
      this.overlaySelectedCount = 0;
      this.dockRectDirty = true;
    }
    return true;
  }

  private syncCombatOverlay(
    snap: ReturnType<CombatSim['getSnapshot']>,
    frameDt?: number,
  ): void {
    if (!this.combatOverlay) return;

    const shouldHideCombatLayer =
      this.walkerSelectUI !== null || snap.phase !== 'combat';
    const wasCombatLayerHidden = this.combatLayerHidden === true;
    this.syncCombatLayerVisibility(shouldHideCombatLayer);
    const justRevealedCombatLayer =
      wasCombatLayerHidden && this.combatLayerHidden === false;
    if (justRevealedCombatLayer) {
      this.dockRectDirty = true;
      this.wickRectDirty = true;
    }
    this.syncBuildPausePill(snap);

    if (shouldHideCombatLayer && this.lastOverlayPhase !== null) {
      if (this.handThreatOccluded) {
        this.resetHandDockOcclusion();
      }
      this.lastOverlayPhase = snap.phase;
      this.lastOverlayHidden = true;
      return;
    }

    const buildDrawerOpen = !this.replayPlayer && this.isBuildDrawerOpen();
    const inActiveCombat = snap.phase === 'combat' && !this.hasOpenModal();
    const hasActiveBoss = inActiveCombat && snap.boss !== null && snap.boss.hp > 0;
    const burnedThisNight = this.sim.getBurnedThisNight();
    const castReady = snap.cards.castCooldownRemaining <= 0.001;
    const hpRounded = Math.round(snap.player.hp);
    const maxHpRounded = Math.round(snap.player.maxHp);
    const remainingWholeSec = Number.isFinite(snap.nightTimeRemaining)
      ? Math.ceil(snap.nightTimeRemaining)
      : -1;

    const forceSync = frameDt === undefined;
    if (frameDt !== undefined && Number.isFinite(frameDt) && frameDt > 0) {
      this.overlaySyncElapsedSec += frameDt;
    }

    const discreteChanged =
      snap.phase !== this.lastOverlayPhase ||
      snap.night !== this.lastOverlayNight ||
      snap.cards.hand !== this.lastOverlayHandRef ||
      snap.cards.hand.length !== this.lastOverlayHandLen ||
      burnedThisNight !== this.lastOverlayBurned ||
      castReady !== this.lastOverlayCastReady ||
      this.overlaySelectedCount !== this.lastOverlaySelectedCount ||
      hpRounded !== this.lastOverlayHpRounded ||
      maxHpRounded !== this.lastOverlayMaxHpRounded ||
      snap.player.dashCharges !== this.lastOverlayDashCharges ||
      snap.wicks.length !== this.lastOverlayWicksLen ||
      hasActiveBoss !== this.lastOverlayBossActive ||
      (snap.formationNodes?.length ?? 0) !== this.lastOverlayFormationNodes ||
      (this.overlaySelectedCount > 0 &&
        (snap.formationNodes?.length ?? 0) > 0 &&
        (snap.formationEnemyCount ?? 0) !== this.lastOverlayFormationEnemies) ||
      this.onboardingHandHidden !== this.lastOverlayOnboardingHandHidden ||
      this.onboardingWickBarHidden !== this.lastOverlayOnboardingWickHidden ||
      remainingWholeSec !== this.lastOverlayRemainingWholeSec ||
      inActiveCombat !== this.lastOverlayInActiveCombat ||
      buildDrawerOpen !== this.lastOverlayBuildDrawerOpen ||
      shouldHideCombatLayer !== this.lastOverlayHidden;

    const handVisibleInCombat = inActiveCombat && !this.onboardingHandHidden;
    const isBossNight = snap.night === 7 || snap.night === 14 || snap.night === 20;
    const needsWickRect =
      inActiveCombat &&
      !this.onboardingWickBarHidden &&
      (hasActiveBoss || isBossNight || snap.wicks.length > 0 || buildDrawerOpen);
    const needsCanvasRect = handVisibleInCombat || needsWickRect;

    const rectsDirty =
      this.viewportRectsDirty ||
      (handVisibleInCombat && this.dockRectDirty) ||
      (needsWickRect && this.wickRectDirty) ||
      this.dockRevealSettleTimer > 0;

    if (
      !forceSync &&
      !discreteChanged &&
      !rectsDirty &&
      (shouldHideCombatLayer ||
        ((!inActiveCombat || buildDrawerOpen) && !this.replayPlayer))
    ) {
      return;
    }

    if (
      !shouldSyncCombatOverlayThisFrame({
        force: forceSync,
        inActiveCombat,
        buildDrawerOpen,
        replaying: this.replayPlayer !== null,
        elapsedSinceLastSyncSec: this.overlaySyncElapsedSec,
        enemyCount: snap.enemies.length,
        discreteChanged,
        rectsDirty,
      })
    ) {
      return;
    }

    this.overlaySyncElapsedSec = 0;
    this.lastOverlayPhase = snap.phase;
    this.lastOverlayNight = snap.night;
    this.lastOverlayHandRef = snap.cards.hand;
    this.lastOverlayHandLen = snap.cards.hand.length;
    this.lastOverlayBurned = burnedThisNight;
    this.lastOverlayCastReady = castReady;
    this.lastOverlaySelectedCount = this.overlaySelectedCount;
    this.lastOverlayHpRounded = hpRounded;
    this.lastOverlayMaxHpRounded = maxHpRounded;
    this.lastOverlayDashCharges = snap.player.dashCharges;
    this.lastOverlayWicksLen = snap.wicks.length;
    this.lastOverlayBossActive = hasActiveBoss;
    this.lastOverlayFormationNodes = snap.formationNodes?.length ?? 0;
    this.lastOverlayFormationEnemies =
      this.lastOverlayFormationNodes > 0 ? (snap.formationEnemyCount ?? 0) : 0;
    this.lastOverlayOnboardingHandHidden = this.onboardingHandHidden;
    this.lastOverlayOnboardingWickHidden = this.onboardingWickBarHidden;
    this.lastOverlayRemainingWholeSec = remainingWholeSec;
    this.lastOverlayInActiveCombat = inActiveCombat;
    this.lastOverlayBuildDrawerOpen = buildDrawerOpen;
    this.lastOverlayHidden = shouldHideCombatLayer;

    // --- 1) STRICT READ PHASE (BEFORE ANY DOM/style writes in this frame) ---
    // If `.iw-layer` just flipped `display: none -> block` above, defer all `getBoundingClientRect()`
    // reads to the next frame's pre-write read phase so we never trigger a Write-Before-Read FSL.
    let pendingViewportXform: UiRootViewportTransform | null = null;
    if (!justRevealedCombatLayer) {
      const plan = planOverlayRectMeasurements({
        inActiveCombat,
        handVisibleInCombat,
        hasActiveBoss: hasActiveBoss || isBossNight,
        hasWicks: snap.wicks.length > 0,
        buildDrawerOpen,
        wickBarHidden: this.onboardingWickBarHidden,
        viewportRectsDirty: this.viewportRectsDirty,
        dockRectDirty: this.dockRectDirty,
        wickRectDirty: this.wickRectDirty,
        hasCachedCanvasRect: this.cachedCanvasRect !== null,
        hasCachedDockRect: this.cachedDockRect !== null,
        hasCachedWickRect: this.cachedWickRect !== null,
        dockRevealSettleTimer: this.dockRevealSettleTimer,
      });

      if (plan.syncViewport) {
        this.viewportRectsDirty = false;
        if (this.uiRoot && this.game?.canvas) {
          const measuredCanvas = this.game.canvas.getBoundingClientRect();
          if (measuredCanvas.width > 0 && measuredCanvas.height > 0) {
            this.cachedCanvasRect = measuredCanvas;
            const parentEl = this.uiRoot.offsetParent as HTMLElement | null;
            const parentRect = parentEl ? parentEl.getBoundingClientRect() : null;
            pendingViewportXform = computeUiRootViewportTransform(
              measuredCanvas,
              parentRect,
            );
          } else {
            this.cachedCanvasRect = null;
          }
        }
        // Defer dock/wick reads to the next frame's pre-write read phase (0 same-frame forced reflow)
        this.dockRectDirty = true;
        this.wickRectDirty = true;
      } else if (plan.measureCanvas && this.game?.canvas) {
        this.cachedCanvasRect = this.game.canvas.getBoundingClientRect();
      }

      if (plan.clearCachedDock) {
        this.cachedDockRect = null;
      } else if (plan.measureDock) {
        this.cachedDockRect =
          this.resolveHandDockEl()?.getBoundingClientRect() ?? null;
        this.dockRectDirty = false;
      }

      if (plan.measureWick) {
        this.cachedWickRect =
          this.resolveWickZoneEl()?.getBoundingClientRect() ?? null;
        this.wickRectDirty = false;
      }
    } else if (this.dockRevealSettleTimer > 0) {
      this.cachedDockRect = null;
    }

    const canvasRect = needsCanvasRect ? this.cachedCanvasRect : null;
    const dockRect =
      handVisibleInCombat && this.dockRevealSettleTimer <= 0
        ? this.cachedDockRect
        : null;
    const wickRect = needsWickRect ? this.cachedWickRect : null;

    // --- 2) STRICT WRITE PHASE (ZERO getBoundingClientRect calls below) ---
    if (pendingViewportXform) {
      this.applyUiRootViewportTransform(pendingViewportXform);
    }

    const p = snap.player;
    const dashRefillProgress =
      p.dashRechargeTime > 0
        ? Math.max(0, Math.min(1, p.dashRechargeTimer / p.dashRechargeTime))
        : 0;
    const missingHpPct =
      p.maxHp > 0 ? Math.max(0, Math.min(100, (1 - p.hp / p.maxHp) * 100)) : 0;
    const manualLevels = this.sim.getManualLevels();

    const maxInterestOverride = this.sim.getMaxInterestOverride();
    const allHandBaseMultBonus = this.sim.getAllHandBaseMultBonus();
    let tutorialGuidance: Night1TutorialGuidance | null = null;
    if (
      this.isNight1TutorialDeckRun &&
      snap.night === 1 &&
      !this.onboardingHandHidden &&
      !this.night1TutorialGuidanceDismissed
    ) {
      const handRef = snap.cards.hand;
      if (
        this.cachedTutorialGuidanceHandRef !== handRef ||
        this.cachedTutorialGuidancePairCast !== this.night1TutorialPairCast ||
        this.cachedTutorialGuidanceStraightCast !== this.night1TutorialStraightCast
      ) {
        this.cachedTutorialGuidanceHandRef = handRef;
        this.cachedTutorialGuidancePairCast = this.night1TutorialPairCast;
        this.cachedTutorialGuidanceStraightCast = this.night1TutorialStraightCast;
        this.cachedTutorialGuidanceValue = computeNight1TutorialGuidance(handRef, {
          pairCast: this.night1TutorialPairCast,
          straightCast: this.night1TutorialStraightCast,
        });
      }
      tutorialGuidance = this.cachedTutorialGuidanceValue;
    } else if (this.cachedTutorialGuidanceHandRef !== null) {
      this.cachedTutorialGuidanceHandRef = null;
      this.cachedTutorialGuidanceValue = null;
    }

    const prevSuppressCardSelect = this.suppressCardSelectAudio;
    this.suppressCardSelectAudio = true;
    try {
      this.combatOverlay.update({
        hud: {
          night: snap.night,
          maxNights: MAX_NIGHTS,
          remainingSeconds: snap.nightTimeRemaining,
          hp: p.hp,
          maxHp: p.maxHp,
          armor: p.stats.armor,
          dashCharges: p.dashCharges,
          maxDashCharges: p.maxDashCharges,
          dashRefillProgress,
          inkDrops: snap.inkDrops,
          ...(maxInterestOverride !== undefined ? { maxInterestOverride } : {}),
          kills: snap.killsThisNight,
          walkerId: p.walkerId,
          wicks: snap.wicks,
          weapons: p.weapons,
          ownedItemIds: this.sim.getOwnedItemIds(),
          manualLevels,
          ...(allHandBaseMultBonus > 0 ? { allHandBaseMultBonus } : {}),
          stats: p.stats,
          showCornerHud: true,
          interactive: !this.replayPlayer && inActiveCombat,
        },
        hand: {
          hand: snap.cards.hand,
          handLimit: snap.cards.handLimit,
          drawPileCount: snap.cards.drawPileCount,
          discardPileCount: snap.cards.discardPileCount,
          drawProgress: snap.cards.drawProgress,
          castCooldownRemaining: snap.cards.castCooldownRemaining,
          castCooldownTotal: this.sim.getCastCooldownTotal(),
          wicks: snap.wicks,
          manualLevels,
          walkerId: p.walkerId,
          inkDrops: snap.inkDrops,
          burnedThisNight,
          dashesRecently: this.sim.getDashesRecently(),
          thunderChainsContext: this.sim.getRecentThunderChains(),
          frozenTargetCount: this.sim.getFrozenTargetCount(),
          missingHpPct,
          ...(allHandBaseMultBonus > 0 ? { allHandBaseMultBonus } : {}),
          nightNumber: snap.night,
          isBossNight: snap.night === 7 || snap.night === 14 || snap.night === 20,
          ...(snap.formationNodes && snap.formationNodes.length > 0
            ? {
                activeFormationNodes: snap.formationNodes.length,
                ...(this.overlaySelectedCount > 0 ||
                snap.wicks.some((w) => w.id === 'wick_trigram_core')
                  ? { enemiesInsideFormation: snap.formationEnemyCount ?? 0 }
                  : {}),
              }
            : {}),
          deckCards: this.sim.getDeck(),
          interactive:
            !this.replayPlayer &&
            inActiveCombat &&
            !this.onboardingHandHidden &&
            !buildDrawerOpen,
          ...(tutorialGuidance ? { tutorialGuidance } : {}),
        },
        wickBar: {
          wicks: snap.wicks,
          reorderEnabled: false,
          inline: false,
        },
      });
    } finally {
      this.suppressCardSelectAudio = prevSuppressCardSelect;
    }

    // Zero-alloc dirty flags: schedule NEXT frame's pre-write read phase if layout inputs changed
    const handSize = snap.cards.hand.length;
    if (
      handSize !== this.lastDockHandSize ||
      burnedThisNight !== this.lastDockBurnedCount ||
      this.overlaySelectedCount !== this.lastDockSelectedCount ||
      this.onboardingHandHidden !== this.lastDockOnboardingHidden
    ) {
      this.lastDockHandSize = handSize;
      this.lastDockBurnedCount = burnedThisNight;
      this.lastDockSelectedCount = this.overlaySelectedCount;
      this.lastDockOnboardingHidden = this.onboardingHandHidden;
      this.dockRectDirty = true;
    }

    if (
      syncWickLayoutFingerprint(
        this.wickLayoutFingerprint,
        snap.night,
        snap.wicks,
      )
    ) {
      this.wickRectDirty = true;
    }

    if (needsWickRect) {
      this.syncWickClearance(
        canvasRect,
        wickRect,
        hasActiveBoss,
        snap.wicks.length > 0,
      );
    } else {
      this.arenaRenderer.setBossHudTopY(null);
      if (this.lastAppliedOnboardingTopPx !== null) {
        this.uiRoot?.style.removeProperty('--iw-onboarding-top');
        this.lastAppliedOnboardingTopPx = null;
      }
      this.applyBuildPausePillTop(
        computeBuildPausePillTopPx({
          wickBarHidden: this.onboardingWickBarHidden || !inActiveCombat,
          wickBottomGameY: null,
          hasActiveBoss,
          hasWicks: snap.wicks.length > 0,
        }),
      );
    }
    if (handVisibleInCombat) {
      this.syncHandThreatOcclusion(snap, canvasRect, dockRect);
    } else if (this.handThreatOccluded) {
      this.resetHandDockOcclusion();
    }
  }

  private resolveHandDockEl(): HTMLElement | null {
    if (this.handDockEl && this.handDockEl.isConnected) {
      return this.handDockEl;
    }
    const prev = this.handDockEl;
    if (!this.uiRoot) {
      this.handDockEl = null;
    } else {
      this.handDockEl = this.uiRoot.querySelector<HTMLElement>('.iw-hand-dock');
    }
    if (this.handDockEl !== prev) {
      this.cachedDockRect = null;
      this.dockRectDirty = true;
    }
    return this.handDockEl;
  }

  private resolveWickZoneEl(): HTMLElement | null {
    if (this.wickZoneEl && this.wickZoneEl.isConnected) {
      return this.wickZoneEl;
    }
    const prev = this.wickZoneEl;
    if (!this.uiRoot) {
      this.wickZoneEl = null;
    } else {
      this.wickZoneEl = this.uiRoot.querySelector<HTMLElement>('.iw-wick-zone');
    }
    if (this.wickZoneEl !== prev) {
      this.cachedWickRect = null;
      this.wickRectDirty = true;
    }
    return this.wickZoneEl;
  }

  private applyBuildPausePillTop(nextTopPx: number | null): void {
    if (!this.uiRoot || nextTopPx === this.lastAppliedPausePillTopPx) {
      return;
    }
    if (nextTopPx === null) {
      this.uiRoot.style.removeProperty('--iw-pause-pill-top');
    } else {
      this.uiRoot.style.setProperty('--iw-pause-pill-top', `${nextTopPx}px`);
    }
    this.lastAppliedPausePillTopPx = nextTopPx;
  }

  private syncWickClearance(
    canvasRect: DOMRect | null,
    wickRect: DOMRect | null,
    hasActiveBoss: boolean,
    hasWicks: boolean,
  ): void {
    const cam = this.cameras?.main;
    let wickBottomGameY: number | null = null;
    if (
      cam &&
      canvasRect &&
      wickRect &&
      cam.height > 0 &&
      canvasRect.height > 0 &&
      wickRect.width > 0 &&
      wickRect.height > 0
    ) {
      const computed =
        ((wickRect.bottom - canvasRect.top) / canvasRect.height) * cam.height;
      if (Number.isFinite(computed) && computed > 0) {
        wickBottomGameY = computed;
      }
    }

    if (wickBottomGameY !== null) {
      this.arenaRenderer.setBossHudTopY(wickBottomGameY + 8);
      if (this.uiRoot) {
        const nextTopPx = Math.max(130, Math.round(wickBottomGameY + 8));
        if (nextTopPx !== this.lastAppliedOnboardingTopPx) {
          this.uiRoot.style.setProperty('--iw-onboarding-top', `${nextTopPx}px`);
          this.lastAppliedOnboardingTopPx = nextTopPx;
        }
      }
    } else {
      this.arenaRenderer.setBossHudTopY(null);
    }

    this.applyBuildPausePillTop(
      computeBuildPausePillTopPx({
        wickBarHidden: this.onboardingWickBarHidden,
        wickBottomGameY,
        hasActiveBoss,
        hasWicks,
      }),
    );
  }

  private resetHandDockOcclusion(): void {
    this.handThreatOccluded = false;
    this.combatOverlay?.hand.setThreatOccluded(false);
  }

  /**
   * Delegate bottom `.iw-hand-dock` threat translucency to `HandUI.setThreatOccluded()`
   * using viewport-accurate DOM rect projection into Phaser camera space (with safe fallback).
   */
  private syncHandThreatOcclusion(
    snap: ReturnType<CombatSim['getSnapshot']>,
    measuredCanvasRect?: DOMRect | null,
    measuredDockRect?: DOMRect | null,
  ): void {
    if (this.combatOverlay === null) return;

    const cam = this.cameras?.main;
    if (!cam || cam.zoom <= 0) return;

    const viewW = cam.width;
    const viewH = cam.height;
    const scrollX = cam.scrollX;
    const scrollY = cam.scrollY;
    const invZoom = 1 / cam.zoom;

    const canvasRect =
      measuredCanvasRect !== undefined
        ? measuredCanvasRect
        : this.getCachedCanvasRect();
    const dockRect =
      measuredDockRect !== undefined ? measuredDockRect : this.cachedDockRect;

    let dockLeftX: number;
    let dockRightX: number;
    let dockTopY: number;
    let dockBottomY: number;

    if (
      canvasRect &&
      dockRect &&
      canvasRect.width > 0 &&
      canvasRect.height > 0 &&
      dockRect.width > 0 &&
      dockRect.height > 0 &&
      viewW > 0 &&
      viewH > 0
    ) {
      const scaleX = viewW / canvasRect.width;
      const scaleY = viewH / canvasRect.height;
      dockLeftX = (dockRect.left - canvasRect.left) * scaleX;
      dockRightX = (dockRect.right - canvasRect.left) * scaleX;
      dockTopY = (dockRect.top - canvasRect.top) * scaleY;
      dockBottomY = (dockRect.bottom - canvasRect.top) * scaleY;
    } else {
      const centerX = viewW * 0.5;
      dockLeftX = centerX - HAND_DOCK_OCCLUDE_HALF_WIDTH_PX;
      dockRightX = centerX + HAND_DOCK_OCCLUDE_HALF_WIDTH_PX;
      dockTopY = viewH - HAND_DOCK_OCCLUDE_HEIGHT_PX;
      dockBottomY = viewH + 16;
    }

    // Transform dock AABB into world space ONCE so entity checks need zero per-entity scroll/zoom math
    const worldLeft = dockLeftX * invZoom + scrollX - HAND_DOCK_THREAT_PAD_PX;
    const worldRight = dockRightX * invZoom + scrollX + HAND_DOCK_THREAT_PAD_PX;
    const worldTop = dockTopY * invZoom + scrollY - HAND_DOCK_THREAT_PAD_PX;
    const worldBottom = dockBottomY * invZoom + scrollY + HAND_DOCK_THREAT_PAD_PX;

    const occluded = hasHandDockThreat(
      snap,
      worldLeft,
      worldRight,
      worldTop,
      worldBottom,
      this.sim.arena,
    );

    if (occluded !== this.handThreatOccluded) {
      this.handThreatOccluded = occluded;
      this.combatOverlay.hand.setThreatOccluded(occluded);
    }
  }

  /**
   * Project player's world coordinates (p.x, p.y) via cameras.main to logical 1280x720 coordinates
   * when `#ui-root` is `.iw-ui-scaled`, or cached viewport pixels otherwise, for ScoreAnimationUI.
   */
  private getPlayerScreenPoint(
    playerPos?: { readonly x: number; readonly y: number },
  ): { x: number; y: number } | undefined {
    const cam = this.cameras?.main;
    const canvas = this.game?.canvas;
    if (!cam || !canvas || cam.width <= 0 || cam.height <= 0) return undefined;
    const p = playerPos ?? this.sim.getSnapshot().player;
    const gameX = (p.x - cam.scrollX) * cam.zoom;
    const gameY = (p.y - cam.scrollY) * cam.zoom;
    if (this.uiRoot?.classList.contains('iw-ui-scaled')) {
      return {
        x: (gameX / cam.width) * UI_LOGICAL_WIDTH,
        y: (gameY / cam.height) * UI_LOGICAL_HEIGHT,
      };
    }
    const rect = this.getCachedCanvasRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return undefined;
    }
    return {
      x: rect.left + (gameX / cam.width) * rect.width,
      y: rect.top + (gameY / cam.height) * rect.height,
    };
  }

  private buildCurrentRunShopConfig(): ShopConfig {
    return resolveNightShopConfigForRun({
      walkerId: this.currentWalkerId,
      lampTier: this.currentLampRank,
      seed: this.currentSeed,
      save: this.metaSave,
      isDailyChallenge: this.isDailyChallengeRun,
      dailyDateKey: this.dailyDateKey,
    });
  }

  private getActiveShopConfig(): ShopConfig {
    if (!this.activeShopConfig) {
      this.activeShopConfig = this.buildCurrentRunShopConfig();
    }
    return this.activeShopConfig;
  }

  private openNightMarket(): void {
    this.shopOpenDelayTimer = 0;
    if (!this.uiRoot || this.shopUI !== null) return;
    this.closeAuxModals();
    this.markOverlayLayoutDirty();
    const snap = this.sim.getSnapshot();
    const playerSnap = this.sim.getShopPlayerSnapshot();
    this.activeShopConfig = this.getActiveShopConfig();

    this.shopPlayer = playerSnap;
    this.shopState = openNightShop(
      snap.night,
      playerSnap,
      this.lockedShopSlots,
      this.shopRng,
      this.activeShopConfig,
    );
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    this.resetHandDockOcclusion();
    this.applyBuildPausePillTop(null);
    this.cachedWickRect = null;
    this.wickRectDirty = true;
    this.resetLowHpWarningTrackers();

    const showFirstShopGuide =
      snap.night === 1 &&
      (this.onboardingGuide.isActive() || this.isNight1TutorialDeckRun);
    this.activeFirstShopGuide = showFirstShopGuide;
    this.onboardingN2ShopWicksReordered = false;
    const shopUiUpdateOptions = { showFirstShopGuide };

    const ui = new ShopUI({
      onBuySlot: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyShelfItem(
          this.shopState,
          this.shopPlayer,
          slotIndex,
          this.shopRng,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (!res.ok) {
          this.audio?.playActionUnavailable();
        } else if (res.mergedToTier) {
          this.audio?.playWeaponSynthesize(res.mergedToTier);
        } else {
          const buyKind =
            res.purchased.category === 'card_pack'
              ? 'pack'
              : res.purchased.category;
          this.audio?.playShopBuy(buyKind);
        }
        ui.setToast(
          res.ok
            ? res.mergedToTier
              ? `购买「${res.purchased.name}」并合成升阶至 T${res.mergedToTier}！`
              : res.purchased.category === 'card_pack' && res.state.pendingCardPack
                ? `已开启「${res.purchased.name}」，请选 ${res.state.pendingCardPack.remainingPicks} 张符牌`
                : res.purchased.category === 'manual' && res.state.pendingManualPack
                  ? `已开启「${res.purchased.name}」，请选 ${res.state.pendingManualPack.remainingPicks ?? 1} 本诀谱${(res.state.pendingManualPack.levelsPerPick ?? 1) > 1 ? `（每本 +${res.state.pendingManualPack.levelsPerPick} 级）` : ''}`
                  : `已购入「${res.purchased.name}」`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onToggleLock: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const prevState = this.shopState;
        const nextState = toggleLockSlot(prevState, slotIndex);
        this.shopState = nextState;
        if (nextState !== prevState) {
          this.audio?.playShopUiClick('lock');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onReroll: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = rerollShop(
          this.shopState,
          this.shopPlayer,
          this.shopRng,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopReroll();
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已刷新货架（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onPickPackCard: (choiceIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = pickCardFromPack(this.shopState, this.shopPlayer, choiceIndex);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('pack_pick');
        } else {
          this.audio?.playActionUnavailable();
        }
        const pickedLabel = res.ok
          ? `${ELEMENT_META[res.pickedCard.element]?.name ?? res.pickedCard.element} ${res.pickedCard.rank}`
          : '';
        ui.setToast(
          res.ok
            ? res.state.pendingCardPack
              ? `已收入「${pickedLabel}」，还可再选 ${res.state.pendingCardPack.remainingPicks} 张`
              : `已将「${pickedLabel}」收入牌组`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onSkipPack: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = skipCardPack(this.shopState, this.shopPlayer);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopUiClick('skip');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? '已跳过符牌包，保持精简牌组'
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onPickManual: (choiceIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = pickManualFromPack(this.shopState, this.shopPlayer, choiceIndex);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('manual_learn');
        } else {
          this.audio?.playActionUnavailable();
        }
        const handLabel = res.ok
          ? (HAND_BASE_STATS[res.handType]?.name ?? res.handType)
          : '';
        ui.setToast(
          res.ok
            ? res.state.pendingManualPack
              ? `研习秘籍：「${handLabel}」升至 Lv.${res.newLevel}，还可再选 ${res.state.pendingManualPack.remainingPicks ?? 1} 本`
              : `研习秘籍：「${handLabel}」升至 Lv.${res.newLevel}！`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onSkipManual: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = skipManualPack(this.shopState, this.shopPlayer);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopUiClick('skip');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? '已跳过秘籍卷轴'
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onAddCard: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyAddCard(
          this.shopState,
          this.shopPlayer,
          this.shopRng,
          undefined,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopBuy('card');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已购入新符牌（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onIncinerateCard: (cardId) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyIncinerateCard(
          this.shopState,
          this.shopPlayer,
          cardId,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('incinerate');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已焚化移除 1 张符牌（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onApplySeal: (cardId, seal) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyApplyWaxSeal(
          this.shopState,
          this.shopPlayer,
          cardId,
          seal,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('seal');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `封蜡成功（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onDyeCard: (cardId, targetElement) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyDyeCardElement(
          this.shopState,
          this.shopPlayer,
          cardId,
          targetElement,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('dye');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `染墨成功：转为「${ELEMENT_META[targetElement]?.name ?? targetElement}」（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onTuneCardRank: (cardId, delta) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyTuneCardRank(
          this.shopState,
          this.shopPlayer,
          cardId,
          delta,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('tune');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `调点成功：点数 ${delta > 0 ? '+1' : '-1'}（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onDuplicateCard: (cardId) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyDuplicateCard(
          this.shopState,
          this.shopPlayer,
          cardId,
          this.shopRng,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopCraft('duplicate');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `拓印成功：牌组新增 1 张复制符牌（消耗 ${res.cost} 墨）`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onReorderWicks: (fromIndex, toIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = reorderWicks(this.shopPlayer, fromIndex, toIndex);
        this.shopPlayer = res.player;
        if (res.ok) {
          if (fromIndex !== toIndex) {
            this.onboardingN2ShopWicksReordered = true;
          }
          this.audio?.playShopUiClick('reorder');
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已调换灯芯顺位 #${fromIndex + 1} ↔ #${toIndex + 1}`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onSellWick: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = sellWickInShop(
          this.shopState,
          this.shopPlayer,
          slotIndex,
          this.activeShopConfig,
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopSell();
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已售出灯芯，返还 +${res.refund} 墨`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
        this.syncOnboarding(this.sim.getSnapshot(), 0);
      },
      onSellWeapon: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = sellWeapon(
          this.shopPlayer,
          slotIndex,
          this.activeShopConfig?.weaponCatalog,
        );
        this.shopPlayer = res.player;
        if (res.ok) {
          this.audio?.playShopSell();
        } else {
          this.audio?.playActionUnavailable();
        }
        ui.setToast(
          res.ok
            ? `已售出兵刃，返还 +${res.refund} 墨`
            : formatShopErrorMessage(res.reason, res.error),
        );
        ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
      },
      onNextNight: () => {
        this.commitShopAndStartNextNight();
      },
      onOpenSettings: () => {
        if (!this.cleanedUp && !this.replayPlayer) {
          this.openSettingsModal();
        }
      },
      onOpenCodex: () => {
        if (!this.cleanedUp && !this.replayPlayer) {
          this.openCodexModal();
        }
      },
    });

    ui.mount(this.uiRoot);
    ui.update(this.shopState, this.shopPlayer, shopUiUpdateOptions);
    this.shopUI = ui;
    this.shopBackdropEl = null;
    this.syncModalKeyboardCapture();
    this.syncCombatLayerVisibility(true);
    this.syncOnboarding(this.sim.getSnapshot(), 0);
  }

  private closeNightMarket(): void {
    this.shopOpenDelayTimer = 0;
    if (this.shopUI) {
      // Undock any shop-docked onboarding slip back to uiRoot before destroying shop DOM
      this.onboardingSlipUI?.update(
        this.onboardingGuide.getViewState(),
        null,
      );
      this.shopUI.destroy();
      this.shopUI = null;
    }
    this.shopBackdropEl = null;
    this.activeFirstShopGuide = false;
    this.onboardingN2ShopWicksReordered = false;
    this.shopState = null;
    this.shopPlayer = null;
    this.markOverlayLayoutDirty();
    this.syncModalKeyboardCapture();
  }

  // --- Meta Progression: WalkerSelectUI & RunResultUI ---

  private getBrowserStorage(): StorageLike | null {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage ?? null;
    } catch {
      return null;
    }
  }

  private resetRunTelemetry(): void {
    this.runCardsDrawn = 0;
    this.runCardsBurnedOut = 0;
    this.runHighestSingleScore = 0;
    this.runEmberPrimaryCasts = 0;
    this.runFusionsTriggered = 0;
    this.runStraightCasts = 0;
    this.runCritsTriggered = 0;
    this.runMaxFrostHeldOnCast = 0;
    this.runMaxThunderChain = 0;
    this.runFrozenEnemyIds.clear();
    this.runBossDefeatedNights = [];
    this.runMaxDistinctSectsOnNightWin = 0;
  }

  private countHeldFrostCards(
    hand: readonly { readonly element: ElementType }[],
    castIndices: readonly number[],
  ): number {
    let heldFrost = 0;
    for (let i = 0; i < hand.length; i++) {
      if (!castIndices.includes(i) && hand[i].element === 'frost') {
        heldFrost += 1;
      }
    }
    return heldFrost;
  }

  private recordPostCastTelemetry(
    prevCastsThisRun: number,
    preCastHeldFrost: number,
  ): void {
    const postSnap = this.sim.getSnapshot();
    if (postSnap.cards.castsThisRun <= prevCastsThisRun) {
      return;
    }
    if (preCastHeldFrost > this.runMaxFrostHeldOnCast) {
      this.runMaxFrostHeldOnCast = preCastHeldFrost;
    }
    const chains = this.sim.getRecentThunderChains();
    if (chains > this.runMaxThunderChain) {
      this.runMaxThunderChain = chains;
    }
    const enemies = postSnap.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp > 0 && e.frozenTimer > 0) {
        this.runFrozenEnemyIds.add(e.id);
      }
    }
  }

  private syncModalKeyboardCapture(): void {
    const kb = this.input?.keyboard;
    if (!kb || this.cleanedUp) return;
    if (this.hasOpenModal()) {
      kb.disableGlobalCapture();
    } else {
      kb.enableGlobalCapture();
    }
    kb.resetKeys();
  }

  private isWalkerUnlocked(walkerId: WalkerId): boolean {
    return (
      walkerId === 'lantern_bearer' ||
      this.metaSave.unlockedWalkers.includes(walkerId)
    );
  }

  private buildDailyChallengeView(): DailyChallengeViewInfo | null {
    try {
      const dateUtc = formatUtcDateKey(new Date());
      const cfg = generateDailyChallenge(dateUtc);
      const rec = this.metaSave.dailyRecords[dateUtc];
      return {
        dateUtc,
        seed: `inkwick_daily_run_v1:${dateUtc}`,
        walkerId: cfg.walkerId,
        lampRank: cfg.lampTier,
        blessedWickId: cfg.blessingWickId,
        anomalyTitle: cfg.anomaly.name,
        anomalyDescription: cfg.anomaly.description,
        attemptedToday: Boolean(rec && rec.attempts > 0),
        clearedToday: Boolean(rec && rec.cleared),
        firstRunScore: rec ? rec.firstRunScore : null,
        bestScore: rec ? rec.bestScore : null,
      };
    } catch {
      return null;
    }
  }

  private openWalkerSelect(): void {
    if (!this.uiRoot || this.walkerSelectUI !== null) return;
    this.closeNightMarket();
    this.closeRunResult();
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    this.resetHandDockOcclusion();
    this.applyBuildPausePillTop(null);
    this.cachedWickRect = null;
    this.wickRectDirty = true;
    this.resetLowHpWarningTrackers();
    this.clearPendingInputs();

    const unlocked = new Set<WalkerId>(['lantern_bearer']);
    for (let i = 0; i < this.metaSave.unlockedWalkers.length; i++) {
      unlocked.add(this.metaSave.unlockedWalkers[i]);
    }

    const unlockedDecks = new Set<StarterDeckId>([DEFAULT_STARTER_DECK_ID]);
    for (let i = 0; i < this.metaSave.unlockedDecks.length; i++) {
      unlockedDecks.add(this.metaSave.unlockedDecks[i]);
    }

    const ui = new WalkerSelectUI({
      onStartRun: (payload) => this.startRunFromSelection(payload),
      onOpenCodex: () => this.openCodexModal(),
      onOpenSettings: () => this.openSettingsModal(),
    });
    ui.mount(this.uiRoot);
    ui.update({
      unlockedWalkerIds: unlocked,
      unlockedDeckIds: unlockedDecks,
      highestClearedLampByWalker: this.metaSave.maxClearedTierByWalker,
      dailyChallenge: this.buildDailyChallengeView(),
      initialMode: this.isDailyChallengeRun ? 'daily' : 'standard',
      initialWalkerId: unlocked.has(this.currentWalkerId)
        ? this.currentWalkerId
        : 'lantern_bearer',
      initialDeckId: unlockedDecks.has(this.currentDeckId)
        ? this.currentDeckId
        : DEFAULT_STARTER_DECK_ID,
      initialLampRank: this.currentLampRank,
      initialArenaMapId: this.currentArenaMapId,
    });
    this.walkerSelectUI = ui;
    this.mountWalkerWelcomeStrip();
    this.syncModalKeyboardCapture();
    const snap = this.sim.getSnapshot();
    this.syncOnboarding(snap, 0);
    this.syncCombatOverlay(snap);
  }

  private mountWalkerWelcomeStrip(): void {
    this.removeWalkerWelcomeStrip();
    if (!this.uiRoot || !this.onboardingGuide.isActive()) {
      return;
    }
    const shell = this.uiRoot.querySelector<HTMLElement>('.iw-walker-shell');
    if (!shell || shell.querySelector('.iw-walker-first-run-guide')) {
      return;
    }
    const body = shell.querySelector<HTMLElement>('.iw-walker-body');
    if (!body) {
      return;
    }
    const doc = shell.ownerDocument;
    injectOnboardingStyles(doc);
    const strip = doc.createElement('div');
    strip.className = 'iw-walker-welcome-strip';
    strip.setAttribute('role', 'note');
    const badge = doc.createElement('span');
    badge.className = 'iw-walker-welcome-badge';
    badge.textContent = '初夜 3 步速览';
    const text = doc.createElement('span');
    text.className = 'iw-walker-welcome-text';
    text.textContent =
      '① WASD 走位自动挥砍、Space 冲刺  →  ② 1–8 选牌凑对子按 E 自动索敌施法  →  ③ 撑过每夜倒计时进夜市配灯芯（过夜自动回满血）· 首局直接点右侧「提灯入夜」即可开打';
    strip.append(badge, text);
    shell.insertBefore(strip, body);
    this.walkerWelcomeStripEl = strip;
  }

  private removeWalkerWelcomeStrip(): void {
    if (this.walkerWelcomeStripEl) {
      this.walkerWelcomeStripEl.remove();
      this.walkerWelcomeStripEl = null;
    }
  }

  private closeWalkerSelect(): void {
    this.removeWalkerWelcomeStrip();
    if (this.walkerSelectUI) {
      this.walkerSelectUI.destroy();
      this.walkerSelectUI = null;
    }
    this.syncModalKeyboardCapture();
  }

  private startRunFromSelection(payload: RunStartPayload): void {
    this.flushPendingMetaSave();
    this.audio.unlock();
    this.closeAuxModals();
    this.closeWalkerSelect();
    this.closeNightMarket();
    this.closeRunResult();

    const requestedWalkerId = payload.walkerId;
    const seed =
      payload.customSeed && payload.customSeed.trim().length > 0
        ? payload.customSeed.trim()
        : `inkwick-${requestedWalkerId}-${Date.now().toString(36)}-${++this.runLaunchSeq}`;

    const isDaily = payload.mode === 'daily';
    const dailyDateKey = payload.dailyChallengeDateUtc ?? null;
    const requestedDeckId: StarterDeckId = isDaily
      ? DEFAULT_STARTER_DECK_ID
      : (payload.starterDeckId ?? DEFAULT_STARTER_DECK_ID);
    const sessionSetup = resolveRunSessionSetupForRun({
      walkerId: requestedWalkerId,
      lampTier: payload.lampRank,
      seed,
      save: this.metaSave,
      starterDeckId: requestedDeckId,
      isDailyChallenge: isDaily,
      dailyDateKey,
      ...(this.tutorialUrlOverride !== null
        ? { tutorialOpening: this.tutorialUrlOverride }
        : {}),
    });

    const walkerId = sessionSetup.walkerId;
    this.currentWalkerId = walkerId;
    this.currentDeckId = sessionSetup.starterDeckId;
    this.currentLampRank = sessionSetup.lampTier;
    const requestedMapId = payload.arenaMapId;
    this.currentArenaMapId = isDaily
      ? DEFAULT_ARENA_MAP_ID
      : requestedMapId !== undefined
        ? normalizeArenaMapId(requestedMapId)
        : this.currentArenaMapId;
    this.currentSeed = seed;
    this.isDailyChallengeRun = sessionSetup.isDailyChallenge;
    this.dailyDateKey = sessionSetup.isDailyChallenge ? dailyDateKey : null;
    this.isDebugOverrideRun = false;
    this.isDirectCombatLaunch = false;
    this.isNight1TutorialDeckRun = sessionSetup.isNight1TutorialDeck;
    this.night1TutorialPairCast = false;
    this.night1TutorialStraightCast = false;
    this.night1TutorialGuidanceDismissed = false;
    this.runMetaFinalized = false;
    this.lockedShopSlots = [];
    this.nightStartShopCheckpoints = [];
    this.clearPreReplayBackup();
    this.markOverlayLayoutDirty();
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.replayStatus = '';
    this.resetRunTelemetry();

    const startingStats = sessionSetup.initialPlayer.stats;
    const startingWicks = sessionSetup.initialPlayer.wicks.map((w) => ({ ...w }));
    const hasCustomStartingDeck =
      sessionSetup.starterDeckId !== DEFAULT_STARTER_DECK_ID ||
      sessionSetup.lampModifiers.startingWetInkCards > 0 ||
      Number(sessionSetup.dailyConfig?.anomaly.modifiers.startingGlazeCards ?? 0) > 0;
    const startingDeck = hasCustomStartingDeck
      ? sessionSetup.initialDeck.map((c) => ({ ...c }))
      : undefined;
    const night1OpeningCardIds =
      sessionSetup.night1OpeningCardIds && sessionSetup.night1OpeningCardIds.length > 0
        ? sessionSetup.night1OpeningCardIds.slice()
        : undefined;
    const startingInk =
      sessionSetup.initialPlayer.inkDrops > 0
        ? sessionSetup.initialPlayer.inkDrops
        : undefined;
    const extraStatModifiers =
      sessionSetup.initialPlayer.extraStatModifiers &&
      sessionSetup.initialPlayer.extraStatModifiers.length > 0
        ? sessionSetup.initialPlayer.extraStatModifiers.map((m) => ({ ...m }))
        : undefined;
    const runModifiers = buildCombatRunModifiersFromSetup(sessionSetup);
    const onboardingEnabled = this.resolveRunOnboardingEnabled(
      this.isDailyChallengeRun,
      this.currentLampRank,
    );
    const pauseAutoDrawInitially = resolveInitialAutoDrawPause(
      1,
      onboardingEnabled,
    );

    const initialSetup: ReplayInitialSetup = {
      startingStats,
      ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? { arenaMapId: this.currentArenaMapId }
        : {}),
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
      ...(startingDeck ? { startingDeck } : {}),
      ...(night1OpeningCardIds ? { night1OpeningCardIds } : {}),
      ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
      ...(startingInk !== undefined ? { startingInk } : {}),
      ...(extraStatModifiers ? { extraStatModifiers } : {}),
      ...(runModifiers ? { runModifiers } : {}),
    };

    this.sim = new CombatSim({
      seed,
      walkerId,
      ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? { arenaMapId: this.currentArenaMapId }
        : {}),
      startingStats,
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
      ...(startingDeck ? { startingDeck } : {}),
      ...(night1OpeningCardIds ? { night1OpeningCardIds } : {}),
      ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
      ...(startingInk !== undefined ? { startingInk } : {}),
      ...(extraStatModifiers ? { extraStatModifiers } : {}),
      ...(runModifiers ? { runModifiers } : {}),
    });
    this.clock.reset();
    this.recorder = new ReplayRecorder(seed, walkerId, initialSetup);
    this.shopRng = new SeededRng(`${seed}-shop`);
    this.activeShopConfig = sessionSetup.shopConfig;
    this.recordNightStartShopCheckpoint(this.sim.getSnapshot().night);
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    this.resetHandDockOcclusion();
    this.applyBuildPausePillTop(null);
    this.cachedWickRect = null;
    this.wickRectDirty = true;
    this.phaseLockoutTimer = 0;
    this.shopOpenDelayTimer = 0;

    const nextSnap = this.sim.getSnapshot();
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.setArena(this.sim.arena);
    this.arenaRenderer.setReplayMode(false);
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.bgmBossDefeatedNight = null;
    this.audio.resetTransient();
    this.resetLowHpWarningTrackers();
    this.syncModalKeyboardCapture();
    this.drainAndDispatchEvents();
    this.onboardingGuide.resetForNewRun(onboardingEnabled);
    this.firstEncounterCuesEnabledForRun = this.onboardingGuide.isActive();
    this.resetRunFirstEncounterCues();
    this.resetOnboardingNightTrackers(nextSnap);
    this.syncOnboarding(nextSnap, 0);
    this.syncCombatOverlay(nextSnap);
    this.updateDebugPanel(nextSnap, 0);
    if (!this.replayPlayer && nextSnap.phase === 'combat') {
      this.audio?.playNightStart(
        nextSnap.night,
        nextSnap.night === 7 || nextSnap.night === 14 || nextSnap.night === 20,
      );
    }
  }

  private openRunResult(snap: ReturnType<CombatSim['getSnapshot']>): void {
    if (!this.uiRoot || this.runResultUI !== null) return;
    this.syncCombatLayerVisibility(true);
    this.closeAuxModals();
    this.closeNightMarket();
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    if (this.handThreatOccluded) {
      this.resetHandDockOcclusion();
    }
    this.applyBuildPausePillTop(null);
    this.cachedWickRect = null;
    this.wickRectDirty = true;
    this.resetLowHpWarningTrackers();

    const victory = snap.phase === 'victory';
    const nightsCleared = victory
      ? snap.night
      : Math.max(0, snap.night - 1);
    const remainingHpPct =
      snap.player.maxHp > 0
        ? Math.max(0, Math.min(1, snap.player.hp / snap.player.maxHp))
        : 0;

    const newUnlocks: RunUnlockReward[] = [];
    if (!this.runMetaFinalized && !this.isDebugOverrideRun) {
      this.runMetaFinalized = true;
      const fin = finalizeRunWithMeta(
        this.metaSave,
        {
          walkerId: snap.player.walkerId,
          lampTier: this.currentLampRank,
          victory,
          nightReached: snap.night,
          nightsCleared,
          bossDefeatedNights: this.runBossDefeatedNights,
          kills: snap.killsThisRun,
          frozenEnemies: this.runFrozenEnemyIds.size,
          cardsCast: snap.cards.castsThisRun,
          emberPrimaryCasts: this.runEmberPrimaryCasts,
          fusionsTriggered: this.runFusionsTriggered,
          maxThunderChain: this.runMaxThunderChain,
          cardsBurned: this.runCardsBurnedOut,
          maxFrostHeldOnCast: this.runMaxFrostHeldOnCast,
          straightCasts: this.runStraightCasts,
          critsTriggered: this.runCritsTriggered,
          maxDistinctSectsOnNightWin: this.runMaxDistinctSectsOnNightWin,
          highestSingleScore: this.runHighestSingleScore,
          finalInkDrops: snap.inkDrops,
          remainingHpPct,
          isDailyChallenge: this.isDailyChallengeRun,
          ...(this.dailyDateKey ? { dailyDateKey: this.dailyDateKey } : {}),
        },
        null,
        new Date().toISOString(),
      );
      this.metaSave = fin.save;
      this.scheduleDeferredMetaSave(fin.save);

      for (let i = 0; i < fin.newlyUnlockedAchievements.length; i++) {
        const id = fin.newlyUnlockedAchievements[i];
        const def = ACHIEVEMENTS_BY_ID[id];
        newUnlocks.push({
          kind: 'achievement',
          id,
          name: def?.name ?? id,
          description: def?.description ?? '达成全新局外成就',
        });
      }
      for (let i = 0; i < fin.newlyUnlockedWalkers.length; i++) {
        const id = fin.newlyUnlockedWalkers[i];
        const def = WALKERS_BY_ID[id];
        newUnlocks.push({
          kind: 'walker',
          id,
          name: def?.name ?? id,
          description: def?.title ?? '新行者已加入行者名录',
        });
      }
      for (let i = 0; i < fin.newlyUnlockedWicks.length; i++) {
        const id = fin.newlyUnlockedWicks[i];
        const def = WICKS_BY_ID[id];
        newUnlocks.push({
          kind: 'wick',
          id,
          name: def?.name ?? id,
          description: def?.shortEffect ?? '新灯芯已加入夜市货架池',
        });
      }
      for (let i = 0; i < fin.newlyUnlockedWeapons.length; i++) {
        const id = fin.newlyUnlockedWeapons[i];
        newUnlocks.push({
          kind: 'weapon',
          id,
          name: SHOP_WEAPON_NAME_BY_ID[id] ?? id,
          description: '新兵刃已加入夜市货架池',
        });
      }
      for (let i = 0; i < fin.newlyUnlockedDecks.length; i++) {
        const id = fin.newlyUnlockedDecks[i];
        const def = STARTER_DECKS_BY_ID[id];
        newUnlocks.push({
          kind: 'deck',
          id,
          name: def?.name ?? id,
          description: def?.subtitle ?? '新起始牌组已可在选定行者时选用',
        });
      }
    } else {
      this.runMetaFinalized = true;
    }

    const summary: RunResultSummary = {
      victory,
      reachedNight: snap.night,
      maxNights: MAX_NIGHTS,
      walkerId: snap.player.walkerId,
      arenaMapId: this.currentArenaMapId,
      lampRank: this.currentLampRank,
      seed: this.currentSeed,
      isDailyChallenge: this.isDailyChallengeRun,
      durationSeconds: snap.elapsedSec,
      totalCasts: snap.cards.castsThisRun,
      cardsDrawn: this.runCardsDrawn,
      cardsBurnedOut: this.runCardsBurnedOut,
      highestSingleScore: this.runHighestSingleScore,
      totalKills: snap.killsThisRun,
      wicks: snap.wicks,
      weapons: snap.player.weapons,
      ownedItemIds: this.sim.getOwnedItemIds(),
      manualLevels: this.sim.getManualLevels(),
      ...(this.sim.getAllHandBaseMultBonus() > 0
        ? { allHandBaseMultBonus: this.sim.getAllHandBaseMultBonus() }
        : {}),
      newUnlocks,
      unlockedAchievementIds: this.metaSave.unlockedAchievements,
      lifetimeStats: this.metaSave.lifetimeStats,
      runAchievementProgress: {
        nightsCleared,
        emberPrimaryCasts: this.runEmberPrimaryCasts,
        fusionsTriggered: this.runFusionsTriggered,
        maxThunderChain: this.runMaxThunderChain,
        maxFrostHeldOnCast: this.runMaxFrostHeldOnCast,
        straightCasts: this.runStraightCasts,
        critsTriggered: this.runCritsTriggered,
        maxDistinctSectsOnNightWin: this.runMaxDistinctSectsOnNightWin,
        bossDefeatedNights: this.runBossDefeatedNights,
      },
    };

    const ui = new RunResultUI({
      onPlayAgain: () => {
        if (
          !this.isDailyChallengeRun &&
          !this.isWalkerUnlocked(this.currentWalkerId)
        ) {
          this.openWalkerSelect();
          return;
        }
        this.startRunFromSelection({
          mode: this.isDailyChallengeRun ? 'daily' : 'standard',
          walkerId: this.currentWalkerId,
          starterDeckId: this.isDailyChallengeRun
            ? DEFAULT_STARTER_DECK_ID
            : this.currentDeckId,
          lampRank: this.currentLampRank,
          arenaMapId: this.isDailyChallengeRun
            ? DEFAULT_ARENA_MAP_ID
            : this.currentArenaMapId,
          customSeed: this.isDailyChallengeRun ? this.currentSeed : null,
          ...(this.dailyDateKey
            ? { dailyChallengeDateUtc: this.dailyDateKey }
            : {}),
        });
      },
      onReturnToWalkerSelect: () => {
        this.openWalkerSelect();
      },
      onOpenCodex: (initialTab) => {
        if (!this.cleanedUp && !this.replayPlayer) {
          this.openCodexModal(initialTab);
        }
      },
    });
    ui.mount(this.uiRoot);
    ui.update(summary);
    this.runResultUI = ui;
    this.syncModalKeyboardCapture();
  }

  private closeRunResult(): void {
    if (this.runResultUI) {
      this.runResultUI.destroy();
      this.runResultUI = null;
    }
    this.syncModalKeyboardCapture();
  }

  private commitShopAndStartNextNight(): void {
    if (!this.shopState || !this.shopPlayer) return;
    if (!canLeaveShop(this.shopState)) {
      this.shopUI?.setToast('请先完成或跳过当前符牌包或秘籍卷轴选择');
      this.audio?.playActionUnavailable();
      return;
    }

    // Preserve locked unsold shelf slots into next night's market
    this.lockedShopSlots = this.shopState.slots.filter(
      (slot) => slot.locked && !slot.sold,
    );

    // Sync purchases/merges/deck edits/wicks into CombatSim (interest was already awarded on night end)
    const appliedShopSnapshot = this.shopPlayer;
    this.sim.applyShopSnapshot(appliedShopSnapshot);
    this.closeNightMarket();
    this.advanceToNextNightDirect(appliedShopSnapshot);
  }

  private advanceToNextNightDirect(shopSnapshot?: ShopPlayerSnapshot): void {
    const preSnap = this.sim.getSnapshot();
    this.recorder.recordNextNight(preSnap.tick, shopSnapshot);
    this.sim.startNextNight();
    this.clock.reset();
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.phaseLockoutTimer = 0;
    this.shopOpenDelayTimer = 0;

    const nextSnap = this.sim.getSnapshot();
    this.recordNightStartShopCheckpoint(nextSnap.night);
    this.lastObservedPhase = nextSnap.phase;
    this.dockRevealSettleTimer = 0;
    this.markOverlayLayoutDirty();
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.bgmBossDefeatedNight = null;
    this.audio.resetTransient();
    this.resetLowHpWarningTrackers();
    this.drainAndDispatchEvents();
    this.resetOnboardingNightTrackers(nextSnap);
    this.syncOnboarding(nextSnap, 0);
    this.syncCombatOverlay(nextSnap);
    if (!this.replayPlayer && nextSnap.phase === 'combat') {
      this.audio?.playNightStart(
        nextSnap.night,
        nextSnap.night === 7 || nextSnap.night === 14 || nextSnap.night === 20,
      );
    }
  }

  // --- Input & Card Selection Helpers ---

  private clearPendingInputs(): void {
    this.pendingDash = false;
    this.pendingCast = false;
    this.pendingCastDeferred = false;
    this.pendingShopAdvance = false;
    this.pendingConfirm = false;
    this.pendingReset = false;
    this.pendingReplayToggle = false;
    this.emptyDashFeedbackCooldown = 0;
  }

  private toggleCardByIndex(index: number): void {
    const hand = this.sim.getCardState().hand;
    if (index < 0 || index >= hand.length) return;
    const cardId = hand[index].id;
    const existing = this.selectedCardIds.indexOf(cardId);
    if (existing >= 0) {
      this.selectedCardIds.splice(existing, 1);
    } else {
      // Prune stale IDs before enforcing MAX_CAST_CARDS = 5 limit
      this.resolveSelectedIndices(hand);
      if (this.selectedCardIds.length >= MAX_CAST_CARDS) {
        return;
      }
      this.selectedCardIds.push(cardId);
    }
    if (
      !this.suppressCardSelectAudio &&
      !this.replayPlayer &&
      !this.hasOpenModal() &&
      this.sim.getPhase() === 'combat'
    ) {
      const nextIndices = this.resolveSelectedIndices(hand);
      const preview =
        nextIndices.length > 0 ? this.sim.previewCast(nextIndices) : null;
      const madeHandOrFusion = Boolean(
        preview &&
          (preview.handType !== 'high_card' || preview.fusionType !== null),
      );
      this.audio?.playCardSelect(nextIndices.length, madeHandOrFusion, existing >= 0);
    }
  }

  private resolveSelectedIndices(
    hand: readonly { readonly id: string }[],
  ): number[] {
    if (this.selectedCardIds.length === 0) return [];
    const indices: number[] = [];
    const keptIds: string[] = [];

    for (let i = 0; i < this.selectedCardIds.length; i++) {
      const id = this.selectedCardIds[i];
      const idx = hand.findIndex((c) => c.id === id);
      if (idx >= 0 && !indices.includes(idx)) {
        keptIds.push(id);
        indices.push(idx);
      }
    }

    if (keptIds.length !== this.selectedCardIds.length) {
      this.selectedCardIds = keptIds;
    }
    return indices;
  }

  private queueCastSelected(): void {
    const cardState = this.sim.getCardState();
    if (this.pendingCast || cardState.castCooldownRemaining > 0.001) return;
    if (this.resolveSelectedIndices(cardState.hand).length === 0) return;
    this.pendingCast = true;
    this.pendingCastDeferred = false;
  }

  // --- Deterministic Replay ---

  private updateReplayFrame(dt: number): void {
    const player = this.replayPlayer;
    if (!player) return;

    const simDt = this.arenaRenderer.consumeHitstop(dt);
    let completed = false;
    let lastSnap: ReturnType<CombatSim['getSnapshot']> | null = null;

    if (simDt > 0) {
      this.clock.advance(simDt, () => {
        if (!this.replayPlayer) return;
        let phase = this.sim.getPhase();
        let tick = this.sim.getTick();

        if (phase === 'shop') {
          const transition = this.replayPlayer.consumeNightTransition(tick);
          if (transition.advance) {
            if (transition.shopSnapshot) {
              this.sim.applyShopSnapshot(transition.shopSnapshot);
            }
            this.sim.startNextNight();
            const preDrainSnap = this.sim.getSnapshot();
            this.arenaRenderer.resetTransientVfx(
              preDrainSnap.player.x,
              preDrainSnap.player.y,
            );
            this.bgmBossDefeatedNight = null;
            this.audio.resetTransient();
            this.resetLowHpWarningTrackers();
            const nextSnap = this.drainAndDispatchEvents();
            lastSnap = nextSnap;
            phase = nextSnap.phase;
            tick = nextSnap.tick;
          }
        }

        if (phase !== 'combat' || this.replayPlayer.isComplete(tick)) {
          completed = true;
          return;
        }

        const nextTick = tick + 1;
        if (
          this.sim.isAutoDrawPaused() &&
          this.replayPlayer.shouldResumeAutoDrawAtTick(tick)
        ) {
          this.sim.setAutoDrawPaused(false);
        }
        const input = this.replayPlayer.getInputForTick(nextTick);
        const hasCast = Boolean(input.castIndices && input.castIndices.length > 0);
        let preCastRuns = 0;
        let preCastHeldFrost = 0;
        if (hasCast) {
          const preCards = this.sim.getCardState();
          preCastRuns = preCards.castsThisRun;
          preCastHeldFrost = this.countHeldFrostCards(preCards.hand, input.castIndices!);
        }
        this.sim.step(input);
        if (hasCast) {
          this.recordPostCastTelemetry(preCastRuns, preCastHeldFrost);
        }

        let postSnap = this.drainAndDispatchEvents();
        // Post-step boundary check handles recordings where autoDrawResumeTick === totalTicks
        if (
          this.sim.isAutoDrawPaused() &&
          this.replayPlayer.shouldResumeAutoDrawAtTick(postSnap.tick)
        ) {
          this.sim.setAutoDrawPaused(false);
        }
        if (postSnap.phase === 'shop') {
          const transition = this.replayPlayer.consumeNightTransition(
            postSnap.tick,
          );
          if (transition.advance) {
            if (transition.shopSnapshot) {
              this.sim.applyShopSnapshot(transition.shopSnapshot);
            }
            this.sim.startNextNight();
            const preDrainSnap = this.sim.getSnapshot();
            this.arenaRenderer.resetTransientVfx(
              preDrainSnap.player.x,
              preDrainSnap.player.y,
            );
            this.bgmBossDefeatedNight = null;
            this.audio.resetTransient();
            this.resetLowHpWarningTrackers();
            postSnap = this.drainAndDispatchEvents();
          }
        }
        lastSnap = postSnap;

        if (
          this.replayPlayer.isComplete(postSnap.tick) ||
          (postSnap.phase !== 'combat' &&
            !this.replayPlayer.hasPendingNextNight(postSnap.tick))
        ) {
          completed = true;
        }
      });
    }

    const snap = lastSnap ?? this.sim.getSnapshot();
    this.arenaRenderer.setReplayMode(true, snap.tick, player.getTotalTicks());

    if (
      completed ||
      player.isComplete(snap.tick) ||
      (snap.phase !== 'combat' && !player.hasPendingNextNight(snap.tick))
    ) {
      this.finishReplay(player);
    }

    const visualDt = simDt > 0 ? dt : dt * 0.35;
    this.renderAndSyncFrame(snap, visualDt, dt, 0, EMPTY_INDICES, null);
  }

  private replayCurrentRecording(): boolean {
    if (this.replayPlayer) return false;
    const total = this.recorder.getTotalTicks();
    const snap = this.sim.getSnapshot();
    if (total <= 0 || snap.tick <= 0) return false;

    const recording = this.recorder.snapshot();
    const expectedHash = this.sim.getStateHash();
    return this.startReplay(recording, expectedHash);
  }

  private recordNightStartShopCheckpoint(night: number): void {
    const nextCp: NightShopCheckpoint = {
      night,
      rngState: this.shopRng.getState(),
      lockedSlots: cloneShopSlots(this.lockedShopSlots),
    };
    const kept = this.nightStartShopCheckpoints.filter(
      (cp) => cp.night < night,
    );
    kept.push(nextCp);
    this.nightStartShopCheckpoints = kept;
  }

  private clearPreReplayBackup(): void {
    this.preReplayShopRngState = null;
    this.preReplayLockedShopSlots = null;
    this.preReplayShopCheckpoints = null;
    this.preReplayShopConfig = undefined;
    this.preReplayNight = null;
    this.preReplayTick = null;
  }

  private startReplay(
    recording: ReplayRecording,
    expectedHash: number | null,
  ): boolean {
    this.flushPendingMetaSave();
    if (recording.totalTicks <= 0) return false;

    if (expectedHash !== null) {
      const preSnap = this.sim.getSnapshot();
      this.preReplayNight = preSnap.night;
      this.preReplayTick = preSnap.tick;
      this.preReplayShopRngState = this.shopRng.getState();
      this.preReplayLockedShopSlots = cloneShopSlots(this.lockedShopSlots);
      this.preReplayShopCheckpoints = cloneShopCheckpoints(
        this.nightStartShopCheckpoints,
      );
      this.preReplayShopConfig = cloneShopConfig(this.activeShopConfig);
    } else {
      this.clearPreReplayBackup();
    }

    this.closeAuxModals();
    this.closeWalkerSelect();
    this.closeRunResult();
    this.closeNightMarket();
    this.markViewportRectsDirty();
    this.resetRunTelemetry();
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    this.currentSeed = recording.seed;
    this.shopRng = new SeededRng(`${recording.seed}-shop`);
    this.lockedShopSlots = [];
    this.nightStartShopCheckpoints = [];
    this.replayPlayer = new ReplayPlayer(recording);
    this.expectedReplayHash = expectedHash;
    this.replayStatus = '';

    const initialSetup = this.replayPlayer.getInitialSetup();
    const replayMapId = normalizeArenaMapId(initialSetup?.arenaMapId);
    const currentSimMapId = normalizeArenaMapId(this.sim.arena.id);
    if (
      recording.walkerId !== this.currentWalkerId ||
      replayMapId !== currentSimMapId ||
      expectedHash === null
    ) {
      this.currentWalkerId = recording.walkerId;
      this.currentArenaMapId = replayMapId;
      if (expectedHash === null) {
        this.currentLampRank = 1;
        this.isDailyChallengeRun = false;
        this.dailyDateKey = null;
        this.activeShopConfig = this.buildCurrentRunShopConfig();
        this.isDebugOverrideRun =
          initialSetup !== undefined &&
          ((initialSetup.night !== undefined && initialSetup.night !== 1) ||
            initialSetup.startingWeapons !== undefined ||
            initialSetup.startingWicks !== undefined ||
            initialSetup.startingStats !== undefined);
      }
      const walkerDef =
        WALKERS_BY_ID[recording.walkerId] ?? WALKERS_BY_ID.lantern_bearer;
      const defaultStats = applyStatModifiers(BASE_PLAYER_STATS, [
        walkerDef.statModifiers,
      ]);
      const startingStats = initialSetup?.startingStats
        ? expectedHash === null
          ? initialSetup.startingStats
          : { ...defaultStats, ...initialSetup.startingStats }
        : expectedHash === null
          ? undefined
          : defaultStats;
      this.sim = new CombatSim({
        seed: recording.seed,
        walkerId: recording.walkerId,
        ...(initialSetup?.arenaMapId !== undefined
          ? { arenaMapId: initialSetup.arenaMapId }
          : {}),
        ...(startingStats ? { startingStats } : {}),
        ...(initialSetup?.night !== undefined ? { night: initialSetup.night } : {}),
        ...(initialSetup?.startingWeapons
          ? { startingWeapons: initialSetup.startingWeapons }
          : {}),
        ...(initialSetup?.startingWicks
          ? { startingWicks: initialSetup.startingWicks }
          : {}),
        ...(initialSetup?.startingDeck
          ? { startingDeck: initialSetup.startingDeck }
          : {}),
        ...(initialSetup?.night1OpeningCardIds
          ? { night1OpeningCardIds: initialSetup.night1OpeningCardIds }
          : {}),
        ...(initialSetup?.pauseAutoDrawInitially
          ? { pauseAutoDrawInitially: true }
          : {}),
        ...(initialSetup?.startingInk !== undefined
          ? { startingInk: initialSetup.startingInk }
          : {}),
        ...(initialSetup?.extraStatModifiers
          ? { extraStatModifiers: initialSetup.extraStatModifiers }
          : {}),
        ...(initialSetup?.runModifiers
          ? { runModifiers: initialSetup.runModifiers }
          : {}),
      });
      this.isNight1TutorialDeckRun = Boolean(
        initialSetup?.night1OpeningCardIds &&
          initialSetup.night1OpeningCardIds.length > 0,
      );
    } else {
      this.sim.reset(recording.seed);
    }
    this.arenaRenderer.setArena(this.sim.arena);
    this.night1TutorialPairCast = false;
    this.night1TutorialStraightCast = false;
    this.night1TutorialGuidanceDismissed = false;
    this.clock.reset();
    if (
      this.sim.isAutoDrawPaused() &&
      this.replayPlayer.shouldResumeAutoDrawAtTick(0)
    ) {
      this.sim.setAutoDrawPaused(false);
    }
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.resetHandDockOcclusion();
    this.phaseLockoutTimer = 0;
    this.shopOpenDelayTimer = 0;

    const snap = this.sim.getSnapshot();
    if (expectedHash === null) {
      this.recordNightStartShopCheckpoint(snap.night);
    }
    this.lastObservedPhase = snap.phase;
    this.arenaRenderer.resetTransientVfx(snap.player.x, snap.player.y);
    this.bgmBossDefeatedNight = null;
    this.audio.resetTransient();
    this.resetLowHpWarningTrackers();
    this.arenaRenderer.setReplayMode(true, 0, recording.totalTicks);
    this.drainAndDispatchEvents();
    this.syncOnboarding(snap, 0);
    this.syncCombatOverlay(snap);
    return true;
  }

  private finishReplay(player: ReplayPlayer): void {
    const actualHash = this.sim.getStateHash();
    const recording = player.getRecording();
    const snap = this.sim.getSnapshot();
    const wasExternalReplay = this.expectedReplayHash === null;

    if (this.expectedReplayHash !== null) {
      const matched = actualHash === this.expectedReplayHash;
      this.replayStatus = matched ? 'HASH MATCH' : 'HASH MISMATCH';
      if (matched) {
        console.info(
          `[Inkwick Replay] Determinism verified (${snap.tick} ticks, hash=${formatHex32(actualHash)})`,
        );
      } else {
        console.warn(
          `[Inkwick Replay] Determinism MISMATCH! expected=${formatHex32(this.expectedReplayHash)} actual=${formatHex32(actualHash)}`,
        );
      }
    } else {
      this.replayStatus = `DONE ${formatHex32(actualHash)}`;
      console.info(
        `[Inkwick Replay] Playback complete (${snap.tick} ticks, hash=${formatHex32(actualHash)})`,
      );
    }

    this.replayPlayer = null;
    this.expectedReplayHash = null;
    if (
      snap.phase === 'defeat' ||
      snap.phase === 'victory' ||
      wasExternalReplay
    ) {
      this.runMetaFinalized = true;
    }

    const preservedEntries = recording.entries.filter((e) => e.tick <= snap.tick);
    const preservedNextNights = recording.nextNightTicks?.filter(
      (t) => t <= snap.tick,
    );
    const preservedShopTransitions = recording.shopTransitions?.filter(
      (tr) => tr.tick <= snap.tick,
    );
    const preservedAutoDrawResumeTick =
      recording.autoDrawResumeTick !== undefined &&
      recording.autoDrawResumeTick <= snap.tick
        ? recording.autoDrawResumeTick
        : undefined;
    this.recorder = ReplayRecorder.fromRecording({
      ...recording,
      totalTicks: snap.tick,
      entries: preservedEntries,
      ...(preservedNextNights && preservedNextNights.length > 0
        ? { nextNightTicks: preservedNextNights }
        : { nextNightTicks: undefined }),
      ...(preservedShopTransitions && preservedShopTransitions.length > 0
        ? { shopTransitions: preservedShopTransitions }
        : { shopTransitions: undefined }),
      autoDrawResumeTick: preservedAutoDrawResumeTick,
    });
    this.arenaRenderer.setReplayMode(false);
    if (wasExternalReplay) {
      this.onboardingGuide.resetForNewRun(false);
      this.firstEncounterCuesEnabledForRun = false;
      this.resetRunFirstEncounterCues();
      this.resetOnboardingNightTrackers(snap);
      this.nightStartShopCheckpoints = [];
      this.recordNightStartShopCheckpoint(snap.night);
      this.activeShopConfig = this.buildCurrentRunShopConfig();
    } else {
      if (this.preReplayShopRngState !== null) {
        this.shopRng.setState(this.preReplayShopRngState);
      }
      if (this.preReplayLockedShopSlots !== null) {
        this.lockedShopSlots = cloneShopSlots(this.preReplayLockedShopSlots);
      }
      if (this.preReplayShopCheckpoints !== null) {
        this.nightStartShopCheckpoints = cloneShopCheckpoints(
          this.preReplayShopCheckpoints,
        );
      }
      if (this.preReplayShopConfig !== undefined) {
        this.activeShopConfig = cloneShopConfig(this.preReplayShopConfig);
      }
      this.onboardingLastPlayerX = snap.player.x;
      this.onboardingLastPlayerY = snap.player.y;
    }
    this.clearPreReplayBackup();
    this.markViewportRectsDirty();

    this.lastObservedPhase = snap.phase;
    if (snap.phase !== 'combat') {
      this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
    }
  }

  private cancelReplayToLive(resetRun: boolean): void {
    const player = this.replayPlayer;
    const wasExternalReplay = this.expectedReplayHash === null;
    const preNight = this.preReplayNight;
    const preTick = this.preReplayTick;
    const preRngState = this.preReplayShopRngState;
    const preLockedSlots = this.preReplayLockedShopSlots;
    const preCheckpoints = this.preReplayShopCheckpoints;
    const preShopConfig = this.preReplayShopConfig;
    this.clearPreReplayBackup();
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.shopOpenDelayTimer = 0;
    this.arenaRenderer.setReplayMode(false);

    if (resetRun) {
      this.replayStatus = '';
      const lockedForeignWalker =
        wasExternalReplay && !this.isWalkerUnlocked(this.currentWalkerId);
      const willOpenWalkerSelect = lockedForeignWalker && this.uiRoot !== null;
      this.resetLiveRun(willOpenWalkerSelect);
      if (willOpenWalkerSelect) {
        this.openWalkerSelect();
      }
      return;
    }

    const liveSnap = this.sim.getSnapshot();
    if (wasExternalReplay) {
      this.runMetaFinalized = true;
      this.onboardingGuide.resetForNewRun(false);
      this.firstEncounterCuesEnabledForRun = false;
      this.resetRunFirstEncounterCues();
      this.nightStartShopCheckpoints = [];
      this.recordNightStartShopCheckpoint(liveSnap.night);
      this.activeShopConfig = this.buildCurrentRunShopConfig();
    } else {
      const resolvedShop = resolveReplayCancelShopState({
        liveNight: liveSnap.night,
        preReplayNight: preNight,
        preReplayRngState: preRngState,
        preReplayLockedSlots: preLockedSlots,
        checkpoints: preCheckpoints ?? [],
        fallbackInitialRngState: new SeededRng(
          `${this.currentSeed}-shop`,
        ).getState(),
      });
      if (resolvedShop.rngState !== null) {
        this.shopRng.setState(resolvedShop.rngState);
      }
      this.lockedShopSlots = resolvedShop.lockedSlots;
      this.nightStartShopCheckpoints = resolvedShop.checkpoints;
      if (preShopConfig !== undefined) {
        this.activeShopConfig = cloneShopConfig(preShopConfig);
      }
    }

    if (player) {
      const curTick = liveSnap.tick;
      const src = player.getRecording();
      const preservedNextNights = src.nextNightTicks?.filter(
        (t) => t <= curTick,
      );
      const preservedShopTransitions = src.shopTransitions?.filter(
        (tr) => tr.tick <= curTick,
      );
      const preservedAutoDrawResumeTick =
        src.autoDrawResumeTick !== undefined && src.autoDrawResumeTick <= curTick
          ? src.autoDrawResumeTick
          : undefined;
      this.recorder = ReplayRecorder.fromRecording({
        ...src,
        totalTicks: curTick,
        entries: src.entries.filter((e) => e.tick <= curTick),
        ...(preservedNextNights && preservedNextNights.length > 0
          ? { nextNightTicks: preservedNextNights }
          : { nextNightTicks: undefined }),
        ...(preservedShopTransitions && preservedShopTransitions.length > 0
          ? { shopTransitions: preservedShopTransitions }
          : { shopTransitions: undefined }),
        autoDrawResumeTick: preservedAutoDrawResumeTick,
      });
    }

    const onboardingReset = shouldResetOnboardingOnReplayCancel({
      wasExternalReplay,
      liveNight: liveSnap.night,
      liveTick: liveSnap.tick,
      preReplayNight: preNight,
      preReplayTick: preTick,
      onboardingActive: this.onboardingGuide.isActive(),
      liveAutoDrawPaused: this.sim.isAutoDrawPaused(),
    });
    if (onboardingReset.resetTrackers) {
      this.resetOnboardingNightTrackers(liveSnap);
    } else {
      this.onboardingLastPlayerX = liveSnap.player.x;
      this.onboardingLastPlayerY = liveSnap.player.y;
    }
    if (!wasExternalReplay && onboardingReset.resetGuide) {
      this.onboardingGuide.resetForNewRun(
        this.resolveCurrentRunOnboardingEnabled(),
      );
      this.firstEncounterCuesEnabledForRun = this.onboardingGuide.isActive();
      this.resetRunFirstEncounterCues();
    }

    this.replayStatus = 'LIVE RESUMED';
    this.dockRevealSettleTimer = 0;
    this.clearPendingInputs();
    this.markViewportRectsDirty();
    this.syncOnboarding(liveSnap, 0);
    this.syncCombatOverlay(liveSnap);
  }

  private resetLiveRun(suppressNightStartAudio = false): void {
    this.flushPendingMetaSave();
    this.closeNightMarket();
    this.closeRunResult();
    this.closeWalkerSelect();
    this.runMetaFinalized = false;
    this.shopRng = new SeededRng(`${this.currentSeed}-shop`);
    this.lockedShopSlots = [];
    this.nightStartShopCheckpoints = [];
    this.clearPreReplayBackup();
    this.markViewportRectsDirty();
    this.resetRunTelemetry();
    let resetInitialSetup: ReplayInitialSetup | undefined;
    if (
      !this.isDailyChallengeRun &&
      !this.isWalkerUnlocked(this.currentWalkerId)
    ) {
      this.currentWalkerId = 'lantern_bearer';
      this.currentLampRank = 1;
      this.isDebugOverrideRun = false;
      this.isNight1TutorialDeckRun = false;
      const walkerDef = WALKERS_BY_ID.lantern_bearer;
      const startingStats = applyStatModifiers(BASE_PLAYER_STATS, [
        walkerDef.statModifiers,
      ]);
      const pauseAutoDrawInitially = resolveInitialAutoDrawPause(
        1,
        this.resolveRunOnboardingEnabled(false, 1),
      );
      resetInitialSetup = {
        startingStats,
        ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
          ? { arenaMapId: this.currentArenaMapId }
          : {}),
        ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
      };
      this.sim = new CombatSim({
        seed: this.currentSeed,
        walkerId: this.currentWalkerId,
        ...(this.currentArenaMapId !== DEFAULT_ARENA_MAP_ID
          ? { arenaMapId: this.currentArenaMapId }
          : {}),
        startingStats,
        ...(pauseAutoDrawInitially ? { pauseAutoDrawInitially: true } : {}),
      });
    } else {
      this.sim.reset(this.currentSeed);
    }
    this.arenaRenderer.setArena(this.sim.arena);
    this.night1TutorialPairCast = false;
    this.night1TutorialStraightCast = false;
    this.night1TutorialGuidanceDismissed = false;
    this.activeShopConfig = this.buildCurrentRunShopConfig();
    this.clock.reset();
    this.recorder.reset(
      this.currentSeed,
      this.currentWalkerId,
      resetInitialSetup,
    );
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.clearOverlayHandSelectionSilently();
    this.overlaySelectedCount = 0;
    this.dockRevealSettleTimer = 0;
    this.combatOverlay?.scoreAnim.clear();
    this.closeBuildDrawerSilently();
    this.resetHandDockOcclusion();
    this.applyBuildPausePillTop(null);
    this.cachedWickRect = null;
    this.wickRectDirty = true;
    this.resetLowHpWarningTrackers();
    this.phaseLockoutTimer = 0;
    this.shopOpenDelayTimer = 0;
    this.replayStatus = '';
    const nextSnap = this.sim.getSnapshot();
    this.recordNightStartShopCheckpoint(nextSnap.night);
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.setReplayMode(false);
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.bgmBossDefeatedNight = null;
    this.audio.resetTransient();
    this.drainAndDispatchEvents();
    this.onboardingGuide.resetForNewRun(
      this.resolveCurrentRunOnboardingEnabled(),
    );
    this.firstEncounterCuesEnabledForRun = this.onboardingGuide.isActive();
    this.resetRunFirstEncounterCues();
    this.resetOnboardingNightTrackers(nextSnap);
    this.syncOnboarding(nextSnap, 0);
    this.syncCombatOverlay(nextSnap);
    if (
      !suppressNightStartAudio &&
      !this.replayPlayer &&
      !this.hasOpenModal() &&
      nextSnap.phase === 'combat'
    ) {
      this.audio?.playNightStart(
        nextSnap.night,
        nextSnap.night === 7 || nextSnap.night === 14 || nextSnap.night === 20,
      );
    }
  }

  // --- Input Wiring, Events & Debug Hooks ---

  private setupInput(): void {
    this.input.mouse?.disableContextMenu();

    const kb = this.input.keyboard;
    if (kb) {
      const KeyCodes = Phaser.Input.Keyboard.KeyCodes;
      kb.addCapture([
        KeyCodes.SPACE,
        KeyCodes.UP,
        KeyCodes.DOWN,
        KeyCodes.LEFT,
        KeyCodes.RIGHT,
        KeyCodes.F3,
        KeyCodes.F9,
      ]);

      // Continuous directional movement keys only; discrete presses use event-driven keydown
      this.moveKeys = {
        w: kb.addKey(KeyCodes.W, false),
        a: kb.addKey(KeyCodes.A, false),
        s: kb.addKey(KeyCodes.S, false),
        d: kb.addKey(KeyCodes.D, false),
        up: kb.addKey(KeyCodes.UP, true),
        down: kb.addKey(KeyCodes.DOWN, true),
        left: kb.addKey(KeyCodes.LEFT, true),
        right: kb.addKey(KeyCodes.RIGHT, true),
      };

      kb.on('keydown', this.handleKeyDown);
    }

    this.input.on('pointerdown', this.handlePointerDown);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.handleWindowPointerDown, {
        passive: true,
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      this.audio.setBgmTabHidden(document.visibilityState === 'hidden');
    }
  }

  private readMoveAxes(): { x: number; y: number } {
    if (!this.moveKeys) return { x: 0, y: 0 };

    const left = this.moveKeys.a.isDown || this.moveKeys.left.isDown;
    const right = this.moveKeys.d.isDown || this.moveKeys.right.isDown;
    const up = this.moveKeys.w.isDown || this.moveKeys.up.isDown;
    const down = this.moveKeys.s.isDown || this.moveKeys.down.isDown;

    return {
      x: (right ? 1 : 0) - (left ? 1 : 0),
      y: (down ? 1 : 0) - (up ? 1 : 0),
    };
  }

  private drainAndDispatchEvents(): ReturnType<CombatSim['getSnapshot']> {
    const events = this.sim.events.drain();
    const snap = this.sim.getSnapshot();
    const prevHp = this.lastObservedPlayerHp;
    const sameRunProgression =
      this.lastObservedTick >= 0 &&
      snap.tick > this.lastObservedTick &&
      snap.phase === 'combat';
    this.lastObservedPlayerHp = snap.player.hp;
    this.lastObservedTick = snap.tick;

    if (events.length > 0) {
      this.arenaRenderer.onSimEvents(events, snap.boss);
      const tierCache = this.audioWeaponTiersCache;
      tierCache.brush_edge = 1;
      tierCache.talisman_dart = 1;
      tierCache.lantern_flame = 1;
      tierCache.bronze_bell = 1;
      tierCache.paper_umbrella = 1;
      tierCache.ink_bolt = 1;
      tierCache.incense_burner = 1;
      tierCache.abacus_bead = 1;
      const equippedWeapons = snap.player.weapons;
      for (let i = 0; i < equippedWeapons.length; i++) {
        const w = equippedWeapons[i];
        if (w.tier > tierCache[w.id]) {
          tierCache[w.id] = w.tier;
        }
      }
      this.audio.handleEvents(events, tierCache, snap.boss, snap.player.walkerId);
    }

    this.audio.handleBossState(snap.boss, snap.phase);
    this.audio.handleShockwaves(snap.shockwaves, snap.arena, snap.player);
    this.audio.handleFormation(snap.formationNodes, snap.formationDetonations);
    this.audio.handleEarlyEnemiesAndTerrain(
      snap.enemies,
      snap.player,
      snap.arena,
      snap.phase,
    );
    this.audio.handleEliteAffixFeedback(
      events,
      snap.enemies,
      snap.phase,
      snap.player,
    );
    this.audio.handleBulletGraze(snap.projectiles, snap.player, snap.phase);
    this.audio.handleDawnCountdown(
      snap.nightTimeRemaining,
      snap.phase,
      Boolean(snap.boss && snap.boss.hp > 0),
    );
    this.audio.handleElementalStatusFeedback(snap.enemies, snap.phase);
    this.audio.handleMidLateEnemyTells(
      events,
      snap.enemies,
      snap.phase,
      snap.night,
      snap.player,
    );
    this.syncLowHpAudioWarning(snap);
    if (events.length === 0) return snap;

    const bossInTransition = (snap.boss?.phaseTransitionTimer ?? 0) > 0;
    let batchOnboardingBurnout = false;
    let batchOnboardingBurnoutInkSeal = false;
    let batchOnboardingFusion: FusionType | null = null;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'boss_phase_changed':
          // Smoothly fade out center score bar (200ms CSS opacity transition) so Boss phase choreography & arena sightlines stay unobstructed
          this.combatOverlay?.scoreAnim.clear();
          break;
        case 'player_dashed':
          if (!this.replayPlayer) {
            this.onboardingDashedCount += 1;
          }
          break;
        case 'card_drawn':
          this.runCardsDrawn += 1;
          break;
        case 'card_burned_out':
          this.runCardsBurnedOut += 1;
          batchOnboardingBurnout = true;
          if (ev.card?.seal === 'ink_seal') {
            batchOnboardingBurnoutInkSeal = true;
          }
          break;
        case 'damage_dealt':
          if (ev.crit) this.runCritsTriggered += 1;
          break;
        case 'enemy_killed':
          if (
            ev.kind === 'paper_judge' ||
            ev.kind === 'thousand_lantern_pavilion' ||
            ev.kind === 'ink_sea_lord'
          ) {
            this.bgmBossDefeatedNight = snap.night;
            if (!this.runBossDefeatedNights.includes(snap.night)) {
              this.runBossDefeatedNights.push(snap.night);
            }
          }
          break;
        case 'night_cleared': {
          const distinctSects = new Set<string>();
          for (let wi = 0; wi < snap.wicks.length; wi++) {
            const w = snap.wicks[wi];
            distinctSects.add(w.sect);
            const sec = w.secondarySect ?? WICKS_BY_ID[w.id]?.secondarySect;
            if (sec) {
              distinctSects.add(sec);
            }
          }
          if (distinctSects.size > this.runMaxDistinctSectsOnNightWin) {
            this.runMaxDistinctSectsOnNightWin = distinctSects.size;
          }
          break;
        }
        case 'spell_cast': {
          const b = ev.breakdown;
          if (!this.replayPlayer) {
            this.onboardingLastCastHandType = b.handType;
          }
          if (this.isNight1TutorialDeckRun && snap.night === 1) {
            if (isNight1TutorialPairSatisfied(b.handType)) {
              this.night1TutorialPairCast = true;
            }
            if (isNight1TutorialStraightSatisfied(b.handType)) {
              this.night1TutorialStraightCast = true;
            }
          }
          if (b.finalScore > this.runHighestSingleScore) {
            this.runHighestSingleScore = b.finalScore;
          }
          if (b.primaryElement === 'ember') {
            this.runEmberPrimaryCasts += 1;
          }
          if (b.fusionType !== null) {
            this.runFusionsTriggered += 1;
            if (batchOnboardingFusion === null && isValidFusionType(b.fusionType)) {
              batchOnboardingFusion = b.fusionType;
            }
          }
          if (b.handType === 'straight' || b.handType === 'straight_flush') {
            this.runStraightCasts += 1;
          }
          const chains = this.sim.getRecentThunderChains();
          if (chains > this.runMaxThunderChain) {
            this.runMaxThunderChain = chains;
          }
          for (let ei = 0; ei < snap.enemies.length; ei++) {
            const e = snap.enemies[ei];
            if (e.hp > 0 && e.frozenTimer > 0) {
              this.runFrozenEnemyIds.add(e.id);
            }
          }
          if (this.combatOverlay) {
            const playerPt = this.getPlayerScreenPoint(snap.player);
            const feel = resolveCastImpactFeel(b);
            const isDryHighCard = feel.handTier === 0 && feel.synergyLevel === 0;
            if (bossInTransition) {
              // Suppress center score bar during Boss phase transitions while preserving crisp overhead score number & audio burst
              this.combatOverlay.scoreAnim.clear();
              this.combatOverlay.scoreAnim.playFloatingFinalScore(
                b.finalScore,
                playerPt,
              );
              const transitionFusion = isValidFusionType(b.fusionType)
                ? b.fusionType
                : undefined;
              this.audio.playScoreBurst(
                b.finalScore,
                transitionFusion !== undefined,
                {
                  handType: b.handType,
                  primaryElement: b.primaryElement,
                  fusionType: transitionFusion,
                  synergyLevel: feel.synergyLevel,
                  keystone: feel.keystone,
                },
              );
            } else {
              this.combatOverlay.playScoreBreakdown(b, {
                anchor: playerPt,
                floatingAnchor: playerPt,
                placement: 'above-hand',
                callbacks: {
                  onStepTick: (frame, idx) => {
                    const stepPitch =
                      typeof frame?.pitchStep === 'number' &&
                      Number.isFinite(frame.pitchStep)
                        ? frame.pitchStep
                        : idx;
                    const srcType = frame?.step?.sourceType;
                    const rawXMult = frame?.step?.xMult;
                    this.audio.playScoreStep(stepPitch, {
                      muted: isDryHighCard,
                      isWickOrSect:
                        srcType === 'wick' ||
                        srcType === 'sect' ||
                        srcType === 'fusion',
                      isXMult:
                        typeof rawXMult === 'number' &&
                        Number.isFinite(rawXMult) &&
                        rawXMult > 1.001,
                    });
                  },
                  onFinalBurst: (breakdown) => {
                    const burstFeel =
                      breakdown === b ? feel : resolveCastImpactFeel(breakdown);
                    const burstFusion = isValidFusionType(breakdown.fusionType)
                      ? breakdown.fusionType
                      : undefined;
                    this.audio.playScoreBurst(
                      breakdown.finalScore,
                      burstFusion !== undefined,
                      {
                        handType: breakdown.handType,
                        primaryElement: breakdown.primaryElement,
                        fusionType: burstFusion,
                        synergyLevel: burstFeel.synergyLevel,
                        keystone: burstFeel.keystone,
                      },
                    );
                  },
                },
              });
            }
          }
          break;
        }
        default:
          break;
      }
    }

    if (
      this.firstEncounterCuesEnabledForRun &&
      !this.replayPlayer &&
      !this.hasOpenModal() &&
      snap.phase === 'combat' &&
      snap.night >= 1 &&
      snap.night <= 3
    ) {
      if (batchOnboardingBurnout) {
        this.arenaRenderer.showCardBurnoutDiscoveryCue(
          snap.player.x,
          snap.player.y,
          batchOnboardingBurnoutInkSeal,
        );
      }
      if (batchOnboardingFusion !== null) {
        this.arenaRenderer.showFirstFusionDiscoveryCue(
          snap.player.x,
          snap.player.y,
          batchOnboardingFusion,
        );
      }
    }

    if (sameRunProgression) {
      const spellHeal = computeObservedSpellLifestealHeal(
        events,
        prevHp,
        snap.player.hp,
        snap.player.maxHp,
      );
      if (spellHeal >= 1) {
        this.arenaRenderer.showPlayerHeal(
          snap.player.x,
          snap.player.y,
          spellHeal,
        );
        this.audio.playSpellHeal();
      }
    }
    return snap;
  }

  private updateDebugPanel(
    snap: ReturnType<CombatSim['getSnapshot']>,
    dt: number,
  ): void {
    if (!this.debugOverlay.isVisible()) return;
    this.debugOverlay.update(dt, () => ({
      fps: Math.round(this.game.loop.actualFps),
      tick: snap.tick,
      phase: snap.phase,
      night: snap.night,
      seed: this.currentSeed,
      enemies: snap.enemies.length,
      projectiles: snap.projectiles.length,
      drops: snap.drops.length,
      stateHash: this.sim.getStateHash(),
      mode: this.replayPlayer ? 'REPLAY' : 'LIVE',
      replayTotalTicks: this.replayPlayer
        ? this.replayPlayer.getTotalTicks()
        : this.recorder.getTotalTicks(),
      replayStatus: this.replayStatus || undefined,
    }));
  }

  private registerWindowHooks(): void {
    const baseWin =
      typeof globalThis.window !== 'undefined'
        ? globalThis.window
        : this.resolveOverlayWindow();
    if (!baseWin) return;
    const win = baseWin as InkwickDebugWindow;
    if (
      typeof win.addEventListener === 'function' &&
      this.pageHideListenerWin !== win
    ) {
      if (
        this.pageHideListenerWin &&
        typeof this.pageHideListenerWin.removeEventListener === 'function'
      ) {
        this.pageHideListenerWin.removeEventListener(
          'pagehide',
          this.handleWindowPageHide,
        );
      }
      win.addEventListener('pagehide', this.handleWindowPageHide);
      this.pageHideListenerWin = win;
    }

    win.__INKWICK_DEBUG__ = (): InkwickDebugSnapshot => {
      const snap = this.sim.getSnapshot();
      const selectedCount = this.combatOverlay
        ? this.combatOverlay.hand.getSelectedHandIndices().length
        : this.resolveSelectedIndices(snap.cards.hand).length;
      const onboardingView = this.onboardingGuide.getViewState();
      return {
        tick: snap.tick,
        phase: snap.phase,
        night: snap.night,
        timeRemaining: Number(snap.nightTimeRemaining.toFixed(3)),
        hp: snap.player.hp,
        maxHp: snap.player.maxHp,
        playerX: Number(snap.player.x.toFixed(2)),
        playerY: Number(snap.player.y.toFixed(2)),
        dashCharges: snap.player.dashCharges,
        enemyCount: snap.enemies.length,
        projectileCount: snap.projectiles.length,
        dropCount: snap.drops.length,
        kills: snap.killsThisRun,
        inkDrops: snap.inkDrops,
        handSize: snap.cards.hand.length,
        selectedCount,
        castCooldown: Number(snap.cards.castCooldownRemaining.toFixed(3)),
        castsCount: snap.cards.castsThisRun,
        activeSlashCount: snap.slashes.length,
        activeSpellCount: snap.spellEffects.length,
        wickCount: snap.wicks.length,
        shopOpen: this.shopUI !== null,
        walkerSelectOpen: this.walkerSelectUI !== null,
        runResultOpen: this.runResultUI !== null,
        settingsOpen: this.isSettingsModalOpen(),
        codexOpen: this.isCodexModalOpen(),
        handThreatOccluded: this.handThreatOccluded,
        onboardingActive: onboardingView.active,
        onboardingStage: onboardingView.stage,
        onboardingVisible: onboardingView.visible,
        onboardingHandHidden: this.onboardingHandHidden,
        night1Lantern: snap.night1Lantern,
        night1LanternsLit: snap.night1LanternsLit,
        inkWellspring: snap.inkWellspring,
        inkWellspringsLit: snap.inkWellspringsLit,
        midgameDualLanterns: snap.midgameDualLanterns ?? null,
        graphicsQuality: this.arenaRenderer.getGraphicsQuality(),
        reduceScreenMotion: this.arenaRenderer.getReduceScreenMotion(),
        fps: Math.round(this.game.loop.actualFps),
        muted: this.audio.isMuted(),
        arenaMapId: this.sim.arena.id ?? DEFAULT_ARENA_MAP_ID,
        bgmMood: this.audio.getBgmState().mood,
        bgmPlaying: this.audio.getBgmState().playing,
        stateHash: this.sim.getStateHash(),
      };
    };

    const getSettingsSnapshot = (): InkwickSettingsSnapshot => ({
      ...this.metaSave.settings,
      graphicsQuality: this.arenaRenderer.getGraphicsQuality(),
      reduceScreenMotion: this.arenaRenderer.getReduceScreenMotion(),
    });

    win.__INKWICK_SETTINGS__ = {
      get: getSettingsSnapshot,
      apply: (patch, persist = false) => {
        this.applyMetaSettings(patch, persist);
        return getSettingsSnapshot();
      },
      open: () => this.openSettingsModal(),
      close: () => this.closeSettingsModal(),
    };

    win.__INKWICK_REPLAY__ = {
      getRecording: () => this.recorder.snapshot(),
      exportJson: () => serializeReplay(this.recorder.snapshot()),
      replayJson: (json: string) => {
        const rec = parseReplay(json);
        const started = this.startReplay(rec, null);
        if (started) {
          this.recorder = ReplayRecorder.fromRecording(rec);
        }
        return started;
      },
      replayCurrent: () => this.replayCurrentRecording(),
      isReplaying: () => this.replayPlayer !== null,
    };
  }

  private cleanup(): void {
    this.flushPendingMetaSave();
    if (this.cleanedUp) return;
    this.cleanedUp = true;

    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.cleanup, this);
    const kb = this.input.keyboard;
    if (kb) {
      kb.off('keydown', this.handleKeyDown);
      const KeyCodes = Phaser.Input.Keyboard.KeyCodes;
      kb.removeCapture([
        KeyCodes.SPACE,
        KeyCodes.UP,
        KeyCodes.DOWN,
        KeyCodes.LEFT,
        KeyCodes.RIGHT,
        KeyCodes.F3,
        KeyCodes.F9,
      ]);
      if (this.moveKeys) {
        const keys = Object.values(this.moveKeys) as Phaser.Input.Keyboard.Key[];
        for (let i = 0; i < keys.length; i++) {
          kb.removeKey(keys[i], true);
        }
      }
      kb.enableGlobalCapture();
    }
    this.input.off('pointerdown', this.handlePointerDown);
    this.scale?.off('resize', this.handleViewportResize, this);
    this.moveKeys = null;
    this.runFrozenEnemyIds.clear();

    this.unregisterHiddenCombatInputGate();
    if (
      this.pageHideListenerWin &&
      typeof this.pageHideListenerWin.removeEventListener === 'function'
    ) {
      this.pageHideListenerWin.removeEventListener(
        'pagehide',
        this.handleWindowPageHide,
      );
    }
    this.pageHideListenerWin = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleWindowPointerDown);
      window.removeEventListener('resize', this.handleViewportResize);
      const win = window as InkwickDebugWindow;
      delete win.__INKWICK_DEBUG__;
      delete win.__INKWICK_REPLAY__;
      delete win.__INKWICK_SETTINGS__;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.destroyAuxModals();
    this.closeWalkerSelect();
    this.closeRunResult();
    this.closeNightMarket();
    this.resetHandDockOcclusion();
    this.onboardingSlipUI?.destroy();
    this.onboardingSlipUI = null;
    this.buildPausePillEl?.remove();
    this.buildPausePillEl = null;
    this.buildPausePillVisible = null;
    this.removeWalkerWelcomeStrip();
    this.combatLayerEl?.classList.remove(COMBAT_HUD_HIDDEN_CLASS);
    this.combatLayerEl = null;
    this.combatLayerHidden = null;
    this.onboardingHandHidden = false;
    this.onboardingWickBarHidden = false;
    this.onboardingLastLanternActive = false;
    this.onboardingLastLanternInCastRange = false;
    this.lastWellspringActive = false;
    this.lastWellspringInCastRange = false;
    this.lastDualLanternActive = false;
    this.lastDualBreakerInCastRange = false;
    this.firstEncounterCuesEnabledForRun = false;
    this.firstEncounterCueCooldownSec = 0;
    this.firstEncounterCueLastTick = -1;
    this.shownN8ReflectCueThisRun = false;
    this.shownN8LanternCounterCueThisRun = false;
    this.onboardingN2ShopWicksReordered = false;
    this.suppressBuildDrawerSync = false;
    this.suppressCardSelectAudio = false;
    this.shopOpenDelayTimer = 0;
    this.combatOverlay?.destroy();
    this.combatOverlay = null;
    this.handDockEl = null;
    this.wickZoneEl = null;
    this.shopBackdropEl = null;
    if (this.uiRoot) {
      this.uiRoot.classList.remove('iw-ui-scaled');
      this.uiRoot.style.left = '';
      this.uiRoot.style.top = '';
      this.uiRoot.style.transform = '';
      this.uiRoot.style.removeProperty('--iw-onboarding-top');
      this.uiRoot.style.removeProperty('--iw-pause-pill-top');
    }
    this.uiRoot = null;
    this.emptyDashFeedbackCooldown = 0;
    this.resetViewportRectCache();
    this.activeShopConfig = undefined;
    this.nightStartShopCheckpoints = [];
    this.clearPreReplayBackup();

    this.debugOverlay?.destroy();
    this.arenaRenderer?.destroy();
    this.audio?.destroy();
  }
}
