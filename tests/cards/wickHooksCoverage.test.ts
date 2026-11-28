import { describe, expect, it } from 'vitest';
import {
  createCardEngine,
  estimateMidGameStacks,
  evaluateHand,
  scoreHand,
} from '../../src/sim/cards';
import type {
  Card,
  CardCastContext,
  ManualLevelMap,
  Rng,
  WickDefinition,
  WickEventHook,
  WickState,
} from '../../src/sim/cards';
import { settleNightEndEconomy } from '../../src/sim/shop';
import { HAND_BASE_STATS } from '../../src/data/hands';
import { SECTS } from '../../src/data/sects';
import { WICKS, WICKS_BY_ID } from '../../src/data/wicks';
import { SeededRng } from '../../src/sim/core/rng';

function createBaseLevels(): ManualLevelMap {
  return {
    high_card: 1,
    pair: 1,
    two_pair: 1,
    three_of_a_kind: 1,
    straight: 1,
    flush: 1,
    full_house: 1,
    four_of_a_kind: 1,
    straight_flush: 1,
    five_of_a_kind: 1,
  };
}

function makeForcedChanceRng(chanceResult: boolean): Rng {
  const base = new SeededRng('forced-chance');
  return {
    next: () => (chanceResult ? 0 : 0.999999),
    nextInt: (min: number) => min,
    nextFloat: (min: number) => min,
    chance: () => chanceResult,
    pick: <T>(arr: readonly T[]) => arr[0]!,
    shuffle: <T>(arr: T[]) => arr,
    getState: () => base.getState(),
    setState: (s: number) => base.setState(s),
  };
}

function verifySingleWickHookRuntime(wickDef: WickDefinition, hook: WickEventHook): void {
  const initialWick: WickState = {
    id: wickDef.id,
    sect: wickDef.sect,
    ...(wickDef.secondarySect ? { secondarySect: wickDef.secondarySect } : {}),
    stacks: 0,
  };

  switch (hook.event) {
    case 'on_dash': {
      const rng = new SeededRng(`hook-${wickDef.id}-dash`);
      const engine = createCardEngine({
        rng,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      const handBefore = engine.getHand().length;
      const res = engine.onCombatEvent(
        { type: 'player_dashed', tick: 1, x: 0, y: 0, dirX: 1, dirY: 0 },
        8,
        rng,
      );
      expect(res.drawn.length).toBeGreaterThan(0);
      expect(engine.getHand().length).toBeGreaterThan(handBefore);
      expect(res.wickTriggers.some((t) => t.wickId === wickDef.id)).toBe(true);
      return;
    }

    case 'on_kill': {
      const every = Math.max(1, Math.floor(Number(hook.params?.every ?? 40)));
      const rng = new SeededRng(`hook-${wickDef.id}-kill`);
      const engine = createCardEngine({
        rng,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      let triggered = false;
      for (let k = 1; k <= every; k++) {
        const res = engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
        if (res.wickTriggers.some((t) => t.wickId === wickDef.id)) {
          triggered = true;
        }
      }
      expect(triggered).toBe(true);
      expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
      return;
    }

    case 'on_burn': {
      const rng = new SeededRng(`hook-${wickDef.id}-burn`);
      const engine = createCardEngine({
        rng,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      const burnedCard: Card = { id: 'burn_probe_1', element: 'ember', rank: 5, seal: 'none' };
      const res = engine.onCombatEvent(
        { type: 'card_burned_out', tick: 10, card: burnedCard },
        8,
        rng,
      );
      expect(res.updatedWickStacks[0]!.stacks).toBeGreaterThan(0);
      expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
      expect(res.wickTriggers.some((t) => t.wickId === wickDef.id)).toBe(true);
      return;
    }

    case 'on_crit': {
      if (hook.effect === 'return_element_card_to_hand') {
        const rng = makeForcedChanceRng(true);
        const engine = createCardEngine({
          rng: new SeededRng(`hook-${wickDef.id}-crit-ret`),
          wickCatalog: WICKS_BY_ID,
          sectCatalog: SECTS,
          handStatsTable: HAND_BASE_STATS,
        });
        engine.setEquippedWicks([initialWick]);
        const res = engine.onCombatEvent(
          {
            type: 'damage_dealt',
            tick: 20,
            enemyId: 1,
            x: 0,
            y: 0,
            amount: 500,
            crit: true,
            element: 'shadow',
            isSpell: true,
          },
          8,
          rng,
        );
        expect(res.returnedCardIds.length).toBeGreaterThan(0);
        expect(res.wickTriggers.some((t) => t.wickId === wickDef.id)).toBe(true);
        return;
      }
      if (hook.effect === 'gain_stack_every_n') {
        const every = Math.max(1, Math.floor(Number(hook.params?.every ?? 12)));
        const rng = new SeededRng(`hook-${wickDef.id}-crit-stack`);
        const engine = createCardEngine({
          rng,
          wickCatalog: WICKS_BY_ID,
          sectCatalog: SECTS,
          handStatsTable: HAND_BASE_STATS,
        });
        engine.setEquippedWicks([initialWick]);
        let triggered = false;
        for (let t = 1; t <= every; t++) {
          const res = engine.onCombatEvent(
            {
              type: 'damage_dealt',
              tick: t,
              enemyId: t,
              x: 0,
              y: 0,
              amount: 200,
              crit: true,
              element: 'shadow',
              isSpell: true,
            },
            8,
            rng,
          );
          if (res.wickTriggers.some((w) => w.wickId === wickDef.id)) {
            triggered = true;
          }
        }
        expect(triggered).toBe(true);
        expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
        return;
      }
      throw new Error(`Uncovered on_crit effect "${hook.effect}" on wick "${wickDef.id}"`);
    }

    case 'on_card_shatter': {
      const glazeCard: Card = { id: 'shatter_probe_1', element: 'frost', rank: 8, seal: 'glaze' };
      const res = scoreHand(evaluateHand([glazeCard]), {
        wicks: [initialWick],
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
        heldCards: [],
        totalDeckSize: 40,
        rng: makeForcedChanceRng(true),
      });
      expect(res.shatteredCardIds).toContain(glazeCard.id);
      expect(res.inkDropDelta).toBeGreaterThan(0);
      return;
    }

    case 'on_chain': {
      const every = Math.max(1, Math.floor(Number(hook.params?.every ?? 10)));
      const thunderDeck: Card[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `t_card_${idx}`,
        element: 'thunder',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const rng = new SeededRng(`hook-${wickDef.id}-chain`);
      const engine = createCardEngine({
        deck: thunderDeck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      engine.drawCards(5, 8, rng);

      const castCtx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: [initialWick],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: every,
      };
      const breakdown = engine.cast([0], castCtx, rng);
      expect(breakdown).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
      return;
    }

    case 'on_night_end': {
      const settlement = settleNightEndEconomy(100, 3, 'lantern_bearer', [initialWick]);
      expect(settlement.wickBonusInk).toBeGreaterThan(0);
      expect(settlement.inkAfter).toBe(
        settlement.inkBefore - settlement.walkerInkLoss + settlement.interestEarned + settlement.wickBonusInk,
      );
      return;
    }

    default: {
      throw new Error(`Uncovered eventHook "${hook.event}" on wick "${wickDef.id}"`);
    }
  }
}

describe('P1-4 门禁：全量 40 灯芯 eventHooks 真实运行时覆盖验证（杜绝死钩子）', () => {
  it('遍历 WICKS 全部带 eventHooks 的灯芯，逐一通过真实运行时路径证明非零生效', () => {
    const wicksWithHooks = WICKS.filter((w) => (w.eventHooks?.length ?? 0) > 0);
    expect(wicksWithHooks.length).toBeGreaterThanOrEqual(8);

    for (const wickDef of wicksWithHooks) {
      for (const hook of wickDef.eventHooks!) {
        verifySingleWickHookRuntime(wickDef, hook);
      }
    }
  });

  it('盘龙电灯 (wick_coil_lantern) on_chain 完整自闭环：默认跳数推导、重放倍增、跨夜保进度与后续计分真实 +12 筹/层', () => {
    const rng = new SeededRng('coil-lantern-lifecycle');
    const mixedDeck: Card[] = [
      { id: 't_1', element: 'thunder', rank: 5, seal: 'none' },
      { id: 't_2', element: 'thunder', rank: 6, seal: 'none' },
      { id: 't_3', element: 'thunder', rank: 7, seal: 'none' },
      { id: 't_4', element: 'thunder', rank: 8, seal: 'none' },
      { id: 'e_1', element: 'ember', rank: 9, seal: 'none' },
      { id: 'e_2', element: 'ember', rank: 4, seal: 'none' },
      { id: 'f_1', element: 'frost', rank: 3, seal: 'none' },
      { id: 's_1', element: 'shadow', rank: 2, seal: 'none' },
    ];

    const engine = createCardEngine({
      deck: mixedDeck,
      rng,
      walkerId: 'thunder_disciple',
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const staleCoilWick: WickState = { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 };
    engine.setEquippedWicks([staleCoilWick]);
    engine.drawCards(8, 8, rng);

    const makeCtx = (night: number): CardCastContext => ({
      night,
      inkDrops: 0,
      killsThisRun: 0,
      walkerId: 'thunder_disciple', // 雷公徒默认 3 + 2 = 5 跳/发
      wicks: [staleCoilWick], // 刻意每次传过期 stacks: 0，验证内部持久化层数不丢
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
    });

    // 1. 先打 1 张纯烬牌 -> 非雷法术绝不累加雷连锁
    const emberIdx = engine.getHand().findIndex((c) => c.element === 'ember');
    expect(emberIdx).toBeGreaterThanOrEqual(0);
    engine.cast([emberIdx], makeCtx(1), rng);
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    // 解除冷却后打第 1 发雷牌（5 跳 -> 进度 5/10，尚未升层）
    engine.tick(1.5, 0.01, 8, rng);
    const tIdx1 = engine.getHand().findIndex((c) => c.element === 'thunder');
    const cast1 = engine.cast([tIdx1], makeCtx(1), rng);
    expect(cast1).not.toBeNull();
    expect(cast1!.primaryElement).toBe('thunder');
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    // 2. 切入第 2 夜（startNight 必须保留整局 5/10 连锁进度！）
    engine.startNight(2, 'thunder_disciple', rng, { openingDrawCount: 8, handLimit: 8 });
    const tIdx2 = engine.getHand().findIndex((c) => c.element === 'thunder');
    expect(tIdx2).toBeGreaterThanOrEqual(0);
    const cast2 = engine.cast([tIdx2], makeCtx(2), rng);
    expect(cast2).not.toBeNull();
    // 跨夜 5 + 5 = 10 跳 -> 盘龙电灯正式 +1 层！
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

    // 3. 验证后续 preview & cast 自动按 stacks = 1 加上 +12 筹码（即便 ctx.wicks 传 stacks: 0）
    engine.tick(1.5, 0.01, 8, rng);
    const tIdx3 = engine.getHand().findIndex((c) => c.element === 'thunder');
    const card3 = engine.getHand()[tIdx3]!;
    const previewWithStack = engine.preview([tIdx3], makeCtx(2));
    expect(previewWithStack).not.toBeNull();
    // high_card 基础 8 + card3.rank + 盘龙电灯 1 层 (+12 筹码)
    expect(previewWithStack!.finalChips).toBe(8 + card3.rank + 12);
    expect(
      previewWithStack!.steps.some((s) => s.sourceId === 'wick_coil_lantern' && s.chipsDelta === 12),
    ).toBe(true);
  });

  it('P0 回归：盘龙电灯 thunderChainsContext=0 推导跳数、卸载重装清空余数、同 ID 双枚不翻倍刷层与 on_kill 兜底 every=40', () => {
    const thunderDeck: Card[] = Array.from({ length: 16 }, (_, idx) => ({
      id: `p0_t_${idx}`,
      element: 'thunder',
      rank: ((idx % 10) + 1) as Card['rank'],
      seal: 'none',
    }));

    // ① 显式传 thunderChainsContext: 0（及负数/NaN）时，仍按推导跳数（雷公徒 3+2=5 跳）2 发升 1 层，绝不被 0 ?? 压成 1 跳
    {
      const rng = new SeededRng('coil-zero-ctx');
      const engine = createCardEngine({
        deck: thunderDeck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const coilWick: WickState = { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 };
      engine.setEquippedWicks([coilWick]);
      engine.drawCards(8, 8, rng);

      const makeZeroCtx = (chains: number): CardCastContext => ({
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: [coilWick],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: chains,
      });

      // 第 1 发传 0 -> 推导 5 跳，进度 5/10（尚未升层）
      expect(engine.cast([0], makeZeroCtx(0), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

      // 第 2 发传 0 -> 再推导 5 跳，累计 10/10 -> 正式升至 1 层！
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(0), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

      // 第 3、4 发传 -3 与 NaN -> 同样回退推导 5 跳，两发后升至 2 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(-3), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(Number.NaN), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(2);
    }

    // ② 卸载重装（setEquippedWicks([]) 再装备）必须清空未满余数（涵盖 chain: 与 kill: 前缀）
    {
      const rng = new SeededRng('coil-unequip-reset');
      const engine = createCardEngine({
        deck: thunderDeck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const coilWick: WickState = { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 };
      const gleanerWick: WickState = { id: 'wick_gleaner', sect: 'misc', stacks: 0 };
      engine.setEquippedWicks([coilWick, gleanerWick]);
      engine.drawCards(8, 8, rng);

      // 先将盘龙电灯蓄到 9/10、拾遗蓄到 39/40（均差 1 步满层）
      expect(
        engine.cast(
          [0],
          {
            night: 1,
            inkDrops: 0,
            killsThisRun: 0,
            walkerId: 'thunder_disciple',
            wicks: [coilWick, gleanerWick],
            manualLevels: createBaseLevels(),
            frozenTargetCount: 0,
            thunderChainsContext: 9,
          },
          rng,
        ),
      ).not.toBeNull();
      for (let k = 1; k <= 39; k++) {
        engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
      expect(engine.getEquippedWicks()[1]!.stacks).toBe(0);

      // 卖掉卸载 -> 再重新买回装备
      engine.setEquippedWicks([]);
      const freshCoil: WickState = { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 };
      const freshGleaner: WickState = { id: 'wick_gleaner', sect: 'misc', stacks: 0 };
      engine.setEquippedWicks([freshCoil, freshGleaner]);

      // 重装后打 1 发 5 跳雷法术（若残留 9/10 会直接 14/10 升层，清理后应为 5/10 保持 0 层）
      engine.tick(1.5, 0.01, 8, rng);
      expect(
        engine.cast(
          [0],
          {
            night: 1,
            inkDrops: 0,
            killsThisRun: 39,
            walkerId: 'thunder_disciple',
            wicks: [freshCoil, freshGleaner],
            manualLevels: createBaseLevels(),
            frozenTargetCount: 0,
            thunderChainsContext: 0,
          },
          rng,
        ),
      ).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

      // 第 2 发 5 跳后才从新计数满 10/10 升至 1 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(
        engine.cast(
          [0],
          {
            night: 1,
            inkDrops: 0,
            killsThisRun: 39,
            walkerId: 'thunder_disciple',
            wicks: [freshCoil, freshGleaner],
            manualLevels: createBaseLevels(),
            frozenTargetCount: 0,
            thunderChainsContext: 0,
          },
          rng,
        ),
      ).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

      // 拾遗重装后补 1 杀不应升层（39/40 已清空），必须再满 40 杀才升至 1 层
      engine.onCombatEvent(
        { type: 'enemy_killed', tick: 100, enemyId: 100, kind: 'ink_spirit', x: 0, y: 0, elite: false },
        8,
        rng,
      );
      expect(engine.getEquippedWicks()[1]!.stacks).toBe(0);
      for (let k = 101; k <= 139; k++) {
        engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks()[1]!.stacks).toBe(1);
    }

    // ③ 同 ID 双枚盘龙电灯在单次 cast() 内不共享翻倍刷层（5 跳/发 -> 1 发均 0 层，2 发各升 1 层而非 2/4 层）
    {
      const rng = new SeededRng('coil-duplicate-id');
      const engine = createCardEngine({
        deck: thunderDeck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const dupWicks: WickState[] = [
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
      ];
      engine.setEquippedWicks(dupWicks);
      engine.drawCards(8, 8, rng);

      const dupCtx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: dupWicks,
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      };

      // 第 1 发（5 跳）：两枚均保持 0 层（旧 bug 会把第 2 枚直接抬成 1 层）
      expect(engine.cast([0], dupCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([0, 0]);

      // 第 2 发（累计 10 跳）：两枚各自正常 +1 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], dupCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([1, 1]);

      // 第 3 发（再 +5 跳）：两枚仍保持 1 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], dupCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([1, 1]);

      // 第 4 发（累计 20 跳）：两枚各自正常升至 2 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], dupCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([2, 2]);
    }

    // ④ P2-3 兜底回归：on_kill 钩子未显式填 params.every 时兜底为 40（不再是旧值 50）
    {
      const rng = new SeededRng('kill-fallback-40');
      const customCatalog: Record<string, WickDefinition> = {
        wick_custom_gleaner: {
          id: 'wick_custom_gleaner',
          name: '测试拾遗',
          sect: 'misc',
          rarity: 'common',
          category: 'scaling',
          price: 10,
          shortEffect: '默认40杀+1层',
          description: '验证兜底 every=40',
          flavor: '',
          eventHooks: [{ event: 'on_kill', effect: 'gain_stack_every_n' }],
        },
      };
      const engine = createCardEngine({ rng, wickCatalog: customCatalog });
      engine.setEquippedWicks([{ id: 'wick_custom_gleaner', sect: 'misc', stacks: 0 }]);
      for (let k = 1; k <= 39; k++) {
        engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
      engine.onCombatEvent(
        { type: 'enemy_killed', tick: 40, enemyId: 40, kind: 'ink_spirit', x: 0, y: 0, elite: false },
        8,
        rng,
      );
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
    }
  });

  it('深度回归：重放倍增/chainBonus 推导、同 ID 异层数防克隆、on_kill/on_crit 同 ID 去重与 estimateMidGameStacks 全量核验', () => {
    // 1. 盘龙电灯 + 重放倍增 (wick_double_echo, retriggerCount=1) + thunderChainsContext=0：
    //    雷公徒 5 跳 × (1 + 1 重放) = 10 跳，单发直接升 1 层；Infinity 同样安全回退推导值
    {
      const rng = new SeededRng('coil-retrigger-and-chain-bonus');
      const twoPairThunderDeck: Card[] = [
        { id: 'tp_1', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'tp_2', element: 'thunder', rank: 4, seal: 'none' },
        { id: 'tp_3', element: 'thunder', rank: 7, seal: 'none' },
        { id: 'tp_4', element: 'thunder', rank: 7, seal: 'none' },
        { id: 'tp_5', element: 'thunder', rank: 9, seal: 'none' },
        { id: 'tp_6', element: 'thunder', rank: 10, seal: 'none' },
      ];
      const engine = createCardEngine({
        deck: twoPairThunderDeck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const wicks: WickState[] = [
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
        { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      ];
      engine.setEquippedWicks(wicks);
      engine.drawCards(6, 8, rng);

      const hand = engine.getHand();
      const rank4 = hand.map((c, idx) => (c.rank === 4 ? idx : -1)).filter((i) => i >= 0);
      const rank7 = hand.map((c, idx) => (c.rank === 7 ? idx : -1)).filter((i) => i >= 0);
      const twoPairIndices = [...rank4.slice(0, 2), ...rank7.slice(0, 2)];

      const castRes = engine.cast(
        twoPairIndices,
        {
          night: 1,
          inkDrops: 0,
          killsThisRun: 0,
          walkerId: 'thunder_disciple',
          wicks,
          manualLevels: createBaseLevels(),
          frozenTargetCount: 0,
          thunderChainsContext: 0,
        },
        rng,
      );
      expect(castRes).not.toBeNull();
      expect(castRes!.handType).toBe('two_pair');
      expect(castRes!.retriggerCount).toBe(1);
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

      // Infinity 不得把层数溢出成 Infinity，应安全回退推导 5 跳（未满 10 跳，仍为 1 层）
      engine.tick(1.5, 0.01, 8, rng);
      const infCast = engine.cast(
        [0],
        {
          night: 1,
          inkDrops: 0,
          killsThisRun: 0,
          walkerId: 'thunder_disciple',
          wicks,
          manualLevels: createBaseLevels(),
          frozenTargetCount: 0,
          thunderChainsContext: Number.POSITIVE_INFINITY,
        },
        rng,
      );
      expect(infCast).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
    }

    // 2. 非雷公徒 (lantern_bearer 基础 3 跳) + 惊蛰铃 (+1) + 2雷共鸣 (+1) = 推导 5 跳 -> 2 发升 1 层
    {
      const rng = new SeededRng('coil-chain-bonus-derivation');
      const deck: Card[] = Array.from({ length: 8 }, (_, idx) => ({
        id: `cb_t_${idx}`,
        element: 'thunder',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const engine = createCardEngine({
        deck,
        rng,
        walkerId: 'lantern_bearer',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const wicks: WickState[] = [
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
        { id: 'wick_copper_bell', sect: 'thunder', stacks: 0 },
      ];
      engine.setEquippedWicks(wicks);
      engine.drawCards(6, 8, rng);
      const ctx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'lantern_bearer',
        wicks,
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      };
      const c1 = engine.cast([0], ctx, rng);
      expect(c1?.spellModifiers.chainBonus).toBe(2);
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], ctx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
    }

    // 3. mergeWithInternalWickStacks 同 ID 异层数副本隔离：高叠层旧副本绝不克隆层数到新 0 层副本
    {
      const rng = new SeededRng('coil-heterogeneous-dup-stacks');
      const deck: Card[] = Array.from({ length: 8 }, (_, idx) => ({
        id: `hd_t_${idx}`,
        element: 'thunder',
        rank: 5,
        seal: 'none',
      }));
      const engine = createCardEngine({
        deck,
        rng,
        walkerId: 'thunder_disciple',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      const heteroWicks: WickState[] = [
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 2 },
        { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
      ];
      engine.setEquippedWicks(heteroWicks);
      engine.drawCards(6, 8, rng);
      const heteroCtx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: heteroWicks,
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      };

      // preview 只应按 [2, 0] 计 24 筹（+ 2雷共鸣 20 筹 + high_card 8 + rank 5 = 57），绝不把 0 层克隆成 2 层！
      const prev = engine.preview([0], heteroCtx);
      expect(prev).not.toBeNull();
      expect(prev!.finalChips).toBe(8 + 5 + 24 + 20);

      // 第 1 发（5 跳）：保持 [2, 0]；第 2 发（累计 10 跳）：各自 +1 变为 [3, 1]
      expect(engine.cast([0], heteroCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([2, 0]);
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], heteroCtx, rng)).not.toBeNull();
      expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([3, 1]);

      // 槽内原本只有 1 枚 stacks=3，新加入第 2 枚 stacks=0 时也不得克隆成 [3, 3]
      engine.setEquippedWicks([{ id: 'wick_coil_lantern', sect: 'thunder', stacks: 3 }]);
      const addedFreshPreview = engine.preview([0], {
        ...heteroCtx,
        wicks: [
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 3 },
          { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
        ],
      });
      expect(addedFreshPreview!.finalChips).toBe(8 + 5 + 36 + 20);
    }

    // 4. onCombatEvent 同 ID 双枚拾遗 (on_kill) 与无面灯芯 (on_crit) 均不翻倍刷层，卸载清空 ICD
    {
      const rng = new SeededRng('dup-kill-and-crit-dedup');
      const engine = createCardEngine({
        rng,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([
        { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
        { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
        { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
        { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
      ]);

      // 20 杀后两枚拾遗均应保持 [0, 0]（旧 bug 会变成 [0, 1] 并在 cast 时克隆成 [1, 1]）
      for (let k = 1; k <= 20; k++) {
        engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks().slice(0, 2).map((w) => w.stacks)).toEqual([0, 0]);
      for (let k = 21; k <= 40; k++) {
        engine.onCombatEvent(
          { type: 'enemy_killed', tick: k, enemyId: k, kind: 'ink_spirit', x: 0, y: 0, elite: false },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks().slice(0, 2).map((w) => w.stacks)).toEqual([1, 1]);

      // 无面灯芯：单 tick 发 3 次法术暴击受 maxPerTick=2 限流只计 2 次；6 次跨 tick 暴击仍 [0, 0]；满 12 次后才 [1, 1]
      for (let hit = 0; hit < 3; hit++) {
        engine.onCombatEvent(
          { type: 'damage_dealt', tick: 1, enemyId: hit + 1, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
          8,
          rng,
        );
      }
      // 此时已计 2 次，再补 9 次不同 tick 暴击（总 11 次）仍为 [0, 0]
      for (let t = 2; t <= 10; t++) {
        engine.onCombatEvent(
          { type: 'damage_dealt', tick: t, enemyId: t, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
          8,
          rng,
        );
      }
      expect(engine.getEquippedWicks().slice(2, 4).map((w) => w.stacks)).toEqual([0, 0]);
      // 第 12 次暴击 -> 两枚无面同步升至 [1, 1]
      engine.onCombatEvent(
        { type: 'damage_dealt', tick: 11, enemyId: 11, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
        8,
        rng,
      );
      expect(engine.getEquippedWicks().slice(2, 4).map((w) => w.stacks)).toEqual([1, 1]);

      // 卸载影随后重装：清除其 2.5s ICD 冷却残留
      const forcedRng = makeForcedChanceRng(true);
      const sfEngine = createCardEngine({
        rng: new SeededRng('sf-unequip-icd'),
        wickCatalog: WICKS_BY_ID,
      });
      const sfWick: WickState = { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 };
      sfEngine.setEquippedWicks([sfWick]);
      const r1 = sfEngine.onCombatEvent(
        { type: 'damage_dealt', tick: 1, enemyId: 1, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
        8,
        forcedRng,
      );
      expect(r1.returnedCardIds).toHaveLength(1);
      // 冷却中不可再触发
      const rBlocked = sfEngine.onCombatEvent(
        { type: 'damage_dealt', tick: 2, enemyId: 2, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
        8,
        forcedRng,
      );
      expect(rBlocked.returnedCardIds).toHaveLength(0);
      // 卸载再重装 -> 冷却已清除，立即允许重新触发
      sfEngine.setEquippedWicks([]);
      sfEngine.setEquippedWicks([sfWick]);
      const rAfterReequip = sfEngine.onCombatEvent(
        { type: 'damage_dealt', tick: 3, enemyId: 3, x: 0, y: 0, amount: 100, crit: true, isSpell: true },
        8,
        forcedRng,
      );
      expect(rAfterReequip.returnedCardIds).toHaveLength(1);
    }

    // 5. 直接深验 estimateMidGameStacks：覆盖全部 8 个带 eventHooks 灯芯（影随严禁给 120 虚拟层，红莲保留 15 层）
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_shadow_follow']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_crimson_lotus']!)).toBe(15);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_gleaner']!)).toBe(15);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_faceless_wick']!)).toBe(10);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_coil_lantern']!)).toBe(10);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_night_walker']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_celadon_glaze']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_night_peddler']!)).toBe(0);
  });
});
