import {
  HAND_BASE_STATS,
  PLAYER_STAT_BOUNDS,
  SECTS,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  resolveEffectiveManualLevel,
} from '../data';
import { collectPassiveRuleModifiers } from '../sim/cards/cardEngine';
import { countEquippedSects, resolveHandPowerMult } from '../sim/cards/scoring';
import {
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ManualLevelMap,
  type PlayerStats,
  type WalkerId,
  type WeaponInstance,
  type WickState,
} from '../sim/contracts';
import { computeNightInterest, settleNightEndEconomy } from '../sim/shop/shopEngine';
import { buildWeaponBuildSnapshot, formatOwnedItemTooltip } from './metaUiViewModel';
import {
  analyzeWickOrderOptimization,
  buildOwnedItemsSummary,
  computeHyperbolicArmorReduction,
} from './shopViewModel';
import {
  createEl,
  createIconSpan,
  injectInkwickStyles,
  renderInkDropSvg,
  renderLanternSvg,
} from './styles';
import {
  computeSectResonanceView,
  deriveBuildTargetProfile,
  formatNightTimer,
  getBossNightLabel,
} from './viewModels';

export interface HudUIState {
  readonly night: number;
  readonly maxNights?: number;
  readonly remainingSeconds: number;
  /** 终夜墨海合拢加时已持续秒数（> 0 时顶栏切换为「合拢 +Ns」并维持紧急红脉冲） */
  readonly overtimeSeconds?: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly armor?: number;
  /** 冲刺当前可用充能数（0..maxDashCharges） */
  readonly dashCharges: number;
  /** 最大冲刺层数（默认 2） */
  readonly maxDashCharges?: number;
  /** 当前恢复中那一层冲刺的 0..1 进度 */
  readonly dashRefillProgress?: number;
  readonly inkDrops: number;
  /** 可选每日异象（如「惜墨守财」）覆盖的夜末存款利息上限 */
  readonly maxInterestOverride?: number;
  readonly kills?: number;
  readonly walkerId: WalkerId;
  readonly wicks?: readonly WickState[];
  readonly weapons?: readonly WeaponInstance[];
  readonly ownedItemIds?: readonly string[];
  readonly manualLevels?: Readonly<Partial<ManualLevelMap>>;
  /** 可选每日异象（如「赤月焚纸」）对全部牌型附加的基础倍率增量 */
  readonly allHandBaseMultBonus?: number;
  readonly stats?: Readonly<Partial<PlayerStats>>;
  /** 是否显示左上/右上角 HUD（方便与斗场组无缝衔接防重叠，默认 true） */
  readonly showCornerHud?: boolean;
  /** 是否允许键鼠交互（模态框打开时传 false 防背景 Tab 劫持构筑抽屉，默认 true） */
  readonly interactive?: boolean;
}

interface DashPipNode {
  readonly pip: HTMLDivElement;
  readonly iconReady: HTMLSpanElement;
  readonly iconEmpty: HTMLSpanElement;
  readonly bar: HTMLDivElement;
  readonly fill: HTMLDivElement;
  lastReady: boolean | null;
  lastShowBar: boolean | null;
  lastFillTransform: string;
}

export interface HudUICallbacks {
  readonly onBuildDrawerToggle?: (open: boolean) => void;
  /** 可选一键打开「墨烛图鉴 [C]」浮窗（传入时在右上角展示轻量图鉴按钮，直达融合配方与牌型表） */
  readonly onOpenCodex?: () => void;
  /** 可选一键打开「游戏设置 [Esc]」浮窗（传入时在右上角展示轻量设置按钮） */
  readonly onOpenSettings?: () => void;
}

function normalizeManualLevel(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
}

function summarizeDrawerManualLevels(levels?: Readonly<Partial<ManualLevelMap>>): string {
  if (!levels) return '';
  return `${normalizeManualLevel(levels.high_card)},${normalizeManualLevel(levels.pair)},${normalizeManualLevel(levels.two_pair)},${normalizeManualLevel(levels.three_of_a_kind)},${normalizeManualLevel(levels.flush)},${normalizeManualLevel(levels.straight)},${normalizeManualLevel(levels.full_house)},${normalizeManualLevel(levels.four_of_a_kind)},${normalizeManualLevel(levels.straight_flush)},${normalizeManualLevel(levels.five_of_a_kind)}`;
}

function summarizeDrawerStats(stats?: Readonly<Partial<PlayerStats>>, fallbackArmor?: number): string {
  if (!stats) return 'none';
  const armorVal = Math.round(stats.armor ?? fallbackArmor ?? 0);
  const regenTenths = Math.round((stats.hpRegen ?? 0) * 10);
  return `${Math.round((stats.damagePct ?? 1) * 100)},${Math.round((stats.attackSpeed ?? 1) * 100)},${Math.round((stats.critChance ?? 0.05) * 100)},${Math.round((stats.dodge ?? 0) * 100)},${Math.round((stats.drawSpeed ?? 1) * 100)},${stats.handLimit ?? 8},${armorVal},${regenTenths}`;
}

/**
 * 战斗 HUD 四角信息与 2 秒构筑速览抽屉（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 规范）：
 * - 左上角：生命条（+ 含正/负值护甲） + 冲刺次数（仅此两项）
 * - 右上角：第几夜 / 20（7/14/20 夜带灯魇 Boss 标）、倒计时、墨滴数量（含下夜利息预览）+ 构筑速览 [Tab]
 */
export class HudUI {
  private tlPanel: HTMLDivElement | null = null;
  private trPanel: HTMLDivElement | null = null;
  private drawerEl: HTMLDivElement | null = null;

  private hpFillEl: HTMLDivElement | null = null;
  private hpTextEl: HTMLDivElement | null = null;
  private armorBadgeEl: HTMLSpanElement | null = null;
  private dashPipsEl: HTMLDivElement | null = null;

  private nightTitleEl: HTMLDivElement | null = null;
  private timerEl: HTMLSpanElement | null = null;
  private inkValEl: HTMLSpanElement | null = null;
  private interestEl: HTMLSpanElement | null = null;
  private walkerChipEl: HTMLSpanElement | null = null;
  private drawerToggleBtn: HTMLButtonElement | null = null;

  private drawerOpen = false;
  private lastState: HudUIState | null = null;
  private dashPipNodes: DashPipNode[] = [];
  private lastDashKey = '';
  private lastNightKey = '';
  private lastDrawerKey = '';
  private drawerWalkerTitleEl: HTMLDivElement | null = null;
  private drawerWalkerName = '';
  private lastDrawerKills: number | null = null;
  private drawerWickStackNodes: { readonly el: HTMLSpanElement; lastStacks: number }[] = [];
  // 60Hz 热路径 DOM 脏值缓存（仅展示值或状态变化时写入 DOM）
  private lastShowCorner: boolean | null = null;
  private lastHpTransform = '';
  private lastHpLow: boolean | null = null;
  private lastHpText = '';
  private lastArmorValue: number | null = null;
  private lastTimerText = '';
  private lastTimerUrgent: boolean | null = null;
  private lastInkText = '';
  private lastInterestKey = '';
  private lastInterestText = '';
  private lastInterestTitle = '';
  private lastInterestMaxed: boolean | null = null;
  private lastWalkerId: WalkerId | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private readonly callbacks: HudUICallbacks;

  constructor(callbacks: HudUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    // 1. 左上角：生命条 + 冲刺次数（浅色宣纸墨线）
    const tl = createEl(doc, 'div', 'iw-paper-panel iw-hud-tl');

    const hpWrap = createEl(doc, 'div', 'iw-hp-wrap');
    const hpBar = createEl(doc, 'div', 'iw-hp-bar');
    const hpFill = createEl(doc, 'div', 'iw-hp-fill');
    hpFill.style.transform = 'scaleX(1)';
    const hpText = createEl(doc, 'div', 'iw-hp-text', '100 / 100');
    hpBar.append(hpFill, hpText);

    const armorBadge = createEl(doc, 'span', 'iw-armor-badge');
    armorBadge.style.display = 'none';
    hpWrap.append(hpBar, armorBadge);

    const dashRow = createEl(doc, 'div', 'iw-dash-row');
    dashRow.appendChild(createEl(doc, 'span', undefined, '冲刺 [Space]'));
    const dashPips = createEl(doc, 'div', 'iw-dash-pips');
    dashRow.appendChild(dashPips);

    tl.append(hpWrap, dashRow);

    // 2. 右上角：第几夜/20、倒计时、墨滴数量 + 构筑速览（浅色宣纸墨线）
    const tr = createEl(doc, 'div', 'iw-paper-panel iw-hud-tr');

    const nightRow = createEl(doc, 'div', 'iw-hud-night-row');
    const nightTitle = createEl(doc, 'div', 'iw-night-title');
    const timer = createEl(doc, 'span', 'iw-night-timer', '00:45');
    nightRow.append(nightTitle, timer);

    const econRow = createEl(doc, 'div', 'iw-econ-row');
    const inkWrap = createEl(doc, 'div', 'iw-ink-balance');
    inkWrap.appendChild(createIconSpan(doc, renderInkDropSvg(16)));
    const inkVal = createEl(doc, 'span', undefined, '0');
    inkWrap.appendChild(inkVal);

    const interest = createEl(doc, 'span', 'iw-interest-pill', '下夜利息 +0');
    econRow.append(inkWrap, interest);

    const footer = createEl(doc, 'div', 'iw-tr-footer');
    const walkerChip = createEl(doc, 'span', 'iw-walker-chip', '提灯人');
    const actionsWrap = createEl(doc, 'div', 'iw-tr-actions');
    const drawerBtn = createEl(doc, 'button', 'iw-btn-ghost', '构筑速览 [Tab]');
    drawerBtn.type = 'button';
    drawerBtn.addEventListener('click', () => {
      drawerBtn.blur?.();
      if (this.lastState?.interactive === false) return;
      this.toggleBuildDrawer();
    });
    actionsWrap.appendChild(drawerBtn);
    if (this.callbacks.onOpenCodex) {
      const codexBtn = createEl(doc, 'button', 'iw-btn-ghost iw-hud-codex-btn', '图鉴');
      codexBtn.type = 'button';
      codexBtn.title = '墨烛图鉴 [C]（查 6 种 2+2 元素融合配方、牌型与灯芯）';
      codexBtn.addEventListener('click', () => {
        codexBtn.blur?.();
        if (this.lastState?.interactive === false) return;
        this.callbacks.onOpenCodex?.();
      });
      actionsWrap.appendChild(codexBtn);
    }
    if (this.callbacks.onOpenSettings) {
      const settingsBtn = createEl(doc, 'button', 'iw-btn-ghost iw-hud-settings-btn', '设置');
      settingsBtn.type = 'button';
      settingsBtn.title = '游戏设置 [Esc]（音量 / 画质 / 减少屏幕震动）';
      settingsBtn.addEventListener('click', () => {
        settingsBtn.blur?.();
        if (this.lastState?.interactive === false) return;
        this.callbacks.onOpenSettings?.();
      });
      actionsWrap.appendChild(settingsBtn);
    }
    footer.append(walkerChip, actionsWrap);

    tr.append(nightRow, econRow, footer);

    // 3. 2 秒构筑速览抽屉（宣纸卷轴）
    const drawer = createEl(doc, 'div', 'iw-paper-panel iw-build-drawer');

    container.append(tl, tr, drawer);

    this.tlPanel = tl;
    this.trPanel = tr;
    this.drawerEl = drawer;
    this.hpFillEl = hpFill;
    this.hpTextEl = hpText;
    this.armorBadgeEl = armorBadge;
    this.dashPipsEl = dashPips;
    this.nightTitleEl = nightTitle;
    this.timerEl = timer;
    this.inkValEl = inkVal;
    this.interestEl = interest;
    this.walkerChipEl = walkerChip;
    this.drawerToggleBtn = drawerBtn;

    const win = doc.defaultView;
    if (win) {
      this.keydownHandler = (e: KeyboardEvent) => {
        if (e.key === 'Tab') {
          if (this.lastState?.interactive === false) return;
          const target = e.target as HTMLElement | null;
          if (
            target &&
            (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
          ) {
            return;
          }
          e.preventDefault();
          if (e.repeat) return;
          this.toggleBuildDrawer();
        }
      };
      win.addEventListener('keydown', this.keydownHandler);
    }
  }

  toggleBuildDrawer(force?: boolean): void {
    const next = force ?? !this.drawerOpen;
    if (next === this.drawerOpen) return;
    this.drawerOpen = next;
    this.drawerEl?.classList.toggle('is-open', next);
    this.drawerToggleBtn?.classList.toggle('is-active', next);
    if (next && this.lastState) {
      this.lastDrawerKey = '';
      this.drawerWalkerTitleEl = null;
      this.lastDrawerKills = null;
      this.drawerWickStackNodes = [];
      this.renderBuildDrawer(this.lastState);
    }
    this.callbacks.onBuildDrawerToggle?.(next);
  }

  isBuildDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  update(state: HudUIState): void {
    this.lastState = state;
    if (!this.tlPanel || !this.trPanel) return;

    const showCorner = state.showCornerHud !== false;
    if (showCorner !== this.lastShowCorner) {
      this.lastShowCorner = showCorner;
      const displayVal = showCorner ? '' : 'none';
      this.tlPanel.style.display = displayVal;
      this.trPanel.style.display = displayVal;
    }

    if (showCorner) {
      const maxHp = Math.max(1, Math.round(state.maxHp));
      const hp = Math.max(0, Math.min(maxHp, Math.round(state.hp)));
      const hpRatio = hp / maxHp;
      const hpTransform = `scaleX(${hpRatio.toFixed(3)})`;
      const hpLow = hpRatio <= 0.3;
      if (this.hpFillEl) {
        if (hpTransform !== this.lastHpTransform) {
          this.lastHpTransform = hpTransform;
          this.hpFillEl.style.transform = hpTransform;
        }
        if (hpLow !== this.lastHpLow) {
          this.lastHpLow = hpLow;
          this.hpFillEl.classList.toggle('is-low', hpLow);
        }
      }
      const hpText = `${hp} / ${maxHp}`;
      if (this.hpTextEl && hpText !== this.lastHpText) {
        this.lastHpText = hpText;
        this.hpTextEl.textContent = hpText;
      }
      if (this.armorBadgeEl) {
        const armor = Math.round(state.armor ?? state.stats?.armor ?? 0);
        if (armor !== this.lastArmorValue) {
          this.lastArmorValue = armor;
          if (armor !== 0) {
            this.armorBadgeEl.style.display = '';
            this.armorBadgeEl.textContent = `甲 ${armor}`;
            this.armorBadgeEl.classList.toggle('is-negative', armor < 0);
          } else {
            this.armorBadgeEl.style.display = 'none';
          }
        }
      }

      const maxCharges = Math.max(1, state.maxDashCharges ?? 2);
      const charges = Math.max(0, Math.min(maxCharges, Math.floor(state.dashCharges)));
      const refillPct = Math.round(Math.max(0, Math.min(1, state.dashRefillProgress ?? 0)) * 100);
      const dashKey = `${charges}/${maxCharges}/${refillPct}`;
      if (dashKey !== this.lastDashKey && this.dashPipsEl) {
        this.lastDashKey = dashKey;
        this.renderDashPips(charges, maxCharges, refillPct);
      }

      const maxNights = state.maxNights ?? MAX_NIGHTS;
      const nightKey = `${state.night}/${maxNights}`;
      if (nightKey !== this.lastNightKey && this.nightTitleEl) {
        this.lastNightKey = nightKey;
        const doc = this.nightTitleEl.ownerDocument;
        const bossLabel = getBossNightLabel(state.night);
        this.nightTitleEl.replaceChildren();
        if (bossLabel) {
          this.nightTitleEl.append(
            createEl(doc, 'span', undefined, `第 ${state.night}/${maxNights} 夜`),
            createEl(doc, 'span', 'iw-boss-tag', bossLabel),
          );
        } else {
          this.nightTitleEl.appendChild(
            createEl(doc, 'span', undefined, `第 ${state.night} / ${maxNights} 夜`),
          );
        }
      }

      if (this.timerEl) {
        const isOvertime =
          state.overtimeSeconds !== undefined &&
          Number.isFinite(state.overtimeSeconds) &&
          state.overtimeSeconds > 0;
        const timerText = isOvertime
          ? `合拢 +${Math.max(1, Math.ceil(state.overtimeSeconds!))}s`
          : formatNightTimer(state.remainingSeconds);
        if (timerText !== this.lastTimerText) {
          this.lastTimerText = timerText;
          this.timerEl.textContent = timerText;
        }
        const isUrgent = isOvertime || (state.remainingSeconds > 0 && state.remainingSeconds <= 10);
        if (isUrgent !== this.lastTimerUrgent) {
          this.lastTimerUrgent = isUrgent;
          this.timerEl.classList.toggle('is-urgent', isUrgent);
        }
      }

      const inkText = `${Math.max(0, Math.floor(state.inkDrops))}`;
      if (this.inkValEl && inkText !== this.lastInkText) {
        this.lastInkText = inkText;
        this.inkValEl.textContent = inkText;
      }
      if (this.interestEl) {
        const wicks = state.wicks ?? [];
        let wickKey = '';
        for (let i = 0; i < wicks.length; i++) {
          const w = wicks[i]!;
          wickKey += i > 0 ? `,${w.id}` : w.id;
        }
        const isFinalNight = state.night >= (state.maxNights ?? MAX_NIGHTS);
        const interestKey = `${Math.max(0, Math.floor(state.inkDrops))}|${state.night}|${isFinalNight ? 1 : 0}|${state.walkerId}|${state.maxInterestOverride ?? ''}|${wickKey}`;
        if (interestKey !== this.lastInterestKey) {
          this.lastInterestKey = interestKey;
          let interestText: string;
          let interestTitle: string;
          let isMaxed: boolean;
          if (isFinalNight) {
            interestText = '终夜决战';
            interestTitle = '本夜为终夜决战，胜负已定无需留息';
            isMaxed = false;
          } else {
            const econ = settleNightEndEconomy(
              state.inkDrops,
              state.night,
              state.walkerId,
              wicks,
              WICKS_BY_ID,
              state.maxInterestOverride,
            );
            const interestCap = computeNightInterest(10_000, state.walkerId, state.maxInterestOverride);
            if (interestCap === 0) {
              interestText =
                econ.wickBonusInk > 0 ? `本局无利息 · 商灯 +${econ.wickBonusInk}` : '本局无利息';
              interestTitle = '本局无利息';
              isMaxed = false;
            } else {
              interestText =
                econ.wickBonusInk > 0
                  ? `下夜利息 +${econ.interestEarned} · 商灯 +${econ.wickBonusInk}`
                  : `下夜利息 +${econ.interestEarned}`;
              interestTitle =
                econ.walkerInkLoss > 0
                  ? `无面伶夜末先失 ${econ.walkerInkLoss} 墨后按届时总墨滴（含本夜战斗掉落）计息（上限 +${interestCap}）`
                  : `按夜末总墨滴（含本夜战斗掉落）每 25 墨 +1 利息（上限 +${interestCap}）`;
              isMaxed = econ.interestEarned >= interestCap;
            }
          }
          if (interestText !== this.lastInterestText) {
            this.lastInterestText = interestText;
            this.interestEl.textContent = interestText;
          }
          if (interestTitle !== this.lastInterestTitle) {
            this.lastInterestTitle = interestTitle;
            this.interestEl.title = interestTitle;
          }
          if (isMaxed !== this.lastInterestMaxed) {
            this.lastInterestMaxed = isMaxed;
            this.interestEl.classList.toggle('is-max', isMaxed);
          }
        }
      }
      if (this.walkerChipEl && state.walkerId !== this.lastWalkerId) {
        this.lastWalkerId = state.walkerId;
        const walker = WALKERS_BY_ID[state.walkerId];
        this.walkerChipEl.textContent = walker.name;
        this.walkerChipEl.style.setProperty('--walker-accent', walker.accentColor);
      }
    }

    if (this.drawerOpen) {
      this.renderBuildDrawer(state);
    }
  }

  private renderDashPips(charges: number, maxCharges: number, refillPct: number): void {
    if (!this.dashPipsEl) return;
    const doc = this.dashPipsEl.ownerDocument;

    // 仅在最大冲刺层数变化时重建灯笼节点；60Hz 充能期间原地更新 class 与宽度，零 replaceChildren / 零 SVG 重解析
    if (this.dashPipNodes.length !== maxCharges) {
      this.dashPipsEl.replaceChildren();
      this.dashPipNodes = [];
      for (let i = 0; i < maxCharges; i++) {
        const pip = createEl(doc, 'div', 'iw-dash-pip');
        const iconReady = createIconSpan(doc, renderLanternSvg(true, 18));
        const iconEmpty = createIconSpan(doc, renderLanternSvg(false, 18));
        iconReady.style.display = 'none';
        iconEmpty.style.display = '';

        const bar = createEl(doc, 'div', 'iw-dash-refill-bar');
        bar.style.display = 'none';
        const fill = createEl(doc, 'div', 'iw-dash-refill-fill');
        fill.style.transform = 'scaleX(0)';
        bar.appendChild(fill);

        pip.append(iconReady, iconEmpty, bar);
        this.dashPipsEl.appendChild(pip);
        this.dashPipNodes.push({
          pip,
          iconReady,
          iconEmpty,
          bar,
          fill,
          lastReady: null,
          lastShowBar: null,
          lastFillTransform: 'scaleX(0)',
        });
      }
    }

    for (let i = 0; i < maxCharges; i++) {
      const node = this.dashPipNodes[i]!;
      const ready = i < charges;
      if (ready !== node.lastReady) {
        node.lastReady = ready;
        node.pip.classList.toggle('is-ready', ready);
        node.iconReady.style.display = ready ? '' : 'none';
        node.iconEmpty.style.display = ready ? 'none' : '';
      }

      const showBar = i === charges && refillPct > 0;
      if (showBar !== node.lastShowBar) {
        node.lastShowBar = showBar;
        node.bar.style.display = showBar ? '' : 'none';
      }
      if (showBar) {
        const nextTransform = `scaleX(${(refillPct / 100).toFixed(2)})`;
        if (nextTransform !== node.lastFillTransform) {
          node.lastFillTransform = nextTransform;
          node.fill.style.transform = nextTransform;
        }
      }
    }
  }

  private renderBuildDrawer(state: HudUIState): void {
    if (!this.drawerEl) return;
    const wicks = state.wicks ?? [];
    const weapons = state.weapons ?? [];
    const ownedItemIds = state.ownedItemIds ?? [];
    const kills = Number.isFinite(state.kills) ? Math.max(0, Math.floor(state.kills!)) : 0;

    // 60Hz 热路径零数组分配脏键：剔除高频跳动的 kills 与未在抽屉展示的 wick.stacks，
    // 仅在构筑结构变更时重建抽屉 DOM，斩墨数则原地更新 textContent
    let wickKey = '';
    for (let i = 0; i < wicks.length; i++) {
      const w = wicks[i]!;
      wickKey += `${i > 0 ? ',' : ''}${w.id}:${w.sect}:${w.secondarySect ?? ''}`;
    }
    let weaponKey = '';
    for (let i = 0; i < weapons.length; i++) {
      const wp = weapons[i]!;
      weaponKey += `${i > 0 ? ',' : ''}${wp.id}:${wp.tier}`;
    }
    let itemKey = '';
    for (let i = 0; i < ownedItemIds.length; i++) {
      itemKey += i > 0 ? `,${ownedItemIds[i]!}` : ownedItemIds[i]!;
    }
    const isFinalNight = state.night >= (state.maxNights ?? MAX_NIGHTS);
    const baseMultBonus =
      typeof state.allHandBaseMultBonus === 'number' && Number.isFinite(state.allHandBaseMultBonus)
        ? Math.max(0, Math.floor(state.allHandBaseMultBonus))
        : 0;
    const key = `${state.walkerId}|${isFinalNight ? 1 : 0}|${baseMultBonus}|${wickKey}|${weaponKey}|${itemKey}|${summarizeDrawerManualLevels(state.manualLevels)}|${summarizeDrawerStats(state.stats, state.armor)}`;

    if (key === this.lastDrawerKey) {
      if (this.drawerWalkerTitleEl && kills !== this.lastDrawerKills) {
        this.lastDrawerKills = kills;
        this.drawerWalkerTitleEl.textContent = `行者 · ${this.drawerWalkerName}（斩墨 ${kills}）`;
      }
      for (let i = 0; i < this.drawerWickStackNodes.length; i++) {
        const node = this.drawerWickStackNodes[i]!;
        const rawStacks = wicks[i]?.stacks;
        const nextStacks =
          typeof rawStacks === 'number' && Number.isFinite(rawStacks)
            ? Math.max(0, Math.floor(rawStacks))
            : 0;
        if (nextStacks !== node.lastStacks) {
          node.lastStacks = nextStacks;
          node.el.style.display = nextStacks > 0 ? '' : 'none';
          node.el.textContent = nextStacks > 0 ? `叠 ${nextStacks} 层` : '';
        }
      }
      return;
    }
    this.lastDrawerKey = key;
    this.drawerWickStackNodes = [];

    const doc = this.drawerEl.ownerDocument;
    this.drawerEl.replaceChildren();

    const walker = WALKERS_BY_ID[state.walkerId];
    const resonances = computeSectResonanceView(wicks, WICKS_BY_ID, SECTS);

    const makeSection = (titleText: string): HTMLDivElement => {
      const sec = createEl(doc, 'div');
      sec.appendChild(createEl(doc, 'div', 'iw-drawer-section-title', titleText));
      return sec;
    };

    // 1. 行者与属性（缓存标题节点，便于 60Hz 击杀跳动原地改写 textContent）
    const walkerSec = createEl(doc, 'div');
    const walkerTitleEl = createEl(
      doc,
      'div',
      'iw-drawer-section-title',
      `行者 · ${walker.name}（斩墨 ${kills}）`,
    );
    walkerSec.appendChild(walkerTitleEl);
    this.drawerWalkerTitleEl = walkerTitleEl;
    this.drawerWalkerName = walker.name;
    this.lastDrawerKills = kills;
    const walkerList = createEl(doc, 'div', 'iw-drawer-list');
    for (const p of walker.pros) {
      const row = createEl(doc, 'div', 'iw-drawer-row');
      row.appendChild(createEl(doc, 'span', undefined, `+ ${p}`));
      walkerList.appendChild(row);
    }
    for (const c of walker.cons) {
      walkerList.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', `- ${c}`));
    }
    if (state.stats) {
      const s = state.stats;
      const passiveMods = collectPassiveRuleModifiers(wicks, WICKS_BY_ID);
      const effectiveDrawSpeed = Math.min(
        PLAYER_STAT_BOUNDS.maxDrawSpeed,
        (s.drawSpeed ?? 1) / passiveMods.drawIntervalMult,
      );
      const effectiveHandLimit = Math.min(
        PLAYER_STAT_BOUNDS.maxHandLimit,
        Math.max(1, Math.round((s.handLimit ?? 8) + passiveMods.maxHandSizeDelta)),
      );
      const addStatRow = (label: string, val: string) => {
        const r = createEl(doc, 'div', 'iw-drawer-row');
        r.append(createEl(doc, 'span', undefined, label), createEl(doc, 'span', undefined, val));
        walkerList.appendChild(r);
      };
      addStatRow(
        '伤害倍率 / 攻速',
        `${Math.round((s.damagePct ?? 1) * 100)}% / ${Math.round((s.attackSpeed ?? 1) * 100)}%`,
      );
      addStatRow(
        '暴击 / 闪避',
        `${Math.round((s.critChance ?? 0.05) * 100)}% / ${Math.round((s.dodge ?? 0) * 100)}%`,
      );
      const rawArmor = s.armor ?? state.armor ?? 0;
      const armorVal = Number.isFinite(rawArmor) ? Math.round(rawArmor) : 0;
      const armorText =
        armorVal > 0
          ? `${armorVal} (减伤${Math.round(computeHyperbolicArmorReduction(armorVal) * 100)}%)`
          : armorVal < 0
            ? `${armorVal} (承伤+${Math.round(Math.min(1, Math.abs(armorVal) / 15) * 100)}%)`
            : '0';
      const rawRegen = s.hpRegen ?? 0;
      const regenVal = Number.isFinite(rawRegen) ? Number(rawRegen.toFixed(1)) : 0;
      const regenText = `${regenVal >= 0 ? '+' : ''}${regenVal}/s`;
      addStatRow('护甲 / 生命回复', `${armorText} / ${regenText}`);
      addStatRow(
        '摸牌速度 / 手牌上限',
        `${Math.round(effectiveDrawSpeed * 100)}% / ${effectiveHandLimit}`,
      );
    }
    walkerSec.appendChild(walkerList);

    // 2. 灯芯顺序 + 实时叠层数 + 当前构筑方向 + 同阶段顺位优化提示
    const buildProfile = deriveBuildTargetProfile(wicks, WICKS_BY_ID, SECTS);
    const wickSec = makeSection(
      buildProfile
        ? `灯芯触发顺序（左 → 右 · ${buildProfile.summaryBadge}）`
        : '灯芯触发顺序（左 → 右）',
    );
    const wickList = createEl(doc, 'div', 'iw-drawer-list');
    if (wicks.length === 0) {
      wickList.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', '尚未装备灯芯'));
    } else {
      wicks.forEach((w, idx) => {
        const def = WICKS_BY_ID[w.id];
        const stacks = Number.isFinite(w.stacks) ? Math.max(0, Math.floor(w.stacks)) : 0;
        const r = createEl(doc, 'div', 'iw-drawer-row');
        const nameWrap = createEl(doc, 'span', 'iw-drawer-wick-name');
        nameWrap.appendChild(createEl(doc, 'span', undefined, `#${idx + 1} ${def?.name ?? w.id}`));
        const stackPill = createEl(
          doc,
          'span',
          'iw-drawer-stack-pill',
          stacks > 0 ? `叠 ${stacks} 层` : '',
        );
        stackPill.style.display = stacks > 0 ? '' : 'none';
        nameWrap.appendChild(stackPill);
        this.drawerWickStackNodes.push({ el: stackPill, lastStacks: stacks });
        r.append(nameWrap, createEl(doc, 'span', 'iw-drawer-row-muted', def?.shortEffect ?? ''));
        wickList.appendChild(r);
      });
    }
    wickSec.appendChild(wickList);
    const drawerOrderOpt = analyzeWickOrderOptimization(wicks, WICKS_BY_ID);
    if (drawerOrderOpt) {
      const tipPrefix = isFinalNight ? '⚡ 下局可调序：' : '⚡ 夜市可调序：';
      wickSec.appendChild(
        createEl(doc, 'div', 'iw-drawer-order-tip', `${tipPrefix}${drawerOrderOpt.tipText}`),
      );
    }

    // 3. 门派共鸣
    const sectSec = makeSection('门派 2 / 3 / 5 共鸣');
    const sectList = createEl(doc, 'div', 'iw-drawer-list');
    if (resonances.length === 0) {
      sectList.appendChild(createEl(doc, 'div', 'iw-drawer-row-muted', '暂无门派进度'));
    } else {
      for (const r of resonances) {
        const row = createEl(doc, 'div', 'iw-drawer-row');
        const left = createEl(doc, 'span', undefined, r.progressLabel);
        left.style.color = r.color;
        left.style.fontWeight = '700';
        const right = createEl(
          doc,
          'span',
          'iw-drawer-row-muted',
          r.activeTier ? r.activeTier.label : `还差 ${r.neededForNext} 件激活`,
        );
        row.append(left, right);
        sectList.appendChild(row);
      }
    }
    sectSec.appendChild(sectList);

    // 4. 已升级诀谱（严格对齐 handPowerMult、5 杂临时 +1 级与每日异象全局倍率加成，标出当前构筑主力牌型）
    const miscTempBonus = countEquippedSects(wicks, WICKS_BY_ID).misc >= 5 ? 1 : 0;
    const coreHandSet = buildProfile ? new Set(buildProfile.targetHandTypes) : null;
    const manualNotes: string[] = [];
    if (miscTempBonus > 0) manualNotes.push('墨海通玄：全+1级');
    if (baseMultBonus > 0) manualNotes.push(`赤月焚纸：全+${baseMultBonus}倍`);
    const manualSec = makeSection(
      manualNotes.length > 0 ? `已升级诀谱（${manualNotes.join(' · ')}）` : '已升级诀谱',
    );
    const manualList = createEl(doc, 'div', 'iw-drawer-list');
    const upgradedHands = HAND_TYPES_ASCENDING.filter(
      (h) => resolveEffectiveManualLevel(h, state.manualLevels).effectiveLevel > 1,
    );
    if (coreHandSet && upgradedHands.length > 1) {
      upgradedHands.sort((a, b) => (coreHandSet.has(b) ? 1 : 0) - (coreHandSet.has(a) ? 1 : 0));
    }
    if (upgradedHands.length === 0) {
      manualList.appendChild(
        createEl(
          doc,
          'div',
          'iw-drawer-row-muted',
          miscTempBonus > 0 ? '全牌型基础 Lv.1（墨海通玄临时 +1 级）' : '全部牌型均为 Lv.1',
        ),
      );
    } else {
      for (const h of upgradedHands) {
        const entry = HAND_BASE_STATS[h];
        const resolved = resolveEffectiveManualLevel(h, state.manualLevels);
        const lv = resolved.effectiveLevel;
        const effLv = lv + miscTempBonus;
        const chips = entry.baseChips + (effLv - 1) * entry.chipsPerLevel;
        const mult = Math.max(1, entry.baseMult + (effLv - 1) * entry.multPerLevel + baseMultBonus);
        const powerMult = resolveHandPowerMult(h, 1, entry.handPowerMult);
        const effectiveBase = Math.round(chips * Math.max(1, mult * powerMult));
        const scoreSummary =
          powerMult !== 1
            ? `${chips}×${mult}×${powerMult} → ${effectiveBase}`
            : `${chips}×${mult} = ${effectiveBase}`;
        const row = createEl(doc, 'div', 'iw-drawer-row');
        const inheritSuffix = resolved.inheritedFrom !== null ? '(承)' : '';
        if (resolved.inheritedFrom !== null) {
          const inheritDesc = `自身 Lv.${resolved.ownLevel}，继承「${HAND_BASE_STATS[resolved.inheritedFrom].name}」Lv.${resolved.effectiveLevel}`;
          row.title =
            miscTempBonus > 0
              ? `${inheritDesc}；含「5杂 · 墨海通玄」临时 +${miscTempBonus} 级（生效 Lv.${effLv}）`
              : inheritDesc;
        }
        const leftWrap = createEl(doc, 'span', 'iw-drawer-manual-name');
        leftWrap.appendChild(
          createEl(
            doc,
            'span',
            undefined,
            miscTempBonus > 0
              ? `${entry.name} Lv.${lv}+${miscTempBonus}${inheritSuffix}`
              : `${entry.name} Lv.${lv}${inheritSuffix}`,
          ),
        );
        if (coreHandSet?.has(h)) {
          leftWrap.appendChild(createEl(doc, 'span', 'iw-drawer-core-pill', '✦ 主力'));
        }
        row.append(leftWrap, createEl(doc, 'span', 'iw-drawer-row-muted', scoreSummary));
        manualList.appendChild(row);
      }
    }
    manualSec.appendChild(manualList);

    // 优先展示「行者属性 → 已装兵刃 → 已持夜市器物 → 灯芯顺序 → 门派共鸣 → 已升级诀谱」，
    // 让战中按 [Tab] 2 秒内无需滚动即可速览夜市兵刃/器物与核心构筑
    const sections: HTMLElement[] = [walkerSec];

    // 2. 已装兵刃（仅当传入 weapons 时展示，零破坏旧调用方）
    const weaponSnapshots = buildWeaponBuildSnapshot(weapons);
    if (weaponSnapshots.length > 0) {
      const weaponSec = makeSection(`已装兵刃（${weaponSnapshots.length} / ${walker.weaponSlots}）`);
      const wpWrap = createEl(doc, 'div', 'iw-service-row');
      for (const wp of weaponSnapshots) {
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
      weaponSec.appendChild(wpWrap);
      sections.push(weaponSec);
    }

    // 3. 已持夜市器物（仅当传入 ownedItemIds 且非空时展示）
    const ownedItems = buildOwnedItemsSummary(ownedItemIds);
    if (ownedItems.length > 0) {
      const totalOwned = ownedItems.reduce((sum, entry) => sum + entry.count, 0);
      const ownedSec = makeSection(`已持夜市器物（${totalOwned} 件）`);
      const ownedWrap = createEl(doc, 'div', 'iw-owned-items-wrap');
      for (const entry of ownedItems) {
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
      ownedSec.appendChild(ownedWrap);
      sections.push(ownedSec);
    }

    sections.push(wickSec, sectSec, manualSec);
    this.drawerEl.append(...sections);
  }

  destroy(): void {
    if (this.keydownHandler && this.tlPanel?.ownerDocument.defaultView) {
      this.tlPanel.ownerDocument.defaultView.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.tlPanel?.remove();
    this.trPanel?.remove();
    this.drawerEl?.remove();
    this.tlPanel = null;
    this.trPanel = null;
    this.drawerEl = null;
    this.hpFillEl = null;
    this.hpTextEl = null;
    this.armorBadgeEl = null;
    this.dashPipsEl = null;
    this.nightTitleEl = null;
    this.timerEl = null;
    this.inkValEl = null;
    this.interestEl = null;
    this.walkerChipEl = null;
    this.drawerToggleBtn = null;
    this.lastState = null;
    this.dashPipNodes = [];
    this.lastDashKey = '';
    this.lastNightKey = '';
    this.lastDrawerKey = '';
    this.drawerWalkerTitleEl = null;
    this.drawerWalkerName = '';
    this.lastDrawerKills = null;
    this.drawerWickStackNodes = [];
    this.lastShowCorner = null;
    this.lastHpTransform = '';
    this.lastHpLow = null;
    this.lastHpText = '';
    this.lastArmorValue = null;
    this.lastTimerText = '';
    this.lastTimerUrgent = null;
    this.lastInkText = '';
    this.lastInterestKey = '';
    this.lastInterestText = '';
    this.lastInterestTitle = '';
    this.lastInterestMaxed = null;
    this.lastWalkerId = null;
    this.drawerOpen = false;
  }
}
