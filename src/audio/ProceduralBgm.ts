import type { ArenaMapId, BossId, GamePhase } from '../sim/contracts';

/**
 * Adaptive musical mood for the pure Web Audio procedural Sumi-e pentatonic BGM engine.
 * All active moods share the D-major / B-minor pentatonic pitch collection `{D, E, F#, A, B}`
 * so every background voice stays 100% consonant with in-game SFX chimes & score bursts.
 */
export type BgmMood =
  | 'silent'
  | 'shop'
  | 'combat_early'
  | 'combat_mid'
  | 'combat_late'
  | 'boss_p1'
  | 'boss_p2'
  | 'boss_p3'
  | 'victory'
  | 'defeat';

export interface BgmSceneContext {
  readonly phase: GamePhase;
  readonly night: number;
  readonly arenaMapId?: ArenaMapId;
  readonly walkerSelectOpen?: boolean;
  readonly shopOpen?: boolean;
  readonly bossId?: BossId | null;
  readonly bossPhase?: number;
  readonly bossAlive?: boolean;
  readonly bossDefeatedClimax?: boolean;
  readonly paused?: boolean;
  readonly lowHp?: boolean;
  /** True during final 10s of a normal night or final-phase Boss <= 25% HP execute stretch. */
  readonly finalStretch?: boolean;
}

export interface BgmSettingsPatch {
  readonly masterVolume?: number;
  readonly bgmEnabled?: boolean;
  readonly muted?: boolean;
}

export interface BgmGainInput {
  readonly muted: boolean;
  readonly bgmEnabled: boolean;
  readonly masterVolume: number;
  readonly mood: BgmMood;
  readonly paused: boolean;
  readonly tabHidden: boolean;
  readonly climaxDuck: boolean;
  readonly lowHp?: boolean;
}

export interface BgmDebugState {
  readonly mood: BgmMood;
  readonly arenaMapId: ArenaMapId;
  readonly bossId: BossId | null;
  readonly bpm: number;
  readonly playing: boolean;
  readonly paused: boolean;
  readonly tabHidden: boolean;
  readonly climaxDuck: boolean;
  readonly finalStretch: boolean;
  readonly effectiveGain: number;
  readonly stepIndex: number;
  readonly scheduledSteps: number;
}

export interface BgmTimerApi {
  readonly setInterval: (cb: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval: (id: ReturnType<typeof setInterval>) => void;
}

interface BgmMoodPattern {
  readonly bpm: number;
  readonly mixScale: number;
  /** 32 eighth-note steps (4 bars of 4/4): guqin/guzheng melody Hz (0 = rest) */
  readonly melody: readonly number[];
  /** 32 eighth-note steps: low anchor bass / open-fifth pluck Hz (0 = rest) */
  readonly bass: readonly number[];
  /** 32 eighth-note steps: breathy xiao bamboo flute pad Hz (0 = rest) */
  readonly flute: readonly number[];
  /** 32 eighth-note steps: frame-drum / taiko velocity in [0, 1] (0 = rest) */
  readonly drum: readonly number[];
  /** 32 eighth-note steps: bamboo woodblock velocity in [0, 1] (0 = rest) */
  readonly wood: readonly number[];
  /** 32 eighth-note steps: bronze temple bell accent Hz (0 = rest) */
  readonly bell: readonly number[];
  readonly pluckDecaySec: number;
  readonly pluckBrightness: number;
}

const PATTERN_STEPS = 32;
const BGM_BASE_GAIN = 0.2;
const PAUSED_DUCK_SCALE = 0.35;
const LOW_HP_DUCK_SCALE = 0.84;
const TICK_INTERVAL_MS = 90;
const LOOKAHEAD_SEC = 0.24;
const MAX_STEPS_PER_TICK = 4;
const MIN_EXP_GAIN = 0.0001;

/**
 * 「曲水青岚」 Winding Pavilion combat ornament tables (32 eighth-note steps, D-major pentatonic):
 * sparse crystalline water-drop harmonics + airy pavilion breeze-xiao swells layered ONLY on
 * `winding_pavilion` combat moods (`courtyard` remains 100% bit-identical).
 */
const WINDING_WATER_CHIME_EARLY: readonly number[] = [
  0, 0, 0, 1174.66, 0, 0, 0, 0,
  0, 0, 0, 1479.98, 0, 0, 0, 0,
  0, 0, 0, 1318.51, 0, 0, 0, 0,
  0, 0, 0, 987.77, 0, 0, 0, 0,
];
const WINDING_WATER_CHIME_MIDLATE: readonly number[] = [
  0, 0, 0, 1174.66, 0, 0, 0, 1760.0,
  0, 0, 0, 1479.98, 0, 0, 0, 0,
  0, 0, 0, 1318.51, 0, 0, 0, 1479.98,
  0, 0, 0, 987.77, 0, 0, 0, 0,
];
const WINDING_BREEZE_XIAO: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 1174.66, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 880.0, 0,
];

/**
 * 「墨竹清霜」 Bamboo Grove combat ornament tables (32 eighth-note steps, D-major pentatonic):
 * crisp woody bamboo clapper taps (竹梆) + delicate airy frost-xiao notes (寒箫) layered ONLY
 * on `bamboo_grove` combat moods (`courtyard`, `winding_pavilion`, non-combat & Boss moods
 * remain 100% bit-identical).
 */
const BAMBOO_CLAPPER_EARLY_MID: readonly number[] = [
  0, 0, 0, 0, 0, 0, 1, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 1, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const BAMBOO_CLAPPER_LATE: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const BAMBOO_FROST_XIAO: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 1174.66, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 880.0, 0, 0, 0, 0, 0,
];

/**
 * Boss-specific signature acoustic ornament tables (32 eighth-note steps, strictly D-pentatonic
 * within [40Hz, 3000Hz]) layered ONLY when the corresponding Boss is alive in boss_p1/p2/p3:
 * - Paper Judge (N7): courtroom wooden gavel clacks (惊堂木)
 * - Thousand Lantern Pavilion (N14): golden temple lantern chimes (千灯金铃)
 * - Ink Sea Lord (N20): deep abyssal tidal sub-swells (瀚海雷鼓)
 */
const BOSS_JUDGE_GAVEL_STEPS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0.78, 0,
  0, 0, 0, 0, 0, 0, 0.92, 0,
  0, 0, 0, 0, 0, 0, 0.78, 0,
  0, 0, 0, 0, 0, 0, 1.0, 0,
];
const BOSS_PAVILION_CHIME_P1: readonly number[] = [
  0, 0, 739.99, 0, 0, 0, 0, 0,
  0, 0, 880.0, 0, 0, 0, 0, 0,
  0, 0, 659.25, 0, 0, 0, 0, 0,
  0, 0, 587.33, 0, 0, 0, 0, 0,
];
const BOSS_PAVILION_CHIME_P2: readonly number[] = [
  0, 0, 739.99, 0, 0, 0, 987.77, 0,
  0, 0, 880.0, 0, 0, 0, 0, 0,
  0, 0, 659.25, 0, 0, 0, 739.99, 0,
  0, 0, 587.33, 0, 0, 0, 0, 0,
];
const BOSS_INK_SEA_SWELL_P1: readonly number[] = [
  73.42, 0, 0, 0, 0, 0, 0, 0,
  110.0, 0, 0, 0, 0, 0, 0, 0,
  73.42, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
];
const BOSS_INK_SEA_SWELL_P2P3: readonly number[] = [
  73.42, 0, 0, 0, 0, 0, 0, 0,
  110.0, 0, 0, 0, 0, 0, 0, 0,
  73.42, 0, 0, 0, 0, 0, 0, 0,
  73.42, 0, 0, 0, 0, 0, 0, 0,
];

// Shared D-major / B-minor pentatonic pitch collection (Hz) — consonant with SynthAudio.PENTATONIC_HZ
const _ = 0;
const B2 = 123.47;
const D3 = 146.83;
const E3 = 164.81;
const Fs3 = 185.0;
const A3 = 220.0;
const B3 = 246.94;
const D4 = 293.66;
const E4 = 329.63;
const Fs4 = 369.99;
const A4 = 440.0;
const B4 = 493.88;
const D5 = 587.33;
const E5 = 659.25;
const Fs5 = 739.99;
const A5 = 880.0;
const B5 = 987.77;
const D6 = 1174.66;

const MOOD_PATTERNS: Readonly<Record<Exclude<BgmMood, 'silent'>, BgmMoodPattern>> = {
  // 夜市 / 行者选屏 — 「墨市清茗」: airy D-pentatonic guqin with generous silence
  shop: {
    bpm: 76,
    mixScale: 0.78,
    pluckDecaySec: 0.78,
    pluckBrightness: 2.1,
    melody: [
      D4, _, Fs4, _, A4, _, _, Fs4,
      E4, _, _, D4, B3, _, _, _,
      D4, _, A4, _, B4, _, D5, _,
      A4, _, Fs4, _, E4, _, D4, _,
    ],
    bass: [
      D3, _, _, _, _, _, _, _,
      A3, _, _, _, _, _, _, _,
      B2, _, _, _, _, _, _, _,
      Fs3, _, _, _, A3, _, _, _,
    ],
    flute: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    wood: [
      0, 0, 0, 0, 0.32, 0, 0, 0,
      0, 0, 0, 0, 0.26, 0, 0, 0,
      0, 0, 0, 0, 0.34, 0, 0, 0,
      0, 0, 0, 0, 0.24, 0, 0, 0,
    ],
    bell: [
      D5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Nights 1–6 — 「初夜行灯」: flowing D-pentatonic plucked momentum + light drum
  combat_early: {
    bpm: 104,
    mixScale: 0.9,
    pluckDecaySec: 0.52,
    pluckBrightness: 2.45,
    melody: [
      D4, _, Fs4, A4, B4, _, A4, Fs4,
      E4, _, Fs4, _, A4, _, _, _,
      D5, _, B4, A4, Fs4, _, A4, B4,
      A4, _, Fs4, E4, D4, _, _, _,
    ],
    bass: [
      D3, _, _, _, A3, _, _, _,
      E3, _, _, _, A3, _, _, _,
      B2, _, _, _, Fs3, _, _, _,
      A3, _, _, _, D3, _, _, _,
    ],
    flute: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      D5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0.58, 0, 0, 0, 0, 0, 0.34, 0,
      0.5, 0, 0, 0, 0, 0, 0.3, 0,
      0.62, 0, 0, 0, 0, 0, 0.36, 0,
      0.52, 0, 0, 0, 0.36, 0, 0, 0,
    ],
    wood: [
      0, 0, 0.42, 0, 0, 0, 0, 0.26,
      0, 0, 0.38, 0, 0, 0, 0, 0.24,
      0, 0, 0.44, 0, 0, 0, 0, 0.28,
      0, 0, 0.4, 0, 0, 0, 0.32, 0,
    ],
    bell: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Nights 8–13 — 「深更逐影」: energized A/E-centered pulse + syncopated percussion
  combat_mid: {
    bpm: 114,
    mixScale: 0.95,
    pluckDecaySec: 0.44,
    pluckBrightness: 2.65,
    melody: [
      E4, _, A4, B4, D5, _, B4, A4,
      Fs4, _, A4, _, E4, _, Fs4, _,
      A4, _, B4, D5, E5, _, D5, B4,
      A4, _, Fs4, E4, B3, _, E4, _,
    ],
    bass: [
      A3, _, _, _, E3, _, _, _,
      Fs3, _, _, _, E3, _, _, _,
      B2, _, _, _, Fs3, _, _, _,
      E3, _, _, _, A3, _, _, _,
    ],
    flute: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      E5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0.72, 0, 0, 0.36, 0, 0, 0.46, 0,
      0.66, 0, 0, 0, 0.42, 0, 0.38, 0,
      0.76, 0, 0, 0.38, 0, 0, 0.5, 0,
      0.68, 0, 0, 0, 0.48, 0, 0.4, 0,
    ],
    wood: [
      0, 0, 0.48, 0, 0, 0.32, 0, 0,
      0, 0, 0.44, 0, 0, 0, 0.34, 0.28,
      0, 0, 0.5, 0, 0, 0.34, 0, 0,
      0, 0, 0.46, 0, 0, 0.36, 0, 0.32,
    ],
    bell: [
      A4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Nights 15–19 — 「终夜玄潮」: dark B-minor pentatonic endgame urgency
  combat_late: {
    bpm: 122,
    mixScale: 1.0,
    pluckDecaySec: 0.38,
    pluckBrightness: 2.8,
    melody: [
      B4, _, D5, _, E5, D5, B4, A4,
      Fs4, _, A4, B4, A4, _, Fs4, _,
      B4, D5, E5, _, Fs5, E5, D5, B4,
      A4, _, Fs4, E4, Fs4, _, B3, _,
    ],
    bass: [
      B2, _, _, B2, Fs3, _, _, _,
      E3, _, _, E3, D3, _, _, _,
      B2, _, _, B2, E3, _, _, _,
      Fs3, _, _, _, B2, _, Fs3, _,
    ],
    flute: [
      B4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0.82, 0, 0, 0.44, 0.56, 0, 0.48, 0,
      0.78, 0, 0.36, 0, 0.54, 0, 0.46, 0,
      0.86, 0, 0, 0.46, 0.6, 0, 0.52, 0,
      0.8, 0, 0.4, 0, 0.62, 0, 0.5, 0.36,
    ],
    wood: [
      0, 0, 0.46, 0, 0, 0, 0.36, 0,
      0, 0.3, 0.44, 0, 0, 0, 0.38, 0,
      0, 0, 0.5, 0, 0, 0.34, 0.4, 0,
      0, 0.32, 0.48, 0, 0, 0.38, 0, 0.34,
    ],
    bell: [
      B4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Boss Phase 1 — 「墨阵临敌」: heavy ceremonial B-minor march
  boss_p1: {
    bpm: 124,
    mixScale: 1.04,
    pluckDecaySec: 0.36,
    pluckBrightness: 2.9,
    melody: [
      B4, _, _, A4, B4, _, D5, _,
      E5, _, D5, B4, A4, _, Fs4, _,
      B4, _, D5, _, Fs5, _, E5, D5,
      B4, _, A4, Fs4, E4, _, Fs4, _,
    ],
    bass: [
      B2, _, B2, _, Fs3, _, _, _,
      E3, _, E3, _, Fs3, _, _, _,
      B2, _, B2, _, D3, _, E3, _,
      Fs3, _, _, E3, B2, _, _, _,
    ],
    flute: [
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0.9, 0, 0, 0.48, 0.68, 0, 0.52, 0,
      0.86, 0, 0.42, 0, 0.64, 0, 0.5, 0,
      0.92, 0, 0, 0.5, 0.72, 0, 0.56, 0,
      0.88, 0, 0.46, 0.38, 0.7, 0, 0.56, 0.42,
    ],
    wood: [
      0, 0, 0.52, 0, 0, 0, 0.4, 0,
      0, 0, 0.5, 0, 0, 0.36, 0, 0,
      0, 0, 0.54, 0, 0, 0, 0.42, 0.34,
      0, 0, 0.52, 0, 0, 0.4, 0, 0.38,
    ],
    bell: [
      B4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Boss Phase 2 — 「破纸裂灯」: accelerated driving counter-line + double drums
  boss_p2: {
    bpm: 132,
    mixScale: 1.08,
    pluckDecaySec: 0.32,
    pluckBrightness: 3.1,
    melody: [
      B4, D5, Fs5, _, E5, D5, B4, A4,
      B4, _, D5, E5, Fs5, _, E5, _,
      A5, _, Fs5, E5, D5, B4, D5, E5,
      Fs5, _, E5, D5, B4, A4, Fs4, _,
    ],
    bass: [
      B2, _, B2, Fs3, B2, _, Fs3, _,
      E3, _, E3, Fs3, D3, _, E3, _,
      B2, _, B2, D3, E3, _, Fs3, _,
      Fs3, _, E3, D3, B2, _, Fs3, _,
    ],
    flute: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      A5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0.94, 0, 0.44, 0.52, 0.76, 0, 0.58, 0.38,
      0.9, 0, 0.48, 0, 0.72, 0, 0.56, 0.42,
      0.96, 0, 0.46, 0.56, 0.8, 0, 0.62, 0.42,
      0.92, 0, 0.52, 0.46, 0.78, 0.44, 0.64, 0.5,
    ],
    wood: [
      0, 0.34, 0.56, 0, 0, 0.4, 0, 0.34,
      0, 0.36, 0.54, 0, 0, 0.42, 0.36, 0,
      0, 0.38, 0.58, 0, 0, 0.44, 0, 0.38,
      0, 0.4, 0.56, 0, 0.36, 0.46, 0, 0.44,
    ],
    bell: [
      B4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Boss Phase 3 — 「墨海吞天」: peak Ink Sea Lord climax ostinato
  boss_p3: {
    bpm: 140,
    mixScale: 1.12,
    pluckDecaySec: 0.28,
    pluckBrightness: 3.3,
    melody: [
      B4, D5, E5, Fs5, A5, Fs5, E5, D5,
      B4, D5, Fs5, E5, D5, B4, A4, Fs4,
      B4, D5, E5, Fs5, B5, A5, Fs5, E5,
      Fs5, E5, D5, B4, A4, B4, D5, Fs5,
    ],
    bass: [
      B2, B2, Fs3, _, B2, B2, E3, _,
      D3, D3, E3, _, Fs3, Fs3, E3, _,
      B2, B2, D3, _, E3, E3, Fs3, _,
      Fs3, E3, D3, B2, Fs3, _, B2, _,
    ],
    flute: [
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      B5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      1.0, 0, 0.5, 0.58, 0.84, 0, 0.64, 0.46,
      0.96, 0, 0.54, 0.46, 0.8, 0, 0.62, 0.5,
      1.0, 0, 0.52, 0.6, 0.88, 0, 0.68, 0.48,
      0.98, 0.48, 0.58, 0.54, 0.86, 0.52, 0.72, 0.58,
    ],
    wood: [
      0, 0.4, 0.6, 0, 0.36, 0.46, 0, 0.4,
      0, 0.42, 0.58, 0, 0.38, 0.48, 0.4, 0,
      0, 0.44, 0.62, 0, 0.4, 0.5, 0, 0.44,
      0, 0.46, 0.6, 0.38, 0.42, 0.52, 0, 0.48,
    ],
    bell: [
      B4, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      Fs5, _, _, _, _, _, _, _,
      B5, _, _, _, _, _, _, _,
    ],
  },

  // Victory — 「破晓长明」: warm golden D-major dawn resolution
  victory: {
    bpm: 72,
    mixScale: 0.76,
    pluckDecaySec: 0.92,
    pluckBrightness: 2.2,
    melody: [
      D4, _, Fs4, _, A4, _, D5, _,
      Fs5, _, E5, _, D5, _, A4, _,
      B4, _, D5, _, Fs5, _, A5, _,
      Fs5, _, D5, _, A4, _, D5, _,
    ],
    bass: [
      D3, _, _, _, _, _, _, _,
      A3, _, _, _, _, _, _, _,
      B2, _, _, _, _, _, _, _,
      D3, _, _, _, A3, _, _, _,
    ],
    flute: [
      D5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      Fs5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    wood: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    bell: [
      D6, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      A5, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },

  // Defeat — 「残灯未烬」: sparse dignified descending B-minor guqin lament
  defeat: {
    bpm: 64,
    mixScale: 0.68,
    pluckDecaySec: 0.95,
    pluckBrightness: 1.75,
    melody: [
      Fs4, _, _, _, E4, _, _, _,
      D4, _, _, _, B3, _, _, _,
      E4, _, _, _, D4, _, _, _,
      B3, _, _, _, _, _, _, _,
    ],
    bass: [
      B2, _, _, _, _, _, _, _,
      Fs3, _, _, _, _, _, _, _,
      E3, _, _, _, _, _, _, _,
      B2, _, _, _, _, _, _, _,
    ],
    flute: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
    drum: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    wood: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    bell: [
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
      _, _, _, _, _, _, _, _,
    ],
  },
};

/** Pure deterministic resolver mapping live game state to its adaptive BGM mood. */
export function resolveBgmMood(context: BgmSceneContext): BgmMood {
  if (context.walkerSelectOpen) {
    return 'shop';
  }
  if (context.phase === 'victory') {
    return 'victory';
  }
  if (context.phase === 'defeat') {
    return 'defeat';
  }
  if (context.phase === 'shop' || context.shopOpen) {
    return 'shop';
  }
  if (context.bossDefeatedClimax) {
    return 'silent';
  }
  if (context.phase === 'combat') {
    if (context.bossId && context.bossAlive !== false) {
      const phase =
        typeof context.bossPhase === 'number' && Number.isFinite(context.bossPhase)
          ? Math.floor(context.bossPhase)
          : 1;
      if (phase >= 3) return 'boss_p3';
      if (phase >= 2) return 'boss_p2';
      return 'boss_p1';
    }
    const night =
      typeof context.night === 'number' && Number.isFinite(context.night)
        ? Math.floor(context.night)
        : 1;
    if (night >= 15) return 'combat_late';
    if (night >= 8) return 'combat_mid';
    return 'combat_early';
  }
  return 'silent';
}

/** Pure BGM bus gain calculation (independent of sfxVolume; honors mute, bgmEnabled, pause, climax & tab visibility). */
export function computeEffectiveBgmGain(input: BgmGainInput): number {
  if (
    input.muted ||
    !input.bgmEnabled ||
    input.tabHidden ||
    input.climaxDuck ||
    input.mood === 'silent'
  ) {
    return 0;
  }
  const master =
    Number.isFinite(input.masterVolume)
      ? Math.max(0, Math.min(1, input.masterVolume))
      : 0;
  if (master <= 0.0001) return 0;

  const pattern = MOOD_PATTERNS[input.mood];
  let gain = BGM_BASE_GAIN * master * pattern.mixScale;
  if (input.paused) {
    gain *= PAUSED_DUCK_SCALE;
  } else if (input.lowHp) {
    gain *= LOW_HP_DUCK_SCALE;
  }
  return gain;
}

export function getBgmMoodBpm(mood: BgmMood): number {
  return mood === 'silent' ? 0 : MOOD_PATTERNS[mood].bpm;
}

/**
 * Pure Web Audio procedural Sumi-e pentatonic BGM scheduler & voice synthesizer.
 * Connects its own `bgmGain` directly to `ctx.destination` so `sfxVolume = 0` never silences BGM.
 */
export class ProceduralBgm {
  private ctx: AudioContext | null = null;
  private bgmGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly timerApi: BgmTimerApi;

  private masterVolume = 0.8;
  private bgmEnabled = true;
  private muted = false;
  private mood: BgmMood = 'silent';
  private arenaMapId: ArenaMapId = 'courtyard';
  private bossId: BossId | null = null;
  private paused = false;
  private lowHp = false;
  private tabHidden = false;
  private climaxDuck = false;
  private finalStretch = false;
  private destroyed = false;

  private intervalId: ReturnType<typeof setInterval> | null = null;
  private stepIndex = 0;
  private nextStepTime = 0;
  private scheduledSteps = 0;

  constructor(timerApi?: BgmTimerApi) {
    this.timerApi = timerApi ?? {
      setInterval: (cb, ms) => globalThis.setInterval(cb, ms),
      clearInterval: (id) => globalThis.clearInterval(id),
    };
  }

  attachContext(ctx: AudioContext, noiseBuffer: AudioBuffer | null): void {
    if (this.destroyed) return;
    if (this.ctx === ctx && this.bgmGain) {
      this.noiseBuffer = noiseBuffer;
      this.reconcilePlayback();
      return;
    }
    this.detachGainNode();
    this.ctx = ctx;
    this.noiseBuffer = noiseBuffer;
    const gainNode = ctx.createGain();
    gainNode.gain.value = this.getEffectiveGain();
    gainNode.connect(ctx.destination);
    this.bgmGain = gainNode;
    this.reconcilePlayback();
  }

  onContextRunning(): void {
    if (this.destroyed) return;
    this.reconcilePlayback();
  }

  setSettings(patch: BgmSettingsPatch): void {
    if (this.destroyed) return;
    let changed = false;
    if (typeof patch.masterVolume === 'number' && Number.isFinite(patch.masterVolume)) {
      const clamped = Math.max(0, Math.min(1, patch.masterVolume));
      if (clamped !== this.masterVolume) {
        this.masterVolume = clamped;
        changed = true;
      }
    }
    if (typeof patch.bgmEnabled === 'boolean' && patch.bgmEnabled !== this.bgmEnabled) {
      this.bgmEnabled = patch.bgmEnabled;
      changed = true;
    }
    if (typeof patch.muted === 'boolean' && patch.muted !== this.muted) {
      this.muted = patch.muted;
      changed = true;
    }
    if (!changed) return;

    if (
      this.bgmEnabled &&
      !this.muted &&
      this.masterVolume > 0.0001 &&
      this.ctx &&
      this.ctx.state === 'suspended'
    ) {
      void this.ctx
        .resume()
        .then(() => this.onContextRunning())
        .catch(() => {});
    }
    this.reconcilePlayback(0.05);
  }

  syncContext(context: BgmSceneContext): void {
    if (this.destroyed) return;
    const nextMood = resolveBgmMood(context);
    const nextArenaMapId: ArenaMapId =
      context.arenaMapId === 'winding_pavilion' || context.arenaMapId === 'bamboo_grove'
        ? context.arenaMapId
        : 'courtyard';
    const isBossMood =
      nextMood === 'boss_p1' || nextMood === 'boss_p2' || nextMood === 'boss_p3';
    const nextBossId: BossId | null =
      isBossMood && context.bossId ? context.bossId : null;
    const nextPaused = Boolean(context.paused);
    const nextLowHp = Boolean(context.lowHp);
    const nextClimax = Boolean(context.bossDefeatedClimax);
    const nextFinalStretch = Boolean(context.finalStretch);

    if (
      nextMood === this.mood &&
      nextArenaMapId === this.arenaMapId &&
      nextBossId === this.bossId &&
      nextPaused === this.paused &&
      nextLowHp === this.lowHp &&
      nextClimax === this.climaxDuck &&
      nextFinalStretch === this.finalStretch
    ) {
      return;
    }

    const moodChanged = nextMood !== this.mood;
    this.mood = nextMood;
    this.arenaMapId = nextArenaMapId;
    this.bossId = nextBossId;
    this.paused = nextPaused;
    this.lowHp = nextLowHp;
    this.climaxDuck = nextClimax;
    this.finalStretch = nextFinalStretch;

    if (moodChanged) {
      this.stepIndex = 0;
      if (this.ctx && Number.isFinite(this.ctx.currentTime) && this.ctx.currentTime >= 0) {
        const minNext = this.ctx.currentTime + 0.04;
        // Preserve forward timeline continuity when already scheduling so new mood notes
        // never regress backward into previously scheduled lookahead notes and clash.
        if (
          this.intervalId !== null &&
          Number.isFinite(this.nextStepTime) &&
          this.nextStepTime > minNext &&
          this.nextStepTime <= this.ctx.currentTime + 1.0
        ) {
          // keep this.nextStepTime
        } else {
          this.nextStepTime = minNext;
        }
      } else {
        this.nextStepTime = 0;
      }
    }

    this.reconcilePlayback(nextMood === 'silent' || nextClimax ? 0.045 : 0.08);
  }

  setTabHidden(hidden: boolean): void {
    if (this.destroyed) return;
    if (this.tabHidden === hidden) return;
    this.tabHidden = hidden;
    if (
      !hidden &&
      this.bgmEnabled &&
      !this.muted &&
      this.masterVolume > 0.0001 &&
      this.ctx &&
      this.ctx.state === 'suspended'
    ) {
      void this.ctx
        .resume()
        .then(() => this.onContextRunning())
        .catch(() => {});
    }
    this.reconcilePlayback(0.04);
  }

  setClimaxDuck(active: boolean): void {
    if (this.destroyed) return;
    if (this.climaxDuck === active) return;
    this.climaxDuck = active;
    this.reconcilePlayback(0.045);
  }

  getEffectiveGain(): number {
    return computeEffectiveBgmGain({
      muted: this.muted,
      bgmEnabled: this.bgmEnabled,
      masterVolume: this.masterVolume,
      mood: this.mood,
      paused: this.paused,
      tabHidden: this.tabHidden,
      climaxDuck: this.climaxDuck,
      lowHp: this.lowHp,
    });
  }

  getDebugState(): BgmDebugState {
    return {
      mood: this.mood,
      arenaMapId: this.arenaMapId,
      bossId: this.bossId,
      bpm: getBgmMoodBpm(this.mood),
      playing: this.intervalId !== null,
      paused: this.paused,
      tabHidden: this.tabHidden,
      climaxDuck: this.climaxDuck,
      finalStretch: this.finalStretch,
      effectiveGain: this.getEffectiveGain(),
      stepIndex: this.stepIndex,
      scheduledSteps: this.scheduledSteps,
    };
  }

  /**
   * Advance the lookahead scheduler once (invoked automatically by the active interval,
   * or directly in deterministic unit tests).
   */
  tick(overrideNowSec?: number): number {
    if (this.destroyed) return 0;
    if (!this.shouldSchedule()) {
      this.stopScheduler();
      return 0;
    }
    const ctx = this.ctx;
    const bus = this.bgmGain;
    if (!ctx || !bus || this.mood === 'silent') {
      this.stopScheduler();
      return 0;
    }

    const now = overrideNowSec !== undefined ? overrideNowSec : ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return 0;

    const pattern = MOOD_PATTERNS[this.mood];
    const stepDurSec = 60 / pattern.bpm / 2; // eighth-note pulse

    // Guard against long pauses / background sleep or clock jumps so we never burst-fire catchup notes
    if (!Number.isFinite(this.nextStepTime) || this.nextStepTime < now - 0.5) {
      this.nextStepTime = now + 0.03;
    } else if (this.nextStepTime > now + 2.0) {
      this.nextStepTime = now + 0.03;
    }

    let scheduledThisTick = 0;
    while (
      this.nextStepTime < now + LOOKAHEAD_SEC &&
      scheduledThisTick < MAX_STEPS_PER_TICK
    ) {
      const t = Math.max(now + 0.005, this.nextStepTime);
      this.scheduleStep(ctx, bus, pattern, this.stepIndex, t, stepDurSec);
      this.stepIndex = (this.stepIndex + 1) % PATTERN_STEPS;
      this.nextStepTime = t + stepDurSec;
      this.scheduledSteps += 1;
      scheduledThisTick += 1;
    }
    return scheduledThisTick;
  }

  destroy(): void {
    this.destroyed = true;
    this.stopScheduler();
    this.detachGainNode();
    this.ctx = null;
    this.noiseBuffer = null;
  }

  // --- Internal scheduling & Web Audio synthesis ---

  private shouldSchedule(): boolean {
    if (this.destroyed) return false;
    if (!this.ctx || !this.bgmGain) return false;
    if (this.ctx.state !== 'running') return false;
    return this.getEffectiveGain() > 0;
  }

  private reconcilePlayback(fadeTauSec = 0.07): void {
    this.syncBusGain(fadeTauSec);
    if (this.shouldSchedule()) {
      this.startScheduler();
    } else {
      this.stopScheduler();
    }
  }

  private syncBusGain(tauSec: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const now = this.ctx.currentTime;
    if (!Number.isFinite(now) || now < 0) return;
    const target = this.getEffectiveGain();
    const safeTau = Math.max(0.015, tauSec);
    if (typeof this.bgmGain.gain.setTargetAtTime === 'function') {
      this.bgmGain.gain.setTargetAtTime(target, now, safeTau);
    } else {
      this.bgmGain.gain.value = target;
    }
  }

  private startScheduler(): void {
    if (this.intervalId !== null || this.destroyed) return;
    if (this.ctx && Number.isFinite(this.ctx.currentTime) && this.ctx.currentTime >= 0) {
      this.nextStepTime = this.ctx.currentTime + 0.03;
    }
    this.intervalId = this.timerApi.setInterval(() => {
      this.tick();
    }, TICK_INTERVAL_MS);
    this.tick();
  }

  private stopScheduler(): void {
    if (this.intervalId !== null) {
      this.timerApi.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private detachGainNode(): void {
    if (this.bgmGain) {
      try {
        this.bgmGain.disconnect();
      } catch {
        // Ignore mock AudioNodes without disconnect()
      }
      this.bgmGain = null;
    }
  }

  private scheduleStep(
    ctx: AudioContext,
    bus: GainNode,
    pattern: BgmMoodPattern,
    step: number,
    time: number,
    stepDurSec: number,
  ): void {
    const melHz = pattern.melody[step] ?? 0;
    if (melHz > 0) {
      this.schedulePluck(
        ctx,
        bus,
        melHz,
        time,
        pattern.pluckDecaySec,
        0.22,
        pattern.pluckBrightness,
      );
    }

    const bassHz = pattern.bass[step] ?? 0;
    if (bassHz > 0) {
      this.scheduleBassPluck(
        ctx,
        bus,
        bassHz,
        time,
        Math.max(0.42, stepDurSec * 2.4),
        0.25,
      );
    }

    const fluteHz = pattern.flute[step] ?? 0;
    if (fluteHz > 0) {
      this.scheduleXiaoPad(
        ctx,
        bus,
        fluteHz,
        time,
        Math.max(0.75, stepDurSec * 4.5),
        0.1,
      );
    }

    const drumVel = pattern.drum[step] ?? 0;
    if (drumVel > 0) {
      this.scheduleFrameDrum(ctx, bus, time, drumVel);
    }

    const woodVel = pattern.wood[step] ?? 0;
    if (woodVel > 0) {
      const pitchHz = step % 4 === 2 ? 920 : 740;
      this.scheduleWoodblock(ctx, bus, time, pitchHz, woodVel);
    } else if (
      this.finalStretch &&
      (this.mood === 'combat_early' ||
        this.mood === 'combat_mid' ||
        this.mood === 'combat_late' ||
        this.mood === 'boss_p1' ||
        this.mood === 'boss_p2' ||
        this.mood === 'boss_p3') &&
      (step === 0 || step === 8 || step === 16 || step === 24)
    ) {
      // Crisp night-watchman woodblock downbeat accent during final-10s dawn stretch / Boss execute window
      this.scheduleWoodblock(ctx, bus, time, step === 24 ? 987.77 : 739.99, 0.42);
    }

    const bellHz = pattern.bell[step] ?? 0;
    if (bellHz > 0) {
      this.scheduleBellAccent(ctx, bus, bellHz, time, 0.85, 0.09);
    }

    if (
      this.arenaMapId === 'winding_pavilion' &&
      (this.mood === 'combat_early' ||
        this.mood === 'combat_mid' ||
        this.mood === 'combat_late')
    ) {
      const chimeTable =
        this.mood === 'combat_early'
          ? WINDING_WATER_CHIME_EARLY
          : WINDING_WATER_CHIME_MIDLATE;
      const waterHz = chimeTable[step] ?? 0;
      if (waterHz > 0) {
        this.scheduleWaterChime(ctx, bus, waterHz, time, 0.048);
      }
      const breezeHz = WINDING_BREEZE_XIAO[step] ?? 0;
      if (breezeHz > 0) {
        this.schedulePavilionBreeze(
          ctx,
          bus,
          breezeHz,
          time,
          Math.max(0.55, stepDurSec * 3.0),
          0.036,
        );
      }
    } else if (
      this.arenaMapId === 'bamboo_grove' &&
      (this.mood === 'combat_early' ||
        this.mood === 'combat_mid' ||
        this.mood === 'combat_late')
    ) {
      const clapperTable =
        this.mood === 'combat_late'
          ? BAMBOO_CLAPPER_LATE
          : BAMBOO_CLAPPER_EARLY_MID;
      if ((clapperTable[step] ?? 0) > 0) {
        this.scheduleBambooClapper(ctx, bus, time, 0.026);
      }
      const frostXiaoHz = BAMBOO_FROST_XIAO[step] ?? 0;
      if (frostXiaoHz > 0) {
        this.scheduleFrostXiao(
          ctx,
          bus,
          frostXiaoHz,
          time,
          Math.max(0.22, Math.min(0.3, stepDurSec)),
          0.024,
        );
      }
    } else if (
      this.bossId !== null &&
      (this.mood === 'boss_p1' ||
        this.mood === 'boss_p2' ||
        this.mood === 'boss_p3')
    ) {
      if (this.bossId === 'paper_judge') {
        const gavelVel = BOSS_JUDGE_GAVEL_STEPS[step] ?? 0;
        if (gavelVel > 0) {
          this.scheduleJudgeGavel(ctx, bus, time, gavelVel);
        }
      } else if (this.bossId === 'thousand_lantern_pavilion') {
        const chimeTable =
          this.mood === 'boss_p1'
            ? BOSS_PAVILION_CHIME_P1
            : BOSS_PAVILION_CHIME_P2;
        const chimeHz = chimeTable[step] ?? 0;
        if (chimeHz > 0) {
          this.scheduleLanternChime(ctx, bus, chimeHz, time, 0.056);
        }
      } else if (this.bossId === 'ink_sea_lord') {
        const swellTable =
          this.mood === 'boss_p1'
            ? BOSS_INK_SEA_SWELL_P1
            : BOSS_INK_SEA_SWELL_P2P3;
        const swellHz = swellTable[step] ?? 0;
        if (swellHz > 0) {
          this.scheduleAbyssalSwell(
            ctx,
            bus,
            swellHz,
            time,
            Math.min(0.84, Math.max(0.45, stepDurSec * 2.8)),
            0.14,
          );
        }
      }
    }
  }

  /** Warm filtered-triangle Guqin/Guzheng pluck with natural high-frequency decay. */
  private schedulePluck(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    decaySec: number,
    peakGain: number,
    brightness: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freqHz, t0);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(1.1, t0);
    const startCut = Math.min(4800, Math.max(420, freqHz * brightness));
    const endCut = Math.max(260, freqHz * 1.15);
    filter.frequency.setValueAtTime(startCut, t0);
    filter.frequency.exponentialRampToValueAtTime(endCut, t0 + Math.min(0.24, decaySec * 0.55));

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + 0.008);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + decaySec);

    osc.connect(filter);
    filter.connect(env);
    env.connect(bus);

    osc.start(t0);
    osc.stop(t0 + decaySec + 0.02);
  }

  /** Deep open-string low guqin bass anchor. */
  private scheduleBassPluck(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    decaySec: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + 0.015);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + decaySec);

    osc.connect(env);
    env.connect(bus);

    osc.start(t0);
    osc.stop(t0 + decaySec + 0.02);
  }

  /** Soft breathy Chinese Xiao bamboo-flute sustain accent. */
  private scheduleXiaoPad(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    durSec: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, t0);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3200, freqHz * 2.1), t0);

    const env = ctx.createGain();
    const attackEnd = t0 + Math.min(0.18, durSec * 0.25);
    const releaseStart = Math.max(attackEnd + 0.05, t0 + durSec * 0.65);
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), attackEnd);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain * 0.85), releaseStart);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + durSec);

    osc.connect(filter);
    filter.connect(env);
    env.connect(bus);

    osc.start(t0);
    osc.stop(t0 + durSec + 0.02);
  }

  /** Warm lowpass Tanggu / frame-drum pulse with optional filtered skin transient. */
  private scheduleFrameDrum(
    ctx: AudioContext,
    bus: GainNode,
    t0: number,
    velocity: number,
  ): void {
    const vel = Math.max(0.1, Math.min(1, velocity));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108 + vel * 18, t0);
    osc.frequency.exponentialRampToValueAtTime(48, t0 + 0.085);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(0.32 * vel, t0 + 0.006);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.16);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + 0.175);

    if (this.noiseBuffer && vel >= 0.45) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(340, t0);
      bp.Q.setValueAtTime(1.6, t0);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      nEnv.gain.linearRampToValueAtTime(0.08 * vel, t0 + 0.004);
      nEnv.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.045);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(bus);
      noise.start(t0);
      noise.stop(t0 + 0.055);
    }
  }

  /** Crisp muted Muyu / bamboo woodblock rhythmic tap. */
  private scheduleWoodblock(
    ctx: AudioContext,
    bus: GainNode,
    t0: number,
    pitchHz: number,
    velocity: number,
  ): void {
    const vel = Math.max(0.1, Math.min(1, velocity));
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz, t0);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.84, t0 + 0.036);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(pitchHz, t0);
    bp.Q.setValueAtTime(3.2, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(0.13 * vel, t0 + 0.003);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.048);

    osc.connect(bp);
    bp.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + 0.058);
  }

  /** Gentle resonant bronze temple-bell shimmer marking 4-bar anchors. */
  private scheduleBellAccent(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    decaySec: number,
    peakGain: number,
  ): void {
    const partials: readonly [number, number][] = [
      [1, 1],
      [2.006, 0.35],
    ];
    for (let i = 0; i < partials.length; i++) {
      const [ratio, relAmp] = partials[i]!;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqHz * ratio, t0);

      const env = ctx.createGain();
      const partialDecay = Math.max(0.05, decaySec / (i + 1));
      env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain * relAmp), t0 + 0.008);
      env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + partialDecay);

      osc.connect(env);
      env.connect(bus);
      osc.start(t0);
      osc.stop(t0 + partialDecay + 0.02);
    }
  }

  /** Delicate jade water-drop harmonic shimmer for Winding Pavilion (「曲水青岚」). */
  private scheduleWaterChime(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz * 0.992, t0);
    osc.frequency.exponentialRampToValueAtTime(freqHz, t0 + 0.025);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.34);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + 0.36);
  }

  /** Airy pavilion breeze-xiao swell layered sparingly across Winding Pavilion streams. */
  private schedulePavilionBreeze(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    durSec: number,
    peakGain: number,
  ): void {
    const safeDur = Math.max(0.24, durSec);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + safeDur * 0.35);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + safeDur + 0.02);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(Math.min(2600, Math.max(600, freqHz * 1.4)), t0);
      bp.Q.setValueAtTime(3.2, t0);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      nEnv.gain.linearRampToValueAtTime(0.012, t0 + safeDur * 0.32);
      nEnv.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur * 0.92);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(bus);
      noise.start(t0);
      noise.stop(t0 + safeDur);
    }
  }

  /** Crisp hollow bamboo-clapper tap (竹梆) for Bamboo Grove (「墨竹清霜」). */
  private scheduleBambooClapper(
    ctx: AudioContext,
    bus: GainNode,
    t0: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(739.99, t0);
    osc.frequency.exponentialRampToValueAtTime(587.33, t0 + 0.036);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(739.99, t0);
    bp.Q.setValueAtTime(2.6, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + 0.003);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.045);

    osc.connect(bp);
    bp.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + 0.052);
  }

  /** Delicate airy frost-xiao wind-flute ornament (寒箫) for Bamboo Grove (「墨竹清霜」). */
  private scheduleFrostXiao(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    durSec: number,
    peakGain: number,
  ): void {
    const safeDur = Math.max(0.2, Math.min(0.32, durSec));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + safeDur * 0.32);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + safeDur + 0.02);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(Math.min(2600, Math.max(600, freqHz * 1.4)), t0);
      bp.Q.setValueAtTime(3.6, t0);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      nEnv.gain.linearRampToValueAtTime(0.008, t0 + safeDur * 0.3);
      nEnv.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur * 0.9);

      noise.connect(bp);
      bp.connect(nEnv);
      nEnv.connect(bus);
      noise.start(t0);
      noise.stop(t0 + safeDur);
    }
  }

  /** N7 Paper Judge (惊堂木): crisp dry courtroom hardwood gavel clack. */
  private scheduleJudgeGavel(
    ctx: AudioContext,
    bus: GainNode,
    t0: number,
    velocity: number,
  ): void {
    const vel = Math.max(0.1, Math.min(1, velocity));
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, t0);
    osc.frequency.exponentialRampToValueAtTime(210, t0 + 0.055);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(0.12 * vel, t0 + 0.004);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.075);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + 0.086);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1600, t0);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      nEnv.gain.linearRampToValueAtTime(0.068 * vel, t0 + 0.003);
      nEnv.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + 0.042);

      noise.connect(hp);
      hp.connect(nEnv);
      nEnv.connect(bus);
      noise.start(t0);
      noise.stop(t0 + 0.052);
    }
  }

  /** N14 Thousand Lantern Pavilion (千灯金铃): bright pentatonic golden temple bell shimmer. */
  private scheduleLanternChime(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    peakGain: number,
  ): void {
    const partials: readonly [number, number][] = [
      [1, 1],
      [2.006, 0.38],
    ];
    for (let i = 0; i < partials.length; i++) {
      const [ratio, relAmp] = partials[i]!;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqHz * ratio, t0);

      const env = ctx.createGain();
      const decay = i === 0 ? 0.42 : 0.24;
      env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain * relAmp), t0 + 0.008);
      env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + decay);

      osc.connect(env);
      env.connect(bus);
      osc.start(t0);
      osc.stop(t0 + decay + 0.02);
    }
  }

  /** N20 Ink Sea Lord (瀚海雷鼓): deep resonant sub-tidal swell & low ink-sea rumble. */
  private scheduleAbyssalSwell(
    ctx: AudioContext,
    bus: GainNode,
    freqHz: number,
    t0: number,
    durSec: number,
    peakGain: number,
  ): void {
    const safeDur = Math.max(0.32, Math.min(0.84, durSec));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(44, freqHz * 0.94), t0 + safeDur * 0.85);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_EXP_GAIN, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), t0 + 0.06);
    env.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur);

    osc.connect(env);
    env.connect(bus);
    osc.start(t0);
    osc.stop(t0 + safeDur + 0.02);

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(220, t0);

      const nEnv = ctx.createGain();
      nEnv.gain.setValueAtTime(MIN_EXP_GAIN, t0);
      nEnv.gain.linearRampToValueAtTime(0.042, t0 + safeDur * 0.35);
      nEnv.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, t0 + safeDur * 0.94);

      noise.connect(lp);
      lp.connect(nEnv);
      nEnv.connect(bus);
      noise.start(t0);
      noise.stop(t0 + safeDur);
    }
  }
}
