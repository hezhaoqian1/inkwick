import {
  DEFAULT_STARTER_DECK_ID,
  ELEMENT_META,
  EXCLUSIVE_WICKS,
  HAND_BASE_STATS,
  SECTS,
  SHOP_WEAPON_SPECS_BY_ID,
  STARTER_DECKS,
  STARTER_DECKS_BY_ID,
  WALKERS,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  formatWeaponTierStatSummary,
  resolveEffectiveManualLevel,
  type StarterDeckDefinition,
  type StarterDeckId,
  type WalkerDefinition,
} from '../data';
import { countEquippedSects, resolveHandPowerMult } from '../sim/cards/scoring';
import type { WickDefinition, WickRarity } from '../sim/cards/types';
import {
  ALL_ARENA_MAP_IDS,
  ARENA_MAPS,
  FROST_GLAZE_SPEED_MULT,
  SHALLOW_INK_SPEED_MULT,
  normalizeArenaMapId,
} from '../sim/combat';
import {
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ArenaMapId,
  type HandType,
  type ManualLevelMap,
  type WalkerId,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../sim/contracts';
import {
  ACHIEVEMENTS,
  DEFAULT_META_SETTINGS,
  LAMP_TIERS,
  MAX_LAMP_TIER,
  MIN_LAMP_TIER,
  getCumulativeLampTierModifiers,
  isValidGraphicsQuality,
  type GraphicsQuality,
  type LifetimeStats,
  type MetaSettings,
} from '../sim/meta';
import {
  analyzeWickOrderOptimization,
  buildOwnedItemsSummary,
  type OwnedItemSummaryEntry,
} from './shopViewModel';
import { UI_THEME } from './styles';
import {
  computeSectResonanceView,
  deriveBuildTargetProfile,
  formatNightTimer,
  getBossNightLabel,
  type SectResonanceItem,
} from './viewModels';

export const WEAPON_TIER_ACCENT_COLORS: Readonly<Record<WeaponTier, string>> = {
  1: '#BFA272',
  2: UI_THEME.elements.frost,
  3: '#9A6BB8',
  4: UI_THEME.lanternWarm,
};

export interface WeaponBuildSnapshotItem {
  readonly id: WeaponId;
  readonly name: string;
  readonly tier: WeaponTier;
  readonly roleTag: string;
  readonly accentColor: string;
  readonly statSummary: string;
  readonly perk: string;
  readonly tooltipText: string;
}

export type RunStartMode = 'standard' | 'daily';

export interface LampRankModifierInfo {
  readonly rank: number;
  readonly name: string;
  readonly summary: string;
}

export interface WalkerExclusiveWickBadgeItem {
  readonly id: string;
  readonly name: string;
  readonly rarity: WickRarity;
  readonly rarityLabel: string;
  readonly accentColor: string;
  readonly shortEffect: string;
  readonly tooltipText: string;
  readonly minNight?: number;
}

const EXCLUSIVE_WICK_RARITY_LABELS: Readonly<Record<WickRarity, string>> = {
  common: '凡品',
  uncommon: '良品',
  rare: '珍品',
  legendary: '绝品',
};

const EXCLUSIVE_WICK_RARITY_COLORS: Readonly<Record<WickRarity, string>> = {
  common: '#BFA272',
  uncommon: UI_THEME.elements.frost,
  rare: '#9A6BB8',
  legendary: UI_THEME.lanternWarm,
};

/**
 * 查询指定行者在夜市独享的专属灯芯列表（数据驱动自 EXCLUSIVE_WICKS，无专属灯芯时返回空数组）。
 */
export function getExclusiveWicksForWalker(
  walkerId: WalkerId,
): readonly WalkerExclusiveWickBadgeItem[] {
  const out: WalkerExclusiveWickBadgeItem[] = [];
  for (let i = 0; i < EXCLUSIVE_WICKS.length; i++) {
    const def = EXCLUSIVE_WICKS[i]!;
    if (!def.exclusiveWalkerIds?.includes(walkerId)) continue;
    const rarityLabel = EXCLUSIVE_WICK_RARITY_LABELS[def.rarity];
    const nightNote =
      def.minNight !== undefined && def.minNight > 1 ? ` · 第 ${def.minNight} 夜起现世` : '';
    out.push({
      id: def.id,
      name: def.name,
      rarity: def.rarity,
      rarityLabel,
      accentColor: EXCLUSIVE_WICK_RARITY_COLORS[def.rarity],
      shortEffect: def.shortEffect,
      tooltipText: `【${rarityLabel} · ${def.name}】${def.price} 墨${nightNote}\n${def.description}`,
      ...(def.minNight !== undefined ? { minNight: def.minNight } : {}),
    });
  }
  return out;
}

export interface WalkerCardViewModel {
  readonly walker: WalkerDefinition;
  readonly unlocked: boolean;
  readonly highestClearedLampRank: number;
  /** 可选最高灯阶：默认至少可选 1，每通关一阶递增至上限 10 */
  readonly maxSelectableLampRank: number;
  readonly weaponSlotsLabel: string;
  readonly signatureElementName: string | null;
  readonly unlockHint: string;
  readonly isSelected: boolean;
}

export interface DailyChallengeViewInfo {
  readonly dateUtc: string;
  readonly seed: string;
  readonly walkerId: WalkerId;
  readonly lampRank: number;
  readonly blessedWickId: string;
  readonly anomalyTitle: string;
  readonly anomalyDescription: string;
  readonly attemptedToday: boolean;
  readonly clearedToday: boolean;
  /** 首局正式榜单成绩（未完赛为 null） */
  readonly firstRunScore: number | null;
  /** 当日重玩最高分（未尝试为 null） */
  readonly bestScore: number | null;
}

export interface StarterDeckCardViewModel {
  readonly deck: StarterDeckDefinition;
  readonly unlocked: boolean;
  readonly isSelected: boolean;
  readonly summaryChip: string;
  readonly unlockHint: string;
}

export interface ArenaMapSelectOptionViewModel {
  readonly id: ArenaMapId;
  readonly name: string;
  readonly shortCue: string;
  readonly subtitle: string;
  readonly dimensionsLabel: string;
  readonly tags: readonly string[];
  readonly accentColor: string;
  readonly tooltipText: string;
  readonly isSelected: boolean;
}

const DEFAULT_ARENA_MAP_ACCENT_COLOR = '#52C4A8';

const ARENA_MAP_SHORT_CUES: Readonly<Partial<Record<ArenaMapId, string>>> = {
  courtyard: '开阔方庭 · 无遮拦',
  winding_pavilion: '四灯柱挡弹 · 曲水石桥',
  bamboo_grove: '六竹挡弹 · 霜径疾行',
};

const ARENA_MAP_ACCENT_COLORS: Readonly<Partial<Record<ArenaMapId, string>>> = {
  courtyard: UI_THEME.lanternWarm,
  winding_pavilion: '#52C4A8',
  bamboo_grove: '#63B8D6',
};

/**
 * 获取斗场地图精简特征标语（前向兼容未来新图）：
 * 优先查 ARENA_MAP_SHORT_CUES，缺失时自动读取 ARENA_MAPS[mapId] 的前 2 个 tagsZh 或 subtitleZh，
 * 绝不返回 undefined 或英文枚举。
 */
export function getArenaMapShortCue(mapId: ArenaMapId): string {
  const explicit = Object.prototype.hasOwnProperty.call(ARENA_MAP_SHORT_CUES, mapId)
    ? ARENA_MAP_SHORT_CUES[mapId]
    : undefined;
  if (explicit) return explicit;
  const meta = Object.prototype.hasOwnProperty.call(ARENA_MAPS, mapId)
    ? ARENA_MAPS[mapId]
    : undefined;
  if (meta) {
    const trimmedTags = meta.tagsZh.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
    const featureTags = trimmedTags.filter((tag) => !tag.includes('×'));
    const tagCue = (featureTags.length > 0 ? featureTags : trimmedTags).slice(0, 2).join(' · ');
    if (tagCue.length > 0) return tagCue;
    const sub = meta.subtitleZh.trim();
    if (sub.length > 0) return sub;
  }
  return '特色夜域斗场';
}

/**
 * 获取斗场地图强调色（前向兼容未来新图）：
 * 优先查 ARENA_MAP_ACCENT_COLORS，缺失时兜底 §7 安全色松玉青 `#52C4A8`（非红橙）。
 */
export function getArenaMapAccentColor(mapId: ArenaMapId): string {
  const explicit = Object.prototype.hasOwnProperty.call(ARENA_MAP_ACCENT_COLORS, mapId)
    ? ARENA_MAP_ACCENT_COLORS[mapId]
    : undefined;
  return explicit ?? DEFAULT_ARENA_MAP_ACCENT_COLOR;
}

export type RunUnlockKind = 'achievement' | 'walker' | 'wick' | 'weapon' | 'deck';

export interface RunUnlockReward {
  readonly kind: RunUnlockKind;
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface RunAchievementProgressSnapshot {
  readonly nightsCleared?: number;
  readonly emberPrimaryCasts?: number;
  readonly fusionsTriggered?: number;
  readonly maxThunderChain?: number;
  readonly maxFrostHeldOnCast?: number;
  readonly straightCasts?: number;
  readonly critsTriggered?: number;
  readonly maxDistinctSectsOnNightWin?: number;
  readonly bossDefeatedNights?: readonly number[];
}

export interface NextUnlockGoalItem {
  readonly achievementId: string;
  readonly achievementName: string;
  readonly rewardKind: RunUnlockKind;
  readonly rewardTitle: string;
  readonly progressText: string;
  readonly remainingHint: string;
  /** 严格位于 [0, 0.99] 区间，已达成的成就自动过滤不展示 */
  readonly progressRatio: number;
  readonly isCrossRun: boolean;
}

export interface RunResultSummary {
  readonly victory: boolean;
  readonly reachedNight: number;
  readonly maxNights?: number;
  readonly walkerId: WalkerId;
  /** 可选本局斗场地图 ID（传入时在结算顶部元信息条回显地图中文名与规则悬浮提示） */
  readonly arenaMapId?: ArenaMapId;
  readonly lampRank: number;
  readonly seed: string;
  readonly isDailyChallenge?: boolean;
  readonly durationSeconds: number;
  readonly totalCasts: number;
  readonly cardsDrawn: number;
  readonly cardsBurnedOut: number;
  readonly highestSingleScore: number;
  readonly totalKills: number;
  readonly wicks: readonly WickState[];
  readonly weapons: readonly WeaponInstance[];
  readonly ownedItemIds?: readonly string[];
  readonly manualLevels: Readonly<Partial<ManualLevelMap>>;
  /** 可选每日异象（如「赤月焚纸」）对全部牌型附加的基础倍率增量 */
  readonly allHandBaseMultBonus?: number;
  readonly newUnlocks: readonly RunUnlockReward[];
  /** 可选已解锁成就集合（用于精准过滤下局冲刺目标；缺省时由 RunResultUI 只读回退读取本地存档） */
  readonly unlockedAchievementIds?: ReadonlySet<string> | readonly string[];
  /** 可选跨局累计统计（如 totalFrozenEnemies、totalFusionsTriggered、highestSingleScore） */
  readonly lifetimeStats?: Readonly<Partial<LifetimeStats>>;
  /** 可选本局专项进度（如本局烬法次数、雷链最高跳数、顺子次数等） */
  readonly runAchievementProgress?: Readonly<RunAchievementProgressSnapshot>;
}

export type RunDiagnosisTipKind =
  | 'wick_order'
  | 'wick_count'
  | 'sect_resonance'
  | 'mash_tempo'
  | 'burnout'
  | 'low_casts'
  | 'weapons'
  | 'manuals'
  | 'boss_mul_mult'
  | 'formation_synergy'
  | 'boss_high_lamp'
  | 'night1_basics'
  | 'victory';

export interface RunDiagnosisTip {
  readonly kind: RunDiagnosisTipKind;
  readonly badge: string;
  readonly text: string;
}

export interface UpgradedManualViewItem {
  readonly handType: HandType;
  readonly name: string;
  readonly level: number;
  readonly ownLevel?: number;
  readonly inheritedFrom?: HandType | null;
  readonly effectiveLevel: number;
  readonly tempLevelBonus: number;
  readonly baseChips: number;
  readonly baseMult: number;
  readonly handPowerMult: number;
  readonly effectiveBaseScore: number;
  readonly baseText: string;
}

export interface RunMetricsViewModel {
  readonly outcomeStamp: string;
  readonly outcomeSubtitle: string;
  readonly nightProgressText: string;
  readonly durationText: string;
  readonly totalCastsText: string;
  readonly avgCastsPerNightText: string;
  readonly burnoutRate: number;
  readonly burnoutRateText: string;
  /** 对齐 ART_UI_DIRECTION.md §6：满手燃尽占比 < 25% 为健康节奏 */
  readonly burnoutHealthy: boolean;
  /** 是否持有主动依赖燃尽收益的灯芯（如燃灰窑 / 红莲灯芯），用于避免指标卡与复盘文案自相矛盾 */
  readonly burnoutSynergyActive: boolean;
  readonly highestSingleScoreText: string;
  readonly totalKillsText: string;
  readonly sectResonances: readonly SectResonanceItem[];
  readonly weaponSnapshots: readonly WeaponBuildSnapshotItem[];
  readonly ownedItems: readonly OwnedItemSummaryEntry[];
  readonly totalOwnedItemsCount: number;
  readonly upgradedManuals: readonly UpgradedManualViewItem[];
  /** 最多 3 条最接近达成的未解锁下局冲刺目标（全解锁时为空数组） */
  readonly nextUnlockGoals: readonly NextUnlockGoalItem[];
  /** 最多 2 条针对本局短板的可执行复盘突破建议（胜局则给出制胜构筑评语） */
  readonly diagnosisTips: readonly RunDiagnosisTip[];
}

/** 直接复用 `src/sim/meta` 的 `MetaSettings`，与局外存档零转换直连 */
export type AccessibilitySettings = MetaSettings;

export interface GraphicsQualityOption {
  readonly value: GraphicsQuality;
  readonly label: string;
  readonly description: string;
}

export const GRAPHICS_QUALITY_OPTIONS: readonly GraphicsQualityOption[] = [
  {
    value: 'high',
    label: '高',
    description: '完整水墨笔触、全量粒子与中央流派爆发特效',
  },
  {
    value: 'medium',
    label: '中',
    description: '精简次级火花与光晕，兼顾水墨氛围与稳定帧率',
  },
  {
    value: 'low',
    label: '低',
    description: '低配性能模式：精简装饰粒子与拖尾，满屏高压优先稳帧',
  },
];

export type { GraphicsQuality };

export interface KeybindHintEntry {
  readonly keys: string;
  readonly action: string;
  readonly detail: string;
}

export const MIN_LAMP_RANK = MIN_LAMP_TIER;
export const MAX_LAMP_RANK = MAX_LAMP_TIER;

/** 单一真相源：直接由 `src/sim/meta` `LAMP_TIERS` 派生（素纸初明 → 墨海永夜） */
export const DEFAULT_LAMP_RANK_MODIFIERS: readonly LampRankModifierInfo[] = LAMP_TIERS.map((t) => ({
  rank: t.tier,
  name: `${t.tier}阶 · ${t.name}`,
  summary: t.description,
}));

export const DEFAULT_ACCESSIBILITY_SETTINGS: Readonly<AccessibilitySettings> =
  DEFAULT_META_SETTINGS;

export const KEYBIND_CHEATSHEET: readonly KeybindHintEntry[] = [
  { keys: 'WASD / 方向键', action: '移动走位', detail: '武器自动瞄准开火，专注躲弹幕与吸墨滴' },
  { keys: 'Space', action: '纸灯冲刺', detail: '0.15s 无敌帧，2 层充能，可触发「夜行/步雷诀」' },
  { keys: '1 – 8', action: '选中 / 取消符牌', detail: '按屏幕左→右顺序快速挑出 1–5 张牌' },
  { keys: 'E / 鼠标右键', action: '施放牌型法术', detail: '1.0s 公共冷却，在斗场任意位置右键均可施放' },
  { keys: 'Q', action: '清空当前选牌', detail: '一键取消所有已抬起的手牌' },
  { keys: 'Tab', action: '构筑速览抽屉', detail: '2 秒速查行者属性、灯芯顺序、门派与诀谱' },
  { keys: 'C', action: '墨烛图鉴', detail: '随时查阅 6 种 2+2 元素融合配方、牌型与灯芯' },
  { keys: 'Esc', action: '游戏设置', detail: '随时调节音量、画质与减少屏幕震动' },
];

/** 规范化自定义种子输入（空串或全空白返回 null 表示随机开局） */
export function normalizeSeedInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return trimmed.slice(0, 32);
}

/** 限制灯阶严格落在 [1, maxAllowed] 区间 */
export function clampLampRank(rank: number, maxAllowed = MAX_LAMP_RANK): number {
  const cap = Math.max(MIN_LAMP_RANK, Math.min(MAX_LAMP_RANK, Math.floor(maxAllowed)));
  if (!Number.isFinite(rank)) return MIN_LAMP_RANK;
  return Math.max(MIN_LAMP_RANK, Math.min(cap, Math.floor(rank)));
}

/** 获取截至 selectedRank（含）的全部累计灯阶挑战词条 */
export function getCumulativeLampModifiers(
  selectedRank: number,
  catalog: readonly LampRankModifierInfo[] = DEFAULT_LAMP_RANK_MODIFIERS,
): readonly LampRankModifierInfo[] {
  const safeRank = clampLampRank(selectedRank, MAX_LAMP_RANK);
  return catalog
    .filter((m) => m.rank >= MIN_LAMP_RANK && m.rank <= safeRank)
    .sort((a, b) => a.rank - b.rank);
}

/** 构建 7 位原创行者的开局选人卡片视图模型（提灯人永远保底解锁） */
export function buildWalkerSelectCards(
  unlockedWalkerIds: ReadonlySet<WalkerId>,
  highestClearedLampByWalker: Readonly<Partial<Record<WalkerId, number>>>,
  selectedWalkerId: WalkerId,
): readonly WalkerCardViewModel[] {
  return WALKERS.map((walker) => {
    const unlocked = walker.id === 'lantern_bearer' || unlockedWalkerIds.has(walker.id);
    const highestCleared = Math.max(
      0,
      Math.min(MAX_LAMP_RANK, Math.floor(highestClearedLampByWalker[walker.id] ?? 0)),
    );
    const maxSelectableLampRank = unlocked
      ? Math.max(MIN_LAMP_RANK, Math.min(MAX_LAMP_RANK, highestCleared + 1))
      : MIN_LAMP_RANK;

    return {
      walker,
      unlocked,
      highestClearedLampRank: highestCleared,
      maxSelectableLampRank,
      weaponSlotsLabel: `${walker.weaponSlots} 兵刃槽`,
      signatureElementName: walker.signatureElement
        ? ELEMENT_META[walker.signatureElement].name
        : null,
      unlockHint: walker.unlockCondition.label,
      isSelected: walker.id === selectedWalkerId,
    };
  });
}

/** 构建起始牌组选择卡片视图模型（素纸全帙永远保底解锁；选中未解锁牌组时自动回退素纸全帙） */
export function buildStarterDeckSelectCards(
  unlockedDeckIds: ReadonlySet<StarterDeckId> | undefined,
  selectedDeckId: StarterDeckId,
): readonly StarterDeckCardViewModel[] {
  const effectiveSelectedId: StarterDeckId =
    selectedDeckId === DEFAULT_STARTER_DECK_ID || Boolean(unlockedDeckIds?.has(selectedDeckId))
      ? selectedDeckId
      : DEFAULT_STARTER_DECK_ID;

  return STARTER_DECKS.map((deck) => {
    const unlocked =
      deck.id === DEFAULT_STARTER_DECK_ID || Boolean(unlockedDeckIds?.has(deck.id));
    const summaryChip =
      deck.sealCount > 0
        ? `${deck.cardCount} 张 · ${deck.rankRangeLabel} · ${deck.sealCount} 蜡封`
        : `${deck.cardCount} 张 · ${deck.rankRangeLabel}`;
    return {
      deck,
      unlocked,
      isSelected: deck.id === effectiveSelectedId,
      summaryChip,
      unlockHint: deck.unlockCondition.label,
    };
  });
}

/** 获取规范化后的斗场地图中文名（单一真相源直连 ARENA_MAPS，杜绝英文枚举泄漏） */
export function formatArenaMapName(mapId?: ArenaMapId): string {
  return ARENA_MAPS[normalizeArenaMapId(mapId)].nameZh;
}

/** 构造斗场地图悬浮规则详述（自动读取 ARENA_MAPS 尺寸、掩体、地形区与标签，前向兼容未来新图） */
export function getArenaMapTooltip(mapId?: ArenaMapId): string {
  const id =
    mapId !== undefined && Object.prototype.hasOwnProperty.call(ARENA_MAPS, mapId)
      ? mapId
      : normalizeArenaMapId(mapId);
  const meta = ARENA_MAPS[id];
  const dims = `${meta.config.width}×${meta.config.height}`;
  const lines = [`【${meta.nameZh} · ${dims}】`, meta.subtitleZh];
  if (id === 'winding_pavilion') {
    const pillarCount = meta.config.obstacles?.length ?? 0;
    const shallowPct = Math.round(SHALLOW_INK_SPEED_MULT * 100);
    lines.push(
      `细则：${pillarCount} 座雕石灯柱可顺滑绕行并截停敌方弹幕（我方弹幕与法术无阻）；南北曲水浅滩涉水移速 ${shallowPct}%（冲刺、中央石桥、浮空敌与首领不受限）`,
    );
  } else if (id === 'bamboo_grove') {
    const bambooCount = meta.config.obstacles?.length ?? 0;
    const frostZoneCount = meta.config.terrainZones?.length ?? 0;
    const frostPct = Math.round(FROST_GLAZE_SPEED_MULT * 100);
    lines.push(
      `细则：${bambooCount} 簇寒竹掩体可顺滑绕行并截停敌方弹幕（我方弹幕与法术无阻）；外环 ${frostZoneCount} 条霜径地面移速 ${frostPct}%（冲刺、浮空敌与首领不受限）`,
    );
  } else if (id === 'courtyard') {
    lines.push(`特点：${meta.tagsZh.join(' / ')}`);
  } else {
    const obstacles = meta.config.obstacles ?? [];
    const terrainZones = meta.config.terrainZones ?? [];
    const detailParts: string[] = [];
    if (obstacles.length > 0) {
      const blockingCount = obstacles.filter((o) => o.blocksEnemyProjectiles).length;
      detailParts.push(
        blockingCount > 0
          ? `${obstacles.length} 处场内掩体可顺滑绕行并截停敌方弹幕（我方弹幕与法术无阻）`
          : `${obstacles.length} 处场内地形阻隔需顺滑绕行`,
      );
    }
    if (terrainZones.length > 0) {
      const finiteMults = terrainZones
        .map((z) => z.speedMult)
        .filter((m) => Number.isFinite(m));
      const minSpeedMult = finiteMults.length > 0 ? Math.min(...finiteMults) : 1;
      const maxSpeedMult = finiteMults.length > 0 ? Math.max(...finiteMults) : 1;
      if (minSpeedMult < 1 && maxSpeedMult <= 1) {
        detailParts.push(
          `${terrainZones.length} 处地形缓行区（地面移速 ${Math.round(minSpeedMult * 100)}%，冲刺、浮空敌与首领不受限）`,
        );
      } else if (maxSpeedMult > 1 && minSpeedMult >= 1) {
        detailParts.push(
          `${terrainZones.length} 处地形增速区（地面移速 ${Math.round(maxSpeedMult * 100)}%）`,
        );
      } else {
        detailParts.push(`${terrainZones.length} 处特殊地形区域`);
      }
    }
    if (detailParts.length > 0) {
      lines.push(`细则：${detailParts.join('；')}`);
    }
    if (meta.tagsZh.length > 0) {
      lines.push(`特点：${meta.tagsZh.join(' / ')}`);
    }
  }
  return lines.join('\n');
}

/** 构建选人界面的斗场地图切换选项视图模型（单一真相源 ALL_ARENA_MAP_IDS / ARENA_MAPS，前向兼容未来新图） */
export function buildArenaMapSelectOptions(
  selectedMapId?: ArenaMapId,
): readonly ArenaMapSelectOptionViewModel[] {
  const effectiveMapId = normalizeArenaMapId(selectedMapId);
  return ALL_ARENA_MAP_IDS.map((id) => {
    const meta = ARENA_MAPS[id];
    return {
      id,
      name: meta.nameZh,
      shortCue: getArenaMapShortCue(id),
      subtitle: meta.subtitleZh,
      dimensionsLabel: `${meta.config.width}×${meta.config.height}`,
      tags: meta.tagsZh,
      accentColor: getArenaMapAccentColor(id),
      tooltipText: getArenaMapTooltip(id),
      isSelected: id === effectiveMapId,
    };
  });
}

/** 构建兵刃 T1–T4 彩阶快照（供战中 Tab 抽屉与结算卷轴复盘共用，100% 复用 SHOP_WEAPON_SPECS） */
export function buildWeaponBuildSnapshot(
  weapons: readonly WeaponInstance[] | undefined,
): readonly WeaponBuildSnapshotItem[] {
  if (!weapons || weapons.length === 0) return [];
  return weapons.map((wp) => {
    const spec = SHOP_WEAPON_SPECS_BY_ID[wp.id];
    const tierStats = formatWeaponTierStatSummary(wp.id, wp.tier);
    const name = spec?.name ?? wp.id;
    const roleTag = spec?.roleTag ?? '兵刃';
    const statSummary = `${tierStats.damage}伤·${tierStats.cooldownSec}s`;
    const tooltipLines = [
      `${name} · T${wp.tier}（${roleTag}）`,
      `属性：${tierStats.damage} 伤害 · 冷却 ${tierStats.cooldownSec}s`,
    ];
    if (tierStats.perk) {
      tooltipLines.push(`阶位特性：${tierStats.perk}`);
    }
    if (spec?.shortEffect) {
      tooltipLines.push(spec.shortEffect);
    }
    return {
      id: wp.id,
      name,
      tier: wp.tier,
      roleTag,
      accentColor: WEAPON_TIER_ACCENT_COLORS[wp.tier],
      statSummary,
      perk: tierStats.perk,
      tooltipText: tooltipLines.join('\n'),
    };
  });
}

/** 格式化已持夜市器物悬停详情（与 ShopUI 右栏保持单一规范） */
export function formatOwnedItemTooltip(entry: OwnedItemSummaryEntry): string {
  const tipLines = [
    `${entry.name}（${entry.rarityLabel}${entry.maxOwned === 1 ? ' · 唯一' : ''}${entry.count > 1 ? ` · ×${entry.count}` : ''}）`,
  ];
  if (entry.synergyTag) {
    tipLines.push(`流派：${entry.synergyTag}`);
  }
  if (entry.shortEffect) {
    tipLines.push(entry.shortEffect);
  }
  if (entry.pros.length > 0) {
    tipLines.push(`增益：${entry.pros.join('、')}`);
  }
  if (entry.cons.length > 0) {
    tipLines.push(`代价：${entry.cons.join('、')}`);
  }
  return tipLines.join('\n');
}

function clampNonNegInt(val: number | undefined): number {
  if (val === undefined || !Number.isFinite(val) || val <= 0) return 0;
  return Math.floor(val);
}

/**
 * 计算结算卷轴「下局可冲刺解锁」目标（纯函数，严格挑出最接近达成的 1–3 个未解锁目标）：
 * - 自动排除已解锁与本局刚解锁成就，绝不展示已完成项；
 * - 优先突出高进度（最接近门槛）、跨局累计（如寒江客冻结进度）以及行者/兵刃核心解锁，
 *   对早期尚远的高灯阶/第 20 夜目标降权，避免给前几夜新手添负担。
 */
export function computeNextUnlockGoals(
  summary: RunResultSummary,
  maxItems = 3,
): readonly NextUnlockGoalItem[] {
  const limit = Math.max(1, Math.min(3, Math.floor(Number.isFinite(maxItems) ? maxItems : 3)));

  const unlockedSet = new Set<string>();
  if (summary.unlockedAchievementIds) {
    for (const id of summary.unlockedAchievementIds) {
      unlockedSet.add(id);
    }
  }
  for (const reward of summary.newUnlocks) {
    if (reward.kind === 'achievement') {
      unlockedSet.add(reward.id);
    }
  }

  const rp = summary.runAchievementProgress;
  const lt = summary.lifetimeStats;
  const maxNights = summary.maxNights ?? MAX_NIGHTS;
  const reachedNight = Math.max(1, Math.min(maxNights, Math.floor(summary.reachedNight)));
  const nightsCleared =
    rp?.nightsCleared !== undefined
      ? clampNonNegInt(rp.nightsCleared)
      : summary.victory
        ? reachedNight
        : Math.max(0, reachedNight - 1);
  const cardsBurned = clampNonNegInt(summary.cardsBurnedOut);
  const bestScore = Math.max(
    clampNonNegInt(summary.highestSingleScore),
    clampNonNegInt(lt?.highestSingleScore),
  );
  const distinctSectsEquipped = computeSectResonanceView(summary.wicks, WICKS_BY_ID, SECTS).filter(
    (s) => s.count > 0,
  ).length;
  const maxDistinctSects = Math.max(
    clampNonNegInt(rp?.maxDistinctSectsOnNightWin),
    distinctSectsEquipped,
  );
  const totalFrozen = clampNonNegInt(lt?.totalFrozenEnemies);
  const totalFusions = Math.max(
    clampNonNegInt(rp?.fusionsTriggered),
    clampNonNegInt(lt?.totalFusionsTriggered),
  );
  const lampRank = clampLampRank(summary.lampRank, MAX_LAMP_RANK);
  const boss7Defeated = Boolean(rp?.bossDefeatedNights?.includes(7));
  const boss14Defeated = Boolean(rp?.bossDefeatedNights?.includes(14));

  interface CandidateGoal {
    readonly item: NextUnlockGoalItem;
    readonly sortScore: number;
    readonly order: number;
  }
  const candidates: CandidateGoal[] = [];

  for (let idx = 0; idx < ACHIEVEMENTS.length; idx++) {
    const ach = ACHIEVEMENTS[idx]!;
    if (unlockedSet.has(ach.id)) continue;

    let rewardKind: RunUnlockKind = 'achievement';
    let rewardTitle = `成就 · ${ach.name}`;
    if (ach.reward.walkers && ach.reward.walkers.length > 0) {
      rewardKind = 'walker';
      const wName = WALKERS_BY_ID[ach.reward.walkers[0]!]?.name ?? ach.reward.walkers[0]!;
      rewardTitle = `解锁行者 · ${wName}`;
    } else if (ach.reward.weapons && ach.reward.weapons.length > 0) {
      rewardKind = 'weapon';
      const wpName = SHOP_WEAPON_SPECS_BY_ID[ach.reward.weapons[0]!]?.name ?? ach.reward.weapons[0]!;
      if (ach.reward.decks && ach.reward.decks.length > 0) {
        const dkName = STARTER_DECKS_BY_ID[ach.reward.decks[0]!]?.name ?? ach.reward.decks[0]!;
        rewardTitle = `解锁 ${wpName} + ${dkName}`;
      } else if (ach.reward.wicks && ach.reward.wicks.length > 0) {
        rewardTitle = `解锁 ${wpName} + ${ach.reward.wicks.length} 并蒂`;
      } else {
        rewardTitle = `解锁兵刃 · ${wpName}`;
      }
    } else if (ach.reward.decks && ach.reward.decks.length > 0) {
      rewardKind = 'deck';
      const dkName = STARTER_DECKS_BY_ID[ach.reward.decks[0]!]?.name ?? ach.reward.decks[0]!;
      rewardTitle = `解锁牌组 · ${dkName}`;
    } else if (ach.reward.wicks && ach.reward.wicks.length > 0) {
      rewardKind = 'wick';
      const wkName = WICKS_BY_ID[ach.reward.wicks[0]!]?.name ?? ach.reward.wicks[0]!;
      rewardTitle = `解锁绝品 · ${wkName}`;
    }

    let current = 0;
    let target = 1;
    let progressText = '';
    let remainingHint = '';
    let isCrossRun = false;
    let observed = true;
    let bonus = 0;

    switch (ach.id) {
      case 'ach_first_fusion': {
        current = totalFusions;
        target = 1;
        if (current >= target) continue;
        progressText = '0 / 1 次融合';
        remainingHint = '同发含 2+2 双元素成牌即可触发融合';
        bonus += 0.14;
        break;
      }
      case 'ach_survive_night_5': {
        current = nightsCleared;
        target = 5;
        if (current >= target || summary.victory) continue;
        progressText = `已过 ${current} / 5 夜`;
        remainingHint =
          current > 0 ? `单局再多撑过 ${target - current} 夜即可解锁` : '单局存活并通过第 5 夜';
        break;
      }
      case 'ach_cast_15_ember_hands': {
        observed = rp?.emberPrimaryCasts !== undefined;
        current = clampNonNegInt(rp?.emberPrimaryCasts);
        target = 15;
        if (current >= target) continue;
        progressText = observed ? `本局 ${current} / 15 次烬法` : '单局 0 / 15 次烬法';
        remainingHint =
          observed && current > 0
            ? `单局再多打 ${target - current} 次烬主元素法术`
            : '单局累计打出 15 次烬主元素牌型';
        break;
      }
      case 'ach_freeze_100_enemies': {
        current = totalFrozen;
        target = 100;
        if (current >= target) continue;
        progressText = `累计 ${current} / 100 冻结`;
        remainingHint = `再冻结 ${target - current} 名敌人（跨局累计保留）`;
        isCrossRun = true;
        break;
      }
      case 'ach_thunder_chain_6': {
        observed = rp?.maxThunderChain !== undefined;
        current = clampNonNegInt(rp?.maxThunderChain);
        target = 6;
        if (current >= target) continue;
        progressText = observed ? `最高 ${current} / 6 跳` : '单发 0 / 6 跳';
        remainingHint = `单发雷法术连锁弹跳达 ${target} 次（顺子/雷芯易成）`;
        break;
      }
      case 'ach_defeat_night_7_boss': {
        target = 7;
        if (boss7Defeated) continue;
        if (nightsCleared >= 7) {
          current = 6;
          progressText = '已抵第 7 夜（待击败纸面判官）';
          remainingHint = '需在第 7 夜内真正击败首领「纸面判官」即可解锁';
        } else {
          current = nightsCleared;
          progressText = `已过 ${current} / 7 夜`;
          remainingHint =
            current >= 5
              ? '再闯至第 7 夜击败「纸面判官」即可解锁'
              : '推进至第 7 夜击败首领「纸面判官」';
          if (current < 4) bonus -= 0.12;
        }
        break;
      }
      case 'ach_defeat_night_14_boss': {
        target = 14;
        if (boss14Defeated) continue;
        if (nightsCleared >= 14) {
          current = 13;
          progressText = '已抵第 14 夜（待击败千灯阁）';
          remainingHint = '需在第 14 夜内真正击败首领「千灯阁」即可解锁';
        } else {
          current = nightsCleared;
          progressText = `已过 ${current} / 14 夜`;
          remainingHint =
            current >= 11
              ? '再闯至第 14 夜击败「千灯阁」即可解锁'
              : '推进至第 14 夜击败首领「千灯阁」';
          if (current < 9) bonus -= 0.16;
        }
        break;
      }
      case 'ach_burn_12_cards': {
        current = cardsBurned;
        target = 12;
        if (current >= target) continue;
        progressText = `本局燃尽 ${current} / 12 张`;
        remainingHint =
          current > 0
            ? `单局再多满手燃尽 ${target - current} 张即可解锁`
            : '单局累计满手燃尽 12 张符牌';
        break;
      }
      case 'ach_hold_4_frost': {
        observed = rp?.maxFrostHeldOnCast !== undefined;
        current = clampNonNegInt(rp?.maxFrostHeldOnCast);
        target = 4;
        if (current >= target) continue;
        progressText = observed ? `最高留霜 ${current} / 4 张` : '留霜 0 / 4 张';
        remainingHint = '出牌时手中同时留住 4 张霜牌';
        break;
      }
      case 'ach_cast_8_straights': {
        observed = rp?.straightCasts !== undefined;
        current = clampNonNegInt(rp?.straightCasts);
        target = 8;
        if (current >= target) continue;
        progressText = observed ? `本局顺子 ${current} / 8 次` : '单局顺子 0 / 8 次';
        remainingHint =
          observed && current > 0
            ? `单局再多打 ${target - current} 次顺子或同素顺`
            : '单局累计打出 8 次顺子或同元素顺子';
        break;
      }
      case 'ach_crit_80_run': {
        observed = rp?.critsTriggered !== undefined;
        current = clampNonNegInt(rp?.critsTriggered);
        target = 80;
        if (current >= target) continue;
        progressText = observed ? `本局暴击 ${current} / 80 次` : '单局暴击 0 / 80 次';
        remainingHint = '单局累计触发 80 次暴击（影门构筑易成）';
        break;
      }
      case 'ach_4_sects_win_night': {
        current = maxDistinctSects;
        target = 4;
        if (rp?.maxDistinctSectsOnNightWin !== undefined && rp.maxDistinctSectsOnNightWin >= 4) {
          continue;
        }
        // 仅依据当前已装备槽位估算时，即使装备了 4 门派但尚未通过当夜也不算已达成，封顶显示 3/4
        const displayCurrent = Math.min(3, current);
        progressText = `已配 ${displayCurrent} / 4 门派`;
        remainingHint = '同时装备 4 个不同门派灯芯赢得一夜';
        current = displayCurrent;
        break;
      }
      case 'ach_clear_night_20': {
        current = nightsCleared;
        target = 20;
        if (summary.victory && nightsCleared >= 20) continue;
        progressText = `已过 ${current} / 20 夜`;
        remainingHint = '活过第 20 夜击败终局首领「墨海之主」';
        if (current < 10) bonus -= 0.28;
        break;
      }
      case 'ach_score_100k': {
        current = bestScore;
        target = 100_000;
        if (current >= target) continue;
        progressText = `${current.toLocaleString('en-US')} / 100,000 分`;
        remainingHint = `单发法术再提升 ${(target - current).toLocaleString('en-US')} 分`;
        break;
      }
      case 'ach_clear_tier_10': {
        current = lampRank;
        target = 10;
        if (summary.victory && lampRank >= 10) continue;
        progressText = `当前灯阶 ${lampRank} / 10`;
        remainingHint = '通关灯阶 10「墨海永夜」达成终极登极';
        if (lampRank < 6) bonus -= 0.45;
        break;
      }
      default:
        continue;
    }

    const ratio = Number(Math.max(0, Math.min(0.99, current / Math.max(1, target))).toFixed(3));
    const rewardBoost =
      rewardKind === 'walker'
        ? 0.14
        : rewardKind === 'weapon' || rewardKind === 'deck'
          ? 0.12
          : rewardKind === 'wick'
            ? 0.05
            : 0;
    const crossRunBoost = isCrossRun && current > 0 ? 0.18 : 0;
    const unobservedPenalty = !observed ? -0.18 : 0;

    candidates.push({
      item: {
        achievementId: ach.id,
        achievementName: ach.name,
        rewardKind,
        rewardTitle,
        progressText,
        remainingHint,
        progressRatio: ratio,
        isCrossRun,
      },
      sortScore: ratio + rewardBoost + crossRunBoost + bonus + unobservedPenalty,
      order: idx,
    });
  }

  candidates.sort((a, b) => {
    if (Math.abs(b.sortScore - a.sortScore) > 1e-6) {
      return b.sortScore - a.sortScore;
    }
    return a.order - b.order;
  });

  return candidates.slice(0, limit).map((c) => c.item);
}

function hasBurnoutSynergyWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): boolean {
  for (const w of wicks) {
    const def = wickCatalog[w.id];
    if (!def) continue;
    if (def.scoringRules?.some((r) => r.dynamic?.kind === 'per_burned_this_night')) {
      return true;
    }
    if (def.eventHooks?.some((h) => h.event === 'on_burn')) {
      return true;
    }
  }
  return false;
}

function hasDistinctSectSynergyWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): boolean {
  for (const w of wicks) {
    const def = wickCatalog[w.id];
    if (def?.scoringRules?.some((r) => r.dynamic?.kind === 'per_distinct_sect')) {
      return true;
    }
  }
  return false;
}

function hasEmptySlotSynergyWick(
  wicks: readonly WickState[],
  wickCatalog: Readonly<Record<string, WickDefinition>> = WICKS_BY_ID,
): boolean {
  for (const w of wicks) {
    const def = wickCatalog[w.id];
    if (def?.scoringRules?.some((r) => r.dynamic?.kind === 'per_empty_wick_slot')) {
      return true;
    }
  }
  return false;
}

/**
 * 基于本局真实数据提炼最多 2 条高信号复盘诊断（纯函数，零猜测、零改 ArenaScene）：
 * - 败局：按「同阶段灯芯逆序 → 灯芯槽偏空（兼容首夜 1 灯芯指引与空壳灯单槽流）→ 未凑门派共鸣（豁免百家灯）→ 急躁甩散牌 → 满手燃尽（豁免燃灰窑/红莲灯芯）→ 出牌偏少（按实战时长防早死误报）→ 单把/空兵刃 → 全 Lv.1 诀谱 → 缺乘算核（N14+）→ 高灯首领/首领备战（N7/14/20）→ 阵图联动（阵图师未配专属）→ 初夜稳步」
 *   严格优先级提炼最直接的 1–2 条下局突破点；
 * - 胜局：区分标准 / 满阶（10 阶）/ 每日挑战展示制胜构筑评语（若终局灯芯仍有同阶段顺位提升空间，顺带给 1 条进阶提示）。
 */
export function computeRunDiagnosisTips(
  summary: RunResultSummary,
  maxTips = 2,
): readonly RunDiagnosisTip[] {
  const limit = Number.isFinite(maxTips) ? Math.max(0, Math.floor(maxTips)) : 2;
  if (limit === 0) return [];

  const rawMaxNights = summary.maxNights ?? MAX_NIGHTS;
  const maxNights = Number.isFinite(rawMaxNights) ? Math.max(1, Math.floor(rawMaxNights)) : MAX_NIGHTS;
  const rawReached = Number.isFinite(summary.reachedNight) ? Math.floor(summary.reachedNight) : 1;
  const reachedNight = Math.max(1, Math.min(maxNights, rawReached));
  const drawn = Number.isFinite(summary.cardsDrawn) ? Math.max(0, summary.cardsDrawn) : 0;
  const rawBurned = Number.isFinite(summary.cardsBurnedOut) ? Math.max(0, summary.cardsBurnedOut) : 0;
  const burned = drawn > 0 ? Math.min(drawn, rawBurned) : rawBurned;
  const burnoutRate = drawn > 0 ? burned / drawn : 0;
  const totalCasts = Number.isFinite(summary.totalCasts) ? Math.max(0, Math.floor(summary.totalCasts)) : 0;
  const avgCasts = totalCasts / Math.max(1, reachedNight);
  const safeDuration = Number.isFinite(summary.durationSeconds)
    ? Math.max(0, summary.durationSeconds)
    : 0;
  const effectiveNights =
    safeDuration > 0 ? Math.max(1, Math.min(reachedNight, safeDuration / 45)) : reachedNight;
  const highestScore = Number.isFinite(summary.highestSingleScore)
    ? Math.max(0, Math.round(summary.highestSingleScore))
    : 0;
  const highestText = highestScore.toLocaleString('en-US');
  const sectResonances = computeSectResonanceView(summary.wicks, WICKS_BY_ID, SECTS);
  const wickOrderOpt = analyzeWickOrderOptimization(summary.wicks, WICKS_BY_ID);
  const tips: RunDiagnosisTip[] = [];

  if (summary.victory) {
    const buildProfile = deriveBuildTargetProfile(summary.wicks, WICKS_BY_ID, SECTS);
    const activeSectLabel = sectResonances.find((r) => r.activeTier !== null)?.activeTier?.label;
    const styleLabel = buildProfile?.summaryBadge ?? activeSectLabel ?? '自由混搭';
    const clampedRank = clampLampRank(summary.lampRank);
    const victoryText = summary.isDailyChallenge
      ? `以「${styleLabel}」通关今日每日挑战 ${maxNights} 夜（单发峰值 ${highestText}）；可回标准模式冲刺更高灯阶或换流派再战`
      : clampedRank >= MAX_LAMP_TIER
        ? `以「${styleLabel}」征服最高 ${MAX_LAMP_TIER} 阶 ${maxNights} 夜（单发峰值 ${highestText}）；可换套行者、起始牌组或挑战每日异象刷新峰值`
        : `以「${styleLabel}」活过 ${maxNights} 夜（单发峰值 ${highestText}）；下局可冲刺更高灯阶或换套行者/起始牌组体验新流派`;
    tips.push({
      kind: 'victory',
      badge: '本局制胜构筑',
      text: victoryText,
    });
    if (wickOrderOpt && tips.length < limit) {
      tips.push({
        kind: 'wick_order',
        badge: '顺位进阶',
        text: `终局${wickOrderOpt.phaseLabel}仍有增伤空间：${wickOrderOpt.tipText}，可进一步放大爆发`,
      });
    }
    return tips.slice(0, limit);
  }

  if (wickOrderOpt) {
    tips.push({
      kind: 'wick_order',
      badge: '灯芯顺位',
      text: `${wickOrderOpt.phaseLabel}存在逆序：下局夜市${wickOrderOpt.tipText}（或点「一键优化」），每发都能吃满先加后乘`,
    });
  }

  const isEmptySlotSoloBuild =
    summary.wicks.length === 1 && hasEmptySlotSynergyWick(summary.wicks, WICKS_BY_ID);
  if (reachedNight === 2 && summary.wicks.length === 0) {
    tips.push({
      kind: 'wick_count',
      badge: '灯芯不足',
      text: '尚未装备灯芯（0/5）：下局首夜夜市先买下第 1 枚灯芯，让筹码×倍率尽快滚起雪球',
    });
  } else if (reachedNight >= 3 && summary.wicks.length < 2 && !isEmptySlotSoloBuild) {
    tips.push({
      kind: 'wick_count',
      badge: '灯芯不足',
      text: `仅装 ${summary.wicks.length}/5 枚灯芯：前 2 夜优先在夜市购入灯芯，让筹码×倍率尽快滚起雪球`,
    });
  } else if (
    reachedNight >= 2 &&
    summary.wicks.length >= 2 &&
    !sectResonances.some((r) => r.activeTier !== null) &&
    !hasDistinctSectSynergyWick(summary.wicks, WICKS_BY_ID)
  ) {
    tips.push({
      kind: 'sect_resonance',
      badge: '未凑共鸣',
      text: `已持 ${summary.wicks.length} 枚灯芯但未激活门派共鸣：下局优先凑齐 2 件同门派（或带「并蒂」双门派），解锁招牌牌型专属倍率`,
    });
  }

  if (totalCasts >= 6 && avgCasts >= 14 && highestScore < Math.max(300, reachedNight * 320)) {
    tips.push({
      kind: 'mash_tempo',
      badge: '出牌偏急',
      text: `夜均施放 ${avgCasts.toFixed(1)} 次但单发峰值仅 ${highestText}：少甩单张散牌，留带「留」标核心牌凑成牌，或点击预览「改选」吃满构筑倍率`,
    });
  }

  if (drawn >= 10 && burnoutRate >= 0.25 && !hasBurnoutSynergyWick(summary.wicks, WICKS_BY_ID)) {
    tips.push({
      kind: 'burnout',
      badge: '满手燃尽',
      text: `满手燃尽占比 ${(burnoutRate * 100).toFixed(1)}% 偏高：手牌将满上限时可多选 2–3 张杂牌顺手换牌，避免最旧核心牌溢出被烧掉`,
    });
  }

  if (reachedNight >= 2 && avgCasts < 4.5 && totalCasts / effectiveNights < 4.5) {
    tips.push({
      kind: 'low_casts',
      badge: '出牌偏少',
      text: `夜均仅施放 ${avgCasts.toFixed(1)} 次：战斗中别忘了按 1–8 选牌、E 或右键持续施法清群，走位与出牌双线并行`,
    });
  }

  const maxWeaponTier = summary.weapons.reduce<number>(
    (mx, wp) => (Number.isFinite(wp.tier) && wp.tier > mx ? wp.tier : mx),
    0,
  );
  if (reachedNight >= 3 && summary.weapons.length <= 1 && maxWeaponTier <= 1) {
    tips.push({
      kind: 'weapons',
      badge: '兵刃单薄',
      text:
        summary.weapons.length === 0
          ? `第 ${reachedNight} 夜尚未装备兵刃：前 3 夜顺手在夜市添置 1–2 把兵刃，稳住走位清群`
          : `第 ${reachedNight} 夜仍仅持单把 T1 兵刃：前 3 夜顺手在夜市添置 1–2 把兵刃或同名合成 T2，稳住走位清群`,
    });
  }

  const hasUpgradedManual = HAND_TYPES_ASCENDING.some((h) => (summary.manualLevels[h] ?? 1) > 1);
  if (reachedNight >= 3 && !hasUpgradedManual) {
    tips.push({
      kind: 'manuals',
      badge: '诀谱未升',
      text: '十牌型诀谱仍全为 Lv.1：中段夜市购入「秘籍卷轴」升级主力牌型，让基础筹码与倍率常驻翻倍',
    });
  }

  const hasMulMultWick = summary.wicks.some((w) => {
    const def = WICKS_BY_ID[w.id];
    if (!def) return false;
    if (def.category === 'mul_mult') return true;
    return (def.scoringRules ?? []).some((r) => {
      const dyn = r.dynamic;
      const hasDynMul =
        dyn !== undefined &&
        'mulMultStep' in dyn &&
        typeof dyn.mulMultStep === 'number' &&
        dyn.mulMultStep > 0;
      return (r.mulMult !== undefined && r.mulMult > 1) || hasDynMul;
    });
  });
  if (reachedNight >= 14 && summary.wicks.length >= 2 && !hasMulMultWick) {
    tips.push({
      kind: 'boss_mul_mult',
      badge: '缺乘算核',
      text: `第 ${reachedNight} 夜敌血大幅跃升，当前灯芯缺少 ×倍率 乘区：中后期夜市优先寻珍/绝品乘算灯芯并置右，方能滚出指数爆发`,
    });
  }

  const bossLabel = getBossNightLabel(reachedNight);
  if (bossLabel !== null) {
    const clampedRank = clampLampRank(summary.lampRank);
    const lampMods = getCumulativeLampTierModifiers(clampedRank);
    const eveNight = Math.max(1, reachedNight - 1);
    if (clampedRank >= 7) {
      tips.push({
        kind: 'boss_high_lamp',
        badge: '高灯首领',
        text: `陨落于灯阶 ${clampedRank} 第 ${reachedNight} 夜「${bossLabel}」（血量 ×${lampMods.bossHpMult.toFixed(2)} / 伤 ×${lampMods.bossDamageMult.toFixed(2)}）：下局在第 ${eveNight} 夜夜市可借顶栏下「战力估测条」悬停比对购入增减，补足火力与护甲承伤`,
      });
    } else {
      tips.push({
        kind: 'boss_high_lamp',
        badge: '首领备战',
        text: `陨落于第 ${reachedNight} 夜「${bossLabel}」：下局在第 ${eveNight} 夜夜市可借顶栏下「战力估测条」悬停对比货架，临战前优先补齐乘算灯芯、兵刃升阶与护甲`,
      });
    }
  }

  const hasFormationExclusive = summary.wicks.some((w) =>
    WICKS_BY_ID[w.id]?.exclusiveWalkerIds?.includes('formation_master'),
  );
  if (summary.walkerId === 'formation_master' && reachedNight >= 3 && !hasFormationExclusive) {
    tips.push({
      kind: 'formation_synergy',
      badge: '阵图联动',
      text: '阵图师宜借闪避与步距稳铺 2–3 桩再以成牌引阵，夜市可优先留意专属「落子灯 / 三才阵芯 / 八卦走马灯」放大引阵爆发',
    });
  }

  if (tips.length === 0 && reachedNight === 1) {
    tips.push({
      kind: 'night1_basics',
      badge: '初夜稳步',
      text: '首夜边走位边凑对子/顺子（初夜教学可按「荐」标选牌），按 E 或右键施放，撑过 45 秒进入夜市配灯芯即可起势',
    });
  }

  return tips.slice(0, limit);
}

/** 计算结算页所有核心指标、燃尽率健康度、最终构筑摘要、复盘诊断与下局冲刺解锁目标 */
export function computeRunMetricsView(summary: RunResultSummary): RunMetricsViewModel {
  const rawMaxNights = summary.maxNights ?? MAX_NIGHTS;
  const maxNights = Number.isFinite(rawMaxNights) ? Math.max(1, Math.floor(rawMaxNights)) : MAX_NIGHTS;
  const rawReached = Number.isFinite(summary.reachedNight) ? Math.floor(summary.reachedNight) : 1;
  const reachedNight = Math.max(1, Math.min(maxNights, rawReached));
  const drawn = Number.isFinite(summary.cardsDrawn) ? Math.max(0, summary.cardsDrawn) : 0;
  const rawBurned = Number.isFinite(summary.cardsBurnedOut) ? Math.max(0, summary.cardsBurnedOut) : 0;
  const burned = drawn > 0 ? Math.min(drawn, rawBurned) : rawBurned;
  const burnoutRate = drawn > 0 ? burned / drawn : 0;
  const totalCasts = Number.isFinite(summary.totalCasts) ? Math.max(0, Math.floor(summary.totalCasts)) : 0;
  const avgCasts = totalCasts / Math.max(1, reachedNight);
  const highestSingleScore = Number.isFinite(summary.highestSingleScore)
    ? Math.max(0, Math.round(summary.highestSingleScore))
    : 0;
  const totalKills = Number.isFinite(summary.totalKills) ? Math.max(0, Math.floor(summary.totalKills)) : 0;
  const burnoutSynergyActive = hasBurnoutSynergyWick(summary.wicks, WICKS_BY_ID);

  // 对齐 HudUI.ts:711-747 单一真相源：计入 5 杂「墨海通玄」临时 +1 级、每日异象全牌型基础倍率与牌型威能系数（含 1× 保底）
  const normalizeManualLevel = (raw: unknown): number =>
    typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
  const miscTempBonus = countEquippedSects(summary.wicks, WICKS_BY_ID).misc >= 5 ? 1 : 0;
  const anomalyMultBonus =
    typeof summary.allHandBaseMultBonus === 'number' &&
    Number.isFinite(summary.allHandBaseMultBonus)
      ? Math.max(0, Math.floor(summary.allHandBaseMultBonus))
      : 0;

  const upgradedManuals: UpgradedManualViewItem[] = HAND_TYPES_ASCENDING.filter(
    (h) => normalizeManualLevel(summary.manualLevels[h]) > 1,
  ).map((h) => {
    const resolved = resolveEffectiveManualLevel(h, summary.manualLevels);
    const level = resolved.effectiveLevel;
    const effectiveLevel = level + miscTempBonus;
    const stats = HAND_BASE_STATS[h];
    const baseChips = stats.baseChips + (effectiveLevel - 1) * stats.chipsPerLevel;
    const baseMult = Math.max(
      1,
      stats.baseMult + (effectiveLevel - 1) * stats.multPerLevel + anomalyMultBonus,
    );
    const handPowerMult = resolveHandPowerMult(h, 1, stats.handPowerMult);
    const effectiveBaseScore = Math.round(baseChips * Math.max(1, baseMult * handPowerMult));
    const baseText =
      handPowerMult !== 1
        ? `${baseChips}×${baseMult}×${handPowerMult} → ${effectiveBaseScore}`
        : `${baseChips}×${baseMult} = ${effectiveBaseScore}`;
    return {
      handType: h,
      name: stats.name,
      level,
      ...(resolved.inheritedFrom !== null
        ? { ownLevel: resolved.ownLevel, inheritedFrom: resolved.inheritedFrom }
        : {}),
      effectiveLevel,
      tempLevelBonus: miscTempBonus,
      baseChips,
      baseMult,
      handPowerMult,
      effectiveBaseScore,
      baseText,
    };
  });

  const weaponSnapshots = buildWeaponBuildSnapshot(summary.weapons);
  const ownedItems = buildOwnedItemsSummary(summary.ownedItemIds);
  const totalOwnedItemsCount = ownedItems.reduce((sum, entry) => sum + entry.count, 0);

  return {
    outcomeStamp: summary.victory ? '破晓长明 · 活过二十夜' : `灯灭墨散 · 止步第 ${reachedNight} 夜`,
    outcomeSubtitle: summary.victory
      ? '墨海尽退，纸灯长明，这一局的牌韵已载入夜市卷宗。'
      : '灯油暂歇，但已斩之墨与新悟之诀尽数留存。',
    nightProgressText: `${reachedNight} / ${maxNights} 夜`,
    durationText: formatNightTimer(summary.durationSeconds),
    totalCastsText: `${totalCasts} 次`,
    avgCastsPerNightText: `${avgCasts.toFixed(1)} 次/夜`,
    burnoutRate,
    burnoutRateText: `${(burnoutRate * 100).toFixed(1)}%`,
    burnoutHealthy: burnoutRate < 0.25,
    burnoutSynergyActive,
    highestSingleScoreText: highestSingleScore.toLocaleString('en-US'),
    totalKillsText: totalKills.toLocaleString('en-US'),
    sectResonances: computeSectResonanceView(summary.wicks, WICKS_BY_ID, SECTS),
    weaponSnapshots,
    ownedItems,
    totalOwnedItemsCount,
    upgradedManuals,
    nextUnlockGoals: computeNextUnlockGoals(summary, 3),
    diagnosisTips: computeRunDiagnosisTips(summary, 2),
  };
}

/** 规范化可复制的牌局种子文本（去除首尾空白；空串时返回空字符串，由展示层回退为「—」） */
export function normalizeRunShareSeed(seed: string | undefined): string {
  if (typeof seed !== 'string') return '';
  return seed.trim();
}

/**
 * 生成可一键复制分享的「墨烛牌局」水墨战报纯文本（100% 复用 computeRunMetricsView 单一真相源）：
 * - 完整收录胜负印章、行者、斗场、灯阶、种子（含每日挑战标记）、进度与历时、峰值单发与燃尽率、
 *   门派共鸣、左→右 5 槽灯芯与层数、兵刃阶位、升级诀谱与夜市器物件数；
 * - 零英文枚举、零 NaN/undefined、可直接粘贴分享或提取种子复现牌局。
 */
export function formatRunShareText(summary: RunResultSummary): string {
  const metrics = computeRunMetricsView(summary);
  const walkerName = WALKERS_BY_ID[summary.walkerId]?.name ?? '提灯人';
  const safeLampRank = clampLampRank(summary.lampRank, MAX_LAMP_RANK);
  const safeSeed = normalizeRunShareSeed(summary.seed);

  const metaParts: string[] = [`行者：${walkerName}`];
  if (summary.arenaMapId !== undefined) {
    metaParts.push(`斗场：${formatArenaMapName(normalizeArenaMapId(summary.arenaMapId))}`);
  }
  metaParts.push(`灯阶 ${safeLampRank}`);
  const seedDisplay = safeSeed.length > 0 ? safeSeed : '—';
  metaParts.push(`种子：${seedDisplay}${summary.isDailyChallenge ? '（每日挑战）' : ''}`);

  const activeSectLabels = metrics.sectResonances
    .filter((r) => r.activeTier !== null)
    .map((r) => r.activeTier!.label);
  const sectText = activeSectLabels.length > 0 ? activeSectLabels.join(' / ') : '自由混搭';

  const wickText =
    summary.wicks.length > 0
      ? summary.wicks
          .map((w) => {
            const name = WICKS_BY_ID[w.id]?.name ?? w.id;
            const stacks = Number.isFinite(w.stacks) ? Math.max(0, Math.floor(w.stacks)) : 0;
            return stacks > 0 ? `${name}(×${stacks})` : name;
          })
          .join(' → ')
      : '无';

  const gearParts: string[] = [];
  if (metrics.weaponSnapshots.length > 0) {
    gearParts.push(
      `兵刃：${metrics.weaponSnapshots.map((wp) => `${wp.name} T${wp.tier}`).join(' / ')}`,
    );
  }
  if (metrics.upgradedManuals.length > 0) {
    gearParts.push(
      `诀谱：${metrics.upgradedManuals
        .map((m) => {
          const suffix = m.inheritedFrom ? '(承)' : '';
          return m.tempLevelBonus > 0
            ? `${m.name} Lv.${m.level}+${m.tempLevelBonus}${suffix}`
            : `${m.name} Lv.${m.level}${suffix}`;
        })
        .join(' · ')}`,
    );
  }
  if (metrics.totalOwnedItemsCount > 0) {
    gearParts.push(`器物：${metrics.totalOwnedItemsCount} 件`);
  }

  const lines: string[] = [
    `【墨烛牌局 · ${metrics.outcomeStamp}】`,
    metaParts.join(' ｜ '),
    `进度：${metrics.nightProgressText}（历时 ${metrics.durationText}） ｜ 施放：${metrics.totalCastsText}（${metrics.avgCastsPerNightText}） ｜ 斩墨：${metrics.totalKillsText}`,
    `峰值单发：${metrics.highestSingleScoreText} ｜ 满手燃尽：${metrics.burnoutRateText} ｜ 共鸣：${sectText}`,
    `灯芯（左→右）：${wickText}`,
  ];

  if (gearParts.length > 0) {
    lines.push(gearParts.join(' ｜ '));
  }

  return lines.join('\n');
}

export interface ParsedRunShareImport {
  readonly seed: string | null;
  readonly walkerId: WalkerId | null;
  readonly arenaMapId: ArenaMapId | null;
  readonly lampRank: number | null;
}

export interface RunShareImportContext {
  readonly unlockedWalkerIds: ReadonlySet<WalkerId>;
  readonly highestClearedLampByWalker: Readonly<Partial<Record<WalkerId, number>>>;
  readonly currentWalkerId: WalkerId;
  readonly currentArenaMapId: ArenaMapId;
  readonly currentLampRank: number;
  readonly currentSeed: string;
}

export interface RunShareImportResolution {
  readonly walkerId: WalkerId;
  readonly arenaMapId: ArenaMapId;
  readonly lampRank: number;
  readonly seed: string;
  readonly tone: 'success' | 'partial';
  readonly feedbackText: string;
  readonly lockedWalkerName: string | null;
  readonly clampedLampFrom: number | null;
}

const SHARE_IMPORT_MARKER_RE = /(?:【墨烛牌局|行者[：:]|斗场[：:]|种子[：:]|灯阶\s*[：:]?\s*\d{1,2})/;
const SHARE_SEED_PLACEHOLDERS = new Set(['—', '-', '无', '随机']);

/**
 * 解析玩家粘贴的「墨烛牌局」水墨战报（或含关键字的分享片段）：
 * - 仅当包含结构化标识（`行者：`/`斗场：`/`灯阶 N`/`种子：`）时解析；普通纯种子返回 `null`，不干扰正常输入；
 * - 行者名与斗场名 100% 单源匹配 `WALKERS` 与 `ARENA_MAPS`，零硬编码枚举映射。
 */
export function parseRunShareImport(raw: string): ParsedRunShareImport | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || !SHARE_IMPORT_MARKER_RE.test(text)) {
    return null;
  }

  let seed: string | null = null;
  const seedMatch = /种子[：:]\s*([^\s｜|（(\n]+)/.exec(text);
  if (seedMatch && seedMatch[1]) {
    const rawSeed = seedMatch[1].trim();
    if (!SHARE_SEED_PLACEHOLDERS.has(rawSeed)) {
      seed = normalizeSeedInput(rawSeed);
    }
  }

  let walkerId: WalkerId | null = null;
  const walkerMatch = /行者[：:]\s*([^\s｜|（(\n]+)/.exec(text);
  if (walkerMatch && walkerMatch[1]) {
    const rawWalker = walkerMatch[1].trim();
    const matchedWalker = WALKERS.find((w) => w.name === rawWalker);
    if (matchedWalker) {
      walkerId = matchedWalker.id;
    }
  }

  let arenaMapId: ArenaMapId | null = null;
  const mapMatch = /斗场[：:]\s*([^\s｜|（(\n]+)/.exec(text);
  if (mapMatch && mapMatch[1]) {
    const rawMap = mapMatch[1].trim();
    const matchedMapId = ALL_ARENA_MAP_IDS.find((id) => formatArenaMapName(id) === rawMap);
    if (matchedMapId) {
      arenaMapId = matchedMapId;
    }
  }

  let lampRank: number | null = null;
  const lampMatch = /灯阶\s*[：:]?\s*(\d{1,2})/.exec(text);
  if (lampMatch && lampMatch[1]) {
    const parsedNum = Number(lampMatch[1]);
    if (Number.isFinite(parsedNum) && parsedNum >= MIN_LAMP_RANK) {
      lampRank = clampLampRank(parsedNum, MAX_LAMP_RANK);
    }
  }

  if (seed === null && walkerId === null && arenaMapId === null && lampRank === null) {
    return null;
  }

  return {
    seed,
    walkerId,
    arenaMapId,
    lampRank,
  };
}

/**
 * 将解析出的战报参数安全应用到当前开局配置（尊重已解锁行者与对应行者的最高灯阶上限）：
 * - 未解锁行者不强行切换，保留当前行者并在提示中明确告知；
 * - 超出目标行者已解锁灯阶上限时自动夹取至上限并告知；
 * - 返回单行中文反馈，便于 720p 开局界面零挤占呈现。
 */
export function resolveRunShareImport(
  parsed: ParsedRunShareImport,
  context: RunShareImportContext,
): RunShareImportResolution {
  let nextWalkerId = context.currentWalkerId;
  let lockedWalkerName: string | null = null;

  if (parsed.walkerId !== null) {
    if (
      parsed.walkerId === 'lantern_bearer' ||
      context.unlockedWalkerIds.has(parsed.walkerId)
    ) {
      nextWalkerId = parsed.walkerId;
    } else {
      lockedWalkerName = WALKERS_BY_ID[parsed.walkerId]?.name ?? null;
    }
  }

  const nextArenaMapId = parsed.arenaMapId ?? context.currentArenaMapId;
  const nextSeed = parsed.seed ?? context.currentSeed;

  const walkerCards = buildWalkerSelectCards(
    context.unlockedWalkerIds,
    context.highestClearedLampByWalker,
    nextWalkerId,
  );
  const targetCard = walkerCards.find((c) => c.walker.id === nextWalkerId) ?? walkerCards[0]!;
  const maxAllowedRank = targetCard.maxSelectableLampRank;

  let nextLampRank = clampLampRank(context.currentLampRank, maxAllowedRank);
  let clampedLampFrom: number | null = null;
  if (parsed.lampRank !== null) {
    if (parsed.lampRank > maxAllowedRank) {
      nextLampRank = maxAllowedRank;
      clampedLampFrom = parsed.lampRank;
    } else {
      nextLampRank = clampLampRank(parsed.lampRank, maxAllowedRank);
    }
  }

  const appliedParts: string[] = [];
  if (parsed.walkerId !== null && lockedWalkerName === null) {
    appliedParts.push(WALKERS_BY_ID[nextWalkerId].name);
  }
  if (parsed.arenaMapId !== null) {
    appliedParts.push(formatArenaMapName(nextArenaMapId));
  }
  if (parsed.lampRank !== null && clampedLampFrom === null) {
    appliedParts.push(`灯阶 ${nextLampRank}`);
  }
  if (parsed.seed !== null) {
    appliedParts.push(`种子 ${parsed.seed}`);
  }

  const caveatParts: string[] = [];
  if (lockedWalkerName !== null) {
    caveatParts.push(`行者「${lockedWalkerName}」未解锁`);
  }
  if (clampedLampFrom !== null) {
    caveatParts.push(`灯阶上限已调至 ${nextLampRank} 阶`);
  }

  const hasCaveats = caveatParts.length > 0;
  const appliedText =
    appliedParts.length > 0 ? `✦ 已导入：${appliedParts.join(' · ')}` : '✦ 战报已识别';
  const feedbackText = hasCaveats
    ? `${appliedText}（${caveatParts.join('，')}）`
    : appliedText;

  return {
    walkerId: nextWalkerId,
    arenaMapId: nextArenaMapId,
    lampRank: nextLampRank,
    seed: nextSeed,
    tone: hasCaveats ? 'partial' : 'success',
    feedbackText,
    lockedWalkerName,
    clampedLampFrom,
  };
}

function clampUnitInterval(val: number | undefined, fallback: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Number(Math.max(0, Math.min(1, val)).toFixed(2));
}

/** 严格夹取音量、画质与无障碍防晕动设置到安全合法范围（直接输出 MetaSettings） */
export function sanitizeAccessibilitySettings(
  input: Readonly<Partial<AccessibilitySettings>>,
): AccessibilitySettings {
  return {
    masterVolume: clampUnitInterval(input.masterVolume, DEFAULT_ACCESSIBILITY_SETTINGS.masterVolume),
    sfxVolume: clampUnitInterval(input.sfxVolume, DEFAULT_ACCESSIBILITY_SETTINGS.sfxVolume),
    bgmEnabled:
      typeof input.bgmEnabled === 'boolean'
        ? input.bgmEnabled
        : DEFAULT_ACCESSIBILITY_SETTINGS.bgmEnabled,
    graphicsQuality: isValidGraphicsQuality(input.graphicsQuality)
      ? input.graphicsQuality
      : DEFAULT_ACCESSIBILITY_SETTINGS.graphicsQuality,
    reduceScreenMotion:
      typeof input.reduceScreenMotion === 'boolean'
        ? input.reduceScreenMotion
        : DEFAULT_ACCESSIBILITY_SETTINGS.reduceScreenMotion,
    screenShakeScale: clampUnitInterval(
      input.screenShakeScale,
      DEFAULT_ACCESSIBILITY_SETTINGS.screenShakeScale,
    ),
    showDamageNumbers:
      typeof input.showDamageNumbers === 'boolean'
        ? input.showDamageNumbers
        : DEFAULT_ACCESSIBILITY_SETTINGS.showDamageNumbers,
  };
}
