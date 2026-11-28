import type { ManualLevelMap } from '../sim/contracts';
import {
  buildElementAndFusionCodex,
  buildHandCodexEntries,
  buildSectAndSealCodex,
  filterWickCodexEntries,
  formatSectSignatureHands,
  type CodexTabId,
  type WickCodexPoolFilter,
  type WickCodexSectFilter,
} from './codexViewModel';
import {
  UI_THEME,
  createEl,
  createIconSpan,
  getSectColor,
  injectInkwickStyles,
  renderDualLotusSvg,
  renderElementSvg,
  renderSealSvg,
  renderSectSvg,
  renderWickGlyphSvg,
} from './styles';

export const CODEX_STYLE_ELEMENT_ID = 'inkwick-codex-styles';

export interface CodexModalState {
  readonly manualLevels?: Readonly<Partial<ManualLevelMap>>;
  readonly unlockedWickIds?: ReadonlySet<string>;
}

export interface CodexModalCallbacks {
  readonly onClose?: () => void;
}

const INKWICK_CODEX_CSS = `
.iw-codex-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(12, 10, 8, 0.78);
  display: none;
  align-items: center;
  justify-content: center;
  padding: 18px;
  pointer-events: auto;
  z-index: 70;
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "Microsoft YaHei", serif;
  color: ${UI_THEME.inkText};
}
.iw-codex-backdrop.is-open {
  display: flex;
}
.iw-codex-backdrop *, .iw-codex-backdrop *::before, .iw-codex-backdrop *::after {
  box-sizing: border-box;
}

.iw-codex-shell {
  width: min(1140px, 95vw);
  height: min(740px, 90vh);
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
  gap: 12px;
  background: ${UI_THEME.inkSurfaceStrong};
  border: 1.5px solid ${UI_THEME.borderStrong};
}
.iw-codex-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid rgba(233, 225, 207, 0.18);
  padding-bottom: 10px;
}
.iw-codex-title {
  font-size: 19px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: ${UI_THEME.xuanPaper};
}
.iw-codex-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.iw-codex-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-right: 4px;
}

/* Tab 1: Hands & Manuals */
.iw-codex-hand-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-hand-card {
  padding: 10px 12px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-hand-card.is-upgraded {
  border-color: rgba(242, 179, 91, 0.55);
  background: rgba(242, 179, 91, 0.08);
}
.iw-codex-hand-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-mini-cards {
  display: flex;
  gap: 5px;
  align-items: center;
}
.iw-mini-card {
  width: 34px;
  height: 44px;
  border-radius: 5px;
  background: linear-gradient(165deg, ${UI_THEME.xuanPaperLight}, ${UI_THEME.xuanPaper});
  color: ${UI_THEME.inkBlack};
  border: 1.5px solid ${UI_THEME.inkBlack};
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  font-size: 12px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}
.iw-mini-card.is-nonscoring {
  opacity: 0.45;
  border-style: dashed;
}

/* Tab 2: Elements & Fusions */
.iw-codex-rule-banner {
  padding: 9px 12px;
  border-radius: 7px;
  background: rgba(242, 179, 91, 0.11);
  border: 1px solid rgba(242, 179, 91, 0.42);
  font-size: 12px;
  color: #F6E6C6;
  line-height: 1.45;
}
.iw-codex-el-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-el-card {
  position: relative;
  overflow: hidden;
  padding: 12px 11px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}
.iw-codex-el-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--el-c, ${UI_THEME.lanternWarm});
  pointer-events: none;
}
.iw-codex-fusion-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-fusion-card {
  position: relative;
  overflow: hidden;
  padding: 12px 12px 10px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-fusion-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3.5px;
  background: linear-gradient(90deg, var(--f-c1) 0%, var(--f-c1) 50%, var(--f-c2) 50%, var(--f-c2) 100%);
  pointer-events: none;
}

/* Tab 3: Sects & Seals */
.iw-codex-sect-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-sect-card {
  position: relative;
  overflow: hidden;
  padding: 10px 12px 10px 15px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
}
.iw-codex-sect-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--sect-c);
  pointer-events: none;
}
.iw-codex-seal-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-seal-card {
  padding: 10px 11px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

/* Tab 4: Wicks Catalog */
.iw-codex-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.iw-codex-wick-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 9px;
}
.iw-codex-wick-card {
  position: relative;
  overflow: hidden;
  padding: 10px 11px 10px 14px;
  border-radius: 7px;
  background: rgba(233, 225, 207, 0.05);
  border: 1px solid rgba(233, 225, 207, 0.18);
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.iw-codex-wick-card::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 3.5px;
  background: var(--w-c);
  pointer-events: none;
}
.iw-codex-wick-card.is-locked {
  opacity: 0.56;
  border-style: dashed;
}
.iw-codex-search {
  background: #1B1713;
  color: ${UI_THEME.xuanPaper};
  border: 1px solid rgba(233, 225, 207, 0.28);
  border-radius: 5px;
  padding: 4px 8px;
  font-family: inherit;
  font-size: 12px;
  min-width: 170px;
}
`;

function injectCodexStyles(doc: Document): void {
  injectInkwickStyles(doc);
  if (doc.getElementById(CODEX_STYLE_ELEMENT_ID)) return;
  const style = doc.createElement('style');
  style.id = CODEX_STYLE_ELEMENT_ID;
  style.textContent = INKWICK_CODEX_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * 「墨烛图鉴与牌型速查」四标签页水墨浮窗（纯 DOM API 安全构建，零 `.innerHTML`）：
 * - 1. 牌型与诀谱（10 牌型 + 实时等级 + 迷你符牌构成示意）
 * - 2. 元素与六大融合（4 元素无障碍符号 + 6 融合 + 专属并蒂反链）
 * - 3. 门派 2/3/5 与四大蜡封（含并蒂双门派简明说明）
 * - 4. 灯芯图鉴（支持 M1 首批 10 / 6 专属并蒂 / 全部 40、门派与关键字筛选）
 */
export class CodexModalUI {
  private backdropEl: HTMLDivElement | null = null;
  private tabsEl: HTMLDivElement | null = null;
  private bodyEl: HTMLDivElement | null = null;

  private activeTab: CodexTabId = 'hands';
  private wickPool: WickCodexPoolFilter = 'all';
  private wickSect: WickCodexSectFilter = 'all';
  private wickQuery = '';
  private isOpenState = false;
  private state: CodexModalState = {};
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private readonly callbacks: CodexModalCallbacks;

  constructor(callbacks: CodexModalCallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectCodexStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const backdrop = createEl(doc, 'div', `iw-codex-backdrop${this.isOpenState ? ' is-open' : ''}`);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.close();
      }
    });

    const shell = createEl(doc, 'div', 'iw-panel iw-codex-shell');

    const header = createEl(doc, 'div', 'iw-codex-header');
    const title = createEl(doc, 'div', 'iw-codex-title', '墨烛图鉴与牌型速查');
    const tabs = createEl(doc, 'div', 'iw-codex-tabs');
    const closeBtn = createEl(doc, 'button', 'iw-btn-ghost', '关闭 [Esc]');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());

    header.append(title, tabs, closeBtn);

    const body = createEl(doc, 'div', 'iw-codex-body');
    shell.append(header, body);
    backdrop.appendChild(shell);
    container.appendChild(backdrop);

    this.backdropEl = backdrop;
    this.tabsEl = tabs;
    this.bodyEl = body;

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

    this.render();
  }

  update(state: CodexModalState): void {
    this.state = state;
    if (this.isOpenState) {
      this.render();
    }
  }

  open(initialTab?: CodexTabId): void {
    if (initialTab) {
      this.activeTab = initialTab;
    }
    this.isOpenState = true;
    this.backdropEl?.classList.add('is-open');
    this.render();
  }

  close(): void {
    if (!this.isOpenState) return;
    this.isOpenState = false;
    this.backdropEl?.classList.remove('is-open');
    this.callbacks.onClose?.();
  }

  toggle(): void {
    if (this.isOpenState) {
      this.close();
    } else {
      this.open();
    }
  }

  setTab(tab: CodexTabId): void {
    this.activeTab = tab;
    this.render();
  }

  isOpen(): boolean {
    return this.isOpenState;
  }

  private render(): void {
    if (!this.tabsEl || !this.bodyEl) return;
    this.renderTabs();
    this.bodyEl.replaceChildren();

    switch (this.activeTab) {
      case 'hands':
        this.renderHandsTab();
        break;
      case 'elements':
        this.renderElementsTab();
        break;
      case 'sects_seals':
        this.renderSectsAndSealsTab();
        break;
      case 'wicks':
        this.renderWicksTab();
        break;
    }
  }

  private renderTabs(): void {
    if (!this.tabsEl) return;
    const doc = this.tabsEl.ownerDocument;
    this.tabsEl.replaceChildren();

    const defs: readonly [CodexTabId, string][] = [
      ['hands', '牌型与诀谱 (10)'],
      ['elements', '元素与六大融合'],
      ['sects_seals', '门派 2/3/5 与蜡封'],
      ['wicks', '灯芯图鉴 (40)'],
    ];

    for (const [id, label] of defs) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.activeTab === id ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => this.setTab(id));
      this.tabsEl.appendChild(btn);
    }
  }

  private renderHandsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const entries = buildHandCodexEntries(this.state.manualLevels);

    this.bodyEl.appendChild(
      createEl(
        doc,
        'div',
        'iw-codex-rule-banner',
        '计分规则：仅「成牌」参与点数、蜡封与逐牌灯芯结算（虚线示意牌为伴随弃置牌，可主动触发墨封）。在夜市购买「秘籍卷轴」（16 墨三选一）即可永久提升对应牌型的基础筹码与倍率。',
      ),
    );

    const grid = createEl(doc, 'div', 'iw-codex-hand-list');
    for (const entry of entries) {
      const card = createEl(
        doc,
        'div',
        `iw-codex-hand-card${entry.level > 1 ? ' is-upgraded' : ''}`,
      );

      const top = createEl(doc, 'div', 'iw-codex-hand-top');
      const leftTitle = createEl(doc, 'div');
      leftTitle.style.display = 'flex';
      leftTitle.style.alignItems = 'center';
      leftTitle.style.gap = '6px';
      const nameEl = createEl(doc, 'strong', undefined, entry.name);
      nameEl.style.fontSize = '15px';
      const powerPill = createEl(doc, 'span', 'iw-tip-pill', entry.handPowerBadgeText);
      powerPill.style.borderColor = '#F2B35B';
      powerPill.style.color = '#FFE8B8';
      const feelPill = createEl(doc, 'span', 'iw-tip-pill', entry.spellFeelBadgeText);
      leftTitle.style.flexWrap = 'wrap';
      leftTitle.append(
        nameEl,
        createEl(doc, 'span', 'iw-tip-pill', `Lv.${entry.level}`),
        createEl(doc, 'span', 'iw-tip-pill', `成牌 ${entry.scoringCardCount} 张`),
        powerPill,
        feelPill,
      );

      const mathEl = createEl(doc, 'div');
      mathEl.style.display = 'flex';
      mathEl.style.alignItems = 'center';
      mathEl.style.gap = '5px';
      mathEl.append(
        createEl(doc, 'span', 'iw-chip-badge', `${entry.currentChips}筹`),
        createEl(doc, 'span', undefined, '×'),
        createEl(doc, 'span', 'iw-mult-badge', `${entry.currentMult}倍`),
      );
      top.append(leftTitle, mathEl);

      const mid = createEl(doc, 'div');
      mid.style.display = 'flex';
      mid.style.alignItems = 'center';
      mid.style.justifyContent = 'space-between';
      mid.style.gap = '8px';

      const miniWrap = createEl(doc, 'div', 'iw-codex-mini-cards');
      for (const mc of entry.exampleCards) {
        const mcEl = createEl(
          doc,
          'div',
          `iw-mini-card${mc.isScoring ? '' : ' is-nonscoring'}`,
        );
        const rSpan = createEl(doc, 'span', undefined, String(mc.rank));
        rSpan.style.color = UI_THEME.elements[mc.element];
        mcEl.append(rSpan, createIconSpan(doc, renderElementSvg(mc.element, 14)));
        miniWrap.appendChild(mcEl);
      }

      const manualInfo = createEl(doc, 'div');
      manualInfo.style.textAlign = 'right';
      manualInfo.style.fontSize = '11px';
      const mName = createEl(doc, 'div', undefined, `${entry.manualName} · 秘籍卷轴`);
      mName.style.color = '#F2B35B';
      mName.style.fontWeight = '700';
      const mGrowth = createEl(doc, 'div', undefined, `每级 ${entry.nextLevelGrowthText}`);
      mGrowth.style.color = '#B8AC97';
      manualInfo.append(mName, mGrowth);

      mid.append(miniWrap, manualInfo);

      const desc = createEl(doc, 'div', undefined, entry.description);
      desc.style.fontSize = '11px';
      desc.style.color = '#D5CBB7';

      card.append(top, mid, desc);
      grid.appendChild(card);
    }

    this.bodyEl.appendChild(grid);
  }

  private renderElementsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const data = buildElementAndFusionCodex();

    this.bodyEl.appendChild(createEl(doc, 'div', 'iw-codex-rule-banner', data.fusionRuleSummary));

    const elGrid = createEl(doc, 'div', 'iw-codex-el-grid');
    for (const el of data.elements) {
      const card = createEl(doc, 'div', 'iw-codex-el-card');
      card.style.setProperty('--el-c', el.primaryColor);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const titleGroup = createEl(doc, 'div');
      titleGroup.style.display = 'flex';
      titleGroup.style.alignItems = 'center';
      titleGroup.style.gap = '6px';
      titleGroup.append(
        createIconSpan(doc, renderElementSvg(el.id, 20)),
        createEl(doc, 'strong', undefined, `${el.name} · ${el.spellName}`),
      );
      head.append(titleGroup, createEl(doc, 'span', 'iw-tip-pill', `×${el.spellMultiplier}`));

      const kwRow = createEl(doc, 'div', 'iw-tip-tags');
      kwRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', `符号：${el.symbolLabel}`));
      for (const kw of el.combatKeywords) {
        kwRow.appendChild(createEl(doc, 'span', 'iw-tip-pill', kw));
      }

      const shortEl = createEl(doc, 'div', undefined, el.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, el.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, kwRow, shortEl, descEl);
      elGrid.appendChild(card);
    }

    const fusionTitle = createEl(doc, 'h3', 'iw-sb-h3', '六大双元素融合技（成牌双元各 ≥ 2 张触发）');
    const fusionGrid = createEl(doc, 'div', 'iw-codex-fusion-grid');
    for (const f of data.fusions) {
      const card = createEl(doc, 'div', 'iw-codex-fusion-card');
      card.style.setProperty('--f-c1', f.primaryColor);
      card.style.setProperty('--f-c2', f.secondaryColor);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const pairWrap = createEl(doc, 'div');
      pairWrap.style.display = 'flex';
      pairWrap.style.alignItems = 'center';
      pairWrap.style.gap = '5px';
      pairWrap.append(
        createIconSpan(doc, renderElementSvg(f.elements[0], 16)),
        createEl(doc, 'span', undefined, '+'),
        createIconSpan(doc, renderElementSvg(f.elements[1], 16)),
        createEl(doc, 'strong', undefined, f.name),
      );
      head.append(pairWrap, createEl(doc, 'span', 'iw-tip-pill', `系数 ×${f.spellMultiplier}`));

      const shortEl = createEl(doc, 'div', undefined, f.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, f.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, shortEl, descEl);
      if (f.exclusiveDualWickName) {
        const link = createEl(doc, 'span', 'iw-tip-pill', `专属并蒂：${f.exclusiveDualWickName}`);
        link.style.alignSelf = 'flex-start';
        link.style.borderColor = '#F2B35B';
        card.appendChild(link);
      }
      fusionGrid.appendChild(card);
    }

    this.bodyEl.append(elGrid, fusionTitle, fusionGrid);
  }

  private renderSectsAndSealsTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const data = buildSectAndSealCodex();

    this.bodyEl.appendChild(createEl(doc, 'div', 'iw-codex-rule-banner', data.dualSectRuleSummary));

    const sectGrid = createEl(doc, 'div', 'iw-codex-sect-grid');
    for (const sect of data.sects) {
      const card = createEl(doc, 'div', 'iw-codex-sect-card');
      card.style.setProperty('--sect-c', sect.color);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderSectSvg(sect.id, 16)),
        createEl(doc, 'strong', undefined, sect.name),
      );
      head.append(
        left,
        createEl(
          doc,
          'span',
          'iw-tip-pill',
          sect.boundElement ? `绑定${sect.name.slice(0, 1)}牌/法术` : '全牌型通用',
        ),
      );

      const desc = createEl(doc, 'div', undefined, sect.description);
      desc.style.fontSize = '11px';
      desc.style.color = '#C9BFA9';

      const sigPill = createEl(
        doc,
        'div',
        'iw-tip-pill',
        `招牌牌型专精：${formatSectSignatureHands(sect)}`,
      );
      sigPill.style.alignSelf = 'flex-start';
      sigPill.style.borderColor = '#F2B35B';
      sigPill.style.color = '#FFE8B8';

      card.append(head, desc, sigPill);
      for (const tier of sect.tiers) {
        const tierRow = createEl(doc, 'div');
        tierRow.style.fontSize = '11px';
        tierRow.append(
          createEl(doc, 'strong', undefined, `[${tier.requiredCount}] ${tier.label}：`),
          createEl(doc, 'span', undefined, tier.description),
        );
        (tierRow.firstChild as HTMLElement).style.color = '#F2B35B';
        card.appendChild(tierRow);
      }

      sectGrid.appendChild(card);
    }

    const sealTitle = createEl(doc, 'h3', 'iw-sb-h3', '夜市四大蜡封（赋予单张符牌永久强化）');
    const sealGrid = createEl(doc, 'div', 'iw-codex-seal-grid');
    for (const seal of data.seals) {
      const card = createEl(doc, 'div', 'iw-codex-seal-card');
      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderSealSvg(seal.id, 16)),
        createEl(doc, 'strong', undefined, seal.name),
      );
      head.append(left, createEl(doc, 'span', 'iw-tip-pill', `${seal.price} 墨起`));

      const shortEl = createEl(doc, 'div', undefined, seal.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, seal.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      const flavorEl = createEl(doc, 'div', 'iw-tip-flavor', seal.flavor);
      card.append(head, shortEl, descEl, flavorEl);
      sealGrid.appendChild(card);
    }

    this.bodyEl.append(sectGrid, sealTitle, sealGrid);
  }

  private renderWicksTab(): void {
    if (!this.bodyEl) return;
    const doc = this.bodyEl.ownerDocument;
    const result = filterWickCodexEntries({
      pool: this.wickPool,
      sect: this.wickSect,
      query: this.wickQuery,
      unlockedWickIds: this.state.unlockedWickIds,
    });

    const filterBar = createEl(doc, 'div', 'iw-codex-filter-bar');

    const leftFilters = createEl(doc, 'div', 'iw-sb-row');
    const pools: readonly [WickCodexPoolFilter, string][] = [
      ['all', `全部 (${result.totalWicks})`],
      ['m1', `M1 首批 (${result.m1Count})`],
      ['dual', `专属并蒂 (${result.dualCount})`],
    ];
    for (const [poolId, label] of pools) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.wickPool === poolId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.wickPool = poolId;
        this.renderWicksTabInPlace();
      });
      leftFilters.appendChild(btn);
    }

    const sects: readonly [WickCodexSectFilter, string][] = [
      ['all', '全门'],
      ['ember', '烬'],
      ['frost', '霜'],
      ['thunder', '雷'],
      ['shadow', '影'],
      ['misc', '杂'],
    ];
    for (const [sId, label] of sects) {
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${this.wickSect === sId ? ' is-active' : ''}`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.wickSect = sId;
        this.renderWicksTabInPlace();
      });
      leftFilters.appendChild(btn);
    }

    const rightBox = createEl(doc, 'div', 'iw-sb-row');
    rightBox.appendChild(
      createEl(doc, 'span', 'iw-tip-pill', `已解锁 ${result.unlockedTotal} / ${result.totalWicks}`),
    );
    const search = createEl(doc, 'input', 'iw-codex-search');
    search.type = 'text';
    search.placeholder = '检索灯芯名或效果…';
    search.value = this.wickQuery;

    const wickGrid = createEl(doc, 'div', 'iw-codex-wick-grid');
    search.addEventListener('input', () => {
      this.wickQuery = search.value;
      this.populateWickGrid(wickGrid);
    });
    rightBox.appendChild(search);

    filterBar.append(leftFilters, rightBox);
    this.populateWickGrid(wickGrid);
    this.bodyEl.append(filterBar, wickGrid);
  }

  private renderWicksTabInPlace(): void {
    if (!this.bodyEl) return;
    this.bodyEl.replaceChildren();
    this.renderWicksTab();
  }

  private populateWickGrid(grid: HTMLDivElement): void {
    const doc = grid.ownerDocument;
    const result = filterWickCodexEntries({
      pool: this.wickPool,
      sect: this.wickSect,
      query: this.wickQuery,
      unlockedWickIds: this.state.unlockedWickIds,
    });

    grid.replaceChildren();
    if (result.entries.length === 0) {
      grid.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', '未匹配到符合条件的灯芯。'));
      return;
    }

    for (const item of result.entries) {
      const { wick } = item;
      const color = getSectColor(wick.sect);
      const secColor = wick.secondarySect ? getSectColor(wick.secondarySect) : undefined;

      const card = createEl(doc, 'div', `iw-codex-wick-card${item.unlocked ? '' : ' is-locked'}`);
      card.style.setProperty('--w-c', color);

      const head = createEl(doc, 'div', 'iw-codex-hand-top');
      const left = createEl(doc, 'div');
      left.style.display = 'flex';
      left.style.alignItems = 'center';
      left.style.gap = '6px';
      left.append(
        createIconSpan(doc, renderWickGlyphSvg(wick.category, color, secColor, 20)),
        createEl(doc, 'strong', undefined, `${wick.name}${wick.inM1 ? ' ★' : ''}`),
      );
      if (wick.secondarySect) {
        left.appendChild(createIconSpan(doc, renderDualLotusSvg(wick.sect, wick.secondarySect, 15)));
      }
      head.append(left, createEl(doc, 'span', 'iw-tip-pill', `${wick.price} 墨`));

      const tags = createEl(doc, 'div', 'iw-tip-tags');
      tags.append(
        createEl(
          doc,
          'span',
          'iw-tip-pill',
          item.secondarySectName
            ? `并蒂 · ${item.primarySectName}+${item.secondarySectName}`
            : item.primarySectName,
        ),
        createEl(doc, 'span', 'iw-tip-pill', item.rarityLabel),
        createEl(doc, 'span', 'iw-tip-pill', item.unlocked ? '已解锁' : '未解锁'),
      );

      const shortEl = createEl(doc, 'div', undefined, wick.shortEffect);
      shortEl.style.color = '#F2B35B';
      shortEl.style.fontWeight = '700';

      const descEl = createEl(doc, 'div', undefined, wick.description);
      descEl.style.fontSize = '11px';
      descEl.style.color = '#D2C8B5';

      card.append(head, tags, shortEl, descEl);

      if (!item.unlocked) {
        const hint = wick.unlockCondition ?? '首次触发元素融合解锁';
        const lockNote = createEl(doc, 'div', undefined, `解锁条件：${hint}`);
        lockNote.style.fontSize = '10px';
        lockNote.style.color = '#F2B35B';
        card.appendChild(lockNote);
      }

      grid.appendChild(card);
    }
  }

  destroy(): void {
    if (this.keydownHandler && this.backdropEl?.ownerDocument.defaultView) {
      this.backdropEl.ownerDocument.defaultView.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.backdropEl?.remove();
    this.backdropEl = null;
    this.tabsEl = null;
    this.bodyEl = null;
    this.isOpenState = false;
  }
}
