import { ELEMENT_META, FUSION_META, HAND_BASE_STATS } from '../data';
import type { ScoreBreakdown, WickState } from '../sim/contracts';
import {
  createEl,
  createIconSpan,
  injectInkwickStyles,
  renderElementSvg,
} from './styles';
import {
  computeScoreAnimationPlan,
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

/**
 * 宣纸墨印计分爆开动画组件（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 规范）：
 * - 支持传入玩家屏幕坐标 `anchor`，在玩家头顶弹出（自动防出界夹取），未传时退回顶中下方安全区
 * - 逐项飞入 `ScoreBreakdown.steps` 筹码/倍率并触发 `onStepTick`（同步点亮灯芯栏 & 上扬音高）
 * - 严格保证所有步进帧在最终印章前完成，总时长 ≤ 1.35s
 */
export class ScoreAnimationUI {
  private stageEl: HTMLDivElement | null = null;
  private headerEl: HTMLDivElement | null = null;
  private chipsBoxEl: HTMLDivElement | null = null;
  private multBoxEl: HTMLDivElement | null = null;
  private flyZoneEl: HTMLDivElement | null = null;
  private finalStampEl: HTMLDivElement | null = null;
  private subtagsEl: HTMLDivElement | null = null;

  private readonly timers = new Set<number>();

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const stage = createEl(doc, 'div', 'iw-score-stage is-hidden');
    const card = createEl(doc, 'div', 'iw-score-card');
    const header = createEl(doc, 'div', 'iw-score-header');

    const eq = createEl(doc, 'div', 'iw-score-equation');
    const chipsBox = createEl(doc, 'div', 'iw-score-box is-chips', '0');
    const times = createEl(doc, 'span', 'iw-score-times', '×');
    const multBox = createEl(doc, 'div', 'iw-score-box is-mult', '1');
    eq.append(chipsBox, times, multBox);

    const flyZone = createEl(doc, 'div', 'iw-score-fly-zone');
    const finalStamp = createEl(doc, 'div', 'iw-score-final-stamp');
    const subtags = createEl(doc, 'div', 'iw-score-subtags');

    card.append(header, eq, flyZone, finalStamp, subtags);
    stage.appendChild(card);
    container.appendChild(stage);

    this.stageEl = stage;
    this.headerEl = header;
    this.chipsBoxEl = chipsBox;
    this.multBoxEl = multBox;
    this.flyZoneEl = flyZone;
    this.finalStampEl = finalStamp;
    this.subtagsEl = subtags;
  }

  play(
    breakdown: ScoreBreakdown,
    options: {
      readonly equippedWicks?: readonly WickState[];
      readonly anchor?: ScoreAnchorPoint;
      /** 'above' 弹在锚点上方（战斗玩家头顶）；'below' 弹在锚点下方（如沙盒灯芯栏正下方） */
      readonly placement?: 'above' | 'below';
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

    this.stageEl.classList.remove('is-anchored', 'is-anchored-below');
    if (options.anchor && win) {
      const clampedX = Math.max(170, Math.min(win.innerWidth - 170, options.anchor.x));
      if (options.placement === 'below') {
        const clampedY = Math.max(120, Math.min(win.innerHeight - 190, options.anchor.y));
        this.stageEl.classList.add('is-anchored-below');
        this.stageEl.style.left = `${Math.round(clampedX)}px`;
        this.stageEl.style.top = `${Math.round(clampedY)}px`;
      } else {
        const clampedY = Math.max(210, Math.min(win.innerHeight - 230, options.anchor.y - 34));
        this.stageEl.classList.add('is-anchored');
        this.stageEl.style.left = `${Math.round(clampedX)}px`;
        this.stageEl.style.top = `${Math.round(clampedY)}px`;
      }
    } else {
      this.stageEl.style.left = '50%';
      this.stageEl.style.top = '132px';
    }

    this.stageEl.classList.remove('is-hidden');
    this.flyZoneEl.replaceChildren();
    this.finalStampEl.classList.remove('is-visible');
    this.finalStampEl.textContent = '';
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

    const plan = computeScoreAnimationPlan(breakdown, options.equippedWicks ?? []);

    if (!win) {
      this.applyFinalBurst(breakdown, options.callbacks);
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
      this.applyFinalBurst(breakdown, options.callbacks);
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

    const pill = createEl(
      this.flyZoneEl.ownerDocument,
      'div',
      `iw-score-fly-pill tone-${frame.tone}`,
      `${step.label} ${frame.badgeText}`,
    );
    this.flyZoneEl.replaceChildren(pill);
  }

  private applyFinalBurst(
    breakdown: ScoreBreakdown,
    callbacks?: ScoreAnimationCallbacks,
  ): void {
    if (!this.chipsBoxEl || !this.multBoxEl || !this.finalStampEl || !this.subtagsEl) return;

    const doc = this.subtagsEl.ownerDocument;
    this.chipsBoxEl.textContent = String(breakdown.finalChips);
    this.multBoxEl.textContent = String(Number(breakdown.finalMult.toFixed(2)));
    this.popBox(this.chipsBoxEl);
    this.popBox(this.multBoxEl);

    this.finalStampEl.textContent = `${breakdown.finalScore}`;
    this.finalStampEl.classList.remove('is-visible');
    void this.finalStampEl.offsetWidth;
    this.finalStampEl.classList.add('is-visible');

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

    callbacks?.onFinalBurst?.(breakdown);
  }

  private popBox(el: HTMLDivElement): void {
    el.classList.remove('is-pop');
    void el.offsetWidth;
    el.classList.add('is-pop');
  }

  clear(): void {
    this.clearTimers();
    this.stageEl?.classList.add('is-hidden');
    this.flyZoneEl?.replaceChildren();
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

  destroy(): void {
    this.clearTimers();
    this.stageEl?.remove();
    this.stageEl = null;
    this.headerEl = null;
    this.chipsBoxEl = null;
    this.multBoxEl = null;
    this.flyZoneEl = null;
    this.finalStampEl = null;
    this.subtagsEl = null;
  }
}
