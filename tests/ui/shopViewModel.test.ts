import { describe, expect, it } from 'vitest';
import { BASE_PLAYER_STATS } from '../../src/data';
import { SeededRng } from '../../src/sim/core/rng';
import type { Card, PlayerStats, WickState } from '../../src/sim/contracts';
import {
  createInitialShopPlayer,
  getCurrentRerollPrice,
  openNightShop,
} from '../../src/sim/shop/shopEngine';
import type { ShopPlayerSnapshot, ShopState } from '../../src/sim/shop/types';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  buildDeckOverviewViewModel,
  buildManualPackChoicesViewModel,
  buildShopShelfViewModels,
  computeHyperbolicArmorReduction,
  computeWeaponSellRefund,
  computeWickSellRefund,
  formatElementCountSummary,
  formatPlayerStatsView,
  getDeckCardActionEligibility,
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
    expect(models[4]!.pros).toContain('+24 最大生命');
    expect(models[4]!.cons).toContain('-4% 移速');

    // 槽 5：墨滴不足提示差额
    expect(models[5]!.canAfford).toBe(false);
    expect(models[5]!.canBuy).toBe(false);
    expect(models[5]!.disabledReason).toContain('墨滴不足');

    // 槽 6：已售罄
    expect(models[6]!.canBuy).toBe(false);
    expect(models[6]!.disabledReason).toBe('已售罄');

    // 槽 7：M2 秘籍卷轴 · 3 选 1 诀谱展示（精简 subtitle 不与 description 重复）
    expect(models[7]!.canBuy).toBe(true);
    expect(models[7]!.categoryLabel).toBe('秘籍卷轴 · 3 选 1 诀谱');
    expect(models[7]!.subtitle).toBe('3 选 1 诀谱（含 1 本亲和）');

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
});
