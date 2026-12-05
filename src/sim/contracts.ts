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

export const PALETTE = {
  ricePaper: 0xe9e1cf,
  nightInk: 0x15120e,
  inkBlack: 0x1a1714,
  lanternWarm: 0xf2b35b,
} as const;

export const PALETTE_HEX = {
  ricePaper: '#E9E1CF',
  nightInk: '#15120E',
  inkBlack: '#1A1714',
  lanternWarm: '#F2B35B',
} as const;

export const ELEMENT_COLORS: Record<ElementType, number> = {
  ember: 0xc8412d,
  frost: 0x3e7c8c,
  thunder: 0xd9a72b,
  shadow: 0x6b4a8a,
};

export const ELEMENT_HEX: Record<ElementType, string> = {
  ember: '#C8412D',
  frost: '#3E7C8C',
  thunder: '#D9A72B',
  shadow: '#6B4A8A',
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
  | 'flush'
  | 'straight'
  | 'full_house'
  | 'four_of_a_kind'
  | 'straight_flush'
  | 'five_of_a_kind';

export const HAND_TYPES_ASCENDING: readonly HandType[] = [
  'high_card',
  'pair',
  'two_pair',
  'three_of_a_kind',
  'flush',
  'straight',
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
  | 'on_formation_detonate'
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

export interface SpellModifiers {
  /** Multiplier applied against frozen enemies (e.g. 1.5 for 冰裂) */
  frozenTargetDamageMult?: number;
  /** Extra chain lightning jumps (e.g. +2 for 雷公徒) */
  chainBonus?: number;
  /** Additional burn duration in seconds */
  burnDurationBonus?: number;
  /** Additive crit chance bonus in [0, 1] for this cast */
  critChanceBonus?: number;
  /** Additive lifesteal fraction in [0, 1] for this cast */
  lifestealBonus?: number;
  /** AoE radius multiplier (1.0 = base) */
  aoeRadiusMult?: number;
  /** Bonus chips/damage scaling per chain jump (e.g. +10 for 雷鸣) */
  chipsPerChain?: number;
  /** 5 烬基石：灼烧叠爆 + 倒下敌人残焰二次引爆 */
  emberDetonateKeystone?: boolean;
  /** 5 霜基石：冻结目标受击碎裂溅射寒片并重冻周围敌群 */
  frostShatterKeystone?: boolean;
  /** 5 雷基石：雷电连锁允许折返弹跳，单体首领亦可反复承雷 */
  thunderBounceKeystone?: boolean;
  /** 5 影基石：超出 100% 溢出暴击率按 1:1.5 转额外暴伤 */
  shadowOvercritKeystone?: boolean;
  /** 阵图师墨阵二次引爆倍率加法增益（如三才阵芯 +0.18） */
  formationDetonateBonusMult?: number;
  /** 阵图师引爆三才墨阵后保留的最新墨阵桩数（如八卦走马灯 1） */
  formationKeepNodes?: number;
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
   * Dominant element among scoring cards.
   * Tie-break rule: highest rank-sum of that element among scoring cards,
   * then leftmost selected card order.
   */
  primaryElement: ElementType;
  /**
   * Triggered when two distinct elements each have >= 2 cards among scoring cards
   * (unique under MAX_CAST_CARDS = 5).
   */
  fusionType: FusionType | null;
  steps: ScoreStep[];
  retriggerCount: number;
  shatteredCardIds: string[];
  returnedCardIds: string[];
  /**
   * Single-owner contract: CardEngine.cast() ONLY computes and reports bonusDrawCount
   * without mutating the hand; CombatSim calls cardEngine.drawCards(bonusDrawCount, ...)
   * and emits card_drawn / card_burned_out events.
   */
  bonusDrawCount: number;
  inkDropDelta: number;
  /** Optional combat-facing spell modifiers supplied by wicks/sects/walkers. */
  spellModifiers?: SpellModifiers;
}

// --- Combat Entities & Stats ---

/**
 * Shared player stat schema with canonical units and Lantern Bearer baselines.
 * Both Arena Team and Cards/Shop Team MUST adhere to these exact units.
 */
export interface PlayerStats {
  /** Maximum health points (flat HP; baseline: 100) */
  maxHp: number;
  /** Passive health regeneration in HP per second (values <= 0 grant 0 regen without self-damage; baseline: 0) */
  hpRegen: number;
  /**
   * Armor rating with hyperbolic damage mitigation:
   * armor >= 0 -> multiplier 15 / (15 + armor); armor < 0 -> 1 + min(1, |armor| / 15), min 1 dmg on hit.
   * (baseline: 0)
   */
  armor: number;
  /** Dodge probability as fraction capped at [0, 0.65] (e.g. 0.15 = 15%; baseline: 0) */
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
  /** Card draw rate multiplier (1.0 = base 2.2s per draw, 2.0 = 1.1s per draw; baseline: 1.0) */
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
  | 'night_watchman'
  | 'ink_frog'
  | 'folding_fan';

export type EnemyAffix = 'swift' | 'resilient' | 'splitting' | 'reflecting';

export type BossId = 'paper_judge' | 'thousand_lantern_pavilion' | 'ink_sea_lord';

export type WalkerId =
  | 'lantern_bearer'
  | 'book_burner'
  | 'frost_wanderer'
  | 'thunder_disciple'
  | 'faceless_actor'
  | 'gambler'
  | 'formation_master';

export type ArenaMapId = 'courtyard' | 'winding_pavilion' | 'bamboo_grove';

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
  | { type: 'damage_dealt'; tick: number; enemyId: number; x: number; y: number; amount: number; crit: boolean; element?: ElementType; isSpell?: boolean; readonly isDot?: boolean }
  | { type: 'enemy_killed'; tick: number; enemyId: number; kind: EnemyId | BossId; x: number; y: number; elite: boolean }
  | { type: 'ink_collected'; tick: number; amount: number; totalInk: number }
  | { type: 'card_drawn'; tick: number; card: Card; handSize: number }
  | { type: 'card_burned_out'; tick: number; card: Card }
  | { type: 'spell_cast'; tick: number; breakdown: ScoreBreakdown }
  | { type: 'wick_triggered'; tick: number; wickId: string; trigger: WickTrigger }
  | { type: 'formation_detonated'; tick: number; nodeCount: number; enemiesHit: number; x: number; y: number; element?: ElementType }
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
  /** Optional count of player dashes in recent window (e.g. for 步雷诀) */
  dashesRecently?: number;
  /** Optional accumulated thunder chain jumps in recent window/cast (e.g. for 雷鸣) */
  thunderChainsContext?: number;
  /** Optional player missing HP percentage in 0..100 scale (e.g. 50 = half HP lost, matching scoring.ts / CardEngine) */
  readonly missingHpPct?: number;
  /** Optional count of active Ink Array nodes on field for 阵图师 (0..3) */
  readonly activeFormationNodes?: number;
  /** Optional count of enemies currently inside the Ink Array envelope for 阵图师 */
  readonly enemiesInsideFormation?: number;
}

export interface CardCombatEventResult {
  drawn: Card[];
  burnedOut: Card[];
  returnedCardIds: string[];
  wickTriggers: { wickId: string; trigger: WickTrigger }[];
  /** Optional updated wick stack snapshots so top wick bar badges refresh in real time */
  updatedWickStacks?: readonly WickState[];
  /** Optional ink drop delta produced by combat event hooks (e.g. celadon shatter +25 ink) */
  readonly inkDelta?: number;
  /** Optional maximum cascade depth reached during this event (0 = no cascade) */
  readonly cascadeDepthReached?: number;
  /** Optional flag indicating whether a cascade was truncated by depth, per-card cycle lock, per-tick, or per-event card caps */
  readonly cascadeTruncated?: boolean;
}

export interface CardEnginePort {
  getHand(): readonly Card[];
  getDrawPileCount(): number;
  getDiscardPileCount(): number;
  /** Remaining cast global cooldown in seconds (base 1.0s after cast, 0 when ready) */
  getCastCooldownRemaining(): number;
  /** Normalized progress in [0, 1) toward next automatic card draw */
  getDrawProgress(): number;
  /** Advance timers by dt seconds; drawSpeed is a rate multiplier (1.0 = 1 card per 2.2s) */
  tick(dt: number, drawSpeed: number, handLimit: number, rng: Rng): {
    drawn?: Card;
    burnedOut?: Card;
    /** Lossless ordered list of all cards drawn in this tick (omitted on 0-draw ticks) */
    readonly drawnCards?: readonly Card[];
    /** Lossless FIFO-ordered list of all cards burned out in this tick (omitted on 0-burn ticks) */
    readonly burnedOutCards?: readonly Card[];
  };
  drawCards(count: number, handLimit: number, rng: Rng): {
    drawn: Card[];
    burnedOut: Card[];
  };
  /**
   * Pure preview with zero side-effects (does NOT consume RNG or shatter glaze cards).
   * Returns real-time ScoreBreakdown for bottom hand cast preview.
   */
  preview?(indices: readonly number[], ctx: CardCastContext): ScoreBreakdown | null;
  /**
   * Night-start lifecycle hook: reshuffle full deck, clear per-night counters, and apply
   * walker start-of-night draws (e.g. 寒江客 +2 frost cards, 无面伶 shadow draw weighting).
   */
  startNight?(night: number, walkerId: WalkerId, rng: Rng): { drawn: Card[] };
  /**
   * Optional authoritative cascade depth ceiling (e.g. CardEngine maxCascadeDepth in [0, 3])
   * so CombatSim and CardEngine share a single bounded cascade depth contract.
   */
  getMaxCascadeDepth?(): number;
  /**
   * Process combat events (player_dashed, enemy_killed, damage_dealt crit, etc.) inside
   * the card/wick engine so wicks like 夜行/拾遗/影随 stay encapsulated.
   */
  onCombatEvent?(event: SimEvent, handLimit: number, rng: Rng): CardCombatEventResult;
  /**
   * Cast selected 0-based hand indices (1..MAX_CAST_CARDS); returns null if invalid or on cooldown.
   * Single-owner draw contract: do NOT execute bonusDrawCount internally; report it in
   * ScoreBreakdown.bonusDrawCount so CombatSim performs the draws and emits events once.
   */
  cast(indices: readonly number[], ctx: CardCastContext, rng: Rng): ScoreBreakdown | null;
}
