import type { WalkerId, WeaponId } from '../contracts';
import {
  ACHIEVEMENTS_BY_ID,
  ALL_STARTER_DECK_IDS,
  ALL_WALKER_IDS,
  ALL_WEAPON_IDS,
  ALL_WICK_IDS,
  INITIAL_UNLOCKED_DECKS,
  INITIAL_UNLOCKED_WALKERS,
  INITIAL_UNLOCKED_WEAPONS,
  INITIAL_UNLOCKED_WICKS,
} from './achievements';
import { isValidDateKey } from './dailyChallenge';
import {
  CURRENT_META_SCHEMA_VERSION,
  MAX_LAMP_TIER,
  META_BACKUP_KEY,
  META_SAVE_KEY,
  type DailyRecord,
  type GraphicsQuality,
  type LifetimeStats,
  type MetaSaveData,
  type MetaSettings,
  type StarterDeckId,
  type StorageLike,
} from './types';

export const DEFAULT_META_SETTINGS: Readonly<MetaSettings> = {
  masterVolume: 0.8,
  sfxVolume: 0.9,
  bgmEnabled: true,
  graphicsQuality: 'high',
  reduceScreenMotion: false,
  screenShakeScale: 1.0,
  showDamageNumbers: true,
};

export function isValidGraphicsQuality(value: unknown): value is GraphicsQuality {
  return value === 'high' || value === 'medium' || value === 'low';
}

export const DEFAULT_LIFETIME_STATS: Readonly<LifetimeStats> = {
  totalRuns: 0,
  totalVictories: 0,
  totalNightsCleared: 0,
  totalKills: 0,
  totalFrozenEnemies: 0,
  totalCardsCast: 0,
  totalFusionsTriggered: 0,
  totalCardsBurned: 0,
  highestSingleScore: 0,
  highestNightReached: 0,
};

const VALID_WALKER_SET = new Set<string>(ALL_WALKER_IDS);
const VALID_WEAPON_SET = new Set<string>(ALL_WEAPON_IDS);
const VALID_WICK_SET = new Set<string>(ALL_WICK_IDS);
const VALID_DECK_SET = new Set<string>(ALL_STARTER_DECK_IDS);

function createDefaultClearedTiers(): Record<WalkerId, number> {
  return {
    lantern_bearer: 0,
    book_burner: 0,
    frost_wanderer: 0,
    thunder_disciple: 0,
    faceless_actor: 0,
    gambler: 0,
    formation_master: 0,
  };
}

/**
 * 创建全新的 v1 默认局外存档：
 * - 初始解锁 1 名行者（提灯人）、6 把基础武器、32 个初始灯芯（含 M1 全部 10 核心 + 前 3 个并蒂）。
 */
export function createDefaultMetaSave(nowIso = '2026-01-01T00:00:00.000Z'): MetaSaveData {
  return {
    schemaVersion: CURRENT_META_SCHEMA_VERSION,
    updatedAt: nowIso,
    unlockedWalkers: INITIAL_UNLOCKED_WALKERS.slice(),
    unlockedWeapons: INITIAL_UNLOCKED_WEAPONS.slice(),
    unlockedWicks: INITIAL_UNLOCKED_WICKS.slice(),
    unlockedDecks: INITIAL_UNLOCKED_DECKS.slice(),
    unlockedAchievements: [],
    maxClearedTierByWalker: createDefaultClearedTiers(),
    lifetimeStats: { ...DEFAULT_LIFETIME_STATS },
    dailyRecords: {},
    settings: { ...DEFAULT_META_SETTINGS },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function readClampedUnitFloat(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, Number(value.toFixed(4))));
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] === 'string') {
      out.push(value[i] as string);
    }
  }
  return out;
}

function readGraphicsQuality(value: unknown, fallback: GraphicsQuality): GraphicsQuality {
  return isValidGraphicsQuality(value) ? value : fallback;
}

function sanitizeSettings(raw: unknown): MetaSettings {
  if (!isPlainObject(raw)) {
    return { ...DEFAULT_META_SETTINGS };
  }
  return {
    masterVolume: readClampedUnitFloat(raw.masterVolume, DEFAULT_META_SETTINGS.masterVolume),
    sfxVolume: readClampedUnitFloat(raw.sfxVolume, DEFAULT_META_SETTINGS.sfxVolume),
    bgmEnabled: readBoolean(raw.bgmEnabled, DEFAULT_META_SETTINGS.bgmEnabled),
    graphicsQuality: readGraphicsQuality(
      raw.graphicsQuality,
      DEFAULT_META_SETTINGS.graphicsQuality,
    ),
    reduceScreenMotion: readBoolean(
      raw.reduceScreenMotion,
      DEFAULT_META_SETTINGS.reduceScreenMotion,
    ),
    screenShakeScale: readClampedUnitFloat(
      raw.screenShakeScale,
      DEFAULT_META_SETTINGS.screenShakeScale,
    ),
    showDamageNumbers: readBoolean(
      raw.showDamageNumbers,
      DEFAULT_META_SETTINGS.showDamageNumbers,
    ),
  };
}

function sanitizeLifetimeStats(raw: unknown): LifetimeStats {
  if (!isPlainObject(raw)) {
    return { ...DEFAULT_LIFETIME_STATS };
  }
  return {
    totalRuns: readNonNegativeInt(raw.totalRuns, 0),
    totalVictories: readNonNegativeInt(raw.totalVictories, 0),
    totalNightsCleared: readNonNegativeInt(raw.totalNightsCleared, 0),
    totalKills: readNonNegativeInt(raw.totalKills, 0),
    totalFrozenEnemies: readNonNegativeInt(raw.totalFrozenEnemies, 0),
    totalCardsCast: readNonNegativeInt(raw.totalCardsCast, 0),
    totalFusionsTriggered: readNonNegativeInt(raw.totalFusionsTriggered, 0),
    totalCardsBurned: readNonNegativeInt(raw.totalCardsBurned, 0),
    highestSingleScore: readNonNegativeInt(raw.highestSingleScore, 0),
    highestNightReached: readNonNegativeInt(raw.highestNightReached, 0),
  };
}

function sanitizeClearedTiers(raw: unknown): Record<WalkerId, number> {
  const result = createDefaultClearedTiers();
  if (!isPlainObject(raw)) {
    return result;
  }
  for (let i = 0; i < ALL_WALKER_IDS.length; i++) {
    const walkerId = ALL_WALKER_IDS[i]!;
    const v = raw[walkerId];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      result[walkerId] = Math.min(MAX_LAMP_TIER, Math.floor(v));
    }
  }
  return result;
}

function sanitizeDailyRecords(
  raw: unknown,
  fallbackIso: string,
): Record<string, DailyRecord> {
  const clean: Record<string, DailyRecord> = {};
  if (!isPlainObject(raw)) {
    return clean;
  }
  for (const [key, entry] of Object.entries(raw)) {
    if (!isValidDateKey(key) || !isPlainObject(entry)) {
      continue;
    }
    const firstRunScore = readNonNegativeInt(entry.firstRunScore, -1);
    const bestScoreRaw = readNonNegativeInt(entry.bestScore, -1);
    if (firstRunScore < 0 && bestScoreRaw < 0) {
      continue;
    }
    const safeFirst = Math.max(0, firstRunScore >= 0 ? firstRunScore : bestScoreRaw);
    const safeBest = Math.max(safeFirst, bestScoreRaw >= 0 ? bestScoreRaw : safeFirst);
    const attempts = Math.max(1, readNonNegativeInt(entry.attempts, 1));
    const cleared = readBoolean(entry.cleared, false);
    const firstCompletedAt =
      typeof entry.firstCompletedAt === 'string' && entry.firstCompletedAt.length > 0
        ? entry.firstCompletedAt
        : fallbackIso;
    const lastPlayedAt =
      typeof entry.lastPlayedAt === 'string' && entry.lastPlayedAt.length > 0
        ? entry.lastPlayedAt
        : firstCompletedAt;

    clean[key] = {
      dateKey: key,
      firstRunScore: safeFirst,
      bestScore: safeBest,
      attempts,
      cleared,
      firstCompletedAt,
      lastPlayedAt,
    };
  }
  return clean;
}

export interface MigrateMetaSaveResult {
  readonly data: MetaSaveData;
  readonly migrated: boolean;
  readonly recoveredFromCorruption: boolean;
}

/**
 * 存档迁移与字段级白名单清洗（纯函数，永不抛错）：
 * - 支持 `v0`（缺失 `schemaVersion` 或 `schemaVersion === 0`）迁移到 `v1`；
 * - 逐字段按白名单清洗，单字段缺失或损坏仅回退该字段默认，绝不丢弃其余合法进度；
 * - 遇到未来更高 `schemaVersion` 绝不抛错，保留可识别合法字段与原版本号；
 * - 顶层非对象/null/数组视为损坏，回退默认并标记 `recoveredFromCorruption: true`。
 */
export function migrateMetaSave(
  raw: unknown,
  nowIso = '2026-01-01T00:00:00.000Z',
): MigrateMetaSaveResult {
  if (!isPlainObject(raw)) {
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: true,
    };
  }

  const rawVersion = raw.schemaVersion;
  const hasNumericVersion =
    typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion >= 0;

  // 若既没有合法版本号、又没有任何可识别的历史键，视为未知损坏对象
  const knownKeys = [
    'unlockedWalkers',
    'walkers',
    'unlockedWeapons',
    'weapons',
    'unlockedWicks',
    'wicks',
    'unlockedDecks',
    'decks',
    'unlockedAchievements',
    'achievements',
    'maxClearedTierByWalker',
    'clearedTiers',
    'lifetimeStats',
    'stats',
    'dailyRecords',
    'settings',
  ];
  const hasAnyKnownKey = knownKeys.some((k) => k in raw);
  if (!hasNumericVersion && !hasAnyKnownKey) {
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: true,
    };
  }

  const sourceVersion = hasNumericVersion ? rawVersion : 0;
  const isV0Migration = sourceVersion < CURRENT_META_SCHEMA_VERSION;
  const isFutureVersion = sourceVersion > CURRENT_META_SCHEMA_VERSION;
  const resolvedVersion = isFutureVersion ? sourceVersion : CURRENT_META_SCHEMA_VERSION;

  // 兼容 v0 早期简写键名（walkers / weapons / wicks / achievements / clearedTiers / stats）
  const rawWalkers = readStringArray(raw.unlockedWalkers ?? raw.walkers);
  const rawWeapons = readStringArray(raw.unlockedWeapons ?? raw.weapons);
  const rawWicks = readStringArray(raw.unlockedWicks ?? raw.wicks);
  const rawDecks = readStringArray(raw.unlockedDecks ?? raw.decks);
  const rawAchievements = readStringArray(raw.unlockedAchievements ?? raw.achievements);

  const walkerSet = new Set<WalkerId>(INITIAL_UNLOCKED_WALKERS);
  for (const w of rawWalkers) {
    if (VALID_WALKER_SET.has(w)) walkerSet.add(w as WalkerId);
  }

  const weaponSet = new Set<WeaponId>(INITIAL_UNLOCKED_WEAPONS);
  for (const wp of rawWeapons) {
    if (VALID_WEAPON_SET.has(wp)) weaponSet.add(wp as WeaponId);
  }

  const wickSet = new Set<string>(INITIAL_UNLOCKED_WICKS);
  for (const wk of rawWicks) {
    if (VALID_WICK_SET.has(wk)) wickSet.add(wk);
  }

  const deckSet = new Set<StarterDeckId>(INITIAL_UNLOCKED_DECKS);
  for (const dk of rawDecks) {
    if (VALID_DECK_SET.has(dk)) deckSet.add(dk as StarterDeckId);
  }

  const achievementSet = new Set<string>();
  for (const achId of rawAchievements) {
    const def = ACHIEVEMENTS_BY_ID[achId];
    if (!def) continue;
    achievementSet.add(achId);
    // 补齐已达成成就应有的全部解锁奖励，保证一致性（含已通第 5 夜旧档自动补齐蜡印残帙）
    if (def.reward.walkers) {
      for (const w of def.reward.walkers) walkerSet.add(w);
    }
    if (def.reward.weapons) {
      for (const wp of def.reward.weapons) weaponSet.add(wp);
    }
    if (def.reward.wicks) {
      for (const wk of def.reward.wicks) wickSet.add(wk);
    }
    if (def.reward.decks) {
      for (const dk of def.reward.decks) deckSet.add(dk);
    }
  }

  const updatedAt =
    typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0 ? raw.updatedAt : nowIso;

  const data: MetaSaveData = {
    schemaVersion: resolvedVersion,
    updatedAt: isV0Migration ? nowIso : updatedAt,
    unlockedWalkers: Array.from(walkerSet),
    unlockedWeapons: Array.from(weaponSet),
    unlockedWicks: Array.from(wickSet),
    unlockedDecks: Array.from(deckSet),
    unlockedAchievements: Array.from(achievementSet),
    maxClearedTierByWalker: sanitizeClearedTiers(raw.maxClearedTierByWalker ?? raw.clearedTiers),
    lifetimeStats: sanitizeLifetimeStats(raw.lifetimeStats ?? raw.stats),
    dailyRecords: sanitizeDailyRecords(raw.dailyRecords, updatedAt),
    settings: sanitizeSettings(raw.settings),
  };

  return {
    data,
    migrated: isV0Migration,
    recoveredFromCorruption: false,
  };
}

export interface LoadMetaSaveResult {
  readonly data: MetaSaveData;
  readonly migrated: boolean;
  readonly recoveredFromCorruption: boolean;
  readonly backedUpCorrupted: boolean;
}

export interface SaveMetaSaveResult {
  readonly ok: boolean;
  readonly error?: string;
}

function backupCorruptedRaw(storage: StorageLike, rawText: string): boolean {
  try {
    storage.setItem(META_BACKUP_KEY, rawText);
    return true;
  } catch {
    return false;
  }
}

/**
 * 从可注入 `StorageLike` 读取局外存档：
 * - 空存储或读取异常安全回退默认存档；
 * - 遇到损坏 JSON 或非法顶层结构，自动备份原文至 `META_BACKUP_KEY` 后回退默认；
 * - 遇到 `v0` 旧档自动迁移至 `v1` 并静默尝试回写。
 */
export function loadMetaSave(
  storage: StorageLike | null,
  nowIso = '2026-01-01T00:00:00.000Z',
): LoadMetaSaveResult {
  if (!storage) {
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: false,
      backedUpCorrupted: false,
    };
  }

  let rawText: string | null = null;
  try {
    rawText = storage.getItem(META_SAVE_KEY);
  } catch {
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: true,
      backedUpCorrupted: false,
    };
  }

  if (rawText === null || rawText.trim().length === 0) {
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: false,
      backedUpCorrupted: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const backedUp = backupCorruptedRaw(storage, rawText);
    return {
      data: createDefaultMetaSave(nowIso),
      migrated: false,
      recoveredFromCorruption: true,
      backedUpCorrupted: backedUp,
    };
  }

  const migratedRes = migrateMetaSave(parsed, nowIso);
  if (migratedRes.recoveredFromCorruption) {
    const backedUp = backupCorruptedRaw(storage, rawText);
    return {
      data: migratedRes.data,
      migrated: false,
      recoveredFromCorruption: true,
      backedUpCorrupted: backedUp,
    };
  }

  if (migratedRes.migrated) {
    saveMetaSave(storage, migratedRes.data);
  }

  return {
    data: migratedRes.data,
    migrated: migratedRes.migrated,
    recoveredFromCorruption: false,
    backedUpCorrupted: false,
  };
}

/**
 * 持久化局外存档（安全捕获 QuotaExceededError 等一切存储异常，绝不崩溃）。
 */
export function saveMetaSave(
  storage: StorageLike | null,
  data: MetaSaveData,
): SaveMetaSaveResult {
  if (!storage) {
    return { ok: false, error: 'Storage is unavailable' };
  }
  try {
    storage.setItem(META_SAVE_KEY, JSON.stringify(data));
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

/** 纯内存 StorageLike 工厂（供无头模拟器与单元测试零依赖注入） */
export function createMemoryStorage(initial?: Readonly<Record<string, string>>): StorageLike {
  const store = new Map<string, string>(initial ? Object.entries(initial) : undefined);
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}
