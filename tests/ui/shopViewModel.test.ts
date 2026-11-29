import { describe, expect, it } from 'vitest';
import {
  BASE_PLAYER_STATS,
  CARD_PACK_CATALOG,
  MANUAL_PACK_CATALOG,
  SHOP_ITEMS_BY_ID,
  WICKS,
  WICKS_BY_ID,
  applyStatModifiers,
  deriveWickSynergyTag,
} from '../../src/data';
import { SeededRng } from '../../src/sim/core/rng';
import type { Card, PlayerStats, WickState } from '../../src/sim/contracts';
import {
  buyShelfItem,
  createInitialShopPlayer,
  getCurrentRerollPrice,
  openNightShop,
} from '../../src/sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../../src/sim/shop/types';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  buildDeckOverviewViewModel,
  buildManualPackChoicesViewModel,
  buildOwnedItemsSummary,
  buildShopShelfViewModels,
  computeHyperbolicArmorReduction,
  computeWeaponSellRefund,
  computeWickSellRefund,
  formatElementCountSummary,
  formatPlayerStatsView,
  formatShopPhaseBadge,
  getDeckCardActionEligibility,
  previewItemPurchaseStats,
  previewWickPurchaseResonance,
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

    // 1. 普通构筑：无商灯加成，首刷付费
    const normalState = openNightShop(2, basePlayer, [], rng);
    shopUI.update(normalState, basePlayer);
    const pillNormal = root.findByClass('iw-interest-pill')!;
    expect(pillNormal.textContent).toBe('下夜利息 +2');
    const footerNormal = root.findByClass('iw-shop-footer-bar')!;
    const rerollBtnNormal = footerNormal.findAll((e) => e.tagName === 'BUTTON')[0]!;
    expect(rerollBtnNormal.textContent).toBe(
      `刷新货架 · ${getCurrentRerollPrice(normalState, basePlayer)} 墨`,
    );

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
    expect(pillPeddler.textContent).toBe('下夜利息 +0 · 商灯 +8');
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

    // 4. 无面伶 + 夜市商灯：同时展示失墨提示与商灯加成
    const facelessWithPeddler: ShopPlayerSnapshot = {
      ...createInitialShopPlayer('faceless_actor', 100),
      wicks: [{ id: 'wick_night_peddler', sect: 'misc', stacks: 0 }],
    };
    shopUI.update(normalState, facelessWithPeddler);
    const pillFaceless = root.findByClass('iw-interest-pill')!;
    expect(pillFaceless.textContent).toContain('无面伶失');
    expect(pillFaceless.textContent).toContain(' · 商灯 +8');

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

    // 1. 凡品（已持 2 件，无上限，流派 thunder/shadow 未命中）
    expect(models[0]!.rarity).toBe('common');
    expect(models[0]!.isLegendary).toBe(false);
    expect(models[0]!.accentColor).toBe('#7A8E96');
    expect(models[0]!.subtitle).toBe('凡品器物');
    expect(models[0]!.synergyTag).toBe('轻身走位');
    expect(models[0]!.synergyMatched).toBe(false);
    expect(models[0]!.ownedBadge).toBe('已持 ×2');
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
      beforeText: '12 张',
      afterText: '12 张（已顶）',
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
      levelsPerPick: 2,
      currentChips: 105,
      currentMult: 10,
      nextChips: 215,
      nextMult: 22,
      growthText: '+110 筹码 / +12 倍率（+2 级）',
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
    expect(peddlerPreview.detailNote).toBe('购后本夜剩余货架立刻享 85 折，且每夜多得 +8 墨滴');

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

    // 6. 全量 40 个灯芯巡检：绝不泄漏英文枚举，全部拥有中文触发阶段与协同标签
    expect(WICKS).toHaveLength(40);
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
});
