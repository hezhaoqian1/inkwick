import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ELEMENTS,
  FIXED_DT,
  MAX_NIGHTS,
  type ArenaMapId,
  type ElementType,
  type FusionType,
  type HandType,
  type WalkerId,
  type WeaponId,
} from '../../src/sim/contracts';
import { SeededRng, SimEventBus, type CombatRunModifiers } from '../../src/sim/core';
import {
  ALL_ARENA_MAP_IDS,
  CombatSim,
  createStarterWeapons,
  ENEMY_HP_NIGHT_BASE,
  isBossNightNumber,
  isValidArenaMapId,
  resolveLampBossModifiers,
} from '../../src/sim/combat';
import {
  clampLampTier,
  createDefaultMetaSave,
  createRunSessionSetup,
  getCumulativeLampTierModifiers,
} from '../../src/sim/meta';
import { createInitialShopPlayer } from '../../src/sim/shop';
import {
  BOT_POLICY_NAMES,
  createBotPolicy,
  runGreedyNightShop,
  type BotPolicy,
  type BotPolicyName,
} from './bot';

export type CastElementKey = ElementType | FusionType;

export const ALL_FUSION_TYPES: readonly FusionType[] = [
  'ember_frost',
  'ember_thunder',
  'ember_shadow',
  'frost_thunder',
  'frost_shadow',
  'thunder_shadow',
] as const;

export const ALL_WEAPON_IDS: readonly WeaponId[] = [
  'brush_edge',
  'talisman_dart',
  'lantern_flame',
  'ink_bolt',
  'bronze_bell',
  'paper_umbrella',
  'abacus_bead',
  'incense_burner',
] as const;

export interface SimRunnerConfig {
  runs: number;
  nights: number;
  policies: readonly BotPolicyName[];
  seedPrefix: string;
  walkerId: WalkerId;
  shop: boolean;
  json: boolean;
  /** Optional Lamp Tier (1..10). Default 1 (zero-drift baseline; Lamp 7-10 enables high-lamp Boss variants). */
  lampTier?: number;
  /** Optional Arena Map ID ('courtyard' | 'winding_pavilion'). Default 'courtyard' (zero-drift baseline). */
  arenaMapId?: ArenaMapId;
}

/**
 * Build compact `CombatRunModifiers` for headless simulator runs at `lampTier` (1..10).
 * Lamp 1 returns `undefined`; Lamp 2-6 keeps `bossHighLampVariant` unset (zero drift);
 * Lamp 7-10 enables `bossHighLampVariant: true` alongside §20.5 Boss HP/damage/cadence floors.
 */
export function buildSimRunnerLampRunModifiers(
  lampTier: number,
): CombatRunModifiers | undefined {
  const clamped = clampLampTier(lampTier);
  if (clamped <= 1) return undefined;
  const lamp = getCumulativeLampTierModifiers(clamped);
  const lampBossMods = resolveLampBossModifiers(
    clamped,
    lamp.bossHpMult,
    lamp.bossDamageMult,
  );
  const mods: CombatRunModifiers = {};
  let hasAny = false;
  if (lamp.eliteSpawnRateDelta > 0) {
    mods.eliteSpawnRateDelta = lamp.eliteSpawnRateDelta;
    hasAny = true;
  }
  if (lamp.dualAffixEliteRate > 0) {
    mods.dualAffixEliteRate = lamp.dualAffixEliteRate;
    hasAny = true;
  }
  if (lamp.enemyMoveSpeedMult !== 1) {
    mods.enemyMoveSpeedMult = lamp.enemyMoveSpeedMult;
    hasAny = true;
  }
  if (lamp.enemyProjectileSpeedMult !== 1) {
    mods.enemyProjectileSpeedMult = lamp.enemyProjectileSpeedMult;
    hasAny = true;
  }
  if (lamp.enemyHpNightGrowthFactor !== ENEMY_HP_NIGHT_BASE) {
    mods.enemyHpNightGrowthFactor = lamp.enemyHpNightGrowthFactor;
    hasAny = true;
  }
  if (lampBossMods.bossHpMult !== 1) {
    mods.bossHpMult = lampBossMods.bossHpMult;
    hasAny = true;
  }
  if (lampBossMods.bossDamageMult !== 1) {
    mods.bossDamageMult = lampBossMods.bossDamageMult;
    hasAny = true;
  }
  if (lampBossMods.bossHighLampVariant) {
    mods.bossHighLampVariant = true;
    hasAny = true;
  }
  if (lamp.bossAttackRateMult !== 1) {
    mods.bossAttackRateMult = lamp.bossAttackRateMult;
    hasAny = true;
  }
  if (lamp.bossPhase3SpeedMult !== 1) {
    mods.bossPhase3SpeedMult = lamp.bossPhase3SpeedMult;
    hasAny = true;
  }
  return hasAny ? mods : undefined;
}

export interface PolicySummary {
  policy: BotPolicyName;
  runs: number;
  targetNights: number;
  shopEnabled: boolean;
  wins: number;
  winRatePct: number;
  avgSurvivalNight: number;
  avgKills: number;
  avgInkDrops: number;
  avgInkSpent: number;
  avgWicksAcquired: number;
  avgShopPurchases: number;
  avgWeaponsEquipped: number;
  avgWeaponMerges: number;
  avgFinalHp: number;
  avgDashes: number;
  totalCasts: number;
  totalDrawn: number;
  totalBurnedOut: number;
  totalDamage: number;
  totalSpellDamage: number;
  totalWeaponDamage: number;
  /** Average total damage dealt (weapons + spells) per full night survived. */
  avgDmgPerNight: number;
  /** Average spell damage (`isSpell === true`) dealt per full night survived. */
  avgSpellDmgPerNight: number;
  /** Average weapon damage (`isSpell === false`) dealt per full night survived. */
  avgWeaponDmgPerNight: number;
  /** Percentage of total damage contributed by spells. */
  spellDmgSharePct: number;
  /** Average spells cast per full night survived (GDD §6 acceptance target: 6–10). */
  avgCastsPerNight: number;
  /** Burned-out cards divided by total drawn cards in [0, 1] (acceptance target: < 0.25). */
  burnoutRatio: number;
  /** Share of casts that were `high_card` in [0, 100] (target: clearly < 50%). */
  highCardPct: number;
  /** Share of casts that were real poker hands (`pair` or better) in [0, 100]. */
  realPokerPct: number;
  /** Avg seconds from latest hand change / cooldown ready until `spell_cast` fires (target: <= 2.0s). */
  avgSelectToCastSec: number;
  /** Avg seconds between consecutive casts within the same night. */
  avgInterCastSec: number;
  handTypeCounts: Record<HandType, number>;
  /** Distribution of primary elements (non-fusion casts) and fusions cast (sum === totalCasts). */
  elementCounts: Record<CastElementKey, number>;
  /** Shop purchase counts per weapon ID across all runs (for M1.2/M3 pick-rate analysis). */
  weaponPickCounts: Record<WeaponId, number>;
  /** Combat `weapon_fired` counts per weapon ID across all runs. */
  weaponFireCounts: Record<WeaponId, number>;
  /** Shop purchase counts per wick ID across all runs (full 40-wick pool coverage). */
  wickPickCounts: Record<string, number>;
  /** Shop purchase counts per stat item ID across all runs (Night Market item pool coverage). */
  itemPickCounts: Record<string, number>;
  /** Shop purchase counts per specialized card pack ID across all runs (6-pack pool coverage). */
  cardPackPickCounts: Record<string, number>;
  /** Shop purchase counts per manual scroll variant ID across all runs (5-manual pool coverage). */
  manualPackPickCounts: Record<string, number>;
  /** Average Night Market deck-editing services (seal / incinerate / dye) used per run. */
  avgDeckServicesUsed: number;
  msPerRun: number;
  totalRuntimeMs: number;
  nightSurvivalPct: number[];
  /** Number of runs that entered each night (index i = Night i + 1). */
  nightReachedCounts: number[];
  /** Average end-of-night remaining HP among runs that cleared Night i + 1 (null if 0 cleared). */
  nightEndHpAvg: (number | null)[];
  /** Average non-dodged player damage taken during Night i + 1 among runs entering it (null if 0 entered). */
  nightDmgTakenAvg: (number | null)[];
}

const VALID_WALKERS: ReadonlySet<WalkerId> = new Set<WalkerId>([
  'lantern_bearer',
  'book_burner',
  'frost_wanderer',
  'thunder_disciple',
  'faceless_actor',
  'gambler',
  'formation_master',
]);

const MAX_TICKS_PER_NIGHT_GUARD = 60 * 120; // safety guard: 120s per night max

function createEmptyHandTypeCounts(): Record<HandType, number> {
  return {
    high_card: 0,
    pair: 0,
    two_pair: 0,
    three_of_a_kind: 0,
    straight: 0,
    flush: 0,
    full_house: 0,
    four_of_a_kind: 0,
    straight_flush: 0,
    five_of_a_kind: 0,
  };
}

function createEmptyElementCounts(): Record<CastElementKey, number> {
  return {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
    ember_frost: 0,
    ember_thunder: 0,
    ember_shadow: 0,
    frost_thunder: 0,
    frost_shadow: 0,
    thunder_shadow: 0,
  };
}

function createEmptyWeaponCounts(): Record<WeaponId, number> {
  return {
    brush_edge: 0,
    talisman_dart: 0,
    lantern_flame: 0,
    ink_bolt: 0,
    bronze_bell: 0,
    paper_umbrella: 0,
    abacus_bead: 0,
    incense_burner: 0,
  };
}

/**
 * Execute `runs` deterministic headless runs for a single BotPolicy using streaming O(1)
 * aggregation (zero per-tick logs or historical snapshots retained in memory).
 */
export function runPolicySimulation(
  policy: BotPolicy,
  config: Pick<SimRunnerConfig, 'runs' | 'nights' | 'seedPrefix' | 'walkerId'> & {
    shop?: boolean;
    lampTier?: number;
    arenaMapId?: ArenaMapId;
  },
): PolicySummary {
  const { runs, nights, seedPrefix, walkerId } = config;
  const shopEnabled = config.shop ?? nights > 1;
  const lampTier =
    config.lampTier !== undefined ? clampLampTier(config.lampTier) : 1;
  const lampRunModifiers = buildSimRunnerLampRunModifiers(lampTier);
  const simMetaSave =
    lampTier > 1 ? createDefaultMetaSave('2026-12-01T00:00:00.000Z') : null;
  const nightSurvivalCounts = new Uint32Array(nights);
  const nightReachedCounts = new Uint32Array(nights);
  const nightEndHpSum = new Float64Array(nights);
  const nightDmgTakenSum = new Float64Array(nights);
  const handTypeCounts = createEmptyHandTypeCounts();
  const elementCounts = createEmptyElementCounts();
  const weaponPickCounts = createEmptyWeaponCounts();
  const weaponFireCounts = createEmptyWeaponCounts();
  const wickPickCounts: Record<string, number> = {};
  const itemPickCounts: Record<string, number> = {};
  const cardPackPickCounts: Record<string, number> = {};
  const manualPackPickCounts: Record<string, number> = {};

  let wins = 0;
  let sumSurvivalNight = 0;
  let sumKills = 0;
  let sumInkDrops = 0;
  let sumInkSpent = 0;
  let sumWicksAcquired = 0;
  let sumShopPurchases = 0;
  let sumDeckServicesUsed = 0;
  let sumWeaponsEquipped = 0;
  let sumWeaponMerges = 0;
  let sumFinalHp = 0;
  let sumDashes = 0;
  let totalCasts = 0;
  let totalDrawn = 0;
  let totalBurnedOut = 0;
  let totalDamage = 0;
  let totalSpellDamage = 0;
  let totalWeaponDamage = 0;
  let sumSelectToCastSec = 0;
  let selectToCastSamples = 0;
  let sumInterCastSec = 0;
  let interCastSamples = 0;

  const tStart = performance.now();

  for (let runIdx = 0; runIdx < runs; runIdx++) {
    // Paired seeds across policies eliminate Monte Carlo variance when comparing strategies
    const seed = `${seedPrefix}-${runIdx}`;
    policy.reset?.();

    let dashesUsed = 0;
    let drawnInRun = 0;
    let burnedInRun = 0;
    let castsInRun = 0;
    let damageInRun = 0;
    let spellDamageInRun = 0;
    let weaponDamageInRun = 0;
    let playerDmgTakenThisNight = 0;

    // Per-night latency tracking (reset on each night start)
    let lastHandChangeTick = 0;
    let cooldownReadyTick = 0;
    let wasOnCooldown = false;
    let lastCastTickInNight = -1;

    const resetNightCastTimers = (startTick: number): void => {
      lastHandChangeTick = startTick;
      cooldownReadyTick = startTick;
      wasOnCooldown = false;
      lastCastTickInNight = -1;
      playerDmgTakenThisNight = 0;
    };

    // Shared event bus captures opening 5-card draw, auto-draws, burnouts, dashes, weapon fires, damage & casts with zero allocations
    const bus = new SimEventBus();
    bus.on('player_dashed', () => {
      dashesUsed += 1;
    });
    bus.on('player_damaged', (ev) => {
      if (!ev.dodged) {
        playerDmgTakenThisNight += ev.amount;
      }
    });
    bus.on('weapon_fired', (ev) => {
      weaponFireCounts[ev.weaponId] += 1;
    });
    bus.on('damage_dealt', (ev) => {
      damageInRun += ev.amount;
      if (ev.isSpell === true) {
        spellDamageInRun += ev.amount;
      } else {
        weaponDamageInRun += ev.amount;
      }
    });
    bus.on('card_drawn', (ev) => {
      drawnInRun += 1;
      lastHandChangeTick = ev.tick;
    });
    bus.on('card_burned_out', (ev) => {
      burnedInRun += 1;
      lastHandChangeTick = ev.tick;
    });
    bus.on('spell_cast', (ev) => {
      castsInRun += 1;
      handTypeCounts[ev.breakdown.handType] += 1;
      const key: CastElementKey = ev.breakdown.fusionType ?? ev.breakdown.primaryElement;
      elementCounts[key] += 1;

      const readyTick = Math.max(lastHandChangeTick, cooldownReadyTick);
      const decisionTicks = Math.max(0, ev.tick - readyTick);
      sumSelectToCastSec += decisionTicks * FIXED_DT;
      selectToCastSamples += 1;

      if (lastCastTickInNight >= 0) {
        sumInterCastSec += Math.max(0, ev.tick - lastCastTickInNight) * FIXED_DT;
        interCastSamples += 1;
      }
      lastCastTickInNight = ev.tick;
    });

    let nightsCleared = 0;
    let failedNightProgress = 0;
    let killsInRun = 0;
    let finalInkInRun = 0;
    let finalHpInRun = 0;
    let defeated = false;
    let inkSpentInRun = 0;
    let wicksAcquiredInRun = 0;
    let shopPurchasesInRun = 0;
    let deckServicesUsedInRun = 0;
    let weaponMergesInRun = 0;

    // Single CombatSim instance per run preserves wick stacks, hook counters, banked ink
    // (miser_lamp & settleNightEndEconomy), shattered glaze removals, and gambler temp wicks across nights.
    const shopRng = shopEnabled ? new SeededRng(`${seed}-shop`) : null;
    const lampSessionSetup =
      lampTier > 1 && simMetaSave
        ? createRunSessionSetup({
            walkerId,
            lampTier,
            seed,
            save: simMetaSave,
            wickPoolMode: 'full',
            unlockAllOverride: true,
            tutorialOpening: false,
          })
        : null;
    const initialShopPlayer = lampSessionSetup
      ? lampSessionSetup.initialPlayer
      : createInitialShopPlayer(walkerId, 0);
    const sim = new CombatSim(
      {
        seed,
        walkerId,
        startingStats: initialShopPlayer.stats,
        startingWeapons: createStarterWeapons(),
        ...(lampSessionSetup && lampSessionSetup.lampModifiers.startingWetInkCards > 0
          ? { startingDeck: lampSessionSetup.initialDeck }
          : {}),
        ...(lampSessionSetup?.initialPlayer.extraStatModifiers
          ? { extraStatModifiers: lampSessionSetup.initialPlayer.extraStatModifiers }
          : {}),
        ...(lampRunModifiers ? { runModifiers: lampRunModifiers } : {}),
        ...(config.arenaMapId && config.arenaMapId !== 'courtyard'
          ? { arenaMapId: config.arenaMapId }
          : {}),
      },
      bus,
    );
    bus.clear();
    resetNightCastTimers(sim.getTick());

    while (nightsCleared < nights) {
      let nightTicks = 0;
      while (
        sim.getPhase() === 'combat' &&
        nightTicks < MAX_TICKS_PER_NIGHT_GUARD
      ) {
        sim.step(policy.decide(sim));
        nightTicks += 1;

        const onCooldown = sim.getCardEngine().getCastCooldownRemaining() > 0;
        if (wasOnCooldown && !onCooldown) {
          cooldownReadyTick = sim.getTick();
        }
        wasOnCooldown = onCooldown;

        if ((nightTicks & 127) === 0) {
          bus.clear();
        }
      }
      bus.clear();

      const nightIdx = nightsCleared;
      nightReachedCounts[nightIdx] += 1;
      nightDmgTakenSum[nightIdx] += playerDmgTakenThisNight;

      const snap = sim.getSnapshot();
      finalHpInRun = snap.player.hp;

      if (snap.phase === 'shop' || snap.phase === 'victory') {
        nightsCleared += 1;
        nightSurvivalCounts[nightIdx] += 1;
        nightEndHpSum[nightIdx] += snap.player.hp;

        // Only enter night shop when phase === 'shop' (never run an extra shop pass after Night 20 victory)
        if (snap.phase === 'shop') {
          if (shopEnabled) {
            const shopPlayer = sim.getShopPlayerSnapshot();
            const shopRes = runGreedyNightShop(
              snap.night,
              shopPlayer,
              policy.name,
              shopRng!,
              lampSessionSetup?.shopConfig,
            );
            sim.applyShopSnapshot(shopRes.player);
            inkSpentInRun += shopRes.inkSpent;
            wicksAcquiredInRun += shopRes.wicksAcquired;
            weaponMergesInRun += shopRes.weaponMerges;
            for (let w = 0; w < shopRes.weaponsPurchasedIds.length; w++) {
              weaponPickCounts[shopRes.weaponsPurchasedIds[w]] += 1;
            }
            for (let wi = 0; wi < shopRes.wicksPurchasedIds.length; wi++) {
              const wid = shopRes.wicksPurchasedIds[wi];
              wickPickCounts[wid] = (wickPickCounts[wid] ?? 0) + 1;
            }
            for (let ii = 0; ii < shopRes.itemsPurchasedIds.length; ii++) {
              const iid = shopRes.itemsPurchasedIds[ii];
              itemPickCounts[iid] = (itemPickCounts[iid] ?? 0) + 1;
            }
            for (let pi = 0; pi < shopRes.cardPacksPurchasedIds.length; pi++) {
              const pid = shopRes.cardPacksPurchasedIds[pi];
              cardPackPickCounts[pid] = (cardPackPickCounts[pid] ?? 0) + 1;
            }
            for (let mi = 0; mi < shopRes.manualPacksPurchasedIds.length; mi++) {
              const mid = shopRes.manualPacksPurchasedIds[mi];
              manualPackPickCounts[mid] = (manualPackPickCounts[mid] ?? 0) + 1;
            }
            deckServicesUsedInRun += shopRes.deckServicesUsed;
            shopPurchasesInRun +=
              shopRes.wicksAcquired +
              shopRes.weaponsBought +
              shopRes.itemsBought +
              shopRes.manualsBought +
              shopRes.cardsAdded;
          }
          if (nightsCleared < nights) {
            sim.startNextNight();
            bus.clear();
            resetNightCastTimers(sim.getTick());
          } else {
            break;
          }
        } else {
          break;
        }
      } else {
        const dur = snap.nightDurationSec > 0 ? snap.nightDurationSec : 1;
        failedNightProgress = Math.max(
          0,
          Math.min(1, 1 - snap.nightTimeRemaining / dur),
        );
        defeated = true;
        break;
      }
    }

    const finalSnap = sim.getSnapshot();
    killsInRun = finalSnap.killsThisRun;
    finalInkInRun = finalSnap.inkDrops;
    sumInkSpent += inkSpentInRun;
    sumWicksAcquired += wicksAcquiredInRun;
    sumShopPurchases += shopPurchasesInRun;
    sumDeckServicesUsed += deckServicesUsedInRun;
    sumWeaponsEquipped += finalSnap.player.weapons.length;
    sumWeaponMerges += weaponMergesInRun;
    if (finalSnap.phase === 'defeat') defeated = true;

    const survivedAll = nightsCleared >= nights && !defeated;
    if (survivedAll) {
      wins += 1;
    }

    const survivalNight = survivedAll ? nights : nightsCleared + failedNightProgress;
    sumSurvivalNight += survivalNight;
    sumKills += killsInRun;
    sumInkDrops += finalInkInRun;
    sumFinalHp += finalHpInRun;
    sumDashes += dashesUsed;
    totalCasts += castsInRun;
    totalDrawn += drawnInRun;
    totalBurnedOut += burnedInRun;
    totalDamage += damageInRun;
    totalSpellDamage += spellDamageInRun;
    totalWeaponDamage += weaponDamageInRun;
  }

  const totalRuntimeMs = performance.now() - tStart;
  const denom = Math.max(1, runs);
  const nightSurvivalPct: number[] = [];
  const nightReachedArr: number[] = [];
  const nightEndHpAvg: (number | null)[] = [];
  const nightDmgTakenAvg: (number | null)[] = [];
  for (let i = 0; i < nights; i++) {
    const survived = nightSurvivalCounts[i];
    const reached = nightReachedCounts[i];
    nightSurvivalPct.push((survived / denom) * 100);
    nightReachedArr.push(reached);
    nightEndHpAvg.push(survived > 0 ? nightEndHpSum[i] / survived : null);
    nightDmgTakenAvg.push(reached > 0 ? nightDmgTakenSum[i] / reached : null);
  }

  const highCardPct = totalCasts > 0 ? (handTypeCounts.high_card / totalCasts) * 100 : 0;
  const realPokerPct = totalCasts > 0 ? 100 - highCardPct : 0;
  const avgSelectToCastSec =
    selectToCastSamples > 0 ? sumSelectToCastSec / selectToCastSamples : 0;
  const avgInterCastSec =
    interCastSamples > 0 ? sumInterCastSec / interCastSamples : 0;
  const avgDmgPerNight = sumSurvivalNight > 0 ? totalDamage / sumSurvivalNight : 0;
  const avgSpellDmgPerNight = sumSurvivalNight > 0 ? totalSpellDamage / sumSurvivalNight : 0;
  const avgWeaponDmgPerNight = sumSurvivalNight > 0 ? totalWeaponDamage / sumSurvivalNight : 0;
  const spellDmgSharePct = totalDamage > 0 ? (totalSpellDamage / totalDamage) * 100 : 0;

  return {
    policy: policy.name,
    runs,
    targetNights: nights,
    shopEnabled,
    wins,
    winRatePct: (wins / denom) * 100,
    avgSurvivalNight: sumSurvivalNight / denom,
    avgKills: sumKills / denom,
    avgInkDrops: sumInkDrops / denom,
    avgInkSpent: sumInkSpent / denom,
    avgWicksAcquired: sumWicksAcquired / denom,
    avgShopPurchases: sumShopPurchases / denom,
    avgWeaponsEquipped: sumWeaponsEquipped / denom,
    avgWeaponMerges: sumWeaponMerges / denom,
    avgFinalHp: sumFinalHp / denom,
    avgDashes: sumDashes / denom,
    totalCasts,
    totalDrawn,
    totalBurnedOut,
    totalDamage,
    totalSpellDamage,
    totalWeaponDamage,
    avgDmgPerNight,
    avgSpellDmgPerNight,
    avgWeaponDmgPerNight,
    spellDmgSharePct,
    avgCastsPerNight: sumSurvivalNight > 0 ? totalCasts / sumSurvivalNight : 0,
    burnoutRatio: totalDrawn > 0 ? totalBurnedOut / totalDrawn : 0,
    highCardPct,
    realPokerPct,
    avgSelectToCastSec,
    avgInterCastSec,
    handTypeCounts,
    elementCounts,
    weaponPickCounts,
    weaponFireCounts,
    wickPickCounts,
    itemPickCounts,
    cardPackPickCounts,
    manualPackPickCounts,
    avgDeckServicesUsed: sumDeckServicesUsed / denom,
    msPerRun: totalRuntimeMs / denom,
    totalRuntimeMs,
    nightSurvivalPct,
    nightReachedCounts: nightReachedArr,
    nightEndHpAvg,
    nightDmgTakenAvg,
  };
}

export function runBatchSimulation(config: SimRunnerConfig): PolicySummary[] {
  const summaries: PolicySummary[] = [];
  for (const name of config.policies) {
    const policy = createBotPolicy(name);
    summaries.push(runPolicySimulation(policy, config));
  }
  return summaries;
}

function formatElementDistribution(s: PolicySummary): string {
  if (s.totalCasts === 0) return '(none)';
  const primaries = ELEMENTS.map(
    (el) => `${el}:${((s.elementCounts[el] / s.totalCasts) * 100).toFixed(1)}%`,
  ).join(' ');

  let fusionTotal = 0;
  const fusionParts: string[] = [];
  for (const f of ALL_FUSION_TYPES) {
    const c = s.elementCounts[f];
    fusionTotal += c;
    if (c > 0) {
      fusionParts.push(`${f}:${((c / s.totalCasts) * 100).toFixed(1)}%`);
    }
  }
  const fusionPct = ((fusionTotal / s.totalCasts) * 100).toFixed(1);
  return fusionParts.length > 0
    ? `${primaries} | fusions:${fusionPct}% (${fusionParts.join(' ')})`
    : `${primaries} | fusions:0.0%`;
}

export function formatSummaryTable(
  config: SimRunnerConfig,
  summaries: readonly PolicySummary[],
): string {
  const lines: string[] = [];
  lines.push('');
  lines.push('Inkwick Headless Balance Simulator');
  lines.push(
    `Config: runs=${config.runs} | nights=${config.nights} | lamp=${config.lampTier ?? 1} | map=${config.arenaMapId ?? 'courtyard'} | shop=${config.shop ? 'on' : 'off'} | walker=${config.walkerId} | seedPrefix=${config.seedPrefix}`,
  );
  lines.push(
    'Acceptance targets (GDD §6): Casts/Night 6-10 | HighCard <50% | Burnout <25% | Decision <=2.0s',
  );
  lines.push('');

  if (config.shop) {
    lines.push(
      '| Policy     | Win %  | Night | Dmg/N   | SpellDmg/N | Casts/N | HighCard | Poker % | Burnout | Decide | Kills |   Ink | Spent | Wicks |    HP | ms/run |',
    );
    lines.push(
      '|------------|-------:|------:|--------:|-----------:|--------:|---------:|--------:|--------:|-------:|------:|------:|------:|------:|------:|-------:|',
    );
    for (const s of summaries) {
      lines.push(
        `| ${s.policy.padEnd(10)} | ${s.winRatePct.toFixed(1).padStart(5)}% | ${s.avgSurvivalNight
          .toFixed(2)
          .padStart(5)} | ${s.avgDmgPerNight.toFixed(0).padStart(7)} | ${s.avgSpellDmgPerNight
          .toFixed(0)
          .padStart(10)} | ${s.avgCastsPerNight.toFixed(2).padStart(7)} | ${s.highCardPct
          .toFixed(1)
          .padStart(7)}% | ${s.realPokerPct.toFixed(1).padStart(6)}% | ${(
          s.burnoutRatio * 100
        )
          .toFixed(1)
          .padStart(6)}% | ${s.avgSelectToCastSec.toFixed(2).padStart(5)}s | ${s.avgKills
          .toFixed(1)
          .padStart(5)} | ${s.avgInkDrops.toFixed(1).padStart(5)} | ${s.avgInkSpent
          .toFixed(1)
          .padStart(5)} | ${s.avgWicksAcquired.toFixed(2).padStart(5)} | ${s.avgFinalHp
          .toFixed(1)
          .padStart(5)} | ${s.msPerRun.toFixed(2).padStart(6)} |`,
      );
    }
  } else {
    lines.push(
      '| Policy     | Win %  | Night | Dmg/N   | SpellDmg/N | Casts/N | HighCard | Poker % | Burnout | Decide | InterCast | Kills |   Ink |    HP | ms/run |',
    );
    lines.push(
      '|------------|-------:|------:|--------:|-----------:|--------:|---------:|--------:|--------:|-------:|----------:|------:|------:|------:|-------:|',
    );
    for (const s of summaries) {
      lines.push(
        `| ${s.policy.padEnd(10)} | ${s.winRatePct.toFixed(1).padStart(5)}% | ${s.avgSurvivalNight
          .toFixed(2)
          .padStart(5)} | ${s.avgDmgPerNight.toFixed(0).padStart(7)} | ${s.avgSpellDmgPerNight
          .toFixed(0)
          .padStart(10)} | ${s.avgCastsPerNight.toFixed(2).padStart(7)} | ${s.highCardPct
          .toFixed(1)
          .padStart(7)}% | ${s.realPokerPct.toFixed(1).padStart(6)}% | ${(
          s.burnoutRatio * 100
        )
          .toFixed(1)
          .padStart(6)}% | ${s.avgSelectToCastSec.toFixed(2).padStart(5)}s | ${s.avgInterCastSec
          .toFixed(2)
          .padStart(8)}s | ${s.avgKills.toFixed(1).padStart(5)} | ${s.avgInkDrops
          .toFixed(1)
          .padStart(5)} | ${s.avgFinalHp.toFixed(1).padStart(5)} | ${s.msPerRun
          .toFixed(2)
          .padStart(6)} |`,
      );
    }
  }

  // Full 10-hand-type distribution table
  lines.push('');
  lines.push('Spell Hand Distribution (% of casts):');
  lines.push(
    '| Policy     | high_card |  pair | two_pair | trips | straight | flush | full_house | quads | str_flush | five_kind |',
  );
  lines.push(
    '|------------|----------:|------:|---------:|------:|---------:|------:|-----------:|------:|----------:|----------:|',
  );
  for (const s of summaries) {
    const pct = (ht: HandType) =>
      s.totalCasts > 0 ? `${((s.handTypeCounts[ht] / s.totalCasts) * 100).toFixed(1)}%` : '0.0%';
    lines.push(
      `| ${s.policy.padEnd(10)} | ${pct('high_card').padStart(9)} | ${pct('pair').padStart(5)} | ${pct(
        'two_pair',
      ).padStart(8)} | ${pct('three_of_a_kind').padStart(5)} | ${pct('straight').padStart(
        8,
      )} | ${pct('flush').padStart(5)} | ${pct('full_house').padStart(10)} | ${pct(
        'four_of_a_kind',
      ).padStart(5)} | ${pct('straight_flush').padStart(9)} | ${pct('five_of_a_kind').padStart(
        9,
      )} |`,
    );
  }

  lines.push('');
  lines.push('Spell Element & Fusion Distribution:');
  for (const s of summaries) {
    lines.push(`  ${s.policy.padEnd(10)} ${formatElementDistribution(s)}`);
  }

  if (config.shop) {
    lines.push('');
    lines.push('Weapon Shop Picks & Merges:');
    for (const s of summaries) {
      let totalPicks = 0;
      for (const wid of ALL_WEAPON_IDS) {
        totalPicks += s.weaponPickCounts[wid];
      }
      const picksText =
        totalPicks > 0
          ? ALL_WEAPON_IDS.filter((wid) => s.weaponPickCounts[wid] > 0)
              .sort((a, b) => s.weaponPickCounts[b] - s.weaponPickCounts[a])
              .map((wid) => `${wid}:${s.weaponPickCounts[wid]}`)
              .join(' ')
          : '(none)';
      lines.push(
        `  ${s.policy.padEnd(10)} slots:${s.avgWeaponsEquipped.toFixed(1)} merges:${s.avgWeaponMerges.toFixed(2)}/run | ${picksText}`,
      );
    }

    lines.push('');
    lines.push('Night Market Pool Coverage:');
    const compareAscii = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    for (const s of summaries) {
      const wickEntries = Object.entries(s.wickPickCounts).sort(
        (a, b) => b[1] - a[1] || compareAscii(a[0], b[0]),
      );
      const itemEntries = Object.entries(s.itemPickCounts).sort(
        (a, b) => b[1] - a[1] || compareAscii(a[0], b[0]),
      );
      const packEntries = Object.entries(s.cardPackPickCounts).sort(
        (a, b) => b[1] - a[1] || compareAscii(a[0], b[0]),
      );
      const manualEntries = Object.entries(s.manualPackPickCounts).sort(
        (a, b) => b[1] - a[1] || compareAscii(a[0], b[0]),
      );
      const topItems =
        itemEntries.length > 0
          ? itemEntries
              .slice(0, 6)
              .map(([id, cnt]) => `${id}:${cnt}`)
              .join(' ')
          : '(none)';
      lines.push(
        `  ${s.policy.padEnd(10)} distinctWicks:${wickEntries.length} distinctItems:${itemEntries.length} distinctPacks:${packEntries.length} distinctManuals:${manualEntries.length} deckSvc:${s.avgDeckServicesUsed.toFixed(2)}/run | topItems: ${topItems}`,
      );
    }
  }

  if (config.nights > 1) {
    lines.push('');
    lines.push('Night Survival Curve & HP Telemetry (* = Boss Night):');
    const colSpecs = summaries.map((s) => ({
      survHeader: `${s.policy} Surv%`,
      hpHeader: `${s.policy} EndHP`,
      dmgHeader: `${s.policy} DmgTkn`,
    }));
    const headerCells = ['Night '];
    const sepCells = ['-----:'];
    for (const c of colSpecs) {
      headerCells.push(c.survHeader, c.hpHeader, c.dmgHeader);
      sepCells.push(
        `${'-'.repeat(Math.max(6, c.survHeader.length - 1))}:`,
        `${'-'.repeat(Math.max(6, c.hpHeader.length - 1))}:`,
        `${'-'.repeat(Math.max(6, c.dmgHeader.length - 1))}:`,
      );
    }
    lines.push(`| ${headerCells.join(' | ')} |`);
    lines.push(`| ${sepCells.join(' | ')} |`);

    for (let i = 0; i < config.nights; i++) {
      const nightNum = i + 1;
      const nightLabel = `${isBossNightNumber(nightNum) ? `N${nightNum}*` : `N${nightNum}`}`.padStart(6);
      const rowCells = [nightLabel];
      for (let p = 0; p < summaries.length; p++) {
        const s = summaries[p];
        const c = colSpecs[p];
        const survText = `${s.nightSurvivalPct[i].toFixed(1)}%`.padStart(
          Math.max(7, c.survHeader.length),
        );
        const endHp = s.nightEndHpAvg[i];
        const hpText = (endHp === null ? '—' : endHp.toFixed(1)).padStart(
          Math.max(7, c.hpHeader.length),
        );
        const dmgTkn = s.nightDmgTakenAvg[i];
        const dmgText = (dmgTkn === null ? '—' : dmgTkn.toFixed(1)).padStart(
          Math.max(7, c.dmgHeader.length),
        );
        rowCells.push(survText, hpText, dmgText);
      }
      lines.push(`| ${rowCells.join(' | ')} |`);
    }

    const avgCells = ['Avg   '];
    for (let p = 0; p < summaries.length; p++) {
      const s = summaries[p];
      const c = colSpecs[p];
      avgCells.push(
        `${s.winRatePct.toFixed(1)}%`.padStart(Math.max(7, c.survHeader.length)),
        `${s.avgFinalHp.toFixed(1)}`.padStart(Math.max(7, c.hpHeader.length)),
        `${s.avgSurvivalNight.toFixed(2)}N`.padStart(Math.max(7, c.dmgHeader.length)),
      );
    }
    lines.push(`| ${avgCells.join(' | ')} |`);
    lines.push(
      '*(EndHP = avg remaining HP of runs clearing that night; DmgTkn = avg non-dodged damage taken by runs entering that night; Avg row shows Win% / FinalHP / AvgSurvivalNight)*',
    );
  }

  const totalMs = summaries.reduce((acc, s) => acc + s.totalRuntimeMs, 0);
  const totalRuns = summaries.reduce((acc, s) => acc + s.runs, 0);
  lines.push('');
  lines.push(
    `Total: ${totalRuns} runs in ${totalMs.toFixed(1)} ms (${(totalMs / Math.max(1, totalRuns)).toFixed(2)} ms/run avg)`,
  );
  lines.push('');
  return lines.join('\n');
}

function printHelp(): void {
  console.log(`Usage: npx.cmd tsx tools/sim/simRunner.ts [options]

Options:
  --runs <N>          Runs per policy (default: 30)
  --nights <N>        Target nights per run, 1..${MAX_NIGHTS} (default: 1)
  --policy <list>     Bot policy (or comma list): ${BOT_POLICY_NAMES.join(' | ')} | all (default: all)
  --seed-prefix <s>   Seed prefix for deterministic paired runs (default: m1)
  --walker <id>       Walker ID (default: lantern_bearer)
  --lamp <1..10>      Lamp Tier difficulty 1..10 (default: 1; Lamp 7-10 enables high-lamp Boss variants)
  --map <id>          Arena Map ID: ${ALL_ARENA_MAP_IDS.join(' | ')} (default: courtyard)
  --shop              Enable greedy ShopEngine pass after cleared nights (default: on when nights > 1)
  --no-shop           Disable ShopEngine pass even when nights > 1
  --json              Output JSON instead of formatted table
  --help              Show this help message
`);
}

function parseCliArgs(argv: readonly string[]): SimRunnerConfig | null {
  let runs = 30;
  let nights = 1;
  let policies: readonly BotPolicyName[] = BOT_POLICY_NAMES;
  let seedPrefix = 'm1';
  let walkerId: WalkerId = 'lantern_bearer';
  let lampTier: number | undefined;
  let arenaMapId: ArenaMapId | undefined;
  let shopExplicit: boolean | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      printHelp();
      return null;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--shop') {
      shopExplicit = true;
      continue;
    }
    if (arg === '--no-shop') {
      shopExplicit = false;
      continue;
    }

    const next = argv[i + 1];
    if (next === undefined) {
      throw new Error(`Missing value for option "${arg}"`);
    }

    if (arg === '--runs') {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`--runs must be a positive integer, got "${next}"`);
      }
      runs = parsed;
      i += 1;
    } else if (arg === '--nights') {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_NIGHTS) {
        throw new Error(`--nights must be an integer in 1..${MAX_NIGHTS}, got "${next}"`);
      }
      nights = parsed;
      i += 1;
    } else if (arg === '--policy') {
      if (next === 'all') {
        policies = BOT_POLICY_NAMES;
      } else {
        const parts = next
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p.length > 0);
        const resolved: BotPolicyName[] = [];
        for (const part of parts) {
          const normalized = part === 'poker_kite' ? 'patient' : part;
          if (!BOT_POLICY_NAMES.includes(normalized as BotPolicyName)) {
            throw new Error(
              `Unknown --policy "${part}". Expected one of: ${BOT_POLICY_NAMES.join(', ')}, all`,
            );
          }
          if (!resolved.includes(normalized as BotPolicyName)) {
            resolved.push(normalized as BotPolicyName);
          }
        }
        if (resolved.length === 0) {
          throw new Error('--policy must specify at least one policy');
        }
        policies = resolved;
      }
      i += 1;
    } else if (arg === '--seed-prefix') {
      if (next.length === 0) {
        throw new Error('--seed-prefix must be non-empty');
      }
      seedPrefix = next;
      i += 1;
    } else if (arg === '--walker') {
      if (!VALID_WALKERS.has(next as WalkerId)) {
        throw new Error(`Unknown --walker "${next}"`);
      }
      walkerId = next as WalkerId;
      i += 1;
    } else if (arg === '--lamp' || arg === '--lamp-tier') {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
        throw new Error(`${arg} must be an integer in 1..10, got "${next}"`);
      }
      lampTier = parsed;
      i += 1;
    } else if (arg === '--map' || arg === '--arena-map') {
      if (!isValidArenaMapId(next)) {
        throw new Error(`Unknown ${arg} "${next}". Expected: ${ALL_ARENA_MAP_IDS.join(' | ')}`);
      }
      arenaMapId = next;
      i += 1;
    } else {
      throw new Error(`Unknown CLI argument "${arg}". Run with --help for usage.`);
    }
  }

  const shop = shopExplicit ?? nights > 1;
  return {
    runs,
    nights,
    policies,
    seedPrefix,
    walkerId,
    shop,
    json,
    ...(lampTier !== undefined ? { lampTier } : {}),
    ...(arenaMapId !== undefined ? { arenaMapId } : {}),
  };
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const lhs = resolve(entry);
  const rhs = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32'
    ? lhs.toLowerCase() === rhs.toLowerCase()
    : lhs === rhs;
}

if (isDirectEntry()) {
  try {
    const config = parseCliArgs(process.argv.slice(2));
    if (config) {
      const summaries = runBatchSimulation(config);
      if (config.json) {
        console.log(JSON.stringify({ config, summaries }, null, 2));
      } else {
        console.log(formatSummaryTable(config, summaries));
      }
    }
  } catch (err) {
    console.error(`simRunner error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
