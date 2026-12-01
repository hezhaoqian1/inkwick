import {
  DEFAULT_STARTER_DECK_ID,
  STARTER_DECKS_BY_ID,
  isValidStarterDeckId,
  type StarterDeckId,
} from '../../data/decks';
import { evaluateInkSealBurn } from './scoring';
import {
  Card,
  DEFAULT_HAND_LIMIT,
  ElementType,
  InkSealBurnEffect,
  MAX_CAST_CARDS,
  Rng,
  WaxSealType,
} from './types';

export type ElementDrawWeights = Readonly<Partial<Record<ElementType, number>>>;

export const DEFAULT_MAX_HAND_SIZE = DEFAULT_HAND_LIMIT;
/** 牌局定稿基础摸牌周期（秒）：60Hz 下恰好 132 整数帧，半周期 1.1s = 66 整数帧 */
export const DEFAULT_DRAW_INTERVAL = 2.2;
export const DEFAULT_CAST_COOLDOWN = 1.0;

const TIMER_EPSILON = 1e-12;

export interface DeckConfig {
  readonly maxHandSize?: number;
  readonly drawInterval?: number;
  readonly castCooldown?: number;
  /**
   * 可选：将指定卡牌 ID 按顺序钉在抽牌堆顶部（如第一夜新玩家教学牌序），
   * 剩余牌照常确定性 Fisher-Yates 洗牌排在其后；未传或空数组时 100% 保持原洗牌行为。
   */
  readonly pinnedTopCardIds?: readonly string[];
}

export interface DeckState {
  readonly masterDeck: readonly Card[];
  readonly drawPile: readonly Card[];
  readonly hand: readonly Card[];
  readonly discardPile: readonly Card[];
  readonly destroyedPile: readonly Card[];
  readonly maxHandSize: number;
  readonly drawInterval: number;
  readonly drawTimer: number;
  readonly castCooldownDuration: number;
  readonly castCooldownRemaining: number;
  readonly burnedCountThisNight: number;
  readonly reshuffleCount: number;
  /** 抽牌堆顶部尚未摸完的定向教学牌张数（仅在 > 0 时存在，重洗或摸完归零） */
  readonly pinnedDrawCount?: number;
}

/**
 * 第一夜新玩家教学定向起手牌序（12 张，均取自标准 40 张初始牌组，剩余 28 张照常随机洗牌）：
 * - 起手 5 张（#1–#5）：`烬6 + 霜6`（清晰「对子 6」）+ `烬2, 霜3, 雷4`（顺子伏笔，四元素齐备且不误凑同元素）；
 * - 紧接 2 张（#6–#7）：`影5 + 雷6` 补齐 5 张「顺子 2-3-4-5-6」（不论先打对子还是 7 张手牌一起看，均可自然打出对子 + 顺子各一次）；
 * - 兜底 5 张（#8–#12）：`烬1`（就算先打出三条 6 仍可凑 `1-2-3-4-5` 顺子）、`霜7`（误弃 `2` 仍可凑 `3-4-5-6-7` 顺子）、`雷8 + 影8`（第二组保底「对子 8」）、`烬9`。
 */
export const NIGHT1_TUTORIAL_OPENING_CARD_IDS: readonly string[] = [
  'card_ember_6',
  'card_frost_6',
  'card_ember_2',
  'card_frost_3',
  'card_thunder_4',
  'card_shadow_5',
  'card_thunder_6',
  'card_ember_1',
  'card_frost_7',
  'card_thunder_8',
  'card_shadow_8',
  'card_ember_9',
] as const;

/**
 * 构造带顶部定向牌序的抽牌堆：
 * - 按 `openingCardIds` 顺序抽取牌组中存在的对应卡牌置顶（自动去重并跳过缺失 ID，零崩）；
 * - 其余牌经确定性 Fisher-Yates 洗牌接在其后，100% 保持原牌组多重集不变。
 */
export function buildTutorialOpeningDrawPile(
  deck: readonly Card[],
  rng: Rng,
  openingCardIds: readonly string[] = NIGHT1_TUTORIAL_OPENING_CARD_IDS,
): { readonly drawPile: Card[]; readonly pinnedCount: number } {
  if (openingCardIds.length === 0) {
    return { drawPile: shuffleCards(deck, rng), pinnedCount: 0 };
  }

  const byId = new Map<string, Card>();
  for (let i = 0; i < deck.length; i++) {
    const c = deck[i]!;
    byId.set(c.id, c);
  }

  const pinned: Card[] = [];
  const pinnedIds = new Set<string>();
  for (let i = 0; i < openingCardIds.length; i++) {
    const id = openingCardIds[i]!;
    if (pinnedIds.has(id)) continue;
    const found = byId.get(id);
    if (found) {
      pinned.push(found);
      pinnedIds.add(id);
    }
  }

  if (pinned.length === 0) {
    return { drawPile: shuffleCards(deck, rng), pinnedCount: 0 };
  }

  const rest: Card[] = [];
  for (let i = 0; i < deck.length; i++) {
    const c = deck[i]!;
    if (!pinnedIds.has(c.id)) {
      rest.push(c);
    }
  }

  return {
    drawPile: [...pinned, ...shuffleCards(rest, rng)],
    pinnedCount: pinned.length,
  };
}

export interface BurnedCardEvent {
  readonly card: Card;
  readonly inkSealEffect: InkSealBurnEffect | null;
}

export interface DrawCardsResult {
  readonly state: DeckState;
  readonly drawnCards: readonly Card[];
  readonly burnedCards: readonly BurnedCardEvent[];
  readonly reshuffled: boolean;
}

export type StepDeckTimersResult = DrawCardsResult;

export interface CommitCastResult {
  readonly state: DeckState;
  readonly playedCards: readonly Card[];
  readonly shatteredCards: readonly Card[];
  readonly returnedCards: readonly Card[];
}

/**
 * 生成标准 40 张初始牌组（4 元素 × 点数 1–10，默认 seal: 'none'），具备确定性 ID。
 */
export function createInitialDeck(): Card[] {
  return STARTER_DECKS_BY_ID[DEFAULT_STARTER_DECK_ID].buildDeck();
}

/**
 * 按指定起始牌组 ID 构造初始牌组（默认 `'standard_40'`，非法 ID 安全回退标准 40 张）。
 */
export function createStarterDeck(deckId: StarterDeckId = DEFAULT_STARTER_DECK_ID): Card[] {
  const safeId = isValidStarterDeckId(deckId) ? deckId : DEFAULT_STARTER_DECK_ID;
  return STARTER_DECKS_BY_ID[safeId].buildDeck();
}

/**
 * 纯函数确定性 Fisher-Yates 洗牌（不修改入参数组，委托给 contracts.Rng.shuffle）。
 */
export function shuffleCards<T>(items: readonly T[], rng: Rng): T[] {
  const copy = items.slice();
  return rng.shuffle(copy);
}

/**
 * 初始化单夜牌局状态：将牌组洗入抽牌堆，空手牌、空弃牌堆、空销毁堆。
 */
export function createDeckState(
  deck: readonly Card[],
  rng: Rng,
  config?: DeckConfig,
): DeckState {
  const maxHandSize = Math.floor(config?.maxHandSize ?? DEFAULT_MAX_HAND_SIZE);
  const drawInterval = config?.drawInterval ?? DEFAULT_DRAW_INTERVAL;
  const castCooldownDuration = config?.castCooldown ?? DEFAULT_CAST_COOLDOWN;

  if (!Number.isFinite(maxHandSize) || maxHandSize < 1) {
    throw new RangeError(`createDeckState: maxHandSize must be a finite number >= 1, got ${maxHandSize}`);
  }
  if (!Number.isFinite(drawInterval) || drawInterval <= 0) {
    throw new RangeError(`createDeckState: drawInterval must be > 0, got ${drawInterval}`);
  }
  if (!Number.isFinite(castCooldownDuration) || castCooldownDuration < 0) {
    throw new RangeError(
      `createDeckState: castCooldown must be >= 0, got ${castCooldownDuration}`,
    );
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < deck.length; i++) {
    const id = deck[i]!.id;
    if (seenIds.has(id)) {
      throw new Error(`createDeckState: duplicate card id "${id}" in deck`);
    }
    seenIds.add(id);
  }

  const masterCopy = deck.slice();
  const hasPinned = Boolean(config?.pinnedTopCardIds && config.pinnedTopCardIds.length > 0);
  const built = hasPinned
    ? buildTutorialOpeningDrawPile(masterCopy, rng, config!.pinnedTopCardIds!)
    : { drawPile: shuffleCards(masterCopy, rng), pinnedCount: 0 };

  return {
    masterDeck: masterCopy,
    drawPile: built.drawPile,
    hand: [],
    discardPile: [],
    destroyedPile: [],
    maxHandSize,
    drawInterval,
    drawTimer: drawInterval,
    castCooldownDuration,
    castCooldownRemaining: 0,
    burnedCountThisNight: 0,
    reshuffleCount: 0,
    ...(built.pinnedCount > 0 ? { pinnedDrawCount: built.pinnedCount } : {}),
  };
}

/**
 * 计算当前存活总牌数（抽牌堆 + 手牌 + 弃牌堆，不含已销毁的碎裂牌）。
 */
export function getActiveDeckSize(state: DeckState): number {
  return state.drawPile.length + state.hand.length + state.discardPile.length;
}

function pickNextFromDrawPile(
  drawPile: Card[],
  rng: Rng,
  drawWeightByElement?: ElementDrawWeights,
): Card {
  if (!drawWeightByElement || drawPile.length <= 1) {
    return drawPile.shift()!;
  }

  let hasCustomWeight = false;
  let totalWeight = 0;
  for (let i = 0; i < drawPile.length; i++) {
    const w = drawWeightByElement[drawPile[i]!.element];
    const effective = w !== undefined && Number.isFinite(w) && w > 0 ? w : 1;
    if (effective !== 1) {
      hasCustomWeight = true;
    }
    totalWeight += effective;
  }

  if (!hasCustomWeight || !Number.isFinite(totalWeight) || totalWeight <= 0) {
    return drawPile.shift()!;
  }

  let roll = rng.next() * totalWeight;
  for (let i = 0; i < drawPile.length; i++) {
    const w = drawWeightByElement[drawPile[i]!.element];
    const effective = w !== undefined && Number.isFinite(w) && w > 0 ? w : 1;
    roll -= effective;
    if (roll <= 0) {
      return drawPile.splice(i, 1)[0]!;
    }
  }

  return drawPile.pop()!;
}

/**
 * 逐张摸牌（纯函数状态转移）。
 * - 抽牌堆为空时，将弃牌堆确定性洗回抽牌堆。
 * - 防死锁：当抽牌堆与弃牌堆均为空时，静默跳过，绝不燃尽现有手牌。
 * - 若摸牌时手牌已达 handLimit，自动燃尽 hand[0]（最旧的一张），
 *   将其移入弃牌堆并在 burnedCards 中附带 ink_seal 触发结果（overflow_burn 不补摸）。
 * - 支持可选 drawWeightByElement（如无面伶 { shadow: 2 } 影牌权重翻倍）。
 */
export function drawCards(
  state: DeckState,
  count: number,
  rng: Rng,
  handLimitOverride?: number,
  drawWeightByElement?: ElementDrawWeights,
): DrawCardsResult {
  const rawMaxHandSize =
    handLimitOverride !== undefined && Number.isFinite(handLimitOverride)
      ? handLimitOverride
      : state.maxHandSize;
  const effectiveMaxHandSize = Math.max(1, Math.floor(rawMaxHandSize));
  const drawCount = Number.isFinite(count) ? Math.floor(count) : 0;
  if (drawCount <= 0) {
    return {
      state:
        effectiveMaxHandSize === state.maxHandSize
          ? state
          : { ...state, maxHandSize: effectiveMaxHandSize },
      drawnCards: [],
      burnedCards: [],
      reshuffled: false,
    };
  }

  let drawPile = state.drawPile.slice();
  const hand = state.hand.slice();
  let discardPile = state.discardPile.slice();
  let burnedCountThisNight = state.burnedCountThisNight;
  let reshuffleCount = state.reshuffleCount;
  let pinnedDrawCount =
    state.pinnedDrawCount !== undefined && Number.isFinite(state.pinnedDrawCount)
      ? Math.min(drawPile.length, Math.max(0, Math.floor(state.pinnedDrawCount)))
      : 0;

  const drawnCards: Card[] = [];
  const burnedCards: BurnedCardEvent[] = [];
  let reshuffled = false;

  for (let i = 0; i < drawCount; i++) {
    if (drawPile.length === 0) {
      if (discardPile.length === 0) {
        // 抽牌堆与弃牌堆均空：静默跳过，绝不燃尽现有手牌
        break;
      }
      drawPile = shuffleCards(discardPile, rng);
      discardPile = [];
      reshuffled = true;
      reshuffleCount += 1;
      pinnedDrawCount = 0;
    }

    let nextCard: Card;
    if (pinnedDrawCount > 0) {
      // 定向教学牌序严格从牌顶按序摸出，不受无面伶权重抽牌打乱
      nextCard = drawPile.shift()!;
      pinnedDrawCount -= 1;
    } else {
      nextCard = pickNextFromDrawPile(drawPile, rng, drawWeightByElement);
    }

    // 严格在重洗并抽出 nextCard 之后再执行满手 FIFO 燃尽：
    // 1) 刚燃尽进弃牌堆的旧牌绝不会被混入同一张摸牌触发的重洗中立刻摸回；
    // 2) 若手牌上限因卸下灯芯/道具下调而使当前手牌超过新上限，while 循环保证摸入新牌后严格 <= effectiveMaxHandSize。
    while (hand.length >= effectiveMaxHandSize) {
      const oldest = hand.shift()!;
      discardPile.push(oldest);
      burnedCountThisNight += 1;
      burnedCards.push({
        card: oldest,
        inkSealEffect: evaluateInkSealBurn(oldest, 'overflow_burn'),
      });
    }

    hand.push(nextCard);
    drawnCards.push(nextCard);
  }

  const nextState: DeckState = {
    ...state,
    drawPile,
    hand,
    discardPile,
    maxHandSize: effectiveMaxHandSize,
    burnedCountThisNight,
    reshuffleCount,
    ...(pinnedDrawCount > 0 ? { pinnedDrawCount } : { pinnedDrawCount: undefined }),
  };
  if (pinnedDrawCount === 0 && 'pinnedDrawCount' in nextState) {
    delete (nextState as { pinnedDrawCount?: number }).pinnedDrawCount;
  }

  return {
    state: nextState,
    drawnCards,
    burnedCards,
    reshuffled,
  };
}

/**
 * 从抽牌堆定向取出最多 count 张指定元素牌加入手牌（供寒江客开夜起手摸 2 张霜牌等机制使用）。
 * - 仅在手牌未满时加入，绝不触发溢出燃尽；
 * - 若抽牌堆已空且传入了 rng、弃牌堆非空，则按标准牌堆规则将弃牌堆确定性洗回抽牌堆后再检索。
 */
export function drawSpecificElementCards(
  state: DeckState,
  element: ElementType,
  count: number,
  handLimitOverride?: number,
  rng?: Rng,
): { readonly state: DeckState; readonly drawnCards: readonly Card[]; readonly reshuffled: boolean } {
  const rawMaxHandSize =
    handLimitOverride !== undefined && Number.isFinite(handLimitOverride)
      ? handLimitOverride
      : state.maxHandSize;
  const effectiveMaxHandSize = Math.max(1, Math.floor(rawMaxHandSize));
  const want = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (want === 0 || state.hand.length >= effectiveMaxHandSize) {
    return { state, drawnCards: [], reshuffled: false };
  }

  let drawPile = state.drawPile.slice();
  let discardPile = state.discardPile.slice();
  let reshuffleCount = state.reshuffleCount;
  let reshuffled = false;
  let pinnedDrawCount =
    state.pinnedDrawCount !== undefined && Number.isFinite(state.pinnedDrawCount)
      ? Math.min(drawPile.length, Math.max(0, Math.floor(state.pinnedDrawCount)))
      : 0;
  const hand = state.hand.slice();
  const drawnCards: Card[] = [];

  for (let i = 0; i < want && hand.length < effectiveMaxHandSize; i++) {
    if (drawPile.length === 0 && discardPile.length > 0 && rng) {
      drawPile = shuffleCards(discardPile, rng);
      discardPile = [];
      reshuffled = true;
      reshuffleCount += 1;
      pinnedDrawCount = 0;
    }
    const idx = drawPile.findIndex((c) => c.element === element);
    if (idx === -1) {
      break;
    }
    const [card] = drawPile.splice(idx, 1);
    if (idx < pinnedDrawCount) {
      pinnedDrawCount = Math.max(0, pinnedDrawCount - 1);
    }
    hand.push(card!);
    drawnCards.push(card!);
  }

  const nextState: DeckState = {
    ...state,
    drawPile,
    discardPile,
    hand,
    maxHandSize: effectiveMaxHandSize,
    reshuffleCount,
    ...(pinnedDrawCount > 0 ? { pinnedDrawCount } : { pinnedDrawCount: undefined }),
  };
  if (pinnedDrawCount === 0 && 'pinnedDrawCount' in nextState) {
    delete (nextState as { pinnedDrawCount?: number }).pinnedDrawCount;
  }

  return {
    state: nextState,
    drawnCards,
    reshuffled,
  };
}

/**
 * 按固定时间步长推进施放公共冷却与自动摸牌计时器。
 * - drawSpeed 为摸牌速率倍率（默认 1.0，2.0 表示每 1.25 秒摸 1 张）。
 * - 抽牌堆与弃牌堆均为空时静默跳过摸牌，不燃尽手牌。
 */
export function stepDeckTimers(
  state: DeckState,
  dt: number,
  rng: Rng,
  drawSpeed = 1.0,
  handLimitOverride?: number,
  drawWeightByElement?: ElementDrawWeights,
): StepDeckTimersResult {
  if (!Number.isFinite(dt) || dt < 0) {
    throw new RangeError(`stepDeckTimers: dt must be a finite number >= 0, got ${dt}`);
  }
  if (!Number.isFinite(drawSpeed) || drawSpeed < 0) {
    throw new RangeError(
      `stepDeckTimers: drawSpeed must be a finite number >= 0, got ${drawSpeed}`,
    );
  }

  const rawMaxHandSize =
    handLimitOverride !== undefined && Number.isFinite(handLimitOverride)
      ? handLimitOverride
      : state.maxHandSize;
  const effectiveMaxHandSize = Math.max(1, Math.floor(rawMaxHandSize));

  if (dt === 0) {
    return {
      state:
        effectiveMaxHandSize === state.maxHandSize
          ? state
          : { ...state, maxHandSize: effectiveMaxHandSize },
      drawnCards: [],
      burnedCards: [],
      reshuffled: false,
    };
  }

  const rawCooldown = state.castCooldownRemaining - dt;
  const castCooldownRemaining = rawCooldown <= TIMER_EPSILON ? 0 : rawCooldown;

  let drawTimer = state.drawTimer - dt * drawSpeed;
  let drawsTriggered = 0;
  if (drawSpeed > 0) {
    while (drawTimer <= TIMER_EPSILON) {
      drawsTriggered += 1;
      drawTimer += state.drawInterval;
    }
  }

  const timerUpdatedState: DeckState = {
    ...state,
    maxHandSize: effectiveMaxHandSize,
    castCooldownRemaining,
    drawTimer,
  };

  if (drawsTriggered === 0) {
    return {
      state: timerUpdatedState,
      drawnCards: [],
      burnedCards: [],
      reshuffled: false,
    };
  }

  return drawCards(
    timerUpdatedState,
    drawsTriggered,
    rng,
    effectiveMaxHandSize,
    drawWeightByElement,
  );
}

/**
 * 提交一次施放：
 * - 校验公共冷却为 0，且 1–5 张打出牌均在当前手牌中、无重复 ID。
 * - 碎裂的琉璃牌（shatteredCardIds）移入 destroyedPile（优先级高于 returnedCardIds）。
 * - 指定放回手牌的牌（returnedCardIds，且未碎裂）放回手牌末尾。
 * - 其余打出的牌移入 discardPile，并启动施放公共冷却。
 */
export function commitCast(
  state: DeckState,
  playedCardIds: readonly string[],
  shatteredCardIds: readonly string[] = [],
  returnedCardIds: readonly string[] = [],
): CommitCastResult {
  if (state.castCooldownRemaining > 0) {
    throw new Error(
      `commitCast: cast is on cooldown (${state.castCooldownRemaining.toFixed(3)}s remaining)`,
    );
  }
  if (playedCardIds.length < 1 || playedCardIds.length > MAX_CAST_CARDS) {
    throw new Error(
      `commitCast: must play between 1 and ${MAX_CAST_CARDS} cards, received ${playedCardIds.length}`,
    );
  }

  const playedSet = new Set<string>();
  for (let i = 0; i < playedCardIds.length; i++) {
    const id = playedCardIds[i]!;
    if (playedSet.has(id)) {
      throw new Error(`commitCast: duplicate card id "${id}" in playedCardIds`);
    }
    playedSet.add(id);
  }

  const handById = new Map<string, Card>();
  for (let i = 0; i < state.hand.length; i++) {
    const card = state.hand[i]!;
    handById.set(card.id, card);
  }

  const playedCards: Card[] = [];
  for (let i = 0; i < playedCardIds.length; i++) {
    const id = playedCardIds[i]!;
    const found = handById.get(id);
    if (!found) {
      throw new Error(`commitCast: card "${id}" is not currently in hand`);
    }
    playedCards.push(found);
  }

  const shatteredSet = new Set<string>();
  for (let i = 0; i < shatteredCardIds.length; i++) {
    const id = shatteredCardIds[i]!;
    if (!playedSet.has(id)) {
      throw new Error(`commitCast: shattered card "${id}" was not part of playedCardIds`);
    }
    shatteredSet.add(id);
  }

  const returnedSet = new Set<string>();
  for (let i = 0; i < returnedCardIds.length; i++) {
    const id = returnedCardIds[i]!;
    if (!playedSet.has(id)) {
      throw new Error(`commitCast: returned card "${id}" was not part of playedCardIds`);
    }
    if (!shatteredSet.has(id)) {
      returnedSet.add(id);
    }
  }

  const remainingHand: Card[] = [];
  for (let i = 0; i < state.hand.length; i++) {
    const card = state.hand[i]!;
    if (!playedSet.has(card.id)) {
      remainingHand.push(card);
    }
  }

  const discardPile = state.discardPile.slice();
  const destroyedPile = state.destroyedPile.slice();
  const shatteredCards: Card[] = [];
  const returnedCards: Card[] = [];

  for (let i = 0; i < playedCards.length; i++) {
    const card = playedCards[i]!;
    if (shatteredSet.has(card.id)) {
      destroyedPile.push(card);
      shatteredCards.push(card);
    } else if (returnedSet.has(card.id)) {
      remainingHand.push(card);
      returnedCards.push(card);
    } else {
      discardPile.push(card);
    }
  }

  return {
    state: {
      ...state,
      hand: remainingHand,
      discardPile,
      destroyedPile,
      castCooldownRemaining: state.castCooldownDuration,
    },
    playedCards,
    shatteredCards,
    returnedCards,
  };
}

// ============================================================================
// 夜市牌组操作纯函数（不可变，绝不修改入参数组或 Card 对象）
// ============================================================================

/**
 * 向牌组加入一张新牌，校验 ID 唯一性。
 */
export function addCardToDeck(deck: readonly Card[], card: Card): Card[] {
  if (deck.some((c) => c.id === card.id)) {
    throw new Error(`addCardToDeck: card id "${card.id}" already exists in deck`);
  }
  return [...deck, { ...card }];
}

/**
 * 复制牌组中的指定牌（保留元素、点数、蜡封），分配唯一确定性 ID。
 */
export function duplicateCardInDeck(
  deck: readonly Card[],
  sourceCardId: string,
  newCardId?: string,
): { readonly deck: Card[]; readonly duplicatedCard: Card } {
  const source = deck.find((c) => c.id === sourceCardId);
  if (!source) {
    throw new Error(`duplicateCardInDeck: card "${sourceCardId}" not found in deck`);
  }

  const existingIds = new Set(deck.map((c) => c.id));
  let resolvedId: string;
  if (newCardId !== undefined) {
    if (existingIds.has(newCardId)) {
      throw new Error(`duplicateCardInDeck: target id "${newCardId}" already exists in deck`);
    }
    resolvedId = newCardId;
  } else {
    let copyIndex = 1;
    do {
      resolvedId = `${sourceCardId}_copy_${copyIndex}`;
      copyIndex += 1;
    } while (existingIds.has(resolvedId));
  }

  const duplicatedCard: Card = {
    ...source,
    id: resolvedId,
  };

  return {
    deck: [...deck, duplicatedCard],
    duplicatedCard,
  };
}

/**
 * 焚化（永久删除）牌组中的指定牌。
 */
export function incinerateCardFromDeck(
  deck: readonly Card[],
  cardId: string,
): { readonly deck: Card[]; readonly removedCard: Card } {
  const idx = deck.findIndex((c) => c.id === cardId);
  if (idx === -1) {
    throw new Error(`incinerateCardFromDeck: card "${cardId}" not found in deck`);
  }
  const removedCard = deck[idx]!;
  const nextDeck = [...deck.slice(0, idx), ...deck.slice(idx + 1)];
  return {
    deck: nextDeck,
    removedCard,
  };
}

/**
 * 为牌组中的指定牌施加蜡封（支持覆盖为新蜡封或 'none'）。
 */
export function applySealToCard(
  deck: readonly Card[],
  cardId: string,
  seal: WaxSealType,
): { readonly deck: Card[]; readonly updatedCard: Card } {
  const idx = deck.findIndex((c) => c.id === cardId);
  if (idx === -1) {
    throw new Error(`applySealToCard: card "${cardId}" not found in deck`);
  }
  const original = deck[idx]!;
  const updatedCard: Card = {
    ...original,
    seal,
  };
  const nextDeck = deck.slice();
  nextDeck[idx] = updatedCard;
  return {
    deck: nextDeck,
    updatedCard,
  };
}

/**
 * 按 ID 列表批量移除牌（例如夜晚结束后将碎裂的琉璃牌从主牌组永久移除）。
 */
export function removeCardsFromDeck(
  deck: readonly Card[],
  cardIds: readonly string[],
): Card[] {
  if (cardIds.length === 0) {
    return deck.slice();
  }
  const removeSet = new Set(cardIds);
  return deck.filter((c) => !removeSet.has(c.id));
}

/**
 * 染色：将牌组中指定牌的元素改为 targetElement（保留点数、ID 与蜡封）。
 * 若找不到指定牌或该牌已是 targetElement，返回 null。
 */
export function dyeCardElement(
  deck: readonly Card[],
  cardId: string,
  targetElement: ElementType,
): readonly Card[] | null {
  const idx = deck.findIndex((c) => c.id === cardId);
  if (idx === -1) {
    return null;
  }
  const original = deck[idx]!;
  if (original.element === targetElement) {
    return null;
  }
  const nextDeck = deck.slice();
  nextDeck[idx] = {
    ...original,
    element: targetElement,
  };
  return nextDeck;
}

/**
 * 调点：将牌组中指定牌的点数微调 +1 或 -1（严格限制在 1..10，保留元素、ID 与蜡封）。
 * 若找不到指定牌或调整后越出 1..10，返回 null。
 */
export function tuneCardRank(
  deck: readonly Card[],
  cardId: string,
  delta: 1 | -1,
): readonly Card[] | null {
  if (delta !== 1 && delta !== -1) {
    return null;
  }
  const idx = deck.findIndex((c) => c.id === cardId);
  if (idx === -1) {
    return null;
  }
  const original = deck[idx]!;
  const nextRank = original.rank + delta;
  if (!Number.isInteger(nextRank) || nextRank < 1 || nextRank > 10) {
    return null;
  }
  const nextDeck = deck.slice();
  nextDeck[idx] = {
    ...original,
    rank: nextRank,
  };
  return nextDeck;
}
