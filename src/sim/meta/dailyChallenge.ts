import { hashSeed, SeededRng } from '../core/rng';
import { WICKS } from '../../data/wicks';
import { ALL_WALKER_IDS } from './achievements';
import { clampLampTier } from './lampTiers';
import type {
  DailyAnomalyDefinition,
  DailyChallengeConfig,
  DailyRecord,
  DailyScoreInput,
  LampTierLevel,
  MetaSaveData,
} from './types';

/** 6 条原创水墨每日异象词条 */
export const DAILY_ANOMALIES: readonly DailyAnomalyDefinition[] = [
  {
    id: 'anomaly_rush_ink',
    name: '急墨催卷',
    shortEffect: '摸牌提速 20%，手牌上限 -1',
    description: '纸卷流转飞快：基础摸牌间隔缩短 20%，但手牌上限额外减少 1 张。',
    modifiers: { drawIntervalMult: 0.8, handLimitDelta: -1 },
  },
  {
    id: 'anomaly_glaze_fair',
    name: '琉璃夜会',
    shortEffect: '开局 4 张琉璃牌，夜市涨价 15%',
    description: '窑火大开：初始牌组随机 4 张牌附带琉璃蜡封，但夜市全场涨价 15%。',
    modifiers: { startingGlazeCards: 4, shopPriceMult: 1.15 },
  },
  {
    id: 'anomaly_twin_resonance',
    name: '并蒂良宵',
    shortEffect: '首槽必现专属并蒂，敌速 +10%',
    description: '夜市每夜首个灯芯槽必定出现专属「并蒂」灯芯，但所有敌人移速提高 10%。',
    modifiers: { guaranteedFirstWickTwin: true, enemyMoveSpeedMult: 1.1 },
  },
  {
    id: 'anomaly_miser_night',
    name: '惜墨守财',
    shortEffect: '开局 +60 墨滴，利息上限降为 +2',
    description: '商行预支盘缠：开局自带 60 墨滴，但每夜存款利息上限降至 +2。',
    modifiers: { startingInkBonus: 60, maxInterestOverride: 2 },
  },
  {
    id: 'anomaly_elite_parade',
    name: '百鬼夜行',
    shortEffect: '精英率 +25%，精英墨滴翻倍',
    description: '长街煞气大盛：精英出现概率额外提高 25%，击败精英掉落双倍墨滴。',
    modifiers: { eliteSpawnRateDelta: 0.25, eliteInkDropMult: 2.0 },
  },
  {
    id: 'anomaly_crimson_moon',
    name: '赤月焚纸',
    shortEffect: '全牌型基础倍率 +1，生命 -15%',
    description: '赤月照棚：所有牌型基础倍率永久 +1，但行者最大生命值缩减 15%。',
    modifiers: { allHandBaseMultBonus: 1, playerMaxHpMult: 0.85 },
  },
];

/** 每日起始赐福灯芯候选池（覆盖普通/罕见/稀有通用与并蒂灯芯，排除绝品与行者专属芯避免错配与种子漂移） */
const DAILY_BLESSING_WICK_POOL: readonly string[] = WICKS.filter(
  (w) =>
    w.rarity !== 'legendary' &&
    (!w.exclusiveWalkerIds || w.exclusiveWalkerIds.length === 0),
).map((w) => w.id);

const DATE_KEY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 将 Date 严格格式化为 UTC `YYYY-MM-DD` 日期键。
 */
export function formatUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 校验日期键是否为严格合法的 UTC 公历 `YYYY-MM-DD`。
 */
export function isValidDateKey(dateKey: string): boolean {
  const match = DATE_KEY_REGEX.exec(dateKey);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * 判断 UTC 日期键是否为周末（周六=6 或周日=0）。
 */
export function isUtcWeekend(dateKey: string): boolean {
  if (!isValidDateKey(dateKey)) {
    throw new RangeError(`isUtcWeekend: invalid UTC dateKey "${dateKey}"`);
  }
  const match = DATE_KEY_REGEX.exec(dateKey)!;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  const dayOfWeek = dt.getUTCDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}

/**
 * 基于 UTC `YYYY-MM-DD` 确定性生成当日每日挑战配置：
 * - 固定行者（7 选 1，无视玩家局外是否已解锁）；
 * - 工作日固定灯阶 2–3，周末固定灯阶 4–5；
 * - 1 个非临时起始赐福灯芯；
 * - 1 条原创每日异象词条（6 选 1）；
 * - 独立确定性 `runSeed`（通过 `hashSeed` 派生）。
 */
export function generateDailyChallenge(dateKey: string): DailyChallengeConfig {
  if (!isValidDateKey(dateKey)) {
    throw new RangeError(
      `generateDailyChallenge: expected valid UTC YYYY-MM-DD dateKey, got "${dateKey}"`,
    );
  }

  const weekend = isUtcWeekend(dateKey);
  const configRng = new SeededRng(`inkwick_daily_v1:${dateKey}`);

  const walkerId = configRng.pick(ALL_WALKER_IDS);
  const lampTier: LampTierLevel = weekend
    ? (configRng.nextInt(4, 5) as LampTierLevel)
    : (configRng.nextInt(2, 3) as LampTierLevel);
  const blessingWickId = configRng.pick(DAILY_BLESSING_WICK_POOL);
  const anomaly = configRng.pick(DAILY_ANOMALIES);
  const runSeed = hashSeed(`inkwick_daily_run_v1:${dateKey}`);

  return {
    dateKey,
    isWeekend: weekend,
    walkerId,
    lampTier,
    blessingWickId,
    blessingWickTemporary: false,
    anomaly,
    runSeed,
  };
}

/**
 * 每日挑战确定性计分公式（纯非负整数，兼顾通关夜数、灯阶难度、击杀、最高爆发与余血余钱）。
 */
export function computeDailyScore(input: DailyScoreInput): number {
  const nightsCleared = Math.max(0, Math.floor(input.nightsCleared));
  const tier = clampLampTier(input.lampTier);
  const kills = Math.max(0, Math.floor(input.kills));
  const highestSingleScore = Math.max(0, Math.floor(input.highestSingleScore));
  const finalInkDrops = Math.max(0, Math.floor(input.finalInkDrops));
  const hpPct = Math.min(1, Math.max(0, Number.isFinite(input.remainingHpPct) ? input.remainingHpPct : 0));

  const survivalPoints = nightsCleared * 500 + (input.victory ? 5000 : 0);
  const killPoints = kills * 8;
  // 对最高单发分采用平方根收敛，避免纯无限刷分淹没通关与走位贡献
  const burstPoints = Math.min(15_000, Math.floor(Math.sqrt(highestSingleScore) * 20));
  const finishBonus =
    Math.round(hpPct * 1500) + Math.min(1000, finalInkDrops * 4);

  const tierMultiplier = 1 + (tier - 1) * 0.15;
  return Math.max(0, Math.round((survivalPoints + killPoints + burstPoints + finishBonus) * tierMultiplier));
}

export interface RecordDailyAttemptOutput {
  readonly save: MetaSaveData;
  readonly record: DailyRecord;
  readonly isFirstRun: boolean;
  readonly isNewBest: boolean;
}

/**
 * 双轨记录每日挑战成绩：
 * - 首次提交锁定 `firstRunScore`（正式榜成绩，后续重玩绝不覆盖）；
 * - 后续重玩仅递增 `attempts` 并刷新 `bestScore` 与 `cleared`。
 */
export function recordDailyAttempt(
  save: MetaSaveData,
  dateKey: string,
  score: number,
  cleared: boolean,
  nowIso = '2026-01-01T00:00:00.000Z',
): RecordDailyAttemptOutput {
  if (!isValidDateKey(dateKey)) {
    throw new RangeError(`recordDailyAttempt: invalid UTC dateKey "${dateKey}"`);
  }
  const safeScore = Math.max(0, Math.floor(Number.isFinite(score) ? score : 0));
  const prev = save.dailyRecords[dateKey];

  let record: DailyRecord;
  let isFirstRun: boolean;
  let isNewBest: boolean;

  if (!prev) {
    isFirstRun = true;
    isNewBest = true;
    record = {
      dateKey,
      firstRunScore: safeScore,
      bestScore: safeScore,
      attempts: 1,
      cleared,
      firstCompletedAt: nowIso,
      lastPlayedAt: nowIso,
    };
  } else {
    isFirstRun = false;
    isNewBest = safeScore > prev.bestScore;
    record = {
      dateKey,
      firstRunScore: prev.firstRunScore, // 首局正式分永久锁定
      bestScore: Math.max(prev.bestScore, safeScore),
      attempts: prev.attempts + 1,
      cleared: prev.cleared || cleared,
      firstCompletedAt: prev.firstCompletedAt,
      lastPlayedAt: nowIso,
    };
  }

  const nextSave: MetaSaveData = {
    ...save,
    updatedAt: nowIso,
    dailyRecords: {
      ...save.dailyRecords,
      [dateKey]: record,
    },
  };

  return {
    save: nextSave,
    record,
    isFirstRun,
    isNewBest,
  };
}
