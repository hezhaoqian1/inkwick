import { describe, expect, it } from 'vitest';
import { WICKS_BY_ID } from '../../src/data';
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
  rerollShop,
  syncShopPriceMult,
  type ShopPlayerSnapshot,
  type ShopState,
} from '../../src/sim/shop';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  estimateBossEveReadiness,
  formatBossEvePackImpactBadge,
  formatShopLampTierPill,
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
    expect(n19L1.bossMaxHp).toBe(900_000);
    expect(n19L7.bossMaxHp).toBe(1_260_000);
    expect(n19L10.bossMaxHp).toBe(1_395_000);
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
      slotIndex: 4, // wick_boss_shears (Boss 夜 ×2.0)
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

    // 2. tierDelta < 0 && offensePctDelta > 0：高输出但恰好卡在 4 击承伤线（136 HP / 34 伤 = 4 击），购入扣血加伤器物「百劫丹炉」(-14 HP → 122 HP = 3 击偏脆) 致降档（胜算充裕 → 可堪一战），严格判 downgrade
    const borderlineHpPlayer: ShopPlayerSnapshot = {
      ...cappedPlayer,
      ownedItemIds: [],
      extraStatModifiers: [{ maxHp: 36 }],
      stats: { ...cappedPlayer.stats, maxHp: 136, armor: 0, damagePct: 1.8 },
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
});
