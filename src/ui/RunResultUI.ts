import { WALKERS_BY_ID, WICKS_BY_ID } from '../data';
import type { WeaponId } from '../sim/contracts';
import { SHOP_WEAPON_CATALOG } from '../sim/shop/shopEngine';
import { WickBarUI } from './WickBarUI';
import { injectMetaUiStyles } from './metaStyles';
import {
  computeRunMetricsView,
  type RunResultSummary,
  type RunUnlockKind,
} from './metaUiViewModel';
import { createEl } from './styles';

export interface RunResultUICallbacks {
  readonly onPlayAgain?: (summary: RunResultSummary) => void;
  readonly onReturnToWalkerSelect?: () => void;
}

const UNLOCK_KIND_LABELS: Readonly<Record<RunUnlockKind, string>> = {
  achievement: '成就达成',
  walker: '新行者解锁',
  wick: '新灯芯解锁',
  weapon: '新兵刃解锁',
};

const WEAPON_NAMES: Readonly<Record<WeaponId, string>> = Object.fromEntries(
  SHOP_WEAPON_CATALOG.map((w) => [w.id, w.name]),
) as Readonly<Record<WeaponId, string>>;

/**
 * 胜利 / 陨落水墨卷轴结算与构筑复盘界面（纯 DOM API 安全构建）：
 * - 展示通关/陨落印章、6 项关键对局指标（含燃尽率 <25% 节奏健康评估）
 * - 展示本次新解锁成就/行者/灯芯/武器庆贺条
 * - 嵌入 5 槽灯芯构筑快照 + 门派共鸣 + 武器 + 升级诀谱
 */
export class RunResultUI {
  private backdropEl: HTMLDivElement | null = null;
  private shellEl: HTMLDivElement | null = null;
  private wickBar = new WickBarUI();
  private readonly callbacks: RunResultUICallbacks;

  constructor(callbacks: RunResultUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectMetaUiStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', 'iw-meta-backdrop');
    const shell = createEl(doc, 'div', 'iw-panel iw-result-shell');
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.shellEl = shell;
  }

  update(summary: RunResultSummary): void {
    if (!this.shellEl) return;
    const doc = this.shellEl.ownerDocument;
    this.wickBar.destroy();
    this.shellEl.replaceChildren();

    const metrics = computeRunMetricsView(summary);
    const walker = WALKERS_BY_ID[summary.walkerId];

    // 1. 宣纸墨印横幅
    const banner = createEl(
      doc,
      'div',
      `iw-result-banner${summary.victory ? ' is-victory' : ''}`,
    );
    banner.append(
      createEl(doc, 'div', 'iw-result-stamp', metrics.outcomeStamp),
      createEl(doc, 'div', 'iw-result-sub', metrics.outcomeSubtitle),
    );

    const metaStrip = createEl(doc, 'div', 'iw-result-meta-strip');
    metaStrip.append(
      createEl(doc, 'span', 'iw-result-chip', `行者 · ${walker.name}`),
      createEl(doc, 'span', 'iw-result-chip', `灯阶 ${summary.lampRank}`),
      createEl(doc, 'span', 'iw-result-chip', `种子 ${summary.seed}`),
    );
    if (summary.isDailyChallenge) {
      metaStrip.appendChild(createEl(doc, 'span', 'iw-result-chip', '每日挑战'));
    }
    banner.appendChild(metaStrip);
    this.shellEl.appendChild(banner);

    // 2. 新解锁庆贺条
    if (summary.newUnlocks.length > 0) {
      const unlockBox = createEl(doc, 'div', 'iw-unlock-banner');
      unlockBox.appendChild(
        createEl(
          doc,
          'div',
          'iw-sb-h3',
          `✦ 本局新解锁收获（+${summary.newUnlocks.length}）`,
        ),
      );
      const unlockList = createEl(doc, 'div', 'iw-unlock-list');
      for (const reward of summary.newUnlocks) {
        const item = createEl(doc, 'div', 'iw-unlock-item');
        const head = createEl(doc, 'div');
        head.style.display = 'flex';
        head.style.justifyContent = 'space-between';
        head.style.gap = '6px';
        head.append(
          createEl(doc, 'strong', undefined, reward.name),
          createEl(doc, 'span', 'iw-tip-pill', UNLOCK_KIND_LABELS[reward.kind]),
        );
        const desc = createEl(doc, 'div', undefined, reward.description);
        desc.style.fontSize = '11px';
        desc.style.color = '#B8AC97';
        item.append(head, desc);
        unlockList.appendChild(item);
      }
      unlockBox.appendChild(unlockList);
      this.shellEl.appendChild(unlockBox);
    }

    // 3. 关键对局数据（6 格 tabular-nums）
    const metricsGrid = createEl(doc, 'div', 'iw-metrics-grid');
    const addMetric = (label: string, value: string, note?: string, warn = false) => {
      const card = createEl(doc, 'div', 'iw-metric-card');
      card.append(
        createEl(doc, 'span', 'iw-metric-label', label),
        createEl(doc, 'span', 'iw-metric-value', value),
      );
      if (note) {
        card.appendChild(createEl(doc, 'span', `iw-metric-note${warn ? ' is-warn' : ''}`, note));
      }
      metricsGrid.appendChild(card);
    };

    addMetric('进度夜数', metrics.nightProgressText, `历时 ${metrics.durationText}`);
    addMetric('总施放次数', `${summary.totalCasts} 次`, `夜均 ${metrics.avgCastsPerNightText}`);
    addMetric('最高单发分数', metrics.highestSingleScoreText, '筹码 × 倍率 峰值');
    addMetric(
      '满手燃尽占比',
      metrics.burnoutRateText,
      metrics.burnoutHealthy ? '节奏良好（< 25%）' : '偏高（建议加快出牌或配燃灰窑）',
      !metrics.burnoutHealthy,
    );
    addMetric('总斩墨数', metrics.totalKillsText, '全场击杀墨灵与灯魇');
    addMetric(
      '门派最高共鸣',
      metrics.sectResonances[0]?.activeTier?.label ?? '自由混搭',
      metrics.sectResonances.length > 0
        ? metrics.sectResonances.map((r) => r.progressLabel).join(' / ')
        : '无激活门派',
    );
    this.shellEl.appendChild(metricsGrid);

    // 4. 本局最终构筑复盘快照
    const buildGrid = createEl(doc, 'div', 'iw-result-build-grid');

    const leftSnap = createEl(doc, 'div', 'iw-overview-block');
    leftSnap.appendChild(createEl(doc, 'div', 'iw-sb-h3', '最终 5 槽灯芯构筑（左 → 右）'));
    const wickMount = createEl(doc, 'div');
    wickMount.style.overflowX = 'auto';
    leftSnap.appendChild(wickMount);
    this.wickBar.mount(wickMount);
    this.wickBar.update({
      wicks: summary.wicks,
      reorderEnabled: false,
      inline: true,
    });

    if (summary.wicks.length > 0) {
      const wickSummaryList = createEl(doc, 'div', 'iw-drawer-list');
      summary.wicks.forEach((w, idx) => {
        const def = WICKS_BY_ID[w.id];
        const row = createEl(doc, 'div', 'iw-drawer-row');
        row.append(
          createEl(doc, 'span', undefined, `#${idx + 1} ${def?.name ?? w.id}${w.stacks > 0 ? ` (×${w.stacks})` : ''}`),
          createEl(doc, 'span', 'iw-drawer-row-muted', def?.shortEffect ?? ''),
        );
        wickSummaryList.appendChild(row);
      });
      leftSnap.appendChild(wickSummaryList);
    }

    const rightSnap = createEl(doc, 'div', 'iw-overview-block');
    rightSnap.appendChild(createEl(doc, 'div', 'iw-sb-h3', '兵刃与高级诀谱'));

    const wpWrap = createEl(doc, 'div', 'iw-service-row');
    if (summary.weapons.length === 0) {
      wpWrap.appendChild(createEl(doc, 'span', 'iw-drawer-row-muted', '无装备兵刃'));
    } else {
      for (const wp of summary.weapons) {
        wpWrap.appendChild(
          createEl(doc, 'span', 'iw-tip-pill', `${WEAPON_NAMES[wp.id] ?? wp.id} T${wp.tier}`),
        );
      }
    }
    rightSnap.appendChild(wpWrap);

    const manualList = createEl(doc, 'div', 'iw-drawer-list');
    if (metrics.upgradedManuals.length === 0) {
      manualList.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', '所有诀谱均为 Lv.1'));
    } else {
      for (const m of metrics.upgradedManuals) {
        const row = createEl(doc, 'div', 'iw-drawer-row');
        row.append(
          createEl(doc, 'span', undefined, `${m.name} Lv.${m.level}`),
          createEl(doc, 'span', 'iw-drawer-row-muted', `基础 ${m.baseText}`),
        );
        manualList.appendChild(row);
      }
    }
    rightSnap.appendChild(manualList);

    buildGrid.append(leftSnap, rightSnap);
    this.shellEl.appendChild(buildGrid);

    // 5. 底部操作按钮
    const actions = createEl(doc, 'div', 'iw-result-actions');
    const replayBtn = createEl(doc, 'button', 'iw-primary-cta', '原阵再来一局');
    replayBtn.type = 'button';
    replayBtn.addEventListener('click', () => this.callbacks.onPlayAgain?.(summary));

    const backBtn = createEl(doc, 'button', 'iw-btn-ghost', '返回重选行者');
    backBtn.type = 'button';
    backBtn.style.padding = '10px 18px';
    backBtn.style.fontSize = '14px';
    backBtn.addEventListener('click', () => this.callbacks.onReturnToWalkerSelect?.());

    actions.append(replayBtn, backBtn);
    this.shellEl.appendChild(actions);
  }

  destroy(): void {
    this.wickBar.destroy();
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.shellEl = null;
  }
}
