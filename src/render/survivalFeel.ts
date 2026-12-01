import type { GamePhase } from '../sim/contracts';

export const LOW_HP_THRESHOLD = 0.3;
export const CRITICAL_HP_THRESHOLD = 0.18;
export const LOW_HP_RECOVERY_HYSTERESIS = 0.34;
export const CRITICAL_HP_RECOVERY_HYSTERESIS = 0.22;

export interface LowHpFeelSpec {
  readonly hpRatio: number;
  readonly isLowHp: boolean;
  readonly isCritical: boolean;
  readonly severity: number;
  readonly lanternScaleMult: number;
  readonly lanternAlphaMult: number;
  readonly flickerAmp: number;
  readonly cornerVeilAlpha: number;
}

export interface MutableLowHpFeelSpec {
  hpRatio: number;
  isLowHp: boolean;
  isCritical: boolean;
  severity: number;
  lanternScaleMult: number;
  lanternAlphaMult: number;
  flickerAmp: number;
  cornerVeilAlpha: number;
}

export interface LowHpWarningState {
  wasLowHp: boolean;
  wasCritical: boolean;
}

export type LowHpWarningCue = 'none' | 'low' | 'critical';

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Allocate a reusable scratch object once for zero-allocation 60Hz `resolveLowHpFeelInto` calls. */
export function createLowHpFeelScratch(): MutableLowHpFeelSpec {
  return {
    hpRatio: 1,
    isLowHp: false,
    isCritical: false,
    severity: 0,
    lanternScaleMult: 1,
    lanternAlphaMult: 1,
    flickerAmp: 0,
    cornerVeilAlpha: 0,
  };
}

/**
 * Zero-allocation in-place resolver for the "灯油告急" (low lantern oil / low HP)
 * audiovisual presentation tier. Writes into `out` and returns it as `LowHpFeelSpec`.
 */
export function resolveLowHpFeelInto(
  hp: number,
  maxHp: number,
  phase: GamePhase,
  out: MutableLowHpFeelSpec,
): LowHpFeelSpec {
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0) {
    out.hpRatio = 0;
    out.isLowHp = false;
    out.isCritical = false;
    out.severity = 0;
    out.lanternScaleMult = 1;
    out.lanternAlphaMult = 1;
    out.flickerAmp = 0;
    out.cornerVeilAlpha = 0;
    return out;
  }

  const hpRatio = hp <= 0 ? 0 : Math.min(1, hp / maxHp);
  out.hpRatio = hpRatio;

  if (phase !== 'combat' || hp <= 0 || hpRatio >= LOW_HP_THRESHOLD) {
    out.isLowHp = false;
    out.isCritical = false;
    out.severity = 0;
    out.lanternScaleMult = 1;
    out.lanternAlphaMult = 1;
    out.flickerAmp = 0;
    out.cornerVeilAlpha = 0;
    return out;
  }

  const severity = clamp01((LOW_HP_THRESHOLD - hpRatio) / LOW_HP_THRESHOLD);
  out.isLowHp = true;
  out.isCritical = hpRatio < CRITICAL_HP_THRESHOLD;
  out.severity = severity;
  out.lanternScaleMult = 1 - severity * 0.24;
  out.lanternAlphaMult = 1 - severity * 0.22;
  out.flickerAmp = 0.04 + severity * 0.08;
  out.cornerVeilAlpha = 0.05 + severity * 0.13;
  return out;
}

/**
 * Pure single-source-of-truth resolver for the "灯油告急" (low lantern oil / low HP)
 * audiovisual presentation tier. Strictly zero Phaser / DOM dependencies so ArenaRenderer,
 * ArenaScene, SynthAudio and unit tests share identical thresholds and safety guards.
 */
export function resolveLowHpFeel(
  hp: number,
  maxHp: number,
  phase: GamePhase = 'combat',
): LowHpFeelSpec {
  return resolveLowHpFeelInto(hp, maxHp, phase, createLowHpFeelScratch());
}

/**
 * Zero-allocation dual-hysteresis edge detector for the low-HP / critical-HP heartbeat cue:
 * - Low-HP threshold < 30% resets only once HP recovers to >= 34% (`LOW_HP_RECOVERY_HYSTERESIS`)
 * - Critical-HP threshold < 18% resets once HP recovers to >= 22% (`CRITICAL_HP_RECOVERY_HYSTERESIS`)
 *   while keeping `wasLowHp` latched so bouncing 15% -> 25% -> 15% never emits a spurious `'low'` cue
 *   and cleanly re-arms `'critical'`, whereas 15% -> 20% -> 15% stays suppressed.
 */
export function stepLowHpAudioWarning(
  state: LowHpWarningState,
  feel: Readonly<LowHpFeelSpec>,
  isActiveCombat: boolean,
): LowHpWarningCue {
  if (!isActiveCombat || !Number.isFinite(feel.hpRatio) || feel.hpRatio <= 0) {
    state.wasLowHp = false;
    state.wasCritical = false;
    return 'none';
  }
  if (feel.hpRatio >= LOW_HP_RECOVERY_HYSTERESIS) {
    state.wasLowHp = false;
    state.wasCritical = false;
    return 'none';
  }
  if (feel.hpRatio >= CRITICAL_HP_RECOVERY_HYSTERESIS) {
    state.wasCritical = false;
  }
  if (!state.wasCritical && feel.isCritical) {
    state.wasLowHp = true;
    state.wasCritical = true;
    return 'critical';
  }
  if (!state.wasLowHp && feel.isLowHp) {
    state.wasLowHp = true;
    return 'low';
  }
  return 'none';
}
