import type { ElementType, SectDefinition, SectType } from '../sim/cards/types';
import { INK_PALETTE } from './spells';

export interface SectCatalogEntry extends SectDefinition {
  /**
   * 门派共鸣绑定的元素：
   * - 四元素门派严格绑定本元素成牌/法术（纯色牌库强插异色并蒂无法白嫖）
   * - 杂家为 null（通用生效，且严禁生成「元素 + 杂家」并蒂）
   */
  readonly boundElement: ElementType | null;
  /** 5 档满门派专属机制质变说明（供 UI 与战斗侧读取） */
  readonly tier5KeystoneSummary: string;
}

/**
 * 五大门派羁绊定义（正式定案：`2 / 3 / 5` 三档，5 槽全同门 = 最高档）。
 *
 * 数值与防膨胀设计（严格对齐 `docs/BALANCE.md` §1.3 与 `ART_UI_DIRECTION.md`）：
 * - 阶梯前平后陡：2 档偏启动/小加成（等效 ~×1.20），3 档主力（等效 ~×1.50），
 *   5 档高额乘算并附带不可替代的机制质变（等效 ×2.50+），确保纯 5 门与双色 3+3 融合流势均力敌；
 * - 烬/霜/雷/影四门加成均条件绑定本元素成牌/法术，杜绝纯色强插异色并蒂白嫖；
 * - 单一结算口说明：雷门各档的 `spellModifier.chipsPerChain` 仅交由战斗连锁阶段结算，
 *   绝不与计分阶段 `per_thunder_chain` 重复叠算。
 */
export const SECTS: Readonly<Record<SectType, SectCatalogEntry>> = {
  ember: {
    id: 'ember',
    name: '烬门',
    color: INK_PALETTE.elements.ember,
    boundElement: 'ember',
    description: '绑定含烬成牌/法术：专精爆发倍率、长效灼烧与大范围焰浪。',
    tier5KeystoneSummary: '灼烧层数可叠爆，倒下敌人的残焰自动向周围二次引爆。',
    tiers: [
      {
        requiredCount: 2,
        label: '2烬 · 星火初燃',
        description: '含烬施放时 +4 倍率，灼烧持续 +1 秒',
        addMult: 4,
        spellModifier: { burnDurationBonus: 1 },
      },
      {
        requiredCount: 3,
        label: '3烬 · 烈焰焚街',
        description: '含烬施放时 +8 倍率、×1.25 总倍率，灼烧 +2 秒，范围 ×1.2',
        addMult: 8,
        mulMult: 1.25,
        spellModifier: { burnDurationBonus: 2, aoeRadiusMult: 1.2 },
      },
      {
        requiredCount: 5,
        label: '5烬 · 朱砂劫火',
        description: '含烬施放时 +14 倍率、×2.1 总倍率，灼烧 +4 秒，范围 ×1.45 且引爆残焰',
        addMult: 14,
        mulMult: 2.1,
        spellModifier: { burnDurationBonus: 4, aoeRadiusMult: 1.45 },
      },
    ],
  },
  frost: {
    id: 'frost',
    name: '霜门',
    color: INK_PALETTE.elements.frost,
    boundElement: 'frost',
    description: '绑定含霜成牌/法术：以高额筹码与冻结破冰增伤稳控全局。',
    tier5KeystoneSummary: '冻结目标受击碎裂时溅射寒片，顺势重冻周围敌群。',
    tiers: [
      {
        requiredCount: 2,
        label: '2霜 · 凝露封街',
        description: '含霜施放时 +30 筹码，对冻结敌人伤害 ×1.2',
        addChips: 30,
        spellModifier: { frozenTargetDamageMult: 1.2 },
      },
      {
        requiredCount: 3,
        label: '3霜 · 寒江冰裂',
        description: '含霜施放时 +65 筹码、×1.25 总倍率，对冻结敌人伤害 ×1.45',
        addChips: 65,
        mulMult: 1.25,
        spellModifier: { frozenTargetDamageMult: 1.45 },
      },
      {
        requiredCount: 5,
        label: '5霜 · 永冬青釉',
        description: '含霜施放时 +140 筹码、×1.9 总倍率，对冻结敌人伤害 ×2.2 且碎冰溅射重冻',
        addChips: 140,
        mulMult: 1.9,
        spellModifier: { frozenTargetDamageMult: 2.2 },
      },
    ],
  },
  thunder: {
    id: 'thunder',
    name: '雷门',
    color: INK_PALETTE.elements.thunder,
    boundElement: 'thunder',
    description: '绑定含雷成牌/法术：叠加连锁跳数与每次连锁筹码，越跳越狂。',
    tier5KeystoneSummary: '雷电连锁允许在敌群中折返弹跳，单体首领亦可反复承雷。',
    tiers: [
      {
        requiredCount: 2,
        label: '2雷 · 铜铃初震',
        description: '含雷施放时 +20 筹码，雷连锁 +1，战斗每次连锁追加 +6 筹码',
        addChips: 20,
        spellModifier: { chainBonus: 1, chipsPerChain: 6 },
      },
      {
        requiredCount: 3,
        label: '3雷 · 惊蛰连霄',
        description: '含雷施放时 +45 筹码、×1.25 总倍率，雷连锁 +2，战斗每次连锁追加 +14 筹码',
        addChips: 45,
        mulMult: 1.25,
        spellModifier: { chainBonus: 2, chipsPerChain: 14 },
      },
      {
        requiredCount: 5,
        label: '5雷 · 九天雷狱',
        description: '含雷施放时 +95 筹码、×2.0 总倍率，雷连锁 +5 且可折返，战斗每次连锁追加 +28 筹码',
        addChips: 95,
        mulMult: 2.0,
        spellModifier: { chainBonus: 5, chipsPerChain: 28 },
      },
    ],
  },
  shadow: {
    id: 'shadow',
    name: '影门',
    color: INK_PALETTE.elements.shadow,
    boundElement: 'shadow',
    description: '绑定含影成牌/法术：专注暴击、法术吸血与高纯度乘算倍率。',
    tier5KeystoneSummary: '超出 100% 的溢出暴击率按 1:1.5 转化为额外暴击伤害。',
    tiers: [
      {
        requiredCount: 2,
        label: '2影 · 灯下剪影',
        description: '含影施放时 ×1.15 总倍率，+8% 暴击率，+2% 吸血',
        mulMult: 1.15,
        spellModifier: { critChanceBonus: 0.08, lifestealBonus: 0.02 },
      },
      {
        requiredCount: 3,
        label: '3影 · 幽墨噬心',
        description: '含影施放时 ×1.4 总倍率，+16% 暴击率，+5% 吸血',
        mulMult: 1.4,
        spellModifier: { critChanceBonus: 0.16, lifestealBonus: 0.05 },
      },
      {
        requiredCount: 5,
        label: '5影 · 百戏无面',
        description: '含影施放时 ×2.25 总倍率，+30% 暴击与 +10% 吸血，溢出暴击转暴伤',
        mulMult: 2.25,
        spellModifier: { critChanceBonus: 0.3, lifestealBonus: 0.1 },
      },
    ],
  },
  misc: {
    id: 'misc',
    name: '杂家',
    color: INK_PALETTE.miscInk,
    boundElement: null,
    description: '全牌型通用（无并蒂捷径）：集经济、规则改写与筹码倍率均衡增幅于一身。',
    tier5KeystoneSummary: '每夜进入夜市获赠 1 次免费刷新，且所有牌型临时等级 +1。',
    tiers: [
      {
        requiredCount: 2,
        label: '2杂 · 夜市行脚',
        description: '全牌型 +20 筹码，+3 倍率',
        addChips: 20,
        addMult: 3,
      },
      {
        requiredCount: 3,
        label: '3杂 · 诸子杂谈',
        description: '全牌型 +45 筹码，+6 倍率，×1.2 总倍率',
        addChips: 45,
        addMult: 6,
        mulMult: 1.2,
      },
      {
        requiredCount: 5,
        label: '5杂 · 墨海通玄',
        description: '全牌型 +110 筹码、+12 倍率、×2.0 总倍率，夜市首刷免费且全牌型 +1 级',
        addChips: 110,
        addMult: 12,
        mulMult: 2.0,
      },
    ],
  },
};

export const SECT_LIST: readonly SectCatalogEntry[] = [
  SECTS.ember,
  SECTS.frost,
  SECTS.thunder,
  SECTS.shadow,
  SECTS.misc,
];
