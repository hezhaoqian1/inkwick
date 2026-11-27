import { describe, expect, it } from 'vitest';
import {
  BASE_PLAYER_STATS,
  DECK_SERVICE_PRICING,
  DUAL_SECT_SHOP_CONFIG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  FUSION_META,
  FUSION_ORDER,
  HAND_BASE_STATS,
  INK_PALETTE,
  M1_WICKS,
  SECTS,
  SHOP_ITEMS,
  SHOP_SHELF_CONFIG,
  WALKERS,
  WALKERS_BY_ID,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WICKS,
  WICKS_BY_ID,
  applyStatModifiers,
  calculateShopInterest,
  getShopRerollPrice,
  resolveFusionType,
  validateCatalogIntegrity,
} from '../../src/data';
import {
  HAND_TYPES_ASCENDING,
  type ElementType,
  type FusionType,
  type WalkerId,
} from '../../src/sim/contracts';

describe('Inkwick Content Catalog Integrity (src/data/)', () => {
  it('passes validateCatalogIntegrity() with zero errors', () => {
    const report = validateCatalogIntegrity();
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.stats).toEqual({
      wickCount: 40,
      m1WickCount: 10,
      dualSectWickCount: 6,
      wicksPerSect: {
        ember: 8,
        frost: 8,
        thunder: 8,
        shadow: 8,
        misc: 8,
      },
      walkerCount: 6,
      handCount: 10,
      fusionCount: 6,
      sealCount: 4,
      shopItemCount: 16,
    });
  });

  it('contains 40 unique wicks, balanced 8 per sect, strict 5-slot invariant, and shortEffects <= 16 chars', () => {
    expect(WICKS).toHaveLength(40);
    const ids = new Set(WICKS.map((w) => w.id));
    const names = new Set(WICKS.map((w) => w.name));
    expect(ids.size).toBe(40);
    expect(names.size).toBe(40);

    for (const wick of WICKS) {
      expect(WICKS_BY_ID[wick.id]).toBe(wick);
      expect(wick.shortEffect.length).toBeLessThanOrEqual(16);
      expect(wick.price).toBeGreaterThan(0);
      expect(wick.ruleModifiers?.extraWickSlots).toBeUndefined();
    }

    const expectedM1Names = [
      '余烬',
      '冰裂',
      '双响',
      '夜行',
      '守财灯',
      '断弦',
      '雷鸣',
      '影随',
      '拾遗',
      '逆纸',
    ];
    expect(M1_WICKS).toHaveLength(10);
    expect(M1_WICKS.map((w) => w.name).sort()).toEqual([...expectedM1Names].sort());
  });

  it('contains exactly 6 exclusive Dual-Sect (并蒂) wicks each bound to its single fusionType', () => {
    expect(DUAL_SECT_WICKS).toHaveLength(6);

    const seenPairs = new Set<FusionType>();
    for (const wick of DUAL_SECT_WICKS) {
      expect(wick.secondarySect).toBeDefined();
      expect(wick.sect).not.toBe('misc');
      expect(wick.secondarySect).not.toBe('misc');
      expect(wick.sect).not.toBe(wick.secondarySect);
      expect(['rare', 'legendary']).toContain(wick.rarity);
      expect(wick.price).toBeGreaterThanOrEqual(38);
      expect(wick.price).toBeLessThanOrEqual(45);

      const pair = resolveFusionType(
        wick.sect as ElementType,
        wick.secondarySect as ElementType,
      );
      expect(pair).not.toBeNull();
      seenPairs.add(pair!);

      const rule = wick.scoringRules?.[0];
      expect(rule?.condition?.requiresFusion).toBe(true);
      expect(rule?.condition?.fusionTypes).toEqual([pair!]);
      expect(rule?.condition?.spellElements).toBeUndefined();
      expect(rule?.mulMult).toBeGreaterThanOrEqual(1.35);
      expect(rule?.mulMult).toBeLessThanOrEqual(1.4);
    }

    expect(seenPairs.size).toBe(6);
    for (const fusion of FUSION_ORDER) {
      expect(seenPairs.has(fusion)).toBe(true);
    }
  });

  it('enforces all designer M0 balance fixes (B1-B6 and anti-degeneracy locks)', () => {
    // B1: 百家灯严守 5 槽，per_distinct_sect +0.35x
    const hundredSchools = WICKS_BY_ID.wick_hundred_schools!;
    expect(hundredSchools.ruleModifiers?.extraWickSlots).toBeUndefined();
    expect(hundredSchools.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_distinct_sect',
      mulMultStep: 0.35,
    });

    // B2: 拾遗 every=50
    const gleaner = WICKS_BY_ID.wick_gleaner!;
    expect(gleaner.eventHooks?.[0]?.params?.every).toBe(50);

    // B3: 红莲灯芯 & 无面灯芯永久乘区封顶 max=2.5 (最高 ×3.5)
    const crimsonLotus = WICKS_BY_ID.wick_crimson_lotus!;
    expect(crimsonLotus.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_stack',
      mulMultStep: 0.06,
      max: 2.5,
    });
    const facelessWick = WICKS_BY_ID.wick_faceless_wick!;
    expect(facelessWick.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_stack',
      mulMultStep: 0.15,
      max: 2.5,
    });
    expect(facelessWick.eventHooks?.[0]?.params).toMatchObject({
      every: 12,
      stacks: 1,
      spellOnly: true,
    });

    // B4: 雷鸣单一结算口，无重复 spellModifier.chipsPerChain
    const thunderRoar = WICKS_BY_ID.wick_thunder_roar!;
    expect(thunderRoar.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_thunder_chain',
      addChips: 10,
    });
    expect(thunderRoar.scoringRules?.[0]?.spellModifier).toBeUndefined();

    // B5: 冰裂仅看成牌 scoringContainsElement
    const iceCrack = WICKS_BY_ID.wick_ice_crack!;
    expect(iceCrack.scoringRules?.[0]?.condition).toEqual({
      scoringContainsElement: 'frost',
    });

    // 断弦防单牌永动
    const snapped = WICKS_BY_ID.wick_snapped_string!;
    expect(snapped.scoringRules?.[0]).toMatchObject({
      condition: { minScoringCards: 2, maxHandSizeAfterCast: 0 },
      mulMult: 2.5,
    });

    // 双引 rare/28/×1.15 + allowPairFusion
    const twinChannel = WICKS_BY_ID.wick_twin_channel!;
    expect(twinChannel.rarity).toBe('rare');
    expect(twinChannel.price).toBe(28);
    expect(twinChannel.ruleModifiers?.allowPairFusion).toBe(true);
    expect(twinChannel.scoringRules?.[0]?.mulMult).toBe(1.15);

    // 天鼓芯 ×1.25 + extraCasts=1
    const heavenDrum = WICKS_BY_ID.wick_heaven_drum!;
    expect(heavenDrum.scoringRules?.[0]).toMatchObject({
      extraCasts: 1,
      mulMult: 1.25,
    });

    // 泼墨全收 rare/30/+0.4s CD
    const allInInk = WICKS_BY_ID.wick_all_in_ink!;
    expect(allInInk.rarity).toBe('rare');
    expect(allInInk.price).toBe(30);
    expect(allInInk.ruleModifiers).toMatchObject({
      allCardsScore: true,
      castCooldownDelta: 0.4,
    });

    // 空壳灯 +0.60x per empty slot
    const hollow = WICKS_BY_ID.wick_hollow_lantern!;
    expect(hollow.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_empty_wick_slot',
      mulMultStep: 0.6,
    });

    // 剪灯煞 奇/偶/Boss 互斥
    const bossShears = WICKS_BY_ID.wick_boss_shears!;
    expect(bossShears.scoringRules).toHaveLength(3);
    expect(bossShears.scoringRules?.[0]?.condition).toEqual({
      isBossNight: false,
      nightParity: 'odd',
    });
    expect(bossShears.scoringRules?.[1]).toMatchObject({
      condition: { isBossNight: false, nightParity: 'even' },
      addChips: 25,
    });
    expect(bossShears.scoringRules?.[2]).toMatchObject({
      condition: { isBossNight: true },
      mulMult: 2,
    });

    // 双响绑定 pair/two_pair
    const doubleEcho = WICKS_BY_ID.wick_double_echo!;
    expect(doubleEcho.scoringRules?.[0]?.condition?.handTypes).toEqual(['pair', 'two_pair']);

    // 青瓷脆蒙特卡洛定调：单张琉璃牌 ×1.15、价格 24 墨（压制 3+3 玻璃大炮终局防溢出）
    const celadonGlaze = WICKS_BY_ID.wick_celadon_glaze!;
    expect(celadonGlaze.price).toBe(24);
    expect(celadonGlaze.scoringRules?.[0]).toMatchObject({
      phase: 'on_card_scored',
      condition: { cardSeals: ['glaze'] },
      mulMult: 1.15,
    });
  });

  it('defines 5 sects locked at 2/3/5 tiers aligned with ART_UI_DIRECTION palette and non-colliding labels', () => {
    expect(INK_PALETTE.xuanPaper).toBe('#E9E1CF');
    expect(INK_PALETTE.nightInk).toBe('#15120E');
    expect(INK_PALETTE.inkBlack).toBe('#1A1714');
    expect(INK_PALETTE.lanternWarm).toBe('#F2B35B');
    expect(INK_PALETTE.elements).toEqual({
      ember: '#C8412D',
      frost: '#3E7C8C',
      thunder: '#D9A72B',
      shadow: '#6B4A8A',
    });

    expect(SECTS.ember.color).toBe('#C8412D');
    expect(SECTS.frost.color).toBe('#3E7C8C');
    expect(SECTS.thunder.color).toBe('#D9A72B');
    expect(SECTS.shadow.color).toBe('#6B4A8A');
    expect(SECTS.ember.tiers[1]?.label).toBe('3烬 · 烈焰焚街');

    expect(SECTS.ember.boundElement).toBe('ember');
    expect(SECTS.frost.boundElement).toBe('frost');
    expect(SECTS.thunder.boundElement).toBe('thunder');
    expect(SECTS.shadow.boundElement).toBe('shadow');
    expect(SECTS.misc.boundElement).toBeNull();

    for (const sect of Object.values(SECTS)) {
      expect(sect.tiers.map((t) => t.requiredCount)).toEqual([2, 3, 5]);
    }
  });

  it('aligns all 10 hands with contracts.HAND_TYPES_ASCENDING and docs/BALANCE.md v0.1 anchors', () => {
    for (const handType of HAND_TYPES_ASCENDING) {
      expect(HAND_BASE_STATS[handType].handType).toBe(handType);
    }
    expect(HAND_BASE_STATS.high_card).toMatchObject({
      baseChips: 8,
      baseMult: 1,
      chipsPerLevel: 12,
      multPerLevel: 1,
    });
    expect(HAND_BASE_STATS.pair).toMatchObject({
      baseChips: 16,
      baseMult: 2,
      chipsPerLevel: 16,
      multPerLevel: 1,
    });
    expect(HAND_BASE_STATS.flush).toMatchObject({
      baseChips: 38,
      baseMult: 4,
      chipsPerLevel: 18,
      multPerLevel: 2,
    });
    expect(HAND_BASE_STATS.straight).toMatchObject({
      baseChips: 48,
      baseMult: 5,
      chipsPerLevel: 28,
      multPerLevel: 3,
    });
    expect(HAND_BASE_STATS.straight.baseChips).toBeGreaterThan(HAND_BASE_STATS.flush.baseChips);
    expect(HAND_BASE_STATS.straight.baseMult).toBeGreaterThan(HAND_BASE_STATS.flush.baseMult);
    expect(HAND_BASE_STATS.straight.chipsPerLevel).toBeGreaterThan(
      HAND_BASE_STATS.flush.chipsPerLevel,
    );
    expect(HAND_BASE_STATS.five_of_a_kind).toMatchObject({
      baseChips: 125,
      baseMult: 12,
      chipsPerLevel: 50,
      multPerLevel: 6,
    });
  });

  it('defines 4 elements, 6 fusions (using thunder_shadow), and symmetric resolveFusionType', () => {
    expect(Object.keys(ELEMENT_META)).toHaveLength(4);
    expect(Object.keys(FUSION_META)).toHaveLength(6);
    expect(ELEMENT_META.ember.primaryColor).toBe('#C8412D');
    expect(ELEMENT_META.frost.primaryColor).toBe('#3E7C8C');
    expect(ELEMENT_META.thunder.primaryColor).toBe('#D9A72B');
    expect(ELEMENT_META.shadow.primaryColor).toBe('#6B4A8A');
    expect(FUSION_META.ember_frost.name).toBe('蒸汽爆');
    expect(FUSION_META.thunder_shadow.name).toBe('暗雷');

    expect(resolveFusionType('ember', 'frost')).toBe('ember_frost');
    expect(resolveFusionType('frost', 'ember')).toBe('ember_frost');
    expect(resolveFusionType('thunder', 'shadow')).toBe('thunder_shadow');
    expect(resolveFusionType('shadow', 'thunder')).toBe('thunder_shadow');
    expect(resolveFusionType('ember', 'ember')).toBeNull();
  });

  it('defines all 4 active wax seals with ink_seal anti-chain-burnout lock', () => {
    expect(WAX_SEAL_ORDER).toEqual(['gold_wax', 'cinnabar', 'glaze', 'ink_seal']);
    expect(WAX_SEALS.gold_wax.bonusChips).toBe(30);
    expect(WAX_SEALS.cinnabar.bonusAddMult).toBe(4);
    expect(WAX_SEALS.glaze.bonusMulMult).toBe(1.5);
    expect(WAX_SEALS.glaze.breakChance).toBe(0.2);
    expect(WAX_SEALS.ink_seal.triggerOnBurnOrDiscard).toBe(true);
    expect(WAX_SEALS.ink_seal.burnOrDiscardEffect).toMatchObject({
      inkBurstChips: 35,
      drawOnDiscardIfNotFull: 1,
      drawOnBurnout: 0,
    });
  });

  it('covers all 6 contracts.WalkerId entries and enforces PlayerStats units & clamp bounds', () => {
    const expectedIds: WalkerId[] = [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
      'gambler',
    ];
    expect(WALKERS.map((w) => w.id)).toEqual(expectedIds);

    expect(WALKERS_BY_ID.book_burner.emberCardChipMult).toBe(1.5);
    expect(
      applyStatModifiers(BASE_PLAYER_STATS, [WALKERS_BY_ID.book_burner.statModifiers]).maxHp,
    ).toBe(80);

    expect(WALKERS_BY_ID.frost_wanderer.startingNightExtraFrostCards).toBe(2);
    expect(
      applyStatModifiers(BASE_PLAYER_STATS, [WALKERS_BY_ID.frost_wanderer.statModifiers]).moveSpeed,
    ).toBe(216);

    expect(WALKERS_BY_ID.thunder_disciple.weaponSlots).toBe(4);
    expect(WALKERS_BY_ID.thunder_disciple.thunderChainBonus).toBe(2);
    expect(WALKERS_BY_ID.faceless_actor.shadowDrawWeightMult).toBe(2);
    expect(WALKERS_BY_ID.faceless_actor.nightEndInkLossRate).toBe(0.03);
    expect(WALKERS_BY_ID.gambler.nightStartRandomTempWick).toBe(true);
    expect(WALKERS_BY_ID.gambler.shopPriceMult).toBe(1.15);

    const extreme = applyStatModifiers(BASE_PLAYER_STATS, [
      { dodge: 0.95, drawSpeed: 5.0, critChance: 1.5, damagePct: -2.0 },
    ]);
    expect(extreme.dodge).toBe(0.6);
    expect(extreme.drawSpeed).toBe(2.0);
    expect(extreme.critChance).toBe(1.0);
    expect(extreme.damagePct).toBe(0.2);
  });

  it('defines night market rules, tightened incinerate pricing, disabled M0 random dual-sect affixes, and 16 items covering all 13 stats', () => {
    expect(SHOP_SHELF_CONFIG).toEqual({
      weapons: 2,
      wicks: 2,
      items: 2,
      cardPacks: 1,
      manuals: 1,
    });
    expect(DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks).toBe(2);
    expect(DUAL_SECT_SHOP_CONFIG.forbidMiscDualSect).toBe(true);
    expect(DUAL_SECT_SHOP_CONFIG.forbidSameSect).toBe(true);
    expect(DUAL_SECT_SHOP_CONFIG.randomAffixChanceByPhase).toEqual({
      early: 0,
      mid: 0,
      late: 0,
    });
    expect(DECK_SERVICE_PRICING).toMatchObject({
      incinerateBasePrice: 16,
      incinerateIncrement: 6,
      incineratePerNightLimit: 1,
      minDeckSize: 15,
    });

    expect(calculateShopInterest(0)).toBe(0);
    expect(calculateShopInterest(24)).toBe(0);
    expect(calculateShopInterest(25)).toBe(1);
    expect(calculateShopInterest(125)).toBe(5);
    expect(calculateShopInterest(500)).toBe(5);

    expect(getShopRerollPrice(1, 0)).toBe(4);
    expect(getShopRerollPrice(1, 2)).toBe(8);
    expect(getShopRerollPrice(1, 0, 1.15)).toBe(5);

    expect(SHOP_ITEMS).toHaveLength(16);
    const touchedStats = new Set<string>();
    for (const item of SHOP_ITEMS) {
      for (const key of Object.keys(item.statModifiers)) {
        touchedStats.add(key.replace(/Pct$/, ''));
      }
    }
    const all13Stats = [
      'maxHp',
      'hpRegen',
      'armor',
      'dodge',
      'moveSpeed',
      'damage',
      'attackSpeed',
      'range',
      'critChance',
      'luck',
      'pickupRange',
      'drawSpeed',
      'handLimit',
    ];
    for (const stat of all13Stats) {
      expect(touchedStats.has(stat)).toBe(true);
    }
  });
});
