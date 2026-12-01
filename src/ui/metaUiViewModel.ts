import {
  DEFAULT_STARTER_DECK_ID,
  ELEMENT_META,
  HAND_BASE_STATS,
  SECTS,
  SHOP_WEAPON_SPECS_BY_ID,
  STARTER_DECKS,
  STARTER_DECKS_BY_ID,
  WALKERS,
  WALKERS_BY_ID,
  WICKS_BY_ID,
  formatWeaponTierStatSummary,
  type StarterDeckDefinition,
  type StarterDeckId,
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
  ACHIEVEMENTS,
  DEFAULT_META_SETTINGS,
  LAMP_TIERS,
  MAX_LAMP_TIER,
  MIN_LAMP_TIER,
  isValidGraphicsQuality,
  type GraphicsQuality,
  type LifetimeStats,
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

export interface StarterDeckCardViewModel {
  readonly deck: StarterDeckDefinition;
  readonly unlocked: boolean;
  readonly isSelected: boolean;
  readonly summaryChip: string;
  readonly unlockHint: string;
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
  /** 可选已解锁成就集合（用于精准过滤下局冲刺目标；缺省时由 RunResultUI 只读回退读取本地存档） */
  readonly unlockedAchievementIds?: ReadonlySet<string> | readonly string[];
  /** 可选跨局累计统计（如 totalFrozenEnemies、totalFusionsTriggered、highestSingleScore） */
  readonly lifetimeStats?: Readonly<Partial<LifetimeStats>>;
  /** 可选本局专项进度（如本局烬法次数、雷链最高跳数、顺子次数等） */
  readonly runAchievementProgress?: Readonly<RunAchievementProgressSnapshot>;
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
  /** 最多 3 条最接近达成的未解锁下局冲刺目标（全解锁时为空数组） */
  readonly nextUnlockGoals: readonly NextUnlockGoalItem[];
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
  const boss7Defeated = Boolean(rp?.bossDefeatedNights?.includes(7)) || nightsCleared >= 7 || summary.victory;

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
        current = nightsCleared;
        target = 7;
        if (boss7Defeated) continue;
        progressText = `已过 ${current} / 7 夜`;
        remainingHint =
          current >= 5
            ? '再闯至第 7 夜击败「纸面判官」即可解锁'
            : '推进至第 7 夜击败首领「纸面判官」';
        if (current < 4) bonus -= 0.12;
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

/** 计算结算页所有核心指标、燃尽率健康度、最终构筑摘要与下局冲刺解锁目标 */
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
    nextUnlockGoals: computeNextUnlockGoals(summary, 3),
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
