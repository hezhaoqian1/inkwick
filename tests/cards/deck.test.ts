import { describe, expect, it } from 'vitest';
import {
  addCardToDeck,
  applySealToCard,
  commitCast,
  createCardEngine,
  createDeckState,
  createInitialDeck,
  DEFAULT_CAST_COOLDOWN,
  DEFAULT_DRAW_INTERVAL,
  DEFAULT_MAX_HAND_SIZE,
  drawCards,
  duplicateCardInDeck,
  getActiveDeckSize,
  incinerateCardFromDeck,
  INK_SEAL_BURST_CHIPS,
  removeCardsFromDeck,
  shuffleCards,
  stepDeckTimers,
} from '../../src/sim/cards';
import type {
  Card,
  CardCastContext,
  CardEnginePort,
  ManualLevelMap,
  WickDefinition,
} from '../../src/sim/cards';
import { ELEMENTS, FIXED_DT } from '../../src/sim/contracts';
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

  it('固定 60Hz 步长推进：每 2.5s 自动摸 1 张，1.0s 精确解除施放公共冷却，drawSpeed 加速生效', () => {
    const rng = new SeededRng(88);
    let state = createDeckState(createInitialDeck(), rng);
    expect(state.maxHandSize).toBe(DEFAULT_MAX_HAND_SIZE);
    expect(state.drawInterval).toBe(DEFAULT_DRAW_INTERVAL);
    expect(state.castCooldownDuration).toBe(DEFAULT_CAST_COOLDOWN);

    // 149 帧 (2.4833s) 尚未摸牌
    for (let i = 0; i < 149; i++) {
      const r = stepDeckTimers(state, FIXED_DT, rng);
      expect(r.drawnCards).toHaveLength(0);
      state = r.state;
    }
    // 第 150 帧 (2.5s) 精确摸出第 1 张牌
    const tick150 = stepDeckTimers(state, FIXED_DT, rng);
    expect(tick150.drawnCards).toHaveLength(1);
    state = tick150.state;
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

    // drawSpeed = 2.0 时，1.25s（75 帧）即可摸出 1 张牌
    const fresh = createDeckState(createInitialDeck(), new SeededRng(89));
    let fastState = fresh;
    let totalFastDraws = 0;
    for (let i = 0; i < 75; i++) {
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

    // 推进 1.25 秒（半个周期）-> drawProgress === 0.5，不摸牌
    const halfTick = port.tick(1.25, 1.0, 8, rng);
    expect(halfTick.drawn).toBeUndefined();
    expect(port.getDrawProgress()).toBeCloseTo(0.5, 6);

    // 再推进 1.25 秒 -> 摸到第 1 张牌
    const fullTick = port.tick(1.25, 1.0, 8, rng);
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
    expect(preview1!.finalMult).toBeGreaterThanOrEqual(3);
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
});
