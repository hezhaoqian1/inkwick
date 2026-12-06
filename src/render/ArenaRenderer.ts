import Phaser from 'phaser';
import { FUSION_META, HAND_BASE_STATS, WICKS_BY_ID } from '../data';
import {
  ELEMENT_COLORS,
  ELEMENT_HEX,
  MAX_NIGHTS,
  MAX_WICK_SLOTS,
  PALETTE,
  PALETTE_HEX,
  type BossId,
  type Card,
  type ElementType,
  type EnemyAffix,
  type EnemyId,
  type FusionType,
  type GamePhase,
  type ScoreBreakdown,
  type SectType,
  type SimEvent,
  type Vec2,
  type WalkerId,
  type WickState,
} from '../sim/contracts';
import { SeededRng } from '../sim/core';
import {
  DEFAULT_FORMATION_CONFIG,
  FOLDING_FAN_ELITE_MIN_NIGHT,
  FOLDING_FAN_ELITE_SPREAD_RAD,
  FOLDING_FAN_SPREAD_RAD,
  FOLDING_FAN_TELEGRAPH_SEC,
  getInkWellspringBonusInkDrops,
  getTerrainZoneAt,
  INK_FROG_LEAP_SEC,
  INK_FROG_TELEGRAPH_SEC,
  INK_WELLSPRING_CAST_RANGE_PX,
  INKSTONE_SLAM_TELEGRAPH_SEC,
  isFlyingEnemyKind,
  LANTERN_GHOST_FUSE_SEC,
  MIDGAME_COUNTERPLAY_MIN_NIGHT,
  MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
  NIGHT1_LANTERN_CAST_RANGE_PX,
  PAPER_KITE_ELITE_MIN_NIGHT,
  PAPER_KITE_ELITE_SPREAD_RAD,
  PAPER_KITE_TELEGRAPH_SEC,
  SHADOW_UMBRELLA_SHIELD_HALF_RAD,
  WATCHMAN_GONG_TELEGRAPH_SEC,
  type ArenaConfig,
  type BossAttackKind,
  type BossLanternPillar,
  type BossStateSnapshot,
  type BossTelemetryZone,
  type CombatSnapshot,
  type EnemyEntity,
  type FormationDetonationEffect,
  type FormationNode,
  type HazardEntity,
  type InkDropEntity,
  type InkWellspringState,
  type MidgameDualLanternNodeState,
  type MidgameDualLanternSnapshot,
  type Night1LanternState,
  type OrbitalEntity,
  type PlayerState,
  type ProjectileEntity,
  type ShockwaveEffect,
  type SlashEffect,
  type SpellVisualEffect,
} from '../sim/combat';
import * as InkTextures from './InkTextures';
import {
  ENEMY_VISUAL_SPECS,
  generateInkTextures,
  TEXTURE_KEYS,
  type WalkerVisualStyle,
} from './InkTextures';
import {
  computeNightBannerAlpha,
  formatNightBannerCopy,
  NIGHT_BANNER_DURATION_SEC,
} from './nightBannerCopy';
import {
  getCastBurstHandTier,
  isValidFusionType,
  resolveActiveCastKeystone,
  resolveCastBurstVisualSpec,
  resolveCastImpactFeel,
  resolveCastSynergyLevel,
  type CastBurstArchetypeKind,
  type CastBurstVisualInput,
  type CastBurstVisualSpec,
  type CastHandTier,
  type CastImpactFeelInput,
  type CastImpactFeelSpec,
  type CastKeystoneInput,
  type CastKeystoneKind,
  type CastSynergyInput,
  type CastSynergyLevel,
} from './castImpactFeel';

import {
  createLowHpFeelScratch,
  CRITICAL_HP_RECOVERY_HYSTERESIS,
  CRITICAL_HP_THRESHOLD,
  LOW_HP_RECOVERY_HYSTERESIS,
  LOW_HP_THRESHOLD,
  resolveLowHpFeel,
  resolveLowHpFeelInto,
  stepLowHpAudioWarning,
  type LowHpFeelSpec,
  type LowHpWarningCue,
  type LowHpWarningState,
  type MutableLowHpFeelSpec,
} from './survivalFeel';

export {
  createLowHpFeelScratch,
  CRITICAL_HP_RECOVERY_HYSTERESIS,
  CRITICAL_HP_THRESHOLD,
  getCastBurstHandTier,
  isValidFusionType,
  LOW_HP_RECOVERY_HYSTERESIS,
  LOW_HP_THRESHOLD,
  resolveActiveCastKeystone,
  resolveCastBurstVisualSpec,
  resolveCastImpactFeel,
  resolveCastSynergyLevel,
  resolveLowHpFeel,
  resolveLowHpFeelInto,
  stepLowHpAudioWarning,
};
export type {
  CastBurstArchetypeKind,
  CastBurstVisualInput,
  CastBurstVisualSpec,
  CastHandTier,
  CastImpactFeelInput,
  CastImpactFeelSpec,
  CastKeystoneInput,
  CastKeystoneKind,
  CastSynergyInput,
  CastSynergyLevel,
  LowHpFeelSpec,
  LowHpWarningCue,
  LowHpWarningState,
  MutableLowHpFeelSpec,
};

export type GraphicsQuality = 'high' | 'medium' | 'low';
export type FirstEncounterCueKind =
  | 'paper_kite'
  | 'folding_fan'
  | 'talisman_doll'
  | 'lantern_ghost'
  | 'shadow_umbrella'
  | 'first_elite'
  | 'reflecting_elite_n8'
  | 'lantern_ghost_counter_n8';

interface UnitCircleLut {
  readonly count: number;
  readonly cos: Float32Array;
  readonly sin: Float32Array;
}

function buildUnitCircleLut(count: number): UnitCircleLut {
  const cos = new Float32Array(count);
  const sin = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    cos[i] = Math.cos(a);
    sin[i] = Math.sin(a);
  }
  return { count, cos, sin };
}

const CIRCLE_LUT_6 = buildUnitCircleLut(6);
const CIRCLE_LUT_8 = buildUnitCircleLut(8);
const CIRCLE_LUT_10 = buildUnitCircleLut(10);
const CIRCLE_LUT_12 = buildUnitCircleLut(12);
const CIRCLE_LUT_16 = buildUnitCircleLut(16);
const CIRCLE_LUT_20 = buildUnitCircleLut(20);
const CIRCLE_LUT_24 = buildUnitCircleLut(24);

interface CornerLantern {
  x: number;
  y: number;
  glow: Phaser.GameObjects.Image;
  phase: number;
  baseScale: number;
}

interface SplatParticle {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  drag: number;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
}

interface DashAfterimage {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  life: number;
  maxLife: number;
  startAlpha: number;
}

interface FloorStain {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  baseAlpha: number;
}

interface FloatingNumber {
  text: Phaser.GameObjects.Text;
  active: boolean;
  /** Target enemy ID for 0.35s same-target damage merging (-1 for non-enemy text) */
  enemyId: number;
  /** Accumulated merged damage displayed by this popup */
  accumulatedAmount: number;
  /** Seconds elapsed since the most recent merge into this popup */
  mergeAge: number;
  /** Total seconds this popup has been alive across merges (caps sustained Boss DPS chains) */
  chainAge: number;
  /** Brief scale-bounce timer (0.14s: 1.16 -> 1.0) on same-target merge */
  popTimer: number;
  /** True for crits or major direct spell bursts (always standalone, never merged) */
  isMajor: boolean;
  /** Base alpha multiplier (0.72 for soft accumulated DoT numbers, 1.0 normal) */
  baseAlpha: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  baseScale: number;
  isCrit: boolean;
  lastText: string;
  lastColor: string;
  lastStroke: string;
  lastStrokeThickness: number;
  /** Cooldown (s) before a merged popup re-uploads Canvas2D text to WebGL (caps gl.texImage2D at ~10Hz per mob) */
  textFlushCooldown: number;
  /** True when accumulatedAmount changed while textFlushCooldown > 0 */
  textDirty: boolean;
}

interface ImpactSpark {
  active: boolean;
  kind: 'hit' | 'crit' | 'spell' | 'kill' | 'heal';
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
  startRadius: number;
  endRadius: number;
  color: number;
  isHeavy: boolean;
}

interface HandCardSlot {
  container: Phaser.GameObjects.Container;
  bg: Phaser.GameObjects.Graphics;
  keyBadge: Phaser.GameObjects.Text;
  elemLabel: Phaser.GameObjects.Text;
  rankLabel: Phaser.GameObjects.Text;
  sealLabel: Phaser.GameObjects.Text;
  hitX: number;
  hitY: number;
  lastKey: string;
}

interface WickSlotView {
  bg: Phaser.GameObjects.Graphics;
  nameText: Phaser.GameObjects.Text;
  metaText: Phaser.GameObjects.Text;
  x: number;
  y: number;
  w: number;
  h: number;
  lastKey: string;
  flashTimer: number;
}

const FONT_SERIF =
  '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif';
const FONT_MONO =
  'ui-monospace, "Cascadia Mono", "Consolas", "SFMono-Regular", monospace';

const HAND_CARD_W = 64;
const HAND_CARD_H = 88;
const MAX_HAND_SLOTS = 8;
/** Downward camera offset so the Lantern Walker sits slightly above screen center (~42% height), opening visibility below. */
const CAMERA_PLAYER_OFFSET_Y = 56;
/** Extra north-edge camera margin so hugging the north wall never clips under the top wick bar & sect strip. */
const CAMERA_TOP_MARGIN_PX = 108;
/** Additional north-edge camera clearance added dynamically while the Boss HP bar is active. */
const CAMERA_BOSS_TOP_EXTRA_PX = 44;
/** Extra south-edge camera margin so the south courtyard edge & bridges clear the 212px expanded Hand Dock. */
const CAMERA_BOTTOM_MARGIN_PX = 216;
/** Reserved cinnabar fill color for Ember spells (zero red-orange outer strokes per ART_UI_DIRECTION §7). */
const EMBER_CINNABAR_FILL = 0xc8412d;
/** Reserved vermilion danger telegraph color for enemy attacks/projectiles (§1 & §7). */
const DANGER_VERMILION = 0xc8412d;
/** Warm scorched-orange strictly for enemy Ember / burn damage popups (keeps pure cinnabar #C8412D exclusive to player -HP). */
const EMBER_DAMAGE_NUM_HEX = '#D96B27';
/** Pure cinnabar red strictly reserved for player damage-taken "-N" floating popups. */
const PLAYER_HURT_NUM_HEX = '#C8412D';
/** Deep emerald-ink green strictly for player spell-lifesteal "+N" healing feedback (high contrast on xuan paper & warning rings). */
const PLAYER_HEAL_NUM_HEX = '#1B7A4A';
const PLAYER_HEAL_COLOR = 0x1b7a4a;
const PLAYER_HEAL_OFFSET_X = 18;
const PLAYER_HEAL_OFFSET_Y = -34;
const IMPACT_SPARK_POOL_SIZE = 72;
const CAST_BURST_POOL_SIZE = 6;
const MAX_NON_CRIT_SPARKS_PER_BATCH = 12;

const WAVE_STARTS_N20: readonly number[] = [0, 0.13, 0.27];
const WAVE_STARTS_MID: readonly number[] = [0, 0.16];
const WAVE_MAXR_N20: readonly number[] = [380, 520, 660];
const WAVE_MAXR_N14: readonly number[] = [260, 380];
const WAVE_MAXR_N7: readonly number[] = [220, 320];

export type BossVictoryClimaxKind =
  | 'paper_judge'
  | 'thousand_lantern_pavilion'
  | 'ink_sea_lord';

export interface EndgameVictoryClimaxState {
  /** Normalized elapsed progress in [0, 1]. */
  readonly progress: number;
  /** Smoothly receding Ink Sea border inset (px); 0 for N7 Paper Judge / N14 Pavilion or once fully cleared. */
  readonly recedingInset: number;
  /** Warm dawn-gold leading crest intensity [0, 1] along the receding tide edge. */
  readonly tideCrestAlpha: number;
  /** Screen-space warm sunrise wash alpha (capped <= 0.22 normal / <= 0.14 reduced-motion). */
  readonly dawnWashAlpha: number;
  /** Grand calligraphic victory banner alpha [0, 1]. */
  readonly bannerAlpha: number;
  /** Visual dissolve alpha for leftover non-Boss escort sprites during N20 victory buffer. */
  readonly escortFadeAlpha: number;
}

/**
 * Pure deterministic curve resolver for the Night 7 Paper Judge (1.0s), Night 14 Pavilion (1.15s),
 * & Night 20 Ink Sea Lord (1.5s) killing-blow climax sequences: smoothly rolls the encroaching Ink Sea
 * outward with a dawn-gold crest on Night 20 instead of hard-snapping `inkSeaInset -> 0` in 1 frame,
 * while honoring `motionReduced` and NaN safety.
 */
export function computeEndgameVictoryClimaxState(
  kind: BossVictoryClimaxKind,
  elapsedSec: number,
  durationSec: number,
  startInset: number,
  motionReduced: boolean,
): EndgameVictoryClimaxState {
  const safeDur =
    Number.isFinite(durationSec) && durationSec > 0.01 ? durationSec : 1.5;
  const safeElapsed = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const progress = clamp(safeElapsed / safeDur, 0, 1);

  const safeStartInset =
    kind === 'ink_sea_lord' && Number.isFinite(startInset) && startInset > 0
      ? startInset
      : 0;

  // Roll the black Ink Sea smoothly outward across t in [0.06, 0.80] using cubic ease-in-out
  const recedeU = clamp((progress - 0.06) / 0.74, 0, 1);
  const easeInOut =
    recedeU < 0.5
      ? 4 * recedeU * recedeU * recedeU
      : 1 - Math.pow(-2 * recedeU + 2, 3) * 0.5;
  const recedingInset = safeStartInset * (1 - easeInOut);
  const tideCrestAlpha =
    safeStartInset > 0.5 && recedingInset > 0.5
      ? Math.sin(clamp(recedeU, 0, 1) * Math.PI) * 0.65 + 0.35 * (1 - recedeU)
      : 0;

  // Soft warm sunrise veil peaking as the darkness withdraws, then gently settling
  const washRise = clamp(progress / 0.22, 0, 1);
  const washTail = clamp((1 - progress) / 0.24, 0, 1);
  const washPeak =
    kind === 'ink_sea_lord'
      ? motionReduced
        ? 0.14
        : 0.22
      : kind === 'thousand_lantern_pavilion'
        ? motionReduced
          ? 0.07
          : 0.11
        : motionReduced
          ? 0.05
          : 0.085;
  const dawnWashAlpha = washPeak * Math.min(washRise, washTail);

  const bannerFadeIn = clamp(progress / 0.14, 0, 1);
  const bannerFadeOut = clamp((1 - progress) / 0.18, 0, 1);
  const bannerAlpha = Math.min(bannerFadeIn, bannerFadeOut);

  const escortFadeAlpha =
    kind === 'ink_sea_lord' ? clamp(1 - progress * 2.4, 0.14, 1) : 1;

  return {
    progress,
    recedingInset,
    tideCrestAlpha,
    dawnWashAlpha,
    bannerAlpha,
    escortFadeAlpha,
  };
}

export interface EndgamePressureAtmosphere {
  /** Subtle feathered night-ink perimeter vignette alpha (0 on Nights 1-13). */
  readonly inkFrameAlpha: number;
  /** Subtle crimson-ink corner pressure alpha on Night 20 Phase 2-3 (0 on Nights 1-19). */
  readonly crimsonCornerAlpha: number;
  /** True during Night 20 Ink Sea Lord Phase 3 <= 20% HP final stretch (outside phase transition). */
  readonly isFinalStretch: boolean;
  /** Pulsing [0, 1] urgency factor for Boss HUD & shoreline gleam during final stretch. */
  readonly bossBarUrgency: number;
}

export interface MutableEndgamePressureAtmosphere {
  inkFrameAlpha: number;
  crimsonCornerAlpha: number;
  isFinalStretch: boolean;
  bossBarUrgency: number;
}

/**
 * Zero-allocation in-place escalating endgame atmosphere resolver for Nights 14-20:
 * - Nights 1-13 (or non-combat): strictly 0 (zero early/mid-game visual drift).
 * - Nights 14-19: progressively deepens outer night-ink perimeter framing without dimming the playable center.
 * - Night 20 Ink Sea Lord: escalates P1 -> P2 -> P3 -> P3 <= 20% HP final stretch (`决胜残息`).
 */
export function computeEndgamePressureAtmosphereInto(
  night: number,
  boss: BossStateSnapshot | null,
  phase: CombatSnapshot['phase'],
  renderTimeSec: number,
  motionReduced: boolean,
  out: MutableEndgamePressureAtmosphere,
): EndgamePressureAtmosphere {
  if (phase !== 'combat' || !Number.isFinite(night) || night < 14) {
    out.inkFrameAlpha = 0;
    out.crimsonCornerAlpha = 0;
    out.isFinalStretch = false;
    out.bossBarUrgency = 0;
    return out;
  }

  const safeTime = Number.isFinite(renderTimeSec) ? renderTimeSec : 0;
  if (night < 20) {
    const step = clamp((night - 14) / 5, 0, 1);
    out.inkFrameAlpha = 0.045 + step * 0.065;
    out.crimsonCornerAlpha = 0;
    out.isFinalStretch = false;
    out.bossBarUrgency = 0;
    return out;
  }

  // Night 20: Ink Sea Lord progressive phase pressure
  if (!boss || boss.hp <= 0 || boss.bossId !== 'ink_sea_lord') {
    out.inkFrameAlpha = 0.11;
    out.crimsonCornerAlpha = 0;
    out.isFinalStretch = false;
    out.bossBarUrgency = 0;
    return out;
  }

  const hpRatio = boss.maxHp > 0 ? clamp(boss.hp / boss.maxHp, 0, 1) : 1;
  const isFinalStretch =
    boss.phase >= 3 && boss.phaseTransitionTimer <= 0 && hpRatio <= 0.2;
  const bossBarUrgency = isFinalStretch
    ? motionReduced
      ? 0.8
      : 0.55 + 0.45 * Math.sin(safeTime * 7.5)
    : 0;

  if (boss.phase >= 3) {
    out.inkFrameAlpha = 0.22;
    out.crimsonCornerAlpha = isFinalStretch
      ? 0.11 + 0.04 * bossBarUrgency
      : 0.095;
    out.isFinalStretch = isFinalStretch;
    out.bossBarUrgency = bossBarUrgency;
    return out;
  }
  if (boss.phase === 2) {
    out.inkFrameAlpha = 0.18;
    out.crimsonCornerAlpha = 0.06;
    out.isFinalStretch = false;
    out.bossBarUrgency = 0;
    return out;
  }
  out.inkFrameAlpha = 0.13;
  out.crimsonCornerAlpha = 0;
  out.isFinalStretch = false;
  out.bossBarUrgency = 0;
  return out;
}

/**
 * Pure escalating endgame atmosphere resolver for Nights 14-20:
 * - Nights 1-13 (or non-combat): strictly 0 (zero early/mid-game visual drift).
 * - Nights 14-19: progressively deepens outer night-ink perimeter framing without dimming the playable center.
 * - Night 20 Ink Sea Lord: escalates P1 -> P2 -> P3 -> P3 <= 20% HP final stretch (`决胜残息`).
 */
export function computeEndgamePressureAtmosphere(
  night: number,
  boss: BossStateSnapshot | null,
  phase: CombatSnapshot['phase'],
  renderTime: number,
  motionReduced: boolean,
): EndgamePressureAtmosphere {
  return computeEndgamePressureAtmosphereInto(
    night,
    boss,
    phase,
    renderTime,
    motionReduced,
    {
      inkFrameAlpha: 0,
      crimsonCornerAlpha: 0,
      isFinalStretch: false,
      bossBarUrgency: 0,
    },
  );
}

interface CastArchetypeBurst {
  active: boolean;
  kind: CastBurstArchetypeKind;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  maxRadius: number;
  primaryColor: number;
  secondaryColor: number;
  highlightColor: number;
  handTier: CastHandTier;
  synergyLevel: CastSynergyLevel;
  keystone: CastKeystoneKind | null;
  seedAngle: number;
}
const SHADOW_SHIELD_HALF_RAD = SHADOW_UMBRELLA_SHIELD_HALF_RAD;
/** Same-target non-crit damage number merge window & DoT noise suppression thresholds. */
const DAMAGE_MERGE_WINDOW_SEC = 0.35;
const DAMAGE_MERGE_MAX_CHAIN_SEC = 1.6;
const DAMAGE_MERGE_POP_SEC = 0.14;
const DOT_SUPPRESS_THRESHOLD = 5;
const DOT_ACCUM_EXPIRE_SEC = 1.1;
/** High-watermark idle pool caps trimmed between nights to bound GPU texture memory. */
const MAX_IDLE_ELITE_LABELS = 48;
const MAX_IDLE_DROP_POOL = 160;
const MAX_IDLE_ENEMY_POOL = 220;
const MAX_IDLE_PROJECTILE_POOL = 180;
const PAVILION_HANGING_LANTERN_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-62, 6],
  [62, 6],
  [-45, -33],
  [45, -33],
];

const AFFIX_BADGE: Readonly<Record<EnemyAffix, string>> = {
  swift: '疾',
  resilient: '韧',
  splitting: '裂',
  reflecting: '反',
};

const ELEMENT_BADGE: Readonly<Record<ElementType, { label: string; glyph: string }>> = {
  ember: { label: '烬', glyph: '火' },
  frost: { label: '霜', glyph: '雪' },
  thunder: { label: '雷', glyph: '电' },
  shadow: { label: '影', glyph: '月' },
};

/** High-contrast dark-surface tints strictly for text rendered on the #15120E preview pill. */
const PREVIEW_DARK_ELEMENT_HEX: Readonly<Record<ElementType, string>> = {
  ember: '#F26B54',
  frost: '#74C7D9',
  thunder: '#F2C957',
  shadow: '#C69AE8',
};

const SECT_COLORS: Readonly<Record<SectType, number>> = {
  ember: ELEMENT_COLORS.ember,
  frost: ELEMENT_COLORS.frost,
  thunder: ELEMENT_COLORS.thunder,
  shadow: ELEMENT_COLORS.shadow,
  misc: 0x7c6d5c,
};

const SECT_SHORT_LABEL: Readonly<Record<SectType, string>> = {
  ember: '烬',
  frost: '霜',
  thunder: '雷',
  shadow: '影',
  misc: '杂',
};

const SEAL_SHORT: Readonly<Record<Card['seal'], string>> = {
  none: '',
  gold_wax: '金蜡',
  cinnabar: '朱砂',
  glaze: '琉璃',
  ink_seal: '墨封',
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isBossKind(kind: EnemyId | BossId): boolean {
  return (
    kind === 'paper_judge' ||
    kind === 'thousand_lantern_pavilion' ||
    kind === 'ink_sea_lord'
  );
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class ArenaRenderer {
  private readonly scene: Phaser.Scene;
  private arena: ArenaConfig;
  private readonly vfxRng = new SeededRng('inkwick-vfx-v3');

  // World layers
  private readonly voidBg: Phaser.GameObjects.Rectangle;
  private readonly floorTile: Phaser.GameObjects.TileSprite;
  private readonly courtyardGraphics: Phaser.GameObjects.Graphics;
  private courtyardBakedImage: Phaser.GameObjects.Image | null = null;
  private readonly arenaVignette: Phaser.GameObjects.Image;
  private readonly hazardGraphics: Phaser.GameObjects.Graphics;
  private readonly formationGraphics: Phaser.GameObjects.Graphics;
  private formationGraphicsDirty = false;
  private readonly formationCountLabel: Phaser.GameObjects.Text;
  private lastFormationLabelText = '';
  private formationBadgePending = false;
  private formationBadgeRawX = 0;
  private formationBadgeRawY = 0;
  private readonly diegeticGraphics: Phaser.GameObjects.Graphics;
  private readonly hpBarGraphics: Phaser.GameObjects.Graphics;
  private readonly fxGraphics: Phaser.GameObjects.Graphics;

  // Player & Lanterns
  private readonly playerSprite: Phaser.GameObjects.Image;
  private readonly playerLanternGlow: Phaser.GameObjects.Image;
  private readonly cornerLanterns: CornerLantern[] = [];
  private currentWalkerId: WalkerId | null = null;
  private currentWalkerStyle: WalkerVisualStyle = {
    walkerId: 'lantern_bearer',
    textureKey: TEXTURE_KEYS.PLAYER_LANTERN,
    glowTint: PALETTE.lanternWarm,
    glowAlpha: 0.42,
    glowScale: 1.06,
    afterimageTint: PALETTE.inkBlack,
    afterimageAlpha: 0.52,
    ambientColor: PALETTE.lanternWarm,
    ambientMotif: 'lantern_sparks',
  };

  // Overhead spell cast callout (world space)
  private readonly castCalloutText: Phaser.GameObjects.Text;
  private castCalloutTimer = 0;
  private castCalloutMaxLife = 1.25;
  private castCalloutX = 0;
  private castCalloutY = 0;

  // Pooled synced world sprites
  private readonly enemySprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly enemyRadii = new Map<number, number>();
  private readonly enemyPool: Phaser.GameObjects.Image[] = [];
  private readonly seenEnemyIds = new Set<number>();

  private readonly eliteLabelSprites = new Map<number, Phaser.GameObjects.Text>();
  private readonly eliteLabelPool: Phaser.GameObjects.Text[] = [];
  private readonly seenEliteLabelIds = new Set<number>();
  private readonly eliteLabelSilenced = new Map<number, boolean>();

  private readonly orbitalSprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly orbitalPool: Phaser.GameObjects.Image[] = [];
  private readonly seenOrbitalIds = new Set<number>();

  private readonly projectileSprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly projectilePool: Phaser.GameObjects.Image[] = [];
  private readonly seenProjectileIds = new Set<number>();

  private readonly dropSprites = new Map<number, Phaser.GameObjects.Image>();
  private readonly dropPool: Phaser.GameObjects.Image[] = [];
  private readonly seenDropIds = new Set<number>();

  // Multi-part Boss sprites (Night 7 Paper Judge), vector boss layers (Night 14 Pavilion / Night 20 Ink Sea Lord) & top Boss HP bar
  private readonly bossBodySprite: Phaser.GameObjects.Image;
  private readonly bossBrushSprite: Phaser.GameObjects.Image;
  private readonly bossTabletSprite: Phaser.GameObjects.Image;
  private readonly bossPavilionGraphics: Phaser.GameObjects.Graphics;
  private bossPavilionVisible = false;
  private readonly bossInkSeaGraphics: Phaser.GameObjects.Graphics;
  private bossInkSeaVisible = false;
  private readonly bossOffscreenGraphics: Phaser.GameObjects.Graphics;
  private bossOffscreenVisible = false;
  private bossOffscreenPosX = 0;
  private bossOffscreenPosY = 0;
  private readonly bossPointerGraphics: Phaser.GameObjects.Graphics;
  private readonly bossPointerLabel: Phaser.GameObjects.Text;
  private bossPointerVisible = false;
  private bossPointerPosX = 0;
  private bossPointerPosY = 0;
  private lastBossX = 0;
  private lastBossY = 0;
  private hasLastBossPos = false;
  private lastBossEnemyId = -1;
  private paperJudgeEntranceSeenId = -1;
  private paperJudgeEntranceTimer = 0;
  private readonly paperJudgeEntranceDuration = 0.42;
  private pavilionEntranceSeenId = -1;
  private pavilionEntranceTimer = 0;
  private readonly pavilionEntranceDuration = 0.48;
  private inkSeaEntranceSeenId = -1;
  private inkSeaEntranceTimer = 0;
  private readonly inkSeaEntranceDuration = 0.55;
  private readonly bossPhaseBannerGraphics: Phaser.GameObjects.Graphics;
  private readonly bossPhaseBannerTitleText: Phaser.GameObjects.Text;
  private readonly bossPhaseBannerSubText: Phaser.GameObjects.Text;
  private bossPhaseBannerVisible = false;
  private bossPhaseBannerActiveNow = false;
  private lastBossPhaseBannerTitle = '';
  private lastBossPhaseBannerSub = '';
  private lastBossPhaseBannerDark: boolean | null = null;
  private lastInkSeaInset = 0;
  private bossVictoryClimaxKind: BossVictoryClimaxKind | null = null;
  private bossVictoryClimaxTimer = 0;
  private bossVictoryClimaxDuration = 1.5;
  private bossVictoryClimaxX = 0;
  private bossVictoryClimaxY = 0;
  private bossVictoryStartInset = 0;
  private readonly endgameClimaxGraphics: Phaser.GameObjects.Graphics;
  private endgameClimaxVisible = false;
  private readonly endgamePressureGraphics: Phaser.GameObjects.Graphics;
  private readonly endgamePressureScratch: MutableEndgamePressureAtmosphere = {
    inkFrameAlpha: 0,
    crimsonCornerAlpha: 0,
    isFinalStretch: false,
    bossBarUrgency: 0,
  };
  private endgamePressureVisible = false;
  private lastEndgameViewW = -1;
  private lastEndgameViewH = -1;
  private lastEndgameInkQ = -1;
  private lastEndgameCrimsonQ = -1;
  private lastEndgameFinalStretch = -1;
  private lastEndgameUrgQ = -1;
  private lastBossBarUrgencyQ = -1;
  private bossBrushSweepTimer = 0;
  private bossBrushSweepDuration = 0.28;
  private bossBrushSweepIsWave2 = false;
  private bossBrushSweepAngle = Math.PI * 0.5;
  private lastBossAimCenterAngle: number | null = null;
  private lastBossAttackKind: BossAttackKind = 'none';
  private lastBossAimLineCount = 0;
  private paperJudgeFanLocked = false;
  private paperJudgeCrossLocked = false;
  private paperJudgeLockGlintTimer = 0;
  private paperJudgeHitRimAlpha = 0;
  private paperJudgeHitRimHeavy = false;
  private paperJudgeHitRimRadius = 56;
  private lastPavilionSpinDir: 1 | -1 | 0 = 0;
  private pavilionSpinFlipTimer = 0;
  private readonly pavilionSpinFlipDuration = 0.45;
  private lastPavilionAimMode: 'crossbeams' | 'carousel' = 'crossbeams';
  private readonly suppressedDotTotals = new Map<
    number,
    { amount: number; lastTime: number }
  >();
  private readonly bossHudContainer: Phaser.GameObjects.Container;
  private readonly bossHudBarGraphics: Phaser.GameObjects.Graphics;
  private readonly bossHudTitleText: Phaser.GameObjects.Text;
  private readonly bossHudHpText: Phaser.GameObjects.Text;
  private bossDisplayHpRatio = 1;
  private lastBossTitleStr = '';
  private lastBossHpStr = '';
  private externalBossHudTopY: number | null = null;
  private bossHudActive = false;
  private lastCameraTopMargin = -1;
  private lastCameraBottomMargin = -1;
  private lastBossBarRatio = -1;
  private lastBossBarDisplayRatio = -1;
  private lastBossBarInTransition = false;
  private lastBossBarPhase = -1;
  private lastBossBarMaxPhases = -1;
  private lastBossBarVisible = false;
  private lastBossBarExposed = false;
  private lastBossBarFlashActive = false;
  private bossHudBaseX = 640;
  private bossHudShakeTimer = 0;
  private bossHudShakeDuration = 0.18;
  private bossHudShakeAmp = 0;
  private bossHudFlashTimer = 0;
  private bossHudFlashDuration = 0.18;
  private bossHudFlashIsExpose = false;
  private bossHudPhaseBreakFlashTimer = 0;

  // Boss impact feel: multi-part directional recoil, calligraphic impact rings & Phase-2 tablet slam
  private bossHitRecoilTimer = 0;
  private bossHitRecoilDuration = 0.16;
  private bossHitRecoilStrength = 0;
  private bossHitRecoilDirX = 0;
  private bossHitRecoilDirY = 0;
  private bossHitIsExpose = false;
  private bossHitIsHeavy = false;
  private bossImpactRingTimer = 0;
  private bossImpactRingDuration = 0.28;
  private bossImpactRingX = 0;
  private bossImpactRingY = 0;
  private bossImpactRingColor: number = PALETTE.lanternWarm;
  private bossImpactRingMaxRadius = 110;
  private bossImpactRingIsExpose = false;
  private bossExposeCalloutCooldown = 0;
  private bossPhaseSealRingTimer = 0;
  private bossPhaseSealRingDuration = 0.44;
  private bossPhaseSealRingX = 0;
  private bossPhaseSealRingY = 0;
  private bossPhaseSealRingColor: number = PALETTE.lanternWarm;
  private bossPhaseSealRingMaxRadius = 195;
  private paperJudgeTransitionSlamTriggered = false;
  private pavilionTransitionIgnitionTriggered = false;
  private inkSeaTransitionSurgePhase = 0;
  private readonly seenBossVerdictShakeIds = new Set<number>();
  private readonly seenBossVerdictCrossShakeIds = new Set<number>();
  private readonly seenBossSealCollapseShakeIds = new Set<number>();
  private readonly seenPavilionCinderShakeIds = new Set<number>();
  private lastPavilionCinderShakeTime = -999;
  private readonly seenInkTideShakeIds = new Set<number>();
  private lastInkTideShakeTime = -999;

  // VFX pools
  private readonly splatPool: SplatParticle[] = [];
  private activeSplatCount = 0;
  private readonly afterimagePool: DashAfterimage[] = [];
  private activeAfterimageCount = 0;
  private readonly floorStains: FloorStain[] = [];
  private activeFloorStainCount = 0;
  private readonly floatingNumbers: FloatingNumber[] = [];
  private activeFloatingCount = 0;
  private readonly impactSparks: ImpactSpark[] = [];
  private activeImpactSparkCount = 0;
  private impactSparkCursor = 0;
  private readonly castBursts: CastArchetypeBurst[] = [];
  private activeCastBurstCount = 0;
  private castBurstCursor = 0;
  private floorStainCursor = 0;

  // Hoisted scratch buffers for calligraphic slash ribbon tessellation (zero per-frame allocs)
  private readonly ribbonOuterX: number[] = [];
  private readonly ribbonOuterY: number[] = [];
  private readonly ribbonInnerX: number[] = [];
  private readonly ribbonInnerY: number[] = [];

  // Camera, Feel & Accessibility toggles
  private camAnchorX: number;
  private camAnchorY: number;
  private bossCamLeadX = 0;
  private bossCamLeadY = 0;
  private camKickX = 0;
  private camKickY = 0;
  private trauma = 0;
  private shakeScale = 1.0;
  private reduceScreenMotion = false;
  private graphicsQuality: GraphicsQuality = 'high';
  /** Live enemy count from most recent render() frame, enabling adaptive density under 60+ swarms while keeping normal & Boss waves at 100% full detail. */
  private lastSwarmEnemyCount = 0;
  /** Live non-boss enemies within 140px of the player on the most recent syncEnemies() frame. */
  private nearbyPlayerEnemyCount = 0;
  private showDamageNumbers = true;
  private renderTime = 0;
  private walkPhase = 0;
  private playerSway = 0;
  private playerCastPulse = 0;
  private afterimageCooldown = 0;
  private static readonly WALKER_DASH_BURST_DURATION = 0.28;
  private walkerDashBurstTimer = 0;
  private walkerDashOriginX = 0;
  private walkerDashOriginY = 0;
  private walkerDashAngle = 0;
  private static readonly GRAZE_GLINT_DURATION = 0.22;
  private grazeGlintTimer = 0;
  private grazeGlintAngle = 0;
  private grazeGlintDashThrough = false;
  private readonly seenGrazedProjectileIds = new Set<number>();
  private readonly activeGrazedProjectileIds = new Set<number>();
  private static readonly NIGHT_CLEAR_DAWN_DURATION = 0.55;
  private nightClearDawnTimer = 0;
  private nightClearDawnX = 0;
  private nightClearDawnY = 0;
  private static readonly NIGHT_START_IGNITE_DURATION = 0.48;
  private nightStartIgniteTimer = 0;
  private nightStartIgniteIsBoss = false;
  private static readonly UMBRELLA_BLOCK_FLASH_DURATION = 0.22;
  private readonly umbrellaFacingById = new Map<number, number>();
  private readonly umbrellaBlockFlashTimers = new Map<number, number>();
  private readonly prevReflectCooldownByEnemyId = new Map<number, number>();
  private readonly activeReflectEnemyIds = new Set<number>();
  private lastReflectBounceCueAt = -10;
  private static readonly CARD_DRAW_GLINT_DURATION = 0.2;
  private cardDrawGlintTimer = 0;
  private cardDrawAccentColor: number = PALETTE.lanternWarm;
  private static readonly CARD_BURNOUT_VFX_DURATION = 0.36;
  private cardBurnoutTimer = 0;
  private cardBurnoutElemColor: number = PALETTE.lanternWarm;
  private cardBurnoutWasInkSeal = false;
  private static readonly INK_ABSORB_GLOW_DURATION = 0.26;
  private static readonly INK_ABSORB_STREAK_WINDOW = 0.9;
  private inkAbsorbGlowTimer = 0;
  private inkAbsorbStreak = 0;
  private inkAbsorbStreakResetTimer = 0;
  private handReadyCueCooldown = 0;
  private seenFirstEncounterCueMask = 0;
  private shownBurnoutCueThisNight = false;
  private shownFirstFusionCueThisRun = false;
  private hitstopTimer = 0;
  private hitstopNormalCooldown = 0;
  private hitstopHeavyCooldown = 0;
  private displayHpRatio = 1;
  private hurtRingTimer = 0;
  private readonly hurtRingDuration = 0.26;
  private dodgeArcTimer = 0;
  private readonly dodgeArcDuration = 0.3;
  private dodgeArcAngle = 0;
  private dodgeArcX = 0;
  private dodgeArcY = 0;
  private lastPlayerMoveAngle = 0;
  private muted = false;
  private cornerHudVisible = true;
  private handHudVisible = true;
  private wickHudVisible = true;
  private externalShopActive = false;
  private externalResultActive = false;
  private externalScoreAnimActive = false;

  // Smooth procedural viewport edge vignette (replaces stepped strokeRect rings)
  private readonly viewportVignette: Phaser.GameObjects.Image;
  // Restrained 4-corner night-ink veil for low lantern oil (<30% HP), dirty-checked & hidden at healthy HP
  private readonly lowHpVeilGraphics: Phaser.GameObjects.Graphics;
  private readonly lowHpFeelScratch: MutableLowHpFeelSpec =
    createLowHpFeelScratch();
  private lowHpVeilVisible = false;
  private lastLowHpVeilAlpha = -1;
  private lastLowHpVeilW = -1;
  private lastLowHpVeilH = -1;
  private lastLowHpVeilCornerW = -1;
  private lastLowHpVeilCornerH = -1;

  // Top-center toggleable 5-slot Wick Bar + Sect Counter
  private readonly wickBarContainer: Phaser.GameObjects.Container;
  private readonly wickSlots: WickSlotView[] = [];
  private readonly wickSectText: Phaser.GameObjects.Text;
  private lastWickSectStr = '';
  private lastWicksSnapshot: readonly WickState[] = [];

  // Corner HUD elements (scrollFactor 0 — Top-center stays 100% clear for Cards Team's Wick Bar!)
  private readonly hudBgGraphics: Phaser.GameObjects.Graphics;
  private readonly hudDynamicGraphics: Phaser.GameObjects.Graphics;
  private readonly hpTitleText: Phaser.GameObjects.Text;
  private readonly hpValueText: Phaser.GameObjects.Text;
  private readonly dashTitleText: Phaser.GameObjects.Text;
  private readonly nightTitleText: Phaser.GameObjects.Text;
  private readonly timerText: Phaser.GameObjects.Text;
  private readonly hudInkIcon: Phaser.GameObjects.Image;
  private readonly inkLabelText: Phaser.GameObjects.Text;
  private readonly inkValueText: Phaser.GameObjects.Text;
  private readonly killLabelText: Phaser.GameObjects.Text;
  private readonly killValueText: Phaser.GameObjects.Text;
  private readonly legendText: Phaser.GameObjects.Text;

  // Interim toggleable Bottom-Center Hand & Cast Preview HUD
  private readonly handPreviewBg: Phaser.GameObjects.Graphics;
  private readonly handPreviewText: Phaser.GameObjects.Text;
  private readonly handMetaGraphics: Phaser.GameObjects.Graphics;
  private readonly handDeckText: Phaser.GameObjects.Text;
  private readonly handSlots: HandCardSlot[] = [];
  private activeHandCount = 0;
  private lastPreviewStr = '';
  private lastPreviewColor: string = PALETTE_HEX.ricePaper;
  private lastDeckStr = '';

  // Subtle replay indicator tucked below top-right HUD card
  private readonly replayBadgeContainer: Phaser.GameObjects.Container;
  private readonly replayBadgeText: Phaser.GameObjects.Text;
  private lastReplayBadgeStr = '';

  // Overlay banner (Night Clear / Defeat / Victory)
  private readonly overlayContainer: Phaser.GameObjects.Container;
  private readonly overlayTitle: Phaser.GameObjects.Text;
  private readonly overlaySubtitle: Phaser.GameObjects.Text;
  private readonly overlayStats: Phaser.GameObjects.Text;
  private readonly overlayHint: Phaser.GameObjects.Text;
  private lastBannerPhase: GamePhase = 'combat';

  // Cached HUD strings & colors to prevent redundant canvas text redraws
  private lastNightStr = '';
  private lastTimerStr = '';
  private lastTimerColor: string = PALETTE_HEX.lanternWarm;
  private lastHpStr = '';
  private lastInkStr = '';
  private lastKillStr = '';
  private lastLegendStr = '';

  // Night 1 dedicated Guiding Lantern world label & one-shot burst tracker
  private readonly night1LanternLabel: Phaser.GameObjects.Text;
  private lastNight1LanternLabelStr = '';
  private readonly seenGuidingLanternBurstIds = new Set<number>();

  // Mid/late milestone Ink Wellspring world label & one-shot burst tracker
  private readonly inkWellspringLabel: Phaser.GameObjects.Text;
  private lastInkWellspringLabelStr = '';
  private readonly seenInkWellspringBurstIds = new Set<number>();

  // Midgame mutually-exclusive Dual Talisman Lanterns (N8/10/11/13) labels & HUD-safe offscreen pointers
  private readonly dualLanternBreakerLabel: Phaser.GameObjects.Text;
  private readonly dualLanternClearerLabel: Phaser.GameObjects.Text;
  private readonly dualLanternOffscreenGraphics: Phaser.GameObjects.Graphics;
  private lastDualLanternBreakerLabelStr = '';
  private lastDualLanternClearerLabelStr = '';
  private readonly dualLabelSlots: [
    {
      active: boolean;
      isBreaker: boolean;
      label: Phaser.GameObjects.Text | null;
      x: number;
      y: number;
      w: number;
      h: number;
      originY: number;
      alpha: number;
      offscreen: boolean;
      topSafeY: number;
      bottomSafeY: number;
      arrowX: number;
      arrowY: number;
      arrowAng: number;
    },
    {
      active: boolean;
      isBreaker: boolean;
      label: Phaser.GameObjects.Text | null;
      x: number;
      y: number;
      w: number;
      h: number;
      originY: number;
      alpha: number;
      offscreen: boolean;
      topSafeY: number;
      bottomSafeY: number;
      arrowX: number;
      arrowY: number;
      arrowAng: number;
    },
  ] = [
    {
      active: false,
      isBreaker: true,
      label: null,
      x: 0,
      y: 0,
      w: 0,
      h: 22,
      originY: 1,
      alpha: 1,
      offscreen: false,
      topSafeY: 124,
      bottomSafeY: 534,
      arrowX: 0,
      arrowY: 0,
      arrowAng: 0,
    },
    {
      active: false,
      isBreaker: false,
      label: null,
      x: 0,
      y: 0,
      w: 0,
      h: 22,
      originY: 1,
      alpha: 1,
      offscreen: false,
      topSafeY: 124,
      bottomSafeY: 534,
      arrowX: 0,
      arrowY: 0,
      arrowAng: 0,
    },
  ];
  private readonly seenCounterplayShockwaveIds = new Set<number>();
  private lastLanternCounterCueAt = -10;
  private lastReflectSilenceCueAt = -10;

  // Night 7 Paper Judge 「收笔露绽」 counter-attack world label (dirty-checked single GPU upload)
  private readonly bossExposeLabel: Phaser.GameObjects.Text;
  private lastBossExposeLabelStr = '';
  // Night 20 Ink Sea Lord Lamp 7+ 「内眼安全 / 外廊安全」 reusable world label (zero per-frame alloc)
  private readonly bossSealZoneLabel: Phaser.GameObjects.Text;
  private lastBossSealZoneLabelStr = '';
  private lastBossSealZoneLabelColor = '';

  // Ceremonial calligraphic night-start ribbon banner (suppressed during active onboarding slips / modals)
  private readonly nightBannerContainer: Phaser.GameObjects.Container;
  private readonly nightBannerBg: Phaser.GameObjects.Graphics;
  private readonly nightBannerTitle: Phaser.GameObjects.Text;
  private readonly nightBannerSubtitle: Phaser.GameObjects.Text;
  private nightBannerSuppressed = false;
  private onboardingSlipVisible = false;
  private wickBarHidden = false;
  private readonly calloutClampScratch = { x: 0, y: 0 };
  private lastNightBannerNight = -1;
  private lastNightBannerWidth = -1;
  private lastNightBannerPanelW = -1;

  constructor(scene: Phaser.Scene, arena: ArenaConfig) {
    this.scene = scene;
    this.arena = arena;
    this.camAnchorX = arena.width * 0.5;
    this.camAnchorY = arena.height * 0.5;

    generateInkTextures(scene);

    // Night-Ink surround outside the courtyard
    this.voidBg = scene.add
      .rectangle(
        arena.width * 0.5,
        arena.height * 0.5,
        arena.width + 640,
        arena.height + 640,
        PALETTE.nightInk,
      )
      .setDepth(-2);

    // Seamless 512x512 tiled Xuan / rice-paper courtyard floor (#E9E1CF)
    this.floorTile = scene.add
      .tileSprite(
        arena.width * 0.5,
        arena.height * 0.5,
        arena.width,
        arena.height,
        TEXTURE_KEYS.RICE_PAPER,
      )
      .setDepth(0);

    // Static brushed-ink courtyard markings (+ stone joints) & deep Night-Ink outer border
    this.courtyardGraphics = scene.add.graphics().setDepth(2);
    this.drawCourtyardArchitecture();

    // Expanding/soaking sumi-e death ink stains on the Xuan paper
    this.initFloorStainPool(40);

    // Soft radial vignette inside courtyard (capped <=0.44 alpha so corner enemies stay sharp!)
    this.arenaVignette = scene.add
      .image(
        arena.width * 0.5,
        arena.height * 0.5,
        TEXTURE_KEYS.ARENA_VIGNETTE,
      )
      .setDisplaySize(arena.width, arena.height)
      .setDepth(4);

    // Perimeter paper lanterns with flickering warm #F2B35B additive glow
    this.createCornerLanterns();
    // Bake static courtyard architecture + perimeter lantern bases to 1 cached texture (1,552 -> 0 Graphics cmds/frame)
    this.bakeCourtyardArchitectureIfSupported();

    // Dynamic world graphics layers
    this.hazardGraphics = scene.add.graphics().setDepth(5.5);
    this.formationGraphics = scene.add.graphics().setDepth(6.0);
    this.formationCountLabel = scene.add
      .text(arena.width * 0.5, arena.height * 0.5, '', {
        fontFamily: FONT_SERIF,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#E9F7F1',
        backgroundColor: 'rgba(20, 44, 38, 0.60)',
        padding: { left: 6, right: 6, top: 2, bottom: 2 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(6.2)
      .setVisible(false);
    this.diegeticGraphics = scene.add.graphics().setDepth(9);
    this.hpBarGraphics = scene.add.graphics().setDepth(11);
    this.fxGraphics = scene.add.graphics().setDepth(15);

    // Player (Walker silhouette centered at origin 0.5, 0.5) + walker-tinted soft additive halo
    this.playerSprite = scene.add
      .image(arena.width * 0.5, arena.height * 0.5, TEXTURE_KEYS.PLAYER_LANTERN)
      .setOrigin(0.5, 0.5)
      .setDepth(12);

    const playerGlowKey =
      TEXTURE_KEYS.PLAYER_WALKER_GLOW ?? TEXTURE_KEYS.LANTERN_GLOW;
    this.playerLanternGlow = scene.add
      .image(arena.width * 0.5, arena.height * 0.5, playerGlowKey)
      .setDepth(13)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setScale(1.06)
      .setAlpha(0.42);
    if (typeof this.playerLanternGlow.setTint === 'function') {
      this.playerLanternGlow.setTint(this.currentWalkerStyle.glowTint);
    }

    // Night 7 Multi-Part Boss: Paper Judge (3 independent animated parts, hidden on non-Boss nights)
    this.bossBodySprite = scene.add
      .image(arena.width * 0.5, 240, TEXTURE_KEYS.BOSS_PAPER_JUDGE_BODY)
      .setOrigin(0.5, 0.52)
      .setDepth(10.6)
      .setVisible(false);
    this.bossTabletSprite = scene.add
      .image(arena.width * 0.5 - 70, 236, TEXTURE_KEYS.BOSS_PAPER_JUDGE_TABLET)
      .setOrigin(0.5, 0.5)
      .setDepth(11.3)
      .setVisible(false);
    this.bossBrushSprite = scene.add
      .image(arena.width * 0.5 + 70, 234, TEXTURE_KEYS.BOSS_PAPER_JUDGE_BRUSH)
      .setOrigin(0.5, 0.58)
      .setDepth(11.4)
      .setVisible(false);

    // Night 14 Vector Architecture Boss: Thousand Lantern Pavilion (千灯阁) — zero per-frame texture upload
    this.bossPavilionGraphics = scene.add
      .graphics()
      .setDepth(10.8)
      .setVisible(false);

    // Night 20 Vector Leviathan Boss: Ink Sea Lord (墨海之主) — zero per-frame texture upload
    this.bossInkSeaGraphics = scene.add
      .graphics()
      .setDepth(10.8)
      .setVisible(false);

    // Screen-space cinnabar seal compass when active Boss moves near/outside viewport
    this.bossOffscreenGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(36)
      .setVisible(false);

    // Independent Boss edge/top-HUD-occlusion directional pointer + pill label (depth 21 / 21.1, zero earcut)
    this.bossPointerGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(21)
      .setVisible(false);
    this.bossPointerLabel = scene.add
      .text(0, 0, '灯魔', {
        fontFamily: FONT_SERIF,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#FFE6A8',
        backgroundColor: 'rgba(26, 23, 20, 0.88)',
        padding: { left: 6, right: 6, top: 2, bottom: 2 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(21.1)
      .setVisible(false);

    // Non-blocking calligraphic phase-transition banner positioned safely below top Boss HP bar
    this.bossPhaseBannerGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(35)
      .setVisible(false);
    this.bossPhaseBannerTitleText = scene.add
      .text(scene.scale.width * 0.5, 196, '', {
        fontFamily: FONT_SERIF,
        fontSize: '18px',
        fontStyle: 'bold',
        color: PALETTE_HEX.inkBlack,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(35.1)
      .setVisible(false);
    this.bossPhaseBannerSubText = scene.add
      .text(scene.scale.width * 0.5, 217, '', {
        fontFamily: FONT_SERIF,
        fontSize: '12px',
        color: '#5C4A38',
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(35.1)
      .setVisible(false);

    // Overhead cast callout floating above player on spell cast
    this.castCalloutText = scene.add
      .text(arena.width * 0.5, arena.height * 0.5 - 48, '', {
        fontFamily: FONT_SERIF,
        fontSize: '18px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 4,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5)
      .setDepth(21)
      .setVisible(false);

    // Night 1 Guiding Lantern world label (hidden on Nights 2+ and when no lantern is active)
    this.night1LanternLabel = scene.add
      .text(arena.width * 0.5, arena.height * 0.5, '', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setDepth(20.2)
      .setVisible(false);

    // Mid/late milestone Ink Wellspring world label (Nights 5/9/12/16/18; pine-jade luminous tint)
    this.inkWellspringLabel = scene.add
      .text(arena.width * 0.5, arena.height * 0.5, '', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#7CE8CC',
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setDepth(20.2)
      .setVisible(false);

    // Midgame mutually-exclusive Dual Talisman Lanterns (N8/10/11/13) screen-projected labels & offscreen arrows
    this.dualLanternOffscreenGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(20.1);
    this.dualLanternBreakerLabel = scene.add
      .text(0, 0, '', {
        fontFamily: FONT_SERIF,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#FFD48A',
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setScrollFactor(0)
      .setDepth(20.3)
      .setVisible(false);
    this.dualLanternClearerLabel = scene.add
      .text(0, 0, '', {
        fontFamily: FONT_SERIF,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#8FE8DA',
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setScrollFactor(0)
      .setDepth(20.3)
      .setVisible(false);

    // Night 7 Paper Judge 「收笔露绽」 counter-attack world label (warm lantern ivory-gold, zero red)
    this.bossExposeLabel = scene.add
      .text(arena.width * 0.5, arena.height * 0.5, '', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#FFF3D6',
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 1)
      .setDepth(20.4)
      .setVisible(false);

    // Night 20 Ink Sea Lord Lamp 7+ 「内眼安全 / 外廊安全」 reusable world label (warm lantern gold, zero red)
    this.bossSealZoneLabel = scene.add
      .text(arena.width * 0.5, arena.height * 0.5, '', {
        fontFamily: FONT_SERIF,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#FFE6A8',
        backgroundColor: 'rgba(26, 23, 20, 0.84)',
        padding: { left: 8, right: 8, top: 3, bottom: 3 },
        stroke: PALETTE_HEX.nightInk,
        strokeThickness: 2,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(20.4)
      .setVisible(false);

    // Pre-allocate VFX pools
    this.initAfterimagePool(12);
    this.initSplatPool(120);
    this.initFloatingNumberPool(44);
    this.initImpactSparkPool(IMPACT_SPARK_POOL_SIZE);
    this.initCastBurstPool(CAST_BURST_POOL_SIZE);

    // Camera setup with slack for trauma shake near walls + north/south HUD clearance margins
    this.syncCameraBounds();
    this.applyCameraPosition(0);

    const { width, height } = scene.scale;

    // Smooth single-image viewport edge vignette (eliminates P1 stepped edge striping)
    this.viewportVignette = scene.add
      .image(width * 0.5, height * 0.5, TEXTURE_KEYS.VIEWPORT_VIGNETTE)
      .setDisplaySize(width, height)
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(24);

    this.endgamePressureGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(24.2)
      .setVisible(false);

    this.lowHpVeilGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(24.5)
      .setVisible(false);

    this.endgameClimaxGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(24.6)
      .setVisible(false);

    this.hudBgGraphics = scene.add.graphics().setScrollFactor(0).setDepth(30);
    this.hudDynamicGraphics = scene.add
      .graphics()
      .setScrollFactor(0)
      .setDepth(31);
    this.drawStaticHud(width, height);

    // --- TOP-LEFT: HP Bar + Dash Charges ---
    this.hpTitleText = scene.add
      .text(28, 26, '生命', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.hpValueText = scene.add
      .text(238, 26, '100 / 100', {
        fontFamily: FONT_MONO,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#F8F4EA',
      })
      .setOrigin(1, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.dashTitleText = scene.add
      .text(28, 74, '冲刺', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    // --- TOP-RIGHT: Night / 20, Countdown Timer, Ink Drops, Kills ---
    const rightCardX = width - 252;
    this.nightTitleText = scene.add
      .text(rightCardX + 14, 30, `第 1 / ${MAX_NIGHTS} 夜`, {
        fontFamily: FONT_SERIF,
        fontSize: '17px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.timerText = scene.add
      .text(rightCardX + 222, 30, '00:45', {
        fontFamily: FONT_MONO,
        fontSize: '19px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(1, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.hudInkIcon = scene.add
      .image(rightCardX + 22, 70, TEXTURE_KEYS.INK_DROP)
      .setScale(0.82)
      .setScrollFactor(0)
      .setDepth(32);

    this.inkLabelText = scene.add
      .text(rightCardX + 36, 70, '墨滴', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.inkValueText = scene.add
      .text(rightCardX + 74, 70, '0', {
        fontFamily: FONT_MONO,
        fontSize: '15px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.killLabelText = scene.add
      .text(rightCardX + 136, 70, '斩墨', {
        fontFamily: FONT_SERIF,
        fontSize: '14px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    this.killValueText = scene.add
      .text(rightCardX + 174, 70, '0', {
        fontFamily: FONT_MONO,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#F8F4EA',
      })
      .setOrigin(0, 0.5)
      .setScrollFactor(0)
      .setDepth(32);

    // Subtle replay badge tucked below top-right panel (fillRect avoids per-frame GraphicsWebGLRenderer earcut)
    const replayBadgeBg = scene.add.graphics();
    replayBadgeBg.fillStyle(PALETTE.nightInk, 0.88);
    replayBadgeBg.fillRect(rightCardX + 92, 108, 144, 26);
    replayBadgeBg.lineStyle(1.2, PALETTE.lanternWarm, 0.85);
    replayBadgeBg.strokeRect(rightCardX + 92, 108, 144, 26);

    this.replayBadgeText = scene.add
      .text(rightCardX + 164, 121, '回放中', {
        fontFamily: FONT_MONO,
        fontSize: '12px',
        fontStyle: 'bold',
        color: PALETTE_HEX.lanternWarm,
      })
      .setOrigin(0.5);

    this.replayBadgeContainer = scene.add
      .container(0, 0, [replayBadgeBg, this.replayBadgeText])
      .setScrollFactor(0)
      .setDepth(34)
      .setVisible(false);

    // --- BOTTOM-LEFT: Compact control legend (stays clear of bottom-center hand fan) ---
    this.legendText = scene.add
      .text(22, height - 22, 'WASD 移动 · Space 冲刺 · 1-8/E 出牌 · F3/F9 · M 静音', {
        fontFamily: FONT_SERIF,
        fontSize: '11px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0, 0.5)
      .setAlpha(0.88)
      .setScrollFactor(0)
      .setDepth(32);

    // --- INTERIM BOTTOM-CENTER HAND & CAST PREVIEW HUD (toggleable via setHandHudVisible) ---
    this.handPreviewBg = scene.add.graphics().setScrollFactor(0).setDepth(32);
    this.handPreviewText = scene.add
      .text(width * 0.5, height - 147, '', {
        fontFamily: FONT_SERIF,
        fontSize: '13px',
        fontStyle: 'bold',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(33);

    this.handMetaGraphics = scene.add.graphics().setScrollFactor(0).setDepth(32);
    this.handDeckText = scene.add
      .text(width - 22, height - 22, '牌库 36 · 弃牌 0', {
        fontFamily: FONT_MONO,
        fontSize: '11.5px',
        color: PALETTE_HEX.ricePaper,
      })
      .setOrigin(1, 0.5)
      .setAlpha(0.85)
      .setScrollFactor(0)
      .setDepth(33);

    this.initHandSlots();

    // --- TOP-CENTER 5-SLOT WICK BAR + SECT COUNTER (toggleable via setWickHudVisible) ---
    const wickBar = this.createWickBarHud(width);
    this.wickBarContainer = wickBar.container;
    this.wickSectText = wickBar.sectText;

    // --- TOP-CENTER XUAN-PAPER BOSS HP BAR (y = 116, safely below top wick bar) ---
    const bossHud = this.createBossHud(width);
    this.bossHudContainer = bossHud.container;
    this.bossHudBarGraphics = bossHud.barGraphics;
    this.bossHudTitleText = bossHud.titleText;
    this.bossHudHpText = bossHud.hpText;

    // Night Clear / Defeat / Victory banner overlay
    const overlay = this.createOverlayBanner(width, height);
    this.overlayContainer = overlay.container;
    this.overlayTitle = overlay.title;
    this.overlaySubtitle = overlay.subtitle;
    this.overlayStats = overlay.stats;
    this.overlayHint = overlay.hint;

    // Ceremonial night-start calligraphic ink ribbon
    const nightBanner = this.createNightBanner(width);
    this.nightBannerContainer = nightBanner.container;
    this.nightBannerBg = nightBanner.bg;
    this.nightBannerTitle = nightBanner.title;
    this.nightBannerSubtitle = nightBanner.subtitle;
  }

  /** Suppress the ceremonial night-start ribbon while onboarding slips or modal panels are visible. */
  setNightBannerSuppressed(suppressed: boolean): void {
    this.nightBannerSuppressed = suppressed;
    if (suppressed && this.nightBannerContainer.visible) {
      this.nightBannerContainer.setVisible(false);
    }
  }

  /** Track whether the top-center DOM onboarding slip is visible so world labels avoid colliding with it. */
  setOnboardingSlipVisible(visible: boolean): void {
    this.onboardingSlipVisible = visible;
  }

  /** Track whether the top empty Wick bar is hidden (Night 1 onboarding) so top safe-area math stays accurate. */
  setWickBarHidden(hidden: boolean): void {
    this.wickBarHidden = hidden;
  }

  /**
   * Consume visual hitstop purely in the render accumulator so FixedStepClock remains
   * 100% deterministic. Cooldowns tick down ONLY during un-frozen live time (never during
   * freeze frames), preventing freeze chaining into a high duty cycle.
   */
  consumeHitstop(deltaSec: number): number {
    if (deltaSec <= 0) return 0;
    let liveDt = deltaSec;
    if (this.hitstopTimer > 0) {
      if (deltaSec <= this.hitstopTimer) {
        this.hitstopTimer -= deltaSec;
        return 0;
      }
      liveDt = deltaSec - this.hitstopTimer;
      this.hitstopTimer = 0;
    }
    if (this.hitstopNormalCooldown > 0) {
      this.hitstopNormalCooldown = Math.max(0, this.hitstopNormalCooldown - liveDt);
    }
    if (this.hitstopHeavyCooldown > 0) {
      this.hitstopHeavyCooldown = Math.max(0, this.hitstopHeavyCooldown - liveDt);
    }
    return liveDt;
  }

  triggerHitstop(durationSec: number, heavy = false, force = false): void {
    if (durationSec <= 0 || this.isMotionReduced()) return;
    if (heavy) {
      if (!force && this.hitstopHeavyCooldown > 0) return;
      this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
      this.hitstopHeavyCooldown = 0.45;
      this.hitstopNormalCooldown = Math.max(this.hitstopNormalCooldown, 0.45);
    } else {
      if (!force && this.hitstopNormalCooldown > 0) return;
      this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
      this.hitstopNormalCooldown = 0.34;
    }
  }

  /**
   * Show calm pine-jade "+N" healing feedback & subtle ring pulse above the player
   * when spell lifesteal restores HP (zero red/danger hues per ART_UI_DIRECTION §7).
   */
  showPlayerHeal(x: number, y: number, amount: number): void {
    const rounded = Math.round(amount);
    if (!Number.isFinite(rounded) || rounded <= 0) return;
    this.spawnImpactSpark('heal', x, y, 0, PLAYER_HEAL_COLOR, false);
    if (this.showDamageNumbers) {
      const pos = this.clampCalloutToHudSafeViewport(
        x + PLAYER_HEAL_OFFSET_X,
        y + PLAYER_HEAL_OFFSET_Y,
        44,
      );
      this.spawnFloatingText(
        pos.x,
        pos.y,
        `+${rounded}`,
        PLAYER_HEAL_NUM_HEX,
        false,
        1.08,
        true,
        { enemyId: -1, amount: rounded, isMajor: true, baseAlpha: 1.0 },
      );
    }
  }

  /**
   * Show lightweight action-unavailable feedback above the player when `[Space]` is pressed
   * while Dash has 0/2 charges. Intentionally bypasses `showDamageNumbers` so operational cues
   * remain readable when combat damage popups are hidden; uses deep pine-slate ink (#2C3E4A)
   * with warm xuan-paper stroke (#F8F4EA) for AAA contrast on #F4EFE2 and zero §7 red/orange.
   */
  showDashRechargingCue(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const pos = this.clampCalloutToHudSafeViewport(x, y - 34, 72);
    this.spawnFloatingText(pos.x, pos.y, '冲刺充能中', '#2C3E4A', false, 0.96, true);
  }

  /**
   * Returns true if world point `(x, y)` lies within the active camera viewport expanded by `marginPx`.
   * Falls back to `true` if camera dimensions are unavailable (e.g. minimal headless stubs).
   */
  isWorldPointInCameraView(x: number, y: number, marginPx = 0): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const cam = this.scene.cameras?.main;
    if (
      !cam ||
      !Number.isFinite(cam.width) ||
      !Number.isFinite(cam.height) ||
      cam.width <= 0 ||
      cam.height <= 0 ||
      !Number.isFinite(cam.scrollX) ||
      !Number.isFinite(cam.scrollY)
    ) {
      return true;
    }
    const safeMargin = Number.isFinite(marginPx) ? marginPx : 0;
    return (
      x >= cam.scrollX - safeMargin &&
      x <= cam.scrollX + cam.width + safeMargin &&
      y >= cam.scrollY - safeMargin &&
      y <= cam.scrollY + cam.height + safeMargin
    );
  }

  /**
   * Compute dynamic top-of-screen safe Y clearing the active Night Opening Banner (when overlapping
   * horizontally) and active Boss Phase / Killing-Blow Banner, with zero allocations.
   */
  private getActiveTopBannerClearanceY(
    screenX: number,
    halfW: number,
    viewW: number,
    baseTopSafeY: number,
    bossBarTop?: number,
  ): number {
    let topY = baseTopSafeY;
    if (this.nightBannerContainer.visible) {
      const bannerHalfW =
        this.lastNightBannerPanelW > 0 ? this.lastNightBannerPanelW * 0.5 : 260;
      if (Math.abs(screenX - viewW * 0.5) < bannerHalfW + halfW) {
        topY = Math.max(topY, this.nightBannerContainer.y + 38);
      }
    }
    if (
      (this.bossPhaseBannerActiveNow || this.bossPhaseBannerVisible) &&
      bossBarTop !== undefined
    ) {
      topY = Math.max(topY, bossBarTop + 114);
    }
    return topY;
  }

  /**
   * Clamp a world-space callout anchor inside both the arena interior and the active camera's
   * HUD-safe viewport band (clearing top wick/onboarding HUD and bottom hand dock) with zero allocation.
   */
  private clampCalloutToHudSafeViewport(
    x: number,
    y: number,
    halfWidthPx: number,
  ): { x: number; y: number } {
    const safeHalfW =
      Number.isFinite(halfWidthPx) && halfWidthPx > 0 ? halfWidthPx : 0;
    const safeX = Number.isFinite(x) ? x : this.arena.width * 0.5;
    const safeY = Number.isFinite(y) ? y : this.arena.height * 0.5;
    const arenaMinX = this.arena.wallInset + safeHalfW;
    const arenaMaxX = Math.max(
      arenaMinX,
      this.arena.width - this.arena.wallInset - safeHalfW,
    );
    const arenaMinY = this.arena.wallInset + 64;
    const arenaMaxY = Math.max(
      arenaMinY,
      this.arena.height - this.arena.wallInset - 72,
    );
    let cx = clamp(safeX, arenaMinX, arenaMaxX);
    let cy = clamp(safeY, arenaMinY, arenaMaxY);

    const cam = this.scene.cameras?.main;
    if (
      cam &&
      Number.isFinite(cam.width) &&
      Number.isFinite(cam.height) &&
      cam.width > 0 &&
      cam.height > 0 &&
      Number.isFinite(cam.scrollX) &&
      Number.isFinite(cam.scrollY)
    ) {
      const extTop = this.externalBossHudTopY;
      const wickClearTop =
        extTop !== null
          ? extTop + 14
          : this.wickBarHidden
            ? 84
            : 122;
      let topHudInset = wickClearTop;
      if (this.onboardingSlipVisible) {
        topHudInset = Math.max(
          topHudInset,
          extTop !== null ? extTop + 60 : 178,
        );
      }
      let bossBarTop: number | undefined;
      if (this.bossHudActive) {
        bossBarTop =
          extTop !== null ? extTop : this.wickBarHidden ? 104 : 134;
        topHudInset = Math.max(topHudInset, bossBarTop + 68);
      } else if (this.bossPhaseBannerActiveNow || this.bossPhaseBannerVisible) {
        const bannerBaseTop =
          extTop !== null ? extTop : this.wickBarHidden ? 104 : 134;
        topHudInset = Math.max(topHudInset, bannerBaseTop + 82);
      }
      const camMinX = cam.scrollX + safeHalfW;
      const camMaxX = Math.max(camMinX, cam.scrollX + cam.width - safeHalfW);
      cx = clamp(cx, camMinX, camMaxX);
      // Clear top-left (.iw-hud-tl: x 14..268, y 12..108) and top-right (.iw-hud-tr: y 12..118) corner HUDs
      const screenX = cx - cam.scrollX;
      if (screenX - safeHalfW < 268 || screenX + safeHalfW > cam.width - 320) {
        topHudInset = Math.max(topHudInset, 124);
      }
      topHudInset = this.getActiveTopBannerClearanceY(
        screenX,
        safeHalfW,
        cam.width,
        topHudInset,
        bossBarTop,
      );
      const bottomHudInset = CAMERA_BOTTOM_MARGIN_PX;
      const camMinY = cam.scrollY + topHudInset;
      const camMaxY = Math.max(
        camMinY,
        cam.scrollY + cam.height - bottomHudInset,
      );
      cy = clamp(cy, camMinY, camMaxY);
    }

    this.calloutClampScratch.x = cx;
    this.calloutClampScratch.y = cy;
    return this.calloutClampScratch;
  }

  /**
   * Show lightweight onboarding cue above the player when the Night 1 hand dock first unfolds.
   * Intentionally bypasses `showDamageNumbers`, rate-limited to 0.6s, and uses high-contrast
   * dark antique-gold ink (#6B4710) with warm xuan-paper stroke (#F8F4EA) — zero §7 danger red.
   */
  showHandReadyCue(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (this.handReadyCueCooldown > 0) return;
    this.handReadyCueCooldown = 0.6;
    const pos = this.clampCalloutToHudSafeViewport(x, y - 34, 112);
    this.spawnFloatingText(pos.x, pos.y, '符牌展开 · 凑对施法', '#6B4710', false, 1.0, true);
  }

  /**
   * Show one-shot per-run diegetic threat / counterplay discovery callout above a Night 2–8+
   * new enemy archetype, first elite, or N8+ counterplay opportunity on first encounter.
   * Bypasses `showDamageNumbers`, clamps safely inside arena & HUD-safe viewport bounds, and uses §7-safe AAA-contrast ink hues
   * with `#F8F4EA` xuan-paper stroke (zero danger vermilion, zero extra Graphics/earcut primitives).
   */
  showFirstEncounterCue(
    kind: FirstEncounterCueKind,
    x: number,
    y: number,
  ): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;

    let bit: number;
    let label: string;
    let color: string;
    switch (kind) {
      case 'paper_kite':
        bit = 1 << 0;
        label = '纸鸢狙击 · 走位避弹';
        color = '#2C3E4A';
        break;
      case 'folding_fan':
        bit = 1 << 1;
        label = '折扇三镖 · 错身闪避';
        color = '#2C3E4A';
        break;
      case 'talisman_doll':
        bit = 1 << 2;
        label = '符纸分裂 · 范围清场';
        color = '#6B4710';
        break;
      case 'lantern_ghost':
        bit = 1 << 3;
        label = '灯鬼将爆 · 速离红圈！';
        color = '#5E2C12';
        break;
      case 'shadow_umbrella':
        bit = 1 << 4;
        label = '影伞正挡 · 绕背或法术破盾';
        color = '#2C3E4A';
        break;
      case 'first_elite':
        bit = 1 << 5;
        label = '精英现身 · 留心词缀机制';
        color = '#6B4710';
        break;
      case 'reflecting_elite_n8':
        bit = 1 << 6;
        label = '「反」精英 · 成牌可破反';
        color = '#1B5E53';
        break;
      case 'lantern_ghost_counter_n8':
        bit = 1 << 7;
        label = '临爆斩灯鬼 · 借火反爆！';
        color = '#6B4710';
        break;
      default:
        return false;
    }

    if ((this.seenFirstEncounterCueMask & bit) !== 0) return false;
    this.seenFirstEncounterCueMask |= bit;

    const pos = this.clampCalloutToHudSafeViewport(x, y - 34, 128);

    this.spawnFloatingText(pos.x, pos.y, label, color, false, 1.02, true, {
      enemyId: -1,
      amount: 0,
      isMajor: true,
      baseAlpha: 1.0,
      lifeSec: 1.25,
      vy: -20,
    });
    return true;
  }

  /** Reset per-run first-encounter & discovery callout deduplication (run start / retry / replay). */
  resetFirstEncounterCues(): void {
    this.seenFirstEncounterCueMask = 0;
    this.shownBurnoutCueThisNight = false;
    this.shownFirstFusionCueThisRun = false;
  }

  /**
   * Show one-shot per-night discovery callout above the player when a full 8-card hand burns out
   * its leftmost card (with distinct Ink Seal callout copy/tint). Bypasses `showDamageNumbers`,
   * clamps safely inside arena & HUD-safe viewport bounds, and uses §7-safe AAA ink hues with `#F8F4EA` xuan-paper stroke.
   */
  showCardBurnoutDiscoveryCue(
    x: number,
    y: number,
    isInkSeal = false,
  ): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (this.shownBurnoutCueThisNight) return false;
    this.shownBurnoutCueThisNight = true;

    const pos = this.clampCalloutToHudSafeViewport(x, y - 40, 122);

    const label = isInkSeal ? '墨封燃尽 · 溢墨增威' : '满手 8 张 · 最左牌燃尽';
    const color = isInkSeal ? '#1F6E78' : '#6B4710';

    this.spawnFloatingText(pos.x, pos.y, label, color, false, 1.0, true, {
      enemyId: -1,
      amount: 0,
      isMajor: true,
      baseAlpha: 1.0,
      lifeSec: 1.35,
      vy: -20,
    });
    return true;
  }

  /**
   * Show one-shot per-run discovery callout above the player on their first dual-element fusion cast.
   * Bypasses `showDamageNumbers`, validates `fusionType` against prototype-chain keys via `isValidFusionType`,
   * clamps `(x, y - 58)` safely inside arena & HUD-safe viewport bounds, and uses §7-safe deep royal-indigo `#2B4A6F`
   * with `#F8F4EA` xuan-paper stroke.
   */
  showFirstFusionDiscoveryCue(
    x: number,
    y: number,
    fusionType: FusionType,
  ): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (!isValidFusionType(fusionType)) return false;
    if (this.shownFirstFusionCueThisRun) return false;
    this.shownFirstFusionCueThisRun = true;

    const fusionName = FUSION_META[fusionType].name;
    const label = `双元融合 · 【${fusionName}】`;

    const pos = this.clampCalloutToHudSafeViewport(x, y - 58, 128);

    this.spawnFloatingText(pos.x, pos.y, label, '#2B4A6F', false, 1.04, true, {
      enemyId: -1,
      amount: 0,
      isMajor: true,
      baseAlpha: 1.0,
      lifeSec: 1.45,
      vy: -18,
    });
    return true;
  }

  private addCameraKick(dx: number, dy: number, magnitude: number): void {
    if (magnitude <= 0 || this.isMotionReduced()) return;
    const lenSq = dx * dx + dy * dy;
    let nx = 0;
    let ny = -1;
    if (lenSq > 0.0001) {
      const inv = 1 / Math.sqrt(lenSq);
      nx = dx * inv;
      ny = dy * inv;
    }
    this.camKickX = clamp(this.camKickX + nx * magnitude, -8, 8);
    this.camKickY = clamp(this.camKickY + ny * magnitude, -8, 8);
  }

  /**
   * Allow ArenaScene to supply a measured top-Y (in Phaser game coordinates) safely below
   * DOM `.iw-wick-zone` + `.iw-sect-strip` so the Boss HP bar never overlaps on < 720p screens.
   */
  setBossHudTopY(gameY: number | null): void {
    if (gameY === null || !Number.isFinite(gameY)) {
      this.externalBossHudTopY = null;
      return;
    }
    this.externalBossHudTopY = Math.round(clamp(gameY, 104, 180));
  }

  isMotionReduced(): boolean {
    return this.reduceScreenMotion || this.shakeScale <= 0;
  }

  private clearMotionEffects(): void {
    this.hitstopTimer = 0;
    this.hitstopNormalCooldown = 0;
    this.hitstopHeavyCooldown = 0;
    this.trauma = 0;
    this.camKickX = 0;
    this.camKickY = 0;
    this.bossCamLeadX = 0;
    this.bossCamLeadY = 0;
    this.bossHudShakeTimer = 0;
    this.bossHudShakeAmp = 0;
  }

  addTrauma(amount: number): void {
    if (amount <= 0 || this.isMotionReduced()) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Add trauma up to a soft ceiling without reducing any pre-existing higher trauma. */
  private addTraumaCapped(delta: number, ceiling: number): void {
    if (
      !Number.isFinite(delta) ||
      delta <= 0 ||
      !Number.isFinite(ceiling) ||
      ceiling <= 0 ||
      this.isMotionReduced()
    ) {
      return;
    }
    const next = Math.min(clamp(ceiling, 0, 1), this.trauma + delta);
    if (next > this.trauma) {
      this.trauma = next;
    }
  }

  setShakeScale(scale: number): void {
    this.shakeScale = Number.isFinite(scale) ? clamp(scale, 0, 1) : 1.0;
    if (this.shakeScale <= 0) {
      this.clearMotionEffects();
    }
  }

  getShakeScale(): number {
    return this.shakeScale;
  }

  setReduceScreenMotion(reduce: boolean): void {
    this.reduceScreenMotion = Boolean(reduce);
    if (this.reduceScreenMotion) {
      this.clearMotionEffects();
    }
  }

  getReduceScreenMotion(): boolean {
    return this.reduceScreenMotion;
  }

  setGraphicsQuality(quality: GraphicsQuality): void {
    const normalized: GraphicsQuality =
      quality === 'low' || quality === 'medium' || quality === 'high'
        ? quality
        : 'high';
    if (this.graphicsQuality === normalized) return;
    this.graphicsQuality = normalized;

    if (normalized === 'low') {
      for (let i = 0; i < this.floorStains.length; i++) {
        const f = this.floorStains[i];
        if (f.active) {
          f.active = false;
          f.life = 0;
          f.sprite.setVisible(false);
        }
      }
      this.activeFloorStainCount = 0;
      for (let i = 0; i < this.afterimagePool.length; i++) {
        const a = this.afterimagePool[i];
        a.active = false;
        a.life = 0;
        a.startAlpha = this.currentWalkerStyle.afterimageAlpha;
        a.sprite
          .setTintFill(this.currentWalkerStyle.afterimageTint)
          .setVisible(false);
      }
      this.activeAfterimageCount = 0;
    }

    if (normalized !== 'high') {
      for (let i = 0; i < this.cornerLanterns.length; i++) {
        const l = this.cornerLanterns[i];
        l.glow.setScale(l.baseScale).setAlpha(0.34);
      }
    }
  }

  getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  private scaleParticleCount(count: number): number {
    if (count <= 0) return 0;
    if (this.graphicsQuality === 'high') {
      return this.lastSwarmEnemyCount >= 60
        ? Math.max(1, Math.round(count * 0.55))
        : count;
    }
    if (this.graphicsQuality === 'medium') {
      return Math.max(1, Math.round(count * 0.55));
    }
    return count <= 5 ? 0 : Math.min(4, Math.max(1, Math.round(count * 0.25)));
  }

  private resolveCircleLut(r: number, isStroke = false): UnitCircleLut {
    const q = this.graphicsQuality;
    if (r <= 6) {
      return CIRCLE_LUT_6;
    }
    if (r <= 18) {
      return q === 'high' ? CIRCLE_LUT_10 : q === 'medium' ? CIRCLE_LUT_8 : CIRCLE_LUT_6;
    }
    if (r <= 52) {
      if (isStroke) {
        return q === 'high' ? CIRCLE_LUT_16 : q === 'medium' ? CIRCLE_LUT_16 : CIRCLE_LUT_12;
      }
      return q === 'high' ? CIRCLE_LUT_16 : q === 'medium' ? CIRCLE_LUT_12 : CIRCLE_LUT_10;
    }
    if (isStroke) {
      return q === 'high' ? CIRCLE_LUT_24 : q === 'medium' ? CIRCLE_LUT_20 : CIRCLE_LUT_16;
    }
    return q === 'high' ? CIRCLE_LUT_16 : q === 'medium' ? CIRCLE_LUT_16 : CIRCLE_LUT_12;
  }

  /**
   * Zero-earcut filled circle rendered via direct convex triangle fan (N - 2 triangles anchored at v0).
   * Bypasses Phaser WebGL Graphics `batchFillPath` + `earcut`/`isEarHashed`/`indexCurve`.
   */
  private fillDiscFast(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    lut?: UnitCircleLut,
  ): void {
    if (r <= 0.1) return;
    const table = lut ?? this.resolveCircleLut(r, false);
    const n = table.count;
    const cos = table.cos;
    const sin = table.sin;
    const x0 = cx + cos[0] * r;
    const y0 = cy + sin[0] * r;
    let px = cx + cos[1] * r;
    let py = cy + sin[1] * r;
    for (let i = 2; i < n; i++) {
      const nx = cx + cos[i] * r;
      const ny = cy + sin[i] * r;
      g.fillTriangle(x0, y0, px, py, nx, ny);
      px = nx;
      py = ny;
    }
  }

  /** Zero-earcut filled ellipse via direct convex triangle fan (N - 2 triangles). */
  private fillEllipseFast(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    width: number,
    height: number,
    lut?: UnitCircleLut,
  ): void {
    const rx = width * 0.5;
    const ry = height * 0.5;
    if (rx <= 0.1 || ry <= 0.1) return;
    const table = lut ?? this.resolveCircleLut(Math.max(rx, ry), false);
    const n = table.count;
    const cos = table.cos;
    const sin = table.sin;
    const x0 = cx + cos[0] * rx;
    const y0 = cy + sin[0] * ry;
    let px = cx + cos[1] * rx;
    let py = cy + sin[1] * ry;
    for (let i = 2; i < n; i++) {
      const nx = cx + cos[i] * rx;
      const ny = cy + sin[i] * ry;
      g.fillTriangle(x0, y0, px, py, nx, ny);
      px = nx;
      py = ny;
    }
  }

  /**
   * Zero-earcut, zero-fillTriangle soft ground shadow oval via 7 non-overlapping horizontal `fillRect`
   * scanline bands (uniform alpha, zero overlap seams, preserves `hazardGraphics` triangle guardrails).
   */
  private fillShadowOvalRects(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    width: number,
    height: number,
  ): void {
    const rx = width * 0.5;
    const ry = height * 0.5;
    if (rx <= 0.5 || ry <= 0.5) return;
    const h0 = height * (4 / 38);
    const h1 = height * (5 / 38);
    const h2 = height * (6 / 38);
    const h3 = height - (h0 + h1 + h2) * 2;
    const w0 = width * 0.456;
    const w1 = width * 0.754;
    const w2 = width * 0.93;
    const topY = cy - ry;
    g.fillRect(cx - w0 * 0.5, topY, w0, h0);
    g.fillRect(cx - w1 * 0.5, topY + h0, w1, h1);
    g.fillRect(cx - w2 * 0.5, topY + h0 + h1, w2, h2);
    g.fillRect(cx - rx, topY + h0 + h1 + h2, width, h3);
    g.fillRect(cx - w2 * 0.5, topY + h0 + h1 + h2 + h3, w2, h2);
    g.fillRect(cx - w1 * 0.5, topY + h0 + h1 + h2 * 2 + h3, w1, h1);
    g.fillRect(cx - w0 * 0.5, topY + h0 + h1 * 2 + h2 * 2 + h3, w0, h0);
  }

  /** 2-triangle diamond spark for tiny <= 4px dots (replaces 32-gon earcut fillCircle). */
  private fillDiamondFast(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
  ): void {
    g.fillTriangle(cx, cy - r, cx + r, cy, cx, cy + r);
    g.fillTriangle(cx, cy - r, cx, cy + r, cx - r, cy);
  }

  /** Zero-trig quality-adaptive closed ring stroke (replaces Phaser's 32-seg arc strokeCircle). */
  private strokeRingFast(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    lut?: UnitCircleLut,
  ): void {
    if (
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(r) ||
      r <= 0.1
    ) {
      return;
    }
    const table = lut ?? this.resolveCircleLut(r, true);
    const n = table.count;
    const cos = table.cos;
    const sin = table.sin;
    g.beginPath();
    g.moveTo(cx + cos[0] * r, cy + sin[0] * r);
    for (let i = 1; i < n; i++) {
      g.lineTo(cx + cos[i] * r, cy + sin[i] * r);
    }
    g.closePath();
    g.strokePath();
  }

  /**
   * Zero-allocation polygonal arc stroke replacing Phaser's 32-segment `g.arc()` in hot loops
   * (`beginPath -> moveTo -> segments x lineTo -> strokePath`).
   */
  private drawArcFast(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    r: number,
    startAngle: number,
    endAngle: number,
    segments = 6,
  ): void {
    if (
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(r) ||
      !Number.isFinite(startAngle) ||
      !Number.isFinite(endAngle) ||
      !Number.isFinite(segments) ||
      r <= 0.1
    ) {
      return;
    }
    const segs = Math.max(2, Math.floor(segments));
    const span = endAngle - startAngle;
    if (Math.abs(span) <= 1e-6) return;
    const step = span / segs;
    g.beginPath();
    g.moveTo(cx + Math.cos(startAngle) * r, cy + Math.sin(startAngle) * r);
    for (let i = 1; i <= segs; i++) {
      const a = startAngle + step * i;
      g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    g.strokePath();
  }

  setShowDamageNumbers(show: boolean): void {
    this.showDamageNumbers = show;
    if (!show) {
      for (let i = 0; i < this.floatingNumbers.length; i++) {
        const fn = this.floatingNumbers[i];
        fn.active = false;
        fn.enemyId = -1;
        fn.accumulatedAmount = 0;
        fn.mergeAge = 0;
        fn.chainAge = 0;
        fn.popTimer = 0;
        fn.isMajor = false;
        fn.isCrit = false;
        fn.baseAlpha = 1;
        fn.life = 0;
        fn.textFlushCooldown = 0;
        fn.textDirty = false;
        fn.text.setVisible(false);
      }
      this.activeFloatingCount = 0;
      this.suppressedDotTotals.clear();
    }
  }

  getShowDamageNumbers(): boolean {
    return this.showDamageNumbers;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  /**
   * Show or hide the Phaser corner HUD cards so an external DOM/SVG HUD can mount cleanly.
   */
  setCornerHudVisible(visible: boolean): void {
    this.cornerHudVisible = visible;
    this.hudBgGraphics.setVisible(visible);
    this.hudDynamicGraphics.setVisible(visible);
    this.hpTitleText.setVisible(visible);
    this.hpValueText.setVisible(visible);
    this.dashTitleText.setVisible(visible);
    this.nightTitleText.setVisible(visible);
    this.timerText.setVisible(visible);
    this.hudInkIcon.setVisible(visible);
    this.inkLabelText.setVisible(visible);
    this.inkValueText.setVisible(visible);
    this.killLabelText.setVisible(visible);
    this.killValueText.setVisible(visible);
    this.legendText.setVisible(visible);
  }

  isCornerHudVisible(): boolean {
    return this.cornerHudVisible;
  }

  /**
   * Toggle the interim bottom-center Phaser fanned hand & cast preview bar
   * (flip `false` when Cards Team's `#ui-root` DOM overlay mounts!).
   */
  setHandHudVisible(visible: boolean): void {
    this.handHudVisible = visible;
    this.handPreviewBg.setVisible(visible);
    this.handPreviewText.setVisible(visible);
    this.handMetaGraphics.setVisible(visible);
    this.handDeckText.setVisible(visible);
    if (!visible) {
      for (let i = 0; i < this.handSlots.length; i++) {
        this.handSlots[i].container.setVisible(false);
      }
    }
  }

  isHandHudVisible(): boolean {
    return this.handHudVisible;
  }

  /**
   * Toggle the top-center 5-slot Wick Bar & Sect counter
   * (flip `false` when Cards Team's `#ui-root` DOM overlay mounts!).
   */
  setWickHudVisible(visible: boolean): void {
    this.wickHudVisible = visible;
    this.wickBarContainer.setVisible(visible);
  }

  isWickHudVisible(): boolean {
    return this.wickHudVisible;
  }

  /** Hide Phaser's interim shop banner when Cards Team's DOM ShopUI handles Night Market. */
  setExternalShopActive(active: boolean): void {
    this.externalShopActive = active;
    if (active && this.lastBannerPhase === 'shop') {
      this.overlayContainer.setVisible(false);
    }
  }

  /** Hide Phaser's interim victory/defeat banner when Cards Team's DOM RunResultUI is mounted. */
  setExternalResultActive(active: boolean): void {
    this.externalResultActive = active;
    if (
      active &&
      (this.lastBannerPhase === 'victory' || this.lastBannerPhase === 'defeat')
    ) {
      this.overlayContainer.setVisible(false);
    }
  }

  /** Suppress Phaser's world-space cast callout when DOM ScoreAnimationUI drives spell popups. */
  setExternalScoreAnimActive(active: boolean): void {
    this.externalScoreAnimActive = active;
    if (active) {
      this.castCalloutTimer = 0;
      this.castCalloutText.setVisible(false);
    }
  }

  /** Hit-test screen-space pointer coordinates against the fanned interim hand cards. */
  hitTestHandCard(screenX: number, screenY: number): number {
    if (!this.handHudVisible || this.activeHandCount === 0) return -1;
    // Check right-to-left so cards overlapping on the right win naturally
    const halfW = HAND_CARD_W * 0.52;
    const halfH = HAND_CARD_H * 0.52;
    for (let i = this.activeHandCount - 1; i >= 0; i--) {
      const slot = this.handSlots[i];
      if (!slot.container.visible) continue;
      if (
        Math.abs(screenX - slot.hitX) <= halfW &&
        Math.abs(screenY - slot.hitY) <= halfH
      ) {
        return i;
      }
    }
    return -1;
  }

  setReplayMode(active: boolean, currentTick = 0, totalTicks = 0): void {
    this.replayBadgeContainer.setVisible(active);
    if (active) {
      const pct =
        totalTicks > 0
          ? Math.min(100, Math.round((currentTick / totalTicks) * 100))
          : 0;
      const label = `回放中 ${pct}%`;
      if (label !== this.lastReplayBadgeStr) {
        this.lastReplayBadgeStr = label;
        this.replayBadgeText.setText(label);
      }
    }
  }

  /**
   * Clear transient pools, juice timers, and snap camera to the player on night transition or reset.
   */
  resetTransientVfx(playerX: number, playerY: number): void {
    for (let i = 0; i < this.splatPool.length; i++) {
      const p = this.splatPool[i];
      p.active = false;
      p.life = 0;
      p.sprite.setVisible(false);
    }
    this.activeSplatCount = 0;

    for (let i = 0; i < this.afterimagePool.length; i++) {
      const a = this.afterimagePool[i];
      a.active = false;
      a.life = 0;
      a.startAlpha = this.currentWalkerStyle.afterimageAlpha;
      a.sprite
        .setTintFill(this.currentWalkerStyle.afterimageTint)
        .setVisible(false);
    }
    this.activeAfterimageCount = 0;

    for (let i = 0; i < this.floorStains.length; i++) {
      const f = this.floorStains[i];
      f.active = false;
      f.life = 0;
      f.sprite.setVisible(false);
    }
    this.activeFloorStainCount = 0;
    this.floorStainCursor = 0;

    for (let i = 0; i < this.floatingNumbers.length; i++) {
      const fn = this.floatingNumbers[i];
      fn.active = false;
      fn.enemyId = -1;
      fn.accumulatedAmount = 0;
      fn.mergeAge = 0;
      fn.chainAge = 0;
      fn.popTimer = 0;
      fn.isMajor = false;
      fn.isCrit = false;
      fn.baseAlpha = 1;
      fn.life = 0;
      fn.textFlushCooldown = 0;
      fn.textDirty = false;
      fn.text.setVisible(false);
    }
    this.activeFloatingCount = 0;
    this.suppressedDotTotals.clear();
    this.lastSwarmEnemyCount = 0;
    this.nearbyPlayerEnemyCount = 0;

    this.castCalloutTimer = 0;
    this.castCalloutText.setVisible(false);
    this.formationGraphics.clear();
    this.formationGraphicsDirty = false;
    this.formationCountLabel.setVisible(false);
    this.lastFormationLabelText = '';
    this.formationBadgePending = false;
    this.formationBadgeRawX = 0;
    this.formationBadgeRawY = 0;

    for (let i = 0; i < this.wickSlots.length; i++) {
      this.wickSlots[i].flashTimer = 0;
      this.wickSlots[i].lastKey = '';
    }
    this.enemyRadii.clear();
    this.hurtRingTimer = 0;
    this.dodgeArcTimer = 0;
    this.dodgeArcAngle = 0;
    this.dodgeArcX = playerX;
    this.dodgeArcY = playerY;
    this.lastPlayerMoveAngle = 0;
    this.walkerDashBurstTimer = 0;
    this.walkerDashOriginX = playerX;
    this.walkerDashOriginY = playerY;
    this.walkerDashAngle = 0;
    this.grazeGlintTimer = 0;
    this.grazeGlintAngle = 0;
    this.grazeGlintDashThrough = false;
    this.seenGrazedProjectileIds.clear();
    this.activeGrazedProjectileIds.clear();
    this.nightClearDawnTimer = 0;
    this.nightClearDawnX = playerX;
    this.nightClearDawnY = playerY;
    this.nightStartIgniteTimer = 0;
    this.nightStartIgniteIsBoss = false;
    this.umbrellaFacingById.clear();
    this.umbrellaBlockFlashTimers.clear();
    this.prevReflectCooldownByEnemyId.clear();
    this.activeReflectEnemyIds.clear();
    this.lastReflectBounceCueAt = -10;
    this.cardDrawGlintTimer = 0;
    this.cardDrawAccentColor = PALETTE.lanternWarm;
    this.cardBurnoutTimer = 0;
    this.cardBurnoutElemColor = PALETTE.lanternWarm;
    this.cardBurnoutWasInkSeal = false;
    this.inkAbsorbGlowTimer = 0;
    this.inkAbsorbStreak = 0;
    this.inkAbsorbStreakResetTimer = 0;
    this.handReadyCueCooldown = 0;
    this.shownBurnoutCueThisNight = false;
    this.lowHpVeilGraphics.clear().setVisible(false);
    this.lowHpVeilVisible = false;
    this.lastLowHpVeilAlpha = -1;
    this.lastLowHpVeilW = -1;
    this.lastLowHpVeilH = -1;
    this.lastLowHpVeilCornerW = -1;
    this.lastLowHpVeilCornerH = -1;
    this.currentWalkerId = null;
    this.bossBodySprite.setVisible(false).setAlpha(1).clearTint();
    this.bossBrushSprite.setVisible(false).setAlpha(1).clearTint();
    this.bossTabletSprite.setVisible(false).setAlpha(1).clearTint();
    this.bossPavilionGraphics.clear().setVisible(false);
    this.bossPavilionVisible = false;
    this.bossInkSeaGraphics.clear().setVisible(false);
    this.bossInkSeaVisible = false;
    this.bossOffscreenGraphics.clear().setVisible(false);
    this.bossOffscreenVisible = false;
    this.bossOffscreenPosX = 0;
    this.bossOffscreenPosY = 0;
    this.hideBossPointer();
    this.hasLastBossPos = false;
    this.lastBossEnemyId = -1;
    this.paperJudgeEntranceSeenId = -1;
    this.paperJudgeEntranceTimer = 0;
    this.pavilionEntranceSeenId = -1;
    this.pavilionEntranceTimer = 0;
    this.inkSeaEntranceSeenId = -1;
    this.inkSeaEntranceTimer = 0;
    this.hideBossPhaseBanner();
    this.bossPhaseBannerActiveNow = false;
    this.lastBossPhaseBannerTitle = '';
    this.lastBossPhaseBannerSub = '';
    this.lastBossPhaseBannerDark = null;
    this.lastInkSeaInset = 0;
    this.lastCameraBottomMargin = -1;
    this.bossVictoryClimaxKind = null;
    this.bossVictoryClimaxTimer = 0;
    this.bossVictoryClimaxDuration = 1.5;
    this.bossVictoryStartInset = 0;
    this.endgameClimaxGraphics.clear().setVisible(false);
    this.endgameClimaxVisible = false;
    this.endgamePressureGraphics.clear().setVisible(false);
    this.endgamePressureVisible = false;
    this.lastEndgameViewW = -1;
    this.lastEndgameViewH = -1;
    this.lastEndgameInkQ = -1;
    this.lastEndgameCrimsonQ = -1;
    this.lastEndgameFinalStretch = -1;
    this.lastEndgameUrgQ = -1;
    this.lastBossBarUrgencyQ = -1;
    this.bossBrushSweepTimer = 0;
    this.bossBrushSweepDuration = 0.28;
    this.bossBrushSweepIsWave2 = false;
    this.bossBrushSweepAngle = Math.PI * 0.5;
    this.pillarFlashTimers.fill(0);
    this.seenPillarBlockIds.clear();
    this.activePillarBlockIds.clear();
    this.lastBossAimCenterAngle = null;
    this.lastBossAttackKind = 'none';
    this.lastBossAimLineCount = 0;
    this.paperJudgeFanLocked = false;
    this.paperJudgeCrossLocked = false;
    this.paperJudgeLockGlintTimer = 0;
    this.paperJudgeHitRimAlpha = 0;
    this.paperJudgeHitRimHeavy = false;
    this.lastPavilionSpinDir = 0;
    this.pavilionSpinFlipTimer = 0;
    this.lastPavilionAimMode = 'crossbeams';
    this.bossSealZoneLabel.setVisible(false);
    this.lastBossSealZoneLabelStr = '';
    this.lastBossSealZoneLabelColor = '';
    this.bossDisplayHpRatio = 1;
    this.bossHudActive = false;
    this.externalBossHudTopY = null;
    this.lastBossBarVisible = false;
    this.lastBossBarMaxPhases = -1;
    this.lastBossBarExposed = false;
    this.lastBossBarFlashActive = false;
    this.bossHudShakeTimer = 0;
    this.bossHudShakeAmp = 0;
    this.bossHudFlashTimer = 0;
    this.bossHudFlashIsExpose = false;
    this.bossHudPhaseBreakFlashTimer = 0;
    this.bossHitRecoilTimer = 0;
    this.bossHitRecoilStrength = 0;
    this.bossHitRecoilDirX = 0;
    this.bossHitRecoilDirY = 0;
    this.bossHitIsExpose = false;
    this.bossHitIsHeavy = false;
    this.bossImpactRingTimer = 0;
    this.bossExposeCalloutCooldown = 0;
    this.bossPhaseSealRingTimer = 0;
    this.paperJudgeTransitionSlamTriggered = false;
    this.pavilionTransitionIgnitionTriggered = false;
    this.inkSeaTransitionSurgePhase = 0;
    this.seenBossVerdictShakeIds.clear();
    this.seenBossVerdictCrossShakeIds.clear();
    this.seenBossSealCollapseShakeIds.clear();
    this.seenPavilionCinderShakeIds.clear();
    this.lastPavilionCinderShakeTime = -999;
    this.seenInkTideShakeIds.clear();
    this.lastInkTideShakeTime = -999;
    this.bossHudContainer.setPosition(this.bossHudBaseX, this.bossHudContainer.y);
    this.bossHudContainer.setVisible(false);

    for (const [, sprite] of this.enemySprites) {
      sprite.setVisible(false).clearTint();
      this.enemyPool.push(sprite);
    }
    this.enemySprites.clear();

    for (const [, drop] of this.dropSprites) {
      drop.setVisible(false);
      this.dropPool.push(drop);
    }
    this.dropSprites.clear();

    for (const [, lbl] of this.eliteLabelSprites) {
      lbl.setVisible(false);
      lbl.setColor(PALETTE_HEX.lanternWarm);
      this.eliteLabelPool.push(lbl);
    }
    this.eliteLabelSprites.clear();
    this.eliteLabelSilenced.clear();

    for (const [, orb] of this.orbitalSprites) {
      orb.setVisible(false);
      this.orbitalPool.push(orb);
    }
    this.orbitalSprites.clear();

    for (const [, proj] of this.projectileSprites) {
      proj.setVisible(false);
      this.projectilePool.push(proj);
    }
    this.projectileSprites.clear();

    // Trim idle pools back to high watermarks so 20-night sessions never accumulate excess GPU textures
    while (this.eliteLabelPool.length > MAX_IDLE_ELITE_LABELS) {
      this.eliteLabelPool.pop()?.destroy();
    }
    while (this.dropPool.length > MAX_IDLE_DROP_POOL) {
      this.dropPool.pop()?.destroy();
    }
    while (this.enemyPool.length > MAX_IDLE_ENEMY_POOL) {
      this.enemyPool.pop()?.destroy();
    }
    while (this.projectilePool.length > MAX_IDLE_PROJECTILE_POOL) {
      this.projectilePool.pop()?.destroy();
    }

    for (let i = 0; i < this.impactSparks.length; i++) {
      this.impactSparks[i].active = false;
      this.impactSparks[i].life = 0;
    }
    this.activeImpactSparkCount = 0;
    for (let i = 0; i < this.castBursts.length; i++) {
      this.castBursts[i].active = false;
      this.castBursts[i].life = 0;
      this.castBursts[i].synergyLevel = 0;
      this.castBursts[i].keystone = null;
    }
    this.activeCastBurstCount = 0;
    this.castBurstCursor = 0;
    this.impactSparkCursor = 0;

    this.trauma = 0;
    this.camKickX = 0;
    this.camKickY = 0;
    this.hitstopTimer = 0;
    this.hitstopNormalCooldown = 0;
    this.hitstopHeavyCooldown = 0;
    this.afterimageCooldown = 0;
    this.walkPhase = 0;
    this.playerSway = 0;
    this.playerCastPulse = 0;
    this.hazardGraphics.clear();
    this.fxGraphics.clear();
    this.hpBarGraphics.clear();
    this.diegeticGraphics.clear();
    this.night1LanternLabel.setVisible(false);
    this.lastNight1LanternLabelStr = '';
    this.seenGuidingLanternBurstIds.clear();
    this.inkWellspringLabel.setVisible(false);
    this.lastInkWellspringLabelStr = '';
    this.seenInkWellspringBurstIds.clear();
    this.dualLanternBreakerLabel.setVisible(false);
    this.dualLanternClearerLabel.setVisible(false);
    this.dualLanternOffscreenGraphics.clear();
    this.lastDualLanternBreakerLabelStr = '';
    this.lastDualLanternClearerLabelStr = '';
    this.dualLabelSlots[0].active = false;
    this.dualLabelSlots[0].label = null;
    this.dualLabelSlots[1].active = false;
    this.dualLabelSlots[1].label = null;
    this.seenCounterplayShockwaveIds.clear();
    this.lastLanternCounterCueAt = -10;
    this.lastReflectSilenceCueAt = -10;
    this.bossExposeLabel.setVisible(false);
    this.lastBossExposeLabelStr = '';
    this.nightBannerContainer.setVisible(false);
    this.lastNightBannerNight = -1;
    this.lastNightBannerPanelW = -1;

    this.camAnchorX = playerX;
    this.camAnchorY = playerY;
    this.bossCamLeadX = 0;
    this.bossCamLeadY = 0;
    this.syncCameraBounds();
    this.applyCameraPosition(0);
  }

  /**
   * Feed drained simulation events to trigger ink splatters, floating numbers,
   * spell callouts, screen shake trauma, zoom pulse, and visual hitstop.
   */
  onSimEvents(
    events: readonly SimEvent[],
    activeBoss?: BossStateSnapshot | null,
  ): void {
    if (events.length === 0) return;

    const activeBossId = activeBoss ? activeBoss.enemyId : -1;
    const activeBossMaxHp = activeBoss && activeBoss.maxHp > 0 ? activeBoss.maxHp : 0;
    const activeBossExposed = Boolean(
      activeBoss &&
        (activeBoss.exposeTimer ?? 0) > 0 &&
        activeBoss.phaseTransitionTimer <= 0,
    );
    const activeBossIsPaperJudge = activeBoss?.bossId === 'paper_judge';
    const activeBossIsPavilion =
      activeBoss?.bossId === 'thousand_lantern_pavilion';
    const activeBossIsInkSeaLord = activeBoss?.bossId === 'ink_sea_lord';

    let batchHasBossClimax = false;
    let batchTrauma = 0;
    let batchTraumaCap = 0.35;
    let batchNonCritSparks = 0;
    let batchCritSparks = 0;
    const maxBatchCritSparks =
      this.graphicsQuality === 'high'
        ? 5
        : this.graphicsQuality === 'medium'
          ? 3
          : 2;
    let batchNonCritTexts = 0;
    const maxBatchNonCritTexts =
      this.graphicsQuality === 'high'
        ? 5
        : this.graphicsQuality === 'medium'
          ? 3
          : 2;
    let batchCritTexts = 0;
    const maxBatchCritTexts =
      this.graphicsQuality === 'high'
        ? 3
        : this.graphicsQuality === 'medium'
          ? 2
          : 2;
    let batchNonEliteKills = 0;
    let lastKillX = this.playerSprite.x;
    let lastKillY = this.playerSprite.y;
    let batchHasNightStarted = false;
    let batchCardDrawn = false;
    let batchCardDrawElement: ElementType | undefined;
    let batchCardBurnedOut = false;
    let batchBurnoutElem: ElementType | undefined;
    let batchBurnoutWasInkSeal = false;
    let batchInkStreakBurstSpawned = false;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'player_dashed': {
          batchTrauma += 0.16;
          const style = this.currentWalkerStyle;
          this.spawnInkBurst(ev.x, ev.y, 3, style.afterimageTint, 125, 0.68);
          this.spawnInkBurst(ev.x, ev.y, 4, style.ambientColor, 150, 0.82);
          this.walkerDashOriginX = ev.x;
          this.walkerDashOriginY = ev.y;
          this.walkerDashAngle =
            ev.dirX * ev.dirX + ev.dirY * ev.dirY > 0.0001
              ? Math.atan2(ev.dirY, ev.dirX)
              : this.lastPlayerMoveAngle;
          this.walkerDashBurstTimer = ArenaRenderer.WALKER_DASH_BURST_DURATION;
          break;
        }

        case 'weapon_fired':
          if (ev.weaponId === 'brush_edge') {
            this.spawnSwingArcDroplets(ev.x, ev.y, ev.targetX, ev.targetY);
            this.playerCastPulse = Math.max(this.playerCastPulse, 0.35);
            this.addCameraKick(ev.targetX - ev.x, ev.targetY - ev.y, 1.8);
          } else if (ev.weaponId === 'paper_umbrella') {
            this.spawnInkBurst(ev.x, ev.y, 6, PALETTE.lanternWarm, 170, 0.55);
            batchTrauma += 0.1;
          } else if (ev.weaponId === 'bronze_bell') {
            batchTrauma += 0.14;
            this.addCameraKick(0, -1, 2.2);
          } else if (this.activeSplatCount < this.splatPool.length * 0.7) {
            const aimDx = ev.targetX - ev.x;
            const aimDy = ev.targetY - ev.y;
            const aimLen = Math.hypot(aimDx, aimDy);
            const nx = aimLen > 1 ? aimDx / aimLen : 0;
            const ny = aimLen > 1 ? aimDy / aimLen : -1;
            const mx = ev.x + nx * 12;
            const my = ev.y + ny * 12;
            if (ev.weaponId === 'talisman_dart') {
              this.spawnInkBurst(mx, my, 2, 0xf2d99b, 145, 0.42);
              this.playerCastPulse = Math.max(this.playerCastPulse, 0.12);
            } else if (ev.weaponId === 'lantern_flame') {
              this.spawnInkBurst(mx, my, 3, PALETTE.lanternWarm, 130, 0.5);
              this.playerCastPulse = Math.max(this.playerCastPulse, 0.18);
            } else if (ev.weaponId === 'ink_bolt') {
              this.spawnInkBurst(mx, my, 2, PALETTE.inkBlack, 155, 0.44);
              this.playerCastPulse = Math.max(this.playerCastPulse, 0.14);
            } else if (ev.weaponId === 'abacus_bead') {
              this.spawnInkBurst(mx, my, 2, 0xd4a45a, 140, 0.42);
            } else if (ev.weaponId === 'incense_burner') {
              this.spawnInkBurst(ev.x, ev.y, 3, 0x3a474c, 85, 0.52);
            }
          }
          break;

        case 'wick_triggered':
          if (this.wickHudVisible) {
            this.flashWickById(ev.wickId);
          }
          break;

        case 'spell_cast': {
          const b = ev.breakdown;
          const isEmberCast =
            b.primaryElement === 'ember' ||
            b.fusionType === 'ember_frost' ||
            b.fusionType === 'ember_thunder' ||
            b.fusionType === 'ember_shadow';
          // When Cards Team's DOM ScoreAnimationUI is mounted, it owns both the above-hand
          // breakdown bar AND the 0.8s player-overhead floating final score — zero duplicate numbers!
          if (!this.externalScoreAnimActive) {
            const handName = HAND_BASE_STATS[b.handType]?.name ?? b.handType;
            const validFusion = isValidFusionType(b.fusionType)
              ? b.fusionType
              : null;
            const fusionTag = validFusion
              ? `【${FUSION_META[validFusion].name}】`
              : '';
            const accent = validFusion
              ? FUSION_META[validFusion].primaryColor
              : ELEMENT_HEX[b.primaryElement];
            const label = `${handName}${fusionTag}\n${b.finalChips} × ${b.finalMult} = ${b.finalScore}`;

            this.castCalloutX = this.playerSprite.x;
            this.castCalloutY = this.playerSprite.y - 44;
            this.castCalloutMaxLife = 1.3;
            this.castCalloutTimer = this.castCalloutMaxLife;
            this.castCalloutText
              .setFontFamily(FONT_SERIF)
              .setFontSize(18)
              .setStroke(PALETTE_HEX.nightInk, 4)
              .setText(label)
              .setColor(accent)
              .setPosition(this.castCalloutX, this.castCalloutY)
              .setScale(1.22)
              .setAlpha(1)
              .setVisible(true);
          }

          // Note: keep shared camera zoom at 1.0 so scrollFactor(0) HUD never clips
          // (dedicated uiCamera zoom push deferred cleanly to M2).
          const feel = resolveCastImpactFeel(b);
          this.playerCastPulse = Math.max(this.playerCastPulse, feel.playerPulse);
          batchTrauma += feel.trauma;
          const maxSpellTraumaCap = feel.keystone !== null ? 0.45 : 0.44;
          if (feel.trauma > batchTraumaCap) {
            batchTraumaCap = Math.min(maxSpellTraumaCap, feel.trauma);
          }
          if (feel.hitstopSec > 0) {
            this.triggerHitstop(feel.hitstopSec, feel.heavyHitstop);
          }
          this.addCameraKick(0, -1, feel.cameraKick);

          const burstSpec = resolveCastBurstVisualSpec(b);
          this.spawnCastArchetypeBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            burstSpec,
          );

          const elemColor = burstSpec.primaryColor;
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            feel.splatCount,
            elemColor,
            feel.splatSpeed,
            feel.splatScale,
            isEmberCast ? (feel.handTier === 0 ? 8 : 16) : 0,
          );
          if (burstSpec.isFusion) {
            this.spawnInkBurst(
              this.playerSprite.x,
              this.playerSprite.y,
              10,
              burstSpec.secondaryColor,
              215,
              0.92,
              12,
            );
          }
          break;
        }

        case 'damage_dealt': {
          const isBurnDot = ev.isDot === true;

          if (isBurnDot) {
            // Burn DoT: 0 trauma & no heavy splat burst (at most 1 subtle ember spark when pool < 60%)
            if (this.activeSplatCount < this.splatPool.length * 0.6) {
              this.spawnInkBurst(ev.x, ev.y, 1, EMBER_CINNABAR_FILL, 65, 0.36);
            }
          } else {
            const elemColor = ev.element
              ? ELEMENT_COLORS[ev.element]
              : ev.crit
                ? PALETTE.lanternWarm
                : PALETTE.inkBlack;
            const hitAngle = Math.atan2(
              ev.y - this.playerSprite.y,
              ev.x - this.playerSprite.x,
            );
            const isBossHitEv = activeBossId >= 0 && ev.enemyId === activeBossId;
            if (!ev.isDot && !ev.isSpell) {
              const umbrellaFacing = this.umbrellaFacingById.get(ev.enemyId);
              if (umbrellaFacing !== undefined) {
                const incoming = Math.atan2(
                  this.playerSprite.y - ev.y,
                  this.playerSprite.x - ev.x,
                );
                const dAngle = incoming - umbrellaFacing;
                const diff = Math.abs(Math.atan2(Math.sin(dAngle), Math.cos(dAngle)));
                if (diff <= SHADOW_SHIELD_HALF_RAD) {
                  this.umbrellaBlockFlashTimers.set(
                    ev.enemyId,
                    ArenaRenderer.UMBRELLA_BLOCK_FLASH_DURATION,
                  );
                }
              }
            }
            if (ev.crit) {
              if (isBossHitEv || batchCritSparks < maxBatchCritSparks) {
                batchCritSparks += 1;
                this.spawnDirectionalInkBurst(
                  ev.x,
                  ev.y,
                  hitAngle,
                  8,
                  ev.isSpell && ev.element ? elemColor : PALETTE.inkBlack,
                  215,
                  0.94,
                );
                this.spawnDirectionalInkBurst(
                  ev.x,
                  ev.y,
                  hitAngle,
                  4,
                  elemColor,
                  185,
                  0.72,
                );
                this.spawnImpactSpark('crit', ev.x, ev.y, hitAngle, elemColor, true);
              }
              batchTrauma += 0.22;
              this.addCameraKick(
                ev.x - this.playerSprite.x,
                ev.y - this.playerSprite.y,
                2.2,
              );
              // Light-tier hitstop (never steals heavy cooldown from fusion casts / elite kills!)
              this.triggerHitstop(0.03, false);
            } else {
              const maxNonCritSparks =
                this.graphicsQuality === 'high'
                  ? this.lastSwarmEnemyCount >= 60
                    ? 6
                    : MAX_NON_CRIT_SPARKS_PER_BATCH
                  : this.graphicsQuality === 'medium'
                    ? 5
                    : 0;
              if (isBossHitEv || batchNonCritSparks < maxNonCritSparks) {
                if (!isBossHitEv) batchNonCritSparks += 1;
                this.spawnDirectionalInkBurst(
                  ev.x,
                  ev.y,
                  hitAngle,
                  ev.isSpell ? 6 : 5,
                  ev.isSpell && ev.element ? elemColor : PALETTE.inkBlack,
                  150,
                  0.68,
                );
                this.spawnImpactSpark(
                  ev.isSpell ? 'spell' : 'hit',
                  ev.x,
                  ev.y,
                  hitAngle,
                  ev.isSpell && ev.element ? elemColor : PALETTE.inkBlack,
                  false,
                );
              }
              batchTrauma += ev.isSpell ? 0.06 : 0.08;
            }

            // Dedicated Boss impact feel: tiered hitstop, multi-part directional recoil, paper/seal bursts & HP bar kick
            if (activeBossId >= 0 && ev.enemyId === activeBossId) {
              const hpFrac = activeBossMaxHp > 0 ? ev.amount / activeBossMaxHp : 0;
              const isExposePunish =
                activeBossExposed &&
                (ev.isSpell === true || ev.crit || hpFrac >= 0.04);
              const isCapChunk = hpFrac >= 0.25;
              const isHeavyChunk =
                isCapChunk ||
                hpFrac >= 0.12 ||
                (ev.isSpell === true && ev.crit);

              const dxHit = ev.x - this.playerSprite.x;
              const dyHit = ev.y - this.playerSprite.y;
              const distHit = Math.hypot(dxHit, dyHit);
              const dirX = distHit > 1e-4 ? dxHit / distHit : 0;
              const dirY = distHit > 1e-4 ? dyHit / distHit : -1;

              const recoilStrength = isExposePunish
                ? isCapChunk || hpFrac >= 0.14
                  ? 1.0
                  : 0.88
                : isCapChunk
                  ? 0.96
                  : isHeavyChunk
                    ? 0.78
                    : ev.isSpell === true
                      ? 0.56
                      : 0.34;
              if (
                recoilStrength >= this.bossHitRecoilStrength * 0.75 ||
                this.bossHitRecoilTimer <= 0.03
              ) {
                this.bossHitRecoilDuration =
                  isExposePunish || isHeavyChunk ? 0.2 : 0.12;
                this.bossHitRecoilTimer = this.bossHitRecoilDuration;
                this.bossHitRecoilStrength = recoilStrength;
                this.bossHitRecoilDirX = dirX;
                this.bossHitRecoilDirY = dirY;
                this.bossHitIsExpose = isExposePunish;
                this.bossHitIsHeavy = isExposePunish || isHeavyChunk;
              }

              if (isExposePunish) {
                batchHasBossClimax = true;
                this.triggerHitstop(
                  isCapChunk || hpFrac >= 0.14 ? 0.072 : 0.062,
                  true,
                  true,
                );
                batchTrauma += isCapChunk ? 0.44 : 0.34;
                this.addCameraKick(dxHit, dyHit, isCapChunk ? 6.0 : 4.8);
                this.bossImpactRingDuration = 0.32;
                this.bossImpactRingTimer = this.bossImpactRingDuration;
                this.bossImpactRingX = ev.x;
                this.bossImpactRingY = ev.y;
                this.bossImpactRingColor = PALETTE.lanternWarm;
                this.bossImpactRingMaxRadius = isCapChunk ? 128 : 108;
                this.bossImpactRingIsExpose = true;
                this.spawnDirectionalInkBurst(
                  ev.x,
                  ev.y,
                  hitAngle,
                  10,
                  PALETTE.lanternWarm,
                  255,
                  0.98,
                );
                if (activeBossIsPaperJudge) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    8,
                    0xf3ecdd,
                    225,
                    0.82,
                  );
                } else if (activeBossIsPavilion) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    8,
                    EMBER_CINNABAR_FILL,
                    235,
                    0.86,
                  );
                } else if (activeBossIsInkSeaLord) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    8,
                    DANGER_VERMILION,
                    255,
                    0.92,
                  );
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    8,
                    PALETTE.nightInk,
                    235,
                    0.98,
                  );
                }
                if (!this.isMotionReduced()) {
                  this.bossHudShakeDuration = 0.2;
                  this.bossHudShakeTimer = this.bossHudShakeDuration;
                  this.bossHudShakeAmp = Math.max(this.bossHudShakeAmp, 5.2);
                }
                this.bossHudFlashDuration = 0.22;
                this.bossHudFlashTimer = this.bossHudFlashDuration;
                this.bossHudFlashIsExpose = true;
                if (
                  this.showDamageNumbers &&
                  this.bossExposeCalloutCooldown <= 0
                ) {
                  this.bossExposeCalloutCooldown = 0.32;
                  const pos = this.clampCalloutToHudSafeViewport(
                    ev.x,
                    ev.y - 42,
                    68,
                  );
                  this.spawnFloatingText(
                    pos.x,
                    pos.y,
                    '破绽重创',
                    PALETTE_HEX.lanternWarm,
                    true,
                  );
                }
              } else if (isHeavyChunk) {
                this.triggerHitstop(
                  isCapChunk ? 0.062 : 0.048,
                  true,
                  isCapChunk,
                );
                batchTrauma += isCapChunk ? 0.38 : 0.26;
                this.addCameraKick(dxHit, dyHit, isCapChunk ? 5.4 : 4.2);
                this.bossImpactRingDuration = 0.26;
                this.bossImpactRingTimer = this.bossImpactRingDuration;
                this.bossImpactRingX = ev.x;
                this.bossImpactRingY = ev.y;
                this.bossImpactRingColor =
                  ev.element ? ELEMENT_COLORS[ev.element] : PALETTE.lanternWarm;
                this.bossImpactRingMaxRadius = isCapChunk ? 116 : 94;
                this.bossImpactRingIsExpose = false;
                if (activeBossIsPaperJudge) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    7,
                    0xf3ecdd,
                    210,
                    0.78,
                  );
                } else if (activeBossIsPavilion) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    7,
                    PALETTE.lanternWarm,
                    225,
                    0.82,
                  );
                } else if (activeBossIsInkSeaLord) {
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    7,
                    DANGER_VERMILION,
                    235,
                    0.86,
                  );
                  this.spawnDirectionalInkBurst(
                    ev.x,
                    ev.y,
                    hitAngle,
                    6,
                    PALETTE.nightInk,
                    215,
                    0.92,
                  );
                }
                if (!this.isMotionReduced()) {
                  this.bossHudShakeDuration = 0.16;
                  this.bossHudShakeTimer = this.bossHudShakeDuration;
                  this.bossHudShakeAmp = Math.max(
                    this.bossHudShakeAmp,
                    isCapChunk ? 4.8 : 3.6,
                  );
                }
                this.bossHudFlashDuration = 0.16;
                this.bossHudFlashTimer = this.bossHudFlashDuration;
                this.bossHudFlashIsExpose = false;
              } else if (ev.isSpell === true) {
                this.triggerHitstop(0.028, false);
                batchTrauma += 0.16;
                this.addCameraKick(dxHit, dyHit, 2.8);
                if (!this.isMotionReduced()) {
                  this.bossHudShakeDuration = 0.11;
                  this.bossHudShakeTimer = Math.max(
                    this.bossHudShakeTimer,
                    this.bossHudShakeDuration,
                  );
                  this.bossHudShakeAmp = Math.max(this.bossHudShakeAmp, 2.4);
                }
                this.bossHudFlashDuration = 0.12;
                this.bossHudFlashTimer = Math.max(
                  this.bossHudFlashTimer,
                  this.bossHudFlashDuration,
                );
                this.bossHudFlashIsExpose = false;
              }
            }
          }

          if (this.showDamageNumbers) {
            const isDirectSpell = ev.isSpell === true && !isBurnDot;
            const isBossTarget = activeBossId >= 0 && ev.enemyId === activeBossId;
            const isDenseSwarm = this.lastSwarmEnemyCount >= 45;
            const allowCritText = isBossTarget || batchCritTexts < maxBatchCritTexts;
            const allowNewNonCritText =
              isBossTarget ||
              (ev.crit
                ? allowCritText
                : this.activeFloatingCount < 16 ||
                  batchNonCritTexts < maxBatchNonCritTexts);
            if (
              (!(ev.crit && !allowCritText) || isDenseSwarm) &&
              this.recordEnemyDamageNumber(
                ev.enemyId,
                ev.x,
                ev.y,
                ev.amount,
                ev.crit,
                isDirectSpell,
                isBurnDot,
                ev.element,
                isBossTarget,
                allowNewNonCritText,
                activeBossId,
              )
            ) {
              if (ev.crit && !isBossTarget) {
                batchCritTexts += 1;
              } else {
                batchNonCritTexts += 1;
              }
            }
          }
          break;
        }

        case 'enemy_killed': {
          this.suppressedDotTotals.delete(ev.enemyId);
          const isBossKill = isBossKind(ev.kind);
          const killAngle = Math.atan2(
            ev.y - this.playerSprite.y,
            ev.x - this.playerSprite.x,
          );
          if (isBossKill) {
            batchHasBossClimax = true;
            this.enemyRadii.delete(ev.enemyId);
          }
          this.spawnInkBurst(
            ev.x,
            ev.y,
            isBossKill ? 28 : ev.elite ? 18 : 11,
            PALETTE.inkBlack,
            isBossKill ? 280 : 215,
            isBossKill ? 1.35 : 1.0,
          );
          if (isBossKill) {
            const isFinalBossKill = ev.kind === 'ink_sea_lord';
            this.spawnInkBurst(
              ev.x,
              ev.y,
              isFinalBossKill ? 22 : 16,
              PALETTE.lanternWarm,
              isFinalBossKill ? 290 : 250,
              isFinalBossKill ? 1.2 : 1.08,
              isFinalBossKill ? 22 : 18,
            );
            if (ev.kind === 'paper_judge') {
              this.spawnInkBurst(ev.x, ev.y, 16, 0xf3ecdd, 260, 0.92, 22);
              this.spawnInkBurst(ev.x, ev.y, 10, EMBER_CINNABAR_FILL, 235, 0.88, 18);
              this.bossVictoryClimaxKind = 'paper_judge';
              this.bossVictoryClimaxDuration = 1.0;
              this.bossVictoryClimaxTimer = 1.0;
              this.bossVictoryClimaxX = ev.x;
              this.bossVictoryClimaxY = ev.y;
              this.bossVictoryStartInset = 0;
            } else if (ev.kind === 'thousand_lantern_pavilion') {
              this.spawnInkBurst(ev.x, ev.y, 14, EMBER_CINNABAR_FILL, 265, 0.96, 22);
              this.spawnInkBurst(ev.x, ev.y, 12, 0xfff3d6, 240, 0.86, 20);
              this.bossVictoryClimaxKind = 'thousand_lantern_pavilion';
              this.bossVictoryClimaxDuration = 1.15;
              this.bossVictoryClimaxTimer = 1.15;
              this.bossVictoryClimaxX = ev.x;
              this.bossVictoryClimaxY = ev.y;
              this.bossVictoryStartInset = 0;
            } else if (isFinalBossKill) {
              this.spawnInkBurst(ev.x, ev.y, 18, DANGER_VERMILION, 305, 1.06, 26);
              this.spawnInkBurst(ev.x, ev.y, 16, 0xfff3d6, 275, 0.96, 24);
              this.spawnInkBurst(ev.x, ev.y, 14, PALETTE.nightInk, 290, 1.12, 24);
              this.bossVictoryClimaxKind = 'ink_sea_lord';
              this.bossVictoryClimaxDuration = 1.5;
              this.bossVictoryClimaxTimer = 1.5;
              this.bossVictoryClimaxX = ev.x;
              this.bossVictoryClimaxY = ev.y;
              this.bossVictoryStartInset = Math.max(90, this.lastInkSeaInset);
              // Clear distracting leftover trash damage popups so the 1.5s dawn climax breathes cleanly
              for (let fi = 0; fi < this.floatingNumbers.length; fi++) {
                const fn = this.floatingNumbers[fi];
                if (fn.active && fn.enemyId !== -1 && fn.enemyId !== ev.enemyId) {
                  fn.active = false;
                  this.activeFloatingCount = Math.max(0, this.activeFloatingCount - 1);
                  fn.enemyId = -1;
                  fn.textFlushCooldown = 0;
                  fn.textDirty = false;
                  fn.text.setVisible(false);
                }
              }
            }
            this.spawnImpactSpark('kill', ev.x, ev.y, killAngle, PALETTE.lanternWarm, true);
            this.bossPhaseSealRingDuration = isFinalBossKill ? 0.62 : 0.52;
            this.bossPhaseSealRingTimer = this.bossPhaseSealRingDuration;
            this.bossPhaseSealRingX = ev.x;
            this.bossPhaseSealRingY = ev.y;
            this.bossPhaseSealRingColor = PALETTE.lanternWarm;
            this.bossPhaseSealRingMaxRadius = isFinalBossKill ? 270 : 230;
          } else if (ev.elite) {
            this.spawnImpactSpark('kill', ev.x, ev.y, killAngle, PALETTE.lanternWarm, true);
          } else if (
            batchNonEliteKills <
            (this.graphicsQuality === 'high' ? 8 : this.graphicsQuality === 'medium' ? 4 : 2)
          ) {
            this.spawnImpactSpark('kill', ev.x, ev.y, killAngle, PALETTE.inkBlack, false);
          }
          this.spawnFloorStain(ev.x, ev.y, isBossKill ? 2.1 : ev.elite ? 1.45 : 1.0);
          batchTrauma += isBossKill
            ? ev.kind === 'ink_sea_lord'
              ? 0.88
              : 0.72
            : ev.elite
              ? 0.35
              : 0.22;
          if (isBossKill) {
            const isFinalBossKill = ev.kind === 'ink_sea_lord';
            this.triggerHitstop(isFinalBossKill ? 0.135 : 0.115, true, true);
            this.addCameraKick(
              ev.x - this.playerSprite.x,
              ev.y - this.playerSprite.y,
              isFinalBossKill ? 10.5 : 8.5,
            );
          } else if (ev.elite) {
            this.triggerHitstop(0.055, true);
            this.addCameraKick(ev.x - this.playerSprite.x, ev.y - this.playerSprite.y, 4.5);
          } else {
            batchNonEliteKills += 1;
            lastKillX = ev.x;
            lastKillY = ev.y;
          }
          break;
        }

        case 'boss_phase_changed': {
          batchHasBossClimax = true;
          const isPhase3Plus = ev.phase >= 3;
          batchTrauma += isPhase3Plus ? 0.78 : 0.68;
          this.triggerHitstop(isPhase3Plus ? 0.13 : 0.105, true, true);
          const bx = this.bossBodySprite.visible
            ? this.bossBodySprite.x
            : this.hasLastBossPos
              ? this.lastBossX
              : this.playerSprite.x;
          const by = this.bossBodySprite.visible
            ? this.bossBodySprite.y
            : this.hasLastBossPos
              ? this.lastBossY
              : this.playerSprite.y;
          this.spawnInkBurst(
            bx,
            by,
            isPhase3Plus ? 30 : 24,
            PALETTE.inkBlack,
            isPhase3Plus ? 310 : 275,
            isPhase3Plus ? 1.32 : 1.18,
            24,
          );
          this.spawnInkBurst(
            bx,
            by,
            isPhase3Plus ? 16 : 14,
            PALETTE.lanternWarm,
            isPhase3Plus ? 260 : 235,
            isPhase3Plus ? 1.05 : 0.94,
            26,
          );
          if (activeBossIsPaperJudge || this.bossBodySprite.visible) {
            this.spawnInkBurst(bx, by, 14, 0xf3ecdd, 250, 0.88, 24);
            this.spawnInkBurst(bx, by, 10, EMBER_CINNABAR_FILL, 230, 0.85, 22);
          } else if (activeBossIsPavilion || this.bossPavilionVisible) {
            this.spawnInkBurst(bx, by, 14, EMBER_CINNABAR_FILL, 260, 0.94, 24);
            this.spawnInkBurst(bx, by, 12, 0xfff3d6, 235, 0.84, 22);
          } else if (activeBossIsInkSeaLord || this.bossInkSeaVisible) {
            this.spawnInkBurst(
              bx,
              by,
              isPhase3Plus ? 16 : 10,
              DANGER_VERMILION,
              isPhase3Plus ? 295 : 255,
              isPhase3Plus ? 1.05 : 0.92,
              26,
            );
            this.spawnInkBurst(bx, by, 12, PALETTE.nightInk, 275, 1.08, 24);
          }
          if (isPhase3Plus) {
            this.spawnInkBurst(bx, by, 10, EMBER_CINNABAR_FILL, 240, 0.95, 22);
          }
          this.bossPhaseSealRingDuration = isPhase3Plus ? 0.5 : 0.44;
          this.bossPhaseSealRingTimer = this.bossPhaseSealRingDuration;
          this.bossPhaseSealRingX = bx;
          this.bossPhaseSealRingY = by;
          this.bossPhaseSealRingColor = isPhase3Plus
            ? EMBER_CINNABAR_FILL
            : PALETTE.lanternWarm;
          this.bossPhaseSealRingMaxRadius = isPhase3Plus ? 225 : 195;
          this.bossHudPhaseBreakFlashTimer = 0.42;
          if (!this.isMotionReduced()) {
            this.bossHudShakeDuration = 0.28;
            this.bossHudShakeTimer = this.bossHudShakeDuration;
            this.bossHudShakeAmp = Math.max(this.bossHudShakeAmp, 6.0);
          }
          this.addCameraKick(
            bx - this.playerSprite.x,
            by - this.playerSprite.y,
            isPhase3Plus ? 8.5 : 7.5,
          );
          break;
        }

        case 'player_damaged':
          if (ev.dodged) {
            this.dodgeArcTimer = this.dodgeArcDuration;
            this.dodgeArcX = this.playerSprite.x;
            this.dodgeArcY = this.playerSprite.y;
            this.dodgeArcAngle = this.lastPlayerMoveAngle;
            this.playerCastPulse = Math.max(this.playerCastPulse, 0.52);
            this.spawnAfterimage(
              this.playerSprite.x,
              this.playerSprite.y,
              this.playerSway,
              ELEMENT_COLORS.frost,
              0.58,
            );
            this.spawnInkBurst(
              this.playerSprite.x,
              this.playerSprite.y,
              5,
              ELEMENT_COLORS.frost,
              165,
              0.56,
            );
            if (this.showDamageNumbers) {
              const pos = this.clampCalloutToHudSafeViewport(
                this.playerSprite.x,
                this.playerSprite.y - 26,
                44,
              );
              this.spawnFloatingText(
                pos.x,
                pos.y,
                '闪避',
                ELEMENT_HEX.frost,
                false,
              );
            }
          } else {
            this.hurtRingTimer = this.hurtRingDuration;
            batchTrauma += 0.35;
            this.addCameraKick(0, 1, 6.0);
            this.spawnInkBurst(
              this.playerSprite.x,
              this.playerSprite.y,
              9,
              ELEMENT_COLORS.ember,
              175,
              0.8,
            );
            if (this.showDamageNumbers) {
              const pos = this.clampCalloutToHudSafeViewport(
                this.playerSprite.x,
                this.playerSprite.y - 26,
                44,
              );
              this.spawnFloatingText(
                pos.x,
                pos.y,
                `-${ev.amount}`,
                PLAYER_HURT_NUM_HEX,
                true,
              );
            }
          }
          break;

        case 'ink_collected':
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            2,
            PALETTE.inkBlack,
            65,
            0.38,
          );
          this.inkAbsorbGlowTimer = ArenaRenderer.INK_ABSORB_GLOW_DURATION;
          this.inkAbsorbStreak = Math.min(6, this.inkAbsorbStreak + 1);
          this.inkAbsorbStreakResetTimer = ArenaRenderer.INK_ABSORB_STREAK_WINDOW;
          if (
            !batchInkStreakBurstSpawned &&
            this.inkAbsorbStreak >= 3 &&
            this.graphicsQuality !== 'low' &&
            !this.isMotionReduced() &&
            this.activeSplatCount < this.splatPool.length * 0.7
          ) {
            batchInkStreakBurstSpawned = true;
            this.spawnInkBurst(
              this.playerSprite.x,
              this.playerSprite.y,
              2,
              PALETTE.lanternWarm,
              95,
              0.42,
            );
          }
          break;

        case 'night_started':
          batchHasNightStarted = true;
          this.nightStartIgniteTimer = ArenaRenderer.NIGHT_START_IGNITE_DURATION;
          this.nightStartIgniteIsBoss = Boolean(ev.isBossNight);
          break;

        case 'card_drawn':
          batchCardDrawn = true;
          batchCardDrawElement = ev.card?.element ?? batchCardDrawElement;
          break;

        case 'card_burned_out':
          batchCardBurnedOut = true;
          if (ev.card?.seal === 'ink_seal') {
            batchBurnoutWasInkSeal = true;
            batchBurnoutElem = ev.card.element;
          } else if (!batchBurnoutWasInkSeal) {
            batchBurnoutElem = ev.card?.element ?? batchBurnoutElem;
          }
          break;

        case 'formation_detonated': {
          const nodes = Number.isFinite(ev.nodeCount)
            ? Math.max(1, Math.floor(ev.nodeCount))
            : 3;
          let formLabel: string;
          let formJadeCount: number;
          let formGoldCount: number;
          let formScale: number;
          let formIsCrit: boolean;
          let formIsMajor: boolean;
          if (nodes >= 3) {
            batchTrauma += 0.2;
            formLabel = '三才阵爆';
            formJadeCount = 10;
            formGoldCount = 6;
            formScale = 1.08;
            formIsCrit = true;
            formIsMajor = true;
          } else if (nodes === 2) {
            batchTrauma += 0.13;
            formLabel = '墨弦阵爆';
            formJadeCount = 6;
            formGoldCount = 4;
            formScale = 1.0;
            formIsCrit = true;
            formIsMajor = true;
          } else {
            batchTrauma += 0.07;
            formLabel = '孤桩回响';
            formJadeCount = 4;
            formGoldCount = 2;
            formScale = 0.94;
            formIsCrit = false;
            formIsMajor = false;
          }
          if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
            if (this.graphicsQuality !== 'low') {
              this.spawnInkBurst(ev.x, ev.y, formJadeCount, 0x2f8f76, 210, 0.7);
              this.spawnInkBurst(ev.x, ev.y, formGoldCount, PALETTE.lanternWarm, 175, 0.58);
            }
            const pos = this.clampCalloutToHudSafeViewport(ev.x, ev.y - 34, 88);
            this.spawnFloatingText(
              pos.x,
              pos.y,
              formLabel,
              '#1B5E53',
              formIsCrit,
              formScale,
              true,
              formIsMajor
                ? ArenaRenderer.FORMATION_CALLOUT_META_MAJOR
                : ArenaRenderer.FORMATION_CALLOUT_META_MINOR,
            );
          }
          break;
        }

        case 'night_cleared':
          batchTrauma += 0.14;
          this.nightClearDawnTimer = ArenaRenderer.NIGHT_CLEAR_DAWN_DURATION;
          this.nightClearDawnX = this.playerSprite.x;
          this.nightClearDawnY = this.playerSprite.y;
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            10,
            PALETTE.lanternWarm,
            220,
            0.72,
          );
          break;

        case 'player_died':
          batchTrauma += 0.35;
          this.spawnInkBurst(
            this.playerSprite.x,
            this.playerSprite.y,
            20,
            PALETTE.inkBlack,
            235,
            1.1,
          );
          break;

        default:
          break;
      }
    }

    // Multi-kill burst (>= 3 non-elite kills in one tick, e.g. frost_thunder shatter / AoE cleave):
    // reward with crisp light-tier hitstop & golden flourish without touching heavy cooldown!
    if (batchNonEliteKills >= 3) {
      this.triggerHitstop(0.034, false);
      this.spawnImpactSpark(
        'kill',
        lastKillX,
        lastKillY,
        Math.atan2(lastKillY - this.playerSprite.y, lastKillX - this.playerSprite.x),
        PALETTE.lanternWarm,
        true,
      );
      this.addCameraKick(
        lastKillX - this.playerSprite.x,
        lastKillY - this.playerSprite.y,
        3.2,
      );
    }

    if (batchCardBurnedOut) {
      this.cardBurnoutTimer = ArenaRenderer.CARD_BURNOUT_VFX_DURATION;
      this.cardBurnoutElemColor = this.resolveSafeDiegeticCardColor(batchBurnoutElem);
      this.cardBurnoutWasInkSeal = batchBurnoutWasInkSeal;
      this.cardDrawGlintTimer = 0;
      if (
        this.graphicsQuality !== 'low' &&
        !this.isMotionReduced() &&
        this.activeSplatCount < this.splatPool.length * 0.75
      ) {
        this.spawnInkBurst(
          this.playerSprite.x,
          this.playerSprite.y - 10,
          4,
          batchBurnoutWasInkSeal ? 0x1f6e78 : 0x3a2e25,
          115,
          0.44,
        );
      }
    } else if (batchCardDrawn && !batchHasNightStarted) {
      this.cardDrawGlintTimer = ArenaRenderer.CARD_DRAW_GLINT_DURATION;
      this.cardDrawAccentColor = this.resolveSafeDiegeticCardColor(batchCardDrawElement);
    }

    if (batchTrauma > 0) {
      this.addTrauma(
        batchHasBossClimax ? batchTrauma : Math.min(batchTraumaCap, batchTrauma),
      );
    }
  }

  private static readonly FORMATION_CALLOUT_META_MAJOR = {
    enemyId: -1,
    amount: 0,
    isMajor: true,
    baseAlpha: 1.0,
    lifeSec: 1.05,
    vy: -24,
    strokeColor: '#F8F4EA',
  } as const;
  private static readonly FORMATION_CALLOUT_META_MINOR = {
    enemyId: -1,
    amount: 0,
    isMajor: false,
    baseAlpha: 1.0,
    lifeSec: 1.05,
    vy: -24,
    strokeColor: '#F8F4EA',
  } as const;
  private static readonly STREAM_RIPPLE_ROWS: readonly number[] = [0.28, 0.52, 0.74];
  private static readonly BAMBOO_CULMS: ReadonlyArray<{
    readonly dx: number;
    readonly dy: number;
    readonly r: number;
    readonly nodeR: number;
    readonly fill: number;
  }> = [
    { dx: -9.5, dy: -8.5, r: 7.4, nodeR: 4.1, fill: 0x1b3b34 },
    { dx: 10.0, dy: -6.5, r: 6.6, nodeR: 3.6, fill: 0x2a594e },
    { dx: -1.0, dy: 1.0, r: 7.8, nodeR: 4.4, fill: 0x2a594e },
    { dx: -10.5, dy: 8.0, r: 6.2, nodeR: 3.2, fill: 0x1b3b34 },
    { dx: 9.5, dy: 9.0, r: 7.0, nodeR: 3.8, fill: 0x1b3b34 },
  ];
  private static readonly PILLAR_BLOCK_FLASH_SEC = 0.55;
  private readonly pillarFlashTimers: number[] = [];
  private readonly seenPillarBlockIds = new Set<number>();
  private readonly activePillarBlockIds = new Set<number>();

  /** Switch live arena configuration cleanly (e.g. courtyard <-> winding_pavilion across runs/replays). */
  setArena(arena: ArenaConfig): void {
    const prev = this.arena;
    const sameLayout =
      (prev.id ?? 'courtyard') === (arena.id ?? 'courtyard') &&
      prev.width === arena.width &&
      prev.height === arena.height &&
      prev.wallInset === arena.wallInset &&
      (prev.obstacles?.length ?? 0) === (arena.obstacles?.length ?? 0) &&
      (prev.terrainZones?.length ?? 0) === (arena.terrainZones?.length ?? 0) &&
      (prev.bridges?.length ?? 0) === (arena.bridges?.length ?? 0);
    this.arena = arena;
    if (sameLayout) return;
    this.pillarFlashTimers.length = arena.obstacles?.length ?? 0;
    this.pillarFlashTimers.fill(0);
    this.seenPillarBlockIds.clear();
    this.activePillarBlockIds.clear();

    const cx = arena.width * 0.5;
    const cy = arena.height * 0.5;
    this.camAnchorX = cx;
    this.camAnchorY = cy;
    this.lastCameraTopMargin = -1;
    this.lastCameraBottomMargin = -1;

    if (typeof this.voidBg.setPosition === 'function') {
      this.voidBg.setPosition(cx, cy);
    }
    if (typeof this.voidBg.setSize === 'function') {
      this.voidBg.setSize(arena.width + 640, arena.height + 640);
    }
    if (typeof this.floorTile.setPosition === 'function') {
      this.floorTile.setPosition(cx, cy);
    }
    if (typeof this.floorTile.setSize === 'function') {
      this.floorTile.setSize(arena.width, arena.height);
    }
    if (typeof this.arenaVignette.setPosition === 'function') {
      this.arenaVignette.setPosition(cx, cy);
    }
    if (typeof this.arenaVignette.setDisplaySize === 'function') {
      this.arenaVignette.setDisplaySize(arena.width, arena.height);
    }

    this.courtyardBakedImage?.destroy();
    this.courtyardBakedImage = null;
    for (let i = 0; i < this.cornerLanterns.length; i++) {
      this.cornerLanterns[i]!.glow.destroy();
    }
    this.cornerLanterns.length = 0;

    if (typeof this.courtyardGraphics.setVisible === 'function') {
      this.courtyardGraphics.setVisible(true);
    }
    this.drawCourtyardArchitecture();
    this.createCornerLanterns();
    if (this.graphicsQuality !== 'high') {
      for (let i = 0; i < this.cornerLanterns.length; i++) {
        const l = this.cornerLanterns[i]!;
        l.glow.setScale(l.baseScale).setAlpha(0.34);
      }
    }
    this.bakeCourtyardArchitectureIfSupported();
    this.syncCameraBounds();
  }

  /** Synchronize all visual layers, spell VFX, camera, corner HUD, and optional interim hand HUD. */
  render(
    snapshot: CombatSnapshot,
    deltaSec: number,
    selectedCardIndices: readonly number[] = [],
    castPreview: ScoreBreakdown | null = null,
  ): void {
    if (
      snapshot.arena &&
      ((snapshot.arena.id ?? 'courtyard') !== (this.arena.id ?? 'courtyard') ||
        snapshot.arena.width !== this.arena.width ||
        snapshot.arena.height !== this.arena.height)
    ) {
      this.setArena(snapshot.arena);
    }
    const dt = Number.isFinite(deltaSec) ? clamp(deltaSec, 0, 0.1) : 0;
    this.renderTime += dt;
    this.lastSwarmEnemyCount = snapshot.enemies.length;

    if (snapshot.phase !== 'combat') {
      if (this.bossVictoryClimaxTimer > 0 || this.bossVictoryClimaxKind !== null) {
        this.bossVictoryClimaxTimer = 0;
        this.bossVictoryClimaxKind = null;
      }
      this.lastInkSeaInset = 0;
    } else if (
      snapshot.boss &&
      snapshot.boss.bossId === 'ink_sea_lord' &&
      snapshot.boss.hp > 0
    ) {
      const liveInset = snapshot.boss.inkSeaInset ?? 0;
      if (Number.isFinite(liveInset) && liveInset > 0) {
        this.lastInkSeaInset = liveInset;
      }
    } else if (snapshot.night !== 20 && this.bossVictoryClimaxKind !== 'ink_sea_lord') {
      this.lastInkSeaInset = 0;
    }

    const activeBoss = snapshot.phase === 'combat' ? snapshot.boss : null;
    const bossAlive = activeBoss !== null && activeBoss.hp > 0;
    this.bossHudActive = bossAlive;
    this.bossPhaseBannerActiveNow =
      (bossAlive && activeBoss.phaseTransitionTimer > 0) ||
      (snapshot.phase === 'combat' &&
        this.bossVictoryClimaxKind !== null &&
        this.bossVictoryClimaxTimer > 0);

    const lowHpFeel = resolveLowHpFeelInto(
      snapshot.player.hp,
      snapshot.player.maxHp,
      snapshot.phase,
      this.lowHpFeelScratch,
    );
    let nearbyPlayerEnemies = 0;
    const playerX = snapshot.player.x;
    const playerY = snapshot.player.y;
    const snapEnemies = snapshot.enemies;
    for (let i = 0; i < snapEnemies.length; i++) {
      const e = snapEnemies[i];
      if (e.isBoss || e.hp <= 0) continue;
      const pdx = e.x - playerX;
      const pdy = e.y - playerY;
      if (pdx * pdx + pdy * pdy <= 19600) {
        nearbyPlayerEnemies += 1;
      }
    }
    this.nearbyPlayerEnemyCount = nearbyPlayerEnemies;
    this.syncPlayer(snapshot.player, dt, lowHpFeel);
    this.updateBulletGraze(snapshot.projectiles, snapshot.player, snapshot.phase, dt);
    this.updatePillarBlockFlashes(snapshot.shockwaves, dt);
    this.drawGroundLayers(
      snapshot.hazards,
      snapshot.enemies,
      snapshot.boss,
      snapshot.phase === 'combat' ? snapshot.night1Lantern : null,
      snapshot.player,
      snapshot.phase === 'combat' ? snapshot.inkWellspring : null,
      snapshot.night,
      snapshot.phase === 'combat' ? (snapshot.midgameDualLanterns ?? null) : null,
      snapshot.nightTimeRemaining,
      snapshot.phase,
    );
    this.drawFormationArray(
      snapshot.phase === 'combat' ? snapshot.formationNodes : undefined,
      snapshot.phase === 'combat' ? (snapshot.formationEnemyCount ?? 0) : 0,
      snapshot.phase === 'combat' ? snapshot.formationDetonations : undefined,
      snapshot.player,
    );
    this.syncEnemies(
      snapshot.enemies,
      snapshot.player,
      snapshot.boss,
      dt,
      snapshot.night,
    );
    this.syncDrops(snapshot.drops);
    this.syncOrbitals(snapshot.orbitals);
    this.syncProjectiles(snapshot.projectiles);
    this.drawDiegeticPlayerHud(snapshot.player);
    this.drawDynamicFx(
      snapshot.slashes,
      snapshot.shockwaves,
      snapshot.spellEffects,
      snapshot.orbitals,
      snapshot.projectiles,
      snapshot.drops,
      snapshot.player,
      snapshot.night,
      lowHpFeel,
      snapshot.phase,
    );
    this.updateLowHpVeil(lowHpFeel);
    this.updateEndgamePressureOverlay(snapshot);
    this.updateEndgameClimaxOverlay(snapshot.phase === 'combat');
    this.updateCornerLanterns();
    this.updateVfxPools(dt);
    let activeBossEntity: EnemyEntity | null = null;
    if (this.bossHudActive && activeBoss) {
      for (let i = 0; i < snapshot.enemies.length; i++) {
        const e = snapshot.enemies[i];
        if (e.id === activeBoss.enemyId && e.hp > 0) {
          activeBossEntity = e;
          break;
        }
      }
      if (!activeBossEntity) {
        for (let i = 0; i < snapshot.enemies.length; i++) {
          const e = snapshot.enemies[i];
          if (e.isBoss && e.hp > 0) {
            activeBossEntity = e;
            break;
          }
        }
      }
    }
    this.syncCameraBounds();
    this.updateCamera(
      snapshot.player,
      dt,
      activeBossEntity,
      snapshot.wicks.length > 0,
    );
    // Update top-center Boss HUD, Boss Phase Banner, Night Opening Banner & Boss compass/pointer BEFORE world label sync
    // so frame-1 banner & pointer visibility/positions are exact for callout & world-label HUD clearance
    this.updateBossHud(activeBoss, snapshot.wicks.length > 0, dt);
    this.updateBossPhaseBanner(
      activeBoss,
      snapshot.wicks.length > 0,
      snapshot.phase === 'combat',
    );
    this.updateNightBanner(snapshot);
    this.updateBossOffscreenIndicator(activeBoss, snapshot.enemies, snapshot.wicks.length > 0);
    this.updateBossPointer(activeBoss, activeBossEntity, snapshot.wicks.length > 0);
    this.syncFormationCountLabel();
    this.syncNight1LanternLabel(snapshot);
    this.syncInkWellspringLabel(snapshot);
    this.syncMidgameDualLanternLabels(snapshot);
    this.syncBossExposeLabel(activeBoss, snapshot.enemies, snapshot.wicks.length > 0);
    this.syncBossSealZoneLabel(activeBoss, snapshot.wicks.length > 0);
    if (this.cornerHudVisible) {
      this.updateHud(snapshot, dt);
    }
    if (this.wickHudVisible) {
      this.updateWickBarHud(snapshot.wicks, dt);
    }
    if (this.handHudVisible) {
      this.updateHandHud(snapshot, selectedCardIndices, castPreview);
    }
    this.updateOverlayBanner(snapshot);
  }

  destroy(): void {
    this.voidBg.destroy();
    this.floorTile.destroy();
    this.courtyardBakedImage?.destroy();
    this.courtyardBakedImage = null;
    this.courtyardGraphics.destroy();
    this.arenaVignette.destroy();
    this.hazardGraphics.destroy();
    this.formationGraphics.destroy();
    this.formationCountLabel.destroy();
    this.diegeticGraphics.destroy();
    this.hpBarGraphics.destroy();
    this.fxGraphics.destroy();
    this.playerSprite.destroy();
    this.playerLanternGlow.destroy();
    this.bossBodySprite.destroy();
    this.bossBrushSprite.destroy();
    this.bossTabletSprite.destroy();
    this.bossPavilionGraphics.destroy();
    this.bossInkSeaGraphics.destroy();
    this.bossOffscreenGraphics.destroy();
    this.bossPointerGraphics.destroy();
    this.bossPointerLabel.destroy();
    this.bossPhaseBannerGraphics.destroy();
    this.bossPhaseBannerTitleText.destroy();
    this.bossPhaseBannerSubText.destroy();
    this.bossHudContainer.destroy(true);
    this.nightBannerContainer.destroy(true);
    this.castCalloutText.destroy();
    this.night1LanternLabel.destroy();
    this.inkWellspringLabel.destroy();
    this.dualLanternBreakerLabel.destroy();
    this.dualLanternClearerLabel.destroy();
    this.dualLanternOffscreenGraphics.destroy();
    this.bossExposeLabel.destroy();
    this.bossSealZoneLabel.destroy();
    this.viewportVignette.destroy();
    this.endgamePressureGraphics.destroy();
    this.lowHpVeilGraphics.destroy();
    this.endgameClimaxGraphics.destroy();
    this.hudBgGraphics.destroy();
    this.hudDynamicGraphics.destroy();
    this.hpTitleText.destroy();
    this.hpValueText.destroy();
    this.dashTitleText.destroy();
    this.nightTitleText.destroy();
    this.timerText.destroy();
    this.hudInkIcon.destroy();
    this.inkLabelText.destroy();
    this.inkValueText.destroy();
    this.killLabelText.destroy();
    this.killValueText.destroy();
    this.legendText.destroy();
    this.handPreviewBg.destroy();
    this.handPreviewText.destroy();
    this.handMetaGraphics.destroy();
    this.handDeckText.destroy();
    for (const slot of this.handSlots) slot.container.destroy(true);
    this.wickBarContainer.destroy(true);
    this.replayBadgeContainer.destroy(true);
    this.overlayContainer.destroy(true);

    for (const l of this.cornerLanterns) l.glow.destroy();
    for (const s of this.enemySprites.values()) s.destroy();
    for (const s of this.enemyPool) s.destroy();
    for (const l of this.eliteLabelSprites.values()) l.destroy();
    for (const l of this.eliteLabelPool) l.destroy();
    this.eliteLabelSilenced.clear();
    for (const o of this.orbitalSprites.values()) o.destroy();
    for (const o of this.orbitalPool) o.destroy();
    for (const p of this.projectileSprites.values()) p.destroy();
    for (const p of this.projectilePool) p.destroy();
    for (const s of this.dropSprites.values()) s.destroy();
    for (const s of this.dropPool) s.destroy();
    for (const p of this.splatPool) p.sprite.destroy();
    for (const a of this.afterimagePool) a.sprite.destroy();
    for (const f of this.floorStains) f.sprite.destroy();
    for (const t of this.floatingNumbers) t.text.destroy();
    this.pillarFlashTimers.length = 0;
    this.seenPillarBlockIds.clear();
    this.activePillarBlockIds.clear();
    this.walkerDashBurstTimer = 0;
    this.walkerDashOriginX = 0;
    this.walkerDashOriginY = 0;
    this.walkerDashAngle = 0;
    this.grazeGlintTimer = 0;
    this.grazeGlintAngle = 0;
    this.grazeGlintDashThrough = false;
    this.seenGrazedProjectileIds.clear();
    this.activeGrazedProjectileIds.clear();
    this.nightClearDawnTimer = 0;
    this.nightClearDawnX = 0;
    this.nightClearDawnY = 0;
    this.nightStartIgniteTimer = 0;
    this.nightStartIgniteIsBoss = false;
    this.umbrellaFacingById.clear();
    this.umbrellaBlockFlashTimers.clear();
    this.prevReflectCooldownByEnemyId.clear();
    this.activeReflectEnemyIds.clear();
    this.lastReflectBounceCueAt = -10;
    this.seenCounterplayShockwaveIds.clear();
    this.lastLanternCounterCueAt = -10;
    this.lastReflectSilenceCueAt = -10;
    this.cardDrawGlintTimer = 0;
    this.cardDrawAccentColor = PALETTE.lanternWarm;
    this.cardBurnoutTimer = 0;
    this.cardBurnoutElemColor = PALETTE.lanternWarm;
    this.cardBurnoutWasInkSeal = false;
    this.inkAbsorbGlowTimer = 0;
    this.inkAbsorbStreak = 0;
    this.inkAbsorbStreakResetTimer = 0;
    this.handReadyCueCooldown = 0;
    this.seenFirstEncounterCueMask = 0;
    this.shownBurnoutCueThisNight = false;
    this.shownFirstFusionCueThisRun = false;
    this.bossHudActive = false;
    this.bossPhaseBannerActiveNow = false;
    this.dualLabelSlots[0].active = false;
    this.dualLabelSlots[0].label = null;
    this.dualLabelSlots[1].active = false;
    this.dualLabelSlots[1].label = null;
    this.formationBadgePending = false;
    this.formationBadgeRawX = 0;
    this.formationBadgeRawY = 0;
    this.endgamePressureVisible = false;
    this.lastEndgameViewW = -1;
    this.lastEndgameViewH = -1;
    this.lastEndgameInkQ = -1;
    this.lastEndgameCrimsonQ = -1;
    this.lastEndgameFinalStretch = -1;
    this.lastEndgameUrgQ = -1;
    this.lastInkSeaInset = 0;
    this.lastCameraTopMargin = -1;
    this.lastCameraBottomMargin = -1;
    this.paperJudgeHitRimAlpha = 0;
    this.paperJudgeHitRimHeavy = false;
    this.lastSwarmEnemyCount = 0;
    this.nearbyPlayerEnemyCount = 0;
  }

  // --- Static Courtyard & Lantern Setup ---

  private drawCourtyardArchitecture(): void {
    const g = this.courtyardGraphics;
    const { width, height, wallInset } = this.arena;
    g.clear();

    // Ultra-subtle handmade Xuan-paper fold creases (1 vertical + 1 horizontal, barely-there relief)
    const vCreases = [0.51];
    const hCreases = [0.49];
    const foldPad = wallInset + 22;

    for (let i = 0; i < vCreases.length; i++) {
      const x = Math.round(width * vCreases[i]);
      g.lineStyle(1.1, 0x6b5c49, 0.025);
      g.lineBetween(x, foldPad, x, height - foldPad);
      g.lineStyle(1, 0xfdf9ee, 0.065);
      g.lineBetween(x + 1.5, foldPad, x + 1.5, height - foldPad);
    }

    for (let i = 0; i < hCreases.length; i++) {
      const y = Math.round(height * hCreases[i]);
      g.lineStyle(1.1, 0x6b5c49, 0.025);
      g.lineBetween(foldPad, y, width - foldPad, y);
      g.lineStyle(1, 0xfdf9ee, 0.065);
      g.lineBetween(foldPad, y + 1.5, width - foldPad, y + 1.5);
    }

    // Center calligraphy compass mark
    const cx = width * 0.5;
    const cy = height * 0.5;
    g.lineStyle(2, PALETTE.inkBlack, 0.13);
    this.strokeRingFast(g, cx, cy, 132, CIRCLE_LUT_24);
    g.lineStyle(1.1, PALETTE.inkBlack, 0.09);
    this.strokeRingFast(g, cx, cy, 148, CIRCLE_LUT_24);
    this.strokeRingFast(g, cx, cy, 38, CIRCLE_LUT_16);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r0 = i % 2 === 0 ? 118 : 126;
      const r1 = i % 2 === 0 ? 158 : 144;
      g.lineBetween(
        cx + Math.cos(a) * r0,
        cy + Math.sin(a) * r0,
        cx + Math.cos(a) * r1,
        cy + Math.sin(a) * r1,
      );
    }

    // Optional terrain channels (Winding Pavilion 「曲水浅滩」 & Bamboo Grove 「霜径」 — zero earcut, baked once!)
    const terrainZones = this.arena.terrainZones;
    if (terrainZones && terrainZones.length > 0) {
      for (let i = 0; i < terrainZones.length; i++) {
        const z = terrainZones[i]!;
        if (z.kind === 'shallow_ink') {
          // Soft watercolor wet-ink bank bleed
          g.fillStyle(0x243d45, 0.13);
          g.fillRect(z.x - 6, z.y - 6, z.width + 12, z.height + 12);
          // Translucent pale-teal ink water fill
          g.fillStyle(0x2b505a, 0.25);
          g.fillRect(z.x, z.y, z.width, z.height);
          // Deeper center current ribbon
          g.fillStyle(0x1b3740, 0.18);
          g.fillRect(z.x + 8, z.y + z.height * 0.26, z.width - 16, z.height * 0.48);
          // Inner Xuan-paper water gleam line
          g.lineStyle(1.4, 0xdce8e6, 0.34);
          g.strokeRect(z.x + 4, z.y + 4, z.width - 8, z.height - 8);
          // Carved ink-stone canal embankment curb
          g.lineStyle(2.4, PALETTE.inkBlack, 0.58);
          g.strokeRect(z.x, z.y, z.width, z.height);
          // Subtle submerged ink-wash bank hash marks
          g.lineStyle(1.1, 0x172b32, 0.24);
          const stepX = 72;
          for (let sx = z.x + 32; sx < z.x + z.width - 28; sx += stepX) {
            g.lineBetween(sx, z.y + 10, sx + 22, z.y + 10);
            g.lineBetween(sx + 14, z.y + z.height - 10, sx + 38, z.y + z.height - 10);
          }
        } else if (z.kind === 'frost_glaze') {
          const isVertical = z.height > z.width;
          // Soft pale-frost bluestone wash
          g.fillStyle(0xdbe9ee, 0.74);
          g.fillRect(z.x, z.y, z.width, z.height);
          // Inner cooler core band along the lane's long axis
          const corePadX = isVertical ? Math.max(8, z.width * 0.18) : Math.min(12, z.width * 0.04);
          const corePadY = isVertical ? Math.min(12, z.height * 0.04) : Math.max(8, z.height * 0.18);
          g.fillStyle(0xc7dfe8, 0.42);
          g.fillRect(
            z.x + corePadX,
            z.y + corePadY,
            Math.max(4, z.width - corePadX * 2),
            Math.max(4, z.height - corePadY * 2),
          );
          // Subtle pale ice inner gleam + crisp pine-jade / frost-slate perimeter stroke
          if (z.width > 12 && z.height > 12) {
            g.lineStyle(1.0, 0xe8f9ff, 0.42);
            g.strokeRect(z.x + 3, z.y + 3, z.width - 6, z.height - 6);
          }
          g.lineStyle(1.8, 0x5a8d9b, 0.62);
          g.strokeRect(z.x, z.y, z.width, z.height);
          // Stone slab joints spaced every ~68px perpendicular to the lane's long axis
          g.lineStyle(1.2, 0x7eaab8, 0.34);
          const slabStep = 68;
          if (isVertical) {
            for (let sy = z.y + slabStep; sy < z.y + z.height - 20; sy += slabStep) {
              g.lineBetween(z.x + 6, sy, z.x + z.width - 6, sy);
            }
          } else {
            for (let sx = z.x + slabStep; sx < z.x + z.width - 20; sx += slabStep) {
              g.lineBetween(sx, z.y + 6, sx, z.y + z.height - 6);
            }
          }
          // 3 subtle frost-wind chevron pairs indicating speed-lane footing
          const dir = i % 2 === 0 ? 1 : -1;
          for (let c = 0; c < 3; c++) {
            const frac = 0.22 + c * 0.28;
            if (isVertical) {
              const cxLane = z.x + z.width * 0.5;
              const cyLane = z.y + z.height * frac;
              const halfW = Math.min(18, z.width * 0.2);
              const tipDy = 8 * dir;
              const yA = cyLane - 5 * dir;
              g.lineStyle(1.6, 0x52c4a8, 0.45);
              g.lineBetween(cxLane - halfW, yA, cxLane, yA + tipDy);
              g.lineBetween(cxLane + halfW, yA, cxLane, yA + tipDy);
              const yB = cyLane + 5 * dir;
              g.lineStyle(1.4, 0x3e7c8c, 0.45);
              g.lineBetween(cxLane - halfW * 0.82, yB, cxLane, yB + tipDy * 0.85);
              g.lineBetween(cxLane + halfW * 0.82, yB, cxLane, yB + tipDy * 0.85);
            } else {
              const cxLane = z.x + z.width * frac;
              const cyLane = z.y + z.height * 0.5;
              const halfH = Math.min(16, z.height * 0.2);
              const tipDx = 8 * dir;
              const xA = cxLane - 5 * dir;
              g.lineStyle(1.6, 0x52c4a8, 0.45);
              g.lineBetween(xA, cyLane - halfH, xA + tipDx, cyLane);
              g.lineBetween(xA, cyLane + halfH, xA + tipDx, cyLane);
              const xB = cxLane + 5 * dir;
              g.lineStyle(1.4, 0x3e7c8c, 0.45);
              g.lineBetween(xB, cyLane - halfH * 0.82, xB + tipDx * 0.85, cyLane);
              g.lineBetween(xB, cyLane + halfH * 0.82, xB + tipDx * 0.85, cyLane);
            }
          }
        }
      }
    }

    // Optional dry stone/cedar arch bridges spanning winding ink streams (zero earcut)
    const bridges = this.arena.bridges;
    if (bridges && bridges.length > 0) {
      for (let i = 0; i < bridges.length; i++) {
        const b = bridges[i]!;
        // Water drop shadow beneath bridge
        g.fillStyle(PALETTE.inkBlack, 0.2);
        g.fillRect(b.x - 4, b.y + 4, b.width + 8, b.height);
        // Warm dry dressed-stone bridge deck (unmistakably dry & full-speed!)
        g.fillStyle(0xd9cdb6, 0.96);
        g.fillRect(b.x, b.y, b.width, b.height);
        g.fillStyle(0xe5dbc6, 0.72);
        g.fillRect(b.x + 14, b.y + 4, b.width - 28, b.height - 8);
        // Horizontal stone-slab joints
        g.lineStyle(1.2, 0x5d5041, 0.34);
        const plankCount = 5;
        for (let pIdx = 1; pIdx < plankCount; pIdx++) {
          const py = b.y + (b.height * pIdx) / plankCount;
          g.lineBetween(b.x + 10, py, b.x + b.width - 10, py);
        }
        // Bold ink-black left & right balustrades + 4 gilded corner posts
        g.fillStyle(PALETTE.inkBlack, 0.88);
        g.fillRect(b.x, b.y, 10, b.height);
        g.fillRect(b.x + b.width - 10, b.y, 10, b.height);
        g.lineStyle(1.4, 0x6f604e, 0.65);
        g.strokeRect(b.x, b.y, b.width, b.height);

        const postSize = 14;
        const posts = [
          { px: b.x - 2, py: b.y - 2 },
          { px: b.x + b.width - postSize + 2, py: b.y - 2 },
          { px: b.x - 2, py: b.y + b.height - postSize + 2 },
          { px: b.x + b.width - postSize + 2, py: b.y + b.height - postSize + 2 },
        ];
        for (let pi = 0; pi < posts.length; pi++) {
          const pt = posts[pi]!;
          g.fillStyle(PALETTE.inkBlack, 0.94);
          g.fillRect(pt.px, pt.py, postSize, postSize);
          g.fillStyle(PALETTE.lanternWarm, 0.9);
          g.fillRect(pt.px + 4, pt.py + 4, postSize - 8, postSize - 8);
        }
      }
    }

    // Optional solid cover obstacles (Winding Pavilion stone lantern pillars & Bamboo Grove 5-culm bamboo clusters)
    const obstacles = this.arena.obstacles;
    if (obstacles && obstacles.length > 0) {
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i]!;
        if (obs.kind === 'stone_pillar') {
          // Grounded offset ink-wash contact shadow
          g.fillStyle(PALETTE.nightInk, 0.25);
          this.fillDiscFast(g, obs.x + 6, obs.y + 8, obs.radius + 5, CIRCLE_LUT_12);
          // Outer stepped octagonal stone plinth (matches collision radius exactly!)
          g.fillStyle(0x3a342e, 0.96);
          this.fillDiscFast(g, obs.x, obs.y, obs.radius, CIRCLE_LUT_8);
          g.lineStyle(3.2, PALETTE.inkBlack, 0.95);
          this.strokeRingFast(g, obs.x, obs.y, obs.radius, CIRCLE_LUT_8);
          // Mid carved stone drum with pale bevel highlight
          g.fillStyle(0x595046, 0.94);
          this.fillDiscFast(g, obs.x, obs.y, obs.radius * 0.77, CIRCLE_LUT_8);
          g.lineStyle(1.4, 0x998e7c, 0.65);
          this.strokeRingFast(g, obs.x, obs.y, obs.radius * 0.77, CIRCLE_LUT_8);
          // Inner bronze lantern housing & warm amber flame core
          g.fillStyle(PALETTE.inkBlack, 0.94);
          this.fillDiscFast(g, obs.x, obs.y, obs.radius * 0.44, CIRCLE_LUT_8);
          g.fillStyle(PALETTE.lanternWarm, 0.96);
          this.fillDiscFast(g, obs.x, obs.y, obs.radius * 0.28, CIRCLE_LUT_8);
          g.fillStyle(0xfff5d8, 0.96);
          this.fillDiscFast(g, obs.x, obs.y, obs.radius * 0.14, CIRCLE_LUT_6);
        } else if (obs.kind === 'bamboo_clump') {
          const r = obs.radius;
          const scale = r / 30;
          // Soft offset ground shadow
          g.fillStyle(PALETTE.inkBlack, 0.15);
          this.fillDiscFast(g, obs.x + 4, obs.y + 5, r + 4, CIRCLE_LUT_12);
          // Dark moss-slate plinth base + crisp 1:1 outer collision rim + subtle pine-jade inner rim
          g.fillStyle(0x223632, 0.9);
          this.fillDiscFast(g, obs.x, obs.y, r, CIRCLE_LUT_12);
          g.lineStyle(2.4, 0x162421, 0.9);
          this.strokeRingFast(g, obs.x, obs.y, r, CIRCLE_LUT_12);
          g.lineStyle(1.3, 0x52c4a8, 0.55);
          this.strokeRingFast(g, obs.x, obs.y, Math.max(4, r - 3.5), CIRCLE_LUT_12);
          // 5 staggered calligraphic bamboo culms strictly inside r - 7
          const culms = ArenaRenderer.BAMBOO_CULMS;
          for (let c = 0; c < culms.length; c++) {
            const culm = culms[c]!;
            const bx = obs.x + culm.dx * scale;
            const by = obs.y + culm.dy * scale;
            const cr = culm.r * scale;
            const nr = culm.nodeR * scale;
            g.fillStyle(culm.fill, 0.96);
            this.fillDiscFast(g, bx, by, cr, CIRCLE_LUT_8);
            g.lineStyle(1.3, 0x111f1c, 0.85);
            this.strokeRingFast(g, bx, by, cr, CIRCLE_LUT_8);
            g.lineStyle(1.2, 0x8ac9b8, 0.78);
            this.strokeRingFast(g, bx, by, nr, CIRCLE_LUT_8);
            g.fillStyle(0x132622, 0.85);
            this.fillDiscFast(g, bx, by, nr * 0.45, CIRCLE_LUT_6);
          }
          // 8 crisp radiating Sumi-e bamboo-leaf strokes cleanly within <= r + 7px
          for (let k = 0; k < 8; k++) {
            const a = i * 0.41 + (k / 8) * Math.PI * 2 + (k % 2 === 0 ? 0.08 : -0.06);
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            const leafIn = r * (k % 2 === 0 ? 0.56 : 0.64);
            const leafOut = r + (k % 2 === 0 ? 6.5 : 4.5);
            g.lineStyle(k % 2 === 0 ? 2.5 : 2.0, k % 2 === 0 ? 0x1d3f37 : 0x3b7365, 0.88);
            g.lineBetween(
              obs.x + ca * leafIn,
              obs.y + sa * leafIn,
              obs.x + ca * leafOut,
              obs.y + sa * leafOut,
            );
            const sideA = a + (k % 2 === 0 ? 0.07 : -0.07);
            const sc = Math.cos(sideA);
            const ss = Math.sin(sideA);
            g.lineStyle(1.2, k % 2 === 0 ? 0x3b7365 : 0x1d3f37, 0.62);
            g.lineBetween(
              obs.x + sc * (leafIn + 3),
              obs.y + ss * (leafIn + 3),
              obs.x + sc * (leafOut - 3.5),
              obs.y + ss * (leafOut - 3.5),
            );
          }
        }
      }
    }

    // Deep Night-Ink margin strictly OUTSIDE wallInset (keeps playable corners crisp & readable;
    // slightly softened south outer band improves HandUI dock legibility while keeping the 6px wall bold)
    g.fillStyle(PALETTE.nightInk, 0.88);
    g.fillRect(0, 0, width, wallInset);
    g.fillRect(0, wallInset, wallInset, height - wallInset * 2);
    g.fillRect(width - wallInset, wallInset, wallInset, height - wallInset * 2);
    g.fillStyle(PALETTE.nightInk, 0.72);
    g.fillRect(0, height - wallInset, width, wallInset);

    // Bold Ink-Black brushed courtyard boundary walls
    g.lineStyle(6, PALETTE.inkBlack, 0.94);
    g.strokeRect(
      wallInset,
      wallInset,
      width - wallInset * 2,
      height - wallInset * 2,
    );

    g.lineStyle(1.6, 0x3b332c, 0.55);
    g.strokeRect(
      wallInset - 9,
      wallInset - 9,
      width - (wallInset - 9) * 2,
      height - (wallInset - 9) * 2,
    );
    g.lineStyle(1.2, 0x5c5045, 0.3);
    g.strokeRect(
      wallInset + 8,
      wallInset + 8,
      width - (wallInset + 8) * 2,
      height - (wallInset + 8) * 2,
    );

    // Corner lattice ornaments
    const cornerSize = 32;
    const corners = [
      { x: wallInset, y: wallInset, sx: 1, sy: 1 },
      { x: width - wallInset, y: wallInset, sx: -1, sy: 1 },
      { x: wallInset, y: height - wallInset, sx: 1, sy: -1 },
      { x: width - wallInset, y: height - wallInset, sx: -1, sy: -1 },
    ];
    g.lineStyle(2.4, PALETTE.inkBlack, 0.78);
    for (const c of corners) {
      g.strokeRect(
        c.sx > 0 ? c.x + 8 : c.x - 8 - cornerSize,
        c.sy > 0 ? c.y + 8 : c.y - 8 - cornerSize,
        cornerSize,
        cornerSize,
      );
    }
  }

  private createCornerLanterns(): void {
    const { width, height, wallInset } = this.arena;
    const inset = wallInset + 22;
    const positions = [
      { x: inset, y: inset, scale: 1.6 },
      { x: width - inset, y: inset, scale: 1.6 },
      { x: inset, y: height - inset, scale: 1.6 },
      { x: width - inset, y: height - inset, scale: 1.6 },
      { x: width * 0.5, y: inset - 14, scale: 1.4 },
      { x: width * 0.5, y: height - inset + 14, scale: 1.4 },
      { x: inset - 14, y: height * 0.5, scale: 1.4 },
      { x: width - inset + 14, y: height * 0.5, scale: 1.4 },
    ];

    const g = this.courtyardGraphics;
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i];
      g.fillStyle(PALETTE.inkBlack, 0.92);
      this.fillDiscFast(g, pos.x, pos.y, 11, CIRCLE_LUT_8);
      g.fillStyle(PALETTE.lanternWarm, 0.95);
      this.fillDiscFast(g, pos.x, pos.y, 7.6, CIRCLE_LUT_8);
      g.fillStyle(0xfff6dd, 0.96);
      this.fillDiscFast(g, pos.x, pos.y, 4, CIRCLE_LUT_6);

      const glow = this.scene.add
        .image(pos.x, pos.y, TEXTURE_KEYS.LANTERN_GLOW)
        .setDepth(5)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setScale(pos.scale)
        .setAlpha(0.36);

      this.cornerLanterns.push({
        x: pos.x,
        y: pos.y,
        glow,
        phase: i * 1.37,
        baseScale: pos.scale,
      });
    }

    // Add gentle flickering warm amber crown glows atop carved stone lantern pillars
    const obstacles = this.arena.obstacles;
    if (obstacles && obstacles.length > 0) {
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i]!;
        if (obs.kind !== 'stone_pillar') continue;
        const glow = this.scene.add
          .image(obs.x, obs.y, TEXTURE_KEYS.LANTERN_GLOW)
          .setDepth(5)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setScale(1.55)
          .setAlpha(0.34);
        this.cornerLanterns.push({
          x: obs.x,
          y: obs.y,
          glow,
          phase: (positions.length + i) * 1.13,
          baseScale: 1.55,
        });
      }
    }
  }

  /**
   * Bakes the 100% static courtyard architecture & perimeter lantern bases into a single cached
   * GPU texture when Phaser's `generateTexture` is available, dropping per-frame Graphics replay
   * from ~1,552 commands to 0 while falling back seamlessly on headless unit-test stubs.
   */
  private bakeCourtyardArchitectureIfSupported(): void {
    const g = this.courtyardGraphics;
    const { width, height, wallInset } = this.arena;
    const w = Math.round(width);
    const h = Math.round(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return;
    }
    if (
      typeof g.generateTexture !== 'function' ||
      !this.scene.textures ||
      typeof this.scene.textures.exists !== 'function' ||
      typeof this.scene.add?.image !== 'function'
    ) {
      return;
    }
    const mapKey = this.arena.id ?? 'courtyard';
    const key =
      mapKey === 'courtyard'
        ? `courtyard_arch_${w}x${h}_${Math.round(wallInset)}`
        : `courtyard_arch_${mapKey}_${w}x${h}_${Math.round(wallInset)}`;
    if (!this.scene.textures.exists(key)) {
      g.generateTexture(key, w, h);
    }
    this.courtyardBakedImage = this.scene.add
      .image(0, 0, key)
      .setOrigin(0, 0)
      .setDepth(2);
    g.clear().setVisible(false);
  }

  // --- VFX Pools ---

  private initFloorStainPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.INK_STAIN)
        .setDepth(3)
        .setVisible(false);
      this.floorStains.push({
        sprite,
        active: false,
        life: 0,
        maxLife: 1,
        startScale: 0.42,
        endScale: 1.15,
        baseAlpha: 0.42,
      });
    }
  }

  private initAfterimagePool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.PLAYER_LANTERN)
        .setOrigin(0.5, 0.5)
        .setDepth(8)
        .setTintFill(PALETTE.inkBlack)
        .setVisible(false);
      this.afterimagePool.push({
        sprite,
        active: false,
        life: 0,
        maxLife: 0.24,
        startAlpha: this.currentWalkerStyle.afterimageAlpha,
      });
    }
  }

  private initSplatPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.scene.add
        .image(0, 0, TEXTURE_KEYS.INK_SPLAT)
        .setDepth(16)
        .setVisible(false);
      this.splatPool.push({
        sprite,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        drag: 5,
        life: 0,
        maxLife: 0.4,
        startScale: 0.5,
        endScale: 0.1,
        startAlpha: 0.9,
      });
    }
  }

  private initFloatingNumberPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const text = this.scene.add
        .text(0, 0, '', {
          fontFamily: FONT_MONO,
          fontSize: '17px',
          fontStyle: 'bold',
          color: PALETTE_HEX.inkBlack,
          stroke: '#F8F4EA',
          strokeThickness: 3,
          resolution: 1,
        })
        .setOrigin(0.5)
        .setDepth(18)
        .setVisible(false);
      this.floatingNumbers.push({
        text,
        active: false,
        enemyId: -1,
        accumulatedAmount: 0,
        mergeAge: 0,
        chainAge: 0,
        popTimer: 0,
        isMajor: false,
        baseAlpha: 1,
        x: 0,
        y: 0,
        vx: 0,
        vy: -45,
        life: 0,
        maxLife: 0.6,
        baseScale: 1,
        isCrit: false,
        lastText: '',
        lastColor: PALETTE_HEX.inkBlack,
        lastStroke: '#F8F4EA',
        lastStrokeThickness: 3,
        textFlushCooldown: 0,
        textDirty: false,
      });
    }
  }

  private initImpactSparkPool(count: number): void {
    for (let i = 0; i < count; i++) {
      this.impactSparks.push({
        active: false,
        kind: 'hit',
        x: 0,
        y: 0,
        angle: 0,
        life: 0,
        maxLife: 0.14,
        startRadius: 8,
        endRadius: 24,
        color: PALETTE.inkBlack,
        isHeavy: false,
      });
    }
  }

  private initCastBurstPool(count: number): void {
    for (let i = 0; i < count; i++) {
      this.castBursts.push({
        active: false,
        kind: 'ember',
        x: 0,
        y: 0,
        life: 0,
        maxLife: 0.48,
        maxRadius: 124,
        primaryColor: PALETTE.lanternWarm,
        secondaryColor: EMBER_CINNABAR_FILL,
        highlightColor: 0xfff3d6,
        handTier: 2,
        synergyLevel: 0,
        keystone: null,
        seedAngle: 0,
      });
    }
  }

  private spawnCastArchetypeBurst(
    x: number,
    y: number,
    spec: CastBurstVisualSpec,
  ): void {
    if (this.castBursts.length === 0) return;
    let slot: CastArchetypeBurst | null = null;
    for (let i = 0; i < this.castBursts.length; i++) {
      const idx = (this.castBurstCursor + i) % this.castBursts.length;
      const candidate = this.castBursts[idx];
      if (!candidate.active) {
        slot = candidate;
        this.castBurstCursor = (idx + 1) % this.castBursts.length;
        break;
      }
    }
    if (!slot) {
      slot = this.castBursts[this.castBurstCursor];
      this.castBurstCursor = (this.castBurstCursor + 1) % this.castBursts.length;
    }
    if (!slot.active) {
      slot.active = true;
      this.activeCastBurstCount += 1;
    }
    slot.kind = spec.kind;
    slot.x = x;
    slot.y = y;
    slot.life = spec.duration;
    slot.maxLife = spec.duration;
    slot.maxRadius = spec.maxRadius;
    slot.primaryColor = spec.primaryColor;
    slot.secondaryColor = spec.secondaryColor;
    slot.highlightColor = spec.highlightColor;
    slot.handTier = spec.handTier;
    slot.synergyLevel = spec.synergyLevel;
    slot.keystone = spec.keystone;
    slot.seedAngle = (this.renderTime * 1.7 + this.castBurstCursor * 0.9) % (Math.PI * 2);
  }

  private spawnImpactSpark(
    kind: ImpactSpark['kind'],
    x: number,
    y: number,
    angle: number,
    color: number,
    isHeavy: boolean,
  ): void {
    if (this.impactSparks.length === 0) return;
    if (
      this.graphicsQuality === 'low' &&
      !isHeavy &&
      (kind === 'hit' || kind === 'spell')
    ) {
      return;
    }
    let slot: ImpactSpark | null = null;
    for (let i = 0; i < this.impactSparks.length; i++) {
      const idx = (this.impactSparkCursor + i) % this.impactSparks.length;
      const candidate = this.impactSparks[idx];
      if (!candidate.active) {
        slot = candidate;
        this.impactSparkCursor = (idx + 1) % this.impactSparks.length;
        break;
      }
    }
    if (!slot) {
      if (!isHeavy && kind !== 'crit' && kind !== 'heal') return;
      slot = this.impactSparks[this.impactSparkCursor];
      this.impactSparkCursor = (this.impactSparkCursor + 1) % this.impactSparks.length;
    }

    if (!slot.active) {
      slot.active = true;
      this.activeImpactSparkCount += 1;
    }
    slot.kind = kind;
    slot.x = x;
    slot.y = y;
    slot.angle = angle;
    slot.color = color;
    slot.isHeavy = isHeavy;

    switch (kind) {
      case 'crit':
        slot.maxLife = 0.22;
        slot.startRadius = 11;
        slot.endRadius = 46;
        break;
      case 'spell':
        slot.maxLife = 0.16;
        slot.startRadius = 10;
        slot.endRadius = 34;
        break;
      case 'kill':
        slot.maxLife = isHeavy ? 0.28 : 0.22;
        slot.startRadius = isHeavy ? 14 : 10;
        slot.endRadius = isHeavy ? 72 : 44;
        break;
      case 'heal':
        slot.maxLife = 0.32;
        slot.startRadius = 16;
        slot.endRadius = 42;
        break;
      default:
        slot.maxLife = 0.13;
        slot.startRadius = 7;
        slot.endRadius = 25;
        break;
    }
    slot.life = slot.maxLife;
  }

  private spawnFloorStain(x: number, y: number, scaleMult: number): void {
    if (this.graphicsQuality === 'low' || this.floorStains.length === 0) return;
    const stainLimit =
      this.graphicsQuality === 'medium' || this.lastSwarmEnemyCount >= 60
        ? Math.min(18, this.floorStains.length)
        : this.floorStains.length;
    const slotIdx = this.floorStainCursor % stainLimit;
    const slot = this.floorStains[slotIdx];
    this.floorStainCursor = (slotIdx + 1) % stainLimit;
    if (!slot.active) {
      slot.active = true;
      this.activeFloorStainCount += 1;
    }
    slot.maxLife = 6.5;
    slot.life = slot.maxLife;
    slot.startScale = 0.48 * scaleMult;
    slot.endScale = this.vfxRng.nextFloat(1.22, 1.45) * scaleMult;
    // Soft soaked-ink alpha so death stains never resemble glossy collectible ink drops
    slot.baseAlpha = 0.23;
    slot.sprite
      .setPosition(x, y)
      .setRotation(this.vfxRng.nextFloat(0, Math.PI * 2))
      .setScale(slot.startScale)
      .setAlpha(slot.baseAlpha)
      .setVisible(true);
  }

  /** Fling rich jet-ink & lantern-gold droplets along the full ~110px 120° brush_edge swing arc. */
  private spawnSwingArcDroplets(
    x: number,
    y: number,
    targetX: number,
    targetY: number,
  ): void {
    if (this.graphicsQuality === 'low') return;
    const aim = Math.atan2(targetY - y, targetX - x);
    const count = this.graphicsQuality === 'medium' ? 5 : 10;
    let spawned = 0;
    for (let i = 0; i < this.splatPool.length && spawned < count; i++) {
      const p = this.splatPool[i];
      if (p.active) continue;

      const u = count > 1 ? spawned / (count - 1) - 0.5 : 0; // -0.5..0.5
      const a = aim + u * 2.05 + this.vfxRng.nextFloat(-0.12, 0.12);
      const radius = this.vfxRng.nextFloat(90, 126);
      const tangent = a + Math.PI * 0.5;
      const outSpeed = this.vfxRng.nextFloat(80, 175);

      p.active = true;
      this.activeSplatCount += 1;
      p.x = x + Math.cos(a) * radius;
      p.y = y + Math.sin(a) * radius;
      p.vx = Math.cos(a) * outSpeed + Math.cos(tangent) * 68;
      p.vy = Math.sin(a) * outSpeed + Math.sin(tangent) * 68;
      p.drag = this.vfxRng.nextFloat(4.8, 7.2);
      p.maxLife = this.vfxRng.nextFloat(0.24, 0.38);
      p.life = p.maxLife;
      p.startScale = this.vfxRng.nextFloat(0.26, 0.52);
      p.endScale = p.startScale * 0.16;
      p.startAlpha = 0.94;

      p.sprite
        .setPosition(p.x, p.y)
        .setRotation(a)
        .setTint(spawned % 3 === 0 ? PALETTE.lanternWarm : PALETTE.inkBlack)
        .setScale(p.startScale)
        .setAlpha(p.startAlpha)
        .setVisible(true);
      spawned += 1;
    }
  }

  private spawnAfterimage(
    x: number,
    y: number,
    rotation: number,
    tintOverride?: number,
    alphaOverride?: number,
  ): void {
    if (this.graphicsQuality === 'low') return;
    if (this.graphicsQuality === 'medium' && this.activeAfterimageCount >= 1) return;
    const style = this.currentWalkerStyle;
    const texKey = style.textureKey;
    const canUseTex =
      !this.scene.textures?.exists || this.scene.textures.exists(texKey);
    for (let i = 0; i < this.afterimagePool.length; i++) {
      const slot = this.afterimagePool[i];
      if (!slot.active) {
        slot.active = true;
        this.activeAfterimageCount += 1;
        slot.maxLife = 0.24;
        slot.life = slot.maxLife;
        if (
          canUseTex &&
          typeof slot.sprite.setTexture === 'function' &&
          slot.sprite.texture?.key !== texKey
        ) {
          slot.sprite.setTexture(texKey);
        }
        const startAlpha = alphaOverride ?? style.afterimageAlpha;
        slot.startAlpha = startAlpha;
        slot.sprite
          .setPosition(x, y)
          .setRotation(rotation)
          .setTintFill(tintOverride ?? style.afterimageTint)
          .setAlpha(startAlpha)
          .setScale(0.98)
          .setVisible(true);
        return;
      }
    }
  }

  /**
   * Directional sumi-e ink splatter flung predominantly along the hit vector (70% forward cone,
   * 30% tight splash) so weapon & spell impacts carry crisp physical weight.
   */
  private spawnDirectionalInkBurst(
    x: number,
    y: number,
    impactAngle: number,
    count: number,
    tint: number,
    maxSpeed: number,
    scaleMult: number,
  ): void {
    const effectiveCount = this.scaleParticleCount(count);
    if (effectiveCount <= 0) return;
    let spawned = 0;
    for (let i = 0; i < this.splatPool.length && spawned < effectiveCount; i++) {
      const p = this.splatPool[i];
      if (p.active) continue;

      const directional = spawned * 10 < effectiveCount * 7;
      const angle = directional
        ? impactAngle + this.vfxRng.nextFloat(-0.68, 0.68)
        : this.vfxRng.nextFloat(0, Math.PI * 2);
      const speed = directional
        ? this.vfxRng.nextFloat(maxSpeed * 0.52, maxSpeed * 1.12)
        : this.vfxRng.nextFloat(maxSpeed * 0.24, maxSpeed * 0.72);
      const spawnDist = this.vfxRng.nextFloat(1, 7);

      p.active = true;
      this.activeSplatCount += 1;
      p.x = x + Math.cos(angle) * spawnDist;
      p.y = y + Math.sin(angle) * spawnDist;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.drag = directional
        ? this.vfxRng.nextFloat(5.2, 8.0)
        : this.vfxRng.nextFloat(4.5, 7.2);
      p.maxLife = this.vfxRng.nextFloat(0.22, 0.42);
      p.life = p.maxLife;
      p.startScale = this.vfxRng.nextFloat(0.3, 0.64) * scaleMult;
      p.endScale = p.startScale * 0.18;
      p.startAlpha = 0.94;

      p.sprite
        .setPosition(p.x, p.y)
        .setRotation(angle)
        .setTint(tint)
        .setScale(p.startScale)
        .setAlpha(p.startAlpha)
        .setVisible(true);
      spawned += 1;
    }
  }

  private spawnInkBurst(
    x: number,
    y: number,
    count: number,
    tint: number,
    maxSpeed: number,
    scaleMult: number,
    spawnRingRadius = 0,
  ): void {
    const effectiveCount = this.scaleParticleCount(count);
    if (effectiveCount <= 0) return;
    let spawned = 0;
    for (let i = 0; i < this.splatPool.length && spawned < effectiveCount; i++) {
      const p = this.splatPool[i];
      if (p.active) continue;

      const angle = this.vfxRng.nextFloat(0, Math.PI * 2);
      const speed = this.vfxRng.nextFloat(maxSpeed * 0.28, maxSpeed);
      const spawnDist =
        spawnRingRadius > 0
          ? spawnRingRadius + this.vfxRng.nextFloat(0, 5)
          : this.vfxRng.nextFloat(0, 6);
      p.active = true;
      this.activeSplatCount += 1;
      p.x = x + Math.cos(angle) * spawnDist;
      p.y = y + Math.sin(angle) * spawnDist;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.drag = this.vfxRng.nextFloat(4.5, 7.5);
      p.maxLife = this.vfxRng.nextFloat(0.24, 0.46);
      p.life = p.maxLife;
      p.startScale = this.vfxRng.nextFloat(0.28, 0.6) * scaleMult;
      p.endScale = p.startScale * 0.2;
      p.startAlpha = 0.92;

      p.sprite
        .setPosition(p.x, p.y)
        .setRotation(this.vfxRng.nextFloat(0, Math.PI * 2))
        .setTint(tint)
        .setScale(p.startScale)
        .setAlpha(p.startAlpha)
        .setVisible(true);
      spawned += 1;
    }
  }

  /**
   * Same-target 0.35s damage number merging (capped at 1.6s chain rollover) & burn DoT decluttering:
   * - Crits & direct spell bursts (isMajor) always pop out prominently on their own
   * - Burn DoTs of any magnitude never become isMajor; tiny hits (!crit && !isDirectSpell && amount <= 4)
   *   silently merge into an active target popup, or wait until accumulated >= 5 before showing one
   *   soft warm scorched-orange (#D96B27) popup
   * - Sustained burn DoTs (>= 5) merge into active popups or spawn softly subdued (alpha 0.72, 0.80x)
   * - Non-crit weapon hits merge into any active non-major popup for the same enemy within 0.35s
   *   (and chainAge <= 1.6s) with bounded upward drift and a gentle scale bounce (1.16 -> 1.0)
   */
  private recordEnemyDamageNumber(
    enemyId: number,
    ex: number,
    ey: number,
    amount: number,
    crit: boolean,
    isDirectSpell: boolean,
    isBurnDot: boolean,
    element?: ElementType,
    isBossTarget = false,
    allowNewNonCritText = true,
    activeBossId = -1,
  ): boolean {
    if (
      !isBossTarget &&
      this.bossVictoryClimaxKind === 'ink_sea_lord' &&
      this.bossVictoryClimaxTimer > 0
    ) {
      return false;
    }
    const roundedAmount = Math.round(amount);
    const targetRadius = this.enemyRadii.get(enemyId) ?? 17;
    const anchorY = ey - targetRadius - 26;
    const isExemptMajor = crit || isBossTarget;
    const isMajor = crit || (isDirectSpell && roundedAmount > 4);
    if (!isMajor && !isBossTarget) {
      if (this.graphicsQuality === 'low') {
        return false;
      }
      if (
        (this.graphicsQuality === 'medium' || this.lastSwarmEnemyCount >= 60) &&
        isBurnDot &&
        roundedAmount < 12
      ) {
        return false;
      }
    }
    const isTinyDot = isBurnDot && !crit && !isDirectSpell && roundedAmount < DOT_SUPPRESS_THRESHOLD;
    const numColor =
      element === 'ember'
        ? EMBER_DAMAGE_NUM_HEX
        : element
          ? ELEMENT_HEX[element]
          : PALETTE_HEX.inkBlack;

    // Dense-swarm (>= 45 live enemies) non-boss spatial coalescing & active popup cap (zero alloc)
    const isDenseSwarmNonBoss = this.lastSwarmEnemyCount >= 45 && !isBossTarget;
    let activeNonBossCount = 0;
    let maxActiveNonBoss = 44;
    if (isDenseSwarmNonBoss) {
      maxActiveNonBoss =
        this.graphicsQuality === 'low'
          ? 8
          : this.graphicsQuality === 'medium'
            ? 10
            : 14;
      const coalesceR = crit ? 68 : 54;
      const coalesceRadiusSq = coalesceR * coalesceR;
      let coalesceTarget: FloatingNumber | null = null;
      let bestDistSq = Number.POSITIVE_INFINITY;
      if (this.activeFloatingCount > 0) {
        for (let i = 0; i < this.floatingNumbers.length; i++) {
          const fn = this.floatingNumbers[i];
          if (!fn.active || fn.enemyId < 0 || fn.enemyId === activeBossId) {
            continue;
          }
          activeNonBossCount += 1;
          if (
            fn.isCrit === crit &&
            fn.mergeAge <= 0.3 &&
            fn.chainAge <= 0.9
          ) {
            const dx = fn.x - ex;
            const dy = fn.y - anchorY;
            const distSq = dx * dx + dy * dy;
            if (distSq <= coalesceRadiusSq && distSq < bestDistSq) {
              bestDistSq = distSq;
              coalesceTarget = fn;
            }
          }
        }
      }
      if (coalesceTarget) {
        const pending = !crit ? this.consumeSuppressedDot(enemyId) : 0;
        coalesceTarget.accumulatedAmount += roundedAmount + pending;
        coalesceTarget.mergeAge = 0;
        coalesceTarget.popTimer = DAMAGE_MERGE_POP_SEC;
        if (
          !crit &&
          !isTinyDot &&
          !isBurnDot &&
          (coalesceTarget.baseAlpha < 1 || (isMajor && !coalesceTarget.isMajor))
        ) {
          coalesceTarget.baseAlpha = 1;
          coalesceTarget.baseScale = Math.max(
            coalesceTarget.baseScale,
            isMajor ? 0.94 * 1.08 : 0.94,
          );
          coalesceTarget.isMajor = coalesceTarget.isMajor || isMajor;
          coalesceTarget.maxLife = Math.max(coalesceTarget.maxLife, 0.56);
          coalesceTarget.life = coalesceTarget.maxLife;
          coalesceTarget.textFlushCooldown = 0.085;
          coalesceTarget.textDirty = false;
          this.applyFloatingTextStyleAndLabel(
            coalesceTarget,
            `${coalesceTarget.accumulatedAmount}`,
            numColor,
            numColor === ELEMENT_HEX.thunder ? PALETTE_HEX.nightInk : '#F8F4EA',
            3,
          );
          coalesceTarget.text
            .setScale(coalesceTarget.baseScale * 1.16)
            .setAlpha(coalesceTarget.baseAlpha);
        } else {
          coalesceTarget.life = Math.min(
            coalesceTarget.maxLife,
            coalesceTarget.life + 0.14,
          );
          coalesceTarget.textDirty = true;
        }
        return false;
      }
    }

    // 1. Crits & Boss hits always pop independently; non-crit AoE spell hits respect swarm batch budget
    if (isMajor && (isExemptMajor || allowNewNonCritText)) {
      if (
        isDenseSwarmNonBoss &&
        (activeNonBossCount >= maxActiveNonBoss || !allowNewNonCritText)
      ) {
        return false;
      }
      const color = crit ? ELEMENT_HEX.thunder : numColor;
      const compactSwarmCrit = isDenseSwarmNonBoss && crit;
      this.spawnFloatingText(
        ex,
        anchorY,
        crit ? `${roundedAmount}!` : `${roundedAmount}`,
        color,
        crit,
        compactSwarmCrit ? 0.86 : isDirectSpell && !crit ? 1.08 : 1.0,
        false,
        compactSwarmCrit
          ? {
              enemyId,
              amount: roundedAmount,
              isMajor: true,
              baseAlpha: 1.0,
              lifeSec: 0.5,
            }
          : { enemyId, amount: roundedAmount, isMajor: true, baseAlpha: 1.0 },
      );
      return !isBossTarget;
    }

    // 2. Check for an active mergeable (non-major) floating number on the same target within 0.35s & 1.6s chain cap
    if (this.activeFloatingCount > 0) {
      for (let i = 0; i < this.floatingNumbers.length; i++) {
        const fn = this.floatingNumbers[i];
        if (
          fn.active &&
          !fn.isMajor &&
          fn.enemyId === enemyId &&
          fn.mergeAge <= DAMAGE_MERGE_WINDOW_SEC &&
          fn.chainAge <= DAMAGE_MERGE_MAX_CHAIN_SEC
        ) {
          const pending = this.consumeSuppressedDot(enemyId);
          fn.accumulatedAmount += roundedAmount + pending;
          fn.mergeAge = 0;
          fn.life = fn.maxLife;
          fn.popTimer = DAMAGE_MERGE_POP_SEC;
          fn.vy = -22;
          fn.x += (ex - fn.x) * 0.25;
          fn.y = clamp(fn.y, anchorY - 22, anchorY + 4);
          if (!isTinyDot && !isBurnDot && fn.baseAlpha < 1) {
            fn.baseAlpha = 1;
            fn.baseScale = 0.94;
            fn.maxLife = 0.56;
            fn.life = 0.56;
            fn.textFlushCooldown = 0.085;
            fn.textDirty = false;
            this.applyFloatingTextStyleAndLabel(
              fn,
              `${fn.accumulatedAmount}`,
              numColor,
              numColor === ELEMENT_HEX.thunder ? PALETTE_HEX.nightInk : '#F8F4EA',
              3,
            );
          } else if (fn.textFlushCooldown <= 0) {
            fn.textFlushCooldown = 0.085;
            fn.textDirty = false;
            this.applyFloatingTextStyleAndLabel(
              fn,
              `${fn.accumulatedAmount}`,
              fn.lastColor,
              fn.lastStroke,
              fn.lastStrokeThickness,
            );
          } else {
            fn.textDirty = true;
          }
          fn.text
            .setPosition(fn.x, fn.y)
            .setScale(fn.baseScale * 1.16)
            .setAlpha(fn.baseAlpha);
          return false;
        }
      }
    }

    // 3. Tiny DoT suppression: accumulate silently until >= 5, then emit one soft scorched-orange number
    if (isTinyDot) {
      let bucket = this.suppressedDotTotals.get(enemyId);
      if (!bucket || this.renderTime - bucket.lastTime > DOT_ACCUM_EXPIRE_SEC) {
        bucket = { amount: 0, lastTime: this.renderTime };
        this.suppressedDotTotals.set(enemyId, bucket);
      }
      bucket.amount += roundedAmount;
      bucket.lastTime = this.renderTime;
      if (bucket.amount < DOT_SUPPRESS_THRESHOLD) {
        return false;
      }
      if (
        (!isExemptMajor && !allowNewNonCritText) ||
        (isDenseSwarmNonBoss && activeNonBossCount >= maxActiveNonBoss)
      ) {
        return false;
      }
      const flushed = bucket.amount;
      this.suppressedDotTotals.delete(enemyId);
      const dotSlot = enemyId % 3;
      const dotOffsetX = dotSlot === 0 ? -13 : dotSlot === 1 ? 13 : -8;
      this.spawnFloatingText(
        ex + dotOffsetX,
        anchorY + 6,
        `${flushed}`,
        EMBER_DAMAGE_NUM_HEX,
        false,
        0.78,
        true,
        { enemyId, amount: flushed, isMajor: false, baseAlpha: 0.72 },
      );
      return !isExemptMajor;
    }

    // 4. Fresh non-major popup (throttled under swarm load to prevent texImage2D spikes; crits & Boss exempt)
    if (
      (!isExemptMajor && !allowNewNonCritText) ||
      (isDenseSwarmNonBoss && activeNonBossCount >= maxActiveNonBoss)
    ) {
      return false;
    }
    const totalAmount = roundedAmount + this.consumeSuppressedDot(enemyId);
    if (isBurnDot) {
      const dotSlot = enemyId % 3;
      const dotOffsetX = dotSlot === 0 ? -13 : dotSlot === 1 ? 13 : -8;
      this.spawnFloatingText(
        ex + dotOffsetX,
        anchorY + 6,
        `${totalAmount}`,
        EMBER_DAMAGE_NUM_HEX,
        false,
        0.80,
        true,
        { enemyId, amount: totalAmount, isMajor: false, baseAlpha: 0.72 },
      );
      return !isExemptMajor;
    }

    this.spawnFloatingText(
      ex,
      anchorY,
      `${totalAmount}`,
      numColor,
      false,
      1.0,
      false,
      { enemyId, amount: totalAmount, isMajor: false, baseAlpha: 1.0 },
    );
    return !isExemptMajor;
  }

  private consumeSuppressedDot(enemyId: number): number {
    const bucket = this.suppressedDotTotals.get(enemyId);
    if (!bucket) return 0;
    this.suppressedDotTotals.delete(enemyId);
    if (this.renderTime - bucket.lastTime > DOT_ACCUM_EXPIRE_SEC) return 0;
    return bucket.amount;
  }

  private spawnFloatingText(
    x: number,
    y: number,
    label: string,
    color: string,
    isCrit: boolean,
    scaleMult = 1.0,
    tightJitter = false,
    meta?: {
      readonly enemyId: number;
      readonly amount: number;
      readonly isMajor: boolean;
      readonly baseAlpha: number;
      readonly lifeSec?: number;
      readonly vy?: number;
      readonly strokeColor?: string;
    },
  ): void {
    const incomingIsMajor = meta?.isMajor ?? true;
    const incomingEnemyId = meta?.enemyId ?? -1;

    // Single pass: prefer first inactive slot; if pool is full and incoming is major, track eviction candidates
    let fn: FloatingNumber | null = null;
    let bestNonMajor: FloatingNumber | null = null;
    let bestAny: FloatingNumber | null = null;
    const trackEviction = incomingIsMajor;
    const trackAny = trackEviction && incomingEnemyId === -1;

    for (let i = 0; i < this.floatingNumbers.length; i++) {
      const candidate = this.floatingNumbers[i];
      if (!candidate.active) {
        fn = candidate;
        break;
      }
      if (trackEviction) {
        if (
          !candidate.isMajor &&
          (!bestNonMajor || candidate.life < bestNonMajor.life)
        ) {
          bestNonMajor = candidate;
        }
        if (trackAny && (!bestAny || candidate.life < bestAny.life)) {
          bestAny = candidate;
        }
      }
    }

    if (!fn && trackEviction) {
      fn = bestNonMajor ?? bestAny;
    }

    if (!fn) return;

    if (!fn.active) {
      fn.active = true;
      this.activeFloatingCount += 1;
    }
    fn.enemyId = incomingEnemyId;
    fn.accumulatedAmount = meta?.amount ?? 0;
    fn.mergeAge = 0;
    fn.chainAge = 0;
    fn.popTimer = 0;
    fn.isMajor = incomingIsMajor;
    fn.baseAlpha = meta?.baseAlpha ?? 1.0;
    fn.x =
      x +
      (tightJitter
        ? this.vfxRng.nextFloat(-3, 3)
        : this.vfxRng.nextFloat(-10, 10));
    fn.y = y;
    fn.vx = tightJitter
      ? this.vfxRng.nextFloat(-8, 8)
      : this.vfxRng.nextFloat(-16, 16);
    fn.vy = meta?.vy ?? (isCrit ? -68 : tightJitter ? -34 : -46);
    fn.maxLife = meta?.lifeSec ?? (isCrit ? 0.72 : tightJitter ? 0.48 : 0.56);
    fn.life = fn.maxLife;
    fn.isCrit = isCrit;
    fn.baseScale = (isCrit ? 1.32 : 0.94) * scaleMult;
    fn.textFlushCooldown = 0.085;
    fn.textDirty = false;

    const darkStroke = isCrit || color === ELEMENT_HEX.thunder;
    const strokeColor =
      meta?.strokeColor ?? (darkStroke ? PALETTE_HEX.nightInk : '#F8F4EA');
    const strokeThickness = isCrit ? 4 : scaleMult < 0.85 ? 2 : 3;
    this.applyFloatingTextStyleAndLabel(
      fn,
      label,
      color,
      strokeColor,
      strokeThickness,
    );
    fn.text
      .setPosition(fn.x, fn.y)
      .setScale(fn.baseScale * (isCrit ? 1.35 : 1.0))
      .setAlpha(fn.baseAlpha)
      .setVisible(true);
  }

  /**
   * Mutate pooled Phaser.Text style fields directly before triggering at most ONE Canvas2D
   * redraw & WebGL texture upload per popup update.
   */
  private applyFloatingTextStyleAndLabel(
    fn: FloatingNumber,
    label: string,
    color: string,
    stroke: string,
    strokeThickness: number,
  ): void {
    const textStyle = fn.text.style;
    let styleChanged = false;
    let strokeChanged = false;
    if (fn.lastColor !== color) {
      fn.lastColor = color;
      if (textStyle) {
        textStyle.color = color;
      } else if (typeof fn.text.setColor === 'function') {
        fn.text.setColor(color);
      }
      styleChanged = true;
    }
    if (fn.lastStroke !== stroke) {
      fn.lastStroke = stroke;
      if (textStyle) {
        textStyle.stroke = stroke;
      }
      strokeChanged = true;
      styleChanged = true;
    }
    if (fn.lastStrokeThickness !== strokeThickness) {
      fn.lastStrokeThickness = strokeThickness;
      if (textStyle) {
        textStyle.strokeThickness = strokeThickness;
      }
      strokeChanged = true;
      styleChanged = true;
    }
    if (strokeChanged && !textStyle && typeof fn.text.setStroke === 'function') {
      fn.text.setStroke(stroke, strokeThickness);
    }
    if (fn.lastText !== label) {
      fn.lastText = label;
      fn.text.setText(label);
    } else if (styleChanged && typeof fn.text.updateText === 'function') {
      fn.text.updateText();
    }
  }

  // --- Frame Sync & Rendering ---

  private syncWalkerAppearance(walkerId: WalkerId): void {
    if (walkerId === this.currentWalkerId) return;

    let style: WalkerVisualStyle = {
      walkerId: 'lantern_bearer',
      textureKey: TEXTURE_KEYS.PLAYER_LANTERN,
      glowTint: PALETTE.lanternWarm,
      glowAlpha: 0.42,
      glowScale: 1.06,
      afterimageTint: PALETTE.inkBlack,
      afterimageAlpha: 0.52,
      ambientColor: PALETTE.lanternWarm,
      ambientMotif: 'lantern_sparks',
    };
    let texKey: string = TEXTURE_KEYS.PLAYER_LANTERN;

    try {
      const styleFn = InkTextures.getWalkerVisualStyle;
      if (typeof styleFn === 'function') {
        style = styleFn(walkerId);
        texKey = style.textureKey;
      }
      const keyFn = InkTextures.getWalkerTextureKey;
      if (typeof keyFn === 'function') {
        texKey = keyFn(walkerId);
      }
    } catch {
      // Partial vi.mock('./InkTextures') in legacy renderer tests may omit walker helpers
    }

    this.currentWalkerId = walkerId;
    this.currentWalkerStyle = style;

    const canUseTex =
      !this.scene.textures?.exists || this.scene.textures.exists(texKey);

    if (
      canUseTex &&
      typeof this.playerSprite.setTexture === 'function' &&
      this.playerSprite.texture?.key !== texKey
    ) {
      this.playerSprite.setTexture(texKey);
    }

    for (let i = 0; i < this.afterimagePool.length; i++) {
      const sp = this.afterimagePool[i].sprite;
      if (
        canUseTex &&
        typeof sp.setTexture === 'function' &&
        sp.texture?.key !== texKey
      ) {
        sp.setTexture(texKey);
      }
    }

    if (typeof this.playerLanternGlow.setTint === 'function') {
      this.playerLanternGlow.setTint(style.glowTint);
    }
  }

  private syncPlayer(
    player: Readonly<PlayerState>,
    dt: number,
    lowHpFeel?: LowHpFeelSpec,
  ): void {
    this.syncWalkerAppearance(player.walkerId);

    if (this.playerCastPulse > 0) {
      this.playerCastPulse = Math.max(0, this.playerCastPulse - dt * 6.5);
    }
    if (this.walkerDashBurstTimer > 0) {
      this.walkerDashBurstTimer = Math.max(0, this.walkerDashBurstTimer - dt);
    }
    if (this.nightClearDawnTimer > 0) {
      this.nightClearDawnTimer = Math.max(0, this.nightClearDawnTimer - dt);
    }
    if (this.nightStartIgniteTimer > 0) {
      this.nightStartIgniteTimer = Math.max(0, this.nightStartIgniteTimer - dt);
    }
    if (this.umbrellaBlockFlashTimers.size > 0) {
      for (const [id, rem] of this.umbrellaBlockFlashTimers) {
        const next = rem - dt;
        if (next <= 0) {
          this.umbrellaBlockFlashTimers.delete(id);
        } else {
          this.umbrellaBlockFlashTimers.set(id, next);
        }
      }
    }
    if (this.cardDrawGlintTimer > 0) {
      this.cardDrawGlintTimer = Math.max(0, this.cardDrawGlintTimer - dt);
    }
    if (this.cardBurnoutTimer > 0) {
      this.cardBurnoutTimer = Math.max(0, this.cardBurnoutTimer - dt);
    }
    if (this.inkAbsorbGlowTimer > 0) {
      this.inkAbsorbGlowTimer = Math.max(0, this.inkAbsorbGlowTimer - dt);
    }
    if (this.inkAbsorbStreakResetTimer > 0) {
      this.inkAbsorbStreakResetTimer = Math.max(0, this.inkAbsorbStreakResetTimer - dt);
      if (this.inkAbsorbStreakResetTimer <= 0) {
        this.inkAbsorbStreak = 0;
      }
    }
    if (this.handReadyCueCooldown > 0) {
      this.handReadyCueCooldown = Math.max(0, this.handReadyCueCooldown - dt);
    }
    const pulseBoost = this.playerCastPulse * this.playerCastPulse * 0.12;

    let targetSway = 0;
    let pScaleX = 1;
    let pScaleY = 1;
    if (player.dashActiveTimer > 0) {
      if (player.dashDirX * player.dashDirX + player.dashDirY * player.dashDirY > 0.0001) {
        this.lastPlayerMoveAngle = Math.atan2(player.dashDirY, player.dashDirX);
        this.walkerDashAngle = this.lastPlayerMoveAngle;
      }
      targetSway = clamp(player.dashDirX * 0.2, -0.22, 0.22);
      pScaleX = 1.12;
      pScaleY = 0.9;
      this.afterimageCooldown -= dt;
      if (this.afterimageCooldown <= 0) {
        this.afterimageCooldown = 0.026;
        this.spawnAfterimage(player.x, player.y, this.playerSway);
      }
    } else {
      this.afterimageCooldown = 0;
      if (player.vx * player.vx + player.vy * player.vy > 100) {
        this.lastPlayerMoveAngle = Math.atan2(player.vy, player.vx);
        this.walkPhase += dt * 11.5;
        const walkSin = Math.sin(this.walkPhase);
        targetSway = walkSin * 0.14;
        const bob = Math.abs(walkSin) * 0.04;
        pScaleX = 1 - bob * 0.5;
        pScaleY = 1 + bob;
      } else {
        const breathe = Math.sin(this.renderTime * 3.0) * 0.02;
        pScaleX = 1 + breathe;
        pScaleY = 1 - breathe;
      }
    }
    this.playerSprite.setScale(pScaleX * (1 + pulseBoost), pScaleY * (1 + pulseBoost));

    const swayBlend = 1 - Math.exp(-14 * dt);
    this.playerSway += (targetSway - this.playerSway) * swayBlend;

    this.playerSprite
      .setPosition(player.x, player.y)
      .setRotation(this.playerSway);

    if (player.hurtTimer > 0) {
      const blinkOn = Math.floor(this.renderTime * 26) % 2 === 0;
      const hurtBlinkAlpha = this.nearbyPlayerEnemyCount >= 4 ? 0.72 : 0.5;
      this.playerSprite.setAlpha(blinkOn ? hurtBlinkAlpha : 1);
      if (blinkOn) {
        this.playerSprite.setTint(ELEMENT_COLORS.ember);
      } else if (this.playerSprite.isTinted) {
        this.playerSprite.clearTint();
      }
    } else {
      if (this.playerSprite.isTinted) {
        this.playerSprite.clearTint();
      }
      this.playerSprite.setAlpha(player.invulnTimer > 0 ? 0.8 : 1);
    }

    const style = this.currentWalkerStyle;
    const isLowHp = lowHpFeel?.isLowHp === true;
    const reducedMotion = this.isMotionReduced();
    let glowScale: number;
    let glowAlpha: number;

    if (isLowHp && lowHpFeel) {
      if (reducedMotion) {
        // Reduced-motion mode: steady dim lantern halo (zero flicker) to prevent visual discomfort
        glowScale =
          style.glowScale *
          (1 + this.playerCastPulse * 0.24) *
          lowHpFeel.lanternScaleMult;
        glowAlpha = clamp(
          (style.glowAlpha + this.playerCastPulse * 0.18) *
            lowHpFeel.lanternAlphaMult,
          0.12,
          0.72,
        );
      } else {
        const baseFlicker =
          1 +
          Math.sin(this.renderTime * 6.8) * 0.055 +
          Math.sin(this.renderTime * 13.1) * 0.025 +
          this.playerCastPulse * 0.24;
        const oilFlicker =
          (Math.sin(this.renderTime * 9.5) * 0.65 +
            Math.sin(this.renderTime * 19.3) * 0.35) *
          lowHpFeel.flickerAmp;
        glowScale =
          style.glowScale *
          Math.max(0.55, baseFlicker * lowHpFeel.lanternScaleMult + oilFlicker);
        glowAlpha = clamp(
          (style.glowAlpha +
            Math.sin(this.renderTime * 8.4) * 0.045 +
            this.playerCastPulse * 0.18) *
            lowHpFeel.lanternAlphaMult +
            oilFlicker * 0.5,
          0.12,
          0.72,
        );
      }
    } else {
      const flicker =
        1 +
        Math.sin(this.renderTime * 6.8) * 0.055 +
        Math.sin(this.renderTime * 13.1) * 0.025 +
        this.playerCastPulse * 0.24;
      glowScale = style.glowScale * flicker;
      glowAlpha = Math.min(
        0.72,
        style.glowAlpha +
          Math.sin(this.renderTime * 8.4) * 0.045 +
          this.playerCastPulse * 0.18,
      );
    }

    this.playerLanternGlow
      .setPosition(player.x, player.y)
      .setScale(glowScale)
      .setAlpha(glowAlpha);
  }

  /**
   * Restrained 4-corner night-ink veil when lantern oil drops below 30% HP (depth 24.5).
   * Dirty-checked & hidden at healthy HP / non-combat phases for zero idle draw overhead;
   * strictly <= 0.18 alpha, zero danger-red framing (§7), and static under reduced motion.
   */
  /**
   * Escalating late-game (Nights 14-20) night-ink perimeter pressure & Night 20 P2/P3 crimson-gold
   * tension corners (`endgamePressureGraphics`, depth 24.2, scrollFactor 0, zero earcut, dirty-checked).
   * Strictly 0 draw calls on Nights 1-13 and yields cleanly to the dawn veil on Boss defeat.
   */
  private updateEndgamePressureOverlay(snapshot: CombatSnapshot): void {
    const g = this.endgamePressureGraphics;
    const hideForDawn =
      this.bossVictoryClimaxKind === 'ink_sea_lord' &&
      this.bossVictoryClimaxTimer > 0;
    const atm = this.endgamePressureScratch;
    if (hideForDawn) {
      atm.inkFrameAlpha = 0;
      atm.crimsonCornerAlpha = 0;
      atm.isFinalStretch = false;
      atm.bossBarUrgency = 0;
    } else {
      const activeBoss = snapshot.phase === 'combat' ? snapshot.boss : null;
      computeEndgamePressureAtmosphereInto(
        snapshot.night,
        activeBoss,
        snapshot.phase,
        this.renderTime,
        this.isMotionReduced(),
        atm,
      );
    }

    if (atm.inkFrameAlpha <= 0.004 && atm.crimsonCornerAlpha <= 0.004) {
      if (this.endgamePressureVisible) {
        g.clear().setVisible(false);
        this.endgamePressureVisible = false;
        this.lastEndgameViewW = -1;
        this.lastEndgameViewH = -1;
        this.lastEndgameInkQ = -1;
        this.lastEndgameCrimsonQ = -1;
        this.lastEndgameFinalStretch = -1;
        this.lastEndgameUrgQ = -1;
      }
      return;
    }

    const viewW = this.scene.scale.width || 1280;
    const viewH = this.scene.scale.height || 720;
    const inkQ = Math.round(atm.inkFrameAlpha * 200);
    const crimsonQ = Math.round(atm.crimsonCornerAlpha * 200);
    const finalStretchFlag = atm.isFinalStretch ? 1 : 0;
    const urgQ = atm.isFinalStretch ? Math.round(atm.bossBarUrgency * 12) : 0;
    if (
      this.endgamePressureVisible &&
      viewW === this.lastEndgameViewW &&
      viewH === this.lastEndgameViewH &&
      inkQ === this.lastEndgameInkQ &&
      crimsonQ === this.lastEndgameCrimsonQ &&
      finalStretchFlag === this.lastEndgameFinalStretch &&
      urgQ === this.lastEndgameUrgQ
    ) {
      return;
    }
    this.lastEndgameViewW = viewW;
    this.lastEndgameViewH = viewH;
    this.lastEndgameInkQ = inkQ;
    this.lastEndgameCrimsonQ = crimsonQ;
    this.lastEndgameFinalStretch = finalStretchFlag;
    this.lastEndgameUrgQ = urgQ;

    g.clear();
    if (!this.endgamePressureVisible) {
      g.setVisible(true);
      this.endgamePressureVisible = true;
    }

    // 1. Soft 3-step feathered deep night-ink perimeter framing (keeps center 100% clear;
    // bottom edge strip attenuated to 0.30x so HandUI dock stays crisp under N14-N20 pressure)
    for (let s = 0; s < 3; s++) {
      const frac = (s + 1) / 3;
      const bandH = Math.round(viewH * 0.14 * frac);
      const bandW = Math.round(viewW * 0.095 * frac);
      const stepAlpha = atm.inkFrameAlpha * (0.44 - s * 0.12);
      g.fillStyle(PALETTE.nightInk, stepAlpha);
      g.fillRect(0, 0, viewW, bandH);
      const midH = Math.max(0, viewH - bandH * 2);
      if (midH > 0) {
        g.fillRect(0, bandH, bandW, midH);
        g.fillRect(viewW - bandW, bandH, bandW, midH);
      }
      g.fillStyle(PALETTE.nightInk, stepAlpha * 0.3);
      g.fillRect(0, viewH - bandH, viewW, bandH);
    }

    // 2. Night 20 P2/P3 subtle crimson-ink corner tension wash & final-stretch gilded brackets
    if (atm.crimsonCornerAlpha > 0.004) {
      const cw = Math.round(viewW * 0.16);
      const ch = Math.round(viewH * 0.16);
      g.fillStyle(DANGER_VERMILION, atm.crimsonCornerAlpha * 0.45);
      g.fillRect(0, 0, cw, ch);
      g.fillRect(viewW - cw, 0, cw, ch);
      g.fillRect(0, viewH - ch, cw, ch);
      g.fillRect(viewW - cw, viewH - ch, cw, ch);

      const inset = 10;
      const arm = atm.isFinalStretch ? 38 : 26;
      const accentColor = atm.isFinalStretch
        ? PALETTE.lanternWarm
        : DANGER_VERMILION;
      const accentAlpha = atm.isFinalStretch
        ? 0.45 + 0.35 * atm.bossBarUrgency
        : 0.38;
      g.lineStyle(atm.isFinalStretch ? 2.4 : 1.8, accentColor, accentAlpha);
      // Four crisp calligraphic corner brackets framing the viewport without obstructing HUD
      g.lineBetween(inset, inset + arm, inset, inset);
      g.lineBetween(inset, inset, inset + arm, inset);
      g.lineBetween(viewW - inset - arm, inset, viewW - inset, inset);
      g.lineBetween(viewW - inset, inset, viewW - inset, inset + arm);
      g.lineBetween(inset, viewH - inset - arm, inset, viewH - inset);
      g.lineBetween(inset, viewH - inset, inset + arm, viewH - inset);
      g.lineBetween(viewW - inset - arm, viewH - inset, viewW - inset, viewH - inset);
      g.lineBetween(viewW - inset, viewH - inset - arm, viewW - inset, viewH - inset);
    }
  }

  /**
   * Warm golden sunrise screen veil (`endgameClimaxGraphics`, depth 24.6, scrollFactor 0, zero earcut)
   * framing the Night 7 Paper Judge 1.0s, Night 14 Pavilion 1.15s, and Night 20 Ink Sea Lord 1.5s
   * boss-defeat climax sequences.
   */
  private updateEndgameClimaxOverlay(inCombat: boolean): void {
    const g = this.endgameClimaxGraphics;
    if (
      !inCombat ||
      !this.bossVictoryClimaxKind ||
      this.bossVictoryClimaxTimer <= 0
    ) {
      if (this.endgameClimaxVisible) {
        g.clear().setVisible(false);
        this.endgameClimaxVisible = false;
      }
      return;
    }

    const st = computeEndgameVictoryClimaxState(
      this.bossVictoryClimaxKind,
      this.bossVictoryClimaxDuration - this.bossVictoryClimaxTimer,
      this.bossVictoryClimaxDuration,
      this.bossVictoryStartInset,
      this.isMotionReduced(),
    );
    if (st.dawnWashAlpha <= 0.004) {
      if (this.endgameClimaxVisible) {
        g.clear().setVisible(false);
        this.endgameClimaxVisible = false;
      }
      return;
    }

    const viewW = this.scene.scale.width || 1280;
    const viewH = this.scene.scale.height || 720;
    const isFinal = this.bossVictoryClimaxKind === 'ink_sea_lord';
    g.clear();
    if (!this.endgameClimaxVisible) {
      g.setVisible(true);
      this.endgameClimaxVisible = true;
    }

    // 1. Subtle warm sunrise screen wash (pure fillRect, zero earcut, never obscures victorious lantern)
    g.fillStyle(0xfff4d6, st.dawnWashAlpha * (isFinal ? 0.85 : 0.72));
    g.fillRect(0, 0, viewW, viewH);

    // 2. Soft 3-step feathered golden sunrise edge glow (zero visible hard rectangle seam)
    const steps = isFinal ? 3 : 2;
    for (let s = 0; s < steps; s++) {
      const frac = (s + 1) / steps;
      const bandH = Math.round(viewH * (isFinal ? 0.16 : 0.1) * frac);
      const bandW = Math.round(viewW * (isFinal ? 0.1 : 0.06) * frac);
      const stepAlpha = st.dawnWashAlpha * (isFinal ? 0.24 : 0.18) * (1 - s * 0.26);
      g.fillStyle(PALETTE.lanternWarm, stepAlpha);
      g.fillRect(0, 0, viewW, bandH);
      g.fillRect(0, viewH - bandH, viewW, bandH);
      const midH = Math.max(0, viewH - bandH * 2);
      if (midH > 0) {
        g.fillRect(0, bandH, bandW, midH);
        g.fillRect(viewW - bandW, bandH, bandW, midH);
      }
    }
  }

  private updateLowHpVeil(lowHpFeel: LowHpFeelSpec): void {
    const w = this.scene.scale.width;
    const h = this.scene.scale.height;
    if (
      !lowHpFeel.isLowHp ||
      lowHpFeel.cornerVeilAlpha <= 0.001 ||
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      w <= 0 ||
      h <= 0
    ) {
      if (this.lowHpVeilVisible) {
        this.lowHpVeilGraphics.clear().setVisible(false);
        this.lowHpVeilVisible = false;
        this.lastLowHpVeilAlpha = -1;
        this.lastLowHpVeilCornerW = -1;
        this.lastLowHpVeilCornerH = -1;
      }
      return;
    }

    const reduced = this.isMotionReduced();
    const rawAlpha = reduced
      ? lowHpFeel.cornerVeilAlpha
      : lowHpFeel.cornerVeilAlpha *
        (0.84 +
          0.16 *
            (0.5 +
              0.5 *
                Math.sin(
                  this.renderTime * (lowHpFeel.isCritical ? 4.8 : 2.9),
                )));
    const clampedAlpha = clamp(rawAlpha, 0, 0.18);
    const qAlpha = Math.round(clampedAlpha * 250) / 250;
    const cornerW = Math.round(w * (0.16 + lowHpFeel.severity * 0.05));
    const cornerH = Math.round(h * (0.18 + lowHpFeel.severity * 0.05));

    if (
      this.lowHpVeilVisible &&
      this.lastLowHpVeilAlpha === qAlpha &&
      this.lastLowHpVeilW === w &&
      this.lastLowHpVeilH === h &&
      this.lastLowHpVeilCornerW === cornerW &&
      this.lastLowHpVeilCornerH === cornerH
    ) {
      return;
    }

    const vg = this.lowHpVeilGraphics;
    vg.clear();
    vg.fillStyle(0x1c1915, qAlpha);
    vg.fillTriangle(0, 0, cornerW, 0, 0, cornerH);
    vg.fillTriangle(w, 0, w - cornerW, 0, w, cornerH);
    vg.fillTriangle(0, h, cornerW, h, 0, h - cornerH);
    vg.fillTriangle(w, h, w - cornerW, h, w, h - cornerH);
    if (!this.lowHpVeilVisible) {
      vg.setVisible(true);
      this.lowHpVeilVisible = true;
    }
    this.lastLowHpVeilAlpha = qAlpha;
    this.lastLowHpVeilW = w;
    this.lastLowHpVeilH = h;
    this.lastLowHpVeilCornerW = cornerW;
    this.lastLowHpVeilCornerH = cornerH;
  }

  /**
   * Draw floor-level hazards (incense_smoke) & grounded enemy telegraphs / shield arcs / elite crowns
   * at depth 5.5 so silhouettes and projectiles remain razor-clear above them.
   */
  private drawGroundLayers(
    hazards: readonly HazardEntity[],
    enemies: readonly EnemyEntity[],
    boss: BossStateSnapshot | null,
    night1Lantern: Night1LanternState | null = null,
    player?: Readonly<PlayerState>,
    inkWellspring: InkWellspringState | null = null,
    night = 1,
    midgameDualLanterns: MidgameDualLanternSnapshot | null = null,
    nightTimeRemaining = 999,
    phase: GamePhase = 'combat',
  ): void {
    const g = this.hazardGraphics;
    g.clear();

    // Camera frustum bounds shared across ground terrain, pillars, hazards & enemy telegraphs (60Hz zero-alloc cull)
    const cam = this.scene.cameras?.main;
    const hasCamCull =
      cam !== undefined &&
      Number.isFinite(cam.width) &&
      Number.isFinite(cam.height) &&
      Number.isFinite(cam.scrollX) &&
      Number.isFinite(cam.scrollY) &&
      Number.isFinite(cam.zoom) &&
      cam.width > 0 &&
      cam.height > 0 &&
      cam.zoom > 0;
    const invZoom = hasCamCull ? 1 / cam.zoom : 1;
    const viewMinX = hasCamCull ? cam.scrollX - 64 : -Infinity;
    const viewMaxX = hasCamCull ? cam.scrollX + cam.width * invZoom + 64 : Infinity;
    const viewMinY = hasCamCull ? cam.scrollY - 64 : -Infinity;
    const viewMaxY = hasCamCull ? cam.scrollY + cam.height * invZoom + 64 : Infinity;

    // 00. Subtle animated water-current ripples, drifting leaves & wading rings on Winding Pavilion (zero ops on courtyard; zero earcut)
    if (this.arena.terrainZones && this.arena.terrainZones.length > 0) {
      this.drawWindingStreamDynamic(
        g,
        player,
        enemies,
        hasCamCull,
        viewMinX,
        viewMaxX,
        viewMinY,
        viewMaxY,
      );
    }
    if (this.arena.obstacles && this.arena.obstacles.length > 0) {
      this.drawWindingPillarDynamic(
        g,
        hasCamCull,
        viewMinX,
        viewMaxX,
        viewMinY,
        viewMaxY,
      );
    }

    // 00b. Fifth-watch dawn perimeter shimmer during final 5s of non-Boss combat & night-clear golden ring (zero earcut, §7-safe)
    if (
      phase === 'combat' &&
      !(boss && boss.hp > 0) &&
      Number.isFinite(nightTimeRemaining) &&
      nightTimeRemaining > 0 &&
      nightTimeRemaining <= 5 &&
      this.graphicsQuality !== 'low'
    ) {
      this.drawDawnHorizonGlow(g, nightTimeRemaining);
    }
    if (this.nightClearDawnTimer > 0) {
      this.drawNightClearDawnPulse(g);
    }

    // 0a. Night 1 dedicated Guiding Lantern beacon (warm lantern-gold calligraphy ring + paper lantern silhouette; zero danger-red)
    if (night1Lantern) {
      this.drawNight1GuidingLantern(g, night1Lantern, player);
    }

    // 0b. Mid/late milestone Ink Wellspring beacon on Nights [5, 9, 12, 16, 18] (pine-jade + warm-gold + xuan-paper ink; zero danger-red)
    if (inkWellspring) {
      this.drawInkWellspring(g, inkWellspring, player);
    }

    // 0c. Midgame mutually-exclusive Dual Talisman Lanterns & Clearer wind halo (Nights 8/10/11/13; zero earcut)
    if (midgameDualLanterns) {
      this.drawMidgameDualLanterns(g, midgameDualLanterns, player);
    }

    // 0. Night 20 Encroaching Ink Sea boundary (strictly on hazardGraphics depth 5.5 < player depth 12)
    if (
      boss &&
      boss.bossId === 'ink_sea_lord' &&
      ((boss.inkSeaInset ?? 0) > 0.5 || (boss.inkSeaTargetInset ?? 0) > 0.5)
    ) {
      this.drawInkSeaBoundary(g, boss);
    } else if (
      !boss &&
      this.bossVictoryClimaxKind === 'ink_sea_lord' &&
      this.bossVictoryClimaxTimer > 0 &&
      this.bossVictoryStartInset > 0.5
    ) {
      this.drawRecedingInkSeaTide(g);
    }

    // 0d. Boss-specific drifting Sumi-e ambient atmosphere (zero ops on normal nights & low quality; zero earcut)
    if (boss && boss.hp > 0 && this.graphicsQuality !== 'low') {
      this.drawBossAmbientAtmosphere(
        g,
        boss,
        viewMinX,
        viewMaxX,
        viewMinY,
        viewMaxY,
      );
    }

    // 1. Incense Burner persistent ink-smoke fields (soft blue-charcoal slow/burn zones, frustum-culled)
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (
        hasCamCull &&
        (h.x + h.radius < viewMinX ||
          h.x - h.radius > viewMaxX ||
          h.y + h.radius < viewMinY ||
          h.y - h.radius > viewMaxY)
      ) {
        continue;
      }
      const lifeRatio = h.duration > 0 ? clamp(h.timer / h.duration, 0, 1) : 1;
      const fade = lifeRatio < 0.2 ? lifeRatio / 0.2 : 1;
      const rot = this.renderTime * 0.7 + h.id * 1.3;

      const isLow = this.graphicsQuality === 'low';
      const hazardFillLut = isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16;
      const hazardRingLut = isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16;
      g.fillStyle(0x2d383d, 0.14 * fade);
      this.fillDiscFast(g, h.x, h.y, h.radius, hazardFillLut);
      if (!isLow) {
        g.fillStyle(PALETTE.inkBlack, 0.08 * fade);
        this.fillDiscFast(g, h.x, h.y, h.radius * 0.64, CIRCLE_LUT_12);
      }

      // Gently swirling ink-smoke wisps along perimeter (skipped on low quality; zero g.arc 32-seg fallback)
      if (!isLow) {
        const wispCount = this.graphicsQuality === 'medium' ? 2 : 3;
        for (let w = 0; w < wispCount; w++) {
          const a = rot + (w / wispCount) * Math.PI * 2;
          const wx = h.x + Math.cos(a) * (h.radius * 0.45);
          const wy = h.y + Math.sin(a) * (h.radius * 0.45);
          g.fillStyle(0x3a474c, 0.13 * fade);
          this.fillDiscFast(g, wx, wy, h.radius * 0.34, CIRCLE_LUT_10);

          g.lineStyle(2.0, PALETTE.inkBlack, 0.24 * fade);
          this.drawArcFast(g, h.x, h.y, h.radius * 0.96, a, a + 0.85, 5);
        }
      }

      // T3 / T4 Incense Burner mastery evolution: gilded seal-script rim & rotating compass ticks
      const hTier = h.weaponTier ?? 1;
      if (hTier >= 3) {
        g.lineStyle(1.6, PALETTE.lanternWarm, 0.56 * fade);
        this.strokeRingFast(g, h.x, h.y, h.radius * 0.98, hazardRingLut);
        if (!isLow) {
          g.lineStyle(1.1, PALETTE.lanternWarm, 0.36 * fade);
          this.strokeRingFast(g, h.x, h.y, h.radius * 0.26, CIRCLE_LUT_10);
        }
      }
      if (hTier >= 4 && !isLow) {
        const tickRot = this.renderTime * 0.45 + h.id * 0.7;
        const tickCount = this.graphicsQuality === 'medium' ? 4 : 6;
        for (let k = 0; k < tickCount; k++) {
          const ka = tickRot + (k / tickCount) * Math.PI * 2;
          const cos = Math.cos(ka);
          const sin = Math.sin(ka);
          const r0 = h.radius * (k % 2 === 0 ? 0.86 : 0.91);
          const r1 = h.radius * 1.04;
          g.lineStyle(
            k % 2 === 0 ? 1.8 : 1.2,
            k % 2 === 0 ? 0xfff3d6 : PALETTE.lanternWarm,
            0.72 * fade,
          );
          g.lineBetween(h.x + cos * r0, h.y + sin * r0, h.x + cos * r1, h.y + sin * r1);
        }
        g.lineStyle(1.2, 0xfff3d6, 0.62 * fade);
        this.strokeRingFast(g, h.x, h.y, h.radius * 0.93, hazardRingLut);
      }

      // Small central bronze incense-burner seal dot
      g.fillStyle(PALETTE.inkBlack, 0.85 * fade);
      this.fillDiscFast(g, h.x, h.y, hTier >= 4 ? 8.5 : 7, CIRCLE_LUT_8);
      g.fillStyle(hTier >= 4 ? 0xfff3d6 : PALETTE.lanternWarm, 0.88 * fade);
      this.fillDiscFast(g, h.x, h.y, hTier >= 4 ? 4.4 : 3.6, CIRCLE_LUT_6);
      if (hTier >= 4 && !isLow) {
        this.drawFourPointStar(g, h.x, h.y, 7.5, PALETTE.lanternWarm, 0.84 * fade);
      }
    }

    // 2. Grounded enemy telegraphs, shadow_umbrella 130° shield arc, haste winds & elite crowns

    const isLow = this.graphicsQuality === 'low';
    const maxHasteRings =
      this.graphicsQuality === 'high'
        ? 10
        : this.graphicsQuality === 'medium'
          ? 7
          : 4;
    const maxHasteChevrons =
      this.graphicsQuality === 'high'
        ? 10
        : this.graphicsQuality === 'medium'
          ? 6
          : 3;
    const maxUmbrellaInnerArcs =
      this.graphicsQuality === 'high'
        ? 8
        : this.graphicsQuality === 'medium'
          ? 5
          : 0;
    const maxWatchmanPassiveRings =
      this.graphicsQuality === 'high'
        ? 7
        : this.graphicsQuality === 'medium'
          ? 4
          : 2;
    const maxFuseDecor =
      this.graphicsQuality === 'high'
        ? 2
        : this.graphicsQuality === 'medium'
          ? 1
          : 0;
    let drawnHasteRings = 0;
    let drawnHasteChevrons = 0;
    let drawnUmbrellaShields = 0;
    let drawnWatchmanPassive = 0;
    let drawnWatchmanTelegraphDecor = 0;
    let drawnFuseDecor = 0;
    const maxWatchmanTelegraphDecor = isLow || enemies.length >= 60 ? 0 : 4;
    let drawnEliteAffixOrnaments = 0;
    this.umbrellaFacingById.clear();
    this.activeReflectEnemyIds.clear();
    const maxEliteAffixOrnaments = isLow
      ? enemies.length >= 60
        ? 0
        : 4
      : this.graphicsQuality === 'medium'
        ? 12
        : 20;
    let bossEntity: EnemyEntity | null = null;
    const suppressTrashTelegraphsForDawn =
      !boss &&
      this.bossVictoryClimaxKind === 'ink_sea_lord' &&
      this.bossVictoryClimaxTimer > 0;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.hp <= 0) continue;
      if (suppressTrashTelegraphsForDawn && !e.isBoss) continue;

      if (e.isBoss) {
        bossEntity = e;
        if (e.kind === 'ink_sea_lord') {
          // Grounded abyssal ink-sea pool & phase-evolving ocean-sealing formation beneath Ink Sea Lord
          const phase = e.bossPhase ?? 1;
          const rot = this.renderTime * (phase >= 3 ? 1.8 : phase === 2 ? 1.25 : 0.75);
          g.fillStyle(PALETTE.nightInk, 0.36);
          this.fillDiscFast(g, e.x, e.y + 12, e.radius + 16);
          g.lineStyle(2.6, PALETTE.inkBlack, 0.68);
          this.strokeRingFast(g, e.x, e.y, e.radius + 12);
          g.lineStyle(1.4, phase >= 2 ? DANGER_VERMILION : PALETTE.lanternWarm, phase >= 2 ? 0.62 : 0.38);
          this.strokeRingFast(g, e.x, e.y, e.radius + 6);

          if (phase >= 2) {
            // Phase 2+: glowing crimson-ink fissures & outer segmented seal arcs
            g.lineStyle(2.4, DANGER_VERMILION, 0.66);
            for (let k = 0; k < 6; k++) {
              const a0 = rot + (k / 6) * Math.PI * 2;
              this.drawArcFast(g, e.x, e.y, e.radius + 20, a0, a0 + 0.52, 5);
            }
          }
          if (phase >= 3) {
            // Phase 3: Double crimson-gold ocean-sealing formation (双层赤金镇海法阵)
            const counterRot = -rot * 0.85;
            g.lineStyle(2.6, PALETTE.lanternWarm, 0.82);
            this.strokeRingFast(g, e.x, e.y, e.radius + 30);
            g.lineStyle(2.2, DANGER_VERMILION, 0.78);
            for (let k = 0; k < 8; k++) {
              const a0 = counterRot + (k / 8) * Math.PI * 2;
              this.drawArcFast(g, e.x, e.y, e.radius + 36, a0, a0 + 0.38, 4);
              const rx0 = e.x + Math.cos(a0) * (e.radius + 20);
              const ry0 = e.y + Math.sin(a0) * (e.radius + 20);
              const rx1 = e.x + Math.cos(a0) * (e.radius + 34);
              const ry1 = e.y + Math.sin(a0) * (e.radius + 34);
              g.lineBetween(rx0, ry0, rx1, ry1);
            }
            // Phase 3 Final Stretch (<= 20% HP): electric outer dawn-gold & vermilion climax arcs (zero earcut)
            if (e.maxHp > 0 && e.hp / e.maxHp <= 0.2) {
              const urg = this.isMotionReduced()
                ? 0.8
                : 0.55 + 0.45 * Math.sin(this.renderTime * 9.5);
              const outerR = e.radius + 45 + urg * 4;
              g.lineStyle(2.4, PALETTE.lanternWarm, 0.72 + 0.24 * urg);
              for (let k = 0; k < 4; k++) {
                const a0 = rot * 1.4 + k * (Math.PI * 0.5) + 0.22;
                this.drawArcFast(g, e.x, e.y, outerR, a0, a0 + 0.92, 5);
                const ca = rot * 1.4 + k * (Math.PI * 0.5);
                g.lineBetween(
                  e.x + Math.cos(ca) * (e.radius + 36),
                  e.y + Math.sin(ca) * (e.radius + 36),
                  e.x + Math.cos(ca) * (outerR + 8),
                  e.y + Math.sin(ca) * (outerR + 8),
                );
              }
            }
          }
          continue;
        }
        if (e.kind === 'thousand_lantern_pavilion') {
          // Grounded ink courtyard shadow & lantern ritual ring beneath Thousand Lantern Pavilion
          g.fillStyle(PALETTE.nightInk, 0.3);
          this.fillEllipseFast(g, e.x, e.y + 54, 152, 48);
          g.lineStyle(2.4, PALETTE.inkBlack, 0.52);
          this.strokeRingFast(g, e.x, e.y, e.radius + 10);
          g.lineStyle(1.4, PALETTE.lanternWarm, 0.45);
          this.strokeRingFast(g, e.x, e.y, e.radius + 6);
          if ((e.bossPhase ?? 1) >= 2) {
            const rot = this.renderTime * 1.45;
            g.lineStyle(2.8, PALETTE.inkBlack, 0.72);
            for (let k = 0; k < 8; k++) {
              const a0 = rot + (k / 8) * Math.PI * 2;
              this.drawArcFast(g, e.x, e.y, e.radius + 22, a0, a0 + 0.44, 5);
            }
            g.lineStyle(1.8, PALETTE.lanternWarm, 0.76);
            this.strokeRingFast(g, e.x, e.y, e.radius + 15);
          }
          continue;
        }
        // Grounded ink shadow & dark magistrate aura beneath floating Paper Judge (zero earcut, zero fillTriangle)
        g.fillStyle(PALETTE.nightInk, 0.32);
        this.fillShadowOvalRects(g, e.x, e.y + 56, 114, 38);
        g.lineStyle(2.4, PALETTE.inkBlack, 0.48);
        this.strokeRingFast(g, e.x, e.y, e.radius + 8);
        if ((e.bossPhase ?? 1) >= 2) {
          const rot = this.renderTime * 1.8;
          g.lineStyle(3.0, PALETTE.inkBlack, 0.72);
          for (let k = 0; k < 4; k++) {
            const a0 = rot + (k / 4) * Math.PI * 2;
            this.drawArcFast(g, e.x, e.y, e.radius + 16, a0, a0 + 0.95, 6);
          }
          g.lineStyle(1.6, PALETTE.lanternWarm, 0.65);
          this.strokeRingFast(g, e.x, e.y, e.radius + 12);
        }
        continue;
      }

      if (
        e.kind === 'shadow_umbrella' &&
        e.hp > 0 &&
        !(e.armorBreakTimer !== undefined && e.armorBreakTimer > 0)
      ) {
        this.umbrellaFacingById.set(e.id, e.facingAngle);
      }

      if (e.hp > 0 && e.affixes.length > 0 && e.affixes.includes('reflecting')) {
        this.activeReflectEnemyIds.add(e.id);
        const prevCd = this.prevReflectCooldownByEnemyId.get(e.id) ?? 0;
        const rawCd = e.reflectCooldown;
        const curCd =
          typeof rawCd === 'number' && Number.isFinite(rawCd) && rawCd > 0
            ? rawCd
            : 0;
        if (
          prevCd <= 0 &&
          curCd > 0 &&
          Number.isFinite(e.x) &&
          Number.isFinite(e.y) &&
          this.isWorldPointInCameraView(e.x, e.y, 48)
        ) {
          if (this.graphicsQuality !== 'low') {
            this.spawnInkBurst(e.x, e.y, 6, 0xd99b2e, 195, 0.52);
            const bounceAngle = player
              ? Math.atan2(player.y - e.y, player.x - e.x)
              : 0;
            this.spawnImpactSpark(
              'spell',
              e.x,
              e.y,
              Number.isFinite(bounceAngle) ? bounceAngle : 0,
              0xd99b2e,
              false,
            );
          }
          if (this.renderTime - this.lastReflectBounceCueAt >= 0.35) {
            this.lastReflectBounceCueAt = this.renderTime;
            const pos = this.clampCalloutToHudSafeViewport(
              e.x,
              e.y - e.radius - 16,
              48,
            );
            this.spawnFloatingText(
              pos.x,
              pos.y,
              '反弹',
              '#5E2C12',
              false,
              0.94,
              true,
              {
                enemyId: -1,
                amount: 0,
                isMajor: false,
                baseAlpha: 1.0,
                lifeSec: 0.72,
                vy: -26,
              },
            );
          }
        }
        this.prevReflectCooldownByEnemyId.set(e.id, curCd);
      }

      if (hasCamCull) {
        const reach =
          e.telegraphRadius > e.radius
            ? e.telegraphRadius + 10
            : e.kind === 'crow_flock' && e.aiState === 'telegraph'
              ? 180
              : (e.kind === 'ink_frog' ||
                    e.kind === 'folding_fan' ||
                    e.kind === 'paper_kite') &&
                  e.aiState === 'telegraph'
                ? e.radius + 100
                : e.kind === 'crow_flock' && e.aiState === 'charge'
                  ? e.radius + 54
                  : e.elite
                    ? e.radius + 38
                    : e.radius + 22;
        if (
          e.x + reach < viewMinX ||
          e.x - reach > viewMaxX ||
          e.y + reach < viewMinY ||
          e.y - reach > viewMaxY
        ) {
          continue;
        }
      }

      // Elite double ink-gold crown ring around base
      if (e.elite) {
        const er = e.radius + 6;
        if (this.graphicsQuality === 'high') {
          g.lineStyle(2.2, PALETTE.inkBlack, 0.78);
          this.strokeRingFast(g, e.x, e.y, er + 2.5, CIRCLE_LUT_8);
        }
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.92);
        this.strokeRingFast(g, e.x, e.y, er, CIRCLE_LUT_8);

        // Reflecting elite ring: 3-segment charge telegraph on ALL nights (N4+), vs N8+ jade fractured silence ring (zero earcut)
        if (
          e.hp > 0 &&
          e.affixes.length > 0 &&
          e.affixes.includes('reflecting')
        ) {
          const hasInnerAffixRing =
            e.affixes.includes('resilient') ||
            (!e.isSplitChild && e.affixes.includes('splitting'));
          const ringR = e.radius + (hasInnerAffixRing ? 20.5 : 14);
          const motionReduced = this.isMotionReduced();
          const silenceLeft = e.reflectSilenceTimer ?? 0;
          if (night >= MIDGAME_COUNTERPLAY_MIN_NIGHT && silenceLeft > 0) {
            const fadeAlpha =
              silenceLeft < 0.6 ? clamp(silenceLeft / 0.6, 0.25, 1) : 1;
            const rot = motionReduced ? 0 : this.renderTime * 0.45;
            g.lineStyle(2.6, 0x3fb8a8, 0.9 * fadeAlpha);
            for (let k = 0; k < 4; k++) {
              const a0 = rot + k * (Math.PI * 0.5) + 0.28;
              const a1 = a0 + 1.01;
              this.drawArcFast(g, e.x, e.y, ringR, a0, a1, 3);
            }
            if (!isLow) {
              // Subtle jade crack glints at the 4 gap centers (lineBetween only)
              g.lineStyle(1.5, 0x9ef0e2, 0.76 * fadeAlpha);
              for (let k = 0; k < 4; k++) {
                const ca = rot + k * (Math.PI * 0.5);
                const cos = Math.cos(ca);
                const sin = Math.sin(ca);
                g.lineBetween(
                  e.x + cos * (ringR - 3.4),
                  e.y + sin * (ringR - 3.4),
                  e.x + cos * (ringR + 3.4),
                  e.y + sin * (ringR + 3.4),
                );
              }
            }
          } else {
            const hits = e.reflectHitCount;
            const segStep = (Math.PI * 2) / 3;
            const halfSpan = (48 * Math.PI) / 180; // 96° arc per segment, 24° clear gap
            const warnPulse = motionReduced
              ? 0.92
              : 0.74 + Math.sin(this.renderTime * 18) * 0.24;
            for (let k = 0; k < 3; k++) {
              const midA = -Math.PI * 0.5 + k * segStep;
              const a0 = midA - halfSpan;
              const a1 = midA + halfSpan;
              const px = e.x + Math.cos(midA) * ringR;
              const py = e.y + Math.sin(midA) * ringR;
              if (hits >= 2 && k < 2) {
                g.lineStyle(3.4, DANGER_VERMILION, warnPulse);
                this.drawArcFast(g, e.x, e.y, ringR, a0, a1, 4);
                if (!isLow) {
                  g.lineStyle(1.4, PALETTE.lanternWarm, warnPulse * 0.92);
                  this.drawArcFast(g, e.x, e.y, ringR - 1.7, a0 + 0.06, a1 - 0.06, 3);
                }
                g.fillStyle(DANGER_VERMILION, warnPulse);
                g.fillRect(px - 3.5, py - 3.5, 7, 7);
                g.fillStyle(0xfff0b8, 0.96);
                g.fillRect(px - 1.8, py - 1.8, 3.6, 3.6);
              } else if (hits === 1 && k === 0) {
                g.lineStyle(3.0, PALETTE.lanternWarm, 0.94);
                this.drawArcFast(g, e.x, e.y, ringR, a0, a1, 4);
                g.fillStyle(0xffe08a, 0.96);
                g.fillRect(px - 3, py - 3, 6, 6);
              } else {
                g.lineStyle(2.2, 0x9e7d45, hits === 0 ? 0.58 : 0.36);
                this.drawArcFast(g, e.x, e.y, ringR, a0, a1, 3);
                if (!isLow) {
                  g.fillStyle(0x8c6d3b, hits === 0 ? 0.72 : 0.46);
                  g.fillRect(px - 2.4, py - 2.4, 4.8, 4.8);
                }
              }
            }
            if (hits >= 2) {
              const outerR = motionReduced
                ? ringR + 4.5
                : ringR + 4.0 + Math.sin(this.renderTime * 18) * 1.4;
              g.lineStyle(
                1.5,
                DANGER_VERMILION,
                motionReduced ? 0.78 : warnPulse * 0.85,
              );
              this.strokeRingFast(g, e.x, e.y, outerR, CIRCLE_LUT_12);
            }
          }
        }

        // Distinct zero-earcut battlefield tells for Resilient (玄铁四弧), Splitting (双核裂珠) & Swift (墨风尾羽) elites
        if (
          e.hp > 0 &&
          e.affixes.length > 0 &&
          drawnEliteAffixOrnaments < maxEliteAffixOrnaments
        ) {
          const motionReduced = this.isMotionReduced();
          let drewAffixVisual = false;

          // 1) Resilient (厚甲): 4 heavy iron-bronze octagonal shield brackets (fracture outward when armor-broken!)
          if (e.affixes.includes('resilient')) {
            drewAffixVisual = true;
            const broken = (e.armorBreakTimer ?? 0) > 0;
            const shieldR = e.radius + (broken ? 15.5 : 13);
            if (isLow) {
              // Ultra-light 4 tangent shield bars on low quality to stay strictly inside 110-swarm cmd buffer budget
              const barHalf = broken ? 4.2 : 6.0;
              g.lineStyle(broken ? 1.8 : 2.6, broken ? 0xf3c96b : 0x2a2d33, 0.88);
              g.lineBetween(e.x - barHalf, e.y - shieldR, e.x + barHalf, e.y - shieldR);
              g.lineBetween(e.x - barHalf, e.y + shieldR, e.x + barHalf, e.y + shieldR);
              g.lineBetween(e.x - shieldR, e.y - barHalf, e.x - shieldR, e.y + barHalf);
              g.lineBetween(e.x + shieldR, e.y - barHalf, e.x + shieldR, e.y + barHalf);
            } else {
              const halfArc = broken ? 0.28 : 0.44;
              if (broken) {
                g.lineStyle(2.2, 0xf3c96b, 0.9);
                for (let k = 0; k < 4; k++) {
                  const mid = k * (Math.PI * 0.5) + 0.14;
                  this.drawArcFast(g, e.x, e.y, shieldR, mid - halfArc, mid + halfArc, 2);
                }
              } else {
                g.lineStyle(3.4, 0x2a2d33, 0.92);
                for (let k = 0; k < 4; k++) {
                  const mid = k * (Math.PI * 0.5);
                  this.drawArcFast(g, e.x, e.y, shieldR, mid - halfArc, mid + halfArc, 2);
                }
                g.lineStyle(1.6, 0xcad6de, 0.86);
                for (let k = 0; k < 4; k++) {
                  const mid = k * (Math.PI * 0.5);
                  this.drawArcFast(
                    g,
                    e.x,
                    e.y,
                    shieldR - 1.7,
                    mid - halfArc + 0.06,
                    mid + halfArc - 0.06,
                    2,
                  );
                }
              }
            }
          }

          // 2) Splitting (分裂): twin opposing orbiting ink-violet core beads (excluded on split children 1:1 with CombatSim)
          if (!e.isSplitChild && e.affixes.includes('splitting')) {
            drewAffixVisual = true;
            const orbitR = e.radius + 14.5;
            const baseA = motionReduced ? 0.4 : this.renderTime * 1.65 + (e.id % 11) * 0.57;
            const cos0 = Math.cos(baseA);
            const sin0 = Math.sin(baseA);
            const b1x = e.x + cos0 * orbitR;
            const b1y = e.y + sin0 * orbitR;
            const b2x = e.x - cos0 * orbitR;
            const b2y = e.y - sin0 * orbitR;
            if (isLow) {
              g.fillStyle(0x3a2a5c, 0.92);
              g.fillRect(b1x - 3.2, b1y - 3.2, 6.4, 6.4);
              g.fillRect(b2x - 3.2, b2y - 3.2, 6.4, 6.4);
            } else {
              g.fillStyle(0x3a2a5c, 0.94);
              this.fillDiscFast(g, b1x, b1y, 4.8, CIRCLE_LUT_6);
              this.fillDiscFast(g, b2x, b2y, 4.8, CIRCLE_LUT_6);
              g.fillStyle(0xf0e4ff, 0.96);
              g.fillRect(b1x - 1.7, b1y - 1.7, 3.4, 3.4);
              g.fillRect(b2x - 1.7, b2y - 1.7, 3.4, 3.4);
              g.lineStyle(1.2, 0x6f57a0, 0.54);
              g.lineBetween(
                e.x + cos0 * (e.radius + 5),
                e.y + sin0 * (e.radius + 5),
                b1x,
                b1y,
              );
              g.lineBetween(
                e.x - cos0 * (e.radius + 5),
                e.y - sin0 * (e.radius + 5),
                b2x,
                b2y,
              );
            }
          }

          // 3) Swift (疾行): swept slate-jade ink-wind slipstream chevrons trailing behind motion direction
          if (e.affixes.includes('swift')) {
            drewAffixVisual = true;
            const spdSq = e.vx * e.vx + e.vy * e.vy;
            let nx: number;
            let ny: number;
            if (spdSq > 400) {
              const invSpd = 1 / Math.sqrt(spdSq);
              nx = e.vx * invSpd;
              ny = e.vy * invSpd;
            } else {
              nx = Math.cos(e.facingAngle);
              ny = Math.sin(e.facingAngle);
            }
            const pulse = motionReduced
              ? 0
              : Math.sin(this.renderTime * 14 + e.id * 1.3) * 1.8;
            const chevronCount = isLow ? 1 : 2;
            for (let c = 0; c < chevronCount; c++) {
              const backDist = e.radius + 14 + c * 9 + pulse;
              const bx = e.x - nx * backDist;
              const by = e.y - ny * backDist;
              const wing = 8.5 - c * 1.4;
              const tipX = bx - nx * 8.5;
              const tipY = by - ny * 8.5;
              g.lineStyle(c === 0 ? 2.4 : 1.7, c === 0 ? 0x52b8a8 : PALETTE.inkBlack, c === 0 ? 0.9 : 0.62);
              g.lineBetween(bx - ny * wing, by + nx * wing, tipX, tipY);
              g.lineBetween(bx + ny * wing, by - nx * wing, tipX, tipY);
            }
          }

          if (drewAffixVisual) {
            drawnEliteAffixOrnaments += 1;
          }
        }
      }

      // Hasted enemies buffed by night_watchman gong: quality-capped golden ink-wind halo & wake chevron
      if (e.hasteTimer > 0) {
        if (drawnHasteRings < maxHasteRings) {
          drawnHasteRings += 1;
          const pulse = 0.45 + Math.sin(this.renderTime * 16 + e.id) * 0.2;
          g.lineStyle(1.8, PALETTE.lanternWarm, pulse);
          this.strokeRingFast(g, e.x, e.y, e.radius + 4, CIRCLE_LUT_8);
        }
        if (drawnHasteChevrons < maxHasteChevrons) {
          const spdSq = e.vx * e.vx + e.vy * e.vy;
          if (spdSq > 1225) {
            drawnHasteChevrons += 1;
            const invSpd = 1 / Math.sqrt(spdSq);
            const nx = e.vx * invSpd;
            const ny = e.vy * invSpd;
            const bx = e.x - nx * (e.radius + 8);
            const by = e.y - ny * (e.radius + 8);
            g.lineStyle(1.8, PALETTE.lanternWarm, 0.55);
            g.lineBetween(bx - ny * 6, by + nx * 6, bx - nx * 9, by - ny * 9);
            g.lineBetween(bx + ny * 6, by - nx * 6, bx - nx * 9, by - ny * 9);
          }
        }
      }

      switch (e.kind) {
        case 'shadow_umbrella': {
          // Crisp 130° front dark ink-paper oil-umbrella shield arc (splits into gold fractured arcs when armor-broken; flashes ivory-gold on frontal block!)
          drawnUmbrellaShields += 1;
          const shieldR = e.radius + 7;
          const a0 = e.facingAngle - SHADOW_SHIELD_HALF_RAD;
          const a1 = e.facingAngle + SHADOW_SHIELD_HALF_RAD;
          const isUmbrellaBroken =
            e.armorBreakTimer !== undefined && e.armorBreakTimer > 0;
          if (isUmbrellaBroken) {
            // Fractured antique-gold split arcs signal the 130° shield is cracked open by Breaker Lantern
            const splitGap = 0.24;
            g.lineStyle(3.2, 0xe38b3c, 0.88);
            this.drawArcFast(g, e.x, e.y, shieldR + 2, a0, e.facingAngle - splitGap, 3);
            this.drawArcFast(g, e.x, e.y, shieldR + 2, e.facingAngle + splitGap, a1, 3);
          } else {
            const blockFlashRem = this.umbrellaBlockFlashTimers.get(e.id) ?? 0;
            if (isLow || drawnUmbrellaShields > maxUmbrellaInnerArcs) {
              g.lineStyle(6.0, PALETTE.inkBlack, 0.9);
              this.drawArcFast(g, e.x, e.y, shieldR, a0, a1, 4);
            } else {
              g.lineStyle(5.2, PALETTE.inkBlack, 0.86);
              this.drawArcFast(g, e.x, e.y, shieldR, a0, a1, 4);
              g.lineStyle(1.8, PALETTE.ricePaper, 0.85);
              this.drawArcFast(g, e.x, e.y, shieldR - 2.5, a0 + 0.06, a1 - 0.06, 4);
            }
            if (blockFlashRem > 0) {
              const bf = clamp(
                blockFlashRem / ArenaRenderer.UMBRELLA_BLOCK_FLASH_DURATION,
                0,
                1,
              );
              g.lineStyle(3.2, 0xc98a22, 0.94 * bf);
              this.drawArcFast(g, e.x, e.y, shieldR + 1.5, a0 + 0.06, a1 - 0.06, 4);
              if (!isLow) {
                const rippleR = shieldR + 4 + (1 - bf) * 8;
                g.lineStyle(2.2, 0xfff3d6, 0.9 * bf);
                this.drawArcFast(g, e.x, e.y, shieldR + 0.5, a0 + 0.1, a1 - 0.1, 4);
                g.lineStyle(2.0, 0xb07218, 0.85 * bf);
                this.drawArcFast(g, e.x, e.y, rippleR, a0 + 0.14, a1 - 0.14, 4);
              }
            }
          }
          break;
        }

        case 'lantern_ghost': {
          // Lantern Ghost fuse: unmistakable vermilion-outlined danger blast ring filling as fuse counts down!
          if (e.aiState === 'fuse' && e.telegraphRadius > 0) {
            const pct = clamp(1 - e.aiTimer / LANTERN_GHOST_FUSE_SEC, 0, 1);
            const motionReduced = this.isMotionReduced();
            const blink = motionReduced
              ? 0.88
              : 0.72 + Math.sin(this.renderTime * 36) * 0.26;
            const fillR = e.telegraphRadius * (0.2 + pct * 0.8);
            const ghostFillLut = isLow ? CIRCLE_LUT_8 : CIRCLE_LUT_10;
            const ghostRingLut = isLow ? CIRCLE_LUT_10 : CIRCLE_LUT_12;
            g.fillStyle(DANGER_VERMILION, 0.08 + pct * 0.16);
            this.fillDiscFast(g, e.x, e.y, fillR, ghostFillLut);
            g.lineStyle(2.6, DANGER_VERMILION, blink);
            this.strokeRingFast(g, e.x, e.y, e.telegraphRadius, ghostRingLut);
            drawnFuseDecor += 1;
            const showDecor = drawnFuseDecor <= maxFuseDecor;
            if (showDecor) {
              g.lineStyle(1.4, 0xffe4d6, blink * 0.75);
              this.strokeRingFast(g, e.x, e.y, fillR, CIRCLE_LUT_10);
            }

            // N8+ 「借火清场」 opportunity cue: warm lantern-gold 4-way outer arcs (capped decor under heavy swarm)
            if (night >= MIDGAME_COUNTERPLAY_MIN_NIGHT && (showDecor || !isLow)) {
              const goldR = e.telegraphRadius + 5;
              const rot = motionReduced ? 0 : this.renderTime * 1.1;
              const goldAlpha = motionReduced
                ? 0.88
                : 0.78 + Math.sin(this.renderTime * 16) * 0.18;
              g.lineStyle(2.4, PALETTE.lanternWarm, goldAlpha);
              if (showDecor) {
                for (let k = 0; k < 4; k++) {
                  const a0 = rot + k * (Math.PI * 0.5) + 0.24;
                  const a1 = a0 + 1.09;
                  this.drawArcFast(g, e.x, e.y, goldR, a0, a1, 3);
                }
              } else {
                this.strokeRingFast(g, e.x, e.y, goldR, CIRCLE_LUT_10);
              }
            }
          }
          break;
        }

        case 'inkstone_golem': {
          // Inkstone Golem slam telegraph: expanding vermilion-outlined heavy slam warning ring + radial seismic cracks
          if (e.aiState === 'telegraph' && e.telegraphRadius > 0) {
            const pct = clamp(1 - e.aiTimer / INKSTONE_SLAM_TELEGRAPH_SEC, 0, 1);
            const fillR = e.telegraphRadius * (0.25 + pct * 0.75);
            const golemLut = isLow ? CIRCLE_LUT_10 : CIRCLE_LUT_12;
            g.fillStyle(DANGER_VERMILION, 0.07 + pct * 0.15);
            this.fillDiscFast(g, e.x, e.y, fillR, golemLut);
            g.lineStyle(3.0, DANGER_VERMILION, 0.9);
            this.strokeRingFast(g, e.x, e.y, e.telegraphRadius, golemLut);
            if (!isLow) {
              g.lineStyle(1.8, PALETTE.inkBlack, 0.55);
              this.strokeRingFast(g, e.x, e.y, fillR, CIRCLE_LUT_10);
              const crackIn = e.radius + 6;
              if (fillR > crackIn + 8) {
                g.lineStyle(2.0, PALETTE.inkBlack, 0.4 + pct * 0.34);
                for (let c = 0; c < 4; c++) {
                  const ca = 0.45 + c * (Math.PI * 0.5) + (e.id % 5) * 0.12;
                  const cos = Math.cos(ca);
                  const sin = Math.sin(ca);
                  g.lineBetween(
                    e.x + cos * crackIn,
                    e.y + sin * crackIn,
                    e.x + cos * fillR,
                    e.y + sin * fillR,
                  );
                }
              }
            }
          }
          break;
        }

        case 'paper_kite': {
          // Paper Kite aim telegraph: converging vermilion aiming gleam + N4+ elite 3-way fan aim preview rays
          if (e.aiState === 'telegraph') {
            const pct = clamp(1 - e.aiTimer / PAPER_KITE_TELEGRAPH_SEC, 0, 1);
            const ax = e.x + e.chargeDirX * (e.radius + 9);
            const ay = e.y + e.chargeDirY * (e.radius + 9);
            const ringR = Math.max(3, 14 * (1 - pct));
            g.lineStyle(2.0, DANGER_VERMILION, 0.92);
            this.strokeRingFast(g, ax, ay, ringR, CIRCLE_LUT_8);
            g.fillStyle(0xffe7c8, 0.95);
            g.fillRect(ax - 2.6, ay - 2.6, 5.2, 5.2);

            const isEliteFan = e.elite && night >= PAPER_KITE_ELITE_MIN_NIGHT;
            if (isEliteFan || !isLow) {
              const baseAim = Math.atan2(e.chargeDirY, e.chargeDirX);
              const rayCount = isEliteFan ? 3 : 1;
              const r0 = e.radius + 10;
              const r1 = r0 + (isEliteFan ? 38 + pct * 28 : 30 + pct * 22);
              g.lineStyle(isEliteFan ? 1.8 : 1.5, DANGER_VERMILION, 0.42 + pct * 0.42);
              for (let r = 0; r < rayCount; r++) {
                const ang =
                  rayCount > 1
                    ? baseAim + (r - 1) * PAPER_KITE_ELITE_SPREAD_RAD
                    : baseAim;
                g.lineBetween(
                  e.x + Math.cos(ang) * r0,
                  e.y + Math.sin(ang) * r0,
                  e.x + Math.cos(ang) * r1,
                  e.y + Math.sin(ang) * r1,
                );
              }
            }
          }
          break;
        }

        case 'crow_flock': {
          // Crow Flock dive telegraph (ink dashed line) + live dive slipstream wind streaks during charge
          if (e.aiState === 'telegraph') {
            const dashCount = isLow ? 3 : 5;
            const step = 32;
            g.lineStyle(2.0, PALETTE.inkBlack, 0.42);
            for (let d = 0; d < dashCount; d++) {
              const s0 = e.radius + 6 + d * step;
              const s1 = s0 + 16;
              g.lineBetween(
                e.x + e.chargeDirX * s0,
                e.y + e.chargeDirY * s0,
                e.x + e.chargeDirX * s1,
                e.y + e.chargeDirY * s1,
              );
            }
          } else if (e.aiState === 'charge' && !isLow) {
            const backX = -e.chargeDirX;
            const backY = -e.chargeDirY;
            const perpX = -e.chargeDirY;
            const perpY = e.chargeDirX;
            const lat = e.radius * 0.56;
            const tailStart = e.radius * 0.7;
            const tailEnd = e.radius + 34;
            g.lineStyle(1.8, PALETTE.inkBlack, 0.42);
            g.lineBetween(
              e.x + backX * tailStart + perpX * lat,
              e.y + backY * tailStart + perpY * lat,
              e.x + backX * tailEnd + perpX * (lat * 1.15),
              e.y + backY * tailEnd + perpY * (lat * 1.15),
            );
            g.lineBetween(
              e.x + backX * tailStart - perpX * lat,
              e.y + backY * tailStart - perpY * lat,
              e.x + backX * tailEnd - perpX * (lat * 1.15),
              e.y + backY * tailEnd - perpY * (lat * 1.15),
            );
            g.lineStyle(1.4, 0x59666e, 0.34);
            g.lineBetween(
              e.x + backX * (tailStart + 4),
              e.y + backY * (tailStart + 4),
              e.x + backX * (tailEnd + 10),
              e.y + backY * (tailEnd + 10),
            );
          }
          break;
        }

        case 'ink_frog': {
          // Ink Frog crouch-to-leap telegraph & airborne leap shadow (zero earcut)
          if (e.aiState === 'telegraph') {
            const pct = clamp(1 - e.aiTimer / INK_FROG_TELEGRAPH_SEC, 0, 1);
            const ringR = e.radius + 8 - pct * 6;
            g.lineStyle(2.0, PALETTE.inkBlack, 0.48 + pct * 0.34);
            this.strokeRingFast(g, e.x, e.y, ringR, CIRCLE_LUT_12);
            const dashCount = isLow ? 2 : 3;
            const step = 26;
            g.lineStyle(2.2, DANGER_VERMILION, 0.52 + pct * 0.35);
            for (let d = 0; d < dashCount; d++) {
              const s0 = e.radius + 5 + d * step;
              const s1 = s0 + 14;
              g.lineBetween(
                e.x + e.chargeDirX * s0,
                e.y + e.chargeDirY * s0,
                e.x + e.chargeDirX * s1,
                e.y + e.chargeDirY * s1,
              );
            }
          } else if (e.aiState === 'charge') {
            const leapPct = clamp(1 - e.aiTimer / INK_FROG_LEAP_SEC, 0, 1);
            const arc = Math.sin(leapPct * Math.PI);
            const shadowR = e.radius * (0.84 - arc * 0.24);
            g.fillStyle(PALETTE.nightInk, 0.22 + (1 - arc) * 0.14);
            this.fillDiscFast(g, e.x, e.y + 4, shadowR, CIRCLE_LUT_10);
            if (!isLow) {
              g.lineStyle(1.4, PALETTE.inkBlack, 0.26 * (1 - arc * 0.45));
              this.strokeRingFast(g, e.x, e.y + 4, shadowR + 2.5, CIRCLE_LUT_10);
            }
          }
          break;
        }

        case 'folding_fan': {
          // Folding Fan dart spread telegraph: 3 aim rays (normal) or 5 aim rays (N4+ elite), 1:1 with CombatSim (zero earcut)
          if (e.aiState === 'telegraph') {
            const pct = clamp(1 - e.aiTimer / FOLDING_FAN_TELEGRAPH_SEC, 0, 1);
            const baseA = Math.atan2(e.chargeDirY, e.chargeDirX);
            const isEliteSpread =
              e.elite && night >= FOLDING_FAN_ELITE_MIN_NIGHT;
            const shotCount = isEliteSpread ? 5 : 3;
            const halfSpan = (shotCount - 1) * 0.5;
            const spreadStep = isEliteSpread
              ? FOLDING_FAN_ELITE_SPREAD_RAD
              : FOLDING_FAN_SPREAD_RAD;
            const rayLen = 42 + pct * 44;
            g.lineStyle(
              isEliteSpread ? 2.0 : 1.8,
              DANGER_VERMILION,
              0.38 + pct * 0.48,
            );
            for (let s = 0; s < shotCount; s++) {
              const a = baseA + (s - halfSpan) * spreadStep;
              const cos = Math.cos(a);
              const sin = Math.sin(a);
              g.lineBetween(
                e.x + cos * (e.radius + 4),
                e.y + sin * (e.radius + 4),
                e.x + cos * (e.radius + rayLen),
                e.y + sin * (e.radius + rayLen),
              );
            }
            const gleamX = e.x + Math.cos(baseA) * (e.radius + 7);
            const gleamY = e.y + Math.sin(baseA) * (e.radius + 7);
            g.fillStyle(0xffe7c8, 0.92);
            g.fillRect(gleamX - 2.6, gleamY - 2.6, 5.2, 5.2);
          }
          break;
        }

        case 'night_watchman': {
          // Night Watchman: gentle bronze-gold rhythmic ring (+ 240px gong preview during telegraph)
          if (drawnWatchmanPassive < maxWatchmanPassiveRings) {
            drawnWatchmanPassive += 1;
            const breath = 0.25 + Math.sin(this.renderTime * 4.5 + e.id) * 0.1;
            g.lineStyle(1.6, 0xd9a72b, breath);
            this.strokeRingFast(g, e.x, e.y, e.radius + 9, CIRCLE_LUT_8);
          }
          if (e.aiState === 'telegraph' && e.telegraphRadius > 0) {
            const pct = clamp(1 - e.aiTimer / WATCHMAN_GONG_TELEGRAPH_SEC, 0, 1);
            g.lineStyle(2.2, PALETTE.lanternWarm, 0.55 + pct * 0.25);
            this.strokeRingFast(
              g,
              e.x,
              e.y,
              e.telegraphRadius * (0.4 + pct * 0.6),
              CIRCLE_LUT_12,
            );
            if (drawnWatchmanTelegraphDecor < maxWatchmanTelegraphDecor) {
              drawnWatchmanTelegraphDecor += 1;
              // Full 240px bronze target haste-zone boundary + 4 cardinal gong resonance ticks
              g.lineStyle(1.6, 0xd9a72b, 0.3 + pct * 0.28);
              this.strokeRingFast(g, e.x, e.y, e.telegraphRadius, CIRCLE_LUT_12);
              const rIn = e.telegraphRadius - 8;
              const rOut = e.telegraphRadius + 4;
              g.lineStyle(1.8, PALETTE.lanternWarm, 0.5 + pct * 0.3);
              g.lineBetween(e.x, e.y - rIn, e.x, e.y - rOut);
              g.lineBetween(e.x, e.y + rIn, e.x, e.y + rOut);
              g.lineBetween(e.x - rIn, e.y, e.x - rOut, e.y);
              g.lineBetween(e.x + rIn, e.y, e.x + rOut, e.y);
            }
          }
          break;
        }

        default:
          break;
      }
    }

    if (this.prevReflectCooldownByEnemyId.size > this.activeReflectEnemyIds.size) {
      if (this.activeReflectEnemyIds.size === 0) {
        this.prevReflectCooldownByEnemyId.clear();
      } else {
        for (const id of this.prevReflectCooldownByEnemyId.keys()) {
          if (!this.activeReflectEnemyIds.has(id)) {
            this.prevReflectCooldownByEnemyId.delete(id);
          }
        }
      }
    }

    // 3. Dedicated Boss telegraphs (pillars, cinder zones, vermilion/gold aim rays, Verdict/Ring/Summon halos, Phase 2 aura)
    if (boss && bossEntity) {
      // 0a. Symmetrical Arena Lantern Pillar pedestals & ground charge halos (Thousand Lantern Pavilion)
      if (boss.pillars && boss.pillars.length > 0) {
        this.drawBossLanternPillarBases(
          g,
          boss.pillars,
          hasCamCull,
          viewMinX,
          viewMaxX,
          viewMinY,
          viewMaxY,
        );
      }

      // 0b. Ground Cinder Zones / Paper Judge Lamp 7+ 「朱砂勾印」 delayed seal zone
      if (boss.zones && boss.zones.length > 0) {
        this.drawBossTelemetryZones(
          g,
          boss.zones,
          hasCamCull,
          viewMinX,
          viewMaxX,
          viewMinY,
          viewMaxY,
          boss.bossId === 'paper_judge',
        );
      }

      // 0b2. Night 20 Ink Sea Lord Lamp 7+ 「墨印裂界」 alternating inner_safe / outer_safe annulus
      if (
        boss.bossId === 'ink_sea_lord' &&
        boss.ringSafeMode !== undefined &&
        typeof boss.ringSafeBoundaryRadius === 'number' &&
        Number.isFinite(boss.ringSafeBoundaryRadius) &&
        boss.ringSafeBoundaryRadius > 0
      ) {
        this.drawInkSeaSealCollapseRing(g, boss);
      }

      // 0b3. Night 14 Thousand Lantern Pavilion Lamp 7+ pillar spin-reversal warm-gold pulse ring
      if (
        boss.bossId === 'thousand_lantern_pavilion' &&
        this.pavilionSpinFlipTimer > 0
      ) {
        const flipFrac = clamp(
          this.pavilionSpinFlipTimer / this.pavilionSpinFlipDuration,
          0,
          1,
        );
        const expand = 1 - flipFrac;
        const spinDir = boss.pillarSpinDir ?? 1;
        const ringR = bossEntity.radius + 26 + expand * 110;
        g.lineStyle(3.6 * flipFrac + 1.0, PALETTE.lanternWarm, flipFrac * 0.92);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, ringR);
        g.lineStyle(1.8 * flipFrac + 0.5, 0xfff3d6, flipFrac * 0.84);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, ringR * 0.88);
        if (this.graphicsQuality !== 'low') {
          const rotOffset = this.isMotionReduced() ? 0 : expand * spinDir * 0.55;
          for (let k = 0; k < 4; k++) {
            const a = k * (Math.PI * 0.5) + rotOffset;
            const tipX = bossEntity.x + Math.cos(a) * ringR;
            const tipY = bossEntity.y + Math.sin(a) * ringR;
            const tangA = a + spinDir * (Math.PI * 0.5);
            const tCos = Math.cos(tangA);
            const tSin = Math.sin(tangA);
            const rCos = Math.cos(a);
            const rSin = Math.sin(a);
            g.lineStyle(2.2 * flipFrac + 0.6, 0xfff3d6, flipFrac * 0.88);
            g.lineBetween(tipX, tipY, tipX - tCos * 14 + rCos * 6, tipY - tSin * 14 + rSin * 6);
            g.lineBetween(tipX, tipY, tipX - tCos * 14 - rCos * 6, tipY - tSin * 14 - rSin * 6);
          }
        }
      }

      // 0c. Paper Judge 0.42s first-sighting ink-descent floor ripples (ink + warm gold, zero red)
      if (boss.bossId === 'paper_judge' && this.paperJudgeEntranceTimer > 0) {
        const entT = clamp(
          1 - this.paperJudgeEntranceTimer / this.paperJudgeEntranceDuration,
          0,
          1,
        );
        const easeOut = 1 - (1 - entT) * (1 - entT) * (1 - entT);
        const fade = 1 - entT * 0.85;
        const outerR = bossEntity.radius * (0.48 + easeOut * 1.48);
        const innerR = outerR * 0.68;
        g.fillStyle(PALETTE.nightInk, 0.22 * fade);
        this.fillDiscFast(g, bossEntity.x, bossEntity.y, outerR * 0.9, CIRCLE_LUT_12);
        g.lineStyle(4.0 * fade + 1.0, PALETTE.inkBlack, 0.86 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, outerR);
        g.lineStyle(2.0 * fade + 0.6, PALETTE.lanternWarm, 0.72 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, innerR);
      }

      // 0d. Ink Sea Lord 0.55s abyssal ink-well emergence ripples (deep ink + warm gold, zero red)
      // 0b. Night 14 Pavilion & Night 20 Ink Sea Lord emergence courtyard ripples
      if (
        boss.bossId === 'thousand_lantern_pavilion' &&
        this.pavilionEntranceTimer > 0
      ) {
        const entP =
          1 -
          clamp(this.pavilionEntranceTimer / this.pavilionEntranceDuration, 0, 1);
        const easeOut = 1 - Math.pow(1 - entP, 3);
        const fade = 1 - entP;
        const outerR = bossEntity.radius * (0.65 + easeOut * 1.65);
        g.fillStyle(PALETTE.lanternWarm, 0.16 * fade);
        this.fillDiscFast(g, bossEntity.x, bossEntity.y, outerR * 0.88, CIRCLE_LUT_12);
        g.lineStyle(3.8 * fade + 1.0, PALETTE.inkBlack, 0.85 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, outerR);
        g.lineStyle(2.2 * fade + 0.8, PALETTE.lanternWarm, 0.85 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, outerR * 0.72);
      }
      if (boss.bossId === 'ink_sea_lord' && this.inkSeaEntranceTimer > 0) {
        const entT = clamp(
          1 - this.inkSeaEntranceTimer / this.inkSeaEntranceDuration,
          0,
          1,
        );
        const easeOut = 1 - (1 - entT) * (1 - entT) * (1 - entT);
        const fade = 1 - entT * 0.86;
        const outerR = bossEntity.radius * (0.6 + easeOut * 1.75);
        const midR = outerR * 0.72;
        g.fillStyle(PALETTE.nightInk, 0.28 * fade);
        this.fillDiscFast(g, bossEntity.x, bossEntity.y, outerR * 0.92, CIRCLE_LUT_12);
        g.lineStyle(4.8 * fade + 1.2, PALETTE.inkBlack, 0.9 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, outerR);
        g.lineStyle(2.4 * fade + 0.8, PALETTE.lanternWarm, 0.78 * fade);
        this.strokeRingFast(g, bossEntity.x, bossEntity.y, midR);
      }

      // A. Vermilion / red-gold aim lines (Paper Judge fan_barrage/ink_verdict_cross, Thousand Lantern Pavilion crossbeams/carousel_sweep & Ink Sea Lord tendril cross)
      if (boss.aimLines.length > 0) {
        const isPaperJudge = boss.bossId === 'paper_judge';
        const isPaperJudgeCross =
          isPaperJudge && boss.attackKind === 'ink_verdict_cross';
        const isLanternBeams = boss.bossId === 'thousand_lantern_pavilion';
        const isInkSeaBeams = boss.bossId === 'ink_sea_lord';
        const isPaperJudgeWave2 = isPaperJudge && boss.attackKind === 'none';
        const isLanternWave2 = isLanternBeams && boss.attackKind === 'none';
        const isLanternCarousel =
          isLanternBeams &&
          (boss.attackKind === 'lantern_carousel_sweep' ||
            (isLanternWave2 && this.lastPavilionAimMode === 'carousel'));
        const isInkSeaWave2 = isInkSeaBeams && boss.attackKind === 'none';

        // Night 14 Lamp 7+ Carousel Sweep: gilded violet-gold tether lines connecting 4 pillars to Pavilion core
        if (isLanternCarousel && boss.pillars && boss.pillars.length > 0) {
          const isLow = this.graphicsQuality === 'low';
          const tetherAlpha = 0.55 + clamp(boss.aimLines[0].progress, 0, 1) * 0.4;
          for (let pi = 0; pi < boss.pillars.length; pi++) {
            const pil = boss.pillars[pi];
            g.lineStyle(isLow ? 2.4 : 4.2, PALETTE.lanternWarm, tetherAlpha * 0.52);
            g.lineBetween(bossEntity.x, bossEntity.y, pil.x, pil.y);
            if (!isLow) {
              g.lineStyle(1.8, 0xd8a8ff, tetherAlpha * 0.88);
              g.lineBetween(bossEntity.x, bossEntity.y, pil.x, pil.y);
            }
          }
          // Subtle core aura ring connecting the 4 tethers (zero earcut)
          g.lineStyle(2.4, PALETTE.lanternWarm, tetherAlpha * 0.82);
          this.strokeRingFast(g, bossEntity.x, bossEntity.y, bossEntity.radius + 10);
          if (!isLow) {
            g.lineStyle(1.4, 0xd8a8ff, tetherAlpha * 0.78);
            this.strokeRingFast(g, bossEntity.x, bossEntity.y, bossEntity.radius + 15);
          }
        }

        for (let i = 0; i < boss.aimLines.length; i++) {
          const ln = boss.aimLines[i];
          const p = clamp(ln.progress, 0, 1);

          if (isPaperJudgeCross) {
            const isLocked = p >= 0.55;
            const dx = ln.x2 - ln.x1;
            const dy = ln.y2 - ln.y1;
            const len = Math.hypot(dx, dy);
            const ux = len > 1e-4 ? dx / len : 1;
            const uy = len > 1e-4 ? dy / len : 0;
            const px = -uy;
            const py = ux;

            if (!isLocked) {
              // Tracking phase (< 55%): vermilion dashed orthogonal guides (zero fillCircle/fillTriangle)
              const trackT = clamp(p / 0.55, 0, 1);
              const dashAlpha = 0.28 + trackT * 0.42;
              g.lineStyle(1.1, DANGER_VERMILION, 0.1 + trackT * 0.12);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);

              g.lineStyle(1.8 + trackT * 1.0, DANGER_VERMILION, dashAlpha);
              const segCount = this.graphicsQuality === 'low' ? 6 : 8;
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.58 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.lineStyle(1.6, DANGER_VERMILION, dashAlpha);
              this.strokeRingFast(g, ln.x1, ln.y1, 3.6 + trackT * 1.8, CIRCLE_LUT_8);
            } else {
              // Locked phase (>= 55%): double solid vermilion + incandescent white-gold cross lock + lineBetween chevron feathers
              const lockT = clamp((p - 0.55) / 0.45, 0, 1);
              g.lineStyle(6.0 + lockT * 2.4, DANGER_VERMILION, 0.36 + lockT * 0.24);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.8 + lockT * 1.6, DANGER_VERMILION, 0.86 + lockT * 0.14);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(1.4 + lockT * 0.7, 0xfff3d6, 0.74 + lockT * 0.26);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);

              // Origin cinnabar-gold lock ring (zero fillCircle/fillTriangle)
              g.lineStyle(2.0, DANGER_VERMILION, 0.88 + lockT * 0.12);
              this.strokeRingFast(g, ln.x1, ln.y1, 6.0 + lockT * 2.4, CIRCLE_LUT_8);
              g.lineStyle(1.3, 0xfff3d6, 0.9);
              this.strokeRingFast(g, ln.x1, ln.y1, 3.0 + lockT * 1.0, CIRCLE_LUT_8);

              // Terminal arrow feathers via lineBetween (NEVER fillTriangle!)
              const featherBack = 15 + lockT * 4;
              const featherHalf = 8 + lockT * 2.5;
              const tipX = ln.x2;
              const tipY = ln.y2;
              const leftX = tipX - ux * featherBack + px * featherHalf;
              const leftY = tipY - uy * featherBack + py * featherHalf;
              const rightX = tipX - ux * featherBack - px * featherHalf;
              const rightY = tipY - uy * featherBack - py * featherHalf;
              g.lineStyle(2.6 + lockT * 0.8, DANGER_VERMILION, 0.92);
              g.lineBetween(tipX, tipY, leftX, leftY);
              g.lineBetween(tipX, tipY, rightX, rightY);
              g.lineStyle(1.3, 0xfff3d6, 0.92);
              g.lineBetween(tipX, tipY, leftX, leftY);
              g.lineBetween(tipX, tipY, rightX, rightY);
            }
            continue;
          }

          if (isPaperJudge) {
            const isLocked = isPaperJudgeWave2 || p >= 0.6;
            if (!isLocked) {
              // Tracking phase (< 60%): soft dashed translucent crimson guide lines (not yet locked)
              const trackT = clamp(p / 0.6, 0, 1);
              const dashAlpha = 0.22 + trackT * 0.34;
              g.lineStyle(1.0, DANGER_VERMILION, 0.08 + trackT * 0.09);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);

              g.lineStyle(1.4 + trackT * 0.8, DANGER_VERMILION, dashAlpha);
              const segCount = 7;
              const dx = ln.x2 - ln.x1;
              const dy = ln.y2 - ln.y1;
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.56 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.fillStyle(DANGER_VERMILION, dashAlpha);
              this.fillDiscFast(g, ln.x1, ln.y1, 2.2 + trackT * 1.4, CIRCLE_LUT_8);
            } else {
              // Locked phase (>= 60% or Phase 2 Wave 2): crisp double solid vermilion + incandescent ivory core
              const lockT = isPaperJudgeWave2 ? p : clamp((p - 0.6) / 0.4, 0, 1);
              g.lineStyle(4.8 + lockT * 2.2, DANGER_VERMILION, 0.34 + lockT * 0.24);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.4 + lockT * 1.5, DANGER_VERMILION, 0.82 + lockT * 0.16);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(1.25 + lockT * 0.55, 0xfff3d6, 0.64 + lockT * 0.34);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.fillStyle(DANGER_VERMILION, 0.86 + lockT * 0.12);
              this.fillDiscFast(g, ln.x1, ln.y1, 4.4 + lockT * 2.0, CIRCLE_LUT_8);
              g.fillStyle(0xfff3d6, 0.88 + lockT * 0.12);
              this.fillDiscFast(g, ln.x1, ln.y1, 2.0 + lockT * 1.0, CIRCLE_LUT_6);
            }
            continue;
          }

          if (isInkSeaBeams) {
            const isLocked = isInkSeaWave2 || p >= 0.55;
            if (!isLocked) {
              // Tracking phase (< 55%): dashed ink-backed crimson sightlines + clear origin anchor node
              const trackT = clamp(p / 0.55, 0, 1);
              const dashAlpha = 0.28 + trackT * 0.36;
              const segCount = 9;
              const dx = ln.x2 - ln.x1;
              const dy = ln.y2 - ln.y1;
              g.lineStyle(3.2 + trackT * 1.2, PALETTE.inkBlack, 0.26 + trackT * 0.22);
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.54 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.lineStyle(1.7 + trackT * 0.9, DANGER_VERMILION, dashAlpha);
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.54 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.fillStyle(PALETTE.inkBlack, 0.72);
              this.fillDiscFast(g, ln.x1, ln.y1, 5.2 + trackT * 2.0, CIRCLE_LUT_6);
              g.fillStyle(PALETTE.lanternWarm, 0.72 + trackT * 0.24);
              this.fillDiamondFast(g, ln.x1, ln.y1, 3.0 + trackT * 1.4);
            } else {
              // Locked phase (>= 55% or Phase 2/3 Wave 2): heavy ink outline + solid vermilion + incandescent ivory core
              const lockT = isInkSeaWave2 ? p : clamp((p - 0.55) / 0.45, 0, 1);
              g.lineStyle(6.0 + lockT * 2.4, PALETTE.inkBlack, 0.48 + lockT * 0.3);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.8 + lockT * 1.7, DANGER_VERMILION, 0.84 + lockT * 0.14);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(1.35 + lockT * 0.6, 0xfff3d6, 0.66 + lockT * 0.32);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.0, DANGER_VERMILION, 0.85 + lockT * 0.14);
              this.strokeRingFast(g, ln.x1, ln.y1, 7.5 + lockT * 3.0, CIRCLE_LUT_8);
              g.fillStyle(0xfff3d6, 0.9 + lockT * 0.1);
              this.fillDiamondFast(g, ln.x1, ln.y1, 3.6 + lockT * 1.4);
            }
            continue;
          }

          if (isLanternCarousel) {
            // Night 14 Lamp 7+ 「走马轮灯」 tangent sweep rays: ink backing + amber-gold + incandescent white core + spin-dir chevrons (zero earcut/fillTriangle)
            const dx = ln.x2 - ln.x1;
            const dy = ln.y2 - ln.y1;
            const len = Math.hypot(dx, dy);
            const ux = len > 1e-4 ? dx / len : 1;
            const uy = len > 1e-4 ? dy / len : 0;
            const px = -uy;
            const py = ux;
            const isLow = this.graphicsQuality === 'low';

            // Deep ink backing
            g.lineStyle(5.6 + p * 2.2, PALETTE.inkBlack, 0.48 + p * 0.3);
            g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
            // Amber-gold outer sweep
            g.lineStyle(2.8 + p * 1.6, PALETTE.lanternWarm, 0.82 + p * 0.16);
            g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
            // Incandescent white-gold core
            g.lineStyle(1.3 + p * 0.65, 0xfff3d6, 0.72 + p * 0.26);
            g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);

            // Pillar origin amber-gold lock ring (zero fillCircle/fillTriangle)
            g.lineStyle(2.2, PALETTE.lanternWarm, 0.88 + p * 0.12);
            this.strokeRingFast(g, ln.x1, ln.y1, 8.2 + p * 3.0, CIRCLE_LUT_8);
            if (!isLow) {
              g.lineStyle(1.4, 0xd8a8ff, 0.82);
              this.strokeRingFast(g, ln.x1, ln.y1, 12.0 + p * 3.2, CIRCLE_LUT_8);
            }

            // Directional tangential chevron feathers showing CW (+1) vs CCW (-1) orbit spin along the ring edge
            const chevronMarks = isLow ? 1 : 2;
            for (let m = 0; m < chevronMarks; m++) {
              const frac = m === 0 ? 0.24 : 0.62;
              const tipX = ln.x1 + dx * frac;
              const tipY = ln.y1 + dy * frac;
              const back = 13 + p * 3;
              const wing = 7.5 + p * 2;
              const lx = tipX - ux * back + px * wing;
              const ly = tipY - uy * back + py * wing;
              const rx = tipX - ux * back - px * wing;
              const ry = tipY - uy * back - py * wing;
              g.lineStyle(2.4, PALETTE.lanternWarm, 0.9);
              g.lineBetween(tipX, tipY, lx, ly);
              g.lineBetween(tipX, tipY, rx, ry);
              g.lineStyle(1.2, 0xfff3d6, 0.88);
              g.lineBetween(tipX, tipY, lx, ly);
              g.lineBetween(tipX, tipY, rx, ry);
            }
            continue;
          }

          if (isLanternBeams) {
            const isLocked = isLanternWave2 || p >= 0.6;
            if (!isLocked) {
              // Tracking phase (< 60%): crisp dashed crimson+warm-gold sightlines with lantern origin bead
              const trackT = clamp(p / 0.6, 0, 1);
              const segCount = 9;
              const dx = ln.x2 - ln.x1;
              const dy = ln.y2 - ln.y1;
              g.lineStyle(2.8 + trackT * 1.0, PALETTE.inkBlack, 0.24 + trackT * 0.2);
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.54 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.lineStyle(1.7 + trackT * 0.9, DANGER_VERMILION, 0.34 + trackT * 0.36);
              for (let s = 0; s < segCount; s++) {
                const t0 = s / segCount;
                const t1 = t0 + 0.54 / segCount;
                g.lineBetween(
                  ln.x1 + dx * t0,
                  ln.y1 + dy * t0,
                  ln.x1 + dx * t1,
                  ln.y1 + dy * t1,
                );
              }
              g.fillStyle(PALETTE.lanternWarm, 0.72 + trackT * 0.24);
              this.fillDiscFast(g, ln.x1, ln.y1, 4.2 + trackT * 1.6, CIRCLE_LUT_8);
            } else {
              // Locked phase (>= 60% or Phase 2 Wave 2): heavy ink outline + solid vermilion + warm-gold core + lantern seal ring
              const lockT = isLanternWave2 ? p : clamp((p - 0.6) / 0.4, 0, 1);
              g.lineStyle(5.2 + lockT * 2.0, PALETTE.inkBlack, 0.42 + lockT * 0.28);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.6 + lockT * 1.6, DANGER_VERMILION, 0.84 + lockT * 0.14);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(1.4 + lockT * 0.6, PALETTE.lanternWarm, 0.78 + lockT * 0.2);
              g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
              g.lineStyle(2.0, PALETTE.lanternWarm, 0.86 + lockT * 0.14);
              this.strokeRingFast(g, ln.x1, ln.y1, 7.2 + lockT * 2.8, CIRCLE_LUT_8);
              g.fillStyle(0xfff3d6, 0.92);
              this.fillDiscFast(g, ln.x1, ln.y1, 3.2 + lockT * 1.2, CIRCLE_LUT_6);
            }
            continue;
          }

          const alpha = 0.28 + p * 0.68;
          const width = 1.6 + p * 2.4;
          g.lineStyle(width, DANGER_VERMILION, alpha);
          g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
          if (p > 0.55) {
            g.lineStyle(1.1, 0xffe9dc, (p - 0.55) * 1.7);
            g.lineBetween(ln.x1, ln.y1, ln.x2, ln.y2);
          }
          g.fillStyle(DANGER_VERMILION, alpha);
          this.fillDiscFast(g, ln.x1, ln.y1, 2.8 + p * 2.4, CIRCLE_LUT_8);
        }
      }

      // B. Ink Verdict Ring / C. Summon Minions / C2. Lantern Ring Salvo (mutually exclusive)
      if (boss.attackKind === 'ink_verdict_ring' && bossEntity.telegraphRadius > 0) {
        const p = clamp(boss.attackTelegraphProgress, 0, 1);
        const r = bossEntity.telegraphRadius;
        const innerR = r * (0.24 + p * 0.76);
        const pulse = 0.76 + Math.sin(this.renderTime * 34) * 0.22;
        const bx = bossEntity.x;
        const by = bossEntity.y;

        g.fillStyle(DANGER_VERMILION, 0.08 + p * 0.18);
        this.fillDiscFast(g, bx, by, innerR, CIRCLE_LUT_12);
        g.lineStyle(3.4, DANGER_VERMILION, pulse);
        this.strokeRingFast(g, bx, by, r);
        g.lineStyle(2.0, PALETTE.inkBlack, 0.65);
        this.strokeRingFast(g, bx, by, innerR);
        g.lineStyle(1.4, 0xffe4d6, pulse * 0.75);
        this.strokeRingFast(g, bx, by, r - 3);

        // Final 0.18s impact imminence: darkened contracting ink-stamp pressure ring at center
        const totalVerdictDur = boss.phase >= 2 ? 0.7 : 0.75;
        const finalFrac = 1 - 0.18 / totalVerdictDur;
        if (p >= finalFrac) {
          const imminence = clamp((p - finalFrac) / (1 - finalFrac), 0, 1);
          const contractR = Math.max(bossEntity.radius * 0.45, r * (1 - imminence * 0.72));
          g.fillStyle(PALETTE.nightInk, 0.12 + imminence * 0.24);
          this.fillDiscFast(g, bx, by, contractR, CIRCLE_LUT_12);
          g.lineStyle(3.2 + imminence * 1.8, DANGER_VERMILION, 0.75 + imminence * 0.23);
          this.strokeRingFast(g, bx, by, contractR);
          g.lineStyle(1.5, 0xfff3d6, 0.6 + imminence * 0.36);
          this.strokeRingFast(g, bx, by, Math.max(8, contractR - 3));
        }

        // Phase 2 exact 6-pellet radial exit warning arrows (matches bosses.ts baseRad = angleToPlayer + PI/6)
        if (boss.phase >= 2) {
          const baseRad = bossEntity.facingAngle + Math.PI / 6;
          const rayEnd = r + 42 + p * 18;
          const tipDist = rayEnd + 11;
          const baseDist = rayEnd - 3;
          const arrowAlpha = 0.56 + p * 0.42;

          for (let k = 0; k < 6; k++) {
            const a = baseRad + (k / 6) * Math.PI * 2;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            const perpX = -sin * 7.2;
            const perpY = cos * 7.2;

            // Rim notch highlight + crimson exit ray
            g.lineStyle(2.4 + p * 1.4, DANGER_VERMILION, arrowAlpha);
            g.lineBetween(bx + cos * (r - 2), by + sin * (r - 2), bx + cos * rayEnd, by + sin * rayEnd);
            g.lineStyle(1.2, 0xfff3d6, arrowAlpha * 0.85);
            g.lineBetween(bx + cos * (r - 4), by + sin * (r - 4), bx + cos * (r + 12), by + sin * (r + 12));

            // Outward cinnabar arrowhead triangle with crisp dark-ink outline
            const tipX = bx + cos * tipDist;
            const tipY = by + sin * tipDist;
            const baseX = bx + cos * baseDist;
            const baseY = by + sin * baseDist;
            const leftX = baseX + perpX;
            const leftY = baseY + perpY;
            const rightX = baseX - perpX;
            const rightY = baseY - perpY;
            g.fillStyle(DANGER_VERMILION, arrowAlpha);
            g.fillTriangle(tipX, tipY, leftX, leftY, rightX, rightY);
            g.lineStyle(1.4, PALETTE.inkBlack, arrowAlpha * 0.9);
            g.beginPath();
            g.moveTo(tipX, tipY);
            g.lineTo(leftX, leftY);
            g.lineTo(rightX, rightY);
            g.closePath();
            g.strokePath();
          }
        }
      } else if (boss.attackKind === 'lantern_ring_salvo') {
        const p = clamp(boss.attackTelegraphProgress, 0, 1);
        const bx = bossEntity.x;
        const by = bossEntity.y;
        const wheelR = 92 + p * 38;
        // Align 10 spokes with exact Wave-1 firing angles (facingAngle + k*2π/10), tightening as release nears
        const twist = (1 - p) * 0.36;
        g.fillStyle(PALETTE.lanternWarm, 0.06 + p * 0.1);
        this.fillDiscFast(g, bx, by, wheelR, CIRCLE_LUT_12);
        g.lineStyle(2.6 + p * 1.0, DANGER_VERMILION, 0.5 + p * 0.46);
        this.strokeRingFast(g, bx, by, wheelR);
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.56 + p * 0.4);
        const r0 = bossEntity.radius + 8;
        for (let k = 0; k < 10; k++) {
          const a = bossEntity.facingAngle + (k / 10) * Math.PI * 2;
          const tipA = a + twist;
          g.lineBetween(
            bx + Math.cos(a) * r0,
            by + Math.sin(a) * r0,
            bx + Math.cos(tipA) * wheelR,
            by + Math.sin(tipA) * wheelR,
          );
          if (p >= 0.65) {
            g.fillStyle(DANGER_VERMILION, 0.72 + (p - 0.65) * 0.75);
            this.fillDiscFast(
              g,
              bx + Math.cos(tipA) * (wheelR + 3),
              by + Math.sin(tipA) * (wheelR + 3),
              2.8 + p * 1.4,
              CIRCLE_LUT_6,
            );
          }
        }
        // Final 0.20s contracting release ring (LANTERN_RING_TELEGRAPH_SEC = 0.8s)
        const finalFrac = 1 - 0.2 / 0.8;
        if (p >= finalFrac) {
          const imm = clamp((p - finalFrac) / (1 - finalFrac), 0, 1);
          const contractR = Math.max(bossEntity.radius + 8, wheelR * (1 - imm * 0.44));
          g.lineStyle(2.8, DANGER_VERMILION, 0.82 + imm * 0.18);
          this.strokeRingFast(g, bx, by, contractR);
          g.lineStyle(1.4, 0xfff3d6, 0.78 + imm * 0.22);
          this.strokeRingFast(g, bx, by, Math.max(10, contractR - 3));
        }
      } else if (boss.attackKind === 'ink_vortex_barrage') {
        const p = clamp(boss.attackTelegraphProgress, 0, 1);
        const bx = bossEntity.x;
        const by = bossEntity.y;
        const vortexR = 96 + p * 46;
        // Align 12 spokes with exact Wave-1 firing angles (facingAngle + k*2π/12) tightening as release nears
        const twist = (1 - p) * 0.42;
        g.fillStyle(PALETTE.nightInk, 0.12 + p * 0.16);
        this.fillDiscFast(g, bx, by, vortexR);
        g.lineStyle(2.8 + p * 1.2, DANGER_VERMILION, 0.52 + p * 0.46);
        this.strokeRingFast(g, bx, by, vortexR);
        g.lineStyle(1.6, PALETTE.lanternWarm, 0.5 + p * 0.42);
        const r0 = bossEntity.radius + 6;
        for (let k = 0; k < 12; k++) {
          const a = bossEntity.facingAngle + (k / 12) * Math.PI * 2;
          const tipA = a + twist;
          g.lineBetween(
            bx + Math.cos(a) * r0,
            by + Math.sin(a) * r0,
            bx + Math.cos(tipA) * vortexR,
            by + Math.sin(tipA) * vortexR,
          );
          if (p >= 0.65) {
            const tipX = bx + Math.cos(tipA) * (vortexR + 4);
            const tipY = by + Math.sin(tipA) * (vortexR + 4);
            g.fillStyle(DANGER_VERMILION, 0.72 + (p - 0.65) * 0.75);
            this.fillDiamondFast(g, tipX, tipY, 3.2 + p * 1.4);
          }
        }
        // Final 0.20s contracting release ring
        const totalVortexDur = boss.phase >= 3 ? 0.72 : 0.78;
        const finalFrac = 1 - 0.2 / totalVortexDur;
        if (p >= finalFrac) {
          const imm = clamp((p - finalFrac) / (1 - finalFrac), 0, 1);
          const contractR = Math.max(bossEntity.radius + 8, vortexR * (1 - imm * 0.45));
          g.lineStyle(3.0, DANGER_VERMILION, 0.8 + imm * 0.2);
          this.strokeRingFast(g, bx, by, contractR);
          g.lineStyle(1.4, 0xfff3d6, 0.75 + imm * 0.25);
          this.strokeRingFast(g, bx, by, Math.max(10, contractR - 3));
        }
      } else if (boss.attackKind === 'summon_minions') {
        // Strict §7: ZERO danger vermilion (0xc8412d) on summon array — pure deep ink + warm lantern gold Bagua talisman sigils
        const p = clamp(boss.attackTelegraphProgress, 0, 1);
        const bx = bossEntity.x;
        const by = bossEntity.y;
        const sealR = 72 + p * 30;
        const innerR = sealR * 0.78;
        const rot = this.renderTime * 1.25;

        g.fillStyle(PALETTE.lanternWarm, 0.06 + p * 0.1);
        this.fillDiscFast(g, bx, by, sealR);
        g.lineStyle(2.8, PALETTE.inkBlack, 0.62 + p * 0.3);
        this.strokeRingFast(g, bx, by, sealR);
        g.lineStyle(2.0, PALETTE.lanternWarm, 0.66 + p * 0.28);
        this.strokeRingFast(g, bx, by, innerR);

        // Rotating Bagua octagon frame + 8 trigram radial ticks
        g.lineStyle(1.7, PALETTE.inkBlack, 0.58 + p * 0.25);
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = rot + (k / 8) * Math.PI * 2;
          const ox = bx + Math.cos(a) * (sealR * 0.9);
          const oy = by + Math.sin(a) * (sealR * 0.9);
          if (k === 0) g.moveTo(ox, oy);
          else g.lineTo(ox, oy);
        }
        g.closePath();
        g.strokePath();

        for (let k = 0; k < 8; k++) {
          const a = rot + (k / 8) * Math.PI * 2;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          g.lineStyle(1.8, k % 2 === 0 ? PALETTE.lanternWarm : PALETTE.inkBlack, 0.65 + p * 0.25);
          g.lineBetween(
            bx + cos * (innerR * 0.88),
            by + sin * (innerR * 0.88),
            bx + cos * (sealR * 1.04),
            by + sin * (sealR * 1.04),
          );
        }

        // Paper Judge, Thousand Lantern Pavilion & Ink Sea Lord exact escort spawn arc previews (warm gold + deep ink, zero red)
        if (
          boss.bossId === 'paper_judge' ||
          boss.bossId === 'thousand_lantern_pavilion' ||
          boss.bossId === 'ink_sea_lord'
        ) {
          const isInkSeaSummon = boss.bossId === 'ink_sea_lord';
          const isPavilionSummon = boss.bossId === 'thousand_lantern_pavilion';
          const spawnCount = isInkSeaSummon || isPavilionSummon ? 3 : boss.phase >= 2 ? 4 : 3;
          const spawnDist =
            bossEntity.radius + (isInkSeaSummon ? 48 : isPavilionSummon ? 46 : 42);
          const arcSpan = isInkSeaSummon || isPavilionSummon ? Math.PI * 1.1 : Math.PI * 1.15;
          const sigilR = 13 + p * 6;
          const extraInset = isInkSeaSummon ? (boss.inkSeaInset ?? 0) + 24 : 28;
          const wallPad = this.arena.wallInset + extraInset;
          const maxWallX = Math.max(wallPad, this.arena.width - wallPad);
          const maxWallY = Math.max(wallPad, this.arena.height - wallPad);
          for (let m = 0; m < spawnCount; m++) {
            const offsetAngle =
              bossEntity.facingAngle +
              Math.PI * 0.5 +
              ((m - (spawnCount - 1) * 0.5) / spawnCount) * arcSpan;
            const cos = Math.cos(offsetAngle);
            const sin = Math.sin(offsetAngle);
            let sx = clamp(bx + cos * spawnDist, wallPad, maxWallX);
            let sy = clamp(by + sin * spawnDist, wallPad, maxWallY);
            const px = this.playerSprite.x;
            const py = this.playerSprite.y;
            if (Math.hypot(sx - px, sy - py) < 72) {
              const mAngle = offsetAngle + Math.PI;
              sx = clamp(bx + Math.cos(mAngle) * spawnDist, wallPad, maxWallX);
              sy = clamp(by + Math.sin(mAngle) * spawnDist, wallPad, maxWallY);
              if (Math.hypot(sx - px, sy - py) < 72) {
                const awayX = this.arena.width * 0.5 - px;
                const awayY = this.arena.height * 0.5 - py;
                const awayLen = Math.hypot(awayX, awayY);
                const nx = awayLen > 1e-4 ? awayX / awayLen : 1;
                const ny = awayLen > 1e-4 ? awayY / awayLen : 0;
                sx = clamp(px + nx * 84, wallPad, maxWallX);
                sy = clamp(py + ny * 84, wallPad, maxWallY);
              }
            }

            // Delicate warm-gold tether from Bagua ring to minion landing sigil
            const tetherAngle = Math.atan2(sy - by, sx - bx);
            g.lineStyle(1.3, PALETTE.lanternWarm, 0.42 + p * 0.35);
            g.lineBetween(
              bx + Math.cos(tetherAngle) * innerR,
              by + Math.sin(tetherAngle) * innerR,
              sx,
              sy,
            );

            // Warm-gold landing glyph circle + ink talisman diamond
            g.fillStyle(PALETTE.lanternWarm, 0.16 + p * 0.24);
            this.fillDiscFast(g, sx, sy, sigilR);
            g.lineStyle(2.0, PALETTE.lanternWarm, 0.72 + p * 0.26);
            this.strokeRingFast(g, sx, sy, sigilR);
            g.lineStyle(1.5, PALETTE.inkBlack, 0.74 + p * 0.2);
            const dR = sigilR * 0.58;
            g.beginPath();
            g.moveTo(sx, sy - dR);
            g.lineTo(sx + dR, sy);
            g.lineTo(sx, sy + dR);
            g.lineTo(sx - dR, sy);
            g.closePath();
            g.strokePath();
          }
        }
      }

      // D. Phase 2 / Phase 3 invulnerable transition shockwave aura + rotating warm-gold seal-script invulnerability ring
      if (boss.phaseTransitionTimer > 0) {
        const p = clamp(boss.attackTelegraphProgress, 0, 1);
        const bx = bossEntity.x;
        const by = bossEntity.y;
        const isInkSeaTrans = boss.bossId === 'ink_sea_lord';
        const isPhase3Trans = boss.phase >= 3;
        const waveR = bossEntity.radius + 18 + p * (isPhase3Trans ? 240 : 175);
        g.fillStyle(PALETTE.nightInk, (1 - p) * (isPhase3Trans ? 0.24 : 0.16));
        this.fillDiscFast(g, bx, by, waveR);
        g.lineStyle(isPhase3Trans ? 5.6 : 4.2, PALETTE.inkBlack, (1 - p) * 0.94);
        this.strokeRingFast(g, bx, by, waveR);
        g.lineStyle(isPhase3Trans ? 3.2 : 2.4, PALETTE.lanternWarm, (1 - p) * 0.94);
        this.strokeRingFast(g, bx, by, Math.max(bossEntity.radius + 10, waveR * 0.84));

        // Night 14 Thousand Lantern Pavilion Phase 2 awakening choreography: 4-pillar warm-gold tethers + 8-ray lantern bloom
        if (boss.bossId === 'thousand_lantern_pavilion') {
          if (boss.pillars && boss.pillars.length > 0) {
            const tetherPulse = 0.72 + 0.28 * Math.sin(this.renderTime * 22);
            for (let pi = 0; pi < boss.pillars.length; pi++) {
              const pil = boss.pillars[pi];
              g.lineStyle(4.2, PALETTE.inkBlack, 0.34 * tetherPulse);
              g.lineBetween(pil.x, pil.y - 28, bx, by);
              g.lineStyle(2.4, PALETTE.lanternWarm, 0.86 * tetherPulse);
              g.lineBetween(pil.x, pil.y - 28, bx, by);
              g.lineStyle(1.1, 0xfff3d6, 0.78 * tetherPulse);
              g.lineBetween(pil.x, pil.y - 28, bx, by);
            }
          }
          const bloomR = bossEntity.radius + 32 + p * 76;
          const bloomRot = this.renderTime * 1.6;
          for (let r = 0; r < 8; r++) {
            const ra = bloomRot + (r / 8) * Math.PI * 2;
            const cos = Math.cos(ra);
            const sin = Math.sin(ra);
            g.lineStyle(
              r % 2 === 0 ? 2.6 : 1.8,
              r % 2 === 0 ? PALETTE.lanternWarm : EMBER_CINNABAR_FILL,
              (1 - p * 0.45) * 0.86,
            );
            g.lineBetween(
              bx + cos * (bossEntity.radius + 8),
              by + sin * (bossEntity.radius + 8),
              bx + cos * bloomR,
              by + sin * bloomR,
            );
          }
        }

        // Night 20 Ink Sea Lord dedicated Phase 1->2 & Phase 2->3 transition choreography
        if (isInkSeaTrans) {
          // 1) Inward ink-tide suction streaks pulling from the encroaching borders into Ink Sea Lord
          const streakCount = isPhase3Trans ? 12 : 8;
          const streakRot = this.renderTime * (isPhase3Trans ? 2.2 : 1.4);
          const pullPhase = (this.renderTime * (isPhase3Trans ? 2.6 : 1.9)) % 1;
          for (let s = 0; s < streakCount; s++) {
            const a = streakRot + (s / streakCount) * Math.PI * 2;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            const outerDist = bossEntity.radius + 185 - pullPhase * 115;
            const innerDist = Math.max(bossEntity.radius + 12, outerDist - (isPhase3Trans ? 56 : 42));
            g.lineStyle(
              isPhase3Trans ? 3.2 : 2.4,
              s % 3 === 0 ? PALETTE.lanternWarm : PALETTE.inkBlack,
              (1 - pullPhase * 0.65) * 0.82,
            );
            g.lineBetween(
              bx + cos * outerDist,
              by + sin * outerDist,
              bx + cos * innerDist,
              by + sin * innerDist,
            );
          }

          // 2) Phase 2 paper-fracture crimson-gold crack rays / Phase 3 counter-rotating ocean-sealing Bagua halo
          if (isPhase3Trans) {
            const baguaR = bossEntity.radius + 54 + Math.sin(p * Math.PI) * 18;
            const baguaRot = -this.renderTime * 2.1;
            g.lineStyle(2.6, PALETTE.inkBlack, 0.86);
            this.strokeRingFast(g, bx, by, baguaR);
            g.lineStyle(2.2, PALETTE.lanternWarm, 0.92);
            g.beginPath();
            for (let k = 0; k < 8; k++) {
              const a = baguaRot + (k / 8) * Math.PI * 2;
              const ox = bx + Math.cos(a) * baguaR;
              const oy = by + Math.sin(a) * baguaR;
              if (k === 0) g.moveTo(ox, oy);
              else g.lineTo(ox, oy);
            }
            g.closePath();
            g.strokePath();
            for (let k = 0; k < 8; k++) {
              const a = baguaRot + (k / 8) * Math.PI * 2;
              const nx = bx + Math.cos(a) * baguaR;
              const ny = by + Math.sin(a) * baguaR;
              g.fillStyle(EMBER_CINNABAR_FILL, 0.86);
              this.fillDiscFast(g, nx, ny, 5.4, CIRCLE_LUT_6);
              g.fillStyle(0xfff3d6, 0.96);
              this.fillDiamondFast(g, nx, ny, 2.7);
            }
          } else {
            const crackSpan = bossEntity.radius + 26 + p * 84;
            for (let c = 0; c < 6; c++) {
              const ca = (c / 6) * Math.PI * 2 + 0.25;
              const midR = bossEntity.radius + 14 + p * 42;
              const mx = bx + Math.cos(ca + 0.14) * midR;
              const my = by + Math.sin(ca + 0.14) * midR;
              g.lineStyle(2.4, EMBER_CINNABAR_FILL, (1 - p * 0.45) * 0.88);
              g.lineBetween(
                bx + Math.cos(ca) * (bossEntity.radius + 4),
                by + Math.sin(ca) * (bossEntity.radius + 4),
                mx,
                my,
              );
              g.lineBetween(
                mx,
                my,
                bx + Math.cos(ca - 0.1) * crackSpan,
                by + Math.sin(ca - 0.1) * crackSpan,
              );
            }
          }
        }

        // Rotating warm-gold seal-script protective invulnerability halo tightly embracing the Boss
        const shieldR = bossEntity.radius + 17;
        const outerShieldR = bossEntity.radius + 27;
        const shieldRot = this.renderTime * (isPhase3Trans ? 3.8 : 2.8);
        const pulse = 0.78 + 0.22 * Math.sin(this.renderTime * 24);
        g.fillStyle(PALETTE.lanternWarm, (isPhase3Trans ? 0.15 : 0.1) * pulse);
        this.fillDiscFast(g, bx, by, shieldR);
        g.lineStyle(3.4, PALETTE.lanternWarm, 0.94 * pulse);
        this.strokeRingFast(g, bx, by, shieldR);
        g.lineStyle(1.7, 0xfff3d6, 0.85 * pulse);
        this.strokeRingFast(g, bx, by, outerShieldR);
        for (let k = 0; k < 8; k++) {
          const a = shieldRot + (k / 8) * Math.PI * 2;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          g.lineStyle(2.0, k % 2 === 0 ? 0xfff3d6 : PALETTE.lanternWarm, 0.9 * pulse);
          g.lineBetween(
            bx + cos * (shieldR - 5),
            by + sin * (shieldR - 5),
            bx + cos * (outerShieldR + 4),
            by + sin * (outerShieldR + 4),
          );
          if (k % 2 === 0) {
            this.drawFourPointStar(
              g,
              bx + cos * outerShieldR,
              by + sin * outerShieldR,
              5.2,
              0xfff3d6,
              0.92 * pulse,
            );
          }
        }
      }

      // E. Boss counter-attack cracked vulnerability ring (Paper Judge 「收笔露绽」 / Pavilion 「灯熄露绽」 / Ink Sea Lord 「潮汐竭力」 — strict §7: warm gold + ivory + ink only, ZERO 0xc8412d)
      if (
        (boss.bossId === 'paper_judge' ||
          boss.bossId === 'thousand_lantern_pavilion' ||
          boss.bossId === 'ink_sea_lord') &&
        (boss.exposeTimer ?? 0) > 0 &&
        boss.phaseTransitionTimer <= 0
      ) {
        const expDur = Math.max(
          0.05,
          boss.exposeDuration ?? (boss.bossId === 'ink_sea_lord' ? 1.0 : 0.9),
        );
        const expFrac = clamp((boss.exposeTimer ?? 0) / expDur, 0, 1);
        const pulse = 0.72 + 0.28 * Math.sin(this.renderTime * 18);
        const bx = bossEntity.x;
        const by = bossEntity.y;
        const ringR = bossEntity.radius + 19;
        const fade = clamp(expFrac * 4.5, 0.25, 1);

        // Soft luminous warm-gold opening aura
        g.fillStyle(PALETTE.lanternWarm, (0.1 + 0.06 * pulse) * fade);
        this.fillDiscFast(g, bx, by, ringR);

        // Dark-ink calligraphic base contour
        g.lineStyle(2.8, PALETTE.inkBlack, 0.68 * fade);
        this.strokeRingFast(g, bx, by, ringR + 2);

        // Six fractured warm-gold arc segments with crisp fracture gaps (裂纹破绽环)
        const crackCount = 6;
        const step = (Math.PI * 2) / crackCount;
        const rot = this.renderTime * 0.85;
        for (let k = 0; k < crackCount; k++) {
          const a0 = rot + k * step + 0.1;
          const a1 = rot + (k + 1) * step - 0.1;
          g.lineStyle(2.6, PALETTE.lanternWarm, 0.9 * fade);
          this.drawArcFast(g, bx, by, ringR, a0, a1, 5);

          // Radial fracture tick & ivory-gold glint at each crack notch
          const crackA = rot + k * step;
          const cos = Math.cos(crackA);
          const sin = Math.sin(crackA);
          g.lineStyle(1.8, PALETTE.inkBlack, 0.78 * fade);
          g.lineBetween(
            bx + cos * (ringR - 7),
            by + sin * (ringR - 7),
            bx + cos * (ringR + 8),
            by + sin * (ringR + 8),
          );
          g.lineStyle(1.3, 0xfff3d6, 0.88 * pulse * fade);
          g.lineBetween(
            bx + cos * (ringR - 3),
            by + sin * (ringR - 3),
            bx + cos * (ringR + 6),
            by + sin * (ringR + 6),
          );
        }

        // Real-time shrinking golden countdown arc showing exact remaining counter-attack window
        if (expFrac > 0.01) {
          const expEnd = -Math.PI / 2 + Math.PI * 2 * expFrac;
          g.lineStyle(4.6, PALETTE.lanternWarm, 0.96 * fade);
          this.drawArcFast(g, bx, by, ringR - 6, -Math.PI / 2, expEnd, 14);
          g.lineStyle(1.8, 0xfff3d6, 0.92 * fade);
          this.drawArcFast(g, bx, by, ringR - 6, -Math.PI / 2, expEnd, 14);
        }

        // Four subtle cardinal ivory-gold 4-point star glints highlighting the vulnerable opening
        for (let k = 0; k < 4; k++) {
          const sa = -rot * 0.6 + (k / 4) * Math.PI * 2;
          this.drawFourPointStar(
            g,
            bx + Math.cos(sa) * (ringR + 5),
            by + Math.sin(sa) * (ringR + 5),
            4.8 + pulse * 1.4,
            0xfff3d6,
            0.9 * fade,
          );
        }
      }
    }
  }

  private formatEliteAffixBadge(
    affixes: readonly EnemyAffix[],
    reflectSilenced: boolean,
  ): string {
    if (affixes.length === 1) {
      const a = affixes[0];
      return reflectSilenced && a === 'reflecting' ? '反✕' : AFFIX_BADGE[a];
    }
    let out = '';
    for (let i = 0; i < affixes.length; i++) {
      if (i > 0) out += '·';
      const a = affixes[i];
      out += reflectSilenced && a === 'reflecting' ? '反✕' : AFFIX_BADGE[a];
    }
    return out;
  }

  private syncEnemies(
    enemies: readonly EnemyEntity[],
    player: Readonly<PlayerState>,
    boss: BossStateSnapshot | null,
    dt: number,
    night = 1,
  ): void {
    this.seenEnemyIds.clear();
    if (this.seenEliteLabelIds.size > 0) {
      this.seenEliteLabelIds.clear();
    }
    const hpG = this.hpBarGraphics;
    hpG.clear();
    const fuseFlashOn = Math.floor(this.renderTime * 22) % 2 === 0;
    const cam = this.scene.cameras?.main;
    const hasCamCull =
      cam !== undefined && cam.width > 0 && cam.height > 0 && cam.zoom > 0;
    const invZoom = hasCamCull ? 1 / cam.zoom : 1;
    const viewMinX = hasCamCull ? cam.scrollX - 48 : -Infinity;
    const viewMaxX = hasCamCull ? cam.scrollX + cam.width * invZoom + 48 : Infinity;
    const viewMinY = hasCamCull ? cam.scrollY - 48 : -Infinity;
    const viewMaxY = hasCamCull ? cam.scrollY + cam.height * invZoom + 48 : Infinity;
    let visibleBurningCount = 0;
    let visibleContagiousCount = 0;
    let visibleFrozenCrystalCount = 0;
    let visibleFrozenGlintCount = 0;
    let visibleChilledCount = 0;
    let visibleArmorBreakCount = 0;
    let visibleHpBars = 0;
    const maxRegularFrozenCrystal =
      this.graphicsQuality === 'high'
        ? 36
        : this.graphicsQuality === 'medium'
          ? 24
          : 12;
    const maxRegularArmorBreak =
      this.graphicsQuality === 'high'
        ? 36
        : this.graphicsQuality === 'medium'
          ? 24
          : 12;
    const fullHpBarBudget =
      this.graphicsQuality === 'high'
        ? 18
        : this.graphicsQuality === 'medium'
          ? 14
          : 8;
    const compactHpBarBudget =
      this.graphicsQuality === 'high'
        ? 48
        : this.graphicsQuality === 'medium'
          ? 36
          : 22;
    const isInkSeaVictoryDissolve =
      this.bossVictoryClimaxKind === 'ink_sea_lord' &&
      this.bossVictoryClimaxTimer > 0;
    const escortFadeAlpha = isInkSeaVictoryDissolve
      ? computeEndgameVictoryClimaxState(
          'ink_sea_lord',
          this.bossVictoryClimaxDuration - this.bossVictoryClimaxTimer,
          this.bossVictoryClimaxDuration,
          this.bossVictoryStartInset,
          this.isMotionReduced(),
        ).escortFadeAlpha
      : 1;
    let bossEntity: EnemyEntity | null = null;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.isBoss) {
        bossEntity = e;
        const bossR = e.radius + 18;
        if (this.enemyRadii.get(e.id) !== bossR) {
          this.enemyRadii.set(e.id, bossR);
        }
        continue;
      }
      this.seenEnemyIds.add(e.id);
      if (this.enemyRadii.get(e.id) !== e.radius) {
        this.enemyRadii.set(e.id, e.radius);
      }

      const spec =
        ENEMY_VISUAL_SPECS[e.kind as EnemyId] ?? ENEMY_VISUAL_SPECS.ink_spirit;

      let sprite = this.enemySprites.get(e.id);
      if (!sprite) {
        sprite = this.enemyPool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(e.x, e.y, spec.key)
            .setOrigin(spec.originX, spec.originY)
            .setDepth(10);
        } else {
          sprite
            .setTexture(spec.key)
            .setOrigin(spec.originX, spec.originY)
            .setVisible(true)
            .clearTint()
            .setAlpha(1);
        }
        this.enemySprites.set(e.id, sprite);
      } else if (sprite.texture.key !== spec.key) {
        sprite.setTexture(spec.key).setOrigin(spec.originX, spec.originY);
      }

      const isVisibleOnScreen =
        !hasCamCull ||
        (e.x + e.radius >= viewMinX &&
          e.x - e.radius <= viewMaxX &&
          e.y + e.radius >= viewMinY &&
          e.y - e.radius <= viewMaxY);

      if (!isVisibleOnScreen) {
        if (sprite.visible) {
          sprite.setVisible(false);
        }
        continue;
      }
      if (!sprite.visible) {
        sprite.setVisible(true);
      }

      const isFrozen = e.frozenTimer > 0;
      const isFusingGhost = e.kind === 'lantern_ghost' && e.aiState === 'fuse';
      const baseScale = e.radius / spec.refRadius;

      let scaleX: number;
      let scaleY: number;
      if (isFrozen) {
        scaleX = baseScale;
        scaleY = baseScale;
      } else {
        const wobble = Math.sin(this.renderTime * 6.5 + e.wobblePhase) * 0.05;
        scaleX = baseScale * (1 + wobble);
        scaleY = baseScale * (1 - wobble);
      }
      let rotation = 0;
      let leapLiftY = 0;

      if (spec.rotateMode === 'facing') {
        rotation = e.facingAngle;
        if (e.kind === 'ink_frog') {
          if (e.aiState === 'telegraph') {
            const pct = clamp(1 - e.aiTimer / INK_FROG_TELEGRAPH_SEC, 0, 1);
            scaleX = baseScale * (0.84 - pct * 0.1);
            scaleY = baseScale * (1.18 + pct * 0.14);
          } else if (e.aiState === 'charge') {
            const leapPct = clamp(1 - e.aiTimer / INK_FROG_LEAP_SEC, 0, 1);
            const arc = Math.sin(leapPct * Math.PI);
            rotation = Math.atan2(e.chargeDirY, e.chargeDirX);
            scaleX = baseScale * (1.16 + arc * 0.16);
            scaleY = baseScale * (0.86 - arc * 0.1);
            leapLiftY = arc * (this.isMotionReduced() ? 4 : 9);
          }
        } else if (e.kind === 'folding_fan' && e.aiState === 'telegraph') {
          const pct = clamp(1 - e.aiTimer / FOLDING_FAN_TELEGRAPH_SEC, 0, 1);
          scaleX = baseScale * (1.02 + pct * 0.1);
          scaleY = baseScale * (1.06 + pct * 0.18);
        }
      } else if (spec.rotateMode === 'move') {
        if (e.kind === 'crow_flock' && e.aiState === 'charge') {
          rotation = Math.atan2(e.chargeDirY, e.chargeDirX);
          scaleX = baseScale * 1.24;
          scaleY = baseScale * 0.8;
        } else {
          const speedSq = e.vx * e.vx + e.vy * e.vy;
          const moveAngle =
            speedSq > 64
              ? Math.atan2(e.vy, e.vx)
              : Math.atan2(player.y - e.y, player.x - e.x);
          const tailWag = isFrozen
            ? 0
            : Math.sin(this.renderTime * 7.2 + e.wobblePhase) * 0.08;
          rotation = moveAngle + tailWag;
        }
      } else {
        // Upright iconic silhouettes (lantern_ghost, inkstone_golem, talisman_doll, night_watchman)
        rotation = isFrozen
          ? 0
          : Math.sin(this.renderTime * 5.2 + e.wobblePhase) * 0.08;
        if (isFusingGhost) {
          const swell = 1.08 + Math.sin(this.renderTime * 34) * 0.14;
          scaleX = baseScale * swell;
          scaleY = baseScale * swell;
        }
      }

      // Direct-hit tactile elastic squash-stretch & micro-recoil shudder (excludes 0.05s Burn DoT!)
      let drawX = e.x;
      let drawY = e.y - leapLiftY;
      if (e.hitFlashTimer > 0.055) {
        const hitPunch = clamp((e.hitFlashTimer - 0.055) / 0.055, 0, 1);
        scaleX *= 1 + 0.24 * hitPunch;
        scaleY *= 1 - 0.19 * hitPunch;
        if (!this.isMotionReduced()) {
          const shudder =
            Math.sin(this.renderTime * 95 + e.id * 2.1) * 2.4 * hitPunch;
          drawX += shudder;
          drawY -= 1.2 * hitPunch;
        }
      }

      sprite.setPosition(drawX, drawY);
      sprite.setScale(scaleX, scaleY);
      sprite.setRotation(rotation);
      if (isInkSeaVictoryDissolve) {
        sprite.setAlpha(escortFadeAlpha);
      } else if (sprite.alpha < 0.999) {
        sprite.setAlpha(1);
      }

      // Crisp ~3-frame (50ms) white hit flash on direct hits (Burn DoT = 0.05 stays strictly below);
      // lantern_ghost fuse flash; frost status tint (burning stays pure ink + rising sparks)
      if (e.hitFlashTimer > 0.06) {
        sprite.setTintFill(0xffffff);
      } else if (isFusingGhost && fuseFlashOn) {
        sprite.setTint(PALETTE.lanternWarm);
      } else if (isFrozen) {
        sprite.setTint(ELEMENT_COLORS.frost);
      } else if (sprite.isTinted) {
        sprite.clearTint();
      }

      // Status overlays: Frozen crystal + glints, Chilled rime chevron, and coexisting Burn / Contagious Nether-Ember
      // (strictly zero fillTriangle / zero earcut / zero red stroke rings per §7 & swarm hpBarGraphics budget!)
      if (isFrozen) {
        if (e.elite || visibleFrozenCrystalCount < maxRegularFrozenCrystal) {
          if (!e.elite) {
            visibleFrozenCrystalCount += 1;
          }
          visibleFrozenGlintCount += 1;
          const cr = e.radius + 5;
          hpG.lineStyle(1.8, ELEMENT_COLORS.frost, 0.9);
          hpG.beginPath();
          hpG.moveTo(e.x, e.y - cr);
          hpG.lineTo(e.x + cr * 0.85, e.y);
          hpG.lineTo(e.x, e.y + cr);
          hpG.lineTo(e.x - cr * 0.85, e.y);
          hpG.closePath();
          hpG.strokePath();
          const frozenGlintBudget =
            this.graphicsQuality === 'high'
              ? 16
              : this.graphicsQuality === 'medium'
                ? 10
                : 0;
          if (visibleFrozenGlintCount <= frozenGlintBudget) {
            hpG.fillStyle(0xdff6ff, 0.94);
            hpG.fillRect(e.x - 1.5, e.y - cr - 1.5, 3, 3);
            hpG.fillRect(e.x + cr * 0.85 - 1.5, e.y - 1.5, 3, 3);
            hpG.fillRect(e.x - 1.5, e.y + cr - 1.5, 3, 3);
            hpG.fillRect(e.x - cr * 0.85 - 1.5, e.y - 1.5, 3, 3);
          }
        }
      } else if (e.slowTimer > 0) {
        visibleChilledCount += 1;
        const chillBudget =
          this.graphicsQuality === 'low'
            ? enemies.length >= 60
              ? 0
              : 5
            : this.graphicsQuality === 'medium'
              ? 12
              : 20;
        if (visibleChilledCount <= chillBudget) {
          const ry = e.y + e.radius + 4;
          const halfW = Math.max(6, Math.min(11, e.radius * 0.45));
          hpG.lineStyle(1.8, ELEMENT_COLORS.frost, 0.88);
          hpG.lineBetween(e.x - halfW, ry - 2, e.x, ry + 3);
          hpG.lineBetween(e.x + halfW, ry - 2, e.x, ry + 3);
          if (this.graphicsQuality !== 'low') {
            hpG.fillStyle(0xb8e6f2, 0.92);
            hpG.fillRect(e.x - 1.5, ry - 3.5, 3, 3);
          }
        }
      }

      // Independent burn / contagious Nether-Ember overlay so burning foes stay visible even while frozen/chilled
      if (e.burnTimer > 0) {
        visibleBurningCount += 1;
        const sparkCount =
          this.graphicsQuality === 'low'
            ? visibleBurningCount > 10
              ? 0
              : 1
            : this.graphicsQuality === 'medium'
              ? visibleBurningCount > 20
                ? 0
                : 1
              : visibleBurningCount > 28
                ? 0
                : visibleBurningCount > 8
                  ? 1
                  : 2;
        const sparkR = e.radius + (isFrozen ? 7 : 3);
        const isContagious = Boolean(e.contagiousBurn);
        const baseAngle = this.renderTime * (isContagious ? 6.0 : 5.2) + e.id * 1.1;
        for (let b = 0; b < sparkCount; b++) {
          const ba = baseAngle + (b / 3) * Math.PI * 2;
          const bx = e.x + Math.cos(ba) * sparkR;
          const by = e.y + Math.sin(ba) * sparkR - 3;
          const s = b === 0 ? 2.2 : 2.6;
          hpG.fillStyle(
            isContagious
              ? b === 0
                ? 0xd8b8ff
                : 0x7d4fb2
              : b === 0
                ? PALETTE.lanternWarm
                : EMBER_CINNABAR_FILL,
            0.92,
          );
          hpG.fillRect(bx - s, by - s, s * 2, s * 2);
        }
        if (isContagious) {
          visibleContagiousCount += 1;
          const contagionArcBudget =
            this.graphicsQuality === 'high'
              ? 16
              : this.graphicsQuality === 'medium'
                ? 8
                : 0;
          if (visibleContagiousCount <= contagionArcBudget) {
            hpG.lineStyle(1.8, ELEMENT_COLORS.shadow, 0.88);
            this.drawArcFast(
              hpG,
              e.x,
              e.y,
              e.radius + 6.5,
              baseAngle,
              baseAngle + 1.55,
              3,
            );
          }
        }
      }

      // Breaker Lantern armor-break vulnerability sigil (fractured warm cinnabar-gold diamond on right shoulder; zero earcut)
      if (
        e.armorBreakTimer !== undefined &&
        e.armorBreakTimer > 0 &&
        e.hp > 0 &&
        (e.elite || visibleArmorBreakCount < maxRegularArmorBreak)
      ) {
        if (!e.elite) {
          visibleArmorBreakCount += 1;
        }
        const abAlpha = e.armorBreakTimer < 0.8 ? clamp(e.armorBreakTimer / 0.8, 0.3, 1) : 1;
        const mx = e.x + e.radius + 7;
        const my = e.y - 4;
        hpG.fillStyle(PALETTE.nightInk, 0.82 * abAlpha);
        this.fillDiamondFast(hpG, mx, my, 6.2);
        hpG.fillStyle(0xe38b3c, 0.95 * abAlpha);
        this.fillDiamondFast(hpG, mx, my, 4.8);
        hpG.fillStyle(0xfff0c2, 0.95 * abAlpha);
        this.fillDiamondFast(hpG, mx, my, 2.2);
        // Diagonal dark-ink fracture slash bisecting the sigil
        hpG.lineStyle(1.6, PALETTE.nightInk, 0.94 * abAlpha);
        hpG.lineBetween(mx - 4.2, my - 3.6, mx + 4.2, my + 3.6);
      }

      // Batched mini HP bar for damaged enemies (full 3-rect for elites + first 18/14/8; 2-rect to 48/36/22; 1-rect ultra-swarm; hidden on N20 dawn dissolve)
      if (!isInkSeaVictoryDissolve && e.hp < e.maxHp && e.hp > 0) {
        visibleHpBars += 1;
        const barW = Math.max(24, e.radius * 1.7);
        const barH = 4;
        const bx = e.x - barW * 0.5;
        const by = e.y - e.radius - 12;
        const ratio = clamp(e.hp / e.maxHp, 0, 1);

        if (e.elite || visibleHpBars <= fullHpBarBudget) {
          hpG.fillStyle(PALETTE.nightInk, 0.8);
          hpG.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
          hpG.fillStyle(PALETTE.ricePaper, 0.85);
          hpG.fillRect(bx, by, barW, barH);
          hpG.fillStyle(e.elite ? PALETTE.lanternWarm : PALETTE.inkBlack, 0.95);
          hpG.fillRect(bx, by, barW * ratio, barH);
        } else if (visibleHpBars <= compactHpBarBudget) {
          hpG.fillStyle(PALETTE.nightInk, 0.78);
          hpG.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
          hpG.fillStyle(0xebe2ce, 0.92);
          hpG.fillRect(bx, by, barW * ratio, barH);
        } else {
          hpG.fillStyle(PALETTE.inkBlack, 0.84);
          hpG.fillRect(bx, by, Math.max(2, barW * ratio), barH);
        }
      }

      // Compact pooled elite affix tag (疾 / 韧 / 裂 / 反, or 反✕ in jade when reflect-silenced on N8+)
      if (e.elite && e.affixes.length > 0) {
        this.seenEliteLabelIds.add(e.id);
        const isReflectSilenced =
          night >= MIDGAME_COUNTERPLAY_MIN_NIGHT &&
          (e.reflectSilenceTimer ?? 0) > 0 &&
          e.affixes.includes('reflecting');
        let label = this.eliteLabelSprites.get(e.id);
        if (!label) {
          label = this.eliteLabelPool.pop();
          if (!label) {
            label = this.scene.add
              .text(e.x, e.y, '', {
                fontFamily: FONT_SERIF,
                fontSize: '11px',
                fontStyle: 'bold',
                color: PALETTE_HEX.lanternWarm,
                stroke: PALETTE_HEX.nightInk,
                strokeThickness: 3,
              })
              .setOrigin(0.5, 1)
              .setDepth(12.5);
          } else {
            label.setVisible(true);
          }
          label.setText(this.formatEliteAffixBadge(e.affixes, isReflectSilenced));
          label.setColor(isReflectSilenced ? '#7de0cf' : PALETTE_HEX.lanternWarm);
          this.eliteLabelSprites.set(e.id, label);
          this.eliteLabelSilenced.set(e.id, isReflectSilenced);
        } else if (this.eliteLabelSilenced.get(e.id) !== isReflectSilenced) {
          label.setText(this.formatEliteAffixBadge(e.affixes, isReflectSilenced));
          label.setColor(isReflectSilenced ? '#7de0cf' : PALETTE_HEX.lanternWarm);
          this.eliteLabelSilenced.set(e.id, isReflectSilenced);
        }
        const yOff = e.hp < e.maxHp ? e.radius + 17 : e.radius + 9;
        label.setPosition(e.x, e.y - yOff);
      }
    }

    for (const [id, sprite] of this.enemySprites) {
      if (!this.seenEnemyIds.has(id)) {
        sprite.setVisible(false).clearTint();
        this.enemySprites.delete(id);
        this.enemyRadii.delete(id);
        this.suppressedDotTotals.delete(id);
        this.enemyPool.push(sprite);
      }
    }

    if (this.eliteLabelSprites.size > 0) {
      for (const [id, label] of this.eliteLabelSprites) {
        if (!this.seenEliteLabelIds.has(id)) {
          label.setVisible(false);
          label.setColor(PALETTE_HEX.lanternWarm);
          this.eliteLabelSprites.delete(id);
          this.eliteLabelSilenced.delete(id);
          this.eliteLabelPool.push(label);
        }
      }
    }

    this.syncBossVisuals(bossEntity, boss, dt);
  }

  /**
   * Independent 3-part animated rendering for Night 7 Boss: Paper Judge (纸面判官):
   * - Body: solemn hovering winged-hat magistrate + pale 「判」 mask
   * - Brush (right): colossal vermilion brush raising high on barrage windup & sweeping sharply on fire
   * - Tablet (left): floating Judgement Tablet rising glowing on summon & slamming hard on Phase 2 shift
   */
  private syncBossVisuals(
    bossEntity: EnemyEntity | null,
    boss: BossStateSnapshot | null,
    dt: number,
  ): void {
    if (!bossEntity || !boss || bossEntity.hp <= 0) {
      if (
        this.lastBossEnemyId < 0 &&
        !this.bossBodySprite.visible &&
        !this.bossPavilionVisible &&
        !this.bossInkSeaVisible
      ) {
        return;
      }
      if (this.lastBossEnemyId >= 0) {
        this.enemyRadii.delete(this.lastBossEnemyId);
        this.suppressedDotTotals.delete(this.lastBossEnemyId);
        this.lastBossEnemyId = -1;
      }
      this.hasLastBossPos = false;
      this.bossBodySprite.setVisible(false).clearTint();
      this.bossBrushSprite.setVisible(false).clearTint();
      this.bossTabletSprite.setVisible(false).clearTint();
      if (this.bossPavilionVisible) {
        this.bossPavilionGraphics.clear().setVisible(false);
        this.bossPavilionVisible = false;
      }
      if (this.bossInkSeaVisible) {
        this.bossInkSeaGraphics.clear().setVisible(false);
        this.bossInkSeaVisible = false;
      }
      this.lastBossAttackKind = 'none';
      this.lastBossAimLineCount = 0;
      this.lastBossAimCenterAngle = null;
      this.bossBrushSweepTimer = 0;
      this.bossBrushSweepDuration = 0.28;
      this.bossBrushSweepIsWave2 = false;
      this.paperJudgeEntranceTimer = 0;
      this.pavilionEntranceTimer = 0;
      this.inkSeaEntranceTimer = 0;
      this.paperJudgeFanLocked = false;
      this.paperJudgeCrossLocked = false;
      this.paperJudgeLockGlintTimer = 0;
      this.paperJudgeHitRimAlpha = 0;
      this.paperJudgeHitRimHeavy = false;
      this.lastPavilionSpinDir = 0;
      this.pavilionSpinFlipTimer = 0;
      this.lastPavilionAimMode = 'crossbeams';
      return;
    }
    this.lastBossEnemyId = bossEntity.id;
    this.lastBossX = bossEntity.x;
    this.lastBossY = bossEntity.y;
    this.hasLastBossPos = true;

    if (boss.bossId === 'ink_sea_lord') {
      this.paperJudgeHitRimAlpha = 0;
      this.paperJudgeHitRimHeavy = false;
      if (this.bossBodySprite.visible) {
        this.bossBodySprite.setVisible(false).clearTint();
        this.bossBrushSprite.setVisible(false).clearTint();
        this.bossTabletSprite.setVisible(false).clearTint();
      }
      if (this.bossPavilionVisible) {
        this.bossPavilionGraphics.clear().setVisible(false);
        this.bossPavilionVisible = false;
      }
      if (this.inkSeaEntranceSeenId !== bossEntity.id) {
        this.inkSeaEntranceSeenId = bossEntity.id;
        this.inkSeaEntranceTimer = this.inkSeaEntranceDuration;
        this.addTrauma(0.24);
        this.spawnInkBurst(bossEntity.x, bossEntity.y, 20, PALETTE.inkBlack, 240, 0.86);
        this.spawnInkBurst(bossEntity.x, bossEntity.y, 9, PALETTE.lanternWarm, 180, 0.65);
      }
      if (this.inkSeaEntranceTimer > 0) {
        this.inkSeaEntranceTimer = Math.max(0, this.inkSeaEntranceTimer - dt);
      }
      this.drawInkSeaLord(bossEntity, boss);
      return;
    }

    if (this.bossInkSeaVisible) {
      this.bossInkSeaGraphics.clear().setVisible(false);
      this.bossInkSeaVisible = false;
    }

    if (boss.bossId === 'thousand_lantern_pavilion') {
      this.paperJudgeHitRimAlpha = 0;
      this.paperJudgeHitRimHeavy = false;
      if (this.bossBodySprite.visible) {
        this.bossBodySprite.setVisible(false).clearTint();
        this.bossBrushSprite.setVisible(false).clearTint();
        this.bossTabletSprite.setVisible(false).clearTint();
      }
      if (this.pavilionEntranceSeenId !== bossEntity.id) {
        this.pavilionEntranceSeenId = bossEntity.id;
        this.pavilionEntranceTimer = this.pavilionEntranceDuration;
        this.addTrauma(0.2);
        this.spawnInkBurst(bossEntity.x, bossEntity.y, 16, PALETTE.inkBlack, 215, 0.78);
        this.spawnInkBurst(bossEntity.x, bossEntity.y, 10, PALETTE.lanternWarm, 185, 0.65);
      }
      if (this.pavilionEntranceTimer > 0) {
        this.pavilionEntranceTimer = Math.max(0, this.pavilionEntranceTimer - dt);
      }
      if (boss.attackKind === 'lantern_carousel_sweep') {
        this.lastPavilionAimMode = 'carousel';
      } else if (boss.attackKind === 'lantern_crossbeams') {
        this.lastPavilionAimMode = 'crossbeams';
      }
      const curSpinDir = boss.pillarSpinDir;
      if (curSpinDir === 1 || curSpinDir === -1) {
        if (this.lastPavilionSpinDir !== 0 && this.lastPavilionSpinDir !== curSpinDir) {
          this.pavilionSpinFlipTimer = this.pavilionSpinFlipDuration;
          this.spawnInkBurst(
            bossEntity.x,
            bossEntity.y - 10,
            12,
            PALETTE.lanternWarm,
            220,
            0.72,
            14,
          );
          if (boss.pillars && boss.pillars.length > 0) {
            for (let pi = 0; pi < boss.pillars.length; pi++) {
              this.spawnInkBurst(
                boss.pillars[pi].x,
                boss.pillars[pi].y - 26,
                4,
                0xfff3d6,
                145,
                0.45,
                10,
              );
            }
          }
          if (this.isWorldPointInCameraView(bossEntity.x, bossEntity.y, 140)) {
            const cam = this.scene.cameras?.main;
            const bossBarTop =
              this.externalBossHudTopY !== null
                ? this.externalBossHudTopY
                : this.wickBarHidden
                  ? 104
                  : 134;
            const bossSafeTopWorldY =
              cam && Number.isFinite(cam.scrollY)
                ? cam.scrollY + bossBarTop + 72
                : bossBarTop + 72;
            const rawTargetY =
              bossEntity.y - 68 < bossSafeTopWorldY
                ? bossEntity.y + 76
                : bossEntity.y - 68;
            const pos = this.clampCalloutToHudSafeViewport(
              bossEntity.x,
              rawTargetY,
              72,
            );
            this.spawnFloatingText(
              pos.x,
              pos.y,
              '灯柱逆旋',
              '#6B4710',
              false,
              1.06,
              true,
              {
                enemyId: -1,
                amount: 0,
                isMajor: true,
                baseAlpha: 1.0,
                lifeSec: 1.05,
                vy: -22,
                strokeColor: '#F8F4EA',
              },
            );
          }
        }
        this.lastPavilionSpinDir = curSpinDir;
      }
      if (this.pavilionSpinFlipTimer > 0) {
        this.pavilionSpinFlipTimer = Math.max(0, this.pavilionSpinFlipTimer - dt);
      }
      this.drawThousandLanternPavilion(bossEntity, boss);
      return;
    }

    if (this.bossPavilionVisible) {
      this.bossPavilionGraphics.clear().setVisible(false);
      this.bossPavilionVisible = false;
    }

    // Trigger 0.42s ceremonial ink-descent entrance the first time Paper Judge appears this night
    if (this.paperJudgeEntranceSeenId !== bossEntity.id) {
      this.paperJudgeEntranceSeenId = bossEntity.id;
      this.paperJudgeEntranceTimer = this.paperJudgeEntranceDuration;
      this.addTrauma(0.18);
      this.spawnInkBurst(bossEntity.x, bossEntity.y, 16, PALETTE.inkBlack, 210, 0.72);
      this.spawnInkBurst(bossEntity.x, bossEntity.y, 7, DANGER_VERMILION, 155, 0.52);
    }
    if (this.paperJudgeEntranceTimer > 0) {
      this.paperJudgeEntranceTimer = Math.max(0, this.paperJudgeEntranceTimer - dt);
    }

    // Track fan_barrage 60% lock glint edge & Lamp 7+ ink_verdict_cross 55% lock glint edge
    if (boss.attackKind === 'fan_barrage') {
      if (!this.paperJudgeFanLocked && boss.attackTelegraphProgress >= 0.6) {
        this.paperJudgeFanLocked = true;
        this.paperJudgeLockGlintTimer = 0.18;
      }
    } else {
      this.paperJudgeFanLocked = false;
    }
    if (boss.attackKind === 'ink_verdict_cross') {
      if (!this.paperJudgeCrossLocked && boss.attackTelegraphProgress >= 0.55) {
        this.paperJudgeCrossLocked = true;
        this.paperJudgeLockGlintTimer = 0.2;
      }
    } else {
      this.paperJudgeCrossLocked = false;
    }
    if (this.paperJudgeLockGlintTimer > 0) {
      this.paperJudgeLockGlintTimer = Math.max(0, this.paperJudgeLockGlintTimer - dt);
    }

    // Cache true locked aim centerline angle while aimLines are live so brush sweep matches fired bullets even if player dodges behind Boss
    if (boss.aimLines.length > 0) {
      const midLine = boss.aimLines[boss.aimLines.length >> 1];
      this.lastBossAimCenterAngle = Math.atan2(midLine.y2 - midLine.y1, midLine.x2 - midLine.x1);
    }

    // Trigger crisp follow-through brush sweep on Wave 1 fire, Phase 2 Wave 2 fire, OR Lamp 7+ ink_verdict_cross release
    const inTransition = boss.phaseTransitionTimer > 0;
    const isWave2AimActive = boss.attackKind === 'none' && boss.aimLines.length > 0 && !inTransition;
    if (
      this.lastBossAttackKind === 'ink_verdict_cross' &&
      boss.attackKind !== 'ink_verdict_cross' &&
      !inTransition
    ) {
      this.bossBrushSweepDuration = 0.3;
      this.bossBrushSweepTimer = 0.3;
      this.bossBrushSweepIsWave2 = true;
      this.bossBrushSweepAngle = this.lastBossAimCenterAngle ?? bossEntity.facingAngle;
      this.spawnInkBurst(this.bossBrushSprite.x, this.bossBrushSprite.y, 10, DANGER_VERMILION, 235, 0.55);
      this.spawnInkBurst(this.bossBrushSprite.x, this.bossBrushSprite.y, 6, PALETTE.lanternWarm, 185, 0.42);
    } else if (
      this.lastBossAttackKind === 'fan_barrage' &&
      boss.attackKind !== 'fan_barrage' &&
      !inTransition
    ) {
      // Shorten Wave 1 follow-through to 0.16s when Wave 2 is queued (0.30s delay) so the 0.14s backhand poise is clearly visible
      const wave1Dur = boss.aimLines.length > 0 ? 0.16 : 0.28;
      this.bossBrushSweepDuration = wave1Dur;
      this.bossBrushSweepTimer = wave1Dur;
      this.bossBrushSweepIsWave2 = false;
      this.bossBrushSweepAngle = this.lastBossAimCenterAngle ?? bossEntity.facingAngle;
      this.spawnInkBurst(this.bossBrushSprite.x, this.bossBrushSprite.y, 6, DANGER_VERMILION, 180, 0.45);
    } else if (
      this.lastBossAttackKind === 'none' &&
      this.lastBossAimLineCount > 0 &&
      boss.aimLines.length === 0 &&
      boss.attackKind === 'none' &&
      !inTransition
    ) {
      // Exact Phase 2 Wave 2 fire edge: triggers dramatic second vermilion brush whip & ink flare!
      this.bossBrushSweepDuration = 0.3;
      this.bossBrushSweepTimer = 0.3;
      this.bossBrushSweepIsWave2 = true;
      this.bossBrushSweepAngle = this.lastBossAimCenterAngle ?? bossEntity.facingAngle;
      this.spawnInkBurst(this.bossBrushSprite.x, this.bossBrushSprite.y, 8, DANGER_VERMILION, 220, 0.5);
      this.spawnInkBurst(this.bossBrushSprite.x, this.bossBrushSprite.y, 4, PALETTE.lanternWarm, 165, 0.38);
    }
    this.lastBossAttackKind = boss.attackKind;
    this.lastBossAimLineCount = boss.aimLines.length;
    if (this.bossBrushSweepTimer > 0) {
      this.bossBrushSweepTimer = Math.max(0, this.bossBrushSweepTimer - dt);
    }

    const t = bossEntity.bossAnimTime ?? this.renderTime;
    const isPhase2 = boss.phase >= 2;
    const p = clamp(boss.attackTelegraphProgress, 0, 1);
    const isExposed = (boss.exposeTimer ?? 0) > 0 && !inTransition;
    const expDur = Math.max(0.05, boss.exposeDuration ?? 0.9);
    const expFrac = isExposed ? clamp((boss.exposeTimer ?? 0) / expDur, 0, 1) : 0;
    const exposeBow = isExposed
      ? Math.sin(Math.min(1, (1 - expFrac) * 4.5) * Math.PI * 0.5) * Math.min(1, expFrac * 3.5)
      : 0;

    // Entrance ink-descent uniform scale, drop & alpha (uniform scale preserves hit-flash squash-stretch ratio)
    let entScale = 1;
    let entDropY = 0;
    let entAlpha = 1;
    if (this.paperJudgeEntranceTimer > 0) {
      const entT = clamp(
        1 - this.paperJudgeEntranceTimer / this.paperJudgeEntranceDuration,
        0,
        1,
      );
      const easeOut = 1 - (1 - entT) * (1 - entT) * (1 - entT);
      entScale = 0.58 + 0.42 * easeOut;
      entDropY = -(1 - easeOut) * 42;
      entAlpha = 0.32 + 0.68 * easeOut;
    }

    if (!inTransition) {
      this.paperJudgeTransitionSlamTriggered = false;
    }

    // Compute multi-part directional hit recoil + kinetic hitstop vibration ("顿帧颤动")
    const recoilDur = Math.max(0.01, this.bossHitRecoilDuration);
    const recoilFrac =
      this.bossHitRecoilTimer > 0
        ? clamp(this.bossHitRecoilTimer / recoilDur, 0, 1)
        : 0;
    const recoilEase = recoilFrac * recoilFrac;
    const recoilWave =
      recoilFrac > 0 ? Math.sin((1 - recoilFrac) * Math.PI) : 0;
    const recoilStr = recoilFrac > 0 ? this.bossHitRecoilStrength : 0;
    const allowKineticJitter = !this.isMotionReduced();
    const hitstopJitterAmp =
      allowKineticJitter && this.hitstopTimer > 0 && recoilFrac > 0 ? 3.6 * recoilStr : 0;
    const jitterX =
      hitstopJitterAmp > 0
        ? Math.sin(this.renderTime * 175) * hitstopJitterAmp
        : 0;
    const jitterY =
      hitstopJitterAmp > 0
        ? Math.cos(this.renderTime * 198) * hitstopJitterAmp * 0.65
        : 0;
    const bodyRecoilDist = 11.5 * recoilStr * recoilEase;

    // 1. Body kinematics
    const hoverY = Math.sin(t * 2.5) * 5.5;
    let bodyX = bossEntity.x + this.bossHitRecoilDirX * bodyRecoilDist + jitterX;
    let bodyY =
      bossEntity.y + hoverY + entDropY + this.bossHitRecoilDirY * bodyRecoilDist + jitterY;
    let bodyScale = (isPhase2 ? 1.05 : 1.0) * entScale;
    let bodyRot = Math.sin(t * 1.6) * 0.035;

    if (inTransition) {
      const tremor = allowKineticJitter ? Math.sin(this.renderTime * 46) * 3.8 : 0;
      bodyX += tremor;
      bodyY -= 14 * Math.sin(p * Math.PI);
      bodyScale = (1.08 + (allowKineticJitter ? Math.sin(this.renderTime * 38) * 0.045 : 0)) * entScale;
      bodyRot = allowKineticJitter ? Math.sin(this.renderTime * 28) * 0.06 : 0;
    } else if (boss.attackKind === 'ink_verdict_ring') {
      bodyY -= p * 8;
      bodyScale = (1.0 + p * 0.08) * entScale;
    } else if (isExposed) {
      // Bowed, lowered pen-rest posture signaling the 0.90s 「收笔露绽」 opening
      bodyY += 11 * exposeBow;
      bodyRot = 0.14 * exposeBow + Math.sin(this.renderTime * 6.5) * 0.02;
    }

    let bodyScaleX = bodyScale;
    let bodyScaleY = isExposed ? bodyScale * (1 - 0.05 * exposeBow) : bodyScale;
    if (recoilFrac > 0) {
      const squashAmt = (0.1 + 0.08 * recoilStr) * recoilEase;
      bodyScaleX *= 1 + squashAmt;
      bodyScaleY *= 1 - squashAmt * 0.82;
      const tiltSign = this.bossHitRecoilDirX >= 0 ? 1 : -1;
      bodyRot += tiltSign * 0.13 * recoilStr * recoilEase;
    } else if (bossEntity.hitFlashTimer > 0.055) {
      const bossPunch = clamp((bossEntity.hitFlashTimer - 0.055) / 0.055, 0, 1);
      bodyScaleX *= 1 + 0.1 * bossPunch;
      bodyScaleY *= 1 - 0.08 * bossPunch;
      bodyX += Math.sin(this.renderTime * 90) * 2.2 * bossPunch;
    }

    this.bossBodySprite
      .setVisible(true)
      .setPosition(bodyX, bodyY)
      .setScale(bodyScaleX, bodyScaleY)
      .setRotation(bodyRot)
      .setAlpha(entAlpha);

    // 2. Right-side Giant Cinnabar Brush kinematics (with independent heavy-hit outward whiplash)
    const whipOut = 15 * recoilStr * recoilWave;
    const whipRot = 0.28 * recoilStr * recoilWave;
    let brushX = bodyX + 70 + whipOut;
    let brushY = bodyY - 6 + Math.sin(t * 3.1 + 1.1) * 7.5 - whipOut * 0.35;
    let brushRot = -0.22 + Math.sin(t * 2.2) * 0.07 + whipRot;
    let brushScale = (isPhase2 ? 1.08 : 1.0) * entScale;

    if (inTransition) {
      brushX = bodyX + 86 + Math.sin(p * Math.PI) * 18;
      brushY = bodyY - 22;
      brushRot = -0.9 + p * 1.4;
      brushScale = 1.14 * entScale;
    } else if (boss.attackKind === 'fan_barrage') {
      // High ceremonial windup pulling back before sweeping the vermilion fan!
      brushX = bodyX + 74 + p * 18 + whipOut * 0.45;
      brushY = bodyY - 16 - p * 26;
      brushRot = -0.25 - p * 1.05 + whipRot * 0.45;
      brushScale = (1.04 + p * 0.12) * entScale;
    } else if (this.bossBrushSweepTimer > 0) {
      const sweepDur = Math.max(0.01, this.bossBrushSweepDuration);
      const sweepT = clamp(1 - this.bossBrushSweepTimer / sweepDur, 0, 1);
      const easeOut = 1 - (1 - sweepT) * (1 - sweepT);
      if (this.bossBrushSweepIsWave2) {
        // Dramatic reverse backhand calligraphic whip for Phase 2 staggered Wave 2!
        brushX = bodyX + 36 + Math.sin(easeOut * Math.PI) * 52;
        brushY = bodyY + 10 - Math.sin(easeOut * Math.PI) * 18;
        brushRot = 1.15 - easeOut * 2.35;
        brushScale = 1.18 * entScale;
      } else {
        brushX = bodyX + 54 - Math.sin(easeOut * Math.PI) * 36;
        brushY = bodyY + 12;
        brushRot = -1.2 + easeOut * 2.25;
        brushScale = 1.12 * entScale;
      }
    } else if (isWave2AimActive) {
      // Brief backhand poise right before Wave 2 whips out
      const w2p = clamp(boss.aimLines[0]?.progress ?? 0, 0, 1);
      brushX = bodyX + 42 - w2p * 14;
      brushY = bodyY + 14 - w2p * 16;
      brushRot = 0.85 + w2p * 0.35;
      brushScale = (1.08 + w2p * 0.1) * entScale;
    } else if (boss.attackKind === 'ink_verdict_ring') {
      // Pointed straight downward trembling as ink gathers for verdict shockwave
      brushX = bodyX + 66 + Math.sin(this.renderTime * 42) * 2.4;
      brushY = bodyY + 10 + p * 12;
      brushRot = Math.PI - 0.14;
    } else if (isExposed) {
      // Heavy lowered resting brush drooping slowly during 「收笔露绽」 (jumps wide when punished!)
      brushX = bodyX + 60 + whipOut * 1.15;
      brushY = bodyY + 24 + Math.sin(this.renderTime * 5.0) * 3.5 - whipOut * 0.4;
      brushRot = 0.82 + Math.sin(this.renderTime * 4.4) * 0.06 + whipRot * 1.1;
      brushScale = (isPhase2 ? 1.04 : 0.98) * entScale;
    }

    this.bossBrushSprite
      .setVisible(true)
      .setPosition(brushX, brushY)
      .setScale(brushScale)
      .setRotation(brushRot)
      .setAlpha(entAlpha);

    // 3. Left-side Floating Judgement Tablet kinematics (with independent heavy-hit outward whiplash)
    let tabX = bodyX - 70 - whipOut;
    let tabY = bodyY - 4 + Math.sin(t * 2.7 + 2.8) * 8 - whipOut * 0.3;
    let tabRot = 0.08 + Math.sin(t * 1.9 + 0.5) * 0.06 - whipRot;
    let tabScale = (isPhase2 ? 1.06 : 1.0) * entScale;

    if (inTransition) {
      // Dramatic heavy downward judgement stamp on Phase 2 shift!
      const slamCurve = p < 0.35 ? -24 * (p / 0.35) : -24 + ((p - 0.35) / 0.65) * 48;
      tabX = bodyX - 78;
      tabY = bodyY + slamCurve;
      tabRot = (1 - p) * -0.18;
      tabScale = 1.18 * entScale;
      // Beat-2 Phase-2 Tablet Slam (p >= 0.52): synchronized camera shock + vermilion-gold seal wave!
      if (boss.phase >= 2 && p >= 0.52 && !this.paperJudgeTransitionSlamTriggered) {
        this.paperJudgeTransitionSlamTriggered = true;
        this.addTrauma(0.46);
        this.addCameraKick(0, 1, 6.2);
        this.bossPhaseSealRingDuration = 0.38;
        this.bossPhaseSealRingTimer = this.bossPhaseSealRingDuration;
        this.bossPhaseSealRingX = tabX;
        this.bossPhaseSealRingY = tabY + 18;
        this.bossPhaseSealRingColor = EMBER_CINNABAR_FILL;
        this.bossPhaseSealRingMaxRadius = 170;
        this.spawnInkBurst(tabX, tabY + 18, 12, EMBER_CINNABAR_FILL, 235, 0.88, 14);
        this.spawnInkBurst(tabX, tabY + 18, 10, PALETTE.lanternWarm, 210, 0.82, 16);
        this.spawnInkBurst(tabX, tabY + 18, 8, 0xf3ecdd, 195, 0.72, 14);
      }
    } else if (boss.attackKind === 'summon_minions') {
      // Rises high & pulses while summoning talisman puppets
      tabX = bodyX - 74 - whipOut * 0.45;
      tabY = bodyY - 26 - p * 22;
      tabRot = Math.sin(this.renderTime * 22) * 0.14 - whipRot * 0.45;
      tabScale = (1.1 + p * 0.16) * entScale;
    } else if (isExposed) {
      // Tilts gently downward in slack recovery during 「收笔露绽」 (jars wide when punished!)
      tabX = bodyX - 66 - whipOut * 1.15;
      tabY = bodyY + 12 + Math.sin(this.renderTime * 4.8) * 2.5 - whipOut * 0.35;
      tabRot = -0.15 - whipRot * 1.1;
    }

    this.bossTabletSprite
      .setVisible(true)
      .setPosition(tabX, tabY)
      .setScale(tabScale)
      .setRotation(tabRot)
      .setAlpha(entAlpha);

    // 4. Shared silhouette-preserving hit flash / status tint across all 3 parts
    // Uses multiplicative warm tint (never setTintFill) so #1A1714 ink outlines, hat, 「判」 mask & tablet kanji stay crisp
    const heavyFlashActive =
      this.bossHitIsHeavy && this.bossHitRecoilTimer > recoilDur - 0.068;
    if (heavyFlashActive) {
      this.bossBodySprite.setTint(PALETTE.lanternWarm);
      this.bossBrushSprite.setTint(PALETTE.lanternWarm);
      this.bossTabletSprite.setTint(PALETTE.lanternWarm);
      this.paperJudgeHitRimAlpha = 0.88;
      this.paperJudgeHitRimHeavy = true;
      this.paperJudgeHitRimRadius = bossEntity.radius;
    } else if (bossEntity.hitFlashTimer > 0.06) {
      this.bossBodySprite.setTint(0xffe0a3);
      this.bossBrushSprite.setTint(0xffe0a3);
      this.bossTabletSprite.setTint(0xffe0a3);
      this.paperJudgeHitRimAlpha = clamp(
        (bossEntity.hitFlashTimer - 0.06) / 0.06,
        0.45,
        0.82,
      );
      this.paperJudgeHitRimHeavy = false;
      this.paperJudgeHitRimRadius = bossEntity.radius;
    } else {
      this.paperJudgeHitRimAlpha = 0;
      this.paperJudgeHitRimHeavy = false;
      if (inTransition) {
        if (this.bossBodySprite.isTinted) this.bossBodySprite.clearTint();
        this.bossBrushSprite.setTint(PALETTE.lanternWarm);
        this.bossTabletSprite.setTint(PALETTE.lanternWarm);
      } else if (bossEntity.frozenTimer > 0) {
        this.bossBodySprite.setTint(ELEMENT_COLORS.frost);
        this.bossBrushSprite.setTint(ELEMENT_COLORS.frost);
        this.bossTabletSprite.setTint(ELEMENT_COLORS.frost);
      } else if (isExposed) {
        if (this.bossBodySprite.isTinted) this.bossBodySprite.clearTint();
        this.bossBrushSprite.setTint(PALETTE.lanternWarm);
        this.bossTabletSprite.setTint(PALETTE.lanternWarm);
      } else {
        if (this.bossBodySprite.isTinted) this.bossBodySprite.clearTint();
        if (this.bossBrushSprite.isTinted) this.bossBrushSprite.clearTint();
        if (boss.attackKind === 'summon_minions') {
          this.bossTabletSprite.setTint(PALETTE.lanternWarm);
        } else if (this.bossTabletSprite.isTinted) {
          this.bossTabletSprite.clearTint();
        }
      }
    }
  }

  private drawBossLanternPillarBases(
    g: Phaser.GameObjects.Graphics,
    pillars: readonly BossLanternPillar[],
    hasCamCull: boolean,
    viewMinX: number,
    viewMaxX: number,
    viewMinY: number,
    viewMaxY: number,
  ): void {
    for (let i = 0; i < pillars.length; i++) {
      const pil = pillars[i];
      if (
        hasCamCull &&
        (pil.x + 48 < viewMinX ||
          pil.x - 48 > viewMaxX ||
          pil.y + 48 < viewMinY ||
          pil.y - 48 > viewMaxY)
      ) {
        continue;
      }
      const ch = clamp(pil.chargeProgress, 0, 1);
      // Soft ground shadow & carved stone base pedestal
      g.fillStyle(PALETTE.nightInk, 0.28);
      this.fillEllipseFast(g, pil.x, pil.y + 13, 38, 16);
      g.fillStyle(PALETTE.ricePaper, 0.92);
      this.fillDiscFast(g, pil.x, pil.y, 17);
      g.lineStyle(2.2, PALETTE.inkBlack, 0.88);
      this.strokeRingFast(g, pil.x, pil.y, 17);
      g.lineStyle(1.2, pil.lit ? PALETTE.lanternWarm : 0x6b5c49, pil.lit ? 0.85 : 0.4);
      this.strokeRingFast(g, pil.x, pil.y, 12);

      if (pil.lit) {
        const pulse = 0.55 + Math.sin(this.renderTime * 11 + i * 1.5) * 0.18;
        g.fillStyle(PALETTE.lanternWarm, 0.1 + ch * 0.16);
        this.fillDiscFast(g, pil.x, pil.y, 24 + ch * 12);
        if (ch > 0.05) {
          const shrinkR = Math.max(11, 34 - ch * 20);
          g.lineStyle(2.0, DANGER_VERMILION, (0.4 + ch * 0.52) * pulse);
          this.strokeRingFast(g, pil.x, pil.y, shrinkR);
        }
      }
    }
  }

  private drawBossTelemetryZones(
    g: Phaser.GameObjects.Graphics,
    zones: readonly BossTelemetryZone[],
    hasCamCull: boolean,
    viewMinX: number,
    viewMaxX: number,
    viewMinY: number,
    viewMaxY: number,
    isPaperJudgeSeal = false,
  ): void {
    const isLow = this.graphicsQuality === 'low';
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const pad = z.radius + 16;
      if (
        hasCamCull &&
        (z.x + pad < viewMinX ||
          z.x - pad > viewMaxX ||
          z.y + pad < viewMinY ||
          z.y - pad > viewMaxY)
      ) {
        continue;
      }

      const p = clamp(z.progress, 0, 1);
      if (isPaperJudgeSeal) {
        if (z.active) {
          // Paper Judge Lamp 7+ 「朱砂勾印」 0.22s post-detonation incandescent white-gold closure flash
          const fade = p;
          g.fillStyle(0xfff3d6, 0.22 * fade);
          this.fillDiscFast(g, z.x, z.y, z.radius * (0.78 + (1 - fade) * 0.22));
          g.fillStyle(EMBER_CINNABAR_FILL, 0.14 * fade);
          this.fillDiscFast(g, z.x, z.y, z.radius);
          g.lineStyle(3.2 * fade + 0.8, 0xfff3d6, 0.92 * fade);
          this.strokeRingFast(g, z.x, z.y, z.radius);
          g.lineStyle(2.0 * fade + 0.6, DANGER_VERMILION, 0.78 * fade);
          this.strokeRingFast(g, z.x, z.y, z.radius * (0.7 + (1 - fade) * 0.26));
          if (!isLow) {
            g.lineStyle(2.0 * fade + 0.5, 0xfff3d6, 0.86 * fade);
            for (let k = 0; k < 4; k++) {
              const a = k * (Math.PI * 0.5);
              const cos = Math.cos(a);
              const sin = Math.sin(a);
              g.lineBetween(
                z.x + cos * (z.radius * 0.35),
                z.y + sin * (z.radius * 0.35),
                z.x + cos * (z.radius * 1.04),
                z.y + sin * (z.radius * 1.04),
              );
            }
          }
        } else {
          // Paper Judge Lamp 7+ 「朱砂勾印」 0.85s delayed seal telegraph (zero earcut)
          const nearBurst = p > 0.78;
          const flashBoost =
            nearBurst && !this.isMotionReduced()
              ? 0.24 * (0.5 + 0.5 * Math.sin(this.renderTime * 52))
              : nearBurst
                ? 0.14
                : 0;
          const shrinkR = Math.max(8, z.radius * (1 - p));

          g.fillStyle(DANGER_VERMILION, 0.08 + p * 0.14 + flashBoost * 0.35);
          this.fillDiscFast(g, z.x, z.y, z.radius);

          g.lineStyle(3.0, DANGER_VERMILION, 0.84 + p * 0.16);
          this.strokeRingFast(g, z.x, z.y, z.radius);
          if (!isLow) {
            g.lineStyle(1.4, PALETTE.lanternWarm, 0.56 + p * 0.34 + flashBoost);
            this.strokeRingFast(g, z.x, z.y, Math.max(8, z.radius - 4));
          }

          // Exact linear shrinking countdown inner ring: r * (1 - progress)
          g.lineStyle(
            nearBurst ? 3.0 : 2.2,
            nearBurst ? 0xfff3d6 : DANGER_VERMILION,
            0.9,
          );
          this.strokeRingFast(g, z.x, z.y, shrinkR);

          // Cardinal cinnabar seal ticks + crisp center crosshair
          g.lineStyle(2.0, DANGER_VERMILION, 0.78 + p * 0.2);
          for (let k = 0; k < 4; k++) {
            const a = k * (Math.PI * 0.5);
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineBetween(
              z.x + cos * (z.radius - 13),
              z.y + sin * (z.radius - 13),
              z.x + cos * (z.radius + 4),
              z.y + sin * (z.radius + 4),
            );
          }
          if (!isLow) {
            g.lineStyle(1.6, nearBurst ? 0xfff3d6 : PALETTE.inkBlack, 0.65);
            g.lineBetween(z.x - 10, z.y, z.x + 10, z.y);
            g.lineBetween(z.x, z.y - 10, z.x, z.y + 10);
          }
        }
        continue;
      }

      if (z.active) {
        // Residual scorched ember bloom after detonation (0.35s clean fade, zero visual clutter)
        const fade = p;
        g.fillStyle(EMBER_CINNABAR_FILL, 0.16 * fade);
        this.fillDiscFast(g, z.x, z.y, z.radius);
        g.fillStyle(PALETTE.lanternWarm, 0.12 * fade);
        this.fillDiscFast(g, z.x, z.y, z.radius * 0.62);
        g.lineStyle(2.2, PALETTE.inkBlack, 0.42 * fade);
        this.strokeRingFast(g, z.x, z.y, z.radius);
        g.lineStyle(1.6, PALETTE.lanternWarm, 0.72 * fade);
        this.strokeRingFast(g, z.x, z.y, z.radius * (0.72 + (1 - fade) * 0.25));
      } else {
        // Telegraphing red-gold shrinking convergence ring (high contrast, translucent fill so player stays clear)
        const nearBurst = p > 0.82;
        const flashBoost = nearBurst
          ? 0.22 * (0.5 + 0.5 * Math.sin(this.renderTime * 48))
          : 0;
        const shrinkR = Math.max(12, z.radius * (1 - p * 0.86));

        g.fillStyle(DANGER_VERMILION, 0.05 + p * 0.11 + flashBoost * 0.4);
        this.fillDiscFast(g, z.x, z.y, z.radius);

        // Outer crisp vermilion border + warm golden rim
        g.lineStyle(2.6, DANGER_VERMILION, 0.76 + p * 0.22);
        this.strokeRingFast(g, z.x, z.y, z.radius);
        g.lineStyle(1.4, PALETTE.lanternWarm, 0.55 + p * 0.35 + flashBoost);
        this.strokeRingFast(g, z.x, z.y, z.radius - 4);

        // Shrinking golden-vermilion convergence countdown ring
        g.lineStyle(nearBurst ? 2.8 : 2.0, nearBurst ? 0xfff0cf : PALETTE.lanternWarm, 0.88);
        this.strokeRingFast(g, z.x, z.y, shrinkR);

        // Four subtle ink-gold cardinal notches on perimeter for architectural rhythm
        g.lineStyle(1.8, PALETTE.inkBlack, 0.55);
        for (let k = 0; k < 4; k++) {
          const a = k * (Math.PI * 0.5);
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          g.lineBetween(
            z.x + cos * (z.radius - 8),
            z.y + sin * (z.radius - 8),
            z.x + cos * (z.radius + 3),
            z.y + sin * (z.radius + 3),
          );
        }
      }
    }
  }

  /**
   * Night 20 Ink Sea Lord Lamp 7+ 「墨印裂界」 alternating safe/danger ring overlay.
   * 100% zero-earcut (`fillDiscFast` / `strokeRingFast` / `lineBetween`), zero per-frame allocations.
   */
  private drawInkSeaSealCollapseRing(
    g: Phaser.GameObjects.Graphics,
    boss: BossStateSnapshot,
  ): void {
    const mode = boss.ringSafeMode;
    const rawR = boss.ringSafeBoundaryRadius;
    if (!mode || typeof rawR !== 'number' || !Number.isFinite(rawR) || rawR <= 0) {
      return;
    }
    const cx = this.arena.width * 0.5;
    const cy = this.arena.height * 0.5;
    const r = rawR;
    const isCharging = boss.attackKind === 'ink_seal_collapse';
    const p = isCharging ? clamp(boss.attackTelegraphProgress, 0, 1) : 1;
    const isLow = this.graphicsQuality === 'low';
    const fade = isCharging ? 1 : 0.45;
    const nearDetonate = isCharging && p > 0.78;
    const pulse =
      nearDetonate && !this.isMotionReduced()
        ? 0.16 * (0.5 + 0.5 * Math.sin(this.renderTime * 48))
        : 0;

    if (mode === 'inner_safe') {
      // Inner safe eye (<= R): warm lantern-gold calm sanctuary glow + crisp gold boundary ring
      g.fillStyle(PALETTE.lanternWarm, 0.11 * fade);
      this.fillDiscFast(g, cx, cy, r);
      g.lineStyle(3.4, PALETTE.lanternWarm, (0.86 + pulse * 0.5) * fade);
      this.strokeRingFast(g, cx, cy, r);
      if (!isLow) {
        g.lineStyle(1.4, 0xfff3d6, 0.76 * fade);
        this.strokeRingFast(g, cx, cy, Math.max(10, r - 4));
      }

      // Outer danger annulus (> R): outer cinnabar perimeter + contracting countdown ring toward R
      const safeHalfSpan = Math.max(
        r + 90,
        Math.min(
          cx - this.arena.wallInset - (boss.inkSeaInset ?? 0),
          cy - this.arena.wallInset - (boss.inkSeaInset ?? 0),
        ),
      );
      const outerWarnR = Math.min(r + 220, safeHalfSpan);
      g.lineStyle(2.6, DANGER_VERMILION, (0.68 + p * 0.24) * fade);
      this.strokeRingFast(g, cx, cy, outerWarnR);
      if (isCharging) {
        const contractR = outerWarnR - (outerWarnR - r) * p;
        g.lineStyle(
          nearDetonate ? 3.2 : 2.4,
          nearDetonate ? 0xfff3d6 : DANGER_VERMILION,
          0.86 + pulse * 0.5,
        );
        this.strokeRingFast(g, cx, cy, contractR);
      }

      // 4 inward-pointing warm lantern-gold arrows guiding player INTO the safe eye (lineBetween only)
      const arrowOuter = r + 34;
      const arrowTip = r + 8;
      for (let k = 0; k < 4; k++) {
        const a = k * (Math.PI * 0.5) + Math.PI * 0.25;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const perpX = -sin;
        const perpY = cos;
        const sx = cx + cos * arrowOuter;
        const sy = cy + sin * arrowOuter;
        const tx = cx + cos * arrowTip;
        const ty = cy + sin * arrowTip;
        g.lineStyle(2.4, PALETTE.lanternWarm, 0.9 * fade);
        g.lineBetween(sx, sy, tx, ty);
        g.lineBetween(tx, ty, tx + cos * 10 + perpX * 6.5, ty + sin * 10 + perpY * 6.5);
        g.lineBetween(tx, ty, tx + cos * 10 - perpX * 6.5, ty + sin * 10 - perpY * 6.5);
      }

      if (!isLow) {
        // Subtle outer danger radial warning ticks
        g.lineStyle(1.8, DANGER_VERMILION, 0.44 * fade);
        for (let k = 0; k < 4; k++) {
          const a = k * (Math.PI * 0.5);
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          g.lineBetween(
            cx + cos * (r + 18),
            cy + sin * (r + 18),
            cx + cos * (outerWarnR - 6),
            cy + sin * (outerWarnR - 6),
          );
        }
      }
    } else {
      // 'outer_safe': Inner danger core (<= R) in deep ink-vermilion + contracting countdown ring
      g.fillStyle(PALETTE.nightInk, (0.14 + p * 0.1) * fade);
      this.fillDiscFast(g, cx, cy, r);
      g.fillStyle(DANGER_VERMILION, (0.09 + p * 0.14 + pulse * 0.4) * fade);
      this.fillDiscFast(g, cx, cy, r);
      g.lineStyle(2.4, DANGER_VERMILION, (0.76 + p * 0.2) * fade);
      this.strokeRingFast(g, cx, cy, Math.max(10, r - 4));

      if (isCharging) {
        const shrinkR = Math.max(12, r * (1 - p * 0.86));
        g.lineStyle(
          nearDetonate ? 3.0 : 2.2,
          nearDetonate ? 0xfff3d6 : DANGER_VERMILION,
          0.88 + pulse * 0.5,
        );
        this.strokeRingFast(g, cx, cy, shrinkR);
      }

      if (!isLow) {
        // Faint diagonal danger cross inside the unsafe inner circle (skipped on low quality)
        const crossHalf = r * 0.62;
        g.lineStyle(1.8, DANGER_VERMILION, (0.36 + p * 0.24) * fade);
        g.lineBetween(cx - crossHalf, cy - crossHalf, cx + crossHalf, cy + crossHalf);
        g.lineBetween(cx + crossHalf, cy - crossHalf, cx - crossHalf, cy + crossHalf);
      }

      // Outer safe perimeter boundary R highlighted in warm lantern gold + 4 outward-pointing gold arrows
      g.lineStyle(3.4, PALETTE.lanternWarm, (0.88 + pulse * 0.4) * fade);
      this.strokeRingFast(g, cx, cy, r);
      if (!isLow) {
        g.lineStyle(1.4, 0xfff3d6, 0.78 * fade);
        this.strokeRingFast(g, cx, cy, r + 5);
      }

      const arrowStart = r + 8;
      const arrowTip = r + 34;
      for (let k = 0; k < 4; k++) {
        const a = k * (Math.PI * 0.5) + Math.PI * 0.25;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const perpX = -sin;
        const perpY = cos;
        const sx = cx + cos * arrowStart;
        const sy = cy + sin * arrowStart;
        const tx = cx + cos * arrowTip;
        const ty = cy + sin * arrowTip;
        g.lineStyle(2.4, PALETTE.lanternWarm, 0.9 * fade);
        g.lineBetween(sx, sy, tx, ty);
        g.lineBetween(tx, ty, tx - cos * 10 + perpX * 6.5, ty - sin * 10 + perpY * 6.5);
        g.lineBetween(tx, ty, tx - cos * 10 - perpX * 6.5, ty - sin * 10 - perpY * 6.5);
      }
    }
  }

  /**
   * Procedural sumi-e Xuan-paper vector rendering for Night 14 Boss: Thousand Lantern Pavilion (千灯阁)
   * + its 4 raised arena lantern pillars. Zero texture uploads, frustum-culled, 60Hz safe.
   */
  private drawThousandLanternPavilion(
    bossEntity: EnemyEntity,
    boss: BossStateSnapshot,
  ): void {
    const g = this.bossPavilionGraphics;
    g.clear();
    if (!this.bossPavilionVisible) {
      g.setVisible(true);
      this.bossPavilionVisible = true;
    }

    const cam = this.scene.cameras?.main;
    const hasCamCull =
      cam !== undefined && cam.width > 0 && cam.height > 0 && cam.zoom > 0;
    const invZoom = hasCamCull ? 1 / cam.zoom : 1;
    const viewMinX = hasCamCull ? cam.scrollX - 110 : -Infinity;
    const viewMaxX = hasCamCull ? cam.scrollX + cam.width * invZoom + 110 : Infinity;
    const viewMinY = hasCamCull ? cam.scrollY - 110 : -Infinity;
    const viewMaxY = hasCamCull ? cam.scrollY + cam.height * invZoom + 110 : Infinity;

    const recoilDur = Math.max(0.01, this.bossHitRecoilDuration);
    const recoilFrac =
      this.bossHitRecoilTimer > 0
        ? clamp(this.bossHitRecoilTimer / recoilDur, 0, 1)
        : 0;
    const recoilEase = recoilFrac * recoilFrac;
    const recoilWave =
      recoilFrac > 0 ? Math.sin((1 - recoilFrac) * Math.PI) : 0;
    const recoilStr = recoilFrac > 0 ? this.bossHitRecoilStrength : 0;
    const pillarResonance = recoilFrac > 0 && this.bossHitIsHeavy;

    // 1. Orbiting Lantern Pillar Towers (4 Courtyard Pillars with sympathetic resonance on heavy/expose hits!)
    if (boss.pillars && boss.pillars.length > 0) {
      for (let i = 0; i < boss.pillars.length; i++) {
        const pil = boss.pillars[i];
        if (
          hasCamCull &&
          (pil.x < viewMinX ||
            pil.x > viewMaxX ||
            pil.y < viewMinY ||
            pil.y > viewMaxY)
        ) {
          continue;
        }
        const ch = clamp(pil.chargeProgress, 0, 1);
        const flicker = 0.85 + Math.sin(this.renderTime * 14 + i * 2.1) * 0.15;
        const px =
          pil.x +
          (pillarResonance
            ? Math.sin(this.renderTime * 135 + i * 1.7) * 2.8 * recoilStr * recoilEase
            : 0);
        const py =
          pil.y - (pillarResonance ? 3.0 * recoilStr * recoilWave : 0);

        // Ink pillar column
        g.fillStyle(PALETTE.inkBlack, 0.96);
        g.fillRect(px - 6, py - 26, 12, 28);
        g.lineStyle(1.2, PALETTE.ricePaper, 0.55);
        g.strokeRect(px - 6, py - 26, 12, 28);

        // Lantern chamber housing
        const coreColor = pil.lit ? PALETTE.lanternWarm : 0x453b31;
        g.fillStyle(coreColor, pil.lit ? 0.95 : 0.72);
        g.fillRect(px - 7, py - 38, 14, 14);
        g.lineStyle(1.8, PALETTE.inkBlack, 0.95);
        g.strokeRect(px - 7, py - 38, 14, 14);

        // Mini upturned flying eave cap (direct triangles, zero earcut)
        g.fillStyle(PALETTE.inkBlack, 0.98);
        g.fillTriangle(px - 16, py - 37, px - 9, py - 43, px + 16, py - 37);
        g.fillTriangle(px - 9, py - 43, px, py - 49, px + 9, py - 43);
        g.fillTriangle(px - 9, py - 43, px + 9, py - 43, px + 16, py - 37);

        // Sympathetic golden-ivory resonance ring around pillar lantern when main pagoda takes heavy/expose blow OR reverses orbit spin
        if (pillarResonance || this.pavilionSpinFlipTimer > 0) {
          const flipFrac =
            this.pavilionSpinFlipTimer > 0
              ? clamp(this.pavilionSpinFlipTimer / this.pavilionSpinFlipDuration, 0, 1)
              : 0;
          const activeFrac = Math.max(pillarResonance ? recoilFrac : 0, flipFrac);
          const resR = 14 + (1 - activeFrac) * 24;
          g.lineStyle(
            2.4 * activeFrac + 0.6,
            flipFrac >= recoilFrac || this.bossHitIsExpose
              ? 0xfff3d6
              : PALETTE.lanternWarm,
            activeFrac * 0.9,
          );
          this.strokeRingFast(g, px, py - 31, resR);
        }

        // Glowing vermilion-gold fire core when lit
        if (pil.lit) {
          const coreR = (4.2 + ch * 3.4) * flicker;
          g.fillStyle(DANGER_VERMILION, 0.45 + ch * 0.45);
          this.fillDiscFast(g, px, py - 31, coreR + 3, CIRCLE_LUT_6);
          g.fillStyle(PALETTE.lanternWarm, 0.98);
          this.fillDiscFast(g, px, py - 31, coreR, CIRCLE_LUT_6);
          g.fillStyle(0xfff7df, 0.92);
          this.fillDiamondFast(g, px, py - 31, Math.max(2.0, coreR * 0.48));
        }
      }
    }

    // 2. Main Multi-Eaved Water-Ink Pagoda Body (千灯阁)
    if (
      hasCamCull &&
      (bossEntity.x < viewMinX ||
        bossEntity.x > viewMaxX ||
        bossEntity.y < viewMinY ||
        bossEntity.y > viewMaxY)
    ) {
      return;
    }

    const t = bossEntity.bossAnimTime ?? this.renderTime;
    const isPhase2 = boss.phase >= 2;
    const inTransition = boss.phaseTransitionTimer > 0;
    const isExposed = (boss.exposeTimer ?? 0) > 0 && !inTransition;
    if (!inTransition) {
      this.pavilionTransitionIgnitionTriggered = false;
    }
    const heavyFlashActive =
      this.bossHitIsHeavy && this.bossHitRecoilTimer > recoilDur - 0.068;
    const hitFlash = heavyFlashActive || bossEntity.hitFlashTimer > 0.06;
    const isFrozen = bossEntity.frozenTimer > 0;

    const allowKineticJitter = !this.isMotionReduced();
    const hitstopJitterAmp =
      allowKineticJitter && this.hitstopTimer > 0 && recoilFrac > 0 ? 3.8 * recoilStr : 0;
    const jitterX =
      hitstopJitterAmp > 0
        ? Math.sin(this.renderTime * 175) * hitstopJitterAmp
        : 0;
    const jitterY =
      hitstopJitterAmp > 0
        ? Math.cos(this.renderTime * 198) * hitstopJitterAmp * 0.65
        : 0;
    const bodyRecoilDist = 9.5 * recoilStr * recoilEase;

    let bx = bossEntity.x + this.bossHitRecoilDirX * bodyRecoilDist + jitterX;
    let by =
      bossEntity.y +
      Math.sin(t * 2.1) * (isExposed ? 1.8 : 4.5) +
      this.bossHitRecoilDirY * bodyRecoilDist +
      jitterY;
    if (inTransition) {
      const tp = clamp(boss.attackTelegraphProgress, 0, 1);
      if (allowKineticJitter) {
        bx += Math.sin(this.renderTime * 48) * 3.6;
      }
      by -= Math.sin(tp * Math.PI) * 14;
      // Beat-2 「二重檐 · 四柱齐燃」 synchronized ignition burst at p >= 0.56
      if (
        boss.phase >= 2 &&
        tp >= 0.56 &&
        !this.pavilionTransitionIgnitionTriggered
      ) {
        this.pavilionTransitionIgnitionTriggered = true;
        this.addTrauma(0.48);
        this.addCameraKick(0, -1, 6.0);
        this.bossPhaseSealRingDuration = 0.42;
        this.bossPhaseSealRingTimer = this.bossPhaseSealRingDuration;
        this.bossPhaseSealRingX = bossEntity.x;
        this.bossPhaseSealRingY = bossEntity.y - 10;
        this.bossPhaseSealRingColor = PALETTE.lanternWarm;
        this.bossPhaseSealRingMaxRadius = 210;
        this.spawnInkBurst(bossEntity.x, bossEntity.y - 12, 14, PALETTE.lanternWarm, 265, 0.96, 18);
        this.spawnInkBurst(bossEntity.x, bossEntity.y - 12, 10, EMBER_CINNABAR_FILL, 240, 0.88, 16);
        if (boss.pillars && boss.pillars.length > 0) {
          for (let pi = 0; pi < boss.pillars.length; pi++) {
            const pil = boss.pillars[pi];
            this.spawnInkBurst(pil.x, pil.y - 31, 7, PALETTE.lanternWarm, 185, 0.72, 10);
            this.spawnInkBurst(pil.x, pil.y - 31, 5, EMBER_CINNABAR_FILL, 165, 0.65, 10);
          }
        }
      }
    } else if (isExposed) {
      by += 4.2;
    } else if (recoilFrac === 0 && bossEntity.hitFlashTimer > 0.055) {
      const punch = clamp((bossEntity.hitFlashTimer - 0.055) / 0.055, 0, 1);
      bx += Math.sin(this.renderTime * 92) * 2.4 * punch;
      by -= 1.6 * punch;
    }

    const inkFill = heavyFlashActive
      ? 0x6b4f2b
      : hitFlash
        ? 0x4a3d30
        : isFrozen
          ? ELEMENT_COLORS.frost
          : PALETTE.inkBlack;
    const inkStroke = hitFlash
      ? PALETTE.lanternWarm
      : isFrozen
        ? 0xd6f4fa
        : PALETTE.ricePaper;
    const trimColor = hitFlash
      ? heavyFlashActive && this.bossHitIsExpose
        ? 0xfff3d6
        : PALETTE.lanternWarm
      : isPhase2 || inTransition
        ? PALETTE.lanternWarm
        : PALETTE.ricePaper;
    const windowGlow = isPhase2 ? 0xffd27a : PALETTE.lanternWarm;
    const flicker = 0.86 + Math.sin(this.renderTime * 9.5) * 0.14;

    // A. Stepped Xuan-Ink Plinth Base
    g.fillStyle(inkFill, 0.96);
    g.fillRect(bx - 52, by + 26, 104, 18);
    g.lineStyle(hitFlash ? 2.4 : 1.6, trimColor, hitFlash ? 0.95 : isPhase2 ? 0.85 : 0.45);
    g.strokeRect(bx - 52, by + 26, 104, 18);

    // B. First Tier Chamber (一重檐阁身) + 3 Warm Lantern Windows
    g.fillStyle(inkFill, 0.97);
    g.fillRect(bx - 42, by - 4, 84, 32);
    g.lineStyle(hitFlash ? 2.4 : 1.5, inkStroke, hitFlash ? 0.95 : 0.5);
    g.strokeRect(bx - 42, by - 4, 84, 32);

    for (let w = -1; w <= 1; w++) {
      const wx = bx + w * 24;
      g.fillStyle(DANGER_VERMILION, (isPhase2 ? 0.82 : 0.62) * flicker);
      g.fillRect(wx - 7, by + 2, 14, 19);
      g.fillStyle(windowGlow, (isPhase2 ? 0.98 : 0.88) * flicker);
      g.fillRect(wx - 4.5, by + 5, 9, 13);
    }

    // C. Sweeping Lower Upturned Flying Eaves (一重飞檐翘角 — pre-triangulated, zero earcut)
    g.fillStyle(inkFill, 0.99);
    g.fillTriangle(bx - 36, by - 22, bx + 36, by - 22, bx + 56, by + 3);
    g.fillTriangle(bx - 36, by - 22, bx + 56, by + 3, bx - 56, by + 3);
    g.fillTriangle(bx - 70, by - 2, bx - 52, by - 12, bx - 56, by + 3);
    g.fillTriangle(bx - 52, by - 12, bx - 36, by - 22, bx - 56, by + 3);
    g.fillTriangle(bx + 70, by - 2, bx + 52, by - 12, bx + 56, by + 3);
    g.fillTriangle(bx + 52, by - 12, bx + 36, by - 22, bx + 56, by + 3);
    g.lineStyle(hitFlash ? 2.6 : isPhase2 ? 2.0 : 1.4, trimColor, hitFlash ? 0.96 : isPhase2 ? 0.92 : 0.58);
    g.lineBetween(bx - 68, by - 2, bx - 36, by - 21);
    g.lineBetween(bx - 36, by - 21, bx + 36, by - 21);
    g.lineBetween(bx + 36, by - 21, bx + 68, by - 2);

    // D. Second Tier Chamber (二重檐阁身) + Central Gilded Sanctuary Lantern
    g.fillStyle(inkFill, 0.98);
    g.fillRect(bx - 28, by - 42, 56, 22);
    g.lineStyle(hitFlash ? 2.2 : 1.4, trimColor, hitFlash ? 0.94 : isPhase2 ? 0.82 : 0.45);
    g.strokeRect(bx - 28, by - 42, 56, 22);

    g.fillStyle(DANGER_VERMILION, (isPhase2 ? 0.92 : 0.72) * flicker);
    g.fillRect(bx - 12, by - 38, 24, 14);
    g.fillStyle(windowGlow, 0.96 * flicker);
    g.fillRect(bx - 8, by - 36, 16, 10);

    // E. Sweeping Upper Upturned Flying Eaves (二重飞檐 — pre-triangulated, zero earcut) + Pagoda Spire Finial
    g.fillStyle(inkFill, 0.99);
    g.fillTriangle(bx - 34, by - 50, bx, by - 66, bx + 34, by - 50);
    g.fillTriangle(bx - 34, by - 50, bx + 34, by - 50, bx + 38, by - 36);
    g.fillTriangle(bx - 34, by - 50, bx + 38, by - 36, bx - 38, by - 36);
    g.fillTriangle(bx - 52, by - 40, bx - 34, by - 50, bx - 38, by - 36);
    g.fillTriangle(bx + 52, by - 40, bx + 34, by - 50, bx + 38, by - 36);
    g.lineStyle(hitFlash ? 2.6 : isPhase2 ? 2.0 : 1.3, trimColor, hitFlash ? 0.98 : isPhase2 ? 0.95 : 0.62);
    g.lineBetween(bx - 50, by - 40, bx, by - 65);
    g.lineBetween(bx, by - 65, bx + 50, by - 40);

    // Hanging miniature red-gold lanterns beneath both eaves tips (swing wildly on heavy/expose hits!)
    for (let li = 0; li < PAVILION_HANGING_LANTERN_OFFSETS.length; li++) {
      const swayX =
        recoilFrac > 0
          ? Math.sin(this.renderTime * 38 + li * 1.4) * 9.5 * recoilStr * recoilWave
          : 0;
      const swayY = recoilFrac > 0 ? -3.8 * recoilStr * recoilWave : 0;
      const lx = bx + PAVILION_HANGING_LANTERN_OFFSETS[li][0] + swayX;
      const ly =
        by +
        PAVILION_HANGING_LANTERN_OFFSETS[li][1] +
        Math.sin(this.renderTime * 5 + li) * 1.4 +
        swayY;
      g.fillStyle(DANGER_VERMILION, 0.9);
      this.fillDiscFast(g, lx, ly, isPhase2 ? 5.2 : 4.2, CIRCLE_LUT_6);
      g.fillStyle(PALETTE.lanternWarm, 0.96);
      this.fillDiamondFast(g, lx, ly, isPhase2 ? 3.0 : 2.3);
    }

    // Spire pearl (宝珠)
    g.fillStyle(DANGER_VERMILION, 0.55);
    this.fillDiscFast(g, bx, by - 71, isPhase2 ? 9.5 : 7.0, CIRCLE_LUT_8);
    g.fillStyle(PALETTE.lanternWarm, 0.98);
    this.fillDiscFast(g, bx, by - 71, isPhase2 ? 5.6 : 4.2, CIRCLE_LUT_6);
    g.fillStyle(0xfff7df, 0.95);
    this.fillDiamondFast(g, bx, by - 71, 2.5);

    // F. Phase 2 Rotating Eight-Lantern Crown Halo
    if (isPhase2) {
      const haloRot = this.renderTime * 1.35;
      const haloR = bossEntity.radius + 18;
      for (let k = 0; k < 8; k++) {
        const a = haloRot + (k / 8) * Math.PI * 2;
        const hx = bx + Math.cos(a) * haloR;
        const hy = by - 12 + Math.sin(a) * (haloR * 0.56);
        g.fillStyle(DANGER_VERMILION, 0.52);
        this.fillDiscFast(g, hx, hy, 5.4, CIRCLE_LUT_6);
        g.fillStyle(PALETTE.lanternWarm, 0.96);
        this.fillDiamondFast(g, hx, hy, 3.2);
      }
    }
  }

  /**
   * Night 20 Encroaching Ink Sea boundary (吞噬场地边缘):
   * Layered sumi-e ink tide masks along all 4 courtyard borders + undulating wave rim
   * + pulsing vermilion dashed preview rectangle at `inkSeaTargetInset`. Zero allocations.
   */
  private drawInkSeaBoundary(
    g: Phaser.GameObjects.Graphics,
    boss: BossStateSnapshot,
  ): void {
    const wi = this.arena.wallInset;
    const w = this.arena.width;
    const h = this.arena.height;
    const innerW = w - wi * 2;
    const innerH = h - wi * 2;
    const phase = boss.phase;
    const maxInset = Math.max(0, Math.min(innerW, innerH) * 0.5);
    const inset = clamp(boss.inkSeaInset ?? 0, 0, maxInset);
    const targetInset = clamp(boss.inkSeaTargetInset ?? 0, 0, maxInset);

    if (inset > 0.5) {
      const midH = Math.max(0, innerH - inset * 2);
      const baseAlpha = phase >= 3 ? 0.72 : phase === 2 ? 0.66 : 0.58;

      // 1. Non-overlapping 4-sided deep night-ink sea strips (uniform alpha, no corner double-fill)
      // South strip preserves full-alpha 42px shoreline band, then soft-fades behind the bottom HandUI dock
      const safeMaxY = h - wi - inset;
      const southShoreH = Math.min(inset, 42);
      const southDeepH = inset - southShoreH;
      g.fillStyle(PALETTE.nightInk, baseAlpha);
      g.fillRect(wi, wi, innerW, inset);
      g.fillRect(wi, safeMaxY, innerW, southShoreH);
      if (midH > 0) {
        g.fillRect(wi, wi + inset, inset, midH);
        g.fillRect(w - wi - inset, wi + inset, inset, midH);
      }
      if (southDeepH > 0) {
        const southDeepAlpha = Math.min(0.32, baseAlpha * 0.36);
        g.fillStyle(PALETTE.nightInk, southDeepAlpha);
        g.fillRect(wi, safeMaxY + southShoreH, innerW, southDeepH);
      }

      // 2. Soft inner ink-wash tide rim + wave crests + safe-zone highlight border (omitted once center is fully swallowed)
      const safeMinX = wi + inset;
      const safeMaxX = w - wi - inset;
      const safeMinY = wi + inset;
      const safeW = Math.max(0, safeMaxX - safeMinX);
      const safeH = Math.max(0, safeMaxY - safeMinY);

      if (safeW > 0.5 && safeH > 0.5) {
        const washBand = Math.min(20, inset * 0.55);
        g.fillStyle(PALETTE.inkBlack, 0.24);
        g.fillRect(safeMinX - washBand, safeMinY - washBand, safeW + washBand * 2, washBand);
        g.fillRect(safeMinX - washBand, safeMaxY, safeW + washBand * 2, washBand);
        g.fillRect(safeMinX - washBand, safeMinY, washBand, safeH);
        g.fillRect(safeMaxX, safeMinY, washBand, safeH);

        // 3. Undulating sumi-e ink wave crests along all 4 safe-zone inner edges
        const waveAmp = phase >= 3 ? 6.5 : phase === 2 ? 5.2 : 4.0;
        const waveT = this.renderTime * (phase >= 3 ? 3.8 : 2.8);
        const rimColor = phase >= 3 ? DANGER_VERMILION : phase === 2 ? 0xa33728 : PALETTE.inkBlack;

        const q = this.graphicsQuality;
        const hSegs = q === 'low' ? 8 : q === 'medium' ? 12 : 24;
        const hStep = safeW / hSegs;
        g.lineStyle(3.2, PALETTE.inkBlack, 0.9);
        for (let s = 0; s < hSegs; s++) {
          const x0 = safeMinX + s * hStep;
          const x1 = x0 + hStep;
          const off0 = Math.sin(waveT + s * 0.72) * waveAmp;
          const off1 = Math.sin(waveT + (s + 1) * 0.72) * waveAmp;
          g.lineBetween(x0, safeMinY + off0, x1, safeMinY + off1);
          g.lineBetween(x0, safeMaxY - off0, x1, safeMaxY - off1);
        }
        const vSegs = q === 'low' ? 6 : q === 'medium' ? 8 : 16;
        const vStep = safeH / vSegs;
        for (let s = 0; s < vSegs; s++) {
          const y0 = safeMinY + s * vStep;
          const y1 = y0 + vStep;
          const off0 = Math.cos(waveT + s * 0.78) * waveAmp;
          const off1 = Math.cos(waveT + (s + 1) * 0.78) * waveAmp;
          g.lineBetween(safeMinX + off0, y0, safeMinX + off1, y1);
          g.lineBetween(safeMaxX - off0, y0, safeMaxX - off1, y1);
        }

        // Crisp inner highlight border framing the playable safe sanctuary
        const isFinalStretchSea =
          phase >= 3 &&
          boss.phaseTransitionTimer <= 0 &&
          boss.maxHp > 0 &&
          boss.hp / boss.maxHp <= 0.2;
        const seaUrg = isFinalStretchSea
          ? this.isMotionReduced()
            ? 0.82
            : 0.58 + 0.42 * Math.sin(this.renderTime * 7.5)
          : 0;
        g.lineStyle(
          isFinalStretchSea ? 3.2 : 2.0,
          rimColor,
          isFinalStretchSea ? 0.8 + 0.18 * seaUrg : phase >= 2 ? 0.78 : 0.62,
        );
        g.strokeRect(safeMinX, safeMinY, safeW, safeH);
        if (q !== 'low' && safeW > 4 && safeH > 4) {
          g.lineStyle(
            isFinalStretchSea ? 1.8 : 1.1,
            isFinalStretchSea ? 0xfff3d6 : PALETTE.lanternWarm,
            isFinalStretchSea ? 0.52 + 0.36 * seaUrg : phase >= 3 ? 0.55 : 0.3,
          );
          g.strokeRect(safeMinX + 2, safeMinY + 2, safeW - 4, safeH - 4);
        }
      }
    }

    // 4. Advancing ink-tide dashed red-ink telegraph preview frame + inward surge chevrons
    if (targetInset > inset + 2) {
      const q = this.graphicsQuality;
      const tMinX = wi + targetInset;
      const tMaxX = w - wi - targetInset;
      const tMinY = wi + targetInset;
      const tMaxY = h - wi - targetInset;
      const dashPulse = 0.56 + 0.38 * Math.sin(this.renderTime * 11);
      const dashLen = q === 'low' ? 32 : q === 'medium' ? 24 : 18;
      const dashGap = q === 'low' ? 32 : q === 'medium' ? 24 : 14;
      const stride = dashLen + dashGap;

      // Subtle translucent surge preview wash between current inset and targetInset
      const bandDelta = targetInset - inset;
      if (bandDelta > 4) {
        const curMinX = wi + inset;
        const curMinY = wi + inset;
        const curSpanW = Math.max(0, innerW - inset * 2);
        const curSpanH = Math.max(0, innerH - inset * 2);
        g.fillStyle(DANGER_VERMILION, 0.05 + 0.04 * dashPulse);
        g.fillRect(curMinX, curMinY, curSpanW, bandDelta);
        g.fillRect(curMinX, tMaxY, curSpanW, bandDelta);
        const midBandH = Math.max(0, curSpanH - bandDelta * 2);
        if (midBandH > 0) {
          g.fillRect(curMinX, tMinY, bandDelta, midBandH);
          g.fillRect(tMaxX, tMinY, bandDelta, midBandH);
        }
      }

      const hasTargetH = tMaxY - tMinY > 0.5;
      const hasTargetW = tMaxX - tMinX > 0.5;
      g.lineStyle(2.6, DANGER_VERMILION, dashPulse);
      for (let x = tMinX; x < tMaxX; x += stride) {
        const xEnd = Math.min(tMaxX, x + dashLen);
        g.lineBetween(x, tMinY, xEnd, tMinY);
        if (hasTargetH) {
          g.lineBetween(x, tMaxY, xEnd, tMaxY);
        }
      }
      for (let y = tMinY; y < tMaxY; y += stride) {
        const yEnd = Math.min(tMaxY, y + dashLen);
        g.lineBetween(tMinX, y, tMinX, yEnd);
        if (hasTargetW) {
          g.lineBetween(tMaxX, y, tMaxX, yEnd);
        }
      }

      // Animated inward-pointing chevrons along all 4 advancing sides pointing toward safe center (skipped on low)
      if (q !== 'low') {
        const chevShift = ((this.renderTime * 44) % 24) - 8;
        const chevHalf = 9;
        const chevDepth = 8;
        g.lineStyle(2.2, PALETTE.lanternWarm, 0.78 * dashPulse);
        const hChevSpan = tMaxX - tMinX;
        if (hChevSpan > 0.5) {
          const hChevCount = q === 'medium' ? 3 : 5;
          for (let c = 1; c <= hChevCount; c++) {
            const cx = tMinX + (hChevSpan * c) / (hChevCount + 1);
            const topTipY = wi + inset + Math.min(bandDelta, 12 + chevShift);
            const botTipY = h - wi - inset - Math.min(bandDelta, 12 + chevShift);
            g.lineBetween(cx - chevHalf, topTipY - chevDepth, cx, topTipY);
            g.lineBetween(cx + chevHalf, topTipY - chevDepth, cx, topTipY);
            g.lineBetween(cx - chevHalf, botTipY + chevDepth, cx, botTipY);
            g.lineBetween(cx + chevHalf, botTipY + chevDepth, cx, botTipY);
          }
        }
        const vChevSpan = tMaxY - tMinY;
        if (vChevSpan > 0.5) {
          const vChevCount = q === 'medium' ? 2 : 3;
          for (let c = 1; c <= vChevCount; c++) {
            const cy = tMinY + (vChevSpan * c) / (vChevCount + 1);
            const leftTipX = wi + inset + Math.min(bandDelta, 12 + chevShift);
            const rightTipX = w - wi - inset - Math.min(bandDelta, 12 + chevShift);
            g.lineBetween(leftTipX - chevDepth, cy - chevHalf, leftTipX, cy);
            g.lineBetween(leftTipX - chevDepth, cy + chevHalf, leftTipX, cy);
            g.lineBetween(rightTipX + chevDepth, cy - chevHalf, rightTipX, cy);
            g.lineBetween(rightTipX + chevDepth, cy + chevHalf, rightTipX, cy);
          }
        }
      }
    }
  }

  /**
   * Night 20 Victory Climax — Receding Ink Sea Tide Animation (墨海尽退):
   * Smoothly rolls the encroaching black Ink Sea outward from `bossVictoryStartInset -> 0`
   * with a radiant warm-gold & dawn-ivory leading wave crest (strictly depth 5.5, zero earcut).
   */
  private drawRecedingInkSeaTide(g: Phaser.GameObjects.Graphics): void {
    if (
      this.bossVictoryClimaxKind !== 'ink_sea_lord' ||
      this.bossVictoryClimaxTimer <= 0
    ) {
      return;
    }
    const st = computeEndgameVictoryClimaxState(
      'ink_sea_lord',
      this.bossVictoryClimaxDuration - this.bossVictoryClimaxTimer,
      this.bossVictoryClimaxDuration,
      this.bossVictoryStartInset,
      this.isMotionReduced(),
    );
    const wi = this.arena.wallInset;
    const w = this.arena.width;
    const h = this.arena.height;
    const innerW = w - wi * 2;
    const innerH = h - wi * 2;
    const maxInset = Math.max(0, Math.min(innerW, innerH) * 0.5);
    const inset = clamp(st.recedingInset, 0, maxInset);
    if (inset <= 0.5) return;

    const midH = Math.max(0, innerH - inset * 2);
    const fadeFactor = clamp(inset / Math.max(1, this.bossVictoryStartInset), 0.15, 1);
    const baseAlpha = 0.68 * fadeFactor;

    // 1. Retreating non-overlapping 4-sided night-ink sea strips
    g.fillStyle(PALETTE.nightInk, baseAlpha);
    g.fillRect(wi, wi, innerW, inset);
    g.fillRect(wi, h - wi - inset, innerW, inset);
    if (midH > 0) {
      g.fillRect(wi, wi + inset, inset, midH);
      g.fillRect(w - wi - inset, wi + inset, inset, midH);
    }

    // 2. Radiant warm-gold & ivory dawn leading edge visibly pushing the ink tide back
    const safeMinX = wi + inset;
    const safeMaxX = w - wi - inset;
    const safeMinY = wi + inset;
    const safeMaxY = h - wi - inset;
    const safeW = Math.max(0, safeMaxX - safeMinX);
    const safeH = Math.max(0, safeMaxY - safeMinY);
    if (safeW <= 0.5 || safeH <= 0.5) return;
    const crestAlpha = clamp(st.tideCrestAlpha, 0, 1);
    const dawnGlowBand = Math.min(26, 12 + crestAlpha * 16);
    const hGlowBand = Math.min(dawnGlowBand, safeH * 0.5);
    const vGlowBand = Math.min(dawnGlowBand, safeW * 0.5);

    g.fillStyle(PALETTE.lanternWarm, 0.24 * crestAlpha);
    g.fillRect(safeMinX, safeMinY, safeW, hGlowBand);
    g.fillRect(safeMinX, safeMaxY - hGlowBand, safeW, hGlowBand);
    const innerGlowH = Math.max(0, safeH - hGlowBand * 2);
    if (innerGlowH > 0) {
      g.fillRect(safeMinX, safeMinY + hGlowBand, vGlowBand, innerGlowH);
      g.fillRect(safeMaxX - vGlowBand, safeMinY + hGlowBand, vGlowBand, innerGlowH);
    }

    g.lineStyle(4.2, PALETTE.lanternWarm, 0.94 * crestAlpha);
    g.strokeRect(safeMinX, safeMinY, safeW, safeH);
    if (safeW > 6 && safeH > 6) {
      g.lineStyle(2.0, 0xfff3d6, 0.96 * crestAlpha);
      g.strokeRect(safeMinX + 3, safeMinY + 3, safeW - 6, safeH - 6);
    }

    // 3. Outward-pushing dawn wave crests along all 4 retreating shorelines (zero earcut)
    const q = this.graphicsQuality;
    const waveAmp = this.isMotionReduced() ? 2.0 : 5.0 * crestAlpha;
    const waveT = this.renderTime * 5.2;
    const hSegs = q === 'low' ? 8 : q === 'medium' ? 12 : 18;
    const hStep = safeW / hSegs;
    g.lineStyle(2.4, 0xfff3d6, 0.85 * crestAlpha);
    for (let s = 0; s < hSegs; s++) {
      const x0 = safeMinX + s * hStep;
      const x1 = x0 + hStep;
      const off0 = Math.sin(waveT + s * 0.85) * waveAmp;
      const off1 = Math.sin(waveT + (s + 1) * 0.85) * waveAmp;
      g.lineBetween(x0, safeMinY + off0, x1, safeMinY + off1);
      g.lineBetween(x0, safeMaxY - off0, x1, safeMaxY - off1);
    }
    const vSegs = q === 'low' ? 6 : q === 'medium' ? 8 : 12;
    const vStep = safeH / vSegs;
    for (let s = 0; s < vSegs; s++) {
      const y0 = safeMinY + s * vStep;
      const y1 = y0 + vStep;
      const off0 = Math.cos(waveT + s * 0.85) * waveAmp;
      const off1 = Math.cos(waveT + (s + 1) * 0.85) * waveAmp;
      g.lineBetween(safeMinX + off0, y0, safeMinX + off1, y1);
      g.lineBetween(safeMaxX - off0, y0, safeMaxX - off1, y1);
    }
  }

  /**
   * Procedural sumi-e Xuan-paper vector rendering for Night 20 Final Boss: Ink Sea Lord (墨海之主).
   * Evolves visually across 3 phases (沉墨漩涡 -> 朱砂裂纹 -> 狂墨奔涌 + 双层赤金镇海法阵). Zero allocations.
   */
  private drawInkSeaLord(
    bossEntity: EnemyEntity,
    boss: BossStateSnapshot,
  ): void {
    const g = this.bossInkSeaGraphics;
    g.clear();
    if (!this.bossInkSeaVisible) {
      g.setVisible(true);
      this.bossInkSeaVisible = true;
    }

    const cam = this.scene.cameras?.main;
    const hasCamCull =
      cam !== undefined && cam.width > 0 && cam.height > 0 && cam.zoom > 0;
    const invZoom = hasCamCull ? 1 / cam.zoom : 1;
    const viewMinX = hasCamCull ? cam.scrollX - 150 : -Infinity;
    const viewMaxX = hasCamCull ? cam.scrollX + cam.width * invZoom + 150 : Infinity;
    const viewMinY = hasCamCull ? cam.scrollY - 150 : -Infinity;
    const viewMaxY = hasCamCull ? cam.scrollY + cam.height * invZoom + 150 : Infinity;

    if (
      hasCamCull &&
      (bossEntity.x < viewMinX ||
        bossEntity.x > viewMaxX ||
        bossEntity.y < viewMinY ||
        bossEntity.y > viewMaxY)
    ) {
      return;
    }

    const t = bossEntity.bossAnimTime ?? this.renderTime;
    const phase = boss.phase;
    const isPhase2 = phase >= 2;
    const isPhase3 = phase >= 3;
    const inTransition = boss.phaseTransitionTimer > 0;
    const isExposed = (boss.exposeTimer ?? 0) > 0 && !inTransition;
    if (!inTransition) {
      this.inkSeaTransitionSurgePhase = 0;
    }

    const recoilDur = Math.max(0.01, this.bossHitRecoilDuration);
    const recoilFrac =
      this.bossHitRecoilTimer > 0
        ? clamp(this.bossHitRecoilTimer / recoilDur, 0, 1)
        : 0;
    const recoilEase = recoilFrac * recoilFrac;
    const recoilStr = this.bossHitRecoilStrength;
    const heavyFlashActive =
      this.bossHitIsHeavy && this.bossHitRecoilTimer > recoilDur - 0.068;
    const hitFlash = heavyFlashActive || bossEntity.hitFlashTimer > 0.06;
    const isFrozen = bossEntity.frozenTimer > 0;
    const entScale =
      this.inkSeaEntranceTimer > 0
        ? 0.55 +
          0.45 *
            (1 -
              Math.pow(
                clamp(this.inkSeaEntranceTimer / this.inkSeaEntranceDuration, 0, 1),
                2,
              ))
        : 1;
    const r = bossEntity.radius * entScale;
    const atkProg = clamp(boss.attackTelegraphProgress, 0, 1);

    const allowKineticJitter = !this.isMotionReduced();
    const hitstopJitterAmp =
      allowKineticJitter && this.hitstopTimer > 0 && recoilFrac > 0 ? 4.2 * recoilStr : 0;
    const jitterX =
      hitstopJitterAmp > 0
        ? Math.sin(this.renderTime * 165) * hitstopJitterAmp
        : 0;
    const jitterY =
      hitstopJitterAmp > 0
        ? Math.cos(this.renderTime * 188) * hitstopJitterAmp * 0.72
        : 0;
    const bodyRecoilDist = 11.5 * recoilStr * recoilEase;

    let bx = bossEntity.x + this.bossHitRecoilDirX * bodyRecoilDist + jitterX;
    let by =
      bossEntity.y +
      Math.sin(t * 2.2) * (isExposed ? 2.0 : 4.2) +
      this.bossHitRecoilDirY * bodyRecoilDist +
      jitterY;
    if (inTransition) {
      if (allowKineticJitter) {
        bx += Math.sin(this.renderTime * (isPhase3 ? 64 : 52)) * (isPhase3 ? 4.8 : 3.8);
      }
      by -= Math.sin(atkProg * Math.PI) * (isPhase3 ? 20 : 14);
      // Beat-2 「裂纸破墨」(P2) / 「墨海吞天」(P3) synchronized sea-surge slam at p >= 0.55
      if (
        phase >= 2 &&
        atkProg >= 0.55 &&
        this.inkSeaTransitionSurgePhase !== phase
      ) {
        this.inkSeaTransitionSurgePhase = phase;
        this.addTrauma(isPhase3 ? 0.64 : 0.52);
        this.addCameraKick(0, 1, isPhase3 ? 8.2 : 6.5);
        this.bossPhaseSealRingDuration = isPhase3 ? 0.5 : 0.44;
        this.bossPhaseSealRingTimer = this.bossPhaseSealRingDuration;
        this.bossPhaseSealRingX = bossEntity.x;
        this.bossPhaseSealRingY = bossEntity.y;
        this.bossPhaseSealRingColor = isPhase3
          ? DANGER_VERMILION
          : EMBER_CINNABAR_FILL;
        this.bossPhaseSealRingMaxRadius = isPhase3 ? 255 : 220;
        this.spawnInkBurst(
          bossEntity.x,
          bossEntity.y,
          isPhase3 ? 18 : 12,
          isPhase3 ? DANGER_VERMILION : EMBER_CINNABAR_FILL,
          isPhase3 ? 300 : 260,
          isPhase3 ? 1.08 : 0.94,
          22,
        );
        this.spawnInkBurst(
          bossEntity.x,
          bossEntity.y,
          isPhase3 ? 16 : 12,
          PALETTE.nightInk,
          isPhase3 ? 280 : 245,
          1.05,
          20,
        );
        // Sympathetic tidal-crest eruptions surging inward from all 4 encroaching sea borders
        const wi = this.arena.wallInset;
        const inset = clamp(
          boss.inkSeaInset ?? 0,
          0,
          Math.min(this.arena.width, this.arena.height) * 0.4,
        );
        const safeMinX = wi + inset;
        const safeMaxX = this.arena.width - wi - inset;
        const safeMinY = wi + inset;
        const safeMaxY = this.arena.height - wi - inset;
        const midX = (safeMinX + safeMaxX) * 0.5;
        const midY = (safeMinY + safeMaxY) * 0.5;
        const wallCount = isPhase3 ? 6 : 4;
        const wallColor = isPhase3 ? DANGER_VERMILION : PALETTE.nightInk;
        this.spawnDirectionalInkBurst(midX, safeMinY, Math.PI * 0.5, wallCount, wallColor, 220, 0.84);
        this.spawnDirectionalInkBurst(midX, safeMaxY, -Math.PI * 0.5, wallCount, wallColor, 220, 0.84);
        this.spawnDirectionalInkBurst(safeMinX, midY, 0, wallCount, wallColor, 220, 0.84);
        this.spawnDirectionalInkBurst(safeMaxX, midY, Math.PI, wallCount, wallColor, 220, 0.84);
      }
    } else if (isExposed) {
      by += 4.5;
    } else if (recoilFrac === 0 && bossEntity.hitFlashTimer > 0.055) {
      const punch = clamp((bossEntity.hitFlashTimer - 0.055) / 0.055, 0, 1);
      bx += Math.sin(this.renderTime * 96) * 2.6 * punch;
      by -= 1.8 * punch;
    }

    const bodyInk = heavyFlashActive
      ? 0x6b4f2b
      : hitFlash
        ? 0x4a3d30
        : isFrozen
          ? ELEMENT_COLORS.frost
          : PALETTE.nightInk;
    const lobeInk = heavyFlashActive
      ? 0x563f22
      : hitFlash
        ? 0x382e24
        : isFrozen
          ? 0xd6f4fa
          : PALETTE.inkBlack;
    const rimInk = hitFlash
      ? PALETTE.lanternWarm
      : isFrozen
        ? 0xd6f4fa
        : PALETTE.inkBlack;
    const accentColor = isPhase3
      ? DANGER_VERMILION
      : isPhase2
        ? EMBER_CINNABAR_FILL
        : PALETTE.lanternWarm;
    const swirlSpeed = isExposed ? 0.55 : isPhase3 ? 2.4 : isPhase2 ? 1.65 : 1.05;
    const rot = t * swirlSpeed;

    // A. 8 Writhing Abyssal Ink Tendrils (环绕墨触) flaring during transitions/cross/vortex, whipping outward on heavy hits
    const recoilTendrilWhip =
      recoilFrac > 0 && this.bossHitIsHeavy
        ? recoilStr * recoilEase * (this.bossHitIsExpose ? 24 : 15)
        : 0;
    const tendrilFlare =
      (inTransition
        ? (isPhase3 ? 26 : 18) + Math.sin(atkProg * Math.PI) * 14
        : isExposed
          ? -10
          : boss.attackKind === 'abyss_tendril_cross' ||
              boss.attackKind === 'ink_vortex_barrage'
            ? 14 + atkProg * 22
            : isPhase3
              ? 12
              : isPhase2
                ? 6
                : 0) + recoilTendrilWhip;
    const tendrilCount = 8;
    for (let k = 0; k < tendrilCount; k++) {
      const baseA = rot * 0.45 + (k / tendrilCount) * Math.PI * 2;
      const sway =
        Math.sin(t * 3.2 + k * 1.15) * 0.24 +
        (recoilTendrilWhip > 0
          ? Math.sin(this.renderTime * 48 + k * 1.3) * 0.18 * recoilEase
          : 0);
      const a0 = baseA + sway * 0.4;
      const a1 = baseA + sway + 0.28;
      const midR = r * 0.92 + tendrilFlare * 0.45;
      const tipR = r + 24 + tendrilFlare + Math.sin(t * 4.1 + k * 1.7) * 7;

      const x0 = bx + Math.cos(a0) * (r * 0.56);
      const y0 = by + Math.sin(a0) * (r * 0.56);
      const mx = bx + Math.cos(a0 + 0.14) * midR;
      const my = by + Math.sin(a0 + 0.14) * midR;
      const tx =
        bx +
        Math.cos(a1) * tipR +
        this.bossHitRecoilDirX * (recoilTendrilWhip * 0.42);
      const ty =
        by +
        Math.sin(a1) * tipR +
        this.bossHitRecoilDirY * (recoilTendrilWhip * 0.42);

      g.lineStyle(isPhase3 ? 11 : 9, bodyInk, 0.92);
      g.lineBetween(x0, y0, mx, my);
      g.lineStyle(isPhase3 ? 6.5 : 5, rimInk, 0.9);
      g.lineBetween(mx, my, tx, ty);
      g.fillStyle(bodyInk, 0.94);
      this.fillDiscFast(g, tx, ty, isPhase3 ? 5.2 : 4.2, CIRCLE_LUT_6);

      if (isPhase2 || (recoilFrac > 0 && this.bossHitIsExpose)) {
        g.lineStyle(
          recoilFrac > 0 && this.bossHitIsExpose ? 2.4 : 1.6,
          recoilFrac > 0 && this.bossHitIsExpose
            ? PALETTE.lanternWarm
            : accentColor,
          isPhase3 || (recoilFrac > 0 && this.bossHitIsExpose) ? 0.9 : 0.62,
        );
        g.lineBetween(mx, my, tx, ty);
      }
    }

    // B. Colossal Concentric Ink Vortex Core (浓墨盘踞漩涡核心)
    const isLowQ = this.graphicsQuality === 'low';
    g.fillStyle(bodyInk, 0.95);
    this.fillDiscFast(g, bx, by, r * 0.88);
    const lobeCount = isLowQ ? 3 : this.graphicsQuality === 'medium' ? 4 : 6;
    for (let lobe = 0; lobe < lobeCount; lobe++) {
      const la = -rot * 0.7 + (lobe / lobeCount) * Math.PI * 2;
      const lx = bx + Math.cos(la) * (r * 0.44);
      const ly = by + Math.sin(la) * (r * 0.44);
      g.fillStyle(lobeInk, 0.88);
      this.fillDiscFast(g, lx, ly, r * 0.48 + Math.sin(t * 3.5 + lobe) * 3.5);
    }
    if (hitFlash) {
      g.lineStyle(
        heavyFlashActive ? 3.4 : 2.6,
        heavyFlashActive && this.bossHitIsExpose ? 0xfff3d6 : PALETTE.lanternWarm,
        0.92,
      );
      this.strokeRingFast(g, bx, by, r * 0.92);
    }

    // Swirling ink-wash vortex arcs inside body
    const outerSwirls = isLowQ ? 2 : 4;
    g.lineStyle(
      hitFlash ? 3.0 : 2.6,
      hitFlash ? PALETTE.lanternWarm : PALETTE.ricePaper,
      hitFlash ? 0.88 : isFrozen ? 0.7 : 0.34,
    );
    for (let s = 0; s < outerSwirls; s++) {
      const a0 = rot + (s / outerSwirls) * Math.PI * 2;
      this.drawArcFast(g, bx, by, r * 0.68, a0, a0 + 0.85, 6);
    }
    if (!isLowQ) {
      g.lineStyle(2.0, accentColor, isPhase3 ? 0.88 : isPhase2 ? 0.68 : 0.42);
      for (let s = 0; s < 3; s++) {
        const a0 = -rot * 1.2 + (s / 3) * Math.PI * 2;
        this.drawArcFast(g, bx, by, r * 0.46, a0, a0 + 1.05, 6);
      }
    }

    // C. Phase 2+: Glowing Cinnabar Abyss Cracks (朱砂裂纹亮起, flares molten gold on heavy/expose recoil)
    if (isPhase2) {
      const crackCount = isPhase3 ? 8 : 6;
      const crackHeavyFlare = recoilFrac > 0 && this.bossHitIsHeavy;
      const crackPulse = crackHeavyFlare
        ? 0.98
        : 0.72 + Math.sin(this.renderTime * 11) * 0.24;
      g.lineStyle(
        (isPhase3 ? 2.8 : 2.1) + (crackHeavyFlare ? 1.4 : 0),
        crackHeavyFlare ? PALETTE.lanternWarm : DANGER_VERMILION,
        crackPulse,
      );
      for (let c = 0; c < crackCount; c++) {
        const ca = (c / crackCount) * Math.PI * 2 + rot * 0.18;
        const rIn = r * 0.28;
        const rMid = r * 0.56;
        const rOut = r * 0.84;
        const mx = bx + Math.cos(ca + 0.12) * rMid;
        const my = by + Math.sin(ca + 0.12) * rMid;
        g.lineBetween(bx + Math.cos(ca) * rIn, by + Math.sin(ca) * rIn, mx, my);
        g.lineBetween(mx, my, bx + Math.cos(ca - 0.08) * rOut, by + Math.sin(ca - 0.08) * rOut);
      }
    }

    // D. Phase 3: Double Crimson-Gold Ocean-Sealing Halo (三相狂墨奔涌 + 双层赤金镇海法阵)
    if (isPhase3) {
      const outerR = r + 14;
      const innerSealR = r * 0.78;
      g.lineStyle(2.2, PALETTE.lanternWarm, 0.88);
      this.strokeRingFast(g, bx, by, outerR);
      g.lineStyle(1.8, DANGER_VERMILION, 0.86);
      this.strokeRingFast(g, bx, by, innerSealR);
      const sealOrbCount = isLowQ ? 4 : 8;
      for (let k = 0; k < sealOrbCount; k++) {
        const a = -rot * 0.9 + (k / sealOrbCount) * Math.PI * 2;
        const hx = bx + Math.cos(a) * outerR;
        const hy = by + Math.sin(a) * outerR;
        g.fillStyle(DANGER_VERMILION, 0.78);
        this.fillDiscFast(g, hx, hy, 5.2, CIRCLE_LUT_6);
        g.fillStyle(PALETTE.lanternWarm, 0.98);
        this.fillDiamondFast(g, hx, hy, 3.0);
      }
    }

    // E. Central Crimson-Gold Sovereign Eye Seal (赤金瞳印) tracking player direction, flinching on heavy/expose impact
    const lookX = Math.cos(bossEntity.facingAngle) * 7.5;
    const lookY = Math.sin(bossEntity.facingAngle) * 5.5;
    const eyeShock = recoilFrac > 0 && this.bossHitIsHeavy ? recoilEase : 0;
    const eyeR = (isPhase3 ? 22 : isPhase2 ? 19 : 16.5) * (1 + eyeShock * 0.12);

    g.fillStyle(DANGER_VERMILION, isPhase2 ? 0.92 : 0.75);
    this.fillDiscFast(g, bx + lookX * 0.4, by + lookY * 0.4, eyeR);
    g.fillStyle(PALETTE.lanternWarm, 0.96);
    this.fillDiscFast(g, bx + lookX * 0.65, by + lookY * 0.65, eyeR * 0.66);
    g.fillStyle(0xfff5d8, 0.94);
    this.fillDiscFast(
      g,
      bx + lookX * 0.75,
      by + lookY * 0.75,
      eyeR * (0.34 + eyeShock * 0.14),
    );

    // Vertical abyssal ink slit pupil inside the golden-vermilion seal (constricts sharply on heavy impact)
    const px = bx + lookX;
    const py = by + lookY;
    const pupilW = (isPhase3 ? 7.2 : 6.0) * (1 - eyeShock * 0.42);
    g.fillStyle(PALETTE.nightInk, 0.98);
    this.fillEllipseFast(g, px, py, pupilW, eyeR * (1.12 - eyeShock * 0.18), CIRCLE_LUT_8);
    g.lineStyle(1.8, PALETTE.inkBlack, 0.95);
    this.strokeRingFast(g, bx + lookX * 0.4, by + lookY * 0.4, eyeR + 2);
    if (eyeShock > 0.12) {
      g.lineStyle(2.4, 0xfff3d6, eyeShock * 0.92);
      this.strokeRingFast(g, bx + lookX * 0.4, by + lookY * 0.4, eyeR + 5 + (1 - eyeShock) * 8);
    }
  }

  private syncOrbitals(orbitals: readonly OrbitalEntity[]): void {
    if (orbitals.length === 0 && this.orbitalSprites.size === 0) return;
    this.seenOrbitalIds.clear();
    const orbSpin = this.renderTime * 10.5;

    for (let i = 0; i < orbitals.length; i++) {
      const orb = orbitals[i];
      this.seenOrbitalIds.add(orb.id);

      let sprite = this.orbitalSprites.get(orb.id);
      if (!sprite) {
        sprite = this.orbitalPool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(orb.x, orb.y, TEXTURE_KEYS.WEAPON_PAPER_UMBRELLA)
            .setDepth(13.2);
        } else {
          sprite.setVisible(true).setAlpha(1);
        }
        this.orbitalSprites.set(orb.id, sprite);
      }

      const scale = orb.radius / 20;
      sprite
        .setPosition(orb.x, orb.y)
        .setScale(scale)
        .setRotation(orbSpin + orb.angle);
    }

    for (const [id, sprite] of this.orbitalSprites) {
      if (!this.seenOrbitalIds.has(id)) {
        sprite.setVisible(false);
        this.orbitalSprites.delete(id);
        this.orbitalPool.push(sprite);
      }
    }
  }

  private getProjectileTextureKey(proj: ProjectileEntity): string {
    if (proj.owner === 'enemy') {
      return TEXTURE_KEYS.PROJ_ENEMY_DANGER;
    }
    if (proj.reflected) {
      return TEXTURE_KEYS.PROJ_REFLECTED;
    }
    switch (proj.weaponId) {
      case 'talisman_dart':
        return TEXTURE_KEYS.PROJ_TALISMAN_DART;
      case 'lantern_flame':
        return TEXTURE_KEYS.PROJ_LANTERN_FLAME;
      case 'ink_bolt':
        return TEXTURE_KEYS.PROJ_INK_BOLT;
      case 'abacus_bead':
        return TEXTURE_KEYS.PROJ_ABACUS_BEAD;
      default:
        return TEXTURE_KEYS.PROJ_INK_BOLT;
    }
  }

  private syncProjectiles(projectiles: readonly ProjectileEntity[]): void {
    if (projectiles.length === 0 && this.projectileSprites.size === 0) return;
    this.seenProjectileIds.clear();
    const spinRot = this.renderTime * 8;
    const flameTime = this.renderTime * 18;

    for (let i = 0; i < projectiles.length; i++) {
      const proj = projectiles[i];
      this.seenProjectileIds.add(proj.id);

      const texKey = this.getProjectileTextureKey(proj);
      // Enemy danger projectiles stay strictly ABOVE fxGraphics (depth 15) so player T3/T4 weapon VFX never hide bullets
      const targetDepth = proj.owner === 'enemy' ? 15.5 : 14;
      let sprite = this.projectileSprites.get(proj.id);
      if (!sprite) {
        sprite = this.projectilePool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(proj.x, proj.y, texKey)
            .setDepth(targetDepth);
        } else {
          sprite.setTexture(texKey).setDepth(targetDepth).setVisible(true).setAlpha(1);
        }
        this.projectileSprites.set(proj.id, sprite);
      } else {
        if (sprite.texture.key !== texKey) {
          sprite.setTexture(texKey);
        }
        if (sprite.depth !== targetDepth) {
          sprite.setDepth(targetDepth);
        }
      }

      let scale = 1.0;
      let rotation: number;
      if (proj.owner === 'enemy') {
        scale = Math.max(0.82, proj.radius / 8.5);
        rotation = spinRot + proj.id;
      } else {
        const pTier = proj.weaponTier ?? 1;
        const tierScale = pTier >= 4 ? 1.22 : pTier >= 3 ? 1.12 : 1.0;
        if (proj.weaponId === 'abacus_bead') {
          scale = 0.95 * tierScale;
          rotation = spinRot + proj.id;
        } else {
          if (proj.weaponId === 'lantern_flame') {
            scale = (1.02 + Math.sin(flameTime + proj.id) * 0.08) * tierScale;
          } else {
            scale = tierScale;
          }
          rotation = Math.atan2(proj.vy, proj.vx);
        }
      }

      sprite.setPosition(proj.x, proj.y).setScale(scale).setRotation(rotation);
    }

    for (const [id, sprite] of this.projectileSprites) {
      if (!this.seenProjectileIds.has(id)) {
        sprite.setVisible(false);
        this.projectileSprites.delete(id);
        this.projectilePool.push(sprite);
      }
    }
  }

  private syncDrops(drops: readonly InkDropEntity[]): void {
    if (drops.length === 0 && this.dropSprites.size === 0) return;
    this.seenDropIds.clear();

    const t5 = this.renderTime * 5;
    const t4 = this.renderTime * 4;

    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      this.seenDropIds.add(d.id);

      let sprite = this.dropSprites.get(d.id);
      if (!sprite) {
        sprite = this.dropPool.pop();
        if (!sprite) {
          sprite = this.scene.add
            .image(d.x, d.y, TEXTURE_KEYS.INK_DROP)
            .setDepth(6);
        } else {
          sprite.setVisible(true).setAlpha(1);
        }
        this.dropSprites.set(d.id, sprite);
      }

      const bob = Math.sin(t5 + d.id * 0.9) * 1.8;
      const scale = d.magnetized
        ? 1.08
        : 0.92 + Math.sin(t4 + d.id) * 0.05;
      sprite.setPosition(d.x, d.y + bob).setScale(scale);
    }

    for (const [id, sprite] of this.dropSprites) {
      if (!this.seenDropIds.has(id)) {
        sprite.setVisible(false);
        this.dropSprites.delete(id);
        this.dropPool.push(sprite);
      }
    }
  }

  private drawFormationDashedLine(
    g: Phaser.GameObjects.Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    dashLen: number,
    gapLen: number,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (!Number.isFinite(dist) || dist < 1e-3) return;
    const ux = dx / dist;
    const uy = dy / dist;
    const step = dashLen + gapLen;
    for (let d = 0; d < dist; d += step) {
      const end = Math.min(dist, d + dashLen);
      g.lineBetween(x1 + ux * d, y1 + uy * d, x1 + ux * end, y1 + uy * end);
    }
  }

  /**
   * Render Walker #7 「阵图师」 active Ink Array stakes, chords, closed 三才墨阵 triangle,
   * live enclosed enemy count pill, and made-hand detonation flashes.
   * Zero `earcut` (native `fillTriangle` / `lineBetween` / `strokeRingFast` / `drawArcFast` only),
   * zero danger-red (§7), and 0 draw ops when inactive (all 6 other walkers).
   */
  private drawFormationArray(
    nodes: readonly FormationNode[] | undefined,
    enemyCount: number,
    detonations: readonly FormationDetonationEffect[] | undefined,
    player?: Readonly<PlayerState>,
  ): void {
    this.formationBadgePending = false;
    const nodeCount = nodes ? nodes.length : 0;
    const detCount = detonations ? detonations.length : 0;
    if (nodeCount === 0 && detCount === 0) {
      if (this.formationGraphicsDirty) {
        this.formationGraphics.clear();
        this.formationGraphicsDirty = false;
      }
      if (this.formationCountLabel.visible) {
        this.formationCountLabel.setVisible(false);
        this.lastFormationLabelText = '';
      }
      return;
    }

    const g = this.formationGraphics;
    g.clear();
    this.formationGraphicsDirty = true;

    const safeEnemyCount = Number.isFinite(enemyCount) ? Math.max(0, Math.floor(enemyCount)) : 0;
    const reduced = this.isMotionReduced();
    const isLow = this.graphicsQuality === 'low';
    const pulse = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(this.renderTime * 4.2);
    const JADE_DEEP = 0x2e8b7a;
    const JADE_BRIGHT = 0x52c4a8;
    const GOLD_TRIM = 0xd8b15a;

    // 1. Active Ink Array geometry (1 stake -> 2-stake chord -> 3-stake closed triangle)
    if (nodes && nodeCount > 0) {
      let hasCenter = false;
      let centerX = 0;
      let centerY = 0;
      if (nodeCount >= 2) {
        hasCenter = true;
        for (let ci = 0; ci < nodeCount; ci++) {
          centerX += nodes[ci]!.x;
          centerY += nodes[ci]!.y;
        }
        centerX /= nodeCount;
        centerY /= nodeCount;
      }
      if (nodeCount >= 3) {
        const n0 = nodes[0]!;
        const n1 = nodes[1]!;
        const n2 = nodes[2]!;
        const washAlpha =
          safeEnemyCount > 0
            ? (reduced ? 0.16 : 0.14 + pulse * 0.06)
            : (reduced ? 0.10 : 0.09 + pulse * 0.03);
        g.fillStyle(JADE_BRIGHT, washAlpha);
        g.fillTriangle(n0.x, n0.y, n1.x, n1.y, n2.x, n2.y);

        // Outer soft pine-jade perimeter aura + crisp inner antique-gold/jade ink lines
        if (!isLow) {
          g.lineStyle(5.0, JADE_BRIGHT, safeEnemyCount > 0 ? 0.28 : 0.18);
          g.lineBetween(n0.x, n0.y, n1.x, n1.y);
          g.lineBetween(n1.x, n1.y, n2.x, n2.y);
          g.lineBetween(n2.x, n2.y, n0.x, n0.y);
        }
        g.lineStyle(2.0, JADE_DEEP, 0.84);
        g.lineBetween(n0.x, n0.y, n1.x, n1.y);
        g.lineBetween(n1.x, n1.y, n2.x, n2.y);
        g.lineBetween(n2.x, n2.y, n0.x, n0.y);

        g.lineStyle(1.1, GOLD_TRIM, 0.72);
        this.drawFormationDashedLine(g, n0.x, n0.y, n1.x, n1.y, 10, 7);
        this.drawFormationDashedLine(g, n1.x, n1.y, n2.x, n2.y, 10, 7);
        this.drawFormationDashedLine(g, n2.x, n2.y, n0.x, n0.y, 10, 7);

        // Subtle centroid compass star
        if (hasCenter) {
          g.lineStyle(1.2, GOLD_TRIM, 0.5);
          g.lineBetween(centerX - 6, centerY, centerX + 6, centerY);
          g.lineBetween(centerX, centerY - 6, centerX, centerY + 6);
        }
      } else if (nodeCount === 2) {
        const n0 = nodes[0]!;
        const n1 = nodes[1]!;
        if (!isLow) {
          g.lineStyle(7.5, JADE_BRIGHT, safeEnemyCount > 0 ? 0.24 : 0.14);
          g.lineBetween(n0.x, n0.y, n1.x, n1.y);
        }
        g.lineStyle(2.1, JADE_DEEP, 0.8);
        this.drawFormationDashedLine(g, n0.x, n0.y, n1.x, n1.y, 12, 6);
        g.lineStyle(1.1, GOLD_TRIM, 0.65);
        g.lineBetween(n0.x, n0.y, n1.x, n1.y);
      } else {
        // 1 stake: subtle echo radius guide ring (aligned with DEFAULT_FORMATION_CONFIG.singleNodeRadiusPx)
        const n0 = nodes[0]!;
        g.lineStyle(1.2, JADE_DEEP, 0.2);
        this.strokeRingFast(
          g,
          n0.x,
          n0.y,
          DEFAULT_FORMATION_CONFIG.singleNodeRadiusPx,
          isLow ? CIRCLE_LUT_16 : CIRCLE_LUT_24,
        );
      }

      // Draw each Ink Array stake marker (octagonal compass frame + Go-stone core + TTL arc)
      for (let i = 0; i < nodeCount; i++) {
        const n = nodes[i]!;
        const ttlFrac =
          Number.isFinite(n.ttl) && Number.isFinite(n.maxTtl) && n.maxTtl > 0
            ? clamp(n.ttl / n.maxTtl, 0, 1)
            : 1;
        const fade = ttlFrac < 0.2 ? 0.35 + (ttlFrac / 0.2) * 0.65 : 1;
        const ringR = 13.5;

        // Soft jade aura base
        g.fillStyle(JADE_BRIGHT, 0.2 * fade);
        this.fillDiscFast(g, n.x, n.y, ringR + 3, CIRCLE_LUT_8);

        // Octagonal dark-ink stake ring
        g.lineStyle(1.8, PALETTE.inkBlack, 0.72 * fade);
        this.strokeRingFast(g, n.x, n.y, ringR, CIRCLE_LUT_8);

        // Remaining TTL arc in antique gold
        if (ttlFrac > 0.02) {
          const startA = -Math.PI * 0.5;
          const endA = startA + Math.PI * 2 * ttlFrac;
          g.lineStyle(2.2, GOLD_TRIM, 0.9 * fade);
          this.drawArcFast(g, n.x, n.y, ringR + 2.6, startA, endA, isLow ? 8 : 12);
        }

        // 4 cardinal compass ticks
        g.lineStyle(1.3, JADE_DEEP, 0.85 * fade);
        g.lineBetween(n.x - ringR - 2, n.y, n.x - ringR + 3, n.y);
        g.lineBetween(n.x + ringR - 3, n.y, n.x + ringR + 2, n.y);
        g.lineBetween(n.x, n.y - ringR - 2, n.x, n.y - ringR + 3);
        g.lineBetween(n.x, n.y + ringR - 3, n.x, n.y + ringR + 2);

        // Center Go-stone core (pine-jade filled + ivory specular)
        g.fillStyle(JADE_DEEP, 0.94 * fade);
        this.fillDiscFast(g, n.x, n.y, 5.6, CIRCLE_LUT_8);
        g.fillStyle(0xf5fbf8, 0.92 * fade);
        this.fillDiscFast(g, n.x - 1.4, n.y - 1.4, 1.8, CIRCLE_LUT_6);
      }

      // Ground-layer enclosed-enemy badge for 2+ stakes when >= 1 enemy is inside (clear of player & HUD)
      if (hasCenter && safeEnemyCount > 0) {
        const label = nodeCount >= 3 ? `三才阵 · ${safeEnemyCount}敌` : `墨弦 · ${safeEnemyCount}敌`;
        if (label !== this.lastFormationLabelText) {
          this.formationCountLabel.setText(label);
          this.lastFormationLabelText = label;
        }
        const padX = this.arena.wallInset + 54;
        const padTop = this.arena.wallInset + 56;
        const padBottom = this.arena.wallInset + 56;
        const lx = clamp(centerX, padX, this.arena.width - padX);
        let ly = clamp(centerY - 16, padTop, this.arena.height - padBottom);
        if (player) {
          const pdx = lx - player.x;
          const pdy = ly - player.y;
          if (pdx * pdx + pdy * pdy < 48 * 48) {
            const belowY = player.y + 52;
            const aboveY = player.y - 52;
            ly =
              belowY <= this.arena.height - padBottom
                ? belowY
                : clamp(aboveY, padTop, this.arena.height - padBottom);
          }
        }
        this.formationBadgePending = true;
        this.formationBadgeRawX = lx;
        this.formationBadgeRawY = ly;
        this.formationCountLabel.setVisible(true);
      } else if (this.formationCountLabel.visible) {
        this.formationCountLabel.setVisible(false);
        this.lastFormationLabelText = '';
      }
    } else if (this.formationCountLabel.visible) {
      this.formationCountLabel.setVisible(false);
      this.lastFormationLabelText = '';
    }

    // 2. Made-hand detonation visual bursts (expanding jade + §7-safe element flash, zero earcut)
    if (detonations && detCount > 0) {
      const ringLut = isLow ? CIRCLE_LUT_16 : CIRCLE_LUT_24;
      for (let i = 0; i < detCount; i++) {
        const det = detonations[i]!;
        if (
          !Number.isFinite(det.timer) ||
          !Number.isFinite(det.duration) ||
          det.timer <= 0 ||
          det.duration <= 0
        ) {
          continue;
        }
        const progress = clamp(1 - det.timer / det.duration, 0, 1);
        const inv = 1 - progress;
        // ART_UI_DIRECTION.md §7: never paint danger vermilion (#C8412D) on player VFX rings/glows!
        // Remap Ember accents to warm lantern gold (#F2B35B), matching player spell VFX convention.
        const safeElemColor =
          det.element === 'ember'
            ? PALETTE.lanternWarm
            : (ELEMENT_COLORS[det.element] ?? JADE_BRIGHT);
        const burstScale = reduced ? 0.65 : 1.0;

        if (det.nodes.length >= 3) {
          const a = det.nodes[0]!;
          const b = det.nodes[1]!;
          const c = det.nodes[2]!;
          g.fillStyle(JADE_BRIGHT, 0.34 * inv * inv * burstScale);
          g.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);

          g.fillStyle(safeElemColor, 0.22 * inv * inv * burstScale);
          g.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y);

          g.lineStyle(3.2 * inv + 0.8, GOLD_TRIM, 0.9 * inv);
          g.lineBetween(a.x, a.y, b.x, b.y);
          g.lineBetween(b.x, b.y, c.x, c.y);
          g.lineBetween(c.x, c.y, a.x, a.y);

          // Expanding jade shockwave ring from triangle centroid
          const waveR = 26 + progress * (reduced ? 120 : 185);
          g.lineStyle(2.6 * inv + 0.8, JADE_BRIGHT, 0.78 * inv);
          this.strokeRingFast(g, det.centroidX, det.centroidY, waveR, ringLut);

          if (!reduced && !isLow) {
            g.lineStyle(1.8 * inv + 0.6, GOLD_TRIM, 0.72 * inv);
            this.strokeRingFast(g, det.centroidX, det.centroidY, waveR * 0.62, CIRCLE_LUT_16);
          }
        } else if (det.nodes.length === 2) {
          const a = det.nodes[0]!;
          const b = det.nodes[1]!;
          g.lineStyle(14 * inv + 2, JADE_BRIGHT, 0.42 * inv * burstScale);
          g.lineBetween(a.x, a.y, b.x, b.y);
          g.lineStyle(4 * inv + 1, GOLD_TRIM, 0.85 * inv);
          g.lineBetween(a.x, a.y, b.x, b.y);
          const endR = 14 + progress * (reduced ? 38 : 58);
          g.lineStyle(2.0 * inv + 0.6, safeElemColor, 0.72 * inv);
          this.strokeRingFast(g, a.x, a.y, endR, CIRCLE_LUT_12);
          this.strokeRingFast(g, b.x, b.y, endR, CIRCLE_LUT_12);
        } else if (det.nodes.length === 1) {
          const a = det.nodes[0]!;
          const echoR = 22 + progress * (reduced ? 76 : 102);
          g.lineStyle(2.8 * inv + 0.8, JADE_BRIGHT, 0.78 * inv);
          this.strokeRingFast(g, a.x, a.y, echoR, ringLut);
          g.lineStyle(1.6 * inv + 0.5, safeElemColor, 0.65 * inv);
          this.strokeRingFast(g, a.x, a.y, echoR * 0.72, CIRCLE_LUT_16);
        }
      }
    }
  }

  /**
   * Positions the Ink Array enclosed-enemy badge AFTER updateCamera() so HUD-safe clamping
   * always reads the current frame's camera scroll with zero 1-frame lag and zero allocation.
   */
  private syncFormationCountLabel(): void {
    if (!this.formationBadgePending) return;
    this.formationBadgePending = false;
    const clamped = this.clampCalloutToHudSafeViewport(
      this.formationBadgeRawX,
      this.formationBadgeRawY,
      88,
    );
    this.formationCountLabel.setPosition(clamped.x, clamped.y);
  }

  private drawDiegeticPlayerHud(player: Readonly<PlayerState>): void {
    const g = this.diegeticGraphics;
    g.clear();

    const px = player.x;
    const py = player.y;
    const facingAngle = Math.atan2(player.facingY, player.facingX);

    const ringR = player.radius + 9;
    g.lineStyle(1.3, PALETTE.inkBlack, 0.24);
    this.strokeRingFast(g, px, py, ringR);

    g.lineStyle(2.4, PALETTE.inkBlack, 0.65);
    this.drawArcFast(g, px, py, ringR, facingAngle - 0.34, facingAngle + 0.34, 5);

    // Subtle walker-specific ambient charm/orbit motif (strictly non-danger colors per §7; skipped on low)
    if (this.graphicsQuality !== 'low') {
      const wStyle = this.currentWalkerStyle;
      const t = this.renderTime;
      const orbitR = player.radius + 14;
      for (let m = 0; m < 2; m++) {
        const phase = m * Math.PI;
        if (wStyle.ambientMotif === 'shadow_ribbons') {
          const a = t * 1.9 + phase;
          const ox = px + Math.cos(a) * orbitR;
          const oy = py + Math.sin(a) * (orbitR * 0.85);
          const tx = px + Math.cos(a - 0.42) * (orbitR + 3);
          const ty = py + Math.sin(a - 0.42) * (orbitR * 0.85 + 2);
          g.lineStyle(2.0, wStyle.ambientColor, 0.56);
          g.lineBetween(tx, ty, ox, oy);
        } else if (wStyle.ambientMotif === 'frost_petals') {
          const a = t * 1.45 + phase;
          const ox = px + Math.cos(a) * orbitR;
          const oy = py + Math.sin(a) * orbitR;
          g.lineStyle(1.4, wStyle.ambientColor, 0.62);
          g.lineBetween(ox - 2.6, oy, ox + 2.6, oy);
          g.lineBetween(ox, oy - 2.6, ox, oy + 2.6);
        } else if (wStyle.ambientMotif === 'scroll_ash') {
          const a = t * 1.7 + phase;
          const ox = px + Math.cos(a) * (orbitR - 1);
          const oy = py + Math.sin(a) * (orbitR * 0.82) - Math.abs(Math.sin(t * 2.4 + phase)) * 4;
          g.fillStyle(wStyle.ambientColor, 0.58);
          this.fillDiamondFast(g, ox, oy, 2.2);
        } else if (wStyle.ambientMotif === 'thunder_beads') {
          const a = t * 2.9 + phase;
          const ox = px + Math.cos(a) * orbitR;
          const oy = py + Math.sin(a) * orbitR;
          g.fillStyle(wStyle.ambientColor, 0.72);
          this.fillDiamondFast(g, ox, oy, 2.4);
        } else if (wStyle.ambientMotif === 'coin_pips') {
          const a = t * 2.1 + phase;
          const ox = px + Math.cos(a) * orbitR;
          const oy = py + Math.sin(a) * orbitR;
          g.lineStyle(1.4, wStyle.ambientColor, 0.65);
          this.strokeRingFast(g, ox, oy, 2.6, CIRCLE_LUT_6);
        } else if (wStyle.ambientMotif === 'formation_glyphs') {
          const a = t * 1.65 + phase;
          const ox = px + Math.cos(a) * orbitR;
          const oy = py + Math.sin(a) * orbitR;
          g.fillStyle(wStyle.ambientColor, 0.72);
          this.fillDiamondFast(g, ox, oy, 2.8);
          g.fillStyle(0xd8b15a, 0.85);
          this.fillDiamondFast(g, ox, oy, 1.3);
        } else {
          const a = t * 1.55 + phase;
          const ox = px + Math.cos(a) * (orbitR - 1);
          const oy = py + Math.sin(a) * (orbitR * 0.86);
          g.fillStyle(wStyle.ambientColor, 0.5);
          this.fillDiamondFast(g, ox, oy, 2.0);
        }
      }
    }

    // Walker-specific zero-earcut dash launch sigil & directional wake (strictly §7 non-danger colors)
    if (this.walkerDashBurstTimer > 0) {
      this.drawWalkerDashSignature(g, player);
    }

    // Near-Miss Bullet Graze ("墨影擦弹") crescent glint facing the skimmed projectile (zero earcut, §7-safe)
    if (this.grazeGlintTimer > 0) {
      this.drawBulletGrazeGlint(g, player);
    }

    // Ink-drop magnet absorption lantern convergence ring & streak cardinal ticks (zero earcut, §7-safe)
    if (this.inkAbsorbGlowTimer > 0) {
      this.drawInkAbsorbLanternPulse(g, player);
    }

    // Live combat card-draw parchment slip glint (yields to burn-out; skipped on low; zero earcut, §7-safe)
    if (
      this.cardDrawGlintTimer > 0 &&
      this.cardBurnoutTimer <= 0 &&
      this.graphicsQuality !== 'low'
    ) {
      this.drawCardDrawSlipGlint(g, player);
    }

    // Hand-overflow card burn-out charred parchment & ink-seal empowerment talisman cue (zero earcut, §7-safe)
    if (this.cardBurnoutTimer > 0) {
      this.drawCardBurnoutAshCues(g, player);
    }

    const pipY = py + player.radius + 17;
    const spacing = 12;
    const totalW = (player.maxDashCharges - 1) * spacing;
    const startX = px - totalW * 0.5;

    for (let i = 0; i < player.maxDashCharges; i++) {
      const cx = startX + i * spacing;
      const charged = i < player.dashCharges;
      const recharging = i === player.dashCharges;

      g.fillStyle(PALETTE.nightInk, 0.78);
      this.fillDiscFast(g, cx, pipY, 4.2, CIRCLE_LUT_6);

      if (charged) {
        g.fillStyle(PALETTE.lanternWarm, 0.98);
        this.fillDiscFast(g, cx, pipY, 2.9, CIRCLE_LUT_6);
      } else if (recharging && player.dashRechargeTime > 0) {
        const pct = clamp(player.dashRechargeTimer / player.dashRechargeTime, 0, 1);
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.88);
        this.drawArcFast(
          g,
          cx,
          pipY,
          3.2,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + Math.PI * 2 * pct,
          8,
        );
      } else {
        g.fillStyle(PALETTE.ricePaper, 0.32);
        this.fillDiamondFast(g, cx, pipY, 2.2);
      }
    }
  }

  private drawDynamicFx(
    slashes: readonly SlashEffect[],
    shockwaves: readonly ShockwaveEffect[],
    spellEffects: readonly SpellVisualEffect[],
    orbitals: readonly OrbitalEntity[],
    projectiles: readonly ProjectileEntity[],
    drops: readonly InkDropEntity[],
    player: Readonly<PlayerState>,
    night = 1,
    lowHpFeel?: LowHpFeelSpec,
    phase: GamePhase = 'combat',
  ): void {
    const g = this.fxGraphics;
    g.clear();

    const q = this.graphicsQuality;
    const isLow = q === 'low';

    // Stretching swoosh magnet trails on magnetized ink drops pulling into the player (skipped on low; capped under heavy swarm)
    if (!isLow) {
      const maxDropTrails = q === 'high' ? 18 : 10;
      let drawnDropTrails = 0;
      for (let i = 0; i < drops.length && drawnDropTrails < maxDropTrails; i++) {
        const d = drops[i];
        if (!d.magnetized) continue;
        const spdSq = d.vx * d.vx + d.vy * d.vy;
        if (spdSq < 1225) continue;
        drawnDropTrails += 1;
        const spd = Math.sqrt(spdSq);
        const nx = d.vx / spd;
        const ny = d.vy / spd;
        const trailLen = clamp(spd * 0.065, 10, 32);
        const tx = d.x - nx * trailLen;
        const ty = d.y - ny * trailLen;

        g.lineStyle(4.2, PALETTE.inkBlack, 0.48);
        g.lineBetween(tx, ty, d.x, d.y);
        if (q === 'high') {
          g.lineStyle(1.6, PALETTE.lanternWarm, 0.72);
          g.lineBetween(
            d.x - nx * (trailLen * 0.75),
            d.y - ny * (trailLen * 0.75),
            d.x + (player.x - d.x) * 0.08,
            d.y + (player.y - d.y) * 0.08,
          );
        }
      }
    }

    // Subtle warm golden wind orbit trails & T3/T4 gilded rims for paper_umbrella orbitals
    for (let i = 0; i < orbitals.length; i++) {
      const orb = orbitals[i];
      const oTier = orb.weaponTier ?? orb.tier ?? 1;
      if (!isLow) {
        const orbitR = Math.hypot(orb.x - player.x, orb.y - player.y);
        if (orbitR > 8) {
          const trailSpan = oTier >= 4 ? 0.96 : oTier >= 3 ? 0.78 : 0.62;
          g.lineStyle(
            oTier >= 4 ? 2.8 : oTier >= 3 ? 2.3 : 1.8,
            PALETTE.lanternWarm,
            oTier >= 3 ? 0.62 : 0.42,
          );
          this.drawArcFast(g, player.x, player.y, orbitR, orb.angle - trailSpan, orb.angle, 6);
          if (q === 'high') {
            g.lineStyle(1.1, PALETTE.inkBlack, 0.25);
            this.drawArcFast(g, player.x, player.y, orbitR + 2, orb.angle - 0.4, orb.angle, 5);
            if (oTier >= 4) {
              g.lineStyle(1.6, 0xfff3d6, 0.78);
              this.drawArcFast(g, player.x, player.y, orbitR - 2, orb.angle - 0.85, orb.angle, 5);
            }
          }
        }
      }
      if (oTier >= 3) {
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.82);
        this.strokeRingFast(g, orb.x, orb.y, orb.radius + 3.5, CIRCLE_LUT_8);
      }
      if (oTier >= 4 && !isLow) {
        g.lineStyle(1.3, 0xfff3d6, 0.78);
        this.strokeRingFast(g, orb.x, orb.y, orb.radius + 5.8, CIRCLE_LUT_8);
        this.drawFourPointStar(g, orb.x, orb.y, 7.2, 0xfff3d6, 0.9);
      }
    }

    const denseShockwaves = shockwaves.length > 4;
    for (let i = 0; i < shockwaves.length; i++) {
      this.drawShockwave(g, shockwaves[i], night, denseShockwaves);
    }

    for (let i = 0; i < spellEffects.length; i++) {
      this.drawSpellEffect(g, spellEffects[i]);
    }

    if (this.activeCastBurstCount > 0) {
      this.drawCastArchetypeBursts(g);
    }

    for (let i = 0; i < slashes.length; i++) {
      this.drawCalligraphicSlash(g, slashes[i], player);
    }

    if (this.activeImpactSparkCount > 0) {
      this.drawImpactSparks(g);
    }

    // Paper Judge fan_barrage 60% lock-on star glint at brush tip
    if (this.paperJudgeLockGlintTimer > 0 && this.bossBrushSprite.visible) {
      const glintFade = clamp(this.paperJudgeLockGlintTimer / 0.18, 0, 1);
      const gx = this.bossBrushSprite.x;
      const gy = this.bossBrushSprite.y - 12;
      g.lineStyle(2.2 * glintFade + 0.6, DANGER_VERMILION, glintFade * 0.92);
      this.strokeRingFast(g, gx, gy, 10 + (1 - glintFade) * 18, CIRCLE_LUT_10);
      this.drawFourPointStar(g, gx, gy, 11 + (1 - glintFade) * 9, 0xfff3d6, glintFade * 0.96);
    }

    // Paper Judge vermilion brush-whip calligraphic arc & afterimage (Wave 1 + Phase 2 Wave 2)
    if (this.bossBrushSweepTimer > 0 && this.bossBodySprite.visible) {
      const sweepDur = Math.max(0.01, this.bossBrushSweepDuration);
      const sweepT = clamp(1 - this.bossBrushSweepTimer / sweepDur, 0, 1);
      const fade = Math.pow(1 - sweepT, 1.35);
      const arcR = (this.bossBrushSweepIsWave2 ? 96 : 86) + sweepT * 20;
      const span = this.bossBrushSweepIsWave2 ? 1.55 : 1.32;
      const cx = this.bossBodySprite.x;
      const cy = this.bossBodySprite.y;
      const a0 = this.bossBrushSweepAngle - span * 0.5;
      const a1 = this.bossBrushSweepAngle + span * 0.5;

      g.lineStyle((this.bossBrushSweepIsWave2 ? 9.5 : 7.5) * fade + 1.5, DANGER_VERMILION, fade * 0.78);
      this.drawArcFast(g, cx, cy, arcR, a0, a1, 10);

      g.lineStyle(3.2 * fade + 0.8, PALETTE.inkBlack, fade * 0.62);
      this.drawArcFast(g, cx, cy, arcR - 10, a0 + 0.08, a1 - 0.08, 10);

      if (this.bossBrushSweepIsWave2) {
        // Extra luminous ivory-gold trailing flourish distinguishing Phase 2 second whip
        g.lineStyle(2.0 * fade + 0.5, 0xfff3d6, fade * 0.9);
        this.drawArcFast(g, cx, cy, arcR + 4, a0 + 0.06, a1 - 0.06, 10);
      }
    }

    // Brief warm ivory-gold calligraphic impact rim arc on Paper Judge hurt-flash (silhouette-preserving, zero earcut)
    if (this.paperJudgeHitRimAlpha > 0.01 && this.bossBodySprite.visible) {
      const rimAlpha = this.paperJudgeHitRimAlpha;
      const rimR =
        this.paperJudgeHitRimRadius * (this.paperJudgeHitRimHeavy ? 1.18 : 1.1) + 8;
      const cx = this.bossBodySprite.x;
      const cy = this.bossBodySprite.y;
      const hasDir =
        this.bossHitRecoilDirX !== 0 || this.bossHitRecoilDirY !== 0;
      const hitAngle = hasDir
        ? Math.atan2(-this.bossHitRecoilDirY, -this.bossHitRecoilDirX)
        : Math.PI * 0.5;
      const span = this.paperJudgeHitRimHeavy ? 2.15 : 1.75;
      g.lineStyle(
        this.paperJudgeHitRimHeavy ? 4.2 : 3.0,
        this.paperJudgeHitRimHeavy ? PALETTE.lanternWarm : 0xfff3d6,
        rimAlpha * 0.9,
      );
      this.drawArcFast(
        g,
        cx,
        cy,
        rimR,
        hitAngle - span * 0.5,
        hitAngle + span * 0.5,
        10,
      );
      if (this.paperJudgeHitRimHeavy && !isLow) {
        g.lineStyle(1.8, 0xfff3d6, rimAlpha * 0.85);
        this.drawArcFast(
          g,
          cx,
          cy,
          rimR + 5,
          hitAngle - span * 0.38,
          hitAngle + span * 0.38,
          8,
        );
      }
    }

    // Boss heavy / expose-window calligraphic impact shockwave & incandescent 4-point star
    if (this.bossImpactRingTimer > 0) {
      const dur = Math.max(0.01, this.bossImpactRingDuration);
      const tImp = clamp(1 - this.bossImpactRingTimer / dur, 0, 1);
      const easeOut = 1 - (1 - tImp) * (1 - tImp) * (1 - tImp);
      const fade = Math.pow(1 - tImp, 1.35);
      const curR = 16 + easeOut * this.bossImpactRingMaxRadius;
      const ix = this.bossImpactRingX;
      const iy = this.bossImpactRingY;

      g.lineStyle(
        (this.bossImpactRingIsExpose ? 5.2 : 3.8) * fade + 1.0,
        this.bossImpactRingColor,
        fade * 0.94,
      );
      this.strokeRingFast(g, ix, iy, curR, CIRCLE_LUT_16);
      g.lineStyle(2.4 * fade + 0.7, PALETTE.inkBlack, fade * 0.8);
      this.strokeRingFast(g, ix, iy, curR * 0.8, CIRCLE_LUT_12);

      if (this.bossImpactRingIsExpose) {
        g.lineStyle(2.0 * fade + 0.5, 0xfff3d6, fade * 0.92);
        this.strokeRingFast(g, ix, iy, curR * 1.07, CIRCLE_LUT_16);
        if (tImp < 0.55) {
          const starFade = clamp(1 - tImp / 0.55, 0, 1);
          this.drawFourPointStar(
            g,
            ix,
            iy,
            20 + (1 - starFade) * 28,
            0xfff3d6,
            starFade * 0.96,
          );
        }
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + 0.28;
          const r0 = curR * 0.65;
          const r1 = curR * 1.18;
          g.lineStyle(2.2 * fade + 0.5, PALETTE.lanternWarm, fade * 0.88);
          g.lineBetween(
            ix + Math.cos(a) * r0,
            iy + Math.sin(a) * r0,
            ix + Math.cos(a) * r1,
            iy + Math.sin(a) * r1,
          );
        }
      }
    }

    // Boss phase-transition / Beat-2 tablet-slam / kill seal-shatter calligraphic shockwave
    if (this.bossPhaseSealRingTimer > 0) {
      const dur = Math.max(0.01, this.bossPhaseSealRingDuration);
      const tSeal = clamp(1 - this.bossPhaseSealRingTimer / dur, 0, 1);
      const easeOut = 1 - (1 - tSeal) * (1 - tSeal) * (1 - tSeal);
      const fade = Math.pow(1 - tSeal, 1.25);
      const curR = 26 + easeOut * this.bossPhaseSealRingMaxRadius;
      const sx = this.bossPhaseSealRingX;
      const sy = this.bossPhaseSealRingY;

      g.fillStyle(this.bossPhaseSealRingColor, fade * 0.12);
      this.fillDiscFast(g, sx, sy, curR * 0.92);
      g.lineStyle(6.0 * fade + 1.4, this.bossPhaseSealRingColor, fade * 0.96);
      this.strokeRingFast(g, sx, sy, curR);
      g.lineStyle(3.2 * fade + 0.9, PALETTE.inkBlack, fade * 0.86);
      this.strokeRingFast(g, sx, sy, curR * 0.85);
      g.lineStyle(1.8 * fade + 0.4, 0xfff3d6, fade * 0.78);
      this.strokeRingFast(g, sx, sy, curR * 1.05);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + tSeal * 0.25;
        const r0 = curR * 0.74;
        const r1 = curR * 1.12;
        g.lineStyle(2.4 * fade + 0.6, PALETTE.inkBlack, fade * 0.75);
        g.lineBetween(
          sx + Math.cos(a) * r0,
          sy + Math.sin(a) * r0,
          sx + Math.cos(a) * r1,
          sy + Math.sin(a) * r1,
        );
      }
    }

    // Endgame Boss killing-blow climax: multi-wave golden shatter & radial dawn rays (zero earcut)
    if (this.bossVictoryClimaxKind && this.bossVictoryClimaxTimer > 0) {
      this.drawBossVictoryClimaxFx(g);
    }

    // Night-start ceremonial lantern-ignition halo around player (zero earcut, §7-safe warm antique/lantern gold)
    if (this.nightStartIgniteTimer > 0) {
      this.drawNightStartIgniteHalo(g, player.x, player.y);
    }

    // Low lantern oil (<30% HP) restrained warm-gold ember ring underfoot (strict §7: zero danger-red stroke, zero earcut)
    if (lowHpFeel?.isLowHp) {
      const reduced = this.isMotionReduced();
      const pulse = reduced
        ? 0.5
        : 0.5 +
          0.5 * Math.sin(this.renderTime * (lowHpFeel.isCritical ? 7.2 : 4.4));
      const ringR =
        player.radius +
        10 +
        (reduced ? 0 : pulse * (lowHpFeel.isCritical ? 4.2 : 2.6));
      const baseAlpha = 0.28 + lowHpFeel.severity * 0.3;
      const ringAlpha = clamp(
        reduced ? baseAlpha : baseAlpha * (0.72 + pulse * 0.28),
        0.16,
        0.64,
      );
      if (isLow) {
        g.lineStyle(1.8, PALETTE.lanternWarm, ringAlpha);
        this.strokeRingFast(g, player.x, player.y, ringR, CIRCLE_LUT_16);
      } else {
        g.lineStyle(3.0, PALETTE.inkBlack, ringAlpha * 0.42);
        this.strokeRingFast(g, player.x, player.y, ringR + 1.2, CIRCLE_LUT_20);
        g.lineStyle(1.9, PALETTE.lanternWarm, ringAlpha);
        this.strokeRingFast(g, player.x, player.y, ringR, CIRCLE_LUT_20);
      }
    }

    // Dash invulnerability-window slipstream arcs (high & medium quality only; skipped on low for 59.5fps)
    if (player.dashActiveTimer > 0 && !isLow) {
      const dashA =
        player.dashDirX * player.dashDirX + player.dashDirY * player.dashDirY >
        0.0001
          ? Math.atan2(player.dashDirY, player.dashDirX)
          : this.lastPlayerMoveAngle;
      const windR = player.radius + 8;
      const arcSpan = 1.15;
      for (let side = 0; side < 2; side++) {
        const midA = dashA + (side === 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
        const a0 = midA - arcSpan * 0.5;
        g.lineStyle(
          side === 0 ? 2.0 : 2.4,
          side === 0 ? PALETTE.lanternWarm : PALETTE.inkBlack,
          side === 0 ? 0.68 : 0.42,
        );
        g.beginPath();
        for (let k = 0; k <= 6; k++) {
          const a = a0 + (k / 6) * arcSpan;
          const px = player.x + Math.cos(a) * windR;
          const py = player.y + Math.sin(a) * windR;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.strokePath();
      }
      const cosD = Math.cos(dashA);
      const sinD = Math.sin(dashA);
      const perpX = -sinD;
      const perpY = cosD;
      g.lineStyle(1.6, PALETTE.lanternWarm, 0.55);
      g.lineBetween(
        player.x + perpX * (player.radius * 0.7) - cosD * 6,
        player.y + perpY * (player.radius * 0.7) - sinD * 6,
        player.x + perpX * (player.radius * 0.7) - cosD * 28,
        player.y + perpY * (player.radius * 0.7) - sinD * 28,
      );
      g.lineStyle(1.6, PALETTE.inkBlack, 0.36);
      g.lineBetween(
        player.x - perpX * (player.radius * 0.7) - cosD * 6,
        player.y - perpY * (player.radius * 0.7) - sinD * 6,
        player.x - perpX * (player.radius * 0.7) - cosD * 28,
        player.y - perpY * (player.radius * 0.7) - sinD * 28,
      );
    }

    // "避锋" successful dodge jade-frost & warm-gold crescent arc + wind streaks (visible even with damage numbers off)
    if (this.dodgeArcTimer > 0) {
      const t = clamp(1 - this.dodgeArcTimer / this.dodgeArcDuration, 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t);
      const fade = Math.pow(1 - t, 1.15);
      const cx = this.dodgeArcX + (player.x - this.dodgeArcX) * 0.45;
      const cy = this.dodgeArcY + (player.y - this.dodgeArcY) * 0.45;
      const arcR = player.radius + 9 + easeOut * 24;
      const baseA = this.dodgeArcAngle;
      const span = 1.65;
      const aStart = baseA - span * 0.5;
      const segs = isLow ? 8 : 12;

      g.lineStyle(4.2 * fade + 1.0, ELEMENT_COLORS.frost, fade * 0.94);
      g.beginPath();
      for (let k = 0; k <= segs; k++) {
        const a = aStart + (k / segs) * span;
        const px = cx + Math.cos(a) * arcR;
        const py = cy + Math.sin(a) * arcR;
        if (k === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.strokePath();

      const innerR = Math.max(player.radius + 4, arcR - 4.2);
      g.lineStyle(1.9 * fade + 0.5, PALETTE.lanternWarm, fade * 0.88);
      g.beginPath();
      for (let k = 0; k <= segs; k++) {
        const a = aStart + 0.14 + (k / segs) * (span - 0.28);
        const px = cx + Math.cos(a) * innerR;
        const py = cy + Math.sin(a) * innerR;
        if (k === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.strokePath();

      if (!isLow) {
        const cosD = Math.cos(baseA);
        const sinD = Math.sin(baseA);
        const perpX = -sinD;
        const perpY = cosD;
        const streakLen = 14 + easeOut * 18;
        for (let s = -1; s <= 1; s += 2) {
          const ox =
            cx + perpX * s * (player.radius * 0.85) - cosD * (arcR * 0.45);
          const oy =
            cy + perpY * s * (player.radius * 0.85) - sinD * (arcR * 0.45);
          g.lineStyle(1.6 * fade + 0.4, 0x9ce3ee, fade * 0.78);
          g.lineBetween(ox, oy, ox - cosD * streakLen, oy - sinD * streakLen);
        }
        g.lineStyle(1.3 * fade + 0.3, PALETTE.lanternWarm, fade * 0.45);
        this.strokeRingFast(g, cx, cy, arcR * 0.76, CIRCLE_LUT_16);
      }
    }

    // Crisp vermilion (#C8412D) contact-damage pulse ring around the white lantern player
    if (this.hurtRingTimer > 0) {
      const t = clamp(1 - this.hurtRingTimer / this.hurtRingDuration, 0, 1);
      const fade = 1 - t;
      const pulseR = player.radius + 7 + t * 28;
      g.lineStyle(4.2 * fade + 1.2, DANGER_VERMILION, fade * 0.96);
      this.strokeRingFast(g, player.x, player.y, pulseR, CIRCLE_LUT_12);
      g.lineStyle(1.8 * fade + 0.6, 0xffe4d8, fade * 0.72);
      this.strokeRingFast(
        g,
        player.x,
        player.y,
        Math.max(player.radius + 3, pulseR - 3.5),
        CIRCLE_LUT_12,
      );
    }

    // Lightweight projectile wake trails + T3/T4 ink-gold mastery trails (zero alloc, frustum-culled, §7 safe)
    const fxCam = this.scene.cameras?.main;
    const hasFxCamCull =
      fxCam !== undefined && fxCam.width > 0 && fxCam.height > 0 && fxCam.zoom > 0;
    const fxInvZoom = hasFxCamCull ? 1 / fxCam.zoom : 1;
    const fxMinX = hasFxCamCull ? fxCam.scrollX - 64 : -Infinity;
    const fxMaxX = hasFxCamCull ? fxCam.scrollX + fxCam.width * fxInvZoom + 64 : Infinity;
    const fxMinY = hasFxCamCull ? fxCam.scrollY - 64 : -Infinity;
    const fxMaxY = hasFxCamCull ? fxCam.scrollY + fxCam.height * fxInvZoom + 64 : Infinity;
    let onScreenT4ProjCount = 0;

    for (let i = 0; i < projectiles.length; i++) {
      const proj = projectiles[i];
      if (
        hasFxCamCull &&
        (proj.x < fxMinX || proj.x > fxMaxX || proj.y < fxMinY || proj.y > fxMaxY)
      ) {
        continue;
      }
      const pTier = proj.owner === 'player' ? (proj.weaponTier ?? 1) : 1;
      if (isLow && !proj.reflected) {
        continue;
      }
      const hasBaseTrail =
        proj.reflected === true ||
        (q === 'high' &&
          proj.owner === 'player' &&
          (proj.weaponId === 'ink_bolt' || proj.weaponId === 'abacus_bead'));
      if (!hasBaseTrail && pTier < 3) {
        continue;
      }
      const spdSq = proj.vx * proj.vx + proj.vy * proj.vy;
      if (spdSq < 1600) continue;
      const invSpd = 1 / Math.sqrt(spdSq);
      const nx = proj.vx * invSpd;
      const ny = proj.vy * invSpd;

      if (proj.reflected) {
        g.lineStyle(4.5, PALETTE.lanternWarm, 0.65);
        g.lineBetween(proj.x - nx * 26, proj.y - ny * 26, proj.x, proj.y);
        if (!isLow) {
          g.lineStyle(1.8, 0xfff8df, 0.9);
          g.lineBetween(proj.x - nx * 16, proj.y - ny * 16, proj.x, proj.y);
        }
      } else {
        if (q === 'high') {
          if (proj.weaponId === 'ink_bolt') {
            g.lineStyle(2.4, PALETTE.inkBlack, 0.45);
            g.lineBetween(proj.x - nx * 24, proj.y - ny * 24, proj.x, proj.y);
          } else if (proj.weaponId === 'abacus_bead') {
            g.lineStyle(2.2, PALETTE.lanternWarm, 0.52);
            g.lineBetween(proj.x - nx * 16, proj.y - ny * 16, proj.x, proj.y);
          }
        }

        if (pTier >= 3) {
          const trailLen = pTier >= 4 ? 32 : 24;
          // Warm gold calligraphy wake + slender jet-ink flank streak (flank high-only)
          g.lineStyle(pTier >= 4 ? 3.2 : 2.5, PALETTE.lanternWarm, pTier >= 4 ? 0.78 : 0.64);
          g.lineBetween(proj.x - nx * trailLen, proj.y - ny * trailLen, proj.x, proj.y);
          if (q === 'high') {
            const px = -ny;
            const py = nx;
            g.lineStyle(1.3, PALETTE.inkBlack, 0.36);
            g.lineBetween(
              proj.x - nx * (trailLen * 0.82) + px * 2.4,
              proj.y - ny * (trailLen * 0.82) + py * 2.4,
              proj.x + px * 1.4,
              proj.y + py * 1.4,
            );
          }
        }

        if (pTier >= 4) {
          onScreenT4ProjCount += 1;
          // Incandescent ivory-gold core streak + crisp 4-point mastery star glint
          g.lineStyle(1.6, 0xfff3d6, 0.92);
          g.lineBetween(proj.x - nx * 20, proj.y - ny * 20, proj.x, proj.y);
          if (q === 'high') {
            this.drawFourPointStar(g, proj.x, proj.y, 6.2, 0xfff3d6, 0.92);
            if (proj.weaponId !== 'lantern_flame') {
              // Gracefully shed outer ring stroke above 32 on-screen T4 projectiles to keep 60Hz vertex budget flat
              if (onScreenT4ProjCount <= 32) {
                g.lineStyle(1.2, PALETTE.lanternWarm, 0.65);
                this.strokeRingFast(g, proj.x, proj.y, proj.radius + 3.5, CIRCLE_LUT_10);
              }
            } else {
              g.fillStyle(0xfff3d6, 0.88);
              this.fillDiamondFast(g, proj.x, proj.y, 3.8);
            }
          }
        }
      }
    }

    // High-density "破墨寻位金环" player locator halo above enemies & spell VFX (depth 15 < enemy danger projectiles 15.5; zero earcut, §7-safe)
    if (
      phase === 'combat' &&
      this.nearbyPlayerEnemyCount >= 4 &&
      player.hp > 0 &&
      Number.isFinite(player.x) &&
      Number.isFinite(player.y) &&
      Number.isFinite(player.radius)
    ) {
      const density = Math.min(1, Math.max(0, (this.nearbyPlayerEnemyCount - 3) / 9));
      const px = player.x;
      const py = player.y;
      const outerR = player.radius + 9;
      const innerR = player.radius + 8;

      const locatorLut = isLow
        ? CIRCLE_LUT_6
        : q === 'medium' || this.lastSwarmEnemyCount >= 60
          ? CIRCLE_LUT_16
          : CIRCLE_LUT_20;

      g.lineStyle(3.4, PALETTE.nightInk, 0.65 * density);
      this.strokeRingFast(g, px, py, outerR, locatorLut);

      g.lineStyle(2.2, 0xfff6df, 0.92 * density);
      this.strokeRingFast(g, px, py, innerR, locatorLut);

      if (!isLow) {
        const tickIn = innerR + 1;
        const tickOut = innerR + 5.5;
        g.lineStyle(1.8, PALETTE.lanternWarm, 0.88 * density);
        g.lineBetween(px, py - tickIn, px, py - tickOut);
        g.lineBetween(px, py + tickIn, px, py + tickOut);
        g.lineBetween(px - tickIn, py, px - tickOut, py);
        g.lineBetween(px + tickIn, py, px + tickOut, py);
      }
    }
  }

  /**
   * Multi-wave golden core shatter & radial calligraphic dawn/seal rays on `fxGraphics` (depth 15)
   * when Night 7 Paper Judge, Night 14 Thousand Lantern Pavilion, or Night 20 Ink Sea Lord falls (zero earcut).
   */
  private drawBossVictoryClimaxFx(g: Phaser.GameObjects.Graphics): void {
    const kind = this.bossVictoryClimaxKind;
    if (!kind || this.bossVictoryClimaxTimer <= 0) return;
    const elapsed = this.bossVictoryClimaxDuration - this.bossVictoryClimaxTimer;
    const st = computeEndgameVictoryClimaxState(
      kind,
      elapsed,
      this.bossVictoryClimaxDuration,
      this.bossVictoryStartInset,
      this.isMotionReduced(),
    );
    const t = st.progress;
    const cx = this.bossVictoryClimaxX;
    const cy = this.bossVictoryClimaxY;
    const isFinal = kind === 'ink_sea_lord';
    const isPaperJudge = kind === 'paper_judge';
    const q = this.graphicsQuality;
    const ringLut = q === 'low' ? CIRCLE_LUT_16 : CIRCLE_LUT_24;
    const reduced = this.isMotionReduced();

    // 1. Staggered expanding golden-ivory & ink shockwaves erupting from the Boss core
    const waveStarts = isFinal ? WAVE_STARTS_N20 : WAVE_STARTS_MID;
    const waveMaxR = isFinal
      ? WAVE_MAXR_N20
      : isPaperJudge
        ? WAVE_MAXR_N7
        : WAVE_MAXR_N14;
    for (let w = 0; w < waveStarts.length; w++) {
      const localT = clamp((t - waveStarts[w]) / 0.58, 0, 1);
      if (localT <= 0 || localT >= 1) continue;
      const easeOut = 1 - Math.pow(1 - localT, 3);
      const fade = Math.pow(1 - localT, 1.35);
      const curR = 24 + easeOut * waveMaxR[w];

      if (w === 0) {
        g.fillStyle(
          PALETTE.lanternWarm,
          fade * (isFinal ? 0.22 : isPaperJudge ? 0.14 : 0.16),
        );
        this.fillDiscFast(g, cx, cy, curR * 0.65, CIRCLE_LUT_16);
      }
      g.lineStyle(
        (w === 0 ? 6.4 : w === 1 ? 4.4 : 3.2) * fade + 1.0,
        w === 1 ? 0xfff3d6 : PALETTE.lanternWarm,
        fade * 0.96,
      );
      this.strokeRingFast(g, cx, cy, curR, ringLut);
      if (w === 0) {
        g.lineStyle(3.0 * fade + 0.8, PALETTE.inkBlack, fade * 0.78);
        this.strokeRingFast(g, cx, cy, curR * 0.86, CIRCLE_LUT_16);
      }
    }

    // 2. Radiant calligraphic sunrise / judicial-seal rays fanning across the clearing courtyard
    const rayFade = Math.sin(clamp(t / 0.82, 0, 1) * Math.PI);
    if (rayFade > 0.03) {
      const rayCount = isFinal
        ? q === 'low'
          ? 6
          : q === 'medium'
            ? 8
            : 12
        : q === 'low'
          ? 4
          : 8;
      const rot = reduced
        ? 0.18
        : t * (isFinal ? 0.42 : isPaperJudge ? 0.24 : 0.28);
      const reach =
        (isFinal ? 520 : isPaperJudge ? 270 : 320) *
        (0.28 + 0.72 * Math.min(1, t * 2.2));
      for (let k = 0; k < rayCount; k++) {
        const a = rot + (k / rayCount) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const isMajor = k % 2 === 0;
        const r0 = isMajor ? 22 : 44;
        const r1 = reach * (isMajor ? 1.0 : 0.74);
        g.lineStyle(
          (isMajor ? 3.8 : 2.2) * rayFade + 0.6,
          isMajor
            ? PALETTE.lanternWarm
            : isPaperJudge
              ? 0xc89a3e
              : 0xfff3d6,
          rayFade * (isFinal ? 0.82 : isPaperJudge ? 0.64 : 0.68),
        );
        g.lineBetween(cx + cos * r0, cy + sin * r0, cx + cos * r1, cy + sin * r1);
        if (isMajor && q !== 'low') {
          g.lineStyle(
            1.4 * rayFade + 0.3,
            isPaperJudge ? 0xf3ecdd : 0xfff8e6,
            rayFade * 0.86,
          );
          g.lineBetween(
            cx + cos * (r0 + 8),
            cy + sin * (r0 + 8),
            cx + cos * (r1 * 0.88),
            cy + sin * (r1 * 0.88),
          );
        }
      }

      // Luminous golden dawn core flare at the Boss's death site
      const coreR = (isFinal ? 46 : isPaperJudge ? 28 : 32) * (1 - t * 0.45);
      g.fillStyle(0xfff3d6, rayFade * (isFinal ? 0.82 : isPaperJudge ? 0.62 : 0.68));
      this.fillDiscFast(g, cx, cy, Math.max(8, coreR), CIRCLE_LUT_12);
      this.drawFourPointStar(
        g,
        cx,
        cy,
        (isFinal ? 68 : isPaperJudge ? 40 : 46) * rayFade + 12,
        PALETTE.lanternWarm,
        rayFade * 0.94,
      );
    }
  }

  /** Stack-only 4-point warm calligraphic star glint for T4 weapon mastery VFX (zero allocations). */
  private drawFourPointStar(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    r: number,
    color: number,
    alpha: number,
  ): void {
    g.lineStyle(1.7, color, alpha);
    g.lineBetween(x - r, y, x + r, y);
    g.lineBetween(x, y - r, x, y + r);
    const diag = r * 0.46;
    g.lineStyle(1.0, 0xfff8e2, alpha * 0.85);
    g.lineBetween(x - diag, y - diag, x + diag, y + diag);
    g.lineBetween(x - diag, y + diag, x + diag, y - diag);
  }

  /**
   * Pooled calligraphic hit-slashes, crit gold star-bursts, kill dispersion rings,
   * and jade heal rings on fxGraphics (depth 15, §7 compliant: zero red danger strokes).
   */
  /**
   * Arena-center archetype-differentiated poker cast bursts (`成牌爆发流派特效`):
   * - `thunder`: 琥珀金锯齿雷环 + 折线电弧裂纹 + 雷鼓八角印
   * - `frost`: 寒青六角霜花晶环 + 六芒冰晶树枝棱角 + 反向内六芒星
   * - `shadow`: 墨紫双新月斩弧 + 墨刃十字裂痕 (+ 三阶八荒影刃)
   * - `ember`: 暖金朱砂八瓣燃莲焰星 + 炽金焰芒 (zero danger-red outer strokes per §7)
   * - `fusion`: 双色十二瓣并蒂莲花纹章 + 双素太极流转双弧 + 和鸣印环
   * Zero per-frame allocations; crisp hollow linework preserves full combat sightlines.
   */
  private drawCastArchetypeBursts(g: Phaser.GameObjects.Graphics): void {
    for (let i = 0; i < this.castBursts.length; i++) {
      const cb = this.castBursts[i];
      if (!cb.active) continue;
      const t = clamp(1 - cb.life / Math.max(0.01, cb.maxLife), 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t) * (1 - t);
      // Hold full vivid contrast for the first 45% of life so the player's eye
      // immediately identifies the archetype shape on Xuan paper before graceful fade-out
      const fade =
        t < 0.45 ? 1.0 : Math.pow(1 - (t - 0.45) / 0.55, 1.35);
      if (fade <= 0.01) continue;

      const tier = cb.handTier;
      const curR = (tier === 0 ? 18 : 28) + easeOut * cb.maxRadius;
      const cx = cb.x;
      const cy = cb.y;

      // Tier 0 (dry high_card without fusion): restrained thin dry-ink ring + 4 short wisp strokes
      // (zero wash fill, zero grand archetype totem, zero inner seal — unmistakable contrast vs made hands!)
      if (tier === 0 && cb.kind !== 'fusion') {
        g.lineStyle(2.2 * fade + 0.6, PALETTE.inkBlack, fade * 0.28);
        this.strokeRingFast(g, cx, cy, curR + 1.2, CIRCLE_LUT_16);
        g.lineStyle(1.6 * fade + 0.5, cb.primaryColor, fade * 0.56);
        this.strokeRingFast(g, cx, cy, curR, CIRCLE_LUT_16);

        const wispRot = cb.seedAngle + t * 0.16;
        g.lineStyle(1.4 * fade + 0.4, PALETTE.inkBlack, fade * 0.36);
        for (let k = 0; k < 4; k++) {
          const a = wispRot + k * (Math.PI * 0.5);
          const cosA = Math.cos(a);
          const sinA = Math.sin(a);
          g.lineBetween(
            cx + cosA * (curR * 0.9),
            cy + sinA * (curR * 0.9),
            cx + cosA * (curR * 1.1),
            cy + sinA * (curR * 1.1),
          );
        }
        continue;
      }

      switch (cb.kind) {
        case 'thunder': {
          // 1. Vivid amber-gold flash wash + bold 16/20-vertex jagged sawtooth thunder ring
          const thunderDeep = 0xc97f0a;
          const isLowQ = this.graphicsQuality === 'low';
          g.fillStyle(cb.primaryColor, fade * 0.16);
          this.fillDiscFast(g, cx, cy, curR * 0.92);

          const teeth = tier >= 3 ? 20 : 16;
          const baseRot = cb.seedAngle + t * 0.25;
          // Crisp dark-ink backing stroke so amber sawtooth pops vividly off warm rice paper
          if (!isLowQ) {
            g.lineStyle(7.6 * fade + 1.8, PALETTE.inkBlack, fade * 0.82);
            g.beginPath();
            for (let k = 0; k <= teeth; k++) {
              const idx = k % teeth;
              const a = baseRot + (idx / teeth) * Math.PI * 2;
              const rad = idx % 2 === 0 ? curR * 1.11 : curR * 0.84;
              const px = cx + Math.cos(a) * rad;
              const py = cy + Math.sin(a) * rad;
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }

          g.lineStyle(5.0 * fade + 1.4, cb.primaryColor, fade * 0.99);
          g.beginPath();
          for (let k = 0; k <= teeth; k++) {
            const idx = k % teeth;
            const a = baseRot + (idx / teeth) * Math.PI * 2;
            const rad = idx % 2 === 0 ? curR * 1.11 : curR * 0.84;
            const px = cx + Math.cos(a) * rad;
            const py = cy + Math.sin(a) * rad;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();

          // 2. High-contrast forked zig-zag lightning crackle bolts radiating outward
          const boltCount = tier >= 3 ? 8 : 6;
          for (let k = 0; k < boltCount; k++) {
            const a = baseRot + (k / boltCount) * Math.PI * 2;
            const bend = k % 2 === 0 ? 0.18 : -0.18;
            const x0 = cx + Math.cos(a) * (curR * 0.36);
            const y0 = cy + Math.sin(a) * (curR * 0.36);
            const xm = cx + Math.cos(a + bend) * (curR * 0.78);
            const ym = cy + Math.sin(a + bend) * (curR * 0.78);
            const x1 = cx + Math.cos(a - bend * 0.5) * (curR * 1.26);
            const y1 = cy + Math.sin(a - bend * 0.5) * (curR * 1.26);
            if (!isLowQ) {
              g.lineStyle(5.6 * fade + 1.2, PALETTE.inkBlack, fade * 0.78);
              g.lineBetween(x0, y0, xm, ym);
              g.lineBetween(xm, ym, x1, y1);
            }
            g.lineStyle(3.6 * fade + 1.0, thunderDeep, fade * 0.98);
            g.lineBetween(x0, y0, xm, ym);
            g.lineBetween(xm, ym, x1, y1);
            g.lineStyle(1.8 * fade + 0.5, cb.highlightColor, fade * 0.98);
            g.lineBetween(x0, y0, xm, ym);
            g.lineBetween(xm, ym, x1, y1);
          }

          // 3. Tier 2+ rotated octagonal thunder-drum inner seal
          if (tier >= 2) {
            const octR = curR * 0.62;
            g.lineStyle(3.4 * fade + 0.9, thunderDeep, fade * 0.92);
            g.beginPath();
            for (let k = 0; k <= 8; k++) {
              const a = -baseRot * 0.6 + ((k % 8) / 8) * Math.PI * 2;
              const px = cx + Math.cos(a) * octR;
              const py = cy + Math.sin(a) * octR;
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }
          break;
        }

        case 'frost': {
          // 1. Crisp glacial teal wash + razor-sharp rotating hexagonal frost-crystal ring (direct triangle fan, zero earcut)
          const frostDeep = 0x1d708a;
          const hexRot = cb.seedAngle * 0.3 + t * 0.32;
          g.fillStyle(cb.primaryColor, fade * 0.16);
          const hx0 = cx + Math.cos(hexRot) * curR;
          const hy0 = cy + Math.sin(hexRot) * curR;
          let hpx = cx + Math.cos(hexRot + Math.PI / 3) * curR;
          let hpy = cy + Math.sin(hexRot + Math.PI / 3) * curR;
          for (let k = 2; k < 6; k++) {
            const a = hexRot + (k / 6) * Math.PI * 2;
            const hnx = cx + Math.cos(a) * curR;
            const hny = cy + Math.sin(a) * curR;
            g.fillTriangle(hx0, hy0, hpx, hpy, hnx, hny);
            hpx = hnx;
            hpy = hny;
          }

          g.lineStyle(7.2 * fade + 1.6, frostDeep, fade * 0.92);
          g.beginPath();
          for (let k = 0; k <= 6; k++) {
            const a = hexRot + ((k % 6) / 6) * Math.PI * 2;
            const px = cx + Math.cos(a) * curR;
            const py = cy + Math.sin(a) * curR;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();

          if (this.graphicsQuality !== 'low') {
            g.lineStyle(3.2 * fade + 0.8, cb.secondaryColor, fade * 0.96);
            g.beginPath();
            for (let k = 0; k <= 6; k++) {
              const a = hexRot + ((k % 6) / 6) * Math.PI * 2;
              const px = cx + Math.cos(a) * (curR * 0.93);
              const py = cy + Math.sin(a) * (curR * 0.93);
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }

          // 2. 6 bold crystalline V-barbed snowflake branches extending cleanly beyond hex corners
          for (let k = 0; k < 6; k++) {
            const a = hexRot + (k / 6) * Math.PI * 2;
            const cosA = Math.cos(a);
            const sinA = Math.sin(a);
            const x0 = cx + cosA * (curR * 0.32);
            const y0 = cy + sinA * (curR * 0.32);
            const xTip = cx + cosA * (curR * 1.24);
            const yTip = cy + sinA * (curR * 1.24);
            g.lineStyle(4.4 * fade + 1.1, frostDeep, fade * 0.98);
            g.lineBetween(x0, y0, xTip, yTip);
            g.lineStyle(1.8 * fade + 0.5, cb.highlightColor, fade * 0.95);
            g.lineBetween(x0, y0, xTip, yTip);

            // Double V-barbs at 68% and 94% radius for unmistakable snowflake silhouette
            const barbPasses = this.graphicsQuality === 'low' ? 1 : 2;
            for (let b = 0; b < barbPasses; b++) {
              const frac = b === 0 ? 0.68 : 0.94;
              const bx = cx + cosA * (curR * frac);
              const by = cy + sinA * (curR * frac);
              const barbLen = curR * (b === 0 ? 0.25 : 0.16);
              g.lineStyle(3.2 * fade + 0.8, frostDeep, fade * 0.95);
              g.lineBetween(
                bx,
                by,
                bx + Math.cos(a + 0.62) * barbLen,
                by + Math.sin(a + 0.62) * barbLen,
              );
              g.lineBetween(
                bx,
                by,
                bx + Math.cos(a - 0.62) * barbLen,
                by + Math.sin(a - 0.62) * barbLen,
              );
            }
            g.fillStyle(frostDeep, fade * 0.96);
            this.fillDiamondFast(g, xTip, yTip, 4.6 * fade + 1.2);
            g.fillStyle(cb.highlightColor, fade * 0.98);
            this.fillDiamondFast(g, xTip, yTip, 2.4 * fade + 0.7);
          }

          // 3. Tier 2+ interlocking inner 6-point hexagram frost star (六芒冰星)
          if (tier >= 2) {
            const starR = curR * 0.68;
            g.lineStyle(3.0 * fade + 0.8, frostDeep, fade * 0.88);
            for (let tri = 0; tri < 2; tri++) {
              const offset = hexRot + (tri * Math.PI) / 3;
              g.beginPath();
              for (let k = 0; k <= 3; k++) {
                const a = offset + ((k % 3) / 3) * Math.PI * 2;
                const px = cx + Math.cos(a) * starR;
                const py = cy + Math.sin(a) * starR;
                if (k === 0) g.moveTo(px, py);
                else g.lineTo(px, py);
              }
              g.closePath();
              g.strokePath();
            }
          }
          break;
        }

        case 'shadow': {
          // 1. Rich royal ink-violet halo + sweeping twin opposing crescent moon slash arcs
          const shadowDeep = 0x5c2b99;
          const rot = cb.seedAngle + t * 0.85;
          const isLowQ = this.graphicsQuality === 'low';
          g.fillStyle(shadowDeep, fade * 0.14);
          this.fillDiscFast(g, cx, cy, curR * 0.88);

          for (let c = 0; c < 2; c++) {
            const aStart = rot + c * Math.PI;
            const aEnd = aStart + 2.25;
            // Bold sumi-e ink outer crescent
            g.lineStyle(9.4 * fade + 2.2, PALETTE.inkBlack, fade * 0.95);
            this.drawArcFast(g, cx, cy, curR, aStart, aEnd, 9);
            // Vivid royal violet inner blade edge
            g.lineStyle(5.6 * fade + 1.4, shadowDeep, fade * 0.99);
            this.drawArcFast(g, cx, cy, curR * 0.93, aStart + 0.06, aEnd - 0.06, 9);
            // Luminous lilac razor highlight
            if (!isLowQ) {
              g.lineStyle(2.4 * fade + 0.6, cb.highlightColor, fade * 0.96);
              this.drawArcFast(g, cx, cy, curR * 0.86, aStart + 0.16, aEnd - 0.16, 8);
            }
          }

          // 2. Razor calligraphic X-cross ink-blade cuts (4 blades, or 8 blades at Tier 3+)
          const bladeCount = tier >= 3 ? 8 : 4;
          const bladeRot = Math.PI * 0.25 + cb.seedAngle * 0.25;
          for (let k = 0; k < bladeCount; k++) {
            const a = bladeRot + (k / bladeCount) * Math.PI * 2;
            const isMajor = k % 2 === 0 || bladeCount === 4;
            const innerR = curR * (isMajor ? 0.2 : 0.45);
            const outerR = curR * (isMajor ? 1.28 : 1.06);
            const x0 = cx + Math.cos(a) * innerR;
            const y0 = cy + Math.sin(a) * innerR;
            const x1 = cx + Math.cos(a) * outerR;
            const y1 = cy + Math.sin(a) * outerR;
            g.lineStyle((isMajor ? 6.0 : 3.8) * fade + 1.2, PALETTE.inkBlack, fade * 0.95);
            g.lineBetween(x0, y0, x1, y1);
            g.lineStyle((isMajor ? 3.0 : 1.9) * fade + 0.7, shadowDeep, fade * 0.98);
            g.lineBetween(x0, y0, x1, y1);
            if (!isLowQ) {
              g.lineStyle(1.3 * fade + 0.3, cb.highlightColor, fade * 0.92);
              g.lineBetween(x0, y0, x1, y1);
            }
          }

          // 3. Tier 2+ inner shadow crescent seal ring
          if (tier >= 2) {
            g.lineStyle(3.2 * fade + 0.8, shadowDeep, fade * 0.9);
            this.strokeRingFast(g, cx, cy, curR * 0.56);
          }
          break;
        }

        case 'ember': {
          // 1. Rich cinnabar inner lotus wash + scorched-amber & warm lantern-gold 8-petal blazing lotus
          // (Strict §7 compliance: ZERO danger-red outer strokes — outer strokes are scorched amber/gold + ink!)
          const emberAmberStroke = 0xd96b1f;
          const isLowQ = this.graphicsQuality === 'low';
          const lotusRot = cb.seedAngle * 0.35 + t * 0.28;
          const petals = 8;
          const totalVerts = petals * 2;
          g.fillStyle(cb.secondaryColor, fade * 0.2);
          let pvx = cx + Math.cos(lotusRot) * (curR * 1.14);
          let pvy = cy + Math.sin(lotusRot) * (curR * 1.14);
          for (let k = 1; k <= totalVerts; k++) {
            const idx = k % totalVerts;
            const a = lotusRot + (idx / totalVerts) * Math.PI * 2;
            const rad = idx % 2 === 0 ? curR * 1.14 : curR * 0.72;
            const nvx = cx + Math.cos(a) * rad;
            const nvy = cy + Math.sin(a) * rad;
            g.fillTriangle(cx, cy, pvx, pvy, nvx, nvy);
            pvx = nvx;
            pvy = nvy;
          }

          // Crisp dark-ink backing + vibrant scorched-amber + lantern-gold 8-petal lotus
          if (!isLowQ) {
            g.lineStyle(7.6 * fade + 1.8, PALETTE.inkBlack, fade * 0.78);
            g.beginPath();
            for (let k = 0; k <= totalVerts; k++) {
              const idx = k % totalVerts;
              const a = lotusRot + (idx / totalVerts) * Math.PI * 2;
              const rad = idx % 2 === 0 ? curR * 1.14 : curR * 0.72;
              const px = cx + Math.cos(a) * rad;
              const py = cy + Math.sin(a) * rad;
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }

          g.lineStyle(5.2 * fade + 1.4, emberAmberStroke, fade * 0.98);
          g.beginPath();
          for (let k = 0; k <= totalVerts; k++) {
            const idx = k % totalVerts;
            const a = lotusRot + (idx / totalVerts) * Math.PI * 2;
            const rad = idx % 2 === 0 ? curR * 1.14 : curR * 0.72;
            const px = cx + Math.cos(a) * rad;
            const py = cy + Math.sin(a) * rad;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();

          if (!isLowQ) {
            g.lineStyle(2.4 * fade + 0.6, cb.primaryColor, fade * 0.98);
            g.beginPath();
            for (let k = 0; k <= totalVerts; k++) {
              const idx = k % totalVerts;
              const a = lotusRot + (idx / totalVerts) * Math.PI * 2;
              const rad = idx % 2 === 0 ? curR * 1.04 : curR * 0.66;
              const px = cx + Math.cos(a) * rad;
              const py = cy + Math.sin(a) * rad;
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }

          // 2. Radiant flame needles shooting off all 8 lotus tips
          for (let k = 0; k < petals; k++) {
            const a = lotusRot + (k / petals) * Math.PI * 2;
            const x0 = cx + Math.cos(a) * (curR * 0.74);
            const y0 = cy + Math.sin(a) * (curR * 0.74);
            const x1 = cx + Math.cos(a) * (curR * 1.28);
            const y1 = cy + Math.sin(a) * (curR * 1.28);
            g.lineStyle(3.4 * fade + 0.9, emberAmberStroke, fade * 0.96);
            g.lineBetween(x0, y0, x1, y1);
            if (!isLowQ) {
              g.lineStyle(1.6 * fade + 0.4, cb.highlightColor, fade * 0.95);
              g.lineBetween(x0, y0, x1, y1);
            }
          }

          // 3. Tier 2+ inner golden ember halo
          if (tier >= 2) {
            const innerR = curR * 0.6;
            g.lineStyle(3.2 * fade + 0.8, emberAmberStroke, fade * 0.92);
            this.strokeRingFast(g, cx, cy, innerR);
            if (!isLowQ) {
              g.lineStyle(1.8 * fade + 0.5, cb.highlightColor, fade * 0.92);
              this.strokeRingFast(g, cx, cy, innerR * 0.88);
            }
          }
          break;
        }

        case 'fusion': {
          // 1. Twin-element saturated strokes + 12 alternating interlocking twin-lotus petals (双色并蒂莲瓣)
          const isLowQ = this.graphicsQuality === 'low';
          const deepen = (c: number): number =>
            c === PALETTE.lanternWarm
              ? 0xd96b1f
              : c === ELEMENT_COLORS.frost
                ? 0x1d708a
                : c === ELEMENT_COLORS.thunder
                  ? 0xc97f0a
                  : c === ELEMENT_COLORS.shadow
                    ? 0x5c2b99
                    : c;
          const colA = deepen(cb.primaryColor);
          const colB = deepen(cb.secondaryColor);
          const rot = cb.seedAngle * 0.4 + t * 0.5;
          const petals = 12;

          g.fillStyle(colA, fade * 0.11);
          this.fillDiscFast(g, cx, cy, curR * 0.98);
          g.fillStyle(colB, fade * 0.11);
          this.fillDiscFast(g, cx, cy, curR * 0.74);

          const halfStep = Math.PI / petals;
          for (let k = 0; k < petals; k++) {
            const aCenter = rot + (k / petals) * Math.PI * 2;
            const color = k % 2 === 0 ? colA : colB;
            const xL = cx + Math.cos(aCenter - halfStep * 0.84) * (curR * 0.74);
            const yL = cy + Math.sin(aCenter - halfStep * 0.84) * (curR * 0.74);
            const xTip = cx + Math.cos(aCenter) * (curR * 1.16);
            const yTip = cy + Math.sin(aCenter) * (curR * 1.16);
            const xR = cx + Math.cos(aCenter + halfStep * 0.84) * (curR * 0.74);
            const yR = cy + Math.sin(aCenter + halfStep * 0.84) * (curR * 0.74);
            // Soft colored petal wash
            g.fillStyle(color, fade * 0.22);
            g.fillTriangle(xL, yL, xTip, yTip, xR, yR);
            // Crisp dark-ink + vivid twin-element petal border
            if (!isLowQ) {
              g.lineStyle(6.4 * fade + 1.4, PALETTE.inkBlack, fade * 0.72);
              g.lineBetween(xL, yL, xTip, yTip);
              g.lineBetween(xTip, yTip, xR, yR);
            }
            g.lineStyle(4.4 * fade + 1.2, color, fade * 0.99);
            g.lineBetween(xL, yL, xTip, yTip);
            g.lineBetween(xTip, yTip, xR, yR);
            g.fillStyle(cb.highlightColor, fade * 0.98);
            this.fillDiamondFast(g, xTip, yTip, 3.6 * fade + 1.0);
          }

          // 2. Twin opposing Taiji yin-yang harmonic swirl arcs (双素太极流转双弧) + jewel beads
          const taijiR = curR * 0.72;
          const arcSpan = 2.65;
          if (!isLowQ) {
            g.lineStyle(8.4 * fade + 2.0, PALETTE.inkBlack, fade * 0.78);
            this.drawArcFast(g, cx, cy, taijiR, rot, rot + arcSpan, 10);
          }
          g.lineStyle(6.0 * fade + 1.6, colA, fade * 0.99);
          this.drawArcFast(g, cx, cy, taijiR, rot, rot + arcSpan, 10);

          if (!isLowQ) {
            g.lineStyle(8.4 * fade + 2.0, PALETTE.inkBlack, fade * 0.78);
            this.drawArcFast(g, cx, cy, taijiR, rot + Math.PI, rot + Math.PI + arcSpan, 10);
          }
          g.lineStyle(6.0 * fade + 1.6, colB, fade * 0.99);
          this.drawArcFast(g, cx, cy, taijiR, rot + Math.PI, rot + Math.PI + arcSpan, 10);

          const head1X = cx + Math.cos(rot + arcSpan) * taijiR;
          const head1Y = cy + Math.sin(rot + arcSpan) * taijiR;
          const head2X = cx + Math.cos(rot + Math.PI + arcSpan) * taijiR;
          const head2Y = cy + Math.sin(rot + Math.PI + arcSpan) * taijiR;
          g.fillStyle(colA, fade * 0.98);
          this.fillDiscFast(g, head1X, head1Y, 6.2 * fade + 1.8, CIRCLE_LUT_8);
          g.fillStyle(cb.highlightColor, fade * 0.98);
          this.fillDiamondFast(g, head1X, head1Y, 3.4 * fade + 1.0);
          g.fillStyle(colB, fade * 0.98);
          this.fillDiscFast(g, head2X, head2Y, 6.2 * fade + 1.8, CIRCLE_LUT_8);
          g.fillStyle(cb.highlightColor, fade * 0.98);
          this.fillDiamondFast(g, head2X, head2Y, 3.4 * fade + 1.0);
          if (!isLowQ) {
            g.lineStyle(2.0 * fade + 0.5, PALETTE.inkBlack, fade * 0.9);
            this.strokeRingFast(g, head1X, head1Y, 6.5 * fade + 1.9, CIRCLE_LUT_8);
            this.strokeRingFast(g, head2X, head2Y, 6.5 * fade + 1.9, CIRCLE_LUT_8);
          }

          // 3. Outer crisp ink + luminous harmonic ring
          g.lineStyle(2.6 * fade + 0.7, PALETTE.inkBlack, fade * 0.72);
          this.strokeRingFast(g, cx, cy, curR * 0.98);
          break;
        }
      }

      // High-tier / strong-synergy resonance flourish (high & medium quality only; skipped on low for 59.5fps)
      if (this.graphicsQuality !== 'low') {
        const synergy = cb.synergyLevel;
        if (tier >= 3) {
          const resR = curR * 1.24;
          g.lineStyle(2.4 * fade + 0.6, PALETTE.lanternWarm, fade * 0.76);
          this.strokeRingFast(g, cx, cy, resR);
          g.lineStyle(1.3 * fade + 0.4, cb.highlightColor, fade * 0.86);
          this.strokeRingFast(g, cx, cy, resR * 0.97);
        }
        if (tier >= 4 || (synergy >= 2 && tier >= 2)) {
          const starR = curR * 1.18;
          const starRot = cb.seedAngle * 0.5 + t * 0.65;
          const outerDia = 5.4 * fade + 1.4;
          const innerDia = 2.8 * fade + 0.7;
          for (let k = 0; k < 4; k++) {
            const a = starRot + k * (Math.PI * 0.5);
            const sx = cx + Math.cos(a) * starR;
            const sy = cy + Math.sin(a) * starR;
            g.fillStyle(PALETTE.lanternWarm, fade * 0.92);
            this.fillDiamondFast(g, sx, sy, outerDia);
            g.fillStyle(cb.highlightColor, fade * 0.98);
            this.fillDiamondFast(g, sx, sy, innerDia);
          }
        }
      }

      // 5-Sect Endgame Keystone Climax Crown (zero earcut, strict §7 compliance, low-spec guarded)
      if (cb.keystone !== null) {
        this.drawCastKeystoneCrown(g, cb, cx, cy, curR, t, fade);
      }
    }
  }

  /**
   * Unmistakable endgame geometric crowns for the four 5/5 Sect Keystones:
   * - `ember_detonate` (5 烬 · 劫焰焚莲印): twin offset 12-point golden lotus rings + radial needles + 8 outer flame diamonds + twin warm-gold rings (strict §7: ZERO 0xc8412d outer stroke)
   * - `frost_shatter` (5 霜 · 永冬玄冰碎界阵): outer glacial hexagon + 30° offset hexagram + 6 outward-flying diamond shards + ice crack rays
   * - `thunder_bounce` (5 雷 · 天鼓折返雷网): {8/3} octagram ricochet lightning web + 8 vertex lightning diamonds + outer corona ring
   * - `shadow_overcrit` (5 影 · 无相破灭十字裂斩): giant 45°/135° & 0°/90° twin-triangle cross blade slashes + dark-gold rings + 4 prism stars
   * Strictly zero `fillCircle`/`fillPath`/`earcut` & zero per-frame allocations; low quality renders only the single core motif.
   */
  private drawCastKeystoneCrown(
    g: Phaser.GameObjects.Graphics,
    cb: Readonly<CastArchetypeBurst>,
    cx: number,
    cy: number,
    curR: number,
    t: number,
    fade: number,
  ): void {
    const isLow = this.graphicsQuality === 'low';

    switch (cb.keystone) {
      case 'ember_detonate': {
        const emberAmber = 0xd96b1f;
        const ivoryGold = 0xfff3d6;
        const rot = cb.seedAngle * 0.4 + t * 0.36;
        const pts = 12;
        const verts = pts * 2;

        // Core 12-point blazing lotus wheel (rendered on all quality tiers; strict §7: warm gold + amber, zero danger red)
        g.lineStyle((isLow ? 3.2 : 4.2) * fade + 1.0, emberAmber, fade * 0.94);
        g.beginPath();
        for (let k = 0; k <= verts; k++) {
          const idx = k % verts;
          const a = rot + (idx / verts) * Math.PI * 2;
          const rad = idx % 2 === 0 ? curR * 1.3 : curR * 1.0;
          const px = cx + Math.cos(a) * rad;
          const py = cy + Math.sin(a) * rad;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.strokePath();

        if (!isLow) {
          // Offset second 12-point warm lantern-gold lotus ring
          const offsetRot = rot + Math.PI / pts;
          g.lineStyle(2.6 * fade + 0.7, PALETTE.lanternWarm, fade * 0.96);
          g.beginPath();
          for (let k = 0; k <= verts; k++) {
            const idx = k % verts;
            const a = offsetRot + (idx / verts) * Math.PI * 2;
            const rad = idx % 2 === 0 ? curR * 1.22 : curR * 0.94;
            const px = cx + Math.cos(a) * rad;
            const py = cy + Math.sin(a) * rad;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();

          // 8 radial blazing ivory-gold needles + 8 orbiting flame diamonds
          const diaOuter = 5.2 * fade + 1.3;
          const diaInner = 2.6 * fade + 0.6;
          for (let k = 0; k < 8; k++) {
            const a = rot + (k / 8) * Math.PI * 2;
            const cosA = Math.cos(a);
            const sinA = Math.sin(a);
            g.lineStyle(2.2 * fade + 0.5, ivoryGold, fade * 0.94);
            g.lineBetween(
              cx + cosA * (curR * 0.88),
              cy + sinA * (curR * 0.88),
              cx + cosA * (curR * 1.4),
              cy + sinA * (curR * 1.4),
            );
            const da = a + Math.PI / 8 + t * 0.35;
            const dx = cx + Math.cos(da) * (curR * 1.34);
            const dy = cy + Math.sin(da) * (curR * 1.34);
            g.fillStyle(PALETTE.lanternWarm, fade * 0.94);
            this.fillDiamondFast(g, dx, dy, diaOuter);
            g.fillStyle(ivoryGold, fade * 0.98);
            this.fillDiamondFast(g, dx, dy, diaInner);
          }

          // Twin concentric warm-gold wave rings
          g.lineStyle(2.2 * fade + 0.6, PALETTE.lanternWarm, fade * 0.84);
          this.strokeRingFast(g, cx, cy, curR * 1.28);
          g.lineStyle(1.6 * fade + 0.4, ivoryGold, fade * 0.82);
          this.strokeRingFast(g, cx, cy, curR * 1.04);
        }
        break;
      }

      case 'frost_shatter': {
        const frostDeep = 0x1d708a;
        const iceWhite = 0xe8fbff;
        const rot = cb.seedAngle * 0.3 + t * 0.28;
        const outerR = curR * 1.32;

        // Core expanding outer glacial hexagon (all quality tiers)
        g.lineStyle((isLow ? 3.2 : 4.4) * fade + 1.0, frostDeep, fade * 0.95);
        g.beginPath();
        for (let k = 0; k <= 6; k++) {
          const a = rot + ((k % 6) / 6) * Math.PI * 2;
          const px = cx + Math.cos(a) * outerR;
          const py = cy + Math.sin(a) * outerR;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.strokePath();

        if (!isLow) {
          // 30°-offset inscribed hexagram crystal array (two interlocking triangles)
          const hexStarR = curR * 1.18;
          g.lineStyle(2.6 * fade + 0.7, ELEMENT_COLORS.frost, fade * 0.92);
          for (let tri = 0; tri < 2; tri++) {
            const triRot = rot + Math.PI / 6 + (tri * Math.PI) / 3;
            g.beginPath();
            for (let k = 0; k <= 3; k++) {
              const a = triRot + ((k % 3) / 3) * Math.PI * 2;
              const px = cx + Math.cos(a) * hexStarR;
              const py = cy + Math.sin(a) * hexStarR;
              if (k === 0) g.moveTo(px, py);
              else g.lineTo(px, py);
            }
            g.closePath();
            g.strokePath();
          }

          // 6 outward-flying diamond ice shards (0.95x -> 1.48x) + crisp crack rays
          const shardFrac = 0.95 + t * 0.53;
          const shardOuter = 6.2 * fade + 1.5;
          const shardInner = 3.1 * fade + 0.7;
          for (let k = 0; k < 6; k++) {
            const a = rot + (k / 6) * Math.PI * 2;
            const cosA = Math.cos(a);
            const sinA = Math.sin(a);
            const sx = cx + cosA * (curR * shardFrac);
            const sy = cy + sinA * (curR * shardFrac);
            g.lineStyle(1.8 * fade + 0.4, iceWhite, fade * 0.9);
            g.lineBetween(
              cx + cosA * (curR * 0.92),
              cy + sinA * (curR * 0.92),
              sx,
              sy,
            );
            g.fillStyle(frostDeep, fade * 0.96);
            this.fillDiamondFast(g, sx, sy, shardOuter);
            g.fillStyle(iceWhite, fade * 0.98);
            this.fillDiamondFast(g, sx, sy, shardInner);
          }
        }
        break;
      }

      case 'thunder_bounce': {
        const arcWhite = 0xfffbe0;
        const rot = cb.seedAngle * 0.5 + t * 0.42;
        const webR = curR * 1.24;

        // {8/3} ricochet octagram lightning web (8 vertices connected in +3 mod 8 bounce steps!)
        if (!isLow) {
          g.lineStyle(5.2 * fade + 1.2, PALETTE.inkBlack, fade * 0.72);
          g.beginPath();
          for (let step = 0; step <= 8; step++) {
            const vIdx = (step * 3) % 8;
            const a = rot + (vIdx / 8) * Math.PI * 2;
            const px = cx + Math.cos(a) * webR;
            const py = cy + Math.sin(a) * webR;
            if (step === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();
        }

        // Core amber-gold ricochet web (all quality tiers)
        g.lineStyle(
          (isLow ? 2.8 : 3.2) * fade + 0.9,
          ELEMENT_COLORS.thunder,
          fade * 0.98,
        );
        g.beginPath();
        for (let step = 0; step <= 8; step++) {
          const vIdx = (step * 3) % 8;
          const a = rot + (vIdx / 8) * Math.PI * 2;
          const px = cx + Math.cos(a) * webR;
          const py = cy + Math.sin(a) * webR;
          if (step === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.strokePath();

        if (!isLow) {
          g.lineStyle(1.4 * fade + 0.4, arcWhite, fade * 0.96);
          g.beginPath();
          for (let step = 0; step <= 8; step++) {
            const vIdx = (step * 3) % 8;
            const a = rot + (vIdx / 8) * Math.PI * 2;
            const px = cx + Math.cos(a) * webR;
            const py = cy + Math.sin(a) * webR;
            if (step === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          g.strokePath();

          // 8 vertex lightning diamonds + outer corona ring
          const diaOuter = 5.4 * fade + 1.3;
          const diaInner = 2.6 * fade + 0.6;
          for (let k = 0; k < 8; k++) {
            const a = rot + (k / 8) * Math.PI * 2;
            const vx = cx + Math.cos(a) * webR;
            const vy = cy + Math.sin(a) * webR;
            g.fillStyle(ELEMENT_COLORS.thunder, fade * 0.96);
            this.fillDiamondFast(g, vx, vy, diaOuter);
            g.fillStyle(arcWhite, fade * 0.98);
            this.fillDiamondFast(g, vx, vy, diaInner);
          }
          g.lineStyle(1.8 * fade + 0.5, ELEMENT_COLORS.thunder, fade * 0.78);
          this.strokeRingFast(g, cx, cy, curR * 1.34);
        }
        break;
      }

      case 'shadow_overcrit': {
        const shadowDeep = 0x5c2b99;
        const lilacGlow = 0xe9d8ff;
        const rot = Math.PI * 0.25 + cb.seedAngle * 0.2 + t * 0.14;
        const bladeInner = curR * 0.24;
        const bladeMid = curR * 0.78;
        const bladeOuter = curR * 1.46;
        const halfW = (isLow ? 7.5 : 10.5) * fade + 2.2;

        // Primary 45°/135° colossal cross blade slashes via paired fillTriangles (zero earcut, all quality tiers)
        for (let k = 0; k < 4; k++) {
          const a = rot + k * (Math.PI * 0.5);
          const cosA = Math.cos(a);
          const sinA = Math.sin(a);
          const perpX = -sinA;
          const perpY = cosA;
          const ix = cx + cosA * bladeInner;
          const iy = cy + sinA * bladeInner;
          const ox = cx + cosA * bladeOuter;
          const oy = cy + sinA * bladeOuter;
          const lx = cx + cosA * bladeMid + perpX * halfW;
          const ly = cy + sinA * bladeMid + perpY * halfW;
          const rx = cx + cosA * bladeMid - perpX * halfW;
          const ry = cy + sinA * bladeMid - perpY * halfW;

          g.fillStyle(shadowDeep, fade * 0.82);
          g.fillTriangle(ix, iy, lx, ly, ox, oy);
          g.fillTriangle(ix, iy, ox, oy, rx, ry);

          // Razor golden core line along primary cross slash
          g.lineStyle(2.0 * fade + 0.5, PALETTE.lanternWarm, fade * 0.95);
          g.lineBetween(ix, iy, ox, oy);
        }

        if (!isLow) {
          // Secondary 0°/90° incandescent gold-core cross blades + lilac highlights
          const secHalfW = 6.2 * fade + 1.4;
          const secOuter = curR * 1.28;
          const secMid = curR * 0.68;
          for (let k = 0; k < 4; k++) {
            const a = rot + Math.PI * 0.25 + k * (Math.PI * 0.5);
            const cosA = Math.cos(a);
            const sinA = Math.sin(a);
            const perpX = -sinA;
            const perpY = cosA;
            const ix = cx + cosA * (curR * 0.3);
            const iy = cy + sinA * (curR * 0.3);
            const ox = cx + cosA * secOuter;
            const oy = cy + sinA * secOuter;
            const lx = cx + cosA * secMid + perpX * secHalfW;
            const ly = cy + sinA * secMid + perpY * secHalfW;
            const rx = cx + cosA * secMid - perpX * secHalfW;
            const ry = cy + sinA * secMid - perpY * secHalfW;

            g.fillStyle(PALETTE.lanternWarm, fade * 0.72);
            g.fillTriangle(ix, iy, lx, ly, ox, oy);
            g.fillTriangle(ix, iy, ox, oy, rx, ry);
            g.lineStyle(1.4 * fade + 0.3, lilacGlow, fade * 0.92);
            g.lineBetween(ix, iy, ox, oy);
          }

          // Outer twin dark-gold fissure rings + 4 prism stars
          g.lineStyle(2.6 * fade + 0.6, shadowDeep, fade * 0.88);
          this.strokeRingFast(g, cx, cy, curR * 1.26);
          g.lineStyle(1.8 * fade + 0.4, PALETTE.lanternWarm, fade * 0.84);
          this.strokeRingFast(g, cx, cy, curR * 1.16);

          const starR = curR * 1.3;
          const diaOuter = 5.8 * fade + 1.4;
          const diaInner = 2.9 * fade + 0.7;
          for (let k = 0; k < 4; k++) {
            const a = rot + k * (Math.PI * 0.5);
            const sx = cx + Math.cos(a) * starR;
            const sy = cy + Math.sin(a) * starR;
            g.fillStyle(PALETTE.lanternWarm, fade * 0.96);
            this.fillDiamondFast(g, sx, sy, diaOuter);
            g.fillStyle(lilacGlow, fade * 0.98);
            this.fillDiamondFast(g, sx, sy, diaInner);
          }
        }
        break;
      }

      default:
        break;
    }
  }

  private drawImpactSparks(g: Phaser.GameObjects.Graphics): void {
    const cam = this.scene.cameras?.main;
    const hasCamCull =
      cam !== undefined &&
      Number.isFinite(cam.width) &&
      Number.isFinite(cam.height) &&
      Number.isFinite(cam.scrollX) &&
      Number.isFinite(cam.scrollY) &&
      cam.width > 0 &&
      cam.height > 0;
    const zoom =
      hasCamCull && Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
    const invZoom = 1 / zoom;
    const viewMinX = hasCamCull
      ? cam.scrollX + cam.width * 0.5 * (1 - invZoom) - 64
      : -Infinity;
    const viewMaxX = hasCamCull ? viewMinX + cam.width * invZoom + 128 : Infinity;
    const viewMinY = hasCamCull
      ? cam.scrollY + cam.height * 0.5 * (1 - invZoom) - 64
      : -Infinity;
    const viewMaxY = hasCamCull ? viewMinY + cam.height * invZoom + 128 : Infinity;

    const isLow = this.graphicsQuality === 'low';
    const maxSparks =
      this.graphicsQuality === 'high'
        ? this.lastSwarmEnemyCount >= 60
          ? 16
          : 20
        : this.graphicsQuality === 'medium'
          ? 12
          : 6;
    const halfBudget = maxSparks >> 1;
    let drawn = 0;

    // 2-pass priority loop (zero alloc): heavy / crit / kill / heal sparks draw before regular hit sparks
    for (let pass = 0; pass < 2 && drawn < maxSparks; pass++) {
      const wantPriority = pass === 0;
      for (let i = 0; i < this.impactSparks.length && drawn < maxSparks; i++) {
        const sp = this.impactSparks[i];
        if (!sp.active) continue;
        const isPriority =
          sp.isHeavy ||
          sp.kind === 'crit' ||
          sp.kind === 'kill' ||
          sp.kind === 'heal';
        if (isPriority !== wantPriority) continue;

        if (
          hasCamCull &&
          (sp.x < viewMinX ||
            sp.x > viewMaxX ||
            sp.y < viewMinY ||
            sp.y > viewMaxY)
        ) {
          continue;
        }

        const t = clamp(1 - sp.life / sp.maxLife, 0, 1);
        const ease = 1 - (1 - t) * (1 - t);
        const fade = Math.pow(1 - t, 1.3);
        if (fade <= 0.02) continue;

        const r = sp.startRadius + (sp.endRadius - sp.startRadius) * ease;
        const cos = Math.cos(sp.angle);
        const sin = Math.sin(sp.angle);
        const perpX = -sin;
        const perpY = cos;
        const drawHitOuterRing = !isLow && drawn < halfBudget;
        drawn += 1;

        switch (sp.kind) {
          case 'hit': {
            // Crisp ink-brush impact slash cross + optional dry-brush hit ring (8-gon fast ring)
            const slashLen = r * 0.95;
            const crossLen = r * 0.48;
            g.lineStyle(2.6 * fade + 0.7, PALETTE.inkBlack, fade * 0.88);
            g.lineBetween(
              sp.x - cos * slashLen * 0.45,
              sp.y - sin * slashLen * 0.45,
              sp.x + cos * slashLen,
              sp.y + sin * slashLen,
            );
            g.lineStyle(1.6 * fade + 0.5, PALETTE.ricePaper, fade * 0.82);
            g.lineBetween(
              sp.x - perpX * crossLen,
              sp.y - perpY * crossLen,
              sp.x + perpX * crossLen,
              sp.y + perpY * crossLen,
            );
            if (drawHitOuterRing) {
              g.lineStyle(1.4 * fade + 0.4, PALETTE.inkBlack, fade * 0.42);
              this.strokeRingFast(g, sp.x, sp.y, r * 0.72, CIRCLE_LUT_8);
            }
            break;
          }

          case 'spell': {
            const isEmber = sp.color === ELEMENT_COLORS.ember;
            const ringColor = isEmber ? PALETTE.lanternWarm : sp.color;
            const slashLen = r * 0.92;
            g.fillStyle(sp.color, fade * 0.34);
            this.fillDiamondFast(g, sp.x, sp.y, r * 0.42);
            g.lineStyle(2.8 * fade + 0.8, PALETTE.inkBlack, fade * 0.72);
            g.lineBetween(
              sp.x - cos * slashLen * 0.4,
              sp.y - sin * slashLen * 0.4,
              sp.x + cos * slashLen,
              sp.y + sin * slashLen,
            );
            if (!isLow && drawn <= halfBudget + 4) {
              g.lineStyle(2.0 * fade + 0.6, ringColor, fade * 0.88);
              this.strokeRingFast(g, sp.x, sp.y, r * 0.82, CIRCLE_LUT_8);
            }
            break;
          }

          case 'crit': {
            // Incandescent rice-paper & lantern-gold 4-point calligraphic crit star + bold ink outer ring
            const starLen = r * 1.08;
            const sideLen = r * 0.64;
            g.fillStyle(0xfff3d6, fade * 0.82);
            this.fillDiamondFast(g, sp.x, sp.y, Math.max(4, r * 0.28 * (1 - t * 0.4)));
            g.lineStyle(3.8 * fade + 1.0, PALETTE.lanternWarm, fade * 0.96);
            g.lineBetween(
              sp.x - cos * starLen,
              sp.y - sin * starLen,
              sp.x + cos * starLen,
              sp.y + sin * starLen,
            );
            g.lineBetween(
              sp.x - perpX * sideLen,
              sp.y - perpY * sideLen,
              sp.x + perpX * sideLen,
              sp.y + perpY * sideLen,
            );
            if (!isLow) {
              g.lineStyle(1.6 * fade + 0.5, 0xfff8e6, fade * 0.92);
              g.lineBetween(
                sp.x - cos * starLen * 0.75,
                sp.y - sin * starLen * 0.75,
                sp.x + cos * starLen * 0.75,
                sp.y + sin * starLen * 0.75,
              );
            }
            g.lineStyle(2.4 * fade + 0.7, PALETTE.inkBlack, fade * 0.78);
            this.strokeRingFast(g, sp.x, sp.y, r * 0.92, CIRCLE_LUT_8);
            break;
          }

          case 'kill': {
            // Punchy ink-dispersion ring + radial brush-whip streaks (2 opposite streaks under low/heavy load)
            const ringColor = sp.isHeavy ? PALETTE.lanternWarm : PALETTE.inkBlack;
            g.lineStyle(
              (sp.isHeavy ? 4.0 : 2.6) * fade + 0.8,
              PALETTE.inkBlack,
              fade * 0.86,
            );
            this.strokeRingFast(
              g,
              sp.x,
              sp.y,
              r,
              CIRCLE_LUT_8,
            );
            if (sp.isHeavy && !isLow) {
              g.lineStyle(2.4 * fade + 0.6, ringColor, fade * 0.92);
              this.strokeRingFast(g, sp.x, sp.y, r * 0.76, CIRCLE_LUT_8);
            }
            g.lineStyle(2.0 * fade + 0.5, ringColor, fade * 0.78);
            const streakCount = sp.isHeavy || (!isLow && drawn <= halfBudget) ? 4 : 2;
            for (let k = 0; k < streakCount; k++) {
              const a = sp.angle + (k / streakCount) * Math.PI * 2 + 0.35;
              const ca = Math.cos(a);
              const sa = Math.sin(a);
              g.lineBetween(
                sp.x + ca * (r * 0.52),
                sp.y + sa * (r * 0.52),
                sp.x + ca * (r * 1.18),
                sp.y + sa * (r * 1.18),
              );
            }
            break;
          }

          case 'heal': {
            // Calm pine-jade expanding vitality ring around the player
            g.lineStyle(2.8 * fade + 0.8, PLAYER_HEAL_COLOR, fade * 0.9);
            this.strokeRingFast(g, sp.x, sp.y, r, CIRCLE_LUT_8);
            if (!isLow) {
              g.lineStyle(1.4 * fade + 0.4, 0xd9f3e8, fade * 0.72);
              this.strokeRingFast(g, sp.x, sp.y, r * 0.78, CIRCLE_LUT_8);
            }
            break;
          }
        }
      }
    }
  }

  /**
   * Shared zero-earcut dashed spirit tether connecting the player to a cast-ignition beacon
   * (Night 1 Guiding Lantern, N5 Ink Wellspring, N8 Breaker Lantern) when within Path B range.
   * Strictly uses `lineStyle` + `lineBetween` (zero `fillTriangle`, `fillPath`, `arc`, or `*Circle`).
   */
  private drawCastIgnitionTether(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
    targetX: number,
    targetY: number,
    playerDist: number,
    visAlpha: number,
    dashColor: number,
    sparkColor: number,
  ): void {
    if (!Number.isFinite(playerDist) || !Number.isFinite(player.radius)) return;
    const minGap = Math.max(0, player.radius) + 14;
    if (playerDist <= minGap) return;

    const playerRadius = Math.max(0, player.radius);
    const invDist = 1 / playerDist;
    const dirX = (targetX - player.x) * invDist;
    const dirY = (targetY - player.y) * invDist;
    const startX = player.x + dirX * playerRadius;
    const startY = player.y + dirY * playerRadius;
    const endX = targetX - dirX * 12;
    const endY = targetY - dirY * 12;
    const spanX = endX - startX;
    const spanY = endY - startY;
    const isLow = this.graphicsQuality === 'low';
    const dashCount = isLow ? 3 : 5;
    const dashLen = 1 / (dashCount + (dashCount - 1) * 0.6);
    const dashStride = dashLen * 1.6;
    g.lineStyle(isLow ? 1.8 : 2.2, dashColor, (isLow ? 0.68 : 0.84) * visAlpha);
    for (let k = 0; k < dashCount; k++) {
      const t0 = k * dashStride;
      const t1 = Math.min(1, t0 + dashLen);
      g.lineBetween(
        startX + spanX * t0,
        startY + spanY * t0,
        startX + spanX * t1,
        startY + spanY * t1,
      );
    }
    if (!isLow) {
      const motionReduced = this.isMotionReduced();
      const pulse = 0.5 + 0.5 * Math.sin(this.renderTime * 4.5);
      const perpX = -dirY * 3.5;
      const perpY = dirX * 3.5;
      const sparkAlpha = (motionReduced ? 0.92 : 0.84 + pulse * 0.14) * visAlpha;
      g.lineStyle(1.8, sparkColor, sparkAlpha);
      for (let s = 0; s < 2; s++) {
        const rawU = (this.renderTime * 0.9 + s * 0.5) % 1;
        const u = motionReduced
          ? s === 0
            ? 0.38
            : 0.62
          : rawU < 0
            ? rawU + 1
            : rawU;
        const sx = startX + spanX * u;
        const sy = startY + spanY * u;
        g.lineBetween(sx - perpX, sy - perpY, sx + perpX, sy + perpY);
      }
    }
  }

  private drawNight1GuidingLantern(
    g: Phaser.GameObjects.Graphics,
    lantern: Night1LanternState,
    player?: Readonly<PlayerState>,
  ): void {
    const { x, y, radius, timeRemaining, maxDuration, chargeSec, chargeRequired, playerInside } =
      lantern;
    const pulse = 0.5 + 0.5 * Math.sin(this.renderTime * 4.5);
    const timeFrac = maxDuration > 0 ? clamp(timeRemaining / maxDuration, 0, 1) : 0;
    const chargeFrac = chargeRequired > 0 ? clamp(chargeSec / chargeRequired, 0, 1) : 0;
    const fadeIn = clamp((maxDuration - timeRemaining) / 0.35, 0, 1);
    const fadeOut = clamp(timeRemaining / 0.9, 0, 1);
    const visAlpha = Math.min(fadeIn, fadeOut);
    const rot = this.renderTime * 0.55;

    const playerDist = player ? Math.hypot(x - player.x, y - player.y) : Infinity;
    const inCastRange = !playerInside && playerDist <= NIGHT1_LANTERN_CAST_RANGE_PX;

    // 1. Soft warm candle-gold inner fill (brighter while charging inside or within cast-ignition perimeter; zero earcut)
    g.fillStyle(
      PALETTE.lanternWarm,
      (playerInside ? 0.22 : inCastRange ? 0.15 + pulse * 0.04 : 0.11 + pulse * 0.04) * visAlpha,
    );
    this.fillDiscFast(g, x, y, radius, CIRCLE_LUT_20);
    g.fillStyle(PALETTE.lanternWarm, (0.16 + pulse * 0.08) * visAlpha);
    this.fillDiscFast(g, x, y, 28 + pulse * 5, CIRCLE_LUT_12);

    // 1b. Dashed outer cast-ignition perimeter (185px Path B range; chord lineBetween avoids 24 arc paths/frame)
    const castDashCount = 24;
    const castArcStep = (Math.PI * 2) / castDashCount;
    const castDashAlpha = (inCastRange ? 0.62 + pulse * 0.18 : 0.3) * visAlpha;
    g.lineStyle(inCastRange ? 2.2 : 1.4, inCastRange ? PALETTE.lanternWarm : 0x8c6324, castDashAlpha);
    for (let k = 0; k < castDashCount; k++) {
      const a0 = rot * 0.4 + k * castArcStep;
      const a1 = a0 + castArcStep * 0.48;
      g.lineBetween(
        x + Math.cos(a0) * NIGHT1_LANTERN_CAST_RANGE_PX,
        y + Math.sin(a0) * NIGHT1_LANTERN_CAST_RANGE_PX,
        x + Math.cos(a1) * NIGHT1_LANTERN_CAST_RANGE_PX,
        y + Math.sin(a1) * NIGHT1_LANTERN_CAST_RANGE_PX,
      );
    }

    // 1c. Warm antique-gold dashed spirit tether when player is in Path B cast-ignition range (lineBetween only, zero earcut)
    if (inCastRange && player) {
      this.drawCastIgnitionTether(
        g,
        player,
        x,
        y,
        playerDist,
        visAlpha,
        0xc98a22,
        PALETTE.lanternWarm,
      );
    }

    // 2. Crisp dark-ink calligraphy base circle + warm lantern-gold rim (high contrast on xuan-paper; zero earcut)
    g.lineStyle(3.0, PALETTE.inkBlack, 0.55 * visAlpha);
    this.strokeRingFast(g, x, y, radius + 2, CIRCLE_LUT_24);
    g.lineStyle(playerInside ? 3.2 : 2.2, PALETTE.lanternWarm, (playerInside ? 0.96 : 0.8) * visAlpha);
    this.strokeRingFast(g, x, y, radius, CIRCLE_LUT_24);

    // 3. Eight subtle rotating calligraphy tick marks around the perimeter
    g.lineStyle(1.8, PALETTE.inkBlack, 0.5 * visAlpha);
    for (let k = 0; k < 8; k++) {
      const a = rot + (k / 8) * Math.PI * 2;
      g.lineBetween(
        x + Math.cos(a) * (radius - 7),
        y + Math.sin(a) * (radius - 7),
        x + Math.cos(a) * (radius + 5),
        y + Math.sin(a) * (radius + 5),
      );
    }

    // 4. Outer remaining-time arc (subtle warm ink, fast segmented arc)
    if (timeFrac > 0.01) {
      g.lineStyle(2.0, 0x8c6324, 0.6 * visAlpha);
      this.drawArcFast(g, x, y, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * timeFrac, 16);
    }

    // 5. Bold golden charge-fill arc when charging inside (fast segmented arc)
    if (chargeFrac > 0.01) {
      g.lineStyle(5.0, PALETTE.lanternWarm, 0.96 * visAlpha);
      this.drawArcFast(g, x, y, radius - 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * chargeFrac, 14);
    }

    // 6. Floating paper-lantern centerpiece silhouette (gently bobbing, zero earcut)
    const bobY = y - 6 + Math.sin(this.renderTime * 3.8) * 3;
    // Top & bottom ink caps
    g.fillStyle(PALETTE.inkBlack, 0.92 * visAlpha);
    g.fillRect(x - 8, bobY - 15, 16, 4);
    g.fillRect(x - 7, bobY + 11, 14, 4);
    // Warm paper lantern body
    g.fillStyle(0xfdf3d8, 0.95 * visAlpha);
    this.fillEllipseFast(g, x, bobY, 24, 24, CIRCLE_LUT_12);
    g.lineStyle(2.0, PALETTE.inkBlack, 0.86 * visAlpha);
    this.strokeRingFast(g, x, bobY, 12, CIRCLE_LUT_12);
    // Glowing candle wick inside
    g.fillStyle(PALETTE.lanternWarm, (0.85 + pulse * 0.15) * visAlpha);
    this.fillDiscFast(g, x, bobY, 6 + pulse * 1.5, CIRCLE_LUT_8);
    // Short tassel
    g.lineStyle(1.8, 0xc7892b, 0.85 * visAlpha);
    g.lineBetween(x, bobY + 15, x, bobY + 23);

    // 7. Clear warm-gold directional pointer around player when lantern is outside easy view (> radius + 28px)
    if (player && playerDist > Math.max(radius + 28, 136)) {
      const dx = x - player.x;
      const dy = y - player.y;
      const ang = Math.atan2(dy, dx);
      const bob = Math.sin(this.renderTime * 6.0) * 3.5;
      const px = player.x + Math.cos(ang) * (54 + bob);
      const py = player.y + Math.sin(ang) * (54 + bob);
      const tipX = player.x + Math.cos(ang) * (71 + bob);
      const tipY = player.y + Math.sin(ang) * (71 + bob);
      const perpX = -Math.sin(ang) * 9;
      const perpY = Math.cos(ang) * 9;
      g.fillStyle(PALETTE.lanternWarm, (0.28 + pulse * 0.16) * visAlpha);
      this.fillDiscFast(g, (px + tipX) * 0.5, (py + tipY) * 0.5, 13);
      g.fillStyle(PALETTE.lanternWarm, 0.95 * visAlpha);
      g.fillTriangle(tipX, tipY, px + perpX, py + perpY, px - perpX, py - perpY);
      g.lineStyle(1.8, PALETTE.inkBlack, 0.88 * visAlpha);
      g.strokeTriangle(tipX, tipY, px + perpX, py + perpY, px - perpX, py - perpY);
    }
  }

  /**
   * Positions & updates the Night 1 Guiding Lantern world label AFTER updateCamera() so there is
   * zero 1-frame camera lag, quantized 20% charge steps (<= 5 GPU text uploads over 1.1s instead of 66),
   * dynamic clearance under active DOM onboarding slips/wick bars, and off-screen player pointer labeling.
   */
  private syncNight1LanternLabel(snapshot: CombatSnapshot): void {
    const lantern = snapshot.phase === 'combat' ? snapshot.night1Lantern : null;
    if (!lantern) {
      if (this.night1LanternLabel.visible) {
        this.night1LanternLabel.setVisible(false);
      }
      return;
    }

    const { x, y, radius, timeRemaining, maxDuration, chargeSec, chargeRequired, playerInside } =
      lantern;
    const chargeFrac = chargeRequired > 0 ? clamp(chargeSec / chargeRequired, 0, 1) : 0;
    const fadeIn = clamp((maxDuration - timeRemaining) / 0.35, 0, 1);
    const fadeOut = clamp(timeRemaining / 0.9, 0, 1);
    const visAlpha = Math.min(fadeIn, fadeOut);
    const playerDist = Math.hypot(x - snapshot.player.x, y - snapshot.player.y);
    const inCastRange = !playerInside && playerDist <= NIGHT1_LANTERN_CAST_RANGE_PX;

    const cam = this.scene.cameras?.main;
    const hasCamViewport =
      cam !== undefined &&
      Number.isFinite(cam.width) &&
      Number.isFinite(cam.height) &&
      Number.isFinite(cam.scrollX) &&
      Number.isFinite(cam.scrollY) &&
      cam.width > 0 &&
      cam.height > 0;
    const zoom =
      hasCamViewport && Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
    const invZoom = 1 / zoom;
    const viewW = hasCamViewport ? cam.width * invZoom : 0;
    const viewH = hasCamViewport ? cam.height * invZoom : 0;
    const viewLeft = hasCamViewport
      ? cam.scrollX + cam.width * 0.5 * (1 - invZoom)
      : 0;
    const viewTop = hasCamViewport
      ? cam.scrollY + cam.height * 0.5 * (1 - invZoom)
      : 0;
    const viewRight = viewLeft + viewW;
    const viewBottom = viewTop + viewH;
    let isOffScreen = false;
    if (hasCamViewport) {
      isOffScreen =
        y + radius < viewTop ||
        y - radius > viewBottom ||
        x + radius < viewLeft ||
        x - radius > viewRight;
    }

    let nextLabel: string;
    if (isOffScreen) {
      nextLabel = `引灯阵 · 顺箭头前往 (${Math.ceil(timeRemaining)}s)`;
    } else if (playerInside) {
      const chargePctStep = Math.min(100, Math.floor(chargeFrac * 5) * 20);
      nextLabel = `初夜引灯 · 充能中 ${chargePctStep}%`;
    } else if (inCastRange) {
      nextLabel = `初夜引灯 · 圈边出成牌瞬点 (${Math.ceil(timeRemaining)}s)`;
    } else {
      nextLabel = `初夜引灯 · 靠近入阵或圈边出成牌 (${Math.ceil(timeRemaining)}s)`;
    }
    if (nextLabel !== this.lastNight1LanternLabelStr) {
      this.night1LanternLabel.setText(nextLabel);
      this.lastNight1LanternLabelStr = nextLabel;
    }

    const measuredW =
      typeof this.night1LanternLabel.width === 'number' &&
      Number.isFinite(this.night1LanternLabel.width) &&
      this.night1LanternLabel.width > 0
        ? this.night1LanternLabel.width
        : 0;
    const measuredH =
      typeof this.night1LanternLabel.height === 'number' &&
      Number.isFinite(this.night1LanternLabel.height) &&
      this.night1LanternLabel.height > 0
        ? this.night1LanternLabel.height
        : 0;

    let labelX: number;
    let offScreenAng = 0;
    if (isOffScreen) {
      offScreenAng = Math.atan2(y - snapshot.player.y, x - snapshot.player.x);
      labelX = snapshot.player.x + Math.cos(offScreenAng) * 92;
    } else {
      labelX = x;
    }

    if (hasCamViewport) {
      const halfPadWorld = Math.max(152 * invZoom, measuredW * 0.5 + 14 * invZoom);
      const minX = viewLeft + halfPadWorld;
      const maxX = viewRight - halfPadWorld;
      if (minX <= maxX) {
        labelX = clamp(labelX, minX, maxX);
      } else {
        labelX = (viewLeft + viewRight) * 0.5;
      }
    }

    const hudBottomScreenY =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : this.wickBarHidden
          ? 14
          : snapshot.wicks.length > 0
            ? 134
            : 104;
    const labelWorldW = measuredW > 0 ? measuredW : 240;
    const labelHalfScreenW = Math.max(40, labelWorldW * 0.5 * zoom);
    const labelScreenX = hasCamViewport ? (labelX - viewLeft) * zoom : labelX;
    const nearCornerHud =
      hasCamViewport &&
      (labelScreenX - labelHalfScreenW < 276 ||
        labelScreenX + labelHalfScreenW > cam.width - 320);
    const centerTopSafeY = this.onboardingSlipVisible
      ? Math.max(this.wickBarHidden ? 68 : 174, hudBottomScreenY + (this.wickBarHidden ? 52 : 64))
      : Math.max(this.wickBarHidden ? 24 : 124, hudBottomScreenY + 14);
    const baseTopSafeScreenY = nearCornerHud
      ? Math.max(centerTopSafeY, 124)
      : centerTopSafeY;
    const bossBarTop = this.bossHudActive
      ? this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : snapshot.wicks.length > 0
          ? 134
          : 104
      : undefined;
    const topSafeScreenY = hasCamViewport
      ? this.getActiveTopBannerClearanceY(
          labelScreenX,
          labelHalfScreenW,
          cam.width,
          baseTopSafeScreenY,
          bossBarTop,
        )
      : baseTopSafeScreenY;
    const labelHeightWorld = Math.max(24 * invZoom, measuredH);
    const topSafeWorldY = hasCamViewport
      ? viewTop + topSafeScreenY * invZoom
      : topSafeScreenY;

    let labelY: number;
    let placeBelow: boolean;
    if (isOffScreen) {
      labelY = snapshot.player.y + Math.sin(offScreenAng) * 92;
      placeBelow = Math.sin(offScreenAng) >= 0;
    } else {
      const candidateAboveY = y - radius - 10;
      placeBelow = candidateAboveY - labelHeightWorld < topSafeWorldY;
      labelY = placeBelow ? y + radius + 12 : candidateAboveY;
    }

    if (hasCamViewport) {
      const bottomSafeScreenY = Math.max(
        topSafeScreenY + 26,
        cam.height - CAMERA_BOTTOM_MARGIN_PX,
      );
      const bottomSafeWorldY = viewTop + bottomSafeScreenY * invZoom;
      if (placeBelow) {
        const maxBelowY = Math.max(topSafeWorldY, bottomSafeWorldY - labelHeightWorld);
        labelY = clamp(labelY, topSafeWorldY, maxBelowY);
      } else {
        const minAboveY = topSafeWorldY + labelHeightWorld;
        labelY = clamp(labelY, minAboveY, Math.max(minAboveY, bottomSafeWorldY));
      }
    }

    this.night1LanternLabel
      .setOrigin(0.5, placeBelow ? 0 : 1)
      .setPosition(labelX, labelY)
      .setAlpha(visAlpha)
      .setVisible(true);
  }

  /**
   * Renders the mid/late milestone Ink Wellspring (聚墨阵眼) in pine-soot jade (#2F8F76) +
   * warm lantern-gold (#F2B35B) + xuan-paper ink (zero §7 danger vermilion).
   */
  private drawInkWellspring(
    g: Phaser.GameObjects.Graphics,
    wellspring: InkWellspringState,
    player?: Readonly<PlayerState>,
  ): void {
    const WELLSPRING_JADE = 0x2f8f76;
    const WELLSPRING_JADE_DEEP = 0x1e6654;
    const WELLSPRING_JADE_MIST = 0x72c8b0;

    const { x, y, radius, timeRemaining, maxDuration, chargeSec, chargeRequired, playerInside } =
      wellspring;
    const pulse = 0.5 + 0.5 * Math.sin(this.renderTime * 4.2);
    const timeFrac = maxDuration > 0 ? clamp(timeRemaining / maxDuration, 0, 1) : 0;
    const chargeFrac = chargeRequired > 0 ? clamp(chargeSec / chargeRequired, 0, 1) : 0;
    const fadeIn = clamp((maxDuration - timeRemaining) / 0.35, 0, 1);
    const fadeOut = clamp(timeRemaining / 0.9, 0, 1);
    const visAlpha = Math.min(fadeIn, fadeOut);
    const rot = this.renderTime * 0.5;

    const playerDist = player ? Math.hypot(x - player.x, y - player.y) : Infinity;
    const inCastRange = !playerInside && playerDist <= INK_WELLSPRING_CAST_RANGE_PX;

    // 1. Pine-jade liquid-ink spring fill + luminous central jade-gold pool (zero earcut)
    g.fillStyle(
      WELLSPRING_JADE,
      (playerInside ? 0.24 : inCastRange ? 0.16 + pulse * 0.04 : 0.12 + pulse * 0.04) * visAlpha,
    );
    this.fillDiscFast(g, x, y, radius, CIRCLE_LUT_20);
    g.fillStyle(WELLSPRING_JADE_MIST, (0.16 + pulse * 0.08) * visAlpha);
    this.fillDiscFast(g, x, y, 32 + pulse * 5, CIRCLE_LUT_12);

    // 1b. Rotating dashed outer instant-cast ring (195px Path B range; chord lineBetween avoids arc paths/frame)
    const castDashCount = this.graphicsQuality === 'low' ? 16 : 24;
    const castArcStep = (Math.PI * 2) / castDashCount;
    const castDashAlpha = (inCastRange ? 0.68 + pulse * 0.16 : 0.34) * visAlpha;
    g.lineStyle(
      inCastRange ? 2.3 : 1.5,
      inCastRange ? PALETTE.lanternWarm : WELLSPRING_JADE_DEEP,
      castDashAlpha,
    );
    for (let k = 0; k < castDashCount; k++) {
      const a0 = -rot * 0.45 + k * castArcStep;
      const a1 = a0 + castArcStep * 0.48;
      g.lineBetween(
        x + Math.cos(a0) * INK_WELLSPRING_CAST_RANGE_PX,
        y + Math.sin(a0) * INK_WELLSPRING_CAST_RANGE_PX,
        x + Math.cos(a1) * INK_WELLSPRING_CAST_RANGE_PX,
        y + Math.sin(a1) * INK_WELLSPRING_CAST_RANGE_PX,
      );
    }

    // 1c. Pine-jade dashed spirit tether when player is in Path B cast-ignition range (lineBetween only, zero earcut)
    if (inCastRange && player) {
      this.drawCastIgnitionTether(
        g,
        player,
        x,
        y,
        playerDist,
        visAlpha,
        WELLSPRING_JADE,
        PALETTE.lanternWarm,
      );
    }

    // 2. Crisp dark-ink calligraphy base circle + pine-jade rim + subtle warm-gold inner seal ring
    g.lineStyle(3.0, PALETTE.inkBlack, 0.58 * visAlpha);
    this.strokeRingFast(g, x, y, radius + 2, CIRCLE_LUT_24);
    g.lineStyle(playerInside ? 3.4 : 2.4, WELLSPRING_JADE, (playerInside ? 0.96 : 0.84) * visAlpha);
    this.strokeRingFast(g, x, y, radius, CIRCLE_LUT_24);
    g.lineStyle(1.3, PALETTE.lanternWarm, (playerInside ? 0.65 : 0.42) * visAlpha);
    this.strokeRingFast(g, x, y, radius - 11, CIRCLE_LUT_20);

    // 3. Eight rotating octagonal jade-gold calligraphy compass ticks
    for (let k = 0; k < 8; k++) {
      const a = rot + (k / 8) * Math.PI * 2;
      g.lineStyle(1.8, k % 2 === 0 ? PALETTE.lanternWarm : PALETTE.inkBlack, 0.62 * visAlpha);
      g.lineBetween(
        x + Math.cos(a) * (radius - 8),
        y + Math.sin(a) * (radius - 8),
        x + Math.cos(a) * (radius + 6),
        y + Math.sin(a) * (radius + 6),
      );
    }

    // 4. Outer remaining-time arc (deep pine-jade, fast segmented arc)
    if (timeFrac > 0.01) {
      g.lineStyle(2.0, WELLSPRING_JADE_DEEP, 0.66 * visAlpha);
      this.drawArcFast(g, x, y, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * timeFrac, 16);
    }

    // 5. 60Hz bold jade-gold stand-charge arc
    if (chargeFrac > 0.01) {
      const chargeEnd = -Math.PI / 2 + Math.PI * 2 * chargeFrac;
      g.lineStyle(5.2, WELLSPRING_JADE, 0.96 * visAlpha);
      this.drawArcFast(g, x, y, radius - 5, -Math.PI / 2, chargeEnd, 14);
      g.lineStyle(1.8, PALETTE.lanternWarm, 0.9 * visAlpha);
      this.drawArcFast(g, x, y, radius - 5, -Math.PI / 2, chargeEnd, 14);
    }

    // 6. Floating carved Jade Inkstone (玉砚台) centerpiece silhouette (gently bobbing, zero earcut)
    const bobY = y - 5 + Math.sin(this.renderTime * 3.5) * 3;
    g.fillStyle(PALETTE.inkBlack, 0.94 * visAlpha);
    g.fillRect(x - 20, bobY - 13, 40, 26);
    g.lineStyle(2.0, PALETTE.lanternWarm, 0.85 * visAlpha);
    g.strokeRect(x - 20, bobY - 13, 40, 26);
    // Inner recessed jade ink pool
    g.fillStyle(WELLSPRING_JADE, (0.86 + pulse * 0.14) * visAlpha);
    this.fillEllipseFast(g, x - 2, bobY, 24, 15, CIRCLE_LUT_12);
    g.lineStyle(1.4, WELLSPRING_JADE_MIST, 0.9 * visAlpha);
    this.strokeRingFast(g, x - 2, bobY, 9.5, CIRCLE_LUT_12);
    // Liquid shimmer dot + warm-gold carved seal notch on right shoulder of inkstone
    g.fillStyle(0xd6f5eb, (0.8 + pulse * 0.2) * visAlpha);
    this.fillDiscFast(g, x - 5, bobY - 2, 3.2 + pulse * 0.9, CIRCLE_LUT_8);
    g.fillStyle(PALETTE.lanternWarm, 0.9 * visAlpha);
    g.fillRect(x + 12, bobY - 6, 4, 12);
    // Floating four-point gold-jade sparkle crest above the inkstone
    this.drawFourPointStar(g, x, bobY - 19, 5.2 + pulse * 1.4, PALETTE.lanternWarm, 0.88 * visAlpha);

    // 7. Distant directional pointer around player when wellspring is far (> 210px)
    if (player && playerDist > 210) {
      const dx = x - player.x;
      const dy = y - player.y;
      const ang = Math.atan2(dy, dx);
      const px = player.x + Math.cos(ang) * 56;
      const py = player.y + Math.sin(ang) * 56;
      const tipX = player.x + Math.cos(ang) * 69;
      const tipY = player.y + Math.sin(ang) * 69;
      const perpX = -Math.sin(ang) * 7.2;
      const perpY = Math.cos(ang) * 7.2;
      g.fillStyle(WELLSPRING_JADE, 0.92 * visAlpha);
      g.fillTriangle(tipX, tipY, px + perpX, py + perpY, px - perpX, py - perpY);
      g.lineStyle(1.7, PALETTE.lanternWarm, 0.88 * visAlpha);
      g.strokeTriangle(tipX, tipY, px + perpX, py + perpY, px - perpX, py - perpY);
    }
  }

  /**
   * Positions & updates the Ink Wellspring world label AFTER updateCamera() so there is
   * zero 1-frame camera lag, quantized 20% charge steps (<= 5 GPU text uploads),
   * dynamic HUD/onboarding clearance, and horizontal/bottom viewport clamping.
   */
  private syncInkWellspringLabel(snapshot: CombatSnapshot): void {
    const wellspring = snapshot.phase === 'combat' ? snapshot.inkWellspring : null;
    if (!wellspring) {
      if (this.inkWellspringLabel.visible) {
        this.inkWellspringLabel.setVisible(false);
      }
      return;
    }

    const { x, y, radius, timeRemaining, maxDuration, chargeSec, chargeRequired, playerInside } =
      wellspring;
    const chargeFrac = chargeRequired > 0 ? clamp(chargeSec / chargeRequired, 0, 1) : 0;
    const fadeIn = clamp((maxDuration - timeRemaining) / 0.35, 0, 1);
    const fadeOut = clamp(timeRemaining / 0.9, 0, 1);
    const visAlpha = Math.min(fadeIn, fadeOut);
    const playerDist = Math.hypot(x - snapshot.player.x, y - snapshot.player.y);
    const inCastRange = !playerInside && playerDist <= INK_WELLSPRING_CAST_RANGE_PX;

    let nextLabel: string;
    if (playerInside) {
      const chargePctStep = Math.min(100, Math.floor(chargeFrac * 5) * 20);
      nextLabel = `聚墨阵眼 · 充能中 ${chargePctStep}%（爆墨清场）`;
    } else if (inCastRange) {
      nextLabel = `聚墨阵眼 · 圈边出成牌瞬点→爆墨清场 (${Math.ceil(timeRemaining)}s)`;
    } else {
      nextLabel = `聚墨阵眼 · 靠近入阵或圈边出成牌→爆墨清场 (${Math.ceil(timeRemaining)}s)`;
    }
    if (nextLabel !== this.lastInkWellspringLabelStr) {
      this.inkWellspringLabel.setText(nextLabel);
      this.lastInkWellspringLabelStr = nextLabel;
    }

    const cam = this.scene.cameras?.main;
    const hasCamViewport =
      cam !== undefined &&
      Number.isFinite(cam.width) &&
      Number.isFinite(cam.height) &&
      Number.isFinite(cam.scrollX) &&
      Number.isFinite(cam.scrollY) &&
      cam.width > 0 &&
      cam.height > 0;
    const zoom =
      hasCamViewport && Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
    const invZoom = 1 / zoom;
    const viewW = hasCamViewport ? cam.width * invZoom : 0;
    const viewH = hasCamViewport ? cam.height * invZoom : 0;
    const viewLeft = hasCamViewport
      ? cam.scrollX + cam.width * 0.5 * (1 - invZoom)
      : 0;
    const viewTop = hasCamViewport
      ? cam.scrollY + cam.height * 0.5 * (1 - invZoom)
      : 0;
    const viewRight = viewLeft + viewW;
    const viewBottom = viewTop + viewH;
    if (hasCamViewport) {
      // Hide world label when beacon disk is completely off-screen (player-side directional arrow guides back)
      if (
        y + radius < viewTop ||
        y - radius > viewBottom ||
        x + radius < viewLeft ||
        x - radius > viewRight
      ) {
        if (this.inkWellspringLabel.visible) {
          this.inkWellspringLabel.setVisible(false);
        }
        return;
      }
    }

    const measuredW =
      typeof this.inkWellspringLabel.width === 'number' &&
      Number.isFinite(this.inkWellspringLabel.width) &&
      this.inkWellspringLabel.width > 0
        ? this.inkWellspringLabel.width
        : 0;
    const measuredH =
      typeof this.inkWellspringLabel.height === 'number' &&
      Number.isFinite(this.inkWellspringLabel.height) &&
      this.inkWellspringLabel.height > 0
        ? this.inkWellspringLabel.height
        : 0;

    let labelX = x;
    if (hasCamViewport) {
      const halfPadWorld = Math.max(152 * invZoom, measuredW * 0.5 + 14 * invZoom);
      const minX = viewLeft + halfPadWorld;
      const maxX = viewRight - halfPadWorld;
      if (minX <= maxX) {
        labelX = clamp(labelX, minX, maxX);
      } else {
        labelX = (viewLeft + viewRight) * 0.5;
      }
    }

    const hudBottomScreenY =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : this.wickBarHidden
          ? 14
          : snapshot.wicks.length > 0
            ? 134
            : 104;
    const labelWorldW = measuredW > 0 ? measuredW : 240;
    const labelHalfScreenW = Math.max(40, labelWorldW * 0.5 * zoom);
    const labelScreenX = hasCamViewport ? (labelX - viewLeft) * zoom : labelX;
    const nearCornerHud =
      hasCamViewport &&
      (labelScreenX - labelHalfScreenW < 276 ||
        labelScreenX + labelHalfScreenW > cam.width - 320);
    const centerTopSafeY = this.onboardingSlipVisible
      ? Math.max(
          this.wickBarHidden ? 68 : 174,
          hudBottomScreenY + (this.wickBarHidden ? 52 : 64),
        )
      : Math.max(this.wickBarHidden ? 24 : 124, hudBottomScreenY + 14);
    const baseTopSafeScreenY = nearCornerHud
      ? Math.max(centerTopSafeY, 124)
      : centerTopSafeY;
    const bossBarTop = this.bossHudActive
      ? this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : snapshot.wicks.length > 0
          ? 134
          : 104
      : undefined;
    const topSafeScreenY = hasCamViewport
      ? this.getActiveTopBannerClearanceY(
          labelScreenX,
          labelHalfScreenW,
          cam.width,
          baseTopSafeScreenY,
          bossBarTop,
        )
      : baseTopSafeScreenY;
    const labelHeightWorld = Math.max(24 * invZoom, measuredH);
    const topSafeWorldY = hasCamViewport
      ? viewTop + topSafeScreenY * invZoom
      : topSafeScreenY;
    const candidateAboveY = y - radius - 10;
    const placeBelow = candidateAboveY - labelHeightWorld < topSafeWorldY;

    let labelY = placeBelow ? y + radius + 12 : candidateAboveY;
    if (hasCamViewport) {
      const bottomSafeScreenY = Math.max(
        topSafeScreenY + 26,
        cam.height - CAMERA_BOTTOM_MARGIN_PX,
      );
      const bottomSafeWorldY = viewTop + bottomSafeScreenY * invZoom;
      if (placeBelow) {
        const maxBelowY = Math.max(topSafeWorldY, bottomSafeWorldY - labelHeightWorld);
        labelY = clamp(labelY, topSafeWorldY, maxBelowY);
      } else {
        const minAboveY = topSafeWorldY + labelHeightWorld;
        labelY = clamp(labelY, minAboveY, Math.max(minAboveY, bottomSafeWorldY));
      }
    }

    this.inkWellspringLabel
      .setOrigin(0.5, placeBelow ? 0 : 1)
      .setPosition(labelX, labelY)
      .setAlpha(visAlpha)
      .setVisible(true);
  }

  /**
   * Renders N8/10/11/13 mutually-exclusive Dual Talisman Lanterns (朱砂破军灯 vs 青玉清街灯)
   * and active Clearer wind halo beneath player — 100% zero-earcut primitives, obeys §7 & isMotionReduced().
   */
  private drawMidgameDualLanterns(
    g: Phaser.GameObjects.Graphics,
    dual: MidgameDualLanternSnapshot,
    player?: Readonly<PlayerState>,
  ): void {
    const motionReduced = this.isMotionReduced();
    if (dual.active.length > 0) {
      for (let i = 0; i < dual.active.length; i++) {
        this.drawSingleMidgameDualLantern(g, dual.active[i], player, motionReduced);
      }
    }

    // Clearer Lantern 3.5s jade wind-step halo beneath player
    if (player && dual.clearerBuffRemaining > 0) {
      const fade =
        dual.clearerBuffRemaining < 0.6
          ? clamp(dual.clearerBuffRemaining / 0.6, 0.2, 1)
          : 1;
      const rot = motionReduced ? 0 : this.renderTime * 3.8;
      const r1 = player.radius + 10;
      const r2 = player.radius + 16;
      g.lineStyle(2.4, 0x3fb8a8, 0.84 * fade);
      for (let k = 0; k < 2; k++) {
        const a0 = rot + k * Math.PI;
        this.drawArcFast(g, player.x, player.y, r1, a0, a0 + 1.55, 8);
      }
      g.lineStyle(1.6, 0x8fe8da, 0.78 * fade);
      for (let k = 0; k < 2; k++) {
        const a0 = -rot * 0.75 + k * Math.PI + 0.6;
        this.drawArcFast(g, player.x, player.y, r2, a0, a0 + 1.25, 7);
      }
    }
  }

  private drawSingleMidgameDualLantern(
    g: Phaser.GameObjects.Graphics,
    node: MidgameDualLanternNodeState,
    player: Readonly<PlayerState> | undefined,
    motionReduced: boolean,
  ): void {
    const isBreaker = node.kind === 'breaker';
    const primary = isBreaker ? 0xe38b3c : 0x3fb8a8;
    const accent = isBreaker ? PALETTE.lanternWarm : 0x8fe8da;
    const bright = isBreaker ? 0xfff0c2 : 0xebfcf8;
    const deep = isBreaker ? 0x994f1c : 0x22786c;

    const { x, y, radius, timeRemaining, maxDuration, chargeSec, chargeRequired, playerInside } =
      node;
    const pulse = motionReduced ? 0.5 : 0.5 + 0.5 * Math.sin(this.renderTime * 4.4);
    const rot = motionReduced ? 0 : this.renderTime * (isBreaker ? 0.6 : -0.75);
    const timeFrac = maxDuration > 0 ? clamp(timeRemaining / maxDuration, 0, 1) : 0;
    const chargeFrac = chargeRequired > 0 ? clamp(chargeSec / chargeRequired, 0, 1) : 0;
    const fadeIn = clamp((maxDuration - timeRemaining) / 0.3, 0, 1);
    const fadeOut = clamp(timeRemaining / 0.85, 0, 1);
    const visAlpha = Math.min(fadeIn, fadeOut);
    if (visAlpha <= 0.01) return;

    const playerDist = player ? Math.hypot(x - player.x, y - player.y) : Infinity;
    const inCastRange =
      isBreaker && !playerInside && playerDist <= MIDGAME_DUAL_LANTERN_CAST_RANGE_PX;

    // 1. Translucent lantern aura wash + glowing central core (zero earcut via fillDiscFast)
    g.fillStyle(
      primary,
      (playerInside ? 0.24 : inCastRange ? 0.16 + pulse * 0.04 : 0.11 + pulse * 0.03) * visAlpha,
    );
    this.fillDiscFast(g, x, y, radius, CIRCLE_LUT_24);
    g.fillStyle(accent, (0.17 + pulse * 0.07) * visAlpha);
    this.fillDiscFast(g, x, y, 25 + pulse * 3, CIRCLE_LUT_16);

    // 1b. Breaker only: outer 180px made-hand cast dashed perimeter (chord lineBetween, zero earcut)
    if (isBreaker) {
      const dashCount = 24;
      const step = (Math.PI * 2) / dashCount;
      g.lineStyle(
        inCastRange ? 2.2 : 1.4,
        inCastRange ? PALETTE.lanternWarm : deep,
        (inCastRange ? 0.72 + pulse * 0.14 : 0.34) * visAlpha,
      );
      for (let k = 0; k < dashCount; k++) {
        const a0 = -rot * 0.4 + k * step;
        const a1 = a0 + step * 0.45;
        g.lineBetween(
          x + Math.cos(a0) * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
          y + Math.sin(a0) * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
          x + Math.cos(a1) * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
          y + Math.sin(a1) * MIDGAME_DUAL_LANTERN_CAST_RANGE_PX,
        );
      }
    }

    // 1c. Breaker only: warm antique-gold dashed spirit tether in Path B cast-ignition range (lineBetween only, zero earcut)
    if (inCastRange && player) {
      this.drawCastIgnitionTether(
        g,
        player,
        x,
        y,
        playerDist,
        visAlpha,
        0xc98a22,
        PALETTE.lanternWarm,
      );
    }

    // 2. Crisp 12-segment outer dashed ritual perimeter + inner dark-ink seal ring (zero g.arc 32-seg)
    const segStep = (Math.PI * 2) / 12;
    g.lineStyle(playerInside ? 3.4 : 2.6, primary, (playerInside ? 0.96 : 0.86) * visAlpha);
    for (let k = 0; k < 12; k++) {
      const a0 = rot + k * segStep + 0.07;
      this.drawArcFast(g, x, y, radius, a0, a0 + segStep * 0.68, 6);
    }
    g.lineStyle(1.6, PALETTE.inkBlack, 0.56 * visAlpha);
    this.strokeRingFast(g, x, y, radius - 9, CIRCLE_LUT_24);

    // 3. Distinctive inner motif (Breaker: 8-point diamond star sigil; Clearer: twin sweeping jade arcs)
    if (isBreaker) {
      const innerR = 36;
      g.lineStyle(1.8, accent, 0.84 * visAlpha);
      for (let k = 0; k < 8; k++) {
        const a = rot * 0.8 + (k / 8) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const rLen = k % 2 === 0 ? innerR : innerR * 0.72;
        g.lineBetween(x + cos * 11, y + sin * 11, x + cos * rLen, y + sin * rLen);
      }
      g.fillStyle(PALETTE.inkBlack, 0.9 * visAlpha);
      this.fillDiamondFast(g, x, y, 16);
      g.fillStyle(primary, 0.96 * visAlpha);
      this.fillDiamondFast(g, x, y, 12.5);
      g.fillStyle(bright, 0.95 * visAlpha);
      this.fillDiamondFast(g, x, y, 5.5);
    } else {
      g.lineStyle(2.4, accent, 0.88 * visAlpha);
      for (let k = 0; k < 2; k++) {
        const a0 = rot * 1.2 + k * Math.PI;
        this.drawArcFast(g, x, y, 36, a0, a0 + 1.95, 8);
      }
      g.lineStyle(1.8, bright, 0.8 * visAlpha);
      for (let k = 0; k < 2; k++) {
        const a0 = -rot * 0.9 + k * Math.PI + 0.7;
        this.drawArcFast(g, x, y, 24, a0, a0 + 1.65, 7);
      }
      g.fillStyle(PALETTE.inkBlack, 0.88 * visAlpha);
      this.fillDiamondFast(g, x, y, 14);
      g.fillStyle(primary, 0.96 * visAlpha);
      this.fillDiamondFast(g, x, y, 10.5);
      g.fillStyle(bright, 0.96 * visAlpha);
      this.fillDiamondFast(g, x, y, 4.6);
    }

    // 4. Outer remaining-time ring arc
    if (timeFrac > 0.01) {
      g.lineStyle(2.0, deep, 0.68 * visAlpha);
      this.drawArcFast(g, x, y, radius + 6, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * timeFrac, 10);
    }

    // 5. Bold stand-charge progress arc
    if (chargeFrac > 0.01) {
      const chargeEnd = -Math.PI * 0.5 + Math.PI * 2 * chargeFrac;
      g.lineStyle(5.0, accent, 0.96 * visAlpha);
      this.drawArcFast(g, x, y, radius - 4, -Math.PI * 0.5, chargeEnd, 10);
      g.lineStyle(1.8, bright, 0.94 * visAlpha);
      this.drawArcFast(g, x, y, radius - 4, -Math.PI * 0.5, chargeEnd, 10);
    }
  }

  /**
   * Positions the two reusable N8/10/11/13 Dual Talisman Lantern labels (in-view & HUD-safe offscreen arrows)
   * AFTER updateCamera() so there is zero 1-frame camera lag and zero earcut.
   */
  private syncMidgameDualLanternLabels(snapshot: CombatSnapshot): void {
    const dual = snapshot.phase === 'combat' ? (snapshot.midgameDualLanterns ?? null) : null;
    const og = this.dualLanternOffscreenGraphics;
    og.clear();

    const slot0 = this.dualLabelSlots[0];
    const slot1 = this.dualLabelSlots[1];
    slot0.active = false;
    slot1.active = false;

    if (!dual || dual.active.length === 0) {
      if (this.dualLanternBreakerLabel.visible) {
        this.dualLanternBreakerLabel.setVisible(false);
      }
      if (this.dualLanternClearerLabel.visible) {
        this.dualLanternClearerLabel.setVisible(false);
      }
      return;
    }

    const cam = this.scene.cameras?.main;
    const viewW =
      cam && Number.isFinite(cam.width) && cam.width > 0 ? cam.width : 1280;
    const viewH =
      cam && Number.isFinite(cam.height) && cam.height > 0 ? cam.height : 720;
    const zoom =
      cam && Number.isFinite(cam.zoom) && cam.zoom > 0 ? cam.zoom : 1;
    const invZoom = 1 / zoom;
    const scrollX = cam && Number.isFinite(cam.scrollX) ? cam.scrollX : 0;
    const scrollY = cam && Number.isFinite(cam.scrollY) ? cam.scrollY : 0;
    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;

    // HUD-safe screen viewport box (avoids HP bar top-left, wick/sect bar top-center, wave HUD top-right & hand dock bottom)
    const baseTopSafeY = this.wickBarHidden
      ? 24
      : snapshot.wicks.length > 0
        ? 142
        : 112;
    const hudTopSafeY =
      this.externalBossHudTopY !== null && this.externalBossHudTopY > 0
        ? Math.max(baseTopSafeY, this.externalBossHudTopY + 12)
        : baseTopSafeY;
    const centerTopSafeY = this.onboardingSlipVisible
      ? Math.max(this.wickBarHidden ? 68 : 176, hudTopSafeY + 34)
      : hudTopSafeY;
    const bottomSafeY = Math.max(centerTopSafeY + 60, viewH - CAMERA_BOTTOM_MARGIN_PX);
    const leftSafeX = 82;
    const rightSafeX = Math.max(leftSafeX + 80, viewW - 82);
    const bossBarTop = this.bossHudActive
      ? this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : snapshot.wicks.length > 0
          ? 134
          : 104
      : undefined;

    // 1. Compute candidate Breaker & Clearer screen-space slots before drawing/positioning (zero alloc)
    for (let i = 0; i < dual.active.length; i++) {
      const node = dual.active[i];
      if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
        continue;
      }
      const isBreaker = node.kind === 'breaker';
      const label = isBreaker ? this.dualLanternBreakerLabel : this.dualLanternClearerLabel;
      const slot = isBreaker ? slot0 : slot1;

      const fadeIn = clamp((node.maxDuration - node.timeRemaining) / 0.3, 0, 1);
      const fadeOut = clamp(node.timeRemaining / 0.85, 0, 1);
      const visAlpha = Math.min(fadeIn, fadeOut);
      const sx =
        zoom === 1
          ? node.x - scrollX
          : (node.x - scrollX - halfW) * zoom + halfW;
      const sy =
        zoom === 1
          ? node.y - scrollY
          : (node.y - scrollY - halfH) * zoom + halfH;
      const screenR = node.radius * zoom;
      const isOffscreen =
        sx + screenR < 24 ||
        sx - screenR > viewW - 24 ||
        sy + screenR < 24 ||
        sy - screenR > viewH - 24;

      const mutualPrefix = dual.active.length > 1 ? '二选一·' : '';
      let nextStr: string;
      if (isOffscreen) {
        nextStr = isBreaker ? '破军灯' : '清街灯';
      } else if (node.playerInside) {
        const pct = Math.min(100, Math.floor((node.chargeSec / Math.max(0.01, node.chargeRequired)) * 5) * 20);
        nextStr = isBreaker ? `破军灯 · 充能 ${pct}%` : `清街灯 · 充能 ${pct}%`;
      } else if (isBreaker) {
        const d = Math.hypot(node.x - snapshot.player.x, node.y - snapshot.player.y);
        nextStr =
          d <= MIDGAME_DUAL_LANTERN_CAST_RANGE_PX
            ? `「破军灯 · 破盾破反」${mutualPrefix}成牌/冲刺瞬启`
            : `「破军灯 · 破盾破反」${mutualPrefix}入圈/冲刺/成牌 (${Math.ceil(node.timeRemaining)}s)`;
      } else {
        nextStr = `「清街灯 · 清弹回闪」${mutualPrefix}入圈/冲刺 (${Math.ceil(node.timeRemaining)}s)`;
      }

      if (isBreaker) {
        if (nextStr !== this.lastDualLanternBreakerLabelStr) {
          label.setText(nextStr);
          this.lastDualLanternBreakerLabelStr = nextStr;
        }
      } else if (nextStr !== this.lastDualLanternClearerLabelStr) {
        label.setText(nextStr);
        this.lastDualLanternClearerLabelStr = nextStr;
      }

      const measuredW =
        typeof label.width === 'number' &&
        Number.isFinite(label.width) &&
        label.width > 0
          ? label.width
          : 0;
      const slotW = measuredW > 0 ? measuredW : isOffscreen ? 68 : 220;
      const slotH = 22;

      if (isOffscreen) {
        const clampedX = clamp(sx, leftSafeX, rightSafeX);
        const nearCornerHud = clampedX < 280 || clampedX > viewW - 340;
        const baseSlotTopSafeY = nearCornerHud
          ? Math.max(centerTopSafeY, 124)
          : centerTopSafeY;
        const slotTopSafeY = this.getActiveTopBannerClearanceY(
          clampedX,
          20,
          viewW,
          baseSlotTopSafeY,
          bossBarTop,
        );
        const slotBottomSafeY = Math.max(slotTopSafeY + 60, bottomSafeY);
        const cx = halfW;
        const cy = (slotTopSafeY + slotBottomSafeY) * 0.5;
        const dx = sx - cx;
        const dy = sy - cy;
        const ang = Math.atan2(dy, dx);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const clampedY = clamp(sy, slotTopSafeY + 20, slotBottomSafeY - 20);

        const halfPadOff = Math.max(leftSafeX + 24, Math.ceil(measuredW * 0.5 + 14));
        const minXOff = halfPadOff;
        const maxXOff = viewW - halfPadOff;
        const textOffsetX =
          minXOff <= maxXOff
            ? clamp(clampedX - cos * 18, minXOff, maxXOff)
            : halfW;
        const baseLabelTopSafeY =
          nearCornerHud ||
          textOffsetX < 280 ||
          textOffsetX > viewW - 340 ||
          textOffsetX - slotW * 0.5 < 276 ||
          textOffsetX + slotW * 0.5 > viewW - 320
            ? Math.max(slotTopSafeY, 124)
            : slotTopSafeY;
        const labelTopSafeY = this.getActiveTopBannerClearanceY(
          textOffsetX,
          slotW * 0.5,
          viewW,
          baseLabelTopSafeY,
          bossBarTop,
        );
        const resolvedBottomSafeY = Math.max(labelTopSafeY + 60, slotBottomSafeY);
        const textOffsetY = clamp(
          clampedY - sin * 14,
          labelTopSafeY + 18,
          resolvedBottomSafeY - 12,
        );

        slot.active = true;
        slot.isBreaker = isBreaker;
        slot.label = label;
        slot.x = textOffsetX;
        slot.y = textOffsetY;
        slot.w = slotW;
        slot.h = slotH;
        slot.originY = 0.5;
        slot.alpha = visAlpha;
        slot.offscreen = true;
        slot.topSafeY = labelTopSafeY;
        slot.bottomSafeY = resolvedBottomSafeY;
        slot.arrowX = clampedX;
        slot.arrowY = clampedY;
        slot.arrowAng = ang;
      } else {
        const halfPadOn = Math.max(leftSafeX + 40, Math.ceil(measuredW * 0.5 + 14));
        const minXOn = halfPadOn;
        const maxXOn = viewW - halfPadOn;
        const lx = minXOn <= maxXOn ? clamp(sx, minXOn, maxXOn) : halfW;
        const nearCornerHud =
          sx < 280 ||
          sx > viewW - 340 ||
          lx < 280 ||
          lx > viewW - 340 ||
          lx - slotW * 0.5 < 276 ||
          lx + slotW * 0.5 > viewW - 320;
        const baseSlotTopSafeY = nearCornerHud
          ? Math.max(centerTopSafeY, 124)
          : centerTopSafeY;
        const slotTopSafeY = this.getActiveTopBannerClearanceY(
          lx,
          slotW * 0.5,
          viewW,
          baseSlotTopSafeY,
          bossBarTop,
        );
        const slotBottomSafeY = Math.max(slotTopSafeY + 60, bottomSafeY);
        const placeBelow = sy - screenR - 24 < slotTopSafeY;
        const ly = placeBelow
          ? clamp(sy + screenR + 10, slotTopSafeY, slotBottomSafeY - slotH)
          : clamp(sy - screenR - 8, slotTopSafeY + slotH, slotBottomSafeY);
        const originY = placeBelow ? 0 : 1;

        slot.active = true;
        slot.isBreaker = isBreaker;
        slot.label = label;
        slot.x = lx;
        slot.y = ly + (0.5 - originY) * slotH;
        slot.w = slotW;
        slot.h = slotH;
        slot.originY = originY;
        slot.alpha = visAlpha;
        slot.offscreen = false;
        slot.topSafeY = slotTopSafeY;
        slot.bottomSafeY = slotBottomSafeY;
        slot.arrowX = 0;
        slot.arrowY = 0;
        slot.arrowAng = 0;
      }
    }

    // 2. Pairwise vertical separation when BOTH Breaker & Clearer labels (or offscreen chevrons) overlap
    if (slot0.active && slot1.active) {
      if (
        Math.abs(slot0.x - slot1.x) < (slot0.w + slot1.w) * 0.5 + 8 &&
        Math.abs(slot0.y - slot1.y) < (slot0.h + slot1.h) * 0.5 + 6
      ) {
        const sepY = (slot0.h + slot1.h) * 0.5 + 8;
        const upper = slot0.y <= slot1.y ? slot0 : slot1;
        const lower = upper === slot0 ? slot1 : slot0;
        const upperMinY = upper.topSafeY + upper.h * 0.5;
        const upperMaxY = Math.max(upperMinY, upper.bottomSafeY - upper.h * 0.5);
        const lowerMinY = lower.topSafeY + lower.h * 0.5;
        const lowerMaxY = Math.max(lowerMinY, lower.bottomSafeY - lower.h * 0.5);

        const midY = (upper.y + lower.y) * 0.5;
        let nextUpperY = clamp(midY - sepY * 0.5, upperMinY, upperMaxY);
        let nextLowerY = clamp(midY + sepY * 0.5, lowerMinY, lowerMaxY);
        if (nextLowerY - nextUpperY < sepY) {
          if (nextUpperY <= upperMinY + 0.01) {
            nextLowerY = clamp(nextUpperY + sepY, lowerMinY, lowerMaxY);
          } else if (nextLowerY >= lowerMaxY - 0.01) {
            nextUpperY = clamp(nextLowerY - sepY, upperMinY, upperMaxY);
          } else {
            nextLowerY = clamp(nextUpperY + sepY, lowerMinY, lowerMaxY);
            if (nextLowerY - nextUpperY < sepY) {
              nextUpperY = clamp(nextLowerY - sepY, upperMinY, upperMaxY);
            }
          }
        }
        upper.y = nextUpperY;
        lower.y = nextLowerY;
      }

      if (
        slot0.offscreen &&
        slot1.offscreen &&
        Math.abs(slot0.arrowX - slot1.arrowX) < 32 &&
        Math.abs(slot0.arrowY - slot1.arrowY) < 34
      ) {
        const upperArrow =
          slot0.y < slot1.y || (slot0.y === slot1.y && slot0.arrowY <= slot1.arrowY)
            ? slot0
            : slot1;
        const lowerArrow = upperArrow === slot0 ? slot1 : slot0;
        const arrowSep = 36; // ±18px around midpoint
        const uMin = upperArrow.topSafeY + 20;
        const uMax = Math.max(uMin, upperArrow.bottomSafeY - 20);
        const lMin = lowerArrow.topSafeY + 20;
        const lMax = Math.max(lMin, lowerArrow.bottomSafeY - 20);
        const arrowMidY = (upperArrow.arrowY + lowerArrow.arrowY) * 0.5;
        let nextUpArrowY = clamp(arrowMidY - 18, uMin, uMax);
        let nextLoArrowY = clamp(arrowMidY + 18, lMin, lMax);
        if (nextLoArrowY - nextUpArrowY < arrowSep) {
          if (nextUpArrowY <= uMin + 0.01) {
            nextLoArrowY = clamp(nextUpArrowY + arrowSep, lMin, lMax);
          } else if (nextLoArrowY >= lMax - 0.01) {
            nextUpArrowY = clamp(nextLoArrowY - arrowSep, uMin, uMax);
          } else {
            nextLoArrowY = clamp(nextUpArrowY + arrowSep, lMin, lMax);
            if (nextLoArrowY - nextUpArrowY < arrowSep) {
              nextUpArrowY = clamp(nextLoArrowY - arrowSep, uMin, uMax);
            }
          }
        }
        upperArrow.arrowY = nextUpArrowY;
        lowerArrow.arrowY = nextLoArrowY;
      }
    }

    // 3. Emit resolved offscreen chevrons & finalize label positions
    for (let s = 0; s < 2; s++) {
      const slot = this.dualLabelSlots[s];
      if (!slot.active || !slot.label) continue;

      if (slot.offscreen) {
        const drawClampedX =
          zoom === 1 ? slot.arrowX : (slot.arrowX - halfW) * invZoom + halfW;
        const drawClampedY =
          zoom === 1 ? slot.arrowY : (slot.arrowY - halfH) * invZoom + halfH;
        const arrowColor = slot.isBreaker ? 0xe38b3c : 0x3fb8a8;
        const arrowBright = slot.isBreaker ? 0xffe49e : 0x8fe8da;
        const cos = Math.cos(slot.arrowAng);
        const sin = Math.sin(slot.arrowAng);
        const tipX = drawClampedX + cos * 16 * invZoom;
        const tipY = drawClampedY + sin * 16 * invZoom;
        const backX = drawClampedX + cos * 4 * invZoom;
        const backY = drawClampedY + sin * 4 * invZoom;
        const perpX = -sin * 7 * invZoom;
        const perpY = cos * 7 * invZoom;
        // Crisp directional chevron + diamond tip (zero earcut, zero fillTriangle on hazardGraphics)
        og.lineStyle(3.2 * invZoom, PALETTE.nightInk, 0.85 * slot.alpha);
        og.lineBetween(tipX, tipY, backX + perpX, backY + perpY);
        og.lineBetween(tipX, tipY, backX - perpX, backY - perpY);
        og.lineStyle(2.2 * invZoom, arrowColor, 0.96 * slot.alpha);
        og.lineBetween(tipX, tipY, backX + perpX, backY + perpY);
        og.lineBetween(tipX, tipY, backX - perpX, backY - perpY);
        og.fillStyle(arrowBright, 0.96 * slot.alpha);
        this.fillDiamondFast(og, tipX, tipY, 3.4 * invZoom);
      }

      const anchorY = slot.y - (0.5 - slot.originY) * slot.h;
      const drawLabelX = zoom === 1 ? slot.x : (slot.x - halfW) * invZoom + halfW;
      const drawLabelY = zoom === 1 ? anchorY : (anchorY - halfH) * invZoom + halfH;
      slot.label
        .setOrigin(0.5, slot.originY)
        .setScale(invZoom)
        .setPosition(drawLabelX, drawLabelY)
        .setAlpha(slot.alpha)
        .setVisible(true);
    }

    if (!slot0.active && this.dualLanternBreakerLabel.visible) {
      this.dualLanternBreakerLabel.setVisible(false);
    }
    if (!slot1.active && this.dualLanternClearerLabel.visible) {
      this.dualLanternClearerLabel.setVisible(false);
    }
  }

  private markCounterplayShockwaveSeen(id: number): boolean {
    if (this.seenCounterplayShockwaveIds.has(id)) return false;
    this.seenCounterplayShockwaveIds.add(id);
    if (this.seenCounterplayShockwaveIds.size > 32) {
      this.seenCounterplayShockwaveIds.clear();
      this.seenCounterplayShockwaveIds.add(id);
    }
    return true;
  }

  private drawShockwave(
    g: Phaser.GameObjects.Graphics,
    sw: ShockwaveEffect,
    night = 1,
    denseBurst = false,
  ): void {
    const t = sw.duration > 0 ? clamp(1 - sw.timer / sw.duration, 0, 1) : 1;
    const fade = Math.pow(1 - t, 1.25);
    if (fade <= 0.01) return;

    const ease = 1 - (1 - t) * (1 - t);
    const curR = sw.radius * (0.2 + 0.8 * ease);
    const isLow = this.graphicsQuality === 'low';
    const compactSw = denseBurst || isLow;
    const swFillLut = compactSw ? CIRCLE_LUT_12 : CIRCLE_LUT_16;
    const swRingLut = compactSw ? CIRCLE_LUT_12 : CIRCLE_LUT_16;

    switch (sw.kind) {
      case 'bronze_bell': {
        // Expanding double warm bronze-gold harmonic sonic rings + crisp ink inner ripple
        const bTier = sw.weaponTier ?? 1;
        g.fillStyle(PALETTE.lanternWarm, fade * (bTier >= 4 ? 0.14 : 0.1));
        this.fillDiscFast(g, sw.x, sw.y, curR, swFillLut);
        g.lineStyle(4.8 * fade + 1.2, 0xd9a72b, fade * 0.94);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        g.lineStyle(2.2 * fade + 0.8, PALETTE.lanternWarm, fade * 0.85);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.8, swRingLut);
        if (!compactSw) {
          g.lineStyle(1.4, PALETTE.inkBlack, fade * 0.55);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.64, CIRCLE_LUT_12);
        }

        if (bTier >= 3 && !compactSw) {
          // T3: concentric warm-gold outer filigree + crisp ink resonance ring & 4 cardinal ticks
          g.lineStyle(2.4 * fade + 0.6, PALETTE.lanternWarm, fade * 0.86);
          this.strokeRingFast(g, sw.x, sw.y, curR * 1.04, swRingLut);
          g.lineStyle(1.5, PALETTE.inkBlack, fade * 0.62);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.9, CIRCLE_LUT_12);
          for (let c = 0; c < 4; c++) {
            const a = (c / 4) * Math.PI * 2 + t * 0.5;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineStyle(1.8 * fade + 0.4, PALETTE.lanternWarm, fade * 0.85);
            g.lineBetween(
              sw.x + cos * (curR * 0.86),
              sw.y + sin * (curR * 0.86),
              sw.x + cos * (curR * 1.06),
              sw.y + sin * (curR * 1.06),
            );
          }
        }
        if (bTier >= 4 && !compactSw) {
          // T4: incandescent ivory-gold crest ring + 4 cardinal 4-point star glints
          g.lineStyle(2.2 * fade + 0.6, 0xfff3d6, fade * 0.92);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.96, swRingLut);
          for (let c = 0; c < 4; c++) {
            const a = (c / 4) * Math.PI * 2 + Math.PI * 0.25 + t * 0.4;
            this.drawFourPointStar(
              g,
              sw.x + Math.cos(a) * curR,
              sw.y + Math.sin(a) * curR,
              8.0 * fade + 2,
              0xfff3d6,
              fade * 0.94,
            );
          }
        }
        break;
      }

      case 'ember_blast': {
        // §7 compliant pure filled cinnabar flame blossom (ZERO red/orange outer stroke ring!)
        this.drawEmberFlameBurst(g, sw.x, sw.y, sw.radius, t, fade, sw.id);
        const eTier = sw.weaponTier ?? 1;
        if (eTier >= 3 && !compactSw) {
          // T3/T4: radiant warm-gold ink sparks (strictly gold/ivory, zero red strokes!)
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + sw.id * 0.5 + t * 0.45;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineStyle(1.8 * fade + 0.4, PALETTE.lanternWarm, fade * 0.82);
            g.lineBetween(
              sw.x + cos * (curR * 0.45),
              sw.y + sin * (curR * 0.45),
              sw.x + cos * (curR * 0.95),
              sw.y + sin * (curR * 0.95),
            );
          }
        }
        if (eTier >= 4 && !compactSw) {
          this.drawFourPointStar(g, sw.x, sw.y, 12 * fade + 3, 0xfff3d6, fade * 0.95);
        }
        break;
      }

      case 'lantern_blast':
      case 'inkstone_slam': {
        // Enemy danger shockwave: bold vermilion danger ring + ink shockwave dust
        g.fillStyle(DANGER_VERMILION, fade * 0.18);
        this.fillDiscFast(g, sw.x, sw.y, curR, swFillLut);
        g.lineStyle(5.2 * fade + 1.4, DANGER_VERMILION, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        if (!compactSw) {
          g.lineStyle(2.4 * fade + 0.8, PALETTE.inkBlack, fade * 0.72);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.76, CIRCLE_LUT_12);
        }
        break;
      }

      case 'lantern_counter_blast': {
        // N8+ Friendly-fire lantern ghost counter-blast: warm lantern-gold outer ring + jade-white inner ring + golden fire rays (zero earcut, zero danger-red, zero trauma)
        if (this.markCounterplayShockwaveSeen(sw.id)) {
          if (
            Number.isFinite(sw.x) &&
            Number.isFinite(sw.y) &&
            this.isWorldPointInCameraView(sw.x, sw.y, sw.radius)
          ) {
            if (!compactSw && this.graphicsQuality !== 'low') {
              this.spawnInkBurst(sw.x, sw.y, 10, PALETTE.lanternWarm, 215, 0.68);
            }
            if (this.renderTime - this.lastLanternCounterCueAt >= 0.45) {
              this.lastLanternCounterCueAt = this.renderTime;
              const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 34, 84);
              this.spawnFloatingText(
                pos.x,
                pos.y,
                '借火清场',
                '#6B4710',
                false,
                1.05,
                true,
                {
                  enemyId: -1,
                  amount: 0,
                  isMajor: true,
                  baseAlpha: 1.0,
                  lifeSec: 1.0,
                  vy: -24,
                },
              );
            }
          }
        }
        g.fillStyle(PALETTE.lanternWarm, fade * 0.14);
        this.fillDiscFast(g, sw.x, sw.y, curR * 0.9, swFillLut);
        g.lineStyle(4.8 * fade + 1.4, PALETTE.lanternWarm, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        if (!compactSw) {
          g.lineStyle(2.4 * fade + 0.8, 0xfaf7ee, fade * 0.92);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.78, CIRCLE_LUT_12);
          const r0 = curR * 0.62;
          const r1 = curR * 1.14;
          g.lineStyle(2.6 * fade + 0.8, 0xffe08a, fade * 0.94);
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + t * 0.4;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineBetween(
              sw.x + cos * r0,
              sw.y + sin * r0,
              sw.x + cos * r1,
              sw.y + sin * r1,
            );
          }
        }
        break;
      }

      case 'reflect_silenced': {
        // N8+ Reflecting elite silence break: jade-teal + pale-gold fractured ring + outward flying-white shards (zero earcut, zero 32-seg g.arc, zero trauma)
        if (this.markCounterplayShockwaveSeen(sw.id)) {
          if (
            Number.isFinite(sw.x) &&
            Number.isFinite(sw.y) &&
            this.isWorldPointInCameraView(sw.x, sw.y, sw.radius)
          ) {
            if (!compactSw && this.graphicsQuality !== 'low') {
              this.spawnInkBurst(sw.x, sw.y, 8, 0x3fb8a8, 190, 0.6);
            }
            if (this.renderTime - this.lastReflectSilenceCueAt >= 0.35) {
              this.lastReflectSilenceCueAt = this.renderTime;
              const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 34, 84);
              this.spawnFloatingText(
                pos.x,
                pos.y,
                '成牌破反',
                '#1B5E53',
                false,
                1.02,
                true,
                {
                  enemyId: -1,
                  amount: 0,
                  isMajor: true,
                  baseAlpha: 1.0,
                  lifeSec: 0.95,
                  vy: -24,
                },
              );
            }
          }
        }
        const rot = t * 0.65;
        g.lineStyle(3.4 * fade + 1.1, 0x3fb8a8, fade * 0.94);
        if (compactSw) {
          this.strokeRingFast(g, sw.x, sw.y, curR, CIRCLE_LUT_12);
        } else {
          for (let k = 0; k < 6; k++) {
            const a0 = rot + (k / 6) * Math.PI * 2 + 0.12;
            this.drawArcFast(g, sw.x, sw.y, curR, a0, a0 + 0.72, 4);
          }
          g.lineStyle(1.8 * fade + 0.6, 0xffe4a8, fade * 0.88);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.82, CIRCLE_LUT_12);
          const r0 = curR * 0.74;
          const r1 = curR * 1.16;
          g.lineStyle(2.0 * fade + 0.6, 0xebf9f5, fade * 0.92);
          for (let k = 0; k < 6; k++) {
            const a = rot + ((k + 0.5) / 6) * Math.PI * 2;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineBetween(
              sw.x + cos * r0,
              sw.y + sin * r0,
              sw.x + cos * r1,
              sw.y + sin * r1,
            );
          }
        }
        break;
      }

      case 'dual_lantern_breaker': {
        // N8/10/11/13 Breaker Lantern burst: warm cinnabar-gold double ring + 8 armor-piercing diamond rays (zero earcut)
        if (this.markCounterplayShockwaveSeen(sw.id)) {
          this.addTraumaCapped(0.28, 0.45);
          if (Number.isFinite(sw.x) && Number.isFinite(sw.y)) {
            if (!compactSw && this.graphicsQuality !== 'low') {
              this.spawnInkBurst(sw.x, sw.y, 14, 0xe38b3c, 235, 0.76);
              this.spawnInkBurst(sw.x, sw.y, 6, PALETTE.lanternWarm, 180, 0.62);
            }
            const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 38, 132);
            this.spawnFloatingText(
              pos.x,
              pos.y,
              '破军点亮 · 破盾破反',
              '#6B4710',
              true,
              1.14,
              true,
              {
                enemyId: -1,
                amount: 0,
                isMajor: true,
                baseAlpha: 1.0,
                lifeSec: 1.25,
                vy: -22,
                strokeColor: '#F8F4EA',
              },
            );
          }
        }
        g.fillStyle(0xe38b3c, fade * 0.13);
        this.fillDiscFast(g, sw.x, sw.y, curR * 0.92, swFillLut);
        g.lineStyle(5.2 * fade + 1.4, 0xe38b3c, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        g.lineStyle(2.6 * fade + 0.8, PALETTE.lanternWarm, fade * 0.92);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.82, swRingLut);
        if (!compactSw) {
          const r0 = curR * 0.58;
          const r1 = curR * 1.06;
          g.lineStyle(2.6 * fade + 0.8, 0xfff0c2, fade * 0.94);
          g.fillStyle(0xffe08a, fade * 0.95);
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + t * 0.35;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            const tx = sw.x + cos * r1;
            const ty = sw.y + sin * r1;
            g.lineBetween(sw.x + cos * r0, sw.y + sin * r0, tx, ty);
            this.fillDiamondFast(g, tx, ty, 3.8 * fade + 1.4);
          }
        }
        break;
      }

      case 'dual_lantern_clearer': {
        // N8/10/11/13 Clearer Lantern burst: jade-teal + ivory-white cleansing double ring + 6 sweeping wind arcs (zero earcut, zero 32-seg g.arc)
        if (this.markCounterplayShockwaveSeen(sw.id)) {
          this.addTraumaCapped(0.22, 0.38);
          if (Number.isFinite(sw.x) && Number.isFinite(sw.y)) {
            if (!compactSw && this.graphicsQuality !== 'low') {
              this.spawnInkBurst(sw.x, sw.y, 14, 0x3fb8a8, 235, 0.74);
              this.spawnInkBurst(sw.x, sw.y, 6, 0xebf9f5, 185, 0.58);
            }
            const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 38, 132);
            this.spawnFloatingText(
              pos.x,
              pos.y,
              '清街点亮 · 清弹回闪',
              '#1B5E53',
              true,
              1.14,
              true,
              {
                enemyId: -1,
                amount: 0,
                isMajor: true,
                baseAlpha: 1.0,
                lifeSec: 1.25,
                vy: -22,
                strokeColor: '#F8F4EA',
              },
            );
          }
        }
        g.fillStyle(0x3fb8a8, fade * 0.12);
        this.fillDiscFast(g, sw.x, sw.y, curR * 0.9, swFillLut);
        g.lineStyle(4.8 * fade + 1.4, 0x3fb8a8, fade * 0.95);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        g.lineStyle(2.4 * fade + 0.8, 0xfaf7ee, fade * 0.92);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.8, swRingLut);
        if (!compactSw) {
          const rot = -t * 1.1;
          g.lineStyle(2.4 * fade + 0.7, 0x8fe8da, fade * 0.9);
          for (let k = 0; k < 6; k++) {
            const a0 = rot + (k / 6) * Math.PI * 2;
            this.drawArcFast(g, sw.x, sw.y, curR * 0.9, a0, a0 + 0.58, 4);
          }
        }
        break;
      }

      case 'gong_pulse': {
        // Watchman haste gong wave: pale warm gold + ink harmonic double ring
        g.lineStyle(3.2 * fade + 1.0, 0xd9a72b, fade * 0.78);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        if (!compactSw) {
          g.lineStyle(1.6, PALETTE.inkBlack, fade * 0.42);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.84, CIRCLE_LUT_12);
        }
        break;
      }

      case 'ink_seal_pulse': {
        // Ink Seal overflow burst: pine-soot dark ink wash + crisp ink-black & lavender-ink ripple (zero red danger cue)
        g.fillStyle(0x353038, fade * 0.14);
        this.fillDiscFast(g, sw.x, sw.y, curR, swFillLut);
        g.lineStyle(4.2 * fade + 1.2, PALETTE.inkBlack, fade * 0.88);
        this.strokeRingFast(g, sw.x, sw.y, curR, swRingLut);
        if (!compactSw) {
          g.lineStyle(2.2 * fade + 0.8, 0xb8a6c9, fade * 0.82);
          this.strokeRingFast(g, sw.x, sw.y, curR * 0.82, CIRCLE_LUT_12);
        }
        break;
      }

      case 'lantern_cinder_burst': {
        // Night 14 Thousand Lantern Pavilion cinder zone detonation: debounced courtyard shake + vermilion-gold burst
        if (!this.seenPavilionCinderShakeIds.has(sw.id)) {
          this.seenPavilionCinderShakeIds.add(sw.id);
          if (this.seenPavilionCinderShakeIds.size > 24) {
            this.seenPavilionCinderShakeIds.clear();
            this.seenPavilionCinderShakeIds.add(sw.id);
          }
          if (this.renderTime - this.lastPavilionCinderShakeTime >= 0.18) {
            this.lastPavilionCinderShakeTime = this.renderTime;
            this.addTrauma(0.34);
            this.addCameraKick(0, 1, 4.4);
          }
          this.spawnInkBurst(sw.x, sw.y, 6, PALETTE.lanternWarm, 200, 0.72, 12);
          this.spawnInkBurst(sw.x, sw.y, 4, EMBER_CINNABAR_FILL, 185, 0.65, 10);
        }
        g.fillStyle(DANGER_VERMILION, fade * 0.17);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(5.2 * fade + 1.5, DANGER_VERMILION, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(2.8 * fade + 0.9, PALETTE.lanternWarm, fade * 0.92);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.82);
        if (this.graphicsQuality !== 'low') {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + t * 0.45;
            const r0 = curR * 0.72;
            const r1 = curR * 1.04;
            g.lineStyle(2.0 * fade + 0.6, PALETTE.lanternWarm, fade * 0.8);
            g.lineBetween(
              sw.x + Math.cos(a) * r0,
              sw.y + Math.sin(a) * r0,
              sw.x + Math.cos(a) * r1,
              sw.y + Math.sin(a) * r1,
            );
          }
        }
        break;
      }

      case 'ink_tide_surge': {
        // Night 20 Ink Sea Lord abyssal tide eruption: debounced courtyard shake + obsidian/vermilion droplet spray + calligraphic tide crest
        if (!this.seenInkTideShakeIds.has(sw.id)) {
          this.seenInkTideShakeIds.add(sw.id);
          if (this.seenInkTideShakeIds.size > 24) {
            this.seenInkTideShakeIds.clear();
            this.seenInkTideShakeIds.add(sw.id);
          }
          if (this.renderTime - this.lastInkTideShakeTime >= 0.18) {
            this.lastInkTideShakeTime = this.renderTime;
            this.addTrauma(0.38);
            this.addCameraKick(0, 1, 5.0);
          }
          this.spawnInkBurst(sw.x, sw.y, 7, PALETTE.nightInk, 215, 0.82, 14);
          this.spawnInkBurst(sw.x, sw.y, 5, DANGER_VERMILION, 200, 0.72, 12);
        }
        g.fillStyle(PALETTE.nightInk, fade * 0.24);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(5.6 * fade + 1.6, DANGER_VERMILION, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(3.4 * fade + 1.0, PALETTE.inkBlack, fade * 0.9);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.84);
        if (this.graphicsQuality !== 'low') {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 - t * 0.55;
            const r0 = curR * 0.7;
            const r1 = curR * 1.05;
            g.lineStyle(2.4 * fade + 0.7, PALETTE.inkBlack, fade * 0.78);
            g.lineBetween(
              sw.x + Math.cos(a) * r0,
              sw.y + Math.sin(a) * r0,
              sw.x + Math.cos(a) * r1,
              sw.y + Math.sin(a) * r1,
            );
          }
        }
        break;
      }

      case 'guiding_lantern_burst': {
        // Night 1 Guiding Lantern ignition shockwave: warm golden-amber calligraphic clear wave (zero red danger rim)
        if (!this.seenGuidingLanternBurstIds.has(sw.id)) {
          this.seenGuidingLanternBurstIds.add(sw.id);
          if (this.seenGuidingLanternBurstIds.size > 16) {
            this.seenGuidingLanternBurstIds.clear();
            this.seenGuidingLanternBurstIds.add(sw.id);
          }
          this.addTrauma(0.24);
          this.spawnInkBurst(sw.x, sw.y, 12, PALETTE.lanternWarm, 220, 0.72);
          const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 36, 120);
          this.spawnFloatingText(
            pos.x,
            pos.y,
            '引灯点亮 · 清场 +6墨',
            PALETTE_HEX.lanternWarm,
            true,
            1.16,
          );
        }
        g.fillStyle(PALETTE.lanternWarm, fade * 0.2);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(5.2 * fade + 1.4, PALETTE.lanternWarm, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(2.4 * fade + 0.8, PALETTE.inkBlack, fade * 0.8);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.84);
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + t * 0.5;
          const r0 = curR * 0.72;
          const r1 = curR * 1.04;
          g.lineStyle(2.0 * fade + 0.5, PALETTE.lanternWarm, fade * 0.85);
          g.lineBetween(
            sw.x + Math.cos(a) * r0,
            sw.y + Math.sin(a) * r0,
            sw.x + Math.cos(a) * r1,
            sw.y + Math.sin(a) * r1,
          );
        }
        break;
      }

      case 'ink_wellspring_burst': {
        // Mid/late Ink Wellspring ignition wave: pine-soot jade + warm gold ink surge (zero §7 danger red)
        const WELLSPRING_JADE = 0x2f8f76;
        if (!this.seenInkWellspringBurstIds.has(sw.id)) {
          this.seenInkWellspringBurstIds.add(sw.id);
          if (this.seenInkWellspringBurstIds.size > 16) {
            this.seenInkWellspringBurstIds.clear();
            this.seenInkWellspringBurstIds.add(sw.id);
          }
          const bonusInk = getInkWellspringBonusInkDrops(night);
          this.addTrauma(0.26);
          this.spawnInkBurst(sw.x, sw.y, 16, WELLSPRING_JADE, 240, 0.78);
          this.spawnInkBurst(sw.x, sw.y, 8, PALETTE.lanternWarm, 185, 0.62);
          const pos = this.clampCalloutToHudSafeViewport(sw.x, sw.y - 38, 124);
          this.spawnFloatingText(
            pos.x,
            pos.y,
            `聚墨奔涌 · 清场 +${bonusInk}墨`,
            '#6EE0C2',
            true,
            1.18,
          );
        }
        g.fillStyle(WELLSPRING_JADE, fade * 0.22);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(5.6 * fade + 1.5, WELLSPRING_JADE, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(2.6 * fade + 0.8, PALETTE.lanternWarm, fade * 0.9);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.9);
        g.lineStyle(2.2 * fade + 0.7, PALETTE.inkBlack, fade * 0.78);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.8);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2 + t * 0.55;
          const r0 = curR * 0.7;
          const r1 = curR * 1.05;
          g.lineStyle(
            2.1 * fade + 0.5,
            k % 2 === 0 ? WELLSPRING_JADE : PALETTE.lanternWarm,
            fade * 0.86,
          );
          g.lineBetween(
            sw.x + Math.cos(a) * r0,
            sw.y + Math.sin(a) * r0,
            sw.x + Math.cos(a) * r1,
            sw.y + Math.sin(a) * r1,
          );
        }
        break;
      }

      case 'boss_verdict_ring': {
        // Paper Judge Ink Verdict shockwave: edge-triggered courtyard slam trauma + bold vermilion & ink ring
        if (!this.seenBossVerdictShakeIds.has(sw.id)) {
          this.seenBossVerdictShakeIds.add(sw.id);
          if (this.seenBossVerdictShakeIds.size > 16) {
            this.seenBossVerdictShakeIds.clear();
            this.seenBossVerdictShakeIds.add(sw.id);
          }
          this.addTrauma(0.38);
          this.addCameraKick(0, 1, 5.2);
          this.spawnInkBurst(sw.x, sw.y, 10, PALETTE.inkBlack, 240, 0.92, 16);
          this.spawnInkBurst(sw.x, sw.y, 6, EMBER_CINNABAR_FILL, 210, 0.78, 14);
        }
        g.fillStyle(DANGER_VERMILION, fade * 0.16);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(6.0 * fade + 1.6, DANGER_VERMILION, fade * 0.96);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(3.4 * fade + 1.0, PALETTE.inkBlack, fade * 0.85);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.86);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2 + t * 0.35;
          const r0 = curR * 0.76;
          const r1 = curR * 1.03;
          g.lineStyle(2.2 * fade + 0.6, PALETTE.inkBlack, fade * 0.72);
          g.lineBetween(
            sw.x + Math.cos(a) * r0,
            sw.y + Math.sin(a) * r0,
            sw.x + Math.cos(a) * r1,
            sw.y + Math.sin(a) * r1,
          );
        }
        break;
      }

      case 'boss_verdict_cross': {
        // Night 7 Paper Judge Lamp 7+ 「朱笔勾决」 4-way cross-expanding vermilion-gold wave (+0.28 trauma, obeys isMotionReduced)
        if (!this.seenBossVerdictCrossShakeIds.has(sw.id)) {
          this.seenBossVerdictCrossShakeIds.add(sw.id);
          if (this.seenBossVerdictCrossShakeIds.size > 16) {
            this.seenBossVerdictCrossShakeIds.clear();
            this.seenBossVerdictCrossShakeIds.add(sw.id);
          }
          this.addTrauma(0.28);
          this.addCameraKick(0, 1, 3.6);
          this.spawnInkBurst(sw.x, sw.y, 10, DANGER_VERMILION, 230, 0.86, 15);
          this.spawnInkBurst(sw.x, sw.y, 8, PALETTE.lanternWarm, 200, 0.72, 13);
        }
        g.fillStyle(DANGER_VERMILION, fade * 0.12);
        this.fillDiscFast(g, sw.x, sw.y, curR * 0.82);
        g.lineStyle(5.2 * fade + 1.4, DANGER_VERMILION, fade * 0.95);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(2.6 * fade + 0.8, PALETTE.lanternWarm, fade * 0.92);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.86);
        // 4 orthogonal vermilion-gold cross expansion streaks (lineBetween only, zero earcut)
        const armInner = curR * 0.25;
        const armOuter = curR * 1.18;
        for (let k = 0; k < 4; k++) {
          const a = k * (Math.PI * 0.5);
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          g.lineStyle(4.2 * fade + 1.0, DANGER_VERMILION, fade * 0.94);
          g.lineBetween(
            sw.x + cos * armInner,
            sw.y + sin * armInner,
            sw.x + cos * armOuter,
            sw.y + sin * armOuter,
          );
          g.lineStyle(1.8 * fade + 0.5, 0xfff3d6, fade * 0.9);
          g.lineBetween(
            sw.x + cos * armInner,
            sw.y + sin * armInner,
            sw.x + cos * (armOuter * 0.96),
            sw.y + sin * (armOuter * 0.96),
          );
        }
        break;
      }

      case 'boss_seal_collapse': {
        // Night 20 Ink Sea Lord Lamp 7+ 「墨印裂界」 abyssal ink + vermilion-gold collapsing echo wave (+0.36 trauma, obeys isMotionReduced)
        if (!this.seenBossSealCollapseShakeIds.has(sw.id)) {
          this.seenBossSealCollapseShakeIds.add(sw.id);
          if (this.seenBossSealCollapseShakeIds.size > 16) {
            this.seenBossSealCollapseShakeIds.clear();
            this.seenBossSealCollapseShakeIds.add(sw.id);
          }
          this.addTrauma(0.36);
          this.addCameraKick(0, 1, 5.4);
          this.spawnInkBurst(sw.x, sw.y, 14, PALETTE.nightInk, 250, 0.92, 16);
          this.spawnInkBurst(sw.x, sw.y, 10, DANGER_VERMILION, 215, 0.78, 14);
          this.spawnInkBurst(sw.x, sw.y, 6, PALETTE.lanternWarm, 185, 0.65, 12);
        }
        const echoContractR = Math.max(18, sw.radius * (1.55 - t * 0.95));
        const echoExpandR = sw.radius * (0.85 + t * 0.95);
        g.fillStyle(PALETTE.nightInk, fade * 0.22);
        this.fillDiscFast(g, sw.x, sw.y, echoContractR);
        g.lineStyle(6.4 * fade + 1.6, PALETTE.inkBlack, fade * 0.94);
        this.strokeRingFast(g, sw.x, sw.y, echoContractR);
        g.lineStyle(4.4 * fade + 1.2, DANGER_VERMILION, fade * 0.94);
        this.strokeRingFast(g, sw.x, sw.y, echoExpandR);
        g.lineStyle(2.4 * fade + 0.8, PALETTE.lanternWarm, fade * 0.9);
        this.strokeRingFast(g, sw.x, sw.y, sw.radius);
        if (this.graphicsQuality !== 'low') {
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + t * 0.35;
            const cos = Math.cos(a);
            const sin = Math.sin(a);
            g.lineStyle(2.2 * fade + 0.6, k % 2 === 0 ? DANGER_VERMILION : PALETTE.lanternWarm, fade * 0.82);
            g.lineBetween(
              sw.x + cos * (echoContractR * 0.78),
              sw.y + sin * (echoContractR * 0.78),
              sw.x + cos * (echoExpandR * 1.04),
              sw.y + sin * (echoExpandR * 1.04),
            );
          }
        }
        break;
      }

      case 'boss_phase_burst': {
        // Phase 2 transition shockwave: dramatic dual-ring ink-black & radiant lantern-gold pulse
        g.fillStyle(PALETTE.nightInk, fade * 0.16);
        this.fillDiscFast(g, sw.x, sw.y, curR);
        g.lineStyle(7.2 * fade + 1.8, PALETTE.inkBlack, fade * 0.95);
        this.strokeRingFast(g, sw.x, sw.y, curR);
        g.lineStyle(3.8 * fade + 1.2, PALETTE.lanternWarm, fade * 0.94);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.84);
        g.lineStyle(1.8 * fade + 0.6, 0xfff3d6, fade * 0.82);
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.68);
        break;
      }

      case 'pillar_block': {
        // Crisp ink-splatter & stone/bamboo deflection ring when cover blocks an enemy projectile
        const isBambooGrove = this.arena.id === 'bamboo_grove';
        g.lineStyle(
          2.6 * fade + 0.8,
          isBambooGrove ? 0x52c4a8 : PALETTE.inkBlack,
          fade * 0.86,
        );
        this.strokeRingFast(g, sw.x, sw.y, curR, CIRCLE_LUT_12);
        g.lineStyle(
          1.5 * fade + 0.4,
          isBambooGrove ? 0xdff6ff : PALETTE.lanternWarm,
          fade * (isBambooGrove ? 0.82 : 0.72),
        );
        this.strokeRingFast(g, sw.x, sw.y, curR * 0.62, CIRCLE_LUT_12);
        g.lineStyle(
          1.6 * fade + 0.4,
          isBambooGrove ? 0x52c4a8 : PALETTE.inkBlack,
          fade * 0.78,
        );
        const rInner = curR * 0.45;
        const rOuter = curR * 1.18;
        const baseA = (sw.id % 8) * 0.39;
        for (let k = 0; k < 4; k++) {
          const a = baseA + k * (Math.PI * 0.5);
          g.lineBetween(
            sw.x + Math.cos(a) * rInner,
            sw.y + Math.sin(a) * rInner,
            sw.x + Math.cos(a) * rOuter,
            sw.y + Math.sin(a) * rOuter,
          );
        }
        break;
      }
    }
  }

  /** Track per-pillar warm lantern flares whenever enemy projectiles are blocked by solid stone pillars. */
  private updatePillarBlockFlashes(
    shockwaves: readonly ShockwaveEffect[],
    dt: number,
  ): void {
    const obstacles = this.arena.obstacles;
    if (!obstacles || obstacles.length === 0) {
      if (this.pillarFlashTimers.length > 0) this.pillarFlashTimers.length = 0;
      if (this.seenPillarBlockIds.size > 0) this.seenPillarBlockIds.clear();
      return;
    }

    if (this.pillarFlashTimers.length !== obstacles.length) {
      this.pillarFlashTimers.length = obstacles.length;
      this.pillarFlashTimers.fill(0);
    }
    for (let i = 0; i < this.pillarFlashTimers.length; i++) {
      const next = this.pillarFlashTimers[i]! - dt;
      this.pillarFlashTimers[i] = next > 0 ? next : 0;
    }

    let sawAnyBlock = false;
    this.activePillarBlockIds.clear();
    for (let i = 0; i < shockwaves.length; i++) {
      const sw = shockwaves[i]!;
      if (sw.kind !== 'pillar_block') continue;
      sawAnyBlock = true;
      this.activePillarBlockIds.add(sw.id);
      if (!this.seenPillarBlockIds.has(sw.id)) {
        this.seenPillarBlockIds.add(sw.id);
        let bestIdx = 0;
        let bestDistSq = Number.POSITIVE_INFINITY;
        for (let oi = 0; oi < obstacles.length; oi++) {
          const obs = obstacles[oi]!;
          const dx = sw.x - obs.x;
          const dy = sw.y - obs.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = oi;
          }
        }
        this.pillarFlashTimers[bestIdx] = ArenaRenderer.PILLAR_BLOCK_FLASH_SEC;
      }
    }

    if (!sawAnyBlock) {
      if (this.seenPillarBlockIds.size > 0) this.seenPillarBlockIds.clear();
    } else if (this.seenPillarBlockIds.size > 0) {
      for (const id of this.seenPillarBlockIds) {
        if (!this.activePillarBlockIds.has(id)) {
          this.seenPillarBlockIds.delete(id);
        }
      }
    }
  }

  /** Warm breathing lantern crowns / drifting bamboo leaves & reactive block-guard flares on cover obstacles (zero earcut). */
  private drawWindingPillarDynamic(
    g: Phaser.GameObjects.Graphics,
    hasCamCull = false,
    viewMinX = -Infinity,
    viewMaxX = Infinity,
    viewMinY = -Infinity,
    viewMaxY = Infinity,
  ): void {
    const obstacles = this.arena.obstacles;
    if (!obstacles || obstacles.length === 0) return;

    const isLow = this.graphicsQuality === 'low';
    const motionReduced = this.isMotionReduced();
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i]!;
      if (
        hasCamCull &&
        (obs.x + obs.radius + 36 < viewMinX ||
          obs.x - obs.radius - 36 > viewMaxX ||
          obs.y + obs.radius + 36 < viewMinY ||
          obs.y - obs.radius - 36 > viewMaxY)
      ) {
        continue;
      }
      const timer = i < this.pillarFlashTimers.length ? this.pillarFlashTimers[i]! : 0;
      const flash = clamp(timer / ArenaRenderer.PILLAR_BLOCK_FLASH_SEC, 0, 1);

      if (obs.kind === 'bamboo_clump') {
        if (!isLow) {
          // 2 subtle gliding bamboo-leaf flecks drifting gently near each bamboo clump
          const driftT = motionReduced ? 0 : this.renderTime;
          for (let l = 0; l < 2; l++) {
            const phase = i * 1.9 + l * 3.14;
            const orbitA = phase + driftT * (l === 0 ? 0.55 : -0.42);
            const dist =
              obs.radius +
              7 +
              (l === 0 ? 4 : 9) +
              (motionReduced ? 0 : Math.sin(driftT * 1.8 + phase) * 3.2);
            const lx = obs.x + Math.cos(orbitA) * dist;
            const ly = obs.y + Math.sin(orbitA) * (dist * 0.85);
            const leafA = orbitA + 1.1;
            const lc = Math.cos(leafA);
            const ls = Math.sin(leafA);
            g.lineStyle(1.5, l === 0 ? 0x2f6356 : 0x52c4a8, l === 0 ? 0.52 : 0.46);
            g.lineBetween(lx - lc * 4.5, ly - ls * 4.5, lx + lc * 4.5, ly + ls * 4.5);
            g.fillStyle(l === 0 ? 0x52c4a8 : 0x2f6356, 0.48);
            this.fillDiamondFast(g, lx, ly, 1.8);
          }
        }

        if (flash > 0.01) {
          const inv = 1 - flash;
          const guardR = obs.radius + 3 + (motionReduced ? 4 : inv * 13);
          g.lineStyle(2.4 * flash + 0.7, 0x52c4a8, 0.88 * flash);
          this.strokeRingFast(g, obs.x, obs.y, guardR, CIRCLE_LUT_12);
          g.lineStyle(1.5 * flash + 0.4, 0xdff6ff, 0.78 * flash);
          this.strokeRingFast(
            g,
            obs.x,
            obs.y,
            Math.max(4, guardR - 3.5),
            CIRCLE_LUT_12,
          );
          if (!isLow) {
            const tickIn = obs.radius + 2 + (motionReduced ? 2 : inv * 5);
            const tickOut = guardR + 7;
            const baseA = i * 0.65 + (motionReduced ? 0 : inv * 0.3);
            for (let k = 0; k < 4; k++) {
              const a = baseA + k * (Math.PI * 0.5);
              const ca = Math.cos(a);
              const sa = Math.sin(a);
              g.lineStyle(
                1.7 * flash + 0.4,
                k % 2 === 0 ? 0x52c4a8 : 0xdff6ff,
                0.86 * flash,
              );
              g.lineBetween(
                obs.x + ca * tickIn,
                obs.y + sa * tickIn,
                obs.x + ca * tickOut,
                obs.y + sa * tickOut,
              );
            }
          }
        }
        continue;
      }

      if (!isLow) {
        const breath = motionReduced
          ? 0.5
          : 0.5 + 0.5 * Math.sin(this.renderTime * 2.4 + i * 1.45);
        g.fillStyle(PALETTE.lanternWarm, 0.14 + breath * 0.08);
        this.fillDiscFast(
          g,
          obs.x,
          obs.y,
          obs.radius * (0.42 + breath * 0.08),
          CIRCLE_LUT_8,
        );
      }

      if (flash > 0.01) {
        const inv = 1 - flash;
        g.fillStyle(PALETTE.lanternWarm, 0.38 * flash);
        this.fillDiscFast(
          g,
          obs.x,
          obs.y,
          obs.radius * (0.56 + inv * 0.24),
          CIRCLE_LUT_8,
        );
        g.lineStyle(2.4 * flash + 0.6, 0x6cd4bc, 0.85 * flash);
        this.strokeRingFast(
          g,
          obs.x,
          obs.y,
          obs.radius + 4 + inv * 14,
          CIRCLE_LUT_8,
        );
      }
    }
  }

  /** Animated pale-cyan ink-current streaks / frost-glaze wind streaks, drifting leaves & footing ripples (zero earcut). */
  private drawWindingStreamDynamic(
    g: Phaser.GameObjects.Graphics,
    player?: Readonly<PlayerState>,
    enemies?: readonly EnemyEntity[],
    hasCamCull = false,
    viewMinX = -Infinity,
    viewMaxX = Infinity,
    viewMinY = -Infinity,
    viewMaxY = Infinity,
  ): void {
    const zones = this.arena.terrainZones;
    if (!zones || zones.length === 0) return;

    const isLow = this.graphicsQuality === 'low';
    const motionReduced = this.isMotionReduced();
    const driftPhase = motionReduced ? 0 : this.renderTime * 28;
    const frostPhase = motionReduced ? 0 : this.renderTime * 54;
    const rows = ArenaRenderer.STREAM_RIPPLE_ROWS;
    let hasShallowInk = false;
    let hasFrostGlaze = false;

    for (let i = 0; i < zones.length; i++) {
      const z = zones[i]!;
      const dir = i % 2 === 0 ? 1 : -1;
      if (z.kind === 'shallow_ink') {
        hasShallowInk = true;
        if (
          hasCamCull &&
          (z.x + z.width < viewMinX ||
            z.x > viewMaxX ||
            z.y + z.height < viewMinY ||
            z.y > viewMaxY)
        ) {
          continue;
        }
        const span = z.width - 56;
        if (span <= 24) continue;
        g.lineStyle(1.3, 0xd8ebe8, 0.34);
        for (let r = 0; r < rows.length; r++) {
          const ry = z.y + z.height * rows[r]!;
          for (let k = 0; k < 3; k++) {
            const rawOff = (k * 175 + r * 52 + driftPhase * dir) % span;
            const off = rawOff < 0 ? rawOff + span : rawOff;
            const x0 = z.x + 14 + off;
            const x1 = Math.min(z.x + z.width - 14, x0 + 34);
            if (x1 > x0 + 8) {
              g.lineBetween(x0, ry, x1, ry);
            }
          }
        }

        // Subtle drifting pale-jade bamboo leaves riding the ink current (skipped on low quality; zero earcut)
        if (!isLow) {
          for (let l = 0; l < 2; l++) {
            const rawLeaf = (l * 265 + i * 97 + driftPhase * 0.72 * dir) % span;
            const leafOff = rawLeaf < 0 ? rawLeaf + span : rawLeaf;
            const lx = z.x + 22 + leafOff;
            const bob = motionReduced
              ? 0
              : Math.sin(this.renderTime * 1.6 + i * 2.1 + l * 3.0) * 3.5;
            const ly = z.y + z.height * (l === 0 ? 0.34 : 0.68) + bob;
            g.fillStyle(0x5da995, 0.44);
            g.fillRect(lx - 3.5, ly - 1.3, 7, 2.6);
            g.lineStyle(1.0, 0x1b3740, 0.42);
            g.lineBetween(lx - 4.5, ly + 0.5, lx + 4.5, ly - 0.5);
          }
        }
      } else if (z.kind === 'frost_glaze') {
        hasFrostGlaze = true;
        if (
          hasCamCull &&
          (z.x + z.width < viewMinX ||
            z.x > viewMaxX ||
            z.y + z.height < viewMinY ||
            z.y > viewMaxY)
        ) {
          continue;
        }
        if (!isLow) {
          const isVertical = z.height > z.width;
          const streakCount = this.graphicsQuality === 'medium' ? 2 : 3;
          if (isVertical) {
            const span = z.height - 64;
            if (span > 24) {
              for (let r = 0; r < rows.length; r++) {
                const sx = z.x + z.width * rows[r]!;
                for (let k = 0; k < streakCount; k++) {
                  const rawOff = (k * 240 + r * 74 + frostPhase * dir) % span;
                  const off = rawOff < 0 ? rawOff + span : rawOff;
                  const y0 = z.y + 16 + off;
                  const y1 = Math.min(z.y + z.height - 16, y0 + 38);
                  if (y1 > y0 + 8) {
                    g.lineStyle(1.4, 0x68c4d4, 0.42);
                    g.lineBetween(sx, y0, sx, y1);
                    g.lineStyle(1.0, 0xe8f9ff, 0.52);
                    g.lineBetween(sx + 1.5, y0 + 4, sx + 1.5, Math.max(y0 + 6, y1 - 10));
                  }
                }
              }
            }
          } else {
            const span = z.width - 64;
            if (span > 24) {
              for (let r = 0; r < rows.length; r++) {
                const sy = z.y + z.height * rows[r]!;
                for (let k = 0; k < streakCount; k++) {
                  const rawOff = (k * 145 + r * 48 + frostPhase * dir) % span;
                  const off = rawOff < 0 ? rawOff + span : rawOff;
                  const x0 = z.x + 16 + off;
                  const x1 = Math.min(z.x + z.width - 16, x0 + 36);
                  if (x1 > x0 + 8) {
                    g.lineStyle(1.4, 0x68c4d4, 0.42);
                    g.lineBetween(x0, sy, x1, sy);
                    g.lineStyle(1.0, 0xe8f9ff, 0.52);
                    g.lineBetween(x0 + 4, sy - 1.5, Math.max(x0 + 6, x1 - 10), sy - 1.5);
                  }
                }
              }
            }
          }
        }
      }
    }

    // Quality-capped footing ripples around grounded non-flying, non-leaping enemies in terrain zones
    const maxEnemyWade = hasShallowInk
      ? isLow
        ? 3
        : this.graphicsQuality === 'medium'
          ? 6
          : 10
      : 0;
    const maxEnemyFrost = hasFrostGlaze
      ? isLow
        ? 0
        : this.graphicsQuality === 'medium'
          ? 4
          : 8
      : 0;
    if (enemies && enemies.length > 0 && (maxEnemyWade > 0 || maxEnemyFrost > 0)) {
      let drawnEnemyWade = 0;
      let drawnEnemyFrost = 0;
      for (
        let i = 0;
        i < enemies.length &&
        (drawnEnemyWade < maxEnemyWade || drawnEnemyFrost < maxEnemyFrost);
        i++
      ) {
        const e = enemies[i]!;
        if (e.hp <= 0 || e.isBoss) continue;
        if (isFlyingEnemyKind(e.kind)) continue;
        if (e.kind === 'ink_frog' && e.aiState === 'charge') continue;
        if (
          hasCamCull &&
          (e.x + e.radius + 24 < viewMinX ||
            e.x - e.radius - 24 > viewMaxX ||
            e.y + e.radius + 24 < viewMinY ||
            e.y - e.radius - 24 > viewMaxY)
        ) {
          continue;
        }
        const zone = getTerrainZoneAt(e.x, e.y, this.arena);
        if (!zone) continue;

        if (zone.kind === 'shallow_ink') {
          if (drawnEnemyWade >= maxEnemyWade) continue;
          drawnEnemyWade += 1;
          const ep = motionReduced
            ? 0.45
            : (this.renderTime * 1.55 + (e.id % 7) * 0.14) % 1;
          const er = e.radius + 3 + ep * 10;
          g.lineStyle(1.3, 0xd8ebe8, (1 - ep) * 0.36);
          this.strokeRingFast(g, e.x, e.y, er, CIRCLE_LUT_8);
        } else if (zone.kind === 'frost_glaze') {
          if (drawnEnemyFrost >= maxEnemyFrost) continue;
          drawnEnemyFrost += 1;
          const ep = motionReduced
            ? 0.35
            : (this.renderTime * 2.1 + (e.id % 7) * 0.17) % 1;
          const er = e.radius + 3 + (motionReduced ? 3 : ep * 8);
          const ringAlpha = motionReduced ? 0.62 : (1 - ep * 0.45) * 0.62;
          g.lineStyle(1.5, 0x68c4d4, ringAlpha);
          this.strokeRingFast(g, e.x, e.y, er, CIRCLE_LUT_8);
          const spdSq = e.vx * e.vx + e.vy * e.vy;
          let nx: number;
          let ny: number;
          if (Number.isFinite(spdSq) && spdSq > 25) {
            const inv = 1 / Math.sqrt(spdSq);
            nx = e.vx * inv;
            ny = e.vy * inv;
          } else {
            const fa = Number.isFinite(e.facingAngle) ? e.facingAngle : 0;
            nx = Math.cos(fa);
            ny = Math.sin(fa);
          }
          const wakeIn = e.radius + 2;
          const wakeOut = e.radius + (motionReduced ? 11 : 10 + ep * 5);
          g.lineStyle(1.4, 0xe6f8ff, ringAlpha * 0.92);
          g.lineBetween(
            e.x - nx * wakeIn,
            e.y - ny * wakeIn,
            e.x - nx * wakeOut,
            e.y - ny * wakeOut,
          );
        }
      }
    }

    // Subtle footing cues at player's feet while walking in shallow ink water or frost-glaze speed lanes
    if (player && player.dashActiveTimer <= 0) {
      const playerZone = getTerrainZoneAt(player.x, player.y, this.arena);
      if (playerZone?.kind === 'shallow_ink') {
        const pulse = motionReduced ? 0.5 : (this.renderTime * 1.8) % 1;
        const r1 = player.radius + 4 + pulse * 14;
        const alpha1 = (1 - pulse) * 0.45;
        g.lineStyle(1.6, 0xdcece9, alpha1);
        this.strokeRingFast(g, player.x, player.y, r1, CIRCLE_LUT_16);
        const pulse2 = (pulse + 0.5) % 1;
        const r2 = player.radius + 4 + pulse2 * 14;
        g.lineStyle(1.2, 0x2b505a, (1 - pulse2) * 0.42);
        this.strokeRingFast(g, player.x, player.y, r2, CIRCLE_LUT_16);
      } else if (playerZone?.kind === 'frost_glaze') {
        const pulse = motionReduced ? 0.35 : (this.renderTime * 2.2) % 1;
        const r1 = player.radius + 4 + (motionReduced ? 3 : pulse * 11);
        const ringAlpha = motionReduced ? 0.62 : (1 - pulse * 0.4) * 0.62;
        g.lineStyle(1.8, 0x68c4d4, ringAlpha);
        this.strokeRingFast(
          g,
          player.x,
          player.y,
          r1,
          isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16,
        );
        const spdSq = player.vx * player.vx + player.vy * player.vy;
        let nx: number;
        let ny: number;
        if (Number.isFinite(spdSq) && spdSq > 25) {
          const inv = 1 / Math.sqrt(spdSq);
          nx = player.vx * inv;
          ny = player.vy * inv;
        } else {
          const a = Number.isFinite(this.lastPlayerMoveAngle)
            ? this.lastPlayerMoveAngle
            : Math.atan2(player.facingY || 0, player.facingX || 1);
          nx = Math.cos(a);
          ny = Math.sin(a);
        }
        const wakeIn = player.radius + 3;
        const wakeOut = player.radius + (motionReduced ? 15 : 14 + pulse * 7);
        const wakeAlpha = motionReduced ? 0.72 : (1 - pulse * 0.35) * 0.72;
        g.lineStyle(1.6, 0xe6f8ff, wakeAlpha);
        g.lineBetween(
          player.x - nx * wakeIn,
          player.y - ny * wakeIn,
          player.x - nx * wakeOut,
          player.y - ny * wakeOut,
        );
        if (!isLow) {
          const perpX = -ny * 7.5;
          const perpY = nx * 7.5;
          g.lineStyle(1.2, 0x68c4d4, wakeAlpha * 0.72);
          g.lineBetween(
            player.x + perpX - nx * (wakeIn + 1),
            player.y + perpY - ny * (wakeIn + 1),
            player.x + perpX - nx * (wakeOut - 3),
            player.y + perpY - ny * (wakeOut - 3),
          );
          g.lineBetween(
            player.x - perpX - nx * (wakeIn + 1),
            player.y - perpY - ny * (wakeIn + 1),
            player.x - perpX - nx * (wakeOut - 3),
            player.y - perpY - ny * (wakeOut - 3),
          );
        }
      }
    }
  }

  /**
   * Subtle, low-contrast Sumi-e ambient particles unique to each milestone Boss
   * (N7 Paper Judge tumbling talisman slips, N14 Thousand Lantern rising gold cinders,
   * N20 Ink Sea Lord sweeping abyssal storm streaks). Zero earcut, zero allocations,
   * frustum-culled, skipped on low quality, and frozen cleanly on reduceScreenMotion.
   */
  private drawBossAmbientAtmosphere(
    g: Phaser.GameObjects.Graphics,
    boss: BossStateSnapshot,
    viewMinX: number,
    viewMaxX: number,
    viewMinY: number,
    viewMaxY: number,
  ): void {
    const count = this.graphicsQuality === 'medium' ? 7 : 12;
    const inset = this.arena.wallInset + 24;
    const spanX = Math.max(120, this.arena.width - inset * 2);
    const spanY = Math.max(120, this.arena.height - inset * 2);
    const motionReduced = this.isMotionReduced();
    const t = motionReduced ? 0 : this.renderTime;
    const phase = boss.phase ?? 1;

    if (boss.bossId === 'paper_judge') {
      // N7 「落纸墨符」: tumbling pale xuan-paper judicial slips drifting diagonally
      const speedMult = phase >= 2 ? 1.35 : 1.0;
      for (let i = 0; i < count; i++) {
        const seedX = ((i * 271 + 93) % 1000) / 1000;
        const seedY = ((i * 419 + 157) % 1000) / 1000;
        const rawX = (seedX * spanX - t * (34 + (i % 4) * 8) * speedMult) % spanX;
        const rawY = (seedY * spanY + t * (22 + (i % 3) * 7) * speedMult) % spanY;
        const x = inset + (rawX < 0 ? rawX + spanX : rawX);
        const y = inset + (rawY < 0 ? rawY + spanY : rawY);
        if (x < viewMinX || x > viewMaxX || y < viewMinY || y > viewMaxY) continue;
        const sway = motionReduced ? 0 : Math.sin(t * 2.4 + i * 1.7) * 5;
        const px = x + sway;
        const py = y;
        g.fillStyle(0xf4ebd6, 0.58);
        g.fillRect(px - 4.5, py - 2.2, 9, 4.4);
        g.lineStyle(1.0, PALETTE.inkBlack, 0.36);
        g.lineBetween(px - 4.5, py - 2.2, px + 4.5, py - 2.2);
        g.fillStyle(0x8c3b2b, 0.42);
        g.fillRect(px - 1.0, py - 1.0, 2.0, 2.0);
      }
    } else if (boss.bossId === 'thousand_lantern_pavilion') {
      // N14 「千灯升烬」: warm golden lantern cinders drifting upward with gentle sway
      const speedMult = phase >= 2 ? 1.35 : 1.0;
      for (let i = 0; i < count; i++) {
        const seedX = ((i * 313 + 71) % 1000) / 1000;
        const seedY = ((i * 547 + 211) % 1000) / 1000;
        const rawY = (seedY * spanY - t * (28 + (i % 4) * 9) * speedMult) % spanY;
        const sway = motionReduced ? 0 : Math.sin(t * 2.1 + i * 1.9) * 14;
        const x = inset + seedX * spanX + sway;
        const y = inset + (rawY < 0 ? rawY + spanY : rawY);
        if (x < viewMinX || x > viewMaxX || y < viewMinY || y > viewMaxY) continue;
        const twinkle = motionReduced ? 0.85 : 0.65 + 0.35 * Math.sin(t * 6.0 + i * 2.3);
        g.lineStyle(1.1, PALETTE.lanternWarm, 0.28 * twinkle);
        g.lineBetween(x, y + 2, x - sway * 0.12, y + 10);
        g.fillStyle(PALETTE.lanternWarm, 0.54 * twinkle);
        g.fillRect(x - 1.8, y - 1.8, 3.6, 3.6);
        g.fillStyle(0xfff3d0, 0.78 * twinkle);
        g.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
      }
    } else if (boss.bossId === 'ink_sea_lord') {
      // N20 「墨海狂岚」: sweeping abyssal ink-wind streaks & pale foam flecks escalating across P1 -> P2 -> P3
      const speedMult = phase >= 3 ? 1.75 : phase === 2 ? 1.35 : 1.0;
      for (let i = 0; i < count; i++) {
        const seedX = ((i * 389 + 47) % 1000) / 1000;
        const seedY = ((i * 613 + 131) % 1000) / 1000;
        const rawX = (seedX * spanX - t * (96 + (i % 4) * 20) * speedMult) % spanX;
        const rawY = (seedY * spanY + t * (28 + (i % 3) * 8) * speedMult) % spanY;
        const x = inset + (rawX < 0 ? rawX + spanX : rawX);
        const y = inset + (rawY < 0 ? rawY + spanY : rawY);
        if (x < viewMinX || x > viewMaxX || y < viewMinY || y > viewMaxY) continue;
        const len = 32 + (i % 3) * 11;
        g.lineStyle(1.5, 0x1b2b34, 0.34);
        g.lineBetween(x, y, x + len, y - len * 0.28);
        if (i % 2 === 0) {
          g.fillStyle(0xdce8e6, 0.46);
          g.fillRect(x - 1.6, y - 1.0, 3.2, 2.0);
        }
      }
    }
  }

  /**
   * Seven-Walker signature Sumi-e dash launch sigil & directional wake (zero earcut, zero allocations,
   * strictly §7-safe non-danger colors, simplified cleanly on low quality and dampened under reduceScreenMotion).
   */
  private drawWalkerDashSignature(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
  ): void {
    const fade = clamp(
      this.walkerDashBurstTimer / ArenaRenderer.WALKER_DASH_BURST_DURATION,
      0,
      1,
    );
    if (fade <= 0.02) return;

    const progress = 1 - fade;
    const isLow = this.graphicsQuality === 'low';
    const reduced = this.isMotionReduced();
    const ox = this.walkerDashOriginX;
    const oy = this.walkerDashOriginY;
    const px = player.x;
    const py = player.y;
    const dx = px - ox;
    const dy = py - oy;
    const dist = Math.hypot(dx, dy);
    const angle = dist > 4 ? Math.atan2(dy, dx) : this.walkerDashAngle;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;
    const wStyle = this.currentWalkerStyle;
    const spreadScale = reduced ? 0.6 : 1;

    switch (wStyle.ambientMotif) {
      case 'scroll_ash': {
        // Book Burner (焚书人): charred walnut ring + warm-amber burnt parchment ash slips
        g.lineStyle(2.0 * fade + 0.5, wStyle.ambientColor, 0.72 * fade);
        this.strokeRingFast(g, ox, oy, 14 + progress * 22 * spreadScale, CIRCLE_LUT_8);
        const slips = isLow ? 2 : 5;
        for (let i = 0; i < slips; i++) {
          const frac = (i + 0.5) / slips;
          const side = i % 2 === 0 ? 1 : -1;
          const sx = ox + dx * frac + perpX * side * (6 + progress * 14 * spreadScale);
          const sy = oy + dy * frac + perpY * side * (6 + progress * 14 * spreadScale);
          g.fillStyle(i % 2 === 0 ? wStyle.ambientColor : wStyle.afterimageTint, 0.78 * fade);
          g.fillRect(sx - 3.5, sy - 1.8, 7, 3.6);
        }
        break;
      }

      case 'frost_petals': {
        // Frost Wanderer (霜行客): 6-ray crystalline snowflake bloom at launch + pale frost-cyan ring
        const starR = 14 + progress * 22 * spreadScale;
        g.lineStyle(1.8 * fade + 0.5, 0x68b8c9, 0.85 * fade);
        this.strokeRingFast(g, ox, oy, starR * 0.78, CIRCLE_LUT_6);
        const rays = isLow ? 2 : 3;
        g.lineStyle(1.7, 0xdbf4fa, 0.88 * fade);
        for (let k = 0; k < rays; k++) {
          const a = angle + (k / rays) * Math.PI;
          const rx = Math.cos(a) * starR;
          const ry = Math.sin(a) * starR;
          g.lineBetween(ox - rx, oy - ry, ox + rx, oy + ry);
        }
        break;
      }

      case 'thunder_beads': {
        // Thunder Disciple (雷门弟子): jagged golden-lightning zigzag bolt snapping from launch to player
        const segs = isLow ? 2 : 3;
        const amp = (reduced ? 5 : 10) * fade;
        let prevX = ox;
        let prevY = oy;
        g.lineStyle(2.6 * fade + 0.6, wStyle.glowTint, 0.92 * fade);
        for (let s = 1; s <= segs; s++) {
          const frac = s / segs;
          const jitter = s === segs ? 0 : (s % 2 === 0 ? -amp : amp);
          const nx = ox + dx * frac + perpX * jitter;
          const ny = oy + dy * frac + perpY * jitter;
          g.lineBetween(prevX, prevY, nx, ny);
          prevX = nx;
          prevY = ny;
        }
        if (!isLow) {
          g.lineStyle(1.2, 0xfff5c0, 0.85 * fade);
          g.lineBetween(ox, oy, px, py);
        }
        break;
      }

      case 'shadow_ribbons': {
        // Faceless Actor (无面伶人): twin sweeping plum-violet silk water-sleeve ribbons
        const ribbonCount = isLow ? 1 : 2;
        for (let r = 0; r < ribbonCount; r++) {
          const side = r === 0 ? 1 : -1;
          const midWave = side * (10 + progress * 10 * spreadScale);
          const mx = ox + dx * 0.5 + perpX * midWave;
          const my = oy + dy * 0.5 + perpY * midWave;
          g.lineStyle(r === 0 ? 2.4 : 1.7, r === 0 ? wStyle.glowTint : wStyle.afterimageTint, 0.82 * fade);
          g.lineBetween(ox, oy, mx, my);
          g.lineBetween(mx, my, px, py);
        }
        break;
      }

      case 'coin_pips': {
        // Gambler (赌徒): 3 spinning antique-brass square-hole coins scattering along dash wake
        const coins = isLow ? 2 : 3;
        for (let c = 0; c < coins; c++) {
          const frac = (c + 0.4) / coins;
          const side = c === 1 ? -1 : 1;
          const cx = ox + dx * frac + perpX * side * (7 + progress * 12 * spreadScale);
          const cy = oy + dy * frac + perpY * side * (7 + progress * 12 * spreadScale);
          g.lineStyle(1.8, wStyle.glowTint, 0.9 * fade);
          this.strokeRingFast(g, cx, cy, 5.2, CIRCLE_LUT_6);
          if (!isLow) {
            g.fillStyle(0xfff1c4, 0.85 * fade);
            g.fillRect(cx - 1.4, cy - 1.4, 2.8, 2.8);
          }
        }
        break;
      }

      case 'formation_glyphs': {
        // Formation Master (阵图师): pine-jade octagonal compass launch seal + 4 cardinal ticks
        const sealR = 16 + progress * 18 * spreadScale;
        g.lineStyle(2.2 * fade + 0.5, wStyle.glowTint, 0.88 * fade);
        this.strokeRingFast(g, ox, oy, sealR, CIRCLE_LUT_8);
        if (!isLow) {
          g.lineStyle(1.5, 0xd8b15a, 0.86 * fade);
          for (let k = 0; k < 4; k++) {
            const a = angle + k * (Math.PI * 0.5);
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            g.lineBetween(
              ox + ca * (sealR - 4),
              oy + sa * (sealR - 4),
              ox + ca * (sealR + 5),
              oy + sa * (sealR + 5),
            );
          }
        }
        break;
      }

      default: {
        // Lantern Bearer (提灯人): warm candle-gold expanding launch halo + 4 radial spark needles
        const haloR = 14 + progress * 20 * spreadScale;
        g.lineStyle(2.0 * fade + 0.5, wStyle.glowTint, 0.84 * fade);
        this.strokeRingFast(g, ox, oy, haloR, CIRCLE_LUT_8);
        if (!isLow) {
          g.lineStyle(1.5, 0xfff3d0, 0.86 * fade);
          for (let k = 0; k < 4; k++) {
            const a = angle + Math.PI * 0.25 + k * (Math.PI * 0.5);
            const ca = Math.cos(a);
            const sa = Math.sin(a);
            g.lineBetween(
              ox + ca * (haloR - 2),
              oy + sa * (haloR - 2),
              ox + ca * (haloR + 7),
              oy + sa * (haloR + 7),
            );
          }
        }
        break;
      }
    }
  }

  /**
   * Detect newly grazed enemy projectiles within 24px of player perimeter (or skimmed during dash i-frames)
   * with zero per-frame allocations.
   */
  private updateBulletGraze(
    projectiles: readonly ProjectileEntity[],
    player: Readonly<PlayerState>,
    phase: GamePhase,
    dt: number,
  ): void {
    if (this.grazeGlintTimer > 0) {
      this.grazeGlintTimer = Math.max(0, this.grazeGlintTimer - dt);
    }
    if (phase !== 'combat' || player.hp <= 0 || projectiles.length === 0) {
      if (this.seenGrazedProjectileIds.size > 0) this.seenGrazedProjectileIds.clear();
      if (this.activeGrazedProjectileIds.size > 0) this.activeGrazedProjectileIds.clear();
      return;
    }

    const isDashing = player.dashActiveTimer > 0;
    const isHurt = player.hurtTimer > 0;
    this.activeGrazedProjectileIds.clear();
    let bestAngle = 0;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let triggered = false;
    let triggeredDash = false;

    for (let i = 0; i < projectiles.length; i++) {
      const proj = projectiles[i]!;
      if (proj.owner !== 'enemy') continue;
      const contactR = player.radius + proj.radius;
      const grazeR = contactR + 24;
      const dx = proj.x - player.x;
      const dy = proj.y - player.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > grazeR * grazeR) continue;
      if (!isDashing && distSq <= contactR * contactR) continue;

      this.activeGrazedProjectileIds.add(proj.id);
      if (!this.seenGrazedProjectileIds.has(proj.id)) {
        this.seenGrazedProjectileIds.add(proj.id);
        if (!isHurt) {
          triggered = true;
          triggeredDash = triggeredDash || isDashing;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestAngle = Math.atan2(dy, dx);
          }
        }
      }
    }

    if (this.seenGrazedProjectileIds.size > 0) {
      for (const id of this.seenGrazedProjectileIds) {
        if (!this.activeGrazedProjectileIds.has(id)) {
          this.seenGrazedProjectileIds.delete(id);
        }
      }
    }

    if (triggered) {
      this.grazeGlintTimer = ArenaRenderer.GRAZE_GLINT_DURATION;
      this.grazeGlintAngle = bestAngle;
      this.grazeGlintDashThrough = triggeredDash;
      if (
        this.graphicsQuality !== 'low' &&
        !this.isMotionReduced() &&
        this.activeSplatCount < this.splatPool.length * 0.75
      ) {
        const gx = player.x + Math.cos(bestAngle) * (player.radius + 9);
        const gy = player.y + Math.sin(bestAngle) * (player.radius + 9);
        this.spawnInkBurst(
          gx,
          gy,
          triggeredDash ? 3 : 2,
          triggeredDash ? PALETTE.lanternWarm : 0xdbf4fa,
          135,
          0.42,
        );
      }
    }
  }

  /** Crisp silver-jade / warm-gold crescent graze glint on diegeticGraphics (zero earcut, §7-safe). */
  private drawBulletGrazeGlint(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
  ): void {
    const fade = clamp(
      this.grazeGlintTimer / ArenaRenderer.GRAZE_GLINT_DURATION,
      0,
      1,
    );
    if (fade <= 0.02) return;

    const inv = 1 - fade;
    const isLow = this.graphicsQuality === 'low';
    const reduced = this.isMotionReduced();
    const angle = this.grazeGlintAngle;
    const arcR = player.radius + 12 + inv * (reduced ? 3 : 8);
    const halfSpan = 0.62;
    // High-contrast Sumi-e ink-teal / antique-gold blade glint legible against warm rice paper & lantern aura (§7-safe)
    const primaryColor = this.grazeGlintDashThrough ? 0xc98a22 : 0x1f6e78;
    const gleamColor = this.grazeGlintDashThrough ? 0xffe49a : 0x68c4d4;

    g.lineStyle(3.0 * fade + 0.8, primaryColor, 0.94 * fade);
    this.drawArcFast(g, player.x, player.y, arcR, angle - halfSpan, angle + halfSpan, 4);

    if (!isLow) {
      const gx = player.x + Math.cos(angle) * arcR;
      const gy = player.y + Math.sin(angle) * arcR;
      const cross = 4.6 + fade * 4.2;
      g.lineStyle(1.6, primaryColor, 0.9 * fade);
      g.lineBetween(gx - cross, gy, gx + cross, gy);
      g.lineBetween(gx, gy - cross, gx, gy + cross);
      g.fillStyle(gleamColor, 0.94 * fade);
      this.fillDiamondFast(g, gx, gy, 2.8 * fade + 1.0);

      if (this.grazeGlintDashThrough) {
        g.lineStyle(1.8, 0x1f6e78, 0.78 * fade);
        this.drawArcFast(
          g,
          player.x,
          player.y,
          arcR + 4.5,
          angle - halfSpan * 0.78,
          angle + halfSpan * 0.78,
          3,
        );
      }
    }
  }

  /** §7-safe elemental accent for player diegetic card cues (never danger vermilion #C8412D). */
  private resolveSafeDiegeticCardColor(element: ElementType | undefined): number {
    if (element === 'ember') return 0xd88c28;
    return element ? (ELEMENT_COLORS[element] ?? PALETTE.lanternWarm) : PALETTE.lanternWarm;
  }

  /** Inward-contracting antique-gold spirit convergence ring & streak ticks when absorbing ink drops (zero earcut, §7-safe). */
  private drawInkAbsorbLanternPulse(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
  ): void {
    const fade = clamp(
      this.inkAbsorbGlowTimer / ArenaRenderer.INK_ABSORB_GLOW_DURATION,
      0,
      1,
    );
    if (fade <= 0.02) return;

    const inv = 1 - fade;
    const isLow = this.graphicsQuality === 'low';
    const reduced = this.isMotionReduced();
    const px = player.x;
    const py = player.y;
    const streakBoost = Math.min(1, Math.max(0, (this.inkAbsorbStreak - 1) / 4));
    const contractR = reduced
      ? player.radius + 14
      : player.radius + 21 - inv * 11;

    g.lineStyle(
      isLow ? 1.8 : 2.1 * fade + 0.8 + streakBoost * 0.6,
      0xc98a22,
      (isLow ? 0.58 : 0.76 + streakBoost * 0.14) * fade,
    );
    this.strokeRingFast(g, px, py, contractR, CIRCLE_LUT_16);

    if (!isLow && this.inkAbsorbStreak >= 3) {
      const innerR = player.radius + 10.5;
      g.lineStyle(1.6, PALETTE.lanternWarm, 0.82 * fade);
      this.strokeRingFast(g, px, py, innerR, CIRCLE_LUT_12);

      const baseAngle = reduced ? 0 : (this.inkAbsorbStreak - 3) * 0.28 + inv * 0.25;
      const tickOuter = contractR + 5.5;
      const tickInner = Math.max(innerR + 1.5, contractR - 2.5);
      for (let i = 0; i < 4; i++) {
        const a = baseAngle + i * (Math.PI * 0.5);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        g.lineStyle(1.7, 0xc98a22, 0.86 * fade);
        g.lineBetween(
          px + ca * tickOuter,
          py + sa * tickOuter,
          px + ca * tickInner,
          py + sa * tickInner,
        );
        if (this.inkAbsorbStreak >= 4) {
          g.fillStyle(PALETTE.lanternWarm, 0.9 * fade);
          this.fillDiamondFast(
            g,
            px + ca * (tickOuter + 2),
            py + sa * (tickOuter + 2),
            2.1 * fade + 0.7,
          );
        }
      }
    }
  }

  /** Feather-light rising parchment talisman slip glint when drawing a live combat card (zero earcut, §7-safe). */
  private drawCardDrawSlipGlint(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
  ): void {
    const fade = clamp(
      this.cardDrawGlintTimer / ArenaRenderer.CARD_DRAW_GLINT_DURATION,
      0,
      1,
    );
    if (fade <= 0.02) return;

    const inv = 1 - fade;
    const reduced = this.isMotionReduced();
    const cx = player.x - player.radius - 13;
    const cy = player.y - 7 - inv * (reduced ? 3 : 10);
    const w = 8;
    const h = 12;

    g.lineStyle(1.6, 0x2b241d, 0.76 * fade);
    g.strokeRect(cx - w * 0.5, cy - h * 0.5, w, h);
    g.lineStyle(1.2, this.cardDrawAccentColor, 0.85 * fade);
    g.lineBetween(cx - 2.2, cy - 2.4, cx + 2.2, cy - 2.4);
    g.fillStyle(this.cardDrawAccentColor, 0.9 * fade);
    this.fillDiamondFast(g, cx, cy + 1.4, 2.0 * fade + 0.6);
  }

  /** Rising charred parchment burn-out cue (or empowered ink-teal ink_seal discharge cue) beside player (zero earcut, §7-safe). */
  private drawCardBurnoutAshCues(
    g: Phaser.GameObjects.Graphics,
    player: Readonly<PlayerState>,
  ): void {
    const fade = clamp(
      this.cardBurnoutTimer / ArenaRenderer.CARD_BURNOUT_VFX_DURATION,
      0,
      1,
    );
    if (fade <= 0.02) return;

    const inv = 1 - fade;
    const isLow = this.graphicsQuality === 'low';
    const reduced = this.isMotionReduced();
    const cx = player.x + player.radius + 14;
    const cy = player.y - 10 - inv * (reduced ? 4 : 18);
    const w = 11;
    const h = 15;

    if (this.cardBurnoutWasInkSeal) {
      g.lineStyle(2.0, 0x1f6e78, 0.92 * fade);
      g.strokeRect(cx - w * 0.5, cy - h * 0.5, w, h);
      g.lineStyle(1.3, 0x68c4d4, 0.88 * fade);
      g.strokeRect(cx - w * 0.34, cy - h * 0.34, w * 0.68, h * 0.68);
      g.fillStyle(0x68c4d4, 0.94 * fade);
      this.fillDiamondFast(g, cx, cy, 2.6 * fade + 0.8);

      if (!isLow) {
        const pulseR = 9 + inv * (reduced ? 4 : 11);
        g.lineStyle(1.7, 0x1f6e78, 0.78 * fade);
        this.strokeRingFast(g, cx, cy, pulseR, CIRCLE_LUT_12);
        for (let i = 0; i < 3; i++) {
          const drift = inv * (reduced ? 3 : 10 + i * 4);
          const ax = cx + (i - 1) * 6.5 + drift * 0.45;
          const ay = cy - 7 - i * 3.5 - drift * 0.7;
          g.fillStyle(i === 1 ? 0x68c4d4 : 0x1f6e78, 0.85 * fade);
          this.fillDiamondFast(g, ax, ay, (2.2 - i * 0.25) * fade + 0.6);
        }
      }
      return;
    }

    // Normal hand-overflow burn-out: charred sepia talisman + antique gold scorch rim + rising soot flecks (ZERO red!)
    g.lineStyle(2.0, 0x3a2e25, 0.9 * fade);
    g.strokeRect(cx - w * 0.5, cy - h * 0.5, w, h);
    g.lineStyle(1.4, 0xc98a22, 0.84 * fade);
    g.lineBetween(cx - w * 0.38, cy + h * 0.22, cx + w * 0.38, cy - h * 0.32);

    if (!isLow) {
      g.lineStyle(1.2, this.cardBurnoutElemColor, 0.78 * fade);
      g.strokeRect(cx - w * 0.34, cy - h * 0.34, w * 0.68, h * 0.68);
      for (let i = 0; i < 3; i++) {
        const drift = inv * (reduced ? 3 : 11 + i * 4.5);
        const ax = cx + (i - 1) * 5.5 + drift * 0.55;
        const ay = cy - 7 - i * 3.8 - drift * 0.75;
        g.fillStyle(i === 1 ? 0xc98a22 : 0x3a2e25, 0.84 * fade);
        this.fillDiamondFast(g, ax, ay, (2.3 - i * 0.3) * fade + 0.5);
      }
    }
  }

  /** Fifth-watch dawn perimeter shimmer during the final 5s of non-Boss nights (zero earcut, §7-safe antique & lantern gold). */
  private drawDawnHorizonGlow(
    g: Phaser.GameObjects.Graphics,
    nightTimeRemaining: number,
  ): void {
    const urgency = clamp((5 - nightTimeRemaining) / 5, 0, 1);
    const reduced = this.isMotionReduced();
    const frac = nightTimeRemaining - Math.floor(nightTimeRemaining);
    const beat = reduced ? 0.25 : Math.pow(clamp(frac, 0, 1), 2.2);

    const inset = this.arena.wallInset + 5;
    const w = this.arena.width - inset * 2;
    const h = this.arena.height - inset * 2;
    if (w <= 4 || h <= 4) return;

    g.lineStyle(2.4 + urgency * 2.2, 0xc98a22, 0.14 + urgency * 0.22 + beat * 0.14);
    g.strokeRect(inset, inset, w, h);

    const innerInset = inset + 6;
    const iw = this.arena.width - innerInset * 2;
    const ih = this.arena.height - innerInset * 2;
    if (iw > 4 && ih > 4) {
      g.lineStyle(1.6 + urgency * 1.4, PALETTE.lanternWarm, 0.12 + urgency * 0.2 + beat * 0.16);
      g.strokeRect(innerInset, innerInset, iw, ih);
    }
  }

  /** Expanding candle-gold concentric rings & cardinal rays when a night is cleared (zero earcut, §7-safe). */
  private drawNightClearDawnPulse(g: Phaser.GameObjects.Graphics): void {
    const progress = clamp(
      1 - this.nightClearDawnTimer / ArenaRenderer.NIGHT_CLEAR_DAWN_DURATION,
      0,
      1,
    );
    const fade = 1 - progress;
    if (fade <= 0.02) return;

    const easeOut = 1 - fade * fade;
    const reduced = this.isMotionReduced();
    const cx = this.nightClearDawnX;
    const cy = this.nightClearDawnY;
    const primaryR = 26 + easeOut * (reduced ? 120 : 260);

    g.lineStyle(4.2 * fade + 1.0, 0xc98a22, 0.82 * fade);
    this.strokeRingFast(g, cx, cy, primaryR);

    if (this.graphicsQuality !== 'low') {
      g.lineStyle(2.6 * fade + 0.8, PALETTE.lanternWarm, 0.68 * fade);
      this.strokeRingFast(g, cx, cy, primaryR * 0.74);

      const rayIn = primaryR * 0.84;
      const rayOut = primaryR * 1.08;
      g.lineStyle(1.6, 0xc98a22, 0.58 * fade);
      g.lineBetween(cx, cy - rayIn, cx, cy - rayOut);
      g.lineBetween(cx, cy + rayIn, cx, cy + rayOut);
      g.lineBetween(cx - rayIn, cy, cx - rayOut, cy);
      g.lineBetween(cx + rayIn, cy, cx + rayOut, cy);
    }
  }

  /**
   * Zero-earcut ceremonial lantern-ignition halo around the player when a new night begins
   * (strictly §7-safe warm lantern/antique gold, zero danger vermilion, honors motionReduced & low quality).
   */
  private drawNightStartIgniteHalo(
    g: Phaser.GameObjects.Graphics,
    px: number,
    py: number,
  ): void {
    if (
      this.nightStartIgniteTimer <= 0 ||
      !Number.isFinite(px) ||
      !Number.isFinite(py)
    ) {
      return;
    }

    const t = clamp(
      1 - this.nightStartIgniteTimer / ArenaRenderer.NIGHT_START_IGNITE_DURATION,
      0,
      1,
    );
    const fade = Math.sin(t * Math.PI);
    if (fade <= 0.005) return;

    const isLow = this.graphicsQuality === 'low';
    const ringLut = isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_24;
    const reduced = this.isMotionReduced();

    if (reduced) {
      const curR = 48;
      g.lineStyle(2.4, PALETTE.lanternWarm, fade * 0.48);
      this.strokeRingFast(g, px, py, curR, ringLut);
      if (!isLow && this.nightStartIgniteIsBoss) {
        g.lineStyle(1.6, 0xc89a3e, fade * 0.42);
        this.strokeRingFast(g, px, py, curR + 10, ringLut);
      }
      return;
    }

    const invT = 1 - t;
    const easeOut = 1 - invT * invT * invT;
    const curR = 26 + easeOut * 66;

    // Primary expanding lantern-warm ignition ring (all quality tiers)
    g.lineStyle(2.8 * fade + 0.8, PALETTE.lanternWarm, fade * 0.82);
    this.strokeRingFast(g, px, py, curR, ringLut);

    if (!isLow) {
      // Inner luminous ivory-gold harmonic ring
      g.lineStyle(1.6 * fade + 0.5, 0xfff3d6, fade * 0.72);
      this.strokeRingFast(g, px, py, curR * 0.68, CIRCLE_LUT_16);

      // Subtle antique-gold outer ceremonial ring on Boss nights (strictly §7-safe, zero danger red)
      if (this.nightStartIgniteIsBoss) {
        g.lineStyle(2.0 * fade + 0.6, 0xc89a3e, fade * 0.68);
        this.strokeRingFast(g, px, py, curR * 1.18, ringLut);
      }

      // 4 cardinal warm-gold ignition ticks
      const tickRot = t * 0.22;
      const tickIn = curR * 0.82;
      const tickOut = curR * 1.14;
      g.lineStyle(1.8 * fade + 0.4, PALETTE.lanternWarm, fade * 0.78);
      for (let k = 0; k < 4; k++) {
        const a = tickRot + k * (Math.PI * 0.5);
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        g.lineBetween(
          px + cos * tickIn,
          py + sin * tickIn,
          px + cos * tickOut,
          py + sin * tickOut,
        );
      }
    }
  }

  private drawSpellEffect(
    g: Phaser.GameObjects.Graphics,
    fx: SpellVisualEffect,
  ): void {
    const t = clamp(1 - fx.timer / fx.duration, 0, 1);
    const fade = Math.pow(1 - t, 1.35);
    if (fade <= 0.01) return;

    if (!fx.fusionType) {
      switch (fx.element) {
        case 'thunder':
          if (fx.chainPoints.length >= 2) {
            this.drawCalligraphicLightning(
              g,
              fx.chainPoints,
              fx.id,
              ELEMENT_COLORS.thunder,
              fade,
            );
          }
          break;
        case 'ember':
          this.drawEmberFlameBurst(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
          break;
        case 'frost':
          this.drawFrostWeb(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
          break;
        case 'shadow':
          this.drawShadowVortex(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
          break;
      }
      return;
    }

    if (!isValidFusionType(fx.fusionType)) return;
    const fusionMeta = FUSION_META[fx.fusionType];
    const elements = fusionMeta.elements;
    const hasEmber = elements[0] === 'ember' || elements[1] === 'ember';
    const hasFrost = elements[0] === 'frost' || elements[1] === 'frost';
    const hasThunder = elements[0] === 'thunder' || elements[1] === 'thunder';
    const hasShadow = elements[0] === 'shadow' || elements[1] === 'shadow';

    // 1. Thunder: jagged calligraphic lightning polyline connecting chained targets
    if (hasThunder && fx.chainPoints.length >= 2) {
      const boltColor = hasShadow ? ELEMENT_COLORS.shadow : ELEMENT_COLORS.thunder;
      this.drawCalligraphicLightning(g, fx.chainPoints, fx.id, boltColor, fade);

      // Per-hop fusion bursts (ember_thunder fire+corona / frost_thunder ice+shatter / thunder_shadow eclipse+slash).
      // Pass fx.radius directly because drawEmberFlameBurst / drawFrostWeb / drawShadowVortex already perform
      // the single easeOut time expansion (0.28 + 0.72 * easeOut) -> 1:1 visual/hitbox alignment!
      const hopR = fx.radius;
      const maxFullHopBursts =
        this.graphicsQuality === 'high'
          ? 3
          : this.graphicsQuality === 'medium'
            ? 2
            : 1;
      for (let i = 1; i < fx.chainPoints.length; i++) {
        const pt = fx.chainPoints[i];
        if (i <= maxFullHopBursts) {
          if (hasEmber) {
            this.drawEmberFlameBurst(g, pt.x, pt.y, hopR, t, fade * 0.9, fx.id + i);
          }
          if (hasFrost) {
            this.drawFrostWeb(g, pt.x, pt.y, hopR, t, fade * 0.9, fx.id + i);
          }
          if (hasShadow) {
            this.drawShadowVortex(g, pt.x, pt.y, hopR, t, fade * 0.9, fx.id + i);
          }
          this.drawFusionSignatureOverlay(
            g,
            fx.fusionType,
            pt.x,
            pt.y,
            hopR,
            t,
            fade * 0.95,
            fx.id + i,
          );
        } else {
          // Compact ring burst on deep chain hops to avoid 6,000+ Graphics command spikes under dense swarms
          const compactR = hopR * (0.28 + 0.72 * (1 - (1 - t) * (1 - t)));
          if (hasEmber) {
            g.fillStyle(EMBER_CINNABAR_FILL, fade * 0.34);
            this.fillDiscFast(g, pt.x, pt.y, compactR * 0.7, CIRCLE_LUT_8);
            g.fillStyle(PALETTE.lanternWarm, fade * 0.72);
            this.fillDiamondFast(g, pt.x, pt.y, compactR * 0.36);
          }
          if (hasFrost) {
            g.lineStyle(2.2, ELEMENT_COLORS.frost, fade * 0.82);
            this.strokeRingFast(g, pt.x, pt.y, compactR * 0.82, CIRCLE_LUT_8);
          }
          if (hasShadow) {
            g.fillStyle(PALETTE.inkBlack, fade * 0.42);
            this.fillDiscFast(g, pt.x, pt.y, compactR * 0.52, CIRCLE_LUT_8);
            g.lineStyle(2.2, ELEMENT_COLORS.shadow, fade * 0.86);
            this.strokeRingFast(g, pt.x, pt.y, compactR * 0.78, CIRCLE_LUT_8);
          }
        }
      }
      return;
    }

    // 2. Ember: vermilion calligraphic flame brush arcs
    if (hasEmber) {
      this.drawEmberFlameBurst(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
    }

    // 3. Frost: stone-blue radiating crystalline ice-crack web
    if (hasFrost) {
      this.drawFrostWeb(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
    }

    // 4. Shadow: purple swirling calligraphic smoke & dark crescent sweep
    if (hasShadow) {
      this.drawShadowVortex(g, fx.x, fx.y, fx.radius, t, fade, fx.id);
    }

    // 5. Bespoke dual-element fusion signature centerpiece (all 6 fusions, zero earcut, §7-safe)
    this.drawFusionSignatureOverlay(
      g,
      fx.fusionType,
      fx.x,
      fx.y,
      fx.radius,
      t,
      fade,
      fx.id,
    );
  }

  /**
   * Bespoke Sumi-e visual centerpieces distinguishing all 6 dual-element Fusions:
   * ember_frost (蒸汽爆), ember_thunder (雷火劫), ember_shadow (冥烬),
   * frost_thunder (霜雷破), frost_shadow (寒影缚), thunder_shadow (暗雷).
   * Strictly zero-earcut primitives & §7 danger-red free strokes; quality-adaptive.
   */
  private drawFusionSignatureOverlay(
    g: Phaser.GameObjects.Graphics,
    fusionType: FusionType,
    cx: number,
    cy: number,
    maxR: number,
    t: number,
    fade: number,
    seed: number,
  ): void {
    const q = this.graphicsQuality;
    const isLow = q === 'low';
    const easeOut = 1 - (1 - t) * (1 - t);
    const r = Math.max(12, maxR * (0.28 + 0.72 * easeOut));

    switch (fusionType) {
      case 'ember_frost': {
        // 蒸汽爆 (Steam Burst): billowing rice-white/pale-jade vapor cloud + misty-teal pressure ring
        const puffCount = isLow ? 2 : q === 'medium' ? 4 : 6;
        for (let i = 0; i < puffCount; i++) {
          const ang = (i / puffCount) * Math.PI * 2 + seed * 0.73 + t * 0.55;
          const dist = r * (0.34 + (i % 2) * 0.16);
          const pr = r * (0.26 + (i % 3) * 0.05);
          const px = cx + Math.cos(ang) * dist;
          const py = cy + Math.sin(ang) * dist;
          g.fillStyle(i % 2 === 0 ? 0xf5f1e6 : 0xb8d7dc, fade * 0.48);
          this.fillDiscFast(g, px, py, pr, CIRCLE_LUT_8);
        }
        g.lineStyle(isLow ? 2.2 : 3.2, 0x5293a0, fade * 0.86);
        this.strokeRingFast(g, cx, cy, r * 0.92, isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16);
        if (!isLow) {
          g.lineStyle(1.8, 0xf7f3e8, fade * 0.72);
          for (let i = 0; i < 4; i++) {
            const a0 = i * (Math.PI * 0.5) + seed * 0.4 + t * 1.1;
            this.drawArcFast(g, cx, cy, r * 0.66, a0, a0 + 0.78, 3);
          }
        }
        break;
      }

      case 'ember_thunder': {
        // 雷火劫 (Thunder-Fire Calamity): blazing solar-gold crossed lightning spears + golden corona ring
        g.lineStyle(isLow ? 2.2 : 3.0, ELEMENT_COLORS.thunder, fade * 0.9);
        this.strokeRingFast(g, cx, cy, r * 0.84, isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16);
        const rayCount = isLow ? 4 : 8;
        for (let i = 0; i < rayCount; i++) {
          const ang = (i / rayCount) * Math.PI * 2 + seed * 0.51;
          const inner = r * 0.22;
          const outer = r * (i % 2 === 0 ? 0.96 : 0.72);
          g.lineStyle(
            i % 2 === 0 ? 2.6 : 1.7,
            i % 2 === 0 ? ELEMENT_COLORS.thunder : PALETTE.lanternWarm,
            fade * 0.9,
          );
          g.lineBetween(
            cx + Math.cos(ang) * inner,
            cy + Math.sin(ang) * inner,
            cx + Math.cos(ang) * outer,
            cy + Math.sin(ang) * outer,
          );
        }
        g.fillStyle(PALETTE.lanternWarm, fade * 0.92);
        this.fillDiamondFast(g, cx, cy, r * 0.24);
        break;
      }

      case 'ember_shadow': {
        // 冥烬 (Nether Ember): dark ink-violet eclipse core + swirling ghost-fire violet-gold lotus embers
        g.fillStyle(0x21152c, fade * 0.54);
        this.fillDiscFast(g, cx, cy, r * 0.42, CIRCLE_LUT_10);
        g.lineStyle(isLow ? 2.0 : 2.8, ELEMENT_COLORS.shadow, fade * 0.86);
        this.drawArcFast(g, cx, cy, r * 0.68, seed + t * 1.6, seed + t * 1.6 + 2.2, 5);
        g.lineStyle(isLow ? 1.8 : 2.4, PALETTE.lanternWarm, fade * 0.82);
        this.drawArcFast(
          g,
          cx,
          cy,
          r * 0.68,
          seed + t * 1.6 + Math.PI,
          seed + t * 1.6 + Math.PI + 2.2,
          5,
        );
        const wispCount = isLow ? 3 : q === 'medium' ? 4 : 6;
        for (let i = 0; i < wispCount; i++) {
          const ang = (i / wispCount) * Math.PI * 2 + seed * 0.9 - t * 1.2;
          const wx = cx + Math.cos(ang) * (r * 0.76);
          const wy = cy + Math.sin(ang) * (r * 0.76);
          g.fillStyle(i % 2 === 0 ? 0xd8b8ff : PALETTE.lanternWarm, fade * 0.92);
          this.fillDiamondFast(g, wx, wy, Math.max(4, r * 0.11));
        }
        break;
      }

      case 'frost_thunder': {
        // 霜雷破 (Frost-Thunder Shatter): flying crystalline ice-prism shards + golden electric fracture bolts
        const shardCount = isLow ? 3 : q === 'medium' ? 4 : 6;
        for (let i = 0; i < shardCount; i++) {
          const ang = (i / shardCount) * Math.PI * 2 + seed * 0.63;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          const px = -sin;
          const py = cos;
          const baseR = r * (0.42 + t * 0.16);
          const tipR = r * (0.78 + t * 0.18);
          const halfW = Math.max(3.5, r * 0.085);
          g.fillStyle(i % 2 === 0 ? 0xdff6ff : ELEMENT_COLORS.frost, fade * 0.88);
          g.fillTriangle(
            cx + cos * tipR,
            cy + sin * tipR,
            cx + cos * baseR + px * halfW,
            cy + sin * baseR + py * halfW,
            cx + cos * baseR - px * halfW,
            cy + sin * baseR - py * halfW,
          );
          if (!isLow) {
            const nextAng = ((i + 1) / shardCount) * Math.PI * 2 + seed * 0.63;
            const bridgeR = r * 0.72;
            g.lineStyle(1.8, ELEMENT_COLORS.thunder, fade * 0.85);
            g.lineBetween(
              cx + cos * bridgeR,
              cy + sin * bridgeR,
              cx + Math.cos(nextAng) * bridgeR,
              cy + Math.sin(nextAng) * bridgeR,
            );
          }
        }
        break;
      }

      case 'frost_shadow': {
        // 寒影缚 (Frost-Shadow Bind): concentric ink-teal shackle ring + 4 inward-clamping binding brackets
        const clampR = r * (0.94 - t * 0.16);
        g.lineStyle(isLow ? 2.2 : 3.0, 0x1f6e78, fade * 0.88);
        this.strokeRingFast(g, cx, cy, clampR, isLow ? CIRCLE_LUT_12 : CIRCLE_LUT_16);
        for (let i = 0; i < 4; i++) {
          const ang = i * (Math.PI * 0.5) + Math.PI * 0.25 + seed * 0.35;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          const px = -sin;
          const py = cos;
          const ax = cx + cos * clampR;
          const ay = cy + sin * clampR;
          const innerX = cx + cos * (clampR * 0.68);
          const innerY = cy + sin * (clampR * 0.68);
          g.lineStyle(2.4, ELEMENT_COLORS.shadow, fade * 0.9);
          g.lineBetween(ax, ay, innerX, innerY);
          if (!isLow) {
            const wing = Math.max(6, clampR * 0.16);
            g.lineStyle(1.8, ELEMENT_COLORS.frost, fade * 0.84);
            g.lineBetween(ax - px * wing, ay - py * wing, ax + px * wing, ay + py * wing);
            g.fillStyle(0xdff6ff, fade * 0.92);
            this.fillDiamondFast(g, ax, ay, 4.2);
          }
        }
        break;
      }

      case 'thunder_shadow': {
        // 暗雷 (Dark Thunder): ink-black eclipse core + twin opposed silver-violet crescent slashes + void cross-bolt
        g.fillStyle(PALETTE.inkBlack, fade * 0.62);
        this.fillDiscFast(g, cx, cy, r * 0.4, CIRCLE_LUT_10);
        const rot = seed * 0.85 + t * 0.9;
        g.lineStyle(isLow ? 2.4 : 3.2, 0xd8b8ff, fade * 0.92);
        this.drawArcFast(g, cx, cy, r * 0.72, rot - 0.85, rot + 0.85, 4);
        g.lineStyle(isLow ? 2.2 : 2.8, ELEMENT_COLORS.shadow, fade * 0.88);
        this.drawArcFast(g, cx, cy, r * 0.72, rot + Math.PI - 0.85, rot + Math.PI + 0.85, 4);
        const crossLen = r * 0.92;
        g.lineStyle(isLow ? 1.8 : 2.4, ELEMENT_COLORS.thunder, fade * 0.88);
        g.lineBetween(cx, cy - crossLen, cx, cy + crossLen);
        if (!isLow) {
          g.lineStyle(1.8, 0xd8b8ff, fade * 0.8);
          g.lineBetween(cx - crossLen * 0.65, cy, cx + crossLen * 0.65, cy);
        }
        break;
      }
    }
  }

  /**
   * Sumi-e cinnabar flame burst (§7 compliant: pure filled vermilion flame tongues, warm lantern
   * core flash, soft ink-smoke wash, and outward soot/spark flecks — ZERO red/orange outer rings).
   */
  private drawEmberFlameBurst(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    maxR: number,
    t: number,
    fade: number,
    seed: number,
  ): void {
    const q = this.graphicsQuality;
    const isLow = q === 'low';
    const easeOut = 1 - (1 - t) * (1 - t);
    const r = maxR * (0.28 + 0.72 * easeOut);

    // 1. Soft warm ink-smoke wash (irregular overlapping ink-soot halos, zero stroke, zero earcut)
    g.fillStyle(0x2b1c17, fade * 0.14);
    this.fillDiscFast(g, cx, cy, r * 0.94, isLow ? CIRCLE_LUT_8 : CIRCLE_LUT_12);
    if (q === 'high') {
      for (let s = 0; s < 2; s++) {
        const sa = seed * 1.13 + s * Math.PI + t * 0.25;
        const sx = cx + Math.cos(sa) * (r * 0.22);
        const sy = cy + Math.sin(sa) * (r * 0.22);
        g.fillStyle(0x3a241b, fade * 0.1);
        this.fillDiscFast(g, sx, sy, r * (0.68 + s * 0.12), CIRCLE_LUT_8);
      }
    }

    // 2. Outer irregular cinnabar (#C8412D) sumi-e flame tongues licking outward
    const outerTongues = isLow ? 4 : q === 'medium' ? 5 : 6;
    for (let i = 0; i < outerTongues; i++) {
      const jitter = Math.sin(seed * 3.1 + i * 2.37) * 0.16;
      const angle = (i / outerTongues) * Math.PI * 2 + seed * 0.67 + jitter + t * 0.24;
      const lenScale = 0.82 + ((i * 3 + seed) % 4) * 0.085;
      const swirl = (i % 2 === 0 ? 1 : -1) * (0.14 + (i % 3) * 0.045);
      this.drawFlameTongue(
        g,
        cx,
        cy,
        angle,
        r * lenScale,
        r * (0.17 + (i % 2) * 0.04),
        swirl,
        r * 0.08,
        EMBER_CINNABAR_FILL,
        fade * (0.76 + (i % 2) * 0.1),
      );
    }

    // 3. Secondary inner deep-vermilion flame petals for layered ink-brush volume
    const innerTongues = isLow ? 0 : q === 'medium' ? 2 : 3;
    for (let i = 0; i < innerTongues; i++) {
      const angle =
        (i / innerTongues) * Math.PI * 2 + seed * 1.19 + 0.38 - t * 0.18;
      const lenScale = 0.56 + ((i * 5 + seed) % 3) * 0.1;
      const swirl = (i % 2 === 0 ? -1 : 1) * 0.18;
      this.drawFlameTongue(
        g,
        cx,
        cy,
        angle,
        r * lenScale,
        r * 0.15,
        swirl,
        r * 0.04,
        i % 2 === 0 ? 0xd94e34 : 0xa93020,
        fade * 0.84,
      );
    }

    // 4. Incandescent warm lantern core (#F2B35B / #FFF3D6)
    const coreTongues = isLow ? 2 : 3;
    for (let i = 0; i < coreTongues; i++) {
      const angle = (i / coreTongues) * Math.PI * 2 + seed * 0.53 + t * 0.32;
      this.drawFlameTongue(
        g,
        cx,
        cy,
        angle,
        r * (0.34 + (i % 2) * 0.09),
        r * 0.11,
        (i % 2 === 0 ? 1 : -1) * 0.12,
        0,
        PALETTE.lanternWarm,
        fade * 0.88,
      );
    }

    const coreFlashR = r * clamp(0.29 - t * 0.12, 0.11, 0.29);
    g.fillStyle(PALETTE.lanternWarm, fade * 0.62);
    this.fillDiscFast(g, cx, cy, coreFlashR * 1.45, CIRCLE_LUT_10);
    g.fillStyle(0xfff3d6, fade * 0.95);
    this.fillDiscFast(g, cx, cy, coreFlashR, CIRCLE_LUT_8);

    // 5. Outward-flung jet-ink smoke dots & "飞白" pale spark embers (zero earcut)
    const particleCount = isLow ? 0 : q === 'medium' ? 4 : 6;
    for (let i = 0; i < particleCount; i++) {
      const a = seed * 1.73 + i * 2.39996 + t * (i % 2 === 0 ? 0.2 : -0.15);
      const speedVar = 0.68 + ((i * 7 + seed) % 5) * 0.13;
      const dist = r * (0.52 + easeOut * 0.66 * speedVar);
      const px = cx + Math.cos(a) * dist;
      const py = cy + Math.sin(a) * dist;
      const size = Math.max(2.2, r * (0.028 + (i % 3) * 0.012) * (1 - t * 0.45));

      if (i % 2 === 0) {
        // Ink-black soot flecks
        g.fillStyle(PALETTE.inkBlack, fade * 0.72);
        this.fillDiamondFast(g, px, py, size * 1.25);
      } else {
        // Dry-brush pale spark & lantern-gold ember flecks (direct 2 triangles, zero earcut)
        const sparkColor = i % 4 === 1 ? 0xfff3d6 : PALETTE.lanternWarm;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const perpX = -sin;
        const perpY = cos;
        const tipX = px + cos * size * 1.9;
        const tipY = py + sin * size * 1.9;
        const rightX = px + perpX * size * 0.75;
        const rightY = py + perpY * size * 0.75;
        const backX = px - cos * size * 1.1;
        const backY = py - sin * size * 1.1;
        const leftX = px - perpX * size * 0.75;
        const leftY = py - perpY * size * 0.75;
        g.fillStyle(sparkColor, fade * 0.92);
        g.fillTriangle(tipX, tipY, rightX, rightY, backX, backY);
        g.fillTriangle(tipX, tipY, backX, backY, leftX, leftY);
      }
    }
  }

  /** Hoisted helper: draw an organic filled calligraphic flame tongue via 5 direct triangles (zero earcut / zero closures). */
  private drawFlameTongue(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    angle: number,
    length: number,
    halfWidth: number,
    swirl: number,
    baseOffset: number,
    color: number,
    alpha: number,
  ): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const perpX = -sin;
    const perpY = cos;

    const bx = cx + cos * baseOffset;
    const by = cy + sin * baseOffset;
    const midDist = baseOffset + length * 0.44;
    const shoulderDist = baseOffset + length * 0.74;
    const tipDist = baseOffset + length;
    const swayMid = length * swirl * 0.45;
    const swayTip = length * swirl;

    const mx = cx + cos * midDist + perpX * swayMid;
    const my = cy + sin * midDist + perpY * swayMid;
    const sx = cx + cos * shoulderDist + perpX * (swayTip * 0.78);
    const sy = cy + sin * shoulderDist + perpY * (swayTip * 0.78);
    const tx = cx + cos * tipDist + perpX * swayTip;
    const ty = cy + sin * tipDist + perpY * swayTip;

    const bRx = bx + perpX * (halfWidth * 0.55);
    const bRy = by + perpY * (halfWidth * 0.55);
    const bLx = bx - perpX * (halfWidth * 0.55);
    const bLy = by - perpY * (halfWidth * 0.55);
    const mRx = mx + perpX * halfWidth;
    const mRy = my + perpY * halfWidth;
    const mLx = mx - perpX * (halfWidth * 0.88);
    const mLy = my - perpY * (halfWidth * 0.88);
    const sRx = sx + perpX * (halfWidth * 0.42);
    const sRy = sy + perpY * (halfWidth * 0.42);
    const sLx = sx - perpX * (halfWidth * 0.36);
    const sLy = sy - perpY * (halfWidth * 0.36);

    g.fillStyle(color, alpha);
    g.fillTriangle(bRx, bRy, mRx, mRy, mLx, mLy);
    g.fillTriangle(bRx, bRy, mLx, mLy, bLx, bLy);
    g.fillTriangle(mRx, mRy, sRx, sRy, sLx, sLy);
    g.fillTriangle(mRx, mRy, sLx, sLy, mLx, mLy);
    g.fillTriangle(sRx, sRy, tx, ty, sLx, sLy);
  }

  private drawFrostWeb(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    maxR: number,
    t: number,
    fade: number,
    seed: number,
  ): void {
    const expand = 0.28 + 0.72 * (1 - (1 - t) * (1 - t));
    const r = maxR * expand;

    g.fillStyle(ELEMENT_COLORS.frost, fade * 0.14);
    this.fillDiscFast(g, cx, cy, r, CIRCLE_LUT_12);

    g.lineStyle(2.6, ELEMENT_COLORS.frost, fade * 0.88);
    this.strokeRingFast(g, cx, cy, r, CIRCLE_LUT_16);

    // Hexagonal frost crystal web + branching ice cracks
    const spokes = 6;
    const baseRot = (seed % 6) * 0.25;
    g.lineStyle(2, 0xd8f1f6, fade * 0.75);
    for (let i = 0; i < spokes; i++) {
      const a = baseRot + (i / spokes) * Math.PI * 2;
      const ex = cx + Math.cos(a) * r;
      const ey = cy + Math.sin(a) * r;
      g.lineBetween(cx, cy, ex, ey);

      // Forked ice crystal barbs
      const midX = cx + Math.cos(a) * (r * 0.6);
      const midY = cy + Math.sin(a) * (r * 0.6);
      const barbLen = r * 0.24;
      g.lineBetween(
        midX,
        midY,
        midX + Math.cos(a + 0.55) * barbLen,
        midY + Math.sin(a + 0.55) * barbLen,
      );
      g.lineBetween(
        midX,
        midY,
        midX + Math.cos(a - 0.55) * barbLen,
        midY + Math.sin(a - 0.55) * barbLen,
      );
    }

    // Inner hexagonal ring
    g.lineStyle(1.8, ELEMENT_COLORS.frost, fade * 0.75);
    g.beginPath();
    for (let i = 0; i <= spokes; i++) {
      const a = baseRot + (i / spokes) * Math.PI * 2;
      const px = cx + Math.cos(a) * (r * 0.52);
      const py = cy + Math.sin(a) * (r * 0.52);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.strokePath();
  }

  private drawCalligraphicLightning(
    g: Phaser.GameObjects.Graphics,
    points: readonly Vec2[],
    seed: number,
    outerColor: number,
    fade: number,
  ): void {
    // Outer rattan-gold calligraphic stroke + crisp bright white inner lightning spine
    if (this.graphicsQuality !== 'low') {
      this.drawBoltPass(g, points, seed, 7.5, outerColor, fade * 0.35);
    }
    this.drawBoltPass(g, points, seed, 3.8, outerColor, fade * 0.95);
    this.drawBoltPass(g, points, seed, 1.6, 0xfff8dc, fade * 0.95);

    // Impact sparks at each struck chain node
    for (let i = 1; i < points.length; i++) {
      const pt = points[i];
      g.fillStyle(outerColor, fade * 0.4);
      this.fillDiscFast(g, pt.x, pt.y, 16, CIRCLE_LUT_8);
      g.fillStyle(0xfff8dc, fade * 0.9);
      this.fillDiamondFast(g, pt.x, pt.y, 5.5);
    }
  }

  private drawBoltPass(
    g: Phaser.GameObjects.Graphics,
    points: readonly Vec2[],
    seed: number,
    width: number,
    color: number,
    alpha: number,
  ): void {
    g.lineStyle(width, color, alpha);
    for (let p = 0; p < points.length - 1; p++) {
      const a = points[p];
      const b = points[p + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1) continue;
      const nx = -dy / dist;
      const ny = dx / dist;
      const segs = Math.max(3, Math.min(7, Math.floor(dist / 36)));

      g.beginPath();
      g.moveTo(a.x, a.y);
      for (let s = 1; s < segs; s++) {
        const u = s / segs;
        const jitter =
          Math.sin(seed * 13.7 + p * 7.3 + s * 5.9 + this.renderTime * 22) *
          Math.min(20, dist * 0.14);
        g.lineTo(a.x + dx * u + nx * jitter, a.y + dy * u + ny * jitter);
      }
      g.lineTo(b.x, b.y);
      g.strokePath();
    }
  }

  private drawShadowVortex(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    maxR: number,
    t: number,
    fade: number,
    seed: number,
  ): void {
    const expand = 0.3 + 0.7 * (1 - (1 - t) * (1 - t));
    const r = maxR * expand;

    g.fillStyle(ELEMENT_COLORS.shadow, fade * 0.18);
    this.fillDiscFast(g, cx, cy, r, CIRCLE_LUT_12);

    // Swirling ink-purple smoke crescents (fast 6-segment arcs, zero 32-seg g.arc)
    const wisps = this.graphicsQuality === 'low' ? 2 : 4;
    for (let i = 0; i < wisps; i++) {
      const start = seed * 0.9 + (i / wisps) * Math.PI * 2 + t * 2.2;
      const rad = r * (0.55 + (i % 2) * 0.35);
      g.lineStyle(7 * fade, ELEMENT_COLORS.shadow, fade * 0.78);
      this.drawArcFast(g, cx, cy, rad, start, start + 1.35, 6);

      g.lineStyle(2.5 * fade, PALETTE.inkBlack, fade * 0.72);
      this.drawArcFast(g, cx, cy, rad - 4, start + 0.15, start + 1.25, 5);
    }
  }

  private drawCalligraphicSlash(
    g: Phaser.GameObjects.Graphics,
    slash: SlashEffect,
    player: Readonly<PlayerState>,
  ): void {
    const progress = clamp(1 - slash.timer / slash.duration, 0, 1);
    // Sustain 100% peak visibility across the first ~4-5 frames (progress < 0.38) before tapering
    const fade =
      progress < 0.38
        ? 1.0
        : Math.pow(1 - (progress - 0.38) / 0.62, 1.2);
    if (fade <= 0.01) return;

    // Anchor grand calligraphic crescent directly on the player with full ~108-125px outer reach
    const cx = player.x;
    const cy = player.y;
    const halfArc = slash.arcRad * 0.5;
    const startA = slash.angle - halfArc * slash.swingDir;
    const endA = slash.angle + halfArc * slash.swingDir;

    // Sweep nearly the full 120° cone immediately on frame 0 (0.90 -> 1.0) so every hit reads grandly
    const headT = clamp(0.9 + progress * 1.4, 0.9, 1.0);
    const tailT = clamp((progress - 0.22) / 0.78, 0, 0.84);
    if (headT - tailT <= 0.04) return;

    const q = this.graphicsQuality;
    const isLow = q === 'low';
    const segs = isLow ? 10 : q === 'medium' ? 14 : 20;
    const sTier = slash.weaponTier ?? 1;
    const tierThickMult = sTier >= 4 ? 1.26 : sTier >= 3 ? 1.16 : 1.0;
    const rBase = Math.max(106, slash.radius * 0.92); // ~115px midline -> ~124px outer blade rim!
    const maxThickness = clamp(slash.radius * 0.21, 22, 28) * tierThickMult;

    // Pass 1: warm lantern outer aura for immediate figure-ground pop on Xuan paper (skipped on low)
    if (!isLow) {
      this.drawSlashRibbon(
        g,
        cx,
        cy,
        startA,
        endA,
        tailT,
        headT,
        segs,
        rBase,
        maxThickness,
        sTier >= 4 ? 1.34 : 1.24,
        3.5,
        PALETTE.lanternWarm,
        fade * (slash.hadCrit || sTier >= 4 ? 0.62 : sTier >= 3 ? 0.48 : 0.38),
      );
    }
    // Pass 2: grand bold jet-ink (#1A1714) calligraphy crescent core
    this.drawSlashRibbon(
      g,
      cx,
      cy,
      startA,
      endA,
      tailT,
      headT,
      segs,
      rBase,
      maxThickness,
      1.0,
      0,
      PALETTE.inkBlack,
      fade * 0.98,
    );
    // Pass 3: vivid ivory dry-brush "飞白" inner bristle streak (#F8F4EA) (skipped on low)
    if (!isLow) {
      this.drawSlashRibbon(
        g,
        cx,
        cy,
        startA,
        endA,
        tailT,
        headT,
        segs,
        rBase,
        maxThickness,
        sTier >= 3 ? 0.33 : 0.27,
        2,
        0xf8f4ea,
        fade * 0.92,
      );
    }
    // Pass 4: sharp warm lantern gold highlight edge (#F2B35B) sweeping the full outer blade
    this.drawSlashRibbon(
      g,
      cx,
      cy,
      startA,
      endA,
      tailT,
      headT,
      segs,
      rBase,
      maxThickness,
      sTier >= 3 ? 0.25 : 0.21,
      7.5,
      PALETTE.lanternWarm,
      fade * (slash.hadCrit || sTier >= 3 ? 0.98 : 0.9),
    );

    if (slash.hadCrit || sTier >= 4) {
      this.drawSlashRibbon(
        g,
        cx,
        cy,
        startA,
        endA,
        tailT,
        headT,
        segs,
        rBase,
        maxThickness,
        sTier >= 4 ? 0.18 : 0.14,
        sTier >= 4 ? 5.0 : 9.5,
        0xfff3d6,
        fade * 0.96,
      );
    }

    // Vivid dry-brush "飞白" wispy outer & inner bristle arcs across the full ~110-126px arc (fast 7-seg arcs)
    const a0 = startA + (endA - startA) * tailT;
    const a1 = startA + (endA - startA) * headT;
    const arcStart = Math.min(a0, a1);
    const arcEnd = Math.max(a0, a1);

    g.lineStyle(2.4, PALETTE.inkBlack, fade * 0.78);
    this.drawArcFast(g, cx, cy, rBase + 13, arcStart, arcEnd, 7);

    if (!isLow) {
      g.lineStyle(1.9, 0xf8f4ea, fade * 0.9);
      this.drawArcFast(
        g,
        cx,
        cy,
        rBase + 9,
        arcStart + 0.03,
        Math.max(arcStart + 0.04, arcEnd - 0.04),
        7,
      );

      if (this.graphicsQuality === 'high') {
        g.lineStyle(1.6, 0xf8f4ea, fade * 0.84);
        this.drawArcFast(
          g,
          cx,
          cy,
          rBase - 7,
          arcStart + 0.07,
          Math.max(arcStart + 0.08, arcEnd - 0.08),
          6,
        );

        g.lineStyle(1.3, PALETTE.inkBlack, fade * 0.5);
        this.drawArcFast(
          g,
          cx,
          cy,
          rBase - 14,
          arcStart + 0.12,
          Math.max(arcStart + 0.13, arcEnd - 0.12),
          6,
        );
      }
    }

    if (sTier >= 3 && !isLow) {
      // T3: crisp warm-gold inner blade edge line + outer gilded filigree arc
      g.lineStyle(2.2, PALETTE.lanternWarm, fade * 0.92);
      this.drawArcFast(
        g,
        cx,
        cy,
        rBase - 10.5,
        arcStart + 0.05,
        Math.max(arcStart + 0.06, arcEnd - 0.05),
        7,
      );

      g.lineStyle(1.6, PALETTE.lanternWarm, fade * 0.85);
      this.drawArcFast(
        g,
        cx,
        cy,
        rBase + 11.5,
        arcStart + 0.02,
        Math.max(arcStart + 0.03, arcEnd - 0.02),
        7,
      );
    }

    if (sTier >= 4 && fade > 0.25 && !isLow) {
      // T4: crisp 4-point ivory-gold star glints at leading tip & mid-belly
      const tipA = a1;
      const midA = (arcStart + arcEnd) * 0.5;
      this.drawFourPointStar(
        g,
        cx + Math.cos(tipA) * (rBase + 5),
        cy + Math.sin(tipA) * (rBase + 5),
        10.5 * fade + 2,
        0xfff3d6,
        fade * 0.96,
      );
      this.drawFourPointStar(
        g,
        cx + Math.cos(midA) * (rBase + 2),
        cy + Math.sin(midA) * (rBase + 2),
        7.5 * fade + 1.5,
        PALETTE.lanternWarm,
        fade * 0.9,
      );
    }
  }

  private drawSlashRibbon(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    startA: number,
    endA: number,
    tailT: number,
    headT: number,
    segs: number,
    rBase: number,
    maxThickness: number,
    thickMult: number,
    radiusOffset: number,
    color: number,
    alpha: number,
  ): void {
    const outerX = this.ribbonOuterX;
    const outerY = this.ribbonOuterY;
    const innerX = this.ribbonInnerX;
    const innerY = this.ribbonInnerY;
    outerX.length = 0;
    outerY.length = 0;
    innerX.length = 0;
    innerY.length = 0;

    const invSegs = 1 / segs;
    const dtSpan = headT - tailT;
    const daSpan = endA - startA;
    const baseR = rBase + radiusOffset;
    const scaledMaxThick = maxThickness * thickMult;

    for (let s = 0; s <= segs; s++) {
      const u = s * invSegs;
      const t = tailT + dtSpan * u;
      const a = startA + daSpan * t;
      // Bold calligraphic belly tapering cleanly to razor ink-brush tips
      const taper = Math.pow(Math.sin(u * Math.PI), 0.78) * (0.42 + 0.58 * u);
      const thickness = scaledMaxThick * taper;
      const rOut = baseR + thickness * 0.36;
      const rIn = Math.max(24, baseR - thickness * 0.68);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      outerX.push(cx + cos * rOut);
      outerY.push(cy + sin * rOut);
      innerX.push(cx + cos * rIn);
      innerY.push(cy + sin * rIn);
    }

    // Direct triangle strip (bypasses Phaser Graphics WebGL earcut triangulation on 46-vertex ribbon!)
    g.fillStyle(color, alpha);
    for (let s = 0; s < segs; s++) {
      const ox0 = outerX[s];
      const oy0 = outerY[s];
      const ox1 = outerX[s + 1];
      const oy1 = outerY[s + 1];
      const ix0 = innerX[s];
      const iy0 = innerY[s];
      const ix1 = innerX[s + 1];
      const iy1 = innerY[s + 1];
      if (s > 0) {
        g.fillTriangle(ox0, oy0, ox1, oy1, ix0, iy0);
      }
      if (s < segs - 1) {
        g.fillTriangle(ox1, oy1, ix1, iy1, ix0, iy0);
      }
    }
  }

  private updateCornerLanterns(): void {
    if (this.graphicsQuality !== 'high') return;
    for (let i = 0; i < this.cornerLanterns.length; i++) {
      const l = this.cornerLanterns[i];
      const wave =
        Math.sin(this.renderTime * 3.1 + l.phase) * 0.06 +
        Math.sin(this.renderTime * 7.7 + l.phase * 1.9) * 0.03;
      l.glow.setScale(l.baseScale * (1 + wave));
      l.glow.setAlpha(0.34 + wave * 0.55);
    }
  }

  private updateVfxPools(dt: number): void {
    // Ink splatter particles (fast-skip scan when pool has 0 active splats)
    if (this.activeSplatCount > 0) {
      for (let i = 0; i < this.splatPool.length; i++) {
        const p = this.splatPool[i];
        if (!p.active) continue;

        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          this.activeSplatCount = Math.max(0, this.activeSplatCount - 1);
          p.sprite.setVisible(false);
          continue;
        }

        const damping = Math.exp(-p.drag * dt);
        p.vx *= damping;
        p.vy *= damping;
        p.x += p.vx * dt;
        p.y += p.vy * dt;

        const t = 1 - p.life / p.maxLife;
        const scale = p.startScale + (p.endScale - p.startScale) * t;
        const alpha = p.startAlpha * (1 - t * t);
        p.sprite.setPosition(p.x, p.y).setScale(scale).setAlpha(alpha);
      }
    }

    // Ink-black dash afterimages (fast-skip when 0 active)
    if (this.activeAfterimageCount > 0) {
      for (let i = 0; i < this.afterimagePool.length; i++) {
        const a = this.afterimagePool[i];
        if (!a.active) continue;
        a.life -= dt;
        if (a.life <= 0) {
          a.active = false;
          a.startAlpha = this.currentWalkerStyle.afterimageAlpha;
          this.activeAfterimageCount = Math.max(0, this.activeAfterimageCount - 1);
          a.sprite.setVisible(false);
          continue;
        }
        const ratio = a.life / a.maxLife;
        a.sprite
          .setAlpha(ratio * a.startAlpha)
          .setScale(0.86 + ratio * 0.12);
      }
    }

    // Expanding & soaking sumi-e death ink stains (fast-skip when 0 active)
    if (this.activeFloorStainCount > 0) {
      for (let i = 0; i < this.floorStains.length; i++) {
        const f = this.floorStains[i];
        if (!f.active) continue;
        f.life -= dt;
        if (f.life <= 0) {
          f.active = false;
          this.activeFloorStainCount = Math.max(0, this.activeFloorStainCount - 1);
          f.sprite.setVisible(false);
          continue;
        }
        const t = 1 - f.life / f.maxLife;
        const soakProgress = clamp(t / 0.16, 0, 1);
        const soakEase = 1 - (1 - soakProgress) * (1 - soakProgress);
        const scale = f.startScale + (f.endScale - f.startScale) * soakEase;
        const alpha = f.baseAlpha * Math.pow(1 - t, 1.35);
        f.sprite.setScale(scale).setAlpha(alpha);
      }
    }

    // Floating damage numbers (fast-skip when 0 active)
    if (this.activeFloatingCount > 0) {
      const floatVyDamp = Math.exp(-3.5 * dt);
      let deferredTextFlushes = 0;
      const maxDeferredFlushes = this.graphicsQuality === 'low' ? 2 : 4;
      for (let i = 0; i < this.floatingNumbers.length; i++) {
        const fn = this.floatingNumbers[i];
        if (!fn.active) continue;
        fn.life -= dt;
        fn.mergeAge += dt;
        fn.chainAge += dt;
        if (fn.popTimer > 0) {
          fn.popTimer = Math.max(0, fn.popTimer - dt);
        }
        if (fn.textFlushCooldown > 0) {
          fn.textFlushCooldown = Math.max(0, fn.textFlushCooldown - dt);
        }
        if (fn.life <= 0) {
          fn.active = false;
          this.activeFloatingCount = Math.max(0, this.activeFloatingCount - 1);
          fn.enemyId = -1;
          fn.isCrit = false;
          fn.chainAge = 0;
          fn.textFlushCooldown = 0;
          fn.textDirty = false;
          fn.text.setVisible(false);
          continue;
        }
        if (
          fn.textDirty &&
          fn.textFlushCooldown <= 0 &&
          deferredTextFlushes < maxDeferredFlushes
        ) {
          deferredTextFlushes += 1;
          fn.textDirty = false;
          fn.textFlushCooldown = 0.085;
          this.applyFloatingTextStyleAndLabel(
            fn,
            fn.isCrit ? `${fn.accumulatedAmount}!` : `${fn.accumulatedAmount}`,
            fn.lastColor,
            fn.lastStroke,
            fn.lastStrokeThickness,
          );
        }
        const t = 1 - fn.life / fn.maxLife;
        fn.x += fn.vx * dt;
        fn.y += fn.vy * dt;
        fn.vy *= floatVyDamp;

        const scalePunch =
          fn.isCrit && t < 0.2
            ? fn.baseScale * (1.35 - t * 1.75)
            : fn.popTimer > 0
              ? fn.baseScale * (1 + 0.16 * (fn.popTimer / DAMAGE_MERGE_POP_SEC))
              : fn.baseScale;
        const alpha = fn.baseAlpha * (t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1);
        fn.text
          .setPosition(fn.x, fn.y)
          .setScale(scalePunch)
          .setAlpha(alpha);
      }
    }

    // Pooled calligraphic impact sparks (fast-skip when 0 active)
    if (this.activeImpactSparkCount > 0) {
      for (let i = 0; i < this.impactSparks.length; i++) {
        const sp = this.impactSparks[i];
        if (!sp.active) continue;
        sp.life -= dt;
        if (sp.life <= 0) {
          sp.active = false;
          sp.life = 0;
          this.activeImpactSparkCount = Math.max(0, this.activeImpactSparkCount - 1);
        }
      }
    }

    // Pooled arena-center archetype cast bursts (fast-skip when 0 active)
    if (this.activeCastBurstCount > 0) {
      for (let i = 0; i < this.castBursts.length; i++) {
        const cb = this.castBursts[i];
        if (!cb.active) continue;
        cb.life -= dt;
        if (cb.life <= 0) {
          cb.active = false;
          cb.life = 0;
          cb.synergyLevel = 0;
          cb.keystone = null;
          this.activeCastBurstCount = Math.max(0, this.activeCastBurstCount - 1);
        }
      }
    }

    // Vermilion contact-damage pulse ring & jade dodge crescent arc around player
    if (this.hurtRingTimer > 0) {
      this.hurtRingTimer = Math.max(0, this.hurtRingTimer - dt);
    }
    if (this.dodgeArcTimer > 0) {
      this.dodgeArcTimer = Math.max(0, this.dodgeArcTimer - dt);
    }

    // Boss impact recoil (decays gently at 0.35x during hitstop so kinetic vibration stays crisp!), rings & HUD kick
    if (this.bossHitRecoilTimer > 0) {
      const recoilDt = this.hitstopTimer > 0 ? dt * 0.35 : dt;
      this.bossHitRecoilTimer = Math.max(0, this.bossHitRecoilTimer - recoilDt);
      if (this.bossHitRecoilTimer === 0) {
        this.bossHitRecoilStrength = 0;
        this.bossHitIsExpose = false;
        this.bossHitIsHeavy = false;
      }
    }
    if (this.bossImpactRingTimer > 0) {
      this.bossImpactRingTimer = Math.max(0, this.bossImpactRingTimer - dt);
    }
    if (this.bossPhaseSealRingTimer > 0) {
      this.bossPhaseSealRingTimer = Math.max(0, this.bossPhaseSealRingTimer - dt);
    }
    if (this.bossVictoryClimaxTimer > 0) {
      this.bossVictoryClimaxTimer = Math.max(0, this.bossVictoryClimaxTimer - dt);
      if (this.bossVictoryClimaxTimer <= 0) {
        this.bossVictoryClimaxKind = null;
      }
    }
    if (this.bossExposeCalloutCooldown > 0) {
      this.bossExposeCalloutCooldown = Math.max(
        0,
        this.bossExposeCalloutCooldown - dt,
      );
    }
    if (this.bossHudShakeTimer > 0) {
      this.bossHudShakeTimer = Math.max(0, this.bossHudShakeTimer - dt);
      if (this.bossHudShakeTimer === 0) {
        this.bossHudShakeAmp = 0;
      }
    }
    if (this.bossHudFlashTimer > 0) {
      this.bossHudFlashTimer = Math.max(0, this.bossHudFlashTimer - dt);
    }
    if (this.bossHudPhaseBreakFlashTimer > 0) {
      this.bossHudPhaseBreakFlashTimer = Math.max(
        0,
        this.bossHudPhaseBreakFlashTimer - dt,
      );
    }

    // Overhead cast callout / final-score number animation
    if (this.castCalloutTimer > 0) {
      this.castCalloutTimer -= dt;
      if (this.castCalloutTimer <= 0) {
        this.castCalloutTimer = 0;
        this.castCalloutText.setVisible(false);
      } else {
        const t = 1 - this.castCalloutTimer / this.castCalloutMaxLife;
        this.castCalloutY -= dt * (this.externalScoreAnimActive ? 36 : 22);
        const popPeak = this.externalScoreAnimActive ? 1.38 : 1.24;
        const scale = t < 0.16 ? popPeak - (t / 0.16) * (popPeak - 1.0) : 1.0;
        const alpha = t > 0.62 ? 1 - (t - 0.62) / 0.38 : 1;
        this.castCalloutText
          .setPosition(this.castCalloutX, this.castCalloutY)
          .setScale(scale)
          .setAlpha(alpha);
      }
    }
  }

  private updateCamera(
    player: Readonly<PlayerState>,
    dt: number,
    bossEntity: Readonly<EnemyEntity> | null = null,
    hasWicks = false,
  ): void {
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    if (!Number.isFinite(this.camAnchorX)) {
      this.camAnchorX = this.arena.width * 0.5;
    }
    if (!Number.isFinite(this.camAnchorY)) {
      this.camAnchorY = this.arena.height * 0.5;
    }
    const playerPosFinite =
      Number.isFinite(player.x) && Number.isFinite(player.y);
    if (playerPosFinite) {
      const smooth = 1 - Math.exp(-8.5 * safeDt);
      this.camAnchorX += (player.x - this.camAnchorX) * smooth;
      this.camAnchorY += (player.y - this.camAnchorY) * smooth;
    }

    const motionReduced = this.isMotionReduced();
    let targetLeadX = 0;
    let targetLeadY = 0;
    if (
      bossEntity &&
      bossEntity.hp > 0 &&
      !motionReduced &&
      playerPosFinite &&
      Number.isFinite(bossEntity.x) &&
      Number.isFinite(bossEntity.y) &&
      Number.isFinite(bossEntity.radius)
    ) {
      const cam = this.scene.cameras?.main;
      const viewH =
        cam && Number.isFinite(cam.height) && cam.height > 0 ? cam.height : 720;
      const bossHudTopY =
        this.externalBossHudTopY !== null &&
        Number.isFinite(this.externalBossHudTopY)
          ? this.externalBossHudTopY
          : hasWicks
            ? 134
            : 104;
      const bossHudBottomY = bossHudTopY + 44 + 14;

      const dx = bossEntity.x - player.x;
      const dy = bossEntity.y - player.y;
      targetLeadX = clamp(dx * 0.22, -110, 110);

      const basePlayerScreenY = viewH * 0.5 - CAMERA_PLAYER_OFFSET_Y;
      const rawBossCenterY = basePlayerScreenY + dy;
      const blendLeadY = clamp(dy * 0.36, -156, 72);
      if (dy < 0 && rawBossCenterY - bossEntity.radius * 0.55 < bossHudBottomY) {
        const clearHudLeadY =
          rawBossCenterY - bossEntity.radius * 0.55 - bossHudBottomY;
        targetLeadY = clamp(Math.min(blendLeadY, clearHudLeadY), -156, 72);
      } else {
        targetLeadY = blendLeadY;
      }
      if (!Number.isFinite(targetLeadX)) targetLeadX = 0;
      if (!Number.isFinite(targetLeadY)) targetLeadY = 0;
    }

    if (motionReduced) {
      this.bossCamLeadX = 0;
      this.bossCamLeadY = 0;
    } else {
      if (!Number.isFinite(this.bossCamLeadX)) this.bossCamLeadX = 0;
      if (!Number.isFinite(this.bossCamLeadY)) this.bossCamLeadY = 0;
      const leadSmooth = 1 - Math.exp(-5.5 * safeDt);
      this.bossCamLeadX += (targetLeadX - this.bossCamLeadX) * leadSmooth;
      this.bossCamLeadY += (targetLeadY - this.bossCamLeadY) * leadSmooth;
      if (!Number.isFinite(this.bossCamLeadX)) this.bossCamLeadX = 0;
      if (!Number.isFinite(this.bossCamLeadY)) this.bossCamLeadY = 0;
      if (targetLeadX === 0 && Math.abs(this.bossCamLeadX) < 0.05) {
        this.bossCamLeadX = 0;
      }
      if (targetLeadY === 0 && Math.abs(this.bossCamLeadY) < 0.05) {
        this.bossCamLeadY = 0;
      }
    }

    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - safeDt * 1.9);
    }

    if (this.camKickX !== 0 || this.camKickY !== 0) {
      const kickDecay = Math.exp(-18 * safeDt);
      this.camKickX *= kickDecay;
      this.camKickY *= kickDecay;
      if (Math.abs(this.camKickX) < 0.05) this.camKickX = 0;
      if (Math.abs(this.camKickY) < 0.05) this.camKickY = 0;
    }

    const effectiveShake = this.isMotionReduced() ? 0 : this.shakeScale;
    this.applyCameraPosition(this.trauma * this.trauma * effectiveShake);
  }

  private getEffectiveCameraTopMargin(): number {
    return (
      CAMERA_TOP_MARGIN_PX + (this.bossHudActive ? CAMERA_BOSS_TOP_EXTRA_PX : 0)
    );
  }

  private getEffectiveCameraBottomMargin(): number {
    if (!Number.isFinite(this.lastInkSeaInset) || this.lastInkSeaInset <= 0) {
      return CAMERA_BOTTOM_MARGIN_PX;
    }
    return Math.max(
      24,
      CAMERA_BOTTOM_MARGIN_PX - Math.round(this.lastInkSeaInset),
    );
  }

  private syncCameraBounds(): void {
    const topMargin = this.getEffectiveCameraTopMargin();
    const bottomMargin = this.getEffectiveCameraBottomMargin();
    if (
      topMargin === this.lastCameraTopMargin &&
      bottomMargin === this.lastCameraBottomMargin
    ) {
      return;
    }
    this.lastCameraTopMargin = topMargin;
    this.lastCameraBottomMargin = bottomMargin;
    const cam = this.scene.cameras.main;
    cam.setBounds(
      -28,
      -28 - topMargin,
      this.arena.width + 56,
      this.arena.height + 56 + topMargin + bottomMargin,
    );
  }

  private applyCameraPosition(shakeIntensity: number): void {
    const cam = this.scene.cameras.main;
    const viewW = cam.width;
    const viewH = cam.height;

    let cx = this.camAnchorX + this.bossCamLeadX;
    let cy = this.camAnchorY + CAMERA_PLAYER_OFFSET_Y + this.bossCamLeadY;

    const halfW = viewW * 0.5;
    const halfH = viewH * 0.5;
    if (this.arena.width > viewW) {
      cx = clamp(cx, halfW, this.arena.width - halfW);
    } else {
      cx = this.arena.width * 0.5;
    }
    const topMargin = this.getEffectiveCameraTopMargin();
    const bottomMargin = this.getEffectiveCameraBottomMargin();
    const effectiveArenaH =
      this.arena.height + topMargin + bottomMargin;
    if (effectiveArenaH > viewH) {
      cy = clamp(
        cy,
        halfH - topMargin,
        this.arena.height + bottomMargin - halfH,
      );
    } else {
      cy =
        (this.arena.height + bottomMargin - topMargin) *
        0.5;
    }

    let shakeX = 0;
    let shakeY = 0;
    if (shakeIntensity > 0.001) {
      const amp = 10 * shakeIntensity;
      shakeX = Math.sin(this.renderTime * 57.3) * amp;
      shakeY = Math.cos(this.renderTime * 68.9) * amp;
    }

    const effectiveShake = this.isMotionReduced() ? 0 : this.shakeScale;
    const kickX = this.camKickX * effectiveShake;
    const kickY = this.camKickY * effectiveShake;

    cam.scrollX = cx - halfW + shakeX + kickX;
    cam.scrollY = cy - halfH + shakeY + kickY;
  }

  // --- Corner HUD ---

  private drawStaticHud(width: number, height: number): void {
    const bg = this.hudBgGraphics;
    bg.clear();

    // TOP-LEFT card: HP bar + Dash charges
    bg.fillStyle(PALETTE.nightInk, 0.86);
    bg.fillRoundedRect(16, 12, 236, 88, 6);
    bg.lineStyle(1.5, PALETTE.ricePaper, 0.34);
    bg.strokeRoundedRect(16, 12, 236, 88, 6);

    // TOP-RIGHT card: Night / 20, Timer, Ink Drops, Kills
    const rightX = width - 252;
    bg.fillStyle(PALETTE.nightInk, 0.86);
    bg.fillRoundedRect(rightX, 12, 236, 88, 6);
    bg.lineStyle(1.5, PALETTE.ricePaper, 0.34);
    bg.strokeRoundedRect(rightX, 12, 236, 88, 6);
    bg.lineStyle(1, PALETTE.ricePaper, 0.16);
    bg.lineBetween(rightX + 12, 50, rightX + 224, 50);

    // BOTTOM-LEFT compact control hint pill
    bg.fillStyle(PALETTE.nightInk, 0.78);
    bg.fillRoundedRect(14, height - 34, 344, 24, 5);
    bg.lineStyle(1.1, PALETTE.ricePaper, 0.24);
    bg.strokeRoundedRect(14, height - 34, 344, 24, 5);
  }

  private updateHud(snapshot: CombatSnapshot, dt: number): void {
    if (!this.cornerHudVisible) {
      return;
    }

    const p = snapshot.player;

    const hpRatio = p.maxHp > 0 ? clamp(p.hp / p.maxHp, 0, 1) : 0;
    if (this.displayHpRatio > hpRatio) {
      this.displayHpRatio = Math.max(hpRatio, this.displayHpRatio - dt * 1.4);
    } else {
      this.displayHpRatio = hpRatio;
    }

    const g = this.hudDynamicGraphics;
    g.clear();

    const barX = 28;
    const barY = 40;
    const barW = 210;
    const barH = 12;

    g.fillStyle(0x2a241e, 1);
    g.fillRoundedRect(barX, barY, barW, barH, 3);
    g.lineStyle(1, PALETTE.ricePaper, 0.28);
    g.strokeRoundedRect(barX, barY, barW, barH, 3);

    if (this.displayHpRatio > hpRatio) {
      g.fillStyle(PALETTE.lanternWarm, 0.88);
      g.fillRoundedRect(
        barX + 1,
        barY + 1,
        (barW - 2) * this.displayHpRatio,
        barH - 2,
        2,
      );
    }
    if (hpRatio > 0) {
      g.fillStyle(hpRatio < 0.3 ? ELEMENT_COLORS.ember : 0xa83628, 1);
      g.fillRoundedRect(barX + 1, barY + 1, (barW - 2) * hpRatio, barH - 2, 2);
    }

    const pipY = 74;
    const pipStartX = 82;
    const pipGap = 30;
    for (let i = 0; i < p.maxDashCharges; i++) {
      const sx = pipStartX + i * pipGap;
      const ready = i < p.dashCharges;
      const charging = i === p.dashCharges;

      g.fillStyle(0x28221c, 1);
      g.fillCircle(sx, pipY, 9.5);
      g.lineStyle(1.3, PALETTE.ricePaper, ready ? 0.55 : 0.25);
      g.strokeCircle(sx, pipY, 9.5);

      if (ready) {
        g.fillStyle(PALETTE.lanternWarm, 1);
        g.fillCircle(sx, pipY, 6.8);
        g.fillStyle(0xfff7df, 0.9);
        g.fillCircle(sx - 1.5, pipY - 1.5, 2.2);
      } else if (charging && p.dashRechargeTime > 0) {
        const pct = clamp(p.dashRechargeTimer / p.dashRechargeTime, 0, 1);
        g.lineStyle(2.6, PALETTE.lanternWarm, 0.95);
        g.beginPath();
        g.arc(
          sx,
          pipY,
          6.8,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + Math.PI * 2 * pct,
          false,
        );
        g.strokePath();
      }
    }

    const nightStr = `第 ${snapshot.night} / ${MAX_NIGHTS} 夜`;
    if (nightStr !== this.lastNightStr) {
      this.lastNightStr = nightStr;
      this.nightTitleText.setText(nightStr);
    }

    const timerStr = formatClock(snapshot.nightTimeRemaining);
    if (timerStr !== this.lastTimerStr) {
      this.lastTimerStr = timerStr;
      this.timerText.setText(timerStr);
    }

    const lowTime = snapshot.phase === 'combat' && snapshot.nightTimeRemaining <= 5;
    const nextTimerColor: string =
      lowTime && Math.floor(this.renderTime * 4) % 2 === 0
        ? ELEMENT_HEX.ember
        : PALETTE_HEX.lanternWarm;
    if (nextTimerColor !== this.lastTimerColor) {
      this.lastTimerColor = nextTimerColor;
      this.timerText.setColor(nextTimerColor);
    }

    const hpStr = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    if (hpStr !== this.lastHpStr) {
      this.lastHpStr = hpStr;
      this.hpValueText.setText(hpStr);
    }

    const inkStr = `${snapshot.inkDrops}`;
    if (inkStr !== this.lastInkStr) {
      this.lastInkStr = inkStr;
      this.inkValueText.setText(inkStr);
    }

    const killStr = `${snapshot.killsThisNight}`;
    if (killStr !== this.lastKillStr) {
      this.lastKillStr = killStr;
      this.killValueText.setText(killStr);
    }

    const legendStr = this.muted
      ? 'WASD 移动 · Space 冲刺 · 1-8/E 出牌 · F3/F9 · [静音]'
      : 'WASD 移动 · Space 冲刺 · 1-8/E 出牌 · F3/F9 · M 静音';
    if (legendStr !== this.lastLegendStr) {
      this.lastLegendStr = legendStr;
      this.legendText.setText(legendStr);
    }
  }

  // --- Top-Center Toggleable 5-Slot Wick Bar & Sect Counter ---

  private createWickBarHud(width: number): {
    container: Phaser.GameObjects.Container;
    sectText: Phaser.GameObjects.Text;
  } {
    const slotW = 54;
    const slotH = 44;
    const arrowGap = 16;
    const slotsTotalW = MAX_WICK_SLOTS * slotW + (MAX_WICK_SLOTS - 1) * arrowGap;
    const sectW = 136;
    const sectGap = 10;
    const totalW = slotsTotalW + sectGap + sectW;

    const startX = Math.round(width * 0.5 - totalW * 0.5);
    const topY = 12;

    const children: Phaser.GameObjects.GameObject[] = [];

    for (let i = 0; i < MAX_WICK_SLOTS; i++) {
      const sx = startX + i * (slotW + arrowGap);
      const bg = this.scene.add.graphics();

      const nameText = this.scene.add
        .text(sx + slotW * 0.5, topY + 18, `${i + 1}`, {
          fontFamily: FONT_SERIF,
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#766A5C',
        })
        .setOrigin(0.5);

      const metaText = this.scene.add
        .text(sx + slotW * 0.5, topY + 34, '', {
          fontFamily: FONT_MONO,
          fontSize: '10px',
          color: PALETTE_HEX.lanternWarm,
        })
        .setOrigin(0.5);

      children.push(bg, nameText, metaText);

      this.wickSlots.push({
        bg,
        nameText,
        metaText,
        x: sx,
        y: topY,
        w: slotW,
        h: slotH,
        lastKey: '',
        flashTimer: 0,
      });

      if (i < MAX_WICK_SLOTS - 1) {
        const arrow = this.scene.add
          .text(sx + slotW + arrowGap * 0.5, topY + slotH * 0.5, '→', {
            fontFamily: FONT_MONO,
            fontSize: '13px',
            fontStyle: 'bold',
            color: PALETTE_HEX.lanternWarm,
          })
          .setOrigin(0.5)
          .setAlpha(0.72);
        children.push(arrow);
      }
    }

    const sectX = startX + slotsTotalW + sectGap;
    const sectBg = this.scene.add.graphics();
    sectBg.fillStyle(PALETTE.nightInk, 0.84);
    sectBg.fillRoundedRect(sectX, topY, sectW, slotH, 6);
    sectBg.lineStyle(1.3, PALETTE.ricePaper, 0.3);
    sectBg.strokeRoundedRect(sectX, topY, sectW, slotH, 6);

    const sectText = this.scene.add
      .text(sectX + sectW * 0.5, topY + slotH * 0.5, '灯芯 0/5', {
        fontFamily: FONT_SERIF,
        fontSize: '11.5px',
        color: '#B8AC99',
        align: 'center',
      })
      .setOrigin(0.5);

    children.push(sectBg, sectText);

    const container = this.scene.add
      .container(0, 0, children)
      .setScrollFactor(0)
      .setDepth(32)
      .setVisible(this.wickHudVisible);

    return { container, sectText };
  }

  private flashWickById(wickId: string): void {
    for (let i = 0; i < this.lastWicksSnapshot.length && i < this.wickSlots.length; i++) {
      if (this.lastWicksSnapshot[i].id === wickId) {
        this.wickSlots[i].flashTimer = 0.45;
      }
    }
  }

  private updateWickBarHud(wicks: readonly WickState[], dt: number): void {
    this.lastWicksSnapshot = wicks;
    if (!this.wickHudVisible) return;

    const sectCounts: Record<SectType, number> = {
      ember: 0,
      frost: 0,
      thunder: 0,
      shadow: 0,
      misc: 0,
    };

    for (let i = 0; i < MAX_WICK_SLOTS; i++) {
      const slot = this.wickSlots[i];
      if (slot.flashTimer > 0) {
        slot.flashTimer = Math.max(0, slot.flashTimer - dt);
      }

      const wick = i < wicks.length ? wicks[i] : null;
      if (wick) {
        sectCounts[wick.sect] += 1;
        if (wick.secondarySect) {
          sectCounts[wick.secondarySect] += 1;
        }
      }

      const flashing = slot.flashTimer > 0;
      const key = wick
        ? `${wick.id}|${wick.stacks}|${flashing ? 1 : 0}`
        : `empty|${i}|${flashing ? 1 : 0}`;

      if (key !== slot.lastKey) {
        slot.lastKey = key;
        const bg = slot.bg;
        bg.clear();

        bg.fillStyle(PALETTE.nightInk, wick ? 0.9 : 0.72);
        bg.fillRoundedRect(slot.x, slot.y, slot.w, slot.h, 6);

        if (wick) {
          const accent = SECT_COLORS[wick.sect];
          bg.fillStyle(accent, 0.95);
          bg.fillRoundedRect(slot.x + 2, slot.y + 2, slot.w - 4, 4, 2);
          if (wick.secondarySect) {
            bg.fillStyle(SECT_COLORS[wick.secondarySect], 0.95);
            bg.fillRoundedRect(
              slot.x + slot.w * 0.5,
              slot.y + 2,
              slot.w * 0.5 - 2,
              4,
              2,
            );
          }

          const def = WICKS_BY_ID[wick.id];
          const displayName = def ? def.name.slice(0, 3) : wick.id.slice(0, 4);
          slot.nameText.setText(displayName).setColor(PALETTE_HEX.ricePaper);
          const sectTag = wick.secondarySect
            ? `${SECT_SHORT_LABEL[wick.sect]}·${SECT_SHORT_LABEL[wick.secondarySect]}`
            : SECT_SHORT_LABEL[wick.sect];
          const stackTag = wick.stacks > 0 ? ` ×${wick.stacks}` : '';
          slot.metaText.setText(`${sectTag}${stackTag}`);
        } else {
          slot.nameText.setText(`${i + 1}`).setColor('#766A5C');
          slot.metaText.setText('');
        }

        bg.lineStyle(
          flashing ? 2.4 : 1.3,
          flashing ? PALETTE.lanternWarm : PALETTE.ricePaper,
          flashing ? 1.0 : wick ? 0.45 : 0.22,
        );
        bg.strokeRoundedRect(slot.x, slot.y, slot.w, slot.h, 6);
      }
    }

    // Build compact Sect count summary (threshold progression 2 / 3 / 5)
    const activeParts: string[] = [];
    const order: readonly SectType[] = ['ember', 'frost', 'thunder', 'shadow', 'misc'];
    for (let i = 0; i < order.length; i++) {
      const s = order[i];
      const count = sectCounts[s];
      if (count > 0) {
        const nextTier = count < 2 ? 2 : count < 3 ? 3 : 5;
        activeParts.push(`${SECT_SHORT_LABEL[s]} ${count}/${nextTier}`);
      }
    }

    const sectStr =
      activeParts.length > 0
        ? activeParts.slice(0, 3).join(' · ')
        : `灯芯 ${wicks.length}/${MAX_WICK_SLOTS}`;

    if (sectStr !== this.lastWickSectStr) {
      this.lastWickSectStr = sectStr;
      this.wickSectText
        .setText(sectStr)
        .setColor(activeParts.length > 0 ? PALETTE_HEX.lanternWarm : '#B8AC99');
    }
  }

  // --- Interim Bottom-Center Fanned Hand & Cast Preview HUD ---

  private initHandSlots(): void {
    for (let i = 0; i < MAX_HAND_SLOTS; i++) {
      const bg = this.scene.add.graphics();

      const keyBadge = this.scene.add
        .text(-HAND_CARD_W * 0.5 + 6, -HAND_CARD_H * 0.5 + 5, `${i + 1}`, {
          fontFamily: FONT_MONO,
          fontSize: '10px',
          fontStyle: 'bold',
          color: '#6E6051',
        })
        .setOrigin(0, 0);

      const elemLabel = this.scene.add
        .text(0, -18, '', {
          fontFamily: FONT_SERIF,
          fontSize: '12px',
          fontStyle: 'bold',
          color: PALETTE_HEX.inkBlack,
        })
        .setOrigin(0.5);

      const rankLabel = this.scene.add
        .text(0, 10, '', {
          fontFamily: FONT_MONO,
          fontSize: '25px',
          fontStyle: 'bold',
          color: PALETTE_HEX.inkBlack,
        })
        .setOrigin(0.5);

      const sealLabel = this.scene.add
        .text(0, 32, '', {
          fontFamily: FONT_SERIF,
          fontSize: '10px',
          fontStyle: 'bold',
          color: PALETTE_HEX.lanternWarm,
        })
        .setOrigin(0.5);

      const container = this.scene.add
        .container(0, 0, [bg, keyBadge, elemLabel, rankLabel, sealLabel])
        .setScrollFactor(0)
        .setDepth(33)
        .setVisible(false);

      this.handSlots.push({
        container,
        bg,
        keyBadge,
        elemLabel,
        rankLabel,
        sealLabel,
        hitX: 0,
        hitY: 0,
        lastKey: '',
      });
    }
  }

  private updateHandHud(
    snapshot: CombatSnapshot,
    selectedIndices: readonly number[],
    castPreview: ScoreBreakdown | null,
  ): void {
    if (!this.handHudVisible) return;

    const { width, height } = this.scene.scale;
    const cards = snapshot.cards;
    const hand = cards.hand;
    const count = Math.min(MAX_HAND_SLOTS, hand.length);
    this.activeHandCount = count;

    // 1. Live cast preview pill directly above the fanned hand
    let previewStr: string;
    let previewColor: string = PALETTE_HEX.ricePaper;
    const onCd = cards.castCooldownRemaining > 0.01;

    if (castPreview) {
      const handName = HAND_BASE_STATS[castPreview.handType]?.name ?? castPreview.handType;
      const fusionTag = castPreview.fusionType
        ? `【${FUSION_META[castPreview.fusionType].name}】`
        : '';
      const suffix = onCd
        ? ` · 冷却 ${cards.castCooldownRemaining.toFixed(1)}s`
        : ' · [E / 右键施放]';
      previewStr = `${handName}${fusionTag} · 筹码 ${castPreview.finalChips} × 倍率 ${castPreview.finalMult} ≈ ${castPreview.finalScore}${suffix}`;
      previewColor = onCd
        ? '#B8AC99'
        : castPreview.fusionType
          ? PALETTE_HEX.lanternWarm
          : PREVIEW_DARK_ELEMENT_HEX[castPreview.primaryElement];
    } else if (count > 0) {
      previewStr = onCd
        ? `施放冷却 ${cards.castCooldownRemaining.toFixed(1)}s · 按 1–${count} 预选符牌`
        : `按 1–${count} 选牌（最多 5 张）· E / 右键施放法术`;
      previewColor = PALETTE_HEX.ricePaper;
    } else {
      previewStr = '摸牌中…';
      previewColor = '#B8AC99';
    }

    if (previewStr !== this.lastPreviewStr) {
      this.lastPreviewStr = previewStr;
      this.handPreviewText.setText(previewStr);
      const pillW = Math.max(250, Math.min(640, this.handPreviewText.width + 28));
      const pillX = width * 0.5 - pillW * 0.5;
      const pillY = height - 160;
      this.handPreviewBg.clear();
      this.handPreviewBg.fillStyle(PALETTE.nightInk, 0.88);
      this.handPreviewBg.fillRoundedRect(pillX, pillY, pillW, 26, 6);
      this.handPreviewBg.lineStyle(1.3, PALETTE.ricePaper, 0.34);
      this.handPreviewBg.strokeRoundedRect(pillX, pillY, pillW, 26, 6);
    }
    if (previewColor !== this.lastPreviewColor) {
      this.lastPreviewColor = previewColor;
      this.handPreviewText.setColor(previewColor);
    }

    // 2. Slim draw-progress bar & bottom-right deck/discard count
    const metaG = this.handMetaGraphics;
    metaG.clear();
    const progW = 220;
    const progX = width * 0.5 - progW * 0.5;
    const progY = height - 10;
    metaG.fillStyle(PALETTE.nightInk, 0.8);
    metaG.fillRoundedRect(progX, progY, progW, 5, 2.5);
    metaG.fillStyle(PALETTE.lanternWarm, 0.9);
    metaG.fillRoundedRect(
      progX + 1,
      progY + 1,
      (progW - 2) * clamp(cards.drawProgress, 0, 1),
      3,
      1.5,
    );

    const deckStr = `牌库 ${cards.drawPileCount} · 弃牌 ${cards.discardPileCount}`;
    if (deckStr !== this.lastDeckStr) {
      this.lastDeckStr = deckStr;
      this.handDeckText.setText(deckStr);
    }
    const deckPillW = Math.max(128, this.handDeckText.width + 20);
    metaG.fillStyle(PALETTE.nightInk, 0.78);
    metaG.fillRoundedRect(width - 14 - deckPillW, height - 34, deckPillW, 24, 5);
    metaG.lineStyle(1.1, PALETTE.ricePaper, 0.24);
    metaG.strokeRoundedRect(width - 14 - deckPillW, height - 34, deckPillW, 24, 5);

    // 3. Fanned Xuan-paper cards at bottom-center
    const spacing = count > 6 ? 60 : 66;
    const totalW = (count - 1) * spacing;
    const centerX = width * 0.5;
    const baseY = height - 60;

    for (let i = 0; i < MAX_HAND_SLOTS; i++) {
      const slot = this.handSlots[i];
      if (i >= count) {
        slot.container.setVisible(false);
        slot.lastKey = '';
        continue;
      }

      const card = hand[i];
      const selected = selectedIndices.includes(i);
      const offsetRatio = count > 1 ? (i / (count - 1)) * 2 - 1 : 0; // -1..1
      const x = centerX - totalW * 0.5 + i * spacing;
      const archY = Math.abs(offsetRatio) * Math.abs(offsetRatio) * 8;
      const y = baseY + archY - (selected ? 18 : 0);
      const rot = offsetRatio * 0.085;

      slot.hitX = x;
      slot.hitY = y;
      slot.container
        .setPosition(x, y)
        .setRotation(rot)
        .setDepth(selected ? 35 : 33)
        .setVisible(true);

      const renderKey = `${card.id}|${card.seal}|${selected ? 1 : 0}`;
      if (renderKey !== slot.lastKey) {
        slot.lastKey = renderKey;
        const elemHex = ELEMENT_HEX[card.element];
        const elemNum = ELEMENT_COLORS[card.element];
        const badge = ELEMENT_BADGE[card.element];

        const bg = slot.bg;
        bg.clear();
        // Drop shadow
        bg.fillStyle(PALETTE.nightInk, 0.35);
        bg.fillRoundedRect(
          -HAND_CARD_W * 0.5 + 2,
          -HAND_CARD_H * 0.5 + 3,
          HAND_CARD_W,
          HAND_CARD_H,
          6,
        );
        // Xuan paper body
        bg.fillStyle(selected ? 0xfaf5e8 : PALETTE.ricePaper, 0.98);
        bg.fillRoundedRect(
          -HAND_CARD_W * 0.5,
          -HAND_CARD_H * 0.5,
          HAND_CARD_W,
          HAND_CARD_H,
          6,
        );
        // Element accent top bar
        bg.fillStyle(elemNum, 0.95);
        bg.fillRoundedRect(
          -HAND_CARD_W * 0.5 + 2,
          -HAND_CARD_H * 0.5 + 2,
          HAND_CARD_W - 4,
          6,
          3,
        );
        // Border (warm lantern highlight when selected, Ink Black otherwise)
        bg.lineStyle(
          selected ? 2.6 : 1.6,
          selected ? PALETTE.lanternWarm : PALETTE.inkBlack,
          0.95,
        );
        bg.strokeRoundedRect(
          -HAND_CARD_W * 0.5,
          -HAND_CARD_H * 0.5,
          HAND_CARD_W,
          HAND_CARD_H,
          6,
        );

        slot.elemLabel.setText(`${badge.label}·${badge.glyph}`).setColor(elemHex);
        slot.rankLabel.setText(`${card.rank}`).setColor(PALETTE_HEX.inkBlack);
        slot.sealLabel.setText(SEAL_SHORT[card.seal]);
      }
    }
  }

  /**
   * Top-center Xuan-paper Boss HP Bar (y = 104/134px, dynamically clearing the 5-slot Wick Bar & Sect pills).
   * Styled strictly to ART_UI_DIRECTION.md §7: light rice paper #F3ECDD + 1.5px ink border + cinnabar bar + 50% Phase 2 notch.
   */
  private createBossHud(width: number): {
    container: Phaser.GameObjects.Container;
    barGraphics: Phaser.GameObjects.Graphics;
    titleText: Phaser.GameObjects.Text;
    hpText: Phaser.GameObjects.Text;
  } {
    const cx = Math.round(width * 0.5);
    this.bossHudBaseX = cx;
    const topY = 104;
    const panelW = 468;

    const container = this.scene.add
      .container(cx, topY)
      .setScrollFactor(0)
      .setDepth(38)
      .setVisible(false);

    const barGraphics = this.scene.add.graphics();

    const titleText = this.scene.add
      .text(-panelW * 0.5 + 14, 11, '', {
        fontFamily: FONT_SERIF,
        fontSize: '13.5px',
        fontStyle: 'bold',
        color: PALETTE_HEX.inkBlack,
      })
      .setOrigin(0, 0.5);

    const hpText = this.scene.add
      .text(panelW * 0.5 - 14, 11, '', {
        fontFamily: FONT_MONO,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#2F2821',
      })
      .setOrigin(1, 0.5);

    container.add([barGraphics, titleText, hpText]);
    return { container, barGraphics, titleText, hpText };
  }

  private updateBossHud(
    boss: BossStateSnapshot | null,
    hasWicks: boolean,
    dt: number,
  ): void {
    if (!boss || boss.hp <= 0) {
      this.lastBossBarVisible = false;
      if (this.bossHudContainer.visible) {
        this.bossHudContainer.setVisible(false);
      }
      return;
    }

    const targetY =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : hasWicks
          ? 134
          : 104;
    const hudShakeOffsetX =
      this.bossHudShakeTimer > 0 && !this.isMotionReduced()
        ? Math.sin(this.renderTime * 115) *
          this.bossHudShakeAmp *
          clamp(
            this.bossHudShakeTimer / Math.max(0.01, this.bossHudShakeDuration),
            0,
            1,
          ) *
          this.shakeScale
        : 0;
    const targetX = this.bossHudBaseX + hudShakeOffsetX;
    if (
      Math.abs(this.bossHudContainer.x - targetX) > 0.05 ||
      this.bossHudContainer.y !== targetY
    ) {
      this.bossHudContainer.setPosition(targetX, targetY);
    }

    const panelW = 468;
    const panelH = 44;
    const left = -panelW * 0.5;
    const top = 0;

    if (!this.bossHudContainer.visible) {
      this.bossHudContainer.setVisible(true);
      this.bossDisplayHpRatio = boss.maxHp > 0 ? clamp(boss.hp / boss.maxHp, 0, 1) : 1;
    }

    const ratio = boss.maxHp > 0 ? clamp(boss.hp / boss.maxHp, 0, 1) : 0;
    const lerp = 1 - Math.exp(-8 * dt);
    this.bossDisplayHpRatio += (ratio - this.bossDisplayHpRatio) * lerp;
    if (Math.abs(this.bossDisplayHpRatio - ratio) < 0.001) {
      this.bossDisplayHpRatio = ratio;
    }

    const inTransition = boss.phaseTransitionTimer > 0;
    const isExposed = (boss.exposeTimer ?? 0) > 0 && !inTransition;
    const flashActive =
      this.bossHudFlashTimer > 0 || this.bossHudPhaseBreakFlashTimer > 0;
    const isInkSea = boss.bossId === 'ink_sea_lord';
    const isPavilion = boss.bossId === 'thousand_lantern_pavilion';
    const phaseLabel = isInkSea
      ? boss.phase >= 3
        ? '三相'
        : boss.phase === 2
          ? '二相'
          : '一相'
      : isPavilion
        ? boss.phase >= 2
          ? '二重檐'
          : '一重檐'
        : boss.phase >= 2
          ? '二阶'
          : '一阶';
    const isHighLamp = boss.isHighLampVariant === true;
    const isSealBacklash = isExposed && (boss.exposeDamageMult ?? 1.2) > 1.21;
    const highLampTag = isHighLamp ? ' · 高灯' : '';
    const isFinalStretchHud =
      isInkSea && boss.phase >= 3 && !inTransition && ratio <= 0.2;
    const finalStretchUrgency = isFinalStretchHud
      ? this.isMotionReduced()
        ? 0.8
        : 0.55 + 0.45 * Math.sin(this.renderTime * 7.5)
      : 0;
    const titleStr =
      boss.bossId === 'paper_judge' && inTransition
        ? isHighLamp
          ? '灯魇 · 纸面判官 · 高灯二相（免伤）'
          : '灯魇 · 纸面判官 · 二阶觉醒（免伤）'
        : isInkSea && inTransition
          ? boss.phase >= 3
            ? isHighLamp
              ? '灯魇 · 墨海之主 · 高灯三相（免伤）'
              : '灯魇 · 墨海之主 · 三相吞海（免伤）'
            : isHighLamp
              ? '灯魇 · 墨海之主 · 高灯二相（免伤）'
              : '灯魇 · 墨海之主 · 二相破墨（免伤）'
          : isPavilion && inTransition
            ? isHighLamp
              ? '灯魇 · 千灯阁 · 高灯二相（免伤）'
              : '灯魇 · 千灯阁 · 二重檐觉醒（免伤）'
            : isExposed
              ? `灯魇 · ${boss.nameZh}${highLampTag} · ${phaseLabel} · ${isSealBacklash ? '墨印反噬' : '露绽易伤'}`
              : isFinalStretchHud
                ? `灯魇 · ${boss.nameZh}${highLampTag} · ${phaseLabel} · 决胜残息`
                : isInkSea || isPavilion
                  ? `灯魇 · ${boss.nameZh}${highLampTag} · ${phaseLabel}`
                  : isHighLamp
                    ? `灯魇 · ${boss.nameZh} · 高灯（${phaseLabel}）`
                    : `灯魇 · ${boss.nameZh}（${phaseLabel}）`;
    if (titleStr !== this.lastBossTitleStr) {
      this.lastBossTitleStr = titleStr;
      this.bossHudTitleText.setText(titleStr);
    }

    const hpStr = `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`;
    if (hpStr !== this.lastBossHpStr) {
      this.lastBossHpStr = hpStr;
      this.bossHudHpText.setText(hpStr);
    }

    const qRatio = Math.round(ratio * 2000);
    const qDisplayRatio = Math.round(this.bossDisplayHpRatio * 2000);
    const qUrgency = isFinalStretchHud ? Math.round(finalStretchUrgency * 12) : -1;
    if (
      this.lastBossBarVisible &&
      !flashActive &&
      !this.lastBossBarFlashActive &&
      qRatio === this.lastBossBarRatio &&
      qDisplayRatio === this.lastBossBarDisplayRatio &&
      qUrgency === this.lastBossBarUrgencyQ &&
      inTransition === this.lastBossBarInTransition &&
      isExposed === this.lastBossBarExposed &&
      boss.phase === this.lastBossBarPhase &&
      boss.maxPhases === this.lastBossBarMaxPhases
    ) {
      return;
    }
    this.lastBossBarVisible = true;
    this.lastBossBarRatio = qRatio;
    this.lastBossBarDisplayRatio = qDisplayRatio;
    this.lastBossBarUrgencyQ = qUrgency;
    this.lastBossBarInTransition = inTransition;
    this.lastBossBarExposed = isExposed;
    this.lastBossBarFlashActive = flashActive;
    this.lastBossBarPhase = boss.phase;
    this.lastBossBarMaxPhases = boss.maxPhases;

    const g = this.bossHudBarGraphics;
    g.clear();

    // Soft ink drop shadow (direct fillRect avoids per-frame Phaser GraphicsWebGLRenderer earcut!)
    g.fillStyle(PALETTE.nightInk, 0.28);
    g.fillRect(left + 2, top + 3, panelW, panelH);

    // Warm Xuan-paper card backdrop (#F3ECDD) + crisp ink/lantern-gold/final-stretch border
    g.fillStyle(0xf3ecdd, 0.96);
    g.fillRect(left, top, panelW, panelH);

    const highlightBorder =
      inTransition || isExposed || this.bossHudPhaseBreakFlashTimer > 0;
    g.lineStyle(
      highlightBorder || isFinalStretchHud ? 2.4 : 1.5,
      highlightBorder
        ? PALETTE.lanternWarm
        : isFinalStretchHud
          ? DANGER_VERMILION
          : PALETTE.inkBlack,
      isFinalStretchHud ? 0.78 + 0.22 * finalStretchUrgency : 0.96,
    );
    g.strokeRect(left, top, panelW, panelH);

    if (isFinalStretchHud) {
      // Inner gilded final-stretch rim + twin corner urgency accents (pure strokeRect/fillRect -> preserves triangleOps === 2!)
      g.lineStyle(1.3, PALETTE.lanternWarm, 0.6 + 0.35 * finalStretchUrgency);
      g.strokeRect(left + 2.5, top + 2.5, panelW - 5, panelH - 5);
      g.fillStyle(PALETTE.lanternWarm, 0.78 + 0.22 * finalStretchUrgency);
      g.fillRect(left + panelW - 10, top + 7, 4, 9);
    }

    // Subtle decorative cinnabar/gold seal square beside title
    g.fillStyle(
      isExposed || isFinalStretchHud ? PALETTE.lanternWarm : EMBER_CINNABAR_FILL,
      0.94,
    );
    g.fillRect(left + 6, top + 7, 4, 9);

    // HP bar trough
    const barX = left + 12;
    const barY = top + 24;
    const barW = panelW - 24;
    const barH = 12;

    g.fillStyle(0x2a241e, 0.9);
    g.fillRect(barX, barY, barW, barH);

    // Smooth golden damage-drain trail (flashes incandescent ivory-gold on heavy/expose impact!)
    const trailW = barW * Math.max(ratio, this.bossDisplayHpRatio);
    if (trailW > 1) {
      const hitFlashFrac =
        this.bossHudFlashTimer > 0
          ? clamp(
              this.bossHudFlashTimer / Math.max(0.01, this.bossHudFlashDuration),
              0,
              1,
            )
          : 0;
      g.fillStyle(
        hitFlashFrac > 0.25 ? 0xfff3d6 : PALETTE.lanternWarm,
        hitFlashFrac > 0 ? 0.76 + 0.24 * hitFlashFrac : 0.72,
      );
      g.fillRect(barX, barY, trailW, barH);
    }

    // Crisp cinnabar HP fill
    const fillW = barW * ratio;
    if (fillW > 1) {
      g.fillStyle(EMBER_CINNABAR_FILL, 0.98);
      g.fillRect(barX, barY, fillW, barH);
      // Top paper-warm specular highlight strip along bar
      g.fillStyle(0xffe6d4, 0.25);
      g.fillRect(barX + 1, barY + 1, Math.max(0, fillW - 2), 3);
      // Brief incandescent flash sheen across the remaining bar on heavy/expose blows
      if (this.bossHudFlashTimer > 0) {
        const sheenAlpha =
          clamp(
            this.bossHudFlashTimer / Math.max(0.01, this.bossHudFlashDuration),
            0,
            1,
          ) * (this.bossHudFlashIsExpose ? 0.56 : 0.36);
        g.fillStyle(this.bossHudFlashIsExpose ? 0xfff3d6 : 0xffffff, sheenAlpha);
        g.fillRect(barX, barY, fillW, barH);
      }
    }

    // HP trough crisp ink outline
    g.lineStyle(1.2, PALETTE.inkBlack, 0.9);
    g.strokeRect(barX, barY, barW, barH);

    // Phase divider tick notches & indicator pips (33% & 66% for 3-phase Bosses; 50% for 2-phase Bosses)
    const phaseBreakFlare = clamp(this.bossHudPhaseBreakFlashTimer / 0.42, 0, 1);
    if (boss.maxPhases >= 3) {
      for (let n = 1; n <= 2; n++) {
        const frac = n === 1 ? 1 / 3 : 2 / 3;
        const requiredPhase = n === 1 ? 3 : 2;
        const notchX = barX + barW * frac;
        if (phaseBreakFlare > 0 && boss.phase === requiredPhase) {
          g.fillStyle(PALETTE.lanternWarm, phaseBreakFlare * 0.55);
          this.fillDiscFast(
            g,
            notchX,
            barY + barH * 0.5,
            8 + (1 - phaseBreakFlare) * 10,
            CIRCLE_LUT_12,
          );
        }
        g.lineStyle(2.0, 0xf3ecdd, 0.95);
        g.lineBetween(notchX, barY - 1, notchX, barY + barH + 1);
        g.lineStyle(1.2, PALETTE.inkBlack, 0.95);
        g.lineBetween(notchX, barY - 2, notchX, barY + barH + 2);
        g.fillStyle(boss.phase >= requiredPhase ? PALETTE.lanternWarm : 0xf3ecdd, 1);
        g.fillTriangle(
          notchX,
          barY - 5,
          notchX - 3.5,
          barY - 1,
          notchX + 3.5,
          barY - 1,
        );
      }
    } else {
      const notchX = barX + barW * 0.5;
      if (phaseBreakFlare > 0 && boss.phase >= 2) {
        g.fillStyle(PALETTE.lanternWarm, phaseBreakFlare * 0.58);
        this.fillDiscFast(
          g,
          notchX,
          barY + barH * 0.5,
          8 + (1 - phaseBreakFlare) * 11,
          CIRCLE_LUT_12,
        );
      }
      g.lineStyle(2.0, 0xf3ecdd, 0.95);
      g.lineBetween(notchX, barY - 1, notchX, barY + barH + 1);
      g.lineStyle(1.2, PALETTE.inkBlack, 0.95);
      g.lineBetween(notchX, barY - 2, notchX, barY + barH + 2);
      g.fillStyle(boss.phase >= 2 ? PALETTE.lanternWarm : 0xf3ecdd, 1);
      g.fillTriangle(
        notchX,
        barY - 5,
        notchX - 3.5,
        barY - 1,
        notchX + 3.5,
        barY - 1,
      );
    }
  }

  /**
   * Screen-space cinnabar seal compass (深墨底 + 朱砂印章尖角方位箭头) clamped to the
   * viewport safe box when Paper Judge moves near/outside the camera view.
   * Pulse accelerates whenever the Boss is winding up an attack.
   */
  private hideBossPhaseBanner(): void {
    if (this.bossPhaseBannerVisible) {
      this.bossPhaseBannerGraphics.clear().setVisible(false);
      this.bossPhaseBannerTitleText.setVisible(false);
      this.bossPhaseBannerSubText.setVisible(false);
      this.bossPhaseBannerVisible = false;
    }
  }

  /**
   * Non-blocking calligraphic phase-transition banner AND Boss killing-blow seal banner
   * (`「墨海尽退 · 破晓长明」` on Night 20, `「千灯熄尽 · 夜雾初散」` on Night 14,
   * `「朱笔折墨 · 判官伏诛」` on Night 7), positioned safely beneath the top wick rack / Boss HP bar (zero earcut).
   */
  private updateBossPhaseBanner(
    boss: BossStateSnapshot | null,
    hasWicks: boolean,
    inCombat = true,
  ): void {
    // 1. Boss Killing-Blow Victory Seal Banner (takes over cleanly during the 1.00s–1.50s victory buffer!)
    if (
      (!boss || boss.hp <= 0) &&
      inCombat &&
      this.bossVictoryClimaxKind !== null &&
      this.bossVictoryClimaxTimer > 0
    ) {
      const st = computeEndgameVictoryClimaxState(
        this.bossVictoryClimaxKind,
        this.bossVictoryClimaxDuration - this.bossVictoryClimaxTimer,
        this.bossVictoryClimaxDuration,
        this.bossVictoryStartInset,
        this.isMotionReduced(),
      );
      const alpha = st.bannerAlpha;
      if (alpha <= 0.02) {
        this.hideBossPhaseBanner();
        return;
      }
      const isFinal = this.bossVictoryClimaxKind === 'ink_sea_lord';
      const isPaperJudge = this.bossVictoryClimaxKind === 'paper_judge';
      const titleStr = isFinal
        ? '「墨海尽退 · 破晓长明」'
        : isPaperJudge
          ? '「朱笔折墨 · 判官伏诛」'
          : '「千灯熄尽 · 夜雾初散」';
      const subStr = isFinal
        ? '墨海之主已伏 · 二十夜长夜破晓'
        : isPaperJudge
          ? '初关既破 · 踏入中盘夜局'
          : '四象灯阵已破 · 终夜征途启程';

      if (titleStr !== this.lastBossPhaseBannerTitle) {
        this.lastBossPhaseBannerTitle = titleStr;
        this.bossPhaseBannerTitleText.setText(titleStr);
      }
      if (subStr !== this.lastBossPhaseBannerSub) {
        this.lastBossPhaseBannerSub = subStr;
        this.bossPhaseBannerSubText.setText(subStr);
      }
      if (this.lastBossPhaseBannerDark !== isFinal) {
        this.lastBossPhaseBannerDark = isFinal;
        this.bossPhaseBannerTitleText.setColor(
          isFinal ? PALETTE_HEX.lanternWarm : PALETTE_HEX.inkBlack,
        );
        this.bossPhaseBannerSubText.setColor(isFinal ? '#F3ECDD' : '#5C4A38');
      }

      const viewW = this.scene.scale.width || 1280;
      const cx = viewW * 0.5;
      const wickSafeTop =
        this.externalBossHudTopY !== null
          ? this.externalBossHudTopY
          : hasWicks
            ? 134
            : 104;
      const bannerTop = wickSafeTop + 14;
      const minBannerW = isFinal ? 416 : 360;
      const rawTitleW = this.bossPhaseBannerTitleText.width;
      const rawSubW = this.bossPhaseBannerSubText.width;
      const measuredW = Math.max(
        Number.isFinite(rawTitleW) ? rawTitleW : 0,
        Number.isFinite(rawSubW) ? rawSubW : 0,
      );
      const bannerW = Math.min(
        Math.max(minBannerW, viewW - 40),
        Math.max(minBannerW, Math.ceil(measuredW) + 56),
      );
      const bannerH = isFinal ? 56 : 50;
      const left = cx - bannerW * 0.5;
      const riseOffsetY = this.isMotionReduced() ? 0 : (1 - clamp(st.progress / 0.16, 0, 1)) * 8;
      const top = bannerTop + riseOffsetY;

      const g = this.bossPhaseBannerGraphics;
      g.clear();
      if (!this.bossPhaseBannerVisible) {
        g.setVisible(true);
        this.bossPhaseBannerTitleText.setVisible(true);
        this.bossPhaseBannerSubText.setVisible(true);
        this.bossPhaseBannerVisible = true;
      }

      // Ceremonial scroll plaque + double gilded border + calligraphic dawn wing rules (zero earcut)
      g.fillStyle(PALETTE.nightInk, 0.36 * alpha);
      g.fillRect(left + 3, top + 4, bannerW, bannerH);
      g.fillStyle(isFinal ? PALETTE.nightInk : 0xf6f0e2, 0.96 * alpha);
      g.fillRect(left, top, bannerW, bannerH);
      g.lineStyle(isFinal ? 2.6 : 2.0, PALETTE.lanternWarm, 0.98 * alpha);
      g.strokeRect(left, top, bannerW, bannerH);
      g.lineStyle(1.2, isFinal ? 0xfff3d6 : PALETTE.inkBlack, (isFinal ? 0.78 : 0.65) * alpha);
      g.strokeRect(left + 5, top + 5, bannerW - 10, bannerH - 10);

      // Twin side dawn-gold seal accents + extending calligraphic flourish wings
      g.fillStyle(PALETTE.lanternWarm, 0.92 * alpha);
      g.fillRect(left + 10, top + 12, 4, bannerH - 24);
      g.fillRect(left + bannerW - 14, top + 12, 4, bannerH - 24);
      const wingLen = (isFinal ? 72 : 44) * clamp(st.progress / 0.22, 0.25, 1);
      const midY = top + bannerH * 0.5;
      g.lineStyle(2.2, PALETTE.lanternWarm, 0.88 * alpha);
      g.lineBetween(left - 6, midY, left - 6 - wingLen, midY);
      g.lineBetween(left + bannerW + 6, midY, left + bannerW + 6 + wingLen, midY);
      g.lineStyle(1.1, 0xfff3d6, 0.82 * alpha);
      g.lineBetween(left - 6, midY - 4, left - 6 - wingLen * 0.62, midY - 4);
      g.lineBetween(left + bannerW + 6, midY - 4, left + bannerW + 6 + wingLen * 0.62, midY - 4);

      this.bossPhaseBannerTitleText
        .setPosition(cx, top + (isFinal ? 20 : 18))
        .setAlpha(alpha);
      this.bossPhaseBannerSubText
        .setPosition(cx, top + (isFinal ? 40 : 36))
        .setAlpha(alpha * 0.94);
      return;
    }

    if (
      !boss ||
      boss.hp <= 0 ||
      boss.phaseTransitionTimer <= 0 ||
      boss.phase < 2
    ) {
      this.hideBossPhaseBanner();
      return;
    }

    const p = clamp(boss.attackTelegraphProgress, 0, 1);
    const fadeIn = clamp(0.18 + p / 0.14, 0, 1);
    const fadeOut = clamp((1 - p) / 0.22, 0, 1);
    const alpha = Math.min(fadeIn, fadeOut);
    if (alpha <= 0.02) {
      this.hideBossPhaseBanner();
      return;
    }

    const isInkSea = boss.bossId === 'ink_sea_lord';
    const isPavilion = boss.bossId === 'thousand_lantern_pavilion';
    const isHighLamp = boss.isHighLampVariant === true;
    const isDarkClimax = isInkSea && boss.phase >= 3;
    const titleStr = isInkSea
      ? isDarkClimax
        ? isHighLamp
          ? '「三相 · 墨印裂界」'
          : '「三相 · 墨海吞天」'
        : '「二相 · 裂纸破墨」'
      : isPavilion
        ? isHighLamp
          ? '「二相 · 走马轮灯」'
          : '「二重檐 · 千灯齐明」'
        : isHighLamp
          ? '「二相 · 朱笔勾决」'
          : '「二阶 · 判官提笔」';
    const subStr = isInkSea
      ? isDarkClimax
        ? isHighLamp
          ? '高灯真招 · 内外裂界交替与回潮墨球（免伤）'
          : '终局墨潮内侵 · 镇海漩涡三连发（转相免伤）'
        : '墨海内侵加速 · 深渊触须双波连斩（转相免伤）'
      : isPavilion
        ? isHighLamp
          ? '高灯真招 · 四柱切线三连与公转逆旋（免伤）'
          : '四柱齐燃 · 灯阵双波与千灯轮转（转相免伤）'
        : isHighLamp
          ? '高灯真招 · 十字连射与延迟朱砂勾印（免伤）'
          : '扇阵二连追袭 · 镇纸扩散六星（转相免伤）';

    if (titleStr !== this.lastBossPhaseBannerTitle) {
      this.lastBossPhaseBannerTitle = titleStr;
      this.bossPhaseBannerTitleText.setText(titleStr);
    }
    if (subStr !== this.lastBossPhaseBannerSub) {
      this.lastBossPhaseBannerSub = subStr;
      this.bossPhaseBannerSubText.setText(subStr);
    }
    if (this.lastBossPhaseBannerDark !== isDarkClimax) {
      this.lastBossPhaseBannerDark = isDarkClimax;
      this.bossPhaseBannerTitleText.setColor(
        isDarkClimax ? PALETTE_HEX.lanternWarm : PALETTE_HEX.inkBlack,
      );
      this.bossPhaseBannerSubText.setColor(isDarkClimax ? '#E9E1CF' : '#5C4A38');
    }

    const viewW = this.scene.scale.width || 1280;
    const cx = viewW * 0.5;
    const bossBarTop =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : hasWicks
          ? 134
          : 104;
    const bannerTop = bossBarTop + 54;
    const minBannerW = isDarkClimax ? 356 : 332;
    const rawTitleW = this.bossPhaseBannerTitleText.width;
    const rawSubW = this.bossPhaseBannerSubText.width;
    const measuredW = Math.max(
      Number.isFinite(rawTitleW) ? rawTitleW : 0,
      Number.isFinite(rawSubW) ? rawSubW : 0,
    );
    const bannerW = Math.min(
      Math.max(minBannerW, viewW - 40),
      Math.max(minBannerW, Math.ceil(measuredW) + 40),
    );
    const bannerH = 48;
    const left = cx - bannerW * 0.5;
    const slideOffsetY = (1 - fadeIn) * -8;
    const top = bannerTop + slideOffsetY;

    const g = this.bossPhaseBannerGraphics;
    g.clear();
    if (!this.bossPhaseBannerVisible) {
      g.setVisible(true);
      this.bossPhaseBannerTitleText.setVisible(true);
      this.bossPhaseBannerSubText.setVisible(true);
      this.bossPhaseBannerVisible = true;
    }

    // Soft ink shadow + Xuan-paper (P2) or Night-ink climax (P3) calligraphy slip
    g.fillStyle(PALETTE.nightInk, 0.32 * alpha);
    g.fillRect(left + 2, top + 3, bannerW, bannerH);
    g.fillStyle(isDarkClimax ? PALETTE.nightInk : 0xf3ecdd, 0.94 * alpha);
    g.fillRect(left, top, bannerW, bannerH);
    g.lineStyle(
      isDarkClimax ? 2.2 : 1.8,
      isDarkClimax ? PALETTE.lanternWarm : PALETTE.inkBlack,
      0.95 * alpha,
    );
    g.strokeRect(left, top, bannerW, bannerH);
    // Inner warm-gold calligraphic rule + twin corner ticks
    g.lineStyle(1.1, PALETTE.lanternWarm, (isDarkClimax ? 0.65 : 0.72) * alpha);
    g.strokeRect(left + 4, top + 4, bannerW - 8, bannerH - 8);

    this.bossPhaseBannerTitleText
      .setPosition(cx, top + 17)
      .setAlpha(alpha);
    this.bossPhaseBannerSubText
      .setPosition(cx, top + 35)
      .setAlpha(alpha * 0.92);
  }

  private hideBossOffscreenIndicator(): void {
    if (this.bossOffscreenVisible) {
      this.bossOffscreenGraphics.clear().setVisible(false);
      this.bossOffscreenVisible = false;
    }
  }

  private updateBossOffscreenIndicator(
    boss: BossStateSnapshot | null,
    enemies: readonly EnemyEntity[],
    hasWicks: boolean,
  ): void {
    if (!boss || boss.hp <= 0) {
      this.hideBossOffscreenIndicator();
      return;
    }

    let bossEntity: EnemyEntity | null = null;
    for (let i = 0; i < enemies.length; i++) {
      if (enemies[i].id === boss.enemyId) {
        bossEntity = enemies[i];
        break;
      }
    }
    if (!bossEntity || bossEntity.hp <= 0) {
      this.hideBossOffscreenIndicator();
      return;
    }

    const cam = this.scene.cameras?.main;
    if (!cam || cam.width <= 0 || cam.height <= 0) {
      this.hideBossOffscreenIndicator();
      return;
    }

    const viewW = cam.width;
    const viewH = cam.height;
    const zoom = cam.zoom > 0 ? cam.zoom : 1;
    const halfViewW = viewW * 0.5;
    const halfViewH = viewH * 0.5;
    const screenX = (bossEntity.x - cam.scrollX - halfViewW) * zoom + halfViewW;
    const screenY = (bossEntity.y - cam.scrollY - halfViewH) * zoom + halfViewH;

    // Safe frame clearing top opaque Boss HUD bar (+44px + 3px shadow + 27px arrowhead tip) and bottom 216px hand dock (+28px arrowhead tip)
    const bossBarTop =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : hasWicks
          ? 134
          : 104;
    const safeMinX = 44;
    const safeMaxX = Math.max(safeMinX + 40, viewW - 44);
    // Keep compass stamp + 24px charging halo strictly below Night Opening Banner (bossBarTop + 112)
    // and Boss Phase Transition Banner (bossBarTop + 102) whenever either top banner is visible
    const northClearanceY = this.nightBannerContainer.visible
      ? Math.min(viewH * 0.46, bossBarTop + 138)
      : this.bossPhaseBannerVisible || boss.phaseTransitionTimer > 0
        ? Math.min(viewH * 0.45, bossBarTop + 128)
        : Math.min(viewH * 0.42, bossBarTop + 78);
    const safeMinY = northClearanceY;
    const safeMaxY = Math.max(safeMinY + 40, viewH - CAMERA_BOTTOM_MARGIN_PX - 28);

    const edgePad = 24;
    const isNearOrOffscreen =
      screenX < edgePad ||
      screenX > viewW - edgePad ||
      screenY < edgePad + 48 ||
      screenY > viewH - 108;

    if (!isNearOrOffscreen) {
      this.hideBossOffscreenIndicator();
      return;
    }

    const cx = (safeMinX + safeMaxX) * 0.5;
    const cy = (safeMinY + safeMaxY) * 0.5;
    const dx = screenX - cx;
    const dy = screenY - cy;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-4 ? dx / dist : 0;
    const ny = dist > 1e-4 ? dy / dist : -1;

    // Ray-box intersection onto safe box perimeter [safeMinX, safeMaxX] x [safeMinY, safeMaxY]
    const halfW = (safeMaxX - safeMinX) * 0.5;
    const halfH = (safeMaxY - safeMinY) * 0.5;
    const tx = Math.abs(nx) > 1e-5 ? halfW / Math.abs(nx) : Number.POSITIVE_INFINITY;
    const ty = Math.abs(ny) > 1e-5 ? halfH / Math.abs(ny) : Number.POSITIVE_INFINITY;
    const scaleT = Math.min(tx, ty);

    this.bossOffscreenPosX = clamp(cx + nx * scaleT, safeMinX, safeMaxX);
    this.bossOffscreenPosY = clamp(cy + ny * scaleT, safeMinY, safeMaxY);
    const invZoom = 1 / zoom;
    const drawX =
      zoom === 1 ? this.bossOffscreenPosX : (this.bossOffscreenPosX - halfViewW) * invZoom + halfViewW;
    const drawY =
      zoom === 1 ? this.bossOffscreenPosY : (this.bossOffscreenPosY - halfViewH) * invZoom + halfViewH;

    const isCharging =
      boss.attackKind !== 'none' || boss.aimLines.length > 0 || boss.phaseTransitionTimer > 0;
    const pulseFreq = isCharging ? 18 : 6;
    const pulse = 0.5 + 0.5 * Math.sin(this.renderTime * pulseFreq);

    const g = this.bossOffscreenGraphics;
    g.clear().setVisible(true);
    this.bossOffscreenVisible = true;

    const ang = Math.atan2(ny, nx);
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const perpX = -sin;
    const perpY = cos;

    // Outer pulsing cinnabar seal halo when Boss is charging a move
    if (isCharging) {
      g.lineStyle(2.2 * invZoom, DANGER_VERMILION, 0.42 + pulse * 0.48);
      this.strokeRingFast(g, drawX, drawY, (19 + pulse * 5) * invZoom, CIRCLE_LUT_16);
    }

    // Deep ink square stamp backdrop + crisp vermilion seal border (direct fillRect/fillDiscFast, zero earcut)
    const halfBox = 12 * invZoom;
    g.fillStyle(PALETTE.nightInk, 0.92);
    g.fillRect(drawX - halfBox, drawY - halfBox, halfBox * 2, halfBox * 2);
    g.lineStyle(2.0 * invZoom, DANGER_VERMILION, 0.86 + pulse * 0.14);
    g.strokeRect(drawX - halfBox, drawY - halfBox, halfBox * 2, halfBox * 2);

    // Inner vermilion seal dot (bright ivory core glint while charging)
    g.fillStyle(DANGER_VERMILION, 0.88 + pulse * 0.12);
    this.fillDiscFast(g, drawX, drawY, (isCharging ? 5.2 + pulse * 1.4 : 4.4) * invZoom, CIRCLE_LUT_6);
    if (isCharging) {
      g.fillStyle(0xfff3d6, 0.72 + pulse * 0.28);
      this.fillDiamondFast(g, drawX, drawY, 2.4 * invZoom);
    }

    // Outward-pointing cinnabar arrowhead pointing directly toward Paper Judge
    const tipDist = (24 + (isCharging ? pulse * 3 : 0)) * invZoom;
    const baseDist = 13 * invZoom;
    const wing = 7.5 * invZoom;
    const tipX = drawX + cos * tipDist;
    const tipY = drawY + sin * tipDist;
    const baseX = drawX + cos * baseDist;
    const baseY = drawY + sin * baseDist;
    const leftX = baseX + perpX * wing;
    const leftY = baseY + perpY * wing;
    const rightX = baseX - perpX * wing;
    const rightY = baseY - perpY * wing;
    g.fillStyle(DANGER_VERMILION, 0.94);
    g.fillTriangle(tipX, tipY, leftX, leftY, rightX, rightY);
    g.lineStyle(1.4 * invZoom, PALETTE.inkBlack, 0.92);
    g.beginPath();
    g.moveTo(tipX, tipY);
    g.lineTo(leftX, leftY);
    g.lineTo(rightX, rightY);
    g.closePath();
    g.strokePath();
  }

  private hideBossPointer(): void {
    if (
      this.bossPointerVisible ||
      this.bossPointerGraphics.visible ||
      this.bossPointerLabel.visible
    ) {
      this.bossPointerGraphics.clear().setVisible(false);
      this.bossPointerLabel.setVisible(false);
      this.bossPointerVisible = false;
    }
    this.bossPointerPosX = 0;
    this.bossPointerPosY = 0;
  }

  /**
   * Independent Boss edge / top-HUD-occlusion directional pointer + 「灯魔」 pill label
   * (depth 21 / 21.1, strictly zero earcut, never touches bossHudBarGraphics or hazardGraphics).
   * Strictly mutually exclusive with `bossOffscreenGraphics` so far-offscreen Bosses never draw double arrows.
   */
  private updateBossPointer(
    boss: BossStateSnapshot | null,
    bossEntity: Readonly<EnemyEntity> | null,
    hasWicks: boolean,
  ): void {
    if (
      !boss ||
      boss.hp <= 0 ||
      !bossEntity ||
      bossEntity.hp <= 0 ||
      this.bossOffscreenVisible ||
      !Number.isFinite(bossEntity.x) ||
      !Number.isFinite(bossEntity.y) ||
      !Number.isFinite(bossEntity.radius)
    ) {
      this.hideBossPointer();
      return;
    }

    const cam = this.scene.cameras?.main;
    if (
      !cam ||
      !Number.isFinite(cam.width) ||
      !Number.isFinite(cam.height) ||
      !Number.isFinite(cam.scrollX) ||
      !Number.isFinite(cam.scrollY) ||
      !Number.isFinite(cam.zoom) ||
      cam.width <= 0 ||
      cam.height <= 0 ||
      cam.zoom <= 0
    ) {
      this.hideBossPointer();
      return;
    }

    const viewW = cam.width;
    const viewH = cam.height;
    const zoom = cam.zoom;
    const halfViewW = viewW * 0.5;
    const halfViewH = viewH * 0.5;
    const sx = (bossEntity.x - cam.scrollX - halfViewW) * zoom + halfViewW;
    const sy = (bossEntity.y - cam.scrollY - halfViewH) * zoom + halfViewH;
    const br = Math.max(0, bossEntity.radius) * zoom;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(br)) {
      this.hideBossPointer();
      return;
    }

    const bossHudTopY =
      this.externalBossHudTopY !== null &&
      Number.isFinite(this.externalBossHudTopY)
        ? this.externalBossHudTopY
        : hasWicks
          ? 134
          : 104;
    const bossHudBottomY = bossHudTopY + 44 + 14;

    const isOutsideSafeView =
      sy - br * 0.35 < bossHudBottomY - 6 ||
      sx < 36 ||
      sx > viewW - 36 ||
      sy > viewH - 172;

    if (!isOutsideSafeView || this.bossOffscreenVisible) {
      this.hideBossPointer();
      return;
    }

    // Outermost visual reach of chevron tip (18px) + diamond radius (3.8px) = 21.8px;
    // pad safeMinY / safeMaxY by 24px so arrow tip NEVER intrudes into bossHudBottomY or bottom 216px hand dock.
    const tipDistScreen = 18;
    const tipDiamondScreen = 3.8;
    const tipMarginScreen = Math.ceil(tipDistScreen + tipDiamondScreen) + 2; // 24px

    const safeMinX = 48;
    const safeMaxX = Math.max(safeMinX + 40, viewW - 48);
    const bannerSafeMinY = this.nightBannerContainer.visible
      ? Math.min(viewH * 0.46, bossHudTopY + 138)
      : this.bossPhaseBannerVisible || boss.phaseTransitionTimer > 0
        ? Math.min(viewH * 0.45, bossHudTopY + 128)
        : 0;
    const safeMinY = Math.max(bossHudBottomY + tipMarginScreen, bannerSafeMinY, 146);
    const safeMaxY = Math.max(
      safeMinY + 40,
      viewH - CAMERA_BOTTOM_MARGIN_PX - tipMarginScreen,
    );

    const cx = (safeMinX + safeMaxX) * 0.5;
    const cy = (safeMinY + safeMaxY) * 0.5;
    const dx = sx - cx;
    const dy = sy - cy;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-4 ? dx / dist : 0;
    const ny = dist > 1e-4 ? dy / dist : -1;

    const halfW = (safeMaxX - safeMinX) * 0.5;
    const halfH = (safeMaxY - safeMinY) * 0.5;
    const tx = Math.abs(nx) > 1e-5 ? halfW / Math.abs(nx) : Number.POSITIVE_INFINITY;
    const ty = Math.abs(ny) > 1e-5 ? halfH / Math.abs(ny) : Number.POSITIVE_INFINITY;
    const scaleT = Math.min(tx, ty);

    this.bossPointerPosX = clamp(cx + nx * scaleT, safeMinX, safeMaxX);
    this.bossPointerPosY = clamp(cy + ny * scaleT, safeMinY, safeMaxY);
    this.bossPointerVisible = true;

    const invZoom = 1 / zoom;
    const drawX =
      zoom === 1
        ? this.bossPointerPosX
        : (this.bossPointerPosX - halfViewW) * invZoom + halfViewW;
    const drawY =
      zoom === 1
        ? this.bossPointerPosY
        : (this.bossPointerPosY - halfViewH) * invZoom + halfViewH;

    const pulse = this.isMotionReduced()
      ? 0.9
      : 0.78 + 0.22 * Math.sin(this.renderTime * 10);

    const g = this.bossPointerGraphics;
    g.clear().setVisible(true);

    const perpX = -ny;
    const perpY = nx;

    // Crisp ink-gold + vermilion directional chevron + diamond tip (lineBetween + fillDiamondFast, zero earcut)
    const tipDist = tipDistScreen * invZoom;
    const wingBack = 5 * invZoom;
    const wingSpan = 8.5 * invZoom;
    const tipX = drawX + nx * tipDist;
    const tipY = drawY + ny * tipDist;
    const backX = drawX + nx * wingBack;
    const backY = drawY + ny * wingBack;

    g.lineStyle(3.6 * invZoom, PALETTE.nightInk, 0.88);
    g.lineBetween(tipX, tipY, backX + perpX * wingSpan, backY + perpY * wingSpan);
    g.lineBetween(tipX, tipY, backX - perpX * wingSpan, backY - perpY * wingSpan);

    g.lineStyle(2.2 * invZoom, PALETTE.lanternWarm, pulse);
    g.lineBetween(tipX, tipY, backX + perpX * wingSpan, backY + perpY * wingSpan);
    g.lineBetween(tipX, tipY, backX - perpX * wingSpan, backY - perpY * wingSpan);

    g.fillStyle(DANGER_VERMILION, pulse);
    this.fillDiamondFast(g, tipX, tipY, tipDiamondScreen * invZoom);
    g.fillStyle(0xffe6a8, 0.96);
    this.fillDiamondFast(g, tipX, tipY, 1.9 * invZoom);

    // Compact 「灯魔」 pill tucked cleanly inward from the pointer & scaled consistently at any cam.zoom
    const labelInward = 22;
    const labelX = clamp(this.bossPointerPosX - nx * labelInward, safeMinX + 24, safeMaxX - 24);
    const labelY = clamp(this.bossPointerPosY - ny * labelInward, safeMinY + 14, safeMaxY - 14);
    const drawLabelX =
      zoom === 1 ? labelX : (labelX - halfViewW) * invZoom + halfViewW;
    const drawLabelY =
      zoom === 1 ? labelY : (labelY - halfViewH) * invZoom + halfViewH;

    this.bossPointerLabel
      .setPosition(drawLabelX, drawLabelY)
      .setScale(invZoom)
      .setAlpha(pulse)
      .setVisible(true);
  }

  /**
   * Positions & updates the Paper Judge 「收笔露绽」 / Pavilion 「灯熄露绽」 / Ink Sea Lord 「潮汐竭力」
   * world label AFTER updateCamera() with dirty-checked single GPU upload and viewport clamping.
   */
  private syncBossExposeLabel(
    boss: BossStateSnapshot | null,
    enemies: readonly EnemyEntity[],
    hasWicks: boolean,
  ): void {
    const expTimer = boss?.exposeTimer ?? 0;
    if (
      !boss ||
      (boss.bossId !== 'paper_judge' &&
        boss.bossId !== 'thousand_lantern_pavilion' &&
        boss.bossId !== 'ink_sea_lord') ||
      boss.hp <= 0 ||
      boss.phaseTransitionTimer > 0 ||
      expTimer <= 0
    ) {
      if (this.bossExposeLabel.visible) {
        this.bossExposeLabel.setVisible(false);
      }
      return;
    }

    let bossEntity: EnemyEntity | null = null;
    for (let i = 0; i < enemies.length; i++) {
      if (enemies[i].id === boss.enemyId) {
        bossEntity = enemies[i];
        break;
      }
    }
    if (!bossEntity || bossEntity.hp <= 0) {
      if (this.bossExposeLabel.visible) {
        this.bossExposeLabel.setVisible(false);
      }
      return;
    }

    const isSealBacklash = (boss.exposeDamageMult ?? 1.2) > 1.21;
    const labelStr = isSealBacklash
      ? '「墨印反噬 · 易伤+25%」'
      : boss.bossId === 'ink_sea_lord'
        ? '「潮汐竭力 · 易伤+20%」'
        : boss.bossId === 'thousand_lantern_pavilion'
          ? '「灯熄露绽 · 易伤+20%」'
          : '「收笔露绽 · 易伤+20%」';
    if (labelStr !== this.lastBossExposeLabelStr) {
      this.bossExposeLabel.setText(labelStr);
      this.lastBossExposeLabelStr = labelStr;
    }

    const expDur = Math.max(
      0.05,
      boss.exposeDuration ?? (boss.bossId === 'ink_sea_lord' ? 1.0 : 0.9),
    );
    const expFrac = clamp(expTimer / expDur, 0, 1);
    const alpha = clamp(expFrac * 4.5, 0.25, 1);

    const cam = this.scene.cameras?.main;
    const hasCamViewport = cam !== undefined && cam.width > 0 && cam.height > 0;
    const zoom = hasCamViewport && cam.zoom > 0 ? cam.zoom : 1;
    const invZoom = 1 / zoom;
    const viewLeft = hasCamViewport ? cam.scrollX + cam.width * 0.5 * (1 - invZoom) : -Infinity;
    const viewRight = hasCamViewport ? viewLeft + cam.width * invZoom : Infinity;
    const viewTop = hasCamViewport ? cam.scrollY + cam.height * 0.5 * (1 - invZoom) : -Infinity;
    const viewBottom = hasCamViewport ? viewTop + cam.height * invZoom : Infinity;
    const cullR = bossEntity.radius + 22;

    if (
      hasCamViewport &&
      (bossEntity.x + cullR < viewLeft ||
        bossEntity.x - cullR > viewRight ||
        bossEntity.y + cullR < viewTop ||
        bossEntity.y - cullR > viewBottom)
    ) {
      if (this.bossExposeLabel.visible) {
        this.bossExposeLabel.setVisible(false);
      }
      return;
    }

    const bossBarTop =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : hasWicks
          ? 134
          : 104;
    const measuredW =
      typeof this.bossExposeLabel.width === 'number' &&
      Number.isFinite(this.bossExposeLabel.width) &&
      this.bossExposeLabel.width > 0
        ? this.bossExposeLabel.width
        : 0;
    let labelX = bossEntity.x;
    if (hasCamViewport) {
      const halfPadWorld = Math.max(124 * invZoom, measuredW * 0.5 + 14 * invZoom);
      const viewW = cam.width * invZoom;
      const minX = viewLeft + halfPadWorld;
      const maxX = viewRight - halfPadWorld;
      if (minX <= maxX) {
        labelX = clamp(labelX, minX, maxX);
      } else {
        labelX = viewLeft + viewW * 0.5;
      }
    }

    const labelHeightWorld = 22 * invZoom;
    const baseTopSafeScreenY = bossBarTop + 54; // clears 44px Boss bar + 3px shadow + 7px margin
    const labelHalfScreenW = Math.max(
      40,
      (measuredW > 0 ? measuredW * 0.5 : 110) * zoom,
    );
    const labelScreenX = hasCamViewport ? (labelX - viewLeft) * zoom : labelX;
    let topSafeScreenY = hasCamViewport
      ? this.getActiveTopBannerClearanceY(
          labelScreenX,
          labelHalfScreenW,
          cam.width,
          baseTopSafeScreenY,
          bossBarTop,
        )
      : baseTopSafeScreenY;
    let bottomSafeScreenY = hasCamViewport
      ? Math.max(topSafeScreenY + 28, cam.height - CAMERA_BOTTOM_MARGIN_PX)
      : 0; // clears expanded 216px hand dock
    if (hasCamViewport) {
      if (
        this.bossPointerVisible &&
        Math.abs(labelScreenX - this.bossPointerPosX) < labelHalfScreenW + 46
      ) {
        if (this.bossPointerPosY < cam.height * 0.5) {
          topSafeScreenY = Math.max(topSafeScreenY, this.bossPointerPosY + 42);
        } else {
          bottomSafeScreenY = Math.min(bottomSafeScreenY, this.bossPointerPosY - 40);
        }
      }
      if (
        this.bossOffscreenVisible &&
        Math.abs(labelScreenX - this.bossOffscreenPosX) < labelHalfScreenW + 28
      ) {
        if (this.bossOffscreenPosY < cam.height * 0.5) {
          topSafeScreenY = Math.max(topSafeScreenY, this.bossOffscreenPosY + 34);
        } else {
          bottomSafeScreenY = Math.min(bottomSafeScreenY, this.bossOffscreenPosY - 34);
        }
      }
      bottomSafeScreenY = Math.max(topSafeScreenY + 28, bottomSafeScreenY);
    }
    const topSafeWorldY = hasCamViewport ? viewTop + topSafeScreenY * invZoom : topSafeScreenY;
    const placeBelow = bossEntity.y - bossEntity.radius - 28 - labelHeightWorld < topSafeWorldY;

    let labelY = placeBelow
      ? bossEntity.y + bossEntity.radius + 32
      : bossEntity.y - bossEntity.radius - 28;
    if (hasCamViewport) {
      const bottomSafeWorldY = viewTop + bottomSafeScreenY * invZoom;
      if (placeBelow) {
        const maxBelowY = Math.max(topSafeWorldY, bottomSafeWorldY - labelHeightWorld);
        labelY = clamp(labelY, topSafeWorldY, maxBelowY);
      } else {
        const minAboveY = topSafeWorldY + labelHeightWorld;
        labelY = clamp(labelY, minAboveY, Math.max(minAboveY, bottomSafeWorldY));
      }
    }

    this.bossExposeLabel
      .setOrigin(0.5, placeBelow ? 0 : 1)
      .setPosition(labelX, labelY)
      .setAlpha(alpha)
      .setVisible(true);
  }

  /**
   * Positions & updates the reusable Night 20 Lamp 7+ 「内眼安全」 / 「外廊安全」 world callout
   * during `ink_seal_collapse` windup, hiding immediately once the move ends (zero per-frame alloc).
   */
  private syncBossSealZoneLabel(
    boss: BossStateSnapshot | null,
    hasWicks: boolean,
  ): void {
    if (
      !boss ||
      boss.bossId !== 'ink_sea_lord' ||
      boss.hp <= 0 ||
      boss.phaseTransitionTimer > 0 ||
      boss.attackKind !== 'ink_seal_collapse' ||
      boss.ringSafeMode === undefined
    ) {
      if (this.bossSealZoneLabel.visible) {
        this.bossSealZoneLabel.setVisible(false);
      }
      return;
    }

    const isInnerSafe = boss.ringSafeMode === 'inner_safe';
    const labelStr = isInnerSafe ? '「内眼安全」' : '「外廊安全」';
    const labelColor = isInnerSafe ? '#FFE6A8' : '#FFF3D6';
    if (labelStr !== this.lastBossSealZoneLabelStr) {
      this.bossSealZoneLabel.setText(labelStr);
      this.lastBossSealZoneLabelStr = labelStr;
    }
    if (labelColor !== this.lastBossSealZoneLabelColor) {
      this.bossSealZoneLabel.setColor(labelColor);
      this.lastBossSealZoneLabelColor = labelColor;
    }

    const r =
      typeof boss.ringSafeBoundaryRadius === 'number' &&
      Number.isFinite(boss.ringSafeBoundaryRadius) &&
      boss.ringSafeBoundaryRadius > 0
        ? boss.ringSafeBoundaryRadius
        : 148;
    const p = clamp(boss.attackTelegraphProgress, 0, 1);
    const alpha = clamp(0.76 + p * 0.24, 0.5, 1);
    let labelX = this.arena.width * 0.5;
    let labelY = isInnerSafe
      ? this.arena.height * 0.5 - 12
      : this.arena.height * 0.5 - r - 24;

    const cam = this.scene.cameras?.main;
    if (cam && cam.width > 0 && cam.height > 0) {
      const zoom = cam.zoom > 0 ? cam.zoom : 1;
      const invZoom = 1 / zoom;
      const viewLeft = cam.scrollX + cam.width * 0.5 * (1 - invZoom);
      const viewRight = viewLeft + cam.width * invZoom;
      const viewTop = cam.scrollY + cam.height * 0.5 * (1 - invZoom);
      const bossBarTop =
        this.externalBossHudTopY !== null
          ? this.externalBossHudTopY
          : hasWicks
            ? 134
            : 104;
      const measuredW =
        typeof this.bossSealZoneLabel.width === 'number' &&
        Number.isFinite(this.bossSealZoneLabel.width) &&
        this.bossSealZoneLabel.width > 0
          ? this.bossSealZoneLabel.width
          : 0;
      const halfPad = Math.max(92 * invZoom, measuredW * 0.5 + 14 * invZoom);
      const minX = viewLeft + halfPad;
      const maxX = viewRight - halfPad;
      if (minX <= maxX) {
        labelX = clamp(labelX, minX, maxX);
      } else {
        labelX = (viewLeft + viewRight) * 0.5;
      }
      const labelHalfScreenW = Math.max(
        40,
        (measuredW > 0 ? measuredW * 0.5 : 78) * zoom,
      );
      const labelScreenX = (labelX - viewLeft) * zoom;
      let topSafeScreenY = this.getActiveTopBannerClearanceY(
        labelScreenX,
        labelHalfScreenW,
        cam.width,
        bossBarTop + 60,
        bossBarTop,
      );
      let bottomSafeScreenY = Math.max(
        topSafeScreenY + 28,
        cam.height - CAMERA_BOTTOM_MARGIN_PX - 12,
      );
      if (
        this.bossPointerVisible &&
        Math.abs(labelScreenX - this.bossPointerPosX) < labelHalfScreenW + 46
      ) {
        if (this.bossPointerPosY < cam.height * 0.5) {
          topSafeScreenY = Math.max(topSafeScreenY, this.bossPointerPosY + 53);
        } else {
          bottomSafeScreenY = Math.min(bottomSafeScreenY, this.bossPointerPosY - 51);
        }
      }
      if (
        this.bossOffscreenVisible &&
        Math.abs(labelScreenX - this.bossOffscreenPosX) < labelHalfScreenW + 28
      ) {
        if (this.bossOffscreenPosY < cam.height * 0.5) {
          topSafeScreenY = Math.max(topSafeScreenY, this.bossOffscreenPosY + 45);
        } else {
          bottomSafeScreenY = Math.min(bottomSafeScreenY, this.bossOffscreenPosY - 45);
        }
      }
      bottomSafeScreenY = Math.max(topSafeScreenY + 24, bottomSafeScreenY);
      const topSafeWorldY = viewTop + topSafeScreenY * invZoom;
      const bottomSafeWorldY = viewTop + bottomSafeScreenY * invZoom;
      labelY = clamp(labelY, topSafeWorldY, Math.max(topSafeWorldY, bottomSafeWorldY));
    }

    this.bossSealZoneLabel
      .setPosition(labelX, labelY)
      .setAlpha(alpha)
      .setVisible(true);
  }

  private createOverlayBanner(width: number, height: number): {
    container: Phaser.GameObjects.Container;
    title: Phaser.GameObjects.Text;
    subtitle: Phaser.GameObjects.Text;
    stats: Phaser.GameObjects.Text;
    hint: Phaser.GameObjects.Text;
  } {
    const container = this.scene.add
      .container(0, 0)
      .setScrollFactor(0)
      .setDepth(42)
      .setVisible(false);

    const scrim = this.scene.add.rectangle(
      width * 0.5,
      height * 0.5,
      width,
      height,
      PALETTE.nightInk,
      0.62,
    );

    const panelW = 500;
    const panelH = 264;
    const panel = this.scene.add.graphics();
    panel.fillStyle(PALETTE.ricePaper, 0.97);
    panel.fillRoundedRect(
      width * 0.5 - panelW * 0.5,
      height * 0.5 - panelH * 0.5,
      panelW,
      panelH,
      8,
    );
    panel.lineStyle(3, PALETTE.inkBlack, 0.95);
    panel.strokeRoundedRect(
      width * 0.5 - panelW * 0.5,
      height * 0.5 - panelH * 0.5,
      panelW,
      panelH,
      8,
    );
    panel.lineStyle(1.2, 0x8b7862, 0.6);
    panel.strokeRoundedRect(
      width * 0.5 - panelW * 0.5 + 8,
      height * 0.5 - panelH * 0.5 + 8,
      panelW - 16,
      panelH - 16,
      5,
    );

    const title = this.scene.add
      .text(width * 0.5, height * 0.5 - 76, '', {
        fontFamily: FONT_SERIF,
        fontSize: '34px',
        fontStyle: 'bold',
        color: PALETTE_HEX.inkBlack,
      })
      .setOrigin(0.5);

    const subtitle = this.scene.add
      .text(width * 0.5, height * 0.5 - 32, '', {
        fontFamily: FONT_SERIF,
        fontSize: '16px',
        color: '#5B4C3E',
      })
      .setOrigin(0.5);

    const stats = this.scene.add
      .text(width * 0.5, height * 0.5 + 22, '', {
        fontFamily: FONT_MONO,
        fontSize: '16px',
        color: PALETTE_HEX.inkBlack,
        align: 'center',
        lineSpacing: 8,
      })
      .setOrigin(0.5);

    const hint = this.scene.add
      .text(width * 0.5, height * 0.5 + 94, '', {
        fontFamily: FONT_SERIF,
        fontSize: '15px',
        fontStyle: 'bold',
        color: ELEMENT_HEX.ember,
      })
      .setOrigin(0.5);

    container.add([scrim, panel, title, subtitle, stats, hint]);

    return { container, title, subtitle, stats, hint };
  }

  private createNightBanner(width: number): {
    container: Phaser.GameObjects.Container;
    bg: Phaser.GameObjects.Graphics;
    title: Phaser.GameObjects.Text;
    subtitle: Phaser.GameObjects.Text;
  } {
    const cx = Math.round(width * 0.5);
    const container = this.scene.add
      .container(cx, 152)
      .setScrollFactor(0)
      .setDepth(36)
      .setVisible(false);

    const bg = this.scene.add.graphics();
    const title = this.scene.add
      .text(0, -10, '', {
        fontFamily: FONT_SERIF,
        fontSize: '20px',
        fontStyle: 'bold',
        color: PALETTE_HEX.inkBlack,
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5);
    const subtitle = this.scene.add
      .text(0, 14, '', {
        fontFamily: FONT_SERIF,
        fontSize: '12px',
        color: '#5B4C3A',
        align: 'center',
        resolution: 2,
      })
      .setOrigin(0.5);

    container.add([bg, title, subtitle]);
    return { container, bg, title, subtitle };
  }

  private updateNightBanner(snapshot: CombatSnapshot): void {
    // Yield immediately if Boss Phase Transition Banner is active so Night Opening Banner (depth 36)
    // never overlaps Boss Phase Transition Banner (depth 35) when high-DPS builds cross Phase 2 early
    const bossTransitionActive =
      this.bossPhaseBannerVisible ||
      (snapshot.boss !== null && snapshot.boss.phaseTransitionTimer > 0);
    if (
      this.nightBannerSuppressed ||
      snapshot.phase !== 'combat' ||
      bossTransitionActive
    ) {
      if (this.nightBannerContainer.visible) {
        this.nightBannerContainer.setVisible(false);
      }
      return;
    }

    const elapsedNightSec = Math.max(
      0,
      snapshot.nightDurationSec - snapshot.nightTimeRemaining,
    );
    const alpha = computeNightBannerAlpha(elapsedNightSec, NIGHT_BANNER_DURATION_SEC);
    if (alpha <= 0.01) {
      if (this.nightBannerContainer.visible) {
        this.nightBannerContainer.setVisible(false);
      }
      return;
    }

    const rawScaleWidth = this.scene.scale?.width;
    const scaleWidth =
      typeof rawScaleWidth === 'number' &&
      Number.isFinite(rawScaleWidth) &&
      rawScaleWidth > 0
        ? rawScaleWidth
        : 1280;
    const cx = Math.round(scaleWidth * 0.5);
    const copy = formatNightBannerCopy(snapshot.night);
    const baseTopY =
      this.externalBossHudTopY !== null
        ? this.externalBossHudTopY
        : snapshot.wicks.length > 0
          ? 134
          : 104;
    // Reserve the 44px Boss HP bar slot from tick 0 on Boss nights so the banner NEVER jumps +44px mid-flight at tick 30
    const reserveBossHud = this.bossHudActive || copy.isBoss;
    const topY = reserveBossHud ? baseTopY + 44 + 40 : baseTopY + 40;

    const nightChanged = snapshot.night !== this.lastNightBannerNight;
    const scaleWidthChanged = scaleWidth !== this.lastNightBannerWidth;
    if (nightChanged) {
      this.lastNightBannerNight = snapshot.night;
      this.nightBannerTitle.setText(copy.title);
      this.nightBannerSubtitle.setText(copy.subtitle);
      this.nightBannerTitle.setColor(
        copy.isBoss ? '#9E2A1C' : PALETTE_HEX.inkBlack,
      );
    }

    const minW = Math.min(460, Math.max(300, Math.round(scaleWidth * 0.42)));
    const maxW = Math.max(minW, Math.round(scaleWidth * 0.66));
    const titleW =
      typeof this.nightBannerTitle.width === 'number' &&
      Number.isFinite(this.nightBannerTitle.width) &&
      this.nightBannerTitle.width > 0
        ? this.nightBannerTitle.width
        : 0;
    const subW =
      typeof this.nightBannerSubtitle.width === 'number' &&
      Number.isFinite(this.nightBannerSubtitle.width) &&
      this.nightBannerSubtitle.width > 0
        ? this.nightBannerSubtitle.width
        : 0;
    const contentW = Math.max(titleW, subW);
    const panelW =
      contentW > 0 ? clamp(Math.ceil(contentW + 56), minW, maxW) : minW;

    if (
      nightChanged ||
      scaleWidthChanged ||
      panelW !== this.lastNightBannerPanelW
    ) {
      this.lastNightBannerWidth = scaleWidth;
      this.lastNightBannerPanelW = panelW;
      const panelH = 56;
      const accentColor = copy.isBoss
        ? DANGER_VERMILION
        : copy.isNight1
          ? PALETTE.lanternWarm
          : 0x8c6d3f;

      const g = this.nightBannerBg;
      g.clear();
      g.fillStyle(0xf5efe0, 0.92);
      g.fillRoundedRect(-panelW * 0.5, -panelH * 0.5, panelW, panelH, 8);
      g.lineStyle(1.6, PALETTE.inkBlack, 0.78);
      g.strokeRoundedRect(-panelW * 0.5, -panelH * 0.5, panelW, panelH, 8);
      g.fillStyle(accentColor, 0.92);
      g.fillRoundedRect(-panelW * 0.5 + 3, -panelH * 0.5 + 6, 4, panelH - 12, 2);
      g.fillRoundedRect(panelW * 0.5 - 7, -panelH * 0.5 + 6, 4, panelH - 12, 2);
    }

    const slideOffsetY = (1 - alpha) * -6;
    this.nightBannerContainer.setPosition(cx, topY + slideOffsetY);
    if (typeof this.nightBannerContainer.setAlpha === 'function') {
      this.nightBannerContainer.setAlpha(alpha);
    }
    this.nightBannerContainer.setVisible(true);
  }

  private updateOverlayBanner(snapshot: CombatSnapshot): void {
    const phase = snapshot.phase;
    const suppressed =
      phase === 'combat' ||
      (phase === 'shop' ? this.externalShopActive : this.externalResultActive);
    if (suppressed) {
      if (this.overlayContainer.visible) {
        this.overlayContainer.setVisible(false);
      }
      this.lastBannerPhase = phase;
      return;
    }

    if (phase === this.lastBannerPhase) {
      return;
    }

    this.lastBannerPhase = phase;
    this.overlayContainer.setVisible(true);

    if (snapshot.phase === 'shop') {
      this.overlayTitle
        .setText(`第 ${snapshot.night} 夜 · 平安度过`)
        .setColor(PALETTE_HEX.inkBlack);
      this.overlaySubtitle.setText('纸灯尚明，夜市开张');
      this.overlayStats.setText(
        `本夜斩墨: ${snapshot.killsThisNight}   施放法术: ${snapshot.cards.castsThisNight}\n` +
          `持有墨滴: ${snapshot.inkDrops}   夜市利息: +${snapshot.lastInterestEarned}`,
      );
      this.overlayHint.setText('按 Enter / Space 进入下一夜');
    } else if (snapshot.phase === 'victory') {
      this.overlayTitle
        .setText('长夜既明 · 二十夜告捷')
        .setColor(ELEMENT_HEX.thunder);
      this.overlaySubtitle.setText('墨海退散，灯火长存');
      this.overlayStats.setText(
        `累计斩墨: ${snapshot.killsThisRun}   施放法术: ${snapshot.cards.castsThisRun}\n` +
          `剩余墨滴: ${snapshot.inkDrops}`,
      );
      this.overlayHint.setText('按 R / Enter 开启新一局');
    } else {
      this.overlayTitle.setText('灯火熄灭').setColor(ELEMENT_HEX.ember);
      this.overlaySubtitle.setText(`止步于第 ${snapshot.night} 夜`);
      this.overlayStats.setText(
        `本局斩墨: ${snapshot.killsThisRun}   施放法术: ${snapshot.cards.castsThisRun}\n` +
          `收集墨滴: ${snapshot.inkDrops}`,
      );
      this.overlayHint.setText('按 R / Enter 重新点亮纸灯');
    }
  }
}
