import { describe, expect, it } from 'vitest';
import { BASE_PLAYER_STATS } from '../../src/data';
import { SeededRng } from '../../src/sim/core/rng';
import type { Card, PlayerStats, WickState } from '../../src/sim/contracts';
import {
  createInitialShopPlayer,
  openNightShop,
} from '../../src/sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../../src/sim/shop/types';
import {
  buildDeckOverviewViewModel,
  buildShopShelfViewModels,
  computeHyperbolicArmorReduction,
  computeWeaponSellRefund,
  computeWickSellRefund,
  formatElementCountSummary,
  formatPlayerStatsView,
} from '../../src/ui/shopViewModel';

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
    expect(models[4]!.pros).toContain('+18 最大生命');
    expect(models[4]!.cons).toContain('-4% 移速');

    // 槽 5：墨滴不足提示差额
    expect(models[5]!.canAfford).toBe(false);
    expect(models[5]!.canBuy).toBe(false);
    expect(models[5]!.disabledReason).toContain('墨滴不足');

    // 槽 6：已售罄
    expect(models[6]!.canBuy).toBe(false);
    expect(models[6]!.disabledReason).toBe('已售罄');

    // 槽 7：诀谱副标题展示 Lv.1 → Lv.2
    expect(models[7]!.canBuy).toBe(true);
    expect(models[7]!.subtitle).toBe('对子 Lv.1 → Lv.2');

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
      drawSpeed: 3.0,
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
    expect(byKey.drawSpeed!.valueText).toBe('300% (顶)');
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
});
