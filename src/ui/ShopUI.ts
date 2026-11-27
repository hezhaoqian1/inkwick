import {
  ELEMENT_META,
  HAND_BASE_STATS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS_BY_ID,
} from '../data';
import type { ActiveWaxSeal } from '../sim/cards/types';
import {
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type WeaponId,
} from '../sim/contracts';
import {
  SHOP_WEAPON_CATALOG,
  canLeaveShop,
  getCurrentRerollPrice,
  settleNightEndEconomy,
} from '../sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../sim/shop/types';
import { WickBarUI } from './WickBarUI';
import {
  buildDeckOverviewViewModel,
  buildShopShelfViewModels,
  computeWeaponSellRefund,
  computeWickSellRefund,
  formatElementCountSummary,
  formatPlayerStatsView,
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
import { getBossNightLabel } from './viewModels';

export type DeckInteractMode = 'browse' | 'incinerate' | 'apply_seal';

export interface ShopUICallbacks {
  readonly onBuySlot?: (slotIndex: number) => void;
  readonly onToggleLock?: (slotIndex: number) => void;
  readonly onReroll?: () => void;
  readonly onPickPackCard?: (choiceIndex: number) => void;
  readonly onSkipPack?: () => void;
  readonly onAddCard?: () => void;
  readonly onIncinerateCard?: (cardId: string) => void;
  readonly onApplySeal?: (cardId: string, seal: ActiveWaxSeal) => void;
  readonly onReorderWicks?: (fromIndex: number, toIndex: number) => void;
  readonly onSellWick?: (slotIndex: number) => void;
  readonly onSellWeapon?: (slotIndex: number) => void;
  readonly onNextNight?: () => void;
}

const WEAPON_NAME_MAP: Readonly<Record<WeaponId, string>> = Object.fromEntries(
  SHOP_WEAPON_CATALOG.map((w) => [w.id, w.name]),
) as Readonly<Record<WeaponId, string>>;

/**
 * 《墨烛牌局》三栏水墨夜市界面（严守 ART_UI_DIRECTION.md §4 与纯 DOM API 安全规范）：
 * - 左栏：8 格货架（武器×2、灯芯×2、道具×2、符牌包×1、诀谱×1）+ 武器合成升阶高亮 + 锁定 + 递增刷新
 * - 中栏：完整牌组（每张牌蜡封一眼看清）+ 加牌 / 焚化删牌（每夜 1 次 & ≥15 保护） / 四色封蜡服务
 * - 右栏：2 秒构筑总览（嵌入式可拖拽 5 槽 WickBarUI + 门派 2/3/5 共鸣 + 卖出返还 + 武器槽 + 10 诀谱 + 13 属性）
 */
export class ShopUI {
  private rootEl: HTMLDivElement | null = null;
  private topbarEl: HTMLDivElement | null = null;
  private shelfColBodyEl: HTMLDivElement | null = null;
  private shelfFooterEl: HTMLDivElement | null = null;
  private deckColBodyEl: HTMLDivElement | null = null;
  private overviewBodyEl: HTMLDivElement | null = null;
  private packModalHostEl: HTMLDivElement | null = null;

  private wickBar = new WickBarUI({
    onReorder: (from, to) => this.callbacks.onReorderWicks?.(from, to),
  });

  private deckMode: DeckInteractMode = 'browse';
  private selectedSeal: ActiveWaxSeal = 'gold_wax';
  private hoveredMergeWeaponId: WeaponId | null = null;
  private hoveredMergeTier: number | null = null;
  private weaponSlotEls: { readonly el: HTMLDivElement; readonly id: WeaponId; readonly tier: number }[] = [];
  private toastMessage = '提示：拖拽右栏灯芯可调换左→右触发顺序；悬停武器可预览合成升阶。';

  private lastState: ShopState | null = null;
  private lastPlayer: ShopPlayerSnapshot | null = null;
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
    const cols = createEl(doc, 'div', 'iw-shop-columns');

    const makeColHead = (titleText: string, subText: string): HTMLDivElement => {
      const head = createEl(doc, 'div', 'iw-shop-col-head');
      const sub = createEl(doc, 'span', undefined, subText);
      sub.style.fontSize = '11px';
      sub.style.color = '#B8AC97';
      head.append(createEl(doc, 'span', 'iw-shop-col-title', titleText), sub);
      return head;
    };

    // 左栏：货架
    const leftCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const shelfBody = createEl(doc, 'div', 'iw-shop-scroll');
    const shelfFooter = createEl(doc, 'div', 'iw-shop-footer-bar');
    leftCol.append(makeColHead('夜市货架（8 格）', '锁留跨夜 · 武器同名合成'), shelfBody, shelfFooter);

    // 中栏：牌组与封蜡
    const midCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const deckBody = createEl(doc, 'div', 'iw-shop-scroll');
    midCol.append(makeColHead('牌组与蜡封', '加牌 / 焚化 / 四色封蜡'), deckBody);

    // 右栏：2 秒构筑总览
    const rightCol = createEl(doc, 'div', 'iw-panel iw-shop-col');
    const overviewBody = createEl(doc, 'div', 'iw-shop-scroll');
    rightCol.append(makeColHead('构筑总览（2 秒速读）', '灯芯可拖拽排序'), overviewBody);

    cols.append(leftCol, midCol, rightCol);

    const packHost = createEl(doc, 'div');
    root.append(topbar, cols, packHost);
    container.appendChild(root);

    this.rootEl = root;
    this.topbarEl = topbar;
    this.shelfColBodyEl = shelfBody;
    this.shelfFooterEl = shelfFooter;
    this.deckColBodyEl = deckBody;
    this.overviewBodyEl = overviewBody;
    this.packModalHostEl = packHost;
  }

  setToast(message: string): void {
    this.toastMessage = message;
    if (this.lastState && this.lastPlayer) {
      this.renderShelfFooter(this.lastState, this.lastPlayer);
    }
  }

  update(state: ShopState, player: ShopPlayerSnapshot): void {
    this.lastState = state;
    this.lastPlayer = player;
    if (!this.rootEl) return;

    this.hoveredMergeWeaponId = null;
    this.hoveredMergeTier = null;

    const deckVm = buildDeckOverviewViewModel(state, player);
    if (this.deckMode === 'incinerate' && !deckVm.canIncinerate) {
      this.deckMode = 'browse';
    } else if (
      this.deckMode === 'apply_seal' &&
      (state.pendingCardPack !== null || player.inkDrops < deckVm.sealPrices[this.selectedSeal])
    ) {
      this.deckMode = 'browse';
    }

    this.renderTopbar(state, player);
    this.renderShelf(state, player);
    this.renderShelfFooter(state, player);
    this.renderDeckCol(state, player);
    this.renderOverviewCol(player);
    this.renderPackModal(state);
  }

  private syncWeaponMergeHighlight(): void {
    for (const slot of this.weaponSlotEls) {
      const matched =
        this.hoveredMergeWeaponId !== null &&
        slot.id === this.hoveredMergeWeaponId &&
        slot.tier === this.hoveredMergeTier;
      slot.el.classList.toggle('is-merge-match', matched);
    }
  }

  private renderTopbar(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.topbarEl) return;
    const doc = this.topbarEl.ownerDocument;
    const walker = WALKERS_BY_ID[player.walkerId];
    const nextNight = Math.min(MAX_NIGHTS, state.night + 1);
    const nextBoss = getBossNightLabel(nextNight);
    const economy = settleNightEndEconomy(player.inkDrops, state.night, player.walkerId);

    this.topbarEl.replaceChildren();

    const titleGroup = createEl(doc, 'div', 'iw-shop-title-group');
    titleGroup.appendChild(createEl(doc, 'span', 'iw-shop-title', `第 ${state.night} 夜 · 墨烛夜市`));
    const walkerChip = createEl(doc, 'span', 'iw-walker-chip', walker.name);
    walkerChip.style.setProperty('--walker-accent', walker.accentColor);
    titleGroup.appendChild(walkerChip);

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
    inkBalance.append(
      createIconSpan(doc, renderInkDropSvg(18)),
      createEl(doc, 'span', undefined, `${player.inkDrops} 墨滴`),
    );

    const lossNote = economy.walkerInkLoss > 0 ? `（无面伶失 ${economy.walkerInkLoss}）` : '';
    const interestPill = createEl(
      doc,
      'span',
      `iw-interest-pill${economy.interestEarned >= 5 ? ' is-max' : ''}`,
      `下夜利息 +${economy.interestEarned}${lossNote}`,
    );

    const nextBtn = createEl(
      doc,
      'button',
      'iw-shop-next-btn',
      nextNight >= MAX_NIGHTS ? '进入终夜决战 →' : `继续出战：第 ${nextNight} 夜 →`,
    );
    nextBtn.type = 'button';
    nextBtn.disabled = !canLeaveShop(state);
    if (!canLeaveShop(state)) {
      nextBtn.title = '请先完成或跳过当前符牌包选择';
    }
    nextBtn.addEventListener('click', () => this.callbacks.onNextNight?.());

    econCluster.append(inkBalance, interestPill, nextBtn);
    this.topbarEl.append(titleGroup, econCluster);
  }

  private renderShelf(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.shelfColBodyEl) return;
    const doc = this.shelfColBodyEl.ownerDocument;
    const models = buildShopShelfViewModels(state, player, WICKS_BY_ID);

    this.shelfColBodyEl.replaceChildren();
    const grid = createEl(doc, 'div', 'iw-shelf-grid');

    for (const vm of models) {
      const { item } = vm;
      const card = createEl(doc, 'div', 'iw-shelf-card');
      card.style.setProperty('--shelf-accent', vm.accentColor);
      if (item.locked) card.classList.add('is-locked');
      if (item.sold) card.classList.add('is-sold');

      const body = createEl(doc, 'div');
      body.style.display = 'flex';
      body.style.flexDirection = 'column';
      body.style.gap = '4px';

      const topRow = createEl(doc, 'div', 'iw-shelf-top');
      const nameWrap = createEl(doc, 'span', 'iw-shelf-name');
      if (item.category === 'wick' && item.secondarySect) {
        nameWrap.appendChild(
          createIconSpan(doc, renderDualLotusSvg(item.sect, item.secondarySect, 16)),
        );
      }
      nameWrap.appendChild(createEl(doc, 'span', undefined, item.name));
      topRow.append(nameWrap, createEl(doc, 'span', 'iw-shelf-cat', vm.categoryLabel));
      body.appendChild(topRow);

      body.appendChild(createEl(doc, 'div', 'iw-shelf-sub', vm.subtitle));

      if (vm.mergePreviewTier !== null && !item.sold) {
        body.appendChild(
          createEl(doc, 'span', 'iw-shelf-merge-badge', `✦ 可合成 T${vm.mergePreviewTier}！`),
        );
      }

      body.appendChild(createEl(doc, 'div', 'iw-shelf-effect', item.shortEffect));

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

      if (item.category === 'weapon' && vm.mergePreviewTier !== null && !item.sold) {
        card.addEventListener('mouseenter', () => {
          this.hoveredMergeWeaponId = item.weaponId;
          this.hoveredMergeTier = item.tier;
          this.syncWeaponMergeHighlight();
        });
        card.addEventListener('mouseleave', () => {
          if (this.hoveredMergeWeaponId === item.weaponId) {
            this.hoveredMergeWeaponId = null;
            this.hoveredMergeTier = null;
            this.syncWeaponMergeHighlight();
          }
        });
      }

      const actions = createEl(doc, 'div', 'iw-shelf-actions');
      const buyBtn = createEl(
        doc,
        'button',
        'iw-shelf-buy-btn',
        item.sold
          ? '已售罄'
          : vm.disabledReason && !vm.canAfford
            ? `${item.price} 墨（不足）`
            : vm.disabledReason
              ? vm.disabledReason
              : `购买 · ${item.price} 墨`,
      );
      buyBtn.type = 'button';
      buyBtn.disabled = !vm.canBuy;
      buyBtn.title = vm.disabledReason ?? `花费 ${item.price} 墨滴购买`;
      buyBtn.addEventListener('click', () => this.callbacks.onBuySlot?.(item.slotIndex));

      const lockBtn = createEl(
        doc,
        'button',
        `iw-btn-ghost${item.locked ? ' is-active' : ''}`,
        item.locked ? '已锁' : '锁',
      );
      lockBtn.type = 'button';
      lockBtn.disabled = item.sold;
      lockBtn.title = item.locked ? '取消锁定' : '锁定留到下一夜';
      lockBtn.addEventListener('click', () => this.callbacks.onToggleLock?.(item.slotIndex));

      actions.append(buyBtn, lockBtn);
      card.appendChild(actions);
      grid.appendChild(card);
    }

    this.shelfColBodyEl.appendChild(grid);
  }

  private renderShelfFooter(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.shelfFooterEl) return;
    const doc = this.shelfFooterEl.ownerDocument;
    const rerollPrice = getCurrentRerollPrice(state);
    const canReroll = state.pendingCardPack === null && player.inkDrops >= rerollPrice;

    this.shelfFooterEl.replaceChildren();

    const toast = createEl(doc, 'div', 'iw-shop-toast', this.toastMessage);
    toast.title = this.toastMessage;

    const rerollBtn = createEl(doc, 'button', 'iw-btn-ghost', `刷新货架 · ${rerollPrice} 墨`);
    rerollBtn.type = 'button';
    rerollBtn.disabled = !canReroll;
    rerollBtn.addEventListener('click', () => this.callbacks.onReroll?.());

    this.shelfFooterEl.append(toast, rerollBtn);
  }

  private renderDeckCol(state: ShopState, player: ShopPlayerSnapshot): void {
    if (!this.deckColBodyEl) return;
    const doc = this.deckColBodyEl.ownerDocument;
    const vm = buildDeckOverviewViewModel(state, player);

    this.deckColBodyEl.replaceChildren();

    const services = createEl(doc, 'div', 'iw-deck-services');

    const row1 = createEl(doc, 'div', 'iw-service-row');
    const addBtn = createEl(doc, 'button', 'iw-btn-ghost', `+ 加牌 · ${vm.addCardPrice} 墨`);
    addBtn.type = 'button';
    addBtn.disabled = state.pendingCardPack !== null || player.inkDrops < vm.addCardPrice;
    addBtn.addEventListener('click', () => this.callbacks.onAddCard?.());

    const incBtn = createEl(
      doc,
      'button',
      `iw-btn-ghost${this.deckMode === 'incinerate' ? ' is-active' : ''}`,
      `焚化删牌 · ${vm.incineratePrice} 墨（剩 ${vm.incinerateRemainingThisNight}/${vm.incinerateMaxPerNight}）`,
    );
    incBtn.type = 'button';
    incBtn.disabled = !vm.canIncinerate;
    incBtn.title = vm.incinerateDisabledReason ?? `牌组 ≥${vm.minDeckSize} 保护`;
    incBtn.addEventListener('click', () => {
      this.deckMode = this.deckMode === 'incinerate' ? 'browse' : 'incinerate';
      this.renderDeckCol(state, player);
    });
    row1.append(addBtn, incBtn);

    const row2 = createEl(doc, 'div', 'iw-service-row');
    for (const sealId of WAX_SEAL_ORDER) {
      const sealDef = WAX_SEALS[sealId];
      const price = vm.sealPrices[sealId];
      const active = this.deckMode === 'apply_seal' && this.selectedSeal === sealId;
      const btn = createEl(doc, 'button', `iw-btn-ghost${active ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.disabled = state.pendingCardPack !== null || player.inkDrops < price;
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
        }
        this.renderDeckCol(state, player);
      });
      row2.appendChild(btn);
    }
    services.append(row1, row2);

    if (this.deckMode !== 'browse') {
      const bannerText =
        this.deckMode === 'incinerate'
          ? `【焚化模式】点击下方任意一张符牌永久销毁（花费 ${vm.incineratePrice} 墨，牌组下限 ${vm.minDeckSize} 张）`
          : `【封蜡模式 · ${WAX_SEALS[this.selectedSeal].name}】点击下方任意符牌施印（${WAX_SEALS[this.selectedSeal].shortEffect}，花费 ${vm.sealPrices[this.selectedSeal]} 墨）`;
      const banner = createEl(doc, 'div', 'iw-deck-mode-banner');
      banner.style.display = 'flex';
      banner.style.alignItems = 'center';
      banner.style.justifyContent = 'space-between';
      banner.style.gap = '8px';
      const exitBtn = createEl(doc, 'button', 'iw-btn-ghost', '退出');
      exitBtn.type = 'button';
      exitBtn.addEventListener('click', () => {
        this.deckMode = 'browse';
        this.renderDeckCol(state, player);
      });
      banner.append(createEl(doc, 'span', undefined, bannerText), exitBtn);
      services.appendChild(banner);
    }

    const statsStrip = createEl(doc, 'div', 'iw-deck-stats-strip');
    const totalSpan = createEl(doc, 'span');
    totalSpan.append(
      createEl(doc, 'span', undefined, '共 '),
      createEl(doc, 'strong', undefined, String(vm.totalCards)),
      createEl(doc, 'span', undefined, ' 张'),
    );
    statsStrip.append(
      totalSpan,
      createEl(doc, 'span', undefined, formatElementCountSummary(vm.elementCounts)),
      createEl(
        doc,
        'span',
        undefined,
        `金${vm.sealCounts.gold_wax} 朱${vm.sealCounts.cinnabar} 琉${vm.sealCounts.glaze} 墨${vm.sealCounts.ink_seal}`,
      ),
    );

    const grid = createEl(doc, 'div', 'iw-deck-grid');
    const selectable = this.deckMode !== 'browse';

    for (const card of vm.sortedCards) {
      const elMeta = ELEMENT_META[card.element];
      const cell = createEl(doc, 'div', `iw-deck-card${selectable ? ' is-selectable' : ''}`);
      cell.title =
        card.seal !== 'none'
          ? `${elMeta.name} ${card.rank} · ${WAX_SEALS[card.seal].name}：${WAX_SEALS[card.seal].shortEffect}`
          : `${elMeta.name} ${card.rank}（无蜡封）`;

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

      if (selectable) {
        cell.addEventListener('click', () => {
          if (this.deckMode === 'incinerate') {
            this.callbacks.onIncinerateCard?.(card.id);
          } else if (this.deckMode === 'apply_seal') {
            this.callbacks.onApplySeal?.(card.id, this.selectedSeal);
          }
        });
      }

      grid.appendChild(cell);
    }

    this.deckColBodyEl.append(services, statsStrip, grid);
  }

  private renderOverviewCol(player: ShopPlayerSnapshot): void {
    if (!this.overviewBodyEl) return;
    const doc = this.overviewBodyEl.ownerDocument;
    this.overviewBodyEl.replaceChildren();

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
    wickBlock.appendChild(wickMount);

    this.wickBar.mount(wickMount);
    this.wickBar.update({
      wicks: player.wicks,
      reorderEnabled: true,
      inline: true,
    });

    if (player.wicks.length > 0) {
      const sellRow = createEl(doc, 'div', 'iw-service-row');
      player.wicks.forEach((w, idx) => {
        const def = WICKS_BY_ID[w.id];
        const refundInfo = computeWickSellRefund(w, WICKS_BY_ID);
        const btn = createEl(
          doc,
          'button',
          'iw-btn-ghost',
          `#${idx + 1} ${def?.name ?? w.id} · ${refundInfo.label}`,
        );
        btn.type = 'button';
        btn.addEventListener('click', () => this.callbacks.onSellWick?.(idx));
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
    this.weaponSlotEls = [];
    for (let i = 0; i < player.maxWeaponSlots; i++) {
      const wp = player.weapons[i];
      const cell = createEl(doc, 'div', `iw-weapon-slot${wp ? ' is-filled' : ''}`);
      if (wp) {
        this.weaponSlotEls.push({ el: cell, id: wp.id, tier: wp.tier });
      }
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
          const sellBtn = createEl(doc, 'button', 'iw-btn-ghost', refundInfo.label);
          sellBtn.type = 'button';
          sellBtn.style.padding = '1px 4px';
          sellBtn.style.fontSize = '9px';
          sellBtn.disabled = !canSellWeapon;
          sellBtn.title = canSellWeapon
            ? `出售此兵刃，返还 +${refundInfo.refund} 墨滴`
            : '至少需保留 1 把防身兵刃';
          sellBtn.addEventListener('click', () => this.callbacks.onSellWeapon?.(i));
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

    // 3. 10 牌型诀谱等级
    const manualBlock = createEl(doc, 'div', 'iw-overview-block');
    manualBlock.appendChild(makeSubtitle('十牌型诀谱等级', '牌型升级常驻'));
    const manualGrid = createEl(doc, 'div', 'iw-manual-grid');
    for (const h of HAND_TYPES_ASCENDING) {
      const lv = player.manualLevels[h] ?? 1;
      const meta = HAND_BASE_STATS[h];
      const cell = createEl(doc, 'div', `iw-manual-cell${lv > 1 ? ' is-upgraded' : ''}`);
      cell.append(createEl(doc, 'span', undefined, meta.name), createEl(doc, 'span', undefined, `Lv.${lv}`));
      manualGrid.appendChild(cell);
    }
    manualBlock.appendChild(manualGrid);

    // 4. 13 项属性速览表
    const statsBlock = createEl(doc, 'div', 'iw-overview-block');
    statsBlock.appendChild(makeSubtitle('行者属性（13 项）', '护甲按双曲线减伤'));
    const statsGrid = createEl(doc, 'div', 'iw-stats-grid');
    for (const entry of formatPlayerStatsView(player.stats)) {
      const line = createEl(doc, 'div', 'iw-stat-line');
      const toneClass =
        entry.tone === 'positive'
          ? 'is-pos'
          : entry.tone === 'negative'
            ? 'is-neg'
            : entry.tone === 'capped'
              ? 'is-cap'
              : undefined;
      line.append(
        createEl(doc, 'span', undefined, entry.label),
        createEl(doc, 'span', toneClass, entry.valueText),
      );
      statsGrid.appendChild(line);
    }
    statsBlock.appendChild(statsGrid);

    this.overviewBodyEl.append(wickBlock, weaponBlock, manualBlock, statsBlock);
  }

  private renderPackModal(state: ShopState): void {
    if (!this.packModalHostEl) return;
    this.packModalHostEl.replaceChildren();

    const pending = state.pendingCardPack;
    if (!pending) return;

    const doc = this.packModalHostEl.ownerDocument;
    const modal = createEl(doc, 'div', 'iw-pack-modal');
    const box = createEl(doc, 'div', 'iw-panel iw-pack-box');

    const head = createEl(doc, 'div');
    head.style.textAlign = 'center';
    const headTitle = createEl(
      doc,
      'div',
      undefined,
      `开启符牌包（任选 ${pending.remainingPicks} 张加入牌组）`,
    );
    headTitle.style.fontSize = '17px';
    headTitle.style.fontWeight = '900';
    headTitle.style.color = '#F2B35B';
    const headSub = createEl(doc, 'div', undefined, '点击下方符牌入库，或跳过以维持精简牌组');
    headSub.style.fontSize = '12px';
    headSub.style.color = '#B8AC97';
    headSub.style.marginTop = '3px';
    head.append(headTitle, headSub);

    const choicesEl = createEl(doc, 'div', 'iw-pack-choices');

    pending.choices.forEach((card, idx) => {
      const elMeta = ELEMENT_META[card.element];
      const cardBtn = createEl(doc, 'div', 'iw-card');
      cardBtn.style.setProperty('--card-accent', elMeta.primaryColor);
      cardBtn.style.width = '96px';
      cardBtn.style.height = '136px';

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
      const pickTag = createEl(doc, 'span', 'iw-card-role-tag is-scoring', '选入牌组');
      pickTag.style.width = '100%';
      pickTag.style.textAlign = 'center';
      bottom.appendChild(pickTag);

      cardBtn.append(ribbon, topRow, center, bottom);
      cardBtn.addEventListener('click', () => this.callbacks.onPickPackCard?.(idx));
      choicesEl.appendChild(cardBtn);
    });

    const skipBtn = createEl(doc, 'button', 'iw-btn-ghost', '跳过不选（不污染牌组）');
    skipBtn.type = 'button';
    skipBtn.addEventListener('click', () => this.callbacks.onSkipPack?.());

    box.append(head, choicesEl, skipBtn);
    modal.appendChild(box);
    this.packModalHostEl.appendChild(modal);
  }

  destroy(): void {
    this.wickBar.destroy();
    this.rootEl?.remove();
    this.rootEl = null;
    this.topbarEl = null;
    this.shelfColBodyEl = null;
    this.shelfFooterEl = null;
    this.deckColBodyEl = null;
    this.overviewBodyEl = null;
    this.packModalHostEl = null;
    this.lastState = null;
    this.lastPlayer = null;
    this.hoveredMergeWeaponId = null;
    this.hoveredMergeTier = null;
    this.weaponSlotEls = [];
  }
}
