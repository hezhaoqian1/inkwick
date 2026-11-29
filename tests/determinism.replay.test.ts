import { describe, expect, it } from 'vitest';
import type {
  ElementType,
  InputFrame,
  SimEvent,
  WeaponInstance,
  WickState,
} from '../src/sim/contracts';
import {
  parseReplay,
  ReplayPlayer,
  ReplayRecorder,
  SeededRng,
  serializeReplay,
  type ReplayInitialSetup,
} from '../src/sim/core';
import { CardEngine } from '../src/sim/cards';
import { CombatSim, getNightDurationSec } from '../src/sim/combat';
import {
  buyDuplicateCard,
  buyDyeCardElement,
  buyShelfItem,
  buyTuneCardRank,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  type ShopPlayerSnapshot,
} from '../src/sim/shop';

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

  it('replays Night 1 -> Night 2 -> Night 3 with real ShopEngine purchases, wick reorder, dye/tune/duplicate & consumeNightTransition bit-identically', () => {
    const seed = 'multi-night-shop-replay-2026';
    const walkerId = 'lantern_bearer' as const;
    const initialSetup: ReplayInitialSetup = {
      night: 1,
      startingStats: {
        maxHp: 2000,
        pickupRange: 420,
        damagePct: 2.2,
      },
      startingWeapons: [
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
      ],
      startingWicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      ],
    };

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
    const buildInput = (sim: CombatSim, tick: number): InputFrame => {
      const [moveX, moveY] = dirs[Math.floor((tick - 1) / 45) % dirs.length];
      const dash = tick % 95 === 0;
      const cards = sim.getCardState();
      // Periodically cast 2-3 cards when ready so deck edits & wick order genuinely affect combat RNG/damage
      const shouldCast =
        tick % 120 === 0 &&
        cards.castCooldownRemaining <= 0 &&
        cards.hand.length >= 3;
      return shouldCast
        ? { moveX, moveY, dash, castIndices: [0, 1, 2] }
        : { moveX, moveY, dash };
    };

    // Helper: execute real Night Market actions via ShopEngine and return final ShopPlayerSnapshot
    const runNightMarketSession = (
      night: number,
      playerStart: ShopPlayerSnapshot,
      doDuplicate: boolean,
    ): ShopPlayerSnapshot => {
      const shopRng = new SeededRng(`${seed}:shop:n${night}`);
      let shopState = openNightShop(night, playerStart, [], shopRng);
      let player = playerStart;

      // 1) Buy at least two shelf items via real buyShelfItem while reserving ink for deck edits below
      const deckServiceReserve = doDuplicate ? 50 : 28;
      const wantedCategories = ['weapon', 'wick', 'item', 'card_pack', 'manual'] as const;
      let shelfPurchases = 0;
      for (const cat of wantedCategories) {
        const slot = shopState.slots.find((s) => !s.sold && s.category === cat);
        if (!slot) continue;
        if (shelfPurchases >= 2 && player.inkDrops - slot.price < deckServiceReserve) {
          continue;
        }
        const buyRes = buyShelfItem(shopState, player, slot.slotIndex, shopRng);
        if (!buyRes.ok) continue;
        shopState = buyRes.state;
        player = buyRes.player;
        shelfPurchases += 1;

        if (shopState.pendingCardPack) {
          const pickRes = pickCardFromPack(shopState, player, 0);
          expect(pickRes.ok).toBe(true);
          shopState = pickRes.state;
          player = pickRes.player;
        }
        if (shopState.pendingManualPack) {
          const pickRes = pickManualFromPack(shopState, player, 0);
          expect(pickRes.ok).toBe(true);
          shopState = pickRes.state;
          player = pickRes.player;
        }
      }
      expect(shelfPurchases).toBeGreaterThanOrEqual(2);

      // 2) Reorder equipped wicks (changes left-to-right scoring pipeline order)
      expect(player.wicks.length).toBeGreaterThanOrEqual(2);
      const reorderRes = reorderWicks(player, 0, player.wicks.length - 1);
      expect(reorderRes.ok).toBe(true);
      player = reorderRes.player;

      // 3) Dye a deck card to a different element (exercises dyeCountThisRun persistence)
      const dyeTarget = player.deck[0]!;
      const nextElement: ElementType =
        dyeTarget.element === 'ember' ? 'frost' : 'ember';
      const dyeRes = buyDyeCardElement(shopState, player, dyeTarget.id, nextElement);
      expect(dyeRes.ok).toBe(true);
      shopState = dyeRes.state;
      player = dyeRes.player;

      // 4) Tune a deck card rank by +1 or -1 (exercises tuneCountThisRun persistence)
      const tuneTarget = player.deck[1]!;
      const delta: 1 | -1 = tuneTarget.rank < 10 ? 1 : -1;
      const tuneRes = buyTuneCardRank(shopState, player, tuneTarget.id, delta);
      expect(tuneRes.ok).toBe(true);
      shopState = tuneRes.state;
      player = tuneRes.player;

      // 5) On Night 2, also duplicate a card (exercises duplicateCountThisRun + nextCardSeq)
      if (doDuplicate) {
        const dupTarget = player.deck[2]!;
        const dupRes = buyDuplicateCard(shopState, player, dupTarget.id, shopRng);
        expect(dupRes.ok).toBe(true);
        shopState = dupRes.state;
        player = dupRes.player;
      }

      // Keep the blind non-kiting replay dummy alive across Night 2/3 after ShopEngine item stat recomputation
      return {
        ...player,
        stats: {
          ...player.stats,
          maxHp: Math.max(player.stats.maxHp, 2000),
        },
      };
    };

    // --- 1) Live multi-night run: Night 1 -> Shop 1 -> Night 2 -> Shop 2 -> Night 3 (600 ticks) ---
    const liveSim = new CombatSim({
      seed,
      walkerId,
      night: initialSetup.night,
      startingStats: initialSetup.startingStats,
      startingWeapons: initialSetup.startingWeapons,
      startingWicks: initialSetup.startingWicks,
    });
    const recorder = new ReplayRecorder(seed, walkerId, initialSetup);
    const liveEvents: SimEvent[] = [...liveSim.events.drain()];
    const liveBoundaryHashes: number[] = [];

    let tick = 0;

    // Night 1 full combat
    while (liveSim.getSnapshot().phase === 'combat' && tick < 4000) {
      tick += 1;
      const input = buildInput(liveSim, tick);
      recorder.record(tick, input);
      liveSim.step(input);
      if (tick % 60 === 0) liveEvents.push(...liveSim.events.drain());
    }
    liveEvents.push(...liveSim.events.drain());
    expect(liveSim.getSnapshot().phase).toBe('shop');
    expect(liveSim.getSnapshot().night).toBe(1);
    const night1EndTick = liveSim.getSnapshot().tick;
    liveBoundaryHashes.push(liveSim.getStateHash());

    // Night 1 Market
    const preShop1 = liveSim.getShopPlayerSnapshot();
    expect(preShop1.inkDrops).toBeGreaterThan(80);
    const postShop1 = runNightMarketSession(1, preShop1, false);
    expect(postShop1.dyeCountThisRun).toBe(1);
    expect(postShop1.tuneCountThisRun).toBe(1);
    liveSim.applyShopSnapshot(postShop1);
    recorder.recordNextNight(night1EndTick, postShop1);
    liveSim.startNextNight();
    liveEvents.push(...liveSim.events.drain());
    expect(liveSim.getSnapshot().night).toBe(2);
    liveBoundaryHashes.push(liveSim.getStateHash());

    // Night 2 full combat
    while (liveSim.getSnapshot().phase === 'combat' && tick < 8000) {
      tick += 1;
      const input = buildInput(liveSim, tick);
      recorder.record(tick, input);
      liveSim.step(input);
      if (tick % 60 === 0) liveEvents.push(...liveSim.events.drain());
    }
    liveEvents.push(...liveSim.events.drain());
    expect(liveSim.getSnapshot().phase).toBe('shop');
    expect(liveSim.getSnapshot().night).toBe(2);
    const night2EndTick = liveSim.getSnapshot().tick;
    liveBoundaryHashes.push(liveSim.getStateHash());

    // Night 2 Market: verify CombatSim persisted Night 1 dye/tune counts losslessly
    const preShop2 = liveSim.getShopPlayerSnapshot();
    expect(preShop2.dyeCountThisRun).toBe(1);
    expect(preShop2.tuneCountThisRun).toBe(1);
    expect(preShop2.duplicateCountThisRun).toBe(0);
    const postShop2 = runNightMarketSession(2, preShop2, true);
    expect(postShop2.dyeCountThisRun).toBe(2);
    expect(postShop2.tuneCountThisRun).toBe(2);
    expect(postShop2.duplicateCountThisRun).toBe(1);
    liveSim.applyShopSnapshot(postShop2);
    recorder.recordNextNight(night2EndTick, postShop2);
    liveSim.startNextNight();
    liveEvents.push(...liveSim.events.drain());
    expect(liveSim.getSnapshot().night).toBe(3);
    liveBoundaryHashes.push(liveSim.getStateHash());

    // Night 3: 600 ticks (10s) of combat with mutated build, deck, and wicks
    const night3Ticks = 600;
    for (let i = 0; i < night3Ticks; i++) {
      tick += 1;
      const input = buildInput(liveSim, tick);
      recorder.record(tick, input);
      liveSim.step(input);
      if (tick % 60 === 0) liveEvents.push(...liveSim.events.drain());
    }
    liveEvents.push(...liveSim.events.drain());

    const liveFinalHash = liveSim.getStateHash();
    const liveFinalRng = liveSim.rng.getState();
    const liveFinalSnap = liveSim.getSnapshot();
    const liveFinalShopSnap = liveSim.getShopPlayerSnapshot();
    const recording = recorder.snapshot();

    expect(recording.nextNightTicks).toEqual([night1EndTick, night2EndTick]);
    expect(recording.shopTransitions).toHaveLength(2);
    expect(recording.shopTransitions?.map((t) => t.tick)).toEqual([
      night1EndTick,
      night2EndTick,
    ]);
    expect(liveFinalSnap.cards.castsThisRun).toBeGreaterThan(5);
    expect(liveFinalShopSnap.deck.length).toBeGreaterThanOrEqual(41);
    expect(liveFinalShopSnap.dyeCountThisRun).toBe(2);
    expect(liveFinalShopSnap.tuneCountThisRun).toBe(2);
    expect(liveFinalShopSnap.duplicateCountThisRun).toBe(1);

    // --- 2) Serialize -> Parse JSON -> Verify fromRecording() round-trip ---
    const json = serializeReplay(recording);
    const parsed = parseReplay(json);
    expect(parsed).toEqual(recording);
    expect(ReplayRecorder.fromRecording(parsed).snapshot()).toEqual(parsed);

    // --- 3) Replay from tick 0 on a brand-new CombatSim using consumeNightTransition() ---
    const player = new ReplayPlayer(parsed);
    const setup = player.getInitialSetup();
    expect(setup).toEqual(initialSetup);

    const replaySim = new CombatSim({
      seed: parsed.seed,
      walkerId: parsed.walkerId,
      night: setup?.night,
      startingStats: setup?.startingStats,
      startingWeapons: setup?.startingWeapons,
      startingWicks: setup?.startingWicks,
    });
    const replayEvents: SimEvent[] = [...replaySim.events.drain()];
    const replayBoundaryHashes: number[] = [];

    for (let t = 1; t <= player.getTotalTicks(); t++) {
      const input = player.getInputForTick(t);
      replaySim.step(input);
      if (t % 60 === 0) replayEvents.push(...replaySim.events.drain());

      if (replaySim.getSnapshot().phase === 'shop') {
        replayBoundaryHashes.push(replaySim.getStateHash());
        const transition = player.consumeNightTransition(t);
        expect(transition.advance).toBe(true);
        expect(transition.shopSnapshot).toBeDefined();
        // Consumed atomically: immediate second query returns advance=false
        expect(player.consumeNightTransition(t)).toEqual({ advance: false });

        replaySim.applyShopSnapshot(transition.shopSnapshot!);
        replaySim.startNextNight();
        replayEvents.push(...replaySim.events.drain());
        replayBoundaryHashes.push(replaySim.getStateHash());
      }
    }
    replayEvents.push(...replaySim.events.drain());

    // Bit-identical verification across all boundaries and final Night 3 state
    expect(player.isComplete(parsed.totalTicks)).toBe(true);
    expect(replayBoundaryHashes).toEqual(liveBoundaryHashes);
    expect(replaySim.getStateHash()).toBe(liveFinalHash);
    expect(replaySim.rng.getState()).toBe(liveFinalRng);
    expect(replaySim.getSnapshot().night).toBe(3);
    expect(replaySim.getSnapshot().player.stats).toEqual(liveFinalSnap.player.stats);
    expect(replaySim.getSnapshot().player.weapons).toEqual(liveFinalSnap.player.weapons);
    expect(replaySim.getSnapshot().wicks).toEqual(liveFinalSnap.wicks);
    expect(replaySim.getDeck()).toEqual(liveSim.getDeck());
    expect(replaySim.getSnapshot().inkDrops).toBe(liveFinalSnap.inkDrops);
    expect(replaySim.getShopPlayerSnapshot()).toEqual(liveFinalShopSnap);
    expect(replaySim.getSnapshot().enemies).toEqual(liveFinalSnap.enemies);
    expect(replayEvents).toEqual(liveEvents);

    // --- 4) Also verify liveSim.reset() clears dye/tune/duplicate counts & reproduces the same replay ---
    liveSim.reset();
    expect(liveSim.getShopPlayerSnapshot().dyeCountThisRun).toBe(0);
    expect(liveSim.getShopPlayerSnapshot().tuneCountThisRun).toBe(0);
    expect(liveSim.getShopPlayerSnapshot().duplicateCountThisRun).toBe(0);
    player.reset();
    for (let t = 1; t <= player.getTotalTicks(); t++) {
      liveSim.step(player.getInputForTick(t));
      if (liveSim.getSnapshot().phase === 'shop') {
        const tr = player.consumeNightTransition(t);
        expect(tr.advance).toBe(true);
        if (tr.shopSnapshot) liveSim.applyShopSnapshot(tr.shopSnapshot);
        liveSim.startNextNight();
      }
    }
    expect(liveSim.getStateHash()).toBe(liveFinalHash);
    expect(liveSim.rng.getState()).toBe(liveFinalRng);

    // Rewinding via getInputForTick restores nextNightCursor & yields fresh cloned shopSnapshot
    player.getInputForTick(100);
    const rewound = player.consumeNightTransition(night1EndTick);
    expect(rewound.advance).toBe(true);
    expect(rewound.shopSnapshot).toEqual(postShop1);
    // Mutating returned snapshot must not corrupt internal replay state
    (rewound.shopSnapshot!.weapons as WeaponInstance[]).push({
      id: 'bronze_bell',
      tier: 4,
      cooldownRemaining: 0,
    });
    player.getInputForTick(50);
    expect(player.consumeNightTransition(night1EndTick).shopSnapshot).toEqual(postShop1);
  });

  it('preserves initial night=7 on CombatSim.reset() and reproduces bit-identical Night 7 Boss replay hash', () => {
    const seed = 'night7-boss-reset-replay';
    const walkerId = 'book_burner' as const;
    const startingWeapons: WeaponInstance[] = [
      { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
      { id: 'paper_umbrella', tier: 2, cooldownRemaining: 0 },
      { id: 'lantern_flame', tier: 2, cooldownRemaining: 0 },
    ];
    const startingWicks: WickState[] = [
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 4 },
      {
        id: 'wick_dual_ember_frost',
        sect: 'ember',
        secondarySect: 'frost',
        stacks: 2,
      },
    ];
    const initialSetup: ReplayInitialSetup = {
      night: 7,
      startingStats: { maxHp: 1500, damagePct: 1.5 },
      startingWeapons,
      startingWicks,
    };

    const sim = new CombatSim({
      seed,
      walkerId,
      night: 7,
      startingStats: initialSetup.startingStats,
      startingWeapons,
      startingWicks,
    });
    const recorder = new ReplayRecorder(seed, walkerId, initialSetup);

    // Mutate caller's input arrays after construction to verify defensive deep cloning
    startingWeapons[0]!.tier = 1;
    startingWeapons.push({ id: 'ink_bolt', tier: 4, cooldownRemaining: 0 });
    startingWicks[0]!.stacks = 999;

    const totalTicks = 900; // 15s: crosses Boss spawn at tick 180 and exercises Boss attacks
    const liveEvents: SimEvent[] = [...sim.events.drain()];
    const liveCheckpoints: number[] = [];

    for (let tick = 1; tick <= totalTicks; tick++) {
      const angle = (tick / 60) * 1.6;
      const cards = sim.getCardState();
      const input: InputFrame = {
        moveX: Math.cos(angle),
        moveY: Math.sin(angle),
        dash: tick % 90 === 0,
        ...(tick % 150 === 0 &&
        cards.castCooldownRemaining <= 0 &&
        cards.hand.length >= 2
          ? { castIndices: [0, 1] }
          : {}),
      };
      recorder.record(tick, input);
      sim.step(input);
      if (tick % 60 === 0) liveEvents.push(...sim.events.drain());
      if (tick % 300 === 0) liveCheckpoints.push(sim.getStateHash());
    }
    liveEvents.push(...sim.events.drain());

    const liveSnap = sim.getSnapshot();
    const liveHash = sim.getStateHash();
    const liveRng = sim.rng.getState();

    expect(liveSnap.night).toBe(7);
    expect(liveSnap.boss).not.toBeNull();
    expect(liveSnap.boss?.bossId).toBe('paper_judge');

    // 1) sim.reset() MUST restore night === 7 and Night 7 duration (not hardcode Night 1)
    sim.reset();
    const afterResetSnap = sim.getSnapshot();
    expect(afterResetSnap.night).toBe(7);
    expect(afterResetSnap.nightDurationSec).toBe(getNightDurationSec(7));
    expect(afterResetSnap.player.weapons).toHaveLength(3);
    expect(afterResetSnap.player.weapons[0]?.tier).toBe(3);
    expect(afterResetSnap.wicks[0]?.stacks).toBe(4);

    // 2) Replay through parsed JSON on the reset sim -> bit-identical Night 7 Boss replay
    const parsed = parseReplay(serializeReplay(recorder.snapshot()));
    const player = new ReplayPlayer(parsed);
    expect(player.getInitialSetup()).toEqual({
      night: 7,
      startingStats: { maxHp: 1500, damagePct: 1.5 },
      startingWeapons: [
        { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 2, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 2, cooldownRemaining: 0 },
      ],
      startingWicks: [
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 4 },
        {
          id: 'wick_dual_ember_frost',
          sect: 'ember',
          secondarySect: 'frost',
          stacks: 2,
        },
      ],
    });

    const resetEvents: SimEvent[] = [...sim.events.drain()];
    const resetCheckpoints: number[] = [];
    for (let t = 1; t <= player.getTotalTicks(); t++) {
      sim.step(player.getInputForTick(t));
      if (t % 60 === 0) resetEvents.push(...sim.events.drain());
      if (t % 300 === 0) resetCheckpoints.push(sim.getStateHash());
    }
    resetEvents.push(...sim.events.drain());

    expect(resetCheckpoints).toEqual(liveCheckpoints);
    expect(sim.getStateHash()).toBe(liveHash);
    expect(sim.rng.getState()).toBe(liveRng);
    expect(sim.getSnapshot()).toEqual(liveSnap);
    expect(resetEvents).toEqual(liveEvents);
  });

  it('round-trips initialSetup & shopTransitions, supports v1 backward compatibility, reset modes, and rejects malformed payloads', () => {
    const sampleSim = new CombatSim({ seed: 'schema-sample', walkerId: 'frost_wanderer' });
    const sampleShopSnap: ShopPlayerSnapshot = {
      ...sampleSim.getShopPlayerSnapshot(),
      inkDrops: 77,
      ownedItemIds: ['item_ink_stone'],
      extraStatModifiers: [{ maxHp: -10, damagePct: 0.15 }],
      totalAddCardCount: 2,
      totalIncinerateCount: 1,
      totalApplySealCount: 1,
      dyeCountThisRun: 2,
      tuneCountThisRun: 3,
      duplicateCountThisRun: 1,
      nextCardSeq: 9,
    };
    const initialSetup: ReplayInitialSetup = {
      night: 5,
      startingStats: { maxHp: 180, moveSpeed: 280, critChance: 0.2 },
      startingWeapons: [{ id: 'bronze_bell', tier: 2, cooldownRemaining: 0 }],
      startingWicks: [
        {
          id: 'wick_dual_ember_frost',
          sect: 'ember',
          secondarySect: 'frost',
          stacks: 3,
          temporary: true,
        },
      ],
    };

    const recorder = new ReplayRecorder('roundtrip-ext', 'frost_wanderer', initialSetup);
    recorder.record(1, { moveX: 1, moveY: 0, dash: false });
    // Out-of-order + replacement recordNextNight calls must sort & deduplicate cleanly
    recorder.recordNextNight(100, sampleShopSnap);
    recorder.recordNextNight(50, { ...sampleShopSnap, inkDrops: 30 });
    recorder.recordNextNight(100, { ...sampleShopSnap, inkDrops: 88 });

    const original = recorder.snapshot();
    expect(original.nextNightTicks).toEqual([50, 100]);
    expect(original.shopTransitions?.map((t) => t.tick)).toEqual([50, 100]);
    expect(original.shopTransitions?.[1]?.snapshot.inkDrops).toBe(88);

    // JSON round-trip & fromRecording fidelity
    const parsed = parseReplay(serializeReplay(original));
    expect(parsed).toEqual(original);
    expect(ReplayRecorder.fromRecording(parsed).snapshot()).toEqual(original);

    // ReplayRecorder.reset() 3 initialSetup modes: undefined (keep), null (clear), object (replace)
    recorder.reset();
    expect(recorder.snapshot().initialSetup).toEqual(initialSetup);
    expect(recorder.snapshot().shopTransitions).toBeUndefined();
    expect(recorder.snapshot().nextNightTicks).toBeUndefined();

    recorder.reset(undefined, undefined, null);
    expect(recorder.snapshot().initialSetup).toBeUndefined();

    recorder.setInitialSetup({ night: 3 });
    expect(recorder.snapshot().initialSetup).toEqual({ night: 3 });
    recorder.reset('new-seed', 'gambler', { night: 9 });
    expect(recorder.snapshot().seed).toBe('new-seed');
    expect(recorder.snapshot().walkerId).toBe('gambler');
    expect(recorder.snapshot().initialSetup).toEqual({ night: 9 });

    // Backward compatibility: legacy v1 JSON omitting initialSetup & shopTransitions
    const legacyV1Json = JSON.stringify({
      version: 1,
      seed: 'legacy-v1-seed',
      walkerId: 'lantern_bearer',
      totalTicks: 120,
      entries: [{ tick: 1, moveX: 1, moveY: 0 }],
      nextNightTicks: [60],
    });
    const parsedLegacy = parseReplay(legacyV1Json);
    expect(parsedLegacy.initialSetup).toBeUndefined();
    expect(parsedLegacy.shopTransitions).toBeUndefined();
    const legacyPlayer = new ReplayPlayer(parsedLegacy);
    expect(legacyPlayer.getInitialSetup()).toBeUndefined();
    expect(legacyPlayer.consumeNightTransition(59)).toEqual({ advance: false });
    expect(legacyPlayer.consumeNightTransition(60)).toEqual({ advance: true });
    expect(legacyPlayer.consumeNightTransition(60)).toEqual({ advance: false });

    // Edge case: shopTransitions-only recording (without nextNightTicks) still replays via consumeNightTransition
    const shopOnlyRec = parseReplay(
      JSON.stringify({
        version: 1,
        seed: 'shop-only-seed',
        walkerId: 'frost_wanderer',
        totalTicks: 100,
        entries: [],
        shopTransitions: [{ tick: 50, snapshot: sampleShopSnap }],
      }),
    );
    const shopOnlyPlayer = new ReplayPlayer(shopOnlyRec);
    expect(shopOnlyPlayer.hasPendingNextNight(49)).toBe(false);
    expect(shopOnlyPlayer.hasPendingNextNight(50)).toBe(true);
    expect(shopOnlyPlayer.consumeNightTransition(50)).toEqual({
      advance: true,
      shopSnapshot: sampleShopSnap,
    });
    expect(shopOnlyPlayer.consumeNightTransition(50)).toEqual({ advance: false });

    // Edge case: explicit empty startingWeapons/startingWicks arrays are preserved; empty initialSetup {} is omitted
    const emptyArraysParsed = parseReplay(
      JSON.stringify({
        version: 1,
        seed: 'empty-arrays',
        walkerId: 'lantern_bearer',
        totalTicks: 10,
        entries: [],
        initialSetup: { startingWeapons: [], startingWicks: [] },
      }),
    );
    expect(emptyArraysParsed.initialSetup).toEqual({
      startingWeapons: [],
      startingWicks: [],
    });
    const emptySetupParsed = parseReplay(
      JSON.stringify({
        version: 1,
        seed: 'empty-setup',
        walkerId: 'lantern_bearer',
        totalTicks: 10,
        entries: [],
        initialSetup: {},
      }),
    );
    expect(emptySetupParsed.initialSetup).toBeUndefined();

    // Malformed initialSetup payloads must throw clear Errors
    const base = {
      version: 1,
      seed: 'validate-ext-seed',
      walkerId: 'lantern_bearer',
      totalTicks: 100,
      entries: [{ tick: 1, moveX: 1, moveY: 0 }],
    };

    const invalidInitialSetups: readonly unknown[] = [
      null,
      [],
      'bad',
      { night: 0 },
      { night: -2 },
      { night: 21 },
      { night: 3.5 },
      { night: '7' },
      { startingStats: 'bad' },
      { startingStats: { maxHp: '100' } },
      { startingStats: { maxHp: null } },
      { startingStats: { unknownStatKey: 5 } },
      { startingWeapons: 'not-array' },
      { startingWeapons: [{ id: 'unknown_weapon', tier: 1, cooldownRemaining: 0 }] },
      { startingWeapons: [{ id: 'brush_edge', tier: 5, cooldownRemaining: 0 }] },
      { startingWeapons: [{ id: 'brush_edge', tier: 1.5, cooldownRemaining: 0 }] },
      { startingWeapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: -1 }] },
      { startingWicks: 'not-array' },
      { startingWicks: [{ id: '', sect: 'ember', stacks: 0 }] },
      { startingWicks: [{ id: 'w1', sect: 'bad_sect', stacks: 0 }] },
      { startingWicks: [{ id: 'w1', sect: 'ember', secondarySect: 'bad', stacks: 0 }] },
      { startingWicks: [{ id: 'w1', sect: 'ember', stacks: -1 }] },
      { startingWicks: [{ id: 'w1', sect: 'ember', stacks: 0, temporary: 'yes' }] },
    ];

    for (const badSetup of invalidInitialSetups) {
      expect(() =>
        parseReplay(JSON.stringify({ ...base, initialSetup: badSetup })),
      ).toThrow(/Invalid replay/);
    }

    // Malformed shopTransitions payloads must throw clear Errors
    const invalidShopTransitions: readonly unknown[] = [
      'not-array',
      {},
      [null],
      [{ tick: -1, snapshot: sampleShopSnap }],
      [{ tick: 101, snapshot: sampleShopSnap }],
      [{ tick: 12.5, snapshot: sampleShopSnap }],
      [
        { tick: 60, snapshot: sampleShopSnap },
        { tick: 40, snapshot: sampleShopSnap },
      ],
      [
        { tick: 50, snapshot: sampleShopSnap },
        { tick: 50, snapshot: sampleShopSnap },
      ],
      [{ tick: 50, snapshot: null }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, walkerId: 'bad_walker' } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, inkDrops: -5 } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, inkDrops: 12.5 } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, stats: { maxHp: 100 } } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, weapons: 'bad' } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, maxWeaponSlots: 0 } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, wicks: [{ id: 'x', sect: 'invalid', stacks: 0 }] } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, maxWickSlots: 0 } }],
      [
        {
          tick: 50,
          snapshot: {
            ...sampleShopSnap,
            deck: [{ id: 'c1', element: 'ember', rank: 11, seal: 'none' }],
          },
        },
      ],
      [
        {
          tick: 50,
          snapshot: {
            ...sampleShopSnap,
            deck: [{ id: 'c1', element: 'ember', rank: 5, seal: 'bad_seal' }],
          },
        },
      ],
      [
        {
          tick: 50,
          snapshot: {
            ...sampleShopSnap,
            manualLevels: { ...sampleShopSnap.manualLevels, pair: 0 },
          },
        },
      ],
      [
        {
          tick: 50,
          snapshot: {
            ...sampleShopSnap,
            ownedItemIds: ['valid', ''],
          },
        },
      ],
      [
        {
          tick: 50,
          snapshot: {
            ...sampleShopSnap,
            extraStatModifiers: [{ unknownMod: 1 }],
          },
        },
      ],
      [{ tick: 50, snapshot: { ...sampleShopSnap, dyeCountThisRun: -1 } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, tuneCountThisRun: 1.5 } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, duplicateCountThisRun: '1' } }],
      [{ tick: 50, snapshot: { ...sampleShopSnap, nextCardSeq: -1 } }],
    ];

    for (const badTransitions of invalidShopTransitions) {
      expect(() =>
        parseReplay(JSON.stringify({ ...base, shopTransitions: badTransitions })),
      ).toThrow(/Invalid replay/);
    }
  });

  it('detects CardEngine internal state, CombatSim scalars, orbital cooldowns, enemy fields & shop counters in getStateHash()', () => {
    const makePair = (opts?: ConstructorParameters<typeof CombatSim>[0]) => {
      const baseOpts = {
        seed: 'hash-sensitivity-2026',
        startingWeapons: [] as WeaponInstance[],
        ...opts,
      };
      const simA = new CombatSim(baseOpts);
      const simB = new CombatSim(baseOpts);
      expect(simA.getStateHash()).toBe(simB.getStateHash());
      return { simA, simB };
    };

    // 0) Pure read-only idempotence: repeated getStateHash() calls return identical values
    {
      const { simA } = makePair();
      const first = simA.getStateHash();
      expect(simA.getStateHash()).toBe(first);
    }

    // 1) CardEngine.getDeterminismHash() sensitivity: wick_gleaner kill counter (stacks still 0) & burnedCountThisNight
    {
      const { simA, simB } = makePair({
        startingWicks: [{ id: 'wick_gleaner', sect: 'misc', stacks: 0 }],
      });
      const probeRng = new SeededRng('gleaner-probe');
      simB.getCardEngine().onCombatEvent!(
        {
          type: 'enemy_killed',
          tick: 1,
          enemyId: 901,
          kind: 'ink_spirit',
          x: 600,
          y: 600,
          elite: false,
        },
        7,
        probeRng,
      );
      // Stacks did not increment yet (1/40), piles unchanged, CombatSim kills unchanged — ONLY CardEngine hookCounters changed!
      expect(simB.getWicks()[0]?.stacks).toBe(0);
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }
    {
      const { simA, simB } = makePair();
      const deckState = (simB.getCardEngine() as CardEngine).getState() as {
        burnedCountThisNight: number;
      };
      deckState.burnedCountThisNight += 1;
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }

    // 2) Core combat scalars: nightElapsedTicks, recentThunderChains, swingToggle (1 vs -1), player facingX/Y
    {
      const { simA, simB } = makePair();
      (simB as unknown as { nightElapsedTicks: number }).nightElapsedTicks += 1;
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }
    {
      const { simA, simB } = makePair();
      (simB as unknown as { recentThunderChains: number }).recentThunderChains = 4;
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }
    {
      const { simA, simB } = makePair();
      (simB as unknown as { swingToggle: 1 | -1 }).swingToggle = -1;
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }
    {
      const { simA, simB } = makePair();
      const playerB = (simB as unknown as { player: { facingX: number; facingY: number } }).player;
      playerB.facingX = 0;
      playerB.facingY = 1;
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }

    // 3) dashHistoryTicks (length & element values)
    {
      const { simA, simB } = makePair();
      (simB as unknown as { dashHistoryTicks: number[] }).dashHistoryTicks.push(18);
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
      (simA as unknown as { dashHistoryTicks: number[] }).dashHistoryTicks.push(19);
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }

    // 4) orbitalHitMaps: insertion-order independent (ascending sort) and sensitive to cooldown values
    {
      const { simA, simB } = makePair({
        startingWeapons: [{ id: 'paper_umbrella', tier: 1, cooldownRemaining: 0 }],
      });
      const orbId = simA.getSnapshot().orbitals[0]!.id;
      const mapsA = (simA as unknown as { orbitalHitMaps: Map<number, Map<number, number>> }).orbitalHitMaps;
      const mapsB = (simB as unknown as { orbitalHitMaps: Map<number, Map<number, number>> }).orbitalHitMaps;
      // Insert enemy cooldowns in opposite order -> hash MUST stay identical
      mapsA.get(orbId)!.set(20, 0.25);
      mapsA.get(orbId)!.set(10, 0.35);
      mapsB.get(orbId)!.set(10, 0.35);
      mapsB.get(orbId)!.set(20, 0.25);
      expect(simA.getStateHash()).toBe(simB.getStateHash());
      // Mutate cooldown -> hash MUST diverge
      mapsB.get(orbId)!.set(20, 0.12);
      expect(simB.getStateHash()).not.toBe(simA.getStateHash());
    }

    // 5) Enemy extra fields: elite, affixes, slowFactor, contagiousBurn, burnTickAccum, reflectCooldown
    {
      const fields: Array<(sim: CombatSim) => void> = [
        (s) => { s.getSnapshot().enemies[0]!.elite = true; },
        (s) => { s.getSnapshot().enemies[0]!.affixes = ['swift']; },
        (s) => { s.getSnapshot().enemies[0]!.slowFactor = 0.45; },
        (s) => { s.getSnapshot().enemies[0]!.contagiousBurn = true; },
        (s) => { s.getSnapshot().enemies[0]!.burnTickAccum = 0.125; },
        (s) => { s.getSnapshot().enemies[0]!.reflectCooldown = 0.8; },
      ];
      for (const mutate of fields) {
        const { simA, simB } = makePair();
        simA.spawnEnemy('ink_spirit', 700, 600, false);
        simB.spawnEnemy('ink_spirit', 700, 600, false);
        expect(simA.getStateHash()).toBe(simB.getStateHash());
        mutate(simB);
        expect(simB.getStateHash()).not.toBe(simA.getStateHash());
      }
    }

    // 6) Persistent Night Market counters via applyShopSnapshot()
    {
      const shopMutations: Array<(snap: ShopPlayerSnapshot) => ShopPlayerSnapshot> = [
        (snap) => ({ ...snap, ownedItemIds: ['item_ink_stone'] }),
        (snap) => ({ ...snap, totalAddCardCount: (snap.totalAddCardCount ?? 0) + 1 }),
        (snap) => ({ ...snap, totalIncinerateCount: (snap.totalIncinerateCount ?? 0) + 1 }),
        (snap) => ({ ...snap, totalApplySealCount: (snap.totalApplySealCount ?? 0) + 1 }),
        (snap) => ({ ...snap, dyeCountThisRun: (snap.dyeCountThisRun ?? 0) + 1 }),
        (snap) => ({ ...snap, tuneCountThisRun: (snap.tuneCountThisRun ?? 0) + 1 }),
        (snap) => ({ ...snap, duplicateCountThisRun: (snap.duplicateCountThisRun ?? 0) + 1 }),
        (snap) => ({ ...snap, nextCardSeq: (snap.nextCardSeq ?? 1) + 1 }),
      ];
      for (const mutateShop of shopMutations) {
        const { simA, simB } = makePair();
        const baseShop = simA.getShopPlayerSnapshot();
        simA.applyShopSnapshot(baseShop);
        simB.applyShopSnapshot(mutateShop(baseShop));
        expect(simB.getStateHash()).not.toBe(simA.getStateHash());
      }
    }
  });
});
