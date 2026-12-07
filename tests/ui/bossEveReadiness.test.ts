import { describe, expect, it } from 'vitest';
import { ELEMENT_META, FUSION_META, HAND_BASE_STATS, SECTS, WICKS_BY_ID } from '../../src/data';
import { evaluateHand, scoreHand, type WickDefinition } from '../../src/sim/cards';
import { WEAPON_DEFS } from '../../src/sim/combat';
import type { Card } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core/rng';
import { createDefaultMetaSave, createRunSessionSetup } from '../../src/sim/meta';
import {
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyTuneCardRank,
  createInitialShopPlayer,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  rerollShop,
  syncShopPriceMult,
  type ShopPlayerSnapshot,
  type ShopState,
} from '../../src/sim/shop';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  analyzeWickOrderOptimization,
  applyWickOrderMoves,
  estimateBossEveReadiness,
  estimateWickOrderGain,
  formatBossEvePackImpactBadge,
  formatPlayerStatsView,
  formatShopLampTierPill,
  getWickOrderMovedIndices,
  previewBossEveReadinessAction,
} from '../../src/ui/shopViewModel';
import { UI_STYLE_ELEMENT_ID } from '../../src/ui/styles';

class MockDomEl {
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
  children: MockDomEl[] = [];
  parent: MockDomEl | null = null;
  ownerDocument: MockDomDoc;
  style: Record<string, unknown> = { setProperty: () => undefined };
  private listeners = new Map<string, ((ev?: unknown) => void)[]>();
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

  constructor(doc: MockDomDoc, tag: string) {
    this.ownerDocument = doc;
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return this._className;
  }

  set className(v: string) {
    this._className = v;
  }

  appendChild(child: MockDomEl): MockDomEl {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: MockDomEl[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  replaceChildren(...nodes: MockDomEl[]): void {
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }

  addEventListener(type: string, handler: (ev?: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  dispatch(type: string, ev?: unknown): void {
    const list = this.listeners.get(type) ?? [];
    for (const fn of list) fn(ev);
  }

  findAll(pred: (el: MockDomEl) => boolean): MockDomEl[] {
    const res: MockDomEl[] = [];
    if (pred(this)) res.push(this);
    for (const c of this.children) res.push(...c.findAll(pred));
    return res;
  }

  findByClass(cls: string): MockDomEl | null {
    if (this.classList.contains(cls)) return this;
    for (const c of this.children) {
      const found = c.findByClass(cls);
      if (found) return found;
    }
    return null;
  }

  collectAllText(): string {
    const parts: string[] = [];
    if (this.textContent) parts.push(this.textContent);
    for (const c of this.children) parts.push(c.collectAllText());
    return parts.join(' ');
  }
}

class MockDomDoc {
  defaultView = null;
  head: MockDomEl;
  private byId = new Map<string, MockDomEl>();

  constructor() {
    this.head = new MockDomEl(this, 'head');
  }

  getElementById(id: string): MockDomEl | null {
    return this.byId.get(id) ?? null;
  }

  createElement(tag: string): MockDomEl {
    const el = new MockDomEl(this, tag);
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

describe('Boss 前夜（N6/N13/N19）高灯阶战力估测与夜市呈现', () => {
  it('createRunSessionSetup 透传 lampTier/bossHpMult 至 ShopConfig/ShopState，刷新与同步不丢失且对货架 RNG 零漂移', () => {
    const save = createDefaultMetaSave();
    const setupL1 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 1,
      seed: 'boss-ready-rng-lock',
      save,
    });
    expect(setupL1.shopConfig.lampTier).toBe(1);
    expect(setupL1.shopConfig.bossHpMult).toBeUndefined();

    const setupL7 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 7,
      seed: 'boss-ready-rng-lock',
      save,
    });
    expect(setupL7.shopConfig.lampTier).toBe(7);
    expect(setupL7.shopConfig.bossHpMult).toBe(1.4);

    const setupL10 = createRunSessionSetup({
      walkerId: 'lantern_bearer',
      lampTier: 10,
      seed: 'boss-ready-rng-lock',
      save,
    });
    expect(setupL10.shopConfig.lampTier).toBe(10);
    expect(setupL10.shopConfig.bossHpMult).toBe(1.55);

    // 对比带与不带 lampTier/bossHpMult：同一 RNG 生成的货架商品 100% 比特级一致（0 RNG 漂移）
    const player = { ...createInitialShopPlayer('lantern_bearer', 200) };
    const { lampTier: _lt, bossHpMult: _bh, ...cfgWithoutMeta } = setupL7.shopConfig;
    const shopWithMeta = openNightShop(6, player, [], new SeededRng('same-seed'), setupL7.shopConfig);
    const shopWithoutMeta = openNightShop(6, player, [], new SeededRng('same-seed'), cfgWithoutMeta);
    expect(shopWithMeta.slots).toEqual(shopWithoutMeta.slots);
    expect(shopWithMeta.lampTier).toBe(7);
    expect(shopWithMeta.bossHpMult).toBe(1.4);

    // reroll 与 syncShopPriceMult 后持续保留 lampTier/bossHpMult
    const rerolled = rerollShop(shopWithMeta, player, new SeededRng('reroll-seed'));
    expect(rerolled.ok).toBe(true);
    expect(rerolled.state.lampTier).toBe(7);
    expect(rerolled.state.bossHpMult).toBe(1.4);

    const synced = syncShopPriceMult(rerolled.state, player);
    expect(synced.lampTier).toBe(7);
    expect(synced.bossHpMult).toBe(1.4);
  });

  it('仅在 Boss 前夜（N6 / N13 / N19）返回估测结果，常规夜返回 null；精准对齐三大首领血线与灯阶 1/7/10 倍率', () => {
    const player = createInitialShopPlayer('lantern_bearer', 120);
    for (const nonBossEve of [1, 2, 5, 7, 10, 12, 14, 18, 20]) {
      expect(estimateBossEveReadiness({ night: nonBossEve }, player)).toBeNull();
    }

    const n6L1 = estimateBossEveReadiness({ night: 6, lampTier: 1 }, player)!;
    const n6L7 = estimateBossEveReadiness({ night: 6, lampTier: 7 }, player)!;
    const n6L10 = estimateBossEveReadiness({ night: 6, lampTier: 10 }, player)!;
    expect(n6L1.bossNight).toBe(7);
    expect(n6L1.bossName).toBe('纸面判官');
    expect(n6L1.bossMaxHp).toBe(13_500);
    expect(n6L7.bossMaxHp).toBe(18_900);
    expect(n6L10.bossMaxHp).toBe(20_925);

    const n13L1 = estimateBossEveReadiness({ night: 13, lampTier: 1 }, player)!;
    const n13L7 = estimateBossEveReadiness({ night: 13, lampTier: 7 }, player)!;
    const n13L10 = estimateBossEveReadiness({ night: 13, lampTier: 10 }, player)!;
    expect(n13L1.bossName).toBe('千灯阁');
    expect(n13L1.bossMaxHp).toBe(80_000);
    expect(n13L7.bossMaxHp).toBe(112_000);
    expect(n13L10.bossMaxHp).toBe(124_000);

    const n19L1 = estimateBossEveReadiness({ night: 19, lampTier: 1 }, player)!;
    const n19L7 = estimateBossEveReadiness({ night: 19, lampTier: 7 }, player)!;
    const n19L10 = estimateBossEveReadiness({ night: 19, lampTier: 10 }, player)!;
    expect(n19L1.bossName).toBe('墨海之主');
    expect(n19L1.bossMaxHp).toBe(600_000);
    expect(n19L7.bossMaxHp).toBe(840_000);
    expect(n19L10.bossMaxHp).toBe(930_000);
  });

  it('战力估测具备完全确定性、购强严格单调递增、高灯阶下探压线，且严格遵守 35% 首领单发扣血上限', () => {
    const base = createInitialShopPlayer('frost_wanderer', 200);

    // 1. 裸配进第 6 夜夜市必然判定火力不足
    const nakedA = estimateBossEveReadiness({ night: 6, lampTier: 1 }, base)!;
    const nakedB = estimateBossEveReadiness({ night: 6, lampTier: 1 }, base)!;
    expect(nakedA).toEqual(nakedB);
    expect(nakedA.tier).toBe('underpowered');
    expect(nakedA.tierLabel).toBe('火力不足');

    // 2. 成型构筑（3 霜灯芯 + 升阶诀谱 + T2/T3 兵刃）：在灯阶 1 胜算充裕，同一套牌在灯阶 10 明显吃紧/降档
    const solidN6: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'talisman_dart', tier: 2, cooldownRemaining: 0 },
        { id: 'ink_bolt', tier: 2, cooldownRemaining: 0 },
        { id: 'brush_edge', tier: 2, cooldownRemaining: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        pair: 3,
        two_pair: 3,
        flush: 3,
      },
      stats: {
        ...base.stats,
        damagePct: 1.25,
        armor: 6,
      },
    };
    const solidL1 = estimateBossEveReadiness({ night: 6, lampTier: 1 }, solidN6)!;
    const solidL10 = estimateBossEveReadiness(
      { night: 6, lampTier: 10 },
      { ...solidN6, stats: { ...solidN6.stats, maxHp: 85, handLimit: 7 } },
    )!;
    expect(solidL1.typicalSpellDamage).toBeGreaterThan(nakedA.typicalSpellDamage);
    expect(solidL1.damageRatio).toBeGreaterThan(solidL10.damageRatio);
    expect(['abundant', 'viable']).toContain(solidL1.tier);

    // 3. 顺位未优化（×倍灯芯放左、+倍灯芯放右）触发「一键优化」建议，且调至正确顺位后单发不下降
    const misordered: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 }, // ×1.42 (on_score)
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 }, // +12倍 (on_score)
      ],
    };
    const ordered: ShopPlayerSnapshot = {
      ...misordered,
      wicks: [misordered.wicks[1]!, misordered.wicks[0]!],
    };
    const estBadOrder = estimateBossEveReadiness({ night: 6, lampTier: 7 }, misordered)!;
    const estGoodOrder = estimateBossEveReadiness({ night: 6, lampTier: 7 }, ordered)!;
    expect(estBadOrder.adviceText).toContain('一键优化');
    expect(estGoodOrder.typicalSpellDamage).toBeGreaterThanOrEqual(estBadOrder.typicalSpellDamage);

    // 4. 极胡终夜构筑单发严格受 35% 首领扣血硬上限封顶（绝不虚报一发秒 Boss）
    const godN19: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
        { id: 'wick_glaze_gourd', sect: 'frost', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        pair: 12,
        two_pair: 12,
        three_of_a_kind: 12,
        flush: 12,
        full_house: 12,
      },
      stats: { ...base.stats, damagePct: 4.5, critChance: 0.9 },
    };
    const godEst = estimateBossEveReadiness({ night: 19, lampTier: 1 }, godN19)!;
    expect(godEst.typicalSpellDamage).toBeLessThanOrEqual(godEst.bossSingleCastCap);
    expect(godEst.estimatedCastsToKill).toBeGreaterThanOrEqual(3);
  });

  it('兼容阵图师专属灯芯、空牌库/零武器/非有限属性防崩，且纯中文零英文枚举泄漏', () => {
    const fmBase = createInitialShopPlayer('formation_master', 150);
    const fmWithWicks: ShopPlayerSnapshot = {
      ...fmBase,
      wicks: [
        { id: 'wick_array_stake', sect: 'misc', stacks: 0 },
        { id: 'wick_trigram_core', sect: 'misc', stacks: 0 },
        { id: 'wick_bagua_lantern', sect: 'misc', stacks: 8 },
      ],
    };
    const fmEst = estimateBossEveReadiness({ night: 13, lampTier: 7 }, fmWithWicks, WICKS_BY_ID)!;
    expect(Number.isFinite(fmEst.typicalSpellDamage)).toBe(true);
    expect(fmEst.typicalSpellDamage).toBeGreaterThan(0);

    // 空牌库 + 无武器 + NaN 极端异常防御
    const brokenPlayer: ShopPlayerSnapshot = {
      ...fmBase,
      deck: [],
      weapons: [],
      wicks: [],
      stats: {
        ...fmBase.stats,
        maxHp: Number.NaN,
        armor: Number.POSITIVE_INFINITY,
        damagePct: Number.NaN,
        drawSpeed: 0,
      },
    };
    const brokenEst = estimateBossEveReadiness({ night: 6, lampTier: 10 }, brokenPlayer)!;
    expect(brokenEst.tier).toBe('underpowered');
    expect(brokenEst.typicalSpellDamage).toBe(0);
    expect(Number.isFinite(brokenEst.damageRatio)).toBe(true);
    expect(Number.isFinite(brokenEst.survivableHits)).toBe(true);

    const englishEnumRe =
      /\b(abundant|viable|tight|underpowered|high_card|two_pair|three_of_a_kind|flush|straight|full_house|four_of_a_kind|straight_flush|five_of_a_kind|formation_master|lantern_bearer|common|uncommon|rare|legendary)\b/i;
    for (const est of [fmEst, brokenEst]) {
      const visible = [
        est.bossName,
        est.tierLabel,
        est.summaryText,
        est.adviceText,
        est.tooltipText,
        est.typicalHandName,
        est.offensePillText,
        est.defensePillText,
      ].join(' ');
      expect(visible).not.toMatch(englishEnumRe);
    }

    // formatShopLampTierPill：灯阶 1 返回 null，灯阶 7/10 标高灯
    expect(formatShopLampTierPill(undefined)).toBeNull();
    expect(formatShopLampTierPill(1)).toBeNull();
    expect(formatShopLampTierPill(3)).toMatchObject({ label: '灯阶 3', isHighLamp: false });
    expect(formatShopLampTierPill(7)).toMatchObject({ label: '灯阶 7', isHighLamp: true });
    expect(formatShopLampTierPill(10)!.title).toContain('首领血量 ×1.55');
  });

  it('ShopUI 在 Boss 前夜渲染高灯阶胶囊与实时估测条，随构筑增强即时重算，常规夜自动隐藏且严守 ART §7', () => {
    const doc = new MockDomDoc();
    const root = new MockDomEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('.iw-boss-readiness-strip');
      expect(styleEl.textContent).toContain('.iw-lamp-tier-pill.is-high');

      const rng = new SeededRng('boss-ready-shop-ui');
      const weakPlayer = createInitialShopPlayer('lantern_bearer', 200);

      // 1. 常规夜（第 5 夜）：估测条隐藏
      const n5State: ShopState = {
        ...openNightShop(5, weakPlayer, [], rng, { lampTier: 7, bossHpMult: 1.4 }),
      };
      shopUI.update(n5State, weakPlayer, { showFirstShopGuide: false });
      const stripN5 = root.findByClass('iw-boss-readiness-strip')!;
      expect(stripN5.style.display).toBe('none');
      const lampPillN5 = root.findByClass('iw-lamp-tier-pill')!;
      expect(lampPillN5.textContent).toBe('灯阶 7');
      expect(lampPillN5.classList.contains('is-high')).toBe(true);

      // 2. 第 6 夜（纸面判官前夜 · 灯阶 7）：估测条显身并显示「火力不足」
      const n6State = openNightShop(6, weakPlayer, [], rng, { lampTier: 7, bossHpMult: 1.4 });
      shopUI.update(n6State, weakPlayer, { showFirstShopGuide: false });
      const stripWeak = root.findByClass('iw-boss-readiness-strip')!;
      expect(stripWeak.style.display).toBe('flex');
      expect(stripWeak.classList.contains('is-underpowered')).toBe(true);
      expect(stripWeak.collectAllText()).toContain('火力不足');
      expect(stripWeak.collectAllText()).toContain('纸面判官');
      expect(stripWeak.collectAllText()).toContain('灯阶 7');

      // 3. 玩家在同夜市买齐灯芯与高阶兵刃并升级诀谱后，估测条实时跃升至「胜算充裕 / 可堪一战」
      const buffedPlayer: ShopPlayerSnapshot = {
        ...weakPlayer,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
        ],
        weapons: [
          { id: 'talisman_dart', tier: 3, cooldownRemaining: 0 },
          { id: 'ink_bolt', tier: 3, cooldownRemaining: 0 },
        ],
        manualLevels: { ...weakPlayer.manualLevels, pair: 4, two_pair: 4, flush: 4 },
        stats: { ...weakPlayer.stats, damagePct: 1.5, armor: 10, maxHp: 130 },
      };
      shopUI.update(n6State, buffedPlayer, { showFirstShopGuide: false });
      const stripBuffed = root.findByClass('iw-boss-readiness-strip')!;
      expect(stripBuffed.style.display).toBe('flex');
      expect(stripBuffed.classList.contains('is-underpowered')).toBe(false);
      expect(
        stripBuffed.classList.contains('is-abundant') || stripBuffed.classList.contains('is-viable'),
      ).toBe(true);
      expect(stripBuffed.collectAllText()).toMatch(/胜算充裕|可堪一战/);
      expect(stripBuffed.title).toContain('18,900');
    } finally {
      shopUI.destroy();
    }
  });

  it('R1 回归：门派共鸣（sectCatalog）、5 影超暴击与封顶、drawSpeed=2.0 硬上限、阵图师 0.45/0.72 单次引阵与同元素顺子扫描全部对齐 CombatSim', () => {
    const base = createInitialShopPlayer('lantern_bearer', 120);

    // 1. P1 #1：激活 3 霜门派共鸣（sectCatalog: SECTS）较无共鸣同规则占位灯芯单发显著抬升
    const frostDeck = base.deck.filter((c) => c.element === 'frost');
    const dummyWickCatalog = {
      ...WICKS_BY_ID,
      test_dummy_frost_a: {
        ...WICKS_BY_ID.wick_winter_ink!,
        id: 'test_dummy_frost_a',
        sect: 'frost' as const,
        scoringRules: [],
      },
      test_dummy_frost_b: {
        ...WICKS_BY_ID.wick_winter_ink!,
        id: 'test_dummy_frost_b',
        sect: 'frost' as const,
        scoringRules: [],
      },
      test_dummy_frost_c: {
        ...WICKS_BY_ID.wick_winter_ink!,
        id: 'test_dummy_frost_c',
        sect: 'frost' as const,
        scoringRules: [],
      },
    };
    const noSectEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      { ...base, deck: frostDeck, wicks: [] },
      dummyWickCatalog,
    )!;
    const threeFrostSectEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      {
        ...base,
        deck: frostDeck,
        wicks: [
          { id: 'test_dummy_frost_a', sect: 'frost', stacks: 0 },
          { id: 'test_dummy_frost_b', sect: 'frost', stacks: 0 },
          { id: 'test_dummy_frost_c', sect: 'frost', stacks: 0 },
        ],
      },
      dummyWickCatalog,
    )!;
    // 3 霜「寒江冰裂」应直接带来显著共鸣乘区增益（证明 sectCatalog: SECTS 已真实生效）
    expect(threeFrostSectEst.typicalSpellDamage).toBeGreaterThan(noSectEst.typicalSpellDamage * 1.8);

    // 2. P1 #1 + #2：5 影超暴击基石生效，且溢出暴击率受 CombatSim 1.0 上限封顶
    const shadowDeck = base.deck.filter((c) => c.element === 'shadow');
    const fiveShadowWicks = [
      { id: 'wick_ghost_needle', sect: 'shadow' as const, stacks: 0 },
      { id: 'wick_night_walker', sect: 'shadow' as const, stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow' as const, stacks: 0 },
      { id: 'wick_shadow_reaper', sect: 'shadow' as const, stacks: 0 },
      { id: 'wick_soul_lantern', sect: 'shadow' as const, stacks: 0 },
    ];
    const shadowLowCrit = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      {
        ...base,
        deck: shadowDeck,
        wicks: fiveShadowWicks,
        stats: { ...base.stats, critChance: 0.2 },
      },
    )!;
    const shadowOvercrit = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      {
        ...base,
        deck: shadowDeck,
        wicks: fiveShadowWicks,
        stats: { ...base.stats, critChance: 1.0 },
      },
    )!;
    const shadowOverCapCrit = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      {
        ...base,
        deck: shadowDeck,
        wicks: fiveShadowWicks,
        stats: { ...base.stats, critChance: 5.0 },
      },
    )!;
    expect(shadowOvercrit.typicalSpellDamage).toBeGreaterThan(shadowLowCrit.typicalSpellDamage);
    expect(shadowOverCapCrit.typicalSpellDamage).toBe(shadowOvercrit.typicalSpellDamage);

    // 3. P1 #2：有效 drawSpeed 严格按 CombatSim MAX_EFFECTIVE_DRAW_SPEED = 2.0 封顶
    const drawAtCap = estimateBossEveReadiness(
      { night: 13, lampTier: 7 },
      { ...base, stats: { ...base.stats, drawSpeed: 2.0 } },
    )!;
    const drawAboveCap = estimateBossEveReadiness(
      { night: 13, lampTier: 7 },
      { ...base, stats: { ...base.stats, drawSpeed: 3.8 } },
    )!;
    expect(drawAboveCap.estimatedSpellWindowDamage).toBe(drawAtCap.estimatedSpellWindowDamage);
    expect(drawAboveCap.damageRatio).toBe(drawAtCap.damageRatio);

    // 4. P1 #2：阵图师单次施法引阵按 0.45 / 0.72 + formationDetonateBonusMult（不随 retrigger 复乘）精确提升
    const fmPlayer = createInitialShopPlayer('formation_master', 120);
    const detOnlyCatalog = {
      ...WICKS_BY_ID,
      test_det_bonus_only: {
        ...WICKS_BY_ID.wick_trigram_core!,
        id: 'test_det_bonus_only',
        scoringRules: [
          {
            phase: 'on_score' as const,
            condition: { excludeHandTypes: ['high_card' as const], minFormationNodes: 3 },
            spellModifier: { formationDetonateBonusMult: 0.18 },
          },
        ],
      },
    };
    const fmNoBonus = estimateBossEveReadiness(
      { night: 13, lampTier: 1 },
      { ...fmPlayer, wicks: [] },
      detOnlyCatalog,
    )!;
    const fmWithDetBonus = estimateBossEveReadiness(
      { night: 13, lampTier: 1 },
      { ...fmPlayer, wicks: [{ id: 'test_det_bonus_only', sect: 'misc', stacks: 0 }] },
      detOnlyCatalog,
    )!;
    // 一半抽样为 3 桩（增幅 (1+0.72+0.18)/(1+0.72) ≈ 1.1047），总体应稳定高出 ~5%
    expect(fmWithDetBonus.typicalSpellDamage).toBeGreaterThan(fmNoBonus.typicalSpellDamage * 1.03);
    expect(fmWithDetBonus.typicalSpellDamage).toBeLessThan(fmNoBonus.typicalSpellDamage * 1.12);

    // 5. P2 #1：含同点数异色干扰牌时，同元素顺子专用扫描准确选出「同元素顺子」而非普通顺子
    const sfWithDupDeck = [
      { id: 'e9_decoy', element: 'ember' as const, rank: 9, seal: 'none' as const },
      { id: 'f5', element: 'frost' as const, rank: 5, seal: 'none' as const },
      { id: 'f6', element: 'frost' as const, rank: 6, seal: 'none' as const },
      { id: 'f7', element: 'frost' as const, rank: 7, seal: 'none' as const },
      { id: 'f8', element: 'frost' as const, rank: 8, seal: 'none' as const },
      { id: 'f9', element: 'frost' as const, rank: 9, seal: 'none' as const },
    ];
    const sfEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      { ...base, deck: sfWithDupDeck, stats: { ...base.stats, handLimit: 6 } },
    )!;
    expect(sfEst.typicalHandName).toBe('同元素顺子');
  });

  it('previewBossEveReadinessAction 精准预测购灯芯/合成兵刃/购器物（保高灯减益不洗白）/卖灯芯/卖兵刃的战力增减，非法操作返回 null', () => {
    const save = createDefaultMetaSave();
    const setupL7 = createRunSessionSetup({
      walkerId: 'frost_wanderer',
      lampTier: 7,
      seed: 'boss-hover-delta-l7',
      save,
      unlockAllOverride: true,
    });
    const basePlayer: ShopPlayerSnapshot = {
      ...setupL7.initialPlayer,
      inkDrops: 120,
      ownedItemIds: [],
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      ],
      weapons: [
        { id: 'ink_bolt', tier: 2, cooldownRemaining: 0 },
        { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
      ],
    };
    const n6State = { night: 6, lampTier: 7, bossHpMult: 1.4 };

    // 1. 常规夜返回 null
    expect(
      previewBossEveReadinessAction(
        { night: 5, lampTier: 7, bossHpMult: 1.4 },
        basePlayer,
        { kind: 'buy_item', itemId: 'heavy_inkstone', price: 24 },
      ),
    ).toBeNull();

    // 2. 购入第 3 枚霜灯芯「冰裂」激活 3 霜共鸣：单发与火力严格上升
    const buyIceCrack = previewBossEveReadinessAction(n6State, basePlayer, {
      kind: 'buy_wick',
      slot: {
        wickId: 'wick_ice_crack',
        name: '冰裂',
        sect: 'frost',
        isTwin: false,
        price: 22,
      },
    })!;
    expect(buyIceCrack).not.toBeNull();
    expect(buyIceCrack.tone).toBe('upgrade');
    expect(buyIceCrack.spellDamageDelta).toBeGreaterThan(0);
    expect(buyIceCrack.offensePctDelta).toBeGreaterThan(0);
    expect(buyIceCrack.detailText).toContain('预览购入「冰裂」');

    // 3. 5 槽已满 / 重复灯芯 返回 null，不误报虚构第 6 槽
    const fullWicksPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      wicks: [
        ...basePlayer.wicks,
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
      ],
    };
    expect(
      previewBossEveReadinessAction(n6State, fullWicksPlayer, {
        kind: 'buy_wick',
        slot: {
          wickId: 'wick_remnant_ember',
          name: '余烬',
          sect: 'ember',
          isTwin: false,
          price: 16,
        },
      }),
    ).toBeNull();

    // 4. 购入同名 T2「墨弹」合成 T3：精确显示「预览合成 T3「墨弹」」且兵刃窗口伤严格上升
    const mergeWeapon = previewBossEveReadinessAction(n6State, basePlayer, {
      kind: 'buy_weapon',
      slot: {
        weaponId: 'ink_bolt',
        tier: 2,
        name: '墨弹',
        price: 28,
      },
    })!;
    expect(mergeWeapon.actionLabel).toBe('预览合成 T3「墨弹」');
    expect(mergeWeapon.weaponWindowDamageDelta).toBeGreaterThan(0);
    expect(mergeWeapon.tone).toBe('upgrade');

    // 5. 购入「端溪镇纸」(+6 护甲 +20% 伤害)：严格保留灯阶 4 maxHp -15% 不洗白，且承伤与火力双升
    const buyPaperweight = previewBossEveReadinessAction(n6State, basePlayer, {
      kind: 'buy_item',
      itemId: 'heavy_inkstone',
      price: 24,
    })!;
    expect(buyPaperweight.tone).toBe('upgrade');
    expect(buyPaperweight.survivableHitsDelta).toBeGreaterThan(0);
    expect(buyPaperweight.offensePctDelta).toBeGreaterThan(0);
    expect(buyPaperweight.defensePillText).toContain('承伤');

    // 6. 出售核心灯芯 / 兵刃给出 downgrade 预警；仅剩 1 把兵刃不可出售返回 null
    const sellWick = previewBossEveReadinessAction(n6State, fullWicksPlayer, {
      kind: 'sell_wick',
      slotIndex: 4, // wick_boss_shears (Boss 夜 ×1.45)
    })!;
    expect(sellWick.tone).toBe('downgrade');
    expect(sellWick.offensePctDelta).toBeLessThan(0);
    expect(sellWick.detailText).toContain('⚠ 预览出售「剪灯煞」');

    const oneWeaponPlayer: ShopPlayerSnapshot = {
      ...basePlayer,
      weapons: [{ id: 'ink_bolt', tier: 2, cooldownRemaining: 0 }],
    };
    expect(
      previewBossEveReadinessAction(n6State, oneWeaponPlayer, { kind: 'sell_weapon', slotIndex: 0 }),
    ).toBeNull();

    // 纯中文零英文枚举泄漏
    const englishEnumRe = /\b(upgrade|downgrade|neutral|abundant|viable|tight|underpowered|buy_wick|sell_wick|buy_weapon|sell_weapon|buy_item)\b/i;
    for (const p of [buyIceCrack, mergeWeapon, buyPaperweight, sellWick]) {
      const visible = `${p.actionLabel} ${p.badgeText} ${p.offensePillText} ${p.defensePillText} ${p.detailText}`;
      expect(visible).not.toMatch(englishEnumRe);
    }
  });

  it('ShopUI 悬停货架器物/右侧卖出按钮即时驱动 Boss 估测条增减预览并移出复原，且 WickBar 叠层角标已置槽顶防遮字', () => {
    const doc = new MockDomDoc();
    const root = new MockDomEl(doc, 'div');
    const shopUI = new ShopUI({ onSellWick: () => {}, onSellWeapon: () => {} });
    shopUI.mount(root as unknown as HTMLElement);

    try {
      const styleEl = doc.getElementById(UI_STYLE_ELEMENT_ID)!;
      expect(styleEl.textContent).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleEl.textContent).toContain('.iw-boss-readiness-strip.is-preview-active');
      expect(styleEl.textContent).toContain('.iw-boss-ready-pill.is-delta-up');
      expect(styleEl.textContent).toContain('.iw-boss-ready-pill.is-delta-down');
      // 校验叠层角标已迁至槽顶居中（不再写死 bottom: 20px 遮挡灯芯名称）
      const stackRuleMatch = styleEl.textContent.match(/\.iw-wick-stack-badge\s*\{[^}]+\}/);
      expect(stackRuleMatch).not.toBeNull();
      expect(stackRuleMatch![0]).toContain('top: -7px;');
      expect(stackRuleMatch![0]).toContain('left: 50%;');
      expect(stackRuleMatch![0]).not.toContain('bottom: 20px');

      const rng = new SeededRng('boss-hover-dom-test');
      const basePlayer = createInitialShopPlayer('frost_wanderer', 180);
      const player: ShopPlayerSnapshot = {
        ...basePlayer,
        ownedItemIds: [],
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
        ],
        weapons: [
          { id: 'ink_bolt', tier: 2, cooldownRemaining: 0 },
          { id: 'talisman_dart', tier: 1, cooldownRemaining: 0 },
        ],
      };
      const opened = openNightShop(6, player, [], rng, { lampTier: 7, bossHpMult: 1.4 });
      const customSlots = opened.slots.slice();
      customSlots[4] = {
        slotIndex: 4,
        category: 'item',
        id: 'heavy_inkstone',
        itemId: 'heavy_inkstone',
        rarity: 'uncommon',
        name: '端溪镇纸',
        basePrice: 24,
        price: 24,
        locked: false,
        sold: false,
        shortEffect: '+6 护甲 +20% 伤害 -10% 移速',
      };
      const state: ShopState = { ...opened, slots: customSlots };
      shopUI.update(state, player, { showFirstShopGuide: false });

      const strip = root.findByClass('iw-boss-readiness-strip')!;
      const baseText = strip.collectAllText();
      expect(strip.classList.contains('is-preview-active')).toBe(false);
      expect(baseText).toContain('备战建议');

      // 1. 悬停货架「端溪镇纸」：估测条即时切换为「购前预览」并显示承伤与火力提升
      const itemCard = root
        .findAll((e) => e.classList.contains('iw-shelf-card'))
        .find((e) => e.collectAllText().includes('端溪镇纸'))!;
      itemCard.dispatch('mouseenter');
      expect(strip.classList.contains('is-preview-active')).toBe(true);
      expect(strip.classList.contains('is-preview-upgrade')).toBe(true);
      expect(strip.collectAllText()).toContain('购前预览');
      expect(strip.collectAllText()).toContain('预览购入「端溪镇纸」');
      expect(strip.collectAllText()).toContain('→');

      // 移出后精准恢复基态
      itemCard.dispatch('mouseleave');
      expect(strip.classList.contains('is-preview-active')).toBe(false);
      expect(strip.collectAllText()).toBe(baseText);

      // 2. 悬停右侧「#2 剪灯煞 · 卖出」按钮：切换为「售前预览」并显示降档预警
      const sellBtn = root
        .findAll((e) => e.tagName === 'BUTTON')
        .find((e) => e.textContent.includes('剪灯煞') && e.textContent.includes('卖出'))!;
      sellBtn.dispatch('mouseenter');
      expect(strip.classList.contains('is-preview-active')).toBe(true);
      expect(strip.classList.contains('is-preview-downgrade')).toBe(true);
      expect(strip.collectAllText()).toContain('售前预览');
      expect(strip.collectAllText()).toContain('⚠ 预览出售「剪灯煞」');

      sellBtn.dispatch('mouseleave');
      expect(strip.classList.contains('is-preview-active')).toBe(false);
      expect(strip.collectAllText()).toBe(baseText);
    } finally {
      shopUI.destroy();
    }
  });

  it('R1 回归：35% 封顶构筑购/售摸牌提速灯芯准确展示法术窗口变动绝不自相矛盾，且降档器物严格判 downgrade', () => {
    const base = createInitialShopPlayer('frost_wanderer', 180);
    const frostDeck = base.deck.filter((c) => c.element === 'frost');
    // 1. 构造单发已稳稳触及 N7 首领 35% 硬上限（4,725）的极胡构筑 + 自定义纯摸牌提速灯芯（drawIntervalMult: 0.65）
    const speedWickCatalog = {
      ...WICKS_BY_ID,
      test_draw_tempo_wick: {
        ...WICKS_BY_ID.wick_night_peddler!,
        id: 'test_draw_tempo_wick',
        name: '疾墨签',
        sect: 'misc' as const,
        scoringRules: [],
        eventHooks: [],
        ruleModifiers: { drawIntervalMult: 0.65 },
      },
    };
    const cappedPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: frostDeck,
      weapons: [],
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 8, straight_flush: 8 },
      stats: { ...base.stats, damagePct: 2.5, drawSpeed: 0.6, maxHp: 140, armor: 10 },
    };
    const n6L1 = { night: 6, lampTier: 1 };

    const buyTempo = previewBossEveReadinessAction(
      n6L1,
      cappedPlayer,
      {
        kind: 'buy_wick',
        slot: {
          wickId: 'test_draw_tempo_wick',
          name: '疾墨签',
          sect: 'misc',
          isTwin: false,
          price: 20,
        },
      },
      speedWickCatalog,
    )!;
    expect(buyTempo.spellDamageDelta).toBe(0);
    expect(buyTempo.offensePctDelta).toBeGreaterThan(0);
    expect(buyTempo.tone).toBe('upgrade');
    expect(buyTempo.detailText).toContain('法术窗口 +');
    expect(buyTempo.detailText).not.toContain('无直接首领攻防数值变动');

    const withTempoPlayer: ShopPlayerSnapshot = {
      ...cappedPlayer,
      wicks: [...cappedPlayer.wicks, { id: 'test_draw_tempo_wick', sect: 'misc', stacks: 0 }],
    };
    const sellTempo = previewBossEveReadinessAction(
      n6L1,
      withTempoPlayer,
      { kind: 'sell_wick', slotIndex: 4 },
      speedWickCatalog,
    )!;
    expect(sellTempo.spellDamageDelta).toBe(0);
    expect(sellTempo.offensePctDelta).toBeLessThan(0);
    expect(sellTempo.tone).toBe('downgrade');
    expect(sellTempo.detailText).toContain('法术窗口 -');
    expect(sellTempo.detailText).not.toContain('暂不拉低窗口斩杀线');

    // 2. tierDelta < 0 && offensePctDelta > 0：高输出但恰好卡在 4 击承伤线（N7 灯阶 7 真实重击 round(32*1.2)=38 伤，152 HP / 38 伤 = 4 击），购入扣血加伤器物「百劫丹炉」(-14 HP → 138 HP = 3 击偏脆) 致降档（胜算充裕 → 可堪一战），严格判 downgrade
    const borderlineHpPlayer: ShopPlayerSnapshot = {
      ...cappedPlayer,
      ownedItemIds: [],
      extraStatModifiers: [{ maxHp: 52 }],
      stats: { ...cappedPlayer.stats, maxHp: 152, armor: 0, damagePct: 1.8 },
    };
    const buyFurnace = previewBossEveReadinessAction(
      { night: 6, lampTier: 7, bossHpMult: 1.4 },
      borderlineHpPlayer,
      { kind: 'buy_item', itemId: 'crimson_alchemy_furnace', price: 48 },
    )!;
    expect(buyFurnace.before.tier).toBe('abundant');
    expect(buyFurnace.after.tier).toBe('viable');
    expect(buyFurnace.tierDelta).toBe(-1);
    expect(buyFurnace.tone).toBe('downgrade');
    expect(buyFurnace.badgeText).toBe('胜算充裕 → 可堪一战');
  });

  it('开包（秘籍卷轴 / 符牌包）与牌组服务（焚化 / 封蜡 / 染墨 / 调点 / 拓印）投影与实际执行 100% 比特级一致且严守上下限', () => {
    const base = createInitialShopPlayer('frost_wanderer', 260);
    // 保留 10 张烬牌供后续焚化校验，其余转为霜牌并预升同元素至 Lv.3 确保同元素为主力牌型
    const frostDeck = base.deck.map((c, idx) => ({
      ...c,
      element: idx >= 10 && idx < 34 ? ('frost' as const) : c.element,
    }));
    const player: ShopPlayerSnapshot = {
      ...base,
      deck: frostDeck,
      manualLevels: {
        ...base.manualLevels,
        flush: 3,
      },
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      weapons: [{ id: 'talisman_dart', tier: 2, cooldownRemaining: 0 }],
    };

    const rng = new SeededRng('pack-deck-parity');
    // 选第 13 夜（千灯阁，单发 35% 上限 39,200）验证正常成长区间的开包/牌组服务精确增减与 100% 比特级一致
    const baseShop = openNightShop(13, player, [], rng, { lampTier: 7, bossHpMult: 1.4 });

    // 1. 秘籍卷轴（pick_manual）预览 vs pickManualFromPack 实际结果 100% 精确一致
    const manualShop: ShopState = {
      ...baseShop,
      pendingManualPack: {
        slotIndex: 7,
        packId: 'manual_double_scroll',
        packName: '双卷秘籍',
        packTag: '同卷 +2 级',
        remainingPicks: 1,
        levelsPerPick: 2,
        choices: ['flush', 'five_of_a_kind', 'pair'],
      },
    };
    const manualPreview = previewBossEveReadinessAction(manualShop, player, {
      kind: 'pick_manual',
      handType: 'flush',
      levelsPerPick: 2,
    })!;
    expect(manualPreview.tone).toBe('upgrade');
    expect(manualPreview.spellDamageDelta).toBeGreaterThan(0);
    const manualApplied = pickManualFromPack(manualShop, player, 0);
    expect(manualApplied.ok).toBe(true);
    const manualActualAfter = estimateBossEveReadiness(manualApplied.state, manualApplied.player)!;
    expect(manualPreview.after).toEqual(manualActualAfter);

    const manualBadge = formatBossEvePackImpactBadge(manualPreview, { compact: false })!;
    expect(manualBadge.tone).toBe('upgrade');
    expect(manualBadge.text).toContain('对首领');
    expect(manualBadge.title).toContain('预览研习「同元素」+2 级');

    // 未命中主力牌型（如当前无 5 同点时的五条）给出温和中性徽标，不误报收益
    const offBuildManual = previewBossEveReadinessAction(manualShop, player, {
      kind: 'pick_manual',
      handType: 'five_of_a_kind',
      levelsPerPick: 2,
    })!;
    expect(offBuildManual.tone).toBe('neutral');
    expect(formatBossEvePackImpactBadge(offBuildManual)!.text).toContain('非主力牌型');

    // 已触及第 6 夜首领 35% 单发硬上限时，秘籍提示「已触 35% 上限」而不误报「非主力牌型」
    const n6CappedPlayer: ShopPlayerSnapshot = {
      ...player,
      deck: player.deck.map((c) => ({ ...c, element: 'frost' as const })),
      stats: { ...player.stats, damagePct: 2.2 },
    };
    const n6CappedShop = openNightShop(6, n6CappedPlayer, [], new SeededRng('n6-cap'), {
      lampTier: 1,
    });
    const cappedManual = previewBossEveReadinessAction(n6CappedShop, n6CappedPlayer, {
      kind: 'pick_manual',
      handType: 'flush',
      levelsPerPick: 2,
    })!;
    expect(cappedManual.before.typicalSpellDamage).toBeGreaterThanOrEqual(
      Math.round(cappedManual.before.bossSingleCastCap * 0.98),
    );
    expect(formatBossEvePackImpactBadge(cappedManual)!.text).toContain('35% 上限');
    expect(cappedManual.detailText).toContain('35% 扣血上限');

    // 2. 符牌包（pick_card）预览 vs pickCardFromPack 实际结果 100% 比特级一致
    const packCard = {
      id: 'pack_n6_frost_cinnabar_10',
      element: 'frost' as const,
      rank: 10,
      seal: 'cinnabar' as const,
    };
    const cardPackShop: ShopState = {
      ...baseShop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        packId: 'pack_wax_sealed',
        packName: '蜡封珍匣',
        packTag: '全封蜡',
        remainingPicks: 1,
        choices: [
          packCard,
          { id: 'pack_n6_ember_1', element: 'ember', rank: 1, seal: 'none' },
          { id: 'pack_n6_thunder_2', element: 'thunder', rank: 2, seal: 'none' },
        ],
      },
    };
    const cardPreview = previewBossEveReadinessAction(cardPackShop, player, {
      kind: 'pick_card',
      card: packCard,
    })!;
    const cardApplied = pickCardFromPack(cardPackShop, player, 0);
    expect(cardApplied.ok).toBe(true);
    const cardActualAfter = estimateBossEveReadiness(cardApplied.state, cardApplied.player)!;
    expect(cardPreview.after).toEqual(cardActualAfter);

    const compactCardBadge = formatBossEvePackImpactBadge(cardPreview, { compact: true })!;
    expect(compactCardBadge.text).toContain('首领');

    // 3. 中栏牌组服务（焚化 / 封蜡 / 拓印）预览 vs 真实 shopEngine 执行 100% 比特级一致
    const targetEmberCard = player.deck.find((c) => c.element === 'ember')!;
    const incinPreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'incinerate',
      cardId: targetEmberCard.id,
      price: 15,
    })!;
    const incinApplied = buyIncinerateCard(baseShop, player, targetEmberCard.id);
    expect(incinApplied.ok).toBe(true);
    expect(incinPreview.after).toEqual(
      estimateBossEveReadiness(incinApplied.state, incinApplied.player)!,
    );

    const targetFrostCard = player.deck.find((c) => c.element === 'frost' && c.seal === 'none')!;
    const sealPreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'apply_seal',
      cardId: targetFrostCard.id,
      price: 25,
      targetSeal: 'cinnabar',
    })!;
    const sealApplied = buyApplyWaxSeal(baseShop, player, targetFrostCard.id, 'cinnabar');
    expect(sealApplied.ok).toBe(true);
    expect(sealPreview.after).toEqual(
      estimateBossEveReadiness(sealApplied.state, sealApplied.player)!,
    );

    const dupPreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'duplicate',
      cardId: targetFrostCard.id,
      price: 24,
    })!;
    const dupApplied = buyDuplicateCard(baseShop, player, targetFrostCard.id, new SeededRng('dup'));
    expect(dupApplied.ok).toBe(true);
    expect(dupPreview.after).toEqual(
      estimateBossEveReadiness(dupApplied.state, dupApplied.player)!,
    );

    // 补全染墨（dye）与调点（tune_up / tune_down）100% 比特级一致
    const dyePreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'dye',
      cardId: targetEmberCard.id,
      price: 12,
      targetElement: 'frost',
    })!;
    const dyeApplied = buyDyeCardElement(baseShop, player, targetEmberCard.id, 'frost');
    expect(dyeApplied.ok).toBe(true);
    expect(dyePreview.after).toEqual(
      estimateBossEveReadiness(dyeApplied.state, dyeApplied.player)!,
    );

    const tunableCard = player.deck.find((c) => c.element === 'frost' && c.rank === 5)!;
    const tuneUpPreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'tune_up',
      cardId: tunableCard.id,
      price: 10,
    })!;
    const tuneUpApplied = buyTuneCardRank(baseShop, player, tunableCard.id, 1);
    expect(tuneUpApplied.ok).toBe(true);
    expect(tuneUpPreview.after).toEqual(
      estimateBossEveReadiness(tuneUpApplied.state, tuneUpApplied.player)!,
    );

    const tuneDownPreview = previewBossEveReadinessAction(baseShop, player, {
      kind: 'deck_service',
      mode: 'tune_down',
      cardId: tunableCard.id,
      price: 10,
    })!;
    const tuneDownApplied = buyTuneCardRank(baseShop, player, tunableCard.id, -1);
    expect(tuneDownApplied.ok).toBe(true);
    expect(tuneDownPreview.after).toEqual(
      estimateBossEveReadiness(tuneDownApplied.state, tuneDownApplied.player)!,
    );

    // R1 回归：ID 冲突场景（符牌包卡片 ID 已存在于牌组中）后缀从 _1 起步对齐 shopEngine，100% 比特级一致
    const collidingCard = {
      id: player.deck[0]!.id,
      element: 'frost' as const,
      rank: 9,
      seal: 'cinnabar' as const,
    };
    const collidingPackShop: ShopState = {
      ...baseShop,
      pendingCardPack: {
        sourceSlotIndex: 6,
        packId: 'pack_wax_sealed',
        remainingPicks: 1,
        choices: [collidingCard],
      },
    };
    const collidingPreview = previewBossEveReadinessAction(collidingPackShop, player, {
      kind: 'pick_card',
      card: collidingCard,
    })!;
    const collidingApplied = pickCardFromPack(collidingPackShop, player, 0);
    expect(collidingApplied.ok).toBe(true);
    expect(collidingPreview.after).toEqual(
      estimateBossEveReadiness(collidingApplied.state, collidingApplied.player)!,
    );

    // R1 回归：当夜服务次数用尽（incinerate/dye/tune/duplicate）与灯阶 8+ minDeckSize=18 隐式守卫均严格返回 null
    expect(
      previewBossEveReadinessAction(
        { ...baseShop, incinerateCountThisNight: 1 },
        player,
        { kind: 'deck_service', mode: 'incinerate', cardId: targetEmberCard.id },
      ),
    ).toBeNull();
    expect(
      previewBossEveReadinessAction(
        { ...baseShop, dyeCountThisNight: 1 },
        player,
        { kind: 'deck_service', mode: 'dye', cardId: targetEmberCard.id, targetElement: 'frost' },
      ),
    ).toBeNull();
    expect(
      previewBossEveReadinessAction(
        { ...baseShop, tuneCountThisNight: 1 },
        player,
        { kind: 'deck_service', mode: 'tune_up', cardId: tunableCard.id },
      ),
    ).toBeNull();
    expect(
      previewBossEveReadinessAction(
        { ...baseShop, duplicateCountThisNight: 1 },
        player,
        { kind: 'deck_service', mode: 'duplicate', cardId: targetFrostCard.id },
      ),
    ).toBeNull();

    // 边界防御：灯阶 8 未显式传 minDeckSize 时仍自动按 18 张下限守卫；已具同蜡封/同元素返回 null
    const minDeckPlayer: ShopPlayerSnapshot = {
      ...player,
      deck: player.deck.slice(0, 18),
    };
    expect(
      previewBossEveReadinessAction(
        { night: 13, lampTier: 8 },
        minDeckPlayer,
        { kind: 'deck_service', mode: 'incinerate', cardId: minDeckPlayer.deck[0]!.id },
      ),
    ).toBeNull();
    expect(
      previewBossEveReadinessAction(baseShop, player, {
        kind: 'deck_service',
        mode: 'dye',
        cardId: targetFrostCard.id,
        targetElement: 'frost',
      }),
    ).toBeNull();

    // P2 回归：bossSingleCastCap 与 CombatSim Math.floor 全局统一（灯阶 10 纸面判官 20,925 × 0.35 = 7,323）
    const n6L10CapCheck = estimateBossEveReadiness({ night: 6, lampTier: 10 }, player)!;
    expect(n6L10CapCheck.bossMaxHp).toBe(20_925);
    expect(n6L10CapCheck.bossSingleCastCap).toBe(7_323);
  });

  it('ShopUI 在 Boss 前夜开包弹窗内联展示对首领收益与顶栏联动、常规夜隐藏，且中栏牌组服务悬停即时刷新战力条', () => {
    const doc = new MockDomDoc();
    const root = new MockDomEl(doc, 'div');
    const shopUI = new ShopUI();
    shopUI.mount(root as unknown as HTMLElement);

    try {
      const styleCss = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(styleCss).not.toMatch(/\d+(vw|vh)\b/i);
      expect(styleCss).toContain('.iw-pack-boss-context');
      expect(styleCss).toContain('.iw-pack-boss-impact');
      expect(styleCss).toContain('.iw-manual-boss-impact');

      const base = createInitialShopPlayer('frost_wanderer', 240);
      const player: ShopPlayerSnapshot = {
        ...base,
        deck: base.deck.map((c, i) => ({
          ...c,
          element: i < 24 ? ('frost' as const) : c.element,
        })),
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        ],
        weapons: [{ id: 'talisman_dart', tier: 2, cooldownRemaining: 0 }],
      };
      const rng = new SeededRng('pack-modal-ui');

      // 1. 常规夜（第 5 夜）开秘籍包 -> 不渲染任何 Boss 前夜开包徽标或顶栏
      const n5ManualShop: ShopState = {
        ...openNightShop(5, player, [], rng, { lampTier: 7, bossHpMult: 1.4 }),
        pendingManualPack: {
          slotIndex: 7,
          packId: 'manual_standard',
          packName: '残页秘籍',
          remainingPicks: 1,
          levelsPerPick: 1,
          choices: ['flush', 'pair', 'straight'],
        },
      };
      shopUI.update(n5ManualShop, player, { showFirstShopGuide: false });
      expect(root.findByClass('iw-pack-boss-context')).toBeNull();
      expect(root.findAll((e) => e.classList.contains('iw-manual-boss-impact'))).toHaveLength(0);

      // 2. Boss 前夜（第 13 夜 · 灯阶 7）开秘籍卷轴 -> 渲染首领上下文栏 + 3 个内联对首领收益徽标，悬停实时切换弹窗上下文与顶栏
      const n13ManualShop: ShopState = {
        ...openNightShop(13, player, [], rng, { lampTier: 7, bossHpMult: 1.4 }),
        pendingManualPack: {
          slotIndex: 7,
          packId: 'manual_double_scroll',
          packName: '双卷秘籍',
          packTag: '同卷 +2 级',
          remainingPicks: 1,
          levelsPerPick: 2,
          choices: ['flush', 'five_of_a_kind', 'pair'],
        },
      };
      shopUI.update(n13ManualShop, player, { showFirstShopGuide: false });
      const ctxBar = root.findByClass('iw-pack-boss-context')!;
      expect(ctxBar).not.toBeNull();
      const baseCtxText = ctxBar.textContent;
      expect(baseCtxText).toContain('千灯阁');

      const manualImpactBadges = root.findAll((e) => e.classList.contains('iw-manual-boss-impact'));
      expect(manualImpactBadges).toHaveLength(3);
      expect(manualImpactBadges[0]!.dataset.bossImpactTone).toBe('upgrade');
      expect(manualImpactBadges[1]!.dataset.bossImpactTone).toBe('neutral');

      // 悬停第一张「同元素」秘籍卡 -> 弹窗上下文栏与背后战力条同步切为「开包预览」
      const manualCards = root.findAll((e) => e.classList.contains('iw-manual-scroll-card'));
      manualCards[0]!.dispatch('mouseenter');
      expect(ctxBar.classList.contains('is-preview-upgrade')).toBe(true);
      expect(ctxBar.textContent).toContain('预览研习「同元素」+2 级');
      const strip = root.findByClass('iw-boss-readiness-strip')!;
      expect(strip.collectAllText()).toContain('开包预览');
      manualCards[0]!.dispatch('mouseleave');
      expect(ctxBar.textContent).toBe(baseCtxText);

      // 3. Boss 前夜符牌包弹窗 -> 渲染 3 个紧凑对首领徽标且零英文枚举泄漏
      const n13CardShop: ShopState = {
        ...openNightShop(13, player, [], rng, { lampTier: 7, bossHpMult: 1.4 }),
        pendingCardPack: {
          sourceSlotIndex: 6,
          packId: 'pack_wax_sealed',
          packName: '蜡封珍匣',
          packTag: '全封蜡',
          remainingPicks: 1,
          choices: [
            { id: 'c_p1', element: 'frost', rank: 10, seal: 'cinnabar' },
            { id: 'c_p2', element: 'ember', rank: 1, seal: 'gold_wax' },
            { id: 'c_p3', element: 'frost', rank: 8, seal: 'glaze' },
          ],
        },
      };
      shopUI.update(n13CardShop, player, { showFirstShopGuide: false });
      const cardImpacts = root.findAll((e) => e.classList.contains('iw-pack-boss-impact'));
      expect(cardImpacts).toHaveLength(3);
      const allPackModalText = root.findByClass('iw-pack-modal')!.collectAllText();
      expect(allPackModalText).not.toMatch(
        /\b(pick_manual|pick_card|deck_service|upgrade|downgrade|neutral|abundant|viable|tight|underpowered|undefined|null|NaN)\b/i,
      );

      // 4. Boss 前夜中栏点击「朱砂」封蜡按钮并悬停合格牌 -> 战力条切为「牌组预览」并显示「预览朱砂封蜡」
      const n13BrowseShop = openNightShop(13, player, [], rng, { lampTier: 7, bossHpMult: 1.4 });
      shopUI.update(n13BrowseShop, player, { showFirstShopGuide: false });
      const cinnabarBtn = root
        .findAll((e) => e.tagName === 'BUTTON')
        .find((e) => e.collectAllText().includes('朱砂'))!;
      cinnabarBtn.dispatch('click');
      const eligibleDeckCard = root.findAll(
        (e) => e.classList.contains('iw-deck-card') && e.classList.contains('is-selectable'),
      )[0]!;
      eligibleDeckCard.dispatch('mouseenter');
      const stripAfterHover = root.findByClass('iw-boss-readiness-strip')!;
      expect(stripAfterHover.classList.contains('is-preview-active')).toBe(true);
      expect(stripAfterHover.collectAllText()).toContain('牌组预览');
      expect(stripAfterHover.collectAllText()).toContain('朱砂封蜡');
      // 严禁出现前后舍入碰撞（如 "~2万 → ~2万"）
      expect(stripAfterHover.collectAllText()).not.toMatch(/~(\d+(?:\.\d+)?万)\s*→\s*~\1/);
      eligibleDeckCard.dispatch('mouseleave');
      expect(stripAfterHover.classList.contains('is-preview-active')).toBe(false);

      // R1 回归：键盘 focusin 激活「牌组预览」后直接点「取消」（不补发 focusout），renderDeckCol 必须立即清零顶栏预览态
      eligibleDeckCard.dispatch('focusin');
      expect(stripAfterHover.classList.contains('is-preview-active')).toBe(true);
      expect(stripAfterHover.collectAllText()).toContain('牌组预览');
      const cancelBtn = root
        .findAll((e) => e.tagName === 'BUTTON')
        .find((e) => e.textContent === '取消')!;
      cancelBtn.dispatch('click');
      expect(stripAfterHover.classList.contains('is-preview-active')).toBe(false);
    } finally {
      shopUI.destroy();
    }
  });

  it('一键优化灯芯槽序：applyWickOrderMoves 与 shopEngine.reorderWicks 比特一致，量化全夜/Boss 前夜/35% 封顶三态增幅并与 ShopUI 槽位高亮及顶栏预览联动', () => {
    const base = createInitialShopPlayer('frost_wanderer', 180);
    const frostDeck = base.deck.map((c, i) => ({
      ...c,
      element: i < 26 ? ('frost' as const) : c.element,
    }));
    // 故意将 ×倍「断桥雪」放在 +倍「冰裂」左侧，构造同阶段（总分结算）可免费优化的灯芯排列
    const invertedPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: frostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      weapons: [{ id: 'talisman_dart', tier: 2, cooldownRemaining: 0 }],
      manualLevels: { ...base.manualLevels, flush: 3 },
      stats: { ...base.stats, damagePct: 1.25 },
    };

    const opt = analyzeWickOrderOptimization(invertedPlayer.wicks, WICKS_BY_ID);
    expect(opt).not.toBeNull();
    expect(opt!.moves.length).toBeGreaterThan(0);

    // 1. 比特级一致：applyWickOrderMoves 严格等价于逐步调用 shopEngine.reorderWicks
    const predictedWicks = applyWickOrderMoves(invertedPlayer.wicks, opt!.moves);
    let enginePlayer = invertedPlayer;
    for (const step of opt!.moves) {
      const res = reorderWicks(enginePlayer, step.fromIndex, step.toIndex);
      expect(res.ok).toBe(true);
      enginePlayer = res.player;
    }
    expect(predictedWicks.map((w) => w.id)).toEqual(enginePlayer.wicks.map((w) => w.id));
    expect(analyzeWickOrderOptimization(enginePlayer.wicks, WICKS_BY_ID)).toBeNull();

    const movedIndices = getWickOrderMovedIndices(invertedPlayer.wicks, opt!.moves);
    expect(movedIndices.size).toBeGreaterThanOrEqual(2);
    expect(movedIndices.has(1)).toBe(true);
    expect(movedIndices.has(2)).toBe(true);

    // 2. Boss 前夜（N13 · 灯阶 7）previewBossEveReadinessAction 与真实调序后 estimateBossEveReadiness 100% 比特一致
    const rng = new SeededRng('wick-opt-boss-eve');
    const n13State = openNightShop(13, invertedPlayer, [], rng, { lampTier: 7, bossHpMult: 1.4 });
    const bossDelta = previewBossEveReadinessAction(n13State, invertedPlayer, {
      kind: 'optimize_wick_order',
    })!;
    expect(bossDelta).not.toBeNull();
    const actualAfter = estimateBossEveReadiness(n13State, enginePlayer)!;
    expect(bossDelta.after).toEqual(actualAfter);
    expect(bossDelta.spellDamageDelta).toBeGreaterThan(0);
    expect(bossDelta.tone).toBe('upgrade');
    expect(bossDelta.actionLabel).toBe('预览一键优化灯芯槽序（0 墨）');
    // 调序已是最优时返回 null
    expect(
      previewBossEveReadinessAction(n13State, enginePlayer, { kind: 'optimize_wick_order' }),
    ).toBeNull();

    // 3. estimateWickOrderGain 三态验算：Boss 前夜未封顶 / 常规夜 N5 / N6 35% 封顶
    const n13Gain = estimateWickOrderGain(n13State, invertedPlayer, opt, WICKS_BY_ID)!;
    expect(n13Gain).not.toBeNull();
    expect(n13Gain.cappedByBossSingleHitLimit).toBe(false);
    expect(n13Gain.damageDelta).toBe(bossDelta.spellDamageDelta);
    expect(n13Gain.gainPct).toBeGreaterThanOrEqual(1);
    expect(n13Gain.summaryBadge).toContain(`免费 +${n13Gain.gainPct}%`);
    expect(n13Gain.toastSuffix).toBe(`（预期单发 +${n13Gain.gainPct}%）`);

    const n5State = openNightShop(5, invertedPlayer, [], rng, { lampTier: 1 });
    const n5Gain = estimateWickOrderGain(n5State, invertedPlayer, opt, WICKS_BY_ID)!;
    expect(n5Gain).not.toBeNull();
    expect(n5Gain.bossTierBefore).toBeNull();
    expect(n5Gain.gainPct).toBeGreaterThanOrEqual(1);
    expect(n5Gain.summaryBadge).toBe(`免费 +${n5Gain.gainPct}%`);

    // 构造 N6 纸面判官（单发 35% 上限 4,725）高爆发已封顶构筑，确认绝不输出自相矛盾的 Boss 前夜假增幅
    const cappedInvertedPlayer: ShopPlayerSnapshot = {
      ...invertedPlayer,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 8, straight_flush: 8 },
      stats: { ...base.stats, damagePct: 2.8, maxHp: 140, armor: 10 },
    };
    const cappedOpt = analyzeWickOrderOptimization(cappedInvertedPlayer.wicks, WICKS_BY_ID)!;
    expect(cappedOpt).not.toBeNull();
    const n6State = openNightShop(6, cappedInvertedPlayer, [], rng, { lampTier: 1 });
    const n6CappedDelta = previewBossEveReadinessAction(n6State, cappedInvertedPlayer, {
      kind: 'optimize_wick_order',
    })!;
    expect(n6CappedDelta.spellDamageDelta).toBe(0);
    expect(n6CappedDelta.detailText).toContain('35%');
    const n6CappedGain = estimateWickOrderGain(n6State, cappedInvertedPlayer, cappedOpt, WICKS_BY_ID)!;
    expect(n6CappedGain.cappedByBossSingleHitLimit).toBe(true);
    expect(n6CappedGain.gainPct).toBe(0);
    expect(n6CappedGain.rawUncappedGainPct).toBeGreaterThanOrEqual(1);
    expect(n6CappedGain.summaryBadge).toContain('35%上限');
    expect(n6CappedGain.summaryBadge).toContain(`+${n6CappedGain.rawUncappedGainPct}%`);

    // N19 终夜前最后一市若触及 35% 上限，文案改示「终夜清怪」，严禁出现「后夜 / 后续高夜」矛盾表述
    const n19CappedPlayer: ShopPlayerSnapshot = {
      ...cappedInvertedPlayer,
      manualLevels: { ...base.manualLevels, flush: 12, straight_flush: 12 },
      stats: { ...base.stats, damagePct: 4.5, maxHp: 180, armor: 18 },
    };
    const n19State = openNightShop(19, n19CappedPlayer, [], rng, { lampTier: 1 });
    const n19CappedDelta = previewBossEveReadinessAction(n19State, n19CappedPlayer, {
      kind: 'optimize_wick_order',
      optimization: cappedOpt,
    })!;
    expect(n19CappedDelta.detailText).toContain('终夜清怪');
    expect(n19CappedDelta.detailText).not.toContain('后续高夜');
    const n19CappedGain = estimateWickOrderGain(n19State, n19CappedPlayer, cappedOpt, WICKS_BY_ID)!;
    expect(n19CappedGain.cappedByBossSingleHitLimit).toBe(true);
    expect(n19CappedGain.summaryBadge).toContain('终夜已触35%上限');
    expect(n19CappedGain.summaryBadge).not.toContain('后夜');

    // 4. ShopUI DOM 交互闭环：悬停「一键优化」点亮顶栏「调序预览」+ 槽位虚线高亮 + 悬浮预览条，点击一键优化后清零预览并弹量化 Toast
    const doc = new MockDomDoc();
    const root = new MockDomEl(doc, 'div');
    let livePlayer = invertedPlayer;
    const recordedMoves: Array<{ from: number; to: number }> = [];
    const shopUI = new ShopUI({
      onReorderWicks: (from, to) => {
        recordedMoves.push({ from, to });
        const r = reorderWicks(livePlayer, from, to);
        if (r.ok) livePlayer = r.player;
      },
    });
    shopUI.mount(root as unknown as HTMLElement);
    try {
      const styleCss = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(styleCss).not.toMatch(/\d+(vw|vh)\b/i);
      const reorderRule = styleCss.match(/\.iw-wick-slot\.is-wick-reorder-target\s*\{[^}]+\}/)?.[0] ?? '';
      expect(reorderRule).toContain('border-style: dashed;');
      expect(reorderRule).not.toMatch(/#(?:C8412D|E03A2E|FF3322)\b/i);
      const orderBarRule = styleCss.match(/\.iw-wick-order-bar\.is-previewable:hover\s*\{[^}]+\}/)?.[0] ?? '';
      expect(orderBarRule).toContain('border-color:');
      expect(orderBarRule).not.toMatch(/#(?:C8412D|E03A2E|FF3322)\b/i);

      shopUI.update(n13State, livePlayer, { showFirstShopGuide: false });

      const orderBar = root.findByClass('iw-wick-order-bar')!;
      expect(orderBar).not.toBeNull();
      expect(orderBar.collectAllText()).toContain('总分结算可增伤');
      expect(orderBar.collectAllText()).toContain(`免费 +${n13Gain.gainPct}%`);

      const optBtn = root.findByClass('iw-wick-opt-btn')!;
      const strip = root.findByClass('iw-boss-readiness-strip')!;
      const previewBanner = root.findByClass('iw-wick-preview-banner')!;
      const baseStripText = strip.collectAllText();

      // 悬停「一键优化」按钮 -> 顶栏切为「调序预览」+ 受影响灯芯槽亮起 .is-wick-reorder-target + 悬浮预览条显露
      optBtn.dispatch('mouseenter');
      expect(strip.classList.contains('is-preview-active')).toBe(true);
      expect(strip.classList.contains('is-preview-upgrade')).toBe(true);
      expect(strip.collectAllText()).toContain('调序预览');
      expect(strip.collectAllText()).toContain('预览一键优化灯芯槽序（0 墨）');
      expect(previewBanner.classList.contains('is-visible')).toBe(true);
      expect(previewBanner.collectAllText()).toContain('免费调序预览');

      const highlightedSlots = root.findAll((e) =>
        e.classList.contains('is-wick-reorder-target'),
      );
      expect(highlightedSlots.length).toBe(movedIndices.size);

      // 移出鼠标 -> 完整复原顶栏、槽位高亮与悬浮条
      optBtn.dispatch('mouseleave');
      expect(strip.classList.contains('is-preview-active')).toBe(false);
      expect(strip.collectAllText()).toBe(baseStripText);
      expect(previewBanner.classList.contains('is-visible')).toBe(false);
      expect(
        root.findAll((e) => e.classList.contains('is-wick-reorder-target')),
      ).toHaveLength(0);

      // 键盘 focusin 后直接点击「一键优化」-> 执行真实 reorderWicks、清空预览态、弹出含增幅百分比的 Toast，并在重绘后消除优化提示条
      optBtn.dispatch('focusin');
      expect(strip.classList.contains('is-preview-active')).toBe(true);
      optBtn.dispatch('click');
      expect(recordedMoves).toEqual(opt!.moves.map((m) => ({ from: m.fromIndex, to: m.toIndex })));
      expect(strip.classList.contains('is-preview-active')).toBe(false);
      const toastEl = root.findByClass('iw-shop-toast');
      expect(toastEl?.textContent).toContain(`+${n13Gain.gainPct}%`);

      shopUI.update(n13State, livePlayer, { showFirstShopGuide: false });
      expect(root.findByClass('iw-wick-order-bar')).toBeNull();
      expect(root.findByClass('iw-boss-readiness-strip')!.classList.contains('is-preview-active')).toBe(false);

      // 开包弹窗打开期间（pendingManualPack 非空）禁用一键优化按钮且禁止悬停预览激活
      const pendingState: ShopState = {
        ...n13State,
        pendingManualPack: {
          slotIndex: 7,
          packId: 'manual_standard',
          packName: '残页秘籍',
          remainingPicks: 1,
          levelsPerPick: 1,
          choices: ['flush', 'pair', 'straight'],
        },
      };
      shopUI.update(pendingState, invertedPlayer, { showFirstShopGuide: false });
      const lockedOptBtn = root.findByClass('iw-wick-opt-btn')!;
      expect(lockedOptBtn.disabled).toBe(true);
      lockedOptBtn.dispatch('mouseenter');
      expect(root.findByClass('iw-boss-readiness-strip')!.classList.contains('is-preview-active')).toBe(false);
      expect(root.findAll((e) => e.classList.contains('is-wick-reorder-target'))).toHaveLength(0);
    } finally {
      shopUI.destroy();
    }
  });

  // =========================================================================
  // 第 3 轮红队深审（8f3b3c46）先测后修 TDD 复现测试（[P1-1] ~ [P1-4]）
  // =========================================================================

  it('[RT3-P1-1] Boss 前夜首领重击伤严格对齐斗场最高攻击（N7=32 / N14=32 / N20=34），不误判 N19/N13 偏脆降档', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    // N19 灯阶 1：maxHp=100, armor=4, dodge=0 -> 34 * 15/19 = 27 -> floor(100/27) = 3 击（非偏脆）
    const n19L1 = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      { ...base, stats: { ...base.stats, maxHp: 100, armor: 4, dodge: 0 } },
    )!;
    expect(n19L1.tooltipText).toContain('重击约 34 伤');
    expect(n19L1.survivableHits).toBe(3);
    expect(n19L1.survivalWeak).toBe(false);

    // N19 灯阶 7（bossDamageMult=1.2，偏脆线 <=3）：maxHp=120, armor=10 -> round(34*1.2)=41 -> round(41*15/25)=25 -> floor(120/25)=4 击（稳健）
    const n19L7 = estimateBossEveReadiness(
      { night: 19, lampTier: 7 },
      { ...base, stats: { ...base.stats, maxHp: 120, armor: 10, dodge: 0 } },
    )!;
    expect(n19L7.tooltipText).toContain('重击约 41 伤');
    expect(n19L7.survivableHits).toBe(4);
    expect(n19L7.survivalWeak).toBe(false);

    // N13 灯阶 1（千灯阁 P2 灰烬阵 32）：maxHp=96, armor=0 -> floor(96/32) = 3 击（非偏脆）
    const n13L1 = estimateBossEveReadiness(
      { night: 13, lampTier: 1 },
      { ...base, stats: { ...base.stats, maxHp: 96, armor: 0, dodge: 0 } },
    )!;
    expect(n13L1.tooltipText).toContain('重击约 32 伤');
    expect(n13L1.survivableHits).toBe(3);
    expect(n13L1.survivalWeak).toBe(false);

    // N6 灯阶 1（纸面判官 P2 墨判环 32）：maxHp=60, armor=0 -> floor(60/32) = 1 击（旧 28 误算为 2 击）
    const n6L1 = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      { ...base, stats: { ...base.stats, maxHp: 60, armor: 0, dodge: 0 } },
    )!;
    expect(n6L1.tooltipText).toContain('重击约 32 伤');
    expect(n6L1.survivableHits).toBe(1);
    expect(n6L1.survivalWeak).toBe(true);
  });

  it('[RT3-P1-2] Boss 前夜摸牌速率遵守 MAX_EFFECTIVE_DRAW_SPEED=2.0 复合硬上限，满速悬停速摸灯芯零幻影增伤', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const cappedPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [],
      weapons: [],
      stats: { ...base.stats, drawSpeed: 2.0, handLimit: 8 },
    };
    const withQuickDraw: ShopPlayerSnapshot = {
      ...cappedPlayer,
      wicks: [{ id: 'wick_quick_draw', sect: 'thunder', stacks: 0 }],
    };

    const beforeCap = estimateBossEveReadiness({ night: 6, lampTier: 1 }, cappedPlayer)!;
    const afterCap = estimateBossEveReadiness({ night: 6, lampTier: 1 }, withQuickDraw)!;
    // sampleHandSize = 8 > 4 不触发疾风符计分规则，且 drawSpeed 已满 2.0 硬上限 -> 零幻影窗口增伤
    expect(afterCap.estimatedSpellWindowDamage).toBe(beforeCap.estimatedSpellWindowDamage);
    expect(afterCap.damageRatio).toBe(beforeCap.damageRatio);

    // 悬停预览购买疾风符同样零幻影增伤
    const hoverShop = openNightShop(6, cappedPlayer, [], new SeededRng('rt3-draw-cap'));
    const hoverPreview = previewBossEveReadinessAction(hoverShop, cappedPlayer, {
      kind: 'buy_wick',
      slot: {
        wickId: 'wick_quick_draw',
        sect: 'thunder',
        name: WICKS_BY_ID.wick_quick_draw!.name,
        price: WICKS_BY_ID.wick_quick_draw!.price,
        isTwin: false,
      },
    });
    expect(hoverPreview).not.toBeNull();
    expect(hoverPreview!.spellWindowDamageDelta).toBe(0);

    // 未满 2.0 上限时（drawSpeed=1.0），疾风符（0.75× 摸牌间隔 -> 1.333× 摸速）仍正确带来正窗口增伤
    const uncappedPlayer: ShopPlayerSnapshot = {
      ...cappedPlayer,
      stats: { ...cappedPlayer.stats, drawSpeed: 1.0, handLimit: 8 },
    };
    const beforeUncapped = estimateBossEveReadiness({ night: 6, lampTier: 1 }, uncappedPlayer)!;
    const afterUncapped = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      { ...uncappedPlayer, wicks: [{ id: 'wick_quick_draw', sect: 'thunder', stacks: 0 }] },
    )!;
    expect(afterUncapped.estimatedSpellWindowDamage).toBeGreaterThan(
      beforeUncapped.estimatedSpellWindowDamage,
    );
  });

  it('[RT3-P1-3] Boss 前夜兵刃 DPS 计入香炉 11 跳烟阵持续伤，并逐武器读取 WEAPON_DEFS[id].critMult', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const makeWeaponPlayer = (
      weaponId: 'incense_burner' | 'abacus_bead' | 'bronze_bell',
      critChance: number,
    ): ShopPlayerSnapshot => ({
      ...base,
      wicks: [],
      weapons: [{ id: weaponId, tier: 1, cooldownRemaining: 0 }],
      stats: {
        ...base.stats,
        attackSpeed: 1,
        damagePct: 1,
        critChance,
      },
    });

    // T1 香炉：4.0s / 0.4s + 1 = 11 跳，critMult = 1.5，bossUptime = 0.62，N6 窗口 50s -> 约 1075 伤（而非旧 99 伤）
    const incenseDef = WEAPON_DEFS.incense_burner;
    const expectedIncense = Math.round(
      ((incenseDef.baseDamage * 11) / incenseDef.cooldownSec) *
        (1 + 0.05 * (incenseDef.critMult - 1)) *
        0.62 *
        50,
    );
    const incenseEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      makeWeaponPlayer('incense_burner', 0.05),
    )!;
    expect(incenseEst.estimatedWeaponWindowDamage).toBe(expectedIncense);
    expect(incenseEst.estimatedWeaponWindowDamage).toBeGreaterThan(900);

    // 100% 暴击下：算盘珠按真实 critMult = 1.85（非 1.75），铜铃按真实 critMult = 1.65（非 1.75）
    const abacusDef = WEAPON_DEFS.abacus_bead;
    const expectedAbacus = Math.round(
      (abacusDef.baseDamage / abacusDef.cooldownSec) * abacusDef.critMult * 0.72 * 50,
    );
    const abacusEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      makeWeaponPlayer('abacus_bead', 1.0),
    )!;
    expect(abacusEst.estimatedWeaponWindowDamage).toBe(expectedAbacus);

    const bellDef = WEAPON_DEFS.bronze_bell;
    const expectedBell = Math.round(
      (bellDef.baseDamage / bellDef.cooldownSec) * bellDef.critMult * 0.45 * 50,
    );
    const bellEst = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      makeWeaponPlayer('bronze_bell', 1.0),
    )!;
    expect(bellEst.estimatedWeaponWindowDamage).toBe(expectedBell);
  });

  it('[RT3-P1-4] Boss 前夜法术模型精确计入 5 雷折返自弹回+递加筹码、雷火劫 0.9 单体系数，且阵图师引阵不泄漏影系自带暴击', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });

    // 4a. 5 雷基石单体折返自弹回 + 雷链递加筹码 + 雷公徒额外 +2 跳
    const dummyThunderCatalog: Record<string, WickDefinition> = { ...WICKS_BY_ID };
    const fiveThunderWicks = [1, 2, 3, 4, 5].map((i) => {
      const id = `test_plain_thunder_${i}`;
      dummyThunderCatalog[id] = {
        id,
        name: `测试雷芯${i}`,
        sect: 'thunder',
        rarity: 'common',
        category: 'rule_changer',
        price: 20,
        shortEffect: '仅提供雷门计数',
        description: '仅提供雷门计数',
        flavor: '测试',
      };
      return { id, sect: 'thunder' as const, stacks: 0 };
    });
    const pureThunderStraightDeck: Card[] = [
      mk('t1', 'thunder', 2),
      mk('t2', 'thunder', 3),
      mk('t3', 'thunder', 4),
      mk('t4', 'thunder', 5),
      mk('t5', 'thunder', 6),
      mk('t6', 'thunder', 8),
      mk('t7', 'thunder', 9),
      mk('t8', 'thunder', 10),
    ];
    const baseThunder = createInitialShopPlayer('lantern_bearer', 200);
    const fiveThunderLantern: ShopPlayerSnapshot = {
      ...baseThunder,
      deck: pureThunderStraightDeck,
      wicks: fiveThunderWicks,
      weapons: [],
      stats: { ...baseThunder.stats, critChance: 0, damagePct: 1, handLimit: 8 },
    };
    const fiveThunderDisciple: ShopPlayerSnapshot = {
      ...fiveThunderLantern,
      walkerId: 'thunder_disciple',
    };

    const lanternEst = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      fiveThunderLantern,
      dummyThunderCatalog,
    )!;
    const discipleEst = estimateBossEveReadiness(
      { night: 19, lampTier: 1 },
      fiveThunderDisciple,
      dummyThunderCatalog,
    )!;

    // 计算单发 5 雷顺子理论折返总倍率（8 跳 vs 雷公徒 10 跳）
    const straightEval = evaluateHand(pureThunderStraightDeck.slice(0, 5));
    const straightScore = scoreHand(straightEval, {
      wicks: fiveThunderWicks,
      wickCatalog: dummyThunderCatalog,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      handLevels: baseThunder.manualLevels,
      maxWickSlots: baseThunder.maxWickSlots,
      maxHandSize: 8,
      heldCards: pureThunderStraightDeck.slice(5),
      handSizeBeforeCast: 8,
      totalDeckSize: 8,
      deckCards: pureThunderStraightDeck,
      nightNumber: 14,
      isBossNight: true,
      walkerId: 'lantern_bearer',
      inkDrops: 200,
      rng: new SeededRng('rt3-thunder-check'),
    });
    const singleHopDmg =
      straightScore.finalScore * 0.55 * ELEMENT_META.thunder.spellMultiplier;
    expect(lanternEst.typicalSpellDamage).toBeGreaterThan(singleHopDmg * 3.5);
    expect(discipleEst.typicalSpellDamage).toBeGreaterThan(lanternEst.typicalSpellDamage);

    // 4b. 雷火劫（ember_thunder）单体首领主链系数为 0.9（不含副溅射自伤）
    const emberThunderDeck: Card[] = [
      mk('et1', 'ember', 5),
      mk('et2', 'ember', 5),
      mk('et3', 'thunder', 7),
      mk('et4', 'thunder', 7),
      mk('et5', 'ember', 2),
      mk('et6', 'thunder', 4),
      mk('et7', 'ember', 9),
      mk('et8', 'thunder', 10),
    ];
    const etPlayer: ShopPlayerSnapshot = {
      ...baseThunder,
      deck: emberThunderDeck,
      wicks: [],
      weapons: [],
      stats: { ...baseThunder.stats, critChance: 0, damagePct: 1, handLimit: 8 },
    };
    const etEval = evaluateHand(emberThunderDeck.slice(0, 4));
    expect(etEval.fusionType).toBe('ember_thunder');
    const etScore = scoreHand(etEval, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      handLevels: etPlayer.manualLevels,
      maxWickSlots: etPlayer.maxWickSlots,
      maxHandSize: 8,
      heldCards: emberThunderDeck.slice(4),
      handSizeBeforeCast: 8,
      totalDeckSize: 8,
      deckCards: emberThunderDeck,
      nightNumber: 7,
      isBossNight: true,
      walkerId: 'lantern_bearer',
      inkDrops: 200,
      rng: new SeededRng('rt3-et-check'),
    });
    const expectedEtDmg = Math.round(
      etScore.finalScore * 0.55 * FUSION_META.ember_thunder.spellMultiplier * 0.9,
    );
    const etEst = estimateBossEveReadiness({ night: 6, lampTier: 1 }, etPlayer)!;
    expect(etEst.typicalSpellDamage).toBe(expectedEtDmg);

    // 4c. 阵图师引阵回响不继承影系自带 +25% 暴击（critChance=0 时主法术 1.1875×，引阵 1.0×）
    const shadowPairDeck: Card[] = [
      mk('sp1', 'shadow', 5),
      mk('sp2', 'shadow', 5),
      mk('sp3', 'ember', 1),
      mk('sp4', 'frost', 3),
      mk('sp5', 'thunder', 7),
      mk('sp6', 'ember', 9),
      mk('sp7', 'frost', 10),
      mk('sp8', 'thunder', 2),
    ];
    const formationBase = createInitialShopPlayer('formation_master', 200);
    const formationPlayer: ShopPlayerSnapshot = {
      ...formationBase,
      deck: shadowPairDeck,
      wicks: [],
      weapons: [],
      stats: { ...formationBase.stats, critChance: 0, damagePct: 1, handLimit: 8 },
    };
    const shadowPairEval = evaluateHand(shadowPairDeck.slice(0, 2));
    expect(shadowPairEval.handType).toBe('pair');
    expect(shadowPairEval.primaryElement).toBe('shadow');
    const shadowPairScore = scoreHand(shadowPairEval, {
      wicks: [],
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      handLevels: formationPlayer.manualLevels,
      maxWickSlots: formationPlayer.maxWickSlots,
      maxHandSize: 8,
      heldCards: shadowPairDeck.slice(2),
      handSizeBeforeCast: 8,
      totalDeckSize: 8,
      deckCards: shadowPairDeck,
      nightNumber: 7,
      isBossNight: true,
      walkerId: 'formation_master',
      inkDrops: 200,
      rng: new SeededRng('rt3-fm-check'),
    });
    const spellBase = shadowPairScore.finalScore * 0.55 * ELEMENT_META.shadow.spellMultiplier;
    const shadowCritMult = 1 + 0.25 * (1.75 - 1); // 1.1875
    const dmg3Node = spellBase * shadowCritMult + spellBase * 0.72;
    const dmg2Node = spellBase * shadowCritMult + spellBase * 0.45;
    const expectedFmTypical = Math.round((dmg3Node + dmg2Node) / 2);
    const fmEst = estimateBossEveReadiness({ night: 6, lampTier: 1 }, formationPlayer)!;
    expect(fmEst.typicalSpellDamage).toBe(expectedFmTypical);
  });

  it('[RT4-P1-3] Boss 前夜顺子候选扫描按已装灯芯元素优选同点数牌，避免 3 雷构筑被同点异色牌遮蔽导致 4× 低估', () => {
    const mk = (id: string, element: Card['element'], rank: Card['rank']): Card => ({
      id,
      element,
      rank,
      seal: 'none',
    });
    const base = createInitialShopPlayer('thunder_disciple', 200);
    // 8 张全牌组：[烬5, 烬6, 霜7, 霜8, 烬9, 雷5, 雷6, 雷2]
    // 同点数 5/6 同时含烬牌与雷牌；3 雷灯芯要求成牌含雷才触发雷门共鸣与天鼓芯
    const deck: Card[] = [
      mk('e5', 'ember', 5),
      mk('e6', 'ember', 6),
      mk('f7', 'frost', 7),
      mk('f8', 'frost', 8),
      mk('e9', 'ember', 9),
      mk('t5', 'thunder', 5),
      mk('t6', 'thunder', 6),
      mk('t2', 'thunder', 2),
    ];
    const player: ShopPlayerSnapshot = {
      ...base,
      deck,
      wicks: [
        { id: 'wick_thunder_roar', sect: 'thunder', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        straight: 3,
      },
    };

    // N13 Boss 前夜（N14 千灯阁单发 35% 上限 28,000，不触顶）：
    // 合法含雷顺子 [烬9, 霜8, 霜7, 雷6, 雷5] 真实伤害约 25,096（修复前按哈希序半数样本丢弃雷5/雷6仅估 14,846）
    const est = estimateBossEveReadiness({ night: 13, lampTier: 1 }, player)!;
    expect(est).not.toBeNull();
    expect(est.typicalSpellDamage).toBeGreaterThanOrEqual(24000);

    // 极端遮蔽：若同点烬5/烬6 带蜡封而雷5/雷6 无蜡封，修复前全部 16 样本均被 `seal !== 'none'` 锁定烬5/烬6 跌至 ~6,194（4.05× 低估），
    // 修复后单优先元素顺子扫描仍稳定检出 [烬9, 霜8, 霜7, 雷6, 雷5] >= 24,000
    const sealedEmberDeck: Card[] = deck.map((c) =>
      c.id === 'e5' || c.id === 'e6' ? { ...c, seal: 'gold_wax' as const } : c,
    );
    const estSealedEmber = estimateBossEveReadiness(
      { night: 13, lampTier: 1 },
      { ...player, deck: sealedEmberDeck },
    )!;
    expect(estSealedEmber).not.toBeNull();
    expect(estSealedEmber.typicalSpellDamage).toBeGreaterThanOrEqual(24000);

    // 双优先元素（并蒂·暗雷芯）顺子扫描：同点数含雷/影双元素时凑出 2+2 暗雷融合顺子 [影9, 雷8, 影7, 雷6, 烬5]
    const dualDeck: Card[] = [
      mk('ds9', 'shadow', 9),
      mk('dt8', 'thunder', 8),
      mk('ds8', 'shadow', 8),
      mk('dt7', 'thunder', 7),
      mk('ds7', 'shadow', 7),
      mk('dt6', 'thunder', 6),
      mk('de5', 'ember', 5),
      mk('df2', 'frost', 2),
    ];
    const dualPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: dualDeck,
      wicks: [
        { id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 },
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      ],
      manualLevels: {
        ...base.manualLevels,
        straight: 3,
      },
    };
    const dualEst = estimateBossEveReadiness({ night: 13, lampTier: 1 }, dualPlayer)!;
    expect(dualEst).not.toBeNull();
    expect(dualEst.typicalHandName).toBe('顺子');
    // 验算：必须命中 2雷+2影 暗雷融合顺子 [影9, 雷8, 影7, 雷6, 烬5]，伤害严格高于未融合 3雷+1影顺子 [影9, 雷8, 雷7, 雷6, 烬5]
    const fusionStraightCards = [dualDeck[0]!, dualDeck[1]!, dualDeck[4]!, dualDeck[5]!, dualDeck[6]!];
    const nonFusionStraightCards = [dualDeck[0]!, dualDeck[1]!, dualDeck[3]!, dualDeck[5]!, dualDeck[6]!];
    const fusionEval = evaluateHand(fusionStraightCards);
    const nonFusionEval = evaluateHand(nonFusionStraightCards);
    expect(fusionEval.fusionType).toBe('thunder_shadow');
    expect(nonFusionEval.fusionType).toBeNull();
    const scoreOpts = {
      wicks: dualPlayer.wicks,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
      handLevels: dualPlayer.manualLevels,
      maxWickSlots: dualPlayer.maxWickSlots,
      maxHandSize: 8,
      handSizeBeforeCast: 8,
      totalDeckSize: 8,
      deckCards: dualDeck,
      nightNumber: 14,
      isBossNight: true,
      walkerId: dualPlayer.walkerId,
      inkDrops: 200,
    };
    const fusionScore = scoreHand(fusionEval, {
      ...scoreOpts,
      heldCards: [dualDeck[2]!, dualDeck[3]!, dualDeck[7]!],
      rng: new SeededRng('rt4-dual-fusion'),
    });
    const nonFusionScore = scoreHand(nonFusionEval, {
      ...scoreOpts,
      heldCards: [dualDeck[2]!, dualDeck[4]!, dualDeck[7]!],
      rng: new SeededRng('rt4-dual-nonfusion'),
    });
    const expectedNonFusionDmg = Math.round(
      nonFusionScore.finalScore *
        0.55 *
        ELEMENT_META.thunder.spellMultiplier *
        (1 + dualPlayer.stats.critChance * 0.75) *
        (1 + nonFusionScore.retriggerCount),
    );
    expect(fusionScore.finalScore).toBeGreaterThan(nonFusionScore.finalScore);
    expect(dualEst.typicalSpellDamage).toBeGreaterThan(expectedNonFusionDmg);
  });

  it('[RT5-P2-5] 闪避上限统一消费 PLAYER_STAT_BOUNDS.maxDodge（0.6），dodge=0.60 与 0.65 估测完全等价且均显示闪避 60%', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const playerDodge60: ShopPlayerSnapshot = {
      ...base,
      stats: { ...base.stats, dodge: 0.6 },
    };
    const playerDodge65: ShopPlayerSnapshot = {
      ...base,
      stats: { ...base.stats, dodge: 0.65 },
    };

    const est60 = estimateBossEveReadiness({ night: 6, lampTier: 1 }, playerDodge60)!;
    const est65 = estimateBossEveReadiness({ night: 6, lampTier: 1 }, playerDodge65)!;
    expect(est60).not.toBeNull();
    expect(est65).not.toBeNull();
    expect(est65).toEqual(est60);
    expect(est60.tooltipText).toContain('闪避 60%');
    expect(est65.tooltipText).toContain('闪避 60%');
    expect(est65.tooltipText).not.toContain('闪避 65%');

    // 夜市属性栏同样按 PLAYER_STAT_BOUNDS.maxDodge 截断并标 (顶)，口径零分裂
    const dodgeEntry65 = formatPlayerStatsView(playerDodge65.stats).find((e) => e.key === 'dodge')!;
    expect(dodgeEntry65.valueText).toBe('60% (顶)');
    expect(dodgeEntry65.tone).toBe('capped');
  });

  it('[RT6-P1-2] Boss 前夜候选集补 3–5 张异点散牌：纯烬 16 张牌库配燃灰窑准确估算伴弃大散牌爆发（> 2500）', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const ranks: readonly Card['rank'][] = [10, 10, 9, 8, 6, 4, 2, 1];
    const ember16: Card[] = [];
    for (let rep = 0; rep < 2; rep++) {
      for (let i = 0; i < ranks.length; i++) {
        ember16.push({
          id: `rt6_boss_hc_${rep}_${i}`,
          element: 'ember',
          rank: ranks[i]!,
          seal: 'none',
        });
      }
    }

    const est = estimateBossEveReadiness(
      { night: 6, lampTier: 1 },
      {
        ...base,
        deck: ember16,
        wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
      },
    )!;
    expect(est).not.toBeNull();
    expect(est.typicalSpellDamage).toBeGreaterThan(2500);
  });

  it('[FIX-BOSSEVE-3SECT-CLIP] Boss 前夜 5 芯跨 3 门右栏收紧门派条与卖出条高度，确保 720p 首屏 13 项属性末行「手牌上限」完整不裁切', () => {
    const doc = new MockDomDoc();
    const root = new MockDomEl(doc, 'div');
    const shop = new ShopUI();
    shop.mount(root as unknown as HTMLElement);
    try {
      const base = createInitialShopPlayer('frost_wanderer', 180);
      const threeSectPlayer: ShopPlayerSnapshot = {
        ...base,
        wicks: [
          { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
          { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
          { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
          { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
          { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
        ],
      };
      const n6State = openNightShop(
        6,
        threeSectPlayer,
        [],
        new SeededRng('n6-3sect-boss-eve-clip'),
        { lampTier: 1 },
      );
      shop.update(n6State, threeSectPlayer, { showFirstShopGuide: false });

      const backdrop = root.findByClass('iw-shop-backdrop')!;
      expect(backdrop.classList.contains('has-boss-eve')).toBe(true);
      expect(root.findAll((el) => el.classList.contains('iw-sect-pill')).length).toBeGreaterThanOrEqual(3);
      const statLines = root.findAll((el) => el.classList.contains('iw-stat-line'));
      expect(statLines.length).toBe(13);
      expect(statLines[statLines.length - 1]!.children[0]?.textContent).toContain('手牌上限');

      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      expect(cssText).toMatch(
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-shop-col\s+\.iw-sect-strip\s*\{[^}]*\}/,
      );
      expect(cssText).toMatch(
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-shop-col\s+\.iw-sect-pill\s*\{[^}]*\}/,
      );
      expect(cssText).toMatch(
        /\.iw-shop-backdrop\.has-boss-eve\s+\.iw-overview-block\s+\.iw-service-row\s+\.iw-btn-ghost\s*\{[^}]*\}/,
      );
    } finally {
      shop.destroy();
    }
  });

  it('[Q3-P3-1] Boss 前夜护甲纵深严格夹取至 PLAYER_STAT_BOUNDS.maxArmor (35)，绝不按硬编码 200 虚增抗击数', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);
    const estAt35 = estimateBossEveReadiness(
      { night: 19, lampTier: 7 },
      { ...base, stats: { ...base.stats, maxHp: 120, armor: 35, dodge: 0 } },
    )!;
    const estAt100 = estimateBossEveReadiness(
      { night: 19, lampTier: 7 },
      { ...base, stats: { ...base.stats, maxHp: 120, armor: 100, dodge: 0 } },
    )!;
    const estAt200 = estimateBossEveReadiness(
      { night: 19, lampTier: 7 },
      { ...base, stats: { ...base.stats, maxHp: 120, armor: 200, dodge: 0 } },
    )!;
    expect(estAt100.survivableHits).toBe(estAt35.survivableHits);
    expect(estAt200.survivableHits).toBe(estAt35.survivableHits);
    expect(estAt100.defensePillText).toBe(estAt35.defensePillText);
    expect(estAt200.defensePillText).toBe(estAt35.defensePillText);
  });
});
