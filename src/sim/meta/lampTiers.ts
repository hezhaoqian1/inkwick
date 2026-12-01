import { ELEMENTS, type Card, type WalkerId } from '../contracts';
import { DECK_SERVICE_PRICING } from '../../data/shop';
import {
  MAX_LAMP_TIER,
  MIN_LAMP_TIER,
  type CumulativeLampTierModifiers,
  type LampTierConfig,
  type LampTierLevel,
  type MetaSaveData,
} from './types';

/** 常规基准敌人每夜血量增长倍率（对齐 BALANCE.md §3） */
export const BASE_ENEMY_HP_NIGHT_GROWTH = 1.38;

/**
 * 灯阶难度 1–10（逐阶叠加，严格对齐 docs/BALANCE.md §7.2）：
 * 灯阶 1（普通基准，目标胜率 30–40%）→ 灯阶 10（墨海永夜，高手胜率 5–10%）。
 */
export const LAMP_TIERS: readonly LampTierConfig[] = [
  {
    tier: 1,
    name: '素纸初明',
    shortEffect: '标准平衡基准',
    description: '水墨夜市初启的常规试炼，无额外厄运修正。',
    delta: {},
  },
  {
    tier: 2,
    name: '墨雾初起',
    shortEffect: '精英出现率 +10%',
    description: '夜雾渐浓，巡街墨灵中精英出现概率额外提高 10%。',
    delta: {
      eliteSpawnRateDelta: 0.1,
    },
  },
  {
    tier: 3,
    name: '夜市涨潮',
    shortEffect: '夜市物价 +10%',
    description: '香火趋贵，夜市全部商品、刷新与牌组服务价格统一上浮 10%。',
    delta: {
      shopPriceMultDelta: 0.1,
    },
  },
  {
    tier: 4,
    name: '薄纸承锋',
    shortEffect: '行者最大生命 -15%',
    description: '灯纸渐薄，行者最大生命值缩减至 85%，容错显著收紧。',
    delta: {
      playerMaxHpMult: 0.85,
    },
  },
  {
    tier: 5,
    name: '急风骤墨',
    shortEffect: '敌速 +10%，弹速 +12%',
    description: '长街起急风，敌人移动速度提高 10%，敌方弹幕速度提高 12%。',
    delta: {
      enemyMoveSpeedMult: 1.1,
      enemyProjectileSpeedMult: 1.12,
    },
  },
  {
    tier: 6,
    name: '缩袖藏符',
    shortEffect: '手牌上限 -1（8→7）',
    description: '衣袖收紧，战斗手牌上限减少 1 张（常规 8→7），更考验实时出牌与控牌节奏。',
    delta: {
      handLimitDelta: -1,
    },
  },
  {
    tier: 7,
    name: '双煞临巷',
    shortEffect: '第 5 夜起 35% 双词缀精英，三大首领解锁高灯真招且血 +40% / 伤 +20% / 节奏 +15%',
    description:
      '自第 5 夜起 35% 精英将同时携带双词缀（前 4 夜保持单词缀）；第 7 / 14 / 20 夜三大灯魇解锁高灯变体真招（朱笔勾决 / 走马轮灯 / 墨印裂界），血量提升 40%、伤害提升 20% 且攻势提速 15%。',
    delta: {
      dualAffixEliteRate: 0.35,
      dualAffixEliteMinNight: 5,
      bossHpMult: 1.4,
      bossDamageMult: 1.2,
      bossAttackRateMult: 1.15,
    },
  },
  {
    tier: 8,
    name: '严炉惜纸',
    shortEffect: '焚化 +30% 价，牌组硬下限 18 张',
    description: '夜市炉火严苛，焚化删牌价格额外上涨 30%，牌组最低保留下限升至 18 张。',
    delta: {
      incineratePriceMult: 1.3,
      minDeckSize: 18,
    },
  },
  {
    tier: 9,
    name: '沉墨滞笔',
    shortEffect: '摸牌间隔 +0.25s，敌血每夜 ×1.40',
    description: '墨汁凝滞，基础摸牌间隔延长 0.25 秒；常规敌人每夜血量指数倍率由 ×1.38 升至 ×1.40。',
    delta: {
      drawIntervalBonusSec: 0.25,
      enemyHpNightGrowthFactor: 1.4,
    },
  },
  {
    tier: 10,
    name: '墨海永夜',
    shortEffect: '开局 +2 湿墨废牌，Boss 终阶段加速且血/伤累计 +55% / +35%',
    description:
      '开局牌组额外混入 2 张低点「湿墨废牌」，灯魇血量累计升至 +55%、伤害累计升至 +35%，且 Boss 三阶段吞噬与攻势再加速 25%。',
    delta: {
      startingWetInkCards: 2,
      bossHpMult: 1.55,
      bossDamageMult: 1.35,
      bossPhase3SpeedMult: 1.25,
    },
  },
];

export function clampLampTier(tier: number): LampTierLevel {
  if (!Number.isFinite(tier)) {
    return MIN_LAMP_TIER;
  }
  const rounded = Math.floor(tier);
  if (rounded <= MIN_LAMP_TIER) return MIN_LAMP_TIER;
  if (rounded >= MAX_LAMP_TIER) return MAX_LAMP_TIER;
  return rounded as LampTierLevel;
}

export function getLampTierConfig(tier: number): LampTierConfig {
  const clamped = clampLampTier(tier);
  return LAMP_TIERS[clamped - 1]!;
}

/**
 * 计算截至灯阶 `tier`（1..tier 逐阶叠加）的全部生效难度修正。
 */
export function getCumulativeLampTierModifiers(tier: number): CumulativeLampTierModifiers {
  const clamped = clampLampTier(tier);

  let eliteSpawnRateDelta = 0;
  let shopPriceMult = 1;
  let playerMaxHpMult = 1;
  let enemyMoveSpeedMult = 1;
  let enemyProjectileSpeedMult = 1;
  let handLimitDelta = 0;
  let dualAffixEliteRate = 0;
  let dualAffixEliteMinNight = 1;
  let bossHpMult = 1;
  let bossDamageMult = 1;
  let bossAttackRateMult = 1;
  let incineratePriceMult = 1;
  let minDeckSize = DECK_SERVICE_PRICING.minDeckSize;
  let drawIntervalBonusSec = 0;
  let enemyHpNightGrowthFactor = BASE_ENEMY_HP_NIGHT_GROWTH;
  let startingWetInkCards = 0;
  let bossPhase3SpeedMult = 1;

  for (let i = 0; i < clamped; i++) {
    const d = LAMP_TIERS[i]!.delta;
    if (d.eliteSpawnRateDelta !== undefined) {
      eliteSpawnRateDelta = Number((eliteSpawnRateDelta + d.eliteSpawnRateDelta).toFixed(4));
    }
    if (d.shopPriceMultDelta !== undefined) {
      shopPriceMult = Number((shopPriceMult + d.shopPriceMultDelta).toFixed(4));
    }
    if (d.playerMaxHpMult !== undefined) {
      playerMaxHpMult = Number((playerMaxHpMult * d.playerMaxHpMult).toFixed(4));
    }
    if (d.enemyMoveSpeedMult !== undefined) {
      enemyMoveSpeedMult = Number((enemyMoveSpeedMult * d.enemyMoveSpeedMult).toFixed(4));
    }
    if (d.enemyProjectileSpeedMult !== undefined) {
      enemyProjectileSpeedMult = Number(
        (enemyProjectileSpeedMult * d.enemyProjectileSpeedMult).toFixed(4),
      );
    }
    if (d.handLimitDelta !== undefined) {
      handLimitDelta += d.handLimitDelta;
    }
    if (d.dualAffixEliteRate !== undefined) {
      dualAffixEliteRate = Math.max(dualAffixEliteRate, d.dualAffixEliteRate);
    }
    if (d.dualAffixEliteMinNight !== undefined) {
      dualAffixEliteMinNight = Math.max(dualAffixEliteMinNight, d.dualAffixEliteMinNight);
    }
    if (d.bossHpMult !== undefined) {
      bossHpMult = Math.max(bossHpMult, Number(d.bossHpMult.toFixed(4)));
    }
    if (d.bossDamageMult !== undefined) {
      bossDamageMult = Math.max(bossDamageMult, Number(d.bossDamageMult.toFixed(4)));
    }
    if (d.bossAttackRateMult !== undefined) {
      bossAttackRateMult = Number((bossAttackRateMult * d.bossAttackRateMult).toFixed(4));
    }
    if (d.incineratePriceMult !== undefined) {
      incineratePriceMult = Number((incineratePriceMult * d.incineratePriceMult).toFixed(4));
    }
    if (d.minDeckSize !== undefined) {
      minDeckSize = Math.max(minDeckSize, d.minDeckSize);
    }
    if (d.drawIntervalBonusSec !== undefined) {
      drawIntervalBonusSec = Number((drawIntervalBonusSec + d.drawIntervalBonusSec).toFixed(4));
    }
    if (d.enemyHpNightGrowthFactor !== undefined) {
      enemyHpNightGrowthFactor = Math.max(enemyHpNightGrowthFactor, d.enemyHpNightGrowthFactor);
    }
    if (d.startingWetInkCards !== undefined) {
      startingWetInkCards += d.startingWetInkCards;
    }
    if (d.bossPhase3SpeedMult !== undefined) {
      bossPhase3SpeedMult = Number((bossPhase3SpeedMult * d.bossPhase3SpeedMult).toFixed(4));
    }
  }

  return {
    tier: clamped,
    eliteSpawnRateDelta,
    shopPriceMult,
    playerMaxHpMult,
    enemyMoveSpeedMult,
    enemyProjectileSpeedMult,
    handLimitDelta,
    dualAffixEliteRate,
    dualAffixEliteMinNight,
    bossHpMult,
    bossDamageMult,
    bossAttackRateMult,
    incineratePriceMult,
    minDeckSize,
    drawIntervalBonusSec,
    enemyHpNightGrowthFactor,
    startingWetInkCards,
    bossPhase3SpeedMult,
  };
}

/**
 * 查询某行者当前最高可选择的灯阶（通关灯阶 k 自动解锁 k+1，最高 10）。
 */
export function getMaxSelectableLampTier(
  save: MetaSaveData,
  walkerId: WalkerId,
): LampTierLevel {
  const maxCleared = save.maxClearedTierByWalker[walkerId] ?? 0;
  return clampLampTier(Math.max(0, Math.floor(maxCleared)) + 1);
}

/**
 * 生成灯阶 10「墨海永夜」开局混入的湿墨废牌（交替 1 点 / 2 点无蜡封异色废牌，
 * 避免塞入 2 张同 1 点白送对子或双奇数增强暗针/逆纸）。
 */
export function createWetInkJunkCards(count: number, idPrefix = 'card_wet_ink'): Card[] {
  const safeCount = Math.max(0, Math.floor(count));
  const cards: Card[] = [];
  for (let i = 0; i < safeCount; i++) {
    cards.push({
      id: `${idPrefix}_${i + 1}`,
      element: ELEMENTS[i % ELEMENTS.length]!,
      rank: (i % 2) + 1,
      seal: 'none',
    });
  }
  return cards;
}
