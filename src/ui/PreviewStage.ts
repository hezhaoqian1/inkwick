import {
  DEFAULT_STARTER_DECK_ID,
  ELEMENT_META,
  HAND_BASE_STATS,
  PLAYER_STAT_BOUNDS,
  SECTS,
  STARTER_DECKS_BY_ID,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  type StarterDeckId,
} from '../data';
import { CardEngine, DEFAULT_OPENING_DRAW_COUNT, createStarterDeck } from '../sim/cards';
import { DEFAULT_ARENA_MAP_ID, normalizeArenaMapId } from '../sim/combat';
import { SeededRng } from '../sim/core/rng';
import {
  MAX_WICK_SLOTS,
  type ArenaMapId,
  type Card,
  type WalkerId,
  type WickState,
} from '../sim/contracts';
import {
  DEFAULT_META_SETTINGS,
  INITIAL_UNLOCKED_WICKS,
  createDefaultMetaSave,
  createRunSessionSetup,
  formatUtcDateKey,
  generateDailyChallenge,
  type MetaSettings,
} from '../sim/meta';
import {
  buyAddCard,
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  buyTuneCardRank,
  canLeaveShop,
  createInitialShopPlayer,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  sellWeaponInShop,
  sellWickInShop,
  settleNightEndEconomy,
  skipCardPack,
  skipManualPack,
  toggleLockSlot,
} from '../sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../sim/shop/types';
import { CodexModalUI } from './CodexModalUI';
import type { CodexTabId } from './codexViewModel';
import { HandUI } from './HandUI';
import { HudUI } from './HudUI';
import { RunResultUI } from './RunResultUI';
import { ScoreAnimationUI } from './ScoreAnimationUI';
import { ScoringSandbox } from './ScoringSandbox';
import { SettingsModalUI } from './SettingsModalUI';
import { ShopUI } from './ShopUI';
import { WalkerSelectUI, type RunStartPayload } from './WalkerSelectUI';
import { WickBarUI } from './WickBarUI';
import {
  formatArenaMapName,
  type DailyChallengeViewInfo,
  type RunResultSummary,
} from './metaUiViewModel';
import { injectInkwickStyles } from './styles';
import {
  computeNight1TutorialGuidance,
  deriveWickPreviewStates,
  isNight1TutorialPairSatisfied,
  isNight1TutorialStraightSatisfied,
  type HandPreviewModel,
  type Night1TutorialProgress,
} from './viewModels';

export type PreviewStageMode = 'combat' | 'sandbox' | 'shop';

export type PreviewBuildPresetId =
  | 'default'
  | 'night1_tutorial'
  | 'frost_flush'
  | 'thunder_straight'
  | 'shadow_trips'
  | 'dual_fusion';

export interface PreviewStageOptions {
  readonly initialMode?: PreviewStageMode;
  readonly seed?: number;
  readonly walkerId?: WalkerId;
  /** 可选直接加载流派试玩预设（初夜教学 / 霜门同素 / 雷门顺子 / 影门三条 / 并蒂融合） */
  readonly initialPreset?: PreviewBuildPresetId;
  /** 严守 ART_UI_DIRECTION.md §7：开发工具条默认隐藏在 F 键后（default: false） */
  readonly showDevBarInitially?: boolean;
}

export interface CardsPreviewStageHandle {
  setMode(mode: PreviewStageMode): void;
  getMode(): PreviewStageMode;
  loadBuildPreset(presetId: PreviewBuildPresetId): void;
  toggleDevBar(force?: boolean): boolean;
  isDevBarVisible(): boolean;
  openWalkerModal(override?: { readonly unlockedDeckIds?: ReadonlySet<StarterDeckId> }): void;
  openCodexModal(initialTab?: CodexTabId): void;
  openSettingsModal(): void;
  openRunResultModal(victory?: boolean): void;
  destroy(): void;
}

/** 纯逻辑判断键盘事件是否应切换左下角开发工具条显隐（F 键，忽略输入框与组合修饰键） */
export function shouldToggleDevBarKey(ev: {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly targetTagName?: string | null;
}): boolean {
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return false;
  if (ev.key !== 'f' && ev.key !== 'F') return false;
  const tag = (ev.targetTagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  return true;
}

/**
 * 牌局组独立交互试玩与截图工作台（挂载于 `#ui-root`，绝不修改 `src/main.ts` 或 `index.html`）：
 * - `[实战出牌手感]`：真实 `CardEngine` 60fps 驱动（2.5s 自动摸牌、满手最旧牌燃尽倒计时、1–8 选牌、
 *   手牌上方完整预估分数、E/右键施放、手牌上方计分条 + 玩家头顶 0.8s 分级最终大字、宣纸 5 槽灯芯逐一点亮）
 * - `[计分沙盒]`：完整打开 `ScoringSandbox`，随时实验 40 灯芯排序与事件流水
 * - `[三栏夜市]`：完整接入 `shopEngine`，买武器合成/买灯芯/拖拽排序/加牌/焚化/封蜡后直接带回下一夜出战！
 * - 开发工具条默认隐藏，按 `F` 键或调用 `handle.toggleDevBar()` 切显隐
 */
export function mountCardsPreviewStage(
  container: HTMLElement,
  options: PreviewStageOptions = {},
): CardsPreviewStageHandle {
  injectInkwickStyles(container.ownerDocument);
  const doc = container.ownerDocument;
  const win = doc.defaultView;

  const baseSeed = options.seed ?? 20261127;
  let rng = new SeededRng(baseSeed);
  let mode: PreviewStageMode = options.initialMode ?? 'combat';
  let devBarVisible = options.showDevBarInitially === true;
  let currentLampRank = 1;
  let currentRunMode: 'standard' | 'daily' = 'standard';
  let currentDeckId: StarterDeckId = DEFAULT_STARTER_DECK_ID;
  let currentArenaMapId: ArenaMapId = DEFAULT_ARENA_MAP_ID;
  let currentSeedText = String(baseSeed);
  let runCounter = 0;

  const buildPreviewPlayer = (
    walkerId: WalkerId,
    blessedWickId?: string,
    starterDeckId?: StarterDeckId,
  ): ShopPlayerSnapshot => {
    const basePlayer = createInitialShopPlayer(walkerId, 115);
    const starterDeck: Card[] = starterDeckId
      ? createStarterDeck(starterDeckId)
      : basePlayer.deck.map((card, idx) => {
          if (idx === 6) return { ...card, seal: 'cinnabar' };
          if (idx === 16) return { ...card, seal: 'gold_wax' };
          if (idx === 26) return { ...card, seal: 'glaze' };
          if (idx === 31) return { ...card, seal: 'ink_seal' };
          return card;
        });

    const baseWicks: WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
    ];

    let wicks = baseWicks;
    if (blessedWickId && WICKS_BY_ID[blessedWickId]) {
      const def = WICKS_BY_ID[blessedWickId]!;
      const blessed: WickState = {
        id: def.id,
        sect: def.sect,
        secondarySect: def.secondarySect,
        stacks: 0,
      };
      wicks = [blessed, ...baseWicks.filter((w) => w.id !== def.id)].slice(0, MAX_WICK_SLOTS);
    }

    const starterWeapons = [
      { id: 'brush_edge' as const, tier: 1 as const, cooldownRemaining: 0 },
      { id: 'talisman_dart' as const, tier: 1 as const, cooldownRemaining: 0 },
    ].slice(0, basePlayer.maxWeaponSlots);

    return {
      ...basePlayer,
      deck: starterDeck,
      wicks,
      weapons: starterWeapons,
    };
  };

  const buildPresetSnapshot = (
    presetId: PreviewBuildPresetId,
  ): {
    readonly player: ShopPlayerSnapshot;
    readonly night: number;
    readonly seed: number;
    readonly openingDraw: number;
    readonly night1TutorialOpeningCardIds?: readonly string[];
  } => {
    if (presetId === 'night1_tutorial') {
      const setup = createRunSessionSetup({
        save: createDefaultMetaSave(),
        walkerId: 'lantern_bearer',
        lampTier: 1,
        seed: 202611301,
        tutorialOpening: true,
      });
      const initialInk = mode === 'shop' ? 48 : 0;
      const base = createInitialShopPlayer('lantern_bearer', initialInk);
      return {
        night: 1,
        seed: setup.runSeed,
        openingDraw: DEFAULT_OPENING_DRAW_COUNT,
        night1TutorialOpeningCardIds: setup.night1OpeningCardIds,
        player: {
          ...base,
          wicks: [],
          weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
        },
      };
    }

    if (presetId === 'frost_flush') {
      const base = createInitialShopPlayer('frost_wanderer', 145);
      const deck: Card[] = [
        ...Array.from({ length: 24 }, (_, i) => ({
          id: `pf_f_${i}`,
          element: 'frost' as const,
          rank: 4 + (i % 6),
          seal: i < 3 ? ('glaze' as const) : i < 5 ? ('cinnabar' as const) : ('none' as const),
        })),
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `pf_o_${i}`,
          element: i % 2 === 0 ? ('ember' as const) : ('shadow' as const),
          rank: 3 + (i % 6),
          seal: i === 0 ? ('ink_seal' as const) : ('none' as const),
        })),
      ];
      return {
        night: 6,
        seed: 202611291,
        openingDraw: 7,
        player: {
          ...base,
          deck,
          manualLevels: { ...base.manualLevels, flush: 4, straight_flush: 3 },
          wicks: [
            { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
            { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
            { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
            { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
            { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
          ],
          weapons: [
            { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
            { id: 'bronze_bell', tier: 2, cooldownRemaining: 0 },
          ],
        },
      };
    }

    if (presetId === 'thunder_straight') {
      const base = createInitialShopPlayer('thunder_disciple', 145);
      const deck: Card[] = [
        ...Array.from({ length: 24 }, (_, i) => ({
          id: `pt_t_${i}`,
          element: 'thunder' as const,
          rank: 2 + (i % 8),
          seal: i < 3 ? ('cinnabar' as const) : i < 5 ? ('gold_wax' as const) : ('none' as const),
        })),
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `pt_o_${i}`,
          element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
          rank: 3 + (i % 6),
          seal: 'none' as const,
        })),
      ];
      return {
        night: 6,
        seed: 202611292,
        openingDraw: 7,
        player: {
          ...base,
          deck,
          manualLevels: { ...base.manualLevels, straight: 4, straight_flush: 3 },
          wicks: [
            { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
            { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
            { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
            { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
            { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
          ],
          weapons: [
            { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
            { id: 'bronze_bell', tier: 2, cooldownRemaining: 0 },
          ],
        },
      };
    }

    if (presetId === 'shadow_trips') {
      const base = createInitialShopPlayer('faceless_actor', 145);
      const targetRanks = [2, 3, 7, 8];
      const deck: Card[] = [
        ...Array.from({ length: 24 }, (_, i) => ({
          id: `ps_s_${i}`,
          element: 'shadow' as const,
          rank: targetRanks[i % targetRanks.length]!,
          seal: i < 3 ? ('cinnabar' as const) : i < 5 ? ('glaze' as const) : ('none' as const),
        })),
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `ps_o_${i}`,
          element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
          rank: targetRanks[i % targetRanks.length]!,
          seal: 'none' as const,
        })),
      ];
      return {
        night: 6,
        seed: 202611293,
        openingDraw: 7,
        player: {
          ...base,
          deck,
          manualLevels: { ...base.manualLevels, three_of_a_kind: 4, full_house: 4 },
          wicks: [
            { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
            { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
            { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
            { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
            { id: 'wick_faceless_wick', sect: 'shadow', stacks: 4 },
          ],
          weapons: [
            { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
            { id: 'paper_umbrella', tier: 2, cooldownRemaining: 0 },
          ],
        },
      };
    }

    if (presetId === 'dual_fusion') {
      const base = createInitialShopPlayer('lantern_bearer', 145);
      const deck: Card[] = Array.from({ length: 36 }, (_, i) => ({
        id: `pd_ef_${i}`,
        element: i % 2 === 0 ? ('ember' as const) : ('frost' as const),
        rank: 4 + (Math.floor(i / 2) % 6),
        seal: i < 3 ? ('cinnabar' as const) : i === 4 ? ('gold_wax' as const) : ('none' as const),
      }));
      return {
        night: 6,
        seed: 202611295,
        openingDraw: 7,
        player: {
          ...base,
          deck,
          manualLevels: { ...base.manualLevels, two_pair: 4, full_house: 4 },
          wicks: [
            { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
            { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
            { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
            { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
            { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
          ],
          weapons: [
            { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
            { id: 'lantern_flame', tier: 3, cooldownRemaining: 0 },
            { id: 'talisman_dart', tier: 4, cooldownRemaining: 0 },
            { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 },
          ],
          ownedItemIds: [
            'celestial_script_casket',
            'jade_heart_pitcher',
            'jade_dice',
            'bamboo_sandals',
            'bamboo_sandals',
          ],
        },
      };
    }

    return {
      night: 1,
      seed: baseSeed,
      openingDraw: DEFAULT_OPENING_DRAW_COUNT,
      player: buildPreviewPlayer(options.walkerId ?? 'lantern_bearer'),
    };
  };

  let player: ShopPlayerSnapshot = buildPreviewPlayer(options.walkerId ?? 'lantern_bearer');

  let night = 1;
  let simTick = 0;
  let remainingSeconds = 45;
  let hp = player.stats.maxHp;
  let kills = 0;
  let dashCharges = 2;
  let dashRefillTimer = 0;
  const DASH_REFILL_SEC = 1.2;
  let tutorialActive = false;
  let tutorialProgress: Night1TutorialProgress = { pairCast: false, straightCast: false };

  const createPreviewCardEngine = (
    targetPlayer: ShopPlayerSnapshot,
    targetRng: SeededRng,
    openingDrawCount: number = DEFAULT_OPENING_DRAW_COUNT,
    night1TutorialOpeningCardIds?: readonly string[],
  ): CardEngine => {
    const engine = new CardEngine({
      deck: targetPlayer.deck,
      rng: targetRng,
      config: { maxHandSize: targetPlayer.stats.handLimit },
      walkerId: targetPlayer.walkerId,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      ...(night1TutorialOpeningCardIds && night1TutorialOpeningCardIds.length > 0
        ? { night1TutorialOpeningCardIds }
        : {}),
    });
    engine.setEquippedWicks(targetPlayer.wicks);
    engine.drawCards(openingDrawCount, targetPlayer.stats.handLimit, targetRng);
    return engine;
  };

  let cardEngine = createPreviewCardEngine(player, rng);
  let shopState: ShopState = openNightShop(night, player, [], rng, { wickPoolMode: 'full' });
  let shopOpenedForNight = night;
  let economySettledForNight = options.initialMode === 'shop' ? night : 0;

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

  const walkerModalLayer = doc.createElement('div');
  walkerModalLayer.className = 'iw-layer';
  walkerModalLayer.style.display = 'none';
  walkerModalLayer.style.zIndex = '68';

  const codexLayer = doc.createElement('div');
  codexLayer.className = 'iw-layer';

  const settingsLayer = doc.createElement('div');
  settingsLayer.className = 'iw-layer';

  const resultModalLayer = doc.createElement('div');
  resultModalLayer.className = 'iw-layer';
  resultModalLayer.style.display = 'none';
  resultModalLayer.style.zIndex = '70';

  layer.append(
    combatLayer,
    shopLayer,
    sandboxLayer,
    walkerModalLayer,
    codexLayer,
    settingsLayer,
    resultModalLayer,
  );
  container.appendChild(layer);

  // 战斗 UI 实例
  const hud = new HudUI({
    onOpenCodex: () => openCodexModal('elements'),
    onOpenSettings: () => openSettingsModal(),
  });
  const wickBar = new WickBarUI();
  const scoreAnim = new ScoreAnimationUI();
  let latestCombatPreview: HandPreviewModel | null = null;
  let lastSyncedPreviewWicksRef: readonly WickState[] | null = null;
  const syncPreviewWickBar = (): void => {
    lastSyncedPreviewWicksRef = player.wicks;
    wickBar.setPreviewStates(deriveWickPreviewStates(player.wicks, latestCombatPreview));
  };
  const handUI = new HandUI({
    onPreviewChange: (preview) => {
      latestCombatPreview = preview;
      syncPreviewWickBar();
    },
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
      if (!breakdown) return false;

      // 同步牌局结算副作用：灯芯成长层数、墨滴变化、琉璃碎裂移除与墨封补摸
      const syncedWicks = cardEngine.getEquippedWicks().map((w) => ({ ...w }));
      const shattered =
        breakdown.shatteredCardIds.length > 0 ? new Set(breakdown.shatteredCardIds) : null;
      player = {
        ...player,
        wicks: syncedWicks,
        inkDrops: Math.max(0, player.inkDrops + breakdown.inkDropDelta),
        deck: shattered ? player.deck.filter((c) => !shattered.has(c.id)) : player.deck,
      };
      if (breakdown.bonusDrawCount > 0) {
        cardEngine.drawCards(breakdown.bonusDrawCount, player.stats.handLimit, rng);
      }

      if (tutorialActive && night === 1) {
        if (isNight1TutorialPairSatisfied(breakdown.handType)) {
          tutorialProgress = { ...tutorialProgress, pairCast: true };
        } else if (isNight1TutorialStraightSatisfied(breakdown.handType)) {
          tutorialProgress = { ...tutorialProgress, straightCast: true };
        }
      }

      // 先刷新战斗 UI（确保灯芯成长层数已重绘进 WickBarUI），再播放计分动画与灯芯脉冲，防止重绘清空脉冲计时器
      syncCombatUI();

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
        placement: 'above-hand',
        callbacks: {
          onStepTick: (frame) => {
            if (frame.wickSlotIndex !== null) {
              wickBar.pulseSlot(frame.wickSlotIndex, frame.badgeText, frame.tone);
            }
          },
        },
      });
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
    onOpenCodex: () => openCodexModal('elements'),
    onOpenSettings: () => openSettingsModal(),
    onBuySlot: (slotIndex) => {
      const res = buyShelfItem(shopState, player, slotIndex, rng, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      shopUI.setToast(
        res.ok
          ? res.mergedToTier
            ? `购买「${res.purchased.name}」并合成升阶至 T${res.mergedToTier}！`
            : `已购入「${res.purchased.name}」`
          : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onToggleLock: (slotIndex) => {
      shopState = toggleLockSlot(shopState, slotIndex);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onReroll: () => {
      const res = rerollShop(shopState, player, rng, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已刷新货架（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onPickPackCard: (choiceIdx) => {
      const res = pickCardFromPack(shopState, player, choiceIdx);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已将新符牌收入牌组` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onSkipPack: () => {
      const res = skipCardPack(shopState, player);
      shopState = res.state;
      player = res.player;
      shopUI.setToast('已跳过符牌包，保持精简牌组');
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onPickManual: (choiceIdx) => {
      const res = pickManualFromPack(shopState, player, choiceIdx);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(
        res.ok
          ? `已研习「${HAND_BASE_STATS[res.handType].manualName}」：${HAND_BASE_STATS[res.handType].name} 升至 Lv.${res.newLevel}！`
          : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onSkipManual: () => {
      const res = skipManualPack(shopState, player);
      shopState = res.state;
      player = res.player;
      shopUI.setToast('已跳过当前秘籍卷轴');
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onAddCard: () => {
      const res = buyAddCard(shopState, player, rng);
      shopState = res.state;
      player = res.player;
      const addedLabel = res.ok
        ? `${ELEMENT_META[res.addedCard.element].name} ${res.addedCard.rank}`
        : '';
      shopUI.setToast(
        res.ok ? `已购入新符牌「${addedLabel}」（消耗 ${res.cost} 墨）` : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onIncinerateCard: (cardId) => {
      const res = buyIncinerateCard(shopState, player, cardId);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已焚化移除 1 张符牌（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onApplySeal: (cardId, seal) => {
      const res = buyApplyWaxSeal(shopState, player, cardId, seal);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `封蜡成功（消耗 ${res.cost} 墨）` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onDyeCard: (cardId, targetElement) => {
      const res = buyDyeCardElement(shopState, player, cardId, targetElement);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(
        res.ok
          ? `已染墨为「${ELEMENT_META[res.updatedCard.element].name}${res.updatedCard.rank}」（消耗 ${res.cost} 墨）`
          : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onTuneCardRank: (cardId, delta) => {
      const res = buyTuneCardRank(shopState, player, cardId, delta);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(
        res.ok
          ? `已调点为「${ELEMENT_META[res.updatedCard.element].name}${res.updatedCard.rank}」（消耗 ${res.cost} 墨）`
          : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onDuplicateCard: (cardId) => {
      const res = buyDuplicateCard(shopState, player, cardId, rng);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(
        res.ok
          ? `已拓印「${ELEMENT_META[res.duplicatedCard.element].name}${res.duplicatedCard.rank}」入牌组（消耗 ${res.cost} 墨）`
          : res.reason,
      );
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onReorderWicks: (from, to) => {
      const res = reorderWicks(player, from, to);
      player = res.player;
      shopUI.setToast(res.ok ? `已调换灯芯顺位 #${from + 1} ↔ #${to + 1}` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onSellWick: (slotIndex) => {
      const res = sellWickInShop(shopState, player, slotIndex, { wickPoolMode: 'full' });
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已售出灯芯，返还 +${res.refund} 墨` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onSellWeapon: (slotIndex) => {
      const res = sellWeaponInShop(shopState, player, slotIndex);
      shopState = res.state;
      player = res.player;
      shopUI.setToast(res.ok ? `已售出兵刃，返还 +${res.refund} 墨` : res.reason);
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    },
    onNextNight: () => {
      if (!canLeaveShop(shopState)) {
        shopUI.setToast(
          shopState.pendingManualPack !== null
            ? '请先完成或跳过当前秘籍卷轴选择'
            : '请先完成或跳过当前符牌包选择',
        );
        return;
      }
      // 严格对齐实机 CombatSim.completeNight()：夜末利息/商灯/无面伶结算已于进店前完成，离店出战绝不再二次结算
      night = Math.min(20, night + 1);
      if (night > 1) {
        tutorialActive = false;
      }
      remainingSeconds = 45;
      hp = player.stats.maxHp;
      cardEngine.setEquippedWicks(player.wicks);
      cardEngine.resetForNight(player.deck, rng, {
        maxHandSize: player.stats.handLimit,
      });
      cardEngine.drawCards(DEFAULT_OPENING_DRAW_COUNT, player.stats.handLimit, rng);
      setMode('combat');
    },
  });
  shopUI.mount(shopLayer);

  // 局外三大便携浮窗：行者/灯阶/每日挑战、墨烛图鉴、音效与无障碍设置
  const dailyCfg = generateDailyChallenge(formatUtcDateKey(new Date()));
  const dailyViewInfo: DailyChallengeViewInfo = {
    dateUtc: dailyCfg.dateKey,
    seed: String(dailyCfg.runSeed),
    walkerId: dailyCfg.walkerId,
    lampRank: dailyCfg.lampTier,
    blessedWickId: dailyCfg.blessingWickId,
    anomalyTitle: dailyCfg.anomaly.name,
    anomalyDescription: dailyCfg.anomaly.description,
    attemptedToday: false,
    clearedToday: false,
    firstRunScore: null,
    bestScore: null,
  };

  const previewUnlockedWalkers = new Set<WalkerId>([
    'lantern_bearer',
    'book_burner',
    'frost_wanderer',
    'thunder_disciple',
  ]);
  const previewUnlockedDecks = new Set<StarterDeckId>(['standard_40', 'wax_sealed_32']);
  const previewHighestLampByWalker: Partial<Record<WalkerId, number>> = {
    lantern_bearer: 9,
    book_burner: 4,
    frost_wanderer: 3,
    thunder_disciple: 2,
  };

  let walkerModalOpen = false;
  let resultModalOpen = false;
  let metaSettings: MetaSettings = { ...DEFAULT_META_SETTINGS };

  const walkerSelectUI = new WalkerSelectUI({
    onStartRun: (payload) => applyRunStart(payload),
    onOpenCodex: () => openCodexModal(),
    onOpenSettings: () => openSettingsModal(),
    onClose: () => closeWalkerModal(),
  });
  walkerSelectUI.mount(walkerModalLayer);

  const runResultUI = new RunResultUI({
    onPlayAgain: () => closeRunResultModal(),
    onReturnToWalkerSelect: () => {
      closeRunResultModal();
      openWalkerModal();
    },
    onOpenCodex: (tab) => {
      closeRunResultModal();
      openCodexModal(tab ?? 'achievements');
    },
  });
  runResultUI.mount(resultModalLayer);

  const codexUI = new CodexModalUI({
    onClose: () => {
      syncModalButtons();
      syncCombatUI();
    },
  });
  codexUI.mount(codexLayer);

  const settingsUI = new SettingsModalUI(metaSettings, {
    onChange: (next) => {
      metaSettings = next;
    },
    onClose: () => {
      syncModalButtons();
      syncCombatUI();
    },
  });
  settingsUI.mount(settingsLayer);

  function isAnyModalOpen(): boolean {
    return walkerModalOpen || resultModalOpen || codexUI.isOpen() || settingsUI.isOpen();
  }

  function closeWalkerModal(): void {
    if (!walkerModalOpen) return;
    walkerModalOpen = false;
    walkerModalLayer.style.display = 'none';
    syncModalButtons();
    syncCombatUI();
  }

  function closeRunResultModal(): void {
    if (!resultModalOpen) return;
    resultModalOpen = false;
    resultModalLayer.style.display = 'none';
    syncModalButtons();
    syncCombatUI();
  }

  function closeAllModals(): void {
    if (walkerModalOpen) {
      walkerModalOpen = false;
      walkerModalLayer.style.display = 'none';
    }
    if (resultModalOpen) {
      resultModalOpen = false;
      resultModalLayer.style.display = 'none';
    }
    if (codexUI.isOpen()) {
      codexUI.close();
    }
    if (settingsUI.isOpen()) {
      settingsUI.close();
    }
    syncModalButtons();
  }

  function openRunResultModal(victory = true): void {
    if (resultModalOpen) {
      closeRunResultModal();
      return;
    }
    if (walkerModalOpen) {
      walkerModalOpen = false;
      walkerModalLayer.style.display = 'none';
    }
    if (codexUI.isOpen()) codexUI.close();
    if (settingsUI.isOpen()) settingsUI.close();
    resultModalOpen = true;
    resultModalLayer.style.display = '';
    const reachedNight = victory ? 20 : Math.max(5, night);
    const summary: RunResultSummary = {
      victory,
      reachedNight,
      walkerId: player.walkerId,
      arenaMapId: currentArenaMapId,
      lampRank: currentLampRank,
      seed: currentSeedText,
      isDailyChallenge: currentRunMode === 'daily',
      durationSeconds: victory ? 1542 : 418,
      totalCasts: victory ? 168 : 42,
      cardsDrawn: victory ? 240 : 68,
      cardsBurnedOut: victory ? 18 : 6,
      highestSingleScore: victory ? 386400 : 28400,
      totalKills: Math.max(kills, victory ? 2480 : 412),
      wicks: player.wicks,
      weapons: player.weapons,
      ownedItemIds: player.ownedItemIds,
      manualLevels: player.manualLevels,
      unlockedAchievementIds: victory
        ? ['ach_first_fusion', 'ach_survive_night_5', 'ach_defeat_night_7_boss', 'ach_score_100k']
        : [],
      lifetimeStats: victory
        ? { totalFrozenEnemies: 84, totalFusionsTriggered: 6, highestSingleScore: 386400 }
        : { totalFrozenEnemies: 64, totalFusionsTriggered: 0, highestSingleScore: 28400 },
      runAchievementProgress: victory
        ? {
            nightsCleared: 20,
            emberPrimaryCasts: 12,
            fusionsTriggered: 4,
            maxThunderChain: 5,
            straightCasts: 6,
            critsTriggered: 62,
          }
        : {
            nightsCleared: 4,
            emberPrimaryCasts: 11,
            fusionsTriggered: 0,
            maxThunderChain: 4,
            straightCasts: 4,
            critsTriggered: 26,
          },
      newUnlocks: victory
        ? [
            {
              kind: 'achievement',
              id: 'ach_clear_night_20',
              name: '破晓长明',
              description: '活过第 20 夜击败墨海之主',
            },
            {
              kind: 'walker',
              id: 'gambler',
              name: '赌客',
              description: '解锁第六位行者：每夜随机获得 1 枚临时灯芯',
            },
          ]
        : [],
    };
    runResultUI.update(summary);
    syncModalButtons();
    syncCombatUI();
  }

  function openWalkerModal(override?: { readonly unlockedDeckIds?: ReadonlySet<StarterDeckId> }): void {
    if (walkerModalOpen && !override) {
      closeWalkerModal();
      return;
    }
    if (resultModalOpen) {
      resultModalOpen = false;
      resultModalLayer.style.display = 'none';
    }
    if (codexUI.isOpen()) codexUI.close();
    if (settingsUI.isOpen()) settingsUI.close();
    walkerModalOpen = true;
    walkerModalLayer.style.display = '';
    walkerSelectUI.update({
      unlockedWalkerIds: previewUnlockedWalkers,
      unlockedDeckIds: override?.unlockedDeckIds ?? previewUnlockedDecks,
      highestClearedLampByWalker: previewHighestLampByWalker,
      dailyChallenge: dailyViewInfo,
      initialWalkerId: player.walkerId,
      initialDeckId: currentDeckId,
      initialArenaMapId: currentArenaMapId,
      initialMode: currentRunMode,
      initialLampRank: currentLampRank,
      initialSeed: currentSeedText,
    });
    syncModalButtons();
    syncCombatUI();
  }

  function openCodexModal(initialTab?: CodexTabId): void {
    if (codexUI.isOpen() && !initialTab) {
      codexUI.close();
      return;
    }
    if (walkerModalOpen) {
      walkerModalOpen = false;
      walkerModalLayer.style.display = 'none';
    }
    if (resultModalOpen) {
      resultModalOpen = false;
      resultModalLayer.style.display = 'none';
    }
    if (settingsUI.isOpen()) settingsUI.close();
    const unlockedSet = new Set<string>([
      ...INITIAL_UNLOCKED_WICKS,
      ...player.wicks.map((w) => w.id),
    ]);
    codexUI.update({
      manualLevels: player.manualLevels,
      unlockedWickIds: unlockedSet,
      unlockedAchievementIds: new Set<string>([
        'ach_first_fusion',
        'ach_survive_night_5',
        'ach_cast_15_ember_hands',
        'ach_thunder_chain_6',
        'ach_defeat_night_7_boss',
        'ach_4_sects_win_night',
        'ach_clear_night_20',
      ]),
      lifetimeStats: {
        totalRuns: 28,
        totalVictories: 15,
        totalNightsCleared: 368,
        totalKills: 24680,
        totalFrozenEnemies: 68,
        totalCardsCast: 2940,
        totalFusionsTriggered: 42,
        totalCardsBurned: 136,
        highestSingleScore: 84200,
        highestNightReached: 20,
      },
      highestClearedLampByWalker: {
        lantern_bearer: 9,
        book_burner: 4,
        thunder_disciple: 2,
      },
    });
    codexUI.open(initialTab);
    syncModalButtons();
    syncCombatUI();
  }

  function openSettingsModal(): void {
    if (settingsUI.isOpen()) {
      settingsUI.close();
      return;
    }
    if (walkerModalOpen) {
      walkerModalOpen = false;
      walkerModalLayer.style.display = 'none';
    }
    if (resultModalOpen) {
      resultModalOpen = false;
      resultModalLayer.style.display = 'none';
    }
    if (codexUI.isOpen()) codexUI.close();
    settingsUI.open();
    syncModalButtons();
    syncCombatUI();
  }

  function applyRunStart(payload: RunStartPayload): void {
    currentRunMode = payload.mode;
    currentLampRank = payload.lampRank;
    const effectiveDeckId: StarterDeckId =
      payload.mode === 'daily'
        ? DEFAULT_STARTER_DECK_ID
        : (payload.starterDeckId ?? DEFAULT_STARTER_DECK_ID);
    currentDeckId = effectiveDeckId;
    const effectiveArenaMapId: ArenaMapId =
      payload.mode === 'daily'
        ? DEFAULT_ARENA_MAP_ID
        : normalizeArenaMapId(payload.arenaMapId);
    currentArenaMapId = effectiveArenaMapId;
    const effectiveSeed =
      payload.customSeed ??
      (payload.mode === 'daily'
        ? String(dailyCfg.runSeed)
        : String(baseSeed + ++runCounter * 997));
    currentSeedText = effectiveSeed;

    rng = new SeededRng(effectiveSeed);
    player = buildPreviewPlayer(
      payload.walkerId,
      payload.mode === 'daily' ? dailyCfg.blessingWickId : undefined,
      effectiveDeckId,
    );
    night = 1;
    simTick = 0;
    remainingSeconds = 45;
    hp = player.stats.maxHp;
    kills = 0;
    dashCharges = 2;
    dashRefillTimer = 0;
    tutorialActive = false;
    tutorialProgress = { pairCast: false, straightCast: false };

    cardEngine = createPreviewCardEngine(player, rng);
    shopState = openNightShop(night, player, [], rng, { wickPoolMode: 'full' });
    shopOpenedForNight = night;
    economySettledForNight = mode === 'shop' ? night : 0;

    avatarEl.textContent = WALKERS_BY_ID[payload.walkerId].name.slice(0, 1);
    handUI.clearSelection();
    scoreAnim.clear();

    const walkerName = WALKERS_BY_ID[payload.walkerId].name;
    const deckSuffix =
      effectiveDeckId !== DEFAULT_STARTER_DECK_ID
        ? ` · ${STARTER_DECKS_BY_ID[effectiveDeckId].name}`
        : '';
    const mapSuffix =
      effectiveArenaMapId !== DEFAULT_ARENA_MAP_ID
        ? ` · ${formatArenaMapName(effectiveArenaMapId)}`
        : '';
    const modeSuffix = payload.mode === 'daily' ? ' · 每日挑战' : '';
    shopUI.setToast(
      `已启程「${walkerName}」${deckSuffix}${mapSuffix} · 灯阶 ${payload.lampRank}${modeSuffix}`,
    );

    closeWalkerModal();
    if (mode === 'shop') {
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    } else {
      syncCombatUI();
    }
  }

  // 左下角迷你试玩工作台控制条（§7：默认隐藏在 F 键后，按 F 键显隐；显出时同步浅色宣纸墨线风）
  const switcher = doc.createElement('div');
  switcher.className = 'iw-paper-panel iw-preview-switcher';
  switcher.style.display = devBarVisible ? '' : 'none';

  function toggleDevBar(force?: boolean): boolean {
    const next = force ?? !devBarVisible;
    devBarVisible = next;
    switcher.style.display = devBarVisible ? '' : 'none';
    return devBarVisible;
  }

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

  const dividerEl = doc.createElement('div');
  dividerEl.className = 'iw-preview-switcher-divider';

  const modalRow = doc.createElement('div');
  modalRow.className = 'iw-preview-switcher-row';

  const walkerModalBtn = doc.createElement('button');
  walkerModalBtn.type = 'button';
  walkerModalBtn.className = 'iw-btn-ghost';
  walkerModalBtn.textContent = '行者';
  walkerModalBtn.title = '行者、灯阶 1–10 与每日挑战';
  walkerModalBtn.addEventListener('click', () => openWalkerModal());

  const codexModalBtn = doc.createElement('button');
  codexModalBtn.type = 'button';
  codexModalBtn.className = 'iw-btn-ghost';
  codexModalBtn.textContent = '图鉴';
  codexModalBtn.title = '牌型、融合、门派、蜡封与 40 灯芯速查';
  codexModalBtn.addEventListener('click', () => openCodexModal());

  const settingsModalBtn = doc.createElement('button');
  settingsModalBtn.type = 'button';
  settingsModalBtn.className = 'iw-btn-ghost';
  settingsModalBtn.textContent = '设置';
  settingsModalBtn.title = '音效、无障碍与键鼠速查';
  settingsModalBtn.addEventListener('click', () => openSettingsModal());

  const resultModalBtn = doc.createElement('button');
  resultModalBtn.type = 'button';
  resultModalBtn.className = 'iw-btn-ghost';
  resultModalBtn.textContent = '结算';
  resultModalBtn.title = '预览通关/陨落构筑复盘卷轴';
  resultModalBtn.addEventListener('click', () => openRunResultModal(true));

  modalRow.append(walkerModalBtn, codexModalBtn, settingsModalBtn, resultModalBtn);

  function syncSwitcherLayout(): void {
    const compact = mode !== 'combat' || isAnyModalOpen();
    simRow.style.display = compact ? 'none' : 'flex';
    switcher.classList.toggle('is-compact', compact);
  }

  function syncModalButtons(): void {
    walkerModalBtn.classList.toggle('is-active', walkerModalOpen);
    codexModalBtn.classList.toggle('is-active', codexUI.isOpen());
    settingsModalBtn.classList.toggle('is-active', settingsUI.isOpen());
    resultModalBtn.classList.toggle('is-active', resultModalOpen);
    syncSwitcherLayout();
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

  const presetDefs: readonly [PreviewBuildPresetId, string][] = [
    ['night1_tutorial', '初夜教学'],
    ['frost_flush', '霜同素'],
    ['thunder_straight', '雷顺子'],
    ['shadow_trips', '影三条'],
    ['dual_fusion', '并蒂爆'],
  ];
  for (const [pid, label] of presetDefs) {
    const pBtn = doc.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'iw-btn-ghost';
    pBtn.textContent = label;
    pBtn.addEventListener('click', () => loadBuildPreset(pid));
    simRow.appendChild(pBtn);
  }

  simRow.append(dashBtn, drawBtn, killBtn);
  switcher.append(modeRow, dividerEl, modalRow, simRow);
  layer.appendChild(switcher);

  function loadBuildPreset(presetId: PreviewBuildPresetId): void {
    const snap = buildPresetSnapshot(presetId);
    rng = new SeededRng(snap.seed);
    player = snap.player;
    night = snap.night;
    remainingSeconds = 45;
    hp = player.stats.maxHp;
    kills = presetId === 'default' || presetId === 'night1_tutorial' ? 0 : 88;
    dashCharges = 2;
    dashRefillTimer = 0;
    tutorialActive = presetId === 'night1_tutorial';
    tutorialProgress = { pairCast: false, straightCast: false };
    cardEngine = createPreviewCardEngine(
      player,
      rng,
      snap.openingDraw,
      snap.night1TutorialOpeningCardIds,
    );
    shopState = openNightShop(night, player, [], rng, { wickPoolMode: 'full' });
    shopOpenedForNight = night;
    economySettledForNight = mode === 'shop' ? night : 0;
    avatarEl.textContent = WALKERS_BY_ID[player.walkerId].name.slice(0, 1);
    handUI.clearSelection();
    scoreAnim.clear();
    syncCombatUI();
    if (mode === 'shop') {
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    }
  }

  function triggerDash(): void {
    if (mode !== 'combat' || isAnyModalOpen() || dashCharges <= 0) return;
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
      weapons: player.weapons,
      ownedItemIds: player.ownedItemIds,
      manualLevels: player.manualLevels,
      stats: player.stats,
      showCornerHud: true,
      interactive: mode === 'combat' && !isAnyModalOpen(),
    });
    wickBar.update({
      wicks: player.wicks,
      reorderEnabled: false,
    });
    const passiveMods = cardEngine.getPassiveRuleModifiers();
    handUI.update({
      hand: cardEngine.getHand(),
      handLimit: Math.min(
        PLAYER_STAT_BOUNDS.maxHandLimit,
        Math.max(1, player.stats.handLimit + passiveMods.maxHandSizeDelta),
      ),
      drawPileCount: cardEngine.getDrawPileCount(),
      discardPileCount: cardEngine.getDiscardPileCount(),
      drawProgress: cardEngine.getDrawProgress(),
      castCooldownRemaining: cardEngine.getCastCooldownRemaining(),
      castCooldownTotal: passiveMods.effectiveCastCooldown,
      wicks: player.wicks,
      manualLevels: player.manualLevels,
      walkerId: player.walkerId,
      inkDrops: player.inkDrops,
      burnedThisNight: cardEngine.getState().burnedCountThisNight,
      dashesRecently: cardEngine.getDashesRecently(),
      deckCards: player.deck,
      nightNumber: night,
      isBossNight: night === 7 || night === 14 || night === 20,
      tutorialGuidance:
        tutorialActive && night === 1
          ? computeNight1TutorialGuidance(cardEngine.getHand(), tutorialProgress)
          : null,
      interactive: mode === 'combat' && !isAnyModalOpen(),
    });
    if (player.wicks !== lastSyncedPreviewWicksRef) {
      syncPreviewWickBar();
    }
  }

  function setMode(nextMode: PreviewStageMode): void {
    closeAllModals();
    mode = nextMode;
    for (const [m, btn] of modeButtons.entries()) {
      btn.classList.toggle('is-active', m === mode);
    }

    combatLayer.style.display = mode === 'combat' ? '' : 'none';
    shopLayer.style.display = mode === 'shop' ? '' : 'none';
    syncSwitcherLayout();

    if (mode === 'sandbox') {
      sandbox.open();
    } else if (sandbox.isOpen()) {
      // 静默关闭沙盒，避免触发 onClose 把刚点选的「三栏夜市」重置回 combat！
      sandbox.close({ silent: true });
    }

    if (mode === 'shop') {
      if (economySettledForNight !== night) {
        const settlement = settleNightEndEconomy(
          player.inkDrops,
          night,
          player.walkerId,
          player.wicks,
        );
        player = { ...player, inkDrops: settlement.inkAfter };
        economySettledForNight = night;
        const settledParts: string[] = [];
        if (settlement.interestEarned > 0) settledParts.push(`利息 +${settlement.interestEarned}`);
        if (settlement.wickBonusInk > 0) settledParts.push(`商灯 +${settlement.wickBonusInk}`);
        if (settlement.walkerInkLoss > 0) settledParts.push(`无面伶失 -${settlement.walkerInkLoss}`);
        if (settledParts.length > 0) {
          shopUI.setToast(`第 ${night} 夜战后结算入账：${settledParts.join(' · ')}`);
        }
      }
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
      shopUI.update(shopState, player, {
        showFirstShopGuide: tutorialActive && night === 1,
      });
    }

    if (mode === 'combat') {
      cardEngine.setEquippedWicks(player.wicks);
      syncCombatUI();
    }
  }

  // F 键显隐开发工具条 / Space 快捷冲刺测试 / Esc 关闭行者浮窗
  const keyHandler = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      shouldToggleDevBarKey({
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        targetTagName: target?.tagName ?? null,
      })
    ) {
      e.preventDefault();
      toggleDevBar();
      return;
    }
    if (e.key === 'Escape' && resultModalOpen && !codexUI.isOpen() && !settingsUI.isOpen()) {
      e.preventDefault();
      closeRunResultModal();
      return;
    }
    if (e.key === 'Escape' && walkerModalOpen && !codexUI.isOpen() && !settingsUI.isOpen()) {
      e.preventDefault();
      closeWalkerModal();
      return;
    }
    if (e.code === 'Space' && mode === 'combat' && !isAnyModalOpen()) {
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      e.preventDefault();
      triggerDash();
    }
  };
  win?.addEventListener('keydown', keyHandler);

  // 60fps 实时模拟循环（驱动自动摸牌、满手燃尽、冷却与冲刺回充；打开浮窗时自动暂停）
  let rafId = 0;
  let lastTs = 0;
  let destroyed = false;

  const tickLoop = (ts: number) => {
    if (destroyed) return;
    const dt = lastTs === 0 ? 0.016 : Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    if (mode === 'combat' && !isAnyModalOpen()) {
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

  const resolveUrlPreset = (): PreviewBuildPresetId | null => {
    if (!win?.location?.search) return null;
    try {
      const raw = new URLSearchParams(win.location.search).get('preset')?.trim();
      if (
        raw === 'night1_tutorial' ||
        raw === 'frost_flush' ||
        raw === 'thunder_straight' ||
        raw === 'shadow_trips' ||
        raw === 'dual_fusion'
      ) {
        return raw;
      }
    } catch {
      return null;
    }
    return null;
  };

  const initialPreset = options.initialPreset ?? resolveUrlPreset();
  if (initialPreset && initialPreset !== 'default') {
    loadBuildPreset(initialPreset);
  }

  setMode(mode);
  if (win) {
    rafId = win.requestAnimationFrame(tickLoop);
  }

  type PreviewWindow = Window & { __inkwickPreview?: CardsPreviewStageHandle };
  const handle: CardsPreviewStageHandle = {
    setMode,
    getMode: () => mode,
    loadBuildPreset,
    toggleDevBar,
    isDevBarVisible: () => devBarVisible,
    openWalkerModal,
    openCodexModal,
    openSettingsModal,
    openRunResultModal,
    destroy: () => {
      destroyed = true;
      if (win) {
        win.cancelAnimationFrame(rafId);
        win.removeEventListener('keydown', keyHandler);
        const pw = win as PreviewWindow;
        if (pw.__inkwickPreview === handle) {
          delete pw.__inkwickPreview;
        }
      }
      walkerSelectUI.destroy();
      runResultUI.destroy();
      codexUI.destroy();
      settingsUI.destroy();
      hud.destroy();
      wickBar.destroy();
      scoreAnim.destroy();
      handUI.destroy();
      sandbox.destroy();
      shopUI.destroy();
      layer.remove();
    },
  };

  if (win) {
    (win as PreviewWindow).__inkwickPreview = handle;
  }

  return handle;
}
