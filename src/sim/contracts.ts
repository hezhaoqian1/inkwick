/**
 * Shared simulation contracts between Arena Team (dev-core) and Cards Team (dev-cards).
 * Pure TypeScript only — ZERO Phaser or DOM imports.
 * Rule (docs/TEAM.md): Announce any breaking or schema change in docs/SYNC.md first.
 */

export const FIXED_TPS = 60;
export const FIXED_DT = 1 / FIXED_TPS;
export const MAX_NIGHTS = 20;
export const MAX_WEAPON_SLOTS = 6;
export const MAX_WICK_SLOTS = 5;
export const DEFAULT_HAND_LIMIT = 8;
export const MAX_CAST_CARDS = 5;

export interface Vec2 {
  x: number;
  y: number;
}

// --- Elements, Cards, Seals, Hand Types ---

export type ElementType = 'ember' | 'frost' | 'thunder' | 'shadow';

export const ELEMENTS: readonly ElementType[] = ['ember', 'frost', 'thunder', 'shadow'] as const;

export const ELEMENT_COLORS: Record<ElementType, number> = {
  ember: 0xe04832,
  frost: 0x3ba8b8,
  thunder: 0xe5b83b,
  shadow: 0x8a4fbf,
};

export const ELEMENT_HEX: Record<ElementType, string> = {
  ember: '#E04832',
  frost: '#3BA8B8',
  thunder: '#E5B83B',
  shadow: '#8A4FBF',
};

export type WaxSealType = 'none' | 'gold_wax' | 'cinnabar' | 'glaze' | 'ink_seal';

export interface Card {
  id: string;
  element: ElementType;
  /** 1..10 */
  rank: number;
  seal: WaxSealType;
}

export type HandType =
  | 'high_card'
  | 'pair'
  | 'two_pair'
  | 'three_of_a_kind'
  | 'straight'
  | 'flush'
  | 'full_house'
  | 'four_of_a_kind'
  | 'straight_flush'
  | 'five_of_a_kind';

export const HAND_TYPES_ASCENDING: readonly HandType[] = [
  'high_card',
  'pair',
  'two_pair',
  'three_of_a_kind',
  'straight',
  'flush',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
] as const;

export type FusionType =
  | 'ember_frost'
  | 'ember_thunder'
  | 'ember_shadow'
  | 'frost_thunder'
  | 'frost_shadow'
  | 'thunder_shadow';

export type SectType = ElementType | 'misc';

export type ManualLevelMap = Record<HandType, number>;

// --- Wicks (Relics) & Scoring Breakdown ---

export type WickTrigger =
  | 'passive'
  | 'on_score'
  | 'on_cast_post'
  | 'on_dash'
  | 'on_burnout'
  | 'on_kill'
  | 'on_crit'
  | 'on_chain'
  | 'on_night_start'
  | 'on_night_end';

export interface WickState {
  id: string;
  sect: SectType;
  /** Optional "并蒂" (twin-lotus) rare property: wick simultaneously counts toward a second sect. */
  secondarySect?: SectType;
  stacks: number;
  temporary?: boolean;
}

export interface ScoreStep {
  sourceType: 'hand_base' | 'card' | 'seal' | 'wick' | 'sect' | 'walker' | 'fusion' | 'status';
  sourceId: string;
  label: string;
  chipsDelta?: number;
  multDelta?: number;
  xMult?: number;
  chipsAfter: number;
  multAfter: number;
}

export interface ScoreBreakdown {
  handType: HandType;
  playedCardIds: string[];
  scoringCardIds: string[];
  baseChips: number;
  baseMult: number;
  finalChips: number;
  finalMult: number;
  finalScore: number;
  /**
   * Dominant element among played cards.
   * Tie-break rule (including 50/50 fusions): first in canonical ELEMENTS order
   * ('ember' > 'frost' > 'thunder' > 'shadow').
   */
  primaryElement: ElementType;
  fusionType: FusionType | null;
  steps: ScoreStep[];
  retriggerCount: number;
  shatteredCardIds: string[];
  returnedCardIds: string[];
  bonusDrawCount: number;
  inkDropDelta: number;
}

// --- Combat Entities & Stats ---

/**
 * Shared player stat schema with canonical units and Lantern Bearer baselines.
 * Both Arena Team and Cards/Shop Team MUST adhere to these exact units.
 */
export interface PlayerStats {
  /** Maximum health points (flat HP; baseline: 100) */
  maxHp: number;
  /** Passive health regeneration in HP per second (flat/sec; baseline: 0) */
  hpRegen: number;
  /** Flat damage reduction applied per hit, min 1 damage on hit (flat; baseline: 0) */
  armor: number;
  /** Dodge probability as fraction in [0, 0.75] (e.g. 0.15 = 15%; baseline: 0) */
  dodge: number;
  /** Movement speed in pixels per second (px/s; baseline: 240) */
  moveSpeed: number;
  /** Outgoing damage multiplier (1.0 = 100% base damage, 1.25 = +25%; baseline: 1.0) */
  damagePct: number;
  /** Weapon attack rate multiplier (1.0 = 100% base rate, higher = faster cooldown; baseline: 1.0) */
  attackSpeed: number;
  /** Weapon reach/projectile range multiplier (1.0 = 100% base range; baseline: 1.0) */
  range: number;
  /** Critical strike probability as fraction in [0, 1] (e.g. 0.05 = 5%; baseline: 0.05) */
  critChance: number;
  /** Luck rating affecting drop quality/shop rarity (flat points; baseline: 0) */
  luck: number;
  /** Ink drop magnet pickup radius in pixels (px; baseline: 95) */
  pickupRange: number;
  /** Card draw rate multiplier (1.0 = base 2.5s per draw, 2.0 = 1.25s per draw; baseline: 1.0) */
  drawSpeed: number;
  /** Maximum cards held in hand before oldest card burns out (integer; baseline: 8) */
  handLimit: number;
}

export type WeaponId =
  | 'brush_edge'
  | 'talisman_dart'
  | 'lantern_flame'
  | 'ink_bolt'
  | 'bronze_bell'
  | 'paper_umbrella'
  | 'abacus_bead'
  | 'incense_burner';

export type WeaponTier = 1 | 2 | 3 | 4;

export interface WeaponInstance {
  id: WeaponId;
  tier: WeaponTier;
  cooldownRemaining: number;
}

export type EnemyId =
  | 'ink_spirit'
  | 'paper_kite'
  | 'lantern_ghost'
  | 'shadow_umbrella'
  | 'crow_flock'
  | 'inkstone_golem'
  | 'talisman_doll'
  | 'night_watchman';

export type EnemyAffix = 'swift' | 'resilient' | 'splitting' | 'reflecting';

export type BossId = 'paper_judge' | 'thousand_lantern_pavilion' | 'ink_sea_lord';

export type WalkerId =
  | 'lantern_bearer'
  | 'book_burner'
  | 'frost_wanderer'
  | 'thunder_disciple'
  | 'faceless_actor'
  | 'gambler';

export type GamePhase = 'combat' | 'shop' | 'victory' | 'defeat';

// --- Deterministic RNG & Input Replay ---

export interface Rng {
  /** Uniform float in [0, 1) */
  next(): number;
  /** Uniform integer in [min, max] inclusive */
  nextInt(min: number, max: number): number;
  /** Uniform float in [min, max) */
  nextFloat(min: number, max: number): number;
  /** Returns true with probability p (clamped 0..1) */
  chance(p: number): boolean;
  /** Picks a random element from a non-empty array */
  pick<T>(items: readonly T[]): T;
  /** Fisher-Yates in-place shuffle, returns same array */
  shuffle<T>(items: T[]): T[];
  /** Export internal 32-bit state for deterministic save/replay */
  getState(): number;
  /** Restore internal 32-bit state */
  setState(state: number): void;
}

export interface InputFrame {
  /** Normalized or raw directional axes in [-1, 1] */
  moveX: number;
  moveY: number;
  /** Edge-triggered dash press */
  dash: boolean;
  /** Optional hand indices (0..handLimit-1) to cast this tick */
  castIndices?: readonly number[];
}

// --- Shared Event Bus ---

export type SimEvent =
  | { type: 'night_started'; tick: number; night: number; durationSec: number; isBossNight: boolean }
  | { type: 'night_cleared'; tick: number; night: number; interestEarned: number }
  | { type: 'player_dashed'; tick: number; x: number; y: number; dirX: number; dirY: number }
  | { type: 'player_damaged'; tick: number; amount: number; dodged: boolean; hpAfter: number }
  | { type: 'player_died'; tick: number; night: number }
  | { type: 'weapon_fired'; tick: number; weaponId: WeaponId; x: number; y: number; targetX: number; targetY: number }
  | { type: 'damage_dealt'; tick: number; enemyId: number; x: number; y: number; amount: number; crit: boolean; element?: ElementType }
  | { type: 'enemy_killed'; tick: number; enemyId: number; kind: EnemyId | BossId; x: number; y: number; elite: boolean }
  | { type: 'ink_collected'; tick: number; amount: number; totalInk: number }
  | { type: 'card_drawn'; tick: number; card: Card; handSize: number }
  | { type: 'card_burned_out'; tick: number; card: Card }
  | { type: 'spell_cast'; tick: number; breakdown: ScoreBreakdown }
  | { type: 'wick_triggered'; tick: number; wickId: string; trigger: WickTrigger }
  | { type: 'boss_phase_changed'; tick: number; bossId: BossId; phase: number };

// --- Adapter Port for Cards Engine Integration ---

export interface CardCastContext {
  night: number;
  inkDrops: number;
  killsThisRun: number;
  /**
   * Optional override; CardEnginePort owns the authoritative hand and computes pre-cast
   * hand size (e.g. for "断弦": casting when only 1 card is in hand) internally.
   */
  handSizeBeforeCast?: number;
  walkerId: WalkerId;
  wicks: readonly WickState[];
  manualLevels: Readonly<ManualLevelMap>;
  frozenTargetCount: number;
}

export interface CardEnginePort {
  getHand(): readonly Card[];
  getDrawPileCount(): number;
  getDiscardPileCount(): number;
  /** Remaining cast global cooldown in seconds (base 1.0s after cast, 0 when ready) */
  getCastCooldownRemaining(): number;
  /** Normalized progress in [0, 1) toward next automatic card draw */
  getDrawProgress(): number;
  /** Advance timers by dt seconds; drawSpeed is a rate multiplier (1.0 = 1 card per 2.5s) */
  tick(dt: number, drawSpeed: number, handLimit: number, rng: Rng): {
    drawn?: Card;
    burnedOut?: Card;
  };
  drawCards(count: number, handLimit: number, rng: Rng): {
    drawn: Card[];
    burnedOut: Card[];
  };
  /** Cast selected 0-based hand indices (1..MAX_CAST_CARDS); returns null if invalid or on cooldown */
  cast(indices: readonly number[], ctx: CardCastContext, rng: Rng): ScoreBreakdown | null;
}
