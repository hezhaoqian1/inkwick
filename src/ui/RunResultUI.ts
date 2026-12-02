import { WALKERS_BY_ID, WICKS_BY_ID } from '../data';
import { normalizeArenaMapId } from '../sim/combat';
import { loadMetaSave } from '../sim/meta';
import type { CodexTabId } from './codexViewModel';
import { WickBarUI } from './WickBarUI';
import { injectMetaUiStyles } from './metaStyles';
import {
  computeRunMetricsView,
  formatArenaMapName,
  formatOwnedItemTooltip,
  getArenaMapTooltip,
  type RunResultSummary,
  type RunUnlockKind,
} from './metaUiViewModel';
import { createEl } from './styles';

export interface RunResultUICallbacks {
  readonly onPlayAgain?: (summary: RunResultSummary) => void;
  readonly onReturnToWalkerSelect?: () => void;
  /** 可选一键打开「墨烛图鉴」查看全部成就与 6 种元素融合配方 */
  readonly onOpenCodex?: (initialTab?: CodexTabId) => void;
}

const UNLOCK_KIND_LABELS: Readonly<Record<RunUnlockKind, string>> = {
  achievement: '成就达成',
  walker: '新行者解锁',
  wick: '新灯芯解锁',
  weapon: '新兵刃解锁',
  deck: '新起始牌组解锁',
};

const COLLAPSED_UNLOCK_VISIBLE_COUNT = 4;

/**
 * 胜利 / 陨落水墨卷轴结算与构筑复盘界面（纯 DOM API 安全构建）：
 * - 展示通关/陨落印章、6 项关键对局指标（含燃尽率 <25% 节奏健康评估）
 * - 展示本次新解锁成就/行者/灯芯/武器庆贺条（>4 项时默认折叠至前 4 项可一键展开，保证 720p 下核心战绩恒在首屏折线内）
 * - 嵌入 5 槽灯芯构筑快照 + 门派共鸣 + 武器 + 升级诀谱，并在内容可滚动时展示明确滚动引导
 */
export class RunResultUI {
  private backdropEl: HTMLDivElement | null = null;
  private shellEl: HTMLDivElement | null = null;
  private bodyEl: HTMLDivElement | null = null;
  private scrollHintEl: HTMLButtonElement | null = null;
  private bodyScrollHandler: (() => void) | null = null;
  private scrollCheckRafId: number | null = null;
  private wickBar = new WickBarUI();
  private readonly callbacks: RunResultUICallbacks;

  constructor(callbacks: RunResultUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  private detachBodyScrollWatcher(): void {
    if (this.scrollCheckRafId !== null) {
      const win = this.shellEl?.ownerDocument.defaultView;
      win?.cancelAnimationFrame?.(this.scrollCheckRafId);
      this.scrollCheckRafId = null;
    }
    if (this.bodyEl && this.bodyScrollHandler) {
      this.bodyEl.removeEventListener?.('scroll', this.bodyScrollHandler);
    }
    this.bodyScrollHandler = null;
    this.bodyEl = null;
    this.scrollHintEl = null;
  }

  private syncScrollHintVisibility(): void {
    const body = this.bodyEl;
    const hint = this.scrollHintEl;
    if (!body || !hint) return;
    const scrollH = body.scrollHeight ?? 0;
    const clientH = body.clientHeight ?? 0;
    const scrollTop = body.scrollTop ?? 0;
    const hasMoreBelow = scrollH > clientH + 6 && scrollTop + clientH < scrollH - 12;
    hint.classList.toggle('is-visible', hasMoreBelow);
    hint.style.display = hasMoreBelow ? 'flex' : 'none';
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
    this.detachBodyScrollWatcher();
    this.wickBar.destroy();
    this.shellEl.replaceChildren();

    let enrichedSummary = summary;
    if (summary.unlockedAchievementIds === undefined || summary.lifetimeStats === undefined) {
      let storage: Storage | null = null;
      try {
        storage = doc.defaultView?.localStorage ?? null;
      } catch {
        storage = null;
      }
      if (storage) {
        const readOnlyStorage = {
          getItem: (key: string) => storage!.getItem(key),
          setItem: () => undefined,
          removeItem: () => undefined,
        };
        const persisted = loadMetaSave(readOnlyStorage).data;
        enrichedSummary = {
          ...summary,
          unlockedAchievementIds:
            summary.unlockedAchievementIds ?? persisted.unlockedAchievements,
          lifetimeStats: summary.lifetimeStats ?? persisted.lifetimeStats,
        };
      }
    }

    const metrics = computeRunMetricsView(enrichedSummary);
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
    metaStrip.appendChild(createEl(doc, 'span', 'iw-result-chip', `行者 · ${walker.name}`));
    if (summary.arenaMapId !== undefined) {
      const normalizedMapId = normalizeArenaMapId(summary.arenaMapId);
      const mapChip = createEl(
        doc,
        'span',
        `iw-result-chip${normalizedMapId === 'winding_pavilion' ? ' is-map-featured' : ''}`,
        `斗场 · ${formatArenaMapName(normalizedMapId)}`,
      );
      mapChip.title = getArenaMapTooltip(normalizedMapId);
      metaStrip.appendChild(mapChip);
    }
    metaStrip.append(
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

    // 2. 新解锁庆贺条（>4 项时默认折叠至前 4 项并提供展开/收起按钮，确保 720p 下核心战绩 6 格恒在首屏折线之上）
    if (summary.newUnlocks.length > 0) {
      const unlockBox = createEl(doc, 'div', 'iw-unlock-banner');
      const totalUnlocks = summary.newUnlocks.length;
      const canCollapse = totalUnlocks > COLLAPSED_UNLOCK_VISIBLE_COUNT;
      let expanded = !canCollapse;

      const unlockHead = createEl(doc, 'div', 'iw-unlock-head');
      unlockHead.appendChild(
        createEl(
          doc,
          'div',
          'iw-sb-h3',
          `✦ 本局新解锁收获（+${totalUnlocks}）`,
        ),
      );
      const unlockList = createEl(
        doc,
        'div',
        `iw-unlock-list${canCollapse ? ' is-compact' : ''}`,
      );

      const renderUnlockItems = () => {
        unlockList.replaceChildren();
        const visibleRewards = expanded
          ? summary.newUnlocks
          : summary.newUnlocks.slice(0, COLLAPSED_UNLOCK_VISIBLE_COUNT);
        for (const reward of visibleRewards) {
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
      };

      if (canCollapse) {
        const toggleBtn = createEl(
          doc,
          'button',
          'iw-btn-ghost iw-unlock-toggle-btn',
          `展开全部 ${totalUnlocks} 项 ▾`,
        );
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => {
          expanded = !expanded;
          toggleBtn.textContent = expanded
            ? `收起至前 ${COLLAPSED_UNLOCK_VISIBLE_COUNT} 项 ▴`
            : `展开全部 ${totalUnlocks} 项 ▾`;
          renderUnlockItems();
          this.syncScrollHintVisibility();
        });
        unlockHead.appendChild(toggleBtn);
      }

      renderUnlockItems();
      unlockBox.append(unlockHead, unlockList);
      bodyEl.appendChild(unlockBox);
    }

    // 2.5 下局可冲刺解锁（最多 2–3 条最接近达成的未解锁目标，拉动「再来一局」）
    if (metrics.nextUnlockGoals.length > 0) {
      const goalsBox = createEl(doc, 'div', 'iw-next-goals-card');
      const goalsHead = createEl(doc, 'div', 'iw-next-goals-head');
      goalsHead.appendChild(
        createEl(
          doc,
          'div',
          'iw-sb-h3',
          `✦ 下局可冲刺解锁（最接近的 ${metrics.nextUnlockGoals.length} 项）`,
        ),
      );
      if (this.callbacks.onOpenCodex) {
        const codexLink = createEl(
          doc,
          'button',
          'iw-btn-ghost iw-next-goals-codex-btn',
          '查融合与成就图鉴 [C]',
        );
        codexLink.type = 'button';
        codexLink.addEventListener('click', () => {
          codexLink.blur?.();
          this.callbacks.onOpenCodex?.('achievements');
        });
        goalsHead.appendChild(codexLink);
      }
      goalsBox.appendChild(goalsHead);

      const colsClass =
        metrics.nextUnlockGoals.length === 1
          ? 'is-cols-1'
          : metrics.nextUnlockGoals.length === 2
            ? 'is-cols-2'
            : 'is-cols-3';
      const goalsGrid = createEl(doc, 'div', `iw-next-goals-grid ${colsClass}`);
      for (const goal of metrics.nextUnlockGoals) {
        const card = createEl(doc, 'div', 'iw-next-goal-item');
        const topRow = createEl(doc, 'div', 'iw-next-goal-top');
        topRow.appendChild(createEl(doc, 'span', 'iw-next-goal-title', goal.rewardTitle));
        if (goal.isCrossRun) {
          topRow.appendChild(createEl(doc, 'span', 'iw-next-goal-cross-tag', '跨局累计'));
        }
        const metaRow = createEl(doc, 'div', 'iw-next-goal-meta');
        metaRow.append(
          createEl(doc, 'span', 'iw-next-goal-ach', goal.achievementName),
          createEl(doc, 'span', 'iw-next-goal-progress', goal.progressText),
        );
        const barTrack = createEl(doc, 'div', 'iw-next-goal-bar');
        const barFill = createEl(doc, 'div', 'iw-next-goal-bar-fill');
        barFill.style.transform = `scaleX(${Math.max(0.03, Math.min(0.99, goal.progressRatio))})`;
        barTrack.appendChild(barFill);

        const hintEl = createEl(doc, 'div', 'iw-next-goal-hint', goal.remainingHint);
        card.append(topRow, metaRow, barTrack, hintEl);
        goalsGrid.appendChild(card);
      }
      goalsBox.appendChild(goalsGrid);
      bodyEl.appendChild(goalsBox);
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
    addMetric('总施放次数', metrics.totalCastsText, `夜均 ${metrics.avgCastsPerNightText}`);
    addMetric('最高单发分数', metrics.highestSingleScoreText, '筹码 × 倍率 峰值');
    const burnoutNote = metrics.burnoutHealthy
      ? '节奏良好（< 25%）'
      : metrics.burnoutSynergyActive
        ? '主动燃尽流（已配燃尽灯芯）'
        : '偏高（建议加快出牌或配燃灰窑）';
    addMetric(
      '满手燃尽占比',
      metrics.burnoutRateText,
      burnoutNote,
      !metrics.burnoutHealthy && !metrics.burnoutSynergyActive,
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

    // 3.5 本局复盘诊断与下局突破建议（败局 1–2 条最尖锐可执行建议，胜局给制胜构筑评语）
    if (metrics.diagnosisTips.length > 0) {
      const diagBox = createEl(
        doc,
        'div',
        `iw-result-diagnosis${summary.victory ? ' is-victory' : ''}`,
      );
      diagBox.appendChild(
        createEl(
          doc,
          'div',
          'iw-sb-h3',
          summary.victory ? '✦ 本局构筑评语' : '✦ 本局复盘 · 下局突破建议',
        ),
      );
      const diagList = createEl(doc, 'div', 'iw-result-diag-list');
      for (const tip of metrics.diagnosisTips) {
        const row = createEl(doc, 'div', 'iw-result-diag-item');
        row.append(
          createEl(doc, 'span', 'iw-result-diag-badge', tip.badge),
          createEl(doc, 'span', 'iw-result-diag-text', tip.text),
        );
        diagList.appendChild(row);
      }
      diagBox.appendChild(diagList);
      bodyEl.appendChild(diagBox);
    }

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

    // 4.5 溢出滚动引导（仅在 720p 等屏高下主体区下方仍有未展示构筑时显现，滑到底自动隐去）
    const scrollHintBtn = createEl(
      doc,
      'button',
      'iw-result-scroll-hint',
      '↓ 向下滚动查看完整构筑复盘',
    );
    scrollHintBtn.type = 'button';
    scrollHintBtn.style.display = 'none';
    scrollHintBtn.addEventListener('click', () => {
      const step = Math.max(180, Math.round((bodyEl.clientHeight || 240) * 0.75));
      if (typeof bodyEl.scrollBy === 'function') {
        bodyEl.scrollBy({ top: step, behavior: 'smooth' });
      } else {
        bodyEl.scrollTop = (bodyEl.scrollTop ?? 0) + step;
      }
      this.syncScrollHintVisibility();
    });
    this.shellEl.appendChild(scrollHintBtn);

    this.bodyEl = bodyEl;
    this.scrollHintEl = scrollHintBtn;
    this.bodyScrollHandler = () => this.syncScrollHintVisibility();
    bodyEl.addEventListener?.('scroll', this.bodyScrollHandler, { passive: true });
    this.syncScrollHintVisibility();
    const win = doc.defaultView;
    if (win && typeof win.requestAnimationFrame === 'function') {
      this.scrollCheckRafId = win.requestAnimationFrame(() => {
        this.scrollCheckRafId = null;
        this.syncScrollHintVisibility();
      });
    }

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
    this.detachBodyScrollWatcher();
    this.wickBar.destroy();
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.shellEl = null;
  }
}
