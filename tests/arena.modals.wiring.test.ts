import { describe, expect, it } from 'vitest';
import { SynthAudio } from '../src/audio/SynthAudio';
import {
  createDefaultMetaSave,
  createMemoryStorage,
  loadMetaSave,
  saveMetaSave,
} from '../src/sim/meta';
import { sanitizeAccessibilitySettings } from '../src/ui/metaUiViewModel';

describe('Real-game Settings & Codex modal wiring — audio volume scaling & MetaSave settings persistence', () => {
  it('scales SynthAudio masterGain cleanly via setAudioSettings(), skips voices at 0% volume, clamps invalid inputs, and keeps mute independent', () => {
    let oscCount = 0;
    const gainTargets: number[] = [];
    const makeParam = (onTarget?: (v: number) => void) => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setTargetAtTime(v: number) {
        onTarget?.(v);
      },
    });
    const fakeCtx = {
      currentTime: 5,
      state: 'running',
      sampleRate: 44100,
      destination: {},
      resume: () => Promise.resolve(),
      close: () => Promise.resolve(),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({
        type: 'lowpass',
        Q: makeParam(),
        frequency: makeParam(),
        connect() {},
      }),
      createBuffer: (_c: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      }),
      createBufferSource: () => ({
        buffer: null,
        connect() {},
        start() {},
        stop() {},
      }),
      createOscillator: () => {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: makeParam(),
          connect() {},
          start() {},
          stop() {},
        };
      },
    };

    const audio = new SynthAudio();
    const internal = audio as unknown as {
      ctx: unknown;
      masterGain: { gain: ReturnType<typeof makeParam>; connect(): void };
      noiseBuffer: unknown;
    };
    internal.ctx = fakeCtx;
    internal.masterGain = {
      gain: makeParam((v) => gainTargets.push(v)),
      connect() {},
    };
    internal.noiseBuffer = { getChannelData: () => new Float32Array(64) };

    // 1) Default settings match MetaSave defaults (0.8 / 0.9 / bgmEnabled: true)
    expect(audio.getAudioSettings()).toEqual({
      masterVolume: 0.8,
      sfxVolume: 0.9,
      bgmEnabled: true,
    });

    // 2) Setting explicit volumes scales masterGain = 0.42 * master * sfx
    audio.setAudioSettings({ masterVolume: 0.5, sfxVolume: 0.5, bgmEnabled: false });
    expect(audio.getAudioSettings()).toEqual({
      masterVolume: 0.5,
      sfxVolume: 0.5,
      bgmEnabled: false,
    });
    expect(gainTargets[gainTargets.length - 1]).toBeCloseTo(0.42 * 0.25, 5);

    // 3) Clamping out-of-range & NaN values safely
    audio.setAudioSettings({ masterVolume: 1.8, sfxVolume: -0.4 });
    expect(audio.getAudioSettings().masterVolume).toBe(1);
    expect(audio.getAudioSettings().sfxVolume).toBe(0);
    audio.setAudioSettings({ masterVolume: Number.NaN, sfxVolume: 0 });
    expect(audio.getAudioSettings().masterVolume).toBe(1);

    // 4) At 0% sfxVolume or 0% masterVolume, playing cues allocates 0 AudioNodes
    oscCount = 0;
    audio.playBronzeBell(4);
    expect(oscCount).toBe(0);

    // 5) Restoring volume allows playback; toggleMute() stays independent of saved sliders
    audio.setAudioSettings({ masterVolume: 1, sfxVolume: 1 });
    fakeCtx.currentTime += 1;
    audio.playBronzeBell(4);
    expect(oscCount).toBeGreaterThan(0);

    expect(audio.toggleMute()).toBe(true);
    expect(gainTargets[gainTargets.length - 1]).toBe(0);
    expect(audio.getAudioSettings().masterVolume).toBe(1);
    expect(audio.toggleMute()).toBe(false);
    expect(gainTargets[gainTargets.length - 1]).toBeCloseTo(0.42, 5);

    audio.destroy();
  });

  it('persists sanitized accessibility settings through MetaSave storage and restores them on reload', () => {
    const storage = createMemoryStorage();
    const base = createDefaultMetaSave('2026-11-30T00:00:00.000Z');

    const updatedSettings = sanitizeAccessibilitySettings({
      masterVolume: 0.45,
      sfxVolume: 0.65,
      bgmEnabled: false,
      screenShakeScale: 0.2,
      showDamageNumbers: false,
      graphicsQuality: 'low',
      reduceScreenMotion: true,
    });

    const saveRes = saveMetaSave(storage, {
      ...base,
      updatedAt: '2026-11-30T07:15:00.000Z',
      settings: updatedSettings,
    });
    expect(saveRes.ok).toBe(true);

    const loaded = loadMetaSave(storage, '2026-11-30T07:20:00.000Z');
    expect(loaded.recoveredFromCorruption).toBe(false);
    expect(loaded.data.settings).toEqual({
      masterVolume: 0.45,
      sfxVolume: 0.65,
      bgmEnabled: false,
      screenShakeScale: 0.2,
      showDamageNumbers: false,
      graphicsQuality: 'low',
      reduceScreenMotion: true,
    });
  });
});
