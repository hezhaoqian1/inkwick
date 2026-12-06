import {
  DEFAULT_STARTER_DECK_ID,
  STARTER_DECKS_BY_ID,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  type StarterDeckId,
} from '../data';
import { DEFAULT_ARENA_MAP_ID, normalizeArenaMapId } from '../sim/combat';
import type { ArenaMapId, WalkerId } from '../sim/contracts';
import {
  DEFAULT_LAMP_RANK_MODIFIERS,
  MAX_LAMP_RANK,
  MIN_LAMP_RANK,
  buildArenaMapSelectOptions,
  buildStarterDeckSelectCards,
  buildWalkerSelectCards,
  clampLampRank,
  formatArenaMapName,
  getCumulativeLampModifiers,
  getExclusiveWicksForWalker,
  normalizeSeedInput,
  parseRunShareImport,
  resolveRunShareImport,
  type DailyChallengeViewInfo,
  type LampRankModifierInfo,
  type RunStartMode,
} from './metaUiViewModel';
import { injectMetaUiStyles } from './metaStyles';
import {
  createEl,
  createIconSpan,
  renderArenaMapSvg,
  renderElementSvg,
  renderFormationSvg,
  renderLanternSvg,
} from './styles';

export interface WalkerSelectUIState {
  readonly unlockedWalkerIds: ReadonlySet<WalkerId>;
  /** 可选已解锁起始牌组集合（缺省时仅解锁默认「素纸全帙」） */
  readonly unlockedDeckIds?: ReadonlySet<StarterDeckId>;
  readonly highestClearedLampByWalker: Readonly<Partial<Record<WalkerId, number>>>;
  readonly lampRankModifiers?: readonly LampRankModifierInfo[];
  readonly dailyChallenge?: DailyChallengeViewInfo | null;
  readonly initialWalkerId?: WalkerId;
  readonly initialDeckId?: StarterDeckId;
  /** 可选初始斗场地图 ID（缺省为 `'courtyard'` 宣纸古庭） */
  readonly initialArenaMapId?: ArenaMapId;
  readonly initialMode?: RunStartMode;
  readonly initialLampRank?: number;
  readonly initialSeed?: string;
}

export interface RunStartPayload {
  readonly mode: RunStartMode;
  readonly walkerId: WalkerId;
  /** 选定的起始牌组（标准局透传已解锁选择，每日挑战固定 `'standard_40'`） */
  readonly starterDeckId?: StarterDeckId;
  /** 选定的斗场地图（标准局透传 ALL_ARENA_MAP_IDS 任一地图，每日挑战固定 `'courtyard'`） */
  readonly arenaMapId?: ArenaMapId;
  readonly lampRank: number;
  /** null 表示随机种子；每日挑战时自动填入 dailyChallenge.seed */
  readonly customSeed: string | null;
  readonly dailyChallengeDateUtc?: string;
}

export interface WalkerSelectUICallbacks {
  readonly onStartRun?: (payload: RunStartPayload) => void;
  readonly onOpenCodex?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onClose?: () => void;
  /** 可选自定义剪贴板读取回调（用于测试或宿主接管「粘贴战报/种子」） */
  readonly onReadClipboardText?: () => string | null | Promise<string | null>;
  /** 可选自定义剪贴板写入回调（用于测试或宿主接管每日挑战种子复制） */
  readonly onCopyText?: (text: string) => boolean | Promise<boolean>;
}

/**
 * 7 行者开局 + 灯阶 1–10 + 自定义种子 / 每日挑战选择界面（纯 DOM API 安全构建）：
 * - 严格遵守 ART_UI_DIRECTION.md 色板与零危色装饰规范
 * - 清晰展示 7 位原创行者正向加成、核心代价、武器槽数、专属灯芯池与解锁条件
 * - 支持灯阶 1–10 累计挑战词条查阅、自定义种子输入与每日挑战全貌展示
 */
export class WalkerSelectUI {
  private backdropEl: HTMLDivElement | null = null;
  private modeTabsEl: HTMLDivElement | null = null;
  private walkerGridEl: HTMLDivElement | null = null;
  private walkerScrollHintEl: HTMLButtonElement | null = null;
  private configPanelEl: HTMLDivElement | null = null;
  private seedInputEl: HTMLInputElement | null = null;

  private walkerGridScrollHandler: (() => void) | null = null;
  private windowResizeHandler: (() => void) | null = null;
  private walkerGridResizeObserver: ResizeObserver | null = null;
  private scrollCheckRafId: number | null = null;
  private dailySeedTimerId: ReturnType<typeof setTimeout> | null = null;
  private renderVersion = 0;

  private mode: RunStartMode = 'standard';
  private selectedWalkerId: WalkerId = 'lantern_bearer';
  private selectedDeckId: StarterDeckId = DEFAULT_STARTER_DECK_ID;
  private selectedArenaMapId: ArenaMapId = DEFAULT_ARENA_MAP_ID;
  private selectedLampRank = MIN_LAMP_RANK;
  private seedInputValue = '';
  private seedFeedback: {
    readonly text: string;
    readonly tone: 'success' | 'partial' | 'hint';
  } | null = null;
  private lastState: WalkerSelectUIState | null = null;

  private readonly callbacks: WalkerSelectUICallbacks;

  constructor(callbacks: WalkerSelectUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  private clearDailySeedTimer(): void {
    if (this.dailySeedTimerId === null) return;
    const win = this.backdropEl?.ownerDocument?.defaultView ?? null;
    if (win && typeof win.clearTimeout === 'function') {
      win.clearTimeout(this.dailySeedTimerId);
    } else {
      clearTimeout(this.dailySeedTimerId);
    }
    this.dailySeedTimerId = null;
  }

  private async tryReadClipboardText(doc: Document): Promise<string | null> {
    if (this.callbacks.onReadClipboardText) {
      try {
        const val = await this.callbacks.onReadClipboardText();
        return typeof val === 'string' ? val : null;
      } catch {
        return null;
      }
    }
    const clipboard = doc.defaultView?.navigator?.clipboard;
    if (clipboard && typeof clipboard.readText === 'function') {
      try {
        const val = await clipboard.readText();
        return typeof val === 'string' ? val : null;
      } catch {
        return null;
      }
    }
    return null;
  }

  private async tryCopyText(doc: Document, text: string): Promise<boolean> {
    if (this.callbacks.onCopyText) {
      try {
        return Boolean(await this.callbacks.onCopyText(text));
      } catch {
        return false;
      }
    }
    const clipboard = doc.defaultView?.navigator?.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(text);
        return true;
      } catch {
        // 降级 execCommand
      }
    }
    const body = doc.body;
    if (body && typeof doc.execCommand === 'function') {
      const ta = createEl(doc, 'textarea');
      ta.value = text;
      ta.setAttribute?.('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      ta.style.opacity = '0';
      body.appendChild(ta);
      try {
        ta.focus?.();
        ta.select?.();
        return Boolean(doc.execCommand('copy'));
      } catch {
        return false;
      } finally {
        ta.remove();
      }
    }
    return false;
  }

  private applyPastedShareOrSeed(raw: string, allowPlainSeedFallback: boolean): boolean {
    if (!this.lastState) return false;
    const parsed = parseRunShareImport(raw);
    if (parsed !== null) {
      const resolved = resolveRunShareImport(parsed, {
        unlockedWalkerIds: this.lastState.unlockedWalkerIds,
        highestClearedLampByWalker: this.lastState.highestClearedLampByWalker,
        currentWalkerId: this.selectedWalkerId,
        currentArenaMapId: this.selectedArenaMapId,
        currentLampRank: this.selectedLampRank,
        currentSeed: this.seedInputValue,
      });
      this.selectedWalkerId = resolved.walkerId;
      this.selectedArenaMapId = resolved.arenaMapId;
      this.selectedLampRank = resolved.lampRank;
      this.seedInputValue = resolved.seed;
      this.seedFeedback = {
        text: resolved.feedbackText,
        tone: resolved.tone,
      };
      this.render();
      return true;
    }
    if (allowPlainSeedFallback && !/[\r\n]/.test(raw.trim())) {
      const plainSeed = normalizeSeedInput(raw);
      if (plainSeed !== null) {
        this.seedInputValue = plainSeed;
        this.seedFeedback = {
          text: `✦ 已填入种子：${plainSeed}`,
          tone: 'success',
        };
        this.renderConfigPanel(this.lastState);
        return true;
      }
    }
    return false;
  }

  private detachWalkerGridScrollWatcher(): void {
    const win = this.walkerGridEl?.ownerDocument?.defaultView ?? null;
    if (this.scrollCheckRafId !== null) {
      win?.cancelAnimationFrame?.(this.scrollCheckRafId);
      this.scrollCheckRafId = null;
    }
    if (this.walkerGridEl && this.walkerGridScrollHandler) {
      this.walkerGridEl.removeEventListener?.('scroll', this.walkerGridScrollHandler);
    }
    if (win && this.windowResizeHandler) {
      win.removeEventListener?.('resize', this.windowResizeHandler);
    }
    if (this.walkerGridResizeObserver) {
      this.walkerGridResizeObserver.disconnect();
      this.walkerGridResizeObserver = null;
    }
    this.walkerGridScrollHandler = null;
    this.windowResizeHandler = null;
  }

  private syncWalkerGridScrollHint(): void {
    const grid = this.walkerGridEl;
    const hint = this.walkerScrollHintEl;
    if (!grid || !hint) return;
    const scrollH = grid.scrollHeight ?? 0;
    const clientH = grid.clientHeight ?? 0;
    const scrollTop = grid.scrollTop ?? 0;
    const hasMoreBelow = scrollH > clientH + 6 && scrollTop + clientH < scrollH - 6;
    hint.classList.toggle('is-visible', hasMoreBelow);
    hint.style.display = hasMoreBelow ? 'flex' : 'none';
  }

  private scheduleWalkerGridScrollCheck(): void {
    this.syncWalkerGridScrollHint();
    const win = this.walkerGridEl?.ownerDocument?.defaultView ?? null;
    if (!win || typeof win.requestAnimationFrame !== 'function') {
      return;
    }
    if (this.scrollCheckRafId !== null) {
      win.cancelAnimationFrame?.(this.scrollCheckRafId);
      this.scrollCheckRafId = null;
    }
    this.scrollCheckRafId = win.requestAnimationFrame(() => {
      this.scrollCheckRafId = null;
      this.syncWalkerGridScrollHint();
    });
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectMetaUiStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', 'iw-meta-backdrop');
    if (this.callbacks.onClose) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          this.callbacks.onClose?.();
        }
      });
    }
    const shell = createEl(doc, 'div', 'iw-panel iw-walker-shell');

    const header = createEl(doc, 'div', 'iw-meta-header');
    const titleWrap = createEl(doc, 'div');
    titleWrap.append(
      createEl(doc, 'div', 'iw-meta-title', '墨烛牌局 · 选定行者入夜'),
      createEl(
        doc,
        'div',
        'iw-meta-subtitle',
        '择一行者与灯阶，凭符牌、灯芯与走位活过二十夜。',
      ),
    );

    const rightControls = createEl(doc, 'div');
    rightControls.style.display = 'flex';
    rightControls.style.alignItems = 'center';
    rightControls.style.gap = '10px';

    const modeTabs = createEl(doc, 'div', 'iw-mode-tabs');
    rightControls.appendChild(modeTabs);

    if (this.callbacks.onOpenCodex) {
      const codexBtn = createEl(doc, 'button', 'iw-btn-ghost', '墨烛图鉴');
      codexBtn.type = 'button';
      codexBtn.addEventListener('click', () => this.callbacks.onOpenCodex?.());
      rightControls.appendChild(codexBtn);
    }

    if (this.callbacks.onOpenSettings) {
      const settingsBtn = createEl(doc, 'button', 'iw-btn-ghost', '设置');
      settingsBtn.type = 'button';
      settingsBtn.title = '游戏设置（音量 / 画质 / 减少屏幕震动）';
      settingsBtn.addEventListener('click', () => this.callbacks.onOpenSettings?.());
      rightControls.appendChild(settingsBtn);
    }

    if (this.callbacks.onClose) {
      const closeBtn = createEl(doc, 'button', 'iw-btn-ghost', '关闭 [Esc]');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => this.callbacks.onClose?.());
      rightControls.appendChild(closeBtn);
    }

    header.append(titleWrap, rightControls);

    const body = createEl(doc, 'div', 'iw-walker-body');
    const walkerGridCol = createEl(doc, 'div', 'iw-walker-grid-col');
    const walkerGrid = createEl(doc, 'div', 'iw-walker-grid');
    const scrollHintBtn = createEl(
      doc,
      'button',
      'iw-walker-grid-scroll-hint',
      '↓ 向下滚动查看全部行者',
    );
    scrollHintBtn.type = 'button';
    scrollHintBtn.setAttribute?.('aria-label', '向下滚动查看下方行者');
    scrollHintBtn.style.display = 'none';
    scrollHintBtn.addEventListener('click', () => {
      const step = Math.max(140, Math.round((walkerGrid.clientHeight || 220) * 0.65));
      if (typeof walkerGrid.scrollBy === 'function') {
        walkerGrid.scrollBy({ top: step, behavior: 'smooth' });
      } else {
        walkerGrid.scrollTop = (walkerGrid.scrollTop ?? 0) + step;
      }
      this.syncWalkerGridScrollHint();
    });
    walkerGridCol.append(walkerGrid, scrollHintBtn);

    const configPanel = createEl(doc, 'div', 'iw-config-panel');
    body.append(walkerGridCol, configPanel);

    shell.append(header, body);
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.modeTabsEl = modeTabs;
    this.walkerGridEl = walkerGrid;
    this.walkerScrollHintEl = scrollHintBtn;
    this.configPanelEl = configPanel;

    this.walkerGridScrollHandler = () => this.syncWalkerGridScrollHint();
    walkerGrid.addEventListener?.('scroll', this.walkerGridScrollHandler, { passive: true });

    const win = doc.defaultView;
    if (win) {
      this.windowResizeHandler = () => this.syncWalkerGridScrollHint();
      win.addEventListener?.('resize', this.windowResizeHandler, { passive: true });
      const ResizeObserverCtor = (
        win as Window & { ResizeObserver?: typeof ResizeObserver }
      ).ResizeObserver;
      if (typeof ResizeObserverCtor === 'function') {
        try {
          const ro = new ResizeObserverCtor(() => this.syncWalkerGridScrollHint());
          ro.observe(walkerGrid);
          this.walkerGridResizeObserver = ro;
        } catch {
          this.walkerGridResizeObserver = null;
        }
      }
    }
    this.scheduleWalkerGridScrollCheck();
  }

  update(state: WalkerSelectUIState): void {
    const isFirstInit = this.lastState === null;
    this.lastState = state;
    if (isFirstInit) {
      if (state.initialMode) this.mode = state.initialMode;
      if (state.initialWalkerId) this.selectedWalkerId = state.initialWalkerId;
      if (state.initialDeckId) this.selectedDeckId = state.initialDeckId;
      if (state.initialArenaMapId !== undefined) {
        this.selectedArenaMapId = normalizeArenaMapId(state.initialArenaMapId);
      }
      if (state.initialLampRank !== undefined) {
        this.selectedLampRank = clampLampRank(state.initialLampRank, MAX_LAMP_RANK);
      }
      if (state.initialSeed !== undefined) this.seedInputValue = state.initialSeed;
    }

    // 若当前选中牌组未在最新存档解锁池中，自动安全回退默认素纸全帙
    if (
      this.selectedDeckId !== DEFAULT_STARTER_DECK_ID &&
      !state.unlockedDeckIds?.has(this.selectedDeckId)
    ) {
      this.selectedDeckId = DEFAULT_STARTER_DECK_ID;
    }

    if (this.mode === 'daily' && !state.dailyChallenge) {
      this.mode = 'standard';
    }

    this.render();
  }

  private render(): void {
    if (!this.lastState || !this.modeTabsEl || !this.walkerGridEl || !this.configPanelEl) {
      return;
    }
    this.renderModeTabs(this.lastState);
    this.renderWalkerGrid(this.lastState);
    this.renderConfigPanel(this.lastState);
  }

  private renderModeTabs(state: WalkerSelectUIState): void {
    if (!this.modeTabsEl) return;
    const doc = this.modeTabsEl.ownerDocument;
    this.modeTabsEl.replaceChildren();

    const stdBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.mode === 'standard' ? ' is-active' : ''}`,
      '标准局 / 自定义种子',
    );
    stdBtn.type = 'button';
    stdBtn.addEventListener('click', () => {
      this.mode = 'standard';
      this.render();
    });

    const dailyBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.mode === 'daily' ? ' is-active' : ''}`,
      state.dailyChallenge ? `每日挑战 (${state.dailyChallenge.dateUtc})` : '每日挑战（未就绪）',
    );
    dailyBtn.type = 'button';
    dailyBtn.disabled = !state.dailyChallenge;
    dailyBtn.addEventListener('click', () => {
      if (!state.dailyChallenge) return;
      this.mode = 'daily';
      this.render();
    });

    this.modeTabsEl.append(stdBtn, dailyBtn);
  }

  private renderWalkerGrid(state: WalkerSelectUIState): void {
    if (!this.walkerGridEl) return;
    const doc = this.walkerGridEl.ownerDocument;
    this.walkerGridEl.replaceChildren();

    const effectiveSelectedId =
      this.mode === 'daily' && state.dailyChallenge
        ? state.dailyChallenge.walkerId
        : this.selectedWalkerId;

    const cards = buildWalkerSelectCards(
      state.unlockedWalkerIds,
      state.highestClearedLampByWalker,
      effectiveSelectedId,
    );

    const isDailyMode = this.mode === 'daily' && Boolean(state.dailyChallenge);

    for (const vm of cards) {
      const { walker } = vm;
      const card = createEl(doc, 'button', 'iw-walker-card');
      card.type = 'button';
      card.style.setProperty('--w-accent', walker.accentColor);
      if (isDailyMode) {
        if (vm.isSelected) {
          card.classList.add('is-selected', 'is-daily-featured');
        } else {
          card.classList.add('is-daily-inactive');
        }
        card.disabled = true;
      } else {
        if (vm.isSelected) card.classList.add('is-selected');
        if (!vm.unlocked) card.classList.add('is-locked');
      }

      const head = createEl(doc, 'div', 'iw-walker-card-head');
      const nameWrap = createEl(doc, 'div', 'iw-walker-name-wrap');
      const iconSvg =
        walker.id === 'formation_master'
          ? renderFormationSvg(19)
          : walker.signatureElement
            ? renderElementSvg(walker.signatureElement, 19)
            : renderLanternSvg(true, 19);
      nameWrap.append(
        createIconSpan(doc, iconSvg),
        createEl(doc, 'span', 'iw-walker-name', walker.name),
        createEl(doc, 'span', 'iw-walker-role', walker.roleTag),
      );

      const metaPills = createEl(doc, 'div', 'iw-walker-meta-pills');
      metaPills.appendChild(createEl(doc, 'span', 'iw-tip-pill', vm.weaponSlotsLabel));
      if (isDailyMode && vm.isSelected) {
        const dailyBadge = createEl(
          doc,
          'span',
          'iw-tip-pill',
          vm.unlocked ? '✦ 今日固定' : '✦ 今日限免',
        );
        dailyBadge.style.borderColor = '#F2B35B';
        dailyBadge.style.color = '#FFF2C8';
        metaPills.appendChild(dailyBadge);
      } else if (vm.highestClearedLampRank > 0) {
        metaPills.appendChild(
          createEl(doc, 'span', 'iw-tip-pill', `已通 ${vm.highestClearedLampRank} 阶`),
        );
      }
      head.append(nameWrap, metaPills);

      const traits = createEl(doc, 'div', 'iw-walker-traits');
      for (const p of walker.pros) {
        traits.appendChild(createEl(doc, 'div', 'iw-trait-pro', `+ ${p}`));
      }
      for (const c of walker.cons) {
        traits.appendChild(createEl(doc, 'div', 'iw-trait-con', `- ${c}`));
      }

      card.append(head, traits);

      if (isDailyMode && vm.isSelected) {
        card.appendChild(
          createEl(
            doc,
            'div',
            'iw-walker-daily-note',
            vm.unlocked
              ? '✦ 今日每日挑战固定出战行者'
              : '✦ 今日每日挑战限免出战（无需提前解锁）',
          ),
        );
      } else if (!vm.unlocked) {
        card.appendChild(createEl(doc, 'div', 'iw-walker-lock-note', `未解锁：${vm.unlockHint}`));
      } else {
        card.appendChild(createEl(doc, 'div', 'iw-walker-flavor', walker.flavor));
      }

      card.addEventListener('click', () => {
        this.selectedWalkerId = walker.id;
        this.selectedLampRank = clampLampRank(this.selectedLampRank, vm.maxSelectableLampRank);
        this.render();
      });

      this.walkerGridEl.appendChild(card);
    }

    if (this.walkerScrollHintEl) {
      this.walkerScrollHintEl.textContent = `↓ 向下滚动查看全部 ${cards.length} 位行者`;
    }
    this.scheduleWalkerGridScrollCheck();
  }

  private renderConfigPanel(state: WalkerSelectUIState): void {
    if (!this.configPanelEl) return;
    const doc = this.configPanelEl.ownerDocument;
    this.renderVersion += 1;
    const currentVersion = this.renderVersion;
    this.clearDailySeedTimer();
    this.seedInputEl = null;
    this.configPanelEl.replaceChildren();

    const modifiersCatalog = state.lampRankModifiers ?? DEFAULT_LAMP_RANK_MODIFIERS;

    if (this.mode === 'daily' && state.dailyChallenge) {
      const daily = state.dailyChallenge;
      const dailyWalker = WALKERS_BY_ID[daily.walkerId];
      const dailyWalkerLocked =
        daily.walkerId !== 'lantern_bearer' && !state.unlockedWalkerIds.has(daily.walkerId);
      const blessedWick = WICKS_BY_ID[daily.blessedWickId];

      const dailyCard = createEl(doc, 'div', 'iw-daily-card');
      const dTitle = createEl(doc, 'div', 'iw-sb-h3', `每日挑战 · UTC ${daily.dateUtc}`);
      dTitle.style.fontSize = '15px';
      const dailySeedRow = createEl(doc, 'div', 'iw-daily-seed-row iw-num');
      dailySeedRow.appendChild(
        createEl(doc, 'span', undefined, `固定灯阶：第 ${daily.lampRank} 阶 · `),
      );
      const dailySeedDefaultLabel = `种子 ${daily.seed} ⧉`;
      const dailySeedBtn = createEl(
        doc,
        'button',
        'iw-daily-seed-btn',
        dailySeedDefaultLabel,
      );
      dailySeedBtn.type = 'button';
      dailySeedBtn.dataset.action = 'copy-daily-seed';
      dailySeedBtn.title = '点击复制今日每日挑战种子';
      dailySeedBtn.addEventListener('click', () => {
        void this.tryCopyText(doc, daily.seed).then((copied) => {
          if (this.renderVersion !== currentVersion || !copied) return;
          dailySeedBtn.classList.add('is-copied');
          dailySeedBtn.textContent = '✓ 已复制今日种子';
          this.clearDailySeedTimer();
          const win = doc.defaultView;
          const setTimer =
            win && typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
          this.dailySeedTimerId = setTimer(() => {
            this.dailySeedTimerId = null;
            if (this.renderVersion !== currentVersion) return;
            dailySeedBtn.classList.remove('is-copied');
            dailySeedBtn.textContent = dailySeedDefaultLabel;
          }, 1800);
        });
      });
      dailySeedRow.appendChild(dailySeedBtn);

      dailyCard.append(
        dTitle,
        createEl(doc, 'div', undefined, `固定行者：${dailyWalker.name}（${dailyWalker.roleTag}）`),
        createEl(
          doc,
          'div',
          undefined,
          `固定牌组：素纸全帙（标准 40 张） · 斗场：${formatArenaMapName(DEFAULT_ARENA_MAP_ID)}`,
        ),
        dailySeedRow,
        createEl(
          doc,
          'div',
          undefined,
          `开局赐福灯芯：${blessedWick ? `${blessedWick.name}（${blessedWick.shortEffect}）` : daily.blessedWickId}`,
        ),
        createEl(
          doc,
          'div',
          undefined,
          `今日异象【${daily.anomalyTitle}】：${daily.anomalyDescription}`,
        ),
      );

      if (dailyWalkerLocked) {
        const freeTrialPill = createEl(doc, 'div', 'iw-tip-pill', '✦ 今日每日挑战限免出战');
        freeTrialPill.style.borderColor = '#F2B35B';
        freeTrialPill.style.color = '#FFF2C8';
        freeTrialPill.style.alignSelf = 'flex-start';
        dailyCard.appendChild(freeTrialPill);
      }

      const dailyExclusiveBox = this.buildExclusiveWicksBox(doc, daily.walkerId);
      if (dailyExclusiveBox) {
        dailyCard.appendChild(dailyExclusiveBox);
      }

      const firstScoreText =
        daily.firstRunScore !== null ? String(daily.firstRunScore) : '未完赛';
      const bestScoreText = daily.bestScore !== null ? String(daily.bestScore) : '—';
      const recordText = daily.attemptedToday
        ? `${daily.clearedToday ? '今日已破关' : '今日已尝试'} · 首局正式分 ${firstScoreText} ｜ 重玩最高分 ${bestScoreText}`
        : '今日尚未出战（全服同种子公平竞速 · 首局锁定正式分）';
      const recPill = createEl(doc, 'div', 'iw-tip-pill', recordText);
      recPill.style.borderColor = '#F2B35B';
      recPill.style.alignSelf = 'flex-start';
      dailyCard.appendChild(recPill);

      const lampHeader = createEl(doc, 'h3', 'iw-sb-h3', `今日灯阶累计挑战（1–${daily.lampRank} 阶）`);
      const lampList = this.buildLampModifierList(doc, daily.lampRank, modifiersCatalog);

      const startBtn = createEl(doc, 'button', 'iw-primary-cta', '承接今日奇局 · 出战 →');
      startBtn.type = 'button';
      startBtn.addEventListener('click', () => {
        this.callbacks.onStartRun?.({
          mode: 'daily',
          walkerId: daily.walkerId,
          starterDeckId: DEFAULT_STARTER_DECK_ID,
          arenaMapId: DEFAULT_ARENA_MAP_ID,
          lampRank: daily.lampRank,
          customSeed: daily.seed,
          dailyChallengeDateUtc: daily.dateUtc,
        });
      });

      this.configPanelEl.append(dailyCard, lampHeader, lampList, startBtn);
      return;
    }

    // 标准局配置区
    const cards = buildWalkerSelectCards(
      state.unlockedWalkerIds,
      state.highestClearedLampByWalker,
      this.selectedWalkerId,
    );
    const activeVm = cards.find((c) => c.walker.id === this.selectedWalkerId) ?? cards[0]!;
    const safeRank = clampLampRank(this.selectedLampRank, activeVm.maxSelectableLampRank);
    this.selectedLampRank = safeRank;

    const selectedHead = createEl(doc, 'div');
    const selectedTitle = createEl(
      doc,
      'div',
      undefined,
      `${activeVm.walker.name} · ${activeVm.walker.title}`,
    );
    selectedTitle.style.fontSize = '16px';
    selectedTitle.style.fontWeight = '900';
    selectedTitle.style.color = '#F2B35B';
    const selectedDesc = createEl(doc, 'div', undefined, activeVm.walker.description);
    selectedDesc.style.fontSize = '12px';
    selectedDesc.style.color = '#D8CEBC';
    selectedDesc.style.marginTop = '3px';
    selectedHead.append(selectedTitle, selectedDesc);
    const exclusiveWicksBox = this.buildExclusiveWicksBox(doc, activeVm.walker.id);
    if (exclusiveWicksBox) {
      selectedHead.appendChild(exclusiveWicksBox);
    }

    // 起始牌组选择器（标准 40 张 vs 成就解锁 32 张蜡印残帙）
    const deckCards = buildStarterDeckSelectCards(state.unlockedDeckIds, this.selectedDeckId);
    const activeDeckVm =
      deckCards.find((d) => d.deck.id === this.selectedDeckId && d.unlocked) ?? deckCards[0]!;
    this.selectedDeckId = activeDeckVm.deck.id;

    const deckTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `选择起始牌组（当前：${activeDeckVm.deck.name} · ${activeDeckVm.summaryChip}）`,
    );
    const deckGrid = createEl(doc, 'div', 'iw-deck-grid');
    for (const dvm of deckCards) {
      const btn = createEl(
        doc,
        'button',
        `iw-deck-card${dvm.isSelected ? ' is-selected' : ''}${!dvm.unlocked ? ' is-locked' : ''}`,
      );
      btn.type = 'button';
      btn.dataset.deckId = dvm.deck.id;
      btn.style.setProperty('--deck-accent', dvm.deck.accentColor);
      btn.disabled = !dvm.unlocked;
      btn.title = dvm.unlocked ? dvm.deck.description : dvm.unlockHint;

      const dHead = createEl(doc, 'div', 'iw-deck-card-head');
      dHead.append(
        createEl(doc, 'span', 'iw-deck-card-name', dvm.deck.name),
        createEl(doc, 'span', 'iw-deck-card-tag', dvm.deck.roleTag),
      );
      const dMeta = createEl(doc, 'div', 'iw-deck-card-meta', dvm.summaryChip);
      const dLines = createEl(doc, 'div', 'iw-deck-card-lines');
      if (dvm.unlocked) {
        dLines.append(
          createEl(doc, 'div', 'iw-trait-pro', `+ ${dvm.deck.pros[0] ?? ''}`),
          createEl(doc, 'div', 'iw-trait-con', `- ${dvm.deck.cons[0] ?? ''}`),
        );
      } else {
        dLines.append(
          createEl(doc, 'div', 'iw-deck-lock-note', `未解锁：${dvm.unlockHint}`),
        );
      }

      btn.append(dHead, dMeta, dLines);
      btn.addEventListener('click', () => {
        if (!dvm.unlocked) return;
        this.selectedDeckId = dvm.deck.id;
        this.renderConfigPanel(state);
      });
      deckGrid.appendChild(btn);
    }

    // 斗场地图紧凑单行选图胶囊（自动适配 ALL_ARENA_MAP_IDS 全部斗场）
    const mapOptions = buildArenaMapSelectOptions(this.selectedArenaMapId);
    const mapRow = createEl(doc, 'div', 'iw-map-row');
    const mapLabel = createEl(doc, 'span', 'iw-map-row-label', '斗场');
    mapLabel.title = `选择本局斗场地形：${mapOptions.map((o) => `${o.name}（${o.shortCue}）`).join(' / ')}`;
    const mapGrid = createEl(doc, 'div', 'iw-map-grid');
    for (const mOpt of mapOptions) {
      const mBtn = createEl(
        doc,
        'button',
        `iw-map-pill${mOpt.isSelected ? ' is-selected' : ''}`,
      );
      mBtn.type = 'button';
      mBtn.dataset.mapId = mOpt.id;
      mBtn.setAttribute?.('aria-pressed', mOpt.isSelected ? 'true' : 'false');
      mBtn.style.setProperty('--map-accent', mOpt.accentColor);
      mBtn.title = mOpt.tooltipText;

      const mHead = createEl(doc, 'div', 'iw-map-pill-head');
      mHead.append(
        createIconSpan(doc, renderArenaMapSvg(mOpt.id, 15)),
        createEl(doc, 'span', 'iw-map-pill-name', mOpt.name),
      );
      const mCue = createEl(doc, 'div', 'iw-map-pill-cue', mOpt.shortCue);
      mBtn.append(mHead, mCue);
      mBtn.addEventListener('click', () => {
        if (this.selectedArenaMapId === mOpt.id) return;
        this.selectedArenaMapId = mOpt.id;
        this.renderConfigPanel(state);
      });
      mapGrid.appendChild(mBtn);
    }
    mapRow.append(mapLabel, mapGrid);

    // 灯阶 1-10 网格选择器
    const lampTitle = createEl(
      doc,
      'h3',
      'iw-sb-h3',
      `选择灯阶难度（当前 ${safeRank} 阶 / 已解锁至 ${activeVm.maxSelectableLampRank} 阶）`,
    );
    const lampGrid = createEl(doc, 'div', 'iw-lamp-grid');
    for (let r = MIN_LAMP_RANK; r <= MAX_LAMP_RANK; r++) {
      const btn = createEl(
        doc,
        'button',
        `iw-lamp-btn${r === safeRank ? ' is-active' : ''}`,
        `${r} 阶`,
      );
      btn.type = 'button';
      btn.disabled = !activeVm.unlocked || r > activeVm.maxSelectableLampRank;
      btn.title =
        r > activeVm.maxSelectableLampRank
          ? `通关 ${r - 1} 阶后解锁`
          : `选择灯阶 ${r}`;
      btn.addEventListener('click', () => {
        this.selectedLampRank = r;
        this.renderConfigPanel(state);
      });
      lampGrid.appendChild(btn);
    }

    const lampList = this.buildLampModifierList(doc, safeRank, modifiersCatalog);

    // 自定义种子（单行标签 + 输入 + 粘贴战报 + 随机按钮，为斗场选图留出宽裕 720p 纵高）
    const seedBox = createEl(doc, 'div', 'iw-seed-box');
    const seedLabel = createEl(doc, 'span', 'iw-seed-label', '种子');
    seedLabel.title = '牌局种子：留空随机；支持直接粘贴「墨烛牌局」水墨战报自动回填行者/斗场/灯阶与种子';
    const seedInput = createEl(doc, 'input', 'iw-seed-input');
    seedInput.type = 'text';
    seedInput.maxLength = 32;
    seedInput.placeholder = '留空随机，或直接粘贴种子 / 战报…';
    seedInput.value = this.seedInputValue;
    this.seedInputEl = seedInput;
    seedInput.addEventListener('paste', (ev) => {
      const pasted = ev.clipboardData?.getData('text') ?? '';
      if (pasted.length === 0) return;
      if (parseRunShareImport(pasted) !== null) {
        ev.preventDefault();
        this.applyPastedShareOrSeed(pasted, false);
      }
    });
    seedInput.addEventListener('input', () => {
      if (this.applyPastedShareOrSeed(seedInput.value, false)) {
        return;
      }
      this.seedInputValue = seedInput.value;
    });

    const pasteSeedBtn = createEl(doc, 'button', 'iw-btn-ghost iw-seed-paste-btn', '粘贴战报');
    pasteSeedBtn.type = 'button';
    pasteSeedBtn.dataset.action = 'paste-share';
    pasteSeedBtn.title = '从剪贴板导入好友水墨战报或种子，自动回填行者、斗场、灯阶与种子';
    pasteSeedBtn.addEventListener('click', () => {
      void this.tryReadClipboardText(doc).then((clipText) => {
        if (this.renderVersion !== currentVersion) return;
        if (clipText !== null && this.applyPastedShareOrSeed(clipText, true)) {
          return;
        }
        this.seedFeedback = {
          text:
            clipText !== null && clipText.trim().length === 0
              ? '剪贴板为空，可先在结算卷轴点击「复制本局战报」'
              : '请直接在种子框按 Ctrl+V 粘贴战报或种子',
          tone: 'hint',
        };
        this.renderConfigPanel(state);
        this.seedInputEl?.focus?.();
      });
    });

    const clearSeedBtn = createEl(doc, 'button', 'iw-btn-ghost', '随机');
    clearSeedBtn.type = 'button';
    clearSeedBtn.addEventListener('click', () => {
      this.seedInputValue = '';
      seedInput.value = '';
      if (this.seedFeedback !== null) {
        this.seedFeedback = null;
        this.renderConfigPanel(state);
      }
    });
    seedBox.append(seedLabel, seedInput, pasteSeedBtn, clearSeedBtn);

    let seedFeedbackEl: HTMLDivElement | null = null;
    if (this.seedFeedback !== null) {
      seedFeedbackEl = createEl(
        doc,
        'div',
        `iw-seed-feedback is-${this.seedFeedback.tone}`,
      );
      seedFeedbackEl.dataset.feedbackTone = this.seedFeedback.tone;
      seedFeedbackEl.title = this.seedFeedback.text;
      seedFeedbackEl.appendChild(
        createEl(doc, 'span', 'iw-seed-feedback-text', this.seedFeedback.text),
      );
      const dismissBtn = createEl(doc, 'button', 'iw-seed-feedback-dismiss', '×');
      dismissBtn.type = 'button';
      dismissBtn.title = '关闭提示';
      dismissBtn.addEventListener('click', () => {
        this.seedFeedback = null;
        this.renderConfigPanel(state);
      });
      seedFeedbackEl.appendChild(dismissBtn);
    }

    const deckSuffix =
      activeDeckVm.deck.id !== DEFAULT_STARTER_DECK_ID
        ? ` · ${STARTER_DECKS_BY_ID[activeDeckVm.deck.id].name}`
        : '';
    const mapSuffix =
      this.selectedArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? ` · ${formatArenaMapName(this.selectedArenaMapId)}`
        : '';
    const startBtn = createEl(
      doc,
      'button',
      'iw-primary-cta',
      activeVm.unlocked
        ? `提灯入夜 · ${activeVm.walker.name}${deckSuffix}${mapSuffix}（${safeRank} 阶）→`
        : `尚未解锁：${activeVm.unlockHint}`,
    );
    startBtn.type = 'button';
    startBtn.disabled = !activeVm.unlocked;
    startBtn.addEventListener('click', () => {
      if (!activeVm.unlocked) return;
      this.callbacks.onStartRun?.({
        mode: 'standard',
        walkerId: activeVm.walker.id,
        starterDeckId: activeDeckVm.deck.id,
        arenaMapId: this.selectedArenaMapId,
        lampRank: safeRank,
        customSeed: normalizeSeedInput(this.seedInputValue),
      });
    });

    this.configPanelEl.append(
      selectedHead,
      deckTitle,
      deckGrid,
      mapRow,
      lampTitle,
      lampGrid,
      lampList,
      seedBox,
      ...(seedFeedbackEl ? [seedFeedbackEl] : []),
      startBtn,
    );
  }

  private buildExclusiveWicksBox(
    doc: Document,
    walkerId: WalkerId,
  ): HTMLDivElement | null {
    const exclusiveWicks = getExclusiveWicksForWalker(walkerId);
    if (exclusiveWicks.length === 0) {
      return null;
    }

    const box = createEl(doc, 'div', 'iw-walker-exclusive-box');
    const head = createEl(doc, 'div', 'iw-walker-exclusive-head');
    head.append(
      createEl(doc, 'span', undefined, `✦ 专属灯芯池（${exclusiveWicks.length} 枚 · 夜市独享）`),
      createEl(doc, 'span', 'iw-walker-exclusive-sub', '悬停看完整效果'),
    );
    const grid = createEl(doc, 'div', 'iw-walker-exclusive-grid');
    for (const item of exclusiveWicks) {
      const pill = createEl(doc, 'div', 'iw-walker-exclusive-pill');
      pill.style.setProperty('--ew-accent', item.accentColor);
      pill.title = item.tooltipText;
      const nameRow = createEl(doc, 'div', 'iw-walker-exclusive-name-row');
      nameRow.append(
        createEl(doc, 'span', 'iw-walker-exclusive-name', item.name),
        createEl(doc, 'span', 'iw-walker-exclusive-rarity', item.rarityLabel),
      );
      pill.append(
        nameRow,
        createEl(doc, 'div', 'iw-walker-exclusive-effect', item.shortEffect),
      );
      grid.appendChild(pill);
    }
    box.append(head, grid);
    return box;
  }

  private buildLampModifierList(
    doc: Document,
    selectedRank: number,
    catalog: readonly LampRankModifierInfo[],
  ): HTMLDivElement {
    const list = createEl(doc, 'div', 'iw-lamp-list');
    const activeMods = getCumulativeLampModifiers(selectedRank, catalog);
    for (const mod of activeMods) {
      const row = createEl(doc, 'div', 'iw-lamp-item');
      row.append(
        createEl(doc, 'strong', undefined, `${mod.name}：`),
        createEl(doc, 'span', undefined, mod.summary),
      );
      list.appendChild(row);
    }
    return list;
  }

  destroy(): void {
    this.renderVersion += 1;
    this.clearDailySeedTimer();
    this.detachWalkerGridScrollWatcher();
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.modeTabsEl = null;
    this.walkerGridEl = null;
    this.walkerScrollHintEl = null;
    this.configPanelEl = null;
    this.seedInputEl = null;
    this.mode = 'standard';
    this.selectedWalkerId = 'lantern_bearer';
    this.selectedDeckId = DEFAULT_STARTER_DECK_ID;
    this.selectedArenaMapId = DEFAULT_ARENA_MAP_ID;
    this.selectedLampRank = MIN_LAMP_RANK;
    this.seedInputValue = '';
    this.seedFeedback = null;
    this.lastState = null;
  }
}
