import { WALKERS_BY_ID, WICKS_BY_ID } from '../data';
import type { WalkerId } from '../sim/contracts';
import {
  DEFAULT_LAMP_RANK_MODIFIERS,
  MAX_LAMP_RANK,
  MIN_LAMP_RANK,
  buildWalkerSelectCards,
  clampLampRank,
  getCumulativeLampModifiers,
  normalizeSeedInput,
  type DailyChallengeViewInfo,
  type LampRankModifierInfo,
  type RunStartMode,
} from './metaUiViewModel';
import { injectMetaUiStyles } from './metaStyles';
import {
  createEl,
  createIconSpan,
  renderElementSvg,
  renderLanternSvg,
} from './styles';

export interface WalkerSelectUIState {
  readonly unlockedWalkerIds: ReadonlySet<WalkerId>;
  readonly highestClearedLampByWalker: Readonly<Partial<Record<WalkerId, number>>>;
  readonly lampRankModifiers?: readonly LampRankModifierInfo[];
  readonly dailyChallenge?: DailyChallengeViewInfo | null;
  readonly initialWalkerId?: WalkerId;
  readonly initialMode?: RunStartMode;
  readonly initialLampRank?: number;
  readonly initialSeed?: string;
}

export interface RunStartPayload {
  readonly mode: RunStartMode;
  readonly walkerId: WalkerId;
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
}

/**
 * 6 行者开局 + 灯阶 1–10 + 自定义种子 / 每日挑战选择界面（纯 DOM API 安全构建）：
 * - 严格遵守 ART_UI_DIRECTION.md 色板与零危色装饰规范
 * - 清晰展示 6 位原创行者正向加成、核心代价、武器槽数与解锁条件
 * - 支持灯阶 1–10 累计挑战词条查阅、自定义种子输入与每日挑战全貌展示
 */
export class WalkerSelectUI {
  private backdropEl: HTMLDivElement | null = null;
  private modeTabsEl: HTMLDivElement | null = null;
  private walkerGridEl: HTMLDivElement | null = null;
  private configPanelEl: HTMLDivElement | null = null;

  private mode: RunStartMode = 'standard';
  private selectedWalkerId: WalkerId = 'lantern_bearer';
  private selectedLampRank = 1;
  private seedInputValue = '';
  private lastState: WalkerSelectUIState | null = null;

  private readonly callbacks: WalkerSelectUICallbacks;

  constructor(callbacks: WalkerSelectUICallbacks = {}) {
    this.callbacks = callbacks;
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
      const settingsBtn = createEl(doc, 'button', 'iw-btn-ghost', '音效与无障碍');
      settingsBtn.type = 'button';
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
    const walkerGrid = createEl(doc, 'div', 'iw-walker-grid');
    const configPanel = createEl(doc, 'div', 'iw-config-panel');
    body.append(walkerGrid, configPanel);

    shell.append(header, body);
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.modeTabsEl = modeTabs;
    this.walkerGridEl = walkerGrid;
    this.configPanelEl = configPanel;
  }

  update(state: WalkerSelectUIState): void {
    const isFirstInit = this.lastState === null;
    this.lastState = state;
    if (isFirstInit) {
      if (state.initialMode) this.mode = state.initialMode;
      if (state.initialWalkerId) this.selectedWalkerId = state.initialWalkerId;
      if (state.initialLampRank !== undefined) {
        this.selectedLampRank = clampLampRank(state.initialLampRank, MAX_LAMP_RANK);
      }
      if (state.initialSeed !== undefined) this.seedInputValue = state.initialSeed;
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

    for (const vm of cards) {
      const { walker } = vm;
      const card = createEl(doc, 'button', 'iw-walker-card');
      card.type = 'button';
      card.style.setProperty('--w-accent', walker.accentColor);
      if (vm.isSelected) card.classList.add('is-selected');
      if (!vm.unlocked) card.classList.add('is-locked');
      if (this.mode === 'daily') {
        card.disabled = true;
      }

      const head = createEl(doc, 'div', 'iw-walker-card-head');
      const nameWrap = createEl(doc, 'div', 'iw-walker-name-wrap');
      const iconSvg = walker.signatureElement
        ? renderElementSvg(walker.signatureElement, 20)
        : renderLanternSvg(true, 20);
      nameWrap.append(
        createIconSpan(doc, iconSvg),
        createEl(doc, 'span', 'iw-walker-name', walker.name),
        createEl(doc, 'span', 'iw-walker-role', walker.roleTag),
      );

      const metaPills = createEl(doc, 'div', 'iw-walker-meta-pills');
      metaPills.appendChild(createEl(doc, 'span', 'iw-tip-pill', vm.weaponSlotsLabel));
      if (vm.highestClearedLampRank > 0) {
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

      if (!vm.unlocked) {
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
  }

  private renderConfigPanel(state: WalkerSelectUIState): void {
    if (!this.configPanelEl) return;
    const doc = this.configPanelEl.ownerDocument;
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
      dailyCard.append(
        dTitle,
        createEl(doc, 'div', undefined, `固定行者：${dailyWalker.name}（${dailyWalker.roleTag}）`),
        createEl(doc, 'div', 'iw-num', `固定灯阶：第 ${daily.lampRank} 阶 · 种子 ${daily.seed}`),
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

    // 自定义种子
    const seedTitle = createEl(doc, 'h3', 'iw-sb-h3', '牌局种子（留空则随机生成）');
    const seedBox = createEl(doc, 'div', 'iw-seed-box');
    const seedInput = createEl(doc, 'input', 'iw-seed-input');
    seedInput.type = 'text';
    seedInput.maxLength = 32;
    seedInput.placeholder = '输入任意字符或数字复现同款牌局…';
    seedInput.value = this.seedInputValue;
    seedInput.addEventListener('input', () => {
      this.seedInputValue = seedInput.value;
    });

    const clearSeedBtn = createEl(doc, 'button', 'iw-btn-ghost', '随机');
    clearSeedBtn.type = 'button';
    clearSeedBtn.addEventListener('click', () => {
      this.seedInputValue = '';
      seedInput.value = '';
    });
    seedBox.append(seedInput, clearSeedBtn);

    const startBtn = createEl(
      doc,
      'button',
      'iw-primary-cta',
      activeVm.unlocked
        ? `提灯入夜 · ${activeVm.walker.name}（${safeRank} 阶）→`
        : `尚未解锁：${activeVm.unlockHint}`,
    );
    startBtn.type = 'button';
    startBtn.disabled = !activeVm.unlocked;
    startBtn.addEventListener('click', () => {
      if (!activeVm.unlocked) return;
      this.callbacks.onStartRun?.({
        mode: 'standard',
        walkerId: activeVm.walker.id,
        lampRank: safeRank,
        customSeed: normalizeSeedInput(this.seedInputValue),
      });
    });

    this.configPanelEl.append(selectedHead, lampTitle, lampGrid, lampList, seedTitle, seedBox, startBtn);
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
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.modeTabsEl = null;
    this.walkerGridEl = null;
    this.configPanelEl = null;
    this.lastState = null;
  }
}
