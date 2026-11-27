import type { InputFrame, WalkerId } from '../contracts';

const VALID_WALKER_IDS: ReadonlySet<string> = new Set<WalkerId>([
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
]);

export interface ReplayInputEntry {
  tick: number;
  moveX: number;
  moveY: number;
  dash?: boolean;
  castIndices?: readonly number[];
}

export interface ReplayRecording {
  version: 1;
  seed: string;
  walkerId: WalkerId;
  totalTicks: number;
  entries: ReplayInputEntry[];
  /** Sorted unique simulation ticks at which `startNextNight()` was triggered. */
  nextNightTicks?: number[];
}

function cloneEntry(entry: ReplayInputEntry): ReplayInputEntry {
  const copy: ReplayInputEntry = {
    tick: entry.tick,
    moveX: entry.moveX,
    moveY: entry.moveY,
  };
  if (entry.dash === true) {
    copy.dash = true;
  }
  if (entry.castIndices && entry.castIndices.length > 0) {
    copy.castIndices = entry.castIndices.slice();
  }
  return copy;
}

/**
 * Delta-compressed deterministic input recorder.
 * Appends an entry only when movement axes change or an edge-triggered action
 * (dash / card cast) occurs on that tick, plus tracks inter-night transitions.
 */
export class ReplayRecorder {
  private seed: string;
  private walkerId: WalkerId;
  private totalTicks = 0;
  private readonly entries: ReplayInputEntry[] = [];
  private readonly nextNightTicks: number[] = [];
  private lastMoveX = 0;
  private lastMoveY = 0;

  constructor(seed: string, walkerId: WalkerId = 'lantern_bearer') {
    this.seed = seed;
    this.walkerId = walkerId;
  }

  static fromRecording(recording: ReplayRecording): ReplayRecorder {
    const rec = new ReplayRecorder(recording.seed, recording.walkerId);
    rec.totalTicks = recording.totalTicks;
    for (let i = 0; i < recording.entries.length; i++) {
      const cloned = cloneEntry(recording.entries[i]);
      rec.entries.push(cloned);
      rec.lastMoveX = cloned.moveX;
      rec.lastMoveY = cloned.moveY;
    }
    if (recording.nextNightTicks) {
      for (let i = 0; i < recording.nextNightTicks.length; i++) {
        rec.recordNextNight(recording.nextNightTicks[i]);
      }
    }
    return rec;
  }

  record(tick: number, input: InputFrame): void {
    const rawMx = Number.isFinite(input.moveX) ? input.moveX : 0;
    const rawMy = Number.isFinite(input.moveY) ? input.moveY : 0;
    const mx = rawMx === 0 ? 0 : rawMx;
    const my = rawMy === 0 ? 0 : rawMy;
    const hasDash = input.dash === true;
    const hasCast = Boolean(input.castIndices && input.castIndices.length > 0);
    const axisChanged = mx !== this.lastMoveX || my !== this.lastMoveY;

    if (tick > this.totalTicks) {
      this.totalTicks = tick;
    }

    if (axisChanged || hasDash || hasCast) {
      const entry: ReplayInputEntry = {
        tick,
        moveX: mx,
        moveY: my,
      };
      if (hasDash) {
        entry.dash = true;
      }
      if (hasCast && input.castIndices) {
        entry.castIndices = input.castIndices.slice();
      }
      this.entries.push(entry);
      this.lastMoveX = mx;
      this.lastMoveY = my;
    }
  }

  /** Record a night advancement occurring at `tick` (keeps ticks strictly sorted & unique). */
  recordNextNight(tick: number): void {
    if (!Number.isInteger(tick) || tick < 0) return;
    if (tick > this.totalTicks) {
      this.totalTicks = tick;
    }
    const list = this.nextNightTicks;
    if (list.length === 0 || tick > list[list.length - 1]) {
      list.push(tick);
      return;
    }
    // Maintain sorted unique order if called out-of-order
    if (!list.includes(tick)) {
      list.push(tick);
      list.sort((a, b) => a - b);
    }
  }

  getTotalTicks(): number {
    return this.totalTicks;
  }

  reset(seed?: string, walkerId?: WalkerId): void {
    if (seed !== undefined) this.seed = seed;
    if (walkerId !== undefined) this.walkerId = walkerId;
    this.totalTicks = 0;
    this.entries.length = 0;
    this.nextNightTicks.length = 0;
    this.lastMoveX = 0;
    this.lastMoveY = 0;
  }

  snapshot(): ReplayRecording {
    const rec: ReplayRecording = {
      version: 1,
      seed: this.seed,
      walkerId: this.walkerId,
      totalTicks: this.totalTicks,
      entries: this.entries.map(cloneEntry),
    };
    if (this.nextNightTicks.length > 0) {
      rec.nextNightTicks = this.nextNightTicks.slice();
    }
    return rec;
  }
}

/**
 * O(1) advancing deterministic input playback cursor for a ReplayRecording.
 */
export class ReplayPlayer {
  private readonly recording: ReplayRecording;
  private cursor = 0;
  private nextNightCursor = 0;
  private currentMoveX = 0;
  private currentMoveY = 0;
  private lastRequestedTick = -1;

  constructor(recording: ReplayRecording) {
    this.recording = {
      version: 1,
      seed: recording.seed,
      walkerId: recording.walkerId,
      totalTicks: recording.totalTicks,
      entries: recording.entries.map(cloneEntry),
      ...(recording.nextNightTicks && recording.nextNightTicks.length > 0
        ? { nextNightTicks: recording.nextNightTicks.slice() }
        : {}),
    };
  }

  getRecording(): ReplayRecording {
    return this.recording;
  }

  getTotalTicks(): number {
    return this.recording.totalTicks;
  }

  isComplete(tick: number): boolean {
    return tick >= this.recording.totalTicks;
  }

  /** Non-consuming check for whether a recorded night transition is pending at or before `tick`. */
  hasPendingNextNight(tick: number): boolean {
    const list = this.recording.nextNightTicks;
    if (!list || this.nextNightCursor >= list.length) {
      return false;
    }
    return list[this.nextNightCursor] <= tick;
  }

  /** Consume and return true if the recording advanced to the next night at (or by) `tick`. */
  shouldAdvanceNight(tick: number): boolean {
    const list = this.recording.nextNightTicks;
    if (!list || this.nextNightCursor >= list.length) {
      return false;
    }
    if (list[this.nextNightCursor] <= tick) {
      this.nextNightCursor += 1;
      return true;
    }
    return false;
  }

  reset(): void {
    this.cursor = 0;
    this.nextNightCursor = 0;
    this.currentMoveX = 0;
    this.currentMoveY = 0;
    this.lastRequestedTick = -1;
  }

  getInputForTick(tick: number): InputFrame {
    // Rewind input cursor on seek-back OR same-tick re-query so edge-triggered dash/castIndices are preserved
    if (tick <= this.lastRequestedTick) {
      this.cursor = 0;
      this.currentMoveX = 0;
      this.currentMoveY = 0;
      if (tick < this.lastRequestedTick && this.recording.nextNightTicks) {
        let nc = 0;
        while (
          nc < this.recording.nextNightTicks.length &&
          this.recording.nextNightTicks[nc] < tick
        ) {
          nc += 1;
        }
        this.nextNightCursor = nc;
      }
    }
    this.lastRequestedTick = tick;

    const entries = this.recording.entries;
    while (this.cursor < entries.length && entries[this.cursor].tick < tick) {
      const past = entries[this.cursor];
      this.currentMoveX = past.moveX;
      this.currentMoveY = past.moveY;
      this.cursor += 1;
    }

    if (this.cursor < entries.length && entries[this.cursor].tick === tick) {
      const entry = entries[this.cursor];
      this.cursor += 1;
      this.currentMoveX = entry.moveX;
      this.currentMoveY = entry.moveY;

      const frame: InputFrame = {
        moveX: this.currentMoveX,
        moveY: this.currentMoveY,
        dash: entry.dash === true,
      };
      if (entry.castIndices && entry.castIndices.length > 0) {
        frame.castIndices = entry.castIndices;
      }
      return frame;
    }

    return {
      moveX: this.currentMoveX,
      moveY: this.currentMoveY,
      dash: false,
    };
  }
}

export function serializeReplay(recording: ReplayRecording): string {
  return JSON.stringify(recording);
}

export function parseReplay(json: string): ReplayRecording {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new Error(
      `Invalid replay JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Invalid replay: root value must be an object');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Unsupported replay version: ${String(obj.version)}`);
  }
  if (typeof obj.seed !== 'string' || obj.seed.length === 0) {
    throw new Error('Invalid replay: seed must be a non-empty string');
  }
  if (typeof obj.walkerId !== 'string' || !VALID_WALKER_IDS.has(obj.walkerId)) {
    throw new Error(`Invalid replay: unknown walkerId "${String(obj.walkerId)}"`);
  }
  if (
    typeof obj.totalTicks !== 'number' ||
    !Number.isInteger(obj.totalTicks) ||
    obj.totalTicks < 0
  ) {
    throw new Error('Invalid replay: totalTicks must be a non-negative integer');
  }
  if (!Array.isArray(obj.entries)) {
    throw new Error('Invalid replay: entries must be an array');
  }

  const totalTicks = obj.totalTicks;
  const entries: ReplayInputEntry[] = [];
  let prevTick = -1;

  for (let i = 0; i < obj.entries.length; i++) {
    const item = obj.entries[i];
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new Error(`Invalid replay entry at index ${i}`);
    }
    const e = item as Record<string, unknown>;
    if (
      typeof e.tick !== 'number' ||
      !Number.isInteger(e.tick) ||
      e.tick < 0 ||
      e.tick <= prevTick ||
      e.tick > totalTicks
    ) {
      throw new Error(`Invalid replay entry tick at index ${i}`);
    }
    if (typeof e.moveX !== 'number' || !Number.isFinite(e.moveX)) {
      throw new Error(`Invalid replay entry moveX at index ${i}`);
    }
    if (typeof e.moveY !== 'number' || !Number.isFinite(e.moveY)) {
      throw new Error(`Invalid replay entry moveY at index ${i}`);
    }
    if (e.dash !== undefined && typeof e.dash !== 'boolean') {
      throw new Error(`Invalid replay entry dash at index ${i}`);
    }

    const parsed: ReplayInputEntry = {
      tick: e.tick,
      moveX: e.moveX === 0 ? 0 : e.moveX,
      moveY: e.moveY === 0 ? 0 : e.moveY,
    };
    if (e.dash === true) {
      parsed.dash = true;
    }
    if (e.castIndices !== undefined) {
      if (
        !Array.isArray(e.castIndices) ||
        !e.castIndices.every(
          (idx) => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0,
        )
      ) {
        throw new Error(`Invalid replay entry castIndices at index ${i}`);
      }
      if (e.castIndices.length > 0) {
        parsed.castIndices = e.castIndices.slice();
      }
    }

    entries.push(parsed);
    prevTick = e.tick;
  }

  let nextNightTicks: number[] | undefined;
  if (obj.nextNightTicks !== undefined) {
    if (!Array.isArray(obj.nextNightTicks)) {
      throw new Error('Invalid replay: nextNightTicks must be an array');
    }
    const parsedNights: number[] = [];
    let prevNightTick = -1;
    for (let i = 0; i < obj.nextNightTicks.length; i++) {
      const t = obj.nextNightTicks[i];
      if (
        typeof t !== 'number' ||
        !Number.isInteger(t) ||
        t < 0 ||
        t <= prevNightTick ||
        t > totalTicks
      ) {
        throw new Error(`Invalid replay nextNightTicks value at index ${i}`);
      }
      parsedNights.push(t);
      prevNightTick = t;
    }
    if (parsedNights.length > 0) {
      nextNightTicks = parsedNights;
    }
  }

  const result: ReplayRecording = {
    version: 1,
    seed: obj.seed,
    walkerId: obj.walkerId as WalkerId,
    totalTicks,
    entries,
  };
  if (nextNightTicks) {
    result.nextNightTicks = nextNightTicks;
  }
  return result;
}
