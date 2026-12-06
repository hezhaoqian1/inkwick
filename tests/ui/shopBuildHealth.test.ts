import { describe, expect, it } from 'vitest';
import { SHOP_ITEMS_BY_ID, WICKS_BY_ID } from '../../src/data';
import type { Card, WickState } from '../../src/sim/contracts';
import { SeededRng } from '../../src/sim/core/rng';
import {
  buyApplyWaxSeal,
  buyDuplicateCard,
  buyDyeCardElement,
  buyIncinerateCard,
  buyShelfItem,
  buyTuneCardRank,
  createInitialShopPlayer,
  openNightShop,
  pickCardFromPack,
  pickManualFromPack,
  reorderWicks,
  sellWickInShop,
  type ShopPlayerSnapshot,
  type ShopState,
} from '../../src/sim/shop';
import { ShopUI } from '../../src/ui/ShopUI';
import {
  analyzeWickOrderOptimization,
  computeShopDeckBuildHealth,
  previewShopDeckBuildHealthAction,
  type BossEveReadinessPreviewAction,
  type ShopDeckBuildHealth,
  type ShopDeckBuildHealthDelta,
} from '../../src/ui/shopViewModel';
import { UI_STYLE_ELEMENT_ID } from '../../src/ui/styles';

const FORBIDDEN_EN_RE =
  /\b(ember|frost|thunder|shadow|misc|high_card|pair|two_pair|three_of_a_kind|straight|flush|full_house|four_of_a_kind|straight_flush|five_of_a_kind|strong|shaping|scattered|upgrade|downgrade|neutral|deck_service|buy_wick|sell_wick|pick_card|pick_manual|optimize_wick_order|buy_item|vs)\b/i;

function assertPureChineseHealth(health: ShopDeckBuildHealth): void {
  expect(health.buildBadge).not.toMatch(FORBIDDEN_EN_RE);
  expect(health.targetHandLabel).not.toMatch(FORBIDDEN_EN_RE);
  expect(health.pillText).not.toMatch(FORBIDDEN_EN_RE);
  expect(health.ratioText).not.toMatch(FORBIDDEN_EN_RE);
  expect(health.tooltipText).not.toMatch(FORBIDDEN_EN_RE);
}

function assertPureChineseDelta(delta: ShopDeckBuildHealthDelta): void {
  assertPureChineseHealth(delta.before);
  assertPureChineseHealth(delta.after);
  expect(delta.previewTag).not.toMatch(FORBIDDEN_EN_RE);
  expect(delta.previewText).not.toMatch(FORBIDDEN_EN_RE);
}

function mkCard(
  id: string,
  element: Card['element'],
  rank: Card['rank'],
  seal: Card['seal'] = 'none',
): Card {
  return { id, element, rank, seal };
}

describe('全夜夜市构筑成型度与动脑倍差看板 (computeShopDeckBuildHealth / previewShopDeckBuildHealthAction)', () => {
  it('覆盖全夜（N1 / N4 / N10 / N19）非空、空牌库返回 null、完全确定性且比例口径自洽', () => {
    const base = createInitialShopPlayer('frost_wanderer', 200);

    for (const night of [1, 4, 10, 19]) {
      const h1 = computeShopDeckBuildHealth({ night }, base, WICKS_BY_ID);
      const h2 = computeShopDeckBuildHealth({ night }, base, WICKS_BY_ID);
      expect(h1).not.toBeNull();
      expect(h1).toEqual(h2);
      expect(h1!.targetHitRatePct).toBeGreaterThanOrEqual(0);
      expect(h1!.targetHitRatePct).toBeLessThanOrEqual(100);
      expect(h1!.madeHandRatePct).toBeGreaterThanOrEqual(0);
      expect(h1!.madeHandRatePct).toBeLessThanOrEqual(100);
      expect(h1!.avgSmartScore).toBeGreaterThanOrEqual(h1!.avgMashScore);
      expect(h1!.brainVsMashRatio).toBe(
        Number((h1!.avgSmartScore / Math.max(1, h1!.avgMashScore)).toFixed(1)),
      );
      const expectedTier =
        h1!.targetHitRatePct >= 65
          ? 'strong'
          : h1!.targetHitRatePct >= 38
            ? 'shaping'
            : 'scattered';
      expect(h1!.healthTier).toBe(expectedTier);
      assertPureChineseHealth(h1!);
    }

    // 空牌库安全返回 null
    expect(
      computeShopDeckBuildHealth({ night: 4 }, { ...base, deck: [] }, WICKS_BY_ID),
    ).toBeNull();
  });

  it('精准识别 5 类核心构筑与无芯新手（霜同素 / 雷顺子 / 影三条 / 并蒂融合 / 伴弃与双响 / 无芯），且成型构筑动脑倍差 >= 5×', () => {
    const base = createInitialShopPlayer('lantern_bearer', 200);

    // 1. 霜同素成型构筑（32 张高纯霜牌 + 3 霜核心灯芯）
    const frostDeck: Card[] = [
      ...Array.from({ length: 28 }, (_, i) =>
        mkCard(`ff_${i}`, 'frost', ((i % 10) + 1) as Card['rank']),
      ),
      mkCard('ff_e1', 'ember', 2),
      mkCard('ff_t1', 'thunder', 3),
      mkCard('ff_s1', 'shadow', 4),
      mkCard('ff_e2', 'ember', 5),
    ];
    const frostPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: frostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 3 },
    };
    const frostHealth = computeShopDeckBuildHealth({ night: 8 }, frostPlayer, WICKS_BY_ID)!;
    expect(frostHealth.buildBadge).toContain('霜门');
    expect(frostHealth.targetHandLabel).toContain('同元素');
    expect(frostHealth.targetHitRatePct).toBeGreaterThanOrEqual(65);
    expect(frostHealth.healthTier).toBe('strong');
    expect(frostHealth.brainVsMashRatio).toBeGreaterThanOrEqual(5);
    expect(frostHealth.pillText).toBe(`${frostHealth.targetHandLabel}成型 ${frostHealth.targetHitRatePct}%`);
    assertPureChineseHealth(frostHealth);

    // 2. 雷顺子成型构筑（3..10 每点 3 张共 24 张连号牌 + 3 雷顺子核心：步雷诀 4 张成顺 + 跳电弧跳 1 点 + 天鼓芯 extraCasts=1）
    const thunderStraightDeck: Card[] = [];
    for (const rank of [3, 4, 5, 6, 7, 8, 9, 10] as const) {
      thunderStraightDeck.push(mkCard(`ts_${rank}_a`, 'thunder', rank));
      thunderStraightDeck.push(mkCard(`ts_${rank}_b`, 'thunder', rank));
      thunderStraightDeck.push(mkCard(`ts_${rank}_c`, 'frost', rank));
    }
    const thunderPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: thunderStraightDeck,
      wicks: [
        { id: 'wick_step_lightning', sect: 'thunder', stacks: 0 },
        { id: 'wick_sky_bridge', sect: 'thunder', stacks: 0 },
        { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, straight: 3 },
    };
    const thunderHealth = computeShopDeckBuildHealth({ night: 9 }, thunderPlayer, WICKS_BY_ID)!;
    expect(thunderHealth.buildBadge).toContain('雷门');
    expect(thunderHealth.targetHandLabel).toContain('顺子');
    expect(thunderHealth.targetHitRatePct).toBeGreaterThanOrEqual(65);
    expect(thunderHealth.healthTier).toBe('strong');
    expect(thunderHealth.brainVsMashRatio).toBeGreaterThanOrEqual(5);
    assertPureChineseHealth(thunderHealth);

    // 2b. 未提纯散乱 40 张起始牌组配 5 张纯同素灯芯 → 真实低命中率判 scattered
    const looseFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };
    const looseFrostHealth = computeShopDeckBuildHealth({ night: 2 }, looseFrostPlayer, WICKS_BY_ID)!;
    expect(looseFrostHealth.targetHandLabel).toContain('同元素');
    expect(looseFrostHealth.targetHitRatePct).toBeLessThan(38);
    expect(looseFrostHealth.healthTier).toBe('scattered');
    assertPureChineseHealth(looseFrostHealth);

    // 3. 影三条系构筑（高叠点 3/6/9 + 3 影灯芯）
    const shadowTripsDeck: Card[] = [];
    const shadowRanks: readonly Card['rank'][] = [3, 6, 9, 2];
    const allEls: readonly Card['element'][] = ['shadow', 'ember', 'frost', 'thunder'];
    for (const r of shadowRanks) {
      for (let copy = 0; copy < 6; copy++) {
        shadowTripsDeck.push(
          mkCard(`st_${r}_${copy}`, copy < 3 ? 'shadow' : allEls[copy % allEls.length]!, r),
        );
      }
    }
    const shadowPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: shadowTripsDeck,
      wicks: [
        { id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 },
        { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
        { id: 'wick_boss_shears', sect: 'shadow', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, three_of_a_kind: 3, full_house: 3 },
    };
    const shadowHealth = computeShopDeckBuildHealth({ night: 10 }, shadowPlayer, WICKS_BY_ID)!;
    expect(shadowHealth.buildBadge).toContain('影门');
    expect(shadowHealth.targetHandLabel).toContain('三条');
    expect(shadowHealth.targetHitRatePct).toBeGreaterThanOrEqual(65);
    expect(shadowHealth.healthTier).toBe('strong');
    expect(shadowHealth.brainVsMashRatio).toBeGreaterThanOrEqual(5);
    assertPureChineseHealth(shadowHealth);

    // 4. 并蒂融合构筑（纯烬+霜双色高叠点 + 并蒂·冰火盏 + 双引）
    const fusionDeck: Card[] = [];
    for (const r of [5, 7, 9, 10] as const) {
      for (let copy = 0; copy < 3; copy++) {
        fusionDeck.push(mkCard(`fu_e_${r}_${copy}`, 'ember', r));
        fusionDeck.push(mkCard(`fu_f_${r}_${copy}`, 'frost', r));
      }
    }
    const fusionPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: fusionDeck,
      wicks: [
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, two_pair: 3, full_house: 3 },
    };
    const fusionHealth = computeShopDeckBuildHealth({ night: 11 }, fusionPlayer, WICKS_BY_ID)!;
    expect(fusionHealth.targetHandLabel).toContain('融合');
    expect(fusionHealth.targetHitRatePct).toBeGreaterThanOrEqual(65);
    expect(fusionHealth.healthTier).toBe('strong');
    expect(fusionHealth.brainVsMashRatio).toBeGreaterThanOrEqual(5);
    assertPureChineseHealth(fusionHealth);

    // 5. 伴弃换牌 / 双响方向识别
    const companionPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [{ id: 'wick_ash_kiln', sect: 'ember', stacks: 0 }],
    };
    const companionHealth = computeShopDeckBuildHealth({ night: 3 }, companionPlayer, WICKS_BY_ID)!;
    expect(companionHealth.targetHandLabel).toContain('伴弃');
    assertPureChineseHealth(companionHealth);

    const doubleEchoPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
    };
    const doubleEchoHealth = computeShopDeckBuildHealth(
      { night: 3 },
      doubleEchoPlayer,
      WICKS_BY_ID,
    )!;
    expect(doubleEchoHealth.targetHandLabel).toContain('两对');
    assertPureChineseHealth(doubleEchoHealth);

    // 6. 无芯新手：回退通用成牌口径
    const novicePlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [],
    };
    const noviceHealth = computeShopDeckBuildHealth({ night: 1 }, novicePlayer, WICKS_BY_ID)!;
    expect(noviceHealth.buildBadge).toBe('通用成牌');
    expect(noviceHealth.targetHandLabel).toBe('成牌');
    expect(noviceHealth.targetHitRatePct).toBe(noviceHealth.madeHandRatePct);
    expect(noviceHealth.pillText).toBe(`成牌率 ${noviceHealth.targetHitRatePct}%`);
    assertPureChineseHealth(noviceHealth);
  });

  it('previewShopDeckBuildHealthAction 覆盖全类动作与 shopEngine 真实执行 100% 比特级一致，且霜同素染墨/焚化正向、卖核心芯判 downgrade、兵刃与非法操作返 null', () => {
    const rng = new SeededRng('build-health-bit-exact');
    const base = createInitialShopPlayer('frost_wanderer', 500);

    // 构造 24 张霜同素塑形中牌组（14 霜 + 10 杂色），让染墨与焚化杂牌显著改善同素稳定度
    const shapingFrostDeck: Card[] = [
      ...Array.from({ length: 14 }, (_, i) =>
        mkCard(`sf_f_${i}`, 'frost', ((i % 10) + 1) as Card['rank']),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        mkCard(`sf_e_${i}`, 'ember', ((i % 4) + 1) as Card['rank']),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        mkCard(`sf_t_${i}`, 'thunder', ((i % 3) + 5) as Card['rank']),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        mkCard(`sf_s_${i}`, 'shadow', ((i % 3) + 8) as Card['rank']),
      ),
    ];

    const player: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 500,
      deck: shapingFrostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 2 },
    };

    const shopState: ShopState = openNightShop(4, player, [], rng);
    const baseHealth = computeShopDeckBuildHealth(shopState, player, WICKS_BY_ID)!;
    expect(baseHealth).not.toBeNull();
    assertPureChineseHealth(baseHealth);

    // 1. 染墨（杂牌 ember -> frost）：与 buyDyeCardElement 比特级一致，且成型率与均分不降
    const dyeTarget = player.deck.find((c) => c.element === 'ember')!;
    const dyeRes = buyDyeCardElement(shopState, player, dyeTarget.id, 'frost');
    expect(dyeRes.ok).toBe(true);
    if (!dyeRes.ok) throw new Error('dye failed');
    const dyePreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      {
        kind: 'deck_service',
        mode: 'dye',
        cardId: dyeTarget.id,
        targetElement: 'frost',
        price: dyeRes.cost,
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(dyePreview).not.toBeNull();
    expect(dyePreview.previewTag).toBe('染墨预览');
    expect(dyePreview.after).toEqual(computeShopDeckBuildHealth(shopState, dyeRes.player, WICKS_BY_ID));
    expect(dyePreview.hitRateDeltaPct).toBeGreaterThanOrEqual(0);
    expect(dyePreview.smartScoreDelta).toBeGreaterThanOrEqual(0);
    assertPureChineseDelta(dyePreview);

    // 2. 焚化（杂牌 shadow）：与 buyIncinerateCard 比特级一致，且成型率与均分不降
    const burnTarget = player.deck.find((c) => c.element === 'shadow')!;
    const burnRes = buyIncinerateCard(shopState, player, burnTarget.id);
    expect(burnRes.ok).toBe(true);
    if (!burnRes.ok) throw new Error('incinerate failed');
    const burnPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      {
        kind: 'deck_service',
        mode: 'incinerate',
        cardId: burnTarget.id,
        price: burnRes.cost,
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(burnPreview).not.toBeNull();
    expect(burnPreview.previewTag).toBe('焚化预览');
    expect(burnPreview.after).toEqual(computeShopDeckBuildHealth(shopState, burnRes.player, WICKS_BY_ID));
    expect(burnPreview.hitRateDeltaPct).toBeGreaterThanOrEqual(0);
    expect(burnPreview.smartScoreDelta).toBeGreaterThanOrEqual(0);
    assertPureChineseDelta(burnPreview);

    // 3. 拓印（霜牌）：与 buyDuplicateCard 比特级一致
    const dupTarget = player.deck.find((c) => c.element === 'frost' && c.rank === 10)!;
    const dupRes = buyDuplicateCard(shopState, player, dupTarget.id, new SeededRng('bh-dup'));
    expect(dupRes.ok).toBe(true);
    if (!dupRes.ok) throw new Error('duplicate failed');
    const dupPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      {
        kind: 'deck_service',
        mode: 'duplicate',
        cardId: dupTarget.id,
        price: dupRes.cost,
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(dupPreview).not.toBeNull();
    expect(dupPreview.previewTag).toBe('拓印预览');
    expect(dupPreview.after).toEqual(computeShopDeckBuildHealth(shopState, dupRes.player, WICKS_BY_ID));
    assertPureChineseDelta(dupPreview);

    // 4. 封蜡（朱砂蜡封）：与 buyApplyWaxSeal 比特级一致
    const sealTarget = player.deck.find((c) => c.element === 'frost' && c.seal === 'none')!;
    const sealRes = buyApplyWaxSeal(shopState, player, sealTarget.id, 'cinnabar');
    expect(sealRes.ok).toBe(true);
    if (!sealRes.ok) throw new Error('seal failed');
    const sealPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      {
        kind: 'deck_service',
        mode: 'apply_seal',
        cardId: sealTarget.id,
        targetSeal: 'cinnabar',
        price: sealRes.cost,
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(sealPreview).not.toBeNull();
    expect(sealPreview.previewTag).toBe('封蜡预览');
    expect(sealPreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, sealRes.player, WICKS_BY_ID),
    );
    assertPureChineseDelta(sealPreview);

    // 5. 调点 +1：与 buyTuneCardRank 比特级一致
    const tuneTarget = player.deck.find((c) => c.element === 'frost' && c.rank === 5)!;
    const tuneRes = buyTuneCardRank(shopState, player, tuneTarget.id, 1);
    expect(tuneRes.ok).toBe(true);
    if (!tuneRes.ok) throw new Error('tune failed');
    const tunePreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      {
        kind: 'deck_service',
        mode: 'tune_up',
        cardId: tuneTarget.id,
        price: tuneRes.cost,
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(tunePreview).not.toBeNull();
    expect(tunePreview.previewTag).toBe('调点预览');
    expect(tunePreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, tuneRes.player, WICKS_BY_ID),
    );
    assertPureChineseDelta(tunePreview);

    // 6. 买灯芯：与 buyShelfItem 比特级一致
    const wickSlot = shopState.slots.find((s) => s.category === 'wick' && !s.sold)!;
    if (wickSlot.category === 'wick') {
      const buyWickRes = buyShelfItem(
        shopState,
        player,
        wickSlot.slotIndex,
        new SeededRng('bh-buy-wick'),
      );
      expect(buyWickRes.ok).toBe(true);
      const buyWickPreview = previewShopDeckBuildHealthAction(
        shopState,
        player,
        { kind: 'buy_wick', slot: wickSlot },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
        baseHealth,
      )!;
      expect(buyWickPreview).not.toBeNull();
      expect(buyWickPreview.previewTag).toBe('购芯预览');
      expect(buyWickPreview.after).toEqual(
        computeShopDeckBuildHealth(shopState, buyWickRes.player, WICKS_BY_ID),
      );
      assertPureChineseDelta(buyWickPreview);
    }

    // 7. 卖核心灯芯（断桥雪 slotIndex=1）：与 sellWickInShop 比特级一致，且严格判 downgrade
    const sellWickRes = sellWickInShop(shopState, player, 1);
    expect(sellWickRes.ok).toBe(true);
    const sellWickPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      { kind: 'sell_wick', slotIndex: 1 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(sellWickPreview).not.toBeNull();
    expect(sellWickPreview.previewTag).toBe('卖芯预览');
    expect(sellWickPreview.tone).toBe('downgrade');
    expect(sellWickPreview.smartScoreDelta).toBeLessThan(0);
    expect(sellWickPreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, sellWickRes.player, WICKS_BY_ID),
    );
    assertPureChineseDelta(sellWickPreview);

    // 8. 一键调序：[断桥雪, 冰裂] 倒挂调序与 reorderWicks 比特级一致，且判 upgrade & smartScoreDelta > 0
    const opt = analyzeWickOrderOptimization(player.wicks, WICKS_BY_ID, player.maxWickSlots)!;
    expect(opt).not.toBeNull();
    let reorderedPlayer = player;
    for (const step of opt.moves) {
      const r = reorderWicks(reorderedPlayer, step.fromIndex, step.toIndex);
      expect(r.ok).toBe(true);
      reorderedPlayer = r.player;
    }
    const orderPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      { kind: 'optimize_wick_order', optimization: opt },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(orderPreview).not.toBeNull();
    expect(orderPreview.previewTag).toBe('调序预览');
    expect(orderPreview.tone).toBe('upgrade');
    expect(orderPreview.smartScoreDelta).toBeGreaterThan(0);
    expect(orderPreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, reorderedPlayer, WICKS_BY_ID),
    );
    assertPureChineseDelta(orderPreview);

    // 9. 符牌包选牌：与 pickCardFromPack 比特级一致
    const offeredCard = mkCard('pack_offer_f10', 'frost', 10, 'cinnabar');
    const stateWithCardPack: ShopState = {
      ...shopState,
      pendingCardPack: {
        sourceSlotIndex: 6,
        packName: '单色灵墨包',
        remainingPicks: 1,
        choices: [offeredCard],
      },
    };
    const pickCardRes = pickCardFromPack(stateWithCardPack, player, 0);
    expect(pickCardRes.ok).toBe(true);
    const pickCardPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      { kind: 'pick_card', card: offeredCard },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(pickCardPreview).not.toBeNull();
    expect(pickCardPreview.previewTag).toBe('开包预览');
    expect(pickCardPreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, pickCardRes.player, WICKS_BY_ID),
    );
    assertPureChineseDelta(pickCardPreview);

    // 10. 秘籍卷轴研习（同元素 +2 级）：与 pickManualFromPack 比特级一致，且判 upgrade
    const stateWithManualPack: ShopState = {
      ...shopState,
      pendingManualPack: {
        slotIndex: 7,
        packId: 'manual_master',
        packName: '宗师孤本',
        remainingPicks: 1,
        levelsPerPick: 2,
        choices: ['flush'],
      },
    };
    const pickManualRes = pickManualFromPack(stateWithManualPack, player, 0);
    expect(pickManualRes.ok).toBe(true);
    const pickManualPreview = previewShopDeckBuildHealthAction(
      shopState,
      player,
      { kind: 'pick_manual', handType: 'flush', levelsPerPick: 2 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      baseHealth,
    )!;
    expect(pickManualPreview).not.toBeNull();
    expect(pickManualPreview.previewTag).toBe('开包预览');
    expect(pickManualPreview.tone).toBe('upgrade');
    expect(pickManualPreview.smartScoreDelta).toBeGreaterThan(0);
    expect(pickManualPreview.after).toEqual(
      computeShopDeckBuildHealth(shopState, pickManualRes.player, WICKS_BY_ID),
    );
    assertPureChineseDelta(pickManualPreview);

    // 11. 兵刃买/卖不影响手牌计分 -> 直接返回 null；非法操作同样返回 null
    const weaponSlot = shopState.slots.find((s) => s.category === 'weapon')!;
    if (weaponSlot.category === 'weapon') {
      expect(
        previewShopDeckBuildHealthAction(
          shopState,
          player,
          { kind: 'buy_weapon', slot: weaponSlot },
          WICKS_BY_ID,
          SHOP_ITEMS_BY_ID,
          baseHealth,
        ),
      ).toBeNull();
    }
    expect(
      previewShopDeckBuildHealthAction(
        shopState,
        player,
        { kind: 'sell_weapon', slotIndex: 0 },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
        baseHealth,
      ),
    ).toBeNull();

    const illegalActions: readonly BossEveReadinessPreviewAction[] = [
      { kind: 'deck_service', mode: 'dye', cardId: sealTarget.id, targetElement: 'frost' },
      { kind: 'deck_service', mode: 'incinerate', cardId: 'non_existent_card' },
      { kind: 'sell_wick', slotIndex: 99 },
      { kind: 'optimize_wick_order' }, // 对已最优排列返回 null（下面单独用 reorderedPlayer 验）
    ];
    for (const bad of illegalActions.slice(0, 3)) {
      expect(
        previewShopDeckBuildHealthAction(shopState, player, bad, WICKS_BY_ID, SHOP_ITEMS_BY_ID),
      ).toBeNull();
    }
    expect(
      previewShopDeckBuildHealthAction(
        shopState,
        reorderedPlayer,
        { kind: 'optimize_wick_order' },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      ),
    ).toBeNull();

    // 5/5 满灯芯槽购芯返回 null
    const fullWicks: readonly WickState[] = [
      ...player.wicks,
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    ];
    if (wickSlot.category === 'wick') {
      expect(
        previewShopDeckBuildHealthAction(
          shopState,
          { ...player, wicks: fullWicks },
          { kind: 'buy_wick', slot: wickSlot },
          WICKS_BY_ID,
          SHOP_ITEMS_BY_ID,
        ),
      ).toBeNull();
    }
  });

  it('ShopUI DOM 端到端闭环：常规夜（N4）中栏 .iw-deck-health-bar 全夜三栏联动 + Boss 前夜（N6）与顶栏双联动 + §7 安全校验', () => {
    type Listener = (e?: unknown) => void;
    class HealthDomEl {
      id = '';
      tagName: string;
      ownerDocument: HealthDomDoc;
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      tabIndex = -1;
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
      children: HealthDomEl[] = [];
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
      constructor(doc: HealthDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: HealthDomEl): HealthDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: HealthDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: HealthDomEl[]): void {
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
            stopImmediatePropagation: () => {},
            dataTransfer: { setData: () => {}, effectAllowed: '' },
            ...extra,
          });
        }
      }
      findAll(pred: (el: HealthDomEl) => boolean): HealthDomEl[] {
        const out: HealthDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class HealthDomDoc {
      activeElement: HealthDomEl | null = null;
      defaultView = {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      head: HealthDomEl;
      private byId = new Map<string, HealthDomEl>();
      constructor() {
        this.head = new HealthDomEl(this, 'head');
      }
      getElementById(id: string): HealthDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): HealthDomEl {
        const el = new HealthDomEl(this, tag);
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

    const base = createInitialShopPlayer('frost_wanderer', 500);
    const shapingFrostDeck: Card[] = [
      ...Array.from({ length: 14 }, (_, i) =>
        mkCard(`e2e_f_${i}`, 'frost', ((i % 10) + 1) as Card['rank']),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        mkCard(`e2e_e_${i}`, 'ember', ((i % 4) + 1) as Card['rank']),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        mkCard(`e2e_t_${i}`, 'thunder', ((i % 3) + 5) as Card['rank']),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        mkCard(`e2e_s_${i}`, 'shadow', ((i % 3) + 8) as Card['rank']),
      ),
    ];
    const player: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 500,
      deck: shapingFrostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 2 },
    };

    const doc = new HealthDomDoc();
    const root = new HealthDomEl(doc, 'div');
    const ui = new ShopUI({});
    ui.mount(root as unknown as HTMLElement);

    try {
      // =========================================================================
      // 1. 常规夜（night: 4，baseBossReadiness === null）
      // =========================================================================
      const rawShopN4 = openNightShop(4, player, [], new SeededRng('build-health-dom-n4'));
      const frostSleeveDef = WICKS_BY_ID.wick_frozen_sleeve!;
      const shopN4: ShopState = {
        ...rawShopN4,
        slots: rawShopN4.slots.map((s) =>
          s.slotIndex === 2
            ? {
                slotIndex: 2,
                category: 'wick' as const,
                id: 'slot_wick_frozen_sleeve',
                wickId: frostSleeveDef.id,
                name: frostSleeveDef.name,
                sect: frostSleeveDef.sect,
                rarity: frostSleeveDef.rarity,
                isTwin: false,
                basePrice: frostSleeveDef.price,
                price: frostSleeveDef.price,
                locked: false,
                sold: false,
                shortEffect: frostSleeveDef.shortEffect,
              }
            : s,
        ),
      };
      const expectedN4 = computeShopDeckBuildHealth(shopN4, player, WICKS_BY_ID)!;
      expect(expectedN4).not.toBeNull();

      ui.update(shopN4, player);

      const bossStripN4 = root.findAll((e) => e.classList.contains('iw-boss-readiness-strip'))[0]!;
      expect(bossStripN4.style.display).toBe('none');

      // 固顶校验：.iw-deck-health-bar 必须挂载在中栏 .iw-deck-health-slot（紧接表头下方、不在可滚动 .iw-shop-scroll 内）
      const shopColsN4 = root.findAll((e) => e.classList.contains('iw-shop-col'));
      expect(shopColsN4).toHaveLength(3);
      const midColN4 = shopColsN4[1]!;
      const midHeadIdx = midColN4.children.findIndex((c) => c.classList.contains('iw-shop-col-head'));
      const healthSlotIdx = midColN4.children.findIndex((c) =>
        c.classList.contains('iw-deck-health-slot'),
      );
      const midScrollIdx = midColN4.children.findIndex((c) => c.classList.contains('iw-shop-scroll'));
      expect(midHeadIdx).toBe(0);
      expect(healthSlotIdx).toBe(1);
      expect(midScrollIdx).toBe(2);
      const healthSlotN4 = midColN4.children[healthSlotIdx]!;
      const midScrollN4 = midColN4.children[midScrollIdx]!;
      expect(healthSlotN4.findAll((c) => c.classList.contains('iw-deck-health-bar'))).toHaveLength(1);
      expect(midScrollN4.findAll((c) => c.classList.contains('iw-deck-health-bar'))).toHaveLength(0);

      const getHealthEls = () => {
        const bar = root.findAll((e) => e.classList.contains('iw-deck-health-bar'))[0]!;
        const pill = bar.findAll((e) => e.classList.contains('iw-deck-health-pill'))[0]!;
        const metric = bar.findAll((e) => e.classList.contains('iw-deck-health-metric'))[0]!;
        return { bar, pill, metric };
      };

      const assertBaseline = (expected: ShopDeckBuildHealth) => {
        const { bar, pill, metric } = getHealthEls();
        expect(bar.classList.contains('is-preview-upgrade')).toBe(false);
        expect(bar.classList.contains('is-preview-downgrade')).toBe(false);
        expect(bar.classList.contains('is-preview-neutral')).toBe(false);
        expect(bar.dataset.tier).toBe(expected.healthTier);
        expect(bar.dataset.previewTone).toBeUndefined();
        expect(bar.title).toBe(expected.tooltipText);
        expect(pill.classList.contains(`is-${expected.healthTier}`)).toBe(true);
        expect(pill.textContent).toBe(expected.pillText);
        expect(metric.textContent).toBe(expected.ratioText);
      };

      assertBaseline(expectedN4);
      expect(getHealthEls().pill.textContent).toContain('同元素成型');
      expect(getHealthEls().metric.textContent).toContain('动脑');

      // 1a. 进入「染墨」模式并悬停非霜杂牌 → 实时切为染墨预览态，mouseleave 复原
      const dyeBtn = root.findAll((e) => e.tagName === 'BUTTON' && e.textContent.startsWith('染墨 '))[0]!;
      dyeBtn.emit('click');
      const dyeEmberCard = root.findAll(
        (e) => e.classList.contains('iw-deck-card') && e.dataset.element === 'ember',
      )[0]!;
      dyeEmberCard.emit('mouseenter');
      {
        const { bar, pill, metric } = getHealthEls();
        expect(bar.dataset.previewTone).toMatch(/^(upgrade|downgrade|neutral)$/);
        expect(bar.classList.contains(`is-preview-${bar.dataset.previewTone}`)).toBe(true);
        expect(pill.classList.contains('is-strong')).toBe(false);
        expect(pill.classList.contains('is-shaping')).toBe(false);
        expect(pill.classList.contains('is-scattered')).toBe(false);
        expect(pill.textContent).toBe('染墨预览');
        expect(metric.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(bar.title).toContain(`染墨预览：${metric.textContent}`);
        expect(bar.title).not.toMatch(FORBIDDEN_EN_RE);
      }
      dyeEmberCard.emit('mouseleave');
      assertBaseline(expectedN4);

      // 1b. 进入「焚化」模式并悬停非霜杂牌 → 实时切为焚化预览态，mouseleave 复原
      const incBtn = root.findAll((e) => e.tagName === 'BUTTON' && e.textContent.startsWith('焚化 '))[0]!;
      incBtn.emit('click');
      const incShadowCard = root.findAll(
        (e) => e.classList.contains('iw-deck-card') && e.dataset.element === 'shadow',
      )[0]!;
      incShadowCard.emit('mouseenter');
      {
        const { bar, pill, metric } = getHealthEls();
        expect(bar.dataset.previewTone).toMatch(/^(upgrade|downgrade|neutral)$/);
        expect(bar.classList.contains(`is-preview-${bar.dataset.previewTone}`)).toBe(true);
        expect(pill.textContent).toBe('焚化预览');
        expect(metric.textContent).not.toMatch(FORBIDDEN_EN_RE);
      }
      incShadowCard.emit('mouseleave');
      assertBaseline(expectedN4);

      // 退出焚化模式回到浏览态
      const incBtnExit = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.startsWith('焚化 '),
      )[0]!;
      incBtnExit.emit('click');
      assertBaseline(expectedN4);

      // 1c. 左栏货架灯芯悬停联动 → 切为购芯预览，移出复原
      const shelfCardsN4 = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      const wickShelfCard = shelfCardsN4[2]!;
      wickShelfCard.emit('mouseenter');
      {
        const { bar, pill, metric } = getHealthEls();
        expect(bar.dataset.previewTone).toMatch(/^(upgrade|downgrade|neutral)$/);
        expect(bar.classList.contains(`is-preview-${bar.dataset.previewTone}`)).toBe(true);
        expect(pill.textContent).toBe('购芯预览');
        expect(metric.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(bar.title).toContain(`购芯预览：${metric.textContent}`);
      }
      wickShelfCard.emit('mouseleave');
      assertBaseline(expectedN4);

      // 1d. 右栏卖出核心灯芯按钮悬停联动 → 切为卖芯预览 (downgrade)，移出复原
      const sellSnowBridgeBtn = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.includes('#2 断桥雪'),
      )[0]!;
      sellSnowBridgeBtn.emit('mouseenter');
      {
        const { bar, pill, metric } = getHealthEls();
        expect(bar.dataset.previewTone).toBe('downgrade');
        expect(bar.classList.contains('is-preview-downgrade')).toBe(true);
        expect(pill.textContent).toBe('卖芯预览');
        expect(metric.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(bar.title).toContain(`卖芯预览：${metric.textContent}`);
      }
      sellSnowBridgeBtn.emit('mouseleave');
      assertBaseline(expectedN4);

      // 1e. [RT6-P1-4] 常规夜（N3）打开符牌包（pendingCardPack）与秘籍卷轴（pendingManualPack）时，弹窗内联 .iw-pack-health-context 实时联动
      const shopN3 = openNightShop(3, player, [], new SeededRng('build-health-dom-n3'));
      const expectedN3 = computeShopDeckBuildHealth(shopN3, player, WICKS_BY_ID)!;
      const packFrostCard = mkCard('pack_n3_f10', 'frost', 10, 'cinnabar');
      const packEmberCard = mkCard('pack_n3_e2', 'ember', 2, 'none');
      ui.update(
        {
          ...shopN3,
          pendingCardPack: {
            sourceSlotIndex: 6,
            packName: '单色灵墨包',
            packTag: '同素纯色',
            remainingPicks: 1,
            choices: [packFrostCard, packEmberCard, mkCard('pack_n3_f8', 'frost', 8)],
          },
        },
        player,
      );
      {
        const packBox = root.findAll((e) => e.classList.contains('iw-pack-box'))[0]!;
        expect(packBox.findAll((e) => e.classList.contains('iw-pack-boss-context'))).toHaveLength(0);
        const packHealthCtx = packBox.findAll((e) =>
          e.classList.contains('iw-pack-health-context'),
        )[0]!;
        expect(packHealthCtx).toBeDefined();
        const basePackHealthText = `${expectedN3.pillText} · ${expectedN3.ratioText}`;
        expect(packHealthCtx.textContent).toBe(basePackHealthText);
        expect(packHealthCtx.title).toBe(expectedN3.tooltipText);
        expect(packHealthCtx.dataset.previewTone).toBeUndefined();

        const packCardBtns = packBox.findAll((e) => e.classList.contains('iw-card'));
        expect(packCardBtns.length).toBeGreaterThanOrEqual(2);
        packCardBtns[0]!.emit('mouseenter');
        expect(packHealthCtx.dataset.previewTone).toMatch(/^(upgrade|downgrade|neutral)$/);
        expect(
          packHealthCtx.classList.contains(`is-preview-${packHealthCtx.dataset.previewTone}`),
        ).toBe(true);
        expect(packHealthCtx.textContent).toContain('✦ 开包预览 · ');
        expect(packHealthCtx.title).toContain('开包预览：');
        expect(packHealthCtx.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(packHealthCtx.title).not.toMatch(FORBIDDEN_EN_RE);

        packCardBtns[0]!.emit('mouseleave');
        expect(packHealthCtx.dataset.previewTone).toBeUndefined();
        expect(packHealthCtx.classList.contains('is-preview-upgrade')).toBe(false);
        expect(packHealthCtx.classList.contains('is-preview-downgrade')).toBe(false);
        expect(packHealthCtx.classList.contains('is-preview-neutral')).toBe(false);
        expect(packHealthCtx.textContent).toBe(basePackHealthText);
        expect(packHealthCtx.title).toBe(expectedN3.tooltipText);
      }

      // 常规夜（N3）打开秘籍卷轴（pendingManualPack）：弹窗内联 .iw-pack-health-context 悬停切入 upgrade 预览，移出复原；背后货架灯芯不触发
      ui.update(
        {
          ...shopN3,
          pendingManualPack: {
            slotIndex: 7,
            packId: 'manual_high_hand',
            packName: '大牌秘典',
            remainingPicks: 1,
            levelsPerPick: 2,
            choices: ['flush', 'straight', 'full_house'],
          },
        },
        player,
      );
      {
        const packBox = root.findAll((e) => e.classList.contains('iw-pack-box'))[0]!;
        expect(packBox.findAll((e) => e.classList.contains('iw-pack-boss-context'))).toHaveLength(0);
        const packHealthCtx = packBox.findAll((e) =>
          e.classList.contains('iw-pack-health-context'),
        )[0]!;
        const basePackHealthText = `${expectedN3.pillText} · ${expectedN3.ratioText}`;
        expect(packHealthCtx.textContent).toBe(basePackHealthText);

        const manualChoiceBtn = packBox.findAll((e) =>
          e.classList.contains('iw-manual-scroll-card'),
        )[0]!;
        manualChoiceBtn.emit('mouseenter');
        const { bar, pill, metric } = getHealthEls();
        expect(bar.dataset.previewTone).toBe('upgrade');
        expect(bar.classList.contains('is-preview-upgrade')).toBe(true);
        expect(pill.textContent).toBe('开包预览');
        expect(bar.title).toContain(`开包预览：${metric.textContent}`);
        expect(metric.textContent).not.toMatch(FORBIDDEN_EN_RE);

        expect(packHealthCtx.dataset.previewTone).toBe('upgrade');
        expect(packHealthCtx.classList.contains('is-preview-upgrade')).toBe(true);
        expect(packHealthCtx.textContent).toBe(`✦ 开包预览 · ${metric.textContent}`);
        expect(packHealthCtx.title).toContain(`开包预览：${metric.textContent}`);

        manualChoiceBtn.emit('mouseleave');
        assertBaseline(expectedN3);
        expect(packHealthCtx.dataset.previewTone).toBeUndefined();
        expect(packHealthCtx.textContent).toBe(basePackHealthText);
        expect(packHealthCtx.title).toBe(expectedN3.tooltipText);

        // 开包态下悬停背后货架灯芯应被 actionAllowed 抑制
        const pendingWickCard = root.findAll((e) => e.classList.contains('iw-shelf-card'))[2]!;
        pendingWickCard.emit('mouseenter');
        assertBaseline(expectedN3);
        expect(packHealthCtx.dataset.previewTone).toBeUndefined();
      }

      // 1f. 零动态 .innerHTML、零英文枚举与 §7 CSS 合规校验
      const healthBarNodes = getHealthEls().bar.findAll(() => true);
      for (const node of healthBarNodes) {
        expect(node.innerHTML).toBe('');
        expect(node.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(node.title).not.toMatch(FORBIDDEN_EN_RE);
      }

      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-deck-health-slot\s*\{([^}]*)\}/,
        /\.iw-deck-health-bar\s*\{([^}]*)\}/,
        /\.iw-deck-health-pill\s*\{([^}]*)\}/,
        /\.iw-deck-health-pill\.is-strong\s*\{([^}]*)\}/,
        /\.iw-deck-health-pill\.is-shaping\s*\{([^}]*)\}/,
        /\.iw-deck-health-pill\.is-scattered\s*\{([^}]*)\}/,
        /\.iw-deck-health-metric\s*\{([^}]*)\}/,
        /\.iw-deck-health-bar\.is-preview-upgrade\s*\{([^}]*)\}/,
        /\.iw-deck-health-bar\.is-preview-downgrade\s*\{([^}]*)\}/,
        /\.iw-deck-health-bar\.is-preview-neutral\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-strong\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-shaping\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-scattered\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-preview-upgrade\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-preview-downgrade\s*\{([^}]*)\}/,
        /\.iw-pack-health-context\.is-preview-neutral\s*\{([^}]*)\}/,
      ]) {
        const match = cssText.match(selRe);
        const ruleBody = match?.[1] ?? '';
        expect(ruleBody.length).toBeGreaterThan(0);
        expect(ruleBody).not.toMatch(
          /#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|\b(red|orange)\b/i,
        );
        expect(ruleBody).not.toMatch(/\d+(vw|vh)\b/);
      }

      // =========================================================================
      // 2. Boss 前夜（night: 6）：顶栏 .iw-boss-readiness-strip 与中栏 .iw-deck-health-bar 双联动互不干扰
      // =========================================================================
      const shopN6 = openNightShop(6, player, [], new SeededRng('build-health-dom-n6'));
      const expectedN6 = computeShopDeckBuildHealth(shopN6, player, WICKS_BY_ID)!;
      ui.update(shopN6, player);

      const bossStripN6 = root.findAll((e) => e.classList.contains('iw-boss-readiness-strip'))[0]!;
      expect(bossStripN6.style.display).toBe('flex');
      expect(bossStripN6.classList.contains('is-preview-active')).toBe(false);
      assertBaseline(expectedN6);

      // 悬停右栏卖出核心灯芯 → 顶栏 Boss 估测条与中栏构筑健康条同时切入 downgrade 预览
      const sellBtnN6 = root.findAll(
        (e) => e.tagName === 'BUTTON' && e.textContent.includes('#2 断桥雪'),
      )[0]!;
      sellBtnN6.emit('mouseenter');
      expect(bossStripN6.classList.contains('is-preview-active')).toBe(true);
      expect(bossStripN6.dataset.previewTone).toBe('downgrade');
      {
        const { bar, pill } = getHealthEls();
        expect(bar.classList.contains('is-preview-downgrade')).toBe(true);
        expect(bar.dataset.previewTone).toBe('downgrade');
        expect(pill.textContent).toBe('卖芯预览');
      }

      // 移出后两者同时完整复原各自基态
      sellBtnN6.emit('mouseleave');
      expect(bossStripN6.classList.contains('is-preview-active')).toBe(false);
      expect(bossStripN6.dataset.previewTone).toBeUndefined();
      assertBaseline(expectedN6);

      // 悬停左栏兵刃卡 → 顶栏 Boss 估测条联动，中栏构筑健康条保持基态不受干扰
      const weaponShelfCardN6 = root.findAll((e) => e.classList.contains('iw-shelf-card'))[0]!;
      weaponShelfCardN6.emit('mouseenter');
      expect(bossStripN6.classList.contains('is-preview-active')).toBe(true);
      assertBaseline(expectedN6);
      weaponShelfCardN6.emit('mouseleave');
      expect(bossStripN6.classList.contains('is-preview-active')).toBe(false);
      assertBaseline(expectedN6);
    } finally {
      ui.destroy();
    }
  });
});
