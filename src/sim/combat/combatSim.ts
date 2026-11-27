import {
  FIXED_DT,
  MAX_NIGHTS,
  type EnemyId,
  type GamePhase,
  type InputFrame,
  type PlayerStats,
  type WalkerId,
  type WeaponInstance,
} from '../contracts';
import { SeededRng, SimEventBus } from '../core';
import { SpatialHash } from './spatialHash';
import {
  computeMitigatedDamage,
  createBasePlayerStats,
  createStarterWeapons,
  DASH_DURATION_SEC,
  DASH_INVULN_SEC,
  DASH_MAX_CHARGES,
  DASH_RECHARGE_SEC,
  DASH_SPEED,
  DODGE_CAP,
  getEnemyDef,
  getNightDurationSec,
  getWeaponDef,
  HURT_FLASH_SEC,
  HURT_INVULN_SEC,
  INTEREST_DIVISOR,
  MAX_INTEREST_PER_NIGHT,
  PLAYER_RADIUS,
  SLASH_EFFECT_DURATION_SEC,
} from './stats';
import {
  DEFAULT_ARENA_CONFIG,
  type ArenaConfig,
  type CombatSimOptions,
  type CombatSnapshot,
  type EnemyEntity,
  type InkDropEntity,
  type PlayerState,
  type ProjectileEntity,
  type SlashEffect,
} from './types';

const TWO_PI = Math.PI * 2;
const TIMER_EPS = 1e-6;
const KNOCKBACK_DECAY = Math.exp(-12 * FIXED_DT);
const DROP_POP_FRICTION = Math.exp(-7 * FIXED_DT);
const MAX_ACTIVE_ENEMIES = 500;
const MIN_SPAWN_DIST_PX = 330;
const IDEAL_SPAWN_MIN_PX = 420;
const IDEAL_SPAWN_MAX_PX = 620;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function tickDownTimer(value: number, dt: number): number {
  const next = value - dt;
  return next <= TIMER_EPS ? 0 : next;
}

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= TWO_PI;
  while (a < -Math.PI) a += TWO_PI;
  return a;
}

function fnvMixInt32(hash: number, value: number): number {
  let h = hash;
  const v = value | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 24) & 0xff;
  h = Math.imul(h, 0x01000193);
  return h;
}

function phaseToCode(phase: GamePhase): number {
  switch (phase) {
    case 'combat':
      return 1;
    case 'shop':
      return 2;
    case 'victory':
      return 3;
    case 'defeat':
      return 4;
  }
}

export class CombatSim {
  readonly events: SimEventBus;
  readonly rng: SeededRng;
  readonly arena: ArenaConfig;

  private tick = 0;
  private phase: GamePhase = 'combat';
  private night: number;
  private nightDurationSec: number;
  private nightTimeRemaining: number;
  private inkDrops = 0;
  private lastInterestEarned = 0;
  private killsThisNight = 0;
  private killsThisRun = 0;

  private nextEntityId = 1;
  private swingToggle: 1 | -1 = 1;
  private spawnTimer = 0.45;

  private readonly initialSeed: string | number;
  private readonly initialWalkerId: WalkerId;
  private readonly initialStatsOverrides?: Partial<PlayerStats>;
  private readonly initialWeapons?: readonly WeaponInstance[];
  private readonly initialNightDurationOverride?: number;

  private player: PlayerState;
  private readonly enemies: EnemyEntity[] = [];
  private readonly projectiles: ProjectileEntity[] = [];
  private readonly slashes: SlashEffect[] = [];
  private readonly drops: InkDropEntity[] = [];

  private readonly enemyHash = new SpatialHash<EnemyEntity>(96);
  private readonly queryBuf: EnemyEntity[] = [];
  private readonly sepBuf: EnemyEntity[] = [];

  constructor(options: CombatSimOptions = {}, eventBus?: SimEventBus) {
    this.events = eventBus ?? new SimEventBus();
    this.initialSeed = options.seed ?? 'inkwick-m0';
    this.rng = new SeededRng(this.initialSeed);
    this.arena = {
      width: options.arena?.width ?? DEFAULT_ARENA_CONFIG.width,
      height: options.arena?.height ?? DEFAULT_ARENA_CONFIG.height,
      wallInset: options.arena?.wallInset ?? DEFAULT_ARENA_CONFIG.wallInset,
    };

    this.initialWalkerId = options.walkerId ?? 'lantern_bearer';
    this.initialStatsOverrides = options.startingStats;
    this.initialWeapons = options.startingWeapons;
    this.initialNightDurationOverride = options.nightDurationSec;

    this.night = Math.max(1, options.night ?? 1);
    this.nightDurationSec =
      options.nightDurationSec ?? getNightDurationSec(this.night);
    this.nightTimeRemaining = this.nightDurationSec;

    this.player = this.createInitialPlayer();
    this.emitNightStarted();
  }

  private createInitialPlayer(): PlayerState {
    const stats = createBasePlayerStats(this.initialStatsOverrides);
    const weapons: WeaponInstance[] = this.initialWeapons
      ? this.initialWeapons.map((w) => ({ ...w }))
      : createStarterWeapons();

    return {
      x: this.arena.width * 0.5,
      y: this.arena.height * 0.5,
      vx: 0,
      vy: 0,
      radius: PLAYER_RADIUS,
      facingX: 1,
      facingY: 0,
      hp: stats.maxHp,
      maxHp: stats.maxHp,
      dashCharges: DASH_MAX_CHARGES,
      maxDashCharges: DASH_MAX_CHARGES,
      dashRechargeTimer: 0,
      dashRechargeTime: DASH_RECHARGE_SEC,
      dashActiveTimer: 0,
      dashDirX: 1,
      dashDirY: 0,
      invulnTimer: 0,
      hurtTimer: 0,
      regenCarry: 0,
      walkerId: this.initialWalkerId,
      stats,
      weapons,
    };
  }

  private emitNightStarted(): void {
    const isBossNight = this.night === 7 || this.night === 14 || this.night === 20;
    this.events.emit({
      type: 'night_started',
      tick: this.tick,
      night: this.night,
      durationSec: this.nightDurationSec,
      isBossNight,
    });
  }

  /** Advance simulation by exactly one deterministic 60Hz tick. */
  step(input: InputFrame): void {
    if (this.phase !== 'combat') {
      return;
    }

    const dt = FIXED_DT;
    this.tick += 1;

    this.updatePlayerTimers(dt);
    this.updatePlayerMovement(input, dt);
    this.updateSpawning(dt);
    this.rebuildEnemyHash();
    this.updateWeapons(dt);
    this.updateProjectiles(dt);
    if (this.phase !== 'combat') {
      return;
    }
    this.processEnemyDeaths();
    this.updateEnemies(dt);

    // Player may have died from contact damage
    if (this.phase !== 'combat') {
      return;
    }

    this.updateSlashes(dt);
    this.updateDrops(dt);
    this.updateNightTimer(dt);
  }

  /**
   * Transition from shop/intermission into the next night.
   * Restores player HP, dash charges, centers player, and clears leftover arena entities.
   */
  startNextNight(): void {
    if (this.night >= MAX_NIGHTS) {
      return;
    }

    this.night += 1;
    this.phase = 'combat';
    this.nightDurationSec = getNightDurationSec(this.night);
    this.nightTimeRemaining = this.nightDurationSec;
    this.killsThisNight = 0;
    this.lastInterestEarned = 0;
    this.spawnTimer = 0.45;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.slashes.length = 0;
    this.drops.length = 0;
    this.enemyHash.clear();

    const p = this.player;
    p.x = this.arena.width * 0.5;
    p.y = this.arena.height * 0.5;
    p.vx = 0;
    p.vy = 0;
    p.maxHp = p.stats.maxHp;
    p.hp = p.maxHp;
    p.dashCharges = p.maxDashCharges;
    p.dashRechargeTimer = 0;
    p.dashActiveTimer = 0;
    p.invulnTimer = 0;
    p.hurtTimer = 0;
    p.regenCarry = 0;
    for (let i = 0; i < p.weapons.length; i++) {
      p.weapons[i].cooldownRemaining = 0;
    }

    this.emitNightStarted();
  }

  /** Reset the entire run to Night 1 with the original or provided seed. */
  reset(seed?: string | number): void {
    const nextRng = new SeededRng(seed ?? this.initialSeed);
    this.rng.setState(nextRng.getState());

    this.tick = 0;
    this.phase = 'combat';
    this.night = 1;
    this.nightDurationSec =
      this.initialNightDurationOverride ?? getNightDurationSec(1);
    this.nightTimeRemaining = this.nightDurationSec;
    this.inkDrops = 0;
    this.lastInterestEarned = 0;
    this.killsThisNight = 0;
    this.killsThisRun = 0;
    this.nextEntityId = 1;
    this.swingToggle = 1;
    this.spawnTimer = 0.45;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.slashes.length = 0;
    this.drops.length = 0;
    this.enemyHash.clear();
    this.events.clear();

    this.player = this.createInitialPlayer();
    this.emitNightStarted();
  }

  /** Directly spawn an enemy at (x, y) — useful for wave scripting and deterministic tests. */
  spawnEnemy(kind: EnemyId, x: number, y: number, elite = false): EnemyEntity {
    const def = getEnemyDef(kind);
    const hpScale = Math.pow(1.22, this.night - 1) * (elite ? 2.4 : 1);
    const speedScale = 1 + Math.min(0.4, (this.night - 1) * 0.025) + (elite ? 0.08 : 0);
    const maxHp = Math.max(1, Math.round(def.baseHp * hpScale));

    const radius = elite ? Math.round(def.radius * 1.25) : def.radius;
    const minX = this.arena.wallInset + radius;
    const maxX = this.arena.width - this.arena.wallInset - radius;
    const minY = this.arena.wallInset + radius;
    const maxY = this.arena.height - this.arena.wallInset - radius;

    const entity: EnemyEntity = {
      id: this.nextEntityId++,
      kind,
      x: clamp(x, minX, maxX),
      y: clamp(y, minY, maxY),
      vx: 0,
      vy: 0,
      knockVx: 0,
      knockVy: 0,
      radius,
      hp: maxHp,
      maxHp,
      speed: def.baseSpeed * speedScale,
      contactDamage: def.baseContactDamage,
      elite,
      affixes: [],
      hitFlashTimer: 0,
      slowTimer: 0,
      frozenTimer: 0,
      wobblePhase: this.rng.nextFloat(0, TWO_PI),
      inkMin: elite ? def.inkMin * 2 : def.inkMin,
      inkMax: elite ? def.inkMax * 3 : def.inkMax,
      attackCooldown: 0,
    };

    this.enemies.push(entity);
    return entity;
  }

  /** Spawn a projectile (foundation for M1 ranged weapons & enemy bullets). */
  spawnProjectile(
    params: Omit<ProjectileEntity, 'id' | 'hitIds'>,
  ): ProjectileEntity {
    const proj: ProjectileEntity = {
      ...params,
      id: this.nextEntityId++,
      hitIds: [],
    };
    this.projectiles.push(proj);
    return proj;
  }

  getSnapshot(): CombatSnapshot {
    return {
      tick: this.tick,
      elapsedSec: this.tick * FIXED_DT,
      phase: this.phase,
      night: this.night,
      nightDurationSec: this.nightDurationSec,
      nightTimeRemaining: this.nightTimeRemaining,
      inkDrops: this.inkDrops,
      lastInterestEarned: this.lastInterestEarned,
      killsThisNight: this.killsThisNight,
      killsThisRun: this.killsThisRun,
      arena: this.arena,
      player: this.player,
      enemies: this.enemies,
      projectiles: this.projectiles,
      slashes: this.slashes,
      drops: this.drops,
    };
  }

  /**
   * Deterministic 32-bit FNV-1a hash of core simulation state for replay verification.
   */
  getStateHash(): number {
    let h = 0x811c9dc5;

    h = fnvMixInt32(h, this.tick);
    h = fnvMixInt32(h, phaseToCode(this.phase));
    h = fnvMixInt32(h, this.night);
    h = fnvMixInt32(h, Math.round(this.nightTimeRemaining * 100));
    h = fnvMixInt32(h, this.rng.getState());

    const p = this.player;
    h = fnvMixInt32(h, Math.round(p.x * 100));
    h = fnvMixInt32(h, Math.round(p.y * 100));
    h = fnvMixInt32(h, Math.round(p.hp * 100));
    h = fnvMixInt32(h, p.dashCharges);
    h = fnvMixInt32(h, Math.round(p.dashRechargeTimer * 100));
    h = fnvMixInt32(h, Math.round(p.dashActiveTimer * 100));
    h = fnvMixInt32(h, this.inkDrops);
    h = fnvMixInt32(h, this.killsThisRun);

    h = fnvMixInt32(h, this.enemies.length);
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      h = fnvMixInt32(h, e.id);
      h = fnvMixInt32(h, Math.round(e.x * 100));
      h = fnvMixInt32(h, Math.round(e.y * 100));
      h = fnvMixInt32(h, Math.round(e.hp * 100));
    }

    h = fnvMixInt32(h, this.projectiles.length);
    for (let i = 0; i < this.projectiles.length; i++) {
      const proj = this.projectiles[i];
      h = fnvMixInt32(h, proj.id);
      h = fnvMixInt32(h, Math.round(proj.x * 100));
      h = fnvMixInt32(h, Math.round(proj.y * 100));
    }

    h = fnvMixInt32(h, this.drops.length);
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      h = fnvMixInt32(h, d.id);
      h = fnvMixInt32(h, Math.round(d.x * 100));
      h = fnvMixInt32(h, Math.round(d.y * 100));
      h = fnvMixInt32(h, d.value);
    }

    return h >>> 0;
  }

  // --- Internal Step Subsystems ---

  private updatePlayerTimers(dt: number): void {
    const p = this.player;
    if (p.invulnTimer > 0) {
      p.invulnTimer = tickDownTimer(p.invulnTimer, dt);
    }
    if (p.hurtTimer > 0) {
      p.hurtTimer = tickDownTimer(p.hurtTimer, dt);
    }

    if (p.dashCharges < p.maxDashCharges) {
      p.dashRechargeTimer += dt;
      while (
        p.dashRechargeTimer + TIMER_EPS >= p.dashRechargeTime &&
        p.dashCharges < p.maxDashCharges
      ) {
        p.dashRechargeTimer -= p.dashRechargeTime;
        if (p.dashRechargeTimer <= TIMER_EPS) {
          p.dashRechargeTimer = 0;
        }
        p.dashCharges += 1;
      }
      if (p.dashCharges >= p.maxDashCharges) {
        p.dashRechargeTimer = 0;
      }
    }

    if (p.stats.hpRegen > 0 && p.hp > 0 && p.hp < p.maxHp) {
      p.regenCarry += p.stats.hpRegen * dt;
      if (p.regenCarry >= 1) {
        const heal = Math.floor(p.regenCarry);
        p.regenCarry -= heal;
        p.hp = Math.min(p.maxHp, p.hp + heal);
      }
    }
  }

  private updatePlayerMovement(input: InputFrame, dt: number): void {
    const p = this.player;
    let mx = Number.isFinite(input.moveX) ? input.moveX : 0;
    let my = Number.isFinite(input.moveY) ? input.moveY : 0;

    const lenSq = mx * mx + my * my;
    let hasMoveInput = false;
    let normX = 0;
    let normY = 0;

    if (lenSq > 1e-6) {
      hasMoveInput = true;
      const len = Math.sqrt(lenSq);
      normX = mx / len;
      normY = my / len;
      if (len > 1) {
        mx = normX;
        my = normY;
      }
      p.facingX = normX;
      p.facingY = normY;
    } else {
      mx = 0;
      my = 0;
    }

    // Edge-triggered dash
    if (input.dash && p.dashActiveTimer <= 0 && p.dashCharges > 0) {
      p.dashCharges -= 1;
      p.dashActiveTimer = DASH_DURATION_SEC;
      p.invulnTimer = Math.max(p.invulnTimer, DASH_INVULN_SEC);

      const dirX = hasMoveInput ? normX : p.facingX;
      const dirY = hasMoveInput ? normY : p.facingY;
      const dLen = Math.hypot(dirX, dirY);
      p.dashDirX = dLen > 1e-6 ? dirX / dLen : 1;
      p.dashDirY = dLen > 1e-6 ? dirY / dLen : 0;
      p.facingX = p.dashDirX;
      p.facingY = p.dashDirY;

      this.events.emit({
        type: 'player_dashed',
        tick: this.tick,
        x: p.x,
        y: p.y,
        dirX: p.dashDirX,
        dirY: p.dashDirY,
      });
    }

    if (p.dashActiveTimer > 0) {
      p.dashActiveTimer = tickDownTimer(p.dashActiveTimer, dt);
      p.vx = p.dashDirX * DASH_SPEED;
      p.vy = p.dashDirY * DASH_SPEED;
    } else {
      p.vx = mx * p.stats.moveSpeed;
      p.vy = my * p.stats.moveSpeed;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    const minX = this.arena.wallInset + p.radius;
    const maxX = this.arena.width - this.arena.wallInset - p.radius;
    const minY = this.arena.wallInset + p.radius;
    const maxY = this.arena.height - this.arena.wallInset - p.radius;

    p.x = clamp(p.x, minX, maxX);
    p.y = clamp(p.y, minY, maxY);
  }

  private updateSpawning(dt: number): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;

    const progress =
      this.nightDurationSec > 0
        ? clamp(1 - this.nightTimeRemaining / this.nightDurationSec, 0, 1)
        : 1;

    // Night 1 steady ramp: gentle intro -> lively mid-wave -> brisk finale
    const nightRateBoost = 1 + (this.night - 1) * 0.1;
    const baseInterval = (1.18 - progress * 0.68) / nightRateBoost;
    this.spawnTimer = Math.max(0.18, baseInterval);

    const nightCap = Math.min(MAX_ACTIVE_ENEMIES, 100 + (this.night - 1) * 25);
    if (this.enemies.length >= nightCap) {
      return;
    }

    // Small organic packs as the night deepens
    let packSize = 1;
    if (progress > 0.25 && this.rng.chance(0.28 + progress * 0.35)) {
      packSize = 2;
    }
    if (progress > 0.68 && this.rng.chance(0.25 + (progress - 0.68) * 0.6)) {
      packSize = 3;
    }

    const slotsLeft = nightCap - this.enemies.length;
    const count = Math.min(packSize, slotsLeft);

    const anchor = this.pickSafeSpawnPoint();
    for (let i = 0; i < count; i++) {
      const jitterAngle = this.rng.nextFloat(0, TWO_PI);
      const jitterRadius = i === 0 ? 0 : this.rng.nextFloat(22, 54);
      const sx = anchor.x + Math.cos(jitterAngle) * jitterRadius;
      const sy = anchor.y + Math.sin(jitterAngle) * jitterRadius;
      this.spawnEnemy('ink_spirit', sx, sy, false);
    }
  }

  private pickSafeSpawnPoint(): { x: number; y: number } {
    const pad = this.arena.wallInset + 22;
    const minX = pad;
    const maxX = this.arena.width - pad;
    const minY = pad;
    const maxY = this.arena.height - pad;
    const px = this.player.x;
    const py = this.player.y;

    // Attempt 1: offscreen ring around player, clamped to courtyard
    for (let attempt = 0; attempt < 10; attempt++) {
      const useEdge = attempt >= 5;
      let x: number;
      let y: number;

      if (!useEdge) {
        const angle = this.rng.nextFloat(0, TWO_PI);
        const dist = this.rng.nextFloat(IDEAL_SPAWN_MIN_PX, IDEAL_SPAWN_MAX_PX);
        x = clamp(px + Math.cos(angle) * dist, minX, maxX);
        y = clamp(py + Math.sin(angle) * dist, minY, maxY);
      } else {
        const side = this.rng.nextInt(0, 3);
        if (side === 0) {
          x = this.rng.nextFloat(minX, maxX);
          y = minY;
        } else if (side === 1) {
          x = maxX;
          y = this.rng.nextFloat(minY, maxY);
        } else if (side === 2) {
          x = this.rng.nextFloat(minX, maxX);
          y = maxY;
        } else {
          x = minX;
          y = this.rng.nextFloat(minY, maxY);
        }
      }

      const dx = x - px;
      const dy = y - py;
      if (dx * dx + dy * dy >= MIN_SPAWN_DIST_PX * MIN_SPAWN_DIST_PX) {
        return { x, y };
      }
    }

    // Guaranteed fallback: opposite quadrant corner
    return {
      x: px < this.arena.width * 0.5 ? maxX : minX,
      y: py < this.arena.height * 0.5 ? maxY : minY,
    };
  }

  private rebuildEnemyHash(): void {
    this.enemyHash.clear();
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      this.enemyHash.insert(list[i]);
    }
  }

  private updateWeapons(dt: number): void {
    const p = this.player;
    const weapons = p.weapons;

    for (let i = 0; i < weapons.length; i++) {
      const weapon = weapons[i];
      if (weapon.cooldownRemaining > 0) {
        weapon.cooldownRemaining = tickDownTimer(weapon.cooldownRemaining, dt);
      }
      if (weapon.cooldownRemaining > 0) continue;

      const def = getWeaponDef(weapon.id);
      const effectiveRange = def.rangePx * Math.max(0.25, p.stats.range);

      const target = this.enemyHash.queryNearest(
        p.x,
        p.y,
        effectiveRange,
        true,
        (e) => e.hp > 0,
      );
      if (!target) continue;

      if (def.kind === 'melee_arc') {
        this.fireMeleeArc(weapon, target, effectiveRange);
      }

      weapon.cooldownRemaining =
        def.cooldownSec / Math.max(0.2, p.stats.attackSpeed);
    }
  }

  private fireMeleeArc(
    weapon: WeaponInstance,
    target: EnemyEntity,
    effectiveRange: number,
  ): void {
    const p = this.player;
    const def = getWeaponDef(weapon.id);
    const aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
    const arcRad = (def.arcDeg * Math.PI) / 180;
    const halfArc = arcRad * 0.5;

    this.events.emit({
      type: 'weapon_fired',
      tick: this.tick,
      weaponId: weapon.id,
      x: p.x,
      y: p.y,
      targetX: target.x,
      targetY: target.y,
    });

    const candidates = this.enemyHash.queryCircle(
      p.x,
      p.y,
      effectiveRange,
      this.queryBuf,
      true,
    );

    // Sort by deterministic entity id so crit RNG rolls never depend on hash layout
    if (candidates.length > 1) {
      candidates.sort((a, b) => a.id - b.id);
    }

    const tierScale = def.tierDamageScale[weapon.tier];
    let hadCrit = false;

    for (let i = 0; i < candidates.length; i++) {
      const e = candidates[i];
      if (e.hp <= 0) continue;

      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const dist = Math.hypot(dx, dy);

      // Check arc inclusion (always hit enemies pressed directly against player)
      const closeEnoughForAutoHit = dist <= p.radius + e.radius + 8;
      if (!closeEnoughForAutoHit) {
        const angleToEnemy = Math.atan2(dy, dx);
        const anglePad = Math.asin(Math.min(1, e.radius / Math.max(1, dist)));
        const delta = Math.abs(normalizeAngle(angleToEnemy - aimAngle));
        if (delta > halfArc + anglePad) {
          continue;
        }
      }

      const crit = this.rng.chance(p.stats.critChance);
      if (crit) hadCrit = true;

      const rawDmg =
        def.baseDamage *
        tierScale *
        p.stats.damagePct *
        (crit ? def.critMult : 1);
      const amount = Math.max(1, Math.round(rawDmg));

      e.hp -= amount;
      e.hitFlashTimer = 0.11;

      const enemyDef = getEnemyDef(e.kind as EnemyId);
      const knockStrength = def.knockback * (1 - enemyDef.knockbackResist);
      if (knockStrength > 0) {
        const nx = dist > 1e-4 ? dx / dist : Math.cos(aimAngle);
        const ny = dist > 1e-4 ? dy / dist : Math.sin(aimAngle);
        e.knockVx += nx * knockStrength;
        e.knockVy += ny * knockStrength;
      }

      this.events.emit({
        type: 'damage_dealt',
        tick: this.tick,
        enemyId: e.id,
        x: e.x,
        y: e.y,
        amount,
        crit,
        element: def.element,
      });
    }

    this.slashes.push({
      id: this.nextEntityId++,
      weaponId: weapon.id,
      x: p.x,
      y: p.y,
      angle: aimAngle,
      arcRad,
      radius: effectiveRange,
      timer: SLASH_EFFECT_DURATION_SEC,
      duration: SLASH_EFFECT_DURATION_SEC,
      swingDir: this.swingToggle,
      element: def.element,
      hadCrit,
    });
    this.swingToggle = this.swingToggle === 1 ? -1 : 1;
  }

  private updateProjectiles(dt: number): void {
    const list = this.projectiles;
    if (list.length === 0) return;

    const minX = this.arena.wallInset;
    const maxX = this.arena.width - this.arena.wallInset;
    const minY = this.arena.wallInset;
    const maxY = this.arena.height - this.arena.wallInset;
    const p = this.player;

    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const proj = list[i];
      proj.lifetime -= dt;
      if (proj.lifetime <= 0) continue;

      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;

      let expired = false;
      if (proj.x < minX || proj.x > maxX) {
        if (proj.bouncesLeft > 0) {
          proj.vx = -proj.vx;
          proj.x = clamp(proj.x, minX, maxX);
          proj.bouncesLeft -= 1;
        } else {
          expired = true;
        }
      }
      if (!expired && (proj.y < minY || proj.y > maxY)) {
        if (proj.bouncesLeft > 0) {
          proj.vy = -proj.vy;
          proj.y = clamp(proj.y, minY, maxY);
          proj.bouncesLeft -= 1;
        } else {
          expired = true;
        }
      }

      if (!expired && proj.owner === 'player') {
        const hits = this.enemyHash.queryCircle(
          proj.x,
          proj.y,
          proj.radius,
          this.queryBuf,
          true,
        );
        if (hits.length > 1) {
          hits.sort((a, b) => a.id - b.id);
        }
        for (let j = 0; j < hits.length; j++) {
          const e = hits[j];
          if (e.hp <= 0 || proj.hitIds.includes(e.id)) continue;

          proj.hitIds.push(e.id);
          const crit = this.rng.chance(proj.critChance);
          const amount = Math.max(
            1,
            Math.round(proj.damage * (crit ? proj.critMult : 1)),
          );
          e.hp -= amount;
          e.hitFlashTimer = 0.11;

          const enemyDef = getEnemyDef(e.kind as EnemyId);
          const knockStrength = proj.knockback * (1 - enemyDef.knockbackResist);
          const speed = Math.hypot(proj.vx, proj.vy);
          if (knockStrength > 0 && speed > 1e-4) {
            e.knockVx += (proj.vx / speed) * knockStrength;
            e.knockVy += (proj.vy / speed) * knockStrength;
          }

          this.events.emit({
            type: 'damage_dealt',
            tick: this.tick,
            enemyId: e.id,
            x: e.x,
            y: e.y,
            amount,
            crit,
            element: proj.element,
          });

          if (proj.pierceLeft > 0) {
            proj.pierceLeft -= 1;
          } else {
            expired = true;
            break;
          }
        }
      } else if (!expired && proj.owner === 'enemy') {
        const dx = proj.x - p.x;
        const dy = proj.y - p.y;
        const hitR = proj.radius + p.radius - 2;
        if (
          this.phase === 'combat' &&
          p.invulnTimer <= 0 &&
          dx * dx + dy * dy <= hitR * hitR
        ) {
          this.applyDamageToPlayer(proj.damage);
          expired = true;
        }
      }

      if (!expired) {
        list[write++] = proj;
      }
    }
    list.length = write;
  }

  private processEnemyDeaths(): void {
    const list = this.enemies;
    let write = 0;

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp > 0) {
        list[write++] = e;
        continue;
      }

      this.killsThisNight += 1;
      this.killsThisRun += 1;

      const dropCount = this.rng.nextInt(e.inkMin, e.inkMax);
      for (let d = 0; d < dropCount; d++) {
        const angle = this.rng.nextFloat(0, TWO_PI);
        const popSpeed = this.rng.nextFloat(45, 115);
        this.drops.push({
          id: this.nextEntityId++,
          x: e.x,
          y: e.y,
          vx: Math.cos(angle) * popSpeed,
          vy: Math.sin(angle) * popSpeed,
          value: 1,
          magnetized: false,
          age: 0,
        });
      }

      this.events.emit({
        type: 'enemy_killed',
        tick: this.tick,
        enemyId: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        elite: e.elite,
      });
    }

    list.length = write;
  }

  private updateEnemies(dt: number): void {
    const list = this.enemies;
    const p = this.player;
    const minWall = this.arena.wallInset;
    const maxWallX = this.arena.width - this.arena.wallInset;
    const maxWallY = this.arena.height - this.arena.wallInset;

    for (let i = 0; i < list.length; i++) {
      const e = list[i];

      if (e.hitFlashTimer > 0) e.hitFlashTimer = tickDownTimer(e.hitFlashTimer, dt);
      if (e.slowTimer > 0) e.slowTimer = tickDownTimer(e.slowTimer, dt);
      if (e.frozenTimer > 0) e.frozenTimer = tickDownTimer(e.frozenTimer, dt);
      if (e.attackCooldown > 0) e.attackCooldown = tickDownTimer(e.attackCooldown, dt);

      // Chase vector toward player
      const toPx = p.x - e.x;
      const toPy = p.y - e.y;
      const distToPlayer = Math.hypot(toPx, toPy);

      let chaseVx = 0;
      let chaseVy = 0;
      if (e.frozenTimer <= 0 && distToPlayer > 1e-4) {
        const slowFactor = e.slowTimer > 0 ? 0.55 : 1.0;
        const spd = e.speed * slowFactor;
        chaseVx = (toPx / distToPlayer) * spd;
        chaseVy = (toPy / distToPlayer) * spd;
      }

      // Soft separation using spatial hash (includeItemRadius=true for mixed enemy sizes)
      let sepX = 0;
      let sepY = 0;
      const neighbors = this.enemyHash.queryCircle(
        e.x,
        e.y,
        e.radius + 4,
        this.sepBuf,
        true,
      );
      for (let j = 0; j < neighbors.length; j++) {
        const other = neighbors[j];
        if (other.id === e.id || other.hp <= 0) continue;
        const dx = e.x - other.x;
        const dy = e.y - other.y;
        const dSq = dx * dx + dy * dy;
        const minDist = e.radius + other.radius + 4;
        if (dSq < minDist * minDist) {
          if (dSq > 1e-4) {
            const d = Math.sqrt(dSq);
            const push = (minDist - d) / minDist;
            sepX += (dx / d) * push;
            sepY += (dy / d) * push;
          } else {
            // Deterministic tie-break separation if centers overlap
            const angle = (e.id % 12) * (TWO_PI / 12);
            sepX += Math.cos(angle) * 0.5;
            sepY += Math.sin(angle) * 0.5;
          }
        }
      }

      const sepStrength = 135;
      e.vx = chaseVx + sepX * sepStrength + e.knockVx;
      e.vy = chaseVy + sepY * sepStrength + e.knockVy;

      e.knockVx *= KNOCKBACK_DECAY;
      e.knockVy *= KNOCKBACK_DECAY;
      if (Math.abs(e.knockVx) < 1) e.knockVx = 0;
      if (Math.abs(e.knockVy) < 1) e.knockVy = 0;

      e.x = clamp(e.x + e.vx * dt, minWall + e.radius, maxWallX - e.radius);
      e.y = clamp(e.y + e.vy * dt, minWall + e.radius, maxWallY - e.radius);

      // Contact damage check
      const cdx = p.x - e.x;
      const cdy = p.y - e.y;
      const contactR = p.radius + e.radius - 2;
      if (
        e.attackCooldown <= 0 &&
        p.invulnTimer <= 0 &&
        cdx * cdx + cdy * cdy <= contactR * contactR
      ) {
        e.attackCooldown = 0.4;
        const died = this.applyDamageToPlayer(e.contactDamage);
        // Gentle recoil push so the spirit doesn't camp inside player hitbox
        const cdist = Math.hypot(cdx, cdy);
        if (cdist > 1e-4) {
          e.knockVx -= (cdx / cdist) * 140;
          e.knockVy -= (cdy / cdist) * 140;
        }
        if (died) {
          return;
        }
      }
    }
  }

  /** Returns true if player died from this hit. */
  private applyDamageToPlayer(rawDamage: number): boolean {
    const p = this.player;
    if (p.invulnTimer > 0 || this.phase !== 'combat') {
      return false;
    }

    const dodgeChance = clamp(p.stats.dodge, 0, DODGE_CAP);
    if (dodgeChance > 0 && this.rng.chance(dodgeChance)) {
      p.invulnTimer = 0.2;
      this.events.emit({
        type: 'player_damaged',
        tick: this.tick,
        amount: 0,
        dodged: true,
        hpAfter: p.hp,
      });
      return false;
    }

    const amount = computeMitigatedDamage(rawDamage, p.stats.armor);
    p.hp = Math.max(0, p.hp - amount);
    p.invulnTimer = HURT_INVULN_SEC;
    p.hurtTimer = HURT_FLASH_SEC;

    this.events.emit({
      type: 'player_damaged',
      tick: this.tick,
      amount,
      dodged: false,
      hpAfter: p.hp,
    });

    if (p.hp <= 0) {
      this.phase = 'defeat';
      this.events.emit({
        type: 'player_died',
        tick: this.tick,
        night: this.night,
      });
      return true;
    }

    return false;
  }

  private updateSlashes(dt: number): void {
    const list = this.slashes;
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      s.timer -= dt;
      if (s.timer > 0) {
        list[write++] = s;
      }
    }
    list.length = write;
  }

  private updateDrops(dt: number): void {
    const list = this.drops;
    if (list.length === 0) return;

    const p = this.player;
    const pickupRangeSq = p.stats.pickupRange * p.stats.pickupRange;
    const collectR = p.radius + 12;
    const collectRSq = collectR * collectR;
    const minX = this.arena.wallInset + 8;
    const maxX = this.arena.width - this.arena.wallInset - 8;
    const minY = this.arena.wallInset + 8;
    const maxY = this.arena.height - this.arena.wallInset - 8;

    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      d.age += dt;

      const dx = p.x - d.x;
      const dy = p.y - d.y;
      const distSq = dx * dx + dy * dy;

      if (!d.magnetized && distSq <= pickupRangeSq) {
        d.magnetized = true;
      }

      if (d.magnetized && distSq > 1e-4) {
        const dist = Math.sqrt(distSq);
        const pullSpeed = Math.min(540, 260 + d.age * 220);
        const targetVx = (dx / dist) * pullSpeed;
        const targetVy = (dy / dist) * pullSpeed;
        const blend = Math.min(1, dt * 14);
        d.vx += (targetVx - d.vx) * blend;
        d.vy += (targetVy - d.vy) * blend;
      } else {
        d.vx *= DROP_POP_FRICTION;
        d.vy *= DROP_POP_FRICTION;
      }

      d.x = clamp(d.x + d.vx * dt, minX, maxX);
      d.y = clamp(d.y + d.vy * dt, minY, maxY);

      const ndx = p.x - d.x;
      const ndy = p.y - d.y;
      if (ndx * ndx + ndy * ndy <= collectRSq) {
        this.inkDrops += d.value;
        this.events.emit({
          type: 'ink_collected',
          tick: this.tick,
          amount: d.value,
          totalInk: this.inkDrops,
        });
        continue;
      }

      list[write++] = d;
    }
    list.length = write;
  }

  private updateNightTimer(dt: number): void {
    this.nightTimeRemaining = tickDownTimer(this.nightTimeRemaining, dt);
    if (this.nightTimeRemaining > 0) {
      return;
    }

    const interestEarned = Math.min(
      MAX_INTEREST_PER_NIGHT,
      Math.floor(this.inkDrops / INTEREST_DIVISOR),
    );
    this.inkDrops += interestEarned;
    this.lastInterestEarned = interestEarned;
    this.phase = this.night >= MAX_NIGHTS ? 'victory' : 'shop';

    this.events.emit({
      type: 'night_cleared',
      tick: this.tick,
      night: this.night,
      interestEarned,
    });
  }
}
