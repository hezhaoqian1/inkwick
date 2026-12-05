import { afterEach, describe, expect, it } from 'vitest';
import {
  ProceduralBgm,
  SynthAudio,
  computeEffectiveBgmGain,
  getBgmMoodBpm,
  resolveBgmMood,
  type BgmMood,
  type BgmTimerApi,
} from '../src/audio';

interface RecordedRamp {
  readonly paramId: number;
  readonly kind: 'set' | 'linear' | 'exp' | 'target';
  readonly value: number;
  readonly time: number;
  readonly tau?: number;
}

interface MockAudioRecorder {
  readonly ctx: AudioContext;
  readonly noiseBuffer: AudioBuffer;
  readonly bgmGainTargets: number[];
  readonly starts: number[];
  readonly stops: number[];
  readonly ramps: RecordedRamp[];
  readonly oscFrequencies: number[];
  oscCount: number;
  noiseCount: number;
  disconnectCount: number;
  resumeCalls: number;
  setTime: (t: number) => void;
  setState: (s: AudioContextState) => void;
}

function createMockAudio(initialState: AudioContextState = 'running'): MockAudioRecorder {
  let currentTime = 1.0;
  let state: AudioContextState = initialState;
  const bgmGainTargets: number[] = [];
  const starts: number[] = [];
  const stops: number[] = [];
  const ramps: RecordedRamp[] = [];
  const oscFrequencies: number[] = [];
  const destination = {} as AudioDestinationNode;

  const recorder: MockAudioRecorder = {
    ctx: null as unknown as AudioContext,
    noiseBuffer: { getChannelData: () => new Float32Array(128) } as unknown as AudioBuffer,
    bgmGainTargets,
    starts,
    stops,
    ramps,
    oscFrequencies,
    oscCount: 0,
    noiseCount: 0,
    disconnectCount: 0,
    resumeCalls: 0,
    setTime(t: number) {
      currentTime = t;
    },
    setState(s: AudioContextState) {
      state = s;
    },
  };

  let nextParamId = 1;
  const makeParam = (onTarget?: (v: number) => void, onFreq?: (v: number) => void) => {
    const paramId = nextParamId++;
    return {
      value: 0,
      setValueAtTime(v: number, t: number) {
        ramps.push({ paramId, kind: 'set', value: v, time: t });
        onFreq?.(v);
      },
      linearRampToValueAtTime(v: number, t: number) {
        ramps.push({ paramId, kind: 'linear', value: v, time: t });
      },
      exponentialRampToValueAtTime(v: number, t: number) {
        ramps.push({ paramId, kind: 'exp', value: v, time: t });
      },
      setTargetAtTime(v: number, t: number, tau: number) {
        ramps.push({ paramId, kind: 'target', value: v, time: t, tau });
        onTarget?.(v);
      },
    };
  };

  const ctx = {
    get currentTime() {
      return currentTime;
    },
    get state() {
      return state;
    },
    sampleRate: 44100,
    destination,
    resume: () => {
      recorder.resumeCalls += 1;
      state = 'running';
      return Promise.resolve();
    },
    close: () => {
      state = 'closed';
      return Promise.resolve();
    },
    createGain: () => {
      let connectedToDest = false;
      const gain = makeParam((v) => {
        if (connectedToDest) bgmGainTargets.push(v);
      });
      return {
        gain,
        connect(target: unknown) {
          if (target === destination) {
            connectedToDest = true;
          }
        },
        disconnect() {
          recorder.disconnectCount += 1;
        },
      };
    },
    createBiquadFilter: () => ({
      type: 'lowpass',
      Q: makeParam(),
      frequency: makeParam(),
      connect() {},
    }),
    createBuffer: (_c: number, len: number) => ({
      getChannelData: () => new Float32Array(len),
    }),
    createBufferSource: () => {
      recorder.noiseCount += 1;
      return {
        buffer: null,
        connect() {},
        start(t = 0) {
          starts.push(t);
        },
        stop(t = 0) {
          stops.push(t);
        },
      };
    },
    createOscillator: () => {
      recorder.oscCount += 1;
      return {
        type: 'sine',
        frequency: makeParam(undefined, (hz) => {
          oscFrequencies.push(hz);
        }),
        connect() {},
        start(t = 0) {
          starts.push(t);
        },
        stop(t = 0) {
          stops.push(t);
        },
      };
    },
  };

  (recorder as { ctx: AudioContext }).ctx = ctx as unknown as AudioContext;
  return recorder;
}

function createFakeTimerApi() {
  let nextId = 1;
  const active = new Map<number, () => void>();
  const api: BgmTimerApi = {
    setInterval(cb) {
      const id = nextId++;
      active.set(id, cb);
      return id as unknown as ReturnType<typeof setInterval>;
    },
    clearInterval(id) {
      active.delete(id as unknown as number);
    },
  };
  return {
    api,
    activeCount: () => active.size,
    fireAll: () => {
      for (const cb of [...active.values()]) cb();
    },
  };
}

const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;

afterEach(() => {
  if (originalAudioContext === undefined) {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;
  } else {
    (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
  }
});

describe('Procedural Sumi-e Pentatonic BGM Engine', () => {
  it('resolves adaptive BGM moods deterministically across all 20 nights, Boss phases, modals, and dawn climax', () => {
    expect(resolveBgmMood({ phase: 'combat', night: 1, walkerSelectOpen: true })).toBe('shop');
    expect(resolveBgmMood({ phase: 'combat', night: 1 })).toBe('combat_early');
    expect(resolveBgmMood({ phase: 'combat', night: 6 })).toBe('combat_early');
    expect(resolveBgmMood({ phase: 'shop', night: 1, shopOpen: true })).toBe('shop');
    expect(resolveBgmMood({ phase: 'combat', night: 8 })).toBe('combat_mid');
    expect(resolveBgmMood({ phase: 'combat', night: 13 })).toBe('combat_mid');
    expect(resolveBgmMood({ phase: 'combat', night: 15 })).toBe('combat_late');
    expect(resolveBgmMood({ phase: 'combat', night: 19 })).toBe('combat_late');

    // Boss phases 1..3 escalate smoothly
    expect(
      resolveBgmMood({
        phase: 'combat',
        night: 7,
        bossId: 'paper_judge',
        bossPhase: 1,
        bossAlive: true,
      }),
    ).toBe('boss_p1');
    expect(
      resolveBgmMood({
        phase: 'combat',
        night: 14,
        bossId: 'thousand_lantern_pavilion',
        bossPhase: 2,
        bossAlive: true,
      }),
    ).toBe('boss_p2');
    expect(
      resolveBgmMood({
        phase: 'combat',
        night: 20,
        bossId: 'ink_sea_lord',
        bossPhase: 3,
        bossAlive: true,
      }),
    ).toBe('boss_p3');

    // Boss defeat climax steps aside silently so victory chimes shine
    expect(
      resolveBgmMood({
        phase: 'combat',
        night: 20,
        bossId: null,
        bossAlive: false,
        bossDefeatedClimax: true,
      }),
    ).toBe('silent');

    // End states & defensive NaN handling
    expect(resolveBgmMood({ phase: 'victory', night: 20 })).toBe('victory');
    expect(resolveBgmMood({ phase: 'defeat', night: 12 })).toBe('defeat');
    expect(resolveBgmMood({ phase: 'combat', night: Number.NaN })).toBe('combat_early');

    // Tempo progression escalates monotonically from Night Market to Ink Sea Lord P3
    expect(getBgmMoodBpm('shop')).toBeLessThan(getBgmMoodBpm('combat_early'));
    expect(getBgmMoodBpm('combat_early')).toBeLessThan(getBgmMoodBpm('combat_mid'));
    expect(getBgmMoodBpm('combat_mid')).toBeLessThan(getBgmMoodBpm('combat_late'));
    expect(getBgmMoodBpm('combat_late')).toBeLessThan(getBgmMoodBpm('boss_p1'));
    expect(getBgmMoodBpm('boss_p1')).toBeLessThan(getBgmMoodBpm('boss_p2'));
    expect(getBgmMoodBpm('boss_p2')).toBeLessThan(getBgmMoodBpm('boss_p3'));
    expect(getBgmMoodBpm('silent')).toBe(0);
  });

  it('computes safe BGM bus gains honoring mute, bgmEnabled, pause ducking, low-HP ducking, and tab hiding', () => {
    const base = computeEffectiveBgmGain({
      muted: false,
      bgmEnabled: true,
      masterVolume: 0.8,
      mood: 'combat_early',
      paused: false,
      tabHidden: false,
      climaxDuck: false,
    });
    expect(base).toBeGreaterThan(0.05);
    expect(base).toBeLessThan(0.25);

    const paused = computeEffectiveBgmGain({
      muted: false,
      bgmEnabled: true,
      masterVolume: 0.8,
      mood: 'combat_early',
      paused: true,
      tabHidden: false,
      climaxDuck: false,
    });
    expect(paused).toBeGreaterThan(0);
    expect(paused).toBeLessThan(base * 0.5);

    const lowHp = computeEffectiveBgmGain({
      muted: false,
      bgmEnabled: true,
      masterVolume: 0.8,
      mood: 'combat_early',
      paused: false,
      tabHidden: false,
      climaxDuck: false,
      lowHp: true,
    });
    expect(lowHp).toBeGreaterThan(paused);
    expect(lowHp).toBeLessThan(base);

    expect(
      computeEffectiveBgmGain({
        muted: true,
        bgmEnabled: true,
        masterVolume: 1,
        mood: 'boss_p3',
        paused: false,
        tabHidden: false,
        climaxDuck: false,
      }),
    ).toBe(0);
    expect(
      computeEffectiveBgmGain({
        muted: false,
        bgmEnabled: false,
        masterVolume: 1,
        mood: 'boss_p3',
        paused: false,
        tabHidden: false,
        climaxDuck: false,
      }),
    ).toBe(0);
    expect(
      computeEffectiveBgmGain({
        muted: false,
        bgmEnabled: true,
        masterVolume: 1,
        mood: 'boss_p3',
        paused: false,
        tabHidden: true,
        climaxDuck: false,
      }),
    ).toBe(0);
    expect(
      computeEffectiveBgmGain({
        muted: false,
        bgmEnabled: true,
        masterVolume: 1,
        mood: 'boss_p3',
        paused: false,
        tabHidden: false,
        climaxDuck: true,
      }),
    ).toBe(0);
    expect(
      computeEffectiveBgmGain({
        muted: false,
        bgmEnabled: true,
        masterVolume: Number.NaN,
        mood: 'shop',
        paused: false,
        tabHidden: false,
        climaxDuck: false,
      }),
    ).toBe(0);
  });

  it('schedules all 9 active moods across full 32-step cycles with strictly valid Web Audio bounds and zero NaN/<=0 exponential ramps', () => {
    const activeMoods: readonly Exclude<BgmMood, 'silent'>[] = [
      'shop',
      'combat_early',
      'combat_mid',
      'combat_late',
      'boss_p1',
      'boss_p2',
      'boss_p3',
      'victory',
      'defeat',
    ];

    const moodToContext = (mood: Exclude<BgmMood, 'silent'>) => {
      switch (mood) {
        case 'shop':
          return { phase: 'shop' as const, night: 1, shopOpen: true };
        case 'combat_early':
          return { phase: 'combat' as const, night: 2 };
        case 'combat_mid':
          return { phase: 'combat' as const, night: 10 };
        case 'combat_late':
          return { phase: 'combat' as const, night: 18 };
        case 'boss_p1':
          return { phase: 'combat' as const, night: 7, bossId: 'paper_judge' as const, bossPhase: 1, bossAlive: true };
        case 'boss_p2':
          return { phase: 'combat' as const, night: 14, bossId: 'thousand_lantern_pavilion' as const, bossPhase: 2, bossAlive: true };
        case 'boss_p3':
          return { phase: 'combat' as const, night: 20, bossId: 'ink_sea_lord' as const, bossPhase: 3, bossAlive: true };
        case 'victory':
          return { phase: 'victory' as const, night: 20 };
        case 'defeat':
          return { phase: 'defeat' as const, night: 10 };
      }
    };

    for (const mood of activeMoods) {
      const mock = createMockAudio('running');
      const timers = createFakeTimerApi();
      const bgm = new ProceduralBgm(timers.api);
      bgm.attachContext(mock.ctx, mock.noiseBuffer);
      bgm.syncContext(moodToContext(mood));

      expect(bgm.getDebugState().mood).toBe(mood);
      expect(bgm.getDebugState().playing).toBe(true);
      expect(timers.activeCount()).toBe(1);

      // Step through more than one full 32-step bar cycle
      let t = 1.0;
      const stepSec = 60 / getBgmMoodBpm(mood) / 2;
      for (let i = 0; i < 40; i++) {
        t += stepSec;
        mock.setTime(t);
        timers.fireAll();
      }

      expect(bgm.getDebugState().scheduledSteps).toBeGreaterThanOrEqual(32);
      expect(mock.oscCount).toBeGreaterThan(8);
      expect(mock.starts.length).toBe(mock.stops.length);
      for (let i = 0; i < mock.starts.length; i++) {
        expect(Number.isFinite(mock.starts[i]!)).toBe(true);
        expect(Number.isFinite(mock.stops[i]!)).toBe(true);
        expect(mock.starts[i]!).toBeGreaterThanOrEqual(0);
        expect(mock.stops[i]!).toBeGreaterThan(mock.starts[i]!);
      }
      const lastTimeByParam = new Map<number, number>();
      for (const ramp of mock.ramps) {
        expect(Number.isFinite(ramp.value)).toBe(true);
        expect(Number.isFinite(ramp.time)).toBe(true);
        expect(ramp.time).toBeGreaterThanOrEqual(0);
        if (ramp.kind === 'target') {
          expect(Number.isFinite(ramp.tau)).toBe(true);
          expect(ramp.tau!).toBeGreaterThan(0);
        }
        const prevTime = lastTimeByParam.get(ramp.paramId);
        if (prevTime !== undefined) {
          if (ramp.kind === 'exp') {
            expect(ramp.time).toBeGreaterThan(prevTime);
          } else {
            expect(ramp.time).toBeGreaterThanOrEqual(prevTime);
          }
        }
        lastTimeByParam.set(ramp.paramId, ramp.time);
        if (ramp.kind === 'exp') {
          expect(ramp.value).toBeGreaterThan(0);
        }
      }
      expect(mock.oscFrequencies.length).toBeGreaterThan(0);
      for (const hz of mock.oscFrequencies) {
        expect(Number.isFinite(hz)).toBe(true);
        expect(hz).toBeGreaterThanOrEqual(40);
        expect(hz).toBeLessThanOrEqual(3000);
      }

      bgm.destroy();
      expect(timers.activeCount()).toBe(0);
      expect(bgm.getDebugState().playing).toBe(false);
    }
  });

  it('toggles cleanly on bgmEnabled, mute, tab visibility, clock jump cap, and cleans up all timers on destroy()', () => {
    const mock = createMockAudio('running');
    const timers = createFakeTimerApi();
    const bgm = new ProceduralBgm(timers.api);
    bgm.attachContext(mock.ctx, mock.noiseBuffer);
    bgm.syncContext({ phase: 'combat', night: 3 });

    expect(timers.activeCount()).toBe(1);
    expect(bgm.getDebugState().playing).toBe(true);

    // Live toggle bgmEnabled OFF -> stops scheduler & ramps gain to 0
    bgm.setSettings({ bgmEnabled: false });
    expect(timers.activeCount()).toBe(0);
    expect(bgm.getDebugState().playing).toBe(false);
    expect(mock.bgmGainTargets[mock.bgmGainTargets.length - 1]).toBe(0);

    // Live toggle bgmEnabled ON -> resumes immediately
    bgm.setSettings({ bgmEnabled: true });
    expect(timers.activeCount()).toBe(1);
    expect(bgm.getDebugState().playing).toBe(true);
    expect(mock.bgmGainTargets[mock.bgmGainTargets.length - 1]).toBeGreaterThan(0);

    // Tab hidden stops scheduler & zeroes gain; tab visible resumes cleanly (even if ctx suspended)
    bgm.setTabHidden(true);
    expect(timers.activeCount()).toBe(0);
    expect(mock.bgmGainTargets[mock.bgmGainTargets.length - 1]).toBe(0);
    mock.setState('suspended');
    bgm.setTabHidden(false);
    expect(mock.resumeCalls).toBe(1);
    expect(timers.activeCount()).toBe(1);

    // Huge forward clock jump (+60s) must cap scheduled catch-up steps (no burst flood)
    mock.setTime(65.0);
    const scheduledAfterJump = bgm.tick(65.0);
    expect(scheduledAfterJump).toBeGreaterThanOrEqual(1);
    expect(scheduledAfterJump).toBeLessThanOrEqual(4);

    // Backwards clock jump (nextStepTime > now + 2.0) re-anchors cleanly without stalling
    mock.setTime(10.0);
    const scheduledAfterRollback = bgm.tick(10.0);
    expect(scheduledAfterRollback).toBeGreaterThanOrEqual(1);
    expect(scheduledAfterRollback).toBeLessThanOrEqual(4);

    // Negative / NaN currentTime safely no-ops without throwing
    expect(bgm.tick(-1)).toBe(0);
    expect(bgm.tick(Number.NaN)).toBe(0);

    // Transitioning to silent mood stops active scheduler timer immediately
    bgm.syncContext({ phase: 'combat', night: 7, bossDefeatedClimax: true });
    expect(bgm.getDebugState().mood).toBe('silent');
    expect(timers.activeCount()).toBe(0);
    expect(bgm.getDebugState().playing).toBe(false);

    // Destroy clears timer, disconnects bus, and turns subsequent calls into no-ops
    bgm.destroy();
    expect(timers.activeCount()).toBe(0);
    expect(mock.disconnectCount).toBe(1);
    bgm.syncContext({ phase: 'combat', night: 20, bossId: 'ink_sea_lord', bossPhase: 3, bossAlive: true });
    bgm.setSettings({ bgmEnabled: true, muted: false, masterVolume: 1 });
    expect(timers.activeCount()).toBe(0);
    expect(bgm.tick(70.0)).toBe(0);
  });

  it('integrates cleanly with SynthAudio: respects sfxVolume=0 independence, unlocks pending mood, and ducks on Boss defeat', async () => {
    const mock = createMockAudio('suspended');
    (globalThis as { AudioContext?: unknown }).AudioContext = function MockCtor() {
      return mock.ctx;
    };

    const audio = new SynthAudio();
    try {
      // 1) Sync mood BEFORE first gesture unlock (e.g. root landing WalkerSelect)
      audio.setAudioSettings({ masterVolume: 0.9, sfxVolume: 0, bgmEnabled: true });
      audio.syncBgmState({ phase: 'combat', night: 1, walkerSelectOpen: true });
      expect(audio.getBgmState().mood).toBe('shop');
      expect(audio.getBgmState().playing).toBe(false);

      // 2) First user gesture unlocks AudioContext -> BGM starts EVEN WHEN sfxVolume === 0!
      audio.unlock();
      await Promise.resolve();
      expect(audio.getBgmState().playing).toBe(true);
      expect(audio.getBgmState().effectiveGain).toBeGreaterThan(0);

      // SFX still skips voices cleanly at sfxVolume === 0
      const oscBeforeSfx = mock.oscCount;
      audio.playBronzeBell(4);
      expect(mock.oscCount).toBe(oscBeforeSfx);

      // 3) Transition to Ink Sea Lord P3 -> defeat event ducks BGM immediately for victory chime
      audio.setAudioSettings({ sfxVolume: 0.9 });
      audio.syncBgmState({
        phase: 'combat',
        night: 20,
        bossId: 'ink_sea_lord',
        bossPhase: 3,
        bossAlive: true,
      });
      expect(audio.getBgmState().mood).toBe('boss_p3');
      expect(audio.getBgmState().playing).toBe(true);

      audio.handleEvents([
        {
          type: 'enemy_killed',
          tick: 900,
          enemyId: 99,
          kind: 'ink_sea_lord',
          x: 640,
          y: 360,
          elite: false,
        },
      ]);
      expect(audio.getBgmState().climaxDuck).toBe(true);
      expect(audio.getBgmState().playing).toBe(false);
      expect(audio.getBgmState().effectiveGain).toBe(0);

      // 4) Entering Victory phase clears climax duck and plays dawn resolution theme
      audio.syncBgmState({ phase: 'victory', night: 20, bossDefeatedClimax: false });
      expect(audio.getBgmState().mood).toBe('victory');
      expect(audio.getBgmState().climaxDuck).toBe(false);
      expect(audio.getBgmState().playing).toBe(true);

      // 5) Mute toggles BGM off; destroy cleans up
      expect(audio.toggleMute()).toBe(true);
      expect(audio.getBgmState().playing).toBe(false);
      expect(audio.getBgmState().effectiveGain).toBe(0);
    } finally {
      audio.destroy();
    }
    expect(audio.getBgmState().playing).toBe(false);
  });

  it('gracefully handles minimal AudioContext mocks lacking setTargetAtTime() and disconnect() without poisoning SFX', () => {
    let oscCount = 0;
    const busGainParam = {
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
    };
    const minimalCtx = {
      state: 'running' as AudioContextState,
      currentTime: 2.0,
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createBuffer: (_c: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      }),
      createGain: () => ({ gain: busGainParam, connect() {} }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        Q: { value: 1, setValueAtTime() {} },
        frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
      createOscillator: () => {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          start() {},
          stop() {},
        };
      },
    };
    (globalThis as { AudioContext?: unknown }).AudioContext = function MinimalCtor() {
      return minimalCtx;
    };

    const audio = new SynthAudio();
    try {
      audio.unlock();
      audio.playBronzeBell(2);
      expect(oscCount).toBeGreaterThan(0);

      audio.syncBgmState({ phase: 'shop', night: 1, shopOpen: true });
      expect(audio.getBgmState().playing).toBe(true);
      expect(busGainParam.value).toBeGreaterThan(0);
    } finally {
      audio.destroy();
    }
    expect(audio.getBgmState().playing).toBe(false);
  });

  it('layers 「曲水青岚」 water-chime & breeze-xiao ornaments strictly on winding_pavilion combat moods with zero courtyard/boss drift', () => {
    const runFullCycle = (ctxSpec: Parameters<ProceduralBgm['syncContext']>[0]) => {
      const mock = createMockAudio('running');
      const timers = createFakeTimerApi();
      const bgm = new ProceduralBgm(timers.api);
      try {
        bgm.attachContext(mock.ctx, mock.noiseBuffer);
        bgm.syncContext(ctxSpec);
        const bpm = bgm.getDebugState().bpm;
        const stepDur = 60 / bpm / 2;
        let t = 1.0;
        for (let i = 0; i < 40 && bgm.getDebugState().scheduledSteps < 32; i++) {
          t += stepDur;
          mock.setTime(t);
          bgm.tick();
        }
        expect(bgm.getDebugState().scheduledSteps).toBeGreaterThanOrEqual(32);

        // Verify all ramps are finite, positive for exp, and monotonic per AudioParam
        const lastTimeByParam = new Map<number, number>();
        for (const r of mock.ramps) {
          expect(Number.isFinite(r.value) && Number.isFinite(r.time) && r.time >= 0).toBe(true);
          if (r.kind === 'exp') expect(r.value).toBeGreaterThan(0);
          const prev = lastTimeByParam.get(r.paramId);
          if (prev !== undefined) expect(r.time).toBeGreaterThanOrEqual(prev - 1e-9);
          lastTimeByParam.set(r.paramId, r.time);
        }

        return {
          debug: bgm.getDebugState(),
          oscCount: mock.oscCount,
          noiseCount: mock.noiseCount,
        };
      } finally {
        bgm.destroy();
      }
    };

    // 1) combat_early: winding_pavilion adds 4 water chimes + 2 breeze-xiao (+6 osc, +2 noise) vs courtyard
    const earlyCourt = runFullCycle({ phase: 'combat', night: 2, arenaMapId: 'courtyard' });
    const earlyWinding = runFullCycle({ phase: 'combat', night: 2, arenaMapId: 'winding_pavilion' });
    expect(earlyCourt.debug.arenaMapId).toBe('courtyard');
    expect(earlyWinding.debug.arenaMapId).toBe('winding_pavilion');
    expect(earlyWinding.oscCount - earlyCourt.oscCount).toBe(6);
    expect(earlyWinding.noiseCount - earlyCourt.noiseCount).toBe(2);

    // 2) combat_mid: winding_pavilion adds 6 water chimes + 2 breeze-xiao (+8 osc, +2 noise)
    const midCourt = runFullCycle({ phase: 'combat', night: 8, arenaMapId: 'courtyard' });
    const midWinding = runFullCycle({ phase: 'combat', night: 8, arenaMapId: 'winding_pavilion' });
    expect(midWinding.oscCount - midCourt.oscCount).toBe(8);
    expect(midWinding.noiseCount - midCourt.noiseCount).toBe(2);

    // 3) Boss & Shop moods remain bit-identical across both arenas (zero extra voices)
    const bossCourt = runFullCycle({
      phase: 'combat',
      night: 7,
      arenaMapId: 'courtyard',
      bossId: 'paper_judge',
      bossAlive: true,
      bossPhase: 1,
    });
    const bossWinding = runFullCycle({
      phase: 'combat',
      night: 7,
      arenaMapId: 'winding_pavilion',
      bossId: 'paper_judge',
      bossAlive: true,
      bossPhase: 1,
    });
    expect(bossWinding.oscCount).toBe(bossCourt.oscCount);
    expect(bossWinding.noiseCount).toBe(bossCourt.noiseCount);

    const shopCourt = runFullCycle({ phase: 'shop', night: 2, shopOpen: true, arenaMapId: 'courtyard' });
    const shopWinding = runFullCycle({ phase: 'shop', night: 2, shopOpen: true, arenaMapId: 'winding_pavilion' });
    expect(shopWinding.oscCount).toBe(shopCourt.oscCount);
    expect(shopWinding.noiseCount).toBe(shopCourt.noiseCount);
  });

  it('layers distinct signature acoustic motifs for Paper Judge (gavel), Thousand Lantern (chimes), and Ink Sea Lord (abyssal swell) within [40, 3000]Hz', () => {
    const runBossCycle = (ctxSpec: Parameters<ProceduralBgm['syncContext']>[0]) => {
      const mock = createMockAudio('running');
      const timers = createFakeTimerApi();
      const bgm = new ProceduralBgm(timers.api);
      try {
        bgm.attachContext(mock.ctx, mock.noiseBuffer);
        bgm.syncContext(ctxSpec);
        const bpm = bgm.getDebugState().bpm;
        const stepDur = 60 / bpm / 2;
        let t = 1.0;
        for (let i = 0; i < 40 && bgm.getDebugState().scheduledSteps < 32; i++) {
          t += stepDur;
          mock.setTime(t);
          bgm.tick();
        }
        expect(bgm.getDebugState().scheduledSteps).toBeGreaterThanOrEqual(32);
        expect(mock.starts.length).toBe(mock.stops.length);
        for (const hz of mock.oscFrequencies) {
          expect(Number.isFinite(hz) && hz >= 40 && hz <= 3000).toBe(true);
        }
        const lastTimeByParam = new Map<number, number>();
        for (const r of mock.ramps) {
          expect(Number.isFinite(r.value) && Number.isFinite(r.time) && r.time >= 0).toBe(true);
          if (r.kind === 'exp') expect(r.value).toBeGreaterThan(0);
          const prev = lastTimeByParam.get(r.paramId);
          if (prev !== undefined) expect(r.time).toBeGreaterThanOrEqual(prev - 1e-9);
          lastTimeByParam.set(r.paramId, r.time);
        }
        return {
          debug: bgm.getDebugState(),
          oscCount: mock.oscCount,
          noiseCount: mock.noiseCount,
          oscFrequencies: mock.oscFrequencies,
        };
      } finally {
        bgm.destroy();
      }
    };

    // Compare all 3 Bosses under identical boss_p1 (32 steps):
    // paper_judge (+4 osc, +4 noise), thousand_lantern_pavilion (+8 osc, +0 noise), ink_sea_lord (+3 osc, +3 noise)
    const judgeP1 = runBossCycle({
      phase: 'combat',
      night: 7,
      bossId: 'paper_judge',
      bossAlive: true,
      bossPhase: 1,
    });
    const pavP1 = runBossCycle({
      phase: 'combat',
      night: 14,
      bossId: 'thousand_lantern_pavilion',
      bossAlive: true,
      bossPhase: 1,
    });
    const seaP1 = runBossCycle({
      phase: 'combat',
      night: 20,
      bossId: 'ink_sea_lord',
      bossAlive: true,
      bossPhase: 1,
    });
    expect(judgeP1.debug.mood).toBe('boss_p1');
    expect(judgeP1.debug.bossId).toBe('paper_judge');
    expect(pavP1.debug.bossId).toBe('thousand_lantern_pavilion');
    expect(seaP1.debug.bossId).toBe('ink_sea_lord');
    expect(pavP1.oscCount - judgeP1.oscCount).toBe(4);
    expect(judgeP1.noiseCount - pavP1.noiseCount).toBe(4);
    expect(judgeP1.oscCount - seaP1.oscCount).toBe(1);
    expect(judgeP1.noiseCount - seaP1.noiseCount).toBe(1);
    // Signature acoustic pitch fingerprints unique to each Boss
    expect(judgeP1.oscFrequencies.some((hz) => Math.abs(hz - 640) < 0.1)).toBe(true);
    expect(pavP1.oscFrequencies.some((hz) => Math.abs(hz - 739.99 * 2.006) < 0.5)).toBe(true);
    expect(seaP1.oscFrequencies.some((hz) => Math.abs(hz - 73.42) < 0.1)).toBe(true);
    expect(pavP1.oscFrequencies.some((hz) => Math.abs(hz - 640) < 0.1)).toBe(false);
    expect(judgeP1.oscFrequencies.some((hz) => Math.abs(hz - 73.42) < 0.1)).toBe(false);

    // Under identical boss_p2 (32 steps):
    // paper_judge (+4 osc, +4 noise), thousand_lantern_pavilion (+12 osc, +0 noise), ink_sea_lord (+4 osc, +4 noise)
    const judgeP2 = runBossCycle({
      phase: 'combat',
      night: 7,
      bossId: 'paper_judge',
      bossAlive: true,
      bossPhase: 2,
    });
    const pavP2 = runBossCycle({
      phase: 'combat',
      night: 14,
      bossId: 'thousand_lantern_pavilion',
      bossAlive: true,
      bossPhase: 2,
    });
    const seaP2 = runBossCycle({
      phase: 'combat',
      night: 20,
      bossId: 'ink_sea_lord',
      bossAlive: true,
      bossPhase: 2,
    });
    expect(pavP2.debug.mood).toBe('boss_p2');
    expect(pavP2.oscCount - judgeP2.oscCount).toBe(8);
    expect(judgeP2.noiseCount - pavP2.noiseCount).toBe(4);
    expect(seaP2.oscCount).toBe(judgeP2.oscCount);
    expect(seaP2.noiseCount).toBe(judgeP2.noiseCount);
    expect(pavP2.oscFrequencies.some((hz) => Math.abs(hz - 987.77 * 2.006) < 0.5)).toBe(true);

    // Dead boss clears bossId cleanly
    const deadBoss = runBossCycle({
      phase: 'combat',
      night: 7,
      bossId: 'paper_judge',
      bossAlive: false,
      bossPhase: 1,
    });
    expect(deadBoss.debug.bossId).toBeNull();
  });

  it('adds 4 night-watchman woodblock downbeat accents per 32-step cycle on finalStretch across all combat/boss moods, and 0 on shop', () => {
    type CtxSpec = Parameters<ProceduralBgm['syncContext']>[0];
    const runFinalStretchCycle = (ctxSpec: CtxSpec) => {
      const mock = createMockAudio('running');
      const timers = createFakeTimerApi();
      const bgm = new ProceduralBgm(timers.api);
      try {
        bgm.attachContext(mock.ctx, mock.noiseBuffer);
        bgm.setSettings({ bgmEnabled: true, muted: false, masterVolume: 1 });
        bgm.syncContext(ctxSpec);
        const bpm = bgm.getDebugState().bpm;
        const stepDur = 60 / bpm / 2;
        let t = 1.0;
        for (let i = 0; i < 40 && bgm.getDebugState().scheduledSteps < 32; i++) {
          t += stepDur;
          mock.setTime(t);
          bgm.tick();
        }
        expect(bgm.getDebugState().scheduledSteps).toBeGreaterThanOrEqual(32);
        expect(mock.starts.length).toBe(mock.stops.length);
        for (const hz of mock.oscFrequencies) {
          expect(Number.isFinite(hz) && hz >= 40 && hz <= 3000).toBe(true);
        }
        const lastTimeByParam = new Map<number, number>();
        for (const r of mock.ramps) {
          expect(Number.isFinite(r.value) && Number.isFinite(r.time) && r.time >= 0).toBe(true);
          if (r.kind === 'exp') expect(r.value).toBeGreaterThan(0);
          const prev = lastTimeByParam.get(r.paramId);
          if (prev !== undefined) expect(r.time).toBeGreaterThanOrEqual(prev - 1e-9);
          lastTimeByParam.set(r.paramId, r.time);
        }
        return {
          debug: bgm.getDebugState(),
          oscCount: mock.oscCount,
          oscFrequencies: mock.oscFrequencies,
        };
      } finally {
        bgm.destroy();
      }
    };

    const combatSpecs: readonly CtxSpec[] = [
      { phase: 'combat', night: 2 }, // combat_early
      { phase: 'combat', night: 10 }, // combat_mid
      { phase: 'combat', night: 17 }, // combat_late
      { phase: 'combat', night: 7, bossId: 'paper_judge', bossAlive: true, bossPhase: 1 }, // boss_p1
      { phase: 'combat', night: 14, bossId: 'thousand_lantern_pavilion', bossAlive: true, bossPhase: 2 }, // boss_p2
      { phase: 'combat', night: 20, bossId: 'ink_sea_lord', bossAlive: true, bossPhase: 3 }, // boss_p3
    ];

    for (const spec of combatSpecs) {
      const normal = runFinalStretchCycle({ ...spec, finalStretch: false });
      const tense = runFinalStretchCycle({ ...spec, finalStretch: true });
      expect(normal.debug.finalStretch).toBe(false);
      expect(tense.debug.finalStretch).toBe(true);
      expect(tense.oscCount - normal.oscCount).toBe(4);
      const countHz = (arr: readonly number[], target: number) =>
        arr.filter((hz) => Math.abs(hz - target) < 0.1).length;
      expect(countHz(tense.oscFrequencies, 739.99) - countHz(normal.oscFrequencies, 739.99)).toBe(3);
      expect(countHz(tense.oscFrequencies, 987.77) - countHz(normal.oscFrequencies, 987.77)).toBe(1);
    }

    // Shop mood ignores finalStretch completely (zero extra oscillators)
    const shopNormal = runFinalStretchCycle({ phase: 'shop', night: 3, shopOpen: true, finalStretch: false });
    const shopTense = runFinalStretchCycle({ phase: 'shop', night: 3, shopOpen: true, finalStretch: true });
    expect(shopTense.oscCount).toBe(shopNormal.oscCount);
  });

  it('layers 「墨竹清霜」 bamboo clapper + cold frost-xiao ornaments strictly on bamboo_grove combat moods with 0 drift on courtyard, winding_pavilion, shop, and Boss moods', () => {
    type CtxSpec = Parameters<ProceduralBgm['syncContext']>[0];
    const runMapCycle = (ctxSpec: CtxSpec) => {
      const mock = createMockAudio('running');
      const timers = createFakeTimerApi();
      const bgm = new ProceduralBgm(timers.api);
      try {
        bgm.attachContext(mock.ctx, mock.noiseBuffer);
        bgm.setSettings({ bgmEnabled: true, muted: false, masterVolume: 1 });
        bgm.syncContext(ctxSpec);
        const bpm = bgm.getDebugState().bpm;
        const stepDur = 60 / bpm / 2;
        let t = 1.0;
        for (let i = 0; i < 40 && bgm.getDebugState().scheduledSteps < 32; i++) {
          t += stepDur;
          mock.setTime(t);
          bgm.tick();
        }
        expect(bgm.getDebugState().scheduledSteps).toBeGreaterThanOrEqual(32);
        expect(mock.starts.length).toBe(mock.stops.length);
        for (let i = 0; i < mock.starts.length; i++) {
          expect(mock.stops[i]!).toBeGreaterThan(mock.starts[i]!);
        }
        for (const hz of mock.oscFrequencies) {
          expect(Number.isFinite(hz) && hz >= 40 && hz <= 3000).toBe(true);
        }
        const lastTimeByParam = new Map<number, number>();
        for (const r of mock.ramps) {
          expect(Number.isFinite(r.value) && Number.isFinite(r.time) && r.time >= 0).toBe(true);
          if (r.kind === 'exp') expect(r.value).toBeGreaterThan(0);
          const prev = lastTimeByParam.get(r.paramId);
          if (prev !== undefined) expect(r.time).toBeGreaterThanOrEqual(prev - 1e-9);
          lastTimeByParam.set(r.paramId, r.time);
        }
        return {
          debug: bgm.getDebugState(),
          oscCount: mock.oscCount,
          noiseCount: mock.noiseCount,
          oscFrequencies: mock.oscFrequencies,
        };
      } finally {
        bgm.destroy();
      }
    };

    const countHz = (arr: readonly number[], target: number) =>
      arr.filter((hz) => Math.abs(hz - target) < 0.2).length;

    // 1) All 3 combat moods on bamboo_grove add +4 oscillators (2 bamboo clappers + 2 frost xiao) and +2 breath noises
    const combatSpecs: readonly CtxSpec[] = [
      { phase: 'combat', night: 2 },
      { phase: 'combat', night: 10 },
      { phase: 'combat', night: 17 },
    ];
    for (const spec of combatSpecs) {
      const base = runMapCycle({ ...spec, arenaMapId: 'courtyard' });
      const grove = runMapCycle({ ...spec, arenaMapId: 'bamboo_grove' });
      expect(grove.debug.arenaMapId).toBe('bamboo_grove');
      expect(grove.oscCount - base.oscCount).toBe(4);
      expect(grove.noiseCount - base.noiseCount).toBe(2);
      expect(countHz(grove.oscFrequencies, 739.99) - countHz(base.oscFrequencies, 739.99)).toBe(2);
      expect(countHz(grove.oscFrequencies, 1174.66) - countHz(base.oscFrequencies, 1174.66)).toBe(1);
      expect(countHz(grove.oscFrequencies, 880.0) - countHz(base.oscFrequencies, 880.0)).toBe(1);
    }

    // 2) Zero drift on shop and Boss moods (boss_p1, boss_p2, boss_p3)
    const neutralSpecs: readonly CtxSpec[] = [
      { phase: 'shop', night: 2, shopOpen: true },
      { phase: 'combat', night: 7, bossId: 'paper_judge', bossAlive: true, bossPhase: 1 },
      { phase: 'combat', night: 14, bossId: 'thousand_lantern_pavilion', bossAlive: true, bossPhase: 2 },
      { phase: 'combat', night: 20, bossId: 'ink_sea_lord', bossAlive: true, bossPhase: 3 },
    ];
    for (const spec of neutralSpecs) {
      const base = runMapCycle({ ...spec, arenaMapId: 'courtyard' });
      const grove = runMapCycle({ ...spec, arenaMapId: 'bamboo_grove' });
      expect(grove.oscCount).toBe(base.oscCount);
      expect(grove.noiseCount).toBe(base.noiseCount);
    }
  });
});
