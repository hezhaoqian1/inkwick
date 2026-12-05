import type { StatModifierSet } from '../../data/walkers';
import type { CombatRunModifiers } from '../core';
import type { FormationNode } from './formation';
import type {
  ArenaMapId,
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

export type ArenaObstacleKind = 'stone_pillar' | 'bamboo_clump';

export interface ArenaObstacle {
  readonly id: string;
  readonly kind: ArenaObstacleKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** True when this solid pillar intercepts enemy projectiles with an ink-splash impact */
  readonly blocksEnemyProjectiles: boolean;
}

export type ArenaTerrainZoneKind = 'shallow_ink' | 'frost_glaze';

export interface ArenaTerrainZone {
  readonly id: string;
  readonly kind: ArenaTerrainZoneKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Movement speed multiplier for grounded walking units inside this zone (e.g. 0.78) */
  readonly speedMult: number;
}

export interface ArenaBridgeVisual {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly orientation: 'vertical' | 'horizontal';
}

export interface ArenaConfig {
  /** Authoritative map identifier (defaults to `'courtyard'` when omitted) */
  readonly id?: ArenaMapId;
  readonly width: number;
  readonly height: number;
  /** Playable boundary inset inside the courtyard ink border */
  readonly wallInset: number;
  /** Optional solid circular obstacles (e.g. carved stone lantern pillars) */
  readonly obstacles?: readonly ArenaObstacle[];
  /** Optional ground terrain zones (e.g. shallow ink-stream wading basins) */
  readonly terrainZones?: readonly ArenaTerrainZone[];
  /** Optional dry bridge visual spans framing dry corridors over streams */
  readonly bridges?: readonly ArenaBridgeVisual[];
}

export const DEFAULT_ARENA_CONFIG: ArenaConfig = {
  id: 'courtyard',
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

export type EnemyAiState = 'chase' | 'telegraph' | 'charge' | 'fuse' | 'cooldown';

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
  // --- M1.2 Tactical Enemy AI & Affix State ---
  /** Facing angle in radians (used by shadow_umbrella directional shield & dive visuals) */
  facingAngle: number;
  aiState: EnemyAiState;
  /** State/ability countdown timer in seconds */
  aiTimer: number;
  /** Active telegraph warning radius in px (0 when none) */
  telegraphRadius: number;
  /** Locked dive / shot unit direction */
  chargeDirX: number;
  chargeDirY: number;
  /** Watchman gong speed-buff remaining seconds (+45% move speed) */
  hasteTimer: number;
  /** True for split offspring (talisman_doll / splitting affix) — prevents recursive splitting */
  isSplitChild: boolean;
  /** Reflecting affix: player projectile hits accumulated toward next counter-shot */
  reflectHitCount: number;
  /** Reflecting affix: internal cooldown remaining in seconds */
  reflectCooldown: number;
  /** Reflecting affix: remaining silence duration (s) after a made-hand spell break (N8+) */
  reflectSilenceTimer?: number;
  /** Breaker lantern (N8/10/11/13): remaining armor-break vulnerability duration (s) */
  armorBreakTimer?: number;
  /** Internal flag: true when lantern_ghost self-destructed via fuse detonation */
  selfDestructed?: boolean;
  /** True for Boss-Night Elite Vanguard Commanders (Nights 7/14/20) */
  isVanguard?: boolean;
  /** Boss-Night Vanguard aimed danger barrage cooldown in seconds */
  barrageCooldown?: number;
  /** True for dedicated multi-phase Boss entities (e.g. Night 7 Paper Judge) */
  isBoss?: boolean;
  /** Current Boss phase (1..maxPhases) */
  bossPhase?: number;
  /** Deterministic Boss attack pattern index */
  bossPatternIdx?: number;
  /** True once Boss has triggered its Phase 2 HP-lock transition */
  bossPhaseLockUsed?: boolean;
  /** True once a 3-phase Boss has triggered its Phase 3 HP-lock transition */
  bossPhase3LockUsed?: boolean;
  /** Accumulated Boss animation timer in seconds */
  bossAnimTime?: number;
}

export type BossAttackKind =
  | 'none'
  | 'fan_barrage'
  | 'summon_minions'
  | 'ink_verdict_ring'
  | 'ink_verdict_cross'
  | 'lantern_crossbeams'
  | 'lantern_cinder_zones'
  | 'lantern_ring_salvo'
  | 'lantern_carousel_sweep'
  | 'ink_tide_surge'
  | 'abyss_tendril_cross'
  | 'ink_vortex_barrage'
  | 'ink_seal_collapse'
  | 'phase_transition';

export interface BossTelemetryLine {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  /** Normalized telegraph progress in [0, 1] */
  readonly progress: number;
}

export interface BossLanternPillar {
  readonly x: number;
  readonly y: number;
  readonly lit: boolean;
  /** Normalized charge progress in [0, 1] */
  readonly chargeProgress: number;
}

export interface BossTelemetryZone {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Normalized telegraph progress in [0, 1] (1 during active burst / residual flame) */
  readonly progress: number;
  /** True during active detonation / residual flame window */
  readonly active: boolean;
}

export interface BossStateSnapshot {
  readonly enemyId: number;
  readonly bossId: BossId;
  readonly nameZh: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly phase: number;
  readonly maxPhases: number;
  readonly phaseTransitionTimer: number;
  readonly attackKind: BossAttackKind;
  readonly attackTelegraphProgress: number;
  readonly aimLines: readonly BossTelemetryLine[];
  /** Optional symmetrical arena lantern pillar anchors (Night 14 Thousand Lantern Pavilion) */
  readonly pillars?: readonly BossLanternPillar[];
  /** Optional ground hazard warning / burst zones (Night 14 Thousand Lantern Pavilion / Night 20 Ink Sea Lord) */
  readonly zones?: readonly BossTelemetryZone[];
  /** Current encroaching ink-sea border width from all 4 courtyard walls in px (Night 20 Ink Sea Lord) */
  readonly inkSeaInset?: number;
  /** Target encroaching ink-sea border width for dashed preview warning in px (Night 20 Ink Sea Lord) */
  readonly inkSeaTargetInset?: number;
  /** Remaining 「收笔露绽」 counter-attack vulnerable window in seconds (Night 7 Paper Judge) */
  readonly exposeTimer?: number;
  /** Total duration of the 「收笔露绽」 counter-attack window in seconds (Night 7 Paper Judge) */
  readonly exposeDuration?: number;
  /** True when Lamp 7+ high-lamp Boss mechanical variant is active */
  readonly isHighLampVariant?: boolean;
  /** Arena lantern pillar orbit direction (+1 CW, -1 CCW; Night 14 high-lamp variant) */
  readonly pillarSpinDir?: 1 | -1;
  /** Ink Seal Collapse safe annulus mode (Night 20 Phase 3 high-lamp variant) */
  readonly ringSafeMode?: 'inner_safe' | 'outer_safe';
  /** Ink Seal Collapse inner/outer boundary radius in px (Night 20 Phase 3 high-lamp variant) */
  readonly ringSafeBoundaryRadius?: number;
  /** Active expose incoming damage multiplier (1.20 default; 1.25 after Ink Seal Collapse) */
  readonly exposeDamageMult?: number;
}

export interface SpawnEnemyOptions {
  readonly elite?: boolean;
  readonly affixes?: readonly EnemyAffix[];
  readonly isSplitChild?: boolean;
  readonly isVanguard?: boolean;
  /** Optional HP multiplier override (e.g. for boss-night vanguard or split children) */
  readonly hpMult?: number;
  readonly speedMult?: number;
  readonly radiusOverride?: number;
  readonly contactDamageMult?: number;
  readonly facingAngle?: number;
  readonly aiTimerOverride?: number;
}

export interface SlashEffect {
  id: number;
  weaponId: WeaponId;
  /** Pure visual tier metadata (1..4) for T3/T4 ink-gold mastery VFX */
  readonly weaponTier?: WeaponTier;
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

export type ShockwaveKind =
  | 'bronze_bell'
  | 'ember_blast'
  | 'lantern_blast'
  | 'lantern_counter_blast'
  | 'lantern_cinder_burst'
  | 'inkstone_slam'
  | 'gong_pulse'
  | 'ink_seal_pulse'
  | 'ink_tide_surge'
  | 'guiding_lantern_burst'
  | 'ink_wellspring_burst'
  | 'dual_lantern_breaker'
  | 'dual_lantern_clearer'
  | 'reflect_silenced'
  | 'boss_verdict_ring'
  | 'boss_verdict_cross'
  | 'boss_seal_collapse'
  | 'boss_phase_burst'
  | 'pillar_block';

export interface Night1LanternState {
  /** 1-based beacon index (1 or 2) spawned during Night 1 */
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Seconds remaining before this lantern fades peacefully without penalty */
  readonly timeRemaining: number;
  readonly maxDuration: number;
  /** Accumulated stand-inside charge in seconds [0, chargeRequired] */
  readonly chargeSec: number;
  readonly chargeRequired: number;
  /** True while the player stands inside the glowing lantern ring */
  readonly playerInside: boolean;
  /** Cumulative number of lanterns ignited so far during Night 1 */
  readonly litCount: number;
}

export interface InkWellspringState {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** Seconds remaining before this wellspring fades peacefully without penalty */
  readonly timeRemaining: number;
  readonly maxDuration: number;
  /** Accumulated stand-inside charge in seconds [0, chargeRequired] */
  readonly chargeSec: number;
  readonly chargeRequired: number;
  /** True while the player stands inside the wellspring ring (including 60% player radius forgiveness) */
  readonly playerInside: boolean;
  /** Bonus magnetized ink drops awarded on lighting (`10 + Math.floor(night / 3) * 2`) */
  readonly bonusInkDrops: number;
  /** Cumulative number of wellsprings lit so far this night */
  readonly litCount: number;
}

export type MidgameDualLanternKind = 'breaker' | 'clearer';

export interface MidgameDualLanternNodeState {
  readonly kind: MidgameDualLanternKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly timeRemaining: number;
  readonly maxDuration: number;
  readonly chargeSec: number;
  readonly chargeRequired: number;
  readonly playerInside: boolean;
}

export interface MidgameDualLanternSnapshot {
  readonly active: readonly MidgameDualLanternNodeState[];
  readonly litKind: MidgameDualLanternKind | null;
  readonly clearerBuffRemaining: number;
}

export interface ShockwaveEffect {
  id: number;
  kind: ShockwaveKind;
  x: number;
  y: number;
  radius: number;
  timer: number;
  duration: number;
  element?: ElementType;
  /** Pure visual tier metadata (1..4) for T3/T4 weapon shockwaves (bronze_bell, ember_blast) */
  readonly weaponTier?: WeaponTier;
}

export interface OrbitalEntity {
  id: number;
  weaponIndex: number;
  weaponId: WeaponId;
  tier: WeaponTier;
  /** Unified visual tier alias mirroring `tier` for renderer consistency */
  readonly weaponTier?: WeaponTier;
  angle: number;
  orbitRadius: number;
  angularSpeed: number;
  x: number;
  y: number;
  radius: number;
  damage: number;
  knockback: number;
}

export type HazardKind = 'incense_smoke';

export interface HazardEntity {
  id: number;
  kind: HazardKind;
  weaponId: WeaponId;
  /** Pure visual tier metadata (1..4) for T3/T4 incense_burner seal borders */
  readonly weaponTier?: WeaponTier;
  x: number;
  y: number;
  radius: number;
  timer: number;
  duration: number;
  tickInterval: number;
  tickAccum: number;
  damagePerTick: number;
  slowFactor: number;
  critChance: number;
  critMult: number;
  element?: ElementType;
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
  /** Pure visual tier metadata (1..4) for T3/T4 ranged weapon trails & scale */
  readonly weaponTier?: WeaponTier;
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
  /** IDs of enemies already hit by this projectile (for piercing / ricochet) */
  hitIds: number[];
  /** Optional detonation AoE radius (used by lantern_flame fireball) */
  explodeRadius?: number;
  /** Optional burn DoT applied on detonation */
  burnDuration?: number;
  burnDps?: number;
  /** Optional enemy-to-enemy ricochet search radius (used by abacus_bead) */
  bounceRange?: number;
  /** True when parried & reflected back by paper_umbrella */
  reflected?: boolean;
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
  readonly kind: 'melee_arc' | 'projectile' | 'aura' | 'orbit' | 'hazard';
  readonly baseDamage: number;
  readonly cooldownSec: number;
  readonly rangePx: number;
  readonly arcDeg: number;
  readonly knockback: number;
  readonly critMult: number;
  readonly projectileSpeed?: number;
  readonly projectileRadius?: number;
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

export interface FormationDetonationEffect {
  readonly id: number;
  readonly nodes: readonly { readonly x: number; readonly y: number }[];
  readonly centroidX: number;
  readonly centroidY: number;
  readonly element: ElementType;
  readonly enemiesHit: number;
  timer: number;
  readonly duration: number;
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
  readonly shockwaves: readonly ShockwaveEffect[];
  readonly orbitals: readonly OrbitalEntity[];
  readonly hazards: readonly HazardEntity[];
  readonly spellEffects: readonly SpellVisualEffect[];
  readonly drops: readonly InkDropEntity[];
  readonly cards: CardStateSnapshot;
  readonly wicks: readonly WickState[];
  /** Active Boss fight snapshot (null on non-Boss nights or when Boss is absent/defeated) */
  readonly boss: BossStateSnapshot | null;
  /** Active Night 1 dedicated non-numeric Guiding Lantern beacon (null on Nights 2+ or between beacons) */
  readonly night1Lantern: Night1LanternState | null;
  /** Number of Night 1 Guiding Lanterns ignited this night (0 on Nights 2+) */
  readonly night1LanternsLit: number;
  /** Active mid/late milestone Ink Wellspring beacon on Nights [5, 9, 12, 16, 18] (null otherwise) */
  readonly inkWellspring: InkWellspringState | null;
  /** Number of Ink Wellsprings lit this night (0 on non-milestone nights) */
  readonly inkWellspringsLit: number;
  /** Active/resolved midgame mutually-exclusive dual talisman lanterns on Nights 8/10/11/13 (null otherwise) */
  readonly midgameDualLanterns?: MidgameDualLanternSnapshot | null;
  /** Active Ink Array stakes for Walker #7 「阵图师」 (omitted for other 6 walkers) */
  readonly formationNodes?: readonly FormationNode[];
  /** Count of alive enemies currently enclosed in the active Ink Array */
  readonly formationEnemyCount?: number;
  /** Active Ink Array detonation visual bursts */
  readonly formationDetonations?: readonly FormationDetonationEffect[];
}

export type { CombatRunModifiers };

export interface CombatSimOptions {
  seed?: string | number;
  arenaMapId?: ArenaMapId;
  arena?: Partial<ArenaConfig>;
  walkerId?: WalkerId;
  startingStats?: Partial<PlayerStats>;
  startingWeapons?: readonly WeaponInstance[];
  startingWicks?: readonly WickState[];
  startingManualLevels?: Partial<ManualLevelMap>;
  startingDeck?: readonly Card[];
  startingInk?: number;
  extraStatModifiers?: readonly StatModifierSet[];
  runModifiers?: CombatRunModifiers;
  /** Optional curated Night-1 tutorial opening card IDs (forwarded to CardEngine on Night 1 only). */
  night1OpeningCardIds?: readonly string[];
  /** When true, card auto-draw starts paused until `setAutoDrawPaused(false)` (used while Night-1 onboarding hides the hand dock). */
  pauseAutoDrawInitially?: boolean;
  cardEngine?: CardEnginePort;
  night?: number;
  nightDurationSec?: number;
  /** Optional override for opening hand draw count (defaults to DEFAULT_OPENING_DRAW_COUNT = 5) */
  openingDrawCount?: number;
}
