import type {
  BossId,
  Card,
  CardEnginePort,
  ElementType,
  EnemyAffix,
  EnemyId,
  FusionType,
  GamePhase,
  HandType,
  ManualLevelMap,
  PlayerStats,
  Vec2,
  WalkerId,
  WeaponId,
  WeaponInstance,
  WeaponTier,
  WickState,
} from '../contracts';

export interface ArenaConfig {
  readonly width: number;
  readonly height: number;
  /** Playable boundary inset inside the courtyard ink border */
  readonly wallInset: number;
}

export const DEFAULT_ARENA_CONFIG: ArenaConfig = {
  width: 1600,
  height: 1200,
  wallInset: 48,
};

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /** Unit facing vector */
  facingX: number;
  facingY: number;
  hp: number;
  maxHp: number;
  dashCharges: number;
  maxDashCharges: number;
  /** Seconds accumulated toward the next dash charge */
  dashRechargeTimer: number;
  dashRechargeTime: number;
  /** Remaining active dash burst time in seconds */
  dashActiveTimer: number;
  dashDirX: number;
  dashDirY: number;
  /** Invulnerability timer in seconds (dash i-frames or post-hit grace) */
  invulnTimer: number;
  /** Brief visual hurt-blink timer in seconds */
  hurtTimer: number;
  /** Fractional HP regen carry for deterministic integer healing */
  regenCarry: number;
  walkerId: WalkerId;
  stats: PlayerStats;
  weapons: WeaponInstance[];
}

export interface EnemyEntity {
  id: number;
  kind: EnemyId | BossId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Decaying impulse velocity applied by weapon knockback */
  knockVx: number;
  knockVy: number;
  radius: number;
  hp: number;
  maxHp: number;
  speed: number;
  contactDamage: number;
  elite: boolean;
  affixes: EnemyAffix[];
  /** Visual hit flash countdown in seconds */
  hitFlashTimer: number;
  /** Crowd-control & DoT status timers */
  slowTimer: number;
  slowFactor: number;
  frozenTimer: number;
  burnTimer: number;
  burnDps: number;
  burnTickAccum: number;
  /** Set by ember_shadow fusion so burn spreads to nearby enemies on death */
  contagiousBurn: boolean;
  /** Deterministic phase offset for idle ink-blot wobble */
  wobblePhase: number;
  inkMin: number;
  inkMax: number;
  /** Per-enemy contact cooldown in seconds */
  attackCooldown: number;
}

export interface SlashEffect {
  id: number;
  weaponId: WeaponId;
  x: number;
  y: number;
  /** Center sweep direction in radians */
  angle: number;
  /** Full angular width in radians */
  arcRad: number;
  radius: number;
  /** Seconds remaining */
  timer: number;
  /** Initial duration in seconds */
  duration: number;
  /** Alternates +1 / -1 for organic calligraphic brush sweeps */
  swingDir: 1 | -1;
  element?: ElementType;
  hadCrit: boolean;
}

export interface SpellVisualEffect {
  id: number;
  element: ElementType;
  fusionType: FusionType | null;
  handType: HandType;
  finalChips: number;
  finalMult: number;
  finalScore: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  radius: number;
  /** Ordered polyline points for Thunder chain lightning arcs */
  chainPoints: Vec2[];
  timer: number;
  duration: number;
}

export interface ProjectileEntity {
  id: number;
  owner: 'player' | 'enemy';
  weaponId?: WeaponId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  pierceLeft: number;
  bouncesLeft: number;
  lifetime: number;
  maxLifetime: number;
  knockback: number;
  critChance: number;
  critMult: number;
  element?: ElementType;
  /** IDs of enemies already hit by this projectile (for piercing) */
  hitIds: number[];
}

export interface InkDropEntity {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  value: number;
  magnetized: boolean;
  age: number;
}

export interface CardStateSnapshot {
  readonly hand: readonly Card[];
  readonly drawPileCount: number;
  readonly discardPileCount: number;
  readonly castCooldownRemaining: number;
  readonly drawProgress: number;
  readonly handLimit: number;
  readonly castsThisNight: number;
  readonly castsThisRun: number;
}

export interface WeaponDef {
  readonly id: WeaponId;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly kind: 'melee_arc' | 'projectile' | 'aura' | 'orbit';
  readonly baseDamage: number;
  readonly cooldownSec: number;
  readonly rangePx: number;
  readonly arcDeg: number;
  readonly knockback: number;
  readonly critMult: number;
  readonly element?: ElementType;
  readonly tierDamageScale: Readonly<Record<WeaponTier, number>>;
}

export interface EnemyDef {
  readonly id: EnemyId;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly radius: number;
  readonly baseHp: number;
  readonly baseSpeed: number;
  readonly baseContactDamage: number;
  readonly inkMin: number;
  readonly inkMax: number;
  readonly knockbackResist: number;
}

export interface CombatSnapshot {
  readonly tick: number;
  readonly elapsedSec: number;
  readonly phase: GamePhase;
  readonly night: number;
  readonly nightDurationSec: number;
  readonly nightTimeRemaining: number;
  readonly inkDrops: number;
  readonly lastInterestEarned: number;
  readonly killsThisNight: number;
  readonly killsThisRun: number;
  readonly arena: ArenaConfig;
  readonly player: Readonly<PlayerState>;
  readonly enemies: readonly EnemyEntity[];
  readonly projectiles: readonly ProjectileEntity[];
  readonly slashes: readonly SlashEffect[];
  readonly spellEffects: readonly SpellVisualEffect[];
  readonly drops: readonly InkDropEntity[];
  readonly cards: CardStateSnapshot;
  readonly wicks: readonly WickState[];
}

export interface CombatSimOptions {
  seed?: string | number;
  arena?: Partial<ArenaConfig>;
  walkerId?: WalkerId;
  startingStats?: Partial<PlayerStats>;
  startingWeapons?: readonly WeaponInstance[];
  startingWicks?: readonly WickState[];
  startingManualLevels?: Partial<ManualLevelMap>;
  cardEngine?: CardEnginePort;
  night?: number;
  nightDurationSec?: number;
}
