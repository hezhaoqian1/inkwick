import {
  ELEMENT_META,
  HAND_BASE_STATS,
  SECTS,
  SHOP_WEAPON_SPECS_BY_ID,
  WALKERS,
  WICKS_BY_ID,
  formatWeaponTierStatSummary,
  type WalkerDefinition,
} from '../data';
import {
  HAND_TYPES_ASCENDING,
  MAX_NIGHTS,
  type ManualLevelMap,
  type WalkerId,
  type WeaponId,
  type WeaponInstance,
  type WeaponTier,
  type WickState,
} from '../sim/contracts';
import {
  DEFAULT_META_SETTINGS,
  LAMP_TIERS,
  MAX_LAMP_TIER,
  MIN_LAMP_TIER,
  isValidGraphicsQuality,
  type GraphicsQuality,
  type MetaSettings,
} from '../sim/meta';
import {
  buildOwnedItemsSummary,
  type OwnedItemSummaryEntry,
} from './shopViewModel';
import { UI_THEME } from './styles';
import {
  computeSectResonanceView,
  formatNightTimer,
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

export type RunUnlockKind = 'achievement' | 'walker' | 'wick' | 'weapon';

export interface RunUnlockReward {
  readonly kind: RunUnlockKind;
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface RunResultSummary {
  readonly victory: boolean;
  readonly reachedNight: number;
  readonly maxNights?: number;
  readonly walkerId: WalkerId;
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
  readonly newUnlocks: readonly RunUnlockReward[];
}

export interface RunMetricsViewModel {
  readonly outcomeStamp: string;
  readonly outcomeSubtitle: string;
  readonly nightProgressText: string;
  readonly durationText: string;
  readonly avgCastsPerNightText: string;
  readonly burnoutRate: number;
  readonly burnoutRateText: string;
  /** 对齐 ART_UI_DIRECTION.md §6：满手燃尽占比 < 25% 为健康节奏 */
  readonly burnoutHealthy: boolean;
  readonly highestSingleScoreText: string;
  readonly totalKillsText: string;
  readonly sectResonances: readonly SectResonanceItem[];
  readonly weaponSnapshots: readonly WeaponBuildSnapshotItem[];
  readonly ownedItems: readonly OwnedItemSummaryEntry[];
  readonly totalOwnedItemsCount: number;
  readonly upgradedManuals: readonly {
    readonly name: string;
    readonly level: number;
    readonly baseText: string;
  }[];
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

/** 构建 6 位原创行者的开局选人卡片视图模型（提灯人永远保底解锁） */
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

/** 计算结算页所有核心指标、燃尽率健康度与最终构筑摘要 */
export function computeRunMetricsView(summary: RunResultSummary): RunMetricsViewModel {
  const maxNights = summary.maxNights ?? MAX_NIGHTS;
  const reachedNight = Math.max(1, Math.min(maxNights, Math.floor(summary.reachedNight)));
  const drawn = Math.max(0, summary.cardsDrawn);
  const burned = Math.max(0, Math.min(drawn || summary.cardsBurnedOut, summary.cardsBurnedOut));
  const burnoutRate = drawn > 0 ? burned / drawn : 0;
  const avgCasts = summary.totalCasts / Math.max(1, reachedNight);

  const upgradedManuals = HAND_TYPES_ASCENDING.filter(
    (h) => (summary.manualLevels[h] ?? 1) > 1,
  ).map((h) => {
    const level = summary.manualLevels[h] ?? 1;
    const stats = HAND_BASE_STATS[h];
    const chips = stats.baseChips + (level - 1) * stats.chipsPerLevel;
    const mult = stats.baseMult + (level - 1) * stats.multPerLevel;
    return {
      name: stats.name,
      level,
      baseText: `${chips}×${mult}`,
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
    avgCastsPerNightText: `${avgCasts.toFixed(1)} 次/夜`,
    burnoutRate,
    burnoutRateText: `${(burnoutRate * 100).toFixed(1)}%`,
    burnoutHealthy: burnoutRate < 0.25,
    highestSingleScoreText: Math.max(0, Math.round(summary.highestSingleScore)).toLocaleString('en-US'),
    totalKillsText: Math.max(0, Math.floor(summary.totalKills)).toLocaleString('en-US'),
    sectResonances: computeSectResonanceView(summary.wicks, WICKS_BY_ID, SECTS),
    weaponSnapshots,
    ownedItems,
    totalOwnedItemsCount,
    upgradedManuals,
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
