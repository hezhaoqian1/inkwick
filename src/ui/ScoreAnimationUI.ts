import { ELEMENT_META, FUSION_META, HAND_BASE_STATS } from '../data';
import type { ScoreBreakdown, WickState } from '../sim/contracts';
import {
  createEl,
  createIconSpan,
  injectInkwickStyles,
  renderCastBurstEmblemSvg,
  renderElementSvg,
} from './styles';
import {
  computeFloatingScoreTier,
  computeScoreAnimationPlan,
  formatScoreStepLabel,
  resolveCastBurstVisualSpec,
  type CastBurstVisualSpec,
  type ScoreAnimationStepFrame,
} from './viewModels';

export interface ScoreAnchorPoint {
  /** 玩家在视口中的屏幕 X 坐标（像素） */
  readonly x: number;
  /** 玩家头顶基准屏幕 Y 坐标（像素） */
  readonly y: number;
}

export interface ScoreAnimationCallbacks {
  readonly onStepTick?: (frame: ScoreAnimationStepFrame, index: number) => void;
  readonly onFinalBurst?: (breakdown: ScoreBreakdown) => void;
  readonly onComplete?: (breakdown: ScoreBreakdown) => void;
}

export type ScoreAnimationPlacement = 'above-hand' | 'above' | 'below';

export type CastBurstEmblemMode = 'full' | 'badge-only' | 'none';

/**
 * 宣纸墨印双通道计分动画组件（严格遵循 ART_UI_DIRECTION.md §7 v1.1 与纯 DOM API 规范）：
 * 1. 手牌上方计分条（默认 `'above-hand'`）：筹码/倍率逐项飞入、同步从左到右点亮宣纸灯芯栏并相乘爆开，绝不遮挡画面中央敌人；
 * 2. 玩家头顶轻量化最终数字（`playFloatingFinalScore`）：乘算爆开瞬间仅弹一个干净的大字最终总分，0.8 秒内轻盈上飘淡出，
 *    分数越高字号越大、暖光越亮（<100 / 100–999 / 1,000–9,999 / 10,000+ 四档）；
 * 3. 计分沙盒试播模式（`placement: 'below'`）：保持锚定在沙盒 5 槽灯芯栏正下方。
 */
export class ScoreAnimationUI {
  private stageEl: HTMLDivElement | null = null;
  private floatLayerEl: HTMLDivElement | null = null;
  private headerEl: HTMLDivElement | null = null;
  private chipsBoxEl: HTMLDivElement | null = null;
  private multBoxEl: HTMLDivElement | null = null;
  private flyZoneEl: HTMLDivElement | null = null;
  private finalStampEl: HTMLDivElement | null = null;
  private subtagsEl: HTMLDivElement | null = null;

  private readonly timers = new Set<number>();
  private readonly floatTimers = new Set<number>();
  private readonly burstTimers = new Set<number>();
  private readonly burstEls = new Set<HTMLElement>();
  private finalStampAlt = false;
  private chipsPopAlt = false;
  private multPopAlt = false;

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const stage = createEl(doc, 'div', 'iw-score-stage is-hidden');
    const card = createEl(doc, 'div', 'iw-score-card');
    const header = createEl(doc, 'div', 'iw-score-header');

    const eq = createEl(doc, 'div', 'iw-score-equation');
    const chipsCol = createEl(doc, 'div', 'iw-score-box-col');
    chipsCol.appendChild(createEl(doc, 'span', 'iw-score-box-tag', '筹码'));
    const chipsBox = createEl(doc, 'div', 'iw-score-box is-chips', '0');
    chipsCol.appendChild(chipsBox);

    const times = createEl(doc, 'span', 'iw-score-times', '×');

    const multCol = createEl(doc, 'div', 'iw-score-box-col');
    multCol.appendChild(createEl(doc, 'span', 'iw-score-box-tag', '倍率'));
    const multBox = createEl(doc, 'div', 'iw-score-box is-mult', '1');
    multCol.appendChild(multBox);

    eq.append(chipsCol, times, multCol);

    const flyZone = createEl(doc, 'div', 'iw-score-fly-zone');
    const finalStamp = createEl(doc, 'div', 'iw-score-final-stamp');
    const subtags = createEl(doc, 'div', 'iw-score-subtags');

    card.append(header, eq, flyZone, finalStamp, subtags);
    stage.appendChild(card);

    const floatLayer = createEl(doc, 'div', 'iw-score-float-layer');
    container.append(stage, floatLayer);

    this.stageEl = stage;
    this.floatLayerEl = floatLayer;
    this.headerEl = header;
    this.chipsBoxEl = chipsBox;
    this.multBoxEl = multBox;
    this.flyZoneEl = flyZone;
    this.finalStampEl = finalStamp;
    this.subtagsEl = subtags;
  }

  /**
   * 在战场中央 / 玩家锚点释放空心流派几何水墨爆发纹章（指针穿透、空心绝不遮敌、~0.6s 轻盈扩散淡出）：
   * - 雷门顺子 = 琥珀金锯齿雷环；霜门同素 = 寒青六角晶环；影门重牌 = 墨紫双新月墨刃；并蒂融合 = 双色并蒂莲环；
   * - 1–2 张单甩散牌自动抑制为极轻水墨波纹（intensity 0），强化乱按与成牌爆发的一眼区分。
   */
  playCastBurstEmblem(
    breakdown: ScoreBreakdown,
    equippedWicks: readonly WickState[] = [],
    anchor?: ScoreAnchorPoint,
    mode: CastBurstEmblemMode = 'full',
  ): CastBurstVisualSpec | null {
    if (!this.floatLayerEl || mode === 'none') return null;
    const doc = this.floatLayerEl.ownerDocument;
    const win = doc.defaultView;

    const spec = resolveCastBurstVisualSpec(breakdown, equippedWicks);
    const isBadgeOnly = mode === 'badge-only';
    if (isBadgeOnly && (spec.emblemLabel.length === 0 || spec.intensity < 2)) {
      return spec;
    }

    const wrap = createEl(
      doc,
      'div',
      `iw-cast-burst-emblem is-kind-${spec.kind} is-shape-${spec.shape} is-intensity-${spec.intensity}${isBadgeOnly ? ' is-badge-only' : ''}`,
    );
    if (!isBadgeOnly) {
      wrap.style.width = `${spec.sizePx}px`;
      wrap.style.height = `${spec.sizePx}px`;
    }
    wrap.style.animationDuration = `${spec.durationMs}ms`;
    wrap.dataset.burstKind = spec.kind;
    wrap.dataset.burstShape = spec.shape;

    const pos = this.resolveOverheadPosition(anchor);
    wrap.style.left = pos.left;
    if (isBadgeOnly && pos.top.endsWith('px')) {
      const topNum = Math.max(66, Math.round(Number.parseFloat(pos.top) - 42));
      wrap.style.top = `${topNum}px`;
    } else {
      wrap.style.top = pos.top;
    }

    if (!isBadgeOnly) {
      const svgSpan = createIconSpan(
        doc,
        renderCastBurstEmblemSvg(spec.shape, spec.primaryColor, spec.secondaryColor, spec.sizePx),
        'iw-cast-burst-svg-wrap',
      );
      wrap.appendChild(svgSpan);
    }

    if (spec.emblemLabel.length > 0 && spec.intensity >= 2) {
      const badge = createEl(doc, 'div', 'iw-cast-burst-badge');
      const dot = createEl(
        doc,
        'span',
        `iw-cast-burst-badge-dot${spec.kind === 'dual_fusion' ? ' is-dual' : ''}`,
      );
      if (spec.kind === 'dual_fusion') {
        dot.style.background = `linear-gradient(90deg, ${spec.primaryColor} 0% 50%, ${spec.secondaryColor} 50% 100%)`;
      } else {
        dot.style.backgroundColor = spec.primaryColor;
      }
      badge.append(dot, createEl(doc, 'span', undefined, spec.emblemLabel));
      wrap.appendChild(badge);
    }

    this.floatLayerEl.appendChild(wrap);
    this.burstEls.add(wrap);

    if (win) {
      const t = win.setTimeout(() => {
        this.burstTimers.delete(t);
        this.burstEls.delete(wrap);
        wrap.remove();
      }, spec.durationMs + 40);
      this.burstTimers.add(t);
    }

    return spec;
  }

  private resolveOverheadPosition(anchor?: ScoreAnchorPoint): { left: string; top: string } {
    if (!this.floatLayerEl) {
      return { left: '50%', top: '42%' };
    }
    const win = this.floatLayerEl.ownerDocument.defaultView;
    const stageWidth = this.floatLayerEl.clientWidth || (win ? win.innerWidth : 0);
    const stageHeight = this.floatLayerEl.clientHeight || (win ? win.innerHeight : 0);
    if (anchor && stageWidth > 0 && stageHeight > 0) {
      const clampedX = Math.max(90, Math.min(stageWidth - 90, anchor.x));
      let clampedY = Math.max(88, Math.min(stageHeight - 180, anchor.y - 24));
      if (
        this.stageEl &&
        this.stageEl.style.display !== 'none' &&
        !this.stageEl.classList.contains('is-hidden') &&
        this.stageEl.classList.contains('is-above-hand')
      ) {
        if (Math.abs(clampedX - stageWidth / 2) <= Math.min(430, stageWidth * 0.42)) {
          const stageTop =
            this.stageEl.offsetTop > 0
              ? this.stageEl.offsetTop
              : Math.max(88, stageHeight - 316);
          clampedY = Math.min(clampedY, Math.max(88, stageTop - 36));
        }
      }
      return { left: `${Math.round(clampedX)}px`, top: `${Math.round(clampedY)}px` };
    }
    if (stageWidth > 0 && stageHeight > 0) {
      return {
        left: `${Math.round(stageWidth / 2)}px`,
        top: `${Math.round(stageHeight * 0.42)}px`,
      };
    }
    return { left: '50%', top: '42%' };
  }

  /**
   * 在玩家头顶轻量化弹出最终总分数字（仅文字，无底框，0.8 秒上飘淡出；分数越高字越大越亮）。
   */
  playFloatingFinalScore(score: number, anchor?: ScoreAnchorPoint): void {
    if (!this.floatLayerEl) return;
    const doc = this.floatLayerEl.ownerDocument;
    const win = doc.defaultView;

    const spec = computeFloatingScoreTier(score);
    const el = createEl(
      doc,
      'div',
      `iw-floating-final-score tier-${spec.tier}`,
      spec.displayText,
    );
    el.style.fontSize = `${spec.fontSizePx}px`;
    el.style.color = spec.color;

    const pos = this.resolveOverheadPosition(anchor);
    el.style.left = pos.left;
    el.style.top = pos.top;

    this.floatLayerEl.appendChild(el);

    if (win) {
      const t = win.setTimeout(() => {
        this.floatTimers.delete(t);
        el.remove();
      }, spec.durationMs + 40);
      this.floatTimers.add(t);
    }
  }

  play(
    breakdown: ScoreBreakdown,
    options: {
      readonly equippedWicks?: readonly WickState[];
      /** 玩家头顶坐标（`'above-hand'` 模式下用于头顶轻量化最终数字弹出；`'above'`/`'below'` 模式下用于锚定计分卡） */
      readonly anchor?: ScoreAnchorPoint;
      /** 可选独立指定头顶最终数字坐标（默认回退至 `anchor`） */
      readonly floatingAnchor?: ScoreAnchorPoint;
      /** 默认 `'above-hand'`（贴合手牌正上方不挡敌人）；沙盒试播用 `'below'` */
      readonly placement?: ScoreAnimationPlacement;
      /** 是否在乘算爆开瞬间自动在玩家头顶弹最终大字（`'above-hand'` 默认 true，`'below'` 默认 false） */
      readonly emitOverheadNumber?: boolean;
      /** 中央爆发纹章模式：`'full'`（完整空心几何SVG+印签，独立预览默认）、`'badge-only'`（仅浮印签避让Canvas几何环）、`'none'` */
      readonly burstEmblemMode?: CastBurstEmblemMode;
      readonly callbacks?: ScoreAnimationCallbacks;
      /** 最终印章停留后自动淡出时间（毫秒，默认 780ms） */
      readonly holdAfterBurstMs?: number;
    } = {},
  ): void {
    if (
      !this.stageEl ||
      !this.headerEl ||
      !this.chipsBoxEl ||
      !this.multBoxEl ||
      !this.flyZoneEl ||
      !this.finalStampEl ||
      !this.subtagsEl
    ) {
      return;
    }

    const doc = this.stageEl.ownerDocument;
    const win = doc.defaultView;
    this.clearTimers();

    const placement: ScoreAnimationPlacement = options.placement ?? 'above-hand';
    const shouldEmitOverhead =
      options.emitOverheadNumber ?? (placement === 'above-hand');
    const overheadAnchor = options.floatingAnchor ?? options.anchor;

    this.stageEl.classList.remove('is-anchored', 'is-anchored-below', 'is-above-hand');
    this.stageEl.style.left = '';
    this.stageEl.style.top = '';
    this.stageEl.style.bottom = '';

    if (placement === 'above-hand') {
      this.stageEl.classList.add('is-above-hand');
    } else if (options.anchor) {
      const stageWidth = this.floatLayerEl?.clientWidth || (win ? win.innerWidth : 0);
      const stageHeight = this.floatLayerEl?.clientHeight || (win ? win.innerHeight : 0);
      if (stageWidth > 0 && stageHeight > 0) {
        const clampedX = Math.max(170, Math.min(stageWidth - 170, options.anchor.x));
        if (placement === 'below') {
          const clampedY = Math.max(120, Math.min(stageHeight - 190, options.anchor.y));
          this.stageEl.classList.add('is-anchored-below');
          this.stageEl.style.left = `${Math.round(clampedX)}px`;
          this.stageEl.style.top = `${Math.round(clampedY)}px`;
        } else {
          const clampedY = Math.max(210, Math.min(stageHeight - 230, options.anchor.y - 34));
          this.stageEl.classList.add('is-anchored');
          this.stageEl.style.left = `${Math.round(clampedX)}px`;
          this.stageEl.style.top = `${Math.round(clampedY)}px`;
        }
      } else {
        this.stageEl.style.left = '50%';
        this.stageEl.style.top = '132px';
      }
    } else {
      this.stageEl.style.left = '50%';
      this.stageEl.style.top = '132px';
    }

    this.stageEl.classList.remove('is-hidden');
    this.flyZoneEl.replaceChildren();
    this.finalStampEl.classList.remove('is-visible', 'is-visible-alt');
    this.finalStampEl.textContent = '';
    this.chipsBoxEl.classList.remove('is-pop', 'is-pop-alt');
    this.multBoxEl.classList.remove('is-pop', 'is-pop-alt');
    this.subtagsEl.replaceChildren();
    this.headerEl.replaceChildren();

    const handInfo = HAND_BASE_STATS[breakdown.handType];
    if (breakdown.fusionType !== null) {
      const fusion = FUSION_META[breakdown.fusionType];
      const fusionBanner = createEl(doc, 'span', 'iw-fusion-banner', `✦ 融合 · ${fusion.name}`);
      fusionBanner.style.setProperty('--f-c1', fusion.primaryColor);
      fusionBanner.style.setProperty('--f-c2', fusion.secondaryColor);
      this.headerEl.append(createEl(doc, 'span', undefined, handInfo.name), fusionBanner);
    } else {
      const elMeta = ELEMENT_META[breakdown.primaryElement];
      this.headerEl.append(
        createIconSpan(doc, renderElementSvg(breakdown.primaryElement, 16)),
        createEl(doc, 'span', undefined, `${handInfo.name} · ${elMeta.spellName}`),
      );
    }

    this.chipsBoxEl.textContent = String(breakdown.baseChips);
    this.multBoxEl.textContent = String(Number(breakdown.baseMult.toFixed(2)));

    const equippedWicks = options.equippedWicks ?? [];
    const burstEmblemMode: CastBurstEmblemMode = options.burstEmblemMode ?? 'full';
    const plan = computeScoreAnimationPlan(breakdown, equippedWicks);

    if (!win) {
      this.applyFinalBurst(
        breakdown,
        equippedWicks,
        shouldEmitOverhead,
        burstEmblemMode,
        overheadAnchor,
        options.callbacks,
      );
      return;
    }

    for (const frame of plan.frames) {
      const t = win.setTimeout(() => {
        this.timers.delete(t);
        this.renderStepFrame(frame);
        options.callbacks?.onStepTick?.(frame, frame.index);
      }, frame.delayMs);
      this.timers.add(t);
    }

    const burstTimer = win.setTimeout(() => {
      this.timers.delete(burstTimer);
      this.applyFinalBurst(
        breakdown,
        equippedWicks,
        shouldEmitOverhead,
        burstEmblemMode,
        overheadAnchor,
        options.callbacks,
      );
    }, plan.finalStampDelayMs);
    this.timers.add(burstTimer);

    const holdMs = Math.max(250, options.holdAfterBurstMs ?? 780);
    const hideTimer = win.setTimeout(() => {
      this.timers.delete(hideTimer);
      this.stageEl?.classList.add('is-hidden');
      options.callbacks?.onComplete?.(breakdown);
    }, plan.totalDurationMs + holdMs);
    this.timers.add(hideTimer);
  }

  private renderStepFrame(frame: ScoreAnimationStepFrame): void {
    if (!this.chipsBoxEl || !this.multBoxEl || !this.flyZoneEl) return;

    const { step } = frame;
    const prevChips = this.chipsBoxEl.textContent;
    const nextChips = String(Math.round(step.chipsAfter));
    const prevMult = this.multBoxEl.textContent;
    const nextMult = String(Number(step.multAfter.toFixed(2)));

    this.chipsBoxEl.textContent = nextChips;
    this.multBoxEl.textContent = nextMult;

    if (prevChips !== nextChips) {
      this.popBox(this.chipsBoxEl);
    }
    if (prevMult !== nextMult) {
      this.popBox(this.multBoxEl);
    }

    const displayLabel = formatScoreStepLabel(step);
    const pillText =
      frame.badgeText === displayLabel ? displayLabel : `${displayLabel} ${frame.badgeText}`;
    const pill = createEl(
      this.flyZoneEl.ownerDocument,
      'div',
      `iw-score-fly-pill tone-${frame.tone}`,
      pillText,
    );
    this.flyZoneEl.replaceChildren(pill);
  }

  private applyFinalBurst(
    breakdown: ScoreBreakdown,
    equippedWicks: readonly WickState[],
    shouldEmitOverhead: boolean,
    burstEmblemMode: CastBurstEmblemMode,
    overheadAnchor?: ScoreAnchorPoint,
    callbacks?: ScoreAnimationCallbacks,
  ): void {
    if (!this.chipsBoxEl || !this.multBoxEl || !this.finalStampEl || !this.subtagsEl) return;

    const doc = this.subtagsEl.ownerDocument;
    this.chipsBoxEl.textContent = String(breakdown.finalChips);
    this.multBoxEl.textContent = String(Number(breakdown.finalMult.toFixed(2)));
    this.popBox(this.chipsBoxEl);
    this.popBox(this.multBoxEl);

    this.finalStampEl.textContent = `${breakdown.finalScore.toLocaleString('en-US')}`;
    // 双关键帧交替类触发重播，避免激战期读取 offsetWidth 触发同步回流
    this.finalStampAlt = !this.finalStampAlt;
    this.finalStampEl.classList.add('is-visible');
    if (this.finalStampAlt) {
      this.finalStampEl.classList.add('is-visible-alt');
    } else {
      this.finalStampEl.classList.remove('is-visible-alt');
    }

    const tags: string[] = [];
    if (breakdown.retriggerCount > 0) {
      tags.push(`连放 ×${breakdown.retriggerCount + 1}`);
    }
    if (breakdown.shatteredCardIds.length > 0) {
      tags.push(`琉璃碎裂 ×${breakdown.shatteredCardIds.length}`);
    }
    if (breakdown.bonusDrawCount > 0) {
      tags.push(`补摸 +${breakdown.bonusDrawCount}`);
    }
    if (breakdown.inkDropDelta !== 0) {
      tags.push(`墨滴 ${breakdown.inkDropDelta > 0 ? '+' : ''}${breakdown.inkDropDelta}`);
    }

    this.subtagsEl.replaceChildren(
      ...tags.map((tag) => createEl(doc, 'span', 'iw-score-subtag', tag)),
    );

    if (shouldEmitOverhead) {
      this.playCastBurstEmblem(breakdown, equippedWicks, overheadAnchor, burstEmblemMode);
      this.playFloatingFinalScore(breakdown.finalScore, overheadAnchor);
    }

    callbacks?.onFinalBurst?.(breakdown);
  }

  private popBox(el: HTMLDivElement): void {
    // 双关键帧交替类触发数字弹跳，避免激战期读取 offsetWidth 触发同步回流
    let nextAlt: boolean;
    if (el === this.chipsBoxEl) {
      this.chipsPopAlt = !this.chipsPopAlt;
      nextAlt = this.chipsPopAlt;
    } else {
      this.multPopAlt = !this.multPopAlt;
      nextAlt = this.multPopAlt;
    }
    el.classList.add('is-pop');
    if (nextAlt) {
      el.classList.add('is-pop-alt');
    } else {
      el.classList.remove('is-pop-alt');
    }
  }

  clear(): void {
    this.clearTimers();
    this.clearBurstTimers();
    this.stageEl?.classList.add('is-hidden');
    this.finalStampEl?.classList.remove('is-visible', 'is-visible-alt');
    this.chipsBoxEl?.classList.remove('is-pop', 'is-pop-alt');
    this.multBoxEl?.classList.remove('is-pop', 'is-pop-alt');
    this.flyZoneEl?.replaceChildren();
    for (const el of this.burstEls) {
      el.remove();
    }
    this.burstEls.clear();
  }

  private clearBurstTimers(): void {
    const win = this.floatLayerEl?.ownerDocument.defaultView;
    if (win) {
      for (const id of this.burstTimers) {
        win.clearTimeout(id);
      }
    }
    this.burstTimers.clear();
  }

  private clearTimers(): void {
    const win = this.stageEl?.ownerDocument.defaultView;
    if (win) {
      for (const id of this.timers) {
        win.clearTimeout(id);
      }
    }
    this.timers.clear();
  }

  private clearFloatTimers(): void {
    const win = this.floatLayerEl?.ownerDocument.defaultView;
    if (win) {
      for (const id of this.floatTimers) {
        win.clearTimeout(id);
      }
    }
    this.floatTimers.clear();
  }

  destroy(): void {
    this.clearTimers();
    this.clearFloatTimers();
    this.clearBurstTimers();
    this.burstEls.clear();
    this.stageEl?.remove();
    this.floatLayerEl?.remove();
    this.stageEl = null;
    this.floatLayerEl = null;
    this.headerEl = null;
    this.chipsBoxEl = null;
    this.multBoxEl = null;
    this.flyZoneEl = null;
    this.finalStampEl = null;
    this.subtagsEl = null;
    this.finalStampAlt = false;
    this.chipsPopAlt = false;
    this.multPopAlt = false;
  }
}
