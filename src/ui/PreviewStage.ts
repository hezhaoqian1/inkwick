import {
  BASE_PLAYER_STATS,
  HAND_BASE_STATS,
  SECTS,
  SHOP_ITEMS_BY_ID,
  WALKERS,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  applyStatModifiers,
} from '../data';
import { CardEngine } from '../sim/cards/cardEngine';
import { SeededRng } from '../sim/core/rng';
import type { Card, WalkerId, WickState } from '../sim/contracts';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyIncinerateCard,
  buyShelfItem,
  canLeaveShop,
  createInitialShopPlayer,
  openNightShop,
  pickCardFromPack,
  reorderWicks,
  rerollShop,
  sellWeapon,
  sellWickInShop,
  settleNightEndEconomy,
  skipCardPack,
  toggleLockSlot,
} from '../sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../sim/shop/types';
import { HandUI } from './HandUI';
import { HudUI } from './HudUI';
import { ScoreAnimationUI } from './ScoreAnimationUI';
import { ScoringSandbox } from './ScoringSandbox';
import { ShopUI } from './ShopUI';
import { WickBarUI } from './WickBarUI';
import { injectInkwickStyles } from './styles';

export type PreviewStageMode = 'combat' | 'sandbox' | 'shop';

export interface PreviewStageOptions {
  readonly initialMode?: PreviewStageMode;
  readonly seed?: number;
  readonly walkerId?: WalkerId;
}

export interface CardsPreviewStageHandle {
  setMode(mode: PreviewStageMode): void;
  getMode(): PreviewStageMode;
  destroy(): void;
}

/**
 * 牌局组独立交互试玩与截图工作台（挂载于 `#ui-root`，绝不修改 `src/main.ts` 或 `index.html`）：
 * - `[实战出牌手感]`：真实 `CardEngine` 60fps 驱动（2.5s 自动摸牌、满手最旧牌燃尽倒计时、1–8 选牌、
 *   手牌上方完整预估分数、E/右键施放、玩家头顶计分爆开动画、从左到右点亮灯芯、Space 冲刺触发夜行摸牌）
 * - `[计分沙盒]`：完整打开 `ScoringSandbox`，随时实验 40 灯芯排序与事件流水
 * - `[三栏夜市]`：完整接入 `shopEngine`，买武器合成/买灯芯/拖拽排序/加牌/焚化/封蜡后直接带回下一夜出战！
 */
export function mountCardsPreviewStage(
  container: HTMLElement,
  options: PreviewStageOptions = {},
): CardsPreviewStageHandle {
  injectInkwickStyles(container.ownerDocument);
  const doc = container.ownerDocument;
  const win = doc.defaultView;

  const rng = new SeededRng(options.seed ?? 20261127);
  let mode: PreviewStageMode = options.initialMode ?? 'combat';

  // 初始化一套带 M1 代表性灯芯与样例蜡封的试玩局状态
  const basePlayer = createInitialShopPlayer(options.walkerId ?? 'lantern_bearer', 115);
  const starterDeck: Card[] = basePlayer.deck.map((card, idx) => {
    if (idx === 6) return { ...card, seal: 'cinnabar' };
    if (idx === 16) return { ...card, seal: 'gold_wax' };
    if (idx === 26) return { ...card, seal: 'glaze' };
    if (idx === 31) return { ...card, seal: 'ink_seal' };
    return card;
  });

  const starterWicks: WickState[] = [
    { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
    { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
    { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
  ];

  let player: ShopPlayerSnapshot = {
    ...basePlayer,
    deck: starterDeck,
    wicks: starterWicks,
    weapons: [
      { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
      { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
    ],
  };

  let night = 1;
  let simTick = 0;
  let remainingSeconds = 45;
  let hp = player.stats.maxHp;
  let kills = 0;
  let dashCharges = 2;
  let dashRefillTimer = 0;
  const DASH_REFILL_SEC = 1.2;
  const ownedItemIds: string[] = [];

  const cardEngine = new CardEngine({
    deck: player.deck,
    rng,
    walkerId: player.walkerId,
    wickCatalog: WICKS_BY_ID,
    sectCatalog: SECTS,
    handStatsTable: HAND_BASE_STATS,
  });
  cardEngine.setEquippedWicks(player.wicks);
  cardEngine.drawCards(5, player.stats.handLimit, rng);

  let shopState: ShopState = openNightShop(night, player, [], rng, { wickPoolMode: 'full' });
  let shopOpenedForNight = night;

  // 根舞台层
  const layer = doc.createElement('div');
  layer.className = 'iw-layer';

  // 若宿主页面已有 Phaser 真实斗场 canvas，则隐藏假背景与假灯笼避免出现双灯笼遮挡
  const hasRealCanvas = Boolean(doc.querySelector('#game-root canvas, canvas'));

  const arenaBg = doc.createElement('div');
  arenaBg.className = 'iw-preview-arena-bg';
  if (hasRealCanvas) {
    arenaBg.style.display = 'none';
  }

  const avatarEl = doc.createElement('div');
  avatarEl.className = 'iw-preview-walker-avatar';
  avatarEl.textContent = '灯';
  if (hasRealCanvas) {
    avatarEl.style.display = 'none';
  }

  const combatLayer = doc.createElement('div');
  combatLayer.className = 'iw-layer';
  combatLayer.append(arenaBg, avatarEl);

  const shopLayer = doc.createElement('div');
  shopLayer.className = 'iw-layer';
  shopLayer.style.display = 'none';

  const sandboxLayer = doc.createElement('div');
  sandboxLayer.className = 'iw-layer';

  layer.append(combatLayer, shopLayer, sandboxLayer);
  container.appendChild(layer);

  // 战斗 UI 实例
  const hud = new HudUI();
  const wickBar = new WickBarUI();
  const scoreAnim = new ScoreAnimationUI();
  const handUI = new HandUI({
    onCast: (indices) => {
      const breakdown = cardEngine.cast(
        indices,
        {
          night,
          inkDrops: player.inkDrops,
          killsThisRun: kills,
          walkerId: player.walkerId,
          wicks: player.wicks,
          manualLevels: player.manualLevels,
          frozenTargetCount: 3,
        },
        rng,
      );
      if (!breakdown) return;

      // 同步牌局结算副作用：墨滴变化、琉璃碎裂移除与墨封补摸
      if (breakdown.inkDropDelta !== 0 || breakdown.shatteredCardIds.length > 0) {
        const shattered = new Set(breakdown.shatteredCardIds);
        player = {
          ...player,
          inkDrops: Math.max(0, player.inkDrops + breakdown.inkDropDelta),
          deck:
            shattered.size > 0
              ? player.deck.filter((c) => !shattered.has(c.id))
              : player.deck,
        };
      }
      if (breakdown.bonusDrawCount > 0) {
        cardEngine.drawCards(breakdown.bonusDrawCount, player.stats.handLimit, rng);
      }

      // 计算玩家头顶屏幕坐标：优先取占位灯笼位置，若由 Phaser 真实 canvas 渲染则锚定视口中上方
      const rect = avatarEl.getBoundingClientRect();
      const anchor =
        rect.width > 0
          ? { x: rect.left + rect.width / 2, y: rect.top }
          : win
            ? { x: win.innerWidth / 2, y: Math.round(win.innerHeight * 0.44) }
            : undefined;

      scoreAnim.play(breakdown, {
        equippedWicks: player.wicks,
        anchor,
        callbacks: {
          onStepTick: (frame) => {
            if (frame.wickSlotIndex !== null) {
              wickBar.pulseSlot(frame.wickSlotIndex, frame.badgeText);
            }
          },
        },
      });
      syncCombatUI();
    },
  });

  hud.mount(combatLayer);
  wickBar.mount(combatLayer);
  scoreAnim.mount(combatLayer);
  handUI.mount(combatLayer);

  // 计分沙盒
  const sandbox = new ScoringSandbox({
    onClose: () => setMode('combat'),
  });
  sandbox.mount(sandboxLayer);

  // 三栏夜市
  const shopUI = new ShopUI({
    onBuySlot: (slotIndex) => {
      const res = buyShelfItem(shopState, player, slotIndex, rng, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      if (res.ok && res.purchased.category === 'item') {
        ownedItemIds.push(res.purchased.itemId);
      }
      shopUI.setToast(
        res.ok
          ? res.mergedToTier
            ? `购买「${res.purchased.name}」并合成升阶至 T${res.mergedToTier}！`
            : `已购入「${res.purchased.name}」`
          : res.reason,
      );
      shopUI.update(shopState, player);
    },
    onToggleLock: (slotIndex) => {
      shopState = toggleLockSlot(shopState, slotIndex);
      shopUI.update(shopState, player);
    },
    onReroll: () => {
      const res = rerollShop(shopState, player, rng, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已刷新货架（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player);
    },
    onPickPackCard: (choiceIdx) => {
      const res = pickCardFromPack(shopState, player, choiceIdx);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已将新符牌收入牌组` : res.reason);
      shopUI.update(shopState, player);
    },
    onSkipPack: () => {
      const res = skipCardPack(shopState, player);
      shopState = res.state;
      player = res.player;
      shopUI.setToast('已跳过符牌包，保持精简牌组');
      shopUI.update(shopState, player);
    },
    onAddCard: () => {
      const res = buyAddCard(shopState, player, rng);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已购入新符牌（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player);
    },
    onIncinerateCard: (cardId) => {
      const res = buyIncinerateCard(shopState, player, cardId);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已焚化移除 1 张符牌（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player);
    },
    onApplySeal: (cardId, seal) => {
      const res = buyApplyWaxSeal(shopState, player, cardId, seal);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `封蜡成功（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player);
    },
    onReorderWicks: (from, to) => {
      const res = reorderWicks(player, from, to);
      player = res.player;
      shopUI.setToast(res.ok ? `已调换灯芯顺位 #${from + 1} ↔ #${to + 1}` : res.reason);
      shopUI.update(shopState, player);
    },
    onSellWick: (slotIndex) => {
      const res = sellWickInShop(shopState, player, slotIndex, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已售出灯芯，返还 +${res.refund} 墨` : res.reason);
      shopUI.update(shopState, player);
    },
    onSellWeapon: (slotIndex) => {
      const res = sellWeapon(player, slotIndex);
      player = res.player;
      shopUI.setToast(res.ok ? `已售出兵刃，返还 +${res.refund} 墨` : res.reason);
      shopUI.update(shopState, player);
    },
    onNextNight: () => {
      if (!canLeaveShop(shopState)) {
        shopUI.setToast('请先完成或跳过当前符牌包选择');
        return;
      }
      const settlement = settleNightEndEconomy(player.inkDrops, night, player.walkerId);
      night = Math.min(20, night + 1);
      remainingSeconds = 45;
      player = { ...player, inkDrops: settlement.inkAfter };
      hp = player.stats.maxHp;
      cardEngine.setEquippedWicks(player.wicks);
      cardEngine.resetForNight(player.deck, rng, {
        maxHandSize: player.stats.handLimit,
      });
      cardEngine.drawCards(5, player.stats.handLimit, rng);
      setMode('combat');
    },
  });
  shopUI.mount(shopLayer);

  // 左下角迷你试玩工作台控制条（不与顶栏、手牌冲突）
  const switcher = doc.createElement('div');
  switcher.className = 'iw-panel iw-preview-switcher';

  const modeRow = doc.createElement('div');
  modeRow.className = 'iw-preview-switcher-row';

  const modeButtons = new Map<PreviewStageMode, HTMLButtonElement>();
  const modeDefs: readonly [PreviewStageMode, string][] = [
    ['combat', '实战手感'],
    ['sandbox', '计分沙盒'],
    ['shop', '三栏夜市'],
  ];
  for (const [m, label] of modeDefs) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'iw-btn-ghost';
    btn.textContent = label;
    btn.addEventListener('click', () => setMode(m));
    modeButtons.set(m, btn);
    modeRow.appendChild(btn);
  }

  const simRow = doc.createElement('div');
  simRow.className = 'iw-preview-switcher-row';

  const dashBtn = doc.createElement('button');
  dashBtn.type = 'button';
  dashBtn.className = 'iw-btn-ghost';
  dashBtn.textContent = '冲刺 [Space]';
  dashBtn.addEventListener('click', () => triggerDash());

  const drawBtn = doc.createElement('button');
  drawBtn.type = 'button';
  drawBtn.className = 'iw-btn-ghost';
  drawBtn.textContent = '摸 1 牌';
  drawBtn.addEventListener('click', () => {
    cardEngine.drawCards(1, player.stats.handLimit, rng);
    syncCombatUI();
  });

  const killBtn = doc.createElement('button');
  killBtn.type = 'button';
  killBtn.className = 'iw-btn-ghost';
  killBtn.textContent = '+50 斩墨 / +30 墨';
  killBtn.addEventListener('click', () => {
    kills += 50;
    player = {
      ...player,
      inkDrops: player.inkDrops + 30,
      wicks: player.wicks.map((w) =>
        w.id === 'wick_gleaner' ? { ...w, stacks: w.stacks + 1 } : w,
      ),
    };
    syncCombatUI();
  });

  const walkerBtn = doc.createElement('button');
  walkerBtn.type = 'button';
  walkerBtn.className = 'iw-btn-ghost';
  walkerBtn.textContent = '切换行者';
  walkerBtn.addEventListener('click', () => {
    const idx = WALKERS.findIndex((w) => w.id === player.walkerId);
    const nextWalker = WALKERS[(idx + 1) % WALKERS.length]!;
    const itemMods = ownedItemIds
      .map((id) => SHOP_ITEMS_BY_ID[id]?.statModifiers)
      .filter((m): m is NonNullable<typeof m> => m !== undefined);
    const recomputedStats = applyStatModifiers(BASE_PLAYER_STATS, [
      WALKERS_BY_ID[nextWalker.id].statModifiers,
      ...itemMods,
    ]);
    player = {
      ...player,
      walkerId: nextWalker.id,
      stats: recomputedStats,
      maxWeaponSlots: nextWalker.weaponSlots,
      weapons: player.weapons.slice(0, nextWalker.weaponSlots),
    };
    hp = Math.min(hp, player.stats.maxHp);
    syncCombatUI();
    if (mode === 'shop') {
      shopUI.update(shopState, player);
    }
  });

  simRow.append(dashBtn, drawBtn, killBtn, walkerBtn);
  switcher.append(modeRow, simRow);
  layer.appendChild(switcher);

  function triggerDash(): void {
    if (mode !== 'combat' || dashCharges <= 0) return;
    dashCharges -= 1;
    const reaction = cardEngine.onCombatEvent(
      { type: 'player_dashed', tick: simTick, x: 0, y: 0, dirX: 1, dirY: 0 },
      player.stats.handLimit,
      rng,
      player.wicks,
    );
    player = {
      ...player,
      wicks: reaction.updatedWickStacks,
      inkDrops: Math.max(0, player.inkDrops + reaction.inkDelta),
    };
    for (const trig of reaction.wickTriggers) {
      const slotIdx = player.wicks.findIndex((w) => w.id === trig.wickId);
      if (slotIdx >= 0) {
        wickBar.pulseSlot(slotIdx, reaction.drawn.length > 0 ? `+${reaction.drawn.length} 牌` : '触发');
      }
    }
    syncCombatUI();
  }

  function syncCombatUI(): void {
    hud.update({
      night,
      remainingSeconds,
      hp,
      maxHp: player.stats.maxHp,
      armor: player.stats.armor,
      dashCharges,
      maxDashCharges: 2,
      dashRefillProgress: dashCharges < 2 ? dashRefillTimer / DASH_REFILL_SEC : 0,
      inkDrops: player.inkDrops,
      kills,
      walkerId: player.walkerId,
      wicks: player.wicks,
      manualLevels: player.manualLevels,
      stats: player.stats,
      showCornerHud: true,
    });
    wickBar.update({
      wicks: player.wicks,
      reorderEnabled: false,
    });
    handUI.update({
      hand: cardEngine.getHand(),
      handLimit: player.stats.handLimit,
      drawPileCount: cardEngine.getDrawPileCount(),
      discardPileCount: cardEngine.getDiscardPileCount(),
      drawProgress: cardEngine.getDrawProgress(),
      castCooldownRemaining: cardEngine.getCastCooldownRemaining(),
      wicks: player.wicks,
      manualLevels: player.manualLevels,
      walkerId: player.walkerId,
      inkDrops: player.inkDrops,
      dashesRecently: cardEngine.getDashesRecently(),
      deckCards: player.deck,
      nightNumber: night,
      isBossNight: night === 7 || night === 14 || night === 20,
      interactive: mode === 'combat',
    });
  }

  function setMode(nextMode: PreviewStageMode): void {
    mode = nextMode;
    for (const [m, btn] of modeButtons.entries()) {
      btn.classList.toggle('is-active', m === mode);
    }

    combatLayer.style.display = mode === 'combat' ? '' : 'none';
    shopLayer.style.display = mode === 'shop' ? '' : 'none';
    simRow.style.display = mode === 'combat' ? 'flex' : 'none';
    switcher.classList.toggle('is-compact', mode !== 'combat');

    if (mode === 'sandbox') {
      sandbox.open();
    } else if (sandbox.isOpen()) {
      // 静默关闭沙盒，避免触发 onClose 把刚点选的「三栏夜市」重置回 combat！
      sandbox.close({ silent: true });
    }

    if (mode === 'shop') {
      if (shopOpenedForNight !== night) {
        shopState = openNightShop(
          night,
          player,
          shopState.slots.filter((s) => s.locked && !s.sold),
          rng,
          { wickPoolMode: 'full' },
        );
        shopOpenedForNight = night;
      }
      shopUI.update(shopState, player);
    }

    if (mode === 'combat') {
      cardEngine.setEquippedWicks(player.wicks);
      syncCombatUI();
    }
  }

  // Space 快捷冲刺测试
  const keyHandler = (e: KeyboardEvent) => {
    if (e.code === 'Space' && mode === 'combat') {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      e.preventDefault();
      triggerDash();
    }
  };
  win?.addEventListener('keydown', keyHandler);

  // 60fps 实时模拟循环（驱动自动摸牌、满手燃尽、冷却与冲刺回充）
  let rafId = 0;
  let lastTs = 0;
  let destroyed = false;

  const tickLoop = (ts: number) => {
    if (destroyed) return;
    const dt = lastTs === 0 ? 0.016 : Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    if (mode === 'combat') {
      simTick += 1;
      cardEngine.tick(dt, player.stats.drawSpeed, player.stats.handLimit, rng);
      remainingSeconds = Math.max(0, remainingSeconds - dt);
      if (dashCharges < 2) {
        dashRefillTimer += dt;
        if (dashRefillTimer >= DASH_REFILL_SEC) {
          dashRefillTimer -= DASH_REFILL_SEC;
          dashCharges = Math.min(2, dashCharges + 1);
        }
      }
      syncCombatUI();
    }

    if (win) {
      rafId = win.requestAnimationFrame(tickLoop);
    }
  };

  setMode(mode);
  if (win) {
    rafId = win.requestAnimationFrame(tickLoop);
  }

  return {
    setMode,
    getMode: () => mode,
    destroy: () => {
      destroyed = true;
      if (win) {
        win.cancelAnimationFrame(rafId);
        win.removeEventListener('keydown', keyHandler);
      }
      hud.destroy();
      wickBar.destroy();
      scoreAnim.destroy();
      handUI.destroy();
      sandbox.destroy();
      shopUI.destroy();
      layer.remove();
    },
  };
}
