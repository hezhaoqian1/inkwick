import { SECTS, WALKERS_BY_ID, WICKS_BY_ID, type SectCatalogEntry } from '../data';
import type { WickDefinition } from '../sim/cards/types';
import { MAX_WICK_SLOTS, type SectType, type WickState } from '../sim/contracts';
import {
  createEl,
  createIconSpan,
  getSectColor,
  injectInkwickStyles,
  renderDualLotusSvg,
  renderSectSvg,
  renderWickGlyphSvg,
} from './styles';
import {
  computeSectResonanceView,
  deriveBuildTargetProfile,
  type ScoreStepTone,
  type WickSlotPreviewState,
} from './viewModels';

export interface WickBarUIState {
  readonly wicks: readonly WickState[];
  /** 夜市或沙盒阶段开启拖拽重排（从左到右调整触发顺序） */
  readonly reorderEnabled?: boolean;
  /** 嵌入沙盒/夜市容器时设为 true，改用流式定位 */
  readonly inline?: boolean;
  readonly wickCatalog?: Readonly<Record<string, WickDefinition>>;
  readonly sectCatalog?: Readonly<Record<SectType, SectCatalogEntry>>;
}

export interface WickBarUICallbacks {
  readonly onReorder?: (fromIndex: number, toIndex: number) => void;
  readonly onSlotClick?: (slotIndex: number, wick: WickState | null) => void;
}

const RARITY_LABELS: Readonly<Record<WickDefinition['rarity'], string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

/**
 * 提炼灯芯在计分与战斗中的触发阶段短标签（去重、按结算顺序排列），
 * 让玩家悬停灯芯时一眼分清「逐牌 / 留手 / 总分 / 事件 / 改规则」触发时机与槽位排序价值。
 */
export function getWickPhaseLabels(def: WickDefinition | undefined): readonly string[] {
  if (!def) return [];
  const labels: string[] = [];
  const seen = new Set<string>();
  const push = (label: string): void => {
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  };

  if (def.scoringRules) {
    for (const rule of def.scoringRules) {
      if (rule.phase === 'on_card_scored') push('逐牌结算');
      else if (rule.phase === 'on_held_card') push('留手结算');
      else if (rule.phase === 'on_score') push('总分结算');
    }
  }
  if (def.eventHooks && def.eventHooks.length > 0) {
    push('事件触发');
  }
  if (
    def.ruleModifiers &&
    Object.values(def.ruleModifiers).some((v) => v !== undefined && v !== false)
  ) {
    push('改规则');
  }
  return labels;
}

/**
 * 依据灯芯真实的结算阶段与 +倍率 / ×倍率 规则生成简明中文排位技巧（100% 对齐 scoring.ts 阶段序）：
 * - 仅对同阶段存在 +倍率 / ×倍率 顺序敏感的灯芯提示「左加右乘」；
 * - 纯筹码、事件钩子或改规则灯芯仅客观说明同阶段从左到右生效，绝不误导。
 */
export function formatWickOrderTip(
  def: WickDefinition | undefined,
  reorderEnabled: boolean,
): string {
  const dragSuffix = reorderEnabled ? '（可拖拽换序）' : '';
  let hasScoreAddMult = false;
  let hasScoreMulMult = false;
  let hasCardOrHeldAddMult = false;
  let hasCardOrHeldMulMult = false;

  if (def?.scoringRules) {
    for (let i = 0; i < def.scoringRules.length; i++) {
      const rule = def.scoringRules[i]!;
      const dyn = rule.dynamic;
      const dynAddMult = dyn && 'addMult' in dyn ? dyn.addMult : undefined;
      const dynMulMultStep = dyn && 'mulMultStep' in dyn ? dyn.mulMultStep : undefined;
      const addsMult =
        (rule.addMult !== undefined && rule.addMult > 0) ||
        (dynAddMult !== undefined && dynAddMult > 0);
      const mulsMult =
        (rule.mulMult !== undefined && rule.mulMult > 1) ||
        (dynMulMultStep !== undefined && dynMulMultStep > 0);
      if (rule.phase === 'on_score') {
        if (addsMult) hasScoreAddMult = true;
        if (mulsMult) hasScoreMulMult = true;
      } else if (rule.phase === 'on_card_scored' || rule.phase === 'on_held_card') {
        if (addsMult) hasCardOrHeldAddMult = true;
        if (mulsMult) hasCardOrHeldMulMult = true;
      }
    }
  }

  if (hasScoreMulMult && !hasScoreAddMult) {
    return `排位技巧：总分 ×倍率 宜放靠右槽位，吃满左侧 +倍率 后再放大${dragSuffix}`;
  }
  if (hasScoreAddMult && !hasScoreMulMult) {
    return `排位技巧：总分 +倍率 宜放靠左槽位，供右侧 ×倍率 放大${dragSuffix}`;
  }
  if (hasScoreAddMult && hasScoreMulMult) {
    return `排位技巧：兼含总分 +倍率 与 ×倍率，宜放纯 +倍率 右侧、纯 ×倍率 左侧${dragSuffix}`;
  }
  if (hasCardOrHeldMulMult && !hasCardOrHeldAddMult) {
    return `排位技巧：逐牌/留手 ×倍率 宜放同阶段 +倍率 右侧以放大倍率${dragSuffix}`;
  }
  if (hasCardOrHeldAddMult && !hasCardOrHeldMulMult) {
    return `排位技巧：逐牌/留手 +倍率 宜放同阶段 ×倍率 左侧以供放大${dragSuffix}`;
  }
  return `触发顺位：同阶段按 #1 → #5 从左到右依次生效${dragSuffix}`;
}

/**
 * 判定带层数上限的成长灯芯（如盘龙电灯 50 层满 +600 筹、红莲灯芯 42 层满、无面灯芯 17 层满）
 * 是否已吃满全部 per_stack 动态规则的 `dynamic.max` 上限，避免槽角只写 `×65` 误导玩家继续刷层。
 */
export function isWickStackCapped(
  def: WickDefinition | undefined,
  stacks: number,
): boolean {
  if (!def?.scoringRules || !Number.isFinite(stacks) || stacks <= 0) {
    return false;
  }
  let sawCappedPerStackRule = false;
  for (let i = 0; i < def.scoringRules.length; i++) {
    const dyn = def.scoringRules[i]!.dynamic;
    if (!dyn || dyn.kind !== 'per_stack') {
      continue;
    }
    if (dyn.max === undefined || !Number.isFinite(dyn.max) || dyn.max <= 0) {
      return false;
    }
    const steps: number[] = [];
    if (dyn.addChips && Number.isFinite(dyn.addChips) && dyn.addChips > 0) {
      steps.push(dyn.addChips);
    }
    if (dyn.addMult && Number.isFinite(dyn.addMult) && dyn.addMult > 0) {
      steps.push(dyn.addMult);
    }
    if (dyn.mulMultStep && Number.isFinite(dyn.mulMultStep) && dyn.mulMultStep > 0) {
      steps.push(dyn.mulMultStep);
    }
    if (steps.length === 0) {
      return false;
    }
    for (let s = 0; s < steps.length; s++) {
      if (stacks * steps[s]! + 1e-9 < dyn.max) {
        return false;
      }
    }
    sawCappedPerStackRule = true;
  }
  return sawCappedPerStackRule;
}

/**
 * 顶部中间严格 5 槽灯芯栏 + 门派 2/3/5 实时共鸣计数栏（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 规范）：
 * - 严格 5 个槽位，槽间绘有清晰的 `→` 箭头强调从左到右依次触发
 * - 支持「并蒂」(Dual-Sect) 双色并蒂莲徽与双门派同时计数
 * - 重建槽位前自动清理残留 pulseTimers 防游离回调
 */
interface SlotStackCache {
  readonly def: WickDefinition | undefined;
  badgeEl: HTMLSpanElement | null;
  lastStacks: number;
}

export class WickBarUI {
  private root: HTMLDivElement | null = null;
  private barEl: HTMLDivElement | null = null;
  private sectStripEl: HTMLDivElement | null = null;
  private slotElements: HTMLDivElement[] = [];
  private previewPillEls: (HTMLDivElement | null)[] = [];
  private slotStackCaches: (SlotStackCache | null)[] = [];
  private currentWicks: (WickState | null)[] = [];

  private lastKey = '';
  private lastWickCatalog: Readonly<Record<string, WickDefinition>> | null = null;
  private lastSectCatalog: Readonly<Record<SectType, SectCatalogEntry>> | null = null;
  private lastInline: boolean | null = null;
  private previewStates: readonly WickSlotPreviewState[] | null = null;
  private lastPreviewKey = '';
  private dragFromIndex: number | null = null;
  private readonly activePulses = new Map<
    number,
    { timerId: number | null; floatEl: HTMLDivElement | null }
  >();
  private readonly pulseAltBySlot = new Map<number, boolean>();
  private readonly callbacks: WickBarUICallbacks;

  constructor(callbacks: WickBarUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);

    const doc = container.ownerDocument;
    const zone = createEl(doc, 'div', 'iw-wick-zone');
    const row = createEl(doc, 'div', 'iw-wick-row');
    const bar = createEl(doc, 'div', 'iw-paper-panel iw-wick-bar');
    row.appendChild(bar);

    const sectStrip = createEl(doc, 'div', 'iw-sect-strip');
    zone.append(row, sectStrip);
    container.appendChild(zone);

    this.root = zone;
    this.barEl = bar;
    this.sectStripEl = sectStrip;
  }

  update(state: WickBarUIState): void {
    if (!this.root || !this.barEl || !this.sectStripEl) return;

    const wickCatalog = state.wickCatalog ?? WICKS_BY_ID;
    const sectCatalog = state.sectCatalog ?? SECTS;
    const reorderEnabled = state.reorderEnabled === true;
    const inline = state.inline === true;

    if (inline !== this.lastInline) {
      this.lastInline = inline;
      this.root.classList.toggle('is-inline', inline);
    }

    // 严守 5 槽铁律：60Hz 零 slice/map 数组分配拼接缓存键（剔除高频成长的 stacks，结构未变时原地更新层数角标以保全脉冲动效）
    const wickCount = Math.min(state.wicks.length, MAX_WICK_SLOTS);
    let wickKey = '';
    for (let i = 0; i < wickCount; i++) {
      const w = state.wicks[i]!;
      wickKey += `${i > 0 ? ',' : ''}${w.id}:${w.sect}:${w.secondarySect ?? ''}:${w.temporary ? 1 : 0}`;
    }
    const key = `${reorderEnabled ? '1' : '0'}|${inline ? '1' : '0'}|${wickKey}`;

    if (
      key === this.lastKey &&
      wickCatalog === this.lastWickCatalog &&
      sectCatalog === this.lastSectCatalog
    ) {
      this.syncSlotStacksInPlace(state.wicks, wickCount);
      return;
    }
    const clampedWicks = state.wicks.slice(0, MAX_WICK_SLOTS);
    this.lastKey = key;
    this.lastWickCatalog = wickCatalog;
    this.lastSectCatalog = sectCatalog;

    this.renderSlots(clampedWicks, reorderEnabled, wickCatalog, sectCatalog);
    this.renderSectStrip(clampedWicks, wickCatalog, sectCatalog);
  }

  /** 选牌施放前实时同步顶部 5 槽触发预览角标（零分配键差分，60Hz 无多余 DOM 写入） */
  setPreviewStates(states: readonly WickSlotPreviewState[] | null): void {
    let nextKey = '';
    if (states && states.length > 0) {
      for (let i = 0; i < states.length; i++) {
        const st = states[i]!;
        nextKey += `${i > 0 ? '|' : ''}${st.slotIndex}:${st.wickId}:${st.status}:${st.tone}:${st.badgeText}`;
      }
    }
    if (nextKey === this.lastPreviewKey) {
      return;
    }
    this.lastPreviewKey = nextKey;
    this.previewStates = states && states.length > 0 ? states : null;
    this.applyPreviewStates();
  }

  private applyPreviewStates(): void {
    if (this.slotElements.length === 0) return;

    const states = this.previewStates;
    for (let i = 0; i < this.slotElements.length; i++) {
      const slotEl = this.slotElements[i]!;
      slotEl.classList.remove(
        'is-preview-hit',
        'is-preview-nerf',
        'is-preview-unmet',
        'is-preview-passive',
      );

      let matched: WickSlotPreviewState | null = null;
      if (states && slotEl.classList.contains('is-filled')) {
        for (let k = 0; k < states.length; k++) {
          if (states[k]!.slotIndex === i) {
            matched = states[k]!;
            break;
          }
        }
      }

      if (!matched) {
        const existing = this.previewPillEls[i];
        if (existing) {
          existing.style.display = 'none';
          existing.textContent = '';
          existing.className = 'iw-wick-preview-pill';
        }
        continue;
      }

      if (matched.status === 'will_trigger') {
        slotEl.classList.add(matched.tone === 'nerf_mult' ? 'is-preview-nerf' : 'is-preview-hit');
      } else if (matched.status === 'condition_unmet') {
        slotEl.classList.add('is-preview-unmet');
      } else {
        slotEl.classList.add('is-preview-passive');
      }

      let pillEl = this.previewPillEls[i] ?? null;
      if (!pillEl) {
        pillEl = createEl(slotEl.ownerDocument, 'div', 'iw-wick-preview-pill');
        slotEl.appendChild(pillEl);
        this.previewPillEls[i] = pillEl;
      }
      pillEl.className = `iw-wick-preview-pill is-${matched.status} tone-${matched.tone}`;
      pillEl.textContent = matched.badgeText;
      pillEl.style.display = 'inline-flex';
    }
  }

  /** 计分动画触发某槽位灯芯时调用：弹跳暖光脉冲 + 飘字徽章（负向步自动改走墨灰减益态，防误庆） */
  pulseSlot(slotIndex: number, badgeText?: string, tone?: ScoreStepTone): void {
    const slotEl = this.slotElements[slotIndex];
    if (!slotEl) return;

    const doc = slotEl.ownerDocument;
    const win = doc.defaultView;

    const prev = this.activePulses.get(slotIndex);
    if (prev) {
      if (win && prev.timerId !== null) {
        win.clearTimeout(prev.timerId);
      }
      prev.floatEl?.remove();
      this.activePulses.delete(slotIndex);
    }

    const isNerf = tone === 'nerf_mult';
    const pulseClass = isNerf ? 'is-pulsing-nerf' : 'is-pulsing';
    const otherPulseClass = isNerf ? 'is-pulsing' : 'is-pulsing-nerf';
    // 双关键帧交替类触发重播，彻底避免读取 offsetWidth 引起激战期同步回流
    const nextAlt = !(this.pulseAltBySlot.get(slotIndex) ?? false);
    this.pulseAltBySlot.set(slotIndex, nextAlt);
    slotEl.classList.remove(otherPulseClass);
    slotEl.classList.add(pulseClass);
    if (nextAlt) {
      slotEl.classList.add('is-pulsing-alt');
    } else {
      slotEl.classList.remove('is-pulsing-alt');
    }

    let floatEl: HTMLDivElement | null = null;
    if (badgeText) {
      floatEl = createEl(
        doc,
        'div',
        isNerf ? 'iw-wick-pulse-float is-nerf' : 'iw-wick-pulse-float',
        badgeText,
      );
      slotEl.appendChild(floatEl);
    }

    if (win) {
      const entry: { timerId: number | null; floatEl: HTMLDivElement | null } = {
        timerId: null,
        floatEl,
      };
      const timerId = win.setTimeout(() => {
        if (this.activePulses.get(slotIndex) === entry) {
          this.activePulses.delete(slotIndex);
          slotEl.classList.remove('is-pulsing', 'is-pulsing-nerf', 'is-pulsing-alt');
        }
        floatEl?.remove();
      }, 620);
      entry.timerId = timerId;
      this.activePulses.set(slotIndex, entry);
    } else if (floatEl) {
      this.activePulses.set(slotIndex, { timerId: null, floatEl });
    }
  }

  private clearPulseTimers(): void {
    const win = this.root?.ownerDocument.defaultView;
    for (const entry of this.activePulses.values()) {
      if (win && entry.timerId !== null) {
        win.clearTimeout(entry.timerId);
      }
      entry.floatEl?.remove();
    }
    this.activePulses.clear();
  }

  private syncSlotStacksInPlace(wicks: readonly WickState[], wickCount: number): void {
    for (let i = 0; i < wickCount; i++) {
      const wick = wicks[i]!;
      this.currentWicks[i] = wick;
      const cache = this.slotStackCaches[i];
      const slotEl = this.slotElements[i];
      if (!cache || !slotEl) continue;

      const nextStacks =
        typeof wick.stacks === 'number' && Number.isFinite(wick.stacks)
          ? Math.max(0, Math.floor(wick.stacks))
          : 0;
      if (nextStacks === cache.lastStacks) {
        continue;
      }
      cache.lastStacks = nextStacks;

      if (nextStacks > 0) {
        const capped = isWickStackCapped(cache.def, nextStacks);
        if (!cache.badgeEl) {
          cache.badgeEl = createEl(slotEl.ownerDocument, 'span', 'iw-wick-stack-badge');
          slotEl.appendChild(cache.badgeEl);
        }
        cache.badgeEl.className = capped
          ? 'iw-wick-stack-badge is-capped'
          : 'iw-wick-stack-badge';
        cache.badgeEl.textContent = capped ? `×${nextStacks} 满` : `×${nextStacks}`;
        cache.badgeEl.title = capped ? '层数收益已达上限' : '';
      } else if (cache.badgeEl) {
        cache.badgeEl.remove();
        cache.badgeEl = null;
      }
    }
  }

  private renderSlots(
    wicks: readonly WickState[],
    reorderEnabled: boolean,
    wickCatalog: Readonly<Record<string, WickDefinition>>,
    sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
  ): void {
    if (!this.barEl) return;
    this.clearPulseTimers();
    this.pulseAltBySlot.clear();

    const doc = this.barEl.ownerDocument;
    this.barEl.replaceChildren();
    this.slotElements = [];
    this.previewPillEls = new Array<HTMLDivElement | null>(MAX_WICK_SLOTS).fill(null);
    this.slotStackCaches = new Array<SlotStackCache | null>(MAX_WICK_SLOTS).fill(null);
    this.currentWicks = new Array<WickState | null>(MAX_WICK_SLOTS).fill(null);

    for (let i = 0; i < MAX_WICK_SLOTS; i++) {
      if (i > 0) {
        const arrow = createEl(doc, 'span', 'iw-wick-arrow', '→');
        arrow.title = '从左到右依次触发';
        this.barEl.appendChild(arrow);
      }

      const wick = wicks[i] ?? null;
      this.currentWicks[i] = wick;
      const slotEl = createEl(doc, 'div', 'iw-wick-slot');
      slotEl.dataset.slotIndex = String(i);
      slotEl.appendChild(createEl(doc, 'span', 'iw-wick-order-num', `#${i + 1}`));

      if (!wick) {
        slotEl.classList.add('is-empty');
        slotEl.title = '灯芯空槽：夜市购入灯芯，出牌时按 #1 → #5 从左到右依次触发';
        slotEl.appendChild(createEl(doc, 'span', 'iw-wick-empty-label', '灯芯空槽'));
        if (wicks.length === 0) {
          slotEl.appendChild(createEl(doc, 'span', 'iw-wick-empty-hint', '夜市购入'));
        }
      } else {
        const def = wickCatalog[wick.id];
        const primarySect: SectType = wick.sect ?? def?.sect ?? 'misc';
        const rawSecondary = wick.secondarySect ?? def?.secondarySect;
        const secondarySect =
          rawSecondary &&
          rawSecondary !== primarySect &&
          primarySect !== 'misc' &&
          rawSecondary !== 'misc'
            ? rawSecondary
            : undefined;

        const primaryColor = getSectColor(primarySect);
        const secondaryColor = secondarySect ? getSectColor(secondarySect) : undefined;

        slotEl.classList.add('is-filled');
        slotEl.style.setProperty('--wick-color', primaryColor);
        if (secondaryColor) {
          slotEl.classList.add('is-dual');
          slotEl.style.setProperty('--wick-secondary', secondaryColor);
        }
        if (wick.temporary) {
          slotEl.classList.add('is-temporary');
        }
        if (reorderEnabled) {
          slotEl.classList.add('is-draggable');
          slotEl.draggable = true;
        }

        // 顶部 3px 纯色门派细条（内部纯填充，绝不用于边框）
        slotEl.appendChild(createEl(doc, 'div', 'iw-wick-color-bar'));

        if (secondarySect) {
          const dualBadge = createIconSpan(
            doc,
            renderDualLotusSvg(primarySect, secondarySect, 14),
            'iw-wick-dual-badge',
          );
          dualBadge.title = `并蒂：同时计入${sectCatalog[primarySect].name}与${sectCatalog[secondarySect].name}`;
          slotEl.appendChild(dualBadge);
        } else {
          slotEl.appendChild(
            createIconSpan(doc, renderSectSvg(primarySect, 12), 'iw-wick-sect-dot'),
          );
        }

        slotEl.appendChild(
          createIconSpan(
            doc,
            renderWickGlyphSvg(def?.category ?? 'conditional', primaryColor, secondaryColor, 26),
          ),
        );

        const wickName = def?.name ?? wick.id;
        slotEl.appendChild(createEl(doc, 'span', 'iw-wick-name', wickName));

        const initialStacks =
          typeof wick.stacks === 'number' && Number.isFinite(wick.stacks)
            ? Math.max(0, Math.floor(wick.stacks))
            : 0;
        let stackBadge: HTMLSpanElement | null = null;
        if (initialStacks > 0) {
          const capped = isWickStackCapped(def, initialStacks);
          stackBadge = createEl(
            doc,
            'span',
            capped ? 'iw-wick-stack-badge is-capped' : 'iw-wick-stack-badge',
            capped ? `×${initialStacks} 满` : `×${initialStacks}`,
          );
          if (capped) {
            stackBadge.title = '层数收益已达上限';
          }
          slotEl.appendChild(stackBadge);
        }
        this.slotStackCaches[i] = {
          def,
          badgeEl: stackBadge,
          lastStacks: initialStacks,
        };

        // 纯 DOM API 构建 2 秒可读悬浮卡（绝不使用红橙边框）
        const tooltip = createEl(doc, 'div', 'iw-wick-tooltip');
        const tipHead = createEl(doc, 'div', 'iw-tip-head');
        tipHead.append(
          createEl(doc, 'span', 'iw-tip-title', wickName),
          createEl(doc, 'span', 'iw-tip-pill', `触发顺位 #${i + 1}`),
        );

        const tipTags = createEl(doc, 'div', 'iw-tip-tags');
        const sectTag = createEl(doc, 'span', 'iw-tip-pill');
        sectTag.style.display = 'inline-flex';
        sectTag.style.alignItems = 'center';
        sectTag.style.gap = '3px';
        sectTag.append(
          createIconSpan(doc, renderSectSvg(primarySect, 11)),
          createEl(
            doc,
            'span',
            undefined,
            secondarySect
              ? `并蒂 · ${sectCatalog[primarySect].name} + ${sectCatalog[secondarySect].name}`
              : sectCatalog[primarySect].name,
          ),
        );
        tipTags.append(
          sectTag,
          createEl(doc, 'span', 'iw-tip-pill', def ? RARITY_LABELS[def.rarity] : '灯芯'),
        );
        for (const phaseLabel of getWickPhaseLabels(def)) {
          tipTags.appendChild(createEl(doc, 'span', 'iw-tip-pill iw-tip-phase-pill', phaseLabel));
        }
        if (def?.exclusiveWalkerIds && def.exclusiveWalkerIds.length > 0) {
          const walkerNames = def.exclusiveWalkerIds
            .map((wid) => WALKERS_BY_ID[wid]?.name ?? '专属')
            .join('/');
          const exclusiveTag = createEl(doc, 'span', 'iw-tip-pill', `${walkerNames}专属`);
          exclusiveTag.style.borderColor = '#2E8B7A';
          exclusiveTag.style.color = '#1B5E52';
          tipTags.appendChild(exclusiveTag);
        }
        if (wick.temporary) {
          const tempTag = createEl(doc, 'span', 'iw-tip-pill', '本夜临时');
          tempTag.style.borderColor = '#F2B35B';
          tipTags.appendChild(tempTag);
        }

        tooltip.append(
          tipHead,
          tipTags,
          createEl(doc, 'div', 'iw-tip-short', def?.shortEffect ?? ''),
          createEl(doc, 'div', 'iw-tip-desc', def?.description ?? ''),
          createEl(doc, 'div', 'iw-tip-order', formatWickOrderTip(def, reorderEnabled)),
        );
        if (def?.flavor) {
          tooltip.appendChild(createEl(doc, 'div', 'iw-tip-flavor', def.flavor));
        }
        slotEl.appendChild(tooltip);
      }

      slotEl.addEventListener('click', () => {
        this.callbacks.onSlotClick?.(i, this.currentWicks[i] ?? null);
      });

      if (reorderEnabled) {
        this.bindDragEvents(slotEl, i, wick !== null, wicks.length);
      }

      this.barEl.appendChild(slotEl);
      this.slotElements.push(slotEl);
    }

    this.applyPreviewStates();
  }

  private bindDragEvents(
    slotEl: HTMLDivElement,
    slotIndex: number,
    hasWick: boolean,
    filledCount: number,
  ): void {
    if (hasWick) {
      slotEl.addEventListener('dragstart', (e) => {
        this.dragFromIndex = slotIndex;
        slotEl.classList.add('is-dragging');
        e.dataTransfer?.setData('text/plain', String(slotIndex));
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
        }
      });

      slotEl.addEventListener('dragend', () => {
        this.dragFromIndex = null;
        slotEl.classList.remove('is-dragging');
        for (const el of this.slotElements) {
          el.classList.remove('is-drop-target');
        }
      });
    }

    slotEl.addEventListener('dragover', (e) => {
      if (this.dragFromIndex === null || this.dragFromIndex === slotIndex) return;
      if (slotIndex >= filledCount) return;
      e.preventDefault();
      slotEl.classList.add('is-drop-target');
    });

    slotEl.addEventListener('dragleave', () => {
      slotEl.classList.remove('is-drop-target');
    });

    slotEl.addEventListener('drop', (e) => {
      e.preventDefault();
      slotEl.classList.remove('is-drop-target');
      const from = this.dragFromIndex;
      this.dragFromIndex = null;
      if (from === null || from === slotIndex || slotIndex >= filledCount) return;
      this.callbacks.onReorder?.(from, slotIndex);
    });
  }

  private renderSectStrip(
    wicks: readonly WickState[],
    wickCatalog: Readonly<Record<string, WickDefinition>>,
    sectCatalog: Readonly<Record<SectType, SectCatalogEntry>>,
  ): void {
    if (!this.sectStripEl) return;
    const doc = this.sectStripEl.ownerDocument;
    const resonances = computeSectResonanceView(wicks, wickCatalog, sectCatalog);
    this.sectStripEl.replaceChildren();

    for (const item of resonances) {
      const pill = createEl(doc, 'div', `iw-sect-pill${item.activeTier ? ' is-active' : ''}`);
      pill.style.setProperty('--sect-color', item.color);

      pill.title = [
        `${item.name}（当前 ${item.count} 件${item.dualContributedCount > 0 ? `，含并蒂 +${item.dualContributedCount}` : ''}）`,
        item.activeTier
          ? `已激活：${item.activeTier.label} — ${item.activeTier.description}`
          : '尚未激活首档（需 2 件）',
        item.nextTier
          ? `下一档还差 ${item.neededForNext} 件：${item.nextTier.label} — ${item.nextTier.description}`
          : '已达满门派终极共鸣！',
      ].join('\n');

      const dotsWrap = createEl(doc, 'span', 'iw-sect-dots');
      for (const req of item.thresholds) {
        dotsWrap.appendChild(
          createEl(doc, 'span', `iw-sect-step${item.count >= req ? ' is-reached' : ''}`, String(req)),
        );
      }

      pill.append(
        createIconSpan(doc, renderSectSvg(item.sectId, 13)),
        createEl(doc, 'span', 'iw-sect-progress', item.progressLabel),
      );
      if (item.activeTier && item.specialtyTag) {
        pill.appendChild(createEl(doc, 'span', 'iw-sect-specialty', item.specialtyTag));
      }
      pill.appendChild(dotsWrap);
      this.sectStripEl.appendChild(pill);
    }

    const hasActiveSect = resonances.some((item) => item.activeTier !== null);
    if (!hasActiveSect && wicks.length > 0) {
      const buildProfile = deriveBuildTargetProfile(wicks, wickCatalog, sectCatalog);
      if (buildProfile) {
        const leanPill = createEl(doc, 'div', 'iw-sect-pill iw-sect-build-lean');
        leanPill.style.setProperty('--sect-color', buildProfile.accentColor);
        leanPill.title = `当前单芯构筑方向：${buildProfile.targetLabel}（继续收集同门灯芯可激活 2 门派共鸣）`;
        const leanText = buildProfile.summaryBadge.includes('倾向')
          ? buildProfile.summaryBadge
          : `构筑倾向 · ${buildProfile.summaryBadge}`;
        leanPill.appendChild(createEl(doc, 'span', 'iw-sect-lean-label', leanText));
        this.sectStripEl.appendChild(leanPill);
      }
    }
  }

  destroy(): void {
    this.clearPulseTimers();
    this.pulseAltBySlot.clear();
    this.root?.remove();
    this.root = null;
    this.barEl = null;
    this.sectStripEl = null;
    this.slotElements = [];
    this.previewPillEls = [];
    this.slotStackCaches = [];
    this.currentWicks = [];
    this.lastKey = '';
    this.lastWickCatalog = null;
    this.lastSectCatalog = null;
    this.lastInline = null;
    this.previewStates = null;
    this.lastPreviewKey = '';
    this.dragFromIndex = null;
  }
}
