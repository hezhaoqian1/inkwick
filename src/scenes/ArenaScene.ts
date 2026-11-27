import Phaser from 'phaser';
import { SynthAudio } from '../audio';
import { WICKS_BY_ID } from '../data';
import { ArenaRenderer, DebugOverlay } from '../render';
import {
  MAX_CAST_CARDS,
  MAX_NIGHTS,
  MAX_WEAPON_SLOTS,
  MAX_WICK_SLOTS,
  type GamePhase,
  type InputFrame,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../sim/contracts';
import { CombatSim, WEAPON_DEFS } from '../sim/combat';
import {
  FixedStepClock,
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  serializeReplay,
  type ReplayRecording,
} from '../sim/core';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyIncinerateCard,
  buyShelfItem,
  canLeaveShop,
  openNightShop,
  pickCardFromPack,
  reorderWicks,
  rerollShop,
  sellWeapon,
  sellWickInShop,
  skipCardPack,
  toggleLockSlot,
  type ShopPlayerSnapshot,
  type ShopShelfItem,
  type ShopState,
} from '../sim/shop';
import { InkwickCombatOverlay, ShopUI } from '../ui';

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
  handThreatOccluded: boolean;
  fps: number;
  muted: boolean;
  stateHash: number;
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
const PHASE_LOCKOUT_SEC = 0.45;
const HAND_DOCK_OCCLUDE_HEIGHT_PX = 185;
const HAND_DOCK_OCCLUDE_HALF_WIDTH_PX = 410;
const HAND_DOCK_THREAT_PAD_PX = 18;

function readUrlParams(): {
  seed: string;
  debug: boolean;
  night?: number;
  startingWeapons: WeaponInstance[];
  startingWicks: WickState[];
} {
  if (typeof window === 'undefined' || !window.location) {
    return {
      seed: DEFAULT_SEED,
      debug: false,
      startingWeapons: [],
      startingWicks: [],
    };
  }
  try {
    const params = new URLSearchParams(window.location.search);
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
      ...(night !== undefined ? { night } : {}),
      startingWeapons,
      startingWicks,
    };
  } catch {
    return {
      seed: DEFAULT_SEED,
      debug: false,
      startingWeapons: [],
      startingWicks: [],
    };
  }
}

function formatHex32(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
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
  private handDockEl: HTMLElement | null = null;
  private handThreatOccluded = false;
  private lastAppliedHandDockOpacity = '';
  private shopUI: ShopUI | null = null;
  private shopState: ShopState | null = null;
  private shopPlayer: ShopPlayerSnapshot | null = null;
  private shopRng!: SeededRng;
  private lockedShopSlots: ShopShelfItem[] = [];

  private currentSeed = DEFAULT_SEED;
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
  private pendingShopAdvance = false;
  private pendingConfirm = false;
  private pendingReset = false;
  private pendingReplayToggle = false;

  /** Brief input lockout after leaving combat to prevent accidental banner dismissal. */
  private phaseLockoutTimer = 0;
  private lastObservedPhase: GamePhase = 'combat';
  private cleanedUp = false;

  private readonly handleWindowPointerDown = (): void => {
    this.audio.unlock();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.audio.unlock();
    if (event.repeat) return;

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

    if (code === 'F9') {
      event.preventDefault();
      this.pendingReplayToggle = true;
      return;
    }

    // While the DOM Night Market modal is open, ignore combat/banner hotkeys
    if (this.shopUI !== null) {
      return;
    }

    if (code === 'Space') {
      const phase = this.sim.getSnapshot().phase;
      if (phase === 'combat' && !this.replayPlayer) {
        this.pendingDash = true;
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

    if (this.replayPlayer || this.sim.getSnapshot().phase !== 'combat') {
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
    // When Cards Team's DOM HandUI / ShopUI is mounted, HandUI owns global right-click cast & card clicks
    if (this.combatOverlay !== null || this.shopUI !== null) {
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
    this.cleanedUp = false;
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.lockedShopSlots = [];
    this.phaseLockoutTimer = 0;
    this.lastObservedPhase = 'combat';
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.replayStatus = '';

    const { seed, debug, night, startingWeapons, startingWicks } = readUrlParams();
    this.currentSeed = seed;
    this.sim = new CombatSim({
      seed,
      ...(night !== undefined ? { night } : {}),
      ...(startingWeapons.length > 0 ? { startingWeapons } : {}),
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
    });
    this.clock = new FixedStepClock();
    this.recorder = new ReplayRecorder(seed, 'lantern_bearer');
    this.shopRng = new SeededRng(`${seed}-shop`);

    this.arenaRenderer = new ArenaRenderer(this, this.sim.arena);
    this.debugOverlay = new DebugOverlay(this, debug);
    this.audio = new SynthAudio();

    this.mountExternalUiOverlay();
    this.setupInput();
    this.registerWindowHooks();

    // Drain initial card_drawn / night_started events cleanly
    this.drainAndDispatchEvents();

    const initialSnap = this.sim.getSnapshot();
    this.arenaRenderer.render(initialSnap, 0, [], null);
    this.syncCombatOverlay(initialSnap);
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

    if (replayToggle) {
      if (this.replayPlayer) {
        this.cancelReplayToLive(false);
      } else {
        this.replayCurrentRecording();
      }
    } else if (resetPressed && this.replayPlayer) {
      this.cancelReplayToLive(true);
    }

    const currentSnapshot = this.sim.getSnapshot();
    if (
      this.lastObservedPhase === 'combat' &&
      currentSnapshot.phase !== 'combat'
    ) {
      this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
      this.pendingDash = false;
      this.pendingCast = false;
      this.selectedCardIds = [];
      this.pendingOverlayCastIds = [];
      this.combatOverlay?.hand.clearSelection();
      this.resetHandDockOcclusion();
    }
    this.lastObservedPhase = currentSnapshot.phase;

    if (this.replayPlayer) {
      this.updateReplayFrame(dt);
      return;
    }

    // Live Night Market / Shop phase
    if (currentSnapshot.phase === 'shop') {
      this.pendingDash = false;
      this.pendingCast = false;

      if (this.uiRoot !== null) {
        if (this.shopUI === null) {
          this.openNightMarket();
        }
      } else {
        // Fallback when running headless without #ui-root
        if (this.phaseLockoutTimer > 0) {
          this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
        } else if (confirmPressed || shopAdvancePressed) {
          this.advanceToNextNightDirect();
        }
      }
    } else if (
      currentSnapshot.phase === 'defeat' ||
      currentSnapshot.phase === 'victory'
    ) {
      if (this.shopUI !== null) {
        this.closeNightMarket();
      }
      this.pendingDash = false;
      this.pendingCast = false;
      if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (resetPressed || confirmPressed) {
        this.resetLiveRun();
      }
    } else {
      // Live combat phase
      if (this.shopUI !== null) {
        this.closeNightMarket();
      }

      const simDt = this.arenaRenderer.consumeHitstop(dt);
      if (simDt > 0) {
        const move = this.readMoveAxes();
        this.clock.advance(simDt, () => {
          const preSnap = this.sim.getSnapshot();
          if (preSnap.phase !== 'combat') {
            this.pendingDash = false;
            this.pendingCast = false;
            this.pendingOverlayCastIds = [];
            return;
          }

          let castIndices: number[] | undefined;
          if (this.pendingCast) {
            this.pendingCast = false;
            if (preSnap.cards.castCooldownRemaining <= 0) {
              const resolved =
                this.combatOverlay !== null
                  ? this.resolveCardIdsToIndices(
                      this.pendingOverlayCastIds,
                      preSnap.cards.hand,
                    )
                  : this.resolveSelectedIndices(preSnap.cards.hand);
              if (this.combatOverlay !== null) {
                this.pendingOverlayCastIds = [];
              }
              if (resolved.length > 0) {
                castIndices = resolved;
                if (this.combatOverlay === null) {
                  this.selectedCardIds = [];
                }
              }
            } else {
              this.pendingOverlayCastIds = [];
            }
          }

          const input: InputFrame = {
            moveX: move.x,
            moveY: move.y,
            dash: this.pendingDash,
            ...(castIndices ? { castIndices } : {}),
          };
          // Consume discrete actions on first fixed tick so multi-substep frames never double-fire
          this.pendingDash = false;
          this.recorder.record(preSnap.tick + 1, input);
          this.sim.step(input);
        });
        this.drainAndDispatchEvents();

        const afterPhase = this.sim.getSnapshot().phase;
        if (afterPhase !== 'combat') {
          this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
          this.pendingDash = false;
          this.pendingCast = false;
          this.selectedCardIds = [];
          this.pendingOverlayCastIds = [];
          this.combatOverlay?.hand.clearSelection();
          this.resetHandDockOcclusion();
          this.lastObservedPhase = afterPhase;
          if (afterPhase === 'shop' && this.uiRoot !== null && this.shopUI === null) {
            this.openNightMarket();
          }
        }
      }

      const visualDt = simDt > 0 ? dt : dt * 0.35;
      const snap = this.sim.getSnapshot();
      const selectedIndices =
        this.combatOverlay !== null
          ? []
          : this.resolveSelectedIndices(snap.cards.hand);
      const preview =
        selectedIndices.length > 0 ? this.sim.previewCast(selectedIndices) : null;
      this.arenaRenderer.render(snap, visualDt, selectedIndices, preview);
      this.syncCombatOverlay(snap);
      this.updateDebugPanel(snap, dt);
      return;
    }

    const snap = this.sim.getSnapshot();
    this.arenaRenderer.render(snap, dt, [], null);
    this.syncCombatOverlay(snap);
    this.updateDebugPanel(snap, dt);
  }

  // --- Cards Team #ui-root Combat Overlay & Night Market ---

  private mountExternalUiOverlay(): void {
    if (typeof document === 'undefined') return;
    const uiRoot = document.getElementById('ui-root');
    if (!uiRoot) return;

    this.uiRoot = uiRoot;
    const overlay = new InkwickCombatOverlay({
      showCornerHud: true,
      enableScoringSandbox: false,
      hand: {
        bindGlobalContextMenu: true,
        onCast: (indices) => this.handleOverlayCast(indices),
      },
    });
    overlay.mount(uiRoot);
    this.combatOverlay = overlay;
    this.resolveHandDockEl();

    // Single unified UI: hide ALL Phaser interim HUDs & switch score audio to visual-synced callbacks
    this.arenaRenderer.setCornerHudVisible(false);
    this.arenaRenderer.setHandHudVisible(false);
    this.arenaRenderer.setWickHudVisible(false);
    this.arenaRenderer.setExternalScoreAnimActive(true);
    this.arenaRenderer.setExternalShopActive(true);
    this.audio.setExternalScoreAudio(true);
  }

  private handleOverlayCast(indices: readonly number[]): void {
    this.audio.unlock();
    if (this.replayPlayer || this.shopUI !== null) return;
    const snap = this.sim.getSnapshot();
    if (snap.phase !== 'combat') return;
    if (snap.cards.castCooldownRemaining > 0) return;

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
    if (ids.length === 0) return;

    this.pendingOverlayCastIds = ids;
    this.pendingCast = true;
  }

  private syncCombatOverlay(snap: ReturnType<CombatSim['getSnapshot']>): void {
    if (!this.combatOverlay) return;
    const p = snap.player;
    const dashRefillProgress =
      p.dashRechargeTime > 0
        ? Math.max(0, Math.min(1, p.dashRechargeTimer / p.dashRechargeTime))
        : 0;
    const missingHpPct =
      p.maxHp > 0 ? Math.max(0, Math.min(1, 1 - p.hp / p.maxHp)) : 0;
    const manualLevels = this.sim.getManualLevels();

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
        kills: snap.killsThisNight,
        walkerId: p.walkerId,
        wicks: snap.wicks,
        manualLevels,
        stats: p.stats,
        showCornerHud: true,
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
        burnedThisNight: this.sim.getBurnedThisNight(),
        dashesRecently: this.sim.getDashesRecently(),
        thunderChainsContext: this.sim.getRecentThunderChains(),
        frozenTargetCount: this.sim.getFrozenTargetCount(),
        missingHpPct,
        nightNumber: snap.night,
        isBossNight: snap.night === 7 || snap.night === 14 || snap.night === 20,
        deckCards: this.sim.getDeck(),
        interactive:
          !this.replayPlayer &&
          snap.phase === 'combat' &&
          this.shopUI === null,
      },
      wickBar: {
        wicks: snap.wicks,
        reorderEnabled: false,
        inline: false,
      },
    });

    this.syncHandThreatOcclusion(snap);
  }

  private resolveHandDockEl(): HTMLElement | null {
    if (this.handDockEl && this.handDockEl.isConnected) {
      return this.handDockEl;
    }
    if (!this.uiRoot) {
      this.handDockEl = null;
      return null;
    }
    const dock = this.uiRoot.querySelector<HTMLElement>('.iw-hand-dock');
    if (dock) {
      dock.style.transition = 'opacity 140ms ease';
      this.handDockEl = dock;
    } else {
      this.handDockEl = null;
    }
    return this.handDockEl;
  }

  private resetHandDockOcclusion(): void {
    const hadState =
      this.handThreatOccluded || this.lastAppliedHandDockOpacity !== '';
    this.handThreatOccluded = false;
    this.lastAppliedHandDockOpacity = '';
    if (!hadState) return;
    const dock = this.resolveHandDockEl();
    if (dock) {
      dock.classList.remove('is-threat-occluded');
      dock.style.opacity = '';
    }
  }

  /**
   * Fade the bottom `.iw-hand-dock` when any live enemy or enemy projectile enters
   * the screen-space hand zone during combat so threats are never hidden by cards.
   */
  private syncHandThreatOcclusion(
    snap: ReturnType<CombatSim['getSnapshot']>,
  ): void {
    if (
      snap.phase !== 'combat' ||
      this.shopUI !== null ||
      this.combatOverlay === null
    ) {
      this.resetHandDockOcclusion();
      return;
    }

    const cam = this.cameras?.main;
    if (!cam) return;

    const viewW = cam.width;
    const viewH = cam.height;
    const scrollX = cam.scrollX;
    const scrollY = cam.scrollY;
    const zoom = cam.zoom;
    const centerX = viewW * 0.5;
    const dockTopY = viewH - HAND_DOCK_OCCLUDE_HEIGHT_PX;
    const maxVisibleY = viewH + 16;

    let occluded = false;

    const enemies = snap.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp <= 0) continue;
      const pad = e.radius + HAND_DOCK_THREAT_PAD_PX;
      const sy = (e.y - scrollY) * zoom;
      if (sy + pad >= dockTopY && sy - pad <= maxVisibleY) {
        const sx = (e.x - scrollX) * zoom;
        if (Math.abs(sx - centerX) <= HAND_DOCK_OCCLUDE_HALF_WIDTH_PX + pad) {
          occluded = true;
          break;
        }
      }
    }

    if (!occluded) {
      const projectiles = snap.projectiles;
      for (let i = 0; i < projectiles.length; i++) {
        const pr = projectiles[i];
        if (pr.owner !== 'enemy') continue;
        const pad = pr.radius + HAND_DOCK_THREAT_PAD_PX;
        const sy = (pr.y - scrollY) * zoom;
        if (sy + pad >= dockTopY && sy - pad <= maxVisibleY) {
          const sx = (pr.x - scrollX) * zoom;
          if (Math.abs(sx - centerX) <= HAND_DOCK_OCCLUDE_HALF_WIDTH_PX + pad) {
            occluded = true;
            break;
          }
        }
      }
    }

    const selectedCount = occluded
      ? this.combatOverlay.hand.getSelectedHandIndices().length
      : 0;
    const nextOpacity = occluded ? (selectedCount > 0 ? '0.52' : '0.30') : '';

    if (
      occluded !== this.handThreatOccluded ||
      nextOpacity !== this.lastAppliedHandDockOpacity
    ) {
      this.handThreatOccluded = occluded;
      this.lastAppliedHandDockOpacity = nextOpacity;
      const dock = this.resolveHandDockEl();
      if (dock) {
        dock.classList.toggle('is-threat-occluded', occluded);
        dock.style.opacity = nextOpacity;
      }
    }
  }

  /** Project player's world coordinates (p.x, p.y) via cameras.main to viewport pixels for ScoreAnimationUI. */
  private getPlayerScreenPoint(): { x: number; y: number } | undefined {
    const cam = this.cameras?.main;
    const canvas = this.game?.canvas;
    if (!cam || !canvas) return undefined;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || cam.width <= 0 || cam.height <= 0) {
      return undefined;
    }
    const p = this.sim.getSnapshot().player;
    const gameX = (p.x - cam.scrollX) * cam.zoom;
    const gameY = (p.y - cam.scrollY) * cam.zoom;
    return {
      x: rect.left + (gameX / cam.width) * rect.width,
      y: rect.top + (gameY / cam.height) * rect.height,
    };
  }

  private openNightMarket(): void {
    if (!this.uiRoot || this.shopUI !== null) return;
    const snap = this.sim.getSnapshot();
    const playerSnap = this.sim.getShopPlayerSnapshot();

    this.shopPlayer = playerSnap;
    this.shopState = openNightShop(
      snap.night,
      playerSnap,
      this.lockedShopSlots,
      this.shopRng,
      { wickPoolMode: 'full' },
    );
    this.combatOverlay?.hand.clearSelection();
    this.resetHandDockOcclusion();

    const ui = new ShopUI({
      onBuySlot: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyShelfItem(
          this.shopState,
          this.shopPlayer,
          slotIndex,
          this.shopRng,
          { wickPoolMode: 'full' },
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(
          res.ok
            ? res.mergedToTier
              ? `购买「${res.purchased.name}」并合成升阶至 T${res.mergedToTier}！`
              : `已购入「${res.purchased.name}」`
            : res.reason,
        );
        ui.update(this.shopState, this.shopPlayer);
      },
      onToggleLock: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        this.shopState = toggleLockSlot(this.shopState, slotIndex);
        ui.update(this.shopState, this.shopPlayer);
      },
      onReroll: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = rerollShop(
          this.shopState,
          this.shopPlayer,
          this.shopRng,
          { wickPoolMode: 'full' },
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `已刷新货架（消耗 ${res.cost} 墨）` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onPickPackCard: (choiceIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = pickCardFromPack(this.shopState, this.shopPlayer, choiceIndex);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? '已将新符牌收入牌组' : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onSkipPack: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = skipCardPack(this.shopState, this.shopPlayer);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast('已跳过符牌包，保持精简牌组');
        ui.update(this.shopState, this.shopPlayer);
      },
      onAddCard: () => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyAddCard(this.shopState, this.shopPlayer, this.shopRng);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `已购入新符牌（消耗 ${res.cost} 墨）` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onIncinerateCard: (cardId) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyIncinerateCard(this.shopState, this.shopPlayer, cardId);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `已焚化移除 1 张符牌（消耗 ${res.cost} 墨）` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onApplySeal: (cardId, seal) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = buyApplyWaxSeal(this.shopState, this.shopPlayer, cardId, seal);
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `封蜡成功（消耗 ${res.cost} 墨）` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onReorderWicks: (fromIndex, toIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = reorderWicks(this.shopPlayer, fromIndex, toIndex);
        this.shopPlayer = res.player;
        ui.setToast(
          res.ok ? `已调换灯芯顺位 #${fromIndex + 1} ↔ #${toIndex + 1}` : res.reason,
        );
        ui.update(this.shopState, this.shopPlayer);
      },
      onSellWick: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = sellWickInShop(
          this.shopState,
          this.shopPlayer,
          slotIndex,
          { wickPoolMode: 'full' },
        );
        this.shopState = res.state;
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `已售出灯芯，返还 +${res.refund} 墨` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onSellWeapon: (slotIndex) => {
        if (!this.shopState || !this.shopPlayer) return;
        const res = sellWeapon(this.shopPlayer, slotIndex);
        this.shopPlayer = res.player;
        ui.setToast(res.ok ? `已售出兵刃，返还 +${res.refund} 墨` : res.reason);
        ui.update(this.shopState, this.shopPlayer);
      },
      onNextNight: () => {
        this.commitShopAndStartNextNight();
      },
    });

    ui.mount(this.uiRoot);
    ui.update(this.shopState, this.shopPlayer);
    this.shopUI = ui;
  }

  private closeNightMarket(): void {
    if (this.shopUI) {
      this.shopUI.destroy();
      this.shopUI = null;
    }
    this.shopState = null;
    this.shopPlayer = null;
  }

  private commitShopAndStartNextNight(): void {
    if (!this.shopState || !this.shopPlayer) return;
    if (!canLeaveShop(this.shopState)) {
      this.shopUI?.setToast('请先完成或跳过当前符牌包选择');
      return;
    }

    // Preserve locked unsold shelf slots into next night's market
    this.lockedShopSlots = this.shopState.slots.filter(
      (slot) => slot.locked && !slot.sold,
    );

    // Sync purchases/merges/deck edits/wicks into CombatSim (interest was already awarded on night end)
    this.sim.applyShopSnapshot(this.shopPlayer);
    this.closeNightMarket();
    this.advanceToNextNightDirect();
  }

  private advanceToNextNightDirect(): void {
    const preSnap = this.sim.getSnapshot();
    this.recorder.recordNextNight(preSnap.tick);
    this.sim.startNextNight();
    this.clock.reset();
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.phaseLockoutTimer = 0;

    const nextSnap = this.sim.getSnapshot();
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.audio.resetTransient();
    this.drainAndDispatchEvents();
    this.syncCombatOverlay(nextSnap);
  }

  // --- Input & Card Selection Helpers ---

  private clearPendingInputs(): void {
    this.pendingDash = false;
    this.pendingCast = false;
    this.pendingShopAdvance = false;
    this.pendingConfirm = false;
    this.pendingReset = false;
    this.pendingReplayToggle = false;
  }

  private toggleCardByIndex(index: number): void {
    const hand = this.sim.getCardState().hand;
    if (index < 0 || index >= hand.length) return;
    const cardId = hand[index].id;
    const existing = this.selectedCardIds.indexOf(cardId);
    if (existing >= 0) {
      this.selectedCardIds.splice(existing, 1);
      return;
    }
    // Prune stale IDs before enforcing MAX_CAST_CARDS = 5 limit
    this.resolveSelectedIndices(hand);
    if (this.selectedCardIds.length >= MAX_CAST_CARDS) {
      return;
    }
    this.selectedCardIds.push(cardId);
  }

  private resolveCardIdsToIndices(
    ids: readonly string[],
    hand: readonly { readonly id: string }[],
  ): number[] {
    if (ids.length === 0) return [];
    const indices: number[] = [];
    for (let i = 0; i < ids.length; i++) {
      const idx = hand.findIndex((c) => c.id === ids[i]);
      if (idx >= 0 && !indices.includes(idx)) {
        indices.push(idx);
      }
    }
    return indices;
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
    if (cardState.castCooldownRemaining > 0) return;
    if (this.resolveSelectedIndices(cardState.hand).length === 0) return;
    this.pendingCast = true;
  }

  // --- Deterministic Replay ---

  private updateReplayFrame(dt: number): void {
    const player = this.replayPlayer;
    if (!player) return;

    const simDt = this.arenaRenderer.consumeHitstop(dt);
    let completed = false;

    if (simDt > 0) {
      this.clock.advance(simDt, () => {
        if (!this.replayPlayer) return;
        let preSnap = this.sim.getSnapshot();

        if (
          preSnap.phase === 'shop' &&
          this.replayPlayer.shouldAdvanceNight(preSnap.tick)
        ) {
          this.sim.startNextNight();
          this.drainAndDispatchEvents();
          preSnap = this.sim.getSnapshot();
          this.arenaRenderer.resetTransientVfx(preSnap.player.x, preSnap.player.y);
          this.audio.resetTransient();
        }

        if (
          preSnap.phase !== 'combat' ||
          this.replayPlayer.isComplete(preSnap.tick)
        ) {
          completed = true;
          return;
        }

        const nextTick = preSnap.tick + 1;
        const input = this.replayPlayer.getInputForTick(nextTick);
        this.sim.step(input);
        this.drainAndDispatchEvents();

        let postSnap = this.sim.getSnapshot();
        if (
          postSnap.phase === 'shop' &&
          this.replayPlayer.shouldAdvanceNight(postSnap.tick)
        ) {
          this.sim.startNextNight();
          this.drainAndDispatchEvents();
          postSnap = this.sim.getSnapshot();
          this.arenaRenderer.resetTransientVfx(postSnap.player.x, postSnap.player.y);
          this.audio.resetTransient();
        }

        if (
          this.replayPlayer.isComplete(postSnap.tick) ||
          (postSnap.phase !== 'combat' &&
            !this.replayPlayer.hasPendingNextNight(postSnap.tick))
        ) {
          completed = true;
        }
      });
    }

    const snap = this.sim.getSnapshot();
    this.arenaRenderer.setReplayMode(true, snap.tick, player.getTotalTicks());

    if (
      completed ||
      player.isComplete(snap.tick) ||
      (snap.phase !== 'combat' && !player.hasPendingNextNight(snap.tick))
    ) {
      this.finishReplay(player);
    }

    const visualDt = simDt > 0 ? dt : dt * 0.35;
    this.arenaRenderer.render(snap, visualDt, [], null);
    this.syncCombatOverlay(snap);
    this.updateDebugPanel(snap, dt);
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

  private startReplay(
    recording: ReplayRecording,
    expectedHash: number | null,
  ): boolean {
    if (recording.totalTicks <= 0) return false;

    this.closeNightMarket();
    this.currentSeed = recording.seed;
    this.shopRng = new SeededRng(`${recording.seed}-shop`);
    this.lockedShopSlots = [];
    this.replayPlayer = new ReplayPlayer(recording);
    this.expectedReplayHash = expectedHash;
    this.replayStatus = '';

    this.sim.reset(recording.seed);
    this.clock.reset();
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.combatOverlay?.hand.clearSelection();
    this.resetHandDockOcclusion();
    this.phaseLockoutTimer = 0;

    const snap = this.sim.getSnapshot();
    this.lastObservedPhase = snap.phase;
    this.arenaRenderer.resetTransientVfx(snap.player.x, snap.player.y);
    this.audio.resetTransient();
    this.arenaRenderer.setReplayMode(true, 0, recording.totalTicks);
    this.drainAndDispatchEvents();
    this.syncCombatOverlay(snap);
    return true;
  }

  private finishReplay(player: ReplayPlayer): void {
    const actualHash = this.sim.getStateHash();
    const recording = player.getRecording();
    const snap = this.sim.getSnapshot();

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

    const preservedEntries = recording.entries.filter((e) => e.tick <= snap.tick);
    const preservedNextNights = recording.nextNightTicks?.filter(
      (t) => t <= snap.tick,
    );
    this.recorder = ReplayRecorder.fromRecording({
      ...recording,
      totalTicks: snap.tick,
      entries: preservedEntries,
      ...(preservedNextNights && preservedNextNights.length > 0
        ? { nextNightTicks: preservedNextNights }
        : { nextNightTicks: undefined }),
    });
    this.arenaRenderer.setReplayMode(false);

    this.lastObservedPhase = snap.phase;
    if (snap.phase !== 'combat') {
      this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
    }
  }

  private cancelReplayToLive(resetRun: boolean): void {
    const player = this.replayPlayer;
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.arenaRenderer.setReplayMode(false);

    if (resetRun) {
      this.replayStatus = '';
      this.resetLiveRun();
      return;
    }

    if (player) {
      const curTick = this.sim.getSnapshot().tick;
      const src = player.getRecording();
      const preservedNextNights = src.nextNightTicks?.filter(
        (t) => t <= curTick,
      );
      this.recorder = ReplayRecorder.fromRecording({
        ...src,
        totalTicks: curTick,
        entries: src.entries.filter((e) => e.tick <= curTick),
        ...(preservedNextNights && preservedNextNights.length > 0
          ? { nextNightTicks: preservedNextNights }
          : { nextNightTicks: undefined }),
      });
    }
    this.replayStatus = 'LIVE RESUMED';
    this.clearPendingInputs();
  }

  private resetLiveRun(): void {
    this.closeNightMarket();
    this.shopRng = new SeededRng(`${this.currentSeed}-shop`);
    this.lockedShopSlots = [];
    this.sim.reset(this.currentSeed);
    this.clock.reset();
    this.recorder.reset(this.currentSeed, 'lantern_bearer');
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.pendingOverlayCastIds = [];
    this.combatOverlay?.hand.clearSelection();
    this.resetHandDockOcclusion();
    this.phaseLockoutTimer = 0;
    this.replayStatus = '';
    const nextSnap = this.sim.getSnapshot();
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.audio.resetTransient();
    this.drainAndDispatchEvents();
    this.syncCombatOverlay(nextSnap);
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

  private drainAndDispatchEvents(): void {
    const events = this.sim.events.drain();
    const snap = this.sim.getSnapshot();
    this.audio.handleShockwaves(snap.shockwaves);
    if (events.length === 0) return;

    this.arenaRenderer.onSimEvents(events);
    this.audio.handleEvents(events);

    if (this.combatOverlay) {
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.type === 'spell_cast') {
          const playerPt = this.getPlayerScreenPoint();
          this.combatOverlay.playScoreBreakdown(ev.breakdown, {
            anchor: playerPt,
            floatingAnchor: playerPt,
            placement: 'above-hand',
            callbacks: {
              onStepTick: (_frame, idx) => {
                this.audio.playScoreStep(idx);
              },
              onFinalBurst: (breakdown) => {
                this.audio.playScoreBurst(
                  breakdown.finalScore,
                  breakdown.fusionType !== null,
                );
              },
            },
          });
        }
      }
    }
  }

  private updateDebugPanel(
    snap: ReturnType<CombatSim['getSnapshot']>,
    dt: number,
  ): void {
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
    if (typeof window === 'undefined') return;
    const win = window as InkwickDebugWindow;

    win.__INKWICK_DEBUG__ = (): InkwickDebugSnapshot => {
      const snap = this.sim.getSnapshot();
      const selectedCount = this.combatOverlay
        ? this.combatOverlay.hand.getSelectedHandIndices().length
        : this.resolveSelectedIndices(snap.cards.hand).length;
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
        handThreatOccluded: this.handThreatOccluded,
        fps: Math.round(this.game.loop.actualFps),
        muted: this.audio.isMuted(),
        stateHash: this.sim.getStateHash(),
      };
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
    if (this.cleanedUp) return;
    this.cleanedUp = true;

    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.cleanup, this);
    this.input.keyboard?.off('keydown', this.handleKeyDown);
    this.input.off('pointerdown', this.handlePointerDown);
    this.moveKeys = null;

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleWindowPointerDown);
      const win = window as InkwickDebugWindow;
      delete win.__INKWICK_DEBUG__;
      delete win.__INKWICK_REPLAY__;
    }

    this.closeNightMarket();
    this.resetHandDockOcclusion();
    this.combatOverlay?.destroy();
    this.combatOverlay = null;
    this.handDockEl = null;
    this.uiRoot = null;

    this.debugOverlay?.destroy();
    this.arenaRenderer?.destroy();
    this.audio?.destroy();
  }
}
