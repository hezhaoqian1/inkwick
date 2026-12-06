import type { HandType } from '../sim/contracts';
import type { HandBaseStats } from '../sim/cards/types';

/** 单牌型自身研习等级硬上限（5 杂「墨海通玄」临时 +1 级可正常在其上叠至 Lv.15+1） */
export const MAX_MANUAL_LEVEL = 15;

export interface HandCatalogEntry extends HandBaseStats {
  /** 牌型终乘威能系数（散牌 1张 0.30 随打牌数插值至 5张 1.00，对子 1.10 → 五条 2.20） */
  readonly handPowerMult: number;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly manualName: string;
  readonly manualDescription: string;
  readonly manualPrice: number;
}

/**
 * 10 种牌型基础数值与原创诀谱定义（严格对齐 `docs/BALANCE.md` 与 `src/sim/contracts.ts`）：
 * - Lv.1 基础筹码与倍率全部保持稳定；
 * - M2.2 诀谱成长曲线按牌型成型难度梯度拉开差距（散牌 +12/+1、对子 +14/+1、两对 +32/+3、三条 +30/+3、
 *   同元素 +32/+3、顺子 +38/+4、葫芦 +40/+4、四条 +45/+5、同元素顺子 +55/+6、五条 +60/+7）；
 * - `handPowerMult` 牌型终乘威能阶梯（0.30 → 2.20）在乘区末尾按牌型品阶放大两对及以上高阶大牌爆发，拉开动脑与乱按差距。
 */
export const HAND_BASE_STATS: Readonly<Record<HandType, HandCatalogEntry>> = {
  high_card: {
    handType: 'high_card',
    baseChips: 8,
    baseMult: 1,
    chipsPerLevel: 12,
    multPerLevel: 1,
    handPowerMult: 0.3,
    name: '散牌',
    shortName: '散',
    description: '未构成其他牌型时，仅取点数最高的一张作为成牌计分。',
    manualName: '《孤烛诀》',
    manualDescription: '提升「散牌」等级：+12 筹码，+1 倍率。',
    manualPrice: 12,
  },
  pair: {
    handType: 'pair',
    baseChips: 16,
    baseMult: 2,
    chipsPerLevel: 14,
    multPerLevel: 1,
    handPowerMult: 1.1,
    name: '对子',
    shortName: '对',
    description: '包含 2 张点数相同的符牌，出手最稳、节奏最快；第 8 夜起，对子及以上成牌法术命中「反弹」精英可将其沉默 3.5 秒。',
    manualName: '《双烛诀》',
    manualDescription: '提升「对子」等级：+14 筹码，+1 倍率。',
    manualPrice: 14,
  },
  two_pair: {
    handType: 'two_pair',
    baseChips: 26,
    baseMult: 3,
    chipsPerLevel: 32,
    multPerLevel: 3,
    handPowerMult: 1.48,
    name: '两对',
    shortName: '两对',
    description: '包含两组不同点数的对子，是触发双元素融合（2+2）的最低门槛。',
    manualName: '《双联诀》',
    manualDescription: '提升「两对」等级：+32 筹码，+3 倍率。',
    manualPrice: 16,
  },
  three_of_a_kind: {
    handType: 'three_of_a_kind',
    baseChips: 34,
    baseMult: 3,
    chipsPerLevel: 30,
    multPerLevel: 3,
    handPowerMult: 1.5,
    name: '三条',
    shortName: '三条',
    description: '包含 3 张点数相同的符牌，单卡效率高、便于控牌留手。',
    manualName: '《三才诀》',
    manualDescription: '提升「三条」等级：+30 筹码，+3 倍率。',
    manualPrice: 18,
  },
  flush: {
    handType: 'flush',
    baseChips: 38,
    baseMult: 4,
    chipsPerLevel: 32,
    multPerLevel: 3,
    handPowerMult: 1.52,
    name: '同元素',
    shortName: '同素',
    description: '5 张相同元素的符牌，天然契合纯色门派与单元素灯芯。',
    manualName: '《一色诀》',
    manualDescription: '提升「同元素」等级：+32 筹码，+3 倍率。',
    manualPrice: 20,
  },
  straight: {
    handType: 'straight',
    baseChips: 48,
    baseMult: 5,
    chipsPerLevel: 38,
    multPerLevel: 4,
    handPowerMult: 1.62,
    name: '顺子',
    shortName: '顺',
    description: '5 张点数连续的符牌，高眼算难度带来更丰厚的基础倍率与诀谱成长。',
    manualName: '《行云诀》',
    manualDescription: '提升「顺子」等级：+38 筹码，+4 倍率。',
    manualPrice: 22,
  },
  full_house: {
    handType: 'full_house',
    baseChips: 62,
    baseMult: 6,
    chipsPerLevel: 40,
    multPerLevel: 4,
    handPowerMult: 1.72,
    name: '葫芦',
    shortName: '葫芦',
    description: '由一组三条与一组对子构成，全 5 张成牌，双色融合（3+2）主力牌型。',
    manualName: '《宝瓮诀》',
    manualDescription: '提升「葫芦」等级：+40 筹码，+4 倍率。',
    manualPrice: 24,
  },
  four_of_a_kind: {
    handType: 'four_of_a_kind',
    baseChips: 78,
    baseMult: 8,
    chipsPerLevel: 45,
    multPerLevel: 5,
    handPowerMult: 1.85,
    name: '四条',
    shortName: '四条',
    description: '4 张相同点数的符牌，高基础倍率适配压缩/复制牌组爆发。',
    manualName: '《四象诀》',
    manualDescription: '提升「四条」等级：+45 筹码，+5 倍率。',
    manualPrice: 28,
  },
  straight_flush: {
    handType: 'straight_flush',
    baseChips: 105,
    baseMult: 10,
    chipsPerLevel: 55,
    multPerLevel: 6,
    handPowerMult: 2.0,
    name: '同元素顺子',
    shortName: '同顺',
    description: '5 张同元素且点数连续的符牌，可遇不可求的清屏绝技。',
    manualName: '《贯虹诀》',
    manualDescription: '提升「同元素顺子」等级：+55 筹码，+6 倍率。',
    manualPrice: 34,
  },
  five_of_a_kind: {
    handType: 'five_of_a_kind',
    baseChips: 125,
    baseMult: 12,
    chipsPerLevel: 60,
    multPerLevel: 7,
    handPowerMult: 2.2,
    name: '五条',
    shortName: '五条',
    description: '5 张相同点数的符牌（需在夜市复制或加牌达成），牌局至高绝唱。',
    manualName: '《归元诀》',
    manualDescription: '提升「五条」等级：+60 筹码，+7 倍率。',
    manualPrice: 40,
  },
};

export const HAND_MANUAL_LIST: readonly HandCatalogEntry[] = [
  HAND_BASE_STATS.high_card,
  HAND_BASE_STATS.pair,
  HAND_BASE_STATS.two_pair,
  HAND_BASE_STATS.three_of_a_kind,
  HAND_BASE_STATS.flush,
  HAND_BASE_STATS.straight,
  HAND_BASE_STATS.full_house,
  HAND_BASE_STATS.four_of_a_kind,
  HAND_BASE_STATS.straight_flush,
  HAND_BASE_STATS.five_of_a_kind,
];

/**
 * 同源高阶牌型诀谱保底继承表（单源真值）：
 * - `four_of_a_kind` 保底继承 `three_of_a_kind`
 * - `five_of_a_kind` 保底继承 `four_of_a_kind`、`three_of_a_kind`（传递继承三条）
 * - `straight_flush` 保底继承 `flush`、`straight`
 */
export const MANUAL_INHERITANCE_PARENTS: Readonly<
  Partial<Record<HandType, readonly HandType[]>>
> = {
  four_of_a_kind: ['three_of_a_kind'],
  five_of_a_kind: ['four_of_a_kind', 'three_of_a_kind'],
  straight_flush: ['flush', 'straight'],
};

export interface ResolvedManualLevel {
  readonly ownLevel: number;
  readonly effectiveLevel: number;
  readonly inheritedFrom: HandType | null;
}

function sanitizeManualLevelValue(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : 1;
}

/**
 * 纯函数解析指定牌型的运行时生效诀谱等级（严禁修改输入 `manualLevels` 对象）：
 * - 所有等级清洗为 `Number.isFinite(v) ? Math.max(1, Math.floor(v)) : 1`；
 * - 遍历 `MANUAL_INHERITANCE_PARENTS[handType]`，取 `parentLv > bestLv` 的最高父级；
 * - 若 `bestLv > ownLevel` 返回 `{ ownLevel, effectiveLevel: bestLv, inheritedFrom: bestParent }`，
 *   否则返回 `{ ownLevel, effectiveLevel: ownLevel, inheritedFrom: null }`。
 */
export function resolveEffectiveManualLevel(
  handType: HandType,
  manualLevels?: Readonly<Partial<Record<HandType, number>>>,
): ResolvedManualLevel {
  const ownLevel = sanitizeManualLevelValue(manualLevels?.[handType]);
  const parents = MANUAL_INHERITANCE_PARENTS[handType];
  if (!parents || parents.length === 0) {
    return { ownLevel, effectiveLevel: ownLevel, inheritedFrom: null };
  }
  let bestLv = ownLevel;
  let bestParent: HandType | null = null;
  for (let i = 0; i < parents.length; i++) {
    const parent = parents[i]!;
    const parentLv = sanitizeManualLevelValue(manualLevels?.[parent]);
    if (parentLv > bestLv) {
      bestLv = parentLv;
      bestParent = parent;
    }
  }
  if (bestParent !== null && bestLv > ownLevel) {
    return { ownLevel, effectiveLevel: bestLv, inheritedFrom: bestParent };
  }
  return { ownLevel, effectiveLevel: ownLevel, inheritedFrom: null };
}
