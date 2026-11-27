import { FIXED_DT } from '../contracts';

/**
 * Fixed-timestep 60Hz accumulator.
 * Pure TS; callers supply wall-clock deltaSeconds and a deterministic step callback.
 */
export class FixedStepClock {
  private accumulator = 0;
  private tickCount = 0;
  private readonly fixedDt: number;
  private readonly maxFrameDt: number;
  private readonly maxStepsPerUpdate: number;

  constructor(fixedDt = FIXED_DT, maxFrameDt = 0.25, maxStepsPerUpdate = 8) {
    if (!Number.isFinite(fixedDt) || fixedDt <= 0) {
      throw new RangeError(`fixedDt must be a positive finite number, got ${fixedDt}`);
    }
    if (!Number.isFinite(maxFrameDt) || maxFrameDt <= 0) {
      throw new RangeError(`maxFrameDt must be a positive finite number, got ${maxFrameDt}`);
    }
    if (!Number.isInteger(maxStepsPerUpdate) || maxStepsPerUpdate < 1) {
      throw new RangeError(
        `maxStepsPerUpdate must be an integer >= 1, got ${maxStepsPerUpdate}`,
      );
    }
    this.fixedDt = fixedDt;
    this.maxFrameDt = maxFrameDt;
    this.maxStepsPerUpdate = maxStepsPerUpdate;
  }

  get tick(): number {
    return this.tickCount;
  }

  get elapsedSeconds(): number {
    return this.tickCount * this.fixedDt;
  }

  /** Normalized interpolation factor strictly in [0, 1). */
  get alpha(): number {
    return this.accumulator / this.fixedDt;
  }

  /**
   * Advances simulation by whole fixedDt steps.
   * Returns number of simulation ticks executed.
   */
  advance(deltaSeconds: number, onStep: (tick: number, dt: number) => void): number {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
      return 0;
    }
    const clamped = deltaSeconds > this.maxFrameDt ? this.maxFrameDt : deltaSeconds;
    this.accumulator += clamped;

    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxStepsPerUpdate) {
      this.accumulator -= this.fixedDt;
      this.tickCount += 1;
      onStep(this.tickCount, this.fixedDt);
      steps += 1;
    }

    // Prevent runaway accumulator debt if throttled; guarantees alpha remains strictly in [0, 1).
    if (steps === this.maxStepsPerUpdate && this.accumulator >= this.fixedDt) {
      this.accumulator = 0;
    }
    return steps;
  }

  /** Run exactly N deterministic ticks (for headless simulation and replay). */
  stepExact(ticks: number, onStep: (tick: number, dt: number) => void): void {
    if (!Number.isInteger(ticks) || ticks < 0) {
      throw new RangeError(`ticks must be a non-negative integer, got ${ticks}`);
    }
    for (let i = 0; i < ticks; i++) {
      this.tickCount += 1;
      onStep(this.tickCount, this.fixedDt);
    }
  }

  reset(): void {
    this.accumulator = 0;
    this.tickCount = 0;
  }
}
