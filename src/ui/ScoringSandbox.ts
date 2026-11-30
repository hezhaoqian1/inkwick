import {
  DUAL_SECT_SHOP_CONFIG,
  ELEMENT_META,
  FUSION_META,
  HAND_BASE_STATS,
  M1_WICKS,
  SECTS,
  WALKERS,
  WAX_SEALS,
  WICKS,
  WICKS_BY_ID,
} from '../data';
import { createInitialDeck } from '../sim/cards/deck';
import { collectHandEvalOptions, evaluateHand } from '../sim/cards/handEvaluator';
import { scoreHand } from '../sim/cards/scoring';
import type { ScoringResult, WickDefinition } from '../sim/cards/types';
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

type CatalogFilterTab = 'm1' | 'all' | 'dual';
type SectFilter = 'all' | SectType;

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
  readonly night?: number;
}

const SANDBOX_PRESETS: readonly SandboxPreset[] = [
  {
    label: 'M1 对子爆发',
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
  private nightNumber = 5;
  private catalogTab: CatalogFilterTab = 'm1';
  private sectFilter: SectFilter = 'all';
  private nextCardSeq = 100;
  private lastResult: ScoringResult | null = null;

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
    const catTabs = createEl(doc, 'div', 'iw-sb-row');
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

    const tableTitle = createEl(doc, 'h3', 'iw-sb-h3', '有序计分事件流水表（ScoreBreakdown.steps）');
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
    this.nightNumber = preset.night ?? 5;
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
    for (const preset of SANDBOX_PRESETS) {
      const btn = createEl(doc, 'button', 'iw-btn-ghost', preset.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.loadPreset(preset);
        this.renderAll();
      });
      presetRow.appendChild(btn);
    }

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
    for (const w of WALKERS) {
      const opt = createEl(doc, 'option', undefined, w.name);
      opt.value = w.id;
      opt.selected = w.id === this.walkerId;
      walkerSel.appendChild(opt);
    }
    walkerSel.addEventListener('change', () => {
      this.walkerId = walkerSel.value as WalkerId;
      this.recomputeAndRenderRightCol();
    });
    walkerField.appendChild(walkerSel);
    ctxList.appendChild(walkerField);

    const makeNumberField = (
      label: string,
      value: number,
      min: number,
      max: number,
      onChange: (val: number) => void,
    ): HTMLLabelElement => {
      const row = createEl(doc, 'label', 'iw-sb-field');
      row.appendChild(createEl(doc, 'span', undefined, label));
      const input = createEl(doc, 'input', 'iw-sb-input');
      input.type = 'number';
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
      return row;
    };

    ctxList.append(
      makeNumberField('诀谱等级（全牌型）', this.handLevel, 1, 15, (v) => {
        this.handLevel = v;
      }),
      makeNumberField('第几夜（7/14/20为灯魇）', this.nightNumber, 1, 20, (v) => {
        this.nightNumber = v;
      }),
      makeNumberField('施放后手留霜牌数', this.heldFrostCount, 0, 7, (v) => {
        this.heldFrostCount = v;
      }),
      makeNumberField('持有墨滴（守财灯）', this.inkDrops, 0, 400, (v) => {
        this.inkDrops = v;
      }),
      makeNumberField('雷连锁次数（雷鸣）', this.thunderChains, 0, 12, (v) => {
        this.thunderChains = v;
      }),
      makeNumberField('本夜燃尽张数（燃灰窑）', this.burnedThisNight, 0, 20, (v) => {
        this.burnedThisNight = v;
      }),
      makeNumberField('近期冲刺次数（步雷诀）', this.dashesRecently, 0, 5, (v) => {
        this.dashesRecently = v;
      }),
      makeNumberField('已损生命%（0–90）', this.missingHpPct, 0, 90, (v) => {
        this.missingHpPct = v;
      }),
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
    const tabs: readonly [CatalogFilterTab, string][] = [
      ['m1', `M1 首批 (${M1_WICKS.length})`],
      ['all', `全部灯芯 (${WICKS.length})`],
      ['dual', '专属并蒂 (6)'],
    ];
    for (const [tabId, label] of tabs) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.catalogTab === tabId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.catalogTab = tabId;
        this.renderMidCol();
      });
      this.catalogTabsEl.appendChild(btn);
    }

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
      btn.addEventListener('click', () => {
        this.sectFilter = sf;
        this.renderMidCol();
      });
      this.catalogTabsEl.appendChild(btn);
    }

    const basePool =
      this.catalogTab === 'm1'
        ? M1_WICKS
        : this.catalogTab === 'dual'
          ? WICKS.filter((w) => w.secondarySect !== undefined)
          : WICKS;

    const filtered =
      this.sectFilter === 'all'
        ? basePool
        : basePool.filter((w) => w.sect === this.sectFilter || w.secondarySect === this.sectFilter);

    const equippedIds = new Set(this.wicks.map((w) => w.id));
    this.catalogGridEl.replaceChildren();
    for (const def of filtered) {
      const alreadyEquipped = equippedIds.has(def.id);
      const btn = createEl(doc, 'button', 'iw-sb-wick-item');
      btn.type = 'button';
      btn.disabled = alreadyEquipped || this.wicks.length >= MAX_WICK_SLOTS;
      btn.style.setProperty('--w-accent', getSectColor(def.sect));
      if (alreadyEquipped) {
        btn.style.opacity = '0.48';
      }

      const dualTag = def.secondarySect
        ? `并蒂·${SECTS[def.sect].name.slice(0, 1)}${SECTS[def.secondarySect].name.slice(0, 1)}`
        : SECTS[def.sect].name;

      const head = createEl(doc, 'div', 'iw-sb-wick-item-head');
      head.append(
        createEl(doc, 'span', undefined, `${def.name}${def.inM1 ? ' ★' : ''}${alreadyEquipped ? ' [已装]' : ''}`),
        createEl(doc, 'span', undefined, dualTag),
      );
      (head.lastChild as HTMLElement).style.fontSize = '10px';
      (head.lastChild as HTMLElement).style.color = '#B8AC97';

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

    const isBossNight = this.nightNumber === 7 || this.nightNumber === 14 || this.nightNumber === 20;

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
      nightNumber: this.nightNumber,
      isBossNight,
      spellCoefficient,
      rng: createSandboxRng(),
    });
    this.lastResult = result;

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
      `${handMeta.name} · 筹码 ${result.finalChips} × 倍率 ${Number(result.finalMult.toFixed(2))} = ${result.finalScore}`,
    );
    const spellLine = createEl(doc, 'div');
    spellLine.style.fontSize = '12px';
    spellLine.append(
      createEl(doc, 'span', undefined, '法术：'),
      createEl(doc, 'strong', undefined, spellText),
      createEl(doc, 'span', undefined, ' → 预估法术伤害 '),
      createEl(doc, 'strong', undefined, String(result.spellDamage)),
    );
    const sectLine = createEl(
      doc,
      'div',
      undefined,
      `门派共鸣：${sectsText}${extras.length > 0 ? ` ｜ ${extras.join(' · ')}` : ''}`,
    );
    sectLine.style.fontSize = '11px';
    sectLine.style.color = '#473D34';
    this.summaryEl.append(bigLine, spellLine, sectLine);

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
    this.isOpenState = false;
  }
}
