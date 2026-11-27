import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '../src/sim/contracts';
import { FixedStepClock, SeededRng, SimEventBus, hashSeed } from '../src/sim/core';

describe('sim/core scaffold', () => {
  it('produces identical PRNG sequences for identical seeds and supports state restore', () => {
    const a = new SeededRng('inkwick-m0');
    const b = new SeededRng('inkwick-m0');
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);

    const saved = a.getState();
    const tail1 = Array.from({ length: 10 }, () => a.nextInt(1, 100));
    a.setState(saved);
    const tail2 = Array.from({ length: 10 }, () => a.nextInt(1, 100));
    expect(tail1).toEqual(tail2);
    expect(hashSeed('a')).not.toEqual(hashSeed('b'));
    expect(hashSeed(0)).not.toEqual(0);
    expect(hashSeed(0.1)).not.toEqual(hashSeed(0.9));
    expect(hashSeed(1)).not.toEqual(hashSeed(2));
  });

  it('shuffles deterministically and validates nextInt / chance / pick edge cases', () => {
    const rng1 = new SeededRng(42);
    const rng2 = new SeededRng(42);
    const arr1 = [1, 2, 3, 4, 5, 6, 7, 8];
    const arr2 = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(rng1.shuffle(arr1)).toEqual(rng2.shuffle(arr2));
    expect(rng1.nextInt(5, 5)).toBe(5);
    expect(() => rng1.nextInt(0.2, 0.8)).toThrow(RangeError);
    expect(() => rng1.nextInt(Number.NaN, 5)).toThrow(RangeError);
    expect(rng1.chance(0)).toBe(false);
    expect(rng1.chance(1)).toBe(true);
    expect(() => rng1.pick([])).toThrow();
  });

  it('steps FixedStepClock deterministically at 60Hz and handles boundary cases', () => {
    const clock = new FixedStepClock();
    const ticks: number[] = [];
    const executed = clock.advance(0.1, (t, dt) => {
      expect(dt).toBeCloseTo(FIXED_DT, 10);
      ticks.push(t);
    });
    expect(executed).toBe(6);
    expect(ticks).toEqual([1, 2, 3, 4, 5, 6]);
    expect(clock.elapsedSeconds).toBeCloseTo(0.1, 6);

    expect(clock.advance(-1, () => {})).toBe(0);
    expect(clock.advance(Number.NaN, () => {})).toBe(0);

    clock.stepExact(4, (t) => ticks.push(t));
    expect(clock.tick).toBe(10);
    expect(() => clock.stepExact(-1, () => {})).toThrow(RangeError);
    expect(() => clock.stepExact(2.5, () => {})).toThrow(RangeError);

    // Exact maxStepsPerUpdate boundary must reset accumulator so alpha stays in [0, 1)
    const boundaryClock = new FixedStepClock(0.125, 1.0, 2);
    const ran = boundaryClock.advance(0.375, () => {});
    expect(ran).toBe(2);
    expect(boundaryClock.alpha).toBe(0);
    expect(boundaryClock.alpha).toBeLessThan(1);
    expect(() => new FixedStepClock(0)).toThrow(RangeError);
    expect(() => new FixedStepClock(0.1, 1, 0)).toThrow(RangeError);
  });

  it('emits events in strict FIFO causal order even under re-entrant emit and listener mutation', () => {
    const bus = new SimEventBus();
    const seen: string[] = [];

    let unsubAdded: (() => void) | null = null;
    const unsubDash = bus.on('player_dashed', (e) => {
      seen.push(`dash:${e.tick}`);
      // Subscribe a new listener during emit; it must NOT fire for the current event
      if (!unsubAdded) {
        unsubAdded = bus.on('player_dashed', (ev) => seen.push(`late:${ev.tick}`));
      }
      // Re-entrant emit: must be delivered AFTER dash finishes on onAny
      bus.emit({ type: 'wick_triggered', tick: e.tick, wickId: 'night_walker', trigger: 'on_dash' });
    });

    bus.onAny((e) => seen.push(`any:${e.type}:${e.tick}`));

    bus.emit({ type: 'player_dashed', tick: 1, x: 0, y: 0, dirX: 1, dirY: 0 });
    expect(seen).toEqual([
      'dash:1',
      'any:player_dashed:1',
      'any:wick_triggered:1',
    ]);

    unsubDash();
    bus.emit({ type: 'player_dashed', tick: 2, x: 1, y: 0, dirX: 1, dirY: 0 });
    expect(seen).toEqual([
      'dash:1',
      'any:player_dashed:1',
      'any:wick_triggered:1',
      'late:2',
      'any:player_dashed:2',
    ]);

    expect(bus.drain()).toHaveLength(3);
    expect(bus.drain()).toHaveLength(0);

    bus.removeAllListeners();
    bus.emit({ type: 'player_dashed', tick: 3, x: 0, y: 0, dirX: 1, dirY: 0 });
    expect(seen).toHaveLength(5);
  });

  it('guards against cyclic infinite-emit loops via maxDispatchPerCycle and recovers cleanly', () => {
    const bus = new SimEventBus(64, 16);
    let cycleCalls = 0;

    const unsubCyclic = bus.on('wick_triggered', (e) => {
      cycleCalls += 1;
      bus.emit({
        type: 'wick_triggered',
        tick: e.tick,
        wickId: e.wickId,
        trigger: e.trigger,
      });
    });

    expect(() =>
      bus.emit({
        type: 'wick_triggered',
        tick: 1,
        wickId: 'loop_wick',
        trigger: 'on_dash',
      }),
    ).toThrow(/maxDispatchPerCycle \(16\)/);

    // Exactly 16 events were dispatched before the 17th tripped the guard
    expect(cycleCalls).toBe(16);

    // Unsubscribe the runaway listener and verify the bus recovered cleanly (dispatching=false, queue cleared)
    unsubCyclic();
    bus.clear();

    const recovered: number[] = [];
    bus.on('player_dashed', (e) => recovered.push(e.tick));
    bus.emit({ type: 'player_dashed', tick: 99, x: 10, y: 20, dirX: 1, dirY: 0 });

    expect(recovered).toEqual([99]);
    const drained = bus.drain();
    expect(drained).toHaveLength(1);
    expect(drained[0].type).toBe('player_dashed');
  });
});
