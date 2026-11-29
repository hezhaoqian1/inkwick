import type { ElementType, FusionType } from '../sim/contracts';

/**
 * 《墨烛牌局》美术与 UI 总纲定稿色板（对齐 ART_UI_DIRECTION.md v1）：
 * - 宣纸 #E9E1CF / 夜墨 #15120E / 墨黑 #1A1714 / 灯火暖光 #F2B35B
 * - 元素色：烬 朱砂 #C8412D、霜 石青 #3E7C8C、雷 藤黄 #D9A72B、影 紫 #6B4A8A
 * - 危险预警保留：朱红描边 + 内发光专属于敌方弹幕/攻击预警，任何 UI 装饰不得占用
 */
export const INK_PALETTE = {
  xuanPaper: '#E9E1CF',
  nightInk: '#15120E',
  inkBlack: '#1A1714',
  lanternWarm: '#F2B35B',
  miscInk: '#6E6051',
  elements: {
    ember: '#C8412D',
    frost: '#3E7C8C',
    thunder: '#D9A72B',
    shadow: '#6B4A8A',
  },
} as const;

export interface ElementMeta {
  readonly id: ElementType;
  readonly name: string;
  readonly title: string;
  readonly symbolLabel: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly inkTint: string;
  readonly spellName: string;
  readonly spellMultiplier: number;
  readonly shortEffect: string;
  readonly description: string;
  readonly combatKeywords: readonly string[];
}

export interface FusionMeta {
  readonly id: FusionType;
  readonly elements: readonly [ElementType, ElementType];
  readonly name: string;
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly spellMultiplier: number;
  readonly shortEffect: string;
  readonly description: string;
  readonly combatKeywords: readonly string[];
}

/**
 * 四大元素法术元数据：
 * - 主色严格对齐制作人定稿 `ART_UI_DIRECTION.md`（烬 #C8412D 火苗、霜 #3E7C8C 雪花、雷 #D9A72B 闪电、影 #6B4A8A 弯月）。
 * - 法术系数围绕 1.0 轻度差异化以契合各自战斗定位。
 */
export const ELEMENT_META: Readonly<Record<ElementType, ElementMeta>> = {
  ember: {
    id: 'ember',
    name: '烬',
    title: '残烬火',
    symbolLabel: '火苗',
    primaryColor: INK_PALETTE.elements.ember,
    secondaryColor: '#E8854C',
    inkTint: '#4A1410',
    spellName: '焚纸燎原',
    spellMultiplier: 1.05,
    shortEffect: '范围焰浪并附加灼烧',
    description: '燃起朱砂残焰席卷前方，对范围内敌人造成爆发伤害并留下持续灼烧的墨烬。',
    combatKeywords: ['范围伤害', '灼烧', '爆燃'],
  },
  frost: {
    id: 'frost',
    name: '霜',
    title: '寒江霜',
    symbolLabel: '雪花',
    primaryColor: INK_PALETTE.elements.frost,
    secondaryColor: '#87C4D1',
    inkTint: '#11323B',
    spellName: '凝水成冰',
    spellMultiplier: 0.95,
    shortEffect: '寒波减速，叠满冻结敌群',
    description: '泼出石青寒浪，大幅迟滞敌群移动速度；霜寒叠满后将敌人冻裂定身。',
    combatKeywords: ['减速', '冻结', '碎冰'],
  },
  thunder: {
    id: 'thunder',
    name: '雷',
    title: '惊蛰雷',
    symbolLabel: '闪电',
    primaryColor: INK_PALETTE.elements.thunder,
    secondaryColor: '#F3D67A',
    inkTint: '#453109',
    spellName: '天鼓惊雷',
    spellMultiplier: 1.0,
    shortEffect: '落雷并在敌群间连锁弹跳',
    description: '借铜铃惊鸣召落藤黄天雷，在邻近敌人之间高速弹跳贯穿，清群能力极强。',
    combatKeywords: ['连锁', '多目标', '高频触发'],
  },
  shadow: {
    id: 'shadow',
    name: '影',
    title: '幽灯影',
    symbolLabel: '弯月',
    primaryColor: INK_PALETTE.elements.shadow,
    secondaryColor: '#B292CF',
    inkTint: '#251538',
    spellName: '剪影噬魂',
    spellMultiplier: 1.05,
    shortEffect: '高暴击穿刺并汲取生命',
    description: '将纸灯剪影化作暗刃穿刺敌阵，天然拥有更高暴击率，暴击时吸取墨魂回复生命。',
    combatKeywords: ['暴击', '吸血', '穿刺'],
  },
};

/**
 * 六大双元素融合技（枚举键名严格对齐 `src/sim/contracts.ts` `FusionType`）：
 * - 触发规则（`docs/BALANCE.md` §1.2）：成牌中存在两种元素各 ≥ 2 张时触发唯一融合技；
 *   装备杂家规则灯芯「双引」后，对子（1+1）亦可解锁融合。
 * - 系数略高于单元素（1.25–1.35），补偿双色牌库的离散成本。
 */
export const FUSION_META: Readonly<Record<FusionType, FusionMeta>> = {
  ember_frost: {
    id: 'ember_frost',
    elements: ['ember', 'frost'],
    name: '蒸汽爆',
    primaryColor: INK_PALETTE.elements.ember,
    secondaryColor: INK_PALETTE.elements.frost,
    spellMultiplier: 1.3,
    shortEffect: '冷热骤爆，大范围重创并击退',
    description: '朱砂烈焰撞上寒江霜釉，骤然腾起滚烫白汽炸裂全场，重创大范围敌群并强力击退。',
    combatKeywords: ['大范围爆发', '击退', '冷热震荡'],
  },
  ember_thunder: {
    id: 'ember_thunder',
    elements: ['ember', 'thunder'],
    name: '雷火劫',
    primaryColor: INK_PALETTE.elements.ember,
    secondaryColor: INK_PALETTE.elements.thunder,
    spellMultiplier: 1.35,
    shortEffect: '雷链落点引爆连环火环',
    description: '天雷劈燃漫天纸灰，闪电每弹跳至一名敌人脚下，都会顺势炸开一圈灼烧火环。',
    combatKeywords: ['连锁爆燃', '高爆发', '引燃'],
  },
  ember_shadow: {
    id: 'ember_shadow',
    elements: ['ember', 'shadow'],
    name: '冥烬',
    primaryColor: INK_PALETTE.elements.ember,
    secondaryColor: INK_PALETTE.elements.shadow,
    spellMultiplier: 1.28,
    shortEffect: '暴击幽火，目标倒下后传染扩散',
    description: '燃起可触发暴击的幽紫冥火附着敌身，目标化墨倒下时余火自动蔓延至邻近敌人。',
    combatKeywords: ['传染灼烧', '暴击持续伤', '收割'],
  },
  frost_thunder: {
    id: 'frost_thunder',
    elements: ['frost', 'thunder'],
    name: '霜雷破',
    primaryColor: INK_PALETTE.elements.frost,
    secondaryColor: INK_PALETTE.elements.thunder,
    spellMultiplier: 1.35,
    shortEffect: '电弧传导寒霜，连锁冻结并碎冰',
    description: '以霜气为桥、藤黄雷为矢，电弧所及之处迅速凝霜，对已冻结目标额外引爆碎冰重击。',
    combatKeywords: ['连锁控场', '群冻', '碎冰增伤'],
  },
  frost_shadow: {
    id: 'frost_shadow',
    elements: ['frost', 'shadow'],
    name: '寒影缚',
    primaryColor: INK_PALETTE.elements.frost,
    secondaryColor: INK_PALETTE.elements.shadow,
    spellMultiplier: 1.25,
    shortEffect: '凝影冰狱禁锢敌群并持续抽血',
    description: '将敌人脚下影子钉死于冰面，展开一片幽寒影狱，禁锢敌群并持续抽取生机反哺行者。',
    combatKeywords: ['区域禁锢', '持续吸血', '易伤'],
  },
  thunder_shadow: {
    id: 'thunder_shadow',
    elements: ['thunder', 'shadow'],
    name: '暗雷',
    primaryColor: INK_PALETTE.elements.thunder,
    secondaryColor: INK_PALETTE.elements.shadow,
    spellMultiplier: 1.32,
    shortEffect: '高暴击隐雷连锁并汲取生机',
    description: '无声紫电隐于纸灯暗影之中，在敌阵间高速折射并大幅提升暴击率，每次弹跳皆吸取微弱生命。',
    combatKeywords: ['暗电连锁', '高额暴击', '吸血'],
  },
};

export const ELEMENT_ORDER: readonly ElementType[] = ['ember', 'frost', 'thunder', 'shadow'];

export const FUSION_ORDER: readonly FusionType[] = [
  'ember_frost',
  'ember_thunder',
  'ember_shadow',
  'frost_thunder',
  'frost_shadow',
  'thunder_shadow',
];

const FUSION_LOOKUP: Readonly<Record<string, FusionType>> = {
  'ember+frost': 'ember_frost',
  'frost+ember': 'ember_frost',
  'ember+thunder': 'ember_thunder',
  'thunder+ember': 'ember_thunder',
  'ember+shadow': 'ember_shadow',
  'shadow+ember': 'ember_shadow',
  'frost+thunder': 'frost_thunder',
  'thunder+frost': 'frost_thunder',
  'frost+shadow': 'frost_shadow',
  'shadow+frost': 'frost_shadow',
  'thunder+shadow': 'thunder_shadow',
  'shadow+thunder': 'thunder_shadow',
};

/** 任意两种不同元素映射到标准 FusionType */
export function resolveFusionType(a: ElementType, b: ElementType): FusionType | null {
  if (a === b) return null;
  return FUSION_LOOKUP[`${a}+${b}`] ?? null;
}
