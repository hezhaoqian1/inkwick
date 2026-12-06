import { WICKS_BY_ID } from '../data';
import type { WickDefinition } from '../sim/cards/types';
import type { ScoreBreakdown, WickState } from '../sim/contracts';
import { HandUI, type HandUICallbacks, type HandUIState } from './HandUI';
import { HudUI, type HudUICallbacks, type HudUIState } from './HudUI';
import {
  ScoreAnimationUI,
  type CastBurstEmblemMode,
  type ScoreAnchorPoint,
  type ScoreAnimationCallbacks,
} from './ScoreAnimationUI';
import { ScoringSandbox } from './ScoringSandbox';
import { injectInkwickStyles } from './styles';
import { deriveWickPreviewStates, type HandPreviewModel } from './viewModels';
import { WickBarUI, type WickBarUICallbacks, type WickBarUIState } from './WickBarUI';

export * from './styles';
export * from './viewModels';
export * from './shopViewModel';
export * from './metaUiViewModel';
export * from './metaStyles';
export * from './codexViewModel';
export * from './HandUI';
export * from './WickBarUI';
export * from './HudUI';
export * from './ScoreAnimationUI';
export * from './ScoringSandbox';
export * from './ShopUI';
export * from './PreviewStage';
export * from './WalkerSelectUI';
export * from './RunResultUI';
export * from './SettingsModalUI';
export * from './CodexModalUI';

export interface CombatOverlayOptions {
  readonly hand?: HandUICallbacks;
  readonly wickBar?: WickBarUICallbacks;
  readonly hud?: HudUICallbacks;
  /** 是否显示左上/右上角 HUD（默认 true；若斗场组接管四角可设为 false 避免重叠） */
  readonly showCornerHud?: boolean;
  /** 是否挂载开发/调优用计分沙盒面板（默认 false，可按需开启） */
  readonly enableScoringSandbox?: boolean;
  /** 中央爆发纹章模式：未传时若检测到实机 Phaser Canvas 则自动退让为 `'badge-only'`（仅显流派印签防同心重影），无 Canvas 时为 `'full'` */
  readonly castBurstEmblemMode?: CastBurstEmblemMode;
}

export interface CombatOverlayState {
  readonly hud: HudUIState;
  readonly hand: HandUIState;
  readonly wickBar: WickBarUIState;
}

/**
 * 一键挂载战斗全套水墨 UI 层到 `#ui-root` 的门面类：
 * - 自动联动 `ScoreAnimationUI` 与 `WickBarUI.pulseSlot()`，出牌计分时从左到右逐一点亮灯芯槽
 * - 支持传入玩家屏幕坐标 `anchor`，将计分动画精准弹在玩家头顶
 * - 支持 `showCornerHud?: boolean` 无缝衔接斗场组四角 HUD
 */
export class InkwickCombatOverlay {
  private layerEl: HTMLDivElement | null = null;
  readonly hud: HudUI;
  readonly wickBar: WickBarUI;
  readonly hand: HandUI;
  readonly scoreAnim: ScoreAnimationUI;
  readonly sandbox: ScoringSandbox;

  private readonly defaultShowCornerHud: boolean;
  private readonly enableSandbox: boolean;
  private readonly defaultBurstEmblemMode?: CastBurstEmblemMode;
  private latestWicks: readonly WickState[] = [];
  private latestWickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID;
  private latestPreview: HandPreviewModel | null = null;
  private lastSyncedWicksKey = '';

  constructor(options: CombatOverlayOptions = {}) {
    this.defaultShowCornerHud = options.showCornerHud ?? true;
    this.enableSandbox = options.enableScoringSandbox ?? false;
    this.defaultBurstEmblemMode = options.castBurstEmblemMode;
    this.hud = new HudUI(options.hud);
    this.wickBar = new WickBarUI(options.wickBar);
    this.hand = new HandUI({
      ...options.hand,
      onPreviewChange: (preview) => {
        this.latestPreview = preview;
        this.syncWickPreview();
        options.hand?.onPreviewChange?.(preview);
      },
    });
    this.scoreAnim = new ScoreAnimationUI();
    this.sandbox = new ScoringSandbox();
  }

  private buildWicksKey(wicks: readonly WickState[]): string {
    const count = Math.min(wicks.length, 5);
    let key = '';
    for (let i = 0; i < count; i++) {
      const w = wicks[i]!;
      key += `${i > 0 ? ',' : ''}${w.id}:${w.sect}:${w.secondarySect ?? ''}:${w.stacks}:${w.temporary ? 1 : 0}`;
    }
    return key;
  }

  private syncWickPreview(): void {
    this.lastSyncedWicksKey = this.buildWicksKey(this.latestWicks);
    this.wickBar.setPreviewStates(
      deriveWickPreviewStates(this.latestWicks, this.latestPreview, this.latestWickCatalog),
    );
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);

    const layer = container.ownerDocument.createElement('div');
    layer.className = 'iw-layer';
    container.appendChild(layer);
    this.layerEl = layer;

    this.hud.mount(layer);
    this.wickBar.mount(layer);
    this.scoreAnim.mount(layer);
    this.hand.mount(layer);

    if (this.enableSandbox) {
      this.sandbox.mount(layer);
    }
  }

  update(state: CombatOverlayState): void {
    const prevCatalog = this.latestWickCatalog;
    this.latestWicks = state.wickBar.wicks;
    this.latestWickCatalog = state.wickBar.wickCatalog ?? state.hand.wickCatalog ?? WICKS_BY_ID;
    const resolvedAllHandBaseMultBonus =
      state.hud.allHandBaseMultBonus ?? state.hand.allHandBaseMultBonus;
    this.hud.update({
      ...state.hud,
      showCornerHud: state.hud.showCornerHud ?? this.defaultShowCornerHud,
      wicks: state.hud.wicks ?? state.wickBar.wicks,
      manualLevels: state.hud.manualLevels ?? state.hand.manualLevels,
      ...(resolvedAllHandBaseMultBonus !== undefined
        ? { allHandBaseMultBonus: resolvedAllHandBaseMultBonus }
        : {}),
      interactive: state.hud.interactive ?? state.hand.interactive,
    });
    this.wickBar.update(state.wickBar);
    const resolvedNight = state.hand.nightNumber ?? state.hud.night;
    this.hand.update({
      ...state.hand,
      wicks: state.hand.wicks ?? state.wickBar.wicks,
      walkerId: state.hand.walkerId ?? state.hud.walkerId,
      inkDrops: state.hand.inkDrops ?? state.hud.inkDrops,
      nightNumber: resolvedNight,
      isBossNight:
        state.hand.isBossNight ??
        (resolvedNight === 7 || resolvedNight === 14 || resolvedNight === 20),
    });
    const nextWicksKey = this.buildWicksKey(this.latestWicks);
    if (nextWicksKey !== this.lastSyncedWicksKey || this.latestWickCatalog !== prevCatalog) {
      this.syncWickPreview();
    }
  }

  /**
   * 播放一次真实施放计分动画（§7 双通道联动）：
   * - 默认在底部手牌正上方播放筹码×倍率逐项飞入与相乘爆开，绝不遮挡画面中央敌人；
   * - 自动将每个 wick step 联动到顶部宣纸 5 槽灯芯栏脉冲由暗转亮；
   * - 乘算爆开瞬间在玩家头顶 `anchor` 仅弹一个 0.8 秒上飘淡出的分级最终大字。
   */
  playScoreBreakdown(
    breakdown: ScoreBreakdown,
    options: {
      readonly anchor?: ScoreAnchorPoint;
      readonly floatingAnchor?: ScoreAnchorPoint;
      readonly placement?: 'above-hand' | 'above' | 'below';
      readonly burstEmblemMode?: CastBurstEmblemMode;
      readonly callbacks?: ScoreAnimationCallbacks;
      readonly holdAfterBurstMs?: number;
    } = {},
  ): void {
    const doc = this.layerEl?.ownerDocument;
    const hasLiveArenaCanvas = Boolean(
      doc && typeof doc.querySelector === 'function' && doc.querySelector('#game-root canvas, canvas'),
    );
    const resolvedBurstMode: CastBurstEmblemMode =
      options.burstEmblemMode ??
      this.defaultBurstEmblemMode ??
      (hasLiveArenaCanvas ? 'badge-only' : 'full');

    this.scoreAnim.play(breakdown, {
      equippedWicks: this.latestWicks,
      anchor: options.anchor,
      floatingAnchor: options.floatingAnchor,
      placement: options.placement ?? 'above-hand',
      burstEmblemMode: resolvedBurstMode,
      holdAfterBurstMs: options.holdAfterBurstMs,
      callbacks: {
        onStepTick: (frame, idx) => {
          if (frame.wickSlotIndex !== null) {
            this.wickBar.pulseSlot(frame.wickSlotIndex, frame.badgeText, frame.tone);
          }
          options.callbacks?.onStepTick?.(frame, idx);
        },
        onFinalBurst: options.callbacks?.onFinalBurst,
        onComplete: options.callbacks?.onComplete,
      },
    });
  }

  /** 在玩家头顶单独弹出一个 0.8 秒上飘淡出的轻量化最终得分数字 */
  playFloatingFinalScore(score: number, anchor?: ScoreAnchorPoint): void {
    this.scoreAnim.playFloatingFinalScore(score, anchor);
  }

  destroy(): void {
    this.sandbox.destroy();
    this.hand.destroy();
    this.scoreAnim.destroy();
    this.wickBar.destroy();
    this.hud.destroy();
    this.layerEl?.remove();
    this.layerEl = null;
    this.latestWicks = [];
    this.latestWickCatalog = WICKS_BY_ID;
    this.latestPreview = null;
    this.lastSyncedWicksKey = '';
  }
}
