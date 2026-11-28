import { describe, expect, it } from 'vitest';
import {
  addCardToDeck,
  applySealToCard,
  collectPassiveRuleModifiers,
  commitCast,
  createCardEngine,
  createDeckState,
  createInitialDeck,
  DEFAULT_CAST_COOLDOWN,
  DEFAULT_DRAW_INTERVAL,
  DEFAULT_MAX_HAND_SIZE,
  drawCards,
  duplicateCardInDeck,
  dyeCardElement,
  getActiveDeckSize,
  incinerateCardFromDeck,
  INK_SEAL_BURST_CHIPS,
  MIN_CAST_COOLDOWN,
  removeCardsFromDeck,
  shuffleCards,
  stepDeckTimers,
  tuneCardRank,
} from '../../src/sim/cards';
import type {
  Card,
  CardCastContext,
  CardEnginePort,
  ManualLevelMap,
  WickDefinition,
  WickState,
} from '../../src/sim/cards';
import { ELEMENTS, FIXED_DT } from '../../src/sim/contracts';
import { WICKS_BY_ID } from '../../src/data/wicks';
import { SeededRng } from '../../src/sim/core/rng';

function createBaseLevels(): ManualLevelMap {
  return {
    high_card: 1,
    pair: 1,
    two_pair: 1,
    three_of_a_kind: 1,
    straight: 1,
    flush: 1,
    full_house: 1,
    four_of_a_kind: 1,
    straight_flush: 1,
    five_of_a_kind: 1,
  };
}

describe('deck — 初始 40 张牌组与确定性洗牌', () => {
  it('createInitialDeck 生成完整的 4 元素 × 1–10 点共 40 张牌，无重复 ID 且默认无蜡封', () => {
    const deck = createInitialDeck();
    expect(deck).toHaveLength(40);

    const ids = new Set<string>();
    const byElement: Record<string, number[]> = {
      ember: [],
      frost: [],
      thunder: [],
      shadow: [],
    };

    for (const card of deck) {
      ids.add(card.id);
      expect(card.seal).toBe('none');
      byElement[card.element]!.push(card.rank);
    }

    expect(ids.size).toBe(40);
    for (const el of ELEMENTS) {
      expect(byElement[el]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    }
  });

  it('相同种子确定性洗牌结果完全一致且绝不修改原牌组', () => {
    const deck = createInitialDeck();
    const snapshot = JSON.stringify(deck);

    const s1 = shuffleCards(deck, new SeededRng('shuffle-seed'));
    const s2 = shuffleCards(deck, new SeededRng('shuffle-seed'));
    const s3 = shuffleCards(deck, new SeededRng('other-seed'));

    expect(s1).toEqual(s2);
    expect(s1).not.toEqual(s3);
    expect(JSON.stringify(deck)).toBe(snapshot);
  });
});

describe('deck — 摸牌、重洗、燃尽墨封、空牌堆防死锁与 60Hz 计时器', () => {
  it('手牌满时新摸牌顶掉最旧牌 hand[0]（燃尽）并触发墨封', () => {
    const deck = createInitialDeck();
    // 给第 1 张要摸到的牌加上墨封：先构建可控 10 张小牌组
    const smallDeck: Card[] = deck.slice(0, 10).map((c, idx) =>
      idx === 0 ? { ...c, seal: 'ink_seal' } : c,
    );

    const state0 = createDeckState(smallDeck, new SeededRng(1), { maxHandSize: 4 });
    // 手动将带有 ink_seal 的牌放到 drawPile 顶，方便精准断言它成为 hand[0]
    const inkCard = smallDeck[0]!;
    const others = state0.drawPile.filter((c) => c.id !== inkCard.id);
    const controlled = {
      ...state0,
      drawPile: [inkCard, ...others],
    };

    const draw4 = drawCards(controlled, 4, new SeededRng(2));
    expect(draw4.state.hand).toHaveLength(4);
    expect(draw4.state.hand[0]!.id).toBe(inkCard.id);
    expect(draw4.burnedCards).toHaveLength(0);

    // 再摸 1 张 -> 燃尽 hand[0]（墨封牌），进入弃牌堆并触发墨封事件
    const draw5 = drawCards(draw4.state, 1, new SeededRng(3));
    expect(draw5.state.hand).toHaveLength(4);
    expect(draw5.state.burnedCountThisNight).toBe(1);
    expect(draw5.state.discardPile).toEqual([inkCard]);
    expect(draw5.burnedCards).toHaveLength(1);
    expect(draw5.burnedCards[0]!.card.id).toBe(inkCard.id);
    expect(draw5.burnedCards[0]!.inkSealEffect).toMatchObject({
      triggered: true,
      reason: 'overflow_burn',
      cardId: inkCard.id,
      inkBurstChips: INK_SEAL_BURST_CHIPS,
      drawCards: 0, // 满手溢出燃尽绝不额外补摸牌，防止链式自燃
    });
  });

  it('抽牌堆摸空后将弃牌堆确定性洗回抽牌堆', () => {
    const smallDeck = createInitialDeck().slice(0, 6);
    const rng = new SeededRng(10);
    const s0 = createDeckState(smallDeck, rng, { maxHandSize: 8 });

    // 摸出 4 张，再打出 2 张进入弃牌堆，再摸 2 张耗尽抽牌堆
    const d1 = drawCards(s0, 4, rng);
    const cast1 = commitCast(d1.state, [d1.state.hand[0]!.id, d1.state.hand[1]!.id]);
    expect(cast1.state.discardPile).toHaveLength(2);
    expect(cast1.state.drawPile).toHaveLength(2);

    const d2 = drawCards(cast1.state, 2, rng);
    expect(d2.state.drawPile).toHaveLength(0);
    expect(d2.reshuffled).toBe(false);

    // 再摸 1 张 -> 触发重洗弃牌堆
    const d3 = drawCards(d2.state, 1, rng);
    expect(d3.reshuffled).toBe(true);
    expect(d3.state.reshuffleCount).toBe(1);
    expect(d3.state.discardPile).toHaveLength(0);
    expect(d3.state.drawPile).toHaveLength(1);
    expect(d3.drawnCards).toHaveLength(1);
  });

  it('空牌堆防死锁：当抽牌堆与弃牌堆均为空时，drawCards 与 stepDeckTimers 静默跳过且绝不燃尽手牌', () => {
    const tinyDeck = createInitialDeck().slice(0, 5);
    const rng = new SeededRng(55);
    const s0 = createDeckState(tinyDeck, rng, { maxHandSize: 5 });

    const fullHand = drawCards(s0, 5, rng).state;
    expect(fullHand.hand).toHaveLength(5);
    expect(fullHand.drawPile).toHaveLength(0);
    expect(fullHand.discardPile).toHaveLength(0);

    const beforeHandIds = fullHand.hand.map((c) => c.id);

    // 显式尝试再摸 3 张 -> 必须静默跳过，0 摸牌、0 燃尽，手牌原封不动
    const noOpDraw = drawCards(fullHand, 3, rng);
    expect(noOpDraw.drawnCards).toHaveLength(0);
    expect(noOpDraw.burnedCards).toHaveLength(0);
    expect(noOpDraw.state.burnedCountThisNight).toBe(0);
    expect(noOpDraw.state.hand.map((c) => c.id)).toEqual(beforeHandIds);

    // 推进计时器 10 秒 -> 同样绝不燃尽现有手牌
    const noOpStep = stepDeckTimers(fullHand, 10, rng);
    expect(noOpStep.drawnCards).toHaveLength(0);
    expect(noOpStep.burnedCards).toHaveLength(0);
    expect(noOpStep.state.hand.map((c) => c.id)).toEqual(beforeHandIds);
  });

  it('固定 60Hz 步长推进：每 2.2s 自动摸 1 张，1.0s 精确解除施放公共冷却，drawSpeed 加速生效', () => {
    const rng = new SeededRng(88);
    let state = createDeckState(createInitialDeck(), rng);
    expect(state.maxHandSize).toBe(DEFAULT_MAX_HAND_SIZE);
    expect(state.drawInterval).toBe(DEFAULT_DRAW_INTERVAL);
    expect(state.castCooldownDuration).toBe(DEFAULT_CAST_COOLDOWN);

    // 131 帧 (2.1833s) 尚未摸牌
    for (let i = 0; i < 131; i++) {
      const r = stepDeckTimers(state, FIXED_DT, rng);
      expect(r.drawnCards).toHaveLength(0);
      state = r.state;
    }
    // 第 132 帧 (2.2s) 精确摸出第 1 张牌
    const tick132 = stepDeckTimers(state, FIXED_DT, rng);
    expect(tick132.drawnCards).toHaveLength(1);
    state = tick132.state;
    expect(state.hand).toHaveLength(1);

    // 施放该牌进入 1.0s 公共冷却
    const castRes = commitCast(state, [state.hand[0]!.id]);
    state = castRes.state;
    expect(state.castCooldownRemaining).toBe(1.0);
    expect(() => commitCast(state, [])).toThrow();

    // 59 帧后仍处于冷却中
    for (let i = 0; i < 59; i++) {
      state = stepDeckTimers(state, FIXED_DT, rng).state;
    }
    expect(state.castCooldownRemaining).toBeGreaterThan(0);

    // 第 60 帧精确归零
    state = stepDeckTimers(state, FIXED_DT, rng).state;
    expect(state.castCooldownRemaining).toBe(0);

    // drawSpeed = 2.0 时，1.1s（66 帧）即可摸出 1 张牌
    const fresh = createDeckState(createInitialDeck(), new SeededRng(89));
    let fastState = fresh;
    let totalFastDraws = 0;
    for (let i = 0; i < 66; i++) {
      const res = stepDeckTimers(fastState, FIXED_DT, rng, 2.0);
      totalFastDraws += res.drawnCards.length;
      fastState = res.state;
    }
    expect(totalFastDraws).toBe(1);
  });

  it('commitCast 正确处理琉璃碎裂进 destroyedPile 与 returnedCardIds（碎裂优先于放回）', () => {
    const deck = createInitialDeck().slice(0, 8);
    const rng = new SeededRng(12);
    const s0 = drawCards(createDeckState(deck, rng), 5, rng).state;

    const c0 = s0.hand[0]!;
    const c1 = s0.hand[1]!;
    const c2 = s0.hand[2]!;

    // c0 碎裂，c1 放回手牌，c2 同时在碎裂与放回中 -> 碎裂优先
    const cast = commitCast(s0, [c0.id, c1.id, c2.id], [c0.id, c2.id], [c1.id, c2.id]);
    expect(cast.shatteredCards.map((c) => c.id)).toEqual([c0.id, c2.id]);
    expect(cast.returnedCards.map((c) => c.id)).toEqual([c1.id]);
    expect(cast.state.destroyedPile.map((c) => c.id)).toEqual([c0.id, c2.id]);
    expect(cast.state.discardPile).toHaveLength(0);
    expect(cast.state.hand.some((c) => c.id === c1.id)).toBe(true);
    expect(cast.state.hand.some((c) => c.id === c0.id)).toBe(false);
    expect(cast.state.hand.some((c) => c.id === c2.id)).toBe(false);
    expect(getActiveDeckSize(cast.state)).toBe(6);
  });
});

describe('deck — 夜市牌组操作纯函数', () => {
  it('加牌、复制牌、焚化、加蜡封与批量移除均为纯函数且校验合法性', () => {
    const initial = createInitialDeck();
    const snapshot = JSON.stringify(initial);

    // 加牌
    const newCard: Card = { id: 'card_shop_1', element: 'ember', rank: 10, seal: 'gold_wax' };
    const afterAdd = addCardToDeck(initial, newCard);
    expect(afterAdd).toHaveLength(41);
    expect(() => addCardToDeck(afterAdd, newCard)).toThrow();

    // 加蜡封
    const sealed = applySealToCard(afterAdd, 'card_ember_1', 'cinnabar');
    expect(sealed.updatedCard.seal).toBe('cinnabar');
    expect(sealed.deck.find((c) => c.id === 'card_ember_1')!.seal).toBe('cinnabar');

    // 复制牌（保留蜡封，自动生成唯一 ID）
    const dup1 = duplicateCardInDeck(sealed.deck, 'card_ember_1');
    expect(dup1.duplicatedCard.id).toBe('card_ember_1_copy_1');
    expect(dup1.duplicatedCard.seal).toBe('cinnabar');
    expect(dup1.deck).toHaveLength(42);

    const dup2 = duplicateCardInDeck(dup1.deck, 'card_ember_1');
    expect(dup2.duplicatedCard.id).toBe('card_ember_1_copy_2');

    // 焚化删牌
    const inc = incinerateCardFromDeck(dup2.deck, 'card_shop_1');
    expect(inc.removedCard.id).toBe('card_shop_1');
    expect(inc.deck).toHaveLength(42);
    expect(() => incinerateCardFromDeck(inc.deck, 'non_existent')).toThrow();

    // 夜末移除碎裂牌
    const afterCleanup = removeCardsFromDeck(inc.deck, [
      'card_ember_1_copy_1',
      'card_ember_1_copy_2',
    ]);
    expect(afterCleanup).toHaveLength(40);

    // 原数组完全未被修改
    expect(JSON.stringify(initial)).toBe(snapshot);
  });
});

describe('CardEngine — contracts.CardEnginePort 完整集成验证', () => {
  it('实现 CardEnginePort：tick、drawProgress、cast、冷却拦截、伴随墨封自动补摸、断弦与防死锁', () => {
    const snappedStringCatalog: Record<string, WickDefinition> = {
      wick_snapped_string: {
        id: 'wick_snapped_string',
        name: '断弦',
        sect: 'ember',
        rarity: 'rare',
        category: 'mul_mult',
        price: 28,
        shortEffect: '剩 1 张手牌时 ×3 倍率',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            condition: { maxHandSizeBeforeCast: 1 },
            mulMult: 3,
          },
        ],
      },
    };

    const customDeck: Card[] = [
      { id: 'c_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'c_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'c_ink', element: 'shadow', rank: 2, seal: 'ink_seal' },
      { id: 'c_t9', element: 'thunder', rank: 9, seal: 'glaze' },
      { id: 'c_e10', element: 'ember', rank: 10, seal: 'glaze' },
    ];

    const rng = new SeededRng('card-engine-port');
    const engine = createCardEngine({
      deck: customDeck,
      rng,
      wickCatalog: snappedStringCatalog,
    });
    const port: CardEnginePort = engine;

    expect(port.getHand()).toHaveLength(0);
    expect(port.getDrawPileCount()).toBe(5);
    expect(port.getDiscardPileCount()).toBe(0);
    expect(port.getDrawProgress()).toBe(0);

    // 推进 1.1 秒（半个周期）-> drawProgress === 0.5，不摸牌
    const halfTick = port.tick(1.1, 1.0, 8, rng);
    expect(halfTick.drawn).toBeUndefined();
    expect(port.getDrawProgress()).toBeCloseTo(0.5, 6);

    // 再推进 1.1 秒 -> 摸到第 1 张牌
    const fullTick = port.tick(1.1, 1.0, 8, rng);
    expect(fullTick.drawn).toBeDefined();
    expect(port.getHand()).toHaveLength(1);
    expect(port.getDrawProgress()).toBe(0);

    // 手里恰好只剩 1 张牌，施放前先用 preview 无副作用预览
    const baseCtx: CardCastContext = {
      night: 1,
      inkDrops: 20,
      killsThisRun: 0,
      walkerId: 'book_burner',
      wicks: [{ id: 'wick_snapped_string', sect: 'ember', stacks: 0 }],
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
    };

    const rngStateBeforePreview = rng.getState();
    const preview1 = engine.preview([0], baseCtx);
    expect(preview1).not.toBeNull();
    expect(preview1!.handType).toBe('high_card');
    expect(
      preview1!.steps.some((s) => s.sourceId === 'wick_snapped_string' && s.xMult === 3),
    ).toBe(true);
    expect(preview1!.finalMult).toBe(1); // 1 × 3 (断弦) × 0.30 (单张散牌威能) = 0.9 -> 保底 1 倍
    expect(preview1!.shatteredCardIds).toHaveLength(0);
    expect(rng.getState()).toBe(rngStateBeforePreview); // 预览绝不消耗真实 RNG
    expect(port.getHand()).toHaveLength(1);
    expect(port.getCastCooldownRemaining()).toBe(0);

    const cast1 = port.cast([0], baseCtx, rng);
    expect(cast1).not.toBeNull();
    expect(cast1!.handType).toBe('high_card');
    expect(cast1!.finalMult).toBe(preview1!.finalMult);
    expect(cast1!.finalScore).toBe(preview1!.finalScore);
    expect(cast1!.shatteredCardIds).toHaveLength(0); // 总牌数 <= 5 免疫碎裂
    expect(port.getCastCooldownRemaining()).toBe(1.0);

    // 冷却期间 cast 返回 null，但 preview 仍可无副作用预览选牌
    port.drawCards(2, 8, rng);
    expect(port.cast([0], baseCtx, rng)).toBeNull();
    expect(engine.preview([0], baseCtx)).not.toBeNull();
    expect(engine.preview([], baseCtx)).toBeNull();

    // 推进 1.0s 冷却解除后，验证非法下标（越界/重复/空）仍返回 null
    port.tick(1.0, 0, 8, rng);
    expect(port.getCastCooldownRemaining()).toBe(0);
    expect(port.cast([], baseCtx, rng)).toBeNull();
    expect(port.cast([99], baseCtx, rng)).toBeNull();
    expect(port.cast([0, 0], baseCtx, rng)).toBeNull();

    // 把全部 5 张牌摸回手牌（此时抽牌堆与弃牌堆均为空），测试空堆防死锁与伴随墨封防重复追摸
    port.drawCards(5, 8, rng);
    expect(port.getHand()).toHaveLength(5);
    expect(port.getDrawPileCount()).toBe(0);
    expect(port.getDiscardPileCount()).toBe(0);

    // 抽牌堆与弃牌堆都空时 tick 不燃尽手牌
    const emptyTick = port.tick(5.0, 1.0, 5, rng);
    expect(emptyTick.drawn).toBeUndefined();
    expect(emptyTick.burnedOut).toBeUndefined();
    expect(port.getHand()).toHaveLength(5);

    // 找出两个 7 点牌 + 墨封牌一起打出（对子 + 伴随弃置墨封）
    const hand = port.getHand();
    const idxE7 = hand.findIndex((c) => c.id === 'c_e7');
    const idxF7 = hand.findIndex((c) => c.id === 'c_f7');
    const idxInk = hand.findIndex((c) => c.id === 'c_ink');
    expect(idxE7).toBeGreaterThanOrEqual(0);
    expect(idxF7).toBeGreaterThanOrEqual(0);
    expect(idxInk).toBeGreaterThanOrEqual(0);

    const castPairWithInk = port.cast([idxE7, idxF7, idxInk], baseCtx, rng);
    expect(castPairWithInk).not.toBeNull();
    expect(castPairWithInk!.handType).toBe('pair');
    expect(castPairWithInk!.bonusDrawCount).toBe(1);
    // 契约红线：cast() 内部不偷偷追摸，5 张打出 3 张后手里严格剩 2 张！
    expect(port.getHand()).toHaveLength(2);

    // 模拟 CombatSim 收到 breakdown 后统一按 bonusDrawCount 追摸 -> 此时手里变为 3 张！
    const followUp = port.drawCards(castPairWithInk!.bonusDrawCount, 8, rng);
    expect(followUp.drawn).toHaveLength(1);
    expect(port.getHand()).toHaveLength(3);
  });

  it('NIT #2：collectPassiveRuleModifiers 正确聚合冷却(>=0.25s硬下限)、摸牌间隔倍率与手牌上限并在 CardEngine 中生效', () => {
    const customCatalog: Record<string, WickDefinition> = {
      w_hyper_cd: {
        id: 'w_hyper_cd',
        name: '极速芯',
        sect: 'thunder',
        rarity: 'rare',
        category: 'rule_changer',
        price: 30,
        shortEffect: '施放冷却 -1.5s，手牌上限 +2，摸牌间隔 ×0.5',
        description: '',
        flavor: '',
        ruleModifiers: {
          castCooldownDelta: -1.5,
          maxHandSizeDelta: 2,
          drawIntervalMult: 0.5,
        },
      },
      w_heavy_ink: {
        id: 'w_heavy_ink',
        name: '沉墨芯',
        sect: 'misc',
        rarity: 'rare',
        category: 'rule_changer',
        price: 30,
        shortEffect: '施放冷却 +0.4s',
        description: '',
        flavor: '',
        ruleModifiers: {
          castCooldownDelta: 0.4,
        },
      },
    };

    // 单件 -1.5s 必须钳位至 MIN_CAST_COOLDOWN = 0.25s，绝不为负或 0
    const clamped = collectPassiveRuleModifiers(
      [{ id: 'w_hyper_cd', sect: 'thunder', stacks: 0 }],
      customCatalog,
    );
    expect(clamped.effectiveCastCooldown).toBe(MIN_CAST_COOLDOWN);
    expect(clamped.drawIntervalMult).toBe(0.5);
    expect(clamped.maxHandSizeDelta).toBe(2);

    // 在 CardEngine 中实际生效：沉墨芯使冷却变为 1.4s，极速芯使 1.1s 摸 1 张且手牌上限 +2
    const rng = new SeededRng('passive-mods');
    const engine = createCardEngine({ rng, wickCatalog: customCatalog });
    engine.syncWicks([{ id: 'w_hyper_cd', sect: 'thunder', stacks: 0 }]);

    // drawIntervalMult = 0.5 -> drawSpeed=1.0 下只需 1.1s 即可摸牌
    const tickRes = engine.tick(1.1, 1.0, 8, rng);
    expect(tickRes.drawn).toBeDefined();

    // 手牌上限 8 + 2 = 10：再摸 9 张应满 10 张且 0 燃尽
    const d9 = engine.drawCards(9, 8, rng);
    expect(engine.getHand()).toHaveLength(10);
    expect(d9.burnedOut).toHaveLength(0);

    // 施放沉墨芯 (+0.4s) -> 冷却为 1.4s
    const castHeavy = engine.cast(
      [0],
      {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'lantern_bearer',
        wicks: [{ id: 'w_heavy_ink', sect: 'misc', stacks: 0 }],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
      },
      rng,
    );
    expect(castHeavy).not.toBeNull();
    expect(castHeavy!.spellModifiers).toBeDefined();
    expect(engine.getCastCooldownRemaining()).toBeCloseTo(1.4, 4);
  });

  it('startNight（及 resetForNight 兼容）：寒江客每夜起手摸 2 张霜牌；无面伶常规摸牌影牌权重 ×2', () => {
    const rngFrost = new SeededRng('frost-walker');
    const frostEngine = createCardEngine({ rng: rngFrost, wickCatalog: WICKS_BY_ID });
    const port: CardEnginePort = frostEngine;
    const startRes = port.startNight!(1, 'frost_wanderer', rngFrost);
    expect(startRes.drawn).toHaveLength(2);
    expect(frostEngine.getHand()).toHaveLength(2);
    expect(frostEngine.getHand().every((c) => c.element === 'frost')).toBe(true);
    expect(frostEngine.getDrawPileCount()).toBe(38);

    // 兼容 resetForNight 调用
    const resetRes = frostEngine.resetForNight(2, 'frost_wanderer', rngFrost);
    expect(resetRes.drawn).toHaveLength(2);

    // 无面伶影牌权重 ×2 统计校验：标准 40 张中 10 张影牌，首抽影牌理论概率 = 20 / 50 = 40%（普通为 25%）
    const statRng = new SeededRng('faceless-weight-stat');
    let shadowHits = 0;
    const trials = 1000;
    for (let i = 0; i < trials; i++) {
      const eng = createCardEngine({ rng: statRng, wickCatalog: WICKS_BY_ID });
      eng.startNight(1, 'faceless_actor', statRng);
      const first = eng.drawCards(1, 8, statRng).drawn[0]!;
      if (first.element === 'shadow') shadowHits += 1;
    }
    const rate = shadowHits / trials;
    expect(rate).toBeGreaterThan(0.34);
    expect(rate).toBeLessThan(0.46);
  });

  it('onCombatEvent 完整闭环：夜行冲刺摸牌、拾遗每50杀成长、影随暴击回手影牌、无面仅法术暴击、燃尽联动且入参不可变', () => {
    const rng = new SeededRng('combat-events');
    const engine = createCardEngine({ rng, wickCatalog: WICKS_BY_ID });
    engine.resetForNight(1, 'lantern_bearer', rng);

    const wicks: WickState[] = [
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
    ];
    const snapshotBefore = JSON.stringify(wicks);
    engine.setEquippedWicks(wicks);

    // 1. 纯 3 参调用：冲刺触发夜行摸 1 张牌，并累加 dashesRecently
    const dashRes = engine.onCombatEvent(
      { type: 'player_dashed', tick: 10, x: 0, y: 0, dirX: 1, dirY: 0 },
      8,
      rng,
    );
    expect(dashRes.drawn).toHaveLength(1);
    expect(dashRes.wickTriggers).toContainEqual({
      wickId: 'wick_night_walker',
      trigger: 'on_dash',
    });
    expect(engine.getDashesRecently()).toBe(1);
    expect(JSON.stringify(wicks)).toBe(snapshotBefore); // 绝不变异入参

    // 2. 纯 3 参调用：击杀 39 次未升级，第 40 次拾遗 stacks +1（数据驱动读取 wick_gleaner.eventHooks.every = 40）
    for (let k = 1; k <= 39; k++) {
      const r = engine.onCombatEvent(
        { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
        8,
        rng,
      );
      expect(r.updatedWickStacks[1]!.stacks).toBe(0);
    }
    const kill40 = engine.onCombatEvent(
      { type: 'enemy_killed', tick: 40, enemyId: 40, kind: 'ink_spirit', x: 0, y: 0, elite: false },
      8,
      rng,
    );
    expect(kill40.updatedWickStacks[1]!.stacks).toBe(1);
    expect(kill40.wickTriggers).toContainEqual({ wickId: 'wick_gleaner', trigger: 'on_kill' });
    let curWicks: readonly WickState[] = kill40.updatedWickStacks;

    // 3. 暴击触发影随（先把若干影牌打入弃牌堆，再反复触发暴击直至回手）
    engine.drawCards(7, 8, rng); // 补满手牌
    // 找一张影牌打出进弃牌堆
    let shadowIdx = engine.getHand().findIndex((c) => c.element === 'shadow');
    while (shadowIdx === -1) {
      engine.drawCards(1, 8, rng);
      shadowIdx = engine.getHand().findIndex((c) => c.element === 'shadow');
    }
    const castOut = engine.cast(
      [shadowIdx],
      {
        night: 1,
        inkDrops: 0,
        killsThisRun: 50,
        walkerId: 'lantern_bearer',
        wicks: curWicks,
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
      },
      rng,
    );
    expect(castOut).not.toBeNull();
    expect(engine.getDiscardPileCount()).toBeGreaterThanOrEqual(1);

    // 3a. 影随防刷爆前置验证：武器普攻暴击（isSpell: false / undefined）绝不触发回影
    for (let w = 0; w < 20; w++) {
      const weaponUndef = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 70 + w, enemyId: 1, x: 0, y: 0, amount: 30, crit: true, element: 'shadow' },
        8,
        rng,
      );
      expect(weaponUndef.returnedCardIds).toEqual([]);
      const weaponFalse = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 90 + w, enemyId: 1, x: 0, y: 0, amount: 30, crit: true, element: 'shadow', isSpell: false },
        8,
        rng,
      );
      expect(weaponFalse.returnedCardIds).toEqual([]);
    }

    let shadowReturned = false;
    for (let c = 0; c < 40; c++) {
      const critRes = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 120 + c, enemyId: 1, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
        8,
        rng,
      );
      curWicks = critRes.updatedWickStacks;
      if (critRes.returnedCardIds.length > 0) {
        shadowReturned = true;
        expect(critRes.wickTriggers).toContainEqual({
          wickId: 'wick_shadow_follow',
          trigger: 'on_crit',
        });
        break;
      }
    }
    expect(shadowReturned).toBe(true);

    // 4. C2 验证无面灯芯（spellOnly: true）：带 element 但 isSpell 为 undefined 或 false 的武器暴击均绝不累计；仅 isSpell: true 满 12 次精确 +1 层
    const beforeFacelessStacks = curWicks[4]!.stacks;
    for (let w = 0; w < 15; w++) {
      const weaponCritUndef = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 140 + w, enemyId: 1, x: 0, y: 0, amount: 20, crit: true, element: 'ember' },
        8,
        rng,
      );
      curWicks = weaponCritUndef.updatedWickStacks;
      const weaponCritFalse = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 160 + w, enemyId: 1, x: 0, y: 0, amount: 20, crit: true, element: 'ember', isSpell: false },
        8,
        rng,
      );
      curWicks = weaponCritFalse.updatedWickStacks;
    }
    expect(curWicks[4]!.stacks).toBe(beforeFacelessStacks);

    for (let s = 0; s < 12; s++) {
      const spellCrit = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 180 + s, enemyId: 1, x: 0, y: 0, amount: 80, crit: true, element: 'ember', isSpell: true },
        8,
        rng,
      );
      curWicks = spellCrit.updatedWickStacks;
    }
    expect(curWicks[4]!.stacks).toBe(beforeFacelessStacks + 1);

    // 5. 燃尽事件触发红莲灯芯层数 +1
    const burnEvent = engine.onCombatEvent(
      {
        type: 'card_burned_out',
        tick: 200,
        card: { id: 'card_ember_1', element: 'ember', rank: 1, seal: 'none' },
      },
      8,
      rng,
      curWicks,
    );
    expect(burnEvent.updatedWickStacks[3]!.stacks).toBe(curWicks[3]!.stacks + 1);
    expect(burnEvent.wickTriggers).toContainEqual({
      wickId: 'wick_crimson_lotus',
      trigger: 'on_burnout',
    });
  });

  it('C1 & N1 & N2 & N3：成长层数防清零、preview 局部手牌上限、影随抽牌堆回退与 startNight 起手摸牌', () => {
    const rng = new SeededRng('c1-n1-n2-n3');

    // C1：3 参 onCombatEvent 触发 120 杀令 wick_gleaner 叠到 3 层后（every: 40），
    // 刻意传入 stacks: 0 的 ctx.wicks 调 preview() 与 cast()，均按 stacks = 3 计分且绝不回退！
    // （注：单张散牌 handPowerMult = 0.30 且最低保底 1 倍，3 层时 (1 + 3) × 0.30 = 1.2，与过期 0 层保底 1.0 明确区分）
    const c1Engine = createCardEngine({ rng, wickCatalog: WICKS_BY_ID });
    c1Engine.startNight(1, 'lantern_bearer', rng, { openingDrawCount: 4 });
    expect(c1Engine.getHand()).toHaveLength(4); // N3：openingDrawCount = 4

    c1Engine.setEquippedWicks([{ id: 'wick_gleaner', sect: 'misc', stacks: 0 }]);
    for (let k = 1; k <= 120; k++) {
      c1Engine.onCombatEvent(
        { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
        8,
        rng,
      );
    }
    expect(c1Engine.getEquippedWicks()[0]!.stacks).toBe(3);

    const staleZeroStackCtx: CardCastContext = {
      night: 1,
      inkDrops: 0,
      killsThisRun: 120,
      walkerId: 'lantern_bearer',
      wicks: [{ id: 'wick_gleaner', sect: 'misc', stacks: 0 }], // 刻意传入过期的 stacks: 0
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
    };

    const previewRes = c1Engine.preview([0], staleZeroStackCtx);
    expect(previewRes).not.toBeNull();
    expect(previewRes!.finalMult).toBeCloseTo(1.2, 5); // (high_card 基础 1 + 拾遗 3 层) × 0.30 = 1.2
    expect(c1Engine.getEquippedWicks()[0]!.stacks).toBe(3);

    const castRes = c1Engine.cast([0], staleZeroStackCtx, rng);
    expect(castRes).not.toBeNull();
    expect(castRes!.finalMult).toBeCloseTo(1.2, 5); // 同样按 stacks = 3 计分
    expect(c1Engine.getEquippedWicks()[0]!.stacks).toBe(3); // 层数绝不回退清零！

    // N3：寒江客 + openingDrawCount: 4 -> 开局摸 4 + 2 霜 = 6 张起手牌
    const frostStart = c1Engine.startNight(2, 'frost_wanderer', rng, { openingDrawCount: 4 });
    expect(frostStart.drawn).toHaveLength(6);
    expect(c1Engine.getHand()).toHaveLength(6);
    expect(c1Engine.getHand().filter((c) => c.element === 'frost').length).toBeGreaterThanOrEqual(2);

    // N2：弃牌堆为空（无影牌）时，影随暴击回退检索 drawPile 捞回 1 张影牌进手牌
    const n2Engine = createCardEngine({ rng, wickCatalog: WICKS_BY_ID });
    n2Engine.startNight(1, 'lantern_bearer', rng);
    n2Engine.setEquippedWicks([{ id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 }]);
    expect(n2Engine.getDiscardPileCount()).toBe(0);
    let drewFromDrawPile = false;
    for (let i = 0; i < 40; i++) {
      const res = n2Engine.onCombatEvent(
        { type: 'damage_dealt', tick: i, enemyId: 1, x: 0, y: 0, amount: 40, crit: true, isSpell: true },
        8,
        rng,
      );
      if (res.returnedCardIds.length > 0) {
        drewFromDrawPile = true;
        expect(n2Engine.getHand().some((c) => c.id === res.returnedCardIds[0] && c.element === 'shadow')).toBe(
          true,
        );
        break;
      }
    }
    expect(drewFromDrawPile).toBe(true);

    // N1：未先调 setEquippedWicks 时直接传带 maxHandSizeDelta:+1 的灯芯做 preview，
    // 伴随弃置墨封在 heldCards=4、maxHandSize=4(基础)+1=5 时依然能获得 bonusDrawCount = 1！
    const customDeck: Card[] = [
      { id: 'n1_a', element: 'ember', rank: 7, seal: 'none' },
      { id: 'n1_b', element: 'frost', rank: 7, seal: 'none' },
      { id: 'n1_ink', element: 'shadow', rank: 2, seal: 'ink_seal' },
      { id: 'n1_h1', element: 'ember', rank: 1, seal: 'none' },
      { id: 'n1_h2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'n1_h3', element: 'ember', rank: 3, seal: 'none' },
      { id: 'n1_h4', element: 'ember', rank: 4, seal: 'none' },
    ];
    const n1Engine = createCardEngine({
      deck: customDeck,
      rng: new SeededRng('n1-preview'),
      config: { maxHandSize: 4 },
      wickCatalog: WICKS_BY_ID,
    });
    // 故意不调 setEquippedWicks，先强行把手牌装入 7 张（通过大 handLimit）使打 3 张后 heldCards=4 恰好触达基础上限 4
    n1Engine.drawCards(7, 7, new SeededRng('n1-draw'));
    // 把 maxHandSize 通过 0 抽回调为 4（手牌当前 7 张）
    n1Engine.drawCards(0, 4, new SeededRng('n1-cap'));
    const hand = n1Engine.getHand();
    const iA = hand.findIndex((c) => c.id === 'n1_a');
    const iB = hand.findIndex((c) => c.id === 'n1_b');
    const iInk = hand.findIndex((c) => c.id === 'n1_ink');

    // 无手牌上限灯芯时：打 3 剩 4，已满基础上限 4 -> bonusDrawCount = 0
    const previewBase = n1Engine.preview([iA, iB, iInk], {
      night: 1,
      inkDrops: 0,
      killsThisRun: 0,
      walkerId: 'lantern_bearer',
      wicks: [],
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
    });
    expect(previewBase!.bonusDrawCount).toBe(0);

    // 传入玄冰魄 (wick_eternal_rime, maxHandSizeDelta: +1)，即使未先调 setEquippedWicks，
    // preview 局部计算上限 4 + 1 = 5 > heldCards(4) -> bonusDrawCount = 1！
    const previewWithHandPlus = n1Engine.preview([iA, iB, iInk], {
      night: 1,
      inkDrops: 0,
      killsThisRun: 0,
      walkerId: 'lantern_bearer',
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
    });
    expect(previewWithHandPlus!.bonusDrawCount).toBe(1);
  });

  it('M2 牌组雕琢纯函数：dyeCardElement 染色、tuneCardRank 调点、duplicateCardInDeck 保留蜡封且全不可变', () => {
    const initial = createInitialDeck();
    const sealed = applySealToCard(initial, 'card_ember_1', 'glaze').deck;
    const snapBefore = JSON.stringify(sealed);

    // 1. dyeCardElement：合法染色保留点数/ID/蜡封；找不到牌或染同色返回 null
    const dyed = dyeCardElement(sealed, 'card_ember_1', 'frost');
    expect(dyed).not.toBeNull();
    const dyedCard = dyed!.find((c) => c.id === 'card_ember_1')!;
    expect(dyedCard).toEqual({
      id: 'card_ember_1',
      element: 'frost',
      rank: 1,
      seal: 'glaze',
    });
    expect(dyeCardElement(sealed, 'card_ember_1', 'ember')).toBeNull();
    expect(dyeCardElement(sealed, 'nonexistent_card', 'thunder')).toBeNull();

    // 2. tuneCardRank：+1 / -1 保留元素/ID/蜡封；越界 (1-1=0 / 10+1=11) 或找不着返回 null
    const tunedUp = tuneCardRank(dyed!, 'card_ember_1', 1);
    expect(tunedUp).not.toBeNull();
    expect(tunedUp!.find((c) => c.id === 'card_ember_1')).toEqual({
      id: 'card_ember_1',
      element: 'frost',
      rank: 2,
      seal: 'glaze',
    });
    const tunedBack = tuneCardRank(tunedUp!, 'card_ember_1', -1);
    expect(tunedBack!.find((c) => c.id === 'card_ember_1')!.rank).toBe(1);
    expect(tuneCardRank(dyed!, 'card_ember_1', -1)).toBeNull();
    expect(tuneCardRank(sealed, 'card_ember_10', 1)).toBeNull();
    expect(tuneCardRank(sealed, 'nonexistent_card', 1)).toBeNull();

    // 3. duplicateCardInDeck：保留原牌元素/点数/蜡封并生成唯一 ID
    const dup = duplicateCardInDeck(tunedUp!, 'card_ember_1');
    expect(dup.deck).toHaveLength(tunedUp!.length + 1);
    expect(dup.duplicatedCard.id).not.toBe('card_ember_1');
    expect(dup.duplicatedCard.element).toBe('frost');
    expect(dup.duplicatedCard.rank).toBe(2);
    expect(dup.duplicatedCard.seal).toBe('glaze');

    // 原牌组严格不可变
    expect(JSON.stringify(sealed)).toBe(snapBefore);
  });

  it('eventHooks 防刷爆与跨层去重：影随仅法术暴击 + 同 tick 单次判定 + 2.5s ICD + 满手不燃尽，无面单 tick 上限 2，夜行冲刺溢出不双计红莲', () => {
    const rng = new SeededRng(20261128);
    const engine = createCardEngine({
      deck: createInitialDeck(),
      rng,
      wickCatalog: WICKS_BY_ID,
    });
    const wicks: WickState[] = [
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ];
    engine.setEquippedWicks(wicks);
    engine.startNight(1, 'lantern_bearer', rng);
    engine.drawCards(3, 8, rng);

    // 1. 武器暴击（isSpell: false / undefined）连打 40 次均绝不回影
    for (let i = 0; i < 40; i++) {
      const r1 = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 10 + i, enemyId: i, x: 0, y: 0, amount: 20, crit: true, element: 'shadow', isSpell: false },
        8,
        rng,
      );
      expect(r1.returnedCardIds).toEqual([]);
      const r2 = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 60 + i, enemyId: i, x: 0, y: 0, amount: 20, crit: true, element: 'shadow' },
        8,
        rng,
      );
      expect(r2.returnedCardIds).toEqual([]);
    }

    // 2. 同 tick 连发 30 次法术暴击：影随至多判定 1 次（至多回 1 张），无面至多累计 2 次（绝不 +2 层）
    let sameTickReturned = 0;
    let latestWicks: readonly WickState[] = engine.getEquippedWicks();
    for (let i = 0; i < 30; i++) {
      const res = engine.onCombatEvent(
        { type: 'damage_dealt', tick: 500, enemyId: i, x: 0, y: 0, amount: 90, crit: true, element: 'shadow', isSpell: true },
        8,
        rng,
      );
      sameTickReturned += res.returnedCardIds.length;
      latestWicks = res.updatedWickStacks;
    }
    expect(sameTickReturned).toBeLessThanOrEqual(1);
    expect(latestWicks[1]!.stacks).toBe(0); // 同 tick 仅计 2 次，远未到 12 次门槛

    // 若 tick=500 未命中，继续用不同 tick 触发一次成功回影，然后验证 2.5s ICD 内绝不再触发，推进 2.5s 后恢复
    let triggerTick = 500;
    if (sameTickReturned === 0) {
      for (let t = 501; t < 560; t++) {
        const res = engine.onCombatEvent(
          { type: 'damage_dealt', tick: t, enemyId: 1, x: 0, y: 0, amount: 90, crit: true, element: 'shadow', isSpell: true },
          8,
          rng,
        );
        if (res.returnedCardIds.length === 1) {
          triggerTick = t;
          break;
        }
      }
    }
    // ICD 期内（已过 1.0s < 2.5s）即使再连发 30 个不同 tick 的法术暴击，回影必为 0
    engine.tick(1.0, 0.01, 8, rng);
    for (let k = 1; k <= 30; k++) {
      const blocked = engine.onCombatEvent(
        { type: 'damage_dealt', tick: triggerTick + k, enemyId: 1, x: 0, y: 0, amount: 90, crit: true, element: 'shadow', isSpell: true },
        8,
        rng,
      );
      expect(blocked.returnedCardIds).toEqual([]);
    }
    // 再推进 1.5s（总计 2.5s）ICD 解除，可再次触发回影
    engine.tick(1.5, 0.01, 8, rng);
    let recovered = false;
    for (let k = 1; k <= 40; k++) {
      const afterCd = engine.onCombatEvent(
        { type: 'damage_dealt', tick: triggerTick + 100 + k, enemyId: 1, x: 0, y: 0, amount: 90, crit: true, element: 'shadow', isSpell: true },
        8,
        rng,
      );
      if (afterCd.returnedCardIds.length === 1) {
        recovered = true;
        break;
      }
    }
    expect(recovered).toBe(true);

    // 3. 满手 8/8 时影随跳过且绝不顶爆燃尽；随后满手冲刺溢出 1 张并转发同 tick card_burned_out，红莲层数精确为 1（绝不双计为 2）
    engine.tick(3.0, 0.01, 8, rng);
    const needToFill = Math.max(0, 8 - engine.getHand().length);
    if (needToFill > 0) {
      engine.drawCards(needToFill, 8, rng);
    }
    expect(engine.getHand().length).toBe(8);
    const fullHandCrit = engine.onCombatEvent(
      { type: 'damage_dealt', tick: 900, enemyId: 1, x: 0, y: 0, amount: 90, crit: true, element: 'shadow', isSpell: true },
      8,
      rng,
    );
    expect(fullHandCrit.returnedCardIds).toEqual([]);
    expect(fullHandCrit.burnedOut).toEqual([]);

    const lotusBefore = engine.getEquippedWicks()[3]!.stacks;
    const dashRes = engine.onCombatEvent({ type: 'player_dashed', tick: 950, x: 0, y: 0, dirX: 1, dirY: 0 }, 8, rng);
    expect(dashRes.burnedOut).toHaveLength(1);
    expect(dashRes.updatedWickStacks[3]!.stacks).toBe(lotusBefore + 1);

    // 模拟 CombatSim 同 tick 二次转发 card_burned_out
    const forwardedBurn = engine.onCombatEvent(
      { type: 'card_burned_out', tick: 950, card: dashRes.burnedOut[0]! },
      8,
      rng,
    );
    expect(forwardedBurn.updatedWickStacks[3]!.stacks).toBe(lotusBefore + 1);
  });

  it('CardEngine.preview() 与 cast() 透明透传 ctx.missingHpPct 至 scoreHand（对齐斗场残血接口）', () => {
    const rng = new SeededRng('missing-hp-passthrough');
    const hpWickCatalog: Readonly<Record<string, WickDefinition>> = {
      wick_blood_lantern: {
        id: 'wick_blood_lantern',
        name: '残血灯',
        sect: 'ember',
        rarity: 'uncommon',
        category: 'add_mult',
        price: 20,
        shortEffect: '每损失 10% 生命 +2 倍率',
        description: '',
        flavor: '',
        scoringRules: [
          {
            phase: 'on_score',
            dynamic: { kind: 'per_missing_hp_pct', perPct: 10, addMult: 2 },
          },
        ],
      },
    };
    const engine = createCardEngine({ rng, wickCatalog: hpWickCatalog });
    engine.startNight(1, 'lantern_bearer', rng, { openingDrawCount: 5 });

    const hpCtx = {
      night: 1,
      inkDrops: 0,
      killsThisRun: 0,
      walkerId: 'lantern_bearer' as const,
      wicks: [{ id: 'wick_blood_lantern', sect: 'ember' as const, stacks: 0 }],
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
      missingHpPct: 50, // 50 / 10 * 2 = +10 倍率
    } as CardCastContext;

    const preview = engine.preview([0], hpCtx);
    const cast = engine.cast([0], hpCtx, rng);
    expect(preview).not.toBeNull();
    expect(cast).not.toBeNull();
    expect(preview!.steps.some((s) => s.sourceId === 'wick_blood_lantern' && s.multDelta === 10)).toBe(true);
    expect(cast!.finalMult).toBe(preview!.finalMult);
    expect(cast!.finalScore).toBe(preview!.finalScore);
  });
});
