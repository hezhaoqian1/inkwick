import { describe, expect, it } from 'vitest';
import type { Card, ScoreBreakdown, WickState } from '../../src/sim/contracts';
import {
  FLOATING_SCORE_DURATION_MS,
  buildSortedHandView,
  computeFloatingScoreTier,
  computeHandPreview,
  computeScoreAnimationPlan,
  computeSectResonanceView,
  formatNightTimer,
  formatScoreStepBadge,
  formatScoreStepLabel,
  getBossNightLabel,
  getInterestPreview,
  shouldTuckHandIdle,
} from '../../src/ui/viewModels';
import { shouldToggleDevBarKey } from '../../src/ui/PreviewStage';

const SAMPLE_HAND: readonly Card[] = [
  { id: 'c_oldest', element: 'shadow', rank: 2, seal: 'ink_seal' },
  { id: 'c_e8a', element: 'ember', rank: 8, seal: 'cinnabar' },
  { id: 'c_f5', element: 'frost', rank: 5, seal: 'none' },
  { id: 'c_e8b', element: 'ember', rank: 8, seal: 'gold_wax' },
  { id: 'c_t10', element: 'thunder', rank: 10, seal: 'none' },
  { id: 'c_f3', element: 'frost', rank: 3, seal: 'none' },
  { id: 'c_t4', element: 'thunder', rank: 4, seal: 'none' },
  { id: 'c_s9', element: 'shadow', rank: 9, seal: 'none' },
];

describe('UI ViewModels (src/ui/viewModels.ts)', () => {
  it('sorts hand by draw_order, rank, and element while always pinning oldest burnout candidate to authoritative handIndex 0', () => {
    const modes = ['draw_order', 'rank', 'element'] as const;

    for (const mode of modes) {
      const sortedFull = buildSortedHandView(SAMPLE_HAND, [1, 3], mode, 8, null);
      expect(sortedFull).toHaveLength(8);

      // Every entry maps back to the authoritative hand index & gets 1..8 display hotkeys
      sortedFull.forEach((entry, idx) => {
        expect(entry.displayIndex).toBe(idx);
        expect(entry.hotkey).toBe(idx + 1);
        expect(SAMPLE_HAND[entry.handIndex]!.id).toBe(entry.card.id);
      });

      // Exactly 1 oldest burnout candidate when hand is full, ALWAYS c_oldest (handIndex 0)
      const burnCandidates = sortedFull.filter((e) => e.isOldestBurnCandidate);
      expect(burnCandidates).toHaveLength(1);
      expect(burnCandidates[0]!.card.id).toBe('c_oldest');
      expect(burnCandidates[0]!.handIndex).toBe(0);

      // When hand is below handLimit, nobody is marked burning
      const sortedNotFull = buildSortedHandView(SAMPLE_HAND.slice(0, 5), [], mode, 8, null);
      expect(sortedNotFull.some((e) => e.isOldestBurnCandidate)).toBe(false);
    }

    // Verify rank sort puts 10 first and 2 last
    const byRank = buildSortedHandView(SAMPLE_HAND, [], 'rank', 8, null);
    expect(byRank[0]!.card.rank).toBe(10);
    expect(byRank[byRank.length - 1]!.card.id).toBe('c_oldest');

    // Verify element sort groups ember -> frost -> thunder -> shadow
    const byElement = buildSortedHandView(SAMPLE_HAND, [], 'element', 8, null);
    expect(byElement.map((e) => e.card.element)).toEqual([
      'ember',
      'ember',
      'frost',
      'frost',
      'thunder',
      'thunder',
      'shadow',
      'shadow',
    ]);
  });

  it('computes real zero-mental-math score preview including seals, ink_seal companion discard, and left-to-right wick ordering', () => {
    expect(computeHandPreview(SAMPLE_HAND, [])).toBeNull();

    // Select Ember 8 (cinnabar) + Ember 8 (gold_wax) + Shadow 2 (ink_seal companion discard)
    const preview = computeHandPreview(SAMPLE_HAND, [1, 3, 0], {
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    });

    expect(preview).not.toBeNull();
    expect(preview!.handType).toBe('pair');
    expect(preview!.handName).toBe('对子');
    expect(preview!.scoringCardIds).toEqual(['c_e8a', 'c_e8b']);
    expect(preview!.nonScoringCardIds).toEqual(['c_oldest']);
    expect(preview!.inkSealDiscardCardIds).toEqual(['c_oldest']);
    expect(preview!.previewHeadline).toBe(
      `对子 · 筹码 ${preview!.estimatedChips} × 倍率 ${preview!.estimatedMult} ≈ ${preview!.estimatedScore}`,
    );

    // Pair base 16 + 8 + 8 + gold_wax 30 + ink_seal burst 35 = 97 chips
    // Base mult 2 + cinnabar 4 + 余烬(2 ember cards * 4) = 14, × pair handPowerMult 1.1 = 15.4 -> 97 * 15.4 = 1494
    expect(preview!.estimatedChips).toBe(97);
    expect(preview!.estimatedMult).toBe(15.4);
    expect(preview!.estimatedScore).toBe(1494);

    // Role classification in sorted hand view highlights scoring vs ink_seal discard
    const sorted = buildSortedHandView(SAMPLE_HAND, [1, 3, 0], 'draw_order', 8, preview);
    expect(sorted[0]!.scoreRole).toBe('discard_ink_seal');
    expect(sorted[1]!.scoreRole).toBe('scoring');
    expect(sorted[3]!.scoreRole).toBe('scoring');
    expect(sorted[2]!.scoreRole).toBe('none');

    // Left-to-right wick ordering test: 守财灯(+10 mult) BEFORE 断弦(×2.5) > 断弦 BEFORE 守财灯
    const twoCardHand: Card[] = [
      { id: 'p1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'p2', element: 'ember', rank: 6, seal: 'none' },
    ];
    const addBeforeMul = computeHandPreview(twoCardHand, [0, 1], {
      inkDrops: 100, // +10 mult from 守财灯
      wicks: [
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
      ],
    })!;
    const mulBeforeAdd = computeHandPreview(twoCardHand, [0, 1], {
      inkDrops: 100,
      wicks: [
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      ],
    })!;
    // ((2 + 10) * 2.5) * 1.1 = 33 vs ((2 * 2.5) + 10) * 1.1 = 16.5
    expect(addBeforeMul.estimatedMult).toBe(33);
    expect(mulBeforeAdd.estimatedMult).toBe(16.5);
    expect(addBeforeMul.estimatedScore).toBeGreaterThan(mulBeforeAdd.estimatedScore);
  });

  it('respects rule-changer wicks (双引 1+1 pair fusion) inside live hand preview', () => {
    const pairCards: Card[] = [
      { id: 'a', element: 'ember', rank: 7, seal: 'none' },
      { id: 'b', element: 'frost', rank: 7, seal: 'none' },
    ];
    const withoutTwin = computeHandPreview(pairCards, [0, 1])!;
    expect(withoutTwin.isFusion).toBe(false);

    const withTwin = computeHandPreview(pairCards, [0, 1], {
      wicks: [{ id: 'wick_twin_channel', sect: 'misc', stacks: 0 }],
    })!;
    expect(withTwin.isFusion).toBe(true);
    expect(withTwin.fusionType).toBe('ember_frost');
    expect(withTwin.spellLabel).toBe('融合 · 蒸汽爆');
  });

  it('computes 2/3/5 sect resonance with Dual-Sect (并蒂) deduplication and concise progress labels', () => {
    const wicks: WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_winter_ink', sect: 'frost', stacks: 0 },
      { id: 'wick_dual_ember_frost', sect: 'ember', secondarySect: 'frost', stacks: 0 },
      // Invalid dual-sect attempts should be ignored by deduplication guard
      { id: 'wick_miser_lamp', sect: 'misc', secondarySect: 'ember', stacks: 0 },
      { id: 'wick_ash_kiln', sect: 'ember', secondarySect: 'ember', stacks: 0 },
    ];

    const items = computeSectResonanceView(wicks);
    const ember = items.find((i) => i.sectId === 'ember')!;
    const frost = items.find((i) => i.sectId === 'frost')!;
    const misc = items.find((i) => i.sectId === 'misc')!;

    // Ember has 3 (remnant + dual + ash; misc->ember ignored; ash->ember ignored)
    expect(ember.count).toBe(3);
    expect(ember.activeTier?.requiredCount).toBe(3);
    expect(ember.progressLabel).toBe('烬 3/5');
    expect(ember.neededForNext).toBe(2);

    // Frost has 2 (winter_ink + dual secondarySect)
    expect(frost.count).toBe(2);
    expect(frost.dualContributedCount).toBe(1);
    expect(frost.activeTier?.requiredCount).toBe(2);
    expect(frost.progressLabel).toBe('霜 2/3');
    expect(frost.neededForNext).toBe(1);

    // Misc has 1 (below 2)
    expect(misc.count).toBe(1);
    expect(misc.activeTier).toBeNull();
    expect(misc.progressLabel).toBe('杂 1/2');
  });

  it('compresses long scoring animation chains to <= 1.35s and maps wick steps to slot indices', () => {
    const wicks: WickState[] = [
      { id: 'wick_remnant_ember', sect: 'ember', stacks: 0 },
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
    ];

    // Small chain (4 steps): crisp ~110ms per step
    const smallBreakdown: ScoreBreakdown = {
      handType: 'pair',
      playedCardIds: ['a', 'b'],
      scoringCardIds: ['a', 'b'],
      baseChips: 16,
      baseMult: 2,
      finalChips: 32,
      finalMult: 30,
      finalScore: 960,
      primaryElement: 'ember',
      fusionType: null,
      retriggerCount: 0,
      shatteredCardIds: [],
      returnedCardIds: [],
      bonusDrawCount: 0,
      inkDropDelta: 0,
      steps: [
        { sourceType: 'hand_base', sourceId: 'pair', label: '对子', chipsDelta: 16, multDelta: 2, chipsAfter: 16, multAfter: 2 },
        { sourceType: 'wick', sourceId: 'wick_remnant_ember', label: '余烬', multDelta: 4, chipsAfter: 32, multAfter: 6 },
        { sourceType: 'wick', sourceId: 'wick_miser_lamp', label: '守财灯', multDelta: 6, chipsAfter: 32, multAfter: 12 },
        { sourceType: 'wick', sourceId: 'wick_snapped_string', label: '断弦', xMult: 2.5, chipsAfter: 32, multAfter: 30 },
      ],
    };

    const smallPlan = computeScoreAnimationPlan(smallBreakdown, wicks);
    expect(smallPlan.stepDurationMs).toBe(110);
    expect(smallPlan.totalDurationMs).toBeLessThanOrEqual(1350);
    expect(smallPlan.frames.map((f) => f.wickSlotIndex)).toEqual([null, 0, 1, 2]);
    expect(smallPlan.frames.map((f) => f.pitchStep)).toEqual([0, 1, 2, 3]);
    expect(formatScoreStepBadge(smallBreakdown.steps[3]!).tone).toBe('mul_mult');
    expect(formatScoreStepBadge(smallBreakdown.steps[3]!).badgeText).toBe('×2.5');

    // Huge 28-step retrigger chain: compresses so totalDurationMs <= 1350ms
    const hugeSteps = Array.from({ length: 28 }, (_, i) => ({
      sourceType: 'card' as const,
      sourceId: `c_${i}`,
      label: `card_${i}`,
      chipsDelta: 10,
      chipsAfter: 16 + (i + 1) * 10,
      multAfter: 2,
    }));
    const hugePlan = computeScoreAnimationPlan({ ...smallBreakdown, steps: hugeSteps }, wicks);
    expect(hugePlan.stepDurationMs).toBeLessThan(110);
    expect(hugePlan.totalDurationMs).toBeLessThanOrEqual(1350);
    for (const frame of hugePlan.frames) {
      expect(frame.delayMs).toBeLessThan(hugePlan.finalStampDelayMs);
    }

    // Extreme 50-step chain (UI-B1): strictly enforces every frame.delayMs < finalStampDelayMs <= 1030ms
    const extremeSteps = Array.from({ length: 50 }, (_, i) => ({
      sourceType: 'card' as const,
      sourceId: `c_ext_${i}`,
      label: `ext_${i}`,
      chipsDelta: 5,
      chipsAfter: 16 + (i + 1) * 5,
      multAfter: 2,
    }));
    const extremePlan = computeScoreAnimationPlan({ ...smallBreakdown, steps: extremeSteps }, wicks);
    expect(extremePlan.frames).toHaveLength(50);
    expect(extremePlan.finalStampDelayMs).toBeLessThanOrEqual(1030);
    expect(extremePlan.totalDurationMs).toBeLessThanOrEqual(1350);
    for (let i = 0; i < extremePlan.frames.length; i++) {
      const f = extremePlan.frames[i]!;
      expect(f.delayMs).toBeLessThan(extremePlan.finalStampDelayMs);
      if (i > 0) {
        expect(f.delayMs).toBeGreaterThanOrEqual(extremePlan.frames[i - 1]!.delayMs);
      }
    }
  });

  it('never shatters glaze cards during deterministic hand preview (UI-B3)', () => {
    const glazePair: Card[] = [
      { id: 'g1', element: 'frost', rank: 7, seal: 'glaze' },
      { id: 'g2', element: 'frost', rank: 7, seal: 'glaze' },
    ];
    const preview = computeHandPreview(glazePair, [0, 1], { maxHandSize: 8 })!;
    expect(preview.hasGlazeRisk).toBe(true);
    expect(preview.scoringResult.shatteredCardIds).toEqual([]);
    // Base pair 16 + 14 = 30 chips; mult 2 * 1.5 * 1.5 * 1.1(pair handPowerMult) = 4.95 -> 149
    expect(preview.estimatedScore).toBe(149);
  });

  it('forwards maxHandSize=10 to scoreHand so accompanied ink_seal discard draws when heldCards=8 < 10 (UI-M1-B1)', () => {
    // 11 张牌：打出对子 + 1 张墨封伴随弃牌 -> 剩余 8 张手牌
    // 若未透传 maxHandSize=10（兜底为 8），则 held=8 >= 8 不会补摸；透传 10 后 8 < 10 触发补摸 1 张！
    const expandedHand: Card[] = [
      { id: 'p1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'p2', element: 'ember', rank: 6, seal: 'none' },
      { id: 'ink_disc', element: 'shadow', rank: 2, seal: 'ink_seal' },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `h_${i}`,
        element: 'frost' as const,
        rank: (i % 9) + 1,
        seal: 'none' as const,
      })),
    ];

    const withDefaultCap = computeHandPreview(expandedHand, [0, 1, 2], { maxHandSize: 8 })!;
    expect(withDefaultCap.scoringResult.bonusDrawCount).toBe(0);

    const withExpandedCap = computeHandPreview(expandedHand, [0, 1, 2], { maxHandSize: 10 })!;
    expect(withExpandedCap.inkSealDiscardCardIds).toEqual(['ink_disc']);
    expect(withExpandedCap.scoringResult.bonusDrawCount).toBe(1);
  });

  it('formats night timers, boss night labels, and shop interest previews accurately', () => {
    expect(formatNightTimer(65)).toBe('01:05');
    expect(formatNightTimer(9.2)).toBe('00:10');
    expect(formatNightTimer(-3)).toBe('00:00');

    expect(getBossNightLabel(1)).toBeNull();
    expect(getBossNightLabel(7)).toBe('灯魇 · 纸面判官');
    expect(getBossNightLabel(14)).toBe('灯魇 · 千灯阁');
    expect(getBossNightLabel(20)).toBe('灯魇 · 墨海之主');

    expect(getInterestPreview(24)).toEqual({ interest: 0, isMaxed: false });
    expect(getInterestPreview(50)).toEqual({ interest: 2, isMaxed: false });
    expect(getInterestPreview(125)).toEqual({ interest: 5, isMaxed: true });
    expect(getInterestPreview(999)).toEqual({ interest: 5, isMaxed: true });
  });

  it('scales overhead floating final score font size & glow across 4 tiers within 0.8s (ART §7 v1.1)', () => {
    expect(FLOATING_SCORE_DURATION_MS).toBe(800);

    const low = computeFloatingScoreTier(64);
    const medium = computeFloatingScoreTier(420);
    const high = computeFloatingScoreTier(2788);
    const mega = computeFloatingScoreTier(14620);

    expect(low.tier).toBe('low');
    expect(low.displayText).toBe('64');
    expect(low.durationMs).toBe(800);

    expect(medium.tier).toBe('medium');
    expect(medium.displayText).toBe('420');
    expect(medium.fontSizePx).toBeGreaterThan(low.fontSizePx);
    expect(medium.glowStrength).toBeGreaterThan(low.glowStrength);

    expect(high.tier).toBe('high');
    expect(high.displayText).toBe('✦ 2,788');
    expect(high.color).toBe('#F2B35B');
    expect(high.fontSizePx).toBeGreaterThan(medium.fontSizePx);
    expect(high.glowStrength).toBeGreaterThan(medium.glowStrength);

    expect(mega.tier).toBe('mega');
    expect(mega.displayText).toBe('✦ 14,620');
    expect(mega.fontSizePx).toBeGreaterThan(high.fontSizePx);
    expect(mega.glowStrength).toBeGreaterThan(high.glowStrength);
  });

  it('toggles dev toolbar strictly on bare F key outside text inputs (ART §7 v1.1)', () => {
    expect(shouldToggleDevBarKey({ key: 'f' })).toBe(true);
    expect(shouldToggleDevBarKey({ key: 'F' })).toBe(true);
    expect(shouldToggleDevBarKey({ key: 'f', ctrlKey: true })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'f', altKey: true })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'f', metaKey: true })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'f', targetTagName: 'INPUT' })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'f', targetTagName: 'TEXTAREA' })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'f', targetTagName: 'SELECT' })).toBe(false);
    expect(shouldToggleDevBarKey({ key: 'e' })).toBe(false);
  });

  it('detects plain non-scoring cards for cycling badge without ink_seal collision', () => {
    // 选择 8+8 对子 + 2 张无墨封杂牌（index 1, 3, 2, 5）
    const preview = computeHandPreview(SAMPLE_HAND, [1, 3, 2, 5])!;
    expect(preview.handType).toBe('pair');
    expect(preview.nonScoringCardIds).toHaveLength(2);
    expect(preview.inkSealDiscardCardIds).toEqual([]);
  });

  it('localizes all English score step enums including *_power steps to Chinese', () => {
    expect(
      formatScoreStepLabel({
        sourceType: 'hand_base',
        sourceId: 'pair',
        label: 'pair',
        chipsAfter: 16,
        multAfter: 2,
      }),
    ).toBe('对子');
    expect(
      formatScoreStepLabel({
        sourceType: 'status',
        sourceId: 'high_card_power',
        label: 'high_card_power',
        xMult: 0.4,
        chipsAfter: 20,
        multAfter: 0.4,
      }),
    ).toBe('孤符力微');
    expect(
      formatScoreStepLabel({
        sourceType: 'status',
        sourceId: 'high_card_power',
        label: '孤符力微',
        xMult: 0.4,
        chipsAfter: 20,
        multAfter: 0.4,
      }),
    ).toBe('孤符力微');
    expect(
      formatScoreStepLabel({
        sourceType: 'status',
        sourceId: 'flush_power',
        label: 'flush_power',
        xMult: 1.4,
        chipsAfter: 60,
        multAfter: 5.6,
      }),
    ).toBe('同元素威能');
    expect(
      formatScoreStepLabel({
        sourceType: 'card',
        sourceId: 'c1',
        label: 'ember_8',
        chipsDelta: 8,
        chipsAfter: 24,
        multAfter: 2,
      }),
    ).toBe('烬8');
    expect(
      formatScoreStepLabel({
        sourceType: 'seal',
        sourceId: 'glaze',
        label: 'glaze',
        xMult: 1.5,
        chipsAfter: 24,
        multAfter: 3,
      }),
    ).toBe('琉璃');
    expect(
      formatScoreStepLabel({
        sourceType: 'fusion',
        sourceId: 'ember_frost',
        label: 'ember_frost',
        chipsAfter: 60,
        multAfter: 6,
      }),
    ).toBe('融合·蒸汽爆');
  });

  it('tucks idle hand softly only when nothing is selected and hand is below burnout limit', () => {
    expect(shouldTuckHandIdle(0, 5, 8)).toBe(true);
    expect(shouldTuckHandIdle(0, 7, 8)).toBe(true);
    // Any selected card immediately expands the hand
    expect(shouldTuckHandIdle(1, 5, 8)).toBe(false);
    expect(shouldTuckHandIdle(2, 7, 8)).toBe(false);
    // Full-hand burnout warning expands the hand to surface burn gauge clearly
    expect(shouldTuckHandIdle(0, 8, 8)).toBe(false);
    expect(shouldTuckHandIdle(0, 9, 8)).toBe(false);
  });
});
