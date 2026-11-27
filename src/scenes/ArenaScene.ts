import Phaser from 'phaser';
import { SynthAudio } from '../audio';
import { WICKS_BY_ID } from '../data';
import { ArenaRenderer, DebugOverlay } from '../render';
import {
  MAX_CAST_CARDS,
  MAX_WICK_SLOTS,
  type GamePhase,
  type InputFrame,
  type WickState,
} from '../sim/contracts';
import { CombatSim } from '../sim/combat';
import {
  FixedStepClock,
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
  type ReplayRecording,
} from '../sim/core';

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

function readUrlParams(): {
  seed: string;
  debug: boolean;
  startingWicks: WickState[];
} {
  if (typeof window === 'undefined' || !window.location) {
    return { seed: DEFAULT_SEED, debug: false, startingWicks: [] };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSeed = params.get('seed')?.trim();
    const seed = rawSeed && rawSeed.length > 0 ? rawSeed : DEFAULT_SEED;
    const rawDebug = params.get('debug')?.trim().toLowerCase();
    const debug = rawDebug === '1' || rawDebug === 'true';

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

    return { seed, debug, startingWicks };
  } catch {
    return { seed: DEFAULT_SEED, debug: false, startingWicks: [] };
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

  private currentSeed = DEFAULT_SEED;
  private recorder!: ReplayRecorder;
  private replayPlayer: ReplayPlayer | null = null;
  private expectedReplayHash: number | null = null;
  private replayStatus = '';

  /** Card selection tracked by Card.id so hand shifts on burnout never corrupt selection. */
  private selectedCardIds: string[] = [];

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

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    this.audio.unlock();
    if (event.repeat) return;

    const code = event.code;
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

    // Combat card controls (ignored while replaying or outside combat)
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
    this.phaseLockoutTimer = 0;
    this.lastObservedPhase = 'combat';
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.replayStatus = '';

    const { seed, debug, startingWicks } = readUrlParams();
    this.currentSeed = seed;
    this.sim = new CombatSim({
      seed,
      ...(startingWicks.length > 0 ? { startingWicks } : {}),
    });
    this.clock = new FixedStepClock();
    this.recorder = new ReplayRecorder(seed, 'lantern_bearer');

    this.arenaRenderer = new ArenaRenderer(this, this.sim.arena);
    this.debugOverlay = new DebugOverlay(this, debug);
    this.audio = new SynthAudio();

    this.setupInput();
    this.registerWindowHooks();

    // Drain initial card_drawn / night_started events cleanly
    const initialEvents = this.sim.events.drain();
    if (initialEvents.length > 0) {
      this.arenaRenderer.onSimEvents(initialEvents);
      this.audio.handleEvents(initialEvents);
    }

    const initialSnap = this.sim.getSnapshot();
    this.arenaRenderer.render(initialSnap, 0, [], null);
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
    }
    this.lastObservedPhase = currentSnapshot.phase;

    if (this.replayPlayer) {
      this.updateReplayFrame(dt);
      return;
    }

    // Live phase-transition actions (guarded by 0.45s lockout against accidental Space-skip)
    if (currentSnapshot.phase === 'shop') {
      this.pendingDash = false;
      this.pendingCast = false;
      if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (confirmPressed || shopAdvancePressed) {
        this.recorder.recordNextNight(currentSnapshot.tick);
        this.sim.startNextNight();
        this.clock.reset();
        this.clearPendingInputs();
        this.selectedCardIds = [];
        this.phaseLockoutTimer = 0;
        const nextSnap = this.sim.getSnapshot();
        this.lastObservedPhase = nextSnap.phase;
        this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
        this.drainAndDispatchEvents();
      }
    } else if (
      currentSnapshot.phase === 'defeat' ||
      currentSnapshot.phase === 'victory'
    ) {
      this.pendingDash = false;
      this.pendingCast = false;
      if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (resetPressed || confirmPressed) {
        this.resetLiveRun();
      }
    } else {
      // Live combat phase
      const simDt = this.arenaRenderer.consumeHitstop(dt);
      if (simDt > 0) {
        const move = this.readMoveAxes();
        this.clock.advance(simDt, () => {
          const preSnap = this.sim.getSnapshot();
          if (preSnap.phase !== 'combat') {
            this.pendingDash = false;
            this.pendingCast = false;
            return;
          }

          let castIndices: number[] | undefined;
          if (this.pendingCast) {
            this.pendingCast = false;
            if (preSnap.cards.castCooldownRemaining <= 0) {
              const resolved = this.resolveSelectedIndices(preSnap.cards.hand);
              if (resolved.length > 0) {
                castIndices = resolved;
                this.selectedCardIds = [];
              }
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
          this.lastObservedPhase = afterPhase;
        }
      }

      const visualDt = simDt > 0 ? dt : dt * 0.35;
      const snap = this.sim.getSnapshot();
      const selectedIndices = this.resolveSelectedIndices(snap.cards.hand);
      const preview =
        selectedIndices.length > 0 ? this.sim.previewCast(selectedIndices) : null;
      this.arenaRenderer.render(snap, visualDt, selectedIndices, preview);
      this.updateDebugPanel(snap, dt);
      return;
    }

    const snap = this.sim.getSnapshot();
    this.arenaRenderer.render(snap, dt, [], null);
    this.updateDebugPanel(snap, dt);
  }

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

    this.currentSeed = recording.seed;
    this.replayPlayer = new ReplayPlayer(recording);
    this.expectedReplayHash = expectedHash;
    this.replayStatus = '';

    this.sim.reset(recording.seed);
    this.clock.reset();
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.phaseLockoutTimer = 0;

    const snap = this.sim.getSnapshot();
    this.lastObservedPhase = snap.phase;
    this.arenaRenderer.resetTransientVfx(snap.player.x, snap.player.y);
    this.arenaRenderer.setReplayMode(true, 0, recording.totalTicks);
    this.drainAndDispatchEvents();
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
    this.sim.reset(this.currentSeed);
    this.clock.reset();
    this.recorder.reset(this.currentSeed, 'lantern_bearer');
    this.clearPendingInputs();
    this.selectedCardIds = [];
    this.phaseLockoutTimer = 0;
    this.replayStatus = '';
    const nextSnap = this.sim.getSnapshot();
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.drainAndDispatchEvents();
  }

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
    if (events.length === 0) return;
    this.arenaRenderer.onSimEvents(events);
    this.audio.handleEvents(events);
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
      const selected = this.resolveSelectedIndices(snap.cards.hand);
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
        selectedCount: selected.length,
        castCooldown: Number(snap.cards.castCooldownRemaining.toFixed(3)),
        castsCount: snap.cards.castsThisRun,
        activeSlashCount: snap.slashes.length,
        activeSpellCount: snap.spellEffects.length,
        wickCount: snap.wicks.length,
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
      const win = window as InkwickDebugWindow;
      delete win.__INKWICK_DEBUG__;
      delete win.__INKWICK_REPLAY__;
    }

    this.debugOverlay?.destroy();
    this.arenaRenderer?.destroy();
    this.audio?.destroy();
  }
}
