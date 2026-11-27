import Phaser from 'phaser';
import { SynthAudio } from '../audio';
import { ArenaRenderer, DebugOverlay } from '../render';
import type { GamePhase, InputFrame } from '../sim/contracts';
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

interface ArenaKeys {
  w: Phaser.Input.Keyboard.Key;
  a: Phaser.Input.Keyboard.Key;
  s: Phaser.Input.Keyboard.Key;
  d: Phaser.Input.Keyboard.Key;
  up: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
  space: Phaser.Input.Keyboard.Key;
  m: Phaser.Input.Keyboard.Key;
  r: Phaser.Input.Keyboard.Key;
  enter: Phaser.Input.Keyboard.Key;
  f3: Phaser.Input.Keyboard.Key;
  f9: Phaser.Input.Keyboard.Key;
}

const DEFAULT_SEED = 'inkwick-m0';
const PHASE_LOCKOUT_SEC = 0.45;

function readUrlParams(): { seed: string; debug: boolean } {
  if (typeof window === 'undefined' || !window.location) {
    return { seed: DEFAULT_SEED, debug: false };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const rawSeed = params.get('seed')?.trim();
    const seed = rawSeed && rawSeed.length > 0 ? rawSeed : DEFAULT_SEED;
    const rawDebug = params.get('debug')?.trim().toLowerCase();
    const debug = rawDebug === '1' || rawDebug === 'true';
    return { seed, debug };
  } catch {
    return { seed: DEFAULT_SEED, debug: false };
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
  private keys: ArenaKeys | null = null;

  private currentSeed = DEFAULT_SEED;
  private recorder!: ReplayRecorder;
  private replayPlayer: ReplayPlayer | null = null;
  private expectedReplayHash: number | null = null;
  private replayStatus = '';

  /** Edge-triggered dash latched until consumed by the next fixed 60Hz sim tick. */
  private pendingDash = false;
  /** Brief input lockout after leaving combat to prevent accidental banner dismissal. */
  private phaseLockoutTimer = 0;
  private lastObservedPhase: GamePhase = 'combat';
  private cleanedUp = false;

  private readonly handleAudioUnlock = (): void => {
    this.audio.unlock();
  };

  constructor() {
    super({ key: 'ArenaScene' });
  }

  create(): void {
    this.cleanedUp = false;
    this.pendingDash = false;
    this.phaseLockoutTimer = 0;
    this.lastObservedPhase = 'combat';
    this.replayPlayer = null;
    this.expectedReplayHash = null;
    this.replayStatus = '';

    const { seed, debug } = readUrlParams();
    this.currentSeed = seed;
    this.sim = new CombatSim({ seed });
    this.clock = new FixedStepClock();
    this.recorder = new ReplayRecorder(seed, 'lantern_bearer');

    this.arenaRenderer = new ArenaRenderer(this, this.sim.arena);
    this.debugOverlay = new DebugOverlay(this, debug);
    this.audio = new SynthAudio();

    this.setupInput();
    this.registerWindowHooks();

    // Drain initial night_started event cleanly
    const initialEvents = this.sim.events.drain();
    if (initialEvents.length > 0) {
      this.arenaRenderer.onSimEvents(initialEvents);
      this.audio.handleEvents(initialEvents);
    }

    const initialSnap = this.sim.getSnapshot();
    this.arenaRenderer.render(initialSnap, 0);
    this.updateDebugPanel(initialSnap, 0);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanup, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanup, this);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(Math.max(0, deltaMs / 1000), 0.25);

    const spacePressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.space)
      : false;
    const enterPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.enter)
      : false;
    const rPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.r)
      : false;
    const mPressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.m)
      : false;
    const f3Pressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.f3)
      : false;
    const f9Pressed = this.keys
      ? Phaser.Input.Keyboard.JustDown(this.keys.f9)
      : false;

    if (f3Pressed) {
      this.debugOverlay.toggle();
    }

    if (mPressed) {
      const muted = this.audio.toggleMute();
      this.arenaRenderer.setMuted(muted);
    }

    if (f9Pressed) {
      if (this.replayPlayer) {
        this.cancelReplayToLive(false);
      } else {
        this.replayCurrentRecording();
      }
    } else if (rPressed && this.replayPlayer) {
      this.cancelReplayToLive(true);
    }

    const currentSnapshot = this.sim.getSnapshot();
    if (
      this.lastObservedPhase === 'combat' &&
      currentSnapshot.phase !== 'combat'
    ) {
      this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
      this.pendingDash = false;
    }
    this.lastObservedPhase = currentSnapshot.phase;

    if (this.replayPlayer) {
      this.updateReplayFrame(dt);
      return;
    }

    // Live phase-transition actions for M0 (guarded by brief lockout against accidental Space-skip)
    if (currentSnapshot.phase === 'shop') {
      this.pendingDash = false;
      if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (enterPressed || spacePressed) {
        this.recorder.recordNextNight(currentSnapshot.tick);
        this.sim.startNextNight();
        this.clock.reset();
        this.pendingDash = false;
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
      if (this.phaseLockoutTimer > 0) {
        this.phaseLockoutTimer = Math.max(0, this.phaseLockoutTimer - dt);
      } else if (rPressed || enterPressed) {
        this.resetLiveRun();
      }
    } else {
      // Live combat phase: latch edge-triggered dash so 144Hz / hitstop frames never drop input
      if (spacePressed) {
        this.pendingDash = true;
      }

      const simDt = this.arenaRenderer.consumeHitstop(dt);
      if (simDt > 0) {
        const move = this.readMoveAxes();
        this.clock.advance(simDt, () => {
          const preSnap = this.sim.getSnapshot();
          if (preSnap.phase !== 'combat') {
            this.pendingDash = false;
            return;
          }
          const input: InputFrame = {
            moveX: move.x,
            moveY: move.y,
            dash: this.pendingDash,
          };
          // Consume dash on first fixed tick so multi-substep frames never double-dash
          this.pendingDash = false;
          this.recorder.record(preSnap.tick + 1, input);
          this.sim.step(input);
        });
        this.drainAndDispatchEvents();

        const afterPhase = this.sim.getSnapshot().phase;
        if (afterPhase !== 'combat') {
          this.phaseLockoutTimer = PHASE_LOCKOUT_SEC;
          this.pendingDash = false;
          this.lastObservedPhase = afterPhase;
        }
      }

      const visualDt = simDt > 0 ? dt : dt * 0.35;
      const snap = this.sim.getSnapshot();
      this.arenaRenderer.render(snap, visualDt);
      this.updateDebugPanel(snap, dt);
      return;
    }

    const snap = this.sim.getSnapshot();
    this.arenaRenderer.render(snap, dt);
    this.updateDebugPanel(snap, dt);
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
    this.arenaRenderer.render(snap, visualDt);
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
    this.pendingDash = false;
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

    // Truncate preserved recording cleanly to the actual played tick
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

    // Preserve played prefix up to current tick so live play remains deterministically replayable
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
    this.pendingDash = false;
  }

  private resetLiveRun(): void {
    this.sim.reset(this.currentSeed);
    this.clock.reset();
    this.recorder.reset(this.currentSeed, 'lantern_bearer');
    this.pendingDash = false;
    this.phaseLockoutTimer = 0;
    this.replayStatus = '';
    const nextSnap = this.sim.getSnapshot();
    this.lastObservedPhase = nextSnap.phase;
    this.arenaRenderer.resetTransientVfx(nextSnap.player.x, nextSnap.player.y);
    this.drainAndDispatchEvents();
  }

  private setupInput(): void {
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

      this.keys = {
        w: kb.addKey(KeyCodes.W, false),
        a: kb.addKey(KeyCodes.A, false),
        s: kb.addKey(KeyCodes.S, false),
        d: kb.addKey(KeyCodes.D, false),
        up: kb.addKey(KeyCodes.UP, true),
        down: kb.addKey(KeyCodes.DOWN, true),
        left: kb.addKey(KeyCodes.LEFT, true),
        right: kb.addKey(KeyCodes.RIGHT, true),
        space: kb.addKey(KeyCodes.SPACE, true),
        m: kb.addKey(KeyCodes.M, false),
        r: kb.addKey(KeyCodes.R, false),
        enter: kb.addKey(KeyCodes.ENTER, false),
        f3: kb.addKey(KeyCodes.F3, true),
        f9: kb.addKey(KeyCodes.F9, true),
      };

      kb.on('keydown', this.handleAudioUnlock);
    }

    this.input.on('pointerdown', this.handleAudioUnlock);
  }

  private readMoveAxes(): { x: number; y: number } {
    if (!this.keys) return { x: 0, y: 0 };

    const left = this.keys.a.isDown || this.keys.left.isDown;
    const right = this.keys.d.isDown || this.keys.right.isDown;
    const up = this.keys.w.isDown || this.keys.up.isDown;
    const down = this.keys.s.isDown || this.keys.down.isDown;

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
    this.input.keyboard?.off('keydown', this.handleAudioUnlock);
    this.input.off('pointerdown', this.handleAudioUnlock);
    this.keys = null;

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
