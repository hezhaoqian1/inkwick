import type { ActiveWaxSeal } from '../sim/cards/types';
import { INK_PALETTE } from './spells';

export interface InkSealTriggerEffect {
  /** 伴随弃置/燃尽墨爆附加筹码（与 cards/types InkSealBurnEffect.inkBurstChips 对齐） */
  readonly inkBurstChips: number;
  /** 伴随弃置且手牌未满时补摸牌数（默认 1） */
  readonly drawOnDiscardIfNotFull: number;
  /** 满手溢出燃尽时额外摸牌数（硬锁定为 0，杜绝满手链式自燃死循环） */
  readonly drawOnBurnout: 0;
  /** 触发墨爆时的范围脉冲基础伤害 */
  readonly pulseDamage: number;
  /** 附带墨滴收益（默认 0，留给后续扩展） */
  readonly bonusInkDrops: number;
}

export interface WaxSealDefinition {
  readonly id: ActiveWaxSeal;
  readonly name: string;
  readonly shortLabel: string;
  readonly color: string;
  readonly accentColor: string;
  readonly price: number;
  readonly bonusChips: number;
  readonly bonusAddMult: number;
  readonly bonusMulMult: number;
  /** 每次参与施放后的碎裂概率（0–1；牌库 ≤5 张时受保护免疫碎裂） */
  readonly breakChance: number;
  /** 是否在满手燃尽或作为伴随牌弃置时触发特殊效果 */
  readonly triggerOnBurnOrDiscard: boolean;
  readonly burnOrDiscardEffect?: InkSealTriggerEffect;
  readonly shortEffect: string;
  readonly description: string;
  readonly flavor: string;
}

export const WAX_SEAL_ORDER: readonly ActiveWaxSeal[] = [
  'gold_wax',
  'cinnabar',
  'glaze',
  'ink_seal',
];

export const WAX_SEALS: Readonly<Record<ActiveWaxSeal, WaxSealDefinition>> = {
  gold_wax: {
    id: 'gold_wax',
    name: '金蜡',
    shortLabel: '+30筹',
    color: INK_PALETTE.elements.thunder,
    accentColor: '#FFF0B3',
    price: 14,
    bonusChips: 30,
    bonusAddMult: 0,
    bonusMulMult: 1,
    breakChance: 0,
    triggerOnBurnOrDiscard: false,
    shortEffect: '计分时 +30 筹码',
    description: '以夜市秘炼金蜡压印符角，此牌作为成牌参与计分时额外提供 +30 筹码。',
    flavor: '“蜡光不灭，寸纸千金。”',
  },
  cinnabar: {
    id: 'cinnabar',
    name: '朱砂',
    shortLabel: '+4倍',
    color: INK_PALETTE.elements.ember,
    accentColor: '#FFABA3',
    price: 16,
    bonusChips: 0,
    bonusAddMult: 4,
    bonusMulMult: 1,
    breakChance: 0,
    triggerOnBurnOrDiscard: false,
    shortEffect: '计分时 +4 倍率',
    description: '朱砂钤印透纸三分，此牌作为成牌参与计分时额外提供 +4 倍率。',
    flavor: '“一印落定，火候自成。”',
  },
  glaze: {
    id: 'glaze',
    name: '琉璃',
    shortLabel: '×1.5脆',
    color: INK_PALETTE.elements.frost,
    accentColor: '#CCF4FF',
    price: 18,
    bonusChips: 0,
    bonusAddMult: 0,
    bonusMulMult: 1.5,
    breakChance: 0.2,
    triggerOnBurnOrDiscard: false,
    shortEffect: '计分 ×1.5 倍率（1/5 碎裂）',
    description:
      '窑烧薄釉封住符面，作为成牌计分时使当前总倍率 ×1.5；每次打出有 1/5 概率碎裂销毁（牌库 ≤5 张时免疫碎裂）。',
    flavor: '“极亮者极脆，偏有赌徒爱此脆响。”',
  },
  ink_seal: {
    id: 'ink_seal',
    name: '墨封',
    shortLabel: '燃弃爆',
    color: '#353038',
    accentColor: '#B8A6C9',
    price: 14,
    bonusChips: 0,
    bonusAddMult: 0,
    bonusMulMult: 1,
    breakChance: 0,
    triggerOnBurnOrDiscard: true,
    burnOrDiscardEffect: {
      inkBurstChips: 35,
      drawOnDiscardIfNotFull: 1,
      drawOnBurnout: 0,
      pulseDamage: 35,
      bonusInkDrops: 0,
    },
    shortEffect: '弃牌墨爆并补1牌；燃尽仅墨爆',
    description:
      '以松烟浓墨封缄符背：作为非成牌伴随弃置且手牌未满时，触发墨爆（+35 筹码）并补摸 1 张牌；满手溢出燃尽时仅触发墨爆，不额外补牌以防链式自燃。',
    flavor: '“弃子未死，泼墨成兵。”',
  },
};
