import {
  BASE_PLAYER_STATS,
  DUAL_SECT_SHOP_CONFIG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  EXCLUSIVE_WICKS,
  FUSION_META,
  HAND_BASE_STATS,
  M1_WICKS,
  SECTS,
  WALKERS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WICKS,
  WICKS_BY_ID,
  applyStatModifiers,
} from '../data';
import { createInitialDeck } from '../sim/cards/deck';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import { resolveExpectedThunderChains, scoreHand } from '../sim/cards/scoring';
import type { ScoringContext, ScoringResult, WickDefinition } from '../sim/cards/types';
import {
  DEFAULT_FORMATION_CONFIG,
  INK_SEA_LORD_MAX_HP,
  INK_SEA_LORD_NAME_ZH,
  INK_SEA_LORD_NIGHT,
  INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  PAPER_JUDGE_MAX_HP,
  PAPER_JUDGE_NAME_ZH,
  PAPER_JUDGE_NIGHT,
  PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  THOUSAND_LANTERNS_MAX_HP,
  THOUSAND_LANTERNS_NAME_ZH,
  THOUSAND_LANTERNS_NIGHT,
  THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
  computeFormationDetonateDamageMult,
  shouldHandDetonateFormation,
} from '../sim/combat';
import {
  ELEMENTS,
  MAX_CAST_CARDS,
  MAX_WICK_SLOTS,
  type Card,
  type ElementType,
  type HandType,
  type ManualLevelMap,
  type Rng,
  type SectType,
  type WalkerId,
  type WaxSealType,
  type WickState,
} from '../sim/contracts';
import { ScoreAnimationUI } from './ScoreAnimationUI';
import { WickBarUI } from './WickBarUI';
import { createEl, getSectColor, injectInkwickStyles } from './styles';
import { formatScoreStepBadge, formatScoreStepLabel } from './viewModels';

type CatalogFilterTab = 'm1' | 'all' | 'dual' | 'exclusive';
type SectFilter = 'all' | SectType;

/** 对齐 CombatSim.ts (`SPELL_SCORE_DAMAGE_SCALE = 0.55`) 的实战法术伤害折算系数 */
export const SANDBOX_SPELL_SCORE_DAMAGE_SCALE = 0.55;

/** 对齐 CombatSim.ts (`baseDamage * 0.9`) 与 shopViewModel.ts 的雷火劫单体主链系数 */
export const SANDBOX_EMBER_THUNDER_SOLO_SCALE = 0.9;

export interface SandboxBossCapInfo {
  readonly night: number;
  readonly bossName: string;
  readonly bossMaxHp: number;
  readonly capFrac: number;
  readonly singleCastCap: number;
  readonly effectiveBurstDamage: number;
  readonly capped: boolean;
}

export interface SandboxFormationPreview {
  readonly activeNodes: number;
  readonly enemiesInside: number;
  readonly willDetonate: boolean;
  readonly baseDetonateMult: number;
  readonly bonusDetonateMult: number;
  readonly totalDetonateMult: number;
  readonly echoDamage: number;
  readonly keepNodesOnDetonate: number;
}

export interface SandboxCombatPreview {
  readonly spellCoefficient: number;
  readonly walkerDamageMult: number;
  readonly triggers: number;
  readonly singleTriggerDamage: number;
  readonly mainCastTotalDamage: number;
  readonly totalBurstDamage: number;
  readonly formation: SandboxFormationPreview | null;
  readonly bossCap: SandboxBossCapInfo | null;
}

export interface SandboxCombatPreviewOptions {
  readonly walkerId: WalkerId;
  readonly nightNumber: number;
  readonly activeFormationNodes?: number;
  readonly enemiesInsideFormation?: number;
  readonly spellCoefficient?: number;
}

interface SandboxBossSpec {
  readonly night: number;
  readonly name: string;
  readonly maxHp: number;
  readonly capFrac: number;
}

const SANDBOX_BOSS_SPECS: Readonly<Record<number, SandboxBossSpec>> = {
  [PAPER_JUDGE_NIGHT]: {
    night: PAPER_JUDGE_NIGHT,
    name: PAPER_JUDGE_NAME_ZH,
    maxHp: PAPER_JUDGE_MAX_HP,
    capFrac: PAPER_JUDGE_SINGLE_HIT_CAP_FRAC,
  },
  [THOUSAND_LANTERNS_NIGHT]: {
    night: THOUSAND_LANTERNS_NIGHT,
    name: THOUSAND_LANTERNS_NAME_ZH,
    maxHp: THOUSAND_LANTERNS_MAX_HP,
    capFrac: THOUSAND_LANTERNS_SINGLE_HIT_CAP_FRAC,
  },
  [INK_SEA_LORD_NIGHT]: {
    night: INK_SEA_LORD_NIGHT,
    name: INK_SEA_LORD_NAME_ZH,
    maxHp: INK_SEA_LORD_MAX_HP,
    capFrac: INK_SEA_LORD_SINGLE_HIT_CAP_FRAC,
  },
};

/**
 * 纯函数实战伤害与首领单发上限预估（100% 单源对齐 `CombatSim.ts` 与 `formation.ts`）：
 * - 单次触发实战法术伤害 = `finalScore * 0.55 * spellCoefficient * walkerDamageMult * singleTargetSpellScale`
 *   （含行者全局伤害倍率，如焚书生 1.08；雷火劫单体主链乘 `0.9`，对齐 `CombatSim.ts:3557`）；
 * - 阵图师引阵回响每手施法仅触发一次（基于 `rawBaseDamage * detMult`，不随连放 `extraCasts` 复乘），散牌不引阵以保桩；
 * - 灯魇夜（第 7 / 14 / 20 夜）按灯阶 1 基线血量 × `0.35` 展示单次施法（含连放与引阵）共享上限。
 */
export function computeSandboxCombatPreview(
  result: ScoringResult,
  options: SandboxCombatPreviewOptions,
): SandboxCombatPreview {
  const spellCoefficient =
    options.spellCoefficient !== undefined && Number.isFinite(options.spellCoefficient)
      ? Math.max(0, options.spellCoefficient)
      : result.fusionType !== null
        ? FUSION_META[result.fusionType].spellMultiplier
        : ELEMENT_META[result.primaryElement].spellMultiplier;

  const walkerDef = WALKERS_BY_ID[options.walkerId];
  const walkerDamageMult = walkerDef
    ? applyStatModifiers(BASE_PLAYER_STATS, [walkerDef.statModifiers]).damagePct
    : BASE_PLAYER_STATS.damagePct;

  const rawBaseDamage = Math.max(
    0,
    result.finalScore * SANDBOX_SPELL_SCORE_DAMAGE_SCALE * spellCoefficient * walkerDamageMult,
  );
  const singleTargetSpellScale =
    result.fusionType === 'ember_thunder' ? SANDBOX_EMBER_THUNDER_SOLO_SCALE : 1;
  const triggers = 1 + Math.max(0, Math.floor(result.extraCasts));
  const singleTriggerDamage = Math.round(rawBaseDamage * singleTargetSpellScale);
  const mainCastTotalDamage = singleTriggerDamage * triggers;

  let formation: SandboxFormationPreview | null = null;
  let echoDamage = 0;

  if (options.walkerId === 'formation_master') {
    const rawNodes = options.activeFormationNodes ?? 0;
    const activeNodes = Number.isFinite(rawNodes)
      ? Math.max(0, Math.min(DEFAULT_FORMATION_CONFIG.maxNodes, Math.floor(rawNodes)))
      : 0;
    const rawEnemies = options.enemiesInsideFormation ?? 0;
    const enemiesInside = Number.isFinite(rawEnemies) ? Math.max(0, Math.floor(rawEnemies)) : 0;
    const willDetonate = activeNodes > 0 && shouldHandDetonateFormation(result.handType);
    const rawBonusMult = result.spellModifiers.formationDetonateBonusMult ?? 0;
    const bonusDetonateMult =
      willDetonate && Number.isFinite(rawBonusMult) && rawBonusMult > 0 ? rawBonusMult : 0;
    const baseDetonateMult = willDetonate
      ? computeFormationDetonateDamageMult(activeNodes, 0, DEFAULT_FORMATION_CONFIG)
      : 0;
    const totalDetonateMult = willDetonate
      ? computeFormationDetonateDamageMult(activeNodes, bonusDetonateMult, DEFAULT_FORMATION_CONFIG)
      : 0;
    echoDamage =
      willDetonate && totalDetonateMult > 0 ? Math.round(rawBaseDamage * totalDetonateMult) : 0;

    const fullFormation = activeNodes >= Math.max(2, Math.floor(DEFAULT_FORMATION_CONFIG.maxNodes));
    const rawKeep = result.spellModifiers.formationKeepNodes ?? 0;
    const keepNodesOnDetonate =
      willDetonate && fullFormation && Number.isFinite(rawKeep) && rawKeep > 0
        ? Math.min(Math.floor(rawKeep), activeNodes - 1)
        : 0;

    formation = {
      activeNodes,
      enemiesInside,
      willDetonate,
      baseDetonateMult,
      bonusDetonateMult,
      totalDetonateMult,
      echoDamage,
      keepNodesOnDetonate,
    };
  }

  const totalBurstDamage = mainCastTotalDamage + echoDamage;
  const bossSpec = SANDBOX_BOSS_SPECS[Math.floor(options.nightNumber)];
  const bossCap: SandboxBossCapInfo | null = bossSpec
    ? (() => {
        const singleCastCap = Math.max(1, Math.floor(bossSpec.maxHp * bossSpec.capFrac));
        return {
          night: bossSpec.night,
          bossName: bossSpec.name,
          bossMaxHp: bossSpec.maxHp,
          capFrac: bossSpec.capFrac,
          singleCastCap,
          effectiveBurstDamage: Math.min(totalBurstDamage, singleCastCap),
          capped: totalBurstDamage > singleCastCap,
        };
      })()
    : null;

  return {
    spellCoefficient,
    walkerDamageMult,
    triggers,
    singleTriggerDamage,
    mainCastTotalDamage,
    totalBurstDamage,
    formation,
    bossCap,
  };
}

export interface ScoringSandboxCallbacks {
  readonly onClose?: () => void;
  /** 可选外部播放回调（例如把试播动画直接路由到主舞台的 ScoreAnimationUI + WickBarUI） */
  readonly onReplayBreakdown?: (result: ScoringResult, wicks: readonly WickState[]) => void;
}

export interface SandboxPreset {
  readonly id: string;
  readonly label: string;
  readonly archetypeTag: string;
  readonly cards: readonly Card[];
  readonly wicks: readonly WickState[];
  readonly walkerId?: WalkerId;
  readonly handLevel?: number;
  readonly heldFrostCount?: number;
  readonly inkDrops?: number;
  readonly thunderChains?: number;
  readonly burnedThisNight?: number;
  readonly dashesRecently?: number;
  readonly missingHpPct?: number;
  readonly activeFormationNodes?: number;
  readonly enemiesInsideFormation?: number;
  readonly night?: number;
}

export const SANDBOX_PRESETS: readonly SandboxPreset[] = [
  {
    id: 'pair_burst',
    label: '对子爆发',
    archetypeTag: '奇点对子',
    cards: [
      { id: 'sb_1', element: 'ember', rank: 7, seal: 'cinnabar' },
      { id: 'sb_2', element: 'ember', rank: 7, seal: 'gold_wax' },
      { id: 'sb_3', element: 'shadow', rank: 3, seal: 'ink_seal' },
    ],
    wicks: [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    ],
    inkDrops: 120,
    night: 5,
  },
  {
    id: 'steam_fusion',
    label: '蒸汽爆 · 并蒂',
    archetypeTag: '双元融合',
    cards: [
      { id: 'sb_1', element: 'ember', rank: 9, seal: 'cinnabar' },
      { id: 'sb_2', element: 'ember', rank: 9, seal: 'none' },
      { id: 'sb_3', element: 'frost', rank: 6, seal: 'glaze' },
      { id: 'sb_4', element: 'frost', rank: 6, seal: 'none' },
    ],
    wicks: [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ],
    inkDrops: 80,
    night: 7,
  },
  {
    id: 'snapped_string_clear',
    label: '断弦清手 ×3.0',
    archetypeTag: '清手终结',
    cards: [
      { id: 'sb_1', element: 'ember', rank: 9, seal: 'cinnabar' },
      { id: 'sb_2', element: 'ember', rank: 9, seal: 'glaze' },
    ],
    wicks: [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
    ],
    heldFrostCount: 0,
    inkDrops: 150,
    night: 14,
  },
  {
    id: 'thunder_straight',
    label: '雷链顺子',
    archetypeTag: '雷链顺子',
    cards: [
      { id: 'sb_1', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'sb_2', element: 'thunder', rank: 4, seal: 'gold_wax' },
      { id: 'sb_3', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'sb_4', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'sb_5', element: 'shadow', rank: 7, seal: 'glaze' },
    ],
    wicks: [
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ],
    handLevel: 2,
    thunderChains: 5,
    dashesRecently: 2,
    night: 12,
  },
  {
    id: 'formation_trigram',
    label: '阵图师 · 三才引阵',
    archetypeTag: '三才引阵',
    walkerId: 'formation_master',
    cards: [
      { id: 'sb_1', element: 'frost', rank: 8, seal: 'none' },
      { id: 'sb_2', element: 'frost', rank: 8, seal: 'gold_wax' },
      { id: 'sb_3', element: 'frost', rank: 8, seal: 'cinnabar' },
      { id: 'sb_4', element: 'frost', rank: 10, seal: 'none' },
      { id: 'sb_5', element: 'frost', rank: 10, seal: 'glaze' },
    ],
    wicks: [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
      { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
      { id: 'wick_bagua_lantern', sect: 'misc', stacks: 4 },
    ],
    handLevel: 3,
    heldFrostCount: 1,
    activeFormationNodes: 3,
    enemiesInsideFormation: 6,
    night: 14,
  },
  {
    id: 'shadow_full_house',
    label: '影针葫芦 · 重牌',
    archetypeTag: '重牌葫芦',
    cards: [
      { id: 'sb_1', element: 'shadow', rank: 3, seal: 'cinnabar' },
      { id: 'sb_2', element: 'shadow', rank: 3, seal: 'gold_wax' },
      { id: 'sb_3', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'sb_4', element: 'shadow', rank: 2, seal: 'glaze' },
      { id: 'sb_5', element: 'shadow', rank: 2, seal: 'none' },
    ],
    wicks: [
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
    ],
    handLevel: 2,
    night: 10,
  },
  {
    id: 'frost_flush',
    label: '断桥雪 · 同花',
    archetypeTag: '霜门同花',
    cards: [
      { id: 'sb_1', element: 'frost', rank: 2, seal: 'none' },
      { id: 'sb_2', element: 'frost', rank: 4, seal: 'gold_wax' },
      { id: 'sb_3', element: 'frost', rank: 6, seal: 'cinnabar' },
      { id: 'sb_4', element: 'frost', rank: 8, seal: 'none' },
      { id: 'sb_5', element: 'frost', rank: 10, seal: 'glaze' },
    ],
    wicks: [
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
    ],
    handLevel: 2,
    heldFrostCount: 3,
    night: 10,
  },
];

export type SandboxMatrixHandId =
  | 'mash'
  | 'pair'
  | 'fusion_two_pair'
  | 'straight'
  | 'flush'
  | 'full_house';

export interface SandboxBuildElements {
  readonly primary: ElementType;
  readonly secondary: ElementType;
  readonly nonPrimary: ElementType;
  readonly hasMultiElementWicks: boolean;
}

export interface SandboxEvalContext {
  readonly wicks: readonly WickState[];
  readonly walkerId: WalkerId;
  readonly handLevel: number;
  readonly heldFrostCount: number;
  readonly inkDrops: number;
  readonly thunderChains: number;
  readonly overrideThunderChains?: boolean;
  readonly burnedThisNight: number;
  readonly dashesRecently: number;
  readonly missingHpPct: number;
  readonly activeFormationNodes: number;
  readonly enemiesInsideFormation: number;
  readonly nightNumber: number;
  readonly referenceCards?: readonly Card[];
}

export interface SandboxHandSnapshot {
  readonly cards: readonly Card[];
  readonly result: ScoringResult;
  readonly preview: SandboxCombatPreview;
  readonly activeWickCount: number;
  readonly autoThunderChains: number;
  readonly resolvedThunderChains: number;
}

export type SandboxCompareTone = 'strong' | 'moderate' | 'weak';

export interface SandboxBuildMatrixEntry {
  readonly id: SandboxMatrixHandId;
  readonly label: string;
  readonly cards: readonly Card[];
  readonly handType: HandType;
  readonly hasFusion: boolean;
  readonly fusionName: string | null;
  readonly finalScore: number;
  readonly totalBurstDamage: number;
  readonly singleTriggerDamage: number;
  readonly triggers: number;
  readonly willDetonate: boolean;
  readonly sampleCount: number;
  readonly sampleHands: readonly (readonly Card[])[];
  readonly sampleScores: readonly number[];
  readonly sampleBursts: readonly number[];
  readonly minScore: number;
  readonly maxScore: number;
  readonly meanScore: number;
  readonly scoreVariance: number;
  readonly scoreStdDev: number;
  readonly minBurst: number;
  readonly maxBurst: number;
  readonly meanBurst: number;
  readonly burstVariance: number;
  readonly burstStdDev: number;
  readonly ratioVsMash: number;
  readonly activeWickCount: number;
  readonly totalWicks: number;
  readonly isBest: boolean;
  readonly snapshot: SandboxHandSnapshot;
}

export interface SandboxCurrentVsMash {
  readonly currentScore: number;
  readonly currentBurstDamage: number;
  readonly mashBurstDamage: number;
  readonly mashMinBurst: number;
  readonly mashMaxBurst: number;
  readonly mashMeanBurst: number;
  readonly mashMinScore: number;
  readonly mashMaxScore: number;
  readonly mashMeanScore: number;
  readonly mashScoreVariance: number;
  readonly mashScoreStdDev: number;
  readonly damageGain: number;
  readonly ratioVsMash: number;
  readonly sealCount: number;
  readonly unsealedBurstDamage: number;
  readonly unsealedRatioVsMash: number;
  readonly currentActiveWicks: number;
  readonly mashActiveWicks: number;
  readonly totalWicks: number;
  readonly verdictTone: SandboxCompareTone;
  readonly verdictLabel: string;
  readonly reasonText: string;
}

export interface SandboxBuildMatrix {
  readonly elements: SandboxBuildElements;
  readonly entries: readonly SandboxBuildMatrixEntry[];
  readonly mashEntry: SandboxBuildMatrixEntry;
  readonly bestEntry: SandboxBuildMatrixEntry;
  readonly maxBurstDamage: number;
  readonly assumesEmptyHandAfterCast: boolean;
  readonly currentVsMash: SandboxCurrentVsMash;
}

const MATRIX_HAND_SPECS: readonly { readonly id: SandboxMatrixHandId; readonly label: string }[] = [
  { id: 'mash', label: '乱按散牌' },
  { id: 'pair', label: '顺手对子' },
  { id: 'fusion_two_pair', label: '双元融合' },
  { id: 'straight', label: '连号顺子' },
  { id: 'flush', label: '单色同花' },
  { id: 'full_house', label: '重牌葫芦' },
];

const SEAL_OPTIONS: readonly { readonly id: WaxSealType; readonly label: string }[] = [
  { id: 'none', label: '无蜡封' },
  { id: 'gold_wax', label: `金蜡(${WAX_SEALS.gold_wax.shortLabel})` },
  { id: 'cinnabar', label: `朱砂(${WAX_SEALS.cinnabar.shortLabel})` },
  { id: 'glaze', label: `琉璃(${WAX_SEALS.glaze.shortLabel})` },
  { id: 'ink_seal', label: `墨封(${WAX_SEALS.ink_seal.shortLabel})` },
];

const SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  hand_base: '牌型基础',
  card: '成牌点数',
  seal: '蜡封触发',
  wick: '灯芯触发',
  sect: '门派共鸣',
  walker: '行者特性',
  fusion: '元素融合',
  status: '状态增益',
};

const DEFAULT_SANDBOX_DECK: readonly Card[] = createInitialDeck();

const SANDBOX_BASE_SEED = 0x12345678;
const SANDBOX_SAMPLE_SEED_STRIDE = 0x9e3779b1;

function createSandboxRng(seed = SANDBOX_BASE_SEED): Rng {
  let s = seed | 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    nextInt: (min, max) => min + Math.floor(next() * (max - min + 1)),
    nextFloat: (min, max) => min + next() * (max - min),
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
    shuffle: <T>(items: T[]) => items,
    getState: () => s,
    setState: (n) => {
      s = n | 0;
    },
  };
}

/**
 * 确定性推断当前构筑的主/副/非主元素（供 6 牌型同灯芯横评与乱按基线生成）：
 * - 优先统计非杂家灯芯的主/副门派计数，并蒂双门派优先对齐其精准双元；
 * - 仅当 0 枚元素灯芯时回退至 `referenceCards` 主导元素，再兜底 `'ember'`；
 * - `nonPrimary` 避开 `primary` 与 `secondary`，确保乱按散牌最高点不白嫖主构筑元素。
 */
export function resolveSandboxBuildElements(
  wicks: readonly WickState[],
  referenceCards?: readonly Card[],
): SandboxBuildElements {
  const counts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  let dualPair: readonly [ElementType, ElementType] | null = null;
  let totalElementalWicks = 0;

  for (const w of wicks) {
    const def = WICKS_BY_ID[w.id];
    const primarySect = w.sect;
    const secondarySect = w.secondarySect ?? def?.secondarySect;
    if (primarySect !== 'misc') {
      counts[primarySect] += 1;
      totalElementalWicks += 1;
    }
    if (secondarySect && secondarySect !== 'misc' && secondarySect !== primarySect) {
      counts[secondarySect] += 1;
      totalElementalWicks += 1;
      if (dualPair === null && primarySect !== 'misc') {
        dualPair = [primarySect, secondarySect];
      }
    }
  }

  let primary: ElementType;
  let secondary: ElementType;

  if (totalElementalWicks > 0) {
    const sorted = [...ELEMENTS].sort((a, b) => {
      if (counts[b] !== counts[a]) {
        return counts[b] - counts[a];
      }
      if (dualPair) {
        const aRank = a === dualPair[0] ? 0 : a === dualPair[1] ? 1 : 2;
        const bRank = b === dualPair[0] ? 0 : b === dualPair[1] ? 1 : 2;
        if (aRank !== bRank) {
          return aRank - bRank;
        }
      }
      return ELEMENTS.indexOf(a) - ELEMENTS.indexOf(b);
    });
    primary = sorted[0]!;
    if (dualPair && (primary === dualPair[0] || primary === dualPair[1])) {
      secondary = primary === dualPair[0] ? dualPair[1] : dualPair[0];
    } else {
      secondary = sorted.find((el) => el !== primary)!;
    }
  } else {
    const cardCounts: Record<ElementType, number> = {
      ember: 0,
      frost: 0,
      thunder: 0,
      shadow: 0,
    };
    if (referenceCards) {
      for (const c of referenceCards) {
        cardCounts[c.element] += 1;
      }
    }
    const sortedByCards = [...ELEMENTS].sort((a, b) => {
      if (cardCounts[b] !== cardCounts[a]) {
        return cardCounts[b] - cardCounts[a];
      }
      return ELEMENTS.indexOf(a) - ELEMENTS.indexOf(b);
    });
    primary = sortedByCards[0]!;
    secondary = sortedByCards.find((el) => el !== primary)!;
  }

  const nonPrimary =
    ELEMENTS.find((el) => el !== primary && el !== secondary) ??
    ELEMENTS.find((el) => el !== primary)!;

  let distinctWickElements = 0;
  for (const el of ELEMENTS) {
    if (counts[el] > 0) {
      distinctWickElements += 1;
    }
  }
  const hasMultiElementWicks = dualPair !== null || distinctWickElements >= 2;

  return { primary, secondary, nonPrimary, hasMultiElementWicks };
}

export interface SandboxCanonicalSampleSet {
  readonly samples: readonly (readonly Card[])[];
  readonly representativeIndex: number;
}

/**
 * 生成指定牌型档位的 5 手无蜡封（`seal: 'none'`）真实确定性来牌样本（覆盖低点到高点波动）：
 * - 全部 6 档 × 5 手 = 30 手样本严格数学免疫全部改规则灯芯（`wick_sky_bridge` / `wick_step_lightning` /
 *   `wick_snow_bridge` / `wick_twin_channel` / `wick_all_in_ink`），确保 100% 精准命中目标牌型且乱按绝不融合。
 */
export function buildCanonicalSandboxSamples(
  handId: SandboxMatrixHandId,
  elements: SandboxBuildElements,
): SandboxCanonicalSampleSet {
  const { primary, secondary, nonPrimary } = elements;
  switch (handId) {
    case 'mash': {
      const others = ELEMENTS.filter((el) => el !== nonPrimary);
      const prioritized = [
        ...others.filter((el) => el !== primary && el !== secondary),
        ...others.filter((el) => el === secondary),
        ...others.filter((el) => el === primary),
      ];
      const midElement = prioritized[0]!;
      const lowElement = prioritized[1]!;

      // 第 5 手将最高点落到 secondary（仍保持 3 张互异元素且不含 primary），体现真实随机波动
      const altHigh = secondary !== primary ? secondary : nonPrimary;
      const altOthers = ELEMENTS.filter((el) => el !== altHigh);
      const altPrioritized = [
        ...altOthers.filter((el) => el !== primary && el !== nonPrimary),
        ...altOthers.filter((el) => el === nonPrimary),
        ...altOthers.filter((el) => el === primary),
      ];
      const altMid = altPrioritized[0]!;
      const altLow = altPrioritized[1]!;

      const specs: readonly {
        readonly ranks: readonly [number, number, number];
        readonly els: readonly [ElementType, ElementType, ElementType];
      }[] = [
        { ranks: [1, 4, 7], els: [lowElement, midElement, nonPrimary] },
        { ranks: [1, 5, 9], els: [lowElement, midElement, nonPrimary] },
        { ranks: [2, 6, 10], els: [lowElement, midElement, nonPrimary] },
        { ranks: [2, 5, 8], els: [lowElement, midElement, nonPrimary] },
        { ranks: [3, 7, 10], els: [altLow, altMid, altHigh] },
      ];
      return {
        representativeIndex: 2,
        samples: specs.map((sp, sIdx) => [
          { id: `sb_m_mash_${sIdx}_1`, element: sp.els[0], rank: sp.ranks[0], seal: 'none' },
          { id: `sb_m_mash_${sIdx}_2`, element: sp.els[1], rank: sp.ranks[1], seal: 'none' },
          { id: `sb_m_mash_${sIdx}_3`, element: sp.els[2], rank: sp.ranks[2], seal: 'none' },
        ]),
      };
    }
    case 'pair': {
      const ranks: readonly number[] = [2, 3, 5, 7, 10];
      return {
        representativeIndex: 3,
        samples: ranks.map((r, sIdx) => [
          { id: `sb_m_pair_${sIdx}_1`, element: primary, rank: r, seal: 'none' },
          { id: `sb_m_pair_${sIdx}_2`, element: primary, rank: r, seal: 'none' },
        ]),
      };
    }
    case 'fusion_two_pair': {
      const pairs: readonly (readonly [number, number])[] = [
        [2, 1],
        [4, 3],
        [6, 5],
        [8, 6],
        [10, 9],
      ];
      return {
        representativeIndex: 3,
        samples: pairs.map(([r1, r2], sIdx) => [
          { id: `sb_m_f2p_${sIdx}_1`, element: primary, rank: r1, seal: 'none' },
          { id: `sb_m_f2p_${sIdx}_2`, element: primary, rank: r1, seal: 'none' },
          { id: `sb_m_f2p_${sIdx}_3`, element: secondary, rank: r2, seal: 'none' },
          { id: `sb_m_f2p_${sIdx}_4`, element: secondary, rank: r2, seal: 'none' },
        ]),
      };
    }
    case 'straight': {
      const starts: readonly number[] = [1, 2, 3, 4, 6];
      // 双门/并蒂构筑展示 3+2 融合顺子；纯单门/杂家构筑用 3+1+1 保持纯单素顺子（免疫 4 张同素且不误触融合）
      const fifthElement = elements.hasMultiElementWicks ? secondary : nonPrimary;
      return {
        representativeIndex: 2,
        samples: starts.map((start, sIdx) => [
          { id: `sb_m_str_${sIdx}_1`, element: primary, rank: start, seal: 'none' },
          { id: `sb_m_str_${sIdx}_2`, element: primary, rank: start + 1, seal: 'none' },
          { id: `sb_m_str_${sIdx}_3`, element: primary, rank: start + 2, seal: 'none' },
          { id: `sb_m_str_${sIdx}_4`, element: secondary, rank: start + 3, seal: 'none' },
          { id: `sb_m_str_${sIdx}_5`, element: fifthElement, rank: start + 4, seal: 'none' },
        ]),
      };
    }
    case 'flush': {
      // 每组均含 >=3 断档，确保 maxStep=2 时最长链 <=3 < straightMinCards(4)
      const rankSets: readonly (readonly [number, number, number, number, number])[] = [
        [1, 2, 3, 7, 10],
        [1, 2, 6, 9, 10],
        [1, 3, 7, 9, 10],
        [2, 5, 8, 9, 10],
        [4, 5, 8, 9, 10],
      ];
      return {
        representativeIndex: 1,
        samples: rankSets.map((rs, sIdx) =>
          rs.map((r, cIdx) => ({
            id: `sb_m_flu_${sIdx}_${cIdx + 1}`,
            element: primary,
            rank: r,
            seal: 'none' as const,
          })),
        ),
      };
    }
    case 'full_house': {
      const rankPairs: readonly (readonly [number, number])[] = [
        [1, 2],
        [3, 2],
        [5, 4],
        [7, 6],
        [10, 9],
      ];
      // 双门/并蒂构筑展示 3+2 融合葫芦；纯单门/杂家构筑保持 5 张主元素
      const pairElement = elements.hasMultiElementWicks ? secondary : primary;
      return {
        representativeIndex: 1,
        samples: rankPairs.map(([r3, r2], sIdx) => [
          { id: `sb_m_fh_${sIdx}_1`, element: primary, rank: r3, seal: 'none' },
          { id: `sb_m_fh_${sIdx}_2`, element: primary, rank: r3, seal: 'none' },
          { id: `sb_m_fh_${sIdx}_3`, element: primary, rank: r3, seal: 'none' },
          { id: `sb_m_fh_${sIdx}_4`, element: pairElement, rank: r2, seal: 'none' },
          { id: `sb_m_fh_${sIdx}_5`, element: pairElement, rank: r2, seal: 'none' },
        ]),
      };
    }
  }
}

/**
 * 生成 6 组无蜡封（`seal: 'none'`）标准横评代表试打牌（与 `buildCanonicalSandboxSamples` 代表手 100% 同源）。
 */
export function buildCanonicalSandboxHand(
  handId: SandboxMatrixHandId,
  elements: SandboxBuildElements,
): readonly Card[] {
  const set = buildCanonicalSandboxSamples(handId, elements);
  return set.samples[set.representativeIndex]!;
}

interface PopulationStats {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly variance: number;
  readonly stdDev: number;
}

function computePopulationStats(values: readonly number[]): PopulationStats {
  if (values.length === 0) {
    return { min: 0, max: 0, mean: 0, variance: 0, stdDev: 0 };
  }
  let min = values[0]!;
  let max = values[0]!;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const mean = sum / values.length;
  let sqDiffSum = 0;
  for (let i = 0; i < values.length; i++) {
    const diff = values[i]! - mean;
    sqDiffSum += diff * diff;
  }
  const variance = sqDiffSum / values.length;
  const stdDev = Math.sqrt(variance);
  return { min, max, mean, variance, stdDev };
}

function formatCompactVariance(variance: number): string {
  if (!Number.isFinite(variance) || variance <= 0) return '0';
  if (variance >= 100_000_000) {
    return `${Number((variance / 100_000_000).toFixed(2))}亿`;
  }
  if (variance >= 10_000) {
    return `${Number((variance / 10_000).toFixed(1))}万`;
  }
  if (variance >= 10) {
    return Math.round(variance).toLocaleString('en-US');
  }
  return String(Number(variance.toFixed(1)));
}

function formatCompactRatio(ratio: number): string {
  if (!Number.isFinite(ratio)) return '1';
  if (ratio >= 100) {
    return Math.round(ratio).toLocaleString('en-US');
  }
  return String(Number(ratio.toFixed(1)));
}

function formatCompactStdDev(stdDev: number): string {
  if (!Number.isFinite(stdDev) || stdDev <= 0) return '0';
  if (stdDev >= 10) {
    return Math.round(stdDev).toLocaleString('en-US');
  }
  return String(Number(stdDev.toFixed(1)));
}

export function countTriggeredWicks(
  cards: readonly Card[],
  wicks: readonly WickState[],
  result: ScoringResult,
  preview: SandboxCombatPreview,
): number {
  const triggeredIds = new Set<string>();
  for (const step of result.steps) {
    if (step.sourceType === 'wick' && step.sourceId) {
      triggeredIds.add(step.sourceId);
    }
  }
  const keepNodes = preview.formation?.keepNodesOnDetonate ?? 0;
  const baseEval = cards.length > 0 ? evaluateHand(cards) : null;
  let active = 0;
  for (const w of wicks) {
    const def = WICKS_BY_ID[w.id];
    const mod = def?.ruleModifiers;
    const activeByStep = triggeredIds.has(w.id);
    const activeByBaguaKeep = w.id === 'wick_bagua_lantern' && keepNodes > 0;
    const activeByAllCardsScore =
      baseEval !== null &&
      mod?.allCardsScore === true &&
      result.scoringCardIds.length > baseEval.scoringCards.length;
    const activeByStraightRule =
      baseEval !== null &&
      ((mod?.straightMinCards !== undefined && mod.straightMinCards < 5) ||
        (mod?.straightMaxGap !== undefined && mod.straightMaxGap > 0)) &&
      (result.handType === 'straight' || result.handType === 'straight_flush') &&
      baseEval.handType !== result.handType;
    const activeByFlushRule =
      baseEval !== null &&
      mod?.flushMinCards !== undefined &&
      mod.flushMinCards < 5 &&
      (result.handType === 'flush' || result.handType === 'straight_flush') &&
      baseEval.handType !== result.handType;
    const activeByPairFusion =
      baseEval !== null &&
      mod?.allowPairFusion === true &&
      result.handType === 'pair' &&
      result.fusionType !== null &&
      baseEval.fusionType === null;

    if (
      activeByStep ||
      activeByBaguaKeep ||
      activeByAllCardsScore ||
      activeByStraightRule ||
      activeByFlushRule ||
      activeByPairFusion
    ) {
      active += 1;
    }
  }
  return active;
}

/**
 * 单源计分 + 实战预估快照（`recomputeAndRenderRightCol` 与 `computeSandboxBuildMatrix` 共用，杜绝双口径漂移）。
 */
export function evaluateSandboxHandSnapshot(
  cards: readonly Card[],
  ctx: SandboxEvalContext,
  seed = SANDBOX_BASE_SEED,
): SandboxHandSnapshot {
  const evalOptions = collectHandEvalOptions(ctx.wicks, WICKS_BY_ID);
  const evaluation = evaluateHand(cards, evalOptions);

  const manualLevels: Partial<ManualLevelMap> = {
    [evaluation.handType]: ctx.handLevel,
  };

  const heldCards: Card[] = Array.from({ length: ctx.heldFrostCount }, (_, i) => ({
    id: `sb_held_${i}`,
    element: 'frost',
    rank: 5,
    seal: 'none',
  }));

  const spellCoefficient =
    evaluation.fusionType !== null
      ? FUSION_META[evaluation.fusionType].spellMultiplier
      : ELEMENT_META[evaluation.primaryElement].spellMultiplier;

  const isBossNight =
    ctx.nightNumber === PAPER_JUDGE_NIGHT ||
    ctx.nightNumber === THOUSAND_LANTERNS_NIGHT ||
    ctx.nightNumber === INK_SEA_LORD_NIGHT;
  const effectiveFormationNodes =
    ctx.walkerId === 'formation_master' ? ctx.activeFormationNodes : 0;
  const effectiveFormationEnemies =
    ctx.walkerId === 'formation_master' ? ctx.enemiesInsideFormation : 0;

  const useThunderOverride = ctx.overrideThunderChains === true;
  const scoringContext: ScoringContext = {
    handLevels: manualLevels,
    handStatsTable: HAND_BASE_STATS,
    wicks: ctx.wicks,
    wickCatalog: WICKS_BY_ID,
    sectCatalog: SECTS,
    heldCards,
    handSizeBeforeCast: cards.length + heldCards.length,
    deckCards: DEFAULT_SANDBOX_DECK,
    totalDeckSize: DEFAULT_SANDBOX_DECK.length,
    walkerId: ctx.walkerId,
    inkDrops: ctx.inkDrops,
    burnedThisNight: ctx.burnedThisNight,
    dashesRecently: ctx.dashesRecently,
    ...(useThunderOverride
      ? {
          thunderChainsContext: ctx.thunderChains,
          overrideThunderChains: true,
        }
      : {}),
    missingHpPct: ctx.missingHpPct,
    activeFormationNodes: effectiveFormationNodes,
    enemiesInsideFormation: effectiveFormationEnemies,
    nightNumber: ctx.nightNumber,
    isBossNight,
    spellCoefficient,
    rng: createSandboxRng(seed),
  };

  const autoThunderChains = resolveExpectedThunderChains(evaluation, scoringContext);
  const resolvedThunderChains =
    useThunderOverride && Number.isFinite(ctx.thunderChains)
      ? Math.max(0, Math.floor(ctx.thunderChains))
      : autoThunderChains;

  const result = scoreHand(evaluation, scoringContext);

  const preview = computeSandboxCombatPreview(result, {
    walkerId: ctx.walkerId,
    nightNumber: ctx.nightNumber,
    activeFormationNodes: effectiveFormationNodes,
    enemiesInsideFormation: effectiveFormationEnemies,
    spellCoefficient,
  });

  const activeWickCount = countTriggeredWicks(cards, ctx.wicks, result, preview);

  return {
    cards: cards.map((c) => ({ ...c })),
    result,
    preview,
    activeWickCount,
    autoThunderChains,
    resolvedThunderChains,
  };
}

function buildCompareReasonText(
  verdictTone: SandboxCompareTone,
  currentSnapshot: SandboxHandSnapshot,
  currentActiveWicks: number,
  mashActiveWicks: number,
  totalWicks: number,
): string {
  if (verdictTone === 'weak') {
    if (
      currentSnapshot.result.handType === 'high_card' &&
      currentSnapshot.preview.formation !== null &&
      currentSnapshot.preview.formation.activeNodes > 0 &&
      !currentSnapshot.preview.formation.willDetonate
    ) {
      return '当前为散牌（保桩未引阵），建议切左侧流派预设或点下方牌型试打';
    }
    return '当前为散牌/弱协同，建议切左侧流派预设或点下方牌型试打';
  }

  const parts: string[] = [];
  if (totalWicks > 0) {
    if (currentActiveWicks > mashActiveWicks) {
      parts.push(`灯芯触发 ${currentActiveWicks}/${totalWicks}（乱按仅 ${mashActiveWicks}/${totalWicks}）`);
    } else {
      parts.push(`灯芯触发 ${currentActiveWicks}/${totalWicks}`);
    }
  }

  if (currentSnapshot.result.fusionType !== null) {
    parts.push(`触发双元融合·${FUSION_META[currentSnapshot.result.fusionType].name}`);
  }
  if (currentSnapshot.preview.triggers > 1) {
    parts.push(`连放 ×${currentSnapshot.preview.triggers}`);
  }
  if (currentSnapshot.preview.formation?.willDetonate) {
    const f = currentSnapshot.preview.formation;
    const detPrefix =
      f.activeNodes >= DEFAULT_FORMATION_CONFIG.maxNodes ? '三才引爆' : `${f.activeNodes}桩引爆`;
    parts.push(`${detPrefix} ×${Number(f.totalDetonateMult.toFixed(2))}`);
  }
  if (parts.length < 2 && currentSnapshot.result.activeSectBonuses.length > 0) {
    parts.push(currentSnapshot.result.activeSectBonuses[0]!.tier.label);
  }

  return parts.length > 0 ? parts.slice(0, 3).join(' · ') : '成牌威能与牌型基础显著领先乱按散牌';
}

/**
 * 纯函数同灯芯 6 牌型横评 + 「动脑成牌 vs 乱按散牌」实时收益对照矩阵（每档 5 手真实来牌采样，100% 走真实计分引擎）。
 */
export function computeSandboxBuildMatrix(
  currentCards: readonly Card[],
  currentSnapshot: SandboxHandSnapshot,
  ctx: SandboxEvalContext,
): SandboxBuildMatrix {
  const elements = resolveSandboxBuildElements(ctx.wicks, ctx.referenceCards ?? currentCards);
  const totalWicks = ctx.wicks.length;

  const rawEntries = MATRIX_HAND_SPECS.map((spec) => {
    const sampleSet = buildCanonicalSandboxSamples(spec.id, elements);
    const sampleSnapshots = sampleSet.samples.map((sampleCards, sampleIndex) => {
      const sampleSeed = (SANDBOX_BASE_SEED + Math.imul(sampleIndex, SANDBOX_SAMPLE_SEED_STRIDE)) | 0;
      return evaluateSandboxHandSnapshot(sampleCards, ctx, sampleSeed);
    });
    const repCards = sampleSet.samples[sampleSet.representativeIndex]!;
    const repSnapshot = sampleSnapshots[sampleSet.representativeIndex]!;
    const sampleScores = sampleSnapshots.map((s) => s.result.finalScore);
    const sampleBursts = sampleSnapshots.map((s) => s.preview.totalBurstDamage);
    const scoreStats = computePopulationStats(sampleScores);
    const burstStats = computePopulationStats(sampleBursts);

    return {
      spec,
      sampleHands: sampleSet.samples,
      cards: repCards,
      snapshot: repSnapshot,
      sampleScores,
      sampleBursts,
      scoreStats,
      burstStats,
    };
  });

  const mashRaw = rawEntries.find((e) => e.spec.id === 'mash')!;
  const mashMeanBurst = mashRaw.burstStats.mean;

  let bestIndex = 0;
  let maxBurstDamage = 0;
  for (let i = 0; i < rawEntries.length; i++) {
    const cand = rawEntries[i]!;
    if (cand.burstStats.max > maxBurstDamage) {
      maxBurstDamage = cand.burstStats.max;
    }
    if (i === 0) {
      bestIndex = 0;
      continue;
    }
    const best = rawEntries[bestIndex]!;
    if (cand.burstStats.mean > best.burstStats.mean) {
      bestIndex = i;
    } else if (cand.burstStats.mean === best.burstStats.mean) {
      const candIsMash = cand.spec.id === 'mash';
      const bestIsMash = best.spec.id === 'mash';
      if (!candIsMash && bestIsMash) {
        bestIndex = i;
      } else if (candIsMash === bestIsMash && cand.burstStats.max > best.burstStats.max) {
        bestIndex = i;
      }
    }
  }

  const entries: SandboxBuildMatrixEntry[] = rawEntries.map((raw, idx) => {
    const { result, preview, activeWickCount } = raw.snapshot;
    const ratioVsMash =
      mashMeanBurst > 0 ? Number((raw.burstStats.mean / mashMeanBurst).toFixed(2)) : 1;
    return {
      id: raw.spec.id,
      label: raw.spec.label,
      cards: raw.cards,
      handType: result.handType,
      hasFusion: result.fusionType !== null,
      fusionName: result.fusionType !== null ? FUSION_META[result.fusionType].name : null,
      finalScore: result.finalScore,
      totalBurstDamage: preview.totalBurstDamage,
      singleTriggerDamage: preview.singleTriggerDamage,
      triggers: preview.triggers,
      willDetonate: preview.formation?.willDetonate ?? false,
      sampleCount: raw.sampleHands.length,
      sampleHands: raw.sampleHands,
      sampleScores: raw.sampleScores,
      sampleBursts: raw.sampleBursts,
      minScore: raw.scoreStats.min,
      maxScore: raw.scoreStats.max,
      meanScore: raw.scoreStats.mean,
      scoreVariance: raw.scoreStats.variance,
      scoreStdDev: raw.scoreStats.stdDev,
      minBurst: raw.burstStats.min,
      maxBurst: raw.burstStats.max,
      meanBurst: raw.burstStats.mean,
      burstVariance: raw.burstStats.variance,
      burstStdDev: raw.burstStats.stdDev,
      ratioVsMash,
      activeWickCount,
      totalWicks,
      isBest: idx === bestIndex,
      snapshot: raw.snapshot,
    };
  });

  const mashEntry = entries.find((e) => e.id === 'mash')!;
  const bestEntry = entries[bestIndex]!;

  const currentScore = currentSnapshot.result.finalScore;
  const currentBurstDamage = currentSnapshot.preview.totalBurstDamage;
  const mashBurstDamage = Math.round(mashEntry.meanBurst);
  const damageGain = currentBurstDamage - mashBurstDamage;
  const currentRatioVsMash =
    mashEntry.meanBurst > 0 ? Number((currentBurstDamage / mashEntry.meanBurst).toFixed(2)) : 1;

  const sealCount = currentCards.filter((c) => c.seal !== 'none').length;
  let unsealedBurstDamage = currentBurstDamage;
  let unsealedRatioVsMash = currentRatioVsMash;
  if (sealCount > 0) {
    const unsealedCards = currentCards.map((c) => ({ ...c, seal: 'none' as const }));
    const unsealedSnapshot = evaluateSandboxHandSnapshot(unsealedCards, ctx);
    unsealedBurstDamage = unsealedSnapshot.preview.totalBurstDamage;
    unsealedRatioVsMash =
      mashEntry.meanBurst > 0
        ? Number((unsealedBurstDamage / mashEntry.meanBurst).toFixed(2))
        : 1;
  }

  const assumesEmptyHandAfterCast =
    ctx.heldFrostCount === 0 &&
    ctx.wicks.some((w) => {
      const def = WICKS_BY_ID[w.id];
      return (
        def?.scoringRules?.some((rule) => rule.condition?.maxHandSizeAfterCast === 0) ?? false
      );
    });

  const currentActiveWicks = countTriggeredWicks(
    currentCards,
    ctx.wicks,
    currentSnapshot.result,
    currentSnapshot.preview,
  );
  const mashActiveWicks = mashEntry.activeWickCount;

  const verdictTone: SandboxCompareTone =
    currentRatioVsMash >= 4.0 && currentSnapshot.result.handType !== 'high_card'
      ? 'strong'
      : currentRatioVsMash >= 1.8
        ? 'moderate'
        : 'weak';
  const verdictLabel =
    verdictTone === 'strong' ? '构筑碾压' : verdictTone === 'moderate' ? '成型增效' : '接近乱按';
  const reasonText = buildCompareReasonText(
    verdictTone,
    currentSnapshot,
    currentActiveWicks,
    mashActiveWicks,
    totalWicks,
  );

  return {
    elements,
    entries,
    mashEntry,
    bestEntry,
    maxBurstDamage,
    assumesEmptyHandAfterCast,
    currentVsMash: {
      currentScore,
      currentBurstDamage,
      mashBurstDamage,
      mashMinBurst: mashEntry.minBurst,
      mashMaxBurst: mashEntry.maxBurst,
      mashMeanBurst: mashEntry.meanBurst,
      mashMinScore: mashEntry.minScore,
      mashMaxScore: mashEntry.maxScore,
      mashMeanScore: mashEntry.meanScore,
      mashScoreVariance: mashEntry.scoreVariance,
      mashScoreStdDev: mashEntry.scoreStdDev,
      damageGain,
      ratioVsMash: currentRatioVsMash,
      sealCount,
      unsealedBurstDamage,
      unsealedRatioVsMash,
      currentActiveWicks,
      mashActiveWicks,
      totalWicks,
      verdictTone,
      verdictLabel,
      reasonText,
    },
  };
}

function matchesMatrixEntry(result: ScoringResult, entry: SandboxBuildMatrixEntry): boolean {
  if (entry.id === 'mash') {
    return result.handType === 'high_card';
  }
  if (entry.id === 'fusion_two_pair') {
    return result.handType === 'two_pair' && result.fusionType !== null;
  }
  return result.handType === entry.handType;
}

/**
 * 计分沙盒面板（纯 DOM API 安全构建，M1 核心验收 & 调优利器）：
 * - 手动配置 1–5 张牌（元素/点数/蜡封）、0–5 个不重复灯芯（拖拽调换左右顺序）、诀谱等级与上下文
 * - 调数字输入框仅触发右侧实时重算，绝不重建左侧表单丢焦点
 * - 默认注入标准 40 张初始牌组作为 `deckCards`，让「朱砂炉」等牌组依赖灯芯直接可测
 */
export class ScoringSandbox {
  private backdropEl: HTMLDivElement | null = null;
  private leftColEl: HTMLDivElement | null = null;
  private wickMountEl: HTMLDivElement | null = null;
  private eqControlsEl: HTMLDivElement | null = null;
  private catalogTabsEl: HTMLDivElement | null = null;
  private catalogGridEl: HTMLDivElement | null = null;
  private summaryEl: HTMLDivElement | null = null;
  private compareCardEl: HTMLDivElement | null = null;
  private matrixEl: HTMLDivElement | null = null;
  private logBodyEl: HTMLTableSectionElement | null = null;
  private presetBtnEls: HTMLButtonElement[] = [];
  private formationNodesFieldEl: HTMLLabelElement | null = null;
  private formationEnemiesFieldEl: HTMLLabelElement | null = null;
  private formationNodesInputEl: HTMLInputElement | null = null;
  private formationEnemiesInputEl: HTMLInputElement | null = null;
  private overrideThunderCheckboxEl: HTMLInputElement | null = null;
  private thunderChainsInputEl: HTMLInputElement | null = null;
  private thunderChainsAutoEl: HTMLSpanElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  private wickBar = new WickBarUI({
    onReorder: (from, to) => this.reorderWicks(from, to),
  });
  private animUI = new ScoreAnimationUI();

  private isOpenState = false;
  private activePresetIndex: number | null = 0;
  private savedPreQuickCards: Card[] | null = null;
  private quickCompareMode: SandboxMatrixHandId | null = null;
  private cards: Card[] = [];
  private wicks: WickState[] = [];
  private walkerId: WalkerId = 'lantern_bearer';
  private handLevel = 1;
  private heldFrostCount = 1;
  private inkDrops = 120;
  private thunderChains = 3;
  private overrideThunderChains = false;
  private lastAutoThunderChains = 0;
  private hasManualThunderChainsEdit = false;
  private burnedThisNight = 0;
  private dashesRecently = 0;
  private missingHpPct = 0;
  private activeFormationNodes = 0;
  private enemiesInsideFormation = 0;
  private nightNumber = 5;
  private catalogTab: CatalogFilterTab = 'm1';
  private sectFilter: SectFilter = 'all';
  private nextCardSeq = 100;
  private lastResult: ScoringResult | null = null;
  private lastCombatPreview: SandboxCombatPreview | null = null;
  private lastBuildMatrix: SandboxBuildMatrix | null = null;

  private readonly callbacks: ScoringSandboxCallbacks;

  constructor(callbacks: ScoringSandboxCallbacks = {}) {
    this.callbacks = callbacks;
    this.loadPreset(SANDBOX_PRESETS[0]!, 0);
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', 'iw-sandbox-backdrop');
    const shell = createEl(doc, 'div', 'iw-panel iw-sandbox-shell');

    // Header
    const header = createEl(doc, 'div', 'iw-sandbox-header');
    const title = createEl(
      doc,
      'div',
      'iw-sandbox-title',
      '墨烛牌局 · 计分引擎沙盒（实时顺序结算 & 动画试播）',
    );
    const closeBtn = createEl(doc, 'button', 'iw-btn-ghost', '关闭沙盒');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());
    header.append(title, closeBtn);

    // 3-Column Body
    const grid = createEl(doc, 'div', 'iw-sandbox-grid');
    const leftCol = createEl(doc, 'div', 'iw-sandbox-col');
    const midCol = createEl(doc, 'div', 'iw-sandbox-col');

    const midTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      '5 槽灯芯装配（拖拽可调换左右触发顺序，验证 +倍 在 ×倍 左侧收益）',
    );
    const wickMount = createEl(doc, 'div');
    const eqControls = createEl(doc, 'div', 'iw-sb-equipped-controls');
    const catTabs = createEl(doc, 'div', 'iw-sb-catalog-filters');
    const catGrid = createEl(doc, 'div', 'iw-sb-wick-catalog');
    midCol.append(midTitle, wickMount, eqControls, catTabs, catGrid);

    const rightCol = createEl(doc, 'div', 'iw-sandbox-col');
    const summary = createEl(doc, 'div', 'iw-sb-summary');
    const compareCard = createEl(doc, 'div', 'iw-sb-compare-card');
    const matrixBox = createEl(doc, 'div', 'iw-sb-matrix');

    const playBtn = createEl(
      doc,
      'button',
      'iw-sb-play-btn',
      '▶ 施放试播计分动画（同步点亮左→右灯芯）',
    );
    playBtn.type = 'button';
    playBtn.addEventListener('click', () => this.replayAnimation());

    const tableTitle = createEl(doc, 'h3', 'iw-sb-h3', '有序计分事件流水表（按左→右结算顺序）');
    const table = createEl(doc, 'table', 'iw-sb-log-table');
    const thead = createEl(doc, 'thead');
    const headTr = createEl(doc, 'tr');
    for (const heading of ['#', '来源', '标签', '筹/倍变动', '步后 筹×倍']) {
      headTr.appendChild(createEl(doc, 'th', undefined, heading));
    }
    thead.appendChild(headTr);
    const logBody = createEl(doc, 'tbody');
    table.append(thead, logBody);

    rightCol.append(summary, compareCard, matrixBox, playBtn, tableTitle, table);
    grid.append(leftCol, midCol, rightCol);
    shell.append(header, grid);

    const animHost = createEl(doc, 'div');
    animHost.style.position = 'fixed';
    animHost.style.inset = '0';
    animHost.style.pointerEvents = 'none';
    animHost.style.zIndex = '80';

    backdrop.append(shell, animHost);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.leftColEl = leftCol;
    this.wickMountEl = wickMount;
    this.eqControlsEl = eqControls;
    this.catalogTabsEl = catTabs;
    this.catalogGridEl = catGrid;
    this.summaryEl = summary;
    this.compareCardEl = compareCard;
    this.matrixEl = matrixBox;
    this.logBodyEl = logBody;

    this.wickBar.mount(wickMount);
    this.animUI.mount(animHost);

    const win = doc.defaultView;
    if (win) {
      this.keydownHandler = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && this.isOpenState) {
          e.preventDefault();
          this.close();
        }
      };
      win.addEventListener('keydown', this.keydownHandler);
    }

    if (this.isOpenState) {
      backdrop.classList.add('is-open');
    }
    this.renderAll();
  }

  open(): void {
    this.isOpenState = true;
    this.backdropEl?.classList.add('is-open');
    this.renderAll();
  }

  close(options?: { readonly silent?: boolean }): void {
    if (!this.isOpenState) return;
    this.isOpenState = false;
    this.animUI.clear();
    this.backdropEl?.classList.remove('is-open');
    if (options?.silent !== true) {
      this.callbacks.onClose?.();
    }
  }

  toggle(): void {
    if (this.isOpenState) {
      this.close();
    } else {
      this.open();
    }
  }

  isOpen(): boolean {
    return this.isOpenState;
  }

  getLastResult(): ScoringResult | null {
    return this.lastResult;
  }

  getLastCombatPreview(): SandboxCombatPreview | null {
    return this.lastCombatPreview;
  }

  getLastBuildMatrix(): SandboxBuildMatrix | null {
    return this.lastBuildMatrix;
  }

  private loadPreset(preset: SandboxPreset, presetIndex: number | null): void {
    this.activePresetIndex = presetIndex;
    this.savedPreQuickCards = null;
    this.quickCompareMode = null;
    this.cards = preset.cards.map((c) => ({ ...c }));
    this.wicks = preset.wicks.map((w) => ({ ...w }));
    this.walkerId = preset.walkerId ?? 'lantern_bearer';
    this.handLevel = preset.handLevel ?? 1;
    this.heldFrostCount = preset.heldFrostCount ?? 1;
    this.inkDrops = preset.inkDrops ?? 100;
    this.thunderChains = preset.thunderChains ?? 3;
    this.overrideThunderChains = false;
    this.lastAutoThunderChains = 0;
    this.hasManualThunderChainsEdit = false;
    this.burnedThisNight = preset.burnedThisNight ?? 0;
    this.dashesRecently = preset.dashesRecently ?? 0;
    this.missingHpPct = preset.missingHpPct ?? 0;
    this.activeFormationNodes = preset.activeFormationNodes ?? 0;
    this.enemiesInsideFormation = preset.enemiesInsideFormation ?? 0;
    this.nightNumber = preset.night ?? 5;
  }

  private syncPresetButtons(): void {
    this.presetBtnEls.forEach((btn, idx) => {
      btn.classList.toggle('is-active', this.activePresetIndex === idx);
    });
  }

  private clearActivePresetHighlight(): void {
    if (this.activePresetIndex !== null) {
      this.activePresetIndex = null;
      this.syncPresetButtons();
    }
  }

  private clearQuickCompareOnManualCardEdit(): void {
    this.savedPreQuickCards = null;
    this.quickCompareMode = null;
    this.clearActivePresetHighlight();
  }

  private applyQuickCompareHand(entry: SandboxBuildMatrixEntry): void {
    if (this.savedPreQuickCards === null) {
      this.savedPreQuickCards = this.cards.map((c) => ({ ...c }));
    }
    this.cards = entry.cards.map((c) => ({ ...c }));
    this.quickCompareMode = entry.id;
    this.renderLeftCol();
    this.recomputeAndRenderRightCol();
  }

  private restorePreQuickCards(): void {
    if (this.savedPreQuickCards === null) return;
    this.cards = this.savedPreQuickCards.map((c) => ({ ...c }));
    this.savedPreQuickCards = null;
    this.quickCompareMode = null;
    this.renderLeftCol();
    this.recomputeAndRenderRightCol();
  }

  private syncFormationInputs(): void {
    const isFormation = this.walkerId === 'formation_master';
    if (this.formationNodesInputEl) {
      this.formationNodesInputEl.disabled = !isFormation;
    }
    if (this.formationEnemiesInputEl) {
      this.formationEnemiesInputEl.disabled = !isFormation;
    }
    this.formationNodesFieldEl?.classList.toggle('is-muted', !isFormation);
    this.formationEnemiesFieldEl?.classList.toggle('is-muted', !isFormation);
  }

  private reorderWicks(fromIndex: number, toIndex: number): void {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= this.wicks.length ||
      toIndex >= this.wicks.length
    ) {
      return;
    }
    const next = [...this.wicks];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    this.wicks = next;
    this.quickCompareMode = null;
    this.clearActivePresetHighlight();
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private addWick(def: WickDefinition): void {
    if (this.wicks.length >= MAX_WICK_SLOTS) return;
    // 防重复装备同名灯芯（与 shopEngine.ts 规则一致）
    if (this.wicks.some((w) => w.id === def.id)) return;
    if (def.secondarySect) {
      const currentDuals = this.wicks.filter(
        (w) => (w.secondarySect ?? WICKS_BY_ID[w.id]?.secondarySect) !== undefined,
      ).length;
      if (currentDuals >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks) {
        return;
      }
    }
    this.wicks = [
      ...this.wicks,
      {
        id: def.id,
        sect: def.sect,
        ...(def.secondarySect ? { secondarySect: def.secondarySect } : {}),
        stacks: 0,
      },
    ];
    this.quickCompareMode = null;
    this.clearActivePresetHighlight();
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private removeWick(index: number): void {
    this.wicks = this.wicks.filter((_, idx) => idx !== index);
    this.quickCompareMode = null;
    this.clearActivePresetHighlight();
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private adjustWickStacks(index: number, delta: number): void {
    this.wicks = this.wicks.map((w, idx) =>
      idx === index ? { ...w, stacks: Math.max(0, w.stacks + delta) } : w,
    );
    this.quickCompareMode = null;
    this.clearActivePresetHighlight();
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private renderAll(): void {
    if (!this.backdropEl) return;
    this.renderLeftCol();
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private renderLeftCol(): void {
    if (!this.leftColEl) return;
    const doc = this.leftColEl.ownerDocument;
    this.leftColEl.replaceChildren();

    const presetTitle = createEl(doc, 'h3', 'iw-sb-h3', '快捷牌局场景预设（含五大构筑流派）');
    const presetRow = createEl(doc, 'div', 'iw-sb-row');
    this.presetBtnEls = [];
    SANDBOX_PRESETS.forEach((preset, presetIdx) => {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.activePresetIndex === presetIdx ? ' is-active' : ''}`,
        preset.label,
      );
      btn.type = 'button';
      btn.dataset.presetIndex = String(presetIdx);
      btn.dataset.presetId = preset.id;
      btn.title = `${preset.archetypeTag} · ${preset.label}`;
      btn.addEventListener('click', () => {
        this.loadPreset(preset, presetIdx);
        this.renderAll();
      });
      this.presetBtnEls.push(btn);
      presetRow.appendChild(btn);
    });

    const cardsHead = createEl(doc, 'div', 'iw-sb-field');
    const cardsTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `打出符牌（${this.cards.length} / ${MAX_CAST_CARDS}）`,
    );
    const addCardBtn = createEl(doc, 'button', 'iw-btn-ghost', '+ 加牌');
    addCardBtn.type = 'button';
    addCardBtn.disabled = this.cards.length >= MAX_CAST_CARDS;
    addCardBtn.addEventListener('click', () => {
      if (this.cards.length >= MAX_CAST_CARDS) return;
      this.clearQuickCompareOnManualCardEdit();
      this.nextCardSeq += 1;
      this.cards.push({
        id: `sb_${this.nextCardSeq}`,
        element: 'ember',
        rank: 5,
        seal: 'none',
      });
      this.renderLeftCol();
      this.recomputeAndRenderRightCol();
    });
    cardsHead.append(cardsTitle, addCardBtn);

    const cardList = createEl(doc, 'div');
    cardList.style.display = 'flex';
    cardList.style.flexDirection = 'column';
    cardList.style.gap = '5px';

    this.cards.forEach((card, idx) => {
      const row = createEl(doc, 'div', 'iw-sb-card-editor');
      row.style.setProperty('--c-accent', ELEMENT_META[card.element].primaryColor);

      const elSelect = createEl(doc, 'select', 'iw-sb-select');
      for (const el of ELEMENTS) {
        const opt = createEl(doc, 'option', undefined, ELEMENT_META[el].name);
        opt.value = el;
        opt.selected = el === card.element;
        elSelect.appendChild(opt);
      }
      elSelect.addEventListener('change', () => {
        const nextEl = elSelect.value as ElementType;
        this.clearQuickCompareOnManualCardEdit();
        this.cards[idx] = { ...this.cards[idx]!, element: nextEl };
        row.style.setProperty('--c-accent', ELEMENT_META[nextEl].primaryColor);
        this.recomputeAndRenderRightCol();
      });

      const rankSelect = createEl(doc, 'select', 'iw-sb-select');
      for (let r = 1; r <= 10; r++) {
        const opt = createEl(doc, 'option', undefined, `${r}点`);
        opt.value = String(r);
        opt.selected = r === card.rank;
        rankSelect.appendChild(opt);
      }
      rankSelect.addEventListener('change', () => {
        this.clearQuickCompareOnManualCardEdit();
        this.cards[idx] = { ...this.cards[idx]!, rank: Number(rankSelect.value) };
        this.recomputeAndRenderRightCol();
      });

      const sealSelect = createEl(doc, 'select', 'iw-sb-select');
      for (const s of SEAL_OPTIONS) {
        const opt = createEl(doc, 'option', undefined, s.label);
        opt.value = s.id;
        opt.selected = s.id === card.seal;
        sealSelect.appendChild(opt);
      }
      sealSelect.addEventListener('change', () => {
        this.clearQuickCompareOnManualCardEdit();
        this.cards[idx] = { ...this.cards[idx]!, seal: sealSelect.value as WaxSealType };
        this.recomputeAndRenderRightCol();
      });

      const delBtn = createEl(doc, 'button', 'iw-btn-ghost', '×');
      delBtn.type = 'button';
      delBtn.disabled = this.cards.length <= 1;
      delBtn.addEventListener('click', () => {
        if (this.cards.length <= 1) return;
        this.clearQuickCompareOnManualCardEdit();
        this.cards.splice(idx, 1);
        this.renderLeftCol();
        this.recomputeAndRenderRightCol();
      });

      row.append(elSelect, rankSelect, sealSelect, delBtn);
      cardList.appendChild(row);
    });

    const ctxTitle = createEl(doc, 'h3', 'iw-sb-h3', '局内上下文参数');
    const ctxList = createEl(doc, 'div');
    ctxList.style.display = 'flex';
    ctxList.style.flexDirection = 'column';
    ctxList.style.gap = '6px';

    const walkerField = createEl(doc, 'label', 'iw-sb-field');
    walkerField.appendChild(createEl(doc, 'span', undefined, '行者'));
    const walkerSel = createEl(doc, 'select', 'iw-sb-select');
    walkerSel.dataset.ctxField = 'walkerId';
    for (const w of WALKERS) {
      const opt = createEl(doc, 'option', undefined, w.name);
      opt.value = w.id;
      opt.selected = w.id === this.walkerId;
      walkerSel.appendChild(opt);
    }
    walkerSel.addEventListener('change', () => {
      this.walkerId = walkerSel.value as WalkerId;
      this.clearActivePresetHighlight();
      this.syncFormationInputs();
      this.recomputeAndRenderRightCol();
    });
    walkerField.appendChild(walkerSel);
    ctxList.appendChild(walkerField);

    const makeNumberField = (
      label: string,
      fieldKey: string,
      value: number,
      min: number,
      max: number,
      onChange: (val: number) => void,
    ): { readonly row: HTMLLabelElement; readonly input: HTMLInputElement } => {
      const row = createEl(doc, 'label', 'iw-sb-field');
      row.appendChild(createEl(doc, 'span', undefined, label));
      const input = createEl(doc, 'input', 'iw-sb-input');
      input.type = 'number';
      input.dataset.ctxField = fieldKey;
      input.style.width = '72px';
      input.min = String(min);
      input.max = String(max);
      input.value = String(value);
      const applyVal = () => {
        const parsed = Math.max(min, Math.min(max, Math.floor(Number(input.value) || min)));
        onChange(parsed);
        this.clearActivePresetHighlight();
        // 仅更新右侧计分流水与预设高亮，不重建左侧表单，彻底防止丢焦点
        this.recomputeAndRenderRightCol();
      };
      input.addEventListener('input', applyVal);
      input.addEventListener('change', () => {
        const parsed = Math.max(min, Math.min(max, Math.floor(Number(input.value) || min)));
        input.value = String(parsed);
        onChange(parsed);
        this.clearActivePresetHighlight();
        this.recomputeAndRenderRightCol();
      });
      row.appendChild(input);
      return { row, input };
    };

    const formationNodesField = makeNumberField(
      `场上墨阵桩数（0–${DEFAULT_FORMATION_CONFIG.maxNodes} · 阵图师）`,
      'activeFormationNodes',
      this.activeFormationNodes,
      0,
      DEFAULT_FORMATION_CONFIG.maxNodes,
      (v) => {
        this.activeFormationNodes = v;
      },
    );
    const formationEnemiesField = makeNumberField(
      '阵内敌人数（三才阵芯）',
      'enemiesInsideFormation',
      this.enemiesInsideFormation,
      0,
      20,
      (v) => {
        this.enemiesInsideFormation = v;
      },
    );
    this.formationNodesFieldEl = formationNodesField.row;
    this.formationNodesInputEl = formationNodesField.input;
    this.formationEnemiesFieldEl = formationEnemiesField.row;
    this.formationEnemiesInputEl = formationEnemiesField.input;
    this.syncFormationInputs();

    const thunderField = createEl(doc, 'div', 'iw-sb-field iw-sb-field-thunder');
    const thunderLabelGroup = createEl(doc, 'span', 'iw-sb-field-label-group');
    thunderLabelGroup.appendChild(createEl(doc, 'span', undefined, '雷连锁次数（雷鸣）'));
    const thunderAutoEl = createEl(doc, 'span', 'iw-sb-ctx-auto', '自动推导');
    thunderAutoEl.dataset.ctxAuto = 'thunderChains';
    thunderLabelGroup.appendChild(thunderAutoEl);

    const thunderControls = createEl(doc, 'span', 'iw-sb-field-controls');
    const overrideToggle = createEl(doc, 'label', 'iw-sb-ctx-toggle');
    const overrideCheckbox = createEl(doc, 'input');
    overrideCheckbox.type = 'checkbox';
    overrideCheckbox.dataset.ctxField = 'overrideThunderChains';
    overrideCheckbox.checked = this.overrideThunderChains;
    overrideToggle.append(overrideCheckbox, createEl(doc, 'span', undefined, '手动覆写'));

    const thunderInput = createEl(
      doc,
      'input',
      `iw-sb-input${this.overrideThunderChains ? '' : ' is-auto'}`,
    );
    thunderInput.type = 'number';
    thunderInput.dataset.ctxField = 'thunderChains';
    thunderInput.style.width = '54px';
    thunderInput.min = '0';
    thunderInput.max = '30';
    thunderInput.value = String(
      this.overrideThunderChains ? this.thunderChains : this.lastAutoThunderChains,
    );

    overrideCheckbox.addEventListener('change', () => {
      const nextOverride = overrideCheckbox.checked;
      if (nextOverride && !this.overrideThunderChains) {
        if (!this.hasManualThunderChainsEdit) {
          this.thunderChains = Math.max(0, Math.min(30, Math.floor(this.lastAutoThunderChains)));
        }
        thunderInput.value = String(this.thunderChains);
      }
      this.overrideThunderChains = nextOverride;
      thunderInput.classList.toggle('is-auto', !this.overrideThunderChains);
      this.clearActivePresetHighlight();
      this.recomputeAndRenderRightCol();
    });

    const applyThunderInput = (syncInputValue: boolean) => {
      const parsed = Math.max(0, Math.min(30, Math.floor(Number(thunderInput.value) || 0)));
      if (syncInputValue) {
        thunderInput.value = String(parsed);
      }
      this.thunderChains = parsed;
      this.hasManualThunderChainsEdit = true;
      if (!this.overrideThunderChains) {
        this.overrideThunderChains = true;
        overrideCheckbox.checked = true;
        thunderInput.classList.remove('is-auto');
      }
      this.clearActivePresetHighlight();
      this.recomputeAndRenderRightCol();
    };
    thunderInput.addEventListener('input', () => applyThunderInput(false));
    thunderInput.addEventListener('change', () => applyThunderInput(true));

    thunderControls.append(overrideToggle, thunderInput);
    thunderField.append(thunderLabelGroup, thunderControls);
    this.overrideThunderCheckboxEl = overrideCheckbox;
    this.thunderChainsInputEl = thunderInput;
    this.thunderChainsAutoEl = thunderAutoEl;

    ctxList.append(
      formationNodesField.row,
      formationEnemiesField.row,
      makeNumberField('诀谱等级（全牌型）', 'handLevel', this.handLevel, 1, 15, (v) => {
        this.handLevel = v;
      }).row,
      makeNumberField('第几夜（7/14/20为灯魇）', 'nightNumber', this.nightNumber, 1, 20, (v) => {
        this.nightNumber = v;
      }).row,
      makeNumberField('施放后手留霜牌数', 'heldFrostCount', this.heldFrostCount, 0, 7, (v) => {
        this.heldFrostCount = v;
      }).row,
      makeNumberField('持有墨滴（守财灯）', 'inkDrops', this.inkDrops, 0, 400, (v) => {
        this.inkDrops = v;
      }).row,
      thunderField,
      makeNumberField('本夜燃尽张数（燃灰窑）', 'burnedThisNight', this.burnedThisNight, 0, 20, (v) => {
        this.burnedThisNight = v;
      }).row,
      makeNumberField('近期冲刺次数（步雷诀）', 'dashesRecently', this.dashesRecently, 0, 5, (v) => {
        this.dashesRecently = v;
      }).row,
      makeNumberField('已损生命%（0–90）', 'missingHpPct', this.missingHpPct, 0, 90, (v) => {
        this.missingHpPct = v;
      }).row,
    );

    this.leftColEl.append(presetTitle, presetRow, cardsHead, cardList, ctxTitle, ctxList);
  }

  private renderMidCol(): void {
    if (!this.eqControlsEl || !this.catalogTabsEl || !this.catalogGridEl) return;
    const doc = this.eqControlsEl.ownerDocument;

    this.wickBar.update({
      wicks: this.wicks,
      reorderEnabled: true,
      inline: true,
    });

    this.eqControlsEl.replaceChildren();
    this.wicks.forEach((w, idx) => {
      const def = WICKS_BY_ID[w.id];
      const chip = createEl(doc, 'div', 'iw-sb-eq-chip');
      const name = createEl(doc, 'span', undefined, `#${idx + 1} ${def?.name ?? w.id} (层:${w.stacks})`);

      const dec = createEl(doc, 'button', 'iw-btn-ghost', '-');
      dec.type = 'button';
      dec.addEventListener('click', () => this.adjustWickStacks(idx, -1));

      const inc = createEl(doc, 'button', 'iw-btn-ghost', '+');
      inc.type = 'button';
      inc.addEventListener('click', () => this.adjustWickStacks(idx, 1));

      const rm = createEl(doc, 'button', 'iw-btn-ghost', '卸下');
      rm.type = 'button';
      rm.addEventListener('click', () => this.removeWick(idx));

      chip.append(name, dec, inc, rm);
      this.eqControlsEl?.appendChild(chip);
    });

    this.catalogTabsEl.replaceChildren();
    const poolRow = createEl(doc, 'div', 'iw-sb-row');
    const tabs: readonly [CatalogFilterTab, string][] = [
      ['m1', `初阶常驻 (${M1_WICKS.length})`],
      ['all', `全部灯芯 (${WICKS.length})`],
      ['dual', `双门并蒂 (${DUAL_SECT_WICKS.length})`],
      ['exclusive', `行者专属 (${EXCLUSIVE_WICKS.length})`],
    ];
    for (const [tabId, label] of tabs) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.catalogTab === tabId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.catalogTab = tabId;
      btn.addEventListener('click', () => {
        this.catalogTab = tabId;
        this.renderMidCol();
      });
      poolRow.appendChild(btn);
    }

    const sectRow = createEl(doc, 'div', 'iw-sb-row');
    const sectFilters: readonly [SectFilter, string][] = [
      ['all', '全门'],
      ['ember', '烬'],
      ['frost', '霜'],
      ['thunder', '雷'],
      ['shadow', '影'],
      ['misc', '杂'],
    ];
    for (const [sf, label] of sectFilters) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.sectFilter === sf ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.dataset.sectFilter = sf;
      btn.addEventListener('click', () => {
        this.sectFilter = sf;
        this.renderMidCol();
      });
      sectRow.appendChild(btn);
    }
    this.catalogTabsEl.append(poolRow, sectRow);

    const basePool =
      this.catalogTab === 'm1'
        ? M1_WICKS
        : this.catalogTab === 'dual'
          ? DUAL_SECT_WICKS
          : this.catalogTab === 'exclusive'
            ? EXCLUSIVE_WICKS
            : WICKS;

    const filtered =
      this.sectFilter === 'all'
        ? basePool
        : basePool.filter((w) => w.sect === this.sectFilter || w.secondarySect === this.sectFilter);

    const equippedIds = new Set(this.wicks.map((w) => w.id));
    this.catalogGridEl.replaceChildren();
    if (filtered.length === 0) {
      const emptyEl = createEl(
        doc,
        'div',
        'iw-sb-catalog-empty',
        '当前门派筛选下暂无匹配灯芯，可切换「全门」查看完整灯池',
      );
      this.catalogGridEl.appendChild(emptyEl);
      return;
    }
    for (const def of filtered) {
      const alreadyEquipped = equippedIds.has(def.id);
      const btn = createEl(doc, 'button', 'iw-sb-wick-item');
      btn.type = 'button';
      btn.dataset.wickId = def.id;
      btn.disabled = alreadyEquipped || this.wicks.length >= MAX_WICK_SLOTS;
      btn.style.setProperty('--w-accent', getSectColor(def.sect));
      if (alreadyEquipped) {
        btn.style.opacity = '0.48';
      }

      const exclusiveNames =
        def.exclusiveWalkerIds && def.exclusiveWalkerIds.length > 0
          ? def.exclusiveWalkerIds.map((wid) => WALKERS_BY_ID[wid]?.name ?? wid).join('/')
          : null;
      const catalogTag = def.secondarySect
        ? `并蒂·${SECTS[def.sect].name.slice(0, 1)}${SECTS[def.secondarySect].name.slice(0, 1)}`
        : exclusiveNames
          ? `${exclusiveNames}专属`
          : SECTS[def.sect].name;

      const head = createEl(doc, 'div', 'iw-sb-wick-item-head');
      const tagEl = createEl(
        doc,
        'span',
        exclusiveNames ? 'iw-sb-wick-tag is-exclusive' : 'iw-sb-wick-tag',
        catalogTag,
      );
      head.append(
        createEl(doc, 'span', undefined, `${def.name}${def.inM1 ? ' ★' : ''}${alreadyEquipped ? ' [已装]' : ''}`),
        tagEl,
      );

      btn.append(head, createEl(doc, 'div', 'iw-sb-wick-item-eff', def.shortEffect));
      btn.addEventListener('click', () => this.addWick(def));
      this.catalogGridEl.appendChild(btn);
    }
  }

  private recomputeAndRenderRightCol(): void {
    if (!this.summaryEl || !this.logBodyEl || this.cards.length === 0) return;
    const doc = this.summaryEl.ownerDocument;

    const evalCtx: SandboxEvalContext = {
      wicks: this.wicks,
      walkerId: this.walkerId,
      handLevel: this.handLevel,
      heldFrostCount: this.heldFrostCount,
      inkDrops: this.inkDrops,
      thunderChains: this.thunderChains,
      overrideThunderChains: this.overrideThunderChains,
      burnedThisNight: this.burnedThisNight,
      dashesRecently: this.dashesRecently,
      missingHpPct: this.missingHpPct,
      activeFormationNodes: this.activeFormationNodes,
      enemiesInsideFormation: this.enemiesInsideFormation,
      nightNumber: this.nightNumber,
      referenceCards: this.savedPreQuickCards ?? this.cards,
    };

    const snapshot = evaluateSandboxHandSnapshot(this.cards, evalCtx);
    const { result, preview } = snapshot;
    const spellCoefficient = preview.spellCoefficient;
    this.lastResult = result;
    this.lastCombatPreview = preview;
    this.lastAutoThunderChains = snapshot.autoThunderChains;

    if (this.thunderChainsAutoEl) {
      this.thunderChainsAutoEl.textContent =
        snapshot.autoThunderChains > 0 ? `自动 ${snapshot.autoThunderChains} 跳` : '自动推导';
      this.thunderChainsAutoEl.classList.toggle('is-overridden', this.overrideThunderChains);
    }
    if (this.thunderChainsInputEl) {
      this.thunderChainsInputEl.classList.toggle('is-auto', !this.overrideThunderChains);
      const activeEl = (doc as { activeElement?: unknown }).activeElement;
      if (!this.overrideThunderChains && activeEl !== this.thunderChainsInputEl) {
        this.thunderChainsInputEl.value = String(snapshot.autoThunderChains);
      }
    }
    if (this.overrideThunderCheckboxEl) {
      this.overrideThunderCheckboxEl.checked = this.overrideThunderChains;
    }

    const matrix = computeSandboxBuildMatrix(this.cards, snapshot, evalCtx);
    this.lastBuildMatrix = matrix;

    const handMeta = HAND_BASE_STATS[result.handType];
    const spellText =
      result.fusionType !== null
        ? `融合 · ${FUSION_META[result.fusionType].name}（×${spellCoefficient}）`
        : `${ELEMENT_META[result.primaryElement].name} · ${ELEMENT_META[result.primaryElement].spellName}（×${spellCoefficient}）`;

    const sectsText =
      result.activeSectBonuses.length > 0
        ? result.activeSectBonuses.map((b) => b.tier.label).join(' / ')
        : '无激活门派';

    const extras: string[] = [];
    if (result.extraCasts > 0) extras.push(`连放 ×${result.extraCasts + 1}`);
    if (result.inkSealEffects.length > 0) extras.push(`墨封引爆 ×${result.inkSealEffects.length}`);
    if (result.shatteredCardIds.length > 0) extras.push(`模拟琉璃碎裂 ×${result.shatteredCardIds.length}`);

    this.summaryEl.replaceChildren();
    const bigLine = createEl(
      doc,
      'div',
      'iw-sb-summary-big',
      `${handMeta.name} · 筹码 ${result.finalChips} × 倍率 ${Number(result.finalMult.toFixed(2))} = ${result.finalScore.toLocaleString('en-US')}`,
    );
    const spellLine = createEl(doc, 'div', 'iw-sb-summary-line');
    spellLine.append(
      createEl(doc, 'span', undefined, '法术：'),
      createEl(doc, 'strong', undefined, spellText),
      createEl(doc, 'span', undefined, ' → 实战单发 '),
      createEl(doc, 'strong', undefined, preview.singleTriggerDamage.toLocaleString('en-US')),
    );
    if (Math.abs(preview.walkerDamageMult - 1) > 1e-4) {
      const walkerPct = Math.round((preview.walkerDamageMult - 1) * 100);
      const sign = walkerPct >= 0 ? '+' : '';
      spellLine.append(createEl(doc, 'span', undefined, `（含行者 ${sign}${walkerPct}%）`));
    }
    if (preview.triggers > 1) {
      spellLine.append(
        createEl(
          doc,
          'span',
          undefined,
          `（连放 ×${preview.triggers} 共 ${preview.mainCastTotalDamage.toLocaleString('en-US')}）`,
        ),
      );
    }
    this.summaryEl.append(bigLine, spellLine);

    if (preview.formation !== null) {
      const f = preview.formation;
      const formationLine = createEl(doc, 'div', 'iw-sb-summary-formation');
      formationLine.dataset.summaryPart = 'formation';
      if (f.activeNodes === 0) {
        formationLine.textContent =
          '墨阵回响：当前 0 桩（布下 1–3 桩后，打出对子及以上成牌触发额外引爆）';
      } else if (!f.willDetonate) {
        formationLine.textContent = `墨阵回响：散牌不引阵，安心保 ${f.activeNodes} 桩（打出对子及以上成牌即引爆）`;
      } else {
        const multStr = Number(f.totalDetonateMult.toFixed(2));
        const bonusNote =
          f.bonusDetonateMult > 0
            ? `，含阵芯 +${Number(f.bonusDetonateMult.toFixed(2))}×`
            : '';
        const keepNote =
          f.keepNodesOnDetonate > 0 ? ` · 爆后留 ${f.keepNodesOnDetonate} 桩` : '';
        formationLine.textContent =
          `墨阵引爆（${f.activeNodes} 桩 ×${multStr}${bonusNote}）：+${f.echoDamage.toLocaleString('en-US')} 伤 → 单次总爆发 ${preview.totalBurstDamage.toLocaleString('en-US')}${keepNote}`;
      }
      this.summaryEl.appendChild(formationLine);
    } else if (
      this.wicks.some((w) => {
        const ex = WICKS_BY_ID[w.id]?.exclusiveWalkerIds;
        return ex !== undefined && ex.includes('formation_master');
      })
    ) {
      const hintLine = createEl(doc, 'div', 'iw-sb-summary-formation');
      hintLine.dataset.summaryPart = 'formation-hint';
      hintLine.textContent =
        '提示：已装配阵图师专属灯芯（实局仅阵图师可获），将左侧行者切换为「阵图师」即可开启布桩与引阵模拟';
      this.summaryEl.appendChild(hintLine);
    }

    if (preview.bossCap !== null) {
      const b = preview.bossCap;
      const capPct = Math.round(b.capFrac * 100);
      const bossLine = createEl(
        doc,
        'div',
        `iw-sb-summary-boss${b.capped ? ' is-capped' : ''}`,
      );
      bossLine.dataset.summaryPart = 'boss-cap';
      if (b.capped) {
        const overflow = preview.totalBurstDamage - b.singleCastCap;
        bossLine.textContent =
          `第 ${b.night} 夜「${b.bossName}」单发 ${capPct}% 上限：${b.singleCastCap.toLocaleString('en-US')}（灯阶1基线 · 已截断，溢出 ${overflow.toLocaleString('en-US')}）`;
      } else {
        const hpPct = Number(((preview.totalBurstDamage / b.bossMaxHp) * 100).toFixed(1));
        bossLine.textContent =
          `第 ${b.night} 夜「${b.bossName}」单发 ${capPct}% 上限：${b.singleCastCap.toLocaleString('en-US')}（灯阶1基线 · 当前占血 ${hpPct}%）`;
      }
      this.summaryEl.appendChild(bossLine);
    }

    const sectLine = createEl(
      doc,
      'div',
      'iw-sb-summary-meta',
      `门派共鸣：${sectsText}${extras.length > 0 ? ` ｜ ${extras.join(' · ')}` : ''}`,
    );
    this.summaryEl.appendChild(sectLine);

    this.renderCompareCard(doc, matrix);
    this.renderBuildMatrix(doc, matrix, result);

    this.logBodyEl.replaceChildren();
    result.steps.forEach((step, idx) => {
      const stepLabel = formatScoreStepLabel(step);
      const rawBadge = formatScoreStepBadge(step).badgeText;
      const deltaText =
        step.sourceId === 'final_multiply'
          ? `= ${result.finalScore.toLocaleString('en-US')}`
          : rawBadge === stepLabel
            ? '生效'
            : rawBadge;
      const tr = createEl(doc, 'tr');
      tr.append(
        createEl(doc, 'td', undefined, String(idx + 1)),
        createEl(doc, 'td', undefined, SOURCE_TYPE_LABELS[step.sourceType] ?? step.sourceType),
        createEl(doc, 'td', undefined, stepLabel),
        createEl(doc, 'td', undefined, deltaText),
        createEl(doc, 'td', undefined, `${Math.round(step.chipsAfter)} × ${Number(step.multAfter.toFixed(2))}`),
      );
      this.logBodyEl?.appendChild(tr);
    });
  }

  private renderCompareCard(doc: Document, matrix: SandboxBuildMatrix): void {
    if (!this.compareCardEl) return;
    const cmp = matrix.currentVsMash;
    this.compareCardEl.className = `iw-sb-compare-card is-${cmp.verdictTone}`;
    this.compareCardEl.dataset.compareTone = cmp.verdictTone;
    this.compareCardEl.dataset.compareRatio = String(cmp.ratioVsMash);
    this.compareCardEl.replaceChildren();

    const head = createEl(doc, 'div', 'iw-sb-compare-head');
    const main = createEl(doc, 'div', 'iw-sb-compare-main');
    const ratioStr = formatCompactRatio(cmp.ratioVsMash);
    const ratioText =
      cmp.verdictTone === 'weak'
        ? `${cmp.verdictLabel} ${ratioStr}×`
        : `当前 ÷ 乱按均 ${ratioStr} 倍 · ${cmp.verdictLabel}`;
    const ratioBadge = createEl(doc, 'span', 'iw-sb-compare-ratio', ratioText);
    const headline = createEl(
      doc,
      'div',
      'iw-sb-compare-headline',
      `当前 ${cmp.currentBurstDamage.toLocaleString('en-US')} 伤 vs 乱按 ${cmp.mashMinBurst.toLocaleString('en-US')}–${cmp.mashMaxBurst.toLocaleString('en-US')} 伤（均 ${cmp.mashBurstDamage.toLocaleString('en-US')}）`,
    );
    main.append(ratioBadge, headline);

    const toggleBtn = createEl(
      doc,
      'button',
      this.savedPreQuickCards !== null ? 'iw-sb-mash-toggle is-restore' : 'iw-sb-mash-toggle',
      this.savedPreQuickCards !== null ? '↺ 还原原牌' : '⇄ 试打乱按',
    );
    toggleBtn.type = 'button';
    if (this.savedPreQuickCards !== null) {
      toggleBtn.dataset.action = 'restore-cards';
      toggleBtn.addEventListener('click', () => this.restorePreQuickCards());
    } else {
      toggleBtn.dataset.action = 'toggle-mash';
      toggleBtn.addEventListener('click', () => this.applyQuickCompareHand(matrix.mashEntry));
    }

    head.append(main, toggleBtn);
    const unsealedNote =
      cmp.sealCount > 0
        ? ` · 去蜡封同口径 ${formatCompactRatio(cmp.unsealedRatioVsMash)} 倍（含 ${cmp.sealCount} 蜡封）`
        : '';
    const reason = createEl(
      doc,
      'div',
      'iw-sb-compare-reason',
      `${cmp.reasonText}${unsealedNote} · 乱按分 ${cmp.mashMinScore.toLocaleString('en-US')}–${cmp.mashMaxScore.toLocaleString('en-US')}（波动±${formatCompactStdDev(cmp.mashScoreStdDev)}）`,
    );
    this.compareCardEl.append(head, reason);
  }

  private renderBuildMatrix(
    doc: Document,
    matrix: SandboxBuildMatrix,
    currentResult: ScoringResult,
  ): void {
    if (!this.matrixEl) return;
    this.matrixEl.replaceChildren();

    const head = createEl(doc, 'div', 'iw-sb-matrix-head');
    const hintText = matrix.assumesEmptyHandAfterCast
      ? '假设清手(留0张) · 条=均伤 · 下行=单发分'
      : '条=实战均伤 · 下行=单发分与波动方差';
    head.append(
      createEl(doc, 'span', 'iw-sb-matrix-title', '6 牌型 · 5 手真实横评'),
      createEl(doc, 'span', 'iw-sb-matrix-hint', hintText),
    );

    const list = createEl(doc, 'div', 'iw-sb-matrix-list');
    const globalMax = matrix.maxBurstDamage;
    for (const entry of matrix.entries) {
      const isCurrent =
        this.quickCompareMode !== null
          ? this.quickCompareMode === entry.id
          : matchesMatrixEntry(currentResult, entry);
      const classes = [
        'iw-sb-matrix-row',
        entry.isBest ? 'is-best' : '',
        entry.id === 'mash' ? 'is-mash' : '',
        isCurrent ? 'is-current' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const rowBtn = createEl(doc, 'button', classes);
      rowBtn.type = 'button';
      rowBtn.dataset.matrixHand = entry.id;
      rowBtn.dataset.isBest = entry.isBest ? 'true' : 'false';
      rowBtn.dataset.scoreMin = String(entry.minScore);
      rowBtn.dataset.scoreMax = String(entry.maxScore);
      rowBtn.dataset.scoreVariance = String(Number(entry.scoreVariance.toFixed(2)));
      rowBtn.dataset.scoreStdDev = String(Number(entry.scoreStdDev.toFixed(2)));
      const burstExtras: string[] = [];
      if (entry.triggers > 1) burstExtras.push(`连放 ×${entry.triggers}`);
      if (entry.willDetonate) burstExtras.push('墨阵引爆');
      const burstNote = burstExtras.length > 0 ? `（含${burstExtras.join(' + ')}）` : '';
      rowBtn.title =
        `${entry.label}（${entry.sampleCount} 手真实采样）\n` +
        `实战均伤${burstNote}：均值 ${Math.round(entry.meanBurst).toLocaleString('en-US')} · 区间 ${entry.minBurst.toLocaleString('en-US')}–${entry.maxBurst.toLocaleString('en-US')} · 相对乱按均 ${formatCompactRatio(entry.ratioVsMash)}×\n` +
        `单发得分（${entry.sampleCount}手样本）：均值 ${Math.round(entry.meanScore).toLocaleString('en-US')} · 区间 ${entry.minScore.toLocaleString('en-US')}–${entry.maxScore.toLocaleString('en-US')} · 波动±${formatCompactStdDev(entry.scoreStdDev)} · 方差 ${Math.round(entry.scoreVariance).toLocaleString('en-US')}`;
      rowBtn.addEventListener('click', () => this.applyQuickCompareHand(entry));

      // 第一行：牌型 + 真实区间范围条（含均值刻度点）+ 均值实战伤与倍率
      const topLine = createEl(doc, 'span', 'iw-sb-matrix-top');
      const labelWrap = createEl(doc, 'span', 'iw-sb-matrix-label');
      labelWrap.appendChild(createEl(doc, 'span', 'iw-sb-matrix-name', entry.label));
      if (entry.isBest) {
        labelWrap.appendChild(createEl(doc, 'span', 'iw-sb-matrix-tag is-best', '★最优'));
      } else if (entry.id === 'mash') {
        labelWrap.appendChild(createEl(doc, 'span', 'iw-sb-matrix-tag is-mash', '基线'));
      }
      if (entry.hasFusion && entry.id !== 'fusion_two_pair') {
        labelWrap.appendChild(createEl(doc, 'span', 'iw-sb-matrix-tag is-fusion', '融'));
      }

      const barTrack = createEl(doc, 'span', 'iw-sb-matrix-bar-track');
      const leftPct =
        globalMax > 0 ? Math.max(0, Math.min(96, (entry.minBurst / globalMax) * 100)) : 0;
      const rightPct =
        globalMax > 0
          ? Math.max(leftPct + 4, Math.min(100, (entry.maxBurst / globalMax) * 100))
          : 4;
      const widthPct = Math.max(4, Math.min(100 - leftPct, rightPct - leftPct));
      const meanPct =
        globalMax > 0 ? Math.max(2, Math.min(98, (entry.meanBurst / globalMax) * 100)) : 2;

      const barStem = createEl(doc, 'span', 'iw-sb-matrix-bar-stem');
      barStem.style.width = `${Number(leftPct.toFixed(1))}%`;

      const barRange = createEl(doc, 'span', 'iw-sb-matrix-bar-range');
      barRange.style.left = `${Number(leftPct.toFixed(1))}%`;
      barRange.style.width = `${Number(widthPct.toFixed(1))}%`;

      const barMean = createEl(doc, 'span', 'iw-sb-matrix-bar-mean');
      barMean.style.left = `${Number(meanPct.toFixed(1))}%`;

      barTrack.append(barStem, barRange, barMean);

      const metrics = createEl(doc, 'span', 'iw-sb-matrix-metrics');
      metrics.appendChild(
        createEl(
          doc,
          'span',
          'iw-sb-matrix-dmg',
          `伤均 ${Math.round(entry.meanBurst).toLocaleString('en-US')}`,
        ),
      );
      const ratioEl = createEl(
        doc,
        'span',
        'iw-sb-matrix-ratio',
        `${formatCompactRatio(entry.ratioVsMash)}×`,
      );
      ratioEl.dataset.matrixRatio = String(entry.ratioVsMash);
      metrics.appendChild(ratioEl);

      topLine.append(labelWrap, barTrack, metrics);

      // 第二行：单发得分区间（注明连放/引阵关系，消除「伤均 > 单发分」困惑）+ 波动± / 方差
      const scorePrefixParts: string[] = [];
      if (entry.triggers > 1) {
        scorePrefixParts.push(`连放×${entry.triggers}`);
      }
      if (entry.willDetonate) {
        scorePrefixParts.push('引阵');
      }
      scorePrefixParts.push('单发分');
      const scorePrefix = scorePrefixParts.join('·');

      const statsLine = createEl(doc, 'span', 'iw-sb-matrix-stats');
      statsLine.append(
        createEl(
          doc,
          'span',
          'iw-sb-matrix-range-text',
          `${scorePrefix} ${entry.minScore.toLocaleString('en-US')}–${entry.maxScore.toLocaleString('en-US')}`,
        ),
        createEl(
          doc,
          'span',
          'iw-sb-matrix-var-text',
          `波动±${formatCompactStdDev(entry.scoreStdDev)} · 方差 ${formatCompactVariance(entry.scoreVariance)}`,
        ),
      );

      rowBtn.append(topLine, statsLine);
      list.appendChild(rowBtn);
    }

    this.matrixEl.append(head, list);
  }

  private replayAnimation(): void {
    if (!this.lastResult) return;
    if (this.callbacks.onReplayBreakdown) {
      this.callbacks.onReplayBreakdown(this.lastResult, this.wicks);
      return;
    }

    // 锚定在中栏 5 槽灯芯栏正下方，既能看清上方 5 槽灯芯逐一点亮，又绝不遮挡灯芯！
    const rect = this.wickMountEl?.getBoundingClientRect();
    const anchor =
      rect && rect.width > 0
        ? { x: rect.left + rect.width / 2, y: rect.bottom + 18 }
        : undefined;

    this.animUI.play(this.lastResult, {
      equippedWicks: this.wicks,
      anchor,
      placement: 'below',
      callbacks: {
        onStepTick: (frame) => {
          if (frame.wickSlotIndex !== null) {
            this.wickBar.pulseSlot(frame.wickSlotIndex, frame.badgeText);
          }
        },
      },
    });
  }

  destroy(): void {
    if (this.keydownHandler && this.backdropEl?.ownerDocument.defaultView) {
      this.backdropEl.ownerDocument.defaultView.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.wickBar.destroy();
    this.animUI.destroy();
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.leftColEl = null;
    this.wickMountEl = null;
    this.eqControlsEl = null;
    this.catalogTabsEl = null;
    this.catalogGridEl = null;
    this.summaryEl = null;
    this.compareCardEl = null;
    this.matrixEl = null;
    this.logBodyEl = null;
    this.presetBtnEls = [];
    this.formationNodesFieldEl = null;
    this.formationEnemiesFieldEl = null;
    this.formationNodesInputEl = null;
    this.formationEnemiesInputEl = null;
    this.overrideThunderCheckboxEl = null;
    this.thunderChainsInputEl = null;
    this.thunderChainsAutoEl = null;
    this.savedPreQuickCards = null;
    this.quickCompareMode = null;
    this.lastResult = null;
    this.lastCombatPreview = null;
    this.lastBuildMatrix = null;
    this.lastAutoThunderChains = 0;
    this.hasManualThunderChainsEdit = false;
    this.isOpenState = false;
  }
}
