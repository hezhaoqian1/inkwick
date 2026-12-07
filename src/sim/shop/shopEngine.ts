import {
  addCardToDeck,
  applySealToCard,
  countEquippedSects,
  countTwinWicks,
  createInitialDeck,
  duplicateCardInDeck,
  dyeCardElement,
  incinerateCardFromDeck,
  tuneCardRank,
} from '../cards';
import type { ActiveWaxSeal, WickDefinition, WickRarity } from '../cards/types';
import {
  ELEMENTS,
  MAX_WEAPON_SLOTS,
  MAX_WICK_SLOTS,
  type Card,
  type ElementType,
  type HandType,
  type ManualLevelMap,
  type Rng,
  type SectType,
  type WalkerId,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../contracts';
import {
  HAND_BASE_STATS,
  HAND_MANUAL_LIST,
  MAX_MANUAL_LEVEL,
  resolveEffectiveManualLevel,
} from '../../data/hands';
import { WAX_SEAL_ORDER, WAX_SEALS } from '../../data/seals';
import { SECTS } from '../../data/sects';
import {
  calculateShopInterest,
  CARD_PACK_CATALOG,
  CARD_PACK_RARITY_WEIGHTS_BY_PHASE,
  DECK_SERVICE_PRICING,
  deriveWickSynergyTag,
  DUAL_SECT_SHOP_CONFIG,
  getShopRerollPrice,
  ITEM_RARITY_WEIGHTS_BY_PHASE,
  MANUAL_PACK_CATALOG,
  MANUAL_PACK_RARITY_WEIGHTS_BY_PHASE,
  MANUAL_PACKS_BY_ID,
  SHOP_ITEMS,
  SHOP_SHELF_CONFIG,
  SHOP_WEAPON_SPECS,
  SHOP_WEAPON_SPECS_BY_ID,
  WALKER_SIGNATURE_SECT,
  WEAPON_SHOP_AFFINITY_CONFIG,
  WICK_RARITY_WEIGHTS_BY_PHASE,
  WICK_SHOP_AFFINITY_CONFIG,
  type CardPackDefinition,
  type CardPackKind,
  type ManualPackDefinition,
  type ManualPackKind,
  type ShopItemDefinition,
} from '../../data/shop';
import {
  applyStatModifiers,
  BASE_PLAYER_STATS,
  WALKERS_BY_ID,
} from '../../data/walkers';
import { isWickAllowedForWalker, M1_WICKS, WICKS, WICKS_BY_ID } from '../../data/wicks';
import type {
  CardPackShelfItem,
  ManualShelfItem,
  NightEconomySettlement,
  PlayerWickActionResult,
  ShopActionErrorCode,
  ShopActionResult,
  ShopConfig,
  ShopPlayerSnapshot,
  ShopShelfCategory,
  ShopShelfItem,
  ShopState,
  ShopWeaponEntry,
  StatItemShelfItem,
  WeaponShelfItem,
  WickShelfItem,
} from './types';

/** 8 种原创水墨夜市武器默认商店目录（由 SHOP_WEAPON_SPECS 单一数据源派生，可由 ShopConfig.weaponCatalog 覆盖） */
export const SHOP_WEAPON_CATALOG: readonly ShopWeaponEntry[] = SHOP_WEAPON_SPECS.map((spec) => ({
  id: spec.id,
  name: spec.name,
  basePrice: spec.basePrice,
  shortEffect: spec.shortEffect,
  roleTag: spec.roleTag,
  affinitySects: spec.affinitySects,
}));

const WEAPON_TIER_PRICE_MULT: Readonly<Record<WeaponTier, number>> = {
  1: 1,
  2: 2,
  3: 3.6,
  4: 6,
};

const NON_MISC_ELEMENTS: readonly ElementType[] = ELEMENTS;

const ELEMENT_NAME_ZH: Readonly<Record<ElementType, string>> = {
  ember: '烬',
  frost: '霜',
  thunder: '雷',
  shadow: '影',
};

/** 秘籍卷轴（3 选 1 诀谱包）与三项夜市改牌服务定稿基准参数（单一数据源对齐 DECK_SERVICE_PRICING） */
export const MANUAL_PACK_BASE_PRICE = DECK_SERVICE_PRICING.manualPackPrice;
export const MANUAL_PACK_OFFER_COUNT = 3;
export const MANUAL_PACK_PICK_COUNT = 1;

export const DYE_CARD_BASE_PRICE = DECK_SERVICE_PRICING.dyeBasePrice;
export const DYE_CARD_INCREMENT = DECK_SERVICE_PRICING.dyeIncrement;
export const DYE_PER_NIGHT_LIMIT = DECK_SERVICE_PRICING.dyePerNightLimit;

export const TUNE_RANK_BASE_PRICE = DECK_SERVICE_PRICING.tuneBasePrice;
export const TUNE_RANK_INCREMENT = DECK_SERVICE_PRICING.tuneIncrement;
export const TUNE_PER_NIGHT_LIMIT = DECK_SERVICE_PRICING.tunePerNightLimit;

export const DUPLICATE_CARD_BASE_PRICE = DECK_SERVICE_PRICING.duplicateBasePrice;
export const DUPLICATE_CARD_INCREMENT = DECK_SERVICE_PRICING.duplicateIncrement;
export const DUPLICATE_PER_NIGHT_LIMIT = DECK_SERVICE_PRICING.duplicatePerNightLimit;

/** 牌组防膨胀硬上限、焚化硬下限默认/安全底线 & 同元素同点数副本硬上限 */
export const MIN_DECK_SIZE = DECK_SERVICE_PRICING.minDeckSize;
export const MIN_SAFE_DECK_SIZE = DECK_SERVICE_PRICING.glazeShatterMinDeckProtection;
export const MAX_DECK_SIZE = DECK_SERVICE_PRICING.maxDeckSize;
export const MAX_SAME_ELEMENT_RANK_COPIES = DECK_SERVICE_PRICING.maxCopiesPerRankElement;

/** 符牌包首张候选受已装备非杂家灯芯主元素亲和触发概率（叠加 25% 均匀分布后总命中约 66.25%，整包温和亲和） */
const CARD_PACK_ELEMENT_AFFINITY_CHANCE = 0.55;

const SECT_SIGNATURE_HAND_TYPES: Readonly<Record<SectType, readonly HandType[]>> = {
  ember: ['high_card', 'two_pair'],
  frost: ['flush', 'straight_flush'],
  thunder: ['straight', 'straight_flush'],
  shadow: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
  misc: ['two_pair', 'full_house'],
};

const HIGH_HAND_MANUAL_SET: ReadonlySet<HandType> = new Set<HandType>([
  'three_of_a_kind',
  'straight',
  'flush',
  'full_house',
  'four_of_a_kind',
  'straight_flush',
  'five_of_a_kind',
]);

/** 按 SHOP_SHELF_CONFIG 展开的固定 8 槽类别顺序 */
export const SHELF_SLOT_CATEGORIES: readonly ShopShelfCategory[] = [
  ...Array<ShopShelfCategory>(SHOP_SHELF_CONFIG.weapons).fill('weapon'),
  ...Array<ShopShelfCategory>(SHOP_SHELF_CONFIG.wicks).fill('wick'),
  ...Array<ShopShelfCategory>(SHOP_SHELF_CONFIG.items).fill('item'),
  ...Array<ShopShelfCategory>(SHOP_SHELF_CONFIG.cardPacks).fill('card_pack'),
  ...Array<ShopShelfCategory>(SHOP_SHELF_CONFIG.manuals).fill('manual'),
];

type ShopPhase = 'early' | 'mid' | 'late';

export interface ShopPhaseInfo {
  readonly phase: 'early' | 'mid' | 'late';
  readonly label: string;
  readonly poolSummary: string;
}

function getShopPhase(night: number): ShopPhase {
  if (night <= 6) return 'early';
  if (night <= 13) return 'mid';
  return 'late';
}

/** 统计玩家当前已持有的指定夜市道具件数（未传 ownedItemIds 时返回 0） */
export function countOwnedItem(
  player: Pick<ShopPlayerSnapshot, 'ownedItemIds'>,
  itemId: string,
): number {
  const owned = player.ownedItemIds;
  if (!owned || owned.length === 0) {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < owned.length; i++) {
    if (owned[i] === itemId) {
      count += 1;
    }
  }
  return count;
}

/** 返回指定夜数对应的夜市阶段文案与货池解锁摘要（1–6 初夜 / 7–13 中夜 / 14–20 终夜） */
export function getShopPhaseInfo(night: number): ShopPhaseInfo {
  const phase = getShopPhase(night);
  if (phase === 'early') {
    return {
      phase: 'early',
      label: '初夜货架',
      poolSummary: '凡/良品为主，第 5 夜初现珍品',
    };
  }
  if (phase === 'mid') {
    return {
      phase: 'mid',
      label: '中夜秘市',
      poolSummary: '珍品高率，第 9 夜解锁绝品器物',
    };
  }
  return {
    phase: 'late',
    label: '终夜藏珍',
    poolSummary: '珍品与绝品器物高概率现世',
  };
}

function isValidPositiveMult(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

function isValidMinDeckSize(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value > 0;
}

export function resolveExternalPriceMult(
  config?: Pick<ShopConfig, 'externalPriceMult'>,
  state?: Pick<ShopState, 'externalPriceMult'>,
): number {
  if (isValidPositiveMult(config?.externalPriceMult)) {
    return config.externalPriceMult;
  }
  if (isValidPositiveMult(state?.externalPriceMult)) {
    return state.externalPriceMult;
  }
  return 1;
}

export function resolveIncineratePriceMult(
  config?: Pick<ShopConfig, 'incineratePriceMult'>,
  state?: Pick<ShopState, 'incineratePriceMult'>,
): number {
  if (isValidPositiveMult(config?.incineratePriceMult)) {
    return config.incineratePriceMult;
  }
  if (isValidPositiveMult(state?.incineratePriceMult)) {
    return state.incineratePriceMult;
  }
  return 1;
}

export function resolveMinDeckSize(
  config?: Pick<ShopConfig, 'minDeckSize'>,
  state?: Pick<ShopState, 'minDeckSize'>,
): number {
  if (isValidMinDeckSize(config?.minDeckSize)) {
    return Math.max(MIN_SAFE_DECK_SIZE, config.minDeckSize);
  }
  if (isValidMinDeckSize(state?.minDeckSize)) {
    return Math.max(MIN_SAFE_DECK_SIZE, state.minDeckSize);
  }
  return MIN_DECK_SIZE;
}

function resolveGuaranteedFirstWickTwin(config?: ShopConfig, state?: ShopState): boolean {
  if (config?.guaranteedFirstWickTwin !== undefined) {
    return config.guaranteedFirstWickTwin === true;
  }
  return state?.guaranteedFirstWickTwin === true;
}

function isValidMaxInterestOverride(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

function resolveMaxInterestOverride(
  config?: ShopConfig,
  state?: ShopState,
): number | undefined {
  if (isValidMaxInterestOverride(config?.maxInterestOverride)) {
    return Math.floor(config.maxInterestOverride);
  }
  if (isValidMaxInterestOverride(state?.maxInterestOverride)) {
    return Math.floor(state.maxInterestOverride);
  }
  return undefined;
}

function resolveAllHandBaseMultBonus(
  config?: ShopConfig,
  state?: ShopState,
): number | undefined {
  const fromConfig = config?.allHandBaseMultBonus;
  if (fromConfig !== undefined && Number.isFinite(fromConfig) && fromConfig > 0) {
    return Math.floor(fromConfig);
  }
  const fromState = state?.allHandBaseMultBonus;
  if (fromState !== undefined && Number.isFinite(fromState) && fromState > 0) {
    return Math.floor(fromState);
  }
  return undefined;
}

function resolveShopLampTier(config?: ShopConfig, state?: ShopState): number | undefined {
  const fromConfig = config?.lampTier;
  if (fromConfig !== undefined && Number.isFinite(fromConfig) && fromConfig >= 1) {
    return Math.min(10, Math.max(1, Math.floor(fromConfig)));
  }
  const fromState = state?.lampTier;
  if (fromState !== undefined && Number.isFinite(fromState) && fromState >= 1) {
    return Math.min(10, Math.max(1, Math.floor(fromState)));
  }
  return undefined;
}

function resolveShopBossHpMult(config?: ShopConfig, state?: ShopState): number | undefined {
  if (isValidPositiveMult(config?.bossHpMult)) {
    return config.bossHpMult;
  }
  if (isValidPositiveMult(state?.bossHpMult)) {
    return state.bossHpMult;
  }
  return undefined;
}

export function applyPriceMultiplier(basePrice: number, priceMult: number): number {
  return Math.max(1, Math.round(basePrice * priceMult));
}

export function computeShopPriceMult(
  player: ShopPlayerSnapshot,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  configOrExternalMult?: ShopConfig | number,
): number {
  let mult = WALKERS_BY_ID[player.walkerId].shopPriceMult;
  for (let i = 0; i < player.wicks.length; i++) {
    const def = wickCatalog[player.wicks[i]!.id];
    const wickMult = def?.ruleModifiers?.shopPriceMult;
    if (wickMult !== undefined && wickMult > 0) {
      mult *= wickMult;
    }
  }
  const rawExternal =
    typeof configOrExternalMult === 'number'
      ? configOrExternalMult
      : configOrExternalMult?.externalPriceMult;
  if (isValidPositiveMult(rawExternal)) {
    mult *= rawExternal;
  }
  const rounded = Number(mult.toFixed(4));
  return rounded > 0 ? rounded : mult;
}

export function getCurrentRerollPrice(
  state: ShopState,
  playerOrWicks?: ShopPlayerSnapshot | readonly WickState[],
  config?: ShopConfig,
): number {
  if (state.rerollCount === 0) {
    if (playerOrWicks !== undefined) {
      const wicks = Array.isArray(playerOrWicks)
        ? playerOrWicks
        : (playerOrWicks as ShopPlayerSnapshot).wicks;
      const wickLookup = buildWickLookup(config);
      if (countEquippedSects(wicks, wickLookup).misc >= 5) {
        return 0;
      }
    } else if (state.freeFirstReroll === true) {
      return 0;
    }
  }
  const baseExternal = resolveExternalPriceMult(undefined, state);
  const effectiveExternal = resolveExternalPriceMult(config, state);
  const effectivePriceMult =
    effectiveExternal === baseExternal
      ? state.priceMult
      : state.priceMult * (effectiveExternal / baseExternal);
  return getShopRerollPrice(state.night, state.rerollCount, effectivePriceMult);
}

export function getAddCardPrice(state: ShopState): number {
  const raw =
    DECK_SERVICE_PRICING.addCardBasePrice +
    state.totalAddCardCount * DECK_SERVICE_PRICING.addCardIncrement;
  return applyPriceMultiplier(raw, state.priceMult);
}

export function getIncineratePrice(state: ShopState, config?: ShopConfig): number {
  const raw =
    DECK_SERVICE_PRICING.incinerateBasePrice +
    state.totalIncinerateCount * DECK_SERVICE_PRICING.incinerateIncrement;
  const incinerateMult = resolveIncineratePriceMult(config, state);
  const baseExternal = resolveExternalPriceMult(undefined, state);
  const effectiveExternal = resolveExternalPriceMult(config, state);
  const effectivePriceMult =
    effectiveExternal === baseExternal
      ? state.priceMult
      : state.priceMult * (effectiveExternal / baseExternal);
  return applyPriceMultiplier(raw, effectivePriceMult * incinerateMult);
}

export function getApplySealPrice(state: ShopState, seal: ActiveWaxSeal): number {
  const baseSealPrice = WAX_SEALS[seal].price;
  const raw =
    baseSealPrice + state.totalApplySealCount * DECK_SERVICE_PRICING.applySealIncrement;
  return applyPriceMultiplier(raw, state.priceMult);
}

export function getDyeCardPrice(state: ShopState): number {
  const raw = DYE_CARD_BASE_PRICE + state.dyeCountThisRun * DYE_CARD_INCREMENT;
  return applyPriceMultiplier(raw, state.priceMult);
}

export function getTuneCardRankPrice(state: ShopState): number {
  const raw = TUNE_RANK_BASE_PRICE + state.tuneCountThisRun * TUNE_RANK_INCREMENT;
  return applyPriceMultiplier(raw, state.priceMult);
}

export function getDuplicateCardPrice(state: ShopState): number {
  const raw =
    DUPLICATE_CARD_BASE_PRICE + state.duplicateCountThisRun * DUPLICATE_CARD_INCREMENT;
  return applyPriceMultiplier(raw, state.priceMult);
}

/** 创建指定行者的默认起始商店快照（自动应用行者武器槽上限与初始属性修正） */
export function createInitialShopPlayer(
  walkerId: WalkerId,
  startingInk = 0,
): ShopPlayerSnapshot {
  const walker = WALKERS_BY_ID[walkerId];
  const stats = applyStatModifiers(BASE_PLAYER_STATS, [walker.statModifiers]);
  const manualLevels: ManualLevelMap = {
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
  return {
    walkerId,
    inkDrops: startingInk,
    stats,
    weapons: [],
    maxWeaponSlots: walker.weaponSlots,
    wicks: [],
    maxWickSlots: MAX_WICK_SLOTS,
    deck: createInitialDeck(),
    manualLevels,
    ownedItemIds: [],
    totalAddCardCount: 0,
    totalIncinerateCount: 0,
    totalApplySealCount: 0,
    dyeCountThisRun: 0,
    tuneCountThisRun: 0,
    duplicateCountThisRun: 0,
    nextCardSeq: 1,
  };
}

/** 是否允许离开夜市（开启符牌包或秘籍卷轴且尚未选完/跳过时返回 false，防 UI 误关丢奖励） */
export function canLeaveShop(state: ShopState): boolean {
  return state.pendingCardPack === null && state.pendingManualPack === null;
}

/**
 * 实时同步夜市物价倍率并重算所有未售出货架槽价格（B1：防买/卖商灯当夜套利）。
 */
export function syncShopPriceMult(
  state: ShopState,
  player: ShopPlayerSnapshot,
  config?: ShopConfig,
): ShopState {
  const wickLookup = buildWickLookup(config);
  const externalPriceMult = resolveExternalPriceMult(config, state);
  const incineratePriceMult = resolveIncineratePriceMult(config, state);
  const minDeckSize = resolveMinDeckSize(config, state);
  const guaranteedFirstWickTwin = resolveGuaranteedFirstWickTwin(config, state);
  const maxInterestOverride = resolveMaxInterestOverride(config, state);
  const allHandBaseMultBonus = resolveAllHandBaseMultBonus(config, state);
  const lampTier = resolveShopLampTier(config, state);
  const bossHpMult = resolveShopBossHpMult(config, state);
  const nextPriceMult = computeShopPriceMult(player, wickLookup, externalPriceMult);
  const freeFirstReroll = countEquippedSects(player.wicks, wickLookup).misc >= 5;
  const nextSlots = state.slots.map((slot) =>
    slot.sold
      ? slot
      : {
          ...slot,
          price: applyPriceMultiplier(slot.basePrice, nextPriceMult),
        },
  );
  return {
    ...state,
    priceMult: nextPriceMult,
    externalPriceMult,
    incineratePriceMult,
    minDeckSize,
    ...(guaranteedFirstWickTwin ? { guaranteedFirstWickTwin: true } : {}),
    ...(maxInterestOverride !== undefined ? { maxInterestOverride } : {}),
    ...(allHandBaseMultBonus !== undefined ? { allHandBaseMultBonus } : {}),
    ...(lampTier !== undefined ? { lampTier } : {}),
    ...(bossHpMult !== undefined ? { bossHpMult } : {}),
    freeFirstReroll,
    slots: nextSlots,
  };
}

function buildWickLookup(config?: ShopConfig): Readonly<Record<string, WickDefinition>> {
  if (!config?.wickCatalog) {
    return WICKS_BY_ID;
  }
  const map: Record<string, WickDefinition> = { ...WICKS_BY_ID };
  for (const w of config.wickCatalog) {
    map[w.id] = w;
  }
  return map;
}

function resolveWickPool(
  config?: ShopConfig,
  walkerId?: WalkerId,
): readonly WickDefinition[] {
  const rawPool =
    config?.wickCatalog && config.wickCatalog.length > 0
      ? config.wickCatalog
      : config?.wickPoolMode === 'm1_core'
        ? M1_WICKS
        : WICKS;
  const walkerScoped =
    walkerId !== undefined
      ? rawPool.filter((w) => isWickAllowedForWalker(w, walkerId))
      : rawPool.filter((w) => isWickAllowedForWalker(w, undefined));
  const basePool = walkerScoped.length > 0 ? walkerScoped : rawPool;

  if (!config?.unlockedWickIds) {
    return basePool;
  }
  const filtered = basePool.filter((w) => config.unlockedWickIds!.has(w.id));
  return filtered.length > 0 ? filtered : basePool;
}

function resolveItemPool(config?: ShopConfig): readonly ShopItemDefinition[] {
  return config?.itemCatalog ?? SHOP_ITEMS;
}

function resolveCardPackPool(config?: ShopConfig): readonly CardPackDefinition[] {
  return config?.cardPackCatalog && config.cardPackCatalog.length > 0
    ? config.cardPackCatalog
    : CARD_PACK_CATALOG;
}

function resolveManualPackPool(config?: ShopConfig): readonly ManualPackDefinition[] {
  return config?.manualPackCatalog && config.manualPackCatalog.length > 0
    ? config.manualPackCatalog
    : MANUAL_PACK_CATALOG;
}

function resolveWeaponPool(config?: ShopConfig): readonly ShopWeaponEntry[] {
  const base =
    config?.weaponCatalog && config.weaponCatalog.length > 0
      ? config.weaponCatalog
      : SHOP_WEAPON_CATALOG;
  if (!config?.unlockedWeaponIds) {
    return base;
  }
  const filtered = base.filter((w) => config.unlockedWeaponIds!.has(w.id));
  return filtered.length > 0 ? filtered : base;
}

function weightedPick<T>(
  entries: readonly { readonly value: T; readonly weight: number }[],
  rng: Rng,
): T {
  let total = 0;
  for (let i = 0; i < entries.length; i++) {
    const w = entries[i]!.weight;
    if (w > 0) total += w;
  }
  if (total <= 0) {
    return entries[0]!.value;
  }
  let roll = rng.next() * total;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.weight <= 0) continue;
    roll -= entry.weight;
    if (roll <= 0) {
      return entry.value;
    }
  }
  return entries[entries.length - 1]!.value;
}

function pickRarityWeight(
  rarity: WickRarity,
  night: number,
  luck: number,
): number {
  const phase = getShopPhase(night);
  const base = WICK_RARITY_WEIGHTS_BY_PHASE[phase][rarity] ?? 0;
  if (base <= 0 || luck <= 0) {
    return base;
  }
  // 正幸运温和倾斜高稀有度权重（确保确定性且单调不越界）
  const luckScale = Math.min(1.5, luck * 0.02);
  if (rarity === 'rare') return base * (1 + luckScale * 0.6);
  if (rarity === 'legendary') return base * (1 + luckScale);
  if (rarity === 'uncommon') return base * (1 + luckScale * 0.25);
  return base;
}

const SHOP2_SINGLE_WICK_RESONANCE_BRIDGE_MULT = 2.0;
const EXCLUSIVE_WALKER_WICK_AFFINITY_MULT = 1.45;

function isWickEligibleForNight(
  wick: WickDefinition,
  night: number,
  player: ShopPlayerSnapshot,
  allowEarlyTwins: boolean,
): boolean {
  if (!isWickAllowedForWalker(wick, player.walkerId)) {
    return false;
  }
  if (wick.minNight === undefined || night >= wick.minNight) {
    return true;
  }
  // 蜡封专属灯芯提前放行：牌组已持有对应蜡封牌即可提前刷出
  if (wick.id === 'wick_scorch_seal' && player.deck.some((c) => c.seal === 'cinnabar')) {
    return true;
  }
  if (wick.id === 'wick_celadon_glaze' && player.deck.some((c) => c.seal === 'glaze')) {
    return true;
  }
  // 每日异象「并蒂良宵」等保底并蒂场景：允许专属并蒂提前现世
  if (allowEarlyTwins && wick.secondarySect !== undefined && wick.secondarySect !== wick.sect) {
    return true;
  }
  return false;
}

function computeWickBuildAffinityMult(
  wick: WickDefinition,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  night?: number,
): number {
  const candidateSects: SectType[] = [wick.sect];
  if (wick.secondarySect !== undefined && wick.secondarySect !== wick.sect) {
    candidateSects.push(wick.secondarySect);
  }

  const isExclusiveForPlayer =
    wick.exclusiveWalkerIds !== undefined &&
    wick.exclusiveWalkerIds.includes(player.walkerId);
  const exclusiveFloor = isExclusiveForPlayer ? EXCLUSIVE_WALKER_WICK_AFFINITY_MULT : 1;

  if (player.wicks.length === 0) {
    const sig = WALKER_SIGNATURE_SECT[player.walkerId];
    const base =
      sig !== undefined && candidateSects.includes(sig)
        ? WICK_SHOP_AFFINITY_CONFIG.walkerSignatureMult
        : 1;
    return Math.max(base, exclusiveFloor);
  }

  let matched = 0;
  const equippedElementSects = new Set<ElementType>();
  let hasFusionEnabler = false;
  for (let i = 0; i < player.wicks.length; i++) {
    const equipped = player.wicks[i]!;
    const equippedDef = wickLookup[equipped.id];
    const equippedSecondary =
      equipped.secondarySect ?? equippedDef?.secondarySect;
    if (equipped.sect !== 'misc') {
      equippedElementSects.add(equipped.sect);
    }
    if (equippedSecondary !== undefined && equippedSecondary !== 'misc' && equippedSecondary !== equipped.sect) {
      equippedElementSects.add(equippedSecondary);
      hasFusionEnabler = true;
    }
    if (
      equippedDef?.ruleModifiers?.allowPairFusion ||
      equipped.id === 'wick_double_echo'
    ) {
      hasFusionEnabler = true;
    }
    const primaryMatch = candidateSects.includes(equipped.sect);
    const secondaryMatch =
      equippedSecondary !== undefined &&
      equippedSecondary !== equipped.sect &&
      candidateSects.includes(equippedSecondary);
    if (primaryMatch || secondaryMatch) {
      matched += 1;
    }
  }

  // 双元素混搭或已持有融合/连放引擎时，为契合的专属并蒂灯芯与双引/双响提供对等亲和，避免双色流比纯色更难凑齐核心件
  const isCandidateTwin =
    wick.secondarySect !== undefined && wick.secondarySect !== wick.sect && wick.sect !== 'misc' && wick.secondarySect !== 'misc';
  if (
    isCandidateTwin &&
    equippedElementSects.has(wick.sect as ElementType) &&
    equippedElementSects.has(wick.secondarySect as ElementType)
  ) {
    return WICK_SHOP_AFFINITY_CONFIG.multiMatchMult * 1.2;
  }
  if (
    (wick.id === 'wick_double_echo' || wick.ruleModifiers?.allowPairFusion) &&
    (equippedElementSects.size >= 2 || hasFusionEnabler)
  ) {
    const baseMult = WICK_SHOP_AFFINITY_CONFIG.multiMatchMult;
    return matched === 1 && night === 2 && player.wicks.length === 1
      ? Math.max(baseMult, SHOP2_SINGLE_WICK_RESONANCE_BRIDGE_MULT)
      : baseMult;
  }

  if (matched >= 2) return Math.max(WICK_SHOP_AFFINITY_CONFIG.multiMatchMult, exclusiveFloor);
  if (matched === 1) {
    if (night === 2 && player.wicks.length === 1) {
      return Math.max(SHOP2_SINGLE_WICK_RESONANCE_BRIDGE_MULT, exclusiveFloor);
    }
    return Math.max(WICK_SHOP_AFFINITY_CONFIG.singleMatchMult, exclusiveFloor);
  }
  return exclusiveFloor;
}

function pickItemRarityWeight(
  rarity: WickRarity,
  night: number,
  luck: number,
): number {
  const phase = getShopPhase(night);
  const base = ITEM_RARITY_WEIGHTS_BY_PHASE[phase][rarity];
  if (base <= 0 || luck <= 0) {
    return base;
  }
  // 正幸运仅对基础权重 > 0 的档位温和抬升（绝不在前期提前解锁绝品）
  const luckScale = Math.min(1.5, luck * 0.02);
  if (rarity === 'rare') return base * (1 + luckScale * 0.6);
  if (rarity === 'legendary') return base * (1 + luckScale);
  if (rarity === 'uncommon') return base * (1 + luckScale * 0.25);
  return base;
}

function computeItemBuildAffinityMult(
  item: ShopItemDefinition,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): number {
  if (!item.affinitySects || item.affinitySects.length === 0 || player.wicks.length === 0) {
    return 1;
  }
  let matchedWicks = 0;
  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickLookup[wick.id];
    const secondary = wick.secondarySect ?? def?.secondarySect;
    const primaryMatch = item.affinitySects.includes(wick.sect);
    const secondaryMatch =
      secondary !== undefined &&
      secondary !== wick.sect &&
      item.affinitySects.includes(secondary);
    if (primaryMatch || secondaryMatch) {
      matchedWicks += 1;
    }
  }
  if (matchedWicks >= 2) return 1.6;
  if (matchedWicks === 1) return 1.35;
  return 1;
}

function pickCardPackRarityWeight(
  rarity: WickRarity,
  night: number,
  luck: number,
): number {
  const phase = getShopPhase(night);
  const base = CARD_PACK_RARITY_WEIGHTS_BY_PHASE[phase][rarity];
  if (base <= 0 || luck <= 0) {
    return base;
  }
  const luckScale = Math.min(1.5, luck * 0.02);
  if (rarity === 'rare') return base * (1 + luckScale * 0.6);
  if (rarity === 'legendary') return base * (1 + luckScale);
  if (rarity === 'uncommon') return base * (1 + luckScale * 0.25);
  return base;
}

function computeCardPackAffinityMult(
  pack: CardPackDefinition,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): number {
  if (
    pack.kind === 'standard' ||
    !pack.affinitySects ||
    pack.affinitySects.length === 0 ||
    player.wicks.length === 0
  ) {
    return 1;
  }
  const uniqueAffinity = new Set<SectType>(pack.affinitySects);
  if (uniqueAffinity.size >= 5) {
    return 1;
  }
  let matchedWicks = 0;
  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickLookup[wick.id];
    const secondary = wick.secondarySect ?? def?.secondarySect;
    const primaryMatch = uniqueAffinity.has(wick.sect);
    const secondaryMatch =
      secondary !== undefined &&
      secondary !== wick.sect &&
      uniqueAffinity.has(secondary);
    if (primaryMatch || secondaryMatch) {
      matchedWicks += 1;
    }
  }
  if (matchedWicks >= 2) return 1.6;
  if (matchedWicks === 1) return 1.35;
  return 1;
}

function pickManualPackRarityWeight(
  rarity: WickRarity,
  night: number,
  luck: number,
): number {
  const phase = getShopPhase(night);
  const base = MANUAL_PACK_RARITY_WEIGHTS_BY_PHASE[phase][rarity];
  if (base <= 0 || luck <= 0) {
    return base;
  }
  // 正幸运仅对基础权重 > 0 的档位温和抬升（绝不在前期提前解锁绝品）
  const luckScale = Math.min(1.5, luck * 0.02);
  if (rarity === 'rare') return base * (1 + luckScale * 0.6);
  if (rarity === 'legendary') return base * (1 + luckScale);
  if (rarity === 'uncommon') return base * (1 + luckScale * 0.25);
  return base;
}

function hasHighCardBuildAffinity(
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): boolean {
  if ((player.manualLevels.high_card ?? 1) >= 2) {
    return true;
  }
  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickLookup[wick.id];
    if (!def) continue;
    if (def.ruleModifiers?.allCardsScore) {
      return true;
    }
    if (def.scoringRules) {
      // 若同一灯芯已有主规则要求 ≥2 张成牌（如余烬/朱砂炉），其伴弃散牌分支仅作泛用兼容，不误判为纯散牌流
      const hasMultiScoringPrimaryRule = def.scoringRules.some(
        (rule) => (rule.condition?.minScoringCards ?? 0) >= 2 && !rule.condition?.handTypes?.includes('high_card'),
      );
      for (let r = 0; r < def.scoringRules.length; r++) {
        const rule = def.scoringRules[r]!;
        const cond = rule.condition;
        if (rule.dynamic?.kind === 'per_non_scoring_card') {
          return true;
        }
        if (hasMultiScoringPrimaryRule) {
          continue;
        }
        if (cond?.handTypes?.includes('high_card')) {
          return true;
        }
        if (cond?.minNonScoringCards !== undefined && cond.minNonScoringCards > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

function computeManualPackAffinityMult(
  pack: ManualPackDefinition,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  affinityWeights: ReadonlyMap<HandType, number>,
): number {
  const kind: ManualPackKind = pack.kind;
  switch (kind) {
    case 'standard':
    case 'grandmaster_tome':
      return 1;
    case 'double_scroll': {
      // 双线/两对融合构筑（主亲和在 two_pair 或同时持有两对/融合引擎）更契合 4 选 2「双卷并修册」
      const twoPairWeight = affinityWeights.get('two_pair') ?? 0;
      let maxPureHighWeight = 0;
      for (const ht of HIGH_HAND_MANUAL_SET) {
        if (ht === 'full_house') continue;
        const w = affinityWeights.get(ht) ?? 0;
        if (w > maxPureHighWeight) maxPureHighWeight = w;
      }
      if (twoPairWeight >= 8 && twoPairWeight >= maxPureHighWeight) {
        return 1.55;
      }
      return 1;
    }
    case 'sect_codex':
      return player.wicks.length >= 2 ? 1.3 : player.wicks.length === 1 ? 1.15 : 1;
    case 'high_hand': {
      // 若玩家核心亲和明显指向 two_pair（如两对并蒂融合流），不额外推高不含两对的「大牌秘典」
      const twoPairWeight = affinityWeights.get('two_pair') ?? 0;
      let maxPureHighWeight = 0;
      for (const ht of HIGH_HAND_MANUAL_SET) {
        if (ht === 'full_house') continue;
        const w = affinityWeights.get(ht) ?? 0;
        if (w > maxPureHighWeight) maxPureHighWeight = w;
      }
      if (twoPairWeight >= 8 && twoPairWeight > maxPureHighWeight) {
        return 1;
      }
      let sectMult = 1;
      if (pack.affinitySects && pack.affinitySects.length > 0 && player.wicks.length > 0) {
        const uniqueAffinity = new Set<SectType>(pack.affinitySects);
        let matchedWicks = 0;
        for (let i = 0; i < player.wicks.length; i++) {
          const wick = player.wicks[i]!;
          const def = wickLookup[wick.id];
          const secondary = wick.secondarySect ?? def?.secondarySect;
          const primaryMatch = uniqueAffinity.has(wick.sect);
          const secondaryMatch =
            secondary !== undefined &&
            secondary !== wick.sect &&
            uniqueAffinity.has(secondary);
          if (primaryMatch || secondaryMatch) {
            matchedWicks += 1;
          }
        }
        if (matchedWicks >= 2) {
          sectMult = 1.55;
        } else if (matchedWicks === 1) {
          sectMult = 1.3;
        }
      }

      let highHandAffinityMult = 1;
      for (const ht of HIGH_HAND_MANUAL_SET) {
        if ((affinityWeights.get(ht) ?? 0) > 0) {
          highHandAffinityMult = 1.45;
          break;
        }
      }
      return Math.max(sectMult, highHandAffinityMult);
    }
  }
}

function computeWeaponBuildAffinityMult(
  entry: ShopWeaponEntry,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): number {
  let mult = 1;
  if (player.weapons.some((w) => w.id === entry.id && w.tier < 4)) {
    mult *= WEAPON_SHOP_AFFINITY_CONFIG.ownedMergeAffinityMult;
  }
  const affinitySects = entry.affinitySects ?? SHOP_WEAPON_SPECS_BY_ID[entry.id]?.affinitySects;
  if (affinitySects && affinitySects.length > 0 && player.wicks.length > 0) {
    const hasSectMatch = player.wicks.some((w) => {
      const secondary = w.secondarySect ?? wickLookup[w.id]?.secondarySect;
      return (
        affinitySects.includes(w.sect) ||
        (secondary !== undefined && secondary !== w.sect && affinitySects.includes(secondary))
      );
    });
    if (hasSectMatch) {
      mult *= WEAPON_SHOP_AFFINITY_CONFIG.sectAffinityMult;
    }
  }
  return mult;
}

function findHighestEligibleOwnedWeaponTier(
  ownedTiersForWeapon: readonly WeaponTier[] | undefined,
  maxRollableTier: 2 | 3,
): WeaponTier | undefined {
  if (!ownedTiersForWeapon || ownedTiersForWeapon.length === 0) {
    return undefined;
  }
  let best: WeaponTier | undefined;
  for (let i = 0; i < ownedTiersForWeapon.length; i++) {
    const t = ownedTiersForWeapon[i]!;
    if (t >= 1 && t <= maxRollableTier && (best === undefined || t > best)) {
      best = t;
    }
  }
  return best;
}

const LATE_FULL_WEAPON_MERGE_WEIGHT_MULT = 4.5;
const LATE_FULL_WEAPON_TIER_BOOST = 0.82;

function rollWeaponTier(
  night: number,
  luck: number,
  rng: Rng,
  ownedTiersForWeapon?: readonly WeaponTier[],
  matchOwnedTierBoost: number = WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost,
): WeaponTier {
  if (night <= 5) {
    return 1;
  }
  const luckBonus = Math.max(0, Math.min(0.2, luck * 0.004));
  if (night <= 12) {
    const baseTier: WeaponTier = rng.chance(0.18 + luckBonus) ? 2 : 1;
    const targetTier = findHighestEligibleOwnedWeaponTier(ownedTiersForWeapon, 2);
    if (
      targetTier !== undefined &&
      targetTier !== baseTier &&
      rng.chance(matchOwnedTierBoost)
    ) {
      return targetTier;
    }
    return baseTier;
  }
  const r = rng.next();
  const t3Chance = 0.08 + luckBonus * 0.5;
  const t2Chance = 0.34 + luckBonus;
  const baseTier: WeaponTier = r < t3Chance ? 3 : r < t3Chance + t2Chance ? 2 : 1;
  const targetTier = findHighestEligibleOwnedWeaponTier(ownedTiersForWeapon, 3);
  if (
    targetTier !== undefined &&
    targetTier !== baseTier &&
    rng.chance(matchOwnedTierBoost)
  ) {
    return targetTier;
  }
  return baseTier;
}

function generateWeaponSlot(
  slotIndex: number,
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  usedWeaponIds: Set<WeaponId>,
  pool: readonly ShopWeaponEntry[],
  wickLookup: Readonly<Record<string, WickDefinition>>,
  rng: Rng,
): WeaponShelfItem {
  const unused = pool.filter((w) => !usedWeaponIds.has(w.id));
  const candidates = unused.length > 0 ? unused : pool;
  const weaponSlotCap = Math.min(MAX_WEAPON_SLOTS, Math.max(1, player.maxWeaponSlots));
  const maxRollableTier: WeaponTier = night <= 12 ? 2 : 3;
  const isFullSlotMergeTilt =
    slotIndex === 0 &&
    night >= 10 &&
    player.weapons.length >= weaponSlotCap &&
    player.weapons.some((w) => w.tier <= maxRollableTier);
  const weighted = candidates.map((entry) => {
    let weight = computeWeaponBuildAffinityMult(entry, player, wickLookup);
    if (
      isFullSlotMergeTilt &&
      player.weapons.some((w) => w.id === entry.id && w.tier <= maxRollableTier)
    ) {
      weight *= LATE_FULL_WEAPON_MERGE_WEIGHT_MULT;
    }
    return {
      value: entry,
      weight,
    };
  });
  const chosen = weighted.every((e) => !Number.isFinite(e.weight) || e.weight <= 0)
    ? rng.pick(candidates)
    : weightedPick(weighted, rng);
  usedWeaponIds.add(chosen.id);

  const ownedTiersForWeapon: WeaponTier[] = [];
  for (let i = 0; i < player.weapons.length; i++) {
    const w = player.weapons[i]!;
    if (w.id === chosen.id && w.tier < 4) {
      ownedTiersForWeapon.push(w.tier);
    }
  }

  const tierBoost = isFullSlotMergeTilt
    ? Math.max(WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost, LATE_FULL_WEAPON_TIER_BOOST)
    : WEAPON_SHOP_AFFINITY_CONFIG.matchOwnedTierBoost;
  const tier = rollWeaponTier(night, player.stats.luck, rng, ownedTiersForWeapon, tierBoost);
  const basePrice = Math.round(chosen.basePrice * WEAPON_TIER_PRICE_MULT[tier]);
  const spec = SHOP_WEAPON_SPECS_BY_ID[chosen.id];
  const roleTag = chosen.roleTag ?? spec?.roleTag;
  const tierPerk = spec?.tierPerkByTier[tier];

  return {
    slotIndex,
    category: 'weapon',
    id: `weapon_${chosen.id}_t${tier}`,
    weaponId: chosen.id,
    tier,
    ...(roleTag ? { roleTag } : {}),
    ...(tierPerk ? { tierPerk } : {}),
    name: tier > 1 ? `${chosen.name} · T${tier}` : chosen.name,
    basePrice,
    price: applyPriceMultiplier(basePrice, priceMult),
    locked: false,
    sold: false,
    shortEffect: chosen.shortEffect,
  };
}

function generateWickSlot(
  slotIndex: number,
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  excludedWickIds: Set<string>,
  pool: readonly WickDefinition[],
  wickLookup: Readonly<Record<string, WickDefinition>>,
  rng: Rng,
  requireTwin = false,
  allowEarlyTwins = false,
): WickShelfItem {
  const twinCapped =
    WICK_SHOP_AFFINITY_CONFIG.avoidUnbuyableTwinWhenCapped &&
    countTwinWicks(player.wicks, wickLookup) >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks;
  const available = pool.filter((w) => !excludedWickIds.has(w.id));
  const buyableAvailable = twinCapped
    ? available.filter((w) => !(w.secondarySect !== undefined && w.secondarySect !== w.sect))
    : available;
  const nightEligible = buyableAvailable.filter((w) =>
    isWickEligibleForNight(w, night, player, requireTwin || allowEarlyTwins),
  );
  const effectiveBuyable = nightEligible.length > 0 ? nightEligible : buyableAvailable;
  const twinAvailable =
    requireTwin && !twinCapped
      ? effectiveBuyable.filter(
          (w) => w.secondarySect !== undefined && w.secondarySect !== w.sect,
        )
      : [];
  const candidates =
    twinAvailable.length > 0
      ? twinAvailable
      : effectiveBuyable.length > 0
        ? effectiveBuyable
        : available.length > 0
          ? available
          : pool;

  const weighted = candidates.map((w) => ({
    value: w,
    weight:
      pickRarityWeight(w.rarity, night, player.stats.luck) *
      computeWickBuildAffinityMult(w, player, wickLookup, night),
  }));
  const chosen = weighted.every((e) => !Number.isFinite(e.weight) || e.weight <= 0)
    ? rng.pick(candidates)
    : weightedPick(weighted, rng);
  excludedWickIds.add(chosen.id);

  let secondarySect: SectType | undefined =
    chosen.secondarySect !== undefined && chosen.secondarySect !== chosen.sect
      ? chosen.secondarySect
      : undefined;
  let basePrice = chosen.price;

  // 若未来开启随机并蒂词条，严格遵守 DUAL_SECT_SHOP_CONFIG 红线（禁止杂家/同门，达双并蒂上限时不生成）
  const phase = getShopPhase(night);
  const randomTwinChance = DUAL_SECT_SHOP_CONFIG.randomAffixChanceByPhase[phase];
  if (
    !twinCapped &&
    secondarySect === undefined &&
    randomTwinChance > 0 &&
    chosen.sect !== 'misc' &&
    rng.chance(randomTwinChance)
  ) {
    const otherElements = NON_MISC_ELEMENTS.filter((el) => el !== chosen.sect);
    secondarySect = rng.pick(otherElements);
    basePrice = Math.round(basePrice * DUAL_SECT_SHOP_CONFIG.randomAffixPriceMult);
  }

  const effectiveDef =
    secondarySect !== undefined && secondarySect !== chosen.secondarySect
      ? { ...chosen, secondarySect }
      : chosen;

  return {
    slotIndex,
    category: 'wick',
    id: chosen.id,
    wickId: chosen.id,
    sect: chosen.sect,
    ...(secondarySect !== undefined ? { secondarySect } : {}),
    rarity: chosen.rarity,
    isTwin: secondarySect !== undefined,
    synergyTag: deriveWickSynergyTag(effectiveDef),
    name: chosen.name,
    basePrice,
    price: applyPriceMultiplier(basePrice, priceMult),
    locked: false,
    sold: false,
    shortEffect: chosen.shortEffect,
  };
}

function generateStatItemSlot(
  slotIndex: number,
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  usedItemIds: Set<string>,
  pool: readonly ShopItemDefinition[],
  wickLookup: Readonly<Record<string, WickDefinition>>,
  rng: Rng,
): StatItemShelfItem {
  const unlockedByNight = (i: ShopItemDefinition): boolean => (i.minNight ?? 1) <= night;
  const underCap = (i: ShopItemDefinition): boolean =>
    countOwnedItem(player, i.id) < (i.maxOwned ?? Number.POSITIVE_INFINITY);

  const tier0 = pool.filter((i) => !usedItemIds.has(i.id) && unlockedByNight(i) && underCap(i));
  const tier1 =
    tier0.length > 0
      ? tier0
      : pool.filter((i) => unlockedByNight(i) && underCap(i));
  const tier2 =
    tier1.length > 0
      ? tier1
      : pool.filter((i) => !usedItemIds.has(i.id) && underCap(i));
  const unused = pool.filter((i) => !usedItemIds.has(i.id));
  const candidates = tier2.length > 0 ? tier2 : unused.length > 0 ? unused : pool;

  const weighted = candidates.map((item) => ({
    value: item,
    weight:
      pickItemRarityWeight(item.rarity, night, player.stats.luck) *
      computeItemBuildAffinityMult(item, player, wickLookup),
  }));
  const chosen = weighted.every((e) => e.weight <= 0)
    ? rng.pick(candidates)
    : weightedPick(weighted, rng);
  usedItemIds.add(chosen.id);

  return {
    slotIndex,
    category: 'item',
    id: chosen.id,
    itemId: chosen.id,
    rarity: chosen.rarity,
    ...(chosen.synergyTag !== undefined ? { synergyTag: chosen.synergyTag } : {}),
    ...(chosen.maxOwned !== undefined ? { maxOwned: chosen.maxOwned } : {}),
    name: chosen.name,
    basePrice: chosen.price,
    price: applyPriceMultiplier(chosen.price, priceMult),
    locked: false,
    sold: false,
    shortEffect: chosen.shortEffect,
  };
}

function generateCardPackSlot(
  slotIndex: number,
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  pool: readonly CardPackDefinition[],
  rng: Rng,
): CardPackShelfItem {
  const unlocked = pool.filter((pack) => pack.minNight <= night);
  const wicklessGuarded =
    night <= 2 && player.wicks.length === 0
      ? unlocked.filter(
          (pack) => pack.id !== 'pack_element_focused' && pack.kind !== 'element_focused',
        )
      : unlocked;
  const candidates =
    wicklessGuarded.length > 0 ? wicklessGuarded : unlocked.length > 0 ? unlocked : pool;

  let chosen: CardPackDefinition;
  if (candidates.length === 1) {
    chosen = candidates[0]!;
  } else {
    const weighted = candidates.map((pack) => ({
      value: pack,
      weight:
        pickCardPackRarityWeight(pack.rarity, night, player.stats.luck) *
        computeCardPackAffinityMult(pack, player, wickLookup),
    }));
    chosen = weighted.every((entry) => entry.weight <= 0)
      ? rng.pick(candidates)
      : weightedPick(weighted, rng);
  }

  return {
    slotIndex,
    category: 'card_pack',
    id: chosen.id === 'pack_standard' ? 'shop_card_pack' : chosen.id,
    packId: chosen.id,
    packKind: chosen.kind,
    rarity: chosen.rarity,
    synergyTag: chosen.synergyTag,
    guaranteedSeal: chosen.guaranteedSeal,
    name: chosen.name,
    basePrice: chosen.price,
    price: applyPriceMultiplier(chosen.price, priceMult),
    locked: false,
    sold: false,
    offerCount: chosen.offerCount,
    pickCount: chosen.pickCount,
    shortEffect: chosen.shortEffect,
  };
}

function sanitizeManualOwnLevel(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
}

function isManualHandMaxed(
  manualLevels: Readonly<Partial<Record<HandType, number>>>,
  handType: HandType,
): boolean {
  return resolveEffectiveManualLevel(handType, manualLevels).effectiveLevel >= MAX_MANUAL_LEVEL;
}

function areAllManualsMaxed(
  manualLevels: Readonly<Partial<Record<HandType, number>>>,
): boolean {
  return HAND_MANUAL_LIST.every((entry) => isManualHandMaxed(manualLevels, entry.handType));
}

function collectEligibleManualHandTypes(
  night: number,
  player: ShopPlayerSnapshot,
): HandType[] {
  const unmaxedAll = HAND_MANUAL_LIST.filter(
    (entry) => !isManualHandMaxed(player.manualLevels, entry.handType),
  ).map((entry) => entry.handType);
  if (unmaxedAll.length === 0) {
    return [];
  }

  const rankCounts = new Map<number, number>();
  let hasFiveSameRank = false;
  for (let i = 0; i < player.deck.length; i++) {
    const rank = player.deck[i]!.rank;
    const next = (rankCounts.get(rank) ?? 0) + 1;
    rankCounts.set(rank, next);
    if (next >= 5) {
      hasFiveSameRank = true;
    }
  }

  const eligible = unmaxedAll.filter(
    (handType) => handType !== 'five_of_a_kind' || night >= 10 || hasFiveSameRank,
  );

  // 若前 9 种牌型均已满 Lv.15 且仅剩五条未满级，回退至未满级全集（绝不塞回满级牌型）
  return eligible.length > 0 ? eligible : unmaxedAll;
}

/**
 * 统计当前玩家构筑对各牌型诀谱的亲和权重（已装备灯芯条件/规则修正 > 门派招牌牌型 > 当前最高等级诀谱）。
 */
function collectManualAffinityWeights(
  eligible: readonly HandType[],
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
): Map<HandType, number> {
  const eligibleSet = new Set<HandType>(eligible);
  const weights = new Map<HandType, number>();
  const addWeight = (ht: HandType, delta: number): void => {
    if (!eligibleSet.has(ht) || delta <= 0) return;
    weights.set(ht, (weights.get(ht) ?? 0) + delta);
  };

  // 1. 已装备灯芯的牌型倾向与门派招牌牌型
  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickLookup[wick.id];

    // 1a. 灯芯计分规则显式指向的牌型
    const isDualSectWick =
      (wick.secondarySect ?? def?.secondarySect) !== undefined &&
      (wick.secondarySect ?? def?.secondarySect) !== wick.sect;
    if (def?.scoringRules) {
      const hasMultiScoringPrimaryRule = def.scoringRules.some(
        (rule) =>
          (rule.condition?.minScoringCards ?? 0) >= 2 &&
          !rule.condition?.handTypes?.includes('high_card'),
      );
      const hasHighImpactHandRule = def.scoringRules.some(
        (rule) =>
          (rule.condition?.handTypes?.length ?? 0) > 0 &&
          ((rule.extraCasts ?? 0) > 0 || (rule.mulMult !== undefined && rule.mulMult > 1)),
      );
      for (let r = 0; r < def.scoringRules.length; r++) {
        const rule = def.scoringRules[r]!;
        const cond = rule.condition;
        if (cond?.handTypes) {
          const isConsolationPairRule =
            hasHighImpactHandRule &&
            cond.handTypes.length === 1 &&
            cond.handTypes[0] === 'pair' &&
            (rule.extraCasts ?? 0) === 0 &&
            (rule.mulMult === undefined || rule.mulMult <= 1);
          const isSecondaryHighCardBranch =
            hasMultiScoringPrimaryRule &&
            cond.handTypes.length === 1 &&
            cond.handTypes[0] === 'high_card';
          const baseRuleWeight = isConsolationPairRule || isSecondaryHighCardBranch
            ? 1
            : (rule.extraCasts ?? 0) > 0 || (rule.mulMult !== undefined && rule.mulMult > 1)
              ? 6
              : 5;
          for (let h = 0; h < cond.handTypes.length; h++) {
            const ht = cond.handTypes[h]!;
            const scaled =
              ht === 'five_of_a_kind' || ht === 'straight_flush'
                ? Math.min(2, baseRuleWeight)
                : ht === 'four_of_a_kind'
                  ? Math.min(3, baseRuleWeight)
                  : baseRuleWeight;
            addWeight(ht, scaled);
          }
        }
        if (cond?.requiresFusion || (cond?.fusionTypes && cond.fusionTypes.length > 0)) {
          const fusionWeight = isDualSectWick ? 6 : 4;
          addWeight('two_pair', fusionWeight);
          addWeight('full_house', fusionWeight);
        }
        if (
          rule.dynamic?.kind === 'per_non_scoring_card' ||
          (cond?.minNonScoringCards !== undefined &&
            cond.minNonScoringCards > 0 &&
            (!cond.handTypes || cond.handTypes.length === 0))
        ) {
          addWeight('high_card', 3);
          addWeight('three_of_a_kind', 3);
        }
      }
    }

    // 1b. 灯芯规则修正（四张顺 / 四张同素 / 跳顺 / 对子融合 / 全牌计分）
    const mod = def?.ruleModifiers;
    if (mod) {
      if (mod.straightMinCards !== undefined || mod.straightMaxGap !== undefined) {
        addWeight('straight', 6);
        addWeight('straight_flush', 3);
      }
      if (mod.flushMinCards !== undefined) {
        addWeight('flush', 6);
        addWeight('straight_flush', 3);
      }
      if (mod.allowPairFusion) {
        addWeight('pair', 1);
        addWeight('two_pair', 6);
        addWeight('full_house', 4);
      }
      if (mod.allCardsScore) {
        addWeight('high_card', 3);
        addWeight('three_of_a_kind', 3);
      }
    }

    // 1c. 门派招牌牌型（优先读取 SECTS.tiers[].handTypeBonus，同时叠加默认门派签名表；并蒂灯芯以融合两对/葫芦为主导，减弱单门散牌/纯色噪音）
    const sects: SectType[] = [wick.sect];
    const sec = wick.secondarySect ?? def?.secondarySect;
    if (sec && sec !== wick.sect) {
      sects.push(sec);
    }
    for (let s = 0; s < sects.length; s++) {
      const sectId = sects[s]!;
      const sectDef = SECTS[sectId];
      const sectHandTypes = new Set<HandType>();
      if (sectDef) {
        for (let t = 0; t < sectDef.tiers.length; t++) {
          const htb = sectDef.tiers[t]!.handTypeBonus;
          if (htb && htb.handTypes.length > 0) {
            for (let h = 0; h < htb.handTypes.length; h++) {
              sectHandTypes.add(htb.handTypes[h]!);
            }
          }
        }
      }
      if (sectHandTypes.size === 0) {
        const sigs = SECT_SIGNATURE_HAND_TYPES[sectId];
        for (let h = 0; h < sigs.length; h++) {
          sectHandTypes.add(sigs[h]!);
        }
      }
      for (const ht of sectHandTypes) {
        const baseSectWeight =
          ht === 'straight_flush' || ht === 'five_of_a_kind'
            ? 1
            : ht === 'four_of_a_kind'
              ? 2
              : 4;
        const weight = isDualSectWick ? Math.min(1, baseSectWeight) : baseSectWeight;
        addWeight(ht, weight);
      }
    }
  }

  // 2. 当前最高等级诀谱倾斜（鼓励玩家继续深挖已投入的牌型路线）
  let maxLevel = 1;
  for (let i = 0; i < eligible.length; i++) {
    const lv = player.manualLevels[eligible[i]!] ?? 1;
    if (lv > maxLevel) {
      maxLevel = lv;
    }
  }
  if (maxLevel > 1) {
    for (let i = 0; i < eligible.length; i++) {
      const ht = eligible[i]!;
      const lv = player.manualLevels[ht] ?? 1;
      if (lv === maxLevel) {
        addWeight(ht, (lv - 1) * 4);
      }
    }
  }

  return weights;
}

interface RollManualPackOptions {
  readonly offerCount?: number;
  readonly guaranteedAffinityCount?: number;
  readonly highHandOnly?: boolean;
  readonly excludeHighCardUnlessBuild?: boolean;
}

function partitionManualEligiblePool(
  eligible: readonly HandType[],
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  options?: Pick<RollManualPackOptions, 'highHandOnly' | 'excludeHighCardUnlessBuild'>,
): { readonly preferred: readonly HandType[]; readonly fallback: readonly HandType[] } {
  const unmaxed = eligible.filter((ht) => !isManualHandMaxed(player.manualLevels, ht));
  if (options?.highHandOnly) {
    return {
      preferred: unmaxed.filter((ht) => HIGH_HAND_MANUAL_SET.has(ht)),
      fallback: unmaxed.filter((ht) => !HIGH_HAND_MANUAL_SET.has(ht)),
    };
  }
  if (options?.excludeHighCardUnlessBuild && !hasHighCardBuildAffinity(player, wickLookup)) {
    return {
      preferred: unmaxed.filter((ht) => ht !== 'high_card'),
      fallback: unmaxed.filter((ht) => ht === 'high_card'),
    };
  }
  return { preferred: unmaxed, fallback: [] };
}

function filterManualEligiblePool(
  eligible: readonly HandType[],
  offerCount: number,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  options?: Pick<RollManualPackOptions, 'highHandOnly' | 'excludeHighCardUnlessBuild'>,
): readonly HandType[] {
  const { preferred, fallback } = partitionManualEligiblePool(
    eligible,
    player,
    wickLookup,
    options,
  );
  if (preferred.length >= offerCount) {
    return preferred;
  }
  return fallback.length > 0 ? [...preferred, ...fallback] : preferred;
}

/**
 * 为秘籍卷轴生成不重复的未满级诀谱候选（自动排除生效等级 `>= MAX_MANUAL_LEVEL` 的自身/永久继承满级牌型）：
 * 按卷轴配置优先从 `highHandOnly` / 非散牌子集抽取（含 1–2 本构筑亲和诀谱）；
 * 若优先子集不足 `offerCount`，先用完所有未满级优先牌型，再用其余未满级牌型补足，绝不塞回满级牌型。
 */
function rollManualPackChoices(
  night: number,
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  rng: Rng,
  options?: RollManualPackOptions,
): HandType[] {
  const offerCount = Math.max(1, Math.floor(options?.offerCount ?? MANUAL_PACK_OFFER_COUNT));
  const guaranteedAffinityCount = Math.max(
    0,
    Math.min(offerCount, Math.floor(options?.guaranteedAffinityCount ?? 1)),
  );
  const eligible = collectEligibleManualHandTypes(night, player);
  if (eligible.length === 0) {
    return [];
  }
  const { preferred, fallback } = partitionManualEligiblePool(
    eligible,
    player,
    wickLookup,
    options,
  );
  const primaryPool = preferred.length > 0 ? preferred : fallback;
  const secondaryPool = preferred.length > 0 && preferred.length < offerCount ? fallback : [];
  const combinedPool = secondaryPool.length > 0 ? [...primaryPool, ...secondaryPool] : primaryPool;
  const affinityWeights = collectManualAffinityWeights(combinedPool, player, wickLookup);

  const chosen: HandType[] = [];
  let remainingAffinity = guaranteedAffinityCount;

  const fillFromTier = (tierPool: readonly HandType[]): void => {
    if (tierPool.length === 0 || chosen.length >= offerCount) return;
    while (remainingAffinity > 0 && chosen.length < offerCount) {
      const weightedEntries = tierPool
        .filter((ht) => !chosen.includes(ht) && (affinityWeights.get(ht) ?? 0) > 0)
        .map((ht) => ({ value: ht, weight: affinityWeights.get(ht)! }));
      if (weightedEntries.length === 0) {
        break;
      }
      chosen.push(weightedPick(weightedEntries, rng));
      remainingAffinity -= 1;
    }
    while (chosen.length < offerCount) {
      const remaining = tierPool.filter((ht) => !chosen.includes(ht));
      if (remaining.length === 0) break;
      chosen.push(rng.pick(remaining));
    }
  };

  fillFromTier(primaryPool);
  fillFromTier(secondaryPool);

  return chosen;
}

/**
 * 从玩家已装备的非杂家灯芯中统计主元素亲和（无非杂家灯芯时返回 null）。
 */
function resolveDominantWickElement(
  player: ShopPlayerSnapshot,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  rng: Rng,
): ElementType | null {
  const counts: Record<ElementType, number> = {
    ember: 0,
    frost: 0,
    thunder: 0,
    shadow: 0,
  };
  let total = 0;

  for (let i = 0; i < player.wicks.length; i++) {
    const wick = player.wicks[i]!;
    const def = wickLookup[wick.id];
    const primary = wick.sect;
    if (primary !== 'misc') {
      counts[primary] += 1;
      total += 1;
    }
    const sec = wick.secondarySect ?? def?.secondarySect;
    if (sec !== undefined && sec !== 'misc' && sec !== primary) {
      counts[sec] += 1;
      total += 1;
    }
  }

  if (total === 0) {
    return null;
  }

  let maxCount = 0;
  for (let i = 0; i < ELEMENTS.length; i++) {
    const c = counts[ELEMENTS[i]!];
    if (c > maxCount) maxCount = c;
  }
  const topElements = ELEMENTS.filter((el) => counts[el] === maxCount);
  return topElements.length === 1 ? topElements[0]! : rng.pick(topElements);
}

function generateManualSlot(
  slotIndex: number,
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  wickLookup: Readonly<Record<string, WickDefinition>>,
  manualPackPool: readonly ManualPackDefinition[],
  rng: Rng,
): ManualShelfItem {
  const effectivePool = manualPackPool.length > 0 ? manualPackPool : MANUAL_PACK_CATALOG;
  const unlocked = effectivePool.filter((pack) => pack.minNight <= night);
  const wicklessGuarded =
    night <= 2 && player.wicks.length === 0
      ? unlocked.filter((pack) => pack.id !== 'manual_sect_codex' && pack.kind !== 'sect_codex')
      : unlocked;
  const candidates =
    wicklessGuarded.length > 0
      ? wicklessGuarded
      : unlocked.length > 0
        ? unlocked
        : effectivePool;

  const baseEligible = collectEligibleManualHandTypes(night, player);
  const baseAffinityWeights = collectManualAffinityWeights(baseEligible, player, wickLookup);

  let chosen: ManualPackDefinition;
  if (candidates.length === 1) {
    // 关键第 1 夜确定性快路径：仅 1 本卷轴解锁时不消耗任何 RNG 抽取
    chosen = candidates[0]!;
  } else {
    const weighted = candidates.map((pack) => ({
      value: pack,
      weight:
        pickManualPackRarityWeight(pack.rarity, night, player.stats.luck) *
        computeManualPackAffinityMult(pack, player, wickLookup, baseAffinityWeights),
    }));
    chosen = weighted.every((entry) => entry.weight <= 0)
      ? rng.pick(candidates)
      : weightedPick(weighted, rng);
  }

  const featuredPool = filterManualEligiblePool(
    baseEligible,
    chosen.offerCount,
    player,
    wickLookup,
    chosen,
  );
  const featuredAffinityWeights =
    featuredPool === baseEligible
      ? baseAffinityWeights
      : collectManualAffinityWeights(featuredPool, player, wickLookup);

  let featuredHandType: HandType = featuredPool[0] ?? 'pair';
  let bestWeight = -1;
  for (let i = 0; i < featuredPool.length; i++) {
    const ht = featuredPool[i]!;
    const w = featuredAffinityWeights.get(ht) ?? 0;
    if (w > bestWeight) {
      bestWeight = w;
      featuredHandType = ht;
    }
  }

  return {
    slotIndex,
    category: 'manual',
    id: chosen.id === 'manual_standard' ? 'shop_manual_pack' : chosen.id,
    packId: chosen.id,
    packKind: chosen.kind,
    rarity: chosen.rarity,
    levelsPerPick: chosen.levelsPerPick,
    synergyTag: chosen.synergyTag,
    handType: featuredHandType,
    manualName: chosen.name,
    name: chosen.name,
    basePrice: chosen.price,
    price: applyPriceMultiplier(chosen.price, priceMult),
    locked: false,
    sold: false,
    offerCount: chosen.offerCount,
    pickCount: chosen.pickCount,
    shortEffect: chosen.shortEffect,
  };
}

function generateShelfSlots(
  night: number,
  player: ShopPlayerSnapshot,
  priceMult: number,
  preservedBySlot: ReadonlyMap<number, ShopShelfItem>,
  rng: Rng,
  config?: ShopConfig,
  guaranteedFirstWickTwin = false,
): ShopShelfItem[] {
  const weaponPool = resolveWeaponPool(config);
  const wickPool = resolveWickPool(config, player.walkerId);
  const itemPool = resolveItemPool(config);
  const cardPackPool = resolveCardPackPool(config);
  const manualPackPool = resolveManualPackPool(config);
  const wickLookup = buildWickLookup(config);
  const firstWickSlotIndex = SHELF_SLOT_CATEGORIES.indexOf('wick');

  const usedWeaponIds = new Set<WeaponId>();
  const excludedWickIds = new Set<string>(player.wicks.map((w) => w.id));
  const usedItemIds = new Set<string>();

  // 先登记所有保留槽位的已占用 ID，避免新生成的槽位与之重名
  for (const preserved of preservedBySlot.values()) {
    if (preserved.category === 'weapon') {
      usedWeaponIds.add(preserved.weaponId);
    } else if (preserved.category === 'wick') {
      excludedWickIds.add(preserved.wickId);
    } else if (preserved.category === 'item') {
      usedItemIds.add(preserved.itemId);
    }
  }

  const slots: ShopShelfItem[] = [];
  for (let slotIndex = 0; slotIndex < SHELF_SLOT_CATEGORIES.length; slotIndex++) {
    const preserved = preservedBySlot.get(slotIndex);
    if (preserved) {
      slots.push(preserved);
      continue;
    }

    const category = SHELF_SLOT_CATEGORIES[slotIndex]!;
    switch (category) {
      case 'weapon':
        slots.push(
          generateWeaponSlot(
            slotIndex,
            night,
            player,
            priceMult,
            usedWeaponIds,
            weaponPool,
            wickLookup,
            rng,
          ),
        );
        break;
      case 'wick':
        slots.push(
          generateWickSlot(
            slotIndex,
            night,
            player,
            priceMult,
            excludedWickIds,
            wickPool,
            wickLookup,
            rng,
            guaranteedFirstWickTwin && slotIndex === firstWickSlotIndex,
            guaranteedFirstWickTwin,
          ),
        );
        break;
      case 'item':
        slots.push(
          generateStatItemSlot(
            slotIndex,
            night,
            player,
            priceMult,
            usedItemIds,
            itemPool,
            wickLookup,
            rng,
          ),
        );
        break;
      case 'card_pack':
        slots.push(
          generateCardPackSlot(
            slotIndex,
            night,
            player,
            priceMult,
            wickLookup,
            cardPackPool,
            rng,
          ),
        );
        break;
      case 'manual':
        slots.push(
          generateManualSlot(
            slotIndex,
            night,
            player,
            priceMult,
            wickLookup,
            manualPackPool,
            rng,
          ),
        );
        break;
    }
  }

  return slots;
}

/**
 * 开启第 night 夜后的夜市，生成精确 8 格货架（武器×2、灯芯×2、道具×2、符牌包×1、诀谱×1）。
 * - 跨夜保留 previousLockedSlots 中未售出且锁定的有效商品到原槽位（跨夜兑现后重置 locked: false）。
 * - 若跨夜锁定的灯芯已被玩家装备，则自动丢弃并重刷，避免死槽。
 */
export function openNightShop(
  night: number,
  player: ShopPlayerSnapshot,
  previousLockedSlots: readonly ShopShelfItem[],
  rng: Rng,
  config?: ShopConfig,
): ShopState {
  const safeNight = Math.max(1, Math.floor(night));
  const wickLookup = buildWickLookup(config);
  const externalPriceMult = resolveExternalPriceMult(config);
  const incineratePriceMult = resolveIncineratePriceMult(config);
  const minDeckSize = resolveMinDeckSize(config);
  const guaranteedFirstWickTwin = resolveGuaranteedFirstWickTwin(config);
  const maxInterestOverride = resolveMaxInterestOverride(config);
  const allHandBaseMultBonus = resolveAllHandBaseMultBonus(config);
  const lampTier = resolveShopLampTier(config);
  const bossHpMult = resolveShopBossHpMult(config);
  const priceMult = computeShopPriceMult(player, wickLookup, externalPriceMult);
  const equippedWickIds = new Set(player.wicks.map((w) => w.id));
  const twinCapped =
    WICK_SHOP_AFFINITY_CONFIG.avoidUnbuyableTwinWhenCapped &&
    countTwinWicks(player.wicks, wickLookup) >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks;
  const itemPool = resolveItemPool(config);
  const itemPoolById = new Map<string, ShopItemDefinition>(itemPool.map((item) => [item.id, item]));

  const preservedBySlot = new Map<number, ShopShelfItem>();
  for (let i = 0; i < previousLockedSlots.length; i++) {
    const prev = previousLockedSlots[i]!;
    if (!prev.locked || prev.sold) continue;
    if (prev.slotIndex < 0 || prev.slotIndex >= SHELF_SLOT_CATEGORIES.length) continue;
    if (SHELF_SLOT_CATEGORIES[prev.slotIndex] !== prev.category) continue;
    if (prev.category === 'weapon') {
      const spec = SHOP_WEAPON_SPECS_BY_ID[prev.weaponId];
      const roleTag = prev.roleTag ?? spec?.roleTag;
      const tierPerk = prev.tierPerk ?? spec?.tierPerkByTier[prev.tier];
      preservedBySlot.set(prev.slotIndex, {
        ...prev,
        ...(roleTag ? { roleTag } : {}),
        ...(tierPerk ? { tierPerk } : {}),
        price: applyPriceMultiplier(prev.basePrice, priceMult),
        locked: false,
        sold: false,
      });
      continue;
    }
    if (prev.category === 'wick') {
      const def = wickLookup[prev.wickId];
      const isTwinSlot =
        prev.isTwin ||
        (prev.secondarySect !== undefined && prev.secondarySect !== prev.sect) ||
        (def?.secondarySect !== undefined && def.secondarySect !== def.sect);
      if (equippedWickIds.has(prev.wickId) || (twinCapped && isTwinSlot)) {
        continue;
      }
      const synergyTag = prev.synergyTag ?? (def ? deriveWickSynergyTag(def) : undefined);
      preservedBySlot.set(prev.slotIndex, {
        ...prev,
        ...(synergyTag !== undefined ? { synergyTag } : {}),
        price: applyPriceMultiplier(prev.basePrice, priceMult),
        locked: false,
        sold: false,
      });
      continue;
    }
    if (prev.category === 'item') {
      const maxOwned = itemPoolById.get(prev.itemId)?.maxOwned ?? prev.maxOwned;
      if (maxOwned !== undefined && countOwnedItem(player, prev.itemId) >= maxOwned) {
        continue;
      }
    }

    preservedBySlot.set(prev.slotIndex, {
      ...prev,
      price: applyPriceMultiplier(prev.basePrice, priceMult),
      locked: false,
      sold: false,
    });
  }

  const slots = generateShelfSlots(
    safeNight,
    player,
    priceMult,
    preservedBySlot,
    rng,
    config,
    guaranteedFirstWickTwin,
  );

  return {
    night: safeNight,
    slots,
    rerollCount: 0,
    incinerateCountThisNight: 0,
    totalIncinerateCount: player.totalIncinerateCount ?? 0,
    totalAddCardCount: player.totalAddCardCount ?? 0,
    totalApplySealCount: player.totalApplySealCount ?? 0,
    dyeCountThisNight: 0,
    tuneCountThisNight: 0,
    duplicateCountThisNight: 0,
    dyeCountThisRun: player.dyeCountThisRun ?? 0,
    tuneCountThisRun: player.tuneCountThisRun ?? 0,
    duplicateCountThisRun: player.duplicateCountThisRun ?? 0,
    priceMult,
    externalPriceMult,
    incineratePriceMult,
    minDeckSize,
    ...(guaranteedFirstWickTwin ? { guaranteedFirstWickTwin: true } : {}),
    ...(maxInterestOverride !== undefined ? { maxInterestOverride } : {}),
    ...(allHandBaseMultBonus !== undefined ? { allHandBaseMultBonus } : {}),
    ...(lampTier !== undefined ? { lampTier } : {}),
    ...(bossHpMult !== undefined ? { bossHpMult } : {}),
    freeFirstReroll: countEquippedSects(player.wicks, wickLookup).misc >= 5,
    pendingCardPack: null,
    pendingManualPack: null,
  };
}

/**
 * 切换指定货架槽位的锁定状态（已售出或越界槽位保持不变）。
 */
export function toggleLockSlot(state: ShopState, slotIndex: number): ShopState {
  if (
    !Number.isInteger(slotIndex) ||
    slotIndex < 0 ||
    slotIndex >= state.slots.length
  ) {
    return state;
  }
  const target = state.slots[slotIndex]!;
  if (target.sold) {
    return state;
  }
  const nextSlots = state.slots.slice();
  nextSlots[slotIndex] = {
    ...target,
    locked: !target.locked,
  };
  return {
    ...state,
    slots: nextSlots,
  };
}

function failAction(
  error: ShopActionErrorCode,
  reason: string,
  state: ShopState,
  player: ShopPlayerSnapshot,
): {
  readonly ok: false;
  readonly error: ShopActionErrorCode;
  readonly reason: string;
  readonly state: ShopState;
  readonly player: ShopPlayerSnapshot;
} {
  return { ok: false, error, reason, state, player };
}

function guardNoPendingPack(
  state: ShopState,
  player: ShopPlayerSnapshot,
): ReturnType<typeof failAction> | null {
  if (state.pendingCardPack !== null) {
    return failAction(
      'PENDING_CARD_PACK',
      '请先完成或跳过当前符牌包选择',
      state,
      player,
    );
  }
  if (state.pendingManualPack !== null) {
    return failAction(
      'PENDING_MANUAL_PACK',
      '请先完成或跳过当前秘籍卷轴选择',
      state,
      player,
    );
  }
  return null;
}

/**
 * 刷新夜市货架：按递增刷新价扣墨滴，保留所有已锁定未售槽位（维持 locked: true），重刷其余槽位。
 */
export function rerollShop(
  state: ShopState,
  player: ShopPlayerSnapshot,
  rng: Rng,
  config?: ShopConfig,
): ShopActionResult<{ readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }

  const syncedState = syncShopPriceMult(state, player, config);
  const cost = getCurrentRerollPrice(syncedState, player, config);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `刷新需要 ${cost} 墨滴，当前仅持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const wickLookup = buildWickLookup(config);
  const equippedWickIds = new Set(player.wicks.map((w) => w.id));
  const twinCapped =
    WICK_SHOP_AFFINITY_CONFIG.avoidUnbuyableTwinWhenCapped &&
    countTwinWicks(player.wicks, wickLookup) >= DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks;
  const itemPool = resolveItemPool(config);
  const itemPoolById = new Map<string, ShopItemDefinition>(itemPool.map((item) => [item.id, item]));
  const preservedBySlot = new Map<number, ShopShelfItem>();
  for (let i = 0; i < syncedState.slots.length; i++) {
    const slot = syncedState.slots[i]!;
    if (slot.locked && !slot.sold) {
      if (slot.category === 'wick') {
        const def = wickLookup[slot.wickId];
        const isTwinSlot =
          slot.isTwin ||
          (slot.secondarySect !== undefined && slot.secondarySect !== slot.sect) ||
          (def?.secondarySect !== undefined && def.secondarySect !== def.sect);
        if (equippedWickIds.has(slot.wickId) || (twinCapped && isTwinSlot)) {
          continue;
        }
      }
      if (slot.category === 'item') {
        const maxOwned = itemPoolById.get(slot.itemId)?.maxOwned ?? slot.maxOwned;
        if (maxOwned !== undefined && countOwnedItem(player, slot.itemId) >= maxOwned) {
          continue;
        }
      }
      preservedBySlot.set(slot.slotIndex, slot);
    }
  }

  const nextSlots = generateShelfSlots(
    syncedState.night,
    player,
    syncedState.priceMult,
    preservedBySlot,
    rng,
    config,
    resolveGuaranteedFirstWickTwin(config, syncedState),
  );

  const nextState: ShopState = {
    ...syncedState,
    slots: nextSlots,
    rerollCount: syncedState.rerollCount + 1,
  };
  const nextPlayer: ShopPlayerSnapshot = {
    ...player,
    inkDrops: player.inkDrops - cost,
  };

  return {
    ok: true,
    state: nextState,
    player: nextPlayer,
    cost,
  };
}

/**
 * 尝试向武器栏加入武器或触发同名同阶 T1→T4 级联合成升阶。
 * 满槽时若能与栏内同名同阶武器合成，依然允许购买并升阶。
 */
export function tryAddOrMergeWeapon(
  weapons: readonly WeaponInstance[],
  incoming: WeaponInstance,
  maxWeaponSlots: number,
): {
  readonly ok: true;
  readonly weapons: WeaponInstance[];
  readonly merged: boolean;
  readonly resultingTier: WeaponTier;
} | {
  readonly ok: false;
} {
  const next = weapons.map((w) => ({ ...w }));
  let currentTier: WeaponTier = incoming.tier;
  let merged = false;

  // 先尝试与已有同名同阶（< 4）武器合成，并支持合成后的级联升阶（例如 T1+T1 -> T2，若已有 T2 则再合成 T3）
  while (currentTier < 4) {
    const matchIdx = next.findIndex(
      (w) => w.id === incoming.id && w.tier === currentTier,
    );
    if (matchIdx === -1) {
      break;
    }
    next.splice(matchIdx, 1);
    currentTier = (currentTier + 1) as WeaponTier;
    merged = true;
  }

  if (merged) {
    next.push({
      id: incoming.id,
      tier: currentTier,
      cooldownRemaining: 0,
    });
    return {
      ok: true,
      weapons: next,
      merged: true,
      resultingTier: currentTier,
    };
  }

  if (next.length >= maxWeaponSlots) {
    return { ok: false };
  }

  next.push({
    id: incoming.id,
    tier: incoming.tier,
    cooldownRemaining: 0,
  });
  return {
    ok: true,
    weapons: next,
    merged: false,
    resultingTier: incoming.tier,
  };
}

function countSameSignatureCopies(
  deck: readonly Card[],
  element: ElementType,
  rank: number,
): number {
  let count = 0;
  for (let i = 0; i < deck.length; i++) {
    const c = deck[i]!;
    if (c.element === element && c.rank === rank) {
      count += 1;
    }
  }
  return count;
}

function rollSealForPackCard(
  night: number,
  luck: number,
  guaranteedSeal: boolean,
  rng: Rng,
): ActiveWaxSeal | 'none' {
  if (guaranteedSeal) {
    return rng.pick(WAX_SEAL_ORDER);
  }
  // 夜数越高或幸运越高，开出带蜡封好牌的概率略微提升（基准 8%，上限 45%）
  const sealChance = Math.min(
    0.45,
    0.08 + Math.max(0, night - 1) * 0.012 + Math.max(0, luck) * 0.005,
  );
  return rng.chance(sealChance) ? rng.pick(WAX_SEAL_ORDER) : 'none';
}

interface RollCardConstraints {
  readonly night: number;
  readonly luck: number;
  readonly seq: number;
  readonly idPrefix: string;
  readonly deck: readonly Card[];
  readonly existingChoices: readonly Card[];
  readonly forcedElement?: ElementType | null;
  readonly preferredElement?: ElementType | null;
  readonly forcedRank?: number | null;
  readonly excludedElements?: ReadonlySet<ElementType>;
  readonly excludedRanks?: ReadonlySet<number>;
  readonly guaranteedSeal?: boolean;
  /** 多选符牌包（如 4 选 2）下优先避免在候选池内叠满 6 张同色同点副本 */
  readonly reserveChoiceCopies?: boolean;
}

function rollCardWithConstraints(
  constraints: RollCardConstraints,
  rng: Rng,
): Card {
  const {
    night,
    luck,
    seq,
    idPrefix,
    deck,
    existingChoices,
    forcedElement = null,
    preferredElement = null,
    forcedRank = null,
    excludedElements,
    excludedRanks,
    guaranteedSeal = false,
    reserveChoiceCopies = false,
  } = constraints;

  const isUnderDeckCap = (el: ElementType, r: number): boolean =>
    countSameSignatureCopies(deck, el, r) < MAX_SAME_ELEMENT_RANK_COPIES;

  const isUnderEffectiveCap = (el: ElementType, r: number): boolean => {
    const deckCount = countSameSignatureCopies(deck, el, r);
    if (deckCount >= MAX_SAME_ELEMENT_RANK_COPIES) return false;
    if (!reserveChoiceCopies) return true;
    return (
      deckCount + countSameSignatureCopies(existingChoices, el, r) <
      MAX_SAME_ELEMENT_RANK_COPIES
    );
  };

  const collectAnyUncapped = (
    capFn: (el: ElementType, r: number) => boolean,
    respectExclusions: boolean,
  ): { readonly element: ElementType; readonly rank: number }[] => {
    const pairs: { readonly element: ElementType; readonly rank: number }[] = [];
    for (let eIdx = 0; eIdx < NON_MISC_ELEMENTS.length; eIdx++) {
      const el = NON_MISC_ELEMENTS[eIdx]!;
      if (respectExclusions && excludedElements?.has(el)) continue;
      for (let r = 1; r <= 10; r++) {
        if (respectExclusions && excludedRanks?.has(r)) continue;
        if (capFn(el, r)) {
          pairs.push({ element: el, rank: r });
        }
      }
    }
    return pairs;
  };

  let element: ElementType | null = null;
  let rank: number | null = null;

  if (forcedElement !== null && forcedRank !== null) {
    if (isUnderEffectiveCap(forcedElement, forcedRank)) {
      element = forcedElement;
      rank = forcedRank;
    } else if (isUnderDeckCap(forcedElement, forcedRank)) {
      element = forcedElement;
      rank = forcedRank;
    } else {
      const altEls = NON_MISC_ELEMENTS.filter(
        (el) => !excludedElements?.has(el) && isUnderEffectiveCap(el, forcedRank),
      );
      if (altEls.length > 0) {
        element = rng.pick(altEls);
        rank = forcedRank;
      } else {
        const altElsDeck = NON_MISC_ELEMENTS.filter((el) => isUnderDeckCap(el, forcedRank));
        if (altElsDeck.length > 0) {
          element = rng.pick(altElsDeck);
          rank = forcedRank;
        }
      }
    }
  } else if (forcedElement !== null) {
    const strictRanks: number[] = [];
    const relaxedRanks: number[] = [];
    const deckOnlyRanks: number[] = [];
    for (let r = 1; r <= 10; r++) {
      if (isUnderEffectiveCap(forcedElement, r)) {
        relaxedRanks.push(r);
        if (!excludedRanks?.has(r)) {
          strictRanks.push(r);
        }
      }
      if (isUnderDeckCap(forcedElement, r)) {
        deckOnlyRanks.push(r);
      }
    }
    if (strictRanks.length > 0) {
      element = forcedElement;
      rank = rng.pick(strictRanks);
    } else if (relaxedRanks.length > 0) {
      element = forcedElement;
      rank = rng.pick(relaxedRanks);
    } else if (deckOnlyRanks.length > 0) {
      element = forcedElement;
      rank = rng.pick(deckOnlyRanks);
    }
  } else if (forcedRank !== null) {
    const strictEls = NON_MISC_ELEMENTS.filter(
      (el) => !excludedElements?.has(el) && isUnderEffectiveCap(el, forcedRank),
    );
    const relaxedEls = NON_MISC_ELEMENTS.filter((el) => isUnderEffectiveCap(el, forcedRank));
    const deckOnlyEls = NON_MISC_ELEMENTS.filter((el) => isUnderDeckCap(el, forcedRank));
    const chosenPool =
      strictEls.length > 0 ? strictEls : relaxedEls.length > 0 ? relaxedEls : deckOnlyEls;
    if (chosenPool.length > 0) {
      element =
        preferredElement !== null && chosenPool.includes(preferredElement)
          ? preferredElement
          : rng.pick(chosenPool);
      rank = forcedRank;
    }
  } else {
    const candidateEl =
      preferredElement !== null && rng.chance(CARD_PACK_ELEMENT_AFFINITY_CHANCE)
        ? preferredElement
        : rng.pick(NON_MISC_ELEMENTS);
    const candidateRank = rng.nextInt(1, 10);

    if (
      isUnderEffectiveCap(candidateEl, candidateRank) &&
      !excludedElements?.has(candidateEl) &&
      !excludedRanks?.has(candidateRank)
    ) {
      element = candidateEl;
      rank = candidateRank;
    } else if (!excludedElements?.has(candidateEl)) {
      const sameElRanks: number[] = [];
      for (let r = 1; r <= 10; r++) {
        if (!excludedRanks?.has(r) && isUnderEffectiveCap(candidateEl, r)) {
          sameElRanks.push(r);
        }
      }
      if (sameElRanks.length > 0) {
        element = candidateEl;
        rank = rng.pick(sameElRanks);
      }
    }
  }

  if (element === null || rank === null) {
    const fallbackPools = [
      collectAnyUncapped(isUnderEffectiveCap, true),
      collectAnyUncapped(isUnderEffectiveCap, false),
      collectAnyUncapped(isUnderDeckCap, true),
      collectAnyUncapped(isUnderDeckCap, false),
    ];
    const pool = fallbackPools.find((p) => p.length > 0);
    if (pool && pool.length > 0) {
      const picked = rng.pick(pool);
      element = picked.element;
      rank = picked.rank;
    } else {
      element = forcedElement ?? rng.pick(NON_MISC_ELEMENTS);
      rank = forcedRank ?? rng.nextInt(1, 10);
    }
  }

  const seal = rollSealForPackCard(night, luck, guaranteedSeal, rng);
  const allExisting = existingChoices.length > 0 ? [...deck, ...existingChoices] : deck;
  const id = resolveUniqueCardId(allExisting, `${idPrefix}_n${night}_${seq}`);

  return {
    id,
    element,
    rank,
    seal,
  };
}

export interface StraightScrollWindowAnalysis {
  readonly windowLen: number;
  readonly poolWindows: readonly {
    readonly start: number;
    readonly missingCount: number;
    readonly totalCopies: number;
    readonly valid: boolean;
    readonly weight: number;
  }[];
  readonly topWindows: readonly {
    readonly start: number;
    readonly missingCount: number;
    readonly totalCopies: number;
    readonly valid: boolean;
    readonly weight: number;
  }[];
  readonly isUniform: boolean;
}

/**
 * 纯函数单源分析「连号行云包（straight_scroll）」的连续点数窗口权重分布（零副作用、零 RNG 消费）。
 * 供 `generateCardPackChoices` 与夜市悬停牌库聚光严格同源复用。
 */
export function analyzeStraightScrollWindows(
  deck: readonly Card[],
  offerCount: number,
): StraightScrollWindowAnalysis {
  const safeOfferCount = Math.max(1, Math.floor(Number.isFinite(offerCount) ? offerCount : 1));
  const windowLen = Math.min(safeOfferCount, 10);
  const maxStart = 11 - windowLen;
  const rankCounts = new Array<number>(11).fill(0);
  for (let i = 0; i < deck.length; i++) {
    const r = deck[i]!.rank;
    if (r >= 1 && r <= 10) {
      rankCounts[r] = (rankCounts[r] ?? 0) + 1;
    }
  }
  const rankHasUncappedElement = (r: number): boolean =>
    NON_MISC_ELEMENTS.some(
      (el) => countSameSignatureCopies(deck, el, r) < MAX_SAME_ELEMENT_RANK_COPIES,
    );

  interface RawStraightWindow {
    readonly start: number;
    readonly missingCount: number;
    readonly totalCopies: number;
    readonly valid: boolean;
  }

  const allWindows: RawStraightWindow[] = [];
  for (let start = 1; start <= maxStart; start++) {
    let missingCount = 0;
    let totalCopies = 0;
    let valid = true;
    for (let offset = 0; offset < windowLen; offset++) {
      const r = start + offset;
      const cnt = rankCounts[r] ?? 0;
      if (cnt === 0) missingCount += 1;
      totalCopies += cnt;
      if (!rankHasUncappedElement(r)) {
        valid = false;
      }
    }
    allWindows.push({ start, missingCount, totalCopies, valid });
  }

  const validWindows = allWindows.filter((w) => w.valid);
  const basePool = validWindows.length > 0 ? validWindows : allWindows;
  let maxCopies = 0;
  for (let i = 0; i < basePool.length; i++) {
    if (basePool[i]!.totalCopies > maxCopies) {
      maxCopies = basePool[i]!.totalCopies;
    }
  }
  const poolWindows = basePool.map((w) => ({
    start: w.start,
    missingCount: w.missingCount,
    totalCopies: w.totalCopies,
    valid: w.valid,
    weight: 1 + w.missingCount * 6 + Math.max(0, maxCopies - w.totalCopies) * 2,
  }));

  let maxWeight = Number.NEGATIVE_INFINITY;
  let minWeight = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poolWindows.length; i++) {
    const wt = poolWindows[i]!.weight;
    if (wt > maxWeight) maxWeight = wt;
    if (wt < minWeight) minWeight = wt;
  }
  const isUniform = poolWindows.length === 0 || maxWeight === minWeight;
  const topWindows =
    poolWindows.length === 0 ? [] : poolWindows.filter((w) => w.weight === maxWeight);

  return {
    windowLen,
    poolWindows,
    topWindows,
    isUniform,
  };
}

export interface HeavyRankCandidateAnalysis {
  readonly targetDistinctEls: number;
  readonly candidateRanks: readonly number[];
  readonly maxDeckCount: number;
  readonly isUniform: boolean;
}

/**
 * 纯函数单源分析「重影叠点包（heavy_rank）」的高频未封顶候选点数池（零副作用、零 RNG 消费）。
 * 自动过滤同色同点达到 6 份上限导致可用元素数不足的点数，供 `generateCardPackChoices` 与夜市悬停聚光严格同源复用。
 */
export function analyzeHeavyRankCandidates(
  deck: readonly Card[],
  offerCount: number,
): HeavyRankCandidateAnalysis {
  const safeOfferCount = Math.max(1, Math.floor(Number.isFinite(offerCount) ? offerCount : 1));
  const targetDistinctEls = Math.min(safeOfferCount, NON_MISC_ELEMENTS.length);
  interface RankCandidate {
    readonly rank: number;
    readonly deckCount: number;
    readonly uncappedElCount: number;
  }
  const rankStats: RankCandidate[] = [];
  for (let r = 1; r <= 10; r++) {
    let deckCount = 0;
    for (let i = 0; i < deck.length; i++) {
      if (deck[i]!.rank === r) deckCount += 1;
    }
    let uncappedElCount = 0;
    for (let eIdx = 0; eIdx < NON_MISC_ELEMENTS.length; eIdx++) {
      if (
        countSameSignatureCopies(deck, NON_MISC_ELEMENTS[eIdx]!, r) <
        MAX_SAME_ELEMENT_RANK_COPIES
      ) {
        uncappedElCount += 1;
      }
    }
    rankStats.push({ rank: r, deckCount, uncappedElCount });
  }

  const qualified = rankStats.filter((entry) => entry.uncappedElCount >= targetDistinctEls);
  let candidatePool: RankCandidate[];
  let maxDeckCount = 0;
  if (qualified.length > 0) {
    let bestCount = -1;
    for (let i = 0; i < qualified.length; i++) {
      if (qualified[i]!.deckCount > bestCount) {
        bestCount = qualified[i]!.deckCount;
      }
    }
    maxDeckCount = Math.max(0, bestCount);
    candidatePool = qualified.filter((entry) => entry.deckCount === bestCount);
  } else {
    let maxUncapped = -1;
    for (let i = 0; i < rankStats.length; i++) {
      if (rankStats[i]!.uncappedElCount > maxUncapped) {
        maxUncapped = rankStats[i]!.uncappedElCount;
      }
    }
    const bestByCap = rankStats.filter((entry) => entry.uncappedElCount === maxUncapped);
    let bestCount = -1;
    for (let i = 0; i < bestByCap.length; i++) {
      if (bestByCap[i]!.deckCount > bestCount) {
        bestCount = bestByCap[i]!.deckCount;
      }
    }
    maxDeckCount = Math.max(0, bestCount);
    candidatePool = bestByCap.filter((entry) => entry.deckCount === bestCount);
  }

  const candidateRanks = candidatePool.map((entry) => entry.rank);
  const isUniform = candidateRanks.length === 10;

  return {
    targetDistinctEls,
    candidateRanks,
    maxDeckCount,
    isUniform,
  };
}

function generateCardPackChoices(
  packKind: CardPackKind,
  offerCount: number,
  pickCount: number,
  guaranteedSeal: boolean,
  night: number,
  player: ShopPlayerSnapshot,
  affinityElement: ElementType | null,
  startSeq: number,
  rng: Rng,
): { readonly choices: Card[]; readonly nextSeq: number } {
  const safeOfferCount = Math.max(1, offerCount);
  const reserveChoiceCopies = pickCount > 1;
  const choices: Card[] = [];
  let seq = startSeq;

  switch (packKind) {
    case 'standard': {
      for (let i = 0; i < safeOfferCount; i++) {
        choices.push(
          rollCardWithConstraints(
            {
              night,
              luck: player.stats.luck,
              seq,
              idPrefix: 'card_pack',
              deck: player.deck,
              existingChoices: choices,
              preferredElement: i === 0 ? affinityElement : null,
              guaranteedSeal,
              reserveChoiceCopies,
            },
            rng,
          ),
        );
        seq += 1;
      }
      break;
    }

    case 'element_focused': {
      let targetEl: ElementType = affinityElement ?? rng.pick(NON_MISC_ELEMENTS);
      const countUncappedRanks = (el: ElementType): number => {
        let count = 0;
        for (let r = 1; r <= 10; r++) {
          if (countSameSignatureCopies(player.deck, el, r) < MAX_SAME_ELEMENT_RANK_COPIES) {
            count += 1;
          }
        }
        return count;
      };
      if (countUncappedRanks(targetEl) === 0) {
        let bestCount = -1;
        let bestEls: ElementType[] = [];
        for (let eIdx = 0; eIdx < NON_MISC_ELEMENTS.length; eIdx++) {
          const el = NON_MISC_ELEMENTS[eIdx]!;
          const c = countUncappedRanks(el);
          if (c > bestCount) {
            bestCount = c;
            bestEls = [el];
          } else if (c === bestCount) {
            bestEls.push(el);
          }
        }
        if (bestEls.length > 0 && bestCount > 0) {
          targetEl = bestEls.length === 1 ? bestEls[0]! : rng.pick(bestEls);
        }
      }

      const usedRanks = new Set<number>();
      for (let i = 0; i < safeOfferCount; i++) {
        const card = rollCardWithConstraints(
          {
            night,
            luck: player.stats.luck,
            seq,
            idPrefix: 'card_pack',
            deck: player.deck,
            existingChoices: choices,
            forcedElement: targetEl,
            excludedRanks: usedRanks,
            guaranteedSeal,
            reserveChoiceCopies,
          },
          rng,
        );
        usedRanks.add(card.rank);
        choices.push(card);
        seq += 1;
      }
      break;
    }

    case 'straight_scroll': {
      const analysis = analyzeStraightScrollWindows(player.deck, safeOfferCount);
      const windowLen = analysis.windowLen;
      const weightedWindows = analysis.poolWindows.map((w) => ({
        value: w.start,
        weight: w.weight,
      }));
      const chosenStart = weightedPick(weightedWindows, rng);

      for (let i = 0; i < safeOfferCount; i++) {
        const targetRank = chosenStart + (i % windowLen);
        const canUseAffinity =
          i === 0 &&
          affinityElement !== null &&
          countSameSignatureCopies(player.deck, affinityElement, targetRank) <
            MAX_SAME_ELEMENT_RANK_COPIES;
        choices.push(
          rollCardWithConstraints(
            {
              night,
              luck: player.stats.luck,
              seq,
              idPrefix: 'card_pack',
              deck: player.deck,
              existingChoices: choices,
              forcedElement: canUseAffinity ? affinityElement : null,
              forcedRank: targetRank,
              guaranteedSeal,
              reserveChoiceCopies,
            },
            rng,
          ),
        );
        seq += 1;
      }
      break;
    }

    case 'heavy_rank': {
      const analysis = analyzeHeavyRankCandidates(player.deck, safeOfferCount);
      const chosenRank =
        analysis.candidateRanks.length === 1
          ? analysis.candidateRanks[0]!
          : rng.pick(analysis.candidateRanks);

      const usedElements = new Set<ElementType>();
      for (let i = 0; i < safeOfferCount; i++) {
        const card = rollCardWithConstraints(
          {
            night,
            luck: player.stats.luck,
            seq,
            idPrefix: 'card_pack',
            deck: player.deck,
            existingChoices: choices,
            forcedRank: chosenRank,
            excludedElements: usedElements,
            guaranteedSeal,
            reserveChoiceCopies,
          },
          rng,
        );
        usedElements.add(card.element);
        choices.push(card);
        seq += 1;
      }
      break;
    }

    case 'wax_sealed': {
      for (let i = 0; i < safeOfferCount; i++) {
        choices.push(
          rollCardWithConstraints(
            {
              night,
              luck: player.stats.luck,
              seq,
              idPrefix: 'card_pack',
              deck: player.deck,
              existingChoices: choices,
              forcedElement: i === 0 ? affinityElement : null,
              guaranteedSeal: true,
              reserveChoiceCopies,
            },
            rng,
          ),
        );
        seq += 1;
      }
      break;
    }

    case 'imperial_treasury': {
      const affinityUsedRanks = new Set<number>();
      for (let i = 0; i < safeOfferCount; i++) {
        const useAffinity = i < 2 && affinityElement !== null;
        const card = rollCardWithConstraints(
          {
            night,
            luck: player.stats.luck,
            seq,
            idPrefix: 'card_pack',
            deck: player.deck,
            existingChoices: choices,
            forcedElement: useAffinity ? affinityElement : null,
            excludedRanks: useAffinity ? affinityUsedRanks : undefined,
            guaranteedSeal: true,
            reserveChoiceCopies: true,
          },
          rng,
        );
        if (useAffinity) {
          affinityUsedRanks.add(card.rank);
        }
        choices.push(card);
        seq += 1;
      }
      break;
    }
  }

  return { choices, nextSeq: seq };
}

function generatePackCard(
  night: number,
  luck: number,
  seq: number,
  rng: Rng,
  idPrefix: string,
  preferredElement?: ElementType | null,
  deck?: readonly Card[],
): Card {
  return rollCardWithConstraints(
    {
      night,
      luck,
      seq,
      idPrefix,
      deck: deck ?? [],
      existingChoices: [],
      preferredElement: preferredElement ?? null,
    },
    rng,
  );
}

function resolveUniqueCardId(deck: readonly Card[], baseId: string): string {
  const existing = new Set(deck.map((c) => c.id));
  if (!existing.has(baseId)) {
    return baseId;
  }
  let suffix = 1;
  while (existing.has(`${baseId}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}_${suffix}`;
}

/**
 * 购买指定货架槽位的商品（支持武器合成、灯芯 5 槽与双并蒂红线、道具属性、符牌包与秘籍卷轴 3 选 1）。
 */
export function buyShelfItem(
  state: ShopState,
  player: ShopPlayerSnapshot,
  slotIndex: number,
  rng: Rng,
  config?: ShopConfig,
): ShopActionResult<{
  readonly purchased: ShopShelfItem;
  readonly mergedToTier?: WeaponTier;
}> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  if (
    !Number.isInteger(slotIndex) ||
    slotIndex < 0 ||
    slotIndex >= state.slots.length
  ) {
    return failAction('INVALID_SLOT', `无效货架槽位: ${slotIndex}`, state, player);
  }

  const syncedState = syncShopPriceMult(state, player, config);
  const item = syncedState.slots[slotIndex]!;
  if (item.sold) {
    return failAction('ALREADY_SOLD', '该商品已售罄', syncedState, player);
  }
  if (item.category === 'manual' && areAllManualsMaxed(player.manualLevels)) {
    return failAction('INVALID_PACK_CHOICE', '全部诀谱已满 Lv.15', syncedState, player);
  }
  if (player.inkDrops < item.price) {
    return failAction(
      'INSUFFICIENT_INK',
      `购买「${item.name}」需要 ${item.price} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const markSold = (): ShopShelfItem[] => {
    const next = syncedState.slots.slice();
    next[slotIndex] = { ...item, sold: true, locked: false };
    return next;
  };

  switch (item.category) {
    case 'weapon': {
      const mergeResult = tryAddOrMergeWeapon(
        player.weapons,
        { id: item.weaponId, tier: item.tier, cooldownRemaining: 0 },
        player.maxWeaponSlots,
      );
      if (!mergeResult.ok) {
        return failAction(
          'WEAPON_SLOTS_FULL',
          `武器栏已满（上限 ${player.maxWeaponSlots} 槽）且无可合成的同名同阶武器`,
          syncedState,
          player,
        );
      }
      return {
        ok: true,
        state: { ...syncedState, slots: markSold() },
        player: {
          ...player,
          inkDrops: player.inkDrops - item.price,
          weapons: mergeResult.weapons,
        },
        purchased: item,
        ...(mergeResult.merged ? { mergedToTier: mergeResult.resultingTier } : {}),
      };
    }

    case 'wick': {
      if (player.wicks.some((w) => w.id === item.wickId)) {
        return failAction(
          'DUPLICATE_WICK',
          `已装备同名灯芯「${item.name}」`,
          syncedState,
          player,
        );
      }
      if (player.wicks.length >= player.maxWickSlots) {
        return failAction(
          'WICK_SLOTS_FULL',
          `灯芯槽已满（上限 ${player.maxWickSlots} 槽）`,
          syncedState,
          player,
        );
      }
      const wickLookup = buildWickLookup(config);
      const effectiveSecondary =
        item.secondarySect !== undefined && item.secondarySect !== item.sect
          ? item.secondarySect
          : undefined;
      if (
        effectiveSecondary !== undefined &&
        countTwinWicks(player.wicks, wickLookup) >=
          DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks
      ) {
        return failAction(
          'DUAL_SECT_LIMIT_REACHED',
          `槽内「并蒂」灯芯已达上限（最多 ${DUAL_SECT_SHOP_CONFIG.maxEquippedDualSectWicks} 个）`,
          syncedState,
          player,
        );
      }

      const newWick: WickState = {
        id: item.wickId,
        sect: item.sect,
        ...(effectiveSecondary !== undefined ? { secondarySect: effectiveSecondary } : {}),
        stacks: 0,
      };
      const nextPlayer: ShopPlayerSnapshot = {
        ...player,
        inkDrops: player.inkDrops - item.price,
        wicks: [...player.wicks, newWick],
      };
      // 购买灯芯后立即重算 priceMult 与剩余未售货架价格（如「夜市商灯」当夜立刻生效）
      const nextState = syncShopPriceMult(
        { ...syncedState, slots: markSold() },
        nextPlayer,
        config,
      );
      return {
        ok: true,
        state: nextState,
        player: nextPlayer,
        purchased: item,
      };
    }

    case 'item': {
      const itemPool = resolveItemPool(config);
      const def = itemPool.find((d) => d.id === item.itemId);
      if (!def) {
        return failAction('UNKNOWN_ITEM', '未找到对应的夜市道具', syncedState, player);
      }
      if (def.maxOwned !== undefined) {
        const ownedCount = countOwnedItem(player, def.id);
        if (ownedCount >= def.maxOwned) {
          return failAction(
            'ALREADY_SOLD',
            def.maxOwned === 1
              ? `唯一器物「${def.name}」仅可持有 1 件`
              : `「${def.name}」已达持有上限（${ownedCount}/${def.maxOwned}）`,
            syncedState,
            player,
          );
        }
      }
      let nextStats;
      let nextOwnedItemIds: readonly string[] | undefined;
      if (player.ownedItemIds !== undefined) {
        nextOwnedItemIds = [...player.ownedItemIds, def.id];
        const walkerMods = WALKERS_BY_ID[player.walkerId].statModifiers;
        const itemMods = nextOwnedItemIds
          .map((id) => itemPool.find((d) => d.id === id)?.statModifiers)
          .filter((m): m is NonNullable<typeof m> => m !== undefined);
        // 从基准属性一次性全量重算（保留行者 + 灯阶/每日异象减益 + 全部已购道具），防复利且绝不洗白高灯阶惩罚
        nextStats = applyStatModifiers(BASE_PLAYER_STATS, [
          walkerMods,
          ...(player.extraStatModifiers ?? []),
          ...itemMods,
        ]);
      } else {
        nextStats = applyStatModifiers(player.stats, [def.statModifiers]);
      }
      return {
        ok: true,
        state: { ...syncedState, slots: markSold() },
        player: {
          ...player,
          inkDrops: player.inkDrops - item.price,
          stats: nextStats,
          ...(nextOwnedItemIds !== undefined ? { ownedItemIds: nextOwnedItemIds } : {}),
        },
        purchased: item,
      };
    }

    case 'card_pack': {
      if (player.deck.length >= MAX_DECK_SIZE) {
        return failAction(
          'MAX_DECK_SIZE_REACHED',
          `牌组已达上限（${MAX_DECK_SIZE}/${MAX_DECK_SIZE}），无法继续加牌`,
          syncedState,
          player,
        );
      }
      const startSeq = player.nextCardSeq ?? 1;
      const wickLookup = buildWickLookup(config);
      const affinityElement = resolveDominantWickElement(player, wickLookup, rng);
      const packKind: CardPackKind = item.packKind ?? 'standard';
      const guaranteedSeal =
        item.guaranteedSeal ?? (packKind === 'wax_sealed' || packKind === 'imperial_treasury');
      const { choices, nextSeq } = generateCardPackChoices(
        packKind,
        item.offerCount,
        item.pickCount,
        guaranteedSeal,
        syncedState.night,
        player,
        affinityElement,
        startSeq,
        rng,
      );
      const remainingPicks = Math.min(
        item.pickCount,
        Math.max(1, MAX_DECK_SIZE - player.deck.length),
      );
      return {
        ok: true,
        state: {
          ...syncedState,
          slots: markSold(),
          pendingCardPack: {
            sourceSlotIndex: slotIndex,
            choices,
            remainingPicks,
            ...(item.packId !== undefined ? { packId: item.packId } : {}),
            packName: item.name,
            ...(item.synergyTag !== undefined ? { packTag: item.synergyTag } : {}),
          },
        },
        player: {
          ...player,
          inkDrops: player.inkDrops - item.price,
          nextCardSeq: nextSeq,
        },
        purchased: item,
      };
    }

    case 'manual': {
      if (areAllManualsMaxed(player.manualLevels)) {
        return failAction(
          'INVALID_PACK_CHOICE',
          `全部诀谱已满 Lv.${MAX_MANUAL_LEVEL}`,
          syncedState,
          player,
        );
      }
      const wickLookup = buildWickLookup(config);
      const manualPackPool = resolveManualPackPool(config);
      const packDef = item.packId
        ? (manualPackPool.find((p) => p.id === item.packId) ?? MANUAL_PACKS_BY_ID[item.packId])
        : item.packKind
          ? (manualPackPool.find((p) => p.kind === item.packKind) ??
            MANUAL_PACK_CATALOG.find((p) => p.kind === item.packKind))
          : undefined;
      const choices = rollManualPackChoices(syncedState.night, player, wickLookup, rng, {
        offerCount: item.offerCount ?? packDef?.offerCount ?? MANUAL_PACK_OFFER_COUNT,
        guaranteedAffinityCount: packDef?.guaranteedAffinityCount ?? 1,
        highHandOnly: packDef?.highHandOnly,
        excludeHighCardUnlessBuild: packDef?.excludeHighCardUnlessBuild,
      });
      if (choices.length === 0) {
        return failAction(
          'INVALID_PACK_CHOICE',
          `全部诀谱已满 Lv.${MAX_MANUAL_LEVEL}`,
          syncedState,
          player,
        );
      }
      const levelsPerPick = Math.max(
        1,
        Math.floor(item.levelsPerPick ?? packDef?.levelsPerPick ?? 1),
      );
      const remainingPicks = Math.min(
        Math.max(1, Math.floor(item.pickCount ?? packDef?.pickCount ?? MANUAL_PACK_PICK_COUNT)),
        choices.length,
      );
      return {
        ok: true,
        state: {
          ...syncedState,
          slots: markSold(),
          pendingManualPack: {
            slotIndex,
            choices,
            remainingPicks,
            levelsPerPick,
            ...(item.packId !== undefined ? { packId: item.packId } : {}),
            packName: item.name,
            ...(item.synergyTag !== undefined ? { packTag: item.synergyTag } : {}),
          },
        },
        player: {
          ...player,
          inkDrops: player.inkDrops - item.price,
        },
        purchased: item,
      };
    }
  }
}

/**
 * 从当前开启的符牌包中选定一张牌加入牌组。
 */
export function pickCardFromPack(
  state: ShopState,
  player: ShopPlayerSnapshot,
  choiceIndex: number,
): ShopActionResult<{ readonly pickedCard: Card }> {
  const pending = state.pendingCardPack;
  if (!pending) {
    return failAction('NO_PENDING_CARD_PACK', '当前没有待开启的符牌包', state, player);
  }
  if (
    !Number.isInteger(choiceIndex) ||
    choiceIndex < 0 ||
    choiceIndex >= pending.choices.length
  ) {
    return failAction(
      'INVALID_PACK_CHOICE',
      `无效符牌包选项索引: ${choiceIndex}`,
      state,
      player,
    );
  }
  if (player.deck.length >= MAX_DECK_SIZE) {
    return failAction(
      'MAX_DECK_SIZE_REACHED',
      `牌组已达上限（${MAX_DECK_SIZE}/${MAX_DECK_SIZE}），无法继续加牌`,
      state,
      player,
    );
  }

  const chosen = pending.choices[choiceIndex]!;
  if (
    countSameSignatureCopies(player.deck, chosen.element, chosen.rank) >=
    MAX_SAME_ELEMENT_RANK_COPIES
  ) {
    return failAction(
      'CARD_COPY_LIMIT_REACHED',
      `同元素同点数（${ELEMENT_NAME_ZH[chosen.element]} ${chosen.rank}）副本已达上限 ${MAX_SAME_ELEMENT_RANK_COPIES} 张，无法继续加入`,
      state,
      player,
    );
  }
  const safeCard: Card = {
    ...chosen,
    id: resolveUniqueCardId(player.deck, chosen.id),
  };
  const nextDeck = addCardToDeck(player.deck, safeCard);
  const remainingPicks = pending.remainingPicks - 1;
  const remainingChoices = pending.choices.filter((_, idx) => idx !== choiceIndex);

  return {
    ok: true,
    state: {
      ...state,
      pendingCardPack:
        remainingPicks > 0 &&
        remainingChoices.length > 0 &&
        nextDeck.length < MAX_DECK_SIZE
          ? {
              ...pending,
              choices: remainingChoices,
              remainingPicks,
            }
          : null,
    },
    player: {
      ...player,
      deck: nextDeck,
    },
    pickedCard: safeCard,
  };
}

/**
 * 跳过当前符牌包剩余选牌（不污染精简牌组）。
 */
export function skipCardPack(
  state: ShopState,
  player: ShopPlayerSnapshot,
): ShopActionResult {
  if (!state.pendingCardPack) {
    return failAction('NO_PENDING_CARD_PACK', '当前没有待开启的符牌包', state, player);
  }
  return {
    ok: true,
    state: {
      ...state,
      pendingCardPack: null,
    },
    player,
  };
}

/**
 * 从当前开启的秘籍卷轴中选定 1 本升级对应牌型等级（支持单选/双选与 +1/+2 级）。
 */
export function pickManualFromPack(
  state: ShopState,
  player: ShopPlayerSnapshot,
  choiceIndex: number,
): ShopActionResult<{ readonly handType: HandType; readonly newLevel: number }> {
  const pending = state.pendingManualPack;
  if (!pending) {
    return failAction('NO_PENDING_MANUAL_PACK', '当前没有待开启的秘籍卷轴', state, player);
  }
  if (
    !Number.isInteger(choiceIndex) ||
    choiceIndex < 0 ||
    choiceIndex >= pending.choices.length
  ) {
    return failAction(
      'INVALID_PACK_CHOICE',
      `无效秘籍卷轴选项索引: ${choiceIndex}`,
      state,
      player,
    );
  }

  const chosenHandType = pending.choices[choiceIndex]!;
  const currentLevel = sanitizeManualOwnLevel(player.manualLevels[chosenHandType]);
  if (currentLevel >= MAX_MANUAL_LEVEL) {
    return failAction(
      'INVALID_PACK_CHOICE',
      `「${HAND_BASE_STATS[chosenHandType].name}」已达研习上限 Lv.${MAX_MANUAL_LEVEL}`,
      state,
      player,
    );
  }
  const levelsPerPick = Math.max(1, Math.floor(pending.levelsPerPick ?? 1));
  const newLevel = Math.min(MAX_MANUAL_LEVEL, currentLevel + levelsPerPick);
  const nextManualLevels: ManualLevelMap = {
    ...player.manualLevels,
    [chosenHandType]: newLevel,
  };
  const remainingPicks = Math.max(1, Math.floor(pending.remainingPicks ?? 1)) - 1;
  const remainingChoices = pending.choices.filter((_, idx) => idx !== choiceIndex);

  return {
    ok: true,
    state: {
      ...state,
      pendingManualPack:
        remainingPicks > 0 && remainingChoices.length > 0
          ? {
              ...pending,
              choices: remainingChoices,
              remainingPicks,
            }
          : null,
    },
    player: {
      ...player,
      manualLevels: nextManualLevels,
    },
    handType: chosenHandType,
    newLevel,
  };
}

/**
 * 跳过当前秘籍卷轴选择。
 */
export function skipManualPack(
  state: ShopState,
  player: ShopPlayerSnapshot,
): ShopActionResult {
  if (!state.pendingManualPack) {
    return failAction('NO_PENDING_MANUAL_PACK', '当前没有待开启的秘籍卷轴', state, player);
  }
  return {
    ok: true,
    state: {
      ...state,
      pendingManualPack: null,
    },
    player,
  };
}

/**
 * 出售已装备的灯芯：返还基础售价 50% 的墨滴（临时灯芯返还 0 墨滴，防止赌客套现白嫖）。
 */
export function sellWick(
  player: ShopPlayerSnapshot,
  slotIndex: number,
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): PlayerWickActionResult<{ readonly soldWick: WickState; readonly refund: number }> {
  if (
    !Number.isInteger(slotIndex) ||
    slotIndex < 0 ||
    slotIndex >= player.wicks.length
  ) {
    return {
      ok: false,
      error: 'INVALID_WICK_INDEX',
      reason: `无效灯芯槽位: ${slotIndex}`,
      player,
    };
  }

  const target = player.wicks[slotIndex]!;
  const def = wickCatalog[target.id];
  const basePrice = def?.price ?? 12;
  const refund = target.temporary
    ? 0
    : Math.max(1, Math.floor(basePrice * DECK_SERVICE_PRICING.wickSellRefundRate));

  const nextWicks = [
    ...player.wicks.slice(0, slotIndex),
    ...player.wicks.slice(slotIndex + 1),
  ];

  return {
    ok: true,
    player: {
      ...player,
      inkDrops: player.inkDrops + refund,
      wicks: nextWicks,
    },
    soldWick: target,
    refund,
  };
}

/**
 * 在夜市上下文内出售灯芯，并立即同步 `priceMult` 与全部未售货架价格（防卖「夜市商灯」后白嫖旧折扣）。
 */
export function sellWickInShop(
  state: ShopState,
  player: ShopPlayerSnapshot,
  slotIndex: number,
  config?: ShopConfig,
): ShopActionResult<{ readonly soldWick: WickState; readonly refund: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const wickLookup = buildWickLookup(config);
  const res = sellWick(player, slotIndex, wickLookup);
  if (!res.ok) {
    return failAction(res.error, res.reason, state, player);
  }
  const nextState = syncShopPriceMult(state, res.player, config);
  return {
    ok: true,
    state: nextState,
    player: res.player,
    soldWick: res.soldWick,
    refund: res.refund,
  };
}

/**
 * 计算指定武器在对应阶位出售可返还的墨滴数（单一真相源，供夜市逻辑与 UI 共用）。
 */
export function getWeaponSellRefund(
  weaponId: WeaponId,
  tier: WeaponTier,
  weaponCatalog: readonly ShopWeaponEntry[] = SHOP_WEAPON_CATALOG,
): number {
  const def = weaponCatalog.find((w) => w.id === weaponId);
  const basePrice = def?.basePrice ?? 12;
  return Math.max(1, Math.floor(basePrice * WEAPON_TIER_PRICE_MULT[tier] * 0.5));
}

/**
 * 出售已装备武器（防止满槽死锁）：
 * - 返还 `getWeaponSellRefund(id, tier)`（对应阶位价 50%）；
 * - 仅剩最后 1 把武器时禁止卖出（返回 CANNOT_SELL_LAST_WEAPON）。
 */
export function sellWeapon(
  player: ShopPlayerSnapshot,
  slotIndex: number,
  weaponCatalog: readonly ShopWeaponEntry[] = SHOP_WEAPON_CATALOG,
): PlayerWickActionResult<{ readonly soldWeapon: WeaponInstance; readonly refund: number }> {
  if (
    !Number.isInteger(slotIndex) ||
    slotIndex < 0 ||
    slotIndex >= player.weapons.length
  ) {
    return {
      ok: false,
      error: 'INVALID_WEAPON_INDEX',
      reason: `无效武器槽位: ${slotIndex}`,
      player,
    };
  }
  if (player.weapons.length <= 1) {
    return {
      ok: false,
      error: 'CANNOT_SELL_LAST_WEAPON',
      reason: '至少需保留 1 把防身武器，无法出售最后一把武器',
      player,
    };
  }

  const target = player.weapons[slotIndex]!;
  const refund = getWeaponSellRefund(target.id, target.tier, weaponCatalog);

  const nextWeapons = [
    ...player.weapons.slice(0, slotIndex),
    ...player.weapons.slice(slotIndex + 1),
  ];

  return {
    ok: true,
    player: {
      ...player,
      inkDrops: player.inkDrops + refund,
      weapons: nextWeapons,
    },
    soldWeapon: target,
    refund,
  };
}

/**
 * 在夜市上下文内出售已装备武器（受待选符牌包/秘籍卷轴门禁保护）。
 */
export function sellWeaponInShop(
  state: ShopState,
  player: ShopPlayerSnapshot,
  slotIndex: number,
  config?: ShopConfig,
): ShopActionResult<{ readonly soldWeapon: WeaponInstance; readonly refund: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const weaponCatalog = resolveWeaponPool(config);
  const res = sellWeapon(player, slotIndex, weaponCatalog);
  if (!res.ok) {
    return failAction(res.error, res.reason, state, player);
  }
  return {
    ok: true,
    state,
    player: res.player,
    soldWeapon: res.soldWeapon,
    refund: res.refund,
  };
}

/**
 * 拖拽调整灯芯从左到右的触发顺序（直接影响 +mult 与 ×mult 的乘算管线）。
 */
export function reorderWicks(
  player: ShopPlayerSnapshot,
  fromIndex: number,
  toIndex: number,
): PlayerWickActionResult {
  const len = player.wicks.length;
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= len ||
    toIndex < 0 ||
    toIndex >= len
  ) {
    return {
      ok: false,
      error: 'INVALID_WICK_INDEX',
      reason: '灯芯槽位下标越界，无法调整顺序',
      player,
    };
  }
  if (fromIndex === toIndex) {
    return { ok: true, player };
  }

  const nextWicks = player.wicks.slice();
  const [moved] = nextWicks.splice(fromIndex, 1);
  nextWicks.splice(toIndex, 0, moved!);

  return {
    ok: true,
    player: {
      ...player,
      wicks: nextWicks,
    },
  };
}

/**
 * 夜市牌组服务 —— 加牌（确定性随机生成或按指定牌面添加，价格逐次递增）。
 *
 * 注意：
 * - `explicitSpec.rank` 必须是 1..10 整数，非法返回 `INVALID_CARD_RANK`；
 * - `explicitSpec.seal` 仅供测试或特殊事件脚本使用，常规夜市 UI 严禁暴露给玩家自选蜡封。
 */
export function buyAddCard(
  state: ShopState,
  player: ShopPlayerSnapshot,
  rng: Rng,
  explicitSpec?: { readonly element: ElementType; readonly rank: number; readonly seal?: ActiveWaxSeal | 'none' },
  config?: ShopConfig,
): ShopActionResult<{ readonly addedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  if (player.deck.length >= MAX_DECK_SIZE) {
    return failAction(
      'MAX_DECK_SIZE_REACHED',
      `牌组已达上限（${MAX_DECK_SIZE}/${MAX_DECK_SIZE}），无法继续加牌`,
      state,
      player,
    );
  }
  if (
    explicitSpec !== undefined &&
    (!Number.isInteger(explicitSpec.rank) || explicitSpec.rank < 1 || explicitSpec.rank > 10)
  ) {
    return failAction(
      'INVALID_CARD_RANK',
      `非法牌面点数: ${explicitSpec.rank}（必须为 1..10 整数）`,
      state,
      player,
    );
  }
  if (
    explicitSpec !== undefined &&
    countSameSignatureCopies(player.deck, explicitSpec.element, explicitSpec.rank) >=
      MAX_SAME_ELEMENT_RANK_COPIES
  ) {
    return failAction(
      'CARD_COPY_LIMIT_REACHED',
      `同元素同点数（${ELEMENT_NAME_ZH[explicitSpec.element]} ${explicitSpec.rank}）副本已达上限 ${MAX_SAME_ELEMENT_RANK_COPIES} 张，无法继续加牌`,
      state,
      player,
    );
  }

  const syncedState = syncShopPriceMult(state, player, config);
  const cost = getAddCardPrice(syncedState);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `加牌需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const seq = player.nextCardSeq ?? 1;
  const generated = explicitSpec
    ? {
        id: resolveUniqueCardId(player.deck, `card_shop_n${syncedState.night}_${seq}`),
        element: explicitSpec.element,
        rank: explicitSpec.rank,
        seal: explicitSpec.seal ?? ('none' as const),
      }
    : {
        ...generatePackCard(
          syncedState.night,
          player.stats.luck,
          seq,
          rng,
          'card_shop',
          null,
          player.deck,
        ),
        id: resolveUniqueCardId(player.deck, `card_shop_n${syncedState.night}_${seq}`),
      };

  const nextDeck = addCardToDeck(player.deck, generated);
  const nextTotalAdd = syncedState.totalAddCardCount + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      totalAddCardCount: nextTotalAdd,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      totalAddCardCount: nextTotalAdd,
      nextCardSeq: seq + 1,
    },
    addedCard: generated,
    cost,
  };
}

/**
 * 夜市牌组服务 —— 焚化（永久删牌）：
 * 严格执行三道红线：每夜限 1 次、牌组硬下限（默认 15 张，灯阶 8+ 为 18 张）、跨夜递增定价（叠乘 incineratePriceMult）。
 */
export function buyIncinerateCard(
  state: ShopState,
  player: ShopPlayerSnapshot,
  cardId: string,
  config?: ShopConfig,
): ShopActionResult<{ readonly removedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const syncedState = syncShopPriceMult(state, player, config);
  if (syncedState.incinerateCountThisNight >= DECK_SERVICE_PRICING.incineratePerNightLimit) {
    return failAction(
      'INCINERATE_NIGHT_LIMIT_REACHED',
      `每夜最多焚化 ${DECK_SERVICE_PRICING.incineratePerNightLimit} 张牌`,
      syncedState,
      player,
    );
  }
  const minDeckSize = resolveMinDeckSize(config, syncedState);
  if (player.deck.length <= minDeckSize) {
    return failAction(
      'MIN_DECK_SIZE_REACHED',
      `牌组已达最低下限（${minDeckSize} 张），无法继续焚化`,
      syncedState,
      player,
    );
  }
  if (!player.deck.some((c) => c.id === cardId)) {
    return failAction('CARD_NOT_FOUND', '牌组中未找到指定符牌', syncedState, player);
  }

  const cost = getIncineratePrice(syncedState, config);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `焚化需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const { deck: nextDeck, removedCard } = incinerateCardFromDeck(player.deck, cardId);
  const nextTotalIncinerate = syncedState.totalIncinerateCount + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      incinerateCountThisNight: syncedState.incinerateCountThisNight + 1,
      totalIncinerateCount: nextTotalIncinerate,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      totalIncinerateCount: nextTotalIncinerate,
    },
    removedCard,
    cost,
  };
}

/**
 * 夜市牌组服务 —— 给指定牌施加或覆盖蜡封（金蜡 / 朱砂 / 琉璃 / 墨封）。
 */
export function buyApplyWaxSeal(
  state: ShopState,
  player: ShopPlayerSnapshot,
  cardId: string,
  seal: ActiveWaxSeal,
  config?: ShopConfig,
): ShopActionResult<{ readonly updatedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const syncedState = syncShopPriceMult(state, player, config);
  const targetCard = player.deck.find((c) => c.id === cardId);
  if (!targetCard) {
    return failAction('CARD_NOT_FOUND', '牌组中未找到指定符牌', syncedState, player);
  }
  if (targetCard.seal === seal) {
    return failAction(
      'ALREADY_SOLD',
      `该符牌已带有「${WAX_SEALS[seal].name}」蜡封，无需重复施加`,
      syncedState,
      player,
    );
  }

  const cost = getApplySealPrice(syncedState, seal);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `施加「${WAX_SEALS[seal].name}」需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const { deck: nextDeck, updatedCard } = applySealToCard(player.deck, cardId, seal);
  const nextTotalSeal = syncedState.totalApplySealCount + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      totalApplySealCount: nextTotalSeal,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      totalApplySealCount: nextTotalSeal,
    },
    updatedCard,
    cost,
  };
}

/**
 * 夜市牌组服务 —— 染色（改变单张牌元素，保留点数与蜡封）：
 * 基准 12 墨、每次 +4（按整局次数递增）、每夜限 1 次、禁止染成当前元素。
 */
export function buyDyeCardElement(
  state: ShopState,
  player: ShopPlayerSnapshot,
  cardId: string,
  targetElement: ElementType,
  config?: ShopConfig,
): ShopActionResult<{ readonly updatedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const syncedState = syncShopPriceMult(state, player, config);
  if (syncedState.dyeCountThisNight >= DYE_PER_NIGHT_LIMIT) {
    return failAction(
      'DYE_NIGHT_LIMIT_REACHED',
      `每夜最多染色 ${DYE_PER_NIGHT_LIMIT} 次`,
      syncedState,
      player,
    );
  }
  const original = player.deck.find((c) => c.id === cardId);
  if (!original) {
    return failAction('CARD_NOT_FOUND', '牌组中未找到指定符牌', syncedState, player);
  }
  if (original.element === targetElement) {
    return failAction(
      'SAME_ELEMENT',
      `该符牌已经是「${ELEMENT_NAME_ZH[targetElement]}」元素，无法重复染色`,
      syncedState,
      player,
    );
  }
  if (
    countSameSignatureCopies(player.deck, targetElement, original.rank) >=
    MAX_SAME_ELEMENT_RANK_COPIES
  ) {
    return failAction(
      'CARD_COPY_LIMIT_REACHED',
      `同元素同点数（${ELEMENT_NAME_ZH[targetElement]} ${original.rank}）副本已达上限 ${MAX_SAME_ELEMENT_RANK_COPIES} 张，无法染墨为该目标`,
      syncedState,
      player,
    );
  }

  const cost = getDyeCardPrice(syncedState);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `染色需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const nextDeck = dyeCardElement(player.deck, cardId, targetElement);
  if (!nextDeck) {
    return failAction('SAME_ELEMENT', '该符牌染色失败', syncedState, player);
  }
  const updatedCard = nextDeck.find((c) => c.id === cardId)!;
  const nextRunCount = syncedState.dyeCountThisRun + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      dyeCountThisNight: syncedState.dyeCountThisNight + 1,
      dyeCountThisRun: nextRunCount,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      dyeCountThisRun: nextRunCount,
    },
    updatedCard,
    cost,
  };
}

/**
 * 夜市牌组服务 —— 调点（将单张牌点数 +1 或 -1，保留元素与蜡封）：
 * 基准 10 墨、每次 +3（按整局次数递增）、每夜限 1 次、严限 1..10。
 */
export function buyTuneCardRank(
  state: ShopState,
  player: ShopPlayerSnapshot,
  cardId: string,
  delta: 1 | -1,
  config?: ShopConfig,
): ShopActionResult<{ readonly updatedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const syncedState = syncShopPriceMult(state, player, config);
  if (syncedState.tuneCountThisNight >= TUNE_PER_NIGHT_LIMIT) {
    return failAction(
      'TUNE_NIGHT_LIMIT_REACHED',
      `每夜最多调点 ${TUNE_PER_NIGHT_LIMIT} 次`,
      syncedState,
      player,
    );
  }
  const original = player.deck.find((c) => c.id === cardId);
  if (!original) {
    return failAction('CARD_NOT_FOUND', '牌组中未找到指定符牌', syncedState, player);
  }
  const nextRank = original.rank + delta;
  if ((delta !== 1 && delta !== -1) || !Number.isInteger(nextRank) || nextRank < 1 || nextRank > 10) {
    return failAction(
      'RANK_OUT_OF_RANGE',
      `调点后点数 ${nextRank} 超出 1..10 范围`,
      syncedState,
      player,
    );
  }
  if (
    countSameSignatureCopies(player.deck, original.element, nextRank) >=
    MAX_SAME_ELEMENT_RANK_COPIES
  ) {
    return failAction(
      'CARD_COPY_LIMIT_REACHED',
      `同元素同点数（${ELEMENT_NAME_ZH[original.element]} ${nextRank}）副本已达上限 ${MAX_SAME_ELEMENT_RANK_COPIES} 张，无法调点至该目标`,
      syncedState,
      player,
    );
  }

  const cost = getTuneCardRankPrice(syncedState);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `调点需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const nextDeck = tuneCardRank(player.deck, cardId, delta);
  if (!nextDeck) {
    return failAction('RANK_OUT_OF_RANGE', '该符牌调点失败', syncedState, player);
  }
  const updatedCard = nextDeck.find((c) => c.id === cardId)!;
  const nextRunCount = syncedState.tuneCountThisRun + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      tuneCountThisNight: syncedState.tuneCountThisNight + 1,
      tuneCountThisRun: nextRunCount,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      tuneCountThisRun: nextRunCount,
    },
    updatedCard,
    cost,
  };
}

/**
 * 夜市牌组服务 —— 复制（保留元素、点数与蜡封，生成唯一 ID 副本）：
 * 基准 18 墨、每次 +6（按整局次数递增）、每夜限 1 次、牌组硬上限 <= 52、同元素同点数副本 <= 6。
 */
export function buyDuplicateCard(
  state: ShopState,
  player: ShopPlayerSnapshot,
  cardId: string,
  _rng: Rng,
  config?: ShopConfig,
): ShopActionResult<{ readonly duplicatedCard: Card; readonly cost: number }> {
  const pendingBlock = guardNoPendingPack(state, player);
  if (pendingBlock) {
    return pendingBlock;
  }
  const syncedState = syncShopPriceMult(state, player, config);
  if (syncedState.duplicateCountThisNight >= DUPLICATE_PER_NIGHT_LIMIT) {
    return failAction(
      'DUPLICATE_NIGHT_LIMIT_REACHED',
      `每夜最多复制 ${DUPLICATE_PER_NIGHT_LIMIT} 次`,
      syncedState,
      player,
    );
  }
  if (player.deck.length >= MAX_DECK_SIZE) {
    return failAction(
      'MAX_DECK_SIZE_REACHED',
      `牌组已达上限（${MAX_DECK_SIZE}/${MAX_DECK_SIZE}），无法继续复制`,
      syncedState,
      player,
    );
  }
  const source = player.deck.find((c) => c.id === cardId);
  if (!source) {
    return failAction('CARD_NOT_FOUND', '牌组中未找到指定符牌', syncedState, player);
  }
  const sameSignatureCount = countSameSignatureCopies(player.deck, source.element, source.rank);
  if (sameSignatureCount >= MAX_SAME_ELEMENT_RANK_COPIES) {
    return failAction(
      'CARD_COPY_LIMIT_REACHED',
      `同元素同点数（${ELEMENT_NAME_ZH[source.element]} ${source.rank}）副本已达上限 ${MAX_SAME_ELEMENT_RANK_COPIES} 张`,
      syncedState,
      player,
    );
  }

  const cost = getDuplicateCardPrice(syncedState);
  if (player.inkDrops < cost) {
    return failAction(
      'INSUFFICIENT_INK',
      `复制需要 ${cost} 墨滴，当前持有 ${player.inkDrops} 墨滴`,
      syncedState,
      player,
    );
  }

  const seq = player.nextCardSeq ?? 1;
  const newId = resolveUniqueCardId(player.deck, `${source.id}_dup_n${syncedState.night}_${seq}`);
  const { deck: nextDeck, duplicatedCard } = duplicateCardInDeck(player.deck, cardId, newId);
  const nextRunCount = syncedState.duplicateCountThisRun + 1;

  return {
    ok: true,
    state: {
      ...syncedState,
      duplicateCountThisNight: syncedState.duplicateCountThisNight + 1,
      duplicateCountThisRun: nextRunCount,
    },
    player: {
      ...player,
      inkDrops: player.inkDrops - cost,
      deck: nextDeck,
      duplicateCountThisRun: nextRunCount,
      nextCardSeq: seq + 1,
    },
    duplicatedCard,
    cost,
  };
}

/**
 * 计算夜末/下夜开始的墨滴利息（每 25 墨滴 +1，默认上限 +5；支持每日异象 `maxInterestOverride` 覆盖上限）。
 */
export function computeNightInterest(
  inkDrops: number,
  _walkerId?: WalkerId,
  maxInterestOverride?: number,
): number {
  return calculateShopInterest(inkDrops, maxInterestOverride);
}

/**
 * 夜末经济结算：
 * 1. 先执行行者夜末经济负面规则（如无面伶持有墨滴 > 0 时至少流失 1 墨滴，向上取整 `ceil(ink * 3%)`，堵死低存款逃税）；
 * 2. 再按留存墨滴计算下夜利息（每 25 墨滴 +1，默认上限 +5，支持 `maxInterestOverride` 覆盖）；
 * 3. 若传入已装备灯芯列表，扫描 `event === 'on_night_end' && effect === 'gain_ink'` 钩子累加 `wickBonusInk`（如夜市商灯 +8 墨滴）。
 */
export function settleNightEndEconomy(
  inkDrops: number,
  night: number,
  walkerId: WalkerId,
  wicks?: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
  maxInterestOverride?: number,
): NightEconomySettlement {
  const safeInk = Math.max(0, Math.floor(inkDrops));
  const lossRate = WALKERS_BY_ID[walkerId].nightEndInkLossRate;
  const walkerInkLoss =
    lossRate > 0 && safeInk > 0
      ? Math.max(1, Math.ceil(safeInk * lossRate))
      : 0;
  const inkAfterLoss = Math.max(0, safeInk - walkerInkLoss);
  const interestEarned = computeNightInterest(inkAfterLoss, walkerId, maxInterestOverride);
  let wickBonusInk = 0;
  if (wicks && wicks.length > 0) {
    for (let i = 0; i < wicks.length; i++) {
      const def = wickCatalog[wicks[i]!.id];
      if (!def?.eventHooks) continue;
      for (let h = 0; h < def.eventHooks.length; h++) {
        const hook = def.eventHooks[h]!;
        if (hook.event === 'on_night_end' && hook.effect === 'gain_ink') {
          const amount = Math.max(0, Math.floor(Number(hook.params?.amount ?? 0)));
          wickBonusInk += amount;
        }
      }
    }
  }

  return {
    night: Math.max(1, Math.floor(night)),
    inkBefore: safeInk,
    walkerInkLoss,
    interestEarned,
    wickBonusInk,
    inkAfter: inkAfterLoss + interestEarned + wickBonusInk,
  };
}

/** 便于 UI 快速查询某牌型当前诀谱信息的辅助函数 */
export function getHandManualCatalogEntry(handType: HandType) {
  return HAND_BASE_STATS[handType];
}
