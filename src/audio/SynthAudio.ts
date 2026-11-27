import type { ScoreBreakdown, SimEvent } from '../sim/contracts';
import { SeededRng } from '../sim/core';

/** Chinese pentatonic scale (D major pentatonic across 2 octaves) for rising chimes. */
const PENTATONIC_HZ: readonly number[] = [
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0, // A5
  987.77, // B5
  1174.66, // D6
  1318.51, // E6
  1479.98, // F#6
  1760.0, // A6
] as const;

interface AudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private unavailable = false;
  private externalScoreAudio = false;

  // Rate limiting (in AudioContext seconds) to keep dense crowds crisp
  private lastSlashAt = -1;
  private lastHitAt = -1;
  private lastKillAt = -1;
  private lastPickupAt = -1;
  private autoPickupStreak = 0;

  /**
   * Call from a user gesture (keydown / pointerdown) to create and resume AudioContext.
   * Safe to call repeatedly; gracefully no-ops in headless / unsupported environments.
   */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore browser autoplay policy rejection until next gesture
      });
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.syncMasterGain();
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterGain();
  }

  isMuted(): boolean {
    return this.muted;
  }

  /**
   * When true, `handleEvents` skips auto-playing `playSpellCast` so an external
   * visual score animation (`ScoreAnimationUI`) can drive `playScoreStep` / `playScoreBurst`
   * in exact audio-visual sync without double-playing.
   */
  setExternalScoreAudio(enabled: boolean): void {
    this.externalScoreAudio = enabled;
  }

  /** Convenience helper to dispatch a batch of drained simulation events to synth cues. */
  handleEvents(events: readonly SimEvent[]): void {
    let sawHit = false;
    let sawCrit = false;
    let sawKill = false;
    let sawSlash = false;
    let sawDash = false;
    let sawHurt = false;
    let sawClear = false;
    let pickupCount = 0;
    let spellCastBreakdown: ScoreBreakdown | null = null;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'weapon_fired':
          sawSlash = true;
          break;
        case 'damage_dealt':
          sawHit = true;
          if (ev.crit) sawCrit = true;
          break;
        case 'enemy_killed':
          sawKill = true;
          break;
        case 'player_dashed':
          sawDash = true;
          break;
        case 'ink_collected':
          pickupCount += 1;
          break;
        case 'player_damaged':
          if (!ev.dodged) sawHurt = true;
          break;
        case 'night_cleared':
          sawClear = true;
          break;
        case 'spell_cast':
          spellCastBreakdown = ev.breakdown;
          break;
        default:
          break;
      }
    }

    if (sawDash) this.playDash();
    if (sawSlash) this.playBrushSlash();
    if (sawHit) this.playHit(sawCrit);
    if (sawKill) this.playEnemyKill();
    if (pickupCount > 0) this.playInkPickup();
    if (sawHurt) this.playPlayerHurt();
    if (sawClear) this.playNightClear();
    if (spellCastBreakdown && !this.externalScoreAudio) {
      this.playSpellCast(spellCastBreakdown);
    }
  }

  /** Bandpass-filtered white noise sweep evoking a crisp ink brush stroke. */
  playBrushSlash(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastSlashAt < 0.045) return;
    this.lastSlashAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.3, now);
    filter.frequency.setValueAtTime(1450, now);
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.13);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now, 0, 0.15);
    src.stop(now + 0.16);
  }

  /** Crisp ink thud on hit, plus resonant high harmonic chime on crit. */
  playHit(crit: boolean): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (!crit && now - this.lastHitAt < 0.032) return;
    this.lastHitAt = now;

    // Punchy low ink-impact body
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(crit ? 260 : 195, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.075);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(crit ? 0.3 : 0.2, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.095);

    if (crit) {
      // Resonant metallic/cinnabar crit accent
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(880, now);
      ping.frequency.exponentialRampToValueAtTime(1318.5, now + 0.045);

      const overtone = ctx.createOscillator();
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(1760, now);

      const pingGain = ctx.createGain();
      pingGain.gain.setValueAtTime(0.0001, now);
      pingGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

      const overGain = ctx.createGain();
      overGain.gain.setValueAtTime(0.0001, now);
      overGain.gain.linearRampToValueAtTime(0.07, now + 0.006);
      overGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

      ping.connect(pingGain);
      overtone.connect(overGain);
      pingGain.connect(this.masterGain);
      overGain.connect(this.masterGain);

      ping.start(now);
      overtone.start(now);
      ping.stop(now + 0.19);
      overtone.stop(now + 0.13);
    }
  }

  /** Soft wet ink-splat pop when an ink spirit disperses. */
  playEnemyKill(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastKillAt < 0.035) return;
    this.lastKillAt = now;

    // Liquid bubble pop
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(510, now + 0.028);
    osc.frequency.exponentialRampToValueAtTime(135, now + 0.1);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);

    // Subtle soft splat noise tail
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(900, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.09);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.1, 0.11);
      src.stop(now + 0.12);
    }
  }

  /** Airy wind-and-cloak whoosh on dash. */
  playDash(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.5, now);
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.055);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(now, 0.25, 0.18);
    src.stop(now + 0.19);
  }

  /** Gentle Chinese pentatonic chime rising in pitch across pickup streaks. */
  playInkPickup(streak?: number): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (now - this.lastPickupAt < 0.042) return;

    let stepIndex: number;
    if (typeof streak === 'number' && Number.isFinite(streak)) {
      stepIndex = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor(streak)));
    } else {
      if (now - this.lastPickupAt > 0.9) {
        this.autoPickupStreak = 0;
      } else {
        this.autoPickupStreak = Math.min(
          PENTATONIC_HZ.length - 1,
          this.autoPickupStreak + 1,
        );
      }
      stepIndex = this.autoPickupStreak;
    }
    this.lastPickupAt = now;

    const freq = PENTATONIC_HZ[stepIndex];

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(0.035, now + 0.008);
    harmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(gain);
    harmonic.connect(harmGain);
    gain.connect(this.masterGain);
    harmGain.connect(this.masterGain);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + 0.19);
    harmonic.stop(now + 0.12);
  }

  /** Low muted temple war-drum thump when the Lantern Bearer takes damage. */
  playPlayerHurt(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.21);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.42, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(320, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.006);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now, 0.4, 0.14);
      src.stop(now + 0.15);
    }
  }

  /** Warm resonant bronze temple bell harmonic signaling night survival. */
  playNightClear(): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    // Slight detuning on paired fundamental gives authentic cast-bronze beating shimmer
    const partials: readonly { freq: number; gain: number; decay: number }[] = [
      { freq: 220.0, gain: 0.22, decay: 1.45 },
      { freq: 221.4, gain: 0.16, decay: 1.35 },
      { freq: 440.0, gain: 0.11, decay: 1.05 },
      { freq: 659.25, gain: 0.08, decay: 0.85 },
      { freq: 1108.73, gain: 0.045, decay: 0.55 },
    ];

    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(p.gain, now + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.04);
    }
  }

  /**
   * Single rising Chinese D-major pentatonic guzheng/bell pluck synced to each
   * scoring step in `ScoreAnimationUI.onStepTick`.
   */
  playScoreStep(stepIndex: number): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const clampedIdx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor(stepIndex)));
    const freq = PENTATONIC_HZ[clampedIdx];
    const amp = 0.13 + (clampedIdx / Math.max(1, PENTATONIC_HZ.length - 1)) * 0.08;
    this.schedulePentatonicPluck(ctx, this.masterGain, now, freq, amp);
  }

  /**
   * Resonant deep bass + cast-bronze gong climax scaled to `finalScore`,
   * synced to `ScoreAnimationUI.onFinalBurst`.
   */
  playScoreBurst(finalScore: number, isFusion = false): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    this.scheduleScoreGongClimax(
      ctx,
      this.masterGain,
      ctx.currentTime,
      finalScore,
      isFusion,
    );
  }

  /**
   * Rising Chinese pentatonic guzheng/bell arpeggio (one step per score step, capped at 8)
   * culminating in a resonant bass + bronze gong impact scaled to finalScore.
   */
  playSpellCast(breakdown: ScoreBreakdown): void {
    const ctx = this.getReadyContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const rawSteps = breakdown.steps.length > 0 ? breakdown.steps.length : 3;
    const noteCount = Math.max(2, Math.min(8, rawSteps));
    const stepSpacing = 0.044;

    // 1. Rising pentatonic guzheng pluck + bell shimmer
    for (let i = 0; i < noteCount; i++) {
      const t = now + i * stepSpacing;
      const freq = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, i)];
      const noteAmp = 0.12 + (i / noteCount) * 0.08;
      this.schedulePentatonicPluck(ctx, this.masterGain, t, freq, noteAmp);
    }

    // 2. Climax resonant gong + bass impact scaled to finalScore
    const impactAt = now + noteCount * stepSpacing + 0.015;
    this.scheduleScoreGongClimax(
      ctx,
      this.masterGain,
      impactAt,
      breakdown.finalScore,
      breakdown.fusionType !== null,
    );
  }

  private schedulePentatonicPluck(
    ctx: AudioContext,
    dest: GainNode,
    startTime: number,
    freq: number,
    noteAmp: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 4.2, startTime);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.4, startTime + 0.16);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(noteAmp, startTime + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.2);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + 0.22);
  }

  private scheduleScoreGongClimax(
    ctx: AudioContext,
    dest: GainNode,
    impactAt: number,
    finalScore: number,
    isFusion: boolean,
  ): void {
    const scoreMag = Math.min(
      1,
      Math.max(0.25, (Math.log10(Math.max(10, finalScore)) - 0.8) / 2.4),
    );

    // Deep resonant strike
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isFusion ? 165 : 146.83, impactAt);
    sub.frequency.exponentialRampToValueAtTime(55, impactAt + 0.34);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, impactAt);
    subGain.gain.linearRampToValueAtTime(0.26 + scoreMag * 0.16, impactAt + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, impactAt + 0.42);

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(impactAt);
    sub.stop(impactAt + 0.45);

    // Cast-bronze gong shimmering partials
    const gongPartials = isFusion
      ? [293.66, 295.4, 440.0, 587.33, 880.0]
      : [293.66, 295.2, 587.33];
    const decay = 0.48 + scoreMag * 0.48;

    for (let p = 0; p < gongPartials.length; p++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(gongPartials[p], impactAt);

      const g = ctx.createGain();
      const amp = (0.14 / (p + 1)) * (0.7 + scoreMag * 0.5);
      g.gain.setValueAtTime(0.0001, impactAt);
      g.gain.linearRampToValueAtTime(amp, impactAt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, impactAt + decay);

      osc.connect(g);
      g.connect(dest);
      osc.start(impactAt);
      osc.stop(impactAt + decay + 0.04);
    }
  }

  destroy(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
    this.lastSlashAt = -1;
    this.lastHitAt = -1;
    this.lastKillAt = -1;
    this.lastPickupAt = -1;
    this.autoPickupStreak = 0;
  }

  // --- Internal AudioContext lifecycle ---

  private ensureContext(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) return this.ctx;

    const win = globalThis as unknown as AudioWindow;
    const Ctor = win.AudioContext ?? win.webkitAudioContext;
    if (!Ctor) {
      this.unavailable = true;
      return null;
    }

    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.buildNoiseBuffer(ctx);
      return ctx;
    } catch {
      this.unavailable = true;
      return null;
    }
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      return null;
    }
    return ctx;
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(
      this.muted ? 0 : 0.42,
      this.ctx.currentTime,
      0.015,
    );
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 1.0));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = new SeededRng('inkwick-audio-noise-v1');
    for (let i = 0; i < length; i++) {
      data[i] = rng.next() * 2 - 1;
    }
    return buffer;
  }
}
