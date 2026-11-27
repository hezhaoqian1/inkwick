import {
  commitCast,
  createDeckState,
  createInitialDeck,
  DeckConfig,
  DeckState,
  drawCards as drawCardsPure,
  getActiveDeckSize,
  stepDeckTimers,
} from './deck';
import { collectHandEvalOptions, evaluateHand } from './handEvaluator';
import { scoreHand } from './scoring';
import {
  Card,
  CardCastContext,
  CardEnginePort,
  HandBaseStats,
  HandType,
  MAX_CAST_CARDS,
  Rng,
  ScoreBreakdown,
  ScoringResult,
  SectDefinition,
  SectType,
  WickDefinition,
} from './types';

export interface CardEngineOptions {
  readonly deck?: readonly Card[];
  readonly rng: Rng;
  readonly config?: DeckConfig;
  readonly wickCatalog?: Readonly<Record<string, WickDefinition>>;
  readonly sectCatalog?: Readonly<Record<SectType, SectDefinition>>;
  readonly handStatsTable?: Readonly<Record<HandType, HandBaseStats>>;
  readonly cardBonusChips?: Readonly<Record<string, number>>;
}

const BOSS_NIGHTS = new Set([7, 14, 20]);

/** 预览模式专用无副作用占位 RNG（不消耗真实 RNG，不触发琉璃碎裂） */
const PREVIEW_NO_SHATTER_RNG: Rng = {
  next: () => 0.999999,
  nextInt: (min: number) => Math.ceil(min),
  nextFloat: (min: number) => min,
  chance: () => false,
  pick: <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('PREVIEW_NO_SHATTER_RNG.pick: empty array');
    }
    return items[0]!;
  },
  shuffle: <T>(items: T[]): T[] => items,
  getState: () => 0,
  setState: () => {},
};

/**
 * `contracts.CardEnginePort` 的纯确定性实现。
 * 斗场组可直接注入此实例驱动战斗中的自动摸牌、满手燃尽、施放计分与 1s 公共冷却。
 */
export class CardEngine implements CardEnginePort {
  private state: DeckState;
  private readonly wickCatalog: Readonly<Record<string, WickDefinition>>;
  private readonly sectCatalog?: Readonly<Record<SectType, SectDefinition>>;
  private readonly handStatsTable?: Readonly<Record<HandType, HandBaseStats>>;
  private readonly cardBonusChips?: Readonly<Record<string, number>>;
  private lastResult: ScoringResult | null = null;

  constructor(options: CardEngineOptions) {
    const initialDeck = options.deck ?? createInitialDeck();
    this.state = createDeckState(initialDeck, options.rng, options.config);
    this.wickCatalog = options.wickCatalog ?? {};
    this.sectCatalog = options.sectCatalog;
    this.handStatsTable = options.handStatsTable;
    this.cardBonusChips = options.cardBonusChips;
  }

  getState(): DeckState {
    return this.state;
  }

  getLastScoringResult(): ScoringResult | null {
    return this.lastResult;
  }

  getDestroyedPile(): readonly Card[] {
    return this.state.destroyedPile;
  }

  resetForNight(deck: readonly Card[], rng: Rng, config?: DeckConfig): void {
    this.state = createDeckState(deck, rng, {
      maxHandSize: config?.maxHandSize ?? this.state.maxHandSize,
      drawInterval: config?.drawInterval ?? this.state.drawInterval,
      castCooldown: config?.castCooldown ?? this.state.castCooldownDuration,
    });
    this.lastResult = null;
  }

  getHand(): readonly Card[] {
    return this.state.hand;
  }

  getDrawPileCount(): number {
    return this.state.drawPile.length;
  }

  getDiscardPileCount(): number {
    return this.state.discardPile.length;
  }

  getCastCooldownRemaining(): number {
    return this.state.castCooldownRemaining;
  }

  getDrawProgress(): number {
    const raw = (this.state.drawInterval - this.state.drawTimer) / this.state.drawInterval;
    if (raw <= 0) {
      return 0;
    }
    if (raw >= 1) {
      return 1 - 1e-9;
    }
    return raw;
  }

  tick(
    dt: number,
    drawSpeed: number,
    handLimit: number,
    rng: Rng,
  ): { drawn?: Card; burnedOut?: Card } {
    const res = stepDeckTimers(this.state, dt, rng, drawSpeed, handLimit);
    this.state = res.state;

    const drawn =
      res.drawnCards.length > 0 ? res.drawnCards[res.drawnCards.length - 1] : undefined;
    const burnedOut =
      res.burnedCards.length > 0
        ? res.burnedCards[res.burnedCards.length - 1]!.card
        : undefined;

    return {
      ...(drawn ? { drawn } : {}),
      ...(burnedOut ? { burnedOut } : {}),
    };
  }

  drawCards(
    count: number,
    handLimit: number,
    rng: Rng,
  ): { drawn: Card[]; burnedOut: Card[] } {
    const res = drawCardsPure(this.state, count, rng, handLimit);
    this.state = res.state;
    return {
      drawn: res.drawnCards.slice(),
      burnedOut: res.burnedCards.map((b) => b.card),
    };
  }

  /**
   * 纯预览本次选牌的牌型与预估计分明细（供底部手牌 UI 实时展示与计分沙盒使用）。
   * - 完全无副作用：不修改手牌、牌堆、冷却或 lastResult，不消耗真实 RNG，不触发琉璃碎裂。
   * - 处于冷却期时亦可正常预览；仅在选牌索引非法（空、超上限、越界或重复）时返回 null。
   */
  preview(indices: readonly number[], ctx: CardCastContext): ScoringResult | null {
    return this.evaluateAndScoreSelection(indices, ctx, PREVIEW_NO_SHATTER_RNG);
  }

  cast(
    indices: readonly number[],
    ctx: CardCastContext,
    rng: Rng,
  ): ScoreBreakdown | null {
    if (this.state.castCooldownRemaining > 0) {
      return null;
    }

    const result = this.evaluateAndScoreSelection(indices, ctx, rng);
    if (!result) {
      return null;
    }

    const castCommit = commitCast(
      this.state,
      result.playedCardIds,
      result.shatteredCardIds,
      result.returnedCardIds,
    );
    this.state = castCommit.state;
    this.lastResult = result;

    // 契约约定：cast 不在内部隐式追摸 bonusDrawCount，仅如实回报数量，
    // 由调用方（CombatSim）统一调用 drawCards 并发出 card_drawn 事件，防止重复摸牌。
    return {
      handType: result.handType,
      playedCardIds: result.playedCardIds,
      scoringCardIds: result.scoringCardIds,
      baseChips: result.baseChips,
      baseMult: result.baseMult,
      finalChips: result.finalChips,
      finalMult: result.finalMult,
      finalScore: result.finalScore,
      primaryElement: result.primaryElement,
      fusionType: result.fusionType,
      steps: result.steps,
      retriggerCount: result.retriggerCount,
      shatteredCardIds: result.shatteredCardIds,
      returnedCardIds: result.returnedCardIds,
      bonusDrawCount: result.bonusDrawCount,
      inkDropDelta: result.inkDropDelta,
    };
  }

  private evaluateAndScoreSelection(
    indices: readonly number[],
    ctx: CardCastContext,
    rng: Rng,
  ): ScoringResult | null {
    if (indices.length < 1 || indices.length > MAX_CAST_CARDS) {
      return null;
    }

    const hand = this.state.hand;
    const seen = new Set<number>();
    const playedCards: Card[] = [];

    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i]!;
      if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length || seen.has(idx)) {
        return null;
      }
      seen.add(idx);
      playedCards.push(hand[idx]!);
    }

    const heldCards: Card[] = [];
    for (let i = 0; i < hand.length; i++) {
      if (!seen.has(i)) {
        heldCards.push(hand[i]!);
      }
    }

    const handSizeBeforeCast = ctx.handSizeBeforeCast ?? hand.length;
    const evalOptions = collectHandEvalOptions(ctx.wicks, this.wickCatalog);
    const evaluation = evaluateHand(playedCards, evalOptions);

    const activeDeckCards: Card[] = [
      ...this.state.drawPile,
      ...this.state.hand,
      ...this.state.discardPile,
    ];

    return scoreHand(evaluation, {
      handLevels: ctx.manualLevels,
      handStatsTable: this.handStatsTable,
      wicks: ctx.wicks,
      wickCatalog: this.wickCatalog,
      sectCatalog: this.sectCatalog,
      maxHandSize: this.state.maxHandSize,
      heldCards,
      handSizeBeforeCast,
      totalDeckSize: getActiveDeckSize(this.state),
      deckCards: activeDeckCards,
      cardBonusChips: this.cardBonusChips,
      walkerId: ctx.walkerId,
      inkDrops: ctx.inkDrops,
      burnedThisNight: this.state.burnedCountThisNight,
      frozenTargetCount: ctx.frozenTargetCount,
      nightNumber: ctx.night,
      isBossNight: BOSS_NIGHTS.has(ctx.night),
      rng,
    });
  }
}

export function createCardEngine(options: CardEngineOptions): CardEngine {
  return new CardEngine(options);
}
