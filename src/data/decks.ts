import { ELEMENTS, type Card, type ElementType, type WaxSealType } from '../sim/contracts';

const STANDARD_RANKS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** 起始牌组唯一 ID（standard_40 为默认素纸全帙，wax_sealed_32 为五更不灭成就解锁的蜡印残帙） */
export type StarterDeckId = 'standard_40' | 'wax_sealed_32';

export const DEFAULT_STARTER_DECK_ID: StarterDeckId = 'standard_40';

export interface StarterDeckUnlockCondition {
  readonly type: 'default' | 'achievement';
  readonly achievementId?: string;
  readonly label: string;
}

export interface StarterDeckDefinition {
  readonly id: StarterDeckId;
  readonly name: string;
  readonly subtitle: string;
  readonly roleTag: string;
  readonly cardCount: number;
  readonly sealCount: number;
  readonly rankRangeLabel: string;
  readonly accentColor: string;
  readonly pros: readonly string[];
  readonly cons: readonly string[];
  readonly description: string;
  readonly flavor: string;
  readonly unlockCondition: StarterDeckUnlockCondition;
  readonly buildDeck: () => Card[];
}

/** 蜡印残帙开局预封的 6 枚四色全蜡封（覆盖朱砂 / 金蜡 / 琉璃 / 墨封全部 4 类蜡封） */
const WAX_SEALED_32_SEALS: Readonly<Record<string, WaxSealType>> = {
  card_ember_7: 'cinnabar',
  card_thunder_6: 'gold_wax',
  card_frost_8: 'glaze',
  card_shadow_7: 'glaze',
  card_shadow_3: 'ink_seal',
  card_ember_4: 'ink_seal',
};

function buildStandard40Deck(): Card[] {
  const deck: Card[] = [];
  for (let e = 0; e < ELEMENTS.length; e++) {
    const element: ElementType = ELEMENTS[e]!;
    for (let r = 0; r < STANDARD_RANKS.length; r++) {
      const rank = STANDARD_RANKS[r]!;
      deck.push({
        id: `card_${element}_${rank}`,
        element,
        rank,
        seal: 'none',
      });
    }
  }
  return deck;
}

function buildWaxSealed32Deck(): Card[] {
  const deck: Card[] = [];
  for (let e = 0; e < ELEMENTS.length; e++) {
    const element: ElementType = ELEMENTS[e]!;
    for (let r = 0; r < STANDARD_RANKS.length; r++) {
      const rank = STANDARD_RANKS[r]!;
      if (rank > 8) continue;
      const id = `card_${element}_${rank}`;
      deck.push({
        id,
        element,
        rank,
        seal: WAX_SEALED_32_SEALS[id] ?? 'none',
      });
    }
  }
  return deck;
}

export const STARTER_DECKS: readonly StarterDeckDefinition[] = [
  {
    id: 'standard_40',
    name: '素纸全帙',
    subtitle: '标准均衡 40 张',
    roleTag: '全能均衡',
    cardCount: 40,
    sealCount: 0,
    rankRangeLabel: '1–10 点',
    accentColor: '#D9A72B',
    pros: [
      '四元素 1–10 点齐备，全牌型与全顺子窗口无死角',
      '零碎牌风险，开局稳健百搭任意流派转型',
    ],
    cons: ['开局无蜡封加持，前两夜需靠夜市逐步封蜡成型'],
    description: '标准 40 张四元素素纸符牌（1–10 点全齐、无蜡封），稳健平衡，适合任意流派开局。',
    flavor: '“素纸十点无欠无余，怎么写都由你自己落笔。”',
    unlockCondition: {
      type: 'default',
      label: '默认解锁',
    },
    buildDeck: buildStandard40Deck,
  },
  {
    id: 'wax_sealed_32',
    name: '蜡印残帙',
    subtitle: '精简短卷 32 张 · 6 枚四色蜡封',
    roleTag: '短卷蜡封',
    cardCount: 32,
    sealCount: 6,
    rankRangeLabel: '1–8 点',
    accentColor: '#7C4DA8',
    pros: [
      '32 张（1–8 点）周转快 20%，预封 6 枚四色蜡封并首夜放行蜡封灯芯',
      '对子/两对/三条与小点更易成型（2 琉璃 · 2 墨封 · 1 朱砂 · 1 金蜡）',
    ],
    cons: [
      '无 9、10 大点（顺子缩至 4 组），且 2 张琉璃牌带 1/5 碎裂风险',
      '基础均点偏低（4.5 vs 5.5），琉璃碎裂后需主动控牌库',
    ],
    description:
      '删去 9、10 大点的 32 张短卷残帙，开局预封朱砂（烬7）、金蜡（雷6）、琉璃（霜8/影7）与墨封（影3/烬4）六枚蜡封，开局即走高频短卷蜡封联动。',
    flavor: '“裁去高卷留残章，六枚古蜡一开局便灼手生风。”',
    unlockCondition: {
      type: 'achievement',
      achievementId: 'ach_survive_night_5',
      label: '达成成就「五更不灭」（存活并通过第 5 夜）解锁',
    },
    buildDeck: buildWaxSealed32Deck,
  },
] as const;

export const STARTER_DECKS_BY_ID: Readonly<Record<StarterDeckId, StarterDeckDefinition>> =
  Object.fromEntries(STARTER_DECKS.map((d) => [d.id, d])) as Record<
    StarterDeckId,
    StarterDeckDefinition
  >;

export const ALL_STARTER_DECK_IDS: readonly StarterDeckId[] = STARTER_DECKS.map((d) => d.id);

export const INITIAL_UNLOCKED_DECKS: readonly StarterDeckId[] = [DEFAULT_STARTER_DECK_ID] as const;

export function isValidStarterDeckId(value: unknown): value is StarterDeckId {
  return value === 'standard_40' || value === 'wax_sealed_32';
}
