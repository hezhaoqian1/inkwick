import { FUSION_META } from '../data';
import {
  ELEMENT_COLORS,
  PALETTE,
  type ElementType,
  type FusionType,
  type HandType,
  type ScoreBreakdown,
} from '../sim/contracts';

/** Reserved cinnabar fill color for Ember spells (zero red-orange outer strokes per ART_UI_DIRECTION §7). */
const EMBER_CINNABAR_FILL = 0xc8412d;

export type CastBurstArchetypeKind =
  | 'ember'
  | 'frost'
  | 'thunder'
  | 'shadow'
  | 'fusion';

export type CastKeystoneKind =
  | 'ember_detonate'
  | 'frost_shatter'
  | 'thunder_bounce'
  | 'shadow_overcrit';

export type CastHandTier = 0 | 1 | 2 | 3 | 4;
export type CastSynergyLevel = 0 | 1 | 2;

export type CastSynergyInput = Pick<ScoreBreakdown, 'handType' | 'fusionType'> &
  Partial<Pick<ScoreBreakdown, 'steps' | 'finalScore' | 'retriggerCount'>>;

export type CastKeystoneInput = Pick<
  ScoreBreakdown,
  'handType' | 'fusionType'
> &
  Partial<Pick<ScoreBreakdown, 'primaryElement' | 'spellModifiers'>>;

export type CastBurstVisualInput = Pick<
  ScoreBreakdown,
  'primaryElement' | 'fusionType' | 'handType'
> &
  Partial<
    Pick<
      ScoreBreakdown,
      'steps' | 'finalScore' | 'retriggerCount' | 'spellModifiers'
    >
  >;

export type CastImpactFeelInput = CastSynergyInput &
  Partial<Pick<ScoreBreakdown, 'primaryElement' | 'spellModifiers'>>;

export interface CastBurstVisualSpec {
  readonly kind: CastBurstArchetypeKind;
  readonly primaryColor: number;
  readonly secondaryColor: number;
  readonly highlightColor: number;
  readonly handTier: CastHandTier;
  readonly synergyLevel: CastSynergyLevel;
  readonly keystone: CastKeystoneKind | null;
  readonly maxRadius: number;
  readonly duration: number;
  readonly isFusion: boolean;
}

export interface CastImpactFeelSpec {
  readonly handTier: CastHandTier;
  readonly synergyLevel: CastSynergyLevel;
  readonly keystone: CastKeystoneKind | null;
  readonly trauma: number;
  readonly hitstopSec: number;
  readonly heavyHitstop: boolean;
  readonly cameraKick: number;
  readonly playerPulse: number;
  readonly splatCount: number;
  readonly splatSpeed: number;
  readonly splatScale: number;
}

/**
 * Resolve cast visual/audio hand tier (0..4):
 * - 0: dry high_card without fusion
 * - 1: pair (or rare fusion-enabled high_card)
 * - 2: two_pair / three_of_a_kind
 * - 3: straight / flush
 * - 4: full_house / four_of_a_kind / straight_flush / five_of_a_kind
 */
export function getCastBurstHandTier(
  handType: HandType,
  isFusion = false,
): CastHandTier {
  switch (handType) {
    case 'high_card':
      return isFusion ? 1 : 0;
    case 'full_house':
    case 'four_of_a_kind':
    case 'straight_flush':
    case 'five_of_a_kind':
      return 4;
    case 'straight':
    case 'flush':
      return 3;
    case 'two_pair':
    case 'three_of_a_kind':
      return 2;
    case 'pair':
    default:
      return 1;
  }
}

function getCastBurstStrokeColor(el: ElementType): number {
  // Per ART_UI_DIRECTION §7, keep Ember outer linework warm lantern-gold (never danger-red strokes)
  return el === 'ember' ? PALETTE.lanternWarm : ELEMENT_COLORS[el];
}

function resolveFusionMeta(
  fusionType: FusionType | null | undefined,
): (typeof FUSION_META)[FusionType] | undefined {
  if (typeof fusionType !== 'string' || fusionType.length === 0) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(FUSION_META, fusionType)
    ? FUSION_META[fusionType as FusionType]
    : undefined;
}

export function isValidFusionType(
  fusionType: FusionType | null | undefined,
): fusionType is FusionType {
  return resolveFusionMeta(fusionType) !== undefined;
}

/**
 * Resolve which 5-sect endgame keystone (5 Ember / 5 Frost / 5 Thunder / 5 Shadow)
 * is actively crowned on this cast.
 * - Strictly returns `null` for dry non-fusion `high_card` (`handTier === 0`) to prevent mash-spam crowns.
 * - Strictly gates each keystone against the actual element(s) carried by the cast (primaryElement or fusion elements).
 * - Prioritizes `primaryElement`'s matching keystone before canonical fallback order (ember -> frost -> thunder -> shadow).
 */
export function resolveActiveCastKeystone(
  breakdown: CastKeystoneInput,
): CastKeystoneKind | null {
  const mods = breakdown.spellModifiers;
  if (!mods) return null;

  const fusionMeta = resolveFusionMeta(breakdown.fusionType);
  const isFusion = fusionMeta !== undefined;
  const handTier = getCastBurstHandTier(breakdown.handType, isFusion);
  if (handTier === 0) return null;

  let hasEmber = false;
  let hasFrost = false;
  let hasThunder = false;
  let hasShadow = false;

  if (fusionMeta !== undefined) {
    const [elA, elB] = fusionMeta.elements;
    if (elA === 'ember' || elB === 'ember') hasEmber = true;
    if (elA === 'frost' || elB === 'frost') hasFrost = true;
    if (elA === 'thunder' || elB === 'thunder') hasThunder = true;
    if (elA === 'shadow' || elB === 'shadow') hasShadow = true;
  } else if (breakdown.primaryElement) {
    if (breakdown.primaryElement === 'ember') hasEmber = true;
    else if (breakdown.primaryElement === 'frost') hasFrost = true;
    else if (breakdown.primaryElement === 'thunder') hasThunder = true;
    else if (breakdown.primaryElement === 'shadow') hasShadow = true;
  }

  switch (breakdown.primaryElement) {
    case 'ember':
      if (hasEmber && mods.emberDetonateKeystone === true) {
        return 'ember_detonate';
      }
      break;
    case 'frost':
      if (hasFrost && mods.frostShatterKeystone === true) {
        return 'frost_shatter';
      }
      break;
    case 'thunder':
      if (hasThunder && mods.thunderBounceKeystone === true) {
        return 'thunder_bounce';
      }
      break;
    case 'shadow':
      if (hasShadow && mods.shadowOvercritKeystone === true) {
        return 'shadow_overcrit';
      }
      break;
    default:
      break;
  }

  if (hasEmber && mods.emberDetonateKeystone === true) return 'ember_detonate';
  if (hasFrost && mods.frostShatterKeystone === true) return 'frost_shatter';
  if (hasThunder && mods.thunderBounceKeystone === true) {
    return 'thunder_bounce';
  }
  if (hasShadow && mods.shadowOvercritKeystone === true) {
    return 'shadow_overcrit';
  }
  return null;
}

/**
 * Pure zero-allocation synergy tier classifier (0 = none/dry, 1 = build echo, 2 = major resonance)
 * shared across ArenaRenderer, ArenaScene, and SynthAudio.
 */
export function resolveCastSynergyLevel(
  breakdown: CastSynergyInput,
): CastSynergyLevel {
  const isFusion = resolveFusionMeta(breakdown.fusionType) !== undefined;
  const handTier = getCastBurstHandTier(breakdown.handType, isFusion);
  const steps = breakdown.steps;

  let wickCount = 0;
  let sectCount = 0;
  let xMultCount = 0;
  if (steps && steps.length > 0) {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step) continue;
      if (step.sourceType === 'wick') {
        wickCount += 1;
      } else if (step.sourceType === 'sect') {
        sectCount += 1;
      }
      if (
        typeof step.xMult === 'number' &&
        Number.isFinite(step.xMult) &&
        step.xMult > 1.001
      ) {
        xMultCount += 1;
      }
    }
  }

  const retriggerCount =
    typeof breakdown.retriggerCount === 'number' &&
    Number.isFinite(breakdown.retriggerCount) &&
    breakdown.retriggerCount > 0
      ? breakdown.retriggerCount
      : 0;
  const finalScore =
    typeof breakdown.finalScore === 'number' &&
    Number.isFinite(breakdown.finalScore)
      ? breakdown.finalScore
      : 0;

  // Cap dry non-fusion high_card so mashing singles can never masquerade as major resonance
  if (breakdown.handType === 'high_card' && !isFusion) {
    return wickCount >= 3 && finalScore >= 180 ? 1 : 0;
  }

  if (
    isFusion ||
    handTier >= 4 ||
    wickCount >= 3 ||
    (sectCount >= 1 && wickCount >= 2) ||
    xMultCount >= 2 ||
    retriggerCount >= 1
  ) {
    return 2;
  }
  if (wickCount >= 1 || sectCount >= 1 || handTier >= 3) {
    return 1;
  }
  return 0;
}

/**
 * Pure visual resolver mapping a combat `ScoreBreakdown` into its unmistakable
 * arena-center Canvas burst archetype (shape family, twin colors, tier, synergy, keystone & scale).
 */
export function resolveCastBurstVisualSpec(
  breakdown: CastBurstVisualInput,
): CastBurstVisualSpec {
  const fusionMeta = resolveFusionMeta(breakdown.fusionType);
  const isFusion = fusionMeta !== undefined;
  const handTier = getCastBurstHandTier(breakdown.handType, isFusion);
  const keystone = resolveActiveCastKeystone(breakdown);
  const synergyLevel: CastSynergyLevel =
    keystone !== null ? 2 : resolveCastSynergyLevel(breakdown);
  const baseRadius =
    handTier === 4
      ? 178
      : handTier === 3
        ? 152
        : handTier === 2
          ? 124
          : handTier === 1
            ? 92
            : 54;
  const maxRadius =
    (isFusion ? baseRadius + 20 : baseRadius) + (keystone !== null ? 18 : 0);
  const baseDuration =
    handTier === 4
      ? 0.74
      : handTier === 3
        ? 0.68
        : handTier === 2
          ? 0.62
          : handTier === 1
            ? 0.56
            : 0.34;
  const duration = keystone !== null ? baseDuration + 0.08 : baseDuration;

  if (fusionMeta !== undefined) {
    const [elA, elB] = fusionMeta.elements;
    return {
      kind: 'fusion',
      primaryColor: getCastBurstStrokeColor(elA),
      secondaryColor: getCastBurstStrokeColor(elB),
      highlightColor: 0xfff5db,
      handTier,
      synergyLevel,
      keystone,
      maxRadius,
      duration,
      isFusion: true,
    };
  }

  switch (breakdown.primaryElement) {
    case 'thunder':
      return {
        kind: 'thunder',
        primaryColor: ELEMENT_COLORS.thunder,
        secondaryColor: 0xfff0a6,
        highlightColor: 0xfffbe0,
        handTier,
        synergyLevel,
        keystone,
        maxRadius,
        duration,
        isFusion: false,
      };
    case 'frost':
      return {
        kind: 'frost',
        primaryColor: ELEMENT_COLORS.frost,
        secondaryColor: 0x9ce3ee,
        highlightColor: 0xe8fbff,
        handTier,
        synergyLevel,
        keystone,
        maxRadius,
        duration,
        isFusion: false,
      };
    case 'shadow':
      return {
        kind: 'shadow',
        primaryColor: ELEMENT_COLORS.shadow,
        secondaryColor: PALETTE.inkBlack,
        highlightColor: 0xd4b6f8,
        handTier,
        synergyLevel,
        keystone,
        maxRadius,
        duration,
        isFusion: false,
      };
    case 'ember':
    default:
      return {
        kind: 'ember',
        primaryColor: PALETTE.lanternWarm,
        secondaryColor: EMBER_CINNABAR_FILL,
        highlightColor: 0xfff3d6,
        handTier,
        synergyLevel,
        keystone,
        maxRadius,
        duration,
        isFusion: false,
      };
  }
}

/**
 * Pure single-source-of-truth impact feel resolver mapping a cast `ScoreBreakdown`
 * to tiered screen trauma, hitstop, camera kick, player cast pulse, keystone crown & ink splatter scale.
 */
export function resolveCastImpactFeel(
  breakdown: CastImpactFeelInput,
): CastImpactFeelSpec {
  const isFusion = resolveFusionMeta(breakdown.fusionType) !== undefined;
  const handTier = getCastBurstHandTier(breakdown.handType, isFusion);
  const keystone = resolveActiveCastKeystone(breakdown);
  let synergyLevel: CastSynergyLevel = resolveCastSynergyLevel(breakdown);
  const finalScore =
    typeof breakdown.finalScore === 'number' &&
    Number.isFinite(breakdown.finalScore)
      ? breakdown.finalScore
      : 0;

  let trauma: number;
  let hitstopSec: number;
  let heavyHitstop: boolean;
  let cameraKick: number;
  let playerPulse: number;
  let splatCount: number;
  let splatSpeed: number;
  let splatScale: number;

  switch (handTier) {
    case 0:
      trauma = 0.05;
      hitstopSec = 0;
      heavyHitstop = false;
      cameraKick = 0.8;
      playerPulse = 0.42;
      splatCount = 3;
      splatSpeed = 115;
      splatScale = 0.54;
      break;
    case 1:
      trauma = 0.17 + (synergyLevel >= 1 ? 0.03 : 0);
      hitstopSec = finalScore >= 60 ? 0.02 : 0;
      heavyHitstop = false;
      cameraKick = 2.3;
      playerPulse = 0.78;
      splatCount = 8;
      splatSpeed = 175;
      splatScale = 0.78;
      break;
    case 2:
      trauma = 0.24 + (synergyLevel >= 2 ? 0.04 : 0);
      hitstopSec = 0.028;
      heavyHitstop = false;
      cameraKick = 3.3;
      playerPulse = 0.9;
      splatCount = 11;
      splatSpeed = 198;
      splatScale = 0.86;
      break;
    case 3:
      trauma = 0.31 + (synergyLevel >= 2 ? 0.04 : 0);
      hitstopSec = 0.04;
      heavyHitstop = synergyLevel >= 2;
      cameraKick = 4.3;
      playerPulse = 1.0;
      splatCount = 14;
      splatSpeed = 222;
      splatScale = 0.96;
      break;
    case 4:
    default:
      trauma = 0.38;
      hitstopSec = 0.052;
      heavyHitstop = true;
      cameraKick = 5.1;
      playerPulse = 1.0;
      splatCount = 16;
      splatSpeed = 242;
      splatScale = 1.04;
      break;
  }

  if (isFusion) {
    trauma = Math.min(0.44, Math.max(trauma, handTier >= 3 ? 0.42 : 0.38));
    hitstopSec = Math.max(hitstopSec, handTier >= 3 ? 0.062 : 0.055);
    heavyHitstop = true;
    cameraKick = Math.max(cameraKick, handTier >= 3 ? 5.8 : 5.2);
    playerPulse = 1.0;
    splatCount = Math.max(splatCount, 12);
    splatSpeed = Math.max(splatSpeed, 220);
    splatScale = Math.max(splatScale, 0.92);
  }

  if (keystone !== null) {
    synergyLevel = 2;
    trauma = Math.min(0.45, Math.max(trauma + 0.03, isFusion ? 0.43 : 0.39));
    hitstopSec = Math.max(hitstopSec, isFusion ? 0.064 : 0.052);
    heavyHitstop = true;
    cameraKick = Math.max(cameraKick, isFusion ? 6.0 : 5.2);
    splatCount = splatCount + 4;
    playerPulse = 1.0;
  }

  return {
    handTier,
    synergyLevel,
    keystone,
    trauma,
    hitstopSec,
    heavyHitstop,
    cameraKick,
    playerPulse,
    splatCount,
    splatSpeed,
    splatScale,
  };
}
