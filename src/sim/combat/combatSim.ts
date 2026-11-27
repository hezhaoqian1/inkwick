import {
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  SECTS,
  WALKERS_BY_ID,
  WICKS_BY_ID,
} from '../../data';
import { CardEngine, createInitialDeck, evaluateHand } from '../cards';
import {
  FIXED_DT,
  MAX_NIGHTS,
  MAX_WICK_SLOTS,
  type Card,
  type CardCastContext,
  type CardEnginePort,
  type ElementType,
  type EnemyId,
  type GamePhase,
  type InputFrame,
  type ManualLevelMap,
  type PlayerStats,
  type ScoreBreakdown,
  type SimEvent,
  type Vec2,
  type WalkerId,
  type WeaponInstance,
  type WickState,
} from '../contracts';
import { SeededRng, SimEventBus } from '../core';
import type { ShopPlayerSnapshot } from '../shop/types';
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
  type CardStateSnapshot,
  type CombatSimOptions,
  type CombatSnapshot,
  type EnemyEntity,
  type InkDropEntity,
  type PlayerState,
  type ProjectileEntity,
  type SlashEffect,
  type SpellVisualEffect,
} from './types';

const TWO_PI = Math.PI * 2;
const TIMER_EPS = 1e-6;
const KNOCKBACK_DECAY = Math.exp(-12 * FIXED_DT);
const DROP_POP_FRICTION = Math.exp(-7 * FIXED_DT);
const MAX_ACTIVE_ENEMIES = 500;
const MIN_SPAWN_DIST_PX = 330;
const IDEAL_SPAWN_MIN_PX = 420;
const IDEAL_SPAWN_MAX_PX = 620;
const STARTING_HAND_SIZE = 4;
const RECENT_DASH_WINDOW_TICKS = 180; // 3.0s @ 60Hz
const BURN_TICK_INTERVAL_SEC = 0.25;
const SPELL_SCORE_DAMAGE_SCALE = 0.55;
const SPELL_CRIT_MULT = 1.75;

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

function fnvMixString(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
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

function createDefaultManualLevels(
  overrides?: Partial<ManualLevelMap>,
): ManualLevelMap {
  return {
    high_card: 1,
    pair: 1,
    two_pair: 1,
    three_of_a_kind: 1,
    straight: 1,
    flush: 1,
    full_house: 1,
    four_of_a_kind: 1,
    straight_flush: 1,
    five_of_a_kind: 1,
    ...overrides,
  };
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
  private castsThisNight = 0;
  private castsThisRun = 0;

  private nextEntityId = 1;
  private swingToggle: 1 | -1 = 1;
  private spawnTimer = 0.45;
  private recentThunderChains = 0;
  private readonly dashHistoryTicks: number[] = [];

  private readonly initialSeed: string | number;
  private readonly initialWalkerId: WalkerId;
  private readonly initialStatsOverrides?: Partial<PlayerStats>;
  private readonly initialWeapons?: readonly WeaponInstance[];
  private readonly initialWicks?: readonly WickState[];
  private readonly initialManualLevels?: Partial<ManualLevelMap>;
  private readonly initialNightDurationOverride?: number;
  private readonly externalCardEngine: boolean;

  private player: PlayerState;
  private cardEngine: CardEnginePort;
  private wicks: WickState[];
  private manualLevels: ManualLevelMap;
  private masterDeck: Card[] = [];
  private deckModifiedByShop = false;
  private ownedItemIds: string[] = [];
  private totalAddCardCount = 0;
  private totalIncinerateCount = 0;
  private totalApplySealCount = 0;
  private nextCardSeq = 1;
  private maxWeaponSlots: number;

  private readonly enemies: EnemyEntity[] = [];
  private readonly projectiles: ProjectileEntity[] = [];
  private readonly slashes: SlashEffect[] = [];
  private readonly spellEffects: SpellVisualEffect[] = [];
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
    this.initialWicks = options.startingWicks;
    this.initialManualLevels = options.startingManualLevels;
    this.initialNightDurationOverride = options.nightDurationSec;

    this.night = Math.max(1, options.night ?? 1);
    this.nightDurationSec =
      options.nightDurationSec ?? getNightDurationSec(this.night);
    this.nightTimeRemaining = this.nightDurationSec;

    this.wicks = this.createInitialWicks();
    this.manualLevels = createDefaultManualLevels(this.initialManualLevels);
    this.maxWeaponSlots = WALKERS_BY_ID[this.initialWalkerId]?.weaponSlots ?? 6;
    this.masterDeck = createInitialDeck();
    this.player = this.createInitialPlayer();

    if (options.cardEngine) {
      this.externalCardEngine = true;
      this.cardEngine = options.cardEngine;
    } else {
      this.externalCardEngine = false;
      this.cardEngine = this.createDefaultCardEngine();
    }

    this.initCardsForNight(false);
    this.emitNightStarted();
  }

  private createDefaultCardEngine(): CardEngine {
    const engine = new CardEngine({
      deck: this.masterDeck,
      rng: this.rng,
      walkerId: this.player.walkerId,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    engine.setEquippedWicks(this.wicks);
    return engine;
  }

  private createInitialWicks(): WickState[] {
    return this.initialWicks ? this.initialWicks.map((w) => ({ ...w })) : [];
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

  private initCardsForNight(reshuffleDeck: boolean): void {
    const handLimit = Math.max(1, Math.floor(this.player.stats.handLimit));

    if (this.cardEngine instanceof CardEngine) {
      this.cardEngine.setEquippedWicks(this.wicks);
      const startOptions =
        reshuffleDeck && this.deckModifiedByShop
          ? { deck: this.masterDeck, handLimit }
          : { handLimit };
      const startRes = this.cardEngine.startNight(
        this.night,
        this.player.walkerId,
        this.rng,
        startOptions,
      );
      this.deckModifiedByShop = false;
      if (startRes.drawn.length > 0) {
        const handSize = this.cardEngine.getHand().length;
        for (let i = 0; i < startRes.drawn.length; i++) {
          this.events.emit({
            type: 'card_drawn',
            tick: this.tick,
            card: startRes.drawn[i],
            handSize,
          });
        }
      }
    } else if (this.cardEngine.startNight) {
      const startRes = this.cardEngine.startNight(
        this.night,
        this.player.walkerId,
        this.rng,
      );
      if (startRes.drawn.length > 0) {
        const handSize = this.cardEngine.getHand().length;
        for (let i = 0; i < startRes.drawn.length; i++) {
          this.events.emit({
            type: 'card_drawn',
            tick: this.tick,
            card: startRes.drawn[i],
            handSize,
          });
        }
      }
    }

    const targetStartHand = Math.min(STARTING_HAND_SIZE, handLimit);
    const need = targetStartHand - this.cardEngine.getHand().length;
    if (need > 0) {
      const res = this.cardEngine.drawCards(need, handLimit, this.rng);
      this.emitCardDrawResults(res.drawn, res.burnedOut);
    }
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

  private emitCardDrawResults(
    drawn: readonly Card[],
    burnedOut: readonly Card[],
    eventDepth = 0,
  ): void {
    for (let i = 0; i < burnedOut.length; i++) {
      const burnEv: SimEvent = {
        type: 'card_burned_out',
        tick: this.tick,
        card: burnedOut[i],
      };
      this.events.emit(burnEv);
      this.forwardCombatEventToCards(burnEv, eventDepth);
    }
    const handSize = this.cardEngine.getHand().length;
    for (let i = 0; i < drawn.length; i++) {
      this.events.emit({
        type: 'card_drawn',
        tick: this.tick,
        card: drawn[i],
        handSize,
      });
    }
  }

  private forwardCombatEventToCards(event: SimEvent, depth = 0): void {
    if (!this.cardEngine.onCombatEvent || depth > 2) return;
    const handLimit = Math.max(1, Math.floor(this.player.stats.handLimit));
    const res = this.cardEngine.onCombatEvent(event, handLimit, this.rng);
    if (res.updatedWickStacks) {
      this.wicks = res.updatedWickStacks.map((w) => ({ ...w }));
    }
    this.emitCardDrawResults(res.drawn, res.burnedOut, depth + 1);
    for (let i = 0; i < res.wickTriggers.length; i++) {
      const wt = res.wickTriggers[i];
      this.events.emit({
        type: 'wick_triggered',
        tick: this.tick,
        wickId: wt.wickId,
        trigger: wt.trigger,
      });
    }
  }

  /** Advance simulation by exactly one deterministic 60Hz tick. */
  step(input: InputFrame): void {
    if (this.phase !== 'combat') {
      return;
    }

    const dt = FIXED_DT;
    this.tick += 1;

    this.pruneRecentDashes();
    this.updatePlayerTimers(dt);
    this.updateSpawning(dt);
    this.rebuildEnemyHash();

    // Resolve cast BEFORE auto-draw & movement so input.castIndices matches start-of-tick hand
    // and clutch casts free hand space right before auto-draw burnout.
    if (input.castIndices && input.castIndices.length > 0) {
      this.tryCastSpell(input.castIndices);
    }

    this.updateCardDeckTick(dt);
    this.updatePlayerMovement(input, dt);

    this.updateWeapons(dt);
    this.updateProjectiles(dt);
    if (this.phase !== 'combat') {
      return;
    }

    this.updateEnemyBurnDot(dt);
    this.processEnemyDeaths();
    this.updateEnemies(dt);

    // Player may have died from contact damage
    if (this.phase !== 'combat') {
      return;
    }

    this.updateSlashes(dt);
    this.updateSpellEffects(dt);
    this.updateDrops(dt);
    this.updateNightTimer(dt);
  }

  /**
   * Transition from shop/intermission into the next night.
   * Restores player HP, dash charges, centers player, reshuffles deck & draws 4 starting cards.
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
    this.castsThisNight = 0;
    this.lastInterestEarned = 0;
    this.spawnTimer = 0.45;
    this.recentThunderChains = 0;
    this.dashHistoryTicks.length = 0;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.slashes.length = 0;
    this.spellEffects.length = 0;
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

    this.initCardsForNight(true);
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
    this.castsThisNight = 0;
    this.castsThisRun = 0;
    this.nextEntityId = 1;
    this.swingToggle = 1;
    this.spawnTimer = 0.45;
    this.recentThunderChains = 0;
    this.dashHistoryTicks.length = 0;

    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.slashes.length = 0;
    this.spellEffects.length = 0;
    this.drops.length = 0;
    this.enemyHash.clear();
    this.events.clear();

    this.wicks = this.createInitialWicks();
    this.manualLevels = createDefaultManualLevels(this.initialManualLevels);
    this.maxWeaponSlots = WALKERS_BY_ID[this.initialWalkerId]?.weaponSlots ?? 6;
    this.masterDeck = createInitialDeck();
    this.deckModifiedByShop = false;
    this.ownedItemIds = [];
    this.totalAddCardCount = 0;
    this.totalIncinerateCount = 0;
    this.totalApplySealCount = 0;
    this.nextCardSeq = 1;
    this.player = this.createInitialPlayer();

    if (!this.externalCardEngine) {
      this.cardEngine = this.createDefaultCardEngine();
      this.initCardsForNight(false);
    } else {
      this.initCardsForNight(true);
    }

    this.emitNightStarted();
  }

  /** Directly spawn an enemy at (x, y) — useful for wave scripting and deterministic tests. */
  spawnEnemy(kind: EnemyId, x: number, y: number, elite = false): EnemyEntity {
    const def = getEnemyDef(kind);
    const hpScale = Math.pow(1.22, this.night - 1) * (elite ? 2.4 : 1);
    const speedScale =
      1 + Math.min(0.4, (this.night - 1) * 0.025) + (elite ? 0.08 : 0);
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
      slowFactor: 1.0,
      frozenTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      burnTickAccum: 0,
      contagiousBurn: false,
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

  /** Direct read/integration accessor to the underlying deterministic CardEnginePort. */
  getCardEngine(): CardEnginePort {
    return this.cardEngine;
  }

  /** Read-only snapshot of live card/hand/draw/cooldown state for HUD & UI overlays. */
  getCardState(): CardStateSnapshot {
    return {
      hand: this.cardEngine.getHand(),
      drawPileCount: this.cardEngine.getDrawPileCount(),
      discardPileCount: this.cardEngine.getDiscardPileCount(),
      castCooldownRemaining: this.cardEngine.getCastCooldownRemaining(),
      drawProgress: this.cardEngine.getDrawProgress(),
      handLimit: this.getEffectiveHandLimit(),
      castsThisNight: this.castsThisNight,
      castsThisRun: this.castsThisRun,
    };
  }

  /** Current surviving deck cards (reflecting shop edits & shattered glaze removals). */
  getDeck(): readonly Card[] {
    if (!this.deckModifiedByShop && this.cardEngine instanceof CardEngine) {
      const st = this.cardEngine.getState();
      return [...st.drawPile, ...st.hand, ...st.discardPile];
    }
    return this.masterDeck;
  }

  getWicks(): readonly WickState[] {
    return this.wicks;
  }

  getManualLevels(): Readonly<ManualLevelMap> {
    return this.manualLevels;
  }

  getBurnedThisNight(): number {
    return this.cardEngine instanceof CardEngine
      ? this.cardEngine.getState().burnedCountThisNight
      : 0;
  }

  getDashesRecently(): number {
    return this.dashHistoryTicks.length;
  }

  getRecentThunderChains(): number {
    return this.recentThunderChains;
  }

  getFrozenTargetCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].hp > 0 && this.enemies[i].frozenTimer > 0) {
        count += 1;
      }
    }
    return count;
  }

  getCastCooldownTotal(): number {
    return this.cardEngine instanceof CardEngine
      ? this.cardEngine.getPassiveRuleModifiers().effectiveCastCooldown
      : 1.0;
  }

  getEffectiveHandLimit(): number {
    const base = Math.max(1, Math.floor(this.player.stats.handLimit));
    const delta =
      this.cardEngine instanceof CardEngine
        ? this.cardEngine.getPassiveRuleModifiers().maxHandSizeDelta
        : 0;
    return Math.max(1, base + delta);
  }

  /** Build a pure immutable snapshot of player build state for the Night Market ShopEngine. */
  getShopPlayerSnapshot(): ShopPlayerSnapshot {
    return {
      walkerId: this.player.walkerId,
      inkDrops: this.inkDrops,
      stats: { ...this.player.stats },
      weapons: this.player.weapons.map((w) => ({ ...w })),
      maxWeaponSlots: this.maxWeaponSlots,
      wicks: this.wicks.map((w) => ({ ...w })),
      maxWickSlots: MAX_WICK_SLOTS,
      deck: this.getDeck().map((c) => ({ ...c })),
      manualLevels: { ...this.manualLevels },
      ownedItemIds: [...this.ownedItemIds],
      totalAddCardCount: this.totalAddCardCount,
      totalIncinerateCount: this.totalIncinerateCount,
      totalApplySealCount: this.totalApplySealCount,
      nextCardSeq: this.nextCardSeq,
    };
  }

  /** Apply Night Market purchases/merges/seals/wick reordering back into CombatSim before startNextNight(). */
  applyShopSnapshot(shopPlayer: ShopPlayerSnapshot): void {
    this.inkDrops = Math.max(0, Math.floor(shopPlayer.inkDrops));
    this.player.stats = { ...shopPlayer.stats };
    this.player.maxHp = Math.max(1, Math.round(shopPlayer.stats.maxHp));
    this.player.hp = clamp(this.player.hp, 1, this.player.maxHp);
    this.maxWeaponSlots = Math.max(1, Math.floor(shopPlayer.maxWeaponSlots));
    this.player.weapons = shopPlayer.weapons.map((w) => ({
      id: w.id,
      tier: w.tier,
      cooldownRemaining: 0,
    }));
    this.wicks = shopPlayer.wicks.slice(0, MAX_WICK_SLOTS).map((w) => ({ ...w }));
    this.manualLevels = { ...shopPlayer.manualLevels };
    this.masterDeck = shopPlayer.deck.map((c) => ({ ...c }));
    this.deckModifiedByShop = true;
    this.ownedItemIds = shopPlayer.ownedItemIds ? [...shopPlayer.ownedItemIds] : [];
    this.totalAddCardCount = shopPlayer.totalAddCardCount ?? this.totalAddCardCount;
    this.totalIncinerateCount = shopPlayer.totalIncinerateCount ?? this.totalIncinerateCount;
    this.totalApplySealCount = shopPlayer.totalApplySealCount ?? this.totalApplySealCount;
    this.nextCardSeq = shopPlayer.nextCardSeq ?? this.nextCardSeq;

    if (this.cardEngine instanceof CardEngine) {
      this.cardEngine.setEquippedWicks(this.wicks);
    }
  }

  /** Pure zero-side-effect cast preview for live bottom-hand UI. */
  previewCast(indices: readonly number[]): ScoreBreakdown | null {
    if (indices.length === 0) return null;
    const ctx = this.buildCardCastContext();
    if (this.cardEngine.preview) {
      return this.cardEngine.preview(indices, ctx);
    }

    // Fallback pure evaluation for custom CardEnginePort mocks without preview()
    const hand = this.cardEngine.getHand();
    const seen = new Set<number>();
    const selected: Card[] = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length || seen.has(idx)) {
        return null;
      }
      seen.add(idx);
      selected.push(hand[idx]);
    }
    if (selected.length === 0) return null;

    const evalRes = evaluateHand(selected);
    const stats = HAND_BASE_STATS[evalRes.handType];
    const level = Math.max(1, this.manualLevels[evalRes.handType] ?? 1);
    const baseChips = stats.baseChips + (level - 1) * stats.chipsPerLevel;
    const baseMult = stats.baseMult + (level - 1) * stats.multPerLevel;
    const rankSum = evalRes.scoringCards.reduce((sum, c) => sum + c.rank, 0);
    const finalChips = baseChips + rankSum;
    const finalMult = baseMult;

    return {
      handType: evalRes.handType,
      playedCardIds: selected.map((c) => c.id),
      scoringCardIds: evalRes.scoringCards.map((c) => c.id),
      baseChips,
      baseMult,
      finalChips,
      finalMult,
      finalScore: Math.round(finalChips * finalMult),
      primaryElement: evalRes.primaryElement,
      fusionType: evalRes.fusionType,
      steps: [],
      retriggerCount: 0,
      shatteredCardIds: [],
      returnedCardIds: [],
      bonusDrawCount: 0,
      inkDropDelta: 0,
    };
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
      spellEffects: this.spellEffects,
      drops: this.drops,
      cards: this.getCardState(),
      wicks: this.wicks,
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

    // Card engine state
    const hand = this.cardEngine.getHand();
    h = fnvMixInt32(h, this.castsThisRun);
    h = fnvMixInt32(h, hand.length);
    h = fnvMixInt32(h, this.cardEngine.getDrawPileCount());
    h = fnvMixInt32(h, this.cardEngine.getDiscardPileCount());
    h = fnvMixInt32(
      h,
      Math.round(this.cardEngine.getCastCooldownRemaining() * 100),
    );
    h = fnvMixInt32(h, Math.round(this.cardEngine.getDrawProgress() * 1000));
    for (let i = 0; i < hand.length; i++) {
      h = fnvMixString(h, hand[i].id);
    }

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

  private pruneRecentDashes(): void {
    const cutoff = this.tick - RECENT_DASH_WINDOW_TICKS;
    let write = 0;
    for (let i = 0; i < this.dashHistoryTicks.length; i++) {
      if (this.dashHistoryTicks[i] >= cutoff) {
        this.dashHistoryTicks[write++] = this.dashHistoryTicks[i];
      }
    }
    this.dashHistoryTicks.length = write;
  }

  private updateCardDeckTick(dt: number): void {
    const handLimit = Math.max(1, Math.floor(this.player.stats.handLimit));
    const res = this.cardEngine.tick(
      dt,
      this.player.stats.drawSpeed,
      handLimit,
      this.rng,
    );
    if (res.burnedOut) {
      const burnEv: SimEvent = {
        type: 'card_burned_out',
        tick: this.tick,
        card: res.burnedOut,
      };
      this.events.emit(burnEv);
      this.forwardCombatEventToCards(burnEv, 0);
    }
    if (res.drawn) {
      this.events.emit({
        type: 'card_drawn',
        tick: this.tick,
        card: res.drawn,
        handSize: this.cardEngine.getHand().length,
      });
    }
  }

  private buildCardCastContext(): CardCastContext {
    let frozenTargetCount = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].hp > 0 && this.enemies[i].frozenTimer > 0) {
        frozenTargetCount += 1;
      }
    }
    return {
      night: this.night,
      inkDrops: this.inkDrops,
      killsThisRun: this.killsThisRun,
      walkerId: this.player.walkerId,
      wicks: this.wicks,
      manualLevels: this.manualLevels,
      frozenTargetCount,
      dashesRecently: this.dashHistoryTicks.length,
      thunderChainsContext: this.recentThunderChains,
    };
  }

  private tryCastSpell(indices: readonly number[]): void {
    const ctx = this.buildCardCastContext();
    const breakdown = this.cardEngine.cast(indices, ctx, this.rng);
    if (!breakdown) return;

    this.castsThisNight += 1;
    this.castsThisRun += 1;

    this.events.emit({
      type: 'spell_cast',
      tick: this.tick,
      breakdown,
    });

    if (breakdown.inkDropDelta !== 0) {
      this.inkDrops = Math.max(0, this.inkDrops + breakdown.inkDropDelta);
    }

    // Single-owner draw contract: CombatSim performs bonus draws & emits events once
    if (breakdown.bonusDrawCount > 0) {
      const handLimit = Math.max(1, Math.floor(this.player.stats.handLimit));
      const drawnRes = this.cardEngine.drawCards(
        breakdown.bonusDrawCount,
        handLimit,
        this.rng,
      );
      this.emitCardDrawResults(drawnRes.drawn, drawnRes.burnedOut);
    }

    this.executeSpellLanding(breakdown);
  }

  private executeSpellLanding(breakdown: ScoreBreakdown): void {
    const p = this.player;
    const mods = breakdown.spellModifiers;
    const aoeMult = mods?.aoeRadiusMult ?? 1.0;
    const frozenMult = mods?.frozenTargetDamageMult ?? 1.0;
    const chainBonus = mods?.chainBonus ?? 0;
    const burnBonus = mods?.burnDurationBonus ?? 0;
    const critBonus = mods?.critChanceBonus ?? 0;
    const lifestealBonus = mods?.lifestealBonus ?? 0;
    const chipsPerChain = mods?.chipsPerChain ?? 0;

    const metaMult = breakdown.fusionType
      ? FUSION_META[breakdown.fusionType].spellMultiplier
      : ELEMENT_META[breakdown.primaryElement].spellMultiplier;
    const baseDamage =
      breakdown.finalScore *
      SPELL_SCORE_DAMAGE_SCALE *
      metaMult *
      p.stats.damagePct;

    const triggers = 1 + Math.max(0, breakdown.retriggerCount);
    let totalLifestealDamage = 0;
    let lifestealRate = 0;

    for (let trig = 0; trig < triggers; trig++) {
      const nearest = this.enemyHash.queryNearest(
        p.x,
        p.y,
        460,
        true,
        (e) => e.hp > 0,
      );
      const anchorX = nearest
        ? nearest.x
        : clamp(
            p.x + p.facingX * 125,
            this.arena.wallInset + 20,
            this.arena.width - this.arena.wallInset - 20,
          );
      const anchorY = nearest
        ? nearest.y
        : clamp(
            p.y + p.facingY * 125,
            this.arena.wallInset + 20,
            this.arena.height - this.arena.wallInset - 20,
          );

      const fusion = breakdown.fusionType;
      const element = breakdown.primaryElement;

      if (fusion === 'ember_frost') {
        // 蒸汽爆: huge steam-shatter AoE, ×1.5 on frozen targets, heavy knockback + slow + scald burn
        const radius = 230 * aoeMult;
        const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          const isFrozen = e.frozenTimer > 0;
          const mult = isFrozen ? 1.5 * frozenMult : 1.0;
          this.dealSpellDamage(e, baseDamage * mult, p.stats.critChance + critBonus, 'ember', anchorX, anchorY, 340);
          if (isFrozen) {
            e.frozenTimer = 0;
          }
          e.slowTimer = Math.max(e.slowTimer, 3.0);
          e.slowFactor = Math.min(e.slowFactor, 0.5);
          this.applyBurnToEnemy(e, 2.5 + burnBonus, Math.max(4, baseDamage * 0.24), false);
        }
        this.pushSpellVisual(breakdown, anchorX, anchorY, anchorX, anchorY, radius, [], 0.58);
      } else if (fusion === 'ember_thunder') {
        // 雷火劫: chain lightning + fiery mini-AoE burn blast on each chained hop
        const maxHops = 3 + chainBonus;
        const hopRadius = 110 * aoeMult;
        const chain = this.runThunderChain(
          maxHops,
          280,
          baseDamage * 0.9,
          p.stats.critChance + critBonus,
          chipsPerChain,
          breakdown.finalChips,
          'thunder',
          (struck, hopDmg) => {
            const blastHits = this.querySortedLiveEnemies(struck.x, struck.y, hopRadius);
            for (let b = 0; b < blastHits.length; b++) {
              const target = blastHits[b];
              if (target.id !== struck.id) {
                this.dealSpellDamage(
                  target,
                  hopDmg * 0.55,
                  p.stats.critChance + critBonus,
                  'ember',
                  struck.x,
                  struck.y,
                  180,
                );
              }
              this.applyBurnToEnemy(
                target,
                3.0 + burnBonus,
                Math.max(4, hopDmg * 0.25),
                false,
              );
            }
          },
        );
        this.pushSpellVisual(
          breakdown,
          p.x,
          p.y,
          chain.lastX,
          chain.lastY,
          hopRadius,
          chain.points,
          0.52,
        );
      } else if (fusion === 'ember_shadow') {
        // 冥烬: high-crit dark fire AoE + contagious burn + lifesteal
        const radius = 185 * aoeMult;
        const critChance = clamp(p.stats.critChance + 0.25 + critBonus, 0, 1);
        lifestealRate = Math.max(lifestealRate, 0.08 + lifestealBonus);
        const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          const dealt = this.dealSpellDamage(e, baseDamage, critChance, 'ember', anchorX, anchorY, 210);
          totalLifestealDamage += dealt;
          this.applyBurnToEnemy(e, 3.5 + burnBonus, Math.max(5, baseDamage * 0.3), true);
        }
        this.pushSpellVisual(breakdown, anchorX, anchorY, anchorX, anchorY, radius, [], 0.56);
      } else if (fusion === 'frost_thunder') {
        // 霜雷破: freezing chain lightning with shatter bonus on frozen targets
        const maxHops = 3 + chainBonus;
        const chain = this.runThunderChain(
          maxHops,
          280,
          baseDamage,
          p.stats.critChance + critBonus,
          chipsPerChain,
          breakdown.finalChips,
          'frost',
          (struck) => {
            struck.slowTimer = Math.max(struck.slowTimer, 3.5);
            struck.slowFactor = Math.min(struck.slowFactor, 0.45);
            struck.frozenTimer = Math.max(struck.frozenTimer, 1.8);
          },
          1.35 * frozenMult,
        );
        this.pushSpellVisual(
          breakdown,
          p.x,
          p.y,
          chain.lastX,
          chain.lastY,
          120 * aoeMult,
          chain.points,
          0.52,
        );
      } else if (fusion === 'frost_shadow') {
        // 寒影缚: high-crit frost nova + deep freeze + lifesteal
        const radius = 215 * aoeMult;
        const critChance = clamp(p.stats.critChance + 0.25 + critBonus, 0, 1);
        lifestealRate = Math.max(lifestealRate, 0.08 + lifestealBonus);
        const hits = this.querySortedLiveEnemies(p.x, p.y, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
          const dealt = this.dealSpellDamage(e, baseDamage * mult, critChance, 'shadow', p.x, p.y, 190);
          totalLifestealDamage += dealt;
          e.slowTimer = Math.max(e.slowTimer, 3.5);
          e.slowFactor = Math.min(e.slowFactor, 0.45);
          e.frozenTimer = Math.max(e.frozenTimer, 2.0);
        }
        this.pushSpellVisual(breakdown, p.x, p.y, anchorX, anchorY, radius, [], 0.58);
      } else if (fusion === 'thunder_shadow') {
        // 暗雷: high-crit lifesteal chain lightning
        const maxHops = 3 + chainBonus;
        const critChance = clamp(p.stats.critChance + 0.3 + critBonus, 0, 1);
        lifestealRate = Math.max(lifestealRate, 0.08 + lifestealBonus);
        const chain = this.runThunderChain(
          maxHops,
          300,
          baseDamage,
          critChance,
          chipsPerChain,
          breakdown.finalChips,
          'shadow',
        );
        totalLifestealDamage += chain.totalDamage;
        this.pushSpellVisual(
          breakdown,
          p.x,
          p.y,
          chain.lastX,
          chain.lastY,
          110,
          chain.points,
          0.5,
        );
      } else if (element === 'ember') {
        // 烬 · 焚纸燎原: fiery AoE burst + burn DoT
        const radius = 175 * aoeMult;
        const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          this.dealSpellDamage(e, baseDamage, p.stats.critChance + critBonus, 'ember', anchorX, anchorY, 220);
          this.applyBurnToEnemy(e, 3.0 + burnBonus, Math.max(4, baseDamage * 0.28), false);
        }
        this.pushSpellVisual(breakdown, anchorX, anchorY, anchorX, anchorY, radius, [], 0.54);
      } else if (element === 'frost') {
        // 霜 · 凝水成冰: wide frost wave, frozen bonus damage, slow + freeze
        const radius = 215 * aoeMult;
        const hits = this.querySortedLiveEnemies(p.x, p.y, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          const mult = e.frozenTimer > 0 ? frozenMult : 1.0;
          this.dealSpellDamage(e, baseDamage * mult, p.stats.critChance + critBonus, 'frost', p.x, p.y, 170);
          e.slowTimer = Math.max(e.slowTimer, 3.5);
          e.slowFactor = Math.min(e.slowFactor, 0.45);
          e.frozenTimer = Math.max(e.frozenTimer, 1.6);
        }
        this.pushSpellVisual(breakdown, p.x, p.y, anchorX, anchorY, radius, [], 0.58);
      } else if (element === 'thunder') {
        // 雷 · 天鼓惊雷: chain lightning hopping across distinct enemies
        const maxHops = 3 + chainBonus;
        const chain = this.runThunderChain(
          maxHops,
          280,
          baseDamage,
          p.stats.critChance + critBonus,
          chipsPerChain,
          breakdown.finalChips,
          'thunder',
        );
        this.pushSpellVisual(
          breakdown,
          p.x,
          p.y,
          chain.lastX,
          chain.lastY,
          100,
          chain.points,
          0.48,
        );
      } else {
        // 影 · 剪影噬魂: focused high-crit dark crescent burst + lifesteal
        const radius = 165 * aoeMult;
        const critChance = clamp(p.stats.critChance + 0.25 + critBonus, 0, 1);
        lifestealRate = Math.max(lifestealRate, 0.08 + lifestealBonus);
        const hits = this.querySortedLiveEnemies(anchorX, anchorY, radius);
        for (let i = 0; i < hits.length; i++) {
          const e = hits[i];
          const dealt = this.dealSpellDamage(e, baseDamage, critChance, 'shadow', anchorX, anchorY, 210);
          totalLifestealDamage += dealt;
        }
        this.pushSpellVisual(breakdown, anchorX, anchorY, anchorX, anchorY, radius, [], 0.52);
      }
    }

    if (totalLifestealDamage > 0 && lifestealRate > 0 && p.hp > 0 && p.hp < p.maxHp) {
      const maxHeal = p.maxHp * 0.15;
      const heal = Math.round(Math.min(maxHeal, totalLifestealDamage * lifestealRate));
      if (heal > 0) {
        p.hp = Math.min(p.maxHp, p.hp + heal);
      }
    }
  }

  private querySortedLiveEnemies(x: number, y: number, radius: number): EnemyEntity[] {
    const raw = this.enemyHash.queryCircle(x, y, radius, this.queryBuf, true);
    const live: EnemyEntity[] = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i].hp > 0) {
        live.push(raw[i]);
      }
    }
    if (live.length > 1) {
      live.sort((a, b) => a.id - b.id);
    }
    return live;
  }

  private dealSpellDamage(
    enemy: EnemyEntity,
    rawDamage: number,
    critChance: number,
    element: ElementType,
    fromX: number,
    fromY: number,
    knockback: number,
  ): number {
    if (enemy.hp <= 0) return 0;

    const crit = this.rng.chance(clamp(critChance, 0, 1));
    const amount = Math.max(
      1,
      Math.round(rawDamage * (crit ? SPELL_CRIT_MULT : 1)),
    );
    enemy.hp -= amount;
    enemy.hitFlashTimer = 0.11;

    if (knockback > 0) {
      const enemyDef = getEnemyDef(enemy.kind as EnemyId);
      const strength = knockback * (1 - enemyDef.knockbackResist);
      if (strength > 0) {
        const dx = enemy.x - fromX;
        const dy = enemy.y - fromY;
        const dist = Math.hypot(dx, dy);
        const nx = dist > 1e-4 ? dx / dist : this.player.facingX;
        const ny = dist > 1e-4 ? dy / dist : this.player.facingY;
        enemy.knockVx += nx * strength;
        enemy.knockVy += ny * strength;
      }
    }

    const dmgEvent: SimEvent = {
      type: 'damage_dealt',
      tick: this.tick,
      enemyId: enemy.id,
      x: enemy.x,
      y: enemy.y,
      amount,
      crit,
      element,
      isSpell: true,
    };
    this.events.emit(dmgEvent);
    this.forwardCombatEventToCards(dmgEvent);
    return amount;
  }

  private applyBurnToEnemy(
    enemy: EnemyEntity,
    durationSec: number,
    dps: number,
    contagious: boolean,
  ): void {
    enemy.burnTimer = Math.max(enemy.burnTimer, durationSec);
    enemy.burnDps = Math.max(enemy.burnDps, dps);
    if (contagious) {
      enemy.contagiousBurn = true;
    }
  }

  private runThunderChain(
    maxHops: number,
    hopRange: number,
    baseDamage: number,
    critChance: number,
    chipsPerChain: number,
    finalChips: number,
    element: ElementType,
    onEachHit?: (enemy: EnemyEntity, hopDmg: number) => void,
    frozenBonusMult = 1.0,
  ): { points: Vec2[]; totalDamage: number; lastX: number; lastY: number } {
    const p = this.player;
    const points: Vec2[] = [{ x: p.x, y: p.y }];
    const visited = new Set<number>();

    let curX = p.x;
    let curY = p.y;
    let totalDamage = 0;
    let hopsExecuted = 0;

    for (let hop = 0; hop < maxHops; hop++) {
      const searchR = hop === 0 ? Math.max(360, hopRange) : hopRange;
      const target = this.enemyHash.queryNearest(
        curX,
        curY,
        searchR,
        true,
        (e) => e.hp > 0 && !visited.has(e.id),
      );
      if (!target) break;

      visited.add(target.id);
      points.push({ x: target.x, y: target.y });

      const chainScale =
        chipsPerChain > 0
          ? 1 + (hop * chipsPerChain) / Math.max(1, finalChips)
          : 1;
      const frozenScale = target.frozenTimer > 0 ? frozenBonusMult : 1.0;
      const hopDmg = baseDamage * chainScale * frozenScale;

      totalDamage += this.dealSpellDamage(
        target,
        hopDmg,
        critChance,
        element,
        curX,
        curY,
        140,
      );
      if (onEachHit) {
        onEachHit(target, hopDmg);
      }

      curX = target.x;
      curY = target.y;
      hopsExecuted += 1;
    }

    // If no enemies were in range, project an atmospheric bolt ahead of facing direction
    if (points.length === 1) {
      const endX = clamp(
        p.x + p.facingX * 190,
        this.arena.wallInset + 20,
        this.arena.width - this.arena.wallInset - 20,
      );
      const endY = clamp(
        p.y + p.facingY * 190,
        this.arena.wallInset + 20,
        this.arena.height - this.arena.wallInset - 20,
      );
      points.push({ x: endX, y: endY });
      curX = endX;
      curY = endY;
    }

    this.recentThunderChains = hopsExecuted;
    return { points, totalDamage, lastX: curX, lastY: curY };
  }

  private pushSpellVisual(
    breakdown: ScoreBreakdown,
    x: number,
    y: number,
    targetX: number,
    targetY: number,
    radius: number,
    chainPoints: Vec2[],
    duration: number,
  ): void {
    this.spellEffects.push({
      id: this.nextEntityId++,
      element: breakdown.primaryElement,
      fusionType: breakdown.fusionType,
      handType: breakdown.handType,
      finalChips: breakdown.finalChips,
      finalMult: breakdown.finalMult,
      finalScore: breakdown.finalScore,
      x,
      y,
      targetX,
      targetY,
      radius,
      chainPoints,
      timer: duration,
      duration,
    });
  }

  private updateEnemyBurnDot(dt: number): void {
    const list = this.enemies;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.hp <= 0 || e.burnTimer <= 0) continue;

      e.burnTimer = tickDownTimer(e.burnTimer, dt);
      e.burnTickAccum += dt;

      if (e.burnTickAccum + TIMER_EPS >= BURN_TICK_INTERVAL_SEC || e.burnTimer === 0) {
        const elapsed = e.burnTickAccum;
        e.burnTickAccum = 0;
        if (e.burnDps > 0 && elapsed > 0) {
          const amount = Math.max(1, Math.round(e.burnDps * elapsed));
          e.hp -= amount;
          e.hitFlashTimer = Math.max(e.hitFlashTimer, 0.05);
          const ev: SimEvent = {
            type: 'damage_dealt',
            tick: this.tick,
            enemyId: e.id,
            x: e.x,
            y: e.y,
            amount,
            crit: false,
            element: 'ember',
            isSpell: true,
          };
          this.events.emit(ev);
          this.forwardCombatEventToCards(ev);
        }
        if (e.burnTimer === 0 && e.hp > 0) {
          e.burnDps = 0;
          e.contagiousBurn = false;
        }
      }
    }
  }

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

      this.dashHistoryTicks.push(this.tick);
      const dashEv: SimEvent = {
        type: 'player_dashed',
        tick: this.tick,
        x: p.x,
        y: p.y,
        dirX: p.dashDirX,
        dirY: p.dashDirY,
      };
      this.events.emit(dashEv);
      this.forwardCombatEventToCards(dashEv);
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

      const dmgEv: SimEvent = {
        type: 'damage_dealt',
        tick: this.tick,
        enemyId: e.id,
        x: e.x,
        y: e.y,
        amount,
        crit,
        element: def.element,
        isSpell: false,
      };
      this.events.emit(dmgEv);
      this.forwardCombatEventToCards(dmgEv);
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

          const dmgEv: SimEvent = {
            type: 'damage_dealt',
            tick: this.tick,
            enemyId: e.id,
            x: e.x,
            y: e.y,
            amount,
            crit,
            element: proj.element,
            isSpell: false,
          };
          this.events.emit(dmgEv);
          this.forwardCombatEventToCards(dmgEv);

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

      // Spread contagious burn (ember_shadow 冥烬) to nearby live enemies
      if (e.contagiousBurn && e.burnDps > 0) {
        const nearby = this.querySortedLiveEnemies(e.x, e.y, 130);
        const spreadCap = Math.min(3, nearby.length);
        for (let s = 0; s < spreadCap; s++) {
          this.applyBurnToEnemy(nearby[s], 2.5, e.burnDps * 0.75, false);
        }
      }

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

      const killEv: SimEvent = {
        type: 'enemy_killed',
        tick: this.tick,
        enemyId: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        elite: e.elite,
      };
      this.events.emit(killEv);
      this.forwardCombatEventToCards(killEv);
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
      if (e.slowTimer > 0) {
        e.slowTimer = tickDownTimer(e.slowTimer, dt);
        if (e.slowTimer === 0) {
          e.slowFactor = 1.0;
        }
      }
      if (e.frozenTimer > 0) e.frozenTimer = tickDownTimer(e.frozenTimer, dt);
      if (e.attackCooldown > 0) e.attackCooldown = tickDownTimer(e.attackCooldown, dt);

      // Chase vector toward player
      const toPx = p.x - e.x;
      const toPy = p.y - e.y;
      const distToPlayer = Math.hypot(toPx, toPy);

      let chaseVx = 0;
      let chaseVy = 0;
      if (e.frozenTimer <= 0 && distToPlayer > 1e-4) {
        const slowFactor = e.slowTimer > 0 ? e.slowFactor : 1.0;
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
            const angle = (e.id % 12) * (TWO_PI / 12);
            sepX += Math.cos(angle) * 0.5;
            sepY += Math.sin(angle) * 0.5;
          }
        }
      }

      const sepStrength = e.frozenTimer > 0 ? 45 : 135;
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

  private updateSpellEffects(dt: number): void {
    const list = this.spellEffects;
    let write = 0;
    for (let i = 0; i < list.length; i++) {
      const fx = list[i];
      fx.timer -= dt;
      if (fx.timer > 0) {
        list[write++] = fx;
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
