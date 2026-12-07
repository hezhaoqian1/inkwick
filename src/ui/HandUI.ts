import { ELEMENT_META, HAND_BASE_STATS, WALKERS_BY_ID, WAX_SEALS, WICKS_BY_ID } from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import {
  DEFAULT_HAND_LIMIT,
  MAX_CAST_CARDS,
  type Card,
  type ElementType,
  type ManualLevelMap,
  type WalkerId,
  type WickState,
} from '../sim/contracts';
import type { WickDefinition } from '../sim/cards/types';
import {
  createEl,
  createIconSpan,
  injectInkwickStyles,
  renderElementSvg,
  renderSealSvg,
} from './styles';
import {
  buildSortedHandView,
  compareCardsForSortMode,
  computeBuildNearReadyCue,
  computeBuildReadyHandCue,
  computeHandPreview,
  computeStarterReadyHandCue,
  doesSpellUseAoeRadius,
  formatCombatCardTooltip,
  isNight1TutorialPairSatisfied,
  isNight1TutorialStraightSatisfied,
  shouldTuckHandIdle,
  type BuildNearReadyCue,
  type BuildReadyHandCue,
  type HandPreviewModel,
  type HandSortMode,
  type Night1TutorialGuidance,
  type SortedHandEntry,
} from './viewModels';

export interface HandUIState {
  readonly hand: readonly Card[];
  /** 生效手牌上限（已含灯芯 maxHandSizeDelta，如 CombatSim / PreviewStage；未传时按默认上限叠加灯芯被动） */
  readonly handLimit?: number;
  readonly drawPileCount: number;
  readonly discardPileCount: number;
  /** 0..1 自动摸牌进度 */
  readonly drawProgress: number;
  /** 剩余公共冷却（秒），0 表示可施放 */
  readonly castCooldownRemaining: number;
  /** 施放冷却总时长（默认 1.0 秒） */
  readonly castCooldownTotal?: number;
  readonly wicks?: readonly WickState[];
  readonly manualLevels?: Readonly<Partial<ManualLevelMap>>;
  readonly wickCatalog?: Readonly<Record<string, WickDefinition>>;
  /** 以下可选战斗上下文用于驱动零心算真实预估分数 */
  readonly walkerId?: WalkerId;
  readonly inkDrops?: number;
  readonly burnedThisNight?: number;
  readonly dashesRecently?: number;
  /** @deprecated 实战实时预览已统一按本次出牌确定性推导预期雷链，忽略滞后历史值以防预览与落点漂移 */
  readonly thunderChainsContext?: number;
  readonly frozenTargetCount?: number;
  /** 玩家已损失生命百分比（量纲 0..100，如损血一半传 50；与 ScoringContext.missingHpPct 一致） */
  readonly missingHpPct?: number;
  /** 全局牌型基础倍率附加值（如每日异象「赤月焚纸」+1，默认 0） */
  readonly allHandBaseMultBonus?: number;
  readonly nightNumber?: number;
  readonly isBossNight?: boolean;
  /** 阵图师当前场上存活墨阵桩数（0..3，供墨阵灯芯实时预览与缓存刷新） */
  readonly activeFormationNodes?: number;
  /** 阵图师当前墨阵域/包络内敌人数量 */
  readonly enemiesInsideFormation?: number;
  readonly deckCards?: readonly Card[];
  /** 是否允许键鼠交互（暂停/商店阶段可设为 false） */
  readonly interactive?: boolean;
  /** 可选第一夜牌型教学实时指引（未传或 null 时 100% 保持原战斗手牌栏与 60Hz 快路径） */
  readonly tutorialGuidance?: Night1TutorialGuidance | null;
}

export interface HandUICallbacks {
  /** 返回 `false` 时（如顿帧/弹窗/已排队施法拒绝）保留当前选牌不蒸发；返回 `true` 或 `void` 时按成功施放清空选牌 */
  readonly onCast?: (
    handIndices: readonly number[],
    preview: HandPreviewModel | null,
  ) => boolean | void;
  readonly onSelectionChange?: (handIndices: readonly number[], preview: HandPreviewModel | null) => void;
  readonly onPreviewChange?: (preview: HandPreviewModel | null) => void;
  readonly onSortChange?: (sortMode: HandSortMode) => void;
  /** 是否绑定全局窗口右键施放（默认 true，玩家在斗场走位时右键即可流畅出牌） */
  readonly bindGlobalContextMenu?: boolean;
}

/** 施放冷却就绪判定统一容差（与 ArenaScene <= 0.001 对齐，消除尾帧假就绪吞键） */
const CAST_COOLDOWN_READY_EPSILON = 0.001;

const ELEMENT_COMBAT_KEYWORDS: Readonly<Record<ElementType, string>> = {
  ember: '灼烧',
  frost: '冻结',
  thunder: '弹跳',
  shadow: '吸血',
};

function summarizeDeckElements(deckCards?: readonly Card[]): string {
  if (deckCards === undefined) return 'u';
  if (deckCards.length === 0) return '0';
  let e = 0;
  let f = 0;
  let t = 0;
  let s = 0;
  let accSum = 0;
  let accXor = 0;
  for (let i = 0; i < deckCards.length; i++) {
    const card = deckCards[i]!;
    const el = card.element;
    if (el === 'ember') e++;
    else if (el === 'frost') f++;
    else if (el === 'thunder') t++;
    else s++;
    let h = 2166136261;
    h = Math.imul(h ^ card.rank, 16777619);
    h = Math.imul(h ^ el.charCodeAt(0), 16777619);
    const id = card.id;
    for (let j = 0; j < id.length; j++) {
      h = Math.imul(h ^ id.charCodeAt(j), 16777619);
    }
    const u = h >>> 0;
    accSum = (accSum + u) >>> 0;
    accXor = (accXor ^ u) >>> 0;
  }
  return `${deckCards.length}:${e}/${f}/${t}/${s}:${accSum.toString(36)}:${accXor.toString(36)}`;
}

const WICK_TELEMETRY_INK_DROPS = 1 << 0;
const WICK_TELEMETRY_BURNED = 1 << 1;
const WICK_TELEMETRY_DASHES = 1 << 2;
const WICK_TELEMETRY_MISSING_HP = 1 << 3;
const WICK_TELEMETRY_FORMATION_NODES = 1 << 4;
const WICK_TELEMETRY_FORMATION_ENEMIES = 1 << 5;

function computeWickTelemetryMask(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): number {
  let mask = 0;
  for (let i = 0; i < wicks.length; i++) {
    const def = wickCatalog[wicks[i]!.id];
    const rules = def?.scoringRules;
    if (!rules) continue;
    for (let r = 0; r < rules.length; r++) {
      const rule = rules[r]!;
      const cond = rule.condition;
      if (cond) {
        if (cond.minInkDrops !== undefined) mask |= WICK_TELEMETRY_INK_DROPS;
        if (cond.minBurnedThisNight !== undefined) mask |= WICK_TELEMETRY_BURNED;
        if (cond.minDashesRecently !== undefined) mask |= WICK_TELEMETRY_DASHES;
        if (cond.minFormationNodes !== undefined) mask |= WICK_TELEMETRY_FORMATION_NODES;
      }
      const dyn = rule.dynamic;
      if (dyn) {
        if (dyn.kind === 'per_ink_drops') mask |= WICK_TELEMETRY_INK_DROPS;
        else if (dyn.kind === 'per_burned_this_night') mask |= WICK_TELEMETRY_BURNED;
        else if (dyn.kind === 'per_missing_hp_pct') mask |= WICK_TELEMETRY_MISSING_HP;
        else if (dyn.kind === 'per_enemies_inside_formation') {
          mask |= WICK_TELEMETRY_FORMATION_ENEMIES;
        }
      }
    }
  }
  return mask;
}

function formatCardHotkeyLabel(displayIndex: number): string {
  if (displayIndex >= 0 && displayIndex <= 8) return String(displayIndex + 1);
  if (displayIndex === 9) return '0';
  if (displayIndex === 10) return '-';
  if (displayIndex === 11) return '=';
  return '';
}

function resolveCardHotkeyIndex(key: string): number {
  if (key >= '1' && key <= '9') return Number(key) - 1;
  if (key === '0') return 9;
  if (key === '-') return 10;
  if (key === '=') return 11;
  return -1;
}

function summarizeManualLevels(levels?: Readonly<Partial<ManualLevelMap>>): string {
  if (!levels) return '';
  return `${levels.high_card ?? 1},${levels.pair ?? 1},${levels.two_pair ?? 1},${levels.three_of_a_kind ?? 1},${levels.flush ?? 1},${levels.straight ?? 1},${levels.full_house ?? 1},${levels.four_of_a_kind ?? 1},${levels.straight_flush ?? 1},${levels.five_of_a_kind ?? 1}`;
}

function formatHintRatio(ratio: number): string {
  if (ratio >= 100) return String(Math.round(ratio));
  if (ratio < 1.2) return String(Number(ratio.toFixed(2)));
  return String(Number(ratio.toFixed(1)));
}

/**
 * 底部中间手牌扇形栏与实时预估施放区（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 安全规范）：
 * - 最多展示 8 张宣纸符牌，扇形排开，选中弹性抬起，支持 1–8 选牌 / E 或全局右键施放 / Q 清空
 * - 手牌上方调用真实无副作用计分引擎，直接展示完整预估分数：如「对子 · 筹码 32 × 倍率 4 ≈ 128」
 * - 按 card.id 锚定选中态，自动摸牌或最旧牌燃尽时绝不丢选
 * - 满手时最旧牌（权威入牌序 0）顶部亮起燃尽倒计时条
 */
export class HandUI {
  private root: HTMLDivElement | null = null;
  private previewEl: HTMLDivElement | null = null;
  private cardsWrapEl: HTMLDivElement | null = null;
  private castBtnEl: HTMLButtonElement | null = null;
  private castBtnTitleEl: HTMLSpanElement | null = null;
  private castBtnSubEl: HTMLSpanElement | null = null;
  private castCdEl: HTMLDivElement | null = null;
  private drawFillEl: HTMLDivElement | null = null;
  private pileCountEl: HTMLSpanElement | null = null;
  private handCapEl: HTMLSpanElement | null = null;
  private sortButtons = new Map<HandSortMode, HTMLButtonElement>();
  private burnFillEl: HTMLDivElement | null = null;

  private sortMode: HandSortMode = 'draw_order';
  private selectedCardIds: string[] = [];
  private lastState: HandUIState | null = null;
  private lastEntries: readonly SortedHandEntry[] = [];
  private lastPreview: HandPreviewModel | null = null;
  private lastNotifiedPreview: HandPreviewModel | null = null;
  private lastBuildReady: BuildReadyHandCue | null = null;
  private lastBuildNearReady: BuildNearReadyCue | null = null;
  private lastPreviewKey = '';
  private lastPreviewRenderSig = '';
  private lastCardsKey = '';
  private lastWickCatalog: Readonly<Record<string, WickDefinition>> | null = null;
  private lastDeckCardsRef: readonly Card[] | undefined = undefined;
  private lastDeckCardsLen = -1;
  private lastDeckElementSummary = 'u';
  private lastTelemetryWickSig = '';
  private lastTelemetryWickCatalog: Readonly<Record<string, WickDefinition>> | null = null;
  private lastWickTelemetryMask = 0;
  private rectEpoch = 0;

  // 60Hz 热路径 DOM 脏值缓存（仅值变化时写入 DOM）
  private lastIdleTucked: boolean | null = null;
  private lastDrawTransform = '';
  private lastBurnTransform = '';
  private lastPileText = '';
  private lastHandCapText = '';
  private lastCanCast: boolean | null = null;
  private lastIsCooldown: boolean | null = null;
  private emptyCastHintActive = false;
  private emptyCastHintPulseAlt = false;
  private emptyCastHintTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCastCdTransform = '';
  private lastCastTitle = '';
  private lastCastSub = '';

  private readonly callbacks: HandUICallbacks;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private globalContextMenuHandler: ((e: MouseEvent) => void) | null = null;
  private resizeHandler: (() => void) | null = null;

  constructor(callbacks: HandUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);

    const doc = container.ownerDocument;
    const dock = createEl(doc, 'div', 'iw-hand-dock');

    // 1. 实时完整预估分数条（浅色宣纸墨线）
    const previewEl = createEl(doc, 'div', 'iw-paper-panel iw-preview-ribbon is-empty');
    dock.appendChild(previewEl);

    // 2. 主手牌扇形区 + 右侧控制区（严守 §7：去掉整块深色底板，通透融入宣纸斗场）
    const stage = createEl(doc, 'div', 'iw-hand-stage');
    stage.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.tryCast();
    });

    const cardsWrap = createEl(doc, 'div', 'iw-hand-cards');
    stage.appendChild(cardsWrap);

    const controls = createEl(doc, 'div', 'iw-hand-controls');

    const castBtn = createEl(doc, 'button', 'iw-cast-btn');
    castBtn.type = 'button';
    castBtn.disabled = true;

    const castTitle = createEl(doc, 'span', 'iw-cast-btn-title', '施放法术 [E]');
    const castSub = createEl(doc, 'span', 'iw-cast-btn-sub', '选 1–5 张 · 右键快施');
    const castCd = createEl(doc, 'div', 'iw-cast-cd-overlay');
    castCd.style.transform = 'scaleX(0)';

    castBtn.append(castTitle, castSub, castCd);
    castBtn.addEventListener('click', () => {
      castBtn.blur?.();
      this.tryCast();
    });
    controls.appendChild(castBtn);

    const drawWrap = createEl(doc, 'div', 'iw-draw-bar-wrap');
    const drawMeta = createEl(doc, 'div', 'iw-draw-meta');
    const pileCountEl = createEl(doc, 'span', undefined, '抽 0 / 弃 0');
    const handCapEl = createEl(doc, 'span', undefined, '手牌 0/8');
    drawMeta.append(pileCountEl, handCapEl);

    const drawTrack = createEl(doc, 'div', 'iw-draw-track');
    const drawFill = createEl(doc, 'div', 'iw-draw-fill');
    drawFill.style.transform = 'scaleX(0)';
    drawTrack.appendChild(drawFill);
    drawWrap.append(drawMeta, drawTrack);
    controls.appendChild(drawWrap);

    const sortRow = createEl(doc, 'div', 'iw-sort-row');
    const sortDefs: readonly [HandSortMode, string][] = [
      ['draw_order', '入牌序'],
      ['rank', '点数'],
      ['element', '元素'],
    ];
    for (const [mode, label] of sortDefs) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${mode === this.sortMode ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        btn.blur?.();
        this.setSortMode(mode);
      });
      this.sortButtons.set(mode, btn);
      sortRow.appendChild(btn);
    }
    controls.appendChild(sortRow);

    const clearBtn = createEl(doc, 'button', 'iw-btn-ghost', '清空选牌 [Q]');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      clearBtn.blur?.();
      this.clearSelection();
    });
    controls.appendChild(clearBtn);

    stage.appendChild(controls);
    dock.appendChild(stage);
    container.appendChild(dock);

    this.root = dock;
    this.previewEl = previewEl;
    this.cardsWrapEl = cardsWrap;
    this.castBtnEl = castBtn;
    this.castBtnTitleEl = castTitle;
    this.castBtnSubEl = castSub;
    this.castCdEl = castCd;
    this.drawFillEl = drawFill;
    this.pileCountEl = pileCountEl;
    this.handCapEl = handCapEl;

    const win = doc.defaultView;
    if (win) {
      this.keydownHandler = (e: KeyboardEvent) => this.handleKeyDown(e);
      win.addEventListener('keydown', this.keydownHandler);

      this.resizeHandler = () => {
        this.rectEpoch += 1;
      };
      win.addEventListener('resize', this.resizeHandler);

      if (this.callbacks.bindGlobalContextMenu !== false) {
        this.globalContextMenuHandler = (e: MouseEvent) => this.handleGlobalContextMenu(e);
        win.addEventListener('contextmenu', this.globalContextMenuHandler);
      }
    }
  }

  setSortMode(mode: HandSortMode): void {
    if (this.sortMode === mode) return;
    this.sortMode = mode;
    for (const [m, btn] of this.sortButtons.entries()) {
      btn.classList.toggle('is-active', m === mode);
    }
    this.callbacks.onSortChange?.(mode);
    if (this.lastState) {
      this.lastPreviewKey = '';
      this.lastCardsKey = '';
      this.update(this.lastState);
    }
  }

  getSortMode(): HandSortMode {
    return this.sortMode;
  }

  getSelectedHandIndices(): readonly number[] {
    if (!this.lastState || this.selectedCardIds.length === 0) return [];
    const hand = this.lastState.hand;
    const indexById = new Map<string, number>();
    hand.forEach((card, idx) => indexById.set(card.id, idx));

    const selected: { readonly card: Card; readonly handIndex: number }[] = [];
    const seenIdx = new Set<number>();
    for (const id of this.selectedCardIds) {
      const idx = indexById.get(id);
      if (idx !== undefined && !seenIdx.has(idx)) {
        seenIdx.add(idx);
        selected.push({ card: hand[idx]!, handIndex: idx });
      }
    }

    // BUG-4a：按当前手牌视觉从左到右顺序返回（绝不依赖玩家历史点击顺序），
    // 确保 scoringCards 结算顺序（如朱砂+4 先于 琉璃×1.5）与主元素平局判定和屏幕所见 1:1 对齐
    selected.sort((a, b) =>
      compareCardsForSortMode(a.card, a.handIndex, b.card, b.handIndex, this.sortMode),
    );
    return selected.map((entry) => entry.handIndex);
  }

  private notifyPreviewChange(): void {
    if (this.lastPreview !== this.lastNotifiedPreview) {
      this.lastNotifiedPreview = this.lastPreview;
      this.callbacks.onPreviewChange?.(this.lastPreview);
    }
  }

  clearSelection(): void {
    if (this.selectedCardIds.length === 0) return;
    this.selectedCardIds = [];
    this.lastPreview = null;
    this.callbacks.onSelectionChange?.([], null);
    if (this.root && this.lastState) {
      this.lastPreviewKey = '';
      this.lastCardsKey = '';
      this.update(this.lastState);
    } else {
      this.notifyPreviewChange();
    }
  }

  /** 斗场敌人或弹幕进入手牌区背后时切换半透明透视态（同步挂载 `.is-threat-occluded` 于 `.iw-hand-dock`） */
  setThreatOccluded(occluded: boolean): void {
    this.root?.classList.toggle('is-threat-occluded', occluded);
  }

  update(state: HandUIState): void {
    this.lastState = state;
    if (!this.root) return;

    const wicks = state.wicks ?? [];
    const wickCatalog = state.wickCatalog ?? WICKS_BY_ID;
    const handLimit =
      state.handLimit !== undefined && Number.isFinite(state.handLimit)
        ? Math.min(12, Math.max(1, Math.floor(state.handLimit)))
        : Math.min(
            12,
            Math.max(
              1,
              DEFAULT_HAND_LIMIT + collectPassiveRuleModifiers(wicks, wickCatalog).maxHandSizeDelta,
            ),
          );
    // 空选态 60Hz 快路径：零 Set / Map / deckCards 全遍历分配
    let selectionPruned = false;
    if (this.selectedCardIds.length > 0) {
      const liveIds = new Set<string>();
      for (let i = 0; i < state.hand.length; i++) {
        liveIds.add(state.hand[i]!.id);
      }
      const prevLen = this.selectedCardIds.length;
      this.selectedCardIds = this.selectedCardIds.filter((id) => liveIds.has(id));
      selectionPruned = this.selectedCardIds.length !== prevLen;
    }

    const selectedIndices = this.getSelectedHandIndices();
    let handSig = '';
    for (let i = 0; i < state.hand.length; i++) {
      const c = state.hand[i]!;
      handSig += `${i > 0 ? ',' : ''}${c.id}:${c.element}:${c.rank}:${c.seal}`;
    }
    const selectedSig = selectedIndices.length === 0 ? '' : selectedIndices.join(',');

    const tutorial = state.tutorialGuidance ?? null;
    const tutorialActive = Boolean(tutorial && !tutorial.completed);
    const tutorialSig = tutorial
      ? `${tutorial.completed ? 1 : 0}:${tutorial.targetHandType ?? 'done'}:${tutorial.pairDone ? 1 : 0}:${tutorial.straightDone ? 1 : 0}:${tutorial.recommendedAction ?? ''}:${tutorial.idleTitle}:${tutorial.idleHint}:${tutorial.recommendedCardIds.join(',')}`
      : '';

    // 拆分 previewKey（动态战斗上下文）与 cardsKey（手牌/选中/排序/牌角标），
    // 空选态在 wicks.length === 0 && !tutorialActive 时：手牌 >= 2 走轻量 empty_starter（仅在非满手且 >=4 张时纳入牌库摘要支持超集升级刷新），
    // 仅持有灯芯时才纳入 wickSig 与按灯芯真实依赖掩码过滤后的动态战斗上下文算 buildReady / nearReady
    let wickSig = '';
    if (selectedIndices.length > 0 || (!tutorialActive && wicks.length > 0)) {
      for (let i = 0; i < wicks.length; i++) {
        const w = wicks[i]!;
        wickSig += `${i > 0 ? ',' : ''}${w.id}:${w.sect}:${w.stacks}:${w.secondarySect ?? ''}`;
      }
    }

    const canOverflowDraw = state.drawPileCount > 0 || state.discardPileCount > 0;
    const burnoutCueMode: 'none' | 'plain' | 'ink_seal' =
      state.hand.length >= handLimit && state.hand.length > 0 && canOverflowDraw
        ? state.hand[0]!.seal === 'ink_seal'
          ? 'ink_seal'
          : 'plain'
        : 'none';

    let previewKey: string;
    if (selectedIndices.length > 0) {
      const telemetryMask = this.getWickTelemetryMask(wickSig, wicks, wickCatalog);
      const inkKey =
        (telemetryMask & WICK_TELEMETRY_INK_DROPS) !== 0 ? (state.inkDrops ?? 0) : '';
      const burnedKey =
        (telemetryMask & WICK_TELEMETRY_BURNED) !== 0 ? (state.burnedThisNight ?? 0) : '';
      const dashesKey =
        (telemetryMask & WICK_TELEMETRY_DASHES) !== 0 ? (state.dashesRecently ?? 0) : '';
      const missingHpKey =
        (telemetryMask & WICK_TELEMETRY_MISSING_HP) !== 0
          ? state.missingHpPct !== undefined && Number.isFinite(state.missingHpPct)
            ? Math.round(state.missingHpPct * 100)
            : 0
          : '';
      const formationNodesKey =
        state.walkerId === 'formation_master' ||
        (telemetryMask & WICK_TELEMETRY_FORMATION_NODES) !== 0
          ? (state.activeFormationNodes ?? 0)
          : '';
      const formationEnemiesKey =
        (telemetryMask & WICK_TELEMETRY_FORMATION_ENEMIES) !== 0
          ? (state.enemiesInsideFormation ?? 0)
          : '';
      previewKey = [
        this.sortMode,
        handLimit,
        handSig,
        selectedSig,
        wickSig,
        state.walkerId ?? '',
        inkKey,
        burnedKey,
        dashesKey,
        missingHpKey,
        state.allHandBaseMultBonus ?? 0,
        this.getDeckElementSummary(state.deckCards),
        state.nightNumber ?? 1,
        state.isBossNight === undefined ? 'auto' : state.isBossNight ? 1 : 0,
        formationNodesKey,
        formationEnemiesKey,
        summarizeManualLevels(state.manualLevels),
        tutorialSig,
      ].join('|');
    } else if (tutorialActive) {
      previewKey = `empty|${tutorialSig}`;
    } else if (wicks.length > 0) {
      const telemetryMask = this.getWickTelemetryMask(wickSig, wicks, wickCatalog);
      const inkKey =
        (telemetryMask & WICK_TELEMETRY_INK_DROPS) !== 0 ? (state.inkDrops ?? 0) : '';
      const burnedKey =
        (telemetryMask & WICK_TELEMETRY_BURNED) !== 0 ? (state.burnedThisNight ?? 0) : '';
      const dashesKey =
        (telemetryMask & WICK_TELEMETRY_DASHES) !== 0 ? (state.dashesRecently ?? 0) : '';
      const missingHpKey =
        (telemetryMask & WICK_TELEMETRY_MISSING_HP) !== 0
          ? state.missingHpPct !== undefined && Number.isFinite(state.missingHpPct)
            ? Math.round(state.missingHpPct * 100)
            : 0
          : '';
      const formationNodesKey =
        (telemetryMask & WICK_TELEMETRY_FORMATION_NODES) !== 0
          ? (state.activeFormationNodes ?? 0)
          : '';
      const formationEnemiesKey =
        (telemetryMask & WICK_TELEMETRY_FORMATION_ENEMIES) !== 0
          ? (state.enemiesInsideFormation ?? 0)
          : '';
      previewKey = [
        'empty_build',
        this.sortMode,
        burnoutCueMode,
        handLimit,
        handSig,
        wickSig,
        state.walkerId ?? '',
        inkKey,
        burnedKey,
        dashesKey,
        missingHpKey,
        state.allHandBaseMultBonus ?? 0,
        this.getDeckElementSummary(state.deckCards),
        state.nightNumber ?? 1,
        state.isBossNight === undefined ? 'auto' : state.isBossNight ? 1 : 0,
        formationNodesKey,
        formationEnemiesKey,
        summarizeManualLevels(state.manualLevels),
        tutorialSig,
      ].join('|');
    } else if (state.hand.length >= 2) {
      previewKey = [
        'empty_starter',
        this.sortMode,
        burnoutCueMode,
        handLimit,
        handSig,
        state.walkerId ?? '',
        state.allHandBaseMultBonus ?? 0,
        state.hand.length >= 4 && state.hand.length < handLimit
          ? this.getDeckElementSummary(state.deckCards)
          : '',
        state.nightNumber ?? 1,
        state.isBossNight === undefined ? 'auto' : state.isBossNight ? 1 : 0,
        summarizeManualLevels(state.manualLevels),
        tutorialSig,
      ].join('|');
    } else if (burnoutCueMode !== 'none') {
      previewKey = `empty_burnout|${burnoutCueMode}|${tutorialSig}`;
    } else {
      previewKey = tutorialSig ? `empty|${tutorialSig}` : 'empty';
    }

    if (previewKey !== this.lastPreviewKey || wickCatalog !== this.lastWickCatalog) {
      this.lastPreviewKey = previewKey;
      this.lastWickCatalog = wickCatalog;
      const previewCtx = {
        wicks,
        manualLevels: state.manualLevels,
        wickCatalog,
        walkerId: state.walkerId,
        inkDrops: state.inkDrops,
        burnedThisNight: state.burnedThisNight,
        dashesRecently: state.dashesRecently,
        frozenTargetCount: state.frozenTargetCount,
        missingHpPct: state.missingHpPct,
        allHandBaseMultBonus: state.allHandBaseMultBonus,
        nightNumber: state.nightNumber,
        isBossNight: state.isBossNight,
        activeFormationNodes: state.activeFormationNodes,
        enemiesInsideFormation: state.enemiesInsideFormation,
        deckCards: state.deckCards,
        effectiveMaxHandSize: handLimit,
        sortMode: this.sortMode,
      };
      if (selectedIndices.length === 0) {
        this.lastPreview = null;
        this.lastBuildReady = !tutorialActive
          ? wicks.length > 0
            ? computeBuildReadyHandCue(state.hand, wicks, wickCatalog, undefined, previewCtx)
            : state.hand.length >= 2
              ? computeStarterReadyHandCue(state.hand, previewCtx, wickCatalog)
              : null
          : null;
        this.lastBuildNearReady =
          !tutorialActive && wicks.length > 0 && this.lastBuildReady === null
            ? computeBuildNearReadyCue(
                state.hand,
                wicks,
                wickCatalog,
                undefined,
                state.deckCards,
                previewCtx,
              )
            : null;
      } else {
        this.lastBuildReady = null;
        this.lastBuildNearReady = null;
        this.lastPreview = computeHandPreview(state.hand, selectedIndices, previewCtx);
      }
      this.renderPreview(
        this.lastPreview,
        tutorial,
        this.lastBuildReady,
        this.lastBuildNearReady,
        burnoutCueMode,
      );
      this.notifyPreviewChange();
    }

    if (selectionPruned) {
      this.callbacks.onSelectionChange?.(selectedIndices, this.lastPreview);
    }

    const tutorialMatched = Boolean(
      tutorialActive &&
        tutorial &&
        this.lastPreview &&
        ((!tutorial.pairDone && isNight1TutorialPairSatisfied(this.lastPreview.handType)) ||
          (!tutorial.straightDone && isNight1TutorialStraightSatisfied(this.lastPreview.handType))),
    );
    const activeTutorialAction =
      tutorialActive &&
      tutorial &&
      !tutorialMatched &&
      tutorial.recommendedCardIds.length > 0
        ? tutorial.recommendedAction
        : null;
    const tutorialRecSig =
      activeTutorialAction !== null && tutorial
        ? `${activeTutorialAction}:${tutorial.recommendedCardIds.join(',')}`
        : '';
    const buildReadyCardIds =
      selectedIndices.length === 0 && !tutorialActive && this.lastBuildReady
        ? this.lastBuildReady.recommendedCardIds
        : selectedIndices.length > 0 &&
            !tutorialActive &&
            this.lastPreview?.betterHandHint?.recommendedCardIds
          ? this.lastPreview.betterHandHint.recommendedCardIds
          : undefined;
    const buildHoldCardIds =
      selectedIndices.length === 0 && !tutorialActive && !this.lastBuildReady && this.lastBuildNearReady
        ? this.lastBuildNearReady.holdCardIds
        : selectedIndices.length > 0 &&
            !tutorialActive &&
            !this.lastPreview?.betterHandHint &&
            this.lastPreview?.nearReadyHoldCardIds
          ? this.lastPreview.nearReadyHoldCardIds
          : undefined;
    const buildReadySig =
      buildReadyCardIds && buildReadyCardIds.length > 0 ? buildReadyCardIds.join(',') : '';
    const buildHoldSig =
      buildHoldCardIds && buildHoldCardIds.length > 0 ? buildHoldCardIds.join(',') : '';
    const cardsKey = [
      this.sortMode,
      handLimit,
      canOverflowDraw ? 1 : 0,
      handSig,
      selectedSig,
      this.lastPreview ? this.lastPreview.handType : '',
      this.lastPreview ? this.lastPreview.scoringCardIds.join(',') : '',
      this.lastPreview ? this.lastPreview.inkSealDiscardCardIds.join(',') : '',
      tutorialRecSig,
      buildReadySig,
      buildHoldSig,
    ].join('|');

    if (cardsKey !== this.lastCardsKey) {
      this.lastCardsKey = cardsKey;
      this.lastEntries = buildSortedHandView(
        state.hand,
        selectedIndices,
        this.sortMode,
        handLimit,
        this.lastPreview,
        canOverflowDraw,
      );
      this.renderCards(
        this.lastEntries,
        state.drawProgress,
        activeTutorialAction !== null && tutorial ? tutorial.recommendedCardIds : undefined,
        activeTutorialAction,
        buildReadyCardIds,
        buildHoldCardIds,
      );
    }

    // 60fps 轻量热更新（按脏值缓存按需写入 DOM，避免每帧无意义重绘/重排）
    const nextIdleTucked =
      !(tutorial && !tutorial.completed) &&
      shouldTuckHandIdle(selectedIndices.length, state.hand.length, handLimit);
    if (this.cardsWrapEl && nextIdleTucked !== this.lastIdleTucked) {
      this.lastIdleTucked = nextIdleTucked;
      this.cardsWrapEl.classList.toggle('is-idle-tucked', nextIdleTucked);
      this.cardsWrapEl.parentElement?.classList.toggle('is-idle-tucked', nextIdleTucked);
    }

    const drawRatio = Math.max(0, Math.min(1, state.drawProgress));
    const drawTransform = `scaleX(${drawRatio.toFixed(3)})`;
    if (this.drawFillEl && drawTransform !== this.lastDrawTransform) {
      this.lastDrawTransform = drawTransform;
      this.drawFillEl.style.transform = drawTransform;
    }
    if (this.burnFillEl && drawTransform !== this.lastBurnTransform) {
      this.lastBurnTransform = drawTransform;
      this.burnFillEl.style.transform = drawTransform;
    }

    const pileText = `抽 ${state.drawPileCount} / 弃 ${state.discardPileCount}`;
    if (this.pileCountEl && pileText !== this.lastPileText) {
      this.lastPileText = pileText;
      this.pileCountEl.textContent = pileText;
    }

    const handCapText = `手牌 ${state.hand.length}/${handLimit}`;
    if (this.handCapEl && handCapText !== this.lastHandCapText) {
      this.lastHandCapText = handCapText;
      this.handCapEl.textContent = handCapText;
    }

    const cdTotal = Math.max(
      0.1,
      state.castCooldownTotal !== undefined && Number.isFinite(state.castCooldownTotal)
        ? state.castCooldownTotal
        : 1.0,
    );
    const cdRem = Math.max(0, state.castCooldownRemaining);
    const cdRatio = Math.min(1, cdRem / cdTotal);
    const interactive = state.interactive !== false;
    const isCooldown = cdRem > CAST_COOLDOWN_READY_EPSILON;
    const canCast = interactive && selectedIndices.length > 0 && !isCooldown;

    if ((isCooldown || selectedIndices.length > 0 || !interactive) && this.emptyCastHintActive) {
      this.clearEmptyCastHint();
    }

    if (this.castBtnEl) {
      if (canCast !== this.lastCanCast) {
        this.lastCanCast = canCast;
        this.castBtnEl.disabled = !canCast;
      }
      if (isCooldown !== this.lastIsCooldown) {
        this.lastIsCooldown = isCooldown;
        this.castBtnEl.classList.toggle('is-cooldown', isCooldown);
      }
    }

    const cdTransform = `scaleX(${cdRatio.toFixed(3)})`;
    if (this.castCdEl && cdTransform !== this.lastCastCdTransform) {
      this.lastCastCdTransform = cdTransform;
      this.castCdEl.style.transform = cdTransform;
    }

    if (this.castBtnTitleEl && this.castBtnSubEl) {
      let nextTitle: string;
      let nextSub: string;
      if (isCooldown) {
        nextTitle = `调息中 ${cdRem.toFixed(1)}s`;
        nextSub = `${Number(cdTotal.toFixed(2))} 秒公共冷却`;
      } else if (this.lastPreview) {
        nextTitle = `施放 ${this.lastPreview.handName} [E]`;
        if (this.lastPreview.betterHandHint) {
          const hint = this.lastPreview.betterHandHint;
          const hasRealScoreRatio =
            hint.estimatedBestScore !== undefined &&
            hint.scoreRatioVsCurrent !== undefined &&
            hint.scoreRatioVsCurrent >= 1.5;
          const ratioStr =
            hasRealScoreRatio && hint.scoreRatioVsCurrent !== undefined
              ? hint.scoreRatioVsCurrent >= 100
                ? String(Math.round(hint.scoreRatioVsCurrent))
                : String(hint.scoreRatioVsCurrent)
              : '';
          if (this.lastPreview.isBuildMismatch) {
            nextSub = hasRealScoreRatio
              ? `未吃构筑·凑${hint.handName} ${ratioStr}×`
              : `未吃构筑·可凑「${hint.handName}」`;
          } else if (this.lastPreview.handPowerMult >= 1) {
            const optTarget =
              this.lastPreview.handType === hint.handType && hint.sealHighlightLabel
                ? hint.sealHighlightLabel
                : hint.isFusion && hint.fusionName
                  ? hint.fusionName
                  : hint.handName;
            const currentEffOut =
              this.lastPreview.estimatedScore * (1 + Math.max(0, this.lastPreview.extraCasts));
            const bestEffOut =
              hint.estimatedBestEffectiveScore ??
              (hint.estimatedBestScore !== undefined
                ? hint.estimatedBestScore * (1 + Math.max(0, hint.estimatedBestExtraCasts ?? 0))
                : undefined);
            const isSpellDmgDriven =
              bestEffOut !== undefined &&
              bestEffOut <= currentEffOut &&
              hint.spellDamageRatio !== undefined &&
              hint.spellDamageRatio >= 1.15;
            const optRatioStr =
              hint.scoreRatioVsCurrent !== undefined && hint.scoreRatioVsCurrent >= 1.15
                ? formatHintRatio(hint.scoreRatioVsCurrent)
                : '';
            nextSub = optRatioStr
              ? `可优化·${optTarget} ${optRatioStr}×`
              : isSpellDmgDriven && hint.spellDamageRatio !== undefined
                ? `可优化·${optTarget} 法伤${formatHintRatio(hint.spellDamageRatio)}×`
                : `可优化·改选${optTarget}`;
          } else if (hasRealScoreRatio) {
            nextSub = this.lastPreview.isHandPowerFloored
              ? `偏亏·凑${hint.handName} ${ratioStr}×`
              : `衰减·凑${hint.handName} ${ratioStr}×`;
          } else {
            nextSub = this.lastPreview.isHandPowerFloored
              ? `孤符保底 1× · 可凑「${hint.handName}」`
              : `乱按衰减！可凑「${hint.handName}」`;
          }
        } else if (this.lastPreview.buildSynergyLabels.length > 0) {
          const extra = this.lastPreview.extraCasts > 0 ? this.lastPreview.extraCasts : 0;
          const eff = this.lastPreview.estimatedScore * (1 + extra);
          nextSub =
            extra > 0
              ? `✦ 契合 ≈ ${eff} · 连放×${1 + extra}`
              : `✦ 契合构筑 ≈ ${this.lastPreview.estimatedScore}`;
        } else if (
          this.lastPreview.handType === 'high_card' &&
          selectedIndices.length === 1 &&
          state.hand.length >= 4
        ) {
          nextSub = '可多选杂牌顺手换牌';
        } else {
          const extra = this.lastPreview.extraCasts > 0 ? this.lastPreview.extraCasts : 0;
          const eff = this.lastPreview.estimatedScore * (1 + extra);
          nextSub =
            extra > 0
              ? `≈ ${eff} · 连放×${1 + extra}`
              : `≈ ${this.lastPreview.estimatedScore} · 右键快施`;
        }
      } else if (this.emptyCastHintActive) {
        if (state.hand.length === 0) {
          nextTitle = '等待摸牌中';
          nextSub = '手牌为空，稍候自动补牌';
        } else {
          nextTitle = '先选牌再按 [E]';
          nextSub = state.hand.length > 8 ? '先按数字键 / 点牌选牌' : '先按 1–8 / 点牌选牌';
        }
      } else {
        nextTitle = '施放法术 [E]';
        nextSub = '选 1–5 张 · 右键快施';
      }
      if (nextTitle !== this.lastCastTitle) {
        this.lastCastTitle = nextTitle;
        this.castBtnTitleEl.textContent = nextTitle;
      }
      if (nextSub !== this.lastCastSub) {
        this.lastCastSub = nextSub;
        this.castBtnSubEl.textContent = nextSub;
      }
    }
  }

  private getDeckElementSummary(deckCards?: readonly Card[]): string {
    if (deckCards === undefined) {
      this.lastDeckCardsRef = undefined;
      this.lastDeckCardsLen = -1;
      this.lastDeckElementSummary = 'u';
      return 'u';
    }
    const len = deckCards.length;
    if (deckCards === this.lastDeckCardsRef && len === this.lastDeckCardsLen) {
      return this.lastDeckElementSummary;
    }
    const summary = summarizeDeckElements(deckCards);
    this.lastDeckCardsRef = deckCards;
    this.lastDeckCardsLen = len;
    this.lastDeckElementSummary = summary;
    return summary;
  }

  private getWickTelemetryMask(
    wickSig: string,
    wicks: readonly WickState[],
    wickCatalog: Readonly<Record<string, WickDefinition>>,
  ): number {
    if (wicks.length === 0) {
      return 0;
    }
    if (
      wickSig === this.lastTelemetryWickSig &&
      wickCatalog === this.lastTelemetryWickCatalog
    ) {
      return this.lastWickTelemetryMask;
    }
    const mask = computeWickTelemetryMask(wicks, wickCatalog);
    this.lastTelemetryWickSig = wickSig;
    this.lastTelemetryWickCatalog = wickCatalog;
    this.lastWickTelemetryMask = mask;
    return mask;
  }

  private computePreviewRenderSignature(
    preview: HandPreviewModel | null,
    tutorial: Night1TutorialGuidance | null,
    buildReady: BuildReadyHandCue | null,
    buildNearReady: BuildNearReadyCue | null,
    burnoutCueMode: 'none' | 'plain' | 'ink_seal',
  ): string {
    const isTutorialActive = Boolean(tutorial && !tutorial.completed);
    if (!preview) {
      if (isTutorialActive && tutorial) {
        return [
          'tut',
          0,
          tutorial.idleTitle,
          tutorial.idleHint,
          tutorial.pairDone ? 1 : 0,
          tutorial.straightDone ? 1 : 0,
        ].join('\x1f');
      }
      if (buildReady) {
        const readyExtraCasts =
          buildReady.extraCasts !== undefined && buildReady.extraCasts > 0
            ? buildReady.extraCasts
            : 0;
        const readyDisplayScore =
          readyExtraCasts > 0
            ? (buildReady.estimatedEffectiveScore ??
              (buildReady.estimatedScore !== undefined
                ? buildReady.estimatedScore * (1 + readyExtraCasts)
                : undefined))
            : buildReady.estimatedScore;
        const hasWicks = (this.lastState?.wicks?.length ?? 0) > 0 ? 1 : 0;
        return [
          'ready',
          buildReady.buildBadge,
          buildReady.readyLabel ?? '',
          buildReady.handName,
          buildReady.fusionName ?? '',
          readyExtraCasts,
          readyDisplayScore ?? '',
          buildReady.companionRatioVsSingle ?? '',
          burnoutCueMode,
          buildReady.sealHighlightLabel ?? '',
          buildReady.supersetUpgradeHint ?? '',
          buildReady.supersetUpgradeTarget ?? '',
          buildReady.recommendedCardIds.join(','),
          hasWicks,
        ].join('\x1f');
      }
      if (buildNearReady) {
        return [
          'near',
          buildNearReady.buildBadge,
          buildNearReady.missingSummary,
          buildNearReady.cycleHint,
          buildNearReady.deckOutCount ?? '',
          buildNearReady.expectedTargetScore ?? '',
          buildNearReady.payoffRatioVsMash ?? '',
          buildNearReady.cycleCardIds.join(','),
        ].join('\x1f');
      }
      if (burnoutCueMode !== 'none') {
        return `burnout\x1f${burnoutCueMode}`;
      }
      if (tutorial) {
        return [
          'tut',
          1,
          tutorial.idleTitle,
          tutorial.idleHint,
          tutorial.pairDone ? 1 : 0,
          tutorial.straightDone ? 1 : 0,
        ].join('\x1f');
      }
      return 'empty';
    }

    const hint = preview.betterHandHint;
    const hintSig = hint
      ? [
          'hint',
          hint.handType,
          hint.handName,
          hint.isFusion ? 1 : 0,
          hint.fusionName ?? '',
          hint.estimatedBestScore ?? '',
          hint.estimatedBestExtraCasts ?? '',
          hint.estimatedBestEffectiveScore ?? '',
          hint.scoreRatioVsCurrent ?? '',
          hint.powerRatioVsCurrent,
          hint.sealHighlightLabel ?? '',
          hint.spellDamageRatio ?? '',
          hint.estimatedBestEffectiveSpellDamage ?? '',
          hint.recommendedSpellMultiplier ?? '',
          hint.recommendedCardIds?.join(',') ?? '',
          preview.isBuildMismatch ? 1 : 0,
          preview.buildTargetSummary ?? '',
          isTutorialActive ? 1 : 0,
        ].join('\x1e')
      : !isTutorialActive && preview.breaksNearReadyDraw
        ? [
            'break',
            preview.breaksNearReadyDraw,
            preview.nearReadyDeckOutCount ?? '',
            preview.nearReadyPayoffRatioVsMash ?? '',
            preview.nearReadyExpectedTargetScore ?? '',
            preview.nearReadyCycleCardIds?.join(',') ?? '',
          ].join('\x1e')
        : !isTutorialActive &&
            !preview.breaksNearReadyDraw &&
            preview.nearReadyHoldCardIds &&
            preview.nearReadyHoldCardIds.length > 0
          ? ['preserve', preview.nearReadyHoldCardIds.length, preview.nearReadyDeckOutCount ?? ''].join(
              '\x1e',
            )
          : '';

    const fp = preview.formationPreview;
    const fpSig = fp ? `${fp.willDetonate ? 1 : 0}:${fp.badgeText}:${fp.tooltipText}` : '';
    const spellMods = preview.scoringResult.spellModifiers;
    const hasThunderSpell =
      preview.primaryElement === 'thunder' ||
      preview.fusionType === 'ember_thunder' ||
      preview.fusionType === 'frost_thunder' ||
      preview.fusionType === 'thunder_shadow';
    const usesAoeRadius = doesSpellUseAoeRadius(preview.primaryElement, preview.fusionType);
    const aoeSig = usesAoeRadius
      ? spellMods.aoeRadiusMult < 0.999 || spellMods.aoeRadiusMult > 1.001
        ? String(Number(spellMods.aoeRadiusMult.toFixed(2)))
        : '1'
      : '';
    const walkerChainBonus = this.lastState?.walkerId
      ? (WALKERS_BY_ID[this.lastState.walkerId]?.thunderChainBonus ?? 0)
      : 0;
    const chainSig = hasThunderSpell ? String(spellMods.chainBonus + walkerChainBonus) : '';
    const tutMatchSig =
      isTutorialActive && tutorial
        ? `${tutorial.pairDone ? 1 : 0}:${tutorial.straightDone ? 1 : 0}`
        : '';

    return [
      'preview',
      preview.handType,
      preview.handName,
      preview.level,
      preview.tempLevelBonus ?? 0,
      preview.inheritedFrom ?? '',
      preview.ownLevel ?? '',
      preview.inheritedLevel ?? '',
      preview.estimatedChips,
      preview.estimatedMult,
      preview.estimatedScore,
      preview.isFusion ? 1 : 0,
      preview.primaryElement,
      preview.fusionType ?? '',
      preview.spellColor,
      preview.spellSecondaryColor,
      preview.spellShortEffect,
      preview.spellLabel,
      preview.spellCoefficient,
      preview.buildSynergyLabels.join('｜'),
      preview.triggeredWickSummary ?? '',
      preview.handPowerMult,
      preview.isHandPowerFloored ? 1 : 0,
      preview.isHandPowerPartialFloor ? 1 : 0,
      preview.extraCasts,
      hintSig,
      fpSig,
      aoeSig,
      chainSig,
      preview.inkSealDiscardCardIds.length,
      preview.hasGlazeRisk ? 1 : 0,
      preview.nonScoringCardIds.length,
      tutMatchSig,
    ].join('\x1f');
  }

  private renderTutorialCoachRibbon(doc: Document, tutorial: Night1TutorialGuidance): void {
    if (!this.previewEl) return;
    this.previewEl.classList.remove(
      'is-empty',
      'is-synergy-hit',
      'is-mash-warn',
      'is-build-miss',
      'is-build-ready',
      'is-build-near',
      'is-burnout-warn',
    );
    this.previewEl.classList.add('is-tutorial-coach');
    this.previewEl.classList.toggle('is-tutorial-done', tutorial.completed);
    this.previewEl.append(
      createEl(doc, 'span', 'iw-tutorial-title', tutorial.idleTitle),
      createEl(doc, 'span', 'iw-tutorial-hint', tutorial.idleHint),
      createEl(
        doc,
        'span',
        `iw-tutorial-step-pill${tutorial.pairDone ? ' is-done' : ''}`,
        `对子 ${tutorial.pairDone ? '✓' : '○'}`,
      ),
      createEl(
        doc,
        'span',
        `iw-tutorial-step-pill${tutorial.straightDone ? ' is-done' : ''}`,
        `顺子 ${tutorial.straightDone ? '✓' : '○'}`,
      ),
    );
  }

  private renderPreview(
    preview: HandPreviewModel | null,
    tutorial: Night1TutorialGuidance | null = null,
    buildReady: BuildReadyHandCue | null = null,
    buildNearReady: BuildNearReadyCue | null = null,
    burnoutCueMode: 'none' | 'plain' | 'ink_seal' = 'none',
  ): void {
    if (!this.previewEl) return;
    const nextRenderSig = this.computePreviewRenderSignature(
      preview,
      tutorial,
      buildReady,
      buildNearReady,
      burnoutCueMode,
    );
    if (nextRenderSig === this.lastPreviewRenderSig) {
      return;
    }
    this.lastPreviewRenderSig = nextRenderSig;

    const doc = this.previewEl.ownerDocument;
    this.previewEl.replaceChildren();

    if (!preview) {
      if (tutorial && !tutorial.completed) {
        this.renderTutorialCoachRibbon(doc, tutorial);
        return;
      }
      if (buildReady) {
        this.previewEl.classList.remove(
          'is-empty',
          'is-synergy-hit',
          'is-mash-warn',
          'is-build-miss',
          'is-build-near',
          'is-burnout-warn',
          'is-tutorial-coach',
          'is-tutorial-done',
        );
        this.previewEl.classList.add('is-build-ready');
        const readyHandLabel = buildReady.readyLabel
          ? buildReady.fusionName
            ? `${buildReady.readyLabel}·${buildReady.fusionName}`
            : buildReady.readyLabel
          : buildReady.fusionName
            ? `${buildReady.handName}·${buildReady.fusionName}`
            : buildReady.handName;
        const readyExtraCasts =
          buildReady.extraCasts !== undefined && buildReady.extraCasts > 0
            ? buildReady.extraCasts
            : 0;
        const readyDisplayScore =
          readyExtraCasts > 0
            ? (buildReady.estimatedEffectiveScore ??
              (buildReady.estimatedScore !== undefined
                ? buildReady.estimatedScore * (1 + readyExtraCasts)
                : undefined))
            : buildReady.estimatedScore;
        const companionRatioPart =
          buildReady.companionRatioVsSingle !== undefined &&
          buildReady.companionRatioVsSingle >= 1.2
            ? `${formatHintRatio(buildReady.companionRatioVsSingle)}×单甩`
            : '';
        const scorePart =
          readyDisplayScore !== undefined && readyDisplayScore > 0
            ? readyExtraCasts > 0
              ? ` ≈ ${readyDisplayScore.toLocaleString('en-US')}（连放×${1 + readyExtraCasts}${companionRatioPart ? `，${companionRatioPart}` : ''}）`
              : companionRatioPart
                ? ` ≈ ${readyDisplayScore.toLocaleString('en-US')}（${companionRatioPart}）`
                : ` ≈ ${readyDisplayScore.toLocaleString('en-US')}`
            : '';
        const burnoutSuffix =
          burnoutCueMode === 'ink_seal'
            ? ' · 满手墨爆'
            : burnoutCueMode === 'plain'
              ? ' · 满手将燃'
              : '';
        this.previewEl.append(
          createEl(doc, 'span', 'iw-build-ready-badge', buildReady.buildBadge),
          createEl(
            doc,
            'span',
            'iw-build-ready-hint',
            `手牌已齐【${readyHandLabel}】${scorePart} · 点选带「契」标符牌施放${burnoutSuffix}`,
          ),
        );
        if (buildReady.sealHighlightLabel) {
          const sealPill = createEl(
            doc,
            'span',
            'iw-preview-power-pill is-boost iw-build-ready-seal-pill',
            buildReady.sealHighlightLabel,
          );
          sealPill.title = '推荐成牌含主动计分蜡封，已按真实计分优先选入';
          this.previewEl.appendChild(sealPill);
        }
        if (buildReady.supersetUpgradeHint) {
          const upgradePill = createEl(
            doc,
            'span',
            'iw-superset-upgrade-pill',
            buildReady.supersetUpgradeHint,
          );
          upgradePill.title =
            buildReady.supersetUpgradeTarget === 'five_of_a_kind'
              ? '手牌未满，可再忍一手等摸第 5 张同点牌直升【五条】，也可立即选牌施放【四条】'
              : '手牌未满，可再忍一手等摸关键连号同色牌直升【同元素顺子】，也可立即选牌施放【同元素】';
          this.previewEl.appendChild(upgradePill);
        }
        if (buildReady.recommendedCardIds.length > 0) {
          const selectBtn = createEl(
            doc,
            'button',
            'iw-preview-swap-btn iw-build-ready-select-btn',
            `选中「${readyHandLabel}」`,
          );
          selectBtn.type = 'button';
          selectBtn.title =
            (this.lastState?.wicks?.length ?? 0) === 0
              ? '一键选中推荐成牌查看实算预览（仅选牌，不自动施放）'
              : '一键选中构筑主力牌查看实算预览（仅选牌，不自动施放）';
          const readyIds = buildReady.recommendedCardIds;
          selectBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            selectBtn.blur?.();
            this.selectCardIds(readyIds);
          });
          this.previewEl.appendChild(selectBtn);
        }
        return;
      }
      if (buildNearReady) {
        this.previewEl.classList.remove(
          'is-empty',
          'is-synergy-hit',
          'is-mash-warn',
          'is-build-miss',
          'is-build-ready',
          'is-burnout-warn',
          'is-tutorial-coach',
          'is-tutorial-done',
        );
        this.previewEl.classList.add('is-build-near');
        this.previewEl.append(
          createEl(doc, 'span', 'iw-build-ready-badge is-near', buildNearReady.buildBadge),
          createEl(
            doc,
            'span',
            'iw-build-near-hint',
            `${buildNearReady.missingSummary} · ${buildNearReady.cycleHint}`,
          ),
        );
        const hasNearPayoff =
          buildNearReady.payoffRatioVsMash !== undefined &&
          buildNearReady.payoffRatioVsMash >= 1.5 &&
          buildNearReady.expectedTargetScore !== undefined;
        const fmtNearScore = hasNearPayoff
          ? buildNearReady.expectedTargetScore!.toLocaleString('en-US')
          : '';
        const nearRatioStr = hasNearPayoff
          ? formatHintRatio(buildNearReady.payoffRatioVsMash!)
          : '';
        const nearPayoffText = hasNearPayoff
          ? `听成 ≈ ${fmtNearScore}（${nearRatioStr}×现打）`
          : '';
        const hasDeckOuts =
          buildNearReady.deckOutCount !== undefined && buildNearReady.deckOutCount > 0;
        if (hasDeckOuts || hasNearPayoff) {
          const outsText =
            hasDeckOuts && hasNearPayoff
              ? `库余 ${buildNearReady.deckOutCount} 张 · ${nearPayoffText}`
              : hasDeckOuts
                ? `库余 ${buildNearReady.deckOutCount} 张可听`
                : nearPayoffText;
          const outsPill = createEl(doc, 'span', 'iw-hand-outs-pill', outsText);
          outsPill.title =
            hasDeckOuts && hasNearPayoff
              ? `牌库余张（已扣除当前手牌）中可一步补齐该听牌的余张数；听成单发预估 ≈ ${fmtNearScore}（约 ${nearRatioStr}×现打）`
              : hasDeckOuts
                ? '牌库余张（已扣除当前手牌）中可一步补齐该听牌的余张数'
                : `听成单发预估 ≈ ${fmtNearScore}，相对立即出牌约 ${nearRatioStr}×`;
          this.previewEl.appendChild(outsPill);
        }
        if (buildNearReady.cycleCardIds.length > 0) {
          const cycleBtn = createEl(
            doc,
            'button',
            'iw-hand-cycle-btn',
            `保核过牌（${buildNearReady.cycleCardIds.length}杂）`,
          );
          cycleBtn.type = 'button';
          cycleBtn.dataset.action = 'select-cycle-cards';
          cycleBtn.title = '一键选中非核心安全杂牌过牌，保留全部「留」标核心牌（仅选牌，不自动施放）';
          const cycleIds = buildNearReady.cycleCardIds;
          cycleBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            cycleBtn.blur?.();
            this.selectCardIds(cycleIds);
          });
          this.previewEl.appendChild(cycleBtn);
        }
        return;
      }
      if (burnoutCueMode !== 'none') {
        this.previewEl.classList.remove(
          'is-empty',
          'is-synergy-hit',
          'is-mash-warn',
          'is-build-miss',
          'is-build-ready',
          'is-build-near',
          'is-tutorial-coach',
          'is-tutorial-done',
        );
        this.previewEl.classList.add('is-burnout-warn');
        const isInk = burnoutCueMode === 'ink_seal';
        this.previewEl.append(
          createEl(
            doc,
            'span',
            `iw-burnout-cue-badge${isInk ? ' is-ink-seal' : ''}`,
            isInk ? '满手墨爆' : '满手将燃尽',
          ),
          createEl(
            doc,
            'span',
            'iw-burnout-cue-hint',
            isInk
              ? '最旧牌带【墨封】，满手再摸牌将燃尽弃置并仅引爆墨爆（不补牌）· 亦可主动选牌施放'
              : '满手再摸牌将燃尽最旧牌入弃牌堆 · 选 1–5 张施放（可搭杂牌伴弃清手）',
          ),
        );
        return;
      }
      if (tutorial) {
        this.renderTutorialCoachRibbon(doc, tutorial);
        return;
      }
      this.previewEl.classList.add('is-empty');
      this.previewEl.classList.remove(
        'is-synergy-hit',
        'is-mash-warn',
        'is-build-miss',
        'is-build-ready',
        'is-build-near',
        'is-burnout-warn',
        'is-tutorial-coach',
        'is-tutorial-done',
      );
      return;
    }

    this.previewEl.classList.remove(
      'is-empty',
      'is-tutorial-coach',
      'is-tutorial-done',
      'is-build-ready',
      'is-build-near',
      'is-burnout-warn',
    );
    const isSynergyHit = preview.buildSynergyLabels.length > 0;
    const isMashWarn =
      preview.handType === 'high_card' &&
      preview.handPowerMult < 1 &&
      !preview.isHandPowerFloored &&
      !isSynergyHit;
    const isBuildMiss =
      preview.isBuildMismatch && preview.betterHandHint !== null && !isSynergyHit && !isMashWarn;
    this.previewEl.classList.toggle('is-synergy-hit', isSynergyHit);
    this.previewEl.classList.toggle('is-mash-warn', isMashWarn);
    this.previewEl.classList.toggle('is-build-miss', isBuildMiss);

    const nameSpan = createEl(doc, 'span', 'iw-preview-hand-name', preview.handName);
    const tempLevelBonus = preview.tempLevelBonus ?? 0;
    const baseLevel =
      tempLevelBonus > 0 ? Math.max(1, preview.level - tempLevelBonus) : preview.level;
    const inheritSuffix = preview.inheritedFrom ? '(承)' : '';
    const lvText =
      tempLevelBonus > 0
        ? `Lv.${baseLevel}+${tempLevelBonus}${inheritSuffix}`
        : `Lv.${preview.level}${inheritSuffix}`;
    const lvSpan = createEl(doc, 'span', 'iw-preview-lv', lvText);
    if (preview.inheritedFrom) {
      const parentName = HAND_BASE_STATS[preview.inheritedFrom].name;
      const baseInheritTitle = `自身 Lv.${preview.ownLevel ?? 1}，继承「${parentName}」Lv.${preview.inheritedLevel ?? baseLevel}`;
      lvSpan.title =
        tempLevelBonus > 0
          ? `${baseInheritTitle}（含 5 杂临时 +${tempLevelBonus} 级，生效 Lv.${preview.level}）`
          : baseInheritTitle;
    } else if (tempLevelBonus > 0) {
      lvSpan.title = `基础 Lv.${baseLevel}（含 5 杂临时 +${tempLevelBonus} 级，生效 Lv.${preview.level}）`;
    }
    nameSpan.appendChild(lvSpan);

    const mathWrap = createEl(doc, 'span', 'iw-preview-math');
    mathWrap.append(
      createEl(doc, 'span', undefined, '筹码'),
      createEl(doc, 'span', 'iw-chip-badge', String(preview.estimatedChips)),
      createEl(doc, 'span', undefined, '×'),
      createEl(doc, 'span', undefined, '倍率'),
      createEl(doc, 'span', 'iw-mult-badge', String(preview.estimatedMult)),
      createEl(doc, 'span', undefined, '≈'),
      createEl(doc, 'span', 'iw-approx-score', String(preview.estimatedScore)),
    );

    const spellBg = preview.isFusion
      ? `linear-gradient(90deg, ${preview.spellColor}, ${preview.spellSecondaryColor})`
      : preview.spellColor;
    const isThunderSpell = !preview.isFusion && preview.primaryElement === 'thunder';
    const spellBadge = createEl(
      doc,
      'span',
      `iw-spell-badge${isThunderSpell ? ' is-thunder-tone' : ''}`,
    );
    spellBadge.style.setProperty('--spell-bg', spellBg);
    spellBadge.title = preview.spellShortEffect;
    if (preview.isFusion) {
      spellBadge.appendChild(createEl(doc, 'span', undefined, '✦'));
    } else {
      spellBadge.appendChild(createIconSpan(doc, renderElementSvg(preview.primaryElement, 14)));
    }
    spellBadge.appendChild(createEl(doc, 'span', undefined, preview.spellLabel));
    const spellEffectTagText = preview.isFusion
      ? `×${Number(preview.spellCoefficient.toFixed(2))}伤`
      : ELEMENT_COMBAT_KEYWORDS[preview.primaryElement];
    spellBadge.appendChild(createEl(doc, 'span', 'iw-spell-effect-tag', spellEffectTagText));

    this.previewEl.append(nameSpan, mathWrap, spellBadge);

    if (preview.buildSynergyLabels.length > 0) {
      const synergyPill = createEl(
        doc,
        'span',
        'iw-preview-synergy-pill',
        `✦ 契合 · ${preview.buildSynergyLabels[0]}`,
      );
      synergyPill.title = preview.buildSynergyLabels.join(' ｜ ');
      this.previewEl.appendChild(synergyPill);
    } else if (preview.triggeredWickSummary) {
      this.previewEl.appendChild(
        createEl(doc, 'span', 'iw-preview-wick-pill', `✦ 灯芯 · ${preview.triggeredWickSummary}`),
      );
    }

    if (preview.handPowerMult < 1) {
      const multStr = Number(preview.handPowerMult.toFixed(3));
      const powerText = preview.isHandPowerFloored
        ? '孤符保底 1×'
        : preview.isHandPowerPartialFloor
          ? `孤符力微 ×${multStr}（保底 1×）`
          : `孤符力微 ×${multStr}`;
      this.previewEl.appendChild(createEl(doc, 'span', 'iw-preview-power-pill is-nerf', powerText));
    } else if (preview.handPowerMult > 1) {
      this.previewEl.appendChild(
        createEl(
          doc,
          'span',
          'iw-preview-power-pill is-boost',
          `威能 ×${Number(preview.handPowerMult.toFixed(3))}`,
        ),
      );
    }

    if (preview.betterHandHint) {
      const hint = preview.betterHandHint;
      const hintTarget =
        hint.isFusion && hint.fusionName ? `${hint.handName}·${hint.fusionName}` : hint.handName;
      const hintExtraCasts =
        hint.estimatedBestExtraCasts !== undefined && hint.estimatedBestExtraCasts > 0
          ? hint.estimatedBestExtraCasts
          : 0;
      const hintDisplayScore =
        hintExtraCasts > 0
          ? (hint.estimatedBestEffectiveScore ??
            (hint.estimatedBestScore !== undefined
              ? hint.estimatedBestScore * (1 + hintExtraCasts)
              : undefined))
          : hint.estimatedBestScore;
      const hasRealScoreDiff =
        hintDisplayScore !== undefined &&
        hint.scoreRatioVsCurrent !== undefined &&
        hint.scoreRatioVsCurrent >= 1.5;
      const scoreSummary =
        hintDisplayScore !== undefined && hint.scoreRatioVsCurrent !== undefined
          ? hintExtraCasts > 0
            ? `≈${hintDisplayScore}（连放×${1 + hintExtraCasts}，${hint.scoreRatioVsCurrent}×分）`
            : `≈${hintDisplayScore}（${hint.scoreRatioVsCurrent}×分）`
          : '';
      const isValidHandOptimization = !preview.isBuildMismatch && preview.handPowerMult >= 1;
      const isSameHandSealUpgrade =
        isValidHandOptimization &&
        preview.handType === hint.handType &&
        Boolean(hint.sealHighlightLabel);
      const optTargetLabel = isSameHandSealUpgrade
        ? `${hintTarget}（${hint.sealHighlightLabel}）`
        : hintTarget;
      const currentEffectiveScore =
        preview.estimatedScore * (1 + Math.max(0, preview.extraCasts));
      const bestEffectiveScore =
        hint.estimatedBestEffectiveScore ??
        (hint.estimatedBestScore !== undefined
          ? hint.estimatedBestScore * (1 + hintExtraCasts)
          : undefined);
      const isSpellDamageDriven =
        isValidHandOptimization &&
        bestEffectiveScore !== undefined &&
        bestEffectiveScore <= currentEffectiveScore &&
        hint.spellDamageRatio !== undefined &&
        hint.spellDamageRatio >= 1.15;
      let hintText: string;
      if (preview.isBuildMismatch && preview.buildTargetSummary) {
        hintText = hasRealScoreDiff
          ? `未吃【${preview.buildTargetSummary}】构筑 · 可凑「${hintTarget}」${scoreSummary}`
          : hintExtraCasts > 0 && hintDisplayScore !== undefined
            ? `未吃【${preview.buildTargetSummary}】构筑 · 可凑「${hintTarget}」≈${hintDisplayScore}（连放×${1 + hintExtraCasts}）`
            : `未吃【${preview.buildTargetSummary}】构筑 · 可凑「${hintTarget}」`;
      } else if (isValidHandOptimization) {
        const hasOptScoreRatio =
          hintDisplayScore !== undefined &&
          hint.scoreRatioVsCurrent !== undefined &&
          hint.scoreRatioVsCurrent >= 1.15;
        if (hasOptScoreRatio) {
          hintText = `更优「${optTargetLabel}」${scoreSummary}`;
        } else if (isSpellDamageDriven && hint.spellDamageRatio !== undefined) {
          const dmgRatioStr = formatHintRatio(hint.spellDamageRatio);
          const bestEffDmg = hint.estimatedBestEffectiveSpellDamage;
          hintText =
            bestEffDmg !== undefined
              ? hintExtraCasts > 0
                ? `更优「${optTargetLabel}」法伤≈${bestEffDmg}（连放×${1 + hintExtraCasts}，${dmgRatioStr}×伤）`
                : `更优「${optTargetLabel}」法伤≈${bestEffDmg}（${dmgRatioStr}×伤）`
              : `更优「${optTargetLabel}」法伤 ×${dmgRatioStr}`;
        } else {
          hintText =
            hintDisplayScore !== undefined
              ? `更优「${optTargetLabel}」≈${hintDisplayScore}`
              : `更优「${optTargetLabel}」`;
        }
      } else if (hasRealScoreDiff) {
        hintText = `可凑「${hintTarget}」${scoreSummary}`;
      } else if (preview.isHandPowerFloored && hint.powerRatioVsCurrent < 1.2) {
        hintText = `可凑「${hintTarget}」`;
      } else {
        hintText = `可凑「${hintTarget}」威能 ${hint.powerRatioVsCurrent}×`;
      }
      const isTutorialActive = Boolean(tutorial && !tutorial.completed);
      const hintPillEl = createEl(doc, 'span', 'iw-preview-hint-pill', hintText);
      if (isSpellDamageDriven && hint.recommendedSpellMultiplier !== undefined) {
        hintPillEl.title = `推荐组合法术系数 ×${Number(hint.recommendedSpellMultiplier.toFixed(2))}，虽牌面分较低但实算法伤更高`;
      }
      this.previewEl.appendChild(hintPillEl);
      if (!isTutorialActive && hint.recommendedCardIds && hint.recommendedCardIds.length > 0) {
        const swapBtnLabel = isSameHandSealUpgrade
          ? `改选「${hint.sealHighlightLabel}」`
          : `改选「${hintTarget}」`;
        const swapBtn = createEl(doc, 'button', 'iw-preview-swap-btn', swapBtnLabel);
        swapBtn.type = 'button';
        swapBtn.title = preview.isBuildMismatch
          ? '一键改选此构筑大牌对比分数与灯芯触发（仅换选，不自动施放）'
          : isValidHandOptimization
            ? isSpellDamageDriven
              ? '一键改选实算法伤更高组合对比法伤与元素/融合系数（仅换选，不自动施放）'
              : '一键改选实算更高分组合对比分数与蜡封触发（仅换选，不自动施放）'
            : '一键改选此更强牌型对比分数与灯芯触发（仅换选，不自动施放）';
        const targetIds = hint.recommendedCardIds;
        swapBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          swapBtn.blur?.();
          this.selectCardIds(targetIds);
        });
        this.previewEl.appendChild(swapBtn);
      }
    } else if (!(tutorial && !tutorial.completed) && preview.breaksNearReadyDraw) {
      const hasBreakOuts =
        preview.nearReadyDeckOutCount !== undefined && preview.nearReadyDeckOutCount > 0;
      const hasBreakPayoff =
        preview.nearReadyPayoffRatioVsMash !== undefined &&
        preview.nearReadyPayoffRatioVsMash >= 1.5 &&
        preview.nearReadyExpectedTargetScore !== undefined;
      const fmtBreakScore = hasBreakPayoff
        ? preview.nearReadyExpectedTargetScore!.toLocaleString('en-US')
        : '';
      const breakRatioStr = hasBreakPayoff
        ? formatHintRatio(preview.nearReadyPayoffRatioVsMash!)
        : '';
      const breakPayoffPart = hasBreakPayoff
        ? `听成 ≈ ${fmtBreakScore}（${breakRatioStr}×现打）`
        : '';
      const breakSuffix =
        hasBreakOuts && hasBreakPayoff
          ? ` · 库余 ${preview.nearReadyDeckOutCount} 张 · ${breakPayoffPart}`
          : hasBreakOuts
            ? `（库余 ${preview.nearReadyDeckOutCount} 张）`
            : hasBreakPayoff
              ? ` · ${breakPayoffPart}`
              : '';
      const breakPill = createEl(
        doc,
        'span',
        'iw-preview-break-pill',
        `⚠ 拆散「${preview.breaksNearReadyDraw}」听牌${breakSuffix}`,
      );
      breakPill.title = hasBreakPayoff
        ? `当前选牌包含构筑听牌核心牌，打出将拆散大牌；听成预估 ≈ ${fmtBreakScore}（约 ${breakRatioStr}×现打），建议改选非核心杂牌过牌`
        : '当前选牌包含构筑听牌核心牌，打出将拆散大牌；建议改选非核心杂牌过牌';
      this.previewEl.appendChild(breakPill);
      if (preview.nearReadyCycleCardIds && preview.nearReadyCycleCardIds.length > 0) {
        const cycleBtn = createEl(doc, 'button', 'iw-hand-cycle-btn', '改选过牌杂牌');
        cycleBtn.type = 'button';
        cycleBtn.dataset.action = 'select-cycle-cards';
        cycleBtn.title = '一键改选安全非核心杂牌过牌，保住「留」标核心听牌（仅换选，不自动施放）';
        const cycleIds = preview.nearReadyCycleCardIds;
        cycleBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          cycleBtn.blur?.();
          this.selectCardIds(cycleIds);
        });
        this.previewEl.appendChild(cycleBtn);
      }
    } else if (
      !(tutorial && !tutorial.completed) &&
      !preview.breaksNearReadyDraw &&
      preview.nearReadyHoldCardIds &&
      preview.nearReadyHoldCardIds.length > 0
    ) {
      const preservePill = createEl(
        doc,
        'span',
        'iw-hand-preserve-pill',
        `✓ 保核过牌 · 留${preview.nearReadyHoldCardIds.length}核等摸`,
      );
      preservePill.title =
        preview.nearReadyDeckOutCount !== undefined && preview.nearReadyDeckOutCount > 0
          ? `本次出牌未拆任何听牌核心，牌库余 ${preview.nearReadyDeckOutCount} 张可一步成型`
          : '本次出牌未拆任何听牌核心，可安心甩杂牌过牌等摸';
      this.previewEl.appendChild(preservePill);
    }

    if (preview.extraCasts > 0) {
      this.previewEl.appendChild(
        createEl(doc, 'span', 'iw-preview-extra-pill', `连放 ×${preview.extraCasts + 1}`),
      );
    }

    if (preview.formationPreview !== null) {
      const fp = preview.formationPreview;
      const formationPill = createEl(
        doc,
        'span',
        `iw-preview-formation-pill ${fp.willDetonate ? 'is-detonate' : 'is-preserve'}`,
        fp.badgeText,
      );
      formationPill.dataset.formationMode = fp.willDetonate ? 'detonate' : 'preserve';
      formationPill.title = fp.tooltipText;
      this.previewEl.appendChild(formationPill);
    }

    const spellMods = preview.scoringResult.spellModifiers;
    const hasThunderSpell =
      preview.primaryElement === 'thunder' ||
      preview.fusionType === 'ember_thunder' ||
      preview.fusionType === 'frost_thunder' ||
      preview.fusionType === 'thunder_shadow';
    // 纯单元素雷链与「暗雷」(thunder_shadow) 在斗场均走固定弹跳链弹，不消费 aoeRadiusMult
    const usesAoeRadius = doesSpellUseAoeRadius(preview.primaryElement, preview.fusionType);
    if (usesAoeRadius && spellMods.aoeRadiusMult < 0.999) {
      this.previewEl.appendChild(
        createEl(
          doc,
          'span',
          'iw-preview-power-pill is-nerf',
          `范围 ×${Number(spellMods.aoeRadiusMult.toFixed(2))}`,
        ),
      );
    } else if (usesAoeRadius && spellMods.aoeRadiusMult > 1.001) {
      this.previewEl.appendChild(
        createEl(
          doc,
          'span',
          'iw-preview-power-pill is-boost',
          `范围 ×${Number(spellMods.aoeRadiusMult.toFixed(2))}`,
        ),
      );
    }
    // BUG-1 UI：仅在展示徽章处叠加行者额外雷链跳数（如雷公徒 +2），绝不篡改 scoringResult.spellModifiers.chainBonus
    const walkerChainBonus = this.lastState?.walkerId
      ? (WALKERS_BY_ID[this.lastState.walkerId]?.thunderChainBonus ?? 0)
      : 0;
    const displayChainBonus = spellMods.chainBonus + walkerChainBonus;
    if (hasThunderSpell && displayChainBonus > 0) {
      this.previewEl.appendChild(
        createEl(doc, 'span', 'iw-preview-power-pill is-boost', `雷+${displayChainBonus}跳`),
      );
    } else if (hasThunderSpell && displayChainBonus < 0) {
      this.previewEl.appendChild(
        createEl(doc, 'span', 'iw-preview-power-pill is-nerf', `雷${displayChainBonus}跳`),
      );
    }

    if (preview.inkSealDiscardCardIds.length > 0) {
      this.previewEl.appendChild(
        createEl(
          doc,
          'span',
          'iw-ink-trigger-badge',
          `墨封伴随引爆 ×${preview.inkSealDiscardCardIds.length}`,
        ),
      );
    }

    if (preview.hasGlazeRisk) {
      this.previewEl.appendChild(createEl(doc, 'span', 'iw-preview-risk-pill', '琉璃 1/5 碎裂'));
    }

    if (preview.nonScoringCardIds.length > 0 && preview.inkSealDiscardCardIds.length === 0) {
      this.previewEl.appendChild(
        createEl(
          doc,
          'span',
          'iw-preview-cycle-pill',
          `顺手换 ${preview.nonScoringCardIds.length} 牌`,
        ),
      );
    }

    if (tutorial && !tutorial.completed) {
      const matchedPair = !tutorial.pairDone && isNight1TutorialPairSatisfied(preview.handType);
      const matchedStraight =
        !tutorial.straightDone && isNight1TutorialStraightSatisfied(preview.handType);
      if (matchedPair) {
        const hasExtraDiscard = preview.nonScoringCardIds.length > 0;
        const pairMatchText =
          preview.handType === 'pair'
            ? hasExtraDiscard
              ? '✦ 达成教学「对子」· 点击施放（可取消多余弃牌）'
              : '✦ 达成教学「对子」· 点击施放！'
            : hasExtraDiscard
              ? `✦ 达成教学同点成牌「${preview.handName}」· 点击施放（可取消多余弃牌）`
              : `✦ 达成教学同点成牌「${preview.handName}」· 点击施放！`;
        this.previewEl.appendChild(createEl(doc, 'span', 'iw-tutorial-match-pill', pairMatchText));
      } else if (matchedStraight) {
        this.previewEl.appendChild(
          createEl(doc, 'span', 'iw-tutorial-match-pill', '✦ 达成教学「顺子」· 点击施放！'),
        );
      } else {
        this.previewEl.appendChild(
          createEl(
            doc,
            'span',
            'iw-tutorial-step-pill',
            `初夜教学 · 对子${tutorial.pairDone ? '✓' : '○'} 顺子${tutorial.straightDone ? '✓' : '○'}`,
          ),
        );
      }
    }
  }

  private renderCards(
    entries: readonly SortedHandEntry[],
    drawProgress: number,
    tutorialRecommendedIds?: readonly string[],
    tutorialAction: 'cast' | 'hold' | null = null,
    buildReadyCardIds?: readonly string[],
    buildHoldCardIds?: readonly string[],
  ): void {
    if (!this.cardsWrapEl) return;
    const doc = this.cardsWrapEl.ownerDocument;
    this.cardsWrapEl.replaceChildren();
    this.burnFillEl = null;
    this.lastBurnTransform = '';

    const recSet =
      tutorialAction !== null && tutorialRecommendedIds && tutorialRecommendedIds.length > 0
        ? new Set(tutorialRecommendedIds)
        : null;
    const buildReadySet =
      !recSet && buildReadyCardIds && buildReadyCardIds.length > 0
        ? new Set(buildReadyCardIds)
        : null;
    const buildHoldSet =
      !recSet && !buildReadySet && buildHoldCardIds && buildHoldCardIds.length > 0
        ? new Set(buildHoldCardIds)
        : null;
    const total = entries.length;
    const mid = (total - 1) / 2;

    for (const entry of entries) {
      const { card } = entry;
      const elMeta = ELEMENT_META[card.element];
      const norm = total > 1 ? (entry.displayIndex - mid) / Math.max(1, mid) : 0;
      const maxAngle = Math.min(5.2, total * 0.9);
      const fanRot = (norm * maxAngle).toFixed(2);
      const fanDropPx = (norm * norm * (total >= 5 ? 10 : 4)).toFixed(1);
      const hasTutorialMark = Boolean(recSet && recSet.has(card.id) && !entry.isSelected);
      const isTutorialCast = hasTutorialMark && tutorialAction === 'cast';
      const isTutorialHold = hasTutorialMark && tutorialAction === 'hold';
      const isBuildReadyCard = Boolean(
        !hasTutorialMark && buildReadySet && buildReadySet.has(card.id) && !entry.isSelected,
      );
      const isBuildHoldCard = Boolean(
        !hasTutorialMark && !isBuildReadyCard && buildHoldSet && buildHoldSet.has(card.id) && !entry.isSelected,
      );

      const cardEl = createEl(doc, 'div', 'iw-card');
      cardEl.style.setProperty('--card-accent', elMeta.primaryColor);
      cardEl.style.setProperty('--fan-rot', `${fanRot}deg`);
      cardEl.style.setProperty('--fan-y', `${fanDropPx}px`);
      cardEl.dataset.cardId = card.id;
      cardEl.title = formatCombatCardTooltip(entry, this.lastPreview?.handType);

      if (entry.isSelected) cardEl.classList.add('is-selected');
      if (isTutorialCast) cardEl.classList.add('is-tutorial-rec');
      if (isTutorialHold) cardEl.classList.add('is-tutorial-hold');
      if (isBuildReadyCard) cardEl.classList.add('is-build-rec');
      if (isBuildHoldCard) cardEl.classList.add('is-build-hold');
      if (entry.scoreRole !== 'none') cardEl.classList.add(`is-role-${entry.scoreRole}`);
      if (entry.isOldestBurnCandidate) cardEl.classList.add('is-burning-soon');

      // 顶部 3.5px 细元素色带（纯色填充，零描边/外发光）
      const ribbon = createEl(doc, 'div', 'iw-card-ribbon');

      const topRow = createEl(doc, 'div', 'iw-card-top');
      topRow.appendChild(createEl(doc, 'span', 'iw-card-rank', String(card.rank)));
      let deferredPip: HTMLSpanElement | null = null;
      if (isTutorialCast) {
        deferredPip = createEl(doc, 'span', 'iw-card-tutorial-pip', '荐');
      } else if (isTutorialHold) {
        deferredPip = createEl(doc, 'span', 'iw-card-tutorial-pip is-hold', '留');
      } else if (isBuildReadyCard) {
        const buildPip = createEl(doc, 'span', 'iw-card-build-pip', '契');
        buildPip.title =
          this.selectedCardIds.length > 0
            ? '可凑更强牌型，点选或按「改选」对比'
            : (this.lastState?.wicks?.length ?? 0) === 0
              ? '推荐成牌已齐，点选即可施放'
              : '当前构筑主力大牌已齐，点选即可施放';
        deferredPip = buildPip;
      } else if (isBuildHoldCard) {
        const holdPip = createEl(doc, 'span', 'iw-card-build-pip is-hold', '留');
        holdPip.title = '构筑听牌核心牌：建议留住凑大牌，甩其他杂牌换牌';
        deferredPip = holdPip;
      }

      if (card.seal !== 'none') {
        const sealMeta = WAX_SEALS[card.seal];
        const sealStamp = createEl(doc, 'span', `iw-card-seal is-seal-${card.seal}`);
        sealStamp.title = `${sealMeta.name}：${sealMeta.shortEffect}`;
        sealStamp.append(
          createIconSpan(doc, renderSealSvg(card.seal, 11)),
          createEl(doc, 'span', undefined, sealMeta.name.slice(0, 1)),
        );
        topRow.appendChild(sealStamp);
      } else if (deferredPip) {
        topRow.appendChild(deferredPip);
        deferredPip = null;
      }

      const center = createEl(doc, 'div', 'iw-card-center');
      center.append(
        createIconSpan(doc, renderElementSvg(card.element, 34)),
        createEl(doc, 'span', 'iw-card-el-name', `${elMeta.name}`),
      );

      const bottomRow = createEl(doc, 'div', 'iw-card-bottom');
      bottomRow.appendChild(
        createEl(doc, 'span', 'iw-card-hotkey', formatCardHotkeyLabel(entry.displayIndex)),
      );
      if (entry.scoreRole === 'scoring') {
        const cls = `iw-card-role-tag is-scoring${card.element === 'thunder' ? ' is-thunder-tone' : ''}`;
        const roleLabel = this.lastPreview?.handType === 'high_card' ? '计分' : '成牌';
        bottomRow.appendChild(createEl(doc, 'span', cls, roleLabel));
      } else if (entry.scoreRole === 'discard_ink_seal') {
        bottomRow.appendChild(createEl(doc, 'span', 'iw-card-role-tag is-ink-burst', '墨爆'));
      } else if (entry.scoreRole === 'discard_plain') {
        bottomRow.appendChild(createEl(doc, 'span', 'iw-card-role-tag', '弃置'));
      } else if (deferredPip) {
        // 带蜡封牌的「荐 / 留 / 契」标落在右下角（未选中时无 scoreRole 徽章），绝不被蜡封印章吞掉
        bottomRow.appendChild(deferredPip);
      }

      cardEl.append(ribbon, topRow, center, bottomRow);

      if (entry.isOldestBurnCandidate) {
        const isInkSeal = card.seal === 'ink_seal';
        const gauge = createEl(doc, 'div', 'iw-burn-gauge');
        const label = createEl(
          doc,
          'div',
          `iw-burn-label${isInkSeal ? ' is-ink-seal' : ''}`,
          isInkSeal ? '燃尽墨爆' : '即将燃尽',
        );
        const track = createEl(doc, 'div', 'iw-burn-track');
        const fill = createEl(doc, 'div', `iw-burn-fill${isInkSeal ? ' is-ink-seal' : ''}`);
        const initialBurnTransform = `scaleX(${Math.max(0, Math.min(1, drawProgress)).toFixed(3)})`;
        fill.style.transform = initialBurnTransform;
        track.appendChild(fill);
        gauge.append(label, track);
        cardEl.appendChild(gauge);
        this.burnFillEl = fill;
        this.lastBurnTransform = initialBurnTransform;
      }

      let cachedCardRect: DOMRect | null = null;
      let cachedEpoch = this.rectEpoch;
      cardEl.addEventListener('pointerenter', () => {
        if (!(cardEl.offsetWidth > 0 && cardEl.offsetHeight > 0)) {
          cachedCardRect = cardEl.getBoundingClientRect();
          cachedEpoch = this.rectEpoch;
        }
      });
      cardEl.addEventListener('pointermove', (ev) => {
        let nx: number;
        let ny: number;
        if (
          cardEl.offsetWidth > 0 &&
          cardEl.offsetHeight > 0 &&
          Number.isFinite(ev.offsetX) &&
          Number.isFinite(ev.offsetY)
        ) {
          nx = ev.offsetX / cardEl.offsetWidth - 0.5;
          ny = ev.offsetY / cardEl.offsetHeight - 0.5;
        } else {
          if (!cachedCardRect || cachedEpoch !== this.rectEpoch) {
            cachedCardRect = cardEl.getBoundingClientRect();
            cachedEpoch = this.rectEpoch;
          }
          if (cachedCardRect.width <= 0 || cachedCardRect.height <= 0) return;
          nx = (ev.clientX - cachedCardRect.left) / cachedCardRect.width - 0.5;
          ny = (ev.clientY - cachedCardRect.top) / cachedCardRect.height - 0.5;
        }
        const clampedX = Math.max(-0.5, Math.min(0.5, nx));
        const clampedY = Math.max(-0.5, Math.min(0.5, ny));
        cardEl.style.setProperty('--tilt-y', `${(clampedX * 14).toFixed(1)}deg`);
        cardEl.style.setProperty('--tilt-x', `${(-clampedY * 12).toFixed(1)}deg`);
      });
      cardEl.addEventListener('transitionend', (ev) => {
        if (!ev.propertyName || ev.propertyName === 'transform') {
          cachedCardRect = null;
        }
      });
      cardEl.addEventListener('pointerleave', () => {
        cachedCardRect = null;
        cardEl.style.setProperty('--tilt-x', '0deg');
        cardEl.style.setProperty('--tilt-y', '0deg');
      });
      cardEl.addEventListener('click', () => this.toggleCardById(card.id));

      this.cardsWrapEl.appendChild(cardEl);
    }
  }

  private toggleCardById(cardId: string): void {
    if (!this.lastState || this.lastState.interactive === false) return;
    const pos = this.selectedCardIds.indexOf(cardId);
    if (pos >= 0) {
      this.selectedCardIds.splice(pos, 1);
    } else {
      if (this.selectedCardIds.length >= MAX_CAST_CARDS) {
        return;
      }
      this.selectedCardIds.push(cardId);
    }

    this.lastPreviewKey = '';
    this.lastCardsKey = '';
    this.update(this.lastState);
    this.callbacks.onSelectionChange?.(this.getSelectedHandIndices(), this.lastPreview);
  }

  private selectCardIds(cardIds: readonly string[]): void {
    if (!this.lastState || this.lastState.interactive === false) return;
    const validIds = new Set(this.lastState.hand.map((c) => c.id));
    const nextIds: string[] = [];
    const seen = new Set<string>();
    for (const id of cardIds) {
      if (!validIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      nextIds.push(id);
      if (nextIds.length >= MAX_CAST_CARDS) break;
    }
    if (nextIds.length === 0) return;

    this.selectedCardIds = nextIds;
    this.lastPreviewKey = '';
    this.lastCardsKey = '';
    this.update(this.lastState);
    this.callbacks.onSelectionChange?.(this.getSelectedHandIndices(), this.lastPreview);
  }

  private clearEmptyCastHint(): void {
    if (this.emptyCastHintTimer !== null) {
      clearTimeout(this.emptyCastHintTimer);
      this.emptyCastHintTimer = null;
    }
    this.emptyCastHintActive = false;
    this.castBtnEl?.classList.remove('is-need-select', 'is-need-select-alt');
  }

  private flashEmptyCastHint(): void {
    if (!this.lastState || !this.castBtnEl) return;
    if (this.emptyCastHintTimer !== null) {
      clearTimeout(this.emptyCastHintTimer);
      this.emptyCastHintTimer = null;
    }
    this.emptyCastHintActive = true;
    this.emptyCastHintPulseAlt = !this.emptyCastHintPulseAlt;
    // 交替切换两个等价关键帧类名，零强制同步回流即可重放轻抖提示
    this.castBtnEl.classList.toggle('is-need-select', this.emptyCastHintPulseAlt);
    this.castBtnEl.classList.toggle('is-need-select-alt', !this.emptyCastHintPulseAlt);

    const nextTitle = this.lastState.hand.length === 0 ? '等待摸牌中' : '先选牌再按 [E]';
    const nextSub =
      this.lastState.hand.length === 0
        ? '手牌为空，稍候自动补牌'
        : this.lastState.hand.length > 8
          ? '先按数字键 / 点牌选牌'
          : '先按 1–8 / 点牌选牌';
    if (this.castBtnTitleEl && nextTitle !== this.lastCastTitle) {
      this.lastCastTitle = nextTitle;
      this.castBtnTitleEl.textContent = nextTitle;
    }
    if (this.castBtnSubEl && nextSub !== this.lastCastSub) {
      this.lastCastSub = nextSub;
      this.castBtnSubEl.textContent = nextSub;
    }

    this.emptyCastHintTimer = setTimeout(() => {
      this.emptyCastHintTimer = null;
      if (!this.root) return;
      this.clearEmptyCastHint();
      if (this.lastState) {
        this.update(this.lastState);
      }
    }, 1400);
  }

  private tryCast(): void {
    if (!this.lastState || this.lastState.interactive === false) return;
    if (this.lastState.castCooldownRemaining > CAST_COOLDOWN_READY_EPSILON) return;
    const indices = this.getSelectedHandIndices();
    if (indices.length === 0) {
      this.flashEmptyCastHint();
      return;
    }

    const prevSelectedIds = [...this.selectedCardIds];
    const preview = this.lastPreview;
    // 先于 onCast 清空选牌，避免回调内同步 update()（含返手牌）把已施放牌误留为选中态
    this.selectedCardIds = [];
    this.lastPreview = null;
    this.lastBuildReady = null;
    this.lastBuildNearReady = null;
    this.lastPreviewKey = '';
    this.lastCardsKey = '';

    const accepted = this.callbacks.onCast?.(indices, preview);
    if (accepted === false) {
      this.selectedCardIds = prevSelectedIds;
      this.lastPreviewKey = '';
      this.lastCardsKey = '';
      if (this.root && this.lastState) {
        this.update(this.lastState);
      }
      return;
    }

    if (this.root && this.lastState) {
      this.update(this.lastState);
    } else {
      this.notifyPreviewChange();
    }
    this.callbacks.onSelectionChange?.(this.getSelectedHandIndices(), this.lastPreview);
  }

  private handleGlobalContextMenu(e: MouseEvent): void {
    if (!this.lastState || this.lastState.interactive === false) return;
    if (this.selectedCardIds.length === 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.closest('.iw-hand-stage, .iw-build-drawer, .iw-paper-panel'))
    ) {
      return;
    }
    e.preventDefault();
    this.tryCast();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.lastState || this.lastState.interactive === false) return;
    if (e.repeat) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    ) {
      return;
    }

    const displayIdx = resolveCardHotkeyIndex(e.key);
    if (displayIdx >= 0) {
      const entry = this.lastEntries[displayIdx];
      if (entry) {
        e.preventDefault();
        this.toggleCardById(entry.card.id);
      }
      return;
    }

    if (e.key === 'e' || e.key === 'E') {
      e.preventDefault();
      this.tryCast();
      return;
    }

    if (e.key === 'q' || e.key === 'Q') {
      e.preventDefault();
      this.clearSelection();
    }
  }

  destroy(): void {
    this.clearEmptyCastHint();
    this.emptyCastHintPulseAlt = false;
    const win = this.root?.ownerDocument.defaultView;
    if (win) {
      if (this.keydownHandler) {
        win.removeEventListener('keydown', this.keydownHandler);
      }
      if (this.globalContextMenuHandler) {
        win.removeEventListener('contextmenu', this.globalContextMenuHandler);
      }
      if (this.resizeHandler) {
        win.removeEventListener('resize', this.resizeHandler);
      }
    }
    this.keydownHandler = null;
    this.globalContextMenuHandler = null;
    this.resizeHandler = null;
    this.root?.remove();
    this.root = null;
    this.previewEl = null;
    this.cardsWrapEl = null;
    this.castBtnEl = null;
    this.castBtnTitleEl = null;
    this.castBtnSubEl = null;
    this.castCdEl = null;
    this.drawFillEl = null;
    this.pileCountEl = null;
    this.handCapEl = null;
    this.burnFillEl = null;
    this.sortButtons.clear();
    this.selectedCardIds = [];
    this.lastState = null;
    this.lastEntries = [];
    this.lastPreview = null;
    this.lastNotifiedPreview = null;
    this.lastBuildReady = null;
    this.lastBuildNearReady = null;
    this.lastPreviewKey = '';
    this.lastPreviewRenderSig = '';
    this.lastCardsKey = '';
    this.lastWickCatalog = null;
    this.lastDeckCardsRef = undefined;
    this.lastDeckCardsLen = -1;
    this.lastDeckElementSummary = 'u';
    this.lastTelemetryWickSig = '';
    this.lastTelemetryWickCatalog = null;
    this.lastWickTelemetryMask = 0;
    this.rectEpoch = 0;
    this.lastIdleTucked = null;
    this.lastDrawTransform = '';
    this.lastBurnTransform = '';
    this.lastPileText = '';
    this.lastHandCapText = '';
    this.lastCanCast = null;
    this.lastIsCooldown = null;
    this.lastCastCdTransform = '';
    this.lastCastTitle = '';
    this.lastCastSub = '';
  }
}
