import { describe, expect, it } from 'vitest';
import {
  createCardEngine,
  createInitialDeck,
  estimateMidGameStacks,
  evaluateHand,
  MAX_BURN_DRAW_CASCADES_PER_TICK,
  MAX_CASCADE_CARDS_PER_EVENT,
  MAX_COMBAT_EVENT_CASCADE_DEPTH,
  MAX_DRAW_CASCADE_DEPTH,
  MAX_DRAW_CASCADES_PER_TICK,
  MAX_HOOK_DRAW_COUNT,
  MAX_SPELL_RETRIGGERS,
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
      const thunderDeck: Card[] = Array.from({ length: 16 }, (_, idx) => ({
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
      engine.drawCards(8, 8, rng);

      const castCtx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: [initialWick],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        // 故意传入滞后单怪 1 跳，验证 P0-1 修复后按确定性推导成长（1 张单雷散牌含 -1 减链：3+2-1 = 4 跳/发）
        thunderChainsContext: 1,
      };
      const neededCasts = Math.ceil(every / 4);
      for (let c = 0; c < neededCasts; c++) {
        if (c > 0) {
          engine.tick(1.5, 0.01, 8, rng);
        }
        const breakdown = engine.cast([0], castCtx, rng);
        expect(breakdown).not.toBeNull();
      }
      expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
      return;
    }

    case 'on_cast': {
      const every = Math.max(1, Math.floor(Number(hook.params?.every ?? 1)));
      const targetEl =
        typeof hook.params?.spellElement === 'string'
          ? (hook.params.spellElement as Card['element'])
          : 'ember';
      const pairDeck: Card[] = Array.from({ length: 16 }, (_, idx) => ({
        id: `cast_card_${idx}`,
        element: targetEl,
        rank: 6 as Card['rank'],
        seal: 'none',
      }));
      const rng = new SeededRng(`hook-${wickDef.id}-cast`);
      const engine = createCardEngine({
        deck: pairDeck,
        rng,
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      engine.drawCards(8, 8, rng);

      const castCtx: CardCastContext = {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'book_burner',
        wicks: [initialWick],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      };
      for (let c = 0; c < every; c++) {
        if (c > 0) {
          engine.tick(1.5, 0.01, 8, rng);
        }
        const breakdown = engine.cast([0, 1], castCtx, rng);
        expect(breakdown).not.toBeNull();
      }
      expect(engine.getEquippedWicks()[0]!.stacks).toBeGreaterThan(0);
      return;
    }

    case 'on_formation_detonate': {
      const minNodes = Math.max(1, Number(hook.params?.minNodeCount ?? 2));
      const minEnemies = Math.max(1, Number(hook.params?.minEnemiesHit ?? 1));
      const every = Math.max(1, Number(hook.params?.every ?? 1));
      const rng = new SeededRng(`hook-${wickDef.id}-formation`);
      const engine = createCardEngine({
        deck: createInitialDeck(),
        rng,
        walkerId: 'formation_master',
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      engine.setEquippedWicks([initialWick]);
      let triggered = false;
      for (let i = 0; i < every; i++) {
        const res = engine.onCombatEvent(
          {
            type: 'formation_detonated',
            tick: 100 + i * 10,
            nodeCount: minNodes,
            enemiesHit: minEnemies,
            x: 300,
            y: 260,
            element: 'ember',
          },
          8,
          rng,
        );
        if (res.wickTriggers.some((t) => t.wickId === wickDef.id && t.trigger === 'on_formation_detonate')) {
          triggered = true;
        }
      }
      expect(triggered).toBe(true);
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

    // 解除冷却后打第 1 发双张雷牌（不吃单甩 -1 减链：3 + 2 = 5 跳 -> 进度 5/10，尚未升层）
    engine.tick(1.5, 0.01, 8, rng);
    const tPair1 = engine
      .getHand()
      .map((c, idx) => (c.element === 'thunder' ? idx : -1))
      .filter((idx) => idx >= 0)
      .slice(0, 2);
    expect(tPair1).toHaveLength(2);
    const cast1 = engine.cast(tPair1, makeCtx(1), rng);
    expect(cast1).not.toBeNull();
    expect(cast1!.primaryElement).toBe('thunder');
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    // 2. 切入第 2 夜（startNight 必须保留整局 5/10 连锁进度！）
    engine.startNight(2, 'thunder_disciple', rng, { openingDrawCount: 8, handLimit: 8 });
    const tPair2 = engine
      .getHand()
      .map((c, idx) => (c.element === 'thunder' ? idx : -1))
      .filter((idx) => idx >= 0)
      .slice(0, 2);
    expect(tPair2).toHaveLength(2);
    const cast2 = engine.cast(tPair2, makeCtx(2), rng);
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

      // ① 显式传 thunderChainsContext: 0（及负数/NaN）时：1 张单甩雷牌受反乱按 -1 减链（3+2-1=4 跳），
      // 连续 3 发 = 12 跳升 1 层余 2，再 2 发 = 10 跳升 2 层，绝不被 0 ?? 压成 1 跳
      expect(engine.cast([0], makeZeroCtx(0), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

      // 第 2 发传 0 -> 累计 8/10（尚未升层）
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(0), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

      // 第 3 发传 1（单怪滞后历史）-> 确定性推导 4 跳，累计 12/10 -> 正式升至 1 层（余 2）
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(1), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

      // 第 4、5 发传 NaN 与 -3 -> 再 +4 +4 = 10/10 -> 稳定升至 2 层，绝无 0→1 断崖反转
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(Number.NaN), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0], makeZeroCtx(-3), rng)).not.toBeNull();
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(2);

      // [P1-1 严审回归] CardEngine 硬顶与 PLAYER_STAT_BOUNDS 对齐：手牌上限 <= 12，摸牌速度 <= 2.0
      const capRng = new SeededRng('cap-engine-p1-1');
      const capDeck: Card[] = Array.from({ length: 24 }, (_, idx) => ({
        id: `cap_${idx}`,
        element: 'frost',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const capEngine = createCardEngine({
        deck: capDeck,
        rng: capRng,
        config: { maxHandSize: 12 },
        wickCatalog: WICKS_BY_ID,
        sectCatalog: SECTS,
        handStatsTable: HAND_BASE_STATS,
      });
      capEngine.setEquippedWicks([
        { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        { id: 'wick_quick_draw', sect: 'thunder', stacks: 0 },
      ]);
      expect(capEngine.getState().maxHandSize).toBe(12);
      const drawCapRes = capEngine.drawCards(15, 12, capRng);
      expect(capEngine.getHand().length).toBe(12);
      expect(drawCapRes.burnedOut.length).toBe(3);
      // drawSpeed=1.60 / 0.75 = 2.133 被封顶在 2.0 -> 0.54s < 1.1s(2.2/2.0) 不得提前摸牌，累计 1.1s 精确摸 1 张
      capEngine.startNight(1, 'lantern_bearer', capRng, { handLimit: 11, openingDrawCount: 0 });
      expect(capEngine.getState().maxHandSize).toBe(12);
      const beforeCapTick = capEngine.tick(1.05, 1.6, 11, capRng);
      expect(beforeCapTick.drawn).toBeUndefined();
      const atCapTick = capEngine.tick(0.06, 1.6, 11, capRng);
      expect(atCapTick.drawn).toBeDefined();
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

      // 重装后打 1 发双张雷牌（不吃单甩 -1 减链：5 跳；若残留 9/10 会直接 14/10 升层，清理后应为 5/10 保持 0 层）
      engine.tick(1.5, 0.01, 8, rng);
      expect(
        engine.cast(
          [0, 1],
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

      // 第 2 发双张雷牌再 +5 跳，从新计数满 10/10 升至 1 层
      engine.tick(1.5, 0.01, 8, rng);
      expect(
        engine.cast(
          [0, 1],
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
      // 1 张单雷散牌含 -1 减链：惊蛰铃(+1) + 2雷(+1) - 单甩(-1) = chainBonus +1（4 跳）；
      // 2 张雷牌不扣链：惊蛰铃(+1) + 2雷(+1) = chainBonus +2（5 跳），2 发即凑齐 10 跳升 1 层
      const cSingle = engine.preview([0], ctx);
      expect(cSingle?.spellModifiers.chainBonus).toBe(1);
      const c1 = engine.cast([0, 1], ctx, rng);
      expect(c1?.spellModifiers.chainBonus).toBe(2);
      expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
      engine.tick(1.5, 0.01, 8, rng);
      expect(engine.cast([0, 1], ctx, rng)).not.toBeNull();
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

    // 5. 直接深验 estimateMidGameStacks：覆盖全部 8 个带 eventHooks 灯芯（影随严禁给 120 虚拟层，红莲含 on_burn(15)+on_cast(48/3=16)=31 层）
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_shadow_follow']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_crimson_lotus']!)).toBe(31);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_gleaner']!)).toBe(15);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_faceless_wick']!)).toBe(10);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_coil_lantern']!)).toBe(10);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_night_walker']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_celadon_glaze']!)).toBe(0);
    expect(estimateMidGameStacks(WICKS_BY_ID['wick_night_peddler']!)).toBe(0);
  });
});

describe('牌面状态机连锁触发边界（Cascading Triggers）', () => {
  it('1. MAX_SPELL_RETRIGGERS 硬上限与 Infinity/NaN extraCasts 防呆：阻止 on_card_scored 叠加连放级联爆炸', () => {
    const cascadeCatalog: Record<string, WickDefinition> = {
      w_retrigger_card_4: {
        id: 'w_retrigger_card_4',
        name: '四重回响',
        sect: 'thunder',
        rarity: 'rare',
        category: 'rule_changer',
        price: 30,
        shortEffect: '计分牌重触发4次',
        description: '',
        flavor: '',
        scoringRules: [{ phase: 'on_card_scored', retriggerCard: 4 }],
      },
      w_card_extra_cast: {
        id: 'w_card_extra_cast',
        name: '连放引子',
        sect: 'misc',
        rarity: 'rare',
        category: 'rule_changer',
        price: 30,
        shortEffect: '每张计分牌连放+3',
        description: '',
        flavor: '',
        scoringRules: [{ phase: 'on_card_scored', extraCasts: 3 }],
      },
      w_inf_extra_cast: {
        id: 'w_inf_extra_cast',
        name: '异常连放',
        sect: 'misc',
        rarity: 'rare',
        category: 'rule_changer',
        price: 30,
        shortEffect: '异常值防呆测试',
        description: '',
        flavor: '',
        scoringRules: [
          { phase: 'on_score', extraCasts: Number.POSITIVE_INFINITY },
          { phase: 'on_score', extraCasts: Number.NaN },
        ],
      },
    };
    const ev = evaluateHand([
      { id: 'c1', element: 'ember', rank: 7, seal: 'none' },
      { id: 'c2', element: 'frost', rank: 7, seal: 'none' },
    ]);
    // 1a. 仅装备异常 Infinity/NaN extraCasts 灯芯时，必须彻底拦截且不发出多余空步
    const resInfOnly = scoreHand(ev, {
      wicks: [{ id: 'w_inf_extra_cast', sect: 'misc', stacks: 0 }],
      wickCatalog: cascadeCatalog,
      heldCards: [],
      rng: new SeededRng('cascade-inf-only'),
    });
    expect(resInfOnly.retriggerCount).toBe(0);
    expect(resInfOnly.extraCasts).toBe(0);
    expect(resInfOnly.steps.some((s) => s.sourceId === 'w_inf_extra_cast')).toBe(false);

    // 1b. 2 张成牌 × (1+4) 触发 × 3 连放 = 30，叠加 Infinity/NaN，必须严格钳位于 MAX_SPELL_RETRIGGERS (6)，
    // 且 w_card_extra_cast 仅在 0->3 与 3->6 两步生效，饱和后不再发出空 ScoreStep
    const res = scoreHand(ev, {
      wicks: [
        { id: 'w_retrigger_card_4', sect: 'thunder', stacks: 0 },
        { id: 'w_card_extra_cast', sect: 'misc', stacks: 0 },
        { id: 'w_inf_extra_cast', sect: 'misc', stacks: 0 },
      ],
      wickCatalog: cascadeCatalog,
      heldCards: [],
      rng: new SeededRng('cascade-max-retriggers'),
    });
    expect(res.retriggerCount).toBe(MAX_SPELL_RETRIGGERS);
    expect(res.extraCasts).toBe(MAX_SPELL_RETRIGGERS);
    expect(res.steps.filter((s) => s.sourceId === 'w_card_extra_cast')).toHaveLength(2);
    expect(res.steps.some((s) => s.sourceId === 'w_inf_extra_cast')).toBe(false);
    expect(Number.isFinite(res.finalScore)).toBe(true);
  });

  it('2. 单牌重触发 × 琉璃碎裂 × 青瓷脆 on_card_shatter 级联：单卡仅碎1次、6张牌库保护仅赔1份墨、Infinity 墨量防呆', () => {
    const forcedRng = makeForcedChanceRng(true);
    const catalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      w_retrigger_3: {
        id: 'w_retrigger_3',
        name: '三重折光',
        sect: 'frost',
        rarity: 'rare',
        category: 'rule_changer',
        price: 28,
        shortEffect: '计分牌重触发3次',
        description: '',
        flavor: '',
        scoringRules: [{ phase: 'on_card_scored', retriggerCard: 3 }],
      },
      w_bad_shatter_ink: {
        id: 'w_bad_shatter_ink',
        name: '破墨测试',
        sect: 'frost',
        rarity: 'common',
        category: 'economy',
        price: 10,
        shortEffect: '异常碎裂返墨防呆',
        description: '',
        flavor: '',
        eventHooks: [
          { event: 'on_card_shatter', effect: 'gain_ink', params: { amount: Number.POSITIVE_INFINITY } },
          { event: 'on_card_shatter', effect: 'gain_ink', params: { amount: Number.NaN } },
        ],
      },
    };

    // 2a. 单张琉璃牌重触发 3 次（计分 4 次），仍仅碎裂 1 次、青瓷脆仅给 +25 墨，Infinity/NaN 钩子绝不污染 inkDropDelta
    const singleGlaze = evaluateHand([{ id: 'g_solo', element: 'frost', rank: 8, seal: 'glaze' }]);
    const resSolo = scoreHand(singleGlaze, {
      wicks: [
        { id: 'w_retrigger_3', sect: 'frost', stacks: 0 },
        { id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 },
        { id: 'w_bad_shatter_ink', sect: 'frost', stacks: 0 },
      ],
      wickCatalog: catalog,
      heldCards: [],
      totalDeckSize: 20,
      rng: forcedRng,
    });
    expect(resSolo.shatteredCardIds).toEqual(['g_solo']);
    expect(resSolo.inkDropDelta).toBe(25);
    expect(Number.isFinite(resSolo.inkDropDelta)).toBe(true);

    // 2b. totalDeckSize = 6 打出 3 张琉璃三条，实时递减保护（6 -> 5 免疫）仅碎第 1 张、仅返 1 份 +25 墨
    const tripsGlaze = evaluateHand([
      { id: 'g1', element: 'frost', rank: 6, seal: 'glaze' },
      { id: 'g2', element: 'ember', rank: 6, seal: 'glaze' },
      { id: 'g3', element: 'shadow', rank: 6, seal: 'glaze' },
    ]);
    const resDeck6 = scoreHand(tripsGlaze, {
      wicks: [{ id: 'wick_celadon_glaze', sect: 'frost', stacks: 0 }],
      wickCatalog: catalog,
      heldCards: [],
      totalDeckSize: 6,
      rng: forcedRng,
    });
    expect(resDeck6.shatteredCardIds).toEqual(['g1']);
    expect(resDeck6.inkDropDelta).toBe(25);
  });

  it('3. 冲刺摸牌 → 满手燃尽 → 墨封反链式自燃 + 红莲叠加 + 空堆零幽灵脉冲级联', () => {
    // 3a. 5 张牌全在手牌（抽牌堆=0、弃牌堆=0）：冲刺触发夜行必须 0 摸牌、0 燃尽、0 幽灵 wickTriggers
    const deck5: Card[] = [
      { id: 'e1', element: 'ember', rank: 1, seal: 'ink_seal' },
      { id: 'f2', element: 'frost', rank: 2, seal: 'none' },
      { id: 't3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 's4', element: 'shadow', rank: 4, seal: 'none' },
      { id: 'e5', element: 'ember', rank: 5, seal: 'none' },
    ];
    const rngEmpty = new SeededRng('dash-empty-piles');
    const emptyEng = createCardEngine({
      deck: deck5,
      rng: rngEmpty,
      config: { maxHandSize: 5 },
      wickCatalog: WICKS_BY_ID,
    });
    emptyEng.setEquippedWicks([
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ]);
    emptyEng.drawCards(5, 5, rngEmpty);
    expect(emptyEng.getDrawPileCount()).toBe(0);
    expect(emptyEng.getDiscardPileCount()).toBe(0);

    const noOpDash = emptyEng.onCombatEvent(
      { type: 'player_dashed', tick: 10, x: 0, y: 0, dirX: 1, dirY: 0 },
      5,
      rngEmpty,
    );
    expect(noOpDash.drawn).toHaveLength(0);
    expect(noOpDash.burnedOut).toHaveLength(0);
    expect(noOpDash.wickTriggers).toEqual([]);
    expect(noOpDash.updatedWickStacks[1]!.stacks).toBe(0);

    // 3b. 满手且全牌带 ink_seal（确保洗牌后 hand[0] 与 hand[1] 必为 ink_seal）：
    // 冲刺 -> 摸 1 张 + 仅燃尽 1 张 hand[0]（墨封不补摸、绝不链式燃尽 hand[1]）+ 红莲精准 +1 层
    const deck7AllInk: Card[] = (
      [
        ...deck5,
        { id: 'f6', element: 'frost', rank: 6, seal: 'ink_seal' },
        { id: 't7', element: 'thunder', rank: 7, seal: 'ink_seal' },
      ] satisfies Card[]
    ).map((c) => ({ ...c, seal: 'ink_seal' as const }));
    const rngBurn = new SeededRng('dash-ink-seal-burn');
    const burnEng = createCardEngine({
      deck: deck7AllInk,
      rng: rngBurn,
      config: { maxHandSize: 5 },
      wickCatalog: WICKS_BY_ID,
    });
    burnEng.setEquippedWicks([
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ]);
    burnEng.drawCards(5, 5, rngBurn);
    const oldestBefore = burnEng.getHand()[0]!;
    const secondBefore = burnEng.getHand()[1]!;
    expect(oldestBefore.seal).toBe('ink_seal');
    expect(secondBefore.seal).toBe('ink_seal');

    const dashBurn = burnEng.onCombatEvent(
      { type: 'player_dashed', tick: 20, x: 0, y: 0, dirX: 1, dirY: 0 },
      5,
      rngBurn,
    );
    expect(dashBurn.drawn).toHaveLength(1);
    expect(dashBurn.burnedOut.map((c) => c.id)).toEqual([oldestBefore.id]);
    expect(burnEng.getHand()).toHaveLength(5);
    expect(burnEng.getHand()[0]!.id).toBe(secondBefore.id); // hand[1] 完好无损成为新 hand[0]，无链式自燃
    expect(dashBurn.updatedWickStacks[1]!.stacks).toBe(1);
    expect(dashBurn.wickTriggers).toEqual([
      { wickId: 'wick_night_walker', trigger: 'on_dash' },
      { wickId: 'wick_crimson_lotus', trigger: 'on_burnout' },
    ]);
  });

  it('4. 单 tick AOE 暴击 15 怪级联门禁 + 双回手灯芯贴近手牌上限时绝不溢出', () => {
    const forcedRng = makeForcedChanceRng(true);
    const multiReturnCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      w_alt_shadow_return: {
        id: 'w_alt_shadow_return',
        name: '副影回灯',
        sect: 'shadow',
        rarity: 'rare',
        category: 'rule_changer',
        price: 26,
        shortEffect: '法术暴击回收影牌',
        description: '',
        flavor: '',
        eventHooks: [
          {
            event: 'on_crit',
            effect: 'return_element_card_to_hand',
            params: { element: 'shadow', chance: 1, spellOnly: true, cooldownSec: 2.5, maxAttemptsPerTick: 1 },
          },
        ],
      },
    };

    const eng = createCardEngine({
      rng: new SeededRng('aoe-crit-cascade'),
      config: { maxHandSize: 4 },
      wickCatalog: multiReturnCatalog,
    });
    eng.setEquippedWicks([
      { id: 'wick_shadow_follow', sect: 'shadow', stacks: 0 },
      { id: 'w_alt_shadow_return', sect: 'shadow', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
    ]);
    // 手牌装 3/4 张（仅剩 1 空位）
    eng.drawCards(3, 4, new SeededRng('aoe-crit-draw'));
    expect(eng.getHand()).toHaveLength(3);

    // 同一 tick=50 连续 15 次法术暴击：
    // - 两个不同 ID 回手灯芯合计至多回收 1 张（补满 4/4 后第 2 枚跳过，绝不突破上限 4）；
    // - 无面灯芯受 maxPerTick=2 限制，本 tick 仅累计 2 次（远未满 12 次，stacks 保持 0）
    let totalReturned = 0;
    for (let hit = 0; hit < 15; hit++) {
      const res = eng.onCombatEvent(
        { type: 'damage_dealt', tick: 50, enemyId: hit + 1, x: 0, y: 0, amount: 120, crit: true, element: 'shadow', isSpell: true },
        4,
        forcedRng,
      );
      totalReturned += res.returnedCardIds.length;
      expect(eng.getHand().length).toBeLessThanOrEqual(4);
      expect(res.burnedOut).toHaveLength(0);
    }
    expect(totalReturned).toBe(1);
    expect(eng.getHand()).toHaveLength(4);
    expect(eng.getEquippedWicks()[2]!.stacks).toBe(0);

    // 再推进 5 个独立 tick 各暴击 2 次（累计 2 + 10 = 12 次）-> 无面灯芯精确在满 12 次时升至 1 层
    for (let t = 51; t <= 55; t++) {
      for (let h = 0; h < 4; h++) {
        eng.onCombatEvent(
          { type: 'damage_dealt', tick: t, enemyId: h + 1, x: 0, y: 0, amount: 120, crit: true, element: 'shadow', isSpell: true },
          4,
          forcedRng,
        );
      }
    }
    expect(eng.getEquippedWicks()[2]!.stacks).toBe(1);
  });

  it('5. onCombatEvent 非暴击/无钩子高频事件零分配快速短路，不克隆 equippedWicks', () => {
    const rng = new SeededRng('fast-path-zero-alloc');
    const eng = createCardEngine({ rng, wickCatalog: WICKS_BY_ID });
    eng.setEquippedWicks([
      { id: 'wick_gleaner', sect: 'misc', stacks: 2 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 1 },
    ]);
    const refBefore = eng.getEquippedWicks();

    const nonCrit = eng.onCombatEvent(
      { type: 'damage_dealt', tick: 1, enemyId: 1, x: 0, y: 0, amount: 12, crit: false, element: 'ember', isSpell: true },
      8,
      rng,
    );
    expect(nonCrit.updatedWickStacks).toBe(refBefore);
    expect(nonCrit.wickTriggers).toEqual([]);
    expect(nonCrit.inkDelta).toBe(0);

    const weaponFired = eng.onCombatEvent(
      { type: 'weapon_fired', tick: 2, weaponId: 'brush_edge', x: 0, y: 0, targetX: 10, targetY: 0 },
      8,
      rng,
    );
    expect(weaponFired.updatedWickStacks).toBe(refBefore);
    expect(weaponFired.drawn).toEqual([]);
  });

  it('6. 天鼓芯重放 × 同元素顺子雷链 +3 × 盘龙电灯跨夜精确余数累计级联', () => {
    const rng = new SeededRng('multi-retrigger-coil-carryover');
    const deck: Card[] = [
      { id: 't3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 't4', element: 'thunder', rank: 4, seal: 'none' },
      { id: 't5', element: 'thunder', rank: 5, seal: 'none' },
      { id: 't6', element: 'thunder', rank: 6, seal: 'none' },
      { id: 't7', element: 'thunder', rank: 7, seal: 'none' },
      { id: 't10', element: 'thunder', rank: 10, seal: 'none' },
    ];
    const eng = createCardEngine({
      deck,
      rng,
      walkerId: 'thunder_disciple',
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const wicks: WickState[] = [
      { id: 'wick_coil_lantern', sect: 'thunder', stacks: 0 },
      { id: 'wick_heaven_drum', sect: 'thunder', stacks: 0 },
    ];
    eng.setEquippedWicks(wicks);
    eng.drawCards(6, 8, rng);

    const hand = eng.getHand();
    const sfIndices = [3, 4, 5, 6, 7].map((r) => hand.findIndex((c) => c.rank === r));

    // 同元素顺子 (chainBonus: +3) + 天鼓芯 (chainBonus: +2, extraCasts: 1) + 2雷 (+1) + 雷公徒 (+2) + 基础 3 = 11 跳/轮；
    // 共 (1 + 1 重放) × 11 = 22 跳 -> 立刻升 2 层，精确保留余数 2 跳
    const cast1 = eng.cast(
      sfIndices,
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
    expect(cast1).not.toBeNull();
    expect(cast1!.handType).toBe('straight_flush');
    expect(cast1!.retriggerCount).toBe(1);
    expect(cast1!.spellModifiers.chainBonus).toBe(6); // 3 (牌型) + 2 (天鼓芯) + 1 (2雷)
    expect(eng.getEquippedWicks()[0]!.stacks).toBe(2);

    // 跨入第 2 夜（保留余数 2 跳）：每次打 2 张雷牌（不吃单甩 -1 减链：3 + 2 雷公徒 + 1 2雷 = 6 跳）
    // 第 1 发：2 + 6 = 8 < 10，仍为 2 层
    eng.startNight(2, 'thunder_disciple', rng, { openingDrawCount: 6 });
    const cast2 = eng.cast(
      [0, 1],
      {
        night: 2,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: eng.getEquippedWicks(),
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      },
      rng,
    );
    expect(cast2).not.toBeNull();
    expect(eng.getEquippedWicks()[0]!.stacks).toBe(2);

    // 冷却结束后打第 2 发双张雷牌（+6 跳 -> 8 + 6 = 14 >= 10 -> 升至 3 层，余 4 跳）
    eng.tick(1.5, 0.01, 8, rng);
    const cast3 = eng.cast(
      [0, 1],
      {
        night: 2,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: eng.getEquippedWicks(),
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      },
      rng,
    );
    expect(cast3).not.toBeNull();
    expect(eng.getEquippedWicks()[0]!.stacks).toBe(3);

    // 严格证伪验证：再打第 3 发双张雷牌（+6 跳）：
    // 若跨夜保留余数 2 -> 当前余 4 + 6 = 10 -> 升至 4 层；若跨夜误清零余数 -> 余 2 + 6 = 8 -> 停在 3 层！
    eng.tick(1.5, 0.01, 8, rng);
    const cast4 = eng.cast(
      [0, 1],
      {
        night: 2,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'thunder_disciple',
        wicks: eng.getEquippedWicks(),
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
        thunderChainsContext: 0,
      },
      rng,
    );
    expect(cast4).not.toBeNull();
    expect(eng.getEquippedWicks()[0]!.stacks).toBe(4);
  });

  it('7. 弃牌触发再触发边界（伴弃墨封 × 双响连放 / 泼墨全收 / 满手容差钳位 / 同tick混燃不重不漏）', () => {
    // 7a. 两对 + 1 张伴随弃置墨封 + 双响（retriggerCount = 1）：
    // 物理只弃置 1 次，墨封只触发 1 次（+35 筹、bonusDrawCount = 1），绝不随法术连放二次触发
    const twoPairPlusInk = evaluateHand([
      { id: 'tp_e4', element: 'ember', rank: 4, seal: 'none' },
      { id: 'tp_f4', element: 'frost', rank: 4, seal: 'none' },
      { id: 'tp_e7', element: 'ember', rank: 7, seal: 'none' },
      { id: 'tp_f7', element: 'frost', rank: 7, seal: 'none' },
      { id: 'tp_ink', element: 'shadow', rank: 2, seal: 'ink_seal' },
    ]);
    const echoRes = scoreHand(twoPairPlusInk, {
      wicks: [{ id: 'wick_double_echo', sect: 'misc', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      maxHandSize: 8,
      rng: new SeededRng('discard-retrigger-once'),
    });
    expect(echoRes.retriggerCount).toBe(1);
    expect(echoRes.inkSealEffects).toHaveLength(1);
    expect(echoRes.bonusDrawCount).toBe(1);
    expect(echoRes.steps.filter((s) => s.sourceId === 'ink_seal')).toHaveLength(1);

    // 7b. 泼墨全收（allCardsScore: true）下所有牌均为成牌，墨封伴随弃置严格 0 触发
    const allScoreEval = evaluateHand(
      [
        { id: 'ai_1', element: 'ember', rank: 9, seal: 'ink_seal' },
        { id: 'ai_2', element: 'frost', rank: 4, seal: 'ink_seal' },
        { id: 'ai_3', element: 'shadow', rank: 2, seal: 'ink_seal' },
      ],
      { allCardsScore: true },
    );
    const allScoreRes = scoreHand(allScoreEval, {
      wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
      wickCatalog: WICKS_BY_ID,
      heldCards: [],
      maxHandSize: 8,
      rng: new SeededRng('all-in-ink-no-discard'),
    });
    expect(allScoreRes.unscoredCardIds).toEqual([]);
    expect(allScoreRes.inkSealEffects).toEqual([]);
    expect(allScoreRes.bonusDrawCount).toBe(0);

    // 7c. 3 张伴随弃置墨封 + 6 张留手牌（maxHandSize = 8 仅余 2 空位）：
    // 3 张均正常给 +35 筹（共 3 步 +105 筹），但 bonusDrawCount 严守剩余容量钳位为 2，
    // 紧接 drawCards(bonusDrawCount) 精确补满至 8 张、burnedOut === []，杜绝“伴弃追摸 -> 溢出燃尽”链式自燃！
    const deck14: Card[] = [
      { id: 'm_hi', element: 'ember', rank: 10, seal: 'none' },
      { id: 'm_ink1', element: 'frost', rank: 1, seal: 'ink_seal' },
      { id: 'm_ink2', element: 'thunder', rank: 3, seal: 'ink_seal' },
      { id: 'm_ink3', element: 'shadow', rank: 5, seal: 'ink_seal' },
      { id: 'm_h1', element: 'ember', rank: 2, seal: 'none' },
      { id: 'm_h2', element: 'frost', rank: 4, seal: 'none' },
      { id: 'm_h3', element: 'thunder', rank: 6, seal: 'none' },
      { id: 'm_h4', element: 'shadow', rank: 8, seal: 'none' },
      { id: 'm_h5', element: 'ember', rank: 9, seal: 'none' },
      { id: 'm_h6', element: 'frost', rank: 7, seal: 'none' },
      { id: 'm_d1', element: 'thunder', rank: 2, seal: 'none' },
      { id: 'm_d2', element: 'shadow', rank: 4, seal: 'none' },
      { id: 'm_d3', element: 'ember', rank: 6, seal: 'none' },
      { id: 'm_d4', element: 'frost', rank: 8, seal: 'none' },
    ];
    const capRng = new SeededRng('triple-ink-cap');
    const capEng = createCardEngine({
      deck: deck14,
      rng: capRng,
      config: { maxHandSize: 8 },
      wickCatalog: WICKS_BY_ID,
    });
    // 先把前 10 张装入暂扩上限，再缩回 base=8（使打 4 张后 heldCards=6，仅留 2 空位）
    capEng.drawCards(10, 10, capRng);
    capEng.drawCards(0, 8, capRng);
    const capHand = capEng.getHand();
    const castIdx = ['m_hi', 'm_ink1', 'm_ink2', 'm_ink3'].map((id) =>
      capHand.findIndex((c) => c.id === id),
    );
    expect(castIdx.every((i) => i >= 0)).toBe(true);
    const capCast = capEng.cast(
      castIdx,
      {
        night: 1,
        inkDrops: 0,
        killsThisRun: 0,
        walkerId: 'lantern_bearer',
        wicks: [],
        manualLevels: createBaseLevels(),
        frozenTargetCount: 0,
      },
      capRng,
    );
    expect(capCast).not.toBeNull();
    expect(capCast!.handType).toBe('high_card');
    expect(capCast!.steps.filter((s) => s.sourceId === 'ink_seal')).toHaveLength(3);
    expect(capCast!.bonusDrawCount).toBe(2);
    expect(capEng.getHand()).toHaveLength(6);

    const followUp = capEng.drawCards(capCast!.bonusDrawCount, 8, capRng);
    expect(followUp.drawn).toHaveLength(2);
    expect(followUp.burnedOut).toEqual([]); // 严格 0 链式自燃！
    expect(capEng.getHand()).toHaveLength(8);

    // 7d. 同 tick 混合燃尽时序：tick() 自然满手燃尽(转发) + player_dashed 夜行燃尽(内置结算+转发去重) -> 红莲精准 +2
    const mixRng = new SeededRng('same-tick-mixed-burn');
    const mixDeck: Card[] = Array.from({ length: 10 }, (_, idx) => ({
      id: `mb_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: ((idx % 10) + 1) as Card['rank'],
      seal: 'ink_seal',
    }));
    const mixEng = createCardEngine({
      deck: mixDeck,
      rng: mixRng,
      config: { maxHandSize: 4 },
      wickCatalog: WICKS_BY_ID,
    });
    mixEng.setEquippedWicks([
      { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
    ]);
    mixEng.drawCards(4, 4, mixRng);

    // tick=100 自然摸牌触发溢出燃尽 -> 模拟 CombatSim 转发 card_burned_out -> 红莲 0 -> 1
    const tRes = mixEng.tick(2.2, 1.0, 4, mixRng);
    expect(tRes.burnedOut).toBeDefined();
    expect(tRes.burnedOut!.seal).toBe('ink_seal');
    const afterTickBurn = mixEng.onCombatEvent(
      { type: 'card_burned_out', tick: 100, card: tRes.burnedOut! },
      4,
      mixRng,
    );
    expect(afterTickBurn.updatedWickStacks[1]!.stacks).toBe(1);

    // 同 tick=100 玩家冲刺触发夜行摸牌再燃尽 -> 内部结算红莲 1 -> 2，随后 CombatSim 二次转发严格去重保持 2
    const dRes = mixEng.onCombatEvent(
      { type: 'player_dashed', tick: 100, x: 0, y: 0, dirX: 1, dirY: 0 },
      4,
      mixRng,
    );
    expect(dRes.burnedOut).toHaveLength(1);
    expect(dRes.updatedWickStacks[1]!.stacks).toBe(2);
    const dedupAfterDash = mixEng.onCombatEvent(
      { type: 'card_burned_out', tick: 100, card: dRes.burnedOut[0]! },
      4,
      mixRng,
    );
    expect(dedupAfterDash.updatedWickStacks[1]!.stacks).toBe(2);
  });

  it('8. 弃牌/燃尽触发再触发防递归守卫（深度封顶 / 小牌库周期锁 / 同tick总配额 / 同步重入锁 / 异常解锁 / 非有限参数）', () => {
    const burnDrawWick: WickDefinition = {
      id: 'w_test_burn_draw',
      name: '测试燃尽追摸灯',
      sect: 'ember',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '燃尽摸1牌',
      description: '测试用：满手燃尽时触发抽 1 张牌，用于检验弃牌再触发防递归边界',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 1 } }],
    };
    const burnInkWick: WickDefinition = {
      id: 'w_test_burn_ink',
      name: '测试燃尽产墨灯',
      sect: 'misc',
      rarity: 'common',
      category: 'economy',
      price: 15,
      shortEffect: '燃尽+5墨',
      description: '测试用：燃尽时产出 5 墨滴',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'gain_ink', params: { amount: 5 } }],
    };
    const infDrawWick: WickDefinition = {
      id: 'w_test_inf_draw',
      name: '测试非有限摸牌灯',
      sect: 'misc',
      rarity: 'common',
      category: 'rule_changer',
      price: 10,
      shortEffect: '非有限数测试',
      description: '测试用：包含 Infinity 与 NaN 的异常摸牌数',
      flavor: '测试',
      eventHooks: [
        { event: 'on_dash', effect: 'draw_cards', params: { count: Number.POSITIVE_INFINITY } },
        { event: 'on_burn', effect: 'draw_cards', params: { count: Number.NaN } },
      ],
    };
    const hugeDrawWick: WickDefinition = {
      id: 'w_test_huge_draw',
      name: '测试超大摸牌灯',
      sect: 'misc',
      rarity: 'common',
      category: 'rule_changer',
      price: 10,
      shortEffect: '超大数钳位测试',
      description: '测试用：count=999 应被钳位至 MAX_HOOK_DRAW_COUNT',
      flavor: '测试',
      eventHooks: [{ event: 'on_dash', effect: 'draw_cards', params: { count: 999 } }],
    };
    const testCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [burnDrawWick.id]: burnDrawWick,
      [burnInkWick.id]: burnInkWick,
      [infDrawWick.id]: infDrawWick,
      [hugeDrawWick.id]: hugeDrawWick,
    };

    // 8a. 满手 on_burn -> draw_cards 连锁深度封顶（MAX_COMBAT_EVENT_CASCADE_DEPTH=3）+ 外部无界转发循环自动收敛
    {
      const rng = new SeededRng('burn-cascade-depth-cap');
      const deck12: Card[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `bc_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck12,
        rng,
        config: { maxHandSize: 2 },
        wickCatalog: testCatalog,
      });
      eng.setEquippedWicks([
        { id: burnDrawWick.id, sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
        { id: burnInkWick.id, sect: 'misc', stacks: 0 },
      ]);
      // 满手 2/2 后自然摸 1 张触发初始燃尽（外部事件入口）
      eng.drawCards(2, 2, rng);
      const firstBurn = eng.drawCards(1, 2, rng).burnedOut[0]!;
      expect(firstBurn).toBeDefined();

      const res = eng.onCombatEvent(
        { type: 'card_burned_out', tick: 50, card: firstBurn },
        2,
        rng,
      );
      expect(res.drawn).toHaveLength(MAX_COMBAT_EVENT_CASCADE_DEPTH);
      expect(res.burnedOut).toHaveLength(MAX_COMBAT_EVENT_CASCADE_DEPTH);
      expect(res.updatedWickStacks[1]!.stacks).toBe(1 + MAX_COMBAT_EVENT_CASCADE_DEPTH);
      expect(res.inkDelta).toBe(5 * (1 + MAX_COMBAT_EVENT_CASCADE_DEPTH));
      const st = eng.getState();
      expect(st.hand).toHaveLength(2);
      expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(12);

      // 模拟无 depth 守卫的外部事件总线把 res.burnedOut 全部往复回灌 -> 内部引用计数全部去重，0 二次摸牌/加层/死循环
      const queue: Card[] = [...res.burnedOut];
      let iterations = 0;
      while (queue.length > 0 && iterations < 50) {
        const nextBurn = queue.shift()!;
        iterations++;
        const fwd = eng.onCombatEvent(
          { type: 'card_burned_out', tick: 50, card: nextBurn },
          2,
          rng,
        );
        expect(fwd.drawn).toEqual([]);
        expect(fwd.burnedOut).toEqual([]);
        expect(fwd.inkDelta).toBe(0);
        queue.push(...fwd.burnedOut);
      }
      expect(iterations).toBe(MAX_COMBAT_EVENT_CASCADE_DEPTH);
      expect(eng.getEquippedWicks()[1]!.stacks).toBe(1 + MAX_COMBAT_EVENT_CASCADE_DEPTH);
    }

    // 8b. 2 张小牌库周期锁：A -> 抽 B 燃 B -> 抽 A 燃 A 时，第 2 次遇到 A 必须由单卡周期锁提前阻断（2 次 < 深度上限 3）
    {
      const rng = new SeededRng('burn-cascade-cycle-lock');
      const tiny2: Card[] = [
        { id: 'cy_A', element: 'ember', rank: 5, seal: 'none' },
        { id: 'cy_B', element: 'frost', rank: 6, seal: 'none' },
      ];
      const eng = createCardEngine({
        deck: tiny2,
        rng,
        config: { maxHandSize: 1 },
        wickCatalog: testCatalog,
      });
      eng.setEquippedWicks([
        { id: burnDrawWick.id, sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      ]);
      eng.drawCards(1, 1, rng);
      const initialBurn = eng.drawCards(1, 1, rng).burnedOut[0]!;
      const initialHandCard = eng.getHand()[0]!;
      expect(initialBurn.id).not.toBe(initialHandCard.id);

      const cycRes = eng.onCombatEvent(
        { type: 'card_burned_out', tick: 60, card: initialBurn },
        1,
        rng,
      );
      // 仅抽 2 次（depth 0 处理 initialBurn、depth 1 处理 initialHandCard，depth 2 再次见到 initialBurn 被周期锁直接截停！）
      expect(cycRes.drawn).toHaveLength(2);
      expect(cycRes.burnedOut.map((c) => c.id)).toEqual([initialHandCard.id, initialBurn.id]);
      expect(cycRes.updatedWickStacks[1]!.stacks).toBe(3);
      const st = eng.getState();
      expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(2);
    }

    // 8c. 同 tick 外部事件循环总配额（MAX_BURN_DRAW_CASCADES_PER_TICK=4）封顶 + 跨 tick 自动重置
    {
      const rng = new SeededRng('burn-cascade-tick-budget');
      const deck20: Card[] = Array.from({ length: 20 }, (_, idx) => ({
        id: `tb_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck20,
        rng,
        config: { maxHandSize: 4 },
        wickCatalog: testCatalog,
      });
      eng.setEquippedWicks([{ id: burnDrawWick.id, sect: 'ember', stacks: 0 }]);
      eng.drawCards(4, 4, rng);

      let totalDrawnOnTick70 = 0;
      for (let k = 0; k < 6; k++) {
        const synthBurn: Card = { id: `ext_burn_${k}`, element: 'ember', rank: 1, seal: 'none' };
        const r = eng.onCombatEvent({ type: 'card_burned_out', tick: 70, card: synthBurn }, 4, rng);
        totalDrawnOnTick70 += r.drawn.length;
        if (k >= 2) {
          expect(r.drawn).toEqual([]);
          expect(r.burnedOut).toEqual([]);
        }
      }
      expect(totalDrawnOnTick70).toBe(MAX_BURN_DRAW_CASCADES_PER_TICK);

      // 切到下一 tick=71，配额清零恢复正常触发
      const nextTickRes = eng.onCombatEvent(
        { type: 'card_burned_out', tick: 71, card: { id: 'ext_burn_next', element: 'frost', rank: 2, seal: 'none' } },
        4,
        rng,
      );
      expect(nextTickRes.drawn).toHaveLength(MAX_COMBAT_EVENT_CASCADE_DEPTH);
    }

    // 8d. 同步调用栈重入守卫（activeEventDepth > 0）防递归与防外层快照覆盖 + 异常后 finally 自动解锁
    {
      const baseRng = new SeededRng('reentry-guard');
      const deck6: Card[] = Array.from({ length: 6 }, (_, idx) => ({
        id: `re_${idx}`,
        element: 'shadow',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck6,
        rng: baseRng,
        config: { maxHandSize: 2 },
        wickCatalog: testCatalog,
      });
      eng.setEquippedWicks([
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      ]);
      // 先放 2 张满手 + 4 张进弃牌堆，使冲刺抽牌必然触发 shuffle（进入自定义 rng.shuffle 回调重入）
      eng.drawCards(2, 2, baseRng);
      // 打空 drawPile 全部进入 discardPile：抽 4 次（每次燃尽 1 张进弃牌堆），此时 drawPile 空、discardPile=4
      eng.drawCards(4, 2, baseRng);
      expect(eng.getDrawPileCount()).toBe(0);
      expect(eng.getDiscardPileCount()).toBe(4);

      let reentryAttempted = false;
      let reentryRes: ReturnType<typeof eng.onCombatEvent> | null = null;
      const reentrantRng: Rng = {
        next: () => baseRng.next(),
        nextInt: (min, max) => baseRng.nextInt(min, max),
        nextFloat: (min, max) => baseRng.nextFloat(min, max),
        chance: (p) => baseRng.chance(p),
        pick: (items) => baseRng.pick(items),
        shuffle: <T>(items: T[]): T[] => {
          if (!reentryAttempted) {
            reentryAttempted = true;
            // 在外层 player_dashed 执行栈尚未退出时同步递归重入 onCombatEvent！
            reentryRes = eng.onCombatEvent(
              {
                type: 'card_burned_out',
                tick: 80,
                card: { id: 'synth_reentrant', element: 'ember', rank: 1, seal: 'none' },
              },
              2,
              baseRng,
            );
          }
          return baseRng.shuffle(items);
        },
        getState: () => baseRng.getState(),
        setState: (s) => baseRng.setState(s),
      };

      const outerDash = eng.onCombatEvent(
        { type: 'player_dashed', tick: 80, x: 0, y: 0, dirX: 1, dirY: 0 },
        2,
        reentrantRng,
      );
      expect(reentryAttempted).toBe(true);
      expect(reentryRes).not.toBeNull();
      expect(reentryRes!.drawn).toEqual([]);
      expect(reentryRes!.burnedOut).toEqual([]);
      expect(reentryRes!.wickTriggers).toEqual([]);
      // 外层冲刺溢出燃尽 1 张正常结算，红莲精准 +1（未被重入加歪或覆盖）
      expect(outerDash.burnedOut).toHaveLength(1);
      expect(outerDash.updatedWickStacks[1]!.stacks).toBe(1);

      // 异常解锁验证：若回调抛错，finally 必须恢复 activeEventDepth=0，后续事件不得永久死锁
      const throwingRng: Rng = {
        ...baseRng,
        next: () => {
          throw new Error('injected_rng_fault');
        },
        nextInt: (min, max) => baseRng.nextInt(min, max),
        nextFloat: (min, max) => baseRng.nextFloat(min, max),
        chance: () => {
          throw new Error('injected_rng_fault');
        },
        pick: (items) => baseRng.pick(items),
        shuffle: () => {
          throw new Error('injected_rng_fault');
        },
        getState: () => baseRng.getState(),
        setState: (s) => baseRng.setState(s),
      };
      // 让 drawPile 为空以触发 shuffle 抛错
      eng.drawCards(eng.getDrawPileCount(), 2, baseRng);
      expect(() =>
        eng.onCombatEvent(
          { type: 'player_dashed', tick: 81, x: 0, y: 0, dirX: 1, dirY: 0 },
          2,
          throwingRng,
        ),
      ).toThrow('injected_rng_fault');

      // 抛错之后下一次正常事件必须仍能正常执行（红莲 1 -> 2）
      const afterFault = eng.onCombatEvent(
        { type: 'card_burned_out', tick: 82, card: { id: 'post_fault', element: 'ember', rank: 1, seal: 'none' } },
        2,
        baseRng,
      );
      expect(afterFault.updatedWickStacks[1]!.stacks).toBe(2);
    }

    // 8e. 非有限参数（Infinity / NaN）不死循环不污染 maxHandSize + 畸形重复/重叠伴弃墨封去重
    {
      const rng = new SeededRng('nonfinite-and-dup-discard');
      const deck12: Card[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `nf_${idx}`,
        element: 'ember',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck12,
        rng,
        config: { maxHandSize: 4 },
        wickCatalog: testCatalog,
      });

      // drawCards / tick 传入 Infinity 与 NaN 不挂死、不污染 maxHandSize
      const infDraw = eng.drawCards(Number.POSITIVE_INFINITY, Number.NaN, rng);
      expect(infDraw.drawn).toEqual([]);
      expect(eng.getState().maxHandSize).toBe(4);
      eng.tick(0.1, 1.0, Number.NaN, rng);
      expect(eng.getState().maxHandSize).toBe(4);

      // 钩子 params.count 为 Infinity / NaN 安全跳过；count=999 钳位至 MAX_HOOK_DRAW_COUNT(8)
      eng.setEquippedWicks([{ id: infDrawWick.id, sect: 'misc', stacks: 0 }]);
      const infHookRes = eng.onCombatEvent(
        { type: 'player_dashed', tick: 90, x: 0, y: 0, dirX: 1, dirY: 0 },
        4,
        rng,
      );
      expect(infHookRes.drawn).toEqual([]);

      eng.setEquippedWicks([{ id: hugeDrawWick.id, sect: 'misc', stacks: 0 }]);
      const hugeHookRes = eng.onCombatEvent(
        { type: 'player_dashed', tick: 91, x: 0, y: 0, dirX: 1, dirY: 0 },
        4,
        rng,
      );
      expect(hugeHookRes.drawn).toHaveLength(MAX_HOOK_DRAW_COUNT);

      // scoreHand 传入 NaN maxHandSize + 畸形重复/重叠 nonScoringCards 墨封牌 -> 严格去重不双触发、bonusDrawCount 有限
      const scoreCard: Card = { id: 'sc_ink', element: 'ember', rank: 9, seal: 'ink_seal' };
      const dupDiscardCard: Card = { id: 'dc_ink', element: 'shadow', rank: 2, seal: 'ink_seal' };
      const baseEval = evaluateHand([scoreCard, dupDiscardCard]);
      const malformedEval = {
        ...baseEval,
        nonScoringCards: [dupDiscardCard, dupDiscardCard, scoreCard],
      };
      const malformedRes = scoreHand(malformedEval, {
        wicks: [],
        wickCatalog: testCatalog,
        heldCards: [],
        maxHandSize: Number.NaN,
        rng: new SeededRng('malformed-discard-dedup'),
      });
      expect(malformedRes.inkSealEffects).toHaveLength(1);
      expect(malformedRes.inkSealEffects[0]!.cardId).toBe('dc_ink');
      expect(Number.isFinite(malformedRes.bonusDrawCount)).toBe(true);
      expect(malformedRes.bonusDrawCount).toBe(1);
      expect(malformedRes.steps.filter((s) => s.sourceId === 'ink_seal')).toHaveLength(1);
    }
  });

  it('9. 抽牌触发抽牌边界（on_draw 深度上限 MAX_DRAW_CASCADE_DEPTH / 同 tick 配额 / 外部转发去重 / 零开销快路径）', () => {
    const drawChainWick: WickDefinition = {
      id: 'w_test_draw_chain',
      name: '测试连抽灯',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌再抽1牌',
      description: '测试用：每次抽牌触发再抽 1 张，用于验证抽牌触发抽牌的深度上限与去重收敛',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 1 } }],
    };
    const drawTestCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [drawChainWick.id]: drawChainWick,
    };

    const rng = new SeededRng('draw-triggers-draw-depth-limit');
    const deck12: Card[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `dd_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: ((idx % 10) + 1) as Card['rank'],
      seal: 'none',
    }));
    const eng = createCardEngine({
      deck: deck12,
      rng,
      config: { maxHandSize: 8 },
      wickCatalog: drawTestCatalog,
    });
    eng.setEquippedWicks([{ id: drawChainWick.id, sect: 'thunder', stacks: 0 }]);

    // 先摸 1 张起手牌（余 7 空位、牌堆余 11 张，确保唯一截停条件是深度上限而非满手/空堆）
    const initialDraw = eng.drawCards(1, 8, rng).drawn[0]!;
    const res = eng.onCombatEvent(
      { type: 'card_drawn', tick: 120, card: initialDraw, handSize: eng.getHand().length },
      8,
      rng,
    );
    expect(res.drawn).toHaveLength(MAX_DRAW_CASCADE_DEPTH);
    expect(res.burnedOut).toEqual([]);
    expect(eng.getHand()).toHaveLength(1 + MAX_DRAW_CASCADE_DEPTH);
    const st = eng.getState();
    expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(12);

    // 模拟无界外部事件总线把本次连抽产出的 card_drawn 全部回灌 -> 内部引用计数精准去重，0 二次连抽
    const fwdQueue: Card[] = [...res.drawn];
    let fwdIterations = 0;
    while (fwdQueue.length > 0 && fwdIterations < 30) {
      const card = fwdQueue.shift()!;
      fwdIterations++;
      const fwdRes = eng.onCombatEvent(
        { type: 'card_drawn', tick: 120, card, handSize: eng.getHand().length },
        8,
        rng,
      );
      expect(fwdRes.drawn).toEqual([]);
      expect(fwdRes.burnedOut).toEqual([]);
      fwdQueue.push(...fwdRes.drawn);
    }
    expect(fwdIterations).toBe(MAX_DRAW_CASCADE_DEPTH);
    expect(eng.getHand()).toHaveLength(1 + MAX_DRAW_CASCADE_DEPTH);

    // 同 tick=120 外部再进新抽牌：受 MAX_DRAW_CASCADES_PER_TICK(4) 约束仅剩 1 次额度，之后同 tick 归零；跨到 tick=121 恢复正常
    const extraSameTick = eng.onCombatEvent(
      {
        type: 'card_drawn',
        tick: 120,
        card: { id: 'ext_draw_1', element: 'ember', rank: 3, seal: 'none' },
        handSize: eng.getHand().length,
      },
      8,
      rng,
    );
    expect(extraSameTick.drawn).toHaveLength(MAX_DRAW_CASCADES_PER_TICK - MAX_DRAW_CASCADE_DEPTH);

    const cappedSameTick = eng.onCombatEvent(
      {
        type: 'card_drawn',
        tick: 120,
        card: { id: 'ext_draw_2', element: 'frost', rank: 4, seal: 'none' },
        handSize: eng.getHand().length,
      },
      8,
      rng,
    );
    expect(cappedSameTick.drawn).toEqual([]);

    const nextTickRes = eng.onCombatEvent(
      {
        type: 'card_drawn',
        tick: 121,
        card: { id: 'ext_draw_next_tick', element: 'thunder', rank: 5, seal: 'none' },
        handSize: eng.getHand().length,
      },
      8,
      rng,
    );
    expect(nextTickRes.drawn).toHaveLength(MAX_DRAW_CASCADE_DEPTH);

    // 换成非 on_draw 灯芯后必须命中零分配快速短路：不仅 0 抽牌，且返回与内部灯芯数组引用严格相同（不触发慢路径 .map 克隆）
    eng.setEquippedWicks([{ id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 }]);
    const wicksBeforeFastPath = eng.getEquippedWicks();
    const fastPathRes = eng.onCombatEvent(
      {
        type: 'card_drawn',
        tick: 122,
        card: { id: 'ext_draw_fastpath', element: 'shadow', rank: 6, seal: 'none' },
        handSize: eng.getHand().length,
      },
      8,
      rng,
    );
    expect(fastPathRes.drawn).toEqual([]);
    expect(fastPathRes.wickTriggers).toEqual([]);
    expect(fastPathRes.updatedWickStacks).toBe(wicksBeforeFastPath);
    expect(eng.getEquippedWicks()).toBe(wicksBeforeFastPath);
  });

  it('10. 审计复现 2.1：双枚同波 on_burn/on_draw 抽牌灯芯不互吞，且空牌堆零摸不误耗配额或锁死 cardId', () => {
    const burnDrawA: WickDefinition = {
      id: 'w_audit_burn_draw_a',
      name: '燃尽抽甲',
      sect: 'ember',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '燃尽抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 1 } }],
    };
    const burnDrawB: WickDefinition = {
      id: 'w_audit_burn_draw_b',
      name: '燃尽抽乙',
      sect: 'ember',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '燃尽抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 1 } }],
    };
    const drawChainA: WickDefinition = {
      id: 'w_audit_draw_a',
      name: '连抽甲',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 1 } }],
    };
    const drawChainB: WickDefinition = {
      id: 'w_audit_draw_b',
      name: '连抽乙',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 1 } }],
    };
    const auditCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [burnDrawA.id]: burnDrawA,
      [burnDrawB.id]: burnDrawB,
      [drawChainA.id]: drawChainA,
      [drawChainB.id]: drawChainB,
    };

    // 10a. 双枚 on_burn 抽牌灯芯对同一张燃尽牌在首波均应各自触发 1 次（手牌未满时不引发次生燃尽，精确共抽 2 张）
    {
      const rng = new SeededRng('audit-2-1-dual-burn-draw');
      const deck10: Card[] = Array.from({ length: 10 }, (_, idx) => ({
        id: `ab_${idx}`,
        element: 'ember',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck10,
        rng,
        config: { maxHandSize: 8 },
        wickCatalog: auditCatalog,
      });
      eng.setEquippedWicks([
        { id: burnDrawA.id, sect: 'ember', stacks: 0 },
        { id: burnDrawB.id, sect: 'ember', stacks: 0 },
      ]);
      const res = eng.onCombatEvent(
        { type: 'card_burned_out', tick: 200, card: { id: 'ext_b0', element: 'ember', rank: 1, seal: 'none' } },
        8,
        rng,
      );
      expect(res.drawn).toHaveLength(2);
      expect(res.wickTriggers.map((t) => t.wickId)).toEqual([burnDrawA.id, burnDrawB.id]);
    }

    // 10b. 双枚 on_draw 抽牌灯芯对同一张抽牌均触发（同 tick 配额=4，槽0与槽1在 depth 0 均触发，绝不因共享 card.id 锁吞掉槽1）
    {
      const rng = new SeededRng('audit-2-1-dual-on-draw');
      const deck12: Card[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `ad_${idx}`,
        element: 'thunder',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck12,
        rng,
        config: { maxHandSize: 8 },
        wickCatalog: auditCatalog,
      });
      eng.setEquippedWicks([
        { id: drawChainA.id, sect: 'thunder', stacks: 0 },
        { id: drawChainB.id, sect: 'thunder', stacks: 0 },
      ]);
      const res = eng.onCombatEvent(
        {
          type: 'card_drawn',
          tick: 210,
          card: { id: 'ext_d0', element: 'thunder', rank: 2, seal: 'none' },
          handSize: 1,
        },
        8,
        rng,
      );
      expect(res.wickTriggers.some((t) => t.wickId === drawChainA.id)).toBe(true);
      expect(res.wickTriggers.some((t) => t.wickId === drawChainB.id)).toBe(true);
      expect(res.drawn).toHaveLength(MAX_DRAW_CASCADES_PER_TICK);
    }

    // 10c. 抽牌堆与弃牌堆皆空时触发 on_burn/on_draw 不得误耗同 tick 配额或锁死 card.id
    {
      const rng = new SeededRng('audit-2-1-empty-pile-budget');
      const deck4: Card[] = Array.from({ length: 4 }, (_, idx) => ({
        id: `ep_${idx}`,
        element: 'frost',
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck4,
        rng,
        config: { maxHandSize: 8 },
        wickCatalog: auditCatalog,
      });
      eng.setEquippedWicks([{ id: drawChainA.id, sect: 'thunder', stacks: 0 }]);
      // 把 4 张全部摸入手牌，使 drawPile=0 & discardPile=0
      eng.drawCards(4, 8, rng);
      expect(eng.getDrawPileCount()).toBe(0);
      expect(eng.getDiscardPileCount()).toBe(0);

      // 空堆时对同一张卡连续发 5 次 card_drawn（超过配额 4），全部 0 摸且绝不耗配额
      for (let k = 0; k < 5; k++) {
        const emptyRes = eng.onCombatEvent(
          { type: 'card_drawn', tick: 220, card: { id: 'reusable_id', element: 'frost', rank: 1, seal: 'none' }, handSize: 4 },
          8,
          rng,
        );
        expect(emptyRes.drawn).toEqual([]);
      }

      // 同 tick=220 打出 2 张牌进入弃牌堆，再以同一 card.id 触发 card_drawn -> 仍可正常触发（配额与周期锁均未被空堆污染）
      const castRes = eng.cast(
        [0, 1],
        {
          night: 1,
          inkDrops: 0,
          killsThisRun: 0,
          walkerId: 'lantern_bearer',
          wicks: eng.getEquippedWicks(),
          manualLevels: createBaseLevels(),
          frozenTargetCount: 0,
        },
        rng,
      );
      expect(castRes).not.toBeNull();
      const afterRefill = eng.onCombatEvent(
        { type: 'card_drawn', tick: 220, card: { id: 'reusable_id', element: 'frost', rank: 1, seal: 'none' }, handSize: 2 },
        8,
        rng,
      );
      expect(afterRefill.drawn).toHaveLength(2);
    }

    // 10d. 满手状态下 on_draw <-> on_burn 双向互触发深度共享封顶（绝不互重置深度造成无限乒乓）
    {
      const rng = new SeededRng('audit-2-1-draw-burn-pingpong');
      const deck16: Card[] = Array.from({ length: 16 }, (_, idx) => ({
        id: `pp_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      const eng = createCardEngine({
        deck: deck16,
        rng,
        config: { maxHandSize: 2 },
        wickCatalog: auditCatalog,
      });
      eng.setEquippedWicks([
        { id: drawChainA.id, sect: 'thunder', stacks: 0 },
        { id: burnDrawA.id, sect: 'ember', stacks: 0 },
      ]);
      // 满手 2/2 后触发 1 次 card_drawn：每层同时产生新抽牌与溢出燃尽，受共享 cascadeDepth 与同 tick 配额严格有界收敛
      eng.drawCards(2, 2, rng);
      const pingPong = eng.onCombatEvent(
        { type: 'card_drawn', tick: 230, card: eng.getHand()[1]!, handSize: 2 },
        2,
        rng,
      );
      expect(pingPong.drawn.length).toBeGreaterThan(0);
      expect(pingPong.drawn.length).toBeLessThanOrEqual(
        MAX_DRAW_CASCADES_PER_TICK + MAX_BURN_DRAW_CASCADES_PER_TICK,
      );
      expect(pingPong.burnedOut).toHaveLength(pingPong.drawn.length);
      const st = eng.getState();
      expect(st.hand).toHaveLength(2);
      expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(16);
    }
  });

  it('11. 连锁触发深度统一限制（player_dashed 批量合流 / 可配置 maxCascadeDepth 硬钳位 / 截断观测字段 / 单事件总抽牌封顶）', () => {
    const draw1Wick: WickDefinition = {
      id: 'w_depth_draw_1',
      name: '深度连抽1',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌再抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 1 } }],
    };
    const draw8Wick: WickDefinition = {
      id: 'w_depth_draw_8',
      name: '深度洪流抽8',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌再抽8',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 8 } }],
    };
    const burn8Wick: WickDefinition = {
      id: 'w_depth_burn_8',
      name: '深度洪流燃8',
      sect: 'ember',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '燃尽再抽8',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 8 } }],
    };
    const dashDrawB: WickDefinition = {
      id: 'w_depth_dash_b',
      name: '冲刺抽乙',
      sect: 'shadow',
      rarity: 'uncommon',
      category: 'rule_changer',
      price: 18,
      shortEffect: '冲刺抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_dash', effect: 'draw_cards', params: { count: 1 } }],
    };
    const depthCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [draw1Wick.id]: draw1Wick,
      [draw8Wick.id]: draw8Wick,
      [burn8Wick.id]: burn8Wick,
      [dashDrawB.id]: dashDrawB,
    };

    const makeDeck = (prefix: string, size: number): Card[] =>
      Array.from({ length: size }, (_, idx) => ({
        id: `${prefix}_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));

    // 11a. 可配置 maxCascadeDepth：0 禁用连锁、1 精准停在深度 1、999/Infinity 硬钳位至 MAX_COMBAT_EVENT_CASCADE_DEPTH(3)
    {
      const rng0 = new SeededRng('depth-cfg-0');
      const eng0 = createCardEngine({
        deck: makeDeck('d0', 12),
        rng: rng0,
        config: { maxHandSize: 8 },
        wickCatalog: depthCatalog,
        maxCascadeDepth: 0,
      });
      eng0.setEquippedWicks([{ id: draw1Wick.id, sect: 'thunder', stacks: 0 }]);
      const first0 = eng0.drawCards(1, 8, rng0).drawn[0]!;
      const res0 = eng0.onCombatEvent(
        { type: 'card_drawn', tick: 300, card: first0, handSize: 1 },
        8,
        rng0,
      );
      expect(res0.drawn).toEqual([]);
      expect(res0.cascadeDepthReached).toBe(0);
      expect(res0.cascadeTruncated).toBe(true);

      const rng1 = new SeededRng('depth-cfg-1');
      const eng1 = createCardEngine({
        deck: makeDeck('d1', 12),
        rng: rng1,
        config: { maxHandSize: 8 },
        wickCatalog: depthCatalog,
        maxCascadeDepth: 1,
      });
      eng1.setEquippedWicks([{ id: draw1Wick.id, sect: 'thunder', stacks: 0 }]);
      const first1 = eng1.drawCards(1, 8, rng1).drawn[0]!;
      const res1 = eng1.onCombatEvent(
        { type: 'card_drawn', tick: 301, card: first1, handSize: 1 },
        8,
        rng1,
      );
      expect(res1.drawn).toHaveLength(1);
      expect(res1.cascadeDepthReached).toBe(1);
      expect(res1.cascadeTruncated).toBe(true);

      const rngHuge = new SeededRng('depth-cfg-huge');
      const engHuge = createCardEngine({
        deck: makeDeck('dh', 20),
        rng: rngHuge,
        config: { maxHandSize: 8 },
        wickCatalog: depthCatalog,
        maxCascadeDepth: 999,
      });
      engHuge.setEquippedWicks([{ id: draw1Wick.id, sect: 'thunder', stacks: 0 }]);
      const firstHuge = engHuge.drawCards(1, 8, rngHuge).drawn[0]!;
      const resHuge = engHuge.onCombatEvent(
        { type: 'card_drawn', tick: 302, card: firstHuge, handSize: 1 },
        8,
        rngHuge,
      );
      expect(resHuge.drawn).toHaveLength(MAX_DRAW_CASCADE_DEPTH);
      expect(resHuge.cascadeDepthReached).toBe(MAX_DRAW_CASCADE_DEPTH);
      expect(resHuge.cascadeTruncated).toBe(true);
    }

    // 11b. player_dashed 双枚 on_dash 抽牌灯芯先全部执行 on_dash，再合流进入单次深度受限连锁（绝不每槽重置深度或交错触发）
    {
      const rng = new SeededRng('dash-batch-single-cascade');
      const eng = createCardEngine({
        deck: makeDeck('db', 16),
        rng,
        config: { maxHandSize: 8 },
        wickCatalog: depthCatalog,
        maxCascadeDepth: 1,
      });
      eng.setEquippedWicks([
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: dashDrawB.id, sect: 'shadow', stacks: 0 },
        { id: draw1Wick.id, sect: 'thunder', stacks: 0 },
      ]);
      const dashRes = eng.onCombatEvent(
        { type: 'player_dashed', tick: 310, x: 0, y: 0, dirX: 1, dirY: 0 },
        8,
        rng,
      );
      // 必须先完成两枚 on_dash 触发，再统一进入 on_draw 连锁（wickTriggers 前两条皆为 on_dash，而非 on_dash/passive 交替）
      expect(dashRes.wickTriggers.slice(0, 2).map((t) => t.trigger)).toEqual(['on_dash', 'on_dash']);
      // 2 张冲刺抽牌在 depth=0 各自触发 1 次 on_draw -> 共 2+2=4 张，depth=1 立即截停（不会重启深度）
      expect(dashRes.drawn).toHaveLength(4);
      expect(dashRes.cascadeDepthReached).toBe(1);
      expect(dashRes.cascadeTruncated).toBe(true);
    }

    // 11c. 单事件连锁总抽牌硬上限 MAX_CASCADE_CARDS_PER_EVENT(16)：双洪流灯芯（count=8）满手互触发也不得单 tick 爆抽 64 张
    {
      const rng = new SeededRng('cascade-card-flood-cap');
      const eng = createCardEngine({
        deck: makeDeck('cf', 24),
        rng,
        config: { maxHandSize: 2 },
        wickCatalog: depthCatalog,
      });
      eng.setEquippedWicks([
        { id: draw8Wick.id, sect: 'thunder', stacks: 0 },
        { id: burn8Wick.id, sect: 'ember', stacks: 0 },
      ]);
      eng.drawCards(2, 2, rng);
      const floodRes = eng.onCombatEvent(
        { type: 'card_drawn', tick: 320, card: eng.getHand()[1]!, handSize: 2 },
        2,
        rng,
      );
      expect(floodRes.drawn.length).toBeGreaterThan(0);
      expect(floodRes.drawn.length).toBeLessThanOrEqual(MAX_CASCADE_CARDS_PER_EVENT);
      expect(floodRes.cascadeTruncated).toBe(true);
      const st = eng.getState();
      expect(st.hand).toHaveLength(2);
      expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(24);
    }
  });

  it('12. 审校边界 2.4：tick() 上限收缩多燃尽与大 dt 多摸牌无损透传 burnedOutCards / drawnCards，防止上游漏发连锁触发', () => {
    const rng = new SeededRng('tick-multi-burn-and-draw-cascade');
    const deck16: Card[] = Array.from({ length: 16 }, (_, idx) => ({
      id: `tm_${idx}`,
      element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
      rank: ((idx % 10) + 1) as Card['rank'],
      seal: idx === 0 ? 'ink_seal' : 'none',
    }));
    const onDrawStackWick: WickDefinition = {
      id: 'w_tick_draw_stack',
      name: '摸牌叠层灯',
      sect: 'thunder',
      rarity: 'common',
      category: 'scaling',
      price: 15,
      shortEffect: '每次抽牌+1层',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'gain_stack', params: { stacks: 1 } }],
    };
    const eng = createCardEngine({
      deck: deck16,
      rng,
      config: { maxHandSize: 8 },
      wickCatalog: { ...WICKS_BY_ID, [onDrawStackWick.id]: onDrawStackWick },
    });
    eng.setEquippedWicks([
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      { id: onDrawStackWick.id, sect: 'thunder', stacks: 0 },
    ]);

    // 1. 闲置帧零分配（0 摸 0 燃时 drawnCards / burnedOutCards 均为 undefined）
    const idleTick = eng.tick(0.1, 1.0, 8, rng);
    expect(idleTick.drawn).toBeUndefined();
    expect(idleTick.drawnCards).toBeUndefined();
    expect(idleTick.burnedOut).toBeUndefined();
    expect(idleTick.burnedOutCards).toBeUndefined();

    // 2. 先在有效上限 9 下摸满 9 张，随后将基础上限缩至 5（有效上限 6）并推进 1 次自然摸牌 -> FIFO 连续燃尽 4 张最旧牌！
    eng.drawCards(9, 8, rng);
    const oldestFourIds = eng.getHand().slice(0, 4).map((c) => c.id);
    const shrinkTick = eng.tick(2.2, 1.0, 5, rng);
    expect(shrinkTick.drawnCards).toHaveLength(1);
    expect(shrinkTick.drawn).toEqual(shrinkTick.drawnCards![0]);
    expect(shrinkTick.burnedOutCards?.map((c) => c.id)).toEqual(oldestFourIds);
    expect(shrinkTick.burnedOut?.id).toBe(oldestFourIds[3]);
    expect(eng.getHand()).toHaveLength(6);

    // 逐张转发 burnedOutCards 后，红莲精准累加 +4 层（旧版只返最后 1 张会丢 3 层！）
    for (const burnedCard of shrinkTick.burnedOutCards!) {
      eng.onCombatEvent({ type: 'card_burned_out', tick: 400, card: burnedCard }, 5, rng);
    }
    expect(eng.getEquippedWicks()[1]!.stacks).toBe(4);

    // 3. 大 dt 触发单 tick 连摸 2 张：drawnCards 完整保留 2 张，逐张转发 on_draw 使摸牌叠层灯精准 +2 层
    eng.startNight(2, 'lantern_bearer', rng, { handLimit: 8, openingDrawCount: 0 });
    const multiDrawTick = eng.tick(4.5, 1.0, 8, rng);
    expect(multiDrawTick.drawnCards).toHaveLength(2);
    expect(multiDrawTick.drawn?.id).toBe(multiDrawTick.drawnCards![1]!.id);
    for (const drawnCard of multiDrawTick.drawnCards!) {
      eng.onCombatEvent(
        { type: 'card_drawn', tick: 410, card: drawnCard, handSize: eng.getHand().length },
        8,
        rng,
      );
    }
    expect(eng.getEquippedWicks()[2]!.stacks).toBe(2);
  });

  it('13. 极小牌库单卡周期锁截断观测与非有限 event.tick（NaN/Infinity）连锁配额/去重防穿防', () => {
    const cycleBurnDrawWick: WickDefinition = {
      id: 'w_cycle_burn_draw',
      name: '小牌库燃尽抽1',
      sect: 'ember',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '燃尽抽1',
      description: '测试用：燃尽抽 1 张，用于验证极小牌库单卡周期锁截断观测与非有限 tick 防穿防',
      flavor: '测试',
      eventHooks: [{ event: 'on_burn', effect: 'draw_cards', params: { count: 1 } }],
    };
    const cycleDrawWick: WickDefinition = {
      id: 'w_cycle_draw_1',
      name: '小牌库抽牌抽1',
      sect: 'thunder',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '抽牌抽1',
      description: '测试用',
      flavor: '测试',
      eventHooks: [{ event: 'on_draw', effect: 'draw_cards', params: { count: 1 } }],
    };
    const cycleCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [cycleBurnDrawWick.id]: cycleBurnDrawWick,
      [cycleDrawWick.id]: cycleDrawWick,
    };

    const makeTinyDeck = (prefix: string, size: number): Card[] =>
      Array.from({ length: size }, (_, idx) => ({
        id: `${prefix}_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));

    // 13a. 2 张极小牌库（handLimit=1）：on_dash 抽 1 燃 1 后，on_burn 在 depth=0/1 各轮转 1 次即撞单卡周期锁（未到 depth=3），必须准确报告 cascadeTruncated=true；空堆自然耗尽不得误报截断
    {
      const rng = new SeededRng('tiny-deck-cycle-lock-truncated');
      const eng = createCardEngine({
        deck: makeTinyDeck('cy', 2),
        rng,
        config: { maxHandSize: 1 },
        wickCatalog: cycleCatalog,
        maxCascadeDepth: 3,
      });
      eng.setEquippedWicks([
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: cycleBurnDrawWick.id, sect: 'ember', stacks: 0 },
      ]);
      // 起手 1 张满手，抽牌堆余 1 张
      eng.drawCards(1, 1, rng);
      const dashRes = eng.onCombatEvent(
        { type: 'player_dashed', tick: 500, x: 0, y: 0, dirX: 1, dirY: 0 },
        1,
        rng,
      );
      // 1 次冲刺抽 + 2 次 on_burn 轮转（depth 0->1->2），depth=2 撞周期锁截停（早于 maxCascadeDepth=3）
      expect(dashRes.drawn).toHaveLength(3);
      expect(dashRes.burnedOut).toHaveLength(3);
      expect(dashRes.cascadeDepthReached).toBe(2);
      expect(dashRes.cascadeTruncated).toBe(true);
      const st = eng.getState();
      expect(st.hand).toHaveLength(1);
      expect(st.drawPile.length + st.hand.length + st.discardPile.length).toBe(2);

      // on_draw 对称校验：2 张极小牌库（handLimit=1）由 card_drawn 触发 2 轮轮转即撞 drawCascadeCardIdsThisTick 周期锁 -> cascadeTruncated=true
      const rngDrawCycle = new SeededRng('tiny-deck-draw-cycle-lock-truncated');
      const engDrawCycle = createCardEngine({
        deck: makeTinyDeck('dc', 2),
        rng: rngDrawCycle,
        config: { maxHandSize: 1 },
        wickCatalog: cycleCatalog,
        maxCascadeDepth: 3,
      });
      engDrawCycle.setEquippedWicks([{ id: cycleDrawWick.id, sect: 'thunder', stacks: 0 }]);
      const firstDrawCard = engDrawCycle.drawCards(1, 1, rngDrawCycle).drawn[0]!;
      const drawCycleRes = engDrawCycle.onCombatEvent(
        { type: 'card_drawn', tick: 500, card: firstDrawCard, handSize: 1 },
        1,
        rngDrawCycle,
      );
      expect(drawCycleRes.drawn).toHaveLength(2);
      expect(drawCycleRes.cascadeDepthReached).toBe(2);
      expect(drawCycleRes.cascadeTruncated).toBe(true);

      // 空堆自然耗尽（全部牌都在手牌、draw+discard=0）不得误报 cascadeTruncated=true
      const rngEmpty = new SeededRng('empty-pile-not-truncated');
      const engEmpty = createCardEngine({
        deck: makeTinyDeck('em', 2),
        rng: rngEmpty,
        config: { maxHandSize: 2 },
        wickCatalog: cycleCatalog,
      });
      engEmpty.setEquippedWicks([{ id: cycleBurnDrawWick.id, sect: 'ember', stacks: 0 }]);
      engEmpty.drawCards(2, 2, rngEmpty);
      const emptyRes = engEmpty.onCombatEvent(
        { type: 'card_burned_out', tick: 501, card: { id: 'ext_empty', element: 'ember', rank: 1, seal: 'none' } },
        2,
        rngEmpty,
      );
      expect(emptyRes.drawn).toEqual([]);
      expect(emptyRes.cascadeTruncated).toBe(false);
    }

    // 13b. 非有限 event.tick（NaN / Infinity）不得击穿单卡周期锁、内部去重表、同 tick 连锁配额与暴击 maxPerTick，且切回正常 tick 后自动恢复
    {
      const rng = new SeededRng('nonfinite-tick-cascade-guards');
      const eng = createCardEngine({
        deck: makeTinyDeck('nt', 2),
        rng,
        config: { maxHandSize: 1 },
        wickCatalog: cycleCatalog,
        maxCascadeDepth: 3,
      });
      eng.setEquippedWicks([
        { id: 'wick_night_walker', sect: 'shadow', stacks: 0 },
        { id: cycleBurnDrawWick.id, sect: 'ember', stacks: 0 },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 },
      ]);
      eng.drawCards(1, 1, rng);

      // (i) tick=NaN：绝不可每波重置周期锁导致越过 depth=2 继续抽到 depth=3
      const nanDash = eng.onCombatEvent(
        { type: 'player_dashed', tick: Number.NaN, x: 0, y: 0, dirX: 1, dirY: 0 },
        1,
        rng,
      );
      expect(nanDash.drawn).toHaveLength(3);
      expect(nanDash.cascadeDepthReached).toBe(2);
      expect(nanDash.cascadeTruncated).toBe(true);
      expect(nanDash.updatedWickStacks[2]!.stacks).toBe(3);

      // 外部以同样 tick=NaN 回灌本次 burnedOut：必须命中内部引用计数去重，0 二次抽牌、红莲不双计
      for (const burned of nanDash.burnedOut) {
        const dupRes = eng.onCombatEvent(
          { type: 'card_burned_out', tick: Number.NaN, card: burned },
          1,
          rng,
        );
        expect(dupRes.drawn).toEqual([]);
        expect(dupRes.burnedOut).toEqual([]);
        expect(dupRes.wickTriggers).toEqual([]);
      }
      expect(eng.getEquippedWicks()[2]!.stacks).toBe(3);

      // (ii) tick=Infinity 的 on_draw 连续外部触发受 MAX_DRAW_CASCADES_PER_TICK(4) 严格封顶，切回有限 tick=502 恢复
      const rngInf = new SeededRng('inf-tick-draw-quota');
      const engInf = createCardEngine({
        deck: makeTinyDeck('ni', 16),
        rng: rngInf,
        config: { maxHandSize: 8 },
        wickCatalog: cycleCatalog,
        maxCascadeDepth: 1,
      });
      engInf.setEquippedWicks([{ id: cycleDrawWick.id, sect: 'thunder', stacks: 0 }]);
      let infTotalDrawn = 0;
      for (let k = 0; k < 6; k++) {
        const resInf = engInf.onCombatEvent(
          {
            type: 'card_drawn',
            tick: Number.POSITIVE_INFINITY,
            card: { id: `inf_ext_${k}`, element: 'thunder', rank: 1, seal: 'none' },
            handSize: 1,
          },
          8,
          rngInf,
        );
        infTotalDrawn += resInf.drawn.length;
      }
      expect(infTotalDrawn).toBe(MAX_DRAW_CASCADES_PER_TICK);
      const recoverFinite = engInf.onCombatEvent(
        {
          type: 'card_drawn',
          tick: 502,
          card: { id: 'finite_recover', element: 'thunder', rank: 2, seal: 'none' },
          handSize: 1,
        },
        8,
        rngInf,
      );
      expect(recoverFinite.drawn).toHaveLength(1);

      // (iii) tick=NaN 的高频法术暴击仍受 wick_faceless_wick maxPerTick(2) 约束（24 连击仅计 2 次，不得绕过刷出 +2 层）
      const rngCrit = new SeededRng('nan-tick-crit-max-per-tick');
      const engCrit = createCardEngine({
        deck: makeTinyDeck('nc', 8),
        rng: rngCrit,
        config: { maxHandSize: 8 },
        wickCatalog: cycleCatalog,
      });
      engCrit.setEquippedWicks([{ id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 }]);
      for (let k = 0; k < 24; k++) {
        engCrit.onCombatEvent(
          {
            type: 'damage_dealt',
            tick: Number.NaN,
            enemyId: k + 1,
            x: 0,
            y: 0,
            amount: 50,
            crit: true,
            element: 'shadow',
            isSpell: true,
          },
          8,
          rngCrit,
        );
      }
      expect(engCrit.getEquippedWicks()[0]!.stacks).toBe(0);
    }
  });

  it('14. on_crit 暴击级联边界：单灯芯双回手钩子独立冷却/配额与卸载清理 + 非有限参数（Infinity冷却/NaN配额/NaN概率）防死锁与防穿防', () => {
    const forcedRng = makeForcedChanceRng(true);
    const dualReturnWick: WickDefinition = {
      id: 'w_dual_crit_return',
      name: '双影霜回灯',
      sect: 'shadow',
      rarity: 'legendary',
      category: 'rule_changer',
      price: 36,
      shortEffect: '暴击回影+回霜',
      description: '测试用：单灯芯挂两个 on_crit 回手钩子，验证 cdKey 按钩子序号隔离与卸载清理',
      flavor: '测试',
      eventHooks: [
        {
          event: 'on_crit',
          effect: 'return_element_card_to_hand',
          params: { element: 'shadow', chance: 1, spellOnly: true, cooldownSec: 2.5, maxAttemptsPerTick: 1 },
        },
        {
          event: 'on_crit',
          effect: 'return_element_card_to_hand',
          params: { element: 'frost', chance: 1, spellOnly: true, cooldownSec: 2.5, maxAttemptsPerTick: 1 },
        },
      ],
    };
    const infCooldownWick: WickDefinition = {
      id: 'w_crit_inf_cd',
      name: '无穷冷却回手灯',
      sect: 'shadow',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '测试无穷冷却',
      description: '测试用',
      flavor: '测试',
      eventHooks: [
        {
          event: 'on_crit',
          effect: 'return_element_card_to_hand',
          params: { element: 'shadow', chance: 1, spellOnly: true, cooldownSec: Number.POSITIVE_INFINITY, maxAttemptsPerTick: 1 },
        },
      ],
    };
    const nanGateWick: WickDefinition = {
      id: 'w_crit_nan_gate',
      name: 'NaN配额回手灯',
      sect: 'shadow',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '测试NaN配额',
      description: '测试用',
      flavor: '测试',
      eventHooks: [
        {
          event: 'on_crit',
          effect: 'return_element_card_to_hand',
          params: { element: 'shadow', chance: 1, spellOnly: true, cooldownSec: 0, maxAttemptsPerTick: Number.NaN },
        },
      ],
    };
    const nanStackGateWick: WickDefinition = {
      id: 'w_crit_nan_stack_gate',
      name: 'NaN叠层限流灯',
      sect: 'shadow',
      rarity: 'rare',
      category: 'scaling',
      price: 20,
      shortEffect: '测试NaN叠层限流',
      description: '测试用',
      flavor: '测试',
      eventHooks: [
        {
          event: 'on_crit',
          effect: 'gain_stack_every_n',
          params: { every: 2, stacks: 1, spellOnly: true, maxPerTick: Number.NaN },
        },
      ],
    };
    const nanChanceWick: WickDefinition = {
      id: 'w_crit_nan_chance',
      name: 'NaN概率回手灯',
      sect: 'shadow',
      rarity: 'rare',
      category: 'rule_changer',
      price: 20,
      shortEffect: '测试NaN概率',
      description: '测试用',
      flavor: '测试',
      eventHooks: [
        {
          event: 'on_crit',
          effect: 'return_element_card_to_hand',
          params: { element: 'shadow', chance: Number.NaN, spellOnly: true, cooldownSec: 0, maxAttemptsPerTick: 1 },
        },
      ],
    };
    const critCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [dualReturnWick.id]: dualReturnWick,
      [infCooldownWick.id]: infCooldownWick,
      [nanGateWick.id]: nanGateWick,
      [nanStackGateWick.id]: nanStackGateWick,
      [nanChanceWick.id]: nanChanceWick,
    };

    const makeElementDeck = (prefix: string): Card[] => [
      { id: `${prefix}_e1`, element: 'ember', rank: 1, seal: 'none' },
      { id: `${prefix}_e2`, element: 'ember', rank: 2, seal: 'none' },
      { id: `${prefix}_s1`, element: 'shadow', rank: 3, seal: 'none' },
      { id: `${prefix}_s2`, element: 'shadow', rank: 4, seal: 'none' },
      { id: `${prefix}_s3`, element: 'shadow', rank: 5, seal: 'none' },
      { id: `${prefix}_s4`, element: 'shadow', rank: 6, seal: 'none' },
      { id: `${prefix}_f1`, element: 'frost', rank: 7, seal: 'none' },
      { id: `${prefix}_f2`, element: 'frost', rank: 8, seal: 'none' },
      { id: `${prefix}_f3`, element: 'frost', rank: 9, seal: 'none' },
      { id: `${prefix}_f4`, element: 'frost', rank: 10, seal: 'none' },
    ];

    // 14a. 单灯芯双 on_crit 回手钩子（hIdx=0 影 + hIdx=1 霜）：首暴击双钩子互不饿死各自捞 1 张，同 tick / 冷却内拦截，卸载重装双键清空立即可再触发
    {
      const rng = new SeededRng('dual-crit-return-hook-isolation');
      const eng = createCardEngine({
        deck: makeElementDeck('dr'),
        rng,
        config: { maxHandSize: 8 },
        wickCatalog: critCatalog,
      });
      eng.setEquippedWicks([{ id: dualReturnWick.id, sect: 'shadow', stacks: 0 }]);

      const firstCrit = eng.onCombatEvent(
        { type: 'damage_dealt', tick: 600, enemyId: 1, x: 0, y: 0, amount: 80, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(firstCrit.returnedCardIds).toHaveLength(2);
      const returnedElements = eng
        .getHand()
        .filter((c) => firstCrit.returnedCardIds.includes(c.id))
        .map((c) => c.element);
      expect(returnedElements).toEqual(['shadow', 'frost']);

      // 同 tick 二次暴击 + 冷却未满（仅推进 1.0s < 2.5s）均拦截
      const sameTickSecond = eng.onCombatEvent(
        { type: 'damage_dealt', tick: 600, enemyId: 2, x: 0, y: 0, amount: 80, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(sameTickSecond.returnedCardIds).toEqual([]);

      eng.tick(1.0, 0.001, 8, rng);
      const midCooldown = eng.onCombatEvent(
        { type: 'damage_dealt', tick: 601, enemyId: 3, x: 0, y: 0, amount: 80, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(midCooldown.returnedCardIds).toEqual([]);

      // 卸载再重装必须清空 #0 与 #1 两个钩子的冷却/配额键，立刻可再次双捞 2 张
      eng.setEquippedWicks([]);
      eng.setEquippedWicks([{ id: dualReturnWick.id, sect: 'shadow', stacks: 0 }]);
      const afterReequip = eng.onCombatEvent(
        { type: 'damage_dealt', tick: 602, enemyId: 4, x: 0, y: 0, amount: 80, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(afterReequip.returnedCardIds).toHaveLength(2);
    }

    // 14b. 非有限 on_crit 参数防死锁与防穿防（Infinity 冷却有界可恢复 / NaN 配额闭环 fail-closed=1 / NaN 概率不误触发）
    {
      // (i) cooldownSec = Infinity：触发 1 次后受 MAX_HOOK_COOLDOWN_SEC(60s) 有限冷却约束，10s 内拦截，60s 后正常解锁而非永久死锁
      const rngInfCd = new SeededRng('crit-inf-cd-recover');
      const engInfCd = createCardEngine({
        deck: makeElementDeck('ic'),
        rng: rngInfCd,
        config: { maxHandSize: 8 },
        wickCatalog: critCatalog,
      });
      engInfCd.setEquippedWicks([{ id: infCooldownWick.id, sect: 'shadow', stacks: 0 }]);
      const hit1 = engInfCd.onCombatEvent(
        { type: 'damage_dealt', tick: 610, enemyId: 1, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(hit1.returnedCardIds).toHaveLength(1);
      engInfCd.tick(10, 0.0001, 8, rngInfCd);
      const hitDuringCd = engInfCd.onCombatEvent(
        { type: 'damage_dealt', tick: 611, enemyId: 2, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(hitDuringCd.returnedCardIds).toEqual([]);
      engInfCd.tick(55, 0.0001, 8, rngInfCd);
      const hitAfterRecover = engInfCd.onCombatEvent(
        { type: 'damage_dealt', tick: 612, enemyId: 3, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(hitAfterRecover.returnedCardIds).toHaveLength(1);

      // (ii) maxAttemptsPerTick = NaN：同 tick 10 连 AOE 暴击必须闭环 fail-closed 压到至多 1 次，绝不放空门禁连捞 4 张
      const rngNanGate = new SeededRng('crit-nan-attempts-gate');
      const engNanGate = createCardEngine({
        deck: makeElementDeck('ng'),
        rng: rngNanGate,
        config: { maxHandSize: 8 },
        wickCatalog: critCatalog,
      });
      engNanGate.setEquippedWicks([{ id: nanGateWick.id, sect: 'shadow', stacks: 0 }]);
      let nanGateReturned = 0;
      for (let k = 0; k < 10; k++) {
        const res = engNanGate.onCombatEvent(
          { type: 'damage_dealt', tick: 620, enemyId: k + 1, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
          8,
          forcedRng,
        );
        nanGateReturned += res.returnedCardIds.length;
      }
      expect(nanGateReturned).toBe(1);

      // (iii) gain_stack_every_n 的 maxPerTick = NaN：同 tick 10 连暴击必须闭环 fail-closed 仅计 1 次（every=2 -> 0 层，绝不刷出 5 层）
      const rngNanStack = new SeededRng('crit-nan-stack-gate');
      const engNanStack = createCardEngine({
        deck: makeElementDeck('ns'),
        rng: rngNanStack,
        config: { maxHandSize: 8 },
        wickCatalog: critCatalog,
      });
      engNanStack.setEquippedWicks([{ id: nanStackGateWick.id, sect: 'shadow', stacks: 0 }]);
      for (let k = 0; k < 10; k++) {
        engNanStack.onCombatEvent(
          { type: 'damage_dealt', tick: 621, enemyId: k + 1, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
          8,
          forcedRng,
        );
      }
      expect(engNanStack.getEquippedWicks()[0]!.stacks).toBe(0);

      // (iv) chance = NaN：即使在必中桩 RNG 下也必须直接跳过，0 回手 0 触发
      const rngNanChance = new SeededRng('crit-nan-chance-skip');
      const engNanChance = createCardEngine({
        deck: makeElementDeck('nc2'),
        rng: rngNanChance,
        config: { maxHandSize: 8 },
        wickCatalog: critCatalog,
      });
      engNanChance.setEquippedWicks([{ id: nanChanceWick.id, sect: 'shadow', stacks: 0 }]);
      const nanChanceRes = engNanChance.onCombatEvent(
        { type: 'damage_dealt', tick: 622, enemyId: 1, x: 0, y: 0, amount: 50, crit: true, element: 'shadow', isSpell: true },
        8,
        forcedRng,
      );
      expect(nanChanceRes.returnedCardIds).toEqual([]);
      expect(nanChanceRes.wickTriggers).toEqual([]);
    }
  });

  it('15. 计分重触发级联边界：on_card_scored × spellModifier 复乘封顶与饱和步去重 + 非有限 stacks/规则/倍率防毒化', () => {
    const retrigger8Wick: WickDefinition = {
      id: 'w_score_retrigger_8',
      name: '八重回响灯',
      sect: 'misc',
      rarity: 'legendary',
      category: 'rule_changer',
      price: 40,
      shortEffect: '成牌重触发8次',
      description: '测试用',
      flavor: '测试',
      scoringRules: [{ phase: 'on_card_scored', retriggerCard: 8 }],
    };
    const modCascadeWick: WickDefinition = {
      id: 'w_score_mod_cascade',
      name: '逐牌场域复乘灯',
      sect: 'frost',
      rarity: 'legendary',
      category: 'conditional',
      price: 40,
      shortEffect: '逐牌叠场域修正',
      description: '测试用',
      flavor: '测试',
      scoringRules: [
        {
          phase: 'on_card_scored',
          spellModifier: {
            aoeRadiusMult: 1.5,
            frozenTargetDamageMult: 1.5,
            chainBonus: 3,
            lifestealBonus: 0.2,
          },
        },
      ],
    };
    const poisonWick: WickDefinition = {
      id: 'w_score_nan_poison',
      name: '畸形参数毒化灯',
      sect: 'misc',
      rarity: 'common',
      category: 'conditional',
      price: 10,
      shortEffect: '测试非有限防毒化',
      description: '测试用',
      flavor: '测试',
      scoringRules: [
        {
          phase: 'on_score',
          addChips: Number.NaN,
          addMult: Number.POSITIVE_INFINITY,
          mulMult: Number.NaN,
          spellModifier: {
            aoeRadiusMult: Number.NaN,
            frozenTargetDamageMult: -2,
            chainBonus: Number.POSITIVE_INFINITY,
            lifestealBonus: Number.NaN,
            critChanceBonus: Number.NEGATIVE_INFINITY,
            burnDurationBonus: Number.NaN,
            chipsPerChain: Number.POSITIVE_INFINITY,
          },
        },
        {
          phase: 'on_score',
          mulMult: 0,
        },
      ],
    };
    const scoringCatalog: Record<string, WickDefinition> = {
      ...WICKS_BY_ID,
      [retrigger8Wick.id]: retrigger8Wick,
      [modCascadeWick.id]: modCascadeWick,
      [poisonWick.id]: poisonWick,
    };

    // 15a. 5 张同元素 × (1 + MAX_CARD_RETRIGGERS=8) = 45 次逐牌触发：spellModifiers 严格受安全上限封顶，且饱和后不刷多余空步骤
    const flush5 = evaluateHand([
      { id: 'sc_f1', element: 'frost', rank: 1, seal: 'none' },
      { id: 'sc_f2', element: 'frost', rank: 3, seal: 'none' },
      { id: 'sc_f3', element: 'frost', rank: 5, seal: 'none' },
      { id: 'sc_f4', element: 'frost', rank: 7, seal: 'none' },
      { id: 'sc_f5', element: 'frost', rank: 9, seal: 'none' },
    ]);
    const cascadeRes = scoreHand(flush5, {
      wicks: [
        { id: retrigger8Wick.id, sect: 'misc', stacks: 0 },
        { id: modCascadeWick.id, sect: 'frost', stacks: 0 },
      ],
      wickCatalog: scoringCatalog,
      heldCards: [],
      rng: new SeededRng('score-retrigger-spellmod-cap'),
    });
    expect(Number.isFinite(cascadeRes.spellModifiers.aoeRadiusMult)).toBe(true);
    expect(cascadeRes.spellModifiers.aoeRadiusMult).toBeLessThanOrEqual(6);
    expect(cascadeRes.spellModifiers.aoeRadiusMult).toBeGreaterThanOrEqual(1.5);
    expect(Number.isFinite(cascadeRes.spellModifiers.frozenTargetDamageMult)).toBe(true);
    expect(cascadeRes.spellModifiers.frozenTargetDamageMult).toBeLessThanOrEqual(20);
    expect(cascadeRes.spellModifiers.frozenTargetDamageMult).toBeGreaterThanOrEqual(1.5);
    expect(cascadeRes.spellModifiers.chainBonus).toBeLessThanOrEqual(24);
    expect(cascadeRes.spellModifiers.lifestealBonus).toBeLessThanOrEqual(1);
    // 饱和去重：5×9=45 次逐牌调用中，所有修正项在第 8 次即全部封顶，绝不应刷出 45 条重复饱和步骤
    const modSteps = cascadeRes.steps.filter((s) => s.sourceId === modCascadeWick.id);
    expect(modSteps.length).toBeGreaterThan(0);
    expect(modSteps.length).toBeLessThanOrEqual(10);

    // 15b. 非有限 stacks / inkDrops / burnedThisNight / 规则参数 / spellModifier / spellCoefficient 绝不将最终得分或场域修正毒化为 NaN / Infinity / <=0
    const pair2 = evaluateHand([
      { id: 'np_1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'np_2', element: 'frost', rank: 6, seal: 'none' },
    ]);
    const poisonRes = scoreHand(pair2, {
      wicks: [
        { id: 'wick_gleaner', sect: 'misc', stacks: Number.NaN },
        { id: 'wick_crimson_lotus', sect: 'ember', stacks: Number.POSITIVE_INFINITY },
        { id: poisonWick.id, sect: 'misc', stacks: 0 },
      ],
      wickCatalog: scoringCatalog,
      heldCards: [],
      inkDrops: Number.POSITIVE_INFINITY,
      burnedThisNight: Number.NaN,
      spellCoefficient: Number.NaN,
      rng: new SeededRng('score-nonfinite-poison-guard'),
    });
    expect(Number.isFinite(poisonRes.finalChips)).toBe(true);
    expect(poisonRes.finalChips).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(poisonRes.finalMult)).toBe(true);
    expect(poisonRes.finalMult).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(poisonRes.finalScore)).toBe(true);
    expect(poisonRes.finalScore).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(poisonRes.spellDamage)).toBe(true);
    expect(poisonRes.spellDamage).toBeGreaterThanOrEqual(1);
    expect(Number.isFinite(poisonRes.spellModifiers.aoeRadiusMult)).toBe(true);
    expect(poisonRes.spellModifiers.aoeRadiusMult).toBeGreaterThan(0);
    expect(Number.isFinite(poisonRes.spellModifiers.frozenTargetDamageMult)).toBe(true);
    expect(poisonRes.spellModifiers.frozenTargetDamageMult).toBeGreaterThan(0);
    expect(Number.isFinite(poisonRes.spellModifiers.chainBonus)).toBe(true);
    expect(Number.isFinite(poisonRes.spellModifiers.lifestealBonus)).toBe(true);
    expect(Number.isFinite(poisonRes.spellModifiers.critChanceBonus)).toBe(true);
    expect(Number.isFinite(poisonRes.spellModifiers.burnDurationBonus)).toBe(true);
    expect(Number.isFinite(poisonRes.spellModifiers.chipsPerChain)).toBe(true);
    // 畸形灯芯未造成任何有效变更时不应发出幽灵 ScoreStep
    expect(poisonRes.steps.filter((s) => s.sourceId === poisonWick.id)).toEqual([]);
  });

  it('红莲灯芯 on_cast 成长闭环：烬对子与含烬≥2伴弃每3发+1层、纯非烬3牌伴弃/单甩/纯霜对0进账、卸载清余数、同ID去重且纳入确定性哈希', () => {
    const night1Deck: Card[] = [
      // 0..1: 烬对子（合资格 #1）
      { id: 'cl_e6a', element: 'ember', rank: 6, seal: 'none' },
      { id: 'cl_e6b', element: 'ember', rank: 6, seal: 'none' },
      // 2..3: 纯霜对子（不应推进）
      { id: 'cl_f5a', element: 'frost', rank: 5, seal: 'none' },
      { id: 'cl_f5b', element: 'frost', rank: 5, seal: 'none' },
      // 4..6: 纯非烬 3 张散牌（含 2 张伴弃但无烬牌，严禁非烬卡组白嫖！）
      { id: 'cl_s9', element: 'shadow', rank: 9, seal: 'none' },
      { id: 'cl_t3', element: 'thunder', rank: 3, seal: 'none' },
      { id: 'cl_f1', element: 'frost', rank: 1, seal: 'none' },
      // 7: 单张烬牌（不应推进）
      { id: 'cl_e10', element: 'ember', rank: 10, seal: 'none' },
    ];
    const rng = new SeededRng('crimson-lotus-on-cast-verify');
    const engine = createCardEngine({
      deck: night1Deck,
      rng,
      wickCatalog: WICKS_BY_ID,
      sectCatalog: SECTS,
      handStatsTable: HAND_BASE_STATS,
    });
    const lotus: WickState = { id: 'wick_crimson_lotus', sect: 'ember', stacks: 0 };
    engine.setEquippedWicks([lotus]);
    // 8 张牌库一次抽满 8 张手牌，确保全部目标牌均在手内
    engine.drawCards(8, 8, rng);

    const makeCtx = (wicks: readonly WickState[]): CardCastContext => ({
      night: 3,
      inkDrops: 0,
      killsThisRun: 0,
      walkerId: 'book_burner',
      wicks,
      manualLevels: createBaseLevels(),
      frozenTargetCount: 0,
      thunderChainsContext: 0,
    });

    const findIdx = (id: string) => engine.getHand().findIndex((c) => c.id === id);

    // 1. 单张烬牌、纯霜对子、以及纯非烬 3 张伴弃散牌均严禁推进计数器（堵死非烬卡组白嫖）
    const idxSingleEmber = findIdx('cl_e10');
    expect(idxSingleEmber).toBeGreaterThanOrEqual(0);
    expect(engine.cast([idxSingleEmber], makeCtx([lotus]), rng)).not.toBeNull();
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    engine.tick(2, 0.01, 8, rng);
    const idxF1 = findIdx('cl_f5a');
    const idxF2 = findIdx('cl_f5b');
    expect(idxF1).toBeGreaterThanOrEqual(0);
    expect(idxF2).toBeGreaterThanOrEqual(0);
    expect(engine.cast([idxF1, idxF2], makeCtx([lotus]), rng)).not.toBeNull();
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    engine.tick(2, 0.01, 8, rng);
    const idxS9 = findIdx('cl_s9');
    const idxT3 = findIdx('cl_t3');
    const idxF1c = findIdx('cl_f1');
    const hashBeforePureNonEmberDiscard = engine.getDeterminismHash();
    expect(engine.cast([idxS9, idxT3, idxF1c], makeCtx([lotus]), rng)).not.toBeNull();
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
    expect(engine.getDeterminismHash()).not.toBe(hashBeforePureNonEmberDiscard);

    // 2. 第 1 次烬对子：计数器 0→1（层数仍 0）
    const hashBeforePair = engine.getDeterminismHash();
    engine.tick(2, 0.01, 8, rng);
    const idxE1 = findIdx('cl_e6a');
    const idxE2 = findIdx('cl_e6b');
    expect(engine.cast([idxE1, idxE2], makeCtx([lotus]), rng)).not.toBeNull();
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);
    expect(engine.getDeterminismHash()).not.toBe(hashBeforePair);

    // 3. 跨夜换入含烬伴弃 + 烬对子牌组：验证 1→2→3 满 3 次才 +1 层，且含烬 3 牌伴弃合法计入
    const night2Deck: Card[] = [
      // 含 1 张烬牌的 3 张伴弃散牌（合资格 #2）
      { id: 'cl2_s9', element: 'shadow', rank: 9, seal: 'none' },
      { id: 'cl2_e2', element: 'ember', rank: 2, seal: 'none' },
      { id: 'cl2_t4', element: 'thunder', rank: 4, seal: 'none' },
      // 烬对子（合资格 #3 -> 满 3 次永久 +1 层！）
      { id: 'cl2_e7a', element: 'ember', rank: 7, seal: 'none' },
      { id: 'cl2_e7b', element: 'ember', rank: 7, seal: 'none' },
      // 另一组烬对子（用于同 ID 双枚去重与卸载清余数）
      { id: 'cl2_e8a', element: 'ember', rank: 8, seal: 'none' },
      { id: 'cl2_e8b', element: 'ember', rank: 8, seal: 'none' },
    ];
    engine.resetForNight(4, 'book_burner', rng, { deck: night2Deck, openingDrawCount: 7 });
    const idx2S9 = findIdx('cl2_s9');
    const idx2E2 = findIdx('cl2_e2');
    const idx2T4 = findIdx('cl2_t4');
    expect(engine.cast([idx2S9, idx2E2, idx2T4], makeCtx(engine.getEquippedWicks()), rng)).not.toBeNull();
    // 计数器 1→2，未满 3 次，层数仍 0
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(0);

    engine.tick(2, 0.01, 8, rng);
    const pair7Indices = engine
      .getHand()
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.element === 'ember' && x.c.rank === 7)
      .map((x) => x.idx);
    expect(pair7Indices).toHaveLength(2);
    expect(engine.cast(pair7Indices, makeCtx(engine.getEquippedWicks()), rng)).not.toBeNull();
    // 计数器 2→3 满格，永久 +1 层！
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);

    // 4. 检验同 ID 双枚去重 + 卸载重装清空余数（every=3）
    const dualLotus: WickState[] = [
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 1 },
      { id: 'wick_crimson_lotus', sect: 'ember', stacks: 1 },
    ];
    engine.setEquippedWicks(dualLotus);
    engine.tick(2, 0.01, 8, rng);
    const pair8Indices = engine
      .getHand()
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.element === 'ember' && x.c.rank === 8)
      .map((x) => x.idx);
    expect(pair8Indices).toHaveLength(2);
    expect(engine.cast(pair8Indices, makeCtx(dualLotus), rng)).not.toBeNull();
    // 同 ID 双枚每 3 发才 +1 层，单次施放绝不直接跳 +1 层（证明无双倍推进）
    expect(engine.getEquippedWicks().map((w) => w.stacks)).toEqual([1, 1]);

    // 卸载再重装会清除 1/3 余数
    engine.setEquippedWicks([]);
    engine.setEquippedWicks([{ id: 'wick_crimson_lotus', sect: 'ember', stacks: 1 }]);
    const night3Deck: Card[] = [
      { id: 'cl3_e9a', element: 'ember', rank: 9, seal: 'none' },
      { id: 'cl3_e9b', element: 'ember', rank: 9, seal: 'none' },
      { id: 'cl3_e10a', element: 'ember', rank: 10, seal: 'none' },
      { id: 'cl3_e10b', element: 'ember', rank: 10, seal: 'none' },
    ];
    engine.resetForNight(5, 'book_burner', rng, { deck: night3Deck, openingDrawCount: 4 });
    const p9 = engine
      .getHand()
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.rank === 9)
      .map((x) => x.idx);
    expect(engine.cast(p9, makeCtx(engine.getEquippedWicks()), rng)).not.toBeNull();
    engine.tick(2, 0.01, 8, rng);
    const p10 = engine
      .getHand()
      .map((c, idx) => ({ c, idx }))
      .filter((x) => x.c.rank === 10)
      .map((x) => x.idx);
    expect(engine.cast(p10, makeCtx(engine.getEquippedWicks()), rng)).not.toBeNull();
    // 卸载后重装仅打 2 次（0→1→2 < 3），绝不借之前遗留的 1/3 凑满触发！
    expect(engine.getEquippedWicks()[0]!.stacks).toBe(1);
  });
});
