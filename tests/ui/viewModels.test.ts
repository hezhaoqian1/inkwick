import { describe, expect, it, vi } from 'vitest';
import type { Card, ScoreBreakdown, WickState } from '../../src/sim/contracts';
import { InkwickCombatOverlay } from '../../src/ui';
import { HandUI } from '../../src/ui/HandUI';
import { HudUI } from '../../src/ui/HudUI';
import { ScoringSandbox } from '../../src/ui/ScoringSandbox';
import { WickBarUI } from '../../src/ui/WickBarUI';
import {
  FLOATING_SCORE_DURATION_MS,
  buildSortedHandView,
  computeFloatingScoreTier,
  computeHandPreview,
  computeScoreAnimationPlan,
  computeSectResonanceView,
  doesSpellUseAoeRadius,
  formatNightTimer,
  formatScoreStepBadge,
  formatScoreStepLabel,
  getBossNightLabel,
  getInterestPreview,
  shouldTuckHandIdle,
} from '../../src/ui/viewModels';
import { mountCardsPreviewStage, shouldToggleDevBarKey } from '../../src/ui/PreviewStage';
import { injectInkwickStyles, renderElementSvg } from '../../src/ui/styles';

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

    // Left-to-right wick ordering test: 守财灯(+10 mult at 150 ink) BEFORE 断弦(×2.5) > 断弦 BEFORE 守财灯
    const twoCardHand: Card[] = [
      { id: 'p1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'p2', element: 'ember', rank: 6, seal: 'none' },
    ];
    const addBeforeMul = computeHandPreview(twoCardHand, [0, 1], {
      inkDrops: 150, // +10 mult from 守财灯 (per 15 ink, cap +14)
      wicks: [
        { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
        { id: 'wick_snapped_string', sect: 'ember', stacks: 0 },
      ],
    })!;
    const mulBeforeAdd = computeHandPreview(twoCardHand, [0, 1], {
      inkDrops: 150,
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

  it('exposes handPowerMult, floored nerf badge, 5-misc +1 level, and nerf_mult animation tone cleanly', () => {
    const highCards: Card[] = [
      { id: 'h1', element: 'ember', rank: 9, seal: 'none' },
      { id: 'h2', element: 'frost', rank: 7, seal: 'none' },
      { id: 'h3', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'h4', element: 'shadow', rank: 3, seal: 'none' },
      { id: 'h5', element: 'ember', rank: 1, seal: 'none' },
    ];

    // 1张 Lv.1 散牌无倍率灯芯：1 × 0.3 保底为 1
    const singleFloored = computeHandPreview(highCards, [0])!;
    expect(singleFloored.handType).toBe('high_card');
    expect(singleFloored.handPowerMult).toBe(0.3);
    expect(singleFloored.isHandPowerFloored).toBe(true);

    // 1张散牌带余烬(+4倍 -> 5 × 0.3 = 1.5)：不触保底
    const singleUnfloored = computeHandPreview(highCards, [0], {
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    })!;
    expect(singleUnfloored.handPowerMult).toBe(0.3);
    expect(singleUnfloored.isHandPowerFloored).toBe(false);

    // 2/3/4/5张散牌阶梯解封：0.475 / 0.65 / 0.825 / 1
    expect(computeHandPreview(highCards, [0, 1])!.handPowerMult).toBe(0.475);
    expect(computeHandPreview(highCards, [0, 1, 2])!.handPowerMult).toBe(0.65);
    expect(computeHandPreview(highCards, [0, 1, 2, 3])!.handPowerMult).toBe(0.825);
    expect(computeHandPreview(highCards, [0, 1, 2, 3, 4])!.handPowerMult).toBe(1);

    // 对子威能 > 1
    const pairPreview = computeHandPreview(SAMPLE_HAND, [1, 3])!;
    expect(pairPreview.handPowerMult).toBe(1.1);
    expect(pairPreview.isHandPowerFloored).toBe(false);

    // 5 杂共鸣给 preview.level 同步 +1 级
    const fiveMiscWicks: WickState[] = [
      { id: 'wick_miser_lamp', sect: 'misc', stacks: 0 },
      { id: 'wick_gleaner', sect: 'misc', stacks: 0 },
      { id: 'wick_reverse_paper', sect: 'misc', stacks: 0 },
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_twin_channel', sect: 'misc', stacks: 0 },
    ];
    const fiveMiscPreview = computeHandPreview(SAMPLE_HAND, [1, 3], {
      manualLevels: { pair: 2 },
      wicks: fiveMiscWicks,
    })!;
    expect(fiveMiscPreview.level).toBe(3);

    // 计分动画分级色调：保底1倍 -> '保底 1×' + 'nerf_mult'，且标签清洗为 '孤符力微'
    const flooredStep = {
      sourceType: 'hand_base' as const,
      sourceId: 'high_card_power',
      label: '孤符力微(保底1倍)',
      xMult: 0.3,
      chipsAfter: 17,
      multAfter: 1,
    };
    expect(formatScoreStepLabel(flooredStep)).toBe('孤符力微');
    expect(formatScoreStepBadge(flooredStep)).toEqual({
      badgeText: '保底 1×',
      tone: 'nerf_mult',
    });

    const unflooredStep = {
      sourceType: 'hand_base' as const,
      sourceId: 'high_card_power',
      label: '孤符力微',
      xMult: 0.3,
      chipsAfter: 17,
      multAfter: 1.5,
    };
    expect(formatScoreStepBadge(unflooredStep)).toEqual({
      badgeText: '×0.3',
      tone: 'nerf_mult',
    });

    const boostStep = {
      sourceType: 'hand_base' as const,
      sourceId: 'pair_power',
      label: '对子威能',
      xMult: 1.1,
      chipsAfter: 32,
      multAfter: 2.2,
    };
    expect(formatScoreStepBadge(boostStep)).toEqual({
      badgeText: '×1.1',
      tone: 'mul_mult',
    });

    // 3 位有效小数保留：2/4 张散牌精确显示 ×0.475 / ×0.825，常规倍数仍无多余尾零
    expect(
      formatScoreStepBadge({
        sourceType: 'hand_base',
        sourceId: 'high_card_power',
        label: '孤符力微',
        xMult: 0.475,
        chipsAfter: 20,
        multAfter: 2.375,
      }),
    ).toEqual({ badgeText: '×0.475', tone: 'nerf_mult' });
    expect(
      formatScoreStepBadge({
        sourceType: 'hand_base',
        sourceId: 'high_card_power',
        label: '孤符力微',
        xMult: 0.825,
        chipsAfter: 20,
        multAfter: 4.125,
      }),
    ).toEqual({ badgeText: '×0.825', tone: 'nerf_mult' });
    expect(
      formatScoreStepBadge({
        sourceType: 'hand_base',
        sourceId: 'two_pair_power',
        label: '两对威能',
        xMult: 1.35,
        chipsAfter: 40,
        multAfter: 4.05,
      }),
    ).toEqual({ badgeText: '×1.35', tone: 'mul_mult' });
    expect(
      formatScoreStepBadge({
        sourceType: 'hand_base',
        sourceId: 'five_of_a_kind_power',
        label: '五同威能',
        xMult: 2,
        chipsAfter: 150,
        multAfter: 24,
      }),
    ).toEqual({ badgeText: '×2', tone: 'mul_mult' });
  });

  it('respects wick_eternal_rime maxHandSizeDelta (+1) without double-counting effectiveMaxHandSize and renders semantic SVG/CSS rules', () => {
    const eternalRimeWick: readonly WickState[] = [
      { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
    ];

    // ① 10 张手牌打出 1 张烬牌，全部 9 张留手霜牌都触发玄冰魄 ×1.25（绝不被截断）
    const tenCardHand: Card[] = [
      { id: 'play_e9', element: 'ember', rank: 9, seal: 'none' },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `held_f_${i}`,
        element: 'frost' as const,
        rank: i + 1,
        seal: 'none' as const,
      })),
    ];
    const tenCardWithBaseCap = computeHandPreview(tenCardHand, [0], {
      maxHandSize: 8,
      wicks: eternalRimeWick,
    })!;
    expect(
      tenCardWithBaseCap.scoringResult.steps.filter((s) => s.sourceId === 'wick_eternal_rime'),
    ).toHaveLength(9);

    const tenCardWithEffectiveCap = computeHandPreview(tenCardHand, [0], {
      effectiveMaxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(
      tenCardWithEffectiveCap.scoringResult.steps.filter((s) => s.sourceId === 'wick_eternal_rime'),
    ).toHaveLength(9);

    // ② 精确边界验证：12 张手牌打出对子 + 1 张墨封伴弃后留手 9 张
    // 传入已含 +1 的 effectiveMaxHandSize: 9 时上限严格为 9（不双算为 10），因此满手 9/9 不补摸！
    const twelveCardBoundaryHand: Card[] = [
      { id: 'p1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'p2', element: 'ember', rank: 6, seal: 'none' },
      { id: 'ink_disc', element: 'shadow', rank: 2, seal: 'ink_seal' },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `held_b_${i}`,
        element: 'frost' as const,
        rank: i + 1,
        seal: 'none' as const,
      })),
    ];
    const noDoubleCount = computeHandPreview(twelveCardBoundaryHand, [0, 1, 2], {
      effectiveMaxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(noDoubleCount.inkSealDiscardCardIds).toEqual(['ink_disc']);
    expect(noDoubleCount.scoringResult.bonusDrawCount).toBe(0);

    // effectiveMaxHandSize 与 maxHandSize 同时提供时优先取 effectiveMaxHandSize，不二次叠加
    const effectiveWins = computeHandPreview(twelveCardBoundaryHand, [0, 1, 2], {
      maxHandSize: 9,
      effectiveMaxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(effectiveWins.scoringResult.bonusDrawCount).toBe(0);

    // 仅传基础 maxHandSize: 9（未含灯芯增量）时叠加 +1 为 10，9 < 10 触发墨封补摸 1 张
    const baseCapAddsDelta = computeHandPreview(twelveCardBoundaryHand, [0, 1, 2], {
      maxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(baseCapAddsDelta.scoringResult.bonusDrawCount).toBe(1);

    // 11 张手牌打出 3 张留手 8 张 + effectiveMaxHandSize: 9 -> 8 < 9 触发补摸 1 张（证明生效上限确实是 9 而非 8）
    const elevenCardHand = twelveCardBoundaryHand.slice(0, 11);
    const belowEffectiveCap = computeHandPreview(elevenCardHand, [0, 1, 2], {
      effectiveMaxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(belowEffectiveCap.scoringResult.bonusDrawCount).toBe(1);

    // 四元素 SVG 区分 fill 与 stroke 语义类，确保深色 .iw-spell-badge 中图标清晰且霜雪花不被填成实心块
    const frostSvg = renderElementSvg('frost', 14);
    expect(frostSvg).toContain('iw-el-glyph-stroke');
    expect(frostSvg).toContain('fill="none"');
    expect(renderElementSvg('ember', 14)).toContain('iw-el-glyph-fill');
    expect(renderElementSvg('thunder', 14)).toContain('iw-el-glyph-fill');
    expect(renderElementSvg('shadow', 14)).toContain('iw-el-glyph-fill');

    // 验证 P1-1 样式护栏：防复乘 opacity: 1 !important、弃置牌半透明层叠顺序、下沉收敛与计分条间距
    let injectedCss = '';
    const fakeDoc = {
      getElementById: () => null,
      createElement: () => ({
        id: '',
        set textContent(v: string) {
          injectedCss = v;
        },
      }),
      head: { appendChild: () => undefined },
    } as unknown as Document;
    injectInkwickStyles(fakeDoc);

    expect(injectedCss).toContain('.iw-hand-dock.is-threat-occluded {\n  opacity: 1 !important;\n}');
    const selectedRuleIdx = injectedCss.indexOf(
      '.iw-hand-dock.is-threat-occluded .iw-card.is-selected {',
    );
    const discardRuleIdx = injectedCss.indexOf(
      '.iw-hand-dock.is-threat-occluded .iw-card.is-selected.is-role-discard_plain {',
    );
    expect(selectedRuleIdx).toBeGreaterThan(-1);
    expect(discardRuleIdx).toBeGreaterThan(selectedRuleIdx);
    expect(injectedCss).toContain('transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);');
    expect(injectedCss).toContain(
      '.iw-hand-cards.is-idle-tucked {\n  transform: translateY(14px) scale(0.86);\n}',
    );
    expect(injectedCss).toContain(
      '.iw-hand-stage:not(:hover) .iw-hand-cards.is-idle-tucked:not(:hover) .iw-card:not(:hover):not(.is-selected) {',
    );
    expect(injectedCss).toContain('.iw-score-stage.is-above-hand {\n  top: auto;\n  bottom: 228px;');

    // 健壮性护栏：非整数 / NaN 下标与非有限上限绝不抛异常或产出 NaN 补摸
    expect(computeHandPreview(SAMPLE_HAND, [Number.NaN, 1.5])).toBeNull();
    const nanEffectiveCap = computeHandPreview(elevenCardHand, [0, 1, 2], {
      effectiveMaxHandSize: Number.NaN,
      maxHandSize: 9,
      wicks: eternalRimeWick,
    })!;
    expect(Number.isFinite(nanEffectiveCap.scoringResult.bonusDrawCount)).toBe(true);
    expect(nanEffectiveCap.scoringResult.bonusDrawCount).toBe(1);
    const infCap = computeHandPreview(elevenCardHand, [0, 1, 2], {
      effectiveMaxHandSize: Number.POSITIVE_INFINITY,
      maxHandSize: Number.NaN,
      wicks: eternalRimeWick,
    })!;
    expect(Number.isFinite(infCap.scoringResult.bonusDrawCount)).toBe(true);
  });

  it('verifies HandUI effectiveMaxHandSize + 3-decimal handPowerMult display and HudUI zero-JSON.stringify drawer updates', () => {
    type Listener = (ev?: unknown) => void;
    class MiniEl {
      id = '';
      tagName: string;
      private _className = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      value = '';
      selected = false;
      checked = false;
      min = '';
      max = '';
      offsetWidth = 100;
      blurCount = 0;
      dataset: Record<string, string> = {};
      children: MiniEl[] = [];
      parent: MiniEl | null = null;
      ownerDocument: MiniDoc;
      listeners = new Map<string, Listener[]>();
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.add(c);
          this._className = [...set].join(' ');
        },
        remove: (...cls: string[]) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          for (const c of cls) set.delete(c);
          this._className = [...set].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const set = new Set(this._className.split(/\s+/).filter(Boolean));
          const has = set.has(c);
          const next = force ?? !has;
          if (next) set.add(c);
          else set.delete(c);
          this._className = [...set].join(' ');
          return next;
        },
        contains: (c: string) => this._className.split(/\s+/).includes(c),
      };

      constructor(doc: MiniDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._className;
      }
      set className(v: string) {
        this._className = v;
      }
      get lastChild(): MiniEl | null {
        return this.children[this.children.length - 1] ?? null;
      }
      appendChild(child: MiniEl): MiniEl {
        child.parent = this;
        this.children.push(child);
        return child;
      }
      append(...nodes: MiniEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: MiniEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: Listener): void {
        const arr = this.listeners.get(type) ?? [];
        arr.push(fn);
        this.listeners.set(type, arr);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      blur(): void {
        this.blurCount++;
      }
      getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
        return { left: 600, top: 300, width: 44, height: 54 };
      }
      closest(): MiniEl | null {
        return null;
      }
      querySelector(): MiniEl | null {
        return null;
      }
      findByClass(cls: string): MiniEl | null {
        if (this.classList.contains(cls)) return this;
        for (const c of this.children) {
          const found = c.findByClass(cls);
          if (found) return found;
        }
        return null;
      }
      findAllByClass(cls: string): MiniEl[] {
        const res: MiniEl[] = [];
        if (this.classList.contains(cls)) res.push(this);
        for (const c of this.children) res.push(...c.findAllByClass(cls));
        return res;
      }
      allText(): string {
        return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(' ');
      }
    }

    class MiniWin {
      innerWidth = 1280;
      innerHeight = 720;
      listeners = new Map<string, Listener[]>();
      addEventListener(type: string, fn: Listener): void {
        const arr = this.listeners.get(type) ?? [];
        arr.push(fn);
        this.listeners.set(type, arr);
      }
      removeEventListener(type: string, fn: Listener): void {
        const arr = this.listeners.get(type) ?? [];
        this.listeners.set(
          type,
          arr.filter((x) => x !== fn),
        );
      }
      dispatchKey(key: string, extra: Record<string, unknown> = {}): boolean {
        let prevented = false;
        const ev = {
          key,
          code: key === ' ' ? 'Space' : key,
          repeat: false,
          ctrlKey: false,
          altKey: false,
          metaKey: false,
          target: null,
          preventDefault: () => {
            prevented = true;
          },
          ...extra,
        };
        for (const fn of this.listeners.get('keydown') ?? []) fn(ev);
        return prevented;
      }
      requestAnimationFrame(): number {
        return 1;
      }
      cancelAnimationFrame(): void {}
      setTimeout(): number {
        return 1;
      }
      clearTimeout(): void {}
    }

    class MiniDoc {
      defaultView: MiniWin | null;
      head: MiniEl;
      private byId = new Map<string, MiniEl>();
      constructor(win: MiniWin | null = null) {
        this.defaultView = win;
        this.head = new MiniEl(this, 'head');
      }
      getElementById(id: string): MiniEl | null {
        return this.byId.get(id) ?? null;
      }
      querySelector(): MiniEl | null {
        return null;
      }
      createElement(tag: string): MiniEl {
        const el = new MiniEl(this, tag);
        const self = this;
        return new Proxy(el, {
          set(target, prop, value) {
            if (prop === 'id' && typeof value === 'string' && value) {
              self.byId.set(value, target);
            }
            (target as unknown as Record<PropertyKey, unknown>)[prop] = value;
            return true;
          },
        });
      }
    }

    // --- 1. HandUI：3 位小数威能文案（×0.475 / ×0.825） + effectiveMaxHandSize 防双算 + 空闲下沉 + 9号键选牌 ---
    const win = new MiniWin();
    const doc = new MiniDoc(win);
    const handRoot = new MiniEl(doc, 'div');
    let latestBonusDraw: number | null = null;
    const handUI = new HandUI({
      onSelectionChange: (_indices, preview) => {
        latestBonusDraw = preview?.scoringResult.bonusDrawCount ?? null;
      },
    });
    handUI.mount(handRoot as unknown as HTMLElement);

    const highHand: Card[] = [
      { id: 'hc1', element: 'ember', rank: 9, seal: 'none' },
      { id: 'hc2', element: 'frost', rank: 7, seal: 'none' },
      { id: 'hc3', element: 'thunder', rank: 5, seal: 'none' },
      { id: 'hc4', element: 'shadow', rank: 3, seal: 'none' },
    ];
    handUI.update({
      hand: highHand,
      handLimit: 8,
      drawPileCount: 20,
      discardPileCount: 0,
      drawProgress: 0.2,
      castCooldownRemaining: 0,
      wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
    });

    const cardsWrap = handRoot.findByClass('iw-hand-cards')!;
    expect(cardsWrap.classList.contains('is-idle-tucked')).toBe(true);

    // 选 2 张散牌 -> 精确展示 孤符力微 ×0.475 且立刻展开
    handRoot.findAllByClass('iw-card')[0]!.click();
    handRoot.findAllByClass('iw-card')[1]!.click();
    expect(cardsWrap.classList.contains('is-idle-tucked')).toBe(false);
    expect(handRoot.findByClass('iw-preview-power-pill')!.textContent).toBe('孤符力微 ×0.475');

    // 再选 2 张构成 4 张散牌 -> 精确展示 孤符力微 ×0.825
    handRoot.findAllByClass('iw-card')[2]!.click();
    handRoot.findAllByClass('iw-card')[3]!.click();
    expect(handRoot.findByClass('iw-preview-power-pill')!.textContent).toBe('孤符力微 ×0.825');

    // 切到 12 张边界手牌（含 wick_eternal_rime 且 handLimit 已是生效上限 9）：选对子 + 墨封伴弃后剩 9 张不补摸
    handUI.clearSelection();
    const boundaryHand: Card[] = [
      { id: 'bp1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'bp2', element: 'ember', rank: 6, seal: 'none' },
      { id: 'bink', element: 'shadow', rank: 2, seal: 'ink_seal' },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `bh_${i}`,
        element: 'frost' as const,
        rank: i + 1,
        seal: 'none' as const,
      })),
    ];
    handUI.update({
      hand: boundaryHand,
      handLimit: 9,
      drawPileCount: 20,
      discardPileCount: 0,
      drawProgress: 0.4,
      castCooldownRemaining: 0,
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
    });
    expect(cardsWrap.classList.contains('is-idle-tucked')).toBe(false);
    handRoot.findAllByClass('iw-card')[0]!.click();
    handRoot.findAllByClass('iw-card')[1]!.click();
    handRoot.findAllByClass('iw-card')[2]!.click();
    expect(latestBonusDraw).toBe(0);

    // 省略可选 handLimit 但携带 wick_eternal_rime 时自动按 8+1=9 显示上限，且按数字键 9 可直接选中第 9 张牌，Ctrl+1 组合键不误触
    handUI.clearSelection();
    handUI.update({
      hand: boundaryHand.slice(0, 9),
      drawPileCount: 20,
      discardPileCount: 0,
      drawProgress: 0.4,
      castCooldownRemaining: 0,
      wicks: [{ id: 'wick_eternal_rime', sect: 'frost', stacks: 0 }],
    });
    expect(handRoot.findByClass('iw-draw-meta')!.allText()).toContain('手牌 9/9');
    expect(win.dispatchKey('1', { ctrlKey: true })).toBe(false);
    expect(handUI.getSelectedHandIndices()).toEqual([]);
    expect(win.dispatchKey('9')).toBe(true);
    expect(handUI.getSelectedHandIndices()).toEqual([8]);
    handUI.destroy();

    // --- 2. HudUI：Tab 构筑抽屉零 JSON.stringify 且属性/诀谱变化即时刷新 ---
    const hudRoot = new MiniEl(doc, 'div');
    const hud = new HudUI();
    hud.mount(hudRoot as unknown as HTMLElement);
    hud.toggleBuildDrawer(true);

    const stringifySpy = vi.spyOn(JSON, 'stringify');
    try {
      hud.update({
        night: 1,
        remainingSeconds: 45,
        hp: 100,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 25,
        walkerId: 'lantern_bearer',
        wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
        manualLevels: { pair: 1 },
      });
      const drawer = hudRoot.findByClass('iw-build-drawer')!;
      expect(drawer.allText()).toContain('全部牌型均为 Lv.1');
      expect(drawer.allText()).not.toContain('伤害倍率 / 攻速');

      // 更新 stats + 升级对子诀谱 -> 抽屉脏键命中并即时刷新，且零 JSON.stringify
      hud.update({
        night: 1,
        remainingSeconds: 44,
        hp: 100,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 25,
        walkerId: 'lantern_bearer',
        wicks: [{ id: 'wick_remnant_ember', sect: 'ember', stacks: 0 }],
        manualLevels: { pair: 3 },
        stats: { damagePct: 1.25, attackSpeed: 1.1, critChance: 0.15, dodge: 0.1, drawSpeed: 1.2, handLimit: 9 },
      });
      expect(drawer.allText()).toContain('对子 Lv.3');
      expect(drawer.allText()).toContain('125% / 110%');
      expect(drawer.allText()).toContain('120% / 9');
      expect(stringifySpy).not.toHaveBeenCalled();
    } finally {
      stringifySpy.mockRestore();
      hud.destroy();
    }

    // --- 3. PreviewStage 运行时闭环验证：选牌施放 -> 同步 UI 再播动画 -> 切夜市 -> 继续出战下夜 ---
    const stageWin = new MiniWin();
    const stageDoc = new MiniDoc(stageWin);
    const stageRoot = new MiniEl(stageDoc, 'div');
    const stage = mountCardsPreviewStage(stageRoot as unknown as HTMLElement, {
      initialMode: 'combat',
      seed: 20261127,
    });
    try {
      expect(stage.getMode()).toBe('combat');
      expect(stageRoot.findByClass('iw-draw-meta')!.allText()).toContain('手牌 5/8');
      expect(stageRoot.findByClass('iw-hand-cards')!.classList.contains('is-idle-tucked')).toBe(true);

      // 选牌后展开并施放：立即进入冷却且手牌减少、计分舞台亮起
      stageWin.dispatchKey('1');
      expect(stageRoot.findByClass('iw-hand-cards')!.classList.contains('is-idle-tucked')).toBe(false);
      stageWin.dispatchKey('e');
      expect(stageRoot.findByClass('iw-draw-meta')!.allText()).toContain('手牌 4/8');
      expect(stageRoot.findByClass('iw-score-stage')!.classList.contains('is-hidden')).toBe(false);

      // 切夜市并点击继续出战进入第 2 夜（结算夜末经济：115 墨 -> 利息 +4 = 119 墨）
      stage.setMode('shop');
      expect(stage.getMode()).toBe('shop');
      const nextNightBtn = stageRoot.findByClass('iw-shop-next-btn')!;
      nextNightBtn.click();
      expect(stage.getMode()).toBe('combat');
      expect(stageRoot.findByClass('iw-night-title')!.allText()).toContain('第 2 / 20 夜');
      expect(stageRoot.findByClass('iw-hud-tr')!.allText()).toContain('119');
    } finally {
      stage.destroy();
    }

    // --- 4. HandUI 60Hz 零重建（拆 previewKey / cardsKey）+ 长按 repeat 拦截 + 按钮 blur ---
    const perfWin = new MiniWin();
    const perfDoc = new MiniDoc(perfWin);
    const perfHandRoot = new MiniEl(perfDoc, 'div');
    let castCount = 0;
    const perfHand = new HandUI({
      onCast: () => {
        castCount++;
      },
    });
    perfHand.mount(perfHandRoot as unknown as HTMLElement);
    try {
      const perfCards: Card[] = [
        { id: 'pc1', element: 'ember', rank: 6, seal: 'none' },
        { id: 'pc2', element: 'ember', rank: 6, seal: 'none' },
        { id: 'pc3', element: 'frost', rank: 4, seal: 'none' },
      ];
      const miserWicks: WickState[] = [{ id: 'wick_miser_lamp', sect: 'misc', stacks: 0 }];
      perfHand.update({
        hand: perfCards,
        handLimit: 8,
        drawPileCount: 18,
        discardPileCount: 0,
        drawProgress: 0.25,
        castCooldownRemaining: 0,
        wicks: miserWicks,
        inkDrops: 0,
        frozenTargetCount: 0,
        missingHpPct: 0,
      });

      // 选中对子 + 1 张非计分杂牌，触发牌角标
      perfHandRoot.findAllByClass('iw-card')[0]!.click();
      perfHandRoot.findAllByClass('iw-card')[1]!.click();
      perfHandRoot.findAllByClass('iw-card')[2]!.click();
      const cardNodesBefore = perfHandRoot.findAllByClass('iw-card');
      const scoreBefore = Number(perfHandRoot.findByClass('iw-approx-score')!.textContent);
      expect(cardNodesBefore).toHaveLength(3);
      expect(cardNodesBefore[2]!.allText()).toContain('弃置');

      // 仅变更动态战斗上下文（墨滴/冰冻/损血）-> 预览分数刷新，但 3 张 .iw-card DOM 节点引用 100% 保留零重建
      perfHand.update({
        hand: perfCards,
        handLimit: 8,
        drawPileCount: 18,
        discardPileCount: 0,
        drawProgress: 0.55,
        castCooldownRemaining: 0,
        wicks: miserWicks,
        inkDrops: 150,
        frozenTargetCount: 3,
        missingHpPct: 40,
      });
      const cardNodesAfterContext = perfHandRoot.findAllByClass('iw-card');
      const scoreAfter = Number(perfHandRoot.findByClass('iw-approx-score')!.textContent);
      expect(scoreAfter).toBeGreaterThan(scoreBefore);
      expect(cardNodesAfterContext).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        expect(cardNodesAfterContext[i]).toBe(cardNodesBefore[i]);
      }

      // 换上规则改变型灯芯「泼墨全收」使第 3 张也变成计分牌 -> scoreRole 变更，必须重建牌角标为「成牌」
      perfHand.update({
        hand: perfCards,
        handLimit: 8,
        drawPileCount: 18,
        discardPileCount: 0,
        drawProgress: 0.6,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_all_in_ink', sect: 'misc', stacks: 0 }],
        inkDrops: 150,
      });
      const cardNodesAfterRuleWick = perfHandRoot.findAllByClass('iw-card');
      expect(cardNodesAfterRuleWick[2]).not.toBe(cardNodesBefore[2]);
      expect(cardNodesAfterRuleWick[2]!.allText()).toContain('成牌');

      // 长按 repeat 必须全部忽略（1 不取消选中、E 不施放、Q 不清空）
      expect(perfWin.dispatchKey('1', { repeat: true })).toBe(false);
      expect(perfHand.getSelectedHandIndices()).toEqual([0, 1, 2]);
      expect(perfWin.dispatchKey('e', { repeat: true })).toBe(false);
      expect(castCount).toBe(0);
      expect(perfWin.dispatchKey('q', { repeat: true })).toBe(false);
      expect(perfHand.getSelectedHandIndices()).toEqual([0, 1, 2]);

      // 点击排序/清空/施放按钮后均调用 blur() 防 Enter 误触
      const ghostBtns = perfHandRoot.findAllByClass('iw-btn-ghost');
      ghostBtns[1]!.click();
      expect(ghostBtns[1]!.blurCount).toBe(1);
      const clearBtn = ghostBtns[ghostBtns.length - 1]!;
      clearBtn.click();
      expect(clearBtn.blurCount).toBe(1);
      expect(perfHand.getSelectedHandIndices()).toEqual([]);

      // 重新选中 1 张并点击施放按钮 -> 触发 blur() 且正常施放
      perfHandRoot.findAllByClass('iw-card')[0]!.click();
      const castBtn = perfHandRoot.findByClass('iw-cast-btn')!;
      castBtn.click();
      expect(castBtn.blurCount).toBe(1);
      expect(castCount).toBe(1);
    } finally {
      perfHand.destroy();
    }

    // --- 5. HudUI 冲刺灯笼 60Hz 零重建 + Tab repeat/模态门控 + CombatOverlay 透传 interactive ---
    const hudPerfWin = new MiniWin();
    const hudPerfDoc = new MiniDoc(hudPerfWin);
    const overlayRoot = new MiniEl(hudPerfDoc, 'div');
    const overlay = new InkwickCombatOverlay();
    overlay.mount(overlayRoot as unknown as HTMLElement);
    try {
      const baseHud = {
        night: 2,
        remainingSeconds: 40,
        hp: 80,
        maxHp: 100,
        dashCharges: 1,
        maxDashCharges: 2,
        dashRefillProgress: 0.25,
        inkDrops: 30,
        walkerId: 'lantern_bearer' as const,
      };
      const baseHand = {
        hand: [],
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0,
        castCooldownRemaining: 0,
        interactive: true,
      };
      overlay.update({ hud: baseHud, hand: baseHand, wickBar: { wicks: [] } });

      const pipsBefore = overlayRoot.findAllByClass('iw-dash-pip');
      expect(pipsBefore).toHaveLength(2);
      expect(pipsBefore[0]!.classList.contains('is-ready')).toBe(true);
      expect(pipsBefore[1]!.classList.contains('is-ready')).toBe(false);
      const bar1 = pipsBefore[1]!.findByClass('iw-dash-refill-bar')!;
      const fill1 = pipsBefore[1]!.findByClass('iw-dash-refill-fill')!;
      expect(bar1.style.display).toBe('');
      expect(fill1.style.width).toBe('25%');

      // 60Hz 充能推进至 72% 再充满为 2 层 -> 节点引用严格不变，进度条原地更新并隐藏
      overlay.update({
        hud: { ...baseHud, dashCharges: 1, dashRefillProgress: 0.72 },
        hand: baseHand,
        wickBar: { wicks: [] },
      });
      const pipsMid = overlayRoot.findAllByClass('iw-dash-pip');
      expect(pipsMid[0]).toBe(pipsBefore[0]);
      expect(pipsMid[1]).toBe(pipsBefore[1]);
      expect(fill1.style.width).toBe('72%');

      overlay.update({
        hud: { ...baseHud, dashCharges: 2, dashRefillProgress: 0 },
        hand: baseHand,
        wickBar: { wicks: [] },
      });
      const pipsFull = overlayRoot.findAllByClass('iw-dash-pip');
      expect(pipsFull[0]).toBe(pipsBefore[0]);
      expect(pipsFull[1]).toBe(pipsBefore[1]);
      expect(pipsFull[1]!.classList.contains('is-ready')).toBe(true);
      expect(bar1.style.display).toBe('none');

      // 最大冲刺层数从 2 扩至 3 时才重建节点
      overlay.update({
        hud: { ...baseHud, dashCharges: 2, maxDashCharges: 3, dashRefillProgress: 0.5 },
        hand: baseHand,
        wickBar: { wicks: [] },
      });
      expect(overlayRoot.findAllByClass('iw-dash-pip')).toHaveLength(3);

      // Tab 长按 repeat 阻止默认焦点切走但不抖动切换抽屉；正常 Tab 切换抽屉；模态打开（hand.interactive=false 自动透传）时 Tab 与按钮均拦截且不劫持
      expect(hudPerfWin.dispatchKey('Tab', { repeat: true })).toBe(true);
      expect(overlay.hud.isBuildDrawerOpen()).toBe(false);
      expect(hudPerfWin.dispatchKey('Tab')).toBe(true);
      expect(overlay.hud.isBuildDrawerOpen()).toBe(true);

      const drawerBtn = overlayRoot.findByClass('iw-tr-footer')!.findByClass('iw-btn-ghost')!;
      drawerBtn.click();
      expect(drawerBtn.blurCount).toBe(1);
      expect(overlay.hud.isBuildDrawerOpen()).toBe(false);

      overlay.update({
        hud: baseHud,
        hand: { ...baseHand, interactive: false },
        wickBar: { wicks: [] },
      });
      expect(hudPerfWin.dispatchKey('Tab')).toBe(false);
      expect(overlay.hud.isBuildDrawerOpen()).toBe(false);
      drawerBtn.click();
      expect(overlay.hud.isBuildDrawerOpen()).toBe(false);
    } finally {
      overlay.destroy();
    }

    // --- 6. 审计复现 4.1 / 4.3 / 4.5：HudUI 精确利息(含无面伶失墨+商灯)、抽屉叠加灯芯上限、HandUI 10–12 号键与场域徽标 ---
    const auditWin = new MiniWin();
    const auditDoc = new MiniDoc(auditWin);
    const auditHudRoot = new MiniEl(auditDoc, 'div');
    const auditHud = new HudUI();
    auditHud.mount(auditHudRoot as unknown as HTMLElement);
    auditHud.toggleBuildDrawer(true);
    try {
      // 4.3: 无面伶 125 墨夜末先失 4 墨 -> 余 121 墨 -> 利息 +4（未满 +5！）且显示商灯 +8
      auditHud.update({
        night: 3,
        remainingSeconds: 20,
        hp: 80,
        maxHp: 100,
        dashCharges: 2,
        inkDrops: 125,
        walkerId: 'faceless_actor',
        wicks: [
          { id: 'wick_night_peddler', sect: 'misc', stacks: 0 },
          { id: 'wick_eternal_rime', sect: 'frost', stacks: 0 },
        ],
        stats: { damagePct: 1, attackSpeed: 1, critChance: 0.05, dodge: 0, drawSpeed: 1, handLimit: 8 },
      });
      const interestPill = auditHudRoot.findByClass('iw-interest-pill')!;
      expect(interestPill.textContent).toBe('下夜利息 +4 · 商灯 +8');
      expect(interestPill.classList.contains('is-max')).toBe(false);

      // 4.5: 构筑抽屉叠加玄冰魄 maxHandSizeDelta(+1) -> 显示 9 而非 8
      const drawerEl = auditHudRoot.findByClass('iw-build-drawer')!;
      expect(drawerEl.allText()).toContain('100% / 9');
    } finally {
      auditHud.destroy();
    }

    const auditHandRoot = new MiniEl(auditDoc, 'div');
    const auditHand = new HandUI();
    auditHand.mount(auditHandRoot as unknown as HTMLElement);
    try {
      const hand12: Card[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `h12_${idx}`,
        element: (['ember', 'frost', 'thunder', 'shadow'] as const)[idx % 4]!,
        rank: ((idx % 10) + 1) as Card['rank'],
        seal: 'none',
      }));
      auditHand.update({
        hand: hand12,
        handLimit: 12,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
      });

      // 4.5: 第 10/11/12 张牌热键标为 0 / - / = 且按下对应按键可直接选中下标 9 / 10 / 11
      const hotkeys = auditHandRoot.findAllByClass('iw-card-hotkey').map((el) => el.textContent);
      expect(hotkeys.slice(9)).toEqual(['0', '-', '=']);
      expect(auditWin.dispatchKey('0')).toBe(true);
      expect(auditWin.dispatchKey('-')).toBe(true);
      expect(auditWin.dispatchKey('=')).toBe(true);
      expect(auditHand.getSelectedHandIndices()).toEqual([9, 10, 11]);

      // 4.1: 单张烬散牌预览显示范围 ×0.55；纯烬两对仅显示范围 ×1.48（不误显雷+跳）；纯雷两对仅显示雷+1跳（不误显范围）；单张雷+惊蛰铃显示雷+1跳
      auditHand.clearSelection();
      auditWin.dispatchKey('1');
      expect(auditHandRoot.findByClass('iw-preview-ribbon')!.allText()).toContain('范围 ×0.55');

      const elemHand: Card[] = [
        { id: 'e4a', element: 'ember', rank: 4, seal: 'none' },
        { id: 'e4b', element: 'ember', rank: 4, seal: 'none' },
        { id: 'e7a', element: 'ember', rank: 7, seal: 'none' },
        { id: 'e7b', element: 'ember', rank: 7, seal: 'none' },
        { id: 't4a', element: 'thunder', rank: 4, seal: 'none' },
        { id: 't4b', element: 'thunder', rank: 4, seal: 'none' },
        { id: 't7a', element: 'thunder', rank: 7, seal: 'none' },
        { id: 't7b', element: 'thunder', rank: 7, seal: 'none' },
      ];
      auditHand.clearSelection();
      auditHand.update({
        hand: elemHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_copper_bell', sect: 'thunder', stacks: 0 }],
      });
      // 纯烬两对 -> 显示范围 ×1.48，不显示雷跳
      for (const k of ['1', '2', '3', '4']) auditWin.dispatchKey(k);
      const emberTwoPairText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(emberTwoPairText).toContain('范围 ×1.48');
      expect(emberTwoPairText).not.toContain('雷+');

      // 纯雷两对（+1 牌型 +1 惊蛰铃 = +2 跳）-> 显示雷+2跳，不显示范围
      auditHand.clearSelection();
      for (const k of ['5', '6', '7', '8']) auditWin.dispatchKey(k);
      const thunderTwoPairText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(thunderTwoPairText).toContain('雷+2跳');
      expect(thunderTwoPairText).not.toContain('范围');

      // 单张雷散牌 + 惊蛰铃 -> 仍正确显示雷+1跳（不被 aoeRadiusMult < 1 的分支吞掉）
      auditHand.clearSelection();
      auditWin.dispatchKey('5');
      const thunderSingleText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(thunderSingleText).toContain('雷+1跳');
      expect(thunderSingleText).not.toContain('范围');

      // 暗雷融合（thunder_shadow，两对 2雷+2影）：斗场纯链弹不消费 aoeRadiusMult，不显示范围，仅显示雷跳
      const fusionHand: Card[] = [
        { id: 'ft_t5a', element: 'thunder', rank: 5, seal: 'none' },
        { id: 'ft_t5b', element: 'thunder', rank: 5, seal: 'none' },
        { id: 'ft_s8a', element: 'shadow', rank: 8, seal: 'none' },
        { id: 'ft_s8b', element: 'shadow', rank: 8, seal: 'none' },
        { id: 'ft_e8a', element: 'ember', rank: 8, seal: 'none' },
        { id: 'ft_e8b', element: 'ember', rank: 8, seal: 'none' },
      ];
      auditHand.clearSelection();
      auditHand.update({
        hand: fusionHand,
        handLimit: 8,
        drawPileCount: 10,
        discardPileCount: 0,
        drawProgress: 0.2,
        castCooldownRemaining: 0,
        wicks: [{ id: 'wick_dual_thunder_shadow', sect: 'thunder', secondarySect: 'shadow', stacks: 0 }],
      });
      for (const k of ['1', '2', '3', '4']) auditWin.dispatchKey(k);
      const thunderShadowText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(thunderShadowText).toContain('暗雷');
      expect(thunderShadowText).toContain('雷+5跳');
      expect(thunderShadowText).not.toContain('范围');

      // 雷火劫融合（ember_thunder，两对 2雷+2烬）：斗场每跳爆环消费 aoeRadiusMult，同时显示范围 ×1.48 与雷+1跳
      auditHand.clearSelection();
      for (const k of ['1', '2', '5', '6']) auditWin.dispatchKey(k);
      const emberThunderText = auditHandRoot.findByClass('iw-preview-ribbon')!.allText();
      expect(emberThunderText).toContain('雷火劫');
      expect(emberThunderText).toContain('范围 ×1.48');
      expect(emberThunderText).toContain('雷+1跳');
    } finally {
      auditHand.destroy();
    }
  });

  it('审计复现 1.2：computeHandPreview 按 nightNumber (7/14/20) 自动推导 isBossNight，与 CardEngine 剪灯煞 ×2.0 完全一致', () => {
    const pairHand: Card[] = [
      { id: 'bs1', element: 'ember', rank: 6, seal: 'none' },
      { id: 'bs2', element: 'ember', rank: 6, seal: 'none' },
    ];
    const shearsWick: WickState[] = [{ id: 'wick_boss_shears', sect: 'misc', stacks: 0 }];

    // 第 14 夜（Boss 夜）仅传 nightNumber 不传 isBossNight -> 必须触发 Boss ×2.0（而非偶夜 +25 筹码）
    const night14Boss = computeHandPreview(pairHand, [0, 1], {
      wicks: shearsWick,
      nightNumber: 14,
    })!;
    // Pair base 16+6+6=28 chips, base mult 2 * 2.0 (shears boss) * 1.1 (pair power) = 4.4
    expect(night14Boss.estimatedChips).toBe(28);
    expect(night14Boss.estimatedMult).toBe(4.4);

    // 第 7 夜（Boss 夜）仅传 nightNumber -> 触发 Boss ×2.0（而非奇夜 ×1.4）
    const night7Boss = computeHandPreview(pairHand, [0, 1], {
      wicks: shearsWick,
      nightNumber: 7,
    })!;
    expect(night7Boss.estimatedMult).toBe(4.4);

    // 显式传 isBossNight: false 时尊重调用方覆盖（偶夜 +40 筹码 = 68，+2 倍率 → (2+2)*1.1 = 4.4）
    const explicitNonBoss = computeHandPreview(pairHand, [0, 1], {
      wicks: shearsWick,
      nightNumber: 14,
      isBossNight: false,
    })!;
    expect(explicitNonBoss.estimatedChips).toBe(68);
    expect(explicitNonBoss.estimatedMult).toBe(4.4);
  });

  it('审计复现 4.4 + thunder_shadow：非数值触发型灯芯槽位脉冲、WickBarUI 连续脉冲防叠字、ScoringSandbox 流水表去重与暗雷范围判定', () => {
    // 1. doesSpellUseAoeRadius 完整 10 法术判定：仅纯雷与暗雷返回 false
    expect(doesSpellUseAoeRadius('thunder', null)).toBe(false);
    expect(doesSpellUseAoeRadius('thunder', 'thunder_shadow')).toBe(false);
    expect(doesSpellUseAoeRadius('shadow', 'thunder_shadow')).toBe(false);
    expect(doesSpellUseAoeRadius('ember', null)).toBe(true);
    expect(doesSpellUseAoeRadius('frost', null)).toBe(true);
    expect(doesSpellUseAoeRadius('shadow', null)).toBe(true);
    expect(doesSpellUseAoeRadius('ember', 'ember_frost')).toBe(true);
    expect(doesSpellUseAoeRadius('ember', 'ember_thunder')).toBe(true);
    expect(doesSpellUseAoeRadius('ember', 'ember_shadow')).toBe(true);
    expect(doesSpellUseAoeRadius('frost', 'frost_thunder')).toBe(true);
    expect(doesSpellUseAoeRadius('frost', 'frost_shadow')).toBe(true);

    // 2. 五枚非数值触发型灯芯（双响/冰裂/烙印/纸面具/无面灯芯0层）全部保留在动画计划并精准映射到各自槽位，且徽标去重语义清晰
    const nonNumericWicks: readonly WickState[] = [
      { id: 'wick_double_echo', sect: 'misc', stacks: 0 },
      { id: 'wick_ice_crack', sect: 'frost', stacks: 0 },
      { id: 'wick_scorch_seal', sect: 'ember', stacks: 0 },
      { id: 'wick_paper_mask', sect: 'shadow', stacks: 0 },
      { id: 'wick_faceless_wick', sect: 'shadow', stacks: 0 },
    ];
    const frostShadowTwoPair: readonly Card[] = [
      { id: 'fs_f6a', element: 'frost', rank: 6, seal: 'cinnabar' },
      { id: 'fs_f6b', element: 'frost', rank: 6, seal: 'none' },
      { id: 'fs_s9a', element: 'shadow', rank: 9, seal: 'none' },
      { id: 'fs_s9b', element: 'shadow', rank: 9, seal: 'none' },
    ];
    const preview = computeHandPreview(frostShadowTwoPair, [0, 1, 2, 3], {
      wicks: nonNumericWicks,
    })!;
    const plan = computeScoreAnimationPlan(preview.scoringResult, nonNumericWicks);

    const findWickFrames = (id: string) => plan.frames.filter((f) => f.step.sourceId === id);

    // 槽 0 双响：两对触发 extraCasts=1 -> 映射 slot 0，徽标「连放 +1」
    const doubleEchoFrames = findWickFrames('wick_double_echo');
    expect(doubleEchoFrames).toHaveLength(1);
    expect(doubleEchoFrames[0]!.wickSlotIndex).toBe(0);
    expect(doubleEchoFrames[0]!.badgeText).toBe('连放 +1');

    // 槽 1 冰裂：含霜非同素仅触发冻伤 ×1.5 -> 映射 slot 1，徽标「冻伤 ×1.5」
    const iceCrackFrames = findWickFrames('wick_ice_crack');
    expect(iceCrackFrames).toHaveLength(1);
    expect(iceCrackFrames[0]!.wickSlotIndex).toBe(1);
    expect(iceCrackFrames[0]!.badgeText).toBe('冻伤 ×1.5');

    // 槽 2 烙印：朱砂霜 6 重触发 -> 映射 slot 2，徽标「重触发 +1」
    const scorchFrames = findWickFrames('wick_scorch_seal');
    expect(scorchFrames).toHaveLength(1);
    expect(scorchFrames[0]!.wickSlotIndex).toBe(2);
    expect(scorchFrames[0]!.badgeText).toBe('重触发 +1');

    // 槽 3 纸面具：2 张影牌 +14筹 + on_score 含影法术暴击 +10% -> 全部映射 slot 3，含去重语义徽标「暴击 +10%」
    const paperMaskFrames = findWickFrames('wick_paper_mask');
    expect(paperMaskFrames.length).toBeGreaterThanOrEqual(3);
    expect(paperMaskFrames.every((f) => f.wickSlotIndex === 3)).toBe(true);
    expect(paperMaskFrames.some((f) => f.badgeText === '+14筹')).toBe(true);
    expect(paperMaskFrames.some((f) => f.badgeText === '暴击 +10%')).toBe(true);

    // 槽 4 无面灯芯（0层仅触发暴击+12% / 吸血+4%）-> 映射 slot 4，徽标「暴+12% 吸+4%」
    const facelessFrames = findWickFrames('wick_faceless_wick');
    expect(facelessFrames).toHaveLength(1);
    expect(facelessFrames[0]!.wickSlotIndex).toBe(4);
    expect(facelessFrames[0]!.badgeText).toBe('暴+12% 吸+4%');

    // 融合标记步与门派非数值步均返回语义文案，绝不重复步骤标签名
    expect(
      formatScoreStepBadge({
        sourceType: 'fusion',
        sourceId: 'frost_shadow',
        label: 'frost_shadow',
        chipsAfter: 100,
        multAfter: 10,
      }).badgeText,
    ).toBe('融合触发');
    expect(
      formatScoreStepBadge({
        sourceType: 'sect',
        sourceId: 'shadow',
        label: '影门·2影',
        chipsAfter: 100,
        multAfter: 10,
      }).badgeText,
    ).toBe('共鸣触发');

    // 3. WickBarUI 同槽连续 pulseSlot：自动取消前次计时器并替换旧飘字，绝不叠字或提前移除 is-pulsing
    const scheduled = new Map<number, () => void>();
    let nextTimerId = 1;
    const clearedIds: number[] = [];

    class PulseEl {
      id = '';
      tagName: string;
      private _cls = '';
      textContent = '';
      innerHTML = '';
      title = '';
      type = '';
      disabled = false;
      draggable = false;
      value = '';
      selected = false;
      min = '';
      max = '';
      offsetWidth = 80;
      dataset: Record<string, string> = {};
      children: PulseEl[] = [];
      parent: PulseEl | null = null;
      ownerDocument: PulseDoc;
      listeners = new Map<string, ((ev?: unknown) => void)[]>();
      style: Record<string, unknown> = { setProperty: () => undefined };
      classList = {
        add: (...cls: string[]) => {
          const s = new Set(this._cls.split(/\s+/).filter(Boolean));
          for (const c of cls) s.add(c);
          this._cls = [...s].join(' ');
        },
        remove: (...cls: string[]) => {
          const s = new Set(this._cls.split(/\s+/).filter(Boolean));
          for (const c of cls) s.delete(c);
          this._cls = [...s].join(' ');
        },
        toggle: (c: string, force?: boolean) => {
          const s = new Set(this._cls.split(/\s+/).filter(Boolean));
          const next = force ?? !s.has(c);
          if (next) s.add(c);
          else s.delete(c);
          this._cls = [...s].join(' ');
          return next;
        },
        contains: (c: string) => this._cls.split(/\s+/).includes(c),
      };
      constructor(doc: PulseDoc, tag: string) {
        this.ownerDocument = doc;
        this.tagName = tag.toUpperCase();
      }
      get className(): string {
        return this._cls;
      }
      set className(v: string) {
        this._cls = v;
      }
      get lastChild(): PulseEl | null {
        return this.children[this.children.length - 1] ?? null;
      }
      appendChild(c: PulseEl): PulseEl {
        c.parent = this;
        this.children.push(c);
        return c;
      }
      append(...nodes: PulseEl[]): void {
        for (const n of nodes) this.appendChild(n);
      }
      replaceChildren(...nodes: PulseEl[]): void {
        this.children = [];
        for (const n of nodes) this.appendChild(n);
      }
      remove(): void {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      }
      addEventListener(type: string, fn: (ev?: unknown) => void): void {
        const arr = this.listeners.get(type) ?? [];
        arr.push(fn);
        this.listeners.set(type, arr);
      }
      click(): void {
        for (const fn of this.listeners.get('click') ?? []) fn({});
      }
      getBoundingClientRect() {
        return { left: 400, top: 20, width: 320, height: 60 };
      }
      findAllByClass(cls: string): PulseEl[] {
        const out: PulseEl[] = [];
        if (this.classList.contains(cls)) out.push(this);
        for (const c of this.children) out.push(...c.findAllByClass(cls));
        return out;
      }
      findByTag(tag: string): PulseEl | null {
        const upper = tag.toUpperCase();
        if (this.tagName === upper) return this;
        for (const c of this.children) {
          const hit = c.findByTag(upper);
          if (hit) return hit;
        }
        return null;
      }
    }

    const pulseWin = {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      setTimeout: (cb: () => void) => {
        const id = nextTimerId++;
        scheduled.set(id, cb);
        return id;
      },
      clearTimeout: (id: number) => {
        clearedIds.push(id);
        scheduled.delete(id);
      },
    };
    class PulseDoc {
      defaultView = pulseWin;
      head: PulseEl;
      private styleEl: PulseEl | null = null;
      constructor() {
        this.head = new PulseEl(this, 'head');
      }
      getElementById(id: string): PulseEl | null {
        return this.styleEl && this.styleEl.id === id ? this.styleEl : null;
      }
      createElement(tag: string): PulseEl {
        const el = new PulseEl(this, tag);
        if (tag === 'style') this.styleEl = el;
        return el;
      }
    }

    const pDoc = new PulseDoc();
    const barRoot = new PulseEl(pDoc, 'div');
    const wickBar = new WickBarUI();
    wickBar.mount(barRoot as unknown as HTMLElement);
    try {
      wickBar.update({ wicks: nonNumericWicks });
      const slots = barRoot.findAllByClass('iw-wick-slot');
      expect(slots).toHaveLength(5);

      wickBar.pulseSlot(3, '+14筹');
      expect(slots[3]!.classList.contains('is-pulsing')).toBe(true);
      expect(slots[3]!.findAllByClass('iw-wick-pulse-float').map((e) => e.textContent)).toEqual([
        '+14筹',
      ]);
      const firstTimerId = [...scheduled.keys()][0]!;

      // 连续二次脉冲同槽 -> 取消首个定时器、移除旧飘字、保留新飘字且持续保持 is-pulsing
      wickBar.pulseSlot(3, '暴击 +10%');
      expect(clearedIds).toContain(firstTimerId);
      expect(slots[3]!.classList.contains('is-pulsing')).toBe(true);
      expect(slots[3]!.findAllByClass('iw-wick-pulse-float').map((e) => e.textContent)).toEqual([
        '暴击 +10%',
      ]);

      // 新定时器到期后才清理 is-pulsing 与飘字
      const secondTimerId = [...scheduled.keys()][0]!;
      scheduled.get(secondTimerId)!();
      expect(slots[3]!.classList.contains('is-pulsing')).toBe(false);
      expect(slots[3]!.findAllByClass('iw-wick-pulse-float')).toHaveLength(0);
    } finally {
      wickBar.destroy();
    }

    // 4. ScoringSandbox 计分流水表：切换含「蒸汽爆 · 并蒂」融合预设后，逐行检查第 3 列「标签」与第 4 列「筹/倍变动」绝不重复
    const sbRoot = new PulseEl(pDoc, 'div');
    const sandbox = new ScoringSandbox();
    sandbox.mount(sbRoot as unknown as HTMLElement);
    try {
      const presetBtns = sbRoot.findAllByClass('iw-btn-ghost');
      const steamPresetBtn = presetBtns.find((b) => b.textContent.includes('蒸汽爆'));
      expect(steamPresetBtn).toBeDefined();
      steamPresetBtn!.click();

      const tbody = sbRoot.findByTag('tbody')!;
      expect(tbody.children.length).toBeGreaterThan(3);
      for (const tr of tbody.children) {
        const labelCol = tr.children[2]!.textContent;
        const deltaCol = tr.children[3]!.textContent;
        expect(labelCol).not.toBe('');
        expect(deltaCol).not.toBe('');
        expect(deltaCol).not.toBe(labelCol);
      }
      const fusionRow = tbody.children.find((tr) => tr.children[1]!.textContent === '元素融合');
      expect(fusionRow).toBeDefined();
      expect(fusionRow!.children[2]!.textContent).toBe('融合·蒸汽爆');
      expect(fusionRow!.children[3]!.textContent).toBe('融合触发');
    } finally {
      sandbox.destroy();
    }
  });
});
