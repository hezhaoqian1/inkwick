import type { HandType } from '../sim/contracts';
import type { HandBaseStats } from '../sim/cards/types';

export interface HandCatalogEntry extends HandBaseStats {
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly manualName: string;
  readonly manualDescription: string;
  readonly manualPrice: number;
}

/**
 * 10 种牌型基础数值与原创诀谱定义（严格对齐 `docs/BALANCE.md` v0.1 第 2 节与 `src/sim/contracts.ts`）：
 * - 在 40 张（4 元素 × 1–10 点）可删色牌库中，顺子仅 6 段窗口且躲弹幕眼算成本远高于同元素，
 *   因此顺子的基础数值与诀谱成长高于同元素（48×5 +28/+3 vs 同元素 38×4 +18/+2）。
 */
export const HAND_BASE_STATS: Readonly<Record<HandType, HandCatalogEntry>> = {
  high_card: {
    handType: 'high_card',
    baseChips: 8,
    baseMult: 1,
    chipsPerLevel: 12,
    multPerLevel: 1,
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
    chipsPerLevel: 16,
    multPerLevel: 1,
    name: '对子',
    shortName: '对',
    description: '包含 2 张点数相同的符牌，出手最稳、节奏最快。',
    manualName: '《双烛诀》',
    manualDescription: '提升「对子」等级：+16 筹码，+1 倍率。',
    manualPrice: 14,
  },
  two_pair: {
    handType: 'two_pair',
    baseChips: 26,
    baseMult: 3,
    chipsPerLevel: 22,
    multPerLevel: 2,
    name: '两对',
    shortName: '两对',
    description: '包含两组不同点数的对子，是触发双元素融合（2+2）的最低门槛。',
    manualName: '《双联诀》',
    manualDescription: '提升「两对」等级：+22 筹码，+2 倍率。',
    manualPrice: 16,
  },
  three_of_a_kind: {
    handType: 'three_of_a_kind',
    baseChips: 34,
    baseMult: 3,
    chipsPerLevel: 24,
    multPerLevel: 2,
    name: '三条',
    shortName: '三条',
    description: '包含 3 张点数相同的符牌，单卡效率高、便于控牌留手。',
    manualName: '《三才诀》',
    manualDescription: '提升「三条」等级：+24 筹码，+2 倍率。',
    manualPrice: 18,
  },
  flush: {
    handType: 'flush',
    baseChips: 38,
    baseMult: 4,
    chipsPerLevel: 18,
    multPerLevel: 2,
    name: '同元素',
    shortName: '同素',
    description: '5 张相同元素的符牌，天然契合纯色门派与单元素灯芯。',
    manualName: '《一色诀》',
    manualDescription: '提升「同元素」等级：+18 筹码，+2 倍率。',
    manualPrice: 20,
  },
  straight: {
    handType: 'straight',
    baseChips: 48,
    baseMult: 5,
    chipsPerLevel: 28,
    multPerLevel: 3,
    name: '顺子',
    shortName: '顺',
    description: '5 张点数连续的符牌，高眼算难度带来更丰厚的基础倍率与诀谱成长。',
    manualName: '《行云诀》',
    manualDescription: '提升「顺子」等级：+28 筹码，+3 倍率。',
    manualPrice: 22,
  },
  full_house: {
    handType: 'full_house',
    baseChips: 62,
    baseMult: 6,
    chipsPerLevel: 30,
    multPerLevel: 3,
    name: '葫芦',
    shortName: '葫芦',
    description: '由一组三条与一组对子构成，全 5 张成牌，双色融合（3+2）主力牌型。',
    manualName: '《宝瓮诀》',
    manualDescription: '提升「葫芦」等级：+30 筹码，+3 倍率。',
    manualPrice: 24,
  },
  four_of_a_kind: {
    handType: 'four_of_a_kind',
    baseChips: 78,
    baseMult: 8,
    chipsPerLevel: 35,
    multPerLevel: 4,
    name: '四条',
    shortName: '四条',
    description: '4 张相同点数的符牌，高基础倍率适配压缩/复制牌组爆发。',
    manualName: '《四象诀》',
    manualDescription: '提升「四条」等级：+35 筹码，+4 倍率。',
    manualPrice: 28,
  },
  straight_flush: {
    handType: 'straight_flush',
    baseChips: 105,
    baseMult: 10,
    chipsPerLevel: 45,
    multPerLevel: 5,
    name: '同元素顺子',
    shortName: '同顺',
    description: '5 张同元素且点数连续的符牌，可遇不可求的清屏绝技。',
    manualName: '《贯虹诀》',
    manualDescription: '提升「同元素顺子」等级：+45 筹码，+5 倍率。',
    manualPrice: 34,
  },
  five_of_a_kind: {
    handType: 'five_of_a_kind',
    baseChips: 125,
    baseMult: 12,
    chipsPerLevel: 50,
    multPerLevel: 6,
    name: '五条',
    shortName: '五条',
    description: '5 张相同点数的符牌（需在夜市复制或加牌达成），牌局至高绝唱。',
    manualName: '《归元诀》',
    manualDescription: '提升「五条」等级：+50 筹码，+6 倍率。',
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
