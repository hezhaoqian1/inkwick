import type { WickDefinition } from '../sim/cards/types';
import type { WalkerId } from '../sim/contracts';

/**
 * 《墨烛牌局》(Inkwick) 完整 40 个原创灯芯数据表（已按 designer M0 审校全量修订）
 *
 * 分布与平衡制衡（严格对齐 `docs/BALANCE.md` v0.1）：
 * - 主门派均衡：烬门 8 / 霜门 8 / 雷门 8 / 影门 8 / 杂家 8（共 40 个）
 * - 严守 5 槽铁律：所有灯芯均不增加额外灯芯槽位
 * - M1 核心首批：10 个（`inM1: true`），完整覆盖设计文档第 5 节原型灯芯
 * - 专属「并蒂」(Dual-Sect) 灯芯：精确 6 个，覆盖全部 6 组互异双元素组合，
 *   均通过 `fusionTypes` 精准绑定各自单一融合技，高稀有度、定价 1.4×–1.5×、
 *   本体倍率折减至 ×1.35–×1.40；严禁元素+杂家并蒂或同门双写
 * - 永久乘区封顶：成长型乘算灯芯（红莲灯芯、无面灯芯）硬上限额外 +2.5×（最高 ×3.5）
 * - 排序策略：+筹码 / +倍率灯芯宜靠左，×倍率与终结技灯芯宜靠右
 */
export const WICKS: readonly WickDefinition[] = [
  // =========================================================================
  // 烬门 (ember) — 8 个（含 2 个专属并蒂：烬+霜、烬+雷）
  // =========================================================================
  {
    id: 'wick_remnant_ember',
    name: '余烬',
    sect: 'ember',
    rarity: 'common',
    category: 'add_mult',
    price: 14,
    inM1: true,
    shortEffect: '成牌烬+4倍；伴弃≥2散牌+5倍',
    description:
      '打出至少 2 张成牌时，每张计分烬牌 +4 倍率；若由烬牌领衔打出「散牌」且伴随弃置至少 2 张非成牌，则该烬牌改为 +5 倍率（两条互斥，1–2 张单甩不触发）。宜置于乘算灯芯左侧以放大收益。',
    flavor: '“纸尽火未绝，一点残红便可燎起整局风声。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardElements: ['ember'], minScoringCards: 2 },
        addMult: 4,
      },
      {
        phase: 'on_card_scored',
        condition: {
          cardElements: ['ember'],
          handTypes: ['high_card'],
          minNonScoringCards: 2,
        },
        addMult: 5,
      },
    ],
  },
  {
    id: 'wick_snapped_string',
    name: '断弦',
    sect: 'ember',
    rarity: 'rare',
    category: 'mul_mult',
    price: 28,
    minNight: 2,
    inM1: true,
    shortEffect: '清手成牌≥2：+25筹×3.0',
    description:
      '本次打出至少 2 张成牌且施放后手牌完全清空时，+25 筹码、总倍率 ×3.0 且法术范围 ×1.35。破釜沉舟的清手终结技。',
    flavor: '“弦断刹那声最裂，牌尽之时火最凶。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          minScoringCards: 2,
          maxHandSizeAfterCast: 0,
        },
        addChips: 25,
        mulMult: 3,
        spellModifier: { aoeRadiusMult: 1.35 },
      },
    ],
  },
  {
    id: 'wick_ash_kiln',
    name: '燃灰窑',
    sect: 'ember',
    rarity: 'uncommon',
    category: 'scaling',
    price: 20,
    shortEffect: '燃尽/伴弃增幅，散牌×2.65',
    description:
      '本夜每燃尽 1 牌 +2 倍率（上限 +30）；施放时每伴随弃置 1 张非成牌再 +45 筹码、+5 倍率；打出「散牌」且伴随弃置至少 2 张牌时总倍率 ×2.65。（注意：依赖非计分伴弃牌，与「泼墨全收」全牌计分互斥。）',
    flavor: '“满手溢出不是浪费，伴弃杂符亦是替火窑添柴。”',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_burned_this_night',
          addMult: 2,
          max: 30,
        },
      },
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_non_scoring_card',
          addChips: 45,
          addMult: 5,
        },
      },
      {
        phase: 'on_score',
        condition: {
          handTypes: ['high_card'],
          minNonScoringCards: 2,
        },
        mulMult: 2.65,
      },
    ],
  },
  {
    id: 'wick_cinnabar_furnace',
    name: '朱砂炉',
    sect: 'ember',
    rarity: 'common',
    category: 'chips',
    price: 14,
    shortEffect: '成牌≥2或伴弃≥2：每烬+5筹',
    description:
      '打出至少 2 张成牌（对子及以上），或打出「散牌」且伴随弃置至少 2 张非成牌时生效（两条严格互斥不双触）：牌组中每持有 1 张烬牌提供 +5 筹码，1–2 张单甩不触发。',
    flavor: '“炉内朱砂越厚，泼出去的火浪越沉。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { minScoringCards: 2 },
        dynamic: {
          kind: 'per_element_in_deck',
          element: 'ember',
          addChips: 5,
        },
      },
      {
        phase: 'on_score',
        condition: {
          handTypes: ['high_card'],
          minNonScoringCards: 2,
        },
        dynamic: {
          kind: 'per_element_in_deck',
          element: 'ember',
          addChips: 5,
        },
      },
    ],
  },
  {
    id: 'wick_scorch_seal',
    name: '烙印',
    sect: 'ember',
    rarity: 'uncommon',
    category: 'conditional',
    price: 22,
    minNight: 3,
    shortEffect: '朱砂蜡封牌重触发 1 次',
    description: '所有带有「朱砂」蜡封的成牌都会额外重触发 1 次，重复结算点数、蜡封与逐牌灯芯。',
    flavor: '“烫印入骨，一张符纸便能烧出双倍火候。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardSeals: ['cinnabar'] },
        retriggerCard: 1,
      },
    ],
  },
  {
    id: 'wick_dual_ember_frost',
    name: '并蒂·冰火盏',
    sect: 'ember',
    secondarySect: 'frost',
    rarity: 'rare',
    category: 'conditional',
    price: 40,
    minNight: 2,
    shortEffect: '并蒂烬霜：蒸汽爆×1.4',
    description:
      '【并蒂：同时计入烬门与霜门】精准触发「蒸汽爆」（烬+霜）融合技时，总倍率 ×1.4 且法术范围 ×1.15。',
    flavor: '“半盏滚油半盏冰，并蒂双焰最难调和，成则震彻全街。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['ember_frost'],
        },
        mulMult: 1.4,
        spellModifier: { aoeRadiusMult: 1.15 },
      },
    ],
  },
  {
    id: 'wick_dual_ember_thunder',
    name: '并蒂·雷火炉',
    sect: 'ember',
    secondarySect: 'thunder',
    rarity: 'rare',
    category: 'conditional',
    price: 38,
    minNight: 2,
    shortEffect: '雷火×1.38；烬雷×1.2',
    description:
      '【并蒂：同时计入烬门与雷门】精准触发「雷火劫」（烬+雷）融合技时，+20 筹码、总倍率 ×1.38 且雷连锁 +1；未融合时打出烬或雷系成牌（至少 2 张成牌），亦提供 +30 筹码、+2 倍率与总倍率 ×1.2（两条互斥不叠加）。',
    flavor: '“铜炉引天电，火星顺弧跃过半城灯棚。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['ember_thunder'],
        },
        addChips: 20,
        mulMult: 1.38,
        spellModifier: { chainBonus: 1 },
      },
      {
        phase: 'on_score',
        condition: {
          requiresFusion: false,
          minScoringCards: 2,
          spellElements: ['ember', 'thunder'],
        },
        addChips: 30,
        addMult: 2,
        mulMult: 1.2,
      },
    ],
  },
  {
    id: 'wick_crimson_lotus',
    name: '红莲灯芯',
    sect: 'ember',
    rarity: 'legendary',
    category: 'mul_mult',
    price: 38,
    shortEffect: '燃尽/3烬伴弃+0.06×',
    description:
      '摸牌间隔缩短 15%；整局每有 1 张牌燃尽，或每施放 3 次烬系/含烬融合法术（至少 2 张成牌）或含烬牌且伴随弃置至少 2 张牌的法术，永久叠加 +0.06× 乘算倍率（额外上限 +2.5×，最高 ×3.5）。',
    flavor: '“焚尽万卷方见红莲，一瓣一倍，烧穿长夜。”',
    unlockCondition: '单局内累计燃尽至少 12 张符牌',
    ruleModifiers: {
      drawIntervalMult: 0.85,
    },
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_stack',
          mulMultStep: 0.06,
          max: 2.5,
        },
      },
    ],
    eventHooks: [
      {
        event: 'on_burn',
        effect: 'gain_stack',
        params: { stacks: 1 },
      },
      {
        event: 'on_cast',
        effect: 'gain_stack_every_n',
        params: {
          every: 3,
          stacks: 1,
          spellElement: 'ember',
          minScoringCards: 2,
          orMinNonScoringCards: 2,
          companionRequiresPlayedElement: true,
        },
      },
    ],
  },

  // =========================================================================
  // 霜门 (frost) — 8 个（含 2 个专属并蒂：霜+雷、霜+影）
  // =========================================================================
  {
    id: 'wick_ice_crack',
    name: '冰裂',
    sect: 'frost',
    rarity: 'uncommon',
    category: 'conditional',
    price: 20,
    inM1: true,
    shortEffect: '含霜冻伤×1.5，同素+12倍',
    description:
      '施放且成牌包含霜牌时，被冻结的敌人受到 ×1.5 最终法术伤害（伴随弃置的杂霜牌不触发）；施放「同元素」或「同元素顺子」额外 +12 倍率。',
    flavor: '“釉面细纹初响时，冰下之躯已先碎三分。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { scoringContainsElement: 'frost' },
        spellModifier: { frozenTargetDamageMult: 1.5 },
      },
      {
        phase: 'on_score',
        condition: { handTypes: ['flush', 'straight_flush'] },
        addMult: 12,
      },
    ],
  },
  {
    id: 'wick_winter_ink',
    name: '寒砚',
    sect: 'frost',
    rarity: 'common',
    category: 'chips',
    price: 14,
    shortEffect: '每张计分霜牌 +28 筹码',
    description: '每有一张霜牌作为成牌计分，直接提供 +28 筹码，为霜门奠定扎实底数。',
    flavor: '“冬夜研墨，笔尖未落，砚池先凝半寸霜。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardElements: ['frost'] },
        addChips: 28,
      },
    ],
  },
  {
    id: 'wick_frozen_sleeve',
    name: '藏霜袖',
    sect: 'frost',
    rarity: 'common',
    category: 'add_mult',
    price: 16,
    shortEffect: '手牌每留 1 张霜牌 +4 倍率',
    description: '施放后，留在手牌中的每 1 张霜牌都为本次施放提供 +4 倍率。',
    flavor: '“袖中留寒不轻出，借静气养出满盘锋芒。”',
    scoringRules: [
      {
        phase: 'on_held_card',
        condition: { cardElements: ['frost'] },
        addMult: 4,
      },
    ],
  },
  {
    id: 'wick_celadon_glaze',
    name: '青瓷脆',
    sect: 'frost',
    rarity: 'uncommon',
    category: 'economy',
    price: 24,
    minNight: 3,
    shortEffect: '琉璃成牌+8筹×1.15',
    description:
      '带「琉璃」蜡封的成牌计分时额外 +8 筹码、×1.15 倍率；每当琉璃牌碎裂销毁，立刻获得 25 墨滴。',
    flavor: '“碎玉之声既清脆，碎瓷之时更值千金。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardSeals: ['glaze'] },
        addChips: 8,
        mulMult: 1.15,
      },
    ],
    eventHooks: [
      {
        event: 'on_card_shatter',
        effect: 'gain_ink',
        params: { amount: 25 },
      },
    ],
  },
  {
    id: 'wick_snow_bridge',
    name: '断桥雪',
    sect: 'frost',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 24,
    shortEffect: '4张成同素，+50筹×1.42',
    description:
      '仅需 4 张同元素符牌即可构成「同元素」（与「步雷诀」联用时可 4 张成「同元素顺子」），且触发同元素/同元素顺子时额外 +50 筹码、总倍率 ×1.42。',
    flavor: '“桥虽断去一节，满江飞雪却自成一色。”',
    ruleModifiers: {
      flushMinCards: 4,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['flush', 'straight_flush'] },
        addChips: 50,
        mulMult: 1.42,
      },
    ],
  },
  {
    id: 'wick_dual_frost_thunder',
    name: '并蒂·霜电铃',
    sect: 'frost',
    secondarySect: 'thunder',
    rarity: 'rare',
    category: 'conditional',
    price: 40,
    minNight: 2,
    shortEffect: '并蒂霜雷：霜雷破×1.4',
    description:
      '【并蒂：同时计入霜门与雷门】精准触发「霜雷破」（霜+雷）融合技时，+30 筹码、+6 倍率、总倍率 ×1.4、雷连锁 +3 且对冻结敌人 ×1.4 伤。',
    flavor: '“霜丝缠铜铃，寒音未落，金弧已顺冰面疾走。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['frost_thunder'],
        },
        addChips: 30,
        addMult: 6,
        mulMult: 1.4,
        spellModifier: {
          frozenTargetDamageMult: 1.4,
          chainBonus: 3,
        },
      },
    ],
  },
  {
    id: 'wick_dual_frost_shadow',
    name: '并蒂·寒影镜',
    sect: 'frost',
    secondarySect: 'shadow',
    rarity: 'rare',
    category: 'conditional',
    price: 40,
    minNight: 2,
    shortEffect: '并蒂霜影：寒影缚×1.38',
    description:
      '【并蒂：同时计入霜门与影门】精准触发「寒影缚」（霜+影）融合技时，总倍率 ×1.38、+8% 暴击率与 +2% 吸血。',
    flavor: '“冰面照不出活人容颜，却将暗影牢牢锁在镜底。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['frost_shadow'],
        },
        mulMult: 1.38,
        spellModifier: {
          critChanceBonus: 0.08,
          lifestealBonus: 0.02,
        },
      },
    ],
  },
  {
    id: 'wick_eternal_rime',
    name: '玄冰魄',
    sect: 'frost',
    rarity: 'legendary',
    category: 'mul_mult',
    price: 42,
    shortEffect: '手+1，留霜×1.25(限6)',
    description:
      '手牌上限 +1；施放后留在手中的每 1 张霜牌都使本次总倍率 ×1.25（单次施放最多计入 6 张，上限约 ×3.81）。',
    flavor: '“握霜不发，却令满城墨灵寸步难行。”',
    unlockCondition: '单次施放时手中同时保留至少 4 张霜牌',
    ruleModifiers: {
      maxHandSizeDelta: 1,
    },
    scoringRules: [
      {
        phase: 'on_held_card',
        condition: { cardElements: ['frost'] },
        mulMult: 1.25,
        maxTriggersPerCast: 6,
      },
    ],
  },

  // =========================================================================
  // 雷门 (thunder) — 8 个（含 1 个专属并蒂：雷+影）
  // =========================================================================
  {
    id: 'wick_thunder_roar',
    name: '雷鸣',
    sect: 'thunder',
    rarity: 'common',
    category: 'chips',
    price: 15,
    inM1: true,
    shortEffect: '雷每连锁一次 +14 筹码',
    description: '施放雷法术或雷系融合时，按本次连锁次数每跳 +14 筹码（单一计分口结算，不重复叠加）。',
    flavor: '“一响震瓦，二响惊街，十响之后漫天皆白。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { spellElements: ['thunder'] },
        dynamic: {
          kind: 'per_thunder_chain',
          addChips: 14,
        },
      },
    ],
  },
  {
    id: 'wick_copper_bell',
    name: '惊蛰铃',
    sect: 'thunder',
    rarity: 'common',
    category: 'add_mult',
    price: 15,
    shortEffect: '雷链+1、+3倍；顺子+18筹',
    description: '施放含雷元素的法术时，+3 倍率且雷连锁弹跳次数 +1；施放「顺子」或「同元素顺子」额外 +18 筹码。',
    flavor: '“夜市旧铃轻晃，先引细电，再催急雷。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { spellElements: ['thunder'] },
        addMult: 3,
        spellModifier: { chainBonus: 1 },
      },
      {
        phase: 'on_score',
        condition: { handTypes: ['straight', 'straight_flush'] },
        addChips: 18,
      },
    ],
  },
  {
    id: 'wick_step_lightning',
    name: '步雷诀',
    sect: 'thunder',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 22,
    shortEffect: '4张成顺，冲刺顺子+40筹+4倍',
    description:
      '仅需 4 张点数连续的符牌即可构成「顺子」（与「断桥雪」联用时可 4 张成「同元素顺子」）；刚完成冲刺后的短时间内打出顺子/同元素顺子，额外 +40 筹码、+4 倍率。',
    flavor: '“身随电走，四步成云，脚底未停符已先落。”',
    ruleModifiers: {
      straightMinCards: 4,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: { minDashesRecently: 1, handTypes: ['straight', 'straight_flush'] },
        addChips: 40,
        addMult: 4,
      },
    ],
  },
  {
    id: 'wick_sky_bridge',
    name: '跳电弧',
    sect: 'thunder',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 24,
    shortEffect: '顺子允许跳 1 点，+5 倍率',
    description: '顺子相邻牌之间允许跳过 1 个点数（如 2-4-5-7-8 亦算顺子），且顺子牌型 +5 倍率。',
    flavor: '“电光本不循规矩，隔空一跃便连成天桥。”',
    ruleModifiers: {
      straightMaxGap: 1,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['straight', 'straight_flush'] },
        addMult: 5,
      },
    ],
  },
  {
    id: 'wick_quick_draw',
    name: '疾风符',
    sect: 'thunder',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 22,
    shortEffect: '速摸快施，手≤4时+25筹+5倍',
    description:
      '自动摸牌间隔缩短 25%，施放公共冷却减少 0.25 秒；施放前手牌 ≤ 4 张且打出至少 2 张成牌时，额外 +25 筹码、+5 倍率。第 8 夜起，更快周转的成牌法术可频繁沉默「反弹」精英 3.5 秒，显著减轻弹幕反击压力。',
    flavor: '“急鼓催更，片刻之间已换三轮手牌。”',
    ruleModifiers: {
      drawIntervalMult: 0.75,
      castCooldownDelta: -0.25,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          minScoringCards: 2,
          maxHandSizeBeforeCast: 4,
        },
        addChips: 25,
        addMult: 5,
      },
    ],
  },
  {
    id: 'wick_coil_lantern',
    name: '盘龙电灯',
    sect: 'thunder',
    rarity: 'uncommon',
    category: 'scaling',
    price: 21,
    shortEffect: '每10雷链+12筹(限600)',
    description:
      '整局中雷法术每累计触发 10 次连锁弹跳，此灯芯永久获得 +12 筹码（上限 +600 筹码，50 层叠满）。第 8 夜起，雷系成牌的自动连锁弹跳可隔排命中并沉默「反弹」精英 3.5 秒。',
    flavor: '“铜丝绕骨蓄余电，越到深夜底气越足。”',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_stack',
          addChips: 12,
          max: 600,
        },
      },
    ],
    eventHooks: [
      {
        event: 'on_chain',
        effect: 'gain_stack_every_n',
        params: { every: 10, stacks: 1 },
      },
    ],
  },
  {
    id: 'wick_dual_thunder_shadow',
    name: '并蒂·暗雷芯',
    sect: 'thunder',
    secondarySect: 'shadow',
    rarity: 'rare',
    category: 'conditional',
    price: 42,
    minNight: 2,
    shortEffect: '并蒂雷影：暗雷×1.4',
    description:
      '【并蒂：同时计入雷门与影门】精准触发「暗雷」（雷+影）融合技时，+20 筹码、+3 倍率、总倍率 ×1.4、雷连锁 +4、+15% 暴击率与 +3% 吸血。',
    flavor: '“无声紫电藏进灯影，未闻雷鸣，人已倒下。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['thunder_shadow'],
        },
        addChips: 20,
        addMult: 3,
        mulMult: 1.4,
        spellModifier: {
          chainBonus: 4,
          critChanceBonus: 0.15,
          lifestealBonus: 0.03,
        },
      },
    ],
  },
  {
    id: 'wick_heaven_drum',
    name: '天鼓芯',
    sect: 'thunder',
    rarity: 'legendary',
    category: 'mul_mult',
    price: 36,
    shortEffect: '顺重放×1.12；雷成×1.2',
    description:
      '施放「顺子」或「同元素顺子」时额外再施放 1 次，且总倍率 ×1.12、雷连锁 +2（合计等效约 ×2.24）；未成顺子时，只要成牌含雷且至少 2 张成牌，亦提供 +35 筹码、+6 倍率、总倍率 ×1.2 与雷连锁 +1（两条互斥不叠加）。第 8 夜起，顺子重放或含雷成牌的雷连锁可隔排命中并沉默「反弹」精英 3.5 秒。',
    flavor: '“鼓声未散，第二道金雷已劈开云墨。”',
    unlockCondition: '单局内累计施放 8 次顺子或同元素顺子',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['straight', 'straight_flush'] },
        extraCasts: 1,
        mulMult: 1.12,
        spellModifier: { chainBonus: 2 },
      },
      {
        phase: 'on_score',
        condition: {
          scoringContainsElement: 'thunder',
          minScoringCards: 2,
          excludeHandTypes: ['straight', 'straight_flush'],
        },
        addChips: 35,
        addMult: 6,
        mulMult: 1.2,
        spellModifier: { chainBonus: 1 },
      },
    ],
  },

  // =========================================================================
  // 影门 (shadow) — 8 个（含 1 个专属并蒂：影+烬）
  // =========================================================================
  {
    id: 'wick_night_walker',
    name: '夜行',
    sect: 'shadow',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 18,
    inM1: true,
    shortEffect: '冲刺摸牌，成牌≥2+35筹+6倍',
    description:
      '每次施展冲刺时立即额外摸 1 张牌；近期冲刺后打出至少 2 张成牌（对子及以上）再 +35 筹码、+6 倍率，单甩散牌不触发，将走位机动转化为过牌与成牌爆发双引擎。',
    flavor: '“穿巷避锋之际，袖里已顺手抽好下一张符。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { minDashesRecently: 1, minScoringCards: 2 },
        addChips: 35,
        addMult: 6,
      },
    ],
    eventHooks: [
      {
        event: 'on_dash',
        effect: 'draw_cards',
        params: { count: 1 },
      },
    ],
  },
  {
    id: 'wick_shadow_follow',
    name: '影随',
    sect: 'shadow',
    rarity: 'uncommon',
    category: 'conditional',
    price: 20,
    inM1: true,
    shortEffect: '法术暴击35%回影(2.5秒)',
    description:
      '法术造成暴击时有 35% 概率将 1 张影牌从弃牌堆或牌组放回手牌（单次施放至多判定 1 次，触发后 2.5 秒冷却；手牌已满时不触发）。',
    flavor: '“影子从来不会真正离开，只等你出手见血。”',
    eventHooks: [
      {
        event: 'on_crit',
        effect: 'return_element_card_to_hand',
        params: {
          element: 'shadow',
          chance: 0.35,
          spellOnly: true,
          cooldownSec: 2.5,
          maxAttemptsPerTick: 1,
        },
      },
    ],
  },
  {
    id: 'wick_ghost_needle',
    name: '暗针',
    sect: 'shadow',
    rarity: 'common',
    category: 'add_mult',
    price: 14,
    shortEffect: '小点+3倍，三条系+35筹',
    description:
      '每张点数为 1、2 或 3 的成牌参与计分时 +3 倍率；施放「三条 / 葫芦 / 四条 / 五条」时额外 +35 筹码。',
    flavor: '“越细的绣针越难防，聚成同点更见毒辣。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardRanks: [1, 2, 3] },
        addMult: 3,
      },
      {
        phase: 'on_score',
        condition: {
          handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        },
        addChips: 35,
      },
    ],
  },
  {
    id: 'wick_paper_mask',
    name: '纸面具',
    sect: 'shadow',
    rarity: 'common',
    category: 'conditional',
    price: 16,
    shortEffect: '影牌+14筹，三条系+5倍暴',
    description:
      '每张计分影牌 +14 筹码；含影法术 +10% 暴击率；施放「三条 / 葫芦 / 四条 / 五条」再 +5 倍率与 +12% 暴击率。',
    flavor: '“戴上素面，无人知晓三张同点之下藏着何等杀意。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardElements: ['shadow'] },
        addChips: 14,
      },
      {
        phase: 'on_score',
        condition: { spellElements: ['shadow'] },
        spellModifier: { critChanceBonus: 0.1 },
      },
      {
        phase: 'on_score',
        condition: {
          handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        },
        addMult: 5,
        spellModifier: { critChanceBonus: 0.12 },
      },
    ],
  },
  {
    id: 'wick_hollow_lantern',
    name: '空壳灯',
    sect: 'shadow',
    rarity: 'uncommon',
    category: 'mul_mult',
    price: 24,
    shortEffect: '每空1灯芯槽 +0.6×倍率',
    description: '每保留 1 个未装备灯芯的空槽，便获得 +0.6× 乘算倍率（空 2 槽 ×2.2，空 3 槽 ×2.8）。',
    flavor: '“灯笼里空无一物，偏偏照出最深重的暗影。”',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_empty_wick_slot',
          mulMultStep: 0.6,
        },
      },
    ],
  },
  {
    id: 'wick_boss_shears',
    name: '剪灯煞',
    sect: 'shadow',
    rarity: 'rare',
    category: 'mul_mult',
    price: 26,
    shortEffect: '奇/偶/魇增伤，三条系×1.25',
    description:
      '常规奇数夜 ×1.4 倍率，常规偶数夜保底 +40 筹码、+2 倍率，第 7/14/20 夜「灯魇」首领战互斥触发 ×1.45 倍率且 +8% 暴击；打出「三条 / 葫芦 / 四条 / 五条」额外独立触发 ×1.25 倍率。',
    flavor: '“专为大妖备下的铁剪，同点聚齐时更是一剪封喉。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { isBossNight: false, nightParity: 'odd' },
        mulMult: 1.4,
      },
      {
        phase: 'on_score',
        condition: { isBossNight: false, nightParity: 'even' },
        addChips: 40,
        addMult: 2,
      },
      {
        phase: 'on_score',
        condition: { isBossNight: true },
        mulMult: 1.45,
        spellModifier: { critChanceBonus: 0.08 },
      },
      {
        phase: 'on_score',
        condition: {
          handTypes: ['three_of_a_kind', 'full_house', 'four_of_a_kind', 'five_of_a_kind'],
        },
        mulMult: 1.25,
      },
    ],
  },
  {
    id: 'wick_dual_ember_shadow',
    name: '并蒂·冥烬烛',
    sect: 'shadow',
    secondarySect: 'ember',
    rarity: 'rare',
    category: 'conditional',
    price: 42,
    minNight: 2,
    shortEffect: '并蒂影烬：冥烬×1.38',
    description:
      '【并蒂：同时计入影门与烬门】精准触发「冥烬」（烬+影）融合技时，总倍率 ×1.38、灼烧 +1 秒且 +8% 暴击率。',
    flavor: '“幽火烧不亮纸灯，却把影子一并燃成朱砂灰。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionTypes: ['ember_shadow'],
        },
        mulMult: 1.38,
        spellModifier: {
          burnDurationBonus: 1,
          critChanceBonus: 0.08,
        },
      },
    ],
  },
  {
    id: 'wick_faceless_wick',
    name: '无面灯芯',
    sect: 'shadow',
    rarity: 'legendary',
    category: 'scaling',
    price: 44,
    shortEffect: '12次法术暴击+0.15×',
    description:
      '提供 +12% 暴击率与 +4% 吸血；整局每造成 12 次法术暴击（同次施放至多计 2 次），永久叠加 +0.15× 乘算倍率（额外上限 +2.5×，最高 ×3.5）。',
    flavor: '“千面皆墨，万影归锋，越杀越看不清它的真身。”',
    unlockCondition: '单局累计触发 80 次暴击',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_stack',
          mulMultStep: 0.15,
          max: 2.5,
        },
        spellModifier: {
          critChanceBonus: 0.12,
          lifestealBonus: 0.04,
        },
      },
    ],
    eventHooks: [
      {
        event: 'on_crit',
        effect: 'gain_stack_every_n',
        params: { every: 12, stacks: 1, spellOnly: true, maxPerTick: 2 },
      },
    ],
  },

  // =========================================================================
  // 杂家 (misc) — 8 个（严禁携带并蒂）
  // =========================================================================
  {
    id: 'wick_double_echo',
    name: '双响',
    sect: 'misc',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 28,
    inM1: true,
    shortEffect: '两对/葫芦连放，对子+5倍',
    description:
      '施放「两对」或「葫芦」牌型时，法术会立即额外再施放 1 次；施放「对子」时改为 +5 倍率。第 8 夜起，高频对子或两对/葫芦连放成牌法术，易于压制并衔接「反弹」精英的 3.5 秒沉默窗。',
    flavor: '“夜市花炮讲究成双成对，两对掀棚，葫芦震街。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['two_pair', 'full_house'] },
        extraCasts: 1,
      },
      {
        phase: 'on_score',
        condition: { handTypes: ['pair'] },
        addMult: 5,
      },
    ],
  },
  {
    id: 'wick_miser_lamp',
    name: '守财灯',
    sect: 'misc',
    rarity: 'uncommon',
    category: 'economy',
    price: 22,
    inM1: true,
    shortEffect: '每10墨+1倍率(上限+18)',
    description: '每持有 10 墨滴，施放时便获得 +1 倍率（最高 +18 倍率）。与利息经济天然共振，中期稳底。',
    flavor: '“钱罐子捂得越紧，灯火反而照得越旺。”',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_ink_drops',
          per: 10,
          addMult: 1,
          max: 18,
        },
      },
    ],
  },
  {
    id: 'wick_gleaner',
    name: '拾遗',
    sect: 'misc',
    rarity: 'uncommon',
    category: 'scaling',
    price: 20,
    inM1: true,
    shortEffect: '每击杀 40 敌永久 +1 倍率',
    description: '每累计击杀 40 名敌人，此灯芯永久获得 +1 倍率（无上限）。适配中后期密集波次的长期成长。',
    flavor: '“战后扫街捡墨屑，积少成多终成气候。”',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_stack',
          addMult: 1,
        },
      },
    ],
    eventHooks: [
      {
        event: 'on_kill',
        effect: 'gain_stack_every_n',
        params: { every: 40, stacks: 1 },
      },
    ],
  },
  {
    id: 'wick_reverse_paper',
    name: '逆纸',
    sect: 'misc',
    rarity: 'common',
    category: 'chips',
    price: 14,
    inM1: true,
    shortEffect: '奇点+36筹+1倍，偶-5筹',
    description: '奇数点（1/3/5/7/9）成牌 +36 筹码、+1 倍率，偶数点（2/4/6/8/10）成牌 -5 筹码。引导鲜明的牌库修剪。',
    flavor: '“反裁宣纸不合常理，却偏偏极旺单数。”',
    scoringRules: [
      {
        phase: 'on_card_scored',
        condition: { cardParity: 'odd' },
        addChips: 36,
        addMult: 1,
      },
      {
        phase: 'on_card_scored',
        condition: { cardParity: 'even' },
        addChips: -5,
      },
    ],
  },
  {
    id: 'wick_all_in_ink',
    name: '泼墨全收',
    sect: 'misc',
    rarity: 'rare',
    category: 'rule_changer',
    price: 30,
    minNight: 2,
    shortEffect: '全牌计分，≥3张散牌×2.6',
    description:
      '改写计分规则：本次选中的全部符牌均会作为成牌计分，触发点数、蜡封与逐牌灯芯；打出至少 3 张牌的「散牌」时 +60 筹码、+8 倍率、总倍率 ×2.6 且范围 ×1.4；代价是施放冷却 +0.25 秒。（注意：全牌计分会使非计分伴弃牌归零，与「燃灰窑」互斥。）',
    flavor: '“大笔一挥不问主次，散墨亦可泼出满纸浓势。”',
    ruleModifiers: {
      allCardsScore: true,
      castCooldownDelta: 0.25,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: { handTypes: ['high_card'], minScoringCards: 3 },
        addChips: 60,
        addMult: 8,
        mulMult: 2.6,
        spellModifier: { aoeRadiusMult: 1.4 },
      },
    ],
  },
  {
    id: 'wick_twin_channel',
    name: '双引',
    sect: 'misc',
    rarity: 'uncommon',
    category: 'rule_changer',
    price: 22,
    shortEffect: '对子融×1.2/≥4融×1.68',
    description:
      '改写融合门槛：打出「对子」且两张成牌分属不同元素（1+1）即可触发融合并获 ×1.2 总倍率；打出至少 4 张成牌触发常规融合（如两对/葫芦/顺子融合）则改获 ×1.68 总倍率（两条互斥不叠乘）。第 8 夜起，对子即可触发的大范围或连锁融合法术极易先手命中并沉默「反弹」精英 3.5 秒。',
    flavor: '“一纸引火，一纸引霜，不必五张齐备也能点亮双色灯焰。”',
    ruleModifiers: {
      allowPairFusion: true,
    },
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionOrigin: 'pair',
        },
        mulMult: 1.2,
      },
      {
        phase: 'on_score',
        condition: {
          requiresFusion: true,
          fusionOrigin: 'regular',
          minScoringCards: 4,
        },
        mulMult: 1.68,
      },
    ],
  },
  {
    id: 'wick_night_peddler',
    name: '夜市商灯',
    sect: 'misc',
    rarity: 'common',
    category: 'economy',
    price: 16,
    shortEffect: '夜市八五折，夜末 +8 墨滴',
    description: '夜市全部商品与服务享受 85 折优惠，且每夜存活结束时额外获得 8 墨滴。',
    flavor: '“挂上行商字号，摊主见了自然先让三分利。”',
    ruleModifiers: {
      shopPriceMult: 0.85,
    },
    eventHooks: [
      {
        event: 'on_night_end',
        effect: 'gain_ink',
        params: { amount: 8 },
      },
    ],
  },
  {
    id: 'wick_hundred_schools',
    name: '百家灯',
    sect: 'misc',
    rarity: 'legendary',
    category: 'mul_mult',
    price: 44,
    shortEffect: '5槽每门派+2倍+0.5×',
    description:
      '坚守 5 槽上限；已装备灯芯中每存在 1 个不同门派，便提供 +2 倍率与 +0.5× 乘算倍率，5 门齐聚即 +10 倍率且 ×3.5（仅计各灯芯主门派，不含并蒂副门派）。',
    flavor: '“不拘一门之见，五派齐聚自成通天灯塔。”',
    unlockCondition: '同时装备至少 4 个不同门派的灯芯赢得一夜',
    scoringRules: [
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_distinct_sect',
          addMult: 2,
          mulMultStep: 0.5,
        },
      },
    ],
  },
  // ==================== 阵图师专属灯芯（3 枚，仅 formation_master 商店可见，既有 6 行者零漂移） ====================
  {
    id: 'wick_array_stake',
    name: '落子灯',
    sect: 'misc',
    exclusiveWalkerIds: ['formation_master'],
    rarity: 'common',
    category: 'add_mult',
    price: 16,
    shortEffect: '双桩+28筹+4倍，三才+7倍',
    description:
      '阵图师专属：场上至少有 2 枚墨阵桩且打出成牌引阵时，+28 筹码、+4 倍率；构成 3 桩「三才墨阵」时再额外 +3 倍率（合计 +28 筹码、+7 倍率）。',
    flavor: '“落子铿然，灯桩初立便已有雷霆之势。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          excludeHandTypes: ['high_card'],
          minFormationNodes: 2,
        },
        addChips: 28,
        addMult: 4,
      },
      {
        phase: 'on_score',
        condition: {
          excludeHandTypes: ['high_card'],
          minFormationNodes: 3,
        },
        addMult: 3,
      },
    ],
  },
  {
    id: 'wick_trigram_core',
    name: '三才阵芯',
    sect: 'misc',
    exclusiveWalkerIds: ['formation_master'],
    rarity: 'rare',
    category: 'mul_mult',
    price: 28,
    minNight: 2,
    shortEffect: '三才每怪+0.12×·引阵增伤',
    description:
      '阵图师专属：引爆 3 桩「三才墨阵」时，阵内每圈住 1 名敌人提供 +0.12× 总倍率（硬封顶 +0.84× 即 ×1.84），且墨阵二次引爆倍率额外 +0.18×。',
    flavor: '“天地人三才合围，圈中群魅皆为薪柴。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          excludeHandTypes: ['high_card'],
          minFormationNodes: 3,
        },
        dynamic: {
          kind: 'per_enemies_inside_formation',
          mulMultStep: 0.12,
          max: 0.84,
        },
        spellModifier: {
          formationDetonateBonusMult: 0.18,
        },
      },
    ],
  },
  {
    id: 'wick_bagua_lantern',
    name: '八卦走马灯',
    sect: 'misc',
    exclusiveWalkerIds: ['formation_master'],
    rarity: 'legendary',
    category: 'rule_changer',
    price: 42,
    minNight: 3,
    shortEffect: '三才留1桩；引阵叠+0.08×',
    description:
      '阵图师专属：引爆 3 桩「三才墨阵」后保留最新落下的 1 枚墨阵桩并刷新存续；每次引爆至少 2 桩墨阵并命中敌人时永久 +1 层，每层 +0.08× 总倍率（硬封顶 +1.12× 即 ×2.12）。',
    flavor: '“走马灯转，旧桩不灭，八方卦阵连环相扣。”',
    scoringRules: [
      {
        phase: 'on_score',
        condition: {
          excludeHandTypes: ['high_card'],
          minFormationNodes: 3,
        },
        spellModifier: {
          formationKeepNodes: 1,
        },
      },
      {
        phase: 'on_score',
        dynamic: {
          kind: 'per_stack',
          mulMultStep: 0.08,
          max: 1.12,
        },
      },
    ],
    eventHooks: [
      {
        event: 'on_formation_detonate',
        effect: 'gain_stack_every_n',
        params: {
          minNodeCount: 2,
          minEnemiesHit: 1,
          every: 1,
          stacks: 1,
          maxPerTick: 1,
        },
      },
    ],
  },
];

export const WICKS_BY_ID: Readonly<Record<string, WickDefinition>> = Object.fromEntries(
  WICKS.map((wick) => [wick.id, wick]),
);

/** 全部通用灯芯（40 枚，严格每门 8 枚，对所有行者开放） */
export const UNIVERSAL_WICKS: readonly WickDefinition[] = WICKS.filter(
  (wick) => !wick.exclusiveWalkerIds || wick.exclusiveWalkerIds.length === 0,
);

/** 全部行者专属灯芯（当前 3 枚阵图师专属，仅白名单行者在商店/随机池可见） */
export const EXCLUSIVE_WICKS: readonly WickDefinition[] = WICKS.filter(
  (wick) => wick.exclusiveWalkerIds !== undefined && wick.exclusiveWalkerIds.length > 0,
);

/**
 * 统一判定某灯芯是否允许对指定行者现身（供 ShopEngine / CombatSim 赌客临时灯芯 / 每日挑战同源调用）：
 * - 未声明 `exclusiveWalkerIds` 的通用灯芯对全部行者放行；
 * - 声明了 `exclusiveWalkerIds` 的专属灯芯仅对白名单行者放行，确保既有行者 0 漂移、0 废槽。
 */
export function isWickAllowedForWalker(
  wick: Pick<WickDefinition, 'exclusiveWalkerIds'>,
  walkerId: WalkerId | undefined,
): boolean {
  const list = wick.exclusiveWalkerIds;
  if (!list || list.length === 0) {
    return true;
  }
  return walkerId !== undefined && list.includes(walkerId);
}

export const M1_WICKS: readonly WickDefinition[] = WICKS.filter((wick) => wick.inM1 === true);

export const DUAL_SECT_WICKS: readonly WickDefinition[] = WICKS.filter(
  (wick) => wick.secondarySect !== undefined,
);
