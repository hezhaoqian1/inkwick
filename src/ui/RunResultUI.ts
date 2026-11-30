import { WALKERS_BY_ID, WICKS_BY_ID } from '../data';
import { WickBarUI } from './WickBarUI';
import { injectMetaUiStyles } from './metaStyles';
import {
  computeRunMetricsView,
  formatOwnedItemTooltip,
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

    // 2–4. 可滚动主体区（固定顶部横幅与底部操作按钮，保证 720p 下「再来一局」恒在屏内）
    const bodyEl = createEl(doc, 'div', 'iw-result-body');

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
        desc.style.fontSize = '10.5px';
        desc.style.color = '#B8AC97';
        item.append(head, desc);
        unlockList.appendChild(item);
      }
      unlockBox.appendChild(unlockList);
      bodyEl.appendChild(unlockBox);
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
    bodyEl.appendChild(metricsGrid);

    // 4. 本局最终构筑复盘快照
    const buildGrid = createEl(doc, 'div', 'iw-result-build-grid');

    const leftSnap = createEl(doc, 'div', 'iw-overview-block');
    leftSnap.appendChild(createEl(doc, 'div', 'iw-sb-h3', '最终 5 槽灯芯构筑（左 → 右）'));
    const wickMount = createEl(doc, 'div');
    wickMount.style.width = '100%';
    wickMount.style.overflow = 'visible';
    leftSnap.appendChild(wickMount);
    this.wickBar.mount(wickMount);
    this.wickBar.update({
      wicks: summary.wicks,
      reorderEnabled: false,
      inline: true,
    });

    if (summary.wicks.length > 0) {
      const wickSummaryList = createEl(doc, 'div', 'iw-result-wick-notes');
      summary.wicks.forEach((w, idx) => {
        const def = WICKS_BY_ID[w.id];
        const row = createEl(doc, 'div', 'iw-result-wick-note-row');
        row.title = def ? `#${idx + 1} ${def.name}：${def.shortEffect}` : w.id;
        row.append(
          createEl(doc, 'span', undefined, `#${idx + 1} ${def?.name ?? w.id}${w.stacks > 0 ? ` (×${w.stacks})` : ''}`),
          createEl(doc, 'span', undefined, def?.shortEffect ?? ''),
        );
        wickSummaryList.appendChild(row);
      });
      leftSnap.appendChild(wickSummaryList);
    }

    const rightSnap = createEl(doc, 'div', 'iw-overview-block');
    rightSnap.appendChild(createEl(doc, 'div', 'iw-sb-h3', '兵刃、器物与高级诀谱'));

    const wpWrap = createEl(doc, 'div', 'iw-service-row');
    if (metrics.weaponSnapshots.length === 0) {
      wpWrap.appendChild(createEl(doc, 'span', 'iw-drawer-row-muted', '无装备兵刃'));
    } else {
      for (const wp of metrics.weaponSnapshots) {
        const pill = createEl(doc, 'span', `iw-weapon-tier-pill is-tier-${wp.tier}`);
        pill.style.setProperty('--wp-c', wp.accentColor);
        pill.title = wp.tooltipText;
        pill.append(
          createEl(doc, 'span', undefined, wp.name),
          createEl(doc, 'span', 'iw-weapon-tier-badge', `T${wp.tier}`),
          createEl(doc, 'span', 'iw-weapon-tier-meta', wp.statSummary),
        );
        wpWrap.appendChild(pill);
      }
    }
    rightSnap.appendChild(wpWrap);

    if (metrics.ownedItems.length > 0) {
      rightSnap.appendChild(
        createEl(doc, 'div', 'iw-overview-subtitle', `已持夜市器物（${metrics.totalOwnedItemsCount} 件）`),
      );
      const ownedWrap = createEl(doc, 'div', 'iw-owned-items-wrap');
      for (const entry of metrics.ownedItems) {
        const pill = createEl(
          doc,
          'span',
          `iw-owned-item-pill${entry.rarity === 'legendary' ? ' is-legendary' : ''}`,
          entry.count > 1 ? `${entry.name} ×${entry.count}` : entry.name,
        );
        pill.style.setProperty('--item-accent', entry.accentColor);
        pill.title = formatOwnedItemTooltip(entry);
        ownedWrap.appendChild(pill);
      }
      rightSnap.appendChild(ownedWrap);
    }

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
    bodyEl.appendChild(buildGrid);
    this.shellEl.appendChild(bodyEl);

    // 5. 底部操作按钮（固定底栏，720p 下恒可见）
    const actions = createEl(doc, 'div', 'iw-result-actions');
    const replayBtn = createEl(doc, 'button', 'iw-primary-cta', '原阵再来一局');
    replayBtn.type = 'button';
    replayBtn.addEventListener('click', () => this.callbacks.onPlayAgain?.(summary));

    const backBtn = createEl(doc, 'button', 'iw-btn-ghost', '返回重选行者');
    backBtn.type = 'button';
    backBtn.style.padding = '7px 16px';
    backBtn.style.fontSize = '13px';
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
