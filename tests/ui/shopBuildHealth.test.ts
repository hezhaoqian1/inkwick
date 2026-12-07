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
  computePackChoicesBuildHealthImpacts,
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
      // [N1-FEEL-3] 0-wick 无流派起手统一展示中性 shaping（待定流派 · 选首芯），不误标绿色 strong
      expect(h1!.healthTier).toBe('shaping');
      expect(h1!.pillText).toBe('待定流派 · 选首芯');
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

    // 2b. 未提纯散乱 40 张起始牌组配纯同素灯芯（中后期 N6 严格不放水）→ 真实低命中率判 scattered
    const looseFrostPlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      ],
    };
    const looseFrostHealth = computeShopDeckBuildHealth({ night: 6 }, looseFrostPlayer, WICKS_BY_ID)!;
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

    // 6. 无芯新手：回退通用成牌口径，以中性 shaping 提示待定流派选首芯（保留真实成牌率遥测）
    const novicePlayer: ShopPlayerSnapshot = {
      ...base,
      wicks: [],
    };
    const noviceHealth = computeShopDeckBuildHealth({ night: 1 }, novicePlayer, WICKS_BY_ID)!;
    expect(noviceHealth.buildBadge).toBe('通用成牌');
    expect(noviceHealth.targetHandLabel).toBe('成牌');
    expect(noviceHealth.targetHitRatePct).toBe(noviceHealth.madeHandRatePct);
    expect(noviceHealth.healthTier).toBe('shaping');
    expect(noviceHealth.pillText).toBe('待定流派 · 选首芯');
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

    // 5/5 满灯芯槽：重复持有返回 null，非重复灯芯返回换芯对比
    const fullWicks: readonly WickState[] = [
      ...player.wicks,
      { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
    ];
    const dupWickDef = WICKS_BY_ID.wick_winter_ink!;
    expect(
      previewShopDeckBuildHealthAction(
        shopState,
        { ...player, wicks: fullWicks },
        {
          kind: 'buy_wick',
          slot: {
            wickId: dupWickDef.id,
            name: dupWickDef.name,
            sect: dupWickDef.sect,
            isTwin: false,
            price: dupWickDef.price,
          },
        },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      ),
    ).toBeNull();
    if (wickSlot.category === 'wick' && !fullWicks.some((w) => w.id === wickSlot.wickId)) {
      const fullSwapPreview = previewShopDeckBuildHealthAction(
        shopState,
        { ...player, wicks: fullWicks },
        { kind: 'buy_wick', slot: wickSlot },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      );
      expect(fullSwapPreview).not.toBeNull();
      expect(fullSwapPreview!.previewTag).toBe('换芯对比');
      expect(fullSwapPreview!.swapTargetSlotIndex).toBeGreaterThanOrEqual(0);
      expect(fullSwapPreview!.swapTargetSlotIndex).toBeLessThan(5);
      assertPureChineseDelta(fullSwapPreview!);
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

  it('N14 满 5 芯换芯对比：悬停「青瓷脆」推荐替 #5 夜市商灯（upgrade），全替均降与并蒂上限正确处理，且 DOM 亮 .is-swap-target 并无损清除', () => {
    type Listener = (e?: unknown) => void;
    class SwapDomEl {
      id = '';
      tagName: string;
      ownerDocument: SwapDomDoc;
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
      children: SwapDomEl[] = [];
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
      constructor(doc: SwapDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: SwapDomEl): SwapDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: SwapDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: SwapDomEl[]): void {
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
      findAll(pred: (el: SwapDomEl) => boolean): SwapDomEl[] {
        const out: SwapDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      collectAllText(): string {
        return [this.textContent, ...this.children.map((c) => c.collectAllText())]
          .filter(Boolean)
          .join(' ');
      }
    }
    class SwapDomDoc {
      activeElement: SwapDomEl | null = null;
      defaultView = {
        localStorage: { getItem: () => null, setItem: () => {} },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      head: SwapDomEl;
      private byId = new Map<string, SwapDomEl>();
      constructor() {
        this.head = new SwapDomEl(this, 'head');
      }
      getElementById(id: string): SwapDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): SwapDomEl {
        const el = new SwapDomEl(this, tag);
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
    // N14 霜流：24 张霜牌（其中 6 张带琉璃蜡封）+ 4 张杂牌；已满 5 芯（4 霜芯 + #5 夜市商灯）
    const n14FrostDeck: Card[] = [
      ...Array.from({ length: 6 }, (_, i) =>
        mkCard(`n14_fg_${i}`, 'frost', ((i % 6) + 5) as Card['rank'], 'glaze'),
      ),
      ...Array.from({ length: 18 }, (_, i) =>
        mkCard(`n14_f_${i}`, 'frost', ((i % 10) + 1) as Card['rank'], 'none'),
      ),
      mkCard('n14_e1', 'ember', 2),
      mkCard('n14_t1', 'thunder', 3),
      mkCard('n14_s1', 'shadow', 4),
      mkCard('n14_e2', 'ember', 5),
    ];
    const n14Player: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 180,
      deck: n14FrostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 5 },
    };

    const celadonDef = WICKS_BY_ID.wick_celadon_glaze!;
    const celadonSlot = {
      slotIndex: 2,
      category: 'wick' as const,
      id: 'slot_celadon_n14',
      wickId: celadonDef.id,
      name: celadonDef.name,
      sect: celadonDef.sect,
      rarity: celadonDef.rarity,
      isTwin: false,
      basePrice: celadonDef.price,
      price: celadonDef.price,
      locked: false,
      sold: false,
      shortEffect: celadonDef.shortEffect,
    };
    const rawN14 = openNightShop(14, n14Player, [], new SeededRng('n14-swap-wick-repro'));
    const shopN14: ShopState = {
      ...rawN14,
      slots: rawN14.slots.map((s) => (s.slotIndex === 2 ? celadonSlot : s)),
    };

    // 1. 纯函数校验：悬停「青瓷脆」返回换芯对比，推荐替 #5 夜市商灯（index 4），upgrade 且均分显著上升
    const swapDelta = previewShopDeckBuildHealthAction(
      shopN14,
      n14Player,
      { kind: 'buy_wick', slot: celadonSlot },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(swapDelta).not.toBeNull();
    expect(swapDelta!.previewTag).toBe('换芯对比');
    expect(swapDelta!.swapTargetSlotIndex).toBe(4);
    expect(swapDelta!.swapTargetWickName).toBe('夜市商灯');
    expect(swapDelta!.tone).toBe('upgrade');
    expect(swapDelta!.smartScoreDelta).toBeGreaterThan(0);
    expect(swapDelta!.previewText).toContain('#5 夜市商灯');
    assertPureChineseDelta(swapDelta!);

    // 2. 重复持有灯芯仍返回 null
    const dupDef = WICKS_BY_ID.wick_winter_ink!;
    expect(
      previewShopDeckBuildHealthAction(
        shopN14,
        n14Player,
        {
          kind: 'buy_wick',
          slot: {
            wickId: dupDef.id,
            name: dupDef.name,
            sect: dupDef.sect,
            isTwin: false,
            price: dupDef.price,
          },
        },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      ),
    ).toBeNull();

    // 3. 5 槽全核心霜芯悬停低收益异门「余烬」→ 全替均降 downgrade
    const fiveFrostPlayer: ShopPlayerSnapshot = {
      ...n14Player,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
      ],
    };
    const emberDef = WICKS_BY_ID.wick_remnant_ember!;
    const downgradeDelta = previewShopDeckBuildHealthAction(
      shopN14,
      fiveFrostPlayer,
      {
        kind: 'buy_wick',
        slot: {
          wickId: emberDef.id,
          name: emberDef.name,
          sect: emberDef.sect,
          isTwin: false,
          price: emberDef.price,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(downgradeDelta).not.toBeNull();
    expect(downgradeDelta!.previewTag).toBe('换芯对比');
    expect(downgradeDelta!.tone).toBe('downgrade');
    expect(downgradeDelta!.previewText).toContain('全替均降');
    expect(downgradeDelta!.swapTargetSlotIndex).toBeGreaterThanOrEqual(0);
    expect(downgradeDelta!.swapTargetSlotIndex).toBeLessThan(5);
    assertPureChineseDelta(downgradeDelta!);

    // 4. 并蒂上限保护：已满 2 枚并蒂（槽 1、槽 3），悬停第 3 枚并蒂仅可替换已有并蒂槽位（1 或 3）
    const twoTwinPlayer: ShopPlayerSnapshot = {
      ...n14Player,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_dual_frost_thunder', sect: 'frost', secondarySect: 'thunder', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
    };
    const thirdTwinDef = WICKS_BY_ID.wick_dual_frost_shadow!;
    const twinSwapDelta = previewShopDeckBuildHealthAction(
      shopN14,
      twoTwinPlayer,
      {
        kind: 'buy_wick',
        slot: {
          wickId: thirdTwinDef.id,
          name: thirdTwinDef.name,
          sect: thirdTwinDef.sect,
          secondarySect: thirdTwinDef.secondarySect,
          isTwin: true,
          price: thirdTwinDef.price,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(twinSwapDelta).not.toBeNull();
    expect([1, 3]).toContain(twinSwapDelta!.swapTargetSlotIndex);
    assertPureChineseDelta(twinSwapDelta!);

    // 5. DOM 端到端闭环：5 槽满（购买按钮禁用）悬停「青瓷脆」卡 → 中栏切「换芯对比」+ 右栏第 5 槽挂 .is-swap-target + 横幅附「✦ 换芯建议：」→ 移开无损清除
    const doc = new SwapDomDoc();
    const root = new SwapDomEl(doc, 'div');
    const ui = new ShopUI({});
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(shopN14, n14Player);
      const shelfCards = root.findAll((e) => e.classList.contains('iw-shelf-card'));
      const celadonCard = shelfCards[2]!;
      const celadonBuyBtn = celadonCard.findAll((e) => e.classList.contains('iw-shelf-buy-btn'))[0]!;
      expect(celadonBuyBtn.disabled).toBe(true);

      celadonCard.emit('mouseenter');
      const healthBar = root.findAll((e) => e.classList.contains('iw-deck-health-bar'))[0]!;
      const healthPill = healthBar.findAll((e) => e.classList.contains('iw-deck-health-pill'))[0]!;
      const healthMetric = healthBar.findAll((e) =>
        e.classList.contains('iw-deck-health-metric'),
      )[0]!;
      expect(healthPill.textContent).toBe('换芯对比');
      expect(healthBar.classList.contains('is-preview-upgrade')).toBe(true);
      expect(healthMetric.textContent).toContain('#5 夜市商灯');
      expect(healthMetric.textContent).not.toMatch(FORBIDDEN_EN_RE);

      const wickSlots = root.findAll((e) => e.classList.contains('iw-wick-slot'));
      expect(wickSlots).toHaveLength(5);
      expect(wickSlots[4]!.classList.contains('is-swap-target')).toBe(true);
      expect(wickSlots.filter((s) => s.classList.contains('is-swap-target'))).toHaveLength(1);

      const previewBanner = root.findAll((e) => e.classList.contains('iw-wick-preview-banner'))[0]!;
      expect(previewBanner.classList.contains('is-visible')).toBe(true);
      expect(previewBanner.collectAllText()).toContain('✦ 换芯建议：');
      expect(previewBanner.collectAllText()).not.toMatch(FORBIDDEN_EN_RE);

      celadonCard.emit('mouseleave');
      expect(wickSlots.filter((s) => s.classList.contains('is-swap-target'))).toHaveLength(0);
      expect(healthBar.classList.contains('is-preview-upgrade')).toBe(false);
      expect(healthBar.dataset.previewTone).toBeUndefined();
      expect(previewBanner.classList.contains('is-visible')).toBe(false);

      // §7 CSS 合规检查（零 vw/vh、零红橙边框/背景）
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-wick-slot\.is-swap-target\s*\{([^}]*)\}/,
        /\.iw-wick-preview-banner\.is-blocked\s*\{([^}]*)\}/,
        /\.iw-wick-preview-swap\s*\{([^}]*)\}/,
      ]) {
        const match = cssText.match(selRe);
        const body = match?.[1] ?? '';
        expect(body.length).toBeGreaterThan(0);
        expect(body).not.toMatch(
          /#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|212,\s*118,\s*102|255,\s*60|\b(red|orange)\b/i,
        );
        expect(body).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('N12 常规夜秘籍卷轴与符牌包卡片直出实战均分收益胶囊（computePackChoicesBuildHealthImpacts + DOM + §7 CSS）', () => {
    type Listener = (e?: unknown) => void;
    class PackDomEl {
      id = '';
      tagName: string;
      ownerDocument: PackDomDoc;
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
      children: PackDomEl[] = [];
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
      constructor(doc: PackDomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(k: string, v: string): void {
        this.attrs.set(k, v);
      }
      appendChild(child: PackDomEl): PackDomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: PackDomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: PackDomEl[]): void {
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
      findAll(pred: (el: PackDomEl) => boolean): PackDomEl[] {
        const out: PackDomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
    }
    class PackDomDoc {
      activeElement: PackDomEl | null = null;
      defaultView = {
        localStorage: { getItem: () => null, setItem: () => {} },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      head: PackDomEl;
      private byId = new Map<string, PackDomEl>();
      constructor() {
        this.head = new PackDomEl(this, 'head');
      }
      getElementById(id: string): PackDomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): PackDomEl {
        const el = new PackDomEl(this, tag);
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

    const base = createInitialShopPlayer('frost_wanderer', 200);
    // 24 张纯霜高分散点牌组（无四条/顺子干扰）：主攻同元素
    const frostDeckN12: Card[] = [
      ...Array.from({ length: 22 }, (_, i) =>
        mkCard(`n12_f_${i}`, 'frost', ([1, 3, 5, 7, 9, 10][i % 6]!) as Card['rank']),
      ),
      mkCard('n12_e2', 'ember', 2),
      mkCard('n12_s4', 'shadow', 4),
    ];
    const frostPlayerN12: ShopPlayerSnapshot = {
      ...base,
      deck: frostDeckN12,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 3 },
    };

    const shopN12 = openNightShop(12, frostPlayerN12, [], new SeededRng('n12-pack-health-impact'));
    const masterPack = {
      slotIndex: 7,
      packId: 'manual_master',
      packName: '宗师孤本',
      remainingPicks: 1,
      levelsPerPick: 2,
      choices: ['flush', 'four_of_a_kind', 'full_house', 'straight'] as const,
    };

    // 1. 纯函数校验：flush 获本包最优，four_of_a_kind 与 straight 为 neutral (+0%)
    const manualImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      frostPlayerN12,
      { kind: 'manual', pack: masterPack },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(manualImpacts).toHaveLength(4);
    expect(manualImpacts[0]).not.toBeNull();
    expect(manualImpacts[0]!.isBestInPack).toBe(true);
    expect(manualImpacts[0]!.tone).toBe('best');
    expect(manualImpacts[0]!.impactText).toContain('★ 本包最优');
    expect(manualImpacts[0]!.delta!.smartScoreDelta).toBeGreaterThan(0);

    expect(manualImpacts[1]).not.toBeNull();
    expect(manualImpacts[1]!.isBestInPack).toBe(false);
    expect(manualImpacts[1]!.tone).toBe('neutral');
    expect(manualImpacts[1]!.impactText).toContain('+0%');

    expect(manualImpacts[3]).not.toBeNull();
    expect(manualImpacts[3]!.isBestInPack).toBe(false);
    expect(manualImpacts[3]!.tone).toBe('neutral');
    expect(manualImpacts[3]!.impactText).toContain('+0%');

    for (const item of manualImpacts) {
      expect(item).not.toBeNull();
      expect(item!.impactText).not.toMatch(FORBIDDEN_EN_RE);
      expect(item!.title).not.toMatch(FORBIDDEN_EN_RE);
    }

    // 2. 常规夜符牌包纯函数校验：高收益霜琉璃 10 拿 best，异元素烬 1 稀释牌库拿 downgrade
    const cardPackN12 = {
      sourceSlotIndex: 6,
      packName: '奇珍符牌包',
      remainingPicks: 1,
      choices: [
        mkCard('n12_offer_f10', 'frost', 10, 'cinnabar'),
        mkCard('n12_offer_e1', 'ember', 1, 'none'),
        mkCard('n12_offer_s2', 'shadow', 2, 'none'),
      ],
    };
    const cardImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      frostPlayerN12,
      { kind: 'card', pack: cardPackN12 },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(cardImpacts).toHaveLength(3);
    expect(cardImpacts[0]!.isBestInPack).toBe(true);
    expect(cardImpacts[0]!.tone).toBe('best');
    expect(cardImpacts[0]!.impactText).toContain('★ 本包最优');
    expect(cardImpacts[1]!.tone).toBe('downgrade');
    expect(cardImpacts[1]!.impactText).toContain('稀释牌库');
    for (const item of cardImpacts) {
      expect(item!.impactText).not.toMatch(FORBIDDEN_EN_RE);
      expect(item!.title).not.toMatch(FORBIDDEN_EN_RE);
    }

    // 3. DOM 端到端校验：常规夜秘籍包 4 张卡各挂 1 枚 .iw-pack-health-impact、零英文泄漏、Boss 前夜不叠加
    const doc = new PackDomDoc();
    const root = new PackDomEl(doc, 'div');
    const ui = new ShopUI({});
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(
        {
          ...shopN12,
          pendingManualPack: {
            ...masterPack,
            choices: [...masterPack.choices],
          },
        },
        frostPlayerN12,
      );
      const manualCards = root.findAll((e) => e.classList.contains('iw-manual-scroll-card'));
      expect(manualCards).toHaveLength(4);
      const manualPills = root.findAll((e) => e.classList.contains('iw-pack-health-impact'));
      expect(manualPills).toHaveLength(4);
      expect(root.findAll((e) => e.classList.contains('iw-manual-boss-impact'))).toHaveLength(0);
      expect(manualPills[0]!.classList.contains('is-best')).toBe(true);
      expect(manualPills[0]!.textContent).toContain('★ 本包最优');
      expect(manualPills[1]!.classList.contains('is-neutral')).toBe(true);
      expect(manualPills[3]!.classList.contains('is-neutral')).toBe(true);
      for (const pill of manualPills) {
        expect(pill.innerHTML).toBe('');
        expect(pill.textContent).not.toMatch(FORBIDDEN_EN_RE);
        expect(pill.title).not.toMatch(FORBIDDEN_EN_RE);
      }

      // 常规夜符牌包 DOM
      ui.update(
        {
          ...shopN12,
          pendingCardPack: cardPackN12,
        },
        frostPlayerN12,
      );
      const cardPills = root.findAll((e) => e.classList.contains('iw-pack-health-impact'));
      expect(cardPills).toHaveLength(3);
      expect(root.findAll((e) => e.classList.contains('iw-pack-boss-impact'))).toHaveLength(0);
      expect(cardPills[0]!.classList.contains('is-best')).toBe(true);
      expect(cardPills[1]!.classList.contains('is-downgrade')).toBe(true);

      // Boss 前夜（N13）保持原有 .iw-manual-boss-impact / .iw-pack-boss-impact，严禁叠加 .iw-pack-health-impact
      const shopN13 = openNightShop(13, frostPlayerN12, [], new SeededRng('n13-no-dup-impact'));
      ui.update(
        {
          ...shopN13,
          pendingManualPack: {
            ...masterPack,
            choices: [...masterPack.choices],
          },
        },
        frostPlayerN12,
      );
      expect(root.findAll((e) => e.classList.contains('iw-manual-boss-impact'))).toHaveLength(4);
      expect(root.findAll((e) => e.classList.contains('iw-pack-health-impact'))).toHaveLength(0);

      // §7 CSS 正则全过
      const cssText = doc.getElementById(UI_STYLE_ELEMENT_ID)?.textContent ?? '';
      for (const selRe of [
        /\.iw-pack-health-impact\s*\{([^}]*)\}/,
        /\.iw-pack-health-impact\.is-best\s*\{([^}]*)\}/,
        /\.iw-pack-health-impact\.is-upgrade\s*\{([^}]*)\}/,
        /\.iw-pack-health-impact\.is-neutral\s*\{([^}]*)\}/,
        /\.iw-pack-health-impact\.is-downgrade\s*\{([^}]*)\}/,
        /\.iw-manual-scroll-card\s+\.iw-pack-health-impact\s*\{([^}]*)\}/,
      ]) {
        const match = cssText.match(selRe);
        const body = match?.[1] ?? '';
        expect(body.length).toBeGreaterThan(0);
        expect(body).not.toMatch(
          /#C8412D|#E03A2E|#FF3322|200,\s*65,\s*45|255,\s*60|\b(red|orange)\b/i,
        );
        expect(body).not.toMatch(/\d+(vw|vh)\b/);
      }
    } finally {
      ui.destroy();
    }
  });

  it('[P2-3] 满 5 芯替换「夜市商灯」时同步重算涨回原价后的购价（与 sellWickInShop+buyShelfItem 比特一致，且差墨时显示「差 X 墨」）', () => {
    const base = createInitialShopPlayer('frost_wanderer', 63);
    const frostDeck: Card[] = [
      ...Array.from({ length: 6 }, (_, i) =>
        mkCard(`p23_fg_${i}`, 'frost', ((i % 6) + 5) as Card['rank'], 'glaze'),
      ),
      ...Array.from({ length: 18 }, (_, i) =>
        mkCard(`p23_f_${i}`, 'frost', ((i % 10) + 1) as Card['rank'], 'none'),
      ),
    ];
    // 夜市商灯 price=16 (sell refund=8, shopPriceMult=0.85)，青瓷脆 basePrice=24 (85折=20)
    // 初始 63 墨：卖夜市商灯 +8 -> 71 墨；涨回原价 24 墨购入 -> 剩 47 墨（守财灯 +4 倍率）
    // 若误用 85 折 20 墨：剩 51 墨（守财灯虚高为 +5 倍率！）
    const peddlerMiserPlayer: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 63,
      deck: frostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 4 },
    };
    const celadonDef = WICKS_BY_ID.wick_celadon_glaze!;
    const discountedPrice = Math.max(1, Math.round(celadonDef.price * 0.85));
    expect(celadonDef.price).toBe(24);
    expect(discountedPrice).toBe(20);

    const celadonSlot = {
      slotIndex: 2,
      category: 'wick' as const,
      id: 'slot_celadon_p23',
      wickId: celadonDef.id,
      name: celadonDef.name,
      sect: celadonDef.sect,
      rarity: celadonDef.rarity,
      isTwin: false,
      basePrice: celadonDef.price,
      price: discountedPrice,
      locked: false,
      sold: false,
      shortEffect: celadonDef.shortEffect,
    };
    const rawShop = openNightShop(10, peddlerMiserPlayer, [], new SeededRng('p23-peddler-swap'));
    const shopState: ShopState = {
      ...rawShop,
      slots: rawShop.slots.map((s) => (s.slotIndex === 2 ? celadonSlot : s)),
    };

    // 真实引擎：先卖 #5 夜市商灯（价格涨回 24），再买青瓷脆 -> 剩 47 墨
    const sellRes = sellWickInShop(shopState, peddlerMiserPlayer, 4);
    expect(sellRes.ok).toBe(true);
    if (!sellRes.ok) throw new Error('sell failed');
    const repricedSlot = sellRes.state.slots[2]!;
    expect(repricedSlot.price).toBe(24);
    const buyRes = buyShelfItem(sellRes.state, sellRes.player, 2, new SeededRng('p23-buy'));
    expect(buyRes.ok).toBe(true);
    if (!buyRes.ok) throw new Error('buy failed');
    expect(buyRes.player.inkDrops).toBe(47);

    const realAfter = computeShopDeckBuildHealth(buyRes.state, buyRes.player, WICKS_BY_ID)!;
    const inflatedAfter = computeShopDeckBuildHealth(
      buyRes.state,
      { ...buyRes.player, inkDrops: 51 },
      WICKS_BY_ID,
    )!;
    expect(inflatedAfter.avgSmartScore).toBeGreaterThan(realAfter.avgSmartScore);

    // A1. 带 basePrice 悬停预览：与真实引擎 100% 比特一致，且资金充足时不出现「差 X 墨」
    const previewWithBase = previewShopDeckBuildHealthAction(
      shopState,
      peddlerMiserPlayer,
      { kind: 'buy_wick', slot: celadonSlot },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    )!;
    expect(previewWithBase).not.toBeNull();
    expect(previewWithBase.swapTargetSlotIndex).toBe(4);
    expect(previewWithBase.after).toEqual(realAfter);
    expect(previewWithBase.previewText).not.toContain('差 ');
    assertPureChineseDelta(previewWithBase);

    // A2. 未显式提供 basePrice（仅提供 85 折 price=20）时同样准确反推/折算为 24 墨
    const previewWithoutBase = previewShopDeckBuildHealthAction(
      shopState,
      peddlerMiserPlayer,
      {
        kind: 'buy_wick',
        slot: {
          wickId: celadonDef.id,
          name: celadonDef.name,
          sect: celadonDef.sect,
          isTwin: false,
          price: discountedPrice,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    )!;
    expect(previewWithoutBase).not.toBeNull();
    expect(previewWithoutBase.swapTargetSlotIndex).toBe(4);
    expect(previewWithoutBase.after).toEqual(realAfter);

    // B. 临界资金：13 墨 + 卖夜市商灯 8 墨 = 21 墨（看似够买 85 折 20 墨，但涨回原价 24 墨后实差 3 墨！）
    const tightInkPlayer: ShopPlayerSnapshot = {
      ...base,
      inkDrops: 13,
      deck: frostDeck,
      wicks: [
        { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
        { id: 'wick_frozen_sleeve', sect: 'frost', stacks: 0 },
        { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
        { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
        { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
      ],
      manualLevels: { ...base.manualLevels, flush: 4 },
    };
    const tightPreview = previewShopDeckBuildHealthAction(
      shopState,
      tightInkPlayer,
      { kind: 'buy_wick', slot: celadonSlot },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    )!;
    expect(tightPreview).not.toBeNull();
    expect(tightPreview.swapTargetSlotIndex).toBe(4);
    expect(tightPreview.previewText).toContain('（差 3 墨）');
    assertPureChineseDelta(tightPreview);
  });

  it('[N1-FEEL-3] N1 无芯待定型 + 首芯购入不误降 + N1-N3 诚实听牌/起步进度 + N2 错配/N6 严格偏松散', () => {
    // 1. N1 0-wick 寒江客：不得伪装绿色「成牌率 100% / 已成型」，改为中性 shaping「待定流派 · 选首芯」且保留真实成牌率遥测
    const frostBase = createInitialShopPlayer('frost_wanderer', 200);
    const n1ZeroA = computeShopDeckBuildHealth({ night: 1 }, frostBase, WICKS_BY_ID)!;
    const n1ZeroB = computeShopDeckBuildHealth({ night: 1 }, frostBase, WICKS_BY_ID)!;
    expect(n1ZeroA).not.toBeNull();
    expect(n1ZeroA).toEqual(n1ZeroB);
    expect(n1ZeroA.targetHitRatePct).toBe(100);
    expect(n1ZeroA.madeHandRatePct).toBe(100);
    expect(n1ZeroA.nearReadyRatePct).toBeUndefined();
    expect(n1ZeroA.healthTier).toBe('shaping');
    expect(n1ZeroA.pillText).toBe('待定流派 · 选首芯');
    expect(n1ZeroA.tooltipText).toContain('构筑方向：通用成牌（待定型）');
    expect(n1ZeroA.tooltipText).toContain('任意成牌率 100%');
    expect(n1ZeroA.tooltipText).toContain('先买首枚核心灯芯确立流派');
    expect(n1ZeroA.tooltipText).not.toContain('已成型');
    assertPureChineseHealth(n1ZeroA);

    // 2. N1 0-wick 寒江客悬停首枚核心芯「寒砚」：均分显著提升，严格判 upgrade（不得因口径切换误判 downgrade）
    const winterInkDef = WICKS_BY_ID.wick_winter_ink!;
    const hoverFirstWick = previewShopDeckBuildHealthAction(
      { night: 1 },
      frostBase,
      {
        kind: 'buy_wick',
        slot: {
          wickId: winterInkDef.id,
          name: winterInkDef.name,
          sect: winterInkDef.sect,
          isTwin: false,
          price: winterInkDef.price,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
      n1ZeroA,
    )!;
    expect(hoverFirstWick).not.toBeNull();
    expect(hoverFirstWick.tone).toBe('upgrade');
    expect(hoverFirstWick.smartScoreDelta).toBeGreaterThan(0);
    expect(hoverFirstWick.after).toEqual(
      computeShopDeckBuildHealth(
        { night: 1 },
        {
          ...frostBase,
          inkDrops: frostBase.inkDrops - winterInkDef.price,
          wicks: [{ id: winterInkDef.id, sect: winterInkDef.sect, stacks: 0 }],
        },
        WICKS_BY_ID,
      ),
    );
    assertPureChineseDelta(hoverFirstWick);

    // 3a. N2 1-wick 寒江客（寒砚 + 40 张起始牌组，实测 16 手 0 命中 / 0 张 4 霜听牌）：
    //     诚实保留 nearReadyRatePct = 0，但作为前期可行起手牌库展示可操作「同素起步 · 霜 10/40」（shaping / 起步中）并注明寒江客开局被动
    const frost1Wick: ShopPlayerSnapshot = {
      ...frostBase,
      wicks: [{ id: 'wick_winter_ink', sect: 'frost', stacks: 0 }],
    };
    const n2FrostStarter = computeShopDeckBuildHealth({ night: 2 }, frost1Wick, WICKS_BY_ID)!;
    expect(n2FrostStarter).toEqual(computeShopDeckBuildHealth({ night: 2 }, frost1Wick, WICKS_BY_ID));
    expect(n2FrostStarter.targetHitRatePct).toBe(0);
    expect(n2FrostStarter.nearReadyRatePct).toBe(0);
    expect(n2FrostStarter.healthTier).toBe('shaping');
    expect(n2FrostStarter.pillText).toBe('同素起步 · 霜 10/40');
    expect(n2FrostStarter.tooltipText).toContain('起步中');
    expect(n2FrostStarter.tooltipText).toContain('1 牌听牌 0/16 手');
    expect(n2FrostStarter.tooltipText).toContain('起手必摸 2 张霜牌');
    assertPureChineseHealth(n2FrostStarter);

    // 3b. N2 寒江客染 2 张霜牌（12/40 霜）或配断桥雪后，出现真实 1 牌听牌率 > 0 且胶囊切为「同素 X% · 听牌 Y%」
    let dyedCount = 0;
    const dyedFrost12Deck = frostBase.deck.map((c) => {
      if (c.element !== 'frost' && dyedCount < 2) {
        dyedCount += 1;
        return { ...c, element: 'frost' as const };
      }
      return c;
    });
    const n2FrostDyed = computeShopDeckBuildHealth(
      { night: 2 },
      { ...frost1Wick, deck: dyedFrost12Deck },
      WICKS_BY_ID,
    )!;
    expect(n2FrostDyed.nearReadyRatePct).toBeGreaterThan(0);
    expect(n2FrostDyed.pillText).toContain('听牌');
    expect(n2FrostDyed.pillText).toBe(
      `同素 ${n2FrostDyed.targetHitRatePct}% · 听牌 ${n2FrostDyed.nearReadyRatePct}%`,
    );
    expect(n2FrostDyed.healthTier).toBe('shaping');
    expect(n2FrostDyed.tooltipText).toContain('起手必摸 2 张霜牌');
    assertPureChineseHealth(n2FrostDyed);

    // 4. N2 1-wick 惊雷门徒（惊蛰铃 + 40 张起始牌组）：真实听牌率 > 0，胶囊含「听牌」，hit + near >= 25 升为 shaping（起步中）
    const thunderBase = createInitialShopPlayer('thunder_disciple', 200);
    const n2Thunder = computeShopDeckBuildHealth(
      { night: 2 },
      { ...thunderBase, wicks: [{ id: 'wick_copper_bell', sect: 'thunder', stacks: 0 }] },
      WICKS_BY_ID,
    )!;
    expect(n2Thunder.targetHitRatePct).toBeLessThan(38);
    expect(n2Thunder.nearReadyRatePct).toBeGreaterThan(0);
    expect(n2Thunder.targetHitRatePct + n2Thunder.nearReadyRatePct!).toBeGreaterThanOrEqual(25);
    expect(n2Thunder.healthTier).toBe('shaping');
    expect(n2Thunder.pillText).toBe(
      `顺子 ${n2Thunder.targetHitRatePct}% · 听牌 ${n2Thunder.nearReadyRatePct}%`,
    );
    expect(n2Thunder.tooltipText).toContain('起步中');
    expect(n2Thunder.tooltipText).toContain('1 牌听牌');
    assertPureChineseHealth(n2Thunder);

    // 5. N2 1-wick 无面伶（暗针 + 40 张起始牌组）：真实听牌率 > 0 且 tooltip 诚实注明影牌权重 ×2
    const facelessBase = createInitialShopPlayer('faceless_actor', 200);
    const n2Faceless = computeShopDeckBuildHealth(
      { night: 2 },
      { ...facelessBase, wicks: [{ id: 'wick_ghost_needle', sect: 'shadow', stacks: 0 }] },
      WICKS_BY_ID,
    )!;
    expect(n2Faceless.nearReadyRatePct).toBeGreaterThan(0);
    expect(n2Faceless.healthTier).toBe('shaping');
    expect(n2Faceless.pillText).toContain('听牌');
    expect(n2Faceless.tooltipText).toContain('无面伶常规摸牌影牌权重 ×2');
    expect(n2Faceless.targetHitRatePct + (n2Faceless.nearReadyRatePct ?? 0)).toBeLessThanOrEqual(
      100,
    );
    assertPureChineseHealth(n2Faceless);

    // 6. N2 1-wick 烬门（余烬 + 40 张起始牌组）：[BUILD-UX-2] 补齐非融合两对 1 牌听牌后，实测近半手牌为两对听牌并展示「两对 X% · 听牌 Y%」
    const lanternBase = createInitialShopPlayer('lantern_bearer', 200);
    const n2Ember = computeShopDeckBuildHealth(
      { night: 2 },
      { ...lanternBase, wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }] },
      WICKS_BY_ID,
    )!;
    expect(n2Ember.targetHitRatePct).toBeLessThan(38);
    expect(n2Ember.nearReadyRatePct).toBeGreaterThan(0);
    expect(n2Ember.targetHitRatePct + (n2Ember.nearReadyRatePct ?? 0)).toBeLessThanOrEqual(100);
    expect(n2Ember.healthTier).toBe('shaping');
    expect(n2Ember.pillText).toBe(
      `两对 ${n2Ember.targetHitRatePct}% · 听牌 ${n2Ember.nearReadyRatePct}%`,
    );
    assertPureChineseHealth(n2Ember);

    // 7. N2 真正错配的坏牌库（寒砚霜门却 0 张霜牌）：绝不放水，必须严格判 scattered（偏松散）
    const pureEmber24 = Array.from({ length: 24 }, (_, i) =>
      mkCard(`feel3_e_${i}`, 'ember', ((i % 10) + 1) as Card['rank']),
    );
    const n2BrokenFrost = computeShopDeckBuildHealth(
      { night: 2 },
      { ...frost1Wick, deck: pureEmber24 },
      WICKS_BY_ID,
    )!;
    expect(n2BrokenFrost.targetHitRatePct).toBe(0);
    expect(n2BrokenFrost.nearReadyRatePct).toBe(0);
    expect(n2BrokenFrost.healthTier).toBe('scattered');
    expect(n2BrokenFrost.pillText).toBe('同元素成型 0%');
    expect(n2BrokenFrost.tooltipText).toContain('偏松散');
    assertPureChineseHealth(n2BrokenFrost);

    // 8. N6（night >= 4）未提纯 40 张牌配寒砚：中后期严禁放水，严格 scattered（偏松散）且维持「同元素成型 X%」
    const n6Unpurified = computeShopDeckBuildHealth({ night: 6 }, frost1Wick, WICKS_BY_ID)!;
    expect(n6Unpurified.nearReadyRatePct).toBeUndefined();
    expect(n6Unpurified.healthTier).toBe('scattered');
    expect(n6Unpurified.pillText).toBe(`同元素成型 ${n6Unpurified.targetHitRatePct}%`);
    expect(n6Unpurified.tooltipText).toContain('偏松散');
    expect(n6Unpurified.tooltipText).not.toContain('起步中');
    expect(n6Unpurified.tooltipText).not.toContain('1 牌听牌');
    assertPureChineseHealth(n6Unpurified);
  });

  it('[N1-FEEL-3][RT9-AUDIT] 修复双烬「伴弃/两对」断字、N1-N3 悬停听牌/起步联动与命中+听牌<=100%', () => {
    // 1. [P2-1] 2-烬共鸣（伴弃/两对·同元素）：低命中早期构筑不得被 .slice(0,4) 截成残词「伴弃/两」
    const lowPairDeck: Card[] = [
      ...Array.from({ length: 10 }, (_, i) => mkCard(`rt9_e_${i}`, 'ember', (i + 1) as Card['rank'])),
      ...Array.from({ length: 10 }, (_, i) => mkCard(`rt9_f_${i}`, 'frost', (i + 1) as Card['rank'])),
      ...Array.from({ length: 10 }, (_, i) => mkCard(`rt9_t_${i}`, 'thunder', (i + 1) as Card['rank'])),
      ...Array.from({ length: 10 }, (_, i) => mkCard(`rt9_s_${i}`, 'shadow', (i + 1) as Card['rank'])),
    ];
    // 10 点数各 4 张去掉每点 2 张变成 20 张（10 点数各 2 张）保证 2-烬伴弃/两对命中率 < 38% 且有 10 张烬牌
    const sparseDeck: Card[] = [
      ...lowPairDeck.slice(0, 10),
      ...lowPairDeck.slice(10, 20),
    ];
    const ember2Player = {
      ...createInitialShopPlayer('book_burner', 200),
      deck: sparseDeck,
      wicks: [
        { id: 'wick_remnant_ember', sect: 'ember' as const, stacks: 0 },
        { id: 'wick_ember_furnace', sect: 'ember' as const, stacks: 0 },
      ],
    };
    const ember2Health = computeShopDeckBuildHealth({ night: 2 }, ember2Player, WICKS_BY_ID)!;
    expect(ember2Health.targetHandLabel).toBe('伴弃/两对');
    expect(ember2Health.targetHitRatePct).toBeLessThan(38);
    expect(ember2Health.pillText).not.toContain('伴弃/两');
    expect(ember2Health.pillText).toMatch(/^伴弃/);
    assertPureChineseHealth(ember2Health);

    // 2. [P2-2b] 0 → 1 芯跨方向悬停（N2 0 芯悬停寒砚）：previewText 用 after.pillText（同素起步 · 霜 10/40）而非裸「同元素 0%」
    const n2ZeroFrost = createInitialShopPlayer('frost_wanderer', 120);
    const winterInkDef = WICKS_BY_ID.wick_winter_ink!;
    const hoverZeroToOne = previewShopDeckBuildHealthAction(
      { night: 2 },
      n2ZeroFrost,
      {
        kind: 'buy_wick',
        slot: {
          wickId: winterInkDef.id,
          name: winterInkDef.name,
          sect: winterInkDef.sect,
          isTwin: false,
          price: winterInkDef.price,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    )!;
    expect(hoverZeroToOne).not.toBeNull();
    expect(hoverZeroToOne.after.pillText).toBe('同素起步 · 霜 10/40');
    expect(hoverZeroToOne.previewText).toContain('同素起步 · 霜 10/40');
    expect(hoverZeroToOne.previewText).not.toContain('同元素 0%');

    // 3. [P2-2a] N1-N3 同方向改牌仅抬升 nearReadyRatePct（hitRateDelta===0 & smartScoreDelta===0）时，须返 upgrade 且展示听牌变动而非「无显著变动」
    const n2Frost1 = {
      ...createInitialShopPlayer('frost_wanderer', 200),
      wicks: [{ id: 'wick_winter_ink', sect: 'frost' as const, stacks: 0 }],
    };
    const n2ShopFrost1 = openNightShop(2, n2Frost1, [], new SeededRng('rt9-n2-near-dye'));
    let foundNearOnlyUpgrade = false;
    for (const card of n2Frost1.deck) {
      if (card.element === 'frost') continue;
      const pv = previewShopDeckBuildHealthAction(
        n2ShopFrost1,
        n2Frost1,
        { kind: 'deck_service', mode: 'dye', cardId: card.id, targetElement: 'frost' },
        WICKS_BY_ID,
        SHOP_ITEMS_BY_ID,
      );
      if (
        pv &&
        pv.hitRateDeltaPct === 0 &&
        pv.smartScoreDelta === 0 &&
        (pv.after.nearReadyRatePct ?? 0) > (pv.before.nearReadyRatePct ?? 0)
      ) {
        foundNearOnlyUpgrade = true;
        expect(pv.tone).toBe('upgrade');
        expect(pv.previewText).toContain('听牌');
        expect(pv.previewText).not.toContain('无显著变动');
        break;
      }
    }
    expect(foundNearOnlyUpgrade).toBe(true);
  });

  it('[Q3-P2-2][Q3-P3-2] 秘籍开包零增幅区分继承平台/承满Lv.15/主力16手未出（零打架），且6/6满份符牌严格跳过健康评级与★本包最优', () => {
    type Listener = (ev?: unknown) => void;
    class Q3DomEl {
      id = '';
      tagName: string;
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      tabIndex = -1;
      dataset: Record<string, string> = {};
      children: Q3DomEl[] = [];
      ownerDocument: Q3DomDoc;
      style: Record<string, unknown> = { setProperty: () => {} };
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
      constructor(doc: Q3DomDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      setAttribute(): void {}
      appendChild(child: Q3DomEl): Q3DomEl {
        this.children.push(child);
        return child;
      }
      append(...nodes: Q3DomEl[]): void {
        nodes.forEach((n) => this.appendChild(n));
      }
      replaceChildren(...nodes: Q3DomEl[]): void {
        this.children = [];
        nodes.forEach((n) => this.appendChild(n));
      }
      remove(): void {}
      contains(node: unknown): boolean {
        if (node === this) return true;
        return this.children.some((c) => c.contains(node));
      }
      addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      findAll(pred: (el: Q3DomEl) => boolean): Q3DomEl[] {
        const out: Q3DomEl[] = [];
        if (pred(this)) out.push(this);
        for (const c of this.children) out.push(...c.findAll(pred));
        return out;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }
    class Q3DomDoc {
      activeElement: Q3DomEl | null = null;
      defaultView = {
        localStorage: { getItem: () => null, setItem: () => {} },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      head: Q3DomEl;
      private byId = new Map<string, Q3DomEl>();
      constructor() {
        this.head = new Q3DomEl(this, 'head');
      }
      getElementById(id: string): Q3DomEl | null {
        return this.byId.get(id) ?? null;
      }
      createElement(tag: string): Q3DomEl {
        const el = new Q3DomEl(this, tag);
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

    const base = createInitialShopPlayer('frost_wanderer', 200);
    // 仅含不连续霜点数的纯霜牌库（1/3/6/8/10），16 手稳定出同元素但绝不出顺子或同元素顺子
    const nonConsecFrostDeck: Card[] = [
      ...Array.from({ length: 20 }, (_, i) =>
        mkCard(`q3_f_${i}`, 'frost', ([1, 3, 6, 8, 10][i % 5]!) as Card['rank']),
      ),
      mkCard('q3_e1', 'ember', 1),
      mkCard('q3_s10', 'shadow', 10),
    ];
    const frostWicks: readonly WickState[] = [
      { id: 'wick_snow_bridge', sect: 'frost', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
    ];
    const manualChoices = ['flush', 'straight_flush', 'straight'] as const;

    // 1a. 继承平台期：flush=10, straight_flush=1 -> straight_flush 标「实战均分 +0%（未超继承）」而非「非主力」
    const plateauPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: nonConsecFrostDeck,
      wicks: frostWicks,
      manualLevels: { ...base.manualLevels, flush: 10, straight_flush: 1 },
    };
    const shopN12 = openNightShop(12, plateauPlayer, [], new SeededRng('q3-p2-2-plateau'));
    const plateauImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      plateauPlayer,
      {
        kind: 'manual',
        pack: {
          levelsPerPick: 2,
          choices: manualChoices,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(plateauImpacts[1]!.impactText).toBe('实战均分 +0%（未超继承）');
    expect(plateauImpacts[1]!.impactText).not.toContain('非主力');
    expect(plateauImpacts[2]!.impactText).toBe('实战均分 +0%（非主力）');

    // 1b. 已承满 Lv.15：flush=15, straight_flush=1 -> straight_flush 标「已承满级 Lv.15」
    const cappedInheritPlayer: ShopPlayerSnapshot = {
      ...plateauPlayer,
      manualLevels: { ...base.manualLevels, flush: 15, straight_flush: 1 },
    };
    const cappedImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      cappedInheritPlayer,
      {
        kind: 'manual',
        pack: {
          levelsPerPick: 2,
          choices: ['straight_flush', 'four_of_a_kind'],
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(cappedImpacts[0]!.impactText).toBe('已承满级 Lv.15');
    expect(cappedImpacts[0]!.impactText).not.toContain('非主力');

    // 1c. 主力牌型未处于继承平台期，但 16 手未抽中（flush=1, straight_flush=1）-> 标「实战均分 +0%（16手未出）」
    const missCorePlayer: ShopPlayerSnapshot = {
      ...plateauPlayer,
      manualLevels: { ...base.manualLevels, flush: 1, straight_flush: 1 },
    };
    const missCoreImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      missCorePlayer,
      {
        kind: 'manual',
        pack: {
          levelsPerPick: 2,
          choices: manualChoices,
        },
      },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(missCoreImpacts[1]!.impactText).toBe('实战均分 +0%（16手未出）');
    expect(missCoreImpacts[1]!.impactText).not.toContain('非主力');
    expect(missCoreImpacts[2]!.impactText).toBe('实战均分 +0%（非主力）');

    // 2. [Q3-P3-2] 6/6 满份卡跳过健康评级与 ★ 本包最优（由次优可选卡获评，不可选卡绝不挂胶囊）
    const deckWithSixFrost10: Card[] = [
      ...Array.from({ length: 6 }, (_, i) => mkCard(`q3_cap_f10_${i}`, 'frost', 10, 'none')),
      ...Array.from({ length: 12 }, (_, i) =>
        mkCard(`q3_cap_f_${i}`, 'frost', ([1, 3, 5, 7][i % 4]!) as Card['rank']),
      ),
      ...Array.from({ length: 8 }, (_, i) =>
        mkCard(`q3_cap_e_${i}`, 'ember', (((i % 8) + 1) as Card['rank'])),
      ),
    ];
    const capCopyPlayer: ShopPlayerSnapshot = {
      ...base,
      deck: deckWithSixFrost10,
      wicks: frostWicks,
      manualLevels: { ...base.manualLevels, flush: 4 },
    };
    const cardPackWithCap = {
      sourceSlotIndex: 6,
      packName: '奇珍符牌包',
      remainingPicks: 1,
      choices: [
        mkCard('q3_offer_f10_glaze', 'frost', 10, 'glaze'), // 6/6 满份不可选！
        mkCard('q3_offer_f9_cinn', 'frost', 9, 'cinnabar'), // 可选且正向提升
        mkCard('q3_offer_e1', 'ember', 1, 'none'),
      ],
    };
    const capCardImpacts = computePackChoicesBuildHealthImpacts(
      shopN12,
      capCopyPlayer,
      { kind: 'card', pack: cardPackWithCap },
      WICKS_BY_ID,
      SHOP_ITEMS_BY_ID,
    );
    expect(capCardImpacts[0]).toBeNull();
    expect(capCardImpacts[1]).not.toBeNull();
    expect(capCardImpacts[1]!.isBestInPack).toBe(true);
    expect(capCardImpacts[1]!.tone).toBe('best');
    expect(capCardImpacts[1]!.impactText).toContain('★ 本包最优');

    // DOM 端到端校验：秘籍包顶部「✦ 主力」与底部绝不同时出现「非主力」；6/6 不可选符牌零健康胶囊
    const doc = new Q3DomDoc();
    const root = new Q3DomEl(doc, 'div');
    const ui = new ShopUI({});
    ui.mount(root as unknown as HTMLElement);
    try {
      ui.update(
        {
          ...shopN12,
          pendingManualPack: {
            slotIndex: 7,
            packName: '大牌秘典',
            remainingPicks: 1,
            levelsPerPick: 2,
            choices: [...manualChoices],
          },
        },
        missCorePlayer,
      );
      const scrollCards = root.findAll((e) => e.classList.contains('iw-manual-scroll-card'));
      expect(scrollCards).toHaveLength(3);
      const sfCardText = scrollCards[1]!.allText();
      expect(sfCardText).toContain('✦ 主力');
      expect(sfCardText).toContain('实战均分 +0%（16手未出）');
      expect(sfCardText).not.toContain('非主力');

      ui.update(
        {
          ...shopN12,
          pendingCardPack: cardPackWithCap,
        },
        capCopyPlayer,
      );
      const cardCols = root.findAll((e) => e.classList.contains('iw-pack-card-col'));
      expect(cardCols).toHaveLength(3);
      // 满份 6/6 卡列（col 0）绝不挂载 .iw-pack-health-impact
      expect(cardCols[0]!.findAll((e) => e.classList.contains('iw-pack-health-impact'))).toHaveLength(0);
      // 可选正向卡列（col 1）正常挂载 ★ 本包最优
      const col1Pills = cardCols[1]!.findAll((e) => e.classList.contains('iw-pack-health-impact'));
      expect(col1Pills).toHaveLength(1);
      expect(col1Pills[0]!.classList.contains('is-best')).toBe(true);
      expect(col1Pills[0]!.textContent).toContain('★ 本包最优');
    } finally {
      ui.destroy();
    }
  });
});
