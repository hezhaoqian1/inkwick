import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ArenaMapId,
  type Card,
  type ElementType,
  type HandType,
  type InputFrame,
  type ManualLevelMap,
  type PlayerStats,
  type SectType,
  type WalkerId,
  type WaxSealType,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../contracts';
import type { StatModifierSet } from '../../data/walkers';
import type { ShopPlayerSnapshot } from '../shop';

const VALID_WALKER_IDS: ReadonlySet<string> = new Set<WalkerId>([
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
  'formation_master',
]);

const VALID_ARENA_MAP_IDS: ReadonlySet<string> = new Set<ArenaMapId>([
  'courtyard',
  'winding_pavilion',
  'bamboo_grove',
]);

const VALID_ELEMENTS: ReadonlySet<string> = new Set<ElementType>(ELEMENTS);

const VALID_SECTS: ReadonlySet<string> = new Set<SectType>([
  'ember',
  'frost',
  'thunder',
  'shadow',
  'misc',
]);

const VALID_WAX_SEALS: ReadonlySet<string> = new Set<WaxSealType>([
  'none',
  'gold_wax',
  'cinnabar',
  'glaze',
  'ink_seal',
]);

const VALID_WEAPON_IDS: ReadonlySet<string> = new Set<WeaponId>([
  'brush_edge',
  'talisman_dart',
  'lantern_flame',
  'ink_bolt',
  'bronze_bell',
  'paper_umbrella',
  'abacus_bead',
  'incense_burner',
]);

const VALID_HAND_TYPES: ReadonlySet<string> = new Set<HandType>(HAND_TYPES_ASCENDING);

const PLAYER_STAT_KEYS: readonly (keyof PlayerStats)[] = [
  'maxHp',
  'hpRegen',
  'armor',
  'dodge',
  'moveSpeed',
  'damagePct',
  'attackSpeed',
  'range',
  'critChance',
  'luck',
  'pickupRange',
  'drawSpeed',
  'handLimit',
];

const VALID_PLAYER_STAT_KEYS: ReadonlySet<string> = new Set<string>(PLAYER_STAT_KEYS);

const STAT_MODIFIER_KEYS: readonly (keyof StatModifierSet)[] = [
  'maxHp',
  'maxHpPct',
  'hpRegen',
  'armor',
  'dodge',
  'moveSpeed',
  'moveSpeedPct',
  'damagePct',
  'attackSpeed',
  'range',
  'critChance',
  'luck',
  'pickupRange',
  'pickupRangePct',
  'drawSpeed',
  'handLimit',
];

const VALID_STAT_MODIFIER_KEYS: ReadonlySet<string> = new Set<string>(STAT_MODIFIER_KEYS);

export interface ReplayInputEntry {
  tick: number;
  moveX: number;
  moveY: number;
  dash?: boolean;
  castIndices?: readonly number[];
}

export interface CombatRunModifiers {
  /** Extra flat elite spawn probability (Lamp Tier 2 +0.10, Daily 百鬼夜行 +0.25). Default 0. */
  eliteSpawnRateDelta?: number;
  /** Minimum dual-affix probability on elites (Lamp Tier 7 = 0.35). Default 0. */
  dualAffixEliteRate?: number;
  /** Non-boss enemy move speed multiplier (Lamp Tier 5 ×1.10, Daily 并蒂良宵 ×1.10). Default 1. */
  enemyMoveSpeedMult?: number;
  /** Enemy projectile speed multiplier (Lamp Tier 5 ×1.12). Default 1. */
  enemyProjectileSpeedMult?: number;
  /** Per-night exponential enemy HP growth base (default 1.38; Lamp Tier 9 = 1.40). */
  enemyHpNightGrowthFactor?: number;
  /** Elite non-boss ink drop multiplier (Daily 百鬼夜行 ×2.0). Default 1. */
  eliteInkDropMult?: number;
  /** Boss max HP multiplier (Lamp Tier 7 ×1.40, Lamp Tier 10 ×1.55). Default 1. */
  bossHpMult?: number;
  /** Boss damage multiplier covering contact, projectiles, zones & ink erosion (Lamp Tier 7 ×1.20, Lamp Tier 10 ×1.35). Default 1. */
  bossDamageMult?: number;
  /** Boss attack cadence multiplier (Lamp Tier 7 ×1.15). Default 1. */
  bossAttackRateMult?: number;
  /** Boss Phase 3 extra speed & encroachment multiplier (Lamp Tier 10 ×1.25). Default 1. */
  bossPhase3SpeedMult?: number;
  /** Enable Lamp 7+ mechanical Boss true-form variants (N7 朱笔勾决, N14 走马轮灯+逆旋, N20 墨印裂界). Default false. */
  bossHighLampVariant?: boolean;
  /** Global base mult bonus applied to all 10 hand types (Daily 赤月焚纸 +1). Default 0. */
  allHandBaseMultBonus?: number;
  /** Override for night-end max interest cap (Daily 惜墨守财 = 2; undefined = default +5). */
  maxInterestOverride?: number;
}

export interface ReplayInitialSetup {
  night?: number;
  arenaMapId?: ArenaMapId;
  startingStats?: Partial<PlayerStats>;
  startingWeapons?: WeaponInstance[];
  startingWicks?: WickState[];
  startingDeck?: Card[];
  startingInk?: number;
  extraStatModifiers?: StatModifierSet[];
  runModifiers?: CombatRunModifiers;
  /** Optional curated Night-1 tutorial opening card IDs (only active on fresh-save Night 1 runs). */
  night1OpeningCardIds?: string[];
  /** When true, card auto-draw starts paused until `autoDrawResumeTick` (fresh Night-1 onboarding hidden hand). */
  pauseAutoDrawInitially?: boolean;
}

export interface ReplayShopTransition {
  tick: number;
  snapshot: ShopPlayerSnapshot;
}

export interface ReplayRecording {
  version: 1;
  seed: string;
  walkerId: WalkerId;
  totalTicks: number;
  entries: ReplayInputEntry[];
  /** Optional initial run overrides (starting night, stats, weapons, wicks) for deterministic replay. */
  initialSetup?: ReplayInitialSetup;
  /** Sorted unique simulation ticks at which `startNextNight()` was triggered. */
  nextNightTicks?: number[];
  /** Optional sorted unique between-night Night Market snapshots applied before `startNextNight()`. */
  shopTransitions?: ReplayShopTransition[];
  /** Optional simulation tick after which initially paused Night-1 card auto-draw resumed. */
  autoDrawResumeTick?: number;
}

function normalizeZero(v: number): number {
  return v === 0 ? 0 : v;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneEntry(entry: ReplayInputEntry): ReplayInputEntry {
  const copy: ReplayInputEntry = {
    tick: entry.tick,
    moveX: normalizeZero(entry.moveX),
    moveY: normalizeZero(entry.moveY),
  };
  if (entry.dash === true) {
    copy.dash = true;
  }
  if (entry.castIndices && entry.castIndices.length > 0) {
    copy.castIndices = entry.castIndices.slice();
  }
  return copy;
}

function cloneWeaponInstance(weapon: WeaponInstance): WeaponInstance {
  return {
    id: weapon.id,
    tier: weapon.tier,
    cooldownRemaining: normalizeZero(weapon.cooldownRemaining),
  };
}

function cloneWickState(wick: WickState): WickState {
  const copy: WickState = {
    id: wick.id,
    sect: wick.sect,
    stacks: normalizeZero(wick.stacks),
  };
  if (wick.secondarySect !== undefined) {
    copy.secondarySect = wick.secondarySect;
  }
  if (wick.temporary !== undefined) {
    copy.temporary = wick.temporary;
  }
  return copy;
}

function cloneCard(card: Card): Card {
  return {
    id: card.id,
    element: card.element,
    rank: card.rank,
    seal: card.seal,
  };
}

function clonePlayerStats(stats: PlayerStats): PlayerStats {
  return {
    maxHp: normalizeZero(stats.maxHp),
    hpRegen: normalizeZero(stats.hpRegen),
    armor: normalizeZero(stats.armor),
    dodge: normalizeZero(stats.dodge),
    moveSpeed: normalizeZero(stats.moveSpeed),
    damagePct: normalizeZero(stats.damagePct),
    attackSpeed: normalizeZero(stats.attackSpeed),
    range: normalizeZero(stats.range),
    critChance: normalizeZero(stats.critChance),
    luck: normalizeZero(stats.luck),
    pickupRange: normalizeZero(stats.pickupRange),
    drawSpeed: normalizeZero(stats.drawSpeed),
    handLimit: normalizeZero(stats.handLimit),
  };
}

function clonePartialPlayerStats(stats: Partial<PlayerStats>): Partial<PlayerStats> {
  const copy: Partial<PlayerStats> = {};
  for (let i = 0; i < PLAYER_STAT_KEYS.length; i++) {
    const key = PLAYER_STAT_KEYS[i];
    const val = stats[key];
    if (val !== undefined) {
      copy[key] = normalizeZero(val);
    }
  }
  return copy;
}

function cloneManualLevels(levels: ManualLevelMap): ManualLevelMap {
  return {
    high_card: levels.high_card,
    pair: levels.pair,
    two_pair: levels.two_pair,
    three_of_a_kind: levels.three_of_a_kind,
    straight: levels.straight,
    flush: levels.flush,
    full_house: levels.full_house,
    four_of_a_kind: levels.four_of_a_kind,
    straight_flush: levels.straight_flush,
    five_of_a_kind: levels.five_of_a_kind,
  };
}

function cloneStatModifierSet(mod: StatModifierSet): StatModifierSet {
  const copy: Record<string, number> = {};
  for (let i = 0; i < STAT_MODIFIER_KEYS.length; i++) {
    const key = STAT_MODIFIER_KEYS[i];
    const val = mod[key];
    if (val !== undefined) {
      copy[key] = normalizeZero(val);
    }
  }
  return copy as StatModifierSet;
}

function cloneShopPlayerSnapshot(snapshot: ShopPlayerSnapshot): ShopPlayerSnapshot {
  const copy: ShopPlayerSnapshot = {
    walkerId: snapshot.walkerId,
    inkDrops: normalizeZero(snapshot.inkDrops),
    stats: clonePlayerStats(snapshot.stats),
    weapons: snapshot.weapons.map(cloneWeaponInstance),
    maxWeaponSlots: snapshot.maxWeaponSlots,
    wicks: snapshot.wicks.map(cloneWickState),
    maxWickSlots: snapshot.maxWickSlots,
    deck: snapshot.deck.map(cloneCard),
    manualLevels: cloneManualLevels(snapshot.manualLevels),
    ...(snapshot.ownedItemIds !== undefined
      ? { ownedItemIds: snapshot.ownedItemIds.slice() }
      : {}),
    ...(snapshot.extraStatModifiers !== undefined
      ? { extraStatModifiers: snapshot.extraStatModifiers.map(cloneStatModifierSet) }
      : {}),
    ...(snapshot.totalAddCardCount !== undefined
      ? { totalAddCardCount: snapshot.totalAddCardCount }
      : {}),
    ...(snapshot.totalIncinerateCount !== undefined
      ? { totalIncinerateCount: snapshot.totalIncinerateCount }
      : {}),
    ...(snapshot.totalApplySealCount !== undefined
      ? { totalApplySealCount: snapshot.totalApplySealCount }
      : {}),
    ...(snapshot.dyeCountThisRun !== undefined
      ? { dyeCountThisRun: snapshot.dyeCountThisRun }
      : {}),
    ...(snapshot.tuneCountThisRun !== undefined
      ? { tuneCountThisRun: snapshot.tuneCountThisRun }
      : {}),
    ...(snapshot.duplicateCountThisRun !== undefined
      ? { duplicateCountThisRun: snapshot.duplicateCountThisRun }
      : {}),
    ...(snapshot.nextCardSeq !== undefined
      ? { nextCardSeq: snapshot.nextCardSeq }
      : {}),
  };
  return copy;
}

function cloneShopTransition(transition: ReplayShopTransition): ReplayShopTransition {
  return {
    tick: transition.tick,
    snapshot: cloneShopPlayerSnapshot(transition.snapshot),
  };
}

const COMBAT_RUN_NUMERIC_MODIFIER_KEYS = [
  'eliteSpawnRateDelta',
  'dualAffixEliteRate',
  'enemyMoveSpeedMult',
  'enemyProjectileSpeedMult',
  'enemyHpNightGrowthFactor',
  'eliteInkDropMult',
  'bossHpMult',
  'bossDamageMult',
  'bossAttackRateMult',
  'bossPhase3SpeedMult',
  'allHandBaseMultBonus',
  'maxInterestOverride',
] as const;

const VALID_COMBAT_RUN_MODIFIER_KEYS: ReadonlySet<string> = new Set<string>([
  ...COMBAT_RUN_NUMERIC_MODIFIER_KEYS,
  'bossHighLampVariant',
]);

function cloneCombatRunModifiers(
  mods: CombatRunModifiers,
): CombatRunModifiers | undefined {
  const copy: CombatRunModifiers = {};
  let hasAny = false;
  for (let i = 0; i < COMBAT_RUN_NUMERIC_MODIFIER_KEYS.length; i++) {
    const key = COMBAT_RUN_NUMERIC_MODIFIER_KEYS[i];
    const val = mods[key];
    if (val !== undefined) {
      copy[key] = normalizeZero(val);
      hasAny = true;
    }
  }
  if (mods.bossHighLampVariant === true) {
    copy.bossHighLampVariant = true;
    hasAny = true;
  }
  return hasAny ? copy : undefined;
}

function cloneInitialSetup(
  setup?: ReplayInitialSetup,
): ReplayInitialSetup | undefined {
  if (!setup) {
    return undefined;
  }
  const copy: ReplayInitialSetup = {};
  let hasAny = false;
  if (setup.night !== undefined) {
    copy.night = setup.night;
    hasAny = true;
  }
  if (setup.arenaMapId !== undefined && setup.arenaMapId !== 'courtyard') {
    copy.arenaMapId = setup.arenaMapId;
    hasAny = true;
  }
  if (setup.startingStats !== undefined) {
    copy.startingStats = clonePartialPlayerStats(setup.startingStats);
    hasAny = true;
  }
  if (setup.startingWeapons !== undefined) {
    copy.startingWeapons = setup.startingWeapons.map(cloneWeaponInstance);
    hasAny = true;
  }
  if (setup.startingWicks !== undefined) {
    copy.startingWicks = setup.startingWicks.map(cloneWickState);
    hasAny = true;
  }
  if (setup.startingDeck !== undefined) {
    copy.startingDeck = setup.startingDeck.map(cloneCard);
    hasAny = true;
  }
  if (setup.startingInk !== undefined) {
    copy.startingInk = normalizeZero(setup.startingInk);
    hasAny = true;
  }
  if (setup.extraStatModifiers !== undefined) {
    copy.extraStatModifiers = setup.extraStatModifiers.map(cloneStatModifierSet);
    hasAny = true;
  }
  if (setup.runModifiers !== undefined) {
    const clonedMods = cloneCombatRunModifiers(setup.runModifiers);
    if (clonedMods) {
      copy.runModifiers = clonedMods;
      hasAny = true;
    }
  }
  if (setup.night1OpeningCardIds !== undefined && setup.night1OpeningCardIds.length > 0) {
    copy.night1OpeningCardIds = setup.night1OpeningCardIds.slice();
    hasAny = true;
  }
  if (setup.pauseAutoDrawInitially === true) {
    copy.pauseAutoDrawInitially = true;
    hasAny = true;
  }
  return hasAny ? copy : undefined;
}

function cloneRecording(recording: ReplayRecording): ReplayRecording {
  const clonedSetup = cloneInitialSetup(recording.initialSetup);
  const copy: ReplayRecording = {
    version: 1,
    seed: recording.seed,
    walkerId: recording.walkerId,
    totalTicks: recording.totalTicks,
    entries: recording.entries.map(cloneEntry),
  };
  if (clonedSetup) {
    copy.initialSetup = clonedSetup;
  }
  if (recording.nextNightTicks && recording.nextNightTicks.length > 0) {
    copy.nextNightTicks = recording.nextNightTicks.slice();
  }
  if (recording.shopTransitions && recording.shopTransitions.length > 0) {
    copy.shopTransitions = recording.shopTransitions.map(cloneShopTransition);
  }
  if (recording.autoDrawResumeTick !== undefined) {
    copy.autoDrawResumeTick = recording.autoDrawResumeTick;
  }
  return copy;
}

/**
 * Delta-compressed deterministic input recorder.
 * Appends an entry only when movement axes change or an edge-triggered action
 * (dash / card cast) occurs on that tick, plus tracks initial run overrides
 * and inter-night transitions (including Night Market snapshots).
 */
export class ReplayRecorder {
  private seed: string;
  private walkerId: WalkerId;
  private initialSetup?: ReplayInitialSetup;
  private totalTicks = 0;
  private readonly entries: ReplayInputEntry[] = [];
  private readonly nextNightTicks: number[] = [];
  private readonly shopTransitions: ReplayShopTransition[] = [];
  private autoDrawResumeTick?: number;
  private lastMoveX = 0;
  private lastMoveY = 0;

  constructor(
    seed: string,
    walkerId: WalkerId = 'lantern_bearer',
    initialSetup?: ReplayInitialSetup,
  ) {
    this.seed = seed;
    this.walkerId = walkerId;
    this.initialSetup = cloneInitialSetup(initialSetup);
  }

  static fromRecording(recording: ReplayRecording): ReplayRecorder {
    const rec = new ReplayRecorder(
      recording.seed,
      recording.walkerId,
      recording.initialSetup,
    );
    rec.totalTicks = recording.totalTicks;
    for (let i = 0; i < recording.entries.length; i++) {
      const cloned = cloneEntry(recording.entries[i]);
      rec.entries.push(cloned);
      rec.lastMoveX = cloned.moveX;
      rec.lastMoveY = cloned.moveY;
    }
    const shopByTick = new Map<number, ShopPlayerSnapshot>();
    if (recording.shopTransitions) {
      for (let i = 0; i < recording.shopTransitions.length; i++) {
        const transition = recording.shopTransitions[i];
        shopByTick.set(transition.tick, transition.snapshot);
      }
    }
    if (recording.nextNightTicks) {
      for (let i = 0; i < recording.nextNightTicks.length; i++) {
        const tick = recording.nextNightTicks[i];
        rec.recordNextNight(tick, shopByTick.get(tick));
      }
    }
    if (recording.shopTransitions) {
      for (let i = 0; i < recording.shopTransitions.length; i++) {
        const transition = recording.shopTransitions[i];
        if (!rec.nextNightTicks.includes(transition.tick)) {
          rec.recordNextNight(transition.tick, transition.snapshot);
        }
      }
    }
    if (
      recording.autoDrawResumeTick !== undefined &&
      recording.autoDrawResumeTick <= recording.totalTicks
    ) {
      rec.recordAutoDrawResume(recording.autoDrawResumeTick);
    }
    return rec;
  }

  setInitialSetup(initialSetup?: ReplayInitialSetup): void {
    this.initialSetup = cloneInitialSetup(initialSetup);
  }

  record(tick: number, input: InputFrame): void {
    const rawMx = Number.isFinite(input.moveX) ? input.moveX : 0;
    const rawMy = Number.isFinite(input.moveY) ? input.moveY : 0;
    const mx = rawMx === 0 ? 0 : rawMx;
    const my = rawMy === 0 ? 0 : rawMy;
    const hasDash = input.dash === true;
    const hasCast = Boolean(input.castIndices && input.castIndices.length > 0);
    const axisChanged = mx !== this.lastMoveX || my !== this.lastMoveY;

    if (tick > this.totalTicks) {
      this.totalTicks = tick;
    }

    if (axisChanged || hasDash || hasCast) {
      const entry: ReplayInputEntry = {
        tick,
        moveX: mx,
        moveY: my,
      };
      if (hasDash) {
        entry.dash = true;
      }
      if (hasCast && input.castIndices) {
        entry.castIndices = input.castIndices.slice();
      }
      this.entries.push(entry);
      this.lastMoveX = mx;
      this.lastMoveY = my;
    }
  }

  /**
   * Record a night advancement occurring at `tick` (keeps ticks strictly sorted & unique).
   * If `shopSnapshot` is provided, stores or replaces a sorted deep-cloned entry in `shopTransitions`.
   */
  recordNextNight(tick: number, shopSnapshot?: ShopPlayerSnapshot): void {
    if (!Number.isInteger(tick) || tick < 0) return;
    if (tick > this.totalTicks) {
      this.totalTicks = tick;
    }
    const list = this.nextNightTicks;
    if (list.length === 0 || tick > list[list.length - 1]) {
      list.push(tick);
    } else if (!list.includes(tick)) {
      // Maintain sorted unique order if called out-of-order
      list.push(tick);
      list.sort((a, b) => a - b);
    }

    if (shopSnapshot !== undefined) {
      const transition: ReplayShopTransition = {
        tick,
        snapshot: cloneShopPlayerSnapshot(shopSnapshot),
      };
      const transitions = this.shopTransitions;
      const existingIdx = transitions.findIndex((t) => t.tick === tick);
      if (existingIdx !== -1) {
        transitions[existingIdx] = transition;
      } else if (
        transitions.length === 0 ||
        tick > transitions[transitions.length - 1].tick
      ) {
        transitions.push(transition);
      } else {
        transitions.push(transition);
        transitions.sort((a, b) => a.tick - b.tick);
      }
    }
  }

  /** Record the simulation tick at which initially paused Night-1 card auto-draw resumed. */
  recordAutoDrawResume(tick: number): void {
    const safeTick = Math.max(0, Math.floor(Number.isFinite(tick) ? tick : 0));
    if (safeTick > this.totalTicks) {
      this.totalTicks = safeTick;
    }
    if (this.autoDrawResumeTick === undefined) {
      this.autoDrawResumeTick = safeTick;
    }
  }

  getTotalTicks(): number {
    return this.totalTicks;
  }

  reset(
    seed?: string,
    walkerId?: WalkerId,
    initialSetup?: ReplayInitialSetup | null,
  ): void {
    if (seed !== undefined) this.seed = seed;
    if (walkerId !== undefined) this.walkerId = walkerId;
    if (initialSetup === null) {
      this.initialSetup = undefined;
    } else if (initialSetup !== undefined) {
      this.initialSetup = cloneInitialSetup(initialSetup);
    }
    this.totalTicks = 0;
    this.entries.length = 0;
    this.nextNightTicks.length = 0;
    this.shopTransitions.length = 0;
    this.autoDrawResumeTick = undefined;
    this.lastMoveX = 0;
    this.lastMoveY = 0;
  }

  snapshot(): ReplayRecording {
    const rec: ReplayRecording = {
      version: 1,
      seed: this.seed,
      walkerId: this.walkerId,
      totalTicks: this.totalTicks,
      entries: this.entries.map(cloneEntry),
    };
    const clonedSetup = cloneInitialSetup(this.initialSetup);
    if (clonedSetup) {
      rec.initialSetup = clonedSetup;
    }
    if (this.nextNightTicks.length > 0) {
      rec.nextNightTicks = this.nextNightTicks.slice();
    }
    if (this.shopTransitions.length > 0) {
      rec.shopTransitions = this.shopTransitions.map(cloneShopTransition);
    }
    if (this.autoDrawResumeTick !== undefined) {
      rec.autoDrawResumeTick = this.autoDrawResumeTick;
    }
    return rec;
  }
}

/**
 * O(1) advancing deterministic input playback cursor for a ReplayRecording.
 */
export class ReplayPlayer {
  private readonly recording: ReplayRecording;
  private readonly transitionTicks: number[];
  private readonly shopTransitionByTick: Map<number, ShopPlayerSnapshot>;
  private cursor = 0;
  private nextNightCursor = 0;
  private currentMoveX = 0;
  private currentMoveY = 0;
  private lastRequestedTick = -1;

  constructor(recording: ReplayRecording) {
    this.recording = cloneRecording(recording);
    this.shopTransitionByTick = new Map<number, ShopPlayerSnapshot>();
    const tickSet = new Set<number>();
    if (this.recording.nextNightTicks) {
      for (let i = 0; i < this.recording.nextNightTicks.length; i++) {
        tickSet.add(this.recording.nextNightTicks[i]);
      }
    }
    if (this.recording.shopTransitions) {
      for (let i = 0; i < this.recording.shopTransitions.length; i++) {
        const transition = this.recording.shopTransitions[i];
        this.shopTransitionByTick.set(transition.tick, transition.snapshot);
        tickSet.add(transition.tick);
      }
    }
    this.transitionTicks = Array.from(tickSet).sort((a, b) => a - b);
  }

  getRecording(): ReplayRecording {
    return cloneRecording(this.recording);
  }

  getInitialSetup(): ReplayInitialSetup | undefined {
    return cloneInitialSetup(this.recording.initialSetup);
  }

  getTotalTicks(): number {
    return this.recording.totalTicks;
  }

  isComplete(tick: number): boolean {
    return tick >= this.recording.totalTicks;
  }

  /** True once `currentTick` reaches or passes the recorded Night-1 card auto-draw resume tick. */
  shouldResumeAutoDrawAtTick(currentTick: number): boolean {
    return (
      this.recording.autoDrawResumeTick !== undefined &&
      currentTick >= this.recording.autoDrawResumeTick
    );
  }

  /** Non-consuming check for whether a recorded night transition is pending at or before `tick`. */
  hasPendingNextNight(tick: number): boolean {
    const list = this.transitionTicks;
    if (this.nextNightCursor >= list.length) {
      return false;
    }
    return list[this.nextNightCursor] <= tick;
  }

  /** Consume and return true if the recording advanced to the next night at (or by) `tick`. */
  shouldAdvanceNight(tick: number): boolean {
    const list = this.transitionTicks;
    if (this.nextNightCursor >= list.length) {
      return false;
    }
    if (list[this.nextNightCursor] <= tick) {
      this.nextNightCursor += 1;
      return true;
    }
    return false;
  }

  /**
   * Atomically consume a pending night transition at (or by) `tick`, advancing `nextNightCursor`
   * and returning the matching deep-cloned `shopSnapshot` if one was recorded for that transition tick.
   */
  consumeNightTransition(tick: number): {
    advance: boolean;
    shopSnapshot?: ShopPlayerSnapshot;
  } {
    const list = this.transitionTicks;
    if (this.nextNightCursor >= list.length) {
      return { advance: false };
    }
    const transitionTick = list[this.nextNightCursor];
    if (transitionTick <= tick) {
      this.nextNightCursor += 1;
      const snap = this.shopTransitionByTick.get(transitionTick);
      return snap
        ? { advance: true, shopSnapshot: cloneShopPlayerSnapshot(snap) }
        : { advance: true };
    }
    return { advance: false };
  }

  reset(): void {
    this.cursor = 0;
    this.nextNightCursor = 0;
    this.currentMoveX = 0;
    this.currentMoveY = 0;
    this.lastRequestedTick = -1;
  }

  getInputForTick(tick: number): InputFrame {
    // Rewind input cursor on seek-back OR same-tick re-query so edge-triggered dash/castIndices are preserved
    if (tick <= this.lastRequestedTick) {
      this.cursor = 0;
      this.currentMoveX = 0;
      this.currentMoveY = 0;
      if (tick < this.lastRequestedTick && this.transitionTicks.length > 0) {
        let nc = 0;
        while (
          nc < this.transitionTicks.length &&
          this.transitionTicks[nc] < tick
        ) {
          nc += 1;
        }
        this.nextNightCursor = nc;
      }
    }
    this.lastRequestedTick = tick;

    const entries = this.recording.entries;
    while (this.cursor < entries.length && entries[this.cursor].tick < tick) {
      const past = entries[this.cursor];
      this.currentMoveX = past.moveX;
      this.currentMoveY = past.moveY;
      this.cursor += 1;
    }

    if (this.cursor < entries.length && entries[this.cursor].tick === tick) {
      const entry = entries[this.cursor];
      this.cursor += 1;
      this.currentMoveX = entry.moveX;
      this.currentMoveY = entry.moveY;

      const frame: InputFrame = {
        moveX: this.currentMoveX,
        moveY: this.currentMoveY,
        dash: entry.dash === true,
      };
      if (entry.castIndices && entry.castIndices.length > 0) {
        frame.castIndices = entry.castIndices.slice();
      }
      return frame;
    }

    return {
      moveX: this.currentMoveX,
      moveY: this.currentMoveY,
      dash: false,
    };
  }
}

export function serializeReplay(recording: ReplayRecording): string {
  return JSON.stringify(recording);
}

function parseWeaponInstance(raw: unknown, label: string): WeaponInstance {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  if (typeof raw.id !== 'string' || !VALID_WEAPON_IDS.has(raw.id)) {
    throw new Error(`Invalid ${label}: unknown weapon id "${String(raw.id)}"`);
  }
  if (
    typeof raw.tier !== 'number' ||
    !Number.isInteger(raw.tier) ||
    raw.tier < 1 ||
    raw.tier > 4
  ) {
    throw new Error(`Invalid ${label}: tier must be an integer in 1..4`);
  }
  if (
    typeof raw.cooldownRemaining !== 'number' ||
    !Number.isFinite(raw.cooldownRemaining) ||
    raw.cooldownRemaining < 0
  ) {
    throw new Error(
      `Invalid ${label}: cooldownRemaining must be a non-negative finite number`,
    );
  }
  return {
    id: raw.id as WeaponId,
    tier: raw.tier as WeaponTier,
    cooldownRemaining: normalizeZero(raw.cooldownRemaining),
  };
}

function parseWickState(raw: unknown, label: string): WickState {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error(`Invalid ${label}: id must be a non-empty string`);
  }
  if (typeof raw.sect !== 'string' || !VALID_SECTS.has(raw.sect)) {
    throw new Error(`Invalid ${label}: unknown sect "${String(raw.sect)}"`);
  }
  if (
    raw.secondarySect !== undefined &&
    (typeof raw.secondarySect !== 'string' || !VALID_SECTS.has(raw.secondarySect))
  ) {
    throw new Error(
      `Invalid ${label}: unknown secondarySect "${String(raw.secondarySect)}"`,
    );
  }
  if (
    typeof raw.stacks !== 'number' ||
    !Number.isFinite(raw.stacks) ||
    raw.stacks < 0
  ) {
    throw new Error(`Invalid ${label}: stacks must be a non-negative finite number`);
  }
  if (raw.temporary !== undefined && typeof raw.temporary !== 'boolean') {
    throw new Error(`Invalid ${label}: temporary must be a boolean`);
  }
  const parsed: WickState = {
    id: raw.id,
    sect: raw.sect as SectType,
    stacks: normalizeZero(raw.stacks),
  };
  if (raw.secondarySect !== undefined) {
    parsed.secondarySect = raw.secondarySect as SectType;
  }
  if (raw.temporary !== undefined) {
    parsed.temporary = raw.temporary;
  }
  return parsed;
}

function parseCard(raw: unknown, label: string): Card {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error(`Invalid ${label}: id must be a non-empty string`);
  }
  if (typeof raw.element !== 'string' || !VALID_ELEMENTS.has(raw.element)) {
    throw new Error(`Invalid ${label}: unknown element "${String(raw.element)}"`);
  }
  if (
    typeof raw.rank !== 'number' ||
    !Number.isInteger(raw.rank) ||
    raw.rank < 1 ||
    raw.rank > 10
  ) {
    throw new Error(`Invalid ${label}: rank must be an integer in 1..10`);
  }
  if (typeof raw.seal !== 'string' || !VALID_WAX_SEALS.has(raw.seal)) {
    throw new Error(`Invalid ${label}: unknown seal "${String(raw.seal)}"`);
  }
  return {
    id: raw.id,
    element: raw.element as ElementType,
    rank: raw.rank,
    seal: raw.seal as WaxSealType,
  };
}

function parsePartialPlayerStats(raw: unknown, label: string): Partial<PlayerStats> {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  const parsed: Partial<PlayerStats> = {};
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!VALID_PLAYER_STAT_KEYS.has(key)) {
      throw new Error(`Invalid ${label}: unknown stat key "${key}"`);
    }
    const val = raw[key];
    if (val === undefined) continue;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`Invalid ${label}.${key}: must be a finite number`);
    }
    parsed[key as keyof PlayerStats] = normalizeZero(val);
  }
  return parsed;
}

function parsePlayerStats(raw: unknown, label: string): PlayerStats {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    if (!VALID_PLAYER_STAT_KEYS.has(keys[i])) {
      throw new Error(`Invalid ${label}: unknown stat key "${keys[i]}"`);
    }
  }
  const parsed: Record<string, number> = {};
  for (let i = 0; i < PLAYER_STAT_KEYS.length; i++) {
    const key = PLAYER_STAT_KEYS[i];
    const val = raw[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`Invalid ${label}.${key}: must be a finite number`);
    }
    parsed[key] = normalizeZero(val);
  }
  return parsed as unknown as PlayerStats;
}

function parseManualLevels(raw: unknown, label: string): ManualLevelMap {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    if (!VALID_HAND_TYPES.has(keys[i])) {
      throw new Error(`Invalid ${label}: unknown handType "${keys[i]}"`);
    }
  }
  const parsed: Record<string, number> = {};
  for (let i = 0; i < HAND_TYPES_ASCENDING.length; i++) {
    const handType = HAND_TYPES_ASCENDING[i];
    const val = raw[handType];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 1) {
      throw new Error(
        `Invalid ${label}.${handType}: must be an integer >= 1`,
      );
    }
    parsed[handType] = val;
  }
  return parsed as ManualLevelMap;
}

function parseStatModifierSet(raw: unknown, label: string): StatModifierSet {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  const parsed: Record<string, number> = {};
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!VALID_STAT_MODIFIER_KEYS.has(key)) {
      throw new Error(`Invalid ${label}: unknown stat modifier key "${key}"`);
    }
    const val = raw[key];
    if (val === undefined) continue;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`Invalid ${label}.${key}: must be a finite number`);
    }
    parsed[key] = normalizeZero(val);
  }
  return parsed as StatModifierSet;
}

function parseNonNegIntField(raw: unknown, label: string): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new Error(`Invalid ${label}: must be a non-negative integer`);
  }
  return raw;
}

function parseCombatRunModifiers(
  raw: unknown,
  label: string,
): CombatRunModifiers {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  const parsed: CombatRunModifiers = {};
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!VALID_COMBAT_RUN_MODIFIER_KEYS.has(key)) {
      throw new Error(`Invalid ${label}: unknown modifier key "${key}"`);
    }
    const val = raw[key];
    if (val === undefined) continue;
    if (key === 'bossHighLampVariant') {
      if (typeof val !== 'boolean') {
        throw new Error(`Invalid ${label}.bossHighLampVariant: must be a boolean`);
      }
      if (val) {
        parsed.bossHighLampVariant = true;
      }
      continue;
    }
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new Error(`Invalid ${label}.${key}: must be a finite number`);
    }
    if (
      (key === 'enemyMoveSpeedMult' ||
        key === 'enemyProjectileSpeedMult' ||
        key === 'enemyHpNightGrowthFactor' ||
        key === 'eliteInkDropMult' ||
        key === 'bossHpMult' ||
        key === 'bossDamageMult' ||
        key === 'bossAttackRateMult' ||
        key === 'bossPhase3SpeedMult') &&
      val <= 0
    ) {
      throw new Error(`Invalid ${label}.${key}: must be > 0`);
    }
    if (
      (key === 'eliteSpawnRateDelta' ||
        key === 'dualAffixEliteRate' ||
        key === 'allHandBaseMultBonus' ||
        key === 'maxInterestOverride') &&
      val < 0
    ) {
      throw new Error(`Invalid ${label}.${key}: must be >= 0`);
    }
    (parsed as Record<string, number | boolean>)[key] = normalizeZero(val);
  }
  return parsed;
}

function parseInitialSetup(raw: unknown): ReplayInitialSetup | undefined {
  if (!isPlainObject(raw)) {
    throw new Error('Invalid replay: initialSetup must be an object');
  }

  const setup: ReplayInitialSetup = {};
  let hasAny = false;

  if (raw.night !== undefined) {
    if (
      typeof raw.night !== 'number' ||
      !Number.isInteger(raw.night) ||
      raw.night < 1 ||
      raw.night > MAX_NIGHTS
    ) {
      throw new Error(
        `Invalid replay initialSetup.night: must be an integer in 1..${MAX_NIGHTS}`,
      );
    }
    setup.night = raw.night;
    hasAny = true;
  }

  if (raw.arenaMapId !== undefined) {
    if (typeof raw.arenaMapId !== 'string' || !VALID_ARENA_MAP_IDS.has(raw.arenaMapId)) {
      throw new Error(
        `Invalid replay initialSetup.arenaMapId: unknown map "${String(raw.arenaMapId)}"`,
      );
    }
    if (raw.arenaMapId !== 'courtyard') {
      setup.arenaMapId = raw.arenaMapId as ArenaMapId;
      hasAny = true;
    }
  }

  if (raw.startingStats !== undefined) {
    setup.startingStats = parsePartialPlayerStats(
      raw.startingStats,
      'replay initialSetup.startingStats',
    );
    hasAny = true;
  }

  if (raw.startingWeapons !== undefined) {
    if (!Array.isArray(raw.startingWeapons)) {
      throw new Error('Invalid replay initialSetup.startingWeapons: must be an array');
    }
    setup.startingWeapons = raw.startingWeapons.map((item, i) =>
      parseWeaponInstance(item, `replay initialSetup.startingWeapons[${i}]`),
    );
    hasAny = true;
  }

  if (raw.startingWicks !== undefined) {
    if (!Array.isArray(raw.startingWicks)) {
      throw new Error('Invalid replay initialSetup.startingWicks: must be an array');
    }
    setup.startingWicks = raw.startingWicks.map((item, i) =>
      parseWickState(item, `replay initialSetup.startingWicks[${i}]`),
    );
    hasAny = true;
  }

  if (raw.startingDeck !== undefined) {
    if (!Array.isArray(raw.startingDeck)) {
      throw new Error('Invalid replay initialSetup.startingDeck: must be an array');
    }
    setup.startingDeck = raw.startingDeck.map((item, i) =>
      parseCard(item, `replay initialSetup.startingDeck[${i}]`),
    );
    hasAny = true;
  }

  if (raw.startingInk !== undefined) {
    setup.startingInk = parseNonNegIntField(
      raw.startingInk,
      'replay initialSetup.startingInk',
    );
    hasAny = true;
  }

  if (raw.extraStatModifiers !== undefined) {
    if (!Array.isArray(raw.extraStatModifiers)) {
      throw new Error('Invalid replay initialSetup.extraStatModifiers: must be an array');
    }
    setup.extraStatModifiers = raw.extraStatModifiers.map((item, i) =>
      parseStatModifierSet(item, `replay initialSetup.extraStatModifiers[${i}]`),
    );
    hasAny = true;
  }

  if (raw.runModifiers !== undefined) {
    setup.runModifiers = parseCombatRunModifiers(
      raw.runModifiers,
      'replay initialSetup.runModifiers',
    );
    hasAny = true;
  }

  if (raw.night1OpeningCardIds !== undefined) {
    if (!Array.isArray(raw.night1OpeningCardIds)) {
      throw new Error(
        'Invalid replay initialSetup.night1OpeningCardIds: must be an array',
      );
    }
    const ids: string[] = [];
    for (let i = 0; i < raw.night1OpeningCardIds.length; i++) {
      const id = raw.night1OpeningCardIds[i];
      if (typeof id !== 'string' || id.length === 0) {
        throw new Error(
          `Invalid replay initialSetup.night1OpeningCardIds[${i}]: expected non-empty string`,
        );
      }
      ids.push(id);
    }
    if (ids.length > 0) {
      setup.night1OpeningCardIds = ids;
      hasAny = true;
    }
  }

  if (raw.pauseAutoDrawInitially !== undefined) {
    if (typeof raw.pauseAutoDrawInitially !== 'boolean') {
      throw new Error(
        'Invalid replay initialSetup.pauseAutoDrawInitially: must be boolean',
      );
    }
    if (raw.pauseAutoDrawInitially) {
      setup.pauseAutoDrawInitially = true;
      hasAny = true;
    }
  }

  return hasAny ? setup : undefined;
}

function parseShopPlayerSnapshot(
  raw: unknown,
  label: string,
): ShopPlayerSnapshot {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: must be an object`);
  }
  if (typeof raw.walkerId !== 'string' || !VALID_WALKER_IDS.has(raw.walkerId)) {
    throw new Error(`Invalid ${label}.walkerId: unknown walkerId "${String(raw.walkerId)}"`);
  }
  const inkDrops = parseNonNegIntField(raw.inkDrops, `${label}.inkDrops`);
  const stats = parsePlayerStats(raw.stats, `${label}.stats`);

  if (!Array.isArray(raw.weapons)) {
    throw new Error(`Invalid ${label}.weapons: must be an array`);
  }
  const weapons = raw.weapons.map((w, i) =>
    parseWeaponInstance(w, `${label}.weapons[${i}]`),
  );

  if (
    typeof raw.maxWeaponSlots !== 'number' ||
    !Number.isInteger(raw.maxWeaponSlots) ||
    raw.maxWeaponSlots < 1
  ) {
    throw new Error(`Invalid ${label}.maxWeaponSlots: must be an integer >= 1`);
  }

  if (!Array.isArray(raw.wicks)) {
    throw new Error(`Invalid ${label}.wicks: must be an array`);
  }
  const wicks = raw.wicks.map((w, i) =>
    parseWickState(w, `${label}.wicks[${i}]`),
  );

  if (
    typeof raw.maxWickSlots !== 'number' ||
    !Number.isInteger(raw.maxWickSlots) ||
    raw.maxWickSlots < 1
  ) {
    throw new Error(`Invalid ${label}.maxWickSlots: must be an integer >= 1`);
  }

  if (!Array.isArray(raw.deck)) {
    throw new Error(`Invalid ${label}.deck: must be an array`);
  }
  const deck = raw.deck.map((c, i) => parseCard(c, `${label}.deck[${i}]`));
  const manualLevels = parseManualLevels(raw.manualLevels, `${label}.manualLevels`);

  let ownedItemIds: string[] | undefined;
  if (raw.ownedItemIds !== undefined) {
    if (
      !Array.isArray(raw.ownedItemIds) ||
      !raw.ownedItemIds.every((id) => typeof id === 'string' && id.length > 0)
    ) {
      throw new Error(
        `Invalid ${label}.ownedItemIds: must be an array of non-empty strings`,
      );
    }
    ownedItemIds = raw.ownedItemIds.slice();
  }

  let extraStatModifiers: StatModifierSet[] | undefined;
  if (raw.extraStatModifiers !== undefined) {
    if (!Array.isArray(raw.extraStatModifiers)) {
      throw new Error(`Invalid ${label}.extraStatModifiers: must be an array`);
    }
    extraStatModifiers = raw.extraStatModifiers.map((m, i) =>
      parseStatModifierSet(m, `${label}.extraStatModifiers[${i}]`),
    );
  }

  const totalAddCardCount =
    raw.totalAddCardCount !== undefined
      ? parseNonNegIntField(raw.totalAddCardCount, `${label}.totalAddCardCount`)
      : undefined;
  const totalIncinerateCount =
    raw.totalIncinerateCount !== undefined
      ? parseNonNegIntField(raw.totalIncinerateCount, `${label}.totalIncinerateCount`)
      : undefined;
  const totalApplySealCount =
    raw.totalApplySealCount !== undefined
      ? parseNonNegIntField(raw.totalApplySealCount, `${label}.totalApplySealCount`)
      : undefined;
  const dyeCountThisRun =
    raw.dyeCountThisRun !== undefined
      ? parseNonNegIntField(raw.dyeCountThisRun, `${label}.dyeCountThisRun`)
      : undefined;
  const tuneCountThisRun =
    raw.tuneCountThisRun !== undefined
      ? parseNonNegIntField(raw.tuneCountThisRun, `${label}.tuneCountThisRun`)
      : undefined;
  const duplicateCountThisRun =
    raw.duplicateCountThisRun !== undefined
      ? parseNonNegIntField(raw.duplicateCountThisRun, `${label}.duplicateCountThisRun`)
      : undefined;
  const nextCardSeq =
    raw.nextCardSeq !== undefined
      ? parseNonNegIntField(raw.nextCardSeq, `${label}.nextCardSeq`)
      : undefined;

  return {
    walkerId: raw.walkerId as WalkerId,
    inkDrops,
    stats,
    weapons,
    maxWeaponSlots: raw.maxWeaponSlots,
    wicks,
    maxWickSlots: raw.maxWickSlots,
    deck,
    manualLevels,
    ...(ownedItemIds !== undefined ? { ownedItemIds } : {}),
    ...(extraStatModifiers !== undefined ? { extraStatModifiers } : {}),
    ...(totalAddCardCount !== undefined ? { totalAddCardCount } : {}),
    ...(totalIncinerateCount !== undefined ? { totalIncinerateCount } : {}),
    ...(totalApplySealCount !== undefined ? { totalApplySealCount } : {}),
    ...(dyeCountThisRun !== undefined ? { dyeCountThisRun } : {}),
    ...(tuneCountThisRun !== undefined ? { tuneCountThisRun } : {}),
    ...(duplicateCountThisRun !== undefined ? { duplicateCountThisRun } : {}),
    ...(nextCardSeq !== undefined ? { nextCardSeq } : {}),
  };
}

export function parseReplay(json: string): ReplayRecording {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    throw new Error(
      `Invalid replay JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isPlainObject(raw)) {
    throw new Error('Invalid replay: root value must be an object');
  }

  const obj = raw;
  if (obj.version !== 1) {
    throw new Error(`Unsupported replay version: ${String(obj.version)}`);
  }
  if (typeof obj.seed !== 'string' || obj.seed.length === 0) {
    throw new Error('Invalid replay: seed must be a non-empty string');
  }
  if (typeof obj.walkerId !== 'string' || !VALID_WALKER_IDS.has(obj.walkerId)) {
    throw new Error(`Invalid replay: unknown walkerId "${String(obj.walkerId)}"`);
  }
  if (
    typeof obj.totalTicks !== 'number' ||
    !Number.isInteger(obj.totalTicks) ||
    obj.totalTicks < 0
  ) {
    throw new Error('Invalid replay: totalTicks must be a non-negative integer');
  }
  if (!Array.isArray(obj.entries)) {
    throw new Error('Invalid replay: entries must be an array');
  }

  const totalTicks = obj.totalTicks;
  const entries: ReplayInputEntry[] = [];
  let prevTick = -1;

  for (let i = 0; i < obj.entries.length; i++) {
    const item = obj.entries[i];
    if (!isPlainObject(item)) {
      throw new Error(`Invalid replay entry at index ${i}`);
    }
    const e = item;
    if (
      typeof e.tick !== 'number' ||
      !Number.isInteger(e.tick) ||
      e.tick < 0 ||
      e.tick <= prevTick ||
      e.tick > totalTicks
    ) {
      throw new Error(`Invalid replay entry tick at index ${i}`);
    }
    if (typeof e.moveX !== 'number' || !Number.isFinite(e.moveX)) {
      throw new Error(`Invalid replay entry moveX at index ${i}`);
    }
    if (typeof e.moveY !== 'number' || !Number.isFinite(e.moveY)) {
      throw new Error(`Invalid replay entry moveY at index ${i}`);
    }
    if (e.dash !== undefined && typeof e.dash !== 'boolean') {
      throw new Error(`Invalid replay entry dash at index ${i}`);
    }

    const parsed: ReplayInputEntry = {
      tick: e.tick,
      moveX: e.moveX === 0 ? 0 : e.moveX,
      moveY: e.moveY === 0 ? 0 : e.moveY,
    };
    if (e.dash === true) {
      parsed.dash = true;
    }
    if (e.castIndices !== undefined) {
      if (
        !Array.isArray(e.castIndices) ||
        !e.castIndices.every(
          (idx) => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0,
        )
      ) {
        throw new Error(`Invalid replay entry castIndices at index ${i}`);
      }
      if (e.castIndices.length > 0) {
        parsed.castIndices = e.castIndices.slice();
      }
    }

    entries.push(parsed);
    prevTick = e.tick;
  }

  let initialSetup: ReplayInitialSetup | undefined;
  if (obj.initialSetup !== undefined) {
    initialSetup = parseInitialSetup(obj.initialSetup);
  }

  let nextNightTicks: number[] | undefined;
  if (obj.nextNightTicks !== undefined) {
    if (!Array.isArray(obj.nextNightTicks)) {
      throw new Error('Invalid replay: nextNightTicks must be an array');
    }
    const parsedNights: number[] = [];
    let prevNightTick = -1;
    for (let i = 0; i < obj.nextNightTicks.length; i++) {
      const t = obj.nextNightTicks[i];
      if (
        typeof t !== 'number' ||
        !Number.isInteger(t) ||
        t < 0 ||
        t <= prevNightTick ||
        t > totalTicks
      ) {
        throw new Error(`Invalid replay nextNightTicks value at index ${i}`);
      }
      parsedNights.push(t);
      prevNightTick = t;
    }
    if (parsedNights.length > 0) {
      nextNightTicks = parsedNights;
    }
  }

  let shopTransitions: ReplayShopTransition[] | undefined;
  if (obj.shopTransitions !== undefined) {
    if (!Array.isArray(obj.shopTransitions)) {
      throw new Error('Invalid replay: shopTransitions must be an array');
    }
    const parsedTransitions: ReplayShopTransition[] = [];
    let prevShopTick = -1;
    for (let i = 0; i < obj.shopTransitions.length; i++) {
      const item = obj.shopTransitions[i];
      if (!isPlainObject(item)) {
        throw new Error(`Invalid replay shopTransitions entry at index ${i}`);
      }
      const t = item.tick;
      if (
        typeof t !== 'number' ||
        !Number.isInteger(t) ||
        t < 0 ||
        t <= prevShopTick ||
        t > totalTicks
      ) {
        throw new Error(`Invalid replay shopTransitions tick at index ${i}`);
      }
      const snapshot = parseShopPlayerSnapshot(
        item.snapshot,
        `replay shopTransitions[${i}].snapshot`,
      );
      parsedTransitions.push({ tick: t, snapshot });
      prevShopTick = t;
    }
    if (parsedTransitions.length > 0) {
      shopTransitions = parsedTransitions;
    }
  }

  let autoDrawResumeTick: number | undefined;
  if (obj.autoDrawResumeTick !== undefined) {
    if (
      typeof obj.autoDrawResumeTick !== 'number' ||
      !Number.isInteger(obj.autoDrawResumeTick) ||
      obj.autoDrawResumeTick < 0 ||
      obj.autoDrawResumeTick > totalTicks
    ) {
      throw new Error('Invalid replay: autoDrawResumeTick must be integer in [0, totalTicks]');
    }
    autoDrawResumeTick = obj.autoDrawResumeTick;
  }

  const result: ReplayRecording = {
    version: 1,
    seed: obj.seed,
    walkerId: obj.walkerId as WalkerId,
    totalTicks,
    entries,
  };
  if (initialSetup) {
    result.initialSetup = initialSetup;
  }
  if (nextNightTicks) {
    result.nextNightTicks = nextNightTicks;
  }
  if (shopTransitions) {
    result.shopTransitions = shopTransitions;
  }
  if (autoDrawResumeTick !== undefined) {
    result.autoDrawResumeTick = autoDrawResumeTick;
  }
  return result;
}
