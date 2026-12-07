import {
  ELEMENT_META,
  HAND_BASE_STATS,
  MAX_MANUAL_LEVEL,
  SHOP_ITEMS_BY_ID,
  WALKERS_BY_ID,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS_BY_ID,
  resolveEffectiveManualLevel,
} from '../data';
import { countEquippedSects, resolveHandPowerMult } from '../sim/cards/scoring';
import type { ActiveWaxSeal } from '../sim/cards/types';
import {
  ELEMENTS,
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ElementType,
  type HandType,
  type PlayerStats,
  type WeaponId,
  type WeaponTier,
} from '../sim/contracts';
import { META_SAVE_KEY } from '../sim/meta';
import {
  SHOP_WEAPON_CATALOG,
  canLeaveShop,
  computeNightInterest,
  getCurrentRerollPrice,
  settleNightEndEconomy,
} from '../sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../sim/shop/types';
import { WickBarUI } from './WickBarUI';
import {
  SHOP_DECK_SEAL_FILTER_ORDER,
  SHOP_DECK_SEAL_FULL_LABELS,
  SHOP_DECK_SEAL_SHORT_LABELS,
  analyzeWickOrderOptimization,
  buildCardPackChoicesViewModel,
  buildDeckBuildGroupsView,
  buildDeckOverviewViewModel,
  buildDeckRankDistributionView,
  buildManualPackChoicesViewModel,
  buildManualPackDeckSummary,
  buildOwnedItemsSummary,
  buildShopShelfViewModels,
  computeEquippedWickDeckSpotlight,
  computeFirstShopGuidance,
  computePackChoicesBuildHealthImpacts,
  computeShopDeckBuildHealth,
  computeShopDeckCraftGuidance,
  computeShopShelfDeckSpotlight,
  computeWeaponSellRefund,
  computeWickSellRefund,
  estimateBossEveReadiness,
  estimateWickOrderGain,
  formatBossEvePackImpactBadge,
  formatPlayerStatsView,
  formatShopDeckFilterStatus,
  formatShopLampTierPill,
  formatShopPhaseBadge,
  getDeckCardActionEligibility,
  getWickOrderMovedIndices,
  hasActiveShopDeckFilter,
  matchesShopDeckCardFilter,
  previewBossEveReadinessAction,
  previewItemPurchaseStats,
  previewManualPackShelfHover,
  previewShopDeckBuildHealthAction,
  previewShopEconomyDelta,
  previewWeaponPurchase,
  previewWeaponSellImpact,
  previewWickPurchaseResonance,
  previewWickSellImpact,
  sortDeckCards,
  type ActiveDeckCraftMode,
  type BossEveReadinessPreviewAction,
  type BossEveReadinessViewModel,
  type DeckServiceInteractMode,
  type FirstShopGuidance,
  type FirstShopMechanicId,
  type ShopDeckBuildHealth,
  type ShopDeckBuildHealthDelta,
  type ShopDeckFilterDimension,
  type ShopDeckFilterState,
  type ShopDeckSealFilter,
  type ShopDeckSortMode,
  type ShopEconomyDeltaInput,
  type ShopShelfDeckSpotlight,
  type StatPreviewDelta,
  type WickOrderGainEstimate,
  type WickOrderOptimization,
} from './shopViewModel';
import {
  createEl,
  createIconSpan,
  injectInkwickStyles,
  renderDualLotusSvg,
  renderElementSvg,
  renderInkDropSvg,
  renderSealSvg,
} from './styles';
import { deriveBuildTargetProfile, getBossNightLabel } from './viewModels';

export type DeckInteractMode = DeckServiceInteractMode;

export interface ShopUICallbacks {
  readonly onBuySlot?: (slotIndex: number) => void;
  readonly onToggleLock?: (slotIndex: number) => void;
  readonly onReroll?: () => void;
  readonly onPickPackCard?: (choiceIndex: number) => void;
  readonly onSkipPack?: () => void;
  readonly onPickManual?: (choiceIndex: number) => void;
  readonly onSkipManual?: () => void;
  readonly onAddCard?: () => void;
  readonly onIncinerateCard?: (cardId: string) => void;
  readonly onApplySeal?: (cardId: string, seal: ActiveWaxSeal) => void;
  readonly onDyeCard?: (cardId: string, targetElement: ElementType) => void;
  readonly onTuneCardRank?: (cardId: string, delta: 1 | -1) => void;
  readonly onDuplicateCard?: (cardId: string) => void;
  readonly onReorderWicks?: (fromIndex: number, toIndex: number) => void;
  readonly onSellWick?: (slotIndex: number) => void;
  readonly onSellWeapon?: (slotIndex: number) => void;
  readonly onNextNight?: () => void;
  /** 可选一键打开「墨烛图鉴 [C]」浮窗（传入时在夜市顶栏展示轻量图鉴按钮，查融合配方与灯芯） */
  readonly onOpenCodex?: () => void;
  /** 可选一键打开「游戏设置 [Esc]」浮窗（传入时在夜市顶栏展示轻量设置按钮） */
  readonly onOpenSettings?: () => void;
}

export interface ShopUIUpdateOptions {
  /** 显式覆盖是否显示「初入夜市（第 1 夜）」新手 3 步指引（省略时仅在第 1 夜且未关闭/未完成新手引导时自动显示） */
  readonly showFirstShopGuide?: boolean;
}

const FIRST_SHOP_GUIDE_DISMISSED_KEY = 'inkwick_shop_guide_dismissed_v1';
const ONBOARDING_COMPLETED_KEY = 'inkwick_onboarding_v1';

function readFirstShopGuideSuppressed(storage?: Pick<Storage, 'getItem'> | null): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(FIRST_SHOP_GUIDE_DISMISSED_KEY) === '1') {
      return true;
    }
    const rawOnboarding = storage.getItem(ONBOARDING_COMPLETED_KEY);
    if (rawOnboarding) {
      const parsed = JSON.parse(rawOnboarding) as { completed?: unknown } | null;
      if (parsed && typeof parsed === 'object' && parsed.completed === true) {
        return true;
      }
    }
    const rawMeta = storage.getItem(META_SAVE_KEY);
    if (rawMeta) {
      const parsedMeta = JSON.parse(rawMeta) as {
        lifetimeStats?: { totalRuns?: unknown; highestNightReached?: unknown } | null;
      } | null;
      const totalRuns = parsedMeta?.lifetimeStats?.totalRuns;
      const highestNightReached = parsedMeta?.lifetimeStats?.highestNightReached;
      if (
        (typeof totalRuns === 'number' && Number.isFinite(totalRuns) && totalRuns >= 1) ||
        (typeof highestNightReached === 'number' &&
          Number.isFinite(highestNightReached) &&
          highestNightReached >= 2)
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function writeFirstShopGuideDismissed(storage?: Pick<Storage, 'setItem'> | null): void {
  if (!storage) return;
  try {
    storage.setItem(FIRST_SHOP_GUIDE_DISMISSED_KEY, '1');
  } catch {
    // 存储不可用时静默回退为内存关闭态
  }
}

const WEAPON_NAME_MAP: Readonly<Record<WeaponId, string>> = Object.fromEntries(
  SHOP_WEAPON_CATALOG.map((w) => [w.id, w.name]),
) as Readonly<Record<WeaponId, string>>;

/**
 * 《墨烛牌局》三栏水墨夜市界面（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 安全规范）：
 * - 左栏：8 格货架（武器×2、灯芯×2、道具×2、符牌包×1、秘籍卷轴×1）+ 武器合成升阶高亮 + 锁定 + 递增刷新
 * - 中栏：完整牌组（每张牌蜡封一眼看清）+ 加牌 / 焚化 / 染墨 / 调点 ±1 / 拓印 / 四色封蜡服务
 * - 右栏：2 秒构筑总览（嵌入式可拖拽 5 槽 WickBarUI + 门派 2/3/5 共鸣 + 卖出返还 + 武器槽 + 10 诀谱 + 13 属性）
 */
export class ShopUI {
  private rootEl: HTMLDivElement | null = null;
  private topbarEl: HTMLDivElement | null = null;
  private guideStripEl: HTMLDivElement | null = null;
  private bossReadinessStripEl: HTMLDivElement | null = null;
  private bossReadyBadgeEl: HTMLSpanElement | null = null;
  private bossReadySummaryEl: HTMLSpanElement | null = null;
  private bossReadyOffensePillEl: HTMLSpanElement | null = null;
  private bossReadyDefensePillEl: HTMLSpanElement | null = null;
  private bossReadyAdviceTagEl: HTMLSpanElement | null = null;
  private bossReadyAdviceTextEl: HTMLSpanElement | null = null;
  private bossReadyHintEl: HTMLSpanElement | null = null;
  private baseBossReadiness: BossEveReadinessViewModel | null = null;
  private baseDeckBuildHealth: ShopDeckBuildHealth | null = null;
  private activeDeckBuildHealthDelta: ShopDeckBuildHealthDelta | null = null;
  private deckHealthSlotEl: HTMLDivElement | null = null;
  private deckHealthBarEl: HTMLDivElement | null = null;
  private deckHealthPillEl: HTMLSpanElement | null = null;
  private deckHealthMetricEl: HTMLSpanElement | null = null;
  private hoveredBossReadinessAction: BossEveReadinessPreviewAction | null = null;
  private packBossContextEl: HTMLDivElement | null = null;
  private packBossContextBaseText = '';
  private packBossContextBaseTier = '';
  private packHealthContextEl: HTMLDivElement | null = null;
  private packHealthContextBaseText = '';
  private packHealthContextBaseTier = '';
  private shelfPhaseEl: HTMLSpanElement | null = null;
  private shelfColBodyEl: HTMLDivElement | null = null;
  private shelfFooterEl: HTMLDivElement | null = null;
  private deckColSubEl: HTMLSpanElement | null = null;
  private deckColBodyEl: HTMLDivElement | null = null;
  private overviewBodyEl: HTMLDivElement | null = null;
  private packModalHostEl: HTMLDivElement | null = null;
  private firstShopGuideDismissed = false;
  private firstShopPowerAcquiredNight: number | null = null;
  private lastShowFirstShopGuideOption: boolean | undefined = undefined;
  private activeFirstShopGuide: FirstShopGuidance | null = null;
  private hoveredGuideMechanic: FirstShopMechanicId | null = null;
  private rerollBtnEl: HTMLButtonElement | null = null;

  private wickBar = new WickBarUI({
    onReorder: (from, to) => this.callbacks.onReorderWicks?.(from, to),
  });

  private deckMode: DeckInteractMode = 'browse';
  private deckSortMode: ShopDeckSortMode = 'element';
  private hoveredRankFilter: number | null = null;
  private pinnedRankFilter: number | null = null;
  private hoveredElementFilter: ElementType | null = null;
  private pinnedElementFilter: ElementType | null = null;
  private hoveredSealFilter: ShopDeckSealFilter | null = null;
  private pinnedSealFilter: ShopDeckSealFilter | null = null;
  private hoveredShelfDeckSpotlight: ShopShelfDeckSpotlight | null = null;
  private deckRankSummaryHint = '';
  private deckRankStatusEl: HTMLSpanElement | null = null;
  private deckFilterClearBtnEl: HTMLButtonElement | null = null;
  private deckCardEls: {
    readonly id: string;
    readonly el: HTMLDivElement;
    readonly element: ElementType;
    readonly seal: ShopDeckSealFilter;
    readonly rank: number;
  }[] = [];
  private deckRankPillEls = new Map<number, HTMLButtonElement>();
  private deckElementPillEls = new Map<ElementType, HTMLButtonElement>();
  private deckSealPillEls = new Map<ShopDeckSealFilter, HTMLButtonElement>();
  private selectedSeal: ActiveWaxSeal = 'gold_wax';
  private selectedDyeElement: ElementType = 'ember';
  private userPickedDyeElement = false;
  private hoveredWeaponSlotIndex: number | null = null;
  private hoveredSellWeaponSlotIndex: number | null = null;
  private weaponPreviewBannerEl: HTMLDivElement | null = null;
  private inkBalanceEl: HTMLSpanElement | null = null;
  private inkBalanceValEl: HTMLSpanElement | null = null;
  private interestPillEl: HTMLSpanElement | null = null;
  private baseInkBalanceText = '';
  private baseInterestPillText = '';
  private baseInterestIsMax = false;
  private baseInterestIsFinal = false;
  private hoveredEconomyDelta: ShopEconomyDeltaInput | null = null;
  private weaponGridEl: HTMLDivElement | null = null;
  private weaponSlotEls: {
    readonly el: HTMLDivElement;
    readonly id: WeaponId | null;
    readonly tier: WeaponTier | null;
    readonly index: number;
  }[] = [];
  private prevWeaponsSignature: { readonly id: WeaponId; readonly tier: WeaponTier }[] | null = null;
  private recentlyUpdatedWeaponIndices = new Set<number>();
  private hoveredItemId: string | null = null;
  private statLineEls = new Map<
    keyof PlayerStats,
    {
      readonly line: HTMLDivElement;
      readonly valueEl: HTMLSpanElement;
      readonly baseText: string;
      readonly baseToneClass: string;
    }
  >();
  private statPreviewBannerEl: HTMLDivElement | null = null;
  private prevOwnedItemCounts = new Map<string, number>();
  private recentlyBoughtItemIds = new Set<string>();
  private prevStatsSnapshot: PlayerStats | null = null;
  private recentlyChangedStats = new Set<keyof PlayerStats>();
  private prevManualLevels: Partial<Record<HandType, number>> | null = null;
  private recentlyUpgradedManuals = new Set<HandType>();
  private hoveredManualSlotIndex: number | null = null;
  private manualPreviewBannerEl: HTMLDivElement | null = null;
  private manualCellEls = new Map<
    HandType,
    {
      readonly cell: HTMLDivElement;
      readonly lvEl: HTMLSpanElement;
      readonly baseLvText: string;
      readonly baseTitle: string;
    }
  >();
  private hoveredWickSlotIndex: number | null = null;
  private hoveredSellWickSlotIndex: number | null = null;
  private hoveredOptimizeWickOrder = false;
  private lastWickOrderOpt: WickOrderOptimization | null = null;
  private lastWickOrderGain: WickOrderGainEstimate | null = null;
  private wickPreviewBannerEl: HTMLDivElement | null = null;
  private wickMountEl: HTMLDivElement | null = null;
  private prevEquippedWickIds: Set<string> | null = null;
  private recentlyEquippedWickIds = new Set<string>();
  private prevDeckCardIds: Set<string> | null = null;
  private recentlyAddedCardIds = new Set<string>();
  private recentlyAddedCardLabels: string[] = [];
  private prevPriceMult: number | null = null;
  private recentlyDiscountedShelf = false;
  private toastMessage = '拖拽灯芯调序；悬停灯芯看共鸣、兵刃看合成、器物看属性';

  private lastState: ShopState | null = null;
  private lastPlayer: ShopPlayerSnapshot | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private readonly callbacks: ShopUICallbacks;

  constructor(callbacks: ShopUICallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(container: HTMLElement): void {
    this.destroy();
    injectInkwickStyles(container.ownerDocument);
    const doc = container.ownerDocument;

    const root = createEl(doc, 'div', 'iw-shop-backdrop');
    const topbar = createEl(doc, 'div', 'iw-panel iw-shop-topbar');
    const guideStrip = createEl(doc, 'div', 'iw-paper-panel iw-shop-guide-strip');
    guideStrip.style.display = 'none';
    const bossReadinessStrip = createEl(doc, 'div', 'iw-paper-panel iw-boss-readiness-strip');
    bossReadinessStrip.style.display = 'none';
    const cols = createEl(doc, 'div', 'iw-shop-columns');

    const makeColHead = (
      titleText: string,
      subText: string,
    ): { readonly head: HTMLDivElement; readonly sub: HTMLSpanElement } => {
      const head = createEl(doc, 'div', 'iw-shop-col-head');
      const sub = createEl(doc, 'span', undefined, subText);
      sub.style.fontSize = '11px';
      sub.style.color = '#B8AC97';
      head.append(createEl(doc, 'span', 'iw-shop-col-title', titleText), sub);
      return { head, sub };
    };

    // 左栏：货架
    const leftCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const leftHead = createEl(doc, 'div', 'iw-shop-col-head');
    const initialPhase = formatShopPhaseBadge(1);
    const shelfPhaseEl = createEl(doc, 'span', 'iw-shop-phase-pill', initialPhase.label);
    shelfPhaseEl.title = initialPhase.title;
    leftHead.append(createEl(doc, 'span', 'iw-shop-col-title', '夜市货架（8 格）'), shelfPhaseEl);
    const shelfBody = createEl(doc, 'div', 'iw-shop-scroll');
    const shelfFooter = createEl(doc, 'div', 'iw-shop-footer-bar');
    leftCol.append(leftHead, shelfBody, shelfFooter);

    // 中栏：牌组与封蜡
    const midCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const midHead = makeColHead('牌组与蜡封', '加牌 / 焚化 / 染墨调点拓印 / 封蜡');
    const deckHealthSlot = createEl(doc, 'div', 'iw-deck-health-slot');
    deckHealthSlot.style.display = 'none';
    const deckBody = createEl(doc, 'div', 'iw-shop-scroll');
    midCol.append(midHead.head, deckHealthSlot, deckBody);

    // 右栏：2 秒构筑总览
    const rightCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const rightHead = makeColHead('构筑总览（2 秒速读）', '灯芯可拖拽排序');
    const overviewBody = createEl(doc, 'div', 'iw-shop-scroll');
    rightCol.append(rightHead.head, overviewBody);

    cols.append(leftCol, midCol, rightCol);

    const packHost = createEl(doc, 'div');
    root.append(topbar, guideStrip, bossReadinessStrip, cols, packHost);
    container.appendChild(root);

    this.rootEl = root;
    this.topbarEl = topbar;
    this.guideStripEl = guideStrip;
    this.bossReadinessStripEl = bossReadinessStrip;
    this.shelfPhaseEl = shelfPhaseEl;
    this.shelfColBodyEl = shelfBody;
    this.shelfFooterEl = shelfFooter;
    this.deckColSubEl = midHead.sub;
    this.deckHealthSlotEl = deckHealthSlot;
    this.deckColBodyEl = deckBody;
    this.overviewBodyEl = overviewBody;
    this.packModalHostEl = packHost;

    const win = doc.defaultView;
    if (win && typeof win.addEventListener === 'function') {
      this.keydownHandler = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
        if (!this.rootEl || this.rootEl.style?.display === 'none') return;
        if (this.hasHigherModalOpen(doc)) return;

        if (this.deckMode !== 'browse') {
          e.preventDefault?.();
          e.stopImmediatePropagation?.();
          this.deckMode = 'browse';
          this.setEconomyHoverPreview(null);
          this.setBossReadinessHoverAction(null);
          if (this.lastState && this.lastPlayer) {
            this.renderDeckCol(this.lastState, this.lastPlayer);
          }
          return;
        }

        if (
          this.lastState?.pendingCardPack != null ||
          this.lastState?.pendingManualPack != null
        ) {
          return;
        }

        if (this.callbacks.onOpenSettings) {
          e.preventDefault?.();
          e.stopImmediatePropagation?.();
          this.callbacks.onOpenSettings();
        }
      };
      win.addEventListener('keydown', this.keydownHandler);
    }
  }

  private hasHigherModalOpen(doc: Document): boolean {
    if (
      doc.querySelector?.(
        '.iw-codex-backdrop.is-open, .iw-settings-backdrop.is-open, .iw-sandbox-backdrop.is-open',
      )
    ) {
      return true;
    }
    const settingsShell = doc.querySelector?.('.iw-meta-backdrop .iw-settings-shell');
    if (settingsShell) {
      const backdrop = (settingsShell.closest?.('.iw-meta-backdrop') ??
        settingsShell.parentElement) as HTMLElement | null;
      if (!backdrop || backdrop.style?.display !== 'none') {
        return true;
      }
    }
    return false;
  }

  setToast(message: string): void {
    this.toastMessage = message;
    if (this.lastState && this.lastPlayer) {
      this.renderShelfFooter(this.lastState, this.lastPlayer);
    }
  }

  update(
    state: ShopState,
    player: ShopPlayerSnapshot,
    options?: ShopUIUpdateOptions,
  ): void {
    const prevNight = this.lastState?.night ?? null;
    this.lastState = state;
    this.lastPlayer = player;
    this.lastShowFirstShopGuideOption = options?.showFirstShopGuide;
    if (!this.rootEl) return;

    this.hoveredItemId = null;
    this.hoveredEconomyDelta = null;
    this.hoveredBossReadinessAction = null;
    this.activeDeckBuildHealthDelta = null;
    this.hoveredRankFilter = null;
    this.hoveredElementFilter = null;
    this.hoveredSealFilter = null;
    this.hoveredShelfDeckSpotlight = null;
    this.hoveredManualSlotIndex = null;

    if (prevNight !== null && prevNight !== state.night) {
      this.recentlyUpgradedManuals.clear();
      this.prevManualLevels = null;
      this.hoveredManualSlotIndex = null;
      this.recentlyEquippedWickIds.clear();
      this.prevEquippedWickIds = null;
      this.recentlyAddedCardIds.clear();
      this.recentlyAddedCardLabels = [];
      this.prevDeckCardIds = null;
      this.recentlyDiscountedShelf = false;
      this.prevPriceMult = null;
      this.hoveredWickSlotIndex = null;
      this.hoveredSellWickSlotIndex = null;
      this.hoveredOptimizeWickOrder = false;
      this.lastWickOrderOpt = null;
      this.lastWickOrderGain = null;
      this.recentlyUpdatedWeaponIndices.clear();
      this.prevWeaponsSignature = null;
      this.hoveredWeaponSlotIndex = null;
      this.hoveredSellWeaponSlotIndex = null;
      this.deckMode = 'browse';
      this.pinnedRankFilter = null;
      this.pinnedElementFilter = null;
      this.pinnedSealFilter = null;
      this.userPickedDyeElement = false;
      if (state.night === 1) {
        this.firstShopGuideDismissed = false;
        this.firstShopPowerAcquiredNight = null;
      } else {
        this.firstShopPowerAcquiredNight = null;
      }
    }

    const nextWeaponSig = player.weapons.map((w) => ({ id: w.id, tier: w.tier }));
    if (this.prevWeaponsSignature !== null) {
      const prevSig = this.prevWeaponsSignature;
      const sameWeapons =
        prevSig.length === nextWeaponSig.length &&
        prevSig.every(
          (p, idx) => p.id === nextWeaponSig[idx]!.id && p.tier === nextWeaponSig[idx]!.tier,
        );

      if (!sameWeapons) {
        const prevCounts = new Map<string, number>();
        for (let i = 0; i < prevSig.length; i++) {
          const k = `${prevSig[i]!.id}:${prevSig[i]!.tier}`;
          prevCounts.set(k, (prevCounts.get(k) ?? 0) + 1);
        }
        const nextCounts = new Map<string, number>();
        for (let i = 0; i < nextWeaponSig.length; i++) {
          const k = `${nextWeaponSig[i]!.id}:${nextWeaponSig[i]!.tier}`;
          nextCounts.set(k, (nextCounts.get(k) ?? 0) + 1);
        }

        const addedPairs: { readonly id: WeaponId; readonly tier: WeaponTier; readonly delta: number }[] = [];
        for (const [k, nextCount] of nextCounts.entries()) {
          const prevCount = prevCounts.get(k) ?? 0;
          if (nextCount > prevCount) {
            const [id, tierStr] = k.split(':') as [WeaponId, string];
            addedPairs.push({
              id,
              tier: Number(tierStr) as WeaponTier,
              delta: nextCount - prevCount,
            });
          }
        }

        if (addedPairs.length === 0) {
          this.recentlyUpdatedWeaponIndices.clear();
        } else {
          const prefixIntact =
            nextWeaponSig.length > prevSig.length &&
            prevSig.every(
              (p, idx) => p.id === nextWeaponSig[idx]!.id && p.tier === nextWeaponSig[idx]!.tier,
            );

          if (prefixIntact) {
            for (let i = prevSig.length; i < nextWeaponSig.length; i++) {
              this.recentlyUpdatedWeaponIndices.add(i);
            }
          } else {
            this.recentlyUpdatedWeaponIndices.clear();
            const maxAddedTier = Math.max(...addedPairs.map((p) => p.tier));
            for (const pair of addedPairs) {
              if (pair.tier !== maxAddedTier) continue;
              let remaining = pair.delta;
              for (let i = nextWeaponSig.length - 1; i >= 0 && remaining > 0; i--) {
                if (nextWeaponSig[i]!.id === pair.id && nextWeaponSig[i]!.tier === pair.tier) {
                  this.recentlyUpdatedWeaponIndices.add(i);
                  remaining -= 1;
                }
              }
            }
          }
        }
      }
    }
    this.prevWeaponsSignature = nextWeaponSig;

    const currentWickIds = new Set(player.wicks.map((w) => w.id));
    if (this.prevEquippedWickIds !== null) {
      let wickSetChanged = currentWickIds.size !== this.prevEquippedWickIds.size;
      for (const wickId of currentWickIds) {
        if (!this.prevEquippedWickIds.has(wickId)) {
          this.recentlyEquippedWickIds.add(wickId);
          wickSetChanged = true;
        }
      }
      for (const wickId of [...this.recentlyEquippedWickIds]) {
        if (!currentWickIds.has(wickId)) {
          this.recentlyEquippedWickIds.delete(wickId);
        }
      }
      if (wickSetChanged) {
        this.userPickedDyeElement = false;
      }
    }
    this.prevEquippedWickIds = currentWickIds;

    if (this.prevPriceMult !== null && state.priceMult < this.prevPriceMult) {
      this.recentlyDiscountedShelf = true;
    }
    if (state.priceMult >= 1) {
      this.recentlyDiscountedShelf = false;
    }
    this.prevPriceMult = state.priceMult;

    if (this.prevManualLevels !== null) {
      for (const h of HAND_TYPES_ASCENDING) {
        const prevLv = Math.max(1, Math.floor(this.prevManualLevels[h] ?? 1));
        const nextLv = Math.max(1, Math.floor(player.manualLevels[h] ?? 1));
        if (nextLv > prevLv) {
          this.recentlyUpgradedManuals.add(h);
        }
      }
    }
    this.prevManualLevels = { ...player.manualLevels };

    const nextOwnedCounts = new Map<string, number>();
    if (player.ownedItemIds) {
      for (let i = 0; i < player.ownedItemIds.length; i++) {
        const id = player.ownedItemIds[i]!;
        nextOwnedCounts.set(id, (nextOwnedCounts.get(id) ?? 0) + 1);
      }
    }

    this.recentlyBoughtItemIds.clear();
    this.recentlyChangedStats.clear();

    if (this.prevStatsSnapshot !== null) {
      for (const [itemId, nextCount] of nextOwnedCounts.entries()) {
        const prevCount = this.prevOwnedItemCounts.get(itemId) ?? 0;
        if (nextCount > prevCount) {
          this.recentlyBoughtItemIds.add(itemId);
        }
      }

      const statKeys = Object.keys(player.stats) as (keyof PlayerStats)[];
      for (let i = 0; i < statKeys.length; i++) {
        const key = statKeys[i]!;
        if (player.stats[key] !== this.prevStatsSnapshot[key]) {
          this.recentlyChangedStats.add(key);
        }
      }
    }

    this.prevOwnedItemCounts = nextOwnedCounts;
    this.prevStatsSnapshot = { ...player.stats };

    const nextDeckCardIds = new Set(player.deck.map((c) => c.id));
    if (this.prevDeckCardIds !== null) {
      const formatCardLabel = (c: (typeof player.deck)[number]): string => {
        const elName = ELEMENT_META[c.element]?.name ?? c.element;
        const sealSuffix = c.seal !== 'none' ? `·${WAX_SEALS[c.seal].name}` : '';
        return `${elName} ${c.rank}${sealSuffix}`;
      };
      const newlyAddedCards = player.deck.filter((c) => !this.prevDeckCardIds!.has(c.id));
      if (newlyAddedCards.length > 0) {
        this.recentlyAddedCardIds = new Set(newlyAddedCards.map((c) => c.id));
        this.recentlyAddedCardLabels = newlyAddedCards.map(formatCardLabel);
        const joinedLabels = this.recentlyAddedCardLabels.join('、');
        if (/^已购入新符牌（消耗 \d+ 墨）$/.test(this.toastMessage)) {
          this.toastMessage = this.toastMessage.replace(
            '已购入新符牌（',
            `已购入新符牌「${joinedLabels}」（`,
          );
        } else if (/^拓印成功：牌组新增 1 张复制符牌（消耗 \d+ 墨）$/.test(this.toastMessage)) {
          this.toastMessage = this.toastMessage.replace(
            '牌组新增 1 张复制符牌（',
            `「${joinedLabels}」已入牌组（`,
          );
        }
      } else {
        for (const id of [...this.recentlyAddedCardIds]) {
          if (!nextDeckCardIds.has(id)) {
            this.recentlyAddedCardIds.delete(id);
          }
        }
        this.recentlyAddedCardLabels =
          this.recentlyAddedCardIds.size > 0
            ? player.deck.filter((c) => this.recentlyAddedCardIds.has(c.id)).map(formatCardLabel)
            : [];
      }
    }
    this.prevDeckCardIds = nextDeckCardIds;

    const hasPendingPack = state.pendingCardPack !== null || state.pendingManualPack !== null;
    const deckVm = buildDeckOverviewViewModel(state, player);
    if (hasPendingPack) {
      this.deckMode = 'browse';
    } else if (this.deckMode === 'incinerate' && !deckVm.canIncinerate) {
      this.deckMode = 'browse';
    } else if (this.deckMode === 'apply_seal' && player.inkDrops < deckVm.sealPrices[this.selectedSeal]) {
      this.deckMode = 'browse';
    } else if (this.deckMode === 'dye' && !deckVm.canDye) {
      this.deckMode = 'browse';
    } else if ((this.deckMode === 'tune_up' || this.deckMode === 'tune_down') && !deckVm.canTune) {
      this.deckMode = 'browse';
    } else if (this.deckMode === 'duplicate' && !deckVm.canDuplicate) {
      this.deckMode = 'browse';
    }

    if (this.shelfPhaseEl) {
      const phaseBadge = formatShopPhaseBadge(state.night);
      this.shelfPhaseEl.textContent = phaseBadge.label;
      this.shelfPhaseEl.title = phaseBadge.title;
      this.shelfPhaseEl.classList.toggle('is-mid', state.night >= 7 && state.night <= 13);
      this.shelfPhaseEl.classList.toggle('is-late', state.night >= 14);
    }

    if (state.night === 1) {
      if (
        state.slots.some((s) => s.sold && s.category !== 'wick') ||
        state.pendingCardPack !== null ||
        state.pendingManualPack !== null
      ) {
        this.firstShopPowerAcquiredNight = 1;
      }
    } else {
      this.firstShopPowerAcquiredNight = null;
    }

    const storage = this.rootEl.ownerDocument.defaultView?.localStorage ?? null;
    const allowFirstShopGuide =
      options?.showFirstShopGuide === false
        ? false
        : options?.showFirstShopGuide === true
          ? !this.firstShopGuideDismissed
          : !this.firstShopGuideDismissed && !readFirstShopGuideSuppressed(storage);
    this.activeFirstShopGuide = allowFirstShopGuide
      ? computeFirstShopGuidance(state, player, WICKS_BY_ID, {
          powerAcquiredThisNight: this.firstShopPowerAcquiredNight === 1,
        })
      : null;

    if (this.deckColSubEl) {
      this.deckColSubEl.textContent =
        this.activeFirstShopGuide !== null
          ? this.activeFirstShopGuide.deckColHint
          : '加牌 / 焚化 / 染墨调点拓印 / 封蜡';
    }

    this.baseDeckBuildHealth = computeShopDeckBuildHealth(state, player, WICKS_BY_ID);

    this.renderTopbar(state, player);
    this.renderGuideStrip(state, player);
    this.renderBossReadinessStrip(state, player);
    this.renderShelf(state, player);
    this.renderShelfFooter(state, player);
    this.renderDeckCol(state, player);
    this.renderOverviewCol(state, player);
    this.renderPackModal(state, player);

    if (this.hoveredWickSlotIndex !== null) {
      const hoveredSlot = state.slots[this.hoveredWickSlotIndex];
      if (!hoveredSlot || hoveredSlot.category !== 'wick' || hoveredSlot.sold || hasPendingPack) {
        this.hoveredWickSlotIndex = null;
      }
    }
    if (this.hoveredSellWickSlotIndex !== null) {
      if (
        hasPendingPack ||
        this.hoveredSellWickSlotIndex < 0 ||
        this.hoveredSellWickSlotIndex >= player.wicks.length
      ) {
        this.hoveredSellWickSlotIndex = null;
      }
    }
    this.syncWickHoverPreview();

    if (this.hoveredWeaponSlotIndex !== null) {
      const hoveredSlot = state.slots[this.hoveredWeaponSlotIndex];
      if (!hoveredSlot || hoveredSlot.category !== 'weapon' || hoveredSlot.sold || hasPendingPack) {
        this.hoveredWeaponSlotIndex = null;
      }
    }
    if (this.hoveredSellWeaponSlotIndex !== null) {
      if (
        hasPendingPack ||
        this.hoveredSellWeaponSlotIndex < 0 ||
        this.hoveredSellWeaponSlotIndex >= player.weapons.length ||
        player.weapons.length <= 1
      ) {
        this.hoveredSellWeaponSlotIndex = null;
      }
    }
    this.syncWeaponHoverPreview();
    this.syncManualHoverPreview();
    this.syncEconomyHoverPreview();
    if (this.activeFirstShopGuide === null || hasPendingPack) {
      this.hoveredGuideMechanic = null;
    }
    this.syncGuideMechanicSpotlight();
  }

  private syncGuideMechanicSpotlight(): void {
    const active = this.activeFirstShopGuide !== null ? this.hoveredGuideMechanic : null;
    this.interestPillEl?.classList.toggle('is-guide-spotlight', active === 'interest');
    this.weaponGridEl?.classList.toggle('is-guide-spotlight', active === 'sell_weapon');
    this.rerollBtnEl?.classList.toggle('is-guide-spotlight', active === 'reroll');
  }

  private collectWickSlotElements(): HTMLElement[] {
    const root = this.wickMountEl;
    if (!root) return [];
    if (typeof root.querySelectorAll === 'function') {
      return Array.from(root.querySelectorAll<HTMLElement>('.iw-wick-slot'));
    }
    const slots: HTMLElement[] = [];
    const walk = (node: HTMLElement): void => {
      if (node.classList?.contains('iw-wick-slot')) {
        slots.push(node);
      }
      const kids = node.children;
      if (kids) {
        for (let i = 0; i < kids.length; i++) {
          walk(kids[i] as HTMLElement);
        }
      }
    };
    walk(root);
    return slots;
  }

  private syncWickHoverPreview(): void {
    const slotEls = this.collectWickSlotElements();
    for (let i = 0; i < slotEls.length; i++) {
      slotEls[i]!.classList.remove(
        'is-wick-target-slot',
        'is-swap-target',
        'is-downgrade',
        'is-wick-sell-target',
        'is-wick-reorder-target',
        'is-caution',
      );
    }

    const banner = this.wickPreviewBannerEl;
    if (!banner) return;

    if (this.lastState && !canLeaveShop(this.lastState)) {
      banner.classList.remove('is-visible', 'is-tier-unlock', 'is-caution', 'is-blocked', 'is-sell-safe');
      banner.replaceChildren();
      banner.style.display = 'none';
      return;
    }

    const slot =
      this.hoveredWickSlotIndex !== null && this.lastState
        ? this.lastState.slots[this.hoveredWickSlotIndex]
        : undefined;

    if (slot && slot.category === 'wick' && !slot.sold && this.lastPlayer) {
      const preview = previewWickPurchaseResonance(this.lastPlayer, slot, WICKS_BY_ID);
      const swapDelta =
        !preview.canEquip &&
        this.lastState !== null &&
        this.lastPlayer.wicks.length >= this.lastPlayer.maxWickSlots
          ? this.hoveredBossReadinessAction?.kind === 'buy_wick' &&
            this.hoveredBossReadinessAction.slot === slot
            ? this.activeDeckBuildHealthDelta
            : previewShopDeckBuildHealthAction(
                this.lastState,
                this.lastPlayer,
                { kind: 'buy_wick', slot },
                WICKS_BY_ID,
                SHOP_ITEMS_BY_ID,
                this.baseDeckBuildHealth,
              )
          : null;
      const doc = banner.ownerDocument;
      banner.replaceChildren();
      banner.appendChild(createEl(doc, 'div', undefined, preview.summaryText));
      if (swapDelta && swapDelta.swapTargetSlotIndex !== undefined) {
        const swapNote = swapDelta.swapResonanceNote
          ? `✦ 换芯建议：${swapDelta.previewText}（${swapDelta.swapResonanceNote}）`
          : `✦ 换芯建议：${swapDelta.previewText}`;
        banner.appendChild(createEl(doc, 'div', `iw-wick-preview-swap is-${swapDelta.tone}`, swapNote));
      }
      if (preview.conflictWarning) {
        banner.appendChild(createEl(doc, 'div', 'iw-wick-preview-caution', preview.conflictWarning));
      }
      if (preview.detailNote) {
        banner.appendChild(createEl(doc, 'div', 'iw-wick-preview-detail', preview.detailNote));
      }
      banner.classList.add('is-visible');
      banner.classList.remove('is-sell-safe');
      banner.classList.toggle(
        'is-tier-unlock',
        preview.canEquip &&
          preview.conflictWarning === null &&
          (preview.unlockedTiers.length > 0 || preview.instantDiscountNote !== null),
      );
      banner.classList.toggle('is-caution', preview.canEquip && preview.conflictWarning !== null);
      banner.classList.toggle('is-blocked', !preview.canEquip);
      banner.style.display = 'flex';

      if (preview.canEquip && this.lastPlayer.wicks.length < this.lastPlayer.maxWickSlots) {
        const targetSlot = slotEls[this.lastPlayer.wicks.length];
        if (targetSlot) {
          targetSlot.classList.add('is-wick-target-slot');
        }
      } else if (swapDelta && swapDelta.swapTargetSlotIndex !== undefined) {
        const swapSlot = slotEls[swapDelta.swapTargetSlotIndex];
        if (swapSlot) {
          swapSlot.classList.add('is-swap-target');
          if (swapDelta.tone === 'downgrade') {
            swapSlot.classList.add('is-downgrade');
          }
        }
      }
      return;
    }

    if (this.hoveredSellWickSlotIndex !== null && this.lastPlayer) {
      const sellPreview = previewWickSellImpact(
        this.lastPlayer,
        this.hoveredSellWickSlotIndex,
        WICKS_BY_ID,
      );
      if (sellPreview) {
        const doc = banner.ownerDocument;
        banner.replaceChildren();
        banner.appendChild(createEl(doc, 'div', undefined, sellPreview.summaryText));
        if (sellPreview.detailNote) {
          banner.appendChild(
            createEl(
              doc,
              'div',
              sellPreview.hasWarning ? 'iw-wick-preview-caution' : 'iw-wick-preview-detail',
              sellPreview.detailNote,
            ),
          );
        }
        banner.classList.add('is-visible');
        banner.classList.remove('is-tier-unlock', 'is-blocked');
        banner.classList.toggle('is-caution', sellPreview.hasWarning);
        banner.classList.toggle('is-sell-safe', !sellPreview.hasWarning);
        banner.style.display = 'flex';

        const targetSlot = slotEls[sellPreview.slotIndex];
        if (targetSlot) {
          targetSlot.classList.add('is-wick-sell-target');
          if (sellPreview.hasWarning) {
            targetSlot.classList.add('is-caution');
          }
        }
        return;
      }
    }

    if (this.hoveredOptimizeWickOrder && this.lastPlayer && this.lastWickOrderOpt) {
      const opt = this.lastWickOrderOpt;
      const gain = this.lastWickOrderGain;
      const doc = banner.ownerDocument;
      banner.replaceChildren();
      banner.appendChild(createEl(doc, 'div', undefined, `⚡ 免费调序预览：${opt.tipText}`));
      if (gain) {
        banner.appendChild(createEl(doc, 'div', 'iw-wick-preview-detail', gain.tooltipText));
      }
      banner.classList.add('is-visible', 'is-tier-unlock');
      banner.classList.remove('is-caution', 'is-blocked', 'is-sell-safe');
      banner.style.display = 'flex';

      const movedIndices = getWickOrderMovedIndices(this.lastPlayer.wicks, opt.moves);
      for (const slotIdx of movedIndices) {
        const slotEl = slotEls[slotIdx];
        if (slotEl) {
          slotEl.classList.add('is-wick-reorder-target');
        }
      }
      return;
    }

    banner.classList.remove('is-visible', 'is-tier-unlock', 'is-caution', 'is-blocked', 'is-sell-safe');
    banner.replaceChildren();
    banner.style.display = 'none';
  }

  private syncWeaponHoverPreview(): void {
    for (let i = 0; i < this.weaponSlotEls.length; i++) {
      this.weaponSlotEls[i]!.el.classList.remove(
        'is-merge-match',
        'is-weapon-target-slot',
        'is-weapon-sell-target',
        'is-caution',
      );
    }

    const banner = this.weaponPreviewBannerEl;
    if (!banner || !this.weaponGridEl) return;

    if (this.lastState && !canLeaveShop(this.lastState)) {
      banner.classList.remove('is-visible', 'is-merge-upgrade', 'is-blocked', 'is-caution', 'is-sell-safe');
      banner.replaceChildren();
      banner.style.display = 'none';
      return;
    }

    const slot =
      this.hoveredWeaponSlotIndex !== null && this.lastState
        ? this.lastState.slots[this.hoveredWeaponSlotIndex]
        : undefined;

    if (slot && slot.category === 'weapon' && !slot.sold && this.lastPlayer) {
      const preview = previewWeaponPurchase(this.lastPlayer, slot);
      const doc = banner.ownerDocument;
      banner.replaceChildren();
      banner.appendChild(createEl(doc, 'div', undefined, preview.summaryText));
      if (preview.detailNote) {
        banner.appendChild(createEl(doc, 'div', 'iw-weapon-preview-detail', preview.detailNote));
      }
      banner.classList.add('is-visible');
      banner.classList.remove('is-caution', 'is-sell-safe');
      banner.classList.toggle('is-merge-upgrade', preview.isMerge);
      banner.classList.toggle('is-blocked', !preview.canEquip);
      banner.style.display = 'flex';

      if (preview.isMerge) {
        for (let i = 0; i < preview.matchedSlotIndices.length; i++) {
          const idx = preview.matchedSlotIndices[i]!;
          this.weaponSlotEls[idx]?.el.classList.add('is-merge-match');
        }
      } else if (
        preview.canEquip &&
        this.lastPlayer.weapons.length < this.lastPlayer.maxWeaponSlots
      ) {
        this.weaponSlotEls[this.lastPlayer.weapons.length]?.el.classList.add(
          'is-weapon-target-slot',
        );
      }
      return;
    }

    if (this.hoveredSellWeaponSlotIndex !== null && this.lastState && this.lastPlayer) {
      const sellPreview = previewWeaponSellImpact(
        this.lastState,
        this.lastPlayer,
        this.hoveredSellWeaponSlotIndex,
      );
      if (sellPreview && sellPreview.canSell) {
        const doc = banner.ownerDocument;
        banner.replaceChildren();
        banner.appendChild(createEl(doc, 'div', undefined, sellPreview.summaryText));
        if (sellPreview.detailNote) {
          banner.appendChild(
            createEl(
              doc,
              'div',
              sellPreview.hasWarning ? 'iw-wick-preview-caution' : 'iw-weapon-preview-detail',
              sellPreview.detailNote,
            ),
          );
        }
        banner.classList.add('is-visible');
        banner.classList.remove('is-merge-upgrade', 'is-blocked');
        banner.classList.toggle('is-caution', sellPreview.hasWarning);
        banner.classList.toggle('is-sell-safe', !sellPreview.hasWarning);
        banner.style.display = 'flex';

        const targetEl = this.weaponSlotEls[sellPreview.slotIndex]?.el;
        if (targetEl) {
          targetEl.classList.add('is-weapon-sell-target');
          if (sellPreview.hasWarning) {
            targetEl.classList.add('is-caution');
          }
        }
        return;
      }
    }

    banner.classList.remove('is-visible', 'is-merge-upgrade', 'is-blocked', 'is-caution', 'is-sell-safe');
    banner.replaceChildren();
    banner.style.display = 'none';
  }

  private syncDeckRankHighlight(): void {
    const canInteract = !this.lastState || canLeaveShop(this.lastState);
    const pinned: ShopDeckFilterState = canInteract
      ? {
          element: this.pinnedElementFilter,
          seal: this.pinnedSealFilter,
          rank: this.pinnedRankFilter,
        }
      : { element: null, seal: null, rank: null };
    const effective: ShopDeckFilterState = canInteract
      ? {
          element: this.hoveredElementFilter ?? this.pinnedElementFilter,
          seal: this.hoveredSealFilter ?? this.pinnedSealFilter,
          rank: this.hoveredRankFilter ?? this.pinnedRankFilter,
        }
      : { element: null, seal: null, rank: null };
    const hoveredDimension: ShopDeckFilterDimension | null = !canInteract
      ? null
      : this.hoveredElementFilter !== null
        ? 'element'
        : this.hoveredSealFilter !== null
          ? 'seal'
          : this.hoveredRankFilter !== null
            ? 'rank'
            : null;

    const spotlight =
      canInteract && hoveredDimension === null ? this.hoveredShelfDeckSpotlight : null;
    const filterActive = hasActiveShopDeckFilter(effective);
    const hasPinned = hasActiveShopDeckFilter(pinned);

    if (spotlight !== null) {
      const matchedIdSet = new Set(spotlight.matchedCardIds);
      for (let i = 0; i < this.deckCardEls.length; i++) {
        const entry = this.deckCardEls[i]!;
        const matched = matchedIdSet.has(entry.id);
        entry.el.classList.toggle('is-rank-match', matched);
        entry.el.classList.toggle('is-rank-dimmed', !matched);
      }

      if (this.deckRankStatusEl) {
        this.deckRankStatusEl.textContent = spotlight.statusText;
        this.deckRankStatusEl.title = spotlight.tooltipText;
        this.deckRankStatusEl.classList.add('is-shelf-spotlight');
        this.deckRankStatusEl.classList.toggle('is-shelf-warn', spotlight.tone === 'warn');
      }
    } else {
      let matchedCount = 0;
      for (let i = 0; i < this.deckCardEls.length; i++) {
        const entry = this.deckCardEls[i]!;
        const matched = filterActive && matchesShopDeckCardFilter(entry, effective);
        if (matched) matchedCount += 1;
        entry.el.classList.toggle('is-rank-match', matched);
        entry.el.classList.toggle('is-rank-dimmed', filterActive && !matched);
      }

      if (this.deckRankStatusEl) {
        const statusText = formatShopDeckFilterStatus({
          effective,
          pinned,
          hoveredDimension,
          matchedCount,
          totalCards: this.deckCardEls.length,
          rankSummaryHint: this.deckRankSummaryHint,
        });
        this.deckRankStatusEl.textContent = statusText;
        this.deckRankStatusEl.title = statusText;
        this.deckRankStatusEl.classList.remove('is-shelf-spotlight', 'is-shelf-warn');
      }
    }

    if (this.deckFilterClearBtnEl) {
      this.deckFilterClearBtnEl.style.display = hasPinned && canInteract ? 'inline-flex' : 'none';
    }

    const isSpotlightTakeover = spotlight !== null;
    for (const [rank, pill] of this.deckRankPillEls.entries()) {
      const isPinned = canInteract && this.pinnedRankFilter === rank;
      pill.classList.toggle('is-active', !isSpotlightTakeover && effective.rank === rank);
      pill.classList.toggle('is-pinned', isPinned);
      pill.classList.toggle('is-suspended', isPinned && isSpotlightTakeover);
      pill.setAttribute?.('aria-pressed', String(isPinned));
    }

    for (const [elId, pill] of this.deckElementPillEls.entries()) {
      const isPinned = canInteract && this.pinnedElementFilter === elId;
      pill.classList.toggle('is-active', !isSpotlightTakeover && effective.element === elId);
      pill.classList.toggle('is-pinned', isPinned);
      pill.classList.toggle('is-suspended', isPinned && isSpotlightTakeover);
      pill.setAttribute?.('aria-pressed', String(isPinned));
    }

    for (const [sealId, pill] of this.deckSealPillEls.entries()) {
      const isPinned = canInteract && this.pinnedSealFilter === sealId;
      pill.classList.toggle('is-active', !isSpotlightTakeover && effective.seal === sealId);
      pill.classList.toggle('is-pinned', isPinned);
      pill.classList.toggle('is-suspended', isPinned && isSpotlightTakeover);
      pill.setAttribute?.('aria-pressed', String(isPinned));
    }
  }

  private setEconomyHoverPreview(delta: ShopEconomyDeltaInput | null): void {
    this.hoveredEconomyDelta = delta;
    this.syncEconomyHoverPreview();
  }

  private bindEconomyHover(
    el: HTMLElement,
    delta: ShopEconomyDeltaInput,
    enabled: boolean,
  ): void {
    if (!enabled) return;
    const activate = () => this.setEconomyHoverPreview(delta);
    const clear = () => {
      if (this.hoveredEconomyDelta === delta) {
        this.setEconomyHoverPreview(null);
      }
    };
    el.addEventListener('mouseenter', activate);
    el.addEventListener('mouseleave', clear);
    el.addEventListener('focusin', activate);
    el.addEventListener('focusout', clear);
  }

  private syncEconomyHoverPreview(): void {
    const inkEl = this.inkBalanceEl;
    const inkValEl = this.inkBalanceValEl;
    const pillEl = this.interestPillEl;
    if (!inkEl || !inkValEl || !pillEl) return;

    const delta = this.hoveredEconomyDelta;
    if (
      delta === null ||
      !this.lastState ||
      !this.lastPlayer ||
      !canLeaveShop(this.lastState)
    ) {
      inkValEl.textContent = this.baseInkBalanceText;
      inkEl.classList.remove('is-preview-spend', 'is-preview-gain');
      pillEl.textContent = this.baseInterestPillText;
      pillEl.classList.remove(
        'is-econ-drop',
        'is-econ-boss-eve',
        'is-econ-gain',
        'is-econ-keep',
      );
      pillEl.classList.toggle('is-econ-final', this.baseInterestIsFinal);
      pillEl.classList.toggle('is-max', this.baseInterestIsMax);
      return;
    }

    const preview = previewShopEconomyDelta(this.lastState, this.lastPlayer, delta, WICKS_BY_ID);
    inkValEl.textContent = preview.inkPreviewText;
    inkEl.classList.toggle('is-preview-spend', preview.inkDelta < 0);
    inkEl.classList.toggle('is-preview-gain', preview.inkDelta > 0);
    pillEl.textContent = preview.interestPreviewText;
    pillEl.classList.remove('is-max');
    pillEl.classList.toggle('is-econ-drop', preview.tone === 'drop');
    pillEl.classList.toggle('is-econ-boss-eve', preview.tone === 'boss_eve');
    pillEl.classList.toggle('is-econ-gain', preview.tone === 'gain');
    pillEl.classList.toggle('is-econ-keep', preview.tone === 'keep');
    pillEl.classList.toggle('is-econ-final', preview.tone === 'final_shop');
  }

  private syncItemHoverPreview(): void {
    const preview =
      this.lastPlayer && this.hoveredItemId
        ? previewItemPurchaseStats(this.lastPlayer, this.hoveredItemId)
        : null;

    const deltaMap = new Map<keyof PlayerStats, StatPreviewDelta>();
    if (preview) {
      for (let i = 0; i < preview.deltas.length; i++) {
        const d = preview.deltas[i]!;
        deltaMap.set(d.key, d);
      }
    }

    for (const [key, entry] of this.statLineEls.entries()) {
      entry.line.classList.remove(
        'is-preview-up',
        'is-preview-down',
        'is-preview-capped',
        'is-preview-danger',
      );
      const delta = deltaMap.get(key);
      if (delta) {
        entry.line.classList.add(`is-preview-${delta.direction}`);
        entry.valueEl.className = '';
        entry.valueEl.textContent = `${delta.beforeText} → ${delta.afterText}`;
      } else {
        entry.valueEl.className = entry.baseToneClass;
        entry.valueEl.textContent = entry.baseText;
      }
    }

    if (this.statPreviewBannerEl) {
      if (preview) {
        const itemName = SHOP_ITEMS_BY_ID[preview.itemId]?.name ?? '夜市器物';
        this.statPreviewBannerEl.classList.add('is-visible');
        this.statPreviewBannerEl.classList.toggle('is-danger', preview.dangerNote !== null);
        this.statPreviewBannerEl.textContent =
          preview.dangerNote !== null
            ? `⚠ 购入「${itemName}」：${preview.dangerNote}`
            : `预览购入「${itemName}」属性变化`;
        this.statPreviewBannerEl.style.display = 'flex';
      } else {
        this.statPreviewBannerEl.classList.remove('is-visible', 'is-danger');
        this.statPreviewBannerEl.textContent = '';
        this.statPreviewBannerEl.style.display = 'none';
      }
    }
  }

  private syncManualHoverPreview(): void {
    const canInteract = !this.lastState || canLeaveShop(this.lastState);
    const slot =
      canInteract && this.hoveredManualSlotIndex !== null && this.lastState
        ? this.lastState.slots[this.hoveredManualSlotIndex]
        : undefined;
    const preview =
      slot && slot.category === 'manual' && !slot.sold && this.lastPlayer
        ? previewManualPackShelfHover(slot, this.lastPlayer, WICKS_BY_ID, this.lastState?.night)
        : null;

    const banner = this.manualPreviewBannerEl;
    if (banner) {
      if (preview) {
        banner.textContent = preview.bannerText;
        banner.title = preview.tooltipText;
        banner.classList.add('is-visible');
        banner.classList.toggle('is-high-tier', preview.levelsPerPick >= 2);
        banner.style.display = 'block';
      } else {
        banner.classList.remove('is-visible', 'is-high-tier');
        banner.textContent = '';
        banner.title = '';
        banner.style.display = 'none';
      }
    }

    const eligibleSet = preview ? new Set<HandType>(preview.eligibleHandTypes) : null;
    const prioritySet = preview ? new Set<HandType>(preview.priorityHandTypes) : null;

    for (const [handType, entry] of this.manualCellEls.entries()) {
      entry.cell.classList.remove(
        'is-manual-candidate',
        'is-manual-priority',
        'is-manual-excluded',
      );
      if (!preview || !eligibleSet || !prioritySet) {
        entry.lvEl.textContent = entry.baseLvText;
        entry.cell.title = entry.baseTitle;
        continue;
      }

      const manualLevels = this.lastPlayer?.manualLevels;
      const resolvedBefore = resolveEffectiveManualLevel(handType, manualLevels);
      const ownLv = resolvedBefore.ownLevel;
      const effectiveBefore = resolvedBefore.effectiveLevel;
      const ownGain = Math.max(0, Math.min(preview.levelsPerPick, MAX_MANUAL_LEVEL - ownLv));
      const ownAfter = ownLv + ownGain;
      const resolvedAfter =
        ownGain > 0
          ? resolveEffectiveManualLevel(handType, {
              ...manualLevels,
              [handType]: ownAfter,
            })
          : resolvedBefore;
      const effectiveAfter = resolvedAfter.effectiveLevel;
      const effectiveGain = Math.max(0, effectiveAfter - effectiveBefore);
      const hoverCapTag = effectiveAfter >= MAX_MANUAL_LEVEL ? '·满' : '';
      const isEffectivelyMaxed = effectiveBefore >= MAX_MANUAL_LEVEL;

      if (!isEffectivelyMaxed && (prioritySet.has(handType) || eligibleSet.has(handType))) {
        const isPriority = prioritySet.has(handType);
        entry.cell.classList.add('is-manual-candidate');
        if (isPriority) {
          entry.cell.classList.add('is-manual-priority');
        }
        const roleLabel = isPriority ? '构筑亲和优先候选' : '候选池内';
        if (effectiveGain > 0) {
          entry.lvEl.textContent = `${entry.baseLvText} +${effectiveGain}`;
          entry.cell.title =
            resolvedBefore.inheritedFrom !== null && effectiveGain < ownGain
              ? `${entry.baseTitle} ｜ 预览「${preview.packName}」${roleLabel}（自身 Lv.${ownLv}→${ownAfter}，实增 +${effectiveGain} 级${hoverCapTag}）`
              : `${entry.baseTitle} ｜ 预览「${preview.packName}」${roleLabel}（选中 +${effectiveGain} 级${hoverCapTag}）`;
        } else if (ownGain > 0) {
          entry.lvEl.textContent = `${entry.baseLvText}（未超继承）`;
          entry.cell.title = `${entry.baseTitle} ｜ 预览「${preview.packName}」${roleLabel}（自身 Lv.${ownLv}→${ownAfter}，未超继承 Lv.${effectiveBefore} 暂不增实分）`;
        } else {
          entry.lvEl.textContent = entry.baseLvText;
          entry.cell.title = `${entry.baseTitle} ｜ 预览「${preview.packName}」${roleLabel}`;
        }
      } else {
        entry.cell.classList.add('is-manual-excluded');
        entry.lvEl.textContent = entry.baseLvText;
        entry.cell.title =
          ownLv >= MAX_MANUAL_LEVEL
            ? `${entry.baseTitle} ｜ 预览「${preview.packName}」不含此牌型（已达研习上限 Lv.${MAX_MANUAL_LEVEL}）`
            : isEffectivelyMaxed
              ? `${entry.baseTitle} ｜ 预览「${preview.packName}」不含此牌型（已永久承满 Lv.${MAX_MANUAL_LEVEL}）`
              : `${entry.baseTitle} ｜ 预览「${preview.packName}」不含此牌型`;
      }
    }
  }

  private renderTopbar(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.topbarEl) return;
    const doc = this.topbarEl.ownerDocument;
    const walker = WALKERS_BY_ID[player.walkerId];
    const nextNight = Math.min(MAX_NIGHTS, state.night + 1);
    const nextBoss = getBossNightLabel(nextNight);
    const economy = settleNightEndEconomy(
      player.inkDrops,
      state.night,
      player.walkerId,
      player.wicks,
      WICKS_BY_ID,
      state.maxInterestOverride,
    );
    const interestCap = computeNightInterest(
      10_000,
      player.walkerId,
      state.maxInterestOverride,
    );

    this.topbarEl.replaceChildren();

    const titleGroup = createEl(doc, 'div', 'iw-shop-title-group');
    titleGroup.appendChild(createEl(doc, 'span', 'iw-shop-title', `第 ${state.night} 夜 · 墨烛夜市`));
    const walkerChip = createEl(doc, 'span', 'iw-walker-chip', walker.name);
    walkerChip.style.setProperty('--walker-accent', walker.accentColor);
    titleGroup.appendChild(walkerChip);

    const lampPillInfo = formatShopLampTierPill(state.lampTier);
    if (lampPillInfo) {
      const lampPill = createEl(
        doc,
        'span',
        `iw-lamp-tier-pill${lampPillInfo.isHighLamp ? ' is-high' : ''}`,
        lampPillInfo.label,
      );
      lampPill.title = lampPillInfo.title;
      titleGroup.appendChild(lampPill);
    }

    const fullHpPill = createEl(doc, 'span', 'iw-shop-fullhp-pill', '✦ 过夜已回满生命');
    fullHpPill.title = `进入夜市已自动回满至最大生命 ${player.stats.maxHp}/${player.stats.maxHp}（下夜满血出战，无需另找回血药）`;
    titleGroup.appendChild(fullHpPill);

    if (state.priceMult !== 1) {
      titleGroup.appendChild(
        createEl(doc, 'span', 'iw-tip-pill', `物价 ${Math.round(state.priceMult * 100)}%`),
      );
    }
    if (nextBoss) {
      titleGroup.appendChild(createEl(doc, 'span', 'iw-boss-tag', `下夜预告：${nextBoss}`));
    }

    const econCluster = createEl(doc, 'div', 'iw-shop-econ-cluster');
    const inkBalance = createEl(doc, 'span', 'iw-ink-balance');
    const baseInkText = `${player.inkDrops} 墨滴`;
    const inkValSpan = createEl(doc, 'span', undefined, baseInkText);
    inkBalance.append(createIconSpan(doc, renderInkDropSvg(18)), inkValSpan);

    const idleEconPreview = previewShopEconomyDelta(state, player, { inkDelta: 0 }, WICKS_BY_ID);
    const wickBonusNote = economy.wickBonusInk > 0 ? ` · 商灯 +${economy.wickBonusInk}` : '';
    const isFinalShop = idleEconPreview.isFinalShop;
    const isMaxInterest = !isFinalShop && interestCap > 0 && economy.interestEarned >= interestCap;
    const baseInterestText = isFinalShop
      ? '终夜最后一市（免留息）'
      : interestCap === 0
        ? `本局无利息${wickBonusNote}`
        : `第 ${nextNight} 夜战后息 +${economy.interestEarned}${wickBonusNote}`;
    const interestPillClass = isFinalShop
      ? 'iw-interest-pill is-econ-final'
      : `iw-interest-pill${isMaxInterest ? ' is-max' : ''}`;
    const interestPill = createEl(doc, 'span', interestPillClass, baseInterestText);
    const facelessHint =
      economy.walkerInkLoss > 0
        ? `（无面伶战后按届时余墨先失 3%，按当前余墨计约失 ${economy.walkerInkLoss} 墨）`
        : '';
    if (isFinalShop) {
      interestPill.title = `本夜利息已于进店前入账；本市为第 ${nextNight} 夜终夜决战前最后一市，无需留息`;
    } else if (interestCap === 0) {
      interestPill.title = `本夜利息已于进店前入账；本局无利息${facelessHint}`;
    } else {
      const nextTierHint =
        idleEconPreview.inkToNextTierBefore !== null
          ? `；再存 ${idleEconPreview.inkToNextTierBefore} 墨升至 +${economy.interestEarned + 1} 息`
          : '；已达利息上限';
      const bossEveHint =
        idleEconPreview.isBossEve && nextBoss ? `；下夜为${nextBoss}，宜优先强化备战` : '';
      interestPill.title = `本夜利息已于进店前入账；此处为第 ${nextNight} 夜存活结束时按当前余墨预计的战后利息（每 25 墨 +1，下夜战斗掉落墨滴也会一并计入结算，上限 +${interestCap}${nextTierHint}${bossEveHint}）${facelessHint}`;
    }

    this.inkBalanceEl = inkBalance;
    this.inkBalanceValEl = inkValSpan;
    this.interestPillEl = interestPill;
    this.baseInkBalanceText = baseInkText;
    this.baseInterestPillText = baseInterestText;
    this.baseInterestIsMax = isMaxInterest;
    this.baseInterestIsFinal = isFinalShop;

    const nextBtn = createEl(
      doc,
      'button',
      `iw-shop-next-btn${this.activeFirstShopGuide?.highlightNextBtn ? ' is-guide-ready' : ''}`,
      nextNight >= MAX_NIGHTS ? '进入终夜决战 →' : `继续出战：第 ${nextNight} 夜 →`,
    );
    nextBtn.type = 'button';
    nextBtn.disabled = !canLeaveShop(state);
    if (!canLeaveShop(state)) {
      nextBtn.title =
        state.pendingManualPack !== null
          ? '请先完成或跳过秘籍卷轴'
          : '请先完成或跳过当前符牌包选择';
    }
    nextBtn.addEventListener('click', () => {
      if (this.activeFirstShopGuide !== null && this.lastShowFirstShopGuideOption !== true) {
        this.firstShopGuideDismissed = true;
        this.hoveredGuideMechanic = null;
        writeFirstShopGuideDismissed(doc.defaultView?.localStorage ?? null);
        this.syncGuideMechanicSpotlight();
      }
      this.callbacks.onNextNight?.();
    });

    econCluster.append(inkBalance, interestPill);
    if (this.callbacks.onOpenCodex) {
      const codexBtn = createEl(doc, 'button', 'iw-btn-ghost iw-shop-codex-btn', '图鉴 [C]');
      codexBtn.type = 'button';
      codexBtn.title = '墨烛图鉴 [C]（查 6 种元素融合配方、牌型、灯芯与夜市词条）';
      codexBtn.addEventListener('click', () => {
        codexBtn.blur?.();
        this.callbacks.onOpenCodex?.();
      });
      econCluster.appendChild(codexBtn);
    }
    if (this.callbacks.onOpenSettings) {
      const settingsBtn = createEl(doc, 'button', 'iw-btn-ghost iw-shop-settings-btn', '设置 [Esc]');
      settingsBtn.type = 'button';
      settingsBtn.title = '游戏设置 [Esc]（音量 / 画质 / 减少屏幕震动）';
      settingsBtn.addEventListener('click', () => {
        settingsBtn.blur?.();
        this.callbacks.onOpenSettings?.();
      });
      econCluster.appendChild(settingsBtn);
    }
    econCluster.appendChild(nextBtn);
    this.topbarEl.append(titleGroup, econCluster);
  }

  private renderGuideStrip(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.guideStripEl) return;
    const guide = this.activeFirstShopGuide;
    if (!guide) {
      this.guideStripEl.replaceChildren();
      this.guideStripEl.style.display = 'none';
      this.guideStripEl.classList.remove('is-ready');
      return;
    }

    const doc = this.guideStripEl.ownerDocument;
    this.guideStripEl.replaceChildren();
    this.guideStripEl.style.display = 'flex';
    this.guideStripEl.classList.toggle('is-ready', guide.completed);

    const topRow = createEl(doc, 'div', 'iw-shop-guide-top');
    const left = createEl(doc, 'div', 'iw-shop-guide-main');
    left.append(
      createEl(doc, 'span', 'iw-shop-guide-badge', guide.stepLabel),
      createEl(doc, 'span', 'iw-shop-guide-hint', guide.hintText),
    );

    const right = createEl(doc, 'div', 'iw-shop-guide-meta');
    right.append(
      createEl(
        doc,
        'span',
        `iw-shop-guide-pill${guide.wickDone ? ' is-done' : ''}`,
        `买灯芯 ${guide.wickDone ? '✓' : '○'}`,
      ),
      createEl(
        doc,
        'span',
        `iw-shop-guide-pill${guide.powerDone ? ' is-done' : ''}`,
        `添战力 ${guide.powerDone ? '✓' : '○'}`,
      ),
      createEl(
        doc,
        'span',
        `iw-shop-guide-pill${guide.readyForNight2 ? ' is-done' : ''}`,
        `出战第2夜 ${guide.readyForNight2 ? '→' : '○'}`,
      ),
    );

    const dismissBtn = createEl(doc, 'button', 'iw-shop-guide-dismiss', '收起 ×');
    dismissBtn.type = 'button';
    dismissBtn.title = '关闭初入夜市新手指引（后续不再自动弹出）';
    dismissBtn.addEventListener('click', () => {
      this.firstShopGuideDismissed = true;
      this.hoveredGuideMechanic = null;
      if (this.lastShowFirstShopGuideOption !== true) {
        writeFirstShopGuideDismissed(doc.defaultView?.localStorage ?? null);
      }
      this.activeFirstShopGuide = null;
      if (this.deckColSubEl) {
        this.deckColSubEl.textContent = '加牌 / 焚化 / 染墨调点拓印 / 封蜡';
      }
      this.renderTopbar(state, player);
      this.renderGuideStrip(state, player);
      this.renderShelf(state, player);
      this.renderDeckCol(state, player);
      this.syncGuideMechanicSpotlight();
    });
    right.appendChild(dismissBtn);
    topRow.append(left, right);
    this.guideStripEl.appendChild(topRow);

    const hasPendingPack = state.pendingCardPack !== null || state.pendingManualPack !== null;
    if (guide.mechanicTips.length > 0 && !hasPendingPack) {
      const mechRow = createEl(doc, 'div', 'iw-shop-guide-mechanics');
      for (const tip of guide.mechanicTips) {
        const chip = createEl(doc, 'div', 'iw-shop-guide-mech');
        chip.tabIndex = 0;
        chip.dataset.mech = tip.id;
        chip.title = tip.detail;
        chip.append(
          createEl(doc, 'span', 'iw-shop-guide-mech-tag', tip.label),
          createEl(doc, 'span', 'iw-shop-guide-mech-text', tip.summary),
        );
        const activateSpotlight = () => {
          this.hoveredGuideMechanic = tip.id;
          this.syncGuideMechanicSpotlight();
        };
        const clearSpotlight = () => {
          if (this.hoveredGuideMechanic === tip.id) {
            this.hoveredGuideMechanic = null;
            this.syncGuideMechanicSpotlight();
          }
        };
        chip.addEventListener('mouseenter', activateSpotlight);
        chip.addEventListener('mouseleave', clearSpotlight);
        chip.addEventListener('focusin', activateSpotlight);
        chip.addEventListener('focusout', clearSpotlight);
        mechRow.appendChild(chip);
      }
      this.guideStripEl.appendChild(mechRow);
    }
  }

  private renderBossReadinessStrip(state: ShopState, player: ShopPlayerSnapshot): void {
    const strip = this.bossReadinessStripEl;
    if (!strip) return;

    const readiness =
      this.activeFirstShopGuide === null
        ? estimateBossEveReadiness(state, player, WICKS_BY_ID)
        : null;
    this.baseBossReadiness = readiness;
    this.rootEl?.classList.toggle('has-boss-eve', readiness !== null);
    if (!readiness) {
      strip.replaceChildren();
      strip.style.display = 'none';
      if (strip.dataset) {
        delete strip.dataset.tier;
        delete strip.dataset.previewTone;
      }
      strip.classList.remove(
        'is-abundant',
        'is-viable',
        'is-tight',
        'is-underpowered',
        'is-preview-active',
        'is-preview-upgrade',
        'is-preview-downgrade',
        'is-preview-neutral',
      );
      this.bossReadyBadgeEl = null;
      this.bossReadySummaryEl = null;
      this.bossReadyOffensePillEl = null;
      this.bossReadyDefensePillEl = null;
      this.bossReadyAdviceTagEl = null;
      this.bossReadyAdviceTextEl = null;
      this.bossReadyHintEl = null;
      return;
    }

    const doc = strip.ownerDocument;
    strip.replaceChildren();
    strip.style.display = 'flex';

    const topRow = createEl(doc, 'div', 'iw-boss-ready-top');
    const main = createEl(doc, 'div', 'iw-boss-ready-main');
    const badgeEl = createEl(doc, 'span', 'iw-boss-ready-badge', readiness.tierLabel);
    const summaryEl = createEl(doc, 'span', 'iw-boss-ready-summary', readiness.summaryText);
    main.append(badgeEl, summaryEl);

    const pills = createEl(doc, 'div', 'iw-boss-ready-pills');
    const offensePillEl = createEl(
      doc,
      'span',
      'iw-boss-ready-pill is-offense',
      readiness.offensePillText,
    );
    const defensePillEl = createEl(
      doc,
      'span',
      `iw-boss-ready-pill is-defense${readiness.survivalWeak ? ' is-caution' : ''}`,
      readiness.defensePillText,
    );
    pills.append(offensePillEl, defensePillEl);
    topRow.append(main, pills);

    const adviceRow = createEl(doc, 'div', 'iw-boss-ready-advice-row');
    const adviceTagEl = createEl(doc, 'span', 'iw-boss-ready-advice-tag', '备战建议');
    const adviceTextEl = createEl(doc, 'span', 'iw-boss-ready-advice-text', readiness.adviceText);
    const hintEl = createEl(doc, 'span', 'iw-boss-ready-hint', '悬停货架/牌组服务可预览增减 · 随购置实时重算');
    adviceRow.append(adviceTagEl, adviceTextEl, hintEl);

    strip.append(topRow, adviceRow);

    this.bossReadyBadgeEl = badgeEl;
    this.bossReadySummaryEl = summaryEl;
    this.bossReadyOffensePillEl = offensePillEl;
    this.bossReadyDefensePillEl = defensePillEl;
    this.bossReadyAdviceTagEl = adviceTagEl;
    this.bossReadyAdviceTextEl = adviceTextEl;
    this.bossReadyHintEl = hintEl;

    this.syncBossReadinessHoverPreview();
  }

  private setBossReadinessHoverAction(action: BossEveReadinessPreviewAction | null): void {
    this.hoveredBossReadinessAction = action;
    this.syncBossReadinessHoverPreview();
    this.syncDeckBuildHealthHoverPreview();
  }

  private renderDeckBuildHealthSlot(): void {
    const slot = this.deckHealthSlotEl;
    if (!slot) return;
    slot.replaceChildren();
    this.deckHealthBarEl = null;
    this.deckHealthPillEl = null;
    this.deckHealthMetricEl = null;

    if (this.baseDeckBuildHealth === null) {
      slot.style.display = 'none';
      return;
    }

    const doc = slot.ownerDocument;
    slot.style.display = 'block';
    const healthBar = createEl(doc, 'div', 'iw-deck-health-bar');
    const healthPill = createEl(doc, 'span', 'iw-deck-health-pill');
    const healthMetric = createEl(doc, 'span', 'iw-deck-health-metric');
    healthBar.append(healthPill, healthMetric);
    slot.appendChild(healthBar);
    this.deckHealthBarEl = healthBar;
    this.deckHealthPillEl = healthPill;
    this.deckHealthMetricEl = healthMetric;
    this.syncDeckBuildHealthHoverPreview();
  }

  private syncDeckBuildHealthHoverPreview(): void {
    const healthBar = this.deckHealthBarEl;
    const healthPill = this.deckHealthPillEl;
    const healthMetric = this.deckHealthMetricEl;
    const packHealthEl = this.packHealthContextEl;
    const base = this.baseDeckBuildHealth;
    if (!base || ((!healthBar || !healthPill || !healthMetric) && !packHealthEl)) {
      this.activeDeckBuildHealthDelta = null;
      return;
    }

    const action = this.hoveredBossReadinessAction;
    const actionAllowed =
      action !== null &&
      this.lastState !== null &&
      (action.kind === 'pick_card' || action.kind === 'pick_manual'
        ? !canLeaveShop(this.lastState)
        : canLeaveShop(this.lastState));
    const delta =
      action !== null && actionAllowed && this.lastState && this.lastPlayer
        ? previewShopDeckBuildHealthAction(
            this.lastState,
            this.lastPlayer,
            action,
            WICKS_BY_ID,
            SHOP_ITEMS_BY_ID,
            base,
          )
        : null;
    this.activeDeckBuildHealthDelta = delta;
    const swapResSuffix = delta?.swapResonanceNote ? `（共鸣：${delta.swapResonanceNote}）` : '';
    const previewTitle = delta
      ? `${delta.previewTag}：${delta.previewText}${swapResSuffix}\n${delta.after.tooltipText}`
      : base.tooltipText;

    // 同步更新常规夜开包弹窗内联构筑成型度提示栏（弹窗遮罩盖住底层中栏时仍可直视悬停变化）
    if (packHealthEl) {
      packHealthEl.classList.remove(
        'is-strong',
        'is-shaping',
        'is-scattered',
        'is-preview-upgrade',
        'is-preview-downgrade',
        'is-preview-neutral',
      );
      if (delta && (delta.actionKind === 'pick_card' || delta.actionKind === 'pick_manual')) {
        packHealthEl.classList.add(`is-${delta.after.healthTier}`, `is-preview-${delta.tone}`);
        if (packHealthEl.dataset) {
          packHealthEl.dataset.tier = delta.after.healthTier;
          packHealthEl.dataset.previewTone = delta.tone;
        }
        packHealthEl.textContent = `✦ ${delta.previewTag} · ${delta.previewText}`;
        packHealthEl.title = previewTitle;
      } else {
        if (this.packHealthContextBaseTier) {
          packHealthEl.classList.add(`is-${this.packHealthContextBaseTier}`);
        }
        if (packHealthEl.dataset) {
          packHealthEl.dataset.tier = base.healthTier;
          delete packHealthEl.dataset.previewTone;
        }
        packHealthEl.textContent = this.packHealthContextBaseText;
        packHealthEl.title = base.tooltipText;
      }
    }

    if (!healthBar || !healthPill || !healthMetric) {
      return;
    }

    healthBar.classList.remove(
      'is-preview-upgrade',
      'is-preview-downgrade',
      'is-preview-neutral',
    );
    healthPill.classList.remove('is-strong', 'is-shaping', 'is-scattered');

    if (!delta) {
      if (healthBar.dataset) {
        healthBar.dataset.tier = base.healthTier;
        delete healthBar.dataset.previewTone;
      }
      healthBar.title = base.tooltipText;
      healthPill.classList.add(`is-${base.healthTier}`);
      healthPill.textContent = base.pillText;
      healthMetric.textContent = base.ratioText;
      return;
    }

    healthBar.classList.add(`is-preview-${delta.tone}`);
    if (healthBar.dataset) {
      healthBar.dataset.tier = delta.after.healthTier;
      healthBar.dataset.previewTone = delta.tone;
    }
    healthBar.title = previewTitle;
    healthPill.textContent = delta.previewTag;
    healthMetric.textContent = delta.previewText;
  }

  private bindBossReadinessHover(
    el: HTMLElement,
    action: BossEveReadinessPreviewAction,
    enabled: boolean,
  ): void {
    if (!enabled) return;
    const activate = () => this.setBossReadinessHoverAction(action);
    const clear = () => {
      if (this.hoveredBossReadinessAction === action) {
        this.setBossReadinessHoverAction(null);
      }
    };
    el.addEventListener('mouseenter', activate);
    el.addEventListener('mouseleave', clear);
    el.addEventListener('focusin', activate);
    el.addEventListener('focusout', clear);
  }

  private syncBossReadinessHoverPreview(): void {
    const strip = this.bossReadinessStripEl;
    const base = this.baseBossReadiness;
    if (
      !strip ||
      !base ||
      !this.bossReadyBadgeEl ||
      !this.bossReadySummaryEl ||
      !this.bossReadyOffensePillEl ||
      !this.bossReadyDefensePillEl ||
      !this.bossReadyAdviceTagEl ||
      !this.bossReadyAdviceTextEl ||
      !this.bossReadyHintEl
    ) {
      return;
    }

    const action = this.hoveredBossReadinessAction;
    const actionAllowed =
      action !== null &&
      this.lastState !== null &&
      (action.kind === 'pick_card' || action.kind === 'pick_manual'
        ? !canLeaveShop(this.lastState)
        : canLeaveShop(this.lastState));
    const delta =
      action !== null && actionAllowed && this.lastState && this.lastPlayer
        ? previewBossEveReadinessAction(
            this.lastState,
            this.lastPlayer,
            action,
            WICKS_BY_ID,
            SHOP_ITEMS_BY_ID,
            base,
          )
        : null;

    // 同步更新开包弹窗内联首领提示栏（当弹窗遮罩盖住主界面顶栏时仍可直视悬停变化）
    const packCtxEl = this.packBossContextEl;
    if (packCtxEl) {
      packCtxEl.classList.remove(
        'is-abundant',
        'is-viable',
        'is-tight',
        'is-underpowered',
        'is-preview-upgrade',
        'is-preview-downgrade',
        'is-preview-neutral',
      );
      if (delta && (delta.actionKind === 'pick_card' || delta.actionKind === 'pick_manual')) {
        packCtxEl.classList.add(`is-${delta.after.tier}`, `is-preview-${delta.tone}`);
        packCtxEl.textContent = `✦ ${delta.badgeText} · ${delta.offensePillText} ｜ ${delta.detailText}`;
        packCtxEl.title = delta.after.tooltipText;
      } else {
        if (this.packBossContextBaseTier) {
          packCtxEl.classList.add(`is-${this.packBossContextBaseTier}`);
        }
        packCtxEl.textContent = this.packBossContextBaseText;
        packCtxEl.title = base.tooltipText;
      }
    }

    strip.classList.remove(
      'is-abundant',
      'is-viable',
      'is-tight',
      'is-underpowered',
      'is-preview-active',
      'is-preview-upgrade',
      'is-preview-downgrade',
      'is-preview-neutral',
    );
    this.bossReadyOffensePillEl.classList.remove('is-delta-up', 'is-delta-down');
    this.bossReadyDefensePillEl.classList.remove('is-delta-up', 'is-delta-down');

    if (!delta) {
      strip.classList.add(`is-${base.tier}`);
      strip.title = base.tooltipText;
      if (strip.dataset) {
        strip.dataset.tier = base.tier;
        delete strip.dataset.previewTone;
      }
      this.bossReadyBadgeEl.textContent = base.tierLabel;
      this.bossReadySummaryEl.textContent = base.summaryText;
      this.bossReadyOffensePillEl.textContent = base.offensePillText;
      this.bossReadyDefensePillEl.textContent = base.defensePillText;
      this.bossReadyDefensePillEl.classList.toggle('is-caution', base.survivalWeak);
      this.bossReadyAdviceTagEl.textContent = '备战建议';
      this.bossReadyAdviceTextEl.textContent = base.adviceText;
      this.bossReadyHintEl.textContent = '悬停货架/牌组服务可预览增减 · 随购置实时重算';
      return;
    }

    strip.classList.add(`is-${delta.after.tier}`, 'is-preview-active', `is-preview-${delta.tone}`);
    strip.title = delta.after.tooltipText;
    if (strip.dataset) {
      strip.dataset.tier = delta.after.tier;
      strip.dataset.previewTone = delta.tone;
    }
    this.bossReadyBadgeEl.textContent = delta.badgeText;
    this.bossReadySummaryEl.textContent = delta.after.summaryText;
    this.bossReadyOffensePillEl.textContent = delta.offensePillText;
    this.bossReadyOffensePillEl.classList.toggle('is-delta-up', delta.offensePctDelta > 0);
    this.bossReadyOffensePillEl.classList.toggle('is-delta-down', delta.offensePctDelta < 0);
    this.bossReadyDefensePillEl.textContent = delta.defensePillText;
    this.bossReadyDefensePillEl.classList.toggle('is-caution', delta.after.survivalWeak);
    this.bossReadyDefensePillEl.classList.toggle('is-delta-up', delta.survivableHitsDelta > 0);
    this.bossReadyDefensePillEl.classList.toggle('is-delta-down', delta.survivableHitsDelta < 0);
    this.bossReadyAdviceTagEl.textContent =
      delta.actionKind === 'sell_wick' || delta.actionKind === 'sell_weapon'
        ? '售前预览'
        : delta.actionKind === 'optimize_wick_order'
          ? '调序预览'
          : delta.actionKind === 'deck_service'
            ? '牌组预览'
            : delta.actionKind === 'pick_manual' || delta.actionKind === 'pick_card'
              ? '开包预览'
              : '购前预览';
    this.bossReadyAdviceTextEl.textContent = delta.detailText;
    this.bossReadyHintEl.textContent = '移出恢复当前估测';
  }

  private renderShelf(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.shelfColBodyEl) return;
    if (this.hoveredShelfDeckSpotlight !== null) {
      this.hoveredShelfDeckSpotlight = null;
      this.syncDeckRankHighlight();
    }
    if (this.hoveredManualSlotIndex !== null) {
      this.hoveredManualSlotIndex = null;
      this.syncManualHoverPreview();
    }
    const doc = this.shelfColBodyEl.ownerDocument;
    const models = buildShopShelfViewModels(state, player, WICKS_BY_ID);
    const hasPending = !canLeaveShop(state);

    this.shelfColBodyEl.replaceChildren();
    const grid = createEl(doc, 'div', 'iw-shelf-grid');

    const guide = this.activeFirstShopGuide;
    for (const vm of models) {
      const { item } = vm;
      const guideBadge = !item.sold ? guide?.recommendedBadgeBySlot[item.slotIndex] : undefined;
      const card = createEl(doc, 'div', 'iw-shelf-card');
      card.style.setProperty('--shelf-accent', vm.accentColor);
      if (item.locked) card.classList.add('is-locked');
      if (item.sold) card.classList.add('is-sold');
      if (vm.isLegendary && !item.sold) card.classList.add('is-legendary');
      if (vm.synergyMatched && !item.sold) card.classList.add('is-synergy-match');
      if (guideBadge) card.classList.add('is-guide-rec');

      const body = createEl(doc, 'div', 'iw-shelf-body');
      body.style.display = 'flex';
      body.style.flexDirection = 'column';
      body.style.gap = '2px';

      const topRow = createEl(doc, 'div', 'iw-shelf-top');
      const nameWrap = createEl(doc, 'span', 'iw-shelf-name');
      if (item.category === 'wick' && item.secondarySect) {
        nameWrap.appendChild(
          createIconSpan(doc, renderDualLotusSvg(item.sect, item.secondarySect, 15)),
        );
      }
      nameWrap.appendChild(createEl(doc, 'span', undefined, item.name));
      topRow.append(nameWrap, createEl(doc, 'span', 'iw-shelf-cat', vm.categoryLabel));
      body.appendChild(topRow);

      const subtitleEl = createEl(doc, 'div', 'iw-shelf-sub', vm.subtitle);
      if (vm.fitReason) {
        subtitleEl.title = vm.fitReason;
      }
      body.appendChild(subtitleEl);

      const showMergeBadge = vm.mergePreviewTier !== null && !item.sold;
      if (guideBadge || vm.synergyTag || vm.ownedBadge || showMergeBadge) {
        const badgesRow = createEl(doc, 'div', 'iw-shelf-badges');
        if (guideBadge) {
          badgesRow.appendChild(createEl(doc, 'span', 'iw-shelf-guide-pill', guideBadge));
        }
        if (showMergeBadge) {
          badgesRow.appendChild(
            createEl(doc, 'span', 'iw-shelf-merge-badge', `✦ 可合成 T${vm.mergePreviewTier}！`),
          );
        }
        if (vm.synergyTag) {
          const matched = Boolean(vm.synergyMatched);
          const isConflict = Boolean(vm.hasConflict);
          const tagClass = isConflict
            ? 'iw-shelf-tag is-conflict'
            : matched
              ? 'iw-shelf-tag is-matched'
              : 'iw-shelf-tag';
          const tagEl = createEl(
            doc,
            'span',
            tagClass,
            isConflict ? `⚠ ${vm.synergyTag}` : matched ? `✦ ${vm.synergyTag}` : vm.synergyTag,
          );
          if (vm.fitReason) {
            tagEl.title = vm.fitReason;
          } else if (isConflict) {
            tagEl.title = '与当前已装灯芯或牌组存在机制互斥（悬停看详情）';
          } else if (matched) {
            tagEl.title =
              item.category === 'weapon' && vm.mergePreviewTier !== null
                ? '可与现有兵刃合成升阶'
                : '与当前已装备灯芯门派契合';
          }
          badgesRow.appendChild(tagEl);
        }
        if (vm.ownedBadge) {
          const isUnique = Boolean(vm.isLegendary || vm.ownedBadge === '唯一');
          badgesRow.appendChild(
            createEl(
              doc,
              'span',
              isUnique ? 'iw-shelf-owned-pill is-unique' : 'iw-shelf-owned-pill',
              vm.ownedBadge,
            ),
          );
        }
        body.appendChild(badgesRow);
      }

      const effectEl = createEl(doc, 'div', 'iw-shelf-effect', item.shortEffect);
      effectEl.title =
        item.category === 'wick'
          ? WICKS_BY_ID[item.wickId]?.description ?? item.shortEffect
          : item.shortEffect;
      body.appendChild(effectEl);

      if (vm.pros.length > 0 || vm.cons.length > 0) {
        const statsWrap = createEl(doc, 'div', 'iw-shelf-stats');
        for (const p of vm.pros) {
          statsWrap.appendChild(createEl(doc, 'span', 'iw-stat-pro', p));
        }
        for (const c of vm.cons) {
          statsWrap.appendChild(createEl(doc, 'span', 'iw-stat-con', c));
        }
        body.appendChild(statsWrap);
      }

      card.appendChild(body);

      const actions = createEl(doc, 'div', 'iw-shelf-actions');
      const buyBtn = createEl(
        doc,
        'button',
        'iw-shelf-buy-btn',
        item.sold
          ? '已售罄'
          : vm.disabledReason && !vm.canAfford && vm.disabledReason.startsWith('墨滴不足')
            ? `${item.price} 墨（不足）`
            : vm.disabledReason
              ? vm.disabledReason
              : `购买 · ${item.price} 墨`,
      );
      buyBtn.type = 'button';
      buyBtn.disabled = !vm.canBuy;
      buyBtn.title = vm.disabledReason ?? `花费 ${item.price} 墨滴购买`;
      if (!item.sold && this.recentlyDiscountedShelf && item.price < item.basePrice) {
        buyBtn.classList.add('is-price-discounted');
      }
      buyBtn.addEventListener('click', () => {
        if (this.hoveredShelfDeckSpotlight !== null) {
          this.hoveredShelfDeckSpotlight = null;
          this.syncDeckRankHighlight();
        }
        if (this.hoveredManualSlotIndex !== null) {
          this.hoveredManualSlotIndex = null;
          this.syncManualHoverPreview();
        }
        this.setEconomyHoverPreview(null);
        this.setBossReadinessHoverAction(null);
        this.callbacks.onBuySlot?.(item.slotIndex);
      });

      if (!item.sold && !hasPending && (item.category === 'wick' || item.category === 'card_pack')) {
        let activeSpotlight: ShopShelfDeckSpotlight | null = null;
        let pointerInside = false;
        const activateShelfSpotlight = () => {
          const next = computeShopShelfDeckSpotlight(item, player, WICKS_BY_ID);
          if (activeSpotlight !== null && this.hoveredShelfDeckSpotlight === activeSpotlight && next !== null) {
            return;
          }
          activeSpotlight = next;
          this.hoveredShelfDeckSpotlight = next;
          this.syncDeckRankHighlight();
        };
        const clearShelfSpotlight = () => {
          if (activeSpotlight !== null && this.hoveredShelfDeckSpotlight === activeSpotlight) {
            this.hoveredShelfDeckSpotlight = null;
            activeSpotlight = null;
            this.syncDeckRankHighlight();
          }
        };
        card.addEventListener('mouseenter', () => {
          pointerInside = true;
          activateShelfSpotlight();
        });
        card.addEventListener('mouseleave', () => {
          pointerInside = false;
          const activeEl = doc.activeElement as Node | null | undefined;
          if (activeEl && typeof card.contains === 'function' && card.contains(activeEl)) {
            return;
          }
          clearShelfSpotlight();
        });
        card.addEventListener('focusin', activateShelfSpotlight);
        card.addEventListener('focusout', (event?: Event) => {
          const related = (event as FocusEvent | undefined)?.relatedTarget as Node | null | undefined;
          if (related && typeof card.contains === 'function' && card.contains(related)) {
            return;
          }
          if (pointerInside) {
            return;
          }
          clearShelfSpotlight();
        });
      }

      if (!item.sold && !hasPending && item.category === 'manual') {
        let pointerInside = false;
        const activateManualPreview = () => {
          if (this.hoveredManualSlotIndex === item.slotIndex) {
            return;
          }
          this.hoveredManualSlotIndex = item.slotIndex;
          this.syncManualHoverPreview();
        };
        const clearManualPreview = () => {
          if (this.hoveredManualSlotIndex === item.slotIndex) {
            this.hoveredManualSlotIndex = null;
            this.syncManualHoverPreview();
          }
        };
        card.addEventListener('mouseenter', () => {
          pointerInside = true;
          activateManualPreview();
        });
        card.addEventListener('mouseleave', () => {
          pointerInside = false;
          const activeEl = doc.activeElement as Node | null | undefined;
          if (activeEl && typeof card.contains === 'function' && card.contains(activeEl)) {
            return;
          }
          clearManualPreview();
        });
        card.addEventListener('focusin', activateManualPreview);
        card.addEventListener('focusout', (event?: Event) => {
          const related = (event as FocusEvent | undefined)?.relatedTarget as Node | null | undefined;
          if (related && typeof card.contains === 'function' && card.contains(related)) {
            return;
          }
          if (pointerInside) {
            return;
          }
          clearManualPreview();
        });
      }

      const hasActionPreview =
        this.baseBossReadiness !== null || this.baseDeckBuildHealth !== null;

      if (item.category === 'weapon' && !item.sold) {
        const weaponHoverAction: BossEveReadinessPreviewAction = { kind: 'buy_weapon', slot: item };
        const activateWeaponPreview = () => {
          this.hoveredSellWeaponSlotIndex = null;
          this.hoveredWeaponSlotIndex = item.slotIndex;
          this.syncWeaponHoverPreview();
          if (this.baseBossReadiness !== null) {
            this.setBossReadinessHoverAction(weaponHoverAction);
          }
        };
        const clearWeaponPreview = () => {
          if (this.hoveredWeaponSlotIndex === item.slotIndex) {
            this.hoveredWeaponSlotIndex = null;
            this.syncWeaponHoverPreview();
          }
          if (this.hoveredBossReadinessAction === weaponHoverAction) {
            this.setBossReadinessHoverAction(null);
          }
        };
        card.addEventListener('mouseenter', activateWeaponPreview);
        card.addEventListener('mouseleave', clearWeaponPreview);
        card.addEventListener('focusin', activateWeaponPreview);
        card.addEventListener('focusout', clearWeaponPreview);
        buyBtn.addEventListener('focusin', activateWeaponPreview);
        buyBtn.addEventListener('focusout', clearWeaponPreview);
      }

      if (item.category === 'wick' && !item.sold) {
        const wickHoverAction: BossEveReadinessPreviewAction = { kind: 'buy_wick', slot: item };
        const activateWickPreview = () => {
          this.hoveredSellWickSlotIndex = null;
          this.hoveredOptimizeWickOrder = false;
          this.hoveredWickSlotIndex = item.slotIndex;
          if (hasActionPreview) {
            this.setBossReadinessHoverAction(wickHoverAction);
          }
          this.syncWickHoverPreview();
        };
        const clearWickPreview = () => {
          if (this.hoveredBossReadinessAction === wickHoverAction) {
            this.setBossReadinessHoverAction(null);
          }
          if (this.hoveredWickSlotIndex === item.slotIndex) {
            this.hoveredWickSlotIndex = null;
            this.syncWickHoverPreview();
          }
        };
        card.addEventListener('mouseenter', activateWickPreview);
        card.addEventListener('mouseleave', clearWickPreview);
        card.addEventListener('focusin', activateWickPreview);
        card.addEventListener('focusout', clearWickPreview);
        buyBtn.addEventListener('focusin', activateWickPreview);
        buyBtn.addEventListener('focusout', clearWickPreview);
      }

      if (item.category === 'item' && !item.sold) {
        const itemHoverAction: BossEveReadinessPreviewAction = {
          kind: 'buy_item',
          itemId: item.itemId,
          price: item.price,
        };
        const activateItemPreview = () => {
          this.hoveredItemId = item.itemId;
          this.syncItemHoverPreview();
          if (hasActionPreview) {
            this.setBossReadinessHoverAction(itemHoverAction);
          }
        };
        const clearItemPreview = () => {
          if (this.hoveredItemId === item.itemId) {
            this.hoveredItemId = null;
            this.syncItemHoverPreview();
          }
          if (this.hoveredBossReadinessAction === itemHoverAction) {
            this.setBossReadinessHoverAction(null);
          }
        };
        card.addEventListener('mouseenter', activateItemPreview);
        card.addEventListener('mouseleave', clearItemPreview);
        card.addEventListener('focusin', activateItemPreview);
        card.addEventListener('focusout', clearItemPreview);
        buyBtn.addEventListener('focusin', activateItemPreview);
        buyBtn.addEventListener('focusout', clearItemPreview);
      }

      const lockBtn = createEl(
        doc,
        'button',
        `iw-btn-ghost${item.locked ? ' is-active' : ''}`,
        item.locked ? '已锁' : '锁',
      );
      lockBtn.type = 'button';
      lockBtn.disabled = item.sold;
      lockBtn.title = item.locked ? '取消锁定' : '锁定留到下一夜';
      lockBtn.addEventListener('click', () => {
        if (this.hoveredShelfDeckSpotlight !== null) {
          this.hoveredShelfDeckSpotlight = null;
          this.syncDeckRankHighlight();
        }
        if (this.hoveredManualSlotIndex !== null) {
          this.hoveredManualSlotIndex = null;
          this.syncManualHoverPreview();
        }
        this.setEconomyHoverPreview(null);
        this.setBossReadinessHoverAction(null);
        this.callbacks.onToggleLock?.(item.slotIndex);
      });

      if (!item.sold && vm.canBuy && canLeaveShop(state)) {
        const shelfEconDelta: ShopEconomyDeltaInput =
          item.category === 'wick'
            ? {
                inkDelta: -item.price,
                addWick: {
                  id: item.wickId,
                  sect: item.sect,
                  ...(item.secondarySect !== undefined
                    ? { secondarySect: item.secondarySect }
                    : {}),
                  stacks: 0,
                },
              }
            : { inkDelta: -item.price };
        const activateShelfEcon = () => this.setEconomyHoverPreview(shelfEconDelta);
        const clearShelfEcon = () => {
          if (this.hoveredEconomyDelta === shelfEconDelta) {
            this.setEconomyHoverPreview(null);
          }
        };
        card.addEventListener('mouseenter', activateShelfEcon);
        card.addEventListener('mouseleave', clearShelfEcon);
        card.addEventListener('focusin', (ev) => {
          if (ev?.target === lockBtn) return;
          activateShelfEcon();
        });
        card.addEventListener('focusout', clearShelfEcon);
        body.addEventListener('mouseenter', activateShelfEcon);
        buyBtn.addEventListener('mouseenter', activateShelfEcon);
        buyBtn.addEventListener('focusin', activateShelfEcon);
        buyBtn.addEventListener('focusout', clearShelfEcon);
        lockBtn.addEventListener('mouseenter', (ev) => {
          ev?.stopPropagation?.();
          clearShelfEcon();
        });
        lockBtn.addEventListener('focusin', (ev) => {
          ev?.stopPropagation?.();
          clearShelfEcon();
        });
      }

      actions.append(buyBtn, lockBtn);
      card.appendChild(actions);
      grid.appendChild(card);
    }

    this.shelfColBodyEl.appendChild(grid);
  }

  private renderShelfFooter(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.shelfFooterEl) return;
    const doc = this.shelfFooterEl.ownerDocument;
    const rerollPrice = getCurrentRerollPrice(state, player);
    const hasPending = state.pendingCardPack !== null || state.pendingManualPack !== null;
    const canReroll = !hasPending && player.inkDrops >= rerollPrice;

    this.shelfFooterEl.replaceChildren();

    const toast = createEl(doc, 'div', 'iw-shop-toast', this.toastMessage);
    toast.title = this.toastMessage;

    const rerollLabel = rerollPrice === 0 ? '免费首刷 (0 墨)' : `刷新货架 · ${rerollPrice} 墨`;
    const rerollBtn = createEl(doc, 'button', 'iw-btn-ghost iw-shop-reroll-btn', rerollLabel);
    rerollBtn.type = 'button';
    rerollBtn.disabled = !canReroll;
    const nextRerollPrice = getCurrentRerollPrice(
      { ...state, rerollCount: state.rerollCount + 1 },
      player,
    );
    rerollBtn.title = hasPending
      ? '请先完成或跳过当前符牌包/秘籍选择'
      : `本夜已刷新 ${state.rerollCount} 次；下次再刷需 ${nextRerollPrice} 墨（第 3 夜起第 4 刷加速涨价，5 杂共鸣首刷免费）`;
    rerollBtn.addEventListener('click', () => {
      this.setEconomyHoverPreview(null);
      this.setBossReadinessHoverAction(null);
      this.callbacks.onReroll?.();
    });
    if (canReroll && rerollPrice > 0) {
      this.bindEconomyHover(rerollBtn, { inkDelta: -rerollPrice }, true);
    }

    this.rerollBtnEl = rerollBtn;
    this.shelfFooterEl.append(toast, rerollBtn);
    this.syncGuideMechanicSpotlight();
  }

  private renderDeckCol(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.deckColBodyEl) return;
    const prevScroll = this.deckColBodyEl.scrollTop ?? 0;
    this.hoveredRankFilter = null;
    this.hoveredElementFilter = null;
    this.hoveredSealFilter = null;
    this.hoveredShelfDeckSpotlight = null;
    if (this.hoveredEconomyDelta !== null) {
      this.setEconomyHoverPreview(null);
    }
    if (this.hoveredBossReadinessAction?.kind === 'deck_service') {
      this.setBossReadinessHoverAction(null);
    }
    const doc = this.deckColBodyEl.ownerDocument;
    const vm = buildDeckOverviewViewModel(state, player);
    const hasPending = state.pendingCardPack !== null || state.pendingManualPack !== null;
    if (this.pinnedRankFilter !== null && (vm.rankCounts[this.pinnedRankFilter] ?? 0) <= 0) {
      this.pinnedRankFilter = null;
    }
    if (
      this.pinnedElementFilter !== null &&
      (vm.elementCounts[this.pinnedElementFilter] ?? 0) <= 0
    ) {
      this.pinnedElementFilter = null;
    }
    if (this.pinnedSealFilter !== null) {
      const pinnedSealCount =
        this.pinnedSealFilter === 'none'
          ? vm.unsealedCount
          : (vm.sealCounts[this.pinnedSealFilter] ?? 0);
      if (pinnedSealCount <= 0) {
        this.pinnedSealFilter = null;
      }
    }

    this.deckColBodyEl.replaceChildren();
    this.renderDeckBuildHealthSlot();
    this.deckCardEls = [];
    this.deckRankPillEls.clear();
    this.deckElementPillEls.clear();
    this.deckSealPillEls.clear();
    this.deckFilterClearBtnEl = null;

    const services = createEl(doc, 'div', 'iw-deck-services');
    const isFirstShopDeferred =
      this.activeFirstShopGuide !== null && !this.activeFirstShopGuide.completed;
    services.classList.toggle('is-n1-deferred', isFirstShopDeferred);

    // 整个第 1 夜初入指引激活期与中栏副标题「第 1 夜可先跳过改牌」口径一致，第 2 夜或关闭指引后自动显现
    const craftGuide =
      this.activeFirstShopGuide === null
        ? computeShopDeckCraftGuidance(state, player, WICKS_BY_ID, undefined, {
            activeDyeElement:
              this.deckMode === 'dye' && this.userPickedDyeElement
                ? this.selectedDyeElement
                : undefined,
            activeSeal: this.deckMode === 'apply_seal' ? this.selectedSeal : undefined,
          })
        : null;
    if (this.deckMode === 'dye' && !this.userPickedDyeElement && craftGuide) {
      this.selectedDyeElement = craftGuide.defaultDyeElement;
    }
    const recModeSet = new Set<ActiveDeckCraftMode>(craftGuide?.recommendedModes ?? []);
    const recSeal = craftGuide?.recommendedSeal ?? null;
    const buildGroups = buildDeckBuildGroupsView(state, player, WICKS_BY_ID);
    const inActionMode = this.deckMode !== 'browse';
    const activeCraftReasons: Readonly<Record<string, string>> =
      inActionMode && craftGuide
        ? (craftGuide.recommendedCardReasonsByMode[this.deckMode as ActiveDeckCraftMode] ?? {})
        : {};
    const activeCraftRecSet = new Set<string>();
    if (inActionMode && craftGuide) {
      const candidateIds = new Set(
        craftGuide.recommendedCardIdsByMode[this.deckMode as ActiveDeckCraftMode] ?? [],
      );
      if (candidateIds.size > 0) {
        for (const card of vm.sortedCards) {
          if (!candidateIds.has(card.id)) continue;
          const check = getDeckCardActionEligibility(card, this.deckMode, vm, {
            dyeTargetElement: this.selectedDyeElement,
            sealTarget: this.selectedSeal,
          });
          if (check.eligible) {
            activeCraftRecSet.add(card.id);
          }
        }
      }
    }
    const pinnedCount = activeCraftRecSet.size;

    if (craftGuide) {
      const craftStrip = createEl(doc, 'div', 'iw-deck-craft-guide');
      const summaryWithPin =
        inActionMode && pinnedCount > 0
          ? `${craftGuide.summaryText} · 已置顶 ${pinnedCount} 张「荐」目标`
          : craftGuide.summaryText;
      craftStrip.append(
        createEl(doc, 'span', 'iw-deck-craft-badge', craftGuide.buildBadge),
        createEl(doc, 'span', 'iw-deck-craft-text', summaryWithPin),
      );
      services.appendChild(craftStrip);
    }

    if (
      this.activeFirstShopGuide === null &&
      buildGroups.pruneNudge !== null &&
      this.deckMode !== 'incinerate'
    ) {
      const nudge = buildGroups.pruneNudge;
      const pruneRow = createEl(doc, 'div', 'iw-deck-prune-nudge');
      pruneRow.title = nudge.detail;
      const pruneText = createEl(doc, 'span', 'iw-deck-prune-text', nudge.headline);
      const pruneBtn = createEl(doc, 'button', 'iw-deck-prune-cta', nudge.ctaLabel);
      pruneBtn.type = 'button';
      pruneBtn.disabled = !nudge.canAffordNow || hasPending;
      pruneBtn.title = nudge.detail;
      pruneBtn.addEventListener('click', () => {
        if (!nudge.canAffordNow || hasPending) return;
        this.setEconomyHoverPreview(null);
        this.deckSortMode = 'build';
        this.deckMode = 'incinerate';
        if (this.deckColBodyEl) {
          this.deckColBodyEl.scrollTop = 0;
        }
        this.renderDeckCol(state, player);
      });
      this.bindEconomyHover(
        pruneBtn,
        { inkDelta: -nudge.incineratePrice },
        nudge.canAffordNow && !hasPending && nudge.incineratePrice > 0,
      );
      pruneRow.append(pruneText, pruneBtn);
      services.appendChild(pruneRow);
    }

    // 第 1 行：加牌 / 焚化删牌 / 拓印
    const row1 = createEl(doc, 'div', 'iw-service-row');
    const addBtn = createEl(doc, 'button', 'iw-btn-ghost', `+ 加牌 ${vm.addCardPrice}墨`);
    addBtn.type = 'button';
    addBtn.disabled = !vm.canAddCard;
    addBtn.title = vm.addCardDisabledReason ?? `花费 ${vm.addCardPrice} 墨滴随机加入 1 张新符牌`;
    addBtn.addEventListener('click', () => {
      this.setEconomyHoverPreview(null);
      this.setBossReadinessHoverAction(null);
      this.callbacks.onAddCard?.();
    });
    this.bindEconomyHover(addBtn, { inkDelta: -vm.addCardPrice }, vm.canAddCard && vm.addCardPrice > 0);

    const incBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'incinerate' ? ' is-active' : ''}${vm.canIncinerate && recModeSet.has('incinerate') ? ' is-craft-service-rec' : ''}`,
      `焚化 ${vm.incineratePrice}墨 (${vm.incinerateRemainingThisNight}/${vm.incinerateMaxPerNight})`,
    );
    incBtn.type = 'button';
    incBtn.disabled = !vm.canIncinerate;
    incBtn.title = vm.incinerateDisabledReason ?? `销毁 1 张符牌（牌组 ≥${vm.minDeckSize} 保护）`;
    incBtn.addEventListener('click', () => {
      const entering = this.deckMode !== 'incinerate';
      this.deckMode = entering ? 'incinerate' : 'browse';
      if (entering && this.deckColBodyEl) {
        this.deckColBodyEl.scrollTop = 0;
      }
      this.renderDeckCol(state, player);
    });
    this.bindEconomyHover(
      incBtn,
      { inkDelta: -vm.incineratePrice },
      this.deckMode !== 'incinerate' && vm.canIncinerate && vm.incineratePrice > 0,
    );

    const dupBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'duplicate' ? ' is-active' : ''}${vm.canDuplicate && recModeSet.has('duplicate') ? ' is-craft-service-rec' : ''}`,
      `拓印 ${vm.duplicatePrice}墨 (${vm.duplicateRemainingThisNight}/${vm.duplicateMaxPerNight})`,
    );
    dupBtn.type = 'button';
    dupBtn.disabled = !vm.canDuplicate;
    dupBtn.title =
      vm.duplicateDisabledReason ??
      `复制 1 张符牌含蜡封（牌库 ≤${vm.maxDeckSize} 张，同点同色 ≤${vm.maxCopiesPerRankElement} 份）`;
    dupBtn.addEventListener('click', () => {
      const entering = this.deckMode !== 'duplicate';
      this.deckMode = entering ? 'duplicate' : 'browse';
      if (entering && this.deckColBodyEl) {
        this.deckColBodyEl.scrollTop = 0;
      }
      this.renderDeckCol(state, player);
    });
    this.bindEconomyHover(
      dupBtn,
      { inkDelta: -vm.duplicatePrice },
      this.deckMode !== 'duplicate' && vm.canDuplicate && vm.duplicatePrice > 0,
    );
    row1.append(addBtn, incBtn, dupBtn);

    // 第 2 行：染墨 / 调点 +1 / 调点 -1
    const row2 = createEl(doc, 'div', 'iw-service-row');
    const dyeBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'dye' ? ' is-active' : ''}${vm.canDye && recModeSet.has('dye') ? ' is-craft-service-rec' : ''}`,
      `染墨 ${vm.dyePrice}墨 (${vm.dyeRemainingThisNight}/${vm.dyeMaxPerNight})`,
    );
    dyeBtn.type = 'button';
    dyeBtn.disabled = !vm.canDye;
    dyeBtn.title = vm.dyeDisabledReason ?? '选择目标元素后点牌染色（保留点数与蜡封，禁点同色牌）';
    dyeBtn.addEventListener('click', () => {
      if (this.deckMode === 'dye') {
        this.deckMode = 'browse';
      } else {
        if (!this.userPickedDyeElement && craftGuide) {
          this.selectedDyeElement = craftGuide.defaultDyeElement;
        }
        this.deckMode = 'dye';
        if (this.deckColBodyEl) {
          this.deckColBodyEl.scrollTop = 0;
        }
      }
      this.renderDeckCol(state, player);
    });
    this.bindEconomyHover(
      dyeBtn,
      { inkDelta: -vm.dyePrice },
      this.deckMode !== 'dye' && vm.canDye && vm.dyePrice > 0,
    );

    const tuneUpBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'tune_up' ? ' is-active' : ''}${vm.canTune && recModeSet.has('tune_up') ? ' is-craft-service-rec' : ''}`,
      `调点 +1 · ${vm.tunePrice}墨 (${vm.tuneRemainingThisNight}/${vm.tuneMaxPerNight})`,
    );
    tuneUpBtn.type = 'button';
    tuneUpBtn.disabled = !vm.canTune;
    tuneUpBtn.title = vm.tuneDisabledReason ?? '点击下方符牌使点数 +1（10 点不可再升）';
    tuneUpBtn.addEventListener('click', () => {
      const entering = this.deckMode !== 'tune_up';
      this.deckMode = entering ? 'tune_up' : 'browse';
      if (entering && this.deckColBodyEl) {
        this.deckColBodyEl.scrollTop = 0;
      }
      this.renderDeckCol(state, player);
    });
    this.bindEconomyHover(
      tuneUpBtn,
      { inkDelta: -vm.tunePrice },
      this.deckMode !== 'tune_up' && vm.canTune && vm.tunePrice > 0,
    );

    const tuneDownBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'tune_down' ? ' is-active' : ''}${vm.canTune && recModeSet.has('tune_down') ? ' is-craft-service-rec' : ''}`,
      `调点 -1 · ${vm.tunePrice}墨`,
    );
    tuneDownBtn.type = 'button';
    tuneDownBtn.disabled = !vm.canTune;
    tuneDownBtn.title = vm.tuneDisabledReason ?? `点击下方符牌使点数 -1（花费 ${vm.tunePrice} 墨，1 点不可再降）`;
    tuneDownBtn.addEventListener('click', () => {
      const entering = this.deckMode !== 'tune_down';
      this.deckMode = entering ? 'tune_down' : 'browse';
      if (entering && this.deckColBodyEl) {
        this.deckColBodyEl.scrollTop = 0;
      }
      this.renderDeckCol(state, player);
    });
    this.bindEconomyHover(
      tuneDownBtn,
      { inkDelta: -vm.tunePrice },
      this.deckMode !== 'tune_down' && vm.canTune && vm.tunePrice > 0,
    );
    row2.append(dyeBtn, tuneUpBtn, tuneDownBtn);

    // 第 3 行：四色封蜡
    const row3 = createEl(doc, 'div', 'iw-service-row');
    for (const sealId of WAX_SEAL_ORDER) {
      const sealDef = WAX_SEALS[sealId];
      const price = vm.sealPrices[sealId];
      const active = this.deckMode === 'apply_seal' && this.selectedSeal === sealId;
      const canUseSeal = !hasPending && player.inkDrops >= price;
      const isRecSeal =
        canUseSeal && (recSeal === sealId || (recSeal === null && recModeSet.has('apply_seal') && sealId === 'cinnabar'));
      const btn = createEl(
        doc,
        'button',
        `iw-btn-ghost${active ? ' is-active' : ''}${isRecSeal ? ' is-craft-service-rec' : ''}`,
      );
      btn.type = 'button';
      btn.disabled = !canUseSeal;
      btn.title = `${sealDef.shortEffect}（点击后任选牌组中一张牌施印）`;
      btn.append(
        createIconSpan(doc, renderSealSvg(sealId, 11)),
        createEl(doc, 'span', undefined, ` ${sealDef.name} ${price}墨`),
      );
      btn.addEventListener('click', () => {
        if (active) {
          this.deckMode = 'browse';
        } else {
          this.deckMode = 'apply_seal';
          this.selectedSeal = sealId;
          if (this.deckColBodyEl) {
            this.deckColBodyEl.scrollTop = 0;
          }
        }
        this.renderDeckCol(state, player);
      });
      this.bindEconomyHover(btn, { inkDelta: -price }, !active && canUseSeal && price > 0);
      row3.appendChild(btn);
    }
    services.append(row1, row2, row3);

    if (this.deckMode !== 'browse') {
      const banner = createEl(doc, 'div', 'iw-deck-mode-banner');
      banner.style.display = 'flex';
      banner.style.flexWrap = 'wrap';
      banner.style.alignItems = 'center';
      banner.style.justifyContent = 'space-between';
      banner.style.gap = '6px';

      let bannerText = '';
      if (this.deckMode === 'incinerate') {
        bannerText = `【焚化】点牌永久销毁（${vm.incineratePrice} 墨，下限 ${vm.minDeckSize} 张）`;
      } else if (this.deckMode === 'apply_seal') {
        bannerText = `【封蜡 · ${WAX_SEALS[this.selectedSeal].name}】点牌施印（${vm.sealPrices[this.selectedSeal]} 墨）`;
      } else if (this.deckMode === 'dye') {
        bannerText = `【染墨 → ${ELEMENT_META[this.selectedDyeElement].name}】选目标元素后点异色牌染色（${vm.dyePrice} 墨）`;
      } else if (this.deckMode === 'tune_up') {
        bannerText = `【调点 +1】点牌点数 +1（${vm.tunePrice} 墨，10 点禁选）`;
      } else if (this.deckMode === 'tune_down') {
        bannerText = `【调点 -1】点牌点数 -1（${vm.tunePrice} 墨，1 点禁选）`;
      } else if (this.deckMode === 'duplicate') {
        bannerText = `【拓印】点牌复制含蜡封（${vm.duplicatePrice} 墨，上限 ${vm.maxDeckSize} 张 / 单张 ${vm.maxCopiesPerRankElement} 份）`;
      }

      const leftGroup = createEl(doc, 'div');
      leftGroup.style.display = 'flex';
      leftGroup.style.flexWrap = 'wrap';
      leftGroup.style.alignItems = 'center';
      leftGroup.style.gap = '5px';
      leftGroup.appendChild(createEl(doc, 'span', undefined, bannerText));

      if (this.deckMode === 'dye') {
        for (const elId of ELEMENTS) {
          const elMeta = ELEMENT_META[elId];
          const elBtn = createEl(
            doc,
            'button',
            `iw-btn-ghost${this.selectedDyeElement === elId ? ' is-active' : ''}`,
          );
          elBtn.type = 'button';
          elBtn.style.display = 'inline-flex';
          elBtn.style.alignItems = 'center';
          elBtn.style.gap = '3px';
          elBtn.append(
            createIconSpan(doc, renderElementSvg(elId, 11)),
            createEl(doc, 'span', undefined, elMeta.name),
          );
          elBtn.addEventListener('click', () => {
            this.selectedDyeElement = elId;
            this.userPickedDyeElement = true;
            this.renderDeckCol(state, player);
          });
          leftGroup.appendChild(elBtn);
        }
      }

      const exitBtn = createEl(doc, 'button', 'iw-btn-ghost', '取消');
      exitBtn.type = 'button';
      exitBtn.addEventListener('click', () => {
        this.deckMode = 'browse';
        this.renderDeckCol(state, player);
      });
      banner.append(leftGroup, exitBtn);
      services.appendChild(banner);
    }

    const statsStrip = createEl(doc, 'div', 'iw-deck-stats-strip');
    const totalSpan = createEl(doc, 'span');
    totalSpan.append(
      createEl(doc, 'span', undefined, '共 '),
      createEl(doc, 'strong', undefined, `${vm.totalCards}/${vm.maxDeckSize}`),
      createEl(doc, 'span', undefined, ' 张'),
    );

    const elementFilterGroup = createEl(doc, 'div', 'iw-deck-filter-group');
    for (const elId of ELEMENTS) {
      const count = vm.elementCounts[elId] ?? 0;
      const elMeta = ELEMENT_META[elId];
      const pillBtn = createEl(
        doc,
        'button',
        `iw-deck-filter-pill is-element${count === 0 ? ' is-zero' : ''}`,
      );
      pillBtn.type = 'button';
      pillBtn.dataset.filterElement = elId;
      pillBtn.disabled = count === 0 || hasPending;
      pillBtn.title =
        count > 0
          ? `${elMeta.name}系（${count} 张）· 悬停预览，点击锁定筛选（可与蜡封/点数叠加）`
          : `${elMeta.name}系（当前 0 张）`;
      pillBtn.append(
        createIconSpan(doc, renderElementSvg(elId, 10)),
        createEl(doc, 'span', undefined, `${elMeta.name}${count}`),
      );
      if (count > 0 && !hasPending) {
        pillBtn.addEventListener('mouseenter', () => {
          this.hoveredElementFilter = elId;
          this.hoveredSealFilter = null;
          this.hoveredRankFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('mouseleave', () => {
          if (this.hoveredElementFilter === elId) {
            this.hoveredElementFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('focusin', () => {
          this.hoveredElementFilter = elId;
          this.hoveredSealFilter = null;
          this.hoveredRankFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('focusout', () => {
          if (this.hoveredElementFilter === elId) {
            this.hoveredElementFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('click', () => {
          this.pinnedElementFilter = this.pinnedElementFilter === elId ? null : elId;
          this.hoveredElementFilter = null;
          this.syncDeckRankHighlight();
        });
      }
      this.deckElementPillEls.set(elId, pillBtn);
      elementFilterGroup.appendChild(pillBtn);
    }

    const sealFilterGroup = createEl(doc, 'div', 'iw-deck-filter-group');
    for (const sealId of SHOP_DECK_SEAL_FILTER_ORDER) {
      const count = sealId === 'none' ? vm.unsealedCount : (vm.sealCounts[sealId] ?? 0);
      const shortLabel = SHOP_DECK_SEAL_SHORT_LABELS[sealId];
      const fullLabel = SHOP_DECK_SEAL_FULL_LABELS[sealId];
      const pillBtn = createEl(
        doc,
        'button',
        `iw-deck-filter-pill is-seal${count === 0 ? ' is-zero' : ''}`,
        `${shortLabel}${count}`,
      );
      pillBtn.type = 'button';
      pillBtn.dataset.filterSeal = sealId;
      pillBtn.disabled = count === 0 || hasPending;
      pillBtn.title =
        count > 0
          ? `${fullLabel}（${count} 张）${sealId !== 'none' ? ` · ${WAX_SEALS[sealId].shortEffect}` : ' · 尚未封蜡的符牌'}｜悬停预览，点击锁定筛选`
          : `${fullLabel}（当前 0 张）`;
      if (count > 0 && !hasPending) {
        pillBtn.addEventListener('mouseenter', () => {
          this.hoveredSealFilter = sealId;
          this.hoveredElementFilter = null;
          this.hoveredRankFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('mouseleave', () => {
          if (this.hoveredSealFilter === sealId) {
            this.hoveredSealFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('focusin', () => {
          this.hoveredSealFilter = sealId;
          this.hoveredElementFilter = null;
          this.hoveredRankFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('focusout', () => {
          if (this.hoveredSealFilter === sealId) {
            this.hoveredSealFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('click', () => {
          this.pinnedSealFilter = this.pinnedSealFilter === sealId ? null : sealId;
          this.hoveredSealFilter = null;
          this.syncDeckRankHighlight();
        });
      }
      this.deckSealPillEls.set(sealId, pillBtn);
      sealFilterGroup.appendChild(pillBtn);
    }

    const clearFilterBtn = createEl(doc, 'button', 'iw-deck-filter-clear', '× 清筛');
    clearFilterBtn.type = 'button';
    clearFilterBtn.disabled = hasPending;
    clearFilterBtn.dataset.action = 'clear-deck-filters';
    clearFilterBtn.title = '一键清除全部已锁定的元素 / 蜡封 / 点数筛选';
    clearFilterBtn.addEventListener('click', () => {
      if (hasPending) return;
      this.pinnedElementFilter = null;
      this.pinnedSealFilter = null;
      this.pinnedRankFilter = null;
      this.hoveredElementFilter = null;
      this.hoveredSealFilter = null;
      this.hoveredRankFilter = null;
      this.hoveredShelfDeckSpotlight = null;
      this.syncDeckRankHighlight();
    });
    this.deckFilterClearBtnEl = clearFilterBtn;

    statsStrip.append(totalSpan, elementFilterGroup, sealFilterGroup, clearFilterBtn);

    const rankDist = buildDeckRankDistributionView(player.deck, player.wicks, WICKS_BY_ID);
    this.deckRankSummaryHint = rankDist.summaryHint;
    const rankStrip = createEl(doc, 'div', 'iw-deck-rank-strip');
    const rankHead = createEl(doc, 'div', 'iw-deck-rank-head');
    const rankStatusEl = createEl(
      doc,
      'span',
      'iw-deck-rank-status',
      rankDist.summaryHint ? `点数分布 · ${rankDist.summaryHint}` : '点数分布',
    );
    this.deckRankStatusEl = rankStatusEl;

    const sortToggle = createEl(doc, 'div', 'iw-deck-sort-toggle');
    const sortByElBtn = createEl(
      doc,
      'button',
      `iw-deck-sort-btn${this.deckSortMode === 'element' ? ' is-active' : ''}`,
      '按元素',
    );
    sortByElBtn.type = 'button';
    sortByElBtn.disabled = hasPending;
    sortByElBtn.title = '按烬 / 霜 / 雷 / 影元素分组展示牌组';
    sortByElBtn.addEventListener('click', () => {
      if (this.deckSortMode === 'element') return;
      this.deckSortMode = 'element';
      this.renderDeckCol(state, player);
    });
    const sortByRankBtn = createEl(
      doc,
      'button',
      `iw-deck-sort-btn${this.deckSortMode === 'rank' ? ' is-active' : ''}`,
      '按点数',
    );
    sortByRankBtn.type = 'button';
    sortByRankBtn.disabled = hasPending;
    sortByRankBtn.title = '按 10 → 1 点数归类展示牌组，方便拓印重牌与调点凑顺子';
    sortByRankBtn.addEventListener('click', () => {
      if (this.deckSortMode === 'rank') return;
      this.deckSortMode = 'rank';
      this.renderDeckCol(state, player);
    });
    const sortByBuildBtn = createEl(
      doc,
      'button',
      `iw-deck-sort-btn${this.deckSortMode === 'build' ? ' is-active' : ''}`,
      '按构筑',
    );
    sortByBuildBtn.type = 'button';
    sortByBuildBtn.disabled = hasPending;
    sortByBuildBtn.title = buildGroups.hasBuildProfile
      ? `按当前构筑（${buildGroups.buildLabel}）分为核心 / 过渡 / 可焚化杂牌三组`
      : '按封蜡高点 / 过渡 / 低点素纸分组（装上灯芯后自动按流派细分）';
    sortByBuildBtn.addEventListener('click', () => {
      if (this.deckSortMode === 'build') return;
      this.deckSortMode = 'build';
      this.renderDeckCol(state, player);
    });
    sortToggle.append(sortByElBtn, sortByRankBtn, sortByBuildBtn);
    rankHead.append(rankStatusEl, sortToggle);

    const rankGrid = createEl(doc, 'div', 'iw-deck-rank-grid');
    for (let i = 0; i < rankDist.entries.length; i++) {
      const entry = rankDist.entries[i]!;
      const pillClass = [
        'iw-deck-rank-pill',
        entry.tone !== 'normal' ? `is-${entry.tone}` : '',
        entry.count === 0 ? 'is-zero' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const pillBtn = createEl(doc, 'button', pillClass);
      pillBtn.type = 'button';
      pillBtn.dataset.rank = String(entry.rank);
      pillBtn.disabled = entry.count === 0 || hasPending;
      pillBtn.title = entry.title;
      pillBtn.append(
        createEl(doc, 'span', 'iw-deck-rank-num', String(entry.rank)),
        createEl(doc, 'span', 'iw-deck-rank-cnt', String(entry.count)),
      );
      if (entry.count > 0 && !hasPending) {
        const rankNum = entry.rank;
        pillBtn.addEventListener('mouseenter', () => {
          this.hoveredRankFilter = rankNum;
          this.hoveredElementFilter = null;
          this.hoveredSealFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('mouseleave', () => {
          if (this.hoveredRankFilter === rankNum) {
            this.hoveredRankFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('focusin', () => {
          this.hoveredRankFilter = rankNum;
          this.hoveredElementFilter = null;
          this.hoveredSealFilter = null;
          this.syncDeckRankHighlight();
        });
        pillBtn.addEventListener('focusout', () => {
          if (this.hoveredRankFilter === rankNum) {
            this.hoveredRankFilter = null;
            this.syncDeckRankHighlight();
          }
        });
        pillBtn.addEventListener('click', () => {
          this.pinnedRankFilter = this.pinnedRankFilter === rankNum ? null : rankNum;
          this.hoveredRankFilter = null;
          this.syncDeckRankHighlight();
        });
      }
      this.deckRankPillEls.set(entry.rank, pillBtn);
      rankGrid.appendChild(pillBtn);
    }
    rankStrip.append(rankHead, rankGrid);

    const activeDeckModePrice =
      this.deckMode === 'incinerate'
        ? vm.incineratePrice
        : this.deckMode === 'duplicate'
          ? vm.duplicatePrice
          : this.deckMode === 'dye'
            ? vm.dyePrice
            : this.deckMode === 'tune_up' || this.deckMode === 'tune_down'
              ? vm.tunePrice
              : this.deckMode === 'apply_seal'
                ? vm.sealPrices[this.selectedSeal]
                : 0;
    const canAffordActiveDeckMode =
      !hasPending && activeDeckModePrice > 0 && player.inkDrops >= activeDeckModePrice;
    const isDuplicateMode = this.deckMode === 'duplicate';

    const renderDeckCardCell = (card: (typeof vm.sortedCards)[number]): HTMLDivElement => {
      const elMeta = ELEMENT_META[card.element];
      const check = getDeckCardActionEligibility(card, this.deckMode, vm, {
        dyeTargetElement: this.selectedDyeElement,
        sealTarget: this.selectedSeal,
      });
      const isJustAdded = this.recentlyAddedCardIds.has(card.id);
      const isCraftRec = Boolean(inActionMode && check.eligible && activeCraftRecSet.has(card.id));
      const buildMeta = buildGroups.cardMetaById[card.id];
      const showTopCoreBadge = Boolean(
        !inActionMode && this.activeFirstShopGuide === null && buildMeta?.isTopCore,
      );
      const showFillerTone = Boolean(
        !inActionMode && this.deckSortMode === 'build' && buildMeta?.tier === 'filler',
      );
      const cls = [
        'iw-deck-card',
        inActionMode ? (check.eligible ? 'is-selectable' : 'is-ineligible') : '',
        isJustAdded ? 'is-just-added' : '',
        isCraftRec ? 'is-craft-rec' : '',
        isDuplicateMode ? 'has-copy-tag' : '',
        showTopCoreBadge ? 'is-build-core' : '',
        showFillerTone ? 'is-build-filler' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const cell = createEl(doc, 'div', cls);
      cell.dataset.cardId = card.id;
      cell.dataset.element = card.element;
      cell.dataset.seal = card.seal;
      cell.dataset.rank = String(card.rank);
      if (buildMeta) {
        cell.dataset.buildTier = buildMeta.tier;
      }
      const baseTitle =
        card.seal !== 'none'
          ? `${elMeta.name} ${card.rank} · ${WAX_SEALS[card.seal].name}：${WAX_SEALS[card.seal].shortEffect}`
          : `${elMeta.name} ${card.rank}（无蜡封）`;
      const recReason = isCraftRec ? activeCraftReasons[card.id] : undefined;
      const recNote = isCraftRec ? `｜${recReason ?? '当前构筑推荐改造目标'}` : '';
      const buildNote =
        !check.reason && this.activeFirstShopGuide === null && buildMeta?.reason
          ? `｜${buildMeta.reason}`
          : '';
      cell.title = check.reason
        ? `${baseTitle}｜${check.reason}`
        : `${baseTitle}${recNote}${buildNote}`;

      if (isCraftRec) {
        cell.appendChild(createEl(doc, 'span', 'iw-deck-card-rec-tag', '荐'));
      } else if (showTopCoreBadge) {
        cell.appendChild(createEl(doc, 'span', 'iw-deck-card-core-tag', '契'));
      }
      if (isJustAdded) {
        cell.appendChild(createEl(doc, 'span', 'iw-deck-card-new-tag', '新'));
      }
      if (isDuplicateMode) {
        const copies = vm.cardCopyCounts[`${card.element}:${card.rank}`] ?? 1;
        const maxCopies = vm.maxCopiesPerRankElement;
        const isCapped = copies >= maxCopies;
        cell.appendChild(
          createEl(
            doc,
            'span',
            `iw-deck-card-copy-tag${isCapped ? ' is-capped' : ''}`,
            isCapped ? `${copies}/${maxCopies}满` : `${copies}/${maxCopies}`,
          ),
        );
      }

      const topRow = createEl(doc, 'div', 'iw-deck-card-top');
      const rankSpan = createEl(doc, 'span', undefined, String(card.rank));
      rankSpan.style.color = elMeta.primaryColor;
      topRow.append(rankSpan, createIconSpan(doc, renderElementSvg(card.element, 15)));
      cell.appendChild(topRow);

      if (card.seal !== 'none') {
        const sealRow = createEl(doc, 'div', 'iw-deck-card-seal');
        sealRow.append(
          createIconSpan(doc, renderSealSvg(card.seal, 10)),
          createEl(doc, 'span', undefined, WAX_SEALS[card.seal].name),
        );
        cell.appendChild(sealRow);
      } else {
        const plain = createEl(doc, 'div', undefined, '素纸');
        plain.style.height = '14px';
        plain.style.fontSize = '9px';
        plain.style.color = '#8D8272';
        cell.appendChild(plain);
      }

      if (inActionMode && check.eligible) {
        cell.tabIndex = 0;
        if (canAffordActiveDeckMode) {
          this.bindEconomyHover(cell, { inkDelta: -activeDeckModePrice }, true);
        }
        const hasActionPreview =
          this.baseBossReadiness !== null || this.baseDeckBuildHealth !== null;
        if (hasActionPreview) {
          const deckServiceAction: BossEveReadinessPreviewAction = {
            kind: 'deck_service',
            mode: this.deckMode as ActiveDeckCraftMode,
            cardId: card.id,
            price: activeDeckModePrice,
            ...(this.deckMode === 'dye' ? { targetElement: this.selectedDyeElement } : {}),
            ...(this.deckMode === 'apply_seal' ? { targetSeal: this.selectedSeal } : {}),
          };
          this.bindBossReadinessHover(cell, deckServiceAction, true);
        }
        cell.addEventListener('click', () => {
          this.setEconomyHoverPreview(null);
          this.setBossReadinessHoverAction(null);
          if (this.deckMode === 'incinerate') {
            this.callbacks.onIncinerateCard?.(card.id);
          } else if (this.deckMode === 'apply_seal') {
            this.callbacks.onApplySeal?.(card.id, this.selectedSeal);
          } else if (this.deckMode === 'dye') {
            this.callbacks.onDyeCard?.(card.id, this.selectedDyeElement);
          } else if (this.deckMode === 'tune_up') {
            this.callbacks.onTuneCardRank?.(card.id, 1);
          } else if (this.deckMode === 'tune_down') {
            this.callbacks.onTuneCardRank?.(card.id, -1);
          } else if (this.deckMode === 'duplicate') {
            this.callbacks.onDuplicateCard?.(card.id);
          }
        });
      }

      this.deckCardEls.push({
        id: card.id,
        el: cell,
        element: card.element,
        seal: card.seal,
        rank: card.rank,
      });
      return cell;
    };

    const partitionPinned = <T>(
      items: readonly T[],
      getId: (item: T) => string,
    ): readonly T[] => {
      if (!inActionMode || activeCraftRecSet.size === 0) return items;
      const pinned: T[] = [];
      const rest: T[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (activeCraftRecSet.has(getId(item))) {
          pinned.push(item);
        } else {
          rest.push(item);
        }
      }
      return pinned.length > 0 ? [...pinned, ...rest] : items;
    };
    const deckGridClass = `iw-deck-grid${isDuplicateMode ? ' is-dup-mode' : ''}`;

    let deckContentEl: HTMLDivElement;
    if (this.deckSortMode === 'build') {
      const groupsWrap = createEl(doc, 'div', 'iw-deck-groups');
      const prioritizeFiller = this.deckMode === 'incinerate';
      const tierOrder = prioritizeFiller
        ? (['filler', 'keep', 'core'] as const)
        : (['core', 'keep', 'filler'] as const);
      const baseGroups: (typeof buildGroups.groups)[number][] = [];
      for (const tier of tierOrder) {
        const grp = buildGroups.groups.find((g) => g.tier === tier);
        if (grp && grp.items.length > 0) {
          baseGroups.push(grp);
        }
      }
      let orderedGroups = baseGroups;
      if (inActionMode && activeCraftRecSet.size > 0) {
        const withRec: (typeof buildGroups.groups)[number][] = [];
        const withoutRec: (typeof buildGroups.groups)[number][] = [];
        for (const grp of baseGroups) {
          if (grp.items.some((item) => activeCraftRecSet.has(item.card.id))) {
            withRec.push(grp);
          } else {
            withoutRec.push(grp);
          }
        }
        if (withRec.length > 0) {
          orderedGroups = [...withRec, ...withoutRec];
        }
      }
      for (const grp of orderedGroups) {
        const section = createEl(doc, 'div', `iw-deck-group is-${grp.tier}`);
        section.dataset.tier = grp.tier;
        const head = createEl(doc, 'div', `iw-deck-group-head is-${grp.tier}`);
        head.append(
          createEl(doc, 'span', 'iw-deck-group-label', grp.label),
          createEl(
            doc,
            'span',
            'iw-deck-group-count',
            prioritizeFiller && grp.tier === 'filler'
              ? `${grp.badgeText} · 优先点选`
              : grp.badgeText,
          ),
        );
        const subGrid = createEl(doc, 'div', deckGridClass);
        const orderedItems = partitionPinned(grp.items, (item) => item.card.id);
        for (const item of orderedItems) {
          subGrid.appendChild(renderDeckCardCell(item.card));
        }
        section.append(head, subGrid);
        groupsWrap.appendChild(section);
      }
      deckContentEl = groupsWrap;
    } else {
      const grid = createEl(doc, 'div', deckGridClass);
      const baseDisplayCards =
        this.deckSortMode === 'element'
          ? vm.sortedCards
          : sortDeckCards(vm.sortedCards, this.deckSortMode);
      const displayedCards = partitionPinned(baseDisplayCards, (c) => c.id);
      for (const card of displayedCards) {
        grid.appendChild(renderDeckCardCell(card));
      }
      deckContentEl = grid;
    }

    if (this.recentlyAddedCardLabels.length > 0) {
      const addedBanner = createEl(
        doc,
        'div',
        'iw-deck-added-banner',
        `✦ 刚收入牌库：${this.recentlyAddedCardLabels.join('、')}`,
      );
      this.deckColBodyEl.append(services, statsStrip, rankStrip, addedBanner, deckContentEl);
    } else {
      this.deckColBodyEl.append(services, statsStrip, rankStrip, deckContentEl);
    }
    this.syncDeckRankHighlight();
    this.deckColBodyEl.scrollTop = prevScroll;
  }

  private renderOverviewCol(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.overviewBodyEl) return;
    const prevScroll = this.overviewBodyEl.scrollTop ?? 0;
    const doc = this.overviewBodyEl.ownerDocument;
    this.overviewBodyEl.replaceChildren();
    this.hoveredOptimizeWickOrder = false;
    this.hoveredManualSlotIndex = null;
    if (this.hoveredShelfDeckSpotlight !== null) {
      this.hoveredShelfDeckSpotlight = null;
      this.syncDeckRankHighlight();
    }
    if (this.hoveredBossReadinessAction?.kind === 'optimize_wick_order') {
      this.setBossReadinessHoverAction(null);
    }
    const hasPending = !canLeaveShop(state);
    const pendingReason =
      state.pendingManualPack !== null
        ? '请先完成或跳过当前秘籍卷轴选择'
        : '请先完成或跳过当前符牌包选择';

    const makeSubtitle = (left: string, right: string): HTMLDivElement => {
      const sub = createEl(doc, 'div', 'iw-overview-subtitle');
      sub.append(createEl(doc, 'span', undefined, left), createEl(doc, 'span', undefined, right));
      return sub;
    };

    // 1. 嵌入式可拖拽 5 槽 WickBarUI + 门派 2/3/5 共鸣 + 卖出按钮
    const wickBlock = createEl(doc, 'div', 'iw-overview-block');
    wickBlock.appendChild(
      makeSubtitle(`灯芯槽（${player.wicks.length}/${player.maxWickSlots} · 拖拽调序）`, '左 → 右触发'),
    );

    const wickMount = createEl(doc, 'div');
    wickMount.style.width = '100%';
    wickMount.style.overflow = 'visible';
    this.wickMountEl = wickMount;
    wickBlock.appendChild(wickMount);

    this.wickBar.mount(wickMount);
    this.wickBar.update({
      wicks: player.wicks,
      reorderEnabled: !hasPending,
      inline: true,
    });

    const wickSlotEls = this.collectWickSlotElements();
    player.wicks.forEach((w, idx) => {
      const slotEl = wickSlotEls[idx];
      if (!slotEl) return;
      slotEl.classList.toggle('is-just-bought', this.recentlyEquippedWickIds.has(w.id));
      if (hasPending) return;
      slotEl.tabIndex = 0;

      let activeSpotlight: ShopShelfDeckSpotlight | null = null;
      let pointerInside = false;
      const activateEquippedSpotlight = () => {
        const next = computeEquippedWickDeckSpotlight(w, player, WICKS_BY_ID);
        if (
          activeSpotlight !== null &&
          this.hoveredShelfDeckSpotlight === activeSpotlight &&
          next !== null
        ) {
          return;
        }
        activeSpotlight = next;
        this.hoveredShelfDeckSpotlight = next;
        this.syncDeckRankHighlight();
      };
      const clearEquippedSpotlight = () => {
        if (activeSpotlight !== null && this.hoveredShelfDeckSpotlight === activeSpotlight) {
          this.hoveredShelfDeckSpotlight = null;
          activeSpotlight = null;
          this.syncDeckRankHighlight();
        }
      };
      slotEl.addEventListener('mouseenter', () => {
        pointerInside = true;
        activateEquippedSpotlight();
      });
      slotEl.addEventListener('mouseleave', () => {
        pointerInside = false;
        const activeEl = doc.activeElement as Node | null | undefined;
        if (activeEl && typeof slotEl.contains === 'function' && slotEl.contains(activeEl)) {
          return;
        }
        clearEquippedSpotlight();
      });
      slotEl.addEventListener('focusin', activateEquippedSpotlight);
      slotEl.addEventListener('focusout', (event?: Event) => {
        const related = (event as FocusEvent | undefined)?.relatedTarget as Node | null | undefined;
        if (related && typeof slotEl.contains === 'function' && slotEl.contains(related)) {
          return;
        }
        if (pointerInside) {
          return;
        }
        clearEquippedSpotlight();
      });
      slotEl.addEventListener('dragstart', () => {
        pointerInside = false;
        clearEquippedSpotlight();
      });
    });

    const wickPreviewBanner = createEl(doc, 'div', 'iw-wick-preview-banner');
    wickPreviewBanner.style.display = 'none';
    this.wickPreviewBannerEl = wickPreviewBanner;
    wickBlock.appendChild(wickPreviewBanner);

    const suppressWickOrderForFirstShop =
      this.activeFirstShopGuide !== null && !this.activeFirstShopGuide.completed;
    const wickOrderOpt = !suppressWickOrderForFirstShop
      ? analyzeWickOrderOptimization(player.wicks, WICKS_BY_ID)
      : null;
    const wickOrderGain = wickOrderOpt
      ? estimateWickOrderGain(state, player, wickOrderOpt, WICKS_BY_ID, this.baseBossReadiness)
      : null;
    this.lastWickOrderOpt = wickOrderOpt;
    this.lastWickOrderGain = wickOrderGain;

    if (wickOrderOpt) {
      const orderBar = createEl(
        doc,
        'div',
        `iw-wick-order-bar${!hasPending ? ' is-previewable' : ''}`,
      );
      const orderLead = wickOrderGain?.summaryBadge
        ? `${wickOrderOpt.phaseLabel}可增伤（${wickOrderGain.summaryBadge}）`
        : `${wickOrderOpt.phaseLabel}可增伤`;
      const orderText = createEl(
        doc,
        'span',
        'iw-wick-order-text',
        `⚡ ${orderLead}：${wickOrderOpt.tipText}`,
      );
      orderBar.title = hasPending
        ? pendingReason
        : (wickOrderGain?.tooltipText ??
          '按同结算阶段「+倍放左、×倍放右」自动调整灯芯顺序（不消耗墨滴）');
      orderBar.appendChild(orderText);

      const hasActionPreview =
        this.baseBossReadiness !== null || this.baseDeckBuildHealth !== null;
      const optimizeAction: BossEveReadinessPreviewAction = { kind: 'optimize_wick_order' };
      const activateOptimizePreview = () => {
        if (hasPending) return;
        this.hoveredWickSlotIndex = null;
        this.hoveredSellWickSlotIndex = null;
        this.hoveredOptimizeWickOrder = true;
        this.syncWickHoverPreview();
        if (hasActionPreview) {
          this.setBossReadinessHoverAction(optimizeAction);
        }
      };
      const clearOptimizePreview = (event?: Event) => {
        const related = (event as MouseEvent | FocusEvent | undefined)?.relatedTarget as
          | Node
          | null
          | undefined;
        if (related && typeof orderBar.contains === 'function' && orderBar.contains(related)) {
          return;
        }
        if (this.hoveredOptimizeWickOrder) {
          this.hoveredOptimizeWickOrder = false;
          this.syncWickHoverPreview();
        }
        if (this.hoveredBossReadinessAction === optimizeAction) {
          this.setBossReadinessHoverAction(null);
        }
      };

      if (!hasPending) {
        orderBar.addEventListener('mouseenter', activateOptimizePreview);
        orderBar.addEventListener('mouseleave', clearOptimizePreview);
        orderBar.addEventListener('focusin', activateOptimizePreview);
        orderBar.addEventListener('focusout', clearOptimizePreview);
      }

      if (this.callbacks.onReorderWicks) {
        const optBtn = createEl(doc, 'button', 'iw-wick-opt-btn', '一键优化');
        optBtn.type = 'button';
        optBtn.disabled = hasPending;
        optBtn.title = hasPending
          ? pendingReason
          : (wickOrderGain?.tooltipText ??
            '按同结算阶段「+倍放左、×倍放右」自动调整灯芯顺序（不消耗墨滴）');
        if (!hasPending) {
          optBtn.addEventListener('mouseenter', activateOptimizePreview);
          optBtn.addEventListener('mouseleave', clearOptimizePreview);
          optBtn.addEventListener('focusin', activateOptimizePreview);
          optBtn.addEventListener('focusout', clearOptimizePreview);
        }
        const steps = wickOrderOpt.moves;
        const toastSuffix = wickOrderGain?.toastSuffix ?? '';
        optBtn.addEventListener('click', () => {
          this.hoveredOptimizeWickOrder = false;
          this.syncWickHoverPreview();
          if (this.hoveredShelfDeckSpotlight !== null) {
            this.hoveredShelfDeckSpotlight = null;
            this.syncDeckRankHighlight();
          }
          this.setBossReadinessHoverAction(null);
          for (let i = 0; i < steps.length; i++) {
            const step = steps[i]!;
            this.callbacks.onReorderWicks?.(step.fromIndex, step.toIndex);
          }
          this.setToast(`已按同阶段「先加后乘」优化灯芯顺位${toastSuffix}`);
        });
        orderBar.appendChild(optBtn);
      }
      wickBlock.appendChild(orderBar);
    }

    if (player.wicks.length > 0) {
      const sellRow = createEl(doc, 'div', 'iw-service-row');
      player.wicks.forEach((w, idx) => {
        const def = WICKS_BY_ID[w.id];
        const refundInfo = computeWickSellRefund(w, WICKS_BY_ID);
        const sellImpact = previewWickSellImpact(player, idx, WICKS_BY_ID);
        const btn = createEl(
          doc,
          'button',
          `iw-btn-ghost${!hasPending && sellImpact?.hasWarning ? ' is-sell-caution' : ''}`,
          `#${idx + 1} ${def?.name ?? w.id} · ${refundInfo.label}`,
        );
        btn.type = 'button';
        btn.disabled = hasPending;
        btn.title = hasPending
          ? pendingReason
          : (sellImpact?.summaryText ?? `出售返还 +${refundInfo.refund} 墨滴`);
        if (!hasPending) {
          const sellEconDelta: ShopEconomyDeltaInput = {
            inkDelta: refundInfo.refund,
            removeWickSlotIndex: idx,
          };
          const hasActionPreview =
            this.baseBossReadiness !== null || this.baseDeckBuildHealth !== null;
          const sellWickAction: BossEveReadinessPreviewAction = { kind: 'sell_wick', slotIndex: idx };
          const activateSellPreview = () => {
            this.hoveredWickSlotIndex = null;
            this.hoveredOptimizeWickOrder = false;
            this.hoveredSellWickSlotIndex = idx;
            this.syncWickHoverPreview();
            this.setEconomyHoverPreview(sellEconDelta);
            if (hasActionPreview) {
              this.setBossReadinessHoverAction(sellWickAction);
            }
          };
          const clearSellPreview = () => {
            if (this.hoveredSellWickSlotIndex === idx) {
              this.hoveredSellWickSlotIndex = null;
              this.syncWickHoverPreview();
            }
            if (this.hoveredEconomyDelta === sellEconDelta) {
              this.setEconomyHoverPreview(null);
            }
            if (this.hoveredBossReadinessAction === sellWickAction) {
              this.setBossReadinessHoverAction(null);
            }
          };
          btn.addEventListener('mouseenter', activateSellPreview);
          btn.addEventListener('mouseleave', clearSellPreview);
          btn.addEventListener('focusin', activateSellPreview);
          btn.addEventListener('focusout', clearSellPreview);
        }
        btn.addEventListener('click', () => {
          this.hoveredSellWickSlotIndex = null;
          this.syncWickHoverPreview();
          if (this.hoveredShelfDeckSpotlight !== null) {
            this.hoveredShelfDeckSpotlight = null;
            this.syncDeckRankHighlight();
          }
          this.setEconomyHoverPreview(null);
          this.setBossReadinessHoverAction(null);
          this.callbacks.onSellWick?.(idx);
        });
        sellRow.appendChild(btn);
      });
      wickBlock.appendChild(sellRow);
    }

    // 2. 武器槽展示（6 槽 / 雷公徒 4 槽）
    const weaponBlock = createEl(doc, 'div', 'iw-overview-block');
    weaponBlock.appendChild(
      makeSubtitle(`兵刃槽位（${player.weapons.length}/${player.maxWeaponSlots}）`, '同名同阶合成 T1→T4'),
    );
    const weaponGrid = createEl(doc, 'div', 'iw-weapon-slots');
    this.weaponGridEl = weaponGrid;
    this.weaponSlotEls = [];
    for (let i = 0; i < player.maxWeaponSlots; i++) {
      const wp = player.weapons[i];
      const cellClass = [
        'iw-weapon-slot',
        wp ? 'is-filled' : '',
        wp && this.recentlyUpdatedWeaponIndices.has(i) ? 'is-just-bought' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const cell = createEl(doc, 'div', cellClass);
      this.weaponSlotEls.push({
        el: cell,
        id: wp ? wp.id : null,
        tier: wp ? wp.tier : null,
        index: i,
      });
      if (wp) {
        const leftInfo = createEl(doc, 'span', undefined, WEAPON_NAME_MAP[wp.id] ?? wp.id);
        const rightGroup = createEl(doc, 'span');
        rightGroup.style.display = 'inline-flex';
        rightGroup.style.alignItems = 'center';
        rightGroup.style.gap = '4px';
        rightGroup.appendChild(createEl(doc, 'span', 'iw-tier-pill', `T${wp.tier}`));

        if (this.callbacks.onSellWeapon) {
          const canSellWeapon = player.weapons.length > 1;
          const refundInfo = computeWeaponSellRefund(wp);
          const sellImpact = previewWeaponSellImpact(state, player, i);
          const sellBtn = createEl(
            doc,
            'button',
            `iw-btn-ghost${!hasPending && canSellWeapon && sellImpact?.hasWarning ? ' is-sell-caution' : ''}`,
            refundInfo.label,
          );
          sellBtn.type = 'button';
          sellBtn.style.padding = '1px 4px';
          sellBtn.style.fontSize = '9px';
          sellBtn.disabled = !canSellWeapon || hasPending;
          sellBtn.title = hasPending
            ? pendingReason
            : canSellWeapon
              ? (sellImpact?.summaryText ?? `出售此兵刃，返还 +${refundInfo.refund} 墨滴`)
              : '至少需保留 1 把防身兵刃';
          if (canSellWeapon && !hasPending) {
            const sellWpEconDelta: ShopEconomyDeltaInput = { inkDelta: refundInfo.refund };
            const sellWpAction: BossEveReadinessPreviewAction = { kind: 'sell_weapon', slotIndex: i };
            const activateWpSell = () => {
              this.hoveredWeaponSlotIndex = null;
              this.hoveredSellWeaponSlotIndex = i;
              this.syncWeaponHoverPreview();
              this.setEconomyHoverPreview(sellWpEconDelta);
              if (this.baseBossReadiness !== null) {
                this.setBossReadinessHoverAction(sellWpAction);
              }
            };
            const clearWpSell = () => {
              if (this.hoveredSellWeaponSlotIndex === i) {
                this.hoveredSellWeaponSlotIndex = null;
                this.syncWeaponHoverPreview();
              }
              if (this.hoveredEconomyDelta === sellWpEconDelta) {
                this.setEconomyHoverPreview(null);
              }
              if (this.hoveredBossReadinessAction === sellWpAction) {
                this.setBossReadinessHoverAction(null);
              }
            };
            sellBtn.addEventListener('mouseenter', activateWpSell);
            sellBtn.addEventListener('mouseleave', clearWpSell);
            sellBtn.addEventListener('focusin', activateWpSell);
            sellBtn.addEventListener('focusout', clearWpSell);
          }
          sellBtn.addEventListener('click', () => {
            this.hoveredSellWeaponSlotIndex = null;
            this.syncWeaponHoverPreview();
            this.setEconomyHoverPreview(null);
            this.setBossReadinessHoverAction(null);
            this.callbacks.onSellWeapon?.(i);
          });
          rightGroup.appendChild(sellBtn);
        }

        cell.append(leftInfo, rightGroup);
      } else {
        const empty = createEl(doc, 'span', undefined, `空槽 #${i + 1}`);
        empty.style.color = '#6F665B';
        cell.appendChild(empty);
      }
      weaponGrid.appendChild(cell);
    }
    weaponBlock.appendChild(weaponGrid);

    const weaponPreviewBanner = createEl(doc, 'div', 'iw-weapon-preview-banner');
    weaponPreviewBanner.style.display = 'none';
    this.weaponPreviewBannerEl = weaponPreviewBanner;
    weaponBlock.appendChild(weaponPreviewBanner);

    // 3. 10 牌型诀谱等级
    const manualBlock = createEl(doc, 'div', 'iw-overview-block');
    const buildProfile = deriveBuildTargetProfile(player.wicks);
    const coreManualTypes = buildProfile ? new Set(buildProfile.targetHandTypes) : null;
    const miscTempBonus = countEquippedSects(player.wicks, WICKS_BY_ID).misc >= 5 ? 1 : 0;
    const allHandBaseMultBonus =
      state.allHandBaseMultBonus !== undefined &&
      Number.isFinite(state.allHandBaseMultBonus) &&
      state.allHandBaseMultBonus > 0
        ? Math.floor(state.allHandBaseMultBonus)
        : 0;
    const manualSubtitleRight = buildProfile
      ? `当前构筑 · ${buildProfile.summaryBadge}${miscTempBonus > 0 ? ' · 全+1级' : ''}`
      : miscTempBonus > 0
        ? '墨海通玄 · 全牌型临时 +1 级'
        : '牌型升级常驻';
    manualBlock.appendChild(makeSubtitle('十牌型诀谱等级', manualSubtitleRight));
    const manualPreviewBanner = createEl(doc, 'div', 'iw-manual-preview-banner');
    manualPreviewBanner.style.display = 'none';
    this.manualPreviewBannerEl = manualPreviewBanner;
    manualBlock.appendChild(manualPreviewBanner);

    this.manualCellEls.clear();
    const manualGrid = createEl(doc, 'div', 'iw-manual-grid');
    for (const h of HAND_TYPES_ASCENDING) {
      const resolved = resolveEffectiveManualLevel(h, player.manualLevels);
      const lv = resolved.effectiveLevel;
      const effLv = lv + miscTempBonus;
      const isOwnMaxed = resolved.ownLevel >= MAX_MANUAL_LEVEL;
      const meta = HAND_BASE_STATS[h];
      const chips = meta.baseChips + (effLv - 1) * meta.chipsPerLevel;
      const mult = meta.baseMult + allHandBaseMultBonus + (effLv - 1) * meta.multPerLevel;
      const powerMult = resolveHandPowerMult(h, 1, meta.handPowerMult);
      const baseScore = Math.round(chips * Math.max(1, mult * powerMult));
      const isCore = Boolean(coreManualTypes?.has(h));
      const cellClass = [
        'iw-manual-cell',
        lv > 1 || miscTempBonus > 0 ? 'is-upgraded' : '',
        isOwnMaxed ? 'is-manual-maxed' : '',
        isCore ? 'is-build-core' : '',
        this.recentlyUpgradedManuals.has(h) ? 'is-just-upgraded' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const cell = createEl(doc, 'div', cellClass);
      cell.dataset.handType = h;
      const inheritSuffix = resolved.inheritedFrom !== null ? '(承)' : '';
      const maxSuffix = isOwnMaxed ? ' 满' : '';
      const lvTag =
        miscTempBonus > 0
          ? `Lv.${lv}+${miscTempBonus}${inheritSuffix}${maxSuffix}`
          : `Lv.${lv}${inheritSuffix}${maxSuffix}`;
      const inheritHint =
        resolved.inheritedFrom !== null
          ? `（自身 Lv.${resolved.ownLevel}，继承「${HAND_BASE_STATS[resolved.inheritedFrom].name}」Lv.${resolved.effectiveLevel}）`
          : '';
      const maxHint = isOwnMaxed ? `（已达研习上限 Lv.${MAX_MANUAL_LEVEL}）` : '';
      const powerHint =
        h === 'high_card'
          ? ` × ${powerMult}单张威能（基分 ${baseScore}，保底1×，5张解封×1.0）`
          : ` × ${powerMult}威能（基分 ${baseScore}）`;
      const anomalyHint = allHandBaseMultBonus > 0 ? `（含异象+${allHandBaseMultBonus}倍）` : '';
      cell.title = `${meta.name} ${lvTag}${inheritHint}${maxHint}${miscTempBonus > 0 ? '（墨海通玄）' : ''} · 基础 ${chips}筹 × ${mult}倍${anomalyHint}${powerHint} ｜ ${meta.description}`;
      const nameGroup = createEl(doc, 'span', 'iw-manual-name-group');
      nameGroup.appendChild(createEl(doc, 'span', undefined, meta.name));
      if (isCore) {
        const coreTag = createEl(doc, 'span', 'iw-manual-core-tag', '✦ 主力');
        coreTag.title = `契合当前构筑：${buildProfile!.summaryBadge}`;
        nameGroup.appendChild(coreTag);
      }
      const lvEl = createEl(doc, 'span', 'iw-manual-lv', lvTag);
      cell.append(nameGroup, lvEl);
      this.manualCellEls.set(h, {
        cell,
        lvEl,
        baseLvText: lvTag,
        baseTitle: cell.title,
      });
      manualGrid.appendChild(cell);
    }
    manualBlock.appendChild(manualGrid);

    // 4. 13 项属性速览表
    const statsBlock = createEl(doc, 'div', 'iw-overview-block');
    statsBlock.appendChild(makeSubtitle('行者属性（13 项）', '悬停器物预览 · 护甲双曲线减伤'));
    const previewBanner = createEl(doc, 'div', 'iw-stat-preview-banner');
    previewBanner.style.display = 'none';
    this.statPreviewBannerEl = previewBanner;
    statsBlock.appendChild(previewBanner);

    this.statLineEls.clear();
    const statsGrid = createEl(doc, 'div', 'iw-stats-grid');
    for (const entry of formatPlayerStatsView(player.stats, player.wicks)) {
      const line = createEl(
        doc,
        'div',
        `iw-stat-line${this.recentlyChangedStats.has(entry.key) ? ' is-stat-changed' : ''}`,
      );
      line.dataset.statKey = entry.key;
      const toneClass =
        entry.tone === 'positive'
          ? 'is-pos'
          : entry.tone === 'negative'
            ? 'is-neg'
            : entry.tone === 'capped'
              ? 'is-cap'
              : '';
      const valueEl = createEl(doc, 'span', toneClass || undefined, entry.valueText);
      line.append(createEl(doc, 'span', undefined, entry.label), valueEl);
      statsGrid.appendChild(line);
      this.statLineEls.set(entry.key, {
        line,
        valueEl,
        baseText: entry.valueText,
        baseToneClass: toneClass,
      });
    }
    statsBlock.appendChild(statsGrid);

    const blocks: HTMLDivElement[] = [wickBlock, weaponBlock, manualBlock, statsBlock];

    // 5. 已持夜市器物速览（仅在至少持有 1 件时显示）
    if (player.ownedItemIds && player.ownedItemIds.length > 0) {
      const ownedBlock = createEl(doc, 'div', 'iw-overview-block');
      ownedBlock.appendChild(
        makeSubtitle(`已持夜市器物（${player.ownedItemIds.length} 件）`, '按品阶排序'),
      );
      const ownedWrap = createEl(doc, 'div', 'iw-owned-items-wrap');
      for (const entry of buildOwnedItemsSummary(player.ownedItemIds)) {
        const pillText = entry.count > 1 ? `${entry.name} ×${entry.count}` : entry.name;
        const pillClass = [
          'iw-owned-item-pill',
          entry.rarity === 'legendary' ? 'is-legendary' : '',
          this.recentlyBoughtItemIds.has(entry.itemId) ? 'is-just-bought' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const pill = createEl(doc, 'span', pillClass, pillText);
        pill.dataset.itemId = entry.itemId;
        pill.style.setProperty('--item-accent', entry.accentColor);
        const tipLines: string[] = [
          `${entry.name}（${entry.rarityLabel}${entry.maxOwned === 1 ? ' · 唯一' : ''}${entry.count > 1 ? ` · ×${entry.count}` : ''}）`,
        ];
        if (entry.synergyTag) {
          tipLines.push(`流派：${entry.synergyTag}`);
        }
        if (entry.shortEffect) {
          tipLines.push(entry.shortEffect);
        }
        if (entry.pros.length > 0) {
          tipLines.push(`增益：${entry.pros.join('、')}`);
        }
        if (entry.cons.length > 0) {
          tipLines.push(`代价：${entry.cons.join('、')}`);
        }
        pill.title = tipLines.join('\n');
        ownedWrap.appendChild(pill);
      }
      ownedBlock.appendChild(ownedWrap);
      blocks.push(ownedBlock);
    }

    this.overviewBodyEl.append(...blocks);
    this.overviewBodyEl.scrollTop = prevScroll;
  }

  private renderPackModal(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.packModalHostEl) return;
    this.packModalHostEl.replaceChildren();
    this.packBossContextEl = null;
    this.packBossContextBaseText = '';
    this.packBossContextBaseTier = '';
    this.packHealthContextEl = null;
    this.packHealthContextBaseText = '';
    this.packHealthContextBaseTier = '';

    const doc = this.packModalHostEl.ownerDocument;
    const bossBase = this.baseBossReadiness;
    const attachBossContextBar = (hostHead: HTMLElement): void => {
      if (!bossBase) return;
      const baseText = `✦ 下夜：第 ${bossBase.bossNight} 夜 · ${bossBase.bossName}（当前 ${bossBase.tierLabel} · ${bossBase.offensePillText}）· 悬停选项看详细增减`;
      const ctxEl = createEl(doc, 'div', `iw-pack-boss-context is-${bossBase.tier}`, baseText);
      ctxEl.title = bossBase.tooltipText;
      hostHead.appendChild(ctxEl);
      this.packBossContextEl = ctxEl;
      this.packBossContextBaseText = baseText;
      this.packBossContextBaseTier = bossBase.tier;
    };
    const healthBase = this.baseDeckBuildHealth;
    const attachHealthContextBar = (hostHead: HTMLElement): void => {
      if (!healthBase || bossBase !== null) return;
      const baseText = `${healthBase.pillText} · ${healthBase.ratioText}`;
      const ctxEl = createEl(
        doc,
        'div',
        `iw-pack-health-context is-${healthBase.healthTier}`,
        baseText,
      );
      if (ctxEl.dataset) {
        ctxEl.dataset.tier = healthBase.healthTier;
      }
      ctxEl.title = healthBase.tooltipText;
      hostHead.appendChild(ctxEl);
      this.packHealthContextEl = ctxEl;
      this.packHealthContextBaseText = baseText;
      this.packHealthContextBaseTier = healthBase.healthTier;
    };

    const pendingCard = state.pendingCardPack;
    if (pendingCard) {
      const packVm = buildCardPackChoicesViewModel(pendingCard, player, WICKS_BY_ID);
      const anyTopTag = packVm.choices.some(
        (c) => c.fitBadge !== null || c.cautionBadge !== null || c.disabledReason !== null,
      );

      const modal = createEl(doc, 'div', 'iw-pack-modal');
      const box = createEl(doc, 'div', 'iw-panel iw-pack-box');

      const head = createEl(doc, 'div');
      head.style.textAlign = 'center';
      const packTitle = pendingCard.packName ? `开启「${pendingCard.packName}」` : '开启符牌包';
      const headTitle = createEl(
        doc,
        'div',
        undefined,
        `${packTitle}（任选 ${pendingCard.remainingPicks} 张加入牌组）`,
      );
      headTitle.style.fontSize = '17px';
      headTitle.style.fontWeight = '900';
      headTitle.style.color = '#F2B35B';
      head.appendChild(headTitle);

      if (pendingCard.packTag) {
        const tagRow = createEl(doc, 'div', 'iw-pack-tag-row');
        tagRow.appendChild(createEl(doc, 'span', 'iw-shelf-tag is-matched', pendingCard.packTag));
        head.appendChild(tagRow);
      }

      const headSub = createEl(doc, 'div', undefined, '点击下方符牌入库，或跳过以维持精简牌组');
      headSub.style.fontSize = '12px';
      headSub.style.color = '#B8AC97';
      headSub.style.marginTop = '3px';
      head.appendChild(headSub);

      const deckBar = createEl(doc, 'div', 'iw-pack-deck-bar');
      if (packVm.buildBadge) {
        deckBar.appendChild(createEl(doc, 'span', 'iw-pack-build-pill', packVm.buildBadge));
      }
      deckBar.appendChild(createEl(doc, 'span', undefined, packVm.deckSummaryText));
      head.appendChild(deckBar);
      attachBossContextBar(head);
      attachHealthContextBar(head);

      const choicesEl = createEl(
        doc,
        'div',
        `iw-pack-choices${packVm.choices.length >= 4 ? ' is-wide' : ''}`,
      );
      const cardHealthImpacts =
        healthBase !== null && bossBase === null
          ? computePackChoicesBuildHealthImpacts(
              state,
              player,
              { kind: 'card', pack: pendingCard },
              WICKS_BY_ID,
              SHOP_ITEMS_BY_ID,
              healthBase,
            )
          : null;

      for (const choice of packVm.choices) {
        const { card, choiceIndex: idx } = choice;
        const elMeta = ELEMENT_META[card.element];
        const cardClass = [
          'iw-card',
          choice.isBuildFit || choice.fitTone === 'fit' ? 'is-pack-fit' : '',
          choice.canPick && choice.fitTone === 'caution' ? 'is-pack-caution' : '',
          !choice.canPick ? 'is-pack-disabled' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const cardBtn = createEl(doc, 'div', cardClass);
        cardBtn.style.setProperty('--card-accent', elMeta.primaryColor);
        cardBtn.style.width = '96px';
        cardBtn.style.height = '136px';
        cardBtn.title = choice.disabledReason ?? choice.fitReason;

        const ribbon = createEl(doc, 'div', 'iw-card-ribbon');

        const topRow = createEl(doc, 'div', 'iw-card-top');
        topRow.appendChild(createEl(doc, 'span', 'iw-card-rank', String(card.rank)));
        if (card.seal !== 'none') {
          const sealMeta = WAX_SEALS[card.seal];
          const sealSpan = createEl(doc, 'span', `iw-card-seal is-seal-${card.seal}`);
          sealSpan.title = `${sealMeta.name}：${sealMeta.shortEffect}`;
          sealSpan.append(
            createIconSpan(doc, renderSealSvg(card.seal, 11)),
            createEl(doc, 'span', undefined, sealMeta.name.slice(0, 1)),
          );
          topRow.appendChild(sealSpan);
        }

        const center = createEl(doc, 'div', 'iw-card-center');
        center.append(
          createIconSpan(doc, renderElementSvg(card.element, 34)),
          createEl(doc, 'span', 'iw-card-el-name', `${elMeta.name}`),
        );

        const bottom = createEl(doc, 'div', 'iw-card-bottom');
        const pickTag = createEl(
          doc,
          'span',
          `iw-card-role-tag ${choice.canPick ? 'is-scoring' : 'is-discard'}${choice.canPick && card.element === 'thunder' ? ' is-thunder-tone' : ''}`,
          choice.canPick ? '选入牌组' : '已达上限',
        );
        pickTag.style.width = '100%';
        pickTag.style.textAlign = 'center';
        bottom.appendChild(pickTag);

        cardBtn.append(ribbon, topRow, center, bottom);
        const hasActionPreview = bossBase !== null || this.baseDeckBuildHealth !== null;
        const cardHoverAction: BossEveReadinessPreviewAction | null =
          choice.canPick && hasActionPreview ? { kind: 'pick_card', card } : null;
        const cardBossDelta =
          cardHoverAction && bossBase !== null
            ? previewBossEveReadinessAction(
                state,
                player,
                cardHoverAction,
                WICKS_BY_ID,
                SHOP_ITEMS_BY_ID,
                bossBase,
              )
            : null;
        const cardBossBadge = formatBossEvePackImpactBadge(cardBossDelta, { compact: true });
        if (choice.canPick) {
          cardBtn.tabIndex = 0;
          if (cardHoverAction) {
            this.bindBossReadinessHover(cardBtn, cardHoverAction, true);
          }
          cardBtn.addEventListener('click', () => {
            this.setBossReadinessHoverAction(null);
            this.callbacks.onPickPackCard?.(idx);
          });
        }

        const colWrap = createEl(doc, 'div', 'iw-pack-card-col');
        if (anyTopTag) {
          const topSlot = createEl(doc, 'div', 'iw-pack-fit-slot');
          if (choice.fitBadge) {
            const fitBadgeEl = createEl(doc, 'span', 'iw-pack-fit-badge', choice.fitBadge);
            fitBadgeEl.title = choice.fitReason;
            topSlot.appendChild(fitBadgeEl);
          } else if (choice.cautionBadge) {
            const cautionBadgeEl = createEl(doc, 'span', 'iw-pack-caution-badge', choice.cautionBadge);
            cautionBadgeEl.title = choice.fitReason;
            topSlot.appendChild(cautionBadgeEl);
          } else if (choice.disabledReason) {
            topSlot.appendChild(createEl(doc, 'span', 'iw-pack-cap-badge', choice.disabledReason));
          }
          colWrap.appendChild(topSlot);
        }
        colWrap.appendChild(cardBtn);
        colWrap.appendChild(
          createEl(
            doc,
            'div',
            `iw-pack-deck-count${choice.sameCopyCount >= choice.maxSameCopies - 1 ? ' is-near-cap' : ''}`,
            choice.deckCountText,
          ),
        );
        if (choice.canPick && choice.fitReason) {
          const reasonClass = [
            'iw-pack-fit-reason',
            choice.fitTone === 'fit'
              ? 'is-fit'
              : choice.fitTone === 'caution'
                ? 'is-caution'
                : '',
          ]
            .filter(Boolean)
            .join(' ');
          const reasonEl = createEl(doc, 'div', reasonClass, choice.fitReason);
          reasonEl.title = choice.fitReason;
          colWrap.appendChild(reasonEl);
        }
        if (card.seal !== 'none') {
          const sealMeta = WAX_SEALS[card.seal];
          const sealDesc = createEl(
            doc,
            'div',
            `iw-pack-seal-desc is-seal-${card.seal}`,
            `${sealMeta.name} · ${sealMeta.shortEffect}`,
          );
          sealDesc.title = `${sealMeta.name}：${sealMeta.shortEffect}`;
          colWrap.appendChild(sealDesc);
        }
        if (cardBossBadge) {
          const bossPill = createEl(
            doc,
            'div',
            `iw-pack-boss-impact is-${cardBossBadge.tone}`,
            cardBossBadge.text,
          );
          bossPill.dataset.bossImpactTone = cardBossBadge.tone;
          bossPill.title = cardBossBadge.title;
          colWrap.appendChild(bossPill);
        } else if (choice.canPick) {
          const cardHealthImpact = cardHealthImpacts?.[choice.choiceIndex] ?? null;
          if (cardHealthImpact) {
            const healthPill = createEl(
              doc,
              'div',
              `iw-pack-health-impact is-${cardHealthImpact.tone}`,
              cardHealthImpact.impactText,
            );
            if (healthPill.dataset) {
              healthPill.dataset.healthImpactTone = cardHealthImpact.tone;
              if (cardHealthImpact.isBestInPack) {
                healthPill.dataset.bestInPack = 'true';
              }
            }
            healthPill.title = cardHealthImpact.title;
            colWrap.appendChild(healthPill);
          }
        }
        choicesEl.appendChild(colWrap);
      }

      const skipBtn = createEl(doc, 'button', 'iw-btn-ghost', '跳过不选（不污染牌组）');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => {
        this.setBossReadinessHoverAction(null);
        this.callbacks.onSkipPack?.();
      });

      box.append(head, choicesEl, skipBtn);
      modal.appendChild(box);
      this.packModalHostEl.appendChild(modal);
      return;
    }

    const pendingManual = state.pendingManualPack;
    if (!pendingManual) return;

    const remainingPicks = Math.max(1, Math.floor(pendingManual.remainingPicks ?? 1));
    const levelsPerPick = Math.max(1, Math.floor(pendingManual.levelsPerPick ?? 1));
    const isWide = pendingManual.choices.length >= 4;

    const modal = createEl(doc, 'div', 'iw-pack-modal');
    const box = createEl(
      doc,
      'div',
      `iw-panel iw-pack-box iw-manual-pack-box${isWide ? ' is-wide' : ''}`,
    );

    const head = createEl(doc, 'div');
    head.style.textAlign = 'center';
    const packTitle = pendingManual.packName ? `研习「${pendingManual.packName}」` : '开启秘籍卷轴';
    const titleText = `${packTitle}（任选 ${remainingPicks} 本${levelsPerPick > 1 ? ` · 每本 +${levelsPerPick} 级` : ''}）`;
    const headTitle = createEl(doc, 'div', undefined, titleText);
    headTitle.style.fontSize = '17px';
    headTitle.style.fontWeight = '900';
    headTitle.style.color = '#F2B35B';
    head.appendChild(headTitle);

    if (pendingManual.packTag) {
      const tagRow = createEl(doc, 'div', 'iw-pack-tag-row');
      tagRow.appendChild(createEl(doc, 'span', 'iw-shelf-tag is-matched', pendingManual.packTag));
      head.appendChild(tagRow);
    }

    const headSub = createEl(
      doc,
      'div',
      undefined,
      levelsPerPick > 1
        ? `点击下方诀谱永久直升 ${levelsPerPick} 级（剩余 ${remainingPicks} 次选择），或跳过不学`
        : `点击下方诀谱永久升 1 级（剩余 ${remainingPicks} 次选择），或跳过不学`,
    );
    headSub.style.fontSize = '12px';
    headSub.style.color = '#B8AC97';
    headSub.style.marginTop = '3px';
    head.appendChild(headSub);

    const manualDeckBarVm = buildManualPackDeckSummary(player, WICKS_BY_ID);
    const manualDeckBar = createEl(doc, 'div', 'iw-pack-deck-bar');
    if (manualDeckBarVm.buildBadge) {
      manualDeckBar.appendChild(
        createEl(doc, 'span', 'iw-pack-build-pill', manualDeckBarVm.buildBadge),
      );
    }
    manualDeckBar.appendChild(createEl(doc, 'span', undefined, manualDeckBarVm.deckSummaryText));
    head.appendChild(manualDeckBar);
    attachBossContextBar(head);
    attachHealthContextBar(head);

    const choicesEl = createEl(
      doc,
      'div',
      `iw-manual-pack-choices${isWide ? ' is-wide' : ''}`,
    );
    const choiceVms = buildManualPackChoicesViewModel(
      pendingManual,
      player.manualLevels,
      player.wicks,
      WICKS_BY_ID,
      player.deck,
      state.allHandBaseMultBonus ?? 0,
    );
    const manualHealthImpacts =
      healthBase !== null && bossBase === null
        ? computePackChoicesBuildHealthImpacts(
            state,
            player,
            { kind: 'manual', pack: pendingManual },
            WICKS_BY_ID,
            SHOP_ITEMS_BY_ID,
            healthBase,
          )
        : null;

    for (const choice of choiceVms) {
      const cardBtn = createEl(
        doc,
        'button',
        `iw-manual-scroll-card${choice.isBuildCore ? ' is-build-core' : ''}`,
      );
      cardBtn.type = 'button';

      const cardHead = createEl(doc, 'div', 'iw-manual-scroll-head');
      const handGroup = createEl(doc, 'span', 'iw-manual-scroll-hand-group');
      handGroup.appendChild(createEl(doc, 'span', 'iw-manual-scroll-hand', choice.handName));
      if (choice.isBuildCore) {
        const coreTag = createEl(doc, 'span', 'iw-manual-core-tag is-on-paper', '✦ 主力');
        if (choice.buildBadge) {
          coreTag.title = `契合当前构筑：${choice.buildBadge}`;
        }
        handGroup.appendChild(coreTag);
      }
      const actualGain = Math.max(0, choice.actualLevelsGained ?? choice.nextLevel - choice.currentLevel);
      const reachedCap = choice.nextLevel >= MAX_MANUAL_LEVEL;
      const capSuffix = reachedCap ? ' (满)' : '';
      const levelJumpLabel =
        choice.tempLevelBonus > 0
          ? `Lv.${choice.currentLevel}(+${choice.tempLevelBonus}) → Lv.${choice.nextLevel}(+${choice.tempLevelBonus})${capSuffix}`
          : `Lv.${choice.currentLevel} → Lv.${choice.nextLevel}${capSuffix}`;
      const lvJumpEl = createEl(
        doc,
        'span',
        `iw-manual-scroll-lv${actualGain > 1 ? ' is-double-level' : ''}`,
        levelJumpLabel,
      );
      if (choice.inheritedFrom) {
        const parentName = HAND_BASE_STATS[choice.inheritedFrom].name;
        const effCur = choice.effectiveCurrentLevel ?? choice.currentLevel;
        const effNext = choice.effectiveNextLevel ?? choice.nextLevel;
        lvJumpEl.title = `自身 Lv.${choice.currentLevel} → Lv.${choice.nextLevel}，当前继承「${parentName}」Lv.${effCur}（生效 Lv.${effCur} → Lv.${effNext}）`;
      }
      cardHead.append(handGroup, lvJumpEl);

      const titleEl = createEl(doc, 'div', 'iw-manual-scroll-title', choice.manualName);

      const mathBox = createEl(doc, 'div', 'iw-manual-scroll-math');
      mathBox.append(
        createEl(doc, 'div', 'iw-manual-scroll-row', `当前：${choice.currentChips} 筹 × ${choice.currentMult} 倍`),
        createEl(doc, 'div', 'iw-manual-scroll-next', `升级：${choice.nextChips} 筹 × ${choice.nextMult} 倍`),
        createEl(doc, 'div', 'iw-manual-scroll-score-jump', choice.baseScoreJumpText),
      );

      const growthPill = createEl(doc, 'div', 'iw-manual-scroll-growth', choice.growthText);
      const descEl = createEl(doc, 'div', 'iw-manual-scroll-desc', choice.description);
      const ctaEl = createEl(
        doc,
        'div',
        'iw-manual-scroll-cta',
        actualGain <= 0
          ? `已满 Lv.${MAX_MANUAL_LEVEL}`
          : actualGain > 1
            ? `研习此诀（+${actualGain} 级${reachedCap ? '·满' : ''}）`
            : reachedCap && levelsPerPick > 1
              ? '研习此诀（+1 级·满）'
              : '研习此诀',
      );

      cardBtn.append(cardHead, titleEl, mathBox, growthPill);
      if (choice.deckFitHint) {
        cardBtn.appendChild(
          createEl(
            doc,
            'div',
            `iw-manual-scroll-fit is-${choice.deckFitTone ?? 'neutral'}`,
            choice.deckFitHint,
          ),
        );
      }
      const hasActionPreview = bossBase !== null || this.baseDeckBuildHealth !== null;
      const manualHoverAction: BossEveReadinessPreviewAction | null = hasActionPreview
        ? {
            kind: 'pick_manual',
            handType: choice.handType,
            levelsPerPick,
          }
        : null;
      const manualBossDelta =
        manualHoverAction && bossBase !== null
          ? previewBossEveReadinessAction(
              state,
              player,
              manualHoverAction,
              WICKS_BY_ID,
              SHOP_ITEMS_BY_ID,
              bossBase,
            )
          : null;
      const manualBossBadge = formatBossEvePackImpactBadge(manualBossDelta, { compact: false });
      if (manualBossBadge) {
        const bossPill = createEl(
          doc,
          'div',
          `iw-manual-boss-impact is-${manualBossBadge.tone}`,
          manualBossBadge.text,
        );
        bossPill.dataset.bossImpactTone = manualBossBadge.tone;
        bossPill.title = manualBossBadge.title;
        cardBtn.appendChild(bossPill);
      } else {
        const manualHealthImpact = manualHealthImpacts?.[choice.choiceIndex] ?? null;
        if (manualHealthImpact) {
          const healthPill = createEl(
            doc,
            'div',
            `iw-pack-health-impact is-${manualHealthImpact.tone}`,
            manualHealthImpact.impactText,
          );
          if (healthPill.dataset) {
            healthPill.dataset.healthImpactTone = manualHealthImpact.tone;
            if (manualHealthImpact.isBestInPack) {
              healthPill.dataset.bestInPack = 'true';
            }
          }
          healthPill.title = manualHealthImpact.title;
          cardBtn.appendChild(healthPill);
        }
      }
      if (manualHoverAction) {
        this.bindBossReadinessHover(cardBtn, manualHoverAction, true);
      }
      cardBtn.append(descEl, ctaEl);
      cardBtn.addEventListener('click', () => {
        this.setBossReadinessHoverAction(null);
        this.callbacks.onPickManual?.(choice.choiceIndex);
      });
      choicesEl.appendChild(cardBtn);
    }

    const skipLabel = remainingPicks > 1 ? '跳过剩余选择' : '跳过不学';
    const skipBtn = createEl(doc, 'button', 'iw-btn-ghost', skipLabel);
    skipBtn.type = 'button';
    skipBtn.addEventListener('click', () => {
      this.setBossReadinessHoverAction(null);
      this.callbacks.onSkipManual?.();
    });

    box.append(head, choicesEl, skipBtn);
    modal.appendChild(box);
    this.packModalHostEl.appendChild(modal);
  }

  destroy(): void {
    const win = this.rootEl?.ownerDocument.defaultView;
    if (this.keydownHandler && win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('keydown', this.keydownHandler);
    }
    this.keydownHandler = null;
    this.wickBar.destroy();
    this.rootEl?.remove();
    this.rootEl = null;
    this.topbarEl = null;
    this.guideStripEl = null;
    this.bossReadinessStripEl = null;
    this.bossReadyBadgeEl = null;
    this.bossReadySummaryEl = null;
    this.bossReadyOffensePillEl = null;
    this.bossReadyDefensePillEl = null;
    this.bossReadyAdviceTagEl = null;
    this.bossReadyAdviceTextEl = null;
    this.bossReadyHintEl = null;
    this.baseBossReadiness = null;
    this.baseDeckBuildHealth = null;
    this.activeDeckBuildHealthDelta = null;
    this.deckHealthSlotEl = null;
    this.deckHealthBarEl = null;
    this.deckHealthPillEl = null;
    this.deckHealthMetricEl = null;
    this.hoveredBossReadinessAction = null;
    this.packBossContextEl = null;
    this.packBossContextBaseText = '';
    this.packBossContextBaseTier = '';
    this.packHealthContextEl = null;
    this.packHealthContextBaseText = '';
    this.packHealthContextBaseTier = '';
    this.shelfPhaseEl = null;
    this.shelfColBodyEl = null;
    this.shelfFooterEl = null;
    this.deckColSubEl = null;
    this.deckColBodyEl = null;
    this.overviewBodyEl = null;
    this.packModalHostEl = null;
    this.activeFirstShopGuide = null;
    this.hoveredGuideMechanic = null;
    this.rerollBtnEl = null;
    this.firstShopPowerAcquiredNight = null;
    this.lastShowFirstShopGuideOption = undefined;
    this.lastState = null;
    this.lastPlayer = null;
    this.hoveredWeaponSlotIndex = null;
    this.hoveredSellWeaponSlotIndex = null;
    this.weaponPreviewBannerEl = null;
    this.inkBalanceEl = null;
    this.inkBalanceValEl = null;
    this.interestPillEl = null;
    this.baseInkBalanceText = '';
    this.baseInterestPillText = '';
    this.baseInterestIsMax = false;
    this.hoveredEconomyDelta = null;
    this.weaponGridEl = null;
    this.weaponSlotEls = [];
    this.prevWeaponsSignature = null;
    this.recentlyUpdatedWeaponIndices.clear();
    this.hoveredItemId = null;
    this.statLineEls.clear();
    this.statPreviewBannerEl = null;
    this.prevOwnedItemCounts.clear();
    this.recentlyBoughtItemIds.clear();
    this.prevStatsSnapshot = null;
    this.recentlyChangedStats.clear();
    this.prevManualLevels = null;
    this.recentlyUpgradedManuals.clear();
    this.hoveredManualSlotIndex = null;
    this.manualPreviewBannerEl = null;
    this.manualCellEls.clear();
    this.hoveredWickSlotIndex = null;
    this.hoveredSellWickSlotIndex = null;
    this.hoveredOptimizeWickOrder = false;
    this.lastWickOrderOpt = null;
    this.lastWickOrderGain = null;
    this.wickPreviewBannerEl = null;
    this.wickMountEl = null;
    this.prevEquippedWickIds = null;
    this.recentlyEquippedWickIds.clear();
    this.prevDeckCardIds = null;
    this.recentlyAddedCardIds.clear();
    this.recentlyAddedCardLabels = [];
    this.prevPriceMult = null;
    this.recentlyDiscountedShelf = false;
    this.deckMode = 'browse';
    this.deckSortMode = 'element';
    this.hoveredRankFilter = null;
    this.pinnedRankFilter = null;
    this.hoveredElementFilter = null;
    this.pinnedElementFilter = null;
    this.hoveredSealFilter = null;
    this.pinnedSealFilter = null;
    this.hoveredShelfDeckSpotlight = null;
    this.deckRankSummaryHint = '';
    this.deckRankStatusEl = null;
    this.deckFilterClearBtnEl = null;
    this.deckCardEls = [];
    this.deckRankPillEls.clear();
    this.deckElementPillEls.clear();
    this.deckSealPillEls.clear();
    this.userPickedDyeElement = false;
  }
}
