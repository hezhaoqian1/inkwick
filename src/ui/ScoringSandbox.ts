import {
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
} from '../data';
import { createInitialDeck } from '../sim/cards/deck';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import { scoreHand } from '../sim/cards/scoring';
import type { ScoringResult, WickDefinition } from '../sim/cards/types';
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
 * - 单次触发实战法术伤害 = `finalScore * 0.55 * spellCoefficient`（100% 伤害倍率基线）；
 * - 阵图师引阵回响每手施法仅触发一次（不随连放 `extraCasts` 复乘），散牌不引阵以保桩；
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

  const rawBaseDamage = Math.max(
    0,
    result.finalScore * SANDBOX_SPELL_SCORE_DAMAGE_SCALE * spellCoefficient,
  );
  const triggers = 1 + Math.max(0, Math.floor(result.extraCasts));
  const singleTriggerDamage = Math.round(rawBaseDamage);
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

interface SandboxPreset {
  readonly label: string;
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

const SANDBOX_PRESETS: readonly SandboxPreset[] = [
  {
    label: '对子爆发',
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
    label: '蒸汽爆 · 并蒂',
    cards: [
      { id: 'sb_1', element: 'ember', rank: 9, seal: 'cinnabar' },
      { id: 'sb_2', element: 'ember', rank: 9, seal: 'none' },
      { id: 'sb_3', element: 'frost', rank: 6, seal: 'glaze' },
      { id: 'sb_4', element: 'frost', rank: 6, seal: 'none' },
    ],
    wicks: [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
    ],
    inkDrops: 80,
    night: 7,
  },
  {
    label: '断弦清手 ×3.0',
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
    label: '雷链顺子',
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
      { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ],
    thunderChains: 5,
    night: 12,
  },
  {
    label: '阵图师 · 三才引阵',
    walkerId: 'formation_master',
    cards: [
      { id: 'sb_1', element: 'frost', rank: 2, seal: 'none' },
      { id: 'sb_2', element: 'frost', rank: 4, seal: 'gold_wax' },
      { id: 'sb_3', element: 'frost', rank: 6, seal: 'cinnabar' },
      { id: 'sb_4', element: 'frost', rank: 8, seal: 'none' },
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

function createSandboxRng(): Rng {
  let s = 0x12345678;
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
  private logBodyEl: HTMLTableSectionElement | null = null;
  private formationNodesFieldEl: HTMLLabelElement | null = null;
  private formationEnemiesFieldEl: HTMLLabelElement | null = null;
  private formationNodesInputEl: HTMLInputElement | null = null;
  private formationEnemiesInputEl: HTMLInputElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  private wickBar = new WickBarUI({
    onReorder: (from, to) => this.reorderWicks(from, to),
  });
  private animUI = new ScoreAnimationUI();

  private isOpenState = false;
  private cards: Card[] = [];
  private wicks: WickState[] = [];
  private walkerId: WalkerId = 'lantern_bearer';
  private handLevel = 1;
  private heldFrostCount = 1;
  private inkDrops = 120;
  private thunderChains = 3;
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

  private readonly callbacks: ScoringSandboxCallbacks;

  constructor(callbacks: ScoringSandboxCallbacks = {}) {
    this.callbacks = callbacks;
    this.loadPreset(SANDBOX_PRESETS[0]!);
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

    rightCol.append(summary, playBtn, tableTitle, table);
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

  private loadPreset(preset: SandboxPreset): void {
    this.cards = preset.cards.map((c) => ({ ...c }));
    this.wicks = preset.wicks.map((w) => ({ ...w }));
    this.walkerId = preset.walkerId ?? 'lantern_bearer';
    this.handLevel = preset.handLevel ?? 1;
    this.heldFrostCount = preset.heldFrostCount ?? 1;
    this.inkDrops = preset.inkDrops ?? 100;
    this.thunderChains = preset.thunderChains ?? 3;
    this.burnedThisNight = preset.burnedThisNight ?? 0;
    this.dashesRecently = preset.dashesRecently ?? 0;
    this.missingHpPct = preset.missingHpPct ?? 0;
    this.activeFormationNodes = preset.activeFormationNodes ?? 0;
    this.enemiesInsideFormation = preset.enemiesInsideFormation ?? 0;
    this.nightNumber = preset.night ?? 5;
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
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private removeWick(index: number): void {
    this.wicks = this.wicks.filter((_, idx) => idx !== index);
    this.renderMidCol();
    this.recomputeAndRenderRightCol();
  }

  private adjustWickStacks(index: number, delta: number): void {
    this.wicks = this.wicks.map((w, idx) =>
      idx === index ? { ...w, stacks: Math.max(0, w.stacks + delta) } : w,
    );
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

    const presetTitle = createEl(doc, 'h3', 'iw-sb-h3', '快捷牌局场景预设');
    const presetRow = createEl(doc, 'div', 'iw-sb-row');
    SANDBOX_PRESETS.forEach((preset, presetIdx) => {
      const btn = createEl(doc, 'button', 'iw-btn-ghost', preset.label);
      btn.type = 'button';
      btn.dataset.presetIndex = String(presetIdx);
      btn.addEventListener('click', () => {
        this.loadPreset(preset);
        this.renderAll();
      });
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
        this.cards[idx] = { ...this.cards[idx]!, seal: sealSelect.value as WaxSealType };
        this.recomputeAndRenderRightCol();
      });

      const delBtn = createEl(doc, 'button', 'iw-btn-ghost', '×');
      delBtn.type = 'button';
      delBtn.disabled = this.cards.length <= 1;
      delBtn.addEventListener('click', () => {
        if (this.cards.length <= 1) return;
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
        // 仅更新右侧计分流水，不重建左侧表单，彻底防止丢焦点
        this.recomputeAndRenderRightCol();
      };
      input.addEventListener('input', applyVal);
      input.addEventListener('change', () => {
        const parsed = Math.max(min, Math.min(max, Math.floor(Number(input.value) || min)));
        input.value = String(parsed);
        onChange(parsed);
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
      makeNumberField('雷连锁次数（雷鸣）', 'thunderChains', this.thunderChains, 0, 12, (v) => {
        this.thunderChains = v;
      }).row,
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

    const evalOptions = collectHandEvalOptions(this.wicks, WICKS_BY_ID);
    const evaluation = evaluateHand(this.cards, evalOptions);

    const manualLevels: Partial<ManualLevelMap> = {
      [evaluation.handType]: this.handLevel,
    };

    const heldCards: Card[] = Array.from({ length: this.heldFrostCount }, (_, i) => ({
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
      this.nightNumber === PAPER_JUDGE_NIGHT ||
      this.nightNumber === THOUSAND_LANTERNS_NIGHT ||
      this.nightNumber === INK_SEA_LORD_NIGHT;
    const effectiveFormationNodes =
      this.walkerId === 'formation_master' ? this.activeFormationNodes : 0;
    const effectiveFormationEnemies =
      this.walkerId === 'formation_master' ? this.enemiesInsideFormation : 0;

    const result = scoreHand(evaluation, {
      handLevels: manualLevels,
      handStatsTable: HAND_BASE_STATS,
      wicks: this.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards,
      handSizeBeforeCast: this.cards.length + heldCards.length,
      deckCards: DEFAULT_SANDBOX_DECK,
      totalDeckSize: DEFAULT_SANDBOX_DECK.length,
      walkerId: this.walkerId,
      inkDrops: this.inkDrops,
      burnedThisNight: this.burnedThisNight,
      dashesRecently: this.dashesRecently,
      thunderChainsContext: this.thunderChains,
      overrideThunderChains: true,
      missingHpPct: this.missingHpPct,
      activeFormationNodes: effectiveFormationNodes,
      enemiesInsideFormation: effectiveFormationEnemies,
      nightNumber: this.nightNumber,
      isBossNight,
      spellCoefficient,
      rng: createSandboxRng(),
    });
    this.lastResult = result;

    const preview = computeSandboxCombatPreview(result, {
      walkerId: this.walkerId,
      nightNumber: this.nightNumber,
      activeFormationNodes: effectiveFormationNodes,
      enemiesInsideFormation: effectiveFormationEnemies,
      spellCoefficient,
    });
    this.lastCombatPreview = preview;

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
    this.logBodyEl = null;
    this.formationNodesFieldEl = null;
    this.formationEnemiesFieldEl = null;
    this.formationNodesInputEl = null;
    this.formationEnemiesInputEl = null;
    this.isOpenState = false;
  }
}
