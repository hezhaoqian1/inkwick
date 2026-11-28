import { describe, expect, it } from 'vitest';
import { HAND_TYPES_ASCENDING } from '../../src/sim/contracts';
import { INITIAL_UNLOCKED_WICKS } from '../../src/sim/meta';
import {
  buildElementAndFusionCodex,
  buildHandCodexEntries,
  buildSectAndSealCodex,
  filterWickCodexEntries,
  formatSectSignatureHands,
} from '../../src/ui/codexViewModel';

describe('Codex ViewModel (src/ui/codexViewModel.ts)', () => {
  it('builds all 10 hand codex entries in ascending order with M2 level-adjusted chips/mult and mini example cards', () => {
    const entries = buildHandCodexEntries({ pair: 3, straight: 2, flush: 2 });
    expect(entries).toHaveLength(10);
    expect(entries.map((e) => e.handType)).toEqual([...HAND_TYPES_ASCENDING]);

    const pair = entries.find((e) => e.handType === 'pair')!;
    // pair base 16x2, M2 +14/+1 per level -> Lv.3 = 44x4
    expect(pair.level).toBe(3);
    expect(pair.currentChips).toBe(44);
    expect(pair.currentMult).toBe(4);
    expect(pair.scoringCardCount).toBe(2);
    expect(pair.exampleCards.filter((c) => c.isScoring)).toHaveLength(2);
    expect(pair.exampleCards.some((c) => !c.isScoring)).toBe(true);

    const flush = entries.find((e) => e.handType === 'flush')!;
    // flush base 38x4, M2 +32/+3 -> Lv.2 = 70x7
    expect(flush.currentChips).toBe(70);
    expect(flush.currentMult).toBe(7);

    const straight = entries.find((e) => e.handType === 'straight')!;
    // straight base 48x5, M2 +38/+4 -> Lv.2 = 86x9
    expect(straight.currentChips).toBe(86);
    expect(straight.currentMult).toBe(9);
    expect(straight.handPowerBadgeText).toBe('威能 ×1.62');

    const highCard = entries.find((e) => e.handType === 'high_card')!;
    expect(highCard.handPowerBadgeText).toBe('威能 1张×0.3→5张×1.0');
    expect(pair.handPowerBadgeText).toBe('威能 ×1.1');
    const fiveKind = entries.find((e) => e.handType === 'five_of_a_kind')!;
    expect(fiveKind.handPowerBadgeText).toBe('威能 ×2.2');
  });

  it('builds 4 elements and 6 fusions cross-linked to all 6 exclusive Dual-Sect wicks', () => {
    const codex = buildElementAndFusionCodex();
    expect(codex.elements).toHaveLength(4);
    expect(codex.elements.map((e) => e.symbolLabel)).toEqual(['火苗', '雪花', '闪电', '弯月']);
    expect(codex.fusions).toHaveLength(6);

    for (const fusion of codex.fusions) {
      expect(fusion.exclusiveDualWickName).not.toBeNull();
      expect(fusion.exclusiveDualWickName).toContain('并蒂');
    }

    const steam = codex.fusions.find((f) => f.id === 'ember_frost')!;
    expect(steam.name).toBe('蒸汽爆');
    expect(steam.exclusiveDualWickName).toBe('并蒂·冰火盏');
  });

  it('builds 5 sects (2/3/5 tiers) and 4 active wax seals with concise dual-sect rule summary', () => {
    const codex = buildSectAndSealCodex();
    expect(codex.sects).toHaveLength(5);
    for (const s of codex.sects) {
      expect(s.tiers.map((t) => t.requiredCount)).toEqual([2, 3, 5]);
      expect(formatSectSignatureHands(s).length).toBeGreaterThan(0);
    }
    const bySect = Object.fromEntries(codex.sects.map((s) => [s.id, formatSectSignatureHands(s)]));
    expect(bySect.ember).toBe('散牌 / 两对');
    expect(bySect.frost).toBe('同元素 / 同元素顺子');
    expect(bySect.thunder).toBe('顺子 / 同元素顺子');
    expect(bySect.shadow).toBe('三条 / 葫芦 / 四条 / 五条');
    expect(bySect.misc).toBe('两对 / 葫芦 / 元素融合');
    expect(codex.seals).toHaveLength(4);
    expect(codex.seals.map((s) => s.name)).toEqual(['金蜡', '朱砂', '琉璃', '墨封']);
    expect(codex.dualSectRuleSummary).toContain('最多同时装备 2 个');
  });

  it('filters all 40 wicks by pool (all/m1/dual), sect (including dual secondarySect), keyword, and unlock set', () => {
    const allRes = filterWickCodexEntries();
    expect(allRes.entries).toHaveLength(40);
    expect(allRes.m1Count).toBe(10);
    expect(allRes.dualCount).toBe(6);

    const m1Res = filterWickCodexEntries({ pool: 'm1' });
    expect(m1Res.entries).toHaveLength(10);

    const dualRes = filterWickCodexEntries({ pool: 'dual' });
    expect(dualRes.entries).toHaveLength(6);

    // 筛选霜门时应包含主属霜门(8) + 副属霜门的「并蒂·冰火盏」(1) = 9
    const frostRes = filterWickCodexEntries({ sect: 'frost' });
    expect(frostRes.entries).toHaveLength(9);
    expect(frostRes.entries.some((e) => e.wick.id === 'wick_dual_ember_frost')).toBe(true);

    // 关键字搜索
    const searchRes = filterWickCodexEntries({ query: '蒸汽爆' });
    expect(searchRes.entries.map((e) => e.wick.id)).toContain('wick_dual_ember_frost');

    // 传入 INITIAL_UNLOCKED_WICKS 时，直接按 unlockedSet.has(wick.id) 精确对齐 32/40！
    const initialPoolRes = filterWickCodexEntries({
      unlockedWickIds: new Set(INITIAL_UNLOCKED_WICKS),
    });
    expect(initialPoolRes.unlockedTotal).toBe(INITIAL_UNLOCKED_WICKS.length);
    expect(initialPoolRes.unlockedTotal).toBe(32);
    const lotus = initialPoolRes.entries.find((e) => e.wick.id === 'wick_crimson_lotus')!;
    expect(lotus.unlocked).toBe(false);
    const ember = initialPoolRes.entries.find((e) => e.wick.id === 'wick_remnant_ember')!;
    expect(ember.unlocked).toBe(true);
  });

  it('审计复现 4.1 & 4.2：牌型图鉴暴露手牌品阶法术场域缩放（spellFeelBadgeText），且 CodexModalUI 移除过时单本诀谱标价', () => {
    const entries = buildHandCodexEntries();
    const byType = Object.fromEntries(entries.map((e) => [e.handType, e]));

    expect(byType.high_card!.spellFeelBadgeText).toContain('0.55×');
    expect(byType.high_card!.spellFeelBadgeText).toContain('1.0×');
    expect(byType.pair!.spellFeelBadgeText).toContain('1.32×');
    expect(byType.pair!.spellFeelBadgeText).toContain('影吸+5%');
    expect(byType.straight!.spellFeelBadgeText).toContain('1.62×');
    expect(byType.straight!.spellFeelBadgeText).toContain('雷+2跳');
    expect(byType.five_of_a_kind!.spellFeelBadgeText).toContain('1.9×');
    expect(byType.five_of_a_kind!.spellFeelBadgeText).toContain('雷+3跳');
    expect(byType.five_of_a_kind!.spellFeelBadgeText).toContain('影吸+14%');
  });
});
