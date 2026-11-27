import { describe, expect, it } from 'vitest';
import type { InputFrame, SimEvent } from '../src/sim/contracts';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  serializeReplay,
} from '../src/sim/core';
import { CombatSim } from '../src/sim/combat';

const REPLAY_TICKS = 1800; // 30 seconds @ 60Hz

/**
 * Generate a deterministic, realistic 1800-tick player input script exercising:
 * - circular & figure-8 kiting
 * - cardinal & diagonal runs
 * - brief stand-still moments (facing-direction dash)
 * - periodic dashes spaced across recharge cycles
 */
function buildReplayInputScript(ticks: number): InputFrame[] {
  const frames: InputFrame[] = new Array(ticks);
  for (let t = 0; t < ticks; t++) {
    const phase = Math.floor(t / 180) % 5;
    let moveX = 0;
    let moveY = 0;

    if (phase === 0) {
      // Smooth circular kiting
      const angle = (t / 60) * 1.4;
      moveX = Math.cos(angle);
      moveY = Math.sin(angle);
    } else if (phase === 1) {
      // Crisp 8-way cardinal/diagonal weave
      const step = Math.floor(t / 30) % 4;
      moveX = step === 0 || step === 1 ? 1 : -1;
      moveY = step === 0 || step === 3 ? 1 : -1;
    } else if (phase === 2) {
      // Figure-8 pattern
      const s = (t / 60) * 1.8;
      moveX = Math.sin(s);
      moveY = Math.sin(s * 2) * 0.85;
    } else if (phase === 3) {
      // Periodic brief pause (every 60 ticks, pause 12 ticks to test facing-dir dash)
      if (t % 60 < 48) {
        moveX = t % 120 < 60 ? 1 : -1;
        moveY = 0;
      }
    } else {
      // Aggressive diagonal zigzag back toward center
      moveX = Math.cos(t * 0.09);
      moveY = Math.sin(t * 0.13);
    }

    // Periodic dashes roughly every 1.4s (85 ticks) and an occasional double-dash burst
    const dash = t > 0 && (t % 85 === 0 || t % 340 === 18);
    frames[t] = { moveX, moveY, dash };
  }
  return frames;
}

interface ReplayRunResult {
  checkpointHashes: number[];
  finalHash: number;
  events: SimEvent[];
  eventTypes: SimEvent['type'][];
}

function runReplay(sim: CombatSim, script: readonly InputFrame[]): ReplayRunResult {
  const checkpointHashes: number[] = [];
  const events: SimEvent[] = [];

  // Include initial night_started event
  events.push(...sim.events.drain());

  for (let t = 0; t < script.length; t++) {
    sim.step(script[t]);
    // Drain periodically (every 60 ticks) like a presentation loop, keeping frameQueue well below cap
    if ((t + 1) % 60 === 0) {
      events.push(...sim.events.drain());
    }
    if ((t + 1) % 300 === 0) {
      checkpointHashes.push(sim.getStateHash());
    }
  }
  events.push(...sim.events.drain());

  return {
    checkpointHashes,
    finalHash: sim.getStateHash(),
    events,
    eventTypes: events.map((e) => e.type),
  };
}

describe('Determinism & Replay Verification (1800 ticks / 30s)', () => {
  const script = buildReplayInputScript(REPLAY_TICKS);

  it('produces bit-identical hashes, state snapshots, entities, and events for identical seeds', () => {
    const seed = 'inkwick-replay-seed-42';
    const simA = new CombatSim({ seed });
    const simB = new CombatSim({ seed });

    const resA = runReplay(simA, script);
    const resB = runReplay(simB, script);

    const snapA = simA.getSnapshot();
    const snapB = simB.getSnapshot();

    // Ensure non-trivial combat actually occurred during the 30s run
    expect(snapA.tick).toBeGreaterThan(0);
    expect(resA.eventTypes.filter((t) => t === 'player_dashed').length).toBeGreaterThan(5);
    expect(resA.eventTypes.filter((t) => t === 'weapon_fired').length).toBeGreaterThan(5);
    expect(snapA.killsThisRun).toBeGreaterThan(0);

    // Bit-identical state hashes across every 300-tick checkpoint and final tick
    expect(resA.checkpointHashes).toEqual(resB.checkpointHashes);
    expect(resA.finalHash).toBe(resB.finalHash);
    expect(simA.rng.getState()).toBe(simB.rng.getState());

    // Exact final player state & economy/kill counters
    expect(snapA.tick).toBe(snapB.tick);
    expect(snapA.phase).toBe(snapB.phase);
    expect(snapA.nightTimeRemaining).toBe(snapB.nightTimeRemaining);
    expect(snapA.player.x).toBe(snapB.player.x);
    expect(snapA.player.y).toBe(snapB.player.y);
    expect(snapA.player.vx).toBe(snapB.player.vx);
    expect(snapA.player.vy).toBe(snapB.player.vy);
    expect(snapA.player.hp).toBe(snapB.player.hp);
    expect(snapA.player.dashCharges).toBe(snapB.player.dashCharges);
    expect(snapA.player.dashRechargeTimer).toBe(snapB.player.dashRechargeTimer);
    expect(snapA.inkDrops).toBe(snapB.inkDrops);
    expect(snapA.killsThisRun).toBe(snapB.killsThisRun);
    expect(snapA.killsThisNight).toBe(snapB.killsThisNight);

    // Exact enemy count & coordinates/HP
    expect(snapA.enemies.length).toBe(snapB.enemies.length);
    expect(snapA.enemies.map((e) => ({ id: e.id, x: e.x, y: e.y, hp: e.hp }))).toEqual(
      snapB.enemies.map((e) => ({ id: e.id, x: e.x, y: e.y, hp: e.hp })),
    );

    // Exact drop count & positions
    expect(snapA.drops.length).toBe(snapB.drops.length);
    expect(snapA.drops.map((d) => ({ id: d.id, x: d.x, y: d.y, value: d.value }))).toEqual(
      snapB.drops.map((d) => ({ id: d.id, x: d.x, y: d.y, value: d.value })),
    );

    // Exact drained event count, types, and full payload log
    expect(resA.events.length).toBe(resB.events.length);
    expect(resA.eventTypes).toEqual(resB.eventTypes);
    expect(resA.events).toEqual(resB.events);
  });

  it('diverges cleanly when run with different seeds under the same input stream', () => {
    const sim1 = new CombatSim({ seed: 'inkwick-seed-alpha' });
    const sim2 = new CombatSim({ seed: 'inkwick-seed-beta' });

    const res1 = runReplay(sim1, script);
    const res2 = runReplay(sim2, script);

    expect(res1.finalHash).not.toBe(res2.finalHash);
    expect(sim1.rng.getState()).not.toBe(sim2.rng.getState());
  });

  it('produces identical initial and post-replay state after sim.reset() as a brand-new CombatSim', () => {
    const seed = 'inkwick-reset-verify';
    const simReused = new CombatSim({ seed });

    // Dirty the simulator state by running a full 1800-tick session
    runReplay(simReused, script);
    expect(simReused.getSnapshot().tick).toBeGreaterThan(0);

    // Reset back to pristine Night 1 with the original seed
    simReused.reset();
    const simFresh = new CombatSim({ seed });

    // Immediate post-reset equivalence (hash, RNG state, full snapshot, initial events)
    expect(simReused.getStateHash()).toBe(simFresh.getStateHash());
    expect(simReused.rng.getState()).toBe(simFresh.rng.getState());
    expect(simReused.getSnapshot()).toEqual(simFresh.getSnapshot());

    // Re-running the full 1800-tick input script after reset must match the brand-new instance bit-for-bit
    const resReset = runReplay(simReused, script);
    const resFresh = runReplay(simFresh, script);

    expect(resReset.checkpointHashes).toEqual(resFresh.checkpointHashes);
    expect(resReset.finalHash).toBe(resFresh.finalHash);
    expect(simReused.getSnapshot()).toEqual(simFresh.getSnapshot());
    expect(resReset.events).toEqual(resFresh.events);

    // Also verify reset(newSeed) matches a brand-new CombatSim(newSeed)
    const newSeed = 20261127;
    simReused.reset(newSeed);
    const simNewSeed = new CombatSim({ seed: newSeed });
    expect(simReused.getStateHash()).toBe(simNewSeed.getStateHash());

    const shortScript = script.slice(0, 600);
    const r1 = runReplay(simReused, shortScript);
    const r2 = runReplay(simNewSeed, shortScript);
    expect(r1.finalHash).toBe(r2.finalHash);
    expect(r1.events).toEqual(r2.events);
  });
});

describe('ReplayRecorder, ReplayPlayer & Serialization', () => {
  it('delta-compresses held axes while preserving edge-triggered dashes, casts, rewind, and fromRecording', () => {
    const recorder = new ReplayRecorder('delta-seed', 'book_burner');
    const originalFrames: InputFrame[] = [];

    // 200 ticks with long stretches of constant held axes plus sparse dashes & card casts
    for (let tick = 1; tick <= 200; tick++) {
      let frame: InputFrame;
      if (tick <= 60) {
        frame = {
          moveX: 1,
          moveY: 0,
          dash: tick === 30,
          ...(tick === 50 ? { castIndices: [0, 2, 4] } : {}),
        };
      } else if (tick <= 120) {
        frame = { moveX: 0, moveY: -1, dash: false };
      } else {
        frame = { moveX: 0, moveY: 0, dash: tick === 160 };
      }
      originalFrames.push(frame);
      recorder.record(tick, frame);
    }

    const recording = recorder.snapshot();
    expect(recording.version).toBe(1);
    expect(recording.seed).toBe('delta-seed');
    expect(recording.walkerId).toBe('book_burner');
    expect(recording.totalTicks).toBe(200);
    // Exact delta-compressed entries: tick 1 (axis), 30 (dash), 50 (cast), 61 (axis), 121 (axis), 160 (dash)
    expect(recording.entries).toHaveLength(6);
    expect(recording.entries.map((e) => e.tick)).toEqual([1, 30, 50, 61, 121, 160]);

    // Playback must reconstruct all 200 ticks faithfully
    const player = new ReplayPlayer(recording);
    expect(player.getTotalTicks()).toBe(200);
    expect(player.isComplete(199)).toBe(false);
    expect(player.isComplete(200)).toBe(true);

    for (let tick = 1; tick <= 200; tick++) {
      const expected = originalFrames[tick - 1];
      const actual = player.getInputForTick(tick);
      expect(actual.moveX).toBe(expected.moveX);
      expect(actual.moveY).toBe(expected.moveY);
      expect(actual.dash).toBe(expected.dash);
      expect(actual.castIndices).toEqual(expected.castIndices);
    }

    // Rewinding to an earlier tick resets cursor cleanly
    expect(player.getInputForTick(30)).toEqual({ moveX: 1, moveY: 0, dash: true });
    expect(player.getInputForTick(50)).toEqual({
      moveX: 1,
      moveY: 0,
      dash: false,
      castIndices: [0, 2, 4],
    });
    expect(player.getInputForTick(51)).toEqual({ moveX: 1, moveY: 0, dash: false });

    // ReplayRecorder.fromRecording preserves lastMoveX/Y delta tracking
    const resumed = ReplayRecorder.fromRecording(recording);
    // Tick 201 repeats (0, 0) without dash/cast -> must NOT append a redundant entry
    resumed.record(201, { moveX: 0, moveY: 0, dash: false });
    expect(resumed.snapshot().entries).toHaveLength(6);
    expect(resumed.getTotalTicks()).toBe(201);
    // Tick 202 changes axis -> appends 1 entry
    resumed.record(202, { moveX: -1, moveY: 1, dash: false });
    expect(resumed.snapshot().entries).toHaveLength(7);
  });

  it('round-trips recordings through serializeReplay / parseReplay and rejects malformed payloads', () => {
    const recorder = new ReplayRecorder('json-roundtrip-seed', 'frost_wanderer');
    recorder.record(1, { moveX: 1, moveY: 0, dash: false });
    recorder.record(15, { moveX: 1, moveY: 0, dash: true });
    recorder.record(40, { moveX: 0, moveY: 1, dash: false, castIndices: [1, 3] });
    recorder.record(90, { moveX: 0, moveY: 0, dash: false });

    const original = recorder.snapshot();
    const json = serializeReplay(original);
    const parsed = parseReplay(json);

    expect(parsed).toEqual(original);

    // Defensive isolation: mutating parsed does not affect original
    parsed.entries.push({ tick: 99, moveX: 0, moveY: 0 });
    expect(original.entries).toHaveLength(4);

    // Malformed JSON and schema violations must all throw
    const invalidInputs: readonly string[] = [
      '{not-valid-json',
      '[]',
      'null',
      '42',
      JSON.stringify({ ...original, version: 2 }),
      JSON.stringify({ ...original, seed: '' }),
      JSON.stringify({ ...original, seed: 12345 }),
      JSON.stringify({ ...original, walkerId: 'unknown_walker' }),
      JSON.stringify({ ...original, totalTicks: -1 }),
      JSON.stringify({ ...original, totalTicks: 12.5 }),
      JSON.stringify({ ...original, entries: 'not-an-array' }),
      JSON.stringify({
        ...original,
        entries: [
          { tick: 20, moveX: 1, moveY: 0 },
          { tick: 10, moveX: 0, moveY: 0 },
        ],
      }),
      JSON.stringify({
        ...original,
        entries: [{ tick: 1, moveX: 'bad', moveY: 0 }],
      }),
      JSON.stringify({
        ...original,
        entries: [{ tick: 1, moveX: 0, moveY: null }],
      }),
      JSON.stringify({
        ...original,
        entries: [{ tick: 1, moveX: 0, moveY: 0, dash: 'yes' }],
      }),
      JSON.stringify({
        ...original,
        entries: [{ tick: 1, moveX: 0, moveY: 0, castIndices: [-1] }],
      }),
      JSON.stringify({
        ...original,
        entries: [{ tick: 1, moveX: 0, moveY: 0, castIndices: [1.5] }],
      }),
    ];

    for (const bad of invalidInputs) {
      expect(() => parseReplay(bad)).toThrow();
    }
  });

  it('replays a recorded live CombatSim session via ReplayPlayer with identical hash, snapshot, and events', () => {
    const seed = 'live-record-playback-2026';
    const walkerId = 'lantern_bearer' as const;
    const totalTicks = 1800;

    // 1) Live run with stepped keyboard-like input (ideal for testing delta compression + CombatSim)
    const liveSim = new CombatSim({ seed, walkerId });
    const recorder = new ReplayRecorder(seed, walkerId);
    const liveEvents: SimEvent[] = [...liveSim.events.drain()];
    const liveCheckpoints: number[] = [];

    const dirs: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
      [0, -1],
      [0, 0],
    ];

    for (let tick = 1; tick <= totalTicks; tick++) {
      const [moveX, moveY] = dirs[Math.floor((tick - 1) / 45) % dirs.length];
      const dash = tick % 95 === 0;
      const input: InputFrame = { moveX, moveY, dash };

      recorder.record(tick, input);
      liveSim.step(input);

      if (tick % 60 === 0) {
        liveEvents.push(...liveSim.events.drain());
      }
      if (tick % 300 === 0) {
        liveCheckpoints.push(liveSim.getStateHash());
      }
    }
    liveEvents.push(...liveSim.events.drain());

    const liveHash = liveSim.getStateHash();
    const liveSnap = liveSim.getSnapshot();
    const recording = recorder.snapshot();

    // Verify genuine delta compression (< 100 entries for 1800 ticks) and active combat
    expect(recording.totalTicks).toBe(totalTicks);
    expect(recording.entries.length).toBeLessThan(100);
    expect(liveSnap.killsThisRun).toBeGreaterThan(0);

    // 2) Serialize -> Parse -> Playback on a brand-new CombatSim via ReplayPlayer
    const serialized = serializeReplay(recording);
    const parsed = parseReplay(serialized);
    const player = new ReplayPlayer(parsed);

    const replaySim = new CombatSim({ seed: parsed.seed, walkerId: parsed.walkerId });
    const replayEvents: SimEvent[] = [...replaySim.events.drain()];
    const replayCheckpoints: number[] = [];

    for (let tick = 1; tick <= player.getTotalTicks(); tick++) {
      const input = player.getInputForTick(tick);
      replaySim.step(input);

      if (tick % 60 === 0) {
        replayEvents.push(...replaySim.events.drain());
      }
      if (tick % 300 === 0) {
        replayCheckpoints.push(replaySim.getStateHash());
      }
    }
    replayEvents.push(...replaySim.events.drain());

    expect(player.isComplete(totalTicks)).toBe(true);
    expect(replayCheckpoints).toEqual(liveCheckpoints);
    expect(replaySim.getStateHash()).toBe(liveHash);
    expect(replaySim.rng.getState()).toBe(liveSim.rng.getState());
    expect(replaySim.getSnapshot()).toEqual(liveSnap);
    expect(replayEvents).toEqual(liveEvents);
  });

  it('rejects duplicate entry ticks, out-of-range entry ticks, and non-monotonic/invalid nextNightTicks in parseReplay()', () => {
    const base = {
      version: 1,
      seed: 'neg-validation-seed',
      walkerId: 'lantern_bearer',
      totalTicks: 100,
      entries: [{ tick: 10, moveX: 1, moveY: 0 }],
    };

    // Duplicate entry ticks
    expect(() =>
      parseReplay(
        JSON.stringify({
          ...base,
          entries: [
            { tick: 10, moveX: 1, moveY: 0 },
            { tick: 10, moveX: 0, moveY: 1 },
          ],
        }),
      ),
    ).toThrow(/Invalid replay entry tick/);

    // Out-of-range entry.tick > totalTicks
    expect(() =>
      parseReplay(
        JSON.stringify({
          ...base,
          totalTicks: 50,
          entries: [{ tick: 51, moveX: 1, moveY: 0 }],
        }),
      ),
    ).toThrow(/Invalid replay entry tick/);

    // Non-monotonic nextNightTicks (decreasing)
    expect(() =>
      parseReplay(
        JSON.stringify({
          ...base,
          nextNightTicks: [80, 40],
        }),
      ),
    ).toThrow(/Invalid replay nextNightTicks/);

    // Non-monotonic nextNightTicks (duplicate)
    expect(() =>
      parseReplay(
        JSON.stringify({
          ...base,
          nextNightTicks: [50, 50],
        }),
      ),
    ).toThrow(/Invalid replay nextNightTicks/);

    // Out-of-range nextNightTicks > totalTicks
    expect(() =>
      parseReplay(
        JSON.stringify({
          ...base,
          totalTicks: 100,
          nextNightTicks: [101],
        }),
      ),
    ).toThrow(/Invalid replay nextNightTicks/);

    // Non-array, negative, and non-integer nextNightTicks
    expect(() =>
      parseReplay(JSON.stringify({ ...base, nextNightTicks: '50' })),
    ).toThrow(/nextNightTicks must be an array/);
    expect(() =>
      parseReplay(JSON.stringify({ ...base, nextNightTicks: [-1] })),
    ).toThrow(/Invalid replay nextNightTicks/);
    expect(() =>
      parseReplay(JSON.stringify({ ...base, nextNightTicks: [12.5] })),
    ).toThrow(/Invalid replay nextNightTicks/);
  });

  it('round-trips multi-night recordNextNight() + shouldAdvanceNight() across Night 1 -> Night 2 with identical Night 2 stateHash', () => {
    const seed = 'multi-night-replay-seed';
    const walkerId = 'lantern_bearer' as const;
    const simOpts = {
      seed,
      walkerId,
      startingStats: { maxHp: 1000 },
    };

    const night2DurationTicks = 600; // 10 seconds of Night 2 combat
    const dirs: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ];
    const inputForTick = (tick: number): InputFrame => {
      const [moveX, moveY] = dirs[Math.floor((tick - 1) / 60) % dirs.length];
      return { moveX, moveY, dash: tick % 110 === 0 };
    };

    // 1) Live multi-night run: complete full Night 1 (2700 ticks) -> transition -> 600 ticks of Night 2
    const liveSim = new CombatSim(simOpts);
    const recorder = new ReplayRecorder(seed, walkerId);
    const liveEvents: SimEvent[] = [...liveSim.events.drain()];

    let tick = 0;
    while (liveSim.getSnapshot().phase === 'combat' && tick < 3000) {
      tick += 1;
      const input = inputForTick(tick);
      recorder.record(tick, input);
      liveSim.step(input);
      if (tick % 60 === 0) {
        liveEvents.push(...liveSim.events.drain());
      }
    }
    liveEvents.push(...liveSim.events.drain());

    expect(liveSim.getSnapshot().phase).toBe('shop');
    expect(liveSim.getSnapshot().night).toBe(1);
    const transitionTick = liveSim.getSnapshot().tick;
    expect(transitionTick).toBe(2700);
    const liveNight1EndHash = liveSim.getStateHash();

    // Record inter-night transition and advance live sim to Night 2
    recorder.recordNextNight(transitionTick);
    liveSim.startNextNight();
    liveEvents.push(...liveSim.events.drain());

    expect(liveSim.getSnapshot().night).toBe(2);
    expect(liveSim.getSnapshot().phase).toBe('combat');
    const liveNight2StartHash = liveSim.getStateHash();

    // Run 600 ticks of Night 2
    for (let i = 0; i < night2DurationTicks; i++) {
      tick += 1;
      const input = inputForTick(tick);
      recorder.record(tick, input);
      liveSim.step(input);
      if (tick % 60 === 0) {
        liveEvents.push(...liveSim.events.drain());
      }
    }
    liveEvents.push(...liveSim.events.drain());

    const liveNight2EndHash = liveSim.getStateHash();
    const liveNight2Snap = liveSim.getSnapshot();
    const recording = recorder.snapshot();

    expect(recording.totalTicks).toBe(transitionTick + night2DurationTicks);
    expect(recording.nextNightTicks).toEqual([transitionTick]);

    // 2) Serialize -> Parse -> verify fromRecording() preserves nextNightTicks
    const parsed = parseReplay(serializeReplay(recording));
    expect(parsed).toEqual(recording);
    expect(ReplayRecorder.fromRecording(parsed).snapshot()).toEqual(parsed);

    // 3) Replay via ReplayPlayer on a brand-new CombatSim
    const player = new ReplayPlayer(parsed);
    const replaySim = new CombatSim(simOpts);
    const replayEvents: SimEvent[] = [...replaySim.events.drain()];

    let replayNight1EndHash = 0;
    let replayNight2StartHash = 0;

    for (let t = 1; t <= player.getTotalTicks(); t++) {
      const input = player.getInputForTick(t);
      replaySim.step(input);

      if (t % 60 === 0) {
        replayEvents.push(...replaySim.events.drain());
      }

      if (t < transitionTick) {
        expect(player.hasPendingNextNight(t)).toBe(false);
        expect(player.shouldAdvanceNight(t)).toBe(false);
      }

      if (replaySim.getSnapshot().phase === 'shop') {
        expect(player.hasPendingNextNight(t)).toBe(true);
        replayNight1EndHash = replaySim.getStateHash();
        expect(player.shouldAdvanceNight(t)).toBe(true);
        // Consumed: second query at the same tick must return false
        expect(player.shouldAdvanceNight(t)).toBe(false);

        replaySim.startNextNight();
        replayEvents.push(...replaySim.events.drain());
        replayNight2StartHash = replaySim.getStateHash();
      }
    }
    replayEvents.push(...replaySim.events.drain());

    expect(player.isComplete(parsed.totalTicks)).toBe(true);
    expect(replayNight1EndHash).toBe(liveNight1EndHash);
    expect(replayNight2StartHash).toBe(liveNight2StartHash);
    expect(replaySim.getSnapshot().night).toBe(2);
    expect(replaySim.getStateHash()).toBe(liveNight2EndHash);
    expect(replaySim.rng.getState()).toBe(liveSim.rng.getState());
    expect(replaySim.getSnapshot()).toEqual(liveNight2Snap);
    expect(replayEvents).toEqual(liveEvents);

    // Rewinding before transitionTick restores nextNightCursor
    player.getInputForTick(100);
    expect(player.hasPendingNextNight(100)).toBe(false);
    expect(player.hasPendingNextNight(transitionTick)).toBe(true);
  });
});
