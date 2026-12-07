import { describe, expect, it, vi } from 'vitest';
import {
  BASE_PLAYER_STATS,
  CARD_PACK_CATALOG,
  HAND_BASE_STATS,
  MANUAL_PACK_CATALOG,
  MAX_MANUAL_LEVEL,
  SECTS,
  SHOP_ITEMS_BY_ID,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  WICKS,
  WICKS_BY_ID,
  applyStatModifiers,
  deriveWickSynergyTag,
} from '../../src/data';
import { collectHandEvalOptions, evaluateHand } from '../../src/sim/cards/handEvaluator';
import { scoreHand } from '../../src/sim/cards/scoring';
import { SeededRng } from '../../src/sim/core/rng';
import {
  HAND_TYPES_ASCENDING,
  type Card,
  type HandType,
  type ManualLevelMap,
  type PlayerStats,
  type WeaponTier,
  type WickState,
} from '../../src/sim/contracts';
import {
  analyzeHeavyRankCandidates,
  analyzeStraightScrollWindows,
  buyShelfItem,
  createInitialShopPlayer,
  getCurrentRerollPrice,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  sellWickInShop,
  syncShopPriceMult,
  tryAddOrMergeWeapon,
} from '../../src/sim/shop/shopEngine';
import { META_SAVE_KEY } from '../../src/sim/meta';
import type { ShopPlayerSnapshot, ShopState } from '../../src/sim/shop/types';
import { ShopUI } from '../../src/ui/ShopUI';
import { SANDBOX_PRESETS } from '../../src/ui/ScoringSandbox';
import {
  WEAPON_TIER_ACCENT,
  WEAPON_TIER_RARITY,
  analyzeWickOrderOptimization,
  applyWickOrderMoves,
  buildCardPackChoicesViewModel,
  buildDeckBuildGroupsView,
  buildDeckOverviewViewModel,
  buildDeckRankDistributionView,
  buildFirstShopMechanicTips,
  buildManualPackChoicesViewModel,
  buildManualPackDeckSummary,
  buildOwnedItemsSummary,
  buildShopShelfViewModels,
  computeEquippedWickDeckSpotlight,
  computeFirstShopGuidance,
  computeHyperbolicArmorReduction,
  computeShopDeckBuildHealth,
  computeShopDeckCraftGuidance,
  computeShopShelfDeckSpotlight,
  computeWeaponSellRefund,
  computeWickSellRefund,
  estimateWickOrderGain,
  formatElementCountSummary,
  formatPlayerStatsView,
  formatShopDeckFilterStatus,
  formatShopPhaseBadge,
  getDeckCardActionEligibility,
  hasActiveShopDeckFilter,
  matchesShopDeckCardFilter,
  previewItemPurchaseStats,
  previewManualPackShelfHover,
  previewShopDeckBuildHealthAction,
  previewShopEconomyDelta,
  previewWeaponPurchase,
  previewWeaponSellImpact,
  previewWickPurchaseResonance,
  previewWickSellImpact,
  projectShopPlayerForPreviewAction,
  sortDeckCards,
} from '../../src/ui/shopViewModel';
import { UI_STYLE_ELEMENT_ID, UI_THEME } from '../../src/ui/styles';

describe('Shop ViewModel (src/ui/shopViewModel.ts)', () => {
  it('builds 8 shelf card view models with weapon cascade merge preview, wick caps, and pending pack locks', () => {
    const rng = new SeededRng(4242);
    const basePlayer = createInitialShopPlayer('thunder_disciple', 200);
    // 雷公徒 4 武器槽塞满，其中已有笔锋 T1 与笔锋 T2，检验购买笔锋 T1 可级联合成 T3！
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      weapons: [
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
      ],
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
      ],
    };

    const opened = openNightShop(5, player, [], rng);
    // 构造精确可控的 8 格货架覆盖所有边界态
    const customState: ShopState = {
      ...opened,
      slots: [
        {
          slotIndex: 0,
          category: 'weapon',
          id: 'w0',
          weaponId: 'brush_edge',
          tier: 1,
          name: '笔锋',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: '近战横扫',
        },
        {
          slotIndex: 1,
          category: 'weapon',
          id: 'w1',
          weaponId: 'bronze_bell',
          tier: 1,
          name: '铜铃',
          basePrice: 15,
          price: 15,
          locked: true,
          sold: false,
          shortEffect: '范围震荡',
        },
        {
          slotIndex: 2,
          category: 'wick',
          id: 'wk0',
          wickId: 'wick_dual_thunder_shadow',
          sect: 'thunder',
          secondarySect: 'shadow',
          rarity: 'rare',
          isTwin: true,
          name: '并蒂·暗雷芯',
          basePrice: 42,
          price: 42,
          locked: false,
          sold: false,
          shortEffect: '并蒂雷影',
        },
        {
          slotIndex: 3,
          category: 'wick',
          id: 'wk1',
          wickId: 'wick_remnant_ember',
          sect: 'ember',
          rarity: 'common',
          isTwin: false,
          name: '余烬',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: false,
          shortEffect: '每张烬牌+4倍',
        },
        {
          slotIndex: 4,
          category: 'item',
          id: 'it0',
          itemId: 'xuan_paper_vest',
          rarity: 'common',
          name: '宣纸夹袄',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: '厚实保命',
        },
        {
          slotIndex: 5,
          category: 'item',
          id: 'it1',
          itemId: 'ghost_scroll_case',
          rarity: 'rare',
          name: '百纳卷筒',
          basePrice: 34,
          price: 999,
          locked: false,
          sold: false,
          shortEffect: '手牌引擎',
        },
        {
          slotIndex: 6,
          category: 'card_pack',
          id: 'cp0',
          offerCount: 3,
          pickCount: 1,
          name: '符牌包',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: true,
          shortEffect: '3 选 1',
        },
        {
          slotIndex: 7,
          category: 'manual',
          id: 'm0',
          handType: 'pair',
          manualName: '《双烛诀》',
          name: '《双烛诀》',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: false,
          shortEffect: '升级对子',
        },
      ],
    };

    const models = buildShopShelfViewModels(customState, player);
    expect(models).toHaveLength(8);

    // 槽 0：笔锋 T1 即使 4 槽已满仍可级联合成至 T3！
    expect(models[0]!.mergePreviewTier).toBe(3);
    expect(models[0]!.canBuy).toBe(true);
    expect(models[0]!.disabledReason).toBeNull();

    // 槽 1：铜铃 T1 无法合成且 4 槽已满 -> 禁买并说明原因
    expect(models[1]!.mergePreviewTier).toBeNull();
    expect(models[1]!.canBuy).toBe(false);
    expect(models[1]!.disabledReason).toContain('4 槽已满');

    // 槽 2：已装备 2 个并蒂 -> 触及并蒂硬上限 2/2
    expect(models[2]!.canBuy).toBe(false);
    expect(models[2]!.disabledReason).toContain('并蒂已达上限');

    // 槽 3：同名灯芯禁止重复购买
    expect(models[3]!.canBuy).toBe(false);
    expect(models[3]!.disabledReason).toContain('已装备同名灯芯');

    // 槽 4：属性道具带 pros/cons 速览标签
    expect(models[4]!.canBuy).toBe(true);
    expect(models[4]!.pros).toContain('+24 最大生命');
    expect(models[4]!.cons).toContain('-4% 移速');

    // 槽 5：墨滴不足提示差额
    expect(models[5]!.canAfford).toBe(false);
    expect(models[5]!.canBuy).toBe(false);
    expect(models[5]!.disabledReason).toContain('墨滴不足');

    // 槽 6：已售罄
    expect(models[6]!.canBuy).toBe(false);
    expect(models[6]!.disabledReason).toBe('已售罄');

    // 槽 7：秘籍卷轴默认凡品 3 选 1 诀谱展示（兼容缺省 packId 的旧货架项）
    expect(models[7]!.canBuy).toBe(true);
    expect(models[7]!.categoryLabel).toBe('秘籍卷轴');
    expect(models[7]!.subtitle).toBe('凡品 · 3 选 1 · +1 级');

    // 灯芯 5 槽满拦截
    const fullWickPlayer: ShopPlayerSnapshot = {
      ...player,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ],
    };
    const fullWickModels = buildShopShelfViewModels(
      {
        ...customState,
        slots: [
          {
            slotIndex: 0,
            category: 'wick',
            id: 'wk_new',
            wickId: 'wick_reverse_paper',
            sect: 'misc',
            rarity: 'common',
            isTwin: false,
            name: '逆纸',
            basePrice: 14,
            price: 14,
            locked: false,
            sold: false,
            shortEffect: '奇+15偶-5',
          },
        ],
      },
      fullWickPlayer,
    );
    expect(fullWickModels[0]!.canBuy).toBe(false);
    expect(fullWickModels[0]!.disabledReason).toContain('5 槽已满');

    // 符牌包未选完时锁定所有货架购买
    const pendingState: ShopState = {
      ...customState,
      pendingCardPack: {
        sourceSlotIndex: 6,
        choices: [{ id: 'p1', element: 'ember', rank: 5, seal: 'none' }],
        remainingPicks: 1,
      },
    };
    const pendingModels = buildShopShelfViewModels(pendingState, player);
    expect(pendingModels[7]!.canBuy).toBe(false);
    expect(pendingModels[7]!.disabledReason).toContain('符牌包');
  });

  it('builds deck overview sorted by element/rank with seal counts and incinerate guards', () => {
    const rng = new SeededRng(99);
    const basePlayer = createInitialShopPlayer('lantern_bearer', 80);
    const customDeck: Card[] = [
      { id: 'd1', element: 'shadow', rank: 4, seal: 'ink_seal' },
      { id: 'd2', element: 'ember', rank: 9, seal: 'cinnabar' },
      { id: 'd3', element: 'ember', rank: 3, seal: 'gold_wax' },
      { id: 'd4', element: 'frost', rank: 7, seal: 'glaze' },
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `pad_${i}`,
        element: 'thunder' as const,
        rank: (i % 10) + 1,
        seal: 'none' as const,
      })),
    ];
    const player: ShopPlayerSnapshot = { ...basePlayer, deck: customDeck };
    const state = openNightShop(2, player, [], rng);

    const vm = buildDeckOverviewViewModel(state, player);
    expect(vm.totalCards).toBe(16);
    expect(vm.elementCounts).toEqual({ ember: 2, frost: 1, thunder: 12, shadow: 1 });
    expect(formatElementCountSummary(vm.elementCounts)).toBe('烬2 霜1 雷12 影1');
    expect(vm.sealCounts).toEqual({ gold_wax: 1, cinnabar: 1, glaze: 1, ink_seal: 1 });
    expect(vm.unsealedCount).toBe(12);

    // 排序：烬9 -> 烬3 -> 霜7 -> 雷... -> 影4
    expect(vm.sortedCards[0]!.id).toBe('d2');
    expect(vm.sortedCards[1]!.id).toBe('d3');
    expect(vm.sortedCards[2]!.id).toBe('d4');
    expect(vm.sortedCards[vm.sortedCards.length - 1]!.id).toBe('d1');

    // 焚化可用（16 > 15 且本夜剩 1/1）
    expect(vm.canIncinerate).toBe(true);
    expect(vm.incineratePrice).toBe(16);
    expect(vm.incinerateRemainingThisNight).toBe(1);

    // 本夜焚化已用 1 次 -> 禁用
    const usedVm = buildDeckOverviewViewModel({ ...state, incinerateCountThisNight: 1 }, player);
    expect(usedVm.canIncinerate).toBe(false);
    expect(usedVm.incinerateDisabledReason).toContain('已用尽');

    // 牌组降至 15 张下限 -> 禁用
    const minDeckVm = buildDeckOverviewViewModel(state, {
      ...player,
      deck: customDeck.slice(0, 15),
    });
    expect(minDeckVm.canIncinerate).toBe(false);
    expect(minDeckVm.incinerateDisabledReason).toContain('15张');
  });

  it('computes hyperbolic armor DR armor/(15+armor) and formats all 13 PlayerStats cleanly', () => {
    expect(computeHyperbolicArmorReduction(0)).toBe(0);
    expect(computeHyperbolicArmorReduction(-3)).toBe(0);
    expect(computeHyperbolicArmorReduction(5)).toBeCloseTo(0.25, 5);
    expect(computeHyperbolicArmorReduction(15)).toBeCloseTo(0.5, 5);

    const stats: PlayerStats = {
      ...BASE_PLAYER_STATS,
      maxHp: 118,
      hpRegen: 3.5,
      armor: 15,
      dodge: 0.6,
      moveSpeed: 216,
      damagePct: 1.25,
      attackSpeed: 1.15,
      range: 1.2,
      critChance: 1.0,
      luck: 15,
      pickupRange: 130,
      drawSpeed: 2.0,
      handLimit: 10,
    };

    const entries = formatPlayerStatsView(stats);
    expect(entries).toHaveLength(13);

    const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
    expect(byKey.armor!.valueText).toBe('15 (减伤50%)');
    expect(byKey.dodge!.valueText).toBe('60% (顶)');
    expect(byKey.dodge!.tone).toBe('capped');
    expect(byKey.critChance!.valueText).toBe('100% (满)');
    expect(byKey.critChance!.tone).toBe('capped');
    expect(byKey.drawSpeed!.valueText).toBe('200% (顶)');
    expect(byKey.drawSpeed!.tone).toBe('capped');
    expect(byKey.damagePct!.valueText).toBe('125%');
    expect(byKey.attackSpeed!.valueText).toBe('115%');
    expect(byKey.moveSpeed!.tone).toBe('negative');
    expect(byKey.handLimit!.valueText).toBe('10 张');
  });

  it('computes accurate sell refunds for normal/temporary wicks and tiered weapons', () => {
    const normalWick: WickState = { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 };
    const tempWick: WickState = { id: 'wick_snapped_string', sect: 'ember', stacks: 0, temporary: true };

    expect(computeWickSellRefund(normalWick)).toEqual({ refund: 7, label: '卖出 +7 墨' });
    expect(computeWickSellRefund(tempWick)).toEqual({ refund: 0, label: '临时 0 墨' });

    expect(computeWeaponSellRefund({ id: 'brush_edge', tier: 1 })).toEqual({
      refund: 6,
      label: '卖+6墨',
    });
    expect(computeWeaponSellRefund({ id: 'brush_edge', tier: 2 })).toEqual({
      refund: 12,
      label: '卖+12墨',
    });
  });

  it('formats M2 3-pick-1 manual scroll pack choices and locks shelf while pendingManualPack is open', () => {
    const rng = new SeededRng(2026);
    const player = createInitialShopPlayer('frost_wanderer', 120);
    const state = openNightShop(3, player, [], rng);

    const choices = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['flush', 'straight', 'full_house'] },
      { flush: 2, straight: 1, full_house: 1 },
    );
    expect(choices).toHaveLength(3);
    expect(choices[0]).toMatchObject({
      choiceIndex: 0,
      handType: 'flush',
      handName: '同元素',
      manualName: '《一色诀》',
      currentLevel: 2,
      nextLevel: 3,
      currentChips: 70, // 38 + 32
      currentMult: 7, // 4 + 3
      nextChips: 102,
      nextMult: 10,
      growthText: '+32 筹码 / +3 倍率',
    });
    expect(choices[1]).toMatchObject({
      handName: '顺子',
      currentLevel: 1,
      nextLevel: 2,
      nextChips: 86, // 48 + 38
      nextMult: 9, // 5 + 4
    });

    const pendingManualState: ShopState = {
      ...state,
      pendingManualPack: { slotIndex: 7, choices: ['flush', 'straight', 'full_house'] },
    };
    const shelfVms = buildShopShelfViewModels(pendingManualState, player);
    expect(shelfVms[0]!.canBuy).toBe(false);
    expect(shelfVms[0]!.disabledReason).toContain('秘籍卷轴');
  });

  it('tracks M2 dye / tune / duplicate pricing, per-night caps, 52-card cap, and per-card eligibility', () => {
    const rng = new SeededRng(3030);
    const basePlayer = createInitialShopPlayer('lantern_bearer', 80);
    const sixEmberNines: Card[] = Array.from({ length: 6 }, (_, i) => ({
      id: `e9_${i}`,
      element: 'ember',
      rank: 9,
      seal: 'none',
    }));
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: [
        ...sixEmberNines,
        { id: 'f1', element: 'frost', rank: 1, seal: 'none' },
        { id: 't10', element: 'thunder', rank: 10, seal: 'glaze' },
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `s_${i}`,
          element: 'shadow' as const,
          rank: (i % 8) + 2,
          seal: 'none' as const,
        })),
      ],
    };
    const state = openNightShop(4, player, [], rng);

    const vm = buildDeckOverviewViewModel(state, player);
    expect(vm.dyePrice).toBe(12);
    expect(vm.dyeRemainingThisNight).toBe(1);
    expect(vm.canDye).toBe(true);
    expect(vm.tunePrice).toBe(10);
    expect(vm.tuneRemainingThisNight).toBe(1);
    expect(vm.canTune).toBe(true);
    expect(vm.duplicatePrice).toBe(18);
    expect(vm.duplicateRemainingThisNight).toBe(1);
    expect(vm.maxDeckSize).toBe(52);
    expect(vm.maxCopiesPerRankElement).toBe(6);
    expect(vm.canDuplicate).toBe(true);

    // 单牌可选性校验：染墨禁同色 / 调点禁 10 & 1 边界 / 拓印禁 6 份上限
    expect(
      getDeckCardActionEligibility(sixEmberNines[0]!, 'dye', vm, { dyeTargetElement: 'ember' }),
    ).toMatchObject({ eligible: false });
    expect(
      getDeckCardActionEligibility(sixEmberNines[0]!, 'dye', vm, { dyeTargetElement: 'frost' }),
    ).toMatchObject({ eligible: true });
    expect(
      getDeckCardActionEligibility({ id: 't10', element: 'thunder', rank: 10, seal: 'glaze' }, 'tune_up', vm),
    ).toMatchObject({ eligible: false });
    expect(
      getDeckCardActionEligibility({ id: 'f1', element: 'frost', rank: 1, seal: 'none' }, 'tune_down', vm),
    ).toMatchObject({ eligible: false });
    expect(
      getDeckCardActionEligibility(sixEmberNines[0]!, 'duplicate', vm),
    ).toMatchObject({ eligible: false });
    expect(
      getDeckCardActionEligibility({ id: 'f1', element: 'frost', rank: 1, seal: 'none' }, 'duplicate', vm),
    ).toMatchObject({ eligible: true });

    // 递增定价 & 本夜限次耗尽校验
    const escalated = buildDeckOverviewViewModel(
      {
        ...state,
        dyeCountThisNight: 1,
        dyeCountThisRun: 2,
        tuneCountThisNight: 1,
        tuneCountThisRun: 3,
        duplicateCountThisNight: 1,
        duplicateCountThisRun: 1,
      },
      player,
    );
    expect(escalated.dyePrice).toBe(20); // 12 + 2*4
    expect(escalated.canDye).toBe(false);
    expect(escalated.dyeDisabledReason).toContain('染墨次数已用尽');
    expect(escalated.tunePrice).toBe(19); // 10 + 3*3
    expect(escalated.canTune).toBe(false);
    expect(escalated.duplicatePrice).toBe(24); // 18 + 1*6
    expect(escalated.canDuplicate).toBe(false);

    // 52 张上限锁定拓印、加牌与符牌包货架
    const fullDeck = Array.from({ length: 52 }, (_, i) => ({
      id: `full_${i}`,
      element: 'frost' as const,
      rank: (i % 10) + 1,
      seal: 'none' as const,
    }));
    const fullPlayer = { ...player, deck: fullDeck };
    const fullVm = buildDeckOverviewViewModel(state, fullPlayer);
    expect(fullVm.canDuplicate).toBe(false);
    expect(fullVm.duplicateDisabledReason).toContain('52张');
    expect(fullVm.canAddCard).toBe(false);
    expect(fullVm.addCardDisabledReason).toBe('牌组已达上限 (52/52)');

    const cardPackState: ShopState = {
      ...state,
      slots: [
        {
          slotIndex: 0,
          category: 'card_pack',
          id: 'cp_cap',
          offerCount: 3,
          pickCount: 1,
          name: '符牌包',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: false,
          shortEffect: '3 选 1',
        },
      ],
    };
    const cardPackVms = buildShopShelfViewModels(cardPackState, fullPlayer);
    expect(cardPackVms[0]!.canBuy).toBe(false);
    expect(cardPackVms[0]!.disabledReason).toBe('牌组已达上限 (52/52)');
  });

  it('renders ShopUI night-end merchant wick bonus (+8) in topbar and free first reroll label for 5-misc sect', () => {
    class MockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      children: MockEl[] = [];
      parent: MockEl | null = null;
      ownerDocument: MockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: MockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: MockEl): MockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): MockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: MockEl) => boolean): MockEl[] {
        const res: MockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
    }

    class MockDoc {
      defaultView = null;
      head: MockEl;
      private byId = new Map<string, MockEl>();
      constructor() {
        this.head = new MockEl(this, 'head');
      }
      getElementById(id: string): MockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): MockEl {
        const el = new MockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new MockDoc();
    const root = new MockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    const rng = new SeededRng(777);
    const basePlayer = createInitialShopPlayer('lantern_bearer', 50);

    // 1. 普通构筑：无商灯加成，首刷付费；顶栏明确标明「第 N+1 夜战后息」并附进店已结算 tooltip
    const normalState = openNightShop(2, basePlayer, [], rng);
    shopUI.update(normalState, basePlayer);
    const pillNormal = root.findByClass('iw-interest-pill')!;
    expect(pillNormal.textContent).toBe('第 3 夜战后息 +2');
    expect(pillNormal.title).toContain('本夜利息已于进店前入账');
    expect(pillNormal.title).toContain('上限 +5');
    const footerNormal = root.findByClass('iw-shop-footer-bar')!;
    const rerollBtnNormal = footerNormal.findAll((e) => e.tagName === 'BUTTON')[0]!;
    expect(rerollBtnNormal.textContent).toBe(
      `刷新货架 · ${getCurrentRerollPrice(normalState, basePlayer)} 墨`,
    );
    expect(rerollBtnNormal.title).toContain('下次再刷需 6 墨');

    // 1b. [P0-2] 每日异象「惜墨守财」maxInterestOverride=2：余额 150 墨在顶栏精确封顶 +2 并高亮 .is-max
    const miserPlayer = { ...basePlayer, inkDrops: 150 };
    const miserState = openNightShop(2, miserPlayer, [], rng, { maxInterestOverride: 2 });
    shopUI.update(miserState, miserPlayer);
    const pillMiser = root.findByClass('iw-interest-pill')!;
    expect(pillMiser.textContent).toBe('第 3 夜战后息 +2');
    expect(pillMiser.classList.contains('is-max')).toBe(true);
    expect(pillMiser.title).toContain('上限 +2');

    // 2. 装备夜市商灯（on_night_end +8）且 5 杂共鸣 + 0 墨滴：顶栏显示「· 商灯 +8」，首刷显示「免费首刷 (0 墨)」且可用
    const fiveMiscWithPeddler: ShopPlayerSnapshot = {
      ...basePlayer,
      inkDrops: 0,
      wicks: [
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ],
    };
    // 故意不依赖 state.freeFirstReroll，验证 ShopUI 传 2 参 getCurrentRerollPrice(state, player)
    const unflaggedState: ShopState = { ...normalState, freeFirstReroll: undefined, rerollCount: 0 };
    shopUI.update(unflaggedState, fiveMiscWithPeddler);

    const pillPeddler = root.findByClass('iw-interest-pill')!;
    expect(pillPeddler.textContent).toBe('第 3 夜战后息 +0 · 商灯 +8');
    const footerFree = root.findByClass('iw-shop-footer-bar')!;
    const rerollBtnFree = footerFree.findAll((e) => e.tagName === 'BUTTON')[0]!;
    expect(rerollBtnFree.textContent).toBe('免费首刷 (0 墨)');
    expect(rerollBtnFree.disabled).toBe(false);

    // 3. 5 杂已用完首刷（rerollCount = 1）：切回付费文案且 0 墨时禁用
    const afterFirstReroll: ShopState = { ...unflaggedState, rerollCount: 1 };
    shopUI.update(afterFirstReroll, fiveMiscWithPeddler);
    const footerPaid = root.findByClass('iw-shop-footer-bar')!;
    const rerollBtnPaid = footerPaid.findAll((e) => e.tagName === 'BUTTON')[0]!;
    const secondPrice = getCurrentRerollPrice(afterFirstReroll, fiveMiscWithPeddler);
    expect(secondPrice).toBeGreaterThan(0);
    expect(rerollBtnPaid.textContent).toBe(`刷新货架 · ${secondPrice} 墨`);
    expect(rerollBtnPaid.disabled).toBe(true);

    // 4. [P1-2] 无面伶 + 夜市商灯：胶囊保持清晰战后预计且不误导离店即扣墨，无面伶失墨详情收纳进 tooltip
    const facelessWithPeddler: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('faceless_actor', 100),
      wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
    };
    shopUI.update(normalState, facelessWithPeddler);
    const pillFaceless = root.findByClass('iw-interest-pill')!;
    expect(pillFaceless.textContent).toBe('第 3 夜战后息 +3 · 商灯 +8');
    expect(pillFaceless.textContent).not.toContain('无面伶失');
    expect(pillFaceless.title).toContain('无面伶战后按届时余墨先失 3%');

    shopUI.destroy();
  });

  it('审计复现 3.6 & 4.5：同蜡封在夜市选牌中置灰禁用，且 13 项属性速览叠加玄冰魄手牌上限', () => {
    const rng = new SeededRng('audit-shop-vm-4-5');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 200);
    const shop = openNightShop(1, basePlayer, [], rng);
    const deckVm = buildDeckOverviewViewModel(shop, basePlayer);

    const goldCard: Card = { id: 'g1', element: 'ember', rank: 5, seal: 'gold_wax' };
    const sameSealCheck = getDeckCardActionEligibility(goldCard, 'apply_seal', deckVm, {
      sealTarget: 'gold_wax',
    });
    expect(sameSealCheck.eligible).toBe(false);
    expect(sameSealCheck.reason).toContain('金蜡');

    const diffSealCheck = getDeckCardActionEligibility(goldCard, 'apply_seal', deckVm, {
      sealTarget: 'cinnabar',
    });
    expect(diffSealCheck.eligible).toBe(true);

    // 4.5: 携带玄冰魄 (+1 手牌上限) 时，13 项属性速览显示 9 张（与 HandUI 一致）
    const statsWithWick = formatPlayerStatsView(basePlayer.stats, [
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
    ]);
    const handLimitEntry = statsWithWick.find((s) => s.key === 'handLimit')!;
    expect(handLimitEntry.valueText).toBe('9 张');
  });

  it('平衡漏洞封堵：目标同色同点已满 6 份时，getDeckCardActionEligibility 置灰拦截染墨与调点 ±1', () => {
    const rng = new SeededRng('vm-6-copy-cap-dye-tune');
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const ember10: Card = { id: 'vm_e10', element: 'ember', rank: 10, seal: 'none' };
    const shadow9: Card = { id: 'vm_s9', element: 'shadow', rank: 9, seal: 'none' };
    const cappedPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: [
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `vm_s10_${i}`,
          element: 'shadow' as const,
          rank: 10,
          seal: 'none' as const,
        })),
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `vm_s8_${i}`,
          element: 'shadow' as const,
          rank: 8,
          seal: 'none' as const,
        })),
        ember10,
        shadow9,
      ],
    };
    const shop = openNightShop(3, cappedPlayer, [], rng);
    const deckVm = buildDeckOverviewViewModel(shop, cappedPlayer);

    const dyeBlocked = getDeckCardActionEligibility(ember10, 'dye', deckVm, {
      dyeTargetElement: 'shadow',
    });
    expect(dyeBlocked.eligible).toBe(false);
    expect(dyeBlocked.reason).toContain('影 10');
    expect(dyeBlocked.reason).toContain('6');

    const dyeAllowed = getDeckCardActionEligibility(ember10, 'dye', deckVm, {
      dyeTargetElement: 'frost',
    });
    expect(dyeAllowed.eligible).toBe(true);

    const tuneUpBlocked = getDeckCardActionEligibility(shadow9, 'tune_up', deckVm);
    expect(tuneUpBlocked.eligible).toBe(false);
    expect(tuneUpBlocked.reason).toContain('影 10');

    const tuneDownBlocked = getDeckCardActionEligibility(shadow9, 'tune_down', deckVm);
    expect(tuneDownBlocked.eligible).toBe(false);
    expect(tuneDownBlocked.reason).toContain('影 8');
  });

  it('populates item rarity accents, isLegendary, synergyTag/synergyMatched, ownedBadge, and maxOwned purchase guards', () => {
    const rng = new SeededRng('track-b-item-vm');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 300);
    // 仅装备一枚「烬 + 霜」并蒂灯芯：应匹配 ember / frost，不匹配纯 shadow 器物
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      ],
      ownedItemIds: [
        'bamboo_sandals',
        'bamboo_sandals',
        'folding_fan_sleeve',
        'crimson_alchemy_furnace',
      ],
    };

    const opened = openNightShop(12, player, [], rng);
    const customState: ShopState = {
      ...opened,
      slots: [
        {
          slotIndex: 0,
          category: 'item',
          id: 'it_common',
          itemId: 'bamboo_sandals',
          rarity: 'common',
          name: '青竹草履',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: '轻身走位，护甲略薄',
          synergyTag: '轻身走位',
        },
        {
          slotIndex: 1,
          category: 'item',
          id: 'it_uncommon',
          itemId: 'jade_dice',
          rarity: 'uncommon',
          name: '青玉暗骰',
          basePrice: 20,
          price: 20,
          locked: false,
          sold: false,
          shortEffect: '高幸运高暴击，身板变脆',
        },
        {
          slotIndex: 2,
          category: 'item',
          id: 'it_rare',
          itemId: 'ghost_scroll_case',
          rarity: 'rare',
          name: '百纳卷筒',
          basePrice: 34,
          price: 34,
          locked: false,
          sold: false,
          shortEffect: '牌局引擎顶配，身板极脆',
          maxOwned: 1,
        },
        {
          slotIndex: 3,
          category: 'item',
          id: 'it_legendary_new',
          itemId: 'celestial_script_casket',
          rarity: 'legendary',
          name: '天书金匣',
          basePrice: 46,
          price: 46,
          locked: false,
          sold: false,
          shortEffect: '终极扩手速摸与奇运，护甲移速承压',
          maxOwned: 1,
          synergyTag: '终极大牌引擎',
        },
        {
          slotIndex: 4,
          category: 'item',
          id: 'it_legendary_owned',
          itemId: 'crimson_alchemy_furnace',
          rarity: 'legendary',
          name: '百劫丹炉',
          basePrice: 44,
          price: 44,
          locked: false,
          sold: false,
          shortEffect: '三攻拉满的焚城丹炉，以命催火',
          maxOwned: 1,
        },
        {
          slotIndex: 5,
          category: 'item',
          id: 'it_limited_partial',
          itemId: 'folding_fan_sleeve',
          rarity: 'common',
          name: '折扇锦囊',
          basePrice: 13,
          price: 13,
          locked: false,
          sold: false,
          shortEffect: '多藏一符凑大牌，摸牌略缓',
          maxOwned: 2,
        },
        {
          slotIndex: 6,
          category: 'item',
          id: 'it_limited_unowned',
          itemId: 'tortoise_ink_armor',
          rarity: 'rare',
          name: '玄龟墨甲',
          basePrice: 32,
          price: 32,
          locked: false,
          sold: false,
          shortEffect: '重甲高血缓步镇场，屹立难撼',
          maxOwned: 2,
        },
        {
          slotIndex: 7,
          category: 'wick',
          id: 'wk_leg',
          wickId: 'wick_eternal_rime',
          sect: 'frost',
          rarity: 'legendary',
          isTwin: false,
          name: '玄冰魄',
          basePrice: 38,
          price: 38,
          locked: false,
          sold: false,
          shortEffect: '霜系绝品灯芯',
        },
      ],
    };

    const models = buildShopShelfViewModels(customState, player, undefined, SHOP_ITEMS_BY_ID);

    // 1. 凡品（已持 2 件，[BAL-CARDS-01] 补齐防具/闪避限持 maxOwned=4，流派 thunder/shadow 未命中）
    expect(models[0]!.rarity).toBe('common');
    expect(models[0]!.isLegendary).toBe(false);
    expect(models[0]!.accentColor).toBe('#7A8E96');
    expect(models[0]!.subtitle).toBe('凡品器物');
    expect(models[0]!.synergyTag).toBe('轻身走位');
    expect(models[0]!.synergyMatched).toBe(false);
    expect(models[0]!.ownedBadge).toBe('已持 2/4');
    expect(models[0]!.canBuy).toBe(true);

    // 2. 良品（未持有，无上限，流派 shadow/misc 未命中）
    expect(models[1]!.rarity).toBe('uncommon');
    expect(models[1]!.isLegendary).toBe(false);
    expect(models[1]!.accentColor).toBe(UI_THEME.elements.frost);
    expect(models[1]!.synergyTag).toBe('高运暴击');
    expect(models[1]!.synergyMatched).toBe(false);
    expect(models[1]!.ownedBadge).toBeUndefined();

    // 3. 珍品唯一（未持有 -> 唯一；affinitySects 含 frost -> 命中并蒂副门派 frost！）
    expect(models[2]!.rarity).toBe('rare');
    expect(models[2]!.isLegendary).toBe(false);
    expect(models[2]!.accentColor).toBe('#9A6BB8');
    expect(models[2]!.subtitle).toBe('珍品 · 唯一器物');
    expect(models[2]!.synergyMatched).toBe(true);
    expect(models[2]!.ownedBadge).toBe('唯一');
    expect(models[2]!.canBuy).toBe(true);

    // 4. 绝品唯一（未持有 -> 唯一 + 暖金边 + 契合 frost）
    expect(models[3]!.rarity).toBe('legendary');
    expect(models[3]!.isLegendary).toBe(true);
    expect(models[3]!.accentColor).toBe(UI_THEME.lanternWarm);
    expect(models[3]!.subtitle).toBe('绝品 · 唯一器物');
    expect(models[3]!.synergyTag).toBe('终极大牌引擎');
    expect(models[3]!.synergyMatched).toBe(true);
    expect(models[3]!.ownedBadge).toBe('唯一');
    expect(models[3]!.canBuy).toBe(true);

    // 5. 绝品唯一（已持有 1/1 -> 拦截复购并给出清晰中文原因）
    expect(models[4]!.rarity).toBe('legendary');
    expect(models[4]!.isLegendary).toBe(true);
    expect(models[4]!.synergyMatched).toBe(true);
    expect(models[4]!.ownedBadge).toBe('已持 1/1');
    expect(models[4]!.canBuy).toBe(false);
    expect(models[4]!.disabledReason).toBe('已持有唯一器物');

    // 6. 限持 2 件（已持 1/2 -> 可买）
    expect(models[5]!.ownedBadge).toBe('已持 1/2');
    expect(models[5]!.canBuy).toBe(true);

    // 7. 限持 2 件（未持有 -> 限持 2）
    expect(models[6]!.ownedBadge).toBe('限持 2');
    expect(models[6]!.canBuy).toBe(true);

    // 8. 限持 2 件已满 2/2 -> 拦截复购
    const maxCapPlayer: ShopPlayerSnapshot = {
      ...player,
      ownedItemIds: ['folding_fan_sleeve', 'folding_fan_sleeve'],
    };
    const maxCapModels = buildShopShelfViewModels(
      { ...customState, slots: [customState.slots[5]!] },
      maxCapPlayer,
    );
    expect(maxCapModels[0]!.ownedBadge).toBe('已持 2/2');
    expect(maxCapModels[0]!.canBuy).toBe(false);
    expect(maxCapModels[0]!.disabledReason).toBe('已达持有上限 (2/2)');

    // 9. 绝品灯芯同样填充 rarity 与 isLegendary
    expect(models[7]!.rarity).toBe('legendary');
    expect(models[7]!.isLegendary).toBe(true);
  });

  it('groups and sorts owned items by rarity descending then first acquisition order', () => {
    expect(buildOwnedItemsSummary(undefined)).toEqual([]);
    expect(buildOwnedItemsSummary([])).toEqual([]);

    const summary = buildOwnedItemsSummary([
      'bamboo_sandals', // common (first seen idx 0)
      'jade_dice', // uncommon (idx 1)
      'xuan_paper_vest', // common (idx 2)
      'ghost_scroll_case', // rare (idx 3)
      'bamboo_sandals', // common duplicate -> count 2
      'celestial_script_casket', // legendary (idx 5)
      'moonlight_mirror', // rare (idx 6)
      'jade_heart_pitcher', // legendary (idx 7)
    ]);

    expect(summary.map((e) => e.itemId)).toEqual([
      'celestial_script_casket',
      'jade_heart_pitcher',
      'ghost_scroll_case',
      'moonlight_mirror',
      'jade_dice',
      'bamboo_sandals',
      'xuan_paper_vest',
    ]);
    expect(summary[0]).toMatchObject({
      name: '天书金匣',
      rarity: 'legendary',
      rarityLabel: '绝品',
      accentColor: UI_THEME.lanternWarm,
      count: 1,
      maxOwned: 1,
    });
    expect(summary[5]).toMatchObject({
      itemId: 'bamboo_sandals',
      name: '青竹草履',
      rarity: 'common',
      rarityLabel: '凡品',
      accentColor: '#7A8E96',
      count: 2,
    });
  });

  it('formats night-phase shelf badges across early (N1-6), mid (N7-13), and late (N14-20)', () => {
    expect(formatShopPhaseBadge(1)).toEqual({
      label: '初夜货架 · 凡/良品',
      title: '第 1–6 夜以凡品/良品为主，第 5 夜初现珍品',
    });
    expect(formatShopPhaseBadge(6).label).toBe('初夜货架 · 凡/良品');
    expect(formatShopPhaseBadge(7)).toEqual({
      label: '中夜秘市 · 珍/绝品初现',
      title: '第 7–13 夜珍品高率，第 9 夜解锁唯一绝品器物',
    });
    expect(formatShopPhaseBadge(13).label).toBe('中夜秘市 · 珍/绝品初现');
    expect(formatShopPhaseBadge(14)).toEqual({
      label: '终夜藏珍 · 绝品高率',
      title: '第 14–20 夜珍品与绝品器物高概率现世',
    });
    expect(formatShopPhaseBadge(20).label).toBe('终夜藏珍 · 绝品高率');
  });

  it('renders ShopUI legendary styling, matched synergy tag, owned items overview, phase header, zero English enums, and zero vw/vh CSS', () => {
    class MockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      children: MockEl[] = [];
      parent: MockEl | null = null;
      ownerDocument: MockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: MockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: MockEl): MockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): MockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: MockEl) => boolean): MockEl[] {
        const res: MockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }

    class MockDoc {
      defaultView = null;
      head: MockEl;
      private byId = new Map<string, MockEl>();
      constructor() {
        this.head = new MockEl(this, 'head');
      }
      getElementById(id: string): MockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): MockEl {
        const el = new MockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new MockDoc();
    const root = new MockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    // 验证注入的样式表严格零 vw/vh 单位，并包含新视觉样式选择器
    const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
    expect(styleEl).not.toBeNull();
    expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
    expect(styleEl.textContent).toContain('.iw-shelf-card.is-legendary');
    expect(styleEl.textContent).toContain('.iw-shelf-tag.is-matched');
    expect(styleEl.textContent).toContain('.iw-owned-item-pill');

    const rng = new SeededRng('shop-ui-track-b');
    const basePlayer = createInitialShopPlayer('frost_wanderer', 200);
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
      ownedItemIds: ['celestial_script_casket', 'bamboo_sandals', 'bamboo_sandals'],
    };

    const openedLate = openNightShop(15, player, [], rng);
    const lateState: ShopState = {
      ...openedLate,
      slots: [
        {
          slotIndex: 0,
          category: 'item',
          id: 'it_leg_active',
          itemId: 'jade_heart_pitcher',
          rarity: 'legendary',
          name: '冰心玉壶',
          basePrice: 45,
          price: 45,
          locked: false,
          sold: false,
          shortEffect: '终夜铁壁四维防御，以静制动',
          maxOwned: 1,
          synergyTag: '终夜铁壁长明',
        },
        {
          slotIndex: 1,
          category: 'item',
          id: 'it_leg_sold',
          itemId: 'impermanence_mirror',
          rarity: 'legendary',
          name: '无常玄镜',
          basePrice: 48,
          price: 48,
          locked: false,
          sold: true,
          shortEffect: '超远溢暴狙杀绝品，极致玻璃身板',
          maxOwned: 1,
          synergyTag: '绝品溢暴狙杀',
        },
        ...openedLate.slots.slice(2),
      ],
    };

    shopUI.update(lateState, player);

    // 1. 左栏阶段头随夜数动态切换至终夜藏珍
    const phasePill = root.findByClass('iw-shop-phase-pill')!;
    expect(phasePill.textContent).toBe('终夜藏珍 · 绝品高率');
    expect(phasePill.classList.contains('is-late')).toBe(true);

    // 2. 绝品未售出卡片带 .is-legendary 与 .is-synergy-match；已售出绝品卡片不带 .is-legendary
    const shelfCards = root.findAll((el) => el.classList.contains('iw-shelf-card'));
    expect(shelfCards[0]!.classList.contains('is-legendary')).toBe(true);
    expect(shelfCards[0]!.classList.contains('is-synergy-match')).toBe(true);
    expect(shelfCards[1]!.classList.contains('is-sold')).toBe(true);
    expect(shelfCards[1]!.classList.contains('is-legendary')).toBe(false);

    // 3. 契合标签带 .iw-shelf-tag.is-matched 且带 ✦ 前缀；唯一标记带 .iw-shelf-owned-pill.is-unique
    const matchedTag = shelfCards[0]!.findByClass('iw-shelf-tag')!;
    expect(matchedTag.classList.contains('is-matched')).toBe(true);
    expect(matchedTag.textContent).toBe('✦ 终夜铁壁长明');
    const uniquePill = shelfCards[0]!.findByClass('iw-shelf-owned-pill')!;
    expect(uniquePill.classList.contains('is-unique')).toBe(true);
    expect(uniquePill.textContent).toBe('唯一');

    // 4. 右栏展示「已持夜市器物（3 件）」及合并计数与详览 tooltip
    const ownedPills = root.findAll((el) => el.classList.contains('iw-owned-item-pill'));
    expect(ownedPills).toHaveLength(2);
    expect(ownedPills[0]!.textContent).toBe('天书金匣');
    expect(ownedPills[0]!.classList.contains('is-legendary')).toBe(true);
    expect(ownedPills[0]!.title).toContain('终极扩手速摸与奇运');
    expect(ownedPills[0]!.title).toContain('+2 手牌上限');
    expect(ownedPills[0]!.title).toContain('-10% 攻速');
    expect(ownedPills[1]!.textContent).toBe('青竹草履 ×2');

    // 4b. 负护甲时 formatPlayerStatsView 必须明示承伤增幅（防玩家踩负甲暗坑）
    const negArmorEntries = formatPlayerStatsView({ ...BASE_PLAYER_STATS, armor: -3 }, []);
    const negArmorEntry = negArmorEntries.find((e) => e.key === 'armor')!;
    expect(negArmorEntry.tone).toBe('negative');
    expect(negArmorEntry.valueText).toBe('-3 (承伤+20%)');

    // 5. 全界面玩家可见文本严禁泄漏英文枚举名
    const allVisibleText = root.collectAllText();
    expect(allVisibleText).toContain('已持夜市器物（3 件）');
    expect(allVisibleText).not.toMatch(
      /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|card_pack|gold_wax|cinnabar|glaze|ink_seal)\b/i,
    );

    // 6. 切换回初夜时阶段头正确更新
    const earlyState = openNightShop(2, player, [], rng);
    shopUI.update(earlyState, player);
    expect(phasePill.textContent).toBe('初夜货架 · 凡/良品');
    expect(phasePill.classList.contains('is-late')).toBe(false);
    expect(phasePill.classList.contains('is-mid')).toBe(false);

    shopUI.destroy();
  });

  it('previewItemPurchaseStats matches buyShelfItem non-compounding math, detects over-cap waste and low-HP/neg-armor dangers', () => {
    const rng = new SeededRng('track-1-preview-math');

    // 1. 未知 itemId 返回 null
    const initialLantern = createInitialShopPlayer('lantern_bearer', 300);
    expect(previewItemPurchaseStats(initialLantern, 'nonexistent_item')).toBeNull();

    // 2. 寒江客（移速 -10%）+ 高灯阶减益（maxHp -15, handLimit -1）+ 已持宣纸夹袄（移速 -4%）购入「天书金匣」：
    //    与 shopEngine.buyShelfItem 严格同源非复利重算
    const frostBase = createInitialShopPlayer('frost_wanderer', 300);
    const extraMods = [{ maxHp: -15, handLimit: -1 }] as const;
    const frostPlayer: ShopPlayerSnapshot = {
      ...frostBase,
      extraStatModifiers: extraMods,
      ownedItemIds: ['xuan_paper_vest'],
      stats: applyStatModifiers(BASE_PLAYER_STATS, [
        { moveSpeedPct: -0.1 },
        ...extraMods,
        SHOP_ITEMS_BY_ID.xuan_paper_vest!.statModifiers,
      ]),
    };
    const openedFrost = openNightShop(10, frostPlayer, [], rng);
    const casketState: ShopState = {
      ...openedFrost,
      slots: [
        {
          slotIndex: 0,
          category: 'item',
          id: 'it_casket',
          itemId: 'celestial_script_casket',
          rarity: 'legendary',
          name: '天书金匣',
          basePrice: 46,
          price: 46,
          locked: false,
          sold: false,
          shortEffect: '终极扩手速摸与奇运，舍兵刃速与轻步',
          maxOwned: 1,
        },
        ...openedFrost.slots.slice(1),
      ],
    };

    const casketPreview = previewItemPurchaseStats(frostPlayer, 'celestial_script_casket')!;
    expect(casketPreview).not.toBeNull();
    const casketBuy = buyShelfItem(casketState, frostPlayer, 0, rng);
    expect(casketBuy.ok).toBe(true);
    expect(casketPreview.projectedStats).toEqual(casketBuy.player.stats);
    expect(casketPreview.dangerNote).toBeNull();
    // 移速非复利校验：240 * (1 - 0.10 - 0.04) = 206 -> 240 * (1 - 0.10 - 0.04 - 0.06) = 192
    const casketDeltaMap = Object.fromEntries(casketPreview.deltas.map((d) => [d.key, d]));
    expect(casketDeltaMap.handLimit).toEqual({
      key: 'handLimit',
      beforeText: '7 张',
      afterText: '9 张',
      direction: 'up',
    });
    expect(casketDeltaMap.drawSpeed).toEqual({
      key: 'drawSpeed',
      beforeText: '100%',
      afterText: '130%',
      direction: 'up',
    });
    expect(casketDeltaMap.luck).toEqual({
      key: 'luck',
      beforeText: '+0',
      afterText: '+15',
      direction: 'up',
    });
    expect(casketDeltaMap.attackSpeed).toEqual({
      key: 'attackSpeed',
      beforeText: '100%',
      afterText: '90%',
      direction: 'down',
    });
    expect(casketDeltaMap.moveSpeed).toEqual({
      key: 'moveSpeed',
      beforeText: '206',
      afterText: '192',
      direction: 'down',
    });
    expect(casketDeltaMap.maxHp).toBeUndefined();

    // 3. 青竹草履第二件：非复利移速 269 -> 298（绝非复利 301），且负护甲触发 danger + dangerNote
    const openedSandals = openNightShop(3, initialLantern, [], rng);
    const sandalsState: ShopState = {
      ...openedSandals,
      slots: [
        {
          slotIndex: 0,
          category: 'item',
          id: 'it_sandals_1',
          itemId: 'bamboo_sandals',
          rarity: 'common',
          name: '青竹草履',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: '轻身走位，护甲略薄',
        },
        {
          slotIndex: 1,
          category: 'item',
          id: 'it_sandals_2',
          itemId: 'bamboo_sandals',
          rarity: 'common',
          name: '青竹草履',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: '轻身走位，护甲略薄',
        },
        ...openedSandals.slots.slice(2),
      ],
    };
    const firstBuy = buyShelfItem(sandalsState, initialLantern, 0, rng);
    expect(firstBuy.ok).toBe(true);
    expect(firstBuy.player.stats.moveSpeed).toBe(269);
    expect(firstBuy.player.stats.armor).toBe(-1);

    const secondPreview = previewItemPurchaseStats(firstBuy.player, 'bamboo_sandals')!;
    const secondBuy = buyShelfItem(firstBuy.state, firstBuy.player, 1, rng);
    expect(secondBuy.ok).toBe(true);
    expect(secondPreview.projectedStats).toEqual(secondBuy.player.stats);
    expect(secondPreview.projectedStats.moveSpeed).toBe(298);
    expect(secondPreview.dangerNote).toBe('购买后护甲为 -2，受击承伤加重');
    const secondDeltaMap = Object.fromEntries(secondPreview.deltas.map((d) => [d.key, d]));
    expect(secondDeltaMap.moveSpeed).toEqual({
      key: 'moveSpeed',
      beforeText: '269',
      afterText: '298',
      direction: 'up',
    });
    expect(secondDeltaMap.dodge).toEqual({
      key: 'dodge',
      beforeText: '6%',
      afterText: '12%',
      direction: 'up',
    });
    expect(secondDeltaMap.armor).toEqual({
      key: 'armor',
      beforeText: '-1 (承伤+7%)',
      afterText: '-2 (承伤+13%)',
      direction: 'danger',
    });

    // 4. 手牌上限已达 12 张硬上限时，再预览 +handLimit 器物必须标为 'capped' 并附「（已顶）」
    const cappedHandOwned = ['folding_fan_sleeve', 'double_sleeve', 'ghost_scroll_case'] as const;
    const cappedHandPlayer: ShopPlayerSnapshot = {
      ...initialLantern,
      ownedItemIds: cappedHandOwned,
      stats: applyStatModifiers(
        BASE_PLAYER_STATS,
        cappedHandOwned.map((id) => SHOP_ITEMS_BY_ID[id]!.statModifiers),
      ),
    };
    expect(cappedHandPlayer.stats.handLimit).toBe(12);
    const cappedPreview = previewItemPurchaseStats(cappedHandPlayer, 'celestial_script_casket')!;
    expect(cappedPreview.projectedStats.handLimit).toBe(12);
    const cappedHandDelta = cappedPreview.deltas.find((d) => d.key === 'handLimit')!;
    expect(cappedHandDelta).toEqual({
      key: 'handLimit',
      beforeText: '12 张 (顶)',
      afterText: '12 张（已顶）',
      direction: 'capped',
    });

    // 4a. [P1-1 严审回归] stats.handLimit=11 + 玄冰魄 (+1) -> 生效手牌上限严格夹取 12 张 (顶)，绝不谎报 13 张！
    const hand11WithRime: ShopPlayerSnapshot = {
      ...initialLantern,
      ownedItemIds: ['folding_fan_sleeve', 'double_sleeve'],
      stats: { ...BASE_PLAYER_STATS, handLimit: 11 },
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
    };
    const rimeStatsView = formatPlayerStatsView(hand11WithRime.stats, hand11WithRime.wicks);
    const rimeHandEntry = rimeStatsView.find((e) => e.key === 'handLimit')!;
    expect(rimeHandEntry.valueText).toBe('12 张 (顶)');
    expect(rimeHandEntry.tone).toBe('capped');
    const rimePreview = previewItemPurchaseStats(hand11WithRime, 'celestial_script_casket')!;
    const rimeHandDelta = rimePreview.deltas.find((d) => d.key === 'handLimit')!;
    expect(rimeHandDelta).toEqual({
      key: 'handLimit',
      beforeText: '12 张 (顶)',
      afterText: '12 张（已顶）',
      direction: 'capped',
    });

    // 4a2. [P1-1 严审回归] stats.drawSpeed=1.60 + 疾风符 (0.75×) -> 生效摸牌速度严格封顶 200% (顶)，绝不出现 213% (顶) -> 233% (顶)！
    const fastDrawWithQuickWick: ShopPlayerSnapshot = {
      ...initialLantern,
      ownedItemIds: undefined,
      stats: { ...BASE_PLAYER_STATS, drawSpeed: 1.6 },
      wicks: [{ id: 'wick_quick_draw', sect: 'thunder', stacks: 0 }],
    };
    const fastDrawEntry = formatPlayerStatsView(
      fastDrawWithQuickWick.stats,
      fastDrawWithQuickWick.wicks,
    ).find((e) => e.key === 'drawSpeed')!;
    expect(fastDrawEntry.valueText).toBe('200% (顶)');
    expect(fastDrawEntry.tone).toBe('capped');
    const fastDrawPreview = previewItemPurchaseStats(fastDrawWithQuickWick, 'swift_page_turner')!;
    const fastDrawDelta = fastDrawPreview.deltas.find((d) => d.key === 'drawSpeed')!;
    expect(fastDrawDelta).toEqual({
      key: 'drawSpeed',
      beforeText: '200% (顶)',
      afterText: '200%（已顶）',
      direction: 'capped',
    });

    // 4b. ownedItemIds 为 undefined 时走 player.stats 直接增量回退，且 60% 闪避已顶不重复叠字
    const cappedDodgePlayer: ShopPlayerSnapshot = {
      ...initialLantern,
      ownedItemIds: undefined,
      stats: { ...BASE_PLAYER_STATS, dodge: 0.6 },
    };
    const cappedDodgePreview = previewItemPurchaseStats(cappedDodgePlayer, 'bamboo_sandals')!;
    const cappedDodgeDelta = cappedDodgePreview.deltas.find((d) => d.key === 'dodge')!;
    expect(cappedDodgeDelta).toEqual({
      key: 'dodge',
      beforeText: '60% (顶)',
      afterText: '60%（已顶）',
      direction: 'capped',
    });

    // 5. 低生命警示：购买后 maxHp <= 35 标为 'danger' 并生成中文低血警示
    const lowHpExtra = [{ maxHp: -58 }] as const;
    const lowHpPlayer: ShopPlayerSnapshot = {
      ...initialLantern,
      extraStatModifiers: lowHpExtra,
      stats: applyStatModifiers(BASE_PLAYER_STATS, [...lowHpExtra]),
    };
    expect(lowHpPlayer.stats.maxHp).toBe(42);
    const furnacePreview = previewItemPurchaseStats(lowHpPlayer, 'crimson_alchemy_furnace')!;
    expect(furnacePreview.projectedStats.maxHp).toBe(28);
    expect(furnacePreview.dangerNote).toBe('购买后最大生命仅剩 28');
    const hpDelta = furnacePreview.deltas.find((d) => d.key === 'maxHp')!;
    expect(hpDelta).toEqual({
      key: 'maxHp',
      beforeText: '42',
      afterText: '28',
      direction: 'danger',
    });
  });

  it('ShopUI supports live hover/focus item stat preview, danger banner, scroll preservation, and post-buy diff highlights without initial false flash', () => {
    class InteractiveMockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: InteractiveMockEl[] = [];
      parent: InteractiveMockEl | null = null;
      ownerDocument: InteractiveMockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, (() => void)[]>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: InteractiveMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: InteractiveMockEl): InteractiveMockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: InteractiveMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: InteractiveMockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, handler: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
      }
      dispatch(type: string): void {
        const list = this.listeners.get(type) ?? [];
        for (const fn of list) fn();
      }
      findByClass(cls: string): InteractiveMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: InteractiveMockEl) => boolean): InteractiveMockEl[] {
        const res: InteractiveMockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }

    class InteractiveMockDoc {
      defaultView = null;
      head: InteractiveMockEl;
      private byId = new Map<string, InteractiveMockEl>();
      constructor() {
        this.head = new InteractiveMockEl(this, 'head');
      }
      getElementById(id: string): InteractiveMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): InteractiveMockEl {
        const el = new InteractiveMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new InteractiveMockDoc();
    const root = new InteractiveMockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    // 验证新增预览与入手反馈样式规则存在且全样式表零 vw/vh
    const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
    expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
    expect(styleEl.textContent).toContain('.iw-stat-preview-banner');
    expect(styleEl.textContent).toContain('.iw-stat-line.is-preview-up');
    expect(styleEl.textContent).toContain('.iw-stat-line.is-preview-down');
    expect(styleEl.textContent).toContain('.iw-stat-line.is-preview-capped');
    expect(styleEl.textContent).toContain('.iw-stat-line.is-preview-danger');
    expect(styleEl.textContent).toContain('.iw-stat-line.is-stat-changed');
    expect(styleEl.textContent).toContain('.iw-owned-item-pill.is-just-bought');

    const rng = new SeededRng('track-1-shop-ui-hover');
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const initialPlayer: ShopPlayerSnapshot = {
      ...base,
      ownedItemIds: ['wolf_hair_tip'],
      stats: applyStatModifiers(BASE_PLAYER_STATS, [SHOP_ITEMS_BY_ID.wolf_hair_tip!.statModifiers]),
    };

    const opened = openNightShop(10, initialPlayer, [], rng);
    const state: ShopState = {
      ...opened,
      slots: [
        {
          slotIndex: 0,
          category: 'item',
          id: 'it_casket_slot',
          itemId: 'celestial_script_casket',
          rarity: 'legendary',
          name: '天书金匣',
          basePrice: 46,
          price: 46,
          locked: false,
          sold: false,
          shortEffect: '终极扩手速摸与奇运，舍兵刃速与轻步',
          maxOwned: 1,
        },
        {
          slotIndex: 1,
          category: 'item',
          id: 'it_dice_slot',
          itemId: 'jade_dice',
          rarity: 'uncommon',
          name: '青玉暗骰',
          basePrice: 20,
          price: 20,
          locked: false,
          sold: false,
          shortEffect: '高幸运高暴击，身板变脆',
        },
        ...opened.slots.slice(2),
      ],
    };

    // 1. 首次挂载与 update：已有器物与属性均不得误触发高亮闪烁
    shopUI.update(state, initialPlayer);
    expect(root.findAll((e) => e.classList.contains('is-just-bought'))).toHaveLength(0);
    expect(root.findAll((e) => e.classList.contains('is-stat-changed'))).toHaveLength(0);

    const banner = root.findByClass('iw-stat-preview-banner')!;
    expect(banner.style.display).toBe('none');
    expect(banner.classList.contains('is-visible')).toBe(false);

    const findStatLine = (statKey: string): InteractiveMockEl =>
      root.findAll((e) => e.classList.contains('iw-stat-line') && e.dataset.statKey === statKey)[0]!;

    const shelfCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
    const casketCard = shelfCards[0]!;
    const diceCard = shelfCards[1]!;

    // 2. 鼠标悬停「天书金匣」：右栏就地呈现 before → after，不重建 DOM
    const handLineBefore = findStatLine('handLimit');
    const atkSpdLineBefore = findStatLine('attackSpeed');
    const maxHpLineBefore = findStatLine('maxHp');
    casketCard.dispatch('mouseenter');

    expect(findStatLine('handLimit')).toBe(handLineBefore);
    expect(banner.style.display).toBe('flex');
    expect(banner.classList.contains('is-visible')).toBe(true);
    expect(banner.classList.contains('is-danger')).toBe(false);
    expect(banner.textContent).toBe('预览购入「天书金匣」属性变化');

    expect(handLineBefore.classList.contains('is-preview-up')).toBe(true);
    expect(handLineBefore.children[1]!.textContent).toBe('8 张 → 10 张');
    expect(atkSpdLineBefore.classList.contains('is-preview-down')).toBe(true);
    expect(atkSpdLineBefore.children[1]!.textContent).toBe('100% → 90%');
    expect(maxHpLineBefore.classList.contains('is-preview-up')).toBe(false);
    expect(maxHpLineBefore.children[1]!.textContent).toBe('100');

    // 悬停预览态可见文本同样严守纯中文零英文枚举
    expect(root.collectAllText()).not.toMatch(
      /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|card_pack|gold_wax|cinnabar|glaze|ink_seal)\b/i,
    );

    // 3. 移出悬停：完整恢复原属性展示与 tone 类，横幅隐藏
    casketCard.dispatch('mouseleave');
    expect(banner.style.display).toBe('none');
    expect(banner.classList.contains('is-visible')).toBe(false);
    expect(handLineBefore.classList.contains('is-preview-up')).toBe(false);
    expect(handLineBefore.children[1]!.textContent).toBe('8 张');
    expect(atkSpdLineBefore.classList.contains('is-preview-down')).toBe(false);
    expect(atkSpdLineBefore.children[1]!.textContent).toBe('100%');

    // 4. 键盘 focusin 聚焦「青玉暗骰」购买按钮：触发负护甲 danger 预览与警示横幅，focusout 复原
    const diceBuyBtn = diceCard.findByClass('iw-shelf-buy-btn')!;
    const armorLine = findStatLine('armor');
    diceBuyBtn.dispatch('focusin');
    expect(banner.classList.contains('is-visible')).toBe(true);
    expect(banner.classList.contains('is-danger')).toBe(true);
    expect(banner.textContent).toContain('购买后护甲为 -2，受击承伤加重');
    expect(armorLine.classList.contains('is-preview-danger')).toBe(true);
    expect(armorLine.children[1]!.textContent).toBe('0 → -2 (承伤+13%)');

    diceBuyBtn.dispatch('focusout');
    expect(banner.style.display).toBe('none');
    expect(banner.classList.contains('is-danger')).toBe(false);
    expect(armorLine.classList.contains('is-preview-danger')).toBe(false);
    expect(armorLine.children[1]!.textContent).toBe('0');

    // 5. 购入「天书金匣」后刷新 ShopUI：保持右栏滚动位置 + 精准标出新入手器物与变动属性
    const scrollContainers = root.findAll((e) => e.classList.contains('iw-shop-scroll'));
    const overviewScroll = scrollContainers[2]!;
    overviewScroll.scrollTop = 148;

    const bought = buyShelfItem(state, initialPlayer, 0, rng);
    expect(bought.ok).toBe(true);
    shopUI.update(bought.state, bought.player);

    expect(overviewScroll.scrollTop).toBe(148);

    const ownedPills = root.findAll((e) => e.classList.contains('iw-owned-item-pill'));
    const casketPill = ownedPills.find((p) => p.dataset.itemId === 'celestial_script_casket')!;
    const wolfPill = ownedPills.find((p) => p.dataset.itemId === 'wolf_hair_tip')!;
    expect(casketPill.classList.contains('is-just-bought')).toBe(true);
    expect(wolfPill.classList.contains('is-just-bought')).toBe(false);

    expect(findStatLine('handLimit').classList.contains('is-stat-changed')).toBe(true);
    expect(findStatLine('drawSpeed').classList.contains('is-stat-changed')).toBe(true);
    expect(findStatLine('luck').classList.contains('is-stat-changed')).toBe(true);
    expect(findStatLine('attackSpeed').classList.contains('is-stat-changed')).toBe(true);
    expect(findStatLine('moveSpeed').classList.contains('is-stat-changed')).toBe(true);
    expect(findStatLine('maxHp').classList.contains('is-stat-changed')).toBe(false);
    expect(findStatLine('armor').classList.contains('is-stat-changed')).toBe(false);

    // 6. 后续无属性变动的 update（如锁定/刷新）清除一次性刚入手高亮
    shopUI.update(bought.state, bought.player);
    expect(root.findAll((e) => e.classList.contains('is-just-bought'))).toHaveLength(0);
    expect(root.findAll((e) => e.classList.contains('is-stat-changed'))).toHaveLength(0);

    shopUI.destroy();
  });

  it('populates 6-variant Card Pack pool view models (rarity accents, isLegendary, sealed subtitles, specialized synergy match) and ShopUI pack modal + tune-down price', () => {
    const rng = new SeededRng('track-b-card-pack-pool');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 300);
    // 装备 1 枚「烬+霜」并蒂灯芯：应匹配单色灵墨包(frost/ember)与连号行云包(thunder/frost)，
    // 不匹配重影叠点包(shadow/misc)，亦不对全 5 门派通用包(御赐蜡封匣/墨阁珍藏匣)或无亲和常规包误亮契合
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      ],
    };
    const opened = openNightShop(12, player, [], rng);

    expect(CARD_PACK_CATALOG).toHaveLength(6);
    const packSlots = CARD_PACK_CATALOG.map((pack, idx) => ({
      slotIndex: idx,
      category: 'card_pack' as const,
      id: `cp_${pack.id}`,
      packId: pack.id,
      packKind: pack.kind,
      rarity: pack.rarity,
      synergyTag: pack.synergyTag,
      guaranteedSeal: pack.guaranteedSeal,
      offerCount: pack.offerCount,
      pickCount: pack.pickCount,
      name: pack.name,
      basePrice: pack.price,
      price: pack.price,
      locked: false,
      sold: false,
      shortEffect: pack.shortEffect,
    }));

    const stateWithAllSix: ShopState = {
      ...opened,
      slots: packSlots,
    };
    const vms = buildShopShelfViewModels(stateWithAllSix, player);
    expect(vms).toHaveLength(6);

    const byPackId = Object.fromEntries(
      vms.map((vm) => [(vm.item as { packId?: string }).packId ?? '', vm]),
    );

    // 1. 凡品常规包：保持紫墨色带、无封蜡后缀、不亮契合
    expect(byPackId.pack_standard).toMatchObject({
      categoryLabel: '符牌包',
      rarity: 'common',
      isLegendary: false,
      accentColor: UI_THEME.elements.shadow,
      subtitle: '凡品 · 3 选 1',
      synergyTag: '均衡补牌',
      synergyMatched: false,
      canBuy: true,
    });

    // 2. 良品定向包：霜青色带，精准按 1..4 门派匹配主/副门派
    expect(byPackId.pack_element_focused).toMatchObject({
      rarity: 'uncommon',
      isLegendary: false,
      accentColor: UI_THEME.elements.frost,
      subtitle: '良品 · 3 选 1',
      synergyTag: '同素纯色',
      synergyMatched: true,
    });
    expect(byPackId.pack_straight_scroll).toMatchObject({
      rarity: 'uncommon',
      isLegendary: false,
      accentColor: UI_THEME.elements.frost,
      subtitle: '良品 · 3 选 1',
      synergyTag: '连号顺子',
      synergyMatched: true, // 命中并蒂副门派 frost
    });
    expect(byPackId.pack_heavy_rank).toMatchObject({
      rarity: 'uncommon',
      isLegendary: false,
      accentColor: UI_THEME.elements.frost,
      subtitle: '良品 · 3 选 1',
      synergyTag: '重牌三条',
      synergyMatched: false, // shadow/misc 未命中
    });

    // 3. 珍品全封蜡包：珍品紫 + 4 选 1（全封蜡）+ 全 5 门派通用不误标流派契合
    expect(byPackId.pack_wax_sealed).toMatchObject({
      rarity: 'rare',
      isLegendary: false,
      accentColor: '#9A6BB8',
      subtitle: '珍品 · 4 选 1（全封蜡）',
      synergyTag: '必带蜡封',
      synergyMatched: false,
    });

    // 4. 绝品墨阁珍藏匣：暖金绝品 + 4 选 2（全封蜡）+ 通用包不误标流派契合
    expect(byPackId.pack_imperial_treasury).toMatchObject({
      rarity: 'legendary',
      isLegendary: true,
      accentColor: UI_THEME.lanternWarm,
      subtitle: '绝品 · 4 选 2（全封蜡）',
      synergyTag: '绝品双选封蜡',
      synergyMatched: false,
    });

    // 5. ShopUI 渲染校验：绝品符牌包样式、自定义开启弹窗名称/标签与 4 张宽排布局、调点 -1 标价、全中文与零 vw/vh CSS
    class PackMockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: PackMockEl[] = [];
      parent: PackMockEl | null = null;
      ownerDocument: PackMockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: PackMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: PackMockEl): PackMockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: PackMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: PackMockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): PackMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: PackMockEl) => boolean): PackMockEl[] {
        const res: PackMockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }
    class PackMockDoc {
      defaultView = null;
      head: PackMockEl;
      private byId = new Map<string, PackMockEl>();
      constructor() {
        this.head = new PackMockEl(this, 'head');
      }
      getElementById(id: string): PackMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): PackMockEl {
        const el = new PackMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new PackMockDoc();
    const root = new PackMockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);
    try {
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('max-width: min(640px, 92%);');
      expect(styleEl.textContent).toContain(
        '#ui-root:has(.iw-onboarding-slip.is-shop.is-visible) .iw-shop-scroll',
      );

      const modalState: ShopState = {
        ...stateWithAllSix,
        pendingCardPack: {
          sourceSlotIndex: 5,
          packId: 'pack_imperial_treasury',
          packName: '墨阁珍藏匣',
          packTag: '绝品双选封蜡',
          remainingPicks: 2,
          choices: [
            { id: 'c1', element: 'ember', rank: 9, seal: 'gold_wax' },
            { id: 'c2', element: 'frost', rank: 8, seal: 'cinnabar' },
            { id: 'c3', element: 'thunder', rank: 7, seal: 'glaze' },
            { id: 'c4', element: 'shadow', rank: 6, seal: 'ink_seal' },
          ],
        },
      };
      shopUI.update(modalState, player);

      // 货架：绝品包带 .is-legendary，定向匹配包带 .is-synergy-match
      const shelfCards = root.findAll((el) => el.classList.contains('iw-shelf-card'));
      expect(shelfCards[1]!.classList.contains('is-synergy-match')).toBe(true);
      expect(shelfCards[5]!.classList.contains('is-legendary')).toBe(true);

      // 中栏调点 -1 明确显示价格，避免误以为免费
      const deckButtons = root.findAll((el) => el.tagName === 'BUTTON');
      const tuneDownBtn = deckButtons.find((btn) => btn.textContent.startsWith('调点 -1'))!;
      expect(tuneDownBtn).toBeDefined();
      expect(tuneDownBtn.textContent).toBe('调点 -1 · 10墨');

      // 符牌包弹窗：展示自定义包名、标签胶囊与 4 张宽排布局
      const packModal = root.findByClass('iw-pack-modal')!;
      expect(packModal.collectAllText()).toContain('开启「墨阁珍藏匣」（任选 2 张加入牌组）');
      const packTagPill = packModal.findByClass('iw-shelf-tag')!;
      expect(packTagPill.classList.contains('is-matched')).toBe(true);
      expect(packTagPill.textContent).toBe('绝品双选封蜡');
      const choicesWrap = packModal.findByClass('iw-pack-choices')!;
      expect(choicesWrap.classList.contains('is-wide')).toBe(true);
      expect(choicesWrap.findAll((el) => el.classList.contains('iw-card'))).toHaveLength(4);

      // 全界面纯中文零英文枚举泄漏
      expect(root.collectAllText()).not.toMatch(
        /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|card_pack|gold_wax|cinnabar|glaze|ink_seal|pack_standard|pack_imperial_treasury)\b/i,
      );

      // 兼容缺省 packName/packTag 的旧版 PendingCardPack
      shopUI.update(
        {
          ...stateWithAllSix,
          pendingCardPack: {
            sourceSlotIndex: 0,
            remainingPicks: 1,
            choices: [
              { id: 'l1', element: 'ember', rank: 5, seal: 'none' },
              { id: 'l2', element: 'frost', rank: 5, seal: 'none' },
              { id: 'l3', element: 'thunder', rank: 5, seal: 'none' },
            ],
          },
        },
        player,
      );
      const legacyModal = root.findByClass('iw-pack-modal')!;
      expect(legacyModal.collectAllText()).toContain('开启符牌包（任选 1 张加入牌组）');
      expect(legacyModal.findByClass('iw-shelf-tag')).toBeNull();
      expect(legacyModal.findByClass('iw-pack-choices')!.classList.contains('is-wide')).toBe(false);
    } finally {
      shopUI.destroy();
    }
  });

  it('populates 5-variant Manual Scroll Pack view models (rarity accents, isLegendary, levelsPerPick, synergyMatched) and multi-level choice math', () => {
    const rng = new SeededRng('track-b-manual-pack-pool');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 300);
    // 1. 装备 1 枚「烬+霜」并蒂灯芯：sect_codex 应亮契合（>=1 灯芯），high_hand 命中副门派 frost 亦亮契合
    const frostDualPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      ],
    };
    // 2. 仅装备纯烬灯芯：sect_codex 仍亮契合（>=1 灯芯），但 high_hand（frost/thunder/shadow）不亮契合
    const emberOnlyPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    };
    // 3. 无灯芯：sect_codex 与 high_hand 均不亮契合
    const noWickPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [],
    };

    const opened = openNightShop(12, frostDualPlayer, [], rng);
    expect(MANUAL_PACK_CATALOG).toHaveLength(5);

    const manualSlots = MANUAL_PACK_CATALOG.map((pack, idx) => ({
      slotIndex: idx,
      category: 'manual' as const,
      id: `mp_${pack.id}`,
      handType: 'flush' as const,
      manualName: pack.name,
      packId: pack.id,
      packKind: pack.kind,
      rarity: pack.rarity,
      offerCount: pack.offerCount,
      pickCount: pack.pickCount,
      levelsPerPick: pack.levelsPerPick,
      synergyTag: pack.synergyTag,
      name: pack.name,
      basePrice: pack.price,
      price: pack.price,
      locked: false,
      sold: false,
      shortEffect: pack.shortEffect,
    }));

    const stateWithAllFive: ShopState = {
      ...opened,
      slots: manualSlots,
    };

    const frostVms = buildShopShelfViewModels(stateWithAllFive, frostDualPlayer);
    expect(frostVms).toHaveLength(5);
    const byKind = Object.fromEntries(
      frostVms.map((vm) => [
        (vm.item as { packKind?: string }).packKind ?? '',
        vm,
      ]),
    );
    const catalogByKind = Object.fromEntries(MANUAL_PACK_CATALOG.map((p) => [p.kind, p]));

    // standard（凡品）：雷金强调色，3 选 1 · +1 级，不亮契合
    expect(byKind.standard).toMatchObject({
      categoryLabel: '秘籍卷轴',
      rarity: 'common',
      isLegendary: false,
      accentColor: UI_THEME.elements.thunder,
      subtitle: '凡品 · 3 选 1 · +1 级',
      synergyTag: catalogByKind.standard!.synergyTag,
      synergyMatched: false,
      canBuy: true,
    });

    // sect_codex（良品）：霜青强调色，装备灯芯时亮契合
    expect(byKind.sect_codex).toMatchObject({
      categoryLabel: '秘籍卷轴',
      rarity: 'uncommon',
      isLegendary: false,
      accentColor: UI_THEME.elements.frost,
      subtitle: '良品 · 3 选 1 · +1 级',
      synergyTag: catalogByKind.sect_codex!.synergyTag,
      synergyMatched: true,
    });

    // high_hand（珍品 +2 级）：珍品紫强调色，命中并蒂副门派 frost 亮契合
    expect(byKind.high_hand).toMatchObject({
      categoryLabel: '秘籍卷轴',
      rarity: 'rare',
      isLegendary: false,
      accentColor: '#9A6BB8',
      subtitle: '珍品 · 3 选 1 · 每本 +2 级',
      synergyTag: catalogByKind.high_hand!.synergyTag,
      synergyMatched: true,
    });

    // double_scroll（珍品 4 选 2）：珍品紫强调色，4 选 2 · +1 级，通用不亮契合
    expect(byKind.double_scroll).toMatchObject({
      categoryLabel: '秘籍卷轴',
      rarity: 'rare',
      isLegendary: false,
      accentColor: '#9A6BB8',
      subtitle: '珍品 · 4 选 2 · +1 级',
      synergyTag: catalogByKind.double_scroll!.synergyTag,
      synergyMatched: false,
    });

    // grandmaster_tome（绝品 4 选 2 · 每本 +2 级）：暖金强调色 + isLegendary: true
    expect(byKind.grandmaster_tome).toMatchObject({
      categoryLabel: '秘籍卷轴',
      rarity: 'legendary',
      isLegendary: true,
      accentColor: UI_THEME.lanternWarm,
      subtitle: '绝品 · 4 选 2 · 每本 +2 级',
      synergyTag: catalogByKind.grandmaster_tome!.synergyTag,
      synergyMatched: false,
    });

    // 校验纯烬灯芯：sect_codex 亮契合，high_hand 不亮契合
    const emberVms = buildShopShelfViewModels(stateWithAllFive, emberOnlyPlayer);
    const emberByKind = Object.fromEntries(
      emberVms.map((vm) => [(vm.item as { packKind?: string }).packKind ?? '', vm]),
    );
    expect(emberByKind.sect_codex!.synergyMatched).toBe(true);
    expect(emberByKind.high_hand!.synergyMatched).toBe(false);

    // 校验无灯芯：sect_codex 与 high_hand 均不亮契合
    const noWickVms = buildShopShelfViewModels(stateWithAllFive, noWickPlayer);
    const noWickByKind = Object.fromEntries(
      noWickVms.map((vm) => [(vm.item as { packKind?: string }).packKind ?? '', vm]),
    );
    expect(noWickByKind.sect_codex!.synergyMatched).toBe(false);
    expect(noWickByKind.high_hand!.synergyMatched).toBe(false);

    // buildManualPackChoicesViewModel: levelsPerPick = 1 与 levelsPerPick = 2 精准数值跃迁
    const singleLvChoices = buildManualPackChoicesViewModel(
      {
        slotIndex: 7,
        choices: ['flush', 'straight_flush'],
        remainingPicks: 1,
        levelsPerPick: 1,
      },
      { flush: 2, straight_flush: 1 },
    );
    expect(singleLvChoices[0]).toMatchObject({
      choiceIndex: 0,
      handType: 'flush',
      handName: '同元素',
      manualName: '《一色诀》',
      currentLevel: 2,
      nextLevel: 3,
      levelsPerPick: 1,
      currentChips: 70,
      currentMult: 7,
      nextChips: 102,
      nextMult: 10,
      growthText: '+32 筹码 / +3 倍率',
    });

    const doubleLvChoices = buildManualPackChoicesViewModel(
      {
        slotIndex: 7,
        choices: ['flush', 'straight_flush', 'full_house', 'four_of_a_kind'],
        remainingPicks: 2,
        levelsPerPick: 2,
        packName: '宗师孤本',
      },
      { flush: 2, straight_flush: 1, full_house: 1, four_of_a_kind: 1 },
    );
    expect(doubleLvChoices).toHaveLength(4);
    expect(doubleLvChoices[0]).toMatchObject({
      choiceIndex: 0,
      handType: 'flush',
      currentLevel: 2,
      nextLevel: 4,
      levelsPerPick: 2,
      currentChips: 70,
      currentMult: 7,
      nextChips: 134,
      nextMult: 13,
      growthText: '+64 筹码 / +6 倍率（+2 级）',
    });
    expect(doubleLvChoices[1]).toMatchObject({
      choiceIndex: 1,
      handType: 'straight_flush',
      handName: '同元素顺子',
      manualName: '《贯虹诀》',
      currentLevel: 1,
      nextLevel: 3,
      effectiveCurrentLevel: 2,
      effectiveNextLevel: 3,
      inheritedFrom: 'flush',
      levelsPerPick: 2,
      currentChips: 160,
      currentMult: 16,
      nextChips: 215,
      nextMult: 22,
      growthText: '+55 筹码 / +6 倍率（已承「同元素」Lv.2，实增 +1 级）',
    });
    expect(doubleLvChoices[2]).toMatchObject({
      choiceIndex: 2,
      handType: 'full_house',
      currentLevel: 1,
      nextLevel: 3,
      levelsPerPick: 2,
      currentChips: 62,
      currentMult: 6,
      nextChips: 142,
      nextMult: 14,
      growthText: '+80 筹码 / +8 倍率（+2 级）',
    });
    for (const c of doubleLvChoices) {
      const visible = `${c.handName} ${c.manualName} ${c.description} ${c.growthText}`;
      expect(visible).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|common|uncommon|rare|legendary)\b/i,
      );
    }
  });

  it('ShopUI renders 4-choice 宗师孤本 wide modal, double-level badges, right-column upgraded-manual glow across multi-pick, and zero vw/vh styles', () => {
    class ManualMockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: ManualMockEl[] = [];
      parent: ManualMockEl | null = null;
      ownerDocument: ManualMockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: ManualMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: ManualMockEl): ManualMockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ManualMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: ManualMockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): ManualMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: ManualMockEl) => boolean): ManualMockEl[] {
        const res: ManualMockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }
    class ManualMockDoc {
      defaultView = null;
      head: ManualMockEl;
      private byId = new Map<string, ManualMockEl>();
      constructor() {
        this.head = new ManualMockEl(this, 'head');
      }
      getElementById(id: string): ManualMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ManualMockEl {
        const el = new ManualMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new ManualMockDoc();
    const root = new ManualMockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      // 1. 验证 styles.ts 零 vw/vh 且包含 4 条秘籍卷轴新样式
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('.iw-manual-pack-box.is-wide');
      expect(styleEl.textContent).toContain('.iw-manual-pack-choices.is-wide');
      expect(styleEl.textContent).toContain('.iw-manual-scroll-lv.is-double-level');
      expect(styleEl.textContent).toContain('.iw-manual-cell.is-just-upgraded');

      const rng = new SeededRng('track-b-manual-ui-modal');
      const base = createInitialShopPlayer('frost_wanderer', 260);
      const initialPlayer: ShopPlayerSnapshot = {
        ...base,
        manualLevels: { ...base.manualLevels, pair: 2 },
      };
      const baseState = openNightShop(12, initialPlayer, [], rng);

      // 2. 首次打开夜市：已升级过的对子 Lv.2 带 .is-upgraded，但绝不误闪 .is-just-upgraded
      shopUI.update(baseState, initialPlayer);
      const findManualCell = (handType: string): ManualMockEl =>
        root.findAll(
          (e) => e.classList.contains('iw-manual-cell') && e.dataset.handType === handType,
        )[0]!;
      expect(findManualCell('pair').classList.contains('is-upgraded')).toBe(true);
      expect(findManualCell('pair').classList.contains('is-just-upgraded')).toBe(false);
      expect(root.findAll((e) => e.classList.contains('is-just-upgraded'))).toHaveLength(0);

      // 3. 打开 4 选 2「宗师孤本」（每本 +2 级）浮层
      const tomeModalState: ShopState = {
        ...baseState,
        pendingManualPack: {
          slotIndex: 7,
          packId: 'manual_grandmaster_tome',
          packName: '宗师孤本',
          packTag: '绝品双选直冲',
          remainingPicks: 2,
          levelsPerPick: 2,
          choices: ['flush', 'straight', 'full_house', 'four_of_a_kind'],
        },
      };
      shopUI.update(tomeModalState, initialPlayer);

      const modal = root.findByClass('iw-pack-modal')!;
      const manualBox = modal.findByClass('iw-manual-pack-box')!;
      const manualChoices = modal.findByClass('iw-manual-pack-choices')!;
      expect(manualBox.classList.contains('is-wide')).toBe(true);
      expect(manualChoices.classList.contains('is-wide')).toBe(true);
      expect(modal.collectAllText()).toContain('研习「宗师孤本」（任选 2 本 · 每本 +2 级）');
      expect(modal.collectAllText()).toContain(
        '点击下方诀谱永久直升 2 级（剩余 2 次选择），或跳过不学',
      );
      const tagPill = modal.findByClass('iw-shelf-tag')!;
      expect(tagPill.classList.contains('is-matched')).toBe(true);
      expect(tagPill.textContent).toBe('绝品双选直冲');

      const scrollCards = manualChoices.findAll((e) =>
        e.classList.contains('iw-manual-scroll-card'),
      );
      expect(scrollCards).toHaveLength(4);
      const lvBadges = manualChoices.findAll((e) => e.classList.contains('iw-manual-scroll-lv'));
      expect(lvBadges).toHaveLength(4);
      for (const badge of lvBadges) {
        expect(badge.classList.contains('is-double-level')).toBe(true);
        expect(badge.textContent).toBe('Lv.1 → Lv.3');
      }
      const ctaEls = manualChoices.findAll((e) => e.classList.contains('iw-manual-scroll-cta'));
      expect(ctaEls).toHaveLength(4);
      for (const cta of ctaEls) {
        expect(cta.textContent).toBe('研习此诀（+2 级）');
      }
      const skipBtnTwo = modal
        .findAll((e) => e.tagName === 'BUTTON' && e.classList.contains('iw-btn-ghost'))[0]!;
      expect(skipBtnTwo.textContent).toBe('跳过剩余选择');

      // 纯中文零英文枚举泄漏
      expect(root.collectAllText()).not.toMatch(
        /\b(common|uncommon|rare|legendary|high_card|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|sect_codex|high_hand|double_scroll|grandmaster_tome)\b/i,
      );

      // 4. 选第 1 本（同元素 Lv.1 → Lv.3），剩余 1 次选择；右栏同元素亮 .is-just-upgraded
      const afterPick1Player: ShopPlayerSnapshot = {
        ...initialPlayer,
        manualLevels: { ...initialPlayer.manualLevels, flush: 3 },
      };
      const afterPick1State: ShopState = {
        ...baseState,
        pendingManualPack: {
          slotIndex: 7,
          packId: 'manual_grandmaster_tome',
          packName: '宗师孤本',
          packTag: '绝品双选直冲',
          remainingPicks: 1,
          levelsPerPick: 2,
          choices: ['straight', 'full_house', 'four_of_a_kind'],
        },
      };
      shopUI.update(afterPick1State, afterPick1Player);
      expect(root.findByClass('iw-pack-modal')!.collectAllText()).toContain(
        '研习「宗师孤本」（任选 1 本 · 每本 +2 级）',
      );
      const skipBtnOne = root
        .findByClass('iw-pack-modal')!
        .findAll((e) => e.tagName === 'BUTTON' && e.classList.contains('iw-btn-ghost'))[0]!;
      expect(skipBtnOne.textContent).toBe('跳过不学');
      expect(findManualCell('flush').classList.contains('is-just-upgraded')).toBe(true);
      expect(findManualCell('flush').collectAllText()).toContain('Lv.3');

      // 5. 选第 2 本（顺子 Lv.1 → Lv.3），浮层关闭；右栏同时高亮同元素与顺子两项！
      const afterPick2Player: ShopPlayerSnapshot = {
        ...afterPick1Player,
        manualLevels: { ...afterPick1Player.manualLevels, straight: 3 },
      };
      shopUI.update({ ...baseState, pendingManualPack: null }, afterPick2Player);
      expect(root.findByClass('iw-pack-modal')).toBeNull();
      expect(findManualCell('flush').classList.contains('is-just-upgraded')).toBe(true);
      expect(findManualCell('straight').classList.contains('is-just-upgraded')).toBe(true);
      expect(findManualCell('pair').classList.contains('is-just-upgraded')).toBe(false);

      // 6. 进入下一夜后重置 .is-just-upgraded，且兼容旧版缺省 packName/levelsPerPick 的 PendingManualPack
      const nextNightState: ShopState = {
        ...openNightShop(13, afterPick2Player, [], rng),
        pendingManualPack: {
          slotIndex: 7,
          choices: ['pair', 'two_pair', 'three_of_a_kind'],
        },
      };
      shopUI.update(nextNightState, afterPick2Player);
      expect(root.findAll((e) => e.classList.contains('is-just-upgraded'))).toHaveLength(0);
      const legacyManualModal = root.findByClass('iw-pack-modal')!;
      expect(legacyManualModal.findByClass('iw-manual-pack-box')!.classList.contains('is-wide')).toBe(false);
      expect(legacyManualModal.findByClass('iw-manual-pack-choices')!.classList.contains('is-wide')).toBe(false);
      expect(legacyManualModal.collectAllText()).toContain('开启秘籍卷轴（任选 1 本）');
      expect(legacyManualModal.collectAllText()).toContain(
        '点击下方诀谱永久升 1 级（剩余 1 次选择），或跳过不学',
      );
      expect(legacyManualModal.findByClass('iw-pack-tag-row')).toBeNull();
      expect(
        legacyManualModal.findAll((e) => e.classList.contains('is-double-level')),
      ).toHaveLength(0);
      expect(
        legacyManualModal.findByClass('iw-manual-scroll-cta')!.textContent,
      ).toBe('研习此诀');
    } finally {
      shopUI.destroy();
    }
  });

  it('previewWickPurchaseResonance predicts 2/3/5 sect unlocks, dual-sect double-unlock, 夜市商灯 live discount, equip blocks, and zero English leaks across all 40 wicks', () => {
    const base = createInitialShopPlayer('frost_wanderer', 200);

    // 1. 2霜 → 3霜：激活「3霜 · 寒江冰裂」
    const twoFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ],
    };
    const iceCrack = WICKS_BY_ID.wick_ice_crack!;
    const frost3Preview = previewWickPurchaseResonance(twoFrostPlayer, {
      wickId: iceCrack.id,
      name: iceCrack.name,
      sect: iceCrack.sect,
      isTwin: false,
    });
    expect(frost3Preview.canEquip).toBe(true);
    expect(frost3Preview.blockReason).toBeNull();
    expect(frost3Preview.isTwin).toBe(false);
    expect(frost3Preview.phaseLabels).toEqual(['总分结算']);
    expect(frost3Preview.badgeLabel).toBe('激活 3霜！');
    expect(frost3Preview.unlockedTiers).toHaveLength(1);
    expect(frost3Preview.unlockedTiers[0]).toMatchObject({
      sect: 'frost',
      requiredCount: 3,
      label: '3霜 · 寒江冰裂',
    });
    expect(frost3Preview.sectDeltas[0]).toMatchObject({
      sect: 'frost',
      sectName: '霜门',
      beforeCount: 2,
      afterCount: 3,
      nextTierRequired: 5,
    });
    expect(frost3Preview.summaryText).toContain('预览装备「冰裂」：霜 2→3（激活「3霜 · 寒江冰裂」）');
    expect(frost3Preview.detailNote).toContain('3霜 · 寒江冰裂：');

    // 2. 4霜 → 5霜：解锁「5霜 · 永冬青釉」满 5 质变
    const fourFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };
    const eternalRime = WICKS_BY_ID.wick_eternal_rime!;
    const frost5Preview = previewWickPurchaseResonance(fourFrostPlayer, {
      wickId: eternalRime.id,
      name: eternalRime.name,
      sect: eternalRime.sect,
      isTwin: false,
    });
    expect(frost5Preview.canEquip).toBe(true);
    expect(frost5Preview.phaseLabels).toEqual(['留手结算', '改规则']);
    expect(frost5Preview.badgeLabel).toBe('满 5霜质变！');
    expect(frost5Preview.unlockedTiers).toHaveLength(1);
    expect(frost5Preview.unlockedTiers[0]).toMatchObject({
      sect: 'frost',
      requiredCount: 5,
      label: '5霜 · 永冬青釉',
    });
    expect(frost5Preview.sectDeltas[0]!.nextTierRequired).toBeNull();
    expect(frost5Preview.summaryText).toBe('预览装备「玄冰魄」：霜 4→5（满 5霜质变！）');
    expect(frost5Preview.detailNote).toContain('5霜 · 永冬青釉：');

    // 3. 并蒂·冰火盏 (wick_dual_ember_frost) 同时激活 2烬 + 3霜！
    const ember1Frost2Player: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ],
    };
    const dualEmberFrost = WICKS_BY_ID.wick_dual_ember_frost!;
    const dualPreview = previewWickPurchaseResonance(ember1Frost2Player, {
      wickId: dualEmberFrost.id,
      name: dualEmberFrost.name,
      sect: dualEmberFrost.sect,
      secondarySect: dualEmberFrost.secondarySect,
      isTwin: true,
    });
    expect(dualPreview.canEquip).toBe(true);
    expect(dualPreview.isTwin).toBe(true);
    expect(dualPreview.unlockedTiers).toHaveLength(2);
    expect(dualPreview.badgeLabel).toBe('激活 2烬+3霜！');
    expect(dualPreview.sectDeltas).toHaveLength(2);
    expect(dualPreview.sectDeltas[0]).toMatchObject({
      sect: 'ember',
      beforeCount: 1,
      afterCount: 2,
      nextTierRequired: 3,
    });
    expect(dualPreview.sectDeltas[1]).toMatchObject({
      sect: 'frost',
      beforeCount: 2,
      afterCount: 3,
      nextTierRequired: 5,
    });
    expect(dualPreview.summaryText).toContain('烬 1→2（激活「2烬 · 星火初燃」）');
    expect(dualPreview.summaryText).toContain('霜 2→3（激活「3霜 · 寒江冰裂」）');
    expect(dualPreview.detailNote).toContain('2烬 · 星火初燃：');
    expect(dualPreview.detailNote).toContain('3霜 · 寒江冰裂：');

    // 4. 夜市商灯 (wick_night_peddler)：即时 85 折提示与「全场85折 · +8墨」徽标
    const peddler = WICKS_BY_ID.wick_night_peddler!;
    const peddlerPreview = previewWickPurchaseResonance(base, {
      wickId: peddler.id,
      name: peddler.name,
      sect: peddler.sect,
      isTwin: false,
    });
    expect(peddlerPreview.canEquip).toBe(true);
    expect(peddlerPreview.instantDiscountNote).toBe(
      '购后本夜剩余货架立刻享 85 折，且每夜多得 +8 墨滴',
    );
    expect(peddlerPreview.badgeLabel).toBe('全场85折 · +8墨');
    expect(peddlerPreview.summaryText).toBe('预览装备「夜市商灯」：杂 0→1（距 2杂 差 1 枚）');
    expect(peddlerPreview.detailNote).toContain(peddler.description);
    expect(peddlerPreview.detailNote).toContain('购后本夜剩余货架立刻享 85 折，且每夜多得 +8 墨滴');

    // 5. 同名重复 / 5 槽已满 / 2 并蒂上限拦截原因（全中文可操作指引）
    const dupPreview = previewWickPurchaseResonance(
      { ...base, wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }] },
      { wickId: peddler.id, name: peddler.name, sect: peddler.sect, isTwin: false },
    );
    expect(dupPreview.canEquip).toBe(false);
    expect(dupPreview.blockReason).toBe('已装备同名灯芯');
    expect(dupPreview.instantDiscountNote).toBeNull();
    expect(dupPreview.badgeLabel).toBeNull();
    expect(dupPreview.detailNote).toBe(peddler.description);
    expect(dupPreview.detailNote).not.toContain('2杂');
    expect(dupPreview.summaryText).toBe('无法直接装备「夜市商灯」：已装备同名灯芯');

    const fullSlotsPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ],
    };
    const fullPreview = previewWickPurchaseResonance(fullSlotsPlayer, {
      wickId: 'wick_ice_crack',
      name: '冰裂',
      sect: 'frost',
      isTwin: false,
    });
    expect(fullPreview.canEquip).toBe(false);
    expect(fullPreview.blockReason).toBe('灯芯 5 槽已满（右侧可卖旧腾槽）');
    expect(fullPreview.summaryText).toBe('无法直接装备「冰裂」：灯芯 5 槽已满（右侧可卖旧腾槽）');
    expect(fullPreview.sectDeltas[0]).toMatchObject({ beforeCount: 1, afterCount: 2 });

    const twoTwinsPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
      ],
    };
    const twinBlocked = previewWickPurchaseResonance(twoTwinsPlayer, {
      wickId: 'wick_dual_thunder_shadow',
      name: '并蒂·暗雷芯',
      sect: 'thunder',
      secondarySect: 'shadow',
      isTwin: true,
    });
    expect(twinBlocked.canEquip).toBe(false);
    expect(twinBlocked.blockReason).toBe('并蒂已达上限 (2/2)');
    expect(twinBlocked.summaryText).toContain('并蒂已达上限 (2/2)');

    // 6. 全量 43 个灯芯巡检（40 通用 + 3 阵图师专属）：绝不泄漏英文枚举，全部拥有中文触发阶段与协同标签
    expect(WICKS).toHaveLength(43);
    const englishEnumRe =
      /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|on_card_scored|on_held_card|on_score|card_pack|gold_wax|cinnabar|glaze|ink_seal)\b/i;
    for (const def of WICKS) {
      const p = previewWickPurchaseResonance(base, {
        wickId: def.id,
        name: def.name,
        sect: def.sect,
        ...(def.secondarySect ? { secondarySect: def.secondarySect } : {}),
        isTwin: def.secondarySect !== undefined,
      });
      expect(p.phaseLabels.length).toBeGreaterThan(0);
      const roleTag = deriveWickSynergyTag(def);
      expect(roleTag.length).toBeGreaterThan(0);
      const combined = [
        p.wickName,
        ...p.phaseLabels,
        p.badgeLabel ?? '',
        p.summaryText,
        p.detailNote ?? '',
        p.instantDiscountNote ?? '',
        p.blockReason ?? '',
        roleTag,
      ].join(' ');
      expect(combined).not.toMatch(englishEnumRe);
    }
  });

  it('buildShopShelfViewModels enriches wick slots with live synergyTag, synergyMatched, trigger-phase ownedBadge, and actionable 5-slot hint', () => {
    const rng = new SeededRng('track-b-wick-vm');
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const player: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ],
    };
    const opened = openNightShop(6, player, [], rng);
    const customState: ShopState = {
      ...opened,
      slots: [
        // 0: 冰裂（2霜 → 3霜，激活徽标 + 契合高亮 + 总分结算）
        {
          slotIndex: 0,
          category: 'wick',
          id: 'wk_ice',
          wickId: 'wick_ice_crack',
          sect: 'frost',
          rarity: 'uncommon',
          isTwin: false,
          name: '冰裂',
          basePrice: 20,
          price: 20,
          locked: false,
          sold: false,
          shortEffect: WICKS_BY_ID.wick_ice_crack!.shortEffect,
        },
        // 1: 步雷诀（未装雷门 -> 回落 deriveWickSynergyTag「改顺子规则」，synergyMatched = false，ownedBadge = 总分结算）
        {
          slotIndex: 1,
          category: 'wick',
          id: 'wk_step',
          wickId: 'wick_step_lightning',
          sect: 'thunder',
          rarity: 'uncommon',
          isTwin: false,
          name: '步雷诀',
          basePrice: 22,
          price: 22,
          locked: false,
          sold: false,
          shortEffect: WICKS_BY_ID.wick_step_lightning!.shortEffect,
        },
        // 2: 夜市商灯（即使 0 杂家也亮「全场85折 · +8墨」+ synergyMatched = true + 事件触发）
        {
          slotIndex: 2,
          category: 'wick',
          id: 'wk_peddler',
          wickId: 'wick_night_peddler',
          sect: 'misc',
          rarity: 'common',
          isTwin: false,
          name: '夜市商灯',
          basePrice: 16,
          price: 16,
          locked: false,
          sold: false,
          shortEffect: WICKS_BY_ID.wick_night_peddler!.shortEffect,
        },
        // 3: 余烬（未装烬门 + 自定义 item.synergyTag 兜底 + 逐牌结算）
        {
          slotIndex: 3,
          category: 'wick',
          id: 'wk_ember',
          wickId: 'wick_remnant_ember',
          sect: 'ember',
          rarity: 'common',
          isTwin: false,
          synergyTag: '烬牌倍率',
          name: '余烬',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: false,
          shortEffect: WICKS_BY_ID.wick_remnant_ember!.shortEffect,
        },
      ],
    };

    const models = buildShopShelfViewModels(customState, player);
    expect(models[0]).toMatchObject({
      synergyTag: '激活 3霜！',
      synergyMatched: true,
      ownedBadge: '总分结算',
      canBuy: true,
      disabledReason: null,
    });
    expect(models[1]).toMatchObject({
      synergyTag: deriveWickSynergyTag(WICKS_BY_ID.wick_step_lightning!),
      synergyMatched: false,
      ownedBadge: '总分结算',
      canBuy: true,
    });
    expect(models[2]).toMatchObject({
      synergyTag: '全场85折 · +8墨',
      synergyMatched: true,
      ownedBadge: '事件触发',
      canBuy: true,
    });
    expect(models[3]).toMatchObject({
      synergyTag: '烬牌倍率',
      synergyMatched: false,
      ownedBadge: '逐牌结算',
      canBuy: true,
    });

    // 5 槽已满时，disabledReason 带「右侧可卖旧腾槽」可操作中文指引
    const fullPlayer: ShopPlayerSnapshot = {
      ...player,
      wicks: [
        ...player.wicks,
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ],
    };
    const fullModels = buildShopShelfViewModels(customState, fullPlayer);
    expect(fullModels[0]!.canBuy).toBe(false);
    expect(fullModels[0]!.disabledReason).toBe('灯芯 5 槽已满（右侧可卖旧腾槽）');
  });

  it('ShopUI renders wick hover resonance banner, target empty-slot highlight, post-buy glow, 夜市商灯 live 85折 shelf feedback, and night-change resets', () => {
    class WickInteractiveEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: WickInteractiveEl[] = [];
      parent: WickInteractiveEl | null = null;
      ownerDocument: WickInteractiveDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, (() => void)[]>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: WickInteractiveDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: WickInteractiveEl): WickInteractiveEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: WickInteractiveEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: WickInteractiveEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, handler: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
      }
      dispatch(type: string): void {
        const list = this.listeners.get(type) ?? [];
        for (const fn of list) fn();
      }
      querySelectorAll(selector: string): WickInteractiveEl[] {
        if (selector.startsWith('.')) {
          const cls = selector.slice(1);
          return this.findAll((el) => el.classList.contains(cls));
        }
        return [];
      }
      findByClass(cls: string): WickInteractiveEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: WickInteractiveEl) => boolean): WickInteractiveEl[] {
        const res: WickInteractiveEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }

    class WickInteractiveDoc {
      defaultView = null;
      head: WickInteractiveEl;
      private byId = new Map<string, WickInteractiveEl>();
      constructor() {
        this.head = new WickInteractiveEl(this, 'head');
      }
      getElementById(id: string): WickInteractiveEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): WickInteractiveEl {
        const el = new WickInteractiveEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new WickInteractiveDoc();
    const root = new WickInteractiveEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      // 1. 校验样式表零 vw/vh 且包含灯芯货架新增样式规则
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('.iw-wick-preview-banner');
      expect(styleEl.textContent).toContain('.iw-wick-preview-banner.is-tier-unlock');
      expect(styleEl.textContent).toContain('.iw-wick-preview-banner.is-blocked');
      expect(styleEl.textContent).toContain('.iw-wick-preview-detail');
      expect(styleEl.textContent).toContain('.iw-wick-slot.is-just-bought');
      expect(styleEl.textContent).toContain('.iw-wick-slot.is-wick-target-slot');
      expect(styleEl.textContent).toContain('.iw-shelf-buy-btn.is-price-discounted');

      const rng = new SeededRng('track-b-wick-shop-ui');
      const basePlayer = createInitialShopPlayer('frost_wanderer', 200);
      const initialPlayer: ShopPlayerSnapshot = {
        ...basePlayer,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        ],
      };

      const opened = openNightShop(8, initialPlayer, [], rng);
      const state: ShopState = {
        ...opened,
        slots: [
          opened.slots[0]!,
          opened.slots[1]!,
          {
            slotIndex: 2,
            category: 'wick',
            id: 'wk_slot_2',
            wickId: 'wick_ice_crack',
            sect: 'frost',
            rarity: 'uncommon',
            isTwin: false,
            name: '冰裂',
            basePrice: 20,
            price: 20,
            locked: false,
            sold: false,
            shortEffect: WICKS_BY_ID.wick_ice_crack!.shortEffect,
          },
          {
            slotIndex: 3,
            category: 'wick',
            id: 'wk_slot_3',
            wickId: 'wick_night_peddler',
            sect: 'misc',
            rarity: 'common',
            isTwin: false,
            name: '夜市商灯',
            basePrice: 16,
            price: 16,
            locked: false,
            sold: false,
            shortEffect: WICKS_BY_ID.wick_night_peddler!.shortEffect,
          },
          {
            slotIndex: 4,
            category: 'item',
            id: 'it_slot_4',
            itemId: 'xuan_paper_vest',
            rarity: 'common',
            name: '宣纸夹袄',
            basePrice: 12,
            price: 12,
            locked: false,
            sold: false,
            shortEffect: '厚实保命',
          },
          ...opened.slots.slice(5),
        ],
      };

      // 2. 首次渲染：已有灯芯绝不误亮 .is-just-bought，货架无 .is-price-discounted，预览横幅默认隐藏
      shopUI.update(state, initialPlayer);
      expect(root.findAll((e) => e.classList.contains('is-just-bought'))).toHaveLength(0);
      expect(root.findAll((e) => e.classList.contains('is-price-discounted'))).toHaveLength(0);
      const banner0 = root.findByClass('iw-wick-preview-banner')!;
      expect(banner0.style.display).toBe('none');
      expect(banner0.classList.contains('is-visible')).toBe(false);

      // 3. 悬停槽位 2「冰裂」：右栏预览横幅亮 .is-tier-unlock，且空槽 #3（下标 2）亮 .is-wick-target-slot
      const shelfCards0 = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      const wickSlots0 = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      expect(wickSlots0).toHaveLength(5);

      shelfCards0[2]!.dispatch('mouseenter');
      expect(banner0.style.display).toBe('flex');
      expect(banner0.classList.contains('is-visible')).toBe(true);
      expect(banner0.classList.contains('is-tier-unlock')).toBe(true);
      expect(banner0.classList.contains('is-blocked')).toBe(false);
      expect(banner0.collectAllText()).toContain('预览装备「冰裂」：霜 2→3（激活「3霜 · 寒江冰裂」）');
      expect(banner0.findByClass('iw-wick-preview-detail')!.textContent).toContain('3霜 · 寒江冰裂：');
      expect(wickSlots0[2]!.classList.contains('is-wick-target-slot')).toBe(true);
      expect(wickSlots0[3]!.classList.contains('is-wick-target-slot')).toBe(false);

      // 移出悬停后恢复隐藏并清除目标槽高亮
      shelfCards0[2]!.dispatch('mouseleave');
      expect(banner0.style.display).toBe('none');
      expect(banner0.classList.contains('is-visible')).toBe(false);
      expect(root.findAll((e) => e.classList.contains('is-wick-target-slot'))).toHaveLength(0);

      // 键盘 focusin 同样激活预览与空槽高亮
      const peddlerBuyBtn = shelfCards0[3]!.findByClass('iw-shelf-buy-btn')!;
      peddlerBuyBtn.dispatch('focusin');
      expect(banner0.classList.contains('is-visible')).toBe(true);
      expect(banner0.classList.contains('is-tier-unlock')).toBe(true);
      expect(banner0.collectAllText()).toContain('购后本夜剩余货架立刻享 85 折，且每夜多得 +8 墨滴');
      expect(wickSlots0[2]!.classList.contains('is-wick-target-slot')).toBe(true);
      peddlerBuyBtn.dispatch('focusout');
      expect(banner0.style.display).toBe('none');

      // 4. 购入「冰裂」：右栏第 3 槽（下标 2）点亮 .is-just-bought，前两槽旧灯芯不误亮
      const boughtIce = buyShelfItem(state, initialPlayer, 2, rng);
      expect(boughtIce.ok).toBe(true);
      shopUI.update(boughtIce.state, boughtIce.player);

      const wickSlotsAfterIce = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      expect(wickSlotsAfterIce[0]!.classList.contains('is-just-bought')).toBe(false);
      expect(wickSlotsAfterIce[1]!.classList.contains('is-just-bought')).toBe(false);
      expect(wickSlotsAfterIce[2]!.classList.contains('is-just-bought')).toBe(true);
      expect(wickSlotsAfterIce[3]!.classList.contains('is-just-bought')).toBe(false);
      expect(root.findAll((e) => e.classList.contains('is-price-discounted'))).toHaveLength(0);

      // 5. 购入「夜市商灯」(wick_night_peddler)：priceMult 1 → 0.85，剩余未售降价货架按钮亮 .is-price-discounted！
      const boughtPeddler = buyShelfItem(boughtIce.state, boughtIce.player, 3, rng);
      expect(boughtPeddler.ok).toBe(true);
      expect(boughtPeddler.state.priceMult).toBe(0.85);
      shopUI.update(boughtPeddler.state, boughtPeddler.player);

      const wickSlotsAfterPeddler = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      expect(wickSlotsAfterPeddler[2]!.classList.contains('is-just-bought')).toBe(true);
      expect(wickSlotsAfterPeddler[3]!.classList.contains('is-just-bought')).toBe(true);

      const shelfCardsAfterDiscount = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      // 回归验证：已售出的「冰裂」与「夜市商灯」回落静态角色短标且不亮契合，绝不出现幻影「激活 2杂！/3霜！」
      const postBuyVms = buildShopShelfViewModels(boughtPeddler.state, boughtPeddler.player);
      expect(postBuyVms[2]!.synergyTag).toBe('推同素');
      expect(postBuyVms[2]!.synergyMatched).toBe(false);
      expect(postBuyVms[3]!.synergyTag).toBe('全场85折');
      expect(postBuyVms[3]!.synergyMatched).toBe(false);
      expect(shelfCardsAfterDiscount[3]!.collectAllText()).not.toContain('激活 2杂');

      // 补测双门并蒂售出后同样回落「双门融合」而非幻影「激活 3烬！」
      const dualSoldPlayer: ShopPlayerSnapshot = {
        ...initialPlayer,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        ],
      };
      const dualSoldState: ShopState = {
        ...state,
        slots: state.slots.map((s, idx) =>
          idx === 2
            ? {
                slotIndex: 2,
                category: 'wick',
                id: 'wick_dual_ember_frost',
                wickId: 'wick_dual_ember_frost',
                sect: 'ember',
                secondarySect: 'frost',
                rarity: 'rare',
                isTwin: true,
                synergyTag: '双门融合',
                name: '并蒂·冰火盏',
                basePrice: 40,
                price: 40,
                locked: false,
                sold: true,
                shortEffect: WICKS_BY_ID.wick_dual_ember_frost!.shortEffect,
              }
            : s,
        ),
      };
      const dualSoldVms = buildShopShelfViewModels(dualSoldState, dualSoldPlayer);
      expect(dualSoldVms[2]!.synergyTag).toBe('双门融合');
      expect(dualSoldVms[2]!.synergyMatched).toBe(false);

      // 已售出的槽 2/3 不亮折扣样式，未售出且 price < basePrice 的槽 4（12 → 10）必须亮 .is-price-discounted
      expect(
        shelfCardsAfterDiscount[2]!.findByClass('iw-shelf-buy-btn')!.classList.contains('is-price-discounted'),
      ).toBe(false);
      expect(
        shelfCardsAfterDiscount[3]!.findByClass('iw-shelf-buy-btn')!.classList.contains('is-price-discounted'),
      ).toBe(false);
      expect(boughtPeddler.state.slots[4]!.price).toBeLessThan(boughtPeddler.state.slots[4]!.basePrice);
      expect(
        shelfCardsAfterDiscount[4]!.findByClass('iw-shelf-buy-btn')!.classList.contains('is-price-discounted'),
      ).toBe(true);

      // 全界面严禁泄漏英文枚举
      expect(root.collectAllText()).not.toMatch(
        /\b(common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc|card_pack|gold_wax|cinnabar|glaze|ink_seal|wick_night_peddler)\b/i,
      );

      // 6. 满 5 槽时悬停货架灯芯：横幅切换为 .is-blocked 且不点亮任何目标槽
      const full5Player: ShopPlayerSnapshot = {
        ...boughtPeddler.player,
        wicks: [
          ...boughtPeddler.player.wicks,
          { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        ],
      };
      const blockedState: ShopState = {
        ...boughtPeddler.state,
        slots: [
          ...boughtPeddler.state.slots.slice(0, 2),
          {
            slotIndex: 2,
            category: 'wick',
            id: 'wk_blocked',
            wickId: 'wick_remnant_ember',
            sect: 'ember',
            rarity: 'common',
            isTwin: false,
            name: '余烬',
            basePrice: 14,
            price: 12,
            locked: false,
            sold: false,
            shortEffect: WICKS_BY_ID.wick_remnant_ember!.shortEffect,
          },
          ...boughtPeddler.state.slots.slice(3),
        ],
      };
      shopUI.update(blockedState, full5Player);
      const blockedCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      blockedCards[2]!.dispatch('mouseenter');
      const blockedBanner = root.findByClass('iw-wick-preview-banner')!;
      expect(blockedBanner.classList.contains('is-visible')).toBe(true);
      expect(blockedBanner.classList.contains('is-blocked')).toBe(true);
      expect(blockedBanner.classList.contains('is-tier-unlock')).toBe(false);
      expect(blockedBanner.collectAllText()).toContain('灯芯 5 槽已满（右侧可卖旧腾槽）');
      expect(root.findAll((e) => e.classList.contains('is-wick-target-slot'))).toHaveLength(0);

      // 7. 进入第 9 夜：清空本夜临时新购灯芯高亮、85 折货架高亮与悬停预览横幅
      const nextNightState = openNightShop(9, boughtPeddler.player, [], rng);
      shopUI.update(nextNightState, boughtPeddler.player);
      expect(root.findAll((e) => e.classList.contains('is-just-bought'))).toHaveLength(0);
      expect(root.findAll((e) => e.classList.contains('is-price-discounted'))).toHaveLength(0);
      expect(root.findByClass('iw-wick-preview-banner')!.style.display).toBe('none');
    } finally {
      shopUI.destroy();
    }
  });

  it('previewWeaponPurchase predicts new equip, simple merge, T1+T1+T2→T3 / T4 cascade merges, full 4-slot block, and zero English leaks across all 8 weapons × 4 tiers', () => {
    const lanternBase: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 200),
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };

    // 1. 新装备：符镖 T1（已有笔锋 T1，无合成）
    const newDartPreview = previewWeaponPurchase(lanternBase, {
      weaponId: 'talisman_dart',
      tier: 1,
      name: '符镖',
    });
    expect(newDartPreview).toMatchObject({
      weaponId: 'talisman_dart',
      weaponName: '符镖',
      tier: 1,
      roleTag: '远程连射',
      isMerge: false,
      isCascadeMerge: false,
      resultingTier: 1,
      beforeDamage: null,
      afterDamage: 11,
      cooldownSec: 0.34,
      beforePerk: null,
      afterPerk: '单镖高速索敌',
      matchedSlotIndices: [],
      summaryText: '预览装备「符镖 · T1」：11 伤 · 0.34s',
      canEquip: true,
      blockReason: null,
    });
    expect(newDartPreview.detailNote).toContain('远程连射');
    expect(newDartPreview.detailNote).toContain('单镖高速索敌');

    // 2. 单次合成：笔锋 T1 + T1 → T2（18 → 27 伤）
    const brushMergePreview = previewWeaponPurchase(lanternBase, {
      weaponId: 'brush_edge',
      tier: 1,
      name: '笔锋',
    });
    expect(brushMergePreview).toMatchObject({
      weaponId: 'brush_edge',
      weaponName: '笔锋',
      tier: 1,
      isMerge: true,
      isCascadeMerge: false,
      resultingTier: 2,
      beforeDamage: 18,
      afterDamage: 27,
      cooldownSec: 0.55,
      beforePerk: '120° 弧扫击退',
      afterPerk: '120° 重扫击退',
      matchedSlotIndices: [0],
      summaryText: '合成升阶「笔锋」T1 → T2：18 → 27 伤',
      detailNote: '成长特性：120° 弧扫击退 → 120° 重扫击退（冷却 0.55s）',
      canEquip: true,
      blockReason: null,
    });

    // 3. 级联合阶：雷公徒 4 槽满（槽 0 符镖 T2、槽 1 笔锋 T1、槽 2 符镖 T1、槽 3 墨弹 T1）买符镖 T1 → T3（双镖齐发）
    const thunderBase = createInitialShopPlayer('thunder_disciple', 200);
    const cascadePlayer: ShopPlayerSnapshot = {
      ...thunderBase,
      weapons: [
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const cascadePreview = previewWeaponPurchase(cascadePlayer, {
      weaponId: 'talisman_dart',
      tier: 1,
      name: '符镖',
    });
    expect(cascadePreview).toMatchObject({
      weaponId: 'talisman_dart',
      weaponName: '符镖',
      tier: 1,
      isMerge: true,
      isCascadeMerge: true,
      resultingTier: 3,
      beforeDamage: 11,
      afterDamage: 20,
      cooldownSec: 0.34,
      beforePerk: '单镖高速索敌',
      afterPerk: '双镖齐发索敌',
      matchedSlotIndices: [2, 0],
      summaryText: '级联合阶「符镖」T1 → T3：11 → 20 伤',
      canEquip: true,
      blockReason: null,
    });
    expect(cascadePreview.afterPerk).toContain('双镖齐发');
    expect(cascadePreview.detailNote).toBe('成长特性：单镖高速索敌 → 双镖齐发索敌（冷却 0.34s）');

    // 4. 三连级联合阶：符镖 T1 + T1 + T2 + T3 → T4（命中全部 3 个槽位下标）
    const tripleCascadePlayer: ShopPlayerSnapshot = {
      ...thunderBase,
      weapons: [
        { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const triplePreview = previewWeaponPurchase(tripleCascadePlayer, {
      weaponId: 'talisman_dart',
      tier: 1,
      name: '符镖',
    });
    expect(triplePreview).toMatchObject({
      isMerge: true,
      isCascadeMerge: true,
      resultingTier: 4,
      beforeDamage: 11,
      afterDamage: 26,
      matchedSlotIndices: [1, 2, 0],
      afterPerk: '三连镖暴雨连射',
      summaryText: '级联合阶「符镖」T1 → T4：11 → 26 伤',
      canEquip: true,
    });

    // 5. 雷公徒 4 槽全满且不可合成 -> 精准阻断与右侧卖旧腾槽指引
    const blockedPreview = previewWeaponPurchase(cascadePlayer, {
      weaponId: 'bronze_bell',
      tier: 1,
      name: '铜铃',
    });
    expect(blockedPreview).toMatchObject({
      weaponId: 'bronze_bell',
      weaponName: '铜铃',
      tier: 1,
      isMerge: false,
      isCascadeMerge: false,
      resultingTier: 1,
      beforeDamage: null,
      afterDamage: 22,
      matchedSlotIndices: [],
      canEquip: false,
      blockReason: '武器 4 槽已满（右侧可卖旧腾槽）',
      summaryText: '无法直接装备「铜铃」：武器 4 槽已满（右侧可卖旧腾槽）',
    });
    expect(blockedPreview.detailNote).toContain('震波强退');

    // 6. 全量 8 兵刃 × 4 阶（32 组合）巡检：零英文枚举泄漏，且伤害严格逐阶递增
    expect(SHOP_WEAPON_SPECS).toHaveLength(8);
    const emptyWeaponsBase: ShopPlayerSnapshot = { ...lanternBase, weapons: [] };
    const englishEnumRe =
      /\b(brush_edge|talisman_dart|lantern_flame|ink_bolt|bronze_bell|paper_umbrella|abacus_bead|incense_burner|melee|projectile|aura|orbit|hazard|common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc)\b/i;
    const tiers: readonly WeaponTier[] = [1, 2, 3, 4];
    for (const spec of SHOP_WEAPON_SPECS) {
      let prevDmg = 0;
      for (const tier of tiers) {
        const p = previewWeaponPurchase(emptyWeaponsBase, {
          weaponId: spec.id,
          tier,
          name: tier > 1 ? `${spec.name} · T${tier}` : spec.name,
        });
        expect(p.afterDamage).toBeGreaterThan(prevDmg);
        prevDmg = p.afterDamage;
        const combined = [
          p.weaponName,
          p.roleTag,
          p.beforePerk ?? '',
          p.afterPerk,
          p.summaryText,
          p.detailNote,
          p.blockReason ?? '',
        ].join(' ');
        expect(combined).not.toMatch(englishEnumRe);
      }
    }
  });

  it('buildShopShelfViewModels enriches weapon slots with tier accents (T1-T4), damage/cooldown subtitle, roleTag, tierPerk, and sold-state guards', () => {
    const rng = new SeededRng('track-b-weapon-vm');
    const base = createInitialShopPlayer('thunder_disciple', 200);
    // 装备烬门灯芯 + 笔锋 T1：
    // - 笔锋 T1：可合成 T2（synergyMatched = true, mergePreviewTier = 2）
    // - 灯火 T2：命中烬门 affinitySects（synergyMatched = true, accentColor = frost）
    // - 纸伞 T3：未命中烬门且不可合成（synergyMatched = false, accentColor = #9A6BB8）
    // - 符镖 T4：绝品阶位（isLegendary = true, accentColor = lanternWarm）
    // - 已售笔锋 T1：mergePreviewTier 必须为 null 且 synergyMatched 必须为 false
    const player: ShopPlayerSnapshot = {
      ...base,
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    };
    const opened = openNightShop(14, player, [], rng);
    const customState: ShopState = {
      ...opened,
      slots: [
        {
          slotIndex: 0,
          category: 'weapon',
          id: 'wp_t1_merge',
          weaponId: 'brush_edge',
          tier: 1,
          name: '笔锋',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: false,
          shortEffect: SHOP_WEAPON_SPECS_BY_ID.brush_edge.shortEffect,
          roleTag: SHOP_WEAPON_SPECS_BY_ID.brush_edge.roleTag,
          tierPerk: SHOP_WEAPON_SPECS_BY_ID.brush_edge.tierPerkByTier[1],
        },
        {
          slotIndex: 1,
          category: 'weapon',
          id: 'wp_t2_affinity',
          weaponId: 'lantern_flame',
          tier: 2,
          name: '灯火 · T2',
          basePrice: 28,
          price: 28,
          locked: false,
          sold: false,
          shortEffect: SHOP_WEAPON_SPECS_BY_ID.lantern_flame.shortEffect,
        },
        {
          slotIndex: 2,
          category: 'weapon',
          id: 'wp_t3_plain',
          weaponId: 'paper_umbrella',
          tier: 3,
          name: '纸伞 · T3',
          basePrice: 58,
          price: 58,
          locked: false,
          sold: false,
          shortEffect: SHOP_WEAPON_SPECS_BY_ID.paper_umbrella.shortEffect,
        },
        {
          slotIndex: 3,
          category: 'weapon',
          id: 'wp_t4_legendary',
          weaponId: 'talisman_dart',
          tier: 4,
          name: '符镖 · T4',
          basePrice: 72,
          price: 72,
          locked: false,
          sold: false,
          shortEffect: SHOP_WEAPON_SPECS_BY_ID.talisman_dart.shortEffect,
        },
        {
          slotIndex: 4,
          category: 'weapon',
          id: 'wp_t1_sold',
          weaponId: 'brush_edge',
          tier: 1,
          name: '笔锋',
          basePrice: 12,
          price: 12,
          locked: false,
          sold: true,
          shortEffect: SHOP_WEAPON_SPECS_BY_ID.brush_edge.shortEffect,
        },
      ],
    };

    const models = buildShopShelfViewModels(customState, player);
    expect(models[0]).toMatchObject({
      categoryLabel: '武器',
      rarity: WEAPON_TIER_RARITY[1],
      isLegendary: false,
      accentColor: WEAPON_TIER_ACCENT[1],
      subtitle: 'T1 兵刃 · 18 伤 · 0.55s',
      mergePreviewTier: 2,
      synergyTag: '近战横扫',
      synergyMatched: true,
      ownedBadge: '120° 弧扫击退',
      canBuy: true,
      disabledReason: null,
    });
    expect(models[1]).toMatchObject({
      categoryLabel: '武器',
      rarity: 'uncommon',
      isLegendary: false,
      accentColor: UI_THEME.elements.frost,
      subtitle: 'T2 兵刃 · 30 伤 · 1.05s',
      mergePreviewTier: null,
      synergyTag: '烬系爆燃',
      synergyMatched: true,
      ownedBadge: '88范围炽焰灼烧',
      canBuy: true,
    });
    expect(models[2]).toMatchObject({
      categoryLabel: '武器',
      rarity: 'rare',
      isLegendary: false,
      accentColor: '#9A6BB8',
      subtitle: 'T3 兵刃 · 27 伤 · 0.35s',
      mergePreviewTier: null,
      synergyTag: '环绕弹反',
      synergyMatched: false,
      ownedBadge: '2 伞扩环疾旋',
      canBuy: true,
    });
    expect(models[3]).toMatchObject({
      categoryLabel: '武器',
      rarity: 'legendary',
      isLegendary: true,
      accentColor: UI_THEME.lanternWarm,
      subtitle: 'T4 兵刃 · 26 伤 · 0.34s',
      mergePreviewTier: null,
      synergyTag: '远程连射',
      synergyMatched: false,
      ownedBadge: '三连镖暴雨连射',
      canBuy: true,
    });
    // 已售出兵刃：绝不渲染幻影合并徽标或流派高亮
    expect(models[4]).toMatchObject({
      mergePreviewTier: null,
      synergyMatched: false,
      canBuy: false,
      disabledReason: '已售罄',
    });

    // 满 4 槽不可合成时带可操作中文提示
    const full4Player: ShopPlayerSnapshot = {
      ...player,
      weapons: [
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 },
        { id: 'abacus_bead', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const fullModels = buildShopShelfViewModels(customState, full4Player);
    expect(fullModels[0]!.canBuy).toBe(true); // 笔锋 T1 可合成，仍可购买
    expect(fullModels[1]!.canBuy).toBe(false);
    expect(fullModels[1]!.disabledReason).toBe('武器 4 槽已满（右侧可卖旧腾槽）');
  });

  it('ShopUI renders weapon hover cascade-merge chain highlight, target empty-slot preview, post-merge glow, 4/4 blocked banner, night-change reset, and zero vw/vh CSS', () => {
    class WeaponInteractiveEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: WeaponInteractiveEl[] = [];
      parent: WeaponInteractiveEl | null = null;
      ownerDocument: WeaponInteractiveDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      private listeners = new Map<string, (() => void)[]>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: WeaponInteractiveDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: WeaponInteractiveEl): WeaponInteractiveEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: WeaponInteractiveEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: WeaponInteractiveEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, handler: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
      }
      dispatch(type: string): void {
        const list = this.listeners.get(type) ?? [];
        for (const fn of list) fn();
      }
      querySelectorAll(selector: string): WeaponInteractiveEl[] {
        if (selector.startsWith('.')) {
          const cls = selector.slice(1);
          return this.findAll((el) => el.classList.contains(cls));
        }
        return [];
      }
      findByClass(cls: string): WeaponInteractiveEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: WeaponInteractiveEl) => boolean): WeaponInteractiveEl[] {
        const res: WeaponInteractiveEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      collectAllText(): string {
        const parts: string[] = [];
        if (this.textContent) parts.push(this.textContent);
        for (const c of this.children) parts.push(c.collectAllText());
        return parts.join(' ');
      }
    }

    class WeaponInteractiveDoc {
      defaultView = null;
      head: WeaponInteractiveEl;
      private byId = new Map<string, WeaponInteractiveEl>();
      constructor() {
        this.head = new WeaponInteractiveEl(this, 'head');
      }
      getElementById(id: string): WeaponInteractiveEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): WeaponInteractiveEl {
        const el = new WeaponInteractiveEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new WeaponInteractiveDoc();
    const root = new WeaponInteractiveEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      // 1. 样式表零 vw/vh 且包含所有兵刃货架新增选择器
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('.iw-weapon-preview-banner');
      expect(styleEl.textContent).toContain('.iw-weapon-preview-banner.is-merge-upgrade');
      expect(styleEl.textContent).toContain('.iw-weapon-preview-banner.is-blocked');
      expect(styleEl.textContent).toContain('.iw-weapon-preview-detail');
      expect(styleEl.textContent).toContain('.iw-weapon-slot.is-just-bought');
      expect(styleEl.textContent).toContain('.iw-weapon-slot.is-weapon-target-slot');

      const rng = new SeededRng('track-b-weapon-shop-ui');
      const base = createInitialShopPlayer('thunder_disciple', 200);
      // 雷公徒 3/4 槽位：槽 0 符镖 T1、槽 1 笔锋 T1、槽 2 符镖 T2、槽 3 空
      const initialPlayer: ShopPlayerSnapshot = {
        ...base,
        weapons: [
          { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
          { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
          { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        ],
      };

      const opened = openNightShop(7, initialPlayer, [], rng);
      const state: ShopState = {
        ...opened,
        slots: [
          {
            slotIndex: 0,
            category: 'weapon',
            id: 'wp_slot_0',
            weaponId: 'talisman_dart',
            tier: 1,
            name: '符镖',
            basePrice: 12,
            price: 12,
            locked: false,
            sold: false,
            shortEffect: SHOP_WEAPON_SPECS_BY_ID.talisman_dart.shortEffect,
          },
          {
            slotIndex: 1,
            category: 'weapon',
            id: 'wp_slot_1',
            weaponId: 'bronze_bell',
            tier: 1,
            name: '铜铃',
            basePrice: 15,
            price: 15,
            locked: false,
            sold: false,
            shortEffect: SHOP_WEAPON_SPECS_BY_ID.bronze_bell.shortEffect,
          },
          ...opened.slots.slice(2),
        ],
      };

      // 2. 首次渲染：零误闪 .is-just-bought，兵刃预览横幅默认隐藏
      shopUI.update(state, initialPlayer);
      expect(root.findAll((e) => e.classList.contains('is-just-bought'))).toHaveLength(0);
      const banner0 = root.findByClass('iw-weapon-preview-banner')!;
      expect(banner0.style.display).toBe('none');
      expect(banner0.classList.contains('is-visible')).toBe(false);

      const shelfCards0 = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      const weaponSlots0 = root.findAll((e) => e.classList.contains('iw-weapon-slot'));
      expect(weaponSlots0).toHaveLength(4);

      // 3. 悬停槽 0 级联合阶兵刃「符镖 T1」：横幅亮 .is-merge-upgrade 且链条内槽 0 与槽 2 同时亮 .is-merge-match！
      shelfCards0[0]!.dispatch('mouseenter');
      expect(banner0.style.display).toBe('flex');
      expect(banner0.classList.contains('is-visible')).toBe(true);
      expect(banner0.classList.contains('is-merge-upgrade')).toBe(true);
      expect(banner0.classList.contains('is-blocked')).toBe(false);
      expect(banner0.collectAllText()).toContain('级联合阶「符镖」T1 → T3：11 → 20 伤');
      expect(banner0.findByClass('iw-weapon-preview-detail')!.textContent).toContain('双镖齐发索敌');
      expect(weaponSlots0[0]!.classList.contains('is-merge-match')).toBe(true);
      expect(weaponSlots0[1]!.classList.contains('is-merge-match')).toBe(false);
      expect(weaponSlots0[2]!.classList.contains('is-merge-match')).toBe(true);
      expect(weaponSlots0[3]!.classList.contains('is-weapon-target-slot')).toBe(false);

      // 移出悬停：横幅隐藏，高亮全清
      shelfCards0[0]!.dispatch('mouseleave');
      expect(banner0.style.display).toBe('none');
      expect(root.findAll((e) => e.classList.contains('is-merge-match'))).toHaveLength(0);

      // 4. 悬停/聚焦槽 1 新装备「铜铃 T1」：横幅显示常规装备预览，且空槽 #4（下标 3）亮 .is-weapon-target-slot！
      const bellBuyBtn = shelfCards0[1]!.findByClass('iw-shelf-buy-btn')!;
      bellBuyBtn.dispatch('focusin');
      expect(banner0.style.display).toBe('flex');
      expect(banner0.classList.contains('is-visible')).toBe(true);
      expect(banner0.classList.contains('is-merge-upgrade')).toBe(false);
      expect(banner0.classList.contains('is-blocked')).toBe(false);
      expect(banner0.collectAllText()).toContain('预览装备「铜铃 · T1」：22 伤 · 2s');
      expect(weaponSlots0[3]!.classList.contains('is-weapon-target-slot')).toBe(true);
      expect(root.findAll((e) => e.classList.contains('is-merge-match'))).toHaveLength(0);

      bellBuyBtn.dispatch('focusout');
      expect(banner0.style.display).toBe('none');
      expect(root.findAll((e) => e.classList.contains('is-weapon-target-slot'))).toHaveLength(0);

      // 5. 购入槽 0「符镖 T1」触发级联合阶（长度 3 → 2，[笔锋 T1, 符镖 T3]）：新合出的槽 1 必须亮 .is-just-bought！
      const boughtMerge = buyShelfItem(state, initialPlayer, 0, rng);
      expect(boughtMerge.ok).toBe(true);
      expect(boughtMerge.player.weapons).toHaveLength(2);
      expect(boughtMerge.player.weapons[1]).toMatchObject({ id: 'talisman_dart', tier: 3 });

      shopUI.update(boughtMerge.state, boughtMerge.player);
      const weaponSlotsAfterMerge = root.findAll((e) => e.classList.contains('iw-weapon-slot'));
      expect(weaponSlotsAfterMerge[0]!.classList.contains('is-just-bought')).toBe(false);
      expect(weaponSlotsAfterMerge[1]!.classList.contains('is-just-bought')).toBe(true);
      expect(weaponSlotsAfterMerge[1]!.collectAllText()).toContain('符镖');
      expect(weaponSlotsAfterMerge[1]!.collectAllText()).toContain('T3');

      // 6. 满 4/4 槽位悬停无法合成的新兵刃「香炉 T1」：横幅亮 .is-blocked 且零目标槽高亮
      const full4Player: ShopPlayerSnapshot = {
        ...boughtMerge.player,
        weapons: [
          { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
          { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
          { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 },
          { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
        ],
      };
      const blockedState: ShopState = {
        ...boughtMerge.state,
        slots: [
          {
            slotIndex: 0,
            category: 'weapon',
            id: 'wp_blocked',
            weaponId: 'incense_burner',
            tier: 1,
            name: '香炉',
            basePrice: 14,
            price: 14,
            locked: false,
            sold: false,
            shortEffect: SHOP_WEAPON_SPECS_BY_ID.incense_burner.shortEffect,
          },
          ...boughtMerge.state.slots.slice(1),
        ],
      };
      shopUI.update(blockedState, full4Player);
      const blockedCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      blockedCards[0]!.dispatch('mouseenter');
      const blockedBanner = root.findByClass('iw-weapon-preview-banner')!;
      expect(blockedBanner.classList.contains('is-visible')).toBe(true);
      expect(blockedBanner.classList.contains('is-blocked')).toBe(true);
      expect(blockedBanner.classList.contains('is-merge-upgrade')).toBe(false);
      expect(blockedBanner.collectAllText()).toContain('武器 4 槽已满（右侧可卖旧腾槽）');
      expect(root.findAll((e) => e.classList.contains('is-weapon-target-slot'))).toHaveLength(0);
      expect(root.findAll((e) => e.classList.contains('is-merge-match'))).toHaveLength(0);

      // 全界面纯中文零英文枚举泄漏
      expect(root.collectAllText()).not.toMatch(
        /\b(brush_edge|talisman_dart|lantern_flame|ink_bolt|bronze_bell|paper_umbrella|abacus_bead|incense_burner|common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc)\b/i,
      );

      // 7. 卖出一把兵刃（长度减少且无升阶）后清空 .is-just-bought
      const afterSellPlayer: ShopPlayerSnapshot = {
        ...full4Player,
        weapons: full4Player.weapons.slice(0, 3),
      };
      shopUI.update(blockedState, afterSellPlayer);
      expect(
        root.findAll((e) => e.classList.contains('iw-weapon-slot') && e.classList.contains('is-just-bought')),
      ).toHaveLength(0);

      // 8. 再次购入并跨夜（第 8 夜）：清空新购兵刃高亮与悬停预览横幅
      const addedAgainPlayer: ShopPlayerSnapshot = {
        ...afterSellPlayer,
        weapons: [...afterSellPlayer.weapons, { id: 'paper_umbrella', tier: 1, cooldownRemaining: 0 }],
      };
      shopUI.update(blockedState, addedAgainPlayer);
      const slotsBeforeNextNight = root.findAll((e) => e.classList.contains('iw-weapon-slot'));
      expect(slotsBeforeNextNight[3]!.classList.contains('is-just-bought')).toBe(true);

      const nextNightState = openNightShop(8, addedAgainPlayer, [], rng);
      shopUI.update(nextNightState, addedAgainPlayer);
      expect(
        root.findAll((e) => e.classList.contains('iw-weapon-slot') && e.classList.contains('is-just-bought')),
      ).toHaveLength(0);
      expect(root.findByClass('iw-weapon-preview-banner')!.style.display).toBe('none');
    } finally {
      shopUI.destroy();
    }
  });

  it('720p Night Market fit: inlines weapon merge badge inside .iw-shelf-badges, floats all 3 preview banners out-of-flow, and avoids sold-card double-opacity', () => {
    class FitMockEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: FitMockEl[] = [];
      parent: FitMockEl | null = null;
      ownerDocument: FitMockDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: FitMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: FitMockEl): FitMockEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: FitMockEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: FitMockEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): FitMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAll(pred: (el: FitMockEl) => boolean): FitMockEl[] {
        const res: FitMockEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
    }

    class FitMockDoc {
      defaultView = null;
      head: FitMockEl;
      private byId = new Map<string, FitMockEl>();
      constructor() {
        this.head = new FitMockEl(this, 'head');
      }
      getElementById(id: string): FitMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): FitMockEl {
        const el = new FitMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new FitMockDoc();
    const root = new FitMockEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      // 1. 严格零 vw/vh 单位
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);

      // 2. 右栏区块为浮层定位锚点，3 类悬停预览横幅全部脱离文档流（零抖动）
      expect(css).toMatch(/\.iw-overview-block\s*\{[^}]*position:\s*relative;/);
      for (const selector of [
        '\\.iw-wick-preview-banner',
        '\\.iw-weapon-preview-banner',
        '\\.iw-stat-preview-banner',
      ]) {
        const rule = css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`));
        expect(rule, `${selector} rule missing`).not.toBeNull();
        expect(rule![0]).toContain('position: absolute;');
        expect(rule![0]).toContain('pointer-events: none;');
      }

      // 3. 已售罄卡片不叠乘整卡低透明度，仅淡化主体并保持按钮清晰可读
      const soldCardRule = css.match(/\.iw-shelf-card\.is-sold\s*\{[^}]*\}/);
      expect(soldCardRule).not.toBeNull();
      expect(soldCardRule![0]).toContain('opacity: 1;');
      expect(soldCardRule![0]).not.toContain('opacity: 0.42');
      expect(css).toMatch(/\.iw-shelf-card\.is-sold\s+\.iw-shelf-body\s*\{[^}]*opacity:\s*0\.48;/);
      expect(css).toMatch(
        /\.iw-shelf-card\.is-sold\s+\.iw-shelf-buy-btn:disabled\s*\{[^}]*opacity:\s*0\.88;/,
      );

      // 4. DOM 结构：.iw-shelf-merge-badge 与 .iw-shelf-tag 并排落在 .iw-shelf-badges 内，且 .iw-shelf-body 与 .iw-shelf-actions 分离
      const rng = new SeededRng('shop-720p-fit-regression');
      const basePlayer = createInitialShopPlayer('lantern_bearer', 200);
      const player: ShopPlayerSnapshot = {
        ...basePlayer,
        weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
      };
      const opened = openNightShop(14, player, [], rng);
      const state: ShopState = {
        ...opened,
        slots: [
          {
            slotIndex: 0,
            category: 'weapon',
            id: 'wp_merge_inline',
            weaponId: 'brush_edge',
            tier: 1,
            name: '笔锋',
            basePrice: 12,
            price: 12,
            locked: false,
            sold: false,
            shortEffect: SHOP_WEAPON_SPECS_BY_ID.brush_edge.shortEffect,
          },
          {
            slotIndex: 1,
            category: 'item',
            id: 'it_sold_contrast',
            itemId: 'bamboo_sandals',
            rarity: 'common',
            name: '青竹草履',
            basePrice: 12,
            price: 12,
            locked: false,
            sold: true,
            shortEffect: '轻身走位，护甲略薄',
          },
          ...opened.slots.slice(2),
        ],
      };

      shopUI.update(state, player);
      const cards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      expect(cards).toHaveLength(8);

      const mergeCard = cards[0]!;
      const body = mergeCard.findByClass('iw-shelf-body');
      const actions = mergeCard.findByClass('iw-shelf-actions');
      expect(body).not.toBeNull();
      expect(actions).not.toBeNull();
      // .iw-shelf-actions 必须是卡片直接子节点而非 .iw-shelf-body 的后代，确保售罄淡化不影响按钮可读性
      expect(actions!.parent).toBe(mergeCard);
      expect(body!.findByClass('iw-shelf-actions')).toBeNull();

      const badgesRow = body!.findByClass('iw-shelf-badges')!;
      const mergeBadge = mergeCard.findByClass('iw-shelf-merge-badge')!;
      expect(mergeBadge.parent).toBe(badgesRow);
      expect(badgesRow.children[0]).toBe(mergeBadge);
      expect(mergeBadge.textContent).toBe('✦ 可合成 T2！');

      const effectEl = body!.findByClass('iw-shelf-effect')!;
      expect(effectEl.title).toBe(SHOP_WEAPON_SPECS_BY_ID.brush_edge.shortEffect);

      const soldCard = cards[1]!;
      expect(soldCard.classList.contains('is-sold')).toBe(true);
      expect(soldCard.findByClass('iw-shelf-body')).not.toBeNull();
      const soldBtn = soldCard.findByClass('iw-shelf-buy-btn')!;
      expect(soldBtn.disabled).toBe(true);
      expect(soldBtn.textContent).toBe('已售罄');

      // 5. [P2-1 严审回归] 待选符牌包/秘籍卷轴期间，右栏灯芯卖出与兵刃卖出按钮全部禁用（防 Tab+Enter 背景篡改商店状态）
      const playerWithWicksAndWeapons: ShopPlayerSnapshot = {
        ...player,
        wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
        weapons: [
          { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
          { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        ],
      };
      const pendingPackState: ShopState = {
        ...state,
        pendingCardPack: {
          sourceSlotIndex: 6,
          remainingPicks: 1,
          choices: [
            { id: 'pk_1', element: 'ember', rank: 6, seal: 'none' },
            { id: 'pk_2', element: 'frost', rank: 7, seal: 'none' },
          ],
          packName: '夜市符牌包',
        },
      };
      const pendingShopUI = new ShopUI({
        onSellWick: () => {},
        onSellWeapon: () => {},
      });
      const pendingRoot = new FitMockEl(doc, 'div');
      pendingShopUI.mount(pendingRoot as unknown as HTMLElement);
      try {
        pendingShopUI.update(pendingPackState, playerWithWicksAndWeapons);
        const overviewCol = pendingRoot.findAll((e) => e.classList.contains('iw-shop-col'))[2]!;
        const sellBtnsInOverview = overviewCol.findAll(
          (e) => e.tagName === 'BUTTON' && e.classList.contains('iw-btn-ghost'),
        );
        expect(sellBtnsInOverview.length).toBeGreaterThanOrEqual(3); // 1 卖灯芯 + 2 卖兵刃
        for (const btn of sellBtnsInOverview) {
          expect(btn.disabled).toBe(true);
          expect(btn.title).toContain('符牌包');
        }
      } finally {
        pendingShopUI.destroy();
      }

      // 6. [§18 互斥提醒回归] 泼墨全收 ↔ 燃灰窑 双向互斥提示与关闭正向高亮
      const playerWithAshKiln: ShopPlayerSnapshot = {
        ...player,
        wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
      };
      const allInPreview = previewWickPurchaseResonance(playerWithAshKiln, {
        wickId: 'wick_all_in_ink',
        name: '泼墨全收',
        sect: 'misc',
        isTwin: false,
      });
      expect(allInPreview.conflictWarning).toContain('燃灰窑');
      expect(allInPreview.conflictBadgeLabel).toBe('互斥·燃灰窑');

      const playerWithAllIn: ShopPlayerSnapshot = {
        ...player,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      };
      const ashPreview = previewWickPurchaseResonance(playerWithAllIn, {
        wickId: 'wick_ash_kiln',
        name: '燃灰窑',
        sect: 'ember',
        isTwin: false,
      });
      expect(ashPreview.conflictWarning).toContain('泼墨全收');
      expect(ashPreview.conflictBadgeLabel).toBe('互斥·泼墨全收');

      // 无冲突灯芯时 conflictWarning 保持 null
      const cleanPreview = previewWickPurchaseResonance(playerWithAshKiln, {
        wickId: 'wick_remnant_ember',
        name: '余烬',
        sect: 'ember',
        isTwin: false,
      });
      expect(cleanPreview.conflictWarning).toBeNull();
      expect(cleanPreview.conflictBadgeLabel).toBeNull();

      // 货架视图模型同步展示互斥短标且关闭正向 synergyMatched 高亮
      const conflictShopState: ShopState = {
        ...state,
        slots: [
          {
            slotIndex: 0,
            category: 'wick',
            id: 'wk_all_in_conflict',
            wickId: 'wick_all_in_ink',
            sect: 'misc',
            rarity: 'rare',
            isTwin: false,
            name: '泼墨全收',
            shortEffect: '全牌计分，≥3张散牌×2.6',
            basePrice: 30,
            price: 30,
            locked: false,
            sold: false,
          },
          ...state.slots.slice(1),
        ],
      };
      const conflictSlots = buildShopShelfViewModels(conflictShopState, playerWithAshKiln);
      expect(conflictSlots[0]!.synergyTag).toBe('互斥·燃灰窑');
      expect(conflictSlots[0]!.synergyMatched).toBe(false);
    } finally {
      shopUI.destroy();
    }
  });

  it('首次夜市（第 1 夜）3 步轻量化指引：computeFirstShopGuidance + ShopUI 渲染、推荐角标、收起持久化与第 2 夜自动隐藏', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 55);
    const n1Player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [],
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    const rng = new SeededRng('first-shop-guide-test');
    const n1Shop = openNightShop(1, n1Player, [], rng, { wickPoolMode: 'full' });

    // 1. 第 1 夜开店：0 灯芯 -> 1/3 优先推荐左栏可买灯芯
    const g1 = computeFirstShopGuidance(n1Shop, n1Player)!;
    expect(g1).not.toBeNull();
    expect(g1.stage).toBe('buy_wick');
    expect(g1.stepLabel).toBe('初入夜市 · 1/3');
    expect(g1.wickDone).toBe(false);
    expect(g1.recommendedSlotIndices.length).toBeGreaterThanOrEqual(1);
    for (const idx of g1.recommendedSlotIndices) {
      expect(n1Shop.slots[idx]!.category).toBe('wick');
      expect(g1.recommendedBadgeBySlot[idx]).toBe('荐 · 首选灯芯');
    }

    // 2. 买下推荐灯芯后 -> 2/3 推荐兵刃（优先同名合成）/ 器物，且 wickDone = true；
    // [P1-1 回归] 接着买下第 2 件兵刃/器物进入 ready 后，即使再点「刷新货架」使 soldCount 归零，也不得倒退回 2/3！
    const buyWick = buyShelfItem(n1Shop, n1Player, g1.recommendedSlotIndices[0]!, rng, {
      wickPoolMode: 'full',
    });
    expect(buyWick.ok).toBe(true);
    if (!buyWick.ok) return;
    const g2 = computeFirstShopGuidance(buyWick.state, buyWick.player)!;
    expect(g2.wickDone).toBe(true);
    expect(g2.stage).toBe('buy_power');
    expect(g2.recommendedSlotIndices.length).toBeGreaterThanOrEqual(1);

    const buyPower = buyShelfItem(
      buyWick.state,
      buyWick.player,
      g2.recommendedSlotIndices[0]!,
      rng,
      { wickPoolMode: 'full' },
    );
    expect(buyPower.ok).toBe(true);
    if (!buyPower.ok) return;
    const g3 = computeFirstShopGuidance(buyPower.state, buyPower.player)!;
    expect(g3.stage).toBe('ready');
    expect(g3.wickDone).toBe(true);
    expect(g3.powerDone).toBe(true);

    const richAfterBuy: ShopPlayerSnapshot = { ...buyPower.player, inkDrops: 60 };
    const rerolled = rerollShop(buyPower.state, richAfterBuy, rng, { wickPoolMode: 'full' });
    expect(rerolled.ok).toBe(true);
    if (rerolled.ok) {
      expect(rerolled.state.slots.every((s) => !s.sold)).toBe(true);
      const gAfterReroll = computeFirstShopGuidance(rerolled.state, rerolled.player)!;
      expect(gAfterReroll.stage).toBe('ready');
      expect(gAfterReroll.powerDone).toBe(true);
      expect(gAfterReroll.highlightNextBtn).toBe(true);
    }

    // 3. 若余墨买不起任何灯芯且有便宜货 -> 回退推荐兵刃/器物而不卡死
    const poorPlayer: ShopPlayerSnapshot = { ...n1Player, inkDrops: 12 };
    const gPoor = computeFirstShopGuidance(n1Shop, poorPlayer)!;
    expect(gPoor.stage === 'buy_power' || gPoor.stage === 'ready').toBe(true);

    // 4. 若打开符牌包/秘籍弹窗 -> 切换为 resolve_pack 提示且不亮「继续出战」按钮
    const pendingState: ShopState = {
      ...n1Shop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        packId: 'pack_basic',
        packName: '素墨牌包',
        remainingPicks: 1,
        choices: [n1Player.deck[0]!],
      },
    };
    const gPending = computeFirstShopGuidance(pendingState, n1Player)!;
    expect(gPending.stage).toBe('resolve_pack');
    expect(gPending.highlightNextBtn).toBe(false);
    expect(gPending.recommendedSlotIndices).toEqual([]);

    // 5. 第 2 夜夜市恒返回 null（老夜零打扰）
    const n2Shop = openNightShop(2, buyWick.player, [], new SeededRng('n2-shop'), {
      wickPoolMode: 'full',
    });
    expect(computeFirstShopGuidance(n2Shop, buyWick.player)).toBeNull();

    // 6. ShopUI DOM 渲染 + 点击「收起 ×」后写入存储且隐藏指引条与货架「荐」标 + 老存档 onboarding completed 自动隐藏
    type Listener = (ev: Record<string, unknown>) => void;
    class GuideMockEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: GuideMockEl[] = [];
      ownerDocument: GuideMockDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: GuideMockDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: GuideMockEl): GuideMockEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: GuideMockEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: GuideMockEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      findByClass(cls: string): GuideMockEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      findAllByClass(cls: string): GuideMockEl[] {
        const out: GuideMockEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class GuideMockDoc {
      defaultView: { localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void } };
      head: GuideMockEl;
      storage = new Map<string, string>();
      private byId = new Map<string, GuideMockEl>();
      constructor() {
        this.head = new GuideMockEl(this, 'head');
        const map = this.storage;
        this.defaultView = {
          localStorage: {
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => {
              map.set(k, v);
            },
          },
        };
      }
      getElementById(id: string): GuideMockEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): GuideMockEl {
        const el = new GuideMockEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new GuideMockDoc();
    const root = new GuideMockEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(n1Shop, n1Player);
      const strip = root.findByClass('iw-shop-guide-strip')!;
      expect(strip.style.display).toBe('flex');
      expect(strip.allText()).toContain('初入夜市 · 1/3');
      expect(root.findAllByClass('iw-shelf-guide-pill').length).toBeGreaterThanOrEqual(1);

      // 点击「收起 ×」：立即隐藏指引条、清除货架「荐」标并写入持久化键
      root.findByClass('iw-shop-guide-dismiss')!.click();
      expect(strip.style.display).toBe('none');
      expect(root.findAllByClass('iw-shelf-guide-pill')).toHaveLength(0);
      expect(doc.storage.get('inkwick_shop_guide_dismissed_v1')).toBe('1');

      // 新建 ShopUI 实例读取到已关闭存储 -> 自动不显示；显式 showFirstShopGuide: true 仍可预览
      const ui2 = new ShopUI();
      const root2 = new GuideMockEl(doc, 'div');
      ui2.mount(root2 as unknown as HTMLElement);
      try {
        ui2.update(n1Shop, n1Player);
        expect(root2.findByClass('iw-shop-guide-strip')!.style.display).toBe('none');
        ui2.update(n1Shop, n1Player, { showFirstShopGuide: true });
        expect(root2.findByClass('iw-shop-guide-strip')!.style.display).toBe('flex');
      } finally {
        ui2.destroy();
      }

      // [P1-2 回归] 存储仅含 inkwick_meta_save_v1 (totalRuns >= 1) 且无 onboarding_v1 时：老玩家自动抑制指引条，显式 showFirstShopGuide: true 仍可预览
      const vetDoc = new GuideMockDoc();
      vetDoc.storage.set(
        META_SAVE_KEY,
        JSON.stringify({ lifetimeStats: { totalRuns: 1 } }),
      );
      const vetRoot = new GuideMockEl(vetDoc, 'div');
      const vetUi = new ShopUI();
      vetUi.mount(vetRoot as unknown as HTMLElement);
      try {
        vetUi.update(n1Shop, n1Player);
        expect(vetRoot.findByClass('iw-shop-guide-strip')!.style.display).toBe('none');
        expect(vetRoot.findAllByClass('iw-shelf-guide-pill')).toHaveLength(0);
        vetUi.update(n1Shop, n1Player, { showFirstShopGuide: true });
        expect(vetRoot.findByClass('iw-shop-guide-strip')!.style.display).toBe('flex');
      } finally {
        vetUi.destroy();
      }
    } finally {
      ui.destroy();
    }
  });

  it('独立严审红测 [P1-2, P1-3, P1-4, P2-3]：符牌包刷新不倒退、卖灯芯不误亮添战力、互斥/异门灯芯不贴凑共鸣与隐蔽冲突提示', () => {
    const base = createInitialShopPlayer('lantern_bearer', 60);
    const n1Player: ShopPlayerSnapshot = {
      ...base,
      wicks: [],
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    const rng = new SeededRng('audit-shop-p1-repro');
    const n1Shop = openNightShop(1, n1Player, [], rng, { wickPoolMode: 'full' });

    // [P1-2] 买 1 枚灯芯 + 买符牌包并选 1 张牌（deck.length = 41）-> ready -> 刷新货架后绝不倒退回 2/3
    const wickSlotIdx = n1Shop.slots.findIndex((s) => s.category === 'wick');
    const packSlotIdx = n1Shop.slots.findIndex((s) => s.category === 'card_pack');
    const boughtWick = buyShelfItem(n1Shop, n1Player, wickSlotIdx, rng, { wickPoolMode: 'full' });
    expect(boughtWick.ok).toBe(true);
    if (!boughtWick.ok) return;
    const boughtPack = buyShelfItem(boughtWick.state, boughtWick.player, packSlotIdx, rng, {
      wickPoolMode: 'full',
    });
    expect(boughtPack.ok).toBe(true);
    if (!boughtPack.ok) return;
    const picked = pickCardFromPack(boughtPack.state, boughtPack.player, 0);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.player.deck).toHaveLength(41);
    expect(computeFirstShopGuidance(picked.state, picked.player)!.stage).toBe('ready');

    const richPackPlayer: ShopPlayerSnapshot = { ...picked.player, inkDrops: 60 };
    const afterPackReroll = rerollShop(picked.state, richPackPlayer, rng, { wickPoolMode: 'full' });
    expect(afterPackReroll.ok).toBe(true);
    if (afterPackReroll.ok) {
      const gAfter = computeFirstShopGuidance(afterPackReroll.state, afterPackReroll.player)!;
      expect(gAfter.stage).toBe('ready');
      expect(gAfter.powerDone).toBe(true);
    }

    // [P1-3] 买首枚灯芯后卖出（wicks 归 0，仅剩低墨买得起兵刃但买不起灯芯）：soldCount 残留绝不可把 powerDone 误判为 true！
    const soldBack = sellWickInShop(boughtWick.state, boughtWick.player, 0, { wickPoolMode: 'full' });
    expect(soldBack.ok).toBe(true);
    if (!soldBack.ok) return;
    const lowInkAfterSell: ShopPlayerSnapshot = { ...soldBack.player, inkDrops: 12 };
    const expensiveOtherWicks: ShopState = {
      ...soldBack.state,
      slots: soldBack.state.slots.map((s) =>
        s.category === 'wick' && !s.sold
          ? { ...s, price: 30 }
          : s.category === 'weapon' && !s.sold
            ? { ...s, price: 12 }
            : s,
      ),
    };
    const gAfterSell = computeFirstShopGuidance(expensiveOtherWicks, lowInkAfterSell)!;
    expect(gAfterSell.wickDone).toBe(false);
    expect(gAfterSell.powerDone).toBe(false);
    expect(gAfterSell.stage).toBe('buy_power');
    expect(gAfterSell.recommendedSlotIndices.length).toBeGreaterThanOrEqual(1);

    // [P1-4] 已装燃灰窑且货架仅剩互斥「泼墨全收」可买时（其余槽太贵买不起，未售出任何非灯芯）：
    // 绝不推荐该互斥槽，更不可标成「荐 · 凑共鸣」；
    // 若兜底选中非共鸣灯芯（如已装烬门而买得起霜门灯芯），标签必须为「荐 · 添灯芯」而非「荐 · 凑共鸣」
    const playerAsh: ShopPlayerSnapshot = {
      ...n1Player,
      inkDrops: 32,
      wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
    };
    const conflictOnlyState: ShopState = {
      ...n1Shop,
      slots: n1Shop.slots.map((s, idx) =>
        idx === 0
          ? {
              slotIndex: 0,
              category: 'wick' as const,
              id: 'wk_conflict_only',
              wickId: 'wick_all_in_ink',
              sect: 'misc' as const,
              rarity: 'rare' as const,
              isTwin: false,
              name: '泼墨全收',
              shortEffect: '全牌计分，≥3张散牌×2.6',
              basePrice: 30,
              price: 30,
              locked: false,
              sold: false,
            }
          : { ...s, price: 99, sold: false },
      ),
    };
    const gConflict = computeFirstShopGuidance(conflictOnlyState, playerAsh)!;
    expect(gConflict.recommendedSlotIndices).not.toContain(0);
    expect(gConflict.recommendedBadgeBySlot[0]).toBeUndefined();
    expect(gConflict.stage).toBe('ready');

    const nonSynergyWickState: ShopState = {
      ...n1Shop,
      slots: n1Shop.slots.map((s, idx) =>
        idx === 0
          ? {
              slotIndex: 0,
              category: 'wick' as const,
              id: 'wk_frost_only',
              wickId: 'wick_winter_ink',
              sect: 'frost' as const,
              rarity: 'common' as const,
              isTwin: false,
              name: '寒砚',
              shortEffect: '霜牌计分+15筹',
              basePrice: 14,
              price: 14,
              locked: false,
              sold: false,
            }
          : { ...s, price: 99, sold: false },
      ),
    };
    const gNonSyn = computeFirstShopGuidance(nonSynergyWickState, playerAsh)!;
    expect(gNonSyn.recommendedSlotIndices).toEqual([0]);
    expect(gNonSyn.recommendedBadgeBySlot[0]).toBe('荐 · 添灯芯');

    // [P1-2 跳过符牌包后刷新] 通过 computeFirstShopGuidance options.powerAcquiredThisNight 记住本夜已购非灯芯
    const gSkipReroll = computeFirstShopGuidance(nonSynergyWickState, playerAsh, WICKS_BY_ID, {
      powerAcquiredThisNight: true,
    })!;
    expect(gSkipReroll.stage).toBe('ready');
    expect(gSkipReroll.powerDone).toBe(true);

    // [P2-3] 隐蔽冲突提醒：牌组含 >=2 张墨封时悬停「泼墨全收」提示伴弃墨爆失效；已装「断弦」时悬停「玄冰魄」提示留手冲突
    const inkSealDeck = n1Player.deck.map((c, idx) =>
      idx < 2 ? { ...c, seal: 'ink_seal' as const } : c,
    );
    const inkSealPlayer: ShopPlayerSnapshot = { ...n1Player, deck: inkSealDeck };
    const inkSealPreview = previewWickPurchaseResonance(inkSealPlayer, {
      wickId: 'wick_all_in_ink',
      name: '泼墨全收',
      sect: 'misc',
      isTwin: false,
    });
    expect(inkSealPreview.conflictWarning).toContain('墨封');

    const snappedPlayer: ShopPlayerSnapshot = {
      ...n1Player,
      wicks: [{ id: 'wick_snapped_string', sect: 'ember', stacks: 0 }],
    };
    const rimePreview = previewWickPurchaseResonance(snappedPlayer, {
      wickId: 'wick_eternal_rime',
      name: '玄冰魄',
      sect: 'frost',
      isTwin: false,
    });
    expect(rimePreview.conflictWarning).toContain('断弦');

    // 反向校验：已装「藏霜袖」悬停「断弦」时，角标与警示文案必须严格对齐真名「藏霜袖」与真实倍率「×3.0」
    const sleevePlayer: ShopPlayerSnapshot = {
      ...n1Player,
      wicks: [{ id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 }],
    };
    const snappedPreview = previewWickPurchaseResonance(sleevePlayer, {
      wickId: 'wick_snapped_string',
      name: '断弦',
      sect: 'ember',
      isTwin: false,
    });
    expect(snappedPreview.conflictBadgeLabel).toBe('互斥·藏霜袖');
    expect(snappedPreview.conflictWarning).toContain('藏霜袖');
    expect(snappedPreview.conflictWarning).toContain('×3.0');
  });

  it('夜市构筑主力诀谱标：十牌型诀谱等级与秘籍卷轴弹窗按 deriveBuildTargetProfile 精确标注 ✦ 主力（零 vw/vh 与英文枚举泄漏）', () => {
    // 1. 纯函数 buildManualPackChoicesViewModel：传 wicks 时精确标出主力牌型，未传/无核心芯时保持向后兼容
    const straightWicks: readonly WickState[] = [
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
    ];
    const choicesWithBuild = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair', 'straight', 'straight_flush'] },
      { pair: 1, straight: 2, straight_flush: 1 },
      straightWicks,
    );
    expect(choicesWithBuild[0]!.isBuildCore).toBeUndefined();
    expect(choicesWithBuild[1]!.isBuildCore).toBe(true);
    expect(choicesWithBuild[1]!.buildBadge).toBe('推顺子');
    expect(choicesWithBuild[2]!.isBuildCore).toBe(true);

    const choicesWithoutWicks = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair', 'straight', 'flush'] },
      { pair: 1, straight: 1, flush: 1 },
    );
    expect(choicesWithoutWicks.every((c) => c.isBuildCore === undefined)).toBe(true);

    // 2. ShopUI DOM：右栏「十牌型诀谱等级」与「秘籍卷轴弹窗」均精确挂上 .iw-manual-core-tag「✦ 主力」
    class ManualTagEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: ManualTagEl[] = [];
      ownerDocument: ManualTagDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Array<() => void>>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: ManualTagDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: ManualTagEl): ManualTagEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: ManualTagEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: ManualTagEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn();
      }
      findAll(pred: (el: ManualTagEl) => boolean): ManualTagEl[] {
        const res: ManualTagEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): ManualTagEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class ManualTagDoc {
      defaultView = null;
      head: ManualTagEl;
      private byId = new Map<string, ManualTagEl>();
      constructor() {
        this.head = new ManualTagEl(this, 'head');
      }
      getElementById(id: string): ManualTagEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ManualTagEl {
        const el = new ManualTagEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new ManualTagDoc();
    const root = new ManualTagEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);
    try {
      const rng = new SeededRng('shop-manual-core-tag');
      const basePlayer = createInitialShopPlayer('frost_wanderer', 120);

      // 2a. 无核心构筑灯芯 -> 零「✦ 主力」标签
      const plainPlayer: ShopPlayerSnapshot = { ...basePlayer, wicks: [] };
      const baseShop = openNightShop(3, plainPlayer, [], rng);
      shopUI.update(baseShop, plainPlayer);
      expect(root.findAll((el) => el.classList.contains('iw-manual-core-tag'))).toHaveLength(0);

      // 2b. 装备单枚「步雷诀」且打开秘籍卷轴弹窗（含对子/顺子/同顺）-> 右栏十诀谱与弹窗卡片均精确给顺子/同顺挂「✦ 主力」
      const straightPlayer: ShopPlayerSnapshot = {
        ...basePlayer,
        wicks: straightWicks,
      };
      const manualModalState: ShopState = {
        ...baseShop,
        pendingManualPack: {
          slotIndex: 7,
          packName: '雷门秘籍',
          choices: ['pair', 'straight', 'straight_flush'],
          remainingPicks: 1,
          levelsPerPick: 1,
        },
      };
      shopUI.update(manualModalState, straightPlayer);

      const coreCells = root.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.classList.contains('is-build-core'),
      );
      expect(coreCells.map((el) => el.dataset.handType)).toEqual(['straight', 'straight_flush']);
      for (const cell of coreCells) {
        expect(cell.findByClass('iw-manual-core-tag')?.textContent).toBe('✦ 主力');
      }
      const pairCell = root.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'pair',
      )[0]!;
      expect(pairCell.findByClass('iw-manual-core-tag')).toBeNull();

      const scrollCards = root.findAll((el) => el.classList.contains('iw-manual-scroll-card'));
      expect(scrollCards).toHaveLength(3);
      expect(scrollCards[0]!.classList.contains('is-build-core')).toBe(false);
      expect(scrollCards[0]!.findByClass('iw-manual-core-tag')).toBeNull();
      expect(scrollCards[1]!.classList.contains('is-build-core')).toBe(true);
      expect(scrollCards[1]!.findByClass('iw-manual-core-tag')?.textContent).toBe('✦ 主力');
      expect(scrollCards[2]!.classList.contains('is-build-core')).toBe(true);
      expect(scrollCards[2]!.findByClass('iw-manual-core-tag')?.textContent).toBe('✦ 主力');

      // 2c. 切换到 2 霜构筑 -> 右栏精确切到 flush / straight_flush，且全界面零英文枚举、样式零 vw/vh
      const frostPlayer: ShopPlayerSnapshot = {
        ...basePlayer,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        ],
      };
      shopUI.update(baseShop, frostPlayer);
      const frostCoreCells = root.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.classList.contains('is-build-core'),
      );
      expect(frostCoreCells.map((el) => el.dataset.handType)).toEqual(['flush', 'straight_flush']);

      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).toContain('.iw-manual-core-tag');
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);

      // 2d. 顶栏过夜满血提示 + 灯芯空槽标题 + 通用加牌 Toast 自动补全具体牌名与新牌高亮（零侵入兼容 ArenaScene）
      expect(root.findByClass('iw-shop-fullhp-pill')?.textContent).toBe('✦ 过夜已回满生命');
      const emptyWickLabels = root
        .findAll((el) => el.classList.contains('iw-wick-empty-label'))
        .map((el) => el.textContent);
      expect(emptyWickLabels.length).toBeGreaterThan(0);
      expect(emptyWickLabels.every((t) => t === '灯芯空槽')).toBe(true);

      const addedCard = { id: 'card_thunder_2_shop_new', element: 'thunder' as const, rank: 2, seal: 'none' as const };
      shopUI.setToast('已购入新符牌（消耗 10 墨）');
      shopUI.update(baseShop, {
        ...frostPlayer,
        deck: [...frostPlayer.deck, addedCard],
      });
      expect(root.findByClass('iw-shop-toast')?.textContent).toBe('已购入新符牌「雷 2」（消耗 10 墨）');
      expect(root.findByClass('iw-deck-added-banner')?.textContent).toBe('✦ 刚收入牌库：雷 2');
      const highlightedCards = root.findAll(
        (el) => el.classList.contains('iw-deck-card') && el.classList.contains('is-just-added'),
      );
      expect(highlightedCards).toHaveLength(1);
      expect(highlightedCards[0]!.dataset.cardId).toBe('card_thunder_2_shop_new');
      expect(highlightedCards[0]!.findByClass('iw-deck-card-new-tag')?.textContent).toBe('新');

      // 2e. 符牌包 4 选 2 弹窗：无蜡封牌不渲染说明，带蜡封牌下方精确直显中文蜡封名与 shortEffect
      let pickedPackIdx = -1;
      const packShopUI = new ShopUI({
        onPickPackCard: (idx) => {
          pickedPackIdx = idx;
        },
      });
      const packRoot = new ManualTagEl(doc, 'div');
      packShopUI.mount(packRoot as unknown as HTMLElement);
      try {
        const packState: ShopState = {
          ...baseShop,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '四色封蜡包',
            choices: [
              { id: 'pk_plain', element: 'ember', rank: 6, seal: 'none' },
              { id: 'pk_gold', element: 'thunder', rank: 8, seal: 'gold_wax' },
              { id: 'pk_glaze', element: 'frost', rank: 9, seal: 'glaze' },
              { id: 'pk_cinnabar', element: 'ember', rank: 7, seal: 'cinnabar' },
            ],
            remainingPicks: 2,
          },
        };
        packShopUI.update(packState, frostPlayer);
        const packCols = packRoot.findAll((el) => el.classList.contains('iw-pack-card-col'));
        expect(packCols).toHaveLength(4);
        expect(packCols[0]!.findByClass('iw-pack-seal-desc')).toBeNull();
        expect(packCols[1]!.findByClass('iw-pack-seal-desc')?.textContent).toContain('金蜡 · ');
        expect(packCols[1]!.findByClass('iw-pack-seal-desc')?.classList.contains('is-seal-gold_wax')).toBe(true);
        expect(packCols[2]!.findByClass('iw-pack-seal-desc')?.textContent).toContain('琉璃 · ');
        expect(packCols[2]!.findByClass('iw-pack-seal-desc')?.classList.contains('is-seal-glaze')).toBe(true);
        expect(packCols[3]!.findByClass('iw-pack-seal-desc')?.textContent).toContain('朱砂 · ');
        expect(packCols[3]!.findByClass('iw-pack-seal-desc')?.classList.contains('is-seal-cinnabar')).toBe(true);

        const packCardEl = packCols[1]!.findByClass('iw-card')!;
        packCardEl.click();
        expect(pickedPackIdx).toBe(1);

        const choicesRule = css.match(/\.iw-pack-choices\s*\{[^}]*\}/)?.[0] ?? '';
        expect(choicesRule).toContain('align-items: flex-start');
        const cinnabarPackRule = css.match(/\.iw-pack-seal-desc\.is-seal-cinnabar\s*\{[^}]*\}/)?.[0] ?? '';
        expect(cinnabarPackRule).not.toMatch(/border-color:\s*(#C8|rgba?\(200|red|orange)/i);
        expect(packRoot.allText()).not.toMatch(
          /\b(gold_wax|glaze|cinnabar|ink_seal|ember|frost|thunder|shadow)\b/i,
        );
      } finally {
        packShopUI.destroy();
      }

      expect(root.allText()).not.toMatch(
        /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|common|uncommon|rare|legendary|ember|frost|thunder|shadow|misc)\b/i,
      );
    } finally {
      shopUI.destroy();
    }
  });

  it('第 2–5 夜夜市构筑养成闭环：同阶段灯芯顺位诊断（真实 scoreHand 增伤验算）+ 中栏 5 流派构筑向改牌导引 + ShopUI 端到端 DOM 闭环', () => {
    const rng = new SeededRng('n25-shop-craft-order');
    const basePlayer = createInitialShopPlayer('frost_wanderer', 140);

    // 1. analyzeWickOrderOptimization：严格按 scoring.ts 同阶段校验 + 真实 scoreHand 增伤验算
    // 1a. on_score 逆序：[断桥雪(×1.42), 冰裂(+12倍)] -> 执行 moves 后真实分严格提升且逆序归零
    const badFrostOrder: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const frostOpt = analyzeWickOrderOptimization(badFrostOrder)!;
    expect(frostOpt).not.toBeNull();
    expect(frostOpt.phase).toBe('on_score');
    expect(frostOpt.phaseLabel).toBe('总分结算');
    expect(frostOpt.tipText).toContain('冰裂');
    expect(frostOpt.tipText).toContain('断桥雪');
    expect(frostOpt.moves).toHaveLength(1);

    let reorderedPlayer: ShopPlayerSnapshot = { ...basePlayer, wicks: badFrostOrder };
    for (const step of frostOpt.moves) {
      const res = reorderWicks(reorderedPlayer, step.fromIndex, step.toIndex);
      expect(res.ok).toBe(true);
      reorderedPlayer = res.player;
    }
    expect(reorderedPlayer.wicks.map((w) => w.id)).toEqual(['wick_ice_crack', 'wick_snow_bridge']);
    expect(analyzeWickOrderOptimization(reorderedPlayer.wicks)).toBeNull();

    const flushHand: readonly Card[] = [
      { id: 'sf_2', element: 'frost', rank: 2, seal: 'none' },
      { id: 'sf_5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'sf_7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'sf_9', element: 'frost', rank: 9, seal: 'none' },
    ];
    const evalBefore = evaluateHand(flushHand, collectHandEvalOptions(badFrostOrder, WICKS_BY_ID));
    const scoreBefore = scoreHand(evalBefore, {
      handStatsTable: HAND_BASE_STATS,
      wicks: badFrostOrder,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng(1),
    }).finalScore;
    const evalAfter = evaluateHand(
      flushHand,
      collectHandEvalOptions(reorderedPlayer.wicks, WICKS_BY_ID),
    );
    const scoreAfter = scoreHand(evalAfter, {
      handStatsTable: HAND_BASE_STATS,
      wicks: reorderedPlayer.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng(1),
    }).finalScore;
    expect(scoreAfter).toBeGreaterThan(scoreBefore);

    // 1b. 三阶同阶段逆序：[断桥雪(×), 百家灯(+/×), 冰裂(+)] -> 经 moves 排成 [冰裂, 百家灯, 断桥雪]
    let triPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
    };
    const triOpt = analyzeWickOrderOptimization(triPlayer.wicks)!;
    expect(triOpt).not.toBeNull();
    for (const step of triOpt.moves) {
      triPlayer = reorderWicks(triPlayer, step.fromIndex, step.toIndex).player;
    }
    expect(triPlayer.wicks.map((w) => w.id)).toEqual([
      'wick_ice_crack',
      'wick_hundred_schools',
      'wick_snow_bridge',
    ]);
    expect(analyzeWickOrderOptimization(triPlayer.wicks)).toBeNull();

    // 1c. on_held_card 逆序：[玄冰魄(×1.25), 藏霜袖(+4倍)] & on_card_scored 逆序：[青瓷脆(×1.15), 余烬(+4倍)]
    const heldOpt = analyzeWickOrderOptimization([
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
    ])!;
    expect(heldOpt).not.toBeNull();
    expect(heldOpt.phase).toBe('on_held_card');
    expect(heldOpt.phaseLabel).toBe('留手结算');

    const cardOpt = analyzeWickOrderOptimization([
      { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
    ])!;
    expect(cardOpt).not.toBeNull();
    expect(cardOpt.phase).toBe('on_card_scored');
    expect(cardOpt.phaseLabel).toBe('逐牌结算');

    // 1d. 跨两阶段同时逆序：[玄冰魄(held ×), 断桥雪(score ×), 藏霜袖(held +), 冰裂(score +)] -> 一次性清空两阶段逆序
    let multiPhasePlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
    };
    const multiOpt = analyzeWickOrderOptimization(multiPhasePlayer.wicks)!;
    expect(multiOpt).not.toBeNull();
    for (const step of multiOpt.moves) {
      multiPhasePlayer = reorderWicks(multiPhasePlayer, step.fromIndex, step.toIndex).player;
    }
    expect(analyzeWickOrderOptimization(multiPhasePlayer.wicks)).toBeNull();

    // 1e. 严防跨阶段、规则不交/互斥与满槽零乘算误报（审计 P1-1 回归）：
    // - 跨阶段不互扰
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      ]),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ]),
    ).toBeNull();
    expect(analyzeWickOrderOptimization([{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }])).toBeNull();
    // - 5 张出牌下同素(>=4)不可融合：[并蒂·冰火盏, 冰裂] 交集为空
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ]),
    ).toBeNull();
    // - handTypes 严格不相交：[断桥雪, 双响] / [断桥雪, 纸面具] / [泼墨全收, 冰裂]
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ]),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ]),
    ).toBeNull();
    // 天鼓芯补强非顺雷成牌 ×1.2 后，与纸面具（三条 +6倍）在含雷三条上真实同发，能检出正收益换位
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ]),
    ).not.toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ]),
    ).toBeNull();
    // - 互斥融合 / 融合元素与法术元素不交：[并蒂·冰火盏, 并蒂·暗雷芯] & [并蒂·冰火盏, 惊蛰铃]
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      ]),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      ]),
    ).toBeNull();
    // - 空壳灯在 5 槽已满时（emptySlots=0）实际 ×1.0 不误报；2 槽留空时正常报逆序
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_hollow_lantern', sect: 'shadow', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ]),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_hollow_lantern', sect: 'shadow', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ]),
    ).not.toBeNull();
    // - 泼墨全收 + 燃灰窑：燃灰窑仅剩 per_burned_this_night(+倍) 生效，逆序时提醒把燃灰窑放左、正序返 null
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ]),
    ).not.toBeNull();
    expect(
      analyzeWickOrderOptimization([
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ]),
    ).toBeNull();

    // 2. computeShopDeckCraftGuidance：覆盖 5 套流派 + 推荐牌 100% 通过资格校验不变量
    const shopN3 = openNightShop(3, basePlayer, [], rng);

    // 2a. 霜门同素 + 青瓷脆：默认染霜、推荐 dye/incinerate + 琉璃蜡封，推荐牌全部符合资格
    const frostCraftPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    };
    const frostCraft = computeShopDeckCraftGuidance(shopN3, frostCraftPlayer)!;
    expect(frostCraft).not.toBeNull();
    expect(frostCraft.defaultDyeElement).toBe('frost');
    expect(frostCraft.recommendedModes).toEqual(['dye', 'incinerate']);
    expect(frostCraft.recommendedSeal).toBe('glaze');
    expect(frostCraft.summaryText).toContain('霜牌');
    const frostDeckVm = buildDeckOverviewViewModel(shopN3, frostCraftPlayer);
    const frostById = new Map(frostCraftPlayer.deck.map((c) => [c.id, c]));
    for (const mode of ['incinerate', 'dye', 'duplicate', 'apply_seal', 'tune_up', 'tune_down'] as const) {
      for (const cid of frostCraft.recommendedCardIdsByMode[mode]) {
        const card = frostById.get(cid)!;
        expect(
          getDeckCardActionEligibility(card, mode, frostDeckVm, {
            dyeTargetElement: frostCraft.defaultDyeElement,
            sealTarget: frostCraft.recommendedSeal ?? 'cinnabar',
          }).eligible,
        ).toBe(true);
      }
    }

    // 霜牌占比 >= 55% 时自动切为推荐 duplicate / apply_seal
    const heavyFrostDeck = basePlayer.deck.map((c, idx) =>
      idx < 26 ? { ...c, element: 'frost' as const } : c,
    );
    const heavyFrostCraft = computeShopDeckCraftGuidance(shopN3, {
      ...frostCraftPlayer,
      deck: heavyFrostDeck,
    })!;
    expect(heavyFrostCraft.recommendedModes).toEqual(['duplicate', 'apply_seal']);

    // 2b. 雷门顺子：默认染雷；雷牌 >= 35% 且中段点数齐整时，recommendedModes 与 summaryText 严格对齐（审计 P1-2）
    const thunderCraftPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      ],
    };
    const thunderCraft = computeShopDeckCraftGuidance(shopN3, thunderCraftPlayer)!;
    expect(thunderCraft.defaultDyeElement).toBe('thunder');
    expect(thunderCraft.recommendedModes).toContain('dye');

    const balancedThunderDeck = basePlayer.deck.map((c, idx) =>
      idx < 16 ? { ...c, element: 'thunder' as const } : c,
    );
    const balancedThunderCraft = computeShopDeckCraftGuidance(shopN3, {
      ...thunderCraftPlayer,
      deck: balancedThunderDeck,
    })!;
    expect(balancedThunderCraft.recommendedModes).toEqual(['incinerate', 'apply_seal']);
    expect(balancedThunderCraft.summaryText).toContain('封蜡');
    expect(balancedThunderCraft.summaryText).not.toContain('调点');

    // 2b-2. 单雷芯 + 双引（均等 40 张牌库）：融合兜底优先已装备的雷元素（审计 P2-3）
    const twinThunderCraft = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      ],
    })!;
    expect(twinThunderCraft.summaryText).toContain('雷');

    // 2c. 影门三条 + 暗针：自动主攻 1–3 点，推荐 duplicate/incinerate，tune_up 指向 focusRank-1
    const needlePlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ],
    };
    const needleCraft = computeShopDeckCraftGuidance(shopN3, needlePlayer)!;
    expect(needleCraft.defaultDyeElement).toBe('shadow');
    expect(needleCraft.recommendedModes).toEqual(['duplicate', 'incinerate']);
    expect(needleCraft.summaryText).toContain('暗针主攻');
    expect(needleCraft.recommendedCardIdsByMode.duplicate.length).toBeGreaterThan(0);

    // 2d. 并蒂·冰火盏：当霜少于烬时 defaultDyeElement 自动选 'frost' 平衡 2+2，焚化推荐非烬/霜牌
    const unevenFusionDeck = basePlayer.deck.map((c, idx) =>
      idx === 10 && c.element === 'frost' ? { ...c, element: 'ember' as const } : c,
    );
    const fusionCraftPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: unevenFusionDeck,
      wicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
    };
    const fusionCraft = computeShopDeckCraftGuidance(shopN3, fusionCraftPlayer)!;
    expect(fusionCraft.defaultDyeElement).toBe('frost');
    expect(fusionCraft.summaryText).toContain('烬+霜');
    const fusionById = new Map(unevenFusionDeck.map((c) => [c.id, c]));
    for (const cid of fusionCraft.recommendedCardIdsByMode.incinerate) {
      const card = fusionById.get(cid)!;
      expect(card.element === 'thunder' || card.element === 'shadow').toBe(true);
    }

    // 2e. 燃灰窑伴弃 + 泼墨全收混搭蜡封灯芯：recommendedSeal 与 summaryText 严格对齐（审计 P1-2）
    const kilnCraft = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
    })!;
    expect(kilnCraft.recommendedSeal).toBe('ink_seal');
    expect(kilnCraft.recommendedModes).toEqual(['apply_seal', 'duplicate']);
    expect(kilnCraft.summaryText).toContain('墨封');

    const allInWithGlazeCraft = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    })!;
    expect(allInWithGlazeCraft.recommendedSeal).toBe('glaze');
    expect(allInWithGlazeCraft.summaryText).toContain('琉璃');

    const allInWithKilnCraft = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ],
    })!;
    expect(allInWithKilnCraft.recommendedSeal).toBe('cinnabar');
    expect(allInWithKilnCraft.summaryText).toContain('朱砂');

    // 3. ShopUI DOM 端到端闭环：一键优化灯芯顺位 + 智能默认染墨元素 + 目标牌「荐」标 + 第 1 夜零冲突
    class CraftDomEl {
      tagName: string;
      id = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: CraftDomEl[] = [];
      ownerDocument: CraftDomDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Array<() => void>>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: CraftDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: CraftDomEl): CraftDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: CraftDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: CraftDomEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        if (this.disabled) return;
        for (const fn of this.listeners.get('click') ?? []) fn();
      }
      findAll(pred: (el: CraftDomEl) => boolean): CraftDomEl[] {
        const res: CraftDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): CraftDomEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class CraftDomDoc {
      defaultView = null;
      head: CraftDomEl;
      private byId = new Map<string, CraftDomEl>();
      constructor() {
        this.head = new CraftDomEl(this, 'head');
      }
      getElementById(id: string): CraftDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): CraftDomEl {
        const el = new CraftDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const domDoc = new CraftDomDoc();
    const domRoot = new CraftDomEl(domDoc, 'div');
    let livePlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
    };
    const shopN2 = openNightShop(2, livePlayer, [], new SeededRng('n2-dom-loop'));
    const liveShopUI = new ShopUI({
      onReorderWicks: (from, to) => {
        const res = reorderWicks(livePlayer, from, to);
        livePlayer = res.player;
        liveShopUI.update(shopN2, livePlayer);
      },
    });
    liveShopUI.mount(domRoot as unknown as HTMLElement);
    try {
      // 3a. [审计 P2-1] 第 1 夜初入指引激活期（即使已带 2 枚逆序灯芯！）：
      // 未完成态同时静音中栏改牌导引与右栏顺位条；完成态（3/3）中栏仍与「第 1 夜可先跳过改牌」一致保持静音
      const shopN1 = openNightShop(1, livePlayer, [], new SeededRng('n1-defer-check'));
      liveShopUI.update(
        shopN1,
        {
          ...livePlayer,
          wicks: [{ id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }],
          weapons: livePlayer.weapons.slice(0, 1),
        },
        { showFirstShopGuide: true },
      );
      expect(domRoot.findByClass('iw-deck-craft-guide')).toBeNull();
      // 首夜未完成指引（resolve_pack）即使持有 2 枚逆序灯芯也静音右栏顺位条，避免抢初入指引焦点
      liveShopUI.update(
        {
          ...shopN1,
          pendingCardPack: {
            sourceSlotIndex: 6,
            choices: [{ id: 'n1_pk', element: 'frost', rank: 5, seal: 'none' }],
            remainingPicks: 1,
          },
        },
        livePlayer,
        { showFirstShopGuide: true },
      );
      expect(domRoot.findByClass('iw-wick-order-bar')).toBeNull();
      expect(domRoot.findByClass('iw-deck-craft-guide')).toBeNull();
      // 首夜完成态（3/3）中栏仍与「第 1 夜可先跳过改牌」一致保持静音
      liveShopUI.update(shopN1, livePlayer, { showFirstShopGuide: true });
      expect(domRoot.findByClass('iw-deck-craft-guide')).toBeNull();

      // 3b. 第 2 夜霜门逆序灯芯：右栏弹出顺位诊断条与「一键优化」，中栏渲染构筑导引并高亮染墨/焚化
      liveShopUI.update(shopN2, livePlayer);
      const orderBar = domRoot.findByClass('iw-wick-order-bar');
      expect(orderBar).not.toBeNull();
      expect(orderBar!.allText()).toContain('总分结算可增伤');
      expect(orderBar!.allText()).toContain('冰裂');

      const craftGuideEl = domRoot.findByClass('iw-deck-craft-guide');
      expect(craftGuideEl).not.toBeNull();
      expect(craftGuideEl!.allText()).toContain('霜门推同素');

      const recBtns = domRoot.findAll((el) => el.classList.contains('is-craft-service-rec'));
      expect(recBtns.some((b) => b.textContent.includes('染墨'))).toBe(true);
      expect(recBtns.some((b) => b.textContent.includes('焚化'))).toBe(true);

      // 3c. 点击「一键优化」-> 同步换位为 [冰裂, 断桥雪]、诊断条消失且底部 toast 明确反馈
      domRoot.findByClass('iw-wick-opt-btn')!.click();
      expect(livePlayer.wicks.map((w) => w.id)).toEqual(['wick_ice_crack', 'wick_snow_bridge']);
      expect(domRoot.findByClass('iw-wick-order-bar')).toBeNull();
      expect(domRoot.findByClass('iw-shop-toast')?.textContent).toContain('已按同阶段「先加后乘」优化灯芯顺位');
      expect(domRoot.findByClass('iw-shop-toast')?.textContent).toMatch(/\+\d+%/);

      // 3d. 点击「染墨」-> 自动预选当前构筑目标元素「霜」（取代旧硬编码「烬」），且给非霜牌打「荐」标
      const dyeBtnEl = domRoot.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('染墨 '),
      )[0]!;
      dyeBtnEl.click();
      const modeBanner = domRoot.findByClass('iw-deck-mode-banner');
      expect(modeBanner).not.toBeNull();
      expect(modeBanner!.allText()).toContain('染墨 → 霜');
      const recCards = domRoot.findAll((el) => el.classList.contains('is-craft-rec'));
      expect(recCards.length).toBeGreaterThan(0);
      expect(recCards.length).toBeLessThanOrEqual(6);
      const deckCardMap = new Map(livePlayer.deck.map((c) => [c.id, c]));
      for (const rc of recCards) {
        expect(rc.findByClass('iw-deck-card-rec-tag')?.textContent).toBe('荐');
        expect(deckCardMap.get(rc.dataset.cardId!)?.element).not.toBe('frost');
      }

      // 3d-2. [审计 P2-2] 停留在染墨模式中切换为雷门灯芯 -> 未手动切元素时自动同步为「染墨 → 雷」；跨夜后自动复位 browse 模式
      liveShopUI.update(shopN2, {
        ...livePlayer,
        wicks: [
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
          { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        ],
      });
      expect(domRoot.findByClass('iw-deck-mode-banner')?.allText()).toContain('染墨 → 雷');
      liveShopUI.update(shopN3, livePlayer);
      expect(domRoot.findByClass('iw-deck-mode-banner')).toBeNull();

      // 3e. 存在未决符牌包弹窗时，「一键优化」按钮禁用
      const badOrderAgain: ShopPlayerSnapshot = {
        ...livePlayer,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      };
      liveShopUI.update(
        {
          ...shopN2,
          pendingCardPack: {
            sourceSlotIndex: 6,
            choices: [{ id: 'tmp_p1', element: 'frost', rank: 5, seal: 'none' }],
            remainingPicks: 1,
          },
        },
        badOrderAgain,
      );
      expect(domRoot.findByClass('iw-wick-opt-btn')?.disabled).toBe(true);

      // 3f. 样式 §7 与英文枚举安全红线校验
      const cssText = domDoc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).not.toMatch(/\d+(vw|vh)\b/i);
      for (const selRe of [
        /\.iw-wick-order-bar\s*\{[^}]*\}/,
        /\.iw-deck-craft-guide\s*\{[^}]*\}/,
        /\.iw-deck-card\.is-craft-rec\s*\{[^}]*\}/,
        /\.iw-deck-card-rec-tag\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
      expect(domRoot.allText()).not.toMatch(
        /\b(on_score|on_held_card|on_card_scored|high_card|pair|two_pair|three_of_a_kind|flush|straight|ember|frost|thunder|shadow|gold_wax|glaze|cinnabar|ink_seal)\b/i,
      );
    } finally {
      liveShopUI.destroy();
    }
  });

  it('previews wick sell impact accurately (sect drops, dual-sect, stacks, discount, hundred-schools, safe slot) and guides card pack picks with copy caps & ShopUI DOM', () => {
    const basePlayer = createInitialShopPlayer('frost_wanderer', 140);

    // 1. previewWickSellImpact: 越界返回 null
    expect(previewWickSellImpact(basePlayer, -1)).toBeNull();
    expect(previewWickSellImpact(basePlayer, 0)).toBeNull();
    expect(previewWickSellImpact(basePlayer, 1.5)).toBeNull();

    // 1a. 3霜卖1降为2霜
    const threeFrost: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const drop3to2 = previewWickSellImpact(threeFrost, 0)!;
    expect(drop3to2.hasWarning).toBe(true);
    expect(drop3to2.sectDrops).toHaveLength(1);
    expect(drop3to2.sectDrops[0]).toMatchObject({
      sect: 'frost',
      beforeCount: 3,
      afterCount: 2,
      lostRequiredCount: 3,
      fallbackRequiredCount: 2,
    });
    expect(drop3to2.summaryText).toContain('降为');

    // 1b. 2霜卖1失去共鸣
    const twoFrost: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: threeFrost.wicks.slice(0, 2),
    };
    const drop2to1 = previewWickSellImpact(twoFrost, 1)!;
    expect(drop2to1.hasWarning).toBe(true);
    expect(drop2to1.sectDrops[0]!.fallbackTierLabel).toBeNull();
    expect(drop2to1.summaryText).toContain('失去「2霜');

    // 1c. 5霜卖1失去5门派终极质变
    const fiveFrost: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    };
    const drop5to4 = previewWickSellImpact(fiveFrost, 0)!;
    expect(drop5to4.hasWarning).toBe(true);
    expect(drop5to4.detailNote).toContain('5 门派终极质变');

    // 1d. [P1-2 严审回归] 4霜卖普通件「藏霜袖」维持3霜：安全腾槽；但卖核心规则灯芯「断桥雪」或「玄冰魄」须精准预警规则/手牌上限损失
    const fourFrost: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: fiveFrost.wicks.slice(0, 4),
    };
    const safe4to3 = previewWickSellImpact(fourFrost, 3)!;
    expect(safe4to3.hasWarning).toBe(false);
    expect(safe4to3.sectDrops).toHaveLength(0);
    expect(safe4to3.lostRuleNotes).toEqual([]);
    expect(safe4to3.summaryText).toContain('安全腾槽');

    const snowRuleLoss = previewWickSellImpact(fourFrost, 0)!;
    expect(snowRuleLoss.hasWarning).toBe(true);
    expect(snowRuleLoss.lostRuleNotes).toContain('将失去「4 张成同素」规则');
    expect(snowRuleLoss.summaryText).toContain('4 张成同素');

    const handLimitLoss = previewWickSellImpact(
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
          { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
        ],
      },
      0,
    )!;
    expect(handLimitLoss.hasWarning).toBe(true);
    expect(handLimitLoss.lostRuleNotes).toContain('手牌上限将 -1');
    expect(
      previewWickSellImpact(
        {
          ...basePlayer,
          wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
        },
        0,
      )!.lostRuleNotes,
    ).toContain('将失去「4 张成顺子」规则');
    expect(
      previewWickSellImpact(
        {
          ...basePlayer,
          wicks: [{ id: 'wick_twin_channel', sect: 'misc', stacks: 0 }],
        },
        0,
      )!.lostRuleNotes,
    ).toContain('将失去「对子 1+1 融合」规则');
    expect(
      previewWickSellImpact(
        {
          ...basePlayer,
          wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
        },
        0,
      )!.lostRuleNotes,
    ).toContain('将失去「全牌计分」规则');

    // 1e. 并蒂双门派同时降双档（3烬->2烬 且 2霜->1霜失去）
    const dualDropPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      ],
    };
    const dualDrop = previewWickSellImpact(dualDropPlayer, 0)!;
    expect(dualDrop.hasWarning).toBe(true);
    expect(dualDrop.sectDrops.map((d) => d.sect)).toEqual(['ember', 'frost']);

    // 1f. 永久叠层清零 / 夜市商灯折扣失效 / 临时灯芯 0 墨 / 百家灯主门派严格对齐 scoring.ts
    const stackedPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 12 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0, temporary: true },
      ],
    };
    const stackPreview = previewWickSellImpact(stackedPlayer, 0)!;
    expect(stackPreview.hasWarning).toBe(true);
    expect(stackPreview.lostStacks).toBe(12);
    expect(stackPreview.summaryText).toContain('×12 层永久成长');

    const peddlerPreview = previewWickSellImpact(stackedPlayer, 1)!;
    expect(peddlerPreview.hasWarning).toBe(true);
    expect(peddlerPreview.losesShopDiscount).toBe(true);
    expect(peddlerPreview.summaryText).toContain('折扣将立即恢复原价');

    const tempPreview = previewWickSellImpact(stackedPlayer, 2)!;
    expect(tempPreview.hasWarning).toBe(false);
    expect(tempPreview.refund).toBe(0);
    expect(tempPreview.isTemporary).toBe(true);
    expect(tempPreview.detailNote).toContain('临时灯芯返还 0 墨');

    const hundredSchoolsPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      ],
    };
    // 卖唯一主霜门 -> 主门派 3->2 预警
    const hsDrop = previewWickSellImpact(hundredSchoolsPlayer, 1)!;
    expect(hsDrop.hasWarning).toBe(true);
    expect(hsDrop.distinctSectDrop).toEqual({ before: 3, after: 2 });
    // 卖重复主烬门的并蒂灯芯（虽会掉2霜共鸣，但不降主门派种类数：余下仍有 ember/frost/misc）
    const hsDualSamePrimary = previewWickSellImpact(hundredSchoolsPlayer, 3)!;
    expect(hsDualSamePrimary.distinctSectDrop).toBeNull();

    // 2. buildCardPackChoicesViewModel：覆盖5流派、泼墨全收防墨封、6/6同牌上限与无构筑回退
    const frostPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'pk1', element: 'frost', rank: 8, seal: 'gold_wax' },
          { id: 'pk2', element: 'ember', rank: 9, seal: 'none' },
          { id: 'pk3', element: 'frost', rank: 5, seal: 'none' },
        ],
      },
      threeFrost,
    );
    expect(frostPackVm.buildBadge).toBe('霜门推同素');
    expect(frostPackVm.deckSummaryText).toContain('当前牌组 40/52 张');
    expect(frostPackVm.choices[0]).toMatchObject({
      isBuildFit: true,
      fitBadge: '✦ 契合 · 霜+蜡封',
      canPick: true,
    });
    expect(frostPackVm.choices[1]).toMatchObject({ isBuildFit: false, fitBadge: null });
    expect(frostPackVm.choices[2]).toMatchObject({ isBuildFit: true, fitBadge: '✦ 契合 · 霜牌' });

    // 并蒂不均（11 烬 / 9 霜）：优先给霜标「补缺」，给烬标「契合」
    const unevenDeck = basePlayer.deck.map((c, idx) =>
      idx === 10 && c.element === 'frost' ? { ...c, element: 'ember' as const } : c,
    );
    const fusionPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'fp1', element: 'frost', rank: 6, seal: 'none' },
          { id: 'fp2', element: 'ember', rank: 6, seal: 'none' },
          { id: 'fp3', element: 'shadow', rank: 6, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        deck: unevenDeck,
        wicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
      },
    );
    expect(fusionPackVm.choices[0]!.fitBadge).toBe('✦ 补缺 · 霜牌');
    expect(fusionPackVm.choices[1]!.fitBadge).toBe('✦ 契合 · 烬牌');
    expect(fusionPackVm.choices[2]!.isBuildFit).toBe(false);

    // 雷门顺子（真实 ID wick_step_lightning；缺 5 点连号标补缺，但仅删 1 张 9 点时不误标补缺）+ 影门暗针（1–3点）+ 泼墨全收高点墨封不推
    const scarceRank5Deck = basePlayer.deck.filter((c) => !(c.rank === 5 && c.element !== 'ember'));
    const straightPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'sp1', element: 'shadow', rank: 5, seal: 'none' },
          { id: 'sp2', element: 'thunder', rank: 9, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        deck: scarceRank5Deck,
        wicks: [
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        ],
      },
    );
    expect(straightPackVm.choices[0]!.fitBadge).toBe('✦ 补缺 · 5点连号');
    expect(straightPackVm.choices[1]!.fitBadge).toBe('✦ 契合 · 雷牌');

    // [P2-1 严审回归] 标准 40 牌仅删 1 张 9 点（剩余 3 张 vs 最大 4 张）时，不误标异色 9 点为补缺
    const minusOneNineDeck = basePlayer.deck.filter(
      (c) => !(c.rank === 9 && c.element === 'ember'),
    );
    const notScarceNineVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [{ id: 'sp3', element: 'shadow', rank: 9, seal: 'none' }],
      },
      {
        ...basePlayer,
        deck: minusOneNineDeck,
        wicks: [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
      },
    );
    expect(notScarceNineVm.choices[0]!.isBuildFit).toBe(false);

    const needlePackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'np1', element: 'ember', rank: 2, seal: 'none' },
          { id: 'np2', element: 'ember', rank: 8, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        ],
      },
    );
    expect(needlePackVm.choices[0]!.fitBadge).toBe('✦ 契合 · 1–3点暗针');
    expect(needlePackVm.choices[1]!.isBuildFit).toBe(false);

    // [P1-3 严审回归] 泼墨全收严禁推墨封（即使点数 >= 8 也不得标「高点全收」），高点素牌适配 1–8 / 1–10 牌组
    const allInPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'ap1', element: 'ember', rank: 4, seal: 'ink_seal' },
          { id: 'ap_hi_ink', element: 'ember', rank: 9, seal: 'ink_seal' },
          { id: 'ap2', element: 'ember', rank: 4, seal: 'cinnabar' },
          { id: 'ap_hi_plain', element: 'ember', rank: 9, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
          { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        ],
      },
    );
    expect(allInPackVm.choices[0]!.isBuildFit).toBe(false);
    expect(allInPackVm.choices[1]!.isBuildFit).toBe(false);
    expect(allInPackVm.choices[2]!.fitBadge).toBe('✦ 契合 · 朱砂');
    expect(allInPackVm.choices[3]!.fitBadge).toBe('✦ 契合 · 高点全收');

    // 32 张蜡印残帙（1–8 点）在泼墨全收下 7 点素牌适配高点线，7 点墨封仍被拦截
    const shortDeck32 = basePlayer.deck.filter((c) => c.rank <= 8);
    const shortAllInVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 's32_1', element: 'ember', rank: 7, seal: 'none' },
          { id: 's32_2', element: 'ember', rank: 7, seal: 'ink_seal' },
        ],
      },
      {
        ...basePlayer,
        deck: shortDeck32,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      },
    );
    expect(shortAllInVm.choices[0]!.fitBadge).toBe('✦ 契合 · 高点全收');
    expect(shortAllInVm.choices[1]!.isBuildFit).toBe(false);

    // 4 选 2 连续选牌：第 1 选拿到第 6 张霜 8 后，第 2 选剩余霜 8 即时切为 6/6 禁选
    const fiveFrost8Deck: Card[] = [
      ...basePlayer.deck,
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `dup_f8_step_${i}`,
        element: 'frost' as const,
        rank: 8 as const,
        seal: 'none' as const,
      })),
    ];
    const multiPickState: ShopState = {
      ...openNightShop(5, threeFrost, [], new SeededRng('multi-pick-cap')),
      pendingCardPack: {
        sourceSlotIndex: 6,
        remainingPicks: 2,
        choices: [
          { id: 'mp_f8_a', element: 'frost', rank: 8, seal: 'gold_wax' },
          { id: 'mp_f8_b', element: 'frost', rank: 8, seal: 'cinnabar' },
          { id: 'mp_f5', element: 'frost', rank: 5, seal: 'none' },
        ],
      },
    };
    const multiPickPlayer = { ...threeFrost, deck: fiveFrost8Deck };
    const beforePick1 = buildCardPackChoicesViewModel(
      multiPickState.pendingCardPack!,
      multiPickPlayer,
    );
    expect(beforePick1.choices[0]!.canPick).toBe(true);
    expect(beforePick1.choices[0]!.sameCopyCount).toBe(5);
    const afterPickRes = pickCardFromPack(multiPickState, multiPickPlayer, 0);
    expect(afterPickRes.ok).toBe(true);
    const afterPick1 = buildCardPackChoicesViewModel(
      afterPickRes.state.pendingCardPack!,
      afterPickRes.player,
    );
    expect(afterPick1.choices[0]).toMatchObject({
      sameCopyCount: 6,
      canPick: false,
      disabledReason: '同牌已满 (6/6)',
    });
    expect(afterPick1.choices[1]!.canPick).toBe(true);

    // 6/6 同牌上限禁选防呆 + 无构筑回退
    const cappedDeck: Card[] = [
      ...basePlayer.deck,
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `dup_f8_${i}`,
        element: 'frost' as const,
        rank: 8 as const,
        seal: 'none' as const,
      })),
    ];
    const cappedPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [{ id: 'cap1', element: 'frost', rank: 8, seal: 'gold_wax' }],
      },
      { ...threeFrost, deck: cappedDeck },
    );
    expect(cappedPackVm.choices[0]).toMatchObject({
      sameCopyCount: 6,
      canPick: false,
      isBuildFit: false,
      fitBadge: null,
      disabledReason: '同牌已满 (6/6)',
    });

    const buildlessPackVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [{ id: 'bl1', element: 'frost', rank: 5, seal: 'none' }],
      },
      { ...basePlayer, wicks: [] },
    );
    expect(buildlessPackVm.buildBadge).toBeNull();
    expect(buildlessPackVm.choices[0]!.isBuildFit).toBe(false);

    // 3. ShopUI DOM：悬停出售灯芯预警/安全态 + 符牌包弹窗构筑导引与6/6禁选
    type SimpleEvent = { target?: unknown; preventDefault?: () => void; stopPropagation?: () => void };
    class PackSellEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: PackSellEl[] = [];
      parent: PackSellEl | null = null;
      ownerDocument: PackSellDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, Array<(e?: SimpleEvent) => void>>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: PackSellDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: PackSellEl): PackSellEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: PackSellEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: PackSellEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: (e?: SimpleEvent) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string, customTarget?: unknown): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: customTarget ?? this,
            preventDefault: () => undefined,
            stopPropagation: () => undefined,
          });
        }
      }
      findAll(pred: (el: PackSellEl) => boolean): PackSellEl[] {
        const res: PackSellEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): PackSellEl | null {
        return this.findAll((el) => el.classList.contains(cls))[0] ?? null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class PackSellDoc {
      defaultView = null;
      head: PackSellEl;
      private byId = new Map<string, PackSellEl>();
      constructor() {
        this.head = new PackSellEl(this, 'head');
      }
      getElementById(id: string): PackSellEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): PackSellEl {
        const el = new PackSellEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const domDoc = new PackSellDoc();
    const domRoot = new PackSellEl(domDoc, 'div');
    const pickedIndices: number[] = [];
    const shopN4 = openNightShop(4, fourFrost, [], new SeededRng('sell-pack-dom'));
    const ui = new ShopUI({
      onPickPackCard: (idx) => pickedIndices.push(idx),
    });
    ui.mount(domRoot as unknown as HTMLElement);
    try {
      // 3a. 悬停危险出售（3霜卖1降档）vs 安全出售（4霜卖1维持3霜）
      ui.update(shopN4, threeFrost);
      const sellBtns3 = domRoot.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('#1 断桥雪'),
      );
      expect(sellBtns3).toHaveLength(1);
      expect(sellBtns3[0]!.classList.contains('is-sell-caution')).toBe(true);
      sellBtns3[0]!.dispatch('mouseenter');
      const warnBanner = domRoot.findByClass('iw-wick-preview-banner')!;
      expect(warnBanner.classList.contains('is-visible')).toBe(true);
      expect(warnBanner.classList.contains('is-caution')).toBe(true);
      expect(warnBanner.allText()).toContain('3霜');
      expect(
        domRoot.findAll((el) => el.classList.contains('is-wick-sell-target'))[0]!.classList.contains(
          'is-caution',
        ),
      ).toBe(true);
      sellBtns3[0]!.dispatch('mouseleave');
      expect(warnBanner.classList.contains('is-visible')).toBe(false);

      ui.update(shopN4, fourFrost);
      const sellBtns4 = domRoot.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('#4 藏霜袖'),
      );
      expect(sellBtns4[0]!.classList.contains('is-sell-caution')).toBe(false);
      sellBtns4[0]!.dispatch('mouseenter');
      const safeBanner = domRoot.findByClass('iw-wick-preview-banner')!;
      expect(safeBanner.classList.contains('is-visible')).toBe(true);
      expect(safeBanner.classList.contains('is-sell-safe')).toBe(true);
      expect(safeBanner.allText()).toContain('安全腾槽');

      // [P1-1 严审回归] 跨夜后自动清空 hoveredSellWickSlotIndex（无鬼影出售预警条）
      const shopN5 = openNightShop(5, fourFrost, [], new SeededRng('sell-night-reset'));
      ui.update(shopN5, fourFrost);
      expect(domRoot.findByClass('iw-wick-preview-banner')!.classList.contains('is-visible')).toBe(
        false,
      );

      // 3b. 符牌包弹窗：展示牌组占比条、等高契合槽位、契合高亮、6/6 禁点保护，且弹窗期间遮罩后方货架聚焦不激活灯芯预览条
      ui.update(
        {
          ...shopN4,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '霜墨封蜡匣',
            packTag: '同素精选',
            remainingPicks: 2,
            choices: [
              { id: 'c_fit', element: 'frost', rank: 7, seal: 'gold_wax' },
              { id: 'c_cap', element: 'frost', rank: 8, seal: 'cinnabar' },
              { id: 'c_off', element: 'ember', rank: 4, seal: 'none' },
            ],
          },
        },
        { ...threeFrost, deck: cappedDeck },
      );
      const shelfCardsDuringPack = domRoot.findAll((el) => el.classList.contains('iw-shelf-card'));
      shelfCardsDuringPack.forEach((sc) => sc.dispatch('focusin'));
      expect(domRoot.findByClass('iw-wick-preview-banner')!.classList.contains('is-visible')).toBe(
        false,
      );
      const packModal = domRoot.findByClass('iw-pack-modal')!;
      expect(packModal.findByClass('iw-pack-deck-bar')!.allText()).toContain('霜门推同素');
      expect(packModal.findByClass('iw-pack-deck-bar')!.allText()).toContain('45/52 张');
      expect(packModal.findAll((el) => el.classList.contains('iw-pack-fit-slot'))).toHaveLength(3);
      const modalCards = packModal.findAll((el) => el.classList.contains('iw-card'));
      expect(modalCards[0]!.classList.contains('is-pack-fit')).toBe(true);
      expect(modalCards[1]!.classList.contains('is-pack-disabled')).toBe(true);
      expect(modalCards[2]!.classList.contains('is-pack-fit')).toBe(false);
      // 点击 6/6 上限牌不触发回调；点击契合牌精准触发索引 0
      modalCards[1]!.dispatch('click');
      modalCards[0]!.dispatch('click');
      expect(pickedIndices).toEqual([0]);

      // §7 与零英文枚举守卫（含 P2-2 禁选卡 hover 去金边）
      const cssText = domDoc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).not.toMatch(/\d+(vw|vh)\b/i);
      const disabledHoverRule =
        cssText.match(/\.iw-pack-card-col\s+\.iw-card\.is-pack-disabled:hover\s*\{[^}]*\}/)?.[0] ??
        '';
      expect(disabledHoverRule.length).toBeGreaterThan(0);
      expect(disabledHoverRule).not.toContain('#F2B35B');
      for (const selRe of [
        /\.iw-wick-preview-banner\.is-sell-safe\s*\{[^}]*\}/,
        /\.iw-wick-slot\.is-wick-sell-target\s*\{[^}]*\}/,
        /\.iw-pack-deck-bar\s*\{[^}]*\}/,
        /\.iw-pack-fit-badge\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
      expect(packModal.allText()).not.toMatch(
        /\b(ember|frost|thunder|shadow|gold_wax|glaze|cinnabar|ink_seal)\b/i,
      );
    } finally {
      ui.destroy();
    }
  });

  it('previews live shop economy & interest thresholds (standard, faceless 3%, lamp cap, peddler, N19 final shop) and weapon sell merge/tier warnings in ShopUI DOM', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 54);
    const n4State = openNightShop(4, basePlayer, [], new SeededRng('econ-preview-n4'));

    // 1. previewShopEconomyDelta: 跌破 50 墨线 / 保档 / 卖旧升档 / 卖旧未升档提示差额
    const drop50 = previewShopEconomyDelta(n4State, basePlayer, { inkDelta: -14 });
    expect(drop50).toMatchObject({
      beforeInk: 54,
      afterInk: 40,
      beforeInterest: 2,
      afterInterest: 1,
      interestDelta: -1,
      crossedFloorInk: 50,
      tone: 'drop',
      inkPreviewText: '54 → 40 墨',
    });
    expect(drop50.interestPreviewText).toBe('⚠ 息 +2→+1（破50线）');

    const keep50 = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, inkDrops: 68 },
      { inkDelta: -14 },
    );
    expect(keep50).toMatchObject({
      beforeInterest: 2,
      afterInterest: 2,
      interestDelta: 0,
      crossedFloorInk: null,
      tone: 'keep',
    });
    expect(keep50.interestPreviewText).toBe('息 +2（保档）');

    const gain50 = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, inkDrops: 44 },
      { inkDelta: 12 },
    );
    expect(gain50).toMatchObject({
      beforeInterest: 1,
      afterInterest: 2,
      interestDelta: 1,
      tone: 'gain',
    });
    expect(gain50.interestPreviewText).toBe('✦ 息 +1→+2（升档）');

    const sellAlmost = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, inkDrops: 36 },
      { inkDelta: 7 },
    );
    expect(sellAlmost).toMatchObject({
      tone: 'keep',
      inkToNextTierAfter: 7,
      interestPreviewText: '息 +1（差7墨升档）',
    });

    // 无面伶 3% 战后损耗：真实 +2 息门槛是 52 墨（50 墨扣 2 剩 48 仅 +1 息），精准标「破52线」
    const facelessAt50 = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, walkerId: 'faceless_actor', inkDrops: 50 },
      { inkDelta: 0 },
    );
    expect(facelessAt50.beforeInterest).toBe(1);
    expect(facelessAt50.inkToNextTierBefore).toBe(2);

    const facelessDrop = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, walkerId: 'faceless_actor', inkDrops: 55 },
      { inkDelta: -10 },
    );
    expect(facelessDrop.crossedFloorInk).toBe(52);
    expect(facelessDrop.interestPreviewText).toBe('⚠ 息 +2→+1（破52线）');

    // 高灯阶利息封顶（maxInterestOverride = 2）与零利息封顶（maxInterestOverride = 0）+ 0 墨夹紧不输出 "0 → 0 墨"
    const cappedState: ShopState = { ...n4State, maxInterestOverride: 2 };
    const cappedKeep = previewShopEconomyDelta(
      cappedState,
      { ...basePlayer, inkDrops: 70 },
      { inkDelta: -15 },
    );
    expect(cappedKeep).toMatchObject({
      interestCap: 2,
      inkToNextTierBefore: null,
      inkToNextTierAfter: null,
      tone: 'keep',
    });

    const zeroInkClamped = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, inkDrops: 0 },
      { inkDelta: -10 },
    );
    expect(zeroInkClamped).toMatchObject({
      beforeInk: 0,
      afterInk: 0,
      inkDelta: 0,
      inkPreviewText: '0 墨滴',
      tone: 'keep',
    });

    const zeroCapState: ShopState = { ...n4State, maxInterestOverride: 0 };
    const zeroCapPreview = previewShopEconomyDelta(
      zeroCapState,
      { ...basePlayer, inkDrops: 60 },
      { inkDelta: -10 },
    );
    expect(zeroCapPreview).toMatchObject({
      interestCap: 0,
      beforeInterest: 0,
      afterInterest: 0,
      isBossEve: false,
      tone: 'keep',
      interestPreviewText: '本局无利息',
    });

    // 第 6 / 13 夜首领前夜（方案 1 消歧）：消费降息柔化为 boss_eve「息 +X→+Y（宜备战）」，但出售夜市商灯仍保留 ⚠ drop 警示
    for (const bossEveNight of [6, 13] as const) {
      const bossEveState: ShopState = { ...n4State, night: bossEveNight };
      const softDrop = previewShopEconomyDelta(
        bossEveState,
        { ...basePlayer, inkDrops: 54 },
        { inkDelta: -14 },
      );
      expect(softDrop).toMatchObject({
        isFinalShop: false,
        isBossEve: true,
        interestDelta: -1,
        crossedFloorInk: 50,
        tone: 'boss_eve',
        interestPreviewText: '息 +2→+1（宜备战）',
      });
      expect(softDrop.interestPreviewText).not.toContain('⚠');

      // 首领前夜升档与保档保持既有正向/保档文案
      const eveGain = previewShopEconomyDelta(
        bossEveState,
        { ...basePlayer, inkDrops: 46 },
        { inkDelta: 7 },
      );
      expect(eveGain).toMatchObject({ isBossEve: true, tone: 'gain', interestPreviewText: '✦ 息 +1→+2（升档）' });
      const eveKeep = previewShopEconomyDelta(
        bossEveState,
        { ...basePlayer, inkDrops: 60 },
        { inkDelta: -8 },
      );
      expect(eveKeep).toMatchObject({ isBossEve: true, tone: 'keep', interestPreviewText: '息 +2（保档）' });

      // 首领前夜出售夜市商灯仍为真实永久收益损失，保持 drop + ⚠ 提醒
      const eveSellPeddler = previewShopEconomyDelta(
        bossEveState,
        {
          ...basePlayer,
          inkDrops: 46,
          wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
        },
        { inkDelta: 10, removeWickSlotIndex: 0 },
      );
      expect(eveSellPeddler).toMatchObject({
        isBossEve: true,
        tone: 'drop',
        interestPreviewText: '⚠ 息 +1→+2·失商灯-8',
      });
    }

    // 购入与出售夜市商灯（+8 墨/夜）：反向叠加按净被动收益定调（净+7 为 gain，净-7 为 drop）
    const buyPeddler = previewShopEconomyDelta(
      n4State,
      { ...basePlayer, inkDrops: 75 },
      {
        inkDelta: -20,
        addWick: { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      },
    );
    expect(buyPeddler).toMatchObject({
      interestDelta: -1,
      wickBonusDelta: 8,
      tone: 'gain',
      interestPreviewText: '✦ 息 +3→+2·商灯+8',
    });

    const sellPeddlerGainInterest = previewShopEconomyDelta(
      n4State,
      {
        ...basePlayer,
        inkDrops: 44,
        wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
      },
      { inkDelta: 10, removeWickSlotIndex: 0 },
    );
    expect(sellPeddlerGainInterest).toMatchObject({
      interestDelta: 1,
      wickBonusDelta: -8,
      tone: 'drop',
      interestPreviewText: '⚠ 息 +1→+2·失商灯-8',
    });

    const sellPeddlerKeepInterest = previewShopEconomyDelta(
      n4State,
      {
        ...basePlayer,
        inkDrops: 60,
        wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
      },
      { inkDelta: 10, removeWickSlotIndex: 0 },
    );
    expect(sellPeddlerKeepInterest).toMatchObject({
      interestDelta: 0,
      wickBonusDelta: -8,
      tone: 'drop',
      interestPreviewText: '⚠ 息 +2·失商灯-8',
    });

    // 第 19 夜（终夜决战前最后一市）：无需留息、绝不报跌档
    const n19State = openNightShop(19, basePlayer, [], new SeededRng('econ-n19'));
    const finalShopSpend = previewShopEconomyDelta(n19State, basePlayer, { inkDelta: -40 });
    expect(finalShopSpend).toMatchObject({
      isFinalShop: true,
      interestDelta: 0,
      tone: 'final_shop',
      interestPreviewText: '终夜最后一市（免留息）',
    });

    // 2. previewWeaponSellImpact：货架单阶/级联合阶预警、T3/T4 高阶预警、安全腾槽与单兵刃不可卖
    const wpPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      weapons: [
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 3, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const stateWithDartOnShelf: ShopState = {
      ...n4State,
      slots: [
        {
          slotIndex: 0,
          category: 'weapon',
          id: 'wp_shelf_dart_t1',
          weaponId: 'talisman_dart',
          tier: 1,
          name: '符镖',
          basePrice: 14,
          price: 14,
          locked: false,
          sold: false,
          shortEffect: '快速飞镖',
          roleTag: '连射',
          tierPerk: '双发',
        },
        ...n4State.slots.slice(1),
      ],
    };
    expect(previewWeaponSellImpact(stateWithDartOnShelf, wpPlayer, -1)).toBeNull();
    // 卖 T1 或 T2 符镖均打断货架 T1+T1+T2 -> T3 级联合阶
    const cascadeSellT1 = previewWeaponSellImpact(stateWithDartOnShelf, wpPlayer, 0)!;
    expect(cascadeSellT1).toMatchObject({
      hasWarning: true,
      lostShelfMergeTier: 3,
      canSell: true,
    });
    expect(cascadeSellT1.summaryText).toContain('错过合成 T3');
    const cascadeSellT2 = previewWeaponSellImpact(stateWithDartOnShelf, wpPlayer, 1)!;
    expect(cascadeSellT2).toMatchObject({ hasWarning: true, lostShelfMergeTier: 3 });

    // 卖 T3 灯火（无货架同名）：高阶预警
    const highTierSell = previewWeaponSellImpact(stateWithDartOnShelf, wpPlayer, 2)!;
    expect(highTierSell).toMatchObject({
      hasWarning: true,
      lostShelfMergeTier: null,
      isHighTier: true,
    });
    expect(highTierSell.summaryText).toContain('累计合成自 4 把 T1');

    // 卖 T1 纸伞（无货架同名且非高阶）：安全腾槽
    const safeWpSell = previewWeaponSellImpact(stateWithDartOnShelf, wpPlayer, 3)!;
    expect(safeWpSell).toMatchObject({
      hasWarning: false,
      lostShelfMergeTier: null,
      isHighTier: false,
    });
    expect(safeWpSell.summaryText).toContain('安全腾槽');

    // 仅剩 1 把兵刃：canSell = false
    const soloWp = previewWeaponSellImpact(
      stateWithDartOnShelf,
      { ...wpPlayer, weapons: [wpPlayer.weapons[0]!] },
      0,
    )!;
    expect(soloWp.canSell).toBe(false);

    // 满槽（6/6 与雷公徒 4/4）级联预警 + 持有两把相同 T1 卖其一时不误报错过 T2 合成
    const full6Player: ShopPlayerSnapshot = {
      ...basePlayer,
      maxWeaponSlots: 6,
      weapons: [
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 1, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 1, cooldownRemaining: 0 },
      ],
    };
    expect(previewWeaponSellImpact(stateWithDartOnShelf, full6Player, 0)).toMatchObject({
      hasWarning: true,
      lostShelfMergeTier: 3,
    });
    const full4ThunderPlayer: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('thunder_disciple', 54),
      weapons: [
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 1, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 1, cooldownRemaining: 0 },
      ],
    };
    expect(previewWeaponSellImpact(stateWithDartOnShelf, full4ThunderPlayer, 0)).toMatchObject({
      hasWarning: true,
      lostShelfMergeTier: 3,
    });
    const dupT1Player: ShopPlayerSnapshot = {
      ...basePlayer,
      weapons: [
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 1, cooldownRemaining: 0 },
      ],
    };
    expect(previewWeaponSellImpact(stateWithDartOnShelf, dupT1Player, 0)).toMatchObject({
      hasWarning: false,
      lostShelfMergeTier: null,
    });

    // 3. ShopUI DOM 端到端回归：顶栏稳态兼容、锁按钮隔离、中栏两段式改牌、弹窗聚焦守卫、出售兵刃预演与 CSS §7
    type SimpleEvent = { target?: unknown; preventDefault?: () => void; stopPropagation?: () => void };
    class EconDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: EconDomEl[] = [];
      parent: EconDomEl | null = null;
      ownerDocument: EconDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, Array<(e?: SimpleEvent) => void>>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: EconDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: EconDomEl): EconDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: EconDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: EconDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: (e?: SimpleEvent) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string, customTarget?: unknown): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: customTarget ?? this,
            preventDefault: () => undefined,
            stopPropagation: () => undefined,
          });
        }
      }
      findAll(pred: (el: EconDomEl) => boolean): EconDomEl[] {
        const res: EconDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): EconDomEl | null {
        return this.findAll((el) => el.classList.contains(cls))[0] ?? null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class EconDomDoc {
      defaultView = null;
      head: EconDomEl;
      private byId = new Map<string, EconDomEl>();
      constructor() {
        this.head = new EconDomEl(this, 'head');
      }
      getElementById(id: string): EconDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): EconDomEl {
        const el = new EconDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const domDoc = new EconDomDoc();
    const domRoot = new EconDomEl(domDoc, 'div');
    const econUi = new ShopUI({
      onBuySlot: () => undefined,
      onSellWeapon: () => undefined,
      onReroll: () => undefined,
    });
    econUi.mount(domRoot as unknown as HTMLElement);
    try {
      // 3a. 稳态保持精确向后兼容文案，且悬停 14 墨货架触发 54->40 跌档预警并离开恢复
      econUi.update(stateWithDartOnShelf, { ...wpPlayer, inkDrops: 54 });
      const inkBalanceEl = domRoot.findByClass('iw-ink-balance')!;
      const interestPillEl = domRoot.findByClass('iw-interest-pill')!;
      expect(inkBalanceEl.allText()).toContain('54 墨滴');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      expect(interestPillEl.title).toContain('再存 21 墨升至 +3 息');
      expect(interestPillEl.title).toContain('下夜战斗掉落墨滴也会一并计入结算，上限 +5');
      expect(interestPillEl.title).not.toContain('宜优先强化备战');

      const firstShelfCard = domRoot.findAll((el) => el.classList.contains('iw-shelf-card'))[0]!;
      const firstShelfBody = firstShelfCard.findByClass('iw-shelf-body')!;
      const firstBuyBtn = firstShelfCard.findByClass('iw-shelf-buy-btn')!;
      const firstLockBtn = firstShelfCard.findAll(
        (el) => el.tagName === 'BUTTON' && (el.textContent === '锁' || el.textContent === '已锁'),
      )[0]!;
      firstShelfCard.dispatch('mouseenter');
      expect(inkBalanceEl.allText()).toContain('54 → 40 墨');
      expect(interestPillEl.textContent).toBe('⚠ 息 +2→+1（破50线）');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(true);

      // [P1-1] 悬停/聚焦免费「锁」按钮清空扣墨预警，移回卡面或购买按钮立即恢复
      firstLockBtn.dispatch('mouseenter');
      expect(inkBalanceEl.allText()).toContain('54 墨滴');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(false);
      firstShelfCard.dispatch('focusin', firstLockBtn);
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      firstLockBtn.dispatch('focusin');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      firstShelfBody.dispatch('mouseenter');
      expect(interestPillEl.textContent).toBe('⚠ 息 +2→+1（破50线）');
      firstLockBtn.dispatch('mouseenter');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      firstBuyBtn.dispatch('mouseenter');
      expect(interestPillEl.textContent).toBe('⚠ 息 +2→+1（破50线）');
      firstLockBtn.dispatch('click');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      firstShelfCard.dispatch('mouseleave');
      expect(inkBalanceEl.allText()).toContain('54 墨滴');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(false);

      // 3b. [P2-1] 中栏「焚化」两段式流程：未激活时悬停预演，激活后悬停取消按钮不误报，悬停可选牌触发预演并点击复位
      const incBtn = domRoot.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '),
      )[0]!;
      incBtn.dispatch('mouseenter');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(true);
      incBtn.dispatch('click');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      const incBtnActive = domRoot.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '),
      )[0]!;
      expect(incBtnActive.classList.contains('is-active')).toBe(true);
      incBtnActive.dispatch('mouseenter');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(false);
      const selectableDeckCard = domRoot.findAll((el) =>
        el.classList.contains('is-selectable'),
      )[0]!;
      selectableDeckCard.dispatch('mouseenter');
      expect(interestPillEl.classList.contains('is-econ-drop')).toBe(true);
      selectableDeckCard.dispatch('click');
      expect(interestPillEl.textContent).toBe('第 5 夜战后息 +2');
      incBtnActive.dispatch('click');

      // 3c. 46 墨时悬停出售兵刃：槽位 #1（打断 T3 合成）亮预警横幅 + 顶栏升档；槽位 #4 亮安全腾槽
      econUi.update(stateWithDartOnShelf, { ...wpPlayer, inkDrops: 46 });
      const inkEl2 = domRoot.findByClass('iw-ink-balance')!;
      const pillEl2 = domRoot.findByClass('iw-interest-pill')!;
      const wpSlotEls = domRoot.findAll((el) => el.classList.contains('iw-weapon-slot'));
      const dartSellBtn = wpSlotEls[0]!.findAll((el) => el.tagName === 'BUTTON')[0]!;
      expect(dartSellBtn.classList.contains('is-sell-caution')).toBe(true);
      dartSellBtn.dispatch('mouseenter');
      const wpBanner = domRoot.findByClass('iw-weapon-preview-banner')!;
      expect(wpBanner.classList.contains('is-visible')).toBe(true);
      expect(wpBanner.classList.contains('is-caution')).toBe(true);
      expect(wpBanner.allText()).toContain('错过合成 T3');
      expect(wpSlotEls[0]!.classList.contains('is-weapon-sell-target')).toBe(true);
      expect(wpSlotEls[0]!.classList.contains('is-caution')).toBe(true);
      expect(pillEl2.classList.contains('is-econ-gain')).toBe(true);
      expect(pillEl2.textContent).toBe('✦ 息 +1→+2（升档）');
      expect(inkEl2.allText()).toContain('46 →');
      dartSellBtn.dispatch('mouseleave');
      expect(wpBanner.classList.contains('is-visible')).toBe(false);

      const umbrellaSellBtn = wpSlotEls[3]!.findAll((el) => el.tagName === 'BUTTON')[0]!;
      expect(umbrellaSellBtn.classList.contains('is-sell-caution')).toBe(false);
      umbrellaSellBtn.dispatch('mouseenter');
      expect(wpBanner.classList.contains('is-visible')).toBe(true);
      expect(wpBanner.classList.contains('is-sell-safe')).toBe(true);
      expect(wpBanner.allText()).toContain('安全腾槽');

      // 3d. [P2-2 / P2-3] maxInterestOverride = 0 稳态即示「本局无利息」；N6/N13 首领前夜悬停降息切 .is-econ-boss-eve（无 .is-econ-drop）；N19 终夜稳态即示「终夜最后一市（免留息）」且悬停/离焦零闪烁；符牌包/秘籍弹窗开启期间后台聚焦不激活经济或兵刃预警
      econUi.update({ ...stateWithDartOnShelf, maxInterestOverride: 0 }, { ...wpPlayer, inkDrops: 54 });
      const zeroCapPill = domRoot.findByClass('iw-interest-pill')!;
      expect(zeroCapPill.textContent).toBe('本局无利息');
      expect(zeroCapPill.classList.contains('is-max')).toBe(false);
      expect(zeroCapPill.title).toContain('本局无利息');
      expect(zeroCapPill.title).not.toContain('已达利息上限');
      expect(zeroCapPill.title).not.toContain('下夜战斗掉落墨滴也会一并计入结算');

      econUi.update({ ...stateWithDartOnShelf, night: 6 }, { ...wpPlayer, inkDrops: 54 });
      const n6Pill = domRoot.findByClass('iw-interest-pill')!;
      expect(n6Pill.title).toContain('下夜战斗掉落墨滴也会一并计入结算，上限 +5');
      expect(n6Pill.title).toContain('下夜为灯魇 · 纸面判官，宜优先强化备战');
      const n6DartCard = domRoot.findAll((el) => el.classList.contains('iw-shelf-card'))[0]!;
      n6DartCard.dispatch('mouseenter');
      expect(n6Pill.textContent).toBe('息 +2→+1（宜备战）');
      expect(n6Pill.classList.contains('is-econ-boss-eve')).toBe(true);
      expect(n6Pill.classList.contains('is-econ-drop')).toBe(false);
      n6DartCard.dispatch('mouseleave');
      expect(n6Pill.classList.contains('is-econ-boss-eve')).toBe(false);
      expect(n6Pill.textContent).toBe('第 7 夜战后息 +2');

      econUi.update(
        { ...stateWithDartOnShelf, night: 19 },
        { ...wpPlayer, walkerId: 'faceless_actor', inkDrops: 150 },
      );
      const n19Pill = domRoot.findByClass('iw-interest-pill')!;
      expect(n19Pill.textContent).toBe('终夜最后一市（免留息）');
      expect(n19Pill.classList.contains('is-econ-final')).toBe(true);
      expect(n19Pill.classList.contains('is-max')).toBe(false);
      expect(n19Pill.title).toContain('本市为第 20 夜终夜决战前最后一市，无需留息');
      expect(n19Pill.title).not.toContain('第 20 夜为终夜决战前最后一市');
      expect(n19Pill.title).not.toContain('下夜战斗掉落墨滴也会一并计入结算');
      expect(n19Pill.title).not.toContain('无面伶战后');
      const n19DartCard = domRoot.findAll((el) => el.classList.contains('iw-shelf-card'))[0]!;
      n19DartCard.dispatch('mouseenter');
      expect(n19Pill.textContent).toBe('终夜最后一市（免留息）');
      expect(n19Pill.classList.contains('is-econ-final')).toBe(true);
      expect(n19Pill.classList.contains('is-max')).toBe(false);
      n19DartCard.dispatch('mouseleave');
      expect(n19Pill.textContent).toBe('终夜最后一市（免留息）');
      expect(n19Pill.classList.contains('is-econ-final')).toBe(true);
      expect(n19Pill.classList.contains('is-max')).toBe(false);

      econUi.update(
        {
          ...stateWithDartOnShelf,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '霜墨封蜡匣',
            packTag: '同素精选',
            remainingPicks: 1,
            choices: [{ id: 'p_c1', element: 'frost', rank: 7, seal: 'none' }],
          },
        },
        { ...wpPlayer, inkDrops: 54 },
      );
      const pillDuringCardPack = domRoot.findByClass('iw-interest-pill')!;
      domRoot.findAll((el) => el.classList.contains('iw-shelf-card'))[0]!.dispatch('focusin');
      domRoot
        .findAll((el) => el.classList.contains('iw-weapon-slot'))[0]!
        .findAll((el) => el.tagName === 'BUTTON')[0]!
        .dispatch('focusin');
      expect(pillDuringCardPack.textContent).toBe('第 5 夜战后息 +2');
      expect(domRoot.findByClass('iw-weapon-preview-banner')!.classList.contains('is-visible')).toBe(
        false,
      );

      econUi.update(
        {
          ...stateWithDartOnShelf,
          pendingManualPack: {
            slotIndex: 7,
            packName: '残卷秘籍',
            packTag: '三选一',
            levelsPerPick: 1,
            choices: ['pair', 'two_pair', 'straight'],
          },
        },
        { ...wpPlayer, inkDrops: 54 },
      );
      const pillDuringManualPack = domRoot.findByClass('iw-interest-pill')!;
      domRoot.findAll((el) => el.classList.contains('iw-shelf-card'))[0]!.dispatch('mouseenter');
      expect(pillDuringManualPack.textContent).toBe('第 5 夜战后息 +2');
      expect(domRoot.findByClass('iw-weapon-preview-banner')!.classList.contains('is-visible')).toBe(
        false,
      );

      // 跨夜自动清零出售兵刃预览与经济预演
      econUi.update(openNightShop(5, wpPlayer, [], new SeededRng('econ-n5-reset')), wpPlayer);
      expect(
        domRoot.findByClass('iw-weapon-preview-banner')!.classList.contains('is-visible'),
      ).toBe(false);

      // §7 与零 vw/vh 校验
      const cssText = domDoc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).not.toMatch(/\d+(vw|vh)\b/i);
      for (const selRe of [
        /\.iw-shop-topbar\s+\.iw-interest-pill\.is-econ-drop\s*\{[^}]*\}/,
        /\.iw-shop-topbar\s+\.iw-interest-pill\.is-econ-boss-eve\s*\{[^}]*\}/,
        /\.iw-shop-topbar\s+\.iw-interest-pill\.is-econ-gain\s*\{[^}]*\}/,
        /\.iw-weapon-slot\.is-weapon-sell-target\s*\{[^}]*\}/,
        /\.iw-weapon-preview-banner\.is-sell-safe\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
    } finally {
      econUi.destroy();
    }
  });

  it('builds deck rank distribution (10..1) with 32-card short-deck & archetype awareness, rank/element sorting, and manual pack deck-fit + base-score jump in ShopUI DOM', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 80);
    const n4State = openNightShop(4, basePlayer, [], new SeededRng('rank-manual-n4'));

    // 1. buildDeckRankDistributionView: 标准 40 张、32 张短卷（1-8 点不误报 9/10 缺口）、顺子薄弱点、重牌主叠与同素/泼墨免误报
    const stdDist = buildDeckRankDistributionView(basePlayer.deck);
    expect(stdDist.entries).toHaveLength(10);
    expect(stdDist.entries[0]!.rank).toBe(10);
    expect(stdDist.entries[9]!.rank).toBe(1);
    expect(stdDist.activeMaxRank).toBe(10);
    expect(stdDist.peakCount).toBe(4);
    expect(stdDist.entries.every((e) => e.count === 4 && e.tone === 'normal')).toBe(true);

    const emptyDist = buildDeckRankDistributionView([]);
    expect(emptyDist.maxCount).toBe(0);
    expect(emptyDist.peakRank).toBeNull();
    expect(emptyDist.summaryHint).toBe('');

    const short32Deck = basePlayer.deck.filter((c) => c.rank <= 8);
    const thunderWicks: WickState[] = [
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const shortDist = buildDeckRankDistributionView(short32Deck, thunderWicks);
    expect(shortDist.activeMaxRank).toBe(8);
    expect(shortDist.entries.find((e) => e.rank === 10)!.tone).toBe('normal');
    expect(shortDist.entries.find((e) => e.rank === 9)!.tone).toBe('normal');
    expect(shortDist.summaryHint).toContain('1–8点齐备');

    // 顺子牌组缺 6 点（0 张）且 5 点仅 1 张 -> 5/6 标 scarce，且 0 张禁用胶囊 title 不含「点击聚焦」
    const gappedStraightDeck = basePlayer.deck.filter(
      (c) => c.rank !== 6 && !(c.rank === 5 && c.element !== 'ember'),
    );
    const gapDist = buildDeckRankDistributionView(gappedStraightDeck, thunderWicks);
    const gapEntry6 = gapDist.entries.find((e) => e.rank === 6)!;
    const gapEntry5 = gapDist.entries.find((e) => e.rank === 5)!;
    expect(gapEntry6.tone).toBe('scarce');
    expect(gapEntry6.title).not.toContain('点击聚焦');
    expect(gapEntry5.tone).toBe('scarce');
    expect(gapEntry5.title).toContain('点击聚焦');
    expect(gapDist.summaryHint).toContain('薄弱');

    // [P1-2] 跳电弧（straightMaxGap=1）+ 纯奇顺子牌组（1,3,5,7,9 各 4 张）：偶数点被安全桥接，不标 scarce
    const oddOnlyDeckForRank = basePlayer.deck.filter((c) => c.rank % 2 === 1);
    const skyBridgeWicks: WickState[] = [
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
    ];
    const skyBridgeDist = buildDeckRankDistributionView(oddOnlyDeckForRank, skyBridgeWicks);
    expect(skyBridgeDist.entries.every((e) => e.tone !== 'scarce')).toBe(true);
    expect(skyBridgeDist.summaryHint).toContain('容跳1点连号齐备');

    // 影门重牌主叠 8 点×7 -> 8 点标 peak
    const stacked8Deck: Card[] = [
      ...basePlayer.deck,
      { id: 's8_a', element: 'shadow', rank: 8, seal: 'none' },
      { id: 's8_b', element: 'shadow', rank: 8, seal: 'gold_wax' },
      { id: 's8_c', element: 'ember', rank: 8, seal: 'none' },
    ];
    const shadowWicks: WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    const stackedDist = buildDeckRankDistributionView(stacked8Deck, shadowWicks);
    expect(stackedDist.peakRank).toBe(8);
    expect(stackedDist.peakCount).toBe(7);
    expect(stackedDist.entries.find((e) => e.rank === 8)!.tone).toBe('peak');
    expect(stackedDist.summaryHint).toBe('主叠 8点×7');

    // 霜门同素与泼墨全收即使删空 3 点也绝不误报 scarce
    const noRank3Deck = basePlayer.deck.filter((c) => c.rank !== 3);
    const frostWicks: WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    expect(
      buildDeckRankDistributionView(noRank3Deck, frostWicks).entries.find((e) => e.rank === 3)!
        .tone,
    ).toBe('normal');
    expect(
      buildDeckRankDistributionView(noRank3Deck, [
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ]).entries.find((e) => e.rank === 3)!.tone,
    ).toBe('normal');

    // 2. sortDeckCards: 按元素 vs 按点数（10->1）稳定排序
    const byEl = sortDeckCards(basePlayer.deck, 'element');
    expect(byEl[0]!.element).toBe('ember');
    expect(byEl[0]!.rank).toBe(10);
    expect(byEl[1]!.element).toBe('ember');
    expect(byEl[1]!.rank).toBe(9);

    const byRank = sortDeckCards(basePlayer.deck, 'rank');
    expect(byRank.slice(0, 4).map((c) => `${c.element}:${c.rank}`)).toEqual([
      'ember:10',
      'frost:10',
      'thunder:10',
      'shadow:10',
    ]);
    expect(byRank[4]!.rank).toBe(9);

    // 3. buildManualPackChoicesViewModel & buildManualPackDeckSummary: 实算基础分跃迁（含 handPowerMult/5杂+1/异象）+ 10 牌型实算 + 规则灯芯对齐
    // 3a. 向后兼容：不传第 5 参 deck 时仍返回含牌型威能系数的精确基础分跃迁且不填 deckFitHint
    const legacyManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair', 'flush'], levelsPerPick: 2 },
      { pair: 1, flush: 1 },
      frostWicks,
    );
    expect(legacyManuals[0]!.currentBaseScore).toBe(
      Math.round(
        HAND_BASE_STATS.pair.baseChips *
          Math.max(1, HAND_BASE_STATS.pair.baseMult * HAND_BASE_STATS.pair.handPowerMult),
      ),
    );
    expect(legacyManuals[0]!.nextBaseScore).toBe(
      Math.round(
        legacyManuals[0]!.nextChips *
          Math.max(1, legacyManuals[0]!.nextMult * HAND_BASE_STATS.pair.handPowerMult),
      ),
    );
    expect(legacyManuals[0]!.baseScoreJumpText).toContain('基础分');
    expect(legacyManuals[0]!.baseScoreJumpText).toContain('%');
    expect(legacyManuals[0]!.deckFitHint).toBeUndefined();

    // 3b. 标准 40 张牌组选「五条」给出不足 5 张警告，主叠 7 张 8 点时转为 strong
    const stdManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['five_of_a_kind', 'four_of_a_kind', 'straight'] },
      {},
      [],
      WICKS_BY_ID,
      basePlayer.deck,
    );
    expect(stdManuals[0]!.deckFitTone).toBe('caution');
    expect(stdManuals[0]!.deckFitHint).toContain('暂不足 5 张');
    expect(stdManuals[1]!.deckFitTone).toBe('neutral');
    expect(stdManuals[2]!.deckFitTone).toBe('strong');

    const stackedManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['five_of_a_kind', 'four_of_a_kind', 'three_of_a_kind'] },
      {},
      shadowWicks,
      WICKS_BY_ID,
      stacked8Deck,
    );
    expect(stackedManuals[0]!.deckFitTone).toBe('strong');
    expect(stackedManuals[0]!.deckFitHint).toContain('8点×7');
    expect(stackedManuals[1]!.deckFitTone).toBe('strong');
    expect(stackedManuals[2]!.deckFitTone).toBe('strong');

    // 3c. 规则灯芯联动：断桥雪(4张同素)、踏雷步(4张顺子)、天桥灯(straightMaxGap=1 容跳1点)、并蒂引(两对融合)、泼墨全收(散牌全计分)
    const frostHeavyDeck: Card[] = [
      ...Array.from({ length: 18 }, (_, i) => ({
        id: `fh_${i}`,
        element: 'frost' as const,
        rank: ((i % 10) + 1) as Card['rank'],
        seal: 'none' as const,
      })),
      ...basePlayer.deck.filter((c) => c.element !== 'frost').slice(0, 22),
    ];
    const frostManual = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['flush', 'straight_flush'] },
      {},
      frostWicks,
      WICKS_BY_ID,
      frostHeavyDeck,
    );
    expect(frostManual[0]!.deckFitTone).toBe('strong');
    expect(frostManual[0]!.deckFitHint).toContain('4张即同素');
    expect(frostManual[1]!.deckFitTone).toBe('strong');

    // 缺 5、6 点（仅剩 1..4 & 7..10）：常规顺子断档 -> caution；装备踏雷步(4张成顺)则不断档！
    const brokenStraightDeck = basePlayer.deck.filter((c) => c.rank !== 5 && c.rank !== 6);
    const brokenStd = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight'] },
      {},
      [],
      WICKS_BY_ID,
      brokenStraightDeck,
    );
    expect(brokenStd[0]!.deckFitTone).toBe('caution');
    expect(brokenStd[0]!.deckFitHint).toContain('连号断档');

    const brokenWithStep = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight'] },
      {},
      [{ id: 'wick_step_lightning', sect: 'thunder', stacks: 0 }],
      WICKS_BY_ID,
      brokenStraightDeck,
    );
    expect(brokenWithStep[0]!.deckFitTone).not.toBe('caution');

    // [P1-2] 跳电弧(straightMaxGap=1)：纯奇牌组 1,3,5,7,9（各 4 张）常规断档，但带跳电弧精确升为 strong 且标「容跳1点」
    const oddOnlyDeck = basePlayer.deck.filter((c) => c.rank % 2 === 1);
    const oddNoBridge = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight'] },
      {},
      [],
      WICKS_BY_ID,
      oddOnlyDeck,
    );
    expect(oddNoBridge[0]!.deckFitTone).toBe('caution');
    const oddWithBridge = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight'] },
      {},
      [{ id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 }],
      WICKS_BY_ID,
      oddOnlyDeck,
    );
    expect(oddWithBridge[0]!.deckFitTone).toBe('strong');
    expect(oddWithBridge[0]!.deckFitHint).toContain('容跳1点');

    // [P1-1 / P2-2] 双引(allowPairFusion) 在多色牌库下对 pair 与 two_pair 均准确命中 strong；纯单色牌库不误标融合；四色均衡 flush 不偏袒烬牌
    const specialRuleManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair', 'two_pair', 'high_card', 'flush'] },
      {},
      [
        { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ],
      WICKS_BY_ID,
      basePlayer.deck,
    );
    expect(specialRuleManuals[0]!.deckFitTone).toBe('strong');
    expect(specialRuleManuals[0]!.deckFitHint).toContain('已持双引');
    expect(specialRuleManuals[0]!.deckFitHint).toContain('1+1');
    expect(specialRuleManuals[1]!.deckFitTone).toBe('strong');
    expect(specialRuleManuals[1]!.deckFitHint).toContain('已持双引');
    expect(specialRuleManuals[1]!.deckFitHint).toContain('×1.68');
    expect(specialRuleManuals[2]!.deckFitTone).toBe('strong');
    expect(specialRuleManuals[2]!.deckFitHint).toContain('≥3 张');
    expect(specialRuleManuals[3]!.deckFitTone).toBe('neutral');
    expect(specialRuleManuals[3]!.deckFitHint).toContain('多色均衡');
    expect(specialRuleManuals[3]!.deckFitHint).not.toContain('烬牌');

    // 纯单色牌库带双引：不误标融合
    const monoFrostDeck: Card[] = Array.from({ length: 36 }, (_, i) => ({
      id: `mf_${i}`,
      element: 'frost' as const,
      rank: ((i % 9) + 1) as Card['rank'],
      seal: 'none' as const,
    }));
    const monoWithTwin = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair', 'two_pair'] },
      {},
      [{ id: 'wick_twin_channel', sect: 'misc', stacks: 0 }],
      WICKS_BY_ID,
      monoFrostDeck,
    );
    expect(monoWithTwin[0]!.deckFitHint).not.toContain('融合');
    expect(monoWithTwin[1]!.deckFitHint).not.toContain('×1.68');

    const uniformSummaryBar = buildManualPackDeckSummary({
      deck: basePlayer.deck,
      wicks: [],
    });
    expect(uniformSummaryBar.deckSummaryText).toContain('各点均衡 ×4');

    const summaryBar = buildManualPackDeckSummary({
      deck: stacked8Deck,
      wicks: shadowWicks,
    });
    expect(summaryBar.buildBadge).toBeTruthy();
    expect(summaryBar.deckSummaryText).toContain('43/52 张');
    expect(summaryBar.deckSummaryText).toContain('最高叠点 8点×7');

    // 4. ShopUI DOM 端到端回归：10 点分布条、按元素/按点数切换、悬停与点击聚焦锁定、跨夜复位、秘籍卷轴构筑栏与牌组适性 + §7 CSS
    type SimpleEvent = { target?: unknown; preventDefault?: () => void; stopPropagation?: () => void };
    class RankDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: RankDomEl[] = [];
      parent: RankDomEl | null = null;
      ownerDocument: RankDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      listeners = new Map<string, Array<(e?: SimpleEvent) => void>>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: RankDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: RankDomEl): RankDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: RankDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: RankDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: (e?: SimpleEvent) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      dispatch(type: string, customTarget?: unknown): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: customTarget ?? this,
            preventDefault: () => undefined,
            stopPropagation: () => undefined,
          });
        }
      }
      findAll(pred: (el: RankDomEl) => boolean): RankDomEl[] {
        const res: RankDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): RankDomEl | null {
        return this.findAll((el) => el.classList.contains(cls))[0] ?? null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class RankDomDoc {
      defaultView = null;
      head: RankDomEl;
      private byId = new Map<string, RankDomEl>();
      constructor() {
        this.head = new RankDomEl(this, 'head');
      }
      getElementById(id: string): RankDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): RankDomEl {
        const el = new RankDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const domDoc = new RankDomDoc();
    const domRoot = new RankDomEl(domDoc, 'div');
    const ui = new ShopUI({});
    ui.mount(domRoot as unknown as HTMLElement);
    try {
      const playerStacked: ShopPlayerSnapshot = {
        ...basePlayer,
        deck: stacked8Deck.filter((c) => c.rank !== 3),
        wicks: shadowWicks,
      };
      ui.update(n4State, playerStacked);

      const rankPills = domRoot.findAll((el) => el.classList.contains('iw-deck-rank-pill'));
      expect(rankPills).toHaveLength(10);
      const pill8 = rankPills.find((p) => p.dataset.rank === '8')!;
      const pill3 = rankPills.find((p) => p.dataset.rank === '3')!;
      expect(pill8.classList.contains('is-peak')).toBe(true);
      expect(pill3.disabled).toBe(true);
      expect(pill3.classList.contains('is-zero')).toBe(true);

      // 悬停 8 点高亮所有 8 点牌并淡化非 8 点牌
      pill8.dispatch('mouseenter');
      const cardsNow = domRoot.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(cardsNow.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(7);
      expect(cardsNow.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(
        cardsNow.length - 7,
      );
      pill8.dispatch('mouseleave');
      expect(cardsNow.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);

      // 点击锁定 8 点聚焦，再点击取消；切「按点数」后 10 点牌齐聚前 4 格
      pill8.dispatch('click');
      expect(pill8.classList.contains('is-pinned')).toBe(true);
      expect(domRoot.findByClass('iw-deck-rank-status')!.textContent).toContain('已聚焦 8 点');
      expect(cardsNow.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(7);

      const sortByRankBtn = domRoot.findAll(
        (el) => el.classList.contains('iw-deck-sort-btn') && el.textContent === '按点数',
      )[0]!;
      sortByRankBtn.dispatch('click');
      const sortedCardsDom = domRoot.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(sortedCardsDom.slice(0, 4).every((c) => c.dataset.rank === '10')).toBe(true);
      // 切换排序后仍保持已锁定的 8 点高亮
      expect(sortedCardsDom.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(7);

      // 秘籍卷轴弹窗开启期间：顶部展示构筑/牌组栏、每张卷轴展示基础分跃迁与牌组适性，且后台点数胶囊禁用并抑制高亮
      ui.update(
        {
          ...n4State,
          pendingManualPack: {
            slotIndex: 7,
            packName: '宗师孤本',
            packTag: '4选2·直升2级',
            remainingPicks: 2,
            levelsPerPick: 2,
            choices: ['five_of_a_kind', 'flush', 'straight', 'four_of_a_kind'],
          },
        },
        playerStacked,
      );
      const modal = domRoot.findByClass('iw-pack-modal')!;
      expect(modal.findByClass('iw-pack-deck-bar')!.allText()).toContain('最高叠点 8点×7');
      const jumpNodes = modal.findAll((el) => el.classList.contains('iw-manual-scroll-score-jump'));
      expect(jumpNodes).toHaveLength(4);
      expect(jumpNodes[0]!.textContent).toContain('基础分');
      const fitNodes = modal.findAll((el) => el.classList.contains('iw-manual-scroll-fit'));
      expect(fitNodes).toHaveLength(4);
      expect(fitNodes[0]!.classList.contains('is-strong')).toBe(true);
      expect(
        domRoot.findAll((el) => el.classList.contains('iw-deck-card') && el.classList.contains('is-rank-match')),
      ).toHaveLength(0);
      expect(
        domRoot.findAll((el) => el.classList.contains('iw-deck-rank-pill')).every((p) => p.disabled),
      ).toBe(true);

      // 跨夜自动解除点数聚焦锁定
      ui.update(openNightShop(5, playerStacked, [], new SeededRng('rank-n5-reset')), playerStacked);
      expect(
        domRoot.findAll((el) => el.classList.contains('iw-deck-card') && el.classList.contains('is-rank-match')),
      ).toHaveLength(0);

      // §7 与零英文枚举校验
      const cssText = domDoc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).not.toMatch(/\d+(vw|vh)\b/i);
      for (const selRe of [
        /\.iw-deck-rank-pill\.is-peak\s*\{[^}]*\}/,
        /\.iw-deck-rank-pill\.is-scarce\s*\{[^}]*\}/,
        /\.iw-manual-scroll-fit\.is-strong\s*\{[^}]*\}/,
        /\.iw-manual-scroll-fit\.is-caution\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
      }
      expect(modal.allText()).not.toMatch(
        /\b(ember|frost|thunder|shadow|five_of_a_kind|four_of_a_kind|straight_flush|high_card)\b/i,
      );
    } finally {
      ui.destroy();
    }
  });

  it('灯芯槽序优化分析尊重 excludeHandTypes 与 requiresFusion:false 互斥约束（天鼓芯 / 并蒂·雷火炉不误报跨互斥规则同发）', () => {
    // 1. 天鼓芯（顺子 ×1.12）在跳电弧（顺子 +5倍）前方 -> 顺子牌型确实同发，正确检出倒挂建议
    const straightOnlyMultOrder = analyzeWickOrderOptimization([
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
    ]);
    expect(straightOnlyMultOrder).not.toBeNull();

    // 2. 纯顺子 ×倍 放在 天鼓芯（非顺雷成 +5倍，excludeHandTypes 排除顺子/同顺）前方 -> 牌型集合互斥，返回 null 零误报
    const straightVsExcludedFloor = analyzeWickOrderOptimization(
      [
        { id: 'wick_test_straight_x', sect: 'thunder', stacks: 0 },
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      ],
      {
        ...WICKS_BY_ID,
        wick_test_straight_x: {
          ...WICKS_BY_ID.wick_heaven_drum!,
          id: 'wick_test_straight_x',
          name: '测试顺子乘区',
          scoringRules: [
            {
              phase: 'on_score',
              condition: { handTypes: ['straight', 'straight_flush'] },
              mulMult: 2,
            },
          ],
        },
      },
    );
    expect(straightVsExcludedFloor).toBeNull();

    // 3. 并蒂·雷火炉（融合 ×1.38 + 非融合烬/雷 +30筹 +2倍 ×1.2）放在并蒂·冰火盏（蒸汽爆 ×1.4）后方时，
    //    蒸汽爆融合与 requiresFusion:false 非融合保底严格互斥，返回 null 零误报！
    const dualTwinOrder = analyzeWickOrderOptimization([
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
    ]);
    expect(dualTwinOrder).toBeNull();

    // 4. P2-2 回归：forbidsFusion=true 时，spellElements 无交集的规则（烬/雷 ×1.2 vs 纯霜 +6倍）绝不误报同发
    const disjointNonFusionElements = analyzeWickOrderOptimization(
      [
        { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_test_frost_spell_add', sect: 'frost', stacks: 0 },
      ],
      {
        ...WICKS_BY_ID,
        wick_test_frost_spell_add: {
          ...WICKS_BY_ID.wick_ice_crack!,
          id: 'wick_test_frost_spell_add',
          name: '测试纯霜法术加倍',
          scoringRules: [
            {
              phase: 'on_score',
              condition: { spellElements: ['frost'], minScoringCards: 2 },
              addMult: 6,
            },
          ],
        },
      },
    );
    expect(disjointNonFusionElements).toBeNull();

    // 5. 红队 P1-1 & 帕累托严格占优回归：同为 +/×倍（Tier 1）灯芯仅在「至少一分支严格增伤且无任何同发分支倒退」时判逆序
    // 5a. [并蒂·雷火炉, 天鼓芯] -> 非融合雷顺分支（rL1 +2 ×1.2 vs rR0 ×1.12 重放）调序反而降伤，属互斥权衡，帕累托严格规则下返回 null
    const furnaceDrumTradeoff: readonly WickState[] = [
      { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    expect(analyzeWickOrderOptimization(furnaceDrumTradeoff)).toBeNull();
    expect(
      analyzeWickOrderOptimization([furnaceDrumTradeoff[1]!, furnaceDrumTradeoff[0]!]),
    ).toBeNull();

    // 5b. [泼墨全收, 天鼓芯] -> 严格帕累托占优（high_card 与顺子分支互斥，唯一同发分支 delta=+7.36 且零倒退），真实 scoreHand 严格提升
    const inkDrumBad: readonly WickState[] = [
      { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    const inkDrumOpt = analyzeWickOrderOptimization(inkDrumBad);
    expect(inkDrumOpt).not.toBeNull();
    expect(inkDrumOpt!.tipText).toContain('天鼓芯');
    expect(inkDrumOpt!.tipText).toContain('泼墨全收');
    expect(inkDrumOpt!.tipText).toContain('先加更优');
    expect(analyzeWickOrderOptimization([inkDrumBad[1]!, inkDrumBad[0]!])).toBeNull();

    const thunderHighCards: readonly Card[] = [
      { id: 't1_hc_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 't1_hc_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 't1_hc_s9', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const evalInkDrum = evaluateHand(
      thunderHighCards,
      collectHandEvalOptions(inkDrumBad, WICKS_BY_ID),
    );
    const badInkDrumScore = scoreHand(evalInkDrum, {
      wicks: inkDrumBad,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('t1-ink-drum-bad'),
    }).finalScore;
    const goodInkDrumScore = scoreHand(evalInkDrum, {
      wicks: [inkDrumBad[1]!, inkDrumBad[0]!],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('t1-ink-drum-good'),
    }).finalScore;
    expect(goodInkDrumScore).toBeGreaterThan(badInkDrumScore);

    // 5c. [剪灯煞, 天鼓芯] -> 常规偶数夜剪灯煞为纯 +2 倍，调序会在全部偶数夜倒退，帕累托严格规则下返回 null
    const shearsDrumTradeoff: readonly WickState[] = [
      { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    expect(analyzeWickOrderOptimization(shearsDrumTradeoff)).toBeNull();
    expect(
      analyzeWickOrderOptimization([shearsDrumTradeoff[1]!, shearsDrumTradeoff[0]!]),
    ).toBeNull();

    // 5d. [百家灯(5门), 并蒂·霜电铃] -> 5 门百家灯 k=14 < 霜电铃 k=21，检出倒挂且反转归零
    const schoolsFrostThunderBad: readonly WickState[] = [
      { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
      { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
      { id: 'wick_ember_furnace', sect: 'ember', stacks: 0 },
      { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    const schoolsOpt = analyzeWickOrderOptimization(schoolsFrostThunderBad);
    expect(schoolsOpt).not.toBeNull();
    expect(schoolsOpt!.tipText).toContain('并蒂·霜电铃');
    expect(schoolsOpt!.tipText).toContain('百家灯');
    const schoolsFixed: readonly WickState[] = [
      schoolsFrostThunderBad[1]!,
      schoolsFrostThunderBad[0]!,
      schoolsFrostThunderBad[2]!,
      schoolsFrostThunderBad[3]!,
      schoolsFrostThunderBad[4]!,
    ];
    expect(analyzeWickOrderOptimization(schoolsFixed)).toBeNull();

    // 5e. scoringContainsElement 与 4 张融合（两对蒸汽爆不含雷）互斥防误报
    const disjointScoringElFusion = analyzeWickOrderOptimization(
      [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_test_two_pair_thunder_add', sect: 'thunder', stacks: 0 },
      ],
      {
        ...WICKS_BY_ID,
        wick_test_two_pair_thunder_add: {
          ...WICKS_BY_ID.wick_heaven_drum!,
          id: 'wick_test_two_pair_thunder_add',
          name: '测试两对含雷加倍',
          scoringRules: [
            {
              phase: 'on_score',
              condition: { handTypes: ['two_pair'], scoringContainsElement: 'thunder' },
              addMult: 6,
            },
          ],
        },
      },
    );
    expect(disjointScoringElFusion).toBeNull();
  });

  it('红队 P1-2 回归：秘籍卷轴与夜市十牌型诀谱严格对齐 handPowerMult、5 杂墨海通玄 +1 临时级与每日异象赤月焚纸全局 +1 倍', () => {
    // 1. 散牌 Lv.1->Lv.2：按单张 0.30 保底 1× 实算应为 8 -> 20（+150%），绝不虚报 8 -> 40（+400%）；
    //    五条 Lv.1 按 2.20 威能应为 125 × (12 × 2.2) = 3300（绝不低报为 1500）
    const baseManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['high_card', 'five_of_a_kind'], levelsPerPick: 1 },
      { high_card: 1, five_of_a_kind: 1 },
      [],
      WICKS_BY_ID,
    );
    expect(baseManuals[0]!.currentBaseScore).toBe(8);
    expect(baseManuals[0]!.nextBaseScore).toBe(20);
    expect(baseManuals[0]!.baseScoreGainPct).toBe(150);
    expect(baseManuals[0]!.baseScoreJumpText).toContain('基础分 8 → 20（+150%');
    expect(baseManuals[0]!.baseScoreJumpText).toContain('单张×0.3');
    expect(baseManuals[1]!.currentBaseScore).toBe(3300);
    expect(baseManuals[1]!.baseScoreJumpText).toContain('×2.2威能');

    // 2. 5 杂门派「墨海通玄」临时 +1 级 + 「赤月焚纸」allHandBaseMultBonus=1：
    //    对子 Lv.1 实际按 Lv.2（30筹 × (3+1)倍 × 1.1威能 = 132）计分，升级到 Lv.2 实际为 Lv.3（44筹 × 5倍 × 1.1 = 242）
    const fiveMiscWicks: readonly WickState[] = [
      { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ];
    const miscAnomalyManuals = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['pair'], levelsPerPick: 1 },
      { pair: 1 },
      fiveMiscWicks,
      WICKS_BY_ID,
      undefined,
      1,
    );
    expect(miscAnomalyManuals[0]!.tempLevelBonus).toBe(1);
    expect(miscAnomalyManuals[0]!.baseMultBonus).toBe(1);
    expect(miscAnomalyManuals[0]!.currentChips).toBe(30);
    expect(miscAnomalyManuals[0]!.currentMult).toBe(4);
    expect(miscAnomalyManuals[0]!.currentBaseScore).toBe(132);
    expect(miscAnomalyManuals[0]!.nextChips).toBe(44);
    expect(miscAnomalyManuals[0]!.nextMult).toBe(5);
    expect(miscAnomalyManuals[0]!.nextBaseScore).toBe(242);

    // 3. openNightShop 持久化 allHandBaseMultBonus 并透传到 ShopUI 右栏十牌型与秘籍卷轴浮层
    const basePlayer = createInitialShopPlayer('lantern_bearer');
    const miscPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: fiveMiscWicks,
    };
    const shopState = openNightShop(3, miscPlayer, [], new SeededRng('manual-mult-bonus-shop'), {
      allHandBaseMultBonus: 1,
    });
    expect(shopState.allHandBaseMultBonus).toBe(1);
    const syncedState = syncShopPriceMult(shopState, miscPlayer);
    expect(syncedState.allHandBaseMultBonus).toBe(1);

    const stateWithManualModal: ShopState = {
      ...syncedState,
      pendingManualPack: {
        slotIndex: 7,
        choices: ['pair', 'high_card'],
        remainingPicks: 1,
        levelsPerPick: 1,
      },
    };
    class ManualDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: ManualDomEl[] = [];
      parent: ManualDomEl | null = null;
      ownerDocument: ManualDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: ManualDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: ManualDomEl): ManualDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: ManualDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: ManualDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      findAll(pred: (el: ManualDomEl) => boolean): ManualDomEl[] {
        const res: ManualDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class ManualDomDoc {
      defaultView = null;
      head: ManualDomEl;
      private byId = new Map<string, ManualDomEl>();
      constructor() {
        this.head = new ManualDomEl(this, 'head');
      }
      getElementById(id: string): ManualDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ManualDomEl {
        const el = new ManualDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }
    const fakeDoc = new ManualDomDoc();
    const mountEl = new ManualDomEl(fakeDoc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      ui.update(stateWithManualModal, miscPlayer);
      const pairCell = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'pair',
      )[0]!;
      expect(pairCell.allText()).toContain('Lv.1+1');
      expect(pairCell.title).toContain('30筹 × 4倍');
      expect(pairCell.title).toContain('含异象+1倍');
      expect(pairCell.title).toContain('基分 132');

      const scrollCards = mountEl.findAll((el) => el.classList.contains('iw-manual-scroll-card'));
      expect(scrollCards.length).toBe(2);
      expect(scrollCards[0]!.allText()).toContain('Lv.1(+1) → Lv.2(+1)');
      expect(scrollCards[0]!.allText()).toContain('基础分 132 → 242');
    } finally {
      ui.destroy();
    }
  });

  it('新玩家构筑选卡配适度升级：符牌包 3 态分级（契合/中性/稀释互斥）与白话理由、行者/灯芯直连、空壳灯满槽与零蜡封灯芯防踩坑', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer');

    // 1. 符牌包 3 态配适：纯霜同素构筑下，霜牌=fit+浓度说明，异色烬牌=caution+非主力色+可跳过
    const frostPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
    };
    const frostChoices = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'nf_f7', element: 'frost', rank: 7, seal: 'gold_wax' },
          { id: 'nf_e4', element: 'ember', rank: 4, seal: 'none' },
        ],
      },
      frostPlayer,
    );
    expect(frostChoices.choices[0]).toMatchObject({
      isBuildFit: true,
      fitTone: 'fit',
      cautionBadge: null,
    });
    expect(frostChoices.choices[0]!.fitReason).toContain('10→11');
    expect(frostChoices.choices[1]).toMatchObject({
      isBuildFit: false,
      fitTone: 'caution',
      cautionBadge: '⚠ 非主力色',
    });
    expect(frostChoices.choices[1]!.fitReason).toContain('稀释');
    expect(frostChoices.choices[1]!.fitReason).toContain('跳过');

    // 2. 泼墨全收 + 墨封牌：显式给出「⚠ 互斥·墨封失效」而非空白占位
    const allInChoices = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [{ id: 'nf_ink', element: 'ember', rank: 9, seal: 'ink_seal' }],
      },
      { ...basePlayer, wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }] },
    );
    expect(allInChoices.choices[0]).toMatchObject({
      isBuildFit: false,
      fitTone: 'caution',
      cautionBadge: '⚠ 互斥·墨封失效',
    });
    expect(allInChoices.choices[0]!.fitReason).toContain('泼墨全收');

    // 3. 逆纸单点 & 红莲烬牌直连 + 0 灯芯行者本命色/蜡封早期指引
    const lotusReverseChoices = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'nf_e6', element: 'ember', rank: 6, seal: 'none' },
          { id: 'nf_s5', element: 'shadow', rank: 5, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
          { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
          { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
        ],
      },
    );
    expect(lotusReverseChoices.choices[0]!.fitBadge).toBe('✦ 契合 · 红莲叠层');
    expect(lotusReverseChoices.choices[1]!.fitBadge).toBe('✦ 契合 · 逆纸单点');

    const burnerStarterChoices = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'nf_b_e5', element: 'ember', rank: 5, seal: 'none' },
          { id: 'nf_b_f5', element: 'frost', rank: 5, seal: 'cinnabar' },
        ],
      },
      { ...createInitialShopPlayer('book_burner'), wicks: [] },
    );
    expect(burnerStarterChoices.choices[0]!.fitBadge).toBe('✦ 行者 · 烬牌');
    expect(burnerStarterChoices.choices[0]!.fitReason).toContain('焚书生');
    expect(burnerStarterChoices.choices[1]!.fitBadge).toBe('✦ 带蜡封 · 朱砂');
    expect(burnerStarterChoices.choices[1]!.fitReason).toContain('即插即用');

    // 3b. [designer P1-1 / P1-2 回归] 泛融合（纯双引）不误报「非融合色」；双并蒂（冰火盏+霜电铃）3色均契合、仅第4色影标「非融合色」；
    //     混色同素（断桥雪+2影）不把已装2影主力色误标为「非主力色」
    const twinChannelOnlyVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'tc_t6', element: 'thunder', rank: 6, seal: 'none' },
          { id: 'tc_s6', element: 'shadow', rank: 6, seal: 'none' },
        ],
      },
      { ...basePlayer, wicks: [{ id: 'wick_twin_channel', sect: 'misc', stacks: 0 }] },
    );
    expect(twinChannelOnlyVm.choices[0]!.cautionBadge).toBeNull();
    expect(twinChannelOnlyVm.choices[1]!.cautionBadge).toBeNull();

    const dualTwinVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'dt_t7', element: 'thunder', rank: 7, seal: 'none' },
          { id: 'dt_s7', element: 'shadow', rank: 7, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
          { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
        ],
      },
    );
    expect(dualTwinVm.choices[0]!.isBuildFit).toBe(true);
    expect(dualTwinVm.choices[0]!.fitTone).toBe('fit');
    expect(dualTwinVm.choices[1]!.cautionBadge).toBe('⚠ 非融合色');
    expect(dualTwinVm.choices[1]!.fitReason).toContain('烬/霜/雷');

    const mixedSnowShadowVm = buildCardPackChoicesViewModel(
      {
        sourceSlotIndex: 6,
        remainingPicks: 1,
        choices: [
          { id: 'ms_s7', element: 'shadow', rank: 7, seal: 'none' },
          { id: 'ms_e7', element: 'ember', rank: 7, seal: 'none' },
        ],
      },
      {
        ...basePlayer,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
        ],
      },
    );
    expect(mixedSnowShadowVm.choices[0]!.cautionBadge).toBeNull();
    expect(mixedSnowShadowVm.choices[1]!.cautionBadge).toBe('⚠ 非主力色');

    // 4. 货架防踩坑：4/5 槽时买「空壳灯」亮满槽失效预警；0 朱砂/琉璃牌买「烙印/青瓷脆」给前置提示；全卡带 fitReason
    const fourWickPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      inkDrops: 120,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
    };
    const hollowPreview = previewWickPurchaseResonance(fourWickPlayer, {
      wickId: 'wick_hollow_lantern',
      sect: 'shadow',
      name: '空壳灯',
      isTwin: false,
    });
    expect(hollowPreview.conflictBadgeLabel).toBe('满槽将失效');
    expect(hollowPreview.conflictWarning).toContain('空槽归零');

    const scorchPreview = previewWickPurchaseResonance(basePlayer, {
      wickId: 'wick_scorch_seal',
      sect: 'ember',
      name: '烙印',
      isTwin: false,
    });
    expect(scorchPreview.conflictWarning).toBeNull();
    expect(scorchPreview.detailNote).toContain('0 张朱砂牌');

    const baseShop = openNightShop(4, fourWickPlayer, [], new SeededRng('shelf-fit-clarity'));
    const customSlots: ShopState['slots'] = baseShop.slots.map((s, idx) =>
      idx === 2
        ? {
            id: 'slot_hollow_test',
            slotIndex: 2,
            category: 'wick' as const,
            wickId: 'wick_hollow_lantern',
            name: '空壳灯',
            sect: 'shadow' as const,
            isTwin: false,
            rarity: 'uncommon' as const,
            price: 24,
            basePrice: 24,
            shortEffect: '每空1灯芯槽 +0.6×倍率',
            sold: false,
            locked: false,
          }
        : s,
    );
    const shelfVms = buildShopShelfViewModels(
      { ...baseShop, slots: customSlots },
      fourWickPlayer,
    );
    expect(shelfVms[2]!.hasConflict).toBe(true);
    expect(shelfVms[2]!.synergyTag).toBe('满槽将失效');
    expect(shelfVms[2]!.fitReason).toContain('空槽归零');
    for (const vm of shelfVms) {
      if (!vm.item.sold) {
        expect(vm.fitReason && vm.fitReason.length > 0).toBe(true);
      }
    }

    // 5. ShopUI DOM 渲染验证（契合 / 稀释预警徽标 + 白话理由 + 货架标签悬停提示）与 CSS §7 守卫
    class FitDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: FitDomEl[] = [];
      parent: FitDomEl | null = null;
      ownerDocument: FitDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: FitDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: FitDomEl): FitDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: FitDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: FitDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      findAll(pred: (el: FitDomEl) => boolean): FitDomEl[] {
        const res: FitDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class FitDomDoc {
      defaultView = null;
      head: FitDomEl;
      private byId = new Map<string, FitDomEl>();
      constructor() {
        this.head = new FitDomEl(this, 'head');
      }
      getElementById(id: string): FitDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): FitDomEl {
        const el = new FitDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }
    const fitDoc = new FitDomDoc();
    const fitRoot = new FitDomEl(fitDoc, 'div');
    const fitUi = new ShopUI();
    fitUi.mount(fitRoot as unknown as HTMLElement);
    try {
      fitUi.update(
        {
          ...baseShop,
          slots: customSlots,
          pendingCardPack: {
            sourceSlotIndex: 6,
            remainingPicks: 1,
            choices: [
              { id: 'dom_f7', element: 'frost', rank: 7, seal: 'gold_wax' },
              { id: 'dom_e4', element: 'ember', rank: 4, seal: 'none' },
            ],
          },
        },
        frostPlayer,
      );
      const packModal = fitRoot.findAll((el) => el.classList.contains('iw-pack-modal'))[0]!;
      expect(packModal.findAll((el) => el.classList.contains('iw-pack-fit-badge'))).toHaveLength(1);
      const cautionBadges = packModal.findAll((el) => el.classList.contains('iw-pack-caution-badge'));
      expect(cautionBadges).toHaveLength(1);
      expect(cautionBadges[0]!.textContent).toBe('⚠ 非主力色');
      expect(packModal.findAll((el) => el.classList.contains('is-pack-caution'))).toHaveLength(1);
      const reasonEls = packModal.findAll((el) => el.classList.contains('iw-pack-fit-reason'));
      expect(reasonEls).toHaveLength(2);
      expect(reasonEls[0]!.textContent).toContain('10→11');
      expect(reasonEls[1]!.textContent).toContain('稀释');
      expect(packModal.allText()).not.toMatch(
        /\b(ember|frost|thunder|shadow|gold_wax|glaze|cinnabar|ink_seal)\b/i,
      );

      const cssText = fitDoc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-pack-caution-badge\s*\{[^}]*\}/,
        /\.iw-pack-fit-reason\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      fitUi.destroy();
    }
  });

  it('首次进夜市轻量三机制提示（利息 / 卖兵刃 / 刷新）：动态数值、联动聚焦高亮、离店自动标记已看与老玩家零打扰', () => {
    const rng = new SeededRng('first-shop-mech-guide-20261202');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 55);
    const n1Player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [],
      weapons: [{ id: SHOP_WEAPON_SPECS[0]!.id, tier: 1, cooldownRemaining: 0 }],
    };
    const n1Shop = openNightShop(1, n1Player, [], rng);

    // 1. 纯函数 buildFirstShopMechanicTips + computeFirstShopGuidance 实时数值核验
    const guide1 = computeFirstShopGuidance(n1Shop, n1Player)!;
    expect(guide1).not.toBeNull();
    expect(guide1.mechanicTips.map((t) => t.id)).toEqual(['interest', 'sell_weapon', 'reroll']);
    expect(guide1.mechanicTips[0]!.summary).toContain('每留 25 墨下夜 +1 息');
    expect(guide1.mechanicTips[0]!.summary).toContain('封顶 +5，125 墨满');
    expect(guide1.mechanicTips[1]!.summary).toContain('半价卖墨');
    expect(guide1.mechanicTips[1]!.summary).toContain('至少留 1 把');
    expect(guide1.mechanicTips[1]!.detail).toContain('当前仅 1 把防身兵刃');
    expect(guide1.mechanicTips[2]!.summary).toContain('现 4→下 6 墨');
    expect(guide1.mechanicTips[2]!.summary).toContain('锁');
    for (const tip of guide1.mechanicTips) {
      expect(`${tip.label} ${tip.summary} ${tip.detail}`).not.toMatch(
        /\b(interest|sell_weapon|reroll|ember|frost|thunder|shadow)\b/i,
      );
    }

    // 2. 动态分支：连刷 1 次后刷新价实时跳为 6→8；关闭利息异象切无息文案；2 把兵刃切可卖文案；0 把兵刃不误称 1 把
    const zeroWeaponTips = buildFirstShopMechanicTips(n1Shop, { ...n1Player, weapons: [] });
    expect(zeroWeaponTips[1]!.detail).toContain('尚未装备兵刃');
    const rerolledTips = buildFirstShopMechanicTips(
      { ...n1Shop, rerollCount: 1, maxInterestOverride: 0 },
      {
        ...n1Player,
        weapons: [
          { id: SHOP_WEAPON_SPECS[0]!.id, tier: 1, cooldownRemaining: 0 },
          { id: SHOP_WEAPON_SPECS[1]!.id, tier: 1, cooldownRemaining: 0 },
        ],
      },
    );
    expect(rerolledTips[0]!.summary).toContain('本局无利息');
    expect(rerolledTips[1]!.detail).toContain('当前持 2 把兵刃');
    expect(rerolledTips[2]!.summary).toContain('现 6→下 8 墨');

    // 3. ShopUI DOM 渲染：3 机制条渲染、悬停/聚焦精准高亮目标控件、开包隐去、离店自动持久化且老存档零打扰
    type MechListener = (ev?: { target?: unknown; stopPropagation?: () => void }) => void;
    class MechDomEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      tabIndex = -1;
      disabled = false;
      draggable = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: MechDomEl[] = [];
      ownerDocument: MechDomDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, MechListener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: MechDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: MechDomEl): MechDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: MechDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: MechDomEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: MechListener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn({ target: this, stopPropagation: () => {} });
      }
      findAll(pred: (el: MechDomEl) => boolean): MechDomEl[] {
        const out: MechDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class MechDomDoc {
      defaultView: {
        localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
      };
      head: MechDomEl;
      storage = new Map<string, string>();
      private byId = new Map<string, MechDomEl>();
      constructor() {
        this.head = new MechDomEl(this, 'head');
        const map = this.storage;
        this.defaultView = {
          localStorage: {
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => {
              map.set(k, v);
            },
          },
        };
      }
      getElementById(id: string): MechDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): MechDomEl {
        const el = new MechDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new MechDomDoc();
    const root = new MechDomEl(doc, 'div');
    let nextNightClicks = 0;
    const ui = new ShopUI({ onNextNight: () => nextNightClicks++ });
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(n1Shop, n1Player);
      const chips = root.findAll((el) => el.classList.contains('iw-shop-guide-mech'));
      expect(chips).toHaveLength(3);
      expect(chips.map((c) => c.dataset.mech)).toEqual(['interest', 'sell_weapon', 'reroll']);

      const interestPill = root.findAll((el) => el.classList.contains('iw-interest-pill'))[0]!;
      const weaponSlots = root.findAll((el) => el.classList.contains('iw-weapon-slots'))[0]!;
      const rerollBtn = root.findAll((el) => el.classList.contains('iw-shop-reroll-btn'))[0]!;

      // 悬停/聚焦各机制条精准亮对应控件，移出后清空
      chips[0]!.emit('mouseenter');
      expect(interestPill.classList.contains('is-guide-spotlight')).toBe(true);
      expect(weaponSlots.classList.contains('is-guide-spotlight')).toBe(false);
      expect(rerollBtn.classList.contains('is-guide-spotlight')).toBe(false);
      chips[0]!.emit('mouseleave');
      expect(interestPill.classList.contains('is-guide-spotlight')).toBe(false);

      chips[1]!.emit('focusin');
      expect(weaponSlots.classList.contains('is-guide-spotlight')).toBe(true);
      chips[1]!.emit('focusout');
      expect(weaponSlots.classList.contains('is-guide-spotlight')).toBe(false);

      chips[2]!.emit('mouseenter');
      expect(rerollBtn.classList.contains('is-guide-spotlight')).toBe(true);

      // 打开符牌包弹窗时自动隐藏三机制行并清掉聚焦光环
      ui.update(
        {
          ...n1Shop,
          pendingCardPack: {
            sourceSlotIndex: 6,
            remainingPicks: 1,
            choices: [{ id: 'p1', element: 'ember', rank: 5, seal: 'none' }],
          },
        },
        n1Player,
      );
      expect(root.findAll((el) => el.classList.contains('iw-shop-guide-mech'))).toHaveLength(0);
      expect(
        root.findAll((el) => el.classList.contains('iw-shop-reroll-btn'))[0]!.classList.contains(
          'is-guide-spotlight',
        ),
      ).toBe(false);

      // 回到货架态后，直接点「继续出战：第 2 夜 →」离店，即使没点「收起 ×」也自动写入已看标记
      ui.update(n1Shop, n1Player);
      const nextBtn = root.findAll((el) => el.classList.contains('iw-shop-next-btn'))[0]!;
      nextBtn.emit('click');
      expect(nextNightClicks).toBe(1);
      expect(doc.storage.get('inkwick_shop_guide_dismissed_v1')).toBe('1');

      // 重开新局第 1 夜再次进店 -> 绝不重复弹出
      const uiRepeat = new ShopUI();
      const rootRepeat = new MechDomEl(doc, 'div');
      uiRepeat.mount(rootRepeat as unknown as HTMLElement);
      try {
        uiRepeat.update(n1Shop, n1Player);
        expect(
          rootRepeat.findAll((el) => el.classList.contains('iw-shop-guide-strip'))[0]!.style.display,
        ).toBe('none');
        expect(rootRepeat.findAll((el) => el.classList.contains('iw-shop-guide-mech'))).toHaveLength(
          0,
        );
      } finally {
        uiRepeat.destroy();
      }

      // 老玩家存档（仅 highestNightReached >= 2，尚未结过局）同样零打扰；显式预览模式不污染存储
      const vetDoc = new MechDomDoc();
      vetDoc.storage.set(
        META_SAVE_KEY,
        JSON.stringify({ lifetimeStats: { totalRuns: 0, highestNightReached: 2 } }),
      );
      const vetRoot = new MechDomEl(vetDoc, 'div');
      const vetUi = new ShopUI();
      vetUi.mount(vetRoot as unknown as HTMLElement);
      try {
        vetUi.update(n1Shop, n1Player);
        expect(
          vetRoot.findAll((el) => el.classList.contains('iw-shop-guide-strip'))[0]!.style.display,
        ).toBe('none');
        vetUi.update(n1Shop, n1Player, { showFirstShopGuide: true });
        expect(vetRoot.findAll((el) => el.classList.contains('iw-shop-guide-mech'))).toHaveLength(3);
        vetRoot.findAll((el) => el.classList.contains('iw-shop-next-btn'))[0]!.emit('click');
        expect(vetDoc.storage.get('inkwick_shop_guide_dismissed_v1')).toBeUndefined();
      } finally {
        vetUi.destroy();
      }

      // ART_UI_DIRECTION.md §7：新增样式零 vw/vh、零红橙警示
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-shop-guide-mechanics\s*\{[^}]*\}/,
        /\.iw-shop-guide-mech\s*\{[^}]*\}/,
        /\.iw-interest-pill\.is-guide-spotlight[\s\S]*?\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('第 10 夜后大牌库轻量理牌：buildDeckBuildGroupsView 多流派三分组/互斥保护/瘦身时机与 ShopUI 一键去删杂牌置顶', () => {
    const rng = new SeededRng('late-deck-triage-20261202');
    const base = createInitialShopPlayer('frost_wanderer', 140);
    const bloatedDeck: Card[] = [
      ...base.deck.map((c, idx) =>
        idx === 10
          ? { ...c, element: 'frost' as const, rank: 10, seal: 'gold_wax' as const }
          : idx === 11
            ? { ...c, element: 'frost' as const, rank: 9, seal: 'cinnabar' as const }
            : idx === 0
              ? { ...c, element: 'ember' as const, rank: 8, seal: 'cinnabar' as const }
              : c,
      ),
      { id: 'extra_f9', element: 'frost', rank: 9, seal: 'glaze' },
      { id: 'extra_f8', element: 'frost', rank: 8, seal: 'none' },
      { id: 'extra_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'extra_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'extra_s3', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'extra_ink_mutex', element: 'frost', rank: 7, seal: 'ink_seal' },
    ];
    const frostPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: bloatedDeck,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ],
    };

    // 1. 第 9 夜不弹瘦身时机；第 12 夜 46 张大牌库触发瘦身时机，且泼墨+墨封必排在杂牌最顶、异色蜡封留过渡、头部 4 张核心标 isTopCore
    const n9Shop = openNightShop(9, frostPlayer, [], rng);
    const n9Groups = buildDeckBuildGroupsView(n9Shop, frostPlayer);
    expect(n9Groups.pruneNudge).toBeNull();

    const n12Shop = openNightShop(12, frostPlayer, [], rng);
    const n12Groups = buildDeckBuildGroupsView(n12Shop, frostPlayer);
    expect(n12Groups.hasBuildProfile).toBe(true);
    expect(n12Groups.coreCount + n12Groups.keepCount + n12Groups.fillerCount).toBe(
      bloatedDeck.length,
    );
    const topCores = Object.values(n12Groups.cardMetaById).filter((m) => m.isTopCore);
    expect(topCores).toHaveLength(4);
    expect(n12Groups.cardMetaById['extra_ink_mutex']!.tier).toBe('filler');
    expect(n12Groups.cardMetaById['extra_ink_mutex']!.reason).toContain('互斥');
    const fillerGroup = n12Groups.groups.find((g) => g.tier === 'filler')!;
    expect(fillerGroup.items[0]!.card.id).toBe('extra_ink_mutex');
    // 异色带朱砂蜡封保留在过渡组建议染墨，不误删
    expect(n12Groups.cardMetaById[bloatedDeck[0]!.id]!.tier).toBe('keep');
    expect(n12Groups.cardMetaById['extra_e2']!.tier).toBe('filler');
    expect(n12Groups.pruneNudge).not.toBeNull();
    expect(n12Groups.pruneNudge!.canAffordNow).toBe(true);
    expect(n12Groups.pruneNudge!.headline).toContain('第 12 夜瘦身时机');
    expect(n12Groups.pruneNudge!.ctaLabel).toContain('去删杂牌');

    // 本夜焚化已用完或墨不足时的边界行为
    const usedUpGroups = buildDeckBuildGroupsView(
      { ...n12Shop, incinerateCountThisNight: 1 },
      frostPlayer,
    );
    expect(usedUpGroups.pruneNudge).toBeNull();
    const lowInkGroups = buildDeckBuildGroupsView(n12Shop, { ...frostPlayer, inkDrops: 5 });
    expect(lowInkGroups.pruneNudge).not.toBeNull();
    expect(lowInkGroups.pruneNudge!.canAffordNow).toBe(false);

    // 2. 混色副门派（断桥雪+2影）与双并蒂三色（雷火炉+霜电铃）零误报；暗针/顺子/无灯芯均正常分组
    const mixedFrostShadow: ShopPlayerSnapshot = {
      ...frostPlayer,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ],
    };
    const mixedGroups = buildDeckBuildGroupsView(n12Shop, mixedFrostShadow);
    expect(mixedGroups.cardMetaById['extra_s3']!.tier).toBe('keep');
    expect(mixedGroups.cardMetaById['extra_e2']!.tier).toBe('filler');

    const doubleTwin: ShopPlayerSnapshot = {
      ...frostPlayer,
      wicks: [
        { id: 'wick_dual_ember_thunder', sect: 'ember', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
      ],
    };
    const doubleTwinGroups = buildDeckBuildGroupsView(n12Shop, doubleTwin);
    expect(doubleTwinGroups.cardMetaById['extra_f8']!.tier).toBe('core');
    expect(doubleTwinGroups.cardMetaById['extra_s3']!.tier).toBe('filler');

    const zeroWickGroups = buildDeckBuildGroupsView(n12Shop, { ...frostPlayer, wicks: [] });
    expect(zeroWickGroups.hasBuildProfile).toBe(false);
    expect(Object.values(zeroWickGroups.cardMetaById).filter((m) => m.isTopCore)).toHaveLength(0);

    // 2.5 [R1 严审 P1-1/P1-2/P2-1 回归] 逆纸奇偶点、红莲灯芯可达性、单装双响零烬偏置
    const reversePaperGroups = buildDeckBuildGroupsView(n12Shop, {
      ...frostPlayer,
      wicks: [{ id: 'wick_reverse_paper', sect: 'misc', stacks: 0 }],
    });
    expect(reversePaperGroups.hasBuildProfile).toBe(true);
    expect(reversePaperGroups.buildLabel).toBe('逆纸·奇点流');
    expect(
      Object.values(reversePaperGroups.cardMetaById).filter((m) => m.isTopCore),
    ).toHaveLength(4);
    expect(reversePaperGroups.cardMetaById['extra_f9']!.tier).toBe('core');
    expect(reversePaperGroups.cardMetaById['extra_f9']!.reason).toContain('奇数');
    expect(reversePaperGroups.cardMetaById[bloatedDeck[0]!.id]!.tier).toBe('keep');
    expect(reversePaperGroups.cardMetaById[bloatedDeck[0]!.id]!.reason).toContain('调点');
    expect(reversePaperGroups.cardMetaById['extra_e2']!.tier).toBe('filler');
    expect(reversePaperGroups.cardMetaById['extra_e2']!.reason).toContain('-5筹');

    const crimsonLotusGroups = buildDeckBuildGroupsView(n12Shop, {
      ...frostPlayer,
      wicks: [{ id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 }],
    });
    expect(crimsonLotusGroups.cardMetaById['extra_e2']!.tier).toBe('core');
    expect(crimsonLotusGroups.cardMetaById['extra_e2']!.reason).toContain('红莲灯芯');
    expect(crimsonLotusGroups.cardMetaById['extra_t2']!.tier).toBe('filler');
    expect(crimsonLotusGroups.cardMetaById['extra_t2']!.reason).toContain('不提供红莲叠层所需的烬元素');
    expect(crimsonLotusGroups.cardMetaById['extra_f8']!.tier).toBe('keep');
    expect(crimsonLotusGroups.cardMetaById['extra_f8']!.reason).toContain('染墨→烬');

    const doubleEchoDeck: Card[] = [
      { id: 'de_e5', element: 'ember', rank: 5, seal: 'none' },
      { id: 'de_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'de_t2', element: 'thunder', rank: 2, seal: 'none' },
    ];
    const doubleEchoGroups = buildDeckBuildGroupsView(n12Shop, {
      ...frostPlayer,
      deck: doubleEchoDeck,
      wicks: [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
    });
    expect(doubleEchoGroups.cardMetaById['de_e5']!.priorityScore).toBe(
      doubleEchoGroups.cardMetaById['de_f5']!.priorityScore,
    );

    // 3. ShopUI DOM：按构筑三分组 + 浏览态 4 张「契」标 + 点「去删杂牌」一键切换按构筑并把杂牌置顶且切换「荐」标
    type TriageListener = (ev?: { target?: unknown; stopPropagation?: () => void }) => void;
    class TriageEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      tabIndex = -1;
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: TriageEl[] = [];
      ownerDocument: TriageDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, TriageListener[]>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: TriageDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: TriageEl): TriageEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: TriageEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: TriageEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: TriageListener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn({ target: this, stopPropagation: () => {} });
      }
      findAll(pred: (el: TriageEl) => boolean): TriageEl[] {
        const out: TriageEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class TriageDoc {
      defaultView: {
        localStorage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
      };
      head: TriageEl;
      storage = new Map<string, string>();
      private byId = new Map<string, TriageEl>();
      constructor() {
        this.head = new TriageEl(this, 'head');
        const map = this.storage;
        this.defaultView = {
          localStorage: {
            getItem: (k: string) => map.get(k) ?? null,
            setItem: (k: string, v: string) => {
              map.set(k, v);
            },
          },
        };
      }
      getElementById(id: string): TriageEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): TriageEl {
        const el = new TriageEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new TriageDoc();
    const root = new TriageEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(n12Shop, frostPlayer);
      const sortBtns = root.findAll((el) => el.classList.contains('iw-deck-sort-btn'));
      expect(sortBtns.map((b) => b.textContent)).toEqual(['按元素', '按点数', '按构筑']);
      // 浏览态显示 4 枚「契」标与第 12 夜瘦身时机条
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-core-tag'))).toHaveLength(4);
      expect(root.findAll((el) => el.classList.contains('iw-deck-prune-nudge'))).toHaveLength(1);

      // 切换「按构筑」-> 浏览态按 core -> keep -> filler 分组
      sortBtns[2]!.emit('click');
      const browseGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(browseGroups.map((g) => g.dataset.tier)).toEqual(['core', 'keep', 'filler']);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-core-tag'))).toHaveLength(4);

      // 点「去删杂牌」-> 自动进焚化模式、隐藏瘦身条、把「可焚化杂牌」组置顶并切为「荐」标（零叠标）
      const pruneBtn = root.findAll((el) => el.classList.contains('iw-deck-prune-cta'))[0]!;
      pruneBtn.emit('click');
      expect(root.findAll((el) => el.classList.contains('iw-deck-prune-nudge'))).toHaveLength(0);
      const pruneGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(pruneGroups.map((g) => g.dataset.tier)).toEqual(['filler', 'keep', 'core']);
      expect(pruneGroups[0]!.allText()).toContain('优先点选');
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-core-tag'))).toHaveLength(0);
      const firstFillerCard = pruneGroups[0]!.findAll((el) => el.classList.contains('iw-deck-card'))[0]!;
      expect(firstFillerCard.dataset.cardId).toBe('extra_ink_mutex');
      expect(firstFillerCard.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'))).toHaveLength(
        1,
      );
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag')).length).toBeGreaterThan(
        0,
      );
      expect(pruneGroups[0]!.allText()).not.toMatch(
        /\b(core|keep|filler|ember|frost|thunder|shadow|ink_seal)\b/i,
      );

      // [R1 严审 P1-3 + R13 P2-2 回归] 按构筑下切入「染墨」模式时：
      // 1) 含「荐」异色染墨目标的 filler 组稳定前置，其余组保持 core -> keep 顺序，且绝不挂焚化专属「优先点选」；
      // 2) 退出改牌后完全复原 core -> keep -> filler；
      // 3) 切入「封蜡」（荐牌全在 core 高点素纸霜牌）时保持 core -> keep -> filler 自然序，filler 无「优先点选」。
      const dyeServiceBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('染墨 '),
      )[0]!;
      dyeServiceBtn.emit('click');
      const dyeGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(dyeGroups.map((g) => g.dataset.tier)).toEqual(['filler', 'core', 'keep']);
      expect(dyeGroups[0]!.allText()).not.toContain('优先点选');
      const firstDyeCard = dyeGroups[0]!.findAll((el) => el.classList.contains('iw-deck-card'))[0]!;
      expect(firstDyeCard.classList.contains('is-craft-rec')).toBe(true);

      const exitDyeBtn = root.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '取消')[0]!;
      exitDyeBtn.emit('click');
      expect(
        root.findAll((el) => el.classList.contains('iw-deck-group')).map((g) => g.dataset.tier),
      ).toEqual(['core', 'keep', 'filler']);

      const cinnabarBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.allText().includes('朱砂 '),
      )[0]!;
      cinnabarBtn.emit('click');
      const sealGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(sealGroups.map((g) => g.dataset.tier)).toEqual(['core', 'keep', 'filler']);
      expect(sealGroups[2]!.allText()).not.toContain('优先点选');

      // ART_UI_DIRECTION.md §7 校验：零 vw/vh、零红橙
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-deck-card-core-tag\s*\{[^}]*\}/,
        /\.iw-deck-group-head\.is-core\s*\{[^}]*\}/,
        /\.iw-deck-group-head\.is-filler\s*\{[^}]*\}/,
        /\.iw-deck-prune-nudge\s*\{[^}]*\}/,
        /\.iw-deck-prune-cta\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('夜市牌组多维速筛高亮（元素 / 蜡封 / 素纸 / 点数三维 AND 交集联动、悬停预览、一键清筛、零张自动撤锁与开包禁态）', () => {
    // 1. 纯函数校验：空态 / 单点数兼容 / 多维交集 / 0 匹配诚实文案 / 零英文枚举
    const emptyFilter = { element: null, seal: null, rank: null } as const;
    expect(hasActiveShopDeckFilter(emptyFilter)).toBe(false);
    expect(
      formatShopDeckFilterStatus({
        effective: emptyFilter,
        pinned: emptyFilter,
        hoveredDimension: null,
        matchedCount: 0,
        totalCards: 40,
        rankSummaryHint: '最高叠点 8点×5',
      }),
    ).toBe('点数分布 · 最高叠点 8点×5');

    const rankOnly = { element: null, seal: null, rank: 8 } as const;
    expect(
      formatShopDeckFilterStatus({
        effective: rankOnly,
        pinned: emptyFilter,
        hoveredDimension: 'rank',
        matchedCount: 4,
        totalCards: 40,
        rankSummaryHint: '',
      }),
    ).toBe('预览 8 点（点击锁定）');
    expect(
      formatShopDeckFilterStatus({
        effective: rankOnly,
        pinned: rankOnly,
        hoveredDimension: null,
        matchedCount: 4,
        totalCards: 40,
        rankSummaryHint: '',
      }),
    ).toBe('已聚焦 8 点（再点取消）');

    const tripleFilter = { element: 'frost', seal: 'cinnabar', rank: 8 } as const;
    expect(hasActiveShopDeckFilter(tripleFilter)).toBe(true);
    expect(matchesShopDeckCardFilter({ element: 'frost', seal: 'cinnabar', rank: 8 }, tripleFilter)).toBe(
      true,
    );
    expect(matchesShopDeckCardFilter({ element: 'frost', seal: 'gold_wax', rank: 8 }, tripleFilter)).toBe(
      false,
    );
    expect(matchesShopDeckCardFilter({ element: 'ember', seal: 'cinnabar', rank: 8 }, tripleFilter)).toBe(
      false,
    );
    const tripleStatus = formatShopDeckFilterStatus({
      effective: tripleFilter,
      pinned: tripleFilter,
      hoveredDimension: null,
      matchedCount: 1,
      totalCards: 40,
      rankSummaryHint: '',
    });
    expect(tripleStatus).toBe('聚焦 霜·朱砂·8点（1/40张）');
    expect(tripleStatus).not.toMatch(/\b(frost|cinnabar|ember|none)\b/i);

    const unsealedStatus = formatShopDeckFilterStatus({
      effective: { element: 'thunder', seal: 'none', rank: null },
      pinned: { element: 'thunder', seal: null, rank: null },
      hoveredDimension: 'seal',
      matchedCount: 9,
      totalCards: 40,
      rankSummaryHint: '',
    });
    expect(unsealedStatus).toBe('预览 雷·素纸（9/40张）');

    // 2. ShopUI 真实 DOM 三维交互闭环
    type Listener = (e?: unknown) => void;
    class FilterEl {
      tagName: string;
      ownerDocument: FilterDoc;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string) {
            this[k] = v;
          },
        },
      );
      children: FilterEl[] = [];
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cls: string[]) => cls.forEach((c) => c && this.classes.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: FilterDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: FilterEl): FilterEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: FilterEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: FilterEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      contains(node: unknown): boolean {
        if (node === this) return true;
        for (const c of this.children) {
          if (c.contains(node)) return true;
        }
        return false;
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string, extra: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({ target: this, stopPropagation: () => {}, ...extra });
        }
      }
      findAll(pred: (el: FilterEl) => boolean): FilterEl[] {
        const out: FilterEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class FilterDoc {
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      };
      head: FilterEl;
      private byId = new Map<string, FilterEl>();
      constructor() {
        this.head = new FilterEl(this, 'head');
      }
      getElementById(id: string): FilterEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): FilterEl {
        const el = new FilterEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const base = createInitialShopPlayer('frost_wanderer', 180);
    // 构造精确可控蜡封：霜 8 朱砂×1、霜 6 朱砂×1、烬 8 朱砂×1、雷 5 琉璃×1，其余全为素纸
    const customDeck: Card[] = base.deck.map((c) => {
      if (c.element === 'frost' && c.rank === 8) return { ...c, seal: 'cinnabar' };
      if (c.element === 'frost' && c.rank === 6) return { ...c, seal: 'cinnabar' };
      if (c.element === 'ember' && c.rank === 8) return { ...c, seal: 'cinnabar' };
      if (c.element === 'thunder' && c.rank === 5) return { ...c, seal: 'glaze' };
      return { ...c, seal: 'none' };
    });
    const player: ShopPlayerSnapshot = { ...base, deck: customDeck };
    const n4Shop = openNightShop(4, player, [], new SeededRng('multi-filter-n4'));

    const doc = new FilterDoc();
    const root = new FilterEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(n4Shop, player);

      const elPills = root.findAll((e) => e.classList.contains('iw-deck-filter-pill') && e.classList.contains('is-element'));
      const sealPills = root.findAll((e) => e.classList.contains('iw-deck-filter-pill') && e.classList.contains('is-seal'));
      expect(elPills).toHaveLength(4);
      expect(sealPills).toHaveLength(5);

      const frostPill = elPills.find((p) => p.dataset.filterElement === 'frost')!;
      const cinnabarPill = sealPills.find((p) => p.dataset.filterSeal === 'cinnabar')!;
      const glazePill = sealPills.find((p) => p.dataset.filterSeal === 'glaze')!;
      const goldPill = sealPills.find((p) => p.dataset.filterSeal === 'gold_wax')!;
      const unsealedPill = sealPills.find((p) => p.dataset.filterSeal === 'none')!;
      const rank8Pill = root.findAll((e) => e.classList.contains('iw-deck-rank-pill') && e.dataset.rank === '8')[0]!;
      const clearBtn = root.findAll((e) => e.dataset.action === 'clear-deck-filters')[0]!;
      const statusEl = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      const deckCards = root.findAll((e) => e.classList.contains('iw-deck-card'));

      // 0 张的金蜡禁用并带 is-zero；初始未筛选时「× 清筛」隐藏
      expect(goldPill.disabled).toBe(true);
      expect(goldPill.classList.contains('is-zero')).toBe(true);
      expect(unsealedPill.textContent).toBe('素36');
      expect(clearBtn.style.display).toBe('none');

      // 悬停霜系仅预览高亮 10 张霜牌，移出恢复
      frostPill.emit('mouseenter');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(10);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(30);
      expect(statusEl.textContent).toContain('预览 霜系（10/40张');
      frostPill.emit('mouseleave');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);

      // 三维 AND 交集：锁定 霜系 (10) -> 叠加 朱砂 (2) -> 叠加 8 点 (1)
      frostPill.emit('click');
      expect(frostPill.classList.contains('is-pinned')).toBe(true);
      expect(frostPill.attrs.get('aria-pressed')).toBe('true');
      expect(clearBtn.style.display).toBe('inline-flex');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(10);

      cinnabarPill.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(2);
      expect(statusEl.textContent).toBe('聚焦 霜·朱砂（2/40张）');

      rank8Pill.emit('click');
      const matchedTriple = deckCards.filter((c) => c.classList.contains('is-rank-match'));
      expect(matchedTriple).toHaveLength(1);
      expect(matchedTriple[0]!.dataset.element).toBe('frost');
      expect(matchedTriple[0]!.dataset.seal).toBe('cinnabar');
      expect(matchedTriple[0]!.dataset.rank).toBe('8');
      expect(statusEl.textContent).toBe('聚焦 霜·朱砂·8点（1/40张）');

      // 再点已锁定的 8 点胶囊单独取消该维度，保留 霜系 · 朱砂（toggle-unpin 回归）
      rank8Pill.emit('click');
      expect(rank8Pill.classList.contains('is-pinned')).toBe(false);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(2);
      expect(statusEl.textContent).toBe('聚焦 霜·朱砂（2/40张）');

      // 一键「× 清筛」恢复全牌组无高亮，并隐藏清筛按钮
      clearBtn.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(0);
      expect(clearBtn.style.display).toBe('none');
      expect(frostPill.attrs.get('aria-pressed')).toBe('false');

      // 非空双维交集为 0 张（烬 + 琉璃）时诚实展示 0/40张 计数而非静默失效
      const emberPill = elPills.find((p) => p.dataset.filterElement === 'ember')!;
      emberPill.emit('click');
      glazePill.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(40);
      expect(statusEl.textContent).toBe('聚焦 烬·琉璃（0/40张）');
      clearBtn.emit('click');

      // 锁定琉璃蜡(1张) 后若玩家焚化/移除该琉璃牌导致数量归 0，自动撤锁不卡死
      glazePill.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(1);
      const noGlazePlayer: ShopPlayerSnapshot = {
        ...player,
        deck: player.deck.filter((c) => c.seal !== 'glaze'),
      };
      ui.update(n4Shop, noGlazePlayer);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-dimmed')),
      ).toHaveLength(0);
      expect(
        root.findAll((e) => e.dataset.filterSeal === 'glaze')[0]!.disabled,
      ).toBe(true);

      // 锁定素纸后开启开包弹窗：禁用全部元素/蜡封/点数胶囊及清筛按钮并抑制高亮
      root.findAll((e) => e.dataset.filterSeal === 'none')[0]!.emit('click');
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match'))
          .length,
      ).toBe(36);
      ui.update(
        {
          ...n4Shop,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '霜墨符包',
            packTag: '3选1',
            remainingPicks: 1,
            choices: [customDeck[0]!, customDeck[1]!, customDeck[2]!],
          },
        },
        noGlazePlayer,
      );
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-filter-pill')).every((p) => p.disabled),
      ).toBe(true);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-rank-pill')).every((p) => p.disabled),
      ).toBe(true);
      expect(root.findAll((e) => e.dataset.action === 'clear-deck-filters')[0]!.disabled).toBe(true);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match')),
      ).toHaveLength(0);
      expect(root.findAll((e) => e.dataset.action === 'clear-deck-filters')[0]!.style.display).toBe(
        'none',
      );

      // 同夜秘籍卷轴弹窗亦抑制高亮，关闭弹窗后自动恢复原素纸锁定
      ui.update(
        {
          ...n4Shop,
          pendingManualPack: {
            slotIndex: 7,
            packName: '秘籍卷轴',
            packTag: '3选1',
            remainingPicks: 1,
            levelsPerPick: 1,
            choices: ['pair', 'flush', 'straight'],
          },
        },
        noGlazePlayer,
      );
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match')),
      ).toHaveLength(0);
      ui.update(n4Shop, noGlazePlayer);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match')),
      ).toHaveLength(36);

      // 跨夜自动清零全部锁定筛选
      ui.update(openNightShop(5, noGlazePlayer, [], new SeededRng('multi-filter-n5')), noGlazePlayer);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match')),
      ).toHaveLength(0);

      // ART_UI_DIRECTION.md §7 校验：零 vw/vh、零红橙描边/外发光
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-deck-filter-pill\s*\{[^}]*\}/,
        /\.iw-deck-filter-pill:hover:not\(:disabled\)\s*\{[^}]*\}/,
        /\.iw-deck-filter-pill\.is-active,\s*\.iw-deck-filter-pill\.is-pinned\s*\{[^}]*\}/,
        /\.iw-deck-filter-clear\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('夜市左栏货架 ↔ 中栏牌库实时悬停联动聚光（单源灯芯/并蒂/强前置蜡封防买废/符牌包纯函数 + ShopUI DOM 闭环）', () => {
    const basePlayer = createInitialShopPlayer('frost_wanderer', 220);
    // 构造无朱砂、含 2 张金蜡 + 1 张琉璃 的 40 张牌库
    const noCinnabarDeck: Card[] = basePlayer.deck.map((c) => {
      if (c.element === 'frost' && c.rank === 9) return { ...c, seal: 'gold_wax' };
      if (c.element === 'frost' && c.rank === 10) return { ...c, seal: 'gold_wax' };
      if (c.element === 'thunder' && c.rank === 7) return { ...c, seal: 'glaze' };
      return { ...c, seal: 'none' };
    });
    const playerNoCinnabar: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
      deck: noCinnabarDeck,
    };

    const withCinnabarDeck: Card[] = noCinnabarDeck.map((c) => {
      if (c.element === 'ember' && (c.rank === 8 || c.rank === 9)) {
        return { ...c, seal: 'cinnabar' };
      }
      return c;
    });
    const playerWithCinnabar: ShopPlayerSnapshot = {
      ...playerNoCinnabar,
      deck: withCinnabarDeck,
    };

    const makeWickSlot = (
      slotIndex: number,
      wickId: string,
      overrides: Partial<{ sold: boolean; secondarySect: 'ember' | 'frost' | 'thunder' | 'shadow' }> = {},
    ) => {
      const def = WICKS_BY_ID[wickId]!;
      return {
        slotIndex,
        category: 'wick' as const,
        id: `slot_${wickId}`,
        wickId: def.id,
        name: def.name,
        sect: def.sect,
        ...(overrides.secondarySect !== undefined
          ? { secondarySect: overrides.secondarySect }
          : def.secondarySect !== undefined
            ? { secondarySect: def.secondarySect }
            : {}),
        rarity: def.rarity,
        isTwin: Boolean(overrides.secondarySect ?? def.secondarySect),
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold: overrides.sold ?? false,
        shortEffect: def.shortEffect,
      };
    };

    const makePackSlot = (slotIndex: number, packId: string, sold = false) => {
      const def = CARD_PACK_CATALOG.find((p) => p.id === packId)!;
      return {
        slotIndex,
        category: 'card_pack' as const,
        id: `slot_${packId}`,
        packId: def.id,
        packKind: def.kind,
        name: def.name,
        rarity: def.rarity,
        offerCount: def.offerCount,
        pickCount: def.pickCount,
        guaranteedSeal: def.guaranteedSeal,
        synergyTag: def.synergyTag,
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold,
        shortEffect: def.shortEffect,
      };
    };

    // 1. 纯函数校验：单元素灯芯（霜门寒砚）
    const frostSpot = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_winter_ink'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(frostSpot).not.toBeNull();
    expect(frostSpot!.category).toBe('wick');
    expect(frostSpot!.tone).toBe('synergy');
    expect(frostSpot!.matchedCount).toBe(10);
    expect(frostSpot!.totalCards).toBe(40);
    expect(frostSpot!.matchedCardIds).toHaveLength(10);
    expect(frostSpot!.statusText).toBe('货架·寒砚：10/40张霜牌');

    // 2. 双元素并蒂灯芯（冰火盏）
    const twinSpot = computeShopShelfDeckSpotlight(
      makeWickSlot(3, 'wick_dual_ember_frost'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(twinSpot).not.toBeNull();
    expect(twinSpot!.tone).toBe('synergy');
    expect(twinSpot!.matchedCount).toBe(20);
    expect(twinSpot!.totalCards).toBe(40);
    expect(twinSpot!.statusText).toBe('货架·并蒂·冰火盏：烬/霜共20/40张');
    expect(twinSpot!.tooltipText).toContain('烬 10 张');
    expect(twinSpot!.tooltipText).toContain('霜 10 张');

    // 3. 强前置蜡封灯芯：0 张朱砂 warn 态 vs 2 张朱砂 synergy 态
    const scorchWarn = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_scorch_seal'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(scorchWarn).not.toBeNull();
    expect(scorchWarn!.tone).toBe('warn');
    expect(scorchWarn!.matchedCount).toBe(0);
    expect(scorchWarn!.matchedCardIds).toEqual([]);
    expect(scorchWarn!.statusText).toBe('⚠ 烙印：0/40张朱砂（需封蜡）');
    expect(scorchWarn!.tooltipText).toContain('朱砂');
    expect(scorchWarn!.tooltipText).toContain('中栏');

    const scorchSynergy = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_scorch_seal'),
      playerWithCinnabar,
      WICKS_BY_ID,
    );
    expect(scorchSynergy).not.toBeNull();
    expect(scorchSynergy!.tone).toBe('synergy');
    expect(scorchSynergy!.matchedCount).toBe(2);
    expect(scorchSynergy!.matchedCardIds).toHaveLength(2);
    expect(scorchSynergy!.statusText).toBe('货架·烙印：2/40张朱砂');

    // 青瓷脆在有 1 张琉璃时 synergy，0 张琉璃时 warn
    const glazeSynergy = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_celadon_glaze'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(glazeSynergy!.tone).toBe('synergy');
    expect(glazeSynergy!.matchedCount).toBe(1);
    expect(glazeSynergy!.statusText).toBe('货架·青瓷脆：1/40张琉璃');

    const playerNoSeals: ShopPlayerSnapshot = {
      ...playerNoCinnabar,
      deck: noCinnabarDeck.map((c) => ({ ...c, seal: 'none' })),
    };
    const glazeWarn = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_celadon_glaze'),
      playerNoSeals,
      WICKS_BY_ID,
    );
    expect(glazeWarn!.tone).toBe('warn');
    expect(glazeWarn!.matchedCount).toBe(0);
    expect(glazeWarn!.statusText).toBe('⚠ 青瓷脆：0/40张琉璃（需封蜡）');

    // 4. 显式牌面条件优先于单元素兜底：影门「暗针」含独立三条系+35筹规则（0 张 1–3 点时仍为 synergy 且提示余效仍发）；杂家「逆纸」仅奇数正向规则（0 张奇数进 warn）；纯通用杂家（守财灯）返回 null
    const ghostNeedleSpot = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_ghost_needle'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(ghostNeedleSpot).not.toBeNull();
    expect(ghostNeedleSpot!.tone).toBe('synergy');
    expect(ghostNeedleSpot!.matchedCount).toBe(12);
    expect(ghostNeedleSpot!.statusText).toBe('货架·暗针：12/40张1–3点');
    expect(ghostNeedleSpot!.tooltipText).toContain('影门');
    expect(ghostNeedleSpot!.tooltipText).toContain('1–3点');

    const noLowRankPlayer: ShopPlayerSnapshot = {
      ...playerNoCinnabar,
      deck: noCinnabarDeck.filter((c) => c.rank > 3),
    };
    const ghostNeedleNoLowRank = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_ghost_needle'),
      noLowRankPlayer,
      WICKS_BY_ID,
    );
    expect(ghostNeedleNoLowRank).not.toBeNull();
    expect(ghostNeedleNoLowRank!.tone).toBe('synergy');
    expect(ghostNeedleNoLowRank!.matchedCount).toBe(0);
    expect(ghostNeedleNoLowRank!.statusText).toBe(
      `货架·暗针：0/${noLowRankPlayer.deck.length}张1–3点(余效仍发)`,
    );
    expect(ghostNeedleNoLowRank!.tooltipText).not.toContain('暂时无法触发');

    const reversePaperSpot = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_reverse_paper'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(reversePaperSpot).not.toBeNull();
    expect(reversePaperSpot!.tone).toBe('synergy');
    expect(reversePaperSpot!.matchedCount).toBe(20);
    expect(reversePaperSpot!.statusText).toBe('货架·逆纸：20/40张奇数牌');
    expect(
      computeShopShelfDeckSpotlight(makeWickSlot(2, 'wick_miser_lamp'), playerNoCinnabar, WICKS_BY_ID),
    ).toBeNull();

    // 5. 符牌包：封蜡包 / 单色包 / 连号包 / 重影叠点包 / 常规包
    const waxPackSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_wax_sealed'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(waxPackSpot).not.toBeNull();
    expect(waxPackSpot!.category).toBe('card_pack');
    expect(waxPackSpot!.tone).toBe('synergy');
    expect(waxPackSpot!.matchedCount).toBe(3);
    expect(waxPackSpot!.statusText).toBe('货架·御赐蜡封匣：已有3/40张蜡封');

    const focusedPackSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_element_focused'),
      playerNoCinnabar,
      WICKS_BY_ID,
    );
    expect(focusedPackSpot).not.toBeNull();
    expect(focusedPackSpot!.matchedCount).toBe(10);
    expect(focusedPackSpot!.statusText).toBe('货架·单色灵墨包：已有10/40张霜牌');

    // 单色灵墨包在无非杂家灯芯时 shopEngine 随机择一，故不虚报确定元素（返回 null）；双门并列时聚光并列候选
    expect(
      computeShopShelfDeckSpotlight(
        makePackSlot(6, 'pack_element_focused'),
        { ...playerNoCinnabar, wicks: [] },
        WICKS_BY_ID,
      ),
    ).toBeNull();
    const tiedFocusedSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_element_focused'),
      {
        ...playerNoCinnabar,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
      },
      WICKS_BY_ID,
    );
    expect(tiedFocusedSpot).not.toBeNull();
    expect(tiedFocusedSpot!.matchedCount).toBe(20);
    expect(tiedFocusedSpot!.statusText).toBe('货架·单色灵墨包：烬/霜择一(20张)');

    const scarceDeck: Card[] = noCinnabarDeck.filter((c) => !(c.rank === 4 && c.element !== 'frost'));
    const straightPackSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_straight_scroll'),
      { ...playerNoCinnabar, deck: scarceDeck },
      WICKS_BY_ID,
    );
    expect(straightPackSpot).not.toBeNull();
    // 4 点偏薄时 shopEngine 最高权重连段为 2–4 / 3–5 / 4–6（覆盖 2–6 点，共 4+4+1+4+4 = 17 张）
    expect(straightPackSpot!.matchedCount).toBe(17);
    expect(straightPackSpot!.statusText).toBe('货架·连号行云包：高权2–6点(17张)');

    const stackedDeck: Card[] = [
      ...noCinnabarDeck,
      { id: 'extra_8_a', element: 'frost', rank: 8, seal: 'none' },
      { id: 'extra_8_b', element: 'ember', rank: 8, seal: 'none' },
    ];
    const heavyPackSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_heavy_rank'),
      { ...playerNoCinnabar, deck: stackedDeck },
      WICKS_BY_ID,
    );
    expect(heavyPackSpot).not.toBeNull();
    expect(heavyPackSpot!.matchedCount).toBe(6);
    expect(heavyPackSpot!.statusText).toBe(`货架·重影叠点包：主点8共6/${stackedDeck.length}张`);

    // 均衡 40 张起始牌库下连号包与重影包权重完全均匀，绝不伪造 8–10 点偏置，返回 null
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_straight_scroll'), playerNoCinnabar, WICKS_BY_ID),
    ).toBeNull();
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_heavy_rank'), playerNoCinnabar, WICKS_BY_ID),
    ).toBeNull();
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_standard'), playerNoCinnabar, WICKS_BY_ID),
    ).toBeNull();

    // 6. 已售出与非灯芯/符牌包返回 null
    expect(
      computeShopShelfDeckSpotlight(
        makeWickSlot(2, 'wick_winter_ink', { sold: true }),
        playerNoCinnabar,
        WICKS_BY_ID,
      ),
    ).toBeNull();
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_wax_sealed', true), playerNoCinnabar, WICKS_BY_ID),
    ).toBeNull();

    const baseShop = openNightShop(4, playerNoCinnabar, [], new SeededRng('shelf-spotlight-check'));
    const weaponSlot = baseShop.slots.find((s) => s.category === 'weapon')!;
    const itemSlot = baseShop.slots.find((s) => s.category === 'item')!;
    const manualSlot = baseShop.slots.find((s) => s.category === 'manual')!;
    expect(computeShopShelfDeckSpotlight(weaponSlot, playerNoCinnabar, WICKS_BY_ID)).toBeNull();
    expect(computeShopShelfDeckSpotlight(itemSlot, playerNoCinnabar, WICKS_BY_ID)).toBeNull();
    expect(computeShopShelfDeckSpotlight(manualSlot, playerNoCinnabar, WICKS_BY_ID)).toBeNull();

    // 7. 全量 43 灯芯 + 6 符牌包：零英文枚举 & 紧凑字数防 720p 截断
    const forbiddenAsciiRe =
      /\b(ember|frost|thunder|shadow|misc|cinnabar|glaze|ink_seal|gold_wax|wick|card_pack|synergy|warn|standard|element_focused|straight_scroll|heavy_rank|wax_sealed|imperial_treasury)\b/i;
    for (const wick of WICKS) {
      const spot = computeShopShelfDeckSpotlight(
        makeWickSlot(2, wick.id),
        playerNoCinnabar,
        WICKS_BY_ID,
      );
      if (!spot) continue;
      expect(spot.statusText).not.toMatch(forbiddenAsciiRe);
      expect(spot.tooltipText).not.toMatch(forbiddenAsciiRe);
      expect(spot.targetLabel).not.toMatch(forbiddenAsciiRe);
      expect(spot.statusText.length).toBeLessThanOrEqual(21);
    }
    for (const pack of CARD_PACK_CATALOG) {
      const spot = computeShopShelfDeckSpotlight(
        makePackSlot(6, pack.id),
        playerNoCinnabar,
        WICKS_BY_ID,
      );
      if (!spot) continue;
      expect(spot.statusText).not.toMatch(forbiddenAsciiRe);
      expect(spot.tooltipText).not.toMatch(forbiddenAsciiRe);
      expect(spot.targetLabel).not.toMatch(forbiddenAsciiRe);
      expect(spot.statusText.length).toBeLessThanOrEqual(21);
    }

    // 8. 真实 ShopUI DOM 闭环测试
    type Listener = (e?: unknown) => void;
    class SpotEl {
      tagName: string;
      ownerDocument: SpotDoc;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string) {
            this[k] = v;
          },
        },
      );
      children: SpotEl[] = [];
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cls: string[]) => cls.forEach((c) => c && this.classes.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => c && this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: SpotDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: SpotEl): SpotEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: SpotEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: SpotEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      contains(node: unknown): boolean {
        if (node === this) return true;
        for (const c of this.children) {
          if (c.contains(node)) return true;
        }
        return false;
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string, extra: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({ target: this, stopPropagation: () => {}, ...extra });
        }
      }
      findAll(pred: (el: SpotEl) => boolean): SpotEl[] {
        const out: SpotEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class SpotDoc {
      activeElement: SpotEl | null = null;
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      };
      head: SpotEl;
      private byId = new Map<string, SpotEl>();
      constructor() {
        this.head = new SpotEl(this, 'head');
      }
      getElementById(id: string): SpotEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): SpotEl {
        const el = new SpotEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const customShop: ShopState = {
      ...baseShop,
      slots: [
        baseShop.slots[0]!,
        baseShop.slots[1]!,
        makeWickSlot(2, 'wick_scorch_seal'),
        makeWickSlot(3, 'wick_winter_ink'),
        baseShop.slots[4]!,
        baseShop.slots[5]!,
        makePackSlot(6, 'pack_wax_sealed'),
        baseShop.slots[7]!,
      ],
    };

    const boughtSlots: number[] = [];
    const doc = new SpotDoc();
    const root = new SpotEl(doc, 'div');
    const ui = new ShopUI({
      onBuySlot: (idx) => boughtSlots.push(idx),
    });
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(customShop, playerNoCinnabar);

      const shelfCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      expect(shelfCards).toHaveLength(8);
      const scorchCard = shelfCards[2]!;
      const frostWickCard = shelfCards[3]!;
      const waxPackCard = shelfCards[6]!;
      const statusEl = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      const deckCards = root.findAll((e) => e.classList.contains('iw-deck-card'));
      const frostFilterPill = root.findAll((e) => e.dataset.filterElement === 'frost')[0]!;
      const wickPreviewBanner = root.findAll((e) => e.classList.contains('iw-wick-preview-banner'))[0]!;

      // 先锁定中栏「霜系」筛选（10 张霜牌亮，30 张暗）
      frostFilterPill.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(10);
      expect(statusEl.textContent).toBe('已聚焦 霜系（10/40张）');

      // 悬停左栏 wick_scorch_seal（0 张朱砂）→ 中栏 0 亮 / 全 40 暗 + .is-shelf-spotlight.is-shelf-warn，已锁霜胶囊暂挂 .is-suspended 防交集误解
      scorchCard.emit('mouseenter');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(40);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      expect(statusEl.textContent).toBe('⚠ 烙印：0/40张朱砂（需封蜡）');
      expect(statusEl.title).toContain('中栏');
      expect(wickPreviewBanner.classList.contains('is-visible')).toBe(true);
      expect(frostFilterPill.classList.contains('is-pinned')).toBe(true);
      expect(frostFilterPill.classList.contains('is-active')).toBe(false);
      expect(frostFilterPill.classList.contains('is-suspended')).toBe(true);

      // 鼠标仍在卡内时子按钮失焦（relatedTarget 为 null 或卡内锁按钮）不撤光
      const scorchLockBtn = scorchCard.findAll((e) => e.tagName === 'BUTTON' && e.textContent === '锁')[0]!;
      scorchCard.emit('focusout', { relatedTarget: scorchLockBtn });
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      scorchCard.emit('focusout', { relatedTarget: null });
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);

      // 移出后自动移除聚光样式并无损恢复玩家原锁定霜系筛选（含 .is-active 恢复与 .is-suspended 清除）
      scorchCard.emit('mouseleave');
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(frostFilterPill.classList.contains('is-active')).toBe(true);
      expect(frostFilterPill.classList.contains('is-suspended')).toBe(false);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(10);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(30);
      expect(statusEl.textContent).toBe('已聚焦 霜系（10/40张）');

      // 键盘焦点进入卡内 → 切至卡内另一按钮（relatedTarget 在卡内）保持聚光；切出卡片（relatedTarget 在卡外）才撤光
      scorchCard.emit('focusin');
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      scorchCard.emit('focusout', { relatedTarget: scorchLockBtn });
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      scorchCard.emit('focusout', { relatedTarget: frostWickCard });
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(statusEl.textContent).toBe('已聚焦 霜系（10/40张）');

      // 点击锁按钮同样防御性清聚光
      scorchCard.emit('focusin');
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      scorchLockBtn.emit('click');
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);

      // 清除中栏锁定筛选后，悬停霜门灯芯（寒砚）→ 中栏精确亮起全部 10 张霜牌
      root.findAll((e) => e.dataset.action === 'clear-deck-filters')[0]!.emit('click');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);

      frostWickCard.emit('mouseenter');
      const matchedFrost = deckCards.filter((c) => c.classList.contains('is-rank-match'));
      expect(matchedFrost).toHaveLength(10);
      expect(matchedFrost.every((c) => c.dataset.element === 'frost')).toBe(true);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(30);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(statusEl.textContent).toBe('货架·寒砚：10/40张霜牌');
      frostWickCard.emit('mouseleave');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);

      // 悬停封蜡符牌包（御赐蜡封匣）→ 中栏精确亮起 3 张已有蜡封牌；点买按钮立即清空聚光态防残留
      waxPackCard.emit('mouseenter');
      const matchedSealed = deckCards.filter((c) => c.classList.contains('is-rank-match'));
      expect(matchedSealed).toHaveLength(3);
      expect(matchedSealed.every((c) => c.dataset.seal !== 'none')).toBe(true);
      expect(statusEl.textContent).toBe('货架·御赐蜡封匣：已有3/40张蜡封');
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);

      const packBuyBtn = waxPackCard.findAll((e) => e.classList.contains('iw-shelf-buy-btn'))[0]!;
      packBuyBtn.emit('click');
      expect(boughtSlots).toEqual([6]);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);

      // 开包态（pendingCardPack）抑制货架联动
      ui.update(
        {
          ...customShop,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '御赐蜡封匣',
            packTag: '必带蜡封',
            remainingPicks: 1,
            choices: [noCinnabarDeck[0]!, noCinnabarDeck[1]!, noCinnabarDeck[2]!],
          },
        },
        playerNoCinnabar,
      );
      const pendingShelfCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      pendingShelfCards[2]!.emit('mouseenter');
      const pendingStatusEl = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      expect(pendingStatusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(pendingStatusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-match')),
      ).toHaveLength(0);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-dimmed')),
      ).toHaveLength(0);

      // 恢复正常夜悬停后跨夜自动清理聚光态
      ui.update(customShop, playerNoCinnabar);
      root.findAll((e) => e.classList.contains('iw-shelf-card'))[2]!.emit('mouseenter');
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!.classList.contains(
          'is-shelf-warn',
        ),
      ).toBe(true);
      const n5Shop = openNightShop(5, playerNoCinnabar, [], new SeededRng('shelf-spotlight-n5'));
      ui.update(n5Shop, playerNoCinnabar);
      const n5StatusEl = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      expect(n5StatusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(n5StatusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(
        root.findAll((e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-rank-dimmed')),
      ).toHaveLength(0);

      // §7 CSS 正则校验：零 vw/vh、零红橙
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-deck-rank-status\.is-shelf-spotlight\s*\{[^}]*\}/,
        /\.iw-deck-rank-status\.is-shelf-warn\s*\{[^}]*\}/,
        /\.iw-deck-filter-pill\.is-pinned\.is-suspended,\s*\.iw-deck-rank-pill\.is-pinned\.is-suspended\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('左栏秘籍卷轴 ↔ 右栏十诀谱实时候选升阶预览（全 5 卷轴纯函数 + ShopUI DOM 闭环 + §7 CSS 校验）', () => {
    const basePlayer = createInitialShopPlayer('frost_wanderer', 260);
    const frostPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_ice_crack', sect: 'frost', stacks: 0 }],
    };
    const wicklessPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [],
    };
    const allInInkPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
    };
    const emberRemnantPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    };

    const makeManualSlot = (slotIndex: number, packId: string, sold = false) => {
      const def = MANUAL_PACK_CATALOG.find((p) => p.id === packId)!;
      return {
        slotIndex,
        category: 'manual' as const,
        id: def.id === 'manual_standard' ? 'shop_manual_pack' : def.id,
        packId: def.id,
        packKind: def.kind,
        rarity: def.rarity,
        levelsPerPick: def.levelsPerPick,
        synergyTag: def.synergyTag,
        handType: 'flush' as const,
        manualName: def.name,
        name: def.name,
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold,
        offerCount: def.offerCount,
        pickCount: def.pickCount,
        shortEffect: def.shortEffect,
      };
    };

    const forbiddenAsciiRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|ember|frost|thunder|shadow|misc|manual_standard|manual_sect_codex|manual_high_hand|manual_double_scroll|manual_grandmaster_tome|highHandOnly|excludeHighCardUnlessBuild)\b/i;

    // 1. 全 5 种 MANUAL_PACK_CATALOG 精确校验
    const stdPreview = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_standard'),
      frostPlayer,
      WICKS_BY_ID,
    );
    expect(stdPreview).not.toBeNull();
    expect(stdPreview!.offerCount).toBe(3);
    expect(stdPreview!.pickCount).toBe(1);
    expect(stdPreview!.levelsPerPick).toBe(1);
    expect(stdPreview!.guaranteedAffinityCount).toBe(1);
    expect(stdPreview!.eligibleHandTypes).toHaveLength(10);
    expect(stdPreview!.excludedHandTypes).toEqual([]);
    expect(stdPreview!.priorityHandTypes).toEqual(['flush', 'straight_flush']);
    expect(stdPreview!.bannerText).toContain('3选1·+1级');
    expect(stdPreview!.bannerText).toContain('保底1亲和');

    // 无灯芯第 1 夜无构筑亲和命中
    const wicklessStd = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_standard'),
      wicklessPlayer,
      WICKS_BY_ID,
    );
    expect(wicklessStd).not.toBeNull();
    expect(wicklessStd!.priorityHandTypes).toEqual([]);
    expect(wicklessStd!.bannerText).toBe('预览「秘籍卷轴」：3选1·+1级 · 候选10种牌型');

    // manual_sect_codex：常规排除 high_card；装 wick_remnant_ember（主规则 ≥2 成牌）仍排除；装 wick_all_in_ink（泼墨全收）时包含 high_card！
    const codexFrost = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_sect_codex'),
      frostPlayer,
      WICKS_BY_ID,
    );
    expect(codexFrost).not.toBeNull();
    expect(codexFrost!.offerCount).toBe(3);
    expect(codexFrost!.pickCount).toBe(1);
    expect(codexFrost!.levelsPerPick).toBe(1);
    expect(codexFrost!.guaranteedAffinityCount).toBe(2);
    expect(codexFrost!.eligibleHandTypes).toHaveLength(9);
    expect(codexFrost!.excludedHandTypes).toEqual(['high_card']);
    expect(codexFrost!.priorityHandTypes).toEqual(['flush', 'straight_flush']);

    const codexRemnant = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_sect_codex'),
      emberRemnantPlayer,
      WICKS_BY_ID,
    );
    expect(codexRemnant!.excludedHandTypes).toEqual(['high_card']);
    expect(codexRemnant!.priorityHandTypes).toEqual(['two_pair']);

    const codexAllInInk = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_sect_codex'),
      allInInkPlayer,
      WICKS_BY_ID,
    );
    expect(codexAllInInk).not.toBeNull();
    expect(codexAllInInk!.eligibleHandTypes).toHaveLength(10);
    expect(codexAllInInk!.eligibleHandTypes).toContain('high_card');
    expect(codexAllInInk!.excludedHandTypes).toEqual([]);
    expect(codexAllInInk!.priorityHandTypes[0]).toBe('high_card');

    // manual_high_hand：精确 7 候选 + 排除 high_card/pair/two_pair + +2级
    const highHandPreview = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_high_hand'),
      frostPlayer,
      WICKS_BY_ID,
    );
    expect(highHandPreview).not.toBeNull();
    expect(highHandPreview!.offerCount).toBe(3);
    expect(highHandPreview!.pickCount).toBe(1);
    expect(highHandPreview!.levelsPerPick).toBe(2);
    expect(highHandPreview!.guaranteedAffinityCount).toBe(1);
    expect(highHandPreview!.eligibleHandTypes).toHaveLength(7);
    expect(highHandPreview!.excludedHandTypes).toEqual(['high_card', 'pair', 'two_pair']);
    expect(highHandPreview!.priorityHandTypes).toEqual(['flush', 'straight_flush']);
    expect(highHandPreview!.bannerText).toContain('3选1·+2级');
    expect(highHandPreview!.tooltipText).toContain('排除散牌、对子、两对');

    // 显式传入 night < 10 且无 5 张同点时，对齐 shopEngine.collectEligibleManualHandTypes 同步门控 five_of_a_kind
    const highHandNight5 = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_high_hand'),
      frostPlayer,
      WICKS_BY_ID,
      5,
    );
    expect(highHandNight5!.eligibleHandTypes).toHaveLength(6);
    expect(highHandNight5!.excludedHandTypes).toEqual([
      'high_card',
      'pair',
      'two_pair',
      'five_of_a_kind',
    ]);
    const fiveRankDeck: Card[] = [
      ...frostPlayer.deck,
      { id: 'dup_9_extra', element: 'frost', rank: 9, seal: 'none' },
    ];
    const highHandNight5WithFive = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_high_hand'),
      { ...frostPlayer, deck: fiveRankDeck },
      WICKS_BY_ID,
      5,
    );
    expect(highHandNight5WithFive!.eligibleHandTypes).toHaveLength(7);
    expect(highHandNight5WithFive!.excludedHandTypes).toEqual(['high_card', 'pair', 'two_pair']);

    // manual_double_scroll：4选2 + +1级 + 保底2亲和 + 常规排除 high_card
    const doubleScrollPreview = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_double_scroll'),
      frostPlayer,
      WICKS_BY_ID,
    );
    expect(doubleScrollPreview).not.toBeNull();
    expect(doubleScrollPreview!.offerCount).toBe(4);
    expect(doubleScrollPreview!.pickCount).toBe(2);
    expect(doubleScrollPreview!.levelsPerPick).toBe(1);
    expect(doubleScrollPreview!.guaranteedAffinityCount).toBe(2);
    expect(doubleScrollPreview!.eligibleHandTypes).toHaveLength(9);
    expect(doubleScrollPreview!.excludedHandTypes).toEqual(['high_card']);
    expect(doubleScrollPreview!.priorityHandTypes).toEqual(['flush', 'straight_flush']);

    // manual_grandmaster_tome：4选2 + +2级 + 保底2亲和 + 常规排除 high_card
    const grandmasterPreview = previewManualPackShelfHover(
      makeManualSlot(7, 'manual_grandmaster_tome'),
      frostPlayer,
      WICKS_BY_ID,
    );
    expect(grandmasterPreview).not.toBeNull();
    expect(grandmasterPreview!.offerCount).toBe(4);
    expect(grandmasterPreview!.pickCount).toBe(2);
    expect(grandmasterPreview!.levelsPerPick).toBe(2);
    expect(grandmasterPreview!.guaranteedAffinityCount).toBe(2);
    expect(grandmasterPreview!.eligibleHandTypes).toHaveLength(9);
    expect(grandmasterPreview!.excludedHandTypes).toEqual(['high_card']);
    expect(grandmasterPreview!.priorityHandTypes).toEqual(['flush', 'straight_flush']);
    expect(grandmasterPreview!.tooltipText).toContain('+2 级');

    // 全 5 卷轴零英文枚举校验
    for (const pack of MANUAL_PACK_CATALOG) {
      for (const p of [frostPlayer, wicklessPlayer, allInInkPlayer]) {
        const res = previewManualPackShelfHover(makeManualSlot(7, pack.id), p, WICKS_BY_ID);
        expect(res).not.toBeNull();
        expect(res!.bannerText).not.toMatch(forbiddenAsciiRe);
        expect(res!.tooltipText).not.toMatch(forbiddenAsciiRe);
      }
    }

    // 已售出与非 manual 槽返回 null
    expect(
      previewManualPackShelfHover(
        makeManualSlot(7, 'manual_high_hand', true),
        frostPlayer,
        WICKS_BY_ID,
      ),
    ).toBeNull();
    const baseShopN10 = openNightShop(10, frostPlayer, [], new SeededRng('manual-hover-n10'));
    for (const nonManual of baseShopN10.slots.filter((s) => s.category !== 'manual')) {
      expect(previewManualPackShelfHover(nonManual, frostPlayer, WICKS_BY_ID)).toBeNull();
    }

    // 2. 真实 ShopUI DOM 闭环测试
    type Listener = (e?: unknown) => void;
    class ManualDomEl {
      tagName: string;
      ownerDocument: ManualDomDoc;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string) {
            this[k] = v;
          },
        },
      );
      children: ManualDomEl[] = [];
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cls: string[]) => cls.forEach((c) => c && this.classes.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => c && this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: ManualDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: ManualDomEl): ManualDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: ManualDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: ManualDomEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      contains(node: unknown): boolean {
        if (node === this) return true;
        for (const c of this.children) {
          if (c.contains(node)) return true;
        }
        return false;
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string, extra: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: this,
            stopPropagation: () => {},
            preventDefault: () => {},
            dataTransfer: { setData: () => {}, effectAllowed: '' },
            ...extra,
          });
        }
      }
      findAll(pred: (el: ManualDomEl) => boolean): ManualDomEl[] {
        const out: ManualDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class ManualDomDoc {
      activeElement: ManualDomEl | null = null;
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      };
      head: ManualDomEl;
      private byId = new Map<string, ManualDomEl>();
      constructor() {
        this.head = new ManualDomEl(this, 'head');
      }
      getElementById(id: string): ManualDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): ManualDomEl {
        const el = new ManualDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const customShop: ShopState = {
      ...baseShopN10,
      slots: [
        ...baseShopN10.slots.slice(0, 7),
        makeManualSlot(7, 'manual_high_hand'),
      ],
    };

    const boughtSlots: number[] = [];
    const lockedSlots: number[] = [];
    const doc = new ManualDomDoc();
    const root = new ManualDomEl(doc, 'div');
    const ui = new ShopUI({
      onBuySlot: (idx) => boughtSlots.push(idx),
      onToggleLock: (idx) => lockedSlots.push(idx),
    });
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(customShop, frostPlayer);

      const shelfCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      expect(shelfCards).toHaveLength(8);
      const otherCard = shelfCards[0]!;
      const manualCard = shelfCards[7]!;
      const manualBuyBtn = manualCard.findAll((e) => e.classList.contains('iw-shelf-buy-btn'))[0]!;
      const manualLockBtn = manualCard.findAll((e) => e.tagName === 'BUTTON' && e.textContent === '锁')[0]!;
      const bannerEl = root.findAll((e) => e.classList.contains('iw-manual-preview-banner'))[0]!;
      const manualCells = root.findAll((e) => e.classList.contains('iw-manual-cell'));
      expect(manualCells).toHaveLength(10);

      // 静默态：banner 默认 display: none（0px 静默占高）
      expect(bannerEl.style.display).toBe('none');
      expect(bannerEl.classList.contains('is-visible')).toBe(false);

      const cellByHand = new Map(manualCells.map((c) => [c.dataset.handType, c]));
      const lvOf = (ht: string) =>
        cellByHand.get(ht)!.findAll((e) => e.classList.contains('iw-manual-lv'))[0]!.textContent;

      // 悬停左栏大牌秘典（manual_high_hand）→ banner 显现 + 7 候选 Lv.1 +2 + 霜门双主力 priority + 3 小牌 excluded 保持 Lv.1
      manualCard.emit('mouseenter');
      expect(bannerEl.style.display).toBe('block');
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      expect(bannerEl.classList.contains('is-high-tier')).toBe(true);
      expect(bannerEl.textContent).toContain('大牌秘典');
      expect(bannerEl.textContent).toContain('3选1·+2级');
      expect(bannerEl.textContent).not.toMatch(forbiddenAsciiRe);

      const candidateCells = manualCells.filter((c) => c.classList.contains('is-manual-candidate'));
      const priorityCells = manualCells.filter((c) => c.classList.contains('is-manual-priority'));
      const excludedCells = manualCells.filter((c) => c.classList.contains('is-manual-excluded'));
      expect(candidateCells).toHaveLength(7);
      expect(priorityCells.map((c) => c.dataset.handType).sort()).toEqual([
        'flush',
        'straight_flush',
      ]);
      expect(excludedCells.map((c) => c.dataset.handType)).toEqual([
        'high_card',
        'pair',
        'two_pair',
      ]);
      for (const cell of candidateCells) {
        expect(lvOf(cell.dataset.handType!)).toBe('Lv.1 +2');
      }
      for (const cell of excludedCells) {
        expect(lvOf(cell.dataset.handType!)).toBe('Lv.1');
      }

      // 鼠标在卡内时子按钮 focusout(relatedTarget: lockBtn / null) 不撤预览
      manualCard.emit('focusout', { relatedTarget: manualLockBtn });
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      manualCard.emit('focusout', { relatedTarget: null });
      expect(bannerEl.classList.contains('is-visible')).toBe(true);

      // 移出后彻底还原
      manualCard.emit('mouseleave');
      expect(bannerEl.style.display).toBe('none');
      expect(bannerEl.classList.contains('is-visible')).toBe(false);
      expect(bannerEl.classList.contains('is-high-tier')).toBe(false);
      for (const cell of manualCells) {
        expect(cell.classList.contains('is-manual-candidate')).toBe(false);
        expect(cell.classList.contains('is-manual-priority')).toBe(false);
        expect(cell.classList.contains('is-manual-excluded')).toBe(false);
        expect(lvOf(cell.dataset.handType!)).toBe('Lv.1');
      }

      // 键盘焦点进入卡内 → 卡内 focusout(relatedTarget: lockBtn) 不撤预览 → 卡外 focusout(relatedTarget: otherCard) 彻底还原
      manualCard.emit('focusin');
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      manualCard.emit('focusout', { relatedTarget: manualLockBtn });
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      manualCard.emit('focusout', { relatedTarget: otherCard });
      expect(bannerEl.classList.contains('is-visible')).toBe(false);

      // 点锁与点买按钮均防御性清零预览
      manualCard.emit('focusin');
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      manualLockBtn.emit('click');
      expect(lockedSlots).toEqual([7]);
      expect(bannerEl.classList.contains('is-visible')).toBe(false);

      manualCard.emit('mouseenter');
      expect(bannerEl.classList.contains('is-visible')).toBe(true);
      manualBuyBtn.emit('click');
      expect(boughtSlots).toEqual([7]);
      expect(bannerEl.classList.contains('is-visible')).toBe(false);

      // 开包态（pendingManualPack）抑制秘籍卷轴悬停预览
      ui.update(
        {
          ...customShop,
          pendingManualPack: {
            slotIndex: 7,
            choices: ['flush', 'straight', 'full_house'],
            remainingPicks: 1,
            levelsPerPick: 2,
            packId: 'manual_high_hand',
            packName: '大牌秘典',
          },
        },
        frostPlayer,
      );
      const pendingManualCard = root.findAll((e) => e.classList.contains('iw-shelf-card'))[7]!;
      pendingManualCard.emit('mouseenter');
      const pendingBanner = root.findAll((e) => e.classList.contains('iw-manual-preview-banner'))[0]!;
      expect(pendingBanner.style.display).toBe('none');
      expect(pendingBanner.classList.contains('is-visible')).toBe(false);
      expect(
        root.findAll(
          (e) =>
            e.classList.contains('iw-manual-cell') &&
            (e.classList.contains('is-manual-candidate') ||
              e.classList.contains('is-manual-priority') ||
              e.classList.contains('is-manual-excluded')),
        ),
      ).toHaveLength(0);

      // 单源交叉护栏：全 5 种 MANUAL_PACK_CATALOG 实际调用 buyShelfItem 开包，抽出的 choices 必须是 previewManualPackShelfHover.eligibleHandTypes 的严格子集
      for (const pack of MANUAL_PACK_CATALOG) {
        const probeSlot = makeManualSlot(7, pack.id);
        const previewRes = previewManualPackShelfHover(probeSlot, frostPlayer, WICKS_BY_ID, 10)!;
        const eligibleSet = new Set(previewRes.eligibleHandTypes);
        const probeShop: ShopState = {
          ...baseShopN10,
          night: 10,
          slots: baseShopN10.slots.map((s) => (s.slotIndex === 7 ? probeSlot : s)),
        };
        const buyRes = buyShelfItem(
          probeShop,
          { ...frostPlayer, inkDrops: 999 },
          7,
          new SeededRng(`cross-manual-${pack.id}`),
        );
        expect(buyRes.ok).toBe(true);
        const choices = buyRes.state.pendingManualPack?.choices ?? [];
        expect(choices.length).toBe(pack.offerCount);
        for (const h of choices) {
          expect(eligibleSet.has(h)).toBe(true);
        }
      }

      // §7 CSS 正则校验全部新增类：零 vw/vh、零红橙，且 .iw-manual-preview-banner 零跳动悬浮定位
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      const manualBannerRule = cssText.match(/\.iw-manual-preview-banner\s*\{[^}]*\}/)?.[0] ?? '';
      expect(manualBannerRule).toContain('position: absolute');
      expect(manualBannerRule).toContain('pointer-events: none');
      for (const selRe of [
        /\.iw-manual-preview-banner\s*\{[^}]*\}/,
        /\.iw-manual-preview-banner\.is-visible\s*\{[^}]*\}/,
        /\.iw-manual-preview-banner\.is-high-tier\s*\{[^}]*\}/,
        /\.iw-manual-cell\.is-manual-candidate\s*\{[^}]*\}/,
        /\.iw-manual-cell\.is-manual-priority\s*\{[^}]*\}/,
        /\.iw-manual-cell\.is-manual-excluded\s*\{[^}]*\}/,
      ]) {
        const rule = cssText.match(selRe)?.[0] ?? '';
        expect(rule.length).toBeGreaterThan(0);
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|red|orange/i);
        expect(rule).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('右栏已装灯芯槽 ↔ 中栏牌库实时悬停联动聚光（纯函数全量校验 + ShopUI DOM 闭环含拖拽/卖出清理）', () => {
    const basePlayer = createInitialShopPlayer('frost_wanderer', 220);
    const noCinnabarDeck: Card[] = basePlayer.deck.map((c) => ({ ...c, seal: 'none' }));
    const equippedWicks: WickState[] = [
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    ];
    const player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: equippedWicks,
      deck: noCinnabarDeck,
    };

    // 1. 纯函数校验：已装霜门 / 已装影门点数 / 已装 0 朱砂 warn / 双色并蒂 / 杂家 null
    const iceSpot = computeEquippedWickDeckSpotlight(
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      player,
      WICKS_BY_ID,
    );
    expect(iceSpot).not.toBeNull();
    expect(iceSpot!.tone).toBe('synergy');
    expect(iceSpot!.matchedCount).toBe(10);
    expect(iceSpot!.statusText).toBe('已装·冰裂：10/40张霜牌');
    expect(iceSpot!.tooltipText.startsWith('已装「冰裂」')).toBe(true);

    const needleSpot = computeEquippedWickDeckSpotlight(
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      player,
      WICKS_BY_ID,
    );
    expect(needleSpot).not.toBeNull();
    expect(needleSpot!.tone).toBe('synergy');
    expect(needleSpot!.matchedCount).toBe(12);
    expect(needleSpot!.statusText).toBe('已装·暗针：12/40张1–3点');
    expect(needleSpot!.tooltipText.startsWith('已装「暗针」')).toBe(true);

    const scorchWarn = computeEquippedWickDeckSpotlight(
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
      player,
      WICKS_BY_ID,
    );
    expect(scorchWarn).not.toBeNull();
    expect(scorchWarn!.tone).toBe('warn');
    expect(scorchWarn!.matchedCount).toBe(0);
    expect(scorchWarn!.statusText).toBe('⚠ 已装·烙印：0/40张朱砂（需封蜡）');
    expect(scorchWarn!.tooltipText.startsWith('已装「烙印」')).toBe(true);
    expect(scorchWarn!.tooltipText).not.toContain('购入');

    const twinSpot = computeEquippedWickDeckSpotlight(
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      player,
      WICKS_BY_ID,
    );
    expect(twinSpot).not.toBeNull();
    expect(twinSpot!.matchedCount).toBe(20);
    expect(twinSpot!.statusText).toBe('已装·并蒂·冰火盏：烬/霜共20/40张');
    expect(twinSpot!.tooltipText.startsWith('已装「并蒂·冰火盏」')).toBe(true);

    expect(
      computeEquippedWickDeckSpotlight(
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        player,
        WICKS_BY_ID,
      ),
    ).toBeNull();

    // 全量 43 灯芯校验：零英文枚举 + 紧凑长度 ≤ 22 字符 + 已装前缀
    const forbiddenAsciiRe =
      /\b(ember|frost|thunder|shadow|misc|cinnabar|glaze|ink_seal|gold_wax|wick|synergy|warn)\b/i;
    for (const def of WICKS) {
      const spot = computeEquippedWickDeckSpotlight(
        {
          id: def.id,
          sect: def.sect,
          ...(def.secondarySect !== undefined ? { secondarySect: def.secondarySect } : {}),
          stacks: 0,
        },
        player,
        WICKS_BY_ID,
      );
      if (!spot) continue;
      expect(spot.statusText).not.toMatch(forbiddenAsciiRe);
      expect(spot.tooltipText).not.toMatch(forbiddenAsciiRe);
      expect(spot.statusText.length).toBeLessThanOrEqual(22);
      expect(spot.statusText.startsWith('已装·') || spot.statusText.startsWith('⚠ 已装·')).toBe(true);
      expect(spot.tooltipText.startsWith('已装「')).toBe(true);
    }

    // 2. 真实 ShopUI DOM 闭环测试：先锁定中栏雷系筛选，悬停右栏已装灯芯槽 → 聚光 10 张霜牌 & 雷胶囊暂休 → dragstart / mouseleave / sellWick 无损还原
    type Listener = (e?: unknown) => void;
    class WickSpotEl {
      tagName: string;
      ownerDocument: WickSpotDoc;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string) {
            this[k] = v;
          },
        },
      );
      children: WickSpotEl[] = [];
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cls: string[]) => cls.forEach((c) => c && this.classes.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => c && this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: WickSpotDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: WickSpotEl): WickSpotEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: WickSpotEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: WickSpotEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      contains(node: unknown): boolean {
        if (node === this) return true;
        for (const c of this.children) {
          if (c.contains(node)) return true;
        }
        return false;
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string, extra: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: this,
            stopPropagation: () => {},
            preventDefault: () => {},
            dataTransfer: { setData: () => {}, effectAllowed: '' },
            ...extra,
          });
        }
      }
      findAll(pred: (el: WickSpotEl) => boolean): WickSpotEl[] {
        const out: WickSpotEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class WickSpotDoc {
      activeElement: WickSpotEl | null = null;
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
      };
      head: WickSpotEl;
      private byId = new Map<string, WickSpotEl>();
      constructor() {
        this.head = new WickSpotEl(this, 'head');
      }
      getElementById(id: string): WickSpotEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): WickSpotEl {
        const el = new WickSpotEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const soldWickIndices: number[] = [];
    const shopState = openNightShop(4, player, [], new SeededRng('equipped-wick-spotlight'));
    const doc = new WickSpotDoc();
    const root = new WickSpotEl(doc, 'div');
    const ui = new ShopUI({
      onSellWick: (idx) => soldWickIndices.push(idx),
    });
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(shopState, player);

      const deckCards = root.findAll((e) => e.classList.contains('iw-deck-card'));
      const statusEl = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      const thunderFilterPill = root.findAll((e) => e.dataset.filterElement === 'thunder')[0]!;
      const wickSlots = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      expect(wickSlots).toHaveLength(5);

      const frostSlot = wickSlots[0]!;
      const scorchSlot = wickSlots[1]!;

      // 先锁定中栏「雷系」筛选（10 张雷牌亮）
      thunderFilterPill.emit('click');
      const thunderMatched = deckCards.filter((c) => c.classList.contains('is-rank-match'));
      expect(thunderMatched).toHaveLength(10);
      expect(thunderMatched.every((c) => c.dataset.element === 'thunder')).toBe(true);
      expect(statusEl.textContent).toBe('已聚焦 雷系（10/40张）');

      // 悬停右栏已装霜门灯芯槽 → 中栏精准亮起 10 张霜牌、状态条显示「已装·冰裂：10/40张霜牌」、雷胶囊暂挂 .is-suspended
      frostSlot.emit('mouseenter');
      const frostMatched = deckCards.filter((c) => c.classList.contains('is-rank-match'));
      expect(frostMatched).toHaveLength(10);
      expect(frostMatched.every((c) => c.dataset.element === 'frost')).toBe(true);
      expect(deckCards.filter((c) => c.classList.contains('is-rank-dimmed'))).toHaveLength(30);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(statusEl.textContent).toBe('已装·冰裂：10/40张霜牌');
      expect(thunderFilterPill.classList.contains('is-pinned')).toBe(true);
      expect(thunderFilterPill.classList.contains('is-suspended')).toBe(true);
      expect(thunderFilterPill.classList.contains('is-active')).toBe(false);

      // 槽内 focusout(relatedTarget 在槽内) 不撤光
      const frostSlotChild = frostSlot.children[0]!;
      frostSlot.emit('focusout', { relatedTarget: frostSlotChild });
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);

      // dragstart 防御性清空聚光并无损还原雷系筛选
      frostSlot.emit('dragstart');
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(statusEl.textContent).toBe('已聚焦 雷系（10/40张）');
      expect(thunderFilterPill.classList.contains('is-suspended')).toBe(false);
      expect(thunderFilterPill.classList.contains('is-active')).toBe(true);
      expect(
        deckCards
          .filter((c) => c.classList.contains('is-rank-match'))
          .every((c) => c.dataset.element === 'thunder'),
      ).toBe(true);

      // 再次悬停后 mouseleave 无损还原雷系筛选
      frostSlot.emit('mouseenter');
      expect(statusEl.textContent).toBe('已装·冰裂：10/40张霜牌');
      frostSlot.emit('mouseleave');
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(statusEl.textContent).toBe('已聚焦 雷系（10/40张）');
      expect(thunderFilterPill.classList.contains('is-suspended')).toBe(false);
      expect(thunderFilterPill.classList.contains('is-active')).toBe(true);

      // 悬停右栏 0 朱砂烙印灯芯槽 → warn 态；点击卖出按钮同样防御性清空聚光并还原雷系筛选
      scorchSlot.emit('mouseenter');
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(true);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(true);
      expect(statusEl.textContent).toBe('⚠ 已装·烙印：0/40张朱砂（需封蜡）');
      expect(deckCards.filter((c) => c.classList.contains('is-rank-match'))).toHaveLength(0);

      const sellScorchBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.includes('#2 烙印'),
      )[0]!;
      sellScorchBtn.emit('click');
      expect(soldWickIndices).toEqual([1]);
      expect(statusEl.classList.contains('is-shelf-spotlight')).toBe(false);
      expect(statusEl.classList.contains('is-shelf-warn')).toBe(false);
      expect(statusEl.textContent).toBe('已聚焦 雷系（10/40张）');

      // 开包态抑制右栏灯芯槽悬停聚光
      ui.update(
        {
          ...shopState,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '夜市符牌包',
            remainingPicks: 1,
            choices: [noCinnabarDeck[0]!, noCinnabarDeck[1]!, noCinnabarDeck[2]!],
          },
        },
        player,
      );
      const pendingWickSlots = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      pendingWickSlots[0]!.emit('mouseenter');
      const pendingStatus = root.findAll((e) => e.classList.contains('iw-deck-rank-status'))[0]!;
      expect(pendingStatus.classList.contains('is-shelf-spotlight')).toBe(false);
    } finally {
      ui.destroy();
    }
  });

  it('红队严审回归 [#2 & #3]：互斥混阶灯芯帕累托防倒退、暗针非强前置余效仍发、连号/重影包 100% 单源对齐 shopEngine', () => {
    const basePlayer = createInitialShopPlayer('thunder_disciple', 200);
    const makeWickSlot = (slotIndex: number, wickId: string) => {
      const def = WICKS_BY_ID[wickId]!;
      return {
        slotIndex,
        category: 'wick' as const,
        id: `rt_${wickId}`,
        wickId: def.id,
        name: def.name,
        sect: def.sect,
        ...(def.secondarySect !== undefined ? { secondarySect: def.secondarySect } : {}),
        rarity: def.rarity,
        isTwin: def.secondarySect !== undefined,
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold: false,
        shortEffect: def.shortEffect,
      };
    };
    const makePackSlot = (slotIndex: number, packId: string) => {
      const def = CARD_PACK_CATALOG.find((p) => p.id === packId)!;
      return {
        slotIndex,
        category: 'card_pack' as const,
        id: `rt_${packId}`,
        packId: def.id,
        packKind: def.kind,
        name: def.name,
        rarity: def.rarity,
        offerCount: def.offerCount,
        pickCount: def.pickCount,
        guaranteedSeal: def.guaranteedSeal,
        synergyTag: def.synergyTag,
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold: false,
        shortEffect: def.shortEffect,
      };
    };

    // 1. Red-Team #2：雷影顺子满槽 [雷鸣, 惊蛰铃, 踏电, 并蒂·暗雷芯, 天鼓芯] 严禁推荐将天鼓芯换到暗雷芯左侧（会直接压低雷影顺子伤害）
    const thunderShadowStraightWicks: readonly WickState[] = [
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    expect(analyzeWickOrderOptimization(thunderShadowStraightWicks, WICKS_BY_ID)).toBeNull();
    expect(
      analyzeWickOrderOptimization(
        [
          { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
          { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
        ],
        WICKS_BY_ID,
      ),
    ).toBeNull();

    // 真实 scoreHand 验算：暗雷顺子下，强行把天鼓芯移到暗雷芯左侧会严格降分
    const darkThunderStraight: readonly Card[] = [
      { id: 'dts_3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'dts_4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 'dts_5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'dts_6', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'dts_7', element: 'shadow', rank: 7, seal: 'none' },
    ];
    const evalDts = evaluateHand(
      darkThunderStraight,
      collectHandEvalOptions(thunderShadowStraightWicks, WICKS_BY_ID),
    );
    const keepOrderScore = scoreHand(evalDts, {
      wicks: thunderShadowStraightWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('rt2-keep'),
    }).finalScore;
    const swappedWicks: readonly WickState[] = [
      thunderShadowStraightWicks[0]!,
      thunderShadowStraightWicks[1]!,
      thunderShadowStraightWicks[2]!,
      thunderShadowStraightWicks[4]!,
      thunderShadowStraightWicks[3]!,
    ];
    const swappedOrderScore = scoreHand(evalDts, {
      wicks: swappedWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('rt2-swap'),
    }).finalScore;
    expect(swappedOrderScore).toBeLessThan(keepOrderScore);

    // estimateWickOrderGain 诚实守卫：若传入负增益调序，before/after 数值保持诚实且绝不输出正徽标或夸赞文案
    const regressivePlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
      deck: basePlayer.deck.map((c) => ({ ...c, element: 'frost' as const, seal: 'none' as const })),
    };
    const regressiveShop = openNightShop(5, regressivePlayer, [], new SeededRng('rt2-est'));
    const regressiveEst = estimateWickOrderGain(
      regressiveShop,
      regressivePlayer,
      {
        phase: 'on_score',
        phaseLabel: '总分结算',
        leftSlotIndex: 0,
        leftWickName: '冰裂',
        rightSlotIndex: 1,
        rightWickName: '断桥雪',
        tipText: '逆向测试',
        moves: [{ fromIndex: 1, toIndex: 0 }],
      },
      WICKS_BY_ID,
    )!;
    expect(regressiveEst).not.toBeNull();
    expect(regressiveEst.afterAvgDamage).toBeLessThan(regressiveEst.beforeAvgDamage);
    expect(regressiveEst.damageDelta).toBe(0);
    expect(regressiveEst.gainPct).toBe(0);
    expect(regressiveEst.summaryBadge).toBeNull();
    expect(regressiveEst.toastSuffix).toBe('');
    expect(regressiveEst.tooltipText).not.toContain('+');

    // 2. Red-Team #3A：暗针（含独立三条系+35筹规则）在 0 张 1–3 点牌时保持 synergy 且绝不误报「暂时无法触发」，货架与已装双侧一致；逆纸（唯一正向奇数规则）在 0 张奇数牌时仍准确 warn
    const noLowRankPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: basePlayer.deck.filter((c) => c.rank > 3),
    };
    const needleShelf = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_ghost_needle'),
      noLowRankPlayer,
      WICKS_BY_ID,
    )!;
    expect(needleShelf).not.toBeNull();
    expect(needleShelf.tone).toBe('synergy');
    expect(needleShelf.matchedCount).toBe(0);
    expect(needleShelf.statusText).toBe(`货架·暗针：0/${noLowRankPlayer.deck.length}张1–3点(余效仍发)`);
    expect(needleShelf.statusText.length).toBeLessThanOrEqual(21);
    expect(needleShelf.tooltipText).not.toContain('暂时无法触发');
    expect(needleShelf.tooltipText).toContain('其余条件');

    const needleEquipped = computeEquippedWickDeckSpotlight(
      { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
      noLowRankPlayer,
      WICKS_BY_ID,
    )!;
    expect(needleEquipped).not.toBeNull();
    expect(needleEquipped.tone).toBe('synergy');
    expect(needleEquipped.statusText).toBe(`已装·暗针：0/${noLowRankPlayer.deck.length}张1–3点(余效仍发)`);
    expect(needleEquipped.statusText.length).toBeLessThanOrEqual(22);
    expect(needleEquipped.tooltipText.startsWith('已装「暗针」')).toBe(true);
    expect(needleEquipped.tooltipText).not.toContain('购入');
    expect(needleEquipped.tooltipText).not.toContain('暂时无法触发');

    const evenOnlyPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: basePlayer.deck.filter((c) => c.rank % 2 === 0),
    };
    const reverseShelfWarn = computeShopShelfDeckSpotlight(
      makeWickSlot(2, 'wick_reverse_paper'),
      evenOnlyPlayer,
      WICKS_BY_ID,
    )!;
    expect(reverseShelfWarn).not.toBeNull();
    expect(reverseShelfWarn.tone).toBe('warn');
    expect(reverseShelfWarn.matchedCount).toBe(0);
    expect(reverseShelfWarn.statusText).toBe(`⚠ 逆纸：0/${evenOnlyPlayer.deck.length}张奇数牌`);

    const reverseEquippedWarn = computeEquippedWickDeckSpotlight(
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      evenOnlyPlayer,
      WICKS_BY_ID,
    )!;
    expect(reverseEquippedWarn).not.toBeNull();
    expect(reverseEquippedWarn.tone).toBe('warn');
    expect(reverseEquippedWarn.tooltipText).not.toContain('购入');

    // 3. Red-Team #3B (heavy_rank)：均衡 40 张牌库返回 null；9 点有 2 元素满 6 份封顶（uncappedElCount=2<3）而 7 点分散 6 张（uncappedElCount=4>=3）时，跳过封顶 9 点、精准聚光 7 点
    expect(analyzeHeavyRankCandidates(basePlayer.deck, 3).isUniform).toBe(true);
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_heavy_rank'), basePlayer, WICKS_BY_ID),
    ).toBeNull();

    const cappedRank9Deck: Card[] = [
      ...basePlayer.deck.filter((c) => c.rank !== 9 && c.rank !== 7),
      // 9 点：烬 6 张 + 霜 6 张（均已满 6 份上限）+ 雷 1 张 + 影 1 张 => 共 14 张但仅 2 元素未封顶 (< 3)
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `cap9_e_${i}`,
        element: 'ember' as const,
        rank: 9,
        seal: 'none' as const,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `cap9_f_${i}`,
        element: 'frost' as const,
        rank: 9,
        seal: 'none' as const,
      })),
      { id: 'cap9_t_0', element: 'thunder', rank: 9, seal: 'none' },
      { id: 'cap9_s_0', element: 'shadow', rank: 9, seal: 'none' },
      // 7 点：烬 2 + 霜 2 + 雷 1 + 影 1 => 共 6 张且 4 元素均未封顶 (>= 3)
      { id: 'sp7_e_0', element: 'ember', rank: 7, seal: 'none' },
      { id: 'sp7_e_1', element: 'ember', rank: 7, seal: 'none' },
      { id: 'sp7_f_0', element: 'frost', rank: 7, seal: 'none' },
      { id: 'sp7_f_1', element: 'frost', rank: 7, seal: 'none' },
      { id: 'sp7_t_0', element: 'thunder', rank: 7, seal: 'none' },
      { id: 'sp7_s_0', element: 'shadow', rank: 7, seal: 'none' },
    ];
    const heavyAnalysis = analyzeHeavyRankCandidates(cappedRank9Deck, 3);
    expect(heavyAnalysis.isUniform).toBe(false);
    expect(heavyAnalysis.candidateRanks).toEqual([7]);
    const heavyCappedSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_heavy_rank'),
      { ...basePlayer, deck: cappedRank9Deck },
      WICKS_BY_ID,
    )!;
    expect(heavyCappedSpot).not.toBeNull();
    expect(heavyCappedSpot.matchedCount).toBe(6);
    expect(heavyCappedSpot.matchedCardIds.every((id) => id.startsWith('sp7_'))).toBe(true);
    expect(heavyCappedSpot.statusText).toBe(`货架·重影叠点包：主点7共6/${cappedRank9Deck.length}张`);
    expect(heavyCappedSpot.tooltipText).toContain('已自动排除满6份封顶点数');

    // 4. Red-Team #3B (straight_scroll)：均衡 40 张牌库返回 null；1–8 短卷（缺 9/10 点）精准聚光 shopEngine 最高权重 8–10 点连段
    expect(analyzeStraightScrollWindows(basePlayer.deck, 3).isUniform).toBe(true);
    expect(
      computeShopShelfDeckSpotlight(makePackSlot(6, 'pack_straight_scroll'), basePlayer, WICKS_BY_ID),
    ).toBeNull();

    const short1To8Deck: Card[] = basePlayer.deck.filter((c) => c.rank <= 8);
    const straightAnalysis = analyzeStraightScrollWindows(short1To8Deck, 3);
    expect(straightAnalysis.isUniform).toBe(false);
    expect(straightAnalysis.topWindows).toHaveLength(1);
    expect(straightAnalysis.topWindows[0]!.start).toBe(8);
    expect(straightAnalysis.topWindows[0]!.missingCount).toBe(2);

    const shortStraightSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_straight_scroll'),
      { ...basePlayer, deck: short1To8Deck },
      WICKS_BY_ID,
    )!;
    expect(shortStraightSpot).not.toBeNull();
    expect(shortStraightSpot.matchedCount).toBe(4);
    expect(shortStraightSpot.statusText).toBe('货架·连号行云包：高权8–10点(4张)');
    expect(shortStraightSpot.statusText.length).toBeLessThanOrEqual(21);
    expect(shortStraightSpot.tooltipText).toContain('8–10点');
    const shortDeckById = new Map(short1To8Deck.map((c) => [c.id, c]));
    expect(shortStraightSpot.matchedCardIds.every((id) => shortDeckById.get(id)?.rank === 8)).toBe(true);

    // 1–7 牌库（8/9/10 点全缺，matchedCount === 0）同样准确提示最高权缺口 8–10 点且长度 <= 21
    const short1To7Deck: Card[] = basePlayer.deck.filter((c) => c.rank <= 7);
    const gapStraightSpot = computeShopShelfDeckSpotlight(
      makePackSlot(6, 'pack_straight_scroll'),
      { ...basePlayer, deck: short1To7Deck },
      WICKS_BY_ID,
    )!;
    expect(gapStraightSpot).not.toBeNull();
    expect(gapStraightSpot.matchedCount).toBe(0);
    expect(gapStraightSpot.statusText.length).toBeLessThanOrEqual(21);
    expect(gapStraightSpot.tooltipText).toContain('8–10点');
    expect(gapStraightSpot.tooltipText).toContain('优先补齐该缺口');
  });

  it('Round 2 Red-Team [P2-2]：ShopUI 响应 Escape 键（优先退改牌态 → 避让开包与上层浮窗 → 打开设置，并在 destroy 时卸载监听）', () => {
    type Listener = (e?: unknown) => void;
    const matchesCompound = (el: EscDomEl, compound: string): boolean => {
      const classes = compound
        .split('.')
        .map((s) => s.trim())
        .filter(Boolean);
      return classes.length > 0 && classes.every((c) => el.classList.contains(c));
    };
    const matchesBranch = (el: EscDomEl, branch: string): boolean => {
      const parts = branch.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return false;
      if (!matchesCompound(el, parts[parts.length - 1]!)) return false;
      let cursor = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (cursor && !matchesCompound(cursor, parts[i]!)) {
          cursor = cursor.parentElement;
        }
        if (!cursor) return false;
        cursor = cursor.parentElement;
      }
      return true;
    };

    class EscDomEl {
      tagName: string;
      ownerDocument: EscDomDoc;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      attrs = new Map<string, string>();
      style: Record<string, string> & { setProperty(k: string, v: string): void } = Object.assign(
        {} as Record<string, string>,
        {
          setProperty(this: Record<string, string>, k: string, v: string) {
            this[k] = v;
          },
        },
      );
      children: EscDomEl[] = [];
      parentElement: EscDomEl | null = null;
      private classes = new Set<string>();
      private listeners = new Map<string, Listener[]>();
      classList = {
        add: (...cls: string[]) => cls.forEach((c) => c && this.classes.add(c)),
        remove: (...cls: string[]) => cls.forEach((c) => c && this.classes.delete(c)),
        contains: (c: string) => this.classes.has(c),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: EscDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: EscDomEl): EscDomEl {
        child.parentElement = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: EscDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: EscDomEl[]): void {
        for (const c of this.children) c.parentElement = null;
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {
        if (!this.parentElement) return;
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
      closest(selector: string): EscDomEl | null {
        const branches = selector.split(',');
        let cursor: EscDomEl | null = this;
        while (cursor) {
          if (branches.some((b) => matchesBranch(cursor!, b))) return cursor;
          cursor = cursor.parentElement;
        }
        return null;
      }
      contains(node: unknown): boolean {
        if (node === this) return true;
        for (const c of this.children) {
          if (c.contains(node)) return true;
        }
        return false;
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      emit(type: string, extra: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
          fn({
            target: this,
            stopPropagation: () => {},
            preventDefault: () => {},
            ...extra,
          });
        }
      }
      findAll(pred: (el: EscDomEl) => boolean): EscDomEl[] {
        const out: EscDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }

    class EscDomDoc {
      head: EscDomEl;
      body: EscDomEl;
      private byId = new Map<string, EscDomEl>();
      private winListeners = new Map<string, Listener[]>();
      defaultView: {
        localStorage: { getItem: () => null; setItem: () => void };
        addEventListener: ReturnType<typeof vi.fn>;
        removeEventListener: ReturnType<typeof vi.fn>;
        dispatchKeydown: (event: {
          key: string;
          preventDefault: ReturnType<typeof vi.fn>;
          stopImmediatePropagation?: ReturnType<typeof vi.fn>;
          defaultPrevented?: boolean;
        }) => void;
      };

      constructor() {
        this.head = new EscDomEl(this, 'head');
        this.body = new EscDomEl(this, 'body');
        this.defaultView = {
          localStorage: {
            getItem: () => null,
            setItem: () => {},
          },
          addEventListener: vi.fn((type: string, fn: Listener) => {
            const list = this.winListeners.get(type) ?? [];
            list.push(fn);
            this.winListeners.set(type, list);
          }),
          removeEventListener: vi.fn((type: string, fn: Listener) => {
            const list = this.winListeners.get(type) ?? [];
            this.winListeners.set(
              type,
              list.filter((l) => l !== fn),
            );
          }),
          dispatchKeydown: (event) => {
            const list = [...(this.winListeners.get('keydown') ?? [])];
            let stopped = false;
            const origStop = event.stopImmediatePropagation;
            const wrappedEvent = {
              ...event,
              stopImmediatePropagation: () => {
                stopped = true;
                origStop?.();
              },
            };
            for (const fn of list) {
              if (stopped) break;
              fn(wrappedEvent);
            }
          },
        };
      }

      getElementById(id: string): EscDomEl | null {
        return this.byId.get(id) ?? null;
      }

      querySelector(selector: string): EscDomEl | null {
        const branches = selector.split(',');
        return this.body.findAll((el) => branches.some((b) => matchesBranch(el, b)))[0] ?? null;
      }

      createElement(tag: string): EscDomEl {
        const el = new EscDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new EscDomDoc();
    const root = doc.createElement('div');
    doc.body.appendChild(root);

    const onOpenSettings = vi.fn();
    const player = createInitialShopPlayer('lantern_bearer', 120);
    const state = openNightShop(2, player, [], new SeededRng('shop-esc-p2-2'));

    const ui = new ShopUI({ onOpenSettings });
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(state, player, { showFirstShopGuide: false });

      // 1. 挂载时已绑定 window keydown，且普通状态按非 Escape 键不触发设置
      expect(doc.defaultView.addEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));
      const enterPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Enter', preventDefault: enterPrevent });
      expect(onOpenSettings).not.toHaveBeenCalled();
      expect(enterPrevent).not.toHaveBeenCalled();

      // 2. 正常夜市态按 Escape → 调用 onOpenSettings 一次并 preventDefault
      const escNormalPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escNormalPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
      expect(escNormalPrevent).toHaveBeenCalledTimes(1);

      // 3. 进入牌组改牌子模式（焚化）后按 Escape → 仅优雅退出改牌态回 browse，绝不触发 onOpenSettings
      const incBtnBefore = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '),
      )[0]!;
      expect(incBtnBefore.disabled).toBe(false);
      incBtnBefore.emit('click');

      const bannersInIncinerate = root.findAll((el) => el.classList.contains('iw-deck-mode-banner'));
      expect(bannersInIncinerate).toHaveLength(1);
      expect(
        root
          .findAll((el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '))[0]!
          .classList.contains('is-active'),
      ).toBe(true);

      const escExitModePrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escExitModePrevent });
      expect(escExitModePrevent).toHaveBeenCalledTimes(1);
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
      expect(root.findAll((el) => el.classList.contains('iw-deck-mode-banner'))).toHaveLength(0);
      expect(
        root
          .findAll((el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '))[0]!
          .classList.contains('is-active'),
      ).toBe(false);

      // 退出改牌态后再次按 Escape → 可正常打开设置
      const escAfterExitPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escAfterExitPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(2);
      expect(escAfterExitPrevent).toHaveBeenCalledTimes(1);

      // 4. 符牌包或秘籍卷轴开包弹窗打开期间按 Escape → 不打开设置（防弹窗叠层）
      ui.update(
        {
          ...state,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '夜市符牌包',
            remainingPicks: 1,
            choices: [player.deck[0]!, player.deck[1]!, player.deck[2]!],
          },
        },
        player,
        { showFirstShopGuide: false },
      );
      const escCardPackPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escCardPackPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(2);
      expect(escCardPackPrevent).not.toHaveBeenCalled();

      ui.update(
        {
          ...state,
          pendingCardPack: null,
          pendingManualPack: {
            slotIndex: 7,
            choices: ['pair', 'two_pair', 'flush'],
          },
        },
        player,
        { showFirstShopGuide: false },
      );
      const escManualPackPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escManualPackPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(2);
      expect(escManualPackPrevent).not.toHaveBeenCalled();

      // 恢复无开包正常态
      ui.update(state, player, { showFirstShopGuide: false });

      // 5. 上层浮窗（图鉴 / 设置 / 演算沙盒）已打开时按 Escape → 避让不触发 onOpenSettings
      for (const modalClass of [
        'iw-codex-backdrop is-open',
        'iw-settings-backdrop is-open',
        'iw-sandbox-backdrop is-open',
      ]) {
        const modalEl = doc.createElement('div');
        modalEl.className = modalClass;
        doc.body.appendChild(modalEl);
        const escModalPrevent = vi.fn();
        doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escModalPrevent });
        expect(onOpenSettings).toHaveBeenCalledTimes(2);
        expect(escModalPrevent).not.toHaveBeenCalled();
        modalEl.remove();
      }

      // 真实 SettingsModalUI DOM 形态（.iw-meta-backdrop 内含 .iw-settings-shell，flex=开 / none=关）同样精确避让
      const realSettingsBackdrop = doc.createElement('div');
      realSettingsBackdrop.className = 'iw-meta-backdrop';
      realSettingsBackdrop.style.display = 'flex';
      const realSettingsShell = doc.createElement('div');
      realSettingsShell.className = 'iw-panel iw-settings-shell';
      realSettingsBackdrop.appendChild(realSettingsShell);
      doc.body.appendChild(realSettingsBackdrop);

      const escRealSettingsOpenPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escRealSettingsOpenPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(2);
      expect(escRealSettingsOpenPrevent).not.toHaveBeenCalled();

      // SettingsModalUI 关闭后（display: none），Escape 可重新打开设置
      realSettingsBackdrop.style.display = 'none';
      const escRealSettingsClosedPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escRealSettingsClosedPrevent });
      expect(onOpenSettings).toHaveBeenCalledTimes(3);
      expect(escRealSettingsClosedPrevent).toHaveBeenCalledTimes(1);
      realSettingsBackdrop.remove();

      // 若前置 window 监听已处理该次 Escape（defaultPrevented = true），ShopUI 不重复触发
      const escHandledPrevent = vi.fn();
      doc.defaultView.dispatchKeydown({
        key: 'Escape',
        defaultPrevented: true,
        preventDefault: escHandledPrevent,
      });
      expect(onOpenSettings).toHaveBeenCalledTimes(3);
      expect(escHandledPrevent).not.toHaveBeenCalled();
    } finally {
      // 6. destroy() 干净解绑 keydown 监听，后续 Escape 不再触发
      ui.destroy();
    }

    expect(doc.defaultView.removeEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));
    const escAfterDestroyPrevent = vi.fn();
    doc.defaultView.dispatchKeydown({ key: 'Escape', preventDefault: escAfterDestroyPrevent });
    expect(onOpenSettings).toHaveBeenCalledTimes(3);
    expect(escAfterDestroyPrevent).not.toHaveBeenCalled();
  });

  it('[RT4-P1-1] 多规则灯芯槽内复合仿射判序：[百家灯, 燃灰窑] 真实升分 3686→4611 且检出逆序并将燃灰窑移至左侧，同时 7 套 SANDBOX_PRESETS 全零误报', () => {
    const wicks: readonly WickState[] = [
      { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
      { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
    ];
    const hand: readonly Card[] = [
      { id: 'rt4_e9', element: 'ember', rank: 9, seal: 'none' },
      { id: 'rt4_f4', element: 'frost', rank: 4, seal: 'none' },
      { id: 'rt4_t2', element: 'thunder', rank: 2, seal: 'none' },
    ];
    const evalRes = evaluateHand(hand, collectHandEvalOptions(wicks, WICKS_BY_ID));
    expect(evalRes.handType).toBe('high_card');
    expect(evalRes.nonScoringCards).toHaveLength(2);

    const scoreBefore = scoreHand(evalRes, {
      handStatsTable: HAND_BASE_STATS,
      wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      maxWickSlots: 5,
      rng: new SeededRng('rt4-p1-1-before'),
    }).finalScore;

    const swapped: readonly WickState[] = [wicks[1]!, wicks[0]!];
    const scoreAfter = scoreHand(evalRes, {
      handStatsTable: HAND_BASE_STATS,
      wicks: swapped,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      maxWickSlots: 5,
      rng: new SeededRng('rt4-p1-1-after'),
    }).finalScore;

    expect(scoreBefore).toBe(3686);
    expect(scoreAfter).toBe(4611);
    expect(scoreAfter).toBeGreaterThan(scoreBefore);

    // 关键断言：多规则灯芯槽内复合仿射下，[百家灯, 燃灰窑] 严格帕累托占优，必须检出逆序并将燃灰窑移至百家灯左侧
    const opt = analyzeWickOrderOptimization(wicks, WICKS_BY_ID, 5);
    expect(opt).not.toBeNull();
    expect(opt!.tipText).toContain('燃灰窑');
    expect(opt!.tipText).toContain('百家灯');
    const reordered = applyWickOrderMoves(wicks, opt!.moves);
    expect(reordered.map((w) => w.id)).toEqual(['wick_ash_kiln', 'wick_hundred_schools']);
    expect(analyzeWickOrderOptimization(reordered, WICKS_BY_ID, 5)).toBeNull();

    // 全门派数 d ∈ {3, 4, 5} 下 [百家灯, 燃灰窑, ...] 同样检出逆序且换序后归零
    const fiveSectWicks: readonly WickState[] = [
      { id: 'wick_hundred_schools', sect: 'misc', stacks: 0 },
      { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
    ];
    const opt5 = analyzeWickOrderOptimization(fiveSectWicks, WICKS_BY_ID, 5);
    expect(opt5).not.toBeNull();
    const reordered5 = applyWickOrderMoves(fiveSectWicks, opt5!.moves);
    expect(reordered5.findIndex((w) => w.id === 'wick_ash_kiln')).toBeLessThan(
      reordered5.findIndex((w) => w.id === 'wick_hundred_schools'),
    );
    expect(analyzeWickOrderOptimization(reordered5, WICKS_BY_ID, 5)).toBeNull();

    // 不回归守卫：全部 7 套内置 SANDBOX_PRESETS 均保持零误报
    expect(SANDBOX_PRESETS).toHaveLength(7);
    for (const preset of SANDBOX_PRESETS) {
      expect(analyzeWickOrderOptimization(preset.wicks, WICKS_BY_ID, 5)).toBeNull();
    }
  });

  it('[RT5-P2-4] computeFirstShopGuidance 利息文案 100% 动态派生自 SHOP_INTEREST_CONFIG 与 maxInterestOverride，杜绝与无息/降顶异象自相矛盾', () => {
    const basePlayer = createInitialShopPlayer('lantern_bearer', 55);
    const n1Player: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [],
      weapons: [{ id: 'brush_edge', tier: 1, cooldownRemaining: 0 }],
    };
    const rng = new SeededRng('rt5-p2-4-first-shop-interest');
    const baseN1Shop = openNightShop(1, n1Player, [], rng, { wickPoolMode: 'full' });

    // 1. 准备 2 个包含利息文案的分支快照：
    //    (a) 阶段 2/3（已买 1 枚灯芯且仍有可买货品）；
    //    (b) 阶段 ready（0 灯芯且余墨不足买不起任何货品）。
    const gInit = computeFirstShopGuidance(baseN1Shop, n1Player)!;
    expect(gInit.stage).toBe('buy_wick');
    const boughtWick = buyShelfItem(baseN1Shop, n1Player, gInit.recommendedSlotIndices[0]!, rng, {
      wickPoolMode: 'full',
    });
    expect(boughtWick.ok).toBe(true);
    if (!boughtWick.ok) throw new Error('buy first wick failed');
    const stage2State = boughtWick.state;
    const stage2Player = boughtWick.player;
    const brokeReadyPlayer: ShopPlayerSnapshot = { ...n1Player, inkDrops: 0 };

    // 2. maxInterestOverride: 0（本局无利息）→ 全部 hintText 不得出现「25 墨 / 吃息 / 吃战后利息」，与 mechanicTips[0] 严格一致
    const noIntStage2 = computeFirstShopGuidance(
      { ...stage2State, maxInterestOverride: 0 },
      stage2Player,
    )!;
    const noIntReady = computeFirstShopGuidance(
      { ...baseN1Shop, maxInterestOverride: 0 },
      brokeReadyPlayer,
    )!;
    expect(noIntStage2.stage).toBe('buy_power');
    expect(noIntReady.stage).toBe('ready');
    for (const g of [noIntStage2, noIntReady]) {
      expect(g.mechanicTips[0]!.summary).toContain('本局无利息');
      expect(g.hintText).toContain('无利息');
      expect(g.hintText).not.toContain('25 墨');
      expect(g.hintText).not.toContain('吃息');
      expect(g.hintText).not.toContain('吃战后利息');
    }

    // 3. maxInterestOverride: 2（每日异象「惜墨守财」：每 25 墨 +1 息，封顶 +2 / 50 墨满）→ hintText 动态明示封顶 +2 与 50 墨满，与 mechanicTips[0] 严格同源
    const cap2Stage2 = computeFirstShopGuidance(
      { ...stage2State, maxInterestOverride: 2 },
      stage2Player,
    )!;
    const cap2Ready = computeFirstShopGuidance(
      { ...baseN1Shop, maxInterestOverride: 2 },
      brokeReadyPlayer,
    )!;
    for (const g of [cap2Stage2, cap2Ready]) {
      expect(g.mechanicTips[0]!.summary).toContain('封顶 +2，50 墨满');
      expect(g.hintText).toContain('25 墨');
      expect(g.hintText).toContain('封顶 +2');
      expect(g.hintText).toContain('50 墨满');
    }

    // 4. 默认标准局（maxInterestOverride: undefined，封顶 +5）→ 保持「25 墨」吃息指引零回归
    const stdStage2 = computeFirstShopGuidance(stage2State, stage2Player)!;
    const stdReady = computeFirstShopGuidance(baseN1Shop, brokeReadyPlayer)!;
    expect(stdStage2.hintText).toContain('25 墨');
    expect(stdReady.hintText).toContain('25 墨');
    expect(stdReady.hintText).toContain('吃战后利息');
  });

  it('[RT6-P1-1] computeShopDeckBuildHealth 严格复用 deriveBuildTargetDetails 校验 boundElement / fusionTypes / 伴弃元素绑定', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });

    // 1. 3 霜 [寒砚, 藏霜袖, 玄冰魄] + 24 张纯烬牌库（0 霜）→ 纯烬同素不得算霜门同素命中
    const pureEmber24: Card[] = Array.from({ length: 24 }, (_, i) =>
      mk(`rt6_e_${i}`, 'ember', ((i % 10) + 1) as Card['rank']),
    );
    const frost3OnEmber = computeShopDeckBuildHealth(
      { night: 5 },
      {
        ...base,
        deck: pureEmber24,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
          { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        ],
      },
      WICKS_BY_ID,
    )!;
    expect(frost3OnEmber).not.toBeNull();
    expect(frost3OnEmber.targetHitRatePct).toBe(0);
    expect(frost3OnEmber.healthTier).toBe('scattered');

    // 2. 并蒂·冰火盏（绑定 ember_frost 蒸汽爆）+ 12 雷 + 12 影牌库（0 烬 0 霜）→ 暗雷融合不得算蒸汽爆命中
    const thunderShadow24: Card[] = [];
    for (const r of [5, 7, 9, 10] as const) {
      for (let c = 0; c < 3; c++) {
        thunderShadow24.push(mk(`rt6_t_${r}_${c}`, 'thunder', r));
        thunderShadow24.push(mk(`rt6_s_${r}_${c}`, 'shadow', r));
      }
    }
    const steamOnDarkThunder = computeShopDeckBuildHealth(
      { night: 5 },
      {
        ...base,
        deck: thunderShadow24,
        wicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
      },
      WICKS_BY_ID,
    )!;
    expect(steamOnDarkThunder).not.toBeNull();
    expect(steamOnDarkThunder.targetHitRatePct).toBe(0);
    expect(steamOnDarkThunder.healthTier).toBe('scattered');

    // 3. 2 烬 [余烬, 朱砂炉]（绑定 ember 祭牌/两对）+ 24 张纯霜牌库（0 烬）→ 3 张纯霜散牌与纯霜两对均不得算烬门命中
    const pureFrost24: Card[] = Array.from({ length: 24 }, (_, i) =>
      mk(`rt6_f_${i}`, 'frost', ((i % 10) + 1) as Card['rank']),
    );
    const ember2OnFrost = computeShopDeckBuildHealth(
      { night: 5 },
      {
        ...base,
        deck: pureFrost24,
        wicks: [
          { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
          { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        ],
      },
      WICKS_BY_ID,
    )!;
    expect(ember2OnFrost).not.toBeNull();
    expect(ember2OnFrost.targetHitRatePct).toBe(0);
    expect(ember2OnFrost.healthTier).toBe('scattered');
  });

  it('[RT6-P1-2] collectCandidateIndexSets 第 6 节构造 3–5 张异点散牌候选：纯烬 16 张牌库配燃灰窑/泼墨全收均 100% 命中高分大散牌', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const ranks: readonly Card['rank'][] = [10, 10, 9, 8, 6, 4, 2, 1];
    const ember16: Card[] = [];
    for (let rep = 0; rep < 2; rep++) {
      for (let i = 0; i < ranks.length; i++) {
        ember16.push({ id: `rt6_hc_${rep}_${i}`, element: 'ember', rank: ranks[i]!, seal: 'none' });
      }
    }

    const ashHealth = computeShopDeckBuildHealth(
      { night: 6 },
      {
        ...base,
        deck: ember16,
        wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
      },
      WICKS_BY_ID,
    )!;
    expect(ashHealth).not.toBeNull();
    expect(ashHealth.targetHitRatePct).toBe(100);
    expect(ashHealth.avgSmartScore).toBeGreaterThan(5000);

    const allInHealth = computeShopDeckBuildHealth(
      { night: 6 },
      {
        ...base,
        deck: ember16,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      },
      WICKS_BY_ID,
    )!;
    expect(allInHealth).not.toBeNull();
    expect(allInHealth.targetHitRatePct).toBeGreaterThanOrEqual(94);
    expect(allInHealth.avgSmartScore).toBeGreaterThan(1800);
  });

  it('[RT6-P1-3] previewShopDeckBuildHealthAction 过滤不改 handLimit 的器物（守财灯悬停端溪镇纸不误判 downgrade，广袖暗袋正常返回预览）', () => {
    const base = createInitialShopPlayer('lantern_bearer', 80);
    const miserPlayer: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 80,
      wicks: [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }],
    };
    const state = openNightShop(4, miserPlayer, [], new SeededRng('rt6-p1-3-item'));

    expect(
      previewShopDeckBuildHealthAction(
        state,
        miserPlayer,
        { kind: 'buy_item', itemId: 'heavy_inkstone', price: 22 },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      ),
    ).toBeNull();

    const sleevePreview = previewShopDeckBuildHealthAction(
      state,
      miserPlayer,
      { kind: 'buy_item', itemId: 'double_sleeve', price: 24 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(sleevePreview).not.toBeNull();
    expect(sleevePreview!.previewTag).toBe('器物预览');
  });

  it('[RT6-P1-5] canTwoRulesCoTrigger 与 doesRuleImplyCompanionRule 严格校验 fusionOrigin 与 minScoringCards，严守帕累托防倒退', () => {
    // 场景 A：allowPairFusion:true 且仅常规 >=4 张融合 ×1.68 + 双响（仅对子 +5倍）→ 对子只有 2 张成牌，无法共发，返回 null
    const onlyRegularFusionDef = {
      ...WICKS_BY_ID.wick_twin_channel!,
      id: 'wick_rt6_regular_fusion_only',
      name: '测试常规融合乘区',
      ruleModifiers: { allowPairFusion: true },
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: {
            requiresFusion: true,
            fusionOrigin: 'regular' as const,
            minScoringCards: 4,
          },
          mulMult: 1.68,
        },
      ],
    };
    const catalogA = {
      ...WICKS_BY_ID,
      [onlyRegularFusionDef.id]: onlyRegularFusionDef,
    };
    expect(
      analyzeWickOrderOptimization(
        [
          { id: onlyRegularFusionDef.id, sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
        ],
        catalogA,
        5,
      ),
    ).toBeNull();

    // 场景 B：[并蒂·暗雷芯, 混合双引(pair +10倍 / regular ×2.0)]：
    // 常规 2+2 暗雷两对 [T8, T8, S6, S6]（baseMult=3, handPowerMult=1.48）换位后终倍率由 24.864 跌至 18.648（-25%），严禁推荐换位
    const hybridTwinDef = {
      ...WICKS_BY_ID.wick_twin_channel!,
      id: 'wick_rt6_hybrid_twin',
      name: '测试混合双引',
      ruleModifiers: { allowPairFusion: true },
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: {
            requiresFusion: true,
            fusionOrigin: 'pair' as const,
          },
          addMult: 10,
        },
        {
          phase: 'on_score' as const,
          condition: {
            requiresFusion: true,
            fusionOrigin: 'regular' as const,
            minScoringCards: 4,
          },
          mulMult: 2.0,
        },
      ],
    };
    const catalogB = {
      ...WICKS_BY_ID,
      [hybridTwinDef.id]: hybridTwinDef,
    };
    const keepWicks: readonly WickState[] = [
      { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
      { id: hybridTwinDef.id, sect: 'misc', stacks: 0 },
    ];
    const swapWicks: readonly WickState[] = [keepWicks[1]!, keepWicks[0]!];
    const twoPairFusionCards: readonly Card[] = [
      { id: 'rt6_t8a', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'rt6_t8b', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'rt6_s6a', element: 'shadow', rank: 6, seal: 'none' },
      { id: 'rt6_s6b', element: 'shadow', rank: 6, seal: 'none' },
    ];
    const evalTwoPair = evaluateHand(
      twoPairFusionCards,
      collectHandEvalOptions(keepWicks, catalogB),
    );
    expect(evalTwoPair.fusionType).toBe('thunder_shadow');
    const multKeep = scoreHand(evalTwoPair, {
      wicks: keepWicks,
      wickCatalog: catalogB,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('rt6-b-keep'),
    }).finalMult;
    const multSwap = scoreHand(evalTwoPair, {
      wicks: swapWicks,
      wickCatalog: catalogB,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      heldCards: [],
      rng: new SeededRng('rt6-b-swap'),
    }).finalMult;
    expect(multKeep).toBeCloseTo(24.864, 3);
    expect(multSwap).toBeCloseTo(18.648, 3);
    expect(multSwap).toBeLessThan(multKeep);

    expect(analyzeWickOrderOptimization(keepWicks, catalogB, 5)).toBeNull();
  });

  it('N14 满 6 刃合成倾斜：第 1 武器格大幅抬升可合成命中率（20 轮 40 格 >= 35%），第 2 格保留换装空间且 100% 确定性', () => {
    const frostN14Player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('frost_wanderer', 500),
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 3, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
        { id: 'lantern_flame', tier: 4, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 4, cooldownRemaining: 0 },
      ],
    };

    const shadowN14Player: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('faceless_actor', 500),
      wicks: [
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      ],
      weapons: [
        { id: 'abacus_bead', tier: 3, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 3, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'incense_burner', tier: 2, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 4, cooldownRemaining: 0 },
        { id: 'bronze_bell', tier: 4, cooldownRemaining: 0 },
      ],
    };

    const measureMergeRate = (player: ShopPlayerSnapshot, seed: string) => {
      const rng = new SeededRng(seed);
      let totalWeaponSlots = 0;
      let mergeableSlots = 0;
      let slot0Mergeable = 0;
      let slot1NonMergeable = 0;
      for (let round = 0; round < 20; round++) {
        const shop = openNightShop(14, player, [], rng);
        for (const slot of shop.slots) {
          if (slot.category !== 'weapon') continue;
          totalWeaponSlots += 1;
          const res = tryAddOrMergeWeapon(
            player.weapons,
            { id: slot.weaponId, tier: slot.tier, cooldownRemaining: 0 },
            player.maxWeaponSlots,
          );
          if (res.ok && res.merged) {
            mergeableSlots += 1;
            if (slot.slotIndex === 0) slot0Mergeable += 1;
          } else if (slot.slotIndex === 1) {
            slot1NonMergeable += 1;
          }
        }
      }
      return {
        totalWeaponSlots,
        mergeableSlots,
        rate: mergeableSlots / Math.max(1, totalWeaponSlots),
        slot0Mergeable,
        slot1NonMergeable,
      };
    };

    const frostStats = measureMergeRate(frostN14Player, 'n14-full6-frost-merge');
    const shadowStats = measureMergeRate(shadowN14Player, 'n14-full6-shadow-merge');

    expect(frostStats.totalWeaponSlots).toBe(40);
    expect(shadowStats.totalWeaponSlots).toBe(40);
    expect(frostStats.rate).toBeGreaterThanOrEqual(0.35);
    expect(shadowStats.rate).toBeGreaterThanOrEqual(0.35);
    expect(frostStats.slot0Mergeable).toBeGreaterThanOrEqual(11);
    expect(shadowStats.slot0Mergeable).toBeGreaterThanOrEqual(11);
    // 第 2 武器格保持常规分布，保留换装空间
    expect(frostStats.slot1NonMergeable).toBeGreaterThanOrEqual(10);
    expect(shadowStats.slot1NonMergeable).toBeGreaterThanOrEqual(10);

    // 确定性验证：相同种子生成完全一致的货架
    const detA = openNightShop(14, frostN14Player, [], new SeededRng('n14-full6-det'));
    const detB = openNightShop(14, frostN14Player, [], new SeededRng('n14-full6-det'));
    expect(detA.slots).toEqual(detB.slots);

    // N10–N12 满 6 刃仍严格严禁刷出 T3
    const rngN11 = new SeededRng('n11-full6-no-t3');
    for (let i = 0; i < 30; i++) {
      const s = openNightShop(11, frostN14Player, [], rngN11);
      for (const slot of s.slots) {
        if (slot.category === 'weapon') {
          expect(slot.tier).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('真 Bug 1 回归：matchesBuildHealthTarget 严禁伴弃元素串门（2烬+2霜混搭下纯霜散牌伴弃不得借用霜规则误判命中 2烬伴弃）', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    // 4 张纯霜异点牌库（无同素 5 张、无顺子、无对子），只能打出纯霜 3–4 张高牌伴弃
    const pureFrostHighCardDeck: Card[] = [
      { id: 'bug1_f1', element: 'frost', rank: 1, seal: 'none' },
      { id: 'bug1_f3', element: 'frost', rank: 3, seal: 'none' },
      { id: 'bug1_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'bug1_f10', element: 'frost', rank: 10, seal: 'none' },
    ];
    // 2烬（余烬 + 朱砂炉，2烬伴弃绑定 ember）+ 2霜（寒墨 + 冰裂，2霜同素绑定 frost）
    const mixedEmberFrostWicks: readonly WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const healthPureFrost = computeShopDeckBuildHealth(
      { night: 5 },
      {
        ...base,
        deck: pureFrostHighCardDeck,
        wicks: mixedEmberFrostWicks,
      },
      WICKS_BY_ID,
    )!;
    expect(healthPureFrost).not.toBeNull();
    // 纯霜散牌伴弃既不是同元素也不是含烬伴弃，绝不能借用 2霜 的 boundElement='frost' 误判命中！
    expect(healthPureFrost.targetHitRatePct).toBe(0);
    expect(healthPureFrost.healthTier).toBe('scattered');

    // 对照：把其中 1 张换为烬牌后，含烬 3+ 张散牌伴弃真实命中 2烬伴弃（100%）
    const withEmberDeck: Card[] = [
      { id: 'bug1_e10', element: 'ember', rank: 10, seal: 'none' },
      ...pureFrostHighCardDeck.slice(0, 3),
    ];
    const healthWithEmber = computeShopDeckBuildHealth(
      { night: 5 },
      {
        ...base,
        deck: withEmberDeck,
        wicks: mixedEmberFrostWicks,
      },
      WICKS_BY_ID,
    )!;
    expect(healthWithEmber.targetHitRatePct).toBe(100);
  });

  it('真 Bug 2 回归：满 5 芯 previewWickPurchaseResonance 不虚算第 6 槽（5/5 纯霜悬停第 6 枚霜芯不得算出 afterCount=6；swap_wick 准确评估换后真实共鸣增减）', () => {
    const base = createInitialShopPlayer('frost_wanderer', 200);
    const fivePureFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      ],
    };

    // 1. 5/5 纯霜悬停第 6 枚单门霜芯「青瓷脆」：单槽替换后仍为 5 霜，绝不可虚算 afterCount=6
    const sixthFrost = previewWickPurchaseResonance(fivePureFrostPlayer, {
      wickId: 'wick_celadon_glaze',
      name: '青瓷脆',
      sect: 'frost',
      isTwin: false,
    });
    expect(sixthFrost.canEquip).toBe(false);
    expect(sixthFrost.sectDeltas).toHaveLength(1);
    expect(sixthFrost.sectDeltas[0]).toMatchObject({
      sect: 'frost',
      beforeCount: 5,
      afterCount: 5,
      unlockedTier: null,
    });
    expect(sixthFrost.unlockedTiers).toHaveLength(0);

    // 2. 5/5 纯霜悬停并蒂「并蒂·冰火盏」(ember + frost)：ember 可 0→1，frost 仍保持 5→5（绝不为 6）
    const twinOnFiveFrost = previewWickPurchaseResonance(fivePureFrostPlayer, {
      wickId: 'wick_dual_ember_frost',
      name: '并蒂·冰火盏',
      sect: 'ember',
      secondarySect: 'frost',
      isTwin: true,
    });
    const emberDelta = twinOnFiveFrost.sectDeltas.find((d) => d.sect === 'ember')!;
    const frostDelta = twinOnFiveFrost.sectDeltas.find((d) => d.sect === 'frost')!;
    expect(emberDelta).toMatchObject({ beforeCount: 0, afterCount: 1 });
    expect(frostDelta).toMatchObject({ beforeCount: 5, afterCount: 5 });

    // 3. 满 5 槽且已带 2 并蒂（均含 frost）悬停第 3 枚含 frost 并蒂：因只能替掉现有并蒂，frost 保持 2→2 不虚报激活 3霜
    const twoFrostTwinsFullPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      ],
    };
    const thirdFrostTwin = previewWickPurchaseResonance(twoFrostTwinsFullPlayer, {
      wickId: 'wick_dual_frost_shadow',
      name: '并蒂·玄霜印',
      sect: 'frost',
      secondarySect: 'shadow',
      isTwin: true,
    });
    expect(thirdFrostTwin.sectDeltas.find((d) => d.sect === 'frost')).toMatchObject({
      beforeCount: 2,
      afterCount: 2,
      unlockedTier: null,
    });
    expect(thirdFrostTwin.sectDeltas.find((d) => d.sect === 'shadow')).toMatchObject({
      beforeCount: 0,
      afterCount: 1,
    });

    // 4. 换芯对比（4 霜 + #5 夜市商灯 悬停第 5 霜「青瓷脆」）：基于真实替换 #5 后的 nextWicks 准确给出「满 5霜质变」共鸣注记
    const n14FrostDeck: Card[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `bug2_fg_${i}`,
        element: 'frost' as const,
        rank: (((i % 6) + 5) as Card['rank']),
        seal: 'glaze' as const,
      })),
      ...Array.from({ length: 18 }, (_, i) => ({
        id: `bug2_f_${i}`,
        element: 'frost' as const,
        rank: (((i % 10) + 1) as Card['rank']),
        seal: 'none' as const,
      })),
    ];
    const fourFrostPeddler: ShopPlayerSnapshot = {
      ...base,
      deck: n14FrostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
    };
    const celadonDef = WICKS_BY_ID.wick_celadon_glaze!;
    const swapDelta = previewShopDeckBuildHealthAction(
      { night: 14 },
      fourFrostPeddler,
      {
        kind: 'buy_wick',
        slot: {
          wickId: celadonDef.id,
          name: celadonDef.name,
          sect: celadonDef.sect,
          isTwin: false,
          price: celadonDef.price,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(swapDelta).not.toBeNull();
    expect(swapDelta!.swapTargetSlotIndex).toBe(4);
    expect(swapDelta!.swapResonanceNote).toContain('5霜');
  });

  it('[P1-2] previewWickPurchaseResonance 满槽或 4/5 双并蒂上限时严禁跨不同旧芯拼接双档激活', () => {
    const base = createInitialShopPlayer('frost_wanderer', 200);

    // ① 5/5 满槽：4 枚单门霜芯 + 1 枚单门烬芯 悬停「并蒂·冰火盏」(ember+frost)
    // 替烬芯得 5霜+1烬（解锁 5霜）；替霜芯得 4霜+2烬（解锁 2烬）→ 绝不得拼接同时解锁 2烬+5霜！
    const fourFrostOneEmber: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      ],
    };
    const p1 = previewWickPurchaseResonance(fourFrostOneEmber, {
      wickId: 'wick_dual_ember_frost',
      name: '并蒂·冰火盏',
      sect: 'ember',
      secondarySect: 'frost',
      isTwin: true,
    });
    expect(p1.unlockedTiers).toHaveLength(1);
    expect(p1.badgeLabel).not.toContain('2烬+5霜');
    expect(p1.badgeLabel).toBe('满 5霜质变！');
    expect(p1.sectDeltas.find((d) => d.sect === 'frost')).toMatchObject({
      beforeCount: 4,
      afterCount: 5,
      unlockedTier: expect.objectContaining({ requiredCount: 5 }),
    });
    expect(p1.sectDeltas.find((d) => d.sect === 'ember')).toMatchObject({
      beforeCount: 1,
      afterCount: 1,
      unlockedTier: null,
    });

    // ② 5/5 满槽且 2/2 并蒂：3 霜 + 并蒂(烬+霜) + 并蒂(霜+雷) 悬停「并蒂·雷火炉」(ember+thunder)
    // 仅能替掉 1 枚旧并蒂 → 绝不得同时解锁 2烬+2雷！
    const fiveSlotTwoTwin: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
      ],
    };
    const p2 = previewWickPurchaseResonance(fiveSlotTwoTwin, {
      wickId: 'wick_dual_ember_thunder',
      name: '并蒂·雷火炉',
      sect: 'ember',
      secondarySect: 'thunder',
      isTwin: true,
    });
    expect(p2.unlockedTiers).toHaveLength(1);
    expect(p2.badgeLabel).not.toContain('2烬+2雷');
    const p2Ember = p2.sectDeltas.find((d) => d.sect === 'ember')!;
    const p2Thunder = p2.sectDeltas.find((d) => d.sect === 'thunder')!;
    expect((p2Ember.afterCount - p2Ember.beforeCount) + (p2Thunder.afterCount - p2Thunder.beforeCount)).toBe(1);

    // ③ 4/5 槽但已装 2/2 并蒂（均含 frost）悬停第 3 枚含 frost 并蒂「并蒂·玄霜印」(frost+shadow)
    // 必须替掉一枚现有并蒂，frost 的 afterCount 保持 2→2 不得虚增 +1 变成 3！
    const fourOfFiveTwoTwin: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
    };
    expect(fourOfFiveTwoTwin.wicks).toHaveLength(4);
    expect(fourOfFiveTwoTwin.maxWickSlots).toBe(5);
    const p3 = previewWickPurchaseResonance(fourOfFiveTwoTwin, {
      wickId: 'wick_dual_frost_shadow',
      name: '并蒂·玄霜印',
      sect: 'frost',
      secondarySect: 'shadow',
      isTwin: true,
    });
    expect(p3.canEquip).toBe(false);
    expect(p3.sectDeltas.find((d) => d.sect === 'frost')).toMatchObject({
      beforeCount: 2,
      afterCount: 2,
      unlockedTier: null,
    });
    expect(p3.sectDeltas.find((d) => d.sect === 'shadow')).toMatchObject({
      beforeCount: 0,
      afterCount: 1,
    });
    expect(p3.unlockedTiers).toHaveLength(0);
  });

  it('[P2-4] N12 满 6 刃合成倾斜过滤不可刷出的 T3 武器：4 把不同 T3 + 1 把 T2 + 1 把 T4 刷新 40 轮显著倾向唯一可合成 T2', () => {
    const t3Ids = ['talisman_dart', 'ink_bolt', 'bronze_bell', 'brush_edge'] as const;
    const t2Id = 'incense_burner' as const;
    const playerN12: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('lantern_bearer', 500),
      wicks: [],
      weapons: [
        { id: t3Ids[0], tier: 3, cooldownRemaining: 0 },
        { id: t3Ids[1], tier: 3, cooldownRemaining: 0 },
        { id: t3Ids[2], tier: 3, cooldownRemaining: 0 },
        { id: t3Ids[3], tier: 3, cooldownRemaining: 0 },
        { id: t2Id, tier: 2, cooldownRemaining: 0 },
        { id: 'paper_umbrella', tier: 4, cooldownRemaining: 0 },
      ],
    };
    const rng = new SeededRng('n12-full6-filter-t3-tilt');
    let slot0T2IdHits = 0;
    let slot0T2Merged = 0;
    const slot0T3IdHits: Record<string, number> = Object.fromEntries(t3Ids.map((id) => [id, 0]));
    for (let round = 0; round < 40; round++) {
      const shop = openNightShop(12, playerN12, [], rng);
      for (const slot of shop.slots) {
        if (slot.category !== 'weapon') continue;
        expect(slot.tier).toBeLessThanOrEqual(2);
        if (slot.slotIndex === 0) {
          if (slot.weaponId === t2Id) {
            slot0T2IdHits += 1;
            const res = tryAddOrMergeWeapon(
              playerN12.weapons,
              { id: slot.weaponId, tier: slot.tier, cooldownRemaining: 0 },
              playerN12.maxWeaponSlots,
            );
            if (res.ok && res.merged) {
              slot0T2Merged += 1;
            }
          } else if (slot.weaponId in slot0T3IdHits) {
            slot0T3IdHits[slot.weaponId]! += 1;
          }
        }
      }
    }
    const maxSingleT3Hits = Math.max(...Object.values(slot0T3IdHits));
    const totalT3Hits = Object.values(slot0T3IdHits).reduce((sum, n) => sum + n, 0);
    const avgSingleT3Hits = totalT3Hits / t3Ids.length;
    // 唯一可合成 T2 武器独占 4.5× 倾斜，40 轮 slot 0 命中显著领先 T3 武器（修复前同 seed 仅 11/40）
    expect(slot0T2IdHits).toBeGreaterThanOrEqual(12);
    expect(slot0T2Merged).toBeGreaterThanOrEqual(8);
    expect(slot0T2IdHits).toBeGreaterThan(maxSingleT3Hits);
    expect(slot0T2IdHits).toBeGreaterThanOrEqual(avgSingleT3Hits * 2);

    // 跨 4 组独立 40 轮（共 160 轮）去方差校验：理论值 T2=43.1%（修复前仅 18.4%）、单把 T2/T3=4.5×（修复前 1.0×）
    let aggT2Hits = 0;
    let aggT2Merged = 0;
    let aggT3Total = 0;
    for (const seed of ['n12-full6-filter-t3-tilt', 'n12-full6-t2-a', 'n12-full6-t2-b', 'n12-full6-t2-c']) {
      const seedRng = new SeededRng(seed);
      for (let round = 0; round < 40; round++) {
        const shop = openNightShop(12, playerN12, [], seedRng);
        const slot0 = shop.slots[0]!;
        if (slot0.category !== 'weapon') continue;
        expect(slot0.tier).toBeLessThanOrEqual(2);
        if (slot0.weaponId === t2Id) {
          aggT2Hits += 1;
          const res = tryAddOrMergeWeapon(
            playerN12.weapons,
            { id: slot0.weaponId, tier: slot0.tier, cooldownRemaining: 0 },
            playerN12.maxWeaponSlots,
          );
          if (res.ok && res.merged) {
            aggT2Merged += 1;
          }
        } else if ((t3Ids as readonly string[]).includes(slot0.weaponId)) {
          aggT3Total += 1;
        }
      }
    }
    expect(aggT2Hits / 160).toBeGreaterThanOrEqual(0.35);
    expect(aggT2Merged / 160).toBeGreaterThanOrEqual(0.28);
    expect(aggT2Hits).toBeGreaterThanOrEqual((aggT3Total / t3Ids.length) * 3);
  });

  it('[BAL-CARDS-01] formatPlayerStatsView 对生命回复 >= 15 与护甲 >= 35 准确展示 (顶) 与 capped 态', () => {
    const base = createInitialShopPlayer('lantern_bearer', 0).stats;
    const entries = formatPlayerStatsView({ ...base, hpRegen: 22, armor: 48, dodge: 0.75 });
    const regen = entries.find((e) => e.key === 'hpRegen')!;
    const armor = entries.find((e) => e.key === 'armor')!;
    const dodge = entries.find((e) => e.key === 'dodge')!;
    expect(regen.tone).toBe('capped');
    expect(regen.valueText).toBe('+15/s (顶)');
    expect(armor.tone).toBe('capped');
    expect(armor.valueText).toBe('35 (减伤70%) (顶)');
    expect(dodge.tone).toBe('capped');
    expect(dodge.valueText).toBe('60% (顶)');
  });

  it('[BAL-CARDS-02] buildManualPackChoicesViewModel 与 ShopUI 十诀谱表同源继承同步（不虚报假跳幅、展示 (承) 与纯中文 tooltip）', () => {
    const englishEnumRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind)\b/i;

    // 1. 继承平台期：flush Lv.12 / straight_flush Lv.1 升 +1 级 -> 自身 Lv.1→Lv.2，实效 Lv.12→Lv.12（+0%，绝不虚报假跳幅）
    const sfChoices = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight_flush', 'flush'], levelsPerPick: 1 },
      { flush: 12, straight_flush: 1 },
      [],
      WICKS_BY_ID,
    );
    const sfChoice = sfChoices[0]!;
    const flushChoice = sfChoices[1]!;
    expect(sfChoice.currentLevel).toBe(1);
    expect(sfChoice.nextLevel).toBe(2);
    expect(sfChoice.effectiveCurrentLevel).toBe(12);
    expect(sfChoice.effectiveNextLevel).toBe(12);
    expect(sfChoice.inheritedFrom).toBe('flush');
    expect(sfChoice.currentChips).toBe(710);
    expect(sfChoice.currentMult).toBe(76);
    expect(sfChoice.nextChips).toBe(710);
    expect(sfChoice.nextMult).toBe(76);
    expect(sfChoice.currentBaseScore).toBe(107920);
    expect(sfChoice.nextBaseScore).toBe(107920);
    expect(sfChoice.baseScoreGainPct).toBe(0);
    expect(sfChoice.baseScoreJumpText).toContain('基础分 107920 → 107920（+0%');
    expect(sfChoice.growthText).toBe('已承「同元素」Lv.12（本卷暂不增实分）');
    expect(sfChoice.deckFitHint).toContain('已承「同元素」Lv.12（本卷暂不增实分）');
    expect(sfChoice.deckFitTone).toBe('caution');
    expect(sfChoice.deckFitHint).not.toMatch(englishEnumRe);
    expect(flushChoice.inheritedFrom).toBeNull();
    expect(flushChoice.baseScoreGainPct).toBeGreaterThan(0);

    // 2. 传入牌组时，平台期提示保留且位于适性评语前；传递继承 five_of_a_kind ← three_of_a_kind Lv.14 同样 +0%
    const basePlayer = createInitialShopPlayer('frost_wanderer', 100);
    const withDeckChoices = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight_flush', 'five_of_a_kind'], levelsPerPick: 1 },
      { flush: 12, straight_flush: 1, three_of_a_kind: 14, four_of_a_kind: 1, five_of_a_kind: 1 },
      [],
      WICKS_BY_ID,
      basePlayer.deck,
    );
    expect(withDeckChoices[0]!.deckFitHint).toContain('已承「同元素」Lv.12（本卷暂不增实分）');
    expect(withDeckChoices[0]!.deckFitTone).toBe('caution');
    expect(withDeckChoices[1]!.inheritedFrom).toBe('three_of_a_kind');
    expect(withDeckChoices[1]!.baseScoreGainPct).toBe(0);
    expect(withDeckChoices[1]!.deckFitHint).toContain('已承「三条」Lv.14（本卷暂不增实分）');

    // 3. 部分突破继承：flush Lv.2 / straight_flush Lv.1 研习 +2 级 -> 自身 1→3，实效 2→3（按实增 +1 级算分）
    const breakChoices = buildManualPackChoicesViewModel(
      { slotIndex: 7, choices: ['straight_flush'], levelsPerPick: 2 },
      { flush: 2, straight_flush: 1 },
      [],
      WICKS_BY_ID,
    );
    const br = breakChoices[0]!;
    expect(br.currentLevel).toBe(1);
    expect(br.nextLevel).toBe(3);
    expect(br.effectiveCurrentLevel).toBe(2);
    expect(br.effectiveNextLevel).toBe(3);
    expect(br.currentChips).toBe(105 + 55);
    expect(br.currentMult).toBe(10 + 6);
    expect(br.nextChips).toBe(105 + 2 * 55);
    expect(br.nextMult).toBe(10 + 2 * 6);
    expect(br.growthText).toContain('已承「同元素」Lv.2，实增 +1 级');
    expect(br.baseScoreGainPct).toBe(Math.round(((br.nextBaseScore - br.currentBaseScore) / br.currentBaseScore) * 100));

    // 4. ShopUI DOM：右栏十牌型诀谱表展示 Lv.12(承) / Lv.12+1(承) 与纯中文 tooltip（零英文枚举泄漏）
    class InheritDomEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      children: InheritDomEl[] = [];
      parent: InheritDomEl | null = null;
      ownerDocument: InheritDomDoc;
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: InheritDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: InheritDomEl): InheritDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: InheritDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: InheritDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {
        // noop
      }
      findAll(pred: (el: InheritDomEl) => boolean): InheritDomEl[] {
        const res: InheritDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class InheritDomDoc {
      defaultView = null;
      head: InheritDomEl;
      private byId = new Map<string, InheritDomEl>();
      constructor() {
        this.head = new InheritDomEl(this, 'head');
      }
      getElementById(id: string): InheritDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): InheritDomEl {
        const el = new InheritDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const inheritPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      manualLevels: {
        ...basePlayer.manualLevels,
        flush: 12,
        straight_flush: 1,
        three_of_a_kind: 14,
        four_of_a_kind: 1,
        five_of_a_kind: 1,
      },
    };
    const shopState = openNightShop(12, inheritPlayer, [], new SeededRng('bal-cards-02-shop'));
    const doc = new InheritDomDoc();
    const mountEl = new InheritDomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      ui.update(shopState, inheritPlayer);
      const cells = mountEl.findAll((el) => el.classList.contains('iw-manual-cell'));
      expect(cells).toHaveLength(10);
      for (const c of cells) {
        expect(c.allText()).not.toMatch(englishEnumRe);
        expect(c.title).not.toMatch(englishEnumRe);
      }
      const getCell = (ht: string) => cells.find((c) => c.dataset.handType === ht)!;
      expect(getCell('straight_flush').allText()).toContain('Lv.12(承)');
      expect(getCell('straight_flush').title).toContain('自身 Lv.1，继承「同元素」Lv.12');
      expect(getCell('straight_flush').title).toContain('710筹 × 76倍');
      expect(getCell('straight_flush').title).toContain('基分 107920');
      expect(getCell('four_of_a_kind').allText()).toContain('Lv.14(承)');
      expect(getCell('four_of_a_kind').title).toContain('自身 Lv.1，继承「三条」Lv.14');
      expect(getCell('five_of_a_kind').allText()).toContain('Lv.14(承)');
      expect(getCell('five_of_a_kind').title).toContain('自身 Lv.1，继承「三条」Lv.14');
      expect(getCell('flush').allText()).not.toContain('(承)');
      expect(getCell('full_house').allText()).toContain('Lv.1');
      expect(getCell('full_house').allText()).not.toContain('(承)');

      // 带 5 杂「墨海通玄」临时 +1 级时显示 Lv.12+1(承)
      const fiveMiscPlayer: ShopPlayerSnapshot = {
        ...inheritPlayer,
        wicks: [
          { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
        ],
      };
      ui.update(shopState, fiveMiscPlayer);
      const sfMiscCell = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'straight_flush',
      )[0]!;
      expect(sfMiscCell.allText()).toContain('Lv.12+1(承)');
      expect(sfMiscCell.title).toContain('自身 Lv.1，继承「同元素」Lv.12');
      expect(sfMiscCell.title).not.toMatch(englishEnumRe);
    } finally {
      ui.destroy();
    }
  });

  it('[BAL-CARDS-03] 满级 Lv.15 夹取预览、全满禁购、悬停转推与 ShopUI 十牌型表/浮层零英文泄漏渲染', () => {
    const englishEnumRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|manual_standard|manual_sect_codex|manual_high_hand|manual_double_scroll|manual_grandmaster_tome)\b/i;

    const makeAllManualLevels = (lv: number, overrides?: Partial<ManualLevelMap>): ManualLevelMap => {
      const out = {} as Record<HandType, number>;
      for (const ht of HAND_TYPES_ASCENDING) out[ht] = lv;
      if (overrides) {
        for (const [k, v] of Object.entries(overrides)) {
          if (v !== undefined) out[k as HandType] = v;
        }
      }
      return out as ManualLevelMap;
    };

    const base = createInitialShopPlayer('frost_wanderer', 500);
    const lv14Player: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_broken_bridge_snow', sect: 'frost', stacks: 0 },
        { id: 'wick_frost_mirror', sect: 'frost', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 14 },
    };

    // 1. buildManualPackChoicesViewModel：flush Lv.14 遇 +2 级大牌秘典精准按 +1 级实增量计算
    const vms = buildManualPackChoicesViewModel(
      {
        slotIndex: 7,
        choices: ['flush', 'straight'],
        remainingPicks: 1,
        levelsPerPick: 2,
        packId: 'manual_high_hand',
        packName: '大牌秘典',
      },
      lv14Player.manualLevels,
      lv14Player.wicks,
      WICKS_BY_ID,
      lv14Player.deck,
    );
    const flushVm = vms[0]!;
    expect(flushVm.currentLevel).toBe(14);
    expect(flushVm.nextLevel).toBe(15);
    expect(flushVm.actualLevelsGained).toBe(1);
    expect(flushVm.currentChips).toBe(38 + 13 * 32);
    expect(flushVm.currentMult).toBe(4 + 13 * 3);
    expect(flushVm.nextChips).toBe(38 + 14 * 32);
    expect(flushVm.nextMult).toBe(4 + 14 * 3);
    expect(flushVm.nextBaseScore).toBe(Math.round(486 * 46 * 1.52));
    expect(flushVm.baseScoreGainPct).toBe(
      Math.round(((flushVm.nextBaseScore - flushVm.currentBaseScore) / flushVm.currentBaseScore) * 100),
    );
    expect(flushVm.growthText).toContain('+32 筹码 / +3 倍率');
    expect(flushVm.growthText).toContain('+1 级');
    expect(flushVm.growthText).toContain('满');
    expect(flushVm.growthText).not.toContain('+2 级');
    expect(flushVm.growthText).not.toContain('Lv.16');

    // 2. projectShopPlayerForPreviewAction 与 pickManualFromPack 100% 比特级一致；flush: 15 返回 null
    expect(MAX_MANUAL_LEVEL).toBe(15);
    const shop14 = openNightShop(10, lv14Player, [], new SeededRng('bal03-vm-14'));
    const projected14 = projectShopPlayerForPreviewAction(
      shop14,
      lv14Player,
      { kind: 'pick_manual', handType: 'flush', levelsPerPick: 2 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(projected14).not.toBeNull();
    expect(projected14!.projectedPlayer.manualLevels.flush).toBe(15);
    expect(projected14!.actionLabel).toContain('+1 级');
    expect(projected14!.actionLabel).not.toContain('+2 级');

    const deltaPlus2 = previewShopDeckBuildHealthAction(
      shop14,
      lv14Player,
      { kind: 'pick_manual', handType: 'flush', levelsPerPick: 2 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    const deltaPlus1 = previewShopDeckBuildHealthAction(
      shop14,
      lv14Player,
      { kind: 'pick_manual', handType: 'flush', levelsPerPick: 1 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(deltaPlus2).not.toBeNull();
    expect(deltaPlus1).not.toBeNull();
    expect(deltaPlus2!.after.avgSmartScore).toBe(deltaPlus1!.after.avgSmartScore);
    expect(deltaPlus2!.smartScoreDelta).toBe(deltaPlus1!.smartScoreDelta);

    const lv15Player: ShopPlayerSnapshot = {
      ...lv14Player,
      manualLevels: { ...lv14Player.manualLevels, flush: 15 },
    };
    expect(
      projectShopPlayerForPreviewAction(
        shop14,
        lv15Player,
        { kind: 'pick_manual', handType: 'flush', levelsPerPick: 2 },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      ),
    ).toBeNull();
    const deltaAtCap = previewShopDeckBuildHealthAction(
      shop14,
      lv15Player,
      { kind: 'pick_manual', handType: 'flush', levelsPerPick: 2 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(deltaAtCap).toBeNull();

    // 与 pickManualFromPack 实算后 player 快照及 computeShopDeckBuildHealth 100% 比特级一致
    const pickedRes = pickManualFromPack(
      {
        ...shop14,
        pendingManualPack: {
          slotIndex: 7,
          choices: ['flush'],
          remainingPicks: 1,
          levelsPerPick: 2,
          packId: 'manual_high_hand',
          packName: '大牌秘典',
        },
      },
      lv14Player,
      0,
    );
    expect(pickedRes.ok).toBe(true);
    if (pickedRes.ok) {
      expect(projected14!.projectedPlayer).toEqual(pickedRes.player);
      const actualAfter = computeShopDeckBuildHealth(pickedRes.state, pickedRes.player, WICKS_BY_ID);
      expect(deltaPlus2!.after.avgSmartScore).toBe(actualAfter!.avgSmartScore);
    }

    // 3. 全 10 牌型均 Lv.15 时 buildShopShelfViewModels 禁购秘籍卷轴
    const allMaxPlayer: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 500,
      manualLevels: makeAllManualLevels(15),
    };
    const allMaxShop = openNightShop(12, allMaxPlayer, [], new SeededRng('bal03-vm-allmax'));
    const shelfVms = buildShopShelfViewModels(allMaxShop, allMaxPlayer);
    const manualShelfVm = shelfVms[7]!;
    expect(manualShelfVm.item.category).toBe('manual');
    expect(manualShelfVm.canBuy).toBe(false);
    expect(manualShelfVm.disabledReason).toBe('全部诀谱已满 Lv.15');
    const brokeAllMaxVm = buildShopShelfViewModels(allMaxShop, { ...allMaxPlayer, inkDrops: 0 })[7]!;
    expect(brokeAllMaxVm.canBuy).toBe(false);
    expect(brokeAllMaxVm.disabledReason).toBe('全部诀谱已满 Lv.15');

    // 4. previewManualPackShelfHover 自动排除满级 flush 并转推副牌型
    const highHandDef = MANUAL_PACK_CATALOG.find((p) => p.id === 'manual_high_hand')!;
    const highHandSlot = {
      slotIndex: 7,
      category: 'manual' as const,
      id: highHandDef.id,
      packId: highHandDef.id,
      packKind: highHandDef.kind,
      rarity: highHandDef.rarity,
      levelsPerPick: highHandDef.levelsPerPick,
      synergyTag: highHandDef.synergyTag,
      handType: 'flush' as const,
      manualName: highHandDef.name,
      name: highHandDef.name,
      basePrice: highHandDef.price,
      price: highHandDef.price,
      locked: false,
      sold: false,
      offerCount: highHandDef.offerCount,
      pickCount: highHandDef.pickCount,
      shortEffect: highHandDef.shortEffect,
    };
    const hoverAfterMax = previewManualPackShelfHover(highHandSlot, lv15Player, WICKS_BY_ID, 12);
    expect(hoverAfterMax).not.toBeNull();
    expect(hoverAfterMax!.eligibleHandTypes).not.toContain('flush');
    expect(hoverAfterMax!.eligibleHandTypes).not.toContain('straight_flush');
    expect(hoverAfterMax!.priorityHandTypes).not.toContain('flush');
    expect(hoverAfterMax!.priorityHandTypes).not.toContain('straight_flush');
    expect(hoverAfterMax!.excludedHandTypes).toContain('flush');
    expect(hoverAfterMax!.excludedHandTypes).toContain('straight_flush');
    expect(hoverAfterMax!.bannerText).not.toMatch(englishEnumRe);
    expect(hoverAfterMax!.tooltipText).not.toMatch(englishEnumRe);

    const hoverRedirectSecondary = previewManualPackShelfHover(
      highHandSlot,
      { ...lv15Player, manualLevels: { ...lv15Player.manualLevels, straight: 6 } },
      WICKS_BY_ID,
      12,
    );
    expect(hoverRedirectSecondary).not.toBeNull();
    expect(hoverRedirectSecondary!.priorityHandTypes).toContain('straight');

    const hoverAllMax = previewManualPackShelfHover(highHandSlot, allMaxPlayer, WICKS_BY_ID, 12);
    expect(hoverAllMax).not.toBeNull();
    expect(hoverAllMax!.eligibleHandTypes).toEqual([]);
    expect(hoverAllMax!.priorityHandTypes).toEqual([]);
    expect(hoverAllMax!.excludedHandTypes).toHaveLength(10);
    expect(hoverAllMax!.bannerText).toContain('全部诀谱已满 Lv.15');
    expect(hoverAllMax!.bannerText).not.toMatch(englishEnumRe);
    expect(hoverAllMax!.tooltipText).not.toMatch(englishEnumRe);

    // [RT8-P2-1] 分层补齐时预览亲和优先池必须与 rollManualPackChoices 100% 同源：
    // Case A：0 灯芯、pair:5、primaryPool 仅剩 flush:3 & full_house:1（非继承满级大牌）→ 仅 pair 有亲和权重，保底 1 亲和（对子）
    const stratLevels = {
      high_card: 1,
      pair: 5,
      two_pair: 1,
      three_of_a_kind: 15,
      straight: 15,
      flush: 3,
      full_house: 1,
      four_of_a_kind: 15,
      straight_flush: 15,
      five_of_a_kind: 15,
    };
    const stratNoWickHover = previewManualPackShelfHover(
      highHandSlot,
      { ...base, wicks: [], manualLevels: stratLevels },
      WICKS_BY_ID,
      10,
    )!;
    expect(stratNoWickHover.priorityHandTypes).toEqual(['pair']);
    expect(stratNoWickHover.bannerText).toContain('保底1亲和（对子）');

    // Case B：带寒砚（wick_winter_ink 给 flush 霜门亲和权重）+ pair:5，guaranteedAffinityCount=1：
    // primaryPool 的 flush 必出且已吃满 1 格保底，secondaryPool 退回均匀随机，绝不虚标 pair 在优先池内
    const stratFrostHover = previewManualPackShelfHover(
      highHandSlot,
      {
        ...base,
        wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
        manualLevels: stratLevels,
      },
      WICKS_BY_ID,
      10,
    )!;
    expect(stratFrostHover.priorityHandTypes).toEqual(['flush']);
    expect(stratFrostHover.bannerText).toContain('保底1亲和（同元素）');
    expect(stratFrostHover.priorityHandTypes).not.toContain('pair');

    // Case C：宗师秘典（4 选 2，guaranteedAffinityCount=2）时 primaryPool 吃掉 1 格后剩余 1 格传给 secondaryPool，pair 与 flush 均入优先池
    const grandmasterDef = MANUAL_PACK_CATALOG.find((p) => p.id === 'manual_grandmaster_tome')!;
    const grandmasterSlot = {
      ...highHandSlot,
      id: grandmasterDef.id,
      packId: grandmasterDef.id,
      packKind: grandmasterDef.kind,
      rarity: grandmasterDef.rarity,
      levelsPerPick: grandmasterDef.levelsPerPick,
      manualName: grandmasterDef.name,
      name: grandmasterDef.name,
      offerCount: grandmasterDef.offerCount,
      pickCount: grandmasterDef.pickCount,
    };
    const stratGrandHover = previewManualPackShelfHover(
      grandmasterSlot,
      {
        ...base,
        wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
        manualLevels: stratLevels,
      },
      WICKS_BY_ID,
      10,
    )!;
    expect(stratGrandHover.priorityHandTypes).toContain('flush');
    expect(stratGrandHover.priorityHandTypes).toContain('pair');

    // 5. ShopUI 十牌型表渲染 Lv.15 满、继承不误标满、5 杂 Lv.15+1 满，且浮层 Lv.14 → Lv.15 (满)
    class CapDomEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      private _className = '';
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: CapDomEl[] = [];
      parent: CapDomEl | null = null;
      ownerDocument: CapDomDoc;
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: CapDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: CapDomEl): CapDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: CapDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: CapDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findAll(pred: (el: CapDomEl) => boolean): CapDomEl[] {
        const res: CapDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class CapDomDoc {
      defaultView = null;
      head: CapDomEl;
      private byId = new Map<string, CapDomEl>();
      constructor() {
        this.head = new CapDomEl(this, 'head');
      }
      getElementById(id: string): CapDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): CapDomEl {
        const el = new CapDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new CapDomDoc();
    const mountEl = new CapDomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      const capShop = openNightShop(12, lv15Player, [], new SeededRng('bal03-ui-cap'));
      ui.update(capShop, lv15Player);
      const cells = mountEl.findAll((el) => el.classList.contains('iw-manual-cell'));
      expect(cells).toHaveLength(10);
      for (const c of cells) {
        expect(c.allText()).not.toMatch(englishEnumRe);
        expect(c.title).not.toMatch(englishEnumRe);
      }
      const flushCell = cells.find((c) => c.dataset.handType === 'flush')!;
      expect(flushCell.classList.contains('is-manual-maxed')).toBe(true);
      expect(flushCell.allText()).toContain('Lv.15 满');
      expect(flushCell.title).toContain('已达研习上限 Lv.15');
      const sfCell = cells.find((c) => c.dataset.handType === 'straight_flush')!;
      expect(sfCell.classList.contains('is-manual-maxed')).toBe(false);
      expect(sfCell.allText()).toContain('Lv.15(承)');
      expect(sfCell.allText()).not.toContain('满');

      // 5 杂「墨海通玄」叠加临时 +1 级：Lv.15+1 满（按 16 级实时算分）
      const fiveMiscMaxPlayer: ShopPlayerSnapshot = {
        ...lv15Player,
        wicks: [
          { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
          { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
          { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
          { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
          { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
        ],
      };
      ui.update(capShop, fiveMiscMaxPlayer);
      const flushMiscCell = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'flush',
      )[0]!;
      expect(flushMiscCell.allText()).toContain('Lv.15+1 满');
      expect(flushMiscCell.title).toContain('已达研习上限 Lv.15');
      expect(flushMiscCell.title).toContain(`${38 + 15 * 32}筹 × ${4 + 15 * 3}倍`);
      expect(flushMiscCell.title).not.toMatch(englishEnumRe);

      // 开启 +2 级大牌秘典浮层：flush Lv.14 显示 Lv.14 → Lv.15 (满) 与 +1 级，绝不虚报 Lv.16 / +2 级
      ui.update(
        {
          ...shop14,
          pendingManualPack: {
            slotIndex: 7,
            choices: ['flush', 'straight'],
            remainingPicks: 1,
            levelsPerPick: 2,
            packId: 'manual_high_hand',
            packName: '大牌秘典',
          },
        },
        lv14Player,
      );
      const scrollCards = mountEl.findAll((el) => el.classList.contains('iw-manual-scroll-card'));
      expect(scrollCards).toHaveLength(2);
      const flushCardText = scrollCards[0]!.allText();
      expect(flushCardText).toContain('Lv.14 → Lv.15 (满)');
      expect(flushCardText).toContain('+1 级');
      expect(flushCardText).not.toContain('Lv.16');
      expect(flushCardText).not.toContain('+2 级');
      expect(flushCardText).not.toMatch(englishEnumRe);

      // [RT8-P2-2] 全 10 满级且墨滴为 0 时，货架购买按钮文案与 title 均显示「全部诀谱已满 Lv.15」，不误导为「不足」
      ui.update(allMaxShop, { ...allMaxPlayer, inkDrops: 0 });
      const shelfBtns = mountEl.findAll((el) => el.classList.contains('iw-shelf-buy-btn'));
      const manualBuyBtn = shelfBtns[7]!;
      expect(manualBuyBtn.disabled).toBe(true);
      expect(manualBuyBtn.textContent).toBe('全部诀谱已满 Lv.15');
      expect(manualBuyBtn.title).toBe('全部诀谱已满 Lv.15');
    } finally {
      ui.destroy();
    }
  });

  it('[N1-FEEL-2] N1 0-wick shop highlights walker-affinity wicks 1:1 with shopEngine, skips generalists, and stops overriding after equipping 1 wick', () => {
    const englishEnumRe =
      /\b(ember|frost|thunder|shadow|misc|lantern_bearer|frost_wanderer|thunder_disciple|book_burner|gambler|faceless_actor|formation_master|gold_wax|cinnabar|glaze|ink_seal)\b/i;

    const makeWickSlot = (
      slotIndex: number,
      wickId: string,
      overrides?: { sold?: boolean },
    ): ShopState['slots'][number] => {
      const def = WICKS_BY_ID[wickId]!;
      return {
        slotIndex,
        category: 'wick',
        id: `n1_feel2_${slotIndex}_${wickId}`,
        wickId: def.id,
        sect: def.sect,
        ...(def.secondarySect !== undefined ? { secondarySect: def.secondarySect } : {}),
        rarity: def.rarity,
        isTwin: def.secondarySect !== undefined,
        name: def.name,
        basePrice: def.price,
        price: def.price,
        locked: false,
        sold: overrides?.sold ?? false,
        shortEffect: def.shortEffect,
      };
    };

    const buildN1StateWithWicks = (
      player: ShopPlayerSnapshot,
      wickSlots: readonly ShopState['slots'][number][],
    ): ShopState => {
      const opened = openNightShop(1, player, [], new SeededRng(`n1-feel2-${player.walkerId}`));
      const slots = [...opened.slots];
      for (const ws of wickSlots) {
        slots[ws.slotIndex] = ws;
      }
      return { ...opened, slots };
    };

    // 1. 寒江客（0 灯芯，N1）：寒砚与含霜副门的并蒂亮契合，异门燃灰窑保持 false，已售寒砚回落常规短标
    const frostPlayer = createInitialShopPlayer('frost_wanderer', 80);
    const frostState = buildN1StateWithWicks(frostPlayer, [
      makeWickSlot(2, 'wick_winter_ink'),
      makeWickSlot(3, 'wick_ash_kiln'),
    ]);
    const frostVms = buildShopShelfViewModels(frostState, frostPlayer);
    expect(frostVms[2]!.synergyMatched).toBe(true);
    expect(frostVms[2]!.synergyTag).toBe('契合寒江客');
    expect(frostVms[2]!.fitReason).toContain('寒江客');
    expect(frostVms[2]!.synergyTag).not.toMatch(englishEnumRe);
    expect(frostVms[2]!.fitReason).not.toMatch(englishEnumRe);

    expect(frostVms[3]!.synergyMatched).toBe(false);
    expect(frostVms[3]!.synergyTag).toBe(deriveWickSynergyTag(WICKS_BY_ID.wick_ash_kiln!));

    // 已售出的寒砚不亮幻影契合标
    const frostSoldVms = buildShopShelfViewModels(
      buildN1StateWithWicks(frostPlayer, [makeWickSlot(2, 'wick_winter_ink', { sold: true })]),
      frostPlayer,
    );
    expect(frostSoldVms[2]!.synergyMatched).toBe(false);
    expect(frostSoldVms[2]!.synergyTag).toBe(deriveWickSynergyTag(WICKS_BY_ID.wick_winter_ink!));

    // 副门命中本命元素（并蒂·霜烬）在 0 灯芯时亦与 shopEngine 1:1 匹配
    const frostTwinVms = buildShopShelfViewModels(
      buildN1StateWithWicks(frostPlayer, [makeWickSlot(2, 'wick_dual_ember_frost')]),
      frostPlayer,
    );
    expect(frostTwinVms[2]!.synergyMatched).toBe(true);
    expect(frostTwinVms[2]!.synergyTag).toBe('契合寒江客');

    // 零触发蜡封灯芯（0 张琉璃牌时的青瓷脆）即使同门也不误标起手契合
    const frostSealVms = buildShopShelfViewModels(
      buildN1StateWithWicks(frostPlayer, [makeWickSlot(2, 'wick_celadon_glaze')]),
      frostPlayer,
    );
    expect(frostSealVms[2]!.synergyMatched).toBe(false);
    expect(frostSealVms[2]!.fitReason).toContain('0 张琉璃牌');

    // 2. 雷公徒 / 焚书生 / 无面伶 / 阵图师 全部精准匹配各自起手亲和灯芯，异门/通用杂家不误亮
    const walkerCases: readonly {
      walkerId: ShopPlayerSnapshot['walkerId'];
      matchedWickIds: readonly string[];
      unmatchedWickIds: readonly string[];
      expectedTag: string;
    }[] = [
      {
        walkerId: 'thunder_disciple',
        matchedWickIds: ['wick_copper_bell'],
        unmatchedWickIds: ['wick_winter_ink'],
        expectedTag: '契合雷公徒',
      },
      {
        walkerId: 'book_burner',
        matchedWickIds: ['wick_ash_kiln'],
        unmatchedWickIds: ['wick_winter_ink'],
        expectedTag: '契合焚书生',
      },
      {
        walkerId: 'faceless_actor',
        matchedWickIds: ['wick_ghost_needle'],
        unmatchedWickIds: ['wick_copper_bell'],
        expectedTag: '契合无面伶',
      },
      {
        walkerId: 'formation_master',
        matchedWickIds: ['wick_array_stake', 'wick_trigram_core', 'wick_bagua_lantern'],
        unmatchedWickIds: ['wick_winter_ink', 'wick_gleaner'],
        expectedTag: '契合阵图师',
      },
    ];
    for (const tc of walkerCases) {
      const p = createInitialShopPlayer(tc.walkerId, 80);
      for (const wickId of tc.matchedWickIds) {
        const vm = buildShopShelfViewModels(
          buildN1StateWithWicks(p, [makeWickSlot(2, wickId)]),
          p,
        )[2]!;
        expect(vm.synergyMatched, `${tc.walkerId} should match ${wickId}`).toBe(true);
        expect(vm.synergyTag).toBe(tc.expectedTag);
        expect(vm.fitReason).toBeTruthy();
        expect(vm.fitReason).not.toMatch(englishEnumRe);
      }
      for (const wickId of tc.unmatchedWickIds) {
        const vm = buildShopShelfViewModels(
          buildN1StateWithWicks(p, [makeWickSlot(2, wickId)]),
          p,
        )[2]!;
        expect(vm.synergyMatched, `${tc.walkerId} should NOT match ${wickId}`).toBe(false);
        expect(vm.synergyTag).not.toBe(tc.expectedTag);
      }
    }

    // 3. 通用行者（提灯人 & 赌客）在寒砚上保持 false，绝不强贴伪亲和标
    for (const generalistId of ['lantern_bearer', 'gambler'] as const) {
      const gp = createInitialShopPlayer(generalistId, 80);
      const vm = buildShopShelfViewModels(
        buildN1StateWithWicks(gp, [makeWickSlot(2, 'wick_winter_ink')]),
        gp,
      )[2]!;
      expect(vm.synergyMatched, `${generalistId} should NOT match wick_winter_ink`).toBe(false);
      expect(vm.synergyTag).toBe(deriveWickSynergyTag(WICKS_BY_ID.wick_winter_ink!));
    }

    // 4. 寒江客装备 1 枚雷门灯芯（铜铃芯转阵）后，起手霜亲和立即让位给真实已装构筑
    const pivotedFrostPlayer: ShopPlayerSnapshot = {
      ...frostPlayer,
      wicks: [{ id: 'wick_copper_bell', sect: 'thunder', stacks: 0 }],
    };
    const pivotedVms = buildShopShelfViewModels(
      buildN1StateWithWicks(pivotedFrostPlayer, [
        makeWickSlot(2, 'wick_winter_ink'),
        makeWickSlot(3, 'wick_thunder_roar'),
      ]),
      pivotedFrostPlayer,
    );
    expect(pivotedVms[2]!.synergyMatched).toBe(false);
    expect(pivotedVms[2]!.synergyTag).toBe(deriveWickSynergyTag(WICKS_BY_ID.wick_winter_ink!));
    expect(pivotedVms[3]!.synergyMatched).toBe(true);

    // 5. ShopUI DOM 渲染纯中文 ✦ 契合寒江客 徽标 + .iw-wick-preview-banner 及 4 变体全部 100% 不透明背景
    class Feel2DomEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      private _className = '';
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: Feel2DomEl[] = [];
      parent: Feel2DomEl | null = null;
      ownerDocument: Feel2DomDoc;
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: Feel2DomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      setAttribute(): void {}
      removeAttribute(): void {}
      appendChild(child: Feel2DomEl): Feel2DomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: Feel2DomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: Feel2DomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findAll(pred: (el: Feel2DomEl) => boolean): Feel2DomEl[] {
        const res: Feel2DomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class Feel2DomDoc {
      defaultView = null;
      head: Feel2DomEl;
      private byId = new Map<string, Feel2DomEl>();
      constructor() {
        this.head = new Feel2DomEl(this, 'head');
      }
      getElementById(id: string): Feel2DomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): Feel2DomEl {
        const el = new Feel2DomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new Feel2DomDoc();
    const mountEl = new Feel2DomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      ui.update(frostState, frostPlayer);
      const shelfCards = mountEl.findAll((el) => el.classList.contains('iw-shelf-card'));
      const winterCard = shelfCards[2]!;
      const ashCard = shelfCards[3]!;
      expect(winterCard.classList.contains('is-synergy-match')).toBe(true);
      const winterTag = winterCard.findAll((el) => el.classList.contains('iw-shelf-tag'))[0]!;
      expect(winterTag.classList.contains('is-matched')).toBe(true);
      expect(winterTag.textContent).toBe('✦ 契合寒江客');
      expect(winterTag.title).toContain('寒江客');
      expect(winterCard.allText()).not.toMatch(englishEnumRe);

      expect(ashCard.classList.contains('is-synergy-match')).toBe(false);
      const ashTag = ashCard.findAll((el) => el.classList.contains('iw-shelf-tag'))[0]!;
      expect(ashTag.classList.contains('is-matched')).toBe(false);
      expect(ashTag.textContent).not.toContain('契合寒江客');
    } finally {
      ui.destroy();
    }
  });

  it('[N1-FEEL-2] .iw-wick-preview-banner and all variants use 100% opaque backgrounds with zero ghost-text bleed', () => {
    class CssDocEl {
      tagName: string;
      textContent = '';
      className = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: CssDocEl[] = [];
      ownerDocument: CssDoc;
      constructor(doc: CssDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: CssDocEl): CssDocEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: CssDocEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: CssDocEl[]): void {
        this.children = [...nodes];
      }
      remove(): void {}
      addEventListener(): void {}
    }
    class CssDoc {
      defaultView = null;
      head: CssDocEl;
      private byId = new Map<string, CssDocEl>();
      constructor() {
        this.head = new CssDocEl(this, 'head');
      }
      getElementById(id: string): CssDocEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): CssDocEl {
        const el = new CssDocEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new CssDoc();
    const mountEl = new CssDocEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      const bannerSelectors = [
        /\.iw-wick-preview-banner\s*\{[^}]*\}/,
        /\.iw-wick-preview-banner\.is-tier-unlock\s*\{[^}]*\}/,
        /\.iw-wick-preview-banner\.is-caution\s*\{[^}]*\}/,
        /\.iw-wick-preview-banner\.is-sell-safe\s*\{[^}]*\}/,
        /\.iw-wick-preview-banner\.is-blocked\s*\{[^}]*\}/,
      ];
      for (const re of bannerSelectors) {
        const rule = css.match(re)?.[0] ?? '';
        expect(rule, `missing rule for ${re}`).toBeTruthy();
        const bgLine = rule.match(/background\s*:[^;]+;/)?.[0] ?? '';
        expect(bgLine, `missing background declaration in ${rule}`).toBeTruthy();
        expect(bgLine, `expected 100% opaque background, got: ${bgLine}`).not.toMatch(/rgba\(/i);
        expect(bgLine).not.toMatch(/#C8412D|#E03A2E|#FF3322/i);
      }
    } finally {
      ui.destroy();
    }
  });

  it('[UX-POLISH-1] .iw-card.is-build-rec defines warm-gold highlight with burning-soon coexistence and zero forbidden units/colors', () => {
    class PolishCssEl {
      tagName: string;
      textContent = '';
      className = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: PolishCssEl[] = [];
      ownerDocument: PolishCssDoc;
      constructor(doc: PolishCssDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: PolishCssEl): PolishCssEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: PolishCssEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: PolishCssEl[]): void {
        this.children = [...nodes];
      }
      remove(): void {}
      addEventListener(): void {}
    }
    class PolishCssDoc {
      defaultView = null;
      head: PolishCssEl;
      private byId = new Map<string, PolishCssEl>();
      constructor() {
        this.head = new PolishCssEl(this, 'head');
      }
      getElementById(id: string): PolishCssEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): PolishCssEl {
        const el = new PolishCssEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new PolishCssDoc();
    const mountEl = new PolishCssEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);

      const buildRecRule =
        css.match(/\.iw-card\.is-build-rec:not\(:hover\):not\(\.is-selected\)\s*\{[^}]*\}/)?.[0] ??
        '';
      expect(buildRecRule, 'missing .iw-card.is-build-rec highlight rule').toBeTruthy();
      expect(buildRecRule).toMatch(/border-color\s*:\s*#A8771E/i);
      expect(buildRecRule).toMatch(/box-shadow\s*:[^;]*rgba\(\s*217,\s*167,\s*43/i);
      expect(buildRecRule).toMatch(/transform\s*:[^;]*translateY\(calc\(var\(--fan-y\)\s*-\s*3px\)\)/);
      expect(buildRecRule).not.toMatch(/#C8412D|#E03A2E|#FF3322/i);

      // 与 .is-burning-soon 共存（保持 -3px 轻抬摇动，不跌落回 0px）
      const burnCoexistRule =
        css.match(
          /\.iw-card\.is-build-rec\.is-burning-soon:not\(:hover\):not\(\.is-selected\)\s*\{[^}]*\}/,
        )?.[0] ?? '';
      expect(burnCoexistRule, 'missing .is-build-rec.is-burning-soon coexistence rule').toBeTruthy();
      expect(burnCoexistRule).toContain('iw-burn-shake-build-rec');
      expect(css).toContain('@keyframes iw-burn-shake-build-rec');
    } finally {
      ui.destroy();
    }
  });

  it('[UX-POLISH-1] all 5 .iw-weapon-preview-banner rules use 100% opaque backgrounds with zero translucent rgba or forbidden red-orange tints', () => {
    class WeaponCssEl {
      tagName: string;
      textContent = '';
      className = '';
      title = '';
      type = '';
      disabled = false;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: WeaponCssEl[] = [];
      ownerDocument: WeaponCssDoc;
      constructor(doc: WeaponCssDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: WeaponCssEl): WeaponCssEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: WeaponCssEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: WeaponCssEl[]): void {
        this.children = [...nodes];
      }
      remove(): void {}
      addEventListener(): void {}
    }
    class WeaponCssDoc {
      defaultView = null;
      head: WeaponCssEl;
      private byId = new Map<string, WeaponCssEl>();
      constructor() {
        this.head = new WeaponCssEl(this, 'head');
      }
      getElementById(id: string): WeaponCssEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): WeaponCssEl {
        const el = new WeaponCssEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new WeaponCssDoc();
    const mountEl = new WeaponCssEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);

      const weaponBannerSelectors = [
        /\.iw-weapon-preview-banner\s*\{[^}]*\}/,
        /\.iw-weapon-preview-banner\.is-merge-upgrade\s*\{[^}]*\}/,
        /\.iw-weapon-preview-banner\.is-caution\s*\{[^}]*\}/,
        /\.iw-weapon-preview-banner\.is-sell-safe\s*\{[^}]*\}/,
        /\.iw-weapon-preview-banner\.is-blocked\s*\{[^}]*\}/,
      ];
      for (const re of weaponBannerSelectors) {
        const rule = css.match(re)?.[0] ?? '';
        expect(rule, `missing rule for ${re}`).toBeTruthy();
        const bgLine = rule.match(/background\s*:[^;]+;/)?.[0] ?? '';
        expect(bgLine, `missing background declaration in ${rule}`).toBeTruthy();
        expect(bgLine, `expected 100% opaque background, got: ${bgLine}`).not.toMatch(/rgba\(/i);
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322|212,\s*118,\s*102/i);
      }
    } finally {
      ui.destroy();
    }
  });

  it('[UX-POLISH-1] ShopUI toggles .has-boss-eve on Boss-Eve nights (6/13/19) vs normal nights (2/12) and defines compact 720p right-column rules', () => {
    class BossEveDomEl {
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      private _className = '';
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: BossEveDomEl[] = [];
      parent: BossEveDomEl | null = null;
      ownerDocument: BossEveDomDoc;
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: BossEveDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      setAttribute(): void {}
      removeAttribute(): void {}
      appendChild(child: BossEveDomEl): BossEveDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: BossEveDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: BossEveDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(): void {}
      findByClass(cls: string): BossEveDomEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
    }
    class BossEveDomDoc {
      defaultView = null;
      head: BossEveDomEl;
      private byId = new Map<string, BossEveDomEl>();
      constructor() {
        this.head = new BossEveDomEl(this, 'head');
      }
      getElementById(id: string): BossEveDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): BossEveDomEl {
        const el = new BossEveDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new BossEveDomDoc();
    const mountEl = new BossEveDomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      const player = createInitialShopPlayer('thunder_disciple', 165);
      const backdrop = mountEl.findByClass('iw-shop-backdrop')!;
      expect(backdrop).toBeTruthy();

      // 1. 常规夜（N2 / N12）关闭 .has-boss-eve；Boss 前夜（N6 / N13 / N19）开启 .has-boss-eve
      const cases: readonly { readonly night: number; readonly expectBossEve: boolean }[] = [
        { night: 2, expectBossEve: false },
        { night: 6, expectBossEve: true },
        { night: 12, expectBossEve: false },
        { night: 13, expectBossEve: true },
        { night: 19, expectBossEve: true },
        { night: 2, expectBossEve: false },
      ];
      for (const tc of cases) {
        const st = openNightShop(tc.night, player, [], new SeededRng(`ux-polish-n${tc.night}`));
        ui.update(st, player);
        expect(
          backdrop.classList.contains('has-boss-eve'),
          `night ${tc.night} should have has-boss-eve=${tc.expectBossEve}`,
        ).toBe(tc.expectBossEve);
      }

      // 2. styles.ts 定义仅限 Boss 前夜生效的右栏紧凑规则，非 Boss 前夜基线样式 100% 保持不动
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      for (const compactRe of [
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-shop-columns\s*>\s*\.iw-shop-col:last-child\s*\{[^}]*\}/,
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-overview-block\s*\{[^}]*\}/,
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-manual-grid\s*\{[^}]*\}/,
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-manual-cell\s*\{[^}]*\}/,
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-stats-grid\s*\{[^}]*\}/,
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-stat-line\s*\{[^}]*\}/,
      ]) {
        const rule = css.match(compactRe)?.[0] ?? '';
        expect(rule, `missing Boss-Eve compact CSS rule for ${compactRe}`).toBeTruthy();
        expect(rule).not.toMatch(/#C8412D|#E03A2E|#FF3322/i);
      }

      // 非 Boss 前夜基线样式完好
      expect(css).toMatch(/\.iw-overview-block\s*\{[^}]*padding:\s*5px 7px;/);
      expect(css).toMatch(/\.iw-manual-cell\s*\{[^}]*padding:\s*1\.5px 5px;/);
      expect(css).toMatch(/\.iw-stat-line\s*\{[^}]*padding:\s*0\.5px 4px;/);
    } finally {
      ui.destroy();
    }
  });

  it('[BUILD-UX-5] 修复烬门伴弃流改牌指引不被两对截胡，补齐 5 流派逐卡理由、改牌态置顶荐牌与拓印 x/6 份数角标', () => {
    const rng = new SeededRng('build-ux-5-craft-pin-copy');
    const basePlayer = createInitialShopPlayer('lantern_bearer', 260);
    const shopN3 = openNightShop(3, basePlayer, [], rng);
    const allCraftModes = [
      'incinerate',
      'dye',
      'duplicate',
      'apply_seal',
      'tune_up',
      'tune_down',
    ] as const;
    const forbiddenEnRe =
      /\b(ember|frost|thunder|shadow|misc|high_card|pair|two_pair|three_of_a_kind|straight|flush|full_house|four_of_a_kind|straight_flush|five_of_a_kind|gold_wax|glaze|cinnabar|ink_seal|incinerate|duplicate|apply_seal|tune_up|tune_down|dye)\b/i;

    const assertGuidanceReasonsValid = (
      guidance: ReturnType<typeof computeShopDeckCraftGuidance>,
      label: string,
    ): void => {
      expect(guidance, `${label} guidance should not be null`).not.toBeNull();
      const g = guidance!;
      expect(g.recommendedCardReasonsByMode, `${label} should provide recommendedCardReasonsByMode`).toBeDefined();
      for (const mode of allCraftModes) {
        const ids = g.recommendedCardIdsByMode[mode];
        const reasonMap = g.recommendedCardReasonsByMode[mode];
        expect(
          Object.keys(reasonMap).sort(),
          `${label}/${mode} reason keys must exactly match recommendedCardIdsByMode`,
        ).toEqual([...ids].sort());
        for (const cid of ids) {
          const reason = reasonMap[cid]!;
          expect(
            reason.length,
            `${label}/${mode}/${cid} reason "${reason}" must be 6..14 chars`,
          ).toBeGreaterThanOrEqual(6);
          expect(
            reason.length,
            `${label}/${mode}/${cid} reason "${reason}" must be 6..14 chars`,
          ).toBeLessThanOrEqual(14);
          expect(reason, `${label}/${mode}/${cid} reason must be pure Chinese`).not.toMatch(
            forbiddenEnRe,
          );
          expect(reason, `${label}/${mode}/${cid} reason must contain no ASCII words`).not.toMatch(
            /[A-Za-z_]{2,}/,
          );
        }
      }
    };

    // 1. 子功能 1 回归：2 烬 + 燃灰窑 / 3 烬 + 燃灰窑 / 2/3 烬 + 泼墨全收 不被 two_pair 截胡；
    //    2 烬 + 烙印（wick_scorch_seal）为朱砂蜡封重触发核心，留在 Branch 4 推荐朱砂而非墨封
    const deckWithSealedLow = basePlayer.deck.map((c) =>
      c.element === 'ember' && c.rank === 1 ? { ...c, seal: 'ink_seal' as const } : c,
    );
    const deckById = new Map(deckWithSealedLow.map((c) => [c.id, c]));

    const ember2AshKilnPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: deckWithSealedLow,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ],
    };
    const ember2AshKiln = computeShopDeckCraftGuidance(shopN3, ember2AshKilnPlayer)!;
    expect(ember2AshKiln).not.toBeNull();
    expect(ember2AshKiln.recommendedModes).toEqual(['apply_seal', 'duplicate']);
    expect(ember2AshKiln.recommendedSeal).toBe('ink_seal');
    expect(ember2AshKiln.summaryText).toContain('伴弃');
    expect(ember2AshKiln.summaryText).toContain('墨封');
    expect(ember2AshKiln.summaryText).not.toContain('主攻');
    expect(ember2AshKiln.recommendedCardIdsByMode.apply_seal.length).toBeGreaterThan(0);
    const ember2Vm = buildDeckOverviewViewModel(shopN3, ember2AshKilnPlayer);
    for (const cid of ember2AshKiln.recommendedCardIdsByMode.apply_seal) {
      const card = deckById.get(cid)!;
      expect(card.rank).toBeLessThanOrEqual(3);
      expect(card.seal).toBe('none');
      expect(
        getDeckCardActionEligibility(card, 'apply_seal', ember2Vm, {
          sealTarget: ember2AshKiln.recommendedSeal ?? 'ink_seal',
        }).eligible,
      ).toBe(true);
    }
    assertGuidanceReasonsValid(ember2AshKiln, '2烬+燃灰窑');

    const ember3AshKiln = computeShopDeckCraftGuidance(shopN3, {
      ...ember2AshKilnPlayer,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
      ],
    })!;
    expect(ember3AshKiln.recommendedModes).toEqual(['apply_seal', 'duplicate']);
    expect(ember3AshKiln.recommendedSeal).toBe('ink_seal');
    assertGuidanceReasonsValid(ember3AshKiln, '3烬+燃灰窑');

    // [R13 审计 P1-4 回归] 2 烬 + 烙印（wick_scorch_seal）为朱砂重触发引擎而非伴弃芯：
    // 必须留在 Branch 4 继承 recommendedSeal === 'cinnabar'，绝不误入 Branch 5 推荐 ink_seal！
    const ember2ScorchSealPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      deck: deckWithSealedLow,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
      ],
    };
    const ember2ScorchSeal = computeShopDeckCraftGuidance(shopN3, ember2ScorchSealPlayer)!;
    expect(ember2ScorchSeal).not.toBeNull();
    expect(ember2ScorchSeal.recommendedModes).toEqual(['duplicate', 'incinerate']);
    expect(ember2ScorchSeal.recommendedSeal).toBe('cinnabar');
    expect(ember2ScorchSeal.recommendedSeal).not.toBe('ink_seal');
    expect(ember2ScorchSeal.summaryText).not.toContain('墨封');
    expect(ember2ScorchSeal.summaryText).not.toContain('伴弃');
    expect(ember2ScorchSeal.recommendedCardIdsByMode.apply_seal.length).toBeGreaterThan(0);
    const scorchVm = buildDeckOverviewViewModel(shopN3, ember2ScorchSealPlayer);
    for (const cid of ember2ScorchSeal.recommendedCardIdsByMode.apply_seal) {
      const card = deckById.get(cid)!;
      expect(
        getDeckCardActionEligibility(card, 'apply_seal', scorchVm, {
          sealTarget: ember2ScorchSeal.recommendedSeal!,
        }).eligible,
      ).toBe(true);
    }
    assertGuidanceReasonsValid(ember2ScorchSeal, '2烬+烙印');

    // 2/3 烬 + 泼墨全收 -> 进入 Branch 5 大散牌分支（推朱砂 + 高点牌），且墨封冲突牌命中焚化互斥理由
    const inkSealedCardId = deckWithSealedLow.find((c) => c.seal === 'ink_seal')!.id;
    const ember2AllIn = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      deck: deckWithSealedLow,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ],
    })!;
    expect(ember2AllIn.recommendedModes).toEqual(['apply_seal', 'duplicate']);
    expect(ember2AllIn.recommendedSeal).toBe('cinnabar');
    expect(ember2AllIn.summaryText).toContain('大散牌');
    const firstAllInSealCard = deckById.get(ember2AllIn.recommendedCardIdsByMode.apply_seal[0]!)!;
    expect(firstAllInSealCard.rank).toBeGreaterThanOrEqual(8);
    expect(ember2AllIn.recommendedCardIdsByMode.incinerate[0]).toBe(inkSealedCardId);
    expect(ember2AllIn.recommendedCardReasonsByMode.incinerate[inkSealedCardId]).toBe(
      '墨封与泼墨冲突·焚化止损',
    );
    assertGuidanceReasonsValid(ember2AllIn, '2烬+泼墨全收');

    const ember3AllIn = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      deck: deckWithSealedLow,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
        { id: 'wick_all_in_ink', sect: 'misc', stacks: 0 },
      ],
    })!;
    expect(ember3AllIn.recommendedModes).toEqual(['apply_seal', 'duplicate']);
    expect(ember3AllIn.recommendedSeal).toBe('cinnabar');
    expect(ember3AllIn.summaryText).toContain('大散牌');
    assertGuidanceReasonsValid(ember3AllIn, '3烬+泼墨全收');

    // 若明确持有两对/重牌专精芯（双响 / 影随），即使同时带燃灰窑仍走两对重牌分支（Branch 4）
    const ember2WithDoubleEcho = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ],
    })!;
    expect(ember2WithDoubleEcho.recommendedModes).toEqual(['duplicate', 'incinerate']);
    assertGuidanceReasonsValid(ember2WithDoubleEcho, '2烬+燃灰窑+双响');

    const ember2WithShadowFollow = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_ash_kiln', sect: 'ember', stacks: 0 },
        { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
      ],
    })!;
    expect(ember2WithShadowFollow.recommendedModes).toEqual(['duplicate', 'incinerate']);
    assertGuidanceReasonsValid(ember2WithShadowFollow, '2烬+燃灰窑+影随');

    // 纯 2 烬无伴弃核心芯仍走两对分支
    const plainEmber2 = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
        { id: 'wick_cinnabar_furnace', sect: 'ember', stacks: 0 },
      ],
    })!;
    expect(plainEmber2.recommendedModes).toEqual(['duplicate', 'incinerate']);
    assertGuidanceReasonsValid(plainEmber2, '纯2烬');

    // 2. 其余 4 大流派（并蒂融合 / 霜同素 / 惊雷顺子 / 影刻重牌）全部校验 recommendedCardReasonsByMode
    const fusionGuidance = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [{ id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 }],
    });
    assertGuidanceReasonsValid(fusionGuidance, '并蒂融合');

    const frostGuidance = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    });
    assertGuidanceReasonsValid(frostGuidance, '霜同素');

    const gapDeck = basePlayer.deck.map((c) =>
      c.rank === 5 ? { ...c, rank: 4 as Card['rank'] } : c,
    );
    const thunderGuidance = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      deck: gapDeck,
      wicks: [
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
      ],
    });
    expect(thunderGuidance!.recommendedCardIdsByMode.tune_up.length).toBeGreaterThan(0);
    expect(thunderGuidance!.recommendedCardIdsByMode.tune_down.length).toBeGreaterThan(0);
    assertGuidanceReasonsValid(thunderGuidance, '惊雷顺子');

    const shadowGuidance = computeShopDeckCraftGuidance(shopN3, {
      ...basePlayer,
      wicks: [
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      ],
    });
    assertGuidanceReasonsValid(shadowGuidance, '影刻重牌');

    // 3. ShopUI DOM 端到端验证：自动置顶「荐」牌 + 悬停逐卡理由 + 拓印 x/6 与 6/6满角标 + 零重复 DOM + N1 守卫 + ART §7
    class Ux5DomEl {
      tagName: string;
      id = '';
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      tabIndex = -1;
      scrollTop = 0;
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: Ux5DomEl[] = [];
      ownerDocument: Ux5DomDoc;
      private classes = new Set<string>();
      private listeners = new Map<string, Array<() => void>>();
      classList = {
        add: (...cs: string[]) => cs.forEach((c) => this.classes.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => this.classes.delete(c)),
        toggle: (c: string, force?: boolean) => {
          const next = force ?? !this.classes.has(c);
          if (next) this.classes.add(c);
          else this.classes.delete(c);
          return next;
        },
        contains: (c: string) => this.classes.has(c),
      };
      get className(): string {
        return [...this.classes].join(' ');
      }
      set className(val: string) {
        this.classes = new Set(val.split(/\s+/).filter(Boolean));
      }
      constructor(doc: Ux5DomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      appendChild(child: Ux5DomEl): Ux5DomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: Ux5DomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: Ux5DomEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      addEventListener(type: string, fn: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      click(): void {
        if (this.disabled) return;
        for (const fn of this.listeners.get('click') ?? []) fn();
      }
      findAll(pred: (el: Ux5DomEl) => boolean): Ux5DomEl[] {
        const res: Ux5DomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      findByClass(cls: string): Ux5DomEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const hit = c.findByClass(cls);
          if (hit) return hit;
        }
        return null;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class Ux5DomDoc {
      defaultView = null;
      head: Ux5DomEl;
      private byId = new Map<string, Ux5DomEl>();
      constructor() {
        this.head = new Ux5DomEl(this, 'head');
      }
      getElementById(id: string): Ux5DomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): Ux5DomEl {
        const el = new Ux5DomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    // 构造霜同素牌库：包含 6 张满额「霜 9」（6/6满）、3 张「霜 8」（3/6）、以及位于牌库末尾的低点影/雷杂牌
    const customDeck: Card[] = [
      { id: 'c_e10', element: 'ember', rank: 10, seal: 'cinnabar' },
      { id: 'c_e9', element: 'ember', rank: 9, seal: 'cinnabar' },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `c_f9_${i}`,
        element: 'frost' as const,
        rank: 9 as const,
        seal: 'none' as const,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `c_f8_${i}`,
        element: 'frost' as const,
        rank: 8 as const,
        seal: 'glaze' as const,
      })),
      { id: 'c_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'c_f6', element: 'frost', rank: 6, seal: 'none' },
      { id: 'c_f5', element: 'frost', rank: 5, seal: 'none' },
      { id: 'c_t3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'c_t2', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'c_s1', element: 'shadow', rank: 1, seal: 'none' },
      { id: 'c_s2', element: 'shadow', rank: 2, seal: 'none' },
      { id: 'c_s3', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'c_s4', element: 'shadow', rank: 4, seal: 'none' },
    ];
    const domPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      inkDrops: 240,
      deck: customDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    };
    const domShopN2 = openNightShop(2, domPlayer, [], new SeededRng('ux5-dom-n2'));
    const domGuidance = computeShopDeckCraftGuidance(domShopN2, domPlayer)!;

    const doc = new Ux5DomDoc();
    const root = new Ux5DomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(root as unknown as HTMLElement);
    try {
      // 3a. 第 1 夜初入指引态保持 is-n1-deferred 与静音指引条不动
      const domShopN1 = openNightShop(1, domPlayer, [], new SeededRng('ux5-dom-n1'));
      ui.update(
        domShopN1,
        {
          ...domPlayer,
          wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
          weapons: domPlayer.weapons.slice(0, 1),
        },
        { showFirstShopGuide: true },
      );
      expect(root.findByClass('iw-deck-services')?.classList.contains('is-n1-deferred')).toBe(true);
      expect(root.findByClass('iw-deck-craft-guide')).toBeNull();

      // 3b. 第 2 夜浏览态：无「荐」标、无「x/6」角标、无「已置顶」文案、卡数精确
      ui.update(domShopN2, domPlayer);
      const browseOrderIds = root
        .findAll((el) => el.classList.contains('iw-deck-card'))
        .map((el) => el.dataset.cardId!);
      expect(browseOrderIds).toHaveLength(customDeck.length);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'))).toHaveLength(0);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-copy-tag'))).toHaveLength(0);
      expect(root.findByClass('iw-deck-craft-guide')?.allText()).not.toContain('已置顶');

      // 3c. 进入「焚化」模式：所有「荐」牌自动置顶至网格最前排（0..pinned-1），同组内保持原排序、总卡数不变且逐卡悬停显示具体原因
      const incBtn = root.findAll((el) => el.tagName === 'BUTTON' && el.textContent.startsWith('焚化 '))[0]!;
      incBtn.click();
      const incCards = root.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(incCards).toHaveLength(customDeck.length);
      const incRecTags = root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'));
      const incPinnedCount = incRecTags.length;
      expect(incPinnedCount).toBeGreaterThan(0);
      expect(incPinnedCount).toBe(domGuidance.recommendedCardIdsByMode.incinerate.length);
      // 校验同组内严格保持原相对顺序
      const incRecSet = new Set(domGuidance.recommendedCardIdsByMode.incinerate);
      const expectedIncOrder = [
        ...browseOrderIds.filter((id) => incRecSet.has(id)),
        ...browseOrderIds.filter((id) => !incRecSet.has(id)),
      ];
      expect(incCards.map((el) => el.dataset.cardId!)).toEqual(expectedIncOrder);
      // 全部荐牌位于前 incPinnedCount 个位置，后续卡片全部无荐标
      for (let i = 0; i < incCards.length; i++) {
        const cardEl = incCards[i]!;
        const hasRec = cardEl.classList.contains('is-craft-rec');
        expect(hasRec, `incinerate card index ${i} (${cardEl.dataset.cardId})`).toBe(
          i < incPinnedCount,
        );
        if (hasRec) {
          const expectedReason = domGuidance.recommendedCardReasonsByMode.incinerate[cardEl.dataset.cardId!]!;
          expect(cardEl.title).toContain(expectedReason);
          expect(cardEl.title).not.toContain('当前构筑推荐改造目标');
        }
      }
      // 原来排在末尾的 shadow 1 杂牌（c_s1）已被置顶到前排
      expect(
        incCards.slice(0, incPinnedCount).some((el) => el.dataset.cardId === 'c_s1'),
      ).toBe(true);
      expect(root.findByClass('iw-deck-craft-guide')?.allText()).toContain(
        `已置顶 ${incPinnedCount} 张「荐」目标`,
      );
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-copy-tag'))).toHaveLength(0);

      // 3d. 进入「拓印」模式：荐牌置顶 + 每张牌渲染 x/6 角标（3/6 与 6/6满）+ 满额卡禁选不挂荐标
      const dupBtn = root.findAll((el) => el.tagName === 'BUTTON' && el.textContent.startsWith('拓印 '))[0]!;
      dupBtn.click();
      const dupGrid = root.findByClass('iw-deck-grid');
      expect(dupGrid?.classList.contains('is-dup-mode')).toBe(true);
      const dupCards = root.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(dupCards).toHaveLength(customDeck.length);
      const dupRecTags = root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'));
      const dupPinnedCount = dupRecTags.length;
      expect(dupPinnedCount).toBeGreaterThan(0);
      expect(dupPinnedCount).toBe(domGuidance.recommendedCardIdsByMode.duplicate.length);
      expect(root.findByClass('iw-deck-craft-guide')?.allText()).toContain(
        `已置顶 ${dupPinnedCount} 张「荐」目标`,
      );

      for (let i = 0; i < dupCards.length; i++) {
        const cardEl = dupCards[i]!;
        const hasRec = cardEl.classList.contains('is-craft-rec');
        expect(hasRec, `duplicate card index ${i} (${cardEl.dataset.cardId})`).toBe(
          i < dupPinnedCount,
        );
        expect(cardEl.classList.contains('has-copy-tag')).toBe(true);
        const copyTags = cardEl.findAll((el) => el.classList.contains('iw-deck-card-copy-tag'));
        expect(copyTags).toHaveLength(1);
        if (hasRec) {
          const expectedReason = domGuidance.recommendedCardReasonsByMode.duplicate[cardEl.dataset.cardId!]!;
          expect(cardEl.title).toContain(expectedReason);
          expect(cardEl.title).not.toContain('当前构筑推荐改造目标');
        }
      }

      // 校验 3 份「霜 8」显示 3/6（无 is-capped），6 份「霜 9」显示 6/6满（有 is-capped 且禁选无荐标）
      const f8CardEl = dupCards.find((el) => el.dataset.cardId === 'c_f8_0')!;
      const f8CopyTag = f8CardEl.findByClass('iw-deck-card-copy-tag')!;
      expect(f8CopyTag.textContent).toBe('3/6');
      expect(f8CopyTag.classList.contains('is-capped')).toBe(false);

      const f9CardEl = dupCards.find((el) => el.dataset.cardId === 'c_f9_0')!;
      const f9CopyTag = f9CardEl.findByClass('iw-deck-card-copy-tag')!;
      expect(f9CopyTag.textContent).toBe('6/6满');
      expect(f9CopyTag.classList.contains('is-capped')).toBe(true);
      expect(f9CardEl.classList.contains('is-ineligible')).toBe(true);
      expect(f9CardEl.classList.contains('is-craft-rec')).toBe(false);

      // 切换「按点数」排序下仍保持荐牌置顶且总卡数不变
      const sortByRankBtn = root.findAll(
        (el) => el.classList.contains('iw-deck-sort-btn') && el.textContent === '按点数',
      )[0]!;
      sortByRankBtn.click();
      const dupRankCards = root.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(dupRankCards).toHaveLength(customDeck.length);
      for (let i = 0; i < dupRankCards.length; i++) {
        expect(dupRankCards[i]!.classList.contains('is-craft-rec')).toBe(i < dupPinnedCount);
      }

      // 退出拓印模式回到 browse：恢复原序、清除已置顶文案与 x/6 角标
      const cancelBtn = root.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '取消')[0]!;
      cancelBtn.click();
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-copy-tag'))).toHaveLength(0);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'))).toHaveLength(0);
      expect(root.findByClass('iw-deck-craft-guide')?.allText()).not.toContain('已置顶');

      // 3d.5 [R13 审计 P2-2 回归] 霜同素流在「按构筑」排序下点击「染墨」：
      // 含「荐」牌的 filler 组稳定前置至第 1 个 .iw-deck-group，第 1 张卡片即为 .is-craft-rec 的异色杂牌，
      // 零重复 DOM，且退出改牌后 core 组恢复首位
      const sortByBuildBtn = root.findAll(
        (el) => el.classList.contains('iw-deck-sort-btn') && el.textContent === '按构筑',
      )[0]!;
      sortByBuildBtn.click();
      const buildBrowseGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(buildBrowseGroups.map((g) => g.dataset.tier)).toEqual(['core', 'keep', 'filler']);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card'))).toHaveLength(
        customDeck.length,
      );

      const dyeBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('染墨 '),
      )[0]!;
      dyeBtn.click();
      const buildDyeGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(buildDyeGroups.map((g) => g.dataset.tier)).toEqual(['filler', 'core', 'keep']);
      expect(buildDyeGroups[0]!.allText()).not.toContain('优先点选');
      const buildDyeCards = root.findAll((el) => el.classList.contains('iw-deck-card'));
      expect(buildDyeCards).toHaveLength(customDeck.length);
      const firstBuildDyeGroupCards = buildDyeGroups[0]!.findAll((el) =>
        el.classList.contains('iw-deck-card'),
      );
      expect(firstBuildDyeGroupCards[0]!.classList.contains('is-craft-rec')).toBe(true);
      expect(firstBuildDyeGroupCards[0]!.dataset.element).not.toBe('frost');
      expect(firstBuildDyeGroupCards[0]!.findByClass('iw-deck-card-rec-tag')).not.toBeNull();
      const dyeRecCount = domGuidance.recommendedCardIdsByMode.dye.length;
      expect(dyeRecCount).toBeGreaterThan(0);
      expect(root.findByClass('iw-deck-craft-guide')?.allText()).toContain(
        `已置顶 ${dyeRecCount} 张「荐」目标`,
      );
      for (let i = 0; i < buildDyeCards.length; i++) {
        expect(buildDyeCards[i]!.classList.contains('is-craft-rec')).toBe(i < dyeRecCount);
      }

      // 退出染墨 -> core 组恢复首位、零荐标且总卡数不变
      const buildCancelBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent === '取消',
      )[0]!;
      buildCancelBtn.click();
      expect(
        root.findAll((el) => el.classList.contains('iw-deck-group')).map((g) => g.dataset.tier),
      ).toEqual(['core', 'keep', 'filler']);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card-rec-tag'))).toHaveLength(0);
      expect(root.findAll((el) => el.classList.contains('iw-deck-card'))).toHaveLength(
        customDeck.length,
      );

      // 多组同时含「荐」牌时稳定分区保序（keep + filler 均含染墨目标 -> keep -> filler -> core）
      const mixedRecDeck: Card[] = [
        ...Array.from({ length: 6 }, (_, i) => ({
          id: `m_f9_${i}`,
          element: 'frost' as const,
          rank: 9 as const,
          seal: 'none' as const,
        })),
        { id: 'm_f5', element: 'frost', rank: 5, seal: 'none' },
        { id: 'm_e10', element: 'ember', rank: 10, seal: 'cinnabar' },
        { id: 'm_e9', element: 'ember', rank: 9, seal: 'cinnabar' },
        { id: 'm_s2', element: 'shadow', rank: 2, seal: 'none' },
        { id: 'm_t3', element: 'thunder', rank: 3, seal: 'none' },
      ];
      const mixedRecPlayer: ShopPlayerSnapshot = { ...domPlayer, deck: mixedRecDeck };
      ui.update(domShopN2, mixedRecPlayer);
      expect(
        root.findAll((el) => el.classList.contains('iw-deck-group')).map((g) => g.dataset.tier),
      ).toEqual(['core', 'keep', 'filler']);
      const mixedDyeBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent.startsWith('染墨 '),
      )[0]!;
      mixedDyeBtn.click();
      const mixedDyeGroups = root.findAll((el) => el.classList.contains('iw-deck-group'));
      expect(mixedDyeGroups.map((g) => g.dataset.tier)).toEqual(['keep', 'filler', 'core']);
      const mixedKeepFirstCard = mixedDyeGroups[0]!.findAll((el) =>
        el.classList.contains('iw-deck-card'),
      )[0]!;
      expect(mixedKeepFirstCard.classList.contains('is-craft-rec')).toBe(true);
      expect(mixedKeepFirstCard.dataset.element).not.toBe('frost');
      expect(root.findAll((el) => el.classList.contains('iw-deck-card'))).toHaveLength(
        mixedRecDeck.length,
      );
      const mixedCancelBtn = root.findAll(
        (el) => el.tagName === 'BUTTON' && el.textContent === '取消',
      )[0]!;
      mixedCancelBtn.click();
      expect(
        root.findAll((el) => el.classList.contains('iw-deck-group')).map((g) => g.dataset.tier),
      ).toEqual(['core', 'keep', 'filler']);

      // 校验 DOM 全文本零英文枚举泄漏
      expect(root.allText()).not.toMatch(forbiddenEnRe);

      // 3e. ART §7 样式校验：新增规则 100% 实底不透明、零 vw/vh、零红橙
      const css = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(css).not.toMatch(/\d+(vw|vh)\b/i);
      for (const selRe of [
        /\.iw-deck-grid\.is-dup-mode\s*\{[^}]*\}/,
        /\.iw-deck-card\.has-copy-tag\s*\{[^}]*\}/,
        /\.iw-deck-card-copy-tag\s*\{[^}]*\}/,
        /\.iw-deck-card-copy-tag\.is-capped\s*\{[^}]*\}/,
      ]) {
        const rule = css.match(selRe)?.[0] ?? '';
        expect(rule.length, `missing CSS rule for ${selRe}`).toBeGreaterThan(0);
        expect(rule, `ART §7 solid opaque background required for ${selRe}`).not.toMatch(
          /rgba\(|hsla\(|backdrop-filter/i,
        );
        expect(rule, `ART §7 no red/orange for ${selRe}`).not.toMatch(
          /#C8412D|200,\s*65,\s*45|255,\s*60|red|orange/i,
        );
      }
    } finally {
      ui.destroy();
    }
  });

  it('[Q3-P1-1][Q3-P2-3][Q3-P2-4][Q3-P3-2] 继承满级统一禁买/排池 + 悬停真实实增 + maxHandSizeBeforeCast 牌数互斥 + 51/52 双选包预警', () => {
    const englishEnumRe =
      /\b(high_card|pair|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|pack_imperial_treasury|manual_high_hand)\b/i;

    // 1. [Q3-P1-1] 7 非子牌型 Lv.15 + 3 子牌型自身 Lv.1（均永久继承 Lv.15）：货架禁买 + 悬停预览全满
    const base = createInitialShopPlayer('frost_wanderer', 500);
    const sevenParentsMaxed: ShopPlayerSnapshot = {
      ...base,
      manualLevels: {
        high_card: 15,
        pair: 15,
        two_pair: 15,
        three_of_a_kind: 15,
        flush: 15,
        straight: 15,
        full_house: 15,
        four_of_a_kind: 1,
        straight_flush: 1,
        five_of_a_kind: 1,
      },
    };
    const highHandDef = MANUAL_PACK_CATALOG.find((p) => p.id === 'manual_high_hand')!;
    const highHandSlot = {
      slotIndex: 7,
      category: 'manual' as const,
      id: highHandDef.id,
      packId: highHandDef.id,
      packKind: highHandDef.kind,
      rarity: highHandDef.rarity,
      levelsPerPick: highHandDef.levelsPerPick,
      synergyTag: highHandDef.synergyTag,
      handType: 'flush' as const,
      manualName: highHandDef.name,
      name: highHandDef.name,
      basePrice: highHandDef.price,
      price: highHandDef.price,
      locked: false,
      sold: false,
      offerCount: highHandDef.offerCount,
      pickCount: highHandDef.pickCount,
      shortEffect: highHandDef.shortEffect,
    };
    const all7Shop = openNightShop(12, sevenParentsMaxed, [], new SeededRng('q3-vm-all7'));
    const all7ManualVm = buildShopShelfViewModels(all7Shop, sevenParentsMaxed)[7]!;
    expect(all7ManualVm.canBuy).toBe(false);
    expect(all7ManualVm.disabledReason).toBe('全部诀谱已满 Lv.15');

    const all7Hover = previewManualPackShelfHover(highHandSlot, sevenParentsMaxed, WICKS_BY_ID, 12)!;
    expect(all7Hover.eligibleHandTypes).toEqual([]);
    expect(all7Hover.priorityHandTypes).toEqual([]);
    expect(all7Hover.excludedHandTypes).toHaveLength(10);
    expect(all7Hover.bannerText).toContain('全部诀谱已满 Lv.15');

    // 影门 three_of_a_kind=15：四条/五条随三条一并从候选与亲和池排除
    const shadowParentMax: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        three_of_a_kind: 15,
        four_of_a_kind: 1,
        five_of_a_kind: 1,
      },
    };
    const shadowHover = previewManualPackShelfHover(highHandSlot, shadowParentMax, WICKS_BY_ID, 12)!;
    expect(shadowHover.eligibleHandTypes).not.toContain('three_of_a_kind');
    expect(shadowHover.eligibleHandTypes).not.toContain('four_of_a_kind');
    expect(shadowHover.eligibleHandTypes).not.toContain('five_of_a_kind');
    expect(shadowHover.priorityHandTypes).not.toContain('four_of_a_kind');
    expect(shadowHover.priorityHandTypes).not.toContain('five_of_a_kind');
    expect(shadowHover.excludedHandTypes).toContain('four_of_a_kind');
    expect(shadowHover.excludedHandTypes).toContain('five_of_a_kind');

    // 2. [Q3-P2-3] ShopUI 悬停 +2 秘籍卷轴时右栏按真实 effectiveGain 渲染，绝不伪装 Lv.10(承) +2 / Lv.15(承) +2
    type EvFn = (ev?: unknown) => void;
    class HoverDomEl {
      id = '';
      tagName: string;
      textContent = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      private _className = '';
      dataset: Record<string, string> = {};
      style: Record<string, unknown> = { display: '', setProperty: () => {} };
      children: HoverDomEl[] = [];
      parent: HoverDomEl | null = null;
      ownerDocument: HoverDomDoc;
      private listeners = new Map<string, EvFn[]>();
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const next = force ?? !set.has(c);
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };
      constructor(doc: HoverDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      appendChild(child: HoverDomEl): HoverDomEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: HoverDomEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: HoverDomEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: EvFn): void {
        const arr = this.listeners.get(type) ?? [];
        arr.push(fn);
        this.listeners.set(type, arr);
      }
      emit(type: string): void {
        for (const fn of this.listeners.get(type) ?? []) fn({ type });
      }
      findAll(pred: (el: HoverDomEl) => boolean): HoverDomEl[] {
        const res: HoverDomEl[] = [];
        if (pred(this)) res.push(this);
        for (const c of this.children) res.push(...c.findAll(pred));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class HoverDomDoc {
      defaultView = null;
      head: HoverDomEl;
      private byId = new Map<string, HoverDomEl>();
      constructor() {
        this.head = new HoverDomEl(this, 'head');
      }
      getElementById(id: string): HoverDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): HoverDomEl {
        const el = new HoverDomEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    const doc = new HoverDomDoc();
    const mountEl = new HoverDomEl(doc, 'div');
    const ui = new ShopUI();
    ui.mount(mountEl as unknown as HTMLElement);
    try {
      // 2a. 继承平台期：flush=10, straight_flush=1，悬停 +2 级大牌秘典 -> 显示 Lv.10(承)（未超继承），不伪装 +2
      const plateauPlayer: ShopPlayerSnapshot = {
        ...base,
        wicks: [
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
        manualLevels: { ...base.manualLevels, flush: 10, straight_flush: 1 },
      };
      const baseHoverShop = openNightShop(12, plateauPlayer, [], new SeededRng('q3-p2-3-shop'));
      const hoverShop: ShopState = {
        ...baseHoverShop,
        slots: baseHoverShop.slots.map((s, idx) => (idx === 7 ? highHandSlot : s)),
      };
      ui.update(hoverShop, plateauPlayer);
      const shelfCardsA = mountEl.findAll((el) => el.classList.contains('iw-shelf-card'));
      shelfCardsA[7]!.emit('mouseenter');
      const sfCellA = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'straight_flush',
      )[0]!;
      const sfLvA = sfCellA.findAll((el) => el.classList.contains('iw-manual-lv'))[0]!;
      expect(sfLvA.textContent).toBe('Lv.10(承)（未超继承）');
      expect(sfLvA.textContent).not.toContain('+2');
      expect(sfCellA.title).toContain('自身 Lv.1→3，未超继承 Lv.10 暂不增实分');
      expect(sfCellA.title).not.toMatch(englishEnumRe);

      // 2b. 部分突破：flush=10, straight_flush=9，悬停 +2 级 -> 实际增幅 +1 级（Lv.10→11），不伪装 +2
      const breakPlayer: ShopPlayerSnapshot = {
        ...plateauPlayer,
        manualLevels: { ...base.manualLevels, flush: 10, straight_flush: 9 },
      };
      ui.update(hoverShop, breakPlayer);
      const shelfCardsB = mountEl.findAll((el) => el.classList.contains('iw-shelf-card'));
      shelfCardsB[7]!.emit('mouseenter');
      const sfCellB = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'straight_flush',
      )[0]!;
      const sfLvB = sfCellB.findAll((el) => el.classList.contains('iw-manual-lv'))[0]!;
      expect(sfLvB.textContent).toBe('Lv.10(承) +1');
      expect(sfLvB.textContent).not.toContain('+2');

      // 2c. 永久继承满级：flush=15, straight_flush=1，悬停 +2 级 -> 不标 +2、不高亮为有效候选
      const permMaxPlayer: ShopPlayerSnapshot = {
        ...plateauPlayer,
        manualLevels: { ...base.manualLevels, flush: 15, straight_flush: 1 },
      };
      ui.update(hoverShop, permMaxPlayer);
      const shelfCardsC = mountEl.findAll((el) => el.classList.contains('iw-shelf-card'));
      shelfCardsC[7]!.emit('mouseenter');
      const sfCellC = mountEl.findAll(
        (el) => el.classList.contains('iw-manual-cell') && el.dataset.handType === 'straight_flush',
      )[0]!;
      const sfLvC = sfCellC.findAll((el) => el.classList.contains('iw-manual-lv'))[0]!;
      expect(sfLvC.textContent).toBe('Lv.15(承)');
      expect(sfLvC.textContent).not.toContain('+2');
      expect(sfCellC.classList.contains('is-manual-candidate')).toBe(false);
      expect(sfCellC.classList.contains('is-manual-priority')).toBe(false);
      expect(sfCellC.classList.contains('is-manual-excluded')).toBe(true);
    } finally {
      ui.destroy();
    }

    // 3. [Q3-P2-4] analyzeWickOrderOptimization：检测 maxHandSizeBeforeCast 与牌型最小牌数互斥
    // 3a. 无 4 张同素启用器时，5 张同素乘算灯芯 + 疾风符(maxHandSizeBeforeCast: 4) 不可同发 -> 返回 null
    const flushOnlyNoEnablerDef = {
      ...WICKS_BY_ID.wick_snow_bridge!,
      id: 'wick_test_flush5_mul',
      name: '五霜纯乘',
      ruleModifiers: undefined,
    };
    const straightOnlyMulDef = {
      ...WICKS_BY_ID.wick_snow_bridge!,
      id: 'wick_test_straight5_mul',
      name: '五顺纯乘',
      sect: 'thunder' as const,
      ruleModifiers: undefined,
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: { handTypes: ['straight' as const, 'straight_flush' as const] },
          mulMult: 1.5,
        },
      ],
    };
    const sfOnlyMulDef = {
      ...straightOnlyMulDef,
      id: 'wick_test_sf_only_mul',
      name: '同顺纯乘',
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: { handTypes: ['straight_flush' as const] },
          mulMult: 1.8,
        },
      ],
    };
    const fullHouseOnlyMulDef = {
      ...straightOnlyMulDef,
      id: 'wick_test_fh_mul',
      name: '葫芦纯乘',
      scoringRules: [
        {
          phase: 'on_score' as const,
          condition: { handTypes: ['full_house' as const, 'five_of_a_kind' as const] },
          mulMult: 1.6,
        },
      ],
    };
    const customWickCatalog = {
      ...WICKS_BY_ID,
      [flushOnlyNoEnablerDef.id]: flushOnlyNoEnablerDef,
      [straightOnlyMulDef.id]: straightOnlyMulDef,
      [sfOnlyMulDef.id]: sfOnlyMulDef,
      [fullHouseOnlyMulDef.id]: fullHouseOnlyMulDef,
    };

    expect(
      analyzeWickOrderOptimization(
        [
          { id: flushOnlyNoEnablerDef.id, sect: 'frost', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        ],
        customWickCatalog,
      ),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization(
        [
          { id: straightOnlyMulDef.id, sect: 'thunder', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        ],
        customWickCatalog,
      ),
    ).toBeNull();
    expect(
      analyzeWickOrderOptimization(
        [
          { id: fullHouseOnlyMulDef.id, sect: 'thunder', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        ],
        customWickCatalog,
      ),
    ).toBeNull();

    // 3b. 同顺纯乘 + 疾风符：单装断桥雪（flushMin=4, straightMin=5 -> 同顺仍需 5 张）仍互斥返回 null；
    //     同时装齐断桥雪 + 步雷诀（flushMin=4, straightMin=4 -> 同顺 4 张）方可同发！
    expect(
      analyzeWickOrderOptimization(
        [
          { id: sfOnlyMulDef.id, sect: 'frost', stacks: 0 },
          { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
          { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        ],
        {
          ...customWickCatalog,
          wick_snow_bridge: { ...WICKS_BY_ID.wick_snow_bridge!, scoringRules: [] },
        },
      ),
    ).toBeNull();
    const sfWithBothEnablersOpt = analyzeWickOrderOptimization(
      [
        { id: sfOnlyMulDef.id, sect: 'frost', stacks: 0 },
        { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      ],
      {
        ...customWickCatalog,
        wick_snow_bridge: { ...WICKS_BY_ID.wick_snow_bridge!, scoringRules: [] },
        wick_step_lightning: { ...WICKS_BY_ID.wick_step_lightning!, scoringRules: [] },
      },
    );
    expect(sfWithBothEnablersOpt).not.toBeNull();

    // 3c. 装上步雷诀（straightMinCards: 4）后，五顺纯乘 + 疾风符可在 4 张顺子同发并准确给出调序建议
    const straightWithEnablerOpt = analyzeWickOrderOptimization(
      [
        { id: straightOnlyMulDef.id, sect: 'thunder', stacks: 0 },
        { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
      ],
      {
        ...customWickCatalog,
        wick_step_lightning: { ...WICKS_BY_ID.wick_step_lightning!, scoringRules: [] },
      },
    );
    expect(straightWithEnablerOpt).not.toBeNull();

    // 3d. 真实 [断桥雪(自带 flushMinCards:4), 疾风符(maxHandSizeBeforeCast:4)] 在 4 张霜同素(施放前手牌=4)真实同发增伤
    const realSnowQuickWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
    ];
    const realSnowQuickOpt = analyzeWickOrderOptimization(realSnowQuickWicks, WICKS_BY_ID)!;
    expect(realSnowQuickOpt).not.toBeNull();
    const reorderedSnowQuick = applyWickOrderMoves(realSnowQuickWicks, realSnowQuickOpt.moves);
    expect(reorderedSnowQuick.map((w) => w.id)).toEqual(['wick_quick_draw', 'wick_snow_bridge']);
    const fourFrostCards: readonly Card[] = [
      { id: 'q3_f1', element: 'frost', rank: 2, seal: 'none' },
      { id: 'q3_f2', element: 'frost', rank: 4, seal: 'none' },
      { id: 'q3_f3', element: 'frost', rank: 7, seal: 'none' },
      { id: 'q3_f4', element: 'frost', rank: 9, seal: 'none' },
    ];
    const evalOpts = collectHandEvalOptions(realSnowQuickWicks, WICKS_BY_ID);
    const eval4 = evaluateHand(fourFrostCards, evalOpts);
    expect(eval4.handType).toBe('flush');
    const scoreBefore = scoreHand(eval4, {
      handStatsTable: HAND_BASE_STATS,
      wicks: realSnowQuickWicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng('q3-p2-4-before'),
    });
    const scoreAfter = scoreHand(eval4, {
      handStatsTable: HAND_BASE_STATS,
      wicks: reorderedSnowQuick,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      heldCards: [],
      rng: new SeededRng('q3-p2-4-after'),
    });
    expect(scoreAfter.finalScore).toBeGreaterThan(scoreBefore.finalScore);

    // 4. [Q3-P3-2] 牌库 51/52 时，双选符牌包（如墨阁珍藏匣 4 选 2）明确提示「牌库仅余 1 位，本包仅可选 1 张」
    const treasuryDef = CARD_PACK_CATALOG.find((p) => p.id === 'pack_imperial_treasury')!;
    const stdPackDef = CARD_PACK_CATALOG.find((p) => p.id === 'pack_standard')!;
    const makeDeckOfLength = (len: number): Card[] =>
      Array.from({ length: len }, (_, i) => ({
        id: `d51_${i}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[i % 4]!,
        rank: (((Math.floor(i / 4) % 10) + 1) as Card['rank']),
        seal: 'none' as const,
      }));
    const deck51Player: ShopPlayerSnapshot = { ...base, deck: makeDeckOfLength(51) };
    const deck50Player: ShopPlayerSnapshot = { ...base, deck: makeDeckOfLength(50) };
    const shopBase51 = openNightShop(14, deck51Player, [], new SeededRng('q3-p3-2-51'));
    const treasurySlot = {
      slotIndex: 6,
      category: 'card_pack' as const,
      id: treasuryDef.id,
      packId: treasuryDef.id,
      packKind: treasuryDef.kind,
      rarity: treasuryDef.rarity,
      guaranteedSeal: treasuryDef.guaranteedSeal,
      synergyTag: treasuryDef.synergyTag,
      name: treasuryDef.name,
      basePrice: treasuryDef.price,
      price: treasuryDef.price,
      locked: false,
      sold: false,
      offerCount: treasuryDef.offerCount,
      pickCount: treasuryDef.pickCount,
      shortEffect: treasuryDef.shortEffect,
    };
    const stdPackSlot = {
      ...treasurySlot,
      id: stdPackDef.id,
      packId: stdPackDef.id,
      packKind: stdPackDef.kind,
      rarity: stdPackDef.rarity,
      guaranteedSeal: stdPackDef.guaranteedSeal,
      synergyTag: stdPackDef.synergyTag,
      name: stdPackDef.name,
      basePrice: stdPackDef.price,
      price: stdPackDef.price,
      offerCount: stdPackDef.offerCount,
      pickCount: stdPackDef.pickCount,
      shortEffect: stdPackDef.shortEffect,
    };
    const shopWithTreasury: ShopState = {
      ...shopBase51,
      slots: shopBase51.slots.map((s, idx) => (idx === 6 ? treasurySlot : s)),
    };
    const shopWithStdPack: ShopState = {
      ...shopBase51,
      slots: shopBase51.slots.map((s, idx) => (idx === 6 ? stdPackSlot : s)),
    };
    const vm51Treasury = buildShopShelfViewModels(shopWithTreasury, deck51Player)[6]!;
    expect(vm51Treasury.canBuy).toBe(true);
    expect(vm51Treasury.fitReason).toContain('牌库仅余 1 位，本包仅可选 1 张');
    expect(vm51Treasury.cons).toContain('牌库仅余 1 位，本包仅可选 1 张');
    expect(vm51Treasury.fitReason).not.toMatch(englishEnumRe);

    const vm50Treasury = buildShopShelfViewModels(shopWithTreasury, deck50Player)[6]!;
    expect(vm50Treasury.fitReason).not.toContain('仅余 1 位');
    expect(vm50Treasury.cons).toEqual([]);

    const vm51Std = buildShopShelfViewModels(shopWithStdPack, deck51Player)[6]!;
    expect(vm51Std.fitReason).not.toContain('仅余 1 位');
    expect(vm51Std.cons).toEqual([]);
  });
});
