import {
  commitCast,
  createDeckState,
  createInitialDeck,
  DEFAULT_CAST_COOLDOWN,
  DeckConfig,
  DeckState,
  drawCards as drawCardsPure,
  drawSpecificElementCards,
  ElementDrawWeights,
  getActiveDeckSize,
  stepDeckTimers,
} from './deck';
import { collectHandEvalOptions, evaluateHand } from './handEvaluator';
import { scoreHand } from './scoring';
import {
  Card,
  CardCastContext,
  CardCombatEventResult,
  CardEnginePort,
  ElementType,
  FusionType,
  HandBaseStats,
  HandType,
  MAX_CAST_CARDS,
  Rng,
  ScoreBreakdown,
  ScoringResult,
  SectDefinition,
  SectType,
  SpellModifiers,
  WalkerId,
  WickDefinition,
  WickEventHook,
  WickState,
  WickTrigger,
} from './types';
import type { SimEvent } from '../contracts';

/** 牌局定稿标准实战开局起手张数（40 张牌库 0 秒对子+率 62.6%，寒江客起手 5+2 霜 = 7 张不爆手） */
export const DEFAULT_OPENING_DRAW_COUNT = 5;

/** 施放公共冷却硬下限（秒）：防止减冷却灯芯叠加出负冷却或零 CD 连发 */
export const MIN_CAST_COOLDOWN = 0.25;

/** 摸牌间隔倍率硬下限：防止摸牌周期塌陷为 0 */
export const MIN_DRAW_INTERVAL_MULT = 0.25;

/** 有效手牌上限硬顶（严格对齐 PLAYER_STAT_BOUNDS.maxHandLimit = 12 与 HandUI 12 键位 1–9, 0, -, =） */
export const MAX_EFFECTIVE_HAND_LIMIT = 12;

/** 有效摸牌速度硬顶（严格对齐 PLAYER_STAT_BOUNDS.maxDrawSpeed = 2.0，连同灯芯 drawIntervalMult 统一封顶） */
export const MAX_EFFECTIVE_DRAW_SPEED = 2.0;

function clampEffectiveHandLimit(baseLimit: number, delta: number): number {
  return Math.min(MAX_EFFECTIVE_HAND_LIMIT, Math.max(1, Math.round(baseLimit + delta)));
}

/** 单次战斗事件内「燃尽/弃牌 -> 抽牌 -> 溢出再燃尽」连锁的最大迭代深度（零递归，硬防死循环） */
export const MAX_COMBAT_EVENT_CASCADE_DEPTH = 3;

/** 同一 tick 内允许由 on_burn 钩子触发补摸/连锁的最大总次数（同步封堵外部事件总线往复循环） */
export const MAX_BURN_DRAW_CASCADES_PER_TICK = 4;

/** 单次事件内「抽牌 -> 触发抽牌」连锁的最大迭代深度（与燃尽连锁共享深度计数，零递归防无限抽牌） */
export const MAX_DRAW_CASCADE_DEPTH = 3;

/** 同一 tick 内允许由 on_draw 钩子触发额外抽牌的最大总次数（防外部 card_drawn 往复循环） */
export const MAX_DRAW_CASCADES_PER_TICK = 4;

/** 单个事件钩子单次 draw_cards 允许的最大摸牌数（防异常配置/Infinity 拖死循环） */
export const MAX_HOOK_DRAW_COUNT = 8;

/** 单次战斗事件内由连锁钩子（on_burn / on_draw）合计允许抽牌的硬上限（防多枚高 count 洪流在单 tick 爆刷数十张） */
export const MAX_CASCADE_CARDS_PER_EVENT = 16;

/** 事件钩子内置冷却（ICD）硬上限（秒）：防止 Infinity 或异常超长配置导致灯芯整夜永久死锁 */
export const MAX_HOOK_COOLDOWN_SEC = 60;

/** 独立 CardEngine 内部“近期冲刺”窗口时长（秒，与 CombatSim RECENT_DASH_WINDOW_TICKS = 180 对齐） */
export const RECENT_DASH_WINDOW_SEC = 3.0;

export interface PassiveRuleModifiers {
  readonly effectiveCastCooldown: number;
  readonly drawIntervalMult: number;
  readonly maxHandSizeDelta: number;
  readonly shopPriceMult: number;
}

export interface CardEngineOptions {
  readonly deck?: readonly Card[];
  readonly rng: Rng;
  readonly config?: DeckConfig;
  readonly walkerId?: WalkerId;
  /** 默认每夜开局起手摸牌数（未传时回退 0 以兼容既有纯引擎单测；实战请显式传入 DEFAULT_OPENING_DRAW_COUNT = 5） */
  readonly openingDrawCount?: number;
  readonly wickCatalog?: Readonly<Record<string, WickDefinition>>;
  readonly sectCatalog?: Readonly<Record<SectType, SectDefinition>>;
  readonly handStatsTable?: Readonly<Record<HandType, HandBaseStats>>;
  /** 全局牌型基础倍率附加值（如每日异象「赤月焚纸」+1，默认 0） */
  readonly allHandBaseMultBonus?: number;
  readonly cardBonusChips?: Readonly<Record<string, number>>;
  /** 可选自定义事件连锁深度上限（硬钳位在 [0, MAX_COMBAT_EVENT_CASCADE_DEPTH]，默认 3） */
  readonly maxCascadeDepth?: number;
  /** 可选：第一夜新玩家教学定向起手牌 ID 序列（仅在第 1 夜生效，第 2 夜起自动恢复正常随机洗牌） */
  readonly night1TutorialOpeningCardIds?: readonly string[];
}

export interface ResetForNightOptions {
  readonly deck?: readonly Card[];
  readonly config?: DeckConfig;
  readonly handLimit?: number;
  /** 可选覆盖本夜开局起手摸牌数（未传则回退 CardEngineOptions.openingDrawCount ?? 0） */
  readonly openingDrawCount?: number;
  /** 可选覆盖第 1 夜教学定向起手牌 ID 序列（仅在 night === 1 时生效） */
  readonly night1TutorialOpeningCardIds?: readonly string[];
}

export interface ResetForNightResult {
  drawn: Card[];
}

export interface CardTickResult {
  drawn?: Card;
  burnedOut?: Card;
  /** 本次 tick 按抽牌序抽出的全部符牌（仅当 >= 1 张时返回，0 摸帧零分配；防大 dt 多摸漏发 on_draw 连锁） */
  readonly drawnCards?: readonly Card[];
  /** 本次 tick 按 FIFO 燃尽的全部最旧符牌（仅当 >= 1 张时返回，0 燃帧零分配；防上限收缩多燃漏发 on_burn 连锁） */
  readonly burnedOutCards?: readonly Card[];
}

export interface CardCombatEventReaction extends CardCombatEventResult {
  /** 扩展字段：事件结算后的灯芯不可变新状态快照（绝不修改调用方传入数组） */
  readonly updatedWickStacks: readonly WickState[];
  readonly inkDelta: number;
  /** 本次事件内连锁抽牌实际抵达的最大深度（0 表示未发生连锁抽牌，<= maxCascadeDepth） */
  readonly cascadeDepthReached: number;
  /** 本次事件内是否存在连锁抽牌因深度上限、单卡周期锁、同 tick 配额或单事件总抽牌封顶而被截断 */
  readonly cascadeTruncated: boolean;
}

export type CardCastBreakdown = ScoreBreakdown & {
  readonly spellModifiers: SpellModifiers;
};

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
 * 聚合所有已装备灯芯的被动 `ruleModifiers`：
 * - `effectiveCastCooldown = Math.max(0.25, baseCooldown + sum(castCooldownDelta))`
 * - `drawIntervalMult = Math.max(0.25, prod(drawIntervalMult))`
 * - `maxHandSizeDelta = sum(maxHandSizeDelta)`
 * - `shopPriceMult = prod(shopPriceMult)`
 */
export function collectPassiveRuleModifiers(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
  baseCastCooldown = DEFAULT_CAST_COOLDOWN,
): PassiveRuleModifiers {
  let castCooldownDelta = 0;
  let drawIntervalMult = 1;
  let maxHandSizeDelta = 0;
  let shopPriceMult = 1;

  for (let i = 0; i < wicks.length; i++) {
    const mod = wickCatalog[wicks[i]!.id]?.ruleModifiers;
    if (!mod) continue;
    if (mod.castCooldownDelta !== undefined && Number.isFinite(mod.castCooldownDelta)) {
      castCooldownDelta += mod.castCooldownDelta;
    }
    if (mod.drawIntervalMult !== undefined && Number.isFinite(mod.drawIntervalMult) && mod.drawIntervalMult > 0) {
      drawIntervalMult *= mod.drawIntervalMult;
    }
    if (mod.maxHandSizeDelta !== undefined && Number.isFinite(mod.maxHandSizeDelta)) {
      maxHandSizeDelta += Math.trunc(mod.maxHandSizeDelta);
    }
    if (mod.shopPriceMult !== undefined && Number.isFinite(mod.shopPriceMult) && mod.shopPriceMult > 0) {
      shopPriceMult *= mod.shopPriceMult;
    }
  }

  return {
    effectiveCastCooldown: Math.max(
      MIN_CAST_COOLDOWN,
      Number((baseCastCooldown + castCooldownDelta).toFixed(4)),
    ),
    drawIntervalMult: Math.max(MIN_DRAW_INTERVAL_MULT, Number(drawIntervalMult.toFixed(4))),
    maxHandSizeDelta,
    shopPriceMult: Number(shopPriceMult.toFixed(4)),
  };
}

function resolveWalkerDrawWeights(walkerId: WalkerId): ElementDrawWeights | undefined {
  if (walkerId === 'faceless_actor') {
    return { shadow: 2 };
  }
  return undefined;
}

/** 获取某灯芯在指定事件上的钩子列表（优先数据驱动 catalog，未注册时兜底支持 M1 原型灯芯 ID） */
function resolveEventHooksForWick(
  wickId: string,
  eventName: WickEventHook['event'],
  wickCatalog: Readonly<Record<string, WickDefinition>>,
): readonly WickEventHook[] {
  const def = wickCatalog[wickId];
  if (def?.eventHooks) {
    return def.eventHooks.filter((h) => h.event === eventName);
  }
  if (eventName === 'on_dash' && wickId === 'wick_night_walker') {
    return [{ event: 'on_dash', effect: 'draw_cards', params: { count: 1 } }];
  }
  if (eventName === 'on_kill' && (wickId === 'wick_gleaner' || wickId === 'wick_scavenger')) {
    return [{ event: 'on_kill', effect: 'gain_stack_every_n', params: { every: 40, stacks: 1 } }];
  }
  if (eventName === 'on_chain' && wickId === 'wick_coil_lantern') {
    return [{ event: 'on_chain', effect: 'gain_stack_every_n', params: { every: 10, stacks: 1 } }];
  }
  if (eventName === 'on_crit' && wickId === 'wick_shadow_follow') {
    return [
      {
        event: 'on_crit',
        effect: 'return_element_card_to_hand',
        params: {
          element: 'shadow',
          chance: 0.35,
          spellOnly: true,
          cooldownSec: 2.5,
          maxAttemptsPerTick: 1,
        },
      },
    ];
  }
  return [];
}

function toPositiveInt(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  return Math.max(1, Math.floor(num));
}

function fusionContainsElement(fusion: FusionType, element: ElementType): boolean {
  switch (fusion) {
    case 'ember_frost':
      return element === 'ember' || element === 'frost';
    case 'ember_thunder':
      return element === 'ember' || element === 'thunder';
    case 'ember_shadow':
      return element === 'ember' || element === 'shadow';
    case 'frost_thunder':
      return element === 'frost' || element === 'thunder';
    case 'frost_shadow':
      return element === 'frost' || element === 'shadow';
    case 'thunder_shadow':
      return element === 'thunder' || element === 'shadow';
  }
}

function toClampedHookDrawCount(value: unknown, fallback = 1): number {
  if (value === undefined) {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return 0;
  }
  return Math.min(MAX_HOOK_DRAW_COUNT, Math.max(0, Math.floor(num)));
}

function toClampedHookCooldownSec(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  const num = Number(value);
  if (Number.isFinite(num)) {
    return Math.min(MAX_HOOK_COOLDOWN_SEC, Math.max(0, num));
  }
  if (num === Number.POSITIVE_INFINITY) {
    return MAX_HOOK_COOLDOWN_SEC;
  }
  if (num === Number.NEGATIVE_INFINITY) {
    return 0;
  }
  // 显式配置了冷却但为 NaN 时采取闭环 fail-closed（1s 有限冷却），既不取消冷却也不永久死锁
  return 1;
}

function toClampedHookChance(value: unknown, fallback = 0.35): number {
  if (value === undefined) {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return 0;
  }
  return Math.max(0, Math.min(1, num));
}

function toClampedHookTickCap(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    // 显式配置了同 tick 限流但为 NaN / ±Infinity 时闭环 fail-closed 压至 1，杜绝 AOE 穿防
    return 1;
  }
  return Math.max(0, Math.floor(num));
}

function extractWickIdFromHookKey(key: string): string | null {
  const firstColon = key.indexOf(':');
  if (firstColon === -1) {
    return null;
  }
  const afterFirst = key.slice(firstColon + 1);
  const nextColon = afterFirst.indexOf(':');
  const segment = nextColon === -1 ? afterFirst : afterFirst.slice(0, nextColon);
  const hashIdx = segment.indexOf('#');
  const wickId = hashIdx === -1 ? segment : segment.slice(0, hashIdx);
  return wickId.length > 0 ? wickId : null;
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnvMixInt32(hash: number, value: number): number {
  const v = Number.isFinite(value) ? value | 0 : 0;
  return Math.imul((hash ^ v) >>> 0, FNV_PRIME) >>> 0;
}

function fnvMixString(hash: number, text: string): number {
  let h = fnvMixInt32(hash, text.length);
  for (let i = 0; i < text.length; i++) {
    h = fnvMixInt32(h, text.charCodeAt(i));
  }
  return h;
}

function fnvMixMicros(hash: number, seconds: number): number {
  const safe = Number.isFinite(seconds) ? seconds : 0;
  let h = fnvMixInt32(hash, safe > 0 ? 1 : 0);
  h = fnvMixInt32(h, safe > 1e-6 ? 1 : 0);
  return fnvMixInt32(h, Math.round(safe * 1_000_000));
}

function fnvMixNullableTick(hash: number, tick: number | null): number {
  if (tick === null) {
    return fnvMixInt32(hash, 0);
  }
  const safe = Number.isFinite(tick) ? Math.trunc(tick) : 0;
  const low = safe | 0;
  const high = Math.floor(safe / 0x100000000) | 0;
  let h = fnvMixInt32(hash, 1);
  h = fnvMixInt32(h, high);
  return fnvMixInt32(h, low);
}

function fnvMixCardPile(hash: number, pile: readonly Card[]): number {
  let h = fnvMixInt32(hash, pile.length);
  for (let i = 0; i < pile.length; i++) {
    const c = pile[i]!;
    h = fnvMixString(h, c.id);
    h = fnvMixString(h, c.element);
    h = fnvMixInt32(h, c.rank);
    h = fnvMixString(h, c.seal);
  }
  return h;
}

/**
 * `contracts.CardEnginePort` 的纯确定性实现（含 M1 战斗闭环 `resetForNight`、`onCombatEvent` 与 `preview`）。
 */
export class CardEngine implements CardEnginePort {
  private state: DeckState;
  private baseMaxHandSize: number;
  private readonly baseCastCooldown: number;
  private readonly defaultOpeningDrawCount: number;
  private readonly wickCatalog: Readonly<Record<string, WickDefinition>>;
  private readonly sectCatalog?: Readonly<Record<SectType, SectDefinition>>;
  private readonly handStatsTable?: Readonly<Record<HandType, HandBaseStats>>;
  private readonly allHandBaseMultBonus: number;
  private readonly cardBonusChips?: Readonly<Record<string, number>>;
  private readonly maxCascadeDepth: number;
  private lastResult: ScoringResult | null = null;

  private currentWalkerId: WalkerId;
  private currentNight = 1;
  private dashesRecently = 0;
  private dashExpiryTimers: number[] = [];
  private thunderChainsContext = 0;
  private equippedWicks: WickState[] = [];
  private passiveMods: PassiveRuleModifiers;
  /** 每个灯芯事件计数器的累计进度（例如拾遗每 40 杀、无面每 12 次法术暴击） */
  private readonly hookCounters = new Map<string, number>();
  /** 事件钩子内置冷却（ICD，按 tick(dt) 确定性递减，防止高频/AOE 暴击刷爆） */
  private readonly hookCooldowns = new Map<string, number>();
  /** 同一 tick 内钩子判定/累计次数配额（防止单发 AOE 命中数十怪连掷骰子或单发叠满层） */
  private readonly hookTickCounts = new Map<string, { tick: number; count: number }>();
  /** 同 tick 内部冲刺/连锁溢出燃尽去重计数表（按 cardId 引用计数，防小牌库同 tick 循环燃尽同一张牌时双计或漏计） */
  private lastInternalBurnTick: number | null = null;
  private readonly internalBurnedCardCounts = new Map<string, number>();
  /** 同步调用栈重入守卫（防监听回调/外部事件总线递归重入 onCombatEvent 覆盖灯芯或死循环） */
  private activeEventDepth = 0;
  /** 同 tick 弃牌/燃尽触发补摸连锁配额与单卡周期锁（防“燃尽 -> 抽牌 -> 溢出再燃尽”循环自燃） */
  private lastBurnCascadeTick: number | null = null;
  private burnDrawCascadesThisTick = 0;
  private readonly burnDrawCardIdsThisTick = new Set<string>();
  /** 当前已装备灯芯是否含 on_draw 钩子（用于 60Hz card_drawn 零分配快路径） */
  private hasEquippedOnDrawHook = false;
  /** 同 tick 内部抽牌去重计数表与 on_draw 连锁配额/单卡周期锁（防“抽牌 -> 抽牌”及外部转发循环） */
  private lastInternalDrawTick: number | null = null;
  private readonly internalDrawnCardCounts = new Map<string, number>();
  private lastDrawCascadeTick: number | null = null;
  private drawCascadesThisTick = 0;
  private readonly drawCascadeCardIdsThisTick = new Set<string>();
  /** 构造时预设的第一夜教学起手牌序，在首次 startNight(1) 消费后即清零，第 2 夜起绝不复用 */
  private pendingNight1TutorialCardIds: readonly string[] | null = null;

  constructor(options: CardEngineOptions) {
    const initialDeck = options.deck ?? createInitialDeck();
    const initialTutorialIds =
      options.night1TutorialOpeningCardIds && options.night1TutorialOpeningCardIds.length > 0
        ? options.night1TutorialOpeningCardIds.slice()
        : null;
    this.pendingNight1TutorialCardIds = initialTutorialIds;
    const initialConfig: DeckConfig | undefined =
      initialTutorialIds && !options.config?.pinnedTopCardIds
        ? { ...options.config, pinnedTopCardIds: initialTutorialIds }
        : options.config;
    this.state = createDeckState(initialDeck, options.rng, initialConfig);
    this.baseMaxHandSize = this.state.maxHandSize;
    this.baseCastCooldown = this.state.castCooldownDuration;
    this.defaultOpeningDrawCount =
      options.openingDrawCount !== undefined && Number.isFinite(options.openingDrawCount)
        ? Math.max(0, Math.floor(options.openingDrawCount))
        : 0;
    this.currentWalkerId = options.walkerId ?? 'lantern_bearer';
    this.wickCatalog = options.wickCatalog ?? {};
    this.sectCatalog = options.sectCatalog;
    this.handStatsTable = options.handStatsTable;
    this.allHandBaseMultBonus =
      options.allHandBaseMultBonus !== undefined && Number.isFinite(options.allHandBaseMultBonus)
        ? Math.max(0, Math.floor(options.allHandBaseMultBonus))
        : 0;
    this.cardBonusChips = options.cardBonusChips;
    this.maxCascadeDepth =
      options.maxCascadeDepth !== undefined && Number.isFinite(options.maxCascadeDepth)
        ? Math.max(0, Math.min(MAX_COMBAT_EVENT_CASCADE_DEPTH, Math.floor(options.maxCascadeDepth)))
        : MAX_COMBAT_EVENT_CASCADE_DEPTH;
    this.passiveMods = {
      effectiveCastCooldown: Math.max(MIN_CAST_COOLDOWN, this.baseCastCooldown),
      drawIntervalMult: 1,
      maxHandSizeDelta: 0,
      shopPriceMult: 1,
    };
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

  /**
   * 纯只读 32 位无符号 FNV-1a 确定性状态哈希（零副作用），
   * 覆盖四牌堆（含 `destroyedPile`）、`burnedCountThisNight`、计时器、冲刺窗口、
   * 钩子计数器（`hookCounters`）/ 内置冷却（`hookCooldowns`）/ 同 tick 配额（`hookTickCounts`）及连锁去重状态，
   * 供 `CombatSim.getStateHash()` 直接混入以补齐牌局侧回放校验盲区。
   */
  getDeterminismHash(): number {
    let h = FNV_OFFSET_BASIS;
    const st = this.state;

    h = fnvMixInt32(h, this.currentNight);
    h = fnvMixString(h, this.currentWalkerId);
    h = fnvMixInt32(h, this.baseMaxHandSize);
    h = fnvMixInt32(h, st.maxHandSize);
    h = fnvMixMicros(h, st.drawInterval);
    h = fnvMixMicros(h, st.drawTimer);
    h = fnvMixMicros(h, st.castCooldownDuration);
    h = fnvMixMicros(h, st.castCooldownRemaining);
    h = fnvMixInt32(h, st.burnedCountThisNight);
    h = fnvMixInt32(h, st.reshuffleCount);
    if ((st.pinnedDrawCount ?? 0) > 0) {
      h = fnvMixInt32(h, st.pinnedDrawCount!);
    }

    h = fnvMixCardPile(h, st.drawPile);
    h = fnvMixCardPile(h, st.hand);
    h = fnvMixCardPile(h, st.discardPile);
    h = fnvMixCardPile(h, st.destroyedPile);

    const bonusChipKeys = this.cardBonusChips ? Object.keys(this.cardBonusChips).sort() : [];
    h = fnvMixInt32(h, bonusChipKeys.length);
    for (let i = 0; i < bonusChipKeys.length; i++) {
      const key = bonusChipKeys[i]!;
      h = fnvMixString(h, key);
      h = fnvMixInt32(h, Math.round((this.cardBonusChips![key] ?? 0) * 1000));
    }

    h = fnvMixInt32(h, this.dashesRecently);
    h = fnvMixInt32(h, this.dashExpiryTimers.length);
    for (let i = 0; i < this.dashExpiryTimers.length; i++) {
      h = fnvMixMicros(h, this.dashExpiryTimers[i]!);
    }
    h = fnvMixInt32(h, this.thunderChainsContext);
    if (this.allHandBaseMultBonus !== 0) {
      h = fnvMixInt32(h, this.allHandBaseMultBonus);
    }

    h = fnvMixInt32(h, this.equippedWicks.length);
    for (let i = 0; i < this.equippedWicks.length; i++) {
      const w = this.equippedWicks[i]!;
      h = fnvMixString(h, w.id);
      h = fnvMixString(h, w.sect);
      h = fnvMixString(h, w.secondarySect ?? '');
      h = fnvMixInt32(h, w.stacks);
      h = fnvMixInt32(h, w.temporary ? 1 : 0);
    }

    const counterKeys = [...this.hookCounters.keys()].sort();
    h = fnvMixInt32(h, counterKeys.length);
    for (let i = 0; i < counterKeys.length; i++) {
      const key = counterKeys[i]!;
      h = fnvMixString(h, key);
      h = fnvMixInt32(h, this.hookCounters.get(key) ?? 0);
    }

    const cooldownKeys = [...this.hookCooldowns.keys()].sort();
    h = fnvMixInt32(h, cooldownKeys.length);
    for (let i = 0; i < cooldownKeys.length; i++) {
      const key = cooldownKeys[i]!;
      h = fnvMixString(h, key);
      h = fnvMixMicros(h, this.hookCooldowns.get(key) ?? 0);
    }

    const tickKeys = [...this.hookTickCounts.keys()].sort();
    h = fnvMixInt32(h, tickKeys.length);
    for (let i = 0; i < tickKeys.length; i++) {
      const key = tickKeys[i]!;
      const entry = this.hookTickCounts.get(key)!;
      h = fnvMixString(h, key);
      h = fnvMixNullableTick(h, entry.tick);
      h = fnvMixInt32(h, entry.count);
    }

    h = fnvMixNullableTick(h, this.lastInternalBurnTick);
    const internalBurnKeys = [...this.internalBurnedCardCounts.keys()].sort();
    h = fnvMixInt32(h, internalBurnKeys.length);
    for (let i = 0; i < internalBurnKeys.length; i++) {
      const key = internalBurnKeys[i]!;
      h = fnvMixString(h, key);
      h = fnvMixInt32(h, this.internalBurnedCardCounts.get(key) ?? 0);
    }
    h = fnvMixNullableTick(h, this.lastBurnCascadeTick);
    h = fnvMixInt32(h, this.burnDrawCascadesThisTick);
    const burnIds = [...this.burnDrawCardIdsThisTick].sort();
    h = fnvMixInt32(h, burnIds.length);
    for (let i = 0; i < burnIds.length; i++) {
      h = fnvMixString(h, burnIds[i]!);
    }

    h = fnvMixNullableTick(h, this.lastInternalDrawTick);
    const internalDrawKeys = [...this.internalDrawnCardCounts.keys()].sort();
    h = fnvMixInt32(h, internalDrawKeys.length);
    for (let i = 0; i < internalDrawKeys.length; i++) {
      const key = internalDrawKeys[i]!;
      h = fnvMixString(h, key);
      h = fnvMixInt32(h, this.internalDrawnCardCounts.get(key) ?? 0);
    }
    h = fnvMixNullableTick(h, this.lastDrawCascadeTick);
    h = fnvMixInt32(h, this.drawCascadesThisTick);
    const drawIds = [...this.drawCascadeCardIdsThisTick].sort();
    h = fnvMixInt32(h, drawIds.length);
    for (let i = 0; i < drawIds.length; i++) {
      h = fnvMixString(h, drawIds[i]!);
    }

    return h >>> 0;
  }

  getMaxCascadeDepth(): number {
    return this.maxCascadeDepth;
  }

  getPassiveRuleModifiers(): PassiveRuleModifiers {
    return this.passiveMods;
  }

  getDashesRecently(): number {
    return this.dashesRecently;
  }

  getEquippedWicks(): readonly WickState[] {
    return this.equippedWicks;
  }

  /** 设置/同步当前已装备灯芯（复制一份独立快照，绝不变异入参），清理已卸下灯芯计数/冷却/配额残留并刷新被动 ruleModifiers */
  setEquippedWicks(wicks: readonly WickState[]): PassiveRuleModifiers {
    this.equippedWicks = wicks.map((w) => ({ ...w }));
    const activeWickIds = new Set<string>();
    for (let i = 0; i < this.equippedWicks.length; i++) {
      activeWickIds.add(this.equippedWicks[i]!.id);
    }
    for (const key of this.hookCounters.keys()) {
      const wickId = extractWickIdFromHookKey(key);
      if (wickId !== null && !activeWickIds.has(wickId)) {
        this.hookCounters.delete(key);
      }
    }
    for (const key of this.hookCooldowns.keys()) {
      const wickId = extractWickIdFromHookKey(key);
      if (wickId !== null && !activeWickIds.has(wickId)) {
        this.hookCooldowns.delete(key);
      }
    }
    for (const key of this.hookTickCounts.keys()) {
      const wickId = extractWickIdFromHookKey(key);
      if (wickId !== null && !activeWickIds.has(wickId)) {
        this.hookTickCounts.delete(key);
      }
    }
    this.passiveMods = collectPassiveRuleModifiers(
      this.equippedWicks,
      this.wickCatalog,
      this.baseCastCooldown,
    );
    this.hasEquippedOnDrawHook = this.equippedWicks.some(
      (w) => resolveEventHooksForWick(w.id, 'on_draw', this.wickCatalog).length > 0,
    );
    const effectiveHandLimit = clampEffectiveHandLimit(
      this.baseMaxHandSize,
      this.passiveMods.maxHandSizeDelta,
    );
    if (
      this.state.maxHandSize !== effectiveHandLimit ||
      this.state.castCooldownDuration !== this.passiveMods.effectiveCastCooldown
    ) {
      this.state = {
        ...this.state,
        maxHandSize: effectiveHandLimit,
        castCooldownDuration: this.passiveMods.effectiveCastCooldown,
      };
    }
    return this.passiveMods;
  }

  /** `setEquippedWicks` 的别名，保持向后兼容 */
  syncWicks(wicks: readonly WickState[]): PassiveRuleModifiers {
    return this.setEquippedWicks(wicks);
  }

  /**
   * 夜晚开始生命周期钩子（严格对齐 contracts.CardEnginePort.startNight）：
   * - 将存活牌组重洗回抽牌堆、清空手牌与当夜计数器（burnedThisNight / dashesRecently / 冷却）；
   * - 寒江客（frost_wanderer）：每夜开局从抽牌堆定向摸 2 张霜牌入初始手牌；
   * - 无面伶（faceless_actor）：开启常规摸牌影牌权重 ×2。
   */
  startNight(
    night: number,
    walkerId: WalkerId,
    rng: Rng,
    options?: ResetForNightOptions,
  ): ResetForNightResult {
    const safeNight = Number.isFinite(night) ? Math.max(1, Math.floor(night)) : this.currentNight;
    const survivingDeck = options?.deck ?? [
      ...this.state.drawPile,
      ...this.state.hand,
      ...this.state.discardPile,
    ];
    const deckToShuffle = survivingDeck.length > 0 ? survivingDeck : this.state.masterDeck;

    const rawBaseLimit = options?.handLimit ?? options?.config?.maxHandSize;
    const baseLimit =
      rawBaseLimit !== undefined && Number.isFinite(rawBaseLimit)
        ? Math.max(1, Math.floor(rawBaseLimit))
        : this.baseMaxHandSize;
    this.baseMaxHandSize = baseLimit;
    const effectiveLimit = clampEffectiveHandLimit(baseLimit, this.passiveMods.maxHandSizeDelta);
    const night1TutorialIds =
      safeNight === 1
        ? (options?.night1TutorialOpeningCardIds ??
            options?.config?.pinnedTopCardIds ??
            this.pendingNight1TutorialCardIds ??
            undefined)
        : options?.config?.pinnedTopCardIds;
    if (safeNight > 1) {
      this.pendingNight1TutorialCardIds = null;
    }
    this.state = createDeckState(deckToShuffle, rng, {
      maxHandSize: effectiveLimit,
      drawInterval: options?.config?.drawInterval ?? this.state.drawInterval,
      castCooldown: options?.config?.castCooldown ?? this.passiveMods.effectiveCastCooldown,
      ...(night1TutorialIds && night1TutorialIds.length > 0
        ? { pinnedTopCardIds: night1TutorialIds }
        : {}),
    });

    this.currentNight = safeNight;
    this.currentWalkerId = walkerId;
    this.dashesRecently = 0;
    this.dashExpiryTimers = [];
    this.thunderChainsContext = 0;
    this.lastResult = null;
    this.hookCooldowns.clear();
    this.hookTickCounts.clear();
    this.lastInternalBurnTick = null;
    this.internalBurnedCardCounts.clear();
    this.lastBurnCascadeTick = null;
    this.burnDrawCascadesThisTick = 0;
    this.burnDrawCardIdsThisTick.clear();
    this.lastInternalDrawTick = null;
    this.internalDrawnCardCounts.clear();
    this.lastDrawCascadeTick = null;
    this.drawCascadesThisTick = 0;
    this.drawCascadeCardIdsThisTick.clear();

    const rawOpeningDraw = options?.openingDrawCount;
    const openingDrawCount =
      rawOpeningDraw !== undefined && Number.isFinite(rawOpeningDraw)
        ? Math.max(0, Math.floor(rawOpeningDraw))
        : this.defaultOpeningDrawCount;
    const drawn: Card[] = [];

    // 寒江客在手牌上限被压缩（effectiveLimit < openingDrawCount + 2）时预留 2 个霜牌位，
    // 正常上限 >= 7 时与既有 5 + 2 摸牌序及 RNG 流 100% 一致
    const regularOpeningCount =
      walkerId === 'frost_wanderer' && openingDrawCount + 2 > effectiveLimit
        ? Math.min(openingDrawCount, Math.max(0, effectiveLimit - 2))
        : openingDrawCount;

    // N3：支持可选开局起手摸牌（如 5 张，遵循无面伶影牌权重 ×2）
    if (regularOpeningCount > 0) {
      const drawWeights = resolveWalkerDrawWeights(walkerId);
      const opening = drawCardsPure(
        this.state,
        regularOpeningCount,
        rng,
        effectiveLimit,
        drawWeights,
      );
      this.state = opening.state;
      drawn.push(...opening.drawnCards);
    }

    // 寒江客：每夜开局手里额外获得 2 张霜牌
    if (walkerId === 'frost_wanderer') {
      const frostDraw = drawSpecificElementCards(this.state, 'frost', 2, effectiveLimit, rng);
      this.state = frostDraw.state;
      drawn.push(...frostDraw.drawnCards);
    }

    return { drawn };
  }

  /**
   * 切夜重置牌局状态（向后兼容入口）：
   * - `resetForNight(night, walkerId, rng, options?)` -> 委托 `startNight`
   * - `resetForNight(deck, rng, config?)` -> 按指定牌组重置
   */
  resetForNight(
    night: number,
    walkerId: WalkerId,
    rng: Rng,
    options?: ResetForNightOptions,
  ): ResetForNightResult;
  resetForNight(
    deck: readonly Card[],
    rng: Rng,
    config?: DeckConfig,
  ): ResetForNightResult;
  resetForNight(
    nightOrDeck: number | readonly Card[],
    walkerIdOrRng: WalkerId | Rng,
    rngOrConfig?: Rng | DeckConfig,
    options?: ResetForNightOptions,
  ): ResetForNightResult {
    if (Array.isArray(nightOrDeck)) {
      const deck = nightOrDeck as readonly Card[];
      const rng = walkerIdOrRng as Rng;
      const config = rngOrConfig as DeckConfig | undefined;
      const rawBaseLimit = config?.maxHandSize;
      const baseLimit =
        rawBaseLimit !== undefined && Number.isFinite(rawBaseLimit)
          ? Math.max(1, Math.floor(rawBaseLimit))
          : this.baseMaxHandSize;
      this.baseMaxHandSize = baseLimit;
      const effectiveLimit = clampEffectiveHandLimit(baseLimit, this.passiveMods.maxHandSizeDelta);
      this.pendingNight1TutorialCardIds = null;
      this.state = createDeckState(deck, rng, {
        maxHandSize: effectiveLimit,
        drawInterval: config?.drawInterval ?? this.state.drawInterval,
        castCooldown: config?.castCooldown ?? this.passiveMods.effectiveCastCooldown,
        ...(config?.pinnedTopCardIds && config.pinnedTopCardIds.length > 0
          ? { pinnedTopCardIds: config.pinnedTopCardIds }
          : {}),
      });
      this.dashesRecently = 0;
      this.dashExpiryTimers = [];
      this.thunderChainsContext = 0;
      this.lastResult = null;
      this.hookCooldowns.clear();
      this.hookTickCounts.clear();
      this.lastInternalBurnTick = null;
      this.internalBurnedCardCounts.clear();
      this.lastBurnCascadeTick = null;
      this.burnDrawCascadesThisTick = 0;
      this.burnDrawCardIdsThisTick.clear();
      this.lastInternalDrawTick = null;
      this.internalDrawnCardCounts.clear();
      this.lastDrawCascadeTick = null;
      this.drawCascadesThisTick = 0;
      this.drawCascadeCardIdsThisTick.clear();
      return { drawn: [] };
    }

    return this.startNight(
      nightOrDeck as number,
      walkerIdOrRng as WalkerId,
      rngOrConfig as Rng,
      options,
    );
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
  ): CardTickResult {
    if (Number.isFinite(dt) && dt > 0) {
      if (this.hookCooldowns.size > 0) {
        for (const [key, remaining] of this.hookCooldowns.entries()) {
          if (!Number.isFinite(remaining)) {
            this.hookCooldowns.delete(key);
            continue;
          }
          const next = remaining - dt;
          if (next <= 1e-6) {
            this.hookCooldowns.delete(key);
          } else {
            this.hookCooldowns.set(key, next);
          }
        }
      }
      if (this.dashExpiryTimers.length > 0) {
        let write = 0;
        for (let i = 0; i < this.dashExpiryTimers.length; i++) {
          const rem = this.dashExpiryTimers[i]! - dt;
          if (rem > 1e-6) {
            this.dashExpiryTimers[write++] = rem;
          }
        }
        this.dashExpiryTimers.length = write;
        this.dashesRecently = write;
      }
    }

    const safeBaseLimit = Number.isFinite(handLimit)
      ? Math.max(1, Math.floor(handLimit))
      : this.baseMaxHandSize;
    this.baseMaxHandSize = safeBaseLimit;
    const effectiveDrawSpeed = Math.min(
      MAX_EFFECTIVE_DRAW_SPEED,
      drawSpeed / this.passiveMods.drawIntervalMult,
    );
    const effectiveHandLimit = clampEffectiveHandLimit(
      safeBaseLimit,
      this.passiveMods.maxHandSizeDelta,
    );
    const drawWeights = resolveWalkerDrawWeights(this.currentWalkerId);

    const res = stepDeckTimers(
      this.state,
      dt,
      rng,
      effectiveDrawSpeed,
      effectiveHandLimit,
      drawWeights,
    );
    this.state = res.state;

    const drawnCards = res.drawnCards.length > 0 ? res.drawnCards.slice() : undefined;
    const burnedOutCards =
      res.burnedCards.length > 0 ? res.burnedCards.map((b) => b.card) : undefined;
    const drawn = drawnCards ? drawnCards[drawnCards.length - 1] : undefined;
    const burnedOut = burnedOutCards ? burnedOutCards[burnedOutCards.length - 1] : undefined;

    return {
      ...(drawn ? { drawn, drawnCards } : {}),
      ...(burnedOut ? { burnedOut, burnedOutCards } : {}),
    };
  }

  drawCards(
    count: number,
    handLimit: number,
    rng: Rng,
  ): { drawn: Card[]; burnedOut: Card[] } {
    const safeBaseLimit = Number.isFinite(handLimit)
      ? Math.max(1, Math.floor(handLimit))
      : this.baseMaxHandSize;
    this.baseMaxHandSize = safeBaseLimit;
    const effectiveHandLimit = clampEffectiveHandLimit(
      safeBaseLimit,
      this.passiveMods.maxHandSizeDelta,
    );
    const drawWeights = resolveWalkerDrawWeights(this.currentWalkerId);
    const res = drawCardsPure(this.state, count, rng, effectiveHandLimit, drawWeights);
    this.state = res.state;
    return {
      drawn: res.drawnCards.slice(),
      burnedOut: res.burnedCards.map((b) => b.card),
    };
  }

  /**
   * 处理战斗事件闭环（完全对齐 contracts.CardEnginePort.onCombatEvent 3 参签名，可选第 4 参覆盖灯芯列表）：
   * - 3 参调用 `onCombatEvent(event, handLimit, rng)` 自动使用 `setEquippedWicks` / 最近一次 `cast` 记录的灯芯；
   * - 严格确定性、绝不修改调用方传入的 `wicks` 数组或任何 `WickState` 元素。
   */
  onCombatEvent(
    event: SimEvent,
    handLimit: number,
    rng: Rng,
    wicks?: readonly WickState[],
  ): CardCombatEventReaction {
    // 同步重入硬防线：若调用栈内已在处理 onCombatEvent，直接短路返回非变异快照，杜绝递归溢出与外层快照覆盖
    if (this.activeEventDepth > 0) {
      return {
        drawn: [],
        burnedOut: [],
        returnedCardIds: [],
        wickTriggers: [],
        updatedWickStacks: this.equippedWicks,
        inkDelta: 0,
        cascadeDepthReached: 0,
        cascadeTruncated: true,
      };
    }

    const safeBaseLimit = Number.isFinite(handLimit)
      ? Math.max(1, Math.floor(handLimit))
      : this.baseMaxHandSize;
    this.baseMaxHandSize = safeBaseLimit;
    const activeWicks = wicks ?? this.equippedWicks;
    if (wicks !== undefined) {
      this.setEquippedWicks(wicks);
    }

    // 零分配快速短路：非暴击 damage_dealt 或与牌局无钩子的高频战斗事件直接返回，避免无谓克隆整组灯芯
    const hasCardEventHandler =
      event.type === 'player_dashed' ||
      event.type === 'enemy_killed' ||
      event.type === 'card_burned_out' ||
      event.type === 'formation_detonated' ||
      (event.type === 'card_drawn' && this.hasEquippedOnDrawHook) ||
      (event.type === 'damage_dealt' && event.crit === true);
    if (!hasCardEventHandler) {
      return {
        drawn: [],
        burnedOut: [],
        returnedCardIds: [],
        wickTriggers: [],
        updatedWickStacks: this.equippedWicks,
        inkDelta: 0,
        cascadeDepthReached: 0,
        cascadeTruncated: false,
      };
    }

    this.activeEventDepth += 1;
    try {
      // 规整事件 tick：将 NaN / ±Infinity 映射到确定性有限兜底桶，防止 NaN !== NaN 每波清零周期锁/配额或击穿同 tick 去重
      const safeTick = Number.isFinite(event.tick) ? Math.floor(event.tick) : Number.MIN_SAFE_INTEGER;
      const effectiveHandLimit = clampEffectiveHandLimit(
        safeBaseLimit,
        this.passiveMods.maxHandSizeDelta,
      );
      const drawWeights = resolveWalkerDrawWeights(this.currentWalkerId);

      const nextWicks: WickState[] = activeWicks.map((w) => ({ ...w }));
      const drawn: Card[] = [];
      const burnedOut: Card[] = [];
      const returnedCardIds: string[] = [];
      const wickTriggers: { wickId: string; trigger: WickTrigger }[] = [];
      let inkDelta = 0;
      let cascadeDepthReached = 0;
      let cascadeTruncated = false;
      let cascadeCardsDrawnInEvent = 0;
      const effectiveBurnDepthLimit = Math.min(this.maxCascadeDepth, MAX_COMBAT_EVENT_CASCADE_DEPTH);
      const effectiveDrawDepthLimit = Math.min(this.maxCascadeDepth, MAX_DRAW_CASCADE_DEPTH);

      const recordInternalBurns = (cards: readonly Card[]): void => {
        if (cards.length === 0) return;
        if (safeTick !== this.lastInternalBurnTick) {
          this.internalBurnedCardCounts.clear();
          this.lastInternalBurnTick = safeTick;
        }
        for (let j = 0; j < cards.length; j++) {
          const id = cards[j]!.id;
          this.internalBurnedCardCounts.set(id, (this.internalBurnedCardCounts.get(id) ?? 0) + 1);
        }
      };

      const recordInternalDraws = (cards: readonly Card[]): void => {
        if (cards.length === 0) return;
        if (safeTick !== this.lastInternalDrawTick) {
          this.internalDrawnCardCounts.clear();
          this.lastInternalDrawTick = safeTick;
        }
        for (let j = 0; j < cards.length; j++) {
          const id = cards[j]!.id;
          this.internalDrawnCardCounts.set(id, (this.internalDrawnCardCounts.get(id) ?? 0) + 1);
        }
      };

      // 统一迭代式有界连锁结算器（零调用栈递归，覆盖 on_burn 与 on_draw 以及 draw<->burn 互锁）：
      // 1) 单卡每 tick 最多触发一次同类抽牌连锁（周期锁，阻断小牌库循环并标记 cascadeTruncated）；
      // 2) 深度共享递增且分别受 MAX_COMBAT_EVENT_CASCADE_DEPTH / MAX_DRAW_CASCADE_DEPTH 封顶；
      // 3) 同 tick 总次数受 MAX_BURN_DRAW_CASCADES_PER_TICK / MAX_DRAW_CASCADES_PER_TICK 封顶；
      // 4) 所有连锁产生的抽牌与溢出燃尽均写入引用计数去重表，防外部转发重复结算。
      const resolveCardCascades = (
        initialDrawn: readonly Card[],
        initialBurned: readonly Card[],
      ): void => {
        let drawnWave: readonly Card[] = this.hasEquippedOnDrawHook ? initialDrawn : [];
        let burnedWave: readonly Card[] = initialBurned;
        if (drawnWave.length === 0 && burnedWave.length === 0) return;

        let cascadeDepth = 0;

        while (drawnWave.length > 0 || burnedWave.length > 0) {
          const nextDrawn: Card[] = [];
          const nextBurned: Card[] = [];

          if (burnedWave.length > 0) {
            if (safeTick !== this.lastBurnCascadeTick) {
              this.lastBurnCascadeTick = safeTick;
              this.burnDrawCascadesThisTick = 0;
              this.burnDrawCardIdsThisTick.clear();
            }
            const waveCount = burnedWave.length;

            for (let i = 0; i < nextWicks.length; i++) {
              const wick = nextWicks[i]!;
              const hooks = resolveEventHooksForWick(wick.id, 'on_burn', this.wickCatalog);
              if (hooks.length === 0) continue;

              let addedStacks = 0;
              let addedInk = 0;
              let drewCardsInWave = false;

              for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
                const hook = hooks[hIdx]!;
                if (hook.effect === 'gain_stack') {
                  const perBurn = Number(hook.params?.stacks ?? 1);
                  const gain = Number.isFinite(perBurn) && perBurn > 0 ? perBurn * waveCount : 0;
                  if (gain > 0) {
                    addedStacks += gain;
                  }
                } else if (hook.effect === 'gain_ink') {
                  const perBurn = Number(hook.params?.amount ?? 0);
                  const gain =
                    Number.isFinite(perBurn) && perBurn > 0 ? Math.floor(perBurn) * waveCount : 0;
                  if (gain > 0) {
                    addedInk += gain;
                  }
                } else if (hook.effect === 'draw_cards') {
                  const drawCount = toClampedHookDrawCount(hook.params?.count, 1);
                  if (drawCount <= 0) continue;
                  for (let bIdx = 0; bIdx < burnedWave.length; bIdx++) {
                    const burnedCard = burnedWave[bIdx]!;
                    if (this.state.drawPile.length + this.state.discardPile.length === 0) {
                      continue;
                    }
                    const burnLockKey = `${i}:${hIdx}:${burnedCard.id}`;
                    if (this.burnDrawCardIdsThisTick.has(burnLockKey)) {
                      cascadeTruncated = true;
                      continue;
                    }
                    const remainingCardBudget = MAX_CASCADE_CARDS_PER_EVENT - cascadeCardsDrawnInEvent;
                    if (
                      cascadeDepth >= effectiveBurnDepthLimit ||
                      this.burnDrawCascadesThisTick >= MAX_BURN_DRAW_CASCADES_PER_TICK ||
                      remainingCardBudget <= 0
                    ) {
                      cascadeTruncated = true;
                      continue;
                    }
                    const effectiveDrawCount = Math.min(drawCount, remainingCardBudget);
                    if (effectiveDrawCount < drawCount) {
                      cascadeTruncated = true;
                    }
                    const res = drawCardsPure(
                      this.state,
                      effectiveDrawCount,
                      rng,
                      effectiveHandLimit,
                      drawWeights,
                    );
                    this.state = res.state;
                    if (res.drawnCards.length > 0) {
                      this.burnDrawCardIdsThisTick.add(burnLockKey);
                      this.burnDrawCascadesThisTick += 1;
                      cascadeCardsDrawnInEvent += res.drawnCards.length;
                      if (cascadeDepth + 1 > cascadeDepthReached) {
                        cascadeDepthReached = cascadeDepth + 1;
                      }
                      drawn.push(...res.drawnCards);
                      if (this.hasEquippedOnDrawHook) {
                        recordInternalDraws(res.drawnCards);
                        nextDrawn.push(...res.drawnCards);
                      }
                      drewCardsInWave = true;
                    }
                    if (res.burnedCards.length > 0) {
                      const cascadeBurned = res.burnedCards.map((b) => b.card);
                      burnedOut.push(...cascadeBurned);
                      recordInternalBurns(cascadeBurned);
                      nextBurned.push(...cascadeBurned);
                    }
                  }
                }
              }

              if (addedStacks > 0) {
                nextWicks[i] = { ...wick, stacks: wick.stacks + addedStacks };
              }
              if (addedInk > 0) {
                inkDelta += addedInk;
              }
              if (addedStacks > 0 || addedInk > 0 || drewCardsInWave) {
                wickTriggers.push({ wickId: wick.id, trigger: 'on_burnout' });
              }
            }
          }

          if (this.hasEquippedOnDrawHook && drawnWave.length > 0) {
            if (safeTick !== this.lastDrawCascadeTick) {
              this.lastDrawCascadeTick = safeTick;
              this.drawCascadesThisTick = 0;
              this.drawCascadeCardIdsThisTick.clear();
            }

            for (let i = 0; i < nextWicks.length; i++) {
              const wick = nextWicks[i]!;
              const hooks = resolveEventHooksForWick(wick.id, 'on_draw', this.wickCatalog);
              if (hooks.length === 0) continue;

              let addedStacks = 0;
              let addedInk = 0;
              let drewCardsInWave = false;

              for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
                const hook = hooks[hIdx]!;
                const filterElement = hook.params?.element as ElementType | undefined;
                if (hook.effect === 'gain_stack') {
                  const perDraw = Number(hook.params?.stacks ?? 1);
                  const matched = filterElement
                    ? drawnWave.filter((c) => c.element === filterElement).length
                    : drawnWave.length;
                  const gain = Number.isFinite(perDraw) && perDraw > 0 ? perDraw * matched : 0;
                  if (gain > 0) {
                    addedStacks += gain;
                  }
                } else if (hook.effect === 'gain_ink') {
                  const perDraw = Number(hook.params?.amount ?? 0);
                  const matched = filterElement
                    ? drawnWave.filter((c) => c.element === filterElement).length
                    : drawnWave.length;
                  const gain =
                    Number.isFinite(perDraw) && perDraw > 0 ? Math.floor(perDraw) * matched : 0;
                  if (gain > 0) {
                    addedInk += gain;
                  }
                } else if (hook.effect === 'draw_cards') {
                  const drawCount = toClampedHookDrawCount(hook.params?.count, 1);
                  if (drawCount <= 0) continue;
                  for (let dIdx = 0; dIdx < drawnWave.length; dIdx++) {
                    const drawnCard = drawnWave[dIdx]!;
                    if (filterElement && drawnCard.element !== filterElement) {
                      continue;
                    }
                    if (this.state.drawPile.length + this.state.discardPile.length === 0) {
                      continue;
                    }
                    const drawLockKey = `${i}:${hIdx}:${drawnCard.id}`;
                    if (this.drawCascadeCardIdsThisTick.has(drawLockKey)) {
                      cascadeTruncated = true;
                      continue;
                    }
                    const remainingCardBudget = MAX_CASCADE_CARDS_PER_EVENT - cascadeCardsDrawnInEvent;
                    if (
                      cascadeDepth >= effectiveDrawDepthLimit ||
                      this.drawCascadesThisTick >= MAX_DRAW_CASCADES_PER_TICK ||
                      remainingCardBudget <= 0
                    ) {
                      cascadeTruncated = true;
                      continue;
                    }
                    const effectiveDrawCount = Math.min(drawCount, remainingCardBudget);
                    if (effectiveDrawCount < drawCount) {
                      cascadeTruncated = true;
                    }
                    const res = drawCardsPure(
                      this.state,
                      effectiveDrawCount,
                      rng,
                      effectiveHandLimit,
                      drawWeights,
                    );
                    this.state = res.state;
                    if (res.drawnCards.length > 0) {
                      this.drawCascadeCardIdsThisTick.add(drawLockKey);
                      this.drawCascadesThisTick += 1;
                      cascadeCardsDrawnInEvent += res.drawnCards.length;
                      if (cascadeDepth + 1 > cascadeDepthReached) {
                        cascadeDepthReached = cascadeDepth + 1;
                      }
                      drawn.push(...res.drawnCards);
                      recordInternalDraws(res.drawnCards);
                      nextDrawn.push(...res.drawnCards);
                      drewCardsInWave = true;
                    }
                    if (res.burnedCards.length > 0) {
                      const cascadeBurned = res.burnedCards.map((b) => b.card);
                      burnedOut.push(...cascadeBurned);
                      recordInternalBurns(cascadeBurned);
                      nextBurned.push(...cascadeBurned);
                    }
                  }
                }
              }

              if (addedStacks > 0) {
                nextWicks[i] = { ...wick, stacks: wick.stacks + addedStacks };
              }
              if (addedInk > 0) {
                inkDelta += addedInk;
              }
              if (addedStacks > 0 || addedInk > 0 || drewCardsInWave) {
                wickTriggers.push({ wickId: wick.id, trigger: 'passive' });
              }
            }
          }

          drawnWave = nextDrawn;
          burnedWave = nextBurned;
          cascadeDepth += 1;
        }
      };

      switch (event.type) {
        case 'player_dashed': {
          this.dashExpiryTimers.push(RECENT_DASH_WINDOW_SEC);
          this.dashesRecently = this.dashExpiryTimers.length;
          // 先顺序完成所有 on_dash 抽牌，再统一合流进单次深度受限的 resolveCardCascades，避免每槽重启 depth=0 或交错触发
          const dashDrawn: Card[] = [];
          const dashBurned: Card[] = [];
          for (let i = 0; i < nextWicks.length; i++) {
            const wick = nextWicks[i]!;
            const hooks = resolveEventHooksForWick(wick.id, 'on_dash', this.wickCatalog);
            for (const hook of hooks) {
              if (hook.effect === 'draw_cards') {
                const count = toClampedHookDrawCount(hook.params?.count, 1);
                if (count > 0) {
                  const res = drawCardsPure(
                    this.state,
                    count,
                    rng,
                    effectiveHandLimit,
                    drawWeights,
                  );
                  this.state = res.state;
                  drawn.push(...res.drawnCards);
                  const newlyBurned = res.burnedCards.map((b) => b.card);
                  burnedOut.push(...newlyBurned);
                  // 仅当确实摸到牌时派发 on_dash 触发，防止空抽牌堆+空弃牌堆防死锁静默跳过时发幽灵灯芯脉冲
                  if (res.drawnCards.length > 0) {
                    wickTriggers.push({ wickId: wick.id, trigger: 'on_dash' });
                    if (this.hasEquippedOnDrawHook) {
                      recordInternalDraws(res.drawnCards);
                      dashDrawn.push(...res.drawnCards);
                    }
                  }
                  if (newlyBurned.length > 0) {
                    recordInternalBurns(newlyBurned);
                    dashBurned.push(...newlyBurned);
                  }
                }
              }
            }
          }
          if (dashBurned.length > 0 || (this.hasEquippedOnDrawHook && dashDrawn.length > 0)) {
            resolveCardCascades(this.hasEquippedOnDrawHook ? dashDrawn : [], dashBurned);
          }
          break;
        }

      case 'enemy_killed': {
        // 同 ID 灯芯在单次击杀事件内仅推进一次计数器，防止同 ID 多枚共享计数翻倍刷层
        const addedStacksByWickId = new Map<string, number>();
        for (let i = 0; i < nextWicks.length; i++) {
          const wick = nextWicks[i]!;
          let addedStacks = addedStacksByWickId.get(wick.id);
          if (addedStacks === undefined) {
            const hooks = resolveEventHooksForWick(wick.id, 'on_kill', this.wickCatalog);
            addedStacks = 0;
            for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
              const hook = hooks[hIdx]!;
              if (hook.effect === 'gain_stack_every_n') {
                const every = toPositiveInt(hook.params?.every, 40);
                const gain = toPositiveInt(hook.params?.stacks, 1);
                const counterKey = hIdx === 0 ? `kill:${wick.id}` : `kill:${wick.id}#${hIdx}`;
                const nextCount = (this.hookCounters.get(counterKey) ?? 0) + 1;
                if (nextCount >= every) {
                  const triggers = Math.floor(nextCount / every);
                  this.hookCounters.set(counterKey, nextCount % every);
                  addedStacks += triggers * gain;
                } else {
                  this.hookCounters.set(counterKey, nextCount);
                }
              }
            }
            addedStacksByWickId.set(wick.id, addedStacks);
          }
          if (addedStacks > 0) {
            nextWicks[i] = { ...wick, stacks: wick.stacks + addedStacks };
            wickTriggers.push({ wickId: wick.id, trigger: 'on_kill' });
          }
        }
        break;
      }

      case 'damage_dealt': {
        if (!event.crit) {
          break;
        }
        // 同 ID 暴击成长灯芯在单次暴击事件内仅推进一次计数与同 tick 配额，杜绝同 ID 多枚共享翻倍刷层
        const critAddedStacksByWickId = new Map<string, number>();
        for (let i = 0; i < nextWicks.length; i++) {
          const wick = nextWicks[i]!;
          const hooks = resolveEventHooksForWick(wick.id, 'on_crit', this.wickCatalog);
          let hasGainStackHook = false;
          for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
            const hook = hooks[hIdx]!;
            if (hook.effect === 'return_element_card_to_hand') {
              // P0：严守 spellOnly 门禁，杜绝高频武器普攻暴击无限捞牌
              const spellOnly = Boolean(hook.params?.spellOnly);
              if (spellOnly && event.isSpell !== true) {
                continue;
              }
              const cooldownSec = toClampedHookCooldownSec(hook.params?.cooldownSec);
              const cdKey =
                hIdx === 0
                  ? `on_crit:${wick.id}:${hook.effect}`
                  : `on_crit:${wick.id}:${hook.effect}#${hIdx}`;
              if (cooldownSec > 0 && (this.hookCooldowns.get(cdKey) ?? 0) > 1e-6) {
                continue;
              }
              const targetElement = (hook.params?.element as ElementType | undefined) ?? 'shadow';
              const chance = toClampedHookChance(hook.params?.chance, 0.35);
              if (chance <= 0 || this.state.hand.length >= effectiveHandLimit) {
                continue;
              }
              // N2：优先从弃牌堆捞回匹配元素牌，若弃牌堆无匹配则回退检索抽牌堆
              const discardMatches: number[] = [];
              for (let d = 0; d < this.state.discardPile.length; d++) {
                if (this.state.discardPile[d]!.element === targetElement) {
                  discardMatches.push(d);
                }
              }
              const drawMatches: number[] = [];
              if (discardMatches.length === 0) {
                for (let d = 0; d < this.state.drawPile.length; d++) {
                  if (this.state.drawPile[d]!.element === targetElement) {
                    drawMatches.push(d);
                  }
                }
              }
              if (discardMatches.length === 0 && drawMatches.length === 0) {
                continue;
              }
              // 同 tick 判定配额：防止单发 AOE 法术暴击 N 怪连掷 N 次骰子（显式非有限参数 fail-closed 压至 1）
              const maxAttemptsPerTick = toClampedHookTickCap(hook.params?.maxAttemptsPerTick);
              if (maxAttemptsPerTick > 0) {
                const prev = this.hookTickCounts.get(cdKey);
                const used = prev && prev.tick === safeTick ? prev.count : 0;
                if (used >= maxAttemptsPerTick) {
                  continue;
                }
                this.hookTickCounts.set(cdKey, { tick: safeTick, count: used + 1 });
              }
              if (rng.chance(chance)) {
                if (discardMatches.length > 0) {
                  const pickedDiscardIdx = rng.pick(discardMatches);
                  const nextDiscard = this.state.discardPile.slice();
                  const [returned] = nextDiscard.splice(pickedDiscardIdx, 1);
                  this.state = {
                    ...this.state,
                    discardPile: nextDiscard,
                    hand: [...this.state.hand, returned!],
                  };
                  returnedCardIds.push(returned!.id);
                } else {
                  const pickedDrawIdx = rng.pick(drawMatches);
                  const nextDraw = this.state.drawPile.slice();
                  const [returned] = nextDraw.splice(pickedDrawIdx, 1);
                  const curPinned =
                    this.state.pinnedDrawCount !== undefined &&
                    Number.isFinite(this.state.pinnedDrawCount)
                      ? Math.min(
                          this.state.drawPile.length,
                          Math.max(0, Math.floor(this.state.pinnedDrawCount)),
                        )
                      : 0;
                  const nextPinned = Math.min(
                    nextDraw.length,
                    pickedDrawIdx < curPinned ? Math.max(0, curPinned - 1) : curPinned,
                  );
                  const nextState: DeckState = {
                    ...this.state,
                    drawPile: nextDraw,
                    hand: [...this.state.hand, returned!],
                    ...(nextPinned > 0 ? { pinnedDrawCount: nextPinned } : {}),
                  };
                  if (nextPinned === 0 && 'pinnedDrawCount' in nextState) {
                    delete (nextState as { pinnedDrawCount?: number }).pinnedDrawCount;
                  }
                  this.state = nextState;
                  returnedCardIds.push(returned!.id);
                }
                if (cooldownSec > 0) {
                  this.hookCooldowns.set(cdKey, cooldownSec);
                }
                wickTriggers.push({ wickId: wick.id, trigger: 'on_crit' });
              }
            } else if (hook.effect === 'gain_stack_every_n') {
              hasGainStackHook = true;
            }
          }
          if (hasGainStackHook) {
            let addedStacks = critAddedStacksByWickId.get(wick.id);
            if (addedStacks === undefined) {
              addedStacks = 0;
              for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
                const hook = hooks[hIdx]!;
                if (hook.effect !== 'gain_stack_every_n') {
                  continue;
                }
                // C2：严格以 event.isSpell === true 判定法术暴击，防止元素武器普攻（isSpell 为 undefined）误计
                const spellOnly = Boolean(hook.params?.spellOnly);
                const isSpellDamage = event.isSpell === true;
                if (spellOnly && !isSpellDamage) {
                  continue;
                }
                // P1：同 tick 计数上限，防止密波 AOE 单发暴击 20+ 怪瞬间吃满成长上限（显式非有限参数 fail-closed 压至 1）
                const maxPerTick = toClampedHookTickCap(hook.params?.maxPerTick);
                if (maxPerTick > 0) {
                  const tickKey =
                    hIdx === 0 ? `crit_tick:${wick.id}` : `crit_tick:${wick.id}#${hIdx}`;
                  const prev = this.hookTickCounts.get(tickKey);
                  const used = prev && prev.tick === safeTick ? prev.count : 0;
                  if (used >= maxPerTick) {
                    continue;
                  }
                  this.hookTickCounts.set(tickKey, { tick: safeTick, count: used + 1 });
                }
                const every = toPositiveInt(hook.params?.every, 12);
                const gain = toPositiveInt(hook.params?.stacks, 1);
                const counterKey = hIdx === 0 ? `crit:${wick.id}` : `crit:${wick.id}#${hIdx}`;
                const nextCount = (this.hookCounters.get(counterKey) ?? 0) + 1;
                if (nextCount >= every) {
                  const triggers = Math.floor(nextCount / every);
                  this.hookCounters.set(counterKey, nextCount % every);
                  addedStacks += triggers * gain;
                } else {
                  this.hookCounters.set(counterKey, nextCount);
                }
              }
              critAddedStacksByWickId.set(wick.id, addedStacks);
            }
            if (addedStacks > 0) {
              nextWicks[i] = { ...wick, stacks: wick.stacks + addedStacks };
              wickTriggers.push({ wickId: wick.id, trigger: 'on_crit' });
            }
          }
        }
        break;
      }

      case 'card_burned_out': {
        // P1：若该燃尽牌已于同 tick 在 player_dashed / 连锁内部结算过，按引用计数精确扣减，避免双计或二次级联
        if (safeTick === this.lastInternalBurnTick) {
          const remaining = this.internalBurnedCardCounts.get(event.card.id) ?? 0;
          if (remaining > 0) {
            if (remaining === 1) {
              this.internalBurnedCardCounts.delete(event.card.id);
            } else {
              this.internalBurnedCardCounts.set(event.card.id, remaining - 1);
            }
            break;
          }
        }
        resolveCardCascades([], [event.card]);
        break;
      }

      case 'formation_detonated': {
        const nodeCount = Number.isFinite(event.nodeCount)
          ? Math.max(0, Math.floor(event.nodeCount))
          : 0;
        const enemiesHit = Number.isFinite(event.enemiesHit)
          ? Math.max(0, Math.floor(event.enemiesHit))
          : 0;
        const formationAddedStacksByWickId = new Map<string, number>();
        for (let i = 0; i < nextWicks.length; i++) {
          const wick = nextWicks[i]!;
          const hooks = resolveEventHooksForWick(wick.id, 'on_formation_detonate', this.wickCatalog);
          if (hooks.length === 0) continue;
          let addedStacks = formationAddedStacksByWickId.get(wick.id);
          if (addedStacks === undefined) {
            addedStacks = 0;
            for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
              const hook = hooks[hIdx]!;
              if (hook.effect !== 'gain_stack_every_n') {
                continue;
              }
              const rawMinNodes = Number(hook.params?.minNodeCount ?? 1);
              const minNodeCount = Number.isFinite(rawMinNodes) ? Math.max(0, Math.floor(rawMinNodes)) : 1;
              const rawMinEnemies = Number(hook.params?.minEnemiesHit ?? 0);
              const minEnemiesHit = Number.isFinite(rawMinEnemies) ? Math.max(0, Math.floor(rawMinEnemies)) : 0;
              if (nodeCount < minNodeCount || enemiesHit < minEnemiesHit) {
                continue;
              }
              const maxPerTick = toClampedHookTickCap(hook.params?.maxPerTick);
              if (maxPerTick > 0) {
                const tickKey =
                  hIdx === 0 ? `formation_tick:${wick.id}` : `formation_tick:${wick.id}#${hIdx}`;
                const prev = this.hookTickCounts.get(tickKey);
                const used = prev && prev.tick === safeTick ? prev.count : 0;
                if (used >= maxPerTick) {
                  continue;
                }
                this.hookTickCounts.set(tickKey, { tick: safeTick, count: used + 1 });
              }
              const every = toPositiveInt(hook.params?.every, 1);
              const gain = toPositiveInt(hook.params?.stacks, 1);
              const counterKey = hIdx === 0 ? `formation:${wick.id}` : `formation:${wick.id}#${hIdx}`;
              const nextCount = (this.hookCounters.get(counterKey) ?? 0) + 1;
              if (nextCount >= every) {
                const triggers = Math.floor(nextCount / every);
                this.hookCounters.set(counterKey, nextCount % every);
                addedStacks += triggers * gain;
              } else {
                this.hookCounters.set(counterKey, nextCount);
              }
            }
            formationAddedStacksByWickId.set(wick.id, addedStacks);
          }
          if (addedStacks > 0) {
            nextWicks[i] = { ...wick, stacks: wick.stacks + addedStacks };
            wickTriggers.push({ wickId: wick.id, trigger: 'on_formation_detonate' });
          }
        }
        break;
      }

      case 'card_drawn': {
        // 若该抽牌已于同 tick 在内部连锁（player_dashed / on_burn / on_draw）结算过，按引用计数精确去重
        if (safeTick === this.lastInternalDrawTick) {
          const remaining = this.internalDrawnCardCounts.get(event.card.id) ?? 0;
          if (remaining > 0) {
            if (remaining === 1) {
              this.internalDrawnCardCounts.delete(event.card.id);
            } else {
              this.internalDrawnCardCounts.set(event.card.id, remaining - 1);
            }
            break;
          }
        }
        resolveCardCascades([event.card], []);
        break;
      }

      default:
        break;
      }

      // 同步内部灯芯层数快照，以便纯 3 参连续调用时层数累加持久生效
      this.equippedWicks = nextWicks.map((w) => ({ ...w }));

      return {
        drawn,
        burnedOut,
        returnedCardIds,
        wickTriggers,
        updatedWickStacks: nextWicks,
        inkDelta,
        cascadeDepthReached,
        cascadeTruncated,
      };
    } finally {
      this.activeEventDepth -= 1;
    }
  }

  /**
   * C1：将外部传入的 ctx.wicks 与内部经 onCombatEvent / cast 累加的成长层数合并：
   * 按同 ID 出现次序逐枚对齐取 Math.max(w.stacks, existing.stacks)，既绝不将成长层数清零，
   * 也避免同 ID 多枚灯芯（如旧高叠层 + 新 0 层副本）互相克隆层数。
   */
  private mergeWithInternalWickStacks(ctxWicks: readonly WickState[]): WickState[] {
    if (this.equippedWicks.length === 0) {
      return ctxWicks.map((w) => ({ ...w }));
    }
    const internalStacksQueue = new Map<string, number[]>();
    for (let i = 0; i < this.equippedWicks.length; i++) {
      const existing = this.equippedWicks[i]!;
      let queue = internalStacksQueue.get(existing.id);
      if (!queue) {
        queue = [];
        internalStacksQueue.set(existing.id, queue);
      }
      queue.push(existing.stacks);
    }
    const consumedById = new Map<string, number>();
    return ctxWicks.map((w) => {
      const queue = internalStacksQueue.get(w.id);
      if (queue) {
        const occIdx = consumedById.get(w.id) ?? 0;
        if (occIdx < queue.length) {
          consumedById.set(w.id, occIdx + 1);
          const internalStacks = queue[occIdx]!;
          if (internalStacks > w.stacks) {
            return { ...w, stacks: internalStacks };
          }
        }
      }
      return { ...w };
    });
  }

  /**
   * 纯预览本次选牌的牌型与预估计分明细（对齐 contracts.CardEnginePort.preview 返回 ScoreBreakdown | null）。
   * - 完全无副作用：不修改手牌、牌堆、冷却、equippedWicks 或 lastResult，不消耗真实 RNG，不触发琉璃碎裂。
   */
  preview(indices: readonly number[], ctx: CardCastContext): CardCastBreakdown | null {
    const mergedWicks = this.mergeWithInternalWickStacks(ctx.wicks);
    const result = this.evaluateAndScoreSelection(
      indices,
      ctx,
      PREVIEW_NO_SHATTER_RNG,
      mergedWicks,
    );
    if (!result) {
      return null;
    }
    return this.toBreakdown(result);
  }

  /**
   * 扩展预览（返回含 evaluation / activeSectBonuses / inkSealEffects 的完整 ScoringResult，供计分沙盒使用）。
   */
  previewDetailed(indices: readonly number[], ctx: CardCastContext): ScoringResult | null {
    const mergedWicks = this.mergeWithInternalWickStacks(ctx.wicks);
    return this.evaluateAndScoreSelection(
      indices,
      ctx,
      PREVIEW_NO_SHATTER_RNG,
      mergedWicks,
    );
  }

  cast(
    indices: readonly number[],
    ctx: CardCastContext,
    rng: Rng,
  ): CardCastBreakdown | null {
    if (this.state.castCooldownRemaining > 0) {
      return null;
    }

    const mergedWicks = this.mergeWithInternalWickStacks(ctx.wicks);
    const result = this.evaluateAndScoreSelection(indices, ctx, rng, mergedWicks);
    if (!result) {
      return null;
    }

    // 自闭环 on_chain 成长（如「盘龙电灯」每累计 10 次雷连锁永久 +1 层 / +12 筹），整局跨夜保留进度
    let postCastWicks = mergedWicks;
    const hasThunderSpell =
      result.primaryElement === 'thunder' ||
      result.fusionType === 'ember_thunder' ||
      result.fusionType === 'frost_thunder' ||
      result.fusionType === 'thunder_shadow';
    if (hasThunderSpell) {
      // 始终按本次施放的确定性预期跳数推进 on_chain 成长，绝不用上一发滞后 thunderChainsContext 覆盖，
      // 杜绝单怪/Boss 污染下发大牌与 0→1 非单调断崖
      const derivedChains =
        3 +
        (ctx.walkerId === 'thunder_disciple' ? 2 : 0) +
        (result.spellModifiers?.chainBonus ?? 0);
      const baseChains = Math.max(1, Math.floor(derivedChains));
      const totalChains = baseChains * (1 + result.retriggerCount);
      let stacksChanged = false;
      // 同 ID 灯芯在单次 cast() 内只推进一次计数器，杜绝同 ID 多枚共享计数翻倍刷层
      const addedStacksByWickId = new Map<string, number>();
      const updatedWicks = mergedWicks.map((wick) => {
        let addedStacks = addedStacksByWickId.get(wick.id);
        if (addedStacks === undefined) {
          const hooks = resolveEventHooksForWick(wick.id, 'on_chain', this.wickCatalog);
          addedStacks = 0;
          for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
            const hook = hooks[hIdx]!;
            if (hook.effect === 'gain_stack_every_n') {
              const every = toPositiveInt(hook.params?.every, 10);
              const gain = toPositiveInt(hook.params?.stacks, 1);
              const counterKey = hIdx === 0 ? `chain:${wick.id}` : `chain:${wick.id}#${hIdx}`;
              const nextCount = (this.hookCounters.get(counterKey) ?? 0) + totalChains;
              if (nextCount >= every) {
                const triggers = Math.floor(nextCount / every);
                this.hookCounters.set(counterKey, nextCount % every);
                addedStacks += triggers * gain;
              } else {
                this.hookCounters.set(counterKey, nextCount);
              }
            }
          }
          addedStacksByWickId.set(wick.id, addedStacks);
        }
        if (addedStacks > 0) {
          stacksChanged = true;
          return { ...wick, stacks: wick.stacks + addedStacks };
        }
        return wick;
      });
      if (stacksChanged) {
        postCastWicks = updatedWicks;
      }
    }

    // 自闭环 on_cast 成长（如「红莲灯芯」每 3 次烬系/含烬融合法术(成牌≥2) 或含烬牌且≥2 伴弃施放永久 +1 层），整局跨夜保留进度
    {
      const nonScoringCount = Math.max(
        0,
        result.playedCardIds.length - result.scoringCardIds.length,
      );
      const playedElements = new Set<ElementType>();
      for (let i = 0; i < indices.length; i++) {
        const card = this.state.hand[indices[i]!];
        if (card) {
          playedElements.add(card.element);
        }
      }
      let castStacksChanged = false;
      // 同 ID 灯芯在单次 cast() 内只推进一次计数器，杜绝同 ID 多枚共享计数翻倍刷层
      const castAddedStacksByWickId = new Map<string, number>();
      const castUpdatedWicks = postCastWicks.map((wick) => {
        let addedStacks = castAddedStacksByWickId.get(wick.id);
        if (addedStacks === undefined) {
          const hooks = resolveEventHooksForWick(wick.id, 'on_cast', this.wickCatalog);
          addedStacks = 0;
          for (let hIdx = 0; hIdx < hooks.length; hIdx++) {
            const hook = hooks[hIdx]!;
            if (hook.effect === 'gain_stack_every_n') {
              const spellEl =
                typeof hook.params?.spellElement === 'string'
                  ? (hook.params.spellElement as ElementType)
                  : undefined;
              const minScoring =
                hook.params?.minScoringCards !== undefined
                  ? toPositiveInt(hook.params.minScoringCards, 1)
                  : 1;
              const orMinNonScoring =
                hook.params?.orMinNonScoringCards !== undefined
                  ? toPositiveInt(hook.params.orMinNonScoringCards, 1)
                  : undefined;
              const companionRequiresPlayedElement =
                hook.params?.companionRequiresPlayedElement === true;
              const elementMatches =
                spellEl === undefined ||
                result.primaryElement === spellEl ||
                (result.fusionType !== null &&
                  fusionContainsElement(result.fusionType, spellEl));
              const playedHasElement = spellEl === undefined || playedElements.has(spellEl);
              const primaryQualified =
                elementMatches && result.scoringCardIds.length >= minScoring;
              const companionQualified =
                orMinNonScoring !== undefined &&
                nonScoringCount >= orMinNonScoring &&
                (!companionRequiresPlayedElement || playedHasElement);
              if (!primaryQualified && !companionQualified) {
                continue;
              }
              const every = toPositiveInt(hook.params?.every, 1);
              const gain = toPositiveInt(hook.params?.stacks, 1);
              const counterKey = hIdx === 0 ? `cast:${wick.id}` : `cast:${wick.id}#${hIdx}`;
              const nextCount = (this.hookCounters.get(counterKey) ?? 0) + 1;
              if (nextCount >= every) {
                const triggers = Math.floor(nextCount / every);
                this.hookCounters.set(counterKey, nextCount % every);
                addedStacks += triggers * gain;
              } else {
                this.hookCounters.set(counterKey, nextCount);
              }
            }
          }
          castAddedStacksByWickId.set(wick.id, addedStacks);
        }
        if (addedStacks > 0) {
          castStacksChanged = true;
          return { ...wick, stacks: wick.stacks + addedStacks };
        }
        return wick;
      });
      if (castStacksChanged) {
        postCastWicks = castUpdatedWicks;
      }
    }

    const passiveMods = this.setEquippedWicks(postCastWicks);
    const castCommit = commitCast(
      this.state,
      result.playedCardIds,
      result.shatteredCardIds,
      result.returnedCardIds,
    );
    this.state = {
      ...castCommit.state,
      castCooldownDuration: passiveMods.effectiveCastCooldown,
      castCooldownRemaining: passiveMods.effectiveCastCooldown,
    };
    this.lastResult = result;

    // 契约约定：cast 不在内部隐式追摸 bonusDrawCount，仅如实回报数量，
    // 由调用方（CombatSim）统一调用 drawCards 并发出 card_drawn 事件，防止重复摸牌。
    return this.toBreakdown(result);
  }

  private toBreakdown(result: ScoringResult): CardCastBreakdown {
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
      spellModifiers: result.spellModifiers,
    };
  }

  private evaluateAndScoreSelection(
    indices: readonly number[],
    ctx: CardCastContext,
    rng: Rng,
    effectiveWicks: readonly WickState[],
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
    const evalOptions = collectHandEvalOptions(effectiveWicks, this.wickCatalog);
    const evaluation = evaluateHand(playedCards, evalOptions);

    const activeDeckCards: Card[] = [
      ...this.state.drawPile,
      ...this.state.hand,
      ...this.state.discardPile,
    ];

    const nightNumber = ctx.night || this.currentNight;
    // N1：基于合并后的 effectiveWicks 局部计算被动修正，防止未先 setEquippedWicks 直接 preview 时漏算手牌上限增益
    const localPassiveMods = collectPassiveRuleModifiers(
      effectiveWicks,
      this.wickCatalog,
      this.baseCastCooldown,
    );
    const effectiveMaxHandSize = clampEffectiveHandLimit(
      this.baseMaxHandSize,
      localPassiveMods.maxHandSizeDelta,
    );

    return scoreHand(evaluation, {
      handLevels: ctx.manualLevels,
      handStatsTable: this.handStatsTable,
      allHandBaseMultBonus: this.allHandBaseMultBonus,
      wicks: effectiveWicks,
      wickCatalog: this.wickCatalog,
      sectCatalog: this.sectCatalog,
      maxHandSize: effectiveMaxHandSize,
      heldCards,
      handSizeBeforeCast,
      totalDeckSize: getActiveDeckSize(this.state),
      deckCards: activeDeckCards,
      cardBonusChips: this.cardBonusChips,
      walkerId: ctx.walkerId,
      inkDrops: ctx.inkDrops,
      burnedThisNight: this.state.burnedCountThisNight,
      dashesRecently: ctx.dashesRecently ?? this.dashesRecently,
      thunderChainsContext: ctx.thunderChainsContext ?? this.thunderChainsContext,
      frozenTargetCount: ctx.frozenTargetCount,
      missingHpPct: (ctx as { readonly missingHpPct?: number }).missingHpPct ?? 0,
      nightNumber,
      isBossNight: BOSS_NIGHTS.has(nightNumber),
      activeFormationNodes: ctx.activeFormationNodes,
      enemiesInsideFormation: ctx.enemiesInsideFormation,
      rng,
    });
  }
}

export function createCardEngine(options: CardEngineOptions): CardEngine {
  return new CardEngine(options);
}
