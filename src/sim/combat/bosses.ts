import type { BossId, EnemyId } from '../contracts';
import type {
  ArenaConfig,
  BossAttackKind,
  BossLanternPillar,
  BossStateSnapshot,
  BossTelemetryLine,
  BossTelemetryZone,
  EnemyEntity,
  PlayerState,
  ShockwaveKind,
} from './types';

interface MutableBossTelemetryLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  progress: number;
}

interface MutableBossTelemetryZone {
  x: number;
  y: number;
  radius: number;
  progress: number;
  active: boolean;
}

export const PAPER_JUDGE_ID: BossId = 'paper_judge';
export const PAPER_JUDGE_NAME_ZH = '纸面判官';
export const PAPER_JUDGE_NIGHT = 7;
export const PAPER_JUDGE_SPAWN_TICK = 30; // 0.5s at 60Hz
export const PAPER_JUDGE_SPAWN_Y = 300;
export const PAPER_JUDGE_MAX_HP = 13500;
export const PAPER_JUDGE_MAX_PHASES = 2;
export const PAPER_JUDGE_RADIUS = 56;
export const PAPER_JUDGE_KNOCKBACK_RESIST = 0.96;
export const PAPER_JUDGE_BASE_SPEED = 58;
export const PAPER_JUDGE_FAR_CHASE_SPEED = 76;
export const PAPER_JUDGE_CONTACT_DAMAGE = 22;
export const PAPER_JUDGE_SINGLE_HIT_CAP_FRAC = 0.35;
export const PAPER_JUDGE_PHASE2_HP_FRAC = 0.5;
export const PAPER_JUDGE_PHASE_TRANSITION_SEC = 0.8;
export const PAPER_JUDGE_PHASE_PUSH_RADIUS = 235;
export const PAPER_JUDGE_KILL_INK_DROPS = 35;
export const PAPER_JUDGE_VICTORY_BUFFER_SEC = 1.0;
export const PAPER_JUDGE_MAX_ESCORT_MINIONS = 22;
export const PAPER_JUDGE_EXPOSE_DURATION_SEC = 0.9;
export const PAPER_JUDGE_EXPOSE_DAMAGE_MULT = 1.2;

/**
 * BALANCE.md §20.5 high-lamp Boss rebalance floors (Lamp 7-10 only; Lamp 1-6 stays 1.0x zero-drift).
 * Uses `Math.max` against `setup.lampModifiers` so future `lampTiers.ts` alignment never double-stacks.
 */
export const LAMP_HIGH_VARIANT_MIN_TIER = 7;
export const LAMP7_BOSS_HP_MULT = 1.4;
export const LAMP10_BOSS_HP_MULT = 1.55;
export const LAMP7_BOSS_DAMAGE_MULT = 1.2;
export const LAMP10_BOSS_DAMAGE_MULT = 1.35;

export const PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC = 0.95;
export const PAPER_JUDGE_VERDICT_CROSS_TRACK_LOCK_PROGRESS = 0.55;
export const PAPER_JUDGE_VERDICT_CROSS_AIM_LINE_LEN = 540;
export const PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS: readonly number[] = [
  265, 315, 365, 415,
] as const;
export const PAPER_JUDGE_VERDICT_CROSS_BULLET_DAMAGE = 19;
export const PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC = 0.85;
export const PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS = 115;
export const PAPER_JUDGE_VERDICT_CROSS_SEAL_RESIDUAL_SEC = 0.22;
export const PAPER_JUDGE_VERDICT_CROSS_SEAL_DAMAGE = 28;

export function resolveLampBossModifiers(
  lampTier: number,
  baseBossHpMult: number,
  baseBossDamageMult = 1,
): {
  readonly bossHpMult: number;
  readonly bossDamageMult: number;
  readonly bossHighLampVariant: boolean;
} {
  const safeHp =
    Number.isFinite(baseBossHpMult) && baseBossHpMult > 0 ? baseBossHpMult : 1;
  const safeDmg =
    Number.isFinite(baseBossDamageMult) && baseBossDamageMult > 0
      ? baseBossDamageMult
      : 1;
  if (lampTier >= 10) {
    return {
      bossHpMult: Math.max(safeHp, LAMP10_BOSS_HP_MULT),
      bossDamageMult: Math.max(safeDmg, LAMP10_BOSS_DAMAGE_MULT),
      bossHighLampVariant: true,
    };
  }
  if (lampTier >= LAMP_HIGH_VARIANT_MIN_TIER) {
    return {
      bossHpMult: Math.max(safeHp, LAMP7_BOSS_HP_MULT),
      bossDamageMult: Math.max(safeDmg, LAMP7_BOSS_DAMAGE_MULT),
      bossHighLampVariant: true,
    };
  }
  return {
    bossHpMult: safeHp,
    bossDamageMult: safeDmg,
    bossHighLampVariant: false,
  };
}

const PATTERN_ORDER: readonly BossAttackKind[] = [
  'fan_barrage',
  'summon_minions',
  'ink_verdict_ring',
] as const;

const PATTERN_ORDER_P2_HIGH_LAMP: readonly BossAttackKind[] = [
  'fan_barrage',
  'summon_minions',
  'ink_verdict_ring',
  'ink_verdict_cross',
] as const;

const PHASE1_IDLE_COOLDOWN_SEC = 2.0;
const PHASE2_COOLDOWN_MULT = 0.75; // 25% faster cadence in Phase 2
const INITIAL_ATTACK_DELAY_SEC = 1.15;
const POST_TRANSITION_DELAY_SEC = 0.65;

const FAN_TELEGRAPH_P1_SEC = 0.65;
const FAN_TELEGRAPH_P2_SEC = 0.6;
const FAN_COUNT_P1 = 7;
const FAN_COUNT_P2 = 9;
const FAN_SPREAD_P1_RAD = 0.19;
const FAN_SPREAD_P2_RAD = 0.165;
const FAN_BULLET_SPEED_P1 = 295;
const FAN_BULLET_SPEED_P2 = 310;
const FAN_BULLET_DMG_P1 = 18;
const FAN_BULLET_DMG_P2 = 20;
const FAN_SECOND_WAVE_DELAY_SEC = 0.3;
const FAN_AIM_LINE_LEN = 460;

const SUMMON_TELEGRAPH_P1_SEC = 0.6;
const SUMMON_TELEGRAPH_P2_SEC = 0.55;
const SUMMON_SEAL_RADIUS = 92;
const SUMMON_WALL_MARGIN_PX = 28;
const SUMMON_MIN_PLAYER_DIST_PX = 72;

const VERDICT_TELEGRAPH_P1_SEC = 0.75;
const VERDICT_TELEGRAPH_P2_SEC = 0.7;
const VERDICT_RADIUS_P1 = 170;
const VERDICT_RADIUS_P2 = 205;
const VERDICT_DAMAGE_P1 = 28;
const VERDICT_DAMAGE_P2 = 32;
const VERDICT_P2_RADIAL_COUNT = 6;
const VERDICT_P2_RADIAL_SPEED = 275;
const VERDICT_P2_RADIAL_DMG = 18;

const TWO_PI = Math.PI * 2;
const TIMER_EPS = 1e-6;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function tickDown(v: number, dt: number): number {
  const next = v - dt;
  return next <= TIMER_EPS ? 0 : next;
}

export interface BossRuntimeState {
  enemyId: number;
  bossId: BossId;
  phaseTransitionTimer: number;
  exposeTimer: number;
  attackKind: BossAttackKind;
  attackTelegraphTotal: number;
  attackTelegraphProgress: number;
  lockedAimAngle: number;
  secondWaveTimer: number;
  secondWaveAngle: number;
  secondWaveCount: number;
  secondWaveSpread: number;
  secondWaveSpeed: number;
  secondWaveDamage: number;
  aimLines: MutableBossTelemetryLine[];
  /** Lamp 7+ Paper Judge delayed 「朱砂勾印」 detonation timer (0.85s -> 0) */
  verdictSealTimer: number;
  /** Lamp 7+ Paper Judge post-detonation visual residual timer (0.22s -> 0) */
  verdictSealResidualTimer: number;
  verdictSealX: number;
  verdictSealY: number;
  verdictSealRadius: number;
  verdictSealActive: boolean;
  /** Preallocated single-zone slot reused for verdictZones (zero per-frame GC) */
  readonly verdictZoneSlot: MutableBossTelemetryZone;
  readonly verdictZones: MutableBossTelemetryZone[];
}

export function createEmptyBossRuntime(): BossRuntimeState {
  return {
    enemyId: -1,
    bossId: PAPER_JUDGE_ID,
    phaseTransitionTimer: 0,
    exposeTimer: 0,
    attackKind: 'none',
    attackTelegraphTotal: 0,
    attackTelegraphProgress: 0,
    lockedAimAngle: Math.PI * 0.5,
    secondWaveTimer: 0,
    secondWaveAngle: Math.PI * 0.5,
    secondWaveCount: 0,
    secondWaveSpread: 0,
    secondWaveSpeed: 0,
    secondWaveDamage: 0,
    aimLines: [],
    verdictSealTimer: 0,
    verdictSealResidualTimer: 0,
    verdictSealX: 0,
    verdictSealY: 0,
    verdictSealRadius: PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS,
    verdictSealActive: false,
    verdictZoneSlot: {
      x: 0,
      y: 0,
      radius: PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS,
      progress: 0,
      active: false,
    },
    verdictZones: [],
  };
}

function clearPaperJudgeVerdictSeal(rt: BossRuntimeState): void {
  rt.verdictSealTimer = 0;
  rt.verdictSealResidualTimer = 0;
  rt.verdictSealActive = false;
  rt.verdictZones.length = 0;
}

export function resetBossRuntime(rt: BossRuntimeState): void {
  rt.enemyId = -1;
  rt.bossId = PAPER_JUDGE_ID;
  rt.phaseTransitionTimer = 0;
  rt.exposeTimer = 0;
  rt.attackKind = 'none';
  rt.attackTelegraphTotal = 0;
  rt.attackTelegraphProgress = 0;
  rt.lockedAimAngle = Math.PI * 0.5;
  rt.secondWaveTimer = 0;
  rt.secondWaveAngle = Math.PI * 0.5;
  rt.secondWaveCount = 0;
  rt.secondWaveSpread = 0;
  rt.secondWaveSpeed = 0;
  rt.secondWaveDamage = 0;
  rt.aimLines.length = 0;
  rt.verdictSealX = 0;
  rt.verdictSealY = 0;
  rt.verdictSealRadius = PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS;
  clearPaperJudgeVerdictSeal(rt);
}

export function createPaperJudgeEntity(
  id: number,
  arena: ArenaConfig,
  player: Readonly<PlayerState>,
  xOverride?: number,
  yOverride?: number,
): EnemyEntity {
  const minX = arena.wallInset + PAPER_JUDGE_RADIUS;
  const maxX = arena.width - arena.wallInset - PAPER_JUDGE_RADIUS;
  const minY = arena.wallInset + PAPER_JUDGE_RADIUS;
  const maxY = arena.height - arena.wallInset - PAPER_JUDGE_RADIUS;
  const x = clamp(xOverride ?? arena.width * 0.5, minX, maxX);
  const y = clamp(yOverride ?? PAPER_JUDGE_SPAWN_Y, minY, maxY);
  const facingAngle = Math.atan2(player.y - y, player.x - x);

  return {
    id,
    kind: PAPER_JUDGE_ID,
    x,
    y,
    vx: 0,
    vy: 0,
    knockVx: 0,
    knockVy: 0,
    radius: PAPER_JUDGE_RADIUS,
    hp: PAPER_JUDGE_MAX_HP,
    maxHp: PAPER_JUDGE_MAX_HP,
    speed: PAPER_JUDGE_BASE_SPEED,
    contactDamage: PAPER_JUDGE_CONTACT_DAMAGE,
    elite: true,
    affixes: [],
    hitFlashTimer: 0,
    slowTimer: 0,
    slowFactor: 1.0,
    frozenTimer: 0,
    burnTimer: 0,
    burnDps: 0,
    burnTickAccum: 0,
    contagiousBurn: false,
    wobblePhase: 0,
    inkMin: PAPER_JUDGE_KILL_INK_DROPS,
    inkMax: PAPER_JUDGE_KILL_INK_DROPS,
    attackCooldown: 0,
    facingAngle,
    aiState: 'chase',
    aiTimer: INITIAL_ATTACK_DELAY_SEC,
    telegraphRadius: 0,
    chargeDirX: Math.cos(facingAngle),
    chargeDirY: Math.sin(facingAngle),
    hasteTimer: 0,
    isSplitChild: false,
    reflectHitCount: 0,
    reflectCooldown: 0,
    isBoss: true,
    bossPhase: 1,
    bossPatternIdx: 0,
    bossPhaseLockUsed: false,
    bossAnimTime: 0,
  };
}

export interface BossDamageCheckResult {
  /** Final HP actually removed from the Boss (0 while invulnerable in phase transition). */
  readonly appliedDamage: number;
  /** True when this hit triggered the Phase 1 -> Phase 2 lock transition. */
  readonly triggeredPhase2: boolean;
}

/**
 * Enforce anti-phase-skipping rules for Paper Judge:
 * 1. Invulnerable during phase-transition shockwave (0 damage).
 * 2. During 「收笔露绽」 (exposeTimer > 0), amplifies incoming damage by 1.20x BEFORE caps.
 * 3. Single hit capped at 35% of maxHp (or optional remaining multi-hit spell cast budget).
 * 4. First hit reaching <= 50% maxHp locks HP at exactly 50%, clears exposeTimer, and enters Phase 2 transition.
 */
export function resolveBossIncomingDamage(
  boss: EnemyEntity,
  rt: BossRuntimeState,
  proposedDamage: number,
  maxDamageOverride?: number,
): BossDamageCheckResult {
  if (boss.hp <= 0 || !Number.isFinite(proposedDamage) || proposedDamage <= 0) {
    return { appliedDamage: 0, triggeredPhase2: false };
  }
  if (rt.enemyId === boss.id && rt.phaseTransitionTimer > 0) {
    return { appliedDamage: 0, triggeredPhase2: false };
  }

  const exposedMult =
    rt.enemyId === boss.id && rt.exposeTimer > 0
      ? PAPER_JUDGE_EXPOSE_DAMAGE_MULT
      : 1.0;
  const effectiveDamage = proposedDamage * exposedMult;

  const singleHitCap = Math.max(
    1,
    Math.floor(boss.maxHp * PAPER_JUDGE_SINGLE_HIT_CAP_FRAC),
  );
  const hardCap =
    maxDamageOverride !== undefined
      ? Math.max(0, Math.min(singleHitCap, maxDamageOverride))
      : singleHitCap;
  if (hardCap <= 0) {
    return { appliedDamage: 0, triggeredPhase2: false };
  }
  const cappedDamage = Math.min(Math.max(1, Math.round(effectiveDamage)), hardCap);

  const phase2Floor = Math.ceil(boss.maxHp * PAPER_JUDGE_PHASE2_HP_FRAC);
  if (!boss.bossPhaseLockUsed && boss.hp - cappedDamage <= phase2Floor) {
    const applied = Math.max(0, boss.hp - phase2Floor);
    boss.hp = phase2Floor;
    boss.bossPhaseLockUsed = true;
    boss.bossPhase = 2;
    boss.bossPatternIdx = 0;
    boss.aiState = 'telegraph';
    boss.aiTimer = PAPER_JUDGE_PHASE_TRANSITION_SEC;
    boss.telegraphRadius = 0;
    boss.frozenTimer = 0;
    boss.slowTimer = 0;
    boss.slowFactor = 1.0;

    if (rt.enemyId === boss.id) {
      rt.phaseTransitionTimer = PAPER_JUDGE_PHASE_TRANSITION_SEC;
      rt.exposeTimer = 0;
      rt.attackKind = 'phase_transition';
      rt.attackTelegraphTotal = PAPER_JUDGE_PHASE_TRANSITION_SEC;
      rt.attackTelegraphProgress = 0;
      rt.secondWaveTimer = 0;
      rt.secondWaveCount = 0;
      rt.aimLines.length = 0;
      clearPaperJudgeVerdictSeal(rt);
    }

    return { appliedDamage: applied, triggeredPhase2: true };
  }

  boss.hp = Math.max(0, boss.hp - cappedDamage);
  if (boss.hp <= 0 && rt.enemyId === boss.id) {
    clearPaperJudgeVerdictSeal(rt);
  }
  return { appliedDamage: cappedDamage, triggeredPhase2: false };
}

export interface BossStepCallbacks {
  readonly spawnEnemyBullet: (
    x: number,
    y: number,
    vx: number,
    vy: number,
    radius: number,
    damage: number,
    lifetime: number,
  ) => void;
  readonly spawnEscortMinion: (kind: EnemyId, x: number, y: number) => void;
  readonly getEscortMinionCount: () => number;
  readonly pushShockwave: (
    kind: ShockwaveKind,
    x: number,
    y: number,
    radius: number,
    duration: number,
  ) => void;
  readonly damagePlayer: (rawDamage: number) => boolean;
}

/**
 * Deterministic 60Hz update step for Paper Judge (Night 7 multi-phase Boss).
 * Returns desired `(moveVx, moveVy)` velocity and whether player died from a Boss shockwave.
 */
export function stepPaperJudgeBoss(
  boss: EnemyEntity,
  rt: BossRuntimeState,
  player: PlayerState,
  arena: ArenaConfig,
  effSpeed: number,
  isFrozen: boolean,
  dt: number,
  cb: BossStepCallbacks,
  realDt: number = dt,
  isHighLampVariant: boolean = false,
): { readonly moveVx: number; readonly moveVy: number; readonly playerDied: boolean } {
  if (boss.hp <= 0) {
    clearPaperJudgeVerdictSeal(rt);
    return { moveVx: 0, moveVy: 0, playerDied: false };
  }
  boss.bossAnimTime = (boss.bossAnimTime ?? 0) + dt;

  const toPx = player.x - boss.x;
  const toPy = player.y - boss.y;
  const distToPlayer = Math.hypot(toPx, toPy);
  const dirToPlayerX = distToPlayer > 1e-4 ? toPx / distToPlayer : 0;
  const dirToPlayerY = distToPlayer > 1e-4 ? toPy / distToPlayer : 1;
  const angleToPlayer = Math.atan2(dirToPlayerY, dirToPlayerX);
  boss.facingAngle = angleToPlayer;

  const phase = boss.bossPhase ?? 1;
  const isPhase2 = phase >= 2;

  // 1. Invulnerable Phase 2 Transition Shockwave (0.8s real time, pushes nearby player safely away)
  if (rt.phaseTransitionTimer > 0) {
    rt.phaseTransitionTimer = tickDown(rt.phaseTransitionTimer, realDt);
    rt.exposeTimer = 0;
    rt.attackKind = 'phase_transition';
    rt.attackTelegraphProgress = clamp(
      1 - rt.phaseTransitionTimer / PAPER_JUDGE_PHASE_TRANSITION_SEC,
      0,
      1,
    );
    boss.telegraphRadius = 0;
    rt.aimLines.length = 0;
    clearPaperJudgeVerdictSeal(rt);

    // Push player outward if crowding close during the phase-2 tremor
    if (distToPlayer < PAPER_JUDGE_PHASE_PUSH_RADIUS) {
      const pushSpeed = 340;
      const minX = arena.wallInset + player.radius;
      const maxX = arena.width - arena.wallInset - player.radius;
      const minY = arena.wallInset + player.radius;
      const maxY = arena.height - arena.wallInset - player.radius;
      player.x = clamp(player.x + dirToPlayerX * pushSpeed * realDt, minX, maxX);
      player.y = clamp(player.y + dirToPlayerY * pushSpeed * realDt, minY, maxY);
    }

    if (rt.phaseTransitionTimer === 0) {
      boss.aiState = 'chase';
      boss.aiTimer = POST_TRANSITION_DELAY_SEC;
      rt.attackKind = 'none';
      rt.attackTelegraphTotal = 0;
      rt.attackTelegraphProgress = 0;
    }

    return { moveVx: 0, moveVy: 0, playerDied: false };
  }

  // Visual-only post-detonation 「朱砂勾印」 residual glow decay (Lamp 7+ variant only)
  if (rt.verdictSealResidualTimer > 0) {
    rt.verdictSealResidualTimer = tickDown(rt.verdictSealResidualTimer, realDt);
    if (rt.verdictSealResidualTimer > 0) {
      rt.verdictZoneSlot.progress = clamp(
        rt.verdictSealResidualTimer / PAPER_JUDGE_VERDICT_CROSS_SEAL_RESIDUAL_SEC,
        0,
        1,
      );
    } else {
      clearPaperJudgeVerdictSeal(rt);
    }
  }

  if (isFrozen) {
    return { moveVx: 0, moveVy: 0, playerDied: false };
  }

  // 1b. Lamp 7+ delayed 「朱砂勾印」 detonation timer (pauses on freeze, keeps ticking through exposeTimer!)
  if (rt.verdictSealTimer > 0) {
    rt.verdictSealTimer = tickDown(rt.verdictSealTimer, dt);
    if (rt.verdictSealTimer === 0) {
      cb.pushShockwave(
        'boss_verdict_ring',
        rt.verdictSealX,
        rt.verdictSealY,
        rt.verdictSealRadius,
        0.36,
      );
      let sealKilledPlayer = false;
      if (
        Math.hypot(player.x - rt.verdictSealX, player.y - rt.verdictSealY) <=
        rt.verdictSealRadius + player.radius * 0.45
      ) {
        sealKilledPlayer = cb.damagePlayer(PAPER_JUDGE_VERDICT_CROSS_SEAL_DAMAGE);
      }
      rt.verdictSealActive = true;
      rt.verdictSealResidualTimer = PAPER_JUDGE_VERDICT_CROSS_SEAL_RESIDUAL_SEC;
      rt.verdictZoneSlot.x = rt.verdictSealX;
      rt.verdictZoneSlot.y = rt.verdictSealY;
      rt.verdictZoneSlot.radius = rt.verdictSealRadius;
      rt.verdictZoneSlot.active = true;
      rt.verdictZoneSlot.progress = 1;
      rt.verdictZones[0] = rt.verdictZoneSlot;
      rt.verdictZones.length = 1;
      if (sealKilledPlayer) {
        return { moveVx: 0, moveVy: 0, playerDied: true };
      }
    } else {
      rt.verdictZoneSlot.progress = clamp(
        1 - rt.verdictSealTimer / PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC,
        0,
        1,
      );
      rt.verdictZoneSlot.active = false;
    }
  }

  // 2. Phase 2 staggered second bullet wave (0.30s after Wave 1)
  if (rt.secondWaveTimer > 0) {
    rt.secondWaveTimer = tickDown(rt.secondWaveTimer, dt);
    if (rt.secondWaveCount > 0) {
      if (rt.secondWaveTimer === 0) {
        fireFanBullets(
          boss,
          rt.secondWaveAngle,
          rt.secondWaveCount,
          rt.secondWaveSpread,
          rt.secondWaveSpeed,
          rt.secondWaveDamage,
          cb,
        );
        rt.secondWaveCount = 0;
        rt.aimLines.length = 0;
        // Phase 2 fan_barrage opens 0.90s 「收笔露绽」 ONLY after Wave 2 completes (carved from existing cooldown)
        rt.exposeTimer = PAPER_JUDGE_EXPOSE_DURATION_SEC;
        if (boss.aiTimer > 0) {
          boss.aiTimer = tickDown(boss.aiTimer, dt);
        }
        return { moveVx: 0, moveVy: 0, playerDied: false };
      } else {
        const wave2Progress = clamp(
          1 - rt.secondWaveTimer / FAN_SECOND_WAVE_DELAY_SEC,
          0,
          1,
        );
        rebuildAimLines(
          rt.aimLines,
          boss,
          rt.secondWaveAngle,
          rt.secondWaveCount,
          rt.secondWaveSpread,
          wave2Progress,
        );
      }
    }
  }

  // 3. Telegraphing & Executing active Boss move
  if (boss.aiState === 'telegraph') {
    boss.aiTimer = tickDown(boss.aiTimer, dt);
    const total = Math.max(0.05, rt.attackTelegraphTotal);
    const progress = clamp(1 - boss.aiTimer / total, 0, 1);
    rt.attackTelegraphProgress = progress;

    // Gentle drift during brush/summon windup; ink_verdict_ring roots completely (moveVx=0, moveVy=0)
    const moveVx = dirToPlayerX * effSpeed * 0.16;
    const moveVy = dirToPlayerY * effSpeed * 0.16;

    switch (rt.attackKind) {
      case 'fan_barrage': {
        // Track player during first 60% of windup, then lock aim lines solid for crisp dodging
        if (progress < 0.6) {
          rt.lockedAimAngle = angleToPlayer;
          boss.chargeDirX = dirToPlayerX;
          boss.chargeDirY = dirToPlayerY;
        }
        const fanCount = isPhase2 ? FAN_COUNT_P2 : FAN_COUNT_P1;
        const spread = isPhase2 ? FAN_SPREAD_P2_RAD : FAN_SPREAD_P1_RAD;
        rebuildAimLines(rt.aimLines, boss, rt.lockedAimAngle, fanCount, spread, progress);

        if (boss.aiTimer === 0) {
          const bSpeed = isPhase2 ? FAN_BULLET_SPEED_P2 : FAN_BULLET_SPEED_P1;
          const bDmg = isPhase2 ? FAN_BULLET_DMG_P2 : FAN_BULLET_DMG_P1;
          fireFanBullets(boss, rt.lockedAimAngle, fanCount, spread, bSpeed, bDmg, cb);

          if (isPhase2) {
            // Schedule Wave 2 staggered by +half-step (0.30s later) and immediately show Wave 2 aim lines
            rt.secondWaveTimer = FAN_SECOND_WAVE_DELAY_SEC;
            rt.secondWaveAngle = rt.lockedAimAngle + spread * 0.5;
            rt.secondWaveCount = FAN_COUNT_P2;
            rt.secondWaveSpread = FAN_SPREAD_P2_RAD;
            rt.secondWaveSpeed = FAN_BULLET_SPEED_P2;
            rt.secondWaveDamage = FAN_BULLET_DMG_P2;
            rebuildAimLines(
              rt.aimLines,
              boss,
              rt.secondWaveAngle,
              rt.secondWaveCount,
              rt.secondWaveSpread,
              0,
            );
          }

          finishBossMove(boss, rt, isPhase2);
          // Phase 1 opens 0.90s 「收笔露绽」 right after Wave 1; Phase 2 waits for Wave 2
          if (!isPhase2) {
            rt.exposeTimer = PAPER_JUDGE_EXPOSE_DURATION_SEC;
          }
        }
        return { moveVx, moveVy, playerDied: false };
      }

      case 'summon_minions': {
        boss.telegraphRadius = SUMMON_SEAL_RADIUS;
        if (boss.aiTimer === 0) {
          const roster: readonly EnemyId[] = isPhase2
            ? ['shadow_umbrella', 'talisman_doll', 'paper_kite', 'talisman_doll']
            : ['talisman_doll', 'paper_kite', 'talisman_doll'];
          const activeEscorts = cb.getEscortMinionCount();
          const slotsLeft = Math.max(0, PAPER_JUDGE_MAX_ESCORT_MINIONS - activeEscorts);
          const toSpawn = Math.min(roster.length, slotsLeft);
          const minX = arena.wallInset + SUMMON_WALL_MARGIN_PX;
          const maxX = Math.max(minX, arena.width - arena.wallInset - SUMMON_WALL_MARGIN_PX);
          const minY = arena.wallInset + SUMMON_WALL_MARGIN_PX;
          const maxY = Math.max(minY, arena.height - arena.wallInset - SUMMON_WALL_MARGIN_PX);
          for (let m = 0; m < toSpawn; m++) {
            const offsetAngle =
              angleToPlayer +
              Math.PI * 0.5 +
              ((m - (toSpawn - 1) * 0.5) / Math.max(1, toSpawn)) * Math.PI * 1.15;
            let sx = clamp(boss.x + Math.cos(offsetAngle) * (boss.radius + 42), minX, maxX);
            let sy = clamp(boss.y + Math.sin(offsetAngle) * (boss.radius + 42), minY, maxY);
            // Deterministic anti-point-blank mirror to boss's far side if < 72px from player (zero RNG)
            if (Math.hypot(sx - player.x, sy - player.y) < SUMMON_MIN_PLAYER_DIST_PX) {
              const mirrorAngle = offsetAngle + Math.PI;
              sx = clamp(boss.x + Math.cos(mirrorAngle) * (boss.radius + 42), minX, maxX);
              sy = clamp(boss.y + Math.sin(mirrorAngle) * (boss.radius + 42), minY, maxY);
              if (Math.hypot(sx - player.x, sy - player.y) < SUMMON_MIN_PLAYER_DIST_PX) {
                const awayX = arena.width * 0.5 - player.x;
                const awayY = arena.height * 0.5 - player.y;
                const awayLen = Math.hypot(awayX, awayY);
                const nx = awayLen > 1e-4 ? awayX / awayLen : 1;
                const ny = awayLen > 1e-4 ? awayY / awayLen : 0;
                sx = clamp(player.x + nx * (SUMMON_MIN_PLAYER_DIST_PX + 12), minX, maxX);
                sy = clamp(player.y + ny * (SUMMON_MIN_PLAYER_DIST_PX + 12), minY, maxY);
              }
            }
            cb.spawnEscortMinion(roster[m], sx, sy);
          }
          cb.pushShockwave('gong_pulse', boss.x, boss.y, 130, 0.42);
          finishBossMove(boss, rt, isPhase2);
        }
        return { moveVx, moveVy, playerDied: false };
      }

      case 'ink_verdict_ring': {
        const verdictR = isPhase2 ? VERDICT_RADIUS_P2 : VERDICT_RADIUS_P1;
        boss.telegraphRadius = verdictR;
        let playerDied = false;
        if (boss.aiTimer === 0) {
          cb.pushShockwave('boss_verdict_ring', boss.x, boss.y, verdictR, 0.48);
          // Tightened fair hitbox: standing cleanly outside the visual red ring is 100% safe
          if (distToPlayer <= verdictR + player.radius * 0.45) {
            playerDied = cb.damagePlayer(
              isPhase2 ? VERDICT_DAMAGE_P2 : VERDICT_DAMAGE_P1,
            );
          }
          if (isPhase2 && !playerDied) {
            // Phase 2 Verdict Ring also unleashes 6 radial vermilion danger bolts
            const baseRad = angleToPlayer + Math.PI / VERDICT_P2_RADIAL_COUNT;
            for (let k = 0; k < VERDICT_P2_RADIAL_COUNT; k++) {
              const a = baseRad + (k / VERDICT_P2_RADIAL_COUNT) * TWO_PI;
              const cx = Math.cos(a);
              const cy = Math.sin(a);
              cb.spawnEnemyBullet(
                boss.x + cx * (boss.radius + 8),
                boss.y + cy * (boss.radius + 8),
                cx * VERDICT_P2_RADIAL_SPEED,
                cy * VERDICT_P2_RADIAL_SPEED,
                7.5,
                VERDICT_P2_RADIAL_DMG,
                2.6,
              );
            }
          }
          finishBossMove(boss, rt, isPhase2);
          // Opens 0.90s 「收笔露绽」 counter-attack window carved out of the post-move cooldown
          rt.exposeTimer = PAPER_JUDGE_EXPOSE_DURATION_SEC;
        }
        // Rooted stationary during ink_verdict_ring windup so red ring never drifts into dodging players
        return { moveVx: 0, moveVy: 0, playerDied };
      }

      case 'ink_verdict_cross': {
        // Track player during first 55% of windup, then lock 4 orthogonal cross rays solid for fair 45° safe quadrants
        if (progress < PAPER_JUDGE_VERDICT_CROSS_TRACK_LOCK_PROGRESS) {
          rt.lockedAimAngle = angleToPlayer;
          boss.chargeDirX = dirToPlayerX;
          boss.chargeDirY = dirToPlayerY;
        }
        rebuildCrossAimLines(rt.aimLines, boss, rt.lockedAimAngle, progress);

        if (boss.aiTimer === 0) {
          fireVerdictCrossBullets(boss, rt.lockedAimAngle, cb);
          cb.pushShockwave('boss_verdict_cross', boss.x, boss.y, 185, 0.45);
          spawnPaperJudgeVerdictSeal(rt, player, arena);
          finishBossMove(boss, rt, isPhase2);
          rt.exposeTimer = PAPER_JUDGE_EXPOSE_DURATION_SEC;
        }
        // Rooted stationary during ink_verdict_cross windup
        return { moveVx: 0, moveVy: 0, playerDied: false };
      }

      default:
        // Safety fallback if attackKind was unset
        finishBossMove(boss, rt, isPhase2);
        return { moveVx, moveVy, playerDied: false };
    }
  }

  // 4. 「收笔露绽」 post-move stationary vulnerable recovery window (carved from existing cooldown; realDt preserves fair counterplay window & post-expose recovery gap at Lamp 7-10)
  if (rt.exposeTimer > 0) {
    rt.exposeTimer = tickDown(rt.exposeTimer, realDt);
    if (boss.aiTimer > 0) {
      boss.aiTimer = tickDown(boss.aiTimer, realDt);
    }
    return { moveVx: 0, moveVy: 0, playerDied: false };
  }

  // 5. Majestic stalking movement between attacks (smooth 58 -> 76 px/s far-chase above 230px so verdict ring pressures mid-range)
  let moveVx = 0;
  let moveVy = 0;
  if (distToPlayer > 230) {
    const farBlend = clamp((distToPlayer - 230) / 100, 0, 1);
    const chaseMult = 1 + (PAPER_JUDGE_FAR_CHASE_SPEED / PAPER_JUDGE_BASE_SPEED - 1) * farBlend;
    moveVx = dirToPlayerX * effSpeed * chaseMult;
    moveVy = dirToPlayerY * effSpeed * chaseMult;
  } else if (distToPlayer < 165) {
    moveVx = -dirToPlayerX * effSpeed * 0.55;
    moveVy = -dirToPlayerY * effSpeed * 0.55;
  } else {
    // Solemn lateral floating strafe at close-mid range (base 58 px/s preserved)
    const strafeSign = Math.sin((boss.bossAnimTime ?? 0) * 0.7) >= 0 ? 1 : -1;
    moveVx = -dirToPlayerY * effSpeed * 0.65 * strafeSign;
    moveVy = dirToPlayerX * effSpeed * 0.65 * strafeSign;
  }

  if (boss.aiTimer > 0) {
    boss.aiTimer = tickDown(boss.aiTimer, dt);
    if (boss.aiTimer > 0) {
      return { moveVx, moveVy, playerDied: false };
    }
  }
  startNextBossMove(
    boss,
    rt,
    angleToPlayer,
    dirToPlayerX,
    dirToPlayerY,
    isPhase2,
    isHighLampVariant,
  );

  return { moveVx, moveVy, playerDied: false };
}

function startNextBossMove(
  boss: EnemyEntity,
  rt: BossRuntimeState,
  angleToPlayer: number,
  dirX: number,
  dirY: number,
  isPhase2: boolean,
  isHighLampVariant: boolean = false,
): void {
  const order =
    isHighLampVariant && isPhase2 ? PATTERN_ORDER_P2_HIGH_LAMP : PATTERN_ORDER;
  const idx = (boss.bossPatternIdx ?? 0) % order.length;
  const move = order[idx];
  boss.bossPatternIdx = (idx + 1) % order.length;

  boss.aiState = 'telegraph';
  rt.exposeTimer = 0;
  rt.attackKind = move;
  rt.attackTelegraphProgress = 0;
  rt.aimLines.length = 0;

  let dur: number;
  switch (move) {
    case 'fan_barrage': {
      dur = isPhase2 ? FAN_TELEGRAPH_P2_SEC : FAN_TELEGRAPH_P1_SEC;
      boss.telegraphRadius = 0;
      boss.chargeDirX = dirX;
      boss.chargeDirY = dirY;
      rt.lockedAimAngle = angleToPlayer;
      const fanCount = isPhase2 ? FAN_COUNT_P2 : FAN_COUNT_P1;
      const spread = isPhase2 ? FAN_SPREAD_P2_RAD : FAN_SPREAD_P1_RAD;
      rebuildAimLines(rt.aimLines, boss, angleToPlayer, fanCount, spread, 0);
      break;
    }
    case 'summon_minions':
      dur = isPhase2 ? SUMMON_TELEGRAPH_P2_SEC : SUMMON_TELEGRAPH_P1_SEC;
      boss.telegraphRadius = SUMMON_SEAL_RADIUS;
      break;
    case 'ink_verdict_cross':
      dur = PAPER_JUDGE_VERDICT_CROSS_TELEGRAPH_SEC;
      boss.telegraphRadius = 0;
      boss.chargeDirX = dirX;
      boss.chargeDirY = dirY;
      rt.lockedAimAngle = angleToPlayer;
      rebuildCrossAimLines(rt.aimLines, boss, angleToPlayer, 0);
      break;
    default:
      dur = isPhase2 ? VERDICT_TELEGRAPH_P2_SEC : VERDICT_TELEGRAPH_P1_SEC;
      boss.telegraphRadius = isPhase2 ? VERDICT_RADIUS_P2 : VERDICT_RADIUS_P1;
      break;
  }
  boss.aiTimer = dur;
  rt.attackTelegraphTotal = dur;
}

function finishBossMove(
  boss: EnemyEntity,
  rt: BossRuntimeState,
  isPhase2: boolean,
): void {
  boss.aiState = 'chase';
  boss.aiTimer = PHASE1_IDLE_COOLDOWN_SEC * (isPhase2 ? PHASE2_COOLDOWN_MULT : 1.0);
  boss.telegraphRadius = 0;
  rt.attackKind = 'none';
  rt.attackTelegraphTotal = 0;
  rt.attackTelegraphProgress = 0;
  if (rt.secondWaveCount <= 0) {
    rt.aimLines.length = 0;
  }
}

function rebuildAimLines(
  out: MutableBossTelemetryLine[],
  boss: EnemyEntity,
  centerAngle: number,
  count: number,
  spreadRad: number,
  progress: number,
): void {
  const halfSpan = (count - 1) * 0.5;
  const startR = boss.radius + 10;
  const endR = startR + FAN_AIM_LINE_LEN;
  for (let i = 0; i < count; i++) {
    const a = centerAngle + (i - halfSpan) * spreadRad;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const x1 = boss.x + cos * startR;
    const y1 = boss.y + sin * startR;
    const x2 = boss.x + cos * endR;
    const y2 = boss.y + sin * endR;
    if (i < out.length) {
      const line = out[i];
      line.x1 = x1;
      line.y1 = y1;
      line.x2 = x2;
      line.y2 = y2;
      line.progress = progress;
    } else {
      out.push({ x1, y1, x2, y2, progress });
    }
  }
  out.length = count;
}

function fireFanBullets(
  boss: EnemyEntity,
  centerAngle: number,
  count: number,
  spreadRad: number,
  speed: number,
  damage: number,
  cb: BossStepCallbacks,
): void {
  const halfSpan = (count - 1) * 0.5;
  const spawnR = boss.radius + 10;
  for (let i = 0; i < count; i++) {
    const a = centerAngle + (i - halfSpan) * spreadRad;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    cb.spawnEnemyBullet(
      boss.x + cos * spawnR,
      boss.y + sin * spawnR,
      cos * speed,
      sin * speed,
      8,
      damage,
      2.8,
    );
  }
}

function rebuildCrossAimLines(
  out: MutableBossTelemetryLine[],
  boss: EnemyEntity,
  centerAngle: number,
  progress: number,
): void {
  const startR = boss.radius + 10;
  const endR = startR + PAPER_JUDGE_VERDICT_CROSS_AIM_LINE_LEN;
  for (let k = 0; k < 4; k++) {
    const a = centerAngle + k * (Math.PI * 0.5);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const x1 = boss.x + cos * startR;
    const y1 = boss.y + sin * startR;
    const x2 = boss.x + cos * endR;
    const y2 = boss.y + sin * endR;
    if (k < out.length) {
      const line = out[k];
      line.x1 = x1;
      line.y1 = y1;
      line.x2 = x2;
      line.y2 = y2;
      line.progress = progress;
    } else {
      out.push({ x1, y1, x2, y2, progress });
    }
  }
  out.length = 4;
}

function fireVerdictCrossBullets(
  boss: EnemyEntity,
  centerAngle: number,
  cb: BossStepCallbacks,
): void {
  const baseR = boss.radius + 10;
  for (let k = 0; k < 4; k++) {
    const a = centerAngle + k * (Math.PI * 0.5);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    for (let s = 0; s < PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS.length; s++) {
      const speed = PAPER_JUDGE_VERDICT_CROSS_BULLET_SPEEDS[s];
      const spawnR = baseR + s * 6;
      cb.spawnEnemyBullet(
        boss.x + cos * spawnR,
        boss.y + sin * spawnR,
        cos * speed,
        sin * speed,
        7.5,
        PAPER_JUDGE_VERDICT_CROSS_BULLET_DAMAGE,
        2.8,
      );
    }
  }
}

function spawnPaperJudgeVerdictSeal(
  rt: BossRuntimeState,
  player: Readonly<PlayerState>,
  arena: ArenaConfig,
): void {
  const pad = arena.wallInset + 48;
  const minX = Math.min(pad, arena.width * 0.5);
  const maxX = Math.max(minX, arena.width - pad);
  const minY = Math.min(pad, arena.height * 0.5);
  const maxY = Math.max(minY, arena.height - pad);
  const sx = clamp(player.x, minX, maxX);
  const sy = clamp(player.y, minY, maxY);

  rt.verdictSealX = sx;
  rt.verdictSealY = sy;
  rt.verdictSealRadius = PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS;
  rt.verdictSealTimer = PAPER_JUDGE_VERDICT_CROSS_SEAL_DELAY_SEC;
  rt.verdictSealResidualTimer = 0;
  rt.verdictSealActive = false;

  const slot = rt.verdictZoneSlot;
  slot.x = sx;
  slot.y = sy;
  slot.radius = PAPER_JUDGE_VERDICT_CROSS_SEAL_RADIUS;
  slot.progress = 0;
  slot.active = false;
  rt.verdictZones[0] = slot;
  rt.verdictZones.length = 1;
}

export interface MutableBossStateSnapshot {
  enemyId: number;
  bossId: BossId;
  nameZh: string;
  hp: number;
  maxHp: number;
  phase: number;
  maxPhases: number;
  phaseTransitionTimer: number;
  attackKind: BossAttackKind;
  attackTelegraphProgress: number;
  aimLines: readonly BossTelemetryLine[];
  pillars: readonly BossLanternPillar[] | undefined;
  zones: readonly BossTelemetryZone[] | undefined;
  inkSeaInset: number | undefined;
  inkSeaTargetInset: number | undefined;
  exposeTimer: number | undefined;
  exposeDuration: number | undefined;
  isHighLampVariant: boolean | undefined;
  pillarSpinDir: 1 | -1 | undefined;
  ringSafeMode: 'inner_safe' | 'outer_safe' | undefined;
  ringSafeBoundaryRadius: number | undefined;
  exposeDamageMult: number | undefined;
}

const EMPTY_BOSS_AIM_LINES: readonly BossTelemetryLine[] = [];

export function createEmptyBossSnapshotCache(): MutableBossStateSnapshot {
  return {
    enemyId: -1,
    bossId: PAPER_JUDGE_ID,
    nameZh: '',
    hp: 0,
    maxHp: 0,
    phase: 1,
    maxPhases: 1,
    phaseTransitionTimer: 0,
    attackKind: 'none',
    attackTelegraphProgress: 0,
    aimLines: EMPTY_BOSS_AIM_LINES,
    pillars: undefined,
    zones: undefined,
    inkSeaInset: undefined,
    inkSeaTargetInset: undefined,
    exposeTimer: undefined,
    exposeDuration: undefined,
    isHighLampVariant: undefined,
    pillarSpinDir: undefined,
    ringSafeMode: undefined,
    ringSafeBoundaryRadius: undefined,
    exposeDamageMult: undefined,
  };
}

export function buildBossSnapshotInto(
  boss: EnemyEntity,
  rt: BossRuntimeState,
  isHighLampVariant: boolean,
  out: MutableBossStateSnapshot,
): BossStateSnapshot {
  out.enemyId = boss.id;
  out.bossId = rt.bossId;
  out.nameZh = PAPER_JUDGE_NAME_ZH;
  out.hp = boss.hp;
  out.maxHp = boss.maxHp;
  out.phase = boss.bossPhase ?? 1;
  out.maxPhases = PAPER_JUDGE_MAX_PHASES;
  out.phaseTransitionTimer = rt.phaseTransitionTimer;
  out.attackKind = rt.attackKind;
  out.attackTelegraphProgress = rt.attackTelegraphProgress;
  out.aimLines = rt.aimLines;
  out.pillars = undefined;
  out.zones = isHighLampVariant ? rt.verdictZones : undefined;
  out.inkSeaInset = undefined;
  out.inkSeaTargetInset = undefined;
  out.exposeTimer = rt.exposeTimer;
  out.exposeDuration = PAPER_JUDGE_EXPOSE_DURATION_SEC;
  out.isHighLampVariant = isHighLampVariant ? true : undefined;
  out.pillarSpinDir = undefined;
  out.ringSafeMode = undefined;
  out.ringSafeBoundaryRadius = undefined;
  out.exposeDamageMult = isHighLampVariant
    ? PAPER_JUDGE_EXPOSE_DAMAGE_MULT
    : undefined;
  return out;
}

export function buildBossSnapshot(
  boss: EnemyEntity | null,
  rt: BossRuntimeState,
  isHighLampVariant: boolean = false,
): BossStateSnapshot | null {
  if (!boss || boss.hp <= 0 || rt.enemyId !== boss.id) {
    return null;
  }
  if (!isHighLampVariant) {
    return {
      enemyId: boss.id,
      bossId: rt.bossId,
      nameZh: PAPER_JUDGE_NAME_ZH,
      hp: boss.hp,
      maxHp: boss.maxHp,
      phase: boss.bossPhase ?? 1,
      maxPhases: PAPER_JUDGE_MAX_PHASES,
      phaseTransitionTimer: rt.phaseTransitionTimer,
      attackKind: rt.attackKind,
      attackTelegraphProgress: rt.attackTelegraphProgress,
      aimLines: rt.aimLines,
      exposeTimer: rt.exposeTimer,
      exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
    };
  }
  return {
    enemyId: boss.id,
    bossId: rt.bossId,
    nameZh: PAPER_JUDGE_NAME_ZH,
    hp: boss.hp,
    maxHp: boss.maxHp,
    phase: boss.bossPhase ?? 1,
    maxPhases: PAPER_JUDGE_MAX_PHASES,
    phaseTransitionTimer: rt.phaseTransitionTimer,
    attackKind: rt.attackKind,
    attackTelegraphProgress: rt.attackTelegraphProgress,
    aimLines: rt.aimLines,
    zones: rt.verdictZones,
    exposeTimer: rt.exposeTimer,
    exposeDuration: PAPER_JUDGE_EXPOSE_DURATION_SEC,
    isHighLampVariant: true,
    exposeDamageMult: PAPER_JUDGE_EXPOSE_DAMAGE_MULT,
  };
}
