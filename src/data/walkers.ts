import type { ElementType, PlayerStats, WalkerId } from '../sim/contracts';
import { INK_PALETTE } from './spells';

/**
 * 13 项基础属性修正（严格对齐 src/sim/contracts.ts `PlayerStats` 字段名与单位）：
 * - `damagePct` / `attackSpeed` / `range` / `drawSpeed`: 从 1.0 起步的加法倍率槽（+0.15 = +15%）
 * - `dodge` / `critChance`: 0..1 比例（0.08 = 8%）
 * - `maxHp` / `hpRegen` / `armor` / `luck` / `handLimit` / `moveSpeed` / `pickupRange`: 固定数值增量
 * - `maxHpPct` / `moveSpeedPct` / `pickupRangePct`: 按百分比缩放对应固定基础属性（如高灯阶 -0.15 最大生命、移速/拾取百分比加成）
 */
export interface StatModifierSet {
  readonly maxHp?: number;
  readonly maxHpPct?: number;
  readonly hpRegen?: number;
  readonly armor?: number;
  readonly dodge?: number;
  readonly moveSpeed?: number;
  readonly moveSpeedPct?: number;
  readonly damagePct?: number;
  readonly attackSpeed?: number;
  readonly range?: number;
  readonly critChance?: number;
  readonly luck?: number;
  readonly pickupRange?: number;
  readonly pickupRangePct?: number;
  readonly drawSpeed?: number;
  readonly handLimit?: number;
}

/** 提灯人默认基准属性（严格对齐 src/sim/contracts.ts 注释基线） */
export const BASE_PLAYER_STATS: Readonly<PlayerStats> = {
  maxHp: 100,
  hpRegen: 0,
  armor: 0,
  dodge: 0,
  moveSpeed: 240,
  damagePct: 1.0,
  attackSpeed: 1.0,
  range: 1.0,
  critChance: 0.05,
  luck: 0,
  pickupRange: 95,
  drawSpeed: 1.0,
  handLimit: 8,
};

/** 玩家属性防爆边界（对齐 docs/BALANCE.md §4.1） */
export const PLAYER_STAT_BOUNDS = {
  minMaxHp: 1,
  maxHpRegen: 15,
  maxArmor: 35,
  maxDodge: 0.6,
  minCritChance: 0,
  maxCritChance: 1.0,
  minMoveSpeed: 60,
  minMultiplierStat: 0.2,
  minDrawSpeed: 0.25,
  maxDrawSpeed: 2.0,
  minPickupRange: 20,
  minHandLimit: 1,
  maxHandLimit: 12,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 将行者与道具属性修正叠加到基准 PlayerStats 上，并应用平衡边界 Clamp */
export function applyStatModifiers(
  base: Readonly<PlayerStats>,
  modifiers: readonly StatModifierSet[],
): PlayerStats {
  let maxHpFlat = base.maxHp;
  let maxHpPctSum = 0;
  let hpRegen = base.hpRegen;
  let armor = base.armor;
  let dodge = base.dodge;
  let moveSpeedFlat = base.moveSpeed;
  let moveSpeedPctSum = 0;
  let damagePct = base.damagePct;
  let attackSpeed = base.attackSpeed;
  let range = base.range;
  let critChance = base.critChance;
  let luck = base.luck;
  let pickupRangeFlat = base.pickupRange;
  let pickupRangePctSum = 0;
  let drawSpeed = base.drawSpeed;
  let handLimit = base.handLimit;

  for (const mod of modifiers) {
    if (mod.maxHp !== undefined) maxHpFlat += mod.maxHp;
    if (mod.maxHpPct !== undefined) maxHpPctSum += mod.maxHpPct;
    if (mod.hpRegen !== undefined) hpRegen += mod.hpRegen;
    if (mod.armor !== undefined) armor += mod.armor;
    if (mod.dodge !== undefined) dodge += mod.dodge;
    if (mod.moveSpeed !== undefined) moveSpeedFlat += mod.moveSpeed;
    if (mod.moveSpeedPct !== undefined) moveSpeedPctSum += mod.moveSpeedPct;
    if (mod.damagePct !== undefined) damagePct += mod.damagePct;
    if (mod.attackSpeed !== undefined) attackSpeed += mod.attackSpeed;
    if (mod.range !== undefined) range += mod.range;
    if (mod.critChance !== undefined) critChance += mod.critChance;
    if (mod.luck !== undefined) luck += mod.luck;
    if (mod.pickupRange !== undefined) pickupRangeFlat += mod.pickupRange;
    if (mod.pickupRangePct !== undefined) pickupRangePctSum += mod.pickupRangePct;
    if (mod.drawSpeed !== undefined) drawSpeed += mod.drawSpeed;
    if (mod.handLimit !== undefined) handLimit += mod.handLimit;
  }

  return {
    maxHp: Math.max(PLAYER_STAT_BOUNDS.minMaxHp, Math.round(maxHpFlat * Math.max(0.2, 1 + maxHpPctSum))),
    hpRegen: Math.min(PLAYER_STAT_BOUNDS.maxHpRegen, Number(hpRegen.toFixed(2))),
    armor: Math.min(PLAYER_STAT_BOUNDS.maxArmor, Math.round(armor)),
    dodge: clamp(Number(dodge.toFixed(4)), 0, PLAYER_STAT_BOUNDS.maxDodge),
    moveSpeed: Math.max(
      PLAYER_STAT_BOUNDS.minMoveSpeed,
      Math.round(moveSpeedFlat * Math.max(0.25, 1 + moveSpeedPctSum)),
    ),
    damagePct: Math.max(PLAYER_STAT_BOUNDS.minMultiplierStat, Number(damagePct.toFixed(4))),
    attackSpeed: Math.max(PLAYER_STAT_BOUNDS.minMultiplierStat, Number(attackSpeed.toFixed(4))),
    range: Math.max(PLAYER_STAT_BOUNDS.minMultiplierStat, Number(range.toFixed(4))),
    critChance: clamp(
      Number(critChance.toFixed(4)),
      PLAYER_STAT_BOUNDS.minCritChance,
      PLAYER_STAT_BOUNDS.maxCritChance,
    ),
    luck: Math.round(luck),
    pickupRange: Math.max(
      PLAYER_STAT_BOUNDS.minPickupRange,
      Math.round(pickupRangeFlat * Math.max(0.25, 1 + pickupRangePctSum)),
    ),
    drawSpeed: clamp(
      Number(drawSpeed.toFixed(4)),
      PLAYER_STAT_BOUNDS.minDrawSpeed,
      PLAYER_STAT_BOUNDS.maxDrawSpeed,
    ),
    handLimit: clamp(
      Math.round(handLimit),
      PLAYER_STAT_BOUNDS.minHandLimit,
      PLAYER_STAT_BOUNDS.maxHandLimit,
    ),
  };
}

export interface WalkerUnlockCondition {
  readonly type: 'default' | 'achievement';
  readonly achievementId?: string;
  readonly label: string;
}

export interface WalkerDefinition {
  readonly id: WalkerId;
  readonly name: string;
  readonly title: string;
  readonly roleTag: string;
  readonly signatureElement: ElementType | null;
  readonly accentColor: string;
  readonly weaponSlots: number;
  readonly statModifiers: StatModifierSet;
  /** 烬牌筹码倍率（焚书生为 2.0） */
  readonly emberCardChipMult: number;
  /** 每夜开局手里额外加入的霜牌数量（寒江客为 2） */
  readonly startingNightExtraFrostCards: number;
  /** 雷系法术额外连锁次数（雷公徒为 2） */
  readonly thunderChainBonus: number;
  /** 影牌摸牌权重倍率（无面伶为 2） */
  readonly shadowDrawWeightMult: number;
  /** 每夜结束时流失的墨滴比例（无面伶为 0.03） */
  readonly nightEndInkLossRate: number;
  /** 是否每夜开始随机获得 1 个临时灯芯（赌客为 true） */
  readonly nightStartRandomTempWick: boolean;
  /** 夜市商品与服务价格倍率（赌客为 1.15） */
  readonly shopPriceMult: number;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly unlockCondition: WalkerUnlockCondition;
  readonly description: string;
  readonly flavor: string;
}

export const WALKERS: readonly WalkerDefinition[] = [
  {
    id: 'lantern_bearer',
    name: '提灯人',
    title: '守夜引路者',
    roleTag: '均衡入门',
    signatureElement: null,
    accentColor: INK_PALETTE.lanternWarm,
    weaponSlots: 6,
    statModifiers: {},
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: ['各项属性均衡，6 个武器槽全开', '无任何负面限制，适配全部门派与牌型'],
    cons: ['没有专属流派加成'],
    unlockCondition: {
      type: 'default',
      label: '初始解锁',
    },
    description: '水墨夜市中最沉稳的行者，进可转任意门派，退可凭稳健走位与六器阵撑过长夜。',
    flavor: '“夜色沉时，他挑起一盏素纸灯，替迷途者照见牌桌与刀锋。”',
  },
  {
    id: 'book_burner',
    name: '焚书生',
    title: '朱砂燃卷客',
    roleTag: '烬牌爆发',
    signatureElement: 'ember',
    accentColor: INK_PALETTE.elements.ember,
    weaponSlots: 6,
    statModifiers: {
      maxHp: -15,
      damagePct: 0.08,
    },
    emberCardChipMult: 2.0,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: ['所有烬牌提供的筹码翻倍（×2）', '全局伤害倍率 +8%'],
    cons: ['初始最大生命值 -15（后续血量器物不打折）'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_cast_15_ember_hands',
      label: '单局累计施放 15 次主元素为烬的牌型',
    },
    description: '以命搏火的狂生，高点数烬牌筹码翻倍且直伤出众；初始血薄，但夜市所购血量器物可全额补足容错。',
    flavor: '“与其守着发霉旧卷，不如付之一炬，看朱砂字句在火里翻倍。”',
  },
  {
    id: 'frost_wanderer',
    name: '寒江客',
    title: '独钓霜雪人',
    roleTag: '控场起手',
    signatureElement: 'frost',
    accentColor: INK_PALETTE.elements.frost,
    weaponSlots: 6,
    statModifiers: {
      moveSpeedPct: -0.1,
    },
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 2,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: ['每夜开局手里额外获得 2 张霜牌', '首轮极易凑出同元素霜牌或蒸汽爆'],
    cons: ['移动速度 -10%'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_freeze_100_enemies',
      label: '累计冻结 100 名敌人',
    },
    description: '脚步沉缓却总能抢占先机，每夜开场即握双霜牌，擅长借减速与冻结掌控斗场节奏。',
    flavor: '“蓑衣结霜，独钓冷月，不急不躁，先手便封住半条长街。”',
  },
  {
    id: 'thunder_disciple',
    name: '雷公徒',
    title: '裂铃引电使',
    roleTag: '雷链清场',
    signatureElement: 'thunder',
    accentColor: INK_PALETTE.elements.thunder,
    weaponSlots: 4,
    statModifiers: {},
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 2,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: ['雷法术与雷系融合的连锁弹跳 +2', '极易高频触发雷门连锁类灯芯'],
    cons: ['武器槽位缩减为 4 个（原为 6 个）'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_thunder_chain_6',
      label: '单次雷法术触发至少 6 次连锁弹跳',
    },
    description: '舍弃繁杂兵刃，将重心倾注在牌局法术的连锁爆发上，面对密集敌潮时尤为畅快。',
    flavor: '“怀揣一口裂纹铜铃，弃繁就简，只凭四器引九天惊雷。”',
  },
  {
    id: 'faceless_actor',
    name: '无面伶',
    title: '素纸戏影人',
    roleTag: '影牌暴击',
    signatureElement: 'shadow',
    accentColor: INK_PALETTE.elements.shadow,
    weaponSlots: 6,
    statModifiers: {},
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 2,
    nightEndInkLossRate: 0.03,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: ['摸牌时抽到影牌的权重翻倍（×2）', '高频触发影牌同元素、暴击与吸血循环'],
    cons: ['每夜结束时流失当前持有墨滴的 3%'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_defeat_night_7_boss',
      label: '以任意行者击败第 7 夜「纸面判官」',
    },
    description: '藏身墨影的伶人，擅长速成影牌同元素与高暴击构筑；需要学会果断花钱避免墨滴白白流失。',
    flavor: '“台上一张素白纸面，灯影摇曳间，真身早已混入墨色。”',
  },
  {
    id: 'gambler',
    name: '赌客',
    title: '三钱戏局翁',
    roleTag: '随机奇变',
    signatureElement: null,
    accentColor: '#A65E32',
    weaponSlots: 6,
    statModifiers: {},
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: true,
    shopPriceMult: 1.15,
    pros: ['每夜开始免费获得 1 个持续本夜的随机临时灯芯', '可临时凑出高阶门派或意外奇招'],
    cons: ['夜市全部商品与服务价格 +15%'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_clear_night_20',
      label: '以任意行者活过第 20 夜通关',
    },
    description: '热衷临场应变的夜市常客，每一夜都要围绕白来的临时灯芯重写打法，代价是摊主总要多收几成墨钱。',
    flavor: '“袖中藏三枚旧铜钱，夜市起价再高，也挡不住他每夜换一副新牌局。”',
  },
  {
    id: 'formation_master',
    name: '阵图师',
    title: '落子布阵客',
    roleTag: '走位布阵',
    signatureElement: null,
    accentColor: '#2E8B7A',
    weaponSlots: 5,
    statModifiers: {
      moveSpeedPct: 0.1,
      attackSpeed: -0.15,
      maxHp: -10,
    },
    emberCardChipMult: 1,
    startingNightExtraFrostCards: 0,
    thunderChainBonus: 0,
    shadowDrawWeightMult: 1,
    nightEndInkLossRate: 0,
    nightStartRandomTempWick: false,
    shopPriceMult: 1,
    pros: [
      '移速 +10%，冲刺或移动 260px 自动脚下落墨阵桩（最多 3 桩）',
      '施放成牌引爆场上墨阵追加同元素回响（散牌不引阵，可安心留阵）',
    ],
    cons: ['兵刃槽上限 -1（5 槽）', '被动武器攻速 -15%，最大生命 -10'],
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_defeat_night_14_boss',
      label: '以任意行者击败第 14 夜「千灯阁」',
    },
    description: '以步为笔、以桩成阵的游方奇人；擅长借走位圈怪布下三才墨阵，用散牌理牌留阵、再借高阶成牌一击引阵清场。',
    flavor: '“三步一落子，八卦自成局；牌未落纸，敌潮已入瓮中。”',
  },
];

export const WALKERS_BY_ID: Readonly<Record<WalkerId, WalkerDefinition>> = {
  lantern_bearer: WALKERS[0],
  book_burner: WALKERS[1],
  frost_wanderer: WALKERS[2],
  thunder_disciple: WALKERS[3],
  faceless_actor: WALKERS[4],
  gambler: WALKERS[5],
  formation_master: WALKERS[6],
};
