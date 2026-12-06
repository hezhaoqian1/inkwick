import { describe, expect, it } from 'vitest';
import {
  BASE_PLAYER_STATS,
  CARD_PACK_CATALOG,
  CARD_PACK_RARITY_WEIGHTS_BY_PHASE,
  CARD_PACKS_BY_ID,
  DECK_SERVICE_PRICING,
  DUAL_SECT_SHOP_CONFIG,
  DUAL_SECT_WICKS,
  ELEMENT_META,
  FUSION_META,
  FUSION_ORDER,
  HAND_BASE_STATS,
  INK_PALETTE,
  ITEM_RARITY_WEIGHTS_BY_PHASE,
  M1_WICKS,
  MANUAL_PACK_CATALOG,
  MANUAL_PACK_RARITY_WEIGHTS_BY_PHASE,
  MANUAL_PACKS_BY_ID,
  PLAYER_STAT_BOUNDS,
  SECTS,
  SHOP_ITEMS,
  SHOP_ITEMS_BY_ID,
  SHOP_SHELF_CONFIG,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  WALKERS,
  WALKERS_BY_ID,
  WALKER_SIGNATURE_SECT,
  WAX_SEALS,
  WAX_SEAL_ORDER,
  WEAPON_SHOP_AFFINITY_CONFIG,
  WICKS,
  WICKS_BY_ID,
  WICK_ROLE_TAGS_BY_SECT,
  WICK_SHOP_AFFINITY_CONFIG,
  applyStatModifiers,
  calculateShopInterest,
  deriveWickSynergyTag,
  formatWeaponTierStatSummary,
  getShopRerollPrice,
  resolveFusionType,
  validateCatalogIntegrity,
} from '../../src/data';
import { WEAPON_DEFS } from '../../src/sim/combat/stats';
import { BOOK_BURNER_EMBER_CHIP_MULT } from '../../src/sim/cards/scoring';
import {
  HAND_TYPES_ASCENDING,
  type ElementType,
  type FusionType,
  type WalkerId,
  type WeaponTier,
} from '../../src/sim/contracts';

describe('Inkwick Content Catalog Integrity (src/data/)', () => {
  it('passes validateCatalogIntegrity() with zero errors', () => {
    const report = validateCatalogIntegrity();
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.stats).toEqual({
      wickCount: 43,
      m1WickCount: 10,
      dualSectWickCount: 6,
      wicksPerSect: {
        ember: 8,
        frost: 8,
        thunder: 8,
        shadow: 8,
        misc: 11,
      },
      walkerCount: 7,
      handCount: 10,
      fusionCount: 6,
      sealCount: 4,
      shopItemCount: 32,
      cardPackCount: 6,
      manualPackCount: 5,
      weaponSpecCount: 8,
    });
  });

  it('contains 43 unique wicks (40 universal balanced 8 per sect + 3 formation_master exclusive), strict 5-slot invariant, and shortEffects <= 16 chars', () => {
    expect(WICKS).toHaveLength(43);
    const ids = new Set(WICKS.map((w) => w.id));
    const names = new Set(WICKS.map((w) => w.name));
    expect(ids.size).toBe(43);
    expect(names.size).toBe(43);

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

    // 第六轮非蒸汽并蒂融合校准：并蒂·霜电铃与霜雷破法术系数补强（严守并蒂 ×1.35–×1.40 防膨胀锁）
    expect(WICKS_BY_ID.wick_dual_frost_thunder?.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { requiresFusion: true, fusionTypes: ['frost_thunder'] },
      addChips: 30,
      addMult: 6,
      mulMult: 1.4,
      spellModifier: { frozenTargetDamageMult: 1.4, chainBonus: 3 },
    });
    expect(FUSION_META.frost_thunder.spellMultiplier).toBe(1.35);

    // 第七轮收尾并蒂融合校准（补完 6/6 融合覆盖）：并蒂·暗雷芯与暗雷法术系数补强（严守并蒂 ×1.35–×1.40 防膨胀锁）
    expect(WICKS_BY_ID.wick_dual_thunder_shadow?.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { requiresFusion: true, fusionTypes: ['thunder_shadow'] },
      addChips: 20,
      addMult: 3,
      mulMult: 1.4,
      spellModifier: { chainBonus: 4, critChanceBonus: 0.15, lifestealBonus: 0.03 },
    });
    expect(FUSION_META.thunder_shadow.spellMultiplier).toBe(1.35);
  });

  it('enforces all designer M0 balance fixes (B1-B6 and anti-degeneracy locks)', () => {
    // B1: 百家灯严守 5 槽，per_distinct_sect +2倍 +0.5x（5门齐聚 +10倍 ×3.5，匹配 44 墨传说定位）
    const hundredSchools = WICKS_BY_ID.wick_hundred_schools!;
    expect(hundredSchools.ruleModifiers?.extraWickSlots).toBeUndefined();
    expect(hundredSchools.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_distinct_sect',
      addMult: 2,
      mulMultStep: 0.5,
    });

    // 拾遗回调至 every=40，拉开守财灯中期稳底 vs 拾遗长夜无限成长张力
    const gleaner = WICKS_BY_ID.wick_gleaner!;
    expect(gleaner.eventHooks?.[0]?.params?.every).toBe(40);

    // 守财灯升格 uncommon/22 墨，每 10 墨 +1 倍率（上限 +18，补强五杂经济底盘）
    const miserLamp = WICKS_BY_ID.wick_miser_lamp!;
    expect(miserLamp.rarity).toBe('uncommon');
    expect(miserLamp.price).toBe(22);
    expect(miserLamp.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_ink_drops',
      per: 10,
      addMult: 1,
      max: 18,
    });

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
      maxPerTick: 2,
    });

    // P0 防刷爆锁：影随严守仅法术暴击 + 2.5s 内置冷却 + 单 tick 至多 1 次判定
    const shadowFollow = WICKS_BY_ID.wick_shadow_follow!;
    expect(shadowFollow.eventHooks?.[0]?.params).toMatchObject({
      element: 'shadow',
      chance: 0.35,
      spellOnly: true,
      cooldownSec: 2.5,
      maxAttemptsPerTick: 1,
    });

    // B4: 雷鸣单一结算口，无重复 spellModifier.chipsPerChain（三套牌组校准后每跳 +14 筹码）
    const thunderRoar = WICKS_BY_ID.wick_thunder_roar!;
    expect(thunderRoar.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_thunder_chain',
      addChips: 14,
    });
    expect(thunderRoar.scoringRules?.[0]?.spellModifier).toBeUndefined();

    // B5: 冰裂仅看成牌 scoringContainsElement
    const iceCrack = WICKS_BY_ID.wick_ice_crack!;
    expect(iceCrack.scoringRules?.[0]?.condition).toEqual({
      scoringContainsElement: 'frost',
    });

    // 断弦防单牌永动 + 第八轮清手终结补强（+25筹 ×3.0 范围×1.35）
    const snapped = WICKS_BY_ID.wick_snapped_string!;
    expect(snapped.scoringRules?.[0]).toMatchObject({
      condition: { minScoringCards: 2, maxHandSizeAfterCast: 0 },
      addChips: 25,
      mulMult: 3,
      spellModifier: { aoeRadiusMult: 1.35 },
    });

    // 疾风符：速摸快施 + 手牌≤4张成牌≥2增幅（对 1 张散牌急躁型 0% 泄利）
    const quickDraw = WICKS_BY_ID.wick_quick_draw!;
    expect(quickDraw.ruleModifiers).toMatchObject({
      drawIntervalMult: 0.75,
      castCooldownDelta: -0.25,
    });
    expect(quickDraw.scoringRules?.[0]).toEqual({
      phase: 'on_score',
      condition: { minScoringCards: 2, maxHandSizeBeforeCast: 4 },
      addChips: 25,
      addMult: 5,
    });

    // 双引 uncommon/22 + allowPairFusion：对子融合 ×1.20 vs ≥4张计分融合 ×1.68（收口对子白嫖、推向两对/葫芦）
    const twinChannel = WICKS_BY_ID.wick_twin_channel!;
    expect(twinChannel.rarity).toBe('uncommon');
    expect(twinChannel.price).toBe(22);
    expect(twinChannel.ruleModifiers?.allowPairFusion).toBe(true);
    expect(twinChannel.scoringRules?.[0]?.mulMult).toBe(1.2);
    expect(twinChannel.scoringRules?.[1]?.mulMult).toBe(1.68);

    // 天鼓芯 ×1.12 + extraCasts=1（温和压平惊雷顺子领跑）
    const heavenDrum = WICKS_BY_ID.wick_heaven_drum!;
    expect(heavenDrum.scoringRules?.[0]).toMatchObject({
      extraCasts: 1,
      mulMult: 1.12,
    });

    // 泼墨全收 rare/30/+0.25s CD + ≥3张散牌 +60筹 +8倍 ×2.6 范围×1.4（0 泄利给 1-2 张散牌急躁型）
    const allInInk = WICKS_BY_ID.wick_all_in_ink!;
    expect(allInInk.rarity).toBe('rare');
    expect(allInInk.price).toBe(30);
    expect(allInInk.ruleModifiers).toMatchObject({
      allCardsScore: true,
      castCooldownDelta: 0.25,
    });
    expect(allInInk.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['high_card'], minScoringCards: 3 },
      addChips: 60,
      addMult: 8,
      mulMult: 2.6,
      spellModifier: { aoeRadiusMult: 1.4 },
    });

    // 空壳灯 +0.60x per empty slot
    const hollow = WICKS_BY_ID.wick_hollow_lantern!;
    expect(hollow.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_empty_wick_slot',
      mulMultStep: 0.6,
    });

    // 剪灯煞 奇/偶/Boss 互斥 + 独立三条系 ×1.25（校准 Boss 夜双乘区防 5× 碾压）
    const bossShears = WICKS_BY_ID.wick_boss_shears!;
    expect(bossShears.scoringRules).toHaveLength(4);
    expect(bossShears.scoringRules?.[0]?.condition).toEqual({
      isBossNight: false,
      nightParity: 'odd',
    });
    expect(bossShears.scoringRules?.[1]).toMatchObject({
      condition: { isBossNight: false, nightParity: 'even' },
      addChips: 40,
      addMult: 2,
    });
    expect(bossShears.scoringRules?.[2]).toMatchObject({
      condition: { isBossNight: true },
      mulMult: 1.45,
      spellModifier: { critChanceBonus: 0.08 },
    });
    expect(bossShears.scoringRules?.[3]).toMatchObject({
      phase: 'on_score',
      condition: {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
      },
      mulMult: 1.25,
    });

    // 双响 M2：两对/葫芦 extraCasts=1，对子 +5 倍
    const doubleEcho = WICKS_BY_ID.wick_double_echo!;
    expect(doubleEcho.scoringRules).toHaveLength(2);
    expect(doubleEcho.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['two_pair', 'full_house'] },
      extraCasts: 1,
    });
    expect(doubleEcho.scoringRules?.[1]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['pair'] },
      addMult: 5,
    });

    // 断桥雪 4张成同素 +50筹 ×1.42；冰裂额外同素 +12倍；藏霜袖留霜 +4倍；寒砚每张霜牌 +28筹
    const snowBridge = WICKS_BY_ID.wick_snow_bridge!;
    expect(snowBridge.ruleModifiers?.flushMinCards).toBe(4);
    expect(snowBridge.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['flush', 'straight_flush'] },
      addChips: 50,
      mulMult: 1.42,
    });
    expect(iceCrack.scoringRules?.[1]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['flush', 'straight_flush'] },
      addMult: 12,
    });
    expect(WICKS_BY_ID.wick_frozen_sleeve?.scoringRules?.[0]).toMatchObject({
      phase: 'on_held_card',
      condition: { cardElements: ['frost'] },
      addMult: 4,
    });
    expect(WICKS_BY_ID.wick_winter_ink?.scoringRules?.[0]).toMatchObject({
      phase: 'on_card_scored',
      condition: { cardElements: ['frost'] },
      addChips: 28,
    });

    // 步雷诀 4张成顺 (uncommon 22 墨) + 冲刺顺子/同元素顺子 +40筹+4倍
    const stepLightning = WICKS_BY_ID.wick_step_lightning!;
    expect(stepLightning.rarity).toBe('uncommon');
    expect(stepLightning.price).toBe(22);
    expect(stepLightning.ruleModifiers?.straightMinCards).toBe(4);
    expect(stepLightning.scoringRules?.[0]).toMatchObject({
      condition: { minDashesRecently: 1, handTypes: ['straight', 'straight_flush'] },
      addChips: 40,
      addMult: 4,
    });

    // 暗针（小点+3倍防14墨超模）& 纸面具追加三条系加成
    const ghostNeedle = WICKS_BY_ID.wick_ghost_needle!;
    expect(ghostNeedle.scoringRules?.[0]).toMatchObject({
      phase: 'on_card_scored',
      condition: { cardRanks: [1, 2, 3] },
      addMult: 3,
    });
    expect(ghostNeedle.scoringRules?.[1]).toMatchObject({
      phase: 'on_score',
      condition: {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
      },
      addChips: 35,
    });
    const paperMask = WICKS_BY_ID.wick_paper_mask!;
    expect(paperMask.scoringRules?.[0]).toMatchObject({
      phase: 'on_card_scored',
      condition: { cardElements: ['shadow'] },
      addChips: 14,
    });
    expect(paperMask.scoringRules?.[2]).toMatchObject({
      phase: 'on_score',
      condition: {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
      },
      addMult: 5,
      spellModifier: { critChanceBonus: 0.12 },
    });
    expect(WICKS_BY_ID.wick_night_walker?.scoringRules?.[0]).toMatchObject({
      phase: 'on_score',
      condition: { minDashesRecently: 1 },
      addChips: 35,
      addMult: 6,
    });

    // 燃灰窑保留燃尽叠倍率 + 非成牌每张 +45筹+5倍 + 散牌伴弃>=2 ×2.65（0 泄露给 1 张散牌急躁型）；朱砂炉每烬牌 +5筹
    const ashKiln = WICKS_BY_ID.wick_ash_kiln!;
    expect(ashKiln.scoringRules).toHaveLength(3);
    expect(ashKiln.scoringRules?.[1]?.dynamic).toEqual({
      kind: 'per_non_scoring_card',
      addChips: 45,
      addMult: 5,
    });
    expect(ashKiln.scoringRules?.[2]).toMatchObject({
      phase: 'on_score',
      condition: { handTypes: ['high_card'], minNonScoringCards: 2 },
      mulMult: 2.65,
    });
    expect(WICKS_BY_ID.wick_cinnabar_furnace?.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_element_in_deck',
      element: 'ember',
      addChips: 5,
    });

    // 青瓷脆：严守单张琉璃 ×1.15 指数上限与 24 墨定价，防前中期单件爆炸与 3+3 蒸汽爆超标（+8筹 ×1.15）
    const celadonGlaze = WICKS_BY_ID.wick_celadon_glaze!;
    expect(celadonGlaze.price).toBe(24);
    expect(celadonGlaze.scoringRules?.[0]).toEqual({
      phase: 'on_card_scored',
      condition: { cardSeals: ['glaze'] },
      addChips: 8,
      mulMult: 1.15,
    });
  });

  it('defines 5 sects locked at 2/3/5 tiers aligned with ART_UI_DIRECTION palette and M2 handTypeBonus specializations', () => {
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
      for (const tier of sect.tiers) {
        expect(tier.handTypeBonus).toBeDefined();
      }
    }

    expect(SECTS.ember.tiers.map((t) => t.handTypeBonus)).toEqual([
      { handTypes: ['high_card', 'two_pair'], addMult: 4, addChipsPerNonScoringCard: 15 },
      { handTypes: ['high_card', 'two_pair'], addMult: 10, addChipsPerNonScoringCard: 15 },
      { handTypes: ['high_card', 'two_pair'], addMult: 20, addChipsPerNonScoringCard: 15 },
    ]);
    for (const tier of SECTS.ember.tiers) {
      expect(tier.description).toContain('≥3张散牌 / 两对');
    }
    expect(SECTS.frost.tiers.map((t) => t.handTypeBonus)).toEqual([
      { handTypes: ['flush', 'straight_flush'], mulMult: 1.25 },
      { handTypes: ['flush', 'straight_flush'], mulMult: 1.46 },
      { handTypes: ['flush', 'straight_flush'], mulMult: 1.5 },
    ]);
    expect(SECTS.thunder.tiers.map((t) => t.handTypeBonus)).toEqual([
      { handTypes: ['straight', 'straight_flush'], mulMult: 1.16 },
      { handTypes: ['straight', 'straight_flush'], mulMult: 1.24 },
      { handTypes: ['straight', 'straight_flush'], mulMult: 1.32 },
    ]);
    expect(SECTS.shadow.tiers.map((t) => t.handTypeBonus)).toEqual([
      {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        mulMult: 1.32,
      },
      {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        mulMult: 1.48,
      },
      {
        handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        mulMult: 1.5,
      },
    ]);
    // 校准后 5 霜 ×2.05 / 5 影 ×2.00 与 5 雷 ×2.00 三足鼎立，2/3霜与2/3影平滑补强不抬升 5档终局天花板
    expect(SECTS.frost.tiers.map((t) => t.addChips)).toEqual([35, 75, 140]);
    expect(SECTS.frost.tiers[1]!.mulMult).toBe(1.3);
    expect(SECTS.frost.tiers[2]!.mulMult).toBe(2.05);
    expect(SECTS.shadow.tiers.map((t) => t.mulMult)).toEqual([1.24, 1.54, 2.0]);
    expect(SECTS.misc.tiers.map((t) => t.mulMult ?? 1)).toEqual([1, 1.2, 1.42]);
    expect(SECTS.misc.tiers.map((t) => t.handTypeBonus)).toEqual([
      { handTypes: ['two_pair', 'full_house'], requiresFusion: true, mulMult: 1.35 },
      { handTypes: ['two_pair', 'full_house'], requiresFusion: true, mulMult: 1.55 },
      { handTypes: ['two_pair', 'full_house'], requiresFusion: true, mulMult: 1.6 },
    ]);

    // 5 门派终极基石接线（对齐 contracts.ts 7ab911b 4 个可选布尔字段，严守仅 5 档开启）
    expect(SECTS.ember.tiers[2]!.spellModifier?.emberDetonateKeystone).toBe(true);
    expect(SECTS.frost.tiers[2]!.spellModifier?.frostShatterKeystone).toBe(true);
    expect(SECTS.thunder.tiers[2]!.spellModifier?.thunderBounceKeystone).toBe(true);
    expect(SECTS.shadow.tiers[2]!.spellModifier?.shadowOvercritKeystone).toBe(true);
    for (const sect of [SECTS.ember, SECTS.frost, SECTS.thunder, SECTS.shadow]) {
      for (const lowTier of [sect.tiers[0]!, sect.tiers[1]!]) {
        expect(lowTier.spellModifier?.emberDetonateKeystone).toBeUndefined();
        expect(lowTier.spellModifier?.frostShatterKeystone).toBeUndefined();
        expect(lowTier.spellModifier?.thunderBounceKeystone).toBeUndefined();
        expect(lowTier.spellModifier?.shadowOvercritKeystone).toBeUndefined();
      }
    }
    for (const miscTier of SECTS.misc.tiers) {
      expect(miscTier.spellModifier?.emberDetonateKeystone).toBeUndefined();
      expect(miscTier.spellModifier?.frostShatterKeystone).toBeUndefined();
      expect(miscTier.spellModifier?.thunderBounceKeystone).toBeUndefined();
      expect(miscTier.spellModifier?.shadowOvercritKeystone).toBeUndefined();
    }
  });

  it('keeps all 10 hands Lv.1 base stats unchanged while enforcing M2.2 differentiated manual growth slopes', () => {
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
      chipsPerLevel: 14,
      multPerLevel: 1,
    });
    expect(HAND_BASE_STATS.two_pair).toMatchObject({
      baseChips: 26,
      baseMult: 3,
      chipsPerLevel: 32,
      multPerLevel: 3,
    });
    expect(HAND_BASE_STATS.three_of_a_kind).toMatchObject({
      baseChips: 34,
      baseMult: 3,
      chipsPerLevel: 30,
      multPerLevel: 3,
    });
    expect(HAND_BASE_STATS.flush).toMatchObject({
      baseChips: 38,
      baseMult: 4,
      chipsPerLevel: 32,
      multPerLevel: 3,
    });
    expect(HAND_BASE_STATS.straight).toMatchObject({
      baseChips: 48,
      baseMult: 5,
      chipsPerLevel: 38,
      multPerLevel: 4,
    });
    expect(HAND_BASE_STATS.full_house).toMatchObject({
      baseChips: 62,
      baseMult: 6,
      chipsPerLevel: 40,
      multPerLevel: 4,
    });
    expect(HAND_BASE_STATS.four_of_a_kind).toMatchObject({
      baseChips: 78,
      baseMult: 8,
      chipsPerLevel: 45,
      multPerLevel: 5,
    });
    expect(HAND_BASE_STATS.straight_flush).toMatchObject({
      baseChips: 105,
      baseMult: 10,
      chipsPerLevel: 55,
      multPerLevel: 6,
    });
    expect(HAND_BASE_STATS.five_of_a_kind).toMatchObject({
      baseChips: 125,
      baseMult: 12,
      chipsPerLevel: 60,
      multPerLevel: 7,
    });
    expect(HAND_BASE_STATS.straight.baseChips).toBeGreaterThan(HAND_BASE_STATS.flush.baseChips);
    expect(HAND_BASE_STATS.straight.baseMult).toBeGreaterThan(HAND_BASE_STATS.flush.baseMult);
    expect(HAND_BASE_STATS.straight.chipsPerLevel).toBeGreaterThan(
      HAND_BASE_STATS.flush.chipsPerLevel,
    );

    // 牌型终乘威能阶梯（0.30 -> 2.20）
    const expectedHandPowerMults = {
      high_card: 0.3,
      pair: 1.1,
      two_pair: 1.48,
      three_of_a_kind: 1.5,
      flush: 1.52,
      straight: 1.62,
      full_house: 1.72,
      four_of_a_kind: 1.85,
      straight_flush: 2.0,
      five_of_a_kind: 2.2,
    };
    for (const handType of HAND_TYPES_ASCENDING) {
      expect(HAND_BASE_STATS[handType].handPowerMult).toBe(expectedHandPowerMults[handType]);
    }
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

  it('covers all 7 contracts.WalkerId entries and enforces PlayerStats units & clamp bounds', () => {
    const expectedIds: WalkerId[] = [
      'lantern_bearer',
      'book_burner',
      'frost_wanderer',
      'thunder_disciple',
      'faceless_actor',
      'gambler',
      'formation_master',
    ];
    expect(WALKERS.map((w) => w.id)).toEqual(expectedIds);

    // 阵图师第 7 位行者属性与专属灯芯护栏校验
    const fm = WALKERS_BY_ID.formation_master;
    expect(fm.weaponSlots).toBe(5);
    expect(fm.unlockCondition.achievementId).toBe('ach_defeat_night_14_boss');
    const fmStart = applyStatModifiers(BASE_PLAYER_STATS, [fm.statModifiers]);
    expect(fmStart.maxHp).toBe(90);
    expect(fmStart.moveSpeed).toBe(264);
    expect(fmStart.attackSpeed).toBeCloseTo(0.85, 4);

    // 焚书生方案 A：烬牌筹码翻倍（×2，与 scoring.ts 常量单一真相源对齐）、+8% 伤倍、固定初始生命 -15 且后续加血器物全额不打折
    expect(WALKERS_BY_ID.book_burner.emberCardChipMult).toBe(BOOK_BURNER_EMBER_CHIP_MULT);
    expect(WALKERS_BY_ID.book_burner.emberCardChipMult).toBe(2.0);
    const bookBurnerStart = applyStatModifiers(BASE_PLAYER_STATS, [
      WALKERS_BY_ID.book_burner.statModifiers,
    ]);
    expect(bookBurnerStart.maxHp).toBe(85);
    expect(bookBurnerStart.damagePct).toBeCloseTo(1.08, 4);
    const bookBurnerWithOil = applyStatModifiers(BASE_PLAYER_STATS, [
      WALKERS_BY_ID.book_burner.statModifiers,
      SHOP_ITEMS_BY_ID.soul_lantern_oil!.statModifiers,
    ]);
    expect(bookBurnerWithOil.maxHp).toBe(85 + 45);

    // §18 稀有组合护栏目录校验：玄冰魄 6 张上限、盘龙电灯 +600 筹上限、泼墨全收↔燃灰窑互斥提示
    expect(WICKS_BY_ID.wick_eternal_rime!.scoringRules?.[0]?.maxTriggersPerCast).toBe(6);
    expect(WICKS_BY_ID.wick_coil_lantern!.scoringRules?.[0]?.dynamic).toEqual({
      kind: 'per_stack',
      addChips: 12,
      max: 600,
    });
    expect(WICKS_BY_ID.wick_all_in_ink!.description).toContain('燃灰窑');
    expect(WICKS_BY_ID.wick_ash_kiln!.description).toContain('泼墨全收');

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

  it('defines night market rules, tightened incinerate pricing, disabled M0 random dual-sect affixes, and 32 curated items covering all 13 stats', () => {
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
      dyeBasePrice: 12,
      dyeIncrement: 4,
      dyePerNightLimit: 1,
      tuneBasePrice: 10,
      tuneIncrement: 3,
      tunePerNightLimit: 1,
      duplicateBasePrice: 18,
      duplicateIncrement: 6,
      duplicatePerNightLimit: 1,
      maxDeckSize: 52,
      maxCopiesPerRankElement: 6,
      manualPackPrice: 16,
    });

    expect(calculateShopInterest(0)).toBe(0);
    expect(calculateShopInterest(24)).toBe(0);
    expect(calculateShopInterest(25)).toBe(1);
    expect(calculateShopInterest(125)).toBe(5);
    expect(calculateShopInterest(500)).toBe(5);

    expect(getShopRerollPrice(1, 0)).toBe(4);
    expect(getShopRerollPrice(1, 2)).toBe(8);
    expect(getShopRerollPrice(1, 0, 1.15)).toBe(5);
    expect(getShopRerollPrice(2, 0)).toBe(4);
    expect(getShopRerollPrice(2, 1)).toBe(6);

    // N3+ 分阶段刷新定价与第 4 刷起防狂刷二阶加价（N1–N2 保持 4/6/8 不变）
    expect(getShopRerollPrice(3, 0)).toBe(5);
    expect(getShopRerollPrice(3, 1)).toBe(8);
    expect(getShopRerollPrice(3, 2)).toBe(11);
    expect(getShopRerollPrice(3, 3)).toBe(16); // 第 4 刷：5 + 9 + 2
    expect(getShopRerollPrice(10, 0)).toBe(8);
    expect(getShopRerollPrice(10, 1)).toBe(12);
    expect(getShopRerollPrice(10, 3)).toBe(24); // 8 + 12 + 4
    expect(getShopRerollPrice(19, 0)).toBe(13);
    expect(getShopRerollPrice(19, 1)).toBe(19);
    expect(getShopRerollPrice(19, 3)).toBe(37); // 13 + 18 + 6
    expect(getShopRerollPrice(19, 4)).toBe(55); // 13 + 24 + 18

    expect(ITEM_RARITY_WEIGHTS_BY_PHASE.early.legendary).toBe(0);
    expect(ITEM_RARITY_WEIGHTS_BY_PHASE.mid.legendary).toBeGreaterThan(0);
    expect(ITEM_RARITY_WEIGHTS_BY_PHASE.late.legendary).toBeGreaterThan(
      ITEM_RARITY_WEIGHTS_BY_PHASE.mid.legendary,
    );

    expect(SHOP_ITEMS).toHaveLength(32);
    const rarityCounts = { common: 0, uncommon: 0, rare: 0, legendary: 0 };
    const touchedStats = new Set<string>();
    const pctKeys = new Set([
      'dodge',
      'moveSpeedPct',
      'damagePct',
      'attackSpeed',
      'range',
      'critChance',
      'pickupRangePct',
      'drawSpeed',
    ]);
    const labelMap: Record<string, string> = {
      maxHp: '最大生命',
      hpRegen: '生命回复/秒',
      armor: '护甲',
      dodge: '闪避',
      moveSpeedPct: '移速',
      damagePct: '伤害',
      attackSpeed: '攻速',
      range: '射程',
      critChance: '暴击',
      luck: '幸运',
      pickupRangePct: '拾取范围',
      drawSpeed: '摸牌速度',
      handLimit: '手牌上限',
    };

    for (const item of SHOP_ITEMS) {
      expect(SHOP_ITEMS_BY_ID[item.id]).toBe(item);
      rarityCounts[item.rarity] += 1;
      expect(item.pros.length).toBeGreaterThan(0);
      expect(item.flavor.trim().length).toBeGreaterThan(0);
      expect(item.synergyTag && item.synergyTag.trim().length > 0).toBe(true);

      const expectedPros: string[] = [];
      const expectedCons: string[] = [];
      for (const [key, rawVal] of Object.entries(item.statModifiers)) {
        if (rawVal === undefined || rawVal === 0) continue;
        touchedStats.add(key.replace(/Pct$/, ''));
        const isPct = pctKeys.has(key);
        const absDisplay = isPct ? `${Math.round(Math.abs(rawVal) * 100)}%` : `${Math.abs(rawVal)}`;
        const formatted = `${rawVal > 0 ? '+' : '-'}${absDisplay} ${labelMap[key]}`;
        if (rawVal > 0) {
          expectedPros.push(formatted);
        } else {
          expectedCons.push(formatted);
        }
      }
      expect(item.pros).toEqual(expectedPros);
      expect(item.cons).toEqual(expectedCons);
    }

    expect(rarityCounts).toEqual({
      common: 10,
      uncommon: 10,
      rare: 8,
      legendary: 4,
    });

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

    // 审计复现 3.4：断桥雪与步雷诀文案如实说明单件仅降同元素/顺子门槛，双件联用方可 4 张成同元素顺子
    const snowBridgeDesc = WICKS_BY_ID.wick_snow_bridge!.description;
    const stepLightningDesc = WICKS_BY_ID.wick_step_lightning!.description;
    expect(snowBridgeDesc).not.toContain('「同元素」或「同元素顺子」');
    expect(snowBridgeDesc).toContain('步雷诀');
    expect(stepLightningDesc).not.toContain('「顺子」或「同元素顺子」');
    expect(stepLightningDesc).toContain('断桥雪');
  });

  it('defines 6 curated night market card packs across all 4 rarities with valid phase weights and lookup table', () => {
    expect(CARD_PACK_CATALOG).toHaveLength(6);
    expect(CARD_PACK_RARITY_WEIGHTS_BY_PHASE).toEqual({
      early: { common: 56, uncommon: 38, rare: 6, legendary: 0 },
      mid: { common: 26, uncommon: 38, rare: 26, legendary: 10 },
      late: { common: 14, uncommon: 26, rare: 36, legendary: 24 },
    });

    const rarityCounts = { common: 0, uncommon: 0, rare: 0, legendary: 0 };
    const seenIds = new Set<string>();
    const seenKinds = new Set<string>();
    for (const pack of CARD_PACK_CATALOG) {
      expect(CARD_PACKS_BY_ID[pack.id]).toBe(pack);
      seenIds.add(pack.id);
      seenKinds.add(pack.kind);
      rarityCounts[pack.rarity] += 1;
      expect(Number.isInteger(pack.price) && pack.price > 0).toBe(true);
      expect(pack.minNight).toBeGreaterThanOrEqual(1);
      expect(pack.minNight).toBeLessThanOrEqual(20);
      expect(pack.pickCount).toBeGreaterThanOrEqual(1);
      expect(pack.pickCount).toBeLessThanOrEqual(pack.offerCount);
      expect(pack.synergyTag.trim().length).toBeGreaterThan(0);
      expect(pack.shortEffect.trim().length).toBeGreaterThan(0);
      expect(pack.flavor.trim().length).toBeGreaterThan(0);
    }

    expect(seenIds.size).toBe(6);
    expect(seenKinds.size).toBe(6);
    expect(rarityCounts).toEqual({
      common: 1,
      uncommon: 3,
      rare: 1,
      legendary: 1,
    });

    expect(CARD_PACKS_BY_ID.pack_standard).toMatchObject({
      kind: 'standard',
      name: '夜市符牌包',
      rarity: 'common',
      price: DECK_SERVICE_PRICING.cardPackPrice,
      offerCount: 3,
      pickCount: 1,
      minNight: 1,
      guaranteedSeal: false,
      synergyTag: '均衡补牌',
    });
    expect(CARD_PACKS_BY_ID.pack_wax_sealed).toMatchObject({
      kind: 'wax_sealed',
      name: '御赐蜡封匣',
      rarity: 'rare',
      price: 26,
      offerCount: 4,
      pickCount: 1,
      minNight: 5,
      guaranteedSeal: true,
    });
    expect(CARD_PACKS_BY_ID.pack_imperial_treasury).toMatchObject({
      kind: 'imperial_treasury',
      name: '墨阁珍藏匣',
      rarity: 'legendary',
      price: 38,
      offerCount: 4,
      pickCount: 2,
      minNight: 9,
      guaranteedSeal: true,
    });
  });

  it('defines 5 curated night market manual scrolls across all 4 rarities with valid phase weights and lookup table', () => {
    expect(MANUAL_PACK_CATALOG).toHaveLength(5);
    expect(MANUAL_PACK_RARITY_WEIGHTS_BY_PHASE).toEqual({
      early: { common: 58, uncommon: 36, rare: 6, legendary: 0 },
      mid: { common: 26, uncommon: 34, rare: 30, legendary: 10 },
      late: { common: 14, uncommon: 24, rare: 36, legendary: 26 },
    });

    const rarityCounts = { common: 0, uncommon: 0, rare: 0, legendary: 0 };
    const seenIds = new Set<string>();
    const seenKinds = new Set<string>();
    for (const pack of MANUAL_PACK_CATALOG) {
      expect(MANUAL_PACKS_BY_ID[pack.id]).toBe(pack);
      seenIds.add(pack.id);
      seenKinds.add(pack.kind);
      rarityCounts[pack.rarity] += 1;
      expect(Number.isInteger(pack.price) && pack.price > 0).toBe(true);
      expect(Number.isInteger(pack.minNight) && pack.minNight >= 1 && pack.minNight <= 20).toBe(true);
      expect(Number.isInteger(pack.offerCount) && Number.isInteger(pack.pickCount)).toBe(true);
      expect(pack.pickCount).toBeGreaterThanOrEqual(1);
      expect(pack.pickCount).toBeLessThanOrEqual(pack.offerCount);
      expect(Number.isInteger(pack.levelsPerPick) && pack.levelsPerPick >= 1).toBe(true);
      expect(
        Number.isInteger(pack.guaranteedAffinityCount) &&
          pack.guaranteedAffinityCount >= 0 &&
          pack.guaranteedAffinityCount <= pack.offerCount,
      ).toBe(true);
      expect(pack.synergyTag.trim().length).toBeGreaterThan(0);
      expect(pack.shortEffect.trim().length).toBeGreaterThan(0);
      expect(pack.flavor.trim().length).toBeGreaterThan(0);
    }

    expect(seenIds.size).toBe(5);
    expect(seenKinds.size).toBe(5);
    expect(rarityCounts).toEqual({
      common: 1,
      uncommon: 1,
      rare: 2,
      legendary: 1,
    });

    expect(MANUAL_PACKS_BY_ID.manual_standard).toMatchObject({
      kind: 'standard',
      name: '秘籍卷轴',
      rarity: 'common',
      price: DECK_SERVICE_PRICING.manualPackPrice,
      offerCount: 3,
      pickCount: 1,
      levelsPerPick: 1,
      guaranteedAffinityCount: 1,
      minNight: 1,
      synergyTag: '均衡研习',
    });
    expect(MANUAL_PACKS_BY_ID.manual_sect_codex).toMatchObject({
      kind: 'sect_codex',
      name: '本门秘传卷',
      rarity: 'uncommon',
      price: 22,
      offerCount: 3,
      pickCount: 1,
      levelsPerPick: 1,
      guaranteedAffinityCount: 2,
      minNight: 2,
      excludeHighCardUnlessBuild: true,
      synergyTag: '门派专精',
    });
    expect(MANUAL_PACKS_BY_ID.manual_high_hand).toMatchObject({
      kind: 'high_hand',
      name: '大牌秘典',
      rarity: 'rare',
      price: 28,
      offerCount: 3,
      pickCount: 1,
      levelsPerPick: 2,
      guaranteedAffinityCount: 1,
      minNight: 5,
      highHandOnly: true,
      synergyTag: '大牌直冲 +2级',
    });
    expect(MANUAL_PACKS_BY_ID.manual_double_scroll).toMatchObject({
      kind: 'double_scroll',
      name: '双卷并修册',
      rarity: 'rare',
      price: 30,
      offerCount: 4,
      pickCount: 2,
      levelsPerPick: 1,
      guaranteedAffinityCount: 2,
      minNight: 6,
      excludeHighCardUnlessBuild: true,
      synergyTag: '双诀并进',
    });
    expect(MANUAL_PACKS_BY_ID.manual_grandmaster_tome).toMatchObject({
      kind: 'grandmaster_tome',
      name: '宗师孤本',
      rarity: 'legendary',
      price: 44,
      offerCount: 4,
      pickCount: 2,
      levelsPerPick: 2,
      guaranteedAffinityCount: 2,
      minNight: 9,
      excludeHighCardUnlessBuild: true,
      synergyTag: '绝品宗师 +2级',
    });
  });

  it('defines wick shelf build-affinity config, walker signature sects, and concise Chinese synergy tags for all 40 wicks', () => {
    expect(WICK_SHOP_AFFINITY_CONFIG).toEqual({
      singleMatchMult: 1.35,
      multiMatchMult: 1.65,
      walkerSignatureMult: 1.25,
      avoidUnbuyableTwinWhenCapped: true,
    });
    expect(WALKER_SIGNATURE_SECT).toEqual({
      book_burner: 'ember',
      frost_wanderer: 'frost',
      thunder_disciple: 'thunder',
      faceless_actor: 'shadow',
    });
    expect(WICK_ROLE_TAGS_BY_SECT).toEqual({
      ember: '推散牌/两对',
      frost: '推同素/同顺',
      thunder: '推顺子/连锁',
      shadow: '推三条/重牌',
      misc: '杂家通用',
    });

    for (const wick of WICKS) {
      const tag = deriveWickSynergyTag(wick);
      expect(tag.trim().length).toBeGreaterThanOrEqual(2);
      expect(tag.length).toBeLessThanOrEqual(8);
      expect(tag).not.toMatch(/[a-zA-Z]/);
    }

    // 关键特化与规则改写灯芯定向抽检
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_night_peddler!)).toBe('全场85折');
    for (const twin of DUAL_SECT_WICKS) {
      expect(deriveWickSynergyTag(twin)).toBe('双门融合');
    }
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_all_in_ink!)).toBe('全牌计分');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_step_lightning!)).toBe('改顺子规则');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_sky_bridge!)).toBe('改顺子规则');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_snow_bridge!)).toBe('改同素规则');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_twin_channel!)).toBe('对子可融合');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_ice_crack!)).toBe('推同素');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_heaven_drum!)).toBe('推顺子');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_ash_kiln!)).toBe('伴随弃牌');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_frozen_sleeve!)).toBe('留手增益');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_eternal_rime!)).toBe('留手增益');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_crimson_lotus!)).toBe('事件联动');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_remnant_ember!)).toBe('烬焰增幅');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_cinnabar_furnace!)).toBe('烬焰增幅');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_double_echo!)).toBe('推两对/葫芦');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_scorch_seal!)).toBe('朱砂蜡封');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_celadon_glaze!)).toBe('琉璃蜡封');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_snapped_string!)).toBe('清手爆发');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_hollow_lantern!)).toBe('空槽独立');
    expect(deriveWickSynergyTag(WICKS_BY_ID.wick_miser_lamp!)).toBe('杂家通用');
  });

  it('defines all 8 weapon shop specs 100% aligned with combat WEAPON_DEFS, tier stat summaries, and zero ASCII enum words', () => {
    expect(SHOP_WEAPON_SPECS).toHaveLength(8);
    expect(WEAPON_SHOP_AFFINITY_CONFIG).toEqual({
      ownedMergeAffinityMult: 1.55,
      matchOwnedTierBoost: 0.25,
      sectAffinityMult: 1.2,
    });

    const tiers: readonly WeaponTier[] = [1, 2, 3, 4];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();

    for (const spec of SHOP_WEAPON_SPECS) {
      expect(SHOP_WEAPON_SPECS_BY_ID[spec.id]).toBe(spec);
      seenIds.add(spec.id);
      seenNames.add(spec.name);

      // 与 src/sim/combat/stats.ts WEAPON_DEFS 100% 数值对齐
      const combatDef = WEAPON_DEFS[spec.id];
      expect(combatDef).toBeDefined();
      expect(spec.name).toBe(combatDef.nameZh);
      expect(spec.baseDamage).toBe(combatDef.baseDamage);
      expect(spec.cooldownSec).toBe(combatDef.cooldownSec);
      expect(spec.rangePx).toBe(combatDef.rangePx);
      expect(spec.tierDamageScale).toEqual(combatDef.tierDamageScale);

      // 纯中文文案红线（不含英文枚举词）
      expect(spec.roleTag.trim().length).toBeGreaterThan(0);
      expect(spec.shortEffect.trim().length).toBeGreaterThan(0);
      expect(spec.flavor.trim().length).toBeGreaterThan(0);
      expect(spec.roleTag).not.toMatch(/[a-zA-Z]{2,}/);
      expect(spec.shortEffect).not.toMatch(/[a-zA-Z]{2,}/);
      expect(spec.flavor).not.toMatch(/[a-zA-Z]{2,}/);
      expect(spec.affinitySects.length).toBeGreaterThan(0);

      // 8 × 4 阶位数值摘要校验
      for (const tier of tiers) {
        const perk = spec.tierPerkByTier[tier];
        expect(perk.trim().length).toBeGreaterThan(0);
        expect(perk).not.toMatch(/[a-zA-Z]{2,}/);

        const summary = formatWeaponTierStatSummary(spec.id, tier);
        const expectedDamage = Math.round(spec.baseDamage * spec.tierDamageScale[tier]);
        expect(summary).toEqual({
          weaponId: spec.id,
          tier,
          damage: expectedDamage,
          cooldownSec: spec.cooldownSec,
          perk,
          summaryText: `${expectedDamage} 伤 · ${spec.cooldownSec}s · ${perk}`,
        });
        expect(summary.summaryText).not.toMatch(/[a-zA-Z]{2,}/);
      }
    }

    expect(seenIds.size).toBe(8);
    expect(seenNames.size).toBe(8);
  });

  it('[Bilateral-1] 后期防不死身封顶：maxHpRegen=15 / maxArmor=35 硬夹取（保留负值），且全部正防御/续航/闪避器物均有 maxOwned 限持', () => {
    expect(PLAYER_STAT_BOUNDS.maxHpRegen).toBe(15);
    expect(PLAYER_STAT_BOUNDS.maxArmor).toBe(35);

    const godMode = applyStatModifiers(BASE_PLAYER_STATS, [
      { hpRegen: 61, armor: 55, dodge: 0.9 },
    ]);
    expect(godMode.hpRegen).toBe(15);
    expect(godMode.armor).toBe(35);
    expect(godMode.dodge).toBe(0.6);

    // 负值代价（如玻璃大炮扣甲/扣回血）严禁被上限逻辑吞掉
    const glassCannon = applyStatModifiers(BASE_PLAYER_STATS, [
      { hpRegen: -2, armor: -3 },
    ]);
    expect(glassCannon.hpRegen).toBe(-2);
    expect(glassCannon.armor).toBe(-3);

    // 朱砂安神茶与长明灯油回血调优且文案与 statModifiers 严格一致
    expect(SHOP_ITEMS_BY_ID.cinnabar_tea!.statModifiers.hpRegen).toBe(3);
    expect(SHOP_ITEMS_BY_ID.cinnabar_tea!.pros).toContain('+3 生命回复/秒');
    expect(SHOP_ITEMS_BY_ID.cinnabar_tea!.maxOwned).toBe(3);
    expect(SHOP_ITEMS_BY_ID.soul_lantern_oil!.statModifiers.hpRegen).toBe(4);
    expect(SHOP_ITEMS_BY_ID.soul_lantern_oil!.pros).toContain('+4 生命回复/秒');

    // 所有提供正 hpRegen / armor / dodge 的器物均须显式配置 maxOwned（1..4）
    for (const item of SHOP_ITEMS) {
      const m = item.statModifiers;
      const isDefOrSustain = (m.hpRegen ?? 0) > 0 || (m.armor ?? 0) > 0 || (m.dodge ?? 0) > 0;
      if (isDefOrSustain) {
        expect(item.maxOwned, `${item.id} 缺少 maxOwned 上限`).toBeGreaterThanOrEqual(1);
        expect(item.maxOwned, `${item.id} maxOwned 过高`).toBeLessThanOrEqual(4);
      }
    }
  });
});
