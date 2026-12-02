import { describe, expect, it } from 'vitest';
import { WICKS_BY_ID } from '../../src/data';
import { SeededRng } from '../../src/sim/core/rng';
import { createDefaultMetaSave, createRunSessionSetup } from '../../src/sim/meta';
import {
  createInitialShopPlayer,
  openNightShop,
  rerollShop,
  syncShopPriceMult,
  type ShopPlayerSnapshot,
  type ShopState,
} from '../../src/sim/shop';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  estimateBossEveReadiness,
  formatShopLampTierPill,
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

  addEventListener(): void {}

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
});
